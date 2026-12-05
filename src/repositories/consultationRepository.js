import pool from "../db.js";
const createConsultation = async (conversationId, serviceId, db = pool) => {
  const query = ` INSERT INTO consultation_requests (
      conversation_id,
      service_id
    )
    VALUES ($1, $2)
    RETURNING *;
  `;

  const values = [conversationId, serviceId];
  const result = await db.query(query, values);
  return result.rows[0];
};

// Dashboard shape of a consultation (MD/kontrak-api-tahap-4.md section 5), shared by the list,
// the detail, and the answer of a status change. status_updated_by is { id, name } or null.
const CONSULTATION_SELECT = `
  SELECT
    cr.id AS consultation_id,
    cr.conversation_id,
    c.whatsapp_number,
    c.display_name,
    s.name AS service_name,
    cr.topic,
    cr.status AS consultation_status,
    conv.status AS conversation_status,
    cr.created_at,
    cr.status_updated_at,
    CASE WHEN a.id IS NULL THEN NULL
         ELSE json_build_object('id', a.id, 'name', a.name)
    END AS status_updated_by,
    cr.cancel_reason
  FROM consultation_requests AS cr
  JOIN conversations AS conv
    ON cr.conversation_id = conv.id
  JOIN contacts AS c
    ON conv.contact_id = c.id
  LEFT JOIN services AS s
    ON cr.service_id = s.id
  LEFT JOIN admins AS a
    ON cr.status_updated_by = a.id
`;

const findConsultations = async (status) => {
  const query = `${CONSULTATION_SELECT}
  WHERE ($1::consultation_status IS NULL OR cr.status = $1)
  ORDER BY cr.created_at DESC;`;
  const values = [status ?? null];
  const result = await pool.query(query, values);
  return result.rows;
};

const findConsultationById = async (id) => {
  const query = `${CONSULTATION_SELECT} WHERE cr.id = $1;`;
  const values = [id ?? null];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};

// Status change from the dashboard. The allowed starting statuses sit in the WHERE, so two admins
// pressing at the same moment cannot both pass: the second UPDATE finds the new status and
// matches nothing. Returns false when no row matched (gone, or not in an allowed status).
const changeConsultationStatus = async (change) => {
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
  const result = await pool.query(query, values);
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

// Written by the bot only (requestConsultationLink): the dashboard uses changeConsultationStatus.
const updateConsultationStatus = async (id, status, db = pool) => {
  const query = `
  UPDATE consultation_requests
  SET status = $1
  WHERE id = $2
  RETURNING *;
  `;
  const values = [status, id];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};
const findOpenConsultation = async (conversationId, serviceId, db = pool) => {
  const query = `
  SELECT
  id,
  status
  FROM consultation_requests
  WHERE conversation_id = $1 AND service_id = $2
  AND status IN ('pending','link_generated')
  ORDER BY id DESC
  LIMIT 1;
  `;
  const values = [conversationId, serviceId];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};
export {
  createConsultation,
  findConsultations,
  findConsultationById,
  updateConsultationStatus,
  findOpenConsultation,
  changeConsultationStatus,
  findConsultationStatus,
};
