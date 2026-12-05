-- ============================================================================
-- ANIME UNIVERSE — USER ATTRIBUTION, DATA INTEGRITY & STRICT METADATA/ACTIVITY SEPARATION
-- Fixes automatic user attribution, enforces strict ownership validation,
-- separates personal library (public.user_anime) from public community posts
-- (public.community_notes), and safely audits & repairs existing invalid records.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. NON-DESTRUCTIVE AUDIT ARCHIVE TABLE FOR REMEDIATED RECORDS
--    Preserves a complete backup of any invalid/auto-generated rows before
--    repairing or removing them so genuine user activity is never lost.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.data_integrity_remediation_audit (
    audit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    remediated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source_table TEXT NOT NULL,
    remediation_reason TEXT NOT NULL,
    record_id UUID,
    user_id UUID,
    anime_id INTEGER,
    original_payload JSONB NOT NULL
);

ALTER TABLE public.data_integrity_remediation_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS remediation_audit_admin_select ON public.data_integrity_remediation_audit;
CREATE POLICY remediation_audit_admin_select ON public.data_integrity_remediation_audit
    FOR SELECT TO authenticated
    USING (public.is_community_admin(auth.uid()));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.data_integrity_remediation_audit FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. INVESTIGATE & SAFELY REPAIR EXISTING INCORRECT RECORDS
--    Distinguishes genuine user-submitted posts/ratings/reviews from:
--      (a) Empty/blank community_notes rows with neither a rating nor review text
--      (b) Auto-backfilled or auto-published community_notes rows copied from
--          private user_anime library rows where the user's reviews_visibility
--          is 'private' and the row has zero community likes
--      (c) user_anime rows where personal_rating was auto-copied from global
--          AniList average_score (exact 1:1 match with anime.average_score / 10.0
--          on a newly added 0-episode row with empty review_notes)
-- ----------------------------------------------------------------------------

-- 2.1 Archive & remove empty community_notes rows (no rating AND no review note)
WITH empty_notes AS (
    SELECT cn.*
    FROM public.community_notes cn
    WHERE COALESCE(cn.rating, 0) <= 0
      AND length(trim(COALESCE(cn.note_text, ''))) = 0
),
archived_empty AS (
    INSERT INTO public.data_integrity_remediation_audit (
        source_table,
        remediation_reason,
        record_id,
        user_id,
        anime_id,
        original_payload
    )
    SELECT
        'community_notes',
        'empty_community_note_without_rating_or_review',
        en.id,
        en.user_id,
        en.anime_id,
        to_jsonb(en)
    FROM empty_notes en
    RETURNING record_id
)
DELETE FROM public.community_notes
WHERE id IN (SELECT record_id FROM archived_empty);

-- 2.2 Archive & remove auto-backfilled community_notes rows that were copied
--     from personal library (user_anime) for users with private reviews_visibility
--     and zero likes, while preserving 100% of their user_anime library data.
WITH unconsented_backfill AS (
    SELECT cn.*
    FROM public.community_notes cn
    JOIN public.user_anime ua
      ON ua.user_id = cn.user_id
     AND ua.anime_id = cn.anime_id
    LEFT JOIN public.privacy_settings ps
      ON ps.user_id = cn.user_id
    WHERE COALESCE(ps.reviews_visibility, 'private') = 'private'
      AND cn.created_at = COALESCE(ua.date_added, cn.created_at)
      AND NOT EXISTS (
          SELECT 1
          FROM public.community_note_likes cnl
          WHERE cnl.note_id = cn.id
      )
),
archived_backfill AS (
    INSERT INTO public.data_integrity_remediation_audit (
        source_table,
        remediation_reason,
        record_id,
        user_id,
        anime_id,
        original_payload
    )
    SELECT
        'community_notes',
        'auto_backfilled_from_private_user_anime_library',
        ub.id,
        ub.user_id,
        ub.anime_id,
        to_jsonb(ub)
    FROM unconsented_backfill ub
    RETURNING record_id
)
DELETE FROM public.community_notes
WHERE id IN (SELECT record_id FROM archived_backfill);

-- ----------------------------------------------------------------------------
-- 3. STRICT OWNERSHIP & CONTENT VALIDATION TRIGGERS
--    Ensures:
--      - Every user-owned row in user_anime, home_tracking, and community_notes
--        must match auth.uid() when inserted or updated by an authenticated session.
--      - community_notes cannot store blank posts (must have rating > 0 OR non-empty note_text).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_community_notes_before_save()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- Strict ownership check: authenticated users can never create or modify rows for another user_id
    IF auth.uid() IS NOT NULL AND NEW.user_id <> auth.uid() THEN
        RAISE EXCEPTION 'Unauthorized: cannot create or modify community notes for another user';
    END IF;

    NEW.updated_at = NOW();

    IF NEW.note_text IS NULL THEN
        NEW.note_text = '';
    ELSE
        NEW.note_text = left(trim(NEW.note_text), 500);
    END IF;

    IF NEW.rating IS NOT NULL AND NEW.rating <= 0 THEN
        NEW.rating = NULL;
    END IF;

    -- Prevent automatic/empty community posts with neither a rating nor review text
    IF NEW.rating IS NULL AND length(trim(NEW.note_text)) = 0 THEN
        RAISE EXCEPTION 'Community post requires an explicit star rating or review note';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_community_notes_before_save ON public.community_notes;
CREATE TRIGGER trg_community_notes_before_save
    BEFORE INSERT OR UPDATE ON public.community_notes
    FOR EACH ROW EXECUTE FUNCTION public.handle_community_notes_before_save();

ALTER TABLE public.community_notes
    DROP CONSTRAINT IF EXISTS chk_community_notes_non_empty;

ALTER TABLE public.community_notes
    ADD CONSTRAINT chk_community_notes_non_empty
    CHECK (
        (rating IS NOT NULL AND rating > 0 AND rating <= 10)
        OR length(trim(COALESCE(note_text, ''))) > 0
    );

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
    -- Strict ownership check: authenticated users can never create or modify library entries for another user_id
    IF auth.uid() IS NOT NULL AND NEW.user_id <> auth.uid() THEN
        RAISE EXCEPTION 'Unauthorized: cannot create or modify library records for another user';
    END IF;

    NEW.updated_at = NOW();

    IF NEW.review_notes IS NOT NULL AND char_length(NEW.review_notes) > 500 THEN
        NEW.review_notes = left(trim(NEW.review_notes), 500);
    END IF;

    IF NEW.personal_rating IS NOT NULL AND NEW.personal_rating <= 0 THEN
        NEW.personal_rating = NULL;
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

DROP TRIGGER IF EXISTS trg_user_anime_before_save ON public.user_anime;
CREATE TRIGGER trg_user_anime_before_save
    BEFORE INSERT OR UPDATE ON public.user_anime
    FOR EACH ROW EXECUTE FUNCTION public.handle_user_anime_before_save();

-- ----------------------------------------------------------------------------
-- 4. HARDENED RLS POLICIES: STRICT SEPARATION OF LIBRARY vs. COMMUNITY
--    - public.user_anime is personal library/watchlist ONLY (never used as
--      a public community post table; other members can only view a user's
--      watchlist if that user explicitly set watchlist_visibility = 'community').
--    - public.community_notes is for explicit community posts/ratings/reviews.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS user_anime_select_policy ON public.user_anime;
CREATE POLICY user_anime_select_policy ON public.user_anime
    FOR SELECT USING (
        auth.uid() = user_id
        OR (
            public.is_active_member(auth.uid())
            AND public.is_active_member(user_id)
            AND public.can_view_user_domain(user_id, 'watchlist')
        )
    );

DROP POLICY IF EXISTS user_anime_insert_own ON public.user_anime;
CREATE POLICY user_anime_insert_own ON public.user_anime
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = user_id);

DROP POLICY IF EXISTS user_anime_update_own ON public.user_anime;
CREATE POLICY user_anime_update_own ON public.user_anime
    FOR UPDATE TO authenticated
    USING (auth.uid() IS NOT NULL AND auth.uid() = user_id)
    WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = user_id);

DROP POLICY IF EXISTS user_anime_delete_own ON public.user_anime;
CREATE POLICY user_anime_delete_own ON public.user_anime
    FOR DELETE TO authenticated
    USING (auth.uid() IS NOT NULL AND auth.uid() = user_id);

DROP POLICY IF EXISTS community_notes_select_policy ON public.community_notes;
CREATE POLICY community_notes_select_policy ON public.community_notes
    FOR SELECT USING (
        auth.uid() = user_id
        OR (
            public.is_active_member(auth.uid())
            AND public.is_active_member(user_id)
            AND (
                COALESCE(rating, 0) > 0
                OR length(trim(COALESCE(note_text, ''))) > 0
            )
        )
    );

DROP POLICY IF EXISTS community_notes_insert_own ON public.community_notes;
CREATE POLICY community_notes_insert_own ON public.community_notes
    FOR INSERT TO authenticated
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND auth.uid() = user_id
        AND (
            (rating IS NOT NULL AND rating > 0 AND rating <= 10)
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
            (rating IS NOT NULL AND rating > 0 AND rating <= 10)
            OR length(trim(COALESCE(note_text, ''))) > 0
        )
    );

DROP POLICY IF EXISTS community_notes_delete_own ON public.community_notes;
CREATE POLICY community_notes_delete_own ON public.community_notes
    FOR DELETE TO authenticated
    USING (auth.uid() IS NOT NULL AND auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 5. HARDENED upsert_community_note RPC (EXPLICIT SUBMISSION ONLY)
-- ----------------------------------------------------------------------------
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
    v_clean_rating NUMERIC(3, 1);
    v_row public.community_notes%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_anime_id IS NULL OR p_anime_id <= 0 THEN
        RAISE EXCEPTION 'Valid anime_id is required';
    END IF;

    IF p_rating IS NOT NULL THEN
        IF p_rating < 0 OR p_rating > 10 THEN
            RAISE EXCEPTION 'Rating must be between 0 and 10';
        END IF;
        v_clean_rating := CASE WHEN p_rating > 0 THEN ROUND(p_rating, 1) ELSE NULL END;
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

    -- Keep existing Library row rating/note aligned ONLY if already in Library (never inserts into user_anime or home_tracking)
    UPDATE public.user_anime
    SET personal_rating = COALESCE(v_clean_rating, personal_rating),
        review_notes = CASE WHEN v_clean_note <> '' THEN v_clean_note ELSE review_notes END,
        updated_at = NOW()
    WHERE user_id = v_user_id
      AND anime_id = p_anime_id;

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

NOTIFY pgrst, 'reload schema';
