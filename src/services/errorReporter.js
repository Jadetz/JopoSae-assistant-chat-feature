import { catalogEntryFor } from "../lib/errorCatalog.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { recordErrorEvent } from "../repositories/errorEventRepository.js";

const STORED_MESSAGE_MAX_LENGTH = 500;
// The endpoint path comes from the request URL, so its length is capped too
const STORED_ENDPOINT_MAX_LENGTH = 200;
// Cut before scrubbing so the patterns below never run over a huge library message
const SCRUB_INPUT_MAX_LENGTH = 1000;

// Library messages (Baileys, pg) are not ours and may echo a JID, a phone number, or an email.
// Anything around an "@" and any run of 8+ digits is masked before it reaches the database.
const scrubMessage = (text) =>
  text
    .slice(0, SCRUB_INPUT_MAX_LENGTH)
    .replace(/[^\s@]+@[^\s@]+/g, "[email]")
    .replace(/\d{8,}/g, "[number]")
    .slice(0, STORED_MESSAGE_MAX_LENGTH);

// The fixed message from the call site, plus err.message when there is one
const buildStoredMessage = (message, err) => {
  if (typeof err?.message === "string" && err.message !== "") {
    return scrubMessage(`${message}: ${err.message}`);
  }
  return scrubMessage(message);
};

// Returns whether the event was saved. Never rejects: a failed insert is only logged, through the plain logger and not through
// reportError, so a dead database cannot start a loop of reports about failed reports.
const storeEvent = async (log, event) => {
  try {
    await recordErrorEvent(event);
    return true;
  } catch (writeError) {
    log.warn(
      {
        err: writeError,
        code: ERROR_CODES.DB_ERROR_EVENT_WRITE_FAILED,
        failed_code: event.code,
      },
      "Failed to store error event",
    );
    return false;
  }
};

// Log an error like log.error(obj, msg) does, then save it to error_events when the catalog says so.
// fields: code (required), and when known err, conversationId, messageId, endpoint, refCode.
// messageId is the customer message (messages.id) the error is about, for the Live Chat link.
// Any other field (provider_message_id, admin_id, reason) goes to the log only.
// Returns a promise of whether the event is in error_events; it never rejects. The bot never awaits it, so a slow database
// cannot delay a reply.
const reportError = (log, fields, message) => {
  const {
    code,
    err,
    conversationId,
    messageId,
    endpoint,
    refCode,
    ...logOnlyFields
  } = fields;
  const entry = catalogEntryFor(code);

  // Missing values stay undefined here on purpose: pino leaves undefined keys out of the line
  const logFields = {
    ...logOnlyFields,
    err,
    code,
    ref_code: refCode,
    conversation_id: conversationId,
    message_id: messageId,
    endpoint,
  };
  if (entry.level === "critical") {
    log.error(logFields, message);
  } else {
    log.warn(logFields, message);
  }

  if (!entry.store) {
    return Promise.resolve(false);
  }
  return storeEvent(log, {
    source: process.env.LOG_SOURCE,
    code,
    level: entry.level,
    message: buildStoredMessage(message, err),
    refCode: refCode ?? null,
    conversationId: conversationId ?? null,
    messageId: messageId ?? null,
    endpoint: endpoint?.slice(0, STORED_ENDPOINT_MAX_LENGTH) ?? null,
  });
};

export { reportError };
