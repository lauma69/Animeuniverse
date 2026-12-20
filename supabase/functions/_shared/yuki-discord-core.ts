// ============================================================================
// YUKI DISCORD CORE — Shared helpers for Yuki's Discord Edge Functions
// Single shared Yuki personality, security primitives, release confirmation,
// quiet-hours checks, and library update / fallback notification helpers.
// Does NOT create a second Gemini AI configuration or separate memory system.
// ============================================================================

export const DISCORD_API_BASE = "https://discord.com/api/v10";
export const ANILIST_API_URL = "https://graphql.anilist.co";

export const RELEASE_CONFIRM_DELAY_MS = 24 * 60 * 60 * 1000; // 24 hours minimum
export const VERIFICATION_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_VERIFICATION_ATTEMPTS = 5;
export const REMINDER_COOLDOWN_MS = 72 * 60 * 60 * 1000; // 72h after "Not yet"
export const SENT_UNANSWERED_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days if unanswered

export const SUPPORTED_MONITOR_STATUSES = new Set(["watching", "rewatching"]);
const OFFICIAL_FINISHED_STATUSES = new Set(["FINISHED", "FINISHED_AIRING", "COMPLETED"]);

// ── Security & Validation Helpers ────────────────────────────────────────────

export function isValidDiscordSnowflake(raw: unknown): boolean {
  return typeof raw === "string" && /^[0-9]{15,22}$/.test(raw.trim());
}

export function isValidUuid(raw: unknown): boolean {
  return (
    typeof raw === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw.trim())
  );
}

export function validateIanaTimezone(raw: unknown): string {
  const tz = String(raw || "UTC").trim();
  if (!tz || tz.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return "UTC";
  }
}

export function maskDiscordId(id: string): string {
  const s = String(id || "").trim();
  if (s.length <= 6) return s;
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function hexToBytes(hex: string): Uint8Array | null {
  const clean = String(hex || "").trim();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a || ""));
  const bb = enc.encode(String(b || ""));
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

/** CSPRNG 6-digit numeric verification code with rejection sampling (no modulo bias). */
export function generateSixDigitCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return String(buf[0] % 1_000_000).padStart(6, "0");
    }
  }
}

export function generateSaltHex(byteLen = 16): string {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/** SHA-256 salted hash of the verification code (never stores plaintext code at rest). */
export async function hashVerificationCode(
  code: string,
  salt: string,
  pepper = "",
): Promise<string> {
  const normalized = String(code || "").trim();
  const payload = new TextEncoder().encode(`${salt}:${pepper}:${normalized}`);
  const digest = await crypto.subtle.digest("SHA-256", payload);
  return bytesToHex(new Uint8Array(digest));
}

/** Verify Discord HTTP Interactions Ed25519 signature strictly via Web Crypto. */
export async function verifyDiscordEd25519Signature(
  publicKeyHex: string,
  timestamp: string,
  rawBody: string,
  signatureHex: string,
): Promise<boolean> {
  try {
    const keyBytes = hexToBytes(publicKeyHex);
    const sigBytes = hexToBytes(signatureHex);
    if (!keyBytes || keyBytes.length !== 32 || !sigBytes || sigBytes.length !== 64) {
      return false;
    }
    if (!timestamp || !/^[0-9]{8,14}$/.test(timestamp.trim())) return false;
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const message = new TextEncoder().encode(`${timestamp}${rawBody}`);
    return await crypto.subtle.verify({ name: "Ed25519" }, cryptoKey, sigBytes, message);
  } catch {
    return false;
  }
}

// ── Quiet Hours & Timezone Helper ────────────────────────────────────────────

export function getLocalHourInTimezone(date: Date, timezone: string): number {
  const tz = validateIanaTimezone(timezone);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hour12: false,
    }).formatToParts(date);
    const hPart = parts.find((p) => p.type === "hour")?.value ?? "0";
    const h = parseInt(hPart, 10);
    if (!Number.isFinite(h)) return date.getUTCHours();
    return h === 24 ? 0 : h % 24;
  } catch {
    return date.getUTCHours();
  }
}

export function isWithinQuietHours(
  date: Date,
  timezone: string,
  startHour: number | null | undefined,
  endHour: number | null | undefined,
): boolean {
  if (
    typeof startHour !== "number" ||
    typeof endHour !== "number" ||
    !Number.isInteger(startHour) ||
    !Number.isInteger(endHour) ||
    startHour < 0 ||
    startHour > 23 ||
    endHour < 0 ||
    endHour > 23 ||
    startHour === endHour
  ) {
    return false;
  }
  const hour = getLocalHourInTimezone(date, timezone);
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Overnight window (e.g. 23 -> 8)
  return hour >= startHour || hour < endHour;
}

// ── Release Confirmation & Combining Rules ───────────────────────────────────

export interface ConfirmedRelease {
  episode_number: number;
  aired_at: string;
}

export interface MissedEpisodePlan {
  fromEpisode: number;
  toEpisode: number;
  episodes: number[];
  latestAiredAt: string;
}

/**
 * Pure scheduler eligibility rule:
 * - Only considers episodes strictly greater than current user progress.
 * - Requires confirmed past `aired_at` timestamp AND at least 24h elapsed.
 * - Ignores null/invalid/future timestamps (never sends early/guessed reminders).
 * - Combines multiple missed episodes into ONE reminder range.
 */
export function computeEligibleMissedEpisodes(
  releases: ConfirmedRelease[],
  currentProgress: number,
  nowMs: number,
  minDelayMs = RELEASE_CONFIRM_DELAY_MS,
): MissedEpisodePlan | null {
  const safeProgress = Math.max(0, Math.floor(Number(currentProgress) || 0));
  const cutoffMs = nowMs - minDelayMs;
  const eligible = (releases || [])
    .filter((r) => {
      const ep = Math.floor(Number(r?.episode_number) || 0);
      if (ep <= safeProgress) return false;
      const airedMs = Date.parse(String(r?.aired_at || ""));
      if (!Number.isFinite(airedMs)) return false;
      if (airedMs > nowMs) return false; // Never future/estimated
      return airedMs <= cutoffMs; // Must wait >= 24h after confirmed release
    })
    .sort((a, b) => a.episode_number - b.episode_number);

  if (!eligible.length) return null;
  const uniqueEps = Array.from(new Set(eligible.map((e) => Math.floor(e.episode_number))));
  const latestAired = eligible.reduce(
    (best, curr) => (Date.parse(curr.aired_at) > Date.parse(best) ? curr.aired_at : best),
    eligible[0].aired_at,
  );
  return {
    fromEpisode: uniqueEps[0],
    toEpisode: uniqueEps[uniqueEps.length - 1],
    episodes: uniqueEps,
    latestAiredAt: latestAired,
  };
}

// ── Yuki Personality Message Formatting (Zero Gemini Calls for Reminders) ────

function normLang(raw?: string | null): "en" | "hinglish" | "hi" | "ja" | "es" {
  const l = String(raw || "en").trim().toLowerCase();
  if (l === "hinglish") return "hinglish";
  if (l === "hi" || l === "hindi") return "hi";
  if (l === "ja" || l === "japanese") return "ja";
  if (l === "es" || l === "spanish") return "es";
  return "en";
}

export function formatYukiReminderMessage(params: {
  animeTitle: string;
  currentProgress: number;
  fromEpisode: number;
  toEpisode: number;
  missedCount: number;
  language?: string | null;
  intensity?: string | null;
}): string {
  const title = String(params.animeTitle || "your anime").slice(0, 140);
  const curr = Math.max(0, Math.floor(params.currentProgress));
  const fromEp = Math.max(1, Math.floor(params.fromEpisode));
  const toEp = Math.max(fromEp, Math.floor(params.toEpisode));
  const multi = toEp > fromEp;
  const lang = normLang(params.language);
  const spicy = String(params.intensity || "classic").toLowerCase() === "spicy";

  if (lang === "hinglish") {
    if (multi) {
      return `Arre, **${title}** ke ${params.missedCount} naye episodes (Ep ${fromEp}–${toEp}) kab se aa chuke hain. Tum abhi bhi episode ${curr} pe atke ho${spicy ? ", hadd hai" : ""}. Dekh liya kya?`;
    }
    return `Hey! **${title}** ka episode ${toEp} kaafi der pehle release ho chuka hai. Tum abhi bhi episode ${curr} pe ho. Episode ${toEp} dekh liya kya?`;
  }
  if (lang === "hi") {
    if (multi) {
      return `अरे, **${title}** के ${params.missedCount} नए एपिसोड (Ep ${fromEp}–${toEp}) काफ़ी समय पहले आ चुके हैं। तुम अभी भी एपिसोड ${curr} पर हो। क्या तुमने देख लिए?`;
    }
    return `सुनो! **${title}** का एपिसोड ${toEp} काफ़ी समय से उपलब्ध है। तुम अभी भी एपिसोड ${curr} पर हो। क्या एपिसोड ${toEp} देख लिया?`;
  }
  if (lang === "ja") {
    if (multi) {
      return `ちょっと、**${title}**の新エピソード（${fromEp}〜${toEp}話）もう配信されてるよ。まだ${curr}話で止まってるけど、もう見た？`;
    }
    return `ねえ、**${title}**の第${toEp}話もう配信されてしばらく経つよ。まだ${curr}話のままだけど、見た？`;
  }
  if (lang === "es") {
    if (multi) {
      return `Oye, ya salieron ${params.missedCount} episodios nuevos de **${title}** (Ep ${fromEp}–${toEp}). Sigues en el episodio ${curr}. ¿Ya te pusiste al día?`;
    }
    return `¡Oye! El episodio ${toEp} de **${title}** lleva rato disponible. Sigues en el episodio ${curr}. ¿Ya lo viste?`;
  }
  // English (default) — natural Yuki voice
  if (multi) {
    return spicy
      ? `Hey—${params.missedCount} new episodes of **${title}** (Ep ${fromEp}–${toEp}) have been out for a while. You're still stuck at episode ${curr}. Caught up yet?`
      : `Hey! ${params.missedCount} new episodes of **${title}** (Ep ${fromEp}–${toEp}) have been available for a while. You're still at episode ${curr}. Have you caught up yet?`;
  }
  return spicy
    ? `Hey—episode ${toEp} of **${title}** has been out for a while now, and you're still at episode ${curr}. Watched it yet?`
    : `Hey! A new episode of **${title}** has been available for a while. You're still at episode ${curr}. Have you watched episode ${toEp} yet?`;
}

export function formatYukiVerificationDm(code: string, username: string): string {
  const safeUser = String(username || "there").replace(/[*_~`]/g, "").slice(0, 48);
  return [
    `Hey ${safeUser}! You asked to link this Discord account to your **Anime Universe** profile so I can send your episode reminders here.`,
    ``,
    `Your one-time verification code: **${code}**`,
    ``,
    `Enter it in **Account Settings** on Anime Universe. It expires in **5 minutes** and only works once.`,
    `If you didn't ask for this, just ignore it—I won't link anything.`,
  ].join("\n");
}

export function formatYukiInteractionReply(params: {
  action: "confirm_prompt" | "completed" | "acknowledged" | "cancelled" | "already_updated";
  animeTitle: string;
  targetEpisode: number;
  currentProgress?: number;
  autoCompleted?: boolean;
  language?: string | null;
}): string {
  const title = String(params.animeTitle || "this anime").slice(0, 140);
  const ep = Math.max(0, Math.floor(params.targetEpisode));
  const lang = normLang(params.language);

  if (params.action === "confirm_prompt") {
    if (lang === "hinglish") {
      return `Confirm kar do: **${title}** ko episode **${ep}** tak mark kar doon?`;
    }
    return `Just to be sure—update **${title}** in your Anime Universe library to **Episode ${ep}**?`;
  }
  if (params.action === "cancelled") {
    return lang === "hinglish"
      ? `Theek hai, **${title}** ko abhi touch nahi kiya.`
      : `Got it, I left **${title}** untouched for now.`;
  }
  if (params.action === "already_updated") {
    const curr = Math.max(0, Math.floor(params.currentProgress ?? ep));
    return lang === "hinglish"
      ? `Oh, tum already **${title}** ke episode **${curr}** pe ho! Reminder band kar diya.`
      : `Oh, nice—you're already at **Episode ${curr}** of **${title}**! I've closed this reminder.`;
  }
  if (params.action === "acknowledged") {
    if (lang === "hinglish") {
      return `Koi baat nahi, **${title}** ke liye abhi dobara tang nahi karungi.`;
    }
    if (lang === "ja") {
      return `了解、**${title}**はしばらくそっとしておくね。`;
    }
    if (lang === "es") {
      return `Entendido, no te molestaré de nuevo con **${title}** por un rato.`;
    }
    return `No rush—I won't nudge you about **${title}** again for a bit.`;
  }
  // completed
  if (params.autoCompleted) {
    return lang === "hinglish"
      ? `Updated! **${title}** episode **${ep}** save ho gaya aur series **Completed** mark ho gayi. Nice!`
      : `Updated **${title}** to **Episode ${ep}**—and marked it **Completed**! Nice work.`;
  }
  return lang === "hinglish"
    ? `Done! **${title}** ko episode **${ep}** pe update kar diya.`
    : `Done! I updated **${title}** to **Episode ${ep}** in your Anime Universe library.`;
}

// ── Discord Button Component Builders ────────────────────────────────────────

export function buildReminderActionRows(reminderId: string, targetEpisode: number) {
  return [
    {
      type: 1, // ActionRow
      components: [
        {
          type: 2, // Button
          style: 3, // Success (green)
          label: "Yes, watched",
          custom_id: `yuki_rem_yes:${reminderId}:${targetEpisode}`,
        },
        {
          type: 2, // Button
          style: 2, // Secondary (gray)
          label: "Not yet",
          custom_id: `yuki_rem_no:${reminderId}`,
        },
      ],
    },
  ];
}

export function buildConfirmActionRows(reminderId: string, targetEpisode: number) {
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: `Confirm Ep ${targetEpisode}`,
          custom_id: `yuki_rem_confirm:${reminderId}:${targetEpisode}`,
        },
        {
          type: 2,
          style: 4, // Danger/muted cancel
          label: "Cancel",
          custom_id: `yuki_rem_cancel:${reminderId}`,
        },
      ],
    },
  ];
}

// ── Discord REST Helpers (Uses Yuki's Dedicated Bot Token ONLY) ──────────────

export interface DiscordDmResult {
  ok: boolean;
  channelId?: string;
  messageId?: string;
  dmsClosed?: boolean;
  status?: number;
  error?: string;
}

export function getYukiDiscordBotToken(): string {
  return (Deno.env.get("YUKI_DISCORD_BOT_TOKEN") ?? "").trim().replace(/^Bot\s+/i, "");
}

export async function discordBotRequest(
  botToken: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bot ${botToken}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10_000);
  try {
    return await fetch(`${DISCORD_API_BASE}${path}`, {
      ...init,
      headers,
      signal: ac.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDiscordUserById(
  botToken: string,
  discordUserId: string,
): Promise<{ id: string; username: string; display_name: string; avatar_url: string | null } | null> {
  if (!isValidDiscordSnowflake(discordUserId)) return null;
  const resp = await discordBotRequest(botToken, `/users/${encodeURIComponent(discordUserId)}`);
  if (!resp.ok) return null;
  const u = await resp.json().catch(() => null);
  if (!u?.id) return null;
  const avatarUrl = u.avatar
    ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
    : null;
  return {
    id: String(u.id),
    username: String(u.username || ""),
    display_name: String(u.global_name || u.username || ""),
    avatar_url: avatarUrl,
  };
}

/**
 * Searches Discord members ONLY inside guilds that Yuki's bot can access.
 * Discord does not allow global user search by username.
 */
export async function searchSharedGuildMembers(
  botToken: string,
  query: string,
  limit = 8,
): Promise<{
  members: Array<{
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
    guild_name: string;
  }>;
  guildCount: number;
  note?: string;
}> {
  const clean = String(query || "").trim().replace(/^@+/, "").slice(0, 64);
  if (!clean) return { members: [], guildCount: 0 };

  const guildsResp = await discordBotRequest(botToken, "/users/@me/guilds?limit=25");
  if (!guildsResp.ok) {
    return {
      members: [],
      guildCount: 0,
      note: "Could not read shared servers from Discord.",
    };
  }
  const guilds = (await guildsResp.json().catch(() => [])) as Array<{ id: string; name?: string }>;
  if (!Array.isArray(guilds) || !guilds.length) {
    return {
      members: [],
      guildCount: 0,
      note: "Yuki's Discord bot isn't in any shared servers yet. Paste your Discord User ID directly after inviting her.",
    };
  }

  const seen = new Set<string>();
  const results: Array<{
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
    guild_name: string;
  }> = [];

  for (const g of guilds.slice(0, 10)) {
    if (results.length >= limit) break;
    if (!isValidDiscordSnowflake(String(g.id))) continue;
    const sr = await discordBotRequest(
      botToken,
      `/guilds/${encodeURIComponent(String(g.id))}/members/search?query=${encodeURIComponent(clean)}&limit=${limit}`,
    );
    if (!sr.ok) continue;
    const list = (await sr.json().catch(() => [])) as Array<{
      nick?: string | null;
      user?: { id?: string; username?: string; global_name?: string; avatar?: string; bot?: boolean };
    }>;
    if (!Array.isArray(list)) continue;
    for (const m of list) {
      const u = m?.user;
      if (!u?.id || u.bot || seen.has(u.id)) continue;
      seen.add(u.id);
      results.push({
        id: String(u.id),
        username: String(u.username || ""),
        display_name: String(m.nick || u.global_name || u.username || ""),
        avatar_url: u.avatar
          ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
          : null,
        guild_name: String(g.name || "Shared Server"),
      });
      if (results.length >= limit) break;
    }
  }

  return {
    members: results,
    guildCount: guilds.length,
    ...(results.length === 0
      ? {
          note: "Only members inside servers shared with Yuki's bot can be searched. You can also paste your Discord User ID directly.",
        }
      : {}),
  };
}

export async function sendDiscordDm(
  botToken: string,
  discordUserId: string,
  payload: { content: string; components?: unknown[] },
): Promise<DiscordDmResult> {
  if (!botToken) return { ok: false, error: "YUKI_DISCORD_BOT_TOKEN is missing." };
  if (!isValidDiscordSnowflake(discordUserId)) return { ok: false, error: "Invalid Discord user ID." };

  const chResp = await discordBotRequest(botToken, "/users/@me/channels", {
    method: "POST",
    body: JSON.stringify({ recipient_id: discordUserId }),
  });
  const chData = await chResp.json().catch(() => null);
  if (!chResp.ok || !chData?.id) {
    const code = Number(chData?.code || 0);
    const dmsClosed = code === 50007 || code === 50278 || chResp.status === 403;
    return {
      ok: false,
      status: chResp.status,
      dmsClosed,
      error: dmsClosed
        ? "Cannot send DM. Allow DMs from server members and make sure you share a server with Yuki."
        : String(chData?.message || `Failed to open Discord DM (${chResp.status}).`),
    };
  }

  const msgResp = await discordBotRequest(
    botToken,
    `/channels/${encodeURIComponent(String(chData.id))}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        content: payload.content,
        ...(payload.components ? { components: payload.components } : {}),
        allowed_mentions: { parse: [] },
      }),
    },
  );
  const msgData = await msgResp.json().catch(() => null);
  if (!msgResp.ok || !msgData?.id) {
    const code = Number(msgData?.code || 0);
    const dmsClosed = code === 50007 || code === 50278 || msgResp.status === 403;
    return {
      ok: false,
      status: msgResp.status,
      dmsClosed,
      error: dmsClosed
        ? "Your Discord DMs are closed to Yuki's bot. Enable DMs from shared servers to receive reminders."
        : String(msgData?.message || `Failed to send Discord DM (${msgResp.status}).`),
    };
  }

  return {
    ok: true,
    channelId: String(chData.id),
    messageId: String(msgData.id),
  };
}

// ── Shared Library Progress Update (Mirrors public.update_episode_progress) ──

// deno-lint-ignore no-explicit-any
export async function applySharedLibraryProgressUpdate(admin: any, userId: string, animeId: number, targetEpisode: number): Promise<{
  ok: boolean;
  episodeProgress?: number;
  totalEpisodes?: number | null;
  status?: string;
  autoCompleted?: boolean;
  alreadyAtOrPast?: boolean;
  error?: string;
}> {
  const safeTarget = Math.floor(Number(targetEpisode));
  if (!Number.isFinite(safeTarget) || safeTarget < 0) {
    return { ok: false, error: "Invalid episode number." };
  }

  const [{ data: animeRow }, { data: existingRow }] = await Promise.all([
    admin.from("anime").select("anilist_id,status,episodes").eq("anilist_id", animeId).maybeSingle(),
    admin.from("user_anime").select("*").eq("user_id", userId).eq("anime_id", animeId).maybeSingle(),
  ]);

  if (!existingRow) {
    return { ok: false, error: "This anime is no longer in your library." };
  }

  const currentProgress = Math.max(0, Math.floor(Number(existingRow.episode_progress) || 0));
  if (currentProgress >= safeTarget) {
    return {
      ok: true,
      episodeProgress: currentProgress,
      totalEpisodes: existingRow.total_episodes ?? animeRow?.episodes ?? null,
      status: String(existingRow.status || "watching"),
      autoCompleted: false,
      alreadyAtOrPast: true,
    };
  }

  const knownTotalRaw = Number(existingRow.total_episodes || animeRow?.episodes || 0);
  const knownTotal = knownTotalRaw > 0 ? Math.floor(knownTotalRaw) : null;
  const clampedEp = knownTotal ? Math.min(safeTarget, knownTotal) : safeTarget;

  const officialStatus = String(animeRow?.status || "").trim().toUpperCase();
  const isOfficialFinished = OFFICIAL_FINISHED_STATUSES.has(officialStatus);
  const autoCompleted = Boolean(isOfficialFinished && knownTotal && knownTotal > 0 && clampedEp >= knownTotal);

  let nextStatus = String(existingRow.status || "watching");
  if (autoCompleted && nextStatus !== "dropped") {
    nextStatus = "completed";
  }

  const { data: updated, error: updErr } = await admin
    .from("user_anime")
    .update({
      episode_progress: clampedEp,
      ...(knownTotal ? { total_episodes: knownTotal } : {}),
      status: nextStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("anime_id", animeId)
    .select("episode_progress,total_episodes,status")
    .single();

  if (updErr) {
    return { ok: false, error: updErr.message || "Failed to update library." };
  }

  if (autoCompleted) {
    await admin.from("home_tracking").delete().eq("user_id", userId).eq("anime_id", animeId);
  }

  return {
    ok: true,
    episodeProgress: updated.episode_progress,
    totalEpisodes: updated.total_episodes,
    status: updated.status,
    autoCompleted,
    alreadyAtOrPast: false,
  };
}

// ── Fallback Notification Helper (Reuses Existing public.notifications) ──────

// deno-lint-ignore no-explicit-any
export async function insertFallbackNotification(admin: any, params: {
  userId: string;
  animeId: number;
  animeTitle: string;
  fromEpisode: number;
  toEpisode: number;
  message: string;
  dedupeKey: string;
}): Promise<boolean> {
  try {
    const { data: nSettings } = await admin
      .from("user_notification_settings")
      .select("master_enabled,reminders_enabled")
      .eq("user_id", params.userId)
      .maybeSingle();

    if (nSettings && (nSettings.master_enabled === false || nSettings.reminders_enabled === false)) {
      return false;
    }

    const { error } = await admin.from("notifications").upsert(
      {
        user_id: params.userId,
        sender_user_id: null,
        title: `Yuki Reminder: ${params.animeTitle}`.slice(0, 200),
        message: params.message.replace(/\*\*/g, "").slice(0, 2000),
        type: "reminder",
        is_read: false,
        metadata: {
          source: "yuki_discord_fallback",
          anime_id: params.animeId,
          from_episode: params.fromEpisode,
          to_episode: params.toEpisode,
        },
        dedupe_key: params.dedupeKey,
      },
      { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
    );
    return !error;
  } catch {
    return false;
  }
}

// ── Shared AniList Confirmed Airing Schedule Fetcher (Batched, Not Per-User) ─

export interface AniListBatchMedia {
  id: number;
  status: string | null;
  episodes: number | null;
  title?: { english?: string | null; romaji?: string | null };
  airingSchedule?: {
    pageInfo?: { hasNextPage?: boolean | null };
    nodes?: Array<{ episode?: number | null; airingAt?: number | null }>;
  };
}

export async function fetchConfirmedReleasesBatch(
  animeIds: number[],
): Promise<AniListBatchMedia[]> {
  const uniqueIds = Array.from(
    new Set(animeIds.map((n) => Math.floor(Number(n))).filter((n) => n > 0)),
  );
  if (!uniqueIds.length) return [];

  const query = `
    query ($ids: [Int], $page: Int) {
      Page(page: $page, perPage: 50) {
        media(id_in: $ids, type: ANIME) {
          id
          status
          episodes
          title { english romaji }
          airingSchedule(notYetAired: false, page: 1, perPage: 50) {
            pageInfo { hasNextPage }
            nodes {
              episode
              airingAt
            }
          }
        }
      }
    }
  `;

  const results: AniListBatchMedia[] = [];
  for (let i = 0; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12_000);
    try {
      const resp = await fetch(ANILIST_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query, variables: { ids: chunk, page: 1 } }),
        signal: ac.signal,
      });
      if (!resp.ok) continue;
      const json = await resp.json().catch(() => null);
      const media = json?.data?.Page?.media;
      if (Array.isArray(media)) results.push(...media);
    } catch {
      // Skip chunk cleanly; never fabricate uncertain release dates
    } finally {
      clearTimeout(timer);
    }
  }

  // Long-running anime (>50 aired episodes) exceed page 1 of media.airingSchedule.
  // Fetch the latest 50 confirmed aired episodes per show using TIME_DESC aliases.
  const longRunningIds = results
    .filter((m) => Boolean(m?.airingSchedule?.pageInfo?.hasNextPage))
    .map((m) => m.id);

  if (longRunningIds.length > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    const byId = new Map(results.map((m) => [m.id, m]));
    for (let i = 0; i < longRunningIds.length; i += 10) {
      const group = longRunningIds.slice(i, i + 10);
      const aliasBlocks = group
        .map(
          (id) =>
            `m_${id}: Page(page: 1, perPage: 50) { airingSchedules(mediaId: ${id}, notYetAired: false, airingAt_lesser: $now, sort: TIME_DESC) { episode airingAt } }`,
        )
        .join("\n");
      const tailQuery = `query ($now: Int) {\n${aliasBlocks}\n}`;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 12_000);
      try {
        const resp = await fetch(ANILIST_API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ query: tailQuery, variables: { now: nowSec } }),
          signal: ac.signal,
        });
        if (!resp.ok) continue;
        const json = await resp.json().catch(() => null);
        const data = json?.data;
        if (!data || typeof data !== "object") continue;
        for (const id of group) {
          const target = byId.get(id);
          const latestNodes = data[`m_${id}`]?.airingSchedules;
          if (!target || !Array.isArray(latestNodes) || !latestNodes.length) continue;
          const merged = new Map<number, { episode: number; airingAt: number }>();
          for (const n of [...(target.airingSchedule?.nodes || []), ...latestNodes]) {
            const ep = Math.floor(Number(n?.episode || 0));
            const at = Number(n?.airingAt || 0);
            if (ep > 0 && Number.isFinite(at) && at > 0) {
              merged.set(ep, { episode: ep, airingAt: at });
            }
          }
          target.airingSchedule = {
            ...target.airingSchedule,
            nodes: Array.from(merged.values()).sort((a, b) => a.episode - b.episode),
          };
        }
      } catch {
        // Keep page 1 nodes cleanly if tail fetch fails transiently
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return results;
}
