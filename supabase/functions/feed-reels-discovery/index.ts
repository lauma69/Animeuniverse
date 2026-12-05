// ============================================================================
// ANIME UNIVERSE — Supabase Edge Function: feed-reels-discovery
// Discovers verified, embeddable anime/donghua/AMV/phonk/multilingual short
// videos via YouTube Data API v3 (public API key, no user OAuth needed) and
// maintains a rolling ~500-video pool in public.feed_reels.
//
// Built-in Supabase secrets used automatically (NO manual setup needed):
//   - SUPABASE_URL
//   - SUPABASE_ANON_KEY
//   - SUPABASE_SERVICE_ROLE_KEY
//
// Only 1 secret to set in Supabase Dashboard → Edge Functions → Secrets:
//   - YOUTUBE_API_KEY (free Google Cloud YouTube Data API v3 key)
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
const AUTO_REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000; // Twice daily (12 hours)
const MIN_HEALTHY_POOL = 30;

interface DiscoveryQuery {
  q: string;
  category: string;
  language: string;
  order: "relevance" | "date" | "viewCount";
}

const REELS_DISCOVERY_QUERIES: DiscoveryQuery[] = [
  // Anime edits & general shorts
  { q: "anime edit #shorts", category: "anime_edit", language: "en", order: "relevance" },
  { q: "anime twixtor edit #shorts", category: "anime_edit", language: "en", order: "date" },
  { q: "anime badass edit 4k #shorts", category: "anime_edit", language: "en", order: "viewCount" },
  // Donghua edits
  { q: "donghua edit #shorts", category: "donghua_edit", language: "zh", order: "relevance" },
  { q: "chinese anime donghua cultivation edit #shorts", category: "donghua_edit", language: "zh", order: "date" },
  { q: "国漫 剪辑 #shorts", category: "donghua_edit", language: "zh", order: "relevance" },
  // AMVs & Anime Music Edits
  { q: "anime amv short edit #shorts", category: "amv", language: "en", order: "relevance" },
  { q: "anime music edit aesthetic #shorts", category: "music_edit", language: "en", order: "relevance" },
  { q: "anime typography music edit #shorts", category: "music_edit", language: "en", order: "date" },
  // Phonk edits
  { q: "anime phonk edit #shorts", category: "phonk_edit", language: "en", order: "relevance" },
  { q: "anime brazilian phonk edit #shorts", category: "phonk_edit", language: "en", order: "date" },
  // Multilingual anime edits (Japanese, Hindi, Korean, Spanish, Arabic)
  { q: "アニメ MAD 編集 #shorts", category: "multilingual", language: "ja", order: "relevance" },
  { q: "anime edit hindi song #shorts", category: "multilingual", language: "hi", order: "relevance" },
  { q: "애니 매드무비 편집 #shorts", category: "multilingual", language: "ko", order: "relevance" },
  { q: "anime edit español #shorts", category: "multilingual", language: "es", order: "relevance" },
  { q: "ايديت انمي #shorts", category: "multilingual", language: "ar", order: "relevance" },
  // Recent & seasonal anime edits
  { q: "new seasonal anime edit 2026 #shorts", category: "recent", language: "en", order: "date" },
  { q: "latest anime episode edit #shorts", category: "recent", language: "en", order: "date" },
  // Classic & retro anime edits
  { q: "90s retro anime aesthetic edit #shorts", category: "classic", language: "en", order: "relevance" },
  { q: "classic anime edit 2000s amv #shorts", category: "classic", language: "en", order: "viewCount" },
  // Popular & all-time anime edits
  { q: "best anime fight edit #shorts", category: "popular", language: "en", order: "viewCount" },
  { q: "viral anime edit emotional #shorts", category: "popular", language: "en", order: "viewCount" },
  { q: "anime sakuga animation edit #shorts", category: "popular", language: "ja", order: "relevance" },
  { q: "anime cinema edit transition #shorts", category: "anime_edit", language: "en", order: "relevance" },
];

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

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResp({ error: "Method not allowed. Use POST." }, 405);
  }

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const supabaseAnonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? "").trim();
  const supabaseServiceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const cronSecret = (Deno.env.get("CRON_SECRET") ?? "").trim();
  const ytKey = (Deno.env.get("YOUTUBE_API_KEY") ?? "").trim();

  if (!supabaseUrl || !supabaseServiceKey) {
    return jsonResp({ error: "Supabase Edge Function environment is incomplete." }, 500);
  }

  if (!ytKey) {
    const msg = "YOUTUBE_API_KEY is not configured in Supabase Edge Function Secrets.";
    return jsonResp(
      {
        ok: false,
        skipped: true,
        reason: msg,
        error: msg,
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
        const { data: prof } = await adminClient
          .from("profiles")
          .select("role")
          .eq("id", userId)
          .maybeSingle();
        isAdmin = prof?.role === "admin";
      }
    } catch {
      userId = null;
      isAdmin = false;
    }
  }

  const isPrivileged = authorizedByServiceRole || authorizedByCronSecret || isAdmin;
  if (!isPrivileged && !userId) {
    return jsonResp({ error: "Unauthorized" }, 401);
  }

  const forceRun = Boolean(body?.force) && isPrivileged;

  try {
    // 1. Check pool freshness & load existing youtube_ids to prevent duplicates and protect quota
    const { data: existingRows, error: existErr } = await adminClient
      .from("feed_reels")
      .select("youtube_id, discovered_at, is_available")
      .order("discovered_at", { ascending: false })
      .limit(1000);

    if (existErr) {
      throw new Error(`Failed reading existing reels: ${existErr.message}`);
    }

    const existingIds = new Set<string>();
    let availableCount = 0;
    let latestDiscoveredMs = 0;

    for (const row of existingRows ?? []) {
      if (row?.youtube_id) existingIds.add(String(row.youtube_id));
      if (row?.is_available) {
        availableCount++;
        const ts = row.discovered_at ? Date.parse(String(row.discovered_at)) : 0;
        if (Number.isFinite(ts) && ts > latestDiscoveredMs) {
          latestDiscoveredMs = ts;
        }
      }
    }

    const poolAgeMs = latestDiscoveredMs > 0 ? Date.now() - latestDiscoveredMs : Infinity;
    if (!forceRun && availableCount >= MIN_HEALTHY_POOL && poolAgeMs < AUTO_REFRESH_INTERVAL_MS) {
      return jsonResp({
        ok: true,
        status: "fresh",
        total_available: availableCount,
        next_refresh_in_minutes: Math.max(
          1,
          Math.ceil((AUTO_REFRESH_INTERVAL_MS - poolAgeMs) / 60000)
        ),
        verified_upserted: 0,
      });
    }

    // 2. Select diverse rotating queries (wider batch on initial empty pool, 6 queries twice daily)
    const defaultQueries = availableCount < MIN_HEALTHY_POOL ? 8 : 6;
    const requestedQueries = Number(body?.queriesPerRun) || defaultQueries;
    const queriesPerRun = Math.min(Math.max(requestedQueries, 1), isPrivileged ? 12 : 8);
    const slotIndex = Math.floor(Date.now() / AUTO_REFRESH_INTERVAL_MS);

    const selectedQueries: DiscoveryQuery[] = [];
    for (let i = 0; i < queriesPerRun; i++) {
      const idx = (slotIndex * queriesPerRun + i) % REELS_DISCOVERY_QUERIES.length;
      selectedQueries.push(REELS_DISCOVERY_QUERIES[idx]);
    }

    // 3. Query YouTube Data API v3 (public API key, embeddable short videos only)
    const candidateMap = new Map<
      string,
      { youtube_id: string; category: string; language: string; source_query: string }
    >();
    let quotaExhausted = false;
    let searchErrors = 0;

    for (const item of selectedQueries) {
      if (quotaExhausted) break;
      try {
        const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
        searchUrl.searchParams.set("part", "snippet");
        searchUrl.searchParams.set("type", "video");
        searchUrl.searchParams.set("videoEmbeddable", "true");
        searchUrl.searchParams.set("videoDuration", "short");
        searchUrl.searchParams.set("safeSearch", "moderate");
        searchUrl.searchParams.set("maxResults", "12");
        searchUrl.searchParams.set("order", item.order);
        searchUrl.searchParams.set("q", item.q);
        searchUrl.searchParams.set("key", ytKey);

        const resp = await fetchWithRetry(
          searchUrl.toString(),
          { headers: { Accept: "application/json" } },
          1
        );
        if (resp.status === 403 || resp.status === 429) {
          const errBody = await resp.text().catch(() => "");
          if (/quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(errBody)) {
            quotaExhausted = true;
            break;
          }
          searchErrors++;
          continue;
        }
        if (!resp.ok) {
          searchErrors++;
          continue;
        }
        const data = await resp.json();
        const items = Array.isArray(data?.items) ? data.items : [];
        for (const entry of items) {
          const vid = String(entry?.id?.videoId || "").trim();
          if (!YT_ID_RE.test(vid) || existingIds.has(vid) || candidateMap.has(vid)) continue;
          candidateMap.set(vid, {
            youtube_id: vid,
            category: item.category,
            language: item.language,
            source_query: item.q,
          });
        }
      } catch {
        searchErrors++;
      }
    }

    // 4. Batch validate embeddability, public status, age-rating, region blocks & duration (6s..180s)
    const candidateIds = Array.from(candidateMap.keys());
    const verifiedRows: Array<Record<string, unknown>> = [];
    const nowIso = new Date().toISOString();

    for (let i = 0; i < candidateIds.length && !quotaExhausted; i += 50) {
      const batch = candidateIds.slice(i, i + 50);
      try {
        const detailsUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
        detailsUrl.searchParams.set("part", "snippet,contentDetails,status");
        detailsUrl.searchParams.set("id", batch.join(","));
        detailsUrl.searchParams.set("key", ytKey);

        const resp = await fetchWithRetry(
          detailsUrl.toString(),
          { headers: { Accept: "application/json" } },
          1
        );
        if (resp.status === 403 || resp.status === 429) {
          quotaExhausted = true;
          break;
        }
        if (!resp.ok) continue;

        const data = await resp.json();
        const videos = Array.isArray(data?.items) ? data.items : [];
        for (const v of videos) {
          const vid = String(v?.id || "").trim();
          if (!YT_ID_RE.test(vid)) continue;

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
          if (Array.isArray(blockedRegions) && blockedRegions.length > 25) continue;

          const durationSec = parseIsoDurationSeconds(cd.duration);
          if (durationSec < 6 || durationSec > 180) continue;

          const meta = candidateMap.get(vid) ?? {
            category: "anime_edit",
            language: "en",
            source_query: "",
          };
          const thumb =
            sn?.thumbnails?.high?.url ||
            sn?.thumbnails?.medium?.url ||
            sn?.thumbnails?.default?.url ||
            `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;

          verifiedRows.push({
            youtube_id: vid,
            title: String(sn.title || "Anime Edit").trim().slice(0, 240),
            channel_title: String(sn.channelTitle || "YouTube").trim().slice(0, 140),
            channel_id: String(sn.channelId || "").trim().slice(0, 80),
            thumbnail_url: String(thumb).replace(/^http:\/\//i, "https://"),
            category: meta.category,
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
      } catch {
        // Continue with remaining batches
      }
    }

    // 5. Upsert verified reels into Supabase & prune rolling pool to ~500
    let upserted = 0;
    if (verifiedRows.length > 0) {
      const { error: upsertErr } = await adminClient
        .from("feed_reels")
        .upsert(verifiedRows, { onConflict: "youtube_id" });
      if (upsertErr) {
        throw new Error(`Failed saving discovered reels: ${upsertErr.message}`);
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

    return jsonResp({
      ok: true,
      status: "synced",
      queries_run: selectedQueries.length,
      candidates_found: candidateIds.length,
      verified_upserted: upserted,
      pruned,
      quota_exhausted: quotaExhausted,
      search_errors: searchErrors,
    });
  } catch (err) {
    console.error("[feed-reels-discovery] Error:", err instanceof Error ? err.message : String(err));
    return jsonResp(
      { ok: false, error: err instanceof Error ? err.message : "Reels discovery failed." },
      500
    );
  }
});
