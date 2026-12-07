import pool from "../db.js";

// Ringkasan counts days by the WIB calendar (brief, "Batas periode"), not by UTC
const TIMEZONE = "Asia/Jakarta";
// Konsultasi terbaru shows eight rows (brief, section 7)
const RECENT_CONSULTATIONS_LIMIT = 8;

// Period start: 00.00 WIB, (days - 1) days ago. Period end: now.
// Computed on the database clock, like every other time in the queries below.
const findPeriodBounds = async (days) => {
  const query = `
  SELECT
    (date_trunc('day', now() AT TIME ZONE $1) - make_interval(days => $2)) AT TIME ZONE $1 AS period_start,
    now() AS period_end;
  `;
  const values = [TIMEZONE, days - 1];
  const result = await pool.query(query, values);
  return result.rows[0];
};

// Conversations of the period, by started_at.
// finished = closed + handed_off; active = still running.
// handed_off splits in two: waiting = a consultation of that conversation still has no news,
// checked = none does (an admin has seen them all). A conversation that only got the link of an
// earlier one sent again has no consultation of its own, so it follows that customer's earlier ones.
// handed_off_after_bot: handed_off, resumed from a conversation the bot had closed.
const findConversationCounts = async (start) => {
  const query = `
  SELECT
    count(*)::integer AS total,
    count(*) FILTER (WHERE c.status IN ('closed', 'handed_off'))::integer AS finished,
    count(*) FILTER (WHERE c.status = 'active')::integer AS active,
    count(*) FILTER (WHERE c.status = 'closed')::integer AS closed,
    count(*) FILTER (WHERE c.status = 'handed_off')::integer AS handed_off,
    count(*) FILTER (WHERE c.status = 'handed_off' AND waiting.found)::integer AS handed_off_waiting,
    count(*) FILTER (WHERE c.status = 'handed_off' AND NOT waiting.found)::integer AS handed_off_checked,
    count(*) FILTER (WHERE c.status = 'handed_off' AND prev.status = 'closed')::integer AS handed_off_after_bot
  FROM conversations c
  LEFT JOIN conversations prev ON prev.id = c.resumed_from_id
  CROSS JOIN LATERAL (
    SELECT EXISTS (
      SELECT 1
      FROM consultation_requests cr
      JOIN conversations source ON source.id = cr.conversation_id
      WHERE cr.status = 'link_generated'
        AND source.contact_id = c.contact_id
        AND (
          source.id = c.id
          OR (
            cr.created_at <= c.handed_off_at
            AND NOT EXISTS (
              SELECT 1 FROM consultation_requests own WHERE own.conversation_id = c.id
            )
          )
        )
    ) AS found
  ) AS waiting
  WHERE c.started_at >= $1;
  `;
  const values = [start];
  const result = await pool.query(query, values);
  return result.rows[0];
};

// Customers = distinct contacts with a conversation in the period.
// New = the contact row was created inside the period; returning = created before it.
const findCustomerCounts = async (start) => {
  const query = `
  SELECT
    count(DISTINCT c.contact_id)::integer AS total,
    count(DISTINCT c.contact_id) FILTER (WHERE ct.created_at >= $1)::integer AS new_customers,
    count(DISTINCT c.contact_id) FILTER (WHERE ct.created_at < $1)::integer AS returning_customers
  FROM conversations c
  JOIN contacts ct ON ct.id = c.contact_id
  WHERE c.started_at >= $1;
  `;
  const values = [start];
  const result = await pool.query(query, values);
  return result.rows[0];
};

// Belum ada kabar: the open queue right now, so it ignores the period (brief, section 9)
const countWaitingConsultations = async () => {
  const query = `
  SELECT count(*)::integer AS count
  FROM consultation_requests
  WHERE status = 'link_generated';
  `;
  const result = await pool.query(query);
  return result.rows[0].count;
};

// One row per WIB day from the period start to today, days without conversations as zeros.
// date goes out as 'YYYY-MM-DD' text: a SQL date would turn into a JS Date at local midnight.
const findDailyCounts = async (start) => {
  const query = `
  WITH days AS (
    SELECT generate_series(
      date_trunc('day', $1::timestamptz AT TIME ZONE $2),
      date_trunc('day', now() AT TIME ZONE $2),
      interval '1 day'
    )::date AS day
  )
  SELECT
    to_char(d.day, 'YYYY-MM-DD') AS date,
    count(c.id) FILTER (WHERE c.status = 'closed')::integer AS closed,
    count(c.id) FILTER (WHERE c.status = 'handed_off')::integer AS handed_off,
    count(c.id) FILTER (WHERE c.status = 'active')::integer AS active
  FROM days d
  LEFT JOIN conversations c
    ON (c.started_at AT TIME ZONE $2)::date = d.day
  GROUP BY d.day
  ORDER BY d.day;
  `;
  const values = [start, TIMEZONE];
  const result = await pool.query(query, values);
  return result.rows;
};

// Layar terakhir: closed conversations only, largest group first.
// current_state breaks ties so the order is the same on every reload.
const findLastScreens = async (start) => {
  const query = `
  SELECT current_state, count(*)::integer AS count
  FROM conversations
  WHERE status = 'closed'
    AND started_at >= $1
  GROUP BY current_state
  ORDER BY count DESC, current_state;
  `;
  const values = [start];
  const result = await pool.query(query, values);
  return result.rows;
};

// Consultations of the period, by created_at. A request without a service is "Umum".
// Grouped by s.id, not the name, so two services that share a name stay apart.
const findConsultationsPerService = async (start) => {
  const query = `
  SELECT
    COALESCE(s.name, 'Umum') AS service_name,
    count(*)::integer AS requests,
    count(DISTINCT conv.contact_id)::integer AS people
  FROM consultation_requests cr
  JOIN conversations conv ON conv.id = cr.conversation_id
  LEFT JOIN services s ON s.id = cr.service_id
  WHERE cr.created_at >= $1
  GROUP BY s.id, s.name
  ORDER BY requests DESC, service_name;
  `;
  const values = [start];
  const result = await pool.query(query, values);
  return result.rows;
};

// Konsultasi terbaru: newest first. Name only, no phone number (brief, section 7).
const findRecentConsultations = async (start) => {
  const query = `
  SELECT
    cr.id AS consultation_id,
    ct.display_name,
    COALESCE(s.name, 'Umum') AS service_name,
    cr.status,
    CASE WHEN cr.created_by IS NULL THEN 'bot' ELSE 'admin' END AS source,
    cr.created_at
  FROM consultation_requests cr
  JOIN conversations conv ON conv.id = cr.conversation_id
  JOIN contacts ct ON ct.id = conv.contact_id
  LEFT JOIN services s ON s.id = cr.service_id
  WHERE cr.created_at >= $1
  ORDER BY cr.created_at DESC, cr.id DESC
  LIMIT $2;
  `;
  const values = [start, RECENT_CONSULTATIONS_LIMIT];
  const result = await pool.query(query, values);
  return result.rows;
};

export {
  findPeriodBounds,
  findConversationCounts,
  findCustomerCounts,
  countWaitingConsultations,
  findDailyCounts,
  findLastScreens,
  findConsultationsPerService,
  findRecentConsultations,
};
