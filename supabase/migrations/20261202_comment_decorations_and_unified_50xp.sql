-- ============================================================================
-- ANIME UNIVERSE — Migration: Comment Decorations, Expanded Avatar Frames
--                             & Unified 50 XP Customization Unlock
-- Date: 2026-12-02
-- Safe, idempotent, non-destructive forward migration.
-- Preserves all existing user XP, profiles, and equipped Avatar Frames.
-- ============================================================================

-- 1. ADD comment_decoration_id COLUMN & EXPAND AVATAR FRAME CONSTRAINT (frame_1..frame_15)
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS avatar_frame TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS comment_decoration_id TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS xp INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
    -- Replace avatar_frame CHECK constraint to support frame_1 .. frame_15
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'profiles_avatar_frame_valid_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            DROP CONSTRAINT profiles_avatar_frame_valid_check;
    END IF;

    ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_avatar_frame_valid_check
        CHECK (
            avatar_frame IS NULL OR avatar_frame IN (
                'frame_1', 'frame_2', 'frame_3', 'frame_4', 'frame_5',
                'frame_6', 'frame_7', 'frame_8', 'frame_9', 'frame_10',
                'frame_11', 'frame_12', 'frame_13', 'frame_14', 'frame_15'
            )
        );

    -- Add comment_decoration_id CHECK constraint (14 illustrated decorations)
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'profiles_comment_decoration_valid_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            DROP CONSTRAINT profiles_comment_decoration_valid_check;
    END IF;

    ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_comment_decoration_valid_check
        CHECK (
            comment_decoration_id IS NULL OR comment_decoration_id IN (
                'dec_arlecchino',
                'dec_furina',
                'dec_flins',
                'dec_linnea',
                'dec_citlali',
                'dec_lauma',
                'dec_turbo_spark',
                'dec_tighnari',
                'dec_aino',
                'dec_boothill',
                'dec_astral_orbit',
                'dec_solar_grimoire',
                'dec_clockwork_crest',
                'dec_crimson_compass'
            )
        );

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'profiles_xp_non_negative_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_xp_non_negative_check
            CHECK (xp >= 0);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_comment_decoration
    ON public.profiles (comment_decoration_id)
    WHERE comment_decoration_id IS NOT NULL;

-- 2. SNAPSHOT comment_decoration_id ON MESSAGE TABLES (HISTORICAL INTEGRITY)
-- Historical messages keep the decoration equipped at the time they were posted.
DO $$
BEGIN
    IF to_regclass('public.anime_comments') IS NOT NULL THEN
        ALTER TABLE public.anime_comments
            ADD COLUMN IF NOT EXISTS comment_decoration_id TEXT DEFAULT NULL;
    END IF;

    IF to_regclass('public.comment_replies') IS NOT NULL THEN
        ALTER TABLE public.comment_replies
            ADD COLUMN IF NOT EXISTS comment_decoration_id TEXT DEFAULT NULL;
    END IF;

    IF to_regclass('public.community_notes') IS NOT NULL THEN
        ALTER TABLE public.community_notes
            ADD COLUMN IF NOT EXISTS comment_decoration_id TEXT DEFAULT NULL;
    END IF;
END $$;

-- 3. CENTRALIZED VALIDATION HELPERS (SINGLE SOURCE OF TRUTH)
CREATE OR REPLACE FUNCTION public.is_valid_avatar_frame(p_frame_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
    SELECT p_frame_key IN (
        'frame_1', 'frame_2', 'frame_3', 'frame_4', 'frame_5',
        'frame_6', 'frame_7', 'frame_8', 'frame_9', 'frame_10',
        'frame_11', 'frame_12', 'frame_13', 'frame_14', 'frame_15'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_valid_comment_decoration(p_decoration_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
    SELECT p_decoration_id IN (
        'dec_arlecchino',
        'dec_furina',
        'dec_flins',
        'dec_linnea',
        'dec_citlali',
        'dec_lauma',
        'dec_turbo_spark',
        'dec_tighnari',
        'dec_aino',
        'dec_boothill',
        'dec_astral_orbit',
        'dec_solar_grimoire',
        'dec_clockwork_crest',
        'dec_crimson_compass'
    );
$$;

-- 4. UNIFIED 50 XP ENFORCEMENT & ANTI-TAMPERING TRIGGER ON public.profiles
-- Enforces 50 XP server-side for BOTH Avatar Frames and Comment Decorations.
-- Blocks client-side XP forging while preserving all existing frame selections.
CREATE OR REPLACE FUNCTION public.enforce_avatar_frame_xp_and_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_base_avatar TEXT;
    v_key_frame TEXT;
    v_effective_frame TEXT;
    v_effective_decoration TEXT;
    v_computed_xp INTEGER;
    v_effective_xp INTEGER;
    v_is_authenticated_client BOOLEAN := (auth.uid() IS NOT NULL AND current_setting('role', true) = 'authenticated');
BEGIN
    v_base_avatar := COALESCE(
        (regexp_match(lower(COALESCE(NEW.avatar_key, '')), '(avatar_[1-9])'))[1],
        'avatar_1'
    );
    v_key_frame := (regexp_match(lower(COALESCE(NEW.avatar_key, '')), '\|(frame_(?:1[0-5]|[1-9]))$'))[1];

    IF TG_OP = 'UPDATE' AND (NEW.avatar_frame IS DISTINCT FROM OLD.avatar_frame) THEN
        v_effective_frame := NULLIF(lower(trim(COALESCE(NEW.avatar_frame, ''))), '');
    ELSIF TG_OP = 'UPDATE' AND (NEW.avatar_key IS DISTINCT FROM OLD.avatar_key) THEN
        v_effective_frame := COALESCE(v_key_frame, NULLIF(lower(trim(COALESCE(NEW.avatar_frame, ''))), ''));
    ELSE
        v_effective_frame := COALESCE(
            NULLIF(lower(trim(COALESCE(NEW.avatar_frame, ''))), ''),
            v_key_frame
        );
    END IF;

    v_effective_decoration := NULLIF(lower(trim(COALESCE(NEW.comment_decoration_id, ''))), '');

    -- Compute authoritative XP from existing XP source (never trust client-forged xp)
    v_computed_xp := public.compute_user_xp(NEW.id);
    IF TG_OP = 'UPDATE' THEN
        IF v_is_authenticated_client THEN
            v_effective_xp := GREATEST(COALESCE(OLD.xp, 0), v_computed_xp);
        ELSE
            v_effective_xp := GREATEST(COALESCE(NEW.xp, 0), COALESCE(OLD.xp, 0), v_computed_xp);
        END IF;
    ELSE
        IF v_is_authenticated_client THEN
            v_effective_xp := v_computed_xp;
        ELSE
            v_effective_xp := GREATEST(COALESCE(NEW.xp, 0), v_computed_xp);
        END IF;
    END IF;
    NEW.xp := v_effective_xp;

    -- Validate Avatar Frame (1..15)
    IF v_effective_frame IS NOT NULL THEN
        IF NOT public.is_valid_avatar_frame(v_effective_frame) THEN
            RAISE EXCEPTION 'Invalid avatar frame selection.';
        END IF;

        IF v_effective_xp < 50 THEN
            RAISE EXCEPTION 'Requires at least 50 XP to unlock Avatar Frames and Comment Decorations.';
        END IF;

        NEW.avatar_frame := v_effective_frame;
        NEW.avatar_key := v_base_avatar || '|' || v_effective_frame;
    ELSE
        NEW.avatar_frame := NULL;
        NEW.avatar_key := v_base_avatar;
    END IF;

    -- Validate Comment Decoration (14 illustrated assets)
    IF v_effective_decoration IS NOT NULL THEN
        IF NOT public.is_valid_comment_decoration(v_effective_decoration) THEN
            RAISE EXCEPTION 'Invalid comment decoration selection.';
        END IF;

        IF v_effective_xp < 50 THEN
            RAISE EXCEPTION 'Requires at least 50 XP to unlock Avatar Frames and Comment Decorations.';
        END IF;

        NEW.comment_decoration_id := v_effective_decoration;
    ELSE
        NEW.comment_decoration_id := NULL;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_avatar_frame_sync ON public.profiles;
CREATE TRIGGER trg_profiles_avatar_frame_sync
    BEFORE INSERT OR UPDATE OF avatar_key, avatar_frame, comment_decoration_id, xp ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_avatar_frame_xp_and_sync();

-- 5. AUTO-SNAPSHOT AUTHOR'S VERIFIED DECORATION ON NEW MESSAGES
-- Ensures historical messages preserve the exact decoration equipped when sent
-- and prevents any client from spoofing a locked or foreign decoration ID.
CREATE OR REPLACE FUNCTION public.snapshot_author_comment_decoration()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_author_dec TEXT := NULL;
    v_author_xp INTEGER := 0;
BEGIN
    IF NEW.user_id IS NULL THEN
        NEW.comment_decoration_id := NULL;
        RETURN NEW;
    END IF;

    SELECT
        NULLIF(lower(trim(COALESCE(p.comment_decoration_id, ''))), ''),
        GREATEST(COALESCE(p.xp, 0), public.compute_user_xp(NEW.user_id))
    INTO v_author_dec, v_author_xp
    FROM public.profiles p
    WHERE p.id = NEW.user_id;

    IF v_author_xp >= 50 AND v_author_dec IS NOT NULL AND public.is_valid_comment_decoration(v_author_dec) THEN
        NEW.comment_decoration_id := v_author_dec;
    ELSE
        NEW.comment_decoration_id := NULL;
    END IF;

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF to_regclass('public.anime_comments') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_anime_comments_snapshot_decoration ON public.anime_comments;
        CREATE TRIGGER trg_anime_comments_snapshot_decoration
            BEFORE INSERT ON public.anime_comments
            FOR EACH ROW
            EXECUTE FUNCTION public.snapshot_author_comment_decoration();
    END IF;

    IF to_regclass('public.comment_replies') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_comment_replies_snapshot_decoration ON public.comment_replies;
        CREATE TRIGGER trg_comment_replies_snapshot_decoration
            BEFORE INSERT ON public.comment_replies
            FOR EACH ROW
            EXECUTE FUNCTION public.snapshot_author_comment_decoration();
    END IF;

    IF to_regclass('public.community_notes') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_community_notes_snapshot_decoration ON public.community_notes;
        CREATE TRIGGER trg_community_notes_snapshot_decoration
            BEFORE INSERT ON public.community_notes
            FOR EACH ROW
            EXECUTE FUNCTION public.snapshot_author_comment_decoration();
    END IF;
END $$;

-- 6. UPGRADE RPC: equip_avatar_frame(p_frame_key TEXT DEFAULT NULL) -> frame_1..frame_15
CREATE OR REPLACE FUNCTION public.equip_avatar_frame(p_frame_key TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_clean_frame TEXT := NULLIF(lower(trim(COALESCE(p_frame_key, ''))), '');
    v_xp INTEGER;
    v_avatar_key TEXT;
    v_avatar_frame TEXT;
    v_decoration_id TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to equip an avatar frame.';
    END IF;

    IF v_clean_frame IS NOT NULL AND NOT public.is_valid_avatar_frame(v_clean_frame) THEN
        RAISE EXCEPTION 'Invalid avatar frame.';
    END IF;

    SELECT GREATEST(COALESCE(p.xp, 0), public.compute_user_xp(v_uid))
    INTO v_xp
    FROM public.profiles p
    WHERE p.id = v_uid;

    IF v_xp IS NULL THEN
        RAISE EXCEPTION 'Profile not found.';
    END IF;

    IF v_clean_frame IS NOT NULL AND v_xp < 50 THEN
        RAISE EXCEPTION 'Requires at least 50 XP to unlock Avatar Frames.';
    END IF;

    UPDATE public.profiles
    SET
        xp = v_xp,
        avatar_frame = v_clean_frame,
        updated_at = NOW()
    WHERE id = v_uid
    RETURNING avatar_key, avatar_frame, comment_decoration_id, xp
    INTO v_avatar_key, v_avatar_frame, v_decoration_id, v_xp;

    RETURN jsonb_build_object(
        'avatar_key', v_avatar_key,
        'avatar_frame', v_avatar_frame,
        'comment_decoration_id', v_decoration_id,
        'xp', v_xp,
        'unlocked', (v_xp >= 50)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.equip_avatar_frame(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.equip_avatar_frame(TEXT) TO authenticated;

-- 7. NEW RPC: equip_comment_decoration(p_decoration_id TEXT DEFAULT NULL)
CREATE OR REPLACE FUNCTION public.equip_comment_decoration(p_decoration_id TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_clean_dec TEXT := NULLIF(lower(trim(COALESCE(p_decoration_id, ''))), '');
    v_xp INTEGER;
    v_avatar_key TEXT;
    v_avatar_frame TEXT;
    v_decoration_id TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to equip a comment decoration.';
    END IF;

    IF v_clean_dec IS NOT NULL AND NOT public.is_valid_comment_decoration(v_clean_dec) THEN
        RAISE EXCEPTION 'Invalid comment decoration.';
    END IF;

    SELECT GREATEST(COALESCE(p.xp, 0), public.compute_user_xp(v_uid))
    INTO v_xp
    FROM public.profiles p
    WHERE p.id = v_uid;

    IF v_xp IS NULL THEN
        RAISE EXCEPTION 'Profile not found.';
    END IF;

    IF v_clean_dec IS NOT NULL AND v_xp < 50 THEN
        RAISE EXCEPTION 'Requires at least 50 XP to unlock Comment Decorations.';
    END IF;

    UPDATE public.profiles
    SET
        xp = v_xp,
        comment_decoration_id = v_clean_dec,
        updated_at = NOW()
    WHERE id = v_uid
    RETURNING avatar_key, avatar_frame, comment_decoration_id, xp
    INTO v_avatar_key, v_avatar_frame, v_decoration_id, v_xp;

    RETURN jsonb_build_object(
        'avatar_key', v_avatar_key,
        'avatar_frame', v_avatar_frame,
        'comment_decoration_id', v_decoration_id,
        'xp', v_xp,
        'unlocked', (v_xp >= 50)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.equip_comment_decoration(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.equip_comment_decoration(TEXT) TO authenticated;

-- 8. UPGRADE RPC: create_anime_comment (SNAPSHOT DECORATION + ENRICH reply_to)
CREATE OR REPLACE FUNCTION public.create_anime_comment(
    p_anime_id INTEGER,
    p_content TEXT,
    p_anime_title TEXT DEFAULT NULL,
    p_anime_cover TEXT DEFAULT NULL,
    p_tagged_user_ids UUID[] DEFAULT NULL,
    p_reply_to JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_clean TEXT := trim(COALESCE(p_content, ''));
    v_comment_id UUID;
    v_created_at TIMESTAMPTZ;
    v_updated_at TIMESTAMPTZ;
    v_username TEXT;
    v_avatar_key TEXT;
    v_avatar_url TEXT;
    v_author_decoration TEXT := NULL;
    v_author_xp INTEGER := 0;
    v_preview TEXT;
    v_total_comments INTEGER;
    v_mentions_json JSONB;
    v_reply_to_clean JSONB := NULL;
    v_ref_message_id UUID := NULL;
    v_ref_author_id UUID := NULL;
    v_ref_sender_name TEXT := NULL;
    v_ref_content TEXT := NULL;
    v_ref_decoration TEXT := NULL;
    v_ref_sticker TEXT := NULL;
    v_ref_preview TEXT := NULL;
    v_sticker_match TEXT[];
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to post a message.';
    END IF;

    IF p_anime_id IS NULL OR p_anime_id <= 0 THEN
        RAISE EXCEPTION 'Invalid anime ID.';
    END IF;

    IF char_length(v_clean) < 1 THEN
        RAISE EXCEPTION 'Message cannot be empty.';
    END IF;

    IF char_length(v_clean) > 2000 THEN
        RAISE EXCEPTION 'Message cannot exceed 2000 characters.';
    END IF;

    SELECT
        p.username,
        COALESCE(NULLIF(p.avatar_key, ''), 'avatar_1'),
        p.avatar_url,
        NULLIF(lower(trim(COALESCE(p.comment_decoration_id, ''))), ''),
        GREATEST(COALESCE(p.xp, 0), public.compute_user_xp(v_uid))
    INTO v_username, v_avatar_key, v_avatar_url, v_author_decoration, v_author_xp
    FROM public.profiles p
    WHERE p.id = v_uid;

    IF v_username IS NULL THEN
        RAISE EXCEPTION 'Complete your profile before chatting.';
    END IF;

    IF v_author_xp < 50 OR NOT public.is_valid_comment_decoration(v_author_decoration) THEN
        v_author_decoration := NULL;
    END IF;

    INSERT INTO public.anime (anilist_id, title_romaji, title_english, cover_image)
    VALUES (
        p_anime_id,
        COALESCE(NULLIF(trim(p_anime_title), ''), 'Anime #' || p_anime_id::TEXT),
        NULLIF(trim(p_anime_title), ''),
        NULLIF(trim(p_anime_cover), '')
    )
    ON CONFLICT (anilist_id) DO UPDATE SET
        title_english = COALESCE(public.anime.title_english, EXCLUDED.title_english),
        cover_image = COALESCE(public.anime.cover_image, EXCLUDED.cover_image);

    -- Resolve optional flat reply_to quote object with authorUserId & decorationId
    IF p_reply_to IS NOT NULL AND jsonb_typeof(p_reply_to) = 'object' THEN
        BEGIN
            v_ref_message_id := NULLIF(trim(COALESCE(p_reply_to->>'messageId', '')), '')::UUID;
        EXCEPTION WHEN OTHERS THEN
            v_ref_message_id := NULL;
        END;

        IF v_ref_message_id IS NOT NULL THEN
            SELECT c.user_id, COALESCE(cp.username, 'Member'), c.content, c.comment_decoration_id
            INTO v_ref_author_id, v_ref_sender_name, v_ref_content, v_ref_decoration
            FROM public.anime_comments c
            LEFT JOIN public.profiles cp ON cp.id = c.user_id
            WHERE c.id = v_ref_message_id
              AND c.anime_id = p_anime_id
            LIMIT 1;

            IF v_ref_author_id IS NULL THEN
                SELECT cr.user_id, COALESCE(rp.username, 'Member'), cr.content, cr.comment_decoration_id
                INTO v_ref_author_id, v_ref_sender_name, v_ref_content, v_ref_decoration
                FROM public.comment_replies cr
                JOIN public.comment_reply_threads t ON t.id = cr.thread_id
                JOIN public.anime_comments pc ON pc.id = t.comment_id
                LEFT JOIN public.profiles rp ON rp.id = cr.user_id
                WHERE cr.id = v_ref_message_id
                  AND pc.anime_id = p_anime_id
                LIMIT 1;
            END IF;
        END IF;

        v_ref_sender_name := COALESCE(
            NULLIF(v_ref_sender_name, ''),
            NULLIF(trim(COALESCE(p_reply_to->>'senderName', '')), ''),
            'Member'
        );

        v_ref_preview := COALESCE(
            NULLIF(trim(COALESCE(p_reply_to->>'previewText', '')), ''),
            NULLIF(trim(COALESCE(v_ref_content, '')), ''),
            ''
        );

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

        IF v_ref_message_id IS NOT NULL OR v_ref_preview <> '' OR v_ref_sticker IS NOT NULL THEN
            v_reply_to_clean := jsonb_build_object(
                'messageId', COALESCE(v_ref_message_id::TEXT, ''),
                'authorUserId', v_ref_author_id::TEXT,
                'senderName', v_ref_sender_name,
                'previewText', left(v_ref_preview, 180),
                'stickerCode', v_ref_sticker,
                'decorationId', v_ref_decoration
            );
        END IF;
    END IF;

    INSERT INTO public.anime_comments (anime_id, user_id, content, reply_to, comment_decoration_id)
    VALUES (p_anime_id, v_uid, v_clean, v_reply_to_clean, v_author_decoration)
    RETURNING id, created_at, updated_at, comment_decoration_id
    INTO v_comment_id, v_created_at, v_updated_at, v_author_decoration;

    v_preview := left(v_clean, 160);

    IF v_ref_author_id IS NOT NULL AND v_ref_author_id <> v_uid THEN
        INSERT INTO public.user_notifications (
            recipient_user_id,
            sender_user_id,
            notification_type,
            anime_id,
            comment_id,
            thread_id,
            reply_id,
            preview_text
        ) VALUES (
            v_ref_author_id,
            v_uid,
            'thread_reply',
            p_anime_id,
            v_comment_id,
            NULL::UUID,
            NULL::UUID,
            v_preview
        )
        ON CONFLICT DO NOTHING;
    END IF;

    INSERT INTO public.user_notifications (
        recipient_user_id,
        sender_user_id,
        notification_type,
        anime_id,
        comment_id,
        thread_id,
        reply_id,
        preview_text
    )
    SELECT DISTINCT
        m.mentioned_user_id,
        v_uid,
        'mention_comment',
        p_anime_id,
        v_comment_id,
        NULL::UUID,
        NULL::UUID,
        v_preview
    FROM public._sync_content_mentions(v_comment_id, 'comment', p_anime_id, v_uid, v_clean, p_tagged_user_ids) m
    WHERE m.mentioned_user_id <> v_uid
    ON CONFLICT DO NOTHING;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', cm.id,
                'mentioned_user_id', cm.mentioned_user_id,
                'mentioned_username', cm.mentioned_username,
                'occurrence_position', cm.occurrence_position
            ) ORDER BY cm.occurrence_position ASC
        ),
        '[]'::jsonb
    )
    INTO v_mentions_json
    FROM public.content_mentions cm
    WHERE cm.content_id = v_comment_id
      AND cm.content_type = 'comment';

    SELECT (
        (SELECT COUNT(*) FROM public.anime_comments WHERE anime_id = p_anime_id) +
        (SELECT COUNT(*)
         FROM public.comment_replies cr
         JOIN public.comment_reply_threads t ON t.id = cr.thread_id
         JOIN public.anime_comments pc ON pc.id = t.comment_id
         WHERE pc.anime_id = p_anime_id)
    )::INTEGER
    INTO v_total_comments;

    RETURN jsonb_build_object(
        'comment', jsonb_build_object(
            'id', v_comment_id,
            'anime_id', p_anime_id,
            'user_id', v_uid,
            'username', v_username,
            'avatar_key', v_avatar_key,
            'avatar_url', v_avatar_url,
            'comment_decoration_id', v_author_decoration,
            'content', v_clean,
            'reply_to', v_reply_to_clean,
            'source_type', 'comment',
            'created_at', v_created_at,
            'updated_at', v_updated_at,
            'mentions', v_mentions_json,
            'threads', '[]'::jsonb
        ),
        'total_comments', v_total_comments
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_anime_comment(INTEGER, TEXT, TEXT, TEXT, UUID[], JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_anime_comment(INTEGER, TEXT, TEXT, TEXT, UUID[], JSONB) TO authenticated;

-- 9. UPGRADE RPC: get_anime_discussion_page (INCLUDE comment_decoration_id & ENRICHED reply_to)
CREATE OR REPLACE FUNCTION public.get_anime_discussion_page(
    p_anime_id INTEGER,
    p_limit INTEGER DEFAULT 15,
    p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 50);
    v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
    v_total INTEGER;
    v_comments JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to view live chat.';
    END IF;

    SELECT (
        (SELECT COUNT(*) FROM public.anime_comments WHERE anime_id = p_anime_id) +
        (SELECT COUNT(*)
         FROM public.comment_replies cr
         JOIN public.comment_reply_threads t ON t.id = cr.thread_id
         JOIN public.anime_comments pc ON pc.id = t.comment_id
         WHERE pc.anime_id = p_anime_id)
    )::INTEGER
    INTO v_total;

    SELECT COALESCE(
        jsonb_agg(msg_obj ORDER BY created_at DESC),
        '[]'::jsonb
    )
    INTO v_comments
    FROM (
        SELECT * FROM (
            SELECT
                c.created_at,
                jsonb_build_object(
                    'id', c.id,
                    'anime_id', c.anime_id,
                    'user_id', c.user_id,
                    'username', COALESCE(p.username, 'Member'),
                    'avatar_key', COALESCE(NULLIF(p.avatar_key, ''), 'avatar_1'),
                    'avatar_url', p.avatar_url,
                    'comment_decoration_id', c.comment_decoration_id,
                    'content', c.content,
                    'reply_to', c.reply_to,
                    'source_type', 'comment',
                    'created_at', c.created_at,
                    'updated_at', c.updated_at,
                    'mentions', COALESCE((
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'id', cm.id,
                                'mentioned_user_id', cm.mentioned_user_id,
                                'mentioned_username', cm.mentioned_username,
                                'occurrence_position', cm.occurrence_position
                            ) ORDER BY cm.occurrence_position ASC
                        )
                        FROM public.content_mentions cm
                        WHERE cm.content_id = c.id
                          AND cm.content_type = 'comment'
                    ), '[]'::jsonb),
                    'threads', '[]'::jsonb
                ) AS msg_obj
            FROM public.anime_comments c
            LEFT JOIN public.profiles p ON p.id = c.user_id
            WHERE c.anime_id = p_anime_id

            UNION ALL

            SELECT
                r.created_at,
                jsonb_build_object(
                    'id', r.id,
                    'anime_id', pc.anime_id,
                    'user_id', r.user_id,
                    'username', COALESCE(rp.username, 'Member'),
                    'avatar_key', COALESCE(NULLIF(rp.avatar_key, ''), 'avatar_1'),
                    'avatar_url', rp.avatar_url,
                    'comment_decoration_id', r.comment_decoration_id,
                    'content', r.content,
                    'reply_to', jsonb_build_object(
                        'messageId', COALESCE(
                            r.quoted_reply_id,
                            CASE
                                WHEN r.parent_comment_id IS NOT NULL AND r.parent_comment_id <> t.comment_id THEN r.parent_comment_id
                                ELSE COALESCE(r.quoted_comment_id, t.comment_id)
                            END
                        )::TEXT,
                        'authorUserId', CASE
                            WHEN COALESCE(r.quoted_reply_id, CASE WHEN r.parent_comment_id IS NOT NULL AND r.parent_comment_id <> t.comment_id THEN r.parent_comment_id ELSE NULL END) IS NOT NULL THEN
                                qr.user_id::TEXT
                            ELSE
                                pc.user_id::TEXT
                        END,
                        'senderName', CASE
                            WHEN COALESCE(r.quoted_reply_id, CASE WHEN r.parent_comment_id IS NOT NULL AND r.parent_comment_id <> t.comment_id THEN r.parent_comment_id ELSE NULL END) IS NOT NULL THEN
                                COALESCE(NULLIF(r.quoted_username, ''), qrp.username, 'Member')
                            ELSE
                                COALESCE(NULLIF(r.quoted_username, ''), pcp.username, 'Member')
                        END,
                        'previewText', CASE
                            WHEN COALESCE(r.quoted_reply_id, CASE WHEN r.parent_comment_id IS NOT NULL AND r.parent_comment_id <> t.comment_id THEN r.parent_comment_id ELSE NULL END) IS NOT NULL THEN
                                COALESCE(NULLIF(r.quoted_preview, ''), left(trim(qr.content), 180), '')
                            ELSE
                                COALESCE(NULLIF(r.quoted_preview, ''), left(trim(pc.content), 180), '')
                        END,
                        'decorationId', CASE
                            WHEN COALESCE(r.quoted_reply_id, CASE WHEN r.parent_comment_id IS NOT NULL AND r.parent_comment_id <> t.comment_id THEN r.parent_comment_id ELSE NULL END) IS NOT NULL THEN
                                qr.comment_decoration_id
                            ELSE
                                pc.comment_decoration_id
                        END,
                        'stickerCode', NULL
                    ),
                    'source_type', 'reply',
                    'thread_id', r.thread_id,
                    'created_at', r.created_at,
                    'updated_at', r.updated_at,
                    'mentions', COALESCE((
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'id', rm.id,
                                'mentioned_user_id', rm.mentioned_user_id,
                                'mentioned_username', rm.mentioned_username,
                                'occurrence_position', rm.occurrence_position
                            ) ORDER BY rm.occurrence_position ASC
                        )
                        FROM public.content_mentions rm
                        WHERE rm.content_id = r.id
                          AND rm.content_type = 'reply'
                    ), '[]'::jsonb),
                    'threads', '[]'::jsonb
                ) AS msg_obj
            FROM public.comment_replies r
            JOIN public.comment_reply_threads t ON t.id = r.thread_id
            JOIN public.anime_comments pc ON pc.id = t.comment_id
            LEFT JOIN public.profiles pcp ON pcp.id = pc.user_id
            LEFT JOIN public.profiles rp ON rp.id = r.user_id
            LEFT JOIN public.comment_replies qr
                ON qr.id = COALESCE(
                    r.quoted_reply_id,
                    CASE
                        WHEN r.parent_comment_id IS NOT NULL AND r.parent_comment_id <> t.comment_id THEN r.parent_comment_id
                        ELSE NULL
                    END
                )
            LEFT JOIN public.profiles qrp ON qrp.id = qr.user_id
            WHERE pc.anime_id = p_anime_id
        ) flat_feed
        ORDER BY created_at DESC
        LIMIT v_limit OFFSET v_offset
    ) page_rows;

    RETURN jsonb_build_object(
        'anime_id', p_anime_id,
        'total_comments', v_total,
        'has_more', (v_offset + v_limit) < v_total,
        'comments', v_comments
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_anime_discussion_page(INTEGER, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_anime_discussion_page(INTEGER, INTEGER, INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';
