-- ============================================================================
-- ANIME UNIVERSE — Profile Identity Isolation & Custom PFP Storage RLS Patch
-- Non-destructive & idempotent: preserves ALL existing user records & profiles.
-- Run once in the Supabase SQL Editor.
-- ============================================================================

-- 1. Ensure strict Auth UUID ownership policies on public.profiles
--    (One profile per auth.users.id is guaranteed by the PRIMARY KEY on id.)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND auth.uid() = id
        AND role = 'member'
        AND can_generate_invites = FALSE
    );

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
    FOR UPDATE TO authenticated
    USING (auth.uid() IS NOT NULL AND auth.uid() = id)
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND auth.uid() = id
        AND role IS NOT DISTINCT FROM (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
        AND can_generate_invites IS NOT DISTINCT FROM (SELECT p.can_generate_invites FROM public.profiles p WHERE p.id = auth.uid())
    );

-- Ensure case-insensitive unique username index exists without mutating existing rows.
-- If legacy duplicate usernames exist, this emits a NOTICE so an admin can resolve them manually.
DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_username_lower_unique
        ON public.profiles (lower(trim(username)));
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'Duplicate case-insensitive usernames exist in public.profiles. Resolve duplicates manually before creating idx_profiles_username_lower_unique.';
END $$;

-- 2. Harden resolve_login_email: refuse ambiguous matches instead of returning LIMIT 1
CREATE OR REPLACE FUNCTION public.resolve_login_email(p_identifier TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_clean TEXT := trim(leading '@' FROM trim(COALESCE(p_identifier, '')));
    v_count INTEGER := 0;
    v_email TEXT;
BEGIN
    IF v_clean = '' THEN
        RETURN NULL;
    END IF;
    IF position('@' IN v_clean) > 1 THEN
        RETURN lower(v_clean);
    END IF;
    IF char_length(v_clean) < 2 OR char_length(v_clean) > 32 THEN
        RETURN NULL;
    END IF;

    SELECT COUNT(*), MIN(u.email)
    INTO v_count, v_email
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE lower(trim(p.username)) = lower(v_clean);

    -- Refuse ambiguous username resolution rather than authenticating into the wrong account
    IF v_count <> 1 THEN
        RETURN NULL;
    END IF;

    RETURN v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_login_email(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(TEXT) TO anon, authenticated, service_role;

-- 3. Re-assert public read & strict owner write/delete RLS on profile-pictures bucket
DO $$
BEGIN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
        'profile-pictures',
        'profile-pictures',
        TRUE,
        524288,
        ARRAY['image/webp']
    )
    ON CONFLICT (id) DO UPDATE
        SET public = TRUE,
            file_size_limit = EXCLUDED.file_size_limit,
            allowed_mime_types = EXCLUDED.allowed_mime_types;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Verify profile-pictures bucket is set to Public in Supabase Storage UI.';
END $$;

DO $$
BEGIN
    DROP POLICY IF EXISTS profile_pictures_public_read ON storage.objects;
    CREATE POLICY profile_pictures_public_read ON storage.objects
        FOR SELECT USING (bucket_id = 'profile-pictures');

    DROP POLICY IF EXISTS profile_pictures_owner_insert ON storage.objects;
    CREATE POLICY profile_pictures_owner_insert ON storage.objects
        FOR INSERT TO authenticated
        WITH CHECK (
            bucket_id = 'profile-pictures'
            AND auth.uid() IS NOT NULL
            AND COALESCE((storage.foldername(name))[1], '') = auth.uid()::text
            AND name ~ ('^' || auth.uid()::text || '/pfp_[A-Za-z0-9_-]{8,64}\.webp$')
        );

    DROP POLICY IF EXISTS profile_pictures_owner_delete ON storage.objects;
    CREATE POLICY profile_pictures_owner_delete ON storage.objects
        FOR DELETE TO authenticated
        USING (
            bucket_id = 'profile-pictures'
            AND auth.uid() IS NOT NULL
            AND COALESCE((storage.foldername(name))[1], '') = auth.uid()::text
        );
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Verify profile-pictures storage RLS policies in Supabase Storage UI.';
END $$;

-- 4. Re-assert strict owner isolation on public.user_pfps
DO $$
BEGIN
    IF to_regclass('public.user_pfps') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.user_pfps ENABLE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS user_pfps_select_own ON public.user_pfps';
        EXECUTE 'CREATE POLICY user_pfps_select_own ON public.user_pfps FOR SELECT TO authenticated USING (auth.uid() = user_id)';
        EXECUTE 'DROP POLICY IF EXISTS user_pfps_insert_own ON public.user_pfps';
        EXECUTE 'CREATE POLICY user_pfps_insert_own ON public.user_pfps FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND split_part(storage_path, ''/'', 1) = auth.uid()::text)';
        EXECUTE 'DROP POLICY IF EXISTS user_pfps_update_own ON public.user_pfps';
        EXECUTE 'CREATE POLICY user_pfps_update_own ON public.user_pfps FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id AND split_part(storage_path, ''/'', 1) = auth.uid()::text)';
        EXECUTE 'DROP POLICY IF EXISTS user_pfps_delete_own ON public.user_pfps';
        EXECUTE 'CREATE POLICY user_pfps_delete_own ON public.user_pfps FOR DELETE TO authenticated USING (auth.uid() = user_id)';
    END IF;
END $$;

-- 5. Ensure all authenticated members can read public profile fields (username, avatar_url, frame)
--    so every user's PFP & username render consistently on all other devices/accounts
DROP POLICY IF EXISTS profiles_select_policy ON public.profiles;
DROP POLICY IF EXISTS profiles_readable_by_authenticated_users ON public.profiles;
CREATE POLICY profiles_readable_by_authenticated_users ON public.profiles
    FOR SELECT TO authenticated
    USING (TRUE);

ALTER TABLE public.profiles REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
        EXCEPTION WHEN duplicate_object THEN
            NULL;
        END;
    END IF;
END $$;

-- 6. Safe, non-destructive auto-backfill: if any profile already stores a valid
--    Supabase Storage public URL for `profile-pictures`, reuse its origin to fill
--    missing `profiles.avatar_url` rows from `public.user_pfps WHERE is_current = TRUE`.
DO $$
DECLARE
    v_origin TEXT;
    v_updated INTEGER := 0;
BEGIN
    IF to_regclass('public.user_pfps') IS NOT NULL THEN
        SELECT substring(p.avatar_url FROM '^(https://[A-Za-z0-9.-]+\.supabase\.co)/storage/v1/object/public/profile-pictures/')
        INTO v_origin
        FROM public.profiles p
        WHERE p.avatar_url LIKE 'https://%.supabase.co/storage/v1/object/public/profile-pictures/%'
        LIMIT 1;

        IF v_origin IS NOT NULL THEN
            UPDATE public.profiles p
            SET avatar_url = v_origin || '/storage/v1/object/public/profile-pictures/' || u.storage_path,
                updated_at = NOW()
            FROM public.user_pfps u
            WHERE u.user_id = p.id
              AND u.is_current = TRUE
              AND (p.avatar_url IS NULL OR trim(p.avatar_url) = '');
            GET DIAGNOSTICS v_updated = ROW_COUNT;
            RAISE NOTICE 'Backfilled % profile avatar_url row(s) using origin %.', v_updated, v_origin;
        ELSE
            RAISE NOTICE 'No existing Supabase avatar_url origin found for auto-backfill. If any user has a current row in user_pfps with NULL profiles.avatar_url, run the manual UPDATE with your project ref.';
        END IF;
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
