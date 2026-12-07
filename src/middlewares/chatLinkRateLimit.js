import { createRateLimit } from "../lib/createRateLimit.js";

// POST /api/consultations/:id/chat-link, the only answer with a full phone number: at most 30 per
// admin in 10 minutes. Enough for a busy morning, too slow to copy every customer's number with a
// stolen session. Counted per admin, not per IP, so it needs requireAdmin in front of it.
const chatLinkRateLimit = createRateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  keyGenerator: (req) => String(req.admin.id),
  message:
    "Mohon maaf, terlalu banyak chat pelanggan yang dibuka. Silakan tunggu 10 menit, atau cari kodenya di WhatsApp admin.",
  logMessage: "Customer chat link limit reached",
});

export default chatLinkRateLimit;
