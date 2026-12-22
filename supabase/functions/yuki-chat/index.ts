// ============================================================================
// YUKI CHAT — Complete Single-File Supabase Edge Function (index.ts)
// Uses ONLY your GEMINI_API_KEY secret (no model secret needed).
// Includes: Gemini API + Free-Tier Fallback, Universal AI Action Engine
// (Function Calling + Live Schema Sync), Per-User Memory, and ~80% Bucket Emojis.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";
import { discordBotRequest, getYukiDiscordBotToken } from "../_shared/yuki-discord-core.ts";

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
  const generationConfig: Record<string, unknown> = {
    temperature: temp,
    topP: 0.92,
    maxOutputTokens: attachTools ? 4096 : 1024,
  };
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
    if (fnCalls.length) { lastWorkingModel = cleanModel; return { ok: true, kind: "function_calls", calls: fnCalls.slice(0, 25), model: cleanModel }; }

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
  { name: "manage_anime_library", description: "Add, remove, update_status, set_favorite, or list anime in the user's library (can also set rating or pin to Home). For adding 2 or more anime at once, ALWAYS use bulk_add_anime_library instead.", parameters: { type: "OBJECT", properties: { operation: S("add|remove|update_status|set_favorite|list"), anime_title: S("Title or abbreviation"), anime_id: I("AniList ID"), status: S("watching|completed|plan_to_watch|on_hold|dropped"), rating: N("Optional 0.1..5.0 rating"), is_favorite: B("Favorite flag"), add_to_home: B("Also pin to Home") }, required: ["operation"] } },
  { name: "bulk_add_anime_library", description: "Add multiple anime (2 to 500+) to the user's library reliably in verified Supabase batches without duplicates or overwriting existing progress. ALWAYS use this whenever the user asks to add a list of anime.", parameters: { type: "OBJECT", properties: { titles: { type: "ARRAY", items: { type: "STRING" }, description: "Array of anime titles (preserve every requested title, do not drop any)" }, anime_ids: { type: "ARRAY", items: { type: "INTEGER" }, description: "Optional AniList IDs when known" }, status: S("Default status for all items: plan_to_watch|watching|completed|on_hold|dropped (default plan_to_watch)") } } },
  { name: "bulk_edit_anime_library", description: "Bulk edit, update, move, favorite/unfavorite, rate, clear ratings, or remove multiple anime in the user's library in verified Supabase batches. ALWAYS use this when the user asks to bulk edit/update/move/mark/favorite/rate/delete multiple anime or all anime matching a status filter.", parameters: { type: "OBJECT", properties: { operation: S("update_status|set_favorite|set_rating|clear_rating|remove|mark_completed"), from_status: S("Optional source filter: all|watching|completed|plan_to_watch|on_hold|dropped|favorites"), to_status: S("New status for update_status: watching|completed|plan_to_watch|on_hold|dropped"), titles: { type: "ARRAY", items: { type: "STRING" }, description: "Optional specific anime titles to edit" }, anime_ids: { type: "ARRAY", items: { type: "INTEGER" }, description: "Optional specific AniList IDs to edit" }, is_favorite: B("Favorite flag for set_favorite"), rating: N("Rating 0.1..5.0 (or 1..10 auto-scaled) for set_rating"), limit: I("Optional max number of matching anime to edit (1..500)") }, required: ["operation"] } },
  { name: "update_episode_progress", description: "Update watched episodes or mark series/movie/OVA/ONA/special completed.", parameters: { type: "OBJECT", properties: { anime_title: S("Title or abbreviation"), anime_id: I("AniList ID"), episodes_watched: I("Exact episode count >=0"), episode_delta: I("Delta e.g. +1/-1"), mark_completed: B("Mark completed") } } },
  { name: "manage_rating_and_review", description: "Rate any anime (0.1..5.0 stars; X/10 auto-scaled), post/write/edit a Community review or note on behalf of the user, or remove rating / delete review.", parameters: { type: "OBJECT", properties: { operation: S("set_rating|remove_rating|write_review|edit_review|delete_review"), anime_title: S("Title or abbreviation"), anime_id: I("AniList ID"), rating: N("0.1..5.0 stars or 1..10"), review_text: S("Review/post text max 500 chars"), status: S("Optional library status if also adding/updating library") }, required: ["operation"] } },
  { name: "manage_home_tracking", description: "Add anime to Home or remove from Home ONLY (keeps Library & Community content intact).", parameters: { type: "OBJECT", properties: { operation: S("add_to_home|remove_from_home"), anime_title: S("Title"), anime_id: I("AniList ID"), airing_day: I("1..7") }, required: ["operation"] } },
  { name: "manage_collections", description: "Manage custom anime lists: list, create, delete, add_anime, remove_anime.", parameters: { type: "OBJECT", properties: { operation: S("list|create|delete|add_anime|remove_anime"), collection_name: S("List name"), anime_title: S("Anime title"), anime_id: I("AniList ID"), visibility: S("private|community") }, required: ["operation"] } },
  { name: "search_and_inspect_anime", description: "Search anime on AniList, get details + user library status, optionally open detail page.", parameters: { type: "OBJECT", properties: { query: S("Search query"), anime_id: I("AniList ID"), open_detail: B("Open detail page") } } },
  { name: "update_user_profile", description: "Update user's own username, bio, or avatar preset.", parameters: { type: "OBJECT", properties: { username: S("2..30 chars"), bio: S("Up to 300 chars"), avatar_key: S("avatar_1..avatar_12") } } },
  { name: "update_appearance_and_settings", description: "Change theme_mode, accent_color, title_language, watchlist_layout, safe_mode, Yuki settings, or the finished-anime weekly Discord reminder schedule (day/time/enabled). Default finished-anime reminder is Sunday 12:01 AM IST.", parameters: { type: "OBJECT", properties: { theme_mode: S("DARK|LIGHT|SYSTEM"), accent_color: S("Color name or #RRGGBB"), title_language: S("ENGLISH|ROMAJI|NATIVE"), watchlist_layout: S("GRID|LIST"), safe_mode: B("Hide 18+"), yuki_language: S("en|hinglish|hi|ja|es"), yuki_animate_expressions: B("Toggle expressions"), yuki_personality_intensity: S("mild|classic|spicy"), finished_reminder_enabled: B("Enable or pause weekly finished-anime Discord reminders"), finished_reminder_day: S("sunday|monday|tuesday|wednesday|thursday|friday|saturday"), finished_reminder_hour: I("Hour 0-23 in user timezone (0 = 12 AM, 20 = 8 PM)"), finished_reminder_minute: I("Minute 0-59 (default 1)") } } },
  { name: "control_reels", description: "Open or control Anime Reels playback. NEVER use for chat.", parameters: { type: "OBJECT", properties: { command: S("open|play|pause|toggle_play_pause|next|previous|mute|unmute|toggle_mute") }, required: ["command"] } },
  { name: "open_discovery_or_page", description: "Navigate to allowed app page/discovery feature. NEVER friends, chat, or notifications.", parameters: { type: "OBJECT", properties: { destination: S("home|discover|library|community|profile|settings|my_shuffle|daily_pick|top_anime|search|anime_detail"), search_query: S("Search query"), anime_title: S("Title"), anime_id: I("AniList ID"), library_filter_status: S("watching|completed|plan_to_watch|on_hold|dropped|all"), trigger_shuffle: B("Roll shuffle") }, required: ["destination"] } },
  { name: "recommend_anime_to_discord", description: "Trigger Discord anime recommendation (or search Discord server members) using Anime Universe's /recommend command. Can tag 1-5 specific Discord user(s) by name/username/ID (e.g. Oliver) OR tag the server role if target_users is empty, and also posts /recommend in that anime's Live Chat.", parameters: { type: "OBJECT", properties: { operation: S("recommend|search_members (default recommend)"), anime_title: S("Anime title or abbreviation to recommend"), anime_id: I("AniList ID if known"), target_users: { type: "ARRAY", items: { type: "STRING" }, description: "Discord member names, usernames, display names, or user IDs to tag (e.g. ['Oliver']). Leave empty to tag default server role." }, query: S("Member name query when operation=search_members"), note: S("Optional short recommendation note"), echo_live_chat: B("Also echo /recommend command in the anime's Live Chat (default true)") } } },
  { name: "send_discord_dm", description: "Send a personal Discord Direct Message to the user's OWN linked Discord account ONLY when the user explicitly asks to send/DM something to Discord. Supports custom messages, anime info cards (exact Anime Universe recommendation template), multiple cards, personal lists, stats reports, weekly/monthly/yearly summaries, watching progress, and personalized recommendations. NEVER call for ordinary in-chat questions like 'how many anime have I completed?'.", parameters: { type: "OBJECT", properties: { operation: S("custom_message|anime_card|multiple_anime_cards|library_list|stats_report|summary|anime_progress|recommendations"), message: S("Custom message text for custom_message or optional intro note"), anime_title: S("Single anime title for anime_card/anime_progress"), anime_id: I("Single AniList ID if known"), anime_titles: { type: "ARRAY", items: { type: "STRING" }, description: "Multiple anime titles for multiple_anime_cards or recommendations" }, list_filter: S("all|watching|completed|plan_to_watch|on_hold|dropped|rewatching|favorites|highest_rated|recently_added|recently_completed"), summary_period: S("weekly|monthly|yearly for summary"), limit: I("Optional max items to include (default 10 for cards, up to 200 for text lists)"), include_cards: B("Send full Anime Universe visual cards when true (default true for anime_card/multiple_anime_cards/recommendations)") }, required: ["operation"] } },
];

interface UserAnimeRow {
  anime_id?: number; status?: string | null; episode_progress?: number | null; previous_episode_progress?: number | null;
  total_episodes?: number | null; personal_rating?: number | null; is_favorite?: boolean | null;
  review_notes?: string | null; date_added?: string | null; date_completed?: string | null; updated_at?: string | null;
  anime?: {
    anilist_id?: number; title_english?: string | null; title_romaji?: string | null;
    genres?: string[] | null; episodes?: number | null; format?: string | null;
    status?: string | null; average_score?: number | null; popularity?: number | null;
    cover_image?: string | null; banner_image?: string | null; release_year?: number | null;
    parent_anime_id?: number | null; franchise_id?: number | null;
  } | null;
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
interface ActionCtx {
  // deno-lint-ignore no-explicit-any
  userClient: any; admin: any; userId: string; supabaseUrl: string; anonKey: string; authHeader: string;
  userAnimeRows: UserAnimeRow[]; reviewRows: ReviewRow[]; userTimezone?: string;
}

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

function sanitizeTz(raw: unknown): string {
  const candidate = String(raw || "").trim();
  if (!candidate) return "UTC";
  try {
    Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

function fmtLocalTs(iso: string | null | undefined, tz = "UTC"): string {
  if (!iso) return "";
  const ms = Date.parse(String(iso));
  if (!Number.isFinite(ms)) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

function syncLocalLibCache(ctx: ActionCtx, a: ResolvedAnime, patch: Partial<UserAnimeRow>) {
  const nowIso = new Date().toISOString();
  const idx = ctx.userAnimeRows.findIndex((r) => Number(r.anime_id) === a.animeId);
  const base: UserAnimeRow = idx >= 0 ? ctx.userAnimeRows[idx] : {
    anime_id: a.animeId,
    date_added: nowIso,
    anime: { anilist_id: a.animeId, title_english: a.titleEnglish, title_romaji: a.titleRomaji, genres: a.genres, episodes: a.episodes, format: a.format },
  };
  const updated = { ...base, ...patch, date_added: base.date_added || patch.date_added || nowIso, updated_at: nowIso };
  if (idx >= 0) ctx.userAnimeRows[idx] = updated; else ctx.userAnimeRows.unshift(updated);
}

// Ensures shared public.anime catalog row exists using exact live columns from app.js
function toCatalogRow(a: ResolvedAnime) {
  return {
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
}

async function ensureCatalog(ctx: ActionCtx, a: ResolvedAnime): Promise<string | null> {
  if (a.inUserLibrary && !a.coverImage) return null;
  const row = toCatalogRow(a);
  const r1 = await ctx.userClient.from("anime").upsert(row, { onConflict: "anilist_id" });
  if (!r1.error) return null;
  const r2 = await ctx.admin.from("anime").upsert(row, { onConflict: "anilist_id" });
  if (r2.error) { console.error("[yuki-chat] ensureCatalog error:", r2.error.message); return r2.error.message || "Catalog sync failed"; }
  return null;
}

// ── 2B. BULK ANIME ADDITION, BATCH ANILIST & MANDATORY DB VERIFICATION ──────

const BULK_MAX_BATCH_SIZE = 50;
const BULK_ANILIST_CHUNK_SIZE = 8;
const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface BulkItemInput {
  raw?: string;
  title?: string;
  anime_id?: number | null;
  status?: string | null;
  rating?: number | null;
}
interface BulkItemOutcome {
  input: string;
  title: string;
  anime_id?: number;
  status?: string;
  reason?: string;
}
interface BulkBatchResult {
  ok: boolean;
  verified: boolean;
  user_id: string;
  batch_total: number;
  added: BulkItemOutcome[];
  already_existed: BulkItemOutcome[];
  not_found: BulkItemOutcome[];
  failed: BulkItemOutcome[];
  pending_verification: BulkItemOutcome[];
  counts: {
    added: number;
    already_existed: number;
    not_found: number;
    failed: number;
    pending_verification: number;
  };
  rate_limited?: boolean;
  retry_after_ms?: number;
  db_error?: string | null;
}

interface CatalogMediaRow {
  anilist_id: number;
  title_english?: string | null;
  title_romaji?: string | null;
  title_native?: string | null;
  cover_image?: string | null;
  banner_image?: string | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  average_score?: number | null;
  genres?: string[] | null;
  release_year?: number | null;
}

function catalogRowToResolved(r: CatalogMediaRow): ResolvedAnime {
  const en = r.title_english ? String(r.title_english).trim() : null;
  const ro = String(r.title_romaji || en || `Anime #${r.anilist_id}`).trim();
  return {
    animeId: Number(r.anilist_id),
    titleEnglish: en,
    titleRomaji: ro,
    titleNative: r.title_native ? String(r.title_native).trim() : null,
    displayTitle: en || ro,
    coverImage: String(r.cover_image || ""),
    bannerImage: r.banner_image ? String(r.banner_image) : null,
    format: r.format ? String(r.format) : null,
    status: r.status ? String(r.status) : null,
    episodes: typeof r.episodes === "number" ? r.episodes : null,
    averageScore: typeof r.average_score === "number" ? r.average_score : null,
    genres: Array.isArray(r.genres) ? r.genres.map(String) : [],
    description: "",
    releaseYear: typeof r.release_year === "number" ? r.release_year : null,
    inUserLibrary: false,
    existingRow: null,
  };
}

function expandAnimeQuery(rawTitle: string): string {
  const raw = String(rawTitle || "").trim();
  if (!raw) return "";
  return ABBREV[raw.toLowerCase().replace(/[^a-z0-9:]+/g, "")] || ABBREV[raw.toLowerCase()] || raw;
}

// Fast batched lookup in shared public.anime catalog cache before hitting AniList
async function lookupCatalogCacheBatch(
  ctx: ActionCtx,
  normalized: Array<{ idx: number; expanded: string; animeId: number | null }>,
): Promise<Map<number, ResolvedAnime>> {
  const found = new Map<number, ResolvedAnime>();
  const ids = Array.from(new Set(normalized.map((x) => x.animeId).filter((id): id is number => Boolean(id && id > 0))));
  const selectCols = "anilist_id,title_english,title_romaji,title_native,cover_image,banner_image,format,status,episodes,average_score,genres,release_year";
  const byId = new Map<number, ResolvedAnime>();
  const byTitle = new Map<string, ResolvedAnime>();

  if (ids.length) {
    try {
      const { data } = await ctx.userClient.from("anime").select(selectCols).in("anilist_id", ids);
      if (Array.isArray(data)) {
        for (const r of data as CatalogMediaRow[]) {
          const res = catalogRowToResolved(r);
          byId.set(res.animeId, res);
          if (res.titleEnglish) byTitle.set(normMatch(res.titleEnglish), res);
          if (res.titleRomaji) byTitle.set(normMatch(res.titleRomaji), res);
        }
      }
    } catch { /* fallback to AniList */ }
  }

  // Exact case-insensitive match via .or() in small chunks to avoid URL limits
  const titleTerms = Array.from(new Set(
    normalized
      .filter((x) => !x.animeId && x.expanded.length >= 2 && x.expanded.length <= 100 && !/[(),%*_\\"]/.test(x.expanded))
      .map((x) => x.expanded.trim()),
  ));
  for (let i = 0; i < titleTerms.length; i += 12) {
    const chunk = titleTerms.slice(i, i + 12);
    const orParts = chunk.flatMap((t) => [`title_english.ilike.${t}`, `title_romaji.ilike.${t}`]);
    try {
      const { data } = await ctx.userClient.from("anime").select(selectCols).or(orParts.join(",")).limit(chunk.length * 3);
      if (Array.isArray(data)) {
        for (const r of data as CatalogMediaRow[]) {
          const res = catalogRowToResolved(r);
          byId.set(res.animeId, res);
          if (res.titleEnglish) byTitle.set(normMatch(res.titleEnglish), res);
          if (res.titleRomaji) byTitle.set(normMatch(res.titleRomaji), res);
        }
      }
    } catch { /* fallback to AniList */ }
  }

  for (const item of normalized) {
    if (item.animeId && byId.has(item.animeId)) {
      found.set(item.idx, byId.get(item.animeId)!);
    } else if (item.expanded) {
      const key = normMatch(item.expanded);
      if (key && byTitle.has(key)) found.set(item.idx, byTitle.get(key)!);
    }
  }
  return found;
}

type AniListLookupOutcome =
  | { status: "found"; anime: ResolvedAnime }
  | { status: "not_found" }
  | { status: "error"; reason: string; rateLimited?: boolean; retryAfterMs?: number };

// Parameterized GraphQL multi-alias query (8 items per request, safe against quotes/special chars)
async function fetchAniListChunk(
  chunk: Array<{ idx: number; expanded: string; animeId: number | null }>,
  attempt = 0,
): Promise<Map<number, AniListLookupOutcome>> {
  const out = new Map<number, AniListLookupOutcome>();
  if (!chunk.length) return out;

  const varDefs: string[] = [];
  const fields: string[] = [];
  const variables: Record<string, string | number> = {};
  chunk.forEach((item, i) => {
    const alias = `a${i}`;
    if (item.animeId && item.animeId > 0) {
      varDefs.push(`$id${i}: Int`);
      variables[`id${i}`] = item.animeId;
      fields.push(`${alias}: Media(id: $id${i}, type: ANIME){id format status episodes averageScore seasonYear startDate{year} genres title{english romaji native} coverImage{large} bannerImage}`);
    } else {
      varDefs.push(`$s${i}: String`);
      variables[`s${i}`] = item.expanded;
      fields.push(`${alias}: Media(search: $s${i}, type: ANIME){id format status episodes averageScore seasonYear startDate{year} genres title{english romaji native} coverImage{large} bannerImage}`);
    }
  });

  const query = `query(${varDefs.join(",")}){${fields.join(" ")}}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 7500);
  try {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      signal: ac.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables }),
    });

    if (res.status === 429) {
      const retryHdr = Number(res.headers.get("Retry-After") || "0");
      const waitMs = Math.min(8000, Math.max(1200, retryHdr > 0 ? retryHdr * 1000 : 1500 * Math.pow(2, attempt)));
      if (attempt < 2) {
        await sleepMs(waitMs);
        return await fetchAniListChunk(chunk, attempt + 1);
      }
      for (const item of chunk) {
        out.set(item.idx, { status: "error", reason: "AniList rate limited (HTTP 429)", rateLimited: true, retryAfterMs: waitMs });
      }
      return out;
    }

    if (res.status >= 500) {
      if (attempt < 2) {
        await sleepMs(700 * Math.pow(2, attempt));
        return await fetchAniListChunk(chunk, attempt + 1);
      }
      if (chunk.length > 1) {
        const mid = Math.ceil(chunk.length / 2);
        const [left, right] = await Promise.all([
          fetchAniListChunk(chunk.slice(0, mid), 0),
          fetchAniListChunk(chunk.slice(mid), 0),
        ]);
        left.forEach((v, k) => out.set(k, v));
        right.forEach((v, k) => out.set(k, v));
        return out;
      }
      for (const item of chunk) {
        out.set(item.idx, { status: "error", reason: `AniList server error (HTTP ${res.status})` });
      }
      return out;
    }

    const payload = await res.json().catch(() => null);
    if (!payload || typeof payload !== "object") {
      if (chunk.length > 1) {
        const mid = Math.ceil(chunk.length / 2);
        const left = await fetchAniListChunk(chunk.slice(0, mid), 0);
        const right = await fetchAniListChunk(chunk.slice(mid), 0);
        left.forEach((v, k) => out.set(k, v));
        right.forEach((v, k) => out.set(k, v));
        return out;
      }
      for (const item of chunk) out.set(item.idx, { status: "error", reason: "Invalid AniList response" });
      return out;
    }

    const dataObj = (payload.data && typeof payload.data === "object" ? payload.data : {}) as Record<string, unknown>;
    const errorsArr = Array.isArray(payload.errors) ? payload.errors as Array<{ message?: string; status?: number; locations?: unknown[] }> : [];
    const hasNon404GlobalError = !res.ok && errorsArr.some((e) => Number(e?.status) !== 404 && !/not found/i.test(String(e?.message || "")));

    if (hasNon404GlobalError && Object.keys(dataObj).length === 0) {
      if (chunk.length > 1) {
        const mid = Math.ceil(chunk.length / 2);
        const left = await fetchAniListChunk(chunk.slice(0, mid), 0);
        const right = await fetchAniListChunk(chunk.slice(mid), 0);
        left.forEach((v, k) => out.set(k, v));
        right.forEach((v, k) => out.set(k, v));
        return out;
      }
      const errMsg = String(errorsArr[0]?.message || `AniList HTTP ${res.status}`);
      for (const item of chunk) out.set(item.idx, { status: "error", reason: errMsg });
      return out;
    }

    chunk.forEach((item, i) => {
      // deno-lint-ignore no-explicit-any
      const m = dataObj[`a${i}`] as any;
      if (m && m.id) {
        const romaji = String(m.title?.romaji || m.title?.english || item.expanded || `Anime #${m.id}`).trim();
        const english = m.title?.english ? String(m.title.english).trim() : null;
        const year = typeof m.seasonYear === "number" ? m.seasonYear : (typeof m.startDate?.year === "number" ? m.startDate.year : null);
        out.set(item.idx, {
          status: "found",
          anime: {
            animeId: Number(m.id),
            titleEnglish: english,
            titleRomaji: romaji,
            titleNative: m.title?.native ? String(m.title.native).trim() : null,
            displayTitle: english || romaji,
            coverImage: String(m.coverImage?.large || ""),
            bannerImage: m.bannerImage ? String(m.bannerImage) : null,
            format: m.format ? String(m.format) : null,
            status: m.status ? String(m.status) : null,
            episodes: typeof m.episodes === "number" ? m.episodes : null,
            averageScore: typeof m.averageScore === "number" ? m.averageScore : null,
            genres: Array.isArray(m.genres) ? m.genres.map(String) : [],
            description: "",
            releaseYear: year,
            inUserLibrary: false,
            existingRow: null,
          },
        });
      } else if (hasNon404GlobalError) {
        out.set(item.idx, { status: "error", reason: String(errorsArr[0]?.message || "AniList lookup error") });
      } else {
        out.set(item.idx, { status: "not_found" });
      }
    });
    return out;
  } catch (err) {
    if (attempt < 2) {
      await sleepMs(600 * Math.pow(2, attempt));
      return await fetchAniListChunk(chunk, attempt + 1);
    }
    const msg = err instanceof DOMException && err.name === "AbortError" ? "AniList request timed out" : (err instanceof Error ? err.message : "AniList network error");
    for (const item of chunk) out.set(item.idx, { status: "error", reason: msg });
    return out;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureCatalogBatch(ctx: ActionCtx, animes: ResolvedAnime[]): Promise<{ failedIds: Set<number>; errorMsg: string | null }> {
  const uniqueMap = new Map<number, ReturnType<typeof toCatalogRow>>();
  for (const a of animes) {
    if (a.animeId > 0 && !uniqueMap.has(a.animeId)) uniqueMap.set(a.animeId, toCatalogRow(a));
  }
  const rows = Array.from(uniqueMap.values());
  const failedIds = new Set<number>();
  if (!rows.length) return { failedIds, errorMsg: null };

  const r1 = await ctx.userClient.from("anime").upsert(rows, { onConflict: "anilist_id" });
  if (!r1.error) return { failedIds, errorMsg: null };
  // Shared public catalog fallback for authenticated users without an active community_members row
  const r2 = await ctx.admin.from("anime").upsert(rows, { onConflict: "anilist_id" });
  if (!r2.error) return { failedIds, errorMsg: null };

  // Isolate any single malformed row so all other valid anime still succeed
  let lastErr = r2.error.message || "Catalog batch upsert failed";
  for (const row of rows) {
    const sr = await ctx.admin.from("anime").upsert(row, { onConflict: "anilist_id" });
    if (sr.error) {
      failedIds.add(row.anilist_id);
      lastErr = sr.error.message || lastErr;
    }
  }
  return { failedIds, errorMsg: failedIds.size ? lastErr : null };
}

function isTransientDbError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  return code === "40001" || code === "40P01" || code === "57014" || code.startsWith("08") || /timeout|deadlock|connection|fetch failed|network|502|503|504/.test(msg);
}

async function verifyUserAnimeIds(
  ctx: ActionCtx,
  animeIds: number[],
): Promise<{ ok: boolean; existingIds: Set<number>; error: string | null }> {
  const cleanIds = Array.from(new Set(animeIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)));
  const existingIds = new Set<number>();
  if (!cleanIds.length) return { ok: true, existingIds, error: null };
  try {
    for (let i = 0; i < cleanIds.length; i += 200) {
      const chunk = cleanIds.slice(i, i + 200);
      const { data, error } = await ctx.userClient
        .from("user_anime")
        .select("anime_id,user_id")
        .eq("user_id", ctx.userId)
        .in("anime_id", chunk);
      if (error) return { ok: false, existingIds, error: error.message || "Verification query failed" };
      for (const row of (data || []) as Array<{ anime_id?: number; user_id?: string }>) {
        if (row && String(row.user_id) === ctx.userId && Number(row.anime_id) > 0) {
          existingIds.add(Number(row.anime_id));
        }
      }
    }
    return { ok: true, existingIds, error: null };
  } catch (err) {
    return { ok: false, existingIds, error: err instanceof Error ? err.message : "Verification error" };
  }
}

async function processBulkAddBatch(
  ctx: ActionCtx,
  rawItems: BulkItemInput[],
  defaultStatusRaw: unknown = "plan_to_watch",
  preKnownExistingIds: number[] = [],
): Promise<BulkBatchResult> {
  const defaultStatus = normStatus(defaultStatusRaw) || "plan_to_watch";
  const items = rawItems.slice(0, BULK_MAX_BATCH_SIZE);
  const result: BulkBatchResult = {
    ok: true,
    verified: false,
    user_id: ctx.userId,
    batch_total: items.length,
    added: [],
    already_existed: [],
    not_found: [],
    failed: [],
    pending_verification: [],
    counts: { added: 0, already_existed: 0, not_found: 0, failed: 0, pending_verification: 0 },
    db_error: null,
  };
  const finalizeCounts = () => {
    result.counts = {
      added: result.added.length,
      already_existed: result.already_existed.length,
      not_found: result.not_found.length,
      failed: result.failed.length,
      pending_verification: result.pending_verification.length,
    };
    return result;
  };
  if (!items.length) {
    result.verified = true;
    return finalizeCounts();
  }

  const preKnownSet = new Set(preKnownExistingIds.map(Number).filter((n) => Number.isInteger(n) && n > 0));
  const normalized = items.map((it, idx) => {
    const raw = String(it?.raw ?? it?.title ?? (it?.anime_id ? `id:${it.anime_id}` : "")).trim();
    const title = String(it?.title ?? it?.raw ?? "").trim().slice(0, 180);
    const numId = Number(it?.anime_id);
    const animeId = Number.isInteger(numId) && numId > 0 ? numId : null;
    const status = normStatus(it?.status) || defaultStatus;
    const rating = it?.rating !== undefined && it?.rating !== null ? normRating(it.rating) : null;
    return { idx, raw: raw || title, title, expanded: expandAnimeQuery(title), animeId, status, rating };
  });

  // 1. Check shared public.anime catalog cache first (zero AniList calls for cache hits)
  const resolvedByIdx = await lookupCatalogCacheBatch(ctx, normalized);
  const misses = normalized.filter((x) => !resolvedByIdx.has(x.idx) && (x.animeId || x.expanded));

  // Deduplicate misses by query string so identical titles only query AniList once
  const uniqueMissGroups = new Map<string, Array<typeof misses[number]>>();
  for (const m of misses) {
    const key = m.animeId ? `id:${m.animeId}` : `q:${normMatch(m.expanded) || m.expanded.toLowerCase()}`;
    const arr = uniqueMissGroups.get(key) || [];
    arr.push(m);
    uniqueMissGroups.set(key, arr);
  }
  const uniqueMissList = Array.from(uniqueMissGroups.values()).map((g) => g[0]);
  const aniResults = new Map<number, AniListLookupOutcome>();
  let anyRateLimited = false;
  let maxRetryAfterMs = 0;

  for (let i = 0; i < uniqueMissList.length; i += BULK_ANILIST_CHUNK_SIZE) {
    const chunk = uniqueMissList.slice(i, i + BULK_ANILIST_CHUNK_SIZE);
    const chunkMap = await fetchAniListChunk(chunk, 0);
    chunkMap.forEach((outcome, leadIdx) => {
      if (outcome.status === "error" && outcome.rateLimited) {
        anyRateLimited = true;
        maxRetryAfterMs = Math.max(maxRetryAfterMs, outcome.retryAfterMs || 2000);
      }
      const lead = uniqueMissList.find((u) => u.idx === leadIdx);
      if (!lead) return;
      const key = lead.animeId ? `id:${lead.animeId}` : `q:${normMatch(lead.expanded) || lead.expanded.toLowerCase()}`;
      for (const peer of (uniqueMissGroups.get(key) || [])) {
        aniResults.set(peer.idx, outcome);
        if (outcome.status === "found") resolvedByIdx.set(peer.idx, outcome.anime);
      }
    });
    if (i + BULK_ANILIST_CHUNK_SIZE < uniqueMissList.length) {
      await sleepMs(180); // Respect AniList rate limit gently
    }
  }
  if (anyRateLimited) {
    result.rate_limited = true;
    result.retry_after_ms = maxRetryAfterMs || 2000;
  }

  // Classify unresolved items accurately (not_found vs transient error)
  const resolvedItems: Array<{ meta: typeof normalized[number]; anime: ResolvedAnime }> = [];
  for (const meta of normalized) {
    const anime = resolvedByIdx.get(meta.idx);
    if (anime) {
      resolvedItems.push({ meta, anime });
      continue;
    }
    if (!meta.animeId && !meta.expanded) {
      result.not_found.push({ input: meta.raw, title: meta.title || meta.raw, reason: "Empty title" });
      continue;
    }
    const aniOut = aniResults.get(meta.idx);
    if (aniOut && aniOut.status === "error") {
      result.failed.push({ input: meta.raw, title: meta.title || meta.raw, reason: aniOut.reason });
    } else {
      result.not_found.push({ input: meta.raw, title: meta.title || meta.raw, reason: "Not found on AniList" });
    }
  }

  if (!resolvedItems.length) {
    result.verified = true;
    return finalizeCounts();
  }

  // 2. Batch-upsert newly fetched metadata into shared public.anime catalog
  const toCatalog = resolvedItems.filter((x) => Boolean(x.anime.coverImage)).map((x) => x.anime);
  const { failedIds: catalogFailedIds, errorMsg: catalogErr } = await ensureCatalogBatch(ctx, toCatalog);
  const catalogReady = resolvedItems.filter((x) => {
    if (catalogFailedIds.has(x.anime.animeId)) {
      result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: x.anime.animeId, reason: catalogErr || "Catalog sync failed" });
      return false;
    }
    return true;
  });

  if (!catalogReady.length) {
    result.verified = true;
    result.db_error = catalogErr;
    return finalizeCounts();
  }

  // 3. Query public.user_anime BEFORE inserting so we accurately distinguish already_existed vs newly added
  const uniqueAnimeIds = Array.from(new Set(catalogReady.map((x) => x.anime.animeId)));
  const preCheck = await verifyUserAnimeIds(ctx, uniqueAnimeIds);
  if (!preCheck.ok) {
    // Still attempt safe ignoreDuplicates upsert? No—never claim success blindly if DB is unreachable.
    result.db_error = preCheck.error;
    for (const x of catalogReady) {
      result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: x.anime.animeId, reason: preCheck.error || "Database read failed" });
    }
    result.ok = false;
    return finalizeCounts();
  }
  const existingBeforeIds = new Set<number>([...preCheck.existingIds, ...preKnownSet]);

  // Deduplicate rows to insert by animeId (prevent Postgres duplicate key in single VALUES batch)
  const seenInBatch = new Set<number>();
  const nowIso = new Date().toISOString();
  const rowsToInsert: Array<Record<string, unknown>> = [];
  const itemBatchRole = new Map<number, "new" | "existing">();

  for (const x of catalogReady) {
    const aid = x.anime.animeId;
    if (seenInBatch.has(aid)) continue;
    seenInBatch.add(aid);
    if (existingBeforeIds.has(aid)) {
      itemBatchRole.set(aid, "existing");
      continue;
    }
    itemBatchRole.set(aid, "new");
    const isDone = x.meta.status === "completed";
    const tot = typeof x.anime.episodes === "number" && x.anime.episodes >= 0
      ? x.anime.episodes
      : (["MOVIE", "SPECIAL"].includes(String(x.anime.format || "").toUpperCase()) ? 1 : null);
    const ep = isDone && tot && tot > 0 ? tot : 0;
    rowsToInsert.push({
      user_id: ctx.userId,
      anime_id: aid,
      status: x.meta.status,
      episode_progress: tot !== null && tot > 0 ? Math.min(ep, tot) : ep,
      total_episodes: tot,
      personal_rating: x.meta.rating,
      review_notes: "",
      is_favorite: false,
      updated_at: nowIso,
    });
  }

  // 4. Single batch INSERT with ON CONFLICT (user_id, anime_id) DO NOTHING (never overwrites user progress!)
  let insertError: { message?: string; code?: string } | null = null;
  if (rowsToInsert.length) {
    let up = await ctx.userClient
      .from("user_anime")
      .upsert(rowsToInsert, { onConflict: "user_id,anime_id", ignoreDuplicates: true })
      .select("anime_id,user_id,status,date_added");
    if (up.error && isTransientDbError(up.error)) {
      // Check DB before retrying so we never duplicate or double-count
      const midCheck = await verifyUserAnimeIds(ctx, rowsToInsert.map((r) => Number(r.anime_id)));
      const remaining = midCheck.ok
        ? rowsToInsert.filter((r) => !midCheck.existingIds.has(Number(r.anime_id)))
        : rowsToInsert;
      if (remaining.length) {
        await sleepMs(450);
        up = await ctx.userClient
          .from("user_anime")
          .upsert(remaining, { onConflict: "user_id,anime_id", ignoreDuplicates: true })
          .select("anime_id,user_id,status,date_added");
      } else {
        up = { data: [], error: null };
      }
    }
    if (up.error) {
      insertError = up.error;
      result.db_error = up.error.message || "Library batch insert failed";
      // Isolate per-row ONLY if the batch failed due to a data/constraint error (not auth/RLS)
      const isAuthOrRls = up.error.code === "42501" || /permission|row-level security|jwt|unauthorized/i.test(String(up.error.message || ""));
      if (!isAuthOrRls && rowsToInsert.length > 1) {
        let isolatedAnySuccess = false;
        for (const r of rowsToInsert) {
          const single = await ctx.userClient
            .from("user_anime")
            .upsert(r, { onConflict: "user_id,anime_id", ignoreDuplicates: true })
            .select("anime_id,user_id");
          if (!single.error) isolatedAnySuccess = true;
        }
        if (isolatedAnySuccess) insertError = null;
      }
    }
  }

  // 5. MANDATORY READ-BACK VERIFICATION against public.user_anime for ctx.userId
  const postCheck = await verifyUserAnimeIds(ctx, uniqueAnimeIds);
  if (!postCheck.ok) {
    result.verified = false;
    result.db_error = result.db_error || postCheck.error;
    const assigned = new Set<number>();
    for (const x of catalogReady) {
      const aid = x.anime.animeId;
      if (itemBatchRole.get(aid) === "existing" || assigned.has(aid)) {
        result.already_existed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status });
      } else if (insertError) {
        result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, reason: insertError.message || "Insert failed" });
      } else {
        result.pending_verification.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status, reason: postCheck.error || "Read-back verification failed" });
      }
      assigned.add(aid);
    }
    result.ok = !insertError;
    return finalizeCounts();
  }

  result.verified = true;
  const confirmedAddedInBatch = new Set<number>();
  for (const x of catalogReady) {
    const aid = x.anime.animeId;
    const existsNow = postCheck.existingIds.has(aid);
    const wasAlreadyThere = existingBeforeIds.has(aid) || confirmedAddedInBatch.has(aid);

    if (existsNow && wasAlreadyThere) {
      result.already_existed.push({
        input: x.meta.raw,
        title: x.anime.displayTitle,
        anime_id: aid,
        status: x.meta.status,
        ...(confirmedAddedInBatch.has(aid) ? { reason: "Duplicate in request" } : {}),
      });
    } else if (existsNow && !wasAlreadyThere) {
      confirmedAddedInBatch.add(aid);
      result.added.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status });
      syncLocalLibCache(ctx, x.anime, { status: x.meta.status, episode_progress: x.meta.status === "completed" ? (x.anime.episodes ?? 1) : 0, total_episodes: x.anime.episodes, personal_rating: x.meta.rating });
    } else if (insertError) {
      result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, reason: insertError.message || "Database insert failed" });
    } else {
      result.pending_verification.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status, reason: "Row not found in database after insert" });
    }
  }
  return finalizeCounts();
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

const DISCORD_GOLD_COLOR = 0xd4af37;
const DISCORD_COMPONENTS_V2_FLAG = 1 << 15; // 32768
const DISCORD_MAX_TEXT_LEN = 1900;

interface CentralizedStats {
  unique_franchises: number;
  total_entries: number;
  total_seasons: number;
  total_movies: number;
  total_ovas_onas_specials: number;
  total_episodes_watched: number;
  completed_franchises: number;
  completed_entries: number;
  watching_entries: number;
  planned_entries: number;
  on_hold_entries: number;
  dropped_entries: number;
  rewatching_entries: number;
  favorite_entries: number;
  mean_rating: number | null;
  favorite_genres: string[];
}

// Centralized franchise-aware stats matching Android LibraryStatsCalculator & Web computeCentralizedLibraryStats
function computeCentralizedStats(rows: UserAnimeRow[]): CentralizedStats {
  const list = Array.isArray(rows) ? rows : [];
  const groups = new Map<string, UserAnimeRow[]>();
  let totalSeasons = 0;
  let totalMovies = 0;
  let totalOvas = 0;
  let totalEpisodes = 0;
  let completedEntries = 0;
  let watchingEntries = 0;
  let plannedEntries = 0;
  let onHoldEntries = 0;
  let droppedEntries = 0;
  let rewatchingEntries = 0;
  let favoriteEntries = 0;
  const ratings: number[] = [];
  const genreCounts = new Map<string, number>();

  for (const r of list) {
    const parent = Number(r.anime?.parent_anime_id || 0);
    const franchise = Number(r.anime?.franchise_id || 0);
    const ownId = Number(r.anime_id || r.anime?.anilist_id || 0);
    const keyId = parent > 0 ? parent : (franchise > 0 ? franchise : ownId);
    const key = `fr:${keyId}`;
    const arr = groups.get(key) || [];
    arr.push(r);
    groups.set(key, arr);

    const fmt = String(r.anime?.format || "TV").trim().toUpperCase();
    if (fmt === "MOVIE") totalMovies++;
    else if (fmt === "OVA" || fmt === "ONA" || fmt === "SPECIAL") totalOvas++;
    else if (fmt !== "MUSIC") totalSeasons++;

    totalEpisodes += Math.max(0, Math.floor(Number(r.episode_progress || 0)));

    const st = String(r.status || "plan_to_watch").trim().toLowerCase();
    if (st === "completed") completedEntries++;
    else if (st === "watching") watchingEntries++;
    else if (st === "plan_to_watch") plannedEntries++;
    else if (st === "on_hold") onHoldEntries++;
    else if (st === "dropped") droppedEntries++;
    else if (st === "rewatching") rewatchingEntries++;

    if (r.is_favorite) favoriteEntries++;
    const rt = Number(r.personal_rating || 0);
    if (Number.isFinite(rt) && rt > 0) ratings.push(rt);

    const w = r.is_favorite ? 2 : 1;
    for (const g of (Array.isArray(r.anime?.genres) ? r.anime!.genres! : [])) {
      const name = String(g || "").trim();
      if (name) genreCounts.set(name, (genreCounts.get(name) || 0) + w);
    }
  }

  let completedFranchises = 0;
  for (const group of groups.values()) {
    const hasDone = group.some((x) => String(x.status || "").toLowerCase() === "completed");
    const hasActive = group.some((x) => {
      const s = String(x.status || "").toLowerCase();
      return s === "watching" || s === "on_hold";
    });
    if (hasDone && !hasActive) completedFranchises++;
  }

  const meanRating = ratings.length
    ? Number((ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(2))
    : null;
  const favoriteGenres = Array.from(genreCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([g]) => g);

  return {
    unique_franchises: groups.size,
    total_entries: list.length,
    total_seasons: totalSeasons,
    total_movies: totalMovies,
    total_ovas_onas_specials: totalOvas,
    total_episodes_watched: totalEpisodes,
    completed_franchises: completedFranchises,
    completed_entries: completedEntries,
    watching_entries: watchingEntries,
    planned_entries: plannedEntries,
    on_hold_entries: onHoldEntries,
    dropped_entries: droppedEntries,
    rewatching_entries: rewatchingEntries,
    favorite_entries: favoriteEntries,
    mean_rating: meanRating,
    favorite_genres: favoriteGenres,
  };
}

// Fetch ALL user_anime rows paginated (no .limit(200) truncation!) with graceful optional-column fallback
// deno-lint-ignore no-explicit-any
async function fetchAllUserAnimeRowsForUser(userClient: any, userId: string): Promise<UserAnimeRow[]> {
  const pageSize = 1000;
  const all: UserAnimeRow[] = [];
  let useExtraCols = true;
  const baseSel = "anime_id,status,episode_progress,total_episodes,personal_rating,is_favorite,review_notes,date_added,date_completed,updated_at";
  const animeBaseSel = "anilist_id,title_english,title_romaji,genres,episodes,format,status,average_score,popularity,cover_image,banner_image,release_year";
  for (let from = 0; from < 10000; from += pageSize) {
    const sel = useExtraCols
      ? `${baseSel},previous_episode_progress,anime(${animeBaseSel},parent_anime_id,franchise_id)`
      : `${baseSel},anime(${animeBaseSel})`;
    const { data, error } = await userClient
      .from("user_anime")
      .select(sel)
      .eq("user_id", userId)
      .order("date_added", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) {
      if (useExtraCols && /previous_episode_progress|parent_anime_id|franchise_id|42703/i.test(String(error.message || ""))) {
        useExtraCols = false;
        from -= pageSize;
        continue;
      }
      break;
    }
    if (!Array.isArray(data) || data.length === 0) break;
    all.push(...(data as UserAnimeRow[]));
    if (data.length < pageSize) break;
  }
  return all;
}

function splitDiscordChunks(text: string, maxLen = DISCORD_MAX_TEXT_LEN): string[] {
  const clean = String(text || "").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const lines = clean.split("\n");
  const chunks: string[] = [];
  let cur = "";
  for (const line of lines) {
    if (cur.length + line.length + 1 > maxLen) {
      if (cur.trim()) chunks.push(cur.trim());
      cur = line.length > maxLen ? line.slice(0, maxLen) : line;
    } else {
      cur = cur ? `${cur}\n${line}` : line;
    }
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

function fmtDiscordAnimeStatus(raw: string | null | undefined): string {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "FINISHED" || s === "FINISHED_AIRING") return "Finished";
  if (s === "RELEASING" || s === "CURRENTLY_AIRING") return "Airing";
  if (s === "NOT_YET_RELEASED") return "Upcoming";
  if (s === "CANCELLED") return "Cancelled";
  if (s === "HIATUS") return "Hiatus";
  return s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "Unknown";
}

interface DiscordCardInput {
  animeId: number;
  title: string;
  posterUrl?: string | null;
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

// Reuses the exact approved Anime Universe Discord recommendation template (Components V2 + classic embed fallback)
function buildApprovedDiscordCardComponentsV2(tpl: DiscordCardInput): Record<string, unknown> {
  const children: Array<Record<string, unknown>> = [];
  if (tpl.posterUrl) {
    children.push({
      type: 12,
      items: [{ media: { url: tpl.posterUrl }, description: `${tpl.title} Poster` }],
    });
  }
  children.push(
    {
      type: 10,
      content: [
        `## ${tpl.title.toUpperCase()}`,
        `**★ ${tpl.ratingValueText}**   ·   *${tpl.ratingCountText}*`,
        "",
        "-# FORMAT   |   STATUS",
        `**${tpl.formatDisplay}**   |   **${tpl.statusDisplay}**`,
        "-# EPISODES   |   GENRES",
        `**${tpl.episodesDisplay}**   |   **${tpl.genresDisplay}**`,
      ].join("\n"),
    },
    { type: 14, divider: true, spacing: 1 },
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
    { type: 14, divider: true, spacing: 1 },
    {
      type: 1,
      components: [{ type: 2, style: 5, label: "Anime Universe", url: tpl.siteUrl }],
    },
  );
  return {
    flags: DISCORD_COMPONENTS_V2_FLAG,
    allowed_mentions: { parse: [] },
    components: [{ type: 17, accent_color: DISCORD_GOLD_COLOR, components: children }],
  };
}

function buildApprovedDiscordCardEmbedFallback(tpl: DiscordCardInput): Record<string, unknown> {
  const embed: Record<string, unknown> = {
    color: DISCORD_GOLD_COLOR,
    title: tpl.title.toUpperCase(),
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
  if (tpl.posterUrl) embed.image = { url: tpl.posterUrl };
  return {
    allowed_mentions: { parse: [] },
    embeds: [embed],
    components: [{ type: 1, components: [{ type: 2, style: 5, label: "Anime Universe", url: tpl.siteUrl }] }],
  };
}

async function openUserDmChannel(botToken: string, discordUserId: string): Promise<{ ok: boolean; channelId?: string; dmsClosed?: boolean; error?: string }> {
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
      dmsClosed,
      error: dmsClosed
        ? "Cannot send DM. Allow DMs from server members and make sure you share a server with Yuki."
        : String(chData?.message || `Failed to open Discord DM (${chResp.status}).`),
    };
  }
  return { ok: true, channelId: String(chData.id) };
}

async function postVerifiedDiscordMessage(
  botToken: string,
  channelId: string,
  body: Record<string, unknown>,
  retries = 1,
): Promise<{ ok: boolean; messageId?: string; status?: number; dmsClosed?: boolean; error?: string }> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const resp = await discordBotRequest(botToken, `/channels/${encodeURIComponent(channelId)}/messages`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (resp.status === 429 && attempt < retries) {
      const data429 = await resp.json().catch(() => null);
      const waitMs = Math.min(5000, Math.max(500, Math.ceil(Number(data429?.retry_after || 1) * 1000)));
      await sleepMs(waitMs);
      continue;
    }
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.id) {
      const code = Number(data?.code || 0);
      const dmsClosed = code === 50007 || code === 50278 || resp.status === 403;
      return {
        ok: false,
        status: resp.status,
        dmsClosed,
        error: dmsClosed
          ? "Your Discord DMs are closed to Yuki's bot. Enable DMs from shared servers to receive messages."
          : String(data?.message || `Discord rejected the message (HTTP ${resp.status}).`),
      };
    }
    return { ok: true, messageId: String(data.id), status: resp.status };
  }
  return { ok: false, error: "Discord rate limit prevented delivery." };
}

function buildDiscordCardFromAnime(anime: ResolvedAnime, opts: { note?: string; rating?: number | null; recommendedBy?: string; ratingCount?: number | null }): DiscordCardInput {
  const starFromPersonal = opts.rating !== null && opts.rating !== undefined && opts.rating > 0 ? opts.rating : null;
  const starFromAni = anime.averageScore && anime.averageScore > 0 ? Number((anime.averageScore / 20).toFixed(1)) : null;
  const chosenStar = starFromPersonal ?? starFromAni;
  const ratingValueText = chosenStar !== null ? `${Number(chosenStar).toFixed(1)} / 5` : "Unrated";
  const ratingCountText = opts.ratingCount && opts.ratingCount > 0
    ? `${opts.ratingCount} rating${opts.ratingCount === 1 ? "" : "s"}`
    : (starFromPersonal !== null ? "Your rating" : "Community score");
  const cleanNote = String(opts.note || anime.existingRow?.review_notes || "").trim().slice(0, 260) || "Check this anime out in Anime Universe!";
  const encodedTitle = encodeURIComponent(`${anime.displayTitle} official trailer`);
  return {
    animeId: anime.animeId,
    title: anime.displayTitle,
    posterUrl: anime.coverImage || null,
    ratingValueText,
    ratingCountText,
    formatDisplay: String(anime.format || "TV").toUpperCase().replace(/_/g, " "),
    statusDisplay: fmtDiscordAnimeStatus(anime.status),
    episodesDisplay: anime.episodes && anime.episodes > 0 ? String(anime.episodes) : "Ongoing",
    genresDisplay: (Array.isArray(anime.genres) && anime.genres.length ? anime.genres.slice(0, 3).join(", ") : "Anime"),
    noteDisplay: cleanNote,
    recommendedByDisplay: opts.recommendedBy || "Yuki",
    trailerUrl: `https://www.youtube.com/results?search_query=${encodedTitle}`,
    siteUrl: `https://anilist.co/anime/${anime.animeId}`,
  };
}

async function executeAction(call: ActionCall, ctx: ActionCtx): Promise<ActionResult> {
  const tool = String(call.name || "").trim();
  const args = call.args && typeof call.args === "object" ? call.args : {};
  const fail = (error: string, summary: string): ActionResult => ({ tool, ok: false, error, summary, refreshScopes: [], clientActions: [], animeCards: [] });
  const ok = (data: Record<string, unknown>, summary: string, refreshScopes: string[] = [], clientActions: ClientAction[] = [], animeCards: Record<string, unknown>[] = [], settingsPatch?: Record<string, unknown>): ActionResult =>
    ({ tool, ok: true, data, summary, refreshScopes, clientActions, animeCards, settingsPatch });

  if (tool !== "send_discord_dm" && /\b(friend|friends|chat|message|dm|notification|notifications|notify)\b/i.test(tool)) {
    return fail("Outside allowed scope.", "Blocked");
  }

  switch (tool) {
    case "manage_anime_library": {
      const op = String(args.operation || "").trim().toLowerCase();
      if (op === "list") {
        const st = normStatus(args.status);
        const tz = sanitizeTz(ctx.userTimezone);
        const rows = st ? ctx.userAnimeRows.filter((r) => r.status === st) : ctx.userAnimeRows;
        return ok({
          filter: st || "all",
          count: rows.length,
          timezone: tz,
          items: rows.slice(0, 50).map((r) => ({
            title: r.anime?.title_english || r.anime?.title_romaji || `Anime #${r.anime_id}`,
            status: r.status,
            ep: `${r.episode_progress || 0}/${r.total_episodes || r.anime?.episodes || "?"}`,
            rating: r.personal_rating,
            date_added: r.date_added || null,
            date_added_local: fmtLocalTs(r.date_added, tz) || null,
            date_completed_local: fmtLocalTs(r.date_completed, tz) || null,
            updated_at_local: fmtLocalTs(r.updated_at, tz) || null,
          })),
        }, `Listed ${rows.length} anime`);
      }
      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, op === "add");
      if (!anime) return fail("Could not find that anime title.", "Anime not found");
      if (op === "add" || op === "update_status") {
        const catErr = await ensureCatalog(ctx, anime);
        if (catErr) return fail(catErr, `Catalog sync failed for ${anime.displayTitle}`);
        const preCheck = await verifyUserAnimeIds(ctx, [anime.animeId]);
        const existedBefore = preCheck.ok ? preCheck.existingIds.has(anime.animeId) : Boolean(anime.existingRow);
        const nextStatus = normStatus(args.status) || anime.existingRow?.status || "plan_to_watch";
        const isDone = nextStatus === "completed";
        const isReleasing = /^(RELEASING|CURRENTLY_AIRING|AIRING|NOT_YET_RELEASED)$/i.test(String(anime.status || ""));
        const knownTotal = (anime.episodes && anime.episodes > 0)
          ? anime.episodes
          : (anime.existingRow?.total_episodes && anime.existingRow.total_episodes > 0 ? anime.existingRow.total_episodes : null);
        const tot = knownTotal ?? (!isReleasing && ["MOVIE", "SPECIAL"].includes(String(anime.format || "").toUpperCase()) ? 1 : null);
        const prevEp = Number(anime.existingRow?.episode_progress ?? 0);
        const nextEp = isDone && tot && tot > 0 ? tot : (tot !== null && tot > 0 ? Math.min(prevEp, tot) : prevEp);
        const parsedRating = args.rating !== undefined ? normRating(args.rating) : (anime.existingRow?.personal_rating ?? null);
        const upsertPayload: Record<string, unknown> = {
          user_id: ctx.userId,
          anime_id: anime.animeId,
          status: nextStatus,
          episode_progress: nextEp,
          total_episodes: tot,
          personal_rating: parsedRating,
          review_notes: anime.existingRow?.review_notes ?? "",
          is_favorite: anime.existingRow?.is_favorite ?? false,
          updated_at: new Date().toISOString(),
        };
        if (isDone && tot && tot > 0 && prevEp < tot) {
          upsertPayload.previous_episode_progress = prevEp;
        }
        let { data: savedRow, error } = await ctx.userClient.from("user_anime")
          .upsert(upsertPayload, { onConflict: "user_id,anime_id" })
          .select("user_id,anime_id,status,episode_progress,total_episodes,date_added").maybeSingle();
        if (error && /previous_episode_progress|PGRST204/i.test(String(error.message || ""))) {
          delete upsertPayload.previous_episode_progress;
          const retry = await ctx.userClient.from("user_anime")
            .upsert(upsertPayload, { onConflict: "user_id,anime_id" })
            .select("user_id,anime_id,status,episode_progress,total_episodes,date_added").maybeSingle();
          savedRow = retry.data;
          error = retry.error;
        }
        if (error) return fail(error.message || "Library update failed.", `Failed updating ${anime.displayTitle}`);
        // Mandatory DB verification: confirm row belongs to user and matches requested status/progress
        if (!savedRow || String(savedRow.user_id) !== ctx.userId || Number(savedRow.anime_id) !== anime.animeId) {
          return fail("Database did not confirm the saved entry.", `Unverified save for ${anime.displayTitle}`);
        }
        const confirmedEp = Number(savedRow.episode_progress ?? nextEp);
        const confirmedTot = savedRow.total_episodes ?? tot;
        syncLocalLibCache(ctx, anime, { status: String(savedRow.status || nextStatus), episode_progress: confirmedEp, total_episodes: confirmedTot, personal_rating: parsedRating, date_added: savedRow.date_added || undefined });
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
        const verb = op === "add" ? (existedBefore ? "Already in library (updated)" : "Added") : "Updated";
        return ok(
          { anime_id: anime.animeId, title: anime.displayTitle, status: String(savedRow.status || nextStatus), episode_progress: confirmedEp, total_episodes: confirmedTot, rating: parsedRating, verified: true, already_existed: existedBefore, saved_user_id: savedRow.user_id, date_added: savedRow.date_added || null },
          `${verb} ${anime.displayTitle} (${savedRow.status || nextStatus}, ep ${confirmedEp}${confirmedTot ? `/${confirmedTot}` : ""})`,
          scopes, [], op === "add" && anime.coverImage ? [toCard(anime)] : [],
        );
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

    case "bulk_add_anime_library": {
      const defaultStatus = normStatus(args.status) || "plan_to_watch";
      const rawTitles = Array.isArray(args.titles) ? args.titles.map((t) => String(t || "").trim()).filter(Boolean) : [];
      const rawIds = Array.isArray(args.anime_ids) ? args.anime_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
      const allInputs: BulkItemInput[] = [
        ...rawTitles.map((t) => ({ raw: t, title: t, status: defaultStatus })),
        ...rawIds.map((id) => ({ raw: `id:${id}`, anime_id: id, status: defaultStatus })),
      ];
      if (!allInputs.length) return fail("Provide at least one anime title or ID.", "Empty bulk list");

      const agg = {
        added: [] as BulkItemOutcome[],
        already_existed: [] as BulkItemOutcome[],
        not_found: [] as BulkItemOutcome[],
        failed: [] as BulkItemOutcome[],
        pending_verification: [] as BulkItemOutcome[],
      };
      const seenExistingIds = new Set<number>();
      const startTs = Date.now();
      const maxServerMs = 19_000;
      const chunkSize = 25;
      let cursor = 0;
      let verifiedAll = true;

      while (cursor < allInputs.length) {
        if (cursor > 0 && Date.now() - startTs >= maxServerMs) break;
        const slice = allInputs.slice(cursor, cursor + chunkSize);
        const batchRes = await processBulkAddBatch(ctx, slice, defaultStatus, Array.from(seenExistingIds));
        if (!batchRes.verified) verifiedAll = false;
        batchRes.added.forEach((x) => { if (x.anime_id) seenExistingIds.add(x.anime_id); agg.added.push(x); });
        batchRes.already_existed.forEach((x) => { if (x.anime_id) seenExistingIds.add(x.anime_id); agg.already_existed.push(x); });
        agg.not_found.push(...batchRes.not_found);
        agg.failed.push(...batchRes.failed);
        agg.pending_verification.push(...batchRes.pending_verification);
        cursor += slice.length;
      }

      const remaining = allInputs.slice(cursor);
      const clientActions: ClientAction[] = [];
      if (remaining.length > 0) {
        // Hand remaining items cleanly to the client batch orchestrator so nothing is silently dropped
        clientActions.push({
          type: "continue_bulk_add",
          payload: {
            default_status: defaultStatus,
            pending_json: JSON.stringify(remaining),
            prior_added: agg.added.length,
            prior_existing: agg.already_existed.length,
            prior_not_found: agg.not_found.length,
            prior_failed: agg.failed.length,
            total_requested: allInputs.length,
          },
        });
      }

      const summary = remaining.length > 0
        ? `Processed ${cursor}/${allInputs.length} (added ${agg.added.length}, already in library ${agg.already_existed.length}, not found ${agg.not_found.length}, failed ${agg.failed.length}); continuing remaining ${remaining.length}`
        : `Verified bulk add ${agg.added.length}/${allInputs.length} (already existed: ${agg.already_existed.length}, not found: ${agg.not_found.length}, failed: ${agg.failed.length}, pending: ${agg.pending_verification.length})`;

      return ok(
        {
          verified: verifiedAll && remaining.length === 0,
          total_requested: allInputs.length,
          processed: cursor,
          remaining_count: remaining.length,
          default_status: defaultStatus,
          counts: {
            added: agg.added.length,
            already_existed: agg.already_existed.length,
            not_found: agg.not_found.length,
            failed: agg.failed.length,
            pending_verification: agg.pending_verification.length,
          },
          not_found_titles: agg.not_found.slice(0, 20).map((x) => x.title),
          failed_items: agg.failed.slice(0, 20),
          pending_items: agg.pending_verification.slice(0, 20),
          added_ids: agg.added.map((x) => x.anime_id).filter(Boolean),
          already_existed_ids: agg.already_existed.map((x) => x.anime_id).filter(Boolean),
        },
        summary,
        ["library"],
        clientActions,
      );
    }

    case "bulk_edit_anime_library": {
      const op = String(args.operation || "").trim().toLowerCase();
      const allowedOps = ["update_status", "set_favorite", "set_rating", "clear_rating", "remove", "mark_completed"];
      if (!allowedOps.includes(op)) return fail(`Unsupported bulk edit op: ${op}`, "Invalid bulk edit op");

      const fromStatusRaw = String(args.from_status || "").trim().toLowerCase();
      const fromFilter = fromStatusRaw === "favorites" || fromStatusRaw === "favorite"
        ? "favorites"
        : (fromStatusRaw && fromStatusRaw !== "all" ? normStatus(fromStatusRaw) : null);
      const toStatus = op === "mark_completed" ? "completed" : normStatus(args.to_status);
      if (op === "update_status" && !toStatus) return fail("Specify a valid target status (watching|completed|plan_to_watch|on_hold|dropped).", "Missing target status");
      const targetFav = typeof args.is_favorite === "boolean" ? args.is_favorite : true;
      const targetRating = op === "set_rating" ? normRating(args.rating) : null;
      if (op === "set_rating" && targetRating === null) return fail("Provide a valid rating (0.1..5.0 or 1..10).", "Invalid rating");
      const rawLimit = Number(args.limit);
      const maxCount = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 500;

      const explicitIds = new Set<number>(Array.isArray(args.anime_ids) ? args.anime_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
      const explicitTitles = Array.isArray(args.titles) ? args.titles.map((t) => String(t || "").trim().toLowerCase()).filter(Boolean) : [];

      const allRows = await fetchAllUserAnimeRowsForUser(ctx.userClient, ctx.userId);

      const rows = (Array.isArray(allRows) ? allRows : []).filter((r: any) => {
        const aid = Number(r.anime_id);
        if (explicitIds.size > 0 || explicitTitles.length > 0) {
          if (explicitIds.has(aid)) return true;
          const eng = String(r.anime?.title_english || "").toLowerCase();
          const rom = String(r.anime?.title_romaji || "").toLowerCase();
          return explicitTitles.some((t) => (eng && (eng === t || eng.includes(t))) || (rom && (rom === t || rom.includes(t))));
        }
        if (fromFilter === "favorites") return r.is_favorite === true;
        if (fromFilter) return normStatus(r.status) === fromFilter;
        return true;
      }).slice(0, maxCount);

      if (!rows.length) {
        return ok({ verified: true, matched: 0, updated: 0, removed: 0, failed: 0 }, "No matching anime found in your library.", ["library"]);
      }

      const nowIso = new Date().toISOString();
      let updated = 0;
      let removed = 0;
      let failed = 0;
      const errors: string[] = [];

      const ids = rows.map((r: any) => Number(r.anime_id)).filter((n) => Number.isInteger(n) && n > 0);
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        if (op === "remove") {
          const { error: delErr } = await ctx.userClient.from("user_anime").delete().eq("user_id", ctx.userId).in("anime_id", chunk);
          if (delErr) { failed += chunk.length; errors.push(delErr.message); continue; }
          const { data: still } = await ctx.userClient.from("user_anime").select("anime_id").eq("user_id", ctx.userId).in("anime_id", chunk);
          const remainingCount = Array.isArray(still) ? still.length : 0;
          removed += Math.max(0, chunk.length - remainingCount);
          failed += remainingCount;
        } else if (op === "mark_completed" || op === "update_status" || op === "set_favorite" || op === "set_rating" || op === "clear_rating") {
          if (op === "mark_completed" || (op === "update_status" && toStatus === "completed")) {
            // Update rows individually only for completed progress clamping when total_episodes varies
            const chunkRows = rows.slice(i, i + 50);
            for (const r of chunkRows) {
              const tot = typeof r.total_episodes === "number" && r.total_episodes > 0 ? r.total_episodes : null;
              const patch: Record<string, unknown> = { status: "completed", updated_at: nowIso };
              if (tot !== null) patch.episode_progress = tot;
              const { error: uErr } = await ctx.userClient.from("user_anime").update(patch).eq("user_id", ctx.userId).eq("anime_id", Number(r.anime_id));
              if (uErr) { failed++; if (errors.length < 5) errors.push(uErr.message); } else { updated++; }
            }
          } else {
            const patch: Record<string, unknown> = { updated_at: nowIso };
            if (op === "update_status") patch.status = toStatus;
            if (op === "set_favorite") patch.is_favorite = targetFav;
            if (op === "set_rating") patch.personal_rating = targetRating;
            if (op === "clear_rating") patch.personal_rating = null;
            const { error: uErr } = await ctx.userClient.from("user_anime").update(patch).eq("user_id", ctx.userId).in("anime_id", chunk);
            if (uErr) { failed += chunk.length; errors.push(uErr.message); continue; }
            updated += chunk.length;
          }
        }
      }

      const verified = failed === 0;
      const summary = op === "remove"
        ? `Verified bulk remove: removed ${removed}/${ids.length} (failed: ${failed})`
        : `Verified bulk edit (${op}): updated ${updated}/${ids.length} (failed: ${failed})`;
      return ok({ verified, operation: op, matched: ids.length, updated, removed, failed, errors: errors.slice(0, 5) }, summary, ["library"]);
    }

    case "update_episode_progress": {
      const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, false);
      if (!anime) return fail("Could not identify that anime.", "Anime not found");
      const catErr = await ensureCatalog(ctx, anime);
      if (catErr) return fail(catErr, "Catalog sync failed");
      const curEp = Number(anime.existingRow?.episode_progress || 0);
      const isReleasing = /^(RELEASING|CURRENTLY_AIRING|AIRING|NOT_YET_RELEASED)$/i.test(String(anime.status || ""));
      const knownTotal = (anime.episodes && anime.episodes > 0)
        ? anime.episodes
        : (anime.existingRow?.total_episodes && anime.existingRow.total_episodes > 0 ? anime.existingRow.total_episodes : null);
      const tot = knownTotal ?? (!isReleasing && ["MOVIE", "SPECIAL"].includes(String(anime.format || "").toUpperCase()) ? 1 : null);
      let nextEp = curEp;
      if (args.mark_completed === true) nextEp = tot && tot > 0 ? tot : curEp;
      else if (typeof args.episodes_watched === "number" && Number.isFinite(args.episodes_watched)) nextEp = Math.max(0, Math.min(5000, Math.floor(args.episodes_watched)));
      else if (typeof args.episode_delta === "number" && Number.isFinite(args.episode_delta)) nextEp = Math.max(0, Math.min(5000, curEp + Math.trunc(args.episode_delta)));
      if (tot && tot > 0 && nextEp > tot) nextEp = tot;
      const nextStatus = (args.mark_completed === true || (!isReleasing && tot && tot > 0 && nextEp >= tot)) ? "completed" : (anime.existingRow?.status || "watching");
      const writePayload: Record<string, unknown> = {
        user_id: ctx.userId,
        anime_id: anime.animeId,
        status: nextStatus,
        episode_progress: nextEp,
        total_episodes: tot,
        updated_at: new Date().toISOString(),
      };
      if (nextStatus === "completed" && tot && tot > 0 && curEp < tot) {
        writePayload.previous_episode_progress = curEp;
      }
      let { data: verifiedRow, error: wErr } = await ctx.userClient
        .from("user_anime")
        .upsert(writePayload, { onConflict: "user_id,anime_id" })
        .select("user_id,anime_id,status,episode_progress,total_episodes")
        .maybeSingle();
      if (wErr && /previous_episode_progress|PGRST204/i.test(String(wErr.message || ""))) {
        delete writePayload.previous_episode_progress;
        const retry = await ctx.userClient
          .from("user_anime")
          .upsert(writePayload, { onConflict: "user_id,anime_id" })
          .select("user_id,anime_id,status,episode_progress,total_episodes")
          .maybeSingle();
        verifiedRow = retry.data;
        wErr = retry.error;
      }
      if (wErr || !verifiedRow || String(verifiedRow.user_id) !== ctx.userId) {
        return fail(wErr?.message || "Database did not confirm progress update.", "Progress failed");
      }
      const savedEp = Number(verifiedRow.episode_progress ?? nextEp);
      const savedSt = String(verifiedRow.status || nextStatus);
      const savedTot = verifiedRow.total_episodes ?? tot;
      syncLocalLibCache(ctx, anime, { episode_progress: savedEp, status: savedSt, total_episodes: savedTot });
      return ok(
        { title: anime.displayTitle, anime_id: anime.animeId, episodes_watched: savedEp, total_episodes: savedTot, status: savedSt, verified: true },
        `Updated ${anime.displayTitle} to ep ${savedEp}${savedTot ? `/${savedTot}` : ""} (${savedSt})`,
        ["library", "home"],
      );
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
      const tz = sanitizeTz(ctx.userTimezone);
      const ca: ClientAction[] = args.open_detail === true ? [{ type: "open_page", payload: { destination: "anime_detail", anime_id: anime.animeId, anime_title: anime.displayTitle } }] : [];
      return ok({
        title: anime.displayTitle, format: anime.format, episodes: anime.episodes, year: anime.releaseYear,
        genres: anime.genres.slice(0, 5), summary: anime.description, in_library: anime.inUserLibrary,
        user_status: anime.existingRow?.status || null, user_rating: anime.existingRow?.personal_rating ?? null,
        date_added: anime.existingRow?.date_added || null,
        date_added_local: fmtLocalTs(anime.existingRow?.date_added, tz) || null,
        date_completed_local: fmtLocalTs(anime.existingRow?.date_completed, tz) || null,
        updated_at_local: fmtLocalTs(anime.existingRow?.updated_at, tz) || null,
      }, `Inspected ${anime.displayTitle}`, [], ca, anime.coverImage ? [toCard(anime)] : []);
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
      const FIN_DAY_MAP: Record<string, number> = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
      const FIN_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      if (typeof args.finished_reminder_enabled === "boolean") {
        sp.finished_reminder_enabled = args.finished_reminder_enabled;
        applied.push(`finished_reminder=${args.finished_reminder_enabled ? "on" : "off"}`);
      }
      if (typeof args.finished_reminder_day === "string") {
        const dKey = args.finished_reminder_day.trim().toLowerCase();
        if (dKey in FIN_DAY_MAP) {
          sp.finished_reminder_day = FIN_DAY_MAP[dKey];
          applied.push(`finished_day=${FIN_DAY_NAMES[FIN_DAY_MAP[dKey]]}`);
        }
      }
      if (args.finished_reminder_hour !== undefined && args.finished_reminder_hour !== null) {
        const h = Math.floor(Number(args.finished_reminder_hour));
        if (Number.isFinite(h) && h >= 0 && h <= 23) {
          sp.finished_reminder_hour = h;
          applied.push(`finished_hour=${h}`);
        }
      }
      if (args.finished_reminder_minute !== undefined && args.finished_reminder_minute !== null) {
        const m = Math.floor(Number(args.finished_reminder_minute));
        if (Number.isFinite(m) && m >= 0 && m <= 59) {
          sp.finished_reminder_minute = m;
          applied.push(`finished_minute=${String(m).padStart(2, "0")}`);
        }
      }
      if (!applied.length) return fail("No valid setting changes specified.", "No changes");
      return ok({ applied, ...payload, ...(Object.keys(sp).length ? { saved_preferences: sp } : {}) }, `Updated settings (${applied.join(", ")})`, ["settings"], [{ type: "update_settings", payload }], [], Object.keys(sp).length ? sp : undefined);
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

    case "send_discord_dm": {
      const op = String(args.operation || "").trim().toLowerCase();
      const allowedOps = new Set([
        "custom_message", "anime_card", "multiple_anime_cards",
        "library_list", "stats_report", "summary", "anime_progress", "recommendations",
      ]);
      if (!allowedOps.has(op)) return fail(`Unsupported Discord DM operation: ${op}`, "Invalid Discord DM op");

      // 1. Verify authenticated user has a linked Discord account (strict ownership: eq user_id = ctx.userId)
      const { data: linkRow, error: linkErr } = await ctx.admin
        .from("yuki_discord_links")
        .select("discord_user_id,discord_username,linked_at")
        .eq("user_id", ctx.userId)
        .maybeSingle();
      if (linkErr) return fail("Could not verify your Discord link right now.", "Discord link check failed");
      if (!linkRow || !linkRow.discord_user_id || !linkRow.linked_at) {
        return {
          tool,
          ok: false,
          error: "DISCORD_NOT_LINKED: Your Discord account is not connected yet. Connect it to receive DMs from Yuki.",
          summary: "Discord account not connected",
          refreshScopes: [],
          clientActions: [{ type: "prompt_discord_connect", payload: { reason: "Connect your Discord account to receive Yuki DMs." } }],
          animeCards: [],
        };
      }

      const botToken = getYukiDiscordBotToken();
      if (!botToken) {
        return fail("Yuki Discord bot token is not configured on the server.", "Discord bot not configured");
      }

      // 2. Open DM channel strictly to the user's OWN verified discord_user_id
      const ch = await openUserDmChannel(botToken, String(linkRow.discord_user_id));
      if (!ch.ok || !ch.channelId) {
        return fail(ch.error || "Could not open Discord DM channel.", ch.dmsClosed ? "Discord DMs closed" : "Discord DM open failed");
      }
      const channelId = ch.channelId;

      const sentMessageIds: string[] = [];
      const errors: string[] = [];

      const sendTextPaginated = async (text: string): Promise<boolean> => {
        const chunks = splitDiscordChunks(text);
        if (!chunks.length) return false;
        let allOk = true;
        for (let i = 0; i < chunks.length; i++) {
          const r = await postVerifiedDiscordMessage(botToken, channelId, {
            content: chunks[i],
            allowed_mentions: { parse: [] },
          });
          if (r.ok && r.messageId) sentMessageIds.push(r.messageId);
          else {
            allOk = false;
            errors.push(r.error || "Discord rejected text message.");
            break;
          }
          if (i + 1 < chunks.length) await sleepMs(350);
        }
        return allOk;
      };

      const sendCardWithFallback = async (tpl: DiscordCardInput): Promise<boolean> => {
        let r = await postVerifiedDiscordMessage(botToken, channelId, buildApprovedDiscordCardComponentsV2(tpl));
        if (!r.ok && !r.dmsClosed && r.status && r.status >= 400 && r.status < 500) {
          r = await postVerifiedDiscordMessage(botToken, channelId, buildApprovedDiscordCardEmbedFallback(tpl));
        }
        if (r.ok && r.messageId) {
          sentMessageIds.push(r.messageId);
          return true;
        }
        errors.push(r.error || `Failed sending card for ${tpl.title}`);
        return false;
      };

      const { data: prof } = await ctx.admin.from("profiles").select("username").eq("id", ctx.userId).maybeSingle();
      const senderLabel = String(prof?.username || linkRow.discord_username || "Anime Universe");

      if (op === "custom_message") {
        const text = String(args.message || "").trim();
        if (!text) return fail("Provide a message to send to your Discord DM.", "Empty DM message");
        const allOk = await sendTextPaginated(text);
        if (!allOk || !sentMessageIds.length) return fail(errors[0] || "Discord rejected the message.", "DM delivery failed");
        return ok(
          { verified: true, operation: op, sent_count: sentMessageIds.length, message_ids: sentMessageIds, channel_id: channelId },
          `Sent ${sentMessageIds.length} Discord DM message(s)`,
        );
      }

      if (op === "anime_card" || op === "anime_progress") {
        const anime = await resolveAnime(ctx, args.anime_title, args.anime_id, false);
        if (!anime) return fail("Could not find that anime.", "Anime not found");
        const existingNote = await getExistingCommunityNote(ctx, anime.animeId);
        const personalRating = existingNote?.rating ?? anime.existingRow?.personal_rating ?? null;
        if (op === "anime_progress") {
          const ep = Number(anime.existingRow?.episode_progress || 0);
          const tot = anime.episodes ?? anime.existingRow?.total_episodes ?? null;
          const statusLabel = anime.existingRow?.status || "not in library";
          const txt = [
            `**${anime.displayTitle}** — Progress`,
            `Status: **${statusLabel}**`,
            `Episodes: **${ep}/${tot && tot > 0 ? tot : "?"}**`,
            personalRating ? `Rating: **${personalRating}/5**` : "",
            anime.existingRow?.review_notes ? `Note: ${anime.existingRow.review_notes}` : "",
          ].filter(Boolean).join("\n");
          const sent = await sendTextPaginated(txt);
          if (!sent || !sentMessageIds.length) return fail(errors[0] || "Failed sending progress DM.", "DM delivery failed");
        } else {
          const tpl = buildDiscordCardFromAnime(anime, {
            note: String(args.message || existingNote?.note_text || anime.existingRow?.review_notes || "").trim() || undefined,
            rating: personalRating,
            recommendedBy: senderLabel,
          });
          const sent = await sendCardWithFallback(tpl);
          if (!sent || !sentMessageIds.length) return fail(errors[0] || "Failed sending anime card DM.", "DM delivery failed");
        }
        return ok(
          { verified: true, operation: op, anime_id: anime.animeId, title: anime.displayTitle, sent_count: sentMessageIds.length, message_ids: sentMessageIds, channel_id: channelId },
          `Sent ${anime.displayTitle} to your Discord DM`,
          [], [], anime.coverImage ? [toCard(anime)] : [],
        );
      }

      if (op === "multiple_anime_cards" || op === "recommendations") {
        const rawTitles = Array.isArray(args.anime_titles)
          ? args.anime_titles.map((t) => String(t || "").trim()).filter(Boolean)
          : (args.anime_title ? [String(args.anime_title).trim()] : []);
        const maxCards = Math.min(10, Math.max(1, Number(args.limit) || rawTitles.length || 5));
        const targets = rawTitles.slice(0, maxCards);
        if (!targets.length) return fail("Specify at least one anime title to send as cards.", "No anime titles specified");
        if (args.message) {
          await sendTextPaginated(String(args.message).trim());
        }
        const sentTitles: string[] = [];
        for (let i = 0; i < targets.length; i++) {
          const anime = await resolveAnime(ctx, targets[i], undefined, false);
          if (!anime) { errors.push(`Not found: ${targets[i]}`); continue; }
          const tpl = buildDiscordCardFromAnime(anime, {
            rating: anime.existingRow?.personal_rating ?? null,
            recommendedBy: op === "recommendations" ? "Yuki" : senderLabel,
          });
          const okCard = await sendCardWithFallback(tpl);
          if (okCard) sentTitles.push(anime.displayTitle);
          if (i + 1 < targets.length) await sleepMs(450);
        }
        if (!sentMessageIds.length) return fail(errors[0] || "No cards could be delivered.", "DM delivery failed");
        return ok(
          { verified: errors.length === 0, operation: op, sent_count: sentMessageIds.length, sent_titles: sentTitles, failed: errors.length, errors: errors.slice(0, 5), message_ids: sentMessageIds, channel_id: channelId },
          `Sent ${sentTitles.length}/${targets.length} anime card(s) to your Discord DM${errors.length ? ` (${errors.length} failed)` : ""}`,
        );
      }

      // library_list, stats_report, summary — always use ALL rows + centralized franchise counting rules
      const allRows = ctx.userAnimeRows.length > 0 ? ctx.userAnimeRows : await fetchAllUserAnimeRowsForUser(ctx.userClient, ctx.userId);
      const stats = computeCentralizedStats(allRows);

      if (op === "stats_report" || op === "summary") {
        const period = String(args.summary_period || "").trim().toLowerCase();
        const heading = op === "summary" && period
          ? `**Anime Universe — ${period.charAt(0).toUpperCase() + period.slice(1)} Summary**`
          : "**Anime Universe — Your Anime Statistics**";
        const nowMs = Date.now();
        const windowMs = period === "weekly" ? 7 * 86400_000 : period === "monthly" ? 30 * 86400_000 : period === "yearly" ? 365 * 86400_000 : 0;
        const recentCompleted = windowMs > 0
          ? allRows.filter((r) => r.date_completed && (nowMs - Date.parse(r.date_completed)) <= windowMs)
          : [];
        const recentAdded = windowMs > 0
          ? allRows.filter((r) => r.date_added && (nowMs - Date.parse(r.date_added)) <= windowMs)
          : [];
        const lines = [
          heading,
          `Unique Anime (Franchises): **${stats.unique_franchises}**`,
          `Total Library Entries: **${stats.total_entries}**`,
          `Seasons: **${stats.total_seasons}** • Movies: **${stats.total_movies}** • OVAs/ONAs/Specials: **${stats.total_ovas_onas_specials}**`,
          `Total Episodes Watched: **${stats.total_episodes_watched}**`,
          `Completed Franchises: **${stats.completed_franchises}** (${stats.completed_entries} entries)`,
          `Watching: **${stats.watching_entries}** • Planned: **${stats.planned_entries}** • On Hold: **${stats.on_hold_entries}** • Dropped: **${stats.dropped_entries}**`,
          `Favorites: **${stats.favorite_entries}**${stats.mean_rating !== null ? ` • Mean Rating: **${stats.mean_rating}/5**` : ""}`,
          stats.favorite_genres.length ? `Top Genres: **${stats.favorite_genres.join(", ")}**` : "",
          windowMs > 0 ? `\nIn this ${period} window: **${recentAdded.length}** added, **${recentCompleted.length}** completed.` : "",
        ].filter(Boolean).join("\n");
        const sent = await sendTextPaginated(lines);
        if (!sent || !sentMessageIds.length) return fail(errors[0] || "Failed sending stats DM.", "DM delivery failed");
        return ok(
          { verified: true, operation: op, stats, sent_count: sentMessageIds.length, message_ids: sentMessageIds, channel_id: channelId },
          `Sent your ${op === "summary" && period ? `${period} summary` : "anime statistics"} to Discord DM`,
        );
      }

      // library_list
      const filter = String(args.list_filter || "all").trim().toLowerCase();
      let filtered = [...allRows];
      let header = "Your Anime Library";
      if (filter === "watching" || filter === "completed" || filter === "plan_to_watch" || filter === "on_hold" || filter === "dropped" || filter === "rewatching") {
        filtered = filtered.filter((r) => String(r.status || "").toLowerCase() === filter);
        header = `Your ${filter.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())} List`;
      } else if (filter === "favorites" || filter === "favorite") {
        filtered = filtered.filter((r) => Boolean(r.is_favorite));
        header = "Your Favorite Anime";
      } else if (filter === "highest_rated" || filter === "top") {
        filtered = filtered.filter((r) => Number(r.personal_rating || 0) > 0)
          .sort((a, b) => Number(b.personal_rating || 0) - Number(a.personal_rating || 0));
        header = "Your Highest-Rated Anime";
      } else if (filter === "recently_added") {
        filtered.sort((a, b) => Date.parse(b.date_added || "") - Date.parse(a.date_added || ""));
        header = "Recently Added Anime";
      } else if (filter === "recently_completed") {
        filtered = filtered.filter((r) => r.status === "completed" || Boolean(r.date_completed))
          .sort((a, b) => Date.parse(b.date_completed || b.updated_at || "") - Date.parse(a.date_completed || a.updated_at || ""));
        header = "Recently Completed Anime";
      }
      const listLimit = Math.min(200, Math.max(1, Number(args.limit) || (filter === "highest_rated" ? 10 : 50)));
      const slice = filtered.slice(0, listLimit);
      const listLines = [
        `**${header}** (${slice.length}${filtered.length > slice.length ? ` of ${filtered.length}` : ""} entries • ${stats.unique_franchises} unique franchises total)`,
        "",
        ...slice.map((r, idx) => {
          const title = r.anime?.title_english || r.anime?.title_romaji || `Anime #${r.anime_id}`;
          const ep = r.episode_progress || 0;
          const tot = r.total_episodes || r.anime?.episodes || null;
          const ratingTxt = r.personal_rating ? ` ★${r.personal_rating}/5` : "";
          return `${idx + 1}. **${title}** — ${ep}/${tot && tot > 0 ? tot : "?"} eps${ratingTxt}`;
        }),
      ];
      if (!slice.length) listLines.push("_No matching entries found in your library._");
      const sent = await sendTextPaginated(listLines.join("\n"));
      if (!sent || !sentMessageIds.length) return fail(errors[0] || "Failed sending list DM.", "DM delivery failed");
      return ok(
        { verified: true, operation: op, list_filter: filter, item_count: slice.length, total_matching: filtered.length, sent_count: sentMessageIds.length, message_ids: sentMessageIds, channel_id: channelId },
        `Sent ${header} (${slice.length} items across ${sentMessageIds.length} message(s)) to your Discord DM`,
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

    const admin = createClient(supabaseUrl, serviceKey);
    const safeQ = async <T>(p: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => {
      try { const r = await p; return !r.error && Array.isArray(r.data) ? r.data : []; } catch { return []; }
    };

    // Fast authenticated bulk verification endpoint (checks user_anime strictly for user.id)
    if (body?.mode === "bulk_verify") {
      const rawIds = Array.isArray(body?.anime_ids) ? body.anime_ids.slice(0, 500) : [];
      const ctxVerify: ActionCtx = { userClient, admin, userId: user.id, supabaseUrl, anonKey, authHeader, userAnimeRows: [], reviewRows: [] };
      const check = await verifyUserAnimeIds(ctxVerify, rawIds);
      if (!check.ok) return jsonRes({ ok: false, verified: false, error: check.error || "Verification query failed" }, 500);
      const existingIds = Array.from(check.existingIds);
      return jsonRes({ ok: true, verified: true, user_id: user.id, existing_ids: existingIds, count: existingIds.length });
    }

    // Fast authenticated bulk batch add endpoint (max 50 items per batch; caller sends 20-25)
    if (body?.mode === "bulk_add_batch") {
      const bulkRate = await admin.rpc("check_yuki_rate_limit", { p_user_id: user.id, p_minute_limit: 120, p_daily_limit: 2000 }).then((r) => r.data, () => null);
      if (bulkRate && bulkRate.allowed === false) {
        return jsonRes({ ok: false, code: "RATE_LIMITED", error: "Bulk import rate limit hit. Retrying shortly." }, 429, { "Retry-After": String(bulkRate.retry_after_seconds || 10) });
      }
      const rawItems = Array.isArray(body?.items) ? body.items : [];
      if (!rawItems.length) return jsonRes({ ok: false, code: "EMPTY_BATCH", error: "Batch items array is empty." }, 400);
      if (rawItems.length > BULK_MAX_BATCH_SIZE) return jsonRes({ ok: false, code: "BATCH_TOO_LARGE", error: `Max ${BULK_MAX_BATCH_SIZE} items per batch.` }, 400);
      const preKnown = Array.isArray(body?.known_existing_ids) ? body.known_existing_ids.slice(0, 2000) : [];
      const ctxBulk: ActionCtx = { userClient, admin, userId: user.id, supabaseUrl, anonKey, authHeader, userAnimeRows: [], reviewRows: [], userTimezone: sanitizeTz(body?.timezone) };
      const batchRes = await processBulkAddBatch(ctxBulk, rawItems as BulkItemInput[], body?.default_status || "plan_to_watch", preKnown);
      return jsonRes(batchRes, batchRes.ok ? 200 : 500);
    }

    // Fast authenticated bulk edit/update/remove endpoint
    if (body?.mode === "bulk_edit_batch") {
      const ids = Array.isArray(body?.anime_ids) ? body.anime_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 100) : [];
      const op = String(body?.operation || "").trim().toLowerCase();
      if (!ids.length) return jsonRes({ ok: false, error: "No anime IDs supplied." }, 400);
      const nowIso = new Date().toISOString();
      if (op === "remove") {
        const { error: delErr } = await userClient.from("user_anime").delete().eq("user_id", user.id).in("anime_id", ids);
        if (delErr) return jsonRes({ ok: false, verified: false, removed: 0, failed: ids.length, error: delErr.message }, 500);
        const { data: still } = await userClient.from("user_anime").select("anime_id").eq("user_id", user.id).in("anime_id", ids);
        const rem = Array.isArray(still) ? still.length : 0;
        return jsonRes({ ok: true, verified: true, removed: Math.max(0, ids.length - rem), failed: rem });
      }
      const patch: Record<string, unknown> = { updated_at: nowIso };
      if (op === "update_status" && normStatus(body?.to_status)) patch.status = normStatus(body?.to_status);
      else if (op === "set_favorite") patch.is_favorite = Boolean(body?.is_favorite);
      else if (op === "set_rating") patch.personal_rating = normRating(body?.rating);
      else if (op === "clear_rating") patch.personal_rating = null;
      else return jsonRes({ ok: false, error: "Unsupported bulk_edit_batch operation." }, 400);
      const { error: updErr } = await userClient.from("user_anime").update(patch).eq("user_id", user.id).in("anime_id", ids);
      if (updErr) return jsonRes({ ok: false, verified: false, updated: 0, failed: ids.length, error: updErr.message }, 500);
      return jsonRes({ ok: true, verified: true, updated: ids.length, failed: 0 });
    }

    const userMessage = String(body?.message || "").trim().slice(0, 24000);
    if (!userMessage) return jsonRes({ ok: false, code: "EMPTY_MESSAGE", error: "Empty message" }, 400);

    const userTimezone = sanitizeTz(body?.timezone);
    const [memRes, rateRes, catalog, userAnimeRows, homeRows, reviewRows] = await Promise.all([
      admin.from("yuki_user_memory").select("*").eq("user_id", user.id).maybeSingle(),
      admin.rpc("check_yuki_rate_limit", { p_user_id: user.id, p_minute_limit: 12, p_daily_limit: 250 }).then((r) => r.data, () => null),
      loadCatalog(admin),
      fetchAllUserAnimeRowsForUser(userClient, user.id),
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

    const nowLocalStr = fmtLocalTs(new Date().toISOString(), userTimezone);
    const libSummary = userAnimeRows.slice(0, 60).map((r) => {
      const title = r.anime?.title_english || r.anime?.title_romaji || `Anime #${r.anime_id}`;
      const added = fmtLocalTs(r.date_added, userTimezone);
      const completed = fmtLocalTs(r.date_completed, userTimezone);
      const parts = [
        r.status || "saved",
        `ep ${r.episode_progress || 0}/${r.total_episodes || r.anime?.episodes || "?"}`,
        ...(r.personal_rating ? [`${r.personal_rating}/5`] : []),
        ...(added ? [`added ${added}`] : []),
        ...(completed ? [`completed ${completed}`] : []),
      ];
      return `${title} [${parts.join(", ")}]`;
    }).join(" | ");
    const homeSummary = homeRows.map((h) => h.anime?.title_english || h.anime?.title_romaji || "").filter(Boolean).join(", ");
    const reviewSummary = reviewRows.slice(0, 8).map((r) => `${r.anime?.title_english || r.anime?.title_romaji || `Anime #${r.anime_id}`}: ${r.rating ? `${r.rating}/5 ` : ""}"${String(r.note_text || "").slice(0, 60)}"`).join(" | ");
    const memSummary = memRow?.profile_json ? JSON.stringify(memRow.profile_json).slice(0, 900) : "";
    const catalogList = catalog.map((e) => `${e.id}(${e.category})`).join(", ");
    const recentExprs: string[] = Array.isArray(body?.recent_expressions) ? body.recent_expressions.slice(-5) : [];

    const centralStats = computeCentralizedStats(userAnimeRows);
    const statsSummary = `Unique anime (franchises): ${centralStats.unique_franchises} | Total entries: ${centralStats.total_entries} | Seasons: ${centralStats.total_seasons} | Movies: ${centralStats.total_movies} | OVAs/ONAs/Specials: ${centralStats.total_ovas_onas_specials} | Total episodes watched: ${centralStats.total_episodes_watched} | Completed franchises: ${centralStats.completed_franchises} (${centralStats.completed_entries} entries) | Watching: ${centralStats.watching_entries} | Planned: ${centralStats.planned_entries} | On hold: ${centralStats.on_hold_entries} | Dropped: ${centralStats.dropped_entries} | Favorites: ${centralStats.favorite_entries}${centralStats.mean_rating !== null ? ` | Mean rating: ${centralStats.mean_rating}/5` : ""}${centralStats.favorite_genres.length ? ` | Top genres: ${centralStats.favorite_genres.join(", ")}` : ""}`;

    const systemInstruction = [
      "You are Yuki, the tsundere-inspired, witty, sharp, genuinely warm companion inside Anime Universe.",
      "NEVER mention 'Gemini', 'AI', 'chatbot', 'language model', or 'bot'. Stay naturally in character as Yuki.",
      "Drop teasing immediately if the user is sad or serious. Keep replies concise, direct, and natural.",
      langGuide(lang),
      "LIBRARY STATS & TIMESTAMPS: [USER_STATS] contains the exact centralized franchise-aware counts (unique franchises count multiple seasons/related movies as 1; standalone movies/OVAs count separately). Always use [USER_STATS] when answering count questions. [USER_LIBRARY] is ordered newest-added first and includes exact local date and time each anime was added (plus completion date if finished) in the user's timezone.",
      "UNIVERSAL ACTION ENGINE: ALWAYS call the matching tool(s) to perform actions directly on behalf of the user—NEVER tell the user to do it manually. Supports: adding/updating/removing/favoriting/listing library anime, BULK adding large lists of anime (use bulk_add_anime_library for 2+ anime!), BULK editing/updating/moving/favoriting/rating/clearing ratings/removing multiple library anime (use bulk_edit_anime_library!), updating watched episodes/movies/OVAs, rating ANY anime (0.1-5.0 or X/10) & posting/editing/deleting Community reviews/notes, adding/removing Home, managing custom lists, searching/opening anime, triggering Discord server recommendations via recommend_anime_to_discord, sending PERSONAL Discord Direct Messages to the user's linked Discord account via send_discord_dm (custom text, anime cards, lists, stats, summaries, progress, recommendations), updating profile, changing themes/settings, controlling Reels, My Shuffle, Daily Pick, and navigation.",
      "DISCORD DM GUARD: ONLY call send_discord_dm when the user EXPLICITLY asks to send/DM/message something to Discord (e.g. 'send my completed list to Discord', 'DM me my stats'). For ordinary questions like 'How many anime have I completed?', answer directly in chat and NEVER send a Discord DM.",
      "MANDATORY VERIFICATION RULE: NEVER claim an anime was added/updated/removed or a Discord DM was sent unless the tool result explicitly returns ok:true AND verified:true. If send_discord_dm returns DISCORD_NOT_LINKED, explain naturally that Discord needs to be connected first (the inline Connect popup will appear). Distinguish truthfully between added, already_existed, updated, removed, not_found, failed, and pending_verification.",
      "STRICTLY EXCLUDED: NEVER manage app Friends, in-app 1-on-1 DMs / Feed Chat messages, or Notifications—refuse those in character. (Discord recommendations via recommend_anime_to_discord and personal Discord DMs via send_discord_dm ARE allowed!)",
      `CUSTOM EMOJIS (use in ~80% of replies; NEVER invent IDs): ${catalogList || "none"}`,
      'Use emoji_mode "inline" (embed 1 [[emoji:<exact_id>]] inside message), "sticker" (big reactions), or "none" (~20% of turns). Avoid Unicode emojis when bucket emojis exist.',
      "When replying with text (not calling a tool), return ONLY valid JSON: { message, expression, emotion, include_emoji, emoji_mode, spoiler_warning, suggested_anime_queries, memory_updates }.",
    ].join("\n");

    const finDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const finDayIdx = typeof settings.finished_reminder_day === "number" && settings.finished_reminder_day >= 0 && settings.finished_reminder_day <= 6 ? settings.finished_reminder_day : 0;
    const finHr = typeof settings.finished_reminder_hour === "number" && settings.finished_reminder_hour >= 0 && settings.finished_reminder_hour <= 23 ? settings.finished_reminder_hour : 0;
    const finMin = typeof settings.finished_reminder_minute === "number" && settings.finished_reminder_minute >= 0 && settings.finished_reminder_minute <= 59 ? settings.finished_reminder_minute : 1;
    const finHr12 = finHr % 12 === 0 ? 12 : finHr % 12;
    const finAmPm = finHr < 12 ? "AM" : "PM";
    const finScheduleStr = settings.finished_reminder_enabled === false
      ? "Paused"
      : `${finDays[finDayIdx]} at ${finHr12}:${String(finMin).padStart(2, "0")} ${finAmPm}`;

    const userContext = [
      `[CURRENT_TIME]\n${nowLocalStr} (${userTimezone})\n[/CURRENT_TIME]`,
      `[REMINDER_SCHEDULES]\nAiring Home anime: daily check at 12:01 AM (1 day after release, max once/week per anime)\nFinished Home anime: ${finScheduleStr} (editable via update_appearance_and_settings)\n[/REMINDER_SCHEDULES]`,
      `[USER_STATS]\n${statsSummary}\n[/USER_STATS]`,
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
      const ctx: ActionCtx = { userClient, admin, userId: user.id, supabaseUrl, anonKey, authHeader, userAnimeRows, reviewRows, userTimezone };

      // Coalesce 2+ single manage_anime_library(op='add') calls into one verified bulk_add_anime_library batch
      const addCalls = ai.calls.filter((c) => c.name === "manage_anime_library" && String(c.args?.operation || "").toLowerCase() === "add");
      const effectiveCalls: ActionCall[] = [];
      if (addCalls.length >= 2) {
        const defaultSt = normStatus(addCalls[0].args?.status) || "plan_to_watch";
        const mergedTitles = addCalls.map((c) => String(c.args?.anime_title || "").trim()).filter(Boolean);
        const mergedIds = addCalls.map((c) => Number(c.args?.anime_id)).filter((n) => Number.isInteger(n) && n > 0);
        effectiveCalls.push({ name: "bulk_add_anime_library", args: { titles: mergedTitles, anime_ids: mergedIds, status: defaultSt } });
        for (const c of ai.calls) {
          if (!(c.name === "manage_anime_library" && String(c.args?.operation || "").toLowerCase() === "add")) {
            effectiveCalls.push(c);
          }
        }
      } else {
        effectiveCalls.push(...ai.calls);
      }

      let verifiedBulkData: Record<string, unknown> | null = null;
      for (const call of effectiveCalls) {
        const res = await executeAction(call, ctx);
        executedActions.push({ tool: res.tool, ok: res.ok, summary: res.summary, ...(res.error ? { error: res.error } : {}) });
        if (res.tool === "bulk_add_anime_library" && res.data) verifiedBulkData = res.data;
        res.refreshScopes.forEach((s) => refreshScopes.add(s));
        clientActions.push(...res.clientActions);
        actionCards.push(...res.animeCards);
        if (res.settingsPatch) Object.assign(settings, res.settingsPatch);
        resultsForModel.push({ tool: call.name, ok: res.ok, summary: res.summary, ...(res.data ? { data: res.data } : {}), ...(res.error ? { error: res.error } : {}) });
      }

      // Deterministic truth-first reply for bulk operations so Gemini can NEVER hallucinate "all added!"
      if (verifiedBulkData) {
        const c = (verifiedBulkData.counts || {}) as Record<string, number>;
        const total = Number(verifiedBulkData.total_requested || 0);
        const added = Number(c.added || 0);
        const existing = Number(c.already_existed || 0);
        const notFound = Number(c.not_found || 0);
        const failed = Number(c.failed || 0);
        const pending = Number(c.pending_verification || 0);
        const remaining = Number(verifiedBulkData.remaining_count || 0);
        const nfList = Array.isArray(verifiedBulkData.not_found_titles) ? verifiedBulkData.not_found_titles.map(String) : [];
        const lines: string[] = [];
        if (remaining > 0) {
          lines.push(`H-Hold on! I finished ${Number(verifiedBulkData.processed || 0)}/${total} anime in the database so far—keep this open while I process the remaining ${remaining}!`);
        } else if (notFound === 0 && failed === 0 && pending === 0) {
          lines.push(`Done! Checked the database and confirmed ${added + existing}/${total} anime are in your library. It's not like I double-checked every row for you or anything!`);
        } else {
          lines.push(`Done! Verified ${added}/${total} newly added in the database—not all of them went through, so here's the exact breakdown:`);
        }
        lines.push(`- Successfully added: ${added}`);
        lines.push(`- Already in your library: ${existing}`);
        lines.push(`- Not found: ${notFound}`);
        lines.push(`- Failed to save: ${failed}`);
        if (pending > 0) lines.push(`- Pending verification: ${pending}`);
        if (nfList.length) lines.push(`Not found: ${nfList.slice(0, 10).join(", ")}${notFound > 10 ? ` (+${notFound - 10} more)` : ""}`);
        ai = {
          ok: true,
          kind: "reply",
          model: ai.model,
          data: {
            message: lines.join("\n"),
            emotion: failed > 0 || pending > 0 ? "annoyed" : notFound > 0 ? "thinking" : "smug",
            expression: failed > 0 || pending > 0 ? "annoyed" : notFound > 0 ? "thinking" : "smug",
            include_emoji: true,
            emoji_mode: "inline",
          },
        };
      } else {
        const synthContents: Turn[] = [
          ...prior.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
          { role: "user", parts: [{ text: `${userContext}\n\n[EXECUTED_ACTION_RESULTS]\n${JSON.stringify(resultsForModel)}\n[/EXECUTED_ACTION_RESULTS]\nReply naturally as Yuki in ${lang}. MANDATORY: Confirm ONLY actions with ok:true (and verified:true when present). Explicitly report already_existed, not_found, or ok:false errors truthfully—NEVER claim success if something failed.` }] },
        ];
        const synth = await callGeminiWithFallback(geminiKey, systemInstruction, synthContents, 0.78, Math.max(deadlineMs, Date.now() + 9_500), false);
        if (synth.ok && synth.kind === "reply") ai = synth;
        else {
          const okL = executedActions.filter((a) => a.ok).map((a) => a.summary), failL = executedActions.filter((a) => !a.ok).map((a) => a.error || a.summary);
          const msg = okL.length && !failL.length ? `Done—${okL.join("; ")}.` : okL.length ? `Done: ${okL.join("; ")}. Snag: ${failL.join("; ")}.` : `Couldn't do that: ${failL.join("; ")}.`;
          ai = { ok: true, kind: "reply", model: ai.model, data: { message: msg, emotion: failL.length ? "annoyed" : "smug", expression: failL.length ? "annoyed" : "smug", include_emoji: true, emoji_mode: "inline" } };
        }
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
