-- ============================================================================
-- ANIME UNIVERSE — Unified Feed Experience (Reels + Global Feed Chat)
-- Migration: 20261205_unified_feed_reels_and_global_chat.sql
-- Completely separate from existing anime_comments / anime-specific chats.
-- Safe, idempotent, non-destructive forward migration with strict RLS.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. FEED REELS METADATA POOL (Rolling ~500 embeddable YouTube anime videos)
--    Written ONLY by backend service_role (Supabase Edge Function: feed-reels-discovery).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feed_reels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    youtube_id TEXT NOT NULL UNIQUE CHECK (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 240),
    channel_title TEXT NOT NULL DEFAULT 'YouTube' CHECK (char_length(trim(channel_title)) BETWEEN 1 AND 140),
    channel_id TEXT DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'anime_edit'
        CHECK (category IN (
            'anime_edit', 'donghua_edit', 'amv', 'music_edit',
            'phonk_edit', 'recent', 'classic', 'popular', 'multilingual'
        )),
    language TEXT NOT NULL DEFAULT 'en' CHECK (char_length(trim(language)) BETWEEN 2 AND 16),
    duration_seconds INTEGER CHECK (duration_seconds IS NULL OR (duration_seconds > 0 AND duration_seconds <= 240)),
    source_query TEXT DEFAULT '',
    published_at TIMESTAMPTZ,
    discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    unavailable_reports INTEGER NOT NULL DEFAULT 0 CHECK (unavailable_reports >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_reels_available_discovered
    ON public.feed_reels (is_available, discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_feed_reels_category_discovered
    ON public.feed_reels (category, discovered_at DESC)
    WHERE is_available = TRUE;

-- 1b. Discovery execution & quota audit log (strictly service_role managed)
CREATE TABLE IF NOT EXISTS public.feed_discovery_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trigger_source TEXT NOT NULL DEFAULT 'auto',
    triggered_by UUID DEFAULT NULL,
    category TEXT NOT NULL DEFAULT 'all',
    status TEXT NOT NULL DEFAULT 'ok',
    queries_run INTEGER NOT NULL DEFAULT 0,
    candidates_found INTEGER NOT NULL DEFAULT 0,
    verified_upserted INTEGER NOT NULL DEFAULT 0,
    quota_exhausted BOOLEAN NOT NULL DEFAULT FALSE,
    error_detail TEXT DEFAULT NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_discovery_logs_started
    ON public.feed_discovery_logs (started_at DESC);

-- ----------------------------------------------------------------------------
-- 2. GLOBAL FEED CHAT MESSAGES (Completely independent from anime_comments)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feed_chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    content TEXT NOT NULL DEFAULT '' CHECK (char_length(content) <= 2000),
    reply_to JSONB DEFAULT NULL,
    shared_reel JSONB DEFAULT NULL,
    mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
    client_nonce TEXT DEFAULT NULL CHECK (client_nonce IS NULL OR char_length(client_nonce) BETWEEN 8 AND 80),
    edited_at TIMESTAMPTZ DEFAULT NULL,
    deleted_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT feed_chat_message_not_empty CHECK (
        deleted_at IS NOT NULL
        OR char_length(trim(content)) >= 1
        OR shared_reel IS NOT NULL
    )
);

ALTER TABLE public.feed_chat_messages
    ADD COLUMN IF NOT EXISTS mentions JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_feed_chat_messages_created_desc
    ON public.feed_chat_messages (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_feed_chat_messages_user_created
    ON public.feed_chat_messages (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_feed_chat_messages_user_nonce_unique
    ON public.feed_chat_messages (user_id, client_nonce)
    WHERE client_nonce IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. FEED CHAT REACTIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feed_chat_reactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES public.feed_chat_messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL CHECK (char_length(trim(emoji)) BETWEEN 1 AND 16),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT unique_feed_chat_reaction UNIQUE (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_feed_chat_reactions_message
    ON public.feed_chat_reactions (message_id);

-- ----------------------------------------------------------------------------
-- 4. FEED CHAT UNREAD / READ STATE
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feed_chat_read_state (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    last_read_message_id UUID REFERENCES public.feed_chat_messages(id) ON DELETE SET NULL,
    last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 5. COMMUNITY SAFETY: USER BLOCKING & SPAM REPORTING
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feed_chat_blocks (
    blocker_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    blocked_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_user_id),
    CONSTRAINT feed_chat_no_self_block CHECK (blocker_id <> blocked_user_id)
);

CREATE TABLE IF NOT EXISTS public.feed_chat_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES public.feed_chat_messages(id) ON DELETE CASCADE,
    reporter_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 2 AND 300),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT unique_feed_chat_report_per_user UNIQUE (message_id, reporter_id)
);

CREATE INDEX IF NOT EXISTS idx_feed_chat_reports_status
    ON public.feed_chat_reports (status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. UPDATED_AT TRIGGER & REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_feed_chat_messages_updated_at ON public.feed_chat_messages;
CREATE TRIGGER trg_feed_chat_messages_updated_at
    BEFORE UPDATE ON public.feed_chat_messages
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_feed_chat_read_state_updated_at ON public.feed_chat_read_state;
CREATE TRIGGER trg_feed_chat_read_state_updated_at
    BEFORE UPDATE ON public.feed_chat_read_state
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.feed_chat_messages REPLICA IDENTITY FULL;
ALTER TABLE public.feed_chat_reactions REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.feed_chat_messages;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.feed_chat_reactions;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. ROW-LEVEL SECURITY (RLS) POLICIES
-- ----------------------------------------------------------------------------
ALTER TABLE public.feed_reels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_discovery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_chat_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_chat_read_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_chat_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_chat_reports ENABLE ROW LEVEL SECURITY;

-- 7.1 feed_reels: readable by authenticated & anon (browse reels), mutations restricted to service_role only
DROP POLICY IF EXISTS feed_reels_select_all ON public.feed_reels;
CREATE POLICY feed_reels_select_all ON public.feed_reels
    FOR SELECT USING (is_available = TRUE);

DROP POLICY IF EXISTS feed_discovery_logs_service_only ON public.feed_discovery_logs;
CREATE POLICY feed_discovery_logs_service_only ON public.feed_discovery_logs
    FOR ALL USING (FALSE) WITH CHECK (FALSE);

-- 7.2 feed_chat_messages: signed-in users can read non-blocked messages; write via RPC or own-row checks
DROP POLICY IF EXISTS feed_chat_messages_select_auth ON public.feed_chat_messages;
CREATE POLICY feed_chat_messages_select_auth ON public.feed_chat_messages
    FOR SELECT TO authenticated
    USING (
        auth.uid() IS NOT NULL
        AND NOT EXISTS (
            SELECT 1 FROM public.feed_chat_blocks b
            WHERE b.blocker_id = auth.uid()
              AND b.blocked_user_id = feed_chat_messages.user_id
        )
    );

DROP POLICY IF EXISTS feed_chat_messages_insert_own ON public.feed_chat_messages;
CREATE POLICY feed_chat_messages_insert_own ON public.feed_chat_messages
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS feed_chat_messages_update_own_or_admin ON public.feed_chat_messages;
CREATE POLICY feed_chat_messages_update_own_or_admin ON public.feed_chat_messages
    FOR UPDATE TO authenticated
    USING (auth.uid() = user_id OR public.is_community_admin(auth.uid()))
    WITH CHECK (auth.uid() = user_id OR public.is_community_admin(auth.uid()));

DROP POLICY IF EXISTS feed_chat_messages_delete_own_or_admin ON public.feed_chat_messages;
CREATE POLICY feed_chat_messages_delete_own_or_admin ON public.feed_chat_messages
    FOR DELETE TO authenticated
    USING (auth.uid() = user_id OR public.is_community_admin(auth.uid()));

-- 7.3 feed_chat_reactions
DROP POLICY IF EXISTS feed_chat_reactions_select_auth ON public.feed_chat_reactions;
CREATE POLICY feed_chat_reactions_select_auth ON public.feed_chat_reactions
    FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS feed_chat_reactions_insert_own ON public.feed_chat_reactions;
CREATE POLICY feed_chat_reactions_insert_own ON public.feed_chat_reactions
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS feed_chat_reactions_delete_own ON public.feed_chat_reactions;
CREATE POLICY feed_chat_reactions_delete_own ON public.feed_chat_reactions
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- 7.4 feed_chat_read_state (strictly self-owned)
DROP POLICY IF EXISTS feed_chat_read_state_own ON public.feed_chat_read_state;
CREATE POLICY feed_chat_read_state_own ON public.feed_chat_read_state
    FOR ALL TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- 7.5 feed_chat_blocks (strictly self-owned)
DROP POLICY IF EXISTS feed_chat_blocks_own ON public.feed_chat_blocks;
CREATE POLICY feed_chat_blocks_own ON public.feed_chat_blocks
    FOR ALL TO authenticated
    USING (auth.uid() = blocker_id)
    WITH CHECK (auth.uid() = blocker_id);

-- 7.6 feed_chat_reports (reporters can insert & view own; admins can view & update all)
DROP POLICY IF EXISTS feed_chat_reports_select ON public.feed_chat_reports;
CREATE POLICY feed_chat_reports_select ON public.feed_chat_reports
    FOR SELECT TO authenticated
    USING (auth.uid() = reporter_id OR public.is_community_admin(auth.uid()));

DROP POLICY IF EXISTS feed_chat_reports_insert_own ON public.feed_chat_reports;
CREATE POLICY feed_chat_reports_insert_own ON public.feed_chat_reports
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = reporter_id);

DROP POLICY IF EXISTS feed_chat_reports_admin_update ON public.feed_chat_reports;
CREATE POLICY feed_chat_reports_admin_update ON public.feed_chat_reports
    FOR UPDATE TO authenticated
    USING (public.is_community_admin(auth.uid()))
    WITH CHECK (public.is_community_admin(auth.uid()));

-- ----------------------------------------------------------------------------
-- 8. SECURE SERVER-SIDE RPCs
-- ----------------------------------------------------------------------------

-- 8.1 Paginated Reels Feed (Fast, lightweight metadata)
CREATE OR REPLACE FUNCTION public.get_feed_reels_page(
    p_limit INTEGER DEFAULT 15,
    p_offset INTEGER DEFAULT 0,
    p_category TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 40);
    v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
    v_cat TEXT := NULLIF(lower(trim(COALESCE(p_category, ''))), '');
    v_total INTEGER;
    v_pool_total INTEGER;
    v_items JSONB;
BEGIN
    SELECT COUNT(*)::INTEGER INTO v_pool_total
    FROM public.feed_reels r
    WHERE r.is_available = TRUE;

    SELECT COUNT(*)::INTEGER INTO v_total
    FROM public.feed_reels r
    WHERE r.is_available = TRUE
      AND (v_cat IS NULL OR v_cat = 'all' OR r.category = v_cat);

    SELECT COALESCE(jsonb_agg(row_obj ORDER BY ord_idx), '[]'::jsonb)
    INTO v_items
    FROM (
        SELECT
            ROW_NUMBER() OVER (ORDER BY r.discovered_at DESC, r.id DESC) AS ord_idx,
            jsonb_build_object(
                'id', r.id,
                'youtube_id', r.youtube_id,
                'title', r.title,
                'channel_title', r.channel_title,
                'channel_id', r.channel_id,
                'thumbnail_url', r.thumbnail_url,
                'category', r.category,
                'language', r.language,
                'duration_seconds', r.duration_seconds,
                'published_at', r.published_at,
                'discovered_at', r.discovered_at,
                'is_available', r.is_available
            ) AS row_obj
        FROM public.feed_reels r
        WHERE r.is_available = TRUE
          AND (v_cat IS NULL OR v_cat = 'all' OR r.category = v_cat)
        ORDER BY r.discovered_at DESC, r.id DESC
        LIMIT v_limit OFFSET v_offset
    ) sub;

    RETURN jsonb_build_object(
        'items', v_items,
        'total', v_total,
        'pool_total', v_pool_total,
        'has_more', (v_offset + v_limit) < v_total
    );
END;
$$;

-- 8.2 Report unavailable video from player error (thresholded to prevent single-user griefing)
CREATE OR REPLACE FUNCTION public.mark_feed_reel_unavailable(p_youtube_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_yt TEXT := trim(COALESCE(p_youtube_id, ''));
    v_reports INTEGER := 0;
    v_avail BOOLEAN := TRUE;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('ok', FALSE, 'reason', 'auth_required');
    END IF;
    IF v_yt !~ '^[A-Za-z0-9_-]{11}$' THEN
        RETURN jsonb_build_object('ok', FALSE, 'reason', 'invalid_id');
    END IF;

    UPDATE public.feed_reels
    SET unavailable_reports = unavailable_reports + 1,
        is_available = CASE WHEN unavailable_reports + 1 >= 2 THEN FALSE ELSE is_available END,
        last_verified_at = NOW()
    WHERE youtube_id = v_yt
    RETURNING unavailable_reports, is_available INTO v_reports, v_avail;

    RETURN jsonb_build_object('ok', TRUE, 'reports', COALESCE(v_reports, 0), 'is_available', COALESCE(v_avail, FALSE));
END;
$$;

-- 8.3 Prune rolling Reels pool to ~500 videos (service_role / Cron only)
CREATE OR REPLACE FUNCTION public.prune_feed_reels_pool(p_max_pool INTEGER DEFAULT 500)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_cap INTEGER := LEAST(GREATEST(COALESCE(p_max_pool, 500), 50), 1000);
    v_deleted INTEGER := 0;
BEGIN
    -- First remove permanently unavailable reels older than 24h
    DELETE FROM public.feed_reels
    WHERE is_available = FALSE
      AND last_verified_at < NOW() - INTERVAL '24 hours';

    -- Trim oldest entries beyond rolling pool cap
    WITH ranked AS (
        SELECT id
        FROM public.feed_reels
        WHERE is_available = TRUE
        ORDER BY discovered_at DESC, id DESC
        OFFSET v_cap
    )
    DELETE FROM public.feed_reels
    WHERE id IN (SELECT id FROM ranked);

    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
END;
$$;

-- 8.4 Send Global Feed Chat Message (rate-limited, deduplicated, server-validated, mentions & notifications)
DROP FUNCTION IF EXISTS public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[]);

CREATE OR REPLACE FUNCTION public.send_feed_chat_message(
    p_content TEXT DEFAULT '',
    p_reply_to JSONB DEFAULT NULL,
    p_shared_reel JSONB DEFAULT NULL,
    p_client_nonce TEXT DEFAULT NULL,
    p_tagged_user_ids UUID[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_clean TEXT := trim(COALESCE(p_content, ''));
    v_nonce TEXT := NULLIF(trim(COALESCE(p_client_nonce, '')), '');
    v_recent_count INTEGER := 0;
    v_username TEXT;
    v_avatar_key TEXT;
    v_avatar_url TEXT;
    v_avatar_frame TEXT;
    v_comment_dec TEXT;
    v_author_xp INTEGER := 0;
    v_reply_clean JSONB := NULL;
    v_ref_id UUID := NULL;
    v_ref_author_id UUID := NULL;
    v_ref_sender TEXT := NULL;
    v_ref_preview TEXT := NULL;
    v_ref_dec TEXT := NULL;
    v_ref_sticker TEXT := NULL;
    v_ref_has_reel BOOLEAN := FALSE;
    v_sticker_match TEXT[];
    v_reel_clean JSONB := NULL;
    v_yt_id TEXT := NULL;
    v_reel_title TEXT := NULL;
    v_reel_channel TEXT := NULL;
    v_reel_thumb TEXT := NULL;
    v_reel_category TEXT := NULL;
    v_mentions_json JSONB := '[]'::jsonb;
    v_mention_ids UUID[] := ARRAY[]::UUID[];
    v_mention_rec RECORD;
    v_preview_text TEXT := '';
    v_existing public.feed_chat_messages%ROWTYPE;
    v_row public.feed_chat_messages%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to chat in Feed Chat.';
    END IF;

    -- Idempotent duplicate submission check via client_nonce
    IF v_nonce IS NOT NULL AND char_length(v_nonce) BETWEEN 8 AND 80 THEN
        SELECT * INTO v_existing
        FROM public.feed_chat_messages
        WHERE user_id = v_uid AND client_nonce = v_nonce
        LIMIT 1;

        IF FOUND THEN
            SELECT p.username, COALESCE(NULLIF(p.avatar_key, ''), 'avatar_1'), p.avatar_url, p.avatar_frame, p.comment_decoration_id
            INTO v_username, v_avatar_key, v_avatar_url, v_avatar_frame, v_comment_dec
            FROM public.profiles p WHERE p.id = v_uid;

            RETURN jsonb_build_object(
                'deduped', TRUE,
                'message', jsonb_build_object(
                    'id', v_existing.id,
                    'user_id', v_existing.user_id,
                    'username', COALESCE(v_username, 'Member'),
                    'avatar_key', COALESCE(v_avatar_key, 'avatar_1'),
                    'avatar_url', v_avatar_url,
                    'avatar_frame', v_avatar_frame,
                    'comment_decoration_id', v_comment_dec,
                    'content', v_existing.content,
                    'reply_to', v_existing.reply_to,
                    'shared_reel', v_existing.shared_reel,
                    'mentions', COALESCE(v_existing.mentions, '[]'::jsonb),
                    'edited_at', v_existing.edited_at,
                    'deleted_at', v_existing.deleted_at,
                    'created_at', v_existing.created_at,
                    'updated_at', v_existing.updated_at,
                    'reactions', '[]'::jsonb
                )
            );
        END IF;
    ELSE
        v_nonce := NULL;
    END IF;

    -- Server-side rate limit: max 6 messages per 10 seconds per user
    SELECT COUNT(*)::INTEGER INTO v_recent_count
    FROM public.feed_chat_messages
    WHERE user_id = v_uid
      AND created_at > NOW() - INTERVAL '10 seconds';

    IF v_recent_count >= 6 THEN
        RAISE EXCEPTION 'Slow down — please wait a few seconds before sending more messages.';
    END IF;

    -- Validate shared_reel payload if provided
    IF p_shared_reel IS NOT NULL AND jsonb_typeof(p_shared_reel) = 'object' THEN
        v_yt_id := trim(COALESCE(p_shared_reel->>'youtube_id', p_shared_reel->>'youtubeId', ''));
        IF v_yt_id !~ '^[A-Za-z0-9_-]{11}$' THEN
            RAISE EXCEPTION 'Invalid YouTube reel reference.';
        END IF;

        SELECT r.title, r.channel_title, r.thumbnail_url, r.category
        INTO v_reel_title, v_reel_channel, v_reel_thumb, v_reel_category
        FROM public.feed_reels r
        WHERE r.youtube_id = v_yt_id
        LIMIT 1;

        v_reel_title := left(COALESCE(
            NULLIF(trim(v_reel_title), ''),
            NULLIF(trim(COALESCE(p_shared_reel->>'title', '')), ''),
            'Anime Reel'
        ), 200);
        v_reel_channel := left(COALESCE(
            NULLIF(trim(v_reel_channel), ''),
            NULLIF(trim(COALESCE(p_shared_reel->>'channel_title', p_shared_reel->>'channelTitle', '')), ''),
            'YouTube'
        ), 120);
        v_reel_thumb := COALESCE(
            NULLIF(trim(v_reel_thumb), ''),
            'https://i.ytimg.com/vi/' || v_yt_id || '/hqdefault.jpg'
        );
        v_reel_category := COALESCE(NULLIF(trim(v_reel_category), ''), 'anime_edit');

        v_reel_clean := jsonb_build_object(
            'youtube_id', v_yt_id,
            'title', v_reel_title,
            'channel_title', v_reel_channel,
            'thumbnail_url', v_reel_thumb,
            'source', 'YouTube',
            'category', v_reel_category
        );
    END IF;

    IF char_length(v_clean) < 1 AND v_reel_clean IS NULL THEN
        RAISE EXCEPTION 'Message cannot be empty.';
    END IF;
    IF char_length(v_clean) > 2000 THEN
        RAISE EXCEPTION 'Message cannot exceed 2000 characters.';
    END IF;

    SELECT
        p.username,
        COALESCE(NULLIF(p.avatar_key, ''), 'avatar_1'),
        p.avatar_url,
        p.avatar_frame,
        NULLIF(lower(trim(COALESCE(p.comment_decoration_id, ''))), ''),
        COALESCE(p.xp, 0)
    INTO v_username, v_avatar_key, v_avatar_url, v_avatar_frame, v_comment_dec, v_author_xp
    FROM public.profiles p
    WHERE p.id = v_uid;

    IF v_username IS NULL THEN
        RAISE EXCEPTION 'Complete your profile before chatting.';
    END IF;

    IF v_author_xp < 50 OR (v_comment_dec IS NOT NULL AND v_comment_dec !~ '^(comment_dec|dec)_[0-9]{1,3}$') THEN
        v_comment_dec := NULL;
    END IF;

    -- Resolve optional reply_to reference server-side (preserving authorUserId, stickerCode, decorationId, hasReel)
    IF p_reply_to IS NOT NULL AND jsonb_typeof(p_reply_to) = 'object' THEN
        BEGIN
            v_ref_id := NULLIF(trim(COALESCE(p_reply_to->>'messageId', p_reply_to->>'id', '')), '')::UUID;
        EXCEPTION WHEN OTHERS THEN
            v_ref_id := NULL;
        END;

        IF v_ref_id IS NOT NULL THEN
            SELECT
                rm.user_id,
                COALESCE(rp.username, 'Member'),
                CASE
                    WHEN rm.deleted_at IS NOT NULL THEN 'Message deleted'
                    WHEN char_length(trim(rm.content)) > 0 THEN left(trim(rm.content), 160)
                    WHEN rm.shared_reel IS NOT NULL THEN 'Shared reel: ' || left(COALESCE(rm.shared_reel->>'title', 'Anime Reel'), 120)
                    ELSE ''
                END,
                COALESCE(rp.comment_decoration_id, NULL),
                (rm.shared_reel IS NOT NULL)
            INTO v_ref_author_id, v_ref_sender, v_ref_preview, v_ref_dec, v_ref_has_reel
            FROM public.feed_chat_messages rm
            LEFT JOIN public.profiles rp ON rp.id = rm.user_id
            WHERE rm.id = v_ref_id
            LIMIT 1;

            IF v_ref_sender IS NOT NULL THEN
                v_ref_sticker := lower(NULLIF(trim(COALESCE(p_reply_to->>'stickerCode', '')), ''));
                IF v_ref_sticker IS NULL AND v_ref_preview <> '' THEN
                    v_sticker_match := regexp_match(v_ref_preview, '\[emoji:([a-z0-9][a-z0-9_-]{0,63})\]', 'i');
                    IF v_sticker_match IS NULL THEN
                        v_sticker_match := regexp_match(v_ref_preview, ':([a-z0-9][a-z0-9_-]{0,63}):', 'i');
                    END IF;
                    IF v_sticker_match IS NOT NULL THEN
                        v_ref_sticker := lower(v_sticker_match[1]);
                    END IF;
                END IF;

                v_reply_clean := jsonb_build_object(
                    'messageId', v_ref_id::TEXT,
                    'authorUserId', v_ref_author_id::TEXT,
                    'senderName', v_ref_sender,
                    'previewText', COALESCE(v_ref_preview, ''),
                    'stickerCode', v_ref_sticker,
                    'decorationId', v_ref_dec,
                    'hasReel', v_ref_has_reel
                );
            END IF;
        END IF;
    END IF;

    -- Resolve explicit tagged user IDs + inline @username tokens (up to 5 unique non-self recipients)
    WITH raw_tokens AS (
        SELECT lower(m[1]) AS uname, min(ord) AS first_pos
        FROM regexp_matches(v_clean, '(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{2,32})\b', 'g') WITH ORDINALITY AS t(m, ord)
        GROUP BY lower(m[1])
    ),
    explicit_ids AS (
        SELECT DISTINCT u_id, min(ord) AS first_pos
        FROM unnest(COALESCE(p_tagged_user_ids, ARRAY[]::UUID[])) WITH ORDINALITY AS u(u_id, ord)
        WHERE u_id IS NOT NULL AND u_id <> v_uid
        GROUP BY u_id
    ),
    combined AS (
        SELECT p.id AS mentioned_user_id, p.username AS mentioned_username, e.first_pos AS pos
        FROM explicit_ids e
        JOIN public.profiles p ON p.id = e.u_id
        UNION ALL
        SELECT p.id AS mentioned_user_id, p.username AS mentioned_username, (1000 + rt.first_pos)::INTEGER AS pos
        FROM raw_tokens rt
        JOIN public.profiles p ON lower(p.username) = rt.uname
        WHERE p.id <> v_uid
    ),
    deduped AS (
        SELECT DISTINCT ON (c.mentioned_user_id)
            c.mentioned_user_id,
            c.mentioned_username,
            c.pos
        FROM combined c
        ORDER BY c.mentioned_user_id, c.pos ASC
    ),
    limited AS (
        SELECT mentioned_user_id, mentioned_username, pos
        FROM deduped
        ORDER BY pos ASC
        LIMIT 5
    )
    SELECT
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'mentioned_user_id', l.mentioned_user_id,
                    'mentioned_username', l.mentioned_username,
                    'occurrence_position', l.pos
                ) ORDER BY l.pos ASC
            ),
            '[]'::jsonb
        ),
        COALESCE(array_agg(l.mentioned_user_id), ARRAY[]::UUID[])
    INTO v_mentions_json, v_mention_ids
    FROM limited l;

    INSERT INTO public.feed_chat_messages (user_id, content, reply_to, shared_reel, mentions, client_nonce)
    VALUES (v_uid, v_clean, v_reply_clean, v_reel_clean, v_mentions_json, v_nonce)
    RETURNING * INTO v_row;

    -- Automatically advance sender's own read pointer
    INSERT INTO public.feed_chat_read_state (user_id, last_read_message_id, last_read_at)
    VALUES (v_uid, v_row.id, v_row.created_at)
    ON CONFLICT (user_id) DO UPDATE
        SET last_read_message_id = EXCLUDED.last_read_message_id,
            last_read_at = GREATEST(public.feed_chat_read_state.last_read_at, EXCLUDED.last_read_at),
            updated_at = NOW();

    -- Dispatch notifications to public.notifications respecting user_notification_settings & blocks
    IF to_regclass('public.notifications') IS NOT NULL THEN
        v_preview_text := left(
            COALESCE(
                NULLIF(v_clean, ''),
                CASE WHEN v_reel_clean IS NOT NULL THEN 'Shared a reel: ' || COALESCE(v_reel_clean->>'title', 'Anime Reel') ELSE 'Sent a message in Feed Chat' END
            ),
            240
        );

        -- Reply notification
        IF v_ref_author_id IS NOT NULL AND v_ref_author_id <> v_uid THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.feed_chat_blocks b
                WHERE b.blocker_id = v_ref_author_id AND b.blocked_user_id = v_uid
            ) AND COALESCE((
                SELECT COALESCE(s.master_enabled, TRUE) AND COALESCE(s.notifications_enabled, TRUE)
                       AND COALESCE(s.messages_enabled, TRUE) AND COALESCE(s.replies_enabled, TRUE)
                FROM public.user_notification_settings s
                WHERE s.user_id = v_ref_author_id
            ), TRUE) THEN
                INSERT INTO public.notifications (
                    user_id, sender_user_id, title, message, type, metadata, dedupe_key
                ) VALUES (
                    v_ref_author_id,
                    v_uid,
                    left('@' || v_username || ' replied to you in Feed Chat', 200),
                    v_preview_text,
                    'reply',
                    jsonb_build_object(
                        'screen', 'feed',
                        'subtab', 'chat',
                        'message_id', v_row.id,
                        'parent_message_id', v_ref_id,
                        'sender_user_id', v_uid,
                        'sender_name', v_username,
                        'sender_avatar', v_avatar_key
                    ),
                    'feed_reply_' || v_row.id::TEXT || '_' || v_ref_author_id::TEXT
                )
                ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
            END IF;
        END IF;

        -- Mention notifications
        FOR v_mention_rec IN
            SELECT (elem->>'mentioned_user_id')::UUID AS target_uid
            FROM jsonb_array_elements(v_mentions_json) elem
        LOOP
            IF v_mention_rec.target_uid IS NOT NULL
               AND v_mention_rec.target_uid <> v_uid
               AND v_mention_rec.target_uid IS DISTINCT FROM v_ref_author_id THEN
                IF NOT EXISTS (
                    SELECT 1 FROM public.feed_chat_blocks b
                    WHERE b.blocker_id = v_mention_rec.target_uid AND b.blocked_user_id = v_uid
                ) AND COALESCE((
                    SELECT COALESCE(s.master_enabled, TRUE) AND COALESCE(s.notifications_enabled, TRUE)
                           AND COALESCE(s.messages_enabled, TRUE) AND COALESCE(s.mentions_enabled, TRUE)
                    FROM public.user_notification_settings s
                    WHERE s.user_id = v_mention_rec.target_uid
                ), TRUE) THEN
                    INSERT INTO public.notifications (
                        user_id, sender_user_id, title, message, type, metadata, dedupe_key
                    ) VALUES (
                        v_mention_rec.target_uid,
                        v_uid,
                        left('@' || v_username || ' mentioned you in Feed Chat', 200),
                        v_preview_text,
                        'mention',
                        jsonb_build_object(
                            'screen', 'feed',
                            'subtab', 'chat',
                            'message_id', v_row.id,
                            'sender_user_id', v_uid,
                            'sender_name', v_username,
                            'sender_avatar', v_avatar_key
                        ),
                        'feed_mention_' || v_row.id::TEXT || '_' || v_mention_rec.target_uid::TEXT
                    )
                    ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
                END IF;
            END IF;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'deduped', FALSE,
        'message', jsonb_build_object(
            'id', v_row.id,
            'user_id', v_row.user_id,
            'username', v_username,
            'avatar_key', v_avatar_key,
            'avatar_url', v_avatar_url,
            'avatar_frame', v_avatar_frame,
            'comment_decoration_id', v_comment_dec,
            'content', v_row.content,
            'reply_to', v_row.reply_to,
            'shared_reel', v_row.shared_reel,
            'mentions', COALESCE(v_row.mentions, '[]'::jsonb),
            'edited_at', v_row.edited_at,
            'deleted_at', v_row.deleted_at,
            'created_at', v_row.created_at,
            'updated_at', v_row.updated_at,
            'reactions', '[]'::jsonb
        )
    );
END;
$$;

-- 8.5 Cursor-Paginated Feed Chat History (newest-first page, returns chronological array + has_more)
CREATE OR REPLACE FUNCTION public.get_feed_chat_messages(
    p_limit INTEGER DEFAULT 30,
    p_before_created_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 60);
    v_rows JSONB;
    v_has_more BOOLEAN := FALSE;
    v_fetched_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to view Feed Chat.';
    END IF;

    WITH raw_page AS (
        SELECT m.*
        FROM public.feed_chat_messages m
        WHERE (p_before_created_at IS NULL OR m.created_at < p_before_created_at)
          AND NOT EXISTS (
              SELECT 1 FROM public.feed_chat_blocks b
              WHERE b.blocker_id = v_uid AND b.blocked_user_id = m.user_id
          )
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT v_limit + 1
    ),
    trimmed AS (
        SELECT * FROM raw_page
        ORDER BY created_at DESC, id DESC
        LIMIT v_limit
    )
    SELECT
        (SELECT COUNT(*) > v_limit FROM raw_page),
        (SELECT COUNT(*)::INTEGER FROM trimmed),
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', t.id,
                    'user_id', t.user_id,
                    'username', COALESCE(p.username, 'Member'),
                    'avatar_key', COALESCE(NULLIF(p.avatar_key, ''), 'avatar_1'),
                    'avatar_url', p.avatar_url,
                    'avatar_frame', p.avatar_frame,
                    'comment_decoration_id', p.comment_decoration_id,
                    'content', CASE WHEN t.deleted_at IS NOT NULL THEN '' ELSE t.content END,
                    'reply_to', t.reply_to,
                    'shared_reel', CASE WHEN t.deleted_at IS NOT NULL THEN NULL ELSE t.shared_reel END,
                    'mentions', CASE WHEN t.deleted_at IS NOT NULL THEN '[]'::jsonb ELSE COALESCE(t.mentions, '[]'::jsonb) END,
                    'edited_at', t.edited_at,
                    'deleted_at', t.deleted_at,
                    'created_at', t.created_at,
                    'updated_at', t.updated_at,
                    'reactions', COALESCE((
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'emoji', rx.emoji,
                                'count', rx.cnt,
                                'reacted', rx.me
                            ) ORDER BY rx.first_at ASC
                        )
                        FROM (
                            SELECT
                                r.emoji,
                                COUNT(*)::INTEGER AS cnt,
                                BOOL_OR(r.user_id = v_uid) AS me,
                                MIN(r.created_at) AS first_at
                            FROM public.feed_chat_reactions r
                            WHERE r.message_id = t.id
                            GROUP BY r.emoji
                        ) rx
                    ), '[]'::jsonb)
                ) ORDER BY t.created_at ASC, t.id ASC
            ),
            '[]'::jsonb
        )
    INTO v_has_more, v_fetched_count, v_rows
    FROM trimmed t
    LEFT JOIN public.profiles p ON p.id = t.user_id;

    RETURN jsonb_build_object(
        'messages', v_rows,
        'has_more', COALESCE(v_has_more, FALSE),
        'count', COALESCE(v_fetched_count, 0)
    );
END;
$$;

-- 8.6 Edit own Feed Chat message
CREATE OR REPLACE FUNCTION public.edit_feed_chat_message(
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
    v_row public.feed_chat_messages%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;
    IF char_length(v_clean) < 1 OR char_length(v_clean) > 2000 THEN
        RAISE EXCEPTION 'Message must be between 1 and 2000 characters.';
    END IF;

    UPDATE public.feed_chat_messages
    SET content = v_clean,
        edited_at = NOW(),
        updated_at = NOW()
    WHERE id = p_message_id
      AND user_id = v_uid
      AND deleted_at IS NULL
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Message not found or you do not have permission to edit it.';
    END IF;

    RETURN jsonb_build_object(
        'ok', TRUE,
        'id', v_row.id,
        'content', v_row.content,
        'edited_at', v_row.edited_at
    );
END;
$$;

-- 8.7 Soft-delete own message (or admin moderation delete)
CREATE OR REPLACE FUNCTION public.delete_feed_chat_message(p_message_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_row public.feed_chat_messages%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    UPDATE public.feed_chat_messages
    SET deleted_at = NOW(),
        content = '',
        shared_reel = NULL,
        updated_at = NOW()
    WHERE id = p_message_id
      AND deleted_at IS NULL
      AND (user_id = v_uid OR public.is_community_admin(v_uid))
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Message not found or permission denied.';
    END IF;

    DELETE FROM public.feed_chat_reactions WHERE message_id = p_message_id;

    RETURN jsonb_build_object('ok', TRUE, 'id', v_row.id, 'deleted_at', v_row.deleted_at);
END;
$$;

-- 8.8 Toggle Reaction on Feed Chat message
CREATE OR REPLACE FUNCTION public.toggle_feed_chat_reaction(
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
    v_emoji TEXT := trim(COALESCE(p_emoji, ''));
    v_deleted_count INTEGER := 0;
    v_reactions JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to react.';
    END IF;
    IF char_length(v_emoji) < 1 OR char_length(v_emoji) > 16 THEN
        RAISE EXCEPTION 'Invalid reaction.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.feed_chat_messages WHERE id = p_message_id AND deleted_at IS NULL) THEN
        RAISE EXCEPTION 'Message not found.';
    END IF;

    DELETE FROM public.feed_chat_reactions
    WHERE message_id = p_message_id AND user_id = v_uid AND emoji = v_emoji;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    IF v_deleted_count = 0 THEN
        INSERT INTO public.feed_chat_reactions (message_id, user_id, emoji)
        VALUES (p_message_id, v_uid, v_emoji)
        ON CONFLICT (message_id, user_id, emoji) DO NOTHING;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object('emoji', rx.emoji, 'count', rx.cnt, 'reacted', rx.me)
            ORDER BY rx.first_at ASC
        ),
        '[]'::jsonb
    )
    INTO v_reactions
    FROM (
        SELECT
            r.emoji,
            COUNT(*)::INTEGER AS cnt,
            BOOL_OR(r.user_id = v_uid) AS me,
            MIN(r.created_at) AS first_at
        FROM public.feed_chat_reactions r
        WHERE r.message_id = p_message_id
        GROUP BY r.emoji
    ) rx;

    RETURN jsonb_build_object('ok', TRUE, 'message_id', p_message_id, 'reactions', v_reactions);
END;
$$;

-- 8.9 Mark Feed Chat Read & Get Unread Count
CREATE OR REPLACE FUNCTION public.mark_feed_chat_read(p_last_message_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_ts TIMESTAMPTZ := NOW();
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('ok', FALSE);
    END IF;

    IF p_last_message_id IS NOT NULL THEN
        SELECT COALESCE(created_at, NOW()) INTO v_ts
        FROM public.feed_chat_messages
        WHERE id = p_last_message_id;
        v_ts := GREATEST(COALESCE(v_ts, NOW()), NOW());
    END IF;

    INSERT INTO public.feed_chat_read_state (user_id, last_read_message_id, last_read_at)
    VALUES (v_uid, p_last_message_id, v_ts)
    ON CONFLICT (user_id) DO UPDATE
        SET last_read_message_id = COALESCE(EXCLUDED.last_read_message_id, public.feed_chat_read_state.last_read_message_id),
            last_read_at = GREATEST(public.feed_chat_read_state.last_read_at, EXCLUDED.last_read_at),
            updated_at = NOW();

    RETURN jsonb_build_object('ok', TRUE, 'last_read_at', v_ts);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_feed_chat_unread_count()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_last_read TIMESTAMPTZ;
    v_unread INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('unread_count', 0, 'last_read_at', NULL);
    END IF;

    SELECT last_read_at INTO v_last_read
    FROM public.feed_chat_read_state
    WHERE user_id = v_uid;

    IF v_last_read IS NULL THEN
        -- First visit: count recent messages from the last 24h (capped at 99)
        SELECT LEAST(COUNT(*)::INTEGER, 99) INTO v_unread
        FROM public.feed_chat_messages m
        WHERE m.user_id <> v_uid
          AND m.deleted_at IS NULL
          AND m.created_at > NOW() - INTERVAL '24 hours'
          AND NOT EXISTS (
              SELECT 1 FROM public.feed_chat_blocks b
              WHERE b.blocker_id = v_uid AND b.blocked_user_id = m.user_id
          );
    ELSE
        SELECT LEAST(COUNT(*)::INTEGER, 99) INTO v_unread
        FROM public.feed_chat_messages m
        WHERE m.user_id <> v_uid
          AND m.deleted_at IS NULL
          AND m.created_at > v_last_read
          AND NOT EXISTS (
              SELECT 1 FROM public.feed_chat_blocks b
              WHERE b.blocker_id = v_uid AND b.blocked_user_id = m.user_id
          );
    END IF;

    RETURN jsonb_build_object('unread_count', COALESCE(v_unread, 0), 'last_read_at', v_last_read);
END;
$$;

-- 8.10 Report Spam / Abuse & Block / Unblock Users
CREATE OR REPLACE FUNCTION public.report_feed_chat_message(
    p_message_id UUID,
    p_reason TEXT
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
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to report messages.';
    END IF;
    IF char_length(v_reason) < 2 OR char_length(v_reason) > 300 THEN
        RAISE EXCEPTION 'Please provide a brief reason (2-300 characters).';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.feed_chat_messages WHERE id = p_message_id) THEN
        RAISE EXCEPTION 'Message not found.';
    END IF;

    INSERT INTO public.feed_chat_reports (message_id, reporter_id, reason)
    VALUES (p_message_id, v_uid, v_reason)
    ON CONFLICT (message_id, reporter_id) DO UPDATE
        SET reason = EXCLUDED.reason, status = 'open';

    RETURN jsonb_build_object('ok', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_block_feed_user(p_target_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_deleted INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;
    IF p_target_user_id IS NULL OR p_target_user_id = v_uid THEN
        RAISE EXCEPTION 'Cannot block yourself.';
    END IF;

    DELETE FROM public.feed_chat_blocks
    WHERE blocker_id = v_uid AND blocked_user_id = p_target_user_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;

    IF v_deleted > 0 THEN
        RETURN jsonb_build_object('blocked', FALSE, 'target_user_id', p_target_user_id);
    END IF;

    INSERT INTO public.feed_chat_blocks (blocker_id, blocked_user_id)
    VALUES (v_uid, p_target_user_id)
    ON CONFLICT DO NOTHING;

    RETURN jsonb_build_object('blocked', TRUE, 'target_user_id', p_target_user_id);
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. EXPLICIT RPC PERMISSIONS
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_feed_reels_page(INTEGER, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_reels_page(INTEGER, INTEGER, TEXT) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.mark_feed_reel_unavailable(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_feed_reel_unavailable(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.prune_feed_reels_pool(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prune_feed_reels_pool(INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[]) TO authenticated;

REVOKE ALL ON FUNCTION public.get_feed_chat_messages(INTEGER, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_chat_messages(INTEGER, TIMESTAMPTZ) TO authenticated;

REVOKE ALL ON FUNCTION public.edit_feed_chat_message(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.edit_feed_chat_message(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_feed_chat_message(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_feed_chat_message(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.toggle_feed_chat_reaction(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_feed_chat_reaction(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.mark_feed_chat_read(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_feed_chat_read(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.get_feed_chat_unread_count() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_chat_unread_count() TO authenticated;

REVOKE ALL ON FUNCTION public.report_feed_chat_message(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_feed_chat_message(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.toggle_block_feed_user(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_block_feed_user(UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. TABLE-LEVEL GRANTS & SCHEMA CACHE RELOAD
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT ON public.feed_reels TO anon, authenticated;
GRANT ALL ON public.feed_reels TO service_role;
GRANT ALL ON public.feed_discovery_logs TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.feed_chat_messages TO authenticated;
GRANT ALL ON public.feed_chat_messages TO service_role;

GRANT SELECT, INSERT, DELETE ON public.feed_chat_reactions TO authenticated;
GRANT ALL ON public.feed_chat_reactions TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.feed_chat_read_state TO authenticated;
GRANT ALL ON public.feed_chat_read_state TO service_role;

GRANT SELECT, INSERT, DELETE ON public.feed_chat_blocks TO authenticated;
GRANT ALL ON public.feed_chat_blocks TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.feed_chat_reports TO authenticated;
GRANT ALL ON public.feed_chat_reports TO service_role;

-- ----------------------------------------------------------------------------
-- 11. REEL ENGAGEMENT (Likes & Saves) + REEL-SCOPED CHAT COMMENT LOOKUP
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feed_reel_likes (
    youtube_id TEXT NOT NULL CHECK (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (youtube_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_feed_reel_likes_user
    ON public.feed_reel_likes (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.feed_reel_saves (
    youtube_id TEXT NOT NULL CHECK (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    reel_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (youtube_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_feed_reel_saves_user
    ON public.feed_reel_saves (user_id, created_at DESC);

ALTER TABLE public.feed_reel_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_reel_saves ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feed_reel_likes_select_all ON public.feed_reel_likes;
CREATE POLICY feed_reel_likes_select_all ON public.feed_reel_likes
    FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS feed_reel_likes_insert_own ON public.feed_reel_likes;
CREATE POLICY feed_reel_likes_insert_own ON public.feed_reel_likes
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS feed_reel_likes_delete_own ON public.feed_reel_likes;
CREATE POLICY feed_reel_likes_delete_own ON public.feed_reel_likes
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS feed_reel_saves_own ON public.feed_reel_saves;
CREATE POLICY feed_reel_saves_own ON public.feed_reel_saves
    FOR ALL TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.toggle_feed_reel_like(p_youtube_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_yt TEXT := trim(COALESCE(p_youtube_id, ''));
    v_deleted INTEGER := 0;
    v_liked BOOLEAN := FALSE;
    v_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to like reels.';
    END IF;
    IF v_yt !~ '^[A-Za-z0-9_-]{11}$' THEN
        RAISE EXCEPTION 'Invalid YouTube video ID.';
    END IF;

    DELETE FROM public.feed_reel_likes
    WHERE youtube_id = v_yt AND user_id = v_uid;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;

    IF v_deleted = 0 THEN
        INSERT INTO public.feed_reel_likes (youtube_id, user_id)
        VALUES (v_yt, v_uid)
        ON CONFLICT (youtube_id, user_id) DO NOTHING;
        v_liked := TRUE;
    ELSE
        v_liked := FALSE;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_count
    FROM public.feed_reel_likes
    WHERE youtube_id = v_yt;

    RETURN jsonb_build_object(
        'ok', TRUE,
        'youtube_id', v_yt,
        'liked', v_liked,
        'like_count', COALESCE(v_count, 0)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_feed_reel_save(
    p_youtube_id TEXT,
    p_reel_meta JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_yt TEXT := trim(COALESCE(p_youtube_id, ''));
    v_deleted INTEGER := 0;
    v_saved BOOLEAN := FALSE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to save reels.';
    END IF;
    IF v_yt !~ '^[A-Za-z0-9_-]{11}$' THEN
        RAISE EXCEPTION 'Invalid YouTube video ID.';
    END IF;

    DELETE FROM public.feed_reel_saves
    WHERE youtube_id = v_yt AND user_id = v_uid;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;

    IF v_deleted = 0 THEN
        INSERT INTO public.feed_reel_saves (youtube_id, user_id, reel_meta)
        VALUES (v_yt, v_uid, COALESCE(p_reel_meta, '{}'::jsonb))
        ON CONFLICT (youtube_id, user_id) DO UPDATE
            SET reel_meta = COALESCE(EXCLUDED.reel_meta, public.feed_reel_saves.reel_meta);
        v_saved := TRUE;
    ELSE
        v_saved := FALSE;
    END IF;

    RETURN jsonb_build_object(
        'ok', TRUE,
        'youtube_id', v_yt,
        'saved', v_saved
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_feed_reel_engagement(p_youtube_ids TEXT[])
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_ids TEXT[] := COALESCE(p_youtube_ids, ARRAY[]::TEXT[]);
    v_stats JSONB := '{}'::jsonb;
    v_saved_items JSONB := '[]'::jsonb;
BEGIN
    SELECT COALESCE(
        jsonb_object_agg(
            sub.youtube_id,
            jsonb_build_object(
                'like_count', sub.like_count,
                'liked', sub.liked,
                'saved', sub.saved,
                'comment_count', sub.comment_count
            )
        ),
        '{}'::jsonb
    )
    INTO v_stats
    FROM (
        SELECT
            u.yt AS youtube_id,
            COALESCE((SELECT COUNT(*)::INTEGER FROM public.feed_reel_likes l WHERE l.youtube_id = u.yt), 0) AS like_count,
            CASE WHEN v_uid IS NULL THEN FALSE ELSE EXISTS (SELECT 1 FROM public.feed_reel_likes l WHERE l.youtube_id = u.yt AND l.user_id = v_uid) END AS liked,
            CASE WHEN v_uid IS NULL THEN FALSE ELSE EXISTS (SELECT 1 FROM public.feed_reel_saves s WHERE s.youtube_id = u.yt AND s.user_id = v_uid) END AS saved,
            COALESCE((
                SELECT COUNT(*)::INTEGER
                FROM public.feed_chat_messages m
                WHERE m.deleted_at IS NULL
                  AND m.shared_reel IS NOT NULL
                  AND m.shared_reel->>'youtube_id' = u.yt
            ), 0) AS comment_count
        FROM unnest(v_ids) AS u(yt)
        WHERE u.yt ~ '^[A-Za-z0-9_-]{11}$'
    ) sub;

    IF v_uid IS NOT NULL THEN
        SELECT COALESCE(
            jsonb_agg(
                COALESCE(s.reel_meta, '{}'::jsonb) || jsonb_build_object('youtube_id', s.youtube_id)
                ORDER BY s.created_at DESC
            ),
            '[]'::jsonb
        )
        INTO v_saved_items
        FROM public.feed_reel_saves s
        WHERE s.user_id = v_uid;
    END IF;

    RETURN jsonb_build_object(
        'stats', v_stats,
        'saved_reels', v_saved_items
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_reel_chat_comments(
    p_youtube_id TEXT,
    p_limit INTEGER DEFAULT 40
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_yt TEXT := trim(COALESCE(p_youtube_id, ''));
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 40), 1), 80);
    v_items JSONB := '[]'::jsonb;
BEGIN
    IF v_yt !~ '^[A-Za-z0-9_-]{11}$' THEN
        RETURN jsonb_build_object('comments', '[]'::jsonb);
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', t.id,
                'user_id', t.user_id,
                'username', COALESCE(p.username, 'Member'),
                'avatar_key', COALESCE(NULLIF(p.avatar_key, ''), 'avatar_1'),
                'avatar_url', p.avatar_url,
                'avatar_frame', p.avatar_frame,
                'comment_decoration_id', p.comment_decoration_id,
                'content', t.content,
                'shared_reel', t.shared_reel,
                'created_at', t.created_at
            ) ORDER BY t.created_at DESC
        ),
        '[]'::jsonb
    )
    INTO v_items
    FROM (
        SELECT m.*
        FROM public.feed_chat_messages m
        WHERE m.deleted_at IS NULL
          AND m.shared_reel IS NOT NULL
          AND m.shared_reel->>'youtube_id' = v_yt
          AND (
              v_uid IS NULL
              OR NOT EXISTS (
                  SELECT 1 FROM public.feed_chat_blocks b
                  WHERE b.blocker_id = v_uid AND b.blocked_user_id = m.user_id
              )
          )
        ORDER BY m.created_at DESC
        LIMIT v_limit
    ) t
    LEFT JOIN public.profiles p ON p.id = t.user_id;

    RETURN jsonb_build_object('comments', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_feed_reel_like(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_feed_reel_like(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.toggle_feed_reel_save(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_feed_reel_save(TEXT, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.get_feed_reel_engagement(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_reel_engagement(TEXT[]) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.get_reel_chat_comments(TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_reel_chat_comments(TEXT, INTEGER) TO anon, authenticated;

GRANT SELECT, INSERT, DELETE ON public.feed_reel_likes TO authenticated;
GRANT ALL ON public.feed_reel_likes TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.feed_reel_saves TO authenticated;
GRANT ALL ON public.feed_reel_saves TO service_role;

-- ----------------------------------------------------------------------------
-- 12. UNIFIED FAN-MADE REELS POOL (No Category Filtering, Verified Fan-Only,
--     Seeded Randomization, Creator/Style Diversity & Recently Viewed Exclusion)
-- ----------------------------------------------------------------------------
ALTER TABLE public.feed_reels
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'youtube',
    ADD COLUMN IF NOT EXISTS embed_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS content_type TEXT NOT NULL DEFAULT 'anime_edit',
    ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'verified_fan',
    ADD COLUMN IF NOT EXISTS fan_confidence_score INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS anime_subject TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS is_vertical BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
DECLARE
    v_con_name TEXT;
BEGIN
    SELECT c.conname INTO v_con_name
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'feed_reels'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%category IN%';

    IF v_con_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.feed_reels DROP CONSTRAINT %I', v_con_name);
    END IF;
END $$;

ALTER TABLE public.feed_reels DROP CONSTRAINT IF EXISTS feed_reels_verification_status_check;
ALTER TABLE public.feed_reels
    ADD CONSTRAINT feed_reels_verification_status_check
    CHECK (verification_status IN ('verified_fan', 'uncertain', 'rejected_official'));

-- Backfill embed_url / source and purge any legacy official-trailer fallback rows
UPDATE public.feed_reels
SET
    source = COALESCE(NULLIF(source, ''), 'youtube'),
    embed_url = CASE
        WHEN COALESCE(embed_url, '') = '' THEN 'https://www.youtube.com/embed/' || youtube_id
        ELSE embed_url
    END,
    content_type = COALESCE(NULLIF(content_type, ''), category, 'anime_edit');

UPDATE public.feed_reels
SET
    verification_status = 'rejected_official',
    is_available = FALSE
WHERE source_query = 'anilist_public_oembed'
   OR title ~* '\m(official\s+(trailer|teaser|pv|preview|opening|ending|op|ed|music\s+video|mv|cm|commercial|promo)|promotional\s+video|non-?credit|creditless|full\s+(episode|movie|film))\M'
   OR channel_title ~* '\m(crunchyroll|aniplex|toho\s+animation|kadokawa|viz\s+media|shonen\s+jump|bandai\s+namco|funimation|muse\s+asia|ani-one|netflix|bilibili|tencent\s+video|wetv|iqiyi|ufotable|mappa|kyoto\s+animation|wit\s+studio|cloverworks|toei\s+animation|vevo)\M'
   OR channel_title ~* ' - topic$';

CREATE INDEX IF NOT EXISTS idx_feed_reels_verified_pool
    ON public.feed_reels (discovered_at DESC, id DESC)
    WHERE is_available = TRUE AND verification_status = 'verified_fan';

DROP FUNCTION IF EXISTS public.get_feed_reels_page(INTEGER, INTEGER, TEXT);
DROP FUNCTION IF EXISTS public.get_feed_reels_page(INTEGER, INTEGER, TEXT, TEXT, TEXT[]);

CREATE OR REPLACE FUNCTION public.get_feed_reels_page(
    p_limit INTEGER DEFAULT 15,
    p_offset INTEGER DEFAULT 0,
    p_category TEXT DEFAULT NULL,
    p_seed TEXT DEFAULT NULL,
    p_exclude_ids TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 40);
    v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
    v_seed TEXT := COALESCE(NULLIF(trim(COALESCE(p_seed, '')), ''), to_char(NOW(), 'YYYY-MM-DD-HH24'));
    v_excl TEXT[] := COALESCE(p_exclude_ids, ARRAY[]::TEXT[]);
    v_pool_total INTEGER := 0;
    v_unseen_total INTEGER := 0;
    v_use_exclusion BOOLEAN := FALSE;
    v_effective_total INTEGER := 0;
    v_items JSONB := '[]'::jsonb;
BEGIN
    SELECT COUNT(*)::INTEGER INTO v_pool_total
    FROM public.feed_reels r
    WHERE r.is_available = TRUE
      AND r.verification_status = 'verified_fan';

    SELECT COUNT(*)::INTEGER INTO v_unseen_total
    FROM public.feed_reels r
    WHERE r.is_available = TRUE
      AND r.verification_status = 'verified_fan'
      AND (cardinality(v_excl) = 0 OR NOT (r.youtube_id = ANY(v_excl)));

    -- Exclude recently viewed reels whenever unseen inventory remains
    v_use_exclusion := (cardinality(v_excl) > 0 AND v_unseen_total > 0);
    v_effective_total := CASE WHEN v_use_exclusion THEN v_unseen_total ELSE v_pool_total END;

    WITH eligible AS (
        SELECT
            r.*,
            COALESCE(NULLIF(r.channel_id, ''), lower(trim(r.channel_title)), 'unknown') AS creator_key,
            COALESCE(NULLIF(r.content_type, ''), r.category, 'anime_edit') AS style_key,
            md5(r.youtube_id || ':' || v_seed) AS rand_hash
        FROM public.feed_reels r
        WHERE r.is_available = TRUE
          AND r.verification_status = 'verified_fan'
          AND (NOT v_use_exclusion OR NOT (r.youtube_id = ANY(v_excl)))
    ),
    diversified AS (
        SELECT
            e.*,
            ROW_NUMBER() OVER (PARTITION BY e.creator_key ORDER BY e.rand_hash) AS creator_rank,
            ROW_NUMBER() OVER (PARTITION BY e.style_key ORDER BY e.rand_hash) AS style_rank
        FROM eligible e
    ),
    ordered AS (
        SELECT
            d.*,
            ROW_NUMBER() OVER (
                ORDER BY
                    ((d.creator_rank - 1) * 3 + (d.style_rank - 1)) ASC,
                    d.rand_hash ASC
            ) AS ord_idx
        FROM diversified d
        LIMIT v_limit OFFSET v_offset
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', o.id,
                'youtube_id', o.youtube_id,
                'embed_url', COALESCE(NULLIF(o.embed_url, ''), 'https://www.youtube.com/embed/' || o.youtube_id),
                'title', o.title,
                'channel_title', o.channel_title,
                'channel_id', o.channel_id,
                'thumbnail_url', o.thumbnail_url,
                'content_type', o.style_key,
                'category', o.category,
                'source', COALESCE(NULLIF(o.source, ''), 'youtube'),
                'language', o.language,
                'duration_seconds', o.duration_seconds,
                'is_vertical', COALESCE(o.is_vertical, TRUE),
                'verification_status', o.verification_status,
                'fan_confidence_score', COALESCE(o.fan_confidence_score, 0),
                'anime_subject', COALESCE(o.anime_subject, ''),
                'published_at', o.published_at,
                'discovered_at', o.discovered_at,
                'is_available', o.is_available
            ) ORDER BY o.ord_idx
        ),
        '[]'::jsonb
    )
    INTO v_items
    FROM ordered o;

    RETURN jsonb_build_object(
        'items', v_items,
        'total', v_effective_total,
        'pool_total', v_pool_total,
        'unseen_total', v_unseen_total,
        'has_more', (v_offset + v_limit) < v_effective_total,
        'seed', v_seed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_feed_reels_page(INTEGER, INTEGER, TEXT, TEXT, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_reels_page(INTEGER, INTEGER, TEXT, TEXT, TEXT[]) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 13. BALANCED 60% ANIME / 20% 3D DONGHUA / 20% AMV-MUSIC (3:1:1) DISTRIBUTION
-- ----------------------------------------------------------------------------
ALTER TABLE public.feed_reels
    ADD COLUMN IF NOT EXISTS distribution_bucket TEXT NOT NULL DEFAULT 'anime';

ALTER TABLE public.feed_reels DROP CONSTRAINT IF EXISTS feed_reels_distribution_bucket_check;
ALTER TABLE public.feed_reels
    ADD CONSTRAINT feed_reels_distribution_bucket_check
    CHECK (distribution_bucket IN ('anime', 'donghua_3d', 'amv_music'));

UPDATE public.feed_reels
SET distribution_bucket = CASE
    WHEN content_type IN ('donghua_edit', 'donghua_3d')
      OR title ~* '\m(donghua|btth|soul\s*land|perfect\s*world|renegade\s*immortal|swallowed\s*star|throne\s*of\s*seal|3d\s*animation)\M'
      OR title ~* '国漫|國漫'
      THEN 'donghua_3d'
    WHEN content_type IN ('amv', 'phonk_edit', 'music_edit', 'mad_edit')
      OR title ~* '\m(amv|amvs|phonk|mad|typography\s*edit)\M'
      THEN 'amv_music'
    ELSE 'anime'
END;

CREATE OR REPLACE FUNCTION public.get_feed_reels_page(
    p_limit INTEGER DEFAULT 15,
    p_offset INTEGER DEFAULT 0,
    p_category TEXT DEFAULT NULL,
    p_seed TEXT DEFAULT NULL,
    p_exclude_ids TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 40);
    v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
    v_seed TEXT := COALESCE(NULLIF(trim(COALESCE(p_seed, '')), ''), to_char(NOW(), 'YYYY-MM-DD-HH24'));
    v_excl TEXT[] := COALESCE(p_exclude_ids, ARRAY[]::TEXT[]);
    v_pool_total INTEGER := 0;
    v_unseen_total INTEGER := 0;
    v_use_exclusion BOOLEAN := FALSE;
    v_effective_total INTEGER := 0;
    v_items JSONB := '[]'::jsonb;
BEGIN
    SELECT COUNT(*)::INTEGER INTO v_pool_total
    FROM public.feed_reels r
    WHERE r.is_available = TRUE
      AND r.verification_status = 'verified_fan';

    SELECT COUNT(*)::INTEGER INTO v_unseen_total
    FROM public.feed_reels r
    WHERE r.is_available = TRUE
      AND r.verification_status = 'verified_fan'
      AND (cardinality(v_excl) = 0 OR NOT (r.youtube_id = ANY(v_excl)));

    v_use_exclusion := (cardinality(v_excl) > 0 AND v_unseen_total > 0);
    v_effective_total := CASE WHEN v_use_exclusion THEN v_unseen_total ELSE v_pool_total END;

    WITH eligible AS (
        SELECT
            r.*,
            COALESCE(NULLIF(r.channel_id, ''), lower(trim(r.channel_title)), 'unknown') AS creator_key,
            COALESCE(NULLIF(r.content_type, ''), r.category, 'anime_edit') AS style_key,
            COALESCE(NULLIF(r.distribution_bucket, ''), 'anime') AS bucket_key,
            md5(r.youtube_id || ':' || v_seed) AS rand_hash
        FROM public.feed_reels r
        WHERE r.is_available = TRUE
          AND r.verification_status = 'verified_fan'
          AND (NOT v_use_exclusion OR NOT (r.youtube_id = ANY(v_excl)))
    ),
    diversified AS (
        SELECT
            e.*,
            ROW_NUMBER() OVER (PARTITION BY e.bucket_key ORDER BY e.rand_hash) AS bucket_rank,
            ROW_NUMBER() OVER (PARTITION BY e.creator_key ORDER BY e.rand_hash) AS creator_rank
        FROM eligible e
    ),
    ordered AS (
        SELECT
            d.*,
            ROW_NUMBER() OVER (
                -- Approximate 3:1:1 ratio across anime (60%), donghua_3d (20%), and amv_music (20%)
                ORDER BY
                    CASE d.bucket_key
                        WHEN 'anime' THEN ((d.bucket_rank - 1) / 3.0)
                        ELSE (d.bucket_rank - 1)::NUMERIC
                    END ASC,
                    (d.creator_rank - 1) ASC,
                    d.rand_hash ASC
            ) AS ord_idx
        FROM diversified d
        LIMIT v_limit OFFSET v_offset
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', o.id,
                'youtube_id', o.youtube_id,
                'embed_url', COALESCE(NULLIF(o.embed_url, ''), 'https://www.youtube.com/embed/' || o.youtube_id),
                'title', o.title,
                'channel_title', o.channel_title,
                'channel_id', o.channel_id,
                'thumbnail_url', o.thumbnail_url,
                'content_type', o.style_key,
                'distribution_bucket', o.bucket_key,
                'category', o.category,
                'source', COALESCE(NULLIF(o.source, ''), 'youtube'),
                'language', o.language,
                'duration_seconds', o.duration_seconds,
                'is_vertical', COALESCE(o.is_vertical, TRUE),
                'verification_status', o.verification_status,
                'fan_confidence_score', COALESCE(o.fan_confidence_score, 0),
                'anime_subject', COALESCE(o.anime_subject, ''),
                'published_at', o.published_at,
                'discovered_at', o.discovered_at,
                'is_available', o.is_available
            ) ORDER BY o.ord_idx
        ),
        '[]'::jsonb
    )
    INTO v_items
    FROM ordered o;

    RETURN jsonb_build_object(
        'items', v_items,
        'total', v_effective_total,
        'pool_total', v_pool_total,
        'unseen_total', v_unseen_total,
        'has_more', (v_offset + v_limit) < v_effective_total,
        'seed', v_seed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_feed_reels_page(INTEGER, INTEGER, TEXT, TEXT, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_reels_page(INTEGER, INTEGER, TEXT, TEXT, TEXT[]) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

