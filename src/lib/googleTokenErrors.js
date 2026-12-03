// Why google-auth-library refused an ID token, read from the start of its error message.
// Prefixes checked against google-auth-library 11.3.4 (build/src/auth/oauth2client.js).
// If an update rewords a message, that reason becomes "unknown" and npm test fails.
// Only the fixed reason leaves this module: the message itself can carry the whole token or its payload (email, sub).

const MESSAGE_PREFIXES = Object.freeze([
  {
    prefix: "Failed to retrieve verification certificates",
    reason: "certs_unavailable",
  },
  {
    prefix: "Token used too early",
    reason: "not_yet_valid",
  },
  {
    prefix: "Expiration time too far in future",
    reason: "too_far_future",
  },
  {
    prefix: "Token used too late",
    reason: "expired",
  },
  {
    prefix: "Wrong recipient",
    reason: "wrong_audience",
  },
  {
    prefix: "Invalid issuer",
    reason: "wrong_issuer",
  },
  {
    prefix: "Invalid token signature",
    reason: "bad_signature",
  },
  {
    prefix: "No pem found for envelope",
    reason: "unknown_key",
  },
]);

const reasonForVerifyError = (err) => {
  const message = typeof err?.message === "string" ? err.message : "";
  const match = MESSAGE_PREFIXES.find((entry) =>
    message.startsWith(entry.prefix),
  );
  if (!match) {
    return "unknown";
  }
  return match.reason;
};

export { reasonForVerifyError };
