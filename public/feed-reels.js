// ============================================================================
// ANIME UNIVERSE — Feed Reels Module (True 9:16 Vertical Shorts/Reels Feed)
// Scroll-snap vertical viewport, IntersectionObserver single-active YouTube
// IFrame playback, ambient blur + Fit/Fill handling for landscape videos,
// Like/Save/Comment drawer backed by Feed Chat, explicit state machine, and
// zero-key public discovery + Supabase Edge Function pipeline.
// ============================================================================

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const REELS_CACHE_KEY = 'au_feed_reels_cache_v3';
const REELS_MUTE_KEY = 'au_feed_reels_muted';
const REELS_FIT_MODE_KEY = 'au_feed_reels_fit_mode';
const REELS_LIKES_STORAGE_KEY = 'au_feed_reels_likes_v1';
const REELS_SAVES_STORAGE_KEY = 'au_feed_reels_saves_v1';

const REEL_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'anime_edit', label: 'Edits' },
  { id: 'donghua_edit', label: 'Donghua' },
  { id: 'amv', label: 'AMV' },
  { id: 'music_edit', label: 'Music' },
  { id: 'phonk_edit', label: 'Phonk' },
  { id: 'recent', label: 'Recent' },
  { id: 'classic', label: 'Classic' },
  { id: 'popular', label: 'Popular' },
  { id: 'multilingual', label: 'Global' },
  { id: 'saved', label: 'Saved' }
];

const CATEGORY_LABELS = Object.fromEntries(REEL_CATEGORIES.map((c) => [c.id, c.label]));

let ytApiPromise = null;

function logDebug(stage, detail = '') {
  try {
    if (typeof console !== 'undefined' && typeof console.debug === 'function') {
      console.debug(`[FeedReels] ${stage}`, detail || '');
    }
  } catch (_) {}
}

function logWarn(stage, detail = '') {
  try {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(`[FeedReels] ${stage}`, detail || '');
    }
  } catch (_) {}
}

function loadYouTubeIframeApi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    const timeoutId = setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('YouTube Player API timed out. Check your connection.'));
    }, 12000);

    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeoutId);
      if (typeof prevReady === 'function') {
        try { prevReady(); } catch (_) {}
      }
      resolve(window.YT);
    };

    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        clearTimeout(timeoutId);
        ytApiPromise = null;
        reject(new Error('Unable to load YouTube Player API.'));
      };
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

function formatDurationClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatCompactCount(n) {
  const num = Math.max(0, Number(n) || 0);
  if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(num);
}

function channelAvatarPalette(name) {
  const palettes = [
    ['#d4af37', '#2b220b'],
    ['#6ee7b7', '#0c2b23'],
    ['#f472b6', '#331227'],
    ['#60a5fa', '#10233f'],
    ['#a78bfa', '#22173d'],
    ['#fb923c', '#381e0c']
  ];
  const s = String(name || 'AU');
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) {
    hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
  }
  return palettes[Math.abs(hash) % palettes.length];
}

function buildHandleFromChannel(name) {
  const clean = String(name || 'animeuniverse')
    .replace(/^@+/, '')
    .replace(/\s+/g, '')
    .slice(0, 28);
  return clean ? `@${clean}` : '@YouTube';
}

export function isValidYouTubeId(id) {
  return YT_ID_RE.test(String(id || '').trim());
}

export function buildYouTubeThumbnailUrl(youtubeId) {
  const clean = String(youtubeId || '').trim();
  return isValidYouTubeId(clean) ? `https://i.ytimg.com/vi/${clean}/hqdefault.jpg` : '';
}

export function sanitizeReelThumbUrl(rawUrl, youtubeId) {
  const fallback = buildYouTubeThumbnailUrl(youtubeId);
  try {
    const u = new URL(String(rawUrl || '').trim());
    const h = u.hostname.toLowerCase();
    if (u.protocol === 'https:' && (h === 'i.ytimg.com' || h === 'img.youtube.com' || h.endsWith('.ytimg.com'))) {
      return u.toString();
    }
  } catch (_) {}
  return fallback;
}

function classifyDiscoveryFailure(err) {
  const msg = String(err?.message || err || '').trim();
  const status = Number(err?.status || 0);
  const lower = msg.toLowerCase();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      initStatus: 'offline',
      error: 'You are offline. Reconnect to discover and stream anime Reels.'
    };
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('aborted') ||
    lower.includes('timed out')
  ) {
    return {
      initStatus: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'network_error',
      error: 'Network request failed while loading the Reels discovery service.'
    };
  }
  if (status === 429 || lower.includes('quota_exceeded') || lower.includes('quotaexceeded') || lower.includes('daily quota')) {
    return {
      initStatus: 'quota_exceeded',
      error: msg || 'YouTube Data API daily quota exceeded. Please try again later.'
    };
  }
  if (status === 404 || lower.includes('requested function was not found') || lower.includes('"not_found"')) {
    return {
      initStatus: 'init_failed',
      error: 'The Supabase Edge Function "feed-reels-discovery" is not deployed yet. Deploy it and configure YOUTUBE_API_KEY in Edge Function Secrets.'
    };
  }
  if (status === 503 || lower.includes('youtube_api_key')) {
    return {
      initStatus: 'init_failed',
      error: 'Server secret YOUTUBE_API_KEY is missing in Supabase Edge Function Secrets.'
    };
  }
  if (status === 401 || status === 403) {
    return {
      initStatus: 'init_failed',
      error: msg || 'Reels discovery authorization failed.'
    };
  }
  return {
    initStatus: 'init_failed',
    error: msg || 'Unable to initialize Reels right now.'
  };
}

const PUBLIC_REELS_ANILIST_VARS = {
  all: { sort: ['TRENDING_DESC', 'POPULARITY_DESC'] },
  anime_edit: { sort: ['TRENDING_DESC'], genre: 'Action' },
  donghua_edit: { sort: ['POPULARITY_DESC', 'TRENDING_DESC'], country: 'CN' },
  amv: { sort: ['POPULARITY_DESC'], format: 'MUSIC' },
  music_edit: { sort: ['SCORE_DESC', 'TRENDING_DESC'], format: 'MUSIC' },
  phonk_edit: { sort: ['FAVOURITES_DESC'], format: 'MUSIC' },
  recent: { sort: ['START_DATE_DESC'], startAfter: 20240101 },
  classic: { sort: ['SCORE_DESC'], startBefore: 20120101 },
  popular: { sort: ['POPULARITY_DESC'] },
  multilingual: { sort: ['TRENDING_DESC'], country: 'KR' }
};

function stripHtmlTags(raw) {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function discoverPublicAnimeReels(category = 'all', page = 1, seenIds = new Set(), unavailableMap = new Map()) {
  if (typeof fetch !== 'function') return { ok: false, items: [], hasMore: false };
  const vars = PUBLIC_REELS_ANILIST_VARS[category] || PUBLIC_REELS_ANILIST_VARS.all;
  const query = `query ($page: Int, $sort: [MediaSort], $country: CountryCode, $format: MediaFormat, $genre: String, $startBefore: FuzzyDateInt, $startAfter: FuzzyDateInt) {
    Page(page: $page, perPage: 14) {
      pageInfo { hasNextPage }
      media(type: ANIME, isAdult: false, sort: $sort, countryOfOrigin: $country, format: $format, genre: $genre, startDate_lesser: $startBefore, startDate_greater: $startAfter) {
        id
        countryOfOrigin
        format
        genres
        seasonYear
        description(asHtml: false)
        title { romaji english }
        trailer { id site thumbnail }
      }
    }
  }`;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 9000) : null;
  let gqlJson = null;
  try {
    const resp = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables: { page, ...vars } }),
      ...(controller ? { signal: controller.signal } : {})
    });
    if (!resp.ok) {
      return { ok: false, items: [], hasMore: false, error: `Public catalog returned HTTP ${resp.status}` };
    }
    gqlJson = await resp.json();
  } catch (err) {
    return { ok: false, items: [], hasMore: false, error: err?.message || 'Unable to contact public anime catalog.' };
  } finally {
    if (timer) clearTimeout(timer);
  }

  const pageObj = gqlJson?.data?.Page;
  const hasMore = Boolean(pageObj?.pageInfo?.hasNextPage);
  const rawMedia = Array.isArray(pageObj?.media) ? pageObj.media : [];
  const candidates = [];
  const localSeen = new Set(seenIds);

  for (const m of rawMedia) {
    if (String(m?.trailer?.site || '').toLowerCase() !== 'youtube') continue;
    const ytId = String(m?.trailer?.id || '').trim();
    if (!isValidYouTubeId(ytId) || localSeen.has(ytId) || unavailableMap.has(ytId)) continue;
    localSeen.add(ytId);
    const title = String(m?.title?.english || m?.title?.romaji || 'Anime Reel').trim();
    const genres = Array.isArray(m?.genres) ? m.genres.slice(0, 3).join(' · ') : '';
    const yearTag = m?.seasonYear ? `${m.seasonYear}` : '';
    const rawDesc = stripHtmlTags(m?.description || '');
    const captionPrefix = [genres, yearTag].filter(Boolean).join(' • ');
    const fullDesc = [captionPrefix, rawDesc].filter(Boolean).join(' — ').slice(0, 260);
    candidates.push({
      id: `pub-${ytId}`,
      youtube_id: ytId,
      title,
      description: fullDesc,
      channel_title: 'YouTube',
      thumbnail_url: sanitizeReelThumbUrl(m?.trailer?.thumbnail, ytId),
      category: category === 'all' ? (m?.countryOfOrigin === 'CN' ? 'donghua_edit' : m?.format === 'MUSIC' ? 'amv' : 'anime_edit') : category,
      language: m?.countryOfOrigin === 'CN' ? 'zh' : m?.countryOfOrigin === 'KR' ? 'ko' : 'en',
      duration_seconds: null,
      video_width: 16,
      video_height: 9,
      is_vertical: false
    });
  }

  if (candidates.length === 0) {
    return { ok: true, items: [], hasMore };
  }

  // Verify up to 8 candidates via official public YouTube oEmbed (bounded 4.5s timeout)
  const toVerify = candidates.slice(0, 8);
  const verified = [];
  await Promise.all(
    toVerify.map(async (item) => {
      const oCtrl = typeof AbortController === 'function' ? new AbortController() : null;
      const oTimer = oCtrl ? setTimeout(() => oCtrl.abort(), 4500) : null;
      try {
        const oUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${item.youtube_id}`)}&format=json`;
        const r = await fetch(oUrl, { method: 'GET', ...(oCtrl ? { signal: oCtrl.signal } : {}) });
        if (r.status === 401 || r.status === 403 || r.status === 404) {
          unavailableMap.set(item.youtube_id, 'This video cannot be embedded on YouTube.');
          return;
        }
        if (r.ok) {
          const meta = await r.json().catch(() => null);
          const vw = Number(meta?.width || 16);
          const vh = Number(meta?.height || 9);
          verified.push({
            ...item,
            title: String(meta?.title || item.title).slice(0, 220),
            channel_title: String(meta?.author_name || item.channel_title || 'YouTube').slice(0, 120),
            thumbnail_url: sanitizeReelThumbUrl(meta?.thumbnail_url || item.thumbnail_url, item.youtube_id),
            video_width: vw > 0 ? vw : 16,
            video_height: vh > 0 ? vh : 9,
            is_vertical: vh > vw
          });
          return;
        }
        verified.push(item);
      } catch (_) {
        verified.push(item);
      } finally {
        if (oTimer) clearTimeout(oTimer);
      }
    })
  );

  const verifiedById = new Map(verified.map((v) => [v.youtube_id, v]));
  const ordered = toVerify.map((c) => verifiedById.get(c.youtube_id)).filter(Boolean);
  return { ok: true, items: ordered, hasMore };
}

function readLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeLocalJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (_) {}
}

export function createFeedReelsController(bridge) {
  const state = {
    reels: [],
    currentIndex: 0,
    category: 'all',
    poolTotal: null,
    // Separate explicit initialization & playback states:
    // 'initializing' | 'loading_videos' | 'ready' | 'empty_pool' | 'empty_category' | 'empty_saved' | 'network_error' | 'offline' | 'quota_exceeded' | 'init_failed'
    initStatus: 'initializing',
    loading: false,
    loadingMore: false,
    hasMore: true,
    error: '',
    offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
    syncingAdmin: false,
    active: false,

    // Playback state (single active YouTube player)
    player: null,
    playerMountedVideoId: null,
    playerReady: false,
    playerBuffering: false,
    isPlaying: false,
    autoplayBlocked: false,
    centerFlashIcon: '', // 'play' | 'pause' | ''
    fitMode: (() => {
      try { return localStorage.getItem(REELS_FIT_MODE_KEY) === 'fill' ? 'fill' : 'fit'; } catch (_) { return 'fit'; }
    })(),
    isMuted: (() => {
      try { return sessionStorage.getItem(REELS_MUTE_KEY) === '1'; } catch (_) { return false; }
    })(),
    currentTime: 0,
    duration: 0,
    seeking: false,
    playbackRate: 1,
    availableRates: [1],
    speedMenuOpen: false,
    longPressActive: false,
    longPressRestoreRate: 1,
    expandedCaptions: new Set(),
    unavailableMap: new Map(),
    returnToChatOnBack: false,

    // Social engagement (Likes, Saves, Comments Drawer)
    likedSet: new Set(Object.keys(readLocalJson(REELS_LIKES_STORAGE_KEY, {}))),
    likeCounts: readLocalJson(REELS_LIKES_STORAGE_KEY, {}),
    savedMap: new Map(Object.entries(readLocalJson(REELS_SAVES_STORAGE_KEY, {}))),
    commentCounts: {},

    // Inline Comments Drawer (backed by existing feed_chat_messages)
    commentsOpen: false,
    commentsForId: null,
    commentsLoading: false,
    commentsPosting: false,
    commentsDraft: '',
    commentsList: []
  };

  let containerEl = null;
  let slideObserver = null;
  let scrollDebounceTimer = null;
  let progressTimer = null;
  let autoplayWatchTimer = null;
  let centerFlashTimer = null;
  let wheelLockUntil = 0;
  let longPressTimer = null;
  let longPressStartX = 0;
  let longPressStartY = 0;
  let lastTapAt = 0;
  let singleTapTimer = null;
  let programmaticScrollLockUntil = 0;
  const preloadedThumbs = new Set();
  const discoveryAttemptedByCat = new Set();
  const sourceModeByCat = new Map();
  const publicPageByCat = new Map();
  let keydownBound = null;
  let keyupBound = null;
  let onlineBound = null;
  let offlineBound = null;
  let visibilityBound = null;
  let onShareRequest = null;
  let onReturnToChat = null;
  let onOpenFeedChat = null;

  function esc(v) {
    return bridge.escapeHtml(String(v ?? ''));
  }

  function boundedSupabaseRequest(path, method = 'GET', body = undefined, timeoutMs = 10000) {
    let timer = null;
    const reqPromise = bridge.supabaseRequest(path, method, body);
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Reels request timed out.')), timeoutMs);
    });
    return Promise.race([reqPromise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  function persistMute(muted) {
    state.isMuted = Boolean(muted);
    try { sessionStorage.setItem(REELS_MUTE_KEY, state.isMuted ? '1' : '0'); } catch (_) {}
  }

  function persistLikesLocal() {
    const out = {};
    state.likedSet.forEach((ytId) => {
      out[ytId] = Math.max(1, Number(state.likeCounts[ytId] || 1));
    });
    writeLocalJson(REELS_LIKES_STORAGE_KEY, out);
  }

  function persistSavesLocal() {
    const out = {};
    state.savedMap.forEach((meta, ytId) => {
      out[ytId] = meta;
    });
    writeLocalJson(REELS_SAVES_STORAGE_KEY, out);
  }

  function readCachedReels(category) {
    try {
      const raw = sessionStorage.getItem(`${REELS_CACHE_KEY}:${category}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) return null;
      if (Date.now() - Number(parsed.ts || 0) > 5 * 60 * 1000) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeCachedReels(category, items, hasMore, sourceMode = 'supabase') {
    try {
      sessionStorage.setItem(
        `${REELS_CACHE_KEY}:${category}`,
        JSON.stringify({ items: items.slice(0, 60), hasMore: Boolean(hasMore), sourceMode, ts: Date.now() })
      );
    } catch (_) {}
  }

  function getCurrentReel() {
    return state.reels[state.currentIndex] || null;
  }

  function isSlideLandscape(reel) {
    if (!reel) return false;
    if (reel.is_vertical === true) return false;
    const w = Number(reel.video_width || 16);
    const h = Number(reel.video_height || 9);
    return w >= h;
  }

  function prewarmNearbyReels(allowLoadMore = true) {
    const nextReel = state.reels[state.currentIndex + 1];
    if (nextReel?.youtube_id) {
      const url = nextReel.thumbnail_url || buildYouTubeThumbnailUrl(nextReel.youtube_id);
      if (url && !preloadedThumbs.has(url)) {
        preloadedThumbs.add(url);
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }
    if (allowLoadMore && state.category !== 'saved' && state.hasMore && !state.loadingMore && state.reels.length - state.currentIndex <= 3) {
      fetchReelsPage(false);
    }
  }

  function stopProgressLoop() {
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  }

  function clearAutoplayWatch() {
    if (autoplayWatchTimer) {
      clearTimeout(autoplayWatchTimer);
      autoplayWatchTimer = null;
    }
  }

  function startProgressLoop() {
    stopProgressLoop();
    progressTimer = setInterval(() => {
      if (!state.active || !state.player || !state.playerReady || state.seeking) return;
      try {
        const dur = Number(state.player.getDuration?.() || 0);
        const cur = Number(state.player.getCurrentTime?.() || 0);
        if (dur > 0) {
          state.duration = dur;
          state.currentTime = Math.min(cur, dur);
          updateProgressDomInPlace();
        }
      } catch (_) {}
    }, 200);
  }

  function updateProgressDomInPlace() {
    if (!containerEl) return;
    const activeSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
    if (!activeSlide) return;
    const fill = activeSlide.querySelector('.au-reel-progress-fill');
    const thumb = activeSlide.querySelector('.au-reel-progress-thumb');
    const timeEl = activeSlide.querySelector('.au-reel-time-readout');
    const pct = state.duration > 0 ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100)) : 0;
    if (fill) fill.style.width = `${pct.toFixed(2)}%`;
    if (thumb) thumb.style.left = `${pct.toFixed(2)}%`;
    if (timeEl) timeEl.textContent = `${formatDurationClock(state.currentTime)} / ${formatDurationClock(state.duration)}`;
  }

  function flashCenterFeedback(iconKind) {
    if (centerFlashTimer) clearTimeout(centerFlashTimer);
    state.centerFlashIcon = iconKind;
    syncControlsDom();
    centerFlashTimer = setTimeout(() => {
      state.centerFlashIcon = '';
      syncControlsDom();
    }, 550);
  }

  function destroyPlayer() {
    stopProgressLoop();
    clearAutoplayWatch();
    endLongPressBoost(false);
    if (state.player) {
      try { state.player.stopVideo?.(); } catch (_) {}
      try { state.player.destroy?.(); } catch (_) {}
    }
    state.player = null;
    state.playerMountedVideoId = null;
    state.playerReady = false;
    state.playerBuffering = false;
    state.isPlaying = false;
    state.autoplayBlocked = false;
    state.currentTime = 0;
    state.duration = 0;

    // Clear all player mount slots across slides so zero orphaned iframes remain
    if (containerEl) {
      containerEl.querySelectorAll('.au-reel-yt-host').forEach((host) => {
        host.innerHTML = '';
      });
      containerEl.querySelectorAll('.au-reel-slide.is-playing-live').forEach((s) => {
        s.classList.remove('is-playing-live');
      });
    }
  }

  function pausePlayback() {
    clearAutoplayWatch();
    endLongPressBoost(false);
    if (state.player && state.playerReady) {
      try { state.player.pauseVideo?.(); } catch (_) {}
    }
    state.isPlaying = false;
    syncControlsDom();
  }

  function refreshAvailableRates() {
    if (!state.player || !state.playerReady) return;
    try {
      const rates = state.player.getAvailablePlaybackRates?.();
      if (Array.isArray(rates) && rates.length > 0) {
        state.availableRates = rates.filter((n) => typeof n === 'number' && n > 0);
      } else {
        state.availableRates = [1];
      }
      const curRate = Number(state.player.getPlaybackRate?.() || 1);
      if (curRate > 0) state.playbackRate = curRate;
    } catch (_) {
      state.availableRates = [1];
    }
    syncControlsDom();
  }

  function applyPlaybackRate(rate, silent = false) {
    if (!state.player || !state.playerReady) return false;
    const supported = state.availableRates;
    if (!supported.includes(rate)) {
      if (!silent) {
        bridge.showToast('Playback speed change is not supported for this video.', true);
      }
      return false;
    }
    try {
      state.player.setPlaybackRate(rate);
      state.playbackRate = rate;
      syncControlsDom();
      return true;
    } catch (_) {
      if (!silent) bridge.showToast('Unable to change speed on this video.', true);
      return false;
    }
  }

  function beginLongPressBoost() {
    if (!state.active || !state.player || !state.playerReady || state.longPressActive) return;
    const reel = getCurrentReel();
    if (!reel || state.unavailableMap.has(reel.youtube_id)) return;

    refreshAvailableRates();
    const targetRate = state.availableRates.includes(2)
      ? 2
      : state.availableRates.filter((r) => r > state.playbackRate).sort((a, b) => b - a)[0];

    if (!targetRate) {
      bridge.showToast('2× speed is not supported by this video player.', false);
      return;
    }
    state.longPressRestoreRate = state.playbackRate || 1;
    state.longPressActive = true;
    try {
      state.player.setPlaybackRate(targetRate);
      state.playbackRate = targetRate;
      if (!state.isPlaying) state.player.playVideo?.();
    } catch (_) {
      state.longPressActive = false;
      return;
    }
    syncControlsDom();
  }

  function endLongPressBoost(syncUi = true) {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    if (!state.longPressActive) return;
    const restore = state.longPressRestoreRate || 1;
    state.longPressActive = false;
    if (state.player && state.playerReady) {
      try {
        state.player.setPlaybackRate(restore);
        state.playbackRate = restore;
      } catch (_) {}
    }
    if (syncUi) syncControlsDom();
  }

  function togglePlayPause() {
    if (!state.player || !state.playerReady) return;
    state.autoplayBlocked = false;
    try {
      const ps = state.player.getPlayerState?.();
      if (ps === 1 || ps === 3) {
        state.player.pauseVideo();
        flashCenterFeedback('pause');
      } else {
        state.player.playVideo();
        flashCenterFeedback('play');
      }
    } catch (_) {}
  }

  function toggleMute() {
    persistMute(!state.isMuted);
    if (state.player && state.playerReady) {
      try {
        if (state.isMuted) state.player.mute();
        else state.player.unMute();
      } catch (_) {}
    }
    syncControlsDom();
  }

  function toggleFitMode() {
    state.fitMode = state.fitMode === 'fit' ? 'fill' : 'fit';
    try { localStorage.setItem(REELS_FIT_MODE_KEY, state.fitMode); } catch (_) {}
    const activeSlide = containerEl?.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
    if (activeSlide) {
      const stage = activeSlide.querySelector('.au-reel-media-stage');
      if (stage) stage.classList.toggle('is-fill-mode', state.fitMode === 'fill');
      const btn = activeSlide.querySelector('[data-reel-action="toggle-fit"]');
      if (btn) {
        btn.textContent = state.fitMode === 'fill' ? '⤡ Fit' : '⤢ Fill';
        btn.title = state.fitMode === 'fill' ? 'Switch to 16:9 Cinema Fit' : 'Fill 9:16 frame';
      }
    }
  }

  async function toggleLike(reel = getCurrentReel(), forceLike = false) {
    if (!reel || !isValidYouTubeId(reel.youtube_id)) return;
    const ytId = reel.youtube_id;
    const already = state.likedSet.has(ytId);
    if (forceLike && already) {
      syncActionRailDom(ytId);
      return;
    }

    const nextLiked = forceLike ? true : !already;
    const prevCount = Math.max(0, Number(state.likeCounts[ytId] || 0));
    if (nextLiked) {
      state.likedSet.add(ytId);
      state.likeCounts[ytId] = prevCount + (already ? 0 : 1);
    } else {
      state.likedSet.delete(ytId);
      state.likeCounts[ytId] = Math.max(0, prevCount - 1);
    }
    persistLikesLocal();
    syncActionRailDom(ytId);

    if (bridge.getSession()?.accessToken) {
      try {
        const res = await bridge.supabaseRequest('/rest/v1/rpc/toggle_feed_reel_like', 'POST', {
          p_youtube_id: ytId
        });
        if (res && typeof res.liked === 'boolean') {
          if (res.liked) state.likedSet.add(ytId);
          else state.likedSet.delete(ytId);
          if (typeof res.like_count === 'number') state.likeCounts[ytId] = res.like_count;
          persistLikesLocal();
          syncActionRailDom(ytId);
        }
      } catch (_) {
        // Silent local persistence if RPC is not yet deployed remotely
      }
    }
  }

  async function toggleSave(reel = getCurrentReel()) {
    if (!reel || !isValidYouTubeId(reel.youtube_id)) return;
    const ytId = reel.youtube_id;
    const nextSaved = !state.savedMap.has(ytId);
    const compactMeta = {
      id: reel.id || `saved-${ytId}`,
      youtube_id: ytId,
      title: String(reel.title || 'Anime Reel').slice(0, 220),
      description: String(reel.description || '').slice(0, 260),
      channel_title: String(reel.channel_title || 'YouTube').slice(0, 120),
      thumbnail_url: sanitizeReelThumbUrl(reel.thumbnail_url, ytId),
      category: reel.category || 'anime_edit',
      language: reel.language || 'en',
      duration_seconds: reel.duration_seconds || null,
      video_width: reel.video_width || 16,
      video_height: reel.video_height || 9,
      is_vertical: Boolean(reel.is_vertical)
    };

    if (nextSaved) {
      state.savedMap.set(ytId, compactMeta);
      bridge.showToast('Saved reel to your collection.');
    } else {
      state.savedMap.delete(ytId);
      bridge.showToast('Removed from Saved reels.');
    }
    persistSavesLocal();
    syncActionRailDom(ytId);

    if (bridge.getSession()?.accessToken) {
      try {
        await bridge.supabaseRequest('/rest/v1/rpc/toggle_feed_reel_save', 'POST', {
          p_youtube_id: ytId,
          p_reel_meta: compactMeta
        });
      } catch (_) {
        // Silent local persistence fallback
      }
    }

    if (state.category === 'saved' && !nextSaved) {
      state.reels = Array.from(state.savedMap.values());
      if (state.currentIndex >= state.reels.length) {
        state.currentIndex = Math.max(0, state.reels.length - 1);
      }
      if (state.reels.length === 0) state.initStatus = 'empty_saved';
      destroyPlayer();
      render();
      if (state.active && state.reels.length > 0) mountActivePlayer();
    }
  }

  async function syncEngagementCounts(reelsList) {
    const ids = (reelsList || []).map((r) => r.youtube_id).filter(isValidYouTubeId);
    if (!ids.length) return;
    try {
      const res = await bridge.supabaseRequest('/rest/v1/rpc/get_feed_reel_engagement', 'POST', {
        p_youtube_ids: ids.slice(0, 30)
      });
      const stats = res?.stats;
      if (stats && typeof stats === 'object') {
        for (const [ytId, entry] of Object.entries(stats)) {
          if (typeof entry.like_count === 'number') {
            state.likeCounts[ytId] = Math.max(entry.like_count, state.likedSet.has(ytId) ? 1 : 0);
          }
          if (typeof entry.comment_count === 'number') {
            state.commentCounts[ytId] = entry.comment_count;
          }
          if (bridge.getSession()?.userId) {
            if (entry.liked === true) state.likedSet.add(ytId);
            if (entry.saved === true && !state.savedMap.has(ytId)) {
              const matched = reelsList.find((r) => r.youtube_id === ytId);
              if (matched) state.savedMap.set(ytId, matched);
            }
          }
        }
        persistLikesLocal();
        persistSavesLocal();
        syncActionRailDom(getCurrentReel()?.youtube_id);
      }
    } catch (_) {}
  }

  function syncActionRailDom(youtubeId) {
    if (!containerEl || !youtubeId) return;
    const slide = containerEl.querySelector(`.au-reel-slide[data-youtube-id="${youtubeId}"]`);
    if (!slide) return;

    const isLiked = state.likedSet.has(youtubeId);
    const likeCount = Math.max(0, Number(state.likeCounts[youtubeId] || (isLiked ? 1 : 0)));
    const likeBtn = slide.querySelector('[data-reel-action="like"]');
    if (likeBtn) {
      likeBtn.classList.toggle('is-active', isLiked);
      likeBtn.setAttribute('aria-pressed', isLiked ? 'true' : 'false');
      const cntEl = likeBtn.querySelector('.au-reel-rail-count');
      if (cntEl) cntEl.textContent = likeCount > 0 ? formatCompactCount(likeCount) : 'Like';
    }

    const isSaved = state.savedMap.has(youtubeId);
    const saveBtn = slide.querySelector('[data-reel-action="save"]');
    if (saveBtn) {
      saveBtn.classList.toggle('is-active', isSaved);
      saveBtn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
      const cntEl = saveBtn.querySelector('.au-reel-rail-count');
      if (cntEl) cntEl.textContent = isSaved ? 'Saved' : 'Save';
    }

    const commentBtn = slide.querySelector('[data-reel-action="comment"] .au-reel-rail-count');
    if (commentBtn) {
      const cCount = Number(state.commentCounts[youtubeId] || 0);
      commentBtn.textContent = cCount > 0 ? formatCompactCount(cCount) : 'Chat';
    }
  }

  function spawnHeartBurst(slideEl, clientX, clientY) {
    if (!slideEl || typeof slideEl.getBoundingClientRect !== 'function') return;
    const rect = slideEl.getBoundingClientRect();
    const x = clientX ? clientX - rect.left : rect.width / 2;
    const y = clientY ? clientY - rect.top : rect.height / 2;
    const burst = document.createElement('div');
    burst.className = 'au-reel-heart-burst';
    burst.style.left = `${x}px`;
    burst.style.top = `${y}px`;
    burst.innerHTML = '❤️';
    slideEl.appendChild(burst);
    setTimeout(() => burst.remove(), 680);
  }

  // ---- Inline Reel Comments Drawer (reuses existing feed_chat_messages) ----
  async function openCommentsDrawer(reel = getCurrentReel()) {
    if (!reel || !isValidYouTubeId(reel.youtube_id)) return;
    state.commentsOpen = true;
    state.commentsForId = reel.youtube_id;
    state.commentsLoading = true;
    renderCommentsDrawer();

    try {
      let rows = [];
      try {
        const res = await bridge.supabaseRequest('/rest/v1/rpc/get_reel_chat_comments', 'POST', {
          p_youtube_id: reel.youtube_id,
          p_limit: 40
        });
        if (Array.isArray(res?.comments)) rows = res.comments;
      } catch (rpcErr) {
        if (bridge.getSession()?.accessToken) {
          const fallback = await bridge.supabaseRequest('/rest/v1/rpc/get_feed_chat_messages', 'POST', {
            p_limit: 60,
            p_before_created_at: null
          });
          const msgs = Array.isArray(fallback?.messages) ? fallback.messages : [];
          rows = msgs
            .filter((m) => !m.deleted_at && m.shared_reel?.youtube_id === reel.youtube_id)
            .reverse();
        }
      }
      if (state.commentsForId === reel.youtube_id) {
        state.commentsList = rows;
        state.commentCounts[reel.youtube_id] = rows.length;
        syncActionRailDom(reel.youtube_id);
      }
    } catch (_) {
      if (state.commentsForId === reel.youtube_id) state.commentsList = [];
    } finally {
      state.commentsLoading = false;
      renderCommentsDrawer();
    }
  }

  function closeCommentsDrawer() {
    if (!state.commentsOpen) return;
    state.commentsOpen = false;
    state.commentsDraft = '';
    renderCommentsDrawer();
  }

  async function submitReelComment() {
    const reel = getCurrentReel();
    if (!reel || state.commentsPosting) return;
    if (!bridge.getSession()?.userId) {
      bridge.showToast('Sign in to comment on Reels.', true);
      return;
    }
    const clean = String(state.commentsDraft || '').trim();
    if (!clean) return;
    state.commentsPosting = true;
    renderCommentsDrawer();
    try {
      const sharedReelPayload = {
        youtube_id: reel.youtube_id,
        title: String(reel.title || 'Anime Reel').slice(0, 200),
        channel_title: String(reel.channel_title || 'YouTube').slice(0, 120),
        thumbnail_url: sanitizeReelThumbUrl(reel.thumbnail_url, reel.youtube_id),
        source: 'YouTube',
        category: reel.category || 'anime_edit'
      };
      const res = await bridge.supabaseRequest('/rest/v1/rpc/send_feed_chat_message', 'POST', {
        p_content: clean,
        p_reply_to: null,
        p_shared_reel: sharedReelPayload,
        p_client_nonce: `rc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
      });
      const msg = res?.message;
      if (msg) {
        state.commentsList = [msg, ...state.commentsList];
        state.commentCounts[reel.youtube_id] = state.commentsList.length;
        syncActionRailDom(reel.youtube_id);
      }
      state.commentsDraft = '';
      bridge.showToast('Comment posted to Reel & Feed Chat.');
    } catch (err) {
      bridge.showToast(err?.message || 'Unable to post comment right now.', true);
    } finally {
      state.commentsPosting = false;
      renderCommentsDrawer();
    }
  }

  function renderCommentsDrawer() {
    const slot = containerEl?.querySelector('#au-reel-comments-slot');
    if (!slot) return;
    if (!state.commentsOpen) {
      slot.innerHTML = '';
      return;
    }
    const reel = getCurrentReel();
    const isAuthed = Boolean(bridge.getSession()?.userId);

    const listHtml = state.commentsLoading
      ? `<div class="au-reel-comments-empty"><span class="au-reel-mini-spin"></span> Loading community discussion...</div>`
      : state.commentsList.length === 0
        ? `<div class="au-reel-comments-empty">No comments on this Reel yet. Start the discussion — messages sync directly with Feed Chat!</div>`
        : state.commentsList
            .map((c) => {
              const avKey =
                typeof bridge.normalizeAvatarCompositeKey === 'function'
                  ? bridge.normalizeAvatarCompositeKey(c.avatar_key, c.avatar_url, c.avatar_frame)
                  : c.avatar_key || 'avatar_1';
              const bodyHtml =
                typeof bridge.renderMentionHighlightedHtml === 'function'
                  ? bridge.renderMentionHighlightedHtml(c.content || '', [])
                  : esc(c.content || '');
              return `
                <div class="au-reel-comment-row">
                  ${bridge.renderAvatarCircle(avKey, c.username || 'Member', 32)}
                  <div class="au-reel-comment-body">
                    <div class="au-reel-comment-head">
                      <span class="au-reel-comment-user">${esc(c.username || 'Member')}</span>
                    </div>
                    <div class="au-reel-comment-text">${bodyHtml}</div>
                  </div>
                </div>
              `;
            })
            .join('');

    slot.innerHTML = `
      <div class="au-reel-comments-backdrop" data-reel-comments-close="1">
        <div class="au-reel-comments-sheet" role="dialog" aria-label="Reel comments" onclick="event.stopPropagation()">
          <div class="au-reel-comments-handle"></div>
          <div class="au-reel-comments-head">
            <div>
              <h4>Reel Discussion</h4>
              <span class="au-reel-comments-sub">${esc((reel?.title || 'Anime Reel').slice(0, 64))}</span>
            </div>
            <div class="au-reel-comments-head-actions">
              <button type="button" class="au-feed-btn-secondary au-btn-xs" data-reel-open-chat="1">Full Chat →</button>
              <button type="button" class="au-share-close-btn" data-reel-comments-close="1" aria-label="Close comments">✕</button>
            </div>
          </div>
          <div class="au-reel-comments-list">${listHtml}</div>
          <div class="au-reel-comments-composer">
            ${
              isAuthed
                ? `<input id="au-reel-comment-input" type="text" maxlength="500" placeholder="Add a comment on this Reel..." value="${esc(state.commentsDraft)}" />
                   <button type="button" class="au-feed-btn-primary au-btn-xs" data-reel-comment-send="1" ${state.commentsPosting ? 'disabled' : ''}>
                     ${state.commentsPosting ? '...' : 'Post'}
                   </button>`
                : `<div class="au-reel-comments-guest">Sign in to post comments synced with Feed Chat.</div>`
            }
          </div>
        </div>
      </div>
    `;

    if (typeof bridge.hydrateVisibleEmojiNodes === 'function') {
      bridge.hydrateVisibleEmojiNodes();
    }

    slot.querySelectorAll('[data-reel-comments-close]').forEach((el) => {
      el.onclick = () => closeCommentsDrawer();
    });
    const fullChatBtn = slot.querySelector('[data-reel-open-chat]');
    if (fullChatBtn) {
      fullChatBtn.onclick = () => {
        closeCommentsDrawer();
        pausePlayback();
        if (typeof onOpenFeedChat === 'function') onOpenFeedChat();
        else if (typeof onReturnToChat === 'function') onReturnToChat();
      };
    }
    const inp = slot.querySelector('#au-reel-comment-input');
    if (inp) {
      inp.oninput = () => {
        state.commentsDraft = inp.value;
      };
      inp.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submitReelComment();
        }
      };
      inp.focus();
    }
    const sendBtn = slot.querySelector('[data-reel-comment-send]');
    if (sendBtn) {
      sendBtn.onclick = () => submitReelComment();
    }
  }

  function renderSpeedPopoverHtml() {
    if (!state.speedMenuOpen) return '';
    const rates = state.availableRates.length > 0 ? state.availableRates : [1];
    const hasChoices = rates.length > 1;
    return `
      <div class="au-reel-speed-popover" role="menu" aria-label="Playback speed">
        <div class="au-reel-speed-head">Speed</div>
        ${
          hasChoices
            ? `<div class="au-reel-speed-list">
                ${rates
                  .map(
                    (r) => `
                  <button type="button" class="au-reel-speed-opt ${state.playbackRate === r ? 'active' : ''}" data-reel-rate="${r}">
                    <span>${r === 1 ? '1× Normal' : `${r}×`}</span>
                    ${state.playbackRate === r ? '<span>✓</span>' : ''}
                  </button>`
                  )
                  .join('')}
              </div>`
            : `<div class="au-reel-speed-unavail">Speed selection is unavailable on this embed.</div>`
        }
      </div>
    `;
  }

  function syncSpeedPopoverDom() {
    const activeSlide = containerEl?.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
    const wrap = activeSlide?.querySelector('.au-reel-speed-wrap');
    if (!wrap) return;
    const oldPop = wrap.querySelector('.au-reel-speed-popover');
    if (oldPop) oldPop.remove();
    if (state.speedMenuOpen) {
      wrap.insertAdjacentHTML('beforeend', renderSpeedPopoverHtml());
      wrap.querySelectorAll('[data-reel-rate]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const r = Number(btn.getAttribute('data-reel-rate') || 1);
          state.speedMenuOpen = false;
          applyPlaybackRate(r);
          syncSpeedPopoverDom();
        };
      });
    }
  }

  function syncControlsDom() {
    if (!containerEl) return;
    const activeSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
    if (!activeSlide) return;

    activeSlide.classList.toggle('is-playing-live', state.isPlaying && state.playerReady);

    const flashEl = activeSlide.querySelector('.au-reel-center-flash');
    if (flashEl) {
      flashEl.classList.toggle('visible', Boolean(state.centerFlashIcon));
      if (state.centerFlashIcon === 'pause') {
        flashEl.innerHTML = `<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>`;
      } else if (state.centerFlashIcon === 'play') {
        flashEl.innerHTML = `<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>`;
      }
    }

    const autoplayCta = activeSlide.querySelector('.au-reel-tap-play-cta');
    if (autoplayCta) {
      autoplayCta.classList.toggle('visible', Boolean(state.autoplayBlocked && !state.isPlaying));
    }

    const muteBtn = activeSlide.querySelector('[data-reel-action="toggle-mute"]');
    if (muteBtn) {
      muteBtn.setAttribute('aria-label', state.isMuted ? 'Unmute' : 'Mute');
      muteBtn.classList.toggle('is-active', !state.isMuted);
      muteBtn.innerHTML = state.isMuted
        ? `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
        : `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
    }

    const speedBtn = activeSlide.querySelector('[data-reel-action="toggle-speed"]');
    if (speedBtn) {
      speedBtn.textContent = `${state.playbackRate}×`;
      speedBtn.classList.toggle('is-active', state.playbackRate !== 1);
    }

    const boostBadge = activeSlide.querySelector('.au-reel-boost-badge');
    if (boostBadge) {
      boostBadge.classList.toggle('visible', state.longPressActive);
      boostBadge.textContent = `${state.playbackRate}× Speed`;
    }

    const loader = activeSlide.querySelector('.au-reel-buffer-pill');
    if (loader) {
      const reel = getCurrentReel();
      loader.classList.toggle('visible', state.playerBuffering && !state.unavailableMap.has(reel?.youtube_id));
    }

    const counterEl = containerEl.querySelector('.au-reel-counter');
    if (counterEl) {
      counterEl.textContent = `${state.currentIndex + 1} / ${state.reels.length}${state.hasMore ? '+' : ''}`;
    }
    const prevBtn = containerEl.querySelector('[data-reel-action="prev"]');
    if (prevBtn) prevBtn.disabled = state.currentIndex <= 0;
    const nextBtn = containerEl.querySelector('[data-reel-action="next"]');
    if (nextBtn) nextBtn.disabled = state.currentIndex >= state.reels.length - 1 && !state.hasMore;

    updateProgressDomInPlace();
  }

  async function mountActivePlayer() {
    if (!state.active || !containerEl) return;
    const reel = getCurrentReel();
    if (!reel || !isValidYouTubeId(reel.youtube_id) || state.unavailableMap.has(reel.youtube_id)) {
      destroyPlayer();
      return;
    }

    const activeSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
    if (!activeSlide) return;
    const hostEl = activeSlide.querySelector('.au-reel-yt-host');
    if (!hostEl) return;

    // Preserve active running iframe on the exact same active slide & video
    if (
      state.player &&
      state.playerReady &&
      state.playerMountedVideoId === reel.youtube_id &&
      hostEl.querySelector('iframe')
    ) {
      try {
        if (state.isMuted) state.player.mute();
        else state.player.unMute();
        const ps = state.player.getPlayerState?.();
        if (ps !== 1 && ps !== 3) state.player.playVideo();
      } catch (_) {}
      startProgressLoop();
      syncControlsDom();
      return;
    }

    // Strict single-player rule: destroy previous slide's player cleanly
    destroyPlayer();
    state.playerBuffering = true;
    state.playerMountedVideoId = reel.youtube_id;
    state.duration = Number(reel.duration_seconds || 0);
    state.playbackRate = 1;
    state.speedMenuOpen = false;
    syncControlsDom();

    try {
      const YT = await loadYouTubeIframeApi();
      if (!state.active || !containerEl) return;
      const cur = getCurrentReel();
      if (!cur || cur.youtube_id !== reel.youtube_id) return;

      const curSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
      const targetHost = curSlide?.querySelector('.au-reel-yt-host');
      if (!targetHost) return;

      const playerDomId = `au-reel-yt-inner-${state.currentIndex}-${reel.youtube_id}`;
      targetHost.innerHTML = `<div id="${playerDomId}"></div>`;

      const origin = window.location?.origin && window.location.origin.startsWith('http')
        ? window.location.origin
        : undefined;

      state.player = new YT.Player(playerDomId, {
        videoId: reel.youtube_id,
        width: '100%',
        height: '100%',
        host: 'https://www.youtube.com',
        playerVars: {
          autoplay: 1,
          playsinline: 1,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          fs: 0,
          iv_load_policy: 3,
          disablekb: 1,
          loop: 1,
          playlist: reel.youtube_id,
          enablejsapi: 1,
          ...(origin ? { origin } : {})
        },
        events: {
          onReady: (ev) => {
            if (!state.active || getCurrentReel()?.youtube_id !== reel.youtube_id) {
              try { ev.target.pauseVideo(); } catch (_) {}
              return;
            }
            state.playerReady = true;
            state.playerBuffering = false;
            try {
              if (state.isMuted) ev.target.mute();
              else ev.target.unMute();
              ev.target.playVideo();
            } catch (_) {}

            // Autoplay safeguard for browsers/WebViews blocking unmuted autoplay:
            clearAutoplayWatch();
            autoplayWatchTimer = setTimeout(() => {
              if (!state.active || !state.player || getCurrentReel()?.youtube_id !== reel.youtube_id) return;
              try {
                const ps = state.player.getPlayerState?.();
                if (ps !== 1 && ps !== 3) {
                  if (!state.isMuted) {
                    persistMute(true);
                    state.player.mute();
                    state.player.playVideo();
                    setTimeout(() => {
                      if (!state.isPlaying) {
                        state.autoplayBlocked = true;
                        syncControlsDom();
                      }
                    }, 700);
                  } else {
                    state.autoplayBlocked = true;
                    syncControlsDom();
                  }
                }
              } catch (_) {}
            }, 950);

            refreshAvailableRates();
            startProgressLoop();
            syncControlsDom();
          },
          onStateChange: (ev) => {
            const code = ev.data;
            // 1 = PLAYING, 2 = PAUSED, 3 = BUFFERING, 0 = ENDED
            if (code === 1) {
              clearAutoplayWatch();
              state.isPlaying = true;
              state.playerBuffering = false;
              state.autoplayBlocked = false;
              refreshAvailableRates();
              startProgressLoop();
            } else if (code === 2) {
              state.isPlaying = false;
              state.playerBuffering = false;
            } else if (code === 3) {
              state.playerBuffering = true;
            } else if (code === 0) {
              try {
                ev.target.seekTo(0, true);
                ev.target.playVideo();
              } catch (_) {}
            }
            syncControlsDom();
          },
          onPlaybackRateChange: (ev) => {
            if (typeof ev.data === 'number' && ev.data > 0) {
              state.playbackRate = ev.data;
              syncControlsDom();
            }
          },
          onError: (ev) => {
            const errCode = Number(ev.data || 0);
            const failedReel = getCurrentReel();
            const reason =
              errCode === 101 || errCode === 150
                ? 'Embedding was disabled by the video owner (YouTube restriction).'
                : errCode === 100
                  ? 'This video was removed or set to private on YouTube.'
                  : errCode === 2
                    ? 'Invalid YouTube video ID.'
                    : 'This video cannot be played in the embedded player right now.';
            logWarn('youtube_player_error', `${failedReel?.youtube_id || ''} code=${errCode} ${reason}`);
            if (failedReel?.youtube_id) {
              state.unavailableMap.set(failedReel.youtube_id, reason);
              if (bridge.getSession()?.accessToken) {
                bridge.supabaseRequest('/rest/v1/rpc/mark_feed_reel_unavailable', 'POST', {
                  p_youtube_id: failedReel.youtube_id
                }).catch(() => {});
              }
            }
            destroyPlayer();
            render();
          }
        }
      });
    } catch (err) {
      logWarn('youtube_api_init_failed', err?.message || err);
      state.playerBuffering = false;
      state.initStatus = typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'playback_error';
      state.error = err?.message || 'Unable to initialize YouTube player.';
      if (state.reels.length === 0) render();
      else bridge.showToast(state.error, true);
    }
  }

  async function runDiscovery({ force = false, category = state.category, queriesPerRun = null } = {}) {
    if (state.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      state.offline = true;
      state.initStatus = 'offline';
      state.error = 'Network unavailable. Reconnect to discover anime Reels.';
      return { ok: false, initStatus: 'offline', upserted: 0 };
    }

    try {
      const payload = {
        force: Boolean(force),
        category: category || 'all'
      };
      if (queriesPerRun) payload.queriesPerRun = queriesPerRun;

      const data = await boundedSupabaseRequest('/functions/v1/feed-reels-discovery', 'POST', payload, 12000);
      logDebug('edge_discovery_response', `ok=${Boolean(data?.ok)} upserted=${data?.verified_upserted || 0}`);

      if (data?.quota_exhausted && Number(data?.verified_upserted || 0) === 0) {
        return {
          ok: false,
          initStatus: 'quota_exceeded',
          error: data.error || 'YouTube Data API quota exceeded. Please try again later.',
          upserted: 0,
          data
        };
      }
      if (data?.skipped || data?.ok === false) {
        const cls = classifyDiscoveryFailure(new Error(data.reason || data.error || 'Discovery unavailable.'));
        return {
          ok: false,
          initStatus: cls.initStatus,
          error: data.reason || data.error || cls.error,
          upserted: Number(data?.verified_upserted || 0),
          data
        };
      }
      return {
        ok: true,
        upserted: Number(data?.verified_upserted || 0),
        code: data?.code || data?.status || 'synced',
        data
      };
    } catch (err) {
      const cls = classifyDiscoveryFailure(err);
      logDebug('edge_discovery_fallback', cls.error);
      return {
        ok: false,
        initStatus: cls.initStatus,
        error: cls.error,
        upserted: 0
      };
    }
  }

  async function tryPublicFallbackDiscovery(catKey, page = 1) {
    if (bridge.disablePublicDiscovery === true) return { ok: false, items: [], hasMore: false };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, items: [], hasMore: false };
    }
    const seen = new Set(state.reels.map((r) => r.youtube_id));
    const pub =
      typeof bridge.discoverPublicReels === 'function'
        ? await bridge.discoverPublicReels(catKey, page, seen, state.unavailableMap)
        : await discoverPublicAnimeReels(catKey, page, seen, state.unavailableMap);
    logDebug('public_discovery', `cat=${catKey} page=${page} count=${pub?.items?.length || 0}`);
    return pub || { ok: false, items: [], hasMore: false };
  }

  async function fetchReelsPage(reset = false, opts = {}) {
    const manualRetry = Boolean(opts.manualRetry);
    const catKey = state.category || 'all';

    // Saved category loads directly from saved items
    if (catKey === 'saved') {
      state.loading = false;
      state.loadingMore = false;
      state.hasMore = false;
      state.error = '';
      state.reels = Array.from(state.savedMap.values()).filter((r) => isValidYouTubeId(r?.youtube_id));
      state.currentIndex = 0;
      state.initStatus = state.reels.length > 0 ? 'ready' : 'empty_saved';
      render();
      if (state.active && state.reels.length > 0) mountActivePlayer();
      return;
    }

    if (reset) {
      state.loading = true;
      state.initStatus = state.offline ? 'offline' : 'initializing';
      state.error = '';
      state.hasMore = true;

      if (!manualRetry) {
        const cached = readCachedReels(catKey);
        if (cached && cached.items.length > 0 && state.reels.length === 0) {
          state.reels = cached.items;
          state.hasMore = cached.hasMore;
          if (cached.sourceMode) sourceModeByCat.set(catKey, cached.sourceMode);
          state.initStatus = 'ready';
          state.loading = false;
          render();
          mountActivePlayer();
          prewarmNearbyReels(false);
        } else {
          render();
        }
      } else {
        discoveryAttemptedByCat.delete(catKey);
        sourceModeByCat.delete(catKey);
        publicPageByCat.delete(catKey);
        render();
      }
    } else {
      if (state.loadingMore || !state.hasMore) return;
      state.loadingMore = true;
    }

    let appendedNewSlides = false;

    try {
      if (!reset && sourceModeByCat.get(catKey) === 'public') {
        const nextPage = (publicPageByCat.get(catKey) || 1) + 1;
        const pub = await tryPublicFallbackDiscovery(catKey, nextPage);
        publicPageByCat.set(catKey, nextPage);
        const seen = new Set(state.reels.map((r) => r.youtube_id));
        const newItems = [];
        for (const item of pub.items || []) {
          if (isValidYouTubeId(item?.youtube_id) && !seen.has(item.youtube_id)) {
            seen.add(item.youtube_id);
            state.reels.push(item);
            newItems.push(item);
          }
        }
        appendedNewSlides = newItems.length > 0;
        state.hasMore = Boolean(pub.hasMore) && appendedNewSlides;
        writeCachedReels(catKey, state.reels, state.hasMore, 'public');
        if (appendedNewSlides) syncEngagementCounts(newItems);
        return;
      }

      if (reset) {
        state.initStatus = state.offline ? 'offline' : 'loading_videos';
      }

      const offset = reset ? 0 : state.reels.length;
      const res = await boundedSupabaseRequest(
        '/rest/v1/rpc/get_feed_reels_page',
        'POST',
        {
          p_limit: 12,
          p_offset: offset,
          p_category: catKey === 'all' ? null : catKey
        },
        10000
      );

      const incoming = Array.isArray(res?.items) ? res.items.filter((r) => isValidYouTubeId(r?.youtube_id)) : [];
      if (typeof res?.pool_total === 'number') {
        state.poolTotal = Math.max(0, Number(res.pool_total));
      }

      const newlyAdded = [];
      if (reset) {
        const seen = new Set();
        state.reels = incoming.filter((item) => {
          if (seen.has(item.youtube_id)) return false;
          seen.add(item.youtube_id);
          return true;
        });
        state.currentIndex = 0;
        newlyAdded.push(...state.reels);
      } else {
        const seen = new Set(state.reels.map((r) => r.youtube_id));
        for (const item of incoming) {
          if (!seen.has(item.youtube_id)) {
            seen.add(item.youtube_id);
            state.reels.push(item);
            newlyAdded.push(item);
          }
        }
        appendedNewSlides = newlyAdded.length > 0;
      }
      state.hasMore = reset ? Boolean(res?.has_more) : Boolean(res?.has_more) && appendedNewSlides;
      state.error = '';

      if (state.reels.length > 0) {
        sourceModeByCat.set(catKey, 'supabase');
        state.initStatus = 'ready';
        writeCachedReels(catKey, state.reels, state.hasMore, 'supabase');
        syncEngagementCounts(newlyAdded);
      } else {
        const shouldDiscover = manualRetry || !discoveryAttemptedByCat.has(catKey);
        let disc = { ok: false, initStatus: 'init_failed', error: '', upserted: 0 };
        if (shouldDiscover) {
          discoveryAttemptedByCat.add(catKey);
          state.loading = true;
          state.initStatus = 'loading_videos';
          render();

          disc = await runDiscovery({
            force: manualRetry,
            category: catKey,
            queriesPerRun: catKey === 'all' ? 8 : 4
          });

          if (disc.ok && disc.upserted > 0) {
            const refreshed = await boundedSupabaseRequest(
              '/rest/v1/rpc/get_feed_reels_page',
              'POST',
              {
                p_limit: 12,
                p_offset: 0,
                p_category: catKey === 'all' ? null : catKey
              },
              10000
            );
            const freshItems = Array.isArray(refreshed?.items)
              ? refreshed.items.filter((r) => isValidYouTubeId(r?.youtube_id))
              : [];
            if (typeof refreshed?.pool_total === 'number') {
              state.poolTotal = Math.max(0, Number(refreshed.pool_total));
            }
            state.reels = freshItems;
            state.currentIndex = 0;
            state.hasMore = Boolean(refreshed?.has_more);
            if (freshItems.length > 0) {
              sourceModeByCat.set(catKey, 'supabase');
              state.initStatus = 'ready';
              writeCachedReels(catKey, freshItems, state.hasMore, 'supabase');
              syncEngagementCounts(freshItems);
            }
          }
        }

        if (state.reels.length === 0) {
          const pub = await tryPublicFallbackDiscovery(catKey, 1);
          if (pub.ok && Array.isArray(pub.items) && pub.items.length > 0) {
            sourceModeByCat.set(catKey, 'public');
            publicPageByCat.set(catKey, 1);
            state.reels = pub.items;
            state.currentIndex = 0;
            state.hasMore = Boolean(pub.hasMore);
            state.initStatus = 'ready';
            state.error = '';
            writeCachedReels(catKey, pub.items, state.hasMore, 'public');
            syncEngagementCounts(pub.items);
          } else if (shouldDiscover && !disc.ok) {
            state.initStatus = disc.initStatus || 'init_failed';
            state.error = disc.error || 'Reels discovery failed.';
          } else {
            state.initStatus =
              state.category !== 'all' && Number(state.poolTotal || 0) > 0
                ? 'empty_category'
                : 'empty_pool';
          }
        }
      }
    } catch (err) {
      logWarn('fetch_reels_error', err?.message || err);
      if (reset && state.reels.length === 0) {
        const pub = await tryPublicFallbackDiscovery(catKey, 1);
        if (pub.ok && Array.isArray(pub.items) && pub.items.length > 0) {
          sourceModeByCat.set(catKey, 'public');
          publicPageByCat.set(catKey, 1);
          state.reels = pub.items;
          state.currentIndex = 0;
          state.hasMore = Boolean(pub.hasMore);
          state.initStatus = 'ready';
          state.error = '';
          writeCachedReels(catKey, pub.items, state.hasMore, 'public');
          syncEngagementCounts(pub.items);
        } else {
          const cls = classifyDiscoveryFailure(err);
          state.initStatus = cls.initStatus;
          state.error = cls.error;
        }
      }
    } finally {
      state.loading = false;
      state.loadingMore = false;
      if (reset || state.reels.length === 0) {
        render();
        if (state.active && state.reels.length > 0) {
          mountActivePlayer();
          prewarmNearbyReels(false);
        }
      } else if (appendedNewSlides) {
        appendNewSlidesInPlace();
        syncControlsDom();
        prewarmNearbyReels(false);
      }
    }
  }

  async function triggerAdminDiscoverySync() {
    if (state.syncingAdmin) return;
    const token = bridge.getSession()?.accessToken;
    if (!token) {
      bridge.showToast('Sign in as an admin to run Reels sync.', true);
      return;
    }
    state.syncingAdmin = true;
    render();
    try {
      const disc = await runDiscovery({
        force: true,
        category: state.category || 'all',
        queriesPerRun: 8
      });
      if (!disc.ok) {
        if (state.reels.length === 0) {
          state.initStatus = disc.initStatus || 'init_failed';
          state.error = disc.error || 'Discovery sync failed.';
        }
        bridge.showToast(disc.error || 'Discovery sync failed.', true);
      } else {
        bridge.showToast(`Synced ${disc.upserted} fresh verified reels.`);
        discoveryAttemptedByCat.delete(state.category || 'all');
        await fetchReelsPage(true);
      }
    } finally {
      state.syncingAdmin = false;
      render();
    }
  }

  function activateSlide(nextIdx, { scroll = true } = {}) {
    if (!state.reels.length) return;
    const bounded = Math.max(0, Math.min(state.reels.length - 1, nextIdx));
    const changed = bounded !== state.currentIndex;

    if (changed) {
      endLongPressBoost(false);
      state.speedMenuOpen = false;
      state.autoplayBlocked = false;
      state.currentIndex = bounded;
      destroyPlayer();
    }

    if (scroll && containerEl) {
      const viewport = containerEl.querySelector('.au-reels-scroll-viewport');
      const targetSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${bounded}"]`);
      programmaticScrollLockUntil = Date.now() + 450;
      if (viewport && targetSlide) {
        const topTarget = targetSlide.offsetTop || bounded * (viewport.clientHeight || 0);
        if (typeof viewport.scrollTo === 'function') {
          try {
            viewport.scrollTo({ top: topTarget, behavior: 'smooth' });
          } catch (_) {
            viewport.scrollTop = topTarget;
          }
        } else {
          viewport.scrollTop = topTarget;
        }
      }
    }

    refreshSlideVisualClasses();
    mountActivePlayer();
    prewarmNearbyReels();
  }

  function navigateReel(delta) {
    if (!state.reels.length) return;
    const nextIdx = state.currentIndex + delta;
    if (nextIdx < 0) return;
    if (nextIdx >= state.reels.length) {
      if (state.hasMore && !state.loadingMore) {
        fetchReelsPage(false);
        bridge.showToast('Loading more reels...');
      }
      return;
    }
    activateSlide(nextIdx, { scroll: true });
  }

  function refreshSlideVisualClasses() {
    if (!containerEl) return;
    containerEl.querySelectorAll('.au-reel-slide').forEach((slideEl) => {
      const idx = Number(slideEl.getAttribute('data-slide-idx'));
      const isCurrent = idx === state.currentIndex;
      const isNear = Math.abs(idx - state.currentIndex) <= 1;
      slideEl.classList.toggle('is-active-slide', isCurrent);
      slideEl.classList.toggle('is-nearby-slide', isNear);
    });
    syncControlsDom();
  }

  function openSpecificReel(reelMeta, fromChat = false) {
    if (!reelMeta || !isValidYouTubeId(reelMeta.youtube_id)) {
      bridge.showToast('This shared reel reference is invalid or unavailable.', true);
      return;
    }
    const ytId = String(reelMeta.youtube_id).trim();
    state.returnToChatOnBack = Boolean(fromChat);
    state.unavailableMap.delete(ytId);

    if (state.category === 'saved') {
      state.category = 'all';
    }

    const existingIdx = state.reels.findIndex((r) => r.youtube_id === ytId);
    if (existingIdx >= 0) {
      state.currentIndex = existingIdx;
    } else {
      const normalized = {
        id: reelMeta.id || `shared-${ytId}`,
        youtube_id: ytId,
        title: String(reelMeta.title || 'Shared Anime Reel').slice(0, 200),
        description: String(reelMeta.description || '').slice(0, 260),
        channel_title: String(reelMeta.channel_title || 'YouTube').slice(0, 120),
        thumbnail_url: reelMeta.thumbnail_url || buildYouTubeThumbnailUrl(ytId),
        category: reelMeta.category || 'anime_edit',
        language: reelMeta.language || 'en',
        duration_seconds: Number(reelMeta.duration_seconds || 0) || null,
        video_width: Number(reelMeta.video_width || 16),
        video_height: Number(reelMeta.video_height || 9),
        is_vertical: Boolean(reelMeta.is_vertical)
      };
      state.reels.unshift(normalized);
      state.currentIndex = 0;
    }
    state.initStatus = 'ready';
    state.speedMenuOpen = false;
    render();
    if (state.active) {
      mountActivePlayer();
      prewarmNearbyReels();
    }
  }

  function buildSlideHtml(reel, idx) {
    const ytId = reel.youtube_id;
    const ytWatchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(ytId)}`;
    const activeCatLabel = CATEGORY_LABELS[reel.category] || 'Anime Edit';
    const thumbUrl = sanitizeReelThumbUrl(reel.thumbnail_url, ytId);
    const unavailableReason = state.unavailableMap.get(ytId);
    const isActive = idx === state.currentIndex;
    const isNear = Math.abs(idx - state.currentIndex) <= 1;
    const landscape = isSlideLandscape(reel);
    const pct = isActive && state.duration > 0 ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100)) : 0;

    const channelName = reel.channel_title || 'YouTube';
    const handle = buildHandleFromChannel(channelName);
    const [palBg, palFg] = channelAvatarPalette(channelName);
    const initial = String(channelName.replace(/^@/, '')[0] || 'A').toUpperCase();

    const isLiked = state.likedSet.has(ytId);
    const likeCount = Math.max(0, Number(state.likeCounts[ytId] || (isLiked ? 1 : 0)));
    const isSaved = state.savedMap.has(ytId);
    const commentCount = Number(state.commentCounts[ytId] || 0);
    const expanded = state.expandedCaptions.has(ytId);
    const hasDesc = Boolean(reel.description && reel.description.trim().length > 0);

    return `
      <article class="au-reel-slide ${isActive ? 'is-active-slide' : ''} ${isNear ? 'is-nearby-slide' : ''}" data-slide-idx="${idx}" data-youtube-id="${esc(ytId)}">
        <div class="au-reel-slide-card">
          <!-- Ambient blurred anime backdrop eliminates black pillarbox/letterbox gaps -->
          <div class="au-reel-ambient-bg" style="background-image:url('${esc(thumbUrl)}');"></div>

          <!-- Preloaded crisp thumbnail poster (visible until active player begins playback) -->
          <img
            class="au-reel-poster-img ${landscape && state.fitMode === 'fit' ? 'is-fit' : 'is-cover'}"
            src="${esc(thumbUrl)}"
            alt="${esc(reel.title || 'Anime Reel')}"
            loading="${isNear ? 'eager' : 'lazy'}"
          />

          <!-- Strict 9:16 or Landscape-Adapted Video Media Stage -->
          <div class="au-reel-media-stage ${landscape ? 'is-landscape' : 'is-vertical'} ${state.fitMode === 'fill' ? 'is-fill-mode' : 'is-fit-mode'}">
            ${
              unavailableReason
                ? `<div class="au-reel-unavail-overlay" data-init-status="video_unavailable">
                     <div class="au-reel-empty-icon">🎬</div>
                     <h4>Video Unavailable</h4>
                     <p>${esc(unavailableReason)}</p>
                     <div class="au-reel-empty-actions">
                       <button type="button" class="au-feed-btn-primary" data-reel-action="next">Next Reel ↓</button>
                       <a class="au-feed-btn-secondary" href="${ytWatchUrl}" target="_blank" rel="noopener noreferrer">Open on YouTube</a>
                     </div>
                   </div>`
                : `<div class="au-reel-yt-host"></div>`
            }
          </div>

          <!-- Transparent Tap / Double-Tap / Long-Press Gesture Layer -->
          ${
            !unavailableReason
              ? `<div class="au-reel-gesture-layer" data-reel-gesture="1" role="button" tabindex="0" aria-label="Tap to play or pause, double tap to like, hold for 2x speed"></div>`
              : ''
          }

          <!-- Center Play/Pause Flash & Autoplay Fallback Pill -->
          <div class="au-reel-center-flash" aria-hidden="true"></div>
          <button type="button" class="au-reel-tap-play-cta ${isActive && state.autoplayBlocked && !state.isPlaying ? 'visible' : ''}" data-reel-action="toggle-play" aria-label="Play reel">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>
            <span>Tap to Play</span>
          </button>

          <!-- Minimal Top Overlay Pills -->
          <div class="au-reel-top-overlay">
            <div class="au-reel-top-left">
              ${
                state.returnToChatOnBack
                  ? `<button type="button" class="au-reel-pill-btn au-reel-back-pill" data-reel-action="back-to-chat">← Chat</button>`
                  : ''
              }
              <span class="au-reel-cat-badge">${esc(activeCatLabel)}</span>
            </div>
            <div class="au-reel-top-center">
              <div class="au-reel-boost-badge ${isActive && state.longPressActive ? 'visible' : ''}">${state.playbackRate}× Speed</div>
              <div class="au-reel-buffer-pill ${isActive && state.playerBuffering && !unavailableReason ? 'visible' : ''}">
                <span class="au-reel-mini-spin"></span> Loading...
              </div>
            </div>
            <div class="au-reel-top-right">
              ${
                landscape && !unavailableReason
                  ? `<button type="button" class="au-reel-pill-btn" data-reel-action="toggle-fit" title="${state.fitMode === 'fill' ? 'Switch to 16:9 Cinema Fit' : 'Fill 9:16 frame'}">
                       ${state.fitMode === 'fill' ? '⤡ Fit' : '⤢ Fill'}
                     </button>`
                  : ''
              }
              <a class="au-reel-source-link" href="${ytWatchUrl}" target="_blank" rel="noopener noreferrer" title="Open on YouTube">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z"/></svg>
                <span>YouTube</span>
              </a>
            </div>
          </div>

          <!-- Immersive Bottom Scrim HUD: Creator + Caption/Description + Right Action Rail -->
          <div class="au-reel-hud-bottom">
            <div class="au-reel-hud-meta">
              <div class="au-reel-creator-row">
                <span class="au-reel-creator-avatar" style="background:${palBg};color:${palFg};" aria-hidden="true">${esc(initial)}</span>
                <span class="au-reel-creator-handle">${esc(handle)}</span>
              </div>

              <div class="au-reel-caption-wrap ${expanded ? 'is-expanded' : ''}">
                <h3 class="au-reel-title">${esc(reel.title || 'Anime Edit')}</h3>
                ${hasDesc ? `<p class="au-reel-desc">${esc(reel.description)}</p>` : ''}
                ${
                  hasDesc || String(reel.title || '').length > 68
                    ? `<button type="button" class="au-reel-more-btn" data-reel-action="toggle-caption">${expanded ? 'less' : 'more'}</button>`
                    : ''
                }
              </div>

              <div class="au-reel-audio-strip">
                <span class="au-reel-audio-note">♪</span>
                <span class="au-reel-audio-label">Original Audio · ${esc(channelName)}</span>
                <span class="au-reel-time-readout tabular-num">${formatDurationClock(isActive ? state.currentTime : 0)} / ${formatDurationClock((isActive && state.duration) || reel.duration_seconds || 0)}</span>
              </div>
            </div>

            <!-- Right Vertical Reels Action Rail -->
            <div class="au-reel-action-rail">
              <button type="button" class="au-reel-rail-btn ${isLiked ? 'is-active' : ''}" data-reel-action="like" aria-label="Like reel" aria-pressed="${isLiked}">
                <span class="au-reel-rail-icon">
                  <svg viewBox="0 0 24 24" width="23" height="23" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </span>
                <span class="au-reel-rail-count">${likeCount > 0 ? formatCompactCount(likeCount) : 'Like'}</span>
              </button>

              <button type="button" class="au-reel-rail-btn" data-reel-action="comment" aria-label="Comments & chat">
                <span class="au-reel-rail-icon">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                </span>
                <span class="au-reel-rail-count">${commentCount > 0 ? formatCompactCount(commentCount) : 'Chat'}</span>
              </button>

              <button type="button" class="au-reel-rail-btn ${isSaved ? 'is-active' : ''}" data-reel-action="save" aria-label="Save reel" aria-pressed="${isSaved}">
                <span class="au-reel-rail-icon">
                  <svg viewBox="0 0 24 24" width="21" height="21" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                </span>
                <span class="au-reel-rail-count">${isSaved ? 'Saved' : 'Save'}</span>
              </button>

              <button type="button" class="au-reel-rail-btn" data-reel-action="share" aria-label="Share reel to Feed Chat">
                <span class="au-reel-rail-icon">
                  <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                </span>
                <span class="au-reel-rail-count">Share</span>
              </button>

              <button type="button" class="au-reel-rail-btn ${!state.isMuted ? 'is-active' : ''}" data-reel-action="toggle-mute" aria-label="${state.isMuted ? 'Unmute' : 'Mute'}" title="Mute / Unmute (M)">
                <span class="au-reel-rail-icon">
                  ${
                    state.isMuted
                      ? `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
                      : `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
                  }
                </span>
              </button>

              <div class="au-reel-speed-wrap">
                <button type="button" class="au-reel-rail-btn au-reel-speed-btn ${state.playbackRate !== 1 ? 'is-active' : ''}" data-reel-action="toggle-speed" aria-label="Playback speed" title="Speed">
                  ${state.playbackRate}×
                </button>
                ${isActive ? renderSpeedPopoverHtml() : ''}
              </div>
            </div>
          </div>

          <!-- Flush Integrated Bottom Edge Progress & Seek Bar -->
          <div class="au-reel-progress-wrap" data-reel-seekbar="1" role="slider" aria-label="Seek video" tabindex="0">
            <div class="au-reel-progress-track">
              <div class="au-reel-progress-fill" style="width:${pct.toFixed(2)}%;"></div>
              <div class="au-reel-progress-thumb" style="left:${pct.toFixed(2)}%;"></div>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function appendNewSlidesInPlace() {
    if (!containerEl) return;
    const viewport = containerEl.querySelector('.au-reels-scroll-viewport');
    if (!viewport) return;
    const existingCount = viewport.querySelectorAll('.au-reel-slide').length;
    if (existingCount >= state.reels.length) return;
    const fragHtml = state.reels
      .slice(existingCount)
      .map((reel, relIdx) => buildSlideHtml(reel, existingCount + relIdx))
      .join('');
    viewport.insertAdjacentHTML('beforeend', fragHtml);
    bindSlideEvents(viewport);
    observeSlides(viewport);
  }

  function observeSlides(viewport) {
    if (slideObserver) {
      try { slideObserver.disconnect(); } catch (_) {}
      slideObserver = null;
    }
    if (typeof IntersectionObserver !== 'function' || !viewport) return;
    slideObserver = new IntersectionObserver(
      (entries) => {
        if (Date.now() < programmaticScrollLockUntil) return;
        let bestEntry = null;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            if (!bestEntry || entry.intersectionRatio > bestEntry.intersectionRatio) {
              bestEntry = entry;
            }
          }
        }
        if (bestEntry) {
          const idx = Number(bestEntry.target.getAttribute('data-slide-idx'));
          if (!Number.isNaN(idx) && idx !== state.currentIndex) {
            activateSlide(idx, { scroll: false });
          }
        }
      },
      { root: viewport, threshold: [0.6, 0.85] }
    );
    viewport.querySelectorAll('.au-reel-slide').forEach((s) => slideObserver.observe(s));
  }

  function bindSlideEvents(scopeEl) {
    if (!scopeEl) return;

    scopeEl.querySelectorAll('[data-reel-action]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const slide = btn.closest('.au-reel-slide');
        const idx = slide ? Number(slide.getAttribute('data-slide-idx')) : state.currentIndex;
        const targetReel = state.reels[idx] || getCurrentReel();
        const act = btn.getAttribute('data-reel-action');
        if (act === 'toggle-play') togglePlayPause();
        else if (act === 'toggle-mute') toggleMute();
        else if (act === 'toggle-fit') toggleFitMode();
        else if (act === 'toggle-caption') {
          if (targetReel?.youtube_id) {
            if (state.expandedCaptions.has(targetReel.youtube_id)) state.expandedCaptions.delete(targetReel.youtube_id);
            else state.expandedCaptions.add(targetReel.youtube_id);
            const cap = slide?.querySelector('.au-reel-caption-wrap');
            if (cap) {
              const exp = state.expandedCaptions.has(targetReel.youtube_id);
              cap.classList.toggle('is-expanded', exp);
              btn.textContent = exp ? 'less' : 'more';
            }
          }
        } else if (act === 'like') toggleLike(targetReel, false);
        else if (act === 'save') toggleSave(targetReel);
        else if (act === 'comment') openCommentsDrawer(targetReel);
        else if (act === 'toggle-speed') {
          refreshAvailableRates();
          state.speedMenuOpen = !state.speedMenuOpen;
          syncSpeedPopoverDom();
        } else if (act === 'prev') navigateReel(-1);
        else if (act === 'next') navigateReel(1);
        else if (act === 'retry') fetchReelsPage(true, { manualRetry: true });
        else if (act === 'reset-cat') {
          state.category = 'all';
          state.reels = [];
          state.currentIndex = 0;
          destroyPlayer();
          fetchReelsPage(true);
        } else if (act === 'admin-sync') triggerAdminDiscoverySync();
        else if (act === 'back-to-chat') {
          state.returnToChatOnBack = false;
          if (typeof onReturnToChat === 'function') onReturnToChat();
        } else if (act === 'share') {
          if (targetReel && typeof onShareRequest === 'function') {
            pausePlayback();
            onShareRequest(targetReel);
          }
        }
      };
    });

    scopeEl.querySelectorAll('[data-reel-gesture="1"]').forEach((layer) => {
      if (layer.dataset.bound === '1') return;
      layer.dataset.bound = '1';

      let moved = false;
      layer.addEventListener('pointerdown', (e) => {
        moved = false;
        longPressStartX = e.clientX || 0;
        longPressStartY = e.clientY || 0;
        if (longPressTimer) clearTimeout(longPressTimer);
        longPressTimer = setTimeout(() => {
          beginLongPressBoost();
        }, 200);
      });

      layer.addEventListener('pointermove', (e) => {
        const dx = Math.abs((e.clientX || 0) - longPressStartX);
        const dy = Math.abs((e.clientY || 0) - longPressStartY);
        if (dx > 10 || dy > 10) {
          moved = true;
          if (longPressTimer) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
          }
        }
      });

      const stopPtr = () => {
        if (state.longPressActive) {
          endLongPressBoost(true);
          moved = true;
        } else if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      };

      layer.addEventListener('pointerup', (e) => {
        const wasLongPress = state.longPressActive;
        stopPtr();
        if (moved || wasLongPress) return;

        const now = Date.now();
        const slide = layer.closest('.au-reel-slide');
        if (now - lastTapAt < 270) {
          if (singleTapTimer) {
            clearTimeout(singleTapTimer);
            singleTapTimer = null;
          }
          lastTapAt = 0;
          const idx = Number(slide?.getAttribute('data-slide-idx'));
          const targetReel = state.reels[idx] || getCurrentReel();
          toggleLike(targetReel, true);
          spawnHeartBurst(slide?.querySelector('.au-reel-slide-card'), e.clientX, e.clientY);
        } else {
          lastTapAt = now;
          singleTapTimer = setTimeout(() => {
            singleTapTimer = null;
            togglePlayPause();
          }, 260);
        }
      });

      layer.addEventListener('pointercancel', stopPtr);
      layer.addEventListener('pointerleave', stopPtr);
      layer.addEventListener('contextmenu', (e) => e.preventDefault());
    });

    scopeEl.querySelectorAll('[data-reel-seekbar="1"]').forEach((seekEl) => {
      if (seekEl.dataset.bound === '1') return;
      seekEl.dataset.bound = '1';

      const seekAtClientX = (clientX, commit) => {
        const rect = seekEl.getBoundingClientRect();
        if (!rect.width || state.duration <= 0) return;
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        state.currentTime = ratio * state.duration;
        updateProgressDomInPlace();
        if (commit && state.player && state.playerReady) {
          try { state.player.seekTo(state.currentTime, true); } catch (_) {}
        }
      };
      seekEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.seeking = true;
        seekEl.setPointerCapture?.(e.pointerId);
        seekAtClientX(e.clientX, false);
      });
      seekEl.addEventListener('pointermove', (e) => {
        if (!state.seeking) return;
        seekAtClientX(e.clientX, false);
      });
      const finishSeek = (e) => {
        if (!state.seeking) return;
        state.seeking = false;
        seekAtClientX(e.clientX, true);
      };
      seekEl.addEventListener('pointerup', finishSeek);
      seekEl.addEventListener('pointercancel', finishSeek);
    });
  }

  function render() {
    if (!containerEl) return;
    const reel = getCurrentReel();
    const prof = bridge.getProfile();
    const isAdmin = Boolean(prof?.isAdmin || prof?.role === 'admin');
    const catLabel = CATEGORY_LABELS[state.category] || 'Selected';

    const catBarHtml = `
      <div class="au-reels-cat-strip" role="tablist" aria-label="Reel categories">
        ${REEL_CATEGORIES.map(
          (c) => `
          <button type="button" class="au-reels-cat-chip ${state.category === c.id ? 'active' : ''}" data-reel-cat="${c.id}">
            ${esc(c.label)}
          </button>`
        ).join('')}
      </div>
    `;

    let stageHtml = '';
    if ((state.offline && !reel) || state.initStatus === 'offline') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="offline">
          <div class="au-reel-empty-icon">📡</div>
          <h3>Network Unavailable</h3>
          <p>${esc(state.error || 'Reconnect to the internet to stream anime Reels.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry</button>
          </div>
        </div>
      `;
    } else if (state.loading && !reel) {
      const label =
        state.initStatus === 'initializing'
          ? 'Initializing Reels feed...'
          : 'Loading & verifying anime Reels...';
      stageHtml = `
        <div class="au-reel-skeleton" data-init-status="${esc(state.initStatus)}">
          <div class="au-reel-spinner"></div>
          <span>${esc(label)}</span>
        </div>
      `;
    } else if (!reel && state.initStatus === 'quota_exceeded') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="quota_exceeded">
          <div class="au-reel-empty-icon">⏳</div>
          <h3>API Quota Exceeded</h3>
          <p>${esc(state.error || 'YouTube Data API daily quota reached. Discovery resumes automatically when quota resets.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Try Again</button>
            ${state.category !== 'all' ? `<button type="button" class="au-feed-btn-secondary" data-reel-action="reset-cat">View All Reels</button>` : ''}
          </div>
        </div>
      `;
    } else if (!reel && state.initStatus === 'network_error') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="network_error">
          <div class="au-reel-empty-icon">🌐</div>
          <h3>Connection Issue</h3>
          <p>${esc(state.error || 'Unable to reach Reels discovery right now.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry</button>
          </div>
        </div>
      `;
    } else if (!reel && (state.initStatus === 'init_failed' || state.error)) {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="init_failed">
          <div class="au-reel-empty-icon">⚠️</div>
          <h3>Reels Feed Unavailable</h3>
          <p>${esc(state.error || 'Unable to load Reels right now.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry</button>
            ${
              isAdmin
                ? `<button type="button" class="au-feed-btn-secondary" data-reel-action="admin-sync" ${state.syncingAdmin ? 'disabled' : ''}>
                    ${state.syncingAdmin ? 'Syncing Reels...' : 'Force Sync'}
                  </button>`
                : ''
            }
          </div>
        </div>
      `;
    } else if (!reel && state.initStatus === 'empty_saved') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="empty_saved">
          <div class="au-reel-empty-icon">🔖</div>
          <h3>No Saved Reels Yet</h3>
          <p>Tap Save on any Reel while watching to keep a personal collection here.</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="reset-cat">Browse Reels</button>
          </div>
        </div>
      `;
    } else if (!reel && state.initStatus === 'empty_category') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="empty_category">
          <div class="au-reel-empty-icon">🎞️</div>
          <h3>No ${esc(catLabel)} Reels Yet</h3>
          <p>No verified playable reels are currently indexed in the ${esc(catLabel)} category.</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Discover ${esc(catLabel)} Reels</button>
            <button type="button" class="au-feed-btn-secondary" data-reel-action="reset-cat">View All Reels</button>
          </div>
        </div>
      `;
    } else if (!reel) {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="empty_pool">
          <div class="au-reel-empty-icon">🎬</div>
          <h3>No Playable Reels Available</h3>
          <p>Discovery completed, but no verified embeddable anime videos are currently available in the feed.</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry Discovery</button>
            ${
              isAdmin
                ? `<button type="button" class="au-feed-btn-secondary" data-reel-action="admin-sync" ${state.syncingAdmin ? 'disabled' : ''}>
                    ${state.syncingAdmin ? 'Syncing Reels...' : 'Sync Reels Now'}
                  </button>`
                : ''
            }
          </div>
        </div>
      `;
    } else {
      const slidesHtml = state.reels.map((item, idx) => buildSlideHtml(item, idx)).join('');
      stageHtml = `
        <div class="au-reel-viewport-wrap" data-init-status="ready">
          <div class="au-reels-scroll-viewport" role="region" aria-label="Vertical anime reels feed" tabindex="0">
            ${slidesHtml}
          </div>

          <!-- Desktop / Tablet Side Vertical Nav Rail -->
          <div class="au-reel-nav-rail">
            <button type="button" class="au-reel-nav-btn" data-reel-action="prev" ${state.currentIndex <= 0 ? 'disabled' : ''} aria-label="Previous reel" title="Previous (↑)">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
            </button>
            <span class="au-reel-counter tabular-num">${state.currentIndex + 1} / ${state.reels.length}${state.hasMore ? '+' : ''}</span>
            <button type="button" class="au-reel-nav-btn" data-reel-action="next" ${state.currentIndex >= state.reels.length - 1 && !state.hasMore ? 'disabled' : ''} aria-label="Next reel" title="Next (↓)">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
          </div>
        </div>
      `;
    }

    containerEl.innerHTML = `
      <div class="au-reels-shell">
        ${catBarHtml}
        <div class="au-reels-body">${stageHtml}</div>
        <div id="au-reel-comments-slot"></div>
      </div>
    `;
    bindDomEvents();
    if (state.commentsOpen) renderCommentsDrawer();
  }

  function bindDomEvents() {
    if (!containerEl) return;

    containerEl.querySelectorAll('[data-reel-cat]').forEach((btn) => {
      btn.onclick = () => {
        const nextCat = btn.getAttribute('data-reel-cat') || 'all';
        if (nextCat === state.category) return;
        state.category = nextCat;
        state.reels = [];
        state.currentIndex = 0;
        closeCommentsDrawer();
        destroyPlayer();
        fetchReelsPage(true);
      };
    });

    bindSlideEvents(containerEl);

    const viewport = containerEl.querySelector('.au-reels-scroll-viewport');
    if (viewport) {
      observeSlides(viewport);

      // Scroll-settle sync as resilient companion to IntersectionObserver
      viewport.addEventListener(
        'scroll',
        () => {
          if (Date.now() < programmaticScrollLockUntil) return;
          if (scrollDebounceTimer) clearTimeout(scrollDebounceTimer);
          scrollDebounceTimer = setTimeout(() => {
            const h = viewport.clientHeight || 0;
            if (h <= 0) return;
            const settledIdx = Math.max(0, Math.min(state.reels.length - 1, Math.round(viewport.scrollTop / h)));
            if (settledIdx !== state.currentIndex) {
              activateSlide(settledIdx, { scroll: false });
            }
          }, 120);
        },
        { passive: true }
      );

      // Controlled mouse-wheel / trackpad stepping (1 reel per gesture, no multi-skipping)
      viewport.addEventListener(
        'wheel',
        (e) => {
          if (state.commentsOpen) return;
          const now = Date.now();
          if (Math.abs(e.deltaY) < 16) return;
          e.preventDefault();
          if (now < wheelLockUntil) return;
          wheelLockUntil = now + 420;
          navigateReel(e.deltaY > 0 ? 1 : -1);
        },
        { passive: false }
      );

      // Restore exact scroll offset when returning or opening specific slide
      if (state.currentIndex > 0) {
        const slideEl = viewport.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
        if (slideEl) {
          programmaticScrollLockUntil = Date.now() + 250;
          viewport.scrollTop = slideEl.offsetTop || 0;
        }
      }
    }
  }

  function attachGlobalListeners() {
    if (!keydownBound) {
      keydownBound = (e) => {
        if (!state.active || state.commentsOpen) return;
        const tag = String(e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
        if (e.key === 'ArrowDown' || e.key === 'j') {
          e.preventDefault();
          navigateReel(1);
        } else if (e.key === 'ArrowUp' || e.key === 'k') {
          e.preventDefault();
          navigateReel(-1);
        } else if (e.key === ' ') {
          e.preventDefault();
          togglePlayPause();
        } else if (e.key === 'm' || e.key === 'M') {
          e.preventDefault();
          toggleMute();
        } else if (e.key === '>' && !e.repeat) {
          beginLongPressBoost();
        }
      };
      keyupBound = (e) => {
        if (e.key === '>') endLongPressBoost(true);
      };
      window.addEventListener('keydown', keydownBound);
      window.addEventListener('keyup', keyupBound);
    }
    if (!onlineBound) {
      onlineBound = () => {
        state.offline = false;
        if (state.active && state.reels.length === 0) fetchReelsPage(true, { manualRetry: true });
      };
      offlineBound = () => {
        state.offline = true;
        if (state.reels.length === 0) state.initStatus = 'offline';
        if (state.active) render();
      };
      window.addEventListener('online', onlineBound);
      window.addEventListener('offline', offlineBound);
    }
    if (!visibilityBound && typeof document !== 'undefined') {
      visibilityBound = () => {
        if (document.hidden && state.active) pausePlayback();
      };
      document.addEventListener('visibilitychange', visibilityBound);
    }
  }

  return {
    mount(el, callbacks = {}) {
      const sameContainer = containerEl === el;
      const curReel = getCurrentReel();
      const preservedIframe = Boolean(
        sameContainer &&
          el?.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"] .au-reel-yt-host iframe`) &&
          state.player &&
          state.playerReady &&
          curReel &&
          state.playerMountedVideoId === curReel.youtube_id
      );

      containerEl = el;
      onShareRequest = callbacks.onShare || null;
      onReturnToChat = callbacks.onReturnToChat || null;
      onOpenFeedChat = callbacks.onOpenFeedChat || null;
      state.active = true;
      attachGlobalListeners();

      if (preservedIframe) {
        mountActivePlayer();
        prewarmNearbyReels();
        return;
      }

      render();
      if (state.reels.length === 0) {
        fetchReelsPage(true);
      } else {
        mountActivePlayer();
        prewarmNearbyReels();
      }
    },
    unmount() {
      state.active = false;
      closeCommentsDrawer();
      if (slideObserver) {
        try { slideObserver.disconnect(); } catch (_) {}
        slideObserver = null;
      }
      destroyPlayer();
      containerEl = null;
    },
    pause() {
      state.active = false;
      pausePlayback();
    },
    openSpecificReel,
    activateSlide,
    toggleLike: (reel) => toggleLike(reel || getCurrentReel(), false),
    toggleSave: (reel) => toggleSave(reel || getCurrentReel()),
    openCommentsDrawer: (reel) => openCommentsDrawer(reel || getCurrentReel()),
    closeCommentsDrawer,
    setCategory(nextCat = 'all') {
      const catId = String(nextCat || 'all');
      if (catId === state.category && state.reels.length > 0) return;
      state.category = catId;
      state.reels = [];
      state.currentIndex = 0;
      closeCommentsDrawer();
      destroyPlayer();
      fetchReelsPage(true);
    },
    getCurrentReel,
    getInitStatus: () => state.initStatus,
    getState: () => ({
      currentIndex: state.currentIndex,
      initStatus: state.initStatus,
      isPlaying: state.isPlaying,
      isMuted: state.isMuted,
      fitMode: state.fitMode,
      reelsCount: state.reels.length,
      likedCount: state.likedSet.size,
      savedCount: state.savedMap.size,
      commentsOpen: state.commentsOpen
    })
  };
}
