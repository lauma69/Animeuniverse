// ============================================================================
// ANIME UNIVERSE — EXPLORE HUB (Web & PWA)
// Full AniList GraphQL pagination (pageInfo.hasNextPage), category-accurate
// queries, zero-fabrication Dub Explorer & News RSS, and Cinematic Details
// with in-app YouTube trailer embed & real community ratings.
// ============================================================================

export const EXPLORE_SECTIONS = [
  { id: 'catalog', label: 'Catalog' },
  { id: 'news', label: 'News' },
  { id: 'seasonal', label: 'Seasonal' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'movies', label: 'Movies' }
];

export const DUB_LANGUAGES = [
  { id: 'all', label: 'All Languages' },
  { id: 'hindi', label: 'Hindi' },
  { id: 'english', label: 'English' },
  { id: 'japanese', label: 'Japanese' },
  { id: 'tamil', label: 'Tamil' },
  { id: 'telugu', label: 'Telugu' },
  { id: 'malayalam', label: 'Malayalam' },
  { id: 'other', label: 'Other' }
];

export const DUB_STATUSES = [
  { id: 'all', label: 'All' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'released', label: 'Released' },
  { id: 'delayed', label: 'Delayed' },
  { id: 'date_tba', label: 'Date TBA' },
  { id: 'rumoured', label: 'Rumoured' }
];

export const DUB_YEARS = [
  { id: 'all', label: 'All Years' },
  { id: '2026', label: '2026' },
  { id: '2027', label: '2027' }
];

const SEASON_OPTIONS = [
  { id: 'WINTER', label: 'Winter' },
  { id: 'SPRING', label: 'Spring' },
  { id: 'SUMMER', label: 'Summer' },
  { id: 'FALL', label: 'Fall' }
];

const SEASON_YEARS = [2027, 2026, 2025, 2024];

const SEASON_DAYS = ['All', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const EXPLORE_SORT_OPTIONS = [
  { id: 'popularity', label: 'Popularity' },
  { id: 'release_date', label: 'Release Date' },
  { id: 'score', label: 'Top Rated' },
  { id: 'announcement', label: 'Latest Added' }
];

const FORMAT_FILTER_OPTIONS = [
  { id: 'all', label: 'All Formats' },
  { id: 'TV', label: 'TV Series' },
  { id: 'ONA', label: 'ONA' },
  { id: 'MOVIE', label: 'Movie' },
  { id: 'OVA', label: 'OVA / Special' }
];

const MOVIE_FILTER_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: '2027', label: '2027' },
  { id: '2026', label: '2026' },
  { id: '2025', label: '2025' },
  { id: '2024', label: '2024' },
  { id: '2023', label: '2023' },
  { id: 'earlier', label: 'Earlier' }
];

const STORAGE_KEYS = {
  bookmarkAnime: 'au_explore_bookmark_anime',
  bookmarkNews: 'au_explore_bookmark_news',
  followAlerts: 'au_explore_follow_alerts',
  newsCache: 'au_explore_news_cache_v2',
  snapshotCache: 'au_explore_snapshot_v4'
};

const NEWS_CACHE_TTL_MS = 15 * 60 * 1000;
const SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const PAGE_CACHE_TTL_MS = 12 * 60 * 1000;
const PER_PAGE_LIMIT = 50;
const EDGE_OFF_SESSION_KEY = 'au_explore_edge_off';

let activeFullLoadPromise = null;
const activeSectionPromises = new Map();
const activePagePromises = new Map();
const pageResultCache = new Map();
const entryDetailCache = new Map();

const MYDUBLIST_BASE = 'https://raw.githubusercontent.com/Joelis57/MyDubList/main/dubs/counts';
const MYDUBLIST_HOME = 'https://mydublist.com';
const MYDUBLIST_ISSUES = 'https://github.com/Joelis57/MyDubList/issues/new/choose';
const MYDUBLIST_OTHER_LANGS = [
  { id: 'spanish', label: 'Spanish' },
  { id: 'german', label: 'German' },
  { id: 'french', label: 'French' },
  { id: 'italian', label: 'Italian' },
  { id: 'portuguese', label: 'Portuguese' },
  { id: 'korean', label: 'Korean' },
  { id: 'chinese', label: 'Chinese' },
  { id: 'tagalog', label: 'Tagalog' },
  { id: 'arabic', label: 'Arabic' },
  { id: 'polish', label: 'Polish' },
  { id: 'russian', label: 'Russian' },
  { id: 'thai', label: 'Thai' },
  { id: 'indonesian', label: 'Indonesian' }
];

const ANILIST_URL = 'https://graphql.anilist.co';
const ANILIST_MEDIA_FIELDS = `
  id
  idMal
  title { romaji english native }
  coverImage { large extraLarge }
  bannerImage
  description(asHtml: false)
  format
  status
  season
  seasonYear
  startDate { year month day }
  nextAiringEpisode { airingAt episode }
  episodes
  duration
  genres
  tags { name rank isMediaSpoiler }
  isAdult
  popularity
  averageScore
  trailer { id site thumbnail }
  siteUrl
  countryOfOrigin
  studios { nodes { id name isAnimationStudio } }
  externalLinks { site url type language }
  relations {
    edges {
      relationType
      node {
        id
        title { english romaji }
        format
        status
        startDate { year }
      }
    }
  }
  characters(perPage: 6, sort: ROLE) { edges { voiceActors { languageV2 } } }
`;

const MYDUBLIST_MEDIA_FIELDS = `
  id
  idMal
  title { romaji english }
  coverImage { large }
  format
  status
  seasonYear
  startDate { year month day }
  genres
  externalLinks { site url type }
`;

const LIVE_RSS_FEEDS = [
  { url: 'https://www.animenewsnetwork.com/all/rss.xml?ann-edition=w', source: 'Anime News Network', max: 20 },
  { url: 'https://news.google.com/rss/search?q=anime+hindi+dub+crunchyroll+OR+netflix&hl=en-IN&gl=IN&ceid=IN:en', source: 'Anime Dub News', max: 10 },
  { url: 'https://news.google.com/rss/search?q=anime+announcement+season+trailer+when:14d&hl=en-US&gl=US&ceid=US:en', source: 'Anime News', max: 10 },
  { url: 'https://news.google.com/rss/search?q=anime+tamil+telugu+malayalam+dub&hl=en-IN&gl=IN&ceid=IN:en', source: 'Regional Dub News', max: 10 },
  { url: 'https://news.google.com/rss/search?q=anime+english+dub+premiere+crunchyroll+OR+netflix+when:60d&hl=en-US&gl=US&ceid=US:en', source: 'English Dub News', max: 10 }
];

export function isSafeExternalUrl(raw) {
  return /^https?:\/\//i.test(String(raw || '').trim());
}

export function isValidYouTubeTrailerId(raw) {
  return /^[A-Za-z0-9_-]{6,20}$/.test(String(raw || '').trim());
}

function esc(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtml(raw) {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function sectionIconSvg(id) {
  switch (id) {
    case 'catalog':
      return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/></svg>`;
    case 'news':
      return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M7.5 9h5M7.5 13h9M7.5 16.5h6"/></svg>`;
    case 'seasonal':
      return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3.5v3M16 3.5v3M3.5 10h17"/></svg>`;
    case 'upcoming':
      return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"><path d="M12 3.5l1.9 5.4L19.5 11l-5.6 2.1L12 18.5l-1.9-5.4L4.5 11l5.6-2.1L12 3.5z"/></svg>`;
    case 'sequels':
      return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"><polygon points="12 3 3 8 12 13 21 8 12 3"/><polyline points="3 13 12 18 21 13"/><polyline points="3 17 12 22 21 17"/></svg>`;
    case 'movies':
      return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 9.5h18M9 5v4.5M15 5v4.5"/></svg>`;
    case 'dub_explorer':
      return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><line x1="12" y1="18" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/></svg>`;
    default:
      return '';
  }
}

export function getExploreCurrentSeason() {
  const m = new Date().getMonth() + 1;
  if (m <= 3) return 'WINTER';
  if (m <= 6) return 'SPRING';
  if (m <= 9) return 'SUMMER';
  return 'FALL';
}

function readIdSet(key) {
  try {
    const raw = localStorage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function writeIdSet(key, set) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage quota errors
  }
}

function createEmptySectionMeta() {
  return {
    totalCount: 0,
    currentPage: 0,
    lastPage: 1,
    hasNextPage: false,
    loading: false,
    loadingMore: false,
    error: null,
    signature: '',
    nextApiPage: 1,
    apiHasNextPage: false
  };
}

function readSnapshotCache() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEYS.snapshotCache);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeSnapshotCache(exState) {
  try {
    if (typeof localStorage === 'undefined') return;
    // Keep only first page per section in localStorage to stay comfortably under 5MB quota
    const compactMeta = {};
    for (const sec of ['seasonal', 'upcoming', 'sequels', 'movies']) {
      const m = exState.sectionMeta?.[sec];
      if (m) {
        compactMeta[sec] = {
          totalCount: m.totalCount || 0,
          lastPage: m.lastPage || 1,
          hasNextPage: Boolean(m.hasNextPage)
        };
      }
    }
    const payload = {
      ts: exState.lastUpdatedMs || Date.now(),
      lastUpdatedLabel: exState.lastUpdatedLabel || '',
      season: exState.season,
      seasonYear: exState.seasonYear,
      news: (exState.news || []).slice(0, 45),
      seasonalByKey: Object.fromEntries(
        Object.entries(exState.seasonalByKey || {}).map(([k, arr]) => [k, Array.isArray(arr) ? arr.slice(0, 50) : []])
      ),
      upcoming: (exState.upcoming || []).slice(0, 50),
      sequels: (exState.sequels || []).slice(0, 50),
      movies: (exState.movies || []).slice(0, 50),
      sectionMeta: compactMeta,
      myDubListEntries: (exState.myDubListEntries || []).slice(0, 220),
      myDubListCounts: exState.myDubListCounts || {},
      myDubListLoadedLangs: exState.myDubListLoadedLangs || {}
    };
    localStorage.setItem(STORAGE_KEYS.snapshotCache, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function createInitialExploreState() {
  const curYear = new Date().getFullYear();
  const defaultSeason = getExploreCurrentSeason();
  const defaultYear = SEASON_YEARS.includes(curYear) ? curYear : 2026;
  const cached = readSnapshotCache();
  const seasonalByKey = cached?.seasonalByKey && typeof cached.seasonalByKey === 'object' ? cached.seasonalByKey : {};
  const initKey = `${defaultSeason}_${defaultYear}`;
  const initSeasonal = Array.isArray(seasonalByKey[initKey]) ? seasonalByKey[initKey] : [];
  const initUpcoming = Array.isArray(cached?.upcoming) ? cached.upcoming : [];
  const initSequels = Array.isArray(cached?.sequels) ? cached.sequels : [];
  const initMovies = Array.isArray(cached?.movies) ? cached.movies : [];

  const cachedMeta = cached?.sectionMeta || {};
  const makeMeta = (sec, arr) => ({
    ...createEmptySectionMeta(),
    totalCount: Number(cachedMeta?.[sec]?.totalCount || arr.length || 0),
    currentPage: arr.length ? 1 : 0,
    lastPage: Number(cachedMeta?.[sec]?.lastPage || 1),
    hasNextPage: Boolean(cachedMeta?.[sec]?.hasNextPage),
    nextApiPage: arr.length ? 2 : 1,
    apiHasNextPage: Boolean(cachedMeta?.[sec]?.hasNextPage)
  });

  const state = {
    activeSection: 'catalog',
    menuOpen: false,
    loading: false,
    seasonalLoading: false,
    error: null,
    newsSourceNote: '',
    lastUpdatedMs: Number(cached?.ts || 0),
    lastUpdatedLabel: cached?.lastUpdatedLabel || '',
    season: defaultSeason,
    seasonYear: defaultYear,
    seasonalDay: 'All',
    expandedNews: new Set(),
    searchQuery: '',
    sortMode: 'popularity',
    formatFilter: 'all',
    movieFilter: 'all',
    newsFilter: 'All',
    dubLang: 'all',
    dubStatus: 'all',
    dubYear: 'all',
    dubOtherLang: 'spanish',
    dubSearch: '',
    dubsLoadingMore: false,
    myDubListLoadedLangs: cached?.myDubListLoadedLangs || {},
    myDubListEntries: Array.isArray(cached?.myDubListEntries) ? cached.myDubListEntries : [],
    myDubListCounts: cached?.myDubListCounts || {},
    news: Array.isArray(cached?.news) ? cached.news : [],
    seasonalByKey,
    seasonal: initSeasonal,
    upcoming: initUpcoming,
    sequels: initSequels,
    movies: initMovies,
    dubs: [],
    sectionMeta: {
      seasonal: makeMeta('seasonal', initSeasonal),
      upcoming: makeMeta('upcoming', initUpcoming),
      sequels: makeMeta('sequels', initSequels),
      movies: makeMeta('movies', initMovies)
    },
    selectedEntry: null,
    detailLoading: false,
    detailSynopsisExpanded: false,
    detailTrailerState: { id: null, playing: false, unavailable: false },
    bookmarkAnimeIds: readIdSet(STORAGE_KEYS.bookmarkAnime),
    bookmarkNewsIds: readIdSet(STORAGE_KEYS.bookmarkNews),
    followAlertIds: readIdSet(STORAGE_KEYS.followAlerts)
  };
  if (state.seasonal.length || state.upcoming.length || state.news.length || state.myDubListEntries.length) {
    mergeAllDubEntries(state);
  }
  return state;
}

export function mergeUniqueExploreEntries(existing = [], incoming = []) {
  const seen = new Set();
  const out = [];
  for (const item of existing || []) {
    const id = Number(item?.id || 0);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  for (const item of incoming || []) {
    const id = Number(item?.id || 0);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

export function toggleExploreBookmarkAnime(exState, animeId) {
  const id = Number(animeId);
  if (!id) return;
  if (exState.bookmarkAnimeIds.has(id)) exState.bookmarkAnimeIds.delete(id);
  else exState.bookmarkAnimeIds.add(id);
  writeIdSet(STORAGE_KEYS.bookmarkAnime, exState.bookmarkAnimeIds);
}

export function toggleExploreBookmarkNews(exState, newsId) {
  const key = String(newsId || '');
  if (!key) return;
  if (exState.bookmarkNewsIds.has(key)) exState.bookmarkNewsIds.delete(key);
  else exState.bookmarkNewsIds.add(key);
  writeIdSet(STORAGE_KEYS.bookmarkNews, exState.bookmarkNewsIds);
}

export function toggleExploreFollowAlert(exState, animeId) {
  const id = Number(animeId);
  if (!id) return;
  if (exState.followAlertIds.has(id)) exState.followAlertIds.delete(id);
  else exState.followAlertIds.add(id);
  writeIdSet(STORAGE_KEYS.followAlerts, exState.followAlertIds);
}

export function mapLangId(raw) {
  const l = String(raw || '').trim().toLowerCase();
  if (l === 'hindi') return 'hindi';
  if (l === 'english') return 'english';
  if (l === 'japanese') return 'japanese';
  if (l === 'tamil') return 'tamil';
  if (l === 'telugu') return 'telugu';
  if (l === 'malayalam') return 'malayalam';
  return 'other';
}

export function buildDubEntries({ seasonal = [], upcoming = [], news = [], lastUpdatedLabel = '' }) {
  const today = lastUpdatedLabel || new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const map = new Map();

  const seenAnime = new Set();
  for (const item of [...seasonal, ...upcoming]) {
    if (!item?.id || seenAnime.has(item.id)) continue;
    seenAnime.add(item.id);
    const status = String(item.status || '').toUpperCase();
    const baseStatus =
      status === 'FINISHED' || status === 'RELEASING'
        ? 'released'
        : item.releaseDateLabel === 'Date TBA'
        ? 'date_tba'
        : 'upcoming';
    const stream = Array.isArray(item.streamingLinks) && item.streamingLinks[0]?.site ? item.streamingLinks[0].site : null;
    for (const langName of item.confirmedAudioLanguages || []) {
      const langId = mapLangId(langName);
      const key = `al_${item.id}_${langId}`;
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          animeId: item.id,
          title: item.title,
          coverImage: item.coverImage || '',
          format: item.format || 'TV',
          genres: Array.isArray(item.genres) ? item.genres : [],
          languageId: langId,
          languageLabel: langName,
          releaseDateLabel: item.releaseDateLabel || 'Date TBA',
          releaseYear: item.seasonYear || null,
          releaseStatus: baseStatus,
          streamingPlatform: stream,
          sourceName: 'AniList',
          sourceUrl: isSafeExternalUrl(item.officialSourceUrl) ? item.officialSourceUrl : `https://anilist.co/anime/${item.id}`,
          publishedAtLabel: item.releaseDateLabel || 'Date TBA',
          lastUpdatedLabel: today,
          isRumoured: false,
          note: langId === 'japanese' ? 'Original Japanese audio' : `Verified ${langName} voice cast listed on AniList`
        });
      }
    }
  }

  for (const article of news || []) {
    const lower = `${article.headline || ''} ${article.summary || ''}`.toLowerCase();
    const mentionsDub = /\b(dub|dubs|dubbed|english cast|voice cast|audio|indian languages|hindi|tamil|telugu|malayalam)\b/.test(lower);
    const mentionsAnimeContext = /\b(anime|crunchyroll|netflix|cartoon network|animated|muse|ani-one|manga|season|dub|dubbed|dubs|voice cast|english cast)\b/.test(lower);
    if (!mentionsDub || !mentionsAnimeContext) continue;
    if (!/\b(dub|dubs|dubbed|voice cast|english cast|audio)\b/.test(lower)) continue;

    const langs = [];
    if (lower.includes('hindi')) langs.push({ id: 'hindi', label: 'Hindi' });
    if (lower.includes('tamil')) langs.push({ id: 'tamil', label: 'Tamil' });
    if (lower.includes('telugu')) langs.push({ id: 'telugu', label: 'Telugu' });
    if (lower.includes('malayalam')) langs.push({ id: 'malayalam', label: 'Malayalam' });
    if (lower.includes('english')) langs.push({ id: 'english', label: 'English' });
    if (/\b(spanish|french|german|portuguese|italian|korean|mandarin|south indian|indian languages)\b/.test(lower) && !langs.some((l) => ['tamil', 'telugu', 'malayalam'].includes(l.id))) {
      langs.push({ id: 'other', label: 'Other' });
    }
    if (lower.includes('5 indian languages') || lower.includes('south indian languages')) {
      for (const extra of [
        { id: 'hindi', label: 'Hindi' },
        { id: 'tamil', label: 'Tamil' },
        { id: 'telugu', label: 'Telugu' },
        { id: 'malayalam', label: 'Malayalam' }
      ]) {
        if (lower.includes('south indian') && extra.id === 'hindi') continue;
        if (!langs.some((l) => l.id === extra.id)) langs.push(extra);
      }
    }
    if (langs.length === 0) langs.push({ id: 'english', label: 'English' });

    const ym = lower.match(/\b(2025|2026|2027|2028)\b/);
    const pubYm = String(article.publishedAtLabel || '').match(/\b(2025|2026|2027|2028)\b/);
    const inferredYear = ym ? Number(ym[1]) : pubYm ? Number(pubYm[1]) : null;
    const platform = ['Crunchyroll', 'Netflix', 'Disney+', 'Prime Video', 'HIDIVE', 'Hulu', 'Muse Asia', 'Ani-One', 'Cartoon Network', 'JioHotstar']
      .find((p) => lower.includes(p.toLowerCase())) || null;
    const status = article.isRumoured
      ? 'rumoured'
      : /delay|postpone/.test(lower)
      ? 'delayed'
      : /now streaming|streams|available now|complete list|watch on ott|airs/.test(lower)
      ? 'released'
      : /date tba|\btba\b/.test(lower)
      ? 'date_tba'
      : /premiere|debut|launches|arrives|upcoming|lineup/.test(lower)
      ? 'upcoming'
      : 'confirmed';

    const titleKey = String(article.headline || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 48);
    for (const lang of langs) {
      const key = `rss_${titleKey}_${lang.id}`;
      if (map.has(key)) continue;
      map.set(key, {
        id: key,
        animeId: null,
        title: article.headline,
        coverImage: isSafeExternalUrl(article.coverImage) ? article.coverImage : '',
        format: /film|movie/.test(lower) ? 'MOVIE' : 'TV',
        genres: [article.isRumoured ? 'Rumoured' : 'Dub News'],
        languageId: lang.id,
        languageLabel: lang.label,
        releaseDateLabel: article.publishedAtLabel || 'Date TBA',
        releaseYear: inferredYear,
        releaseStatus: status,
        streamingPlatform: platform,
        sourceName: article.sourceName || 'Anime News Network',
        sourceUrl: isSafeExternalUrl(article.sourceUrl) ? article.sourceUrl : '',
        publishedAtLabel: article.publishedAtLabel || '',
        lastUpdatedLabel: today,
        isRumoured: Boolean(article.isRumoured),
        note: article.summary || ''
      });
    }
  }

  return Array.from(map.values());
}

export function filterDubEntries(dubs, { lang = 'all', status = 'all', year = 'all', query = '', otherLang = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const yNum = year !== 'all' ? Number(year) : null;
  const ol = String(otherLang || '').trim().toLowerCase();
  const matching = (dubs || []).filter((entry) => {
    if (lang !== 'all' && entry.languageId !== lang) return false;
    if (lang === 'other' && ol && entry.isMyDubList && String(entry.languageLabel || '').toLowerCase() !== ol) return false;
    if (status !== 'all' && entry.releaseStatus !== status) return false;
    if (yNum && Number(entry.releaseYear) !== yNum) return false;
    if (q && !String(entry.title || '').toLowerCase().includes(q) && !String(entry.languageLabel || '').toLowerCase().includes(q)) return false;
    return true;
  });
  return {
    verified: matching.filter((d) => !d.isRumoured),
    rumoured: matching.filter((d) => d.isRumoured)
  };
}

function fmtDate(sd) {
  if (!sd?.year) return { label: 'Date TBA', sortKey: 99999999 };
  const months = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = sd.month >= 1 && sd.month <= 12 ? sd.month : null;
  const d = sd.day >= 1 && sd.day <= 31 ? sd.day : null;
  return {
    label: m && d ? `${months[m]} ${d}, ${sd.year}` : m ? `${months[m]} ${sd.year}` : `${sd.year}`,
    sortKey: sd.year * 10000 + (m || 12) * 100 + (d || 28)
  };
}

function formatStatusLabel(status) {
  switch (String(status || '').toUpperCase()) {
    case 'RELEASING': return 'Airing';
    case 'FINISHED': return 'Completed';
    case 'NOT_YET_RELEASED': return 'Upcoming';
    case 'HIATUS': return 'Hiatus';
    case 'CANCELLED': return 'Cancelled';
    default: return 'Unknown';
  }
}

export function normalizeExploreTrailer(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const site = String(raw.site || '').trim().toLowerCase();
  const id = String(raw.id || '').trim();
  if (site !== 'youtube' || !isValidYouTubeTrailerId(id)) return null;
  const fallbackThumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  const rawThumb = String(raw.thumbnail || '').trim();
  return {
    id,
    site: 'youtube',
    thumbnail: isSafeExternalUrl(rawThumb) ? rawThumb : fallbackThumbnail,
    fallbackThumbnail
  };
}

export function normalizeAniListMedia(obj, todayLabel) {
  const fd = fmtDate(obj?.startDate);
  let isConfirmedSequel = false;
  let prequelTitle = null;
  const relatedMedia = [];
  for (const edge of obj?.relations?.edges || []) {
    const rt = String(edge?.relationType || '');
    const node = edge?.node;
    if (!node?.id) continue;
    const nt = node?.title?.english || node?.title?.romaji || `Related #${node.id}`;
    if (rt === 'PREQUEL') {
      isConfirmedSequel = true;
      if (!prequelTitle) prequelTitle = nt;
    }
    if (['PREQUEL', 'SEQUEL', 'SIDE_STORY', 'PARENT', 'ALTERNATIVE'].includes(rt)) {
      relatedMedia.push({
        id: node.id,
        title: nt,
        relationType: rt,
        format: node.format || null,
        status: node.status || null,
        year: node?.startDate?.year || null
      });
    }
  }
  const streamingLinks = (obj?.externalLinks || [])
    .filter((l) => String(l?.type || '').toUpperCase() === 'STREAMING' && l?.site && isSafeExternalUrl(l?.url))
    .map((l) => ({
      site: l.site,
      url: l.url,
      language: l.language ? String(l.language).trim() : null
    }))
    .slice(0, 8);

  const audioSet = new Set();
  const origin = String(obj?.countryOfOrigin || '').toUpperCase();
  if (origin === 'JP') audioSet.add('Japanese');
  else if (origin === 'CN') audioSet.add('Mandarin');
  else if (origin === 'KR') audioSet.add('Korean');
  for (const c of obj?.characters?.edges || []) {
    for (const va of c?.voiceActors || []) {
      const lv = String(va?.languageV2 || '').trim();
      if (lv) audioSet.add(lv.charAt(0).toUpperCase() + lv.slice(1).toLowerCase());
    }
  }

  const studioNodes = Array.isArray(obj?.studios?.nodes) ? obj.studios.nodes : [];
  const animationStudios = studioNodes
    .filter((s) => s?.isAnimationStudio && s?.name)
    .map((s) => s.name);
  const producers = studioNodes
    .filter((s) => !s?.isAnimationStudio && s?.name)
    .map((s) => s.name);

  const tags = (Array.isArray(obj?.tags) ? obj.tags : [])
    .filter((t) => t?.name && !t?.isMediaSpoiler && Number(t?.rank || 0) >= 50)
    .sort((a, b) => Number(b.rank || 0) - Number(a.rank || 0))
    .slice(0, 8)
    .map((t) => t.name);

  const subtitleLangs = Array.from(
    new Set(
      streamingLinks
        .map((l) => String(l.language || '').trim())
        .filter(Boolean)
    )
  );

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let airingDay = null;
  if (obj?.nextAiringEpisode?.airingAt) {
    airingDay = dayNames[new Date(Number(obj.nextAiringEpisode.airingAt) * 1000).getDay()] || null;
  } else if (obj?.startDate?.year && obj?.startDate?.month && obj?.startDate?.day) {
    airingDay = dayNames[new Date(obj.startDate.year, obj.startDate.month - 1, obj.startDate.day).getDay()] || null;
  }

  const entry = {
    id: obj.id,
    idMal: obj.idMal || null,
    title: obj?.title?.english || obj?.title?.romaji || `Anime #${obj.id}`,
    titleRomaji: obj?.title?.romaji || null,
    titleNative: obj?.title?.native || null,
    coverImage: obj?.coverImage?.extraLarge || obj?.coverImage?.large || '',
    bannerImage: obj?.bannerImage || null,
    synopsis: stripHtml(obj?.description || '').slice(0, 1400),
    format: obj?.format || 'TV',
    status: obj?.status || 'NOT_YET_RELEASED',
    season: obj?.season || null,
    seasonYear: obj?.seasonYear || obj?.startDate?.year || null,
    airingDay,
    nextEpisodeNumber: obj?.nextAiringEpisode?.episode || null,
    releaseDateLabel: fd.label,
    releaseSortKey: fd.sortKey,
    episodes: obj?.episodes || null,
    duration: obj?.duration || null,
    genres: Array.isArray(obj?.genres) ? obj.genres : [],
    tags,
    studio: animationStudios[0] || studioNodes[0]?.name || null,
    studios: animationStudios,
    producers: producers.slice(0, 4),
    countryOfOrigin: obj?.countryOfOrigin || null,
    popularity: obj?.popularity || 0,
    averageScore: obj?.averageScore || null,
    trailer: normalizeExploreTrailer(obj?.trailer),
    isAdult: Boolean(obj?.isAdult),
    isConfirmedSequel,
    prequelTitle,
    relatedMedia: relatedMedia.slice(0, 8),
    streamingLinks,
    confirmedAudioLanguages: Array.from(audioSet),
    confirmedSubtitleLanguages: subtitleLangs,
    officialSourceName: 'AniList',
    officialSourceUrl: isSafeExternalUrl(obj?.siteUrl) ? obj.siteUrl : `https://anilist.co/anime/${obj.id}`,
    lastUpdatedLabel: todayLabel
  };

  if (entry.id) entryDetailCache.set(entry.id, entry);
  return entry;
}

export function buildExploreAniListQueryConfig({
  section,
  page = 1,
  season = 'SPRING',
  seasonYear = 2026,
  search = '',
  sortMode = 'popularity',
  formatFilter = 'all',
  movieFilter = 'all',
  includeAdult = false
} = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const q = String(search || '').trim();
  const sortEnum = (() => {
    if (q && sortMode === 'popularity') return 'SEARCH_MATCH';
    if (sortMode === 'score') return 'SCORE_DESC';
    if (sortMode === 'announcement') return 'ID_DESC';
    if (sortMode === 'release_date') {
      return section === 'upcoming' || section === 'sequels' ? 'POPULARITY_DESC' : 'START_DATE_DESC';
    }
    return 'POPULARITY_DESC';
  })();

  const varDefs = ['$page: Int', '$perPage: Int'];
  const mediaArgs = ['type: ANIME', 'sort: ' + sortEnum];
  const vars = { page: safePage, perPage: PER_PAGE_LIMIT };

  if (!includeAdult) {
    varDefs.push('$isAdult: Boolean');
    mediaArgs.push('isAdult: $isAdult');
    vars.isAdult = false;
  }

  if (q) {
    varDefs.push('$search: String');
    mediaArgs.push('search: $search');
    vars.search = q;
  }

  if (section === 'seasonal') {
    varDefs.push('$season: MediaSeason', '$seasonYear: Int');
    mediaArgs.push('season: $season', 'seasonYear: $seasonYear');
    vars.season = String(season || 'SPRING').toUpperCase();
    vars.seasonYear = Number(seasonYear) || 2026;
    if (formatFilter && formatFilter !== 'all') {
      if (formatFilter === 'OVA') {
        mediaArgs.push('format_in: [OVA, SPECIAL]');
      } else {
        varDefs.push('$format: MediaFormat');
        mediaArgs.push('format: $format');
        vars.format = formatFilter;
      }
    }
  } else if (section === 'upcoming') {
    // Strictly NOT_YET_RELEASED — never currently airing (RELEASING) shows
    mediaArgs.push('status: NOT_YET_RELEASED');
    if (formatFilter && formatFilter !== 'all') {
      if (formatFilter === 'OVA') {
        mediaArgs.push('format_in: [OVA, SPECIAL]');
      } else {
        varDefs.push('$format: MediaFormat');
        mediaArgs.push('format: $format');
        vars.format = formatFilter;
      }
    }
  } else if (section === 'sequels') {
    // Candidates with active/upcoming status + series formats; confirmed via PREQUEL edge
    mediaArgs.push('status_in: [NOT_YET_RELEASED, RELEASING]');
    mediaArgs.push('format_in: [TV, TV_SHORT, ONA]');
  } else if (section === 'movies') {
    mediaArgs.push('format: MOVIE');
    if (movieFilter === 'upcoming') {
      mediaArgs.push('status: NOT_YET_RELEASED');
    } else if (movieFilter === 'released') {
      mediaArgs.push('status_in: [FINISHED, RELEASING]');
    } else if (/^20\d{2}$/.test(String(movieFilter || ''))) {
      const yr = Number(movieFilter);
      mediaArgs.push(`startDate_greater: ${yr - 1}1231`, `startDate_lesser: ${yr + 1}0101`);
    } else if (movieFilter === 'earlier') {
      mediaArgs.push('startDate_lesser: 20230101');
    }
  }

  const query = `query (${varDefs.join(', ')}) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { total perPage currentPage lastPage hasNextPage }
      media(${mediaArgs.join(', ')}) {
        ${ANILIST_MEDIA_FIELDS}
      }
    }
  }`;

  const signature = JSON.stringify({
    section,
    season: vars.season || null,
    seasonYear: vars.seasonYear || null,
    search: q,
    sortMode,
    formatFilter,
    movieFilter,
    includeAdult: Boolean(includeAdult)
  });

  return { query, variables: vars, signature };
}

async function queryAniListPage(query, variables, todayLabel, { bypassCache = false } = {}) {
  const cacheKey = `${query}::${JSON.stringify(variables || {})}`;
  const cached = pageResultCache.get(cacheKey);
  if (!bypassCache && cached && Date.now() - cached.ts < PAGE_CACHE_TTL_MS) {
    return cached.result;
  }
  if (activePagePromises.has(cacheKey)) {
    return activePagePromises.get(cacheKey);
  }

  const reqPromise = (async () => {
    const delays = [900, 1900, 3200];
    let lastErr = null;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const resp = await fetch(ANILIST_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query, variables })
        });
        if (resp.status === 429 || resp.status >= 500) {
          const retrySec = Number(resp.headers?.get?.('retry-after') || 0);
          const waitMs = retrySec > 0 ? Math.min(retrySec * 1000, 5000) : delays[attempt];
          if (attempt < delays.length) {
            await new Promise((r) => setTimeout(r, waitMs || 1000));
            continue;
          }
          lastErr = resp.status === 429
            ? 'AniList rate limit reached. Wait a moment and tap Retry.'
            : `AniList returned HTTP ${resp.status}.`;
          break;
        }
        if (!resp.ok) {
          lastErr = `AniList request failed (HTTP ${resp.status}).`;
          break;
        }
        const data = await resp.json();
        const pageObj = data?.data?.Page;
        const arr = pageObj?.media;
        const rawInfo = pageObj?.pageInfo || {};
        if (!Array.isArray(arr)) {
          lastErr = data?.errors?.[0]?.message || 'Empty response from AniList.';
          break;
        }
        const seen = new Set();
        const items = arr
          .filter((m) => m?.id && !seen.has(m.id) && seen.add(m.id))
          .map((m) => normalizeAniListMedia(m, todayLabel));

        const pageInfo = {
          total: Number(rawInfo.total || items.length || 0),
          perPage: Number(rawInfo.perPage || PER_PAGE_LIMIT),
          currentPage: Number(rawInfo.currentPage || variables?.page || 1),
          lastPage: Number(rawInfo.lastPage || 1),
          hasNextPage: Boolean(rawInfo.hasNextPage)
        };
        const result = { items, pageInfo, error: null };
        if (pageResultCache.size > 160) {
          const firstKey = pageResultCache.keys().next().value;
          if (firstKey) pageResultCache.delete(firstKey);
        }
        pageResultCache.set(cacheKey, { ts: Date.now(), result });
        return result;
      } catch (err) {
        lastErr = err?.message || 'Network error while reaching AniList.';
        if (attempt < delays.length) {
          await new Promise((r) => setTimeout(r, delays[attempt]));
          continue;
        }
      }
    }
    return {
      items: [],
      pageInfo: {
        total: 0,
        perPage: PER_PAGE_LIMIT,
        currentPage: Number(variables?.page || 1),
        lastPage: 1,
        hasNextPage: false
      },
      error: lastErr || 'Unable to reach AniList.'
    };
  })().finally(() => {
    activePagePromises.delete(cacheKey);
  });

  activePagePromises.set(cacheKey, reqPromise);
  return reqPromise;
}

async function queryAniList(query, variables, todayLabel) {
  const res = await queryAniListPage(query, variables, todayLabel);
  return res.items;
}

export async function fetchExploreEntryById(animeId) {
  const aid = Number(animeId);
  if (!aid) return null;
  if (entryDetailCache.has(aid)) return entryDetailCache.get(aid);
  const query = `query ($id: Int) { Media(id: $id, type: ANIME) { ${ANILIST_MEDIA_FIELDS} } }`;
  try {
    const resp = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables: { id: aid } })
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const media = data?.data?.Media;
    if (!media?.id) return null;
    const todayLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return normalizeAniListMedia(media, todayLabel);
  } catch {
    return null;
  }
}

export async function loadExploreSectionPage(
  exState,
  section,
  { page = 1, append = false, includeAdult = false, force = false, onProgress } = {}
) {
  if (!['seasonal', 'upcoming', 'sequels', 'movies'].includes(section)) return [];
  const meta = exState.sectionMeta[section] || createEmptySectionMeta();
  exState.sectionMeta[section] = meta;

  const { signature } = buildExploreAniListQueryConfig({
    section,
    page,
    season: exState.season,
    seasonYear: exState.seasonYear,
    search: exState.searchQuery,
    sortMode: exState.sortMode,
    formatFilter: exState.formatFilter,
    movieFilter: exState.movieFilter,
    includeAdult
  });

  if (append && (meta.loadingMore || !meta.hasNextPage)) {
    return exState[section] || [];
  }

  const reqToken = `${section}:${signature}:${append ? `next_${meta.nextApiPage}` : `p_${page}`}`;
  if (!force && activeSectionPromises.has(reqToken)) {
    return activeSectionPromises.get(reqToken);
  }

  const todayLabel = exState.lastUpdatedLabel || new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const notify = () => {
    if (typeof onProgress === 'function') onProgress();
  };

  if (append) {
    meta.loadingMore = true;
  } else {
    meta.loading = !(exState[section]?.length && meta.signature === signature);
    if (section === 'seasonal') exState.seasonalLoading = true;
  }
  meta.error = null;
  meta.signature = signature;
  notify();

  const task = (async () => {
    try {
      let collected = [];
      let apiPage = append ? Math.max(2, Number(meta.nextApiPage) || 2) : Math.max(1, Number(page) || 1);
      let latestPageInfo = null;
      let latestError = null;
      // Sequels filter for verified PREQUEL edges so scan up to 3 pages per step to guarantee rich batches
      const maxScan = section === 'sequels' ? 3 : 1;

      for (let step = 0; step < maxScan; step++) {
        const cfg = buildExploreAniListQueryConfig({
          section,
          page: apiPage,
          season: exState.season,
          seasonYear: exState.seasonYear,
          search: exState.searchQuery,
          sortMode: exState.sortMode,
          formatFilter: exState.formatFilter,
          movieFilter: exState.movieFilter,
          includeAdult
        });
        const res = await queryAniListPage(cfg.query, cfg.variables, todayLabel, { bypassCache: force });
        if (res.error) {
          latestError = res.error;
          break;
        }
        latestPageInfo = res.pageInfo;
        const pageItems = section === 'sequels'
          ? res.items.filter((m) => m.isConfirmedSequel)
          : res.items;
        collected = mergeUniqueExploreEntries(collected, pageItems);
        apiPage += 1;
        if (!latestPageInfo?.hasNextPage) break;
        if (section !== 'sequels' || collected.length >= 20) break;
      }

      if (latestError && !collected.length) {
        meta.error = latestError;
        return exState[section] || [];
      }

      const prevList = append && Array.isArray(exState[section]) ? exState[section] : [];
      const merged = append ? mergeUniqueExploreEntries(prevList, collected) : collected;
      exState[section] = merged;

      if (section === 'seasonal' && !exState.searchQuery.trim() && exState.formatFilter === 'all') {
        exState.seasonalByKey[`${exState.season}_${exState.seasonYear}`] = merged;
      }

      meta.currentPage = (append ? meta.currentPage : 0) + 1;
      meta.nextApiPage = apiPage;
      meta.lastPage = Number(latestPageInfo?.lastPage || meta.lastPage || 1);
      meta.hasNextPage = Boolean(latestPageInfo?.hasNextPage);
      meta.apiHasNextPage = meta.hasNextPage;
      meta.totalCount = section === 'sequels'
        ? merged.length
        : Math.max(merged.length, Number(latestPageInfo?.total || merged.length || 0));
      meta.error = null;

      if (section === 'seasonal' || section === 'upcoming') {
        mergeAllDubEntries(exState);
      }
      writeSnapshotCache(exState);
      return merged;
    } finally {
      meta.loading = false;
      meta.loadingMore = false;
      if (section === 'seasonal') exState.seasonalLoading = false;
      activeSectionPromises.delete(reqToken);
      notify();
    }
  })();

  activeSectionPromises.set(reqToken, task);
  return task;
}

export async function loadExploreNextPage(exState, section, opts = {}) {
  return loadExploreSectionPage(exState, section, { ...opts, append: true });
}

function splitHeadlineSource(rawTitle, fallbackSource) {
  const clean = stripHtml(rawTitle);
  const idx = clean.lastIndexOf(' - ');
  if (idx > 14 && clean.length - idx <= 42) {
    return {
      headline: clean.slice(0, idx).trim(),
      sourceName: clean.slice(idx + 3).trim() || fallbackSource
    };
  }
  return { headline: clean, sourceName: fallbackSource };
}

function classifyNewsItem(headline, summary, cat = '') {
  const lower = `${headline} ${summary} ${cat}`.toLowerCase();
  const isRumoured = /\b(rumou?r|leak|alleged|unconfirmed|reportedly|speculat)\b/.test(lower);
  const categoryTag = isRumoured
    ? 'Rumoured'
    : /\b(dub|dubs|dubbed|english cast|hindi|tamil|telugu|malayalam|voice cast)\b/.test(lower)
    ? 'Dub'
    : /\b(season [2-9]|sequel|2nd season|3rd season|4th season|part 2)\b/.test(lower)
    ? 'Sequel'
    : /\b(film|movie|theatrical)\b/.test(lower)
    ? 'Movie'
    : /\b(announces|reveals|confirmed|green-?lit|trailer|premiere|lineup)\b/.test(lower)
    ? 'Official'
    : cat || 'Industry';
  return { isRumoured, categoryTag };
}

function readCachedNews() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.newsCache);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.items) && parsed.items.length && Date.now() - Number(parsed.ts || 0) < NEWS_CACHE_TTL_MS) {
      return parsed.items;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedNews(items) {
  try {
    if (Array.isArray(items) && items.length) {
      localStorage.setItem(STORAGE_KEYS.newsCache, JSON.stringify({ ts: Date.now(), items }));
    }
  } catch {
    // ignore quota errors
  }
}

async function fetchSingleRssViaJson(feed) {
  try {
    const resp = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    if (!Array.isArray(data?.items)) return [];
    const out = [];
    for (const it of data.items.slice(0, feed.max || 10)) {
      const { headline, sourceName } = splitHeadlineSource(it?.title || '', feed.source);
      const link = String(it?.link || '').trim();
      if (!headline || !isSafeExternalUrl(link)) continue;
      const summaryRaw = stripHtml(it?.description || '');
      const cleanSummary = summaryRaw.toLowerCase() === headline.toLowerCase() ? '' : summaryRaw;
      const summary = cleanSummary.slice(0, 200);
      const body = cleanSummary.length > 200 ? cleanSummary.slice(200, 700).trim() : '';
      const rawDate = String(it?.pubDate || '');
      const iso = rawDate.includes(' ') ? `${rawDate.replace(' ', 'T')}Z` : rawDate;
      const pubMs = Date.parse(iso) || Date.parse(rawDate) || 0;
      const pubLabel =
        pubMs > 0
          ? new Date(pubMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
          : rawDate.slice(0, 10);
      const imgMatch = String(it?.description || '').match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
      const cover = isSafeExternalUrl(it?.thumbnail) ? it.thumbnail : imgMatch && isSafeExternalUrl(imgMatch[1]) ? imgMatch[1] : null;
      const { isRumoured, categoryTag } = classifyNewsItem(headline, summary);
      out.push({
        id: String(it?.guid || link),
        headline,
        summary,
        body,
        coverImage: cover,
        publishedAtLabel: pubLabel,
        publishedSortKey: pubMs,
        sourceName,
        sourceUrl: link,
        categoryTag,
        isRumoured
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchLiveBrowserNews(force = false) {
  if (!force) {
    const cached = readCachedNews();
    if (cached) return cached;
  }
  const batch1 = await Promise.all(LIVE_RSS_FEEDS.slice(0, 2).map(fetchSingleRssViaJson));
  await new Promise((r) => setTimeout(r, 250));
  const batch2 = await Promise.all(LIVE_RSS_FEEDS.slice(2).map(fetchSingleRssViaJson));

  const seen = new Set();
  const merged = [];
  for (const list of [...batch1, ...batch2]) {
    for (const item of list) {
      const key = String(item.headline || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 56);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  merged.sort((a, b) => Number(b.publishedSortKey || 0) - Number(a.publishedSortKey || 0));
  if (merged.length) writeCachedNews(merged);
  return merged;
}

async function fetchMyDubListCounts(langKey) {
  const safeKey = String(langKey || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!safeKey) return null;
  try {
    const resp = await fetch(`${MYDUBLIST_BASE}/dubbed_${safeKey}.json`);
    if (!resp.ok) return null;
    const raw = await resp.json();
    const partial = new Set(Array.isArray(raw?.partial) ? raw.partial.map(Number) : []);
    const entries = Object.keys(raw || {})
      .filter((k) => /^[0-9]+$/.test(k))
      .map((k) => ({ malId: Number(k), sourceCount: Number(raw[k]) || 1 }))
      .filter((item) => item.malId > 0 && !partial.has(item.malId))
      .sort((a, b) => b.malId - a.malId);
    return { langKey: safeKey, total: entries.length, entries };
  } catch {
    return null;
  }
}

export async function loadMyDubListForLanguage(exState, langKey, { includeAdult = false, maxTitles = 50 } = {}) {
  const safeKey = String(langKey || '').toLowerCase();
  if (!safeKey || !['hindi', 'english', 'spanish', 'german', 'french', 'italian', 'portuguese', 'korean', 'chinese', 'tagalog', 'arabic', 'polish', 'russian', 'thai', 'indonesian'].includes(safeKey)) {
    return [];
  }
  const todayLabel = exState.lastUpdatedLabel || new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const countsData = await fetchMyDubListCounts(safeKey);
  if (!countsData || !countsData.entries.length) return [];

  exState.myDubListCounts[safeKey] = countsData.total;
  const countMap = new Map(countsData.entries.map((e) => [e.malId, e.sourceCount]));
  const targetIds = countsData.entries.slice(0, maxTitles).map((e) => e.malId);
  const chunks = [];
  for (let i = 0; i < targetIds.length; i += 50) chunks.push(targetIds.slice(i, i + 50));

  const query = `query ($ids: [Int], $isAdult: Boolean) { Page(page: 1, perPage: 50) { pageInfo { total perPage currentPage lastPage hasNextPage } media(type: ANIME, idMal_in: $ids, isAdult: $isAdult, sort: POPULARITY_DESC) { ${MYDUBLIST_MEDIA_FIELDS} } } }`;
  const chunkArrays = await Promise.all(
    chunks.map((chunk) => queryAniList(query, includeAdult ? { ids: chunk } : { ids: chunk, isAdult: false }, todayLabel))
  );
  const results = chunkArrays.flat();

  const uiLangId = safeKey === 'hindi' ? 'hindi' : safeKey === 'english' ? 'english' : 'other';
  const uiLangLabel = safeKey.charAt(0).toUpperCase() + safeKey.slice(1);
  const built = [];
  for (const item of results) {
    const srcCount = countMap.get(Number(item.idMal)) || 1;
    const statusRaw = String(item.status || '').toUpperCase();
    const releaseStatus =
      statusRaw === 'FINISHED' || statusRaw === 'RELEASING'
        ? 'released'
        : statusRaw === 'NOT_YET_RELEASED'
        ? item.releaseDateLabel === 'Date TBA'
          ? 'date_tba'
          : 'upcoming'
        : 'confirmed';
    built.push({
      id: `mdl_${item.idMal}_${safeKey}`,
      animeId: item.id,
      malId: item.idMal,
      title: item.title,
      coverImage: item.coverImage || '',
      format: item.format || 'TV',
      genres: Array.isArray(item.genres) ? item.genres : [],
      languageId: uiLangId,
      languageLabel: uiLangLabel,
      releaseDateLabel: item.releaseDateLabel || 'Date TBA',
      releaseYear: item.seasonYear || null,
      releaseStatus,
      streamingPlatform: item.streamingLinks?.[0]?.site || null,
      sourceName: `MyDubList (${srcCount} ${srcCount === 1 ? 'source' : 'sources'})`,
      sourceUrl: item.idMal ? `https://myanimelist.net/anime/${item.idMal}` : MYDUBLIST_HOME,
      publishedAtLabel: item.releaseDateLabel || 'Date TBA',
      lastUpdatedLabel: todayLabel,
      isRumoured: false,
      isMyDubList: true,
      note: `Verified ${uiLangLabel} dub via MyDubList (CC BY 4.0)`
    });
  }

  const existing = new Map((exState.myDubListEntries || []).map((d) => [d.id, d]));
  for (const entry of built) existing.set(entry.id, entry);
  exState.myDubListEntries = Array.from(existing.values());
  exState.myDubListLoadedLangs[safeKey] = true;
  mergeAllDubEntries(exState);
  writeSnapshotCache(exState);
  return built;
}

function mergeAllDubEntries(exState) {
  const base = buildDubEntries({
    seasonal: exState.seasonal,
    upcoming: exState.upcoming,
    news: exState.news,
    lastUpdatedLabel: exState.lastUpdatedLabel
  });
  const byKey = new Map();
  for (const entry of exState.myDubListEntries || []) {
    byKey.set(entry.id, entry);
  }
  const mdlKeySet = new Set(
    (exState.myDubListEntries || []).filter((m) => m.animeId).map((m) => `${m.animeId}_${m.languageId}`)
  );
  for (const entry of base) {
    if (entry.animeId && mdlKeySet.has(`${entry.animeId}_${entry.languageId}`)) continue;
    if (!byKey.has(entry.id)) byKey.set(entry.id, entry);
  }
  exState.dubs = Array.from(byKey.values());
}

export async function loadExploreSeasonalOnly(exState, { includeAdult = false, force = false, onProgress } = {}) {
  return loadExploreSectionPage(exState, 'seasonal', { page: 1, append: false, includeAdult, force, onProgress });
}

export async function loadExploreHubData(exState, { baseUrl = '', anonKey = '', includeAdult = false, force = false, onProgress } = {}) {
  const hasWarmCache =
    exState.lastUpdatedMs > 0 &&
    (exState.seasonal.length > 0 || exState.news.length > 0 || exState.dubs.length > 0);
  const isFresh = hasWarmCache && Date.now() - exState.lastUpdatedMs < SNAPSHOT_TTL_MS;

  if (!force && isFresh) {
    if (typeof onProgress === 'function') onProgress();
    return;
  }

  if (activeFullLoadPromise && !force) return activeFullLoadPromise;

  const todayLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const notify = () => {
    if (typeof onProgress === 'function') onProgress();
  };

  exState.loading = !hasWarmCache;
  exState.error = null;
  exState.newsSourceNote = '';
  notify();

  const run = (async () => {
    try {
      const seasonKey = `${exState.season}_${exState.seasonYear}`;
      const skipEdge = (() => {
        try {
          return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(EDGE_OFF_SESSION_KEY) === '1';
        } catch {
          return false;
        }
      })();

      let tasks = [];
      tasks.push(loadExploreSectionPage(exState, 'seasonal', { page: 1, includeAdult, force, onProgress: notify }));
      tasks.push(loadExploreSectionPage(exState, 'upcoming', { page: 1, includeAdult, force, onProgress: notify }));
      tasks.push(loadExploreSectionPage(exState, 'movies', { page: 1, includeAdult, force, onProgress: notify }));
      tasks.push(
        fetchLiveBrowserNews(force).then((items) => {
          if (items.length) {
            exState.news = items;
            notify();
          }
        })
      );

      await Promise.allSettled(tasks);

      const directLoaded =
        exState.seasonal.length > 0 ||
        exState.upcoming.length > 0 ||
        exState.movies.length > 0;

      if (!directLoaded && baseUrl && !skipEdge && !exState.searchQuery.trim()) {
        try {
          const headers = { 'Content-Type': 'application/json' };
          if (anonKey) {
            headers.apikey = anonKey;
            headers.Authorization = `Bearer ${anonKey}`;
          }
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const resp = await fetch(`${baseUrl.replace(/\/$/, '')}/functions/v1/explore-hub`, {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              section: 'all',
              season: exState.season,
              year: exState.seasonYear,
              includeAdult,
              force
            })
          });
          clearTimeout(timer);
          if (resp.ok) {
            const payload = await resp.json();
            if (payload?.ok) {
              if (!exState.news.length) exState.news = Array.isArray(payload.news) ? payload.news : [];
              exState.seasonal = Array.isArray(payload.seasonal) ? payload.seasonal : [];
              exState.seasonalByKey[seasonKey] = exState.seasonal;
              exState.upcoming = Array.isArray(payload.upcoming) ? payload.upcoming : [];
              exState.sequels = Array.isArray(payload.sequels) ? payload.sequels : [];
              exState.movies = Array.isArray(payload.movies) ? payload.movies : [];
              const pm = payload.pageInfo || {};
              const applyMeta = (sec, arr, info) => {
                exState.sectionMeta[sec] = {
                  ...createEmptySectionMeta(),
                  totalCount: Number(info?.total || arr.length || 0),
                  currentPage: arr.length ? 1 : 0,
                  lastPage: Number(info?.lastPage || 1),
                  hasNextPage: Boolean(info?.hasNextPage),
                  nextApiPage: 2,
                  apiHasNextPage: Boolean(info?.hasNextPage)
                };
              };
              applyMeta('seasonal', exState.seasonal, pm.seasonal);
              applyMeta('upcoming', exState.upcoming, pm.upcoming);
              applyMeta('sequels', exState.sequels, pm.upcoming);
              applyMeta('movies', exState.movies, pm.movies);
            }
          } else if (resp.status === 404 || resp.status === 401 || resp.status === 403) {
            try { sessionStorage.setItem(EDGE_OFF_SESSION_KEY, '1'); } catch {}
          }
        } catch {
          try { sessionStorage.setItem(EDGE_OFF_SESSION_KEY, '1'); } catch {}
        }
      }

      exState.lastUpdatedLabel = todayLabel;
      exState.lastUpdatedMs = Date.now();
      mergeAllDubEntries(exState);
      writeSnapshotCache(exState);

      if (exState.seasonal.length === 0 && exState.upcoming.length === 0 && exState.news.length === 0) {
        exState.error = 'Unable to reach live anime feeds right now. Tap refresh to try again.';
      }
    } finally {
      exState.loading = false;
      activeFullLoadPromise = null;
      notify();
    }
  })();

  activeFullLoadPromise = run;
  return run;
}

export function getExploreCounts(exState, catalogCount = 0) {
  const countFor = (sec) => {
    const loaded = (exState[sec] || []).length;
    const total = Number(exState.sectionMeta?.[sec]?.totalCount || 0);
    return Math.max(loaded, total);
  };
  return {
    catalog: Number(catalogCount) || 0,
    news: exState.news.length,
    seasonal: countFor('seasonal'),
    upcoming: countFor('upcoming'),
    sequels: countFor('sequels'),
    movies: countFor('movies'),
    dub_explorer: exState.dubs.length
  };
}

function renderStatusPill(label, tone = 'gold') {
  const colorMap = {
    gold: 'var(--accent-primary)',
    green: '#5CE098',
    amber: '#F5BA3B',
    red: '#F0646F',
    muted: 'var(--text-muted)'
  };
  const bgMap = {
    gold: 'var(--accent-soft)',
    green: 'rgba(92,224,152,0.16)',
    amber: 'rgba(245,186,59,0.16)',
    red: 'rgba(240,100,111,0.16)',
    muted: 'var(--surface-subtle)'
  };
  const c = colorMap[tone] || colorMap.gold;
  const bg = bgMap[tone] || bgMap.gold;
  return `<span style="display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:0.45px;text-transform:uppercase;color:${c};background:${bg};border:1px solid ${c}44;white-space:nowrap;">${esc(label)}</span>`;
}

function statusToneForDub(status) {
  if (status === 'released') return 'green';
  if (status === 'rumoured') return 'amber';
  if (status === 'delayed') return 'red';
  if (status === 'date_tba') return 'muted';
  return 'gold';
}

function statusToneForAnime(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'RELEASING') return 'green';
  if (s === 'NOT_YET_RELEASED') return 'gold';
  if (s === 'CANCELLED') return 'red';
  return 'muted';
}

export function renderExploreStylesOnce() {
  if (document.getElementById('au-explore-styles')) return;
  const style = document.createElement('style');
  style.id = 'au-explore-styles';
  style.textContent = `
    .ex-trigger-wrap { position:relative; margin:6px 0 14px; z-index:45; }
    .ex-trigger-row { display:flex; align-items:center; gap:8px; }
    .ex-trigger-btn {
      width:100%; min-height:70px; display:flex; align-items:center; gap:14px;
      padding:11px 14px; border-radius:9999px; border:1px solid var(--accent-border);
      background:var(--glass-surface, rgba(18, 20, 28, 0.78));
      backdrop-filter:blur(20px) saturate(160%); -webkit-backdrop-filter:blur(20px) saturate(160%);
      color:var(--text-primary); cursor:pointer; text-align:left;
      box-shadow:0 18px 44px -18px rgba(0,0,0,0.90), 0 0 24px -14px var(--accent-glow), inset 0 1px 0 rgba(255,255,255,0.09);
      transition:border-color 0.24s ease, box-shadow 0.28s ease, background-color 0.24s ease;
    }
    .ex-trigger-btn:hover, .ex-trigger-btn.open {
      border-color:var(--accent-primary);
      background:var(--glass-surface-strong, rgba(20, 22, 32, 0.88));
      box-shadow:0 22px 50px -16px rgba(0,0,0,0.95), 0 0 32px -10px var(--accent-glow), inset 0 1px 0 rgba(227,196,107,0.30);
    }
    .ex-trigger-icon {
      width:44px; height:44px; border-radius:16px; display:grid; place-items:center; flex-shrink:0;
      background:var(--accent-soft); border:1px solid var(--accent-border); color:var(--accent-primary);
    }
    .ex-chevron { transition:transform 0.36s cubic-bezier(0.34,1.28,0.64,1), color 0.22s ease; color:var(--text-secondary); flex-shrink:0; }
    .ex-trigger-btn.open .ex-chevron { transform:rotate(180deg); color:var(--accent-primary); }
    .ex-refresh-pill {
      min-height:36px; padding:0 13px; display:inline-flex; align-items:center; gap:6px; border-radius:9999px;
      border:1px solid var(--border-subtle); background:var(--card-bg);
      color:var(--text-secondary); font-size:11.5px; font-weight:600; cursor:pointer; flex-shrink:0;
      transition:border-color 0.18s ease, color 0.18s ease, background-color 0.18s ease;
    }
    .ex-refresh-pill:hover { border-color:var(--accent-border); color:var(--accent-primary); background:var(--accent-soft); }
    .ex-refresh-pill:disabled { opacity:0.55; cursor:default; }

    @keyframes exPanelEnter {
      from { opacity:0; transform:translateY(-10px) scale(0.975); }
      to { opacity:1; transform:translateY(0) scale(1); }
    }
    .ex-menu-panel {
      position:absolute; left:0; right:0; top:calc(100% + 10px); z-index:45;
      background:var(--glass-surface-strong, rgba(14, 16, 23, 0.95));
      backdrop-filter:blur(22px) saturate(165%); -webkit-backdrop-filter:blur(22px) saturate(165%);
      border:1px solid var(--accent-border);
      border-radius:28px; padding:10px;
      box-shadow:0 28px 60px -18px rgba(0,0,0,0.96), 0 0 28px -16px var(--accent-glow), inset 0 1px 0 rgba(255,255,255,0.08);
      transform-origin:top center;
      opacity:0; transform:translateY(-10px) scale(0.975);
      pointer-events:none; visibility:hidden;
      transition:opacity 0.22s cubic-bezier(0.22,1,0.36,1), transform 0.30s cubic-bezier(0.22,1,0.36,1), visibility 0.22s ease;
    }
    .ex-menu-panel.is-open {
      opacity:1; transform:translateY(0) scale(1);
      pointer-events:auto; visibility:visible;
      animation:exPanelEnter 0.26s cubic-bezier(0.22,1,0.36,1);
    }
    .ex-thread-bridge {
      position:absolute; left:34px; top:-11px; width:2px; height:12px;
      background:linear-gradient(180deg, var(--accent-primary), rgba(227,196,107,0.5));
      box-shadow:0 0 10px var(--accent-glow); pointer-events:none;
    }
    .ex-menu-list { position:relative; display:flex; flex-direction:column; gap:2px; overflow:hidden; border-radius:22px; }
    .ex-thread-trunk {
      position:absolute; left:24px; top:0; bottom:24px; width:2px; border-radius:999px;
      background:linear-gradient(180deg, var(--accent-primary) 0%, var(--accent-soft-strong) 55%, var(--border-medium) 100%);
      box-shadow:0 0 8px var(--accent-glow); opacity:0.82; pointer-events:none;
    }
    .ex-menu-row { position:relative; padding-left:52px; padding-right:4px; padding-top:4px; padding-bottom:4px; }
    .ex-thread-branch {
      position:absolute; left:24px; top:50%; width:18px; height:18px;
      transform:translateY(-100%); border-left:2px solid var(--border-medium);
      border-bottom:2px solid var(--border-medium); border-bottom-left-radius:10px; pointer-events:none;
      transition:border-color 0.2s ease;
    }
    .ex-thread-dot {
      position:absolute; left:40px; top:50%; width:7px; height:7px; border-radius:999px;
      transform:translateY(-50%); background:var(--text-muted); border:1px solid rgba(255,255,255,0.16); pointer-events:none;
      transition:transform 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease;
    }
    .ex-menu-row.active .ex-thread-branch,
    .ex-menu-row:hover .ex-thread-branch { border-color:var(--accent-primary); }
    .ex-menu-row.active .ex-thread-dot,
    .ex-menu-row:hover .ex-thread-dot {
      background:var(--accent-primary); border-color:#FFF6D9; box-shadow:0 0 11px var(--accent-glow);
      transform:translateY(-50%) scale(1.22);
    }
    .ex-menu-item {
      min-height:50px; width:100%; display:flex; align-items:center; gap:12px;
      padding:8px 12px; border-radius:16px; border:1px solid transparent; background:transparent;
      color:var(--text-primary); font-size:14.5px; font-weight:600; cursor:pointer; text-align:left;
      transition:background 0.18s ease, border-color 0.18s ease, color 0.18s ease;
    }
    .ex-menu-item:hover { background:linear-gradient(90deg, var(--accent-soft) 0%, transparent 100%); border-color:var(--accent-border); }
    .ex-menu-item.active {
      background:linear-gradient(90deg, var(--accent-soft-strong) 0%, var(--accent-soft) 100%);
      color:var(--accent-primary); font-weight:700;
      border-color:var(--accent-border);
      box-shadow:inset 0 1px 0 rgba(255,255,255,0.08);
    }
    .ex-menu-label { flex:1; }
    .ex-badge {
      min-width:40px; height:26px; padding:0 9px; border-radius:999px;
      display:inline-flex; align-items:center; justify-content:center;
      font-size:12px; font-weight:600; font-variant-numeric:tabular-nums;
      background:var(--surface-pill); color:var(--text-secondary); border:1px solid var(--border-subtle);
    }
    .ex-menu-item.active .ex-badge, .ex-trigger-btn .ex-badge {
      background:var(--accent-soft); color:var(--accent-primary); border-color:var(--accent-border);
    }

    .ex-brand-header {
      display:flex; align-items:center; justify-content:space-between; gap:12px;
      padding:2px 4px 8px; font-size:11px; font-weight:600; letter-spacing:0.22em; text-transform:uppercase;
    }
    .ex-brand-dot {
      width:8px; height:8px; border-radius:9999px; background:var(--accent-primary);
      box-shadow:0 0 8px var(--accent-primary); display:inline-block;
    }

    .ex-section-hero {
      display:flex; align-items:flex-end; justify-content:space-between; gap:12px;
      padding:2px 2px 6px; flex-wrap:wrap;
    }
    .ex-section-title {
      margin:0; font-size:34px; font-weight:600; line-height:1.0; color:var(--text-primary);
    }
    .ex-section-sub {
      margin:6px 0 0; font-size:13px; color:var(--text-secondary); line-height:1.4;
    }
    .ex-filter-panel {
      background:var(--card-bg); border:1px solid var(--border-subtle);
      backdrop-filter:blur(18px) saturate(140%); -webkit-backdrop-filter:blur(18px) saturate(140%);
      border-radius:22px; padding:12px; display:flex; flex-direction:column; gap:8px;
      margin-bottom:10px; box-shadow:0 14px 36px -18px rgba(0,0,0,0.65);
    }
    .ex-filter-divider { border-top:1px solid var(--border-subtle); padding-top:8px; }
    .ex-pill-row { display:flex; gap:6px; overflow-x:auto; padding:1px 0; scrollbar-width:none; }
    .ex-pill-row::-webkit-scrollbar { display:none; }
    .ex-pill {
      min-height:38px; padding:0 14px; border-radius:999px; border:1px solid var(--border-subtle);
      background:var(--surface-pill); color:var(--text-secondary); font-size:12px; font-weight:600;
      cursor:pointer; white-space:nowrap; flex-shrink:0; display:inline-flex; align-items:center; justify-content:center; gap:6px;
      transition:border-color 0.16s ease, background 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
    }
    .ex-pill:hover { border-color:var(--accent-border); color:var(--text-primary); }
    .ex-pill.active {
      background:var(--accent-soft-strong); color:var(--accent-primary);
      border-color:var(--accent-border); font-weight:700;
      box-shadow:0 0 18px -8px var(--accent-glow);
    }
    .ex-pill.rumour.active {
      background:rgba(245,186,59,0.2); color:#F5BA3B; border-color:#F5BA3B99;
    }
    .ex-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(310px, 1fr)); gap:14px; padding:8px 0 18px; }
    .ex-card {
      background:var(--card-bg); border:1px solid var(--border-subtle);
      backdrop-filter:blur(18px) saturate(140%); -webkit-backdrop-filter:blur(18px) saturate(140%);
      border-radius:22px; padding:12px; display:flex; flex-direction:column; gap:11px;
      cursor:pointer; box-shadow:0 14px 36px -18px rgba(0,0,0,0.72);
      transition:border-color 0.22s ease, transform 0.24s cubic-bezier(0.22,1,0.36,1), box-shadow 0.24s ease;
    }
    .ex-card:hover { border-color:var(--accent-border); transform:translateY(-2px); box-shadow:0 18px 40px -16px rgba(0,0,0,0.82); }
    .ex-card.rumour { border-color:rgba(245,186,59,0.48); }
    .ex-banner-media {
      position:relative; width:100%; height:144px; border-radius:18px; overflow:hidden;
      background:linear-gradient(135deg, #1b1e2e 0%, #0b0d14 100%);
    }
    .ex-banner-media.wide { height:158px; }
    .ex-banner-img {
      width:100%; height:100%; object-fit:cover; display:block;
      transition:transform 0.4s cubic-bezier(0.22,1,0.36,1);
    }
    .ex-card:hover .ex-banner-img { transform:scale(1.03); }
    .ex-banner-scrim {
      position:absolute; inset:0; pointer-events:none;
      background:linear-gradient(180deg, rgba(6,8,14,0.22) 0%, rgba(6,8,14,0.30) 44%, rgba(6,8,14,0.90) 100%);
    }
    .ex-banner-top {
      position:absolute; top:10px; left:10px; right:10px; z-index:2;
      display:flex; align-items:center; justify-content:space-between; gap:8px;
    }
    .ex-banner-trailer-btn {
      min-height:34px; padding:0 12px; border-radius:999px;
      background:rgba(8,10,16,0.68); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px);
      border:1px solid rgba(227,196,107,0.48); color:#F7E5AE;
      font-size:11.5px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; gap:5px;
      transition:background 0.18s ease, border-color 0.18s ease;
    }
    .ex-banner-trailer-btn:hover { background:rgba(227,196,107,0.24); border-color:#F7E5AE; }
    .ex-banner-title {
      position:absolute; left:14px; right:14px; bottom:11px; z-index:2; margin:0;
      font-size:23px; font-weight:600; line-height:1.15; color:#FFFFFF;
      text-shadow:0 2px 12px rgba(0,0,0,0.82);
      display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;
    }
    .ex-banner-footer {
      display:flex; align-items:center; justify-content:space-between; gap:10px; padding:0 2px;
    }
    .ex-poster-wrap { position:relative; width:74px; aspect-ratio:0.70; border-radius:14px; overflow:hidden; background:var(--elevated-surface); flex-shrink:0; }
    .ex-poster { width:100%; height:100%; object-fit:cover; display:block; }
    .ex-score-chip {
      padding:3px 9px; border-radius:999px;
      font-size:11px; font-weight:700; font-variant-numeric:tabular-nums;
      background:rgba(8,10,16,0.74); backdrop-filter:blur(8px); color:#F7E5AE;
      border:1px solid rgba(227,196,107,0.42); display:inline-flex; align-items:center; gap:4px;
    }
    .ex-news-card {
      background:var(--card-bg); border:1px solid var(--border-subtle);
      backdrop-filter:blur(18px) saturate(140%); -webkit-backdrop-filter:blur(18px) saturate(140%);
      border-radius:22px; overflow:hidden; display:flex; flex-direction:column;
      box-shadow:0 14px 36px -18px rgba(0,0,0,0.72);
      transition:border-color 0.22s ease;
    }
    .ex-news-card:hover { border-color:var(--accent-border); }
    .ex-news-card.rumour { border-color:rgba(245,186,59,0.48); }

    .ex-pager-footer {
      display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px;
      padding:12px 0 96px;
    }
    .ex-load-more-btn {
      min-height:48px; padding:0 22px; border-radius:999px;
      background:var(--accent-soft-strong); border:1px solid var(--accent-border);
      color:var(--accent-primary); font-size:12.5px; font-weight:700; letter-spacing:0.6px;
      text-transform:uppercase; cursor:pointer; display:inline-flex; align-items:center; gap:8px;
    }
    .ex-load-more-btn:disabled { opacity:0.6; cursor:default; }

    /* Cinematic Explore Anime Details Modal */
    .ex-modal-backdrop {
      position:fixed; inset:0; background:rgba(4,5,10,0.80); backdrop-filter:blur(10px);
      -webkit-backdrop-filter:blur(10px); z-index:9900;
      display:flex; align-items:flex-end; justify-content:center; padding:8px;
    }
    @media (min-width:720px) { .ex-modal-backdrop { align-items:center; padding:20px; } }
    .ex-modal {
      width:100%; max-width:720px; max-height:92vh; overflow-y:auto;
      background:var(--bg-secondary); border:1px solid var(--accent-border);
      border-radius:26px; color:var(--text-primary); box-shadow:0 30px 80px rgba(0,0,0,0.88);
    }
    .ex-hero { position:relative; min-height:215px; overflow:hidden; border-radius:26px 26px 0 0; }
    .ex-hero-bg {
      position:absolute; inset:0; width:100%; height:100%; object-fit:cover;
      filter:brightness(0.58) saturate(1.15); transform:scale(1.03);
    }
    .ex-hero-bg.is-poster-fallback { filter:blur(14px) brightness(0.42); transform:scale(1.14); }
    .ex-hero-scrim {
      position:absolute; inset:0;
      background:linear-gradient(180deg, rgba(8,10,16,0.28) 0%, rgba(8,10,16,0.72) 55%, var(--bg-secondary) 100%);
    }
    .ex-modal-close {
      position:absolute; top:14px; right:14px; z-index:5; width:48px; height:48px;
      border-radius:999px; border:1px solid rgba(255,255,255,0.22);
      background:rgba(10,12,18,0.72); backdrop-filter:blur(10px);
      color:#FFFFFF; font-size:18px; cursor:pointer; display:grid; place-items:center;
    }
    .ex-modal-close:hover { border-color:var(--accent-primary); color:var(--accent-primary); }
    .ex-hero-content {
      position:relative; z-index:2; display:flex; gap:16px; align-items:flex-end;
      padding:62px 20px 16px;
    }
    .ex-hero-poster {
      width:104px; aspect-ratio:0.68; object-fit:cover; border-radius:16px; flex-shrink:0;
      border:1.5px solid var(--accent-border); box-shadow:0 16px 36px rgba(0,0,0,0.68);
      background:var(--elevated-surface);
    }
    @media (min-width:600px) { .ex-hero-poster { width:122px; } }
    .ex-modal-body { padding:6px 20px 22px; display:flex; flex-direction:column; gap:14px; }
    .ex-ratings-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:10px; }
    .ex-rating-box {
      background:var(--card-bg); border:1px solid var(--border-subtle); border-radius:16px;
      padding:10px 13px; display:flex; flex-direction:column; gap:3px;
    }
    .ex-info-card {
      background:var(--card-bg); border:1px solid var(--border-subtle); border-radius:18px;
      padding:13px 14px; display:flex; flex-direction:column; gap:8px;
    }
    .ex-trailer-unavail {
      aspect-ratio:16 / 9; border-radius:18px; background:var(--elevated-surface);
      border:1px dashed var(--border-medium); display:flex; flex-direction:column;
      align-items:center; justify-content:center; gap:8px; text-align:center; padding:18px;
      color:var(--text-secondary);
    }
    .ex-rel-chip {
      display:inline-flex; flex-direction:column; align-items:flex-start; gap:2px;
      padding:8px 12px; border-radius:14px; background:var(--surface-pill);
      border:1px solid var(--border-subtle); cursor:pointer; text-align:left; min-height:48px;
      max-width:220px; transition:border-color 0.16s ease;
    }
    .ex-rel-chip:hover { border-color:var(--accent-primary); }
  `;
  document.head.appendChild(style);
}

export function renderExploreHeaderHtml(exState, catalogCount = 0) {
  renderExploreStylesOnce();
  const counts = getExploreCounts(exState, catalogCount);
  const activeObj = EXPLORE_SECTIONS.find((s) => s.id === exState.activeSection) || EXPLORE_SECTIONS[0];
  const activeCount = counts[activeObj.id] || 0;
  const activeMeta = exState.sectionMeta?.[activeObj.id];
  const activeBadgeLabel = activeMeta?.hasNextPage && activeCount >= 50 ? `${activeCount}+` : `${activeCount}`;

  const menuHtml = `
      <nav class="ex-menu-panel ${exState.menuOpen ? 'is-open' : ''}" aria-label="Explore Categories" aria-hidden="${!exState.menuOpen}" data-testid="explore-nav-menu-panel">
        <div class="ex-thread-bridge" aria-hidden="true"></div>
        <div class="ex-menu-list">
          <div class="ex-thread-trunk" aria-hidden="true"></div>
          ${EXPLORE_SECTIONS.map((s) => {
            const active = s.id === exState.activeSection;
            const c = counts[s.id] || 0;
            const m = exState.sectionMeta?.[s.id];
            const cLabel = m?.hasNextPage && c >= 50 ? `${c}+` : `${c}`;
            return `<div class="ex-menu-row ${active ? 'active' : ''}">
              <div class="ex-thread-branch" aria-hidden="true"></div>
              <div class="ex-thread-dot" aria-hidden="true"></div>
              <button type="button" class="ex-menu-item ${active ? 'active' : ''}" data-ex-section="${s.id}" data-testid="explore-menu-item-${s.id}">
                <span class="ex-trigger-icon" style="width:36px;height:36px;border-radius:12px;">${sectionIconSvg(s.id)}</span>
                <span class="ex-menu-label">${esc(s.label)}</span>
                <span class="ex-badge">${esc(cLabel)}</span>
              </button>
            </div>`;
          }).join('')}
        </div>
      </nav>`;

  return `
    <div class="ex-trigger-wrap" id="ex-dropdown-wrap">
      <button type="button" class="ex-trigger-btn ${exState.menuOpen ? 'open' : ''}" id="btn-explore-menu-toggle" aria-expanded="${Boolean(exState.menuOpen)}">
        <span class="ex-trigger-icon">${sectionIconSvg(activeObj.id)}</span>
        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:var(--text-muted);line-height:1.25;">EXPLORE</div>
          <div style="font-size:16px;font-weight:700;line-height:1.25;color:var(--accent-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(activeObj.label)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;padding-right:4px;flex-shrink:0;">
          ${activeCount > 0 ? `<span class="ex-badge">${esc(activeBadgeLabel)}</span>` : ''}
          <svg class="ex-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
        </div>
      </button>
      ${menuHtml}
    </div>
  `;
}

function sortEntries(entries, mode) {
  const arr = [...entries];
  if (mode === 'popularity') return arr.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  if (mode === 'score') return arr.sort((a, b) => (b.averageScore || 0) - (a.averageScore || 0));
  if (mode === 'announcement') return arr.sort((a, b) => (b.id || 0) - (a.id || 0));
  return arr.sort((a, b) => (a.releaseSortKey || 99999999) - (b.releaseSortKey || 99999999));
}

function renderSectionRefreshButtonHtml(exState) {
  return `
    <button type="button" class="ex-refresh-pill" id="btn-explore-refresh" title="Refresh live data" ${exState.loading ? 'disabled' : ''}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><polyline points="21 3 21 8 16 8"/></svg>
      <span>${exState.loading ? 'Syncing…' : 'Refresh'}</span>
    </button>
  `;
}

function formatWaitingCount(pop) {
  const n = Number(pop || 0);
  if (!n) return '';
  if (n >= 1000) return `${Math.round(n / 1000)}k waiting`;
  return `${n} waiting`;
}

function renderCleanAnimeCardHtml(entry, exState, mode) {
  const isBm = exState.bookmarkAnimeIds.has(entry.id);
  const isFl = exState.followAlertIds.has(entry.id);
  const artwork = isSafeExternalUrl(entry.bannerImage) ? entry.bannerImage : entry.coverImage;
  const hasTrailer = Boolean(entry.trailer?.id);
  const wide = mode === 'movies';
  const scoreOutOfTen = entry.averageScore ? (entry.averageScore / 10).toFixed(1) : null;

  let footerLeft = '';
  let footerRight = '';

  if (mode === 'seasonal') {
    const line1 = [entry.studio || String(entry.format || 'TV').replace(/_/g, ' '), scoreOutOfTen ? `★ ${scoreOutOfTen}` : null].filter(Boolean).join(' • ');
    const epStr = entry.nextEpisodeNumber
      ? `Ep ${Math.max(1, entry.nextEpisodeNumber - 1)}/${entry.episodes || '?'}`
      : entry.episodes
      ? `${entry.episodes} ep`
      : entry.releaseDateLabel || 'TBA';
    const dayStr = entry.airingDay || (entry.season ? entry.season.charAt(0) + entry.season.slice(1).toLowerCase() : '');
    const line2 = [dayStr, epStr].filter(Boolean).join(' • ');
    footerLeft = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(line1)}</div>
        <div style="font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums;margin-top:2px;">${esc(line2)}</div>
      </div>
    `;
    footerRight = `
      <button type="button" class="ex-pill ${isBm ? 'active' : ''}" data-ex-bm-anime="${entry.id}" style="min-height:34px;padding:0 13px;font-size:11.5px;flex-shrink:0;">
        ${isBm ? 'Saved' : 'Save'}
      </button>
    `;
  } else if (mode === 'upcoming') {
    const windowLabel = entry.season
      ? `${entry.season.charAt(0) + entry.season.slice(1).toLowerCase()} ${entry.seasonYear || ''}`.trim()
      : entry.releaseDateLabel || 'Date TBA';
    const popStr = formatWaitingCount(entry.popularity);
    const subLine = [entry.studio || String(entry.format || 'TV').replace(/_/g, ' '), popStr].filter(Boolean).join(' • ');
    footerLeft = `
      <div style="min-width:0;flex:1;">
        <span style="display:inline-block;padding:2px 10px;border-radius:999px;font-size:10.5px;font-weight:600;background:var(--accent-soft);border:1px solid var(--accent-border);color:var(--accent-primary);">${esc(windowLabel)}</span>
        <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(subLine)}</div>
      </div>
    `;
    footerRight = `
      <button type="button" class="ex-pill ${isFl ? 'active' : ''}" data-ex-fl-anime="${entry.id}" style="min-height:36px;padding:0 14px;font-size:12px;flex-shrink:0;">
        ${isFl ? '✓ Reminder Set' : '🔔 Notify Me'}
      </button>
    `;
  } else {
    const runtimeLabel = entry.duration ? `${entry.duration} min` : (entry.status === 'NOT_YET_RELEASED' ? 'TBA' : null);
    const line1 = [entry.studio || 'Feature', entry.seasonYear || entry.releaseDateLabel, runtimeLabel].filter(Boolean).join(' • ');
    footerLeft = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(line1)}</div>
      </div>
    `;
    footerRight = `
      <button type="button" class="ex-pill ${isBm ? 'active' : ''}" data-ex-bm-anime="${entry.id}" style="min-height:34px;padding:0 14px;font-size:11.5px;flex-shrink:0;">
        ${isBm ? 'Saved' : 'Save'}
      </button>
    `;
  }

  return `
    <article class="ex-card" data-ex-open-detail="${entry.id}">
      <div class="ex-banner-media ${wide ? 'wide' : ''}">
        ${artwork ? `<img class="ex-banner-img" src="${esc(artwork)}" alt="${esc(entry.title)}" loading="lazy" />` : ''}
        <div class="ex-banner-scrim"></div>
        ${
          hasTrailer
            ? `<div style="position:absolute;top:10px;right:10px;z-index:2;">
                <button type="button" class="ex-banner-trailer-btn" data-ex-play-card-trailer="${entry.id}">▶ Trailer</button>
              </div>`
            : ''
        }
        <h4 class="serif-heading ex-banner-title">${esc(entry.title)}</h4>
      </div>
      <div class="ex-banner-footer">
        ${footerLeft}
        ${footerRight}
      </div>
    </article>
  `;
}

function renderPagerFooterHtml(sectionId, meta, count) {
  return `
    <div class="ex-pager-footer" id="ex-load-more-sentinel" data-ex-section-sentinel="${sectionId}">
      ${meta.error && count ? `<div style="font-size:12px;color:#F0646F;">${esc(meta.error)}</div>` : ''}
      ${
        meta.loadingMore
          ? `<div style="font-size:12.5px;color:var(--accent-primary);font-weight:600;">Loading more anime from AniList...</div>`
          : meta.hasNextPage
          ? `<button type="button" class="ex-load-more-btn" id="btn-explore-load-more" data-ex-load-more="${sectionId}">Load More Anime</button>`
          : ''
      }
    </div>
  `;
}

function renderNewsBodyHtml(exState) {
  const articles = exState.news || [];
  return `
    <div class="ex-section-hero" style="padding-bottom:8px;">
      <div>
        <h2 class="serif-heading ex-section-title" style="font-size:36px;">News</h2>
        <p class="ex-section-sub">Editorial anime &amp; donghua dispatches.</p>
      </div>
    </div>
    ${
      exState.loading && !articles.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">Loading live Anime News Network headlines...</div>`
        : !articles.length
        ? `<div class="ex-filter-panel" style="padding:28px 16px;text-align:center;color:var(--text-secondary);">
            <div>No news dispatches available right now.</div>
            <button type="button" class="ex-load-more-btn" id="btn-explore-refresh" style="margin-top:12px;">Retry</button>
          </div>`
        : `<div style="display:flex;flex-direction:column;gap:14px;padding:6px 0 96px;">
            ${articles
              .map((a) => {
                const expanded = exState.expandedNews?.has?.(a.id);
                const safeLink = isSafeExternalUrl(a.sourceUrl) ? a.sourceUrl : '';
                const extraBody = a.body || '';
                return `<article class="ex-card ${a.isRumoured ? 'rumour' : ''}" style="padding:16px;gap:10px;cursor:default;">
                  <div style="display:flex;align-items:center;justify-content:space-between;font-size:11px;">
                    ${renderStatusPill(a.isRumoured ? 'Rumoured' : (a.categoryTag || 'News'), a.isRumoured ? 'amber' : 'gold')}
                    <span style="color:var(--text-muted);">${esc(a.publishedAtLabel)}</span>
                  </div>
                  <h3 class="serif-heading" style="margin:0;font-size:23px;font-weight:600;color:var(--text-primary);line-height:1.25;">${esc(a.headline)}</h3>
                  ${a.summary ? `<p style="margin:0;font-size:13px;color:var(--text-secondary);line-height:1.6;">${esc(a.summary)}</p>` : ''}
                  ${
                    expanded
                      ? `<div style="padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:8px;">
                          ${extraBody ? `<p style="margin:0;font-size:13px;color:var(--text-primary);opacity:0.88;line-height:1.6;">${esc(extraBody)}</p>` : ''}
                          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;">
                            <span style="color:var(--text-muted);">Source: ${esc(a.sourceName || 'Anime News Network')}</span>
                            ${safeLink ? `<a href="${esc(safeLink)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);font-weight:600;text-decoration:none;">Open article ↗</a>` : ''}
                          </div>
                        </div>`
                      : ''
                  }
                  <button type="button" data-ex-toggle-news="${esc(a.id)}" style="align-self:flex-start;background:none;border:none;padding:4px 0;font-size:12px;font-weight:600;color:var(--accent-primary);cursor:pointer;">
                    ${expanded ? 'Show less ↑' : 'Read full dispatch ↓'}
                  </button>
                </article>`;
              })
              .join('')}
          </div>`
    }
  `;
}

function renderSeasonalBodyHtml(exState) {
  const meta = exState.sectionMeta?.seasonal || createEmptySectionMeta();
  const entries = exState.seasonal || [];
  const day = exState.seasonalDay || 'All';
  const displayed = day === 'All'
    ? entries
    : entries.filter((e) => e.airingDay === day);
  const sLabel = exState.season.charAt(0) + exState.season.slice(1).toLowerCase();
  const isLoadingFirst = (meta.loading || exState.seasonalLoading || exState.loading) && !entries.length;

  return `
    <div class="ex-section-hero" style="padding-bottom:8px;">
      <div>
        <h2 class="serif-heading ex-section-title" style="font-size:36px;">Seasonal</h2>
        <p class="ex-section-sub">${esc(sLabel)} ${esc(exState.seasonYear)} simulcast lineups &amp; episode tracking.</p>
      </div>
    </div>

    <div class="ex-filter-panel">
      <div class="ex-pill-row">
        ${SEASON_YEARS.map((y) => `<button type="button" class="ex-pill ${exState.seasonYear === y ? 'active' : ''}" data-ex-season-year="${y}" style="min-height:34px;padding:0 14px;">${y}</button>`).join('')}
      </div>
      <div class="ex-pill-row">
        ${SEASON_OPTIONS.map((s) => `<button type="button" class="ex-pill ${exState.season === s.id ? 'active' : ''}" data-ex-season="${s.id}" style="min-height:34px;padding:0 14px;">${s.label}</button>`).join('')}
      </div>
      <div class="ex-pill-row ex-filter-divider">
        ${SEASON_DAYS.map((d) => `<button type="button" class="ex-pill ${day === d ? 'active' : ''}" data-ex-season-day="${d}" style="min-height:30px;padding:0 12px;font-size:11px;">${d}</button>`).join('')}
      </div>
    </div>

    ${
      meta.error && !entries.length
        ? `<div class="ex-filter-panel" style="padding:28px 16px;text-align:center;color:var(--text-secondary);">
            <div style="margin-bottom:10px;">${esc(meta.error)}</div>
            <button type="button" class="ex-load-more-btn" id="btn-explore-retry-section" data-ex-retry-section="seasonal">Retry</button>
          </div>`
        : isLoadingFirst
        ? `<div style="padding:42px 16px;text-align:center;color:var(--text-secondary);">Loading live ${esc(sLabel)} ${esc(exState.seasonYear)} lineup from AniList...</div>`
        : !displayed.length
        ? `<div class="ex-filter-panel" style="padding:24px 16px;text-align:center;font-size:13px;color:var(--text-secondary);">
            No titles found for <span style="color:var(--accent-primary);">${esc(sLabel)} ${esc(exState.seasonYear)}</span> (${esc(day)}).
          </div>`
        : `<div class="ex-grid" style="padding-bottom:8px;">${displayed.map((item) => renderCleanAnimeCardHtml(item, exState, 'seasonal')).join('')}</div>`
    }

    ${renderPagerFooterHtml('seasonal', meta, displayed.length)}
  `;
}

function renderUpcomingBodyHtml(exState) {
  const meta = exState.sectionMeta?.upcoming || createEmptySectionMeta();
  const entries = exState.upcoming || [];
  const isLoadingFirst = (meta.loading || exState.loading) && !entries.length;

  return `
    <div class="ex-section-hero" style="padding-bottom:8px;">
      <div>
        <h2 class="serif-heading ex-section-title" style="font-size:36px;">Upcoming</h2>
        <p class="ex-section-sub">Anticipated premieres with trailer previews &amp; reminders.</p>
      </div>
    </div>

    ${
      meta.error && !entries.length
        ? `<div class="ex-filter-panel" style="padding:28px 16px;text-align:center;color:var(--text-secondary);">
            <div style="margin-bottom:10px;">${esc(meta.error)}</div>
            <button type="button" class="ex-load-more-btn" id="btn-explore-retry-section" data-ex-retry-section="upcoming">Retry</button>
          </div>`
        : isLoadingFirst
        ? `<div style="padding:42px 16px;text-align:center;color:var(--text-secondary);">Loading upcoming premieres from AniList...</div>`
        : !entries.length
        ? `<div class="ex-filter-panel" style="padding:24px 16px;text-align:center;font-size:13px;color:var(--text-secondary);">No upcoming releases listed right now.</div>`
        : `<div class="ex-grid" style="padding-bottom:8px;">${entries.map((item) => renderCleanAnimeCardHtml(item, exState, 'upcoming')).join('')}</div>`
    }

    ${renderPagerFooterHtml('upcoming', meta, entries.length)}
  `;
}

function renderMoviesBodyHtml(exState) {
  const meta = exState.sectionMeta?.movies || createEmptySectionMeta();
  const entries = exState.movies || [];
  const isLoadingFirst = (meta.loading || exState.loading) && !entries.length;

  return `
    <div class="ex-section-hero" style="padding-bottom:8px;">
      <div>
        <h2 class="serif-heading ex-section-title" style="font-size:36px;">Movies</h2>
        <p class="ex-section-sub">Theatrical anime features — filter by release window or year.</p>
      </div>
    </div>

    <div class="ex-pill-row" style="padding-bottom:6px;">
      ${MOVIE_FILTER_OPTIONS.map((f) => `<button type="button" class="ex-pill ${exState.movieFilter === f.id ? 'active' : ''}" data-ex-movie-filter="${f.id}" style="min-height:34px;padding:0 14px;">${esc(f.label)}</button>`).join('')}
    </div>

    <div style="font-size:11.5px;color:var(--text-muted);padding:0 2px 6px;font-variant-numeric:tabular-nums;">
      Showing ${entries.length}${meta.totalCount > entries.length ? ` of ${meta.totalCount}` : ''} ${entries.length === 1 ? 'movie' : 'movies'}
    </div>

    ${
      meta.error && !entries.length
        ? `<div class="ex-filter-panel" style="padding:28px 16px;text-align:center;color:var(--text-secondary);">
            <div style="margin-bottom:10px;">${esc(meta.error)}</div>
            <button type="button" class="ex-load-more-btn" id="btn-explore-retry-section" data-ex-retry-section="movies">Retry</button>
          </div>`
        : isLoadingFirst
        ? `<div style="padding:42px 16px;text-align:center;color:var(--text-secondary);">Loading theatrical features from AniList...</div>`
        : !entries.length
        ? `<div class="ex-filter-panel" style="padding:24px 16px;text-align:center;font-size:13px;color:var(--text-secondary);">No movies found for <span style="color:var(--accent-primary);">${esc(exState.movieFilter)}</span>.</div>`
        : `<div class="ex-grid" style="padding-bottom:8px;">${entries.map((item) => renderCleanAnimeCardHtml(item, exState, 'movies')).join('')}</div>`
    }

    ${renderPagerFooterHtml('movies', meta, entries.length)}
  `;
}

function renderListSectionBodyHtml(exState, sectionId) {
  if (sectionId === 'seasonal') return renderSeasonalBodyHtml(exState);
  if (sectionId === 'upcoming') return renderUpcomingBodyHtml(exState);
  if (sectionId === 'movies') return renderMoviesBodyHtml(exState);
  return '';
}

function renderDubExplorerBodyHtml(exState) {
  const { verified, rumoured } = filterDubEntries(exState.dubs, {
    lang: exState.dubLang,
    status: exState.dubStatus,
    year: exState.dubYear,
    query: exState.dubSearch,
    otherLang: exState.dubLang === 'other' ? exState.dubOtherLang : ''
  });

  const renderCard = (d) => {
    const safeUrl = isSafeExternalUrl(d.sourceUrl) ? d.sourceUrl : '';
    return `<article class="ex-card ${d.isRumoured ? 'rumour' : ''}" style="flex-direction:row;gap:12px;" ${d.animeId ? `data-ex-open-detail="${d.animeId}"` : ''}>
      ${d.coverImage ? `<div class="ex-poster-wrap"><img class="ex-poster" src="${esc(d.coverImage)}" alt="${esc(d.title)}" loading="lazy" /></div>` : ''}
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px;">
        <div class="serif-heading" style="font-size:19px;font-weight:600;color:var(--text-primary);line-height:1.2;">${esc(d.title)}</div>
        <div style="font-size:11.5px;color:var(--text-secondary);">${esc([String(d.format || 'TV').replace(/_/g, ' '), ...(d.genres || []).slice(0, 2)].join(' • '))}</div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;">
          ${renderStatusPill(`${d.languageLabel} Dub/Audio`, 'gold')}
          ${renderStatusPill(d.releaseStatus.replace('_', ' '), statusToneForDub(d.releaseStatus))}
        </div>
        <div style="font-size:11.5px;color:var(--text-secondary);">Release: ${esc(d.releaseDateLabel)}${d.streamingPlatform ? ` • ${esc(d.streamingPlatform)}` : ''}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:auto;">
          <span style="font-size:10px;color:var(--text-muted);">${esc(d.sourceName)} • Updated ${esc(d.lastUpdatedLabel)}</span>
          ${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:11px;color:var(--accent-primary);text-decoration:none;font-weight:600;" onclick="event.stopPropagation();">Source ↗</a>` : ''}
        </div>
      </div>
    </article>`;
  };

  return `
    <div class="ex-section-hero">
      <div>
        <h2 class="serif-heading ex-section-title">Dub Explorer</h2>
        <p class="ex-section-sub">Verified audio tracks &amp; dub announcements across Hindi, English &amp; regional languages.</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="ex-badge">${verified.length + rumoured.length}</span>
        ${renderSectionRefreshButtonHtml(exState)}
      </div>
    </div>
    <div class="app-search-bar" style="margin-bottom:8px;">
      <input id="inp-explore-dub-search" placeholder="Filter dub database by title or language..." value="${esc(exState.dubSearch)}" />
    </div>
    <div class="ex-filter-panel">
      <div class="micro-label" style="color:var(--text-muted);">DUB LANGUAGE</div>
      <div class="ex-pill-row">
        ${DUB_LANGUAGES.map((l) => `<button type="button" class="ex-pill ${exState.dubLang === l.id ? 'active' : ''}" data-ex-dub-lang="${l.id}">${esc(l.label)}</button>`).join('')}
      </div>
      ${
        exState.dubLang === 'other'
          ? `<div class="micro-label ex-filter-divider" style="color:var(--text-muted);">OTHER MYDUBLIST LANGUAGE</div>
             <div class="ex-pill-row">
               ${MYDUBLIST_OTHER_LANGS.map((l) => `<button type="button" class="ex-pill ${exState.dubOtherLang === l.id ? 'active' : ''}" data-ex-dub-other="${l.id}">${esc(l.label)}</button>`).join('')}
             </div>`
          : ''
      }
      <div class="micro-label ex-filter-divider" style="color:var(--text-muted);">RELEASE STATUS</div>
      <div class="ex-pill-row">
        ${DUB_STATUSES.map((s) => `<button type="button" class="ex-pill ${s.id === 'rumoured' ? 'rumour' : ''} ${exState.dubStatus === s.id ? 'active' : ''}" data-ex-dub-status="${s.id}">${esc(s.label)}</button>`).join('')}
      </div>
      <div class="micro-label ex-filter-divider" style="color:var(--text-muted);">YEAR</div>
      <div class="ex-pill-row">
        ${DUB_YEARS.map((y) => `<button type="button" class="ex-pill ${exState.dubYear === y.id ? 'active' : ''}" data-ex-dub-year="${y.id}">${esc(y.label)}</button>`).join('')}
      </div>
    </div>
    <div style="margin:6px 0 4px;padding:8px 11px;border-radius:14px;font-size:11px;color:var(--text-secondary);background:var(--surface-subtle);border:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <span>Dub data © <a href="${MYDUBLIST_HOME}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);text-decoration:none;font-weight:600;">MyDubList</a> (CC BY 4.0)${exState.dubLang === 'hindi' && exState.myDubListCounts.hindi ? ` • ${exState.myDubListCounts.hindi} total Hindi entries` : exState.dubLang === 'english' && exState.myDubListCounts.english ? ` • ${exState.myDubListCounts.english} total English entries` : ''}</span>
      <a href="${MYDUBLIST_ISSUES}" target="_blank" rel="noopener noreferrer" style="color:var(--text-muted);text-decoration:underline;">Report inaccurate dub</a>
    </div>
    ${exState.dubsLoadingMore ? `<div style="padding:18px;text-align:center;color:var(--accent-primary);font-size:12.5px;">Loading verified MyDubList entries...</div>` : ''}
    ${
      exState.loading && !exState.dubs.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">Loading verified audio &amp; dub database...</div>`
        : !verified.length && !rumoured.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">No verified dub entries match these filters yet. We never invent dub announcements.<br/><button type="button" class="ex-pill active" id="btn-explore-dub-reset" style="margin-top:12px;">Reset Filters</button></div>`
        : `
          ${verified.length ? `<div class="section-header-row" style="margin-top:10px;"><h2 class="serif-heading" style="font-size:22px;">Verified Releases</h2><span class="micro-label" style="color:var(--accent-primary);">${verified.length} LISTED</span></div><div class="ex-grid" style="padding-bottom:24px;">${verified.map(renderCard).join('')}</div>` : ''}
          ${rumoured.length ? `<div class="section-header-row" style="margin-top:10px;"><h2 class="serif-heading" style="font-size:22px;color:#F5BA3B;">⚠ Rumoured Reports (Unconfirmed)</h2><span class="micro-label" style="color:#F5BA3B;">${rumoured.length}</span></div><div class="ex-grid" style="padding-bottom:96px;">${rumoured.map(renderCard).join('')}</div>` : `<div style="height:72px;"></div>`}
        `
    }
  `;
}

function renderExploreTrailerSectionHtml(exState, e) {
  const trailer = normalizeExploreTrailer(e.trailer);
  if (!trailer) {
    return `
      <div class="ex-info-card">
        <div class="micro-label" style="color:var(--accent-primary);letter-spacing:0.12em;">WATCH TRAILER</div>
        <div class="ex-trailer-unavail" role="status">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="var(--text-muted)" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 9.5h18M9.5 14l5-2.5-5-2.5v5z"/></svg>
          <div style="font-size:13px;font-weight:600;color:var(--text-primary);">No official trailer available</div>
          <div style="font-size:12px;color:var(--text-muted);max-width:300px;">AniList has not published a verified YouTube trailer for this title yet.</div>
        </div>
      </div>
    `;
  }

  const tState = exState.detailTrailerState || {};
  const isPlaying = tState.id === trailer.id && tState.playing && !exploreTrailerErrorIds.has(trailer.id);
  const isUnavailable = (tState.id === trailer.id && tState.unavailable) || exploreTrailerErrorIds.has(trailer.id);
  const watchUrl = `https://www.youtube.com/watch?v=${trailer.id}`;
  const originParam = typeof window !== 'undefined' && /^https?:/.test(window.location?.origin || '')
    ? `&origin=${encodeURIComponent(window.location.origin)}`
    : '';
  const embedUrl = `https://www.youtube-nocookie.com/embed/${trailer.id}?autoplay=1&playsinline=1&rel=0&modestbranding=1&fs=1&enablejsapi=1${originParam}`;

  return `
    <div class="ex-info-card" data-testid="explore-detail-trailer-section">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <span class="micro-label" style="color:var(--accent-primary);letter-spacing:0.12em;">WATCH OFFICIAL TRAILER</span>
        <a href="${esc(watchUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px;color:var(--text-secondary);text-decoration:none;font-weight:600;">YouTube ↗</a>
      </div>
      ${
        isUnavailable
          ? `<div class="ex-trailer-unavail" role="status">
              <div style="font-size:13px;font-weight:600;color:var(--text-primary);">This trailer is unavailable or embedding is disabled.</div>
              <a href="${esc(watchUrl)}" target="_blank" rel="noopener noreferrer" class="ex-pill active" style="text-decoration:none;">Watch Official Trailer on YouTube ↗</a>
            </div>`
          : isPlaying
          ? `<div class="detail-trailer-player-wrap">
              <iframe
                id="ex-detail-trailer-iframe"
                class="detail-trailer-iframe"
                data-trailer-id="${esc(trailer.id)}"
                src="${esc(embedUrl)}"
                title="${esc(e.title)} Official Trailer"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                referrerpolicy="strict-origin-when-cross-origin"
                allowfullscreen
              ></iframe>
            </div>`
          : `<button type="button" class="detail-trailer-poster-btn" id="btn-ex-play-trailer" data-ex-play-trailer="${esc(trailer.id)}" aria-label="Play ${esc(e.title)} Official Trailer">
              <img class="detail-trailer-thumb" id="img-ex-trailer-thumb" src="${esc(trailer.thumbnail)}" data-fallback="${esc(trailer.fallbackThumbnail)}" alt="${esc(e.title)} Official Trailer thumbnail" loading="lazy" />
              <span class="detail-trailer-overlay">
                <span class="detail-trailer-play-btn" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
                </span>
              </span>
            </button>`
      }
    </div>
  `;
}

function renderDetailModalHtml(exState, getCommunityRatingSummary) {
  const e = exState.selectedEntry;
  if (!e) return '';
  const isBm = exState.bookmarkAnimeIds.has(e.id);
  const isFl = exState.followAlertIds.has(e.id);
  const safeSource = isSafeExternalUrl(e.officialSourceUrl) ? e.officialSourceUrl : '';
  const heroBg = isSafeExternalUrl(e.bannerImage) ? e.bannerImage : e.coverImage;
  const usingPosterFallback = !isSafeExternalUrl(e.bannerImage);

  const subTitleParts = [
    e.titleNative && e.titleNative !== e.title ? e.titleNative : null,
    e.titleRomaji && e.titleRomaji !== e.title && e.titleRomaji !== e.titleNative ? e.titleRomaji : null
  ].filter(Boolean);

  const metaLine = [
    String(e.format || 'TV').replace(/_/g, ' '),
    e.season ? `${e.season.charAt(0) + e.season.slice(1).toLowerCase()} ${e.seasonYear || ''}`.trim() : e.seasonYear ? `${e.seasonYear}` : null,
    e.episodes ? `${e.episodes} Episodes` : null,
    e.duration ? `${e.duration}m` : null
  ].filter(Boolean).join(' • ');

  const aniListScoreText = e.averageScore ? `${(e.averageScore / 10).toFixed(1)} / 10 (${e.averageScore}%)` : 'Unrated';
  const communitySummary = typeof getCommunityRatingSummary === 'function' ? getCommunityRatingSummary(e.id) : null;
  const commText = communitySummary && communitySummary.count > 0 && communitySummary.avg10
    ? `★ ${(communitySummary.avg10 / 2).toFixed(1)} / 5 (${communitySummary.count})`
    : 'No community ratings yet';

  const synopsisText = String(e.synopsis || '').trim();
  const isLongSynopsis = synopsisText.length > 260;
  const shownSynopsis = isLongSynopsis && !exState.detailSynopsisExpanded
    ? `${synopsisText.slice(0, 255).trim()}…`
    : synopsisText;

  const studiosList = e.studios?.length ? e.studios : e.studio ? [e.studio] : [];
  const producersList = e.producers?.length ? e.producers : [];

  return `
    <div class="ex-modal-backdrop" id="ex-detail-backdrop">
      <div class="ex-modal" role="dialog" aria-modal="true" aria-label="${esc(e.title)}">
        <div class="ex-hero">
          ${heroBg ? `<img class="ex-hero-bg ${usingPosterFallback ? 'is-poster-fallback' : ''}" src="${esc(heroBg)}" alt="" />` : ''}
          <div class="ex-hero-scrim"></div>
          <button type="button" class="ex-modal-close" id="btn-ex-detail-close" aria-label="Close anime details">✕</button>
          <div class="ex-hero-content">
            ${e.coverImage ? `<img class="ex-hero-poster" src="${esc(e.coverImage)}" alt="${esc(e.title)}" />` : ''}
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;">
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${renderStatusPill(formatStatusLabel(e.status), statusToneForAnime(e.status))}
                ${renderStatusPill(e.releaseDateLabel || 'Date TBA', e.releaseDateLabel === 'Date TBA' ? 'muted' : 'gold')}
                ${e.isConfirmedSequel ? renderStatusPill('Sequel', 'green') : ''}
              </div>
              <h2 class="serif-heading" style="margin:0;font-size:26px;line-height:1.12;color:#FFFFFF;text-shadow:0 2px 12px rgba(0,0,0,0.65);">${esc(e.title)}</h2>
              ${subTitleParts.length ? `<div style="font-size:12px;color:rgba(255,255,255,0.78);line-height:1.3;">${esc(subTitleParts.join(' • '))}</div>` : ''}
              ${metaLine ? `<div style="font-size:12px;color:rgba(255,255,255,0.82);font-weight:500;">${esc(metaLine)}</div>` : ''}
            </div>
          </div>
        </div>

        <div class="ex-modal-body">
          <div class="ex-ratings-grid">
            <div class="ex-rating-box">
              <span class="micro-label" style="color:var(--text-muted);">ANILIST SCORE</span>
              <span style="font-size:14.5px;font-weight:700;color:var(--accent-primary);font-variant-numeric:tabular-nums;">${esc(aniListScoreText)}</span>
            </div>
            <div class="ex-rating-box">
              <span class="micro-label" style="color:var(--text-muted);">COMMUNITY RATING</span>
              <span style="font-size:14.5px;font-weight:700;color:var(--text-primary);font-variant-numeric:tabular-nums;">${esc(commText)}</span>
            </div>
          </div>

          ${renderExploreTrailerSectionHtml(exState, e)}

          ${
            synopsisText
              ? `<div class="ex-info-card">
                  <div class="micro-label" style="color:var(--text-muted);">SYNOPSIS</div>
                  <p style="margin:0;font-size:13.5px;color:var(--text-secondary);line-height:1.6;">${esc(shownSynopsis)}</p>
                  ${
                    isLongSynopsis
                      ? `<button type="button" id="btn-ex-toggle-synopsis" style="align-self:flex-start;background:none;border:none;padding:4px 0;color:var(--accent-primary);font-size:12px;font-weight:700;cursor:pointer;">${exState.detailSynopsisExpanded ? 'Show Less ▲' : 'Read More ▼'}</button>`
                      : ''
                  }
                </div>`
              : ''
          }

          ${
            (e.genres?.length || e.tags?.length)
              ? `<div class="ex-info-card">
                  <div class="micro-label" style="color:var(--text-muted);">GENRES &amp; THEMES</div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;">
                    ${(e.genres || []).map((g) => renderStatusPill(g, 'gold')).join('')}
                    ${(e.tags || []).map((t) => renderStatusPill(t, 'muted')).join('')}
                  </div>
                </div>`
              : ''
          }

          <div class="ex-info-card">
            <div class="micro-label" style="color:var(--text-muted);">STUDIO &amp; PRODUCTION</div>
            <div style="font-size:13px;color:var(--text-primary);line-height:1.45;">
              ${studiosList.length ? `<strong>Animation Studio:</strong> ${esc(studiosList.join(', '))}` : 'Studio not yet announced'}
              ${producersList.length ? `<br/><span style="color:var(--text-secondary);"><strong>Producers:</strong> ${esc(producersList.join(', '))}</span>` : ''}
              ${e.countryOfOrigin ? `<br/><span style="color:var(--text-muted);font-size:12px;">Origin: ${esc(e.countryOfOrigin)}</span>` : ''}
            </div>
          </div>

          <div class="ex-info-card">
            <div class="micro-label" style="color:var(--text-muted);">CONFIRMED AUDIO LANGUAGES</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${
                e.confirmedAudioLanguages?.length
                  ? e.confirmedAudioLanguages.map((lang) => renderStatusPill(lang, 'green')).join('')
                  : `<span style="font-size:12.5px;color:var(--text-muted);">Audio languages not yet confirmed</span>`
              }
            </div>
          </div>

          <div class="ex-info-card">
            <div class="micro-label" style="color:var(--text-muted);">STREAMING PLATFORMS &amp; SUBTITLES</div>
            ${
              e.streamingLinks?.length
                ? `<div style="display:flex;flex-wrap:wrap;gap:7px;">
                    ${e.streamingLinks
                      .map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" class="ex-pill active" style="min-height:38px;text-decoration:none;">${esc(s.site)}${s.language ? ` (${esc(s.language)})` : ''} ↗</a>`)
                      .join('')}
                  </div>`
                : `<span style="font-size:12.5px;color:var(--text-muted);">No confirmed streaming platform listed yet</span>`
            }
            ${
              e.confirmedSubtitleLanguages?.length
                ? `<div style="font-size:11.5px;color:var(--text-secondary);">Verified stream regions/languages: ${esc(e.confirmedSubtitleLanguages.join(', '))}</div>`
                : ''
            }
          </div>

          ${
            e.relatedMedia?.length
              ? `<div class="ex-info-card">
                  <div class="micro-label" style="color:var(--text-muted);">RELATED SEASONS, PREQUELS &amp; SEQUELS</div>
                  <div style="display:flex;flex-wrap:wrap;gap:8px;">
                    ${e.relatedMedia
                      .map((r) => `<button type="button" class="ex-rel-chip" data-ex-open-related="${r.id}">
                        <span style="font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--accent-primary);">${esc(r.relationType.replace(/_/g, ' '))}${r.year ? ` • ${r.year}` : ''}</span>
                        <span style="font-size:12.5px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:195px;">${esc(r.title)}</span>
                      </button>`)
                      .join('')}
                  </div>
                </div>`
              : ''
          }

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="ex-pill ${isBm ? 'active' : ''}" data-ex-bm-anime="${e.id}" style="flex:1;min-height:48px;">${isBm ? '★ Bookmarked' : '☆ Bookmark'}</button>
            <button type="button" class="ex-pill ${isFl ? 'active' : ''}" data-ex-fl-anime="${e.id}" style="flex:1;min-height:48px;">${isFl ? '🔔 Alerts On' : '🔕 Follow Alerts'}</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="ex-pill active" id="btn-ex-open-full" data-ex-open-anime="${e.id}" style="flex:1;min-height:48px;font-weight:700;">Open Full Anime Profile</button>
            ${safeSource ? `<a href="${esc(safeSource)}" target="_blank" rel="noopener noreferrer" class="ex-pill" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:48px;">Official Source ↗</a>` : ''}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderExploreSectionBodyHtml(exState, { getCommunityRatingSummary } = {}) {
  const modal = renderDetailModalHtml(exState, getCommunityRatingSummary);
  if (exState.activeSection === 'news') return renderNewsBodyHtml(exState) + modal;
  if (['seasonal', 'upcoming', 'movies'].includes(exState.activeSection)) {
    return renderListSectionBodyHtml(exState, exState.activeSection) + modal;
  }
  return '';
}

let activeInfiniteObserver = null;
let exploreSearchTimer = null;
const exploreTrailerErrorIds = new Set();
let activeExploreGlobalHandlers = null;

export function bindExploreSectionEvents(
  exState,
  { onRender, onLoadData, onLoadSeasonal, onLoadSectionPage, onOpenAnimeDetail, includeAdult = false }
) {
  if (activeInfiniteObserver) {
    activeInfiniteObserver.disconnect();
    activeInfiniteObserver = null;
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (activeExploreGlobalHandlers) {
      document.removeEventListener('click', activeExploreGlobalHandlers.onDocClick);
      document.removeEventListener('keydown', activeExploreGlobalHandlers.onKeyDown);
      window.removeEventListener('message', activeExploreGlobalHandlers.onMessage);
    }
    const onDocClick = (ev) => {
      if (!exState.menuOpen) return;
      const wrap = document.getElementById('ex-dropdown-wrap');
      if (wrap && !wrap.contains(ev.target)) {
        exState.menuOpen = false;
        onRender();
      }
    };
    const onKeyDown = (ev) => {
      if (ev.key !== 'Escape') return;
      if (exState.selectedEntry) {
        exState.selectedEntry = null;
        exState.detailTrailerState = { id: null, playing: false, unavailable: false };
        onRender();
      } else if (exState.menuOpen) {
        exState.menuOpen = false;
        onRender();
      }
    };
    const onMessage = (ev) => {
      const origin = String(ev?.origin || '').toLowerCase();
      if (!origin.includes('youtube.com') && !origin.includes('youtube-nocookie.com')) return;
      let payload = ev.data;
      if (typeof payload === 'string') {
        if (!payload.startsWith('{')) return;
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }
      if (!payload || typeof payload !== 'object') return;
      const isErrorEvent =
        payload.event === 'onError' ||
        (payload.event === 'infoDelivery' && payload.info?.videoData?.errorCode);
      if (!isErrorEvent) return;
      const code = Number(payload.info?.videoData?.errorCode ?? payload.info ?? 0);
      if (![2, 5, 100, 101, 150, 152, 153].includes(code)) return;
      const iframe = document.getElementById('ex-detail-trailer-iframe');
      const vid = iframe?.getAttribute('data-trailer-id') || exState.detailTrailerState?.id || '';
      if (vid) exploreTrailerErrorIds.add(vid);
      if (exState.selectedEntry && exState.detailTrailerState?.playing) {
        exState.detailTrailerState = { id: vid, playing: false, unavailable: true };
        onRender();
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('message', onMessage);
    activeExploreGlobalHandlers = { onDocClick, onKeyDown, onMessage };
  }

  const triggerReloadCurrentSection = () => {
    if (['seasonal', 'upcoming', 'sequels', 'movies'].includes(exState.activeSection) && typeof onLoadSectionPage === 'function') {
      onLoadSectionPage(exState.activeSection, { page: 1, append: false, force: false });
    } else if (exState.activeSection === 'seasonal' && typeof onLoadSeasonal === 'function') {
      onLoadSeasonal(false);
    } else {
      onLoadData(false);
    }
  };

  const toggleBtn = document.getElementById('btn-explore-menu-toggle');
  if (toggleBtn) {
    toggleBtn.onclick = (ev) => {
      ev.stopPropagation();
      exState.menuOpen = !exState.menuOpen;
      onRender();
    };
  }

  const refreshBtn = document.getElementById('btn-explore-refresh');
  if (refreshBtn) {
    refreshBtn.onclick = () => {
      if (['seasonal', 'upcoming', 'sequels', 'movies'].includes(exState.activeSection) && typeof onLoadSectionPage === 'function') {
        onLoadSectionPage(exState.activeSection, { page: 1, append: false, force: true });
      } else {
        onLoadData(true);
      }
    };
  }

  document.querySelectorAll('[data-ex-section]').forEach((btn) => {
    btn.onclick = () => {
      const next = btn.getAttribute('data-ex-section') || 'catalog';
      exState.activeSection = next;
      exState.menuOpen = false;
      exState.selectedEntry = null;
      onRender();
      if (next !== 'catalog') {
        const isStale = !exState.lastUpdatedMs || Date.now() - exState.lastUpdatedMs >= SNAPSHOT_TTL_MS;
        if (['seasonal', 'upcoming', 'sequels', 'movies'].includes(next) && !exState[next]?.length && typeof onLoadSectionPage === 'function') {
          onLoadSectionPage(next, { page: 1, append: false, force: false });
        } else if (isStale && !exState.loading) {
          onLoadData(false);
        }
      }
    };
  });

  const inpSearch = document.getElementById('inp-explore-search');
  if (inpSearch) {
    inpSearch.oninput = (ev) => {
      exState.searchQuery = ev.target.value;
      if (exState.activeSection === 'news') {
        onRender();
        const el = document.getElementById('inp-explore-search');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
        return;
      }
      if (exploreSearchTimer) clearTimeout(exploreSearchTimer);
      exploreSearchTimer = setTimeout(() => {
        triggerReloadCurrentSection();
      }, 360);
    };
  }

  const inpDubSearch = document.getElementById('inp-explore-dub-search');
  if (inpDubSearch) {
    inpDubSearch.oninput = (ev) => {
      exState.dubSearch = ev.target.value;
      onRender();
      const el = document.getElementById('inp-explore-dub-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    };
  }

  document.querySelectorAll('[data-ex-toggle-news]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.getAttribute('data-ex-toggle-news');
      if (!id) return;
      if (!exState.expandedNews) exState.expandedNews = new Set();
      if (exState.expandedNews.has(id)) exState.expandedNews.delete(id);
      else exState.expandedNews.add(id);
      onRender();
    };
  });

  document.querySelectorAll('[data-ex-season]').forEach((btn) => {
    btn.onclick = () => {
      exState.season = btn.getAttribute('data-ex-season') || 'WINTER';
      triggerReloadCurrentSection();
    };
  });

  document.querySelectorAll('[data-ex-season-year]').forEach((btn) => {
    btn.onclick = () => {
      exState.seasonYear = Number(btn.getAttribute('data-ex-season-year')) || 2026;
      triggerReloadCurrentSection();
    };
  });

  document.querySelectorAll('[data-ex-season-day]').forEach((btn) => {
    btn.onclick = () => {
      exState.seasonalDay = btn.getAttribute('data-ex-season-day') || 'All';
      onRender();
    };
  });

  document.querySelectorAll('[data-ex-movie-filter]').forEach((btn) => {
    btn.onclick = () => {
      exState.movieFilter = btn.getAttribute('data-ex-movie-filter') || 'all';
      triggerReloadCurrentSection();
    };
  });

  document.querySelectorAll('[data-ex-format-filter]').forEach((btn) => {
    btn.onclick = () => {
      exState.formatFilter = btn.getAttribute('data-ex-format-filter') || 'all';
      triggerReloadCurrentSection();
    };
  });

  document.querySelectorAll('[data-ex-sort]').forEach((btn) => {
    btn.onclick = () => {
      exState.sortMode = btn.getAttribute('data-ex-sort') || 'popularity';
      triggerReloadCurrentSection();
    };
  });

  const btnLoadMore = document.getElementById('btn-explore-load-more');
  if (btnLoadMore) {
    btnLoadMore.onclick = () => {
      const sec = btnLoadMore.getAttribute('data-ex-load-more');
      if (sec && typeof onLoadSectionPage === 'function') {
        onLoadSectionPage(sec, { append: true, force: false });
      }
    };
  }

  const btnRetrySec = document.getElementById('btn-explore-retry-section');
  if (btnRetrySec) {
    btnRetrySec.onclick = () => {
      const sec = btnRetrySec.getAttribute('data-ex-retry-section');
      if (sec && typeof onLoadSectionPage === 'function') {
        onLoadSectionPage(sec, { page: 1, append: false, force: true });
      }
    };
  }

  const sentinel = document.getElementById('ex-load-more-sentinel');
  if (sentinel && typeof IntersectionObserver !== 'undefined') {
    const sec = sentinel.getAttribute('data-ex-section-sentinel');
    const secMeta = exState.sectionMeta?.[sec];
    if (sec && secMeta?.hasNextPage && !secMeta.loadingMore && typeof onLoadSectionPage === 'function') {
      activeInfiniteObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((ent) => ent.isIntersecting)) {
            activeInfiniteObserver?.disconnect();
            onLoadSectionPage(sec, { append: true, force: false });
          }
        },
        { rootMargin: '320px 0px' }
      );
      activeInfiniteObserver.observe(sentinel);
    }
  }

  document.querySelectorAll('[data-ex-dub-lang]').forEach((btn) => {
    btn.onclick = async () => {
      const nextLang = btn.getAttribute('data-ex-dub-lang') || 'all';
      exState.dubLang = nextLang;
      onRender();
      if (nextLang === 'hindi' && !exState.myDubListLoadedLangs.hindi) {
        exState.dubsLoadingMore = true;
        onRender();
        await loadMyDubListForLanguage(exState, 'hindi', { includeAdult, maxTitles: 100 });
        exState.dubsLoadingMore = false;
        onRender();
      } else if (nextLang === 'english' && !exState.myDubListLoadedLangs.english) {
        exState.dubsLoadingMore = true;
        onRender();
        await loadMyDubListForLanguage(exState, 'english', { includeAdult, maxTitles: 50 });
        exState.dubsLoadingMore = false;
        onRender();
      } else if (nextLang === 'other' && !exState.myDubListLoadedLangs[exState.dubOtherLang]) {
        exState.dubsLoadingMore = true;
        onRender();
        await loadMyDubListForLanguage(exState, exState.dubOtherLang, { includeAdult, maxTitles: 50 });
        exState.dubsLoadingMore = false;
        onRender();
      }
    };
  });

  document.querySelectorAll('[data-ex-dub-other]').forEach((btn) => {
    btn.onclick = async () => {
      const otherKey = btn.getAttribute('data-ex-dub-other') || 'spanish';
      exState.dubOtherLang = otherKey;
      exState.dubSearch = '';
      onRender();
      if (!exState.myDubListLoadedLangs[otherKey]) {
        exState.dubsLoadingMore = true;
        onRender();
        await loadMyDubListForLanguage(exState, otherKey, { includeAdult, maxTitles: 50 });
        exState.dubsLoadingMore = false;
        onRender();
      }
    };
  });

  document.querySelectorAll('[data-ex-dub-status]').forEach((btn) => {
    btn.onclick = () => {
      exState.dubStatus = btn.getAttribute('data-ex-dub-status') || 'all';
      onRender();
    };
  });

  document.querySelectorAll('[data-ex-dub-year]').forEach((btn) => {
    btn.onclick = () => {
      exState.dubYear = btn.getAttribute('data-ex-dub-year') || 'all';
      onRender();
    };
  });

  const dubReset = document.getElementById('btn-explore-dub-reset');
  if (dubReset) {
    dubReset.onclick = () => {
      exState.dubLang = 'all';
      exState.dubStatus = 'all';
      exState.dubYear = 'all';
      exState.dubSearch = '';
      onRender();
    };
  }

  document.querySelectorAll('[data-ex-bm-anime]').forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      toggleExploreBookmarkAnime(exState, btn.getAttribute('data-ex-bm-anime'));
      onRender();
    };
  });

  document.querySelectorAll('[data-ex-fl-anime]').forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      toggleExploreFollowAlert(exState, btn.getAttribute('data-ex-fl-anime'));
      onRender();
    };
  });

  document.querySelectorAll('[data-ex-bm-news]').forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      toggleExploreBookmarkNews(exState, btn.getAttribute('data-ex-bm-news'));
      onRender();
    };
  });

  const openDetailEntry = async (id, { autoPlayTrailer = false } = {}) => {
    const pool = [...exState.seasonal, ...exState.upcoming, ...exState.sequels, ...exState.movies];
    const localHit = pool.find((item) => item.id === id) || entryDetailCache.get(id) || null;
    exState.detailSynopsisExpanded = false;
    const localVid = localHit?.trailer?.id || null;
    exState.detailTrailerState = {
      id: localVid,
      playing: Boolean(autoPlayTrailer && localVid && !exploreTrailerErrorIds.has(localVid)),
      unavailable: Boolean(localVid && exploreTrailerErrorIds.has(localVid))
    };
    if (localHit) {
      exState.selectedEntry = localHit;
      onRender();
      return;
    }
    const fetched = await fetchExploreEntryById(id);
    if (fetched) {
      const fetchedVid = fetched.trailer?.id || null;
      exState.detailTrailerState = {
        id: fetchedVid,
        playing: Boolean(autoPlayTrailer && fetchedVid && !exploreTrailerErrorIds.has(fetchedVid)),
        unavailable: Boolean(fetchedVid && exploreTrailerErrorIds.has(fetchedVid))
      };
      exState.selectedEntry = fetched;
      onRender();
    } else if (typeof onOpenAnimeDetail === 'function') {
      onOpenAnimeDetail(id);
    }
  };

  document.querySelectorAll('[data-ex-play-card-trailer]').forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      const id = Number(btn.getAttribute('data-ex-play-card-trailer'));
      if (id) openDetailEntry(id, { autoPlayTrailer: true });
    };
  });

  document.querySelectorAll('[data-ex-open-detail]').forEach((card) => {
    card.onclick = () => {
      const id = Number(card.getAttribute('data-ex-open-detail'));
      if (id) openDetailEntry(id);
    };
  });

  document.querySelectorAll('[data-ex-open-related]').forEach((chip) => {
    chip.onclick = () => {
      const id = Number(chip.getAttribute('data-ex-open-related'));
      if (id) openDetailEntry(id);
    };
  });

  const btnPlayTrailer = document.getElementById('btn-ex-play-trailer');
  if (btnPlayTrailer) {
    btnPlayTrailer.onclick = () => {
      const vid = btnPlayTrailer.getAttribute('data-ex-play-trailer');
      if (vid) {
        exState.detailTrailerState = {
          id: vid,
          playing: !exploreTrailerErrorIds.has(vid),
          unavailable: exploreTrailerErrorIds.has(vid)
        };
        onRender();
      }
    };
  }

  const exTrailerIframe = document.getElementById('ex-detail-trailer-iframe');
  if (exTrailerIframe) {
    exTrailerIframe.onload = () => {
      try {
        const win = exTrailerIframe.contentWindow;
        if (!win) return;
        win.postMessage(JSON.stringify({ event: 'listening', id: 'ex-detail-trailer-iframe', channel: 'widget' }), '*');
        win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'] }), '*');
      } catch {}
    };
  }

  const imgExThumb = document.getElementById('img-ex-trailer-thumb');
  if (imgExThumb) {
    imgExThumb.onerror = () => {
      const fb = imgExThumb.getAttribute('data-fallback');
      if (fb && imgExThumb.src !== fb) {
        imgExThumb.src = fb;
      }
    };
  }

  const btnToggleSynopsis = document.getElementById('btn-ex-toggle-synopsis');
  if (btnToggleSynopsis) {
    btnToggleSynopsis.onclick = () => {
      exState.detailSynopsisExpanded = !exState.detailSynopsisExpanded;
      onRender();
    };
  }

  document.querySelectorAll('[data-ex-open-anime]').forEach((el) => {
    el.onclick = () => {
      const id = Number(el.getAttribute('data-ex-open-anime'));
      exState.selectedEntry = null;
      if (id && typeof onOpenAnimeDetail === 'function') onOpenAnimeDetail(id);
    };
  });

  const closeDetail = document.getElementById('btn-ex-detail-close');
  if (closeDetail) {
    closeDetail.onclick = () => {
      exState.selectedEntry = null;
      exState.detailTrailerState = { id: null, playing: false, unavailable: false };
      onRender();
    };
  }

  const backdrop = document.getElementById('ex-detail-backdrop');
  if (backdrop) {
    backdrop.onclick = (ev) => {
      if (ev.target === backdrop) {
        exState.selectedEntry = null;
        exState.detailTrailerState = { id: null, playing: false, unavailable: false };
        onRender();
      }
    };
  }
}
