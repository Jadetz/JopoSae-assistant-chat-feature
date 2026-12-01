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

// The heartbeat beats every minute, so two missed minutes mean the bot stopped answering (PRD).
const ONLINE_HEARTBEAT_MAX_AGE_MINUTES = 2;

// The one bot_status row, or null before the bot has ever connected.
// online: connected and the heartbeat is fresh.
// offline_since: when the connection left open, or the last heartbeat if it is still open but stale.
const findBotStatus = async () => {
  const query = `
  SELECT connection_state,
    connection_state = 'open' AND last_seen_at > now() - make_interval(mins => $1) AS online,
    state_changed_at,
    last_seen_at,
    CASE
      WHEN connection_state <> 'open' THEN state_changed_at
      WHEN last_seen_at <= now() - make_interval(mins => $1) THEN last_seen_at
      ELSE NULL
    END AS offline_since,
    idle_timeout_minutes,
    sweeper_interval_minutes,
    sweeper_last_run_at
  FROM bot_status
  WHERE id = 1;
  `;
  const values = [ONLINE_HEARTBEAT_MAX_AGE_MINUTES];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};

// The sweeper is in trouble when its last good round is older than three intervals (brief)
const SWEEPER_STALE_INTERVALS = 3;

// Kesehatan sweeper card. stale is compared on the database clock, like online above.
// Every value is null before the first round, and the row is null before the bot ever connected.
const findSweeperStatus = async () => {
  const query = `
  SELECT sweeper_last_run_at AS last_run_at,
    sweeper_interval_minutes AS interval_minutes,
    sweeper_last_run_at < now() - make_interval(mins => $1 * sweeper_interval_minutes) AS stale
  FROM bot_status
  WHERE id = 1;
  `;
  const values = [SWEEPER_STALE_INTERVALS];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};

export {
  saveConnectionState,
  touchLastSeen,
  markSweeperRun,
  findBotStatus,
  findSweeperStatus,
};
