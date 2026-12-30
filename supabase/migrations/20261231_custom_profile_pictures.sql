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
