-- ============================================================================
-- ANIME UNIVERSE — Seamless Multi-Device DM E2EE Continuity
-- Migration: 20261234_dm_multi_device_continuity.sql
--
-- PURPOSE:
--   When a user signs into their Anime Universe account on a second device,
--   historical E2EE messages encrypted for Device A were unreadable on Device B
--   ("Encrypted for another device.").
--   This migration adds a strict owner-only encrypted device key vault + account
--   sync secret so any authenticated device belonging to the same user can
--   decrypt its own account's historical envelopes strictly in memory/IndexedDB
--   without exposing any plaintext or raw private keys on the server.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. public.dm_user_sync_secrets — Owner-only 256-bit sync secret for deriving
--    the client-side AES-GCM key used exclusively to wrap dm_device_key_vault.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_user_sync_secrets (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    sync_secret_b64 TEXT NOT NULL CHECK (char_length(sync_secret_b64) BETWEEN 32 AND 128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. public.dm_device_key_vault — Encrypted per-device Olm identity/session
--    vault (encrypted strictly client-side with HKDF-SHA256 + AES-256-GCM).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_device_key_vault (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    device_row_id UUID NOT NULL UNIQUE REFERENCES public.dm_devices(id) ON DELETE CASCADE,
    salt TEXT NOT NULL CHECK (char_length(salt) BETWEEN 16 AND 128),
    iv TEXT NOT NULL CHECK (char_length(iv) BETWEEN 12 AND 64),
    encrypted_blob TEXT NOT NULL CHECK (char_length(encrypted_blob) BETWEEN 16 AND 524288),
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dm_device_key_vault_user
    ON public.dm_device_key_vault (user_id, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 3. STRICT ROW LEVEL SECURITY (OWNER ONLY; ZERO ANON ACCESS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.dm_user_sync_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_device_key_vault ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.dm_user_sync_secrets FROM anon;
REVOKE ALL ON public.dm_device_key_vault FROM anon;

DROP POLICY IF EXISTS dm_user_sync_secrets_own_all ON public.dm_user_sync_secrets;
CREATE POLICY dm_user_sync_secrets_own_all ON public.dm_user_sync_secrets
    FOR ALL TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS dm_device_key_vault_own_all ON public.dm_device_key_vault;
CREATE POLICY dm_device_key_vault_own_all ON public.dm_device_key_vault
    FOR ALL TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 4. RPC: get_or_create_dm_sync_secret
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_or_create_dm_sync_secret()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_secret TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT sync_secret_b64 INTO v_secret
    FROM public.dm_user_sync_secrets
    WHERE user_id = v_uid;

    IF v_secret IS NULL THEN
        v_secret := replace(encode(gen_random_bytes(32), 'base64'), E'\n', '');
        INSERT INTO public.dm_user_sync_secrets (user_id, sync_secret_b64)
        VALUES (v_uid, v_secret)
        ON CONFLICT (user_id) DO NOTHING;

        SELECT sync_secret_b64 INTO v_secret
        FROM public.dm_user_sync_secrets
        WHERE user_id = v_uid;
    END IF;

    RETURN jsonb_build_object('sync_secret_b64', v_secret);
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC: upsert_dm_device_vault
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_dm_device_vault(
    p_device_row_id UUID,
    p_salt TEXT,
    p_iv TEXT,
    p_encrypted_blob TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_row public.dm_device_key_vault%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.dm_devices d
        WHERE d.id = p_device_row_id
          AND d.user_id = v_uid
          AND d.is_active = TRUE
          AND d.revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Active device not found for this account';
    END IF;

    INSERT INTO public.dm_device_key_vault (
        user_id, device_row_id, salt, iv, encrypted_blob, version, updated_at
    ) VALUES (
        v_uid, p_device_row_id, trim(p_salt), trim(p_iv), p_encrypted_blob, 1, NOW()
    )
    ON CONFLICT (device_row_id) DO UPDATE SET
        salt = EXCLUDED.salt,
        iv = EXCLUDED.iv,
        encrypted_blob = EXCLUDED.encrypted_blob,
        version = public.dm_device_key_vault.version + 1,
        updated_at = NOW()
    WHERE public.dm_device_key_vault.user_id = v_uid
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
        'ok', TRUE,
        'device_row_id', v_row.device_row_id,
        'version', v_row.version,
        'updated_at', v_row.updated_at
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. RPC: get_dm_account_recovery_bundle
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_dm_account_recovery_bundle()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_secret TEXT;
    v_vaults JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT sync_secret_b64 INTO v_secret
    FROM public.dm_user_sync_secrets
    WHERE user_id = v_uid;

    IF v_secret IS NULL THEN
        v_secret := replace(encode(gen_random_bytes(32), 'base64'), E'\n', '');
        INSERT INTO public.dm_user_sync_secrets (user_id, sync_secret_b64)
        VALUES (v_uid, v_secret)
        ON CONFLICT (user_id) DO NOTHING;

        SELECT sync_secret_b64 INTO v_secret
        FROM public.dm_user_sync_secrets
        WHERE user_id = v_uid;
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'device_row_id', v.device_row_id,
            'salt', v.salt,
            'iv', v.iv,
            'encrypted_blob', v.encrypted_blob,
            'version', v.version,
            'updated_at', v.updated_at
        ) ORDER BY v.updated_at DESC
    ), '[]'::jsonb)
    INTO v_vaults
    FROM public.dm_device_key_vault v
    JOIN public.dm_devices d ON d.id = v.device_row_id
    WHERE v.user_id = v_uid
      AND d.user_id = v_uid
      AND d.is_active = TRUE
      AND d.revoked_at IS NULL;

    RETURN jsonb_build_object(
        'sync_secret_b64', v_secret,
        'vaults', v_vaults
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC: get_dm_envelopes_for_account
--    Returns envelopes addressed to caller's current device first; for any
--    requested message without an envelope for p_device_row_id, falls back to
--    the latest envelope in that conversation belonging to any sibling device
--    owned by auth.uid() so unlocked account vaults can decrypt seamlessly.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_dm_envelopes_for_account(
    p_conversation_id UUID,
    p_device_row_id UUID,
    p_message_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_rows JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF p_message_ids IS NULL OR array_length(p_message_ids, 1) IS NULL THEN
        RETURN jsonb_build_object('envelopes', '[]'::jsonb);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.dm_conversations c
        WHERE c.id = p_conversation_id AND v_uid IN (c.user_a, c.user_b)
    ) THEN
        RAISE EXCEPTION 'Conversation not found';
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', picked.id,
            'message_id', picked.message_id,
            'conversation_id', picked.conversation_id,
            'sender_id', picked.sender_id,
            'sender_device_row_id', picked.sender_device_row_id,
            'sender_curve25519_key', picked.sender_curve25519_key,
            'recipient_device_row_id', picked.recipient_device_row_id,
            'olm_message_type', picked.olm_message_type,
            'ciphertext', picked.ciphertext,
            'revision', picked.revision,
            'updated_at', picked.updated_at
        ) ORDER BY picked.created_at ASC
    ), '[]'::jsonb)
    INTO v_rows
    FROM (
        SELECT DISTINCT ON (e.message_id) e.*
        FROM public.dm_message_envelopes e
        WHERE e.conversation_id = p_conversation_id
          AND e.recipient_user_id = v_uid
          AND e.message_id = ANY(p_message_ids)
        ORDER BY
            e.message_id,
            (e.recipient_device_row_id = p_device_row_id) DESC,
            e.updated_at DESC,
            e.created_at DESC
    ) picked;

    RETURN jsonb_build_object('envelopes', v_rows);
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: backfill_own_dm_envelopes
--    Allows an authenticated device to backfill sibling envelopes strictly for
--    caller's own active devices (never modifying peer envelopes).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.backfill_own_dm_envelopes(
    p_conversation_id UUID,
    p_sender_device_row_id UUID,
    p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_sender_dev public.dm_devices%ROWTYPE;
    v_item JSONB;
    v_msg_id UUID;
    v_rec_dev_id UUID;
    v_olm_type SMALLINT;
    v_ct TEXT;
    v_inserted INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
        RETURN jsonb_build_object('inserted', 0);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.dm_conversations c
        WHERE c.id = p_conversation_id AND v_uid IN (c.user_a, c.user_b)
    ) THEN
        RAISE EXCEPTION 'Conversation not found';
    END IF;

    SELECT * INTO v_sender_dev
    FROM public.dm_devices
    WHERE id = p_sender_device_row_id
      AND user_id = v_uid
      AND is_active = TRUE
      AND revoked_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sender device is not active';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LIMIT 100 LOOP
        v_msg_id := NULLIF(trim(COALESCE(v_item->>'message_id', '')), '')::uuid;
        v_rec_dev_id := NULLIF(trim(COALESCE(v_item->>'recipient_device_row_id', '')), '')::uuid;
        v_olm_type := COALESCE((v_item->>'olm_message_type')::smallint, -1);
        v_ct := COALESCE(v_item->>'ciphertext', '');

        IF v_msg_id IS NULL OR v_rec_dev_id IS NULL OR v_olm_type NOT IN (0, 1) OR char_length(v_ct) < 1 OR char_length(v_ct) > 16384 THEN
            CONTINUE;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.dm_messages m
            WHERE m.id = v_msg_id
              AND m.conversation_id = p_conversation_id
              AND m.encryption_version >= 1
              AND m.deleted_at IS NULL
        ) THEN
            CONTINUE;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.dm_devices d
            WHERE d.id = v_rec_dev_id
              AND d.user_id = v_uid
              AND d.is_active = TRUE
              AND d.revoked_at IS NULL
        ) THEN
            CONTINUE;
        END IF;

        INSERT INTO public.dm_message_envelopes (
            message_id, conversation_id, sender_id, sender_device_row_id, sender_curve25519_key,
            recipient_user_id, recipient_device_row_id, olm_message_type, ciphertext, revision
        ) VALUES (
            v_msg_id, p_conversation_id, v_uid, v_sender_dev.id, v_sender_dev.curve25519_key,
            v_uid, v_rec_dev_id, v_olm_type, v_ct, 0
        )
        ON CONFLICT (message_id, recipient_device_row_id) DO NOTHING;

        IF FOUND THEN
            v_inserted := v_inserted + 1;
        END IF;
    END LOOP;

    RETURN jsonb_build_object('inserted', v_inserted);
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. GRANTS (LEAST PRIVILEGE)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dm_user_sync_secrets TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dm_device_key_vault TO authenticated;

GRANT EXECUTE ON FUNCTION public.get_or_create_dm_sync_secret() TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_dm_device_vault(UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_account_recovery_bundle() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_envelopes_for_account(UUID, UUID, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_own_dm_envelopes(UUID, UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
