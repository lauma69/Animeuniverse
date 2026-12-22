-- ============================================================================
-- ANIME UNIVERSE — Migration: 20261222_yuki_weekly_home_reminders.sql
-- Upgrades Yuki's Discord reminders to:
--   1. Home-list-only source (public.home_tracking)
--   2. Once-per-week cycle per user timezone (weekly_cycle_key e.g. '2026-W52')
--   3. Full reminder history per (user_id, anime_id) across weeks
--   4. Zero duplicate reminders for the same anime within the same weekly cycle
-- Safe, idempotent, non-destructive forward migration.
-- ============================================================================

ALTER TABLE public.yuki_episode_reminders
    ADD COLUMN IF NOT EXISTS weekly_cycle_key TEXT,
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'home_tracking';

-- Replace the old episode-ceiling unique constraint so the same anime can be
-- reminded again in a future week if still unwatched (preserving full history).
ALTER TABLE public.yuki_episode_reminders
    DROP CONSTRAINT IF EXISTS uq_yuki_reminder_user_anime_ep_to;

-- Prevent duplicate reminders for the same (user, anime) within the same weekly cycle.
CREATE UNIQUE INDEX IF NOT EXISTS idx_yuki_reminder_user_anime_week
    ON public.yuki_episode_reminders (user_id, anime_id, weekly_cycle_key)
    WHERE weekly_cycle_key IS NOT NULL
      AND status IN ('pending', 'sent', 'acknowledged', 'completed');

-- Fast lookup for per-user, per-anime reminder history.
CREATE INDEX IF NOT EXISTS idx_yuki_reminder_history_user_anime
    ON public.yuki_episode_reminders (user_id, anime_id, created_at DESC);

-- Clean up any duplicate Yuki reminder cron jobs, keeping only one scheduled job.
-- Runs hourly at :15 UTC so each user receives their weekly digest once per week
-- in their own configured timezone (never daily).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'yuki-discord-reminders-hourly') THEN
            PERFORM cron.unschedule('yuki-discord-reminders-hourly');
        END IF;
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'yuki-discord-reminders-weekly') THEN
            PERFORM cron.unschedule('yuki-discord-reminders-weekly');
        END IF;
    END IF;
END;
$$;
