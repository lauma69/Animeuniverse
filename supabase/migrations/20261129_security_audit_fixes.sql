-- ============================================================================
-- ANIME UNIVERSE — COMPLETE SECURITY AUDIT PATCH (STANDALONE MIGRATION)
-- Run this script once in the Supabase SQL Editor to apply all SQL & RLS fixes.
-- ============================================================================

-- 1. Enable Username Sign-In with Strict Exact-Match & Length Validation
CREATE OR REPLACE FUNCTION public.resolve_login_email(p_identifier TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_clean TEXT := trim(leading '@' FROM trim(COALESCE(p_identifier, '')));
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
    SELECT u.email INTO v_email
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE lower(trim(p.username)) = lower(v_clean)
    LIMIT 1;
    RETURN v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_login_email(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(TEXT) TO anon, authenticated, service_role;

-- 2. Open Community Join (No member limit, no invitation code required, no auto-admin escalation)
CREATE OR REPLACE FUNCTION public.validate_invitation_code(p_code TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_active_count INTEGER;
BEGIN
    SELECT COUNT(*) INTO v_active_count
    FROM public.community_members
    WHERE status = 'active';

    RETURN jsonb_build_object(
        'valid', TRUE,
        'reason', 'Community is open to everyone. No invitation code required.',
        'active_count', v_active_count,
        'max_capacity', NULL
    );
END;
$$;

REVOKE ALL ON FUNCTION public.validate_invitation_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_invitation_code(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.join_community(
    p_username TEXT DEFAULT NULL,
    p_avatar_key TEXT DEFAULT 'avatar_1',
    p_code TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_clean_username TEXT := trim(COALESCE(p_username, ''));
    v_active_count INTEGER;
    v_existing_member RECORD;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF char_length(v_clean_username) < 2 THEN
        SELECT COALESCE(NULLIF(trim(username), ''), 'traveler_' || left(replace(v_user_id::text, '-', ''), 8))
        INTO v_clean_username
        FROM public.profiles
        WHERE id = v_user_id;

        IF COALESCE(char_length(v_clean_username), 0) < 2 THEN
            v_clean_username := 'traveler_' || left(replace(v_user_id::text, '-', ''), 8);
        END IF;
    END IF;
    v_clean_username := left(v_clean_username, 32);

    SELECT * INTO v_existing_member
    FROM public.community_members
    WHERE user_id = v_user_id;

    IF FOUND AND v_existing_member.status = 'active' THEN
        RETURN jsonb_build_object('joined', TRUE, 'status', 'active', 'already_member', TRUE);
    END IF;

    SELECT COUNT(*) INTO v_active_count
    FROM public.community_members
    WHERE status = 'active';

    INSERT INTO public.profiles (id, username, avatar_key, role, can_generate_invites)
    VALUES (
        v_user_id,
        v_clean_username,
        COALESCE(NULLIF(trim(p_avatar_key), ''), 'avatar_1'),
        'member',
        FALSE
    )
    ON CONFLICT (id) DO UPDATE
        SET username = EXCLUDED.username,
            avatar_key = EXCLUDED.avatar_key,
            updated_at = NOW();

    INSERT INTO public.community_members (user_id, status, role)
    VALUES (v_user_id, 'active', 'member')
    ON CONFLICT (user_id) DO UPDATE
        SET status = 'active',
            joined_at = NOW(),
            updated_at = NOW();

    INSERT INTO public.privacy_settings (
        user_id,
        watchlist_visibility,
        reviews_visibility,
        collections_visibility,
        activity_visibility
    )
    VALUES (v_user_id, 'private', 'private', 'private', 'private')
    ON CONFLICT (user_id) DO NOTHING;

    RETURN jsonb_build_object(
        'joined', TRUE,
        'status', 'active',
        'role', 'member',
        'active_count', v_active_count + 1
    );
END;
$$;

REVOKE ALL ON FUNCTION public.join_community(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_community(TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.redeem_invitation_and_join(
    p_code TEXT,
    p_username TEXT,
    p_avatar_key TEXT DEFAULT 'avatar_1'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN public.join_community(p_username, p_avatar_key, NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_invitation_and_join(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation_and_join(TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_community_capacity()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT jsonb_build_object(
        'active_count', (SELECT COUNT(*) FROM public.community_members WHERE status = 'active'),
        'max_capacity', NULL
    );
$$;

REVOKE ALL ON FUNCTION public.get_community_capacity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_community_capacity() TO authenticated;

-- 3. Restrict get_database_storage_stats to Community Admins
CREATE OR REPLACE FUNCTION public.get_database_storage_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller UUID := auth.uid();
    v_limit_bytes BIGINT := 524288000; -- 500 MB
    v_total_db_bytes BIGINT;
    v_usage_pct NUMERIC(5, 2);
    v_warning_level TEXT;
    v_user_count INTEGER;
    v_review_count INTEGER;
    v_entry_count INTEGER;
    v_user_data_bytes BIGINT;
    v_review_table_bytes BIGINT;
    v_bytes_per_user BIGINT;
    v_bytes_per_review BIGINT;
    v_remaining_bytes BIGINT;
    v_estimated_remaining_users BIGINT;
    v_tables JSONB;
BEGIN
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NOT public.is_community_admin(v_caller) THEN
        RAISE EXCEPTION 'Administrator privileges required to view database storage statistics.';
    END IF;

    IF to_regclass('public.deleted_account_cooldowns') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.deleted_account_cooldowns WHERE email_available_at <= NOW() AND username_available_at <= NOW()';
    END IF;

    IF to_regclass('public.invitations') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.invitations WHERE expires_at <= NOW() - INTERVAL ''7 days'' AND uses_count = 0';
    END IF;

    SELECT pg_database_size(current_database()) INTO v_total_db_bytes;
    v_usage_pct := ROUND((v_total_db_bytes::NUMERIC / v_limit_bytes::NUMERIC) * 100.0, 2);
    v_warning_level := CASE
        WHEN v_usage_pct >= 95.0 THEN 'critical_95'
        WHEN v_usage_pct >= 85.0 THEN 'critical_85'
        WHEN v_usage_pct >= 75.0 THEN 'warning_75'
        WHEN v_usage_pct >= 60.0 THEN 'warning_60'
        ELSE 'normal'
    END;

    SELECT GREATEST(COUNT(*)::INTEGER, 1) INTO v_user_count FROM public.profiles;
    SELECT COUNT(*)::INTEGER INTO v_entry_count FROM public.user_anime;
    SELECT COUNT(*)::INTEGER INTO v_review_count
    FROM public.user_anime
    WHERE personal_rating > 0 AND length(trim(COALESCE(review_notes, ''))) > 0;

    SELECT COALESCE(SUM(pg_total_relation_size(c.oid)), 0)
    INTO v_user_data_bytes
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relname IN ('profiles', 'user_anime', 'collections', 'collection_anime', 'review_likes', 'community_members', 'privacy_settings');

    SELECT COALESCE(pg_total_relation_size('public.user_anime'::regclass), 0) INTO v_review_table_bytes;
    v_bytes_per_user := GREATEST(2048, (v_user_data_bytes / GREATEST(v_user_count, 1)));
    v_bytes_per_review := CASE WHEN v_entry_count > 0 THEN GREATEST(256, v_review_table_bytes / v_entry_count) ELSE 380 END;
    v_remaining_bytes := GREATEST(0, v_limit_bytes - v_total_db_bytes);
    v_estimated_remaining_users := v_remaining_bytes / GREATEST(v_bytes_per_user, 1);

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'table_name', t.relname,
                'row_count', GREATEST(0, t.reltuples::BIGINT),
                'table_bytes', pg_relation_size(t.oid),
                'index_bytes', pg_indexes_size(t.oid),
                'total_bytes', pg_total_relation_size(t.oid)
            )
            ORDER BY pg_total_relation_size(t.oid) DESC
        ),
        '[]'::jsonb
    )
    INTO v_tables
    FROM pg_class t
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
    WHERE ns.nspname = 'public' AND t.relkind = 'r';

    RETURN jsonb_build_object(
        'total_bytes', v_total_db_bytes,
        'limit_bytes', v_limit_bytes,
        'usage_percent', v_usage_pct,
        'warning_level', v_warning_level,
        'user_count', v_user_count,
        'entry_count', v_entry_count,
        'review_count', v_review_count,
        'bytes_per_user', v_bytes_per_user,
        'bytes_per_review', v_bytes_per_review,
        'estimated_remaining_users', v_estimated_remaining_users,
        'tables', v_tables
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_database_storage_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_database_storage_stats() TO authenticated;

-- 4. Update delete_my_account() to Purge Orphaned Mentions & All User Tables Safely
CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, storage, extensions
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

    BEGIN
        DELETE FROM storage.objects
        WHERE bucket_id = 'avatars'
          AND (
              (storage.foldername(name))[1] = v_user_id::text
              OR owner = v_user_id
              OR owner_id = v_user_id::text
          );
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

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

-- 5. Harden RLS Policies on public.anime, public.community_members, and public.invitations
DROP POLICY IF EXISTS anime_insert_active_member ON public.anime;
CREATE POLICY anime_insert_active_member ON public.anime
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() IS NOT NULL AND public.is_active_member(auth.uid()) AND anilist_id > 0);

DROP POLICY IF EXISTS anime_update_active_member ON public.anime;
CREATE POLICY anime_update_active_member ON public.anime
    FOR UPDATE TO authenticated
    USING (auth.uid() IS NOT NULL AND public.is_active_member(auth.uid()))
    WITH CHECK (auth.uid() IS NOT NULL AND public.is_active_member(auth.uid()) AND anilist_id > 0);

DROP POLICY IF EXISTS community_members_admin_update ON public.community_members;
CREATE POLICY community_members_admin_update ON public.community_members
    FOR UPDATE TO authenticated
    USING (public.is_community_admin(auth.uid()))
    WITH CHECK (public.is_community_admin(auth.uid()));

DROP POLICY IF EXISTS invitations_select_admin ON public.invitations;
CREATE POLICY invitations_select_admin ON public.invitations
    FOR SELECT TO authenticated
    USING (created_by = auth.uid() OR public.is_community_admin(auth.uid()));

DROP POLICY IF EXISTS invitations_insert_admin ON public.invitations;
CREATE POLICY invitations_insert_admin ON public.invitations
    FOR INSERT TO authenticated
    WITH CHECK (public.can_invite(auth.uid()) AND created_by = auth.uid());

DROP POLICY IF EXISTS invitations_update_admin ON public.invitations;
CREATE POLICY invitations_update_admin ON public.invitations
    FOR UPDATE TO authenticated
    USING (created_by = auth.uid() OR public.is_community_admin(auth.uid()))
    WITH CHECK (created_by = auth.uid() OR public.is_community_admin(auth.uid()));

-- 6. Harden RLS Policies on Optional/Migration Tables (notifications & comment_reply_threads)
DO $$
BEGIN
    IF to_regclass('public.notifications') IS NOT NULL THEN
        EXECUTE 'DROP POLICY IF EXISTS "Users can insert own notifications" ON public.notifications';
        EXECUTE 'CREATE POLICY "Users can insert own notifications" ON public.notifications FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND (sender_user_id IS NULL OR sender_user_id = auth.uid()) AND type <> ''system'')';
    END IF;

    IF to_regclass('public.comment_reply_threads') IS NOT NULL AND to_regclass('public.anime_comments') IS NOT NULL THEN
        EXECUTE 'DROP POLICY IF EXISTS comment_reply_threads_insert_policy ON public.comment_reply_threads';
        EXECUTE 'CREATE POLICY comment_reply_threads_insert_policy ON public.comment_reply_threads FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()) AND EXISTS (SELECT 1 FROM public.anime_comments c WHERE c.id = comment_id))';
    END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
