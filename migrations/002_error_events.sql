-- Migration 002: stored errors, WhatsApp connection history, and bot settings in bot_status (stage 3).
-- Apply once with: psql -v ON_ERROR_STOP=1 -f migrations/002_error_events.sql
-- The whole file is one transaction: if any statement fails, nothing is created.

BEGIN;

CREATE TYPE error_source AS ENUM ('api', 'bot');
CREATE TYPE error_level AS ENUM ('critical', 'warning');

-- One row stands for one error, or for repeats of it merged within 10 minutes (count > 1).
-- level is copied from src/lib/errorCatalog.js at insert, so a later catalog change
-- does not rewrite history.
CREATE TABLE error_events(
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source error_source NOT NULL,
    code text NOT NULL,
    level error_level NOT NULL,
    message text,
    -- Not UNIQUE: the code is 4 random characters, and a rare clash must not drop the row.
    ref_code text,
    -- SET NULL so test data can be deleted before go-live without being blocked here.
    conversation_id integer REFERENCES conversations (id) ON DELETE SET NULL,
    message_id integer REFERENCES messages (id) ON DELETE SET NULL,
    endpoint text,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    count integer NOT NULL DEFAULT 1 CHECK (count >= 1),
    -- Admins are revoked, never deleted, so who checked an error stays on record.
    resolved_by integer REFERENCES admins (id),
    resolved_at timestamptz,
    CHECK ((resolved_by IS NULL) = (resolved_at IS NULL))
);

-- The 24-hour error list and the 90-day cleanup filter on last_seen_at.
CREATE INDEX error_events_last_seen_at_idx ON error_events (last_seen_at);

-- Unchecked rows: the merge lookup and the sidebar badge only read these.
CREATE INDEX error_events_unresolved_idx ON error_events (code, first_seen_at)
WHERE resolved_at IS NULL;

-- One row per WhatsApp connection change, for the 24-hour connection strip.
CREATE TABLE wa_connection_events(
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    state varchar(20) NOT NULL CHECK (state IN ('open', 'connecting', 'close')),
    -- Baileys status code when the state is close, empty otherwise.
    reason_code integer,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX wa_connection_events_created_at_idx ON wa_connection_events (created_at);

-- Settings the running bot uses, written by the bot itself: the dashboard must count
-- with what the process actually runs, not with an .env that may not be restarted yet.
ALTER TABLE bot_status
    ADD COLUMN idle_timeout_minutes integer,
    ADD COLUMN sweeper_interval_minutes integer,
    ADD COLUMN sweeper_last_run_at timestamptz;

INSERT INTO public.schema_migrations (version)
VALUES ('002');

COMMIT;
