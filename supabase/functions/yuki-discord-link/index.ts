// ============================================================================
// YUKI DISCORD LINK — Authenticated Edge Function
// Connects/verifies/unlinks a user's Discord account from Account Settings.
// Reuses existing: yuki_user_memory, check_yuki_rate_limit, auth.users.
// Uses dedicated secret YUKI_DISCORD_BOT_TOKEN (never touches independent bot).
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";
import {
  MAX_VERIFICATION_ATTEMPTS,
  VERIFICATION_CODE_TTL_MS,
  fetchDiscordUserById,
  formatYukiVerificationDm,
  generateSaltHex,
  generateSixDigitCode,
  getYukiDiscordBotToken,
  hashVerificationCode,
  isValidDiscordSnowflake,
  maskDiscordId,
  searchSharedGuildMembers,
  sendDiscordDm,
  timingSafeEqualStr,
} from "../_shared/yuki-discord-core.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonRes = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", ...extra },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return jsonRes({ ok: false, error: "Method not allowed. Use POST." }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonRes({ ok: false, code: "UNAUTHORIZED", error: "Sign in required." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const botToken = getYukiDiscordBotToken();
    const pepper = (Deno.env.get("YUKI_LINK_CODE_PEPPER") ?? serviceKey.slice(0, 32)).trim();

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const [{ data: authData, error: authErr }, body] = await Promise.all([
      userClient.auth.getUser(),
      req.json().catch(() => ({})),
    ]);
    const user = authData?.user;
    if (authErr || !user) {
      return jsonRes({ ok: false, code: "UNAUTHORIZED", error: "Invalid or expired session." }, 401);
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const action = String(body?.action || "status").trim().toLowerCase();

    // ── STATUS ───────────────────────────────────────────────────────────────
    if (action === "status") {
      const [{ data: link }, { data: pendingCode }, { data: mem }] = await Promise.all([
        admin
          .from("yuki_discord_links")
          .select("discord_user_id,discord_username,discord_display_name,discord_avatar_url,reminders_enabled,timezone,dm_available,last_dm_error,linked_at,updated_at")
          .eq("user_id", user.id)
          .maybeSingle(),
        admin
          .from("yuki_discord_verification_codes")
          .select("discord_user_id,discord_username,discord_display_name,expires_at,attempts,created_at")
          .eq("user_id", user.id)
          .is("used_at", null)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin
          .from("yuki_user_memory")
          .select("user_settings")
          .eq("user_id", user.id)
          .maybeSingle(),
      ]);

      const pendingRetrySec = pendingCode?.created_at
        ? Math.min(30, Math.max(0, Math.ceil((30_000 - Math.max(0, Date.now() - Date.parse(String(pendingCode.created_at)))) / 1000)))
        : 0;

      return jsonRes({
        ok: true,
        bot_configured: Boolean(botToken),
        linked: Boolean(link),
        link: link
          ? {
              discord_id_masked: maskDiscordId(link.discord_user_id),
              discord_username: link.discord_username,
              discord_display_name: link.discord_display_name,
              discord_avatar_url: link.discord_avatar_url,
              reminders_enabled: link.reminders_enabled,
              timezone: link.timezone,
              dm_available: link.dm_available,
              last_dm_error: link.last_dm_error,
              linked_at: link.linked_at,
            }
          : null,
        pending_verification: pendingCode
          ? {
              discord_user_id: pendingCode.discord_user_id,
              discord_id_masked: maskDiscordId(pendingCode.discord_user_id),
              discord_username: pendingCode.discord_username,
              discord_display_name: pendingCode.discord_display_name,
              expires_at: pendingCode.expires_at,
              retry_after_seconds: pendingRetrySec,
              attempts_remaining: Math.max(0, MAX_VERIFICATION_ATTEMPTS - Number(pendingCode.attempts || 0)),
            }
          : null,
        yuki_reminders_enabled: mem?.user_settings?.reminders_enabled !== false,
        finished_reminder_enabled: mem?.user_settings?.finished_reminder_enabled !== false,
        finished_reminder_day:
          typeof mem?.user_settings?.finished_reminder_day === "number" &&
          mem.user_settings.finished_reminder_day >= 0 &&
          mem.user_settings.finished_reminder_day <= 6
            ? Math.floor(mem.user_settings.finished_reminder_day)
            : 0,
        finished_reminder_hour:
          typeof mem?.user_settings?.finished_reminder_hour === "number" &&
          mem.user_settings.finished_reminder_hour >= 0 &&
          mem.user_settings.finished_reminder_hour <= 23
            ? Math.floor(mem.user_settings.finished_reminder_hour)
            : 0,
        finished_reminder_minute:
          typeof mem?.user_settings?.finished_reminder_minute === "number" &&
          mem.user_settings.finished_reminder_minute >= 0 &&
          mem.user_settings.finished_reminder_minute <= 59
            ? Math.floor(mem.user_settings.finished_reminder_minute)
            : 1,
      });
    }

    // ── SEARCH SHARED GUILD MEMBERS ──────────────────────────────────────────
    if (action === "search_member") {
      if (!botToken) {
        return jsonRes(
          { ok: false, code: "BOT_NOT_CONFIGURED", error: "Yuki's Discord bot is not configured yet." },
          503,
        );
      }
      // Isolated Discord member-search bucket (never shares check_yuki_rate_limit with Yuki chat)
      const nowSearchMs = Date.now();
      const minKey = `dsearch:${user.id}:${Math.floor(nowSearchMs / 60_000)}`;
      try {
        const { data: rlRow } = await admin
          .from("yuki_rate_limits")
          .select("request_count")
          .eq("bucket_key", minKey)
          .maybeSingle();
        const curCount = Number(rlRow?.request_count || 0);
        if (curCount >= 45) {
          const retrySec = Math.max(5, 60 - Math.floor((nowSearchMs % 60_000) / 1000));
          return jsonRes(
            { ok: false, code: "RATE_LIMITED", retry_after_seconds: retrySec, error: `Too many searches. Please wait ${retrySec}s.` },
            429,
            { "Retry-After": String(retrySec) },
          );
        }
        await admin.from("yuki_rate_limits").upsert(
          {
            bucket_key: minKey,
            window_start: new Date(Math.floor(nowSearchMs / 60_000) * 60_000).toISOString(),
            request_count: curCount + 1,
            updated_at: new Date(nowSearchMs).toISOString(),
          },
          { onConflict: "bucket_key" },
        );
      } catch {
        // Fail open for member search if throttle table is unavailable
      }

      const query = String(body?.query || "").trim();
      if (query.length < 2) {
        return jsonRes({ ok: false, error: "Type at least 2 characters to search shared servers." }, 400);
      }
      const result = await searchSharedGuildMembers(botToken, query, 10);
      return jsonRes({
        ok: true,
        members: result.members,
        guild_count: result.guildCount,
        note: result.note || null,
      });
    }

    // ── REQUEST VERIFICATION CODE (5-MIN, SINGLE-USE, HASHED, SENT VIA DM) ───
    if (action === "request_code") {
      if (!botToken) {
        return jsonRes(
          { ok: false, code: "BOT_NOT_CONFIGURED", error: "Yuki's Discord bot token is not configured on the server." },
          503,
        );
      }
      const discordUserId = String(body?.discord_user_id || "").trim();
      if (!isValidDiscordSnowflake(discordUserId)) {
        return jsonRes(
          { ok: false, code: "INVALID_DISCORD_ID", error: "Enter a valid numeric Discord User ID (15–22 digits) or pick your account from search." },
          400,
        );
      }

      // Dedicated OTP rate limit backed by yuki_discord_verification_codes ONLY
      // (never shares check_yuki_rate_limit's global Yuki chat/search bucket).
      const nowMs = Date.now();
      const dayAgoIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
      const { data: recentCodes } = await admin
        .from("yuki_discord_verification_codes")
        .select("discord_user_id,discord_username,discord_display_name,expires_at,attempts,used_at,created_at")
        .eq("user_id", user.id)
        .gte("created_at", dayAgoIso)
        .order("created_at", { ascending: false })
        .limit(25);

      const recentList = Array.isArray(recentCodes) ? recentCodes : [];
      const OTP_COOLDOWN_MS = 30_000;
      const latestActive = recentList.find(
        (r) => !r.used_at && Date.parse(String(r.expires_at || "")) > nowMs,
      );
      const buildPendingPayload = (row: Record<string, unknown>, retryAfterSec: number) => ({
        discord_user_id: String(row.discord_user_id || ""),
        discord_id_masked: maskDiscordId(String(row.discord_user_id || "")),
        discord_username: String(row.discord_username || ""),
        discord_display_name: String(row.discord_display_name || ""),
        expires_at: String(row.expires_at || ""),
        retry_after_seconds: retryAfterSec,
        attempts_remaining: Math.max(0, MAX_VERIFICATION_ATTEMPTS - Number(row.attempts || 0)),
      });

      const latestActiveSameTarget = recentList.find(
        (r) =>
          r.discord_user_id === discordUserId &&
          !r.used_at &&
          Date.parse(String(r.expires_at || "")) > nowMs,
      );
      if (latestActiveSameTarget?.created_at) {
        const elapsedMs = Math.max(0, nowMs - Date.parse(String(latestActiveSameTarget.created_at)));
        if (elapsedMs < OTP_COOLDOWN_MS) {
          const retrySec = Math.min(30, Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsedMs) / 1000)));
          return jsonRes(
            {
              ok: false,
              code: "RATE_LIMITED",
              retry_after_seconds: retrySec,
              pending_verification: buildPendingPayload(latestActiveSameTarget, retrySec),
              error: `A code was just sent. Please wait ${retrySec}s before requesting a new one, or enter the 6-digit code from your Discord DM.`,
            },
            429,
            { "Retry-After": String(retrySec) },
          );
        }
      }
      if (recentList.length >= 20) {
        const oldestCreatedMs = Date.parse(String(recentList[recentList.length - 1]?.created_at || ""));
        const retrySec = Number.isFinite(oldestCreatedMs)
          ? Math.max(60, Math.min(86_400, Math.ceil((oldestCreatedMs + 86_400_000 - nowMs) / 1000)))
          : 3600;
        return jsonRes(
          {
            ok: false,
            code: "RATE_LIMITED",
            retry_after_seconds: retrySec,
            ...(latestActive ? { pending_verification: buildPendingPayload(latestActive, retrySec) } : {}),
            error: "Daily verification code limit reached (20/day). Please try again later.",
          },
          429,
          { "Retry-After": String(retrySec) },
        );
      }

      // Ensure this Discord account isn't already linked to another Anime Universe account
      const { data: existingLink } = await admin
        .from("yuki_discord_links")
        .select("user_id")
        .eq("discord_user_id", discordUserId)
        .maybeSingle();

      if (existingLink && existingLink.user_id !== user.id) {
        return jsonRes(
          {
            ok: false,
            code: "DISCORD_ALREADY_LINKED",
            error: "That Discord account is already linked to another Anime Universe profile.",
          },
          409,
        );
      }

      // Fetch real Discord user profile (never trust client-supplied username)
      const discordUser = await fetchDiscordUserById(botToken, discordUserId);
      if (!discordUser) {
        return jsonRes(
          {
            ok: false,
            code: "DISCORD_USER_NOT_FOUND",
            error: "Could not find that Discord user ID. Make sure Developer Mode User ID is copied accurately.",
          },
          404,
        );
      }

      // Opportunistically clean expired codes
      await admin.rpc("cleanup_expired_yuki_discord_codes").then(() => null, () => null);

      const code = generateSixDigitCode();
      const salt = generateSaltHex(16);
      const codeHash = await hashVerificationCode(code, salt, pepper);
      const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_MS).toISOString();

      // Send DM first — never invalidate an existing valid code if DM delivery fails
      const dmRes = await sendDiscordDm(botToken, discordUserId, {
        content: formatYukiVerificationDm(code, discordUser.display_name || discordUser.username),
      });
      if (!dmRes.ok) {
        return jsonRes(
          {
            ok: false,
            code: dmRes.dmsClosed ? "DMS_CLOSED" : "DM_FAILED",
            error: dmRes.error || "Could not send verification DM.",
          },
          422,
        );
      }

      // Invalidate any prior unused codes for this user only AFTER the new DM succeeded
      await admin
        .from("yuki_discord_verification_codes")
        .update({ used_at: new Date().toISOString() })
        .eq("user_id", user.id)
        .is("used_at", null);

      const { error: insErr } = await admin.from("yuki_discord_verification_codes").insert({
        user_id: user.id,
        discord_user_id: discordUser.id,
        discord_username: discordUser.username.slice(0, 64),
        discord_display_name: discordUser.display_name.slice(0, 64),
        discord_avatar_url: discordUser.avatar_url,
        code_hash: codeHash,
        salt,
        attempts: 0,
        expires_at: expiresAt,
      });

      if (insErr) {
        return jsonRes({ ok: false, error: "Could not store verification challenge. Try again." }, 500);
      }

      return jsonRes({
        ok: true,
        pending_verification: {
          discord_user_id: discordUser.id,
          discord_id_masked: maskDiscordId(discordUser.id),
          discord_username: discordUser.username,
          discord_display_name: discordUser.display_name,
          expires_at: expiresAt,
          retry_after_seconds: 30,
          attempts_remaining: MAX_VERIFICATION_ATTEMPTS,
        },
        message: `Verification code sent to ${discordUser.display_name || discordUser.username} on Discord.`,
      });
    }

    // ── VERIFY ONE-TIME CODE & LINK ACCOUNT ──────────────────────────────────
    if (action === "verify_code") {
      const submittedCode = String(body?.code || "").replace(/\D+/g, "").trim();
      if (!/^[0-9]{6}$/.test(submittedCode)) {
        return jsonRes({ ok: false, code: "INVALID_FORMAT", error: "Enter the 6-digit code from your Discord DM." }, 400);
      }

      // Never block OTP verification on Yuki's global chat rate-limit bucket;
      // brute-force is strictly capped by MAX_VERIFICATION_ATTEMPTS = 5 per code,
      // 5-minute expiration, and atomic single-use consumption below.

      const { data: challenge } = await admin
        .from("yuki_discord_verification_codes")
        .select("*")
        .eq("user_id", user.id)
        .is("used_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!challenge) {
        return jsonRes(
          { ok: false, code: "NO_ACTIVE_CODE", error: "No active verification code found. Request a new one." },
          404,
        );
      }

      const nowMs = Date.now();
      if (Date.parse(challenge.expires_at) <= nowMs) {
        await admin
          .from("yuki_discord_verification_codes")
          .update({ used_at: new Date().toISOString() })
          .eq("id", challenge.id)
          .is("used_at", null);
        return jsonRes(
          { ok: false, code: "CODE_EXPIRED", error: "That code expired (5-minute limit). Request a fresh code." },
          410,
        );
      }

      const nextAttempts = Number(challenge.attempts || 0) + 1;
      if (nextAttempts > MAX_VERIFICATION_ATTEMPTS) {
        await admin
          .from("yuki_discord_verification_codes")
          .update({ used_at: new Date().toISOString() })
          .eq("id", challenge.id);
        return jsonRes(
          { ok: false, code: "MAX_ATTEMPTS", error: "Too many wrong attempts. Request a new code." },
          429,
        );
      }

      const candidateHash = await hashVerificationCode(submittedCode, challenge.salt, pepper);
      const matches = timingSafeEqualStr(candidateHash, String(challenge.code_hash || ""));

      if (!matches) {
        await admin
          .from("yuki_discord_verification_codes")
          .update({
            attempts: nextAttempts,
            ...(nextAttempts >= MAX_VERIFICATION_ATTEMPTS ? { used_at: new Date().toISOString() } : {}),
          })
          .eq("id", challenge.id);
        const remaining = Math.max(0, MAX_VERIFICATION_ATTEMPTS - nextAttempts);
        return jsonRes(
          {
            ok: false,
            code: "CODE_MISMATCH",
            error:
              remaining > 0
                ? `Incorrect code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
                : "Incorrect code. Maximum attempts reached—request a new code.",
            attempts_remaining: remaining,
          },
          400,
        );
      }

      // Atomic single-use consumption (prevents concurrent replay)
      const nowIso = new Date().toISOString();
      const { data: consumed, error: consumeErr } = await admin
        .from("yuki_discord_verification_codes")
        .update({ used_at: nowIso, attempts: nextAttempts })
        .eq("id", challenge.id)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .select("id")
        .maybeSingle();

      if (consumeErr || !consumed) {
        return jsonRes(
          { ok: false, code: "CODE_ALREADY_USED", error: "This verification code has already been used or expired." },
          409,
        );
      }

      // Double-check uniqueness right before linking
      const { data: dupLink } = await admin
        .from("yuki_discord_links")
        .select("user_id")
        .eq("discord_user_id", challenge.discord_user_id)
        .maybeSingle();

      if (dupLink && dupLink.user_id !== user.id) {
        return jsonRes(
          { ok: false, code: "DISCORD_ALREADY_LINKED", error: "That Discord account is already linked to another user." },
          409,
        );
      }

      const timezone = "Asia/Kolkata";
      const { data: linkedRow, error: linkErr } = await admin
        .from("yuki_discord_links")
        .upsert(
          {
            user_id: user.id,
            discord_user_id: challenge.discord_user_id,
            discord_username: challenge.discord_username,
            discord_display_name: challenge.discord_display_name,
            discord_avatar_url: challenge.discord_avatar_url,
            reminders_enabled: true,
            timezone,
            dm_available: true,
            last_dm_error: null,
            linked_at: nowIso,
            updated_at: nowIso,
          },
          { onConflict: "user_id" },
        )
        .select("discord_user_id,discord_username,discord_display_name,discord_avatar_url,reminders_enabled,timezone,dm_available,last_dm_error,linked_at")
        .single();

      if (linkErr || !linkedRow) {
        return jsonRes(
          { ok: false, error: linkErr?.code === "23505" ? "Discord account already linked to another profile." : "Could not save Discord link." },
          linkErr?.code === "23505" ? 409 : 500,
        );
      }

      return jsonRes({
        ok: true,
        linked: true,
        link: {
          discord_id_masked: maskDiscordId(linkedRow.discord_user_id),
          discord_username: linkedRow.discord_username,
          discord_display_name: linkedRow.discord_display_name,
          discord_avatar_url: linkedRow.discord_avatar_url,
          reminders_enabled: linkedRow.reminders_enabled,
          timezone: linkedRow.timezone,
          dm_available: linkedRow.dm_available,
          last_dm_error: linkedRow.last_dm_error,
          linked_at: linkedRow.linked_at,
        },
        message: "Discord account connected to Yuki!",
      });
    }

    // ── UPDATE PREFERENCES (REMINDERS, TIMEZONE & FINISHED SCHEDULE) ─────────
    if (action === "update_prefs") {
      const linkPatch: Record<string, unknown> = {};
      if (typeof body?.reminders_enabled === "boolean") {
        linkPatch.reminders_enabled = body.reminders_enabled;
      }
      if (body?.timezone !== undefined) {
        linkPatch.timezone = "Asia/Kolkata";
      }

      const memPatch: Record<string, unknown> = {};
      if (typeof body?.finished_reminder_enabled === "boolean") {
        memPatch.finished_reminder_enabled = body.finished_reminder_enabled;
      }
      if (body?.finished_reminder_day !== undefined && body?.finished_reminder_day !== null) {
        const d = Math.floor(Number(body.finished_reminder_day));
        if (Number.isFinite(d) && d >= 0 && d <= 6) memPatch.finished_reminder_day = d;
      }
      if (body?.finished_reminder_hour !== undefined && body?.finished_reminder_hour !== null) {
        const h = Math.floor(Number(body.finished_reminder_hour));
        if (Number.isFinite(h) && h >= 0 && h <= 23) memPatch.finished_reminder_hour = h;
      }
      if (body?.finished_reminder_minute !== undefined && body?.finished_reminder_minute !== null) {
        const m = Math.floor(Number(body.finished_reminder_minute));
        if (Number.isFinite(m) && m >= 0 && m <= 59) memPatch.finished_reminder_minute = m;
      }

      let updatedLink: Record<string, unknown> | null = null;
      if (Object.keys(linkPatch).length > 0) {
        linkPatch.updated_at = new Date().toISOString();
        const { data: updated, error: updErr } = await admin
          .from("yuki_discord_links")
          .update(linkPatch)
          .eq("user_id", user.id)
          .select("discord_user_id,discord_username,discord_display_name,discord_avatar_url,reminders_enabled,timezone,dm_available,last_dm_error,linked_at")
          .maybeSingle();

        if (updErr || !updated) {
          return jsonRes({ ok: false, error: "Link a Discord account first before updating Discord preferences." }, 404);
        }
        updatedLink = updated as Record<string, unknown>;
      } else {
        const { data: existing } = await admin
          .from("yuki_discord_links")
          .select("discord_user_id,discord_username,discord_display_name,discord_avatar_url,reminders_enabled,timezone,dm_available,last_dm_error,linked_at")
          .eq("user_id", user.id)
          .maybeSingle();
        updatedLink = (existing as Record<string, unknown>) || null;
      }

      let savedSettings: Record<string, unknown> | null = null;
      if (Object.keys(memPatch).length > 0) {
        const { data: curMem } = await admin
          .from("yuki_user_memory")
          .select("user_settings")
          .eq("user_id", user.id)
          .maybeSingle();
        const merged = {
          ...((curMem?.user_settings && typeof curMem.user_settings === "object") ? curMem.user_settings : {}),
          ...memPatch,
        };
        const nowIso = new Date().toISOString();
        const { error: memErr } = await admin
          .from("yuki_user_memory")
          .upsert({ user_id: user.id, user_settings: merged, updated_at: nowIso }, { onConflict: "user_id" });
        if (memErr) {
          return jsonRes({ ok: false, error: "Could not save finished-anime reminder schedule." }, 500);
        }
        savedSettings = merged;
      }

      return jsonRes({
        ok: true,
        link: updatedLink
          ? {
              discord_id_masked: maskDiscordId(String(updatedLink.discord_user_id || "")),
              discord_username: updatedLink.discord_username,
              discord_display_name: updatedLink.discord_display_name,
              discord_avatar_url: updatedLink.discord_avatar_url,
              reminders_enabled: updatedLink.reminders_enabled,
              timezone: updatedLink.timezone,
              dm_available: updatedLink.dm_available,
              last_dm_error: updatedLink.last_dm_error,
              linked_at: updatedLink.linked_at,
            }
          : null,
        finished_reminder_enabled: savedSettings ? savedSettings.finished_reminder_enabled !== false : undefined,
        finished_reminder_day: savedSettings && typeof savedSettings.finished_reminder_day === "number" ? savedSettings.finished_reminder_day : undefined,
        finished_reminder_hour: savedSettings && typeof savedSettings.finished_reminder_hour === "number" ? savedSettings.finished_reminder_hour : undefined,
        finished_reminder_minute: savedSettings && typeof savedSettings.finished_reminder_minute === "number" ? savedSettings.finished_reminder_minute : undefined,
      });
    }

    // ── UNLINK DISCORD ACCOUNT ───────────────────────────────────────────────
    if (action === "unlink") {
      const nowIso = new Date().toISOString();
      await Promise.all([
        admin.from("yuki_discord_links").delete().eq("user_id", user.id),
        admin
          .from("yuki_discord_verification_codes")
          .update({ used_at: nowIso })
          .eq("user_id", user.id)
          .is("used_at", null),
        admin
          .from("yuki_episode_reminders")
          .update({ status: "cancelled", updated_at: nowIso })
          .eq("user_id", user.id)
          .in("status", ["pending", "sent"]),
      ]);

      return jsonRes({ ok: true, linked: false, message: "Discord account unlinked." });
    }

    return jsonRes({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonRes(
      { ok: false, error: err instanceof Error ? err.message : "Server error" },
      500,
    );
  }
});
