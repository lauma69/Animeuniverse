// ============================================================================
// ANIME UNIVERSE — Feed Reels Module (Vertical 9:16 Official YouTube Player)
// Strict YouTube IFrame API compliance, explicit initialization & recovery states,
// category-targeted discovery, preserved player across tab switches, honest
// speed controls, long-press 2x acceleration, draggable progress seek, and
// direct Feed Chat sharing.
// ============================================================================

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const REELS_CACHE_KEY = 'au_feed_reels_cache_v2';
const REELS_MUTE_KEY = 'au_feed_reels_muted';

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
  { id: 'multilingual', label: 'Global' }
];

const CATEGORY_LABELS = Object.fromEntries(REEL_CATEGORIES.map((c) => [c.id, c.label]));

let ytApiPromise = null;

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
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return {
      initStatus: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'init_failed',
      error: 'Network request failed while contacting the Reels discovery service.'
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
    error: msg || 'Unable to initialize Reels Pool right now.'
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

async function discoverPublicAnimeReels(category = 'all', page = 1, seenIds = new Set(), unavailableMap = new Map()) {
  if (typeof fetch !== 'function') return { ok: false, items: [], hasMore: false };
  const vars = PUBLIC_REELS_ANILIST_VARS[category] || PUBLIC_REELS_ANILIST_VARS.all;
  const query = `query ($page: Int, $sort: [MediaSort], $country: CountryCode, $format: MediaFormat, $genre: String, $startBefore: FuzzyDateInt, $startAfter: FuzzyDateInt) {
    Page(page: $page, perPage: 12) {
      pageInfo { hasNextPage }
      media(type: ANIME, isAdult: false, sort: $sort, countryOfOrigin: $country, format: $format, genre: $genre, startDate_lesser: $startBefore, startDate_greater: $startAfter) {
        id
        countryOfOrigin
        format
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
    candidates.push({
      id: `pub-${ytId}`,
      youtube_id: ytId,
      title,
      channel_title: 'YouTube',
      thumbnail_url: sanitizeReelThumbUrl(m?.trailer?.thumbnail, ytId),
      category: category === 'all' ? (m?.countryOfOrigin === 'CN' ? 'donghua_edit' : m?.format === 'MUSIC' ? 'amv' : 'anime_edit') : category,
      language: m?.countryOfOrigin === 'CN' ? 'zh' : m?.countryOfOrigin === 'KR' ? 'ko' : 'en',
      duration_seconds: null
    });
  }

  if (candidates.length === 0) {
    return { ok: true, items: [], hasMore };
  }

  // Verify up to 8 candidates via official public YouTube oEmbed (CORS-enabled, no API key)
  const toVerify = candidates.slice(0, 8);
  const verified = [];
  await Promise.all(
    toVerify.map(async (item) => {
      try {
        const oUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${item.youtube_id}`)}&format=json`;
        const r = await fetch(oUrl, { method: 'GET' });
        if (r.status === 401 || r.status === 403 || r.status === 404) {
          unavailableMap.set(item.youtube_id, 'This video cannot be embedded on YouTube.');
          return;
        }
        if (r.ok) {
          const meta = await r.json().catch(() => null);
          verified.push({
            ...item,
            title: String(meta?.title || item.title).slice(0, 220),
            channel_title: String(meta?.author_name || item.channel_title || 'YouTube').slice(0, 120),
            thumbnail_url: sanitizeReelThumbUrl(meta?.thumbnail_url || item.thumbnail_url, item.youtube_id)
          });
          return;
        }
        verified.push(item);
      } catch (_) {
        // If oEmbed itself is rate-limited/blocked by network extension, still let YT IFrame player handle playback
        verified.push(item);
      }
    })
  );

  // Preserve original AniList ordering for predictability
  const verifiedById = new Map(verified.map((v) => [v.youtube_id, v]));
  const ordered = toVerify.map((c) => verifiedById.get(c.youtube_id)).filter(Boolean);
  return { ok: true, items: ordered, hasMore };
}

export function createFeedReelsController(bridge) {
  const state = {
    reels: [],
    currentIndex: 0,
    category: 'all',
    poolTotal: null, // Authoritative total count across all categories returned by get_feed_reels_page
    initStatus: 'loading', // 'loading' | 'ready' | 'empty_pool' | 'empty_category' | 'init_failed' | 'quota_exceeded' | 'offline'
    loading: false,
    loadingMore: false,
    hasMore: true,
    error: '',
    errorDetail: '',
    offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
    syncingAdmin: false,
    active: false,

    // Playback state
    player: null,
    playerMountedVideoId: null,
    playerReady: false,
    playerBuffering: false,
    isPlaying: false,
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
    unavailableMap: new Map(), // youtube_id -> reason string
    transitionDir: '', // 'up' | 'down' | ''
    returnToChatOnBack: false
  };

  let containerEl = null;
  let progressTimer = null;
  let wheelLockUntil = 0;
  let swipeTouchStartY = 0;
  let swipeTouchStartX = 0;
  let swipeTouchMoved = false;
  let longPressTimer = null;
  let longPressStartX = 0;
  let longPressStartY = 0;
  const preloadedThumbs = new Set();
  const discoveryAttemptedByCat = new Set();
  const sourceModeByCat = new Map(); // 'supabase' | 'public'
  const publicPageByCat = new Map();
  let keydownBound = null;
  let onlineBound = null;
  let offlineBound = null;
  let onShareRequest = null;
  let onReturnToChat = null;

  function esc(v) {
    return bridge.escapeHtml(String(v ?? ''));
  }

  function persistMute(muted) {
    state.isMuted = Boolean(muted);
    try { sessionStorage.setItem(REELS_MUTE_KEY, state.isMuted ? '1' : '0'); } catch (_) {}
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

  function prewarmNearbyReels(allowLoadMore = true) {
    // Low-bandwidth prewarm: only preload the immediate next reel thumbnail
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
    if (allowLoadMore && state.hasMore && !state.loadingMore && state.reels.length - state.currentIndex <= 3) {
      fetchReelsPage(false);
    }
  }

  function stopProgressLoop() {
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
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
    const fill = containerEl.querySelector('.au-reel-progress-fill');
    const thumb = containerEl.querySelector('.au-reel-progress-thumb');
    const timeEl = containerEl.querySelector('.au-reel-time-readout');
    const pct = state.duration > 0 ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100)) : 0;
    if (fill) fill.style.width = `${pct.toFixed(2)}%`;
    if (thumb) thumb.style.left = `${pct.toFixed(2)}%`;
    if (timeEl) timeEl.textContent = `${formatDurationClock(state.currentTime)} / ${formatDurationClock(state.duration)}`;
  }

  function destroyPlayer() {
    stopProgressLoop();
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
    state.currentTime = 0;
    state.duration = 0;
  }

  function pausePlayback() {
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
    try {
      const ps = state.player.getPlayerState?.();
      if (ps === 1 || ps === 3) {
        state.player.pauseVideo();
      } else {
        state.player.playVideo();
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

  function renderSpeedPopoverHtml() {
    if (!state.speedMenuOpen) return '';
    const rates = state.availableRates.length > 0 ? state.availableRates : [1];
    const hasChoices = rates.length > 1;
    return `
      <div class="au-reel-speed-popover" role="menu" aria-label="Playback speed">
        <div class="au-reel-speed-head">Playback Speed</div>
        ${
          hasChoices
            ? `<div class="au-reel-speed-list">
                ${rates.map((r) => `
                  <button type="button" class="au-reel-speed-opt ${state.playbackRate === r ? 'active' : ''}" data-reel-rate="${r}">
                    <span>${r === 1 ? '1× Normal' : `${r}×`}</span>
                    ${state.playbackRate === r ? '<span>✓</span>' : ''}
                  </button>
                `).join('')}
              </div>`
            : `<div class="au-reel-speed-unavail">Speed control isn't available for this YouTube video.</div>`
        }
      </div>
    `;
  }

  function syncSpeedPopoverDom() {
    const wrap = containerEl?.querySelector('.au-reel-speed-wrap');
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

  function syncReelStageMetadataInPlace() {
    if (!containerEl) return false;
    const reel = getCurrentReel();
    const card = containerEl.querySelector('.au-reel-stage-card');
    if (!reel || !card) return false;
    if (state.unavailableMap.has(reel.youtube_id)) return false;
    if (!card.querySelector('#au-reel-yt-host')) return false;

    const ytWatchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(reel.youtube_id)}`;
    const catLabel = CATEGORY_LABELS[reel.category] || 'Anime Edit';

    card.setAttribute('data-youtube-id', reel.youtube_id);
    card.classList.remove('slide-up', 'slide-down');
    if (state.transitionDir === 'up') card.classList.add('slide-up');
    else if (state.transitionDir === 'down') card.classList.add('slide-down');

    const catBadge = card.querySelector('.au-reel-cat-badge');
    if (catBadge) catBadge.textContent = catLabel;

    const srcLink = card.querySelector('.au-reel-source-link');
    if (srcLink) srcLink.setAttribute('href', ytWatchUrl);

    const titleEl = card.querySelector('.au-reel-title');
    if (titleEl) {
      titleEl.textContent = reel.title || 'Anime Edit';
      titleEl.setAttribute('title', reel.title || '');
    }

    const chEl = card.querySelector('.au-reel-channel');
    if (chEl) chEl.textContent = reel.channel_title || 'YouTube';

    const counterEl = containerEl.querySelector('.au-reel-counter');
    if (counterEl) counterEl.textContent = `${state.currentIndex + 1} / ${state.reels.length}${state.hasMore ? '+' : ''}`;

    const prevBtn = containerEl.querySelector('[data-reel-action="prev"]');
    if (prevBtn) prevBtn.disabled = state.currentIndex <= 0;
    const nextBtn = containerEl.querySelector('[data-reel-action="next"]');
    if (nextBtn) nextBtn.disabled = state.currentIndex >= state.reels.length - 1 && !state.hasMore;

    syncSpeedPopoverDom();
    syncControlsDom();
    return true;
  }

  function syncControlsDom() {
    if (!containerEl) return;
    const playBtn = containerEl.querySelector('[data-reel-action="toggle-play"]');
    if (playBtn) {
      playBtn.setAttribute('aria-label', state.isPlaying ? 'Pause' : 'Play');
      playBtn.innerHTML = state.isPlaying
        ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>`
        : `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>`;
    }
    const muteBtn = containerEl.querySelector('[data-reel-action="toggle-mute"]');
    if (muteBtn) {
      muteBtn.setAttribute('aria-label', state.isMuted ? 'Unmute' : 'Mute');
      muteBtn.classList.toggle('is-muted', state.isMuted);
      muteBtn.innerHTML = state.isMuted
        ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
        : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
    }
    const speedBtn = containerEl.querySelector('[data-reel-action="toggle-speed"]');
    if (speedBtn) {
      speedBtn.textContent = `${state.playbackRate}×`;
      speedBtn.classList.toggle('is-boosted', state.playbackRate !== 1);
    }
    const boostBadge = containerEl.querySelector('.au-reel-boost-badge');
    if (boostBadge) {
      boostBadge.classList.toggle('visible', state.longPressActive);
      boostBadge.textContent = `${state.playbackRate}× Speed`;
    }
    const loader = containerEl.querySelector('.au-reel-buffer-pill');
    if (loader) {
      loader.classList.toggle('visible', state.playerBuffering && !state.unavailableMap.has(getCurrentReel()?.youtube_id));
    }
    updateProgressDomInPlace();
  }

  async function mountActivePlayer() {
    if (!state.active || !containerEl) return;
    const reel = getCurrentReel();
    if (!reel || !isValidYouTubeId(reel.youtube_id)) {
      destroyPlayer();
      return;
    }
    if (state.unavailableMap.has(reel.youtube_id)) {
      destroyPlayer();
      return;
    }

    const hostEl = containerEl.querySelector('#au-reel-yt-host');
    if (!hostEl) return;

    // Fast path: reuse existing YT.Player with loadVideoById (or resume same video without reload!)
    if (state.player && state.playerReady && typeof state.player.loadVideoById === 'function' && hostEl.querySelector('iframe')) {
      if (state.playerMountedVideoId === reel.youtube_id) {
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
      state.playerMountedVideoId = reel.youtube_id;
      state.playerBuffering = true;
      state.currentTime = 0;
      state.duration = Number(reel.duration_seconds || 0);
      state.playbackRate = 1;
      state.speedMenuOpen = false;
      syncControlsDom();
      try {
        state.player.loadVideoById({ videoId: reel.youtube_id });
        if (state.isMuted) state.player.mute();
        else state.player.unMute();
      } catch (_) {
        destroyPlayer();
        mountActivePlayer();
      }
      return;
    }

    destroyPlayer();
    state.playerBuffering = true;
    state.playerMountedVideoId = reel.youtube_id;
    syncControlsDom();

    try {
      const YT = await loadYouTubeIframeApi();
      if (!state.active || !containerEl) return;
      const current = getCurrentReel();
      if (!current || current.youtube_id !== reel.youtube_id) return;
      const mountTarget = containerEl.querySelector('#au-reel-yt-host');
      if (!mountTarget) return;
      mountTarget.innerHTML = '<div id="au-reel-yt-inner"></div>';

      const origin = window.location?.origin && window.location.origin.startsWith('http')
        ? window.location.origin
        : undefined;

      state.player = new YT.Player('au-reel-yt-inner', {
        videoId: reel.youtube_id,
        width: '100%',
        height: '100%',
        host: 'https://www.youtube.com',
        playerVars: {
          autoplay: 1,
          playsinline: 1,
          controls: 1,
          rel: 0,
          fs: 0,
          iv_load_policy: 3,
          enablejsapi: 1,
          ...(origin ? { origin } : {})
        },
        events: {
          onReady: (ev) => {
            if (!state.active) {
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
            refreshAvailableRates();
            startProgressLoop();
            syncControlsDom();
          },
          onStateChange: (ev) => {
            const code = ev.data;
            // 1 = PLAYING, 2 = PAUSED, 3 = BUFFERING, 0 = ENDED
            if (code === 1) {
              state.isPlaying = true;
              state.playerBuffering = false;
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
      state.playerBuffering = false;
      state.initStatus = typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'init_failed';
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

      const data = await bridge.supabaseRequest('/functions/v1/feed-reels-discovery', 'POST', payload);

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
    const pub = typeof bridge.discoverPublicReels === 'function'
      ? await bridge.discoverPublicReels(catKey, page, seen, state.unavailableMap)
      : await discoverPublicAnimeReels(catKey, page, seen, state.unavailableMap);
    return pub || { ok: false, items: [], hasMore: false };
  }

  async function fetchReelsPage(reset = false, opts = {}) {
    const manualRetry = Boolean(opts.manualRetry);
    const catKey = state.category || 'all';

    if (reset) {
      state.loading = true;
      state.initStatus = state.offline ? 'offline' : 'loading';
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
          prewarmNearbyReels();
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

    try {
      // Paginate directly via public zero-key discovery when this category fell back to public mode
      if (!reset && sourceModeByCat.get(catKey) === 'public') {
        const nextPage = (publicPageByCat.get(catKey) || 1) + 1;
        const pub = await tryPublicFallbackDiscovery(catKey, nextPage);
        publicPageByCat.set(catKey, nextPage);
        const seen = new Set(state.reels.map((r) => r.youtube_id));
        let added = 0;
        for (const item of pub.items || []) {
          if (isValidYouTubeId(item?.youtube_id) && !seen.has(item.youtube_id)) {
            seen.add(item.youtube_id);
            state.reels.push(item);
            added += 1;
          }
        }
        state.hasMore = Boolean(pub.hasMore) && added > 0;
        writeCachedReels(catKey, state.reels, state.hasMore, 'public');
        return;
      }

      const offset = reset ? 0 : state.reels.length;
      const res = await bridge.supabaseRequest('/rest/v1/rpc/get_feed_reels_page', 'POST', {
        p_limit: 15,
        p_offset: offset,
        p_category: catKey === 'all' ? null : catKey
      });

      const incoming = Array.isArray(res?.items) ? res.items.filter((r) => isValidYouTubeId(r?.youtube_id)) : [];
      if (typeof res?.pool_total === 'number') {
        state.poolTotal = Math.max(0, Number(res.pool_total));
      }

      let addedCount = incoming.length;
      if (reset) {
        const seen = new Set();
        state.reels = incoming.filter((item) => {
          if (seen.has(item.youtube_id)) return false;
          seen.add(item.youtube_id);
          return true;
        });
        state.currentIndex = 0;
        addedCount = state.reels.length;
      } else {
        addedCount = 0;
        const seen = new Set(state.reels.map((r) => r.youtube_id));
        for (const item of incoming) {
          if (!seen.has(item.youtube_id)) {
            seen.add(item.youtube_id);
            state.reels.push(item);
            addedCount += 1;
          }
        }
      }
      state.hasMore = reset ? Boolean(res?.has_more) : (Boolean(res?.has_more) && addedCount > 0);
      state.error = '';

      if (state.reels.length > 0) {
        sourceModeByCat.set(catKey, 'supabase');
        state.initStatus = 'ready';
        writeCachedReels(catKey, state.reels, state.hasMore, 'supabase');
      } else {
        // Pool or active category has 0 items -> try Supabase Edge discovery first, then zero-key public discovery
        const shouldDiscover = manualRetry || !discoveryAttemptedByCat.has(catKey);
        let disc = { ok: false, initStatus: 'init_failed', error: '', upserted: 0 };
        if (shouldDiscover) {
          discoveryAttemptedByCat.add(catKey);
          state.loading = true;
          state.initStatus = 'loading';
          render();

          disc = await runDiscovery({
            force: manualRetry,
            category: catKey,
            queriesPerRun: catKey === 'all' ? 8 : 4
          });

          if (disc.ok && disc.upserted > 0) {
            const refreshed = await bridge.supabaseRequest('/rest/v1/rpc/get_feed_reels_page', 'POST', {
              p_limit: 15,
              p_offset: 0,
              p_category: catKey === 'all' ? null : catKey
            });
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
            }
          }
        }

        // Seamless zero-API-key public discovery fallback whenever Edge Function isn't deployed or returned 0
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
      if (reset && state.reels.length === 0) {
        // Even if Supabase RPC itself failed while online, try zero-key public discovery before surfacing an error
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
      } else {
        if (!syncReelStageMetadataInPlace()) {
          render();
          if (state.active && state.reels.length > 0) mountActivePlayer();
        }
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
    endLongPressBoost(false);
    state.speedMenuOpen = false;
    state.transitionDir = delta > 0 ? 'up' : 'down';
    state.currentIndex = nextIdx;

    // Fast path: preserve active player iframe & update stage chrome in-place when possible
    if (!syncReelStageMetadataInPlace()) {
      render();
    }
    mountActivePlayer();
    prewarmNearbyReels();
    setTimeout(() => {
      state.transitionDir = '';
      containerEl?.querySelector('.au-reel-stage-card')?.classList.remove('slide-up', 'slide-down');
    }, 260);
  }

  function openSpecificReel(reelMeta, fromChat = false) {
    if (!reelMeta || !isValidYouTubeId(reelMeta.youtube_id)) {
      bridge.showToast('This shared reel reference is invalid or unavailable.', true);
      return;
    }
    const ytId = String(reelMeta.youtube_id).trim();
    state.returnToChatOnBack = Boolean(fromChat);
    state.unavailableMap.delete(ytId);

    const existingIdx = state.reels.findIndex((r) => r.youtube_id === ytId);
    if (existingIdx >= 0) {
      state.currentIndex = existingIdx;
    } else {
      const normalized = {
        id: reelMeta.id || `shared-${ytId}`,
        youtube_id: ytId,
        title: String(reelMeta.title || 'Shared Anime Reel').slice(0, 200),
        channel_title: String(reelMeta.channel_title || 'YouTube').slice(0, 120),
        thumbnail_url: reelMeta.thumbnail_url || buildYouTubeThumbnailUrl(ytId),
        category: reelMeta.category || 'anime_edit',
        language: reelMeta.language || 'en',
        duration_seconds: Number(reelMeta.duration_seconds || 0) || null
      };
      state.reels.unshift(normalized);
      state.currentIndex = 0;
    }
    state.initStatus = 'ready';
    state.speedMenuOpen = false;
    if (state.active) {
      if (!syncReelStageMetadataInPlace()) render();
      mountActivePlayer();
      prewarmNearbyReels();
    }
  }

  function render() {
    if (!containerEl) return;
    const reel = getCurrentReel();
    const prof = bridge.getProfile();
    const isAdmin = Boolean(prof?.isAdmin || prof?.role === 'admin');
    const unavailableReason = reel ? state.unavailableMap.get(reel.youtube_id) : null;
    const catLabel = CATEGORY_LABELS[state.category] || 'Selected';

    const catBarHtml = `
      <div class="au-reels-cat-strip" role="tablist" aria-label="Reel categories">
        ${REEL_CATEGORIES.map((c) => `
          <button type="button" class="au-reels-cat-chip ${state.category === c.id ? 'active' : ''}" data-reel-cat="${c.id}">
            ${esc(c.label)}
          </button>
        `).join('')}
      </div>
    `;

    let stageHtml = '';
    if ((state.offline && !reel) || state.initStatus === 'offline') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="offline">
          <div class="au-reel-empty-icon">📡</div>
          <h3>Network Unavailable</h3>
          <p>${esc(state.error || 'Reconnect to the internet to stream anime Reels from YouTube.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry</button>
          </div>
        </div>
      `;
    } else if (state.loading && !reel) {
      stageHtml = `
        <div class="au-reel-skeleton" data-init-status="loading">
          <div class="au-reel-spinner"></div>
          <span>Discovering & verifying anime Reels...</span>
        </div>
      `;
    } else if (!reel && state.initStatus === 'quota_exceeded') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="quota_exceeded">
          <div class="au-reel-empty-icon">⏳</div>
          <h3>API Quota Exceeded</h3>
          <p>${esc(state.error || 'The YouTube Data API daily quota has been reached. Fresh video discovery will resume once quota resets.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Try Again</button>
            ${
              state.category !== 'all'
                ? `<button type="button" class="au-feed-btn-secondary" data-reel-action="reset-cat">View All Reels</button>`
                : ''
            }
          </div>
        </div>
      `;
    } else if (!reel && (state.initStatus === 'init_failed' || state.error)) {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="init_failed">
          <div class="au-reel-empty-icon">⚠️</div>
          <h3>Reels Initialization Failed</h3>
          <p>${esc(state.error || 'Unable to load or discover Reels right now.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry Initialization</button>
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
          <p>Discovery completed, but no verified embeddable anime videos are currently available in the pool.</p>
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
      const ytWatchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(reel.youtube_id)}`;
      const activeCatLabel = CATEGORY_LABELS[reel.category] || 'Anime Edit';
      const slideCls = state.transitionDir === 'up' ? 'slide-up' : state.transitionDir === 'down' ? 'slide-down' : '';
      const pct = state.duration > 0 ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100)) : 0;

      stageHtml = `
        <div class="au-reel-viewport-wrap" data-init-status="ready">
          <div class="au-reel-stage-card ${slideCls}" data-youtube-id="${esc(reel.youtube_id)}">
            ${
              state.returnToChatOnBack
                ? `<button type="button" class="au-reel-back-chat-pill" data-reel-action="back-to-chat">
                     ← Back to Chat
                   </button>`
                : ''
            }
            <div class="au-reel-boost-badge ${state.longPressActive ? 'visible' : ''}">${state.playbackRate}× Speed</div>
            <div class="au-reel-buffer-pill ${state.playerBuffering && !unavailableReason ? 'visible' : ''}">
              <span class="au-reel-mini-spin"></span> Loading...
            </div>

            <!-- Official YouTube IFrame Player Container -->
            <div class="au-reel-video-box">
              ${
                unavailableReason
                  ? `<div class="au-reel-unavail-overlay">
                       <div class="au-reel-empty-icon">🎬</div>
                       <h4>Video Unavailable</h4>
                       <p>${esc(unavailableReason)}</p>
                       <div class="au-reel-empty-actions">
                         <button type="button" class="au-feed-btn-primary" data-reel-action="next">Next Reel ↓</button>
                         <a class="au-feed-btn-secondary" href="${ytWatchUrl}" target="_blank" rel="noopener noreferrer">Open on YouTube</a>
                       </div>
                     </div>`
                  : `<div id="au-reel-yt-host" class="au-reel-yt-host"></div>`
              }
            </div>

            <!-- Thin Interactive Draggable Progress Bar -->
            <div class="au-reel-progress-wrap" data-reel-seekbar="1" role="slider" aria-label="Seek video" tabindex="0">
              <div class="au-reel-progress-track">
                <div class="au-reel-progress-fill" style="width:${pct.toFixed(2)}%;"></div>
                <div class="au-reel-progress-thumb" style="left:${pct.toFixed(2)}%;"></div>
              </div>
            </div>

            <!-- Compact Native Footer Chrome -->
            <div class="au-reel-footer-chrome">
              <div class="au-reel-meta-col">
                <div class="au-reel-badges-row">
                  <span class="au-reel-cat-badge">${esc(activeCatLabel)}</span>
                  <a class="au-reel-source-link" href="${ytWatchUrl}" target="_blank" rel="noopener noreferrer" title="Watch on YouTube">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z"/></svg>
                    <span>YouTube</span>
                  </a>
                  <span class="au-reel-time-readout tabular-num">${formatDurationClock(state.currentTime)} / ${formatDurationClock(state.duration || reel.duration_seconds || 0)}</span>
                </div>
                <h3 class="au-reel-title" title="${esc(reel.title)}">${esc(reel.title)}</h3>
                <div class="au-reel-channel">${esc(reel.channel_title || 'YouTube')}</div>
              </div>

              <div class="au-reel-controls-row">
                <div class="au-reel-playback-btns">
                  <button type="button" class="au-reel-ctrl-btn" data-reel-action="toggle-play" aria-label="${state.isPlaying ? 'Pause' : 'Play'}" title="Play / Pause (Space)">
                    ${
                      state.isPlaying
                        ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>`
                        : `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>`
                    }
                  </button>
                  <button type="button" class="au-reel-ctrl-btn ${state.isMuted ? 'is-muted' : ''}" data-reel-action="toggle-mute" aria-label="${state.isMuted ? 'Unmute' : 'Mute'}" title="Mute / Unmute (M)">
                    ${
                      state.isMuted
                        ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
                        : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
                    }
                  </button>
                  <div class="au-reel-speed-wrap">
                    <button type="button" class="au-reel-ctrl-btn au-reel-speed-btn ${state.playbackRate !== 1 ? 'is-boosted' : ''}" data-reel-action="toggle-speed" aria-label="Playback speed" title="Select speed">
                      ${state.playbackRate}×
                    </button>
                    ${renderSpeedPopoverHtml()}
                  </div>
                  <button type="button" class="au-reel-ctrl-btn au-reel-hold2x-btn" data-reel-hold="2x" aria-label="Hold for 2× speed" title="Hold for 2× speed">
                    2× Hold
                  </button>
                </div>

                <!-- Share into Feed Chat -->
                <button type="button" class="au-reel-share-btn" data-reel-action="share" aria-label="Share reel to Feed Chat">
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                  <span>Share</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Side Vertical Navigation Controls -->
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
      </div>
    `;
    bindDomEvents();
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
        destroyPlayer();
        fetchReelsPage(true);
      };
    });

    containerEl.querySelectorAll('[data-reel-action]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const act = btn.getAttribute('data-reel-action');
        if (act === 'toggle-play') togglePlayPause();
        else if (act === 'toggle-mute') toggleMute();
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
          const cur = getCurrentReel();
          if (cur && typeof onShareRequest === 'function') {
            pausePlayback();
            onShareRequest(cur);
          }
        }
      };
    });

    containerEl.querySelectorAll('[data-reel-rate]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const r = Number(btn.getAttribute('data-reel-rate') || 1);
        state.speedMenuOpen = false;
        applyPlaybackRate(r);
        syncSpeedPopoverDom();
      };
    });

    const holdBtn = containerEl.querySelector('[data-reel-hold="2x"]');
    if (holdBtn) {
      const startHold = (e) => {
        e.preventDefault();
        longPressStartX = e.clientX || 0;
        longPressStartY = e.clientY || 0;
        if (longPressTimer) clearTimeout(longPressTimer);
        longPressTimer = setTimeout(() => beginLongPressBoost(), 180);
      };
      const moveHold = (e) => {
        if (!longPressTimer) return;
        const dx = Math.abs((e.clientX || 0) - longPressStartX);
        const dy = Math.abs((e.clientY || 0) - longPressStartY);
        if (dx > 14 || dy > 14) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      };
      const stopHold = () => endLongPressBoost(true);

      holdBtn.addEventListener('pointerdown', startHold);
      holdBtn.addEventListener('pointermove', moveHold);
      holdBtn.addEventListener('pointerup', stopHold);
      holdBtn.addEventListener('pointercancel', stopHold);
      holdBtn.addEventListener('pointerleave', stopHold);
      holdBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    const seekEl = containerEl.querySelector('[data-reel-seekbar="1"]');
    if (seekEl) {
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
    }

    const bodyEl = containerEl.querySelector('.au-reels-body');
    if (bodyEl) {
      bodyEl.addEventListener('wheel', (e) => {
        const now = Date.now();
        if (now < wheelLockUntil || Math.abs(e.deltaY) < 28) return;
        wheelLockUntil = now + 420;
        navigateReel(e.deltaY > 0 ? 1 : -1);
      }, { passive: true });

      bodyEl.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        if (e.target?.closest?.('[data-reel-seekbar], [data-reel-hold]')) return;
        swipeTouchStartY = e.touches[0].clientY;
        swipeTouchStartX = e.touches[0].clientX;
        swipeTouchMoved = false;
      }, { passive: true });

      bodyEl.addEventListener('touchmove', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        const dy = Math.abs(e.touches[0].clientY - swipeTouchStartY);
        if (dy > 14) swipeTouchMoved = true;
      }, { passive: true });

      bodyEl.addEventListener('touchend', (e) => {
        if (!swipeTouchMoved || !e.changedTouches || !e.changedTouches.length) return;
        const dy = e.changedTouches[0].clientY - swipeTouchStartY;
        const dx = Math.abs(e.changedTouches[0].clientX - swipeTouchStartX);
        if (Math.abs(dy) >= 52 && Math.abs(dy) > dx * 1.2) {
          navigateReel(dy < 0 ? 1 : -1);
        }
      }, { passive: true });
    }
  }

  function attachGlobalListeners() {
    if (!keydownBound) {
      keydownBound = (e) => {
        if (!state.active) return;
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
      window.addEventListener('keydown', keydownBound);
      window.addEventListener('keyup', (e) => {
        if (e.key === '>') endLongPressBoost(true);
      });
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
  }

  return {
    mount(el, callbacks = {}) {
      const sameContainer = containerEl === el;
      const curReel = getCurrentReel();
      const preservedIframe = Boolean(
        sameContainer &&
        el?.querySelector('#au-reel-yt-host iframe') &&
        state.player &&
        state.playerReady &&
        curReel &&
        state.playerMountedVideoId === curReel.youtube_id
      );

      containerEl = el;
      onShareRequest = callbacks.onShare || null;
      onReturnToChat = callbacks.onReturnToChat || null;
      state.active = true;
      attachGlobalListeners();

      if (preservedIframe) {
        // Keep playing/paused iframe intact when switching Feed Chat <-> Reels!
        const backPill = el.querySelector('[data-reel-action="back-to-chat"]');
        if (Boolean(backPill) !== Boolean(state.returnToChatOnBack)) {
          if (state.returnToChatOnBack) {
            el.querySelector('.au-reel-stage-card')?.insertAdjacentHTML(
              'afterbegin',
              `<button type="button" class="au-reel-back-chat-pill" data-reel-action="back-to-chat">← Back to Chat</button>`
            );
            const added = el.querySelector('[data-reel-action="back-to-chat"]');
            if (added) {
              added.onclick = (e) => {
                e.stopPropagation();
                state.returnToChatOnBack = false;
                if (typeof onReturnToChat === 'function') onReturnToChat();
              };
            }
          } else {
            backPill?.remove();
          }
        }
        mountActivePlayer();
        prewarmNearbyReels();
        return;
      }

      if (sameContainer && el?.querySelector('#au-reel-yt-host iframe') && state.player && state.playerReady && syncReelStageMetadataInPlace()) {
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
      destroyPlayer();
      containerEl = null;
    },
    pause() {
      state.active = false;
      pausePlayback();
    },
    openSpecificReel,
    setCategory(nextCat = 'all') {
      const catId = String(nextCat || 'all');
      if (catId === state.category && state.reels.length > 0) return;
      state.category = catId;
      state.reels = [];
      state.currentIndex = 0;
      destroyPlayer();
      fetchReelsPage(true);
    },
    getCurrentReel,
    getInitStatus: () => state.initStatus
  };
}
