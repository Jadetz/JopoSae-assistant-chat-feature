import { withTransaction } from "../db.js";
import logger from "../lib/logger.js";
import {
  findActiveAdmins,
  findActiveAdminById,
  findAdminByEmail,
  insertAdmin,
  restoreAdmin,
  lockActiveOwners,
  lockAdminById,
  markAdminRevoked,
  deleteAdmin,
} from "../repositories/adminRepository.js";
import { deleteAllSessionsOf } from "../repositories/adminSessionRepository.js";
import { disconnectAdmin } from "../realtime/socketRegistry.js";
import { isInvitableEmail } from "../lib/googleAccountFilter.js";
import { parseId, checkBodyShape } from "../lib/requestInput.js";
import { fail, succeed } from "../lib/serviceResult.js";

// Kelola admin (MD/kontrak-api-tahap-4.md section 6). Owner-only: requireOwner guards the router.
// Emails never go to the log, only admin ids (same rule as authService).
const log = logger.child({
  component: "admins",
});

const ROLES = ["owner", "engineer"];
const INVITE_FIELDS = ["email", "role"];
// Longest address the mail standards allow; also keeps an absurd body out of the table.
const EMAIL_MAX_LENGTH = 254;
// One @, something before it, a dot after it, no spaces. Google checks the real account at login.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INVALID_ID_MESSAGE = "Mohon maaf, ID admin tidak valid.";
const NOT_FOUND_MESSAGE = "Mohon maaf, admin tidak ditemukan.";

const listAdmins = async () => {
  const admins = await findActiveAdmins();
  return succeed(200, "Daftar admin berhasil diambil.", admins);
};

// email and role of an invite body: { values } or { message }.
// The address is trimmed and lowercased, as admins.email has a lowercase CHECK.
const readInvite = (body) => {
  const shapeError = checkBodyShape(body, INVITE_FIELDS);
  if (shapeError !== null) {
    return { message: shapeError };
  }
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
    return { message: "Mohon maaf, alamat email tidak valid." };
  }
  if (!ROLES.includes(body.role)) {
    return { message: "Mohon maaf, peran harus owner atau engineer." };
  }
  if (!isInvitableEmail(email)) {
    return {
      message:
        "Mohon maaf, email ini tidak akan bisa masuk: domainnya tidak diizinkan untuk login dashboard.",
    };
  }
  return { values: { email, role: body.role } };
};

const inviteAdmin = async (body, ownerId) => {
  const invite = readInvite(body);
  if (invite.message) {
    return fail(400, invite.message);
  }
  const { email, role } = invite.values;

  return withTransaction(async (client) => {
    // Locks the row if it exists, so a login of the same address waits for this invite.
    const existing = await findAdminByEmail(email, client);
    let adminId;
    if (existing === null) {
      adminId = await insertAdmin({ email, role, createdBy: ownerId }, client);
      if (adminId === null) {
        return fail(
          409,
          "Mohon maaf, email ini sudah terdaftar sebagai admin.",
        );
      }
    } else if (existing.revoked_at === null) {
      return fail(409, "Mohon maaf, email ini sudah terdaftar sebagai admin.");
    } else {
      adminId = existing.id;
      await restoreAdmin(adminId, role, client);
    }
    log.info(
      { admin_id: adminId, by_admin_id: ownerId, restored: existing !== null },
      "Admin invited",
    );
    const admin = await findActiveAdminById(adminId, client);
    return succeed(201, "Admin berhasil ditambahkan.", admin);
  });
};

// "Owner aktif" = an owner with access who has signed in at least once. An invited owner who
// never signed in cannot rescue the dashboard, so they do not count (kontrak section 6).
const countSignedInOwners = (owners) =>
  owners.filter((owner) => owner.google_sub !== null).length;

const revokeAdmin = async (idParam, ownerId) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  if (id === ownerId) {
    return fail(
      409,
      "Mohon maaf, Anda tidak bisa mencabut akses Anda sendiri.",
    );
  }

  const result = await withTransaction(async (client) => {
    // Owners first, then the target, always in this order (see lockActiveOwners).
    const owners = await lockActiveOwners(client);
    const target = await lockAdminById(id, client);
    if (target === null || target.revoked_at !== null) {
      return fail(404, NOT_FOUND_MESSAGE);
    }
    const isSignedInOwner =
      target.role === "owner" && target.google_sub !== null;
    if (isSignedInOwner && countSignedInOwners(owners) <= 1) {
      return fail(
        409,
        "Mohon maaf, owner terakhir tidak bisa dicabut. Tambahkan owner lain dan pastikan dia sudah pernah masuk.",
      );
    }
    // Sessions go in the same transaction: there is no moment where the admin is revoked
    // but a session still works (requireAdmin also checks revoked_at as a second guard).
    await markAdminRevoked(id, client);
    await deleteAllSessionsOf(id, client);
    log.info({ admin_id: id, by_admin_id: ownerId }, "Admin access revoked");
    return succeed(200, "Akses admin berhasil dicabut.", { id });
  });
  // After COMMIT only: a revoke that rolled back must not cut the admin off
  if (result.success) {
    disconnectAdmin(id);
  }
  return result;
};

const cancelInvitation = async (idParam, ownerId) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }

  return withTransaction(async (client) => {
    const target = await lockAdminById(id, client);
    if (target === null || target.revoked_at !== null) {
      return fail(404, NOT_FOUND_MESSAGE);
    }
    // Someone who has signed in may have sessions and content history: revoke instead,
    // so the row and its trail stay.
    if (target.google_sub !== null || target.last_login_at !== null) {
      return fail(
        409,
        "Mohon maaf, admin ini sudah pernah masuk. Gunakan Cabut akses.",
      );
    }
    await deleteAdmin(id, client);
    log.info(
      { admin_id: id, by_admin_id: ownerId },
      "Admin invitation cancelled",
    );
    return succeed(200, "Undangan admin berhasil dibatalkan.", { id });
  });
};

export { listAdmins, inviteAdmin, revokeAdmin, cancelInvitation };
