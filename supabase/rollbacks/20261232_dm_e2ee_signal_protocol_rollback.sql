-- ============================================================================
-- ROLLBACK: 20261232_dm_e2ee_signal_protocol_rollback.sql
-- Safely removes E2EE tables, RPCs, and additive columns while keeping all
-- original DM tables and historical plaintext messages intact.
-- WARNING: Dropping dm_message_envelopes removes ciphertext for E2EE messages.
-- ============================================================================

DROP FUNCTION IF EXISTS public.get_dm_key_backup();
DROP FUNCTION IF EXISTS public.save_dm_key_backup(TEXT, INTEGER, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.get_dm_envelopes(UUID, UUID, UUID[]);
DROP FUNCTION IF EXISTS public.edit_dm_message_e2ee(UUID, UUID, JSONB);
DROP FUNCTION IF EXISTS public.send_dm_message_e2ee(UUID, UUID, JSONB, UUID, TEXT);
DROP FUNCTION IF EXISTS public.claim_dm_prekey_bundle(UUID, UUID);
DROP FUNCTION IF EXISTS public.get_dm_peer_devices(UUID);
DROP FUNCTION IF EXISTS public.revoke_dm_device(UUID);
DROP FUNCTION IF EXISTS public.get_my_dm_devices();
DROP FUNCTION IF EXISTS public.upload_dm_prekeys(UUID, JSONB, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.register_dm_device(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime DROP TABLE public.dm_message_envelopes;
        EXCEPTION WHEN undefined_object THEN NULL;
        END;
    END IF;
END $$;

DROP TABLE IF EXISTS public.dm_key_backups;
DROP TABLE IF EXISTS public.dm_message_envelopes;
DROP TABLE IF EXISTS public.dm_prekeys;

ALTER TABLE public.dm_messages DROP CONSTRAINT IF EXISTS dm_message_e2ee_no_plaintext;
ALTER TABLE public.dm_messages DROP COLUMN IF EXISTS sender_device_row_id;
ALTER TABLE public.dm_messages DROP COLUMN IF EXISTS protocol;
ALTER TABLE public.dm_messages DROP COLUMN IF EXISTS encryption_version;

ALTER TABLE public.dm_messages DROP CONSTRAINT IF EXISTS dm_message_not_empty;
ALTER TABLE public.dm_messages
    ADD CONSTRAINT dm_message_not_empty CHECK (
        deleted_at IS NOT NULL
        OR char_length(trim(content)) >= 1
        OR media_path IS NOT NULL
        OR anime_id IS NOT NULL
    );

DROP TABLE IF EXISTS public.dm_devices;

NOTIFY pgrst, 'reload schema';
