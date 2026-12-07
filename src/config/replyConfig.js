// Settings of the replies outside the menu (stage 6), from .env. Both may be left out, so the bot
// keeps answering before the meeting has decided them.

const DEFAULT_CONTEXT_MINUTES = 3 * 24 * 60;

const readOptionalPositiveInteger = (name, fallback) => {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
};

const replyConfig = Object.freeze({
  // How long an open consultation decides what the bot answers
  contextMinutes: readOptionalPositiveInteger(
    "CONSULTATION_CONTEXT_MINUTES",
    DEFAULT_CONTEXT_MINUTES,
  ),
  // Shown to customers as written, for example "Senin-Jumat, 08.00-16.00 WIB". Empty: not known yet.
  workingHours: process.env.ADMIN_WORKING_HOURS?.trim() ?? "",
});

export { replyConfig };
