// ============================================================================
// ANIME UNIVERSE — INTELLIGENT ANIME TASTE RECOMMENDATION ENGINE (WEB/PWA)
// Lightweight, zero-ML, AniList-powered 100-point scoring engine featuring:
//   - Hidden AniList MediaTag intelligence (IDF weighting, spoiler/rank filters,
//     tag pairs, genre × tag combinations) — never exposed as raw UI tags
//   - Behavioral + rating + favorite + recency + feedback taste profiling
//   - Genre combination learning & multi-anchor similar-anime intelligence
//   - Independent 3-metric evaluation: Personal Taste, Bayesian Quality, Confidence
//   - 3-stage AniList fetching with batched metadata caching & sequel gating
//   - Post-scoring diversity selection (franchise cap, genre balance, novelty)
// ============================================================================

export const TASTE_SCORING_WEIGHTS = Object.freeze({
  personalTaste: 30,
  hiddenTags: 20,
  similarAnime: 15,
  genreCombos: 10,
  quality: 15,
  ratingConfidence: 5,
  discovery: 5
});

export const TASTE_ENGINE_CONFIG = Object.freeze({
  minTagRank: 45,
  maxTagsPerAnime: 16,
  maxTopHiddenTags: 28,
  maxTagPairs: 24,
  maxGenreTagCombos: 24,
  maxGenreCombos: 18,
  maxAnchorAnime: 10,
  maxCandidatesPerSession: 360,
  maxMetadataCacheEntries: 600,
  metadataCacheTtlMs: 7 * 24 * 60 * 60 * 1000,
  bayesianPriorMean: 70,
  bayesianMinVotes: 1200,
  recencyMinWeight: 0.78,
  recencyMaxWeight: 1.22,
  recencyHalfLifeDays: 240,
  pageTargetSize: 12,
  maxPerFranchisePerPage: 1,
  maxPerFranchisePerSession: 2,
  maxGenreSharePerPage: 0.42,
  nearDuplicateJaccard: 0.72
});

export const OFFICIAL_ANIME_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller'
];

export const OFFICIAL_GENRE_CANONICAL_MAP = new Map([
  ['action', 'Action'],
  ['adventure', 'Adventure'],
  ['comedy', 'Comedy'],
  ['drama', 'Drama'],
  ['ecchi', 'Ecchi'],
  ['fantasy', 'Fantasy'],
  ['horror', 'Horror'],
  ['mahou shoujo', 'Mahou Shoujo'],
  ['magical girl', 'Mahou Shoujo'],
  ['mecha', 'Mecha'],
  ['music', 'Music'],
  ['mystery', 'Mystery'],
  ['psychological', 'Psychological'],
  ['romance', 'Romance'],
  ['sci-fi', 'Sci-Fi'],
  ['sci fi', 'Sci-Fi'],
  ['science fiction', 'Sci-Fi'],
  ['slice of life', 'Slice of Life'],
  ['slice-of-life', 'Slice of Life'],
  ['sports', 'Sports'],
  ['supernatural', 'Supernatural'],
  ['thriller', 'Thriller']
]);

// Universally common AniList tags whose raw frequency inflates false matches
const GENERIC_TAG_PRIOR_DAMPING = new Map([
  ['male protagonist', 0.35],
  ['female protagonist', 0.35],
  ['ensemble cast', 0.45],
  ['primarily teen cast', 0.4],
  ['primarily male cast', 0.42],
  ['primarily female cast', 0.42],
  ['primarily adult cast', 0.55],
  ['school', 0.5],
  ['shounen', 0.45],
  ['seinen', 0.52],
  ['shoujo', 0.52],
  ['josei', 0.65],
  ['coming of age', 0.55],
  ['urban', 0.52],
  ['urban fantasy', 0.72],
  ['heterosexual', 0.3],
  ['episodic', 0.55],
  ['ensemble', 0.45],
  ['foreign', 0.45],
  ['language barrier', 0.6]
]);

const TIGHT_FRANCHISE_RELATIONS = new Set([
  'PREQUEL',
  'SEQUEL',
  'PARENT',
  'SIDE_STORY',
  'SUMMARY',
  'COMPILATION',
  'ALTERNATIVE'
]);

const BLOCKED_ADULT_RE = /hentai|erotica/i;
const META_CACHE_STORAGE_KEY = 'au_taste_meta_cache_v3';
const FEEDBACK_STORAGE_PREFIX = 'au_taste_feedback_v3_';
const PROFILE_STORAGE_PREFIX = 'au_taste_profile_v3_';

const metadataCache = new Map();
let metadataCacheLoaded = false;

function hasStorage() {
  return typeof localStorage !== 'undefined';
}

export function normalizeTitleKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/['’`":!?,.\-()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeOfficialGenre(raw) {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (!cleaned) return '';
  return OFFICIAL_GENRE_CANONICAL_MAP.get(cleaned) || '';
}

function normalizeTagKey(name) {
  return String(name || '').trim().toLowerCase();
}

function pairKey(a, b) {
  return a < b ? `${a}||${b}` : `${b}||${a}`;
}

function clamp(val, lo, hi) {
  return Math.max(lo, Math.min(hi, val));
}

function loadMetadataCache() {
  if (metadataCacheLoaded || !hasStorage()) return;
  metadataCacheLoaded = true;
  try {
    const raw = localStorage.getItem(META_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    const now = Date.now();
    for (const [k, v] of Object.entries(parsed)) {
      const id = Number(k);
      if (id > 0 && v && typeof v === 'object' && now - Number(v.ts || 0) < TASTE_ENGINE_CONFIG.metadataCacheTtlMs) {
        metadataCache.set(id, v);
      }
    }
  } catch (_) {}
}

function saveMetadataCache() {
  if (!hasStorage()) return;
  try {
    const entries = Array.from(metadataCache.entries())
      .sort((a, b) => Number(b[1]?.ts || 0) - Number(a[1]?.ts || 0))
      .slice(0, TASTE_ENGINE_CONFIG.maxMetadataCacheEntries);
    const obj = {};
    for (const [id, meta] of entries) {
      obj[String(id)] = meta;
    }
    localStorage.setItem(META_CACHE_STORAGE_KEY, JSON.stringify(obj));
  } catch (_) {}
}

loadMetadataCache();

export function getCachedAnimeMeta(animeId) {
  loadMetadataCache();
  const id = Number(animeId || 0);
  if (id <= 0) return null;
  const hit = metadataCache.get(id);
  if (!hit) return null;
  if (Date.now() - Number(hit.ts || 0) >= TASTE_ENGINE_CONFIG.metadataCacheTtlMs) {
    metadataCache.delete(id);
    return null;
  }
  return hit;
}

export function getAllCachedAnimeMeta() {
  loadMetadataCache();
  return metadataCache;
}

/**
 * Normalizes raw AniList media payload into a compact cacheable object.
 * Strictly strips spoiler tags, adult tags, and low-rank (< minTagRank) tags.
 */
export function compactAniListMedia(media) {
  const id = Number(media?.id || 0);
  if (id <= 0) return null;

  const genres = Array.isArray(media?.genres)
    ? [...new Set(media.genres.map(normalizeOfficialGenre).filter(Boolean))]
    : [];

  const tagsRaw = Array.isArray(media?.tags) ? media.tags : [];
  const tags = [];
  const seenTag = new Set();
  for (const t of tagsRaw) {
    if (!t || !t.name) continue;
    if (t.isMediaSpoiler === true || t.isGeneralSpoiler === true || t.isAdult === true) continue;
    const rank = Number(t.rank || 0);
    if (!Number.isFinite(rank) || rank < TASTE_ENGINE_CONFIG.minTagRank) continue;
    const name = String(t.name).trim();
    if (!name || BLOCKED_ADULT_RE.test(name)) continue;
    const tk = normalizeTagKey(name);
    if (seenTag.has(tk)) continue;
    seenTag.add(tk);
    tags.push({
      n: name,
      c: String(t.category || '').trim().slice(0, 32),
      r: clamp(Math.round(rank), 0, 100)
    });
  }
  tags.sort((a, b) => b.r - a.r);
  const trimmedTags = tags.slice(0, TASTE_ENGINE_CONFIG.maxTagsPerAnime);

  // Sum real AniList vote distribution for Bayesian quality & confidence
  const dist = media?.stats?.scoreDistribution;
  let votes = 0;
  if (Array.isArray(dist)) {
    for (const bucket of dist) {
      const amt = Number(bucket?.amount || 0);
      if (Number.isFinite(amt) && amt > 0) votes += amt;
    }
  }

  // Tight franchise relations + predecessor IDs for sequel gating
  const edges = media?.relations?.edges;
  const relIds = [];
  const prequelIds = [];
  const sequelIds = [];
  if (Array.isArray(edges)) {
    for (const e of edges) {
      const rt = String(e?.relationType || '').toUpperCase();
      const node = e?.node;
      const nid = Number(node?.id || 0);
      if (!nid || String(node?.type || '').toUpperCase() !== 'ANIME') continue;
      if (TIGHT_FRANCHISE_RELATIONS.has(rt)) {
        relIds.push(nid);
      }
      if (rt === 'PREQUEL') prequelIds.push(nid);
      if (rt === 'SEQUEL') sequelIds.push(nid);
    }
  }

  // Community recommendation IDs (populated when hydrated for top anchors)
  const recNodes = media?.recommendations?.nodes;
  const recIds = [];
  if (Array.isArray(recNodes)) {
    for (const rn of recNodes) {
      const rid = Number(rn?.mediaRecommendation?.id || 0);
      const rating = Number(rn?.rating || 0);
      if (rid > 0 && rating >= 0) {
        recIds.push({ id: rid, rt: Math.min(200, Math.round(rating)) });
      }
    }
  }

  const prev = metadataCache.get(id);
  const compact = {
    id,
    ts: Date.now(),
    g: genres.length > 0 ? genres : (prev?.g || []),
    t: trimmedTags.length > 0 ? trimmedTags : (prev?.t || []),
    s: Number(media?.averageScore || 0) || (prev?.s || 0),
    ms: Number(media?.meanScore || 0) || (prev?.ms || 0),
    v: votes > 0 ? Math.round(votes) : (prev?.v || 0),
    p: Number(media?.popularity || 0) || (prev?.p || 0),
    f: Number(media?.favourites || 0) || (prev?.f || 0),
    fmt: String(media?.format || prev?.fmt || '').toUpperCase(),
    st: String(media?.status || prev?.st || '').toUpperCase(),
    y: Number(media?.seasonYear || prev?.y || 0) || 0,
    e: Number(media?.episodes || prev?.e || 0) || 0,
    te: String(media?.title?.english || prev?.te || '').trim(),
    tr: String(media?.title?.romaji || prev?.tr || '').trim(),
    tn: String(media?.title?.native || prev?.tn || '').trim(),
    img: String(media?.coverImage?.extraLarge || media?.coverImage?.large || prev?.img || '').trim(),
    rel: relIds.length > 0 ? [...new Set(relIds)].slice(0, 20) : (prev?.rel || []),
    pre: prequelIds.length > 0 ? [...new Set(prequelIds)].slice(0, 8) : (prev?.pre || []),
    seq: sequelIds.length > 0 ? [...new Set(sequelIds)].slice(0, 8) : (prev?.seq || []),
    rec: recIds.length > 0 ? recIds.slice(0, 12) : (prev?.rec || []),
    mh: (Array.isArray(media?.tags) || Array.isArray(media?.stats?.scoreDistribution) || Array.isArray(media?.relations?.edges)) ? 1 : (prev?.mh || 0),
    rh: Array.isArray(media?.recommendations?.nodes) ? 1 : (prev?.rh || 0)
  };

  metadataCache.set(id, compact);
  return compact;
}

export function persistMetadataCache() {
  saveMetadataCache();
}

export function buildMediaMetaFields(includeRecs = false) {
  return `
    id
    type
    format
    status
    seasonYear
    episodes
    averageScore
    meanScore
    popularity
    favourites
    title { english romaji native }
    coverImage { extraLarge large }
    genres
    tags { name category rank isMediaSpoiler isGeneralSpoiler isAdult }
    stats { scoreDistribution { score amount } }
    relations {
      edges {
        relationType
        node { id type format }
      }
    }
    ${includeRecs ? 'recommendations(sort: [RATING_DESC], page: 1, perPage: 10) { nodes { rating mediaRecommendation { id } } }' : ''}
  `;
}

// ============================================================================
// PERSISTENT USER FEEDBACK (LIKED / NOT INTERESTED / ALREADY WATCHED)
// ============================================================================

function feedbackKey(userId) {
  return `${FEEDBACK_STORAGE_PREFIX}${String(userId || 'anon')}`;
}

export function loadTasteFeedback(userId) {
  const empty = { liked: {}, notInterested: {}, alreadyWatched: {} };
  if (!hasStorage()) return empty;
  try {
    const raw = localStorage.getItem(feedbackKey(userId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    return {
      liked: parsed?.liked && typeof parsed.liked === 'object' ? parsed.liked : {},
      notInterested: parsed?.notInterested && typeof parsed.notInterested === 'object' ? parsed.notInterested : {},
      alreadyWatched: parsed?.alreadyWatched && typeof parsed.alreadyWatched === 'object' ? parsed.alreadyWatched : {}
    };
  } catch (_) {
    return empty;
  }
}

export function recordTasteFeedback(userId, animeId, action, meta = null) {
  const id = Number(animeId || 0);
  if (!id || !hasStorage()) return null;
  const fb = loadTasteFeedback(userId);
  const k = String(id);
  const now = Date.now();
  const entry = {
    ts: now,
    g: Array.isArray(meta?.genres) ? meta.genres.map(normalizeOfficialGenre).filter(Boolean) : (getCachedAnimeMeta(id)?.g || []),
    t: Array.isArray(meta?.tags) ? meta.tags.slice(0, 8) : (getCachedAnimeMeta(id)?.t?.slice(0, 8)?.map((x) => x.n) || [])
  };

  delete fb.liked[k];
  delete fb.notInterested[k];
  delete fb.alreadyWatched[k];

  if (action === 'liked') fb.liked[k] = entry;
  else if (action === 'not_interested') fb.notInterested[k] = entry;
  else if (action === 'already_watched') fb.alreadyWatched[k] = entry;

  try {
    localStorage.setItem(feedbackKey(userId), JSON.stringify(fb));
  } catch (_) {}
  return fb;
}

export function saveCompactProfileSnapshot(userId, profile) {
  if (!hasStorage() || !profile?.signature) return;
  try {
    const snap = {
      sig: profile.signature,
      ts: Date.now(),
      confidence: profile.confidence,
      genres: (profile.genres || []).map((g) => [g.name, g.value]),
      topTags: (profile.topHiddenTags || []).slice(0, 16).map((t) => [t.name, Number(t.weight.toFixed(2))]),
      topCombos: (profile.topGenreCombos || []).slice(0, 10).map((c) => [c.key, Number(c.weight.toFixed(2))])
    };
    const key = `${PROFILE_STORAGE_PREFIX}${String(userId || 'anon')}`;
    const next = JSON.stringify(snap);
    if (localStorage.getItem(key) !== next) {
      localStorage.setItem(key, next);
    }
  } catch (_) {}
}

// ============================================================================
// RATING CURVE, RECENCY, IDF, BAYESIAN QUALITY & CONFIDENCE HELPERS
// ============================================================================

/** Continuous 0.5–5★ curve: 5★=+4.5, 4★=+2.7, 3★≈+0.2 (moderate), 1★=−4.0 */
export function ratingToPreferenceDelta(rawRating) {
  const num = Number(rawRating || 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const stars = num > 5 ? clamp(num / 2.0, 0.5, 5.0) : clamp(num, 0.5, 5.0);
  if (stars >= 3.0) {
    // Smooth curve from 3.0 (+0.2) to 5.0 (+4.5)
    return 0.2 + Math.pow((stars - 3.0) / 2.0, 0.92) * 4.3;
  }
  // Smooth negative curve from 3.0 (+0.2) down to 0.5 (−4.2)
  return 0.2 - Math.pow((3.0 - stars) / 2.5, 1.05) * 4.4;
}

/** Smooth recency weight: recent ratings get slightly more influence without erasing history. */
export function computeRecencyWeight(rawTimestamp, nowMs = Date.now()) {
  if (!rawTimestamp) return 1.0;
  const ts = typeof rawTimestamp === 'number' ? rawTimestamp : Date.parse(String(rawTimestamp));
  if (!Number.isFinite(ts) || ts <= 0) return 1.0;
  const ageDays = Math.max(0, (nowMs - ts) / 86_400_000);
  const decay = Math.exp(-ageDays / TASTE_ENGINE_CONFIG.recencyHalfLifeDays);
  return TASTE_ENGINE_CONFIG.recencyMinWeight +
    (TASTE_ENGINE_CONFIG.recencyMaxWeight - TASTE_ENGINE_CONFIG.recencyMinWeight) * decay;
}

/**
 * Independent Bayesian quality & data confidence evaluation.
 * Treats missing vote count as uncertainty (regression toward prior mean C=70),
 * never automatically as poor quality.
 */
export function evaluateAnimeQuality(meta) {
  const avgScore = Number(meta?.s ?? meta?.averageScore ?? 0);
  const meanScore = Number(meta?.ms ?? meta?.meanScore ?? 0);
  const rawScore = avgScore > 0 ? avgScore : meanScore;
  const rawVotes = Number(meta?.v ?? 0);
  const popularity = Number(meta?.p ?? meta?.popularity ?? 0);

  // Use real AniList scoreDistribution vote total when present; fall back to a conservative
  // popularity-scaled uncertainty proxy strictly for confidence weighting (never as score!)
  const hasExactVotes = rawVotes > 0;
  const effectiveVotes = hasExactVotes
    ? rawVotes
    : popularity > 0
      ? Math.min(2500, popularity * 0.12)
      : 0;

  const C = TASTE_ENGINE_CONFIG.bayesianPriorMean;
  const m = TASTE_ENGINE_CONFIG.bayesianMinVotes;

  if (rawScore <= 0) {
    return {
      animeQuality: C * 0.96, // neutral uncertainty, not penalized as bad
      dataConfidence: hasExactVotes ? 15 : 8,
      rawScore: 0,
      effectiveVotes: 0
    };
  }

  const bayesian = (effectiveVotes / (effectiveVotes + m)) * rawScore +
    (m / (effectiveVotes + m)) * C;

  // Confidence curve: ~25 at 200 votes, ~65 at 1,500 votes, ~95 at 12,000+ votes
  const voteConfidence = effectiveVotes > 0
    ? clamp((Math.log10(effectiveVotes + 1) / Math.log10(25000)) * 100, 12, 100)
    : 12;
  const dataConfidence = hasExactVotes
    ? Math.round(voteConfidence)
    : Math.round(voteConfidence * 0.68); // slightly lower confidence when votes were proxied

  return {
    animeQuality: Number(bayesian.toFixed(2)),
    dataConfidence: clamp(dataConfidence, 5, 100),
    rawScore,
    effectiveVotes: Math.round(effectiveVotes)
  };
}

/** Builds IDF table across the provided corpus of compact metadata objects. */
export function buildTagIdfMap(metaList) {
  const df = new Map();
  let N = 0;
  for (const m of metaList) {
    if (!m || !Array.isArray(m.t) || m.t.length === 0) continue;
    N += 1;
    const seen = new Set();
    for (const t of m.t) {
      const k = normalizeTagKey(t.n);
      if (k && !seen.has(k)) {
        seen.add(k);
        df.set(k, (df.get(k) || 0) + 1);
      }
    }
  }
  const idf = new Map();
  for (const [k, count] of df.entries()) {
    const rawIdf = Math.log(1 + (N + 2) / (1 + count));
    const damp = GENERIC_TAG_PRIOR_DAMPING.get(k) ?? 1.0;
    idf.set(k, clamp(rawIdf * damp, 0.22, 2.8));
  }
  return { idf, corpusSize: N };
}

function getTagIdf(tagKey, idfMap, corpusSize) {
  if (idfMap.has(tagKey)) return idfMap.get(tagKey);
  const damp = GENERIC_TAG_PRIOR_DAMPING.get(tagKey) ?? 1.0;
  // Unseen distinctive tag receives a moderate prior (never runaway extreme)
  const fallback = Math.log(1 + (Math.max(corpusSize, 12) + 2) / 2);
  return clamp(fallback * damp, 0.28, 2.2);
}

/** Computes canonical franchise key from an anime's ID + tight relation neighbors. */
export function resolveFranchiseKey(animeId, relIds = [], explicitFranchiseId = 0, explicitParentId = 0) {
  const candidates = [Number(animeId || 0)];
  if (explicitFranchiseId > 0) candidates.push(Number(explicitFranchiseId));
  if (explicitParentId > 0) candidates.push(Number(explicitParentId));
  for (const rid of relIds) {
    if (rid > 0) candidates.push(Number(rid));
  }
  const valid = candidates.filter((n) => n > 0);
  return valid.length > 0 ? Math.min(...valid) : Number(animeId || 0);
}

function tagJaccard(tagsA, tagsB) {
  if (!tagsA.length || !tagsB.length) return 0;
  const setA = new Set(tagsA.map((t) => normalizeTagKey(t.n || t)));
  const setB = new Set(tagsB.map((t) => normalizeTagKey(t.n || t)));
  let inter = 0;
  for (const k of setA) {
    if (setB.has(k)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

// ============================================================================
// CORE PROFILE BUILDER (HIDDEN TAGS, COMBOS, ANCHORS, RECENCY, CONFIDENCE)
// ============================================================================

export function buildExtendedTasteSignals(mergedEntries, feedback, nowMs = Date.now()) {
  const metaListForIdf = [];
  for (const entry of mergedEntries.values()) {
    const meta = getCachedAnimeMeta(entry.animeId);
    if (meta) metaListForIdf.push(meta);
  }
  // Include cached catalog to stabilize IDF even for small libraries
  let extraCount = 0;
  for (const meta of metadataCache.values()) {
    if (extraCount >= 220) break;
    metaListForIdf.push(meta);
    extraCount += 1;
  }
  const { idf: tagIdfMap, corpusSize } = buildTagIdfMap(metaListForIdf);

  const genreStats = new Map();
  const tagStats = new Map();
  const tagPairStats = new Map();
  const genreTagStats = new Map();
  const genreComboStats = new Map();
  const anchorCandidates = [];
  const anchorRecMap = new Map();
  const completedIds = new Set();
  const allLibraryIds = new Set();
  const watchedFranchiseKeys = new Set();
  const excludedTitles = new Set();
  const missingMetaIds = [];

  let ratedCount = 0;
  let favoriteCount = 0;
  const ratingValues = [];
  let behavioralCount = 0;

  for (const entry of mergedEntries.values()) {
    const aid = Number(entry.animeId || 0);
    if (aid > 0) allLibraryIds.add(aid);

    const meta = aid > 0 ? getCachedAnimeMeta(aid) : null;
    if (entry.isCompleted && aid > 0) completedIds.add(aid);

    const relIds = meta?.rel || [];
    const franKey = aid > 0 ? resolveFranchiseKey(aid, relIds, entry.franchiseId, entry.parentAnimeId) : 0;
    if (franKey > 0 && (entry.isCompleted || entry.isWatching || entry.isDropped || entry.isRated || entry.isFavorite)) {
      watchedFranchiseKeys.add(franKey);
    }

    for (const t of entry.titles || []) {
      const nk = normalizeTitleKey(t);
      if (nk) excludedTitles.add(nk);
    }
    if (meta?.te) excludedTitles.add(normalizeTitleKey(meta.te));
    if (meta?.tr) excludedTitles.add(normalizeTitleKey(meta.tr));

    // Only missing metadata if not hydrated with tags/relations/stats yet
    if (aid > 0 && (!meta || !meta.mh)) {
      missingMetaIds.push(aid);
    }

    const hasPreferenceSignal =
      entry.isCompleted || entry.isWatching || entry.isDropped || entry.isRated || entry.isFavorite;
    if (!hasPreferenceSignal) continue;

    behavioralCount += 1;
    const recencyW = computeRecencyWeight(entry.updatedAt, nowMs);

    // Build calibrated preference delta (capped per anime so one favorite can't dominate)
    let rawDelta = 0;
    if (entry.isRated) {
      rawDelta += ratingToPreferenceDelta(entry.rawRating);
      ratedCount += 1;
      ratingValues.push(entry.rawRating > 5 ? entry.rawRating / 2.0 : entry.rawRating);
    }
    if (entry.isFavorite) {
      rawDelta += 3.0;
      favoriteCount += 1;
    }
    // Completed / Watching alone are WEAK signals (not strong proof of liking!)
    if (entry.isCompleted) {
      rawDelta += entry.isRated || entry.isFavorite ? 0.35 : 0.65;
    } else if (entry.isWatching) {
      rawDelta += entry.isRated || entry.isFavorite ? 0.25 : 0.48;
    } else if (entry.isDropped) {
      // Weak negative unless backed by a poor rating
      rawDelta += entry.isRated ? -0.4 : -0.75;
    }

    // Cap single-anime dominance
    const delta = clamp(rawDelta, -4.6, 5.2) * recencyW;
    const isPositive = delta > 0.15;
    const isStrongPositive = delta >= 2.1 || entry.isFavorite || (entry.isRated && (entry.rawRating > 5 ? entry.rawRating / 2 : entry.rawRating) >= 4.0);

    const genres = entry.genres.length > 0 ? entry.genres : (meta?.g || []);
    const tags = Array.isArray(meta?.t) ? meta.t : [];

    // Reference anchor strength for similar-anime matching
    const refStrength =
      (entry.isRated ? (entry.rawRating > 5 ? entry.rawRating : entry.rawRating * 2) * 1.8 : 0) +
      (entry.isFavorite ? 8.5 : 0) +
      (entry.isCompleted ? 2.5 : entry.isWatching ? 1.5 : 0);

    // 1. Main genres (track positive & negative counts separately to avoid 1-anime backlash)
    for (const g of genres) {
      const gs = genreStats.get(g) || {
        pos: 0, neg: 0, posCount: 0, negCount: 0,
        bestRefTitle: '', bestRefStrength: -1
      };
      if (delta >= 0) {
        gs.pos += delta;
        gs.posCount += 1;
      } else {
        gs.neg += Math.abs(delta);
        gs.negCount += 1;
      }
      if (!entry.isDropped && entry.displayTitle && refStrength > gs.bestRefStrength) {
        gs.bestRefStrength = refStrength;
        gs.bestRefTitle = entry.displayTitle;
      }
      genreStats.set(g, gs);
    }

    // 2. Hidden tags with IDF × rank weighting
    const weightedTags = [];
    for (const t of tags) {
      const tk = normalizeTagKey(t.n);
      if (!tk) continue;
      const idf = getTagIdf(tk, tagIdfMap, corpusSize);
      const rankNorm = clamp(Number(t.r || 50) / 100, 0.4, 1.0);
      const tagW = idf * rankNorm;
      weightedTags.push({ key: tk, name: t.n, cat: t.c || '', w: tagW, rank: t.r || 50 });

      const ts = tagStats.get(tk) || {
        name: t.n, cat: t.c || '', pos: 0, neg: 0, posCount: 0, negCount: 0, idf
      };
      if (delta >= 0) {
        ts.pos += delta * tagW;
        ts.posCount += 1;
      } else {
        ts.neg += Math.abs(delta) * tagW;
        ts.negCount += 1;
      }
      tagStats.set(tk, ts);
    }

    // 3. Genre combinations (learned strictly from positive/liked entries)
    if (isPositive && genres.length >= 2) {
      const sortedG = [...new Set(genres)].sort();
      const cap = Math.min(sortedG.length, 5);
      for (let i = 0; i < cap; i++) {
        for (let j = i + 1; j < cap; j++) {
          const gk = pairKey(sortedG[i], sortedG[j]);
          const gc = genreComboStats.get(gk) || { a: sortedG[i], b: sortedG[j], score: 0, count: 0 };
          gc.score += delta;
          gc.count += 1;
          genreComboStats.set(gk, gc);
        }
      }
    }

    // 4. Tag pairs & genre×tag combinations (from top distinctive tags of positive entries)
    if (isPositive && weightedTags.length > 0) {
      const topEntryTags = [...weightedTags].sort((a, b) => b.w - a.w).slice(0, 6);
      for (let i = 0; i < topEntryTags.length; i++) {
        for (let j = i + 1; j < topEntryTags.length; j++) {
          const pk = pairKey(topEntryTags[i].key, topEntryTags[j].key);
          const tp = tagPairStats.get(pk) || {
            a: topEntryTags[i].key, b: topEntryTags[j].key, score: 0, count: 0
          };
          tp.score += delta * Math.min(topEntryTags[i].w, topEntryTags[j].w);
          tp.count += 1;
          tagPairStats.set(pk, tp);
        }
      }
      const primaryGenres = genres.slice(0, 3);
      for (const g of primaryGenres) {
        for (const t of topEntryTags.slice(0, 4)) {
          const gtk = `${g}::${t.key}`;
          const gt = genreTagStats.get(gtk) || { genre: g, tagKey: t.key, score: 0, count: 0 };
          gt.score += delta * t.w;
          gt.count += 1;
          genreTagStats.set(gtk, gt);
        }
      }
    }

    // 5. Reference anchors for similar-anime intelligence
    if (isStrongPositive && aid > 0) {
      anchorCandidates.push({
        id: aid,
        title: entry.displayTitle || meta?.te || meta?.tr || '',
        strength: refStrength * recencyW,
        genres,
        tags: weightedTags.sort((a, b) => b.w - a.w).slice(0, 10),
        isFavorite: entry.isFavorite
      });
      // Seed real AniList community recommendation edges if hydrated on this anchor
      if (Array.isArray(meta?.rec)) {
        for (const r of meta.rec) {
          if (!r?.id) continue;
          const prevRec = anchorRecMap.get(r.id) || { score: 0, count: 0, refs: [] };
          const edgeBonus = (1 + Math.log10(Math.max(1, r.rt) + 1) * 0.45) * (entry.isFavorite ? 1.2 : 1.0);
          prevRec.score += edgeBonus;
          prevRec.count += 1;
          if (entry.displayTitle && prevRec.refs.length < 2 && !prevRec.refs.includes(entry.displayTitle)) {
            prevRec.refs.push(entry.displayTitle);
          }
          anchorRecMap.set(r.id, prevRec);
        }
      }
    }
  }

  // Incorporate persistent user feedback signals (liked / not_interested / already_watched)
  if (feedback) {
    for (const [k, fb] of Object.entries(feedback.liked || {})) {
      const rw = computeRecencyWeight(fb?.ts, nowMs) * 2.2;
      for (const g of fb?.g || []) {
        const gs = genreStats.get(g) || { pos: 0, neg: 0, posCount: 0, negCount: 0, bestRefTitle: '', bestRefStrength: -1 };
        gs.pos += rw;
        gs.posCount += 1;
        genreStats.set(g, gs);
      }
      for (const tn of fb?.t || []) {
        const tk = normalizeTagKey(tn);
        const idf = getTagIdf(tk, tagIdfMap, corpusSize);
        const ts = tagStats.get(tk) || { name: tn, cat: '', pos: 0, neg: 0, posCount: 0, negCount: 0, idf };
        ts.pos += rw * idf * 0.7;
        ts.posCount += 1;
        tagStats.set(tk, ts);
      }
      const id = Number(k);
      if (id > 0) allLibraryIds.add(id); // already liked/seen
    }
    for (const [k, fb] of Object.entries(feedback.notInterested || {})) {
      const id = Number(k);
      if (id > 0) allLibraryIds.add(id);
      const rw = computeRecencyWeight(fb?.ts, nowMs) * 0.9;
      for (const tn of fb?.t || []) {
        const tk = normalizeTagKey(tn);
        const idf = getTagIdf(tk, tagIdfMap, corpusSize);
        const ts = tagStats.get(tk) || { name: tn, cat: '', pos: 0, neg: 0, posCount: 0, negCount: 0, idf };
        ts.neg += rw * idf * 0.5;
        ts.negCount += 1;
        tagStats.set(tk, ts);
      }
    }
    for (const k of Object.keys(feedback.alreadyWatched || {})) {
      const id = Number(k);
      if (id > 0) {
        allLibraryIds.add(id);
        completedIds.add(id);
      }
    }
  }

  // Final genre net scores with single-anime negative damping
  const genreScoreMap = new Map();
  for (const [g, gs] of genreStats.entries()) {
    const negDamp = gs.negCount === 1 && gs.posCount >= 1 ? 0.45 : gs.negCount === 1 ? 0.65 : 1.0;
    const net = gs.pos - gs.neg * negDamp;
    genreScoreMap.set(g, {
      score: net,
      negScore: gs.neg * negDamp,
      posCount: gs.posCount,
      bestRefTitle: gs.bestRefTitle,
      bestRefStrength: gs.bestRefStrength
    });
  }

  // Final hidden tag preferences (keep top positive & mild negative map)
  const positiveTags = [];
  const negativeTagMap = new Map();
  for (const [tk, ts] of tagStats.entries()) {
    const negDamp = ts.negCount === 1 && ts.posCount >= 1 ? 0.4 : ts.negCount === 1 ? 0.6 : 1.0;
    const net = ts.pos - ts.neg * negDamp;
    if (net > 0.25 && (ts.posCount >= 1)) {
      // Bonus for recurring tags appearing in 2+ positive anime
      const recurrenceBoost = ts.posCount >= 3 ? 1.25 : ts.posCount === 2 ? 1.12 : 0.85;
      positiveTags.push({
        key: tk,
        name: ts.name,
        cat: ts.cat,
        weight: net * recurrenceBoost,
        count: ts.posCount,
        idf: ts.idf
      });
    } else if (net < -0.9 && ts.negCount >= 2) {
      negativeTagMap.set(tk, Math.min(2.5, Math.abs(net) * 0.45));
    }
  }
  positiveTags.sort((a, b) => b.weight - a.weight);
  const topHiddenTags = positiveTags.slice(0, TASTE_ENGINE_CONFIG.maxTopHiddenTags);
  const hiddenTagWeightMap = new Map(topHiddenTags.map((t) => [t.key, t.weight]));
  const maxTagWeight = topHiddenTags[0]?.weight || 1;

  // Preferred genre combos (boost recurring pairs)
  const topGenreCombos = Array.from(genreComboStats.entries())
    .map(([key, d]) => ({
      key,
      a: d.a,
      b: d.b,
      count: d.count,
      weight: d.score * (d.count >= 2 ? 1.25 : 0.8)
    }))
    .filter((c) => c.weight > 0.4)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, TASTE_ENGINE_CONFIG.maxGenreCombos);
  const genreComboMap = new Map(topGenreCombos.map((c) => [c.key, c]));

  // Preferred tag pairs & genre×tag combos
  const topTagPairs = Array.from(tagPairStats.entries())
    .map(([key, d]) => ({ key, score: d.score * (d.count >= 2 ? 1.3 : 0.7), count: d.count }))
    .filter((p) => p.score > 0.35 && p.count >= 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, TASTE_ENGINE_CONFIG.maxTagPairs);
  const tagPairMap = new Map(topTagPairs.map((p) => [p.key, p.score]));

  const topGenreTagCombos = Array.from(genreTagStats.entries())
    .map(([key, d]) => ({ key, score: d.score * (d.count >= 2 ? 1.28 : 0.75), count: d.count }))
    .filter((c) => c.score > 0.4)
    .sort((a, b) => b.score - a.score)
    .slice(0, TASTE_ENGINE_CONFIG.maxGenreTagCombos);
  const genreTagMap = new Map(topGenreTagCombos.map((c) => [c.key, c.score]));

  anchorCandidates.sort((a, b) => b.strength - a.strength);
  const anchors = anchorCandidates.slice(0, TASTE_ENGINE_CONFIG.maxAnchorAnime);

  // User Taste Profile Confidence (0..1) for cold-start handling
  const positiveGenreCount = Array.from(genreScoreMap.values()).filter((g) => g.score > 0.05).length;
  let ratingConsistency = 0.5;
  if (ratingValues.length >= 3) {
    const mean = ratingValues.reduce((s, v) => s + v, 0) / ratingValues.length;
    const variance = ratingValues.reduce((s, v) => s + (v - mean) * (v - mean), 0) / ratingValues.length;
    // Healthy discrimination (std ~0.6–1.4) yields high confidence; all-5s or erratic yields moderate
    ratingConsistency = clamp(0.45 + Math.min(0.55, Math.sqrt(variance) * 0.45), 0.45, 1.0);
  }
  const volumeScore = clamp((ratedCount * 0.9 + favoriteCount * 1.1 + behavioralCount * 0.18) / 14, 0, 1);
  const diversityScore = clamp(positiveGenreCount / 6, 0, 1);
  const confidence = Number(clamp(volumeScore * 0.62 + diversityScore * 0.2 + ratingConsistency * 0.18, 0.12, 1.0).toFixed(3));

  return {
    genreScoreMap,
    topHiddenTags,
    hiddenTagWeightMap,
    negativeTagMap,
    maxTagWeight,
    topGenreCombos,
    genreComboMap,
    tagPairMap,
    genreTagMap,
    anchors,
    anchorRecMap,
    tagIdfMap,
    corpusSize,
    completedIds,
    allLibraryIds,
    watchedFranchiseKeys,
    excludedTitles,
    missingMetaIds: [...new Set(missingMetaIds)],
    ratedCount,
    favoriteCount,
    confidence,
    behavioralCount
  };
}

// ============================================================================
// 100-POINT SCORING & EXPLANATIONS (COLD-START AWARE, 3 INDEPENDENT METRICS)
// ============================================================================

export function getEffectiveWeights(confidence = 0.5, baseWeights = TASTE_SCORING_WEIGHTS) {
  // Cold-start shift: when user confidence is low, smoothly tilt toward quality & confidence
  const c = clamp(Number(confidence || 0.5), 0.1, 1.0);
  const qualityShift = (1 - c) * 14; // up to +14 pts shifted toward quality/reliability
  return {
    personalTaste: Math.max(16, baseWeights.personalTaste - qualityShift * 0.45),
    hiddenTags: Math.max(8, baseWeights.hiddenTags - qualityShift * 0.35),
    similarAnime: Math.max(6, baseWeights.similarAnime - qualityShift * 0.2),
    genreCombos: Math.max(5, baseWeights.genreCombos - qualityShift * 0.15),
    quality: baseWeights.quality + qualityShift * 0.72,
    ratingConfidence: baseWeights.ratingConfidence + qualityShift * 0.23,
    discovery: baseWeights.discovery + qualityShift * 0.2
  };
}

/**
 * Evaluates a candidate AniList media object against the extended taste profile.
 * Stores 3 independent internal measurements on `_metrics`:
 *   1. personalTasteCompatibility (0..100)
 *   2. animeQuality               (0..100 Bayesian-adjusted)
 *   3. dataConfidence             (0..100)
 */
export function scoreCandidateAgainstProfile(media, profile, stage = 1, weights = TASTE_SCORING_WEIGHTS) {
  const compact = media?.g && media?.t ? media : compactAniListMedia(media);
  const id = Number(compact?.id || media?.id || 0);
  const genres = compact?.g || [];
  const tags = compact?.t || [];
  const { animeQuality, dataConfidence, rawScore, effectiveVotes } = evaluateAnimeQuality(compact);
  const effW = getEffectiveWeights(profile.confidence, weights);

  // 1. Personal Main Genre Compatibility (0..1)
  let genreWeightedSum = 0;
  let matchedGenreCount = 0;
  const matchedGenres = [];
  for (const g of genres) {
    const val = profile.genreValueMap.get(g) || 0;
    if (val > 0) {
      genreWeightedSum += val;
      matchedGenreCount += 1;
      matchedGenres.push({ name: g, val });
    }
  }
  matchedGenres.sort((a, b) => b.val - a.val);
  const isUnfamiliarGenre = matchedGenreCount === 0;
  const genreRatio = matchedGenreCount > 0
    ? clamp((genreWeightedSum / matchedGenreCount) / 96 * 0.72 + Math.min(matchedGenreCount, 3) / 3 * 0.28, 0, 1)
    : 0.12;

  // 2. Hidden Tag Similarity + Tag Pairs + Genre×Tag Combos (0..1)
  let tagScoreSum = 0;
  let tagMatchCount = 0;
  let tagNegPenalty = 0;
  const matchedTagKeys = [];
  for (const t of tags) {
    const tk = normalizeTagKey(t.n);
    const rankNorm = clamp(Number(t.r || 50) / 100, 0.4, 1.0);
    const posW = profile.hiddenTagWeightMap?.get(tk) || 0;
    if (posW > 0) {
      tagScoreSum += (posW / Math.max(profile.maxTagWeight || 1, 1)) * rankNorm;
      tagMatchCount += 1;
      matchedTagKeys.push(tk);
    }
    const negW = profile.negativeTagMap?.get(tk) || 0;
    if (negW > 0) tagNegPenalty += negW * rankNorm * 0.18;
  }

  // Pair & genre×tag combo bonuses (capped so they refine rather than double-count)
  let tagPairHit = 0;
  for (let i = 0; i < Math.min(matchedTagKeys.length, 6); i++) {
    for (let j = i + 1; j < Math.min(matchedTagKeys.length, 6); j++) {
      if (profile.tagPairMap?.has(pairKey(matchedTagKeys[i], matchedTagKeys[j]))) {
        tagPairHit += 1;
      }
    }
  }
  let genreTagHit = 0;
  for (const g of genres.slice(0, 3)) {
    for (const tk of matchedTagKeys.slice(0, 5)) {
      if (profile.genreTagMap?.has(`${g}::${tk}`)) genreTagHit += 1;
    }
  }
  const tagBase = tagMatchCount > 0 ? clamp(tagScoreSum / Math.min(3.0, Math.max(1.2, tagMatchCount * 0.55)), 0, 1) : 0;
  const tagComboBoost = clamp(tagPairHit * 0.08 + genreTagHit * 0.05, 0, 0.25);
  const hiddenTagRatio = clamp(tagBase + tagComboBoost - tagNegPenalty, 0, 1);

  // 3. Genre Combination Similarity (0..1)
  const matchedCombos = [];
  if (genres.length >= 2 && profile.genreComboMap?.size) {
    const sortedG = [...genres].sort();
    for (let i = 0; i < sortedG.length; i++) {
      for (let j = i + 1; j < sortedG.length; j++) {
        const combo = profile.genreComboMap.get(pairKey(sortedG[i], sortedG[j]));
        if (combo) matchedCombos.push(combo);
      }
    }
    matchedCombos.sort((a, b) => b.weight - a.weight);
  }
  const topComboWeight = profile.topGenreCombos?.[0]?.weight || 1;
  const genreComboRatio = matchedCombos.length > 0
    ? clamp(
        (matchedCombos[0].weight / Math.max(topComboWeight, 1)) * 0.72 +
        Math.min(matchedCombos.length - 1, 2) * 0.14,
        0,
        1
      )
    : 0;

  // 4. Similar Anime Intelligence (multi-anchor tag/genre overlap + AniList rec edges) (0..1)
  const recHit = profile.anchorRecMap?.get(id);
  let bestAnchorSim = 0;
  let bestAnchorRef = '';
  let multiAnchorHits = 0;
  for (const anchor of profile.anchors || []) {
    if (!anchor || anchor.id === id) continue;
    const tagJ = tagJaccard(tags, anchor.tags || []);
    const gInter = genres.filter((g) => anchor.genres?.includes(g)).length;
    const gUnion = new Set([...genres, ...(anchor.genres || [])]).size || 1;
    const gJ = gInter / gUnion;
    // Favor distinctive tag similarity over single shared main genre
    const sim = tagJ * 0.68 + gJ * 0.32;
    if (sim >= 0.28) multiAnchorHits += 1;
    if (sim > bestAnchorSim) {
      bestAnchorSim = sim;
      bestAnchorRef = anchor.title || '';
    }
  }
  const recEdgeNorm = recHit
    ? clamp(0.45 + Math.min(0.4, (recHit.count - 1) * 0.18) + Math.min(0.15, recHit.score * 0.04), 0, 1)
    : 0;
  const similarRatio = clamp(
    Math.max(recEdgeNorm, bestAnchorSim * 1.15) + Math.min(0.16, Math.max(0, multiAnchorHits - 1) * 0.06),
    0,
    1
  );
  if (recHit?.refs?.[0]) bestAnchorRef = recHit.refs[0];

  // 5. Independent Bayesian Anime Quality (0..1)
  const qualityRatio = clamp((animeQuality - 50) / 44, 0, 1);

  // 6. Data Confidence (0..1)
  const confidenceRatio = clamp(dataConfidence / 100, 0.05, 1);

  // 7. Controlled Discovery Relevance (0..1)
  const isWellRatedDiscovery = animeQuality >= 76 && (isUnfamiliarGenre || (stage === 3 && tagMatchCount >= 1));
  const lesserKnownGem = animeQuality >= 78 && effectiveVotes > 0 && effectiveVotes < 9000;
  const discoveryRatio = isWellRatedDiscovery
    ? (lesserKnownGem ? 1.0 : 0.78)
    : lesserKnownGem && (genreRatio > 0.35 || hiddenTagRatio > 0.3)
      ? 0.62
      : matchedGenreCount === 1 && tagMatchCount >= 2 && animeQuality >= 74
        ? 0.55
        : 0.15;

  // Compute weighted 100-point score
  const ptsPersonal = genreRatio * effW.personalTaste;
  const ptsTags = hiddenTagRatio * effW.hiddenTags;
  const ptsSimilar = similarRatio * effW.similarAnime;
  const ptsCombos = genreComboRatio * effW.genreCombos;
  const ptsQuality = qualityRatio * effW.quality;
  const ptsConf = confidenceRatio * effW.ratingConfidence;
  const ptsDisc = discoveryRatio * effW.discovery;

  let totalScore = ptsPersonal + ptsTags + ptsSimilar + ptsCombos + ptsQuality + ptsConf + ptsDisc;

  // Quality safeguard: reliably poorly-rated anime must NOT top the list on tags alone
  if (rawScore > 0 && rawScore < 58 && dataConfidence >= 40) {
    totalScore *= 0.68;
  } else if (rawScore > 0 && rawScore < 64 && dataConfidence >= 55) {
    totalScore *= 0.84;
  }

  // Personal Taste Compatibility metric (independent of AniList popularity/quality)
  const personalTasteCompatibility = Math.round(
    clamp((genreRatio * 0.44 + hiddenTagRatio * 0.3 + similarRatio * 0.16 + genreComboRatio * 0.1) * 100, 0, 100)
  );

  // Visible match percentage ring (keeps the familiar 60..98 UI scale)
  const match = Math.round(clamp(56 + totalScore * 0.44, 60, 98));

  // Data-backed explanation (uses ONLY official genre names & actual winning signal — zero raw tag chips!)
  const whySignal = buildDataBackedExplanation({
    matchedGenres,
    matchedCombos,
    bestAnchorRef,
    similarRatio,
    tagMatchCount,
    isUnfamiliarGenre,
    animeQuality,
    stage
  });

  const franchiseKey = resolveFranchiseKey(id, compact?.rel || []);
  const primaryGenre = matchedGenres[0]?.name || genres[0] || '';

  return {
    id,
    compact,
    genres,
    tags,
    matchedGenres,
    franchiseKey,
    primaryGenre,
    isDiscovery: stage === 3 || isUnfamiliarGenre,
    match,
    whySignal,
    _totalScore: Number(totalScore.toFixed(3)),
    _sortKey: Number((totalScore * 100 + animeQuality * 0.5 + matchedGenreCount * 10).toFixed(2)),
    _metrics: {
      personalTasteCompatibility,
      animeQuality: Math.round(animeQuality),
      dataConfidence: Math.round(dataConfidence),
      totalScore: Number(totalScore.toFixed(2)),
      stage
    }
  };
}

function buildDataBackedExplanation(ctx) {
  const g1 = ctx.matchedGenres[0]?.name || '';
  const g2 = ctx.matchedGenres[1]?.name || '';
  const topCombo = ctx.matchedCombos[0];

  if (ctx.isUnfamiliarGenre && ctx.animeQuality >= 74) {
    return {
      type: 'discovery',
      g1: '',
      g2: '',
      ref: '',
      text: 'A highly rated discovery outside your usual genres.'
    };
  }
  if (topCombo && topCombo.a && topCombo.b) {
    return {
      type: 'combo',
      g1: topCombo.a,
      g2: topCombo.b,
      ref: '',
      text: `Matches your preferred ${topCombo.a} + ${topCombo.b} combination.`
    };
  }
  if (ctx.similarRatio >= 0.42 && ctx.bestAnchorRef) {
    return {
      type: 'similar',
      g1,
      g2,
      ref: ctx.bestAnchorRef,
      text: `Similar themes to your highly rated ${ctx.bestAnchorRef}.`
    };
  }
  if (g1 && g2) {
    return {
      type: 'pair',
      g1,
      g2,
      ref: '',
      text: `Pairs ${g1} and ${g2} to match your taste profile.`
    };
  }
  if (g1 && ctx.tagMatchCount >= 1) {
    return {
      type: 'theme',
      g1,
      g2: '',
      ref: '',
      text: `Matches your preferred ${g1} themes.`
    };
  }
  if (g1) {
    return {
      type: 'single',
      g1,
      g2: '',
      ref: '',
      text: `Aligned with your interest in ${g1}.`
    };
  }
  return {
    type: 'quality',
    g1: '',
    g2: '',
    ref: '',
    text: 'A well-rated pick chosen for quality and variety.'
  };
}

// ============================================================================
// LIBRARY / SEQUEL / FRANCHISE FILTERING & DIVERSITY SELECTION
// ============================================================================

/**
 * Checks whether a candidate should be excluded due to library membership,
 * franchise duplication, or un-watched required prequel.
 */
export function shouldExcludeCandidate(compact, profile, seenIds) {
  const id = Number(compact?.id || 0);
  if (id <= 0 || seenIds.has(id)) return true;
  if (profile.allLibraryIds?.has(id) || profile.excludedIds?.has(id)) return true;

  // Block adult content
  if ((compact?.g || []).some((g) => BLOCKED_ADULT_RE.test(g))) return true;
  if ((compact?.t || []).some((t) => BLOCKED_ADULT_RE.test(t.n || ''))) return true;

  // Normalized title match against entire library
  const tKeys = [compact?.te, compact?.tr, compact?.tn].map(normalizeTitleKey).filter(Boolean);
  if (tKeys.some((k) => profile.excludedTitles?.has(k))) return true;

  // Skip recaps/compilations/music videos that clutter recommendations
  if (compact?.fmt === 'MUSIC' || compact?.fmt === 'PV' || compact?.fmt === 'CM') return true;

  // Sequel predecessor gate: never recommend a SEQUEL whose PREQUEL isn't completed/watched
  const prequels = Array.isArray(compact?.pre) ? compact.pre : [];
  if (prequels.length > 0) {
    const watchedAnyPrequel = prequels.some((pid) => profile.completedIds?.has(pid));
    if (!watchedAnyPrequel) return true;
  }

  // Tight duplicate protection: skip direct summaries/compilations/side-stories of library items
  const relIds = Array.isArray(compact?.rel) ? compact.rel : [];
  if (
    (compact?.fmt === 'SPECIAL' || compact?.fmt === 'OVA') &&
    relIds.some((rid) => profile.allLibraryIds?.has(rid))
  ) {
    return true;
  }

  return false;
}

/**
 * Greedy diversity selector applied AFTER scoring (not an additive score bias).
 * Enforces franchise cap, soft genre cap, near-duplicate avoidance, and controlled discovery.
 */
export function selectDiversePage(scoredCandidates, targetCount = TASTE_ENGINE_CONFIG.pageTargetSize, sessionFranchiseCounts = new Map()) {
  const remaining = [...scoredCandidates].sort((a, b) => b._sortKey - a._sortKey);
  const selected = [];
  const pageFranchiseCounts = new Map();
  const pageGenreCounts = new Map();
  const maxGenreOnPage = Math.max(2, Math.ceil(targetCount * TASTE_ENGINE_CONFIG.maxGenreSharePerPage));
  const targetDiscoverySlots = Math.min(2, Math.max(1, Math.floor(targetCount / 6)));
  let discoveryPicked = 0;

  while (selected.length < targetCount && remaining.length > 0) {
    let bestIdx = -1;
    const wantDiscovery = selected.length >= 4 && discoveryPicked < targetDiscoverySlots;

    for (let i = 0; i < remaining.length; i++) {
      const c = remaining[i];
      const fKey = c.franchiseKey || c.id;
      const pCount = pageFranchiseCounts.get(fKey) || 0;
      const sCount = sessionFranchiseCounts.get(fKey) || 0;
      if (pCount >= TASTE_ENGINE_CONFIG.maxPerFranchisePerPage) continue;
      if (sCount >= TASTE_ENGINE_CONFIG.maxPerFranchisePerSession) continue;

      if (wantDiscovery && !c.isDiscovery) continue;

      const gCount = c.primaryGenre ? (pageGenreCounts.get(c.primaryGenre) || 0) : 0;
      if (c.primaryGenre && gCount >= maxGenreOnPage) continue;

      // Avoid placing near-identical anime consecutively
      const prev = selected[selected.length - 1];
      if (prev && tagJaccard(c.tags, prev.tags) >= TASTE_ENGINE_CONFIG.nearDuplicateJaccard) continue;

      bestIdx = i;
      break;
    }

    // Relax soft constraints gracefully if pool is tight (keep franchise hard cap!)
    if (bestIdx === -1) {
      for (let i = 0; i < remaining.length; i++) {
        const c = remaining[i];
        const fKey = c.franchiseKey || c.id;
        if ((pageFranchiseCounts.get(fKey) || 0) >= TASTE_ENGINE_CONFIG.maxPerFranchisePerPage) continue;
        bestIdx = i;
        break;
      }
    }
    if (bestIdx === -1) break;

    const [picked] = remaining.splice(bestIdx, 1);
    selected.push(picked);
    const fk = picked.franchiseKey || picked.id;
    pageFranchiseCounts.set(fk, (pageFranchiseCounts.get(fk) || 0) + 1);
    sessionFranchiseCounts.set(fk, (sessionFranchiseCounts.get(fk) || 0) + 1);
    if (picked.primaryGenre) {
      pageGenreCounts.set(picked.primaryGenre, (pageGenreCounts.get(picked.primaryGenre) || 0) + 1);
    }
    if (picked.isDiscovery) discoveryPicked += 1;
  }

  return { selected, leftover: remaining };
}
