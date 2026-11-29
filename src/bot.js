import "dotenv/config";
import { startWhatsApp } from "./adapters/whatsApp/whatsAppClient.js";
import { sendText } from "./adapters/whatsApp/messageSender.js";
import { buildReply } from "./services/botService.js";
import { findOrStartConversation } from "./services/conversationService.js";
import { sessionConfig } from "./config/sessionConfig.js";
import * as sweeper from "./services/sweeper.js";
import { trackConnection } from "./services/heartbeat.js";
import logger from "./lib/logger.js";
import ERROR_CODES from "./lib/errorCodes.js";
import { reportError } from "./services/errorReporter.js";

const log = logger.child({ component: "bot" });
const START_FAILED_REPORT_LIMIT_MS = 2000;

const handleIncomingMessage = async (incoming, sock) => {
  log.info(
    {
      provider_message_id: incoming.providerMessageId,
      message_type: incoming.messageType,
    },
    "Incoming message",
  );
  let reply;
  // Outside the try so a failure after the session is known still names its conversation
  let session = null;
  try {
    // Every customer message counts as activity, text or not, so the session is decided first
    session = await findOrStartConversation(incoming);
    if (incoming.messageType !== "text") {
      reply = "_Mohon maaf, saat ini kami hanya dapat membaca pesan teks_";
    } else {
      reply = await buildReply(incoming, session);
    }
  } catch (error) {
    // reportError is never awaited in the bot: saving the event must not delay the reply
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.BOT_REPLY_FAILED,
        conversationId: session?.conversation.id,
        provider_message_id: incoming.providerMessageId,
      },
      "Failed to build reply",
    );
    reply =
      "_Mohon maaf, sistem kami sedang mengalami gangguan. Silahkan coba beberapa saat lagi_";
  }

  // A timeout can mean the message was already delivered, so a failed send is never retried.
  try {
    await sendText(sock, incoming.jid, reply);
  } catch (error) {
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.WA_SEND_FAILED,
        conversationId: session?.conversation.id,
        provider_message_id: incoming.providerMessageId,
      },
      "Failed to send reply",
    );
  }
};

// Messages from one customer run one at a time, so two quick messages
// cannot both create a conversation or read the same state
const queues = new Map();
const handleInOrder = (incoming, sock) => {
  const key = incoming.phoneNumber ?? incoming.jid;
  const previous = queues.get(key) ?? Promise.resolve();
  const current = previous.then(() => handleIncomingMessage(incoming, sock));
  // A failed message must not block the next one
  const tail = current
    .catch(() => {})
    .then(() => {
      if (queues.get(key) === tail) {
        queues.delete(key);
      }
    });
  queues.set(key, tail);
  return current;
};

// The sweeper only runs while connected: offline, every customer would look quiet
const handleConnectionChange = async (connection, statusCode) => {
  await trackConnection(connection, statusCode);
  if (connection === "open") {
    sweeper.start();
  }
  if (connection === "close") {
    sweeper.stop();
  }
};

startWhatsApp({
  onMessage: handleInOrder,
  onConnectionChange: handleConnectionChange,
  pairingNumber: process.env.WA_BOT_NUMBER,
  // Offline messages older than this are skipped instead of answered (see whatsAppClient.js)
  offlineMaxAgeMinutes: sessionConfig.offlineMessageMaxAgeMinutes,
}).catch(async (error) => {
  // The only awaited report in the bot, because the process exits right after.
  // Capped at 2 seconds: a pg pool without connectionTimeoutMillis can wait forever on a dead database.
  const timeLimit = new Promise((resolve) => {
    setTimeout(resolve, START_FAILED_REPORT_LIMIT_MS);
  });
  await Promise.race([
    reportError(
      log,
      { err: error, code: ERROR_CODES.BOT_START_FAILED },
      "Bot failed to start",
    ),
    timeLimit,
  ]);
  process.exit(1);
});
