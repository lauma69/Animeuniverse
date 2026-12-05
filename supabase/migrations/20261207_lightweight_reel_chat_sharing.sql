-- ============================================================================
-- ANIME UNIVERSE — Database-Efficient Lightweight Reel Chat Sharing
-- Migration: 20261207_lightweight_reel_chat_sharing.sql
--
-- Upgrades public.feed_chat_messages so shared reels store ONLY:
--   - message_type ('text' | 'reel')
--   - reel_id UUID REFERENCES public.feed_reels(id) ON DELETE SET NULL
--
-- Zero video files, zero duplicated URLs, zero repeated metadata JSON blobs,
-- and zero thumbnail copies are stored per chat message. Chat reads JOIN
-- public.feed_reels dynamically and gracefully return an unavailable state if
-- the referenced reel was deleted or marked unavailable.
-- ============================================================================

-- 1. Add lightweight reference columns to public.feed_chat_messages
ALTER TABLE public.feed_chat_messages
    ADD COLUMN IF NOT EXISTS message_type TEXT NOT NULL DEFAULT 'text',
    ADD COLUMN IF NOT EXISTS reel_id UUID REFERENCES public.feed_reels(id) ON DELETE SET NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'feed_chat_messages_message_type_chk'
          AND conrelid = 'public.feed_chat_messages'::regclass
    ) THEN
        ALTER TABLE public.feed_chat_messages
            ADD CONSTRAINT feed_chat_messages_message_type_chk
            CHECK (message_type IN ('text', 'reel'));
    END IF;
END $$;

-- Update non-empty constraint to allow lightweight reel_id / message_type='reel' rows
ALTER TABLE public.feed_chat_messages
    DROP CONSTRAINT IF EXISTS feed_chat_message_not_empty;

ALTER TABLE public.feed_chat_messages
    ADD CONSTRAINT feed_chat_message_not_empty CHECK (
        deleted_at IS NOT NULL
        OR char_length(trim(content)) > 0
        OR reel_id IS NOT NULL
        OR message_type = 'reel'
        OR shared_reel IS NOT NULL
    );

CREATE INDEX IF NOT EXISTS idx_feed_chat_messages_reel_id
    ON public.feed_chat_messages (reel_id)
    WHERE reel_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_feed_chat_messages_type_created
    ON public.feed_chat_messages (message_type, created_at DESC)
    WHERE deleted_at IS NULL;

-- 2. Deduplicate & backfill any legacy shared_reel JSONB rows into canonical feed_reels + reel_id
DO $$
DECLARE
    v_rec RECORD;
    v_yt TEXT;
    v_reel_uuid UUID;
    v_title TEXT;
    v_channel TEXT;
    v_thumb TEXT;
    v_cat TEXT;
BEGIN
    FOR v_rec IN
        SELECT id, shared_reel
        FROM public.feed_chat_messages
        WHERE deleted_at IS NULL
          AND reel_id IS NULL
          AND shared_reel IS NOT NULL
          AND jsonb_typeof(shared_reel) = 'object'
    LOOP
        v_yt := trim(COALESCE(v_rec.shared_reel->>'youtube_id', v_rec.shared_reel->>'youtubeId', ''));
        IF v_yt ~ '^[A-Za-z0-9_-]{11}$' THEN
            SELECT r.id INTO v_reel_uuid
            FROM public.feed_reels r
            WHERE r.youtube_id = v_yt
            LIMIT 1;

            IF v_reel_uuid IS NULL THEN
                v_title := left(COALESCE(NULLIF(trim(COALESCE(v_rec.shared_reel->>'title', '')), ''), 'Anime Reel'), 200);
                v_channel := left(COALESCE(NULLIF(trim(COALESCE(v_rec.shared_reel->>'channel_title', v_rec.shared_reel->>'channelTitle', '')), ''), 'YouTube'), 120);
                v_thumb := 'https://i.ytimg.com/vi/' || v_yt || '/hqdefault.jpg';
                v_cat := COALESCE(NULLIF(trim(COALESCE(v_rec.shared_reel->>'category', v_rec.shared_reel->>'content_type', '')), ''), 'anime_edit');

                INSERT INTO public.feed_reels (
                    youtube_id,
                    title,
                    channel_title,
                    thumbnail_url,
                    category,
                    is_vertical,
                    is_available,
                    discovered_at,
                    last_verified_at
                ) VALUES (
                    v_yt,
                    v_title,
                    v_channel,
                    v_thumb,
                    CASE WHEN v_cat IN ('amv', 'anime_edit', 'donghua', 'anime_clips', 'shorts', 'velocity', 'aesthetic') THEN v_cat ELSE 'anime_edit' END,
                    TRUE,
                    TRUE,
                    NOW(),
                    NOW()
                )
                ON CONFLICT (youtube_id) DO UPDATE
                    SET last_verified_at = EXCLUDED.last_verified_at
                RETURNING id INTO v_reel_uuid;
            END IF;

            UPDATE public.feed_chat_messages
            SET message_type = 'reel',
                reel_id = v_reel_uuid,
                shared_reel = NULL
            WHERE id = v_rec.id;
        END IF;
    END LOOP;
END $$;

-- 3. Protect reels actively referenced in Feed Chat from rolling pool cap pruning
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
    -- Remove permanently unavailable reels older than 24h (ON DELETE SET NULL gracefully shows unavailable card in chat)
    DELETE FROM public.feed_reels
    WHERE is_available = FALSE
      AND last_verified_at < NOW() - INTERVAL '24 hours';

    -- Trim oldest unreferenced entries beyond rolling pool cap (preserve reels shared in active chat messages)
    WITH ranked AS (
        SELECT fr.id
        FROM public.feed_reels fr
        WHERE fr.is_available = TRUE
          AND NOT EXISTS (
              SELECT 1
              FROM public.feed_chat_messages m
              WHERE m.reel_id = fr.id
                AND m.deleted_at IS NULL
          )
        ORDER BY fr.discovered_at DESC, fr.id DESC
        OFFSET v_cap
    )
    DELETE FROM public.feed_reels
    WHERE id IN (SELECT id FROM ranked);

    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
END;
$$;

-- 4. Helper to build dynamic joined reel JSONB payload without duplicating data in chat rows
CREATE OR REPLACE FUNCTION public.build_feed_chat_reel_payload(
    p_message_type TEXT,
    p_reel_id UUID,
    p_legacy_shared_reel JSONB,
    p_deleted_at TIMESTAMPTZ,
    p_fr_id UUID,
    p_fr_youtube_id TEXT,
    p_fr_title TEXT,
    p_fr_channel_title TEXT,
    p_fr_channel_id TEXT,
    p_fr_thumbnail_url TEXT,
    p_fr_category TEXT,
    p_fr_is_vertical BOOLEAN,
    p_fr_is_available BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
    IF p_deleted_at IS NOT NULL THEN
        RETURN NULL;
    END IF;

    IF p_message_type = 'reel' OR p_reel_id IS NOT NULL THEN
        IF p_fr_id IS NOT NULL AND COALESCE(p_fr_is_available, FALSE) = TRUE THEN
            RETURN jsonb_build_object(
                'id', p_fr_id,
                'reel_id', p_fr_id,
                'youtube_id', p_fr_youtube_id,
                'title', COALESCE(NULLIF(trim(p_fr_title), ''), 'Anime Reel'),
                'channel_title', COALESCE(NULLIF(trim(p_fr_channel_title), ''), 'YouTube'),
                'channel_id', COALESCE(p_fr_channel_id, ''),
                'thumbnail_url', COALESCE(NULLIF(trim(p_fr_thumbnail_url), ''), 'https://i.ytimg.com/vi/' || p_fr_youtube_id || '/hqdefault.jpg'),
                'category', COALESCE(NULLIF(trim(p_fr_category), ''), 'anime_edit'),
                'content_type', COALESCE(NULLIF(trim(p_fr_category), ''), 'anime_edit'),
                'is_vertical', COALESCE(p_fr_is_vertical, TRUE),
                'source', 'youtube',
                'unavailable', FALSE
            );
        END IF;

        -- Referenced reel was deleted (reel_id IS NULL) or marked unavailable
        RETURN jsonb_build_object(
            'id', p_reel_id,
            'reel_id', p_reel_id,
            'unavailable', TRUE
        );
    END IF;

    RETURN p_legacy_shared_reel;
END;
$$;

-- 5. Upgrade send_feed_chat_message to store ONLY lightweight reel_id + message_type='reel' (shared_reel = NULL)
DROP FUNCTION IF EXISTS public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[]);
DROP FUNCTION IF EXISTS public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[], TEXT, UUID);

CREATE OR REPLACE FUNCTION public.send_feed_chat_message(
    p_content TEXT DEFAULT '',
    p_reply_to JSONB DEFAULT NULL,
    p_shared_reel JSONB DEFAULT NULL,
    p_client_nonce TEXT DEFAULT NULL,
    p_tagged_user_ids UUID[] DEFAULT NULL,
    p_message_type TEXT DEFAULT 'text',
    p_reel_id UUID DEFAULT NULL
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
    v_msg_type TEXT := 'text';
    v_resolved_reel_id UUID := NULL;
    v_reel_row public.feed_reels%ROWTYPE;
    v_candidate_uuid UUID := NULL;
    v_yt_id TEXT := NULL;
    v_reel_title TEXT := NULL;
    v_reel_channel TEXT := NULL;
    v_reel_channel_id TEXT := NULL;
    v_reel_thumb TEXT := NULL;
    v_reel_category TEXT := 'anime_edit';
    v_reel_is_vertical BOOLEAN := TRUE;
    v_hydrated_reel JSONB := NULL;
    v_mentions_json JSONB := '[]'::jsonb;
    v_mention_ids UUID[] := ARRAY[]::UUID[];
    v_mention_rec RECORD;
    v_preview_text TEXT := '';
    v_existing public.feed_chat_messages%ROWTYPE;
    v_existing_reel public.feed_reels%ROWTYPE;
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

            IF v_existing.reel_id IS NOT NULL THEN
                SELECT * INTO v_existing_reel FROM public.feed_reels WHERE id = v_existing.reel_id LIMIT 1;
            END IF;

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
                    'message_type', v_existing.message_type,
                    'reel_id', v_existing.reel_id,
                    'reply_to', v_existing.reply_to,
                    'shared_reel', public.build_feed_chat_reel_payload(
                        v_existing.message_type,
                        v_existing.reel_id,
                        v_existing.shared_reel,
                        v_existing.deleted_at,
                        v_existing_reel.id,
                        v_existing_reel.youtube_id,
                        v_existing_reel.title,
                        v_existing_reel.channel_title,
                        v_existing_reel.channel_id,
                        v_existing_reel.thumbnail_url,
                        v_existing_reel.category,
                        v_existing_reel.is_vertical,
                        v_existing_reel.is_available
                    ),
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

    -- Resolve lightweight reel reference (store ONLY reel_id + message_type='reel', zero duplicated blobs!)
    IF p_reel_id IS NOT NULL
       OR lower(trim(COALESCE(p_message_type, 'text'))) = 'reel'
       OR (p_shared_reel IS NOT NULL AND jsonb_typeof(p_shared_reel) = 'object')
    THEN
        v_msg_type := 'reel';

        -- 1) Explicit p_reel_id UUID lookup
        IF p_reel_id IS NOT NULL THEN
            SELECT * INTO v_reel_row
            FROM public.feed_reels
            WHERE id = p_reel_id
            LIMIT 1;
        END IF;

        -- 2) Optional UUID inside lightweight p_shared_reel reference object
        IF v_reel_row.id IS NULL AND p_shared_reel IS NOT NULL AND jsonb_typeof(p_shared_reel) = 'object' THEN
            BEGIN
                v_candidate_uuid := NULLIF(trim(COALESCE(p_shared_reel->>'reel_id', p_shared_reel->>'id', '')), '')::UUID;
            EXCEPTION WHEN OTHERS THEN
                v_candidate_uuid := NULL;
            END;
            IF v_candidate_uuid IS NOT NULL THEN
                SELECT * INTO v_reel_row
                FROM public.feed_reels
                WHERE id = v_candidate_uuid
                LIMIT 1;
            END IF;
        END IF;

        -- 3) Resolve by canonical youtube_id (reuse existing feed_reels row or register one canonical row once)
        IF v_reel_row.id IS NULL AND p_shared_reel IS NOT NULL AND jsonb_typeof(p_shared_reel) = 'object' THEN
            v_yt_id := trim(COALESCE(p_shared_reel->>'youtube_id', p_shared_reel->>'youtubeId', ''));
            IF v_yt_id !~ '^[A-Za-z0-9_-]{11}$' THEN
                RAISE EXCEPTION 'Invalid reel reference.';
            END IF;

            SELECT * INTO v_reel_row
            FROM public.feed_reels
            WHERE youtube_id = v_yt_id
            LIMIT 1;

            IF v_reel_row.id IS NULL THEN
                v_reel_title := left(COALESCE(NULLIF(trim(COALESCE(p_shared_reel->>'title', '')), ''), 'Anime Reel'), 200);
                v_reel_channel := left(COALESCE(NULLIF(trim(COALESCE(p_shared_reel->>'channel_title', p_shared_reel->>'channelTitle', '')), ''), 'YouTube'), 120);
                v_reel_channel_id := left(NULLIF(trim(COALESCE(p_shared_reel->>'channel_id', p_shared_reel->>'channelId', '')), ''), 80);
                v_reel_thumb := 'https://i.ytimg.com/vi/' || v_yt_id || '/hqdefault.jpg';
                v_reel_category := COALESCE(NULLIF(trim(COALESCE(p_shared_reel->>'category', p_shared_reel->>'content_type', '')), ''), 'anime_edit');
                IF v_reel_category NOT IN ('amv', 'anime_edit', 'donghua', 'anime_clips', 'shorts', 'velocity', 'aesthetic') THEN
                    v_reel_category := 'anime_edit';
                END IF;
                v_reel_is_vertical := COALESCE((p_shared_reel->>'is_vertical')::BOOLEAN, TRUE);

                INSERT INTO public.feed_reels (
                    youtube_id,
                    title,
                    channel_title,
                    channel_id,
                    thumbnail_url,
                    category,
                    is_vertical,
                    is_available,
                    discovered_at,
                    last_verified_at
                ) VALUES (
                    v_yt_id,
                    v_reel_title,
                    v_reel_channel,
                    v_reel_channel_id,
                    v_reel_thumb,
                    v_reel_category,
                    v_reel_is_vertical,
                    TRUE,
                    NOW(),
                    NOW()
                )
                ON CONFLICT (youtube_id) DO UPDATE
                    SET last_verified_at = NOW(),
                        is_available = TRUE
                RETURNING * INTO v_reel_row;
            END IF;
        END IF;

        IF v_reel_row.id IS NULL THEN
            RAISE EXCEPTION 'Referenced reel was not found.';
        END IF;
        IF COALESCE(v_reel_row.is_available, FALSE) = FALSE THEN
            RAISE EXCEPTION 'This reel is no longer available to share.';
        END IF;

        v_resolved_reel_id := v_reel_row.id;
    END IF;

    IF char_length(v_clean) < 1 AND v_resolved_reel_id IS NULL THEN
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

    -- Resolve optional reply_to reference server-side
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
                    WHEN rm.message_type = 'reel' OR rm.reel_id IS NOT NULL THEN
                        'Shared reel: ' || left(COALESCE(rfr.title, 'Anime Reel'), 120)
                    WHEN rm.shared_reel IS NOT NULL THEN
                        'Shared reel: ' || left(COALESCE(rm.shared_reel->>'title', 'Anime Reel'), 120)
                    ELSE ''
                END,
                COALESCE(rp.comment_decoration_id, NULL),
                (rm.message_type = 'reel' OR rm.reel_id IS NOT NULL OR rm.shared_reel IS NOT NULL)
            INTO v_ref_author_id, v_ref_sender, v_ref_preview, v_ref_dec, v_ref_has_reel
            FROM public.feed_chat_messages rm
            LEFT JOIN public.profiles rp ON rp.id = rm.user_id
            LEFT JOIN public.feed_reels rfr ON rfr.id = rm.reel_id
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
                    'messageId', v_ref_id,
                    'authorUserId', v_ref_author_id,
                    'senderName', v_ref_sender,
                    'previewText', v_ref_preview,
                    'decorationId', v_ref_dec,
                    'stickerCode', v_ref_sticker,
                    'hasReel', v_ref_has_reel
                );
            END IF;
        END IF;
    END IF;

    -- Resolve mentions from both explicit p_tagged_user_ids AND @username tokens (capped at 5, excluding self)
    IF (p_tagged_user_ids IS NOT NULL AND array_length(p_tagged_user_ids, 1) > 0)
       OR v_clean ~ '@[A-Za-z0-9_.-]{2,32}'
    THEN
        WITH explicit_tags AS (
            SELECT p.id AS target_uid, p.username AS target_uname, 1 AS prio
            FROM public.profiles p
            WHERE p_tagged_user_ids IS NOT NULL
              AND p.id = ANY(p_tagged_user_ids)
              AND p.id <> v_uid
        ),
        parsed_tokens AS (
            SELECT DISTINCT rtrim(lower(m[1]), '.-') AS uname
            FROM regexp_matches(v_clean, '(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_.-]{2,32})', 'g') AS m
        ),
        inline_tags AS (
            SELECT p.id AS target_uid, p.username AS target_uname, 2 AS prio
            FROM parsed_tokens t
            JOIN public.profiles p ON lower(p.username) = t.uname
            WHERE p.id <> v_uid
        ),
        merged AS (
            SELECT DISTINCT ON (target_uid) target_uid, target_uname, prio
            FROM (
                SELECT * FROM explicit_tags
                UNION ALL
                SELECT * FROM inline_tags
            ) combined
            WHERE target_uid IS NOT NULL AND target_uid <> v_uid
            ORDER BY target_uid, prio ASC
        ),
        capped AS (
            SELECT target_uid, target_uname
            FROM merged
            ORDER BY target_uname ASC
            LIMIT 5
        )
        SELECT
            COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'mentioned_user_id', c.target_uid,
                        'mentioned_username', c.target_uname
                    )
                ),
                '[]'::jsonb
            ),
            COALESCE(array_agg(c.target_uid), ARRAY[]::UUID[])
        INTO v_mentions_json, v_mention_ids
        FROM capped c;
    END IF;

    -- Insert ONLY lightweight reel_id + message_type (shared_reel is ALWAYS NULL for new messages!)
    INSERT INTO public.feed_chat_messages (
        user_id,
        content,
        message_type,
        reel_id,
        reply_to,
        shared_reel,
        mentions,
        client_nonce
    )
    VALUES (
        v_uid,
        v_clean,
        v_msg_type,
        v_resolved_reel_id,
        v_reply_clean,
        NULL,
        v_mentions_json,
        v_nonce
    )
    RETURNING * INTO v_row;

    -- Automatically advance sender's own Feed Chat read pointer
    INSERT INTO public.feed_chat_read_state (user_id, last_read_message_id, last_read_at)
    VALUES (v_uid, v_row.id, v_row.created_at)
    ON CONFLICT (user_id) DO UPDATE
        SET last_read_message_id = EXCLUDED.last_read_message_id,
            last_read_at = GREATEST(public.feed_chat_read_state.last_read_at, EXCLUDED.last_read_at),
            updated_at = NOW();

    -- Build notification preview text
    v_preview_text := CASE
        WHEN char_length(v_clean) > 0 THEN left(v_clean, 240)
        WHEN v_resolved_reel_id IS NOT NULL THEN 'Shared a reel: ' || left(COALESCE(v_reel_row.title, 'Anime Reel'), 180)
        ELSE 'Sent a message in Feed Chat'
    END;

    -- Dispatch notifications into public.notifications (unified table powering Red Dot, Tagged You, Realtime & FCM Push)
    IF to_regclass('public.notifications') IS NOT NULL THEN
        -- Notify replied-to user (excluding self, blockers, and users who disabled reply notifications)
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
                    user_id,
                    sender_user_id,
                    title,
                    message,
                    type,
                    metadata,
                    dedupe_key
                ) VALUES (
                    v_ref_author_id,
                    v_uid,
                    left('@' || v_username || ' replied to you in Feed Chat', 200),
                    v_preview_text,
                    'reply',
                    jsonb_build_object(
                        'screen', 'feed',
                        'target_screen', 'feed',
                        'subtab', 'chat',
                        'message_id', v_row.id,
                        'parent_message_id', v_ref_id,
                        'sender_user_id', v_uid,
                        'sender_name', v_username,
                        'sender_username', v_username,
                        'sender_avatar', v_avatar_key,
                        'sender_avatar_key', v_avatar_key
                    ),
                    'feed_reply_' || v_row.id::TEXT || '_' || v_ref_author_id::TEXT
                )
                ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
            END IF;
        END IF;

        -- Notify mentioned/tagged users (excluding self, already-notified reply target, blockers, and muted settings)
        IF array_length(v_mention_ids, 1) > 0 THEN
            FOR v_mention_rec IN
                SELECT unnest(v_mention_ids) AS target_uid
            LOOP
                IF v_mention_rec.target_uid IS NOT NULL
                   AND v_mention_rec.target_uid <> v_uid
                   AND (v_ref_author_id IS NULL OR v_mention_rec.target_uid <> v_ref_author_id)
                   AND NOT EXISTS (
                       SELECT 1 FROM public.feed_chat_blocks b
                       WHERE b.blocker_id = v_mention_rec.target_uid AND b.blocked_user_id = v_uid
                   )
                   AND COALESCE((
                       SELECT COALESCE(s.master_enabled, TRUE) AND COALESCE(s.notifications_enabled, TRUE)
                              AND COALESCE(s.messages_enabled, TRUE) AND COALESCE(s.mentions_enabled, TRUE)
                       FROM public.user_notification_settings s
                       WHERE s.user_id = v_mention_rec.target_uid
                   ), TRUE)
                THEN
                    INSERT INTO public.notifications (
                        user_id,
                        sender_user_id,
                        title,
                        message,
                        type,
                        metadata,
                        dedupe_key
                    ) VALUES (
                        v_mention_rec.target_uid,
                        v_uid,
                        left('@' || v_username || ' mentioned you in Feed Chat', 200),
                        v_preview_text,
                        'mention',
                        jsonb_build_object(
                            'screen', 'feed',
                            'target_screen', 'feed',
                            'subtab', 'chat',
                            'message_id', v_row.id,
                            'sender_user_id', v_uid,
                            'sender_name', v_username,
                            'sender_username', v_username,
                            'sender_avatar', v_avatar_key,
                            'sender_avatar_key', v_avatar_key
                        ),
                        'feed_mention_' || v_row.id::TEXT || '_' || v_mention_rec.target_uid::TEXT
                    )
                    ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
                END IF;
            END LOOP;
        END IF;
    END IF;

    v_hydrated_reel := public.build_feed_chat_reel_payload(
        v_row.message_type,
        v_row.reel_id,
        v_row.shared_reel,
        v_row.deleted_at,
        v_reel_row.id,
        v_reel_row.youtube_id,
        v_reel_row.title,
        v_reel_row.channel_title,
        v_reel_row.channel_id,
        v_reel_row.thumbnail_url,
        v_reel_row.category,
        v_reel_row.is_vertical,
        v_reel_row.is_available
    );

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
            'message_type', v_row.message_type,
            'reel_id', v_row.reel_id,
            'reply_to', v_row.reply_to,
            'shared_reel', v_hydrated_reel,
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

-- 6. Upgrade get_feed_chat_messages to JOIN public.feed_reels dynamically on reel_id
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
                    'message_type', CASE WHEN t.deleted_at IS NOT NULL THEN 'text' ELSE t.message_type END,
                    'reel_id', CASE WHEN t.deleted_at IS NOT NULL THEN NULL ELSE t.reel_id END,
                    'reply_to', t.reply_to,
                    'shared_reel', public.build_feed_chat_reel_payload(
                        t.message_type,
                        t.reel_id,
                        t.shared_reel,
                        t.deleted_at,
                        fr.id,
                        fr.youtube_id,
                        fr.title,
                        fr.channel_title,
                        fr.channel_id,
                        fr.thumbnail_url,
                        fr.category,
                        fr.is_vertical,
                        fr.is_available
                    ),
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
    LEFT JOIN public.profiles p ON p.id = t.user_id
    LEFT JOIN public.feed_reels fr ON fr.id = t.reel_id;

    RETURN jsonb_build_object(
        'messages', v_rows,
        'has_more', COALESCE(v_has_more, FALSE),
        'count', COALESCE(v_fetched_count, 0)
    );
END;
$$;

-- 7. Update soft-delete to also clear reel_id & message_type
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
        message_type = 'text',
        reel_id = NULL,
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

-- 8. Update reel engagement & comments queries to join on reel_id cleanly
CREATE OR REPLACE FUNCTION public.get_feed_reels_engagement(p_youtube_ids TEXT[])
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
                LEFT JOIN public.feed_reels fr ON fr.id = m.reel_id
                WHERE m.deleted_at IS NULL
                  AND (
                      fr.youtube_id = u.yt
                      OR (m.shared_reel IS NOT NULL AND m.shared_reel->>'youtube_id' = u.yt)
                  )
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
                'message_type', t.message_type,
                'reel_id', t.reel_id,
                'shared_reel', public.build_feed_chat_reel_payload(
                    t.message_type,
                    t.reel_id,
                    t.shared_reel,
                    t.deleted_at,
                    fr.id,
                    fr.youtube_id,
                    fr.title,
                    fr.channel_title,
                    fr.channel_id,
                    fr.thumbnail_url,
                    fr.category,
                    fr.is_vertical,
                    fr.is_available
                ),
                'created_at', t.created_at
            ) ORDER BY t.created_at DESC
        ),
        '[]'::jsonb
    )
    INTO v_items
    FROM (
        SELECT m.*
        FROM public.feed_chat_messages m
        LEFT JOIN public.feed_reels r ON r.id = m.reel_id
        WHERE m.deleted_at IS NULL
          AND (
              r.youtube_id = v_yt
              OR (m.shared_reel IS NOT NULL AND m.shared_reel->>'youtube_id' = v_yt)
          )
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
    LEFT JOIN public.profiles p ON p.id = t.user_id
    LEFT JOIN public.feed_reels fr ON fr.id = t.reel_id;

    RETURN jsonb_build_object('comments', v_items);
END;
$$;

-- 9. Grants
REVOKE ALL ON FUNCTION public.build_feed_chat_reel_payload(TEXT, UUID, JSONB, TIMESTAMPTZ, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.build_feed_chat_reel_payload(TEXT, UUID, JSONB, TIMESTAMPTZ, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[], TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[], TEXT, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.get_feed_chat_messages(INTEGER, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_feed_chat_messages(INTEGER, TIMESTAMPTZ) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_feed_chat_message(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_feed_chat_message(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.prune_feed_reels_pool(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prune_feed_reels_pool(INTEGER) TO service_role;
