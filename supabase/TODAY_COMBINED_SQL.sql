-- ============================================================================
-- ANIME UNIVERSE — Combined SQL for All Changes Today
-- Includes:
--   1. 20261230_direct_messaging_system.sql   (Private 1-to-1 DMs + dm_media)
--   2. 20261231_custom_profile_pictures.sql   (Custom PFPs + profile-pictures)
-- Safe, idempotent, non-destructive — paste once into Supabase SQL Editor.
-- ============================================================================

-- ============================================================================
-- ANIME UNIVERSE — Private 1-to-1 Messaging System (Ultra-Conserving Schema)
-- Migration: 20261230_direct_messaging_system.sql
--
-- MANDATORY DATABASE CONSERVATION ARCHITECTURE:
--   Reuses existing tables (ZERO duplication):
--     - public.profiles (never copied into messages or conversations)
--     - public.anime (referenced via anime_id INTEGER only)
--     - public.feed_chat_blocks (unified blocking for Feed Chat + DMs)
--     - public.privacy_settings (extended with 5 compact DM/presence columns)
--     - public.notifications (unread-only retention; DM alerts deleted on read)
--     - public.user_notification_settings (reuses messages_enabled/master_enabled)
--     - public.community_emojis + storage.objects (auto-discovers emoji/<char>/)
--
--   Creates ONLY 6 compact, indexed tables:
--     1. public.dm_conversations       (1 row per unique pair; pending requests inline)
--     2. public.dm_participant_state   (2 rows/conv; overwritten read pos & inbox flags)
--     3. public.dm_messages            (actual messages only; no copied reply/profile)
--     4. public.dm_reactions           (PK(message_id, user_id): 1 active rx per user)
--     5. public.user_presence          (1 reusable row per user; no heartbeat history)
--     6. public.dm_reports             (deduplicated moderation reports)
--
--   Stores NOTHING in PostgreSQL for:
--     - typing indicators (Realtime Broadcast only)
--     - chat-open / chat-close activity
--     - heartbeat logs
--     - per-message read receipts
--     - binary images / GIFs / emojis (Storage `dm_media` + existing `emoji/` + external GIF URLs)
--
-- Safe, idempotent, non-destructive forward migration.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. EXTEND EXISTING public.privacy_settings (ZERO NEW TABLE)
-- ----------------------------------------------------------------------------
ALTER TABLE public.privacy_settings
    ADD COLUMN IF NOT EXISTS dm_permission TEXT NOT NULL DEFAULT 'everyone'
        CHECK (dm_permission IN ('everyone', 'requests', 'none')),
    ADD COLUMN IF NOT EXISTS show_online_status BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS show_last_seen BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS show_read_receipts BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS show_typing_indicator BOOLEAN NOT NULL DEFAULT TRUE;

-- ----------------------------------------------------------------------------
-- 1. public.dm_conversations (1 row per unique 1-on-1 user pair)
--    Also represents pending message requests (status = 'pending') so no
--    separate message_requests table is needed.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_a UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    user_b UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending')),
    requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    request_expires_at TIMESTAMPTZ DEFAULT NULL,
    last_message_id UUID DEFAULT NULL,
    last_message_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT dm_conversations_ordered_pair CHECK (user_a < user_b),
    CONSTRAINT dm_conversations_unique_pair UNIQUE (user_a, user_b)
);

CREATE INDEX IF NOT EXISTS idx_dm_conversations_user_a_last
    ON public.dm_conversations (user_a, last_message_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_dm_conversations_user_b_last
    ON public.dm_conversations (user_b, last_message_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_dm_conversations_pending_expiry
    ON public.dm_conversations (request_expires_at)
    WHERE status = 'pending' AND request_expires_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. public.dm_participant_state (2 rows/conv max; overwritten in place)
--    Holds last-read message position (NO per-message receipts!) and personal
--    inbox state (pin, archive, mute, manual unread, clear/delete inbox).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_participant_state (
    conversation_id UUID NOT NULL REFERENCES public.dm_conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    last_read_message_id UUID DEFAULT NULL,
    last_read_at TIMESTAMPTZ DEFAULT NULL,
    pinned_at TIMESTAMPTZ DEFAULT NULL,
    archived_at TIMESTAMPTZ DEFAULT NULL,
    muted_until TIMESTAMPTZ DEFAULT NULL,
    manual_unread BOOLEAN NOT NULL DEFAULT FALSE,
    cleared_before_at TIMESTAMPTZ DEFAULT NULL,
    deleted_from_inbox_at TIMESTAMPTZ DEFAULT NULL,
    PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_participant_user_inbox
    ON public.dm_participant_state (user_id, deleted_from_inbox_at, archived_at, pinned_at DESC NULLS LAST);

-- ----------------------------------------------------------------------------
-- 3. public.dm_messages (compact records; zero copied profile/reply/binary)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.dm_conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    message_type TEXT NOT NULL DEFAULT 'text'
        CHECK (message_type IN ('text', 'image', 'gif', 'emoji', 'anime')),
    content TEXT NOT NULL DEFAULT '' CHECK (char_length(content) <= 2000),
    media_path TEXT DEFAULT NULL CHECK (media_path IS NULL OR char_length(media_path) <= 512),
    anime_id INTEGER DEFAULT NULL REFERENCES public.anime(anilist_id) ON DELETE SET NULL,
    reply_to_id UUID DEFAULT NULL REFERENCES public.dm_messages(id) ON DELETE SET NULL,
    client_nonce TEXT DEFAULT NULL CHECK (client_nonce IS NULL OR char_length(client_nonce) BETWEEN 8 AND 80),
    pinned_at TIMESTAMPTZ DEFAULT NULL,
    edited_at TIMESTAMPTZ DEFAULT NULL,
    deleted_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT dm_message_not_empty CHECK (
        deleted_at IS NOT NULL
        OR char_length(trim(content)) >= 1
        OR media_path IS NOT NULL
        OR anime_id IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_created_desc
    ON public.dm_messages (conversation_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_pinned
    ON public.dm_messages (conversation_id, pinned_at DESC)
    WHERE pinned_at IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_media
    ON public.dm_messages (conversation_id, message_type, created_at DESC)
    WHERE deleted_at IS NULL AND message_type IN ('image', 'gif');
CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_messages_sender_nonce_unique
    ON public.dm_messages (sender_id, client_nonce)
    WHERE client_nonce IS NOT NULL;
-- Full-text / trigram-free efficient search support for message text inside a conversation
CREATE INDEX IF NOT EXISTS idx_dm_messages_search_tsv
    ON public.dm_messages USING GIN (to_tsvector('simple', COALESCE(content, '')))
    WHERE deleted_at IS NULL;

-- Wire FK constraints for last_message_id and last_read_message_id safely
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_dm_conversations_last_msg'
    ) THEN
        ALTER TABLE public.dm_conversations
            ADD CONSTRAINT fk_dm_conversations_last_msg
            FOREIGN KEY (last_message_id) REFERENCES public.dm_messages(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_dm_participant_last_read_msg'
    ) THEN
        ALTER TABLE public.dm_participant_state
            ADD CONSTRAINT fk_dm_participant_last_read_msg
            FOREIGN KEY (last_read_message_id) REFERENCES public.dm_messages(id) ON DELETE SET NULL;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. public.dm_reactions (STRICTLY 1 active reaction per user per message)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_reactions (
    message_id UUID NOT NULL REFERENCES public.dm_messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL CHECK (char_length(trim(emoji)) BETWEEN 1 AND 16),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id)
);

-- ----------------------------------------------------------------------------
-- 5. public.user_presence (STRICTLY 1 reusable row per user; no history)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_presence (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    is_online BOOLEAN NOT NULL DEFAULT FALSE,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 6. public.dm_reports (lightweight moderation reports)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dm_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    reported_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    message_id UUID DEFAULT NULL REFERENCES public.dm_messages(id) ON DELETE SET NULL,
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 2 AND 300),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT dm_no_self_report CHECK (reporter_id <> reported_user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_reports_msg_unique
    ON public.dm_reports (reporter_id, message_id)
    WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_reports_user_unique
    ON public.dm_reports (reporter_id, reported_user_id)
    WHERE message_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_dm_reports_status
    ON public.dm_reports (status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 7. PRIVATE STORAGE BUCKET FOR SHARED IMAGES (`dm_media`)
--    Images stored as <conversation_id>/<uploader_uid>/<filename>.<ext>
--    Zero binary data in PostgreSQL!
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
        'dm_media',
        'dm_media',
        FALSE,
        5242880, -- 5 MB max per shared image
        ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    )
    ON CONFLICT (id) DO UPDATE SET
        public = FALSE,
        file_size_limit = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping dm_media bucket creation (create private bucket dm_media in Supabase Storage UI if needed).';
END $$;

DO $$
BEGIN
    DROP POLICY IF EXISTS dm_media_participant_read ON storage.objects;
    CREATE POLICY dm_media_participant_read ON storage.objects
        FOR SELECT TO authenticated
        USING (
            bucket_id = 'dm_media'
            AND EXISTS (
                SELECT 1 FROM public.dm_conversations c
                WHERE c.id::text = (storage.foldername(name))[1]
                  AND auth.uid() IN (c.user_a, c.user_b)
            )
        );

    DROP POLICY IF EXISTS dm_media_participant_upload ON storage.objects;
    CREATE POLICY dm_media_participant_upload ON storage.objects
        FOR INSERT TO authenticated
        WITH CHECK (
            bucket_id = 'dm_media'
            AND auth.uid() IS NOT NULL
            AND (storage.foldername(name))[2] = auth.uid()::text
            AND EXISTS (
                SELECT 1 FROM public.dm_conversations c
                WHERE c.id::text = (storage.foldername(name))[1]
                  AND auth.uid() IN (c.user_a, c.user_b)
                  AND NOT EXISTS (
                      SELECT 1 FROM public.feed_chat_blocks b
                      WHERE (b.blocker_id = c.user_a AND b.blocked_user_id = c.user_b)
                         OR (b.blocker_id = c.user_b AND b.blocked_user_id = c.user_a)
                  )
            )
        );

    DROP POLICY IF EXISTS dm_media_owner_delete ON storage.objects;
    CREATE POLICY dm_media_owner_delete ON storage.objects
        FOR DELETE TO authenticated
        USING (
            bucket_id = 'dm_media'
            AND auth.uid() IS NOT NULL
            AND (storage.foldername(name))[2] = auth.uid()::text
        );
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping dm_media storage policies (apply via Supabase Storage UI if needed).';
END $$;

-- ----------------------------------------------------------------------------
-- 8. REALTIME PUBLICATION (selective — only messages, reactions, conversations)
--    Typing uses Broadcast; presence uses Realtime Presence + 1-row user_presence.
-- ----------------------------------------------------------------------------
ALTER TABLE public.dm_messages REPLICA IDENTITY FULL;
ALTER TABLE public.dm_reactions REPLICA IDENTITY FULL;
ALTER TABLE public.dm_participant_state REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_messages;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_reactions;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_participant_state;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 9. UNREAD-ONLY NOTIFICATION RETENTION FOR DM NOTIFICATIONS
--    When a DM notification is marked read, delete it immediately so read
--    notification history never accumulates!
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_read_dm_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.is_read = TRUE
       AND NEW.type = 'message'
       AND (NEW.metadata->>'kind' IN ('dm_message', 'dm_request')) THEN
        DELETE FROM public.notifications WHERE id = NEW.id;
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cleanup_read_dm_notification ON public.notifications;
CREATE TRIGGER trg_cleanup_read_dm_notification
    AFTER UPDATE OF is_read ON public.notifications
    FOR EACH ROW
    WHEN (NEW.is_read = TRUE)
    EXECUTE FUNCTION public.cleanup_read_dm_notification();

-- ----------------------------------------------------------------------------
-- 10. STRICT ROW LEVEL SECURITY (RLS) — ZERO CLIENT TRUST
-- ----------------------------------------------------------------------------
ALTER TABLE public.dm_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_participant_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_reports ENABLE ROW LEVEL SECURITY;

-- dm_conversations: strictly participants only
DROP POLICY IF EXISTS dm_conversations_select_own ON public.dm_conversations;
CREATE POLICY dm_conversations_select_own ON public.dm_conversations
    FOR SELECT TO authenticated
    USING (auth.uid() IN (user_a, user_b));

-- dm_participant_state: read/update strictly own row (or peer row ONLY via RPC with privacy check)
DROP POLICY IF EXISTS dm_participant_state_select_own ON public.dm_participant_state;
CREATE POLICY dm_participant_state_select_own ON public.dm_participant_state
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS dm_participant_state_update_own ON public.dm_participant_state;
CREATE POLICY dm_participant_state_update_own ON public.dm_participant_state
    FOR UPDATE TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- dm_messages: participants only; writes go through validated SECURITY DEFINER RPCs
DROP POLICY IF EXISTS dm_messages_select_participant ON public.dm_messages;
CREATE POLICY dm_messages_select_participant ON public.dm_messages
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.dm_conversations c
            WHERE c.id = dm_messages.conversation_id
              AND auth.uid() IN (c.user_a, c.user_b)
        )
    );

-- dm_reactions: participants can read; mutations go through toggle_dm_reaction RPC
DROP POLICY IF EXISTS dm_reactions_select_participant ON public.dm_reactions;
CREATE POLICY dm_reactions_select_participant ON public.dm_reactions
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.dm_messages m
            JOIN public.dm_conversations c ON c.id = m.conversation_id
            WHERE m.id = dm_reactions.message_id
              AND auth.uid() IN (c.user_a, c.user_b)
        )
    );

-- user_presence: self row only directly; peer presence read via privacy-filtered RPC
DROP POLICY IF EXISTS user_presence_select_self ON public.user_presence;
CREATE POLICY user_presence_select_self ON public.user_presence
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

-- dm_reports: reporter can insert & view own open reports only
DROP POLICY IF EXISTS dm_reports_insert_self ON public.dm_reports;
CREATE POLICY dm_reports_insert_self ON public.dm_reports
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = reporter_id AND reporter_id <> reported_user_id);

DROP POLICY IF EXISTS dm_reports_select_self ON public.dm_reports;
CREATE POLICY dm_reports_select_self ON public.dm_reports
    FOR SELECT TO authenticated
    USING (auth.uid() = reporter_id);

-- ----------------------------------------------------------------------------
-- 11. INTERNAL HELPERS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dm_is_blocked(p_u1 UUID, p_u2 UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.feed_chat_blocks b
        WHERE (b.blocker_id = p_u1 AND b.blocked_user_id = p_u2)
           OR (b.blocker_id = p_u2 AND b.blocked_user_id = p_u1)
    );
$$;

CREATE OR REPLACE FUNCTION public._dm_peer_presence(p_viewer UUID, p_peer UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_show_online BOOLEAN := TRUE;
    v_show_last_seen BOOLEAN := TRUE;
    v_is_online BOOLEAN := FALSE;
    v_last_seen TIMESTAMPTZ := NULL;
BEGIN
    IF p_peer IS NULL OR public._dm_is_blocked(p_viewer, p_peer) THEN
        RETURN jsonb_build_object('is_online', FALSE, 'last_seen_at', NULL, 'hidden', TRUE);
    END IF;

    SELECT
        COALESCE(ps.show_online_status, TRUE),
        COALESCE(ps.show_last_seen, TRUE)
    INTO v_show_online, v_show_last_seen
    FROM public.privacy_settings ps
    WHERE ps.user_id = p_peer;

    SELECT up.is_online, up.last_seen_at
    INTO v_is_online, v_last_seen
    FROM public.user_presence up
    WHERE up.user_id = p_peer;

    -- Treat presence older than 3 minutes as offline even if client disconnected abruptly
    IF v_last_seen IS NOT NULL AND v_last_seen < NOW() - INTERVAL '3 minutes' THEN
        v_is_online := FALSE;
    END IF;

    RETURN jsonb_build_object(
        'is_online', CASE WHEN v_show_online THEN COALESCE(v_is_online, FALSE) ELSE FALSE END,
        'last_seen_at', CASE WHEN v_show_last_seen THEN v_last_seen ELSE NULL END,
        'hidden', NOT v_show_online
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 12. RPC: SEARCH REGISTERED USERS (reuses public.profiles)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.search_dm_users(
    p_query TEXT DEFAULT '',
    p_limit INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_q TEXT := trim(COALESCE(p_query, ''));
    v_lim INTEGER := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 40);
    v_items JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT COALESCE(jsonb_agg(row_data), '[]'::jsonb)
    INTO v_items
    FROM (
        SELECT jsonb_build_object(
            'id', p.id,
            'username', p.username,
            'avatar_key', p.avatar_key,
            'avatar_url', p.avatar_url,
            'avatar_frame', p.avatar_frame,
            'comment_decoration_id', p.comment_decoration_id,
            'role', p.role,
            'presence', public._dm_peer_presence(v_uid, p.id),
            'dm_permission', COALESCE(ps.dm_permission, 'everyone')
        ) AS row_data
        FROM public.profiles p
        LEFT JOIN public.privacy_settings ps ON ps.user_id = p.id
        WHERE p.id <> v_uid
          AND NOT public._dm_is_blocked(v_uid, p.id)
          AND (
              v_q = ''
              OR p.username ILIKE '%' || v_q || '%'
          )
        ORDER BY
            CASE WHEN v_q <> '' AND lower(p.username) = lower(v_q) THEN 0
                 WHEN v_q <> '' AND lower(p.username) LIKE lower(v_q) || '%' THEN 1
                 ELSE 2 END,
            p.username ASC
        LIMIT v_lim
    ) s;

    RETURN jsonb_build_object('users', v_items);
END;
$$;

-- ----------------------------------------------------------------------------
-- 13. RPC: OPEN OR CREATE 1-TO-1 CONVERSATION (NO DUPLICATES, REQUEST-AWARE)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_or_create_dm(
    p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_a UUID;
    v_b UUID;
    v_conv public.dm_conversations%ROWTYPE;
    v_target_perm TEXT := 'everyone';
    v_created BOOLEAN := FALSE;
    v_peer_json JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF p_target_user_id IS NULL OR p_target_user_id = v_uid THEN
        RAISE EXCEPTION 'Choose another user to message';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN
        RAISE EXCEPTION 'User not found';
    END IF;
    IF public._dm_is_blocked(v_uid, p_target_user_id) THEN
        RAISE EXCEPTION 'Messaging is unavailable because one of you has blocked the other';
    END IF;

    v_a := LEAST(v_uid, p_target_user_id);
    v_b := GREATEST(v_uid, p_target_user_id);

    SELECT * INTO v_conv
    FROM public.dm_conversations
    WHERE user_a = v_a AND user_b = v_b;

    IF NOT FOUND THEN
        SELECT COALESCE(dm_permission, 'everyone')
        INTO v_target_perm
        FROM public.privacy_settings
        WHERE user_id = p_target_user_id;

        IF v_target_perm = 'none' THEN
            RAISE EXCEPTION 'This user is not accepting direct messages right now';
        END IF;

        INSERT INTO public.dm_conversations (
            user_a, user_b, status, requested_by, request_expires_at
        ) VALUES (
            v_a,
            v_b,
            CASE WHEN v_target_perm = 'requests' THEN 'pending' ELSE 'active' END,
            CASE WHEN v_target_perm = 'requests' THEN v_uid ELSE NULL END,
            CASE WHEN v_target_perm = 'requests' THEN NOW() + INTERVAL '30 days' ELSE NULL END
        )
        ON CONFLICT (user_a, user_b) DO NOTHING
        RETURNING * INTO v_conv;

        IF FOUND THEN
            v_created := TRUE;
        ELSE
            SELECT * INTO v_conv FROM public.dm_conversations WHERE user_a = v_a AND user_b = v_b;
        END IF;
    END IF;

    -- Ensure both participant state rows exist (idempotent)
    INSERT INTO public.dm_participant_state (conversation_id, user_id)
    VALUES (v_conv.id, v_a), (v_conv.id, v_b)
    ON CONFLICT (conversation_id, user_id) DO NOTHING;

    -- Restore conversation to caller's inbox if they previously deleted it
    UPDATE public.dm_participant_state
    SET deleted_from_inbox_at = NULL
    WHERE conversation_id = v_conv.id
      AND user_id = v_uid
      AND deleted_from_inbox_at IS NOT NULL;

    SELECT jsonb_build_object(
        'id', p.id,
        'username', p.username,
        'avatar_key', p.avatar_key,
        'avatar_url', p.avatar_url,
        'avatar_frame', p.avatar_frame,
        'comment_decoration_id', p.comment_decoration_id,
        'role', p.role,
        'presence', public._dm_peer_presence(v_uid, p.id)
    )
    INTO v_peer_json
    FROM public.profiles p
    WHERE p.id = p_target_user_id;

    RETURN jsonb_build_object(
        'conversation', jsonb_build_object(
            'id', v_conv.id,
            'status', v_conv.status,
            'requested_by', v_conv.requested_by,
            'created', v_created,
            'peer', v_peer_json
        )
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 14. RPC: ACCEPT / DECLINE / IGNORE MESSAGE REQUEST
--     Accept flips status='active' & clears request metadata.
--     Decline/expire deletes the pending conversation cleanly (no dead history!).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.respond_dm_request(
    p_conversation_id UUID,
    p_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_conv public.dm_conversations%ROWTYPE;
    v_act TEXT := lower(trim(COALESCE(p_action, '')));
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF v_act NOT IN ('accept', 'decline', 'ignore') THEN
        RAISE EXCEPTION 'Invalid request action';
    END IF;

    SELECT * INTO v_conv
    FROM public.dm_conversations
    WHERE id = p_conversation_id
      AND v_uid IN (user_a, user_b);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Conversation not found';
    END IF;
    IF v_conv.status <> 'pending' THEN
        RETURN jsonb_build_object('status', v_conv.status, 'conversation_id', v_conv.id);
    END IF;
    IF v_conv.requested_by = v_uid AND v_act = 'accept' THEN
        RAISE EXCEPTION 'Only the recipient can accept a message request';
    END IF;

    -- Clean up unread request notification immediately
    DELETE FROM public.notifications
    WHERE user_id = v_uid
      AND type = 'message'
      AND metadata->>'conversation_id' = v_conv.id::text;

    IF v_act = 'accept' THEN
        UPDATE public.dm_conversations
        SET status = 'active',
            requested_by = NULL,
            request_expires_at = NULL
        WHERE id = v_conv.id;

        UPDATE public.dm_participant_state
        SET archived_at = NULL,
            deleted_from_inbox_at = NULL
        WHERE conversation_id = v_conv.id;

        RETURN jsonb_build_object('status', 'active', 'conversation_id', v_conv.id);
    ELSIF v_act = 'ignore' THEN
        UPDATE public.dm_participant_state
        SET deleted_from_inbox_at = NOW()
        WHERE conversation_id = v_conv.id AND user_id = v_uid;
        RETURN jsonb_build_object('status', 'ignored', 'conversation_id', v_conv.id);
    ELSE
        -- Decline deletes the pending request row (cascades messages/state)
        DELETE FROM public.dm_conversations WHERE id = v_conv.id AND status = 'pending';
        RETURN jsonb_build_object('status', 'declined', 'conversation_id', v_conv.id);
    END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 15. RPC: GET DM INBOX (CONVERSATIONS + PENDING REQUESTS IN ONE QUERY)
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

    -- Active conversations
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
                    'content', CASE WHEN lm.deleted_at IS NOT NULL THEN '' ELSE left(lm.content, 120) END,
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
              OR COALESCE(lm.content, '') ILIKE '%' || v_q || '%'
          )
        ORDER BY (ps.pinned_at IS NOT NULL) DESC, COALESCE(c.last_message_at, c.created_at) DESC NULLS LAST
        LIMIT v_lim
    ) sub;

    -- Incoming pending message requests (unexpired, non-blocked)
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
                'preview', CASE WHEN lm.id IS NULL THEN 'Wants to send you a message.' ELSE left(lm.content, 120) END,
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

-- ----------------------------------------------------------------------------
-- 16. RPC: GET PAGINATED DM MESSAGES (WITH SEARCH, FILTER & PEER READ RECEIPT)
-- ----------------------------------------------------------------------------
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
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT * INTO v_conv
    FROM public.dm_conversations
    WHERE id = p_conversation_id
      AND v_uid IN (user_a, user_b);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Conversation not found';
    END IF;

    v_peer_id := CASE WHEN v_conv.user_a = v_uid THEN v_conv.user_b ELSE v_conv.user_a END;

    SELECT * INTO v_my_state
    FROM public.dm_participant_state
    WHERE conversation_id = v_conv.id AND user_id = v_uid;

    -- Mutual read-receipt privacy: hide peer read receipt if either user turned it off
    SELECT COALESCE(show_read_receipts, TRUE) INTO v_show_my_rr
    FROM public.privacy_settings WHERE user_id = v_uid;
    SELECT COALESCE(show_read_receipts, TRUE) INTO v_show_peer_rr
    FROM public.privacy_settings WHERE user_id = v_peer_id;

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
              OR (v_mf = 'link' AND m.deleted_at IS NULL AND m.content ~* 'https?://')
              OR (v_mf = 'pinned' AND m.pinned_at IS NOT NULL AND m.deleted_at IS NULL)
          )
          AND (
              v_q = ''
              OR (
                  m.deleted_at IS NULL
                  AND (
                      m.content ILIKE '%' || v_q || '%'
                      OR to_tsvector('simple', COALESCE(m.content, '')) @@ plainto_tsquery('simple', v_q)
                  )
              )
          )
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT v_lim + 1
    ),
    limited AS (
        SELECT * FROM fetched
        ORDER BY created_at DESC, id DESC
        LIMIT v_lim
    ),
    ordered AS (
        SELECT * FROM limited
        ORDER BY created_at ASC, id ASC
    )
    SELECT
        (SELECT COUNT(*) FROM fetched)::int,
        COALESCE(jsonb_agg(
            jsonb_build_object(
                'id', m.id,
                'conversation_id', m.conversation_id,
                'sender_id', m.sender_id,
                'message_type', m.message_type,
                'content', CASE WHEN m.deleted_at IS NOT NULL THEN '' ELSE m.content END,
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
                    'content', CASE WHEN rm.deleted_at IS NOT NULL THEN '' ELSE left(rm.content, 90) END,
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
                        SELECT
                            r.emoji,
                            COUNT(*)::int AS cnt,
                            BOOL_OR(r.user_id = v_uid) AS mine,
                            jsonb_agg(r.user_id) AS user_ids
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
-- 17. RPC: SEND DM MESSAGE (IDEMPOTENT, BLOCK/REQUEST-ENFORCED, COALESCED ALERT)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_dm_message(
    p_conversation_id UUID,
    p_message_type TEXT DEFAULT 'text',
    p_content TEXT DEFAULT '',
    p_media_path TEXT DEFAULT NULL,
    p_anime_id INTEGER DEFAULT NULL,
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
    v_peer_id UUID;
    v_type TEXT := lower(trim(COALESCE(p_message_type, 'text')));
    v_content TEXT := trim(COALESCE(p_content, ''));
    v_media TEXT := NULLIF(trim(COALESCE(p_media_path, '')), '');
    v_nonce TEXT := NULLIF(trim(COALESCE(p_client_nonce, '')), '');
    v_msg public.dm_messages%ROWTYPE;
    v_sender_name TEXT := 'Someone';
    v_peer_muted BOOLEAN := FALSE;
    v_peer_notif_on BOOLEAN := TRUE;
    v_preview TEXT := '';
    v_pending_count INTEGER := 0;
    v_reply_json JSONB := NULL;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF v_type NOT IN ('text', 'image', 'gif', 'emoji', 'anime') THEN
        RAISE EXCEPTION 'Unsupported message type';
    END IF;
    IF char_length(v_content) > 2000 THEN
        RAISE EXCEPTION 'Message cannot exceed 2000 characters';
    END IF;
    IF v_type = 'gif' AND v_media IS NOT NULL AND v_media !~* '^https://' THEN
        RAISE EXCEPTION 'Invalid GIF URL scheme';
    END IF;
    IF v_type = 'image' AND v_media IS NOT NULL AND (v_media LIKE '%..%' OR v_media NOT LIKE p_conversation_id::text || '/' || v_uid::text || '/%') THEN
        RAISE EXCEPTION 'Invalid media attachment path';
    END IF;
    IF v_content = '' AND v_media IS NULL AND p_anime_id IS NULL THEN
        RAISE EXCEPTION 'Message cannot be empty';
    END IF;

    SELECT * INTO v_conv
    FROM public.dm_conversations
    WHERE id = p_conversation_id
      AND v_uid IN (user_a, user_b);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Conversation not found';
    END IF;

    v_peer_id := CASE WHEN v_conv.user_a = v_uid THEN v_conv.user_b ELSE v_conv.user_a END;

    IF public._dm_is_blocked(v_uid, v_peer_id) THEN
        RAISE EXCEPTION 'Cannot send messages to this user';
    END IF;

    -- Idempotency check (prevent duplicates on retry)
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
                    'message_type', v_msg.message_type,
                    'content', v_msg.content,
                    'media_path', v_msg.media_path,
                    'anime_id', v_msg.anime_id,
                    'reply_to_id', v_msg.reply_to_id,
                    'created_at', v_msg.created_at,
                    'reactions', '[]'::jsonb
                ),
                'deduplicated', TRUE
            );
        END IF;
    END IF;

    -- Request enforcement: before acceptance, requester can send at most 2 intro messages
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

    -- Validate reply target belongs to same conversation
    IF p_reply_to_id IS NOT NULL THEN
        SELECT jsonb_build_object(
            'id', rm.id,
            'sender_id', rm.sender_id,
            'message_type', rm.message_type,
            'content', CASE WHEN rm.deleted_at IS NOT NULL THEN '' ELSE left(rm.content, 90) END,
            'deleted', rm.deleted_at IS NOT NULL
        )
        INTO v_reply_json
        FROM public.dm_messages rm
        WHERE rm.id = p_reply_to_id AND rm.conversation_id = v_conv.id;

        IF v_reply_json IS NULL THEN
            RAISE EXCEPTION 'Reply target not found in this conversation';
        END IF;
    END IF;

    INSERT INTO public.dm_messages (
        conversation_id, sender_id, message_type, content, media_path, anime_id, reply_to_id, client_nonce
    ) VALUES (
        v_conv.id, v_uid, v_type, v_content, v_media, p_anime_id, p_reply_to_id, v_nonce
    )
    RETURNING * INTO v_msg;

    UPDATE public.dm_conversations
    SET last_message_id = v_msg.id,
        last_message_at = v_msg.created_at
    WHERE id = v_conv.id;

    -- Restore conversation for recipient if they had deleted it earlier
    UPDATE public.dm_participant_state
    SET deleted_from_inbox_at = NULL
    WHERE conversation_id = v_conv.id AND deleted_from_inbox_at IS NOT NULL;

    -- Advance sender's own read position so own messages are never unread
    UPDATE public.dm_participant_state
    SET last_read_message_id = v_msg.id,
        last_read_at = v_msg.created_at,
        manual_unread = FALSE
    WHERE conversation_id = v_conv.id AND user_id = v_uid;

    -- Coalesced unread-only notification (1 row max per conversation per recipient!)
    SELECT COALESCE(muted_until > NOW(), FALSE) INTO v_peer_muted
    FROM public.dm_participant_state
    WHERE conversation_id = v_conv.id AND user_id = v_peer_id;

    SELECT COALESCE(master_enabled, TRUE) AND COALESCE(notifications_enabled, TRUE) AND COALESCE(messages_enabled, TRUE)
    INTO v_peer_notif_on
    FROM public.user_notification_settings
    WHERE user_id = v_peer_id;

    IF NOT COALESCE(v_peer_muted, FALSE) AND COALESCE(v_peer_notif_on, TRUE) THEN
        SELECT COALESCE(username, 'Someone') INTO v_sender_name FROM public.profiles WHERE id = v_uid;
        v_preview := CASE v_type
            WHEN 'image' THEN CASE WHEN v_content <> '' THEN '📷 ' || left(v_content, 120) ELSE 'Sent an image' END
            WHEN 'gif' THEN 'Sent a GIF'
            WHEN 'anime' THEN 'Shared an anime'
            ELSE left(regexp_replace(v_content, '\[emoji:[^\]]+\]', '✨', 'g'), 140)
        END;
        IF v_preview = '' THEN v_preview := 'Sent a message'; END IF;

        INSERT INTO public.notifications (
            user_id, sender_user_id, title, message, type, is_read, metadata, dedupe_key
        ) VALUES (
            v_peer_id,
            v_uid,
            CASE WHEN v_conv.status = 'pending' THEN 'Message request from ' || v_sender_name ELSE v_sender_name END,
            v_preview,
            'message',
            FALSE,
            jsonb_build_object(
                'kind', CASE WHEN v_conv.status = 'pending' THEN 'dm_request' ELSE 'dm_message' END,
                'conversation_id', v_conv.id,
                'message_id', v_msg.id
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
            'message_type', v_msg.message_type,
            'content', v_msg.content,
            'media_path', v_msg.media_path,
            'anime_id', v_msg.anime_id,
            'reply_to_id', v_msg.reply_to_id,
            'reply_to', v_reply_json,
            'created_at', v_msg.created_at,
            'reactions', '[]'::jsonb
        ),
        'deduplicated', FALSE
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 18. RPC: EDIT / DELETE / PIN / REACT (STRICT OWNER & PARTICIPANT CHECKS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.edit_dm_message(
    p_message_id UUID,
    p_content TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_clean TEXT := trim(COALESCE(p_content, ''));
    v_msg public.dm_messages%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF v_clean = '' OR char_length(v_clean) > 2000 THEN
        RAISE EXCEPTION 'Message must be 1 to 2000 characters';
    END IF;

    UPDATE public.dm_messages
    SET content = v_clean,
        edited_at = NOW()
    WHERE id = p_message_id
      AND sender_id = v_uid
      AND deleted_at IS NULL
    RETURNING * INTO v_msg;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Message not found or you do not have permission to edit it';
    END IF;

    RETURN jsonb_build_object('id', v_msg.id, 'content', v_msg.content, 'edited_at', v_msg.edited_at);
END;
$$;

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

    RETURN jsonb_build_object('id', v_msg.id, 'deleted_at', v_msg.deleted_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_dm_pin(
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

    SELECT m.* INTO v_msg
    FROM public.dm_messages m
    JOIN public.dm_conversations c ON c.id = m.conversation_id
    WHERE m.id = p_message_id
      AND v_uid IN (c.user_a, c.user_b)
      AND m.deleted_at IS NULL;

    IF NOT FOUND THEN RAISE EXCEPTION 'Message not found'; END IF;

    UPDATE public.dm_messages
    SET pinned_at = CASE WHEN pinned_at IS NULL THEN NOW() ELSE NULL END
    WHERE id = v_msg.id
    RETURNING * INTO v_msg;

    RETURN jsonb_build_object('id', v_msg.id, 'pinned_at', v_msg.pinned_at);
END;
$$;

-- Strictly 1 active reaction per (message_id, user_id): update on change, delete on remove
CREATE OR REPLACE FUNCTION public.toggle_dm_reaction(
    p_message_id UUID,
    p_emoji TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_em TEXT := trim(COALESCE(p_emoji, ''));
    v_existing TEXT;
    v_reactions JSONB;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF v_em = '' OR char_length(v_em) > 16 THEN RAISE EXCEPTION 'Invalid reaction'; END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.dm_messages m
        JOIN public.dm_conversations c ON c.id = m.conversation_id
        WHERE m.id = p_message_id
          AND m.deleted_at IS NULL
          AND v_uid IN (c.user_a, c.user_b)
    ) THEN
        RAISE EXCEPTION 'Message not found';
    END IF;

    SELECT emoji INTO v_existing
    FROM public.dm_reactions
    WHERE message_id = p_message_id AND user_id = v_uid;

    IF v_existing = v_em THEN
        DELETE FROM public.dm_reactions WHERE message_id = p_message_id AND user_id = v_uid;
    ELSIF v_existing IS NOT NULL THEN
        UPDATE public.dm_reactions SET emoji = v_em, created_at = NOW()
        WHERE message_id = p_message_id AND user_id = v_uid;
    ELSE
        INSERT INTO public.dm_reactions (message_id, user_id, emoji)
        VALUES (p_message_id, v_uid, v_em);
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'emoji', rg.emoji,
            'count', rg.cnt,
            'reacted', rg.mine,
            'users', rg.user_ids
        ) ORDER BY rg.cnt DESC, rg.emoji ASC
    ), '[]'::jsonb)
    INTO v_reactions
    FROM (
        SELECT emoji, COUNT(*)::int AS cnt, BOOL_OR(user_id = v_uid) AS mine, jsonb_agg(user_id) AS user_ids
        FROM public.dm_reactions
        WHERE message_id = p_message_id
        GROUP BY emoji
    ) rg;

    RETURN jsonb_build_object('message_id', p_message_id, 'reactions', v_reactions);
END;
$$;

-- ----------------------------------------------------------------------------
-- 19. RPC: READ POSITION (1 OVERWRITTEN ROW/MEMBER) & PARTICIPANT SETTINGS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_dm_read(
    p_conversation_id UUID,
    p_last_message_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_target_id UUID;
    v_target_at TIMESTAMPTZ;
    v_cur public.dm_participant_state%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

    SELECT * INTO v_cur
    FROM public.dm_participant_state
    WHERE conversation_id = p_conversation_id AND user_id = v_uid;

    IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;

    IF p_last_message_id IS NOT NULL THEN
        SELECT id, created_at INTO v_target_id, v_target_at
        FROM public.dm_messages
        WHERE id = p_last_message_id AND conversation_id = p_conversation_id;
    ELSE
        SELECT id, created_at INTO v_target_id, v_target_at
        FROM public.dm_messages
        WHERE conversation_id = p_conversation_id
        ORDER BY created_at DESC, id DESC
        LIMIT 1;
    END IF;

    -- Skip redundant write if position hasn't changed
    IF v_cur.last_read_message_id IS DISTINCT FROM v_target_id OR v_cur.manual_unread = TRUE THEN
        UPDATE public.dm_participant_state
        SET last_read_message_id = v_target_id,
            last_read_at = COALESCE(v_target_at, NOW()),
            manual_unread = FALSE
        WHERE conversation_id = p_conversation_id
          AND user_id = v_uid
          AND (
              last_read_at IS NULL
              OR COALESCE(v_target_at, NOW()) >= last_read_at
              OR manual_unread = TRUE
          );
    END IF;

    -- Unread-only notification retention: delete read DM notification row immediately
    DELETE FROM public.notifications
    WHERE user_id = v_uid
      AND type = 'message'
      AND metadata->>'conversation_id' = p_conversation_id::text;

    RETURN jsonb_build_object('ok', TRUE, 'last_read_message_id', v_target_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_dm_participant_state(
    p_conversation_id UUID,
    p_pinned BOOLEAN DEFAULT NULL,
    p_archived BOOLEAN DEFAULT NULL,
    p_mute_minutes INTEGER DEFAULT NULL,
    p_manual_unread BOOLEAN DEFAULT NULL,
    p_delete_from_inbox BOOLEAN DEFAULT NULL,
    p_clear_history BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_row public.dm_participant_state%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

    UPDATE public.dm_participant_state
    SET
        pinned_at = CASE
            WHEN p_pinned IS NULL THEN pinned_at
            WHEN p_pinned THEN COALESCE(pinned_at, NOW())
            ELSE NULL END,
        archived_at = CASE
            WHEN p_archived IS NULL THEN archived_at
            WHEN p_archived THEN COALESCE(archived_at, NOW())
            ELSE NULL END,
        muted_until = CASE
            WHEN p_mute_minutes IS NULL THEN muted_until
            WHEN p_mute_minutes <= 0 THEN NULL
            WHEN p_mute_minutes >= 525600 THEN '2099-12-31T23:59:59Z'::timestamptz
            ELSE NOW() + (p_mute_minutes || ' minutes')::interval END,
        manual_unread = COALESCE(p_manual_unread, manual_unread),
        deleted_from_inbox_at = CASE
            WHEN p_delete_from_inbox IS NULL THEN deleted_from_inbox_at
            WHEN p_delete_from_inbox THEN NOW()
            ELSE NULL END,
        cleared_before_at = CASE
            WHEN COALESCE(p_clear_history, FALSE) THEN NOW()
            ELSE cleared_before_at END
    WHERE conversation_id = p_conversation_id AND user_id = v_uid
    RETURNING * INTO v_row;

    IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;

    RETURN jsonb_build_object(
        'conversation_id', v_row.conversation_id,
        'pinned_at', v_row.pinned_at,
        'archived_at', v_row.archived_at,
        'muted_until', v_row.muted_until,
        'manual_unread', v_row.manual_unread,
        'deleted_from_inbox_at', v_row.deleted_from_inbox_at,
        'cleared_before_at', v_row.cleared_before_at
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 20. RPC: PRESENCE (1 REUSABLE ROW/USER), PRIVACY, BLOCK, REPORT
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_user_presence(
    p_is_online BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_cur public.user_presence%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RETURN; END IF;

    SELECT * INTO v_cur FROM public.user_presence WHERE user_id = v_uid;
    -- Skip redundant writes if status hasn't changed within last 60 seconds
    IF FOUND AND v_cur.is_online = COALESCE(p_is_online, FALSE)
       AND v_cur.last_seen_at > NOW() - INTERVAL '60 seconds' THEN
        RETURN;
    END IF;

    INSERT INTO public.user_presence (user_id, is_online, last_seen_at)
    VALUES (v_uid, COALESCE(p_is_online, FALSE), NOW())
    ON CONFLICT (user_id) DO UPDATE SET
        is_online = EXCLUDED.is_online,
        last_seen_at = EXCLUDED.last_seen_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_dm_privacy_settings()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_ps public.privacy_settings%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    SELECT * INTO v_ps FROM public.privacy_settings WHERE user_id = v_uid;
    RETURN jsonb_build_object(
        'dm_permission', COALESCE(v_ps.dm_permission, 'everyone'),
        'show_online_status', COALESCE(v_ps.show_online_status, TRUE),
        'show_last_seen', COALESCE(v_ps.show_last_seen, TRUE),
        'show_read_receipts', COALESCE(v_ps.show_read_receipts, TRUE),
        'show_typing_indicator', COALESCE(v_ps.show_typing_indicator, TRUE)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_dm_privacy_settings(
    p_dm_permission TEXT DEFAULT NULL,
    p_show_online_status BOOLEAN DEFAULT NULL,
    p_show_last_seen BOOLEAN DEFAULT NULL,
    p_show_read_receipts BOOLEAN DEFAULT NULL,
    p_show_typing_indicator BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_perm TEXT := NULLIF(lower(trim(COALESCE(p_dm_permission, ''))), '');
    v_ps public.privacy_settings%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF v_perm IS NOT NULL AND v_perm NOT IN ('everyone', 'requests', 'none') THEN
        RAISE EXCEPTION 'Invalid DM permission';
    END IF;

    INSERT INTO public.privacy_settings (
        user_id, dm_permission, show_online_status, show_last_seen, show_read_receipts, show_typing_indicator
    ) VALUES (
        v_uid,
        COALESCE(v_perm, 'everyone'),
        COALESCE(p_show_online_status, TRUE),
        COALESCE(p_show_last_seen, TRUE),
        COALESCE(p_show_read_receipts, TRUE),
        COALESCE(p_show_typing_indicator, TRUE)
    )
    ON CONFLICT (user_id) DO UPDATE SET
        dm_permission = COALESCE(v_perm, privacy_settings.dm_permission),
        show_online_status = COALESCE(p_show_online_status, privacy_settings.show_online_status),
        show_last_seen = COALESCE(p_show_last_seen, privacy_settings.show_last_seen),
        show_read_receipts = COALESCE(p_show_read_receipts, privacy_settings.show_read_receipts),
        show_typing_indicator = COALESCE(p_show_typing_indicator, privacy_settings.show_typing_indicator),
        updated_at = NOW()
    RETURNING * INTO v_ps;

    RETURN jsonb_build_object(
        'dm_permission', v_ps.dm_permission,
        'show_online_status', v_ps.show_online_status,
        'show_last_seen', v_ps.show_last_seen,
        'show_read_receipts', v_ps.show_read_receipts,
        'show_typing_indicator', v_ps.show_typing_indicator
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.report_dm(
    p_reported_user_id UUID,
    p_message_id UUID DEFAULT NULL,
    p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_reason TEXT := trim(COALESCE(p_reason, ''));
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    IF p_reported_user_id IS NULL OR p_reported_user_id = v_uid THEN
        RAISE EXCEPTION 'Invalid report target';
    END IF;
    IF char_length(v_reason) < 2 OR char_length(v_reason) > 300 THEN
        RAISE EXCEPTION 'Provide a short reason (2–300 characters)';
    END IF;

    INSERT INTO public.dm_reports (reporter_id, reported_user_id, message_id, reason)
    VALUES (v_uid, p_reported_user_id, p_message_id, v_reason)
    ON CONFLICT DO NOTHING;

    RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- ----------------------------------------------------------------------------
-- 21. RPC: AUTOMATIC CHARACTER EMOJI FOLDER DISCOVERY (`emoji/<character>/`)
--     Zero hardcoding! Discovers EVERY subfolder under `emoji/` across existing
--     Storage buckets and returns ONE deterministic representative per folder.
--     No character names, folder labels, or counts required by the UI.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_emoji_character_folders()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
    v_folders JSONB := '[]'::jsonb;
BEGIN
    WITH candidates AS (
        SELECT
            o.bucket_id,
            o.name,
            CASE
                WHEN o.name ~* '^emoji/[^/]+/[^/]+$' THEN regexp_replace(o.name, '^emoji/([^/]+)/.*$', '\1')
                ELSE regexp_replace(o.name, '^([^/]+)/.*$', '\1')
            END AS folder_seg,
            lower(regexp_replace(o.name, '^.*/', '')) AS file_lower,
            lower(COALESCE(substring(o.name FROM '\.([^.]+)$'), '')) AS ext
        FROM storage.objects o
        WHERE (
            o.name ~* '^emoji/[^/]+/[^/]+$'
            OR (lower(o.bucket_id) = 'emoji' AND o.name ~ '^[^/]+/[^/]+$')
        )
          AND o.name NOT LIKE '%/.%'
          AND right(o.name, 1) <> '/'
          AND lower(COALESCE(substring(o.name FROM '\.([^.]+)$'), '')) IN ('webp', 'png', 'gif', 'jpg', 'jpeg', 'apng')
    ),
    ranked AS (
        SELECT
            bucket_id,
            folder_seg,
            name AS rep_path,
            ext,
            ROW_NUMBER() OVER (
                PARTITION BY bucket_id, folder_seg
                ORDER BY
                    CASE
                        WHEN file_lower ~ '^(cover|main|icon|default|rep|avatar|thumb|preview)\.' THEN 0
                        WHEN file_lower ~ '^(0?1|a)\.' THEN 1
                        ELSE 2
                    END,
                    name ASC
            ) AS rn
        FROM candidates
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'folder_key', md5(bucket_id || ':' || folder_seg),
                'bucket_name', bucket_id,
                'rep_id', public._emoji_slug_from_path(rep_path),
                'rep_path', rep_path,
                'mime_type', CASE ext
                    WHEN 'gif' THEN 'image/gif'
                    WHEN 'webp' THEN 'image/webp'
                    WHEN 'png' THEN 'image/png'
                    WHEN 'apng' THEN 'image/apng'
                    ELSE 'image/jpeg'
                END
            )
            ORDER BY folder_seg ASC
        ),
        '[]'::jsonb
    )
    INTO v_folders
    FROM ranked
    WHERE rn = 1;

    RETURN jsonb_build_object('folders', v_folders);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_emoji_folder_items(
    p_folder_key TEXT,
    p_bucket_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
    v_items JSONB := '[]'::jsonb;
BEGIN
    IF p_folder_key IS NULL OR trim(p_folder_key) = '' THEN
        RETURN jsonb_build_object('emojis', '[]'::jsonb);
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', COALESCE(ce.id, public._emoji_slug_from_path(o.name)),
                'bucket_name', o.bucket_id,
                'storage_path', o.name,
                'file_name', regexp_replace(o.name, '^.*/', ''),
                'mime_type', CASE lower(COALESCE(substring(o.name FROM '\.([^.]+)$'), ''))
                    WHEN 'gif' THEN 'image/gif'
                    WHEN 'webp' THEN 'image/webp'
                    WHEN 'png' THEN 'image/png'
                    WHEN 'apng' THEN 'image/apng'
                    ELSE 'image/jpeg'
                END
            )
            ORDER BY o.name ASC
        ),
        '[]'::jsonb
    )
    INTO v_items
    FROM storage.objects o
    LEFT JOIN public.community_emojis ce
        ON ce.bucket_name = o.bucket_id AND ce.storage_path = o.name
    WHERE (p_bucket_name IS NULL OR o.bucket_id = p_bucket_name)
      AND (
          o.name ~* '^emoji/[^/]+/[^/]+$'
          OR (lower(o.bucket_id) = 'emoji' AND o.name ~ '^[^/]+/[^/]+$')
      )
      AND o.name NOT LIKE '%/.%'
      AND right(o.name, 1) <> '/'
      AND md5(o.bucket_id || ':' || (
          CASE
              WHEN o.name ~* '^emoji/[^/]+/[^/]+$' THEN regexp_replace(o.name, '^emoji/([^/]+)/.*$', '\1')
              ELSE regexp_replace(o.name, '^([^/]+)/.*$', '\1')
          END
      )) = p_folder_key
      AND lower(COALESCE(substring(o.name FROM '\.([^.]+)$'), '')) IN ('webp', 'png', 'gif', 'jpg', 'jpeg', 'apng');

    RETURN jsonb_build_object('emojis', v_items);
END;
$$;

-- ----------------------------------------------------------------------------
-- 22. RPC: LIGHTWEIGHT CLEANUP (EXPIRED REQUESTS & OLD UNREAD DM ALERTS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_expired_dm_data()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_del_reqs INTEGER := 0;
    v_del_notifs INTEGER := 0;
BEGIN
    DELETE FROM public.dm_conversations
    WHERE status = 'pending'
      AND request_expires_at IS NOT NULL
      AND request_expires_at < NOW();
    GET DIAGNOSTICS v_del_reqs = ROW_COUNT;

    DELETE FROM public.notifications
    WHERE type = 'message'
      AND metadata->>'kind' IN ('dm_message', 'dm_request')
      AND (is_read = TRUE OR created_at < NOW() - INTERVAL '30 days');
    GET DIAGNOSTICS v_del_notifs = ROW_COUNT;

    RETURN jsonb_build_object(
        'expired_requests_deleted', v_del_reqs,
        'expired_notifications_deleted', v_del_notifs
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 23. GRANTS (LEAST PRIVILEGE)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._dm_is_blocked(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._dm_peer_presence(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cleanup_expired_dm_data() FROM PUBLIC;

GRANT SELECT ON public.dm_conversations, public.dm_messages, public.dm_reactions, public.user_presence TO authenticated;
GRANT SELECT, UPDATE ON public.dm_participant_state TO authenticated;
GRANT SELECT, INSERT ON public.dm_reports TO authenticated;

GRANT EXECUTE ON FUNCTION public.search_dm_users(TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.open_or_create_dm(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_dm_request(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_inbox(BOOLEAN, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_messages(UUID, INTEGER, TIMESTAMPTZ, UUID, TEXT, TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_dm_message(UUID, TEXT, TEXT, TEXT, INTEGER, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_dm_message(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_dm_message(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_dm_pin(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_dm_reaction(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_dm_read(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_dm_participant_state(UUID, BOOLEAN, BOOLEAN, INTEGER, BOOLEAN, BOOLEAN, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_user_presence(BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dm_privacy_settings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_dm_privacy_settings(TEXT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_dm(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_emoji_character_folders() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_emoji_folder_items(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_dm_data() TO service_role;


-- ============================================================================
-- ANIME UNIVERSE — Custom Profile Picture (PFP) System
-- - Single public bucket: `profile-pictures` (512x512 WebP only, max 512 KB)
-- - Single metadata table: `public.user_pfps` (max 3 records per user)
-- - Reuses existing `public.profiles.avatar_url` column (no binary data in DB)
-- - Strict UUID-based ownership RLS on both Storage and `public.user_pfps`
-- - Safe transactional helper RPCs (service_role only) + account deletion sync
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. STORAGE BUCKET: `profile-pictures`
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
        'profile-pictures',
        'profile-pictures',
        TRUE,
        524288, -- 512 KB hard server limit (client compresses 512x512 WebP to ~50-150 KB)
        ARRAY['image/webp']
    )
    ON CONFLICT (id) DO UPDATE
        SET public = TRUE,
            file_size_limit = EXCLUDED.file_size_limit,
            allowed_mime_types = EXCLUDED.allowed_mime_types;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping profile-pictures bucket creation (create public bucket profile-pictures in Supabase Storage UI if needed).';
END $$;

-- Storage RLS Policies: strict UUID folder isolation (`<auth.uid()>/pfp_<id>.webp`)
DO $$
BEGIN
    DROP POLICY IF EXISTS profile_pictures_public_read ON storage.objects;
    CREATE POLICY profile_pictures_public_read ON storage.objects
        FOR SELECT USING (bucket_id = 'profile-pictures');

    DROP POLICY IF EXISTS profile_pictures_owner_insert ON storage.objects;
    CREATE POLICY profile_pictures_owner_insert ON storage.objects
        FOR INSERT WITH CHECK (
            bucket_id = 'profile-pictures'
            AND auth.uid() IS NOT NULL
            AND (storage.foldername(name))[1] = auth.uid()::text
            AND name ~ ('^' || auth.uid()::text || '/pfp_[A-Za-z0-9_-]{8,64}\.webp$')
        );

    DROP POLICY IF EXISTS profile_pictures_owner_delete ON storage.objects;
    CREATE POLICY profile_pictures_owner_delete ON storage.objects
        FOR DELETE USING (
            bucket_id = 'profile-pictures'
            AND auth.uid() IS NOT NULL
            AND (storage.foldername(name))[1] = auth.uid()::text
        );
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping profile-pictures storage policies (apply via Supabase Storage UI if needed).';
END $$;

-- Note: No UPDATE policy — PFPs always use unique filenames to prevent cache staleness
-- and prevent accidental overwrite of another object.

-- ----------------------------------------------------------------------------
-- 2. TABLE: `public.user_pfps` (Paths & Metadata Only — NO binary image data)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_pfps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL UNIQUE,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT user_pfps_path_format CHECK (
        storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/pfp_[A-Za-z0-9_-]{8,64}\.webp$'
    ),
    CONSTRAINT user_pfps_owner_folder CHECK (
        split_part(storage_path, '/', 1) = user_id::text
    )
);

-- Indexes for fast per-user history & single current PFP guarantee
CREATE INDEX IF NOT EXISTS idx_user_pfps_user_created
    ON public.user_pfps (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_pfps_single_current
    ON public.user_pfps (user_id)
    WHERE is_current = TRUE;

-- Row Level Security (strict ownership via Supabase Auth UUID)
ALTER TABLE public.user_pfps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_pfps_select_own ON public.user_pfps;
CREATE POLICY user_pfps_select_own ON public.user_pfps
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS user_pfps_insert_own ON public.user_pfps;
CREATE POLICY user_pfps_insert_own ON public.user_pfps
    FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS user_pfps_update_own ON public.user_pfps;
CREATE POLICY user_pfps_update_own ON public.user_pfps
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS user_pfps_delete_own ON public.user_pfps;
CREATE POLICY user_pfps_delete_own ON public.user_pfps
    FOR DELETE USING (auth.uid() = user_id);

-- Backstop trigger: enforce max 3 saved PFPs per user on direct client inserts.
-- Service-role operations (via `manage-pfp` Edge Function) rotate the 4th atomically
-- so the oldest object is deleted from Storage right after the new row commits.
CREATE OR REPLACE FUNCTION public.enforce_user_pfps_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT := COALESCE(auth.role(), current_setting('request.jwt.claim.role', true), '');
    v_count INTEGER;
BEGIN
    IF v_role = 'service_role' THEN
        RETURN NEW;
    END IF;

    SELECT COUNT(*) INTO v_count
    FROM public.user_pfps
    WHERE user_id = NEW.user_id;

    IF v_count >= 3 THEN
        RAISE EXCEPTION 'Maximum of 3 saved profile pictures per user. Use the PFP manager to replace the oldest picture.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_user_pfps_limit ON public.user_pfps;
CREATE TRIGGER trg_enforce_user_pfps_limit
    BEFORE INSERT ON public.user_pfps
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_user_pfps_limit();

-- ----------------------------------------------------------------------------
-- 3. TRANSACTIONAL HELPER RPC: `commit_user_pfp` (service_role ONLY)
-- Atomically marks old rows non-current, inserts the new current row, and
-- returns overflow rows (beyond the newest 3) so the Edge Function can delete
-- their actual Storage objects & DB records safely.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_user_pfp(
    p_user_id UUID,
    p_storage_path TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_new_row public.user_pfps%ROWTYPE;
    v_overflow JSONB;
BEGIN
    IF p_user_id IS NULL OR COALESCE(trim(p_storage_path), '') = '' THEN
        RAISE EXCEPTION 'user_id and storage_path are required';
    END IF;

    IF split_part(p_storage_path, '/', 1) <> p_user_id::text THEN
        RAISE EXCEPTION 'storage_path does not belong to the authenticated user';
    END IF;

    UPDATE public.user_pfps
    SET is_current = FALSE
    WHERE user_id = p_user_id AND is_current = TRUE;

    INSERT INTO public.user_pfps (user_id, storage_path, is_current)
    VALUES (p_user_id, p_storage_path, TRUE)
    RETURNING * INTO v_new_row;

    -- Identify oldest non-current records exceeding max 3
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', sub.id,
                'storage_path', sub.storage_path,
                'created_at', sub.created_at
            )
            ORDER BY sub.created_at ASC
        ),
        '[]'::jsonb
    )
    INTO v_overflow
    FROM (
        SELECT id, storage_path, created_at
        FROM public.user_pfps
        WHERE user_id = p_user_id
          AND id <> v_new_row.id
        ORDER BY created_at DESC, id DESC
        OFFSET 2
    ) sub;

    RETURN jsonb_build_object(
        'new_pfp', jsonb_build_object(
            'id', v_new_row.id,
            'user_id', v_new_row.user_id,
            'storage_path', v_new_row.storage_path,
            'is_current', v_new_row.is_current,
            'created_at', v_new_row.created_at
        ),
        'overflow', v_overflow
    );
END;
$$;

ALTER FUNCTION public.commit_user_pfp(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.commit_user_pfp(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_user_pfp(UUID, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. UPDATE `delete_my_account()` TO CLEAN `profile-pictures` & `user_pfps`
-- (Fallback RPC matching `supabase/functions/delete-account/index.ts`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, storage
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_email TEXT;
    v_username TEXT;
    v_email_hash TEXT;
    v_auth_deleted BOOLEAN := FALSE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_user_id;
    SELECT p.username INTO v_username FROM public.profiles p WHERE p.id = v_user_id;

    DELETE FROM public.deleted_account_cooldowns
    WHERE email_available_at <= NOW() AND username_available_at <= NOW();

    IF COALESCE(trim(v_email), '') <> '' THEN
        v_email_hash := encode(digest(lower(trim(v_email)), 'sha256'), 'hex');
        DELETE FROM public.deleted_account_cooldowns WHERE email_hash = v_email_hash;
        IF v_username IS NOT NULL AND trim(v_username) <> '' THEN
            DELETE FROM public.deleted_account_cooldowns WHERE username_lower = lower(trim(v_username));
        END IF;

        INSERT INTO public.deleted_account_cooldowns (
            email_hash,
            email_available_at,
            username_lower,
            username_available_at,
            deleted_user_id
        ) VALUES (
            v_email_hash,
            NOW() + INTERVAL '5 minutes',
            CASE
                WHEN v_username IS NOT NULL AND lower(trim(v_username)) NOT LIKE 'traveler_%'
                THEN lower(trim(v_username))
                ELSE NULL
            END,
            NOW() + INTERVAL '24 hours',
            v_user_id
        );
    END IF;

    -- Delete user storage objects in both legacy `avatars` and new `profile-pictures` buckets
    BEGIN
        DELETE FROM storage.objects
        WHERE bucket_id IN ('avatars', 'profile-pictures')
          AND (
              (storage.foldername(name))[1] = v_user_id::text
              OR owner = v_user_id
              OR owner_id = v_user_id::text
          );
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    -- Delete user PFP history rows
    IF to_regclass('public.user_pfps') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.user_pfps WHERE user_id = $1' USING v_user_id;
    END IF;

    DELETE FROM public.collection_anime ca
    USING public.collections c
    WHERE ca.collection_id = c.id AND c.creator_id = v_user_id;

    IF to_regclass('public.content_mentions') IS NOT NULL THEN
        IF to_regclass('public.anime_comments') IS NOT NULL THEN
            EXECUTE 'DELETE FROM public.content_mentions cm USING public.anime_comments ac WHERE cm.content_type = ''comment'' AND cm.content_id = ac.id AND ac.user_id = $1' USING v_user_id;
        END IF;
        IF to_regclass('public.comment_replies') IS NOT NULL THEN
            EXECUTE 'DELETE FROM public.content_mentions cm USING public.comment_replies cr WHERE cm.content_type = ''reply'' AND cm.content_id = cr.id AND cr.user_id = $1' USING v_user_id;
        END IF;
        EXECUTE 'DELETE FROM public.content_mentions WHERE mentioned_user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.comment_replies') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.comment_replies WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.anime_comments') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.anime_comments WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.community_note_likes') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.community_note_likes WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.review_likes') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.review_likes WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.community_notes') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.community_notes WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.home_tracking') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.home_tracking WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.notifications') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.notifications WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.user_devices') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.user_devices WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.user_notification_settings') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.user_notification_settings WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.user_notifications') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.user_notifications WHERE recipient_user_id = $1' USING v_user_id;
    END IF;

    DELETE FROM public.collections WHERE creator_id = v_user_id;
    DELETE FROM public.user_anime WHERE user_id = v_user_id;
    DELETE FROM public.privacy_settings WHERE user_id = v_user_id;
    DELETE FROM public.community_members WHERE user_id = v_user_id;
    IF to_regclass('public.user_push_tokens') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.user_push_tokens WHERE user_id = $1' USING v_user_id;
    END IF;
    IF to_regclass('public.yuki_user_memory') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.yuki_user_memory WHERE user_id = $1' USING v_user_id;
    END IF;
    UPDATE public.invitations SET created_by = NULL WHERE created_by = v_user_id;
    DELETE FROM public.profiles WHERE id = v_user_id;

    DELETE FROM auth.users WHERE id = v_user_id;
    v_auth_deleted := NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_id);

    RETURN jsonb_build_object(
        'deleted', TRUE,
        'auth_deleted', v_auth_deleted,
        'user_id', v_user_id,
        'email_cooldown_minutes', 5,
        'username_cooldown_hours', 24
    );
END;
$$;

ALTER FUNCTION public.delete_my_account() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;

NOTIFY pgrst, 'reload schema';
