import logger from "../lib/logger.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { reportError } from "./errorReporter.js";
import { buildReply } from "./botService.js";
import { findOrStartConversation } from "./conversationService.js";
import {
  insertInboundMessage,
  insertOutboundMessage,
} from "../repositories/messageRepository.js";

// One customer message, from parsing to the saved reply (brief tahap 5 section 2).
// Kept out of bot.js because importing bot.js connects to WhatsApp, so this flow could not be
// tested there. bot.js passes sendReply, which sends to this customer.

const log = logger.child({ component: "bot" });

const NONTEXT_REPLY =
  "_Mohon maaf, saat ini kami hanya dapat membaca pesan teks_";
const SYSTEM_ERROR_REPLY =
  "_Mohon maaf, sistem kami sedang mengalami gangguan. Silahkan coba beberapa saat lagi_";
// Stage 5 replies all come from the menu rules; stage 6 adds llm and backup_rule
const REPLY_SOURCE = "menu_rule";

// Saves the customer message. Returns { duplicate: true } when WhatsApp delivered it before,
// otherwise { id }, where id is null when saving failed. A failed save never stops the reply:
// the chat history gets a gap, the customer still gets an answer.
const saveInbound = async (incoming, conversationId) => {
  try {
    const id = await insertInboundMessage({
      conversationId,
      messageType: incoming.messageType,
      body: incoming.text ?? incoming.caption ?? null,
      providerMessageId: incoming.providerMessageId,
      sentAt: incoming.sentAt,
      media: incoming.media,
    });
    return id === null ? { duplicate: true } : { id };
  } catch (error) {
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.BOT_MESSAGE_SAVE_FAILED,
        conversationId,
        provider_message_id: incoming.providerMessageId,
      },
      "Failed to save incoming message",
    );
    return { id: null };
  }
};

// Saves the reply after the send, so send_status is what really happened. Never throws.
const saveOutbound = async (conversationId, reply, delivery) => {
  try {
    await insertOutboundMessage({
      conversationId,
      body: reply.text,
      providerMessageId: delivery.providerMessageId,
      replyKind: reply.kind,
      replySource: REPLY_SOURCE,
      sendStatus: delivery.sendStatus,
    });
  } catch (error) {
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.BOT_MESSAGE_SAVE_FAILED,
        conversationId,
      },
      "Failed to save bot reply",
    );
  }
};

// The reply for a saved message: { text, kind }. The bot reads text only (stage 5).
const replyFor = (incoming, session) => {
  if (incoming.messageType !== "text") {
    return { text: NONTEXT_REPLY, kind: "nontext" };
  }
  return buildReply(incoming, session);
};

// The message types that carry a file (migration 005b, messageRepository.js)
const MEDIA_TYPES = [
  "image",
  "sticker",
  "video",
  "audio",
  "voice_note",
  "document",
];

// downloadMedia(messageId) is optional: given by bot.js, it queues the file download (task 45).
// It runs after the reply is sent and saved, so a download never delays the customer.
const handleIncomingMessage = async (incoming, sendReply, downloadMedia) => {
  log.info(
    {
      provider_message_id: incoming.providerMessageId,
      message_type: incoming.messageType,
    },
    "Incoming message",
  );
  // Outside the try so a failure after the session is known still names its conversation
  let session = null;
  let inboundId = null;
  let reply;
  try {
    // Every customer message counts as activity, text or not, so the session is decided first
    session = await findOrStartConversation(incoming);
    const saved = await saveInbound(incoming, session.conversation.id);
    if (saved.duplicate) {
      // Already answered when it first arrived: answering again would send the reply twice
      log.info(
        { provider_message_id: incoming.providerMessageId },
        "Duplicate message skipped",
      );
      return;
    }
    // Set before the reply is built, so a failure there still points at this message
    inboundId = saved.id;
    reply = await replyFor(incoming, session);
  } catch (error) {
    // reportError is never awaited in the bot: saving the event must not delay the reply
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.BOT_REPLY_FAILED,
        conversationId: session?.conversation.id,
        messageId: inboundId,
        provider_message_id: incoming.providerMessageId,
      },
      "Failed to build reply",
    );
    reply = { text: SYSTEM_ERROR_REPLY, kind: "system_error" };
  }

  // A timeout can mean the message was already delivered, so a failed send is never retried.
  const delivery = { providerMessageId: null, sendStatus: "sent" };
  try {
    delivery.providerMessageId = await sendReply(reply.text);
  } catch (error) {
    delivery.sendStatus = "failed";
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.WA_SEND_FAILED,
        conversationId: session?.conversation.id,
        messageId: inboundId,
        provider_message_id: incoming.providerMessageId,
      },
      "Failed to send reply",
    );
  }

  // Without a conversation there is nowhere to file the reply (the session lookup failed)
  if (session) {
    await saveOutbound(session.conversation.id, reply, delivery);
  }

  // Only a saved media row can be downloaded: the result is written to that row
  if (
    downloadMedia &&
    inboundId !== null &&
    MEDIA_TYPES.includes(incoming.messageType)
  ) {
    downloadMedia(inboundId, session.conversation.id);
  }
};

export { handleIncomingMessage };
