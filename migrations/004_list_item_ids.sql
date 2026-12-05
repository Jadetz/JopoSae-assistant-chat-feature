-- Migration 004: the list the bot last sent, so a numbered reply maps to what the customer saw.
-- Apply once with: psql -v ON_ERROR_STOP=1 -f migrations/004_list_item_ids.sql
-- The whole file is one transaction: if any statement fails, nothing is created.

BEGIN;

-- Service ids (current_state main_menu) or FAQ ids (faq_list), in the order they were numbered.
-- NULL on every other screen. No foreign key: it holds ids of two tables, and the bot checks
-- each id again (still active, FAQ still in that service) before it answers from it.
ALTER TABLE conversations ADD COLUMN list_item_ids integer[];

INSERT INTO public.schema_migrations (version)
VALUES ('004');

COMMIT;
