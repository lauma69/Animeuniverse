// ============================================================================
// ANIME UNIVERSE — ANIME TASTE ENGINE, SPIRAL BAR CHART & INFINITE RECS
// 100% real behavioral taste profile (Rated, Finished, Watching, Dropped),
// true Archimedean spiral bar chart plotting all detected genres, and
// infinite-scroll live AniList recommendations in Explore-sized 2:3 cards.
// ============================================================================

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

const DISTINCT_PALETTE_POOL = [
  '#B8A4FF', // violet
  '#FFA896', // coral
  '#E5D2AC', // warm gold
  '#9FE5B8', // mint green
  '#C4B0FF', // lavender
  '#FFBCA8', // peach
  '#F0E0B8', // cream
  '#8FD8FF', // sky ice
  '#FF94A8', // rose coral
  '#9EE8E0', // aqua mist
  '#D5A6FF', // orchid
  '#B4EA9C', // spring sage
  '#FFB88C', // apricot
  '#F7C9E8', // blush quartz
  '#9BB8FF', // periwinkle
  '#F29EB8', // berry silk
  '#FFC4DC', // sakura
  '#F5C49E'  // amber cream
];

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
  'Twelve'
];

// ============================================================================
// REAL ANILIST GENRE CACHE (for vault items missing local genres — NEVER faked)
// ============================================================================

const GENRE_CACHE_STORAGE_KEY = 'au_taste_genre_cache_v1';
const vaultGenreCache = new Map();
let genreHydrationInFlight = null;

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
          vaultGenreCache.set(id, v.map(String));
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

function normalizeTitleKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/['’`":!?,.\-()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeGenreName(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  const low = cleaned.toLowerCase();
  if (low === 'slice of life' || low === 'slice-of-life') return 'Slice of Life';
  if (low === 'sci-fi' || low === 'sci fi' || low === 'science fiction') return 'Sci-Fi';
  if (low === 'mahou shoujo') return 'Mahou Shoujo';
  if (low === 'hentai' || low === 'erotica' || low === 'adult' || low === 'donghua') return '';
  return cleaned;
}

function extractEntryGenres(entry, knownById = null) {
  if (!entry) return [];
  let raw = entry.genres;
  const animeId = Number(entry.animeId || entry.id || 0);
  if ((!Array.isArray(raw) || raw.length === 0) && typeof raw !== 'string') {
    if (animeId > 0 && vaultGenreCache.has(animeId)) {
      raw = vaultGenreCache.get(animeId);
    } else if (animeId > 0 && knownById && knownById.has(animeId)) {
      raw = knownById.get(animeId);
    }
  } else if (typeof raw === 'string' && !raw.trim()) {
    if (animeId > 0 && vaultGenreCache.has(animeId)) {
      raw = vaultGenreCache.get(animeId);
    } else if (animeId > 0 && knownById && knownById.has(animeId)) {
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
    const norm = normalizeGenreName(g);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

function pickDistinctGenreColor(genreName, usedColors, fallbackIdx = 0) {
  const canonical = CANONICAL_GENRE_COLORS[genreName];
  if (canonical && !usedColors.has(canonical)) {
    usedColors.add(canonical);
    return canonical;
  }
  for (const hex of DISTINCT_PALETTE_POOL) {
    if (!usedColors.has(hex)) {
      usedColors.add(hex);
      return hex;
    }
  }
  return DISTINCT_PALETTE_POOL[fallbackIdx % DISTINCT_PALETTE_POOL.length];
}

/**
 * Fetches real AniList genres for any behavioral vault items missing genres locally.
 * Returns true if new genre data was loaded (caller should re-render the Taste view).
 */
export async function hydrateMissingVaultGenres(ids = []) {
  const missing = [...new Set(ids.map(Number).filter((id) => id > 0 && !vaultGenreCache.has(id)))].slice(0, 50);
  if (missing.length === 0) return false;
  if (genreHydrationInFlight) {
    return genreHydrationInFlight;
  }

  genreHydrationInFlight = (async () => {
    try {
      const query = `
        query ($ids: [Int]) {
          Page(perPage: 50) {
            media(id_in: $ids, type: ANIME) {
              id
              genres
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
      let changed = false;
      for (const m of media) {
        const id = Number(m?.id || 0);
        const gs = Array.isArray(m?.genres) ? m.genres.filter(Boolean) : [];
        if (id > 0 && gs.length > 0) {
          vaultGenreCache.set(id, gs);
          changed = true;
        }
      }
      if (changed) saveVaultGenreCache();
      return changed;
    } catch (_) {
      return false;
    } finally {
      genreHydrationInFlight = null;
    }
  })();

  return genreHydrationInFlight;
}

/**
 * Computes ONLY the user's real Anime Taste profile from 4 behavioral inputs:
 *  1. RATED     (highest weight — supports 0.1–5.0 star scale & legacy 1–10 scale)
 *  2. FINISHED  (high positive weight)
 *  3. WATCHING  (medium positive weight)
 *  4. DROPPED   (negative weight)
 *
 * NEVER fakes or fabricates genres. If there is no real behavioral data yet,
 * returns genres: [] and hasRealTaste: false.
 */
export function computeAnimeTasteProfile(vault, knownCatalog = null) {
  const list = Array.isArray(vault) ? vault : [];

  const knownById = new Map();
  if (Array.isArray(knownCatalog)) {
    for (const c of knownCatalog) {
      const id = Number(c?.animeId || c?.id || 0);
      if (id > 0 && Array.isArray(c?.genres) && c.genres.length > 0) {
        knownById.set(id, c.genres);
      }
    }
  }

  const genreScores = new Map();
  const excludedIds = new Set();
  const excludedTitles = new Set();
  const missingGenreIds = [];
  let behavioralCount = 0;

  for (const item of list) {
    if (!item) continue;
    const status = String(item.status || '').toLowerCase();
    const rawRating = Number(item.rating10 ?? item.rating ?? 0);
    const watchedEps = Number(item.watchedEpisodeCount || 0);
    const animeId = Number(item.animeId || item.id || 0);

    const isCompleted = status === 'completed' || Boolean(item.isWatched);
    const isDropped = status === 'dropped';
    const isWatching =
      status === 'watching' ||
      (!isCompleted && !isDropped && watchedEps > 0);
    const isRated = Number.isFinite(rawRating) && rawRating > 0;
    const isOnHold = status === 'on_hold';

    // Strictly exclude watched, watching, dropped, on-hold, or rated titles from recommendations
    if (isCompleted || isWatching || isDropped || isOnHold || isRated) {
      if (animeId > 0) excludedIds.add(animeId);
      const tCandidates = [
        item.titleEnglish,
        item.titleRomaji,
        item.titleNative,
        item.title
      ];
      for (const t of tCandidates) {
        const nk = normalizeTitleKey(t);
        if (nk) excludedTitles.add(nk);
      }
    }

    if (!isCompleted && !isWatching && !isDropped && !isRated) {
      continue;
    }
    behavioralCount += 1;

    const genres = extractEntryGenres(item, knownById);
    if (genres.length === 0) {
      if (animeId > 0) missingGenreIds.push(animeId);
      continue;
    }

    // Normalize ratings to 5-star scale (app stores 0.1..5.0; support legacy >5 out of 10 too)
    let delta = 0;
    if (isRated) {
      const stars5 = rawRating > 5 ? rawRating / 2.0 : rawRating;
      delta += ((stars5 - 2.5) / 2.5) * 4.5;
    }
    if (isCompleted) {
      delta += 2.4;
    } else if (isWatching) {
      delta += 1.5;
    } else if (isDropped) {
      delta -= 2.6;
    }

    const displayTitle = item.titleEnglish || item.titleRomaji || item.title || '';
    const refStrength =
      (isRated ? (rawRating > 5 ? rawRating : rawRating * 2) * 2 : 0) +
      (isCompleted ? 6 : isWatching ? 3 : 0);

    for (const g of genres) {
      const rec = genreScores.get(g) || {
        score: 0,
        posCount: 0,
        bestRefTitle: '',
        bestRefStrength: -1
      };
      rec.score += delta;
      if (delta > 0) rec.posCount += 1;
      if (!isDropped && displayTitle && refStrength > rec.bestRefStrength) {
        rec.bestRefStrength = refStrength;
        rec.bestRefTitle = displayTitle;
      }
      genreScores.set(g, rec);
    }
  }

  // Strictly positive real genres only — NO fake defaults, NO arbitrary cap
  const positiveEntries = Array.from(genreScores.entries())
    .filter(([, data]) => data.score > 0.05)
    .sort((a, b) => b[1].score - a[1].score);

  let computedGenres = [];
  if (positiveEntries.length > 0) {
    const maxRaw = positiveEntries[0][1].score;
    const topCeiling = Math.min(96, Math.round(80 + Math.min(16, maxRaw * 1.15)));
    const usedColors = new Set();

    const assigned = positiveEntries.map(([name, data]) => {
      const ratio = maxRaw > 0 ? data.score / maxRaw : 0;
      const pct = Math.round(Math.min(98, Math.max(6, Math.pow(ratio, 0.78) * topCeiling)));
      return { name, value: pct, bestRefTitle: data.bestRefTitle };
    });

    const colorMap = new Map();
    for (const g of assigned) {
      if (CANONICAL_GENRE_COLORS[g.name] && !usedColors.has(CANONICAL_GENRE_COLORS[g.name])) {
        usedColors.add(CANONICAL_GENRE_COLORS[g.name]);
        colorMap.set(g.name, CANONICAL_GENRE_COLORS[g.name]);
      }
    }
    computedGenres = assigned.map((g, idx) => ({
      name: g.name,
      value: g.value,
      color: colorMap.get(g.name) || pickDistinctGenreColor(g.name, usedColors, idx),
      bestRefTitle: g.bestRefTitle
    }));
  }

  const genreColorMap = new Map(computedGenres.map((g) => [g.name, g.color]));
  const genreValueMap = new Map(computedGenres.map((g) => [g.name, g.value]));
  const genreRefMap = new Map(computedGenres.map((g) => [g.name, g.bestRefTitle || '']));

  return {
    genres: computedGenres,
    totalAnalyzedSeries: behavioralCount,
    hasRealTaste: computedGenres.length > 0,
    excludedIds,
    excludedTitles,
    missingGenreIds: [...new Set(missingGenreIds)],
    genreColorMap,
    genreValueMap,
    genreRefMap
  };
}

// ============================================================================
// INFINITE-SCROLL REAL ANILIST RECOMMENDATIONS ENGINE
// ============================================================================

const WHY_PHRASES_PAIR = [
  'Weaves <em>{g1}</em> and <em>{g2}</em> into the exact rhythm you gravitate toward.',
  'Pairs <em>{g1}</em> with <em>{g2}</em> — echoing what stood out in {ref}.',
  'Built around <em>{g1}</em> and <em>{g2}</em>, matching your strongest watch signals.',
  'Channels the <em>{g1}</em> pull of {ref} with a rich streak of <em>{g2}</em>.'
];

const WHY_PHRASES_SINGLE = [
  'Leans deeply into <em>{g1}</em> — aligned with the craft you liked in {ref}.',
  'A standout <em>{g1}</em> series tailored to your highest-rated shelf.',
  'Brings fresh <em>{g1}</em> atmosphere without repeating anything you have watched.'
];

function buildHumanWhyHtml(animeId, matchedGenres, profile) {
  const g1 = matchedGenres[0] || '';
  const g2 = matchedGenres[1] || '';
  const refTitle = (g1 && profile.genreRefMap.get(g1)) || (g2 && profile.genreRefMap.get(g2)) || '';
  const seed = Math.abs(Number(animeId || 0));

  if (g1 && g2) {
    const pool = refTitle
      ? WHY_PHRASES_PAIR
      : [WHY_PHRASES_PAIR[0], WHY_PHRASES_PAIR[2]];
    const tpl = pool[seed % pool.length];
    return tpl
      .replace('{g1}', escapeTasteHtml(g1))
      .replace('{g2}', escapeTasteHtml(g2))
      .replace('{ref}', escapeTasteHtml(refTitle));
  }
  if (g1) {
    const pool = refTitle
      ? WHY_PHRASES_SINGLE
      : [WHY_PHRASES_SINGLE[1], WHY_PHRASES_SINGLE[2]];
    const tpl = pool[seed % pool.length];
    return tpl
      .replace('{g1}', escapeTasteHtml(g1))
      .replace('{ref}', escapeTasteHtml(refTitle));
  }
  return 'A critically acclaimed series chosen outside your watch history.';
}

function scoreMediaAgainstTaste(media, profile) {
  const id = Number(media?.id || 0);
  const title =
    media?.title?.english ||
    media?.title?.romaji ||
    media?.title?.native ||
    'Untitled';
  const rawGenres = Array.isArray(media?.genres)
    ? media.genres.map(normalizeGenreName).filter(Boolean)
    : [];

  let weightedSum = 0;
  let matchedCount = 0;
  const matchedOrdered = [];

  for (const g of rawGenres) {
    const val = profile.genreValueMap.get(g) || 0;
    if (val > 0) {
      weightedSum += val;
      matchedCount += 1;
      matchedOrdered.push({ name: g, val });
    }
  }
  matchedOrdered.sort((a, b) => b.val - a.val);

  const avgGenreAffinity = matchedCount > 0 ? weightedSum / matchedCount : 46;
  const scoreBonus = media?.averageScore ? ((media.averageScore - 70) / 30) * 6 : 0;
  const synergyBonus = matchedCount >= 3 ? 11 : matchedCount === 2 ? 7 : matchedCount === 1 ? 1 : -5;
  const match = Math.round(
    Math.min(98, Math.max(60, avgGenreAffinity * 0.9 + synergyBonus + scoreBonus))
  );

  const tags = [...rawGenres]
    .sort((a, b) => (profile.genreValueMap.get(b) || 0) - (profile.genreValueMap.get(a) || 0))
    .slice(0, 2)
    .map((name) => ({
      name,
      color: profile.genreColorMap.get(name) || CANONICAL_GENRE_COLORS[name] || '#D4B98C'
    }));

  const year = media?.seasonYear ? String(media.seasonYear) : '—';
  const eps = media?.episodes ? `${media.episodes} eps` : 'Series';
  const coverImage = media?.coverImage?.extraLarge || media?.coverImage?.large || '';

  return {
    anilistId: id,
    title,
    year,
    eps,
    match,
    coverImage,
    tags,
    whyHtml: buildHumanWhyHtml(
      id,
      matchedOrdered.map((m) => m.name),
      profile
    ),
    _sortKey: match * 100 + matchedCount * 18 + (media?.averageScore || 0) * 0.3
  };
}

/**
 * Fetches the next page of real AniList recommendations tailored to the user's
 * real taste genres, strictly excluding everything in their watch history and
 * already-rendered items. Transitions across stages for true infinite scroll.
 */
export async function fetchAnimeTasteRecommendationsPage(profile, cursor = {}) {
  if (!profile || !profile.hasRealTaste || profile.genres.length === 0) {
    return { items: [], nextPage: 1, nextStage: 1, hasMore: false, error: null };
  }

  let stage = Number(cursor.stage || 1);
  let page = Number(cursor.page || 1);
  const seenIds = cursor.seenIds instanceof Set ? cursor.seenIds : new Set();

  const topGenres = profile.genres.slice(0, Math.min(4, profile.genres.length)).map((g) => g.name);
  const allGenres = profile.genres.map((g) => g.name);
  const excludeSample = Array.from(profile.excludedIds).slice(0, 250);

  const query = `
    query ($page: Int, $perPage: Int, $genres: [String], $excludeIds: [Int], $sort: [MediaSort]) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
          currentPage
        }
        media(
          type: ANIME,
          genre_in: $genres,
          id_not_in: $excludeIds,
          isAdult: false,
          sort: $sort
        ) {
          id
          title {
            english
            romaji
            native
          }
          coverImage {
            extraLarge
            large
          }
          averageScore
          episodes
          seasonYear
          genres
        }
      }
    }
  `;

  const collected = [];
  let attempts = 0;
  let hasMore = true;

  // Fetch up to 2 AniList pages per scroll tick if heavy watch-history filtering empties a batch
  while (collected.length < 12 && attempts < 2 && hasMore) {
    attempts += 1;
    const variables = {
      page,
      perPage: 28,
      excludeIds: excludeSample.length > 0 ? excludeSample : undefined,
      genres: stage === 1 ? topGenres : stage === 2 ? allGenres : undefined,
      sort: stage === 2 ? ['POPULARITY_DESC', 'SCORE_DESC'] : ['SCORE_DESC', 'POPULARITY_DESC']
    };

    try {
      const resp = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables })
      });
      if (!resp.ok) {
        return {
          items: collected,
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

      for (const m of mediaList) {
        const id = Number(m?.id || 0);
        if (!id || seenIds.has(id) || profile.excludedIds.has(id)) continue;
        const tKeys = [m?.title?.english, m?.title?.romaji, m?.title?.native]
          .map(normalizeTitleKey)
          .filter(Boolean);
        if (tKeys.some((k) => profile.excludedTitles.has(k))) continue;
        const gs = Array.isArray(m?.genres) ? m.genres : [];
        if (gs.some((g) => /hentai|erotica/i.test(String(g)))) continue;

        seenIds.add(id);
        collected.push(scoreMediaAgainstTaste(m, profile));
      }

      if (pageHasNext && page < 40) {
        page += 1;
      } else if (stage < 3) {
        stage += 1;
        page = 1;
      } else {
        hasMore = false;
      }
    } catch (_) {
      return {
        items: collected,
        nextPage: page,
        nextStage: stage,
        hasMore: true,
        error: 'network'
      };
    }
  }

  collected.sort((a, b) => b._sortKey - a._sortKey);
  return {
    items: collected,
    nextPage: page,
    nextStage: stage,
    hasMore,
    error: null
  };
}

// ============================================================================
// TRUE SPIRAL CHART GEOMETRY — CONCENTRIC ARCHIMEDEAN SPIRAL BAR CHART
// Bold curved spiral ribbons on dedicated spiral tracks (NOT thin spaghetti lines)
// with radial 0–100% scale rings, aligned axis labels & interactive center hub.
// ============================================================================

function buildArchimedeanBarPath(cx, cy, rStart, spiralDrop, startAngle, sweepAngle, steps = 120) {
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

/**
 * Compact mini spiral bar chart badge used inside the Profile screen "Anime Taste" card.
 * Never draws fake genre data when genres is empty.
 */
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
      const bgD = buildArchimedeanBarPath(cx, cy, rStart, drop, startAngle, maxSweep, 48);
      const valSweep = Math.max(0.28, (Math.max(6, Math.min(100, g.value)) / 100) * maxSweep);
      const fgD = buildArchimedeanBarPath(cx, cy, rStart, drop * (valSweep / maxSweep), startAngle, valSweep, 48);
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

/**
 * Renders the true Archimedean Spiral Bar Chart SVG plotting EVERY real genre.
 * Each genre occupies its own thick curved spiral ribbon track sweeping clockwise
 * from 12 o'clock proportionally to its exact %, with radial scale guides, aligned
 * genre labels on the axis, and an interactive center stat readout.
 */
function renderFullSpiralChartSvg(genres) {
  const CX = 320;
  const CY = 320;
  const n = genres.length;
  const R_OUTER = 256;
  const R_INNER = n > 14 ? 62 : n > 10 ? 74 : 88;
  const trackStep = (R_OUTER - R_INNER) / Math.max(n, 1);
  const barWidth = Math.min(20, Math.max(6.8, trackStep * 0.64));
  const spiralDrop = Math.min(trackStep * 0.56, 14);
  const START_ANGLE = -Math.PI / 2; // 12 o'clock
  const MAX_SWEEP = Math.PI * 1.66; // ~300° spiral sweep, leaving a clean 60° label axis wedge

  // Radial scale ticks at 0%, 25%, 50%, 75%, 100%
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
      const valueFrac = Math.max(0.06, Math.min(1, g.value / 100));
      const valSweep = valueFrac * MAX_SWEEP;

      const trackD = buildArchimedeanBarPath(CX, CY, rStart, spiralDrop, START_ANGLE, MAX_SWEEP, 128);
      const barD = buildArchimedeanBarPath(
        CX,
        CY,
        rStart,
        spiralDrop * valueFrac,
        START_ANGLE,
        valSweep,
        Math.max(48, Math.round(128 * valueFrac))
      );

      const endAngle = START_ANGLE + valSweep;
      const endR = Math.max(12, rStart - spiralDrop * valueFrac);
      const tipX = CX + endR * Math.cos(endAngle);
      const tipY = CY + endR * Math.sin(endAngle);

      // Clean horizontal label aligned immediately left of the 12 o'clock bar origin
      const labelX = CX - 12;
      const labelY = CY - rStart + 3.5;
      const showInlineLabel = trackStep >= 11.5;

      const staggerStep = Math.min(0.085, 0.9 / Math.max(n, 1));
      const barDelay = (0.35 + i * staggerStep).toFixed(2);
      const labelDelay = (0.95 + i * staggerStep).toFixed(2);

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
            stroke="rgba(255,255,255,0.048)"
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
            style="animation-delay:${barDelay}s;filter:drop-shadow(0 0 8px ${g.color}66);"
          />
          <circle
            class="au-taste-tip-node"
            cx="${tipX.toFixed(1)}"
            cy="${tipY.toFixed(1)}"
            r="${Math.max(2.4, barWidth * 0.24).toFixed(1)}"
            fill="#F4F4FA"
            style="animation-delay:${labelDelay}s;"
          />
          ${inlineLabelHtml}
        </g>
      `;
    })
    .join('');

  const hubRadius = Math.max(38, R_INNER - 18);

  return `
    <svg
      class="au-taste-chart-svg"
      viewBox="-24 -12 688 664"
      role="img"
      aria-label="Anime taste spiral chart with ${n} genres"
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

/**
 * Renders a single Explore-sized 2:3 anime recommendation poster card.
 * Reused both on initial render and on every infinite-scroll page append.
 */
export function renderTasteRecommendationCardHtml(rec, delaySec = 0) {
  const ringColor = rec.match >= 88 ? '#B8A4FF' : '#FFA896';
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = (circumference * (1 - rec.match / 100)).toFixed(2);
  const hasPoster = Boolean(rec.coverImage);
  const cardDelay = Number(delaySec || 0).toFixed(2);
  const ringDelay = (Number(delaySec || 0) + 0.25).toFixed(2);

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
                style="--dash-total:${circumference.toFixed(2)};--dash-target:${dashOffset};animation-delay:${ringDelay}s;"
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

function renderFloatingParticlesHtml() {
  const seeds = [
    { x: 6, s: 2, d: 18, del: 0, o: 0.45, c: '#B8A4FF' },
    { x: 12, s: 1.5, d: 22, del: 3.1, o: 0.35, c: '#F4F4FA' },
    { x: 18, s: 2.2, d: 19, del: 6.4, o: 0.4, c: '#D4B98C' },
    { x: 24, s: 1.4, d: 24, del: 1.8, o: 0.3, c: '#FFA896' },
    { x: 30, s: 1.8, d: 21, del: 9.2, o: 0.42, c: '#9FE5B8' },
    { x: 35, s: 2.3, d: 17, del: 4.5, o: 0.38, c: '#C4B0FF' },
    { x: 41, s: 1.5, d: 25, del: 7.7, o: 0.32, c: '#F4F4FA' },
    { x: 47, s: 2, d: 20, del: 2.3, o: 0.45, c: '#D4B98C' },
    { x: 52, s: 1.6, d: 23, del: 11.0, o: 0.34, c: '#B8A4FF' },
    { x: 58, s: 2.4, d: 18.5, del: 5.2, o: 0.4, c: '#FFBCA8' },
    { x: 63, s: 1.5, d: 26, del: 0.9, o: 0.3, c: '#F0E0B8' },
    { x: 68, s: 2.1, d: 19.5, del: 8.4, o: 0.42, c: '#9FE5B8' },
    { x: 74, s: 1.4, d: 22.5, del: 3.8, o: 0.36, c: '#F4F4FA' },
    { x: 79, s: 2, d: 17.5, del: 10.1, o: 0.44, c: '#B8A4FF' },
    { x: 84, s: 1.7, d: 21.5, del: 6.0, o: 0.35, c: '#FFA896' },
    { x: 89, s: 2.2, d: 24.5, del: 1.4, o: 0.38, c: '#D4B98C' },
    { x: 94, s: 1.5, d: 19, del: 7.2, o: 0.34, c: '#C4B0FF' },
    { x: 9, s: 1.8, d: 27, del: 12.6, o: 0.28, c: '#F0E0B8' },
    { x: 27, s: 2, d: 23.5, del: 14.2, o: 0.36, c: '#B8A4FF' },
    { x: 45, s: 1.6, d: 20.5, del: 13.1, o: 0.33, c: '#FFA896' },
    { x: 66, s: 1.9, d: 25.5, del: 15.0, o: 0.35, c: '#E5D2AC' },
    { x: 86, s: 1.5, d: 18, del: 11.8, o: 0.32, c: '#9FE5B8' }
  ];

  return seeds
    .map(
      (p) =>
        `<span class="au-taste-particle" style="left:${p.x}%;width:${p.s}px;height:${p.s}px;background:${p.c};--p-op:${p.o};animation-duration:${p.d}s;animation-delay:-${p.del}s;"></span>`
    )
    .join('');
}

/**
 * Renders the Anime Taste screen:
 *  - Only real behavioral taste (never fake genre charts)
 *  - True Archimedean spiral bar chart + interactive all-genre pill strip
 *  - Explore-sized infinite-scroll recommendation grid
 *  - Zero "Computed on-device" or "Live" footer copy
 */
export function renderAnimeTasteScreenHtml(vault, knownCatalog = null) {
  const profile = computeAnimeTasteProfile(vault, knownCatalog);
  const { genres, hasRealTaste, missingGenreIds } = profile;
  const genreCount = genres.length;
  const countWord = COUNT_WORDS[genreCount] || String(genreCount);
  const genreNoun = genreCount === 1 ? 'genre' : 'genres';
  const verb = genreCount === 1 ? 'shapes' : 'shape';

  if (!hasRealTaste) {
    const isSyncingGenres = missingGenreIds.length > 0;
    return `
      <section class="au-taste-page" aria-label="Anime Taste" data-taste-empty="true">
        <div class="au-taste-ambient" aria-hidden="true"></div>
        <div class="au-taste-grain" aria-hidden="true"></div>
        <div class="au-taste-particles" aria-hidden="true">${renderFloatingParticlesHtml()}</div>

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
                  <span>Anime Taste</span>
                </div>
              </div>
            </div>
            <h1 class="au-taste-headline">
              ${isSyncingGenres ? 'Reading your <em>real taste</em>…' : 'Your taste chart is <em>waiting</em>.'}
            </h1>
          </header>

          <div class="au-taste-empty-card">
            ${
              isSyncingGenres
                ? `<div class="au-taste-spinner" aria-hidden="true"></div>
                   <p class="au-taste-empty-copy">Loading genre details for the anime in your library.</p>`
                : `<p class="au-taste-empty-title">No taste data yet</p>
                   <p class="au-taste-empty-copy">Watch, finish, or rate anime in your library and your real genre spiral and personalized recommendations will appear here.</p>`
            }
          </div>
        </div>
      </section>
    `;
  }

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
          <span class="au-taste-genre-chip-dot" style="background:${g.color};box-shadow:0 0 8px ${g.color};"></span>
          <span class="au-taste-genre-chip-name">${escapeTasteHtml(g.name)}</span>
          <span class="au-taste-genre-chip-pct">${g.value}%</span>
        </button>
      `
    )
    .join('');

  return `
    <section class="au-taste-page" aria-label="Anime Taste" data-taste-active="true">
      <div class="au-taste-ambient" aria-hidden="true"></div>
      <div class="au-taste-grain" aria-hidden="true"></div>
      <div class="au-taste-particles" aria-hidden="true">${renderFloatingParticlesHtml()}</div>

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
                <span>Anime Taste</span>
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
            <div class="au-taste-chart-shimmer" aria-hidden="true"></div>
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
          <p class="au-taste-sec-intro">Fresh picks matched to your taste — nothing from your watch history.</p>
        </div>

        <div class="poster-grid au-taste-poster-grid" id="au-taste-poster-grid"></div>

        <div class="au-taste-infinite-sentinel" id="au-taste-infinite-sentinel" aria-live="polite">
          <div class="au-taste-spinner" aria-hidden="true"></div>
          <span class="au-taste-sentinel-label">Loading recommendations…</span>
        </div>
      </div>
    </section>
  `;
}
