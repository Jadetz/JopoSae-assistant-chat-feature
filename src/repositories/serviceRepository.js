import pool from "../db.js";

const findAllActive = async () => {
  const result = await pool.query(`
    SELECT
    id,
    service_key,
    name,
    summary,
    description 
    FROM services
    WHERE is_active = TRUE
    ORDER BY sort_order ASC, id ASC
    `);
  return result.rows;
};

const findActiveByKey = async (serviceKey) => {
  const query = `
    SELECT 
    id,
    service_key,
    name,
    description
    FROM services  
    WHERE service_key = $1 AND is_active = TRUE`;
  const values = [serviceKey];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};
const findActiveById = async (id) => {
  const query = `
  SELECT 
  id,
  service_key,
  name,
  summary,
  description
  FROM services
  WHERE id = $1 AND is_active = TRUE;
  `;
  const values = [id];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};

// Dashboard shape of a service (MD/kontrak-api-tahap-4.md section 2).
// faq_count counts active FAQs only. updated_by is { id, name }, or null for a change made in psql.
const SERVICE_SELECT = `
  SELECT
    s.id,
    s.service_key,
    s.name,
    s.summary,
    s.description,
    s.is_active,
    s.sort_order,
    (SELECT count(*)::int FROM faqs AS f WHERE f.service_id = s.id AND f.is_active) AS faq_count,
    s.updated_at,
    CASE WHEN a.id IS NULL THEN NULL
         ELSE json_build_object('id', a.id, 'name', a.name)
    END AS updated_by
  FROM services AS s
  LEFT JOIN admins AS a ON a.id = s.updated_by
`;

const findAllServices = async (db = pool) => {
  const result = await db.query(
    `${SERVICE_SELECT} ORDER BY s.sort_order ASC, s.id ASC;`,
  );
  return result.rows;
};

const findServiceById = async (id, db = pool) => {
  const result = await db.query(`${SERVICE_SELECT} WHERE s.id = $1;`, [id]);
  return result.rows[0] ?? null;
};

// New services go to the bottom of the menu. Returns the new id,
// or null when service_key is already taken (ON CONFLICT writes nothing then).
const insertService = async (service, db = pool) => {
  const query = `
    INSERT INTO services (service_key, name, summary, description, is_active, sort_order)
    SELECT $1, $2, $3, $4, $5, COALESCE(MAX(sort_order), 0) + 1 FROM services
    ON CONFLICT (service_key) DO NOTHING
    RETURNING id;
  `;
  const values = [
    service.serviceKey,
    service.name,
    service.summary,
    service.description,
    service.isActive,
  ];
  const result = await db.query(query, values);
  return result.rows[0]?.id ?? null;
};

// Both updates below write only when updated_at still equals what the dashboard last saw.
// They return false when no row matched: the service is gone, or someone saved first.
const updateServiceText = async (id, text, expectedUpdatedAt, db = pool) => {
  const query = `
    UPDATE services
    SET name = $3, summary = $4, description = $5
    WHERE id = $1 AND updated_at = $2;
  `;
  const values = [
    id,
    expectedUpdatedAt,
    text.name,
    text.summary,
    text.description,
  ];
  const result = await db.query(query, values);
  return result.rowCount === 1;
};

const updateServiceActive = async (
  id,
  isActive,
  expectedUpdatedAt,
  db = pool,
) => {
  const query = `
    UPDATE services
    SET is_active = $3
    WHERE id = $1 AND updated_at = $2;
  `;
  const values = [id, expectedUpdatedAt, isActive];
  const result = await db.query(query, values);
  return result.rowCount === 1;
};

// Locks every service row until the transaction ends, so nobody reorders or edits in between.
const lockAllServiceIds = async (db) => {
  const result = await db.query("SELECT id FROM services FOR UPDATE;");
  return result.rows.map((row) => row.id);
};

// ids[0] becomes sort_order 1, ids[1] becomes 2, and so on. Rows already in place are skipped,
// so they keep their updated_at and no reorder is written to their history.
const updateServiceOrder = async (ids, db) => {
  const query = `
    UPDATE services AS s
    SET sort_order = o.position
    FROM unnest($1::int[]) WITH ORDINALITY AS o(id, position)
    WHERE s.id = o.id AND s.sort_order <> o.position;
  `;
  await db.query(query, [ids]);
};

export {
  findAllActive,
  findActiveByKey,
  findActiveById,
  findAllServices,
  findServiceById,
  insertService,
  updateServiceText,
  updateServiceActive,
  lockAllServiceIds,
  updateServiceOrder,
};
