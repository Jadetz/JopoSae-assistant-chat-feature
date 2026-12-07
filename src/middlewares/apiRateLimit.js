import { createRateLimit } from "../lib/createRateLimit.js";

// Everything under /api: at most 1,000 requests per IP in a minute. It stops a flood before the
// body is read and before the session is looked up. Loose on purpose: an office shares one IP, and
// one dashboard asks up to about 60 times a minute while many customers are chatting.
const apiRateLimit = createRateLimit({
  windowMs: 60 * 1000,
  limit: 1000,
  message:
    "Mohon maaf, terlalu banyak permintaan. Silakan tunggu 1 menit, lalu coba lagi.",
  logMessage: "API request limit reached",
});

export default apiRateLimit;
