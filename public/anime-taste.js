// ============================================================================
// ANIME UNIVERSE — MY ANIME TASTE ENGINE, SPIRAL CHART & INFINITE RECS
// Upgraded intelligent 100-point recommendation engine backed by hidden AniList
// tags (IDF-weighted, spoiler-filtered), genre/tag combinations, recency,
// favorites, feedback, Bayesian quality/confidence, sequel gating & diversity.
// Visible UI & spiral chart remain strictly the 18 official anime genres.
// ============================================================================

import {
  TASTE_ENGINE_CONFIG,
  TASTE_SCORING_WEIGHTS,
  buildExtendedTasteSignals,
  buildMediaMetaFields,
  compactAniListMedia,
  getCachedAnimeMeta,
  loadTasteFeedback,
  normalizeOfficialGenre,
  normalizeTitleKey,
  persistMetadataCache,
  recordTasteFeedback,
  saveCompactProfileSnapshot,
  scoreCandidateAgainstProfile,
  selectDiversePage,
  shouldExcludeCandidate
} from './anime-taste-engine.js?v=2.99.21';

export {
  TASTE_ENGINE_CONFIG,
  TASTE_SCORING_WEIGHTS,
  loadTasteFeedback,
  recordTasteFeedback
};

const CANONICAL_GENRE_COLORS = {
  Fantasy: '#B8A4FF',
  'Slice of Life': '#FFA896',
  Drama: '#E5D2AC',
  Mystery: '#9FE5B8',
  'Sci-Fi': '#C4B0FF',
  Romance: '#FFBCA8',
  Comedy: '#F0E0B8',
  Action: '#FF94A8',
  Adventure: '#8FD8FF',
  Psychological: '#D5A6FF',
  Thriller: '#FFB88C',
  Supernatural: '#9EE8E0',
  Horror: '#F29EB8',
  Sports: '#B4EA9C',
  Music: '#F7C9E8',
  Mecha: '#9BB8FF',
  'Mahou Shoujo': '#FFC4DC',
  Ecchi: '#F5C49E'
};

const COUNT_WORDS = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen'
];

// ============================================================================
// INSTANT MEMORY + LOCALSTORAGE CACHES (GENRES, PROFILE MEMO, PREFETCHED RECS)
// ============================================================================

const GENRE_CACHE_STORAGE_KEY = 'au_taste_genre_cache_v2';
const vaultGenreCache = new Map();
const attemptedHydrationIds = new Set();
const attemptedRecHydrationIds = new Set();
let genreHydrationInFlight = null;

// Signature-keyed profile memoization so re-renders cost 0ms
let lastProfileSignature = '';
let lastComputedProfile = null;

// Prefetched infinite-scroll recommendation session cache (keyed by profile.signature)
const REC_SESSION_TTL_MS = 15 * 60 * 1000;
const recSessionCache = new Map();
const recPrefetchInFlight = new Map();
const recDiversityState = new Map();

function loadVaultGenreCache() {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(GENRE_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        const id = Number(k);
        if (id > 0 && Array.isArray(v) && v.length > 0) {
          const clean = v.map(normalizeOfficialGenre).filter(Boolean);
          if (clean.length > 0) vaultGenreCache.set(id, clean);
        }
      }
    }
  } catch (_) {}
}

function saveVaultGenreCache() {
  if (typeof localStorage === 'undefined') return;
  try {
    const obj = {};
    vaultGenreCache.forEach((arr, id) => {
      obj[String(id)] = arr;
    });
    localStorage.setItem(GENRE_CACHE_STORAGE_KEY, JSON.stringify(obj));
  } catch (_) {}
}

loadVaultGenreCache();

function escapeTasteHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractOfficialGenres(rawGenres, animeId, knownById) {
  let raw = rawGenres;
  const hasRaw =
    (Array.isArray(raw) && raw.length > 0) ||
    (typeof raw === 'string' && raw.trim().length > 0);

  if (!hasRaw && animeId > 0) {
    const cachedMeta = getCachedAnimeMeta(animeId);
    if (cachedMeta?.g?.length) {
      raw = cachedMeta.g;
    } else if (vaultGenreCache.has(animeId)) {
      raw = vaultGenreCache.get(animeId);
    } else if (knownById && knownById.has(animeId)) {
      raw = knownById.get(animeId);
    }
  }

  let arr = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    arr = raw.split(/[,|]/);
  }

  const seen = new Set();
  const out = [];
  for (const g of arr) {
    const norm = normalizeOfficialGenre(g);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }

  if (out.length === 0 && animeId > 0 && vaultGenreCache.has(animeId)) {
    for (const g of vaultGenreCache.get(animeId)) {
      const norm = normalizeOfficialGenre(g);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
  }

  return out;
}

/**
 * Batched AniList metadata hydration for library entries missing genres, hidden
 * tags, vote distributions, or relations. Also hydrates recommendation edges
 * on a small top-anchor batch when requested.
 */
export async function hydrateMissingVaultGenres(ids = [], includeRecs = false) {
  const missing = [...new Set(ids.map(Number).filter((id) => {
    if (id <= 0) return false;
    const meta = getCachedAnimeMeta(id);
    if (!meta || !meta.mh) return !attemptedHydrationIds.has(id);
    if (includeRecs && !meta.rh) return !attemptedRecHydrationIds.has(id);
    return false;
  }))].slice(0, 50);

  if (missing.length === 0) return false;
  if (genreHydrationInFlight) return genreHydrationInFlight;

  missing.forEach((id) => {
    attemptedHydrationIds.add(id);
    if (includeRecs) attemptedRecHydrationIds.add(id);
  });

  genreHydrationInFlight = (async () => {
    try {
      const fields = buildMediaMetaFields(includeRecs);
      const query = `
        query ($ids: [Int]) {
          Page(perPage: 50) {
            media(id_in: $ids, type: ANIME) {
              ${fields}
            }
          }
        }
      `;
      const resp = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { ids: missing } })
      });
      if (!resp.ok) return false;
      const json = await resp.json();
      const media = json?.data?.Page?.media || [];
      let cachedAny = false;
      let visibleGenresChanged = false;
      for (const m of media) {
        const compact = compactAniListMedia(m);
        if (!compact) continue;
        cachedAny = true;
        if (compact.g.length > 0 && !vaultGenreCache.has(compact.id)) {
          vaultGenreCache.set(compact.id, compact.g);
          visibleGenresChanged = true;
        }
      }
      if (cachedAny) {
        persistMetadataCache();
      }
      if (visibleGenresChanged) {
        saveVaultGenreCache();
        lastProfileSignature = '';
        lastComputedProfile = null;
      }
      return visibleGenresChanged;
    } catch (_) {
      return false;
    } finally {
      genreHydrationInFlight = null;
    }
  })();

  return genreHydrationInFlight;
}

function buildInputSignature(vault, communityReviews, currentUserId, feedback) {
  const vList = Array.isArray(vault) ? vault : [];
  const cList = Array.isArray(communityReviews) ? communityReviews : [];
  const uid = String(currentUserId || '');
  let vHash = 0;
  for (let i = 0; i < vList.length; i++) {
    const it = vList[i];
    if (!it) continue;
    const id = Number(it.animeId || it.id || 0);
    const r = Math.round(Number(it.rating10 ?? it.rating ?? 0) * 10);
    const ep = Number(it.watchedEpisodeCount || 0);
    const fav = it.isFavorite || it.is_favorite ? 1 : 0;
    const st = String(it.status || '').charCodeAt(0) || 0;
    const gc = Array.isArray(it.genres) ? it.genres.length : 0;
    vHash = ((vHash * 31) ^ (id * 17 + r * 7 + ep * 3 + fav * 11 + st + gc)) | 0;
  }
  let cCount = 0;
  let cHash = 0;
  if (uid) {
    for (let i = 0; i < cList.length; i++) {
      const r = cList[i];
      if (!r || String(r.user_id || r.userId || '') !== uid) continue;
      cCount += 1;
      const id = Number(r.anime_id || r.animeId || 0);
      const rt = Math.round(Number(r.rating || 0) * 10);
      cHash = ((cHash * 31) ^ (id * 13 + rt * 5)) | 0;
    }
  }
  const fbCount =
    Object.keys(feedback?.liked || {}).length * 3 +
    Object.keys(feedback?.notInterested || {}).length * 5 +
    Object.keys(feedback?.alreadyWatched || {}).length * 7;
  return `v3:${vList.length}:${vHash}|${uid}:${cCount}:${cHash}|gc:${vaultGenreCache.size}|fb:${fbCount}`;
}

/**
 * Computes the user's upgraded Anime Taste profile:
 *  - Visible: strictly the 18 official anime genres for the spiral chart & chips
 *  - Hidden internally: IDF-weighted AniList MediaTags, tag pairs, genre combos,
 *    favorite/rating/recency weights, reference anchors, feedback, & confidence
 */
export function computeAnimeTasteProfile(
  vault,
  knownCatalog = null,
  communityReviews = null,
  currentUserId = null
) {
  const feedback = loadTasteFeedback(currentUserId);
  const signature = buildInputSignature(vault, communityReviews, currentUserId, feedback);
  if (lastComputedProfile && lastProfileSignature === signature) {
    return lastComputedProfile;
  }

  const list = Array.isArray(vault) ? vault : [];
  const cList = Array.isArray(communityReviews) ? communityReviews : [];
  const uid = String(currentUserId || '');

  const knownById = new Map();
  if (Array.isArray(knownCatalog)) {
    for (const c of knownCatalog) {
      const id = Number(c?.animeId || c?.id || 0);
      if (id > 0 && Array.isArray(c?.genres) && c.genres.length > 0) {
        knownById.set(id, c.genres);
      }
    }
  }

  const mergedEntries = new Map();
  let syntheticIdx = 0;

  for (const item of list) {
    if (!item) continue;
    const animeId = Number(item.animeId || item.id || 0);
    const key = animeId > 0 ? `id:${animeId}` : `syn:${++syntheticIdx}`;
    const status = String(item.status || '').toLowerCase();
    const rawRating = Number(item.rating10 ?? item.rating ?? 0);
    const watchedEps = Number(item.watchedEpisodeCount || 0);

    const isCompleted = status === 'completed' || Boolean(item.isWatched);
    const isDropped = status === 'dropped';
    const isWatching =
      status === 'watching' || status === 'rewatching' || (!isCompleted && !isDropped && watchedEps > 0);
    const isRated = Number.isFinite(rawRating) && rawRating > 0;
    const isOnHold = status === 'on_hold';
    const isFavorite = Boolean(item.isFavorite || item.is_favorite);

    const titles = [item.titleEnglish, item.titleRomaji, item.titleNative, item.title].filter(Boolean);
    const displayTitle = item.titleEnglish || item.titleRomaji || item.title || '';
    const genres = extractOfficialGenres(item.genres, animeId, knownById);

    mergedEntries.set(key, {
      animeId,
      isCompleted,
      isDropped,
      isWatching,
      isOnHold,
      isRated,
      isFavorite,
      rawRating: isRated ? rawRating : 0,
      updatedAt: item.dateCompleted || item.updatedAt || item.dateAdded || null,
      franchiseId: Number(item.franchiseId || item.franchise_id || 0),
      parentAnimeId: Number(item.parentAnimeId || item.parent_anime_id || 0),
      titles,
      displayTitle,
      genres
    });
  }

  if (uid && cList.length > 0) {
    for (const rev of cList) {
      if (!rev || String(rev.user_id || rev.userId || '') !== uid) continue;
      const animeId = Number(rev.anime_id || rev.animeId || 0);
      if (animeId <= 0) continue;
      const key = `id:${animeId}`;
      const revRating = Number(rev.rating || 0);
      const revRated = Number.isFinite(revRating) && revRating > 0;
      const revHasNotes = Boolean(String(rev.review_notes || rev.reviewNotes || '').trim());
      if (!revRated && !revHasNotes) continue;

      const revGenres = extractOfficialGenres(rev.genres, animeId, knownById);
      const revTitle = String(rev.anime_title || rev.animeTitle || '').trim();
      const existing = mergedEntries.get(key);

      if (existing) {
        if (!existing.isRated && revRated) {
          existing.isRated = true;
          existing.rawRating = revRating;
        }
        if (!existing.updatedAt && rev.updated_at) existing.updatedAt = rev.updated_at;
        if (existing.genres.length === 0 && revGenres.length > 0) {
          existing.genres = revGenres;
        } else if (revGenres.length > 0) {
          const set = new Set(existing.genres);
          for (const g of revGenres) {
            if (!set.has(g)) {
              set.add(g);
              existing.genres.push(g);
            }
          }
        }
        if (revTitle) {
          existing.titles.push(revTitle);
          if (!existing.displayTitle) existing.displayTitle = revTitle;
        }
      } else {
        mergedEntries.set(key, {
          animeId,
          isCompleted: false,
          isDropped: false,
          isWatching: false,
          isOnHold: false,
          isRated: revRated,
          isFavorite: false,
          rawRating: revRated ? revRating : 0,
          updatedAt: rev.updated_at || null,
          franchiseId: 0,
          parentAnimeId: 0,
          titles: revTitle ? [revTitle] : [],
          displayTitle: revTitle,
          genres: revGenres
        });
      }
    }
  }

  const ext = buildExtendedTasteSignals(mergedEntries, feedback);

  const positiveEntries = Array.from(ext.genreScoreMap.entries())
    .filter(([, data]) => data.score > 0.05)
    .sort((a, b) => b[1].score - a[1].score);

  let computedGenres = [];
  if (positiveEntries.length > 0) {
    const maxRaw = positiveEntries[0][1].score;
    const topCeiling = Math.min(96, Math.round(80 + Math.min(16, maxRaw * 1.15)));

    computedGenres = positiveEntries.map(([name, data]) => {
      const ratio = maxRaw > 0 ? data.score / maxRaw : 0;
      const pct = Math.round(Math.min(98, Math.max(8, Math.pow(ratio, 0.78) * topCeiling)));
      return {
        name,
        value: pct,
        color: CANONICAL_GENRE_COLORS[name] || '#D4B98C',
        bestRefTitle: data.bestRefTitle || ''
      };
    });
  }

  const genreColorMap = new Map(computedGenres.map((g) => [g.name, g.color]));
  const genreValueMap = new Map(computedGenres.map((g) => [g.name, g.value]));
  const genreRefMap = new Map(computedGenres.map((g) => [g.name, g.bestRefTitle || '']));

  const result = {
    signature,
    userId: uid,
    genres: computedGenres,
    totalAnalyzedSeries: ext.behavioralCount,
    hasRealTaste: computedGenres.length > 0,
    excludedIds: ext.allLibraryIds,
    allLibraryIds: ext.allLibraryIds,
    completedIds: ext.completedIds,
    watchedFranchiseKeys: ext.watchedFranchiseKeys,
    excludedTitles: ext.excludedTitles,
    // Strictly items with ZERO visible genres (prevents hidden-tag hydration from triggering UI re-renders)
    missingGenreIds: Array.from(mergedEntries.values())
      .filter((e) => e.animeId > 0 && e.genres.length === 0 && !vaultGenreCache.has(e.animeId))
      .map((e) => e.animeId),
    missingMetaIds: ext.missingMetaIds,
    genreColorMap,
    genreValueMap,
    genreRefMap,
    // Internal hidden intelligence (never displayed directly as raw tag pills)
    topHiddenTags: ext.topHiddenTags,
    hiddenTagWeightMap: ext.hiddenTagWeightMap,
    negativeTagMap: ext.negativeTagMap,
    maxTagWeight: ext.maxTagWeight,
    topGenreCombos: ext.topGenreCombos,
    genreComboMap: ext.genreComboMap,
    tagPairMap: ext.tagPairMap,
    genreTagMap: ext.genreTagMap,
    anchors: ext.anchors,
    anchorRecMap: ext.anchorRecMap,
    confidence: ext.confidence,
    ratedCount: ext.ratedCount,
    favoriteCount: ext.favoriteCount
  };

  lastProfileSignature = signature;
  lastComputedProfile = result;
  saveCompactProfileSnapshot(uid, result);
  return result;
}

// ============================================================================
// INFINITE-SCROLL 3-STAGE ANILIST RECOMMENDATIONS + BACKGROUND PREFETCH CACHE
// ============================================================================

function formatWhyHtmlFromSignal(signal) {
  if (!signal) return 'A well-rated pick chosen for quality and variety.';
  switch (signal.type) {
    case 'discovery':
      return 'A highly rated discovery outside your usual genres.';
    case 'combo':
      return `Matches your preferred <em>${escapeTasteHtml(signal.g1)}</em> + <em>${escapeTasteHtml(signal.g2)}</em> combination.`;
    case 'similar':
      return `Similar themes to your highly rated ${escapeTasteHtml(signal.ref)}.`;
    case 'pair':
      return `Pairs <em>${escapeTasteHtml(signal.g1)}</em> and <em>${escapeTasteHtml(signal.g2)}</em> to match your taste profile.`;
    case 'theme':
      return `Matches your preferred <em>${escapeTasteHtml(signal.g1)}</em> themes.`;
    case 'single':
      return `Aligned with your interest in <em>${escapeTasteHtml(signal.g1)}</em>.`;
    default:
      return 'A well-rated pick chosen for quality and variety.';
  }
}

function toRecommendationCard(scored, profile) {
  const c = scored.compact;
  const title = c.te || c.tr || c.tn || 'Untitled';
  const tags = [...scored.genres]
    .sort((a, b) => (profile.genreValueMap.get(b) || 0) - (profile.genreValueMap.get(a) || 0))
    .slice(0, 2)
    .map((name) => ({
      name,
      color: profile.genreColorMap.get(name) || CANONICAL_GENRE_COLORS[name] || '#D4B98C'
    }));

  return {
    anilistId: c.id,
    title,
    year: c.y > 0 ? String(c.y) : '—',
    eps: c.e > 0 ? `${c.e} eps` : 'Series',
    match: scored.match,
    coverImage: c.img || '',
    tags,
    whyHtml: formatWhyHtmlFromSignal(scored.whySignal),
    _sortKey: scored._sortKey,
    _metrics: scored._metrics,
    _franchiseKey: scored.franchiseKey
  };
}

export function getCachedTasteRecommendations(profile) {
  if (!profile || !profile.signature) return null;
  const entry = recSessionCache.get(profile.signature);
  if (!entry) return null;
  if (Date.now() - entry.ts > REC_SESSION_TTL_MS) {
    recSessionCache.delete(profile.signature);
    recDiversityState.delete(profile.signature);
    return null;
  }
  return entry;
}

export function prefetchAnimeTasteRecommendations(profile) {
  if (!profile || !profile.hasRealTaste || !profile.signature) return Promise.resolve(null);
  const existing = getCachedTasteRecommendations(profile);
  if (existing && existing.items.length > 0) return Promise.resolve(existing);
  if (recPrefetchInFlight.has(profile.signature)) {
    return recPrefetchInFlight.get(profile.signature);
  }

  const seenIds = new Set();
  const promise = fetchAnimeTasteRecommendationsPage(profile, { page: 1, stage: 1, seenIds })
    .then((res) => {
      if (res.items.length > 0) {
        const session = {
          ts: Date.now(),
          items: res.items,
          nextPage: res.nextPage,
          nextStage: res.nextStage,
          hasMore: res.hasMore,
          seenIds
        };
        recSessionCache.set(profile.signature, session);
        return session;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      recPrefetchInFlight.delete(profile.signature);
    });

  recPrefetchInFlight.set(profile.signature, promise);
  return promise;
}

export function updateCachedTasteRecommendations(profile, items, nextPage, nextStage, hasMore, seenIds) {
  if (!profile || !profile.signature) return;
  recSessionCache.set(profile.signature, {
    ts: Date.now(),
    items,
    nextPage,
    nextStage,
    hasMore,
    seenIds
  });
}

function getOrCreateDiversityState(signature) {
  if (!recDiversityState.has(signature)) {
    recDiversityState.set(signature, {
      sessionFranchiseCounts: new Map(),
      leftoverPool: [],
      totalCandidatesFetched: 0,
      anchorsHydrated: false
    });
  }
  return recDiversityState.get(signature);
}

/**
 * Upgraded 3-stage AniList recommendation fetcher:
 *   Stage 1: Strong personal matches (top 4 main genres + top hidden tags + anchor recs)
 *   Stage 2: Extended taste matches (all positive genres + additional hidden tags)
 *   Stage 3: Quality-based discovery (high Bayesian quality outside top 2 genres)
 */
export async function fetchAnimeTasteRecommendationsPage(profile, cursor = {}) {
  if (!profile || !profile.hasRealTaste || profile.genres.length === 0) {
    return { items: [], nextPage: 1, nextStage: 1, hasMore: false, error: null };
  }

  let stage = Number(cursor.stage || 1);
  let page = Number(cursor.page || 1);
  const seenIds = cursor.seenIds instanceof Set ? cursor.seenIds : new Set();
  const divState = getOrCreateDiversityState(profile.signature);

  // One-time silent background hydration for hidden tags/stats & anchor recommendation edges
  // (never triggers full-page renderApp() or resets spiral chart / scroll position)
  if (!divState.metaHydrated && Array.isArray(profile.missingMetaIds) && profile.missingMetaIds.length > 0) {
    divState.metaHydrated = true;
    hydrateMissingVaultGenres(profile.missingMetaIds.slice(0, 50), false).catch(() => {});
  } else if (!divState.anchorsHydrated && Array.isArray(profile.anchors) && profile.anchors.length > 0) {
    divState.anchorsHydrated = true;
    const anchorIds = profile.anchors.slice(0, 6).map((a) => a.id);
    hydrateMissingVaultGenres(anchorIds, true).catch(() => {});
  }

  const topGenres = profile.genres.slice(0, Math.min(4, profile.genres.length)).map((g) => g.name);
  const allGenres = profile.genres.map((g) => g.name);
  const avoidGenresStage3 = profile.genres.slice(0, Math.min(2, profile.genres.length)).map((g) => g.name);
  const topTagNames = (profile.topHiddenTags || []).slice(0, 6).map((t) => t.name);
  const extTagNames = (profile.topHiddenTags || []).slice(0, 14).map((t) => t.name);
  const excludeSample = Array.from(profile.allLibraryIds || profile.excludedIds || []).slice(0, 250);

  const mediaFields = buildMediaMetaFields(false);
  const query = `
    query (
      $page: Int,
      $perPage: Int,
      $genres: [String],
      $genreNotIn: [String],
      $tags: [String],
      $minScore: Int,
      $excludeIds: [Int],
      $sort: [MediaSort]
    ) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
          currentPage
        }
        media(
          type: ANIME,
          genre_in: $genres,
          genre_not_in: $genreNotIn,
          tag_in: $tags,
          averageScore_greater: $minScore,
          id_not_in: $excludeIds,
          isAdult: false,
          sort: $sort
        ) {
          ${mediaFields}
        }
      }
    }
  `;

  // Start with leftover diverse candidates from previous fetch to minimize API requests
  const candidatePool = divState.leftoverPool.splice(0, 40);
  let attempts = 0;
  let hasMore = true;

  // On Stage 1 Page 1, seed any already-hydrated AniList anchor recommendation IDs directly
  if (stage === 1 && page === 1 && profile.anchorRecMap?.size > 0) {
    const recIds = Array.from(profile.anchorRecMap.keys())
      .filter((id) => !seenIds.has(id) && !profile.allLibraryIds?.has(id))
      .slice(0, 24);
    for (const rid of recIds) {
      const cached = getCachedAnimeMeta(rid);
      if (cached && !shouldExcludeCandidate(cached, profile, seenIds)) {
        seenIds.add(cached.id);
        candidatePool.push(scoreCandidateAgainstProfile(cached, profile, 1));
      }
    }
  }

  while (
    candidatePool.length < TASTE_ENGINE_CONFIG.pageTargetSize * 2 &&
    attempts < 2 &&
    hasMore &&
    divState.totalCandidatesFetched < TASTE_ENGINE_CONFIG.maxCandidatesPerSession
  ) {
    attempts += 1;

    let variables;
    if (stage === 1) {
      variables = {
        page,
        perPage: 30,
        genres: topGenres,
        tags: topTagNames.length > 0 && page === 1 ? topTagNames : undefined,
        minScore: 55,
        excludeIds: excludeSample.length > 0 ? excludeSample : undefined,
        sort: ['SCORE_DESC', 'POPULARITY_DESC']
      };
    } else if (stage === 2) {
      variables = {
        page,
        perPage: 30,
        genres: allGenres,
        tags: extTagNames.length > 0 && page <= 2 ? extTagNames : undefined,
        minScore: 58,
        excludeIds: excludeSample.length > 0 ? excludeSample : undefined,
        sort: ['POPULARITY_DESC', 'SCORE_DESC']
      };
    } else {
      // Stage 3: Quality-based discovery outside the user's top 2 genres
      variables = {
        page,
        perPage: 30,
        genreNotIn: avoidGenresStage3.length > 0 ? avoidGenresStage3 : undefined,
        minScore: 76,
        excludeIds: excludeSample.length > 0 ? excludeSample : undefined,
        sort: ['SCORE_DESC']
      };
    }

    try {
      const resp = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables })
      });
      if (!resp.ok) {
        return {
          items: selectDiversePage(candidatePool, TASTE_ENGINE_CONFIG.pageTargetSize, divState.sessionFranchiseCounts)
            .selected.map((s) => toRecommendationCard(s, profile)),
          nextPage: page,
          nextStage: stage,
          hasMore: true,
          error: resp.status === 429 ? 'rate_limit' : 'network'
        };
      }
      const json = await resp.json();
      const pageData = json?.data?.Page;
      const mediaList = Array.isArray(pageData?.media) ? pageData.media : [];
      const pageHasNext = Boolean(pageData?.pageInfo?.hasNextPage);
      let cachedAny = false;

      for (const m of mediaList) {
        const compact = compactAniListMedia(m);
        if (!compact) continue;
        cachedAny = true;
        divState.totalCandidatesFetched += 1;
        if (shouldExcludeCandidate(compact, profile, seenIds)) continue;
        seenIds.add(compact.id);
        candidatePool.push(scoreCandidateAgainstProfile(compact, profile, stage));
      }
      if (cachedAny) persistMetadataCache();

      // Advance stage cleanly when thin tag filter returns empty or page ends
      if (stage === 1 && page === 1 && topTagNames.length > 0 && mediaList.length < 8) {
        // Retry stage 1 without tight tag filter on next attempt
        topTagNames.length = 0;
      } else if (pageHasNext && page < 12) {
        page += 1;
      } else if (stage < 3) {
        stage += 1;
        page = 1;
      } else {
        hasMore = false;
      }
    } catch (_) {
      return {
        items: selectDiversePage(candidatePool, TASTE_ENGINE_CONFIG.pageTargetSize, divState.sessionFranchiseCounts)
          .selected.map((s) => toRecommendationCard(s, profile)),
        nextPage: page,
        nextStage: stage,
        hasMore: true,
        error: 'network'
      };
    }
  }

  if (divState.totalCandidatesFetched >= TASTE_ENGINE_CONFIG.maxCandidatesPerSession && candidatePool.length === 0) {
    hasMore = false;
  }

  const { selected, leftover } = selectDiversePage(
    candidatePool,
    TASTE_ENGINE_CONFIG.pageTargetSize,
    divState.sessionFranchiseCounts
  );
  divState.leftoverPool = leftover.slice(0, 60);

  return {
    items: selected.map((s) => toRecommendationCard(s, profile)),
    nextPage: page,
    nextStage: stage,
    hasMore: hasMore || divState.leftoverPool.length > 0,
    error: null
  };
}

// ============================================================================
// LIGHTWEIGHT 60FPS SPIRAL BAR CHART SVG (ZERO GPU DROP-SHADOWS / ZERO BLUR)
// ============================================================================

function buildArchimedeanBarPath(cx, cy, rStart, spiralDrop, startAngle, sweepAngle, steps = 44) {
  const pts = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const angle = startAngle + t * sweepAngle;
    const r = Math.max(12, rStart - spiralDrop * t);
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    pts.push(`${s === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

export function renderAnimeTasteMiniSpiralSvg(genres) {
  const list = Array.isArray(genres) ? genres.slice(0, 6) : [];
  const cx = 44;
  const cy = 44;

  if (list.length === 0) {
    return `
      <svg viewBox="0 0 88 88" class="taste-mini-spiral-svg" aria-hidden="true">
        <circle cx="${cx}" cy="${cy}" r="30" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="3" stroke-dasharray="4 4"/>
        <circle cx="${cx}" cy="${cy}" r="20" fill="none" stroke="rgba(212,185,140,0.22)" stroke-width="3"/>
        <circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="rgba(184,164,255,0.28)" stroke-width="2.5"/>
        <circle cx="${cx}" cy="${cy}" r="2.2" fill="#D4B98C"/>
      </svg>
    `;
  }

  const rOuter = 35;
  const rInner = 11;
  const n = list.length;
  const step = (rOuter - rInner) / Math.max(n, 1);
  const barW = Math.min(4.4, Math.max(2.6, step * 0.62));
  const maxSweep = Math.PI * 1.72;
  const startAngle = -Math.PI / 2;

  const tracks = list
    .map((g, i) => {
      const rStart = rOuter - i * step;
      const drop = step * 0.45;
      const bgD = buildArchimedeanBarPath(cx, cy, rStart, drop, startAngle, maxSweep, 28);
      const valSweep = Math.max(0.28, (Math.max(8, Math.min(100, g.value)) / 100) * maxSweep);
      const fgD = buildArchimedeanBarPath(cx, cy, rStart, drop * (valSweep / maxSweep), startAngle, valSweep, 28);
      return `
        <path d="${bgD}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="${barW.toFixed(1)}" stroke-linecap="round"/>
        <path d="${fgD}" fill="none" stroke="${g.color}" stroke-width="${barW.toFixed(1)}" stroke-linecap="round" opacity="0.96"/>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 88 88" class="taste-mini-spiral-svg" aria-hidden="true">
      ${tracks}
      <circle cx="${cx}" cy="${cy}" r="2.1" fill="#F4F4FA" opacity="0.95"/>
    </svg>
  `;
}

function renderFullSpiralChartSvg(genres) {
  const CX = 320;
  const CY = 320;
  const n = genres.length;
  const R_OUTER = 256;
  const R_INNER = n > 14 ? 64 : n > 10 ? 76 : 90;
  const trackStep = (R_OUTER - R_INNER) / Math.max(n, 1);
  const barWidth = Math.min(19, Math.max(7.2, trackStep * 0.64));
  const spiralDrop = Math.min(trackStep * 0.54, 13);
  const START_ANGLE = -Math.PI / 2;
  const MAX_SWEEP = Math.PI * 1.66;

  const scaleMarks = [
    { frac: 0, label: '0%' },
    { frac: 0.25, label: '25%' },
    { frac: 0.5, label: '50%' },
    { frac: 0.75, label: '75%' },
    { frac: 1.0, label: '100%' }
  ];

  const scaleLinesHtml = scaleMarks
    .map((m) => {
      const a = START_ANGLE + m.frac * MAX_SWEEP;
      const x1 = CX + (R_INNER - 10) * Math.cos(a);
      const y1 = CY + (R_INNER - 10) * Math.sin(a);
      const x2 = CX + (R_OUTER + 14) * Math.cos(a);
      const y2 = CY + (R_OUTER + 14) * Math.sin(a);
      const lx = CX + (R_OUTER + 28) * Math.cos(a);
      const ly = CY + (R_OUTER + 28) * Math.sin(a) + 3.5;
      const anchor = Math.cos(a) > 0.22 ? 'start' : Math.cos(a) < -0.22 ? 'end' : 'middle';
      return `
        <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
          stroke="rgba(255,255,255,${m.frac === 0 ? '0.16' : '0.06'})"
          stroke-width="${m.frac === 0 ? '1.2' : '1'}"
          stroke-dasharray="${m.frac === 0 ? 'none' : '3 5'}"/>
        <text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" class="au-taste-scale-tick">${m.label}</text>
      `;
    })
    .join('');

  const topGenre = genres[0];

  const barsHtml = genres
    .map((g, i) => {
      const rStart = R_OUTER - i * trackStep;
      const valueFrac = Math.max(0.08, Math.min(1, g.value / 100));
      const valSweep = valueFrac * MAX_SWEEP;

      const trackD = buildArchimedeanBarPath(CX, CY, rStart, spiralDrop, START_ANGLE, MAX_SWEEP, 44);
      const barD = buildArchimedeanBarPath(
        CX,
        CY,
        rStart,
        spiralDrop * valueFrac,
        START_ANGLE,
        valSweep,
        Math.max(20, Math.round(44 * valueFrac))
      );

      const endAngle = START_ANGLE + valSweep;
      const endR = Math.max(12, rStart - spiralDrop * valueFrac);
      const tipX = CX + endR * Math.cos(endAngle);
      const tipY = CY + endR * Math.sin(endAngle);

      const labelX = CX - 12;
      const labelY = CY - rStart + 3.5;
      const showInlineLabel = trackStep >= 11.2;

      const barDelay = (0.06 + i * 0.032).toFixed(2);
      const labelDelay = (0.22 + i * 0.025).toFixed(2);

      const inlineLabelHtml = showInlineLabel
        ? `
          <text
            class="au-taste-axis-label ${n > 10 ? 'is-compact' : ''}"
            x="${labelX.toFixed(1)}"
            y="${labelY.toFixed(1)}"
            text-anchor="end"
            style="animation-delay:${labelDelay}s;"
          >
            <tspan class="au-taste-axis-name" fill="${g.color}">${escapeTasteHtml(g.name)}</tspan>
            <tspan class="au-taste-axis-pct" fill="#D4B98C"> ${g.value}%</tspan>
          </text>
        `
        : '';

      return `
        <g
          class="au-taste-spiral-group"
          data-taste-spiral-genre="${escapeTasteHtml(g.name)}"
          data-taste-spiral-pct="${g.value}"
          data-taste-spiral-color="${g.color}"
        >
          <path
            class="au-taste-spiral-track"
            d="${trackD}"
            fill="none"
            stroke="rgba(255,255,255,0.05)"
            stroke-width="${barWidth.toFixed(1)}"
            stroke-linecap="round"
          />
          <path
            class="au-taste-spiral-bar"
            d="${barD}"
            fill="none"
            stroke="${g.color}"
            stroke-width="${barWidth.toFixed(1)}"
            stroke-linecap="round"
            pathLength="1"
            style="animation-delay:${barDelay}s;"
          />
          <circle
            class="au-taste-tip-node"
            cx="${tipX.toFixed(1)}"
            cy="${tipY.toFixed(1)}"
            r="${Math.max(2.3, barWidth * 0.23).toFixed(1)}"
            fill="#F4F4FA"
            style="animation-delay:${labelDelay}s;"
          />
          ${inlineLabelHtml}
        </g>
      `;
    })
    .join('');

  const hubRadius = Math.max(38, R_INNER - 16);

  return `
    <svg
      class="au-taste-chart-svg"
      viewBox="-24 -12 688 664"
      role="img"
      aria-label="My Anime Taste spiral chart with ${n} genres"
    >
      <defs>
        <radialGradient id="auTasteHubBg" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#141426" stop-opacity="0.96"/>
          <stop offset="100%" stop-color="#080812" stop-opacity="0.92"/>
        </radialGradient>
      </defs>
      ${scaleLinesHtml}
      ${barsHtml}
      <g class="au-taste-chart-hub">
        <circle cx="${CX}" cy="${CY}" r="${hubRadius.toFixed(1)}" fill="url(#auTasteHubBg)" stroke="rgba(212,185,140,0.28)" stroke-width="1"/>
        <text
          id="au-taste-hub-pct"
          x="${CX}"
          y="${(CY - 2).toFixed(1)}"
          text-anchor="middle"
          class="au-taste-hub-pct"
          fill="${topGenre ? topGenre.color : '#F4F4FA'}"
        >${topGenre ? `${topGenre.value}%` : '—'}</text>
        <text
          id="au-taste-hub-name"
          x="${CX}"
          y="${(CY + 18).toFixed(1)}"
          text-anchor="middle"
          class="au-taste-hub-name"
        >${topGenre ? escapeTasteHtml(topGenre.name) : ''}</text>
      </g>
    </svg>
  `;
}

export function renderTasteRecommendationCardHtml(rec, delaySec = 0) {
  const ringColor = rec.match >= 88 ? '#B8A4FF' : '#FFA896';
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = (circumference * (1 - rec.match / 100)).toFixed(2);
  const hasPoster = Boolean(rec.coverImage);
  const cardDelay = Number(delaySec || 0).toFixed(2);

  const tagsHtml = (rec.tags || [])
    .map(
      (t) =>
        `<span class="au-taste-tag" style="background:${t.color}24;color:${t.color};">${escapeTasteHtml(t.name)}</span>`
    )
    .join('');

  return `
    <article
      class="poster-tracker-card au-taste-poster-card"
      role="button"
      tabindex="0"
      data-taste-open-anime="${rec.anilistId}"
      style="animation-delay:${cardDelay}s;"
    >
      <div class="poster-frame au-taste-poster-frame ${hasPoster ? '' : 'is-loading'}">
        <img
          class="au-taste-poster-img ${hasPoster ? 'is-loaded' : ''}"
          data-taste-poster-img="${rec.anilistId}"
          src="${hasPoster ? escapeTasteHtml(rec.coverImage) : ''}"
          alt="${escapeTasteHtml(rec.title)} poster"
          loading="lazy"
          decoding="async"
        />
        <div class="poster-scrim"></div>
        <div class="poster-top-right">
          <div class="au-taste-match au-taste-match-overlay" aria-label="${rec.match}% taste match">
            <svg viewBox="0 0 42 42" class="au-taste-match-svg">
              <circle class="au-taste-match-track" cx="21" cy="21" r="${radius}" />
              <circle
                class="au-taste-match-arc"
                cx="21"
                cy="21"
                r="${radius}"
                stroke="${ringColor}"
                stroke-dasharray="${circumference.toFixed(2)}"
                stroke-dashoffset="${dashOffset}"
              />
            </svg>
            <span class="au-taste-match-num">${rec.match}<em>%</em></span>
          </div>
        </div>
        <div class="poster-bottom-left au-taste-poster-meta">
          ${escapeTasteHtml(rec.year)} · ${escapeTasteHtml(rec.eps)}
        </div>
      </div>
      <div class="poster-info-col au-taste-poster-info">
        <h3 class="poster-card-title au-taste-rec-title">${escapeTasteHtml(rec.title)}</h3>
        <div class="au-taste-tags">${tagsHtml}</div>
        <p class="au-taste-why">${rec.whyHtml}</p>
      </div>
    </article>
  `;
}

/**
 * Renders the "My Anime Taste" screen with instant cached cards, crisp 60fps
 * spiral bar chart, and zero mention of "library", "community", or "live".
 */
export function renderAnimeTasteScreenHtml(
  vault,
  knownCatalog = null,
  communityReviews = null,
  currentUserId = null
) {
  const profile = computeAnimeTasteProfile(vault, knownCatalog, communityReviews, currentUserId);
  const { genres, hasRealTaste, missingGenreIds } = profile;
  const genreCount = genres.length;
  const countWord = COUNT_WORDS[genreCount] || String(genreCount);
  const genreNoun = genreCount === 1 ? 'genre' : 'genres';
  const verb = genreCount === 1 ? 'shapes' : 'shape';

  if (!hasRealTaste) {
    const isSyncingGenres = missingGenreIds.length > 0;
    return `
      <section class="au-taste-page" aria-label="My Anime Taste" data-taste-empty="true">
        <div class="au-taste-ambient" aria-hidden="true"></div>
        <div class="au-taste-frame">
          <header class="au-taste-top">
            <div class="au-taste-top-row">
              <div class="au-taste-mark-group">
                <button
                  type="button"
                  id="btn-taste-back"
                  class="au-taste-back-btn"
                  aria-label="Back to Profile"
                  title="Back to Profile"
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M15 18l-6-6 6-6"/>
                  </svg>
                </button>
                <div class="au-taste-mark">
                  <span class="au-taste-mark-dot" aria-hidden="true"></span>
                  <span>My Anime Taste</span>
                </div>
              </div>
            </div>
            <h1 class="au-taste-headline">
              ${isSyncingGenres ? 'Preparing your <em>taste chart</em>…' : 'Your taste chart is <em>waiting</em>.'}
            </h1>
          </header>

          <div class="au-taste-empty-card">
            ${
              isSyncingGenres
                ? `<div class="au-taste-spinner" aria-hidden="true"></div>
                   <p class="au-taste-empty-copy">Loading genre details for your anime.</p>`
                : `<p class="au-taste-empty-title">No taste data yet</p>
                   <p class="au-taste-empty-copy">Watch, finish, or rate anime and your genre spiral and personalized recommendations will appear here.</p>`
            }
          </div>
        </div>
      </section>
    `;
  }

  const cachedRecs = getCachedTasteRecommendations(profile);
  const initialCardsHtml = cachedRecs && cachedRecs.items.length > 0
    ? cachedRecs.items.map((rec, i) => renderTasteRecommendationCardHtml(rec, Math.min(i * 0.025, 0.2))).join('')
    : '';

  const allGenresListHtml = genres
    .map(
      (g) => `
        <button
          type="button"
          class="au-taste-genre-chip"
          data-taste-chip-genre="${escapeTasteHtml(g.name)}"
          data-taste-chip-pct="${g.value}"
          data-taste-chip-color="${g.color}"
          style="--chip-col:${g.color};border-color:${g.color}40;background:${g.color}16;"
        >
          <span class="au-taste-genre-chip-dot" style="background:${g.color};"></span>
          <span class="au-taste-genre-chip-name">${escapeTasteHtml(g.name)}</span>
          <span class="au-taste-genre-chip-pct">${g.value}%</span>
        </button>
      `
    )
    .join('');

  return `
    <section class="au-taste-page" aria-label="My Anime Taste" data-taste-active="true">
      <div class="au-taste-ambient" aria-hidden="true"></div>

      <div class="au-taste-frame">
        <header class="au-taste-top">
          <div class="au-taste-top-row">
            <div class="au-taste-mark-group">
              <button
                type="button"
                id="btn-taste-back"
                class="au-taste-back-btn"
                aria-label="Back to Profile"
                title="Back to Profile"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M15 18l-6-6 6-6"/>
                </svg>
              </button>
              <div class="au-taste-mark">
                <span class="au-taste-mark-dot" aria-hidden="true"></span>
                <span>My Anime Taste</span>
              </div>
            </div>
            <div class="au-taste-top-sub">
              <span>${genreCount} ${genreNoun}</span>
            </div>
          </div>
          <h1 class="au-taste-headline">
            ${escapeTasteHtml(countWord)} ${genreNoun} <em>${verb} you</em>.
          </h1>
        </header>

        <div class="au-taste-chart-section">
          <div class="au-taste-chart-wrap" id="au-taste-chart-wrap">
            <div class="au-taste-chart-glow" aria-hidden="true"></div>
            ${renderFullSpiralChartSvg(genres)}
          </div>
          <div class="au-taste-chart-genre-list" role="list" aria-label="All genres in spiral chart">
            ${allGenresListHtml}
          </div>
        </div>

        <div class="au-taste-sec">
          <div class="au-taste-sec-label">
            <span>Recommendations</span>
            <span class="au-taste-sec-rule" aria-hidden="true"></span>
          </div>
          <p class="au-taste-sec-intro">Fresh picks matched to your taste — nothing you have already watched.</p>
        </div>

        <div class="poster-grid au-taste-poster-grid" id="au-taste-poster-grid">${initialCardsHtml}</div>

        <div class="au-taste-infinite-sentinel" id="au-taste-infinite-sentinel" aria-live="polite">
          ${
            initialCardsHtml
              ? ''
              : '<div class="au-taste-spinner" aria-hidden="true"></div><span class="au-taste-sentinel-label">Loading recommendations…</span>'
          }
        </div>
      </div>
    </section>
  `;
}
