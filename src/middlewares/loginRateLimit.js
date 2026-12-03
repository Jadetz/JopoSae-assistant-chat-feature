import { rateLimit } from "express-rate-limit";
import ERROR_CODES from "../lib/errorCodes.js";
import logger from "../lib/logger.js";
import { sendError } from "../lib/respond.js";
import { reportError } from "../services/errorReporter.js";

const log = logger.child({ component: "auth" });

const WINDOW_MINUTES = 15;
const MAX_FAILED_ATTEMPTS = 10;

// POST /api/auth/google only: at most 10 failed attempts per IP in 15 minutes.
// A successful login gives its attempt back; a 400, 401, or 403 keeps it.
// The counts live in memory, so they reset when the API restarts.
const loginRateLimit = rateLimit({
  windowMs: WINDOW_MINUTES * 60 * 1000,
  limit: MAX_FAILED_ATTEMPTS,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => {
    // Logged once per IP per window (the first refused attempt), so a flood of 429s cannot flood the log
    if (req.rateLimit.used === req.rateLimit.limit + 1) {
      reportError(
        log,
        { code: ERROR_CODES.API_RATE_LIMITED, ip: req.ip },
        "Login attempt limit reached",
      );
    }
    return sendError(res, {
      status: 429,
      code: ERROR_CODES.API_RATE_LIMITED,
      message:
        "Mohon maaf, terlalu banyak percobaan masuk. Silakan tunggu 15 menit, lalu coba lagi.",
    });
  },
});

export default loginRateLimit;
