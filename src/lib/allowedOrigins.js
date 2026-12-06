// Comma-separated list in DASHBOARD_ORIGIN. Empty means no other origin is allowed.
// Express CORS and the socket.io handshake read this one list, so the two can never disagree.
const allowedOrigins = (process.env.DASHBOARD_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export { allowedOrigins };
