-- ============================================================================
-- MIGRATION: 20261208_fix_feed_chat_notifications_red_dot.sql
-- Fixes Feed Chat @mention & reply notifications and Red Dot badges:
--   1. Ensures public.notifications is in supabase_realtime with REPLICA
--      IDENTITY FULL and authenticated SELECT/UPDATE/DELETE RLS policies.
--   2. Fixes public.send_feed_chat_message(...) so Feed Chat @mentions and
--      replies insert into public.notifications (instead of the broken
--      public.user_notifications insert from 20261207), advances sender's
--      feed_chat_read_state, respects blocks & user_notification_settings,
--      and stores full Feed Chat routing metadata.
--   3. Updates public.mark_feed_chat_read(...) to also mark unread Feed Chat
--      notifications in public.notifications as read so the red dot clears
--      cleanly when a user views Feed Chat.
-- Safe & idempotent to run directly in Supabase SQL Editor.
-- ============================================================================

-- 1. Ensure public.notifications has Realtime & RLS properly enabled
DO $$
BEGIN
    IF to_regclass('public.notifications') IS NOT NULL THEN
        ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.notifications REPLICA IDENTITY FULL;

        DROP POLICY IF EXISTS "Users can view own notifications" ON public.notifications;
        CREATE POLICY "Users can view own notifications"
            ON public.notifications FOR SELECT
            TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
        CREATE POLICY "Users can update own notifications"
            ON public.notifications FOR UPDATE
            TO authenticated
            USING (auth.uid() = user_id)
            WITH CHECK (auth.uid() = user_id);

        DROP POLICY IF EXISTS "Users can delete own notifications" ON public.notifications;
        CREATE POLICY "Users can delete own notifications"
            ON public.notifications FOR DELETE
            TO authenticated
            USING (auth.uid() = user_id);

        IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
            IF NOT EXISTS (
                SELECT 1 FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime'
                  AND schemaname = 'public'
                  AND tablename = 'notifications'
            ) THEN
                ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
            END IF;
        END IF;
    END IF;
END;
$$;

-- 2. Fix send_feed_chat_message to write Feed Chat mentions & replies to public.notifications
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

    -- Resolve lightweight reel reference (store ONLY reel_id + message_type='reel')
    IF p_reel_id IS NOT NULL
       OR lower(trim(COALESCE(p_message_type, 'text'))) = 'reel'
       OR (p_shared_reel IS NOT NULL AND jsonb_typeof(p_shared_reel) = 'object')
    THEN
        v_msg_type := 'reel';

        IF p_reel_id IS NOT NULL THEN
            SELECT * INTO v_reel_row
            FROM public.feed_reels
            WHERE id = p_reel_id
            LIMIT 1;
        END IF;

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
                    youtube_id, title, channel_title, channel_id, thumbnail_url,
                    category, is_vertical, is_available, discovered_at, last_verified_at
                ) VALUES (
                    v_yt_id, v_reel_title, v_reel_channel, v_reel_channel_id, v_reel_thumb,
                    v_reel_category, v_reel_is_vertical, TRUE, NOW(), NOW()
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

    -- Resolve mentions from both explicit p_tagged_user_ids AND inline @username tokens (capped at 5, excluding self)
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

    INSERT INTO public.feed_chat_messages (
        user_id, content, message_type, reel_id, reply_to, shared_reel, mentions, client_nonce
    )
    VALUES (
        v_uid, v_clean, v_msg_type, v_resolved_reel_id, v_reply_clean, NULL, v_mentions_json, v_nonce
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

    -- Dispatch notifications into public.notifications (powers Red Dot, Tagged You, Realtime & FCM Push)
    IF to_regclass('public.notifications') IS NOT NULL THEN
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

        -- Mention / @tag notifications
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

REVOKE ALL ON FUNCTION public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[], TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_feed_chat_message(TEXT, JSONB, JSONB, TEXT, UUID[], TEXT, UUID) TO authenticated;

-- 3. Update mark_feed_chat_read so viewing Feed Chat also clears unread Feed Chat notifications
CREATE OR REPLACE FUNCTION public.mark_feed_chat_read(p_last_message_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_ts TIMESTAMPTZ := NOW();
    v_cleared INTEGER := 0;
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

    IF to_regclass('public.notifications') IS NOT NULL THEN
        UPDATE public.notifications
        SET is_read = TRUE,
            read_at = COALESCE(read_at, NOW()),
            updated_at = NOW()
        WHERE user_id = v_uid
          AND is_read = FALSE
          AND (
              metadata->>'screen' = 'feed'
              OR metadata->>'target_screen' = 'feed'
              OR metadata->>'subtab' = 'chat'
          );
        GET DIAGNOSTICS v_cleared = ROW_COUNT;
    END IF;

    RETURN jsonb_build_object('ok', TRUE, 'last_read_at', v_ts, 'cleared_notifications', v_cleared);
END;
$$;

REVOKE ALL ON FUNCTION public.mark_feed_chat_read(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_feed_chat_read(UUID) TO authenticated;
