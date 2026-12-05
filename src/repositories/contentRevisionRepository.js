import pool from "../db.js";

// Reads of content_revisions (migration 003). The triggers write one row per changed field;
// every row of one save shares changed_at (now() is fixed inside a transaction) and changed_by,
// so (entity, id, changed_at, changed_by) groups the rows back into one change event.

// is_new for the admin asking ($1): newer than when that admin last opened the page, and not
// made by that admin. changed_by NULL (a change made straight in the database) counts as new.
// IS DISTINCT FROM, because changed_by <> $1 is NULL, not true, when changed_by is NULL.
const IS_NEW = `
  (r.changed_at > COALESCE(
     CASE r.entity_type WHEN 'faq' THEN me.faqs_seen_at ELSE me.services_seen_at END,
     '-infinity'::timestamptz)
   AND r.changed_by IS DISTINCT FROM me.id)
`;

const CHANGED_BY = `
  CASE WHEN a.id IS NULL THEN NULL
       ELSE json_build_object('id', a.id, 'name', a.name)
  END
`;

// The "Perubahan N hari terakhir" feed of one entity type, newest first, at most `limit` events.
// title and service_name come from the row as it is now, so a renamed FAQ shows its new question.
const findRecentChanges = async ({ entityType, days, limit, adminId }) => {
  const query = `
    SELECT
      r.entity_type,
      r.entity_id,
      CASE r.entity_type WHEN 'faq' THEN f.question ELSE s.name END AS title,
      CASE r.entity_type WHEN 'faq' THEN fs.name ELSE s.name END AS service_name,
      array_agg(DISTINCT r.change_type::text) AS change_types,
      array_agg(r.field ORDER BY r.id) AS fields,
      ${CHANGED_BY} AS changed_by,
      r.changed_at,
      bool_or(${IS_NEW}) AS is_new
    FROM content_revisions AS r
    JOIN admins AS me ON me.id = $1
    LEFT JOIN admins AS a ON a.id = r.changed_by
    LEFT JOIN faqs AS f ON r.entity_type = 'faq' AND f.id = r.entity_id
    LEFT JOIN services AS fs ON fs.id = f.service_id
    LEFT JOIN services AS s ON r.entity_type = 'service' AND s.id = r.entity_id
    WHERE r.entity_type = $2::content_entity
      AND r.changed_at >= now() - make_interval(days => $3)
    GROUP BY r.entity_type, r.entity_id, r.changed_at, r.changed_by,
             a.id, a.name, f.question, fs.name, s.name
    ORDER BY r.changed_at DESC, r.entity_id DESC
    LIMIT $4;
  `;
  const values = [adminId, entityType, days, limit];
  const result = await pool.query(query, values);
  return result.rows;
};

// The timeline of one FAQ or service, newest first, each event with its field changes.
const findRevisionsOf = async ({ entityType, entityId, limit, adminId }) => {
  const query = `
    SELECT
      array_agg(DISTINCT r.change_type::text) AS change_types,
      json_agg(json_build_object(
        'field', r.field,
        'old_value', r.old_value,
        'new_value', r.new_value
      ) ORDER BY r.id) AS changes,
      ${CHANGED_BY} AS changed_by,
      r.changed_at,
      bool_or(${IS_NEW}) AS is_new
    FROM content_revisions AS r
    JOIN admins AS me ON me.id = $1
    LEFT JOIN admins AS a ON a.id = r.changed_by
    WHERE r.entity_type = $2::content_entity AND r.entity_id = $3
    GROUP BY r.changed_at, r.changed_by, a.id, a.name
    ORDER BY r.changed_at DESC, min(r.id) DESC
    LIMIT $4;
  `;
  const values = [adminId, entityType, entityId, limit];
  const result = await pool.query(query, values);
  return result.rows;
};

// Sidebar numbers: new change events per entity type within the feed window.
// Returns { faq: n, service: n }; a type with nothing new is 0.
const countNewChanges = async ({ days, adminId }) => {
  const query = `
    SELECT events.entity_type, count(*)::int AS total
    FROM (
      SELECT DISTINCT r.entity_type, r.entity_id, r.changed_at, r.changed_by
      FROM content_revisions AS r
      JOIN admins AS me ON me.id = $1
      WHERE r.changed_at >= now() - make_interval(days => $2)
        AND ${IS_NEW}
    ) AS events
    GROUP BY events.entity_type;
  `;
  const result = await pool.query(query, [adminId, days]);
  const counts = { faq: 0, service: 0 };
  for (const row of result.rows) {
    counts[row.entity_type] = row.total;
  }
  return counts;
};

// Two fixed queries rather than a column name built from input: the entity picks one of them.
const markFaqsSeen = async (adminId) => {
  const result = await pool.query(
    "UPDATE admins SET faqs_seen_at = now() WHERE id = $1 RETURNING faqs_seen_at AS seen_at;",
    [adminId],
  );
  return result.rows[0].seen_at;
};

const markServicesSeen = async (adminId) => {
  const result = await pool.query(
    "UPDATE admins SET services_seen_at = now() WHERE id = $1 RETURNING services_seen_at AS seen_at;",
    [adminId],
  );
  return result.rows[0].seen_at;
};

export {
  findRecentChanges,
  findRevisionsOf,
  countNewChanges,
  markFaqsSeen,
  markServicesSeen,
};
