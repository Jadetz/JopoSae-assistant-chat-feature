-- Migration 005b: live chat (stage 5). Stored messages, media status, bot reply markers,
-- LID contacts, and the pg_notify triggers the API listens to (MD/brief-tahap-5.md, KEPUTUSAN 26-35).
-- Run 005a first. Apply once with: psql -v ON_ERROR_STOP=1 -f migrations/005b_live_chat.sql
-- The whole file is one transaction: if any statement fails, nothing is created.
-- messages has never been written before stage 5, so the CHECKs below are plain (not NOT VALID).

BEGIN;

-- What happened to the file of a media message. Only 'stored' has a file on disk.
CREATE TYPE media_status AS ENUM (
    'pending', 'stored', 'too_large', 'over_quota', 'skipped_low_disk', 'failed', 'deleted'
);
-- What the bot reply was about (stage 5 values; stage 6 adds thanks, agree, consult_status).
CREATE TYPE reply_kind AS ENUM (
    'main_menu', 'service_menu', 'service_info', 'faq_list', 'faq_answer',
    'consult_link', 'nontext', 'fallback', 'not_in_list', 'system_error'
);
-- Who picked the reply. All three values exist now; stage 5 only writes menu_rule.
CREATE TYPE reply_source AS ENUM ('menu_rule', 'llm', 'backup_rule');
CREATE TYPE send_status AS ENUM ('sent', 'failed');
-- lid: WhatsApp gave no phone number for this contact, only a LID.
CREATE TYPE whatsapp_id_kind AS ENUM ('phone', 'lid');

ALTER TABLE messages
    -- media_key is the place in storage, made by the server (YYYY/MM/<uuid>.<ext>).
    -- media_mime and media_file_name are what WhatsApp reported: shown, never trusted.
    ADD COLUMN media_status media_status,
    ADD COLUMN media_key text,
    ADD COLUMN media_mime text,
    ADD COLUMN media_size_bytes bigint CHECK (media_size_bytes >= 0),
    ADD COLUMN media_file_name varchar(255),
    ADD COLUMN media_deleted_by integer REFERENCES admins (id),
    ADD COLUMN media_deleted_at timestamptz,
    ADD COLUMN reply_kind reply_kind,
    ADD COLUMN reply_source reply_source,
    ADD COLUMN send_status send_status,
    -- A bot reply carries all three markers; a customer message carries none.
    ADD CONSTRAINT messages_reply_fields_check CHECK (
        CASE WHEN direction = 'outbound'
             THEN reply_kind IS NOT NULL AND reply_source IS NOT NULL AND send_status IS NOT NULL
             ELSE reply_kind IS NULL AND reply_source IS NULL AND send_status IS NULL
        END
    ),
    -- A media status exactly for the media types.
    ADD CONSTRAINT messages_media_status_check CHECK (
        (media_status IS NOT NULL)
        = (message_type IN ('image', 'sticker', 'video', 'audio', 'voice_note', 'document'))
    ),
    -- A file key exactly while the file is stored. IS NOT DISTINCT FROM, because with
    -- media_status NULL a plain = gives NULL, and a NULL CHECK lets the row through.
    ADD CONSTRAINT messages_media_key_check CHECK (
        (media_key IS NOT NULL) = (media_status IS NOT DISTINCT FROM 'stored')
    ),
    -- Every deletion says who and when.
    ADD CONSTRAINT messages_media_deleted_check CHECK (
        media_status IS DISTINCT FROM 'deleted'
        OR (media_deleted_at IS NOT NULL AND media_deleted_by IS NOT NULL)
    );

-- WhatsApp sometimes delivers the same message twice: the second insert must find this index.
CREATE UNIQUE INDEX messages_provider_message_id_key
    ON messages (provider_message_id) WHERE provider_message_id IS NOT NULL;
-- Chat pages and "after=<id>" catch-up read one conversation in id order.
CREATE INDEX messages_conversation_id_id_idx ON messages (conversation_id, id);
-- Bulk delete by age only looks at stored files.
CREATE INDEX messages_stored_created_at_idx ON messages (created_at) WHERE media_status = 'stored';

-- Existing contacts default to phone; the bot writes lid when the parser finds no phone number.
ALTER TABLE contacts
    ADD COLUMN whatsapp_id_kind whatsapp_id_kind NOT NULL DEFAULT 'phone';

-- Live chat news for the API (KEPUTUSAN 26). The payload is only a type, the operation, and an id:
-- never message text, and far below the 8000-byte NOTIFY limit. PostgreSQL sends it at COMMIT and
-- drops it on ROLLBACK, so the API never hears about a row that does not exist.
-- TG_ARGV[0] is the type ('message' or 'conversation'), set by each trigger below.
CREATE FUNCTION notify_live_chat() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify(
        'live_chat',
        json_build_object('type', TG_ARGV[0], 'op', lower(TG_OP), 'id', NEW.id)::text
    );
    RETURN NULL;
END
$$;

-- Every writer (bot, sweeper, psql) is covered, not only the code paths that remember to notify.
CREATE TRIGGER messages_notify_insert AFTER INSERT ON messages
    FOR EACH ROW EXECUTE FUNCTION notify_live_chat('message');
CREATE TRIGGER messages_notify_media AFTER UPDATE OF media_status ON messages
    FOR EACH ROW WHEN (OLD.media_status IS DISTINCT FROM NEW.media_status)
    EXECUTE FUNCTION notify_live_chat('message');
CREATE TRIGGER conversations_notify_insert AFTER INSERT ON conversations
    FOR EACH ROW EXECUTE FUNCTION notify_live_chat('conversation');
CREATE TRIGGER conversations_notify_change AFTER UPDATE OF status, handed_off_at ON conversations
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status
                       OR OLD.handed_off_at IS DISTINCT FROM NEW.handed_off_at)
    EXECUTE FUNCTION notify_live_chat('conversation');

INSERT INTO public.schema_migrations (version)
VALUES ('005b');

COMMIT;
