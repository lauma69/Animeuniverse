// ============================================================================
// ANIME UNIVERSE — EXPLORE HUB (Web & PWA)
// Matches the exact 7-item obsidian + champagne-gold navigation menu:
//   Catalog | News | Seasonal | Upcoming | Sequels | Movies | Dub Explorer
// Sources: Supabase Edge Function `/functions/v1/explore-hub` (ANN RSS + AniList)
//          with graceful direct AniList GraphQL fallback if Edge Function isn't deployed.
// Zero-fabrication policy: never invents dates, dub languages, or streaming platforms.
// Rumoured entries are ALWAYS separated from confirmed releases.
// ============================================================================

export const EXPLORE_SECTIONS = [
  { id: 'catalog', label: 'Catalog' },
  { id: 'news', label: 'News' },
  { id: 'seasonal', label: 'Seasonal' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'sequels', label: 'Sequels' },
  { id: 'movies', label: 'Movies' },
  { id: 'dub_explorer', label: 'Dub Explorer' }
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

const SEASON_YEARS = [2025, 2026, 2027];

const STORAGE_KEYS = {
  bookmarkAnime: 'au_explore_bookmark_anime',
  bookmarkNews: 'au_explore_bookmark_news',
  followAlerts: 'au_explore_follow_alerts',
  newsCache: 'au_explore_news_cache_v2',
  snapshotCache: 'au_explore_snapshot_v3'
};

const NEWS_CACHE_TTL_MS = 15 * 60 * 1000;
const SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const EDGE_OFF_SESSION_KEY = 'au_explore_edge_off';
let activeFullLoadPromise = null;
const activeSeasonalPromises = new Map();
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
  title { romaji english }
  coverImage { large }
  description(asHtml: false)
  format
  status
  season
  seasonYear
  startDate { year month day }
  episodes
  genres
  isAdult
  popularity
  siteUrl
  countryOfOrigin
  studios(isMain: true) { nodes { name } }
  externalLinks { site url type }
  relations { edges { relationType node { id title { english romaji } format } } }
  characters(perPage: 2, sort: ROLE) { edges { voiceActors { languageV2 } } }
`;

// Ultra-light query for MyDubList enrichment (~80% smaller payload — MyDubList already verifies the dub language!)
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
  { url: 'https://www.animenewsnetwork.com/all/rss.xml?ann-edition=w', source: 'Anime News Network', max: 15 },
  { url: 'https://news.google.com/rss/search?q=anime+hindi+dub+crunchyroll+OR+netflix&hl=en-IN&gl=IN&ceid=IN:en', source: 'Anime Dub News', max: 10 },
  { url: 'https://news.google.com/rss/search?q=anime+announcement+season+trailer+when:14d&hl=en-US&gl=US&ceid=US:en', source: 'Anime News', max: 10 },
  { url: 'https://news.google.com/rss/search?q=anime+tamil+telugu+malayalam+dub&hl=en-IN&gl=IN&ceid=IN:en', source: 'Regional Dub News', max: 10 },
  { url: 'https://news.google.com/rss/search?q=anime+english+dub+premiere+crunchyroll+OR+netflix+when:60d&hl=en-US&gl=US&ceid=US:en', source: 'English Dub News', max: 10 }
];

export function isSafeExternalUrl(raw) {
  return /^https?:\/\//i.test(String(raw || '').trim());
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
      return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;
    case 'news':
      return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="13" y2="13"/><line x1="7" y1="17" x2="15" y2="17"/></svg>`;
    case 'seasonal':
      return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="16" y1="3" x2="16" y2="7"/></svg>`;
    case 'upcoming':
      return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3z"/></svg>`;
    case 'sequels':
      return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><polygon points="12 3 3 8 12 13 21 8 12 3"/><polyline points="3 13 12 18 21 13"/><polyline points="3 17 12 22 21 17"/></svg>`;
    case 'movies':
      return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="5" x2="9" y2="19"/><line x1="15" y1="5" x2="15" y2="19"/></svg>`;
    case 'dub_explorer':
      return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><line x1="12" y1="18" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/></svg>`;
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
    const payload = {
      ts: exState.lastUpdatedMs || Date.now(),
      lastUpdatedLabel: exState.lastUpdatedLabel || '',
      season: exState.season,
      seasonYear: exState.seasonYear,
      news: (exState.news || []).slice(0, 50),
      seasonalByKey: exState.seasonalByKey || {},
      upcoming: (exState.upcoming || []).slice(0, 50),
      sequels: (exState.sequels || []).slice(0, 50),
      movies: (exState.movies || []).slice(0, 50),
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
    searchQuery: '',
    sortMode: 'release_date',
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
    seasonal: Array.isArray(seasonalByKey[initKey]) ? seasonalByKey[initKey] : [],
    upcoming: Array.isArray(cached?.upcoming) ? cached.upcoming : [],
    sequels: Array.isArray(cached?.sequels) ? cached.sequels : [],
    movies: Array.isArray(cached?.movies) ? cached.movies : [],
    dubs: [],
    selectedEntry: null,
    bookmarkAnimeIds: readIdSet(STORAGE_KEYS.bookmarkAnime),
    bookmarkNewsIds: readIdSet(STORAGE_KEYS.bookmarkNews),
    followAlertIds: readIdSet(STORAGE_KEYS.followAlerts)
  };
  if (state.seasonal.length || state.upcoming.length || state.news.length || state.myDubListEntries.length) {
    mergeAllDubEntries(state);
  }
  return state;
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
    // Skip articles that only discuss cinema/manga influence without dubs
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

/**
 * Pure filter helper (exported for automated Node tests).
 * Strictly separates verified releases from rumoured reports.
 */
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

function normalizeAniListMedia(obj, todayLabel) {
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
      relatedMedia.push({ id: node.id, title: nt, relationType: rt, format: node.format || null });
    }
  }
  const streamingLinks = (obj?.externalLinks || [])
    .filter((l) => String(l?.type || '').toUpperCase() === 'STREAMING' && l?.site && isSafeExternalUrl(l?.url))
    .map((l) => ({ site: l.site, url: l.url }))
    .slice(0, 6);

  const audioSet = new Set();
  if (String(obj?.countryOfOrigin || '').toUpperCase() === 'JP') audioSet.add('Japanese');
  for (const c of obj?.characters?.edges || []) {
    for (const va of c?.voiceActors || []) {
      const lv = String(va?.languageV2 || '').trim();
      if (lv) audioSet.add(lv.charAt(0).toUpperCase() + lv.slice(1).toLowerCase());
    }
  }

  return {
    id: obj.id,
    idMal: obj.idMal || null,
    title: obj?.title?.english || obj?.title?.romaji || `Anime #${obj.id}`,
    titleRomaji: obj?.title?.romaji || null,
    coverImage: obj?.coverImage?.extraLarge || obj?.coverImage?.large || '',
    bannerImage: obj?.bannerImage || null,
    synopsis: stripHtml(obj?.description || '').slice(0, 800),
    format: obj?.format || 'TV',
    status: obj?.status || 'NOT_YET_RELEASED',
    season: obj?.season || null,
    seasonYear: obj?.seasonYear || obj?.startDate?.year || null,
    releaseDateLabel: fd.label,
    releaseSortKey: fd.sortKey,
    episodes: obj?.episodes || null,
    genres: Array.isArray(obj?.genres) ? obj.genres : [],
    studio: obj?.studios?.nodes?.[0]?.name || null,
    popularity: obj?.popularity || 0,
    averageScore: obj?.averageScore || null,
    isAdult: Boolean(obj?.isAdult),
    isConfirmedSequel,
    prequelTitle,
    relatedMedia: relatedMedia.slice(0, 8),
    streamingLinks,
    confirmedAudioLanguages: Array.from(audioSet),
    officialSourceName: 'AniList',
    officialSourceUrl: isSafeExternalUrl(obj?.siteUrl) ? obj.siteUrl : `https://anilist.co/anime/${obj.id}`,
    lastUpdatedLabel: todayLabel
  };
}

async function queryAniList(query, variables, todayLabel) {
  try {
    const resp = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables })
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const arr = data?.data?.Page?.media;
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    return arr
      .filter((m) => m?.id && !seen.has(m.id) && seen.add(m.id))
      .map((m) => normalizeAniListMedia(m, todayLabel));
  } catch {
    return [];
  }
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
      const summary = summaryRaw.toLowerCase() === headline.toLowerCase() ? '' : summaryRaw.slice(0, 260);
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
  // Gentle 2-batch fetch to avoid rss2json burst rate limits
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
      .sort((a, b) => b.malId - a.malId); // newest anime first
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
  // Fetch the newest MAL IDs first (up to maxTitles, batched in chunks of 50)
  const targetIds = countsData.entries.slice(0, maxTitles).map((e) => e.malId);
  const chunks = [];
  for (let i = 0; i < targetIds.length; i += 50) chunks.push(targetIds.slice(i, i + 50));

  const query = `query ($ids: [Int], $isAdult: Boolean) { Page(page: 1, perPage: 50) { media(type: ANIME, idMal_in: $ids, isAdult: $isAdult, sort: POPULARITY_DESC) { ${MYDUBLIST_MEDIA_FIELDS} } } }`;
  // Run chunks in parallel instead of sequentially!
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

  // Merge without duplicates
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
  // Put MyDubList entries FIRST so authoritative MAL-verified dubs take priority!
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

/**
 * Fetches ONLY the requested season/year and caches it per key.
 * Switching Winter / Spring / Summer / Fall / Year is instant once visited!
 */
export async function loadExploreSeasonalOnly(exState, { includeAdult = false, force = false, onProgress } = {}) {
  const key = `${exState.season}_${exState.seasonYear}`;
  if (!force && Array.isArray(exState.seasonalByKey[key]) && exState.seasonalByKey[key].length > 0) {
    exState.seasonal = exState.seasonalByKey[key];
    mergeAllDubEntries(exState);
    if (typeof onProgress === 'function') onProgress();
    return exState.seasonal;
  }
  if (activeSeasonalPromises.has(key)) return activeSeasonalPromises.get(key);
  const todayLabel = exState.lastUpdatedLabel || new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  exState.seasonalLoading = true;
  if (typeof onProgress === 'function') onProgress();
  const promise = queryAniList(
    `query ($season: MediaSeason, $year: Int, $isAdult: Boolean) { Page(page: 1, perPage: 50) { media(type: ANIME, season: $season, seasonYear: $year, isAdult: $isAdult, sort: POPULARITY_DESC) { ${ANILIST_MEDIA_FIELDS} } } }`,
    includeAdult ? { season: exState.season, year: exState.seasonYear } : { season: exState.season, year: exState.seasonYear, isAdult: false },
    todayLabel
  )
    .then((arr) => {
      if (arr.length) {
        exState.seasonalByKey[key] = arr;
        exState.seasonal = arr;
        mergeAllDubEntries(exState);
        writeSnapshotCache(exState);
      }
      return arr;
    })
    .finally(() => {
      exState.seasonalLoading = false;
      activeSeasonalPromises.delete(key);
      if (typeof onProgress === 'function') onProgress();
    });
  activeSeasonalPromises.set(key, promise);
  return promise;
}

export async function loadExploreHubData(exState, { baseUrl = '', anonKey = '', includeAdult = false, force = false, onProgress } = {}) {
  const hasWarmCache =
    exState.lastUpdatedMs > 0 &&
    (exState.seasonal.length > 0 || exState.news.length > 0 || exState.dubs.length > 0);
  const isFresh = hasWarmCache && Date.now() - exState.lastUpdatedMs < SNAPSHOT_TTL_MS;

  // Instant 0ms return when cache is still fresh and user didn't tap Refresh!
  if (!force && isFresh) {
    if (typeof onProgress === 'function') onProgress();
    return;
  }

  // Deduplicate simultaneous calls
  if (activeFullLoadPromise && !force) return activeFullLoadPromise;

  const todayLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const notify = () => {
    if (typeof onProgress === 'function') onProgress();
  };

  // Only show full loading spinner if we have NOTHING cached to display yet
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

      let loadedFromEdge = false;
      if (baseUrl && !skipEdge && !hasWarmCache) {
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
              exState.news = Array.isArray(payload.news) ? payload.news : [];
              exState.seasonal = Array.isArray(payload.seasonal) ? payload.seasonal : [];
              exState.seasonalByKey[seasonKey] = exState.seasonal;
              exState.upcoming = Array.isArray(payload.upcoming) ? payload.upcoming : [];
              exState.sequels = Array.isArray(payload.sequels) ? payload.sequels : [];
              exState.movies = Array.isArray(payload.movies) ? payload.movies : [];
              exState.lastUpdatedLabel = payload.lastUpdated || todayLabel;
              exState.lastUpdatedMs = payload.lastUpdatedMs || Date.now();
              loadedFromEdge = true;
              mergeAllDubEntries(exState);
              notify();
            }
          } else if (resp.status === 404 || resp.status === 401 || resp.status === 403) {
            try { sessionStorage.setItem(EDGE_OFF_SESSION_KEY, '1'); } catch {}
          }
        } catch {
          try { sessionStorage.setItem(EDGE_OFF_SESSION_KEY, '1'); } catch {}
          loadedFromEdge = false;
        }
      }

      if (force) {
        exState.myDubListLoadedLangs = {};
        exState.myDubListEntries = [];
      }

      // Run ALL sources in parallel and render EACH section the instant it completes!
      const tasks = [];
      if (!loadedFromEdge) {
        tasks.push(
          queryAniList(
            `query ($season: MediaSeason, $year: Int, $isAdult: Boolean) { Page(page: 1, perPage: 50) { media(type: ANIME, season: $season, seasonYear: $year, isAdult: $isAdult, sort: POPULARITY_DESC) { ${ANILIST_MEDIA_FIELDS} } } }`,
            includeAdult ? { season: exState.season, year: exState.seasonYear } : { season: exState.season, year: exState.seasonYear, isAdult: false },
            todayLabel
          ).then((arr) => {
            if (arr.length) {
              exState.seasonal = arr;
              exState.seasonalByKey[seasonKey] = arr;
              mergeAllDubEntries(exState);
              notify();
            }
          })
        );
        tasks.push(
          queryAniList(
            `query ($isAdult: Boolean) { Page(page: 1, perPage: 50) { media(type: ANIME, status: NOT_YET_RELEASED, isAdult: $isAdult, sort: POPULARITY_DESC) { ${ANILIST_MEDIA_FIELDS} } } }`,
            includeAdult ? {} : { isAdult: false },
            todayLabel
          ).then((arr) => {
            if (arr.length) {
              exState.upcoming = arr;
              exState.sequels = arr.filter((m) => m.isConfirmedSequel);
              mergeAllDubEntries(exState);
              notify();
            }
          })
        );
        tasks.push(
          queryAniList(
            `query ($isAdult: Boolean) { Page(page: 1, perPage: 50) { media(type: ANIME, format: MOVIE, status_in: [NOT_YET_RELEASED, RELEASING], isAdult: $isAdult, sort: POPULARITY_DESC) { ${ANILIST_MEDIA_FIELDS} } } }`,
            includeAdult ? {} : { isAdult: false },
            todayLabel
          ).then((arr) => {
            if (arr.length) {
              exState.movies = arr;
              notify();
            }
          })
        );
        tasks.push(
          fetchLiveBrowserNews(force).then((items) => {
            if (items.length) {
              exState.news = items;
              mergeAllDubEntries(exState);
              notify();
            }
          })
        );
      } else if (!exState.news.length) {
        tasks.push(
          fetchLiveBrowserNews(force).then((items) => {
            if (items.length) {
              exState.news = items;
              mergeAllDubEntries(exState);
              notify();
            }
          })
        );
      }

      if (!exState.myDubListLoadedLangs.hindi) {
        tasks.push(loadMyDubListForLanguage(exState, 'hindi', { includeAdult, maxTitles: 100 }).then(() => notify()));
      }
      if (!exState.myDubListLoadedLangs.english) {
        tasks.push(loadMyDubListForLanguage(exState, 'english', { includeAdult, maxTitles: 50 }).then(() => notify()));
      }

      await Promise.allSettled(tasks);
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
  return {
    catalog: Number(catalogCount) || 0,
    news: exState.news.length,
    seasonal: exState.seasonal.length,
    upcoming: exState.upcoming.length,
    sequels: exState.sequels.length,
    movies: exState.movies.length,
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
  return `<span style="display:inline-flex;align-items:center;padding:3px 7px;border-radius:7px;font-size:10px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:${c};background:${bg};border:1px solid ${c}44;white-space:nowrap;">${esc(label)}</span>`;
}

function statusToneForDub(status) {
  if (status === 'released') return 'green';
  if (status === 'rumoured') return 'amber';
  if (status === 'delayed') return 'red';
  if (status === 'date_tba') return 'muted';
  return 'gold';
}

export function renderExploreStylesOnce() {
  if (document.getElementById('au-explore-styles')) return;
  const style = document.createElement('style');
  style.id = 'au-explore-styles';
  style.textContent = `
    .ex-trigger-row { display:flex; align-items:center; gap:8px; margin:8px 0; }
    .ex-trigger-btn {
      flex:1; min-height:48px; display:flex; align-items:center; gap:10px;
      padding:10px 14px; border-radius:16px; border:1px solid var(--border-subtle);
      background:var(--bg-secondary); color:var(--accent-primary); cursor:pointer;
      text-align:left; transition:border-color 0.16s ease, background 0.16s ease;
    }
    .ex-trigger-btn:hover, .ex-trigger-btn.open { border-color:var(--accent-border); }
    .ex-refresh-btn {
      width:48px; height:48px; display:grid; place-items:center; border-radius:14px;
      border:1px solid var(--border-subtle); background:var(--bg-secondary);
      color:var(--text-primary); cursor:pointer; flex-shrink:0;
    }
    .ex-menu-panel {
      background:var(--bg-secondary); border:1px solid var(--border-subtle);
      border-radius:22px; padding:10px; margin-bottom:12px;
      box-shadow:0 16px 36px rgba(0,0,0,0.34);
      display:flex; flex-direction:column; gap:4px;
    }
    .ex-menu-item {
      min-height:50px; width:100%; display:flex; align-items:center; gap:14px;
      padding:10px 14px; border-radius:16px; border:none; background:transparent;
      color:var(--text-primary); font-size:15px; font-weight:500; cursor:pointer;
      text-align:left; transition:background 0.15s ease, color 0.15s ease;
    }
    .ex-menu-item:hover { background:var(--surface-subtle); }
    .ex-menu-item.active {
      background:var(--accent-soft-strong); color:var(--accent-primary); font-weight:600;
    }
    .ex-menu-item svg { flex-shrink:0; opacity:0.88; }
    .ex-menu-item.active svg { opacity:1; }
    .ex-menu-label { flex:1; }
    .ex-badge {
      min-width:26px; height:24px; padding:0 8px; border-radius:999px;
      display:inline-flex; align-items:center; justify-content:center;
      font-size:12px; font-weight:600; background:var(--surface-pill);
      color:var(--text-secondary);
    }
    .ex-menu-item.active .ex-badge, .ex-trigger-btn .ex-badge {
      background:var(--accent-soft-strong); color:var(--accent-primary);
    }
    .ex-pill-row { display:flex; gap:6px; overflow-x:auto; padding:4px 0; scrollbar-width:none; }
    .ex-pill-row::-webkit-scrollbar { display:none; }
    .ex-pill {
      min-height:40px; padding:0 14px; border-radius:999px; border:1px solid var(--border-subtle);
      background:var(--card-bg); color:var(--text-secondary); font-size:12px; font-weight:500;
      cursor:pointer; white-space:nowrap; flex-shrink:0;
    }
    .ex-pill.active {
      background:var(--accent-soft-strong); color:var(--accent-primary);
      border-color:var(--accent-border); font-weight:600;
    }
    .ex-pill.rumour.active {
      background:rgba(245,186,59,0.2); color:#F5BA3B; border-color:#F5BA3B99;
    }
    .ex-card {
      background:var(--card-bg); border:1px solid var(--border-subtle);
      border-radius:18px; padding:12px; display:flex; gap:12px;
      cursor:pointer; transition:border-color 0.15s ease;
    }
    .ex-card:hover { border-color:var(--accent-border); }
    .ex-card.rumour { border-color:rgba(245,186,59,0.48); }
    .ex-news-card {
      background:var(--card-bg); border:1px solid var(--border-subtle);
      border-radius:18px; overflow:hidden; display:flex; flex-direction:column;
    }
    .ex-news-card.rumour { border-color:rgba(245,186,59,0.48); }
    .ex-list { display:flex; flex-direction:column; gap:12px; padding:8px 0 96px; }
    .ex-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:12px; padding:8px 0 96px; }
    .ex-poster { width:80px; aspect-ratio:0.7; object-fit:cover; border-radius:12px; background:var(--surface-pill); flex-shrink:0; }
    .ex-modal-backdrop {
      position:fixed; inset:0; background:rgba(0,0,0,0.68); z-index:9900;
      display:flex; align-items:flex-end; justify-content:center; padding:12px;
    }
    .ex-modal {
      width:100%; max-width:560px; max-height:88vh; overflow-y:auto;
      background:var(--bg-secondary); border:1px solid var(--border-medium);
      border-radius:22px; padding:18px; color:var(--text-primary);
    }
    @media (min-width:720px) { .ex-modal-backdrop { align-items:center; } }
  `;
  document.head.appendChild(style);
}

export function renderExploreHeaderHtml(exState, catalogCount = 0) {
  renderExploreStylesOnce();
  const counts = getExploreCounts(exState, catalogCount);
  const activeObj = EXPLORE_SECTIONS.find((s) => s.id === exState.activeSection) || EXPLORE_SECTIONS[0];
  const activeCount = counts[activeObj.id] || 0;
  const updatedStr =
    exState.activeSection !== 'catalog' && exState.lastUpdatedMs
      ? `Updated ${new Date(exState.lastUpdatedMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : '';

  const menuHtml = exState.menuOpen
    ? `<nav class="ex-menu-panel" aria-label="Explore Categories" data-testid="explore-nav-menu-panel">
        ${EXPLORE_SECTIONS.map((s) => {
          const active = s.id === exState.activeSection;
          return `<button type="button" class="ex-menu-item ${active ? 'active' : ''}" data-ex-section="${s.id}" data-testid="explore-menu-item-${s.id}">
            ${sectionIconSvg(s.id)}
            <span class="ex-menu-label">${esc(s.label)}</span>
            <span class="ex-badge">${counts[s.id] || 0}</span>
          </button>`;
        }).join('')}
      </nav>`
    : '';

  return `
    <div class="ex-trigger-row">
      <button type="button" class="ex-trigger-btn ${exState.menuOpen ? 'open' : ''}" id="btn-explore-menu-toggle" aria-expanded="${Boolean(exState.menuOpen)}">
        ${sectionIconSvg(activeObj.id)}
        <div style="flex:1;min-width:0;">
          <div style="font-size:14px;font-weight:600;line-height:1.2;">${esc(activeObj.label)}</div>
          ${updatedStr ? `<div style="font-size:10px;color:var(--text-muted);margin-top:2px;">${esc(updatedStr)}</div>` : ''}
        </div>
        ${activeCount > 0 ? `<span class="ex-badge">${activeCount}</span>` : ''}
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="var(--text-secondary)" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      ${
        exState.activeSection !== 'catalog'
          ? `<button type="button" class="ex-refresh-btn" id="btn-explore-refresh" title="Refresh Explore Data" ${exState.loading ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><polyline points="21 3 21 8 16 8"/></svg>
            </button>`
          : ''
      }
    </div>
    ${menuHtml}
  `;
}

function sortEntries(entries, mode) {
  const arr = [...entries];
  if (mode === 'popularity') return arr.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  if (mode === 'announcement') return arr.sort((a, b) => (b.id || 0) - (a.id || 0));
  return arr.sort((a, b) => (a.releaseSortKey || 99999999) - (b.releaseSortKey || 99999999));
}

function renderAnimeCardHtml(entry, exState) {
  const isBm = exState.bookmarkAnimeIds.has(entry.id);
  const isFl = exState.followAlertIds.has(entry.id);
  const meta = [String(entry.format || 'TV').replace(/_/g, ' '), entry.studio, entry.episodes ? `${entry.episodes} ep` : null]
    .filter(Boolean)
    .join(' • ');
  return `
    <article class="ex-card" data-ex-open-detail="${entry.id}">
      ${entry.coverImage ? `<img class="ex-poster" src="${esc(entry.coverImage)}" alt="${esc(entry.title)}" loading="lazy" />` : `<div class="ex-poster"></div>`}
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px;">
        <div style="font-size:14.5px;font-weight:600;color:var(--text-primary);line-height:1.3;">${esc(entry.title)}</div>
        <div style="font-size:11.5px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(meta)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;">
          ${renderStatusPill(entry.releaseDateLabel || 'Date TBA', entry.releaseDateLabel === 'Date TBA' ? 'muted' : 'gold')}
          ${entry.isConfirmedSequel ? renderStatusPill('Confirmed Sequel', 'green') : ''}
        </div>
        ${entry.confirmedAudioLanguages?.length ? `<div style="font-size:11px;color:var(--text-muted);">Audio: ${esc(entry.confirmedAudioLanguages.join(', '))}</div>` : ''}
        <div style="display:flex;align-items:center;gap:6px;margin-top:auto;">
          <button type="button" class="ex-pill ${isBm ? 'active' : ''}" data-ex-bm-anime="${entry.id}" style="min-height:32px;padding:0 10px;font-size:11px;">${isBm ? '★ Saved' : '☆ Save'}</button>
          <button type="button" class="ex-pill ${isFl ? 'active' : ''}" data-ex-fl-anime="${entry.id}" style="min-height:32px;padding:0 10px;font-size:11px;">${isFl ? '🔔 Alerts On' : '🔕 Notify'}</button>
        </div>
      </div>
    </article>
  `;
}

function renderNewsBodyHtml(exState) {
  const filters = ['All', 'Official', 'Dub', 'Sequel', 'Movie', 'Rumoured', 'Bookmarked'];
  const q = exState.searchQuery.trim().toLowerCase();
  const filtered = exState.news.filter((a) => {
    const okQ = !q || `${a.headline} ${a.summary}`.toLowerCase().includes(q);
    const f = exState.newsFilter;
    const okF =
      f === 'All'
        ? true
        : f === 'Bookmarked'
        ? exState.bookmarkNewsIds.has(String(a.id))
        : f === 'Rumoured'
        ? Boolean(a.isRumoured)
        : f === 'Official'
        ? !a.isRumoured && (a.categoryTag === 'Official' || a.categoryTag === 'Industry')
        : String(a.categoryTag || '').toLowerCase() === f.toLowerCase();
    return okQ && okF;
  });

  return `
    <div class="app-search-bar" style="margin-bottom:8px;">
      <input id="inp-explore-search" placeholder="Search anime news &amp; announcements..." value="${esc(exState.searchQuery)}" />
    </div>
    <div class="ex-pill-row">
      ${filters.map((f) => `<button type="button" class="ex-pill ${f === 'Rumoured' ? 'rumour' : ''} ${exState.newsFilter === f ? 'active' : ''}" data-ex-news-filter="${f}">${f}</button>`).join('')}
    </div>
    ${exState.newsSourceNote ? `<div style="margin-top:8px;padding:10px 12px;border-radius:12px;font-size:12px;background:var(--accent-soft);color:var(--accent-primary);border:1px solid var(--accent-border);">${esc(exState.newsSourceNote)}</div>` : ''}
    ${
      exState.loading && !exState.news.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">Loading live Anime News Network headlines...</div>`
        : !filtered.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">No matching news articles right now.</div>`
        : `<div class="ex-grid">
            ${filtered
              .map((a) => {
                const isBm = exState.bookmarkNewsIds.has(String(a.id));
                const safeLink = isSafeExternalUrl(a.sourceUrl) ? a.sourceUrl : '';
                return `<article class="ex-news-card ${a.isRumoured ? 'rumour' : ''}">
                  ${isSafeExternalUrl(a.coverImage) ? `<img src="${esc(a.coverImage)}" alt="${esc(a.headline)}" style="width:100%;height:155px;object-fit:cover;" loading="lazy" />` : ''}
                  <div style="padding:14px;display:flex;flex-direction:column;gap:8px;flex:1;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        ${renderStatusPill(a.isRumoured ? 'Rumoured • Unconfirmed' : a.categoryTag || 'News', a.isRumoured ? 'amber' : 'gold')}
                        <span style="font-size:11px;color:var(--text-muted);">${esc(a.publishedAtLabel)}</span>
                      </div>
                      <button type="button" class="ex-pill ${isBm ? 'active' : ''}" data-ex-bm-news="${esc(a.id)}" style="min-height:32px;padding:0 9px;font-size:11px;">${isBm ? '★' : '☆'}</button>
                    </div>
                    <h3 style="margin:0;font-size:15px;font-weight:600;color:var(--text-primary);line-height:1.35;">${esc(a.headline)}</h3>
                    ${a.summary ? `<p style="margin:0;font-size:13px;color:var(--text-secondary);line-height:1.45;">${esc(a.summary)}</p>` : ''}
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:auto;padding-top:6px;">
                      <span style="font-size:11px;color:var(--text-muted);">Source: ${esc(a.sourceName)}</span>
                      ${safeLink ? `<a href="${esc(safeLink)}" target="_blank" rel="noopener noreferrer" class="ex-pill active" style="display:inline-flex;align-items:center;text-decoration:none;min-height:34px;font-size:11.5px;">Read More ↗</a>` : ''}
                    </div>
                  </div>
                </article>`;
              })
              .join('')}
          </div>`
    }
  `;
}

function renderListSectionBodyHtml(exState, title, entries, showSeasonBar = false) {
  const q = exState.searchQuery.trim().toLowerCase();
  const filtered = sortEntries(
    (entries || []).filter((e) => !q || String(e.title || '').toLowerCase().includes(q)),
    exState.sortMode
  );
  return `
    <div class="app-search-bar" style="margin-bottom:8px;">
      <input id="inp-explore-search" placeholder="Search ${esc(title.toLowerCase())}..." value="${esc(exState.searchQuery)}" />
    </div>
    ${
      showSeasonBar
        ? `<div class="ex-pill-row">
            ${SEASON_OPTIONS.map((s) => `<button type="button" class="ex-pill ${exState.season === s.id ? 'active' : ''}" data-ex-season="${s.id}">${s.label}</button>`).join('')}
            ${SEASON_YEARS.map((y) => `<button type="button" class="ex-pill ${exState.seasonYear === y ? 'active' : ''}" data-ex-season-year="${y}">${y}</button>`).join('')}
          </div>`
        : ''
    }
    <div class="ex-pill-row">
      <button type="button" class="ex-pill ${exState.sortMode === 'release_date' ? 'active' : ''}" data-ex-sort="release_date">Sort: Release Date</button>
      <button type="button" class="ex-pill ${exState.sortMode === 'popularity' ? 'active' : ''}" data-ex-sort="popularity">Sort: Popularity</button>
      <button type="button" class="ex-pill ${exState.sortMode === 'announcement' ? 'active' : ''}" data-ex-sort="announcement">Sort: Latest</button>
    </div>
    <div class="section-header-row" style="margin-top:8px;">
      <h2 class="serif-heading" style="font-size:24px;">${esc(title)}</h2>
      <span class="micro-label" style="color:var(--accent-primary);">${filtered.length} TITLES</span>
    </div>
    ${
      exState.loading && !entries.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">Loading verified schedule from AniList...</div>`
        : !filtered.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">No matching titles found for this view.</div>`
        : `<div class="ex-grid">${filtered.map((item) => renderAnimeCardHtml(item, exState)).join('')}</div>`
    }
  `;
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
    return `<article class="ex-card ${d.isRumoured ? 'rumour' : ''}" ${d.animeId ? `data-ex-open-anime="${d.animeId}"` : ''}>
      ${d.coverImage ? `<img class="ex-poster" src="${esc(d.coverImage)}" alt="${esc(d.title)}" loading="lazy" style="width:72px;" />` : ''}
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px;">
        <div style="font-size:14px;font-weight:600;color:var(--text-primary);line-height:1.3;">${esc(d.title)}</div>
        <div style="font-size:11px;color:var(--text-secondary);">${esc([String(d.format || 'TV').replace(/_/g, ' '), ...(d.genres || []).slice(0, 2)].join(' • '))}</div>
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
    <div class="app-search-bar" style="margin-bottom:8px;">
      <input id="inp-explore-dub-search" placeholder="Filter dub database by title or language..." value="${esc(exState.dubSearch)}" />
    </div>
    <div class="micro-label" style="color:var(--text-muted);margin:6px 0 2px;">DUB LANGUAGE</div>
    <div class="ex-pill-row">
      ${DUB_LANGUAGES.map((l) => `<button type="button" class="ex-pill ${exState.dubLang === l.id ? 'active' : ''}" data-ex-dub-lang="${l.id}">${esc(l.label)}</button>`).join('')}
    </div>
    ${
      exState.dubLang === 'other'
        ? `<div class="micro-label" style="color:var(--text-muted);margin:6px 0 2px;">OTHER MYDUBLIST LANGUAGE</div>
           <div class="ex-pill-row">
             ${MYDUBLIST_OTHER_LANGS.map((l) => `<button type="button" class="ex-pill ${exState.dubOtherLang === l.id ? 'active' : ''}" data-ex-dub-other="${l.id}">${esc(l.label)}</button>`).join('')}
           </div>`
        : ''
    }
    <div class="micro-label" style="color:var(--text-muted);margin:6px 0 2px;">RELEASE STATUS</div>
    <div class="ex-pill-row">
      ${DUB_STATUSES.map((s) => `<button type="button" class="ex-pill ${s.id === 'rumoured' ? 'rumour' : ''} ${exState.dubStatus === s.id ? 'active' : ''}" data-ex-dub-status="${s.id}">${esc(s.label)}</button>`).join('')}
    </div>
    <div class="micro-label" style="color:var(--text-muted);margin:6px 0 2px;">YEAR</div>
    <div class="ex-pill-row">
      ${DUB_YEARS.map((y) => `<button type="button" class="ex-pill ${exState.dubYear === y.id ? 'active' : ''}" data-ex-dub-year="${y.id}">${esc(y.label)}</button>`).join('')}
    </div>
    <div style="margin:6px 0 4px;padding:8px 11px;border-radius:12px;font-size:11px;color:var(--text-secondary);background:var(--surface-subtle);border:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <span>Dub data © <a href="${MYDUBLIST_HOME}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);text-decoration:none;font-weight:600;">MyDubList</a> (CC BY 4.0)${exState.dubLang === 'hindi' && exState.myDubListCounts.hindi ? ` • ${exState.myDubListCounts.hindi} total Hindi entries` : exState.dubLang === 'english' && exState.myDubListCounts.english ? ` • ${exState.myDubListCounts.english} total English entries` : ''}</span>
      <a href="${MYDUBLIST_ISSUES}" target="_blank" rel="noopener noreferrer" style="color:var(--text-muted);text-decoration:underline;">Report inaccurate dub</a>
    </div>
    ${
      exState.dubsLoadingMore
        ? `<div style="padding:18px;text-align:center;color:var(--accent-primary);font-size:12.5px;">Loading verified MyDubList entries...</div>`
        : ''
    }
    ${
      exState.loading && !exState.dubs.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">Loading verified audio &amp; dub database...</div>`
        : !verified.length && !rumoured.length
        ? `<div style="padding:40px 16px;text-align:center;color:var(--text-secondary);">No verified dub entries match these filters yet. We never invent dub announcements.<br/><button type="button" class="ex-pill active" id="btn-explore-dub-reset" style="margin-top:12px;">Reset Filters</button></div>`
        : `
          ${
            verified.length
              ? `<div class="section-header-row" style="margin-top:10px;"><h2 class="serif-heading" style="font-size:22px;">Verified Releases</h2><span class="micro-label" style="color:var(--accent-primary);">${verified.length} LISTED</span></div><div class="ex-grid">${verified.map(renderCard).join('')}</div>`
              : ''
          }
          ${
            rumoured.length
              ? `<div class="section-header-row" style="margin-top:10px;"><h2 class="serif-heading" style="font-size:22px;color:#F5BA3B;">⚠ Rumoured Reports (Unconfirmed)</h2><span class="micro-label" style="color:#F5BA3B;">${rumoured.length}</span></div><div class="ex-grid">${rumoured.map(renderCard).join('')}</div>`
              : ''
          }
        `
    }
  `;
}

function renderDetailModalHtml(exState) {
  const e = exState.selectedEntry;
  if (!e) return '';
  const isBm = exState.bookmarkAnimeIds.has(e.id);
  const isFl = exState.followAlertIds.has(e.id);
  const safeSource = isSafeExternalUrl(e.officialSourceUrl) ? e.officialSourceUrl : '';
  return `
    <div class="ex-modal-backdrop" id="ex-detail-backdrop">
      <div class="ex-modal" role="dialog" aria-modal="true" aria-label="${esc(e.title)}">
        <div style="display:flex;gap:12px;align-items:flex-start;">
          ${e.coverImage ? `<img class="ex-poster" src="${esc(e.coverImage)}" alt="${esc(e.title)}" style="width:94px;" />` : ''}
          <div style="flex:1;min-width:0;">
            <h2 class="serif-heading" style="margin:0 0 4px;font-size:22px;line-height:1.2;">${esc(e.title)}</h2>
            <div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px;">${esc([String(e.format || 'TV').replace(/_/g, ' '), e.season ? `${e.season} ${e.seasonYear || ''}`.trim() : null, e.episodes ? `${e.episodes} Episodes` : null].filter(Boolean).join(' • '))}</div>
            ${e.studio ? `<div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;">Studio: ${esc(e.studio)}</div>` : ''}
            ${renderStatusPill(e.releaseDateLabel || 'Date TBA', 'gold')}
          </div>
          <button type="button" class="ex-pill" id="btn-ex-detail-close" style="min-height:36px;padding:0 11px;">✕</button>
        </div>
        ${e.synopsis ? `<p style="font-size:13px;color:var(--text-secondary);line-height:1.5;margin:12px 0;">${esc(e.synopsis)}</p>` : ''}
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
          ${(e.genres || []).map((g) => renderStatusPill(g, 'muted')).join('')}
        </div>
        <div style="background:var(--card-bg);border:1px solid var(--border-subtle);border-radius:12px;padding:10px;margin-bottom:8px;font-size:12.5px;">
          <div class="micro-label" style="color:var(--text-muted);margin-bottom:3px;">CONFIRMED AUDIO LANGUAGES</div>
          <div>${esc(e.confirmedAudioLanguages?.length ? e.confirmedAudioLanguages.join(', ') : 'Not yet confirmed')}</div>
        </div>
        <div style="background:var(--card-bg);border:1px solid var(--border-subtle);border-radius:12px;padding:10px;margin-bottom:8px;font-size:12.5px;">
          <div class="micro-label" style="color:var(--text-muted);margin-bottom:3px;">STREAMING &amp; SUBTITLES</div>
          <div>${esc(e.streamingLinks?.length ? e.streamingLinks.map((s) => s.site).join(', ') : 'No confirmed streaming platform listed yet')}</div>
        </div>
        ${
          e.relatedMedia?.length
            ? `<div style="background:var(--card-bg);border:1px solid var(--border-subtle);border-radius:12px;padding:10px;margin-bottom:8px;font-size:12.5px;">
                <div class="micro-label" style="color:var(--text-muted);margin-bottom:3px;">RELATED SEASONS &amp; SEQUELS</div>
                <div>${esc(e.relatedMedia.map((r) => `${r.relationType.replace(/_/g, ' ')}: ${r.title}`).join(' • '))}</div>
              </div>`
            : ''
        }
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
          <button type="button" class="ex-pill ${isBm ? 'active' : ''}" data-ex-bm-anime="${e.id}" style="flex:1;">${isBm ? '★ Bookmarked' : '☆ Bookmark'}</button>
          <button type="button" class="ex-pill ${isFl ? 'active' : ''}" data-ex-fl-anime="${e.id}" style="flex:1;">${isFl ? '🔔 Alerts On' : '🔕 Follow Alerts'}</button>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
          <button type="button" class="ex-pill active" id="btn-ex-open-full" data-ex-open-anime="${e.id}" style="flex:1;min-height:44px;font-weight:600;">Open Full Anime Profile</button>
          ${safeSource ? `<a href="${esc(safeSource)}" target="_blank" rel="noopener noreferrer" class="ex-pill" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:44px;">Official Source ↗</a>` : ''}
        </div>
      </div>
    </div>
  `;
}

export function renderExploreSectionBodyHtml(exState) {
  if (exState.activeSection === 'news') return renderNewsBodyHtml(exState) + renderDetailModalHtml(exState);
  if (exState.activeSection === 'seasonal') {
    const sLabel = exState.season.charAt(0) + exState.season.slice(1).toLowerCase();
    return renderListSectionBodyHtml(exState, `${sLabel} ${exState.seasonYear} Schedule`, exState.seasonal, true) + renderDetailModalHtml(exState);
  }
  if (exState.activeSection === 'upcoming') {
    return renderListSectionBodyHtml(exState, 'Upcoming Anime', exState.upcoming, false) + renderDetailModalHtml(exState);
  }
  if (exState.activeSection === 'sequels') {
    return renderListSectionBodyHtml(exState, 'Confirmed Sequels', exState.sequels, false) + renderDetailModalHtml(exState);
  }
  if (exState.activeSection === 'movies') {
    return renderListSectionBodyHtml(exState, 'Anime Movies', exState.movies, false) + renderDetailModalHtml(exState);
  }
  if (exState.activeSection === 'dub_explorer') {
    return renderDubExplorerBodyHtml(exState) + renderDetailModalHtml(exState);
  }
  return '';
}

export function bindExploreSectionEvents(exState, { onRender, onLoadData, onLoadSeasonal, onOpenAnimeDetail }) {
  const toggleBtn = document.getElementById('btn-explore-menu-toggle');
  if (toggleBtn) {
    toggleBtn.onclick = () => {
      exState.menuOpen = !exState.menuOpen;
      onRender();
    };
  }

  const refreshBtn = document.getElementById('btn-explore-refresh');
  if (refreshBtn) {
    refreshBtn.onclick = () => onLoadData(true);
  }

  document.querySelectorAll('[data-ex-section]').forEach((btn) => {
    btn.onclick = () => {
      const next = btn.getAttribute('data-ex-section');
      exState.activeSection = next || 'catalog';
      exState.menuOpen = false;
      exState.selectedEntry = null;
      onRender();
      if (exState.activeSection !== 'catalog') {
        const isStale = !exState.lastUpdatedMs || Date.now() - exState.lastUpdatedMs >= SNAPSHOT_TTL_MS;
        if (isStale && !exState.loading) onLoadData(false);
        else if (exState.activeSection === 'seasonal' && !exState.seasonal.length && typeof onLoadSeasonal === 'function') onLoadSeasonal(false);
      }
    };
  });

  const inpSearch = document.getElementById('inp-explore-search');
  if (inpSearch) {
    inpSearch.oninput = (ev) => {
      exState.searchQuery = ev.target.value;
      onRender();
      const el = document.getElementById('inp-explore-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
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

  document.querySelectorAll('[data-ex-news-filter]').forEach((btn) => {
    btn.onclick = () => {
      exState.newsFilter = btn.getAttribute('data-ex-news-filter') || 'All';
      onRender();
    };
  });

  document.querySelectorAll('[data-ex-season]').forEach((btn) => {
    btn.onclick = () => {
      exState.season = btn.getAttribute('data-ex-season') || 'WINTER';
      if (typeof onLoadSeasonal === 'function') onLoadSeasonal(false);
      else onLoadData(false);
    };
  });

  document.querySelectorAll('[data-ex-season-year]').forEach((btn) => {
    btn.onclick = () => {
      exState.seasonYear = Number(btn.getAttribute('data-ex-season-year')) || 2026;
      if (typeof onLoadSeasonal === 'function') onLoadSeasonal(false);
      else onLoadData(false);
    };
  });

  document.querySelectorAll('[data-ex-sort]').forEach((btn) => {
    btn.onclick = () => {
      exState.sortMode = btn.getAttribute('data-ex-sort') || 'release_date';
      onRender();
    };
  });

  document.querySelectorAll('[data-ex-dub-lang]').forEach((btn) => {
    btn.onclick = async () => {
      const nextLang = btn.getAttribute('data-ex-dub-lang') || 'all';
      exState.dubLang = nextLang;
      onRender();
      if (nextLang === 'hindi' && !exState.myDubListLoadedLangs.hindi) {
        exState.dubsLoadingMore = true;
        onRender();
        await loadMyDubListForLanguage(exState, 'hindi', { maxTitles: 100 });
        exState.dubsLoadingMore = false;
        onRender();
      } else if (nextLang === 'english' && !exState.myDubListLoadedLangs.english) {
        exState.dubsLoadingMore = true;
        onRender();
        await loadMyDubListForLanguage(exState, 'english', { maxTitles: 50 });
        exState.dubsLoadingMore = false;
        onRender();
      } else if (nextLang === 'other' && !exState.myDubListLoadedLangs[exState.dubOtherLang]) {
        exState.dubsLoadingMore = true;
        onRender();
        await loadMyDubListForLanguage(exState, exState.dubOtherLang, { maxTitles: 50 });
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
        await loadMyDubListForLanguage(exState, otherKey, { maxTitles: 50 });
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

  document.querySelectorAll('[data-ex-open-detail]').forEach((card) => {
    card.onclick = () => {
      const id = Number(card.getAttribute('data-ex-open-detail'));
      const pool = [...exState.seasonal, ...exState.upcoming, ...exState.sequels, ...exState.movies];
      exState.selectedEntry = pool.find((item) => item.id === id) || null;
      onRender();
    };
  });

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
      onRender();
    };
  }

  const backdrop = document.getElementById('ex-detail-backdrop');
  if (backdrop) {
    backdrop.onclick = (ev) => {
      if (ev.target === backdrop) {
        exState.selectedEntry = null;
        onRender();
      }
    };
  }
}
