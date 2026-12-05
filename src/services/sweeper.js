import { sessionConfig } from "../config/sessionConfig.js";
import { closeIdleConversations } from "../repositories/conversationRepository.js";
import { markSweeperRun } from "../repositories/botStatusRepository.js";
import { deleteOldErrorEvents } from "../repositories/errorEventRepository.js";
import { deleteOldConnectionEvents } from "../repositories/waConnectionEventRepository.js";
import { failStalePendingMedia } from "../repositories/messageRepository.js";
import { reportError } from "./errorReporter.js";
import logger from "../lib/logger.js";
import ERROR_CODES from "../lib/errorCodes.js";
const MINUTE = 60 * 1000;
// How long stored history is kept (PRD): errors 90 days, connection changes 7 days
const ERROR_EVENT_RETENTION_DAYS = 90;
const CONNECTION_EVENT_RETENTION_DAYS = 7;
// A media download older than this is given up: its WhatsApp message object is gone
const STALE_PENDING_MEDIA_MINUTES = 15;
const log = logger.child({
  component: "sweeper",
});
// Only one sweeper per process, however often the connection opens
let startTimer = null; // initial delay
let sweepTimer = null; // repeats every sweeperIntervalMinutes

// Close every conversation whose customer went quiet, then record that the round succeeded
const closeIdleSessions = async () => {
  try {
    const closed = await closeIdleConversations(
      sessionConfig.idleTimeoutMinutes,
    );
    await markSweeperRun();
    log.info(
      {
        closed: closed.length,
      },
      "Sweep finished",
    );
  } catch (error) {
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.SWEEPER_FAILED,
      },
      "Sweep failed",
    );
  }
};

// Each cleanup has its own try, so one failing delete never blocks the other
const deleteOldHistory = async () => {
  try {
    await deleteOldErrorEvents(ERROR_EVENT_RETENTION_DAYS);
  } catch (error) {
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.SWEEPER_FAILED,
      },
      "Old error events cleanup failed",
    );
  }
  try {
    await deleteOldConnectionEvents(CONNECTION_EVENT_RETENTION_DAYS);
  } catch (error) {
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.SWEEPER_FAILED,
      },
      "Old connection events cleanup failed",
    );
  }
  try {
    await failStalePendingMedia(STALE_PENDING_MEDIA_MINUTES);
  } catch (error) {
    reportError(
      log,
      {
        err: error,
        code: ERROR_CODES.SWEEPER_FAILED,
      },
      "Stale pending media cleanup failed",
    );
  }
};

// One round. Closing sessions comes first: the cleanup is housekeeping and must never delay it.
// Errors are logged, never thrown.
const sweep = async () => {
  await closeIdleSessions();
  await deleteOldHistory();
};

// Wait first, so messages sent while the bot was offline are processed before anything is closed
const start = () => {
  if (startTimer || sweepTimer) {
    return;
  }
  startTimer = setTimeout(() => {
    startTimer = null;
    sweep();
    sweepTimer = setInterval(
      sweep,
      sessionConfig.sweeperIntervalMinutes * MINUTE,
    );
  }, sessionConfig.sweeperStartDelayMinutes * MINUTE);
};

const stop = () => {
  clearTimeout(startTimer);
  clearInterval(sweepTimer);
  startTimer = null;
  sweepTimer = null;
};

export { start, stop };
