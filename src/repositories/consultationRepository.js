import pool from "../db.js";

// status: link_generated from the bot, pending from an admin. A consultation is born with its
// real status: an UPDATE right after the INSERT would show up in its history as a change.
// Returns { id, ref_code }, or null when the code is already taken (the caller tries another).
const createConsultation = async (consultation, db = pool) => {
  const query = `
  INSERT INTO consultation_requests (conversation_id, service_id, status, created_by, ref_code, question)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (ref_code) DO NOTHING
  RETURNING id, ref_code;
  `;
  const values = [
    consultation.conversationId,
    consultation.serviceId,
    consultation.status,
    consultation.createdBy,
    consultation.refCode,
    consultation.question,
  ];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};

// The last time the customer wrote while the consultation was open and got its status instead of an
// answer. Those replies name the code, so each belongs to exactly one consultation. For queries with
// the aliases cr and conv.
const ASKED_AGAIN_AT = `(
    SELECT max(m.created_at)
    FROM conversations AS own
    JOIN messages AS m ON m.conversation_id = own.id
    WHERE own.contact_id = conv.contact_id
      AND m.reply_kind = 'consult_status'
      AND position('*' || cr.ref_code || '*' IN m.body) > 0
  )`;

// One consultation as the service needs it (MD/kontrak-api-tahap-8.md section 3), shared by the
// list and the detail. Rows carry the full whatsapp_number for consultationService to mask; it
// must not leave the service, except in the link an admin asks for.
// waiting_minutes: age on the database clock, only while there is no news.
const CONSULTATION_SELECT = `
  SELECT
    cr.id AS consultation_id,
    cr.ref_code,
    conv.contact_id,
    cr.conversation_id,
    c.display_name,
    c.whatsapp_number,
    c.whatsapp_id_kind,
    s.name AS service_name,
    cr.question,
    cr.status AS consultation_status,
    CASE WHEN creator.id IS NULL THEN NULL
         ELSE json_build_object('id', creator.id, 'name', creator.name)
    END AS created_by,
    cr.created_at,
    CASE WHEN cr.status = 'link_generated'
         THEN floor(extract(epoch FROM now() - cr.created_at) / 60)::integer
    END AS waiting_minutes,
    CASE WHEN cr.status IN ('link_generated', 'pending')
         THEN ${ASKED_AGAIN_AT}
    END AS asked_again_at,
    cr.status_updated_at,
    CASE WHEN updater.id IS NULL THEN NULL
         ELSE json_build_object('id', updater.id, 'name', updater.name)
    END AS status_updated_by,
    cr.cancel_reason
  FROM consultation_requests AS cr
  JOIN conversations AS conv
    ON cr.conversation_id = conv.id
  JOIN contacts AS c
    ON conv.contact_id = c.id
  LEFT JOIN services AS s
    ON cr.service_id = s.id
  LEFT JOIN admins AS creator
    ON cr.created_by = creator.id
  LEFT JOIN admins AS updater
    ON cr.status_updated_by = updater.id
`;

const findConsultations = async (status) => {
  const query = `${CONSULTATION_SELECT}
  WHERE ($1::consultation_status IS NULL OR cr.status = $1)
  ORDER BY cr.created_at DESC, cr.id DESC;`;
  const result = await pool.query(query, [status]);
  return result.rows;
};

const findConsultationById = async (id) => {
  const query = `${CONSULTATION_SELECT} WHERE cr.id = $1;`;
  const result = await pool.query(query, [id]);
  return result.rows[0] ?? null;
};

// Consultations without news: { check, late }. late goes by age; check leaves out the late ones and
// takes in the younger ones whose customer asked again (the same rule as attentionFor).
const countConsultationsByAge = async (checkAfterMinutes, lateAfterMinutes) => {
  const query = `
  SELECT
    count(*) FILTER (WHERE cr.created_at > now() - make_interval(mins => $2))::integer AS check,
    count(*) FILTER (WHERE cr.created_at <= now() - make_interval(mins => $2))::integer AS late
  FROM consultation_requests AS cr
  JOIN conversations AS conv ON conv.id = cr.conversation_id
  WHERE cr.status = 'link_generated'
    AND (
      cr.created_at <= now() - make_interval(mins => $1)
      OR ${ASKED_AGAIN_AT} IS NOT NULL
    );
  `;
  const result = await pool.query(query, [checkAfterMinutes, lateAfterMinutes]);
  return result.rows[0];
};

// Status changes, oldest first. Written by the trigger of migration 006.
const findStatusEvents = async (consultationId) => {
  const query = `
  SELECT
    e.old_status,
    e.new_status,
    e.cancel_reason,
    CASE WHEN a.id IS NULL THEN NULL
         ELSE json_build_object('id', a.id, 'name', a.name)
    END AS changed_by,
    e.changed_at
  FROM consultation_status_events AS e
  LEFT JOIN admins AS a ON a.id = e.changed_by
  WHERE e.consultation_id = $1
  ORDER BY e.id;
  `;
  const result = await pool.query(query, [consultationId]);
  return result.rows;
};

// Status change from the dashboard. The allowed starting statuses sit in the WHERE, so two admins
// pressing at the same moment cannot both pass: the second UPDATE finds the new status and
// matches nothing. Returns false when no row matched (gone, or not in an allowed status).
// db: a withAdminTransaction client, so the history trigger knows who is changing it.
const changeConsultationStatus = async (change, db) => {
  const query = `
  UPDATE consultation_requests
  SET status = $2,
      cancel_reason = $3,
      status_updated_at = now(),
      status_updated_by = $4
  WHERE id = $1 AND status = ANY($5::consultation_status[]);
  `;
  const values = [
    change.id,
    change.status,
    change.cancelReason,
    change.adminId,
    change.allowedFrom,
  ];
  const result = await db.query(query, values);
  return result.rowCount === 1;
};

// Only the current status, to tell a missing consultation (404) from a refused change (409).
const findConsultationStatus = async (id) => {
  const result = await pool.query(
    "SELECT status FROM consultation_requests WHERE id = $1;",
    [id],
  );
  return result.rows[0]?.status ?? null;
};

// The newest open consultation of a customer, from any session, not older than maxAgeMinutes:
// { id, ref_code, status, service_name } or null.
const findLatestOpenOfContact = async (contactId, maxAgeMinutes, db = pool) => {
  const query = `
  SELECT cr.id, cr.ref_code, cr.status, s.name AS service_name
  FROM consultation_requests AS cr
  JOIN conversations AS conv ON conv.id = cr.conversation_id
  LEFT JOIN services AS s ON s.id = cr.service_id
  WHERE conv.contact_id = $1
    AND cr.status IN ('pending', 'link_generated')
    AND cr.created_at > now() - make_interval(mins => $2)
  ORDER BY cr.id DESC
  LIMIT 1;
  `;
  const result = await db.query(query, [contactId, maxAgeMinutes]);
  return result.rows[0] ?? null;
};

// The question in the wa.me text. newQuestion null keeps the one already stored. Returns it.
const saveConsultationQuestion = async (id, newQuestion, db) => {
  const result = await db.query(
    `UPDATE consultation_requests
     SET question = COALESCE($2, question)
     WHERE id = $1
     RETURNING question;`,
    [id, newQuestion],
  );
  return result.rows[0].question;
};

// The open consultation of a conversation for one service: { id, ref_code } or null.
// serviceId null means the general one; a plain = would never match NULL.
const findOpenConsultation = async (conversationId, serviceId, db) => {
  const query = `
  SELECT id, ref_code
  FROM consultation_requests
  WHERE conversation_id = $1
    AND service_id IS NOT DISTINCT FROM $2
    AND status IN ('pending', 'link_generated')
  ORDER BY id DESC
  LIMIT 1;
  `;
  const result = await db.query(query, [conversationId, serviceId]);
  return result.rows[0] ?? null;
};

export {
  createConsultation,
  findConsultations,
  findConsultationById,
  countConsultationsByAge,
  findStatusEvents,
  findOpenConsultation,
  findLatestOpenOfContact,
  saveConsultationQuestion,
  changeConsultationStatus,
  findConsultationStatus,
};
