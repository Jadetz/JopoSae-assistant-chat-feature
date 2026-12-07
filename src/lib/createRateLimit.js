import { rateLimit } from "express-rate-limit";
import ERROR_CODES from "./errorCodes.js";
import logger from "./logger.js";
import { sendError } from "./respond.js";
import { reportError } from "../services/errorReporter.js";

const log = logger.child({ component: "rate-limit" });

// One rate limit middleware, so every limit answers and logs the same way.
// Counted per IP, unless options.keyGenerator says otherwise. The counts live in memory: they
// reset when the API restarts, and they only work because one API process runs.
// message: what the admin reads. logMessage: what the log says.
const createRateLimit = ({ message, logMessage, ...options }) =>
  rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...options,
    handler: (req, res) => {
      // Logged once per visitor per window (the first refused request), so a flood of 429s
      // cannot flood the log
      if (req.rateLimit.used === req.rateLimit.limit + 1) {
        reportError(
          log,
          {
            code: ERROR_CODES.API_RATE_LIMITED,
            ip: req.ip,
            admin_id: req.admin?.id,
          },
          logMessage,
        );
      }
      return sendError(res, {
        status: 429,
        code: ERROR_CODES.API_RATE_LIMITED,
        message,
      });
    },
  });

export { createRateLimit };
