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
// Only 1 secret to set in Supabase Dashboard -> Edge Functions -> Secrets:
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
const GUEST_OR_USER_COOLDOWN_MS = 180 * 1000; // 3 minutes protection against quota spam
const ADMIN_COOLDOWN_MS = 15 * 1000;

const ALLOWED_CATEGORIES = new Set([
  "all",
  "anime_edit",
  "donghua_edit",
  "amv",
  "music_edit",
  "phonk_edit",
  "recent",
  "classic",
  "popular",
  "multilingual",
]);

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
  { q: "anime cinema edit transition #shorts", category: "anime_edit", language: "en", order: "relevance" },
  // Donghua edits
  { q: "donghua edit #shorts", category: "donghua_edit", language: "zh", order: "relevance" },
  { q: "chinese anime donghua cultivation edit #shorts", category: "donghua_edit", language: "zh", order: "date" },
  { q: "国漫 剪辑 #shorts", category: "donghua_edit", language: "zh", order: "relevance" },
  { q: "battle through the heavens soul land donghua edit #shorts", category: "donghua_edit", language: "zh", order: "viewCount" },
  // AMVs & Anime Music Edits
  { q: "anime amv short edit #shorts", category: "amv", language: "en", order: "relevance" },
  { q: "best anime amv flow edit #shorts", category: "amv", language: "en", order: "viewCount" },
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

function isLikelyRelevantAnimeReel(
  title: string,
  description: string,
  categoryId: string | undefined,
  queryCategory: string
): boolean {
  // Reject obvious News & Politics broadcasts
  if (categoryId === "25") return false;
  const hay = `${title} ${description}`.toLowerCase();
  // Reject clickbait gambling/casino/crypto spam
  if (/\b(casino|gambling|betting|crypto\s*signal|forex\s*bot|free\s*robux)\b/i.test(hay)) {
    return false;
  }
  // All discovery queries are anime/donghua/AMV/phonk scoped; avoid over-filtering valid short titles
  if (queryCategory === "multilingual") return true;
  return true;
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

function selectQueriesForRun(
  targetCategory: string,
  availableCount: number,
  queriesPerRun: number
): DiscoveryQuery[] {
  const chosen: DiscoveryQuery[] = [];
  const usedQ = new Set<string>();

  const pushUnique = (q: DiscoveryQuery) => {
    if (!q || usedQ.has(q.q)) return;
    usedQ.add(q.q);
    chosen.push(q);
  };

  if (targetCategory !== "all") {
    const matching = REELS_DISCOVERY_QUERIES.filter((q) => q.category === targetCategory);
    for (const q of matching) {
      if (chosen.length >= queriesPerRun) break;
      pushUnique(q);
    }
  }

  // On initial empty/low pool, guarantee at least 1 query from each major category
  if (availableCount < MIN_HEALTHY_POOL) {
    const coreCats = [
      "anime_edit",
      "donghua_edit",
      "amv",
      "music_edit",
      "phonk_edit",
      "recent",
      "classic",
      "multilingual",
      "popular",
    ];
    for (const cat of coreCats) {
      if (chosen.length >= queriesPerRun) break;
      const candidate = REELS_DISCOVERY_QUERIES.find((q) => q.category === cat && !usedQ.has(q.q));
      if (candidate) pushUnique(candidate);
    }
  }

  const slotIndex = Math.floor(Date.now() / AUTO_REFRESH_INTERVAL_MS);
  for (let i = 0; i < REELS_DISCOVERY_QUERIES.length && chosen.length < queriesPerRun; i++) {
    const idx = (slotIndex * queriesPerRun + i) % REELS_DISCOVERY_QUERIES.length;
    pushUnique(REELS_DISCOVERY_QUERIES[idx]);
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
    return jsonResp({
      ok: false,
      code: "server_misconfigured",
      error: "Supabase Edge Function environment is incomplete.",
    }, 500);
  }

  let body: { force?: boolean; queriesPerRun?: number; category?: string } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const rawCategory = String(body?.category || "all").trim().toLowerCase();
  const targetCategory = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : "all";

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
    // 1. Check pool & category state + existing youtube_ids to prevent duplicates and protect quota
    const { data: existingRows, error: existErr } = await adminClient
      .from("feed_reels")
      .select("youtube_id, category, discovered_at, is_available")
      .order("discovered_at", { ascending: false })
      .limit(1000);

    if (existErr) {
      throw new Error(`Failed reading existing reels: ${existErr.message}`);
    }

    const existingIds = new Set<string>();
    let availableCount = 0;
    let categoryAvailableCount = 0;
    let latestDiscoveredMs = 0;

    for (const row of existingRows ?? []) {
      if (row?.youtube_id) existingIds.add(String(row.youtube_id));
      if (row?.is_available) {
        availableCount++;
        if (targetCategory === "all" || row.category === targetCategory) {
          categoryAvailableCount++;
        }
        const ts = row.discovered_at ? Date.parse(String(row.discovered_at)) : 0;
        if (Number.isFinite(ts) && ts > latestDiscoveredMs) {
          latestDiscoveredMs = ts;
        }
      }
    }

    const needsBootstrap =
      availableCount === 0 || (targetCategory !== "all" && categoryAvailableCount === 0);

    // Guests can only trigger cold-start bootstrap (empty pool / empty category), never arbitrary syncs
    if (!isPrivileged && !userId && !needsBootstrap) {
      return jsonResp({
        ok: true,
        code: "fresh",
        status: "fresh",
        total_available: availableCount,
        category_available: categoryAvailableCount,
        verified_upserted: 0,
      });
    }

    const poolAgeMs = latestDiscoveredMs > 0 ? Date.now() - latestDiscoveredMs : Infinity;
    const allowCategoryFetch = targetCategory !== "all" && categoryAvailableCount < 6;
    const wantsForce = Boolean(body?.force) && (isPrivileged || needsBootstrap || allowCategoryFetch);

    if (
      !wantsForce &&
      availableCount >= MIN_HEALTHY_POOL &&
      !allowCategoryFetch &&
      poolAgeMs < AUTO_REFRESH_INTERVAL_MS
    ) {
      return jsonResp({
        ok: true,
        code: "fresh",
        status: "fresh",
        total_available: availableCount,
        category_available: categoryAvailableCount,
        next_refresh_in_minutes: Math.max(
          1,
          Math.ceil((AUTO_REFRESH_INTERVAL_MS - poolAgeMs) / 60000)
        ),
        verified_upserted: 0,
      });
    }

    // Check DB-backed cooldown via feed_discovery_logs so repeated retries cannot exhaust YT quota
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
      // Ignore if table not migrated yet; function still operates safely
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
          category_available: categoryAvailableCount,
          retry_after_seconds: Math.ceil((cooldownWindowMs - elapsed) / 1000),
          verified_upserted: 0,
        });
      }
    }

    // 2. Select diverse / category-targeted queries
    const defaultQueries = availableCount < MIN_HEALTHY_POOL ? 8 : targetCategory !== "all" ? 4 : 6;
    const requestedQueries = Number(body?.queriesPerRun) || defaultQueries;
    const queriesPerRun = Math.min(Math.max(requestedQueries, 1), isPrivileged ? 12 : 8);
    const selectedQueries = selectQueriesForRun(targetCategory, availableCount, queriesPerRun);

    // 3. Query YouTube Data API v3 (embeddable short videos only)
    const candidateMap = new Map<
      string,
      { youtube_id: string; category: string; language: string; source_query: string }
    >();
    let quotaExhausted = false;
    let searchErrors = 0;
    let lastYtErrorReason = "";
    let lastYtErrorMessage = "";

    if (ytKey) {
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
            if (!YT_ID_RE.test(vid) || existingIds.has(vid) || candidateMap.has(vid)) continue;
            candidateMap.set(vid, {
              youtube_id: vid,
              category: item.category,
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
    }

    // 4. Batch validate embeddability, public status, age-rating, region blocks & duration (6s..180s)
    const candidateIds = Array.from(candidateMap.keys());
    const verifiedRows: Array<Record<string, unknown>> = [];
    const seenVerifiedIds = new Set<string>();
    const nowIso = new Date().toISOString();

    if (ytKey && candidateIds.length > 0) {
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
            if (durationSec < 6 || durationSec > 180) continue;

            const meta = candidateMap.get(vid) ?? {
              category: targetCategory !== "all" ? targetCategory : "anime_edit",
              language: "en",
              source_query: "",
            };

            const rawTitle = String(sn.title || "Anime Edit").trim();
            if (!rawTitle || !isLikelyRelevantAnimeReel(rawTitle, String(sn.description || ""), sn.categoryId, meta.category)) {
              continue;
            }

            const thumb =
              sn?.thumbnails?.high?.url ||
              sn?.thumbnails?.medium?.url ||
              sn?.thumbnails?.default?.url ||
              `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;

            seenVerifiedIds.add(vid);
            verifiedRows.push({
              youtube_id: vid,
              title: rawTitle.slice(0, 240),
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
        } catch (err) {
          lastYtErrorReason = "network_error";
          lastYtErrorMessage = err instanceof Error ? err.message : "Network error during video validation";
        }
      }
    }

    // Public zero-API-key fallback via AniList GraphQL + YouTube oEmbed
    if (verifiedRows.length === 0) {
      const publicQueries = [
        { category: "anime_edit", sort: ["TRENDING_DESC"], genre: "Action", country: undefined, format: undefined },
        { category: "donghua_edit", sort: ["POPULARITY_DESC"], genre: undefined, country: "CN", format: undefined },
        { category: "amv", sort: ["POPULARITY_DESC"], genre: undefined, country: undefined, format: "MUSIC" },
        { category: "popular", sort: ["POPULARITY_DESC"], genre: undefined, country: undefined, format: undefined },
      ];
      const chosenPub = targetCategory === "all"
        ? publicQueries
        : publicQueries.filter((p) => p.category === targetCategory).concat(publicQueries.slice(0, 1));

      for (const pq of chosenPub) {
        try {
          const gqlResp = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              query: `query ($sort: [MediaSort], $country: CountryCode, $format: MediaFormat, $genre: String) {
                Page(page: 1, perPage: 15) {
                  media(type: ANIME, isAdult: false, sort: $sort, countryOfOrigin: $country, format: $format, genre: $genre) {
                    countryOfOrigin
                    format
                    title { romaji english }
                    trailer { id site thumbnail }
                  }
                }
              }`,
              variables: { sort: pq.sort, country: pq.country, format: pq.format, genre: pq.genre },
            }),
          });
          if (!gqlResp.ok) continue;
          const gqlData = await gqlResp.json();
          const mediaList = Array.isArray(gqlData?.data?.Page?.media) ? gqlData.data.Page.media : [];
          for (const m of mediaList) {
            if (String(m?.trailer?.site || "").toLowerCase() !== "youtube") continue;
            const vid = String(m?.trailer?.id || "").trim();
            if (!YT_ID_RE.test(vid) || existingIds.has(vid) || seenVerifiedIds.has(vid)) continue;
            const oeResp = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`);
            if (!oeResp.ok) continue;
            const oe = await oeResp.json().catch(() => null);
            const rawTitle = String(oe?.title || m?.title?.english || m?.title?.romaji || "Anime Reel").trim();
            seenVerifiedIds.add(vid);
            verifiedRows.push({
              youtube_id: vid,
              title: rawTitle.slice(0, 240),
              channel_title: String(oe?.author_name || "YouTube").trim().slice(0, 140),
              channel_id: "",
              thumbnail_url: String(oe?.thumbnail_url || m?.trailer?.thumbnail || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`).replace(/^http:\/\//i, "https://"),
              category: targetCategory !== "all" ? targetCategory : pq.category,
              language: m?.countryOfOrigin === "CN" ? "zh" : "en",
              duration_seconds: null,
              source_query: "anilist_public_oembed",
              published_at: null,
              discovered_at: nowIso,
              last_verified_at: nowIso,
              is_available: true,
              unavailable_reports: 0,
            });
            if (verifiedRows.length >= 20) break;
          }
        } catch {
          // Continue to next public category batch
        }
        if (verifiedRows.length >= 20) break;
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

    // Audit log (best-effort)
    try {
      await adminClient.from("feed_discovery_logs").insert({
        trigger_source: isCronSecret(authorizedByCronSecret, authorizedByServiceRole)
          ? "cron"
          : wantsForce
            ? "manual"
            : "auto",
        triggered_by: userId,
        category: targetCategory,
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
      category: targetCategory,
      queries_run: selectedQueries.length,
      candidates_found: candidateIds.length,
      verified_upserted: upserted,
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
