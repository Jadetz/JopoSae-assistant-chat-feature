import pool from "../db.js";

// Chat history (messages, migrations 000 and 005b). The bot writes every customer message and
// every reply here; the API only reads. Bodies are stored as sent, so an old chat still shows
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

export { insertInboundMessage, insertOutboundMessage };
