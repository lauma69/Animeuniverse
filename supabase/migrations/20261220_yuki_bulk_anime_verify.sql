-- ============================================================================
-- ANIME UNIVERSE — Migration: 20261220_yuki_bulk_anime_verify.sql
-- Supports Yuki's high-volume bulk anime import & strict DB verification:
--   1. Guarantees UNIQUE (user_id, anime_id) constraint on public.user_anime
--   2. Adds case-insensitive catalog lookup indexes on public.anime for fast
--      batched title matching (cuts AniList API traffic drastically)
--   3. Re-verifies RLS policies on public.user_anime (owner CRUD only)
-- Safe, idempotent, non-destructive forward migration.
-- ============================================================================

-- 1. Guarantee unique constraint preventing duplicate (user_id, anime_id) entries
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'unique_user_anime'
          AND conrelid = 'public.user_anime'::regclass
    ) AND NOT EXISTS (
        SELECT 1
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'user_anime'
          AND indexdef ILIKE '%UNIQUE%'
          AND indexdef ILIKE '%(user_id, anime_id)%'
    ) THEN
        ALTER TABLE public.user_anime
            ADD CONSTRAINT unique_user_anime UNIQUE (user_id, anime_id);
    END IF;
END;
$$;

-- 2. Performance indexes for batched case-insensitive catalog cache lookups
CREATE INDEX IF NOT EXISTS idx_anime_title_english_lower
    ON public.anime (lower(title_english))
    WHERE title_english IS NOT NULL AND title_english <> '';

CREATE INDEX IF NOT EXISTS idx_anime_title_romaji_lower
    ON public.anime (lower(title_romaji))
    WHERE title_romaji IS NOT NULL AND title_romaji <> '';

CREATE INDEX IF NOT EXISTS idx_user_anime_user_date_added
    ON public.user_anime (user_id, date_added DESC);

-- 3. Re-confirm owner RLS policies on public.user_anime (authenticated user can CRUD own rows)
ALTER TABLE public.user_anime ENABLE ROW LEVEL SECURITY;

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
