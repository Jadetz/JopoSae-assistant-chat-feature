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

export {
  findMediaOfMessage,
  markMediaDeleted,
  insertInboundMessage,
  insertOutboundMessage,
  markMediaStored,
  markMediaStatus,
  sumContactMediaBytesSince,
  failStalePendingMedia,
};
