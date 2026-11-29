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

export { recordConnectionEvent, deleteOldConnectionEvents };
