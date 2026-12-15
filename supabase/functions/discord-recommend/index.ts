import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

const DISCORD_API = "https://discord.com/api/v10";
const DEFAULT_SITE = "https://animeuniverse.pages.dev";
const GOLD_COLOR = 0xe5c180;
const IS_COMPONENTS_V2 = 1 << 15; // 32768
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const recentSent = new Map<string, number>();
const ALLOWED_HOSTS = [
  "anilist.co","anili.st","myanimelist.net","kitsu.io","kitsu.app","supabase.co",
  "weserv.nl","wsrv.nl","bgm.tv","tmdb.org","thetvdb.com","media-amazon.com",
  "crunchyroll.com","vrv.co","imgur.com","cloudinary.com","googleusercontent.com",
  "shikimori.one","hdslb.com","bilibili.com","qpic.cn","qq.com","doubanio.com",
];
const FIELDS = `id idMal format episodes duration status seasonYear averageScore genres isAdult description(asHtml:false) nextAiringEpisode{episode} trailer{id site} startDate{year month} bannerImage coverImage{extraLarge large medium} title{english romaji}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SNOWFLAKE_RE = /^[0-9]{15,22}$/;

interface DiscordMemberSummary {
  id: string;
  guild_id: string;
  username: string;
  display_name: string;
  global_name: string;
  nick: string;
  avatar_url: string;
  bot: boolean;
}

interface RequestedDiscordTarget {
  id: string;
  guild_id: string;
  query: string;
  username: string;
  display_name: string;
}

function buildDiscordAvatarUrl(userObj: any, memberAvatarHash: unknown, guildId: string): string {
  const uid = String(userObj?.id || "").trim();
  if (!SNOWFLAKE_RE.test(uid)) return "";
  const mHash = String(memberAvatarHash || "").trim();
  if (mHash && guildId) {
    const ext = mHash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/guilds/${guildId}/users/${uid}/avatars/${mHash}.${ext}?size=64`;
  }
  const uHash = String(userObj?.avatar || "").trim();
  if (uHash) {
    const ext = uHash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${uid}/${uHash}.${ext}?size=64`;
  }
  try {
    const idx = Number((BigInt(uid) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png";
  }
}

function normalizeDiscordMember(raw: any, guildId: string): DiscordMemberSummary | null {
  const u = raw?.user;
  const id = String(u?.id || "").trim();
  if (!SNOWFLAKE_RE.test(id)) return null;
  const username = String(u?.username || "").trim();
  const globalName = String(u?.global_name || "").trim();
  const nick = String(raw?.nick || "").trim();
  const displayName = nick || globalName || username || id;
  return {
    id,
    guild_id: String(guildId || "").trim(),
    username,
    display_name: displayName,
    global_name: globalName,
    nick,
    avatar_url: buildDiscordAvatarUrl(u, raw?.avatar, guildId),
    bot: Boolean(u?.bot),
  };
}

async function discordBotGet(path: string, botToken: string): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 5000);
    const r = await fetch(`${DISCORD_API}${path}`, {
      method: "GET",
      headers: { Authorization: `Bot ${botToken}`, Accept: "application/json" },
      signal: ac.signal,
    });
    clearTimeout(t);
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

function scoreMemberMatch(member: DiscordMemberSummary, rawQuery: string): number {
  const q = String(rawQuery || "").trim().replace(/^@+/, "").toLowerCase();
  if (!q) return 1;
  if (member.id === q) return 110;
  const uname = member.username.toLowerCase();
  const nick = member.nick.toLowerCase();
  const gname = member.global_name.toLowerCase();
  const dname = member.display_name.toLowerCase();

  if (uname === q) return 100;
  if (nick === q || gname === q || dname === q) return 95;
  if (uname.startsWith(q)) return 82;
  if (nick.startsWith(q) || gname.startsWith(q) || dname.startsWith(q)) return 76;
  if (uname.includes(q)) return 58;
  if (nick.includes(q) || gname.includes(q) || dname.includes(q)) return 52;
  return 0;
}

function normalizeDiscordUserOnly(u: any, guildId: string): DiscordMemberSummary | null {
  const id = String(u?.id || "").trim();
  if (!SNOWFLAKE_RE.test(id)) return null;
  const username = String(u?.username || "").trim();
  const globalName = String(u?.global_name || "").trim();
  const displayName = globalName || username || id;
  return {
    id,
    guild_id: String(guildId || "").trim(),
    username,
    display_name: displayName,
    global_name: globalName,
    nick: "",
    avatar_url: buildDiscordAvatarUrl(u, "", guildId),
    bot: Boolean(u?.bot),
  };
}

async function searchGuildMembers(
  guildId: string,
  rawQuery: string,
  botToken: string,
  limit = 10,
  channelId = ""
): Promise<{ members: DiscordMemberSummary[]; intentMissing: boolean }> {
  const q = String(rawQuery || "").trim().replace(/^@+/, "").slice(0, 32);
  if (SNOWFLAKE_RE.test(q)) {
    const direct = await discordBotGet(`/guilds/${guildId}/members/${q}`, botToken);
    if (direct.ok && direct.data) {
      const m = normalizeDiscordMember(direct.data, guildId);
      return { members: m ? [m] : [], intentMissing: false };
    }
    if (direct.status === 403) return { members: [], intentMissing: true };
    return { members: [], intentMissing: false };
  }

  let searchWorked = false;
  let intentMissing = false;
  const collected = new Map<string, DiscordMemberSummary>();

  if (q.length > 0) {
    const searchRes = await discordBotGet(
      `/guilds/${guildId}/members/search?query=${encodeURIComponent(q)}&limit=${Math.min(25, Math.max(10, limit))}`,
      botToken
    );
    if (searchRes.status === 403) {
      intentMissing = true;
    } else if (searchRes.ok && Array.isArray(searchRes.data)) {
      searchWorked = true;
      for (const row of searchRes.data) {
        const m = normalizeDiscordMember(row, guildId);
        if (m && !m.bot) collected.set(m.id, m);
      }
    }
  }

  // Fallback to listing guild members when query is empty (user just typed "@") or when
  // Discord's prefix-only /members/search returned no matches (e.g. substring search).
  if (collected.size === 0 && !intentMissing) {
    const listLimit = q.length > 0 ? 100 : Math.min(30, Math.max(15, limit));
    const listRes = await discordBotGet(`/guilds/${guildId}/members?limit=${listLimit}`, botToken);
    if (listRes.status === 403) {
      // Only flag intentMissing if /members/search didn't already succeed
      if (!searchWorked) intentMissing = true;
    } else if (listRes.ok && Array.isArray(listRes.data)) {
      for (const row of listRes.data) {
        const m = normalizeDiscordMember(row, guildId);
        if (!m || m.bot) continue;
        if (!q || scoreMemberMatch(m, q) > 0) {
          collected.set(m.id, m);
        }
      }
    }
  }

  // Secondary fallback: read recent message authors & mentions from the configured channel
  // (works even when Server Members Intent is disabled in Discord Developer Portal).
  if (collected.size === 0 && SNOWFLAKE_RE.test(channelId)) {
    const msgsRes = await discordBotGet(`/channels/${channelId}/messages?limit=50`, botToken);
    if (msgsRes.ok && Array.isArray(msgsRes.data)) {
      for (const msg of msgsRes.data) {
        const candidates: any[] = [];
        if (msg?.author) candidates.push(msg.author);
        if (Array.isArray(msg?.mentions)) candidates.push(...msg.mentions);
        for (const u of candidates) {
          const m = normalizeDiscordUserOnly(u, guildId);
          if (!m || m.bot || collected.has(m.id)) continue;
          if (!q || scoreMemberMatch(m, q) > 0) {
            collected.set(m.id, m);
          }
        }
      }
      if (collected.size > 0) intentMissing = false;
    }
  }

  const ranked = Array.from(collected.values())
    .sort((a, b) => {
      const diff = scoreMemberMatch(b, q) - scoreMemberMatch(a, q);
      if (diff !== 0) return diff;
      return a.display_name.localeCompare(b.display_name);
    })
    .slice(0, limit);

  return { members: ranked, intentMissing };
}

function normalizeRequestedTargets(body: any): RequestedDiscordTarget[] {
  const rawList: unknown[] = [];
  if (Array.isArray(body?.target_discord_users)) {
    rawList.push(...body.target_discord_users);
  }
  if (body?.target_discord_user) {
    rawList.push(body.target_discord_user);
  }

  const out: RequestedDiscordTarget[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (out.length >= 5) break;
    let id = "";
    let guild_id = "";
    let query = "";
    let username = "";
    let display_name = "";

    if (typeof item === "string") {
      const cleaned = item.trim().replace(/^<@!?([0-9]{15,22})>$/, "$1").replace(/^@+/, "").trim();
      if (!cleaned) continue;
      if (SNOWFLAKE_RE.test(cleaned)) id = cleaned;
      else query = cleaned;
    } else if (item && typeof item === "object") {
      const o = item as Record<string, unknown>;
      const rawId = String(o.id || o.discord_user_id || "").trim().replace(/^<@!?([0-9]{15,22})>$/, "$1");
      if (SNOWFLAKE_RE.test(rawId)) id = rawId;
      guild_id = String(o.guild_id || "").trim();
      username = String(o.username || "").trim().replace(/^@+/, "");
      display_name = String(o.display_name || o.label || "").trim().replace(/^@+/, "");
      query = String(o.query || username || display_name || "").trim().replace(/^@+/, "");
      if (!id && SNOWFLAKE_RE.test(query)) {
        id = query;
      }
    }

    if (!id && !query) continue;
    const key = id ? `id:${id}` : `q:${query.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id, guild_id, query: query.slice(0, 48), username: username.slice(0, 48), display_name: display_name.slice(0, 48) });
  }

  return out;
}

async function resolveDiscordMemberInGuild(
  guildId: string,
  target: RequestedDiscordTarget,
  botToken: string,
  isSingleGuild: boolean,
  channelId = ""
): Promise<{ member: DiscordMemberSummary | null; intentMissing: boolean }> {
  const candidateId = SNOWFLAKE_RE.test(target.id)
    ? target.id
    : SNOWFLAKE_RE.test(target.query)
    ? target.query
    : "";

  if (candidateId) {
    const direct = await discordBotGet(`/guilds/${guildId}/members/${candidateId}`, botToken);
    if (direct.ok && direct.data) {
      const m = normalizeDiscordMember(direct.data, guildId);
      if (m) return { member: m, intentMissing: false };
    }
    if (direct.status === 404) {
      return { member: null, intentMissing: false };
    }
    // If Server Members Intent is disabled (403) or transient failure, still allow direct mention by validated snowflake ID
    if (isSingleGuild || target.guild_id === guildId) {
      return {
        member: {
          id: candidateId,
          guild_id: guildId,
          username: target.username || candidateId,
          display_name: target.display_name || target.username || candidateId,
          global_name: "",
          nick: "",
          avatar_url: "",
          bot: false,
        },
        intentMissing: false,
      };
    }
    return { member: null, intentMissing: direct.status === 403 };
  }

  const searchTerm = target.username || target.query || target.display_name;
  if (!searchTerm) return { member: null, intentMissing: false };
  const res = await searchGuildMembers(guildId, searchTerm, botToken, 10, channelId);
  if (res.intentMissing) return { member: null, intentMissing: true };
  return { member: res.members[0] || null, intentMissing: false };
}

const cleanUrl = (raw: unknown) => {
  const s = String(raw || "").trim().replace(/^http:\/\//i, "https://");
  return /^https:\/\/[^\s]+$/i.test(s) ? s : "";
};

function isAllowedHost(h: string): boolean {
  const host = String(h || "").toLowerCase().trim();
  if (!host || host === "localhost" || host.endsWith(".local") || /^[0-9.]+$/.test(host) || host.includes(":")) return false;
  return ALLOWED_HOSTS.some((s) => host === s || host.endsWith(`.${s}`));
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return btoa(bin);
}

async function fetchPosterDataUrl(rawUrl: string): Promise<string | null> {
  try {
    const clean = String(rawUrl || "").trim();
    if (!clean || clean.length > 2048) return null;
    const u = new URL(clean);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:" || !isAllowedHost(u.hostname)) return null;
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 5500);
    const r = await fetch(u.toString(), {
      redirect: "follow",
      headers: {
        Accept: "image/png,image/jpeg,image/webp,image/*;q=0.8",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
      },
      signal: ac.signal,
    });
    clearTimeout(t);
    if (!r.ok) return null;
    const ct = String(r.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
    const buf = new Uint8Array(await r.arrayBuffer());
    if (!buf.byteLength || buf.byteLength > 6 * 1024 * 1024) return null;
    return `data:${ct.startsWith("image/") ? ct : "image/jpeg"};base64,${toBase64(buf)}`;
  } catch { return null; }
}

async function queryAniList(query: string, variables: Record<string, unknown>): Promise<any | null> {
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 3500);
    const r = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: ac.signal,
    });
    clearTimeout(t);
    if (!r.ok) return null;
    return (await r.json().catch(() => null))?.data?.Media || null;
  } catch { return null; }
}

async function fetchAniList(id: number, title = ""): Promise<any | null> {
  if (Number.isFinite(id) && id > 0) {
    const m1 = await queryAniList(`query($id:Int){Media(id:$id,type:ANIME){${FIELDS}}}`, { id });
    if (m1) return m1;
    const m2 = await queryAniList(`query($idMal:Int){Media(idMal:$idMal,type:ANIME){${FIELDS}}}`, { idMal: id });
    if (m2) return m2;
  }
  const q = String(title || "").trim();
  return q.length >= 2 ? await queryAniList(`query($search:String){Media(search:$search,type:ANIME){${FIELDS}}}`, { search: q }) : null;
}

async function fetchJikanPoster(id: number): Promise<string> {
  if (!Number.isFinite(id) || id <= 0) return "";
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 3500);
    const r = await fetch(`https://api.jikan.moe/v4/anime/${id}`, { headers: { Accept: "application/json" }, signal: ac.signal });
    clearTimeout(t);
    if (!r.ok) return "";
    const imgs = (await r.json().catch(() => null))?.data?.images;
    return cleanUrl(imgs?.jpg?.large_image_url || imgs?.jpg?.image_url || imgs?.webp?.large_image_url || "");
  } catch { return ""; }
}

function formatScore5Value(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return rounded.toFixed(1);
}

function escapeDiscordHeadingText(raw: string): string {
  return String(raw || "")
    .replace(/\\/g, "\\\\")
    .replace(/([*_~`|])/g, "\\$1")
    .trim();
}

function sanitizeNoteText(raw: string, maxLen = 280): string {
  const stripped = String(raw || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  if (!stripped) return "";
  if (stripped.length <= maxLen) return stripped;
  return `${stripped.slice(0, maxLen - 1).trimEnd()}…`;
}

function extractShortSynopsis(raw: unknown, maxLen = 170): string {
  const cleaned = sanitizeNoteText(String(raw || ""), 420)
    .replace(/\(Source:[^)]+\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const firstSentence = cleaned.match(/^(.{25,170}?[.!?])(?:\s|$)/);
  if (firstSentence?.[1]) return firstSentence[1].trim();
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

export function normalizePersonalRating5(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const scaled = num > 5.0 ? num / 2.0 : num;
  if (scaled <= 0 || scaled > 5.0) return null;
  return Math.round(scaled * 100) / 100;
}

export function normalizeAniListScoreTo5(rawScore100: unknown): number | null {
  if (rawScore100 === null || rawScore100 === undefined || rawScore100 === "") return null;
  const num = Number(rawScore100);
  if (!Number.isFinite(num) || num <= 0 || num > 100) return null;
  const outOf5 = num / 20.0;
  if (outOf5 <= 0 || outOf5 > 5.0) return null;
  return Math.round(outOf5 * 100) / 100;
}

export function resolveInAppAnimeRatingAndNote(
  communityNoteRows: Array<{ rating?: unknown; note_text?: unknown; user_id?: unknown; updated_at?: unknown }> | null | undefined,
  userAnimeRows: Array<{ personal_rating?: unknown; review_notes?: unknown; user_id?: unknown; updated_at?: unknown }> | null | undefined,
  preferredUserId?: string
): {
  rating: number | null;
  ratingCount: number;
  note: string;
  noteSource: "sender_community" | "community" | "sender_library" | "library" | "none";
} {
  const cnList = Array.isArray(communityNoteRows) ? communityNoteRows : [];
  const uaList = Array.isArray(userAnimeRows) ? userAnimeRows : [];

  // Deduplicate all submitted user ratings across community_notes and user_anime by user_id
  // so every user who rated this anime is counted once in the community average & total count.
  const ratingsByUser = new Map<string, number>();
  let anonIdx = 0;

  for (const r of cnList) {
    const val = normalizePersonalRating5(r?.rating);
    if (val === null || val <= 0) continue;
    const uid = String(r?.user_id || "").trim() || `cn_${anonIdx++}`;
    if (!ratingsByUser.has(uid)) ratingsByUser.set(uid, val);
  }

  for (const r of uaList) {
    const val = normalizePersonalRating5(r?.personal_rating);
    if (val === null || val <= 0) continue;
    const uid = String(r?.user_id || "").trim() || `ua_${anonIdx++}`;
    if (!ratingsByUser.has(uid)) ratingsByUser.set(uid, val);
  }

  const allRatings = Array.from(ratingsByUser.values());
  const ratingCount = allRatings.length;
  const rating =
    ratingCount > 0
      ? Math.round((allRatings.reduce((acc, v) => acc + v, 0) / ratingCount) * 10) / 10
      : null;

  // Resolve in-app review note (prefer sender's note if present, otherwise latest community/library note)
  const cleanPrefId = String(preferredUserId || "").trim();
  const ownCnNote = cleanPrefId
    ? String(cnList.find((r) => String(r?.user_id || "").trim() === cleanPrefId && String(r?.note_text || "").trim())?.note_text || "").trim()
    : "";
  const anyCnNote = String(cnList.find((r) => String(r?.note_text || "").trim())?.note_text || "").trim();
  const ownUaNote = cleanPrefId
    ? String(uaList.find((r) => String(r?.user_id || "").trim() === cleanPrefId && String(r?.review_notes || "").trim())?.review_notes || "").trim()
    : "";
  const anyUaNote = String(uaList.find((r) => String(r?.review_notes || "").trim())?.review_notes || "").trim();

  if (ownCnNote) return { rating, ratingCount, note: ownCnNote, noteSource: "sender_community" };
  if (anyCnNote) return { rating, ratingCount, note: anyCnNote, noteSource: "community" };
  if (ownUaNote) return { rating, ratingCount, note: ownUaNote, noteSource: "sender_library" };
  if (anyUaNote) return { rating, ratingCount, note: anyUaNote, noteSource: "library" };
  return { rating, ratingCount, note: "", noteSource: "none" };
}

export function resolveDiscordRatingDisplay(
  personalRatingRaw: unknown,
  anilistScore100Raw: unknown,
  ratingCountRaw = 0
): {
  source: "community" | "anilist" | "none";
  rating5: number | null;
  ratingCount: number;
  ratingValueText: string;
  ratingCountText: string;
  displayText: string;
} {
  const cleanCount = Number.isFinite(Number(ratingCountRaw)) && Number(ratingCountRaw) > 0
    ? Math.floor(Number(ratingCountRaw))
    : 0;

  // 1. Anime Universe Community Rating (Highest Priority)
  const personal5 = normalizePersonalRating5(personalRatingRaw);
  if (personal5 !== null) {
    const count = Math.max(1, cleanCount);
    const formatted = formatScore5Value(personal5);
    const countLabel = `${count} ${count === 1 ? "user rating" : "user ratings"}`;
    return {
      source: "community",
      rating5: personal5,
      ratingCount: count,
      ratingValueText: `${formatted}/5`,
      ratingCountText: countLabel,
      displayText: `★ ${formatted}/5 · ${countLabel}`,
    };
  }

  // 2. AniList Rating Fallback (0–100 score converted to 0–5 by dividing by 20)
  const anilist5 = normalizeAniListScoreTo5(anilistScore100Raw);
  if (anilist5 !== null) {
    const formatted = formatScore5Value(anilist5);
    return {
      source: "anilist",
      rating5: anilist5,
      ratingCount: 0,
      ratingValueText: `${formatted}/5`,
      ratingCountText: "0 user ratings · AniList",
      displayText: `★ ${formatted}/5 · 0 user ratings`,
    };
  }

  // 3. No Rating Available
  return {
    source: "none",
    rating5: null,
    ratingCount: 0,
    ratingValueText: "—/5",
    ratingCountText: "0 user ratings",
    displayText: "Not Rated · 0 user ratings",
  };
}

function toPoster4x3Url(rawUrl: string): string {
  const clean = cleanUrl(rawUrl);
  if (!clean) return "";
  try {
    const u = new URL(clean);
    const host = u.hostname.toLowerCase();
    if (host === "wsrv.nl" || host.endsWith(".wsrv.nl") || host === "weserv.nl" || host.endsWith(".weserv.nl")) {
      return clean;
    }
    return `https://wsrv.nl/?url=${encodeURIComponent(clean)}&w=800&h=600&fit=cover&a=top&output=jpg&q=88`;
  } catch {
    return clean;
  }
}

interface VerifiedPosterAsset {
  bytes: Uint8Array;
  contentType: string;
  filename: string;
}

function detectImageFormatFromBytes(bytes: Uint8Array): { ext: string; mime: string } | null {
  if (!bytes || bytes.byteLength < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return { ext: "gif", mime: "image/gif" };
  }
  return null;
}

async function fetchVerifiedImageAsset(rawUrl: string, timeoutMs = 4000): Promise<VerifiedPosterAsset | null> {
  try {
    const clean = cleanUrl(rawUrl);
    if (!clean || clean.length > 2048) return null;
    const u = new URL(clean);
    if (!isAllowedHost(u.hostname)) return null;
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    const r = await fetch(u.toString(), {
      redirect: "follow",
      headers: {
        Accept: "image/jpeg,image/png,image/webp,image/*;q=0.8",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
      },
      signal: ac.signal,
    });
    clearTimeout(t);
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.byteLength < 512 || bytes.byteLength > 6 * 1024 * 1024) return null;
    const detected = detectImageFormatFromBytes(bytes);
    if (!detected) return null;
    return {
      bytes,
      contentType: detected.mime,
      filename: `poster.${detected.ext}`,
    };
  } catch {
    return null;
  }
}

async function resolveVerifiedPosterAsset(
  posterUrl: string,
  bannerUrl: string,
  animeId: number
): Promise<{ asset: VerifiedPosterAsset | null; directFallbackUrl: string }> {
  const candidates: Array<{ url: string; timeoutMs: number }> = [];
  const seen = new Set<string>();
  const addCandidate = (url: string, timeoutMs: number) => {
    const c = cleanUrl(url);
    if (!c || seen.has(c)) return;
    seen.add(c);
    candidates.push({ url: c, timeoutMs });
  };

  if (posterUrl) addCandidate(toPoster4x3Url(posterUrl), 3500);
  if (bannerUrl) addCandidate(toPoster4x3Url(bannerUrl), 3500);
  if (posterUrl) addCandidate(posterUrl, 4500);
  if (bannerUrl) addCandidate(bannerUrl, 4500);

  for (const cand of candidates) {
    const asset = await fetchVerifiedImageAsset(cand.url, cand.timeoutMs);
    if (asset) {
      return { asset, directFallbackUrl: posterUrl || bannerUrl };
    }
  }

  const jikanUrl = await fetchJikanPoster(animeId);
  if (jikanUrl) {
    const jikan4x3 = await fetchVerifiedImageAsset(toPoster4x3Url(jikanUrl), 3500);
    if (jikan4x3) return { asset: jikan4x3, directFallbackUrl: jikanUrl };
    const jikanDirect = await fetchVerifiedImageAsset(jikanUrl, 4500);
    if (jikanDirect) return { asset: jikanDirect, directFallbackUrl: jikanUrl };
    return { asset: null, directFallbackUrl: jikanUrl };
  }

  return { asset: null, directFallbackUrl: posterUrl || bannerUrl };
}

async function postDiscordMessage(
  channelId: string,
  botToken: string,
  payload: Record<string, unknown>,
  posterAsset: VerifiedPosterAsset | null
): Promise<Response> {
  if (posterAsset) {
    const form = new FormData();
    const withAttachment = {
      ...payload,
      attachments: [
        {
          id: 0,
          filename: posterAsset.filename,
        },
      ],
    };
    form.append("payload_json", JSON.stringify(withAttachment));
    form.append(
      "files[0]",
      new Blob([posterAsset.bytes], { type: posterAsset.contentType }),
      posterAsset.filename
    );
    return await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${botToken}` },
      body: form,
    });
  }

  return await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

interface RecommendationTemplateData {
  title: string;
  isAdult: boolean;
  posterUrl: string;
  posterAsset: VerifiedPosterAsset | null;
  ratingValueText: string;
  ratingCountText: string;
  formatDisplay: string;
  statusDisplay: string;
  episodesDisplay: string;
  genresDisplay: string;
  noteDisplay: string;
  recommendedByDisplay: string;
  trailerUrl: string;
  siteUrl: string;
}

function buildDiscordComponentsV2Payload(
  mentionLine: string,
  allowedMentions: Record<string, unknown>,
  tpl: RecommendationTemplateData,
  useAttachment = true
): Record<string, unknown> {
  const titleHeading = `### **${escapeDiscordHeadingText(tpl.title).toUpperCase()}${tpl.isAdult ? " [18+]" : ""}**`;
  const effectivePoster =
    useAttachment && tpl.posterAsset
      ? `attachment://${tpl.posterAsset.filename}`
      : tpl.posterUrl;

  const containerChildren: Array<Record<string, unknown>> = [
    { type: 10, content: titleHeading },
  ];

  if (effectivePoster) {
    containerChildren.push({
      type: 12,
      items: [
        {
          media: { url: effectivePoster },
          description: tpl.title.slice(0, 200),
          spoiler: tpl.isAdult,
        },
      ],
    });
  }

  containerChildren.push(
    {
      type: 10,
      content: [
        `**★ ${tpl.ratingValueText}**   ·   *${tpl.ratingCountText}*`,
        "-# FORMAT   |   STATUS",
        `**${tpl.formatDisplay}**   |   **${tpl.statusDisplay}**`,
        "-# EPISODES   |   GENRES",
        `**${tpl.episodesDisplay}**   |   **${tpl.genresDisplay}**`,
      ].join("\n"),
    },
    {
      type: 14,
      divider: true,
      spacing: 1,
    },
    {
      type: 10,
      content: [
        "**NOTE**",
        tpl.noteDisplay,
        "",
        "> ✦ **RECOMMENDED BY**",
        `> **${tpl.recommendedByDisplay}**`,
        "",
        `[**▶ Watch Trailer**](<${tpl.trailerUrl}>)`,
      ].join("\n"),
    },
    {
      type: 14,
      divider: true,
      spacing: 1,
    },
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 5,
          label: "Anime Universe",
          url: tpl.siteUrl,
        },
      ],
    }
  );

  const topComponents: Array<Record<string, unknown>> = [];
  if (mentionLine.trim()) {
    topComponents.push({ type: 10, content: mentionLine.trim() });
  }
  topComponents.push({
    type: 17,
    accent_color: GOLD_COLOR,
    components: containerChildren,
  });

  return {
    flags: IS_COMPONENTS_V2,
    allowed_mentions: allowedMentions,
    components: topComponents,
  };
}

function buildClassicFallbackPayload(
  mentionLine: string,
  allowedMentions: Record<string, unknown>,
  tpl: RecommendationTemplateData,
  useAttachment = true
): Record<string, unknown> {
  const titleUpper = `${tpl.title.toUpperCase()}${tpl.isAdult ? " [18+]" : ""}`;
  const effectivePoster =
    useAttachment && tpl.posterAsset
      ? `attachment://${tpl.posterAsset.filename}`
      : tpl.posterUrl;

  const embed: Record<string, unknown> = {
    color: GOLD_COLOR,
    title: titleUpper,
    description: [
      `**★ ${tpl.ratingValueText}**   ·   *${tpl.ratingCountText}*`,
      "",
      "**NOTE**",
      tpl.noteDisplay,
      "",
      "> ✦ **RECOMMENDED BY**",
      `> **${tpl.recommendedByDisplay}**`,
      "",
      `[**▶ Watch Trailer**](<${tpl.trailerUrl}>)`,
    ].join("\n"),
    fields: [
      { name: "FORMAT", value: `**${tpl.formatDisplay}**`, inline: true },
      { name: "STATUS", value: `**${tpl.statusDisplay}**`, inline: true },
      { name: "EPISODES", value: `**${tpl.episodesDisplay}**`, inline: true },
      { name: "GENRES", value: `**${tpl.genresDisplay}**`, inline: true },
    ],
  };
  if (effectivePoster) embed.image = { url: effectivePoster };

  return {
    content: mentionLine.trim() || undefined,
    allowed_mentions: allowedMentions,
    embeds: [embed],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: "Anime Universe",
            url: tpl.siteUrl,
          },
        ],
      },
    ],
  };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method Not Allowed" }, 405);

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const anonKey = (Deno.env.get("SUPABASE_ANON_KEY") || "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const botToken = (Deno.env.get("DISCORD_BOT_TOKEN") || "").trim().replace(/^Bot\s+/i, "");
  const siteUrl = (Deno.env.get("ANIME_UNIVERSE_WEBSITE_URL") || DEFAULT_SITE).trim();
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Server Supabase config missing." }, 500);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }

  if (String(body?.action || "").trim() === "fetch_poster") {
    const rawUrl = String(body?.poster_url || body?.url || "").trim();
    const aid = Number(body?.anime_id || body?.animeId || 0);
    const titleHint = String(body?.anime_title || body?.animeTitle || "").trim();
    let dataUrl = rawUrl ? await fetchPosterDataUrl(rawUrl) : null;
    if (!dataUrl && ((Number.isFinite(aid) && aid > 0) || titleHint)) {
      const meta = await fetchAniList(aid, titleHint);
      const fb = cleanUrl(meta?.coverImage?.extraLarge || meta?.coverImage?.large || meta?.coverImage?.medium);
      if (fb) dataUrl = await fetchPosterDataUrl(fb);
    }
    if (!dataUrl && Number.isFinite(aid) && aid > 0) {
      const jk = await fetchJikanPoster(aid);
      if (jk) dataUrl = await fetchPosterDataUrl(jk);
    }
    return dataUrl ? json({ ok: true, data_url: dataUrl }) : json({ ok: false, error: "Poster unavailable." }, 404);
  }

  if (!botToken) return json({ error: "DISCORD_BOT_TOKEN secret is missing." }, 503);
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return json({ error: "Sign in to share recommendations." }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authErr } = await userClient.auth.getUser();
  if (authErr || !user?.id) return json({ error: "Invalid or expired session." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const guildId = String(body?.guild_id || body?.guildId || "").trim();

  if (String(body?.action || "").trim().toLowerCase() === "search_members") {
    const query = String(body?.query || "").trim().replace(/^@+/, "").slice(0, 32);
    const limit = Math.max(1, Math.min(20, Number(body?.limit || 10) || 10));
    let q = admin.from("discord_server_configs").select("guild_id,channel_id,role_id").not("channel_id", "is", null);
    if (guildId) q = q.eq("guild_id", guildId);
    const { data: cfgRows, error: cfgErr } = await q;
    if (cfgErr) return json({ ok: false, members: [], error: "Unable to read Discord server config." }, 500);

    const validConfigs = (cfgRows || []).filter((c: any) => SNOWFLAKE_RE.test(String(c.guild_id || "")) && SNOWFLAKE_RE.test(String(c.channel_id || "")));
    if (!validConfigs.length) {
      return json({ ok: false, members: [], error: "No Discord server completed /setup yet." });
    }

    const merged = new Map<string, DiscordMemberSummary>();
    let intentMissing = false;
    await Promise.all(
      validConfigs.slice(0, 5).map(async (cfg: any) => {
        const res = await searchGuildMembers(String(cfg.guild_id), query, botToken, limit, String(cfg.channel_id || ""));
        if (res.intentMissing) intentMissing = true;
        for (const m of res.members) {
          if (!merged.has(m.id)) merged.set(m.id, m);
        }
      })
    );

    const members = Array.from(merged.values())
      .sort((a, b) => {
        const diff = scoreMemberMatch(b, query) - scoreMemberMatch(a, query);
        if (diff !== 0) return diff;
        return a.display_name.localeCompare(b.display_name);
      })
      .slice(0, limit)
      .map(({ bot: _bot, ...rest }) => rest);

    return json({
      ok: !intentMissing || members.length > 0,
      members,
      intent_missing: intentMissing && members.length === 0,
      error: intentMissing && members.length === 0
        ? "Enable Server Members Intent in Discord Developer Portal for your bot to search server members."
        : undefined,
    });
  }

  const animeId = Number(body?.anime_id || body?.animeId || 0);
  const clientTitle = String(body?.anime_title || body?.animeTitle || "").trim();
  const info = body?.anime_info && typeof body.anime_info === "object" ? body.anime_info : {};
  const requestedTargets = normalizeRequestedTargets(body);
  const isUserTagMode = requestedTargets.length > 0;

  if (!Number.isFinite(animeId) || animeId <= 0) return json({ error: "Valid anime_id required." }, 400);

  const targetDedupePart = isUserTagMode
    ? requestedTargets.map((t) => t.id || t.query.toLowerCase()).sort().join(",")
    : "role";
  const dedupeKey = `${user.id}:${animeId}:${targetDedupePart}`;
  const now = Date.now();
  const prev = recentSent.get(dedupeKey) || 0;
  if (now - prev < 12_000) return json({ error: `Please wait ${Math.ceil((12_000 - (now - prev)) / 1000)}s.` }, 429);

  const [profRes, cfgRes, commNotesRes, userAnimeRes, dbAnimeRes, ani] = await Promise.all([
    admin.from("profiles").select("username").eq("id", user.id).maybeSingle(),
    (() => {
      let q = admin.from("discord_server_configs").select("guild_id,channel_id,role_id").not("channel_id", "is", null);
      if (!isUserTagMode) q = q.not("role_id", "is", null);
      return guildId ? q.eq("guild_id", guildId) : q;
    })(),
    admin
      .from("community_notes")
      .select("rating, note_text, user_id, updated_at")
      .eq("anime_id", animeId)
      .order("updated_at", { ascending: false }),
    admin
      .from("user_anime")
      .select("personal_rating, review_notes, episode_progress, total_episodes, status, user_id, updated_at")
      .eq("anime_id", animeId)
      .order("updated_at", { ascending: false }),
    admin
      .from("anime")
      .select("average_score, episodes, format, status, genres, cover_image, banner_image")
      .eq("anilist_id", animeId)
      .maybeSingle(),
    fetchAniList(animeId, clientTitle),
  ]);
  if (cfgRes.error) return json({ error: "Unable to read Discord server config." }, 500);

  const configs = (cfgRes.data || []).filter((c: any) => {
    const validChan = SNOWFLAKE_RE.test(String(c.channel_id || ""));
    if (!validChan) return false;
    return isUserTagMode ? true : SNOWFLAKE_RE.test(String(c.role_id || ""));
  });
  if (!configs.length) return json({ error: "No Discord server completed /setup yet." }, 404);

  const username = String(profRes.data?.username || user.user_metadata?.username || user.email?.split("@")[0] || "Member")
    .trim().replace(/[\r\n@`]/g, "").slice(0, 48) || "Member";

  const rawCoverUrl = cleanUrl(
    ani?.coverImage?.extraLarge ||
    ani?.coverImage?.large ||
    ani?.coverImage?.medium ||
    body?.anime_cover ||
    info?.cover_image ||
    dbAnimeRes.data?.cover_image
  );
  const rawBannerUrl = cleanUrl(
    ani?.bannerImage ||
    body?.anime_banner ||
    info?.banner_image ||
    dbAnimeRes.data?.banner_image
  );
  const resolvedPoster = await resolveVerifiedPosterAsset(rawCoverUrl, rawBannerUrl, animeId);
  const posterUrl = resolvedPoster.directFallbackUrl;
  const posterAsset = resolvedPoster.asset;

  const title = String(ani?.title?.english || clientTitle || ani?.title?.romaji || "Anime").trim().slice(0, 180);
  const isAdult = Boolean(ani?.isAdult || info?.is_adult);

  const fmtMap: Record<string, string> = {
    TV: "TV",
    TV_SHORT: "TV Short",
    MOVIE: "Movie",
    SPECIAL: "Special",
    OVA: "OVA",
    ONA: "ONA",
    MUSIC: "Music",
  };
  const stMap: Record<string, string> = {
    FINISHED: "Completed",
    COMPLETED: "Completed",
    RELEASING: "Airing",
    AIRING: "Airing",
    NOT_YET_RELEASED: "Upcoming",
    UPCOMING: "Upcoming",
    CANCELLED: "Cancelled",
    HIATUS: "Hiatus",
  };

  const rawFmt = String(ani?.format || info?.format || dbAnimeRes.data?.format || "").trim().toUpperCase();
  const isMovie = rawFmt === "MOVIE";
  const formatDisplay = fmtMap[rawFmt] || (rawFmt ? rawFmt.replace(/_/g, " ") : "—");

  const rawStatus = String(ani?.status || info?.status || dbAnimeRes.data?.status || "").trim().toUpperCase();
  const statusDisplay = stMap[rawStatus] || (rawStatus ? rawStatus.replace(/_/g, " ") : "—");

  const uaRows = Array.isArray(userAnimeRes.data) ? userAnimeRes.data : [];
  const ownUaRow = uaRows.find((r: any) => String(r?.user_id || "").trim() === user.id) || null;
  const totalEps = Number(ani?.episodes ?? info?.episodes ?? dbAnimeRes.data?.episodes ?? ownUaRow?.total_episodes ?? 0);
  const mins = Number(ani?.duration ?? info?.duration ?? 0);
  const watchedEpsRaw = ownUaRow?.episode_progress !== null && ownUaRow?.episode_progress !== undefined
    ? Number(ownUaRow.episode_progress)
    : NaN;
  const watchedEps = Number.isFinite(watchedEpsRaw) && watchedEpsRaw > 0 ? Math.floor(watchedEpsRaw) : 0;
  const airedEps = Number(ani?.nextAiringEpisode?.episode || 0) > 1
    ? Math.floor(Number(ani.nextAiringEpisode.episode)) - 1
    : 0;

  let episodesDisplay = "TBA";
  if (watchedEps > 0 && totalEps > 0) {
    episodesDisplay = `${Math.min(watchedEps, totalEps)}/${totalEps}`;
  } else if (airedEps > 0 && totalEps > 0) {
    episodesDisplay = `${Math.min(airedEps, totalEps)}/${totalEps}`;
  } else if (isMovie && mins > 0) {
    episodesDisplay = mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ""}` : `${mins}m`;
  } else if (totalEps > 0) {
    episodesDisplay = `${totalEps}`;
  } else if (watchedEps > 0) {
    episodesDisplay = `${watchedEps}/?`;
  }

  // Resolve community rating (average across all submitted user ratings + total count) and actual note
  const dbInApp = resolveInAppAnimeRatingAndNote(commNotesRes.data, uaRows, user.id);
  const clientInAppRating = normalizePersonalRating5(
    body?.personal_rating ?? body?.user_rating ?? body?.user_rating10 ?? info?.personal_rating ?? info?.user_rating10
  );
  const inAppRating5 = dbInApp.ratingCount > 0 ? dbInApp.rating : clientInAppRating;
  const inAppRatingCount = dbInApp.ratingCount > 0 ? dbInApp.ratingCount : (clientInAppRating !== null ? 1 : 0);

  // AniList 0–100 score fallback when 0 community user ratings exist
  const rawAniListScore100 =
    ani?.averageScore ??
    dbAnimeRes.data?.average_score ??
    body?.anilist_score ??
    info?.average_score ??
    info?.averageScore ??
    null;

  const ratingInfo = resolveDiscordRatingDisplay(inAppRating5, rawAniListScore100, inAppRatingCount);

  const rawGenres =
    (Array.isArray(ani?.genres) && ani.genres.length ? ani.genres : null) ||
    (Array.isArray(info?.genres) && info.genres.length ? info.genres : null) ||
    (Array.isArray(dbAnimeRes.data?.genres) && dbAnimeRes.data.genres.length ? dbAnimeRes.data.genres : []);
  const genres: string[] = rawGenres
    .map((g: unknown) => String(g || "").trim())
    .filter(Boolean)
    .slice(0, 3);
  const genresDisplay = genres.length ? genres.join(" · ") : "—";

  const explicitRequestNote = sanitizeNoteText(String(body?.note || body?.recommendation_note || ""), 180);
  const resolvedNote =
    explicitRequestNote ||
    sanitizeNoteText(dbInApp.note, 180) ||
    sanitizeNoteText(String(body?.user_review_note || info?.user_review_note || ""), 180) ||
    extractShortSynopsis(ani?.description || info?.description, 150) ||
    "Recommended via Anime Universe.";

  const explicitSource = String(body?.recommended_by || body?.recommendation_source || "")
    .trim()
    .replace(/[\r\n@`*_~|]/g, "")
    .slice(0, 48);
  const cleanUserUpper = username
    .replace(/[\r\n@`*_~|]/g, "")
    .trim()
    .toUpperCase();
  const recommendedByDisplay = explicitSource
    ? explicitSource.toUpperCase()
    : (cleanUserUpper && cleanUserUpper !== "MEMBER" ? `COMMUNITY · ${cleanUserUpper}` : "COMMUNITY");

  const ytId = ani?.trailer?.site === "youtube" && ani?.trailer?.id ? String(ani.trailer.id).trim() : "";
  const directTrailerUrl = cleanUrl(ytId ? `https://www.youtube.com/watch?v=${ytId}` : info?.trailer_url);
  const effectiveTrailerUrl =
    directTrailerUrl ||
    `https://www.youtube.com/results?search_query=${encodeURIComponent(`${title} official anime trailer`)}`;

  const templateData: RecommendationTemplateData = {
    title,
    isAdult,
    posterUrl,
    posterAsset,
    ratingValueText: ratingInfo.ratingValueText,
    ratingCountText: ratingInfo.ratingCountText,
    formatDisplay,
    statusDisplay,
    episodesDisplay,
    genresDisplay,
    noteDisplay: resolvedNote,
    recommendedByDisplay,
    trailerUrl: effectiveTrailerUrl,
    siteUrl: cleanUrl(siteUrl) || DEFAULT_SITE,
  };

  recentSent.set(dedupeKey, now);
  let delivered = 0;
  let anyIntentMissing = false;
  const allDeliveredLabels = new Set<string>();
  const errors: string[] = [];

  for (const cfg of configs) {
    try {
      let messageContent = `<@&${cfg.role_id}>`;
      let allowedMentions: Record<string, unknown> = { parse: [], roles: [String(cfg.role_id)] };

      if (isUserTagMode) {
        const resolvedMap = new Map<string, DiscordMemberSummary>();
        for (const target of requestedTargets) {
          const resolved = await resolveDiscordMemberInGuild(
            String(cfg.guild_id),
            target,
            botToken,
            configs.length === 1,
            String(cfg.channel_id || "")
          );
          if (resolved.intentMissing) anyIntentMissing = true;
          if (resolved.member && !resolvedMap.has(resolved.member.id)) {
            resolvedMap.set(resolved.member.id, resolved.member);
          }
        }

        const matchedMembers = Array.from(resolvedMap.values()).slice(0, 5);
        if (!matchedMembers.length) {
          continue;
        }
        const mentionTags = matchedMembers.map((m) => `<@${m.id}>`).join(" ");
        messageContent = mentionTags;
        allowedMentions = { parse: [], users: matchedMembers.map((m) => m.id) };
        matchedMembers.forEach((m) => allDeliveredLabels.add(m.display_name || m.username || m.id));
      }

      const v2Payload = buildDiscordComponentsV2Payload(messageContent, allowedMentions, templateData, true);
      let r = await postDiscordMessage(String(cfg.channel_id), botToken, v2Payload, templateData.posterAsset);

      // Retry single-container Components V2 with direct poster URL if multipart upload was rejected
      if (!r.ok && r.status === 400 && templateData.posterAsset && templateData.posterUrl) {
        const v2DirectPayload = buildDiscordComponentsV2Payload(messageContent, allowedMentions, templateData, false);
        r = await postDiscordMessage(String(cfg.channel_id), botToken, v2DirectPayload, null);
      }

      // Final fallback to single Classic Embed if Discord rejects Components V2
      if (!r.ok && r.status === 400) {
        const fallbackPayload = buildClassicFallbackPayload(messageContent, allowedMentions, templateData, Boolean(templateData.posterAsset));
        r = await postDiscordMessage(String(cfg.channel_id), botToken, fallbackPayload, templateData.posterAsset);
      }

      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        errors.push(`Guild ${cfg.guild_id}: ${e?.message || `HTTP ${r.status}`}`);
        continue;
      }
      delivered += 1;
    } catch (e: any) {
      errors.push(`Guild ${cfg.guild_id}: ${e?.message || "Network error"}`);
    }
  }

  if (!delivered) {
    recentSent.delete(dedupeKey);
    if (isUserTagMode && anyIntentMissing) {
      return json({
        error: "Enable 'Server Members Intent' in Discord Developer Portal for your bot (or tag using @DiscordUserID) to tag server members by username.",
      }, 403);
    }
    if (isUserTagMode && !errors.length) {
      const wanted = requestedTargets.map((t) => `@${t.username || t.query || t.id}`).join(", ");
      return json({
        error: `Could not find Discord member ${wanted} in the configured server.`,
      }, 404);
    }
    return json({ error: errors[0] || "Failed to post to Discord." }, 502);
  }
  return json({
    ok: true,
    username,
    anime_id: animeId,
    delivered_servers: delivered,
    tagged_mode: isUserTagMode ? "users" : "role",
    tagged_users: Array.from(allDeliveredLabels),
    rating_source: ratingInfo.source,
    rating_display: ratingInfo.displayText,
    rating_value: ratingInfo.rating5,
    rating_count: ratingInfo.ratingCount,
    recommended_by: recommendedByDisplay,
  });
});
