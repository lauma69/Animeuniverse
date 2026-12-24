// ============================================================================
// YUKI DISCORD CORE — Shared helpers for Yuki's Discord Edge Functions
// Single shared Yuki personality, security primitives, release confirmation,
// quiet-hours checks, and library update / fallback notification helpers.
// Does NOT create a second Gemini AI configuration or separate memory system.
// ============================================================================

export const DISCORD_API_BASE = "https://discord.com/api/v10";
export const ANILIST_API_URL = "https://graphql.anilist.co";

export const RELEASE_CONFIRM_DELAY_MS = 24 * 60 * 60 * 1000; // 24 hours default
export const WEEKLY_RELEASE_BUFFER_MS = 60 * 60 * 1000; // 1 hour confirmation buffer for weekly job
export const VERIFICATION_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_VERIFICATION_ATTEMPTS = 5;
export const REMINDER_COOLDOWN_MS = 72 * 60 * 60 * 1000; // 72h after "Not yet"
export const SENT_UNANSWERED_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days if unanswered

export const DISCORD_COMPONENTS_V2_FLAG = 1 << 15; // 32768
export const YUKI_REMINDER_ACCENT_COLOR = 0xc084fc; // Soft lavender/purple accent matching approved design
export const DEFAULT_ANIME_UNIVERSE_SITE = "https://animeuniverse.pages.dev";
export const WEEKLY_REMINDER_DEFAULT_DAY = 0; // Sunday (legacy fallback)
export const WEEKLY_REMINDER_DEFAULT_HOUR = 18; // Legacy fallback
export const REMINDER_DEFAULT_TIMEZONE = "Asia/Kolkata"; // IST
export const DAILY_REMINDER_DEFAULT_HOUR = 0; // 12:00 AM
export const DAILY_REMINDER_DEFAULT_MINUTE = 1; // 12:01 AM
export const FINISHED_REMINDER_DEFAULT_DAY = 0; // Sunday (0 = Sun ... 6 = Sat)
export const FINISHED_REMINDER_DEFAULT_HOUR = 0; // 12:00 AM
export const FINISHED_REMINDER_DEFAULT_MINUTE = 1; // 12:01 AM

export const SUPPORTED_MONITOR_STATUSES = new Set(["watching", "rewatching"]);
export const EXCLUDED_HOME_LIBRARY_STATUSES = new Set(["plan_to_watch", "completed", "on_hold", "dropped"]);
const OFFICIAL_FINISHED_STATUSES = new Set(["FINISHED", "FINISHED_AIRING", "COMPLETED"]);

export function isFinishedAnimeStatus(raw?: string | null): boolean {
  return OFFICIAL_FINISHED_STATUSES.has(String(raw || "").trim().toUpperCase());
}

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

export interface LocalTimezoneParts {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  hour: number;
  weekKey: string; // ISO-8601 week key in local timezone, e.g. "2026-W52"
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getLocalDatePartsInTimezone(date: Date, timezone: string): LocalTimezoneParts {
  const tz = validateIanaTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const year = parseInt(pick("year"), 10) || date.getUTCFullYear();
  const month = parseInt(pick("month"), 10) || (date.getUTCMonth() + 1);
  const day = parseInt(pick("day"), 10) || date.getUTCDate();
  const rawHour = parseInt(pick("hour"), 10);
  const hour = Number.isFinite(rawHour) ? (rawHour === 24 ? 0 : rawHour % 24) : date.getUTCHours();
  const weekday = WEEKDAY_MAP[pick("weekday")] ?? date.getUTCDay();

  // Compute ISO-8601 week number from the local calendar date (independent of server timezone)
  const utcRef = new Date(Date.UTC(year, month - 1, day));
  const isoDay = utcRef.getUTCDay() || 7; // Mon=1 .. Sun=7
  utcRef.setUTCDate(utcRef.getUTCDate() + 4 - isoDay);
  const isoYear = utcRef.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNum = Math.ceil((((utcRef.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  const weekKey = `${isoYear}-W${String(weekNum).padStart(2, "0")}`;

  return { year, month, day, weekday, hour, weekKey };
}

/**
 * Returns true when `date` falls inside the user's single weekly reminder slot
 * in their own timezone (default: Sunday 18:00–23:59 local time; deduped by weekKey).
 */
export function isUserWeeklyReminderDue(
  date: Date,
  timezone: string,
  targetWeekday = WEEKLY_REMINDER_DEFAULT_DAY,
  targetHour = WEEKLY_REMINDER_DEFAULT_HOUR,
): { due: boolean; parts: LocalTimezoneParts } {
  const parts = getLocalDatePartsInTimezone(date, timezone);
  const safeDay = Number.isInteger(targetWeekday) && targetWeekday >= 0 && targetWeekday <= 6
    ? targetWeekday
    : WEEKLY_REMINDER_DEFAULT_DAY;
  const safeHour = Number.isInteger(targetHour) && targetHour >= 0 && targetHour <= 23
    ? targetHour
    : WEEKLY_REMINDER_DEFAULT_HOUR;
  return {
    due: parts.weekday === safeDay && parts.hour >= safeHour,
    parts,
  };
}

export function buildAnimeUniverseDetailUrl(baseUrl: string | undefined | null, animeId: number): string {
  const cleanBase = String(baseUrl || DEFAULT_ANIME_UNIVERSE_SITE).trim().replace(/\/+$/, "");
  const validBase = /^https?:\/\//i.test(cleanBase) ? cleanBase : DEFAULT_ANIME_UNIVERSE_SITE;
  const safeId = Math.max(0, Math.floor(Number(animeId) || 0));
  if (safeId <= 0) return validBase;
  try {
    const url = new URL(validBase);
    url.searchParams.set("anime", String(safeId));
    return url.toString();
  } catch {
    return `${DEFAULT_ANIME_UNIVERSE_SITE}/?anime=${encodeURIComponent(String(safeId))}`;
  }
}

export function getLocalDateKeyInTimezone(date: Date, timezone: string): string {
  const tz = validateIanaTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const year = pick("year") || String(date.getUTCFullYear());
  const month = pick("month").padStart(2, "0");
  const day = pick("day").padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns true when `date` falls inside the daily 12:01 AM delivery window
 * in the user's timezone (default: 00:01–00:59 local time, e.g. 12:01 AM IST).
 */
export function isDailyReminderWindowDue(
  date: Date,
  timezone: string,
  targetHour = DAILY_REMINDER_DEFAULT_HOUR,
  targetMinute = DAILY_REMINDER_DEFAULT_MINUTE,
): { due: boolean; parts: LocalTimezoneParts; minute: number; dateKey: string } {
  const tz = validateIanaTimezone(timezone);
  const parts = getLocalDatePartsInTimezone(date, tz);
  const mParts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const rawMin = parseInt(mParts.find((p) => p.type === "minute")?.value ?? "0", 10);
  const minute = Number.isFinite(rawMin) ? rawMin % 60 : date.getUTCMinutes();
  const safeHour = Number.isInteger(targetHour) && targetHour >= 0 && targetHour <= 23
    ? targetHour
    : DAILY_REMINDER_DEFAULT_HOUR;
  const safeMin = Number.isInteger(targetMinute) && targetMinute >= 0 && targetMinute <= 59
    ? targetMinute
    : DAILY_REMINDER_DEFAULT_MINUTE;
  const dateKey = getLocalDateKeyInTimezone(date, tz);
  return {
    due: parts.hour === safeHour && minute >= safeMin,
    parts,
    minute,
    dateKey,
  };
}

/**
 * Selects confirmed past episodes strictly greater than currentProgress whose
 * local release calendar date is at least 1 day before `now` (e.g. released Mon -> eligible Tue 12:01 AM IST).
 */
export function computeEligibleDayAfterReleases(
  releases: ConfirmedRelease[],
  currentProgress: number,
  now: Date,
  timezone: string,
): MissedEpisodePlan | null {
  const safeProgress = Math.max(0, Math.floor(Number(currentProgress) || 0));
  const nowMs = now.getTime();
  const todayKey = getLocalDateKeyInTimezone(now, timezone);

  const eligible = (releases || [])
    .filter((r) => {
      const ep = Math.floor(Number(r?.episode_number) || 0);
      if (ep <= safeProgress) return false;
      const airedMs = Date.parse(String(r?.aired_at || ""));
      if (!Number.isFinite(airedMs) || airedMs > nowMs) return false;
      const airedKey = getLocalDateKeyInTimezone(new Date(airedMs), timezone);
      return airedKey < todayKey;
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

/**
 * Returns true when `date` falls inside the user's finished-anime weekly reminder slot
 * (default: Sunday 12:01 AM IST / 00:01–00:59 in user's timezone; customizable via Yuki chat).
 */
export function isFinishedReminderWindowDue(
  date: Date,
  timezone: string,
  targetDay = FINISHED_REMINDER_DEFAULT_DAY,
  targetHour = FINISHED_REMINDER_DEFAULT_HOUR,
  targetMinute = FINISHED_REMINDER_DEFAULT_MINUTE,
): { due: boolean; parts: LocalTimezoneParts; minute: number } {
  const tz = validateIanaTimezone(timezone);
  const parts = getLocalDatePartsInTimezone(date, tz);
  const mParts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const rawMin = parseInt(mParts.find((p) => p.type === "minute")?.value ?? "0", 10);
  const minute = Number.isFinite(rawMin) ? rawMin % 60 : date.getUTCMinutes();
  const safeDay = Number.isInteger(targetDay) && targetDay >= 0 && targetDay <= 6
    ? targetDay
    : FINISHED_REMINDER_DEFAULT_DAY;
  const safeHour = Number.isInteger(targetHour) && targetHour >= 0 && targetHour <= 23
    ? targetHour
    : FINISHED_REMINDER_DEFAULT_HOUR;
  const safeMin = Number.isInteger(targetMinute) && targetMinute >= 0 && targetMinute <= 59
    ? targetMinute
    : FINISHED_REMINDER_DEFAULT_MINUTE;
  return {
    due: parts.weekday === safeDay && parts.hour === safeHour && minute >= safeMin,
    parts,
    minute,
  };
}

/** Computes remaining unwatched episodes for a FINISHED anime (works even without airingSchedule). */
export function computeEligibleFinishedEpisodes(
  totalEpisodes: number | null | undefined,
  currentProgress: number,
): MissedEpisodePlan | null {
  const safeTotal = Math.floor(Number(totalEpisodes) || 0);
  const safeProgress = Math.max(0, Math.floor(Number(currentProgress) || 0));
  if (safeTotal <= 0 || safeProgress >= safeTotal) return null;
  const fromEpisode = safeProgress + 1;
  const toEpisode = safeTotal;
  const count = Math.min(toEpisode - fromEpisode + 1, 2000);
  return {
    fromEpisode,
    toEpisode,
    episodes: Array.from({ length: count }, (_, i) => fromEpisode + i),
    latestAiredAt: "",
  };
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

export function getYukiReminderCatchupLine(language?: string | null, intensity?: string | null): string {
  const lang = normLang(language);
  const spicy = String(intensity || "classic").toLowerCase() === "spicy";
  if (lang === "hinglish") return spicy ? "Arre! Abhi tak nahi dekha?" : "Arre! Catch up karne ka time hai.";
  if (lang === "hi") return "अरे! अब आगे देखने का समय है।";
  if (lang === "ja") return "おい！そろそろ追いつく時間だよ。";
  if (lang === "es") return "¡Oye! Hora de ponerse al día.";
  return spicy ? "Oi! Still haven't caught up?" : "Oi! Time to catch up.";
}

export interface CompactPosterReminderCardInput {
  animeId: number;
  animeTitle: string;
  posterUrl?: string | null;
  currentProgress: number;
  totalEpisodes?: number | null;
  fromEpisode: number;
  toEpisode: number;
  missedCount: number;
  detailUrl: string;
  language?: string | null;
  intensity?: string | null;
}

function formatEpisodeBehindLines(input: CompactPosterReminderCardInput) {
  const fromEp = Math.max(1, Math.floor(input.fromEpisode));
  const toEp = Math.max(fromEp, Math.floor(input.toEpisode));
  const missed = Math.max(1, Math.floor(input.missedCount || (toEp - fromEp + 1)));
  const progress = Math.max(0, Math.floor(input.currentProgress));
  const totalRaw = Number(input.totalEpisodes || 0);
  const totalText = Number.isFinite(totalRaw) && totalRaw > 0 ? `${Math.floor(totalRaw)}` : "";
  const epLabel = toEp > fromEp ? `Episodes ${fromEp}–${toEp}` : `Episode ${toEp}`;
  const progressLabel = totalText ? `Progress ${progress}/${totalText}` : `Progress ${progress}`;
  const behindLabel = missed === 1 ? "1 episode behind" : `${missed} episodes behind`;
  return {
    catchupLine: getYukiReminderCatchupLine(input.language, input.intensity),
    metaLine: `${epLabel} · ${progressLabel}`,
    behindLabel,
  };
}

/**
 * Approved compact poster Discord card (Components V2 Container + Section Thumbnail
 * + full-width "Update progress ↗" Link button opening the exact anime detail page).
 */
export function buildYukiCompactPosterCardV2(input: CompactPosterReminderCardInput): Record<string, unknown> {
  const safeTitle = String(input.animeTitle || "Anime").trim().slice(0, 140);
  const posterUrl = input.posterUrl && /^https:\/\//i.test(input.posterUrl.trim())
    ? input.posterUrl.trim()
    : null;
  const { catchupLine, metaLine, behindLabel } = formatEpisodeBehindLines(input);
  const textContent = [
    "-# **YUKI REMINDER**",
    `*${catchupLine}*`,
    `## ${safeTitle}`,
    metaLine,
    behindLabel,
  ].join("\n");

  const containerChildren: Array<Record<string, unknown>> = [
    posterUrl
      ? {
          type: 9, // Section (text beside compact vertical poster thumbnail)
          components: [{ type: 10, content: textContent }],
          accessory: {
            type: 11, // Thumbnail
            media: { url: posterUrl },
            description: `${safeTitle} poster`,
          },
        }
      : { type: 10, content: textContent },
    {
      type: 1, // ActionRow with full-width Link button
      components: [
        {
          type: 2,
          style: 5, // Link button -> opens exact anime detail page
          label: "Update progress ↗",
          url: input.detailUrl,
        },
      ],
    },
  ];

  return {
    flags: DISCORD_COMPONENTS_V2_FLAG,
    allowed_mentions: { parse: [] },
    components: [
      {
        type: 17, // Container (dark rounded card with purple accent border)
        accent_color: YUKI_REMINDER_ACCENT_COLOR,
        components: containerChildren,
      },
    ],
  };
}

/** Classic embed fallback matching the same compact poster layout and link button. */
export function buildYukiCompactPosterEmbedFallback(input: CompactPosterReminderCardInput): Record<string, unknown> {
  const safeTitle = String(input.animeTitle || "Anime").trim().slice(0, 140);
  const posterUrl = input.posterUrl && /^https:\/\//i.test(input.posterUrl.trim())
    ? input.posterUrl.trim()
    : null;
  const { catchupLine, metaLine, behindLabel } = formatEpisodeBehindLines(input);

  const embed: Record<string, unknown> = {
    color: YUKI_REMINDER_ACCENT_COLOR,
    author: { name: "YUKI REMINDER" },
    title: safeTitle,
    url: input.detailUrl,
    description: [`*${catchupLine}*`, "", metaLine, behindLabel].join("\n"),
  };
  if (posterUrl) {
    embed.thumbnail = { url: posterUrl };
  }

  return {
    allowed_mentions: { parse: [] },
    embeds: [embed],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: "Update progress ↗",
            url: input.detailUrl,
          },
        ],
      },
    ],
  };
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
  limit = 10,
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
  const clean = String(query || "").trim().replace(/^@+/, "").replace(/#\d{1,4}$/, "").slice(0, 64);
  if (!clean) return { members: [], guildCount: 0 };
  const cleanLower = clean.toLowerCase();

  const guildsResp = await discordBotRequest(botToken, "/users/@me/guilds?limit=50");
  if (!guildsResp.ok) {
    return {
      members: [],
      guildCount: 0,
      note: "Could not read shared servers from Discord right now.",
    };
  }
  const guilds = (await guildsResp.json().catch(() => [])) as Array<{ id: string; name?: string }>;
  if (!Array.isArray(guilds) || !guilds.length) {
    return {
      members: [],
      guildCount: 0,
      note: "Yuki's Discord bot isn't in any shared servers yet. Paste your numeric Discord User ID instead.",
    };
  }

  type GuildMemberRaw = {
    nick?: string | null;
    user?: { id?: string; username?: string; global_name?: string; avatar?: string; bot?: boolean };
  };

  const seen = new Set<string>();
  const results: Array<{
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
    guild_name: string;
    score: number;
  }> = [];

  const scoreMember = (m: GuildMemberRaw): number => {
    const u = m?.user;
    if (!u) return -1;
    const uname = String(u.username || "").toLowerCase();
    const gname = String(u.global_name || "").toLowerCase();
    const nick = String(m.nick || "").toLowerCase();
    if (uname === cleanLower || gname === cleanLower || nick === cleanLower) return 100;
    if (uname.startsWith(cleanLower) || gname.startsWith(cleanLower) || nick.startsWith(cleanLower)) return 70;
    if (uname.includes(cleanLower) || gname.includes(cleanLower) || nick.includes(cleanLower)) return 40;
    return -1;
  };

  const pushMatch = (m: GuildMemberRaw, guildName: string, minScore = 1) => {
    const u = m?.user;
    if (!u?.id || u.bot || seen.has(u.id)) return;
    const score = scoreMember(m);
    if (score < minScore) return;
    seen.add(u.id);
    results.push({
      id: String(u.id),
      username: String(u.username || ""),
      display_name: String(m.nick || u.global_name || u.username || ""),
      avatar_url: u.avatar
        ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
        : null,
      guild_name: guildName,
      score,
    });
  };

  const validGuilds = guilds.filter((g) => isValidDiscordSnowflake(String(g.id))).slice(0, 30);

  // Search guilds in parallel batches of 5 (fast + covers far more than 10 servers)
  for (let i = 0; i < validGuilds.length && results.length < limit * 2; i += 5) {
    const batch = validGuilds.slice(i, i + 5);
    await Promise.all(
      batch.map(async (g) => {
        const gId = String(g.id);
        const gName = String(g.name || "Shared Server");
        try {
          // 1) Fast Discord prefix search
          const sr = await discordBotRequest(
            botToken,
            `/guilds/${encodeURIComponent(gId)}/members/search?query=${encodeURIComponent(clean)}&limit=${Math.max(limit, 10)}`,
          );
          if (sr.ok) {
            const list = (await sr.json().catch(() => [])) as GuildMemberRaw[];
            if (Array.isArray(list)) {
              for (const m of list) pushMatch(m, gName, 0);
            }
          }

          // 2) Fallback substring scan when prefix search returns nothing
          //    (helps users who type part of their display name or middle of username)
          if (results.length < limit) {
            const lr = await discordBotRequest(
              botToken,
              `/guilds/${encodeURIComponent(gId)}/members?limit=100`,
            );
            if (lr.ok) {
              const all = (await lr.json().catch(() => [])) as GuildMemberRaw[];
              if (Array.isArray(all)) {
                for (const m of all) pushMatch(m, gName, 40);
              }
            }
          }
        } catch {
          // Skip unavailable guild cleanly
        }
      }),
    );
  }

  results.sort((a, b) => b.score - a.score || a.display_name.localeCompare(b.display_name));
  const finalMembers = results.slice(0, limit).map(({ score: _score, ...rest }) => rest);

  return {
    members: finalMembers,
    guildCount: guilds.length,
    ...(finalMembers.length === 0
      ? {
          note: `Searched ${validGuilds.length} shared server${validGuilds.length === 1 ? "" : "s"}. If you're not listed, paste your numeric Discord User ID directly (Developer Mode → Copy User ID).`,
        }
      : {}),
  };
}

export async function sendDiscordDm(
  botToken: string,
  discordUserId: string,
  payload: Record<string, unknown>,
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
        ...payload,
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

/** Sends the approved compact poster card via Components V2, falling back to classic embed on 4xx. */
export async function sendDiscordReminderCardDm(
  botToken: string,
  discordUserId: string,
  input: CompactPosterReminderCardInput,
): Promise<DiscordDmResult> {
  const first = await sendDiscordDm(botToken, discordUserId, buildYukiCompactPosterCardV2(input));
  if (first.ok || first.dmsClosed) return first;
  if (first.status && first.status >= 400 && first.status < 500) {
    return await sendDiscordDm(botToken, discordUserId, buildYukiCompactPosterEmbedFallback(input));
  }
  return first;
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

    // Check existing row first because idx_notifications_user_dedupe is a partial unique index
    // (WHERE dedupe_key IS NOT NULL), which PostgREST upsert onConflict cannot target directly (42P10).
    const { data: existing } = await admin
      .from("notifications")
      .select("id")
      .eq("user_id", params.userId)
      .eq("dedupe_key", params.dedupeKey)
      .maybeSingle();

    if (existing?.id) return true;

    const { error } = await admin.from("notifications").insert({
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
    });
    if (!error) return true;
    return String(error.code || "") === "23505";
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
  coverImage?: { extraLarge?: string | null; large?: string | null };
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
          coverImage { extraLarge large }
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
