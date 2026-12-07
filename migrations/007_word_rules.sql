-- Migration 007: replies outside the menu (stage 6). Markers for the word rules, and the question a
-- customer takes along to the admin.
-- Apply once with: psql -v ON_ERROR_STOP=1 -f migrations/007_word_rules.sql
-- The whole file is one transaction: if any statement fails, nothing is changed. The new enum
-- values cannot be used inside it (PostgreSQL rule), so nothing below mentions them.

BEGIN;

ALTER TYPE reply_kind ADD VALUE 'thanks';
ALTER TYPE reply_kind ADD VALUE 'agree';
-- Sent instead of not_in_list while the customer has an open consultation.
ALTER TYPE reply_kind ADD VALUE 'consult_status';

-- Never written so far: the word rules are the main path now, not a backup for an LLM.
ALTER TYPE reply_source RENAME VALUE 'backup_rule' TO 'word_rule';

-- The last question the bot could not answer, as it stands in the wa.me text. NULL: none.
ALTER TABLE consultation_requests
    ADD COLUMN question text,
    ADD CONSTRAINT consultation_requests_question_check
        CHECK (char_length(question) BETWEEN 1 AND 200);

-- Open consultations and repeated questions are looked up per customer, across sessions.
CREATE INDEX conversations_contact_id_idx ON conversations (contact_id);
CREATE INDEX consultation_requests_conversation_id_idx ON consultation_requests (conversation_id);

INSERT INTO public.schema_migrations (version)
VALUES ('007');

COMMIT;
