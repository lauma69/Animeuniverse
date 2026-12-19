-- ============================================================================
-- ANIME UNIVERSE — Migration: 20261219_yuki_discord_integration.sql
-- Integrates Discord DM verification & anime episode release reminders into
-- the EXISTING Yuki AI system (one shared Yuki, no admin panel).
--
-- Reuses existing tables without duplicating or altering them:
--   - public.yuki_user_memory (settings, quiet hours, language, personality)
--   - public.yuki_rate_limits + check_yuki_rate_limit() (rate limiting)
--   - public.user_anime & public.anime & public.home_tracking (library progress)
--   - public.notifications & public.user_notification_settings (fallback alerts)
--
-- Does NOT touch public.discord_server_configs or the independent server bot.
-- Safe, idempotent, non-destructive forward migration.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. TABLE: public.yuki_discord_links
-- Verified 1:1 mapping between Anime Universe user_id and stable Discord User ID.
-- Users can SELECT or DELETE (unlink) only their own row.
-- INSERT/UPDATE is strictly restricted to service_role (Edge Functions after
-- cryptographic OTP verification) so clients can never spoof a Discord ID.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yuki_discord_links (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    discord_user_id TEXT NOT NULL UNIQUE CHECK (discord_user_id ~ '^[0-9]{15,22}$'),
    discord_username TEXT NOT NULL DEFAULT '' CHECK (char_length(discord_username) <= 64),
    discord_display_name TEXT NOT NULL DEFAULT '' CHECK (char_length(discord_display_name) <= 64),
    discord_avatar_url TEXT,
    reminders_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    timezone TEXT NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) <= 64),
    dm_available BOOLEAN NOT NULL DEFAULT TRUE,
    last_dm_error TEXT,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_yuki_discord_links_reminders
    ON public.yuki_discord_links (reminders_enabled)
    WHERE reminders_enabled = TRUE;

ALTER TABLE public.yuki_discord_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.yuki_discord_links FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS yuki_discord_links_select_own ON public.yuki_discord_links;
CREATE POLICY yuki_discord_links_select_own
    ON public.yuki_discord_links
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS yuki_discord_links_delete_own ON public.yuki_discord_links;
CREATE POLICY yuki_discord_links_delete_own
    ON public.yuki_discord_links
    FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- Block direct client INSERT/UPDATE completely (handled by service_role Edge Functions)
REVOKE INSERT, UPDATE ON public.yuki_discord_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.yuki_discord_links TO authenticated;
GRANT ALL ON public.yuki_discord_links TO service_role;

-- ----------------------------------------------------------------------------
-- 2. TABLE: public.yuki_discord_verification_codes
-- Single-use 5-minute hashed verification codes sent via Discord DM.
-- Service-role ONLY — never readable or writable by anon/authenticated clients.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yuki_discord_verification_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    discord_user_id TEXT NOT NULL CHECK (discord_user_id ~ '^[0-9]{15,22}$'),
    discord_username TEXT NOT NULL DEFAULT '' CHECK (char_length(discord_username) <= 64),
    discord_display_name TEXT NOT NULL DEFAULT '' CHECK (char_length(discord_display_name) <= 64),
    discord_avatar_url TEXT,
    code_hash TEXT NOT NULL CHECK (char_length(code_hash) = 64),
    salt TEXT NOT NULL CHECK (char_length(salt) >= 16),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 20),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_yuki_discord_verif_user_active
    ON public.yuki_discord_verification_codes (user_id, created_at DESC)
    WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_yuki_discord_verif_expires
    ON public.yuki_discord_verification_codes (expires_at);

ALTER TABLE public.yuki_discord_verification_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.yuki_discord_verification_codes FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.yuki_discord_verification_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.yuki_discord_verification_codes TO service_role;

-- ----------------------------------------------------------------------------
-- 3. TABLE: public.yuki_anime_episode_releases
-- Shared cache of CONFIRMED past episode release timestamps across ALL users.
-- Avoids per-user polling of external anime schedule APIs.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yuki_anime_episode_releases (
    anime_id INTEGER NOT NULL,
    episode_number INTEGER NOT NULL CHECK (episode_number >= 1),
    aired_at TIMESTAMPTZ NOT NULL,
    confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source TEXT NOT NULL DEFAULT 'anilist_airing_schedule' CHECK (char_length(source) <= 64),
    title_hint TEXT,
    PRIMARY KEY (anime_id, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_yuki_ep_releases_aired_at
    ON public.yuki_anime_episode_releases (aired_at DESC);

ALTER TABLE public.yuki_anime_episode_releases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS yuki_ep_releases_read_auth ON public.yuki_anime_episode_releases;
CREATE POLICY yuki_ep_releases_read_auth
    ON public.yuki_anime_episode_releases
    FOR SELECT
    TO authenticated
    USING (TRUE);

REVOKE INSERT, UPDATE, DELETE ON public.yuki_anime_episode_releases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.yuki_anime_episode_releases TO authenticated;
GRANT ALL ON public.yuki_anime_episode_releases TO service_role;

-- ----------------------------------------------------------------------------
-- 4. TABLE: public.yuki_episode_reminders
-- Tracks per-user episode release reminders, button acknowledgements,
-- combined missed episode ranges, cooldowns, and fallback delivery status.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yuki_episode_reminders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    anime_id INTEGER NOT NULL,
    anime_title TEXT NOT NULL DEFAULT '' CHECK (char_length(anime_title) <= 200),
    baseline_progress INTEGER NOT NULL DEFAULT 0 CHECK (baseline_progress >= 0),
    missed_episodes_from INTEGER NOT NULL CHECK (missed_episodes_from >= 1),
    missed_episodes_to INTEGER NOT NULL CHECK (missed_episodes_to >= missed_episodes_from),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sent', 'acknowledged', 'completed', 'cancelled', 'dm_failed')),
    delivery_channel TEXT NOT NULL DEFAULT 'discord_dm'
        CHECK (delivery_channel IN ('discord_dm', 'in_app_fallback', 'none')),
    discord_channel_id TEXT,
    discord_message_id TEXT,
    sent_at TIMESTAMPTZ,
    acknowledged_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    cooldown_until TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_yuki_reminder_user_anime_ep_to UNIQUE (user_id, anime_id, missed_episodes_to)
);

-- At most one active/open reminder per (user_id, anime_id) at any moment
CREATE UNIQUE INDEX IF NOT EXISTS idx_yuki_reminder_one_active
    ON public.yuki_episode_reminders (user_id, anime_id)
    WHERE status IN ('pending', 'sent');

CREATE INDEX IF NOT EXISTS idx_yuki_reminder_user_cooldown
    ON public.yuki_episode_reminders (user_id, anime_id, cooldown_until DESC);

ALTER TABLE public.yuki_episode_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.yuki_episode_reminders FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS yuki_episode_reminders_select_own ON public.yuki_episode_reminders;
CREATE POLICY yuki_episode_reminders_select_own
    ON public.yuki_episode_reminders
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.yuki_episode_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.yuki_episode_reminders TO authenticated;
GRANT ALL ON public.yuki_episode_reminders TO service_role;

-- ----------------------------------------------------------------------------
-- 5. Keep updated_at fresh automatically if trigger helper already exists
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._yuki_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_yuki_discord_links_updated_at ON public.yuki_discord_links;
CREATE TRIGGER trg_yuki_discord_links_updated_at
    BEFORE UPDATE ON public.yuki_discord_links
    FOR EACH ROW
    EXECUTE FUNCTION public._yuki_touch_updated_at();

DROP TRIGGER IF EXISTS trg_yuki_episode_reminders_updated_at ON public.yuki_episode_reminders;
CREATE TRIGGER trg_yuki_episode_reminders_updated_at
    BEFORE UPDATE ON public.yuki_episode_reminders
    FOR EACH ROW
    EXECUTE FUNCTION public._yuki_touch_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Opportunistic cleanup helper for expired verification codes (service_role)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_expired_yuki_discord_codes()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_deleted INTEGER := 0;
BEGIN
    DELETE FROM public.yuki_discord_verification_codes
    WHERE expires_at < (NOW() - INTERVAL '1 hour')
       OR (used_at IS NOT NULL AND used_at < (NOW() - INTERVAL '1 day'));
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_yuki_discord_codes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_yuki_discord_codes() TO service_role;
