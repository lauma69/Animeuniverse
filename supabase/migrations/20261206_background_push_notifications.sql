-- ============================================================================
-- ANIME UNIVERSE — Real Server-Side Background Push Notification System
-- Migration: 20261206_background_push_notifications.sql
--
-- Purpose:
-- 1. Enable pg_net for asynchronous server-side Edge Function invocation.
-- 2. Harden public.user_devices for multi-device FCM registration, token
--    refresh, account switching, and invalid token tracking.
-- 3. Add idempotent push dispatch tracking columns to public.notifications
--    and a service_role-only public.push_delivery_logs table.
-- 4. Provide atomic claim RPC (claim_notification_push_dispatch) to guarantee
--    zero duplicate push deliveries across triggers, webhooks, and retries.
-- 5. Upgrade Anime Live Chat -> public.notifications bridge to preserve full
--    deep-link routing fields (anime_id, comment_id, thread_id, reply_id) and
--    enforce granular mention/reply/message user preferences.
-- 6. Trigger Edge Function `send-push-notification` automatically on
--    public.notifications INSERT for Anime Live Chat mentions/replies and
--    Universal Feed Chat mentions/replies — never relying on frontend listeners.
-- ============================================================================

-- 1. Enable pg_net for non-blocking server-side HTTP dispatch from triggers
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- 2. Harden public.user_devices for multi-device push tokens & diagnostics
ALTER TABLE public.user_devices
    ADD COLUMN IF NOT EXISTS token_updated_at TIMESTAMPTZ DEFAULT now(),
    ADD COLUMN IF NOT EXISTS last_push_attempt_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_push_error TEXT;

-- Fast lookup for active push-capable devices per user
CREATE INDEX IF NOT EXISTS idx_user_devices_active_push_lookup
    ON public.user_devices (user_id, is_active, permission_status)
    WHERE is_active = true AND push_token IS NOT NULL;

-- Fast lookup when rotating/detaching an FCM token across accounts
CREATE INDEX IF NOT EXISTS idx_user_devices_push_token_lookup
    ON public.user_devices (push_token)
    WHERE push_token IS NOT NULL;

-- Harden upsert_user_device RPC:
-- - Supports multiple devices per user (keyed by user_id + device_id)
-- - Safely detaches the same push_token from any previous user on account switch
-- - Updates token_updated_at only when the token actually changes
CREATE OR REPLACE FUNCTION public.upsert_user_device(
    p_device_id TEXT,
    p_platform TEXT,
    p_push_token TEXT DEFAULT NULL,
    p_push_provider TEXT DEFAULT 'tauri_local',
    p_permission_status TEXT DEFAULT 'prompt',
    p_device_name TEXT DEFAULT NULL,
    p_app_version TEXT DEFAULT NULL
)
RETURNS public.user_devices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_clean_device_id TEXT := btrim(COALESCE(p_device_id, ''));
    v_clean_platform TEXT := lower(btrim(COALESCE(p_platform, 'android')));
    v_clean_token TEXT := NULLIF(btrim(COALESCE(p_push_token, '')), '');
    v_clean_provider TEXT := lower(btrim(COALESCE(p_push_provider, 'tauri_local')));
    v_clean_perm TEXT := lower(btrim(COALESCE(p_permission_status, 'prompt')));
    v_row public.user_devices;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required to register device';
    END IF;

    IF v_clean_device_id = '' OR length(v_clean_device_id) > 180 THEN
        RAISE EXCEPTION 'Invalid device_id';
    END IF;

    IF v_clean_platform NOT IN ('android', 'macos', 'windows', 'web', 'ios') THEN
        v_clean_platform := 'android';
    END IF;

    IF v_clean_token IS NOT NULL AND length(v_clean_token) > 4096 THEN
        RAISE EXCEPTION 'Invalid push_token length';
    END IF;

    IF v_clean_provider NOT IN ('fcm', 'apns', 'wns', 'webpush', 'tauri_local') THEN
        v_clean_provider := CASE
            WHEN v_clean_token IS NOT NULL AND v_clean_platform = 'android' THEN 'fcm'
            WHEN v_clean_token IS NOT NULL AND v_clean_platform = 'macos' THEN 'apns'
            WHEN v_clean_token IS NOT NULL AND v_clean_platform = 'windows' THEN 'wns'
            ELSE 'tauri_local'
        END;
    END IF;

    IF v_clean_perm NOT IN ('granted', 'denied', 'prompt', 'unsupported') THEN
        v_clean_perm := 'prompt';
    END IF;

    -- If this heartbeat arrived without a token, adopt any existing non-null token for the same user & platform
    IF v_clean_token IS NULL THEN
        SELECT d.push_token,
               CASE WHEN v_clean_platform = 'android' THEN 'fcm' ELSE COALESCE(NULLIF(d.push_provider, ''), v_clean_provider) END
        INTO v_clean_token, v_clean_provider
        FROM public.user_devices d
        WHERE d.user_id = v_uid
          AND d.platform = v_clean_platform
          AND d.push_token IS NOT NULL
        ORDER BY d.updated_at DESC
        LIMIT 1;
    ELSIF v_clean_platform = 'android' THEN
        v_clean_provider := 'fcm';
    END IF;

    -- Prevent stale delivery to a prior account that signed out on the same physical device
    IF v_clean_token IS NOT NULL THEN
        UPDATE public.user_devices
        SET push_token = NULL,
            is_active = false,
            last_push_error = 'token_reassigned_to_another_session',
            updated_at = now()
        WHERE push_token = v_clean_token
          AND user_id <> v_uid;
    END IF;

    INSERT INTO public.user_devices (
        user_id,
        device_id,
        platform,
        push_token,
        push_provider,
        permission_status,
        device_name,
        app_version,
        is_active,
        last_seen_at,
        token_updated_at,
        last_push_error
    )
    VALUES (
        v_uid,
        v_clean_device_id,
        v_clean_platform,
        v_clean_token,
        v_clean_provider,
        v_clean_perm,
        NULLIF(left(btrim(COALESCE(p_device_name, '')), 120), ''),
        NULLIF(left(btrim(COALESCE(p_app_version, '')), 40), ''),
        (v_clean_perm = 'granted'),
        now(),
        CASE WHEN v_clean_token IS NOT NULL THEN now() ELSE NULL END,
        NULL
    )
    ON CONFLICT (user_id, device_id)
    DO UPDATE SET
        platform = EXCLUDED.platform,
        push_token = COALESCE(EXCLUDED.push_token, public.user_devices.push_token),
        push_provider = CASE
            WHEN COALESCE(EXCLUDED.push_token, public.user_devices.push_token) IS NOT NULL AND EXCLUDED.platform = 'android' THEN 'fcm'
            WHEN EXCLUDED.push_token IS NOT NULL THEN EXCLUDED.push_provider
            ELSE public.user_devices.push_provider
        END,
        permission_status = EXCLUDED.permission_status,
        device_name = COALESCE(EXCLUDED.device_name, public.user_devices.device_name),
        app_version = COALESCE(EXCLUDED.app_version, public.user_devices.app_version),
        is_active = (EXCLUDED.permission_status = 'granted'),
        last_seen_at = now(),
        token_updated_at = CASE
            WHEN EXCLUDED.push_token IS NOT NULL
                 AND EXCLUDED.push_token IS DISTINCT FROM public.user_devices.push_token
            THEN now()
            ELSE public.user_devices.token_updated_at
        END,
        last_push_error = CASE
            WHEN EXCLUDED.push_token IS NOT NULL THEN NULL
            ELSE public.user_devices.last_push_error
        END,
        updated_at = now()
    RETURNING * INTO v_row;

    -- Upgrade any sibling rows for the same user & platform that still have NULL push_token
    IF v_row.push_token IS NOT NULL THEN
        UPDATE public.user_devices
        SET push_token = v_row.push_token,
            push_provider = v_row.push_provider,
            token_updated_at = COALESCE(token_updated_at, now()),
            last_push_error = NULL,
            updated_at = now()
        WHERE user_id = v_uid
          AND platform = v_clean_platform
          AND (push_token IS NULL OR push_provider = 'tauri_local');
    END IF;

    RETURN v_row;
END;
$$;

DROP POLICY IF EXISTS "Users can insert own notifications" ON public.notifications;
CREATE POLICY "Users can insert own notifications"
  ON public.notifications FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (sender_user_id IS NULL OR sender_user_id = auth.uid())
  );

REVOKE ALL ON FUNCTION public.upsert_user_device(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_user_device(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 3. Add push dispatch tracking columns on public.notifications
ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS push_dispatched_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS push_delivery_status TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS push_last_error TEXT,
    ADD COLUMN IF NOT EXISTS push_attempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_notifications_push_status_created
    ON public.notifications (push_delivery_status, created_at DESC)
    WHERE push_dispatched_at IS NULL;

-- 4. Server-only push delivery logs (never directly accessible to anon/authenticated)
CREATE TABLE IF NOT EXISTS public.push_delivery_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id UUID REFERENCES public.notifications(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    push_provider TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent', 'invalid_token', 'failed', 'skipped')),
    http_status INTEGER,
    provider_message_id TEXT,
    error_code TEXT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_delivery_logs_notification
    ON public.push_delivery_logs (notification_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_push_delivery_logs_user_created
    ON public.push_delivery_logs (user_id, created_at DESC);

ALTER TABLE public.push_delivery_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.push_delivery_logs FROM anon, authenticated;
GRANT ALL ON TABLE public.push_delivery_logs TO service_role;

-- 5. Atomic idempotency claim RPC (service_role only)
-- Ensures a notification row is dispatched at most once even if DB trigger,
-- Supabase Dashboard webhook, and send-notification fire concurrently.
CREATE OR REPLACE FUNCTION public.claim_notification_push_dispatch(
    p_notification_id UUID,
    p_force BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
    claimed BOOLEAN,
    notification_id UUID,
    user_id UUID,
    sender_user_id UUID,
    title TEXT,
    message TEXT,
    type TEXT,
    metadata JSONB,
    dedupe_key TEXT,
    push_delivery_status TEXT,
    push_attempts INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row public.notifications;
BEGIN
    SELECT * INTO v_row
    FROM public.notifications
    WHERE id = p_notification_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF NOT p_force THEN
        -- Already delivered, skipped, or currently in-flight within the last 2 minutes
        IF v_row.push_delivery_status IN ('sent', 'partial', 'skipped', 'no_devices')
           OR (v_row.push_delivery_status = 'processing'
               AND v_row.push_dispatched_at IS NOT NULL
               AND v_row.push_dispatched_at > now() - INTERVAL '2 minutes')
           OR (v_row.push_attempts >= 3 AND v_row.push_delivery_status = 'failed')
        THEN
            RETURN QUERY SELECT
                false,
                v_row.id,
                v_row.user_id,
                v_row.sender_user_id,
                v_row.title,
                v_row.message,
                v_row.type,
                v_row.metadata,
                v_row.dedupe_key,
                v_row.push_delivery_status,
                v_row.push_attempts;
            RETURN;
        END IF;
    END IF;

    UPDATE public.notifications
    SET push_delivery_status = 'processing',
        push_dispatched_at = now(),
        push_attempts = COALESCE(push_attempts, 0) + 1
    WHERE id = p_notification_id
    RETURNING * INTO v_row;

    RETURN QUERY SELECT
        true,
        v_row.id,
        v_row.user_id,
        v_row.sender_user_id,
        v_row.title,
        v_row.message,
        v_row.type,
        v_row.metadata,
        v_row.dedupe_key,
        v_row.push_delivery_status,
        v_row.push_attempts;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_notification_push_dispatch(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notification_push_dispatch(UUID, BOOLEAN) TO service_role;

-- 6. Helper: check whether a notification type is allowed by user preferences
CREATE OR REPLACE FUNCTION public.is_notification_allowed_for_user(
    p_user_id UUID,
    p_type TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_settings public.user_notification_settings;
    v_type TEXT := lower(btrim(COALESCE(p_type, 'message')));
BEGIN
    SELECT * INTO v_settings
    FROM public.user_notification_settings
    WHERE user_id = p_user_id;

    -- Default-allow if user has not customized settings yet
    IF NOT FOUND THEN
        RETURN true;
    END IF;

    IF COALESCE(v_settings.master_enabled, true) = false
       OR COALESCE(v_settings.notifications_enabled, true) = false
    THEN
        RETURN false;
    END IF;

    IF v_type IN ('reply', 'thread_reply') THEN
        RETURN COALESCE(v_settings.messages_enabled, true)
           AND COALESCE(v_settings.replies_enabled, true);
    ELSIF v_type IN ('mention', 'mention_comment', 'mention_reply') THEN
        RETURN COALESCE(v_settings.messages_enabled, true)
           AND COALESCE(v_settings.mentions_enabled, true);
    ELSIF v_type = 'message' THEN
        RETURN COALESCE(v_settings.messages_enabled, true);
    ELSIF v_type = 'update' THEN
        RETURN COALESCE(v_settings.updates_enabled, true);
    ELSIF v_type = 'reminder' THEN
        RETURN COALESCE(v_settings.reminders_enabled, true);
    END IF;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.is_notification_allowed_for_user(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_notification_allowed_for_user(UUID, TEXT) TO service_role;

-- 7. Upgrade Anime Live Chat -> public.notifications bridge
-- Preserves all deep-link metadata (anime_id, comment_id, thread_id, reply_id)
-- and respects granular mention/reply/message preferences.
CREATE OR REPLACE FUNCTION public.bridge_legacy_user_notification_to_notifications()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sender_name TEXT := 'Community Member';
    v_sender_avatar TEXT := 'avatar_1';
    v_mapped_type TEXT := 'message';
    v_title TEXT;
    v_body TEXT;
    v_dedupe TEXT;
BEGIN
    -- Never notify self
    IF NEW.recipient_user_id IS NULL OR NEW.recipient_user_id = NEW.sender_user_id THEN
        RETURN NEW;
    END IF;

    v_mapped_type := CASE
        WHEN NEW.notification_type = 'thread_reply' THEN 'reply'
        WHEN NEW.notification_type IN ('mention_comment', 'mention_reply') THEN 'mention'
        ELSE 'message'
    END;

    IF NOT public.is_notification_allowed_for_user(NEW.recipient_user_id, v_mapped_type) THEN
        RETURN NEW;
    END IF;

    IF NEW.sender_user_id IS NOT NULL THEN
        SELECT
            COALESCE(NULLIF(btrim(p.username), ''), 'Community Member'),
            COALESCE(NULLIF(btrim(p.avatar_key), ''), 'avatar_1')
        INTO v_sender_name, v_sender_avatar
        FROM public.profiles p
        WHERE p.id = NEW.sender_user_id;
    END IF;

    v_title := CASE
        WHEN v_mapped_type = 'reply' THEN v_sender_name || ' replied to you'
        WHEN v_mapped_type = 'mention' THEN v_sender_name || ' mentioned you'
        ELSE 'New message from ' || v_sender_name
    END;

    v_body := COALESCE(
        NULLIF(btrim(COALESCE(NEW.preview_text, to_jsonb(NEW)->>'message_preview', '')), ''),
        'Open Anime Universe to view this conversation.'
    );

    v_dedupe := 'legacy:' || NEW.id::TEXT;

    BEGIN
        INSERT INTO public.notifications (
            user_id,
            sender_user_id,
            title,
            message,
            type,
            is_read,
            metadata,
            dedupe_key,
            created_at
        )
        VALUES (
            NEW.recipient_user_id,
            NEW.sender_user_id,
            v_title,
            left(v_body, 280),
            v_mapped_type,
            COALESCE(NEW.is_read, false),
            jsonb_build_object(
                'screen', 'community',
                'target_screen', 'community',
                'legacy_notification_id', NEW.id,
                'anime_id', NEW.anime_id,
                'comment_id', NEW.comment_id,
                'thread_id', NEW.thread_id,
                'reply_id', NEW.reply_id,
                'message_id', COALESCE(NEW.reply_id, NEW.comment_id),
                'sender_user_id', NEW.sender_user_id,
                'sender_name', v_sender_name,
                'sender_avatar', v_sender_avatar
            ),
            v_dedupe,
            COALESCE(NEW.created_at, now())
        )
        ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
        -- Never block Live Chat comments/replies if notification bridge encounters an error
        NULL;
    END;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bridge_legacy_user_notifications ON public.user_notifications;
CREATE TRIGGER trg_bridge_legacy_user_notifications
AFTER INSERT ON public.user_notifications
FOR EACH ROW
EXECUTE FUNCTION public.bridge_legacy_user_notification_to_notifications();

-- 8. Helper to safely resolve server-side config from Supabase Vault or DB settings
-- (NEVER hardcode secrets or service role keys in SQL migrations!)
CREATE OR REPLACE FUNCTION public._get_push_runtime_setting(p_key TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_val TEXT;
BEGIN
    -- Priority 1: Supabase Vault (vault.decrypted_secrets) if Vault extension is installed
    IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
        BEGIN
            EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
                INTO v_val
                USING p_key;
            IF NULLIF(btrim(COALESCE(v_val, '')), '') IS NOT NULL THEN
                RETURN btrim(v_val);
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_val := NULL;
        END;
    END IF;

    -- Priority 2: PostgreSQL database custom parameter (ALTER DATABASE postgres SET app.settings.<key> = '...')
    v_val := NULLIF(btrim(COALESCE(current_setting('app.settings.' || p_key, true), '')), '');
    RETURN v_val;
END;
$$;

REVOKE ALL ON FUNCTION public._get_push_runtime_setting(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._get_push_runtime_setting(TEXT) TO service_role;

-- 9. Automatic Server-Side Push Dispatch Trigger on public.notifications INSERT
-- Covers:
--   - Anime-specific Live Chat mentions & replies (via user_notifications bridge)
--   - Universal Feed Chat mentions & replies (via send_feed_chat_message RPC)
--   - Any other server-created notifications
-- Never relies on frontend listeners; runs asynchronously via pg_net so chat
-- message inserts stay fast and never fail if push transport is temporarily unavailable.
CREATE OR REPLACE FUNCTION public.dispatch_background_push_on_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_supabase_url TEXT;
    v_webhook_secret TEXT;
    v_service_role_key TEXT;
    v_has_active_device BOOLEAN := false;
    v_headers JSONB;
    v_payload JSONB;
BEGIN
    -- Skip already-read rows or self-authored notifications (except explicit system tests)
    IF COALESCE(NEW.is_read, false) = true THEN
        RETURN NEW;
    END IF;

    IF NEW.sender_user_id IS NOT NULL
       AND NEW.sender_user_id = NEW.user_id
       AND NEW.type <> 'system'
    THEN
        RETURN NEW;
    END IF;

    -- Respect recipient notification preferences
    IF NOT public.is_notification_allowed_for_user(NEW.user_id, NEW.type) THEN
        UPDATE public.notifications
        SET push_delivery_status = 'skipped',
            push_last_error = 'recipient_preferences_disabled'
        WHERE id = NEW.id;
        RETURN NEW;
    END IF;

    -- Short-circuit if recipient has no registered push-capable devices
    SELECT EXISTS (
        SELECT 1
        FROM public.user_devices d
        WHERE d.user_id = NEW.user_id
          AND d.is_active = true
          AND d.permission_status = 'granted'
          AND d.push_token IS NOT NULL
          AND btrim(d.push_token) <> ''
    ) INTO v_has_active_device;

    IF NOT v_has_active_device THEN
        UPDATE public.notifications
        SET push_delivery_status = 'no_devices',
            push_last_error = 'no_active_push_devices'
        WHERE id = NEW.id;
        RETURN NEW;
    END IF;

    v_supabase_url := rtrim(COALESCE(public._get_push_runtime_setting('supabase_url'), ''), '/');
    v_webhook_secret := public._get_push_runtime_setting('internal_push_webhook_secret');
    v_service_role_key := public._get_push_runtime_setting('service_role_key');

    -- If pg_net Vault/DB runtime settings are not configured yet (e.g. using a
    -- Supabase Dashboard Database Webhook instead), leave status as 'pending'
    -- and do not fail the transaction.
    IF v_supabase_url = '' OR (v_webhook_secret IS NULL AND v_service_role_key IS NULL) THEN
        RETURN NEW;
    END IF;

    v_headers := jsonb_build_object('Content-Type', 'application/json');
    IF v_webhook_secret IS NOT NULL THEN
        v_headers := v_headers || jsonb_build_object('x-internal-webhook-secret', v_webhook_secret);
    END IF;
    IF v_service_role_key IS NOT NULL THEN
        v_headers := v_headers || jsonb_build_object('Authorization', 'Bearer ' || v_service_role_key);
    END IF;

    v_payload := jsonb_build_object(
        'type', 'INSERT',
        'table', 'notifications',
        'schema', 'public',
        'record', jsonb_build_object(
            'id', NEW.id,
            'user_id', NEW.user_id,
            'sender_user_id', NEW.sender_user_id,
            'title', NEW.title,
            'message', NEW.message,
            'type', NEW.type,
            'metadata', COALESCE(NEW.metadata, '{}'::jsonb),
            'dedupe_key', NEW.dedupe_key,
            'created_at', NEW.created_at
        )
    );

    BEGIN
        PERFORM net.http_post(
            url := v_supabase_url || '/functions/v1/send-push-notification',
            headers := v_headers,
            body := v_payload,
            timeout_milliseconds := 8000
        );
    EXCEPTION WHEN OTHERS THEN
        -- Never roll back the user's chat message if pg_net dispatch throws
        UPDATE public.notifications
        SET push_delivery_status = 'failed',
            push_last_error = left('pg_net_dispatch_error: ' || SQLERRM, 300)
        WHERE id = NEW.id;
    END;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispatch_background_push_on_notification ON public.notifications;
CREATE TRIGGER trg_dispatch_background_push_on_notification
AFTER INSERT ON public.notifications
FOR EACH ROW
EXECUTE FUNCTION public.dispatch_background_push_on_notification();
