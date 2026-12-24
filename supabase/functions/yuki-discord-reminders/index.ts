// ============================================================================
// YUKI DISCORD REMINDERS — Weekly Home-List Episode Monitor (Service-Role/Cron)
// Rules:
//   1. Source is ONLY public.home_tracking (NEVER the full user_anime Library).
//   2. Runs ONCE every week per user in each user's configured timezone.
//   3. Compares confirmed released episodes against watched progress.
//   4. Skips Planned/Completed/On-Hold/Dropped entries and caught-up anime.
//   5. Cancels reminders for any anime removed from Home.
//   6. Prevents duplicate reminders for the same anime within the same week.
//   7. Preserves full reminder history per user & anime in yuki_episode_reminders.
//   8. Sends the approved compact poster card with "Update progress ↗" link
//      opening the exact anime's detail page (?anime=<animeId>).
//   9. Falls back to public.notifications if Discord DMs are closed/fail.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";
import {
  DAILY_REMINDER_DEFAULT_HOUR,
  DAILY_REMINDER_DEFAULT_MINUTE,
  DEFAULT_ANIME_UNIVERSE_SITE,
  EXCLUDED_HOME_LIBRARY_STATUSES,
  FINISHED_REMINDER_DEFAULT_DAY,
  FINISHED_REMINDER_DEFAULT_HOUR,
  FINISHED_REMINDER_DEFAULT_MINUTE,
  REMINDER_DEFAULT_TIMEZONE,
  SENT_UNANSWERED_COOLDOWN_MS,
  buildAnimeUniverseDetailUrl,
  computeEligibleDayAfterReleases,
  computeEligibleFinishedEpisodes,
  fetchConfirmedReleasesBatch,
  formatYukiReminderMessage,
  getYukiDiscordBotToken,
  insertFallbackNotification,
  isDailyReminderWindowDue,
  isFinishedAnimeStatus,
  isFinishedReminderWindowDue,
  sendDiscordReminderCardDm,
  timingSafeEqualStr,
} from "../_shared/yuki-discord-core.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

type AnimeMeta = {
  anilist_id?: number;
  title_english?: string | null;
  title_romaji?: string | null;
  cover_image?: string | null;
  status?: string | null;
  episodes?: number | null;
};

type HomeRow = {
  user_id: string;
  anime_id: number;
  anime?: AnimeMeta | AnimeMeta[] | null;
};

type UserAnimeRow = {
  user_id: string;
  anime_id: number;
  status: string | null;
  episode_progress: number | null;
  total_episodes: number | null;
};

type ReminderHistoryRow = {
  id: string;
  user_id: string;
  anime_id: number;
  missed_episodes_to: number;
  status: string;
  weekly_cycle_key: string | null;
};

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

  let body: { force?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const forceWeeklyWindow = body?.force === true;

  const botToken = getYukiDiscordBotToken();
  const websiteBaseUrl = (Deno.env.get("ANIME_UNIVERSE_WEBSITE_URL") || DEFAULT_ANIME_UNIVERSE_SITE).trim();
  const admin = createClient(supabaseUrl, serviceKey);
  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const stats = {
    linked_users_checked: 0,
    users_due_this_hour: 0,
    home_anime_checked: 0,
    unique_anime_synced: 0,
    confirmed_releases_upserted: 0,
    reminders_sent_discord: 0,
    reminders_sent_fallback: 0,
    reminders_cancelled_removed_from_home: 0,
    reminders_cancelled_progressed_or_status: 0,
    skipped_not_weekly_slot: 0,
    skipped_quiet_hours: 0,
    skipped_planned_or_inactive: 0,
    skipped_duplicate_week: 0,
    skipped_no_unwatched_released: 0,
  };

  try {
    // 1. Load all Discord-linked users (airing & finished toggles are evaluated separately below)
    const { data: links, error: linksErr } = await admin
      .from("yuki_discord_links")
      .select("user_id,discord_user_id,reminders_enabled,timezone,dm_available");

    if (linksErr) return json({ ok: false, error: linksErr.message }, 500);
    if (!Array.isArray(links) || !links.length) {
      return json({ ok: true, stats, note: "No Discord-linked users found." });
    }

    const userIds = links.map((l) => l.user_id);

    // 2. Load settings, HOME list (sole source!), library progress, and reminder history
    const [{ data: memRows }, { data: homeRows, error: homeErr }, { data: libRows }, { data: existingReminders }] =
      await Promise.all([
        admin
          .from("yuki_user_memory")
          .select("user_id,user_settings")
          .in("user_id", userIds),
        admin
          .from("home_tracking")
          .select("user_id,anime_id,anime(anilist_id,title_english,title_romaji,cover_image,status,episodes)")
          .in("user_id", userIds),
        admin
          .from("user_anime")
          .select("user_id,anime_id,status,episode_progress,total_episodes")
          .in("user_id", userIds),
        admin
          .from("yuki_episode_reminders")
          .select("id,user_id,anime_id,missed_episodes_to,status,weekly_cycle_key")
          .in("user_id", userIds),
      ]);

    if (homeErr) return json({ ok: false, error: homeErr.message }, 500);

    const settingsByUser = new Map<string, Record<string, unknown>>();
    for (const m of memRows || []) {
      settingsByUser.set(m.user_id, (m.user_settings || {}) as Record<string, unknown>);
    }

    // Build Home membership set & cancel open reminders for anime removed from Home
    const homeRowList = (homeRows || []) as HomeRow[];
    const homeKeys = new Set<string>(homeRowList.map((h) => `${h.user_id}:${Number(h.anime_id)}`));
    const remindersByKey = new Map<string, ReminderHistoryRow[]>();
    for (const er of (existingReminders || []) as ReminderHistoryRow[]) {
      const key = `${er.user_id}:${Number(er.anime_id)}`;
      const arr = remindersByKey.get(key) || [];
      arr.push(er);
      remindersByKey.set(key, arr);

      if ((er.status === "pending" || er.status === "sent") && !homeKeys.has(key)) {
        await admin
          .from("yuki_episode_reminders")
          .update({ status: "cancelled", updated_at: nowIso })
          .eq("id", er.id);
        er.status = "cancelled";
        stats.reminders_cancelled_removed_from_home++;
      }
    }

    // 3. Determine which linked users are inside their daily 12:01 AM IST window
    //    Note: do NOT gate Discord reminders on user_settings.reminders_enabled
    //    (that flag is for separate in-app nudges and defaults to false).
    const eligibleLinks = links.filter((l) => {
      const s = settingsByUser.get(l.user_id) || {};
      if (s.enabled === false) return false;
      const airingEnabled = l.reminders_enabled !== false;
      const finEnabled = s.finished_reminder_enabled !== false;
      return airingEnabled || finEnabled;
    });
    stats.linked_users_checked = eligibleLinks.length;

    const weekKeyByUser = new Map<string, string>();
    const dueWindowByUser = new Map<string, { airingDue: boolean; finishedDue: boolean }>();
    const dueLinks = eligibleLinks.filter((l) => {
      const s = settingsByUser.get(l.user_id) || {};
      const tz = REMINDER_DEFAULT_TIMEZONE;
      const airingEnabled = l.reminders_enabled !== false;
      const dailyHour = typeof s.daily_reminder_hour === "number" ? s.daily_reminder_hour : DAILY_REMINDER_DEFAULT_HOUR;
      const dailyMinute = typeof s.daily_reminder_minute === "number" ? s.daily_reminder_minute : DAILY_REMINDER_DEFAULT_MINUTE;
      const finEnabled = s.finished_reminder_enabled !== false;
      const finDay = typeof s.finished_reminder_day === "number" ? s.finished_reminder_day : FINISHED_REMINDER_DEFAULT_DAY;
      const finHour = typeof s.finished_reminder_hour === "number" ? s.finished_reminder_hour : FINISHED_REMINDER_DEFAULT_HOUR;
      const finMinute = typeof s.finished_reminder_minute === "number" ? s.finished_reminder_minute : FINISHED_REMINDER_DEFAULT_MINUTE;

      const airingCheck = isDailyReminderWindowDue(now, tz, dailyHour, dailyMinute);
      const finishedCheck = finEnabled
        ? isFinishedReminderWindowDue(now, tz, finDay, finHour, finMinute)
        : { due: false, parts: airingCheck.parts, minute: airingCheck.minute };

      weekKeyByUser.set(l.user_id, airingCheck.parts.weekKey);
      const airingDue = airingEnabled && (forceWeeklyWindow || airingCheck.due);
      const finishedDue = finEnabled && (forceWeeklyWindow || finishedCheck.due);
      dueWindowByUser.set(l.user_id, { airingDue, finishedDue });

      if (!airingDue && !finishedDue) {
        stats.skipped_not_weekly_slot++;
        return false;
      }
      return true;
    });

    stats.users_due_this_hour = dueLinks.length;
    if (!dueLinks.length) {
      return json({ ok: true, stats, note: "No linked users due for airing or finished anime reminders right now." });
    }

    const dueUserSet = new Set(dueLinks.map((l) => l.user_id));
    const activeHomeRows = homeRowList.filter((h) => dueUserSet.has(h.user_id));
    stats.home_anime_checked = activeHomeRows.length;

    if (!activeHomeRows.length) {
      return json({ ok: true, stats, note: "No anime currently in due users' Home lists." });
    }

    // Index user_anime strictly for progress/status lookup (NOT as reminder source)
    const libByKey = new Map<string, UserAnimeRow>();
    for (const r of (libRows || []) as UserAnimeRow[]) {
      libByKey.set(`${r.user_id}:${Number(r.anime_id)}`, r);
    }

    // 4. Batch-fetch confirmed past episode releases & posters ONCE per unique Home anime_id
    const uniqueAnimeIds = Array.from(
      new Set(activeHomeRows.map((h) => Number(h.anime_id)).filter((n) => n > 0)),
    );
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
    const posterByAnime = new Map<number, string>();
    const totalEpsByAnime = new Map<number, number>();
    const statusByAnime = new Map<number, string>();

    for (const m of batchMedia) {
      const t = String(m.title?.english || m.title?.romaji || "").trim();
      if (t) titleByAnime.set(m.id, t.slice(0, 180));
      const poster = String(m.coverImage?.extraLarge || m.coverImage?.large || "").trim();
      if (poster && /^https:\/\//i.test(poster)) posterByAnime.set(m.id, poster);
      if (m.episodes && m.episodes > 0) totalEpsByAnime.set(m.id, Math.floor(m.episodes));
      if (m.status) statusByAnime.set(m.id, String(m.status).trim().toUpperCase());

      const nodes = m.airingSchedule?.nodes || [];
      for (const n of nodes) {
        const ep = Math.floor(Number(n?.episode || 0));
        const airingAtSec = Number(n?.airingAt || 0);
        if (ep <= 0 || !Number.isFinite(airingAtSec) || airingAtSec <= 0) continue;
        const airedMs = airingAtSec * 1000;
        if (airedMs > nowMs) continue; // Strictly ignore future/unconfirmed episodes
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
      for (let i = 0; i < releaseRowsToUpsert.length; i += 200) {
        const chunk = releaseRowsToUpsert.slice(i, i + 200);
        const { error: relErr } = await admin
          .from("yuki_anime_episode_releases")
          .upsert(chunk, { onConflict: "anime_id,episode_number" });
        if (!relErr) stats.confirmed_releases_upserted += chunk.length;
      }
    }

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

    const linkByUser = new Map(dueLinks.map((l) => [l.user_id, l]));

    // 5. Evaluate each Home anime once per user's weekly cycle
    for (const homeRow of activeHomeRows) {
      const animeId = Number(homeRow.anime_id);
      const link = linkByUser.get(homeRow.user_id);
      if (!link || !animeId) continue;

      const weekKey = weekKeyByUser.get(homeRow.user_id);
      if (!weekKey) continue;

      const key = `${homeRow.user_id}:${animeId}`;
      const libRow = libByKey.get(key);
      const libStatus = String(libRow?.status || "").trim().toLowerCase();
      const priorReminders = remindersByKey.get(key) || [];

      // Skip Planned / Completed / On-Hold / Dropped entries (unless watching/rewatching)
      if (libRow && EXCLUDED_HOME_LIBRARY_STATUSES.has(libStatus)) {
        for (const pr of priorReminders) {
          if (pr.status === "pending" || pr.status === "sent") {
            await admin
              .from("yuki_episode_reminders")
              .update({ status: "cancelled", updated_at: nowIso })
              .eq("id", pr.id);
            stats.reminders_cancelled_progressed_or_status++;
          }
        }
        stats.skipped_planned_or_inactive++;
        continue;
      }

      const animeMeta = Array.isArray(homeRow.anime) ? homeRow.anime[0] : homeRow.anime;
      const isFinished = isFinishedAnimeStatus(statusByAnime.get(animeId) || animeMeta?.status);
      const userWindow = dueWindowByUser.get(homeRow.user_id) || { airingDue: false, finishedDue: false };

      if (isFinished && !userWindow.finishedDue) {
        stats.skipped_not_weekly_slot++;
        continue;
      }
      if (!isFinished && !userWindow.airingDue) {
        stats.skipped_not_weekly_slot++;
        continue;
      }

      const animeReleases = releasesByAnime.get(animeId) || [];
      const initialProgress = Math.max(0, Math.floor(Number(libRow?.episode_progress) || 0));

      for (const pr of priorReminders) {
        if ((pr.status === "pending" || pr.status === "sent") && initialProgress >= pr.missed_episodes_to) {
          await admin
            .from("yuki_episode_reminders")
            .update({ status: "cancelled", updated_at: nowIso })
            .eq("id", pr.id);
          pr.status = "cancelled";
          stats.reminders_cancelled_progressed_or_status++;
        }
      }

      const knownTotalForPlan = Number(libRow?.total_episodes || animeMeta?.episodes || totalEpsByAnime.get(animeId) || 0);
      const plan = isFinished
        ? (computeEligibleFinishedEpisodes(knownTotalForPlan, initialProgress) ||
            computeEligibleDayAfterReleases(animeReleases, initialProgress, now, REMINDER_DEFAULT_TIMEZONE))
        : computeEligibleDayAfterReleases(
            animeReleases,
            initialProgress,
            now,
            REMINDER_DEFAULT_TIMEZONE,
          );
      if (!plan) {
        stats.skipped_no_unwatched_released++;
        continue;
      }

      // Airing shows dedupe per episode within the week (so new episodes later in the
      // same week still send at 12:01 AM IST). Finished shows dedupe once per week.
      // Manual test runs (force: true) store weekly_cycle_key = null so they never
      // block the real schedule.
      const cycleKey = forceWeeklyWindow
        ? null
        : isFinished
          ? weekKey
          : `${weekKey}:ep${plan.toEpisode}`;

      if (!forceWeeklyWindow && cycleKey) {
        const alreadySent = priorReminders.some((pr) => {
          if (
            pr.status !== "pending" &&
            pr.status !== "sent" &&
            pr.status !== "acknowledged" &&
            pr.status !== "completed"
          ) {
            return false;
          }
          if (pr.weekly_cycle_key === cycleKey) return true;
          // Honor legacy plain weekKey rows only if they already covered up to this episode
          if (!isFinished && pr.weekly_cycle_key === weekKey && pr.missed_episodes_to >= plan.toEpisode) {
            return true;
          }
          return false;
        });
        if (alreadySent) {
          stats.skipped_duplicate_week++;
          continue;
        }
      }

      // Re-verify LIVE Home membership & Library progress right before sending
      const [{ data: freshHome }, { data: freshLib }] = await Promise.all([
        admin
          .from("home_tracking")
          .select("anime_id")
          .eq("user_id", homeRow.user_id)
          .eq("anime_id", animeId)
          .maybeSingle(),
        admin
          .from("user_anime")
          .select("status,episode_progress,total_episodes")
          .eq("user_id", homeRow.user_id)
          .eq("anime_id", animeId)
          .maybeSingle(),
      ]);

      if (!freshHome) {
        stats.reminders_cancelled_removed_from_home++;
        continue;
      }

      const freshStatus = String(freshLib?.status || "").trim().toLowerCase();
      if (freshLib && EXCLUDED_HOME_LIBRARY_STATUSES.has(freshStatus)) {
        stats.skipped_planned_or_inactive++;
        continue;
      }

      const freshProgress = Math.max(0, Math.floor(Number(freshLib?.episode_progress) || 0));
      if (freshProgress >= plan.toEpisode) {
        stats.reminders_cancelled_progressed_or_status++;
        continue;
      }

      // Archive any prior active reminder row to preserve history while respecting
      // idx_yuki_reminder_one_active for the new reminder row
      for (const pr of priorReminders) {
        if ((pr.status === "pending" || pr.status === "sent") && (forceWeeklyWindow || pr.weekly_cycle_key !== cycleKey)) {
          await admin
            .from("yuki_episode_reminders")
            .update({ status: "acknowledged", updated_at: nowIso })
            .eq("id", pr.id);
          pr.status = "acknowledged";
        }
      }

      const animeTitle =
        titleByAnime.get(animeId) ||
        String(animeMeta?.title_english || animeMeta?.title_romaji || `Anime #${animeId}`).slice(0, 180);
      const posterUrl =
        posterByAnime.get(animeId) ||
        (animeMeta?.cover_image && /^https:\/\//i.test(animeMeta.cover_image) ? animeMeta.cover_image : null);
      const knownTotalRaw = Number(freshLib?.total_episodes || animeMeta?.episodes || totalEpsByAnime.get(animeId) || 0);
      const totalEpisodes = knownTotalRaw > 0 ? Math.floor(knownTotalRaw) : null;

      const userSettings = settingsByUser.get(homeRow.user_id) || {};
      const language = String(userSettings.preferred_language || "en");
      const intensity = String(userSettings.personality_intensity || "classic");

      // Reserve reminder history row idempotently first (prevents concurrent double-send)
      const { data: created, error: createErr } = await admin
        .from("yuki_episode_reminders")
        .insert({
          user_id: homeRow.user_id,
          anime_id: animeId,
          anime_title: animeTitle,
          baseline_progress: freshProgress,
          missed_episodes_from: Math.max(freshProgress + 1, plan.fromEpisode),
          missed_episodes_to: plan.toEpisode,
          weekly_cycle_key: cycleKey,
          source: forceWeeklyWindow ? "manual_test" : "home_tracking",
          status: "pending",
          delivery_channel: "discord_dm",
        })
        .select("id,missed_episodes_from,missed_episodes_to")
        .single();

      if (createErr || !created) {
        stats.skipped_duplicate_week++;
        continue;
      }

      const missedCount = Math.max(1, created.missed_episodes_to - created.missed_episodes_from + 1);
      const detailUrl = buildAnimeUniverseDetailUrl(websiteBaseUrl, animeId);

      const dmResult = botToken
        ? await sendDiscordReminderCardDm(botToken, link.discord_user_id, {
            animeId,
            animeTitle,
            posterUrl,
            currentProgress: freshProgress,
            totalEpisodes,
            fromEpisode: created.missed_episodes_from,
            toEpisode: created.missed_episodes_to,
            missedCount,
            detailUrl,
            language,
            intensity,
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
            .eq("user_id", homeRow.user_id),
        ]);
        stats.reminders_sent_discord++;
      } else {
        const fallbackMsg = formatYukiReminderMessage({
          animeTitle,
          currentProgress: freshProgress,
          fromEpisode: created.missed_episodes_from,
          toEpisode: created.missed_episodes_to,
          missedCount,
          language,
          intensity,
        });
        const dedupeKey = forceWeeklyWindow
          ? `yuki_ep_rem_test:${animeId}:${nowMs}`
          : `yuki_ep_rem_wk:${animeId}:${cycleKey}`;
        const fallbackOk = await insertFallbackNotification(admin, {
          userId: homeRow.user_id,
          animeId,
          animeTitle,
          fromEpisode: created.missed_episodes_from,
          toEpisode: created.missed_episodes_to,
          message: fallbackMsg,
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
            .eq("user_id", homeRow.user_id),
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
