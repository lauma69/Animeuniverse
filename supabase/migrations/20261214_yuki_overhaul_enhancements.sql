-- ============================================================================
-- ANIME UNIVERSE — Migration: 20261214_yuki_overhaul_enhancements.sql
-- Non-destructive forward enhancement for Yuki AI Companion:
--   1. Expands valid emotion/expression categories (21 nuanced emotions)
--   2. Enhances `_yuki_infer_category` filename/folder mapping for `yuki_bot_emojis`
--   3. Ensures `get_yuki_expressions()` re-evaluates categories on sync
--   4. Persists `preferred_language` inside `update_yuki_settings`
-- Zero new tables. Zero breaking changes to existing rows or other features.
-- ============================================================================

-- 1. Expand allowed categories on `public.yuki_expressions`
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

-- 2. Expand allowed emotional_state values on `public.yuki_user_memory`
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

-- 3. Enhanced semantic category inference for `yuki_bot_emojis`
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
    ELSIF v_norm ~ '(mischiev|evil|plotting|schem|gremlin|devil|teasing_grin|sneaky|devious)' THEN
        RETURN 'mischievous';
    ELSIF v_norm ~ '(sarcas|sass|troll|mock|ironic|snark|eye_roll_smirk)' THEN
        RETURN 'sarcastic';
    ELSIF v_norm ~ '(disbelief|wtf|are_you_serious|seriously|deadpan|stare|blank|bruh|speechless|skeptic|doubt)' THEN
        RETURN 'disbelief';
    ELSIF v_norm ~ '(tsun|hmph|pout|baka|defensive|cross|arms|glare|stubborn|tsundere)' THEN
        RETURN 'tsundere';
    ELSIF v_norm ~ '(laugh|lol|haha|giggle|chuckle|tease|playful|wink|hehe|kek|rofl|lmao)' THEN
        RETURN 'laughing';
    ELSIF v_norm ~ '(celebrat|victory|win|party|cheer|trophy|crown|confetti|pose|proud)' THEN
        RETURN 'celebrating';
    ELSIF v_norm ~ '(excit|hype|pumped|hyped|thrill|starry|sparkle_eyes|woah_yes|yay|fired_up|ecstatic)' THEN
        RETURN 'excited';
    ELSIF v_norm ~ '(happy|smile|joy|glad|sparkle|beam|cheerful|delight|bright|here|grin)' THEN
        RETURN 'happy';
    ELSIF v_norm ~ '(frustrat|groan|facepalm|exasperat|stressed|headache|fed_up)' THEN
        RETURN 'frustrated';
    ELSIF v_norm ~ '(angry|mad|rage|furious|fume|yell|shout|explode|steam|fire|wrath)' THEN
        RETURN 'angry';
    ELSIF v_norm ~ '(annoy|irritat|sigh|eyeroll|roll|unimpress|done|meh|ugh|disgust|judg|bored)' THEN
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

-- 4. Update `get_yuki_expressions()` to also refresh inferred categories and deactivate removed storage files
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
    -- Deactivate rows whose files were removed from storage
    UPDATE public.yuki_expressions ye
    SET is_active = FALSE, updated_at = NOW()
    WHERE ye.is_active = TRUE
      AND NOT EXISTS (
          SELECT 1 FROM storage.objects so
          WHERE so.bucket_id = ye.bucket_name
            AND so.name = ye.storage_path
      );

    -- Sync all current objects from `yuki_bot_emojis`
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

-- 5. Persist `preferred_language` in `update_yuki_settings`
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
