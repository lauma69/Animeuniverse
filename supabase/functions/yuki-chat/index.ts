// ============================================================================
// YUKI CHAT — Complete Single-File Supabase Edge Function (index.ts)
// Uses ONLY your GEMINI_API_KEY secret (no model secret needed).
// Includes: Gemini API + Free-Tier Fallback, Universal AI Action Engine
// (Function Calling + Live Schema Sync), Per-User Memory, and ~80% Bucket Emojis.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const jsonRes = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", ...extra } });

// ── 1. GEMINI API CLIENT & FREE-TIER MODEL FALLBACK ─────────────────────────

const YUKI_FREE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "gemini-2.5-flash-lite",
];

const normModel = (raw: string) => String(raw || "").trim().replace(/^models\//i, "");
const isBlockedModel = (model: string): boolean => {
  const m = normModel(model).toLowerCase();
  return !m || m === "gemini-2.5-flash" || m.startsWith("gemini-2.5-flash-preview") ||
    m === "gemini-2.5-pro" || m.startsWith("gemini-2.5-pro-") || m.startsWith("gemini-2.0") ||
    m.startsWith("gemini-1.5") || m.startsWith("gemini-1.0") || m === "gemini-3.1-flash-lite-preview";
};

const disabledModels = new Set<string>();
const modelCooldownUntil = new Map<string, number>();
let lastWorkingModel = "";
let discoveredCache: { ts: number; models: string[] } = { ts: 0, models: [] };

type ContentPart = { text?: string; thought?: boolean; functionCall?: { name: string; args?: Record<string, unknown> } };
type Turn = { role: "user" | "model"; parts: ContentPart[] };
type ActionCall = { name: string; args: Record<string, unknown> };
type GeminiResult =
  | { ok: true; kind: "reply"; data: Record<string, unknown>; model: string }
  | { ok: true; kind: "function_calls"; calls: ActionCall[]; model: string }
  | { ok: false; status: number; code: string; error: string; switchReason: "disable" | "cooldown" | "none" };

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    message: { type: "STRING" }, expression: { type: "STRING" }, emotion: { type: "STRING" },
    include_emoji: { type: "BOOLEAN" }, emoji_mode: { type: "STRING" }, spoiler_warning: { type: "BOOLEAN" },
    suggested_anime_queries: { type: "ARRAY", items: { type: "STRING" } },
    memory_updates: {
      type: "OBJECT", nullable: true,
      properties: {
        profile_set: { type: "ARRAY", items: { type: "OBJECT", properties: { key: { type: "STRING" }, value: { type: "STRING" } } } },
        comm_pref_set: { type: "ARRAY", items: { type: "OBJECT", properties: { key: { type: "STRING" }, value: { type: "STRING" } } } },
        add_items: { type: "ARRAY", items: { type: "OBJECT", properties: { section: { type: "STRING" }, value: { type: "STRING" } } } },
        remove_items: { type: "ARRAY", items: { type: "OBJECT", properties: { section: { type: "STRING" }, value: { type: "STRING" } } } },
      },
    },
  },
  required: ["message", "expression", "emotion", "include_emoji", "emoji_mode"],
};

async function discoverModels(apiKey: string): Promise<string[]> {
  if (discoveredCache.models.length && Date.now() - discoveredCache.ts < 600_000) return discoveredCache.models;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 4500);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(apiKey)}`, { signal: ac.signal });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    const list: Array<{ name?: string; supportedGenerationMethods?: string[] }> = Array.isArray(data?.models) ? data.models : [];
    const score = (id: string) => id.startsWith("gemini-3.5-flash-lite") ? 100 : id.startsWith("gemini-3-flash") ? 95 : id.startsWith("gemini-3.1-flash-lite") ? 90 : id === "gemini-flash-lite-latest" ? 88 : id === "gemini-flash-latest" ? 86 : id.startsWith("gemini-2.5-flash-lite") ? 80 : 65;
    const matched = list
      .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => normModel(String(m?.name || "")))
      .filter((id) => {
        const l = id.toLowerCase();
        if (!l || isBlockedModel(l)) return false;
        if (/embedding|imagen|veo|tts|audio|live|aqa|bison|gecko|learnlm|robotics|computer-use|deep-research|thinking-exp|\b(pro|ultra|carbon|argon|neon)\b|-pro\b|-pro-|-ultra\b/i.test(l)) return false;
        return /^(gemini-(?:(?:3|4)[a-z0-9.-]*(?:flash|hydrogen)[a-z0-9.-]*|flash(?:-lite)?-latest|2\.5-flash-lite[a-z0-9.-]*)|gemma-(?:3|4)[a-z0-9.-]*)$/i.test(l);
      })
      .sort((a, b) => score(b.toLowerCase()) - score(a.toLowerCase()));
    discoveredCache = { ts: Date.now(), models: Array.from(new Set(matched)) };
    return discoveredCache.models;
  } catch { return []; } finally { clearTimeout(t); }
}

async function callGemini(
  apiKey: string, model: string, systemInstruction: string, contents: Turn[],
  temp: number, useSchema = true, timeoutMs = 12_000, enableTools = false,
): Promise<GeminiResult> {
  const cleanModel = normModel(model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const isGemma = cleanModel.toLowerCase().startsWith("gemma-");
  const attachTools = enableTools && !isGemma;
  const attachSchema = useSchema && !isGemma && !attachTools;
  const generationConfig: Record<string, unknown> = { temperature: temp, topP: 0.92, maxOutputTokens: 768 };
  if (attachSchema) { generationConfig.responseMimeType = "application/json"; generationConfig.responseSchema = RESPONSE_SCHEMA; }

  const body: Record<string, unknown> = isGemma
    ? { contents: [{ role: "user", parts: [{ text: `${systemInstruction}\n\nReturn ONLY valid JSON: { message, expression, emotion, include_emoji, emoji_mode, spoiler_warning, suggested_anime_queries }.` }] }, ...contents], generationConfig }
    : {
        systemInstruction: { parts: [{ text: systemInstruction }] }, contents, generationConfig,
        ...(attachTools ? { tools: [{ functionDeclarations: YUKI_TOOLS }], toolConfig: { functionCallingConfig: { mode: "AUTO" } } } : {}),
      };

  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const raw = await res.json().catch(() => null);
    const errMsg = String(raw?.error?.message || `HTTP ${res.status}`);
    if (res.status === 429 || /quota|rate limit|resource_exhausted|too many requests/i.test(errMsg)) {
      console.error(`[yuki-chat] ${cleanModel} 429: ${errMsg}`);
      return { ok: false, status: 429, code: "QUOTA_EXCEEDED", error: "Too many requests right now.", switchReason: "cooldown" };
    }
    if (!res.ok || !raw) {
      console.error(`[yuki-chat] ${cleanModel} HTTP ${res.status}: ${errMsg}`);
      if (res.status === 401 || /api key not valid|api_key_invalid|api key expired/i.test(errMsg)) {
        return { ok: false, status: 401, code: "INVALID_API_KEY", error: errMsg, switchReason: "none" };
      }
      if (res.status === 400 && attachTools) return await callGemini(apiKey, cleanModel, systemInstruction, contents, temp, true, timeoutMs, false);
      if (res.status === 400 && attachSchema) return await callGemini(apiKey, cleanModel, systemInstruction, contents, temp, false, timeoutMs, false);
      const unavail = res.status === 404 || res.status === 403 || /not found|no longer available|not supported|deprecated|retired|billing|paid tier|free tier|does not have access/i.test(errMsg);
      return { ok: false, status: res.status >= 400 && res.status < 600 ? res.status : 502, code: "UPSTREAM_ERROR", error: errMsg, switchReason: unavail ? "disable" : "cooldown" };
    }

    const parts: ContentPart[] = Array.isArray(raw?.candidates?.[0]?.content?.parts) ? raw.candidates[0].content.parts : [];
    const fnCalls = parts.filter((p) => Boolean(p?.functionCall?.name)).map((p) => ({
      name: String(p.functionCall!.name),
      args: p.functionCall!.args && typeof p.functionCall!.args === "object" ? p.functionCall!.args : {},
    }));
    if (fnCalls.length) { lastWorkingModel = cleanModel; return { ok: true, kind: "function_calls", calls: fnCalls.slice(0, 5), model: cleanModel }; }

    const visible = parts.filter((p) => !p?.thought && typeof p?.text === "string").map((p) => p.text || "").join("").trim();
    const txt = visible || parts.map((p) => p?.text || "").join("").trim();
    const s = txt.indexOf("{"), e = txt.lastIndexOf("}");
    try {
      const obj = JSON.parse(s >= 0 && e > s ? txt.slice(s, e + 1) : txt);
      if (!obj?.message) return { ok: false, status: 502, code: "INVALID_OUTPUT", error: "Empty reply.", switchReason: "cooldown" };
      lastWorkingModel = cleanModel;
      return { ok: true, kind: "reply", data: obj, model: cleanModel };
    } catch {
      if (txt.length >= 2) {
        lastWorkingModel = cleanModel;
        return { ok: true, kind: "reply", data: { message: txt.replace(/^```(?:json)?|```$/gi, "").trim(), expression: "smug", emotion: "smug", include_emoji: true, emoji_mode: "inline" }, model: cleanModel };
      }
      return { ok: false, status: 502, code: "INVALID_OUTPUT", error: "Malformed reply.", switchReason: "cooldown" };
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return { ok: false, status: 504, code: "TIMEOUT", error: "Timed out.", switchReason: "cooldown" };
    return { ok: false, status: 502, code: "UPSTREAM_ERROR", error: err instanceof Error ? err.message : "Network error.", switchReason: "cooldown" };
  } finally { clearTimeout(t); }
}

async function callGeminiWithFallback(
  apiKey: string, systemInstruction: string, contents: Turn[], temp: number, deadlineMs = Date.now() + 27_000, enableTools = false,
): Promise<GeminiResult> {
  const now = Date.now();
  const pool = Array.from(new Set([lastWorkingModel, ...YUKI_FREE_MODELS, ...discoveredCache.models].map(normModel).filter((m) => m && !isBlockedModel(m) && !disabledModels.has(m))));
  const healthy = pool.filter((m) => (modelCooldownUntil.get(m) || 0) <= now);
  const cooling = pool.filter((m) => (modelCooldownUntil.get(m) || 0) > now);
  const ordered = healthy.length ? [...healthy, ...cooling.slice(0, 1)] : cooling;
  const tried = new Set<string>();
  let lastErr: GeminiResult | null = null;

  const tryList = async (list: string[], firstMs: number) => {
    for (let i = 0; i < list.length; i++) {
      const rem = deadlineMs - Date.now();
      if (rem < 2800) break;
      const m = list[i]; tried.add(m);
      const res = await callGemini(apiKey, m, systemInstruction, contents, temp, !enableTools, Math.min(i === 0 ? firstMs : 9_000, rem), enableTools);
      if (res.ok) return res;
      lastErr = res;
      if (res.switchReason === "disable") { disabledModels.add(m); continue; }
      if (res.switchReason === "cooldown") { modelCooldownUntil.set(m, Date.now() + 45_000); continue; }
      return res;
    }
    return null;
  };

  const p1 = await tryList(ordered, 11_500);
  if (p1) return p1;
  if (deadlineMs - Date.now() >= 4500) {
    const live = (await discoverModels(apiKey)).filter((m) => !tried.has(m) && !disabledModels.has(m)).slice(0, 4);
    const p2 = await tryList(live, 9_000);
    if (p2) return p2;
  }
  return lastErr || { ok: false, status: 502, code: "UPSTREAM_ERROR", error: "Service busy.", switchReason: "none" };
}

// ── 2. UNIVERSAL AI ACTION ENGINE (GEMINI FUNCTION CALLING + RLS) ───────────

const S = (description: string) => ({ type: "STRING", description });
const I = (description: string) => ({ type: "INTEGER", description });
const N = (description: string) => ({ type: "NUMBER", description });
const B = (description: string) => ({ type: "BOOLEAN", description });

const YUKI_TOOLS = [
  { name: "manage_anime_library", description: "Add, remove, update_status, set_favorite, or list anime in the user's library (can also set rating or pin to Home).", parameters: { type: "OBJECT", properties: { operation: S("add|remove|update_status|set_favorite|list"), anime_title: S("Title or abbreviation"), anime_id: I("AniList ID"), status: S("watching|completed|plan_to_watch|on_hold|dropped"), rating: N("Optional 0.1..5.0 rating"), is_favorite: B("Favorite flag"), add_to_home: B("Also pin to Home") }, required: ["operation"] } },
  { name: "update_episode_progress", description: "Update watched episodes or mark series/movie/OVA/ONA/special completed.", parameters: { type: "OBJECT", properties: { anime_title: S("Title or abbreviation"), anime_id: I("AniList ID"), episodes_watched: I("Exact episode count >=0"), episode_delta: I("Delta e.g. +1/-1"), mark_completed: B("Mark completed") } } },
  { name: "manage_rating_and_review", description: "Rate any anime (0.1..5.0 stars; X/10 auto-scaled), post/write/edit a Community review or note on behalf of the user, or remove rating / delete review.", parameters: { type: "OBJECT", properties: { operation: S("set_rating|remove_rating|write_review|edit_review|delete_review"), anime_title: S("Title or abbreviation"), anime_id: I("AniList ID"), rating: N("0.1..5.0 stars or 1..10"), review_text: S("Review/post text max 500 chars"), status: S("Optional library status if also adding/updating library") }, required: ["operation"] } },
  { name: "manage_home_tracking", description: "Add anime to Home or remove from Home ONLY (keeps Library & Community content intact).", parameters: { type: "OBJECT", properties: { operation: S("add_to_home|remove_from_home"), anime_title: S("Title"), anime_id: I("AniList ID"), airing_day: I("1..7") }, required: ["operation"] } },
  { name: "manage_collections", description: "Manage custom anime lists: list, create, delete, add_anime, remove_anime.", parameters: { type: "OBJECT", properties: { operation: S("list|create|delete|add_anime|remove_anime"), collection_name: S("List name"), anime_title: S("Anime title"), anime_id: I("AniList ID"), visibility: S("private|community") }, required: ["operation"] } },
  { name: "search_and_inspect_anime", description: "Search anime on AniList, get details + user library status, optionally open detail page.", parameters: { type: "OBJECT", properties: { query: S("Search query"), anime_id: I("AniList ID"), open_detail: B("Open detail page") } } },
  { name: "update_user_profile", description: "Update user's own username, bio, or avatar preset.", parameters: { type: "OBJECT", properties: { username: S("2..30 chars"), bio: S("Up to 300 chars"), avatar_key: S("avatar_1..avatar_12") } } },
  { name: "update_appearance_and_settings", description: "Change theme_mode, accent_color, title_language, watchlist_layout, safe_mode, or Yuki settings.", parameters: { type: "OBJECT", properties: { theme_mode: S("DARK|LIGHT|SYSTEM"), accent_color: S("Color name or #RRGGBB"), title_language: S("ENGLISH|ROMAJI|NATIVE"), watchlist_layout: S("GRID|LIST"), safe_mode: B("Hide 18+"), yuki_language: S("en|hinglish|hi|ja|es"), yuki_animate_expressions: B("Toggle expressions"), yuki_personality_intensity: S("mild|classic|spicy") } } },
  { name: "control_reels", description: "Open or control Anime Reels playback. NEVER use for chat.", parameters: { type: "OBJECT", properties: { command: S("open|play|pause|toggle_play_pause|next|previous|mute|unmute|toggle_mute") }, required: ["command"] } },
  { name: "open_discovery_or_page", description: "Navigate to allowed app page/discovery feature. NEVER friends, chat, or notifications.", parameters: { type: "OBJECT", properties: { destination: S("home|discover|library|community|profile|settings|my_shuffle|daily_pick|top_anime|search|anime_detail"), search_query: S("Search query"), anime_title: S("Title"), anime_id: I("AniList ID"), library_filter_status: S("watching|completed|plan_to_watch|on_hold|dropped|all"), trigger_shuffle: B("Roll shuffle") }, required: ["destination"] } },
  { name: "recommend_anime_to_discord", description: "Trigger Discord anime recommendation (or search Discord server members) using Anime Universe's /recommend command. Can tag 1-5 specific Discord user(s) by name/username/ID (e.g. Oliver) OR tag the server role if target_users is empty, and also posts /recommend in that anime's Live Chat.", parameters: { type: "OBJECT", properties: { operation: S("recommend|search_members (default recommend)"), anime_title: S("Anime title or abbreviation to recommend"), anime_id: I("AniList ID if known"), target_users: { type: "ARRAY", items: { type: "STRING" }, description: "Discord member names, usernames, display names, or user IDs to tag (e.g. ['Oliver']). Leave empty to tag default server role." }, query: S("Member name query when operation=search_members"), note: S("Optional short recommendation note"), echo_live_chat: B("Also echo /recommend command in the anime's Live Chat (default true)") } } },
];

interface UserAnimeRow {
  anime_id?: number; status?: string | null; episode_progress?: number | null;
  total_episodes?: number | null; personal_rating?: number | null; is_favorite?: boolean | null;
  review_notes?: string | null; updated_at?: string | null;
  anime?: { anilist_id?: number; title_english?: string | null; title_romaji?: string | null; genres?: string[] | null; episodes?: number | null; format?: string | null } | null;
}
interface ReviewRow {
  anime_id?: number; rating?: number | null; note_text?: string | null;
  anime?: { title_english?: string | null; title_romaji?: string | null } | null;
}
interface ResolvedAnime {
  animeId: number; titleEnglish: string | null; titleRomaji: string; titleNative: string | null;
  displayTitle: string; coverImage: string; bannerImage: string | null; format: string | null; status: string | null;
  episodes: number | null; averageScore: number | null; genres: string[]; description: string;
  releaseYear: number | null; inUserLibrary: boolean; existingRow: UserAnimeRow | null;
}
interface ClientAction { type: string; payload: Record<string, string | number | boolean | null>; }
interface ActionResult {
  tool: string; ok: boolean; data?: Record<string, unknown>; error?: string; summary: string;
  refreshScopes: string[]; clientActions: ClientAction[]; animeCards: Record<string, unknown>[]; settingsPatch?: Record<string, unknown>;
}
// deno-lint-ignore no-explicit-any
interface ActionCtx { userClient: any; admin: any; userId: string; supabaseUrl: string; anonKey: string; authHeader: string; userAnimeRows: UserAnimeRow[]; reviewRows: ReviewRow[]; }

const ABBREV: Record<string, string> = {
  aot: "Attack on Titan", snk: "Attack on Titan", jjk: "Jujutsu Kaisen", fmab: "Fullmetal Alchemist: Brotherhood",
  fma: "Fullmetal Alchemist", hxh: "Hunter x Hunter", mha: "My Hero Academia", bnha: "My Hero Academia",
  op: "One Piece", ds: "Demon Slayer: Kimetsu no Yaiba", kny: "Demon Slayer: Kimetsu no Yaiba", csm: "Chainsaw Man",
  sao: "Sword Art Online", tg: "Tokyo Ghoul", dn: "Death Note", opm: "One-Punch Man", mp100: "Mob Psycho 100",
  cg: "Code Geass: Lelouch of the Rebellion", sg: "Steins;Gate", sl: "Solo Leveling", dbz: "Dragon Ball Z",
  bc: "Black Clover", frieren: "Frieren: Beyond Journey's End", sxf: "SPY x FAMILY", eva: "Neon Genesis Evangelion",
  tybw: "Bleach: Thousand-Year Blood War", goh: "The God of High School", tog: "Tower of God",
  rezero: "Re:ZERO -Starting Life in Another World-", vinland: "Vinland Saga", dandadan: "DAN DA DAN", bluelock: "Blue Lock",
};
const ACCENTS: Record<string, { preset: string; hex: string; label: string }> = {
  gold: { preset: "GOLD", hex: "#D4AF37", label: "Champagne Gold" }, rose: { preset: "ROSE", hex: "#F472B6", label: "Sakura Rose" },
  pink: { preset: "ROSE", hex: "#F472B6", label: "Sakura Pink" }, emerald: { preset: "EMERALD", hex: "#34D399", label: "Emerald Mint" },
  green: { preset: "EMERALD", hex: "#34D399", label: "Emerald Mint" }, indigo: { preset: "INDIGO", hex: "#818CF8", label: "Midnight Indigo" },
  violet: { preset: "INDIGO", hex: "#818CF8", label: "Indigo Violet" }, purple: { preset: "CUSTOM", hex: "#A855F7", label: "Purple" },
  lavender: { preset: "CUSTOM", hex: "#C084FC", label: "Lavender" }, blue: { preset: "CUSTOM", hex: "#38BDF8", label: "Ocean Blue" },
  cyan: { preset: "CUSTOM", hex: "#22D3EE", label: "Cyan" }, teal: { preset: "CUSTOM", hex: "#14B8A6", label: "Teal" },
  red: { preset: "CUSTOM", hex: "#EF4444", label: "Crimson Red" }, orange: { preset: "CUSTOM", hex: "#F97316", label: "Sunset Orange" },
  yellow: { preset: "CUSTOM", hex: "#EAB308", label: "Solar Yellow" }, white: { preset: "CUSTOM", hex: "#E2E8F0", label: "Silver White" },
};

const normStatus = (raw: unknown): string | null => {
  const s = String(raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["watching", "completed", "plan_to_watch", "on_hold", "dropped"].includes(s)) return s;
  if (["watch", "currently_watching", "watching_now"].includes(s)) return "watching";
  if (["complete", "finished", "done", "watched"].includes(s)) return "completed";
  if (["ptw", "plan", "planned", "watchlist", "want_to_watch", "to_watch"].includes(s)) return "plan_to_watch";
  if (["hold", "paused", "pause", "onhold"].includes(s)) return "on_hold";
  if (["drop", "quit", "abandoned"].includes(s)) return "dropped";
  return null;
};
const normRating = (raw: unknown): number | null => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const s = n > 5 && n <= 10 ? n / 2 : n;
  return s >= 0.1 && s <= 5.0 ? Number((Math.round(s * 10) / 10).toFixed(1)) : null;
};
const normMatch = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function fetchAniListOne(query: string, animeId?: number | null): Promise<ResolvedAnime | null> {
  const byId = Number.isInteger(animeId) && Number(animeId) > 0;
  const gql = byId
    ? `query($id:Int){Media(id:$id,type:ANIME){id format status episodes averageScore seasonYear startDate{year} genres description(asHtml:false) title{english romaji native} coverImage{large} bannerImage}}`
    : `query($s:String){Media(search:$s,type:ANIME){id format status episodes averageScore seasonYear startDate{year} genres description(asHtml:false) title{english romaji native} coverImage{large} bannerImage}}`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 4500);
  try {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: gql, variables: byId ? { id: Number(animeId) } : { s: query } }),
    });
    const m = (await res.json().catch(() => null))?.data?.Media;
    if (!m?.id) return null;
    const romaji = String(m.title?.romaji || m.title?.english || query || `Anime #${m.id}`).trim();
    const english = m.title?.english ? String(m.title.english).trim() : null;
    const desc = String(m.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const year = typeof m.seasonYear === "number" ? m.seasonYear : (typeof m.startDate?.year === "number" ? m.startDate.year : null);
    return {
      animeId: Number(m.id), titleEnglish: english, titleRomaji: romaji, titleNative: m.title?.native ? String(m.title.native).trim() : null,
      displayTitle: english || romaji, coverImage: String(m.coverImage?.large || ""), bannerImage: m.bannerImage ? String(m.bannerImage) : null,
      format: m.format ? String(m.format) : null, status: m.status ? String(m.status) : null,
      episodes: typeof m.episodes === "number" ? m.episodes : null, averageScore: typeof m.averageScore === "number" ? m.averageScore : null,
      genres: Array.isArray(m.genres) ? m.genres.map(String) : [], description: desc.length > 240 ? `${desc.slice(0, 237)}…` : desc,
      releaseYear: year, inUserLibrary: false, existingRow: null,
    };
  } catch { return null; } finally { clearTimeout(t); }
}

async function resolveAnime(ctx: ActionCtx, rawTitle?: unknown, rawId?: unknown, needMeta = false): Promise<ResolvedAnime | null> {
  const numId = Number(rawId), hasId = Number.isInteger(numId) && numId > 0;
  const raw = String(rawTitle || "").trim();
  const expanded = ABBREV[raw.toLowerCase().replace(/[^a-z0-9:]+/g, "")] || ABBREV[raw.toLowerCase()] || raw;
  const q = normMatch(expanded);
  let row: UserAnimeRow | null = hasId ? (ctx.userAnimeRows.find((r) => Number(r.anime_id) === numId) || null) : null;
  if (!row && q) {
    row = ctx.userAnimeRows.find((r) => normMatch(r.anime?.title_english || "") === q || normMatch(r.anime?.title_romaji || "") === q) || null;
    if (!row && q.length >= 3) {
      row = ctx.userAnimeRows.filter((r) => {
        const en = normMatch(r.anime?.title_english || ""), ro = normMatch(r.anime?.title_romaji || "");
        return en.includes(q) || ro.includes(q) || (en.length >= 4 && q.includes(en)) || (ro.length >= 4 && q.includes(ro));
      }).sort((a, b) => (a.anime?.title_english || a.anime?.title_romaji || "").length - (b.anime?.title_english || b.anime?.title_romaji || "").length)[0] || null;
    }
  }
  if (row && !needMeta) {
    const en = row.anime?.title_english || null, ro = row.anime?.title_romaji || en || expanded || `Anime #${row.anime_id}`;
    return {
      animeId: Number(row.anime_id), titleEnglish: en, titleRomaji: ro, titleNative: null, displayTitle: en || ro,
      coverImage: "", bannerImage: null, format: row.anime?.format || null, status: null,
      episodes: row.total_episodes ?? row.anime?.episodes ?? null, averageScore: null,
      genres: Array.isArray(row.anime?.genres) ? row.anime!.genres! : [], description: "", releaseYear: null,
      inUserLibrary: true, existingRow: row,
    };
  }
  if (!hasId && !expanded) return null;
  const fetched = await fetchAniListOne(expanded, hasId ? numId : null);
  if (!fetched) return null;
  const existing = row || ctx.userAnimeRows.find((r) => Number(r.anime_id) === fetched.animeId) || null;
  fetched.inUserLibrary = Boolean(existing); fetched.existingRow = existing;
  return fetched;
}

const toCard = (a: ResolvedAnime) => ({
  animeId: a.animeId, title: a.displayTitle, coverImage: a.coverImage,
  summary: a.description.length > 145 ? `${a.description.slice(0, 142)}…` : a.description,
  genres: a.genres.slice(0, 3), ratingStars: a.averageScore ? Number((Math.round((a.averageScore / 20) * 10) / 10).toFixed(1)) : null,
  episodes: a.episodes, year: a.releaseYear, format: a.format,
});

function syncLocalLibCache(ctx: ActionCtx, a: ResolvedAnime, patch: Partial<UserAnimeRow>) {
  const idx = ctx.userAnimeRows.findIndex((r) => Number(r.anime_id) === a.animeId);
  const base: UserAnimeRow = idx >= 0 ? ctx.userAnimeRows[idx] : {
    anime_id: a.animeId,
    anime: { anilist_id: a.animeId, title_english: a.titleEnglish, title_romaji: a.titleRomaji, genres: a.genres, episodes: a.episodes, format: a.format },
  };
  const updated = { ...base, ...patch, updated_at: new Date().toISOString() };
  if (idx >= 0) ctx.userAnimeRows[idx] = updated; else ctx.userAnimeRows.unshift(updated);
}

// Ensures shared public.anime catalog row exists using exact live columns from app.js
async function ensureCatalog(ctx: ActionCtx, a: ResolvedAnime): Promise<string | null> {
  if (a.inUserLibrary && !a.coverImage) return null;
  const row = {
    anilist_id: a.animeId,
    title_english: (a.titleEnglish || a.displayTitle || "Anime").slice(0, 140),
    title_romaji: (a.titleRomaji || a.displayTitle || `Anime #${a.animeId}`).slice(0, 140),
    title_native: a.titleNative ? a.titleNative.slice(0, 100) : null,
    cover_image: a.coverImage || "",
    banner_image: a.bannerImage || null,
    format: a.format || "TV",
    status: a.status || "FINISHED",
    episodes: a.episodes,
    average_score: a.averageScore,
    genres: a.genres.slice(0, 6),
    release_year: a.releaseYear,
  };
  const r1 = await ctx.userClient.from("anime").upsert(row, { onConflict: "anilist_id" });
  if (!r1.error) return null;
  const r2 = await ctx.admin.from("anime").upsert(row, { onConflict: "anilist_id" });
  if (r2.error) { console.error("[yuki-chat] ensureCatalog error:", r2.error.message); return r2.error.message || "Catalog sync failed"; }
  return null;
}

// Posts or updates a rating/review in Community (community_notes), mirroring app.js syncCommunityNoteCloud
async function syncCommunityNote(ctx: ActionCtx, animeId: number, rating: number | null, noteText: string): Promise<string | null> {
  const cleanNote = String(noteText || "").trim().slice(0, 500);
  if (rating === null && !cleanNote) return "Provide a rating or review text.";
  await ctx.userClient.from("community_members").upsert({ user_id: ctx.userId, role: "member", status: "active" }, { onConflict: "user_id" }).then(() => {}, () => {});
  const rpc = await ctx.userClient.rpc("upsert_community_note", { p_anime_id: animeId, p_rating: rating, p_note_text: cleanNote });
  if (!rpc.error) return null;
  const up = await ctx.userClient.from("community_notes").upsert(
    { user_id: ctx.userId, anime_id: animeId, rating, note_text: cleanNote },
    { onConflict: "user_id,anime_id" },
  );
  if (up.error) { console.error("[yuki-chat] syncCommunityNote error:", up.error.message); return up.error.message || "Community post failed"; }
  return null;
}

async function getExistingCommunityNote(ctx: ActionCtx, animeId: number): Promise<{ rating: number | null; note_text: string } | null> {
  const { data } = await ctx.userClient.from("community_notes").select("rating,note_text").eq("user_id", ctx.userId).eq("anime_id", animeId).maybeSingle();
  return data ? { rating: data.rating !== null && data.rating !== undefined ? Number(data.rating) : null, note_text: String(data.note_text || "") } : null;
}

async function addToHomeSafe(ctx: ActionCtx, animeId: number, airingDay: number | null): Promise<string | null> {
  const d = airingDay && airingDay >= 1 && airingDay <= 7 ? airingDay : null;
  const rpc = await ctx.userClient.rpc("add_to_home", { p_anime_id: animeId, p_airing_day: d });
  if (!rpc.error) return null;
  const up = await ctx.userClient.from("home_tracking").upsert({ user_id: ctx.userId, anime_id: animeId, airing_day_of_week: d }, { onConflict: "user_id,anime_id" });
  return up.error ? (up.error.message || "Add Home failed") : null;
}

async function removeFromHomeSafe(ctx: ActionCtx, animeId: number): Promise<string | null> {
  const rpc = await ctx.userClient.rpc("remove_from_home", { p_anime_id: animeId });
  if (!rpc.error) return null;
  const del = await ctx.userClient.from("home_tracking").delete().eq("user_id", ctx.userId).eq("anime_id", animeId);
  return del.error ? (del.error.message || "Remove Home failed") : null;
}

// deno-lint-ignore no-explicit-any
async function callDiscordRecommend(ctx: ActionCtx, payload: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: any }> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 11_000);
  try {
    const res = await fetch(`${ctx.supabaseUrl.replace(/\/+$/, "")}/functions/v1/discord-recommend`, {
      method: "POST", signal: ac.signal,
      headers: { Authorization: ctx.authHeader, apikey: ctx.anonKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 504, data: { error: err instanceof Error ? err.message : "Discord request timed out." } };
  } finally { clearTimeout(t); }
}

async function executeAction(call: ActionCall, ctx: ActionCtx): Promise<ActionResult> {
  const tool = String(call.name || "").trim();
  const args = call.args && typeof call.args === "object" ? call.args : {};
  const fail = (error: string, summary: string): ActionResult => ({ tool, ok: false, error, summary, refreshScopes: [], clientActions: [], animeCards: [] });
  const ok = (data: Record<string, unknown>, summary: string, refreshScopes: string[] = [], clientActions: ClientAction[] = [], animeCards: Record<string, unknown>[] = [], settingsPatch?: Record<string, unknown>): ActionResult =>
    ({ tool, ok: true, data, summary, refreshScopes, clientActions, animeCards, settingsPatch });

  if (/\b(friend|friends|chat|message|dm|notification|notifications|notify)\b/i.test(tool)) return fail("Outside allowed scope.", "Blocked");

  switch (tool) {
    case "manage_anime_library": {
      const op = String(args.operation || "").trim().toLowerCase();
      if (op === "list") {
        const st = normStatus(args.status);
        const rows = st ? ctx.userAnimeRows.filter((r) => r.status === st) : ctx.userAnimeRows;
        return ok({ filter: st || "all", count: rows.length, items: rows.slice(0, 25).map((r) => ({ title: r.anime?.title_english || r.anime?.title_romaji || `Anime #${r.anime_id}`, status: r.status, ep: `${r.episode_progress || 0}/${r.total_episodes || r.anime?.episodes || "?"}`, rating: r.personal_rating })) }, `Listed ${rows.length} anime`);
      }
      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, op === "add");
      if (!anime) return fail("Could not find that anime title.", "Anime not found");
      if (op === "add" || op === "update_status") {
        const catErr = await ensureCatalog(ctx, anime);
        if (catErr) return fail(catErr, `Catalog sync failed for ${anime.displayTitle}`);
        const nextStatus = normStatus(args.status) || anime.existingRow?.status || "plan_to_watch";
        const isDone = nextStatus === "completed";
        const tot = anime.episodes ?? anime.existingRow?.total_episodes ?? (["MOVIE", "SPECIAL"].includes(String(anime.format || "").toUpperCase()) ? 1 : null);
        const nextEp = isDone && tot && tot > 0 ? tot : (anime.existingRow?.episode_progress ?? 0);
        const parsedRating = args.rating !== undefined ? normRating(args.rating) : (anime.existingRow?.personal_rating ?? null);
        const { error } = await ctx.userClient.from("user_anime").upsert({
          user_id: ctx.userId, anime_id: anime.animeId, status: nextStatus, episode_progress: nextEp,
          total_episodes: tot, personal_rating: parsedRating, review_notes: anime.existingRow?.review_notes ?? "",
          is_favorite: anime.existingRow?.is_favorite ?? false, updated_at: new Date().toISOString(),
        }, { onConflict: "user_id,anime_id" });
        if (error) return fail(error.message || "Library update failed.", `Failed updating ${anime.displayTitle}`);
        syncLocalLibCache(ctx, anime, { status: nextStatus, episode_progress: nextEp, total_episodes: tot, personal_rating: parsedRating });
        const scopes = ["library"];
        if (parsedRating !== null && args.rating !== undefined) {
          const existingNote = await getExistingCommunityNote(ctx, anime.animeId);
          const nErr = await syncCommunityNote(ctx, anime.animeId, parsedRating, existingNote?.note_text || "");
          if (!nErr) scopes.push("reviews");
        }
        if (args.add_to_home === true && nextStatus !== "completed" && nextStatus !== "dropped") {
          const hErr = await addToHomeSafe(ctx, anime.animeId, null);
          if (!hErr) scopes.push("home");
        } else if (nextStatus === "completed" || nextStatus === "dropped") scopes.push("home");
        return ok({ anime_id: anime.animeId, title: anime.displayTitle, status: nextStatus, episode_progress: nextEp, rating: parsedRating }, `${op === "add" ? "Added" : "Updated"} ${anime.displayTitle} (${nextStatus})`, scopes, [], op === "add" && anime.coverImage ? [toCard(anime)] : []);
      }
      if (op === "remove") {
        if (!anime.inUserLibrary) return fail(`${anime.displayTitle} is not in your library.`, "Not in library");
        await ctx.userClient.from("home_tracking").delete().eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
        const { error } = await ctx.userClient.from("user_anime").delete().eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
        if (!error) ctx.userAnimeRows = ctx.userAnimeRows.filter((r) => Number(r.anime_id) !== anime.animeId);
        return error ? fail(error.message, "Remove failed") : ok({ title: anime.displayTitle, removed: true }, `Removed ${anime.displayTitle}`, ["library", "home"]);
      }
      if (op === "set_favorite") {
        const catErr = await ensureCatalog(ctx, anime);
        if (catErr) return fail(catErr, "Catalog sync failed");
        const fav = args.is_favorite !== false;
        const { error } = await ctx.userClient.from("user_anime").upsert({
          user_id: ctx.userId, anime_id: anime.animeId, status: anime.existingRow?.status || "watching",
          episode_progress: anime.existingRow?.episode_progress ?? 0, total_episodes: anime.episodes ?? anime.existingRow?.total_episodes ?? null,
          personal_rating: anime.existingRow?.personal_rating ?? null, review_notes: anime.existingRow?.review_notes ?? "",
          is_favorite: fav, updated_at: new Date().toISOString(),
        }, { onConflict: "user_id,anime_id" });
        if (!error) syncLocalLibCache(ctx, anime, { is_favorite: fav });
        return error ? fail(error.message, "Favorite failed") : ok({ title: anime.displayTitle, is_favorite: fav }, `${fav ? "Favorited" : "Unfavorited"} ${anime.displayTitle}`, ["library"]);
      }
      return fail(`Unsupported op: ${op}`, "Invalid op");
    }

    case "update_episode_progress": {
      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, false);
      if (!anime) return fail("Could not identify that anime.", "Anime not found");
      const catErr = await ensureCatalog(ctx, anime);
      if (catErr) return fail(catErr, "Catalog sync failed");
      const curEp = Number(anime.existingRow?.episode_progress || 0);
      const tot = anime.episodes ?? anime.existingRow?.total_episodes ?? (["MOVIE", "SPECIAL"].includes(String(anime.format || "").toUpperCase()) ? 1 : null);
      let nextEp = curEp;
      if (args.mark_completed === true) nextEp = tot && tot > 0 ? tot : Math.max(1, curEp);
      else if (typeof args.episodes_watched === "number" && Number.isFinite(args.episodes_watched)) nextEp = Math.max(0, Math.min(5000, Math.floor(args.episodes_watched)));
      else if (typeof args.episode_delta === "number" && Number.isFinite(args.episode_delta)) nextEp = Math.max(0, Math.min(5000, curEp + Math.trunc(args.episode_delta)));
      if (tot && tot > 0 && nextEp > tot) nextEp = tot;
      const nextStatus = (args.mark_completed === true || (tot && tot > 0 && nextEp >= tot)) ? "completed" : (anime.existingRow?.status || "watching");
      if (!anime.inUserLibrary) {
        const { error: insErr } = await ctx.userClient.from("user_anime").upsert({
          user_id: ctx.userId, anime_id: anime.animeId, status: nextStatus, episode_progress: nextEp,
          total_episodes: tot, updated_at: new Date().toISOString(),
        }, { onConflict: "user_id,anime_id" });
        if (insErr) return fail(insErr.message, "Progress failed");
      }
      const rpcRes = await ctx.userClient.rpc("update_episode_progress", { p_anime_id: anime.animeId, p_watched_episodes: nextEp });
      if (rpcRes.error || args.mark_completed === true) {
        const { error: uErr } = await ctx.userClient.from("user_anime").update({
          episode_progress: nextEp, status: nextStatus, total_episodes: tot, updated_at: new Date().toISOString(),
        }).eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
        if (uErr && rpcRes.error) return fail(uErr.message, "Progress failed");
      }
      syncLocalLibCache(ctx, anime, { episode_progress: nextEp, status: nextStatus, total_episodes: tot });
      return ok({ title: anime.displayTitle, episodes_watched: nextEp, total_episodes: tot, status: nextStatus }, `Updated ${anime.displayTitle} to ep ${nextEp}${tot ? `/${tot}` : ""}`, ["library", "home"]);
    }

    case "manage_rating_and_review": {
      const op = String(args.operation || "").trim().toLowerCase();
      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, false);
      if (!anime) return fail("Could not find that anime.", "Anime not found");
      const catErr = await ensureCatalog(ctx, anime);
      if (catErr) return fail(catErr, "Catalog sync failed");

      if (op === "set_rating") {
        const rating = normRating(args.rating);
        if (rating === null) return fail("Rating must be 0.1–5.0 stars (or 1–10).", "Invalid rating");
        const existingNote = await getExistingCommunityNote(ctx, anime.animeId);
        const noteText = typeof args.review_text === "string" && args.review_text.trim()
          ? args.review_text.trim().slice(0, 500)
          : (existingNote?.note_text || anime.existingRow?.review_notes || "");
        const noteErr = await syncCommunityNote(ctx, anime.animeId, rating, noteText);
        if (noteErr) return fail(noteErr, `Failed rating ${anime.displayTitle}`);
        const reqStatus = normStatus(args.status);
        if (anime.inUserLibrary || reqStatus) {
          const st = reqStatus || anime.existingRow?.status || "completed";
          const tot = anime.episodes ?? anime.existingRow?.total_episodes ?? null;
          const ep = st === "completed" && tot && tot > 0 ? tot : (anime.existingRow?.episode_progress ?? 0);
          await ctx.userClient.from("user_anime").upsert({
            user_id: ctx.userId, anime_id: anime.animeId, status: st, episode_progress: ep, total_episodes: tot,
            personal_rating: rating, review_notes: noteText, is_favorite: anime.existingRow?.is_favorite ?? false,
            updated_at: new Date().toISOString(),
          }, { onConflict: "user_id,anime_id" });
          syncLocalLibCache(ctx, anime, { status: st, personal_rating: rating, review_notes: noteText });
        }
        return ok({ title: anime.displayTitle, rating, posted_to_community: true }, `Rated ${anime.displayTitle} ${rating}/5`, ["library", "reviews"], [], anime.coverImage ? [toCard(anime)] : []);
      }

      if (op === "remove_rating") {
        if (anime.inUserLibrary) {
          const { error } = await ctx.userClient.from("user_anime").update({ personal_rating: null, updated_at: new Date().toISOString() }).eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
          if (error) return fail(error.message, "Remove rating failed");
          syncLocalLibCache(ctx, anime, { personal_rating: null });
        }
        const existingNote = await getExistingCommunityNote(ctx, anime.animeId);
        if (existingNote) {
          if (existingNote.note_text.trim().length > 0) {
            await ctx.userClient.from("community_notes").update({ rating: null, updated_at: new Date().toISOString() }).eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
          } else {
            await ctx.userClient.from("community_notes").delete().eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
          }
        }
        return ok({ title: anime.displayTitle, rating: null }, `Removed rating for ${anime.displayTitle}`, ["library", "reviews"]);
      }

      if (op === "write_review" || op === "edit_review" || op === "post_review") {
        const noteText = String(args.review_text || "").trim().slice(0, 500);
        if (!noteText) return fail("Review text cannot be empty.", "Empty review");
        const existingNote = await getExistingCommunityNote(ctx, anime.animeId);
        const rating = args.rating !== undefined ? normRating(args.rating) : (existingNote?.rating ?? anime.existingRow?.personal_rating ?? null);
        const noteErr = await syncCommunityNote(ctx, anime.animeId, rating, noteText);
        if (noteErr) return fail(noteErr, "Review post failed");
        if (anime.inUserLibrary) {
          await ctx.userClient.from("user_anime").update({
            review_notes: noteText, ...(rating !== null ? { personal_rating: rating } : {}), updated_at: new Date().toISOString(),
          }).eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
          syncLocalLibCache(ctx, anime, { review_notes: noteText, ...(rating !== null ? { personal_rating: rating } : {}) });
        }
        return ok({ title: anime.displayTitle, rating, review_text: noteText, posted_to_community: true }, `Posted review for ${anime.displayTitle}`, ["library", "reviews"], [], anime.coverImage ? [toCard(anime)] : []);
      }

      if (op === "delete_review") {
        const { error } = await ctx.userClient.from("community_notes").delete().eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
        if (anime.inUserLibrary) {
          await ctx.userClient.from("user_anime").update({ review_notes: "", updated_at: new Date().toISOString() }).eq("user_id", ctx.userId).eq("anime_id", anime.animeId);
          syncLocalLibCache(ctx, anime, { review_notes: "" });
        }
        return error ? fail(error.message, "Delete review failed") : ok({ title: anime.displayTitle, review_deleted: true }, `Deleted review for ${anime.displayTitle}`, ["library", "reviews"]);
      }
      return fail(`Unsupported review op: ${op}`, "Invalid op");
    }

    case "manage_home_tracking": {
      const op = String(args.operation || "").trim().toLowerCase();
      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, op === "add_to_home");
      if (!anime) return fail("Could not find that anime.", "Anime not found");
      if (op === "add_to_home") {
        const catErr = await ensureCatalog(ctx, anime);
        if (catErr) return fail(catErr, "Catalog sync failed");
        if (!anime.inUserLibrary) {
          await ctx.userClient.from("user_anime").upsert({
            user_id: ctx.userId, anime_id: anime.animeId, status: "watching", episode_progress: 0,
            total_episodes: anime.episodes ?? null, updated_at: new Date().toISOString(),
          }, { onConflict: "user_id,anime_id" });
          syncLocalLibCache(ctx, anime, { status: "watching", episode_progress: 0 });
        }
        const d = Number(args.airing_day);
        const hErr = await addToHomeSafe(ctx, anime.animeId, Number.isInteger(d) && d >= 1 && d <= 7 ? d : null);
        return hErr ? fail(hErr, "Add Home failed") : ok({ title: anime.displayTitle, on_home: true }, `Added ${anime.displayTitle} to Home`, ["home", "library"]);
      }
      if (op === "remove_from_home") {
        const hErr = await removeFromHomeSafe(ctx, anime.animeId);
        return hErr ? fail(hErr, "Remove Home failed") : ok({ title: anime.displayTitle, on_home: false, library_preserved: true }, `Removed ${anime.displayTitle} from Home`, ["home"]);
      }
      return fail(`Unsupported Home op: ${op}`, "Invalid op");
    }

    case "manage_collections": {
      const op = String(args.operation || "").trim().toLowerCase();
      const name = String(args.collection_name || "").trim().slice(0, 64);
      if (op === "list") {
        const { data, error } = await ctx.userClient.from("collections").select("id,name,visibility,collection_anime(anime_id)").eq("creator_id", ctx.userId).limit(20);
        return error ? fail(error.message, "Load lists failed") : ok({ collections: (data || []).map((c: { name: string; visibility: string; collection_anime?: unknown[] }) => ({ name: c.name, visibility: c.visibility, count: c.collection_anime?.length || 0 })) }, `Listed ${(data || []).length} lists`);
      }
      if (!name) return fail("Need a list name.", "Missing name");
      if (op === "create") {
        const { data, error } = await ctx.userClient.from("collections").insert({ creator_id: ctx.userId, name, visibility: String(args.visibility || "").toLowerCase() === "community" ? "community" : "private" }).select("id,name,visibility").single();
        return error ? fail(error.message, "Create failed") : ok(data, `Created "${data.name}"`, ["collections"]);
      }
      const { data: cols } = await ctx.userClient.from("collections").select("id,name").eq("creator_id", ctx.userId).limit(40);
      const col = (cols || []).find((c: { name: string }) => c.name.toLowerCase() === name.toLowerCase()) || (cols || []).find((c: { name: string }) => c.name.toLowerCase().includes(name.toLowerCase()));
      if (!col) return fail(`No list named "${name}".`, "List not found");
      if (op === "delete") {
        const { error } = await ctx.userClient.from("collections").delete().eq("id", col.id).eq("creator_id", ctx.userId);
        return error ? fail(error.message, "Delete failed") : ok({ deleted: true, name: col.name }, `Deleted "${col.name}"`, ["collections"]);
      }
      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, op === "add_anime");
      if (!anime) return fail("Could not find that anime.", "Anime not found");
      if (op === "add_anime") {
        const catErr = await ensureCatalog(ctx, anime);
        if (catErr) return fail(catErr, "Catalog sync failed");
        const { error } = await ctx.userClient.from("collection_anime").upsert({ collection_id: col.id, anime_id: anime.animeId }, { onConflict: "collection_id,anime_id" });
        return error ? fail(error.message, "Add failed") : ok({ collection: col.name, title: anime.displayTitle }, `Added ${anime.displayTitle} to "${col.name}"`, ["collections"]);
      }
      if (op === "remove_anime") {
        const { error } = await ctx.userClient.from("collection_anime").delete().eq("collection_id", col.id).eq("anime_id", anime.animeId);
        return error ? fail(error.message, "Remove failed") : ok({ collection: col.name, title: anime.displayTitle }, `Removed ${anime.displayTitle} from "${col.name}"`, ["collections"]);
      }
      return fail(`Unsupported list op: ${op}`, "Invalid op");
    }

    case "search_and_inspect_anime": {
      const anime = await resolveAnime(ctx, args.query || args.anime_title, args.anime_id, true);
      if (!anime) return fail("No matching anime found.", "Not found");
      const ca: ClientAction[] = args.open_detail === true ? [{ type: "open_page", payload: { destination: "anime_detail", anime_id: anime.animeId, anime_title: anime.displayTitle } }] : [];
      return ok({ title: anime.displayTitle, format: anime.format, episodes: anime.episodes, year: anime.releaseYear, genres: anime.genres.slice(0, 5), summary: anime.description, in_library: anime.inUserLibrary, user_status: anime.existingRow?.status || null, user_rating: anime.existingRow?.personal_rating ?? null }, `Inspected ${anime.displayTitle}`, [], ca, anime.coverImage ? [toCard(anime)] : []);
    }

    case "update_user_profile": {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      const changed: string[] = [];
      if (typeof args.username === "string" && args.username.trim()) {
        const u = args.username.trim().replace(/^@+/, "");
        if (u.length < 2 || u.length > 30 || !/^[a-zA-Z0-9._ -]+$/.test(u)) return fail("Username must be 2–30 valid chars.", "Invalid username");
        const { data: dup } = await ctx.userClient.from("profiles").select("id").ilike("username", u).neq("id", ctx.userId).limit(1);
        if (Array.isArray(dup) && dup.length) return fail(`Username "${u}" is already taken.`, "Username taken");
        patch.username = u; changed.push(`username -> ${u}`);
      }
      if (typeof args.bio === "string") { patch.bio = args.bio.trim().slice(0, 300); changed.push("bio"); }
      if (typeof args.avatar_key === "string" && /^avatar_[a-zA-Z0-9_-]{1,24}$/.test(args.avatar_key.trim())) { patch.avatar_key = args.avatar_key.trim(); changed.push("avatar"); }
      if (!changed.length) return fail("Specify username, bio, or avatar.", "No changes");
      const { error } = await ctx.userClient.from("profiles").update(patch).eq("id", ctx.userId);
      if (error) return fail(error.code === "23505" ? "Username already taken." : error.message, "Profile update failed");
      const payload: Record<string, string | number | boolean | null> = {};
      if (patch.username) payload.username = String(patch.username);
      if (typeof patch.bio === "string") payload.bio = patch.bio;
      if (patch.avatar_key) payload.avatar_key = String(patch.avatar_key);
      return ok({ changed, ...payload }, `Updated profile (${changed.join(", ")})`, ["profile"], [{ type: "sync_profile", payload }]);
    }

    case "update_appearance_and_settings": {
      const payload: Record<string, string | number | boolean | null> = {};
      const sp: Record<string, unknown> = {};
      const applied: string[] = [];
      if (typeof args.theme_mode === "string" && ["DARK", "LIGHT", "SYSTEM"].includes(args.theme_mode.trim().toUpperCase())) { payload.theme_mode = args.theme_mode.trim().toUpperCase(); applied.push(`theme=${payload.theme_mode}`); }
      if (args.accent_color !== undefined) {
        const s = String(args.accent_color || "").trim();
        const c = ACCENTS[s.toLowerCase().replace(/[^a-z]/g, "")] || (/^#[0-9a-f]{6}$/i.test(s) ? { preset: "CUSTOM", hex: s.toUpperCase(), label: s.toUpperCase() } : null);
        if (c) { payload.accent_preset = c.preset; payload.accent_hex = c.hex; payload.accent_label = c.label; applied.push(`accent=${c.label}`); }
      }
      if (typeof args.title_language === "string" && ["ENGLISH", "ROMAJI", "NATIVE"].includes(args.title_language.trim().toUpperCase())) { payload.title_language = args.title_language.trim().toUpperCase(); applied.push(`titles=${payload.title_language}`); }
      if (typeof args.watchlist_layout === "string" && ["GRID", "LIST"].includes(args.watchlist_layout.trim().toUpperCase())) { payload.watchlist_layout = args.watchlist_layout.trim().toUpperCase(); applied.push(`layout=${payload.watchlist_layout}`); }
      if (typeof args.safe_mode === "boolean") { payload.safe_mode = args.safe_mode; applied.push(`safe_mode=${args.safe_mode}`); }
      if (typeof args.yuki_language === "string" && args.yuki_language.trim()) { payload.yuki_language = args.yuki_language.trim().slice(0, 32); sp.preferred_language = payload.yuki_language; applied.push(`lang=${payload.yuki_language}`); }
      if (typeof args.yuki_animate_expressions === "boolean") { payload.yuki_animate_expressions = args.yuki_animate_expressions; sp.animate_expressions = args.yuki_animate_expressions; applied.push("expressions"); }
      if (typeof args.yuki_personality_intensity === "string" && ["mild", "classic", "spicy"].includes(args.yuki_personality_intensity.trim().toLowerCase())) { payload.yuki_personality_intensity = args.yuki_personality_intensity.trim().toLowerCase(); sp.personality_intensity = payload.yuki_personality_intensity; applied.push("intensity"); }
      if (!applied.length) return fail("No valid setting changes specified.", "No changes");
      return ok({ applied, ...payload }, `Updated settings (${applied.join(", ")})`, ["settings"], [{ type: "update_settings", payload }], [], Object.keys(sp).length ? sp : undefined);
    }

    case "control_reels": {
      const cmd = String(args.command || "open").trim().toLowerCase();
      if (!["open", "play", "pause", "toggle_play_pause", "next", "previous", "mute", "unmute", "toggle_mute"].includes(cmd)) return fail(`Invalid reel command: ${cmd}`, "Invalid reel");
      return ok({ command: cmd }, `Reels: ${cmd}`, [], [{ type: "control_reels", payload: { command: cmd } }]);
    }

    case "open_discovery_or_page": {
      const dest = String(args.destination || "").trim().toLowerCase();
      if (!["home", "discover", "library", "community", "profile", "settings", "my_shuffle", "daily_pick", "top_anime", "search", "anime_detail"].includes(dest)) return fail("Page unavailable.", "Invalid page");
      const payload: Record<string, string | number | boolean | null> = { destination: dest };
      let cards: Record<string, unknown>[] = [];
      if (dest === "anime_detail") {
        const anime = await resolveAnime(ctx, args.anime_title || args.search_query, args.anime_id, true);
        if (!anime) return fail("Could not find that anime.", "Anime not found");
        payload.anime_id = anime.animeId; payload.anime_title = anime.displayTitle;
        if (anime.coverImage) cards = [toCard(anime)];
      }
      if (typeof args.search_query === "string" && args.search_query.trim()) payload.search_query = args.search_query.trim().slice(0, 100);
      if (typeof args.library_filter_status === "string") { const st = normStatus(args.library_filter_status) || (args.library_filter_status.trim().toLowerCase() === "all" ? "all" : null); if (st) payload.library_filter_status = st; }
      if (args.trigger_shuffle === true || dest === "my_shuffle") payload.trigger_shuffle = true;
      return ok(payload, `Opened ${dest}`, [], [{ type: "open_page", payload }], cards);
    }

    case "recommend_anime_to_discord": {
      const op = String(args.operation || "recommend").trim().toLowerCase();
      if (op === "search_members") {
        const q = String(args.query || (Array.isArray(args.target_users) ? args.target_users[0] : args.target_users) || "").trim().replace(/^@+/, "");
        const sr = await callDiscordRecommend(ctx, { action: "search_members", query: q, limit: 10 });
        if (!sr.ok && !Array.isArray(sr.data?.members)) return fail(String(sr.data?.error || "Could not search Discord members."), "Discord search failed");
        const members = Array.isArray(sr.data?.members) ? sr.data.members.map((m: { id?: string; username?: string; display_name?: string }) => ({ id: m.id, username: m.username, display_name: m.display_name })) : [];
        return ok({ query: q, count: members.length, members }, `Found ${members.length} Discord member(s)`);
      }

      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, true);
      if (!anime) return fail("Could not find that anime to recommend.", "Anime not found");
      await ensureCatalog(ctx, anime);

      const rawTargets: string[] = [];
      if (Array.isArray(args.target_users)) rawTargets.push(...args.target_users.map(String));
      else if (typeof args.target_users === "string" && args.target_users.trim()) rawTargets.push(...args.target_users.split(/[,;&]+/));
      else if (typeof args.query === "string" && args.query.trim()) rawTargets.push(args.query);
      const cleanTargets = Array.from(new Set(rawTargets.map((s) => s.trim().replace(/^@+/, "")).filter(Boolean))).slice(0, 5);

      const targetDiscordUsers: Array<Record<string, string>> = [];
      for (const tName of cleanTargets) {
        if (/^[0-9]{15,22}$/.test(tName)) {
          targetDiscordUsers.push({ id: tName, query: tName });
          continue;
        }
        const sr = await callDiscordRecommend(ctx, { action: "search_members", query: tName, limit: 8 });
        const best = Array.isArray(sr.data?.members) && sr.data.members.length ? sr.data.members[0] : null;
        if (best?.id) {
          targetDiscordUsers.push({
            id: String(best.id), guild_id: String(best.guild_id || ""),
            username: String(best.username || tName), display_name: String(best.display_name || best.username || tName), query: tName,
          });
        } else {
          targetDiscordUsers.push({ query: tName });
        }
      }

      const existingNote = await getExistingCommunityNote(ctx, anime.animeId);
      const personalRating = existingNote?.rating ?? anime.existingRow?.personal_rating ?? null;
      const reviewNote = String(args.note || existingNote?.note_text || anime.existingRow?.review_notes || "").trim().slice(0, 140);
      const recRes = await callDiscordRecommend(ctx, {
        anime_id: anime.animeId,
        anime_title: anime.displayTitle,
        anime_cover: anime.coverImage || "",
        anime_banner: anime.bannerImage || "",
        personal_rating: personalRating,
        has_personal_rating: personalRating !== null,
        anilist_score: anime.averageScore,
        user_rating10: personalRating ?? 0,
        has_personal_note: Boolean(reviewNote),
        user_review_note: reviewNote,
        anime_info: {
          format: anime.format, episodes: anime.episodes, status: anime.status,
          seasonYear: anime.releaseYear, average_score: anime.averageScore,
          romaji_title: anime.titleRomaji, cover_image: anime.coverImage,
          banner_image: anime.bannerImage || "", genres: anime.genres,
        },
        target_discord_users: targetDiscordUsers,
      });

      if (!recRes.ok || !recRes.data?.ok) {
        return fail(String(recRes.data?.error || `Discord recommendation failed (HTTP ${recRes.status}).`), "Discord recommend failed");
      }

      const taggedUsers: string[] = Array.isArray(recRes.data?.tagged_users) ? recRes.data.tagged_users.filter(Boolean).map(String) : [];
      const taggedMode = String(recRes.data?.tagged_mode || (taggedUsers.length ? "users" : "role"));
      let liveChatPosted = false;
      if (args.echo_live_chat !== false) {
        const mentionStr = taggedUsers.length ? ` ${taggedUsers.map((n) => `@${n}`).join(" ")}` : "";
        const cmdText = `/recommend${mentionStr}${reviewNote ? ` ${reviewNote}` : ""}`.trim().slice(0, 400);
        const lc = await ctx.userClient.rpc("create_anime_comment", {
          p_anime_id: anime.animeId, p_content: cmdText,
          p_anime_title: anime.displayTitle, p_anime_cover: anime.coverImage || "",
          p_tagged_user_ids: [], p_reply_to: null,
        });
        liveChatPosted = !lc.error;
      }

      const summary = taggedMode === "users" && taggedUsers.length
        ? `Recommended ${anime.displayTitle} on Discord tagging ${taggedUsers.map((u) => `@${u}`).join(", ")}`
        : `Recommended ${anime.displayTitle} on Discord`;
      return ok(
        { anime_id: anime.animeId, title: anime.displayTitle, delivered_servers: recRes.data?.delivered_servers || 1, tagged_mode: taggedMode, tagged_users: taggedUsers, rating_display: recRes.data?.rating_display || null, live_chat_posted: liveChatPosted },
        summary, ["discussion"], [], anime.coverImage ? [toCard(anime)] : [],
      );
    }

    default: return fail(`Unknown tool: ${tool}`, "Unknown tool");
  }
}

// ── 3. MEMORY, EMOJIS & PERSONALITY HELPERS ─────────────────────────────────

const EMOTIONS = new Set(["neutral", "happy", "excited", "laughing", "embarrassed", "tsundere", "annoyed", "angry", "frustrated", "sad", "worried", "surprised", "confused", "curious", "thinking", "sleepy", "celebrating", "sarcastic", "smug", "mischievous", "disbelief"]);
const SYNONYMS: Record<string, string> = { joy: "happy", hype: "excited", mad: "angry", irritated: "annoyed", blush: "embarrassed", shy: "embarrassed", sass: "sarcastic", smirk: "smug", proud: "celebrating", shocked: "surprised", teasing: "mischievous", tired: "sleepy", pout: "tsundere" };
const STICKER_EMOTIONS = new Set(["angry", "surprised", "worried", "sad", "celebrating", "sleepy", "frustrated"]);
const LEGACY_DB_EMOTIONS = new Set(["neutral", "happy", "laughing", "embarrassed", "tsundere", "annoyed", "angry", "sad", "worried", "surprised", "confused", "thinking", "sleepy", "celebrating", "sarcastic"]);
const MEM_SECTIONS = ["likes", "dislikes", "interests", "behavioural_observations", "goals", "social_context", "ongoing_projects", "important_memories", "temporary_context"] as const;

type Expr = { id: string; bucket_name: string; storage_path: string; category: string };
let cachedCatalog: { items: Expr[]; ts: number } | null = null;

const normEmotion = (raw: unknown) => { const c = String(raw || "neutral").trim().toLowerCase().replace(/[^a-z_]/g, ""); return EMOTIONS.has(c) ? c : (SYNONYMS[c] || "neutral"); };
const stripTokens = (t: string) => String(t || "").replace(/\[\[emoji:[a-zA-Z0-9_-]{1,96}\]\]|\[emoji:[a-zA-Z0-9_-]{1,96}\]|:yuki_[a-zA-Z0-9_-]{1,80}:/g, " ").replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?])/g, "$1").trim();
const stripUnicode = (t: string) => t.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").replace(/[ \t]{2,}/g, " ").trim();
const pubUrl = (base: string, bucket: string, path: string) => `${base.replace(/\/+$/, "")}/storage/v1/object/public/${encodeURIComponent(bucket)}/${path.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`;
const inferCat = (p: string) => {
  const n = p.toLowerCase();
  if (/(blush|embarrass|shy|heart)/.test(n)) return "embarrassed";
  if (/(smug|smirk)/.test(n)) return "smug";
  if (/(wink|mischiev)/.test(n)) return "mischievous";
  if (/(sarcas|sass)/.test(n)) return "sarcastic";
  if (/(tsun|hmph|pout|baka)/.test(n)) return "tsundere";
  if (/(laugh|lol|haha)/.test(n)) return "laughing";
  if (/(celebrat|proud|victory)/.test(n)) return "celebrating";
  if (/(excit|hype|starry)/.test(n)) return "excited";
  if (/(happy|smile|greet|wav)/.test(n)) return "happy";
  if (/(angry|mad|rage)/.test(n)) return "angry";
  if (/(annoy|bored|frustrat|sigh)/.test(n)) return "annoyed";
  if (/(worr|care|sad|cry)/.test(n)) return "sad";
  if (/(surpris|shock|gasp)/.test(n)) return "surprised";
  if (/(confus|think|curious|hmm)/.test(n)) return "thinking";
  if (/(sleep|tired|yawn)/.test(n)) return "sleepy";
  return "neutral";
};

// deno-lint-ignore no-explicit-any
async function loadCatalog(admin: any): Promise<Expr[]> {
  if (cachedCatalog && Date.now() - cachedCatalog.ts < 600_000 && cachedCatalog.items.length) return cachedCatalog.items;
  let items: Expr[] = [];
  try {
    const { data } = await admin.from("yuki_expressions").select("id,bucket_name,storage_path,category").eq("is_active", true);
    if (Array.isArray(data) && data.length) items = data.map((e: Expr) => ({ ...e, category: e.category && e.category !== "neutral" ? normEmotion(e.category) : inferCat(e.storage_path) }));
  } catch { /* fallback */ }
  if (!items.length) {
    const { data: list } = await admin.storage.from("yuki_bot_emojis").list("", { limit: 200 });
    items = (list || []).filter((i: { name?: string }) => i?.name && /\.(png|webp|gif|jpe?g)$/i.test(i.name)).map((i: { name: string }) => ({
      id: i.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""), bucket_name: "yuki_bot_emojis", storage_path: i.name, category: inferCat(i.name),
    }));
  }
  if (items.length) cachedCatalog = { items, ts: Date.now() };
  return items;
}

function pickExpr(reqId: string, emotion: string, recent: string[], catalog: Expr[], baseUrl: string) {
  const em = normEmotion(emotion);
  if (!catalog.length) return { id: reqId || em, url: null as string | null };
  const rec = new Set(recent.slice(-4).map((s) => s.toLowerCase()));
  const exact = reqId ? catalog.find((e) => e.id.toLowerCase() === reqId.toLowerCase()) : undefined;
  if (exact && (!rec.has(exact.id.toLowerCase()) || catalog.length <= 2)) return { id: exact.id, url: pubUrl(baseUrl, exact.bucket_name, exact.storage_path) };
  const pool = catalog.filter((e) => e.category === em);
  const src = pool.length ? pool : catalog;
  const fresh = src.filter((e) => !rec.has(e.id.toLowerCase()));
  const chosen = (fresh.length ? fresh : src)[Math.floor(Math.random() * (fresh.length ? fresh : src).length)] || catalog[0];
  return { id: chosen.id, url: pubUrl(baseUrl, chosen.bucket_name, chosen.storage_path) };
}

const isUnsafeMem = (s: string) => !s || /AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.|password|passcode|otp|api\s*key|token|private key/i.test(s);

function mergeMemory(existing: Record<string, unknown> | null, updates: Record<string, unknown> | null) {
  const base: Record<string, unknown> = existing && typeof existing === "object" ? JSON.parse(JSON.stringify(existing)) : {};
  if (!base.profile || typeof base.profile !== "object") base.profile = {};
  if (!base.communication_preferences || typeof base.communication_preferences !== "object") base.communication_preferences = {};
  for (const s of MEM_SECTIONS) if (!Array.isArray(base[s])) base[s] = [];
  if (!updates || typeof updates !== "object") return { profile: base, changed: false };
  let changed = false; const now = new Date().toISOString();
  const prof = base.profile as Record<string, string>, comm = base.communication_preferences as Record<string, string>;
  for (const e of (Array.isArray(updates.profile_set) ? updates.profile_set : []).slice(0, 5)) {
    const k = String(e?.key || "").trim().toLowerCase(), v = String(e?.value || "").trim().slice(0, 120);
    if (k && v && !isUnsafeMem(v) && prof[k] !== v) { prof[k] = v; changed = true; }
  }
  for (const e of (Array.isArray(updates.comm_pref_set) ? updates.comm_pref_set : []).slice(0, 5)) {
    const k = String(e?.key || "").trim().toLowerCase(), v = String(e?.value || "").trim().slice(0, 120);
    if (k && v && !isUnsafeMem(v) && comm[k] !== v) { comm[k] = v; changed = true; }
  }
  for (const e of (Array.isArray(updates.remove_items) ? updates.remove_items : []).slice(0, 8)) {
    const sec = String(e?.section || "").trim(), val = String(e?.value || "").trim().toLowerCase();
    if (Array.isArray(base[sec]) && val) {
      const next = (base[sec] as Array<{ value?: string }>).filter((x) => String(x?.value || "").toLowerCase() !== val);
      if (next.length !== (base[sec] as unknown[]).length) { base[sec] = next; changed = true; }
    }
  }
  for (const e of (Array.isArray(updates.add_items) ? updates.add_items : []).slice(0, 10)) {
    const sec = String(e?.section || "").trim(), val = String(e?.value || "").trim().slice(0, 140);
    if (Array.isArray(base[sec]) && !isUnsafeMem(val)) {
      const arr = base[sec] as Array<{ value?: string; updated_at?: string }>;
      if (!arr.some((x) => String(x?.value || "").toLowerCase() === val.toLowerCase())) { arr.push({ value: val, updated_at: now }); base[sec] = arr.slice(-20); changed = true; }
    }
  }
  if (changed) base.last_updated = now;
  return { profile: base, changed };
}

const langGuide = (raw: string) => {
  const l = raw.toLowerCase();
  if (l === "hinglish") return "Respond ONLY in natural conversational Hinglish (Roman script Hindi + English, NO Devanagari).";
  if (l === "hi" || l === "hindi") return "Respond ONLY in natural Hindi (Devanagari).";
  if (l === "ja" || l === "japanese") return "Respond ONLY in natural casual anime-style Japanese.";
  if (l === "es" || l === "spanish") return "Respond ONLY in natural conversational Spanish.";
  return (!l || l === "en" || l === "english") ? "Respond in sharp, natural conversational English." : `Respond ONLY in natural ${raw}.`;
};

// ── 4. EDGE FUNCTION HTTP ENTRYPOINT ────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return jsonRes({ error: "Use POST" }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return jsonRes({ ok: false, code: "UNAUTHORIZED", error: "Unauthorized" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const geminiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
    if (!geminiKey) return jsonRes({ ok: false, code: "GEMINI_KEY_REQUIRED", error: "GEMINI_API_KEY secret is missing." }, 503);

    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const [{ data: { user }, error: authErr }, body] = await Promise.all([userClient.auth.getUser(), req.json().catch(() => ({}))]);
    if (authErr || !user) return jsonRes({ ok: false, code: "UNAUTHORIZED", error: "Invalid session" }, 401);

    if (body?.mode === "proactive") return jsonRes({ ok: true, skipped: true, reason: "quiet" });
    const userMessage = String(body?.message || "").trim().slice(0, 1200);
    if (!userMessage) return jsonRes({ ok: false, code: "EMPTY_MESSAGE", error: "Empty message" }, 400);

    const admin = createClient(supabaseUrl, serviceKey);
    const safeQ = async <T>(p: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => {
      try { const r = await p; return !r.error && Array.isArray(r.data) ? r.data : []; } catch { return []; }
    };

    const [memRes, rateRes, catalog, userAnimeRows, homeRows, reviewRows] = await Promise.all([
      admin.from("yuki_user_memory").select("*").eq("user_id", user.id).maybeSingle(),
      admin.rpc("check_yuki_rate_limit", { p_user_id: user.id, p_minute_limit: 12, p_daily_limit: 250 }).then((r) => r.data, () => null),
      loadCatalog(admin),
      safeQ<UserAnimeRow>(userClient.from("user_anime").select("anime_id,status,episode_progress,total_episodes,personal_rating,is_favorite,review_notes,updated_at,anime(anilist_id,title_english,title_romaji,genres,episodes,format)").eq("user_id", user.id).order("updated_at", { ascending: false }).limit(60)),
      safeQ<{ anime?: { title_english?: string; title_romaji?: string } }>(userClient.from("home_tracking").select("anime(title_english,title_romaji)").eq("user_id", user.id).limit(15)),
      safeQ<ReviewRow>(userClient.from("community_notes").select("anime_id,rating,note_text,anime(title_english,title_romaji)").eq("user_id", user.id).limit(15)),
    ]);

    if (rateRes && rateRes.allowed === false) return jsonRes({ ok: false, code: "RATE_LIMITED", error: "Slow down a second." }, 429, { "Retry-After": String(rateRes.retry_after_seconds || 30) });

    const memRow = memRes?.data || null;
    const settings = { enabled: true, preferred_language: "en", ...(memRow?.user_settings || {}) };
    const lang = String(body?.preferred_language || settings.preferred_language || "en").trim();
    if (body?.preferred_language) settings.preferred_language = lang;
    if (!settings.enabled) return jsonRes({ ok: false, code: "YUKI_DISABLED", error: "Yuki is disabled." }, 403);

    const rawTurns = Array.isArray(body?.conversation_history) && body.conversation_history.length ? body.conversation_history : (memRow?.recent_context || []);
    const prior: Array<{ role: "user" | "model"; text: string }> = [];
    for (const t of rawTurns.slice(-10)) {
      const text = stripTokens(String(t?.text || "")).slice(0, 500);
      if (!text) continue;
      const role: "user" | "model" = t?.role === "model" || t?.role === "assistant" ? "model" : "user";
      if (prior.length && prior[prior.length - 1].role === role) prior[prior.length - 1].text += `\n${text}`;
      else prior.push({ role, text });
    }
    while (prior.length && prior[0].role === "model") prior.shift();
    while (prior.length && prior[prior.length - 1].role === "user") prior.pop();

    const libSummary = userAnimeRows.slice(0, 25).map((r) => `${r.anime?.title_english || r.anime?.title_romaji || `Anime #${r.anime_id}`} [${r.status || "saved"}, ep ${r.episode_progress || 0}/${r.total_episodes || r.anime?.episodes || "?"}${r.personal_rating ? `, ${r.personal_rating}/5` : ""}]`).join(" | ");
    const homeSummary = homeRows.map((h) => h.anime?.title_english || h.anime?.title_romaji || "").filter(Boolean).join(", ");
    const reviewSummary = reviewRows.slice(0, 8).map((r) => `${r.anime?.title_english || r.anime?.title_romaji || `Anime #${r.anime_id}`}: ${r.rating ? `${r.rating}/5 ` : ""}"${String(r.note_text || "").slice(0, 60)}"`).join(" | ");
    const memSummary = memRow?.profile_json ? JSON.stringify(memRow.profile_json).slice(0, 900) : "";
    const catalogList = catalog.map((e) => `${e.id}(${e.category})`).join(", ");
    const recentExprs: string[] = Array.isArray(body?.recent_expressions) ? body.recent_expressions.slice(-5) : [];

    const systemInstruction = [
      "You are Yuki, the tsundere-inspired, witty, sharp, genuinely warm companion inside Anime Universe.",
      "NEVER mention 'Gemini', 'AI', 'chatbot', 'language model', or 'bot'. Stay naturally in character as Yuki.",
      "Drop teasing immediately if the user is sad or serious. Keep replies concise, direct, and natural.",
      langGuide(lang),
      "UNIVERSAL ACTION ENGINE: ALWAYS call the matching tool(s) to perform actions directly on behalf of the user—NEVER tell the user to do it manually. Supports: adding/updating/removing/favoriting/listing library anime, updating watched episodes/movies/OVAs, rating ANY anime (0.1-5.0 or X/10) & posting/editing/deleting Community reviews/notes, adding/removing Home, managing custom lists, searching/opening anime, triggering Discord anime recommendations & tagging particular Discord server users (e.g. 'recommend Steins;Gate to Oliver on Discord' or '/recommend in anime live chat tagging Oliver' via recommend_anime_to_discord), updating profile (username/bio/avatar), changing themes/accent colors/settings, controlling Reels, My Shuffle, Daily Pick, and navigation. Handle multiple actions in one turn, resolve abbreviations (GOH, AOT, JJK, OP, SG) & follow-ups from conversation history, and NEVER claim success before tool results return ok: true.",
      "STRICTLY EXCLUDED: NEVER manage Friends, direct 1-on-1 DMs / Feed Chat messages, or Notifications—refuse those in character. (NOTE: Discord anime recommendations & tagging Discord server members via recommend_anime_to_discord ARE allowed and encouraged!)",
      `CUSTOM EMOJIS (use in ~80% of replies; NEVER invent IDs): ${catalogList || "none"}`,
      'Use emoji_mode "inline" (embed 1 [[emoji:<exact_id>]] inside message), "sticker" (big reactions), or "none" (~20% of turns). Avoid Unicode emojis when bucket emojis exist.',
      "When replying with text (not calling a tool), return ONLY valid JSON: { message, expression, emotion, include_emoji, emoji_mode, spoiler_warning, suggested_anime_queries, memory_updates }.",
    ].join("\n");

    const userContext = [
      memSummary ? `[USER_MEMORY]\n${memSummary}\n[/USER_MEMORY]` : "",
      libSummary ? `[USER_LIBRARY]\n${libSummary}\n[/USER_LIBRARY]` : "",
      homeSummary ? `[USER_HOME]\n${homeSummary}\n[/USER_HOME]` : "",
      reviewSummary ? `[USER_REVIEWS]\n${reviewSummary}\n[/USER_REVIEWS]` : "",
      userMessage,
    ].filter(Boolean).join("\n\n");

    const contents: Turn[] = [...prior.map((t) => ({ role: t.role, parts: [{ text: t.text }] })), { role: "user", parts: [{ text: userContext }] }];
    const deadlineMs = Date.now() + 27_000;

    let ai = await callGeminiWithFallback(geminiKey, systemInstruction, contents, 0.72, deadlineMs, true);
    if (!ai.ok) return jsonRes({ ok: false, code: ai.code, error: ai.error }, ai.status);

    const executedActions: Array<{ tool: string; ok: boolean; summary: string; error?: string }> = [];
    const clientActions: ClientAction[] = [];
    const refreshScopes = new Set<string>();
    const actionCards: Record<string, unknown>[] = [];

    if (ai.kind === "function_calls") {
      const resultsForModel: Array<Record<string, unknown>> = [];
      const ctx: ActionCtx = { userClient, admin, userId: user.id, supabaseUrl, anonKey, authHeader, userAnimeRows, reviewRows };
      for (const call of ai.calls) {
        const res = await executeAction(call, ctx);
        executedActions.push({ tool: res.tool, ok: res.ok, summary: res.summary, ...(res.error ? { error: res.error } : {}) });
        res.refreshScopes.forEach((s) => refreshScopes.add(s));
        clientActions.push(...res.clientActions);
        actionCards.push(...res.animeCards);
        if (res.settingsPatch) Object.assign(settings, res.settingsPatch);
        resultsForModel.push({ tool: call.name, ok: res.ok, summary: res.summary, ...(res.data ? { data: res.data } : {}), ...(res.error ? { error: res.error } : {}) });
      }
      const synthContents: Turn[] = [
        ...prior.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
        { role: "user", parts: [{ text: `${userContext}\n\n[EXECUTED_ACTION_RESULTS]\n${JSON.stringify(resultsForModel)}\n[/EXECUTED_ACTION_RESULTS]\nReply naturally as Yuki in ${lang}. Confirm ONLY ok:true actions and honestly report any ok:false errors.` }] },
      ];
      const synth = await callGeminiWithFallback(geminiKey, systemInstruction, synthContents, 0.78, Math.max(deadlineMs, Date.now() + 9_500), false);
      if (synth.ok && synth.kind === "reply") ai = synth;
      else {
        const okL = executedActions.filter((a) => a.ok).map((a) => a.summary), failL = executedActions.filter((a) => !a.ok).map((a) => a.error || a.summary);
        const msg = okL.length && !failL.length ? `Done—${okL.join("; ")}.` : okL.length ? `Done: ${okL.join("; ")}. Snag: ${failL.join("; ")}.` : `Couldn't do that: ${failL.join("; ")}.`;
        ai = { ok: true, kind: "reply", model: ai.model, data: { message: msg, emotion: failL.length ? "annoyed" : "smug", expression: failL.length ? "annoyed" : "smug", include_emoji: true, emoji_mode: "inline" } };
      }
    }

    if (ai.kind !== "reply") return jsonRes({ ok: false, code: "INVALID_OUTPUT", error: "Unexpected response." }, 502);

    const out = ai.data;
    const emotion = normEmotion(out.emotion);
    const primary = pickExpr(String(out.expression || ""), emotion, recentExprs, catalog, supabaseUrl);
    const inlineEmojis: Record<string, string> = {};
    let count = 0;
    let msg = String(out.message).trim().replace(/(?:\[\[emoji:([a-zA-Z0-9_-]{1,96})\]\]|\[emoji:([a-zA-Z0-9_-]{1,96})\]|:(yuki_[a-zA-Z0-9_-]{1,80}):)/g, (_m, g1, g2, g3) => {
      if (count >= 2 || !catalog.length) return "";
      const tok = String(g1 || g2 || g3 || "").trim();
      const picked = pickExpr(tok, EMOTIONS.has(tok.toLowerCase()) ? tok : emotion, recentExprs, catalog, supabaseUrl);
      if (!picked.url) return "";
      inlineEmojis[picked.id] = picked.url; count++;
      return `[[emoji:${picked.id}]]`;
    }).replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?])/g, "$1").trim();

    const roll = Math.abs(Array.from(`${userMessage}|${msg}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 11)) % 100;
    const allowEmoji80 = roll < 80 && stripTokens(msg).length <= 380;
    const rawMode = String(out.emoji_mode || "").toLowerCase();
    let finalMode: "inline" | "sticker" | "none" = "none";

    if (Object.keys(inlineEmojis).length) finalMode = "inline";
    else if (rawMode === "inline" && primary.url) { inlineEmojis[primary.id] = primary.url; msg = `${msg} [[emoji:${primary.id}]]`; finalMode = "inline"; }
    else if ((rawMode === "sticker" || (out.include_emoji && STICKER_EMOTIONS.has(emotion))) && primary.url) { msg = stripTokens(msg); finalMode = "sticker"; }
    else if ((out.include_emoji || allowEmoji80) && primary.url) {
      if (STICKER_EMOTIONS.has(emotion) && roll % 3 === 0) { msg = stripTokens(msg); finalMode = "sticker"; }
      else { inlineEmojis[primary.id] = primary.url; msg = `${msg} [[emoji:${primary.id}]]`; finalMode = "inline"; }
    } else msg = stripTokens(msg);

    const finalMsg = finalMode !== "none" ? stripUnicode(msg) : msg;
    const { profile: nextMem, changed: memoryUpdated } = mergeMemory(memRow?.profile_json || null, (out.memory_updates || null) as Record<string, unknown> | null);
    const nextCtx = [...prior, { role: "user", text: userMessage.slice(0, 500) }, { role: "model", text: stripTokens(finalMsg).slice(0, 500) }].slice(-20);
    const dbEmotion = LEGACY_DB_EMOTIONS.has(emotion) ? emotion : "neutral";

    const persist = (async () => {
      try {
        await admin.from("yuki_user_memory").upsert({
          user_id: user.id, recent_context: nextCtx, emotional_state: dbEmotion, last_expression_id: primary.id,
          user_settings: settings, last_interaction_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          ...(memoryUpdated ? { profile_json: nextMem } : {}),
        }, { onConflict: "user_id" });
      } catch { /* ignore */ }
    })();
    // deno-lint-ignore no-explicit-any
    const er = (globalThis as any).EdgeRuntime;
    if (er?.waitUntil) er.waitUntil(persist); else await Promise.race([persist, new Promise((r) => setTimeout(r, 800))]);

    return jsonRes({
      ok: true, model: ai.model, message: finalMsg, expression: primary.id, emotion,
      expression_url: primary.url, show_expression: finalMode === "sticker" && Boolean(primary.url),
      emoji_mode: finalMode, inline_emojis: inlineEmojis, spoiler_warning: Boolean(out.spoiler_warning),
      anime_cards: actionCards.slice(0, 4), proposed_action: null, executed_actions: executedActions,
      client_actions: clientActions, refresh_scopes: Array.from(refreshScopes), memory_updated: memoryUpdated,
    });
  } catch (err) {
    return jsonRes({ ok: false, code: "INTERNAL_ERROR", error: err instanceof Error ? err.message : "Server error" }, 500);
  }
});
