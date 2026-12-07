-- Migration 008: before go-live (stage 9). A bulk delete of media no longer holds up live chat, and
-- the summary numbers get their indexes.
-- Apply with: npm run db:migrate -- migrations/008_go_live.sql (makes a backup first)
-- The whole file is one transaction: if any statement fails, nothing is changed.

BEGIN;

-- Same function as in 005b, plus the way out at the top. Deleting 2,000 files at once used to send
-- 2,000 notices, and a new message had to wait until the API had handled them all (about 12 s).
-- The bulk delete now sets app.skip_live_notices for its own transaction and the API tells the
-- dashboards once, after the commit. Nothing else may set it: a skipped notice is never repeated.
CREATE OR REPLACE FUNCTION notify_live_chat() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF current_setting('app.skip_live_notices', true) = 'on' THEN
        RETURN NULL;
    END IF;
    PERFORM pg_notify(
        'live_chat',
        json_build_object('type', TG_ARGV[0], 'op', lower(TG_OP), 'id', NEW.id)::text
    );
    RETURN NULL;
END
$$;

-- Every number on Ringkasan filters by one of these two.
CREATE INDEX conversations_started_at_idx ON conversations (started_at);
CREATE INDEX consultation_requests_created_at_idx ON consultation_requests (created_at);

INSERT INTO public.schema_migrations (version)
VALUES ('008');

COMMIT;
