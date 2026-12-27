-- ============================================================================
-- ANIME UNIVERSE — Migration: 20261227_rating_reaction_bucket_rpc.sql
-- Rating Reaction Video Catalog (Backed by Supabase Storage `rating_reaction`)
--   1. Ensures public read access on `rating_reaction` / `rating-reaction`
--   2. Exposes lightweight SECURITY DEFINER RPC `public.get_rating_reactions()`
--      so Web & Android discover all uploaded mood/tier clips (including subfolders)
--      in one cacheable metadata call without probing storage filenames.
-- Safe, idempotent, non-destructive forward migration.
-- ============================================================================

DO $$
BEGIN
    UPDATE storage.buckets
    SET public = TRUE
    WHERE id IN ('rating_reaction', 'rating-reaction');
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping storage.buckets public update (manage public toggle in Supabase Storage UI if needed).';
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage'
          AND tablename = 'objects'
          AND policyname = 'rating_reaction_public_read'
    ) THEN
        CREATE POLICY rating_reaction_public_read
            ON storage.objects
            FOR SELECT
            USING (bucket_id IN ('rating_reaction', 'rating-reaction'));
    END IF;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping storage.objects policy creation (managed by Supabase Storage public bucket policy).';
END $$;

CREATE OR REPLACE FUNCTION public.get_rating_reactions()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
    v_obj RECORD;
    v_ext TEXT;
    v_mime TEXT;
    v_file TEXT;
    v_slug TEXT;
    v_items JSONB := '[]'::jsonb;
BEGIN
    FOR v_obj IN
        SELECT bucket_id, name, updated_at
        FROM storage.objects
        WHERE bucket_id IN ('rating_reaction', 'rating-reaction')
          AND name IS NOT NULL
          AND name <> ''
          AND right(name, 1) <> '/'
          AND name NOT LIKE '.%'
          AND name NOT LIKE '%/.%'
        ORDER BY name ASC
    LOOP
        v_ext := lower(COALESCE(substring(v_obj.name FROM '\.([^.]+)$'), ''));
        IF v_ext NOT IN ('mp4', 'webm', 'mov', 'm4v', 'gif', 'webp') THEN
            CONTINUE;
        END IF;

        v_mime := CASE v_ext
            WHEN 'mp4' THEN 'video/mp4'
            WHEN 'webm' THEN 'video/webm'
            WHEN 'mov' THEN 'video/quicktime'
            WHEN 'm4v' THEN 'video/x-m4v'
            WHEN 'gif' THEN 'image/gif'
            ELSE 'image/webp'
        END;

        v_file := regexp_replace(v_obj.name, '^.*/', '');
        v_slug := lower(regexp_replace(regexp_replace(v_file, '\.[^.]+$', ''), '[^a-zA-Z0-9]+', '_', 'g'));
        v_slug := trim(BOTH '_' FROM v_slug);
        IF v_slug IS NULL OR v_slug = '' THEN
            v_slug := 'reaction_' || substr(md5(COALESCE(v_obj.name, '')), 1, 8);
        END IF;

        v_items := v_items || jsonb_build_array(
            jsonb_build_object(
                'id', v_slug,
                'bucket_name', v_obj.bucket_id,
                'storage_path', v_obj.name,
                'file_name', v_file,
                'mime_type', v_mime,
                'updated_at', COALESCE(v_obj.updated_at, NOW())
            )
        );
    END LOOP;

    RETURN jsonb_build_object(
        'reactions', COALESCE(v_items, '[]'::jsonb),
        'count', jsonb_array_length(COALESCE(v_items, '[]'::jsonb))
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_rating_reactions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_rating_reactions() TO anon, authenticated;
