-- Migration 005a: the WhatsApp message types stored from stage 5 on (live chat).
-- Apply once, BEFORE 005b, with: psql -v ON_ERROR_STOP=1 -f migrations/005a_message_types.sql
-- A separate file because PostgreSQL does not let a new enum value be used in the transaction that
-- added it, and 005b uses these values in a CHECK.

BEGIN;

-- voice_note is an audioMessage with ptt set; audio is any other audio file.
ALTER TYPE message_type ADD VALUE IF NOT EXISTS 'sticker';
ALTER TYPE message_type ADD VALUE IF NOT EXISTS 'video';
ALTER TYPE message_type ADD VALUE IF NOT EXISTS 'audio';
ALTER TYPE message_type ADD VALUE IF NOT EXISTS 'voice_note';
ALTER TYPE message_type ADD VALUE IF NOT EXISTS 'document';

INSERT INTO public.schema_migrations (version)
VALUES ('005a');

COMMIT;
