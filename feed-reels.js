// ============================================================================
// ANIME UNIVERSE — Feed Reels Module (Vertical 9:16 Official YouTube Player)
// Strict YouTube IFrame API compliance, lazy player pool, honest speed controls,
// long-press 2x acceleration, draggable progress seek, and direct Feed Chat share.
// ============================================================================

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const REELS_CACHE_KEY = 'au_feed_reels_cache_v1';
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

export function createFeedReelsController(bridge) {
  const state = {
    reels: [],
    currentIndex: 0,
    category: 'all',
    loading: false,
    loadingMore: false,
    hasMore: true,
    error: '',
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
  let preloadedThumbs = new Set();
  let keydownBound = null;
  let onlineBound = null;
  let offlineBound = null;
  let onShareRequest = null;
  let onReturnToChat = null;
  let autoDiscoveryAttempted = false;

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

  function writeCachedReels(category, items, hasMore) {
    try {
      sessionStorage.setItem(
        `${REELS_CACHE_KEY}:${category}`,
        JSON.stringify({ items: items.slice(0, 60), hasMore: Boolean(hasMore), ts: Date.now() })
      );
    } catch (_) {}
  }

  function getCurrentReel() {
    return state.reels[state.currentIndex] || null;
  }

  function prewarmNearbyReels() {
    const indices = [state.currentIndex + 1, state.currentIndex + 2, state.currentIndex - 1];
    for (const idx of indices) {
      const r = state.reels[idx];
      if (!r?.youtube_id) continue;
      const url = r.thumbnail_url || buildYouTubeThumbnailUrl(r.youtube_id);
      if (url && !preloadedThumbs.has(url)) {
        preloadedThumbs.add(url);
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }
    if (state.hasMore && !state.loadingMore && state.reels.length - state.currentIndex <= 4) {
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

    // Fast path: reuse existing YT.Player with loadVideoById for instant switching!
    if (state.player && state.playerReady && typeof state.player.loadVideoById === 'function' && hostEl.querySelector('iframe')) {
      if (state.playerMountedVideoId === reel.youtube_id) {
        try {
          if (state.isMuted) state.player.mute();
          else state.player.unMute();
          state.player.playVideo();
        } catch (_) {}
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
              // Loop current short cleanly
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
                ? 'Embedding was disabled by the video owner.'
                : errCode === 100
                  ? 'This video was removed or set to private on YouTube.'
                  : 'This video is temporarily unavailable to play.';
            if (failedReel?.youtube_id) {
              state.unavailableMap.set(failedReel.youtube_id, reason);
              // Notify backend to auto-retire broken reels cleanly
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
      state.error = err?.message || 'Unable to initialize YouTube player.';
      render();
    }
  }

  async function fetchReelsPage(reset = false) {
    if (reset) {
      state.loading = true;
      state.error = '';
      state.hasMore = true;
      const cached = readCachedReels(state.category);
      if (cached && cached.items.length > 0 && state.reels.length === 0) {
        state.reels = cached.items;
        state.hasMore = cached.hasMore;
        state.loading = false;
        render();
        mountActivePlayer();
        prewarmNearbyReels();
      } else {
        render();
      }
    } else {
      if (state.loadingMore || !state.hasMore) return;
      state.loadingMore = true;
    }

    try {
      const offset = reset ? 0 : state.reels.length;
      const res = await bridge.supabaseRequest('/rest/v1/rpc/get_feed_reels_page', 'POST', {
        p_limit: 15,
        p_offset: offset,
        p_category: state.category === 'all' ? null : state.category
      });
      const incoming = Array.isArray(res?.items) ? res.items.filter((r) => isValidYouTubeId(r?.youtube_id)) : [];
      if (reset) {
        state.reels = incoming;
        state.currentIndex = 0;
      } else {
        const seen = new Set(state.reels.map((r) => r.youtube_id));
        for (const item of incoming) {
          if (!seen.has(item.youtube_id)) {
            seen.add(item.youtube_id);
            state.reels.push(item);
          }
        }
      }
      state.hasMore = Boolean(res?.has_more);
      state.error = '';
      writeCachedReels(state.category, state.reels, state.hasMore);

      // Automatically initialize empty pool or trigger background 12h freshness sync via Supabase Edge Function
      if (reset && !autoDiscoveryAttempted && bridge.getSession()?.accessToken) {
        autoDiscoveryAttempted = true;
        const poolWasEmpty = state.reels.length === 0;
        ensureDiscoveryFreshness(poolWasEmpty);
      }
    } catch (err) {
      if (reset && state.reels.length === 0) {
        state.error = err?.message || 'Unable to load Reels feed right now.';
      }
    } finally {
      state.loading = false;
      state.loadingMore = false;
      render();
      if (state.active && state.reels.length > 0) {
        mountActivePlayer();
        prewarmNearbyReels();
      }
    }
  }

  async function ensureDiscoveryFreshness(reloadIfEmpty = false) {
    try {
      if (reloadIfEmpty) {
        state.syncingAdmin = true;
        render();
      }
      const data = await bridge.supabaseRequest('/functions/v1/feed-reels-discovery', 'POST', {
        force: false
      });
      if (Number(data?.verified_upserted || 0) > 0 && state.active) {
        await fetchReelsPage(true);
      }
    } catch (_) {
      // Silently ignore background auto-sync errors (e.g., function not yet deployed)
    } finally {
      if (reloadIfEmpty) {
        state.syncingAdmin = false;
        render();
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
      const data = await bridge.supabaseRequest('/functions/v1/feed-reels-discovery', 'POST', {
        force: true,
        queriesPerRun: 8
      });
      if (data?.skipped) {
        bridge.showToast(
          data.reason || 'Discovery sync unavailable — add YOUTUBE_API_KEY in Supabase Edge Function Secrets.',
          true
        );
      } else {
        bridge.showToast(`Synced ${data?.verified_upserted || 0} fresh anime reels.`);
        await fetchReelsPage(true);
      }
    } catch (err) {
      bridge.showToast(
        err?.message || 'Unable to reach feed-reels-discovery Edge Function. Deploy it in Supabase and set YOUTUBE_API_KEY.',
        true
      );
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
    render();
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
    state.speedMenuOpen = false;
    if (state.active) {
      render();
      mountActivePlayer();
      prewarmNearbyReels();
    }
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

  function render() {
    if (!containerEl) return;
    const reel = getCurrentReel();
    const prof = bridge.getProfile();
    const isAdmin = Boolean(prof?.isAdmin || prof?.role === 'admin');
    const unavailableReason = reel ? state.unavailableMap.get(reel.youtube_id) : null;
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
    if (state.offline && !reel) {
      stageHtml = `
        <div class="au-reel-empty-card">
          <div class="au-reel-empty-icon">📡</div>
          <h3>You're offline</h3>
          <p>Reconnect to the internet to stream anime Reels from YouTube.</p>
          <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry</button>
        </div>
      `;
    } else if (state.loading && !reel) {
      stageHtml = `
        <div class="au-reel-skeleton">
          <div class="au-reel-spinner"></div>
          <span>Loading anime Reels...</span>
        </div>
      `;
    } else if (state.error && !reel) {
      stageHtml = `
        <div class="au-reel-empty-card">
          <div class="au-reel-empty-icon">⚠️</div>
          <h3>Couldn't load Reels</h3>
          <p>${esc(state.error)}</p>
          <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Try Again</button>
        </div>
      `;
    } else if (!reel) {
      stageHtml = `
        <div class="au-reel-empty-card">
          <div class="au-reel-empty-icon">🎬</div>
          <h3>Reels Pool Initializing</h3>
          <p>Anime Universe discovers verified anime, donghua, AMV, and phonk edits automatically via Supabase Edge Functions and YouTube Data API v3.</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-secondary" data-reel-action="retry">Refresh Feed</button>
            ${
              isAdmin
                ? `<button type="button" class="au-feed-btn-primary" data-reel-action="admin-sync" ${state.syncingAdmin ? 'disabled' : ''}>
                    ${state.syncingAdmin ? 'Syncing Reels...' : 'Sync Reels Now'}
                  </button>`
                : ''
            }
          </div>
        </div>
      `;
    } else {
      const ytWatchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(reel.youtube_id)}`;
      const catLabel = CATEGORY_LABELS[reel.category] || 'Anime Edit';
      const slideCls = state.transitionDir === 'up' ? 'slide-up' : state.transitionDir === 'down' ? 'slide-down' : '';
      const pct = state.duration > 0 ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100)) : 0;

      stageHtml = `
        <div class="au-reel-viewport-wrap">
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

            <!-- Official YouTube IFrame Player Container (Unobstructed for full policy compliance) -->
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

            <!-- Compact Native Footer Chrome (Title, Source Attribution, Minimal Controls + Single SHARE Action) -->
            <div class="au-reel-footer-chrome">
              <div class="au-reel-meta-col">
                <div class="au-reel-badges-row">
                  <span class="au-reel-cat-badge">${esc(catLabel)}</span>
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

                <!-- Single Social Action: SHARE into Feed Chat -->
                <button type="button" class="au-reel-share-btn" data-reel-action="share" aria-label="Share reel to Feed Chat">
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                  <span>Share</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Side Vertical Navigation Controls (Desktop & Quick Touch Tap) -->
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
          render();
          if (state.playerMountedVideoId !== getCurrentReel()?.youtube_id) mountActivePlayer();
        } else if (act === 'prev') navigateReel(-1);
        else if (act === 'next') navigateReel(1);
        else if (act === 'retry') fetchReelsPage(true);
        else if (act === 'admin-sync') triggerAdminDiscoverySync();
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
        const pop = containerEl?.querySelector('.au-reel-speed-popover');
        if (pop) pop.remove();
      };
    });

    // Long-press 2× acceleration on dedicated Hold button (works cleanly on mobile & desktop without interfering with swipe or YouTube iframe)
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

    // Draggable progress seek bar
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

    // Touch vertical swipe up/down & mouse wheel on outer Reels body (never blocks YouTube iframe taps)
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
        if (state.active && state.reels.length === 0) fetchReelsPage(true);
      };
      offlineBound = () => {
        state.offline = true;
        if (state.active) render();
      };
      window.addEventListener('online', onlineBound);
      window.addEventListener('offline', offlineBound);
    }
  }

  return {
    mount(el, callbacks = {}) {
      containerEl = el;
      onShareRequest = callbacks.onShare || null;
      onReturnToChat = callbacks.onReturnToChat || null;
      state.active = true;
      attachGlobalListeners();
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
    getCurrentReel
  };
}
