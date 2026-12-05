// ============================================================================
// ANIME UNIVERSE — Supabase Edge Function: feed-reels-discovery
// Unified Fan-Made Anime Content Discovery Pipeline (YouTube Data API v3).
//
// Strict Content Rules:
//  - Discovers diverse fan-made anime edits, donghua edits, AMVs, phonk,
//    velocity, transition, fight, emotional, character, aesthetic & MAD edits
//    into ONE unified, randomized rolling pool (~500 videos) in public.feed_reels.
//  - Multi-signal verification (title + description + tags + creator channel +
//    duration + YouTube categoryId) strictly excludes official trailers, PVs,
//    studio promos, official OP/ED/MVs, full episodes, and unedited raw clips.
//  - Uncertain / unverified candidates are rejected and never stored.
//  - Never falls back to official anime trailers.
//
// Required Supabase Edge Function Secret:
//   - YOUTUBE_API_KEY (YouTube Data API v3 key)
// Built-in secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// ============================================================================

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const REELS_POOL_LIMIT = 500;
const AUTO_REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
const MIN_HEALTHY_POOL = 36;
const GUEST_OR_USER_COOLDOWN_MS = 180 * 1000;
const ADMIN_COOLDOWN_MS = 15 * 1000;

interface DiscoveryQuery {
  q: string;
  contentType: string;
  language: string;
  order: "relevance" | "date" | "viewCount";
}

// Diverse 3:1:1 fan-creation query matrix (60% anime, 20% 3D donghua/animation, 20% AMVs/music edits)
const UNIFIED_FAN_QUERIES: DiscoveryQuery[] = [
  // Anime content (60%): 2D anime edits, velocity, transitions, fight, emotional, character, 3D anime
  { q: "anime edit twixtor after effects #shorts", contentType: "anime_edit", language: "en", order: "relevance" },
  { q: "anime velocity edit capcut alight motion #shorts", contentType: "velocity_edit", language: "en", order: "date" },
  { q: "anime flow transition edit 4k #shorts", contentType: "transition_edit", language: "en", order: "relevance" },
  { q: "anime badass character edit #shorts", contentType: "character_edit", language: "en", order: "viewCount" },
  { q: "anime fight scene sakuga edit #shorts", contentType: "fight_edit", language: "en", order: "relevance" },
  { q: "emotional sad anime edit #shorts", contentType: "emotional_edit", language: "en", order: "relevance" },
  { q: "aesthetic cinematic 2d anime edit #shorts", contentType: "aesthetic_edit", language: "en", order: "relevance" },
  { q: "3d anime fan animation blender fight edit #shorts", contentType: "anime_3d", language: "en", order: "relevance" },
  { q: "anime edit compilation fanmade #shorts", contentType: "compilation_edit", language: "en", order: "relevance" },
  { q: "anime edit español #shorts", contentType: "anime_edit", language: "es", order: "relevance" },
  { q: "ايديت انمي #shorts", contentType: "anime_edit", language: "ar", order: "relevance" },
  // 3D Donghua & 2D/3D Chinese animation (20%)
  { q: "3d donghua battle through the heavens perfect world edit #shorts", contentType: "donghua_3d", language: "zh", order: "relevance" },
  { q: "donghua cultivation soul land renegade immortal edit #shorts", contentType: "donghua_3d", language: "zh", order: "date" },
  { q: "donghua 2d 3d fight edit #shorts", contentType: "donghua_edit", language: "zh", order: "relevance" },
  { q: "国漫 3D 剪辑 踩点 #shorts", contentType: "donghua_3d", language: "zh", order: "relevance" },
  // AMVs & anime music edits (20%)
  { q: "anime amv edit #shorts", contentType: "amv", language: "en", order: "relevance" },
  { q: "best anime amv flow edit #shorts", contentType: "amv", language: "en", order: "viewCount" },
  { q: "anime typography music edit #shorts", contentType: "music_edit", language: "en", order: "date" },
  { q: "anime phonk brazilian phonk edit #shorts", contentType: "phonk_edit", language: "en", order: "relevance" },
  { q: "アニメ MAD 手描き 編集 #shorts", contentType: "mad_edit", language: "ja", order: "relevance" },
];

// Hard exclusions for official studios, distributors, streaming platforms & music labels
const OFFICIAL_CHANNEL_RE =
  /(\b(crunchyroll|funimation|aniplex|toho\s*animation|kadokawa|kodansha|viz\s*media|shueisha|shonen\s*jump|bandai\s*namco|sunrise|pony\s*canyon|avex\s*pictures|king\s*records|lantis|sony\s*music|warner\s*bros\.?\s*japan|nbcuniversal|muse\s*asia|muse\s*indonesia|muse\s*vietnam|ani-?one|bilibili|tencent\s*video|wetv|iqiyi|youku|netflix\s*anime|netflix|kyoto\s*animation|ufotable|mappa|wit\s*studio|cloverworks|bones\s*studio|madhouse|a-1\s*pictures|toei\s*animation|pierrot|production\s*i\.?g|studio\s*trigger|tbs\s*animation|tv\s*tokyo|official\s*channel|anime\s*official)\b|\s-\s*topic$|\bvevo$)/i;

// Hard exclusions for trailers, teasers, PVs, studio promos, OP/EDs, full episodes & unedited raw footage
const OFFICIAL_CONTENT_RE =
  /(\b(official\s+(trailer|teaser|pv|preview|opening|ending|op|ed|music\s*video|mv|lyric\s*video|clip|announcement|cm|commercial|promo|dub)|promotional\s*video|teaser\s*trailer|main\s*trailer|final\s*trailer|character\s*pv|non-?credit\s*(op|ed|opening|ending)|creditless\s*(op|ed|opening|ending)|blu-?ray\s*(cm|pv|spot)|bd\s*&\s*dvd|full\s+(episode|movie|film)|episode\s+\d+\s+(preview|full|synopsis)|web\s*preview|raw\s+clip|unedited\s+(clip|scene|footage)|anime\s+news|press\s+conference|season\s+\d+\s+trailer|cour\s+\d+\s+pv)\b|公式(PV|予告|OP|ED|アニメ)|ノンクレジット|本予告|特報|予告編|官方(预告|PV)|定档预告)/i;

const SPAM_NOISE_RE =
  /\b(casino|gambling|betting|crypto\s*signal|forex\s*bot|free\s*robux|ai\s*voice\s*cover\s*scam|reaction\s+to\s+episode|tutorial|how\s+to\s+(make|edit|twixtor)|step-by-step|project\s*file|preset\s*pack|ronaldo|messi|neymar|mbappe|football|soccer|cricket|roblox|minecraft|fortnite|valorant)\b/i;

// High-confidence editing tools & fan-creation craft markers (+3 pts each signal matched)
const FAN_CRAFT_SIGNALS: Array<{ re: RegExp; type: string }> = [
  { re: /\btwixtor\b/i, type: "velocity_edit" },
  { re: /\bvelocity(\s*edit)?\b/i, type: "velocity_edit" },
  { re: /\bafter\s*effects\b|\bae\s*edit\b/i, type: "transition_edit" },
  { re: /\balight\s*motion\b/i, type: "transition_edit" },
  { re: /\bcapcut\b/i, type: "anime_edit" },
  { re: /\bvideo\s*star\b|\bsony\s*vegas\b|\bpremiere\s*pro\b|\bdavinci\s*resolve\b/i, type: "transition_edit" },
  { re: /\bflow\s*edit\b|\bshake\s*preset\b|\bcc\s*pack\b|\brsmb\b|\bflash\s*warning\b/i, type: "transition_edit" },
  { re: /\bamv\b|\bamvs\b/i, type: "amv" },
  { re: /\bmad\b|マッド|매드무비/i, type: "mad_edit" },
  { re: /\bfan-?made\b|\bfan\s*edit\b|\beditz\b/i, type: "anime_edit" },
  { re: /\bphonk\b/i, type: "phonk_edit" },
  { re: /\btypography\s*edit\b/i, type: "music_edit" },
  { re: /剪辑|踩点|混剪|鬼畜|편집|ايديت/i, type: "anime_edit" },
];

// Secondary fan-edit / compilation / style markers (+2 pts each)
const FAN_STYLE_SIGNALS: Array<{ re: RegExp; type: string }> = [
  { re: /\bdonghua(\s*edit)?\b|国漫|國漫|cultivation\s*edit/i, type: "donghua_edit" },
  { re: /\banime\s*edit(s)?\b|#animeedit(s)?\b/i, type: "anime_edit" },
  { re: /\bfight\s*edit\b|\bbattle\s*edit\b|\bsakuga\s*edit\b/i, type: "fight_edit" },
  { re: /\bemotional\s*edit\b|\bsad\s*edit\b|\bcinematic\s*edit\b/i, type: "emotional_edit" },
  { re: /\baesthetic\s*edit\b|\bretro\s*anime\s*edit\b/i, type: "aesthetic_edit" },
  { re: /\bcharacter\s*edit\b/i, type: "character_edit" },
  { re: /\bcompilation\b|\bmontage\b/i, type: "compilation_edit" },
  { re: /\btransition(s)?\b|\bmusic\s*edit\b/i, type: "transition_edit" },
  { re: /\b4k\s*edit\b|\b60fps\b|#amv\b|#donghua\b|#animereels?\b|#animeshorts?\b/i, type: "anime_edit" },
];

const ANIME_CONTEXT_RE =
  /(\b(anime|donghua|amv|otaku|manga|sakuga|isekai|shonen|seinen|cultivation|jujutsu|kaisen|demon\s*slayer|naruto|one\s*piece|bleach|attack\s*on\s*titan|solo\s*leveling|chainsaw\s*man|dragon\s*ball|blue\s*lock|vinland|gojo|sukuna|luffy|zoro|itachi|madara|tanjiro|goku|jinwoo|xiao\s*yan|btth|soul\s*land|tang\s*san|martial\s*universe|renegade\s*immortal|perfect\s*world|swallowed\s*star|throne\s*of\s*seal|shi\s*hao|wang\s*lin|link\s*click|fog\s*hill)\b|アニメ|애니|国漫|國漫|انمي)/i;

const CREATOR_CHANNEL_RE =
  /(edit|edits|editz|amv|amvs|vfx|fx|motion|mad|studio|cuts|ae|phonk|otaku|senpai|kun|chan|donghua|anime|3d)/i;

interface FanClassification {
  status: "verified_fan" | "uncertain" | "rejected_official";
  score: number;
  contentType: string;
  reason: string;
}

const DONGHUA_3D_BUCKET_RE =
  /(\bdonghua\b|国漫|國漫|cultivation\s*edit|battle\s*through\s*the\s*heavens|\bbtth\b|soul\s*land|douluo\s*dalu|perfect\s*world|wanmei\s*shijie|renegade\s*immortal|xian\s*ni|swallowed\s*star|throne\s*of\s*seal|jade\s*dynasty|mortal'?s?\s*journey|xiao\s*yan|tang\s*san|shi\s*hao|wang\s*lin|martial\s*universe|link\s*click|fog\s*hill|3d\s*(donghua|chinese\s*animation))/i;

const AMV_MUSIC_BUCKET_RE =
  /(\bamv\b|\bamvs\b|\bmad\b|マッド|매드무비|\bphonk\b|\btypography\s*edit\b|\bmusic\s*edit\b|\blyric\s*edit\b)/i;

function resolveDistributionBucket(contentType: string, combinedText: string): "anime" | "donghua_3d" | "amv_music" {
  const ct = String(contentType || "").toLowerCase();
  if (ct === "donghua_3d" || ct === "donghua_edit" || DONGHUA_3D_BUCKET_RE.test(combinedText) || /\b3d\s*animation\b/i.test(combinedText)) {
    return "donghua_3d";
  }
  if (ct === "amv" || ct === "phonk_edit" || ct === "music_edit" || ct === "mad_edit" || AMV_MUSIC_BUCKET_RE.test(combinedText)) {
    return "amv_music";
  }
  return "anime";
}

function classifyFanMadeAnimeVideo(meta: {
  title: string;
  description: string;
  channelTitle: string;
  tags?: string[];
  categoryId?: string;
  durationSeconds?: number;
  isVertical?: boolean;
  defaultContentType?: string;
}): FanClassification {
  const title = String(meta.title || "").trim();
  const description = String(meta.description || "").trim();
  const channelTitle = String(meta.channelTitle || "").trim();
  const tags = Array.isArray(meta.tags) ? meta.tags.map((t) => String(t).trim()).filter(Boolean) : [];
  const tagsText = tags.join(" ");
  const duration = Number(meta.durationSeconds || 0);

  if (meta.categoryId === "25") {
    return { status: "rejected_official", score: 0, contentType: "uncertain", reason: "news_category" };
  }
  if (OFFICIAL_CHANNEL_RE.test(channelTitle)) {
    return { status: "rejected_official", score: 0, contentType: "uncertain", reason: "official_channel" };
  }

  const combined = `${title}\n${description}\n${tagsText}`;
  if (OFFICIAL_CONTENT_RE.test(combined) || SPAM_NOISE_RE.test(combined)) {
    return { status: "rejected_official", score: 0, contentType: "uncertain", reason: "official_or_excluded_content" };
  }

  // Generic episode uploads without any editing provenance are uncertain/non-edit
  if (duration > 180 || (duration > 0 && duration < 5)) {
    return { status: "uncertain", score: 0, contentType: "uncertain", reason: "duration_out_of_range" };
  }

  let score = 0;
  let craftHits = 0;
  let detectedType = meta.defaultContentType || "anime_edit";

  for (const sig of FAN_CRAFT_SIGNALS) {
    if (sig.re.test(combined)) {
      score += 3;
      craftHits++;
      detectedType = sig.type;
    }
  }

  for (const sig of FAN_STYLE_SIGNALS) {
    if (sig.re.test(combined)) {
      score += 2;
      craftHits++;
      if (!meta.defaultContentType || sig.type === "donghua_edit") {
        detectedType = sig.type;
      }
    }
  }

  // Re-prioritize Donghua detection cleanly across title/desc/tags
  if (/\bdonghua\b|国漫|國漫|cultivation\s*edit|btth|soul\s*land/i.test(combined)) {
    detectedType = "donghua_edit";
  } else if (/\bphonk\b/i.test(combined)) {
    detectedType = "phonk_edit";
  }

  if (CREATOR_CHANNEL_RE.test(channelTitle)) {
    score += 2;
  }

  const hasAnimeContext = ANIME_CONTEXT_RE.test(`${combined} ${channelTitle}`);
  if (hasAnimeContext) {
    score += 2;
  }

  if (meta.isVertical === true || /#shorts?\b/i.test(combined) || (duration >= 6 && duration <= 65)) {
    score += 1;
  }

  // Must prove BOTH anime/donghua context AND genuine fan-creation/edit signals, with score >= 5
  if (!hasAnimeContext || craftHits === 0 || score < 5) {
    return {
      status: "uncertain",
      score,
      contentType: "uncertain",
      reason: !hasAnimeContext ? "missing_anime_context" : craftHits === 0 ? "no_fan_craft_signal" : "low_confidence",
    };
  }

  return {
    status: "verified_fan",
    score,
    contentType: detectedType,
    reason: "verified",
  };
}

function jsonResp(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function parseIsoDurationSeconds(iso: string | null | undefined): number {
  const m = String(iso || "").match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

function parseYouTubeError(statusCode: number, rawBody: string): {
  reason: string;
  message: string;
  isQuota: boolean;
} {
  let reason = "";
  let message = "";
  try {
    const parsed = JSON.parse(rawBody);
    reason = String(parsed?.error?.errors?.[0]?.reason || parsed?.error?.status || "").trim();
    message = String(parsed?.error?.message || "").trim();
  } catch {
    message = rawBody.slice(0, 220);
  }
  const combined = `${reason} ${message}`;
  const isQuota =
    statusCode === 429 ||
    /quotaExceeded|dailyLimitExceeded|rateLimitExceeded|userRateLimitExceeded/i.test(combined);
  return {
    reason: reason || `http_${statusCode}`,
    message: message || `YouTube Data API returned HTTP ${statusCode}`,
    isQuota,
  };
}

async function fetchWithRetry(url: string, init: RequestInit = {}, retries = 1): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, init);
      if (resp.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
      return resp;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Network request failed");
}

function selectMixedFanQueries(queriesPerRun: number, availableCount: number): DiscoveryQuery[] {
  const chosen: DiscoveryQuery[] = [];
  const usedQ = new Set<string>();
  const slotSeed = Math.floor(Date.now() / (3 * 60 * 60 * 1000));

  const pushUnique = (q: DiscoveryQuery) => {
    if (!q || usedQ.has(q.q)) return;
    usedQ.add(q.q);
    chosen.push(q);
  };

  // Guarantee variety across distinct fan creation styles on every discovery pass
  if (availableCount < MIN_HEALTHY_POOL) {
    const priorityTypes = [
      "anime_edit",
      "donghua_edit",
      "amv",
      "velocity_edit",
      "phonk_edit",
      "fight_edit",
      "emotional_edit",
      "aesthetic_edit",
      "character_edit",
      "mad_edit",
    ];
    for (const cType of priorityTypes) {
      if (chosen.length >= queriesPerRun) break;
      const matches = UNIFIED_FAN_QUERIES.filter((q) => q.contentType === cType && !usedQ.has(q.q));
      if (matches.length > 0) {
        pushUnique(matches[slotSeed % matches.length]);
      }
    }
  }

  // Rotate remaining slots across the full fan-content query matrix
  for (let i = 0; i < UNIFIED_FAN_QUERIES.length && chosen.length < queriesPerRun; i++) {
    const idx = (slotSeed * 5 + i * 3) % UNIFIED_FAN_QUERIES.length;
    pushUnique(UNIFIED_FAN_QUERIES[idx]);
  }

  return chosen.slice(0, queriesPerRun);
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResp({ ok: false, code: "method_not_allowed", error: "Method not allowed. Use POST." }, 405);
  }

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const supabaseAnonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? "").trim();
  const supabaseServiceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const cronSecret = (Deno.env.get("CRON_SECRET") ?? "").trim();
  const ytKey = (Deno.env.get("YOUTUBE_API_KEY") ?? "").trim();

  if (!supabaseUrl || !supabaseServiceKey) {
    return jsonResp(
      {
        ok: false,
        code: "server_misconfigured",
        error: "Supabase Edge Function environment is incomplete.",
      },
      500
    );
  }

  if (!ytKey) {
    return jsonResp(
      {
        ok: false,
        code: "youtube_api_key_missing",
        error: "Server secret YOUTUBE_API_KEY is not configured in Supabase Edge Function Secrets.",
      },
      503
    );
  }

  let body: { force?: boolean; queriesPerRun?: number } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const authHeader = (req.headers.get("Authorization") ?? "").trim();
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const providedCronSecret = (req.headers.get("x-cron-secret") ?? "").trim();

  const authorizedByServiceRole = timingSafeEqual(bearerToken, supabaseServiceKey);
  const authorizedByCronSecret =
    Boolean(cronSecret) && timingSafeEqual(providedCronSecret, cronSecret);

  const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let userId: string | null = null;
  let isAdmin = false;

  if (!authorizedByServiceRole && !authorizedByCronSecret && bearerToken && supabaseAnonKey) {
    try {
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${bearerToken}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: userData, error: userErr } = await userClient.auth.getUser();
      if (!userErr && userData?.user?.id) {
        userId = userData.user.id;
        const [{ data: prof }, { data: cm }] = await Promise.all([
          adminClient.from("profiles").select("role").eq("id", userId).maybeSingle(),
          adminClient.from("community_members").select("role").eq("user_id", userId).maybeSingle(),
        ]);
        isAdmin =
          String(prof?.role || "").toLowerCase() === "admin" ||
          String(cm?.role || "").toLowerCase() === "admin";
      }
    } catch {
      userId = null;
      isAdmin = false;
    }
  }

  const isPrivileged = authorizedByServiceRole || authorizedByCronSecret || isAdmin;

  try {
    // 1. Inspect existing verified pool & IDs to avoid re-fetching or duplicating videos
    const { data: existingRows, error: existErr } = await adminClient
      .from("feed_reels")
      .select("youtube_id, discovered_at, is_available, verification_status")
      .order("discovered_at", { ascending: false })
      .limit(1200);

    if (existErr) {
      throw new Error(`Failed reading existing reels pool: ${existErr.message}`);
    }

    const existingIds = new Set<string>();
    let availableCount = 0;
    let latestDiscoveredMs = 0;

    for (const row of existingRows ?? []) {
      if (row?.youtube_id) existingIds.add(String(row.youtube_id));
      if (row?.is_available && (row?.verification_status ?? "verified_fan") === "verified_fan") {
        availableCount++;
        const ts = row.discovered_at ? Date.parse(String(row.discovered_at)) : 0;
        if (Number.isFinite(ts) && ts > latestDiscoveredMs) {
          latestDiscoveredMs = ts;
        }
      }
    }

    const needsBootstrap = availableCount < MIN_HEALTHY_POOL;

    if (!isPrivileged && !userId && !needsBootstrap) {
      return jsonResp({
        ok: true,
        code: "fresh",
        status: "fresh",
        total_available: availableCount,
        verified_upserted: 0,
      });
    }

    const poolAgeMs = latestDiscoveredMs > 0 ? Date.now() - latestDiscoveredMs : Infinity;
    const wantsForce = Boolean(body?.force) && (isPrivileged || needsBootstrap);

    if (!wantsForce && availableCount >= MIN_HEALTHY_POOL && poolAgeMs < AUTO_REFRESH_INTERVAL_MS) {
      return jsonResp({
        ok: true,
        code: "fresh",
        status: "fresh",
        total_available: availableCount,
        next_refresh_in_minutes: Math.max(
          1,
          Math.ceil((AUTO_REFRESH_INTERVAL_MS - poolAgeMs) / 60000)
        ),
        verified_upserted: 0,
      });
    }

    // Check DB-backed cooldown via feed_discovery_logs to protect YouTube Data API quota
    let recentLogTs = 0;
    let recentLogQuota = false;
    try {
      const { data: lastLog } = await adminClient
        .from("feed_discovery_logs")
        .select("started_at, status, quota_exhausted")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lastLog?.started_at) {
        recentLogTs = Date.parse(String(lastLog.started_at)) || 0;
        recentLogQuota = Boolean(lastLog.quota_exhausted);
      }
    } catch {
      // Safe when logs table isn't initialized
    }

    const cooldownWindowMs = isPrivileged ? ADMIN_COOLDOWN_MS : GUEST_OR_USER_COOLDOWN_MS;
    if (!authorizedByServiceRole && !authorizedByCronSecret && recentLogTs > 0) {
      const elapsed = Date.now() - recentLogTs;
      if (recentLogQuota && elapsed < 15 * 60 * 1000 && !isAdmin) {
        return jsonResp(
          {
            ok: false,
            code: "quota_exceeded",
            quota_exhausted: true,
            total_available: availableCount,
            error: "YouTube Data API daily quota was reached recently. Please try again later.",
          },
          429
        );
      }
      if (elapsed < cooldownWindowMs) {
        return jsonResp({
          ok: true,
          code: "cooldown_fresh",
          status: "fresh",
          total_available: availableCount,
          retry_after_seconds: Math.ceil((cooldownWindowMs - elapsed) / 1000),
          verified_upserted: 0,
        });
      }
    }

    // 2. Select diverse unified queries across all fan-made edit styles
    const defaultQueries = availableCount < MIN_HEALTHY_POOL ? 8 : 6;
    const requestedQueries = Number(body?.queriesPerRun) || defaultQueries;
    const queriesPerRun = Math.min(Math.max(requestedQueries, 1), isPrivileged ? 12 : 8);
    const selectedQueries = selectMixedFanQueries(queriesPerRun, availableCount);

    // 3. Query YouTube Data API v3 (embeddable short-form videos)
    const candidateMap = new Map<
      string,
      { youtube_id: string; defaultContentType: string; language: string; source_query: string }
    >();
    let quotaExhausted = false;
    let searchErrors = 0;
    let lastYtErrorReason = "";
    let lastYtErrorMessage = "";

    for (const item of selectedQueries) {
      if (quotaExhausted) break;
      try {
        const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
        searchUrl.searchParams.set("part", "snippet");
        searchUrl.searchParams.set("type", "video");
        searchUrl.searchParams.set("videoEmbeddable", "true");
        searchUrl.searchParams.set("videoDuration", "short");
        searchUrl.searchParams.set("safeSearch", "moderate");
        searchUrl.searchParams.set("maxResults", "15");
        searchUrl.searchParams.set("order", item.order);
        searchUrl.searchParams.set("q", item.q);
        searchUrl.searchParams.set("key", ytKey);

        const resp = await fetchWithRetry(
          searchUrl.toString(),
          { headers: { Accept: "application/json" } },
          1
        );
        if (!resp.ok) {
          const errBody = await resp.text().catch(() => "");
          const parsedErr = parseYouTubeError(resp.status, errBody);
          lastYtErrorReason = parsedErr.reason;
          lastYtErrorMessage = parsedErr.message;
          if (parsedErr.isQuota) {
            quotaExhausted = true;
            break;
          }
          searchErrors++;
          continue;
        }
        const data = await resp.json();
        const items = Array.isArray(data?.items) ? data.items : [];
        for (const entry of items) {
          const vid = String(entry?.id?.videoId || "").trim();
          const quickChannel = String(entry?.snippet?.channelTitle || "");
          if (
            !YT_ID_RE.test(vid) ||
            existingIds.has(vid) ||
            candidateMap.has(vid) ||
            OFFICIAL_CHANNEL_RE.test(quickChannel)
          ) {
            continue;
          }
          candidateMap.set(vid, {
            youtube_id: vid,
            defaultContentType: item.contentType,
            language: item.language,
            source_query: item.q,
          });
        }
      } catch (err) {
        searchErrors++;
        lastYtErrorReason = "network_error";
        lastYtErrorMessage = err instanceof Error ? err.message : "Network request failed";
      }
    }

    // 4. Batch validate full video details + strict fan-made classification
    const candidateIds = Array.from(candidateMap.keys());
    const verifiedRows: Array<Record<string, unknown>> = [];
    const seenVerifiedIds = new Set<string>();
    const nowIso = new Date().toISOString();
    let rejectedOfficialCount = 0;
    let rejectedUncertainCount = 0;

    if (candidateIds.length > 0) {
      for (let i = 0; i < candidateIds.length && !quotaExhausted; i += 50) {
        const batch = candidateIds.slice(i, i + 50);
        try {
          const detailsUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
          detailsUrl.searchParams.set("part", "snippet,contentDetails,status,statistics");
          detailsUrl.searchParams.set("id", batch.join(","));
          detailsUrl.searchParams.set("key", ytKey);

          const resp = await fetchWithRetry(
            detailsUrl.toString(),
            { headers: { Accept: "application/json" } },
            1
          );
          if (!resp.ok) {
            const errBody = await resp.text().catch(() => "");
            const parsedErr = parseYouTubeError(resp.status, errBody);
            lastYtErrorReason = parsedErr.reason;
            lastYtErrorMessage = parsedErr.message;
            if (parsedErr.isQuota) {
              quotaExhausted = true;
              break;
            }
            continue;
          }

          const data = await resp.json();
          const videos = Array.isArray(data?.items) ? data.items : [];
          for (const v of videos) {
            const vid = String(v?.id || "").trim();
            if (!YT_ID_RE.test(vid) || seenVerifiedIds.has(vid) || existingIds.has(vid)) continue;

            const st = v?.status ?? {};
            const sn = v?.snippet ?? {};
            const cd = v?.contentDetails ?? {};

            if (
              st.embeddable !== true ||
              st.privacyStatus !== "public" ||
              (st.uploadStatus && st.uploadStatus !== "processed")
            ) {
              continue;
            }
            if (sn.liveBroadcastContent && sn.liveBroadcastContent !== "none") continue;
            if (cd?.contentRating?.ytRating) continue;

            const blockedRegions = cd?.regionRestriction?.blocked;
            if (Array.isArray(blockedRegions) && blockedRegions.length > 20) continue;
            const allowedRegions = cd?.regionRestriction?.allowed;
            if (Array.isArray(allowedRegions) && allowedRegions.length === 0) continue;

            const durationSec = parseIsoDurationSeconds(cd.duration);
            if (durationSec < 5 || durationSec > 180) continue;

            const meta = candidateMap.get(vid) ?? {
              defaultContentType: "anime_edit",
              language: "en",
              source_query: "",
            };

            const rawTitle = String(sn.title || "").trim();
            const rawDesc = String(sn.description || "").trim();
            const rawChannel = String(sn.channelTitle || "").trim();
            const tags = Array.isArray(sn.tags) ? sn.tags.map(String) : [];

            const thumbObj = sn?.thumbnails?.maxres || sn?.thumbnails?.high || sn?.thumbnails?.medium || sn?.thumbnails?.default;
            const thumbW = Number(thumbObj?.width || 0);
            const thumbH = Number(thumbObj?.height || 0);
            const isVertical =
              (thumbH > thumbW && thumbW > 0) ||
              /#shorts?\b/i.test(`${rawTitle} ${rawDesc} ${tags.join(" ")}`) ||
              durationSec <= 60;

            const classification = classifyFanMadeAnimeVideo({
              title: rawTitle,
              description: rawDesc,
              channelTitle: rawChannel,
              tags,
              categoryId: String(sn.categoryId || ""),
              durationSeconds: durationSec,
              isVertical,
              defaultContentType: meta.defaultContentType,
            });

            if (classification.status === "rejected_official") {
              rejectedOfficialCount++;
              continue;
            }
            if (classification.status !== "verified_fan") {
              rejectedUncertainCount++;
              continue;
            }

            const thumb =
              thumbObj?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;

            seenVerifiedIds.add(vid);
            verifiedRows.push({
              youtube_id: vid,
              embed_url: `https://www.youtube.com/embed/${vid}`,
              source: "youtube",
              title: rawTitle.slice(0, 240),
              channel_title: (rawChannel || "Creator").slice(0, 140),
              channel_id: String(sn.channelId || "").trim().slice(0, 80),
              thumbnail_url: String(thumb).replace(/^http:\/\//i, "https://"),
              content_type: classification.contentType,
              distribution_bucket: resolveDistributionBucket(
                classification.contentType,
                `${rawTitle} ${rawDesc} ${tags.join(" ")}`
              ),
              category: ["anime_edit", "donghua_edit", "amv", "music_edit", "phonk_edit"].includes(classification.contentType)
                ? classification.contentType
                : "anime_edit",
              verification_status: "verified_fan",
              fan_confidence_score: classification.score,
              is_vertical: isVertical,
              language: meta.language,
              duration_seconds: durationSec,
              source_query: meta.source_query,
              published_at: sn.publishedAt || null,
              discovered_at: nowIso,
              last_verified_at: nowIso,
              is_available: true,
              unavailable_reports: 0,
            });
          }
        } catch (err) {
          lastYtErrorReason = "network_error";
          lastYtErrorMessage = err instanceof Error ? err.message : "Network error during video validation";
        }
      }
    }

    // 5. Store verified fan-made metadata & prune rolling pool
    let upserted = 0;
    if (verifiedRows.length > 0) {
      const { error: upsertErr } = await adminClient
        .from("feed_reels")
        .upsert(verifiedRows, { onConflict: "youtube_id" });
      if (upsertErr) {
        throw new Error(`Failed saving verified fan reels: ${upsertErr.message}`);
      }
      upserted = verifiedRows.length;
    }

    let pruned = 0;
    try {
      const { data: pruneData } = await adminClient.rpc("prune_feed_reels_pool", {
        p_max_pool: REELS_POOL_LIMIT,
      });
      pruned = Number(pruneData || 0);
    } catch {
      pruned = 0;
    }

    const resultCode =
      quotaExhausted && upserted === 0
        ? "quota_exceeded"
        : searchErrors > 0 && upserted === 0
          ? "youtube_api_error"
          : availableCount === 0 && upserted > 0
            ? "initialized"
            : upserted > 0
              ? "synced"
              : "empty_results";

    try {
      await adminClient.from("feed_discovery_logs").insert({
        trigger_source: isCronSecret(authorizedByCronSecret, authorizedByServiceRole)
          ? "cron"
          : wantsForce
            ? "manual"
            : "auto",
        triggered_by: userId,
        category: "unified",
        status: resultCode,
        queries_run: selectedQueries.length,
        candidates_found: candidateIds.length,
        verified_upserted: upserted,
        quota_exhausted: quotaExhausted,
        error_detail: lastYtErrorMessage ? `${lastYtErrorReason}: ${lastYtErrorMessage}`.slice(0, 300) : null,
      });
    } catch {
      // Ignore logging errors if table not yet present
    }

    if (resultCode === "quota_exceeded") {
      return jsonResp(
        {
          ok: false,
          code: "quota_exceeded",
          status: "quota_exceeded",
          quota_exhausted: true,
          yt_reason: lastYtErrorReason || "quotaExceeded",
          error: lastYtErrorMessage || "YouTube Data API daily quota exceeded. Try again later.",
          queries_run: selectedQueries.length,
          candidates_found: candidateIds.length,
          verified_upserted: upserted,
          total_available: availableCount + upserted,
        },
        429
      );
    }

    if (resultCode === "youtube_api_error") {
      return jsonResp(
        {
          ok: false,
          code: "youtube_api_error",
          status: "youtube_api_error",
          yt_reason: lastYtErrorReason,
          error: lastYtErrorMessage || "YouTube Data API rejected the discovery request.",
          queries_run: selectedQueries.length,
          candidates_found: candidateIds.length,
          verified_upserted: 0,
          total_available: availableCount,
        },
        502
      );
    }

    return jsonResp({
      ok: true,
      code: resultCode,
      status: resultCode,
      queries_run: selectedQueries.length,
      candidates_found: candidateIds.length,
      verified_upserted: upserted,
      rejected_official: rejectedOfficialCount,
      rejected_uncertain: rejectedUncertainCount,
      pruned,
      total_available: availableCount + upserted,
      quota_exhausted: quotaExhausted,
      search_errors: searchErrors,
    });
  } catch (err) {
    console.error("[feed-reels-discovery] Error:", err instanceof Error ? err.message : String(err));
    return jsonResp(
      {
        ok: false,
        code: "discovery_failed",
        error: err instanceof Error ? err.message : "Reels discovery failed.",
      },
      500
    );
  }
});

function isCronSecret(byCron: boolean, byService: boolean): boolean {
  return byCron || byService;
}
