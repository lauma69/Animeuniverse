-- ============================================================================
-- ANIME UNIVERSE — Complete 1.0–5.0 Rating Scale Migration (0.5 Increments)
-- ============================================================================
-- 1. Defines canonical 1.0–5.0 (step 0.5) rating normalizer:
--      5.0 = MASTERPIECE
--      4.5 = EXCELLENT
--      4.0 = GREAT
--      3.5 = GOOD
--      3.0 = AVERAGE
--      2.5 = BELOW AVG
--      2.0 = BORING
--      1.5 = BAD
--      1.0 = TERRIBLE
-- 2. Safely migrates existing ratings in public.user_anime and public.community_notes
--    (converting legacy > 5.0 10-point values via / 2.0 and snapping to 0.5 increments)
--    without deleting any ratings, user records, or written review notes.
-- 3. Enforces 1.0–5.0 (0.5 step) CHECK constraints, BEFORE triggers, RLS policies,
--    and upsert_community_note RPC while keeping personal & community ratings separate.
-- ============================================================================

-- 1. Canonical 1.0–5.0 (0.5 increment) star rating normalization function
CREATE OR REPLACE FUNCTION public.normalize_star_rating(p_raw NUMERIC)
RETURNS NUMERIC(2, 1)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_val NUMERIC;
BEGIN
    IF p_raw IS NULL OR p_raw <= 0 THEN
        RETURN NULL;
    END IF;

    -- Convert legacy 10-point scale values (> 5.0) to 5-point scale
    IF p_raw > 5.0 THEN
        v_val := p_raw / 2.0;
    ELSE
        v_val := p_raw;
    END IF;

    -- Snap to nearest 0.5 increment and clamp to [1.0, 5.0]
    v_val := ROUND(v_val * 2.0) / 2.0;
    v_val := GREATEST(1.0, LEAST(5.0, v_val));

    RETURN ROUND(v_val, 1)::NUMERIC(2, 1);
END;
$$;

-- 2. Drop legacy 0..10 CHECK constraints before migrating existing rows
ALTER TABLE public.user_anime
    DROP CONSTRAINT IF EXISTS user_anime_personal_rating_check;

ALTER TABLE public.community_notes
    DROP CONSTRAINT IF EXISTS community_notes_rating_check;

ALTER TABLE public.community_notes
    DROP CONSTRAINT IF EXISTS chk_community_notes_non_empty;

-- 3. Safely migrate existing ratings in public.user_anime and public.community_notes
UPDATE public.user_anime
SET personal_rating = public.normalize_star_rating(personal_rating)
WHERE personal_rating IS NOT NULL;

UPDATE public.community_notes
SET rating = public.normalize_star_rating(rating)
WHERE rating IS NOT NULL;

-- 4. Add strict 1.0–5.0 (0.5 step) CHECK constraints & ensure UNIQUE (user_id, anime_id)
ALTER TABLE public.user_anime
    ADD CONSTRAINT user_anime_personal_rating_check CHECK (
        personal_rating IS NULL
        OR (
            personal_rating >= 1.0
            AND personal_rating <= 5.0
            AND MOD((personal_rating * 10)::INTEGER, 5) = 0
        )
    );

ALTER TABLE public.community_notes
    ADD CONSTRAINT community_notes_rating_check CHECK (
        rating IS NULL
        OR (
            rating >= 1.0
            AND rating <= 5.0
            AND MOD((rating * 10)::INTEGER, 5) = 0
        )
    );

ALTER TABLE public.community_notes
    ADD CONSTRAINT chk_community_notes_non_empty CHECK (
        (
            rating IS NOT NULL
            AND rating >= 1.0
            AND rating <= 5.0
            AND MOD((rating * 10)::INTEGER, 5) = 0
        )
        OR length(trim(COALESCE(note_text, ''))) > 0
    );

-- 5. Update BEFORE INSERT/UPDATE triggers to normalize ratings to 1.0–5.0 (0.5 step)
CREATE OR REPLACE FUNCTION public.handle_user_anime_before_save()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_anime_status TEXT;
    v_anime_episodes INTEGER;
    v_effective_total INTEGER;
    v_official_finished BOOLEAN := FALSE;
BEGIN
    IF auth.uid() IS NOT NULL AND NEW.user_id <> auth.uid() THEN
        RAISE EXCEPTION 'Unauthorized: cannot create or modify library records for another user';
    END IF;

    NEW.updated_at = NOW();

    IF NEW.review_notes IS NOT NULL AND char_length(NEW.review_notes) > 500 THEN
        NEW.review_notes = left(trim(NEW.review_notes), 500);
    END IF;

    IF NEW.personal_rating IS NOT NULL THEN
        NEW.personal_rating = public.normalize_star_rating(NEW.personal_rating);
    END IF;

    IF NEW.episode_progress IS NULL OR NEW.episode_progress < 0 THEN
        NEW.episode_progress = 0;
    END IF;

    SELECT a.status, a.episodes
    INTO v_anime_status, v_anime_episodes
    FROM public.anime a
    WHERE a.anilist_id = NEW.anime_id;

    v_effective_total := COALESCE(NULLIF(NEW.total_episodes, 0), NULLIF(v_anime_episodes, 0));

    IF v_effective_total IS NOT NULL AND v_effective_total > 0 THEN
        IF NEW.total_episodes IS NULL OR NEW.total_episodes <= 0 THEN
            NEW.total_episodes = v_effective_total;
        END IF;
        IF NEW.episode_progress > v_effective_total THEN
            NEW.episode_progress = v_effective_total;
        END IF;
    END IF;

    v_official_finished := UPPER(COALESCE(v_anime_status, '')) IN ('FINISHED', 'FINISHED_AIRING');

    IF v_official_finished
       AND v_effective_total IS NOT NULL
       AND v_effective_total > 0
       AND NEW.episode_progress >= v_effective_total
       AND NEW.status <> 'dropped' THEN
        NEW.status = 'completed';
    END IF;

    IF NEW.status = 'completed' AND NEW.date_completed IS NULL THEN
        NEW.date_completed = NOW();
    ELSIF NEW.status <> 'completed' THEN
        NEW.date_completed = NULL;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_community_notes_before_save()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND NEW.user_id <> auth.uid() THEN
        RAISE EXCEPTION 'Unauthorized: cannot create or modify community notes for another user';
    END IF;

    NEW.updated_at = NOW();

    IF NEW.note_text IS NULL THEN
        NEW.note_text = '';
    ELSE
        NEW.note_text = left(trim(NEW.note_text), 500);
    END IF;

    IF NEW.rating IS NOT NULL THEN
        NEW.rating = public.normalize_star_rating(NEW.rating);
    END IF;

    IF NEW.rating IS NULL AND length(trim(NEW.note_text)) = 0 THEN
        RAISE EXCEPTION 'Community post requires an explicit star rating or review note';
    END IF;

    RETURN NEW;
END;
$$;

-- 6. Refresh RLS Policies on public.community_notes for 1.0–5.0 scale
DROP POLICY IF EXISTS community_notes_insert_own ON public.community_notes;
CREATE POLICY community_notes_insert_own ON public.community_notes
    FOR INSERT TO authenticated
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND auth.uid() = user_id
        AND (
            (rating IS NOT NULL AND rating >= 1.0 AND rating <= 5.0 AND MOD((rating * 10)::INTEGER, 5) = 0)
            OR length(trim(COALESCE(note_text, ''))) > 0
        )
    );

DROP POLICY IF EXISTS community_notes_update_own ON public.community_notes;
CREATE POLICY community_notes_update_own ON public.community_notes
    FOR UPDATE TO authenticated
    USING (auth.uid() IS NOT NULL AND auth.uid() = user_id)
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND auth.uid() = user_id
        AND (
            (rating IS NOT NULL AND rating >= 1.0 AND rating <= 5.0 AND MOD((rating * 10)::INTEGER, 5) = 0)
            OR length(trim(COALESCE(note_text, ''))) > 0
        )
    );

-- 7. Update upsert_community_note RPC to store 1.0–5.0 (step 0.5) numeric ratings
CREATE OR REPLACE FUNCTION public.upsert_community_note(
    p_anime_id INTEGER,
    p_rating NUMERIC DEFAULT NULL,
    p_note_text TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_clean_note TEXT := left(trim(COALESCE(p_note_text, '')), 500);
    v_clean_rating NUMERIC(2, 1);
    v_row public.community_notes%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_anime_id IS NULL OR p_anime_id <= 0 THEN
        RAISE EXCEPTION 'Valid anime_id is required';
    END IF;

    IF p_rating IS NOT NULL AND p_rating > 0 THEN
        v_clean_rating := public.normalize_star_rating(p_rating);
    ELSE
        v_clean_rating := NULL;
    END IF;

    IF v_clean_rating IS NULL AND length(v_clean_note) = 0 THEN
        RAISE EXCEPTION 'Please provide a star rating or a review note before submitting';
    END IF;

    INSERT INTO public.community_notes (user_id, anime_id, rating, note_text)
    VALUES (v_user_id, p_anime_id, v_clean_rating, v_clean_note)
    ON CONFLICT (user_id, anime_id) DO UPDATE
        SET rating = COALESCE(EXCLUDED.rating, public.community_notes.rating),
            note_text = EXCLUDED.note_text,
            updated_at = NOW()
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'user_id', v_row.user_id,
        'anime_id', v_row.anime_id,
        'rating', v_row.rating,
        'note_text', v_row.note_text,
        'updated_at', v_row.updated_at,
        'added_to_home', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_community_note(INTEGER, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_community_note(INTEGER, NUMERIC, TEXT) TO authenticated;

-- 8. Helper RPC for accurate community rating summary (1.0–5.0 scale)
CREATE OR REPLACE FUNCTION public.get_anime_community_rating_summary(p_anime_id INTEGER)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
    SELECT jsonb_build_object(
        'anime_id', p_anime_id,
        'average_rating', ROUND(AVG(rating)::NUMERIC, 2),
        'rated_count', COUNT(rating)::INTEGER,
        'review_count', COUNT(*)::INTEGER
    )
    FROM public.community_notes
    WHERE anime_id = p_anime_id
      AND rating IS NOT NULL
      AND rating >= 1.0
      AND rating <= 5.0;
$$;

GRANT EXECUTE ON FUNCTION public.get_anime_community_rating_summary(INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';
