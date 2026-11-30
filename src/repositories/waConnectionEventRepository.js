import pool from "../db.js";

// One row per connection change. reasonCode is the Baileys status code on close, null otherwise.
const recordConnectionEvent = async (state, reasonCode, db = pool) => {
  const query = `
  INSERT INTO wa_connection_events (state, reason_code)
  VALUES ($1, $2)
  RETURNING id, state, reason_code, created_at;
  `;
  const values = [state, reasonCode];
  const result = await db.query(query, values);
  return result.rows[0];
};

// Sweeper: the strip only shows 24 hours, so a week of history is plenty. Returns how many were deleted.
const deleteOldConnectionEvents = async (retentionDays, db = pool) => {
  const query = `
  DELETE FROM wa_connection_events
  WHERE created_at < now() - make_interval(days => $1);
  `;
  const values = [retentionDays];
  const result = await db.query(query, values);
  return result.rowCount;
};

// Kesehatan strip: every change from since until now, oldest first
const findConnectionEventsSince = async (since) => {
  const query = `
  SELECT state, reason_code, created_at
  FROM wa_connection_events
  WHERE created_at >= $1
  ORDER BY created_at;
  `;
  const values = [since];
  const result = await pool.query(query, values);
  return result.rows;
};

// The last change before the strip starts: the state the strip begins in. null when there is none.
const findLastConnectionEventBefore = async (since) => {
  const query = `
  SELECT state, reason_code, created_at
  FROM wa_connection_events
  WHERE created_at < $1
  ORDER BY created_at DESC
  LIMIT 1;
  `;
  const values = [since];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};

export {
  recordConnectionEvent,
  deleteOldConnectionEvents,
  findConnectionEventsSince,
  findLastConnectionEventBefore,
};
