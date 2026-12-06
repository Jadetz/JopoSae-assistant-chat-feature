import { withTransaction } from "../db.js";
import logger from "../lib/logger.js";
import { verifyGoogleIdToken } from "../adapters/google/idTokenVerifier.js";
import { createSessionToken, hashSessionToken } from "../lib/sessionToken.js";
import {
  findAdminByGoogleSub,
  findAdminByEmail,
  recordAdminLogin,
} from "../repositories/adminRepository.js";
import {
  deleteExpiredSessions,
  createSession,
  deleteSessionByTokenHash,
} from "../repositories/adminSessionRepository.js";
import { isAllowedGoogleAccount } from "../lib/googleAccountFilter.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { reportError } from "./errorReporter.js";
import { disconnectSession } from "../realtime/socketRegistry.js";
const log = logger.child({
  component: "auth",
});
// Fixed session length; expires_at is set at login and never extended.
const SESSION_TTL_DAYS = 7;

const INVALID_TOKEN_MESSAGE =
  "Mohon maaf, login Google gagal. Silakan coba lagi.";
const UNVERIFIED_EMAIL_MESSAGE =
  "Mohon maaf, email akun Google Anda belum terverifikasi. Verifikasi email di akun Google terlebih dahulu, lalu coba lagi.";
// One text for every "not on the list" case, so the login page never reveals
// which emails are registered, revoked, or tied to another Google account.
const NOT_ALLOWED_MESSAGE =
  "Mohon maaf, email ini belum terdaftar sebagai admin. Silakan minta owner menambahkan email Anda.";

// Logs and stores the reason by code only (no email, no token), then returns the failure for the controller.
// Not awaited: the login answer must not wait on saving the event.
const reject = (statusCode, code, message, adminId = null) => {
  reportError(
    log,
    {
      code,
      admin_id: adminId,
    },
    "Login rejected",
  );
  return {
    success: false,
    statusCode,
    code,
    message,
  };
};

// Only these reasons point at the server itself (its clock, its network). Every other reason,
// "unknown" included, can come from a stranger and is reported as auth.invalid_token (warning).
const REPORTED_CODE_BY_REASON = Object.freeze({
  not_yet_valid: ERROR_CODES.AUTH_CLOCK_SKEW,
  too_far_future: ERROR_CODES.AUTH_CLOCK_SKEW,
  certs_unavailable: ERROR_CODES.AUTH_GOOGLE_UNREACHABLE,
});

// Like reject, but the reported code follows the reason while the browser always gets
// auth.invalid_token: a stranger must not learn that the server clock is wrong.
// The reason comes from a fixed list (googleTokenErrors.js), so it is safe to store.
const rejectToken = (reason) => {
  const reportedCode =
    REPORTED_CODE_BY_REASON[reason] ?? ERROR_CODES.AUTH_INVALID_TOKEN;
  reportError(
    log,
    {
      code: reportedCode,
    },
    `Login rejected (${reason})`,
  );
  return {
    success: false,
    statusCode: 401,
    code: ERROR_CODES.AUTH_INVALID_TOKEN,
    message: INVALID_TOKEN_MESSAGE,
  };
};

const loginWithGoogle = async (credential) => {
  const { payload: identity, reason } = await verifyGoogleIdToken(credential);
  if (!identity) {
    return rejectToken(reason);
  }
  if (identity.email_verified !== true) {
    return reject(
      403,
      ERROR_CODES.AUTH_EMAIL_UNVERIFIED,
      UNVERIFIED_EMAIL_MESSAGE,
    );
  }
  const email = identity.email.trim().toLowerCase();
  if (!isAllowedGoogleAccount(identity.hd, email)) {
    return reject(
      403,
      ERROR_CODES.AUTH_DOMAIN_NOT_ALLOWED,
      NOT_ALLOWED_MESSAGE,
    );
  }
  // The token check above may wait on the network, so the transaction opens only now.
  return withTransaction(async (client) => {
    const admin =
      (await findAdminByGoogleSub(identity.sub, client)) ??
      (await findAdminByEmail(email, client));
    if (!admin) {
      return reject(403, ERROR_CODES.AUTH_NOT_REGISTERED, NOT_ALLOWED_MESSAGE);
    }
    if (admin.google_sub !== null && admin.google_sub !== identity.sub) {
      return reject(
        403,
        ERROR_CODES.AUTH_ACCOUNT_MISMATCH,
        NOT_ALLOWED_MESSAGE,
        admin.id,
      );
    }
    if (admin.revoked_at !== null) {
      return reject(
        403,
        ERROR_CODES.AUTH_ACCESS_REVOKED,
        NOT_ALLOWED_MESSAGE,
        admin.id,
      );
    }
    const profile = await recordAdminLogin(
      admin.id,
      identity.sub,
      identity.name ?? null,
      client,
    );
    await deleteExpiredSessions(admin.id, client);
    const token = createSessionToken();
    const session = await createSession(
      admin.id,
      hashSessionToken(token),
      SESSION_TTL_DAYS,
      client,
    );
    log.info(
      {
        admin_id: admin.id,
      },
      "Admin signed in",
    );
    return {
      success: true,
      message: "Login berhasil.",
      data: {
        admin: profile,
      },
      session: {
        token,
        expiresAt: session.expires_at,
      },
    };
  });
};
// Deletes the session behind this cookie value, if any. Safe to call twice.
const logoutSession = async (token) => {
  if (typeof token !== "string" || token === "") {
    return;
  }
  const session = await deleteSessionByTokenHash(hashSessionToken(token));
  if (session) {
    // Live chat sockets opened with this login close too; other logins of the admin stay
    disconnectSession(session.id);
    log.info({ admin_id: session.admin_id }, "Admin signed out");
  }
};
export { loginWithGoogle, logoutSession };
