import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

const DISCORD_API = "https://discord.com/api/v10";
const DEFAULT_SITE = "https://animeuniverse.pages.dev";
const DEFAULT_COLOR = 0xe5c180;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const recentSent = new Map<string, number>();
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const ALLOWED_HOSTS = [
  "anilist.co","anili.st","myanimelist.net","kitsu.io","kitsu.app","supabase.co",
  "weserv.nl","wsrv.nl","bgm.tv","tmdb.org","thetvdb.com","media-amazon.com",
  "crunchyroll.com","vrv.co","imgur.com","cloudinary.com","googleusercontent.com",
  "shikimori.one","hdslb.com","bilibili.com","qpic.cn","qq.com","doubanio.com",
];
const FIELDS = `id idMal format episodes duration status seasonYear averageScore genres isAdult trailer{id site} startDate{year month} coverImage{extraLarge large medium} title{english romaji}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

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
  const rounded = Math.round(val * 100) / 100;
  return Number(rounded.toFixed(2)).toString();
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
): { rating: number | null; note: string } {
  const cnList = Array.isArray(communityNoteRows) ? communityNoteRows : [];
  const uaList = Array.isArray(userAnimeRows) ? userAnimeRows : [];

  // 1. Check in-app ratings from community_notes for this anime
  const cnRatings = cnList
    .map((r) => normalizePersonalRating5(r?.rating))
    .filter((v): v is number => v !== null && v > 0);

  // 2. Check in-app ratings from user_anime for this anime
  const uaRatings = uaList
    .map((r) => normalizePersonalRating5(r?.personal_rating))
    .filter((v): v is number => v !== null && v > 0);

  let rating: number | null = null;
  if (cnRatings.length > 0) {
    const sum = cnRatings.reduce((acc, v) => acc + v, 0);
    rating = Math.round((sum / cnRatings.length) * 10) / 10;
  } else if (uaRatings.length > 0) {
    const sum = uaRatings.reduce((acc, v) => acc + v, 0);
    rating = Math.round((sum / uaRatings.length) * 10) / 10;
  }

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

  const note = ownCnNote || anyCnNote || ownUaNote || anyUaNote || "";
  return { rating, note };
}

export function resolveDiscordRatingDisplay(
  personalRatingRaw: unknown,
  anilistScore100Raw: unknown
): {
  source: "personal" | "anilist" | "none";
  rating5: number | null;
  fieldName: string;
  displayText: string;
} {
  // 1. Anime Universe In-App Rating (Highest Priority)
  const personal5 = normalizePersonalRating5(personalRatingRaw);
  if (personal5 !== null) {
    const formatted = formatScore5Value(personal5);
    return {
      source: "personal",
      rating5: personal5,
      fieldName: "Your Rating",
      displayText: `Your Rating: ${formatted}/5`,
    };
  }

  // 2. AniList Rating (Fallback: 0–100 score converted to 0–5 by dividing by 20)
  const anilist5 = normalizeAniListScoreTo5(anilistScore100Raw);
  if (anilist5 !== null) {
    const formatted = formatScore5Value(anilist5);
    return {
      source: "anilist",
      rating5: anilist5,
      fieldName: "AniList Rating",
      displayText: `AniList: ${formatted}/5`,
    };
  }

  // 3. Missing Rating
  return {
    source: "none",
    rating5: null,
    fieldName: "Rating",
    displayText: "Not Rated",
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

  const animeId = Number(body?.anime_id || body?.animeId || 0);
  const clientTitle = String(body?.anime_title || body?.animeTitle || "").trim();
  const guildId = String(body?.guild_id || body?.guildId || "").trim();
  const hex = String(body?.accent_color || body?.accentColor || "").trim().replace(/^#/, "");
  const embedColor = /^[0-9a-fA-F]{6}$/.test(hex) ? parseInt(hex, 16) : DEFAULT_COLOR;
  const info = body?.anime_info && typeof body.anime_info === "object" ? body.anime_info : {};

  if (!Number.isFinite(animeId) || animeId <= 0) return json({ error: "Valid anime_id required." }, 400);

  const dedupeKey = `${user.id}:${animeId}`;
  const now = Date.now();
  const prev = recentSent.get(dedupeKey) || 0;
  if (now - prev < 12_000) return json({ error: `Please wait ${Math.ceil((12_000 - (now - prev)) / 1000)}s.` }, 429);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const [profRes, cfgRes, commNotesRes, userAnimeRes, dbAnimeRes, ani] = await Promise.all([
    admin.from("profiles").select("username").eq("id", user.id).maybeSingle(),
    (() => {
      let q = admin.from("discord_server_configs").select("guild_id,channel_id,role_id").not("channel_id", "is", null).not("role_id", "is", null);
      return guildId ? q.eq("guild_id", guildId) : q;
    })(),
    admin
      .from("community_notes")
      .select("rating, note_text, user_id, updated_at")
      .eq("anime_id", animeId)
      .order("updated_at", { ascending: false }),
    admin
      .from("user_anime")
      .select("personal_rating, review_notes, user_id, updated_at")
      .eq("anime_id", animeId)
      .order("updated_at", { ascending: false }),
    admin
      .from("anime")
      .select("average_score")
      .eq("anilist_id", animeId)
      .maybeSingle(),
    fetchAniList(animeId, clientTitle),
  ]);
  if (cfgRes.error) return json({ error: "Unable to read Discord server config." }, 500);

  const configs = (cfgRes.data || []).filter((c: any) => /^[0-9]{15,22}$/.test(String(c.channel_id || "")) && /^[0-9]{15,22}$/.test(String(c.role_id || "")));
  if (!configs.length) return json({ error: "No Discord server completed /setup yet." }, 404);

  const username = String(profRes.data?.username || user.user_metadata?.username || user.email?.split("@")[0] || "Member")
    .trim().replace(/[\r\n@`]/g, "").slice(0, 48) || "Member";

  let posterUrl = cleanUrl(ani?.coverImage?.extraLarge || ani?.coverImage?.large || ani?.coverImage?.medium || body?.anime_cover || info?.cover_image);
  if (!posterUrl) posterUrl = await fetchJikanPoster(animeId);

  const title = String(ani?.title?.english || clientTitle || ani?.title?.romaji || "Anime").trim().slice(0, 180);
  const isAdult = Boolean(ani?.isAdult || info?.is_adult);

  const fmtMap: Record<string, string> = { TV: "TV", TV_SHORT: "TV Short", MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "ONA", MUSIC: "Music" };
  const stMap: Record<string, string> = { FINISHED: "Finished", RELEASING: "Airing", NOT_YET_RELEASED: "Upcoming", CANCELLED: "Cancelled", HIATUS: "Hiatus" };
  const rawFmt = String(ani?.format || info?.format || "").trim().toUpperCase();
  const isMovie = rawFmt === "MOVIE";
  const fmt = fmtMap[rawFmt] || (rawFmt ? rawFmt.replace(/_/g, " ") : "");
  const eps = Number(ani?.episodes ?? info?.episodes ?? 0);
  const mins = Number(ani?.duration ?? info?.duration ?? 0);
  const st = stMap[String(ani?.status || info?.status || "").trim().toUpperCase()] || "";
  const sd = ani?.startDate || info?.startDate;
  const yr = Number(sd?.year || ani?.seasonYear || info?.seasonYear || 0);
  const mo = Number(sd?.month || 0);
  const rel = yr > 0 ? (mo >= 1 && mo <= 12 ? `${MONTHS[mo - 1]} ${yr}` : `${yr}`) : "";

  const detailParts: string[] = [];
  if (isMovie && mins > 0) detailParts.push(mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ""}` : `${mins}m`);
  else if (!isMovie && eps > 0) detailParts.push(`${eps} Eps`);
  if (fmt) detailParts.push(fmt);
  if (st) detailParts.push(rel ? `${st} (${rel})` : st);
  else if (rel) detailParts.push(rel);

  // Resolve the anime's rating in Anime Universe (from DB community_notes / user_anime, or client payload)
  const dbInApp = resolveInAppAnimeRatingAndNote(commNotesRes.data, userAnimeRes.data, user.id);
  const clientInAppRating = normalizePersonalRating5(
    body?.personal_rating ?? body?.user_rating ?? body?.user_rating10 ?? info?.personal_rating ?? info?.user_rating10
  );
  const inAppRating5 = dbInApp.rating ?? clientInAppRating;

  const userNote = String(
    dbInApp.note || body?.user_review_note || info?.user_review_note || ""
  ).trim().slice(0, 140);

  // AniList 0–100 score (live AniList GraphQL -> cached public.anime.average_score -> payload fallback)
  const rawAniListScore100 =
    ani?.averageScore ??
    dbAnimeRes.data?.average_score ??
    body?.anilist_score ??
    info?.average_score ??
    info?.averageScore ??
    null;

  const ratingInfo = resolveDiscordRatingDisplay(inAppRating5, rawAniListScore100);

  const genres: string[] = ((Array.isArray(ani?.genres) && ani.genres.length ? ani.genres : null) || (Array.isArray(info?.genres) ? info.genres : []))
    .map((g: unknown) => String(g || "").trim()).filter(Boolean).slice(0, 5);

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: ratingInfo.fieldName, value: ratingInfo.displayText, inline: false },
  ];
  if (detailParts.length) fields.push({ name: isMovie ? "Runtime" : "Episodes", value: detailParts.join(" · "), inline: false });
  if (genres.length) fields.push({ name: "Genres", value: genres.join(" · "), inline: false });
  if (userNote) fields.push({ name: "Note", value: userNote, inline: false });

  const ytId = ani?.trailer?.site === "youtube" && ani?.trailer?.id ? String(ani.trailer.id).trim() : "";
  const trailerUrl = cleanUrl(ytId ? `https://www.youtube.com/watch?v=${ytId}` : info?.trailer_url);

  const embed: Record<string, unknown> = {
    color: embedColor,
    author: { name: "Anime Universe" },
    title: `${title}${isAdult ? " [18+]" : ""}`,
    fields,
    footer: { text: `Anime Universe · By ${username}` },
    timestamp: new Date().toISOString(),
  };
  if (posterUrl) embed.image = { url: posterUrl };

  const buttons: Array<Record<string, unknown>> = [];
  if (trailerUrl) buttons.push({ type: 2, style: 5, label: "Watch Trailer", url: trailerUrl });
  buttons.push({ type: 2, style: 5, label: "Anime Universe", url: siteUrl });

  recentSent.set(dedupeKey, now);
  let delivered = 0;
  const errors: string[] = [];

  for (const cfg of configs) {
    try {
      const r = await fetch(`${DISCORD_API}/channels/${cfg.channel_id}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          content: `By: ${username} <@&${cfg.role_id}>`,
          allowed_mentions: { parse: [], roles: [String(cfg.role_id)] },
          embeds: [embed],
          components: [{ type: 1, components: buttons }],
        }),
      });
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
    return json({ error: errors[0] || "Failed to post to Discord." }, 502);
  }
  return json({
    ok: true,
    username,
    anime_id: animeId,
    delivered_servers: delivered,
    rating_source: ratingInfo.source,
    rating_display: ratingInfo.displayText,
    rating_value: ratingInfo.rating5,
  });
});
