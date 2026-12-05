import pool from "../db.js";

// The bot numbers this list as it is ordered, so it must follow the dashboard order
// (sort_order), with id as the tie-break for FAQs that share a sort_order.
const findActiveFaqsByServiceId = async (serviceId) => {
  const query = `
  SELECT
  id, 
  question, 
  answer
  FROM faqs
  WHERE service_id = $1 AND is_active = TRUE
  ORDER BY sort_order ASC, id ASC;
  `;
  const values = [serviceId];
  const result = await pool.query(query, values);
  return result.rows;
};

// One FAQ the bot may still answer from a list it sent: active, and still in that service.
// A FAQ moved to another service since the list was sent is not found, on purpose.
const findActiveFaqForService = async (id, serviceId) => {
  const query = `
  SELECT id, question, answer
  FROM faqs
  WHERE id = $1 AND service_id = $2 AND is_active = TRUE;
  `;
  const result = await pool.query(query, [id, serviceId]);
  return result.rows[0] ?? null;
};

// Dashboard shape of a FAQ (MD/kontrak-api-tahap-4.md section 3).
// revision_count counts change events, not rows: one save writes one history row per field,
// and all of them share the same changed_at and changed_by.
const FAQ_SELECT = `
  SELECT
    f.id,
    f.service_id,
    f.question,
    f.answer,
    f.is_active,
    f.sort_order,
    f.created_at,
    f.updated_at,
    CASE WHEN a.id IS NULL THEN NULL
         ELSE json_build_object('id', a.id, 'name', a.name)
    END AS updated_by,
    (SELECT count(*)::int FROM (
      SELECT DISTINCT r.changed_at, r.changed_by
      FROM content_revisions AS r
      WHERE r.entity_type = 'faq' AND r.entity_id = f.id
    ) AS events) AS revision_count
  FROM faqs AS f
  LEFT JOIN admins AS a ON a.id = f.updated_by
`;

const findAllFaqs = async () => {
  const result = await pool.query(
    `${FAQ_SELECT} ORDER BY f.service_id ASC, f.sort_order ASC, f.id ASC;`,
  );
  return result.rows;
};

const findFaqById = async (id, db = pool) => {
  const result = await db.query(`${FAQ_SELECT} WHERE f.id = $1;`, [id]);
  return result.rows[0] ?? null;
};

// Every FAQ of one service, active or not. serviceId null means FAQ umum:
// IS NOT DISTINCT FROM matches null to null, where = would match nothing.
const findFaqsOfService = async (serviceId, db = pool) => {
  const result = await db.query(
    `${FAQ_SELECT} WHERE f.service_id IS NOT DISTINCT FROM $1::int ORDER BY f.sort_order ASC, f.id ASC;`,
    [serviceId],
  );
  return result.rows;
};

// A new FAQ goes to the bottom of its service (or of FAQ umum). Returns the new id.
const insertFaq = async (faq, db = pool) => {
  const query = `
    INSERT INTO faqs (service_id, question, answer, is_active, sort_order)
    SELECT $1::int, $2, $3, $4, COALESCE(MAX(sort_order), 0) + 1
    FROM faqs
    WHERE service_id IS NOT DISTINCT FROM $1::int
    RETURNING id;
  `;
  const values = [faq.serviceId, faq.question, faq.answer, faq.isActive];
  const result = await db.query(query, values);
  return result.rows[0].id;
};

// Both updates below write only when updated_at still equals what the dashboard last saw.
// They return false when no row matched: the FAQ is gone, or someone saved first.
// Moving to another service puts the FAQ at the bottom there; staying keeps its place.
const updateFaqContent = async (id, content, expectedUpdatedAt, db = pool) => {
  const query = `
    UPDATE faqs AS f
    SET service_id = $3::int,
        question = $4,
        answer = $5,
        sort_order = CASE
          WHEN f.service_id IS NOT DISTINCT FROM $3::int THEN f.sort_order
          ELSE (
            SELECT COALESCE(MAX(other.sort_order), 0) + 1
            FROM faqs AS other
            WHERE other.service_id IS NOT DISTINCT FROM $3::int
          )
        END
    WHERE f.id = $1 AND f.updated_at = $2;
  `;
  const values = [
    id,
    expectedUpdatedAt,
    content.serviceId,
    content.question,
    content.answer,
  ];
  const result = await db.query(query, values);
  return result.rowCount === 1;
};

const updateFaqActive = async (id, isActive, expectedUpdatedAt, db = pool) => {
  const query = `
    UPDATE faqs
    SET is_active = $3
    WHERE id = $1 AND updated_at = $2;
  `;
  const values = [id, expectedUpdatedAt, isActive];
  const result = await db.query(query, values);
  return result.rowCount === 1;
};

// Locks the FAQ rows of one service until the transaction ends, so nobody reorders
// or edits them in between.
const lockFaqIdsOfService = async (serviceId, db) => {
  const result = await db.query(
    "SELECT id FROM faqs WHERE service_id IS NOT DISTINCT FROM $1::int FOR UPDATE;",
    [serviceId],
  );
  return result.rows.map((row) => row.id);
};

// ids[0] becomes sort_order 1, ids[1] becomes 2, and so on. Rows already in place are skipped,
// so they keep their updated_at and no reorder is written to their history.
const updateFaqOrder = async (ids, db) => {
  const query = `
    UPDATE faqs AS f
    SET sort_order = o.position
    FROM unnest($1::int[]) WITH ORDINALITY AS o(id, position)
    WHERE f.id = o.id AND f.sort_order <> o.position;
  `;
  await db.query(query, [ids]);
};

export {
  findActiveFaqsByServiceId,
  findActiveFaqForService,
  findAllFaqs,
  findFaqById,
  findFaqsOfService,
  insertFaq,
  updateFaqContent,
  updateFaqActive,
  lockFaqIdsOfService,
  updateFaqOrder,
};
