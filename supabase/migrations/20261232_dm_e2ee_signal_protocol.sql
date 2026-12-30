-- ============================================================================
-- ANIME UNIVERSE — Signal/Olm Double Ratchet E2EE for 1-to-1 Text DMs
-- Migration: 20261232_dm_e2ee_signal_protocol.sql
--
-- DESIGN:
--   - Uses vodozemac (Matrix's audited Rust Olm / Double Ratchet + X3DH-style
--     prekey exchange, Apache-2.0, audited by Least Authority).
--   - Reuses existing public.dm_conversations, public.dm_participant_state,
--     public.dm_messages, public.dm_reactions, public.user_presence,
--     public.notifications, public.privacy_settings, public.feed_chat_blocks.
--   - Adds ONLY 4 focused tables:
--       1. public.dm_devices            (per-device public identity + fallback key)
--       2. public.dm_prekeys            (one-time prekeys; consumed atomically)
--       3. public.dm_message_envelopes  (per-recipient-device Double Ratchet ciphertext)
--       4. public.dm_key_backups        (optional zero-knowledge encrypted backup)
--   - Never stores private keys, plaintext text messages, plaintext reply snippets,
--     or plaintext notification previews for encryption_version = 1 messages.
--   - Historical plaintext messages (encryption_version = 0) remain readable
--     and clearly distinguished in the UI.
--
-- Reversible via 20261232_dm_e2ee_signal_protocol_rollback.sql.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. public.dm_devices — Public cryptographic identity per user device
--    NO private keys are ever stored in Supabase.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL CHECK (char_length(trim(device_id)) BETWEEN 8 AND 128),
    device_label TEXT NOT NULL DEFAULT 'Web Browser' CHECK (char_length(device_label) <= 64),
    platform TEXT NOT NULL DEFAULT 'web'
        CHECK (platform IN ('web', 'android', 'windows', 'macos', 'linux', 'ios')),
    curve25519_key TEXT NOT NULL CHECK (char_length(curve25519_key) BETWEEN 32 AND 128),
    ed25519_key TEXT NOT NULL CHECK (char_length(ed25519_key) BETWEEN 32 AND 128),
    identity_signature TEXT NOT NULL CHECK (char_length(identity_signature) BETWEEN 64 AND 256),
    fallback_key_id TEXT DEFAULT NULL CHECK (fallback_key_id IS NULL OR char_length(fallback_key_id) <= 64),
    fallback_key_pub TEXT DEFAULT NULL CHECK (fallback_key_pub IS NULL OR char_length(fallback_key_pub) BETWEEN 32 AND 128),
    fallback_key_sig TEXT DEFAULT NULL CHECK (fallback_key_sig IS NULL OR char_length(fallback_key_sig) BETWEEN 64 AND 256),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ DEFAULT NULL,
    CONSTRAINT dm_devices_user_device_unique UNIQUE (user_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_devices_user_active
    ON public.dm_devices (user_id, is_active)
    WHERE is_active = TRUE;

-- ----------------------------------------------------------------------------
-- 2. public.dm_prekeys — Signed one-time prekeys (deleted atomically on claim)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_prekeys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    device_row_id UUID NOT NULL REFERENCES public.dm_devices(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    key_id TEXT NOT NULL CHECK (char_length(key_id) BETWEEN 1 AND 64),
    public_key TEXT NOT NULL CHECK (char_length(public_key) BETWEEN 32 AND 128),
    signature TEXT NOT NULL CHECK (char_length(signature) BETWEEN 64 AND 256),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT dm_prekeys_device_key_unique UNIQUE (device_row_id, key_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_prekeys_device_created
    ON public.dm_prekeys (device_row_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 3. ADDITIVE E2EE COLUMNS ON EXISTING public.dm_messages
--    encryption_version = 0 -> historical plaintext message
--    encryption_version = 1 -> vodozemac Olm/Double Ratchet E2EE (content = '')
-- ----------------------------------------------------------------------------
ALTER TABLE public.dm_messages
    ADD COLUMN IF NOT EXISTS encryption_version SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS protocol TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS sender_device_row_id UUID DEFAULT NULL
        REFERENCES public.dm_devices(id) ON DELETE SET NULL;

-- Drop & recreate empty-message check so encryption_version >= 1 may have empty `content`
ALTER TABLE public.dm_messages DROP CONSTRAINT IF EXISTS dm_message_not_empty;
ALTER TABLE public.dm_messages
    ADD CONSTRAINT dm_message_not_empty CHECK (
        deleted_at IS NOT NULL
        OR encryption_version >= 1
        OR char_length(trim(content)) >= 1
        OR media_path IS NOT NULL
        OR anime_id IS NOT NULL
    );

-- Never permit plaintext content to be stored on encrypted rows
ALTER TABLE public.dm_messages DROP CONSTRAINT IF EXISTS dm_message_e2ee_no_plaintext;
ALTER TABLE public.dm_messages
    ADD CONSTRAINT dm_message_e2ee_no_plaintext CHECK (
        encryption_version = 0
        OR deleted_at IS NOT NULL
        OR (
            content = ''
            AND (message_type IN ('text', 'emoji') OR media_path IS NOT NULL OR anime_id IS NOT NULL)
        )
    );

-- ----------------------------------------------------------------------------
-- 4. public.dm_message_envelopes — Per-recipient-device Double Ratchet payload
--    One encrypted envelope per target device (peer devices + sender's other
--    devices). Edit overwrites ciphertext in place with revision + 1 so zero
--    edited-message history lingers in PostgreSQL.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_message_envelopes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES public.dm_messages(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES public.dm_conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    sender_device_row_id UUID DEFAULT NULL REFERENCES public.dm_devices(id) ON DELETE SET NULL,
    sender_curve25519_key TEXT NOT NULL CHECK (char_length(sender_curve25519_key) BETWEEN 32 AND 128),
    recipient_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    recipient_device_row_id UUID NOT NULL REFERENCES public.dm_devices(id) ON DELETE CASCADE,
    olm_message_type SMALLINT NOT NULL CHECK (olm_message_type IN (0, 1)),
    ciphertext TEXT NOT NULL CHECK (char_length(ciphertext) BETWEEN 1 AND 16384),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT dm_envelopes_msg_recipient_device_unique UNIQUE (message_id, recipient_device_row_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_envelopes_recipient_conv
    ON public.dm_message_envelopes (recipient_user_id, recipient_device_row_id, conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dm_envelopes_message
    ON public.dm_message_envelopes (message_id);

-- ----------------------------------------------------------------------------
-- 5. public.dm_key_backups — Optional client-side encrypted recovery backup
--    Passphrase-derived key stays strictly in the user's browser/device.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_key_backups (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    kdf TEXT NOT NULL DEFAULT 'PBKDF2-SHA256' CHECK (kdf IN ('PBKDF2-SHA256')),
    iterations INTEGER NOT NULL DEFAULT 310000 CHECK (iterations BETWEEN 100000 AND 1000000),
    salt TEXT NOT NULL CHECK (char_length(salt) BETWEEN 16 AND 128),
    iv TEXT NOT NULL CHECK (char_length(iv) BETWEEN 12 AND 64),
    encrypted_blob TEXT NOT NULL CHECK (char_length(encrypted_blob) BETWEEN 16 AND 262144),
    version SMALLINT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 6. REALTIME PUBLICATION FOR ENCRYPTED ENVELOPES
-- ----------------------------------------------------------------------------
ALTER TABLE public.dm_message_envelopes REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_message_envelopes;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. STRICT ROW LEVEL SECURITY (ZERO WEAKENING OF EXISTING POLICIES)
-- ----------------------------------------------------------------------------
ALTER TABLE public.dm_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_prekeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_message_envelopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_key_backups ENABLE ROW LEVEL SECURITY;

-- dm_devices: owners read/manage own device rows; peers read ONLY via block-checked RPC
DROP POLICY IF EXISTS dm_devices_select_own ON public.dm_devices;
CREATE POLICY dm_devices_select_own ON public.dm_devices
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS dm_devices_insert_own ON public.dm_devices;
DROP POLICY IF EXISTS dm_devices_update_own ON public.dm_devices;

-- dm_prekeys: owners only directly; claiming peer prekey uses atomic RPC
DROP POLICY IF EXISTS dm_prekeys_select_own ON public.dm_prekeys;
CREATE POLICY dm_prekeys_select_own ON public.dm_prekeys
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

-- dm_message_envelopes: recipient only (writes go strictly through SECURITY DEFINER RPCs)
DROP POLICY IF EXISTS dm_envelopes_select_recipient ON public.dm_message_envelopes;
CREATE POLICY dm_envelopes_select_recipient ON public.dm_message_envelopes
    FOR SELECT TO authenticated
    USING (
        auth.uid() = recipient_user_id
        AND EXISTS (
            SELECT 1 FROM public.dm_conversations c
            WHERE c.id = dm_message_envelopes.conversation_id
              AND auth.uid() IN (c.user_a, c.user_b)
        )
    );

-- dm_key_backups: strictly owner only
DROP POLICY IF EXISTS dm_key_backups_own_all ON public.dm_key_backups;
CREATE POLICY dm_key_backups_own_all ON public.dm_key_backups
    FOR ALL TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 8. RPC: DEVICE REGISTRATION, LISTING & REVOCATION
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_dm_device(
    p_device_id TEXT,
    p_device_label TEXT,
    p_platform TEXT,
    p_curve25519_key TEXT,
    p_ed25519_key TEXT,
    p_identity_signature TEXT,
    p_fallback_key_id TEXT DEFAULT NULL,
    p_fallback_key_pub TEXT DEFAULT NULL,
    p_fallback_key_sig TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_did TEXT := trim(COALESCE(p_device_id, ''));
    v_label TEXT := left(trim(COALESCE(NULLIF(p_device_label, ''), 'Web Browser')), 64);
    v_plat TEXT := lower(trim(COALESCE(NULLIF(p_platform, ''), 'web')));
    v_existing public.dm_devices%ROWTYPE;
    v_row public.dm_devices%ROWTYPE;
    v_key_changed BOOLEAN := FALSE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF char_length(v_did) < 8 OR char_length(v_did) > 128 THEN
        RAISE EXCEPTION 'Invalid device ID';
    END IF;
    IF v_plat NOT IN ('web', 'android', 'windows', 'macos', 'linux', 'ios') THEN
        v_plat := 'web';
    END IF;

    SELECT * INTO v_existing
    FROM public.dm_devices
    WHERE user_id = v_uid AND device_id = v_did;

    -- Do NOT allow silently replacing an identity key on an existing device_id!
    -- A new identity key requires a new device_id (and explicit revocation of the old row).
    IF FOUND THEN
        IF v_existing.revoked_at IS NOT NULL OR v_existing.is_active = FALSE THEN
            RAISE EXCEPTION 'This device has been revoked. Register a new device identity.';
        END IF;
        IF v_existing.curve25519_key <> p_curve25519_key OR v_existing.ed25519_key <> p_ed25519_key THEN
            v_key_changed := TRUE;
            RAISE EXCEPTION 'Identity key mismatch for existing device. Generate a new device registration.';
        END IF;

        UPDATE public.dm_devices
        SET device_label = v_label,
            platform = v_plat,
            fallback_key_id = COALESCE(p_fallback_key_id, fallback_key_id),
            fallback_key_pub = COALESCE(p_fallback_key_pub, fallback_key_pub),
            fallback_key_sig = COALESCE(p_fallback_key_sig, fallback_key_sig),
            last_seen_at = NOW()
        WHERE id = v_existing.id
        RETURNING * INTO v_row;
    ELSE
        INSERT INTO public.dm_devices (
            user_id, device_id, device_label, platform,
            curve25519_key, ed25519_key, identity_signature,
            fallback_key_id, fallback_key_pub, fallback_key_sig
        ) VALUES (
            v_uid, v_did, v_label, v_plat,
            p_curve25519_key, p_ed25519_key, p_identity_signature,
            p_fallback_key_id, p_fallback_key_pub, p_fallback_key_sig
        )
        RETURNING * INTO v_row;
    END IF;

    RETURN jsonb_build_object(
        'device', jsonb_build_object(
            'id', v_row.id,
            'device_id', v_row.device_id,
            'device_label', v_row.device_label,
            'platform', v_row.platform,
            'curve25519_key', v_row.curve25519_key,
            'ed25519_key', v_row.ed25519_key,
            'identity_signature', v_row.identity_signature,
            'is_active', v_row.is_active,
            'created_at', v_row.created_at,
            'last_seen_at', v_row.last_seen_at
        ),
        'prekey_count', (SELECT COUNT(*)::int FROM public.dm_prekeys WHERE device_row_id = v_row.id),
        'key_changed', v_key_changed
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.upload_dm_prekeys(
    p_device_row_id UUID,
    p_prekeys JSONB,
    p_fallback_key_id TEXT DEFAULT NULL,
    p_fallback_key_pub TEXT DEFAULT NULL,
    p_fallback_key_sig TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_dev public.dm_devices%ROWTYPE;
    v_item JSONB;
    v_inserted INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

    SELECT * INTO v_dev
    FROM public.dm_devices
    WHERE id = p_device_row_id AND user_id = v_uid AND is_active = TRUE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active device not found for this account';
    END IF;

    IF p_fallback_key_pub IS NOT NULL AND p_fallback_key_sig IS NOT NULL THEN
        UPDATE public.dm_devices
        SET fallback_key_id = COALESCE(p_fallback_key_id, fallback_key_id),
            fallback_key_pub = p_fallback_key_pub,
            fallback_key_sig = p_fallback_key_sig,
            last_seen_at = NOW()
        WHERE id = v_dev.id;
    END IF;

    IF p_prekeys IS NOT NULL AND jsonb_typeof(p_prekeys) = 'array' THEN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_prekeys) LOOP
            IF (SELECT COUNT(*) FROM public.dm_prekeys WHERE device_row_id = v_dev.id) >= 100 THEN
                EXIT;
            END IF;
            INSERT INTO public.dm_prekeys (device_row_id, user_id, key_id, public_key, signature)
            VALUES (
                v_dev.id,
                v_uid,
                left(trim(COALESCE(v_item->>'key_id', '')), 64),
                trim(COALESCE(v_item->>'public_key', '')),
                trim(COALESCE(v_item->>'signature', ''))
            )
            ON CONFLICT (device_row_id, key_id) DO NOTHING;
            IF FOUND THEN v_inserted := v_inserted + 1; END IF;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'inserted', v_inserted,
        'prekey_count', (SELECT COUNT(*)::int FROM public.dm_prekeys WHERE device_row_id = v_dev.id)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_dm_devices()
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
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', d.id,
            'device_id', d.device_id,
            'device_label', d.device_label,
            'platform', d.platform,
            'curve25519_key', d.curve25519_key,
            'ed25519_key', d.ed25519_key,
            'identity_signature', d.identity_signature,
            'is_active', d.is_active,
            'created_at', d.created_at,
            'last_seen_at', d.last_seen_at,
            'revoked_at', d.revoked_at,
            'prekey_count', (SELECT COUNT(*)::int FROM public.dm_prekeys pk WHERE pk.device_row_id = d.id)
        ) ORDER BY d.is_active DESC, d.last_seen_at DESC
    ), '[]'::jsonb)
    INTO v_rows
    FROM public.dm_devices d
    WHERE d.user_id = v_uid;

    RETURN jsonb_build_object('devices', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_dm_device(
    p_device_row_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_row public.dm_devices%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

    UPDATE public.dm_devices
    SET is_active = FALSE,
        revoked_at = NOW(),
        fallback_key_id = NULL,
        fallback_key_pub = NULL,
        fallback_key_sig = NULL
    WHERE id = p_device_row_id AND user_id = v_uid
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Device not found';
    END IF;

    -- Remove unused prekeys immediately so no new sessions can target the revoked device
    DELETE FROM public.dm_prekeys WHERE device_row_id = v_row.id;

    RETURN jsonb_build_object('ok', TRUE, 'revoked_device_row_id', v_row.id, 'revoked_at', v_row.revoked_at);
END;
$$;

-- Return active public device identities for a non-blocked user (NO private keys)
CREATE OR REPLACE FUNCTION public.get_dm_peer_devices(
    p_target_user_id UUID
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
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF p_target_user_id IS NULL THEN RAISE EXCEPTION 'Target user required'; END IF;
    IF p_target_user_id <> v_uid AND public._dm_is_blocked(v_uid, p_target_user_id) THEN
        RAISE EXCEPTION 'Cannot fetch keys for a blocked user';
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', d.id,
            'device_id', d.device_id,
            'device_label', d.device_label,
            'platform', d.platform,
            'curve25519_key', d.curve25519_key,
            'ed25519_key', d.ed25519_key,
            'identity_signature', d.identity_signature,
            'last_seen_at', d.last_seen_at,
            'has_fallback', (d.fallback_key_pub IS NOT NULL)
        ) ORDER BY d.created_at ASC
    ), '[]'::jsonb)
    INTO v_rows
    FROM public.dm_devices d
    WHERE d.user_id = p_target_user_id
      AND d.is_active = TRUE
      AND d.revoked_at IS NULL;

    RETURN jsonb_build_object('user_id', p_target_user_id, 'devices', v_rows);
END;
$$;

-- Atomically claim & remove ONE one-time prekey for session establishment
-- (falls back to the device's signed fallback key if OTKs are exhausted).
CREATE OR REPLACE FUNCTION public.claim_dm_prekey_bundle(
    p_target_user_id UUID,
    p_target_device_row_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_dev public.dm_devices%ROWTYPE;
    v_otk public.dm_prekeys%ROWTYPE;
    v_otk_json JSONB := NULL;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF p_target_user_id <> v_uid AND public._dm_is_blocked(v_uid, p_target_user_id) THEN
        RAISE EXCEPTION 'Cannot establish session with a blocked user';
    END IF;

    SELECT * INTO v_dev
    FROM public.dm_devices
    WHERE id = p_target_device_row_id
      AND user_id = p_target_user_id
      AND is_active = TRUE
      AND revoked_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Recipient device is unavailable or revoked';
    END IF;

    -- Atomically claim & delete oldest one-time prekey so it is never reused
    DELETE FROM public.dm_prekeys
    WHERE id = (
        SELECT id FROM public.dm_prekeys
        WHERE device_row_id = v_dev.id
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
    )
    RETURNING * INTO v_otk;

    IF FOUND THEN
        v_otk_json := jsonb_build_object(
            'key_id', v_otk.key_id,
            'public_key', v_otk.public_key,
            'signature', v_otk.signature,
            'is_fallback', FALSE
        );
    ELSIF v_dev.fallback_key_pub IS NOT NULL AND v_dev.fallback_key_sig IS NOT NULL THEN
        v_otk_json := jsonb_build_object(
            'key_id', COALESCE(v_dev.fallback_key_id, 'fallback'),
            'public_key', v_dev.fallback_key_pub,
            'signature', v_dev.fallback_key_sig,
            'is_fallback', TRUE
        );
    ELSE
        RAISE EXCEPTION 'Recipient device has no available prekeys';
    END IF;

    RETURN jsonb_build_object(
        'device_row_id', v_dev.id,
        'device_id', v_dev.device_id,
        'user_id', v_dev.user_id,
        'curve25519_key', v_dev.curve25519_key,
        'ed25519_key', v_dev.ed25519_key,
        'identity_signature', v_dev.identity_signature,
        'one_time_key', v_otk_json
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: SEND / EDIT E2EE MESSAGE (ZERO PLAINTEXT, ZERO NOTIFICATION LEAK)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_dm_message_e2ee(
    p_conversation_id UUID,
    p_sender_device_row_id UUID,
    p_envelopes JSONB,
    p_reply_to_id UUID DEFAULT NULL,
    p_client_nonce TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_conv public.dm_conversations%ROWTYPE;
    v_sender_dev public.dm_devices%ROWTYPE;
    v_peer_id UUID;
    v_nonce TEXT := NULLIF(trim(COALESCE(p_client_nonce, '')), '');
    v_msg public.dm_messages%ROWTYPE;
    v_env JSONB;
    v_rec_dev_id UUID;
    v_rec_user_id UUID;
    v_olm_type SMALLINT;
    v_ct TEXT;
    v_inserted_envs INTEGER := 0;
    v_peer_muted BOOLEAN := FALSE;
    v_peer_notif_on BOOLEAN := TRUE;
    v_pending_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF p_envelopes IS NULL OR jsonb_typeof(p_envelopes) <> 'array' OR jsonb_array_length(p_envelopes) = 0 THEN
        RAISE EXCEPTION 'Encrypted envelopes are required';
    END IF;
    IF jsonb_array_length(p_envelopes) > 40 THEN
        RAISE EXCEPTION 'Too many target device envelopes';
    END IF;

    SELECT * INTO v_conv
    FROM public.dm_conversations
    WHERE id = p_conversation_id AND v_uid IN (user_a, user_b);
    IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;

    v_peer_id := CASE WHEN v_conv.user_a = v_uid THEN v_conv.user_b ELSE v_conv.user_a END;
    IF public._dm_is_blocked(v_uid, v_peer_id) THEN
        RAISE EXCEPTION 'Cannot send messages to this user';
    END IF;

    SELECT * INTO v_sender_dev
    FROM public.dm_devices
    WHERE id = p_sender_device_row_id
      AND user_id = v_uid
      AND is_active = TRUE
      AND revoked_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sender device is not active or has been revoked';
    END IF;

    -- Idempotency check via client_nonce
    IF v_nonce IS NOT NULL THEN
        SELECT * INTO v_msg
        FROM public.dm_messages
        WHERE sender_id = v_uid AND client_nonce = v_nonce
        LIMIT 1;
        IF FOUND THEN
            RETURN jsonb_build_object(
                'message', jsonb_build_object(
                    'id', v_msg.id,
                    'conversation_id', v_msg.conversation_id,
                    'sender_id', v_msg.sender_id,
                    'sender_device_row_id', v_msg.sender_device_row_id,
                    'message_type', v_msg.message_type,
                    'content', '',
                    'encryption_version', v_msg.encryption_version,
                    'protocol', v_msg.protocol,
                    'reply_to_id', v_msg.reply_to_id,
                    'created_at', v_msg.created_at,
                    'reactions', '[]'::jsonb
                ),
                'deduplicated', TRUE
            );
        END IF;
    END IF;

    -- Request enforcement
    IF v_conv.status = 'pending' THEN
        IF v_conv.requested_by <> v_uid THEN
            RAISE EXCEPTION 'Accept the message request before replying';
        END IF;
        SELECT COUNT(*)::int INTO v_pending_count
        FROM public.dm_messages
        WHERE conversation_id = v_conv.id AND sender_id = v_uid AND deleted_at IS NULL;
        IF v_pending_count >= 2 THEN
            RAISE EXCEPTION 'Wait for the recipient to accept your message request before sending more';
        END IF;
    END IF;

    -- Validate reply target belongs to same conversation (NO plaintext snippet copied)
    IF p_reply_to_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.dm_messages rm
            WHERE rm.id = p_reply_to_id AND rm.conversation_id = v_conv.id
        ) THEN
            RAISE EXCEPTION 'Reply target not found in this conversation';
        END IF;
    END IF;

    -- Store ONLY metadata + empty content in dm_messages (NEVER plaintext)
    INSERT INTO public.dm_messages (
        conversation_id, sender_id, message_type, content, reply_to_id,
        client_nonce, encryption_version, protocol, sender_device_row_id
    ) VALUES (
        v_conv.id, v_uid, 'text', '', p_reply_to_id,
        v_nonce, 1, 'olm-v1', v_sender_dev.id
    )
    RETURNING * INTO v_msg;

    -- Store each device's Double Ratchet ciphertext envelope
    FOR v_env IN SELECT * FROM jsonb_array_elements(p_envelopes) LOOP
        v_rec_dev_id := NULLIF(trim(COALESCE(v_env->>'recipient_device_row_id', '')), '')::uuid;
        v_olm_type := COALESCE((v_env->>'olm_message_type')::smallint, -1);
        v_ct := COALESCE(v_env->>'ciphertext', '');

        IF v_rec_dev_id IS NULL OR v_olm_type NOT IN (0, 1) OR char_length(v_ct) < 1 OR char_length(v_ct) > 16384 THEN
            RAISE EXCEPTION 'Invalid encrypted envelope payload';
        END IF;

        -- Resolve recipient user strictly from active dm_devices (must be conv participant)
        SELECT user_id INTO v_rec_user_id
        FROM public.dm_devices
        WHERE id = v_rec_dev_id
          AND is_active = TRUE
          AND revoked_at IS NULL
          AND user_id IN (v_conv.user_a, v_conv.user_b);

        IF v_rec_user_id IS NULL THEN
            CONTINUE;
        END IF;

        INSERT INTO public.dm_message_envelopes (
            message_id, conversation_id, sender_id, sender_device_row_id, sender_curve25519_key,
            recipient_user_id, recipient_device_row_id, olm_message_type, ciphertext, revision
        ) VALUES (
            v_msg.id, v_conv.id, v_uid, v_sender_dev.id, v_sender_dev.curve25519_key,
            v_rec_user_id, v_rec_dev_id, v_olm_type, v_ct, 0
        )
        ON CONFLICT (message_id, recipient_device_row_id) DO NOTHING;
        IF FOUND THEN v_inserted_envs := v_inserted_envs + 1; END IF;
    END LOOP;

    IF v_inserted_envs = 0 THEN
        RAISE EXCEPTION 'No valid active recipient devices could receive this encrypted message';
    END IF;

    UPDATE public.dm_devices SET last_seen_at = NOW() WHERE id = v_sender_dev.id;

    UPDATE public.dm_conversations
    SET last_message_id = v_msg.id,
        last_message_at = v_msg.created_at
    WHERE id = v_conv.id;

    UPDATE public.dm_participant_state
    SET deleted_from_inbox_at = NULL
    WHERE conversation_id = v_conv.id AND deleted_from_inbox_at IS NOT NULL;

    UPDATE public.dm_participant_state
    SET last_read_message_id = v_msg.id,
        last_read_at = v_msg.created_at,
        manual_unread = FALSE
    WHERE conversation_id = v_conv.id AND user_id = v_uid;

    -- PRIVACY: Zero plaintext preview in notifications or FCM push payloads!
    SELECT COALESCE(muted_until > NOW(), FALSE) INTO v_peer_muted
    FROM public.dm_participant_state
    WHERE conversation_id = v_conv.id AND user_id = v_peer_id;

    SELECT COALESCE(master_enabled, TRUE) AND COALESCE(notifications_enabled, TRUE) AND COALESCE(messages_enabled, TRUE)
    INTO v_peer_notif_on
    FROM public.user_notification_settings
    WHERE user_id = v_peer_id;

    IF NOT COALESCE(v_peer_muted, FALSE) AND COALESCE(v_peer_notif_on, TRUE) THEN
        INSERT INTO public.notifications (
            user_id, sender_user_id, title, message, type, is_read, metadata, dedupe_key
        ) VALUES (
            v_peer_id,
            v_uid,
            CASE WHEN v_conv.status = 'pending' THEN 'Encrypted message request' ELSE 'New encrypted message' END,
            'Open Anime Universe to read.',
            'message',
            FALSE,
            jsonb_build_object(
                'kind', CASE WHEN v_conv.status = 'pending' THEN 'dm_request' ELSE 'dm_message' END,
                'conversation_id', v_conv.id,
                'message_id', v_msg.id,
                'encrypted', TRUE
            ),
            'dm_conv_' || v_conv.id::text
        )
        ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL
        DO UPDATE SET
            sender_user_id = EXCLUDED.sender_user_id,
            title = EXCLUDED.title,
            message = EXCLUDED.message,
            is_read = FALSE,
            read_at = NULL,
            metadata = EXCLUDED.metadata,
            created_at = NOW();
    END IF;

    RETURN jsonb_build_object(
        'message', jsonb_build_object(
            'id', v_msg.id,
            'conversation_id', v_msg.conversation_id,
            'sender_id', v_msg.sender_id,
            'sender_device_row_id', v_msg.sender_device_row_id,
            'message_type', v_msg.message_type,
            'content', '',
            'encryption_version', v_msg.encryption_version,
            'protocol', v_msg.protocol,
            'reply_to_id', v_msg.reply_to_id,
            'created_at', v_msg.created_at,
            'reactions', '[]'::jsonb
        ),
        'envelopes_stored', v_inserted_envs,
        'deduplicated', FALSE
    );
END;
$$;

-- Edit an E2EE message by overwriting recipient device envelopes with freshly
-- ratcheted ciphertext (zero plaintext, zero edit-history accumulation!).
CREATE OR REPLACE FUNCTION public.edit_dm_message_e2ee(
    p_message_id UUID,
    p_sender_device_row_id UUID,
    p_envelopes JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_msg public.dm_messages%ROWTYPE;
    v_conv public.dm_conversations%ROWTYPE;
    v_sender_dev public.dm_devices%ROWTYPE;
    v_env JSONB;
    v_rec_dev_id UUID;
    v_rec_user_id UUID;
    v_olm_type SMALLINT;
    v_ct TEXT;
    v_updated INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF p_envelopes IS NULL OR jsonb_typeof(p_envelopes) <> 'array' OR jsonb_array_length(p_envelopes) = 0 THEN
        RAISE EXCEPTION 'Encrypted envelopes are required';
    END IF;

    SELECT * INTO v_msg
    FROM public.dm_messages
    WHERE id = p_message_id
      AND sender_id = v_uid
      AND deleted_at IS NULL
      AND encryption_version >= 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Encrypted message not found or you do not have permission to edit it';
    END IF;

    SELECT * INTO v_conv FROM public.dm_conversations WHERE id = v_msg.conversation_id;
    SELECT * INTO v_sender_dev
    FROM public.dm_devices
    WHERE id = p_sender_device_row_id AND user_id = v_uid AND is_active = TRUE AND revoked_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sender device is not active';
    END IF;

    FOR v_env IN SELECT * FROM jsonb_array_elements(p_envelopes) LOOP
        v_rec_dev_id := NULLIF(trim(COALESCE(v_env->>'recipient_device_row_id', '')), '')::uuid;
        v_olm_type := COALESCE((v_env->>'olm_message_type')::smallint, -1);
        v_ct := COALESCE(v_env->>'ciphertext', '');

        IF v_rec_dev_id IS NULL OR v_olm_type NOT IN (0, 1) OR char_length(v_ct) < 1 OR char_length(v_ct) > 16384 THEN
            RAISE EXCEPTION 'Invalid encrypted envelope payload';
        END IF;

        SELECT user_id INTO v_rec_user_id
        FROM public.dm_devices
        WHERE id = v_rec_dev_id
          AND is_active = TRUE
          AND revoked_at IS NULL
          AND user_id IN (v_conv.user_a, v_conv.user_b);

        IF v_rec_user_id IS NULL THEN CONTINUE; END IF;

        INSERT INTO public.dm_message_envelopes (
            message_id, conversation_id, sender_id, sender_device_row_id, sender_curve25519_key,
            recipient_user_id, recipient_device_row_id, olm_message_type, ciphertext, revision, updated_at
        ) VALUES (
            v_msg.id, v_conv.id, v_uid, v_sender_dev.id, v_sender_dev.curve25519_key,
            v_rec_user_id, v_rec_dev_id, v_olm_type, v_ct, 1, NOW()
        )
        ON CONFLICT (message_id, recipient_device_row_id) DO UPDATE SET
            sender_device_row_id = EXCLUDED.sender_device_row_id,
            sender_curve25519_key = EXCLUDED.sender_curve25519_key,
            olm_message_type = EXCLUDED.olm_message_type,
            ciphertext = EXCLUDED.ciphertext,
            revision = public.dm_message_envelopes.revision + 1,
            updated_at = NOW();
        v_updated := v_updated + 1;
    END LOOP;

    IF v_updated = 0 THEN
        RAISE EXCEPTION 'No active devices updated';
    END IF;

    UPDATE public.dm_messages
    SET edited_at = NOW(),
        content = ''
    WHERE id = v_msg.id
    RETURNING * INTO v_msg;

    RETURN jsonb_build_object('id', v_msg.id, 'edited_at', v_msg.edited_at, 'updated_envelopes', v_updated);
END;
$$;

-- Delete envelopes immediately when a message is unsent (wrap existing delete_dm_message)
CREATE OR REPLACE FUNCTION public.delete_dm_message(
    p_message_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_msg public.dm_messages%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

    UPDATE public.dm_messages
    SET content = '',
        media_path = NULL,
        anime_id = NULL,
        pinned_at = NULL,
        deleted_at = NOW()
    WHERE id = p_message_id
      AND sender_id = v_uid
      AND deleted_at IS NULL
    RETURNING * INTO v_msg;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Message not found or you do not have permission to delete it';
    END IF;

    DELETE FROM public.dm_reactions WHERE message_id = v_msg.id;
    DELETE FROM public.dm_message_envelopes WHERE message_id = v_msg.id;

    RETURN jsonb_build_object('id', v_msg.id, 'deleted_at', v_msg.deleted_at);
END;
$$;

-- Fetch encrypted envelopes for caller's active device (supports offline catch-up!)
CREATE OR REPLACE FUNCTION public.get_dm_envelopes(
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
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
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
            'id', e.id,
            'message_id', e.message_id,
            'sender_id', e.sender_id,
            'sender_device_row_id', e.sender_device_row_id,
            'sender_curve25519_key', e.sender_curve25519_key,
            'recipient_device_row_id', e.recipient_device_row_id,
            'olm_message_type', e.olm_message_type,
            'ciphertext', e.ciphertext,
            'revision', e.revision,
            'updated_at', e.updated_at
        )
    ), '[]'::jsonb)
    INTO v_rows
    FROM public.dm_message_envelopes e
    WHERE e.conversation_id = p_conversation_id
      AND e.recipient_user_id = v_uid
      AND e.recipient_device_row_id = p_device_row_id
      AND e.message_id = ANY(p_message_ids);

    RETURN jsonb_build_object('envelopes', v_rows);
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. UPDATE get_dm_inbox & get_dm_messages TO INCLUDE encryption_version
--     (NEVER expose plaintext or run server search on E2EE rows)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_dm_inbox(
    p_include_archived BOOLEAN DEFAULT FALSE,
    p_search TEXT DEFAULT '',
    p_limit INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_q TEXT := trim(COALESCE(p_search, ''));
    v_lim INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
    v_convs JSONB := '[]'::jsonb;
    v_requests JSONB := '[]'::jsonb;
    v_total_unread INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY is_pinned DESC, sort_at DESC NULLS LAST), '[]'::jsonb),
           COALESCE(SUM(unread_count), 0)::int
    INTO v_convs, v_total_unread
    FROM (
        SELECT
            (ps.pinned_at IS NOT NULL) AS is_pinned,
            COALESCE(c.last_message_at, c.created_at) AS sort_at,
            CASE
                WHEN ps.muted_until IS NOT NULL AND ps.muted_until > NOW() THEN 0
                ELSE GREATEST(
                    (SELECT COUNT(*)::int FROM public.dm_messages m
                     WHERE m.conversation_id = c.id
                       AND m.sender_id <> v_uid
                       AND m.deleted_at IS NULL
                       AND (ps.cleared_before_at IS NULL OR m.created_at > ps.cleared_before_at)
                       AND (ps.last_read_at IS NULL OR m.created_at > ps.last_read_at)),
                    CASE WHEN ps.manual_unread THEN 1 ELSE 0 END
                )
            END AS unread_count,
            jsonb_build_object(
                'id', c.id,
                'status', c.status,
                'requested_by', c.requested_by,
                'peer', jsonb_build_object(
                    'id', p.id,
                    'username', p.username,
                    'avatar_key', p.avatar_key,
                    'avatar_url', p.avatar_url,
                    'avatar_frame', p.avatar_frame,
                    'comment_decoration_id', p.comment_decoration_id,
                    'role', p.role,
                    'presence', public._dm_peer_presence(v_uid, p.id),
                    'is_blocked_by_me', EXISTS (
                        SELECT 1 FROM public.feed_chat_blocks b
                        WHERE b.blocker_id = v_uid AND b.blocked_user_id = p.id
                    )
                ),
                'last_message', CASE WHEN lm.id IS NULL OR (ps.cleared_before_at IS NOT NULL AND lm.created_at <= ps.cleared_before_at) THEN NULL ELSE jsonb_build_object(
                    'id', lm.id,
                    'sender_id', lm.sender_id,
                    'message_type', lm.message_type,
                    'encryption_version', lm.encryption_version,
                    'content', CASE WHEN lm.deleted_at IS NOT NULL OR lm.encryption_version >= 1 THEN '' ELSE left(lm.content, 120) END,
                    'deleted', lm.deleted_at IS NOT NULL,
                    'created_at', lm.created_at
                ) END,
                'last_message_at', COALESCE(c.last_message_at, c.created_at),
                'unread_count', (
                    SELECT COUNT(*)::int FROM public.dm_messages m
                    WHERE m.conversation_id = c.id
                      AND m.sender_id <> v_uid
                      AND m.deleted_at IS NULL
                      AND (ps.cleared_before_at IS NULL OR m.created_at > ps.cleared_before_at)
                      AND (ps.last_read_at IS NULL OR m.created_at > ps.last_read_at)
                ),
                'manual_unread', ps.manual_unread,
                'pinned_at', ps.pinned_at,
                'archived_at', ps.archived_at,
                'muted_until', ps.muted_until,
                'last_read_message_id', ps.last_read_message_id
            ) AS item
        FROM public.dm_conversations c
        JOIN public.dm_participant_state ps
            ON ps.conversation_id = c.id AND ps.user_id = v_uid
        JOIN public.profiles p
            ON p.id = CASE WHEN c.user_a = v_uid THEN c.user_b ELSE c.user_a END
        LEFT JOIN public.dm_messages lm
            ON lm.id = c.last_message_id
        WHERE v_uid IN (c.user_a, c.user_b)
          AND c.status = 'active'
          AND ps.deleted_from_inbox_at IS NULL
          AND (p_include_archived OR ps.archived_at IS NULL)
          AND (
              v_q = ''
              OR p.username ILIKE '%' || v_q || '%'
              OR (COALESCE(lm.encryption_version, 0) = 0 AND COALESCE(lm.content, '') ILIKE '%' || v_q || '%')
          )
        ORDER BY (ps.pinned_at IS NOT NULL) DESC, COALESCE(c.last_message_at, c.created_at) DESC NULLS LAST
        LIMIT v_lim
    ) sub;

    SELECT COALESCE(jsonb_agg(req_item ORDER BY sort_at DESC), '[]'::jsonb)
    INTO v_requests
    FROM (
        SELECT
            COALESCE(c.last_message_at, c.created_at) AS sort_at,
            jsonb_build_object(
                'id', c.id,
                'status', c.status,
                'requested_by', c.requested_by,
                'created_at', COALESCE(c.last_message_at, c.created_at),
                'peer', jsonb_build_object(
                    'id', p.id,
                    'username', p.username,
                    'avatar_key', p.avatar_key,
                    'avatar_url', p.avatar_url,
                    'avatar_frame', p.avatar_frame,
                    'comment_decoration_id', p.comment_decoration_id,
                    'role', p.role
                ),
                'preview', CASE
                    WHEN lm.id IS NULL THEN 'Wants to send you a message.'
                    WHEN lm.encryption_version >= 1 THEN 'Encrypted message request'
                    ELSE left(lm.content, 120)
                END,
                'encryption_version', COALESCE(lm.encryption_version, 0),
                'message_type', COALESCE(lm.message_type, 'text')
            ) AS req_item
        FROM public.dm_conversations c
        JOIN public.dm_participant_state ps
            ON ps.conversation_id = c.id AND ps.user_id = v_uid
        JOIN public.profiles p
            ON p.id = c.requested_by
        LEFT JOIN public.dm_messages lm
            ON lm.id = c.last_message_id
        WHERE v_uid IN (c.user_a, c.user_b)
          AND c.status = 'pending'
          AND c.requested_by <> v_uid
          AND ps.deleted_from_inbox_at IS NULL
          AND (c.request_expires_at IS NULL OR c.request_expires_at > NOW())
          AND NOT public._dm_is_blocked(v_uid, c.requested_by)
        ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
        LIMIT 30
    ) req_sub;

    RETURN jsonb_build_object(
        'conversations', v_convs,
        'requests', v_requests,
        'total_unread', v_total_unread
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_dm_messages(
    p_conversation_id UUID,
    p_limit INTEGER DEFAULT 40,
    p_before_created_at TIMESTAMPTZ DEFAULT NULL,
    p_before_id UUID DEFAULT NULL,
    p_search TEXT DEFAULT '',
    p_media_filter TEXT DEFAULT NULL,
    p_from_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_conv public.dm_conversations%ROWTYPE;
    v_peer_id UUID;
    v_my_state public.dm_participant_state%ROWTYPE;
    v_peer_last_read_id UUID := NULL;
    v_peer_last_read_at TIMESTAMPTZ := NULL;
    v_show_peer_rr BOOLEAN := TRUE;
    v_show_my_rr BOOLEAN := TRUE;
    v_lim INTEGER := LEAST(GREATEST(COALESCE(p_limit, 40), 1), 60);
    v_q TEXT := trim(COALESCE(p_search, ''));
    v_mf TEXT := lower(trim(COALESCE(p_media_filter, '')));
    v_msgs JSONB;
    v_has_more BOOLEAN := FALSE;
    v_raw_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

    SELECT * INTO v_conv
    FROM public.dm_conversations
    WHERE id = p_conversation_id AND v_uid IN (user_a, user_b);
    IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;

    v_peer_id := CASE WHEN v_conv.user_a = v_uid THEN v_conv.user_b ELSE v_conv.user_a END;

    SELECT * INTO v_my_state
    FROM public.dm_participant_state
    WHERE conversation_id = v_conv.id AND user_id = v_uid;

    SELECT COALESCE(show_read_receipts, TRUE) INTO v_show_my_rr FROM public.privacy_settings WHERE user_id = v_uid;
    SELECT COALESCE(show_read_receipts, TRUE) INTO v_show_peer_rr FROM public.privacy_settings WHERE user_id = v_peer_id;

    IF COALESCE(v_show_my_rr, TRUE) AND COALESCE(v_show_peer_rr, TRUE) THEN
        SELECT last_read_message_id, last_read_at
        INTO v_peer_last_read_id, v_peer_last_read_at
        FROM public.dm_participant_state
        WHERE conversation_id = v_conv.id AND user_id = v_peer_id;
    END IF;

    WITH fetched AS (
        SELECT m.*
        FROM public.dm_messages m
        WHERE m.conversation_id = v_conv.id
          AND (v_my_state.cleared_before_at IS NULL OR m.created_at > v_my_state.cleared_before_at)
          AND (
              p_before_created_at IS NULL
              OR (m.created_at, m.id) < (p_before_created_at, COALESCE(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
          )
          AND (p_from_user_id IS NULL OR m.sender_id = p_from_user_id)
          AND (
              v_mf = ''
              OR (v_mf = 'image' AND m.message_type = 'image' AND m.deleted_at IS NULL)
              OR (v_mf = 'gif' AND m.message_type = 'gif' AND m.deleted_at IS NULL)
              OR (v_mf = 'anime' AND m.message_type = 'anime' AND m.deleted_at IS NULL)
              OR (v_mf = 'link' AND m.deleted_at IS NULL AND m.encryption_version = 0 AND m.content ~* 'https?://')
              OR (v_mf = 'pinned' AND m.pinned_at IS NOT NULL AND m.deleted_at IS NULL)
          )
          AND (
              v_q = ''
              OR (
                  m.deleted_at IS NULL
                  AND m.encryption_version = 0
                  AND (
                      m.content ILIKE '%' || v_q || '%'
                      OR to_tsvector('simple', COALESCE(m.content, '')) @@ plainto_tsquery('simple', v_q)
                  )
              )
          )
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT v_lim + 1
    ),
    limited AS (SELECT * FROM fetched ORDER BY created_at DESC, id DESC LIMIT v_lim),
    ordered AS (SELECT * FROM limited ORDER BY created_at ASC, id ASC)
    SELECT
        (SELECT COUNT(*) FROM fetched)::int,
        COALESCE(jsonb_agg(
            jsonb_build_object(
                'id', m.id,
                'conversation_id', m.conversation_id,
                'sender_id', m.sender_id,
                'sender_device_row_id', m.sender_device_row_id,
                'message_type', m.message_type,
                'encryption_version', m.encryption_version,
                'protocol', m.protocol,
                'content', CASE WHEN m.deleted_at IS NOT NULL OR m.encryption_version >= 1 THEN '' ELSE m.content END,
                'media_path', CASE WHEN m.deleted_at IS NOT NULL THEN NULL ELSE m.media_path END,
                'anime_id', CASE WHEN m.deleted_at IS NOT NULL THEN NULL ELSE m.anime_id END,
                'anime', CASE WHEN m.deleted_at IS NULL AND a.anilist_id IS NOT NULL THEN jsonb_build_object(
                    'id', a.anilist_id,
                    'title', COALESCE(a.title_english, a.title_romaji),
                    'cover_image', a.cover_image,
                    'format', a.format,
                    'episodes', a.episodes,
                    'score', a.average_score
                ) ELSE NULL END,
                'reply_to_id', m.reply_to_id,
                'reply_to', CASE WHEN rm.id IS NOT NULL THEN jsonb_build_object(
                    'id', rm.id,
                    'sender_id', rm.sender_id,
                    'message_type', rm.message_type,
                    'encryption_version', rm.encryption_version,
                    'content', CASE WHEN rm.deleted_at IS NOT NULL OR rm.encryption_version >= 1 THEN '' ELSE left(rm.content, 90) END,
                    'deleted', rm.deleted_at IS NOT NULL
                ) ELSE NULL END,
                'pinned_at', m.pinned_at,
                'edited_at', m.edited_at,
                'deleted_at', m.deleted_at,
                'created_at', m.created_at,
                'reactions', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'emoji', rg.emoji,
                            'count', rg.cnt,
                            'reacted', rg.mine,
                            'users', rg.user_ids
                        ) ORDER BY rg.cnt DESC, rg.emoji ASC
                    )
                    FROM (
                        SELECT r.emoji, COUNT(*)::int AS cnt, BOOL_OR(r.user_id = v_uid) AS mine, jsonb_agg(r.user_id) AS user_ids
                        FROM public.dm_reactions r
                        WHERE r.message_id = m.id
                        GROUP BY r.emoji
                    ) rg
                ), '[]'::jsonb)
            )
            ORDER BY m.created_at ASC, m.id ASC
        ), '[]'::jsonb)
    INTO v_raw_count, v_msgs
    FROM ordered m
    LEFT JOIN public.dm_messages rm ON rm.id = m.reply_to_id
    LEFT JOIN public.anime a ON a.anilist_id = m.anime_id;

    v_has_more := v_raw_count > v_lim;

    RETURN jsonb_build_object(
        'messages', v_msgs,
        'has_more', v_has_more,
        'my_last_read_message_id', v_my_state.last_read_message_id,
        'my_last_read_at', v_my_state.last_read_at,
        'peer_last_read_message_id', v_peer_last_read_id,
        'peer_last_read_at', v_peer_last_read_at,
        'peer_presence', public._dm_peer_presence(v_uid, v_peer_id),
        'conversation_status', v_conv.status,
        'requested_by', v_conv.requested_by
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. RPC: ZERO-KNOWLEDGE ENCRYPTED KEY BACKUP (CLIENT-SIDE ENCRYPTED ONLY)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_dm_key_backup(
    p_kdf TEXT,
    p_iterations INTEGER,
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
    v_row public.dm_key_backups%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    INSERT INTO public.dm_key_backups (user_id, kdf, iterations, salt, iv, encrypted_blob, version, updated_at)
    VALUES (v_uid, COALESCE(NULLIF(p_kdf, ''), 'PBKDF2-SHA256'), p_iterations, p_salt, p_iv, p_encrypted_blob, 1, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
        kdf = EXCLUDED.kdf,
        iterations = EXCLUDED.iterations,
        salt = EXCLUDED.salt,
        iv = EXCLUDED.iv,
        encrypted_blob = EXCLUDED.encrypted_blob,
        version = public.dm_key_backups.version + 1,
        updated_at = NOW()
    RETURNING * INTO v_row;

    RETURN jsonb_build_object('ok', TRUE, 'version', v_row.version, 'updated_at', v_row.updated_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_dm_key_backup()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_row public.dm_key_backups%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    SELECT * INTO v_row FROM public.dm_key_backups WHERE user_id = v_uid;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('backup', NULL);
    END IF;
    RETURN jsonb_build_object(
        'backup', jsonb_build_object(
            'kdf', v_row.kdf,
            'iterations', v_row.iterations,
            'salt', v_row.salt,
            'iv', v_row.iv,
            'encrypted_blob', v_row.encrypted_blob,
            'version', v_row.version,
            'updated_at', v_row.updated_at
        )
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 12. GRANTS (LEAST PRIVILEGE)
-- ----------------------------------------------------------------------------
GRANT SELECT ON public.dm_devices TO authenticated;
GRANT SELECT ON public.dm_prekeys TO authenticated;
GRANT SELECT ON public.dm_message_envelopes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dm_key_backups TO authenticated;

GRANT EXECUTE ON FUNCTION public.register_dm_device(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upload_dm_prekeys(UUID, JSONB, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_dm_devices() TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_dm_device(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_peer_devices(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_dm_prekey_bundle(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_dm_message_e2ee(UUID, UUID, JSONB, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_dm_message_e2ee(UUID, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_envelopes(UUID, UUID, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_dm_key_backup(TEXT, INTEGER, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_key_backup() TO authenticated;

NOTIFY pgrst, 'reload schema';
