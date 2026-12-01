import {
  getSummary,
  getDaily,
  getLastScreens,
  getConsultationStats,
} from "../services/statsService.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { sendError, sendSuccess } from "../lib/respond.js";

// The three choices of the period picker and how many WIB days each covers (brief, section 7)
const PERIOD_DAYS = {
  today: 1,
  "7d": 7,
  "30d": 30,
};
const DEFAULT_PERIOD = "7d";

// Missing ?period= means the default. A known name gives { name, days }; anything else gives null.
// Object.hasOwn, not PERIOD_DAYS[raw] alone: ?period=constructor would find a property of every object.
// typeof: a repeated key (?period=7d&period=30d) arrives as an array.
const parsePeriod = (raw) => {
  if (raw === undefined) {
    return { name: DEFAULT_PERIOD, days: PERIOD_DAYS[DEFAULT_PERIOD] };
  }
  if (typeof raw !== "string" || !Object.hasOwn(PERIOD_DAYS, raw)) {
    return null;
  }
  return { name: raw, days: PERIOD_DAYS[raw] };
};

const sendBadPeriod = (res) =>
  sendError(res, {
    status: 400,
    code: ERROR_CODES.API_BAD_REQUEST,
    message: "Mohon maaf, period harus today, 7d, atau 30d.",
  });

const handleGetSummary = async (req, res) => {
  const period = parsePeriod(req.query.period);
  if (period === null) {
    return sendBadPeriod(res);
  }
  const result = await getSummary(period);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

const handleGetDaily = async (req, res) => {
  const period = parsePeriod(req.query.period);
  if (period === null) {
    return sendBadPeriod(res);
  }
  const result = await getDaily(period);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

const handleGetLastScreens = async (req, res) => {
  const period = parsePeriod(req.query.period);
  if (period === null) {
    return sendBadPeriod(res);
  }
  const result = await getLastScreens(period);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

const handleGetConsultationStats = async (req, res) => {
  const period = parsePeriod(req.query.period);
  if (period === null) {
    return sendBadPeriod(res);
  }
  const result = await getConsultationStats(period);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

export {
  handleGetSummary,
  handleGetDaily,
  handleGetLastScreens,
  handleGetConsultationStats,
};
