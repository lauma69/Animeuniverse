-- Anime Universe: Verified Franchise Relationships & Completion Episode Synchronization
-- Safe, idempotent, non-destructive forward migration.
-- Preserves ALL existing user data: never deletes rows, resets episodes, or overwrites ratings/notes/dates.

-- 1. Verified parent/franchise relationship columns on shared catalog table
ALTER TABLE public.anime
  ADD COLUMN IF NOT EXISTS parent_anime_id INTEGER,
  ADD COLUMN IF NOT EXISTS franchise_id INTEGER;

CREATE INDEX IF NOT EXISTS idx_anime_franchise_id
  ON public.anime (franchise_id)
  WHERE franchise_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_anime_parent_anime_id
  ON public.anime (parent_anime_id)
  WHERE parent_anime_id IS NOT NULL;

-- Non-destructive backfill: entries without a verified parent remain independent (franchise_id = anilist_id).
-- Verified AniList parent/franchise links are populated during catalog sync without merging or deleting rows.
UPDATE public.anime
SET franchise_id = anilist_id
WHERE franchise_id IS NULL
  AND anilist_id IS NOT NULL;

-- 2. Previous episode progress column for safe completion undo
ALTER TABLE public.user_anime
  ADD COLUMN IF NOT EXISTS previous_episode_progress INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_user_anime_prev_ep_nonneg'
  ) THEN
    ALTER TABLE public.user_anime
      ADD CONSTRAINT chk_user_anime_prev_ep_nonneg
      CHECK (previous_episode_progress IS NULL OR previous_episode_progress >= 0);
  END IF;
END $$;

-- 3. Trigger function to keep completion status and episode progress synchronized on writes
CREATE OR REPLACE FUNCTION public.sync_user_anime_completion_progress()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_known_total INTEGER;
BEGIN
  -- Prefer user_anime.total_episodes if positive, otherwise fall back to catalog anime.episodes if positive.
  -- Never invent totals for ongoing/unknown-count anime.
  v_known_total := NULLIF(GREATEST(COALESCE(NEW.total_episodes, 0), 0), 0);
  IF v_known_total IS NULL THEN
    SELECT NULLIF(GREATEST(COALESCE(a.episodes, 0), 0), 0)
      INTO v_known_total
      FROM public.anime a
     WHERE a.anilist_id = NEW.anime_id;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Transitioning into completed: preserve prior progress and auto-fill known total
    IF NEW.status = 'completed' AND COALESCE(OLD.status, '') <> 'completed' THEN
      IF v_known_total IS NOT NULL THEN
        IF COALESCE(OLD.episode_progress, 0) < v_known_total THEN
          NEW.previous_episode_progress := COALESCE(OLD.episode_progress, NEW.previous_episode_progress);
        END IF;
        NEW.episode_progress := v_known_total;
        IF NEW.total_episodes IS NULL OR NEW.total_episodes <= 0 THEN
          NEW.total_episodes := v_known_total;
        END IF;
      END IF;
      IF NEW.date_completed IS NULL THEN
        NEW.date_completed := NOW();
      END IF;
    -- Already completed with stale progress lower than known total (and caller didn't explicitly lower it)
    ELSIF NEW.status = 'completed'
      AND OLD.status = 'completed'
      AND v_known_total IS NOT NULL
      AND COALESCE(NEW.episode_progress, 0) < v_known_total
      AND NEW.episode_progress = OLD.episode_progress THEN
      NEW.previous_episode_progress := COALESCE(OLD.episode_progress, NEW.previous_episode_progress);
      NEW.episode_progress := v_known_total;
    -- Leaving completed back to active status without an explicit new episode count: restore stored progress
    ELSIF OLD.status = 'completed'
      AND NEW.status NOT IN ('completed', 'dropped') THEN
      IF NEW.episode_progress = OLD.episode_progress
        AND OLD.previous_episode_progress IS NOT NULL
        AND (v_known_total IS NULL OR OLD.previous_episode_progress < v_known_total) THEN
        NEW.episode_progress := OLD.previous_episode_progress;
      END IF;
      NEW.previous_episode_progress := NULL;
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status = 'completed' THEN
      IF v_known_total IS NOT NULL THEN
        IF COALESCE(NEW.episode_progress, 0) > 0 AND COALESCE(NEW.episode_progress, 0) < v_known_total AND NEW.previous_episode_progress IS NULL THEN
          NEW.previous_episode_progress := NEW.episode_progress;
        END IF;
        NEW.episode_progress := v_known_total;
        IF NEW.total_episodes IS NULL OR NEW.total_episodes <= 0 THEN
          NEW.total_episodes := v_known_total;
        END IF;
      END IF;
      IF NEW.date_completed IS NULL THEN
        NEW.date_completed := NOW();
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_user_anime_completion_progress ON public.user_anime;
CREATE TRIGGER trg_sync_user_anime_completion_progress
  BEFORE INSERT OR UPDATE ON public.user_anime
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_user_anime_completion_progress();

-- 4. One-time safe repair of existing completed entries that have a known total_episodes
-- Preserves original episode_progress in previous_episode_progress so nothing is lost.
UPDATE public.user_anime ua
SET previous_episode_progress = COALESCE(ua.previous_episode_progress, ua.episode_progress),
    episode_progress = COALESCE(NULLIF(ua.total_episodes, 0), a.episodes),
    total_episodes = COALESCE(NULLIF(ua.total_episodes, 0), a.episodes)
FROM public.anime a
WHERE a.anilist_id = ua.anime_id
  AND ua.status = 'completed'
  AND COALESCE(NULLIF(ua.total_episodes, 0), a.episodes, 0) > 0
  AND COALESCE(ua.episode_progress, 0) < COALESCE(NULLIF(ua.total_episodes, 0), a.episodes);

-- 5. Centralized franchise-aware stats RPC (strictly scoped to auth.uid())
CREATE OR REPLACE FUNCTION public.get_user_library_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_result JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  WITH base AS (
    SELECT
      ua.anime_id,
      ua.status,
      GREATEST(COALESCE(ua.episode_progress, 0), 0) AS ep,
      ua.is_favorite,
      ua.personal_rating,
      UPPER(COALESCE(a.format, 'TV')) AS fmt,
      COALESCE(
        NULLIF(a.parent_anime_id, 0),
        NULLIF(a.franchise_id, 0),
        ua.anime_id
      ) AS franchise_key
    FROM public.user_anime ua
    LEFT JOIN public.anime a ON a.anilist_id = ua.anime_id
    WHERE ua.user_id = v_uid
  ),
  franchise_rollup AS (
    SELECT
      franchise_key,
      BOOL_OR(status = 'completed') AS has_completed,
      BOOL_OR(status IN ('watching', 'on_hold')) AS has_active
    FROM base
    GROUP BY franchise_key
  )
  SELECT jsonb_build_object(
    'unique_franchises', (SELECT COUNT(*) FROM franchise_rollup),
    'total_entries', (SELECT COUNT(*) FROM base),
    'total_seasons', (SELECT COUNT(*) FROM base WHERE fmt NOT IN ('MOVIE', 'OVA', 'ONA', 'SPECIAL', 'MUSIC')),
    'total_movies', (SELECT COUNT(*) FROM base WHERE fmt = 'MOVIE'),
    'total_ovas_onas_specials', (SELECT COUNT(*) FROM base WHERE fmt IN ('OVA', 'ONA', 'SPECIAL')),
    'total_episodes_watched', (SELECT COALESCE(SUM(ep), 0) FROM base),
    'completed_franchises', (SELECT COUNT(*) FROM franchise_rollup WHERE has_completed AND NOT has_active),
    'completed_entries', (SELECT COUNT(*) FROM base WHERE status = 'completed'),
    'watching_entries', (SELECT COUNT(*) FROM base WHERE status = 'watching'),
    'planned_entries', (SELECT COUNT(*) FROM base WHERE status = 'plan_to_watch'),
    'on_hold_entries', (SELECT COUNT(*) FROM base WHERE status = 'on_hold'),
    'dropped_entries', (SELECT COUNT(*) FROM base WHERE status = 'dropped'),
    'favorite_entries', (SELECT COUNT(*) FROM base WHERE COALESCE(is_favorite, FALSE) = TRUE),
    'mean_rating', (SELECT ROUND(AVG(personal_rating)::NUMERIC, 2) FROM base WHERE personal_rating IS NOT NULL AND personal_rating > 0)
  ) INTO v_result;

  RETURN COALESCE(v_result, '{}'::JSONB);
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_library_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_library_stats() TO authenticated;
