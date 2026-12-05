import "dotenv/config";
import { startWhatsApp } from "./adapters/whatsApp/whatsAppClient.js";
import { sendText } from "./adapters/whatsApp/messageSender.js";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { handleIncomingMessage } from "./services/messageHandler.js";
import { enqueueMediaDownload } from "./services/mediaDownloader.js";
import { assertMediaDirWritable } from "./config/mediaConfig.js";
import { failStalePendingMedia } from "./repositories/messageRepository.js";
import { sessionConfig } from "./config/sessionConfig.js";
import * as sweeper from "./services/sweeper.js";
import { trackConnection } from "./services/heartbeat.js";
import logger from "./lib/logger.js";
import ERROR_CODES from "./lib/errorCodes.js";
import { reportError } from "./services/errorReporter.js";

const log = logger.child({ component: "bot" });
const START_FAILED_REPORT_LIMIT_MS = 2000;
// Media rows still 'pending' after this long are given up (see failStalePendingMedia)
const STALE_PENDING_MEDIA_MINUTES = 15;
// Baileys logs the message key (the customer JID) when it asks WhatsApp to re-upload a file,
// so its media logger stays silent.
const mediaLibraryLogger = logger.child(
  { component: "baileys-media" },
  { level: "silent" },
);

// Stops here, before connecting, when MEDIA_DIR is missing or not writable
assertMediaDirWritable();

// Messages from one customer run one at a time, so two quick messages
// cannot both create a conversation or read the same state
const queues = new Map();
const handleInOrder = (incoming, sock) => {
  const key = incoming.phoneNumber ?? incoming.jid;
  const previous = queues.get(key) ?? Promise.resolve();
  const sendReply = (text) => sendText(sock, incoming.jid, text);
  // Bound to this message and this socket: the socket changes after a reconnect
  const downloadMedia = (messageId, conversationId) =>
    enqueueMediaDownload({
      messageId,
      conversationId,
      media: incoming.media,
      fetchStream: () =>
        downloadMediaMessage(
          incoming.raw,
          "stream",
          {},
          {
            logger: mediaLibraryLogger,
            reuploadRequest: sock.updateMediaMessage,
          },
        ),
    });
  const current = previous.then(() =>
    handleIncomingMessage(incoming, sendReply, downloadMedia),
  );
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

// Files of messages from before this start can no longer be fetched
failStalePendingMedia(STALE_PENDING_MEDIA_MINUTES).catch((error) => {
  log.warn({ err: error }, "Could not clear stale pending media");
});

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
