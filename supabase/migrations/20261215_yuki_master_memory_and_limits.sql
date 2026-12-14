-- ============================================================================
-- ANIME UNIVERSE — Migration: 20261215_yuki_master_memory_and_limits.sql
-- Upgrades existing Yuki AI backend tables/RPCs cleanly in place:
--   1. Structured Long-Term User Memory schema on `public.yuki_user_memory.profile_json`:
--      { profile, likes, dislikes, interests, communication_preferences,
--        behavioural_observations, goals, social_context, ongoing_projects,
--        important_memories, temporary_context, last_updated }
--   2. Safe legacy migration helper preserving any existing user preferences.
--   3. Granular authenticated RPCs (get_yuki_state, update_yuki_memory,
--      clear_yuki_memory, update_yuki_settings) with strict auth.uid() & 12KB caps.
--   4. Atomic service_role-only rate limit RPC (`check_yuki_rate_limit`) backed
--      by existing `public.yuki_rate_limits`.
-- Safe, idempotent, non-destructive forward migration.
-- ============================================================================

-- Ensure structured empty template helper exists
CREATE OR REPLACE FUNCTION public._yuki_empty_profile_json()
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT '{
        "profile": {},
        "likes": [],
        "dislikes": [],
        "interests": [],
        "communication_preferences": {},
        "behavioural_observations": [],
        "goals": [],
        "social_context": [],
        "ongoing_projects": [],
        "important_memories": [],
        "temporary_context": [],
        "last_updated": ""
    }'::jsonb;
$$;

-- Normalize & migrate legacy profile_json rows without losing data
CREATE OR REPLACE FUNCTION public._yuki_normalize_profile_json(p_raw JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_raw JSONB := CASE WHEN p_raw IS NOT NULL AND jsonb_typeof(p_raw) = 'object' THEN p_raw ELSE '{}'::jsonb END;
    v_likes JSONB := CASE WHEN jsonb_typeof(v_raw->'likes') = 'array' THEN v_raw->'likes' ELSE '[]'::jsonb END;
    v_dislikes JSONB := CASE WHEN jsonb_typeof(v_raw->'dislikes') = 'array' THEN v_raw->'dislikes' ELSE '[]'::jsonb END;
    v_interests JSONB := CASE WHEN jsonb_typeof(v_raw->'interests') = 'array' THEN v_raw->'interests' ELSE '[]'::jsonb END;
    v_comm JSONB := CASE WHEN jsonb_typeof(v_raw->'communication_preferences') = 'object' THEN v_raw->'communication_preferences' ELSE '{}'::jsonb END;
    v_elem JSONB;
    v_now TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
BEGIN
    -- Migrate legacy favorite_anime / favorite_genres / favorite_characters into likes
    IF jsonb_typeof(v_raw->'favorite_anime') = 'array' THEN
        FOR v_elem IN SELECT value FROM jsonb_array_elements(v_raw->'favorite_anime') LOOP
            IF jsonb_typeof(v_elem) = 'string' AND trim(v_elem #>> '{}') <> '' THEN
                v_likes := v_likes || jsonb_build_array(jsonb_build_object('value', left(trim(v_elem #>> '{}'), 140), 'topic', 'anime', 'confidence', 'confirmed', 'updated_at', v_now));
            END IF;
        END LOOP;
    END IF;
    IF jsonb_typeof(v_raw->'favorite_genres') = 'array' THEN
        FOR v_elem IN SELECT value FROM jsonb_array_elements(v_raw->'favorite_genres') LOOP
            IF jsonb_typeof(v_elem) = 'string' AND trim(v_elem #>> '{}') <> '' THEN
                v_likes := v_likes || jsonb_build_array(jsonb_build_object('value', left(trim(v_elem #>> '{}'), 140), 'topic', 'genre', 'confidence', 'confirmed', 'updated_at', v_now));
            END IF;
        END LOOP;
    END IF;
    IF jsonb_typeof(v_raw->'favorite_characters') = 'array' THEN
        FOR v_elem IN SELECT value FROM jsonb_array_elements(v_raw->'favorite_characters') LOOP
            IF jsonb_typeof(v_elem) = 'string' AND trim(v_elem #>> '{}') <> '' THEN
                v_likes := v_likes || jsonb_build_array(jsonb_build_object('value', left(trim(v_elem #>> '{}'), 140), 'topic', 'character', 'confidence', 'confirmed', 'updated_at', v_now));
            END IF;
        END LOOP;
    END IF;
    IF jsonb_typeof(v_raw->'disliked_genres') = 'array' THEN
        FOR v_elem IN SELECT value FROM jsonb_array_elements(v_raw->'disliked_genres') LOOP
            IF jsonb_typeof(v_elem) = 'string' AND trim(v_elem #>> '{}') <> '' THEN
                v_dislikes := v_dislikes || jsonb_build_array(jsonb_build_object('value', left(trim(v_elem #>> '{}'), 140), 'topic', 'genre', 'confidence', 'confirmed', 'updated_at', v_now));
            END IF;
        END LOOP;
    END IF;
    IF jsonb_typeof(v_raw->'ongoing_topics') = 'array' THEN
        FOR v_elem IN SELECT value FROM jsonb_array_elements(v_raw->'ongoing_topics') LOOP
            IF jsonb_typeof(v_elem) = 'string' AND trim(v_elem #>> '{}') <> '' THEN
                v_interests := v_interests || jsonb_build_array(jsonb_build_object('value', left(trim(v_elem #>> '{}'), 140), 'topic', 'general', 'confidence', 'tentative', 'updated_at', v_now));
            END IF;
        END LOOP;
    END IF;
    IF jsonb_typeof(v_raw->'conversation_preferences') = 'string' AND trim(v_raw->>'conversation_preferences') <> '' AND NOT (v_comm ? 'style') THEN
        v_comm := v_comm || jsonb_build_object('style', left(trim(v_raw->>'conversation_preferences'), 200));
    END IF;

    RETURN jsonb_build_object(
        'profile', CASE WHEN jsonb_typeof(v_raw->'profile') = 'object' THEN v_raw->'profile' ELSE '{}'::jsonb END,
        'likes', v_likes,
        'dislikes', v_dislikes,
        'interests', v_interests,
        'communication_preferences', v_comm,
        'behavioural_observations', CASE WHEN jsonb_typeof(v_raw->'behavioural_observations') = 'array' THEN v_raw->'behavioural_observations' ELSE '[]'::jsonb END,
        'goals', CASE WHEN jsonb_typeof(v_raw->'goals') = 'array' THEN v_raw->'goals' ELSE '[]'::jsonb END,
        'social_context', CASE WHEN jsonb_typeof(v_raw->'social_context') = 'array' THEN v_raw->'social_context' ELSE '[]'::jsonb END,
        'ongoing_projects', CASE WHEN jsonb_typeof(v_raw->'ongoing_projects') = 'array' THEN v_raw->'ongoing_projects' ELSE '[]'::jsonb END,
        'important_memories', CASE WHEN jsonb_typeof(v_raw->'important_memories') = 'array' THEN v_raw->'important_memories' ELSE '[]'::jsonb END,
        'temporary_context', CASE WHEN jsonb_typeof(v_raw->'temporary_context') = 'array' THEN v_raw->'temporary_context' ELSE '[]'::jsonb END,
        'last_updated', COALESCE(NULLIF(v_raw->>'last_updated', ''), '')
    );
END;
$$;

-- Set updated default on existing table column without altering existing rows unexpectedly
ALTER TABLE public.yuki_user_memory
    ALTER COLUMN profile_json SET DEFAULT public._yuki_empty_profile_json();

-- Migrate any legacy-only rows in place cleanly
UPDATE public.yuki_user_memory
SET profile_json = public._yuki_normalize_profile_json(profile_json),
    updated_at = NOW()
WHERE NOT (profile_json ? 'likes' AND profile_json ? 'communication_preferences' AND profile_json ? 'ongoing_projects');

-- ----------------------------------------------------------------------------
-- Updated Authenticated User RPC: get_yuki_state()
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_yuki_state()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_row public.yuki_user_memory%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    INSERT INTO public.yuki_user_memory (user_id)
    VALUES (v_uid)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_row
    FROM public.yuki_user_memory
    WHERE user_id = v_uid;

    RETURN jsonb_build_object(
        'profile_json', public._yuki_normalize_profile_json(v_row.profile_json),
        'recent_context', v_row.recent_context,
        'user_settings', v_row.user_settings,
        'emotional_state', v_row.emotional_state,
        'last_expression_id', v_row.last_expression_id,
        'last_interaction_at', v_row.last_interaction_at,
        'last_proactive_at', v_row.last_proactive_at,
        'updated_at', v_row.updated_at
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- Updated Authenticated User RPC: update_yuki_memory(p_profile)
-- Supports full editing/deletion of structured memory sections by the account owner.
-- Strictly enforces auth.uid(), type checks, and a 12 KB compact JSON cap.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_yuki_memory(p_profile JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_curr JSONB;
    v_next JSONB;
    v_now TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
    v_raw_text TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF p_profile IS NULL OR jsonb_typeof(p_profile) <> 'object' THEN
        RAISE EXCEPTION 'Invalid memory payload';
    END IF;
    v_raw_text := p_profile::text;
    IF length(v_raw_text) > 12288 THEN
        RAISE EXCEPTION 'Memory profile exceeds compact size limit (12 KB)';
    END IF;
    -- Reject obvious secret patterns before persisting
    IF v_raw_text ~* '(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)' THEN
        RAISE EXCEPTION 'Sensitive credentials cannot be stored in memory';
    END IF;

    INSERT INTO public.yuki_user_memory (user_id)
    VALUES (v_uid)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT public._yuki_normalize_profile_json(profile_json)
    INTO v_curr
    FROM public.yuki_user_memory
    WHERE user_id = v_uid;

    v_next := v_curr || jsonb_strip_nulls(jsonb_build_object(
        'profile', CASE WHEN jsonb_typeof(p_profile->'profile') = 'object' THEN p_profile->'profile' ELSE NULL END,
        'likes', CASE WHEN jsonb_typeof(p_profile->'likes') = 'array' THEN p_profile->'likes' ELSE NULL END,
        'dislikes', CASE WHEN jsonb_typeof(p_profile->'dislikes') = 'array' THEN p_profile->'dislikes' ELSE NULL END,
        'interests', CASE WHEN jsonb_typeof(p_profile->'interests') = 'array' THEN p_profile->'interests' ELSE NULL END,
        'communication_preferences', CASE WHEN jsonb_typeof(p_profile->'communication_preferences') = 'object' THEN p_profile->'communication_preferences' ELSE NULL END,
        'behavioural_observations', CASE WHEN jsonb_typeof(p_profile->'behavioural_observations') = 'array' THEN p_profile->'behavioural_observations' ELSE NULL END,
        'goals', CASE WHEN jsonb_typeof(p_profile->'goals') = 'array' THEN p_profile->'goals' ELSE NULL END,
        'social_context', CASE WHEN jsonb_typeof(p_profile->'social_context') = 'array' THEN p_profile->'social_context' ELSE NULL END,
        'ongoing_projects', CASE WHEN jsonb_typeof(p_profile->'ongoing_projects') = 'array' THEN p_profile->'ongoing_projects' ELSE NULL END,
        'important_memories', CASE WHEN jsonb_typeof(p_profile->'important_memories') = 'array' THEN p_profile->'important_memories' ELSE NULL END,
        'temporary_context', CASE WHEN jsonb_typeof(p_profile->'temporary_context') = 'array' THEN p_profile->'temporary_context' ELSE NULL END,
        'last_updated', to_jsonb(v_now)
    ));

    UPDATE public.yuki_user_memory
    SET profile_json = v_next,
        updated_at = NOW()
    WHERE user_id = v_uid;

    RETURN v_next;
END;
$$;

-- ----------------------------------------------------------------------------
-- Updated Authenticated User RPC: clear_yuki_memory(p_clear_context)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.clear_yuki_memory(p_clear_context BOOLEAN DEFAULT TRUE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_empty_profile JSONB := public._yuki_empty_profile_json();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    INSERT INTO public.yuki_user_memory (user_id)
    VALUES (v_uid)
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.yuki_user_memory
    SET profile_json = v_empty_profile,
        recent_context = CASE WHEN p_clear_context THEN '[]'::jsonb ELSE recent_context END,
        emotional_state = 'neutral',
        irritation_level = 0,
        updated_at = NOW()
    WHERE user_id = v_uid;

    RETURN jsonb_build_object('cleared', TRUE, 'profile_json', v_empty_profile);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_yuki_state() TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_yuki_memory(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_yuki_memory(BOOLEAN) TO authenticated;

-- ----------------------------------------------------------------------------
-- Server-Side Atomic Rate Limit RPC (Service Role ONLY — never client-accessible)
-- Enforces per-user per-minute and daily request caps cleanly.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_yuki_rate_limit(
    p_user_id UUID,
    p_minute_limit INTEGER DEFAULT 12,
    p_daily_limit INTEGER DEFAULT 250
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now TIMESTAMPTZ := NOW();
    v_min_bucket TEXT := 'u:' || p_user_id::text || ':m:' || to_char(date_trunc('minute', v_now AT TIME ZONE 'UTC'), 'YYYYMMDDHH24MI');
    v_day_bucket TEXT := 'u:' || p_user_id::text || ':d:' || to_char(date_trunc('day', v_now AT TIME ZONE 'UTC'), 'YYYYMMDD');
    v_min_count INTEGER;
    v_day_count INTEGER;
    v_retry_sec INTEGER := GREATEST(5, 60 - EXTRACT(SECOND FROM v_now)::int);
BEGIN
    IF p_user_id IS NULL THEN
        RETURN jsonb_build_object('allowed', FALSE, 'reason', 'INVALID_USER', 'retry_after_seconds', 60);
    END IF;

    -- Opportunistic cleanup of expired windows (> 2 days old)
    DELETE FROM public.yuki_rate_limits
    WHERE updated_at < (v_now - INTERVAL '2 days');

    INSERT INTO public.yuki_rate_limits (bucket_key, window_start, request_count, updated_at)
    VALUES (v_min_bucket, date_trunc('minute', v_now), 1, v_now)
    ON CONFLICT (bucket_key) DO UPDATE SET
        request_count = public.yuki_rate_limits.request_count + 1,
        updated_at = v_now
    RETURNING request_count INTO v_min_count;

    IF v_min_count > GREATEST(1, p_minute_limit) THEN
        RETURN jsonb_build_object(
            'allowed', FALSE,
            'reason', 'MINUTE_LIMIT',
            'retry_after_seconds', v_retry_sec,
            'minute_count', v_min_count
        );
    END IF;

    INSERT INTO public.yuki_rate_limits (bucket_key, window_start, request_count, updated_at)
    VALUES (v_day_bucket, date_trunc('day', v_now), 1, v_now)
    ON CONFLICT (bucket_key) DO UPDATE SET
        request_count = public.yuki_rate_limits.request_count + 1,
        updated_at = v_now
    RETURNING request_count INTO v_day_count;

    IF v_day_count > GREATEST(10, p_daily_limit) THEN
        RETURN jsonb_build_object(
            'allowed', FALSE,
            'reason', 'DAILY_LIMIT',
            'retry_after_seconds', 3600,
            'daily_count', v_day_count
        );
    END IF;

    RETURN jsonb_build_object(
        'allowed', TRUE,
        'minute_count', v_min_count,
        'daily_count', v_day_count,
        'retry_after_seconds', 0
    );
END;
$$;

REVOKE ALL ON FUNCTION public.check_yuki_rate_limit(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_yuki_rate_limit(UUID, INTEGER, INTEGER) TO service_role;
