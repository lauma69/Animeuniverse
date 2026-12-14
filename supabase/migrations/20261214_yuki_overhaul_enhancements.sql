-- ============================================================================
-- ANIME UNIVERSE — COMPLETE SELF-CONTAINED YUKI AI SETUP & OVERHAUL MIGRATION
-- File: supabase/migrations/20261214_yuki_overhaul_enhancements.sql
--
-- Safe to run standalone even if 20261213_yuki_ai_assistant.sql was NEVER run,
-- AND safe to re-run idempotently if it was already run.
--
-- What this sets up:
--   1. `public.yuki_expressions` synced from Supabase Storage `yuki_bot_emojis`
--      across all 21 nuanced emotions + public SELECT policy on `storage.objects`
--   2. `public.yuki_user_memory` (strict per-user RLS JSONB memory & settings)
--   3. `public.yuki_rate_limits` (server-side rate limiting ledger)
--   4. Authenticated RPCs: `get_yuki_expressions()`, `get_yuki_state()`,
--      `update_yuki_settings()`, `update_yuki_memory()`, `clear_yuki_memory()`
--   5. Immediately runs `get_yuki_expressions()` at the end so your existing
--      `yuki_bot_emojis` files are indexed right away.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. YUKI EXPRESSIONS CATALOG (Backed by Supabase Storage `yuki_bot_emojis`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yuki_expressions (
    id TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,95}$'),
    bucket_name TEXT NOT NULL DEFAULT 'yuki_bot_emojis'
        CHECK (bucket_name IN ('yuki_bot_emojis', 'yuki-bot-emojis')),
    storage_path TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'neutral',
    mime_type TEXT NOT NULL DEFAULT 'image/png',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure category CHECK constraint supports all 21 emotions
DO $$
DECLARE
    v_conname TEXT;
BEGIN
    SELECT c.conname INTO v_conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'yuki_expressions'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%category%';

    IF v_conname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.yuki_expressions DROP CONSTRAINT %I', v_conname);
    END IF;

    ALTER TABLE public.yuki_expressions
        ADD CONSTRAINT yuki_expressions_category_check
        CHECK (category IN (
            'neutral', 'happy', 'excited', 'laughing', 'embarrassed', 'tsundere',
            'annoyed', 'angry', 'frustrated', 'sad', 'worried', 'surprised',
            'confused', 'curious', 'thinking', 'sleepy', 'celebrating',
            'sarcastic', 'smug', 'mischievous', 'disbelief'
        ));
END $$;

CREATE INDEX IF NOT EXISTS idx_yuki_expressions_category
    ON public.yuki_expressions (is_active, category, id);

ALTER TABLE public.yuki_expressions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS yuki_expressions_public_select ON public.yuki_expressions;
CREATE POLICY yuki_expressions_public_select ON public.yuki_expressions
    FOR SELECT USING (is_active = TRUE);

-- Allow public read & listing on Supabase Storage bucket `yuki_bot_emojis`
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage'
          AND tablename = 'objects'
          AND policyname = 'yuki_bot_emojis_public_read'
    ) THEN
        CREATE POLICY yuki_bot_emojis_public_read
            ON storage.objects
            FOR SELECT
            USING (bucket_id IN ('yuki_bot_emojis', 'yuki-bot-emojis'));
    END IF;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping storage.objects policy creation (managed by Supabase Dashboard bucket public toggle; get_yuki_expressions RPC still syncs via SECURITY DEFINER).';
END $$;

-- Helper: derive clean semantic slug ID from storage path
CREATE OR REPLACE FUNCTION public._yuki_slug_from_path(p_path TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_file TEXT;
    v_base TEXT;
    v_slug TEXT;
BEGIN
    v_file := regexp_replace(COALESCE(p_path, ''), '^.*/', '');
    v_base := regexp_replace(v_file, '\.[^.]+$', '');
    v_slug := lower(regexp_replace(v_base, '[^a-zA-Z0-9]+', '_', 'g'));
    v_slug := trim(BOTH '_' FROM v_slug);
    IF v_slug IS NULL OR v_slug = '' THEN
        v_slug := 'yuki_' || substr(md5(COALESCE(p_path, '')), 1, 8);
    END IF;
    IF left(v_slug, 1) !~ '[a-z0-9]' THEN
        v_slug := 'y_' || v_slug;
    END IF;
    RETURN left(v_slug, 96);
END;
$$;

-- Helper: map any real filename/folder inside `yuki_bot_emojis` into the 21 categories
CREATE OR REPLACE FUNCTION public._yuki_infer_category(p_path TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_norm TEXT := lower(COALESCE(p_path, ''));
BEGIN
    IF v_norm ~ '(blush|embarrass|shy|fluster|bashful|uwu|flirt|heart|love|redface)' THEN
        RETURN 'embarrassed';
    ELSIF v_norm ~ '(smug|cocky|confident|superior|heh|smirk|proud_grin|boast)' THEN
        RETURN 'smug';
    ELSIF v_norm ~ '(mischiev|evil|plotting|schem|gremlin|devil|teasing_grin|sneaky|devious|tease|wink)' THEN
        RETURN 'mischievous';
    ELSIF v_norm ~ '(sarcas|sass|troll|mock|ironic|snark|eye_roll_smirk)' THEN
        RETURN 'sarcastic';
    ELSIF v_norm ~ '(disbelief|wtf|are_you_serious|seriously|deadpan|stare|blank|bruh|speechless|skeptic|doubt|eyeroll)' THEN
        RETURN 'disbelief';
    ELSIF v_norm ~ '(tsun|hmph|pout|baka|defensive|cross|arms|glare|stubborn|tsundere)' THEN
        RETURN 'tsundere';
    ELSIF v_norm ~ '(laugh|lol|haha|giggle|chuckle|playful|hehe|kek|rofl|lmao)' THEN
        RETURN 'laughing';
    ELSIF v_norm ~ '(celebrat|victory|win|party|cheer|trophy|crown|confetti|pose|proud)' THEN
        RETURN 'celebrating';
    ELSIF v_norm ~ '(excit|hype|pumped|hyped|thrill|starry|sparkle_eyes|woah_yes|yay|fired_up|ecstatic)' THEN
        RETURN 'excited';
    ELSIF v_norm ~ '(happy|smile|joy|glad|sparkle|beam|cheerful|delight|bright|here|grin)' THEN
        RETURN 'happy';
    ELSIF v_norm ~ '(frustrat|groan|facepalm|exasperat|stressed|headache|fed_up)' THEN
        RETURN 'frustrated';
    ELSIF v_norm ~ '(angry|mad|rage|furious|fume|yell|shout|explode|steam|fire|wrath|angy)' THEN
        RETURN 'angry';
    ELSIF v_norm ~ '(annoy|irritat|sigh|roll|unimpress|done|meh|ugh|disgust|judg|bored)' THEN
        RETURN 'annoyed';
    ELSIF v_norm ~ '(worr|care|concern|comfort|gentle|pat|hug|sorry|soft|sympath|warm|kind)' THEN
        RETURN 'worried';
    ELSIF v_norm ~ '(sad|cry|tear|depress|disappoint|sob|gloom|down|hurt|lonely|broken|pout_sad)' THEN
        RETURN 'sad';
    ELSIF v_norm ~ '(surpris|shock|gasp|whoa|omg|stunn|wide|panic|alarm|ehh|wow|jaw)' THEN
        RETURN 'surprised';
    ELSIF v_norm ~ '(curious|intrigu|interest|peek|inspect|investigat|lean_in|ooh)' THEN
        RETURN 'curious';
    ELSIF v_norm ~ '(confus|question|huh|what|tilt|puzzle|wonder|lost|\?)' THEN
        RETURN 'confused';
    ELSIF v_norm ~ '(think|hmm|explain|smart|glasses|idea|read|book|study|note|ponder|analyz|point)' THEN
        RETURN 'thinking';
    ELSIF v_norm ~ '(sleep|tired|yawn|zzz|nap|drowsy|exhaust|bed|blanket|lazy|snooze)' THEN
        RETURN 'sleepy';
    ELSE
        RETURN 'neutral';
    END IF;
END;
$$;

-- Trigger function: auto-sync `yuki_bot_emojis` uploads/deletes into `public.yuki_expressions`
CREATE OR REPLACE FUNCTION public._sync_storage_yuki_expression()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
    v_slug TEXT;
    v_ext TEXT;
    v_mime TEXT;
    v_file TEXT;
    v_cat TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.bucket_id IN ('yuki_bot_emojis', 'yuki-bot-emojis') THEN
            DELETE FROM public.yuki_expressions
            WHERE bucket_name = OLD.bucket_id
              AND storage_path = OLD.name;
        END IF;
        RETURN OLD;
    END IF;

    IF NEW.bucket_id NOT IN ('yuki_bot_emojis', 'yuki-bot-emojis') THEN
        RETURN NEW;
    END IF;

    IF NEW.name IS NULL OR NEW.name = '' OR right(NEW.name, 1) = '/' OR NEW.name LIKE '.%' OR NEW.name LIKE '%/.%' THEN
        RETURN NEW;
    END IF;

    v_ext := lower(COALESCE(substring(NEW.name FROM '\.([^.]+)$'), ''));
    IF v_ext NOT IN ('png', 'webp', 'gif', 'apng', 'jpg', 'jpeg') THEN
        RETURN NEW;
    END IF;

    v_mime := CASE v_ext
        WHEN 'webp' THEN 'image/webp'
        WHEN 'gif' THEN 'image/gif'
        WHEN 'apng' THEN 'image/apng'
        WHEN 'png' THEN 'image/png'
        ELSE 'image/jpeg'
    END;
    v_file := regexp_replace(NEW.name, '^.*/', '');
    v_slug := public._yuki_slug_from_path(NEW.name);
    v_cat := public._yuki_infer_category(NEW.name);

    IF EXISTS (
        SELECT 1 FROM public.yuki_expressions ye
        WHERE ye.id = v_slug
          AND ye.storage_path <> NEW.name
    ) THEN
        v_slug := left(v_slug, 86) || '_' || substr(md5(NEW.name), 1, 8);
    END IF;

    INSERT INTO public.yuki_expressions (
        id, bucket_name, storage_path, file_name, category, mime_type, is_active, updated_at
    ) VALUES (
        v_slug, NEW.bucket_id, NEW.name, v_file, v_cat, v_mime, TRUE, NOW()
    )
    ON CONFLICT (storage_path) DO UPDATE SET
        bucket_name = EXCLUDED.bucket_name,
        file_name = EXCLUDED.file_name,
        category = EXCLUDED.category,
        mime_type = EXCLUDED.mime_type,
        is_active = TRUE,
        updated_at = NOW();

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    DROP TRIGGER IF EXISTS trg_sync_storage_yuki_expressions ON storage.objects;
    CREATE TRIGGER trg_sync_storage_yuki_expressions
        AFTER INSERT OR UPDATE OR DELETE ON storage.objects
        FOR EACH ROW
        EXECUTE FUNCTION public._sync_storage_yuki_expression();
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping storage.objects trigger for yuki_bot_emojis (sync runs automatically inside get_yuki_expressions RPC).';
END $$;

-- SECURITY DEFINER RPC: syncs all files in `yuki_bot_emojis` & returns active catalog
CREATE OR REPLACE FUNCTION public.get_yuki_expressions()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
    v_obj RECORD;
    v_slug TEXT;
    v_ext TEXT;
    v_mime TEXT;
    v_file TEXT;
    v_cat TEXT;
    v_result JSONB;
BEGIN
    UPDATE public.yuki_expressions ye
    SET is_active = FALSE, updated_at = NOW()
    WHERE ye.is_active = TRUE
      AND NOT EXISTS (
          SELECT 1 FROM storage.objects so
          WHERE so.bucket_id = ye.bucket_name
            AND so.name = ye.storage_path
      );

    FOR v_obj IN
        SELECT bucket_id, name
        FROM storage.objects
        WHERE bucket_id IN ('yuki_bot_emojis', 'yuki-bot-emojis')
          AND name IS NOT NULL
          AND name <> ''
          AND right(name, 1) <> '/'
          AND name NOT LIKE '.%'
          AND name NOT LIKE '%/.%'
    LOOP
        v_ext := lower(COALESCE(substring(v_obj.name FROM '\.([^.]+)$'), ''));
        IF v_ext NOT IN ('png', 'webp', 'gif', 'apng', 'jpg', 'jpeg') THEN
            CONTINUE;
        END IF;
        v_mime := CASE v_ext
            WHEN 'webp' THEN 'image/webp'
            WHEN 'gif' THEN 'image/gif'
            WHEN 'apng' THEN 'image/apng'
            WHEN 'png' THEN 'image/png'
            ELSE 'image/jpeg'
        END;
        v_file := regexp_replace(v_obj.name, '^.*/', '');
        v_slug := public._yuki_slug_from_path(v_obj.name);
        v_cat := public._yuki_infer_category(v_obj.name);

        IF EXISTS (
            SELECT 1 FROM public.yuki_expressions ye
            WHERE ye.id = v_slug
              AND ye.storage_path <> v_obj.name
        ) THEN
            v_slug := left(v_slug, 86) || '_' || substr(md5(v_obj.name), 1, 8);
        END IF;

        INSERT INTO public.yuki_expressions (
            id, bucket_name, storage_path, file_name, category, mime_type, is_active, updated_at
        ) VALUES (
            v_slug, v_obj.bucket_id, v_obj.name, v_file, v_cat, v_mime, TRUE, NOW()
        )
        ON CONFLICT (storage_path) DO UPDATE SET
            bucket_name = EXCLUDED.bucket_name,
            file_name = EXCLUDED.file_name,
            category = EXCLUDED.category,
            mime_type = EXCLUDED.mime_type,
            is_active = TRUE,
            updated_at = NOW();
    END LOOP;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', ye.id,
                'bucket_name', ye.bucket_name,
                'storage_path', ye.storage_path,
                'file_name', ye.file_name,
                'category', ye.category,
                'mime_type', ye.mime_type
            )
            ORDER BY ye.category ASC, ye.id ASC
        ),
        '[]'::jsonb
    )
    INTO v_result
    FROM public.yuki_expressions ye
    WHERE ye.is_active = TRUE;

    RETURN jsonb_build_object('expressions', v_result);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_yuki_expressions() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. YUKI PER-USER MEMORY, CONTEXT & SETTINGS (Strict Row-Level Security)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yuki_user_memory (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    profile_json JSONB NOT NULL DEFAULT '{
        "favorite_anime": [],
        "favorite_genres": [],
        "disliked_genres": [],
        "favorite_characters": [],
        "previous_recommendations": [],
        "ongoing_topics": [],
        "conversation_preferences": "",
        "mood_note": ""
    }'::jsonb,
    recent_context JSONB NOT NULL DEFAULT '[]'::jsonb,
    user_settings JSONB NOT NULL DEFAULT '{
        "enabled": true,
        "proactive_enabled": true,
        "notifications_enabled": true,
        "reminders_enabled": false,
        "checkin_enabled": false,
        "quiet_hours_start": 22,
        "quiet_hours_end": 8,
        "animate_expressions": true,
        "personality_intensity": "classic",
        "preferred_language": ""
    }'::jsonb,
    emotional_state TEXT NOT NULL DEFAULT 'neutral',
    last_expression_id TEXT,
    irritation_level INTEGER NOT NULL DEFAULT 0 CHECK (irritation_level BETWEEN 0 AND 5),
    last_interaction_at TIMESTAMPTZ,
    last_proactive_at TIMESTAMPTZ,
    last_proactive_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
DECLARE
    v_conname TEXT;
BEGIN
    SELECT c.conname INTO v_conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'yuki_user_memory'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%emotional_state%';

    IF v_conname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.yuki_user_memory DROP CONSTRAINT %I', v_conname);
    END IF;

    ALTER TABLE public.yuki_user_memory
        ADD CONSTRAINT yuki_user_memory_emotional_state_check
        CHECK (emotional_state IN (
            'neutral', 'happy', 'excited', 'laughing', 'embarrassed', 'tsundere',
            'annoyed', 'angry', 'frustrated', 'sad', 'worried', 'surprised',
            'confused', 'curious', 'thinking', 'sleepy', 'celebrating',
            'sarcastic', 'smug', 'mischievous', 'disbelief'
        ));
END $$;

ALTER TABLE public.yuki_user_memory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS yuki_memory_select_own ON public.yuki_user_memory;
CREATE POLICY yuki_memory_select_own ON public.yuki_user_memory
    FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS yuki_memory_insert_own ON public.yuki_user_memory;
CREATE POLICY yuki_memory_insert_own ON public.yuki_user_memory
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS yuki_memory_update_own ON public.yuki_user_memory;
CREATE POLICY yuki_memory_update_own ON public.yuki_user_memory
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS yuki_memory_delete_own ON public.yuki_user_memory;
CREATE POLICY yuki_memory_delete_own ON public.yuki_user_memory
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 3. SERVER-SIDE RATE LIMITING LEDGER (Service Role Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yuki_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.yuki_rate_limits ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 4. AUTHENTICATED USER RPC HELPERS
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
        'profile_json', v_row.profile_json,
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

CREATE OR REPLACE FUNCTION public.update_yuki_settings(p_settings JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_merged JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN
        RAISE EXCEPTION 'Invalid settings payload';
    END IF;

    INSERT INTO public.yuki_user_memory (user_id)
    VALUES (v_uid)
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.yuki_user_memory
    SET user_settings = user_settings || jsonb_strip_nulls(jsonb_build_object(
            'enabled', CASE WHEN jsonb_typeof(p_settings->'enabled') = 'boolean' THEN p_settings->'enabled' ELSE NULL END,
            'proactive_enabled', CASE WHEN jsonb_typeof(p_settings->'proactive_enabled') = 'boolean' THEN p_settings->'proactive_enabled' ELSE NULL END,
            'notifications_enabled', CASE WHEN jsonb_typeof(p_settings->'notifications_enabled') = 'boolean' THEN p_settings->'notifications_enabled' ELSE NULL END,
            'reminders_enabled', CASE WHEN jsonb_typeof(p_settings->'reminders_enabled') = 'boolean' THEN p_settings->'reminders_enabled' ELSE NULL END,
            'checkin_enabled', CASE WHEN jsonb_typeof(p_settings->'checkin_enabled') = 'boolean' THEN p_settings->'checkin_enabled' ELSE NULL END,
            'animate_expressions', CASE WHEN jsonb_typeof(p_settings->'animate_expressions') = 'boolean' THEN p_settings->'animate_expressions' ELSE NULL END,
            'quiet_hours_start', CASE WHEN jsonb_typeof(p_settings->'quiet_hours_start') = 'number' AND (p_settings->>'quiet_hours_start')::int BETWEEN 0 AND 23 THEN p_settings->'quiet_hours_start' ELSE NULL END,
            'quiet_hours_end', CASE WHEN jsonb_typeof(p_settings->'quiet_hours_end') = 'number' AND (p_settings->>'quiet_hours_end')::int BETWEEN 0 AND 23 THEN p_settings->'quiet_hours_end' ELSE NULL END,
            'personality_intensity', CASE WHEN p_settings->>'personality_intensity' IN ('mild', 'classic', 'spicy') THEN p_settings->'personality_intensity' ELSE NULL END,
            'preferred_language', CASE WHEN jsonb_typeof(p_settings->'preferred_language') = 'string' THEN to_jsonb(left(trim(p_settings->>'preferred_language'), 40)) ELSE NULL END
        )),
        updated_at = NOW()
    WHERE user_id = v_uid
    RETURNING user_settings INTO v_merged;

    RETURN v_merged;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_yuki_memory(p_profile JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_updated JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF p_profile IS NULL OR jsonb_typeof(p_profile) <> 'object' THEN
        RAISE EXCEPTION 'Invalid memory payload';
    END IF;
    IF length(p_profile::text) > 8192 THEN
        RAISE EXCEPTION 'Memory profile exceeds compact size limit (8 KB)';
    END IF;

    INSERT INTO public.yuki_user_memory (user_id)
    VALUES (v_uid)
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.yuki_user_memory
    SET profile_json = profile_json || jsonb_strip_nulls(jsonb_build_object(
            'favorite_anime', CASE WHEN jsonb_typeof(p_profile->'favorite_anime') = 'array' THEN p_profile->'favorite_anime' ELSE NULL END,
            'favorite_genres', CASE WHEN jsonb_typeof(p_profile->'favorite_genres') = 'array' THEN p_profile->'favorite_genres' ELSE NULL END,
            'disliked_genres', CASE WHEN jsonb_typeof(p_profile->'disliked_genres') = 'array' THEN p_profile->'disliked_genres' ELSE NULL END,
            'favorite_characters', CASE WHEN jsonb_typeof(p_profile->'favorite_characters') = 'array' THEN p_profile->'favorite_characters' ELSE NULL END,
            'ongoing_topics', CASE WHEN jsonb_typeof(p_profile->'ongoing_topics') = 'array' THEN p_profile->'ongoing_topics' ELSE NULL END,
            'conversation_preferences', CASE WHEN jsonb_typeof(p_profile->'conversation_preferences') = 'string' THEN to_jsonb(left(p_profile->>'conversation_preferences', 300)) ELSE NULL END
        )),
        updated_at = NOW()
    WHERE user_id = v_uid
    RETURNING profile_json INTO v_updated;

    RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_yuki_memory(p_clear_context BOOLEAN DEFAULT TRUE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_empty_profile JSONB := '{
        "favorite_anime": [],
        "favorite_genres": [],
        "disliked_genres": [],
        "favorite_characters": [],
        "previous_recommendations": [],
        "ongoing_topics": [],
        "conversation_preferences": "",
        "mood_note": ""
    }'::jsonb;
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
GRANT EXECUTE ON FUNCTION public.update_yuki_settings(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_yuki_memory(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_yuki_memory(BOOLEAN) TO authenticated;

-- Immediately index all existing files in `yuki_bot_emojis`
SELECT public.get_yuki_expressions();
