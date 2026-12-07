import { loginConfig } from "../config/loginConfig.js";

// Which Google accounts may sign in (KEPUTUSAN entry 16).
// Workspace: the token's hd claim equals ALLOWED_GOOGLE_DOMAIN.
// Gmail backup: no hd and an @gmail.com address, only when ALLOW_GMAIL_ACCOUNTS is "true".
// loginConfig makes sure that at least one of the two is set.
const GMAIL_SUFFIX = "@gmail.com";
const { allowedDomain, allowGmail } = loginConfig;

const isAllowedGoogleAccount = (hd, email) => {
  if (allowedDomain !== "" && hd === allowedDomain) {
    return true;
  }
  return allowGmail && !hd && email.endsWith(GMAIL_SUFFIX);
};

// The same rule before the first login, when there is no token and so no hd claim yet:
// the address must end in @<ALLOWED_GOOGLE_DOMAIN>, or in @gmail.com when Gmail is allowed.
// Used when an owner invites someone, so the owner learns at once that the person could not sign in.
const isInvitableEmail = (email) => {
  if (allowedDomain !== "" && email.endsWith(`@${allowedDomain}`)) {
    return true;
  }
  return allowGmail && email.endsWith(GMAIL_SUFFIX);
};

export { isAllowedGoogleAccount, isInvitableEmail };
