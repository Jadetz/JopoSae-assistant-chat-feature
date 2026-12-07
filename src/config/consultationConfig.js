// When a consultation without news needs attention (stage 8), from .env, checked once at start.
// Only the API imports this file: the bot does not need these settings to answer customers.

const readPositiveInteger = (name) => {
  const raw = process.env[name];
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
};

const consultationConfig = Object.freeze({
  checkAfterMinutes: readPositiveInteger("CONSULTATION_CHECK_AFTER_MINUTES"),
  lateAfterMinutes: readPositiveInteger("CONSULTATION_LATE_AFTER_MINUTES"),
});

if (
  consultationConfig.lateAfterMinutes <= consultationConfig.checkAfterMinutes
) {
  throw new Error(
    "CONSULTATION_LATE_AFTER_MINUTES must be larger than CONSULTATION_CHECK_AFTER_MINUTES",
  );
}

export { consultationConfig };
