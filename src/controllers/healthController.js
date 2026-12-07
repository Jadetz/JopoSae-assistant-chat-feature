import {
  getBotHealth,
  getFrozenSessions,
  getConnectionHistory,
  getHealthOverview,
  getErrorSummaries,
  getErrorDetail,
  resolveErrors,
} from "../services/healthService.js";
import { getMediaStorage } from "../services/mediaService.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { sendError, sendServiceResult, sendSuccess } from "../lib/respond.js";

const DEFAULT_HOURS = 24;
// wa_connection_events keeps 7 days, so a longer window would only look empty
const MAX_HOURS = 7 * 24;
// The values of the enums in migration 002; anything else is refused before it reaches SQL
const ERROR_LEVELS = ["critical", "warning"];
const ERROR_SOURCES = ["api", "bot"];
// Codes look like "wa.send_failed" or "api.500" (errorCodes.js).
// The length cap keeps a long URL from being sent to the database.
const ERROR_CODE_PATTERN = /^[a-z0-9]+\.[a-z0-9_]+$/;
const ERROR_CODE_MAX_LENGTH = 64;

// Missing ?hours= means the default. Anything but a whole number from 1 to MAX_HOURS
// (text, decimals, a repeated key) gives null, and the request is refused.
const parseHours = (raw) => {
  if (raw === undefined) {
    return DEFAULT_HOURS;
  }
  const hours = Number(raw);
  if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) {
    return null;
  }
  return hours;
};

// Missing or empty (?level=) means no filter. A repeated key is an array and never matches.
const parseFilter = (raw, allowed) => {
  if (raw === undefined || raw === "") {
    return { valid: true, value: null };
  }
  return { valid: allowed.includes(raw), value: raw };
};

const isValidErrorCode = (code) =>
  code.length <= ERROR_CODE_MAX_LENGTH && ERROR_CODE_PATTERN.test(code);

const handleGetBotHealth = async (req, res) => {
  const result = await getBotHealth();
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

const handleGetFrozenSessions = async (req, res) => {
  const result = await getFrozenSessions();
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

const handleGetConnectionHistory = async (req, res) => {
  const hours = parseHours(req.query.hours);
  if (hours === null) {
    return sendError(res, {
      status: 400,
      code: ERROR_CODES.API_BAD_REQUEST,
      message: `Mohon maaf, hours harus bilangan bulat dari 1 sampai ${MAX_HOURS}.`,
    });
  }
  const result = await getConnectionHistory(hours);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

const handleGetHealthOverview = async (req, res) => {
  const result = await getHealthOverview();
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

// Its own endpoint: a disk that cannot be read then breaks the media cards only, not the overview
const handleGetMediaStorage = async (req, res) => {
  const result = await getMediaStorage();
  return sendServiceResult(res, result);
};

const handleGetErrors = async (req, res) => {
  const hours = parseHours(req.query.hours);
  const level = parseFilter(req.query.level, ERROR_LEVELS);
  const source = parseFilter(req.query.source, ERROR_SOURCES);
  if (hours === null) {
    return sendError(res, {
      status: 400,
      code: ERROR_CODES.API_BAD_REQUEST,
      message: `Mohon maaf, hours harus bilangan bulat dari 1 sampai ${MAX_HOURS}.`,
    });
  }
  if (!level.valid || !source.valid) {
    return sendError(res, {
      status: 400,
      code: ERROR_CODES.API_BAD_REQUEST,
      message:
        "Mohon maaf, level harus critical atau warning, dan source harus api atau bot.",
    });
  }
  const result = await getErrorSummaries({
    hours,
    level: level.value,
    source: source.value,
  });
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

const handleGetErrorDetail = async (req, res) => {
  const { code } = req.params;
  const hours = parseHours(req.query.hours);
  if (!isValidErrorCode(code)) {
    return sendError(res, {
      status: 400,
      code: ERROR_CODES.API_BAD_REQUEST,
      message: "Mohon maaf, format kode error tidak dikenali.",
    });
  }
  if (hours === null) {
    return sendError(res, {
      status: 400,
      code: ERROR_CODES.API_BAD_REQUEST,
      message: `Mohon maaf, hours harus bilangan bulat dari 1 sampai ${MAX_HOURS}.`,
    });
  }
  const result = await getErrorDetail(code, hours);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

// resolved_by comes from the session (requireAdmin), never from the request body
const handleResolveErrors = async (req, res) => {
  const { code } = req.params;
  if (!isValidErrorCode(code)) {
    return sendError(res, {
      status: 400,
      code: ERROR_CODES.API_BAD_REQUEST,
      message: "Mohon maaf, format kode error tidak dikenali.",
    });
  }
  const result = await resolveErrors(code, req.admin.id);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

export {
  handleGetBotHealth,
  handleGetFrozenSessions,
  handleGetConnectionHistory,
  handleGetHealthOverview,
  handleGetMediaStorage,
  handleGetErrors,
  handleGetErrorDetail,
  handleResolveErrors,
};
