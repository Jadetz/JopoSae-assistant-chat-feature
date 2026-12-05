import pool from "../db.js";

// Admins who may sign in to the dashboard (migration 001).
// Lookups lock the row with FOR UPDATE, so a login and a revoke on the same admin run one after the other.
// The login functions take the transaction client from withTransaction as db.

const findAdminByGoogleSub = async (googleSub, db) => {
  const query = `
    SELECT id, email, name, role, google_sub, revoked_at
    FROM admins
    WHERE google_sub = $1
    FOR UPDATE;
    `;
  const result = await db.query(query, [googleSub]);
  return result.rows[0] ?? null;
};
const findAdminByEmail = async (email, db) => {
  const query = `
    SELECT id, email, name, role, google_sub, revoked_at
    FROM admins
    WHERE email = $1
    FOR UPDATE;
    `;
  const result = await db.query(query, [email]);
  return result.rows[0] ?? null;
};

// First login fills google_sub; every login refreshes name from the token and last_login_at.
const recordAdminLogin = async (adminId, googleSub, name, db) => {
  const query = `
    UPDATE admins
    SET google_sub = $2,
    name = $3,
    last_login_at = now()
    WHERE id = $1
    RETURNING id, email, name, role;
    `;
  const result = await db.query(query, [adminId, googleSub, name]);
  return result.rows[0];
};

// ---- Kelola admin (stage 4). These read and write admins for the owner page;
// the writes take the transaction client, like the login functions above.

// Owner page shape (MD/kontrak-api-tahap-4.md section 6). never_logged_in: no Google account has
// ever been linked, so the row is still an invitation.
const ADMIN_LIST_SELECT = `
  SELECT
    a.id,
    a.email,
    a.name,
    a.role,
    a.created_at,
    CASE WHEN inviter.id IS NULL THEN NULL
         ELSE json_build_object('id', inviter.id, 'name', inviter.name)
    END AS created_by,
    a.last_login_at,
    (SELECT count(*)::int FROM admin_sessions AS s
      WHERE s.admin_id = a.id AND s.expires_at > now()) AS active_session_count,
    (a.google_sub IS NULL AND a.last_login_at IS NULL) AS never_logged_in
  FROM admins AS a
  LEFT JOIN admins AS inviter ON inviter.id = a.created_by
`;

// Admins who still have access: owners first, then by when they were added.
const findActiveAdmins = async (db = pool) => {
  const result = await db.query(`${ADMIN_LIST_SELECT}
    WHERE a.revoked_at IS NULL
    ORDER BY (a.role = 'owner') DESC, a.created_at ASC, a.id ASC;`);
  return result.rows;
};

const findActiveAdminById = async (id, db = pool) => {
  const result = await db.query(
    `${ADMIN_LIST_SELECT} WHERE a.id = $1 AND a.revoked_at IS NULL;`,
    [id],
  );
  return result.rows[0] ?? null;
};

// A new invitation. ON CONFLICT covers two owners inviting the same address at the same moment:
// the second insert does nothing and returns null.
const insertAdmin = async ({ email, role, createdBy }, db) => {
  const query = `
    INSERT INTO admins (email, role, created_by)
    VALUES ($1, $2, $3)
    ON CONFLICT (email) DO NOTHING
    RETURNING id;
  `;
  const result = await db.query(query, [email, role, createdBy]);
  return result.rows[0]?.id ?? null;
};

// Gives a revoked admin access again with the new role. google_sub stays, so the same Google
// account signs in as before (kontrak question 3, answer b).
const restoreAdmin = async (id, role, db) => {
  await db.query(
    "UPDATE admins SET revoked_at = NULL, role = $2 WHERE id = $1;",
    [id, role],
  );
};

// Locks every owner who still has access, in id order so two revokes lock in the same order
// and cannot deadlock. Held until the transaction ends, so two owners revoking each other at
// the same moment run one after the other and the last owner cannot disappear.
const lockActiveOwners = async (db) => {
  const result = await db.query(`
    SELECT id, google_sub
    FROM admins
    WHERE role = 'owner' AND revoked_at IS NULL
    ORDER BY id
    FOR UPDATE;
  `);
  return result.rows;
};

const lockAdminById = async (id, db) => {
  const result = await db.query(
    `SELECT id, role, google_sub, last_login_at, revoked_at
     FROM admins WHERE id = $1 FOR UPDATE;`,
    [id],
  );
  return result.rows[0] ?? null;
};

const markAdminRevoked = async (id, db) => {
  await db.query("UPDATE admins SET revoked_at = now() WHERE id = $1;", [id]);
};

// Only for an invitation nobody used (checked by the caller under lock).
// Their admin_sessions rows, if any, go with them (ON DELETE CASCADE).
const deleteAdmin = async (id, db) => {
  await db.query("DELETE FROM admins WHERE id = $1;", [id]);
};

export {
  findAdminByGoogleSub,
  findAdminByEmail,
  recordAdminLogin,
  findActiveAdmins,
  findActiveAdminById,
  insertAdmin,
  restoreAdmin,
  lockActiveOwners,
  lockAdminById,
  markAdminRevoked,
  deleteAdmin,
};
