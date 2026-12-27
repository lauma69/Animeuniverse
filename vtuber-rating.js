// ============================================================================
// ANIME UNIVERSE — VTuber Star Rating & Zero-Egress Reaction Video Manager
//   - 9-tier anime-fan speech reactions + storage-backed looping video stage
//   - Discovers uploaded clips from Supabase Storage (`Rating_reaction` /
//     `rating_reaction`) via `get_rating_reactions` RPC + storage list fallback
//   - Never locks out an empty manifest (only 24h-caches non-empty catalogs)
//   - Strict Zero-Loop-Egress playback: single full fetch per clip -> Cache API
//     (`rating-reaction-video-cache-v1`) -> local `blob:` ObjectURL played via
//     <video autoplay loop muted playsinline> (0 Supabase bytes on loops/reopens)
// ============================================================================

const REACTION_MANIFEST_KEY = 'au_rating_reactions_manifest_v2';
const REACTION_VIDEO_CACHE = 'rating-reaction-video-cache-v1';
const REACTION_MANIFEST_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days when non-empty
const REACTION_EMPTY_TTL_MS = 5 * 60 * 1000; // 5m in-memory only if empty/pending
const REACTION_BUCKETS = ['Rating_reaction', 'rating_reaction', 'Rating_Reaction', 'rating-reaction'];
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i;
const ANIM_IMG_EXT_RE = /\.(gif|webp|apng)$/i;
const SUPPORTED_REACTION_EXT_RE = /\.(mp4|webm|mov|m4v|gif|webp|apng)$/i;

export const VTUBER_TIER_QUOTES = {
  idle: 'How did this one hit you? Drop your honest verdict.',
  terrible: 'Oof... my eyes! What did we just watch? Skip this immediately.',
  bad: "Yeah, that really didn't land. Tough one to sit through.",
  boring: 'I was fighting for my life trying to stay awake halfway through.',
  belowavg: 'Had a couple ideas, but it just never clicked for me.',
  average: 'Not bad, not crazy either. Decent background watch.',
  good: 'Actually had a good time with this! Definitely worth the watch.',
  great: "Okay, this one cooked! Really glad I didn't sleep on it.",
  excellent: 'Seriously impressive from start to finish. Total standout!',
  masterpiece: 'Absolute peak cinema! Instant hall-of-fame favorite!'
};

export function normalizeVtuberStars(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const scaled = num > 5.0 ? num / 2.0 : num;
  const rounded = Math.round(scaled * 10) / 10;
  return Number(Math.min(5.0, Math.max(0.1, rounded)).toFixed(1));
}

export function getVtuberTierKey(rawStars) {
  const val = normalizeVtuberStars(rawStars);
  if (val === null) return 'idle';
  if (val >= 4.6) return 'masterpiece';
  if (val >= 4.2) return 'excellent';
  if (val >= 3.8) return 'great';
  if (val >= 3.3) return 'good';
  if (val >= 2.8) return 'average';
  if (val >= 2.3) return 'belowavg';
  if (val >= 1.8) return 'boring';
  if (val >= 1.3) return 'bad';
  return 'terrible';
}

export function getVtuberTierLabel(rawStars) {
  const val = normalizeVtuberStars(rawStars);
  if (val === null) return '';
  if (val >= 4.6) return 'Masterpiece';
  if (val >= 4.2) return 'Excellent';
  if (val >= 3.8) return 'Great';
  if (val >= 3.3) return 'Good';
  if (val >= 2.8) return 'Average';
  if (val >= 2.3) return 'Below Avg';
  if (val >= 1.8) return 'Boring';
  if (val >= 1.3) return 'Bad';
  return 'Terrible';
}

export function getVtuberMoodConfig(rawStars) {
  const tierKey = getVtuberTierKey(rawStars);
  const quote = VTUBER_TIER_QUOTES[tierKey] || VTUBER_TIER_QUOTES.idle;
  if (tierKey === 'idle') {
    return { key: 'idle', tierKey, quote, label: 'Ready' };
  }
  if (tierKey === 'masterpiece') {
    return { key: 'masterpiece', tierKey, quote, label: 'Masterpiece' };
  }
  if (tierKey === 'excellent' || tierKey === 'great' || tierKey === 'good') {
    return { key: 'happy', tierKey, quote, label: getVtuberTierLabel(rawStars) };
  }
  if (tierKey === 'average') {
    return { key: 'average', tierKey, quote, label: 'Average' };
  }
  if (tierKey === 'belowavg' || tierKey === 'boring') {
    return { key: 'bored', tierKey, quote, label: getVtuberTierLabel(rawStars) };
  }
  return { key: 'terrible', tierKey, quote, label: getVtuberTierLabel(rawStars) };
}

function getTierCandidateTokens(tierKey, moodKey) {
  const map = {
    masterpiece: ['masterpiece', 'cinema', 'peak', '5star', '5_0', '5', 'ecstatic', 'excited', 'love', 'hyped', 'sparkles', 'happy', 'idle'],
    excellent: ['excellent', '45', '4_5', 'happy', 'excited', 'joy', 'great', '5star', 'masterpiece', 'idle'],
    great: ['great', '4star', '4_0', '4', 'happy', 'smile', 'cheer', 'excellent', 'good', 'idle'],
    good: ['good', '35', '3_5', 'happy', 'smile', 'nice', 'thumbs', 'worth', 'average', 'idle'],
    average: ['average', 'avg', 'neutral', 'ok', 'meh', '3star', '3_0', '3', 'hmm', 'think', 'idle'],
    belowavg: ['belowavg', 'below_avg', 'below_average', '25', '2_5', 'bored', 'boring', 'meh', 'shrug', 'average'],
    boring: ['boring', 'bored', 'sleepy', 'yawn', 'tired', '2star', '2_0', '2', 'sigh', 'belowavg'],
    bad: ['bad', '15', '1_5', 'disappointed', 'sad', 'cry', 'angry', 'annoyed', 'terrible', 'shocked', 'waste', '1star', '1'],
    terrible: ['terrible', 'awful', 'worst', 'trash', 'oof', 'despair', 'cry', 'crying', 'shocked', 'angry', 'mad', 'bad', '0star', '1star', '1', '0'],
    idle: ['idle', 'unrated', 'default', 'neutral', 'wait', 'waiting', 'intro', 'average']
  };
  const base = map[tierKey] || [tierKey, moodKey, 'idle'];
  const combined = [...base];
  if (moodKey && !combined.includes(moodKey)) combined.push(moodKey);
  return combined;
}

const TIER_POSITION_ORDER = [
  'terrible',
  'bad',
  'boring',
  'belowavg',
  'average',
  'idle',
  'good',
  'great',
  'excellent',
  'masterpiece'
];

function normalizeReactionSlug(raw) {
  return String(raw || '')
    .replace(/^.*\//, '')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function compactReactionToken(raw) {
  return normalizeReactionSlug(raw).replace(/_/g, '');
}

let bridgeConfig = {
  getBaseUrl: () => '',
  getPublicKey: () => '',
  getAccessToken: () => '',
  supabaseRequest: null
};

export function configureRatingReactionBridge(cfg = {}) {
  bridgeConfig = { ...bridgeConfig, ...cfg };
}

function setStagePlaceholderStatus(frameEl, statusText) {
  const statusEl = frameEl?.querySelector('.vtuber-video-placeholder-status');
  if (statusEl) {
    statusEl.textContent = statusText;
  }
}

export const RatingReactionVideoManager = {
  items: [],
  fetchedAt: 0,
  loadedFromStorage: false,
  manifestPromise: null,
  blobUrlByRemoteUrl: new Map(),
  pendingFetchByUrl: new Map(),
  failedUrls: new Set(),

  buildPublicUrl(bucketName, storagePath) {
    const base = String(bridgeConfig.getBaseUrl?.() || '').replace(/\/+$/, '');
    if (!base) return '';
    const bucket = encodeURIComponent(bucketName || 'Rating_reaction');
    const cleanPath = String(storagePath || '')
      .replace(/^\/+/, '')
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${base}/storage/v1/object/public/${bucket}/${cleanPath}`;
  },

  hydrateManifest() {
    if (this.loadedFromStorage) return;
    this.loadedFromStorage = true;
    try {
      const raw = localStorage.getItem(REACTION_MANIFEST_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
        this.fetchedAt = Number(parsed.fetchedAt || 0);
        this.applyItems(parsed.items, false);
      }
    } catch (_) {}
  },

  applyItems(rawList, persist = true) {
    const normalized = [];
    const seenPath = new Set();
    for (const raw of rawList || []) {
      const storagePath = String(raw.storage_path || raw.name || '').trim();
      if (!storagePath || !SUPPORTED_REACTION_EXT_RE.test(storagePath)) continue;
      const bucketName = String(raw.bucket_name || 'Rating_reaction').trim();
      const key = `${bucketName}:${storagePath}`;
      if (seenPath.has(key)) continue;
      seenPath.add(key);

      const fileName = String(raw.file_name || storagePath.replace(/^.*\//, '')).trim();
      const slug = normalizeReactionSlug(fileName);
      const compact = compactReactionToken(fileName);
      const url = this.buildPublicUrl(bucketName, storagePath);
      if (!url) continue;

      normalized.push({
        id: String(raw.id || slug || 'reaction').toLowerCase(),
        slug,
        compact,
        bucket_name: bucketName,
        storage_path: storagePath,
        file_name: fileName,
        mime_type: String(raw.mime_type || ''),
        isAnimatedImage: ANIM_IMG_EXT_RE.test(fileName),
        isVideo: VIDEO_EXT_RE.test(fileName),
        url
      });
    }
    this.items = normalized;
    this.fetchedAt = Date.now();
    if (persist) {
      try {
        if (normalized.length > 0) {
          localStorage.setItem(
            REACTION_MANIFEST_KEY,
            JSON.stringify({
              fetchedAt: this.fetchedAt,
              items: normalized.map((it) => ({
                id: it.id,
                bucket_name: it.bucket_name,
                storage_path: it.storage_path,
                file_name: it.file_name,
                mime_type: it.mime_type
              }))
            })
          );
        } else {
          localStorage.removeItem(REACTION_MANIFEST_KEY);
        }
      } catch (_) {}
    }
  },

  async fetchStorageListRecursive(bucket, key, token, prefix = '', depth = 0) {
    const base = String(bridgeConfig.getBaseUrl?.() || '').replace(/\/+$/, '');
    if (!base) return [];
    const collected = [];
    try {
      const res = await fetch(`${base}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          prefix,
          limit: 200,
          offset: 0,
          sortBy: { column: 'name', order: 'asc' }
        })
      });
      if (!res.ok) return collected;
      const entries = await res.json();
      if (!Array.isArray(entries) || entries.length === 0) return collected;

      for (const entry of entries) {
        const name = String(entry?.name || '').trim();
        if (!name || name.startsWith('.')) continue;
        const fullPath = prefix ? `${prefix.replace(/\/+$/, '')}/${name}` : name;
        const isFolder = entry.id === null && !entry.metadata && !SUPPORTED_REACTION_EXT_RE.test(name);
        if (isFolder && depth < 1) {
          const nested = await this.fetchStorageListRecursive(bucket, key, token, fullPath, depth + 1);
          collected.push(...nested);
        } else if (SUPPORTED_REACTION_EXT_RE.test(name)) {
          collected.push({
            id: normalizeReactionSlug(name),
            bucket_name: bucket,
            storage_path: fullPath,
            file_name: name,
            mime_type: entry?.metadata?.mimetype || ''
          });
        }
      }
    } catch (_) {}
    return collected;
  },

  async fetchStorageFallback() {
    const key = String(bridgeConfig.getPublicKey?.() || '').trim();
    if (!key) return [];
    const token = String(bridgeConfig.getAccessToken?.() || key).trim();
    for (const bucket of REACTION_BUCKETS) {
      const rows = await this.fetchStorageListRecursive(bucket, key, token, '', 0);
      if (rows.length > 0) return rows;
    }
    return [];
  },

  async ensureManifest(force = false) {
    this.hydrateManifest();
    const age = Date.now() - Number(this.fetchedAt || 0);
    const hasItems = this.items.length > 0;
    const ttl = hasItems ? REACTION_MANIFEST_TTL_MS : REACTION_EMPTY_TTL_MS;
    if (!force && this.fetchedAt > 0 && age < ttl) {
      return this.items;
    }
    if (this.manifestPromise) return this.manifestPromise;

    this.manifestPromise = (async () => {
      try {
        let fetched = [];
        if (typeof bridgeConfig.supabaseRequest === 'function') {
          try {
            const data = await bridgeConfig.supabaseRequest('/rest/v1/rpc/get_rating_reactions', 'POST', {});
            if (data && Array.isArray(data.reactions)) {
              fetched = data.reactions;
            } else if (Array.isArray(data)) {
              fetched = data;
            }
          } catch (_) {}
        }
        if (!fetched.length) {
          fetched = await this.fetchStorageFallback();
        }
        this.applyItems(fetched, true);
      } catch (_) {
      } finally {
        this.manifestPromise = null;
      }
      return this.items;
    })();
    return this.manifestPromise;
  },

  resolveReactionItem(tierKey, moodKey) {
    this.hydrateManifest();
    const usable = this.items.filter((it) => it && it.url && !this.failedUrls.has(it.url));
    if (!usable.length) return null;

    const candidates = getTierCandidateTokens(tierKey, moodKey);
    for (const rawToken of candidates) {
      const tokenCompact = compactReactionToken(rawToken);
      const tokenSlug = normalizeReactionSlug(rawToken);
      const exact = usable.find(
        (it) => it.compact === tokenCompact || it.slug === tokenSlug || it.id === tokenSlug
      );
      if (exact) return exact;
    }
    for (const rawToken of candidates) {
      const tokenCompact = compactReactionToken(rawToken);
      if (tokenCompact.length < 3) continue;
      const prefix = usable.find(
        (it) =>
          it.compact.startsWith(tokenCompact) ||
          it.compact.endsWith(tokenCompact) ||
          it.compact.includes(tokenCompact) ||
          compactReactionToken(it.storage_path).includes(tokenCompact)
      );
      if (prefix) return prefix;
    }
    // Always pick a real clip from the bucket if clips exist under custom names
    const sorted = [...usable].sort((a, b) => a.file_name.localeCompare(b.file_name));
    const tierIdx = Math.max(0, TIER_POSITION_ORDER.indexOf(tierKey));
    const mappedIdx = Math.min(
      sorted.length - 1,
      Math.floor((tierIdx / TIER_POSITION_ORDER.length) * sorted.length)
    );
    return sorted[mappedIdx] || sorted[0];
  },

  async ensureLocalBlobUrl(item) {
    if (!item || !item.url || this.failedUrls.has(item.url)) return null;
    const remoteUrl = item.url;
    if (this.blobUrlByRemoteUrl.has(remoteUrl)) {
      return { blobUrl: this.blobUrlByRemoteUrl.get(remoteUrl), item };
    }
    if (this.pendingFetchByUrl.has(remoteUrl)) {
      return this.pendingFetchByUrl.get(remoteUrl);
    }

    const job = (async () => {
      try {
        // 1) Persistent Cache API lookup -> 0 Supabase egress on loops, nudges, and reopens
        if ('caches' in window) {
          try {
            const cache = await caches.open(REACTION_VIDEO_CACHE);
            const cachedResp = await cache.match(remoteUrl);
            if (cachedResp && cachedResp.ok) {
              const blob = await cachedResp.blob();
              if (blob && blob.size > 0) {
                const objUrl = URL.createObjectURL(blob);
                this.blobUrlByRemoteUrl.set(remoteUrl, objUrl);
                return { blobUrl: objUrl, item };
              }
            }
          } catch (_) {}
        }

        // 2) Single full GET fetch (no Range requests -> prevents repeat chunk egress)
        const res = await fetch(remoteUrl, { mode: 'cors', credentials: 'omit', cache: 'force-cache' });
        if (!res.ok) {
          this.failedUrls.add(remoteUrl);
          return null;
        }
        const blob = await res.blob();
        if (!blob || blob.size <= 0) {
          this.failedUrls.add(remoteUrl);
          return null;
        }

        if ('caches' in window) {
          try {
            const cache = await caches.open(REACTION_VIDEO_CACHE);
            const headers = new Headers();
            headers.set('Content-Type', blob.type || item.mime_type || (item.isAnimatedImage ? 'image/gif' : 'video/mp4'));
            headers.set('Cache-Control', 'public, max-age=31536000, immutable');
            await cache.put(remoteUrl, new Response(blob, { status: 200, headers }));
          } catch (_) {}
        }

        const objUrl = URL.createObjectURL(blob);
        this.blobUrlByRemoteUrl.set(remoteUrl, objUrl);
        return { blobUrl: objUrl, item };
      } catch (_) {
        this.failedUrls.add(remoteUrl);
        return null;
      } finally {
        this.pendingFetchByUrl.delete(remoteUrl);
      }
    })();

    this.pendingFetchByUrl.set(remoteUrl, job);
    return job;
  },

  async isClipLocallyCached(remoteUrl) {
    if (!remoteUrl) return false;
    if (this.blobUrlByRemoteUrl.has(remoteUrl)) return true;
    if ('caches' in window) {
      try {
        const cache = await caches.open(REACTION_VIDEO_CACHE);
        const hit = await cache.match(remoteUrl);
        return Boolean(hit && hit.ok);
      } catch (_) {}
    }
    return false;
  },

  async attachStageMedia(stageEl, tierKey, moodKey) {
    if (!stageEl || !stageEl.isConnected) return;
    const frameEl = stageEl.querySelector('.vtuber-avatar-frame');
    const videoEl = stageEl.querySelector('.vtuber-reaction-video');
    const imgEl = stageEl.querySelector('.vtuber-reaction-img');
    if (!frameEl || !videoEl || !imgEl) return;

    stageEl.dataset.targetTier = tierKey;
    stageEl.dataset.targetMood = moodKey;

    if (!frameEl.classList.contains('has-reaction-video') && !frameEl.classList.contains('has-reaction-img')) {
      setStagePlaceholderStatus(frameEl, 'Loading clip...');
    }

    await this.ensureManifest(false);
    if (!stageEl.isConnected) return;

    const activeTier = stageEl.dataset.targetTier || tierKey;
    const activeMood = stageEl.dataset.targetMood || moodKey;
    const item = this.resolveReactionItem(activeTier, activeMood);

    if (!item) {
      delete stageEl.dataset.activeRemoteUrl;
      frameEl.classList.remove('has-reaction-video', 'has-reaction-img', 'is-loading');
      setStagePlaceholderStatus(frameEl, 'Bucket clip');
      try {
        videoEl.pause();
        if (videoEl.getAttribute('src')) videoEl.removeAttribute('src');
        if (imgEl.getAttribute('src')) imgEl.removeAttribute('src');
      } catch (_) {}
      return;
    }

    if (
      stageEl.dataset.activeRemoteUrl === item.url &&
      (frameEl.classList.contains('has-reaction-video') || frameEl.classList.contains('has-reaction-img'))
    ) {
      if (frameEl.classList.contains('has-reaction-video') && videoEl.paused) {
        videoEl.play().catch(() => {});
      }
      return;
    }

    const requestSeq = String(Number(stageEl.dataset.mediaSeq || 0) + 1);
    stageEl.dataset.mediaSeq = requestSeq;

    const alreadyCached = await this.isClipLocallyCached(item.url);
    if (!stageEl.isConnected || stageEl.dataset.mediaSeq !== requestSeq) return;
    if (!alreadyCached) {
      frameEl.classList.add('is-loading');
      setStagePlaceholderStatus(frameEl, 'Caching clip...');
      await new Promise((r) => setTimeout(r, 180));
      if (!stageEl.isConnected || stageEl.dataset.mediaSeq !== requestSeq) return;
    } else {
      frameEl.classList.add('is-loading');
    }

    const resolved = await this.ensureLocalBlobUrl(item);
    if (!stageEl.isConnected || stageEl.dataset.mediaSeq !== requestSeq) return;
    frameEl.classList.remove('is-loading');

    if (!resolved || !resolved.blobUrl) {
      frameEl.classList.remove('has-reaction-video', 'has-reaction-img');
      setStagePlaceholderStatus(frameEl, 'Bucket clip');
      delete stageEl.dataset.activeRemoteUrl;
      return;
    }

    stageEl.dataset.activeRemoteUrl = item.url;
    if (item.isAnimatedImage) {
      try {
        videoEl.pause();
        if (videoEl.getAttribute('src')) videoEl.removeAttribute('src');
      } catch (_) {}
      frameEl.classList.remove('has-reaction-video');
      imgEl.onload = () => {
        if (stageEl.isConnected && stageEl.dataset.activeRemoteUrl === item.url) {
          frameEl.classList.add('has-reaction-img');
        }
      };
      imgEl.onerror = () => {
        frameEl.classList.remove('has-reaction-img');
      };
      imgEl.src = resolved.blobUrl;
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        frameEl.classList.add('has-reaction-img');
      }
    } else {
      try {
        if (imgEl.getAttribute('src')) imgEl.removeAttribute('src');
      } catch (_) {}
      frameEl.classList.remove('has-reaction-img');
      videoEl.muted = true;
      videoEl.loop = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      videoEl.onloadeddata = () => {
        if (stageEl.isConnected && stageEl.dataset.activeRemoteUrl === item.url) {
          frameEl.classList.add('has-reaction-video');
          videoEl.play().catch(() => {});
        }
      };
      videoEl.onerror = () => {
        frameEl.classList.remove('has-reaction-video');
        delete stageEl.dataset.activeRemoteUrl;
      };
      if (videoEl.src !== resolved.blobUrl) {
        videoEl.src = resolved.blobUrl;
      }
      if (videoEl.readyState >= 2) {
        frameEl.classList.add('has-reaction-video');
      }
      videoEl.play().catch(() => {});
    }
  }
};

export function renderVideoPlaceholderHtml(statusText = 'Loading clip...') {
  return `
    <div class="vtuber-video-placeholder" aria-hidden="true">
      <div class="vtuber-placeholder-ring">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="9 7 18 12 9 17 9 7" fill="currentColor" stroke="none"></polygon>
        </svg>
      </div>
      <span class="vtuber-video-placeholder-status">${escapeQuoteHtml(statusText)}</span>
    </div>
  `;
}

function escapeQuoteHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function renderVtuberStageHtml({ stageId, quoteId, stars = null, compact = false } = {}) {
  const norm = normalizeVtuberStars(stars);
  const cfg = getVtuberMoodConfig(norm);
  return `
    <div id="${stageId}" class="vtuber-stage${compact ? ' is-compact' : ''}" data-mood="${cfg.key}" data-tier="${cfg.tierKey}">
      <div class="vtuber-avatar-frame${compact ? ' is-compact' : ''}">
        ${renderVideoPlaceholderHtml('Loading clip...')}
        <video class="vtuber-reaction-video" autoplay loop muted playsinline preload="auto" aria-hidden="true"></video>
        <img class="vtuber-reaction-img" alt="" aria-hidden="true" />
      </div>
      <div class="vtuber-speech-bubble">
        <p id="${quoteId}" class="vtuber-quote">${escapeQuoteHtml(cfg.quote)}</p>
      </div>
    </div>
  `;
}

export function syncVtuberStageEl(stageEl, rawStars) {
  if (!stageEl) return;
  const cfg = getVtuberMoodConfig(rawStars);
  const prevTier = stageEl.getAttribute('data-tier') || 'idle';
  stageEl.setAttribute('data-mood', cfg.key);
  stageEl.setAttribute('data-tier', cfg.tierKey);

  const panelEl = stageEl.closest('.vtuber-rating-panel');
  if (panelEl) {
    panelEl.classList.toggle('mood-masterpiece', cfg.key === 'masterpiece');
    panelEl.classList.toggle('mood-terrible', cfg.key === 'terrible');
  }

  const quoteEl = stageEl.querySelector('.vtuber-quote');
  if (quoteEl && (cfg.tierKey !== prevTier || quoteEl.textContent !== cfg.quote)) {
    quoteEl.textContent = cfg.quote;
    quoteEl.classList.remove('speech-text-pop');
    void quoteEl.offsetWidth;
    quoteEl.classList.add('speech-text-pop');
  }

  RatingReactionVideoManager.attachStageMedia(stageEl, cfg.tierKey, cfg.key);
}

export function spawnVtuberConfetti(originEl) {
  if (!originEl || typeof originEl.getBoundingClientRect !== 'function') return;
  const rect = originEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const colors = ['#E3C46B', '#F7E5A8', '#FFFFFF', '#D1A94A'];
  for (let i = 0; i < 18; i++) {
    const p = document.createElement('span');
    p.className = 'vtuber-confetti-particle';
    const angle = (Math.PI * 2 * i) / 18 + (Math.random() - 0.5) * 0.35;
    const dist = 48 + Math.random() * 88;
    const size = 4 + Math.random() * 4;
    p.style.left = `${cx}px`;
    p.style.top = `${cy}px`;
    p.style.width = `${size}px`;
    p.style.height = `${size}px`;
    p.style.background = colors[i % colors.length];
    p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    p.style.setProperty('--dy', `${Math.sin(angle) * dist - 22}px`);
    p.style.setProperty('--dur', `${540 + Math.random() * 320}ms`);
    document.body.appendChild(p);
    p.addEventListener('animationend', () => p.remove(), { once: true });
    setTimeout(() => { if (p.parentNode) p.remove(); }, 1100);
  }
}
