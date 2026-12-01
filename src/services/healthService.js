import {
  findBotStatus,
  findSweeperStatus,
} from "../repositories/botStatusRepository.js";
import {
  findFrozenConversations,
  countFrozenConversations,
  findClosureStats,
  findTimeoutsUsed,
} from "../repositories/conversationRepository.js";
import {
  findConnectionEventsSince,
  findLastConnectionEventBefore,
} from "../repositories/waConnectionEventRepository.js";
import {
  sumRecentOccurrences,
  findErrorSummaries,
  findErrorEventsByCode,
  resolveErrorEventsByCode,
} from "../repositories/errorEventRepository.js";
import {
  pingDatabase,
  findDataChecks,
} from "../repositories/healthRepository.js";
import { catalogEntryFor } from "../lib/errorCatalog.js";
import ERROR_CODES from "../lib/errorCodes.js";

const HOUR = 60 * 60 * 1000;
// Closures and timeouts look at a week; sweeper failures at the same 24 hours as the error list
const CLOSURE_WINDOW_DAYS = 7;
const SWEEPER_FAILURE_WINDOW_HOURS = 24;

// What the dashboard gets before the bot has ever written bot_status
const NEVER_CONNECTED = {
  connection_state: null,
  online: false,
  state_changed_at: null,
  last_seen_at: null,
  offline_since: null,
};

// Frozen = still active, but quiet longer than the timeout plus two sweeper rounds.
// Both numbers come from bot_status: what the running bot uses, not this process's .env.
// null when the bot has not written them yet, so nothing gets called frozen by guesswork.
const frozenLimitMinutes = (status) => {
  if (
    !status ||
    status.idle_timeout_minutes === null ||
    status.sweeper_interval_minutes === null
  ) {
    return null;
  }
  return status.idle_timeout_minutes + 2 * status.sweeper_interval_minutes;
};

const getBotHealth = async () => {
  const status = await findBotStatus();
  if (!status) {
    return {
      message: "Bot belum pernah tersambung.",
      data: NEVER_CONNECTED,
    };
  }
  return {
    message: "Status bot berhasil diambil.",
    data: {
      connection_state: status.connection_state,
      online: status.online,
      state_changed_at: status.state_changed_at,
      last_seen_at: status.last_seen_at,
      offline_since: status.offline_since,
    },
  };
};

const getFrozenSessions = async () => {
  const limitMinutes = frozenLimitMinutes(await findBotStatus());
  if (limitMinutes === null) {
    return {
      message:
        "Batas sesi beku belum diketahui karena bot belum menulis pengaturannya.",
      data: { limit_minutes: null, sessions: [] },
    };
  }
  const sessions = await findFrozenConversations(limitMinutes);
  return {
    message: "Daftar sesi beku berhasil diambil.",
    data: { limit_minutes: limitMinutes, sessions },
  };
};

// The strip also needs the state at its left edge, so the last change before the window comes along
const getConnectionHistory = async (hours) => {
  const since = new Date(Date.now() - hours * HOUR);
  const previous = await findLastConnectionEventBefore(since);
  const events = await findConnectionEventsSince(since);
  return {
    message: "Riwayat koneksi berhasil diambil.",
    data: { hours, since, previous, events },
  };
};

// Every Kesehatan card except the bot, the frozen table and the strip, which have their own endpoints.
// A dead database fails the ping, so the endpoint answers 500 with an E-xxxx code.
const getHealthOverview = async () => {
  const pingStartedAt = performance.now();
  await pingDatabase();
  const latencyMs = Math.round(performance.now() - pingStartedAt);

  const status = await findBotStatus();
  const sweeper = await findSweeperStatus();
  const sweeperFailures = await sumRecentOccurrences(
    ERROR_CODES.SWEEPER_FAILED,
    SWEEPER_FAILURE_WINDOW_HOURS,
  );
  const limitMinutes = frozenLimitMinutes(status);
  let frozenCount = null;
  if (limitMinutes !== null) {
    frozenCount = await countFrozenConversations(limitMinutes);
  }
  const closures = await findClosureStats(CLOSURE_WINDOW_DAYS);
  const timeoutsUsed = await findTimeoutsUsed(CLOSURE_WINDOW_DAYS);
  const dataChecks = await findDataChecks();

  return {
    message: "Ringkasan kesehatan berhasil diambil.",
    data: {
      database: { ok: true, latency_ms: latencyMs },
      sweeper: {
        last_run_at: sweeper?.last_run_at ?? null,
        interval_minutes: sweeper?.interval_minutes ?? null,
        stale: sweeper?.stale ?? null,
        failed_24h: sweeperFailures,
      },
      frozen_sessions: { limit_minutes: limitMinutes, count: frozenCount },
      closures_7d: closures,
      timeouts: {
        current_minutes: status?.idle_timeout_minutes ?? null,
        used_7d: timeoutsUsed,
        // More than one value in a week: a test timeout was left in .env (brief)
        mixed: timeoutsUsed.length > 1,
      },
      data_checks: dataChecks,
    },
  };
};

// level and source are already checked by the controller; null means no filter
const getErrorSummaries = async ({ hours, level, source }) => {
  const errors = await findErrorSummaries({ hours, level, source });
  return {
    message: "Daftar error berhasil diambil.",
    data: { hours, level, source, errors },
  };
};

// Level and handling note come from the catalog, because they describe the code, not one event
const getErrorDetail = async (code, hours) => {
  const entry = catalogEntryFor(code);
  const events = await findErrorEventsByCode(code, hours);
  return {
    message: "Detail error berhasil diambil.",
    data: { code, level: entry.level, note: entry.note, hours, events },
  };
};

const resolveErrors = async (code, adminId) => {
  const resolved = await resolveErrorEventsByCode(code, adminId);
  return {
    message: `${resolved} kejadian ditandai sudah dicek.`,
    data: { code, resolved },
  };
};

export {
  getBotHealth,
  getFrozenSessions,
  getConnectionHistory,
  getHealthOverview,
  getErrorSummaries,
  getErrorDetail,
  resolveErrors,
};
