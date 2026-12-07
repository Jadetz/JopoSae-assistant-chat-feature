// Error codes shared by the API and the bot, pattern "<source>.<event>".
// One list so no file mistypes a code. Level, storage, and handling notes per code live in errorCatalog.js.
const ERROR_CODES = Object.freeze({
  // HTTP (API)
  API_BAD_REQUEST: "api.bad_request",
  API_INVALID_JSON: "api.invalid_json",
  API_NOT_FOUND: "api.not_found",
  API_ROUTE_NOT_FOUND: "api.route_not_found",
  API_500: "api.500",
  API_RATE_LIMITED: "api.rate_limited",
  API_CONFLICT: "api.conflict",
  API_FORBIDDEN: "api.forbidden",
  // WhatsApp connection
  WA_DISCONNECTED: "wa.disconnected",
  WA_LOGGED_OUT: "wa.logged_out",
  WA_SEND_FAILED: "wa.send_failed",
  WA_PAIRING_FAILED: "wa.pairing_failed",
  WA_RECONNECT_FAILED: "wa.reconnect_failed",
  // Bot process
  BOT_REPLY_FAILED: "bot.reply_failed",
  BOT_START_FAILED: "bot.start_failed",
  BOT_MESSAGE_SAVE_FAILED: "bot.message_save_failed",
  // Media (stage 5)
  MEDIA_DISK_LOW: "media.disk_low",
  MEDIA_DOWNLOAD_FAILED: "media.download_failed",
  // Live chat (API)
  LIVE_LISTENER_DOWN: "live.listener_down",
  // Background jobs
  SWEEPER_FAILED: "sweeper.failed",
  HEARTBEAT_FAILED: "heartbeat.failed",
  BACKUP_FAILED: "backup.failed",
  // Database
  DB_POOL_ERROR: "db.pool_error",
  DB_ERROR_EVENT_WRITE_FAILED: "db.error_event_write_failed",
  // Dashboard login
  AUTH_INVALID_TOKEN: "auth.invalid_token",
  AUTH_CLOCK_SKEW: "auth.clock_skew",
  AUTH_GOOGLE_UNREACHABLE: "auth.google_unreachable",
  AUTH_EMAIL_UNVERIFIED: "auth.email_unverified",
  AUTH_DOMAIN_NOT_ALLOWED: "auth.domain_not_allowed",
  AUTH_NOT_REGISTERED: "auth.not_registered",
  AUTH_ACCOUNT_MISMATCH: "auth.account_mismatch",
  AUTH_ACCESS_REVOKED: "auth.access_revoked",
  AUTH_SESSION_REQUIRED: "auth.session_required",
});

export default ERROR_CODES;
