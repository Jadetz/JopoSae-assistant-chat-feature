import pool from "../db.js";

// Chat history (messages, migrations 000 and 005b). The bot writes every customer message and
// every reply here; the API reads, and deletes media files (task 49). Bodies are stored as sent, so an old chat still shows
// exactly what the customer saw at the time, whatever the menu says today.

const MEDIA_TYPES = [
  "image",
  "sticker",
  "video",
  "audio",
  "voice_note",
  "document",
];

// A customer message. Media starts as 'pending' until task 45 downloads the file.
// ON CONFLICT: WhatsApp sometimes delivers the same message again (for example after a
// reconnect). The unique index on provider_message_id turns the second insert into a no-op,
// and null comes back so the caller knows not to reply twice.
const insertInboundMessage = async (message) => {
  const query = `
  INSERT INTO messages (
    conversation_id, direction, message_type, body, provider_message_id, created_at,
    media_status, media_mime, media_size_bytes, media_file_name
  )
  VALUES ($1, 'inbound', $2, $3, $4, $5, $6, $7, $8, $9)
  ON CONFLICT (provider_message_id) WHERE provider_message_id IS NOT NULL DO NOTHING
  RETURNING id;
  `;
  const isMedia = MEDIA_TYPES.includes(message.messageType);
  const values = [
    message.conversationId,
    message.messageType,
    message.body,
    message.providerMessageId,
    message.sentAt,
    isMedia ? "pending" : null,
    isMedia ? (message.media?.mime ?? null) : null,
    isMedia ? (message.media?.sizeBytes ?? null) : null,
    isMedia ? (message.media?.fileName ?? null) : null,
  ];
  const result = await pool.query(query, values);
  return result.rows[0]?.id ?? null;
};

// A bot reply, written after the send so send_status says what really happened.
// providerMessageId is null when the send failed. created_at is now(), the time of the send.
const insertOutboundMessage = async (message) => {
  const query = `
  INSERT INTO messages (
    conversation_id, direction, message_type, body, provider_message_id,
    reply_kind, reply_source, send_status
  )
  VALUES ($1, 'outbound', 'text', $2, $3, $4, $5, $6)
  RETURNING id;
  `;
  const values = [
    message.conversationId,
    message.body,
    message.providerMessageId,
    message.replyKind,
    message.replySource,
    message.sendStatus,
  ];
  const result = await pool.query(query, values);
  return result.rows[0].id;
};

// The bot's newest message in a conversation: { reply_kind, reply_source, send_status } or null
const findLastReply = async (conversationId) => {
  const result = await pool.query(
    `SELECT reply_kind, reply_source, send_status
     FROM messages
     WHERE conversation_id = $1 AND direction = 'outbound'
     ORDER BY id DESC
     LIMIT 1;`,
    [conversationId],
  );
  return result.rows[0] ?? null;
};

// asked: the customer message right before a reply that said "belum ada di daftar". word_rule
// leaves out wrong menu numbers, which get the same reply_kind from the menu rules.
const UNANSWERED_FROM = `
  FROM messages AS reply
  CROSS JOIN LATERAL (
    SELECT id, body, created_at
    FROM messages
    WHERE conversation_id = reply.conversation_id
      AND direction = 'inbound'
      AND id < reply.id
    ORDER BY id DESC
    LIMIT 1
  ) AS asked
  WHERE reply.reply_kind = 'not_in_list'
    AND reply.reply_source = 'word_rule'
    AND asked.body IS NOT NULL`;

// The last unanswered question of a conversation, or null. Only since the last consultation link:
// an older question already went along with that one.
const findLastUnansweredQuestion = async (conversationId, db) => {
  const query = `
  SELECT asked.body
  ${UNANSWERED_FROM}
    AND reply.conversation_id = $1
    AND reply.id > COALESCE(
      (SELECT max(id) FROM messages WHERE conversation_id = $1 AND reply_kind = 'consult_link'),
      0
    )
  ORDER BY reply.id DESC
  LIMIT 1;
  `;
  const result = await db.query(query, [conversationId]);
  return result.rows[0]?.body ?? null;
};

// Unanswered questions since a moment, newest first: { body, created_at }. DISTINCT, because two
// quick messages can be saved before both replies, and then both replies point at the second one.
const findUnansweredQuestions = async (since, maxRows) => {
  const query = `
  SELECT DISTINCT asked.id, asked.body, asked.created_at
  ${UNANSWERED_FROM}
    AND reply.created_at >= $1
  ORDER BY asked.id DESC
  LIMIT $2;
  `;
  const result = await pool.query(query, [since, maxRows]);
  return result.rows;
};

// The three writes below only touch a row that is still 'pending', so a late download can never
// overwrite a row the sweeper already marked failed (or an admin deleted). They return false
// when the row was no longer pending.
const markMediaStored = async (id, mediaKey, sizeBytes) => {
  const result = await pool.query(
    `UPDATE messages
     SET media_status = 'stored', media_key = $2, media_size_bytes = $3
     WHERE id = $1 AND media_status = 'pending';`,
    [id, mediaKey, sizeBytes],
  );
  return result.rowCount === 1;
};

// status: too_large, over_quota, skipped_low_disk, or failed (none of them has a file)
const markMediaStatus = async (id, status) => {
  const result = await pool.query(
    `UPDATE messages
     SET media_status = $2
     WHERE id = $1 AND media_status = 'pending';`,
    [id, status],
  );
  return result.rowCount === 1;
};

// Bytes already stored for the contact behind messageId within the last `hours`,
// for the per-contact daily quota. A contact can have many conversations, so it goes through them.
const sumContactMediaBytesSince = async (messageId, hours) => {
  const query = `
  SELECT COALESCE(sum(other.media_size_bytes), 0)::bigint AS total
  FROM messages AS this_message
  JOIN conversations AS this_conversation ON this_conversation.id = this_message.conversation_id
  JOIN conversations AS same_contact ON same_contact.contact_id = this_conversation.contact_id
  JOIN messages AS other ON other.conversation_id = same_contact.id
  WHERE this_message.id = $1
    AND other.media_status = 'stored'
    AND other.created_at > now() - make_interval(hours => $2);
  `;
  const result = await pool.query(query, [messageId, hours]);
  return Number(result.rows[0].total);
};

// A 'pending' row older than this will never be downloaded: the WhatsApp message object it
// needs lived in the memory of a bot process that is gone. Run at start and by the sweeper.
const failStalePendingMedia = async (olderThanMinutes) => {
  const result = await pool.query(
    `UPDATE messages
     SET media_status = 'failed'
     WHERE media_status = 'pending'
       AND created_at < now() - make_interval(mins => $1)
     RETURNING id;`,
    [olderThanMinutes],
  );
  return result.rowCount;
};

// What the API needs to serve one message's file. null when the message does not exist.
const findMediaOfMessage = async (messageId) => {
  const result = await pool.query(
    `SELECT id, message_type, media_status, media_key, media_file_name
     FROM messages WHERE id = $1;`,
    [messageId],
  );
  return result.rows[0] ?? null;
};

// Delete one file's row first (KEPUTUSAN 31): 'deleted', key cleared, who and when. Only a row
// that is still 'stored' changes; FOR UPDATE makes two admins deleting at once wait in line, and
// the second finds nothing to change. Returns the old key (the file to remove), or null.
const markMediaDeleted = async (messageId, adminId) => {
  const result = await pool.query(
    `WITH target AS (
       SELECT id, media_key FROM messages
       WHERE id = $1 AND media_status = 'stored'
       FOR UPDATE
     )
     UPDATE messages AS m
     SET media_status = 'deleted', media_key = NULL,
         media_deleted_by = $2, media_deleted_at = now()
     FROM target
     WHERE m.id = target.id
     RETURNING target.media_key AS old_key;`,
    [messageId, adminId],
  );
  return result.rows[0]?.old_key ?? null;
};

// Bulk delete (KEPUTUSAN 31). "Old" is the age of the message, not of the file on disk.
const summarizeStoredMediaBefore = async (cutoff) => {
  const result = await pool.query(
    `SELECT count(*)::integer AS file_count,
            COALESCE(sum(media_size_bytes), 0)::bigint AS total_bytes
     FROM messages
     WHERE media_status = 'stored' AND created_at < $1;`,
    [cutoff],
  );
  const { file_count, total_bytes } = result.rows[0];
  return { file_count, total_bytes: Number(total_bytes) };
};

// The same rows, locked until the transaction ends: between counting them and marking them
// deleted, nobody else can change one. ORDER BY id makes two admins lock in the same order.
const lockStoredMediaBefore = async (cutoff, db) => {
  const result = await db.query(
    `SELECT id, media_key, media_size_bytes
     FROM messages
     WHERE media_status = 'stored' AND created_at < $1
     ORDER BY id
     FOR UPDATE;`,
    [cutoff],
  );
  return result.rows;
};

// now() is the start of the transaction, so one bulk delete gives all its rows the same time.
// findLastMediaDeletion counts on that. Returns that time.
// No live chat notice per row (migration 008): the caller tells the dashboards once, after the
// commit. The setting ends with the transaction, so the next user of the connection is clean.
const markManyMediaDeleted = async (ids, adminId, db) => {
  await db.query("SELECT set_config('app.skip_live_notices', 'on', true);");
  const result = await db.query(
    `UPDATE messages
     SET media_status = 'deleted', media_key = NULL,
         media_deleted_by = $2, media_deleted_at = now()
     WHERE id = ANY($1::integer[])
     RETURNING media_deleted_at;`,
    [ids, adminId],
  );
  return result.rows[0].media_deleted_at;
};

// Numbers of the Penyimpanan media card: what is stored now, and what was not stored among the
// messages of the last `days`.
const findMediaStorageStats = async (days) => {
  const query = `
  SELECT
    count(*) FILTER (WHERE media_status = 'stored')::integer AS stored_count,
    COALESCE(sum(media_size_bytes) FILTER (WHERE media_status = 'stored'), 0)::bigint AS stored_bytes,
    count(*) FILTER (WHERE media_status = 'failed' AND recent)::integer AS failed,
    count(*) FILTER (WHERE media_status = 'too_large' AND recent)::integer AS too_large,
    count(*) FILTER (WHERE media_status = 'over_quota' AND recent)::integer AS over_quota,
    count(*) FILTER (WHERE media_status = 'skipped_low_disk' AND recent)::integer AS skipped_low_disk
  FROM (
    SELECT media_status, media_size_bytes,
           created_at > now() - make_interval(days => $1) AS recent
    FROM messages
    WHERE media_status IS NOT NULL
  ) AS media;
  `;
  const result = await pool.query(query, [days]);
  const { stored_count, stored_bytes, ...notStored } = result.rows[0];
  return { stored_count, stored_bytes: Number(stored_bytes), notStored };
};

// The newest deletion, one file or many: { at, by: { id, name }, file_count }, or null.
const findLastMediaDeletion = async () => {
  const query = `
  SELECT m.media_deleted_at AS at,
         json_build_object('id', a.id, 'name', a.name) AS by,
         count(*)::integer AS file_count
  FROM messages AS m
  JOIN admins AS a ON a.id = m.media_deleted_by
  WHERE m.media_deleted_at = (SELECT max(media_deleted_at) FROM messages)
  GROUP BY m.media_deleted_at, a.id, a.name
  ORDER BY a.id
  LIMIT 1;
  `;
  const result = await pool.query(query);
  return result.rows[0] ?? null;
};

export {
  summarizeStoredMediaBefore,
  lockStoredMediaBefore,
  markManyMediaDeleted,
  findMediaStorageStats,
  findLastMediaDeletion,
  findMediaOfMessage,
  markMediaDeleted,
  insertInboundMessage,
  insertOutboundMessage,
  findLastReply,
  findLastUnansweredQuestion,
  findUnansweredQuestions,
  markMediaStored,
  markMediaStatus,
  sumContactMediaBytesSince,
  failStalePendingMedia,
};
