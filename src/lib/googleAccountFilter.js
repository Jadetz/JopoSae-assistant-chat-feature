// Which Google accounts may sign in (KEPUTUSAN entry 16).
// Workspace: the token's hd claim equals ALLOWED_GOOGLE_DOMAIN.
// Gmail backup: no hd and an @gmail.com address, only when ALLOW_GMAIL_ACCOUNTS is "true".
// With neither key set, every domain passes (local development).
const GMAIL_SUFFIX = "@gmail.com";

const isAllowedGoogleAccount = (hd, email) => {
  const allowedDomain = process.env.ALLOWED_GOOGLE_DOMAIN?.trim() ?? "";
  const allowGmail = process.env.ALLOW_GMAIL_ACCOUNTS?.trim() === "true";
  if (allowedDomain === "" && !allowGmail) {
    return true;
  }
  if (allowedDomain !== "" && hd === allowedDomain) {
    return true;
  }
  return allowGmail && !hd && email.endsWith(GMAIL_SUFFIX);
};

// The same rule before the first login, when there is no token and so no hd claim yet:
// the address must end in @<ALLOWED_GOOGLE_DOMAIN>, or in @gmail.com when Gmail is allowed.
// Used when an owner invites someone, so the owner learns at once that the person could not sign in.
const isInvitableEmail = (email) => {
  const allowedDomain = process.env.ALLOWED_GOOGLE_DOMAIN?.trim() ?? "";
  const allowGmail = process.env.ALLOW_GMAIL_ACCOUNTS?.trim() === "true";
  if (allowedDomain === "" && !allowGmail) {
    return true;
  }
  if (allowedDomain !== "" && email.endsWith(`@${allowedDomain}`)) {
    return true;
  }
  return allowGmail && email.endsWith(GMAIL_SUFFIX);
};

export { isAllowedGoogleAccount, isInvitableEmail };
