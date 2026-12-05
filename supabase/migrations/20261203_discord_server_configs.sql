-- ============================================================================
-- ANIME UNIVERSE — Discord Per-Server Recommendation Configuration Migration
-- ============================================================================
-- Minimal private table storing per-Discord-server recommendation channel &
-- notification role configured exclusively by the Discord server owner via
-- the /setup Discord slash command.
--
-- Security:
--   - Row Level Security (RLS) is enabled with NO anon/authenticated policies.
--   - Only service_role (Supabase Edge Functions `discord-interactions` and
--     `discord-recommend`) can read or write rows.
--   - No recommendation history, analytics, or permanent image storage is created.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.discord_server_configs (
    guild_id TEXT PRIMARY KEY CHECK (guild_id ~ '^[0-9]{15,22}$'),
    owner_discord_user_id TEXT NOT NULL CHECK (owner_discord_user_id ~ '^[0-9]{15,22}$'),
    channel_id TEXT CHECK (channel_id IS NULL OR channel_id ~ '^[0-9]{15,22}$'),
    role_id TEXT CHECK (role_id IS NULL OR role_id ~ '^[0-9]{15,22}$'),
    draft_channel_id TEXT CHECK (draft_channel_id IS NULL OR draft_channel_id ~ '^[0-9]{15,22}$'),
    draft_role_id TEXT CHECK (draft_role_id IS NULL OR draft_role_id ~ '^[0-9]{15,22}$'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

ALTER TABLE public.discord_server_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discord_server_configs FORCE ROW LEVEL SECURITY;

-- Revoke all direct client access; strictly accessed by server-side Edge Functions using service_role
REVOKE ALL ON TABLE public.discord_server_configs FROM PUBLIC;
REVOKE ALL ON TABLE public.discord_server_configs FROM anon;
REVOKE ALL ON TABLE public.discord_server_configs FROM authenticated;
GRANT ALL ON TABLE public.discord_server_configs TO service_role;

COMMENT ON TABLE public.discord_server_configs IS
    'Private per-server Discord configuration for /setup (recommendation channel & notification role). Accessible only to service_role Edge Functions.';
