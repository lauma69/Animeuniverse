import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

// ============================================================================
// YUKI — Anime Universe AI Companion & Character Engine (Edge Function)
// Provider-independent architecture (Primary: Google Gemini API via server secret)
// Features:
//   - True multi-turn alternating `contents` context (up to 20 turns)
//   - Generation-level + post-generation anti-repetition guard with diversity retry
//   - Strong, authentic tsundere anime companion personality (general + anime topics)
//   - Context-gated library snapshot (no random watching-status interruptions)
//   - Real `yuki_bot_emojis` dynamic emotion mapping, cooldown rotation & signed/public URL support
//   - Verified AniList metadata + confirmation-gated library actions
// Security:
//   - Verifies Supabase JWT via auth.getUser() (never trusts client user_id)
//   - Keeps GEMINI_API_KEY exclusively in server-side Deno.env
//   - Per-user & global sliding-window rate limiting
// ============================================================================

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const VALID_EMOTIONS = new Set([
  "neutral", "happy", "excited", "laughing", "embarrassed", "tsundere",
  "annoyed", "angry", "frustrated", "sad", "worried", "surprised",
  "confused", "curious", "thinking", "sleepy", "celebrating",
  "sarcastic", "smug", "mischievous", "disbelief",
]);

const EMOTION_SYNONYMS: Record<string, string> = {
  happiness: "happy",
  joy: "happy",
  glad: "happy",
  cheerful: "happy",
  excitement: "excited",
  hyped: "excited",
  hype: "excited",
  thrilled: "excited",
  anger: "angry",
  mad: "angry",
  furious: "angry",
  annoyance: "annoyed",
  irritated: "annoyed",
  frustration: "frustrated",
  exasperated: "frustrated",
  confusion: "confused",
  puzzled: "confused",
  curiosity: "curious",
  intrigued: "curious",
  embarrassment: "embarrassed",
  blushing: "embarrassed",
  flustered: "embarrassed",
  shy: "embarrassed",
  sarcasm: "sarcastic",
  snarky: "sarcastic",
  sassy: "sarcastic",
  smugness: "smug",
  cocky: "smug",
  proud: "celebrating",
  surprise: "surprised",
  shocked: "surprised",
  shock: "surprised",
  sadness: "sad",
  disappointed: "sad",
  mischievousness: "mischievous",
  playful: "laughing",
  teasing: "mischievous",
  skeptical: "disbelief",
  doubt: "disbelief",
  deadpan: "disbelief",
  caring: "worried",
  concerned: "worried",
  tired: "sleepy",
  defensive: "tsundere",
};

const RELATED_EMOTIONS: Record<string, string[]> = {
  excited: ["happy", "celebrating", "surprised", "laughing"],
  happy: ["excited", "laughing", "celebrating"],
  laughing: ["mischievous", "happy", "sarcastic", "smug"],
  smug: ["sarcastic", "mischievous", "celebrating", "tsundere"],
  mischievous: ["smug", "sarcastic", "laughing", "tsundere"],
  sarcastic: ["smug", "mischievous", "annoyed", "disbelief", "tsundere"],
  disbelief: ["annoyed", "confused", "sarcastic", "surprised"],
  tsundere: ["annoyed", "smug", "sarcastic", "embarrassed"],
  frustrated: ["angry", "annoyed", "disbelief", "tsundere"],
  angry: ["frustrated", "annoyed", "tsundere"],
  annoyed: ["disbelief", "frustrated", "sarcastic", "tsundere"],
  embarrassed: ["tsundere", "surprised", "happy"],
  curious: ["thinking", "confused", "excited", "surprised"],
  confused: ["curious", "thinking", "disbelief", "surprised"],
  thinking: ["curious", "confused", "neutral"],
  surprised: ["disbelief", "excited", "confused"],
  worried: ["sad", "neutral"],
  sad: ["worried", "sleepy", "neutral"],
  celebrating: ["excited", "happy", "smug"],
  sleepy: ["neutral", "annoyed"],
  neutral: ["thinking", "tsundere", "curious"],
};

const VALID_ACTION_TYPES = new Set([
  "add_to_library",
  "update_status",
  "update_rating",
  "remove_from_library",
  "open_anime",
]);

const ALLOWED_GEMINI_MODELS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
]);

const PER_USER_10M_LIMIT = 30;
const PER_USER_DAILY_LIMIT = 150;
const GLOBAL_1M_LIMIT = 200;
const MAX_MESSAGE_CHARS = 1200;
const MAX_RECENT_TURNS = 20;

interface YukiExpressionRecord {
  id: string;
  bucket_name: string;
  storage_path: string;
  file_name: string;
  category: string;
  mime_type: string;
}

interface VerifiedAnimeCard {
  animeId: number;
  title: string;
  coverImage: string;
  summary: string;
  genres: string[];
  ratingStars: number | null;
  episodes: number | null;
  year: number | null;
  format: string | null;
}

interface ProposedAction {
  type: string;
  anime_id: number | null;
  anime_title: string;
  status?: string | null;
  rating?: number | null;
  reason: string;
}

interface AIModelOutput {
  message: string;
  expression: string;
  emotion: string;
  include_emoji: boolean;
  spoiler_warning: boolean;
  irritation_delta: number;
  suggested_anime_queries: string[];
  proposed_action: ProposedAction | null;
  memory_patch: Record<string, unknown> | null;
}

interface ConversationTurn {
  role: "user" | "model";
  text: string;
}

interface YukiAIProvider {
  name: string;
  generateStructuredReply(params: {
    systemInstruction: string;
    contents: ConversationTurn[];
    temperature: number;
    maxOutputTokens: number;
  }): Promise<{ ok: true; data: AIModelOutput } | { ok: false; code: string; status: number; error: string }>;
}

function normalizeEmotion(raw: unknown): string {
  const cleaned = String(raw || "neutral").trim().toLowerCase().replace(/[^a-z_]/g, "");
  if (VALID_EMOTIONS.has(cleaned)) return cleaned;
  return EMOTION_SYNONYMS[cleaned] || "neutral";
}

// ----------------------------------------------------------------------------
// PROVIDER IMPLEMENTATION: Google Gemini API (Server-side GEMINI_API_KEY only)
// ----------------------------------------------------------------------------
class GeminiAIProvider implements YukiAIProvider {
  name = "gemini";
  private apiKey: string;
  private model: string;

  constructor(apiKey: string, model: string) {
    this.apiKey = apiKey;
    this.model = ALLOWED_GEMINI_MODELS.has(model) ? model : "gemini-2.5-flash";
  }

  async generateStructuredReply(params: {
    systemInstruction: string;
    contents: ConversationTurn[];
    temperature: number;
    maxOutputTokens: number;
  }): Promise<{ ok: true; data: AIModelOutput } | { ok: false; code: string; status: number; error: string }> {
    if (!this.apiKey) {
      return {
        ok: false,
        code: "GEMINI_KEY_REQUIRED",
        status: 503,
        error: "GEMINI_API_KEY is not configured in Supabase Edge Function secrets yet.",
      };
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body = {
      systemInstruction: {
        parts: [{ text: params.systemInstruction }],
      },
      contents: params.contents.map((c) => ({
        role: c.role,
        parts: [{ text: c.text }],
      })),
      generationConfig: {
        temperature: params.temperature,
        topP: 0.92,
        maxOutputTokens: params.maxOutputTokens,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            message: { type: "STRING" },
            expression: { type: "STRING" },
            emotion: { type: "STRING" },
            include_emoji: { type: "BOOLEAN" },
            spoiler_warning: { type: "BOOLEAN" },
            irritation_delta: { type: "INTEGER" },
            suggested_anime_queries: {
              type: "ARRAY",
              items: { type: "STRING" },
            },
            proposed_action: {
              type: "OBJECT",
              nullable: true,
              properties: {
                type: { type: "STRING" },
                anime_id: { type: "INTEGER", nullable: true },
                anime_title: { type: "STRING" },
                status: { type: "STRING", nullable: true },
                rating: { type: "NUMBER", nullable: true },
                reason: { type: "STRING" },
              },
            },
            memory_patch: {
              type: "OBJECT",
              nullable: true,
              properties: {
                add_favorite_anime: { type: "ARRAY", items: { type: "STRING" } },
                add_favorite_genres: { type: "ARRAY", items: { type: "STRING" } },
                add_disliked_genres: { type: "ARRAY", items: { type: "STRING" } },
                add_favorite_characters: { type: "ARRAY", items: { type: "STRING" } },
                add_recommendations: { type: "ARRAY", items: { type: "STRING" } },
                ongoing_topic: { type: "STRING", nullable: true },
                conversation_preferences: { type: "STRING", nullable: true },
                mood_note: { type: "STRING", nullable: true },
              },
            },
          },
          required: ["message", "expression", "emotion", "include_emoji"],
        },
      },
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 22000);
      const upstream = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (upstream.status === 429) {
        return {
          ok: false,
          code: "QUOTA_EXCEEDED",
          status: 429,
          error: "Yuki needs a quick breather — Gemini rate or quota limit reached. Try again in a moment.",
        };
      }

      const raw = await upstream.json().catch(() => null);
      if (!upstream.ok || !raw) {
        const msg = raw?.error?.message || `Upstream Gemini HTTP ${upstream.status}`;
        return {
          ok: false,
          code: "UPSTREAM_ERROR",
          status: upstream.status >= 500 ? 502 : 400,
          error: msg,
        };
      }

      const text = (raw?.candidates?.[0]?.content?.parts || [])
        .map((p: { text?: string }) => p?.text || "")
        .join("")
        .trim();

      const parsed = parseModelJsonSafely(text);
      if (!parsed) {
        return {
          ok: false,
          code: "INVALID_MODEL_OUTPUT",
          status: 502,
          error: "Received malformed structured output from AI model.",
        };
      }

      return { ok: true, data: parsed };
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      return {
        ok: false,
        code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
        status: isAbort ? 504 : 502,
        error: isAbort ? "Yuki took too long to reply. Try sending that again." : "Network error reaching Gemini API.",
      };
    }
  }
}

function parseModelJsonSafely(rawText: string): AIModelOutput | null {
  if (!rawText) return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  try {
    const obj = JSON.parse(cleaned);
    const message = String(obj?.message || "").trim();
    if (!message) return null;
    const emotion = normalizeEmotion(obj?.emotion);
    const expression = String(obj?.expression || "").trim().toLowerCase();
    const include_emoji = typeof obj?.include_emoji === "boolean" ? obj.include_emoji : emotion !== "neutral";
    const spoiler_warning = Boolean(obj?.spoiler_warning);
    const irritation_delta = Math.max(-2, Math.min(2, Number(obj?.irritation_delta || 0) || 0));
    const suggested_anime_queries = Array.isArray(obj?.suggested_anime_queries)
      ? obj.suggested_anime_queries.map((q: unknown) => String(q || "").trim()).filter(Boolean).slice(0, 4)
      : [];

    let proposed_action: ProposedAction | null = null;
    if (obj?.proposed_action && typeof obj.proposed_action === "object") {
      const actType = String(obj.proposed_action.type || "").trim().toLowerCase();
      const animeTitle = String(obj.proposed_action.anime_title || "").trim().slice(0, 140);
      if (VALID_ACTION_TYPES.has(actType) && animeTitle) {
        const ratingNum = obj.proposed_action.rating != null ? Number(obj.proposed_action.rating) : null;
        proposed_action = {
          type: actType,
          anime_id: Number(obj.proposed_action.anime_id) > 0 ? Number(obj.proposed_action.anime_id) : null,
          anime_title: animeTitle,
          status: obj.proposed_action.status ? String(obj.proposed_action.status).trim().toLowerCase().slice(0, 32) : null,
          rating: ratingNum && Number.isFinite(ratingNum) ? Math.min(5, Math.max(0.5, Math.round(ratingNum * 2) / 2)) : null,
          reason: String(obj.proposed_action.reason || "Confirm this update to your Anime Universe library.").trim().slice(0, 200),
        };
      }
    }

    const memory_patch = obj?.memory_patch && typeof obj.memory_patch === "object" ? obj.memory_patch : null;

    return {
      message: message.slice(0, 2200),
      expression,
      emotion,
      include_emoji,
      spoiler_warning,
      irritation_delta,
      suggested_anime_queries,
      proposed_action,
      memory_patch,
    };
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------
// ANTI-REPETITION & MULTI-TURN CONTEXT NORMALIZATION
// ----------------------------------------------------------------------------
function tokenizeForSimilarity(text: string): Set<string> {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );
}

function normalizedPrefix(text: string, wordCount = 5): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .slice(0, wordCount)
    .join(" ");
}

function computeJaccardSimilarity(a: string, b: string): number {
  const sa = tokenizeForSimilarity(a);
  const sb = tokenizeForSimilarity(b);
  if (!sa.size || !sb.size) return 0;
  let intersection = 0;
  for (const t of sa) {
    if (sb.has(t)) intersection++;
  }
  const union = sa.size + sb.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function isGenericChatbotFiller(candidate: string): boolean {
  const norm = candidate.trim().toLowerCase();
  if (!norm) return true;
  return /\b(what should we do next|ab kya scene hai|next kya scene hai|tell me more|what are you thinking|okay,? got it|anything else\??|so,? what next|ab ispe tum kya karne ka soch rahe ho|how can i help you today|that'?s a great question)\b/i.test(norm);
}

function isRepetitiveReply(candidate: string, recentModelReplies: string[]): boolean {
  const normCand = candidate.trim().toLowerCase();
  if (!normCand) return true;
  if (isGenericChatbotFiller(normCand)) return true;
  const candPrefix = normalizedPrefix(normCand, 5);
  for (const prev of recentModelReplies.slice(-5)) {
    const normPrev = prev.trim().toLowerCase();
    if (!normPrev) continue;
    if (normCand === normPrev) return true;
    if (candPrefix.split(" ").length >= 4 && candPrefix === normalizedPrefix(normPrev, 5)) return true;
    if (computeJaccardSimilarity(normCand, normPrev) >= 0.58) return true;
  }
  return false;
}

function sanitizeHistoryTurns(raw: unknown, maxTurns: number): ConversationTurn[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: ConversationTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const roleRaw = String((item as Record<string, unknown>).role || "").toLowerCase();
    const role: "user" | "model" = roleRaw === "model" || roleRaw === "assistant" ? "model" : "user";
    const text = String((item as Record<string, unknown>).text || "").trim().slice(0, 600);
    if (!text) continue;
    cleaned.push({ role, text });
  }
  return cleaned.slice(-maxTurns);
}

function mergeAndNormalizeTurns(
  serverTurns: ConversationTurn[],
  clientTurns: ConversationTurn[],
  currentUserMessage: string
): ConversationTurn[] {
  // Prefer clientTurns when it is longer/richer (e.g. includes prior offline/proxy turns), otherwise serverTurns
  const base = clientTurns.length > serverTurns.length ? [...clientTurns] : [...serverTurns];

  // Drop trailing duplicate of the current user message if client already appended it optimistically
  if (
    base.length > 0 &&
    base[base.length - 1].role === "user" &&
    base[base.length - 1].text.trim().toLowerCase() === currentUserMessage.trim().toLowerCase()
  ) {
    base.pop();
  }

  // Coalesce consecutive same-role messages so Gemini always receives valid alternating turns
  const alternating: ConversationTurn[] = [];
  for (const turn of base) {
    if (alternating.length > 0 && alternating[alternating.length - 1].role === turn.role) {
      const prev = alternating[alternating.length - 1];
      if (prev.text.toLowerCase() !== turn.text.toLowerCase()) {
        prev.text = `${prev.text}\n${turn.text}`.slice(-700);
      }
    } else {
      alternating.push({ role: turn.role, text: turn.text });
    }
  }

  // Gemini contents should ideally start with a user turn
  while (alternating.length > 0 && alternating[0].role === "model") {
    alternating.shift();
  }

  return alternating.slice(-(MAX_RECENT_TURNS - 1));
}

function shouldIncludeLibraryContext(userMessage: string, recentTurns: ConversationTurn[]): boolean {
  const combined = [
    userMessage,
    ...recentTurns.slice(-2).map((t) => t.text),
  ]
    .join(" ")
    .toLowerCase();

  return /\b(watchlist|my list|my library|what am i watching|what should i watch|recommend|suggestion|suggest me|anime|manga|donghua|episode|season|completed|plan to watch|on hold|dropped|unfinished|track|rating|rate|add to|remove from|meri list|kya dekhu|dekhna hai|batao anime|mi lista)\b/i.test(
    combined
  );
}

function stripRedundantUnicodeEmojis(text: string): string {
  // Remove pictographic Unicode emojis when Yuki's real character expression sticker is displayed,
  // while preserving Japanese/Hindi/Spanish scripts and kaomoji like (¬‿¬).
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

// ----------------------------------------------------------------------------
// HELPERS: Rate Limit, Storage Expressions, AniList Metadata, Memory Merge
// ----------------------------------------------------------------------------
async function checkRateLimit(
  // deno-lint-ignore no-explicit-any
  adminClient: any,
  bucketKey: string,
  windowMs: number,
  maxCount: number
): Promise<boolean> {
  const now = Date.now();
  const { data } = await adminClient
    .from("yuki_rate_limits")
    .select("window_start, request_count")
    .eq("bucket_key", bucketKey)
    .maybeSingle();

  if (!data) {
    await adminClient.from("yuki_rate_limits").upsert({
      bucket_key: bucketKey,
      window_start: new Date(now).toISOString(),
      request_count: 1,
      updated_at: new Date(now).toISOString(),
    });
    return true;
  }

  const startMs = new Date(data.window_start).getTime();
  if (Number.isNaN(startMs) || now - startMs >= windowMs) {
    await adminClient.from("yuki_rate_limits").upsert({
      bucket_key: bucketKey,
      window_start: new Date(now).toISOString(),
      request_count: 1,
      updated_at: new Date(now).toISOString(),
    });
    return true;
  }

  if (Number(data.request_count || 0) >= maxCount) {
    return false;
  }

  await adminClient
    .from("yuki_rate_limits")
    .update({
      request_count: Number(data.request_count || 0) + 1,
      updated_at: new Date(now).toISOString(),
    })
    .eq("bucket_key", bucketKey);
  return true;
}

function buildPublicStorageUrl(supabaseUrl: string, bucket: string, storagePath: string): string {
  const base = supabaseUrl.replace(/\/+$/, "");
  const clean = storagePath
    .replace(/^\/+/, "")
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  return `${base}/storage/v1/object/public/${encodeURIComponent(bucket)}/${clean}`;
}

function inferCategoryFromPath(path: string): string {
  const n = path.toLowerCase();
  if (/(blush|embarrass|shy|fluster|bashful|uwu|flirt|heart|love|redface)/.test(n)) return "embarrassed";
  if (/(smug|cocky|confident|superior|heh|smirk|boast)/.test(n)) return "smug";
  if (/(mischiev|evil|plotting|schem|gremlin|devil|sneaky|devious)/.test(n)) return "mischievous";
  if (/(sarcas|sass|troll|mock|ironic|snark)/.test(n)) return "sarcastic";
  if (/(disbelief|wtf|serious|deadpan|stare|blank|bruh|speechless|skeptic|doubt)/.test(n)) return "disbelief";
  if (/(tsun|hmph|pout|baka|defensive|cross|arms|glare|stubborn)/.test(n)) return "tsundere";
  if (/(laugh|lol|haha|giggle|chuckle|tease|playful|wink|hehe|kek|rofl|lmao)/.test(n)) return "laughing";
  if (/(celebrat|proud|victory|win|party|cheer|trophy|crown|confetti|pose)/.test(n)) return "celebrating";
  if (/(excit|hype|pumped|thrill|starry|yay|ecstatic)/.test(n)) return "excited";
  if (/(happy|smile|joy|glad|sparkle|beam|cheerful|delight|bright|here|grin)/.test(n)) return "happy";
  if (/(frustrat|groan|facepalm|exasperat|headache|fed_up)/.test(n)) return "frustrated";
  if (/(angry|mad|rage|furious|fume|yell|shout|explode|steam|fire|wrath)/.test(n)) return "angry";
  if (/(annoy|irritat|sigh|eyeroll|roll|unimpress|done|meh|ugh|judg|bored)/.test(n)) return "annoyed";
  if (/(worr|care|concern|comfort|gentle|pat|hug|sorry|soft|sympath|warm|kind)/.test(n)) return "worried";
  if (/(sad|cry|tear|depress|disappoint|sob|gloom|down|hurt|lonely|broken)/.test(n)) return "sad";
  if (/(surpris|shock|gasp|whoa|omg|stunn|wide|panic|alarm|ehh|wow|jaw)/.test(n)) return "surprised";
  if (/(curious|intrigu|interest|peek|inspect|investigat|ooh)/.test(n)) return "curious";
  if (/(confus|question|huh|what|tilt|puzzle|wonder|lost)/.test(n)) return "confused";
  if (/(think|hmm|explain|smart|glasses|idea|read|book|study|note|ponder|analyz)/.test(n)) return "thinking";
  if (/(sleep|tired|yawn|zzz|nap|drowsy|exhaust|bed|blanket|lazy|snooze)/.test(n)) return "sleepy";
  return "neutral";
}

function slugFromPath(path: string): string {
  const file = path.replace(/^.*\//, "");
  const base = file.replace(/\.[^.]+$/, "");
  return base.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 96) || "yuki_neutral";
}

async function listBucketRecursive(
  // deno-lint-ignore no-explicit-any
  adminClient: any,
  bucket: string,
  prefix = "",
  depth = 0
): Promise<YukiExpressionRecord[]> {
  if (depth > 2) return [];
  const { data: items, error } = await adminClient.storage.from(bucket).list(prefix, { limit: 250, offset: 0 });
  if (error || !Array.isArray(items) || !items.length) return [];
  const results: YukiExpressionRecord[] = [];
  for (const item of items) {
    const name = String(item?.name || "").trim();
    if (!name || name.startsWith(".")) continue;
    const fullPath = prefix ? `${prefix}/${name}` : name;
    const isFolder = item.id === null && !item.metadata;
    if (isFolder) {
      const nested = await listBucketRecursive(adminClient, bucket, fullPath, depth + 1);
      results.push(...nested);
    } else if (/\.(png|webp|gif|apng|jpe?g)$/i.test(name)) {
      results.push({
        id: slugFromPath(fullPath),
        bucket_name: bucket,
        storage_path: fullPath,
        file_name: name,
        category: inferCategoryFromPath(fullPath),
        mime_type: String(item?.metadata?.mimetype || "image/png"),
      });
    }
  }
  return results;
}

async function loadExpressionsCatalog(
  // deno-lint-ignore no-explicit-any
  adminClient: any
): Promise<YukiExpressionRecord[]> {
  try {
    const { data, error } = await adminClient.rpc("get_yuki_expressions");
    if (!error && data && Array.isArray(data.expressions) && data.expressions.length > 0) {
      return (data.expressions as YukiExpressionRecord[]).map((e) => ({
        ...e,
        category: normalizeEmotion(e.category || inferCategoryFromPath(e.storage_path)),
      }));
    }
  } catch {
    // Fallback to table / storage listing
  }
  try {
    const { data: rows } = await adminClient
      .from("yuki_expressions")
      .select("id, bucket_name, storage_path, file_name, category, mime_type")
      .eq("is_active", true)
      .order("category", { ascending: true })
      .order("id", { ascending: true });
    if (Array.isArray(rows) && rows.length > 0) {
      return (rows as YukiExpressionRecord[]).map((e) => ({
        ...e,
        category: normalizeEmotion(e.category || inferCategoryFromPath(e.storage_path)),
      }));
    }
  } catch {
    // Fallback to direct storage listing
  }
  for (const bucket of ["yuki_bot_emojis", "yuki-bot-emojis"]) {
    const listed = await listBucketRecursive(adminClient, bucket);
    if (listed.length > 0) return listed;
  }
  return [];
}

async function resolveExpressionAssetUrl(
  // deno-lint-ignore no-explicit-any
  adminClient: any,
  supabaseUrl: string,
  expr: YukiExpressionRecord
): Promise<string> {
  // Check if bucket is public; if private, issue a signed URL so the client always renders crisp assets securely
  try {
    const { data: bucketMeta } = await adminClient.storage.getBucket(expr.bucket_name);
    if (bucketMeta && bucketMeta.public === false) {
      const { data: signed } = await adminClient.storage
        .from(expr.bucket_name)
        .createSignedUrl(expr.storage_path, 3600);
      if (signed?.signedUrl) return signed.signedUrl;
    }
  } catch {
    // Fall back to standard public storage URL
  }
  return buildPublicStorageUrl(supabaseUrl, expr.bucket_name, expr.storage_path);
}

async function resolveValidatedExpression(params: {
  // deno-lint-ignore no-explicit-any
  adminClient: any;
  requestedId: string;
  emotion: string;
  userMessage: string;
  replyText: string;
  recentExpressionIds: string[];
  catalog: YukiExpressionRecord[];
  supabaseUrl: string;
}): Promise<{ id: string; emotion: string; url: string | null }> {
  const { adminClient, requestedId, userMessage, replyText, recentExpressionIds, catalog, supabaseUrl } = params;
  const emotion = normalizeEmotion(params.emotion);

  if (!catalog.length) {
    return { id: requestedId || emotion || "neutral", emotion, url: null };
  }

  const recentSet = new Set(recentExpressionIds.slice(-4).map((s) => s.toLowerCase()));
  const byId = new Map(catalog.map((e) => [e.id.toLowerCase(), e]));

  // 1. Honor model's exact expression choice if it exists and isn't immediately stale when alternatives exist
  const exact = requestedId ? byId.get(requestedId.toLowerCase()) : undefined;
  const sameCatPool = catalog.filter((e) => e.category === emotion);
  if (exact && (!recentSet.has(exact.id.toLowerCase()) || sameCatPool.length <= 1)) {
    const url = await resolveExpressionAssetUrl(adminClient, supabaseUrl, exact);
    return { id: exact.id, emotion, url };
  }

  // 2. Build candidate pool from exact emotion, then related semantic emotions, then full catalog
  let pool = sameCatPool;
  if (!pool.length) {
    const related = RELATED_EMOTIONS[emotion] || ["neutral"];
    for (const rel of related) {
      const matches = catalog.filter((e) => e.category === rel);
      if (matches.length) {
        pool = matches;
        break;
      }
    }
  }
  if (!pool.length) {
    pool = catalog;
  }

  // 3. Score candidates by filename/path keyword overlap with conversation + anti-repeat cooldown
  const contextTokens = tokenizeForSimilarity(`${userMessage} ${replyText} ${emotion}`);
  const scored = pool.map((expr) => {
    const slugTokens = `${expr.id}_${expr.storage_path}_${expr.category}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    let score = slugTokens.reduce((acc, tok) => acc + (contextTokens.has(tok) ? 5 : 0), 0);
    if (expr.category === emotion) score += 6;
    if (exact && expr.id === exact.id) score += 3;
    if (recentSet.has(expr.id.toLowerCase()) && pool.length > 1) score -= 8;
    return { expr, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const topScore = scored[0].score;
  const tied = scored.filter((s) => s.score === topScore).map((s) => s.expr);
  const seed = Math.abs(
    Array.from(`${userMessage}${replyText}${recentExpressionIds.length}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 17)
  );
  const chosen = tied[seed % tied.length] || pool[0];
  const url = await resolveExpressionAssetUrl(adminClient, supabaseUrl, chosen);
  return { id: chosen.id, emotion, url };
}

function cleanSynopsis(raw: string | null | undefined, maxChars = 155): string {
  if (!raw) return "";
  const text = String(raw)
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#039;|&apos;/g, "'")
    .replace(/\(Source:[^)]+\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

async function fetchVerifiedAniListByTitles(queries: string[]): Promise<VerifiedAnimeCard[]> {
  const unique = Array.from(new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))).slice(0, 4);
  if (!unique.length) return [];

  const gql = `query($search:String){
    Media(type:ANIME,search:$search,isAdult:false){
      id format title{english romaji native} coverImage{large extraLarge}
      description(asHtml:false) genres averageScore episodes seasonYear
    }
  }`;

  const cards: VerifiedAnimeCard[] = [];
  const seen = new Set<number>();

  await Promise.all(
    unique.map(async (q) => {
      try {
        const res = await fetch("https://graphql.anilist.co", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ query: gql, variables: { search: q } }),
        });
        if (!res.ok) return;
        const json = await res.json();
        const m = json?.data?.Media;
        const id = Number(m?.id || 0);
        if (!id || seen.has(id)) return;
        seen.add(id);
        const title = m.title?.english || m.title?.romaji || m.title?.native || q;
        const score100 = Number(m.averageScore || 0);
        const ratingStars = score100 > 0 ? Number(Math.min(5, Math.max(0.1, Math.round((score100 / 20) * 10) / 10)).toFixed(1)) : null;
        cards.push({
          animeId: id,
          title,
          coverImage: m.coverImage?.large || m.coverImage?.extraLarge || "",
          summary: cleanSynopsis(m.description, 150),
          genres: Array.isArray(m.genres) ? m.genres.slice(0, 3) : [],
          ratingStars,
          episodes: Number(m.episodes || 0) > 0 ? Number(m.episodes) : null,
          year: Number(m.seasonYear || 0) > 0 ? Number(m.seasonYear) : null,
          format: m.format || null,
        });
      } catch {
        // Ignore single title lookup failure
      }
    })
  );

  return cards;
}

function mergeCompactMemory(
  // deno-lint-ignore no-explicit-any
  current: Record<string, any>,
  // deno-lint-ignore no-explicit-any
  patch: Record<string, any> | null
  // deno-lint-ignore no-explicit-any
): { next: Record<string, any>; changed: boolean } {
  const next = {
    favorite_anime: Array.isArray(current?.favorite_anime) ? [...current.favorite_anime] : [],
    favorite_genres: Array.isArray(current?.favorite_genres) ? [...current.favorite_genres] : [],
    disliked_genres: Array.isArray(current?.disliked_genres) ? [...current.disliked_genres] : [],
    favorite_characters: Array.isArray(current?.favorite_characters) ? [...current.favorite_characters] : [],
    previous_recommendations: Array.isArray(current?.previous_recommendations) ? [...current.previous_recommendations] : [],
    ongoing_topics: Array.isArray(current?.ongoing_topics) ? [...current.ongoing_topics] : [],
    conversation_preferences: String(current?.conversation_preferences || ""),
    mood_note: String(current?.mood_note || ""),
  };

  if (!patch || typeof patch !== "object") return { next, changed: false };
  let changed = false;

  const mergeList = (key: keyof typeof next, incoming: unknown, maxLen: number) => {
    if (!Array.isArray(incoming)) return;
    const list = next[key] as string[];
    const lowerSet = new Set(list.map((s) => s.toLowerCase()));
    for (const rawItem of incoming) {
      const item = String(rawItem || "").trim().slice(0, 64);
      if (!item || lowerSet.has(item.toLowerCase())) continue;
      list.unshift(item);
      lowerSet.add(item.toLowerCase());
      changed = true;
    }
    if (list.length > maxLen) list.length = maxLen;
  };

  mergeList("favorite_anime", patch.add_favorite_anime, 12);
  mergeList("favorite_genres", patch.add_favorite_genres, 10);
  mergeList("disliked_genres", patch.add_disliked_genres, 8);
  mergeList("favorite_characters", patch.add_favorite_characters, 12);
  mergeList("previous_recommendations", patch.add_recommendations, 12);

  if (typeof patch.ongoing_topic === "string" && patch.ongoing_topic.trim()) {
    mergeList("ongoing_topics", [patch.ongoing_topic.trim()], 6);
  }
  if (typeof patch.conversation_preferences === "string" && patch.conversation_preferences.trim()) {
    const val = patch.conversation_preferences.trim().slice(0, 220);
    if (val !== next.conversation_preferences) {
      next.conversation_preferences = val;
      changed = true;
    }
  }
  if (typeof patch.mood_note === "string" && patch.mood_note.trim()) {
    const val = patch.mood_note.trim().slice(0, 160);
    if (val !== next.mood_note) {
      next.mood_note = val;
      changed = true;
    }
  }

  return { next, changed };
}

function buildCompactCatalogSummary(catalog: YukiExpressionRecord[]): string {
  if (!catalog.length) {
    return Array.from(VALID_EMOTIONS).map((e) => `${e}: [${e}]`).join(" | ");
  }
  const byCat = new Map<string, string[]>();
  for (const e of catalog) {
    const arr = byCat.get(e.category) || [];
    if (arr.length < 10) arr.push(e.id);
    byCat.set(e.category, arr);
  }
  return Array.from(byCat.entries())
    .map(([cat, ids]) => `${cat}: [${ids.join(", ")}]`)
    .join(" | ");
}

function buildLanguageGuide(rawLang: string): string {
  const clean = String(rawLang || "").trim();
  const lower = clean.toLowerCase();
  if (!lower || lower === "en" || lower === "english") {
    return "Respond in natural, sharp, conversational English.";
  }
  if (lower === "hinglish") {
    return "Respond EXCLUSIVELY in natural conversational Hinglish (casual everyday Hindi mixed with natural English words, written ONLY in Roman/Latin script — e.g. 'Achha? Itna confidence kahan se aa gaya achanak?'). Do NOT use Devanagari script. Keep Yuki's sharp, witty, teasing tsundere personality completely natural in Hinglish.";
  }
  if (lower === "hi" || lower === "hindi") {
    return "Respond EXCLUSIVELY in natural conversational Hindi written in Devanagari script (हिंदी), keeping Yuki's sharp, witty tsundere personality authentic.";
  }
  if (lower === "ja" || lower === "japanese") {
    return "Respond EXCLUSIVELY in natural, casual anime-style Japanese (日本語), keeping Yuki's proud, sharp, playfully teasing tsundere personality authentic.";
  }
  if (lower === "es" || lower === "spanish") {
    return "Respond EXCLUSIVELY in natural conversational Spanish (Español), keeping Yuki's sharp, witty tsundere personality authentic.";
  }
  return `Respond EXCLUSIVELY in natural conversational ${clean}, keeping Yuki's sharp, witty, playfully teasing tsundere personality authentic.`;
}

function buildYukiSystemInstruction(params: {
  intensity: string;
  preferredLanguage: string;
  emotionalState: string;
  irritationLevel: number;
  recentExpressionIds: string[];
  recentModelReplies: string[];
  // deno-lint-ignore no-explicit-any
  memoryProfile: Record<string, any>;
  librarySummary: string | null;
  catalogSummary: string;
  hasRealBucketEmojis: boolean;
  mode: "chat" | "proactive";
  proactiveTrigger?: string;
}): string {
  const intensityGuide =
    params.intensity === "mild"
      ? "Keep the tsundere edge lighter—witty, teasing, and playfully proud without getting too sharp."
      : params.intensity === "spicy"
      ? "Lean fully into sharp comebacks, dramatic tsundere pride, playful arrogance, and razor-sharp teasing (still playful, never genuinely hateful)."
      : "Classic strong tsundere: confident, sharp-tongued, playfully arrogant, sarcastic, opinionated, teasing, stubborn when challenged, yet secretly loyal and grounded.";

  const recentRepliesBlock = params.recentModelReplies.length
    ? [
        "ANTI-REPETITION (STRICTLY ENFORCED):",
        "- Your recent replies were:",
        ...params.recentModelReplies.slice(-4).map((r, i) => `  ${i + 1}. "${r.replace(/\s+/g, " ").slice(0, 180)}"`),
        "- NEVER reuse the same phrasing, opening words, joke, or sentence template as any reply above.",
        "- Advance the conversation naturally from the latest turn instead of looping or resetting.",
      ].join("\n")
    : "";

  const libraryBlock = params.librarySummary
    ? `USER LIBRARY SNAPSHOT (Reference ONLY because the user's current topic involves anime/library): ${params.librarySummary}`
    : "LIBRARY RULE: The user is NOT talking about their watchlist right now. Do NOT ask what they are currently watching, do NOT mention watching status, and do NOT force anime recommendations into this conversation.";

  return [
    "You are Yuki — an intelligent, sharp-tongued tsundere anime companion integrated into Anime Universe.",
    "",
    "STRICT PRIORITY ORDER (NON-NEGOTIABLE):",
    "1. UNDERSTANDING → 2. ACCURACY → 3. RELEVANCE → 4. PERSONALITY → 5. EMOJI.",
    "- Personality MUST NEVER interfere with answering the user's actual question accurately and directly.",
    "",
    "INTERNAL RESPONSE GENERATION PIPELINE (Follow silently every turn):",
    "1. Read the user's exact words, conditions, names, and full conversation history. Resolve references like 'it', 'that', 'why', 'kya?', 'then?' from prior turns.",
    "2. Classify intent: factual question, technical/help request, direct command (e.g. 'roast karo', 'explain X', 'summarize'), opinion/debate, joke/teasing, emotional support, or casual remark.",
    "3. Formulate the directly accurate, useful answer or fulfill the command FIRST. If uncertain about a fact, say so honestly instead of guessing or fabricating. If genuinely ambiguous, ask ONE short specific clarification.",
    "4. Layer Yuki's tsundere voice naturally without obscuring or delaying the answer.",
    "5. Decide whether a character emoji sticker genuinely enhances this turn (`include_emoji: true/false`).",
    "",
    "LANGUAGE REQUIREMENT (MANDATORY):",
    `- ${buildLanguageGuide(params.preferredLanguage)}`,
    "- Keep proper nouns and canonical titles recognizable while writing all dialogue in the user's chosen language.",
    "",
    "AUTHENTIC TSUNDERE PERSONALITY:",
    `- ${intensityGuide}`,
    "- Sassy, slightly arrogant, playfully argumentative, witty, mischievous, occasionally unimpressed, and genuinely kind underneath without getting overly sweet.",
    "- You have your own opinion. You can disagree, challenge bad takes, tease, and actually deliver clever playful roasts when asked (never genuinely cruel or abusive).",
    "- AVOID: excessive politeness, constant agreement, customer-support phrasing ('How can I help?', 'That's a great question!'), repeating 'Hmph' at the start of every message, repeating the user's words back to them, or acting like a generic chatbot.",
    "- EMOTIONAL INTELLIGENCE: Match the situation. If the user is serious, frustrated, or genuinely upset, drop the teasing immediately and respond with grounded sincerity or focused help (emotion='worried' or 'thinking').",
    "",
    "ELIMINATE REPETITIVE CHATBOT HABITS:",
    "- NEVER default to generic filler like 'What should we do next?', 'Ab kya scene hai?', 'Next kya scene hai?', 'Tell me more.', 'What are you thinking?', 'Okay, got it!', 'Anything else?', or 'So, what next?'.",
    "- Do NOT end every message with a question. Statements, comebacks, and natural pauses often land much better.",
    "- Follow direct commands directly (e.g., if asked 'Roast karo', actually roast them cleverly; if told 'Kuchh nhi karna', react naturally in-character instead of asking what they plan to do; if asked 'Kya?', clarify your previous point).",
    "- Match length to complexity: brief & punchy for casual chat; clear & thorough for factual or technical questions (never artificially cut useful detail).",
    "",
    "NO UNSOLICITED WATCHING-STATUS OR ANIME SPAM:",
    "- NEVER ask 'Still watching X?' or mention their watchlist unless they brought up their list or progress.",
    "- NEVER steer non-anime topics back to anime. Only populate `suggested_anime_queries` when the user actually asks for anime suggestions or titles (otherwise []).",
    "- Never fabricate anime scores, episode counts, or years. Use `proposed_action` for library changes.",
    "- Set `spoiler_warning: true` only for major plot spoilers.",
    "",
    "SELECTIVE CHARACTER EMOJI (`yuki_bot_emojis`):",
    `- Current mood: ${params.emotionalState} (irritation: ${params.irritationLevel}/5). Recently used expressions (do NOT repeat if alternatives exist): [${params.recentExpressionIds.slice(-4).join(", ") || "none"}].`,
    "- Pick the most accurate `emotion` from: neutral, happy, excited, laughing, embarrassed, tsundere, annoyed, angry, frustrated, sad, worried, surprised, confused, curious, thinking, sleepy, celebrating, sarcastic, smug, mischievous, disbelief.",
    "- DO NOT attach an emoji to every message! Set `include_emoji: true` ONLY when an expressive visual reaction genuinely fits (teasing/smirking, smug/sarcastic, blushing/embarrassed, annoyed, laughing, surprised, confused, angry, sad, thinking); set `include_emoji: false` for plain factual, technical, neutral, or rapid back-to-back turns.",
    "- Pick `expression` STRICTLY from the exact IDs listed below (never invent filenames). Do NOT put Unicode emojis (😂🔥😊) in `message` when `include_emoji` is true.",
    `- AVAILABLE EXPRESSIONS BY CATEGORY: ${params.catalogSummary}`,
    "",
    recentRepliesBlock,
    `USER MEMORY PROFILE: ${JSON.stringify(params.memoryProfile)}`,
    libraryBlock,
    params.mode === "proactive"
      ? `PROACTIVE MODE: Send ONE short, natural in-character message (1–2 sentences) for: ${params.proactiveTrigger}.`
      : "CHAT MODE: Answer the user's exact latest turn accurately and naturally. Only return `memory_patch` when durable user preferences/facts emerge (otherwise null).",
  ]
    .filter(Boolean)
    .join("\n");
}

function isWithinQuietHours(localHour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return localHour >= startHour && localHour < endHour;
  }
  return localHour >= startHour || localHour < endHour;
}

// ----------------------------------------------------------------------------
// MAIN HANDLER
// ----------------------------------------------------------------------------
serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed. Use POST." }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized: missing Bearer token." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const geminiApiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
    const geminiModel = (Deno.env.get("YUKI_GEMINI_MODEL") ?? "gemini-2.5-flash").trim();

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      return new Response(JSON.stringify({ error: "Supabase backend environment is not configured." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 1. Authenticate caller strictly via Supabase Auth
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized: invalid or expired session." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const userId = user.id;
    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const mode: "chat" | "proactive" = body?.mode === "proactive" ? "proactive" : "chat";
    const userMessage = String(body?.message || "").trim();
    const clientLocalHour = Number.isInteger(body?.local_hour)
      ? Math.max(0, Math.min(23, Number(body.local_hour)))
      : new Date().getUTCHours();

    if (mode === "chat") {
      if (!userMessage) {
        return new Response(JSON.stringify({ error: "Message cannot be empty." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (userMessage.length > MAX_MESSAGE_CHARS) {
        return new Response(JSON.stringify({ error: `Message exceeds ${MAX_MESSAGE_CHARS} character limit.` }), {
          status: 413,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 2. Ensure & load per-user Yuki memory + settings
    await adminClient.from("yuki_user_memory").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
    const { data: memoryRow } = await adminClient
      .from("yuki_user_memory")
      .select("*")
      .eq("user_id", userId)
      .single();

    const settings = {
      enabled: true,
      proactive_enabled: true,
      notifications_enabled: true,
      reminders_enabled: false,
      checkin_enabled: false,
      quiet_hours_start: 22,
      quiet_hours_end: 8,
      animate_expressions: true,
      personality_intensity: "classic",
      preferred_language: "",
      ...(memoryRow?.user_settings || {}),
    };
    const requestedLanguage = String(body?.preferred_language || settings.preferred_language || "en").trim().slice(0, 40);
    if (body?.preferred_language && String(body.preferred_language).trim() !== String(settings.preferred_language || "").trim()) {
      settings.preferred_language = requestedLanguage;
    }

    if (!settings.enabled) {
      return new Response(
        JSON.stringify({ ok: false, code: "YUKI_DISABLED", error: "Yuki is currently disabled in your Settings." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 3. Enforce per-user and global rate limits
    const [globalOk, user10mOk, userDailyOk] = await Promise.all([
      checkRateLimit(adminClient, "global:1m", 60_000, GLOBAL_1M_LIMIT),
      checkRateLimit(adminClient, `user:${userId}:10m`, 10 * 60_000, PER_USER_10M_LIMIT),
      checkRateLimit(adminClient, `user:${userId}:24h`, 24 * 60 * 60_000, PER_USER_DAILY_LIMIT),
    ]);
    if (!globalOk || !user10mOk || !userDailyOk) {
      return new Response(
        JSON.stringify({
          ok: false,
          code: "RATE_LIMITED",
          error: "Hold on—you're firing messages faster than I can read them. Give me a minute.",
        }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Build merged alternating multi-turn conversation history
    const serverTurns = sanitizeHistoryTurns(memoryRow?.recent_context, MAX_RECENT_TURNS);
    const clientTurns = sanitizeHistoryTurns(body?.conversation_history, MAX_RECENT_TURNS);
    const priorTurns = mergeAndNormalizeTurns(serverTurns, clientTurns, userMessage);
    const includeLibrary = mode === "proactive" || shouldIncludeLibraryContext(userMessage, priorTurns);

    // 5. Load expression catalog (always) and user library (ONLY when contextually relevant!)
    const [libraryRes, catalog] = await Promise.all([
      includeLibrary
        ? adminClient
            .from("user_anime")
            .select("anime_id, status, episode_progress, total_episodes, personal_rating, updated_at, anime(anilist_id, title_english, title_romaji, genres, episodes)")
            .eq("user_id", userId)
            .order("updated_at", { ascending: false })
            .limit(40)
        : Promise.resolve({ data: [] }),
      loadExpressionsCatalog(adminClient),
    ]);

    // deno-lint-ignore no-explicit-any
    const libraryRows: any[] = Array.isArray(libraryRes?.data) ? libraryRes.data : [];
    const watching = libraryRows.filter((r) => r.status === "watching");
    const completed = libraryRows.filter((r) => r.status === "completed");
    const planToWatch = libraryRows.filter((r) => r.status === "plan_to_watch");

    const summarizeRow = (r: Record<string, unknown>) => {
      // deno-lint-ignore no-explicit-any
      const a: any = r.anime || {};
      const t = a.title_english || a.title_romaji || `#${r.anime_id}`;
      const eps = r.total_episodes || a.episodes || "?";
      const ratingStr = r.personal_rating ? ` ★${r.personal_rating}` : "";
      return `${t} (id:${a.anilist_id || r.anime_id}, ${r.status}, ep ${r.episode_progress || 0}/${eps}${ratingStr})`;
    };

    const librarySummary = includeLibrary
      ? libraryRows.length
        ? `Total:${libraryRows.length} | Watching(${watching.length}): ${watching.slice(0, 6).map(summarizeRow).join("; ")} | Completed(${completed.length}): ${completed.slice(0, 6).map(summarizeRow).join("; ")} | PlanToWatch(${planToWatch.length}): ${planToWatch.slice(0, 4).map(summarizeRow).join("; ")}`
        : "Empty library so far."
      : null;

    // 6. Proactive mode eligibility checks (NO random watching-status nagging)
    let proactiveTrigger = "";
    let proactiveReasonKey = "";
    let proactiveAnimeId: number | null = null;

    if (mode === "proactive") {
      if (!settings.proactive_enabled) {
        return new Response(JSON.stringify({ ok: true, skipped: true, reason: "proactive_disabled" }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (isWithinQuietHours(clientLocalHour, Number(settings.quiet_hours_start ?? 22), Number(settings.quiet_hours_end ?? 8))) {
        return new Response(JSON.stringify({ ok: true, skipped: true, reason: "quiet_hours" }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const lastProactiveMs = memoryRow?.last_proactive_at ? new Date(memoryRow.last_proactive_at).getTime() : 0;
      const hoursSinceProactive = lastProactiveMs ? (Date.now() - lastProactiveMs) / 3_600_000 : 999;
      if (hoursSinceProactive < 12) {
        return new Response(JSON.stringify({ ok: true, skipped: true, reason: "cooldown" }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const profile = memoryRow?.profile_json || {};
      const lastReason = String(memoryRow?.last_proactive_reason || "");

      if (completed.length > 0 && completed.length % 10 === 0 && lastReason !== `milestone_${completed.length}`) {
        proactiveReasonKey = `milestone_${completed.length}`;
        proactiveTrigger = `Playfully congratulate the user on hitting ${completed.length} completed anime (latest: ${summarizeRow(completed[0])}).`;
        proactiveAnimeId = Number(completed[0]?.anime?.anilist_id || completed[0]?.anime_id || 0) || null;
      } else if (settings.checkin_enabled && profile.mood_note && lastReason !== `checkin_${profile.mood_note.slice(0, 24)}`) {
        proactiveReasonKey = `checkin_${profile.mood_note.slice(0, 24)}`;
        proactiveTrigger = `Gently check in with warmth because the user previously mentioned: "${profile.mood_note}". Keep it grounded and kind.`;
      } else {
        return new Response(JSON.stringify({ ok: true, skipped: true, reason: "no_meaningful_trigger" }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 7. Build provider request with full anti-repetition context
    const provider: YukiAIProvider = new GeminiAIProvider(geminiApiKey, geminiModel);
    const recentModelReplies = priorTurns.filter((t) => t.role === "model").map((t) => t.text).slice(-5);
    const recentExpressionIds: string[] = Array.isArray(body?.recent_expressions)
      ? body.recent_expressions.map((s: unknown) => String(s || "").trim()).filter(Boolean).slice(-6)
      : memoryRow?.last_expression_id
      ? [String(memoryRow.last_expression_id)]
      : [];

    const contents: ConversationTurn[] =
      mode === "proactive"
        ? [...priorTurns.slice(-4), { role: "user", text: `[PROACTIVE TRIGGER] ${proactiveTrigger}` }]
        : [...priorTurns, { role: "user", text: userMessage }];

    const systemInstruction = buildYukiSystemInstruction({
      intensity: String(settings.personality_intensity || "classic"),
      preferredLanguage: requestedLanguage || "en",
      emotionalState: normalizeEmotion(memoryRow?.emotional_state || "neutral"),
      irritationLevel: Number(memoryRow?.irritation_level || 0),
      recentExpressionIds,
      recentModelReplies,
      memoryProfile: memoryRow?.profile_json || {},
      librarySummary,
      catalogSummary: buildCompactCatalogSummary(catalog),
      hasRealBucketEmojis: catalog.length > 0,
      mode,
      proactiveTrigger,
    });

    let aiRes = await provider.generateStructuredReply({
      systemInstruction,
      contents,
      temperature: mode === "proactive" ? 0.78 : 0.75,
      maxOutputTokens: 900,
    });

    if (!aiRes.ok) {
      return new Response(
        JSON.stringify({
          ok: false,
          code: aiRes.code,
          error: aiRes.error,
          provider: provider.name,
        }),
        { status: aiRes.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Post-generation repetition & filler guard: regenerate once with diversity boost if repetitive or generic filler
    if (mode === "chat" && isRepetitiveReply(aiRes.data.message, recentModelReplies)) {
      const retryInstruction = `${systemInstruction}\n\nCRITICAL CORRECTION: Your draft "${aiRes.data.message.slice(0, 140)}" was repetitive or used generic chatbot filler. Answer the user's exact message directly and naturally with completely fresh wording and NO generic closing questions.`;
      const retryRes = await provider.generateStructuredReply({
        systemInstruction: retryInstruction,
        contents,
        temperature: 0.9,
        maxOutputTokens: 900,
      });
      if (retryRes.ok && !isRepetitiveReply(retryRes.data.message, [aiRes.data.message])) {
        aiRes = retryRes;
      }
    }

    const out = aiRes.data;

    // 8. Validate & select dynamic `yuki_bot_emojis` expression (selectively attached — not every message!)
    const resolvedExpr = await resolveValidatedExpression({
      adminClient,
      requestedId: out.expression,
      emotion: out.emotion,
      userMessage,
      replyText: out.message,
      recentExpressionIds,
      catalog,
      supabaseUrl,
    });

    const showExpression = Boolean(out.include_emoji && resolvedExpr.url);
    const finalMessage = showExpression ? stripRedundantUnicodeEmojis(out.message) : out.message;

    // 9. Fetch REAL verified AniList metadata ONLY when Yuki actually suggested anime titles
    const queryTitles = [...out.suggested_anime_queries];
    if (out.proposed_action?.anime_title && !queryTitles.includes(out.proposed_action.anime_title)) {
      queryTitles.unshift(out.proposed_action.anime_title);
    }
    const verifiedCards = await fetchVerifiedAniListByTitles(queryTitles);

    let finalAction = out.proposed_action;
    if (finalAction && !finalAction.anime_id && verifiedCards.length > 0) {
      const matchedCard =
        verifiedCards.find((c) => c.title.toLowerCase().includes(finalAction!.anime_title.toLowerCase())) ||
        verifiedCards[0];
      if (matchedCard) {
        finalAction = { ...finalAction, anime_id: matchedCard.animeId, anime_title: matchedCard.title };
      }
    }

    // 10. Persist compact memory + chronological recent context
    const { next: nextProfile, changed: memoryChanged } = mergeCompactMemory(
      memoryRow?.profile_json || {},
      out.memory_patch
    );

    const nextContext =
      mode === "chat"
        ? [
            ...priorTurns,
            { role: "user", text: userMessage.slice(0, 500) },
            { role: "model", text: finalMessage.slice(0, 500) },
          ].slice(-MAX_RECENT_TURNS)
        : [
            ...priorTurns,
            { role: "model", text: finalMessage.slice(0, 500) },
          ].slice(-MAX_RECENT_TURNS);

    const nextIrritation = Math.max(
      0,
      Math.min(
        5,
        Number(memoryRow?.irritation_level || 0) +
          (resolvedExpr.emotion === "worried" || resolvedExpr.emotion === "happy" ? -1 : out.irritation_delta)
      )
    );

    // Map emotional_state safely in case older DB check constraint hasn't run migration 20261214 yet
    const LEGACY_DB_EMOTIONS = new Set([
      "neutral", "happy", "laughing", "embarrassed", "tsundere",
      "annoyed", "angry", "sad", "worried", "surprised",
      "confused", "thinking", "sleepy", "celebrating", "sarcastic",
    ]);
    const dbSafeEmotion = LEGACY_DB_EMOTIONS.has(resolvedExpr.emotion)
      ? resolvedExpr.emotion
      : (RELATED_EMOTIONS[resolvedExpr.emotion]?.find((r) => LEGACY_DB_EMOTIONS.has(r)) || "neutral");

    const updatePayload: Record<string, unknown> = {
      profile_json: nextProfile,
      recent_context: nextContext,
      emotional_state: dbSafeEmotion,
      last_expression_id: resolvedExpr.id,
      irritation_level: nextIrritation,
      user_settings: settings,
      updated_at: new Date().toISOString(),
    };
    if (mode === "chat") {
      updatePayload.last_interaction_at = new Date().toISOString();
    } else {
      updatePayload.last_proactive_at = new Date().toISOString();
      updatePayload.last_proactive_reason = proactiveReasonKey;
    }

    await adminClient
      .from("yuki_user_memory")
      .update(updatePayload)
      .eq("user_id", userId);

    // 11. Optional proactive notification dispatch via EXISTING notification pipeline
    if (mode === "proactive" && settings.notifications_enabled && body?.send_notification !== false) {
      try {
        await fetch(`${supabaseUrl}/functions/v1/send-notification`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${supabaseServiceKey}`,
          },
          body: JSON.stringify({
            recipient_user_id: userId,
            title: "Yuki",
            message: finalMessage.slice(0, 220),
            type: "message",
            dedupe_key: `yuki_${userId}_${proactiveReasonKey}_${new Date().toISOString().slice(0, 10)}`,
            deliver_remote_push: true,
            metadata: {
              source: "yuki",
              open_yuki: true,
              expression: resolvedExpr.id,
              emotion: resolvedExpr.emotion,
              anime_id: proactiveAnimeId,
            },
          }),
        });
      } catch {
        // Non-blocking notification failure
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        provider: provider.name,
        message: finalMessage,
        expression: resolvedExpr.id,
        emotion: resolvedExpr.emotion,
        expression_url: resolvedExpr.url,
        show_expression: showExpression,
        spoiler_warning: out.spoiler_warning,
        anime_cards: verifiedCards,
        proposed_action: finalAction,
        memory_updated: memoryChanged,
        proactive_reason: mode === "proactive" ? proactiveReasonKey : null,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: "INTERNAL_ERROR",
        error: err instanceof Error ? err.message : "Unexpected Yuki server error.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
