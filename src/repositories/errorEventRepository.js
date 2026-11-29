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

const insertEvent = async (event, db) => {
  const query = `
  INSERT INTO error_events (source, code, level, message, ref_code, conversation_id, endpoint)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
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

export { recordErrorEvent, deleteOldErrorEvents };
