-- ============================================================================
-- ANIME UNIVERSE — Migration: 20261222_yuki_finished_reminder_settings.sql
-- Extends public.update_yuki_settings(p_settings JSONB) allowlist so clients
-- can persist finished-anime weekly Discord reminder settings cleanly:
--   - finished_reminder_enabled (boolean, default true)
--   - finished_reminder_day     (0=Sunday .. 6=Saturday, default 0)
--   - finished_reminder_hour    (0..23, default 0)
--   - finished_reminder_minute  (0..59, default 1)
-- Forward-only, idempotent. Preserves all existing keys.
-- ============================================================================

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
            'quiet_hours_start', CASE WHEN jsonb_typeof(p_settings->'quiet_hours_start') = 'number' AND (p_settings->>'quiet_hours_start')::numeric BETWEEN 0 AND 23 THEN to_jsonb((p_settings->>'quiet_hours_start')::int) ELSE NULL END,
            'quiet_hours_end', CASE WHEN jsonb_typeof(p_settings->'quiet_hours_end') = 'number' AND (p_settings->>'quiet_hours_end')::numeric BETWEEN 0 AND 23 THEN to_jsonb((p_settings->>'quiet_hours_end')::int) ELSE NULL END,
            'personality_intensity', CASE WHEN p_settings->>'personality_intensity' IN ('mild', 'classic', 'spicy') THEN p_settings->'personality_intensity' ELSE NULL END,
            'preferred_language', CASE WHEN jsonb_typeof(p_settings->'preferred_language') = 'string' THEN to_jsonb(left(trim(p_settings->>'preferred_language'), 40)) ELSE NULL END,
            'finished_reminder_enabled', CASE WHEN jsonb_typeof(p_settings->'finished_reminder_enabled') = 'boolean' THEN p_settings->'finished_reminder_enabled' ELSE NULL END,
            'finished_reminder_day', CASE WHEN jsonb_typeof(p_settings->'finished_reminder_day') = 'number' AND (p_settings->>'finished_reminder_day')::numeric BETWEEN 0 AND 6 THEN to_jsonb((p_settings->>'finished_reminder_day')::int) ELSE NULL END,
            'finished_reminder_hour', CASE WHEN jsonb_typeof(p_settings->'finished_reminder_hour') = 'number' AND (p_settings->>'finished_reminder_hour')::numeric BETWEEN 0 AND 23 THEN to_jsonb((p_settings->>'finished_reminder_hour')::int) ELSE NULL END,
            'finished_reminder_minute', CASE WHEN jsonb_typeof(p_settings->'finished_reminder_minute') = 'number' AND (p_settings->>'finished_reminder_minute')::numeric BETWEEN 0 AND 59 THEN to_jsonb((p_settings->>'finished_reminder_minute')::int) ELSE NULL END
        )),
        updated_at = NOW()
    WHERE user_id = v_uid
    RETURNING user_settings INTO v_merged;

    RETURN v_merged;
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_yuki_settings(JSONB) TO authenticated;
