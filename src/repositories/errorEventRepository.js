import pool from "../db.js";

// Repeats of one error within this window, counted from first_seen_at, share a row.
// Counting from first_seen_at keeps one row to at most 10 minutes of a long outage.
const MERGE_WINDOW_MINUTES = 10;

// Add one more occurrence to the newest matching row, or return null when there is none.
// A match has the same source, code, endpoint, and conversation (empty equals empty),
// is still unchecked, and started less than MERGE_WINDOW_MINUTES ago.
const mergeIntoRecentEvent = async (event, db) => {
  const query = `
  UPDATE error_events
  SET count = count + 1,
    last_seen_at = now(),
    message = $5
  WHERE id = (
    SELECT id
    FROM error_events
    WHERE source = $1
      AND code = $2
      AND endpoint IS NOT DISTINCT FROM $3
      AND conversation_id IS NOT DISTINCT FROM $4
      AND resolved_at IS NULL
      AND first_seen_at > now() - make_interval(mins => $6)
    ORDER BY first_seen_at DESC
    LIMIT 1
  )
  RETURNING id, count;
  `;
  const values = [
    event.source,
    event.code,
    event.endpoint,
    event.conversationId,
    event.message,
    MERGE_WINDOW_MINUTES,
  ];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};

// message_id is kept from the first occurrence only: a merged repeat raises count, not the link.
const insertEvent = async (event, db) => {
  const query = `
  INSERT INTO error_events (source, code, level, message, ref_code, conversation_id, endpoint, message_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  RETURNING id, count;
  `;
  const values = [
    event.source,
    event.code,
    event.level,
    event.message,
    event.refCode,
    event.conversationId,
    event.endpoint,
    event.messageId ?? null,
  ];
  const result = await db.query(query, values);
  return result.rows[0];
};

// Save one error occurrence: merge it into a recent row, or start a new row.
// A row with a ref_code (api.500) is never merged: every E-xxxx code an admin
// reads out must stay searchable on the dashboard.
// Two truly simultaneous events can still create two rows; only count is split (accepted).
const recordErrorEvent = async (event, db = pool) => {
  if (event.refCode === null) {
    const merged = await mergeIntoRecentEvent(event, db);
    if (merged) {
      return merged;
    }
  }
  return insertEvent(event, db);
};

// Sweeper: drop rows not seen for longer than the retention period. Returns how many were deleted.
const deleteOldErrorEvents = async (retentionDays, db = pool) => {
  const query = `
  DELETE FROM error_events
  WHERE last_seen_at < now() - make_interval(days => $1);
  `;
  const values = [retentionDays];
  const result = await db.query(query, values);
  return result.rowCount;
};

// Kesehatan sweeper card: occurrences of one code seen in the last `hours` (count summed over its rows)
const sumRecentOccurrences = async (code, hours) => {
  const query = `
  SELECT COALESCE(sum(count), 0)::integer AS total
  FROM error_events
  WHERE code = $1
    AND last_seen_at > now() - make_interval(hours => $2);
  `;
  const values = [code, hours];
  const result = await pool.query(query, values);
  return result.rows[0].total;
};

// Sidebar badge: critical codes with an unchecked row seen in the last 'hours'.
// Counted per code, like the "N jenis error kritis belum dicek" banner on Kesehatan.
const countUnresolvedCriticalCodes = async (hours) => {
  const query = `
  SELECT count(DISTINCT(code))::integer AS count
  FROM error_events
  WHERE level = 'critical' AND resolved_at IS NULL
  AND last_seen_at > now() - make_interval(hours => $1);
  `;
  const values = [hours];
  const result = await pool.query(query, values);
  return result.rows[0].count;
};

// Kesehatan error list: one row per code seen in the last `hours`. Grouped by source and
// level too, since db.pool_error comes from both processes. null level/source means no filter.
// ORDER BY level puts critical first: an enum sorts in the order it was declared (migration 002).
const findErrorSummaries = async ({ hours, level, source }) => {
  const query = `
  SELECT code, source, level,
    sum(count)::integer AS count,
    max(last_seen_at) AS last_seen_at,
    count(*) FILTER (WHERE resolved_at IS NULL)::integer AS unresolved
  FROM error_events
  WHERE last_seen_at > now() - make_interval(hours => $1)
    AND ($2::error_level IS NULL OR level = $2)
    AND ($3::error_source IS NULL OR source = $3)
  GROUP BY code, source, level
  ORDER BY level, max(last_seen_at) DESC;
  `;
  const values = [hours, level, source];
  const result = await pool.query(query, values);
  return result.rows;
};

// A long outage can leave many rows; the panel only needs the newest ones
const ERROR_DETAIL_MAX_ROWS = 100;

// Detail panel: the rows of one code seen in the last `hours`, newest first
const findErrorEventsByCode = async (code, hours) => {
  const query = `
  SELECT id, source, first_seen_at, last_seen_at, count, ref_code,
    conversation_id, endpoint, message, resolved_at
  FROM error_events
  WHERE code = $1
    AND last_seen_at > now() - make_interval(hours => $2)
  ORDER BY last_seen_at DESC
  LIMIT $3;
  `;
  const values = [code, hours, ERROR_DETAIL_MAX_ROWS];
  const result = await pool.query(query, values);
  return result.rows;
};

// "Tandai sudah dicek": every unchecked row of the code, from any period, gets this admin
// and the time. Both columns together, or the CHECK of migration 002 refuses the update.
// Returns how many rows were marked.
const resolveErrorEventsByCode = async (code, adminId) => {
  const query = `
  UPDATE error_events
  SET resolved_by = $2,
    resolved_at = now()
  WHERE code = $1
    AND resolved_at IS NULL;
  `;
  const values = [code, adminId];
  const result = await pool.query(query, values);
  return result.rowCount;
};

export {
  recordErrorEvent,
  deleteOldErrorEvents,
  sumRecentOccurrences,
  findErrorSummaries,
  findErrorEventsByCode,
  resolveErrorEventsByCode,
  countUnresolvedCriticalCodes,
};
