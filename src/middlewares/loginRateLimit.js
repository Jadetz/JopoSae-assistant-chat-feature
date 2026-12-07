import { createRateLimit } from "../lib/createRateLimit.js";

// POST /api/auth/google only: at most 10 failed attempts per IP in 15 minutes.
// A successful login gives its attempt back; a 400, 401, or 403 keeps it.
const loginRateLimit = createRateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message:
    "Mohon maaf, terlalu banyak percobaan masuk. Silakan tunggu 15 menit, lalu coba lagi.",
  logMessage: "Login attempt limit reached",
});

export default loginRateLimit;
