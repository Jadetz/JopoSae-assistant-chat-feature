import pool from "../db.js";

// bot_status has exactly one row (id 1): create it the first time, update it after that.
// settings are the session values this bot process runs with (from sessionConfig),
// saved so the dashboard counts frozen sessions with them, not with a possibly newer .env.
const saveConnectionState = async (connectionState, settings) => {
  const query = `
  INSERT INTO bot_status (id, connection_state, state_changed_at, last_seen_at, idle_timeout_minutes, sweeper_interval_minutes)
  VALUES (1, $1, now(), now(), $2, $3)
  ON CONFLICT (id) DO UPDATE
  SET connection_state = EXCLUDED.connection_state,
    state_changed_at = EXCLUDED.state_changed_at,
    last_seen_at = EXCLUDED.last_seen_at,
    idle_timeout_minutes = EXCLUDED.idle_timeout_minutes,
    sweeper_interval_minutes = EXCLUDED.sweeper_interval_minutes
  RETURNING connection_state, state_changed_at, last_seen_at, idle_timeout_minutes, sweeper_interval_minutes;
  `;
  const values = [
    connectionState,
    settings.idleTimeoutMinutes,
    settings.sweeperIntervalMinutes,
  ];
  const result = await pool.query(query, values);
  return result.rows[0];
};

// Heartbeat: the bot is still alive
const touchLastSeen = async () => {
  const query = `
  UPDATE bot_status
  SET last_seen_at = now()
  WHERE id = 1
  RETURNING last_seen_at;
  `;
  const result = await pool.query(query);
  return result.rows[0] ?? null;
};

// Called only after a sweep round closed its conversations without an error
const markSweeperRun = async () => {
  const query = `
  UPDATE bot_status
  SET sweeper_last_run_at = now()
  WHERE id = 1
  RETURNING sweeper_last_run_at;
  `;
  const result = await pool.query(query);
  return result.rows[0] ?? null;
};

export { saveConnectionState, touchLastSeen, markSweeperRun };
