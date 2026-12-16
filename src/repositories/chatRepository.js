import pool from "../db.js";

// Live chat reads (MD/kontrak-api-tahap-5.md section 3). Read only: the bot is the only writer.
// Rows carry the full whatsapp_number for chatService to mask; it must not leave the service.

// The newest conversation of every contact. A contact without any conversation has never
// written to the bot and is not a live chat card.
const LAST_SESSION = `
  last_session AS (
    SELECT DISTINCT ON (c.contact_id)
      c.contact_id, c.id, c.status, c.handed_off_at, c.resumed_from_id, c.last_activity_at
    FROM conversations AS c
    ORDER BY c.contact_id, c.id DESC
  )
`;

// One card per contact. cursor_at is last_activity_at as text with microseconds: a JS Date keeps
// only milliseconds, and a cursor rounded that way would skip contacts within the same millisecond.
const CARD_SELECT = `
  SELECT
    ct.id AS contact_id,
    ct.display_name,
    ct.whatsapp_number,
    ct.whatsapp_id_kind,
    ls.id AS session_id,
    ls.status AS session_status,
    ls.handed_off_at,
    ls.resumed_from_id,
    ls.last_activity_at,
    to_char(ls.last_activity_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,
    lm.message_type AS last_message_type,
    lm.body AS last_message_body,
    lm.created_at AS last_message_at
  FROM contacts AS ct
  JOIN last_session AS ls ON ls.contact_id = ct.id
  LEFT JOIN LATERAL (
    SELECT m.message_type, left(m.body, 120) AS body, m.created_at
    FROM messages AS m
    JOIN conversations AS mc ON mc.id = m.conversation_id
    WHERE mc.contact_id = ct.id AND m.direction = 'inbound'
    ORDER BY m.id DESC
    LIMIT 1
  ) AS lm ON true
`;

// One page of cards, newest activity first. cursor: { at, id } of the last card already shown,
// or null for the first page. (at, id) < (cursorAt, cursorId) continues right after it.
const findContactCards = async ({ filter, cursor, limit }) => {
  const query = `
  WITH ${LAST_SESSION}
  ${CARD_SELECT}
  WHERE ($1 = 'all'
         OR ($1 = 'active' AND ls.status = 'active')
         OR ($1 = 'handed_off' AND ls.handed_off_at IS NOT NULL))
    AND ($2::timestamptz IS NULL OR (ls.last_activity_at, ct.id) < ($2::timestamptz, $3::int))
  ORDER BY ls.last_activity_at DESC, ct.id DESC
  LIMIT $4;
  `;
  const values = [filter, cursor?.at ?? null, cursor?.id ?? null, limit];
  const result = await pool.query(query, values);
  return result.rows;
};

// The numbers on the Semua / Lagi aktif / Dialihkan tabs, without any cursor
const countContactCards = async () => {
  const query = `
  WITH ${LAST_SESSION}
  SELECT
    count(*)::int AS all,
    count(*) FILTER (WHERE status = 'active')::int AS active,
    count(*) FILTER (WHERE handed_off_at IS NOT NULL)::int AS handed_off
  FROM last_session;
  `;
  const result = await pool.query(query);
  return result.rows[0];
};

// Search by part of the number (digits) or by name (pattern). Both arrive already escaped for
// LIKE by chatService, and always as parameters, never joined into the SQL text.
// numberStart: what the number begins with when the digits were typed as "0812...". It comes on top
// of digits, because the last four digits of a number can start with a 0 as well. Phone numbers
// only: a LID that happens to begin with 62 is not an Indonesian number.
const searchContactCards = async ({
  digits,
  numberStart,
  namePattern,
  limit,
}) => {
  const query = `
  WITH ${LAST_SESSION}
  ${CARD_SELECT}
  WHERE ($1::text IS NOT NULL AND ct.whatsapp_number LIKE '%' || $1 || '%')
     OR ($2::text IS NOT NULL AND ct.display_name ILIKE '%' || $2 || '%' ESCAPE '\\')
     OR ($4::text IS NOT NULL
         AND ct.whatsapp_id_kind = 'phone'
         AND ct.whatsapp_number LIKE $4 || '%')
  ORDER BY ls.last_activity_at DESC, ct.id DESC
  LIMIT $3;
  `;
  const values = [digits, namePattern, limit, numberStart];
  const result = await pool.query(query, values);
  return result.rows;
};

// One card, for a live chat event. The join hands contact_id to the last_session subquery,
// so PostgreSQL reads only this contact's conversations.
const findContactCardById = async (contactId) => {
  const query = `
  WITH ${LAST_SESSION}
  ${CARD_SELECT}
  WHERE ct.id = $1;
  `;
  const result = await pool.query(query, [contactId]);
  return result.rows[0] ?? null;
};

const findContactIdOfConversation = async (conversationId) => {
  const result = await pool.query(
    "SELECT contact_id FROM conversations WHERE id = $1;",
    [conversationId],
  );
  return result.rows[0]?.contact_id ?? null;
};

const findContactById = async (contactId) => {
  const result = await pool.query(
    "SELECT id, display_name, whatsapp_number, whatsapp_id_kind FROM contacts WHERE id = $1;",
    [contactId],
  );
  return result.rows[0] ?? null;
};

// The newest sessions of one contact. position and previous_ended_at are computed over all
// sessions before the LIMIT, so "first session" and "days since the previous one" stay right
// even for a contact with more sessions than the page shows.
const findSessionsOfContact = async (contactId, limit) => {
  const query = `
  SELECT
    c.id, c.status, c.started_at, c.ended_at, c.closed_at, c.closed_by, c.handed_off_at,
    c.resumed_from_id, c.last_activity_at,
    row_number() OVER (ORDER BY c.id) AS position,
    lag(c.ended_at) OVER (ORDER BY c.id) AS previous_ended_at,
    (SELECT max(m.created_at) FROM messages AS m
      WHERE m.conversation_id = c.id AND m.direction = 'inbound') AS last_customer_message_at
  FROM conversations AS c
  WHERE c.contact_id = $1
  ORDER BY c.id DESC
  LIMIT $2;
  `;
  const result = await pool.query(query, [contactId, limit]);
  return result.rows;
};

const findConsultationsOfSessions = async (sessionIds) => {
  const query = `
  SELECT cr.id, cr.conversation_id, cr.status, s.name AS service_name, cr.created_at
  FROM consultation_requests AS cr
  LEFT JOIN services AS s ON s.id = cr.service_id
  WHERE cr.conversation_id = ANY($1::int[])
  ORDER BY cr.id;
  `;
  const result = await pool.query(query, [sessionIds]);
  return result.rows;
};

// The idle timeout the running bot uses (written by the bot itself), or null before it ever ran
const findIdleTimeoutMinutes = async () => {
  const result = await pool.query(
    "SELECT idle_timeout_minutes FROM bot_status WHERE id = 1;",
  );
  return result.rows[0]?.idle_timeout_minutes ?? null;
};

const MESSAGE_SELECT = `
  SELECT
    c.contact_id,
    m.id, m.conversation_id, m.direction, m.message_type, m.body, m.created_at,
    m.reply_kind, m.reply_source, m.send_status,
    m.media_status, m.media_size_bytes, m.media_file_name, m.media_deleted_at,
    CASE WHEN a.id IS NULL THEN NULL
         ELSE json_build_object('id', a.id, 'name', a.name)
    END AS media_deleted_by
  FROM messages AS m
  JOIN conversations AS c ON c.id = m.conversation_id
  LEFT JOIN admins AS a ON a.id = m.media_deleted_by
`;

// One page of a contact's chat, by message id.
// before: older than that id (scrolling up). after: newer than that id (catching up after a
// reconnect). Neither: the newest page. One extra row is read to know whether more exist.
const findMessagesOfContact = async ({ contactId, before, after, limit }) => {
  const newerFirst = after === null;
  const query = `
  ${MESSAGE_SELECT}
  WHERE c.contact_id = $1
    AND ($2::int IS NULL OR m.id < $2)
    AND ($3::int IS NULL OR m.id > $3)
  ORDER BY m.id ${newerFirst ? "DESC" : "ASC"}
  LIMIT $4;
  `;
  const result = await pool.query(query, [contactId, before, after, limit + 1]);
  return result.rows;
};

// One message with its contact_id, for a live chat event
const findMessageById = async (messageId) => {
  const result = await pool.query(`${MESSAGE_SELECT} WHERE m.id = $1;`, [
    messageId,
  ]);
  return result.rows[0] ?? null;
};

// Whether the contact has any message older than messageId (for has_more_before)
const hasOlderMessage = async (contactId, messageId) => {
  const result = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM messages AS m
       JOIN conversations AS c ON c.id = m.conversation_id
       WHERE c.contact_id = $1 AND m.id < $2
     ) AS older;`,
    [contactId, messageId],
  );
  return result.rows[0].older;
};

export {
  findContactCardById,
  findContactIdOfConversation,
  findMessageById,
  findContactCards,
  countContactCards,
  searchContactCards,
  findContactById,
  findSessionsOfContact,
  findConsultationsOfSessions,
  findIdleTimeoutMinutes,
  findMessagesOfContact,
  hasOlderMessage,
};
