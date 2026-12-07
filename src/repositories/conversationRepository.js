import pool from "../db.js";

// Holds the conversation until the transaction ends, so "is a consultation already open?" and the
// INSERT after it cannot interleave with another request. null when it does not exist.
const lockConversationById = async (id, db) => {
  const result = await db.query(
    "SELECT id FROM conversations WHERE id = $1 FOR UPDATE;",
    [id],
  );
  return result.rows[0] ?? null;
};

const findActiveConversationByContactId = async (contactId) => {
  const query = `
  SELECT id, contact_id, status, current_state, selected_service_id
  FROM conversations
  WHERE contact_id = $1 AND status = 'active'
  ORDER BY id DESC
  LIMIT 1;`;

  const values = [contactId];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};
const claimActiveConversation = async (
  contactId,
  sentAt,
  idleTimeoutMinutes,
  db = pool,
) => {
  const query = `
  UPDATE conversations
  SET last_activity_at = GREATEST(last_activity_at, $2)
  WHERE contact_id = $1
  AND status = 'active'
  AND $2 < last_activity_at + make_interval(mins => $3)
  RETURNING id, contact_id, status, current_state, selected_service_id, list_item_ids;
  `;
  const values = [contactId, sentAt, idleTimeoutMinutes];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};
const closeStaleConversation = async (
  contactId,
  sentAt,
  idleTimeoutMinutes,
  db = pool,
) => {
  const query = `
  UPDATE conversations
  SET status = (CASE WHEN handed_off_at IS NULL
  THEN 'closed' ELSE 'handed_off' END)::conversation_status,
  ended_at = last_activity_at,
  closed_at = now(),
  closed_by = 'bot',
  idle_timeout_minutes = $3
  WHERE contact_id = $1
  AND status = 'active'
  AND $2 >= last_activity_at + make_interval(mins => $3)
  RETURNING id;
  `;

  const values = [contactId, sentAt, idleTimeoutMinutes];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};
const createConversation = async (contactId, sentAt, db = pool) => {
  const query = `
  INSERT INTO conversations (contact_id, started_at, last_activity_at)
  VALUES ($1, $2, $2)
  RETURNING id, contact_id, status, current_state, selected_service_id, list_item_ids;
  `;
  const values = [contactId, sentAt];
  const result = await db.query(query, values);
  return result.rows[0];
};

// listItemIds: the ids numbered on this screen, in order (services on main_menu, FAQs on faq_list),
// or null for a screen without a numbered list. Written with current_state in one UPDATE, so the
// screen and its list never disagree (KEPUTUSAN entry 25).
const updateConversationState = async (
  id,
  currentState,
  selectedServiceId,
  listItemIds,
) => {
  const query = `
  UPDATE conversations
  SET current_state = $2, selected_service_id = $3, list_item_ids = $4
  WHERE id = $1
  RETURNING id, contact_id, status, current_state, selected_service_id, list_item_ids;
  `;
  const values = [id, currentState, selectedServiceId, listItemIds];
  const result = await pool.query(query, values);
  return result.rows[0] ?? null;
};

// The conversation this contact ended most recently, to decide whether a new one may resume it
const findLastClosedConversation = async (contactId, db = pool) => {
  const query = `
  SELECT id, current_state, selected_service_id, list_item_ids, ended_at
  FROM conversations
  WHERE contact_id = $1 AND status IN ('closed', 'handed_off')
  ORDER BY ended_at DESC NULLS LAST
  LIMIT 1;
  `;
  const values = [contactId];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};

const createResumedConversation = async (
  contactId,
  sentAt,
  previous,
  db = pool,
) => {
  const query = `
  INSERT INTO conversations (contact_id, started_at, last_activity_at, current_state, selected_service_id, list_item_ids, resumed_from_id)
  VALUES ($1, $2, $2, $3, $4, $5, $6)
  RETURNING id, contact_id, status, current_state, selected_service_id, list_item_ids;
  `;
  // The customer goes on from the same screen, so the list they were shown comes along too
  const values = [
    contactId,
    sentAt,
    previous.current_state,
    previous.selected_service_id,
    previous.list_item_ids,
    previous.id,
  ];
  const result = await db.query(query, values);
  return result.rows[0];
};

// Sweeper: close every active conversation whose customer has been quiet for the idle timeout
const closeIdleConversations = async (idleTimeoutMinutes, db = pool) => {
  const query = `
  UPDATE conversations
  SET status = (CASE WHEN handed_off_at IS NULL THEN 'closed' ELSE 'handed_off' END)::conversation_status,
    ended_at = last_activity_at,
    closed_at = now(),
    closed_by = 'sweeper',
    idle_timeout_minutes = $1
  WHERE status = 'active'
    AND last_activity_at <= now() - make_interval(mins => $1)
  RETURNING id;
  `;
  const values = [idleTimeoutMinutes];
  const result = await db.query(query, values);
  return result.rows;
};

const markHandedOff = async (id, db = pool) => {
  const query = `
  UPDATE conversations
  SET handed_off_at = COALESCE(handed_off_at, now())
  WHERE id = $1
  RETURNING id, handed_off_at;
  `;
  const values = [id];
  const result = await db.query(query, values);
  return result.rows[0] ?? null;
};

// A sweeper that died for days could leave many; the table only needs the oldest ones
const FROZEN_SESSIONS_MAX_ROWS = 100;

// Kesehatan: active conversations quiet for longer than limitMinutes, oldest first.
// The sweeper should have closed them already. No phone number: the table only shows the name.
const findFrozenConversations = async (limitMinutes) => {
  const query = `
  SELECT c.id AS conversation_id,
    ct.display_name,
    c.current_state,
    c.last_activity_at,
    floor(extract(epoch FROM now() - c.last_activity_at) / 60)::integer AS idle_minutes
  FROM conversations c
  JOIN contacts ct ON ct.id = c.contact_id
  WHERE c.status = 'active'
    AND c.last_activity_at < now() - make_interval(mins => $1)
  ORDER BY c.last_activity_at
  LIMIT $2;
  `;
  const values = [limitMinutes, FROZEN_SESSIONS_MAX_ROWS];
  const result = await pool.query(query, values);
  return result.rows;
};

// Kesehatan card: how many sessions are frozen, without the row cap of the table above.
// Same condition as findFrozenConversations, so the card and the table always agree.
const countFrozenConversations = async (limitMinutes) => {
  const query = `
  SELECT count(*)::integer AS count
  FROM conversations
  WHERE status = 'active'
    AND last_activity_at < now() - make_interval(mins => $1);
  `;
  const values = [limitMinutes];
  const result = await pool.query(query, values);
  return result.rows[0].count;
};

// Kesehatan: closures in the last `days` × 24 hours, split by who closed them.
// Sweeper delay = closed_at - (ended_at + idle_timeout_minutes): how long after the
// timeout ran out the sweeper got to it. avg and max skip rows without a timeout.
const findClosureStats = async (days) => {
  const query = `
  SELECT
    count(*) FILTER (WHERE closed_by = 'sweeper')::integer AS by_sweeper,
    count(*) FILTER (WHERE closed_by = 'bot')::integer AS by_bot,
    round(avg(delay_minutes) FILTER (WHERE closed_by = 'sweeper'))::integer AS sweeper_delay_avg_minutes,
    round(max(delay_minutes) FILTER (WHERE closed_by = 'sweeper'))::integer AS sweeper_delay_max_minutes
  FROM (
    SELECT closed_by,
      extract(epoch FROM closed_at - (ended_at + make_interval(mins => idle_timeout_minutes))) / 60 AS delay_minutes
    FROM conversations
    WHERE closed_at >= now() - make_interval(days => $1)
  ) recent;
  `;
  const values = [days];
  const result = await pool.query(query, values);
  return result.rows[0];
};

// Kesehatan: every idle timeout the closures of the last `days` were made with.
// More than one value means a test value was left in .env at some point.
const findTimeoutsUsed = async (days) => {
  const query = `
  SELECT idle_timeout_minutes, count(*)::integer AS count
  FROM conversations
  WHERE closed_at >= now() - make_interval(days => $1)
    AND idle_timeout_minutes IS NOT NULL
  GROUP BY idle_timeout_minutes
  ORDER BY idle_timeout_minutes;
  `;
  const values = [days];
  const result = await pool.query(query, values);
  return result.rows;
};

// Sidebar "N aktif" on Percakapan: sessions the bot is still in
const countActiveConversations = async () => {
  const result = await pool.query(
    "SELECT count(*)::int AS count FROM conversations WHERE status = 'active';",
  );
  return result.rows[0].count;
};

export {
  countActiveConversations,
  lockConversationById,
  findActiveConversationByContactId,
  createConversation,
  updateConversationState,
  claimActiveConversation,
  closeStaleConversation,
  markHandedOff,
  findLastClosedConversation,
  createResumedConversation,
  closeIdleConversations,
  findFrozenConversations,
  countFrozenConversations,
  findClosureStats,
  findTimeoutsUsed,
};
