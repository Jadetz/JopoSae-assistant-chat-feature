-- Migration 003: content management (stage 4): who changed services and FAQs, their history,
-- FAQ order, consultation status trail, and admin invitations.
-- Apply once with: psql -v ON_ERROR_STOP=1 -f migrations/003_content_management.sql
-- The whole file is one transaction: if any statement fails, nothing is created.

BEGIN;

-- Who last changed a row, and when. Milliseconds only: the dashboard sends updated_at back
-- as expected_updated_at through JavaScript, which keeps 3 decimals, not 6.
ALTER TABLE services
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),
    ADD COLUMN updated_by integer REFERENCES admins (id);

ALTER TABLE faqs
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),
    ADD COLUMN updated_by integer REFERENCES admins (id),
    ADD COLUMN sort_order integer NOT NULL DEFAULT 0;

-- Start from today's bot order (by id inside each service), so no number moves.
-- Runs before the triggers below exist, so it is not written to the history.
UPDATE faqs AS f
SET sort_order = numbered.position
FROM (
    SELECT id, row_number() OVER (PARTITION BY service_id ORDER BY id) AS position
    FROM faqs
) AS numbered
WHERE f.id = numbered.id;

-- Deleting a service must not silently delete its FAQs and consultations.
ALTER TABLE faqs
    DROP CONSTRAINT faqs_service_id_fkey,
    ADD CONSTRAINT faqs_service_id_fkey
        FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT;

ALTER TABLE consultation_requests
    DROP CONSTRAINT consultation_request_services_id_fkey,
    ADD CONSTRAINT consultation_request_services_id_fkey
        FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT;

-- Consultation status changes made from the dashboard.
CREATE TYPE cancel_reason AS ENUM ('no_message', 'customer_cancelled', 'duplicate');

-- NOT VALID: old cancelled rows have no reason and are left alone; every new or changed row
-- must follow the rule (a reason exactly when the status is cancelled).
ALTER TABLE consultation_requests
    ADD COLUMN status_updated_at timestamptz,
    ADD COLUMN status_updated_by integer REFERENCES admins (id),
    ADD COLUMN cancel_reason cancel_reason,
    ADD CONSTRAINT consultation_requests_cancel_reason_check
        CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL)) NOT VALID;

-- Who invited whom, and when each admin last opened FAQ / Layanan (the "Baru" pills).
ALTER TABLE admins
    ADD COLUMN created_by integer REFERENCES admins (id),
    ADD COLUMN faqs_seen_at timestamptz,
    ADD COLUMN services_seen_at timestamptz;

-- History of services and FAQs: one row per changed field. Written only by the triggers below.
-- No foreign keys: services and FAQs are never deleted, and the history must outlive anything.
CREATE TYPE content_entity AS ENUM ('faq', 'service');
CREATE TYPE content_change AS ENUM ('create', 'edit', 'deactivate', 'activate', 'reorder');

CREATE TABLE content_revisions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_type content_entity NOT NULL,
    entity_id integer NOT NULL,
    change_type content_change NOT NULL,
    field text NOT NULL,
    old_value text,
    new_value text,
    changed_by integer,
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX content_revisions_entity_idx
    ON content_revisions (entity_type, entity_id, changed_at);
CREATE INDEX content_revisions_changed_at_idx ON content_revisions (changed_at);

-- The admin behind the current transaction. The API sets it with
-- set_config('app.admin_id', <id>, true); empty means a change made straight in the database.
CREATE FUNCTION current_admin_id() RETURNS integer
LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.admin_id', true), '')::integer
$$;

-- Before every insert or update: stamp who and when, so a change made in psql is stamped too.
CREATE FUNCTION touch_content_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := date_trunc('milliseconds', now());
    NEW.updated_by := current_admin_id();
    RETURN NEW;
END
$$;

-- After every insert or update: one history row per tracked field that changed.
-- updated_at and updated_by are not tracked: they change on every save.
CREATE FUNCTION record_content_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    entity content_entity;
    tracked text[];
    new_row jsonb := to_jsonb(NEW);
    old_row jsonb := '{}'::jsonb;
    column_name text;
    kind content_change;
BEGIN
    IF TG_TABLE_NAME = 'faqs' THEN
        entity := 'faq';
        tracked := ARRAY['service_id', 'question', 'answer', 'is_active', 'sort_order'];
    ELSE
        entity := 'service';
        tracked := ARRAY['service_key', 'name', 'summary', 'description', 'is_active', 'sort_order'];
    END IF;
    IF TG_OP = 'UPDATE' THEN
        old_row := to_jsonb(OLD);
    END IF;

    FOREACH column_name IN ARRAY tracked LOOP
        -- A new row records only the fields it was given a value for
        CONTINUE WHEN TG_OP = 'INSERT' AND new_row ->> column_name IS NULL;
        CONTINUE WHEN TG_OP = 'UPDATE'
            AND new_row -> column_name IS NOT DISTINCT FROM old_row -> column_name;

        IF TG_OP = 'INSERT' THEN
            kind := 'create';
        ELSIF column_name = 'is_active' THEN
            kind := CASE WHEN (new_row ->> column_name)::boolean THEN 'activate' ELSE 'deactivate' END;
        ELSIF column_name = 'sort_order' THEN
            kind := 'reorder';
        ELSE
            kind := 'edit';
        END IF;

        INSERT INTO content_revisions
            (entity_type, entity_id, change_type, field, old_value, new_value, changed_by)
        VALUES
            (entity, NEW.id, kind, column_name, old_row ->> column_name,
             new_row ->> column_name, current_admin_id());
    END LOOP;
    RETURN NULL;
END
$$;

CREATE TRIGGER services_touch BEFORE INSERT OR UPDATE ON services
    FOR EACH ROW EXECUTE FUNCTION touch_content_row();
CREATE TRIGGER faqs_touch BEFORE INSERT OR UPDATE ON faqs
    FOR EACH ROW EXECUTE FUNCTION touch_content_row();
CREATE TRIGGER services_revision AFTER INSERT OR UPDATE ON services
    FOR EACH ROW EXECUTE FUNCTION record_content_revision();
CREATE TRIGGER faqs_revision AFTER INSERT OR UPDATE ON faqs
    FOR EACH ROW EXECUTE FUNCTION record_content_revision();

-- The history only grows: no update, delete, or truncate, not even by the owner.
CREATE FUNCTION reject_revision_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'content_revisions is append-only';
END
$$;

CREATE TRIGGER content_revisions_append_only BEFORE UPDATE OR DELETE ON content_revisions
    FOR EACH ROW EXECUTE FUNCTION reject_revision_change();
CREATE TRIGGER content_revisions_no_truncate BEFORE TRUNCATE ON content_revisions
    FOR EACH STATEMENT EXECUTE FUNCTION reject_revision_change();

INSERT INTO public.schema_migrations (version)
VALUES ('003');

COMMIT;
