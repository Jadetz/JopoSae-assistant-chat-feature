import PG from "pg";
import { connectionConfig } from "../db.js";
import logger from "../lib/logger.js";
import ERROR_CODES from "../lib/errorCodes.js";
import {
  getMessageEvent,
  getCardOfConversation,
} from "../services/chatService.js";
import { reportError } from "../services/errorReporter.js";
import { emitToAdmins, markLiveDown, markLiveUp } from "./socketRegistry.js";

// Turns the database's live_chat notices (triggers in migration 005b) into socket events.
// A notice carries only { type, op, id }; the row itself is read here, after the commit,
// so message text never travels through pg_notify (brief section 5).

const log = logger.child({ component: "live-listener" });

const CHANNEL = "live_chat";
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30 * 1000;
// A shorter gap is a hiccup that resync repairs; from here on it goes to Kesehatan sistem
const REPORT_AFTER_MS = 60 * 1000;

// Notices are handled one at a time, in arrival order, so message:new events reach the
// dashboard in the order the messages were saved.
let queue = Promise.resolve();

const handleNotice = async (payload) => {
  let notice;
  try {
    notice = JSON.parse(payload);
  } catch {
    log.warn("Live chat notice is not JSON, ignored");
    return;
  }
  if (!Number.isInteger(notice?.id)) {
    log.warn("Live chat notice without an id, ignored");
    return;
  }

  if (notice.type === "message") {
    const event = await getMessageEvent(notice.id);
    if (event === null) {
      return;
    }
    if (notice.op === "insert") {
      emitToAdmins("message:new", event);
    } else {
      emitToAdmins("message:update", { message: event.message });
    }
    return;
  }
  if (notice.type === "conversation") {
    const contact = await getCardOfConversation(notice.id);
    if (contact !== null) {
      emitToAdmins("conversation:update", { contact });
    }
    return;
  }
  log.warn({ type: notice.type }, "Live chat notice of unknown type, ignored");
};

const queueNotice = (payload) => {
  queue = queue
    .then(() => handleNotice(payload))
    .catch((error) => {
      // One notice that fails must not stop the ones behind it
      log.error(
        { err: error, code: ERROR_CODES.API_500 },
        "Live chat notice failed",
      );
    });
};

// The current outage, or null: { since, timer, stored }. stored: the promise of the report, once made.
let outage = null;

const reportOutage = () =>
  reportError(
    log,
    { code: ERROR_CODES.LIVE_LISTENER_DOWN },
    "Live chat listener is down",
  );

const beginOutage = () => {
  if (outage !== null) {
    return;
  }
  const started = { since: Date.now(), stored: null };
  started.timer = setTimeout(() => {
    started.stored = reportOutage();
  }, REPORT_AFTER_MS);
  outage = started;
};

// Usually the database itself was away, and then the report could not be saved either. So a report
// that did not make it is sent again now that the database answers.
const endOutage = async () => {
  if (outage === null) {
    return;
  }
  const ended = outage;
  outage = null;
  clearTimeout(ended.timer);
  log.info({ down_ms: Date.now() - ended.since }, "Live chat listener is back");
  if (ended.stored !== null && !(await ended.stored)) {
    await reportOutage();
  }
};

// One pg.Client of its own, never from the pool: LISTEN belongs to one connection, and a
// pooled connection would be handed to other queries. On a lost connection: try again after
// 1 s, doubling up to 30 s while it keeps failing, then send resync, because PostgreSQL does
// not replay the notices sent while nobody was listening.
// waitMs: how long to wait if this attempt fails.
const connect = async (waitMs) => {
  const client = new PG.Client(connectionConfig);
  let retried = false;
  // error and end can both fire for one lost connection; only the first schedules a retry
  const retry = (wait) => {
    if (retried) {
      return;
    }
    retried = true;
    beginOutage();
    client.end().catch(() => {});
    setTimeout(() => connect(Math.min(wait * 2, RETRY_MAX_MS)), wait);
  };

  // Without an error listener, a dropped connection would crash the whole API
  client.on("error", (error) => {
    log.warn({ err: error }, "Live chat listener connection error");
    retry(RETRY_MIN_MS);
  });
  client.on("end", () => retry(RETRY_MIN_MS));
  client.on("notification", (message) => queueNotice(message.payload));

  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL};`);
  } catch (error) {
    log.warn(
      { err: error, retry_in_ms: waitMs },
      "Live chat listener cannot connect",
    );
    // Only now, not at the first drop: most drops are over within a second
    markLiveDown();
    retry(waitMs);
    return;
  }
  log.info("Live chat listener ready");
  // Harmless on the very first start (no socket yet); after a drop it fills the gap
  markLiveUp();
  await endOutage();
};

const startLiveChatListener = () => {
  connect(RETRY_MIN_MS);
};

export { startLiveChatListener, handleNotice };
