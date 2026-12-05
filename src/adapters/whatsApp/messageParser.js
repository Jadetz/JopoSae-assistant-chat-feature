import {
  getContentType,
  isJidGroup,
  isJidStatusBroadcast,
  isLidUser,
  jidNormalizedUser,
  normalizeMessageContent,
  toNumber,
  isJidNewsletter,
} from "@whiskeysockets/baileys";
import logger from "../../lib/logger.js";

const log = logger.child({
  component: "whatsapp",
});
// messageTimestamp is in seconds and can be a number or a Long object, toNumber handles both
const sentAtOf = (waMessage) => {
  const seconds = toNumber(waMessage.messageTimestamp);
  if (!seconds) {
    log.warn(
      {
        provider_message_id: waMessage.key.id,
      },
      "Message has no timestamp, using current time",
    );
    return new Date();
  }
  return new Date(seconds * 1000);
};

// Reactions, edits, deletions and poll votes are not new messages from the customer
const IGNORED_CONTENT_TYPES = [
  "reactionMessage",
  "encReactionMessage",
  "protocolMessage",
  "pollUpdateMessage",
  "keepInChatMessage",
  "pinInChatMessage",
];

// Content keys that carry a file, and the message_type each is stored as (task 45 downloads them).
// documentWithCaptionMessage needs no entry: normalizeMessageContent already unwraps it to
// documentMessage. ptvMessage is the round "video note"; audioMessage with ptt set is a voice note.
const MEDIA_TYPES = {
  imageMessage: "image",
  stickerMessage: "sticker",
  videoMessage: "video",
  ptvMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
};

// mime is stored only to be shown; the server never serves a file by it. Capped so a hostile
// value cannot grow the row. media_file_name is varchar(255) in migration 005b.
const MIME_MAX_LENGTH = 100;
const FILE_NAME_MAX_LENGTH = 255;

// A text field WhatsApp reported, cut to maxLength, or null when it is not a non-empty string
const reportedText = (value, maxLength) =>
  typeof value === "string" && value !== "" ? value.slice(0, maxLength) : null;

// fileLength is a number or a Long and can lie; it is a hint only (task 45 counts real bytes).
// null when it is missing or not a whole number of 0 or more. Checked before toNumber,
// which turns a missing value into 0 and would make an unknown size look like an empty file.
const reportedSize = (value) => {
  if (value === undefined || value === null) {
    return null;
  }
  const size = toNumber(value);
  return Number.isSafeInteger(size) && size >= 0 ? size : null;
};

// What WhatsApp says about the file: { mime, sizeBytes, fileName }. Nothing here is trusted.
const mediaInfoOf = (mediaContent, messageType) => ({
  mime: reportedText(mediaContent.mimetype, MIME_MAX_LENGTH),
  sizeBytes: reportedSize(mediaContent.fileLength),
  fileName:
    messageType === "document"
      ? reportedText(mediaContent.fileName, FILE_NAME_MAX_LENGTH)
      : null,
});

const messageTypeOf = (text, mediaType, mediaContent) => {
  if (text !== null) {
    return "text";
  }
  if (mediaType === "audio" && mediaContent.ptt === true) {
    return "voice_note";
  }
  return mediaType ?? "unknown";
};

const parseIncomingMessage = (waMessage) => {
  const { key, message, pushName } = waMessage;
  // No content, or sent by the bot itself: never reply to our own messages
  if (!message || key.fromMe === true) {
    return null;
  }

  const jid = key.remoteJid;
  // Only private chats: skip groups, status updates and channels
  if (
    !jid ||
    isJidGroup(jid) ||
    isJidStatusBroadcast(jid) ||
    isJidNewsletter(jid)
  ) {
    return null;
  }
  // Unwrap ephemeral/view-once wrappers, then read the main content key (e.g. "conversation")
  const content = normalizeMessageContent(message);
  const contentType = getContentType(content);
  if (!contentType || IGNORED_CONTENT_TYPES.includes(contentType)) {
    return null;
  }
  const text =
    content?.conversation ?? content?.extendedTextMessage?.text ?? null;
  const phoneId = isLidUser(jid) ? key.remoteJidAlt : jid;
  const phoneNumber = phoneId ? jidNormalizedUser(phoneId).split("@")[0] : null;
  const mediaType = MEDIA_TYPES[contentType] ?? null;
  const mediaContent = mediaType ? content[contentType] : null;
  const messageType = messageTypeOf(text, mediaType, mediaContent);

  return {
    jid,
    phoneNumber,
    displayName: pushName ?? null,
    text,
    messageType,
    // Written by the customer: stored as the message body, never logged (logger.js redacts it)
    caption: mediaContent ? reportedText(mediaContent.caption, Infinity) : null,
    media: mediaContent ? mediaInfoOf(mediaContent, messageType) : null,
    providerMessageId: key.id,
    sentAt: sentAtOf(waMessage),
    // The original message, needed by Baileys to download the file (task 45). Holds the JID and
    // the content, so it must never be passed to the logger.
    raw: waMessage,
  };
};

export { parseIncomingMessage };
