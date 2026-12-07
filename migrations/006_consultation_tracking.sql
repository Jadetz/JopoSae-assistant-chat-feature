-- Migration 006: consultation tracking (stage 8). The code customers carry to WhatsApp, who
-- created a consultation, and the history of its status.
-- Apply once with: psql -v ON_ERROR_STOP=1 -f migrations/006_consultation_tracking.sql
-- The whole file is one transaction: if any statement fails, nothing is created.

BEGIN;

ALTER TABLE consultation_requests
    ADD COLUMN ref_code varchar(4),
    -- NULL: made by the bot.
    ADD COLUMN created_by integer REFERENCES admins (id);

-- Cancelled rows from before migration 003 have no reason. Its check is NOT VALID, so they may
-- stay, but any UPDATE of them is refused. It steps aside while the codes are filled in, and
-- comes back unchanged below.
ALTER TABLE consultation_requests DROP CONSTRAINT consultation_requests_cancel_reason_check;

-- Existing rows get a code too, so no reader has to handle a missing one. random() is enough: the
-- code is a search word, not a secret. New codes come from src/lib/refCode.js, same alphabet.
DO $$
DECLARE
    letters constant text := 'ABCDEFGHJKMNPQRSTVWXYZ';
    alphabet constant text := letters || '23456789';
    request record;
    code text;
BEGIN
    FOR request IN SELECT id FROM consultation_requests ORDER BY id LOOP
        LOOP
            code := substr(letters, 1 + floor(random() * length(letters))::integer, 1);
            FOR position IN 2..4 LOOP
                code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1);
            END LOOP;
            EXIT WHEN NOT EXISTS (SELECT 1 FROM consultation_requests WHERE ref_code = code);
        END LOOP;
        UPDATE consultation_requests SET ref_code = code WHERE id = request.id;
    END LOOP;
END
$$;

ALTER TABLE consultation_requests
    ALTER COLUMN ref_code SET NOT NULL,
    ADD CONSTRAINT consultation_requests_cancel_reason_check
        CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL)) NOT VALID,
    ADD CONSTRAINT consultation_requests_ref_code_key UNIQUE (ref_code),
    -- A letter first, so a code never looks like a price or a time. No I, L, O, U, 0 or 1.
    ADD CONSTRAINT consultation_requests_ref_code_check
        CHECK (ref_code ~ '^[A-HJKMNP-TV-Z][A-HJKMNP-TV-Z2-9]{3}$');

-- One row per status change, written only by the trigger below, so a change made in psql is
-- recorded too. Creation is not an event: created_at and created_by already say it.
CREATE TABLE consultation_status_events (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    consultation_id integer NOT NULL REFERENCES consultation_requests (id) ON DELETE CASCADE,
    old_status consultation_status NOT NULL,
    new_status consultation_status NOT NULL,
    cancel_reason cancel_reason,
    -- NULL: changed straight in the database.
    changed_by integer REFERENCES admins (id),
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX consultation_status_events_consultation_id_idx
    ON consultation_status_events (consultation_id, id);

-- Changes made before this migration: only the last one was kept, and its old status is not
-- known. link_generated is where every consultation from the bot started.
INSERT INTO consultation_status_events
    (consultation_id, old_status, new_status, cancel_reason, changed_by, changed_at)
SELECT id, 'link_generated', status, cancel_reason, status_updated_by, status_updated_at
FROM consultation_requests
WHERE status_updated_at IS NOT NULL AND status <> 'link_generated'
ORDER BY status_updated_at;

CREATE FUNCTION record_consultation_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO consultation_status_events
        (consultation_id, old_status, new_status, cancel_reason, changed_by)
    VALUES
        (NEW.id, OLD.status, NEW.status, NEW.cancel_reason, current_admin_id());
    RETURN NULL;
END
$$;

CREATE TRIGGER consultation_requests_status_event AFTER UPDATE OF status ON consultation_requests
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION record_consultation_status();

-- History is never rewritten. Deleting stays possible, unlike content_revisions: test
-- consultations are removed before go-live, and their events go with them.
CREATE FUNCTION reject_status_event_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'consultation_status_events cannot be updated';
END
$$;

CREATE TRIGGER consultation_status_events_no_update BEFORE UPDATE ON consultation_status_events
    FOR EACH ROW EXECUTE FUNCTION reject_status_event_change();

INSERT INTO public.schema_migrations (version)
VALUES ('006');

COMMIT;
