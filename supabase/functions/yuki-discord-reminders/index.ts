// ============================================================================
// YUKI DISCORD REMINDERS — Scheduled Episode Release Monitor (Service-Role/Cron)
// - Monitors ONLY `watching` and `rewatching` anime for linked users.
// - Batches AniList confirmed airing schedules across ALL users (shared cache).
// - Waits >= 24h after confirmed release before reminding.
// - Re-checks latest user_anime progress & cancels if already caught up.
// - Combines multiple missed episodes into ONE Discord DM with buttons.
// - Falls back to existing public.notifications if Discord DMs are closed/fail.
// - Uses ZERO Gemini calls for routine reminders (shared Yuki personality text).
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";
import {
  RELEASE_CONFIRM_DELAY_MS,
  SENT_UNANSWERED_COOLDOWN_MS,
  SUPPORTED_MONITOR_STATUSES,
  buildReminderActionRows,
  computeEligibleMissedEpisodes,
  fetchConfirmedReleasesBatch,
  formatYukiReminderMessage,
  getYukiDiscordBotToken,
  insertFallbackNotification,
  isWithinQuietHours,
  sendDiscordDm,
  timingSafeEqualStr,
} from "../_shared/yuki-discord-core.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: "Use POST" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const cronSecret = (Deno.env.get("YUKI_CRON_SECRET") ?? "").trim();

  const authHeader = req.headers.get("Authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  const authorizedByCron = Boolean(cronSecret && bearer && timingSafeEqualStr(bearer, cronSecret));
  const authorizedByService = Boolean(serviceKey && bearer && timingSafeEqualStr(bearer, serviceKey));
  if (!authorizedByCron && !authorizedByService) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  const botToken = getYukiDiscordBotToken();
  const admin = createClient(supabaseUrl, serviceKey);
  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const stats = {
    linked_users_checked: 0,
    unique_anime_synced: 0,
    confirmed_releases_upserted: 0,
    reminders_sent_discord: 0,
    reminders_sent_fallback: 0,
    reminders_cancelled_progressed: 0,
    skipped_quiet_hours: 0,
    skipped_cooldown_or_duplicate: 0,
    skipped_waiting_24h: 0,
  };

  try {
    // 1. Load all Discord-linked users with Discord reminders enabled
    const { data: links, error: linksErr } = await admin
      .from("yuki_discord_links")
      .select("user_id,discord_user_id,reminders_enabled,timezone,dm_available")
      .eq("reminders_enabled", true);

    if (linksErr) return json({ ok: false, error: linksErr.message }, 500);
    if (!Array.isArray(links) || !links.length) {
      return json({ ok: true, stats, note: "No linked users with reminders enabled." });
    }

    const userIds = links.map((l) => l.user_id);

    // 2. Load shared Yuki settings (quiet hours, language, reminders toggle, enabled)
    const [{ data: memRows }, { data: libRows }, { data: existingReminders }] = await Promise.all([
      admin
        .from("yuki_user_memory")
        .select("user_id,user_settings")
        .in("user_id", userIds),
      admin
        .from("user_anime")
        .select("user_id,anime_id,status,episode_progress,total_episodes,anime(anilist_id,title_english,title_romaji,status,episodes)")
        .in("user_id", userIds)
        .in("status", Array.from(SUPPORTED_MONITOR_STATUSES)),
      admin
        .from("yuki_episode_reminders")
        .select("id,user_id,anime_id,missed_episodes_to,status,cooldown_until")
        .in("user_id", userIds),
    ]);

    const settingsByUser = new Map<string, Record<string, unknown>>();
    for (const m of memRows || []) {
      settingsByUser.set(m.user_id, (m.user_settings || {}) as Record<string, unknown>);
    }

    // Filter out users who disabled Yuki or Yuki reminders in shared settings
    const eligibleLinks = links.filter((l) => {
      const s = settingsByUser.get(l.user_id) || {};
      if (s.enabled === false) return false;
      if (s.reminders_enabled === false) return false;
      return true;
    });
    stats.linked_users_checked = eligibleLinks.length;
    const eligibleUserSet = new Set(eligibleLinks.map((l) => l.user_id));

    const activeLibRows = (libRows || []).filter(
      (r) =>
        eligibleUserSet.has(r.user_id) &&
        SUPPORTED_MONITOR_STATUSES.has(String(r.status || "").toLowerCase()),
    );

    if (!activeLibRows.length) {
      return json({ ok: true, stats, note: "No active watching/rewatching anime to monitor." });
    }

    // 3. Batch-fetch confirmed past episode releases ONCE per unique anime_id
    const uniqueAnimeIds = Array.from(new Set(activeLibRows.map((r) => Number(r.anime_id)).filter((n) => n > 0)));
    const batchMedia = await fetchConfirmedReleasesBatch(uniqueAnimeIds);
    stats.unique_anime_synced = uniqueAnimeIds.length;

    const releaseRowsToUpsert: Array<{
      anime_id: number;
      episode_number: number;
      aired_at: string;
      confirmed_at: string;
      source: string;
      title_hint: string | null;
    }> = [];

    const titleByAnime = new Map<number, string>();
    for (const m of batchMedia) {
      const t = String(m.title?.english || m.title?.romaji || "").trim();
      if (t) titleByAnime.set(m.id, t.slice(0, 180));
      const nodes = m.airingSchedule?.nodes || [];
      for (const n of nodes) {
        const ep = Math.floor(Number(n?.episode || 0));
        const airingAtSec = Number(n?.airingAt || 0);
        if (ep <= 0 || !Number.isFinite(airingAtSec) || airingAtSec <= 0) continue;
        const airedMs = airingAtSec * 1000;
        // Strictly ignore future or unconfirmed times
        if (airedMs > nowMs) continue;
        releaseRowsToUpsert.push({
          anime_id: m.id,
          episode_number: ep,
          aired_at: new Date(airedMs).toISOString(),
          confirmed_at: nowIso,
          source: "anilist_airing_schedule",
          title_hint: t ? t.slice(0, 140) : null,
        });
      }
    }

    if (releaseRowsToUpsert.length) {
      // Upsert in chunks so large batches succeed cleanly
      for (let i = 0; i < releaseRowsToUpsert.length; i += 200) {
        const chunk = releaseRowsToUpsert.slice(i, i + 200);
        const { error: relErr } = await admin
          .from("yuki_anime_episode_releases")
          .upsert(chunk, { onConflict: "anime_id,episode_number" });
        if (!relErr) stats.confirmed_releases_upserted += chunk.length;
      }
    }

    // 4. Load cached confirmed releases for all monitored anime
    const { data: cachedReleases } = await admin
      .from("yuki_anime_episode_releases")
      .select("anime_id,episode_number,aired_at")
      .in("anime_id", uniqueAnimeIds);

    const releasesByAnime = new Map<number, Array<{ episode_number: number; aired_at: string }>>();
    for (const rel of cachedReleases || []) {
      const list = releasesByAnime.get(rel.anime_id) || [];
      list.push({ episode_number: rel.episode_number, aired_at: rel.aired_at });
      releasesByAnime.set(rel.anime_id, list);
    }

    const linkByUser = new Map(eligibleLinks.map((l) => [l.user_id, l]));
    const remindersByKey = new Map<string, Array<{ id: string; missed_episodes_to: number; status: string; cooldown_until: string | null }>>();
    for (const er of existingReminders || []) {
      const key = `${er.user_id}:${er.anime_id}`;
      const arr = remindersByKey.get(key) || [];
      arr.push(er);
      remindersByKey.set(key, arr);
    }

    // 5. Evaluate each (user, anime) cleanly with re-check before sending
    for (const row of activeLibRows) {
      const link = linkByUser.get(row.user_id);
      if (!link) continue;

      const userSettings = settingsByUser.get(row.user_id) || {};
      const quietStart = typeof userSettings.quiet_hours_start === "number" ? userSettings.quiet_hours_start : null;
      const quietEnd = typeof userSettings.quiet_hours_end === "number" ? userSettings.quiet_hours_end : null;
      const language = String(userSettings.preferred_language || "en");
      const intensity = String(userSettings.personality_intensity || "classic");

      if (isWithinQuietHours(now, link.timezone || "UTC", quietStart, quietEnd)) {
        stats.skipped_quiet_hours++;
        continue;
      }

      const animeReleases = releasesByAnime.get(row.anime_id) || [];
      if (!animeReleases.length) continue;

      const initialProgress = Math.max(0, Math.floor(Number(row.episode_progress) || 0));
      const key = `${row.user_id}:${row.anime_id}`;
      const priorReminders = remindersByKey.get(key) || [];

      // Cancel any open pending/sent reminders if the user has already caught up
      for (const pr of priorReminders) {
        if ((pr.status === "pending" || pr.status === "sent") && initialProgress >= pr.missed_episodes_to) {
          await admin
            .from("yuki_episode_reminders")
            .update({ status: "cancelled", updated_at: nowIso })
            .eq("id", pr.id);
          stats.reminders_cancelled_progressed++;
        }
      }

      // Compute confirmed missed episodes that have waited >= 24h
      const plan = computeEligibleMissedEpisodes(
        animeReleases,
        initialProgress,
        nowMs,
        RELEASE_CONFIRM_DELAY_MS,
      );
      if (!plan) {
        stats.skipped_waiting_24h++;
        continue;
      }

      // Skip duplicates or active cooldowns
      const hasSameEpisode = priorReminders.some(
        (pr) => pr.missed_episodes_to >= plan.toEpisode && pr.status !== "cancelled",
      );
      const hasActiveOpen = priorReminders.some(
        (pr) => pr.status === "pending" || pr.status === "sent",
      );
      const inCooldown = priorReminders.some(
        (pr) => pr.cooldown_until && Date.parse(pr.cooldown_until) > nowMs,
      );

      if (hasSameEpisode || hasActiveOpen || inCooldown) {
        stats.skipped_cooldown_or_duplicate++;
        continue;
      }

      // Re-check latest user_anime progress right before creating/sending reminder
      const { data: freshRow } = await admin
        .from("user_anime")
        .select("status,episode_progress")
        .eq("user_id", row.user_id)
        .eq("anime_id", row.anime_id)
        .maybeSingle();

      if (
        !freshRow ||
        !SUPPORTED_MONITOR_STATUSES.has(String(freshRow.status || "").toLowerCase()) ||
        Math.floor(Number(freshRow.episode_progress) || 0) >= plan.toEpisode
      ) {
        stats.reminders_cancelled_progressed++;
        continue;
      }

      const freshProgress = Math.max(0, Math.floor(Number(freshRow.episode_progress) || 0));
      const animeMeta = Array.isArray(row.anime) ? row.anime[0] : row.anime;
      const animeTitle =
        titleByAnime.get(row.anime_id) ||
        String(animeMeta?.title_english || animeMeta?.title_romaji || `Anime #${row.anime_id}`).slice(0, 180);

      // Reserve the reminder row idempotently first (prevents concurrent double-send)
      const { data: created, error: createErr } = await admin
        .from("yuki_episode_reminders")
        .insert({
          user_id: row.user_id,
          anime_id: row.anime_id,
          anime_title: animeTitle,
          baseline_progress: freshProgress,
          missed_episodes_from: Math.max(freshProgress + 1, plan.fromEpisode),
          missed_episodes_to: plan.toEpisode,
          status: "pending",
          delivery_channel: "discord_dm",
        })
        .select("id,missed_episodes_from,missed_episodes_to")
        .single();

      if (createErr || !created) {
        stats.skipped_cooldown_or_duplicate++;
        continue;
      }

      const message = formatYukiReminderMessage({
        animeTitle,
        currentProgress: freshProgress,
        fromEpisode: created.missed_episodes_from,
        toEpisode: created.missed_episodes_to,
        missedCount: Math.max(1, created.missed_episodes_to - created.missed_episodes_from + 1),
        language,
        intensity,
      });

      const dmResult = botToken
        ? await sendDiscordDm(botToken, link.discord_user_id, {
            content: message,
            components: buildReminderActionRows(created.id, created.missed_episodes_to),
          })
        : { ok: false, dmsClosed: false, error: "YUKI_DISCORD_BOT_TOKEN is missing." };

      if (dmResult.ok) {
        await Promise.all([
          admin
            .from("yuki_episode_reminders")
            .update({
              status: "sent",
              delivery_channel: "discord_dm",
              discord_channel_id: dmResult.channelId || null,
              discord_message_id: dmResult.messageId || null,
              sent_at: nowIso,
              cooldown_until: new Date(nowMs + SENT_UNANSWERED_COOLDOWN_MS).toISOString(),
              last_error: null,
              updated_at: nowIso,
            })
            .eq("id", created.id),
          admin
            .from("yuki_discord_links")
            .update({ dm_available: true, last_dm_error: null, updated_at: nowIso })
            .eq("user_id", row.user_id),
        ]);
        stats.reminders_sent_discord++;
      } else {
        // Fallback to existing Anime Universe in-app notification system
        const dedupeKey = `yuki_ep_rem:${row.anime_id}:${created.missed_episodes_to}`;
        const fallbackOk = await insertFallbackNotification(admin, {
          userId: row.user_id,
          animeId: row.anime_id,
          animeTitle,
          fromEpisode: created.missed_episodes_from,
          toEpisode: created.missed_episodes_to,
          message,
          dedupeKey,
        });

        await Promise.all([
          admin
            .from("yuki_episode_reminders")
            .update({
              status: fallbackOk ? "acknowledged" : "dm_failed",
              delivery_channel: fallbackOk ? "in_app_fallback" : "none",
              cooldown_until: new Date(nowMs + SENT_UNANSWERED_COOLDOWN_MS).toISOString(),
              last_error: String(dmResult.error || "Discord DM failed").slice(0, 240),
              updated_at: nowIso,
            })
            .eq("id", created.id),
          admin
            .from("yuki_discord_links")
            .update({
              dm_available: dmResult.dmsClosed ? false : link.dm_available,
              last_dm_error: String(dmResult.error || "Discord DM failed").slice(0, 240),
              updated_at: nowIso,
            })
            .eq("user_id", row.user_id),
        ]);
        if (fallbackOk) stats.reminders_sent_fallback++;
      }
    }

    return json({ ok: true, stats });
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : "Reminder job failed", stats },
      500,
    );
  }
});
