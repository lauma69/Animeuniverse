-- ============================================================================
-- ANIME UNIVERSE — Remove DM System Placeholder Notifications
-- Eliminates "New encrypted message" / "Open Anime Universe to read." rows
-- from public.notifications (which showed as @Anime Universe tagged you in
-- Feed Chat and caused dual notifications alongside live user DM alerts).
-- ============================================================================

-- 1. Delete existing DM system placeholder notification rows
DELETE FROM public.notifications
WHERE title IN ('New encrypted message', 'Encrypted message request')
   OR message = 'Open Anime Universe to read.'
   OR dedupe_key LIKE 'dm_conv_%'
   OR COALESCE(metadata->>'kind', '') IN ('dm_message', 'dm_request')
   OR COALESCE(metadata->>'subtab', '') = 'dm';

-- 2. Prevent future DM system placeholder notifications from being inserted/updated
CREATE OR REPLACE FUNCTION public.suppress_dm_system_notifications()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.title IN ('New encrypted message', 'Encrypted message request')
     OR NEW.message = 'Open Anime Universe to read.'
     OR COALESCE(NEW.dedupe_key, '') LIKE 'dm_conv_%'
     OR COALESCE(NEW.metadata->>'kind', '') IN ('dm_message', 'dm_request')
     OR COALESCE(NEW.metadata->>'subtab', '') = 'dm'
  THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_suppress_dm_system_notifications ON public.notifications;
CREATE TRIGGER trg_suppress_dm_system_notifications
  BEFORE INSERT OR UPDATE ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.suppress_dm_system_notifications();
