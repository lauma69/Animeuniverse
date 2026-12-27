// ============================================================================
// ANIME UNIVERSE — VTuber Star Rating & Zero-Egress Reaction Video Manager
//   - 9-tier anime-fan character reactions + animated VTuber SVG fallback
//   - Supabase Storage (`rating_reaction`) discovery via `get_rating_reactions` RPC
//     + storage list fallback (24h localStorage manifest cache, 1h empty-bucket TTL)
//   - Strict Zero-Loop-Egress playback: single full fetch per clip -> Cache API
//     (`rating-reaction-video-cache-v1`) -> local `blob:` ObjectURL played via
//     <video autoplay loop muted playsinline> (0 Supabase bytes on loops/reopens)
// ============================================================================

const REACTION_MANIFEST_KEY = 'au_rating_reactions_manifest_v1';
const REACTION_VIDEO_CACHE = 'rating-reaction-video-cache-v1';
const REACTION_MANIFEST_TTL_MS = 24 * 60 * 60 * 1000; // 24h when non-empty
const REACTION_EMPTY_TTL_MS = 60 * 60 * 1000; // 1h when bucket is empty
const REACTION_BUCKETS = ['rating_reaction', 'rating-reaction'];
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
    return {
      key: 'idle',
      tierKey,
      quote,
      show: ['blush-soft', 'eyes-normal', 'brows-normal', 'mouth-idle']
    };
  }
  if (tierKey === 'masterpiece') {
    return {
      key: 'masterpiece',
      tierKey,
      quote,
      show: ['fx-masterpiece-bg', 'blush-strong', 'eyes-starry', 'brows-happy', 'mouth-masterpiece']
    };
  }
  if (tierKey === 'excellent' || tierKey === 'great' || tierKey === 'good') {
    return {
      key: 'happy',
      tierKey,
      quote,
      show: ['blush-strong', 'eyes-normal', 'brows-happy', 'mouth-happy']
    };
  }
  if (tierKey === 'average') {
    return {
      key: 'average',
      tierKey,
      quote,
      show: ['fx-average-bg', 'blush-soft', 'eyes-normal', 'brows-normal', 'mouth-idle']
    };
  }
  if (tierKey === 'belowavg' || tierKey === 'boring') {
    return {
      key: 'bored',
      tierKey,
      quote,
      show: ['fx-sigh', 'eyes-bored', 'brows-bored', 'mouth-bored']
    };
  }
  return {
    key: 'terrible',
    tierKey,
    quote,
    show: ['fx-terrible-bg', 'fx-forehead-gloom', 'fx-sweatdrop', 'eyes-shocked', 'brows-shocked', 'mouth-shocked']
  };
}

function getTierCandidateTokens(tierKey, moodKey) {
  const map = {
    masterpiece: ['masterpiece', 'cinema', 'peak', '5star', '5_0', 'happy', 'idle'],
    excellent: ['excellent', 'happy', 'great', '45', 'masterpiece', 'idle'],
    great: ['great', 'happy', 'excellent', '4star', 'good', 'idle'],
    good: ['good', 'happy', 'worth', '35', 'average', 'idle'],
    average: ['average', 'avg', 'neutral', 'ok', '3star', 'idle'],
    belowavg: ['belowavg', 'below_avg', 'bored', 'boring', 'average'],
    boring: ['boring', 'bored', 'belowavg', '2star', 'sleepy'],
    bad: ['bad', 'terrible', 'shocked', 'waste', 'sad', '1star'],
    terrible: ['terrible', 'waste', 'shocked', 'bad', '0star', '1star'],
    idle: ['idle', 'unrated', 'default', 'neutral', 'average']
  };
  const base = map[tierKey] || [tierKey, moodKey, 'idle'];
  const combined = [...base];
  if (moodKey && !combined.includes(moodKey)) combined.push(moodKey);
  return combined;
}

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
    const bucket = encodeURIComponent(bucketName || 'rating_reaction');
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
      if (parsed && Array.isArray(parsed.items)) {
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
      const bucketName = String(raw.bucket_name || 'rating_reaction').trim();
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
    if (persist) {
      this.fetchedAt = Date.now();
      try {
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
    return null;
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
        // 1) Check persistent Cache API first — 0 Supabase egress across loops, page switches, and sessions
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

        // 2) Single full GET fetch (no Range requests -> avoids repeated partial egress bursts)
        const res = await fetch(remoteUrl, { mode: 'cors', credentials: 'omit' });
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

  async attachStageMedia(stageEl, tierKey, moodKey) {
    if (!stageEl || !stageEl.isConnected) return;
    const frameEl = stageEl.querySelector('.vtuber-avatar-frame');
    const videoEl = stageEl.querySelector('.vtuber-reaction-video');
    const imgEl = stageEl.querySelector('.vtuber-reaction-img');
    if (!frameEl || !videoEl || !imgEl) return;

    stageEl.dataset.targetTier = tierKey;
    stageEl.dataset.targetMood = moodKey;

    await this.ensureManifest(false);
    if (!stageEl.isConnected) return;

    // Resolve using latest requested tier/mood in case slider scrubbed while manifest loaded
    const activeTier = stageEl.dataset.targetTier || tierKey;
    const activeMood = stageEl.dataset.targetMood || moodKey;
    const item = this.resolveReactionItem(activeTier, activeMood);

    if (!item) {
      delete stageEl.dataset.activeRemoteUrl;
      frameEl.classList.remove('has-reaction-video', 'has-reaction-img');
      try {
        videoEl.pause();
        if (videoEl.getAttribute('src')) videoEl.removeAttribute('src');
        if (imgEl.getAttribute('src')) imgEl.removeAttribute('src');
      } catch (_) {}
      return;
    }

    // Already playing/displaying this exact reaction clip -> keep looping uninterrupted
    if (stageEl.dataset.activeRemoteUrl === item.url && (frameEl.classList.contains('has-reaction-video') || frameEl.classList.contains('has-reaction-img'))) {
      if (frameEl.classList.contains('has-reaction-video') && videoEl.paused) {
        videoEl.play().catch(() => {});
      }
      return;
    }

    const requestSeq = String((Number(stageEl.dataset.mediaSeq || 0) + 1));
    stageEl.dataset.mediaSeq = requestSeq;

    const resolved = await this.ensureLocalBlobUrl(item);
    if (!stageEl.isConnected || stageEl.dataset.mediaSeq !== requestSeq) return;
    if (!resolved || !resolved.blobUrl) {
      frameEl.classList.remove('has-reaction-video', 'has-reaction-img');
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

export function renderVtuberSvgHtml(showList = ['blush-soft', 'eyes-normal', 'brows-normal', 'mouth-idle']) {
  const has = (cls) => (showList.includes(cls) ? ' visible' : '');
  return `
    <svg class="vtuber-svg" viewBox="0 0 120 112" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="au-vt-hair" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#282E42" />
          <stop offset="65%" stop-color="#191D2A" />
          <stop offset="100%" stop-color="#11141E" />
        </linearGradient>
        <linearGradient id="au-vt-hoodie" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#212636" />
          <stop offset="100%" stop-color="#12151F" />
        </linearGradient>
        <linearGradient id="au-vt-gold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#F6E3A1" />
          <stop offset="55%" stop-color="#E3C46B" />
          <stop offset="100%" stop-color="#B8933A" />
        </linearGradient>
        <linearGradient id="au-vt-eye-gold" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#4B3410" />
          <stop offset="50%" stop-color="#D9A83E" />
          <stop offset="100%" stop-color="#F7E39B" />
        </linearGradient>
        <radialGradient id="au-vt-blush" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#F472B6" stop-opacity="0.72" />
          <stop offset="100%" stop-color="#F472B6" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="au-vt-gloom" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#4C1D95" stop-opacity="0.75" />
          <stop offset="100%" stop-color="#4C1D95" stop-opacity="0" />
        </linearGradient>
      </defs>

      <g class="mood-layer fx-masterpiece-bg${has('fx-masterpiece-bg')}">
        <ellipse class="fx-halo" cx="60" cy="24" rx="22" ry="5.5" fill="none" stroke="url(#au-vt-gold)" stroke-width="2" />
        <path class="fx-sparkle" d="M16 26 L18 32 L24 34 L18 36 L16 42 L14 36 L8 34 L14 32 Z" fill="#F6E3A1" />
        <path class="fx-sparkle" style="animation-delay:0.4s" d="M103 22 L105 27 L110 29 L105 31 L103 36 L101 31 L96 29 L101 27 Z" fill="#E3C46B" />
        <path class="fx-sparkle" style="animation-delay:0.8s" d="M98 62 L99.5 66 L103.5 67.5 L99.5 69 L98 73 L96.5 69 L92.5 67.5 L96.5 66 Z" fill="#F6E3A1" />
        <path class="fx-sparkle" style="animation-delay:0.25s" d="M22 66 L23.5 70 L27.5 71.5 L23.5 73 L22 77 L20.5 73 L16.5 71.5 L20.5 70 Z" fill="#E3C46B" />
      </g>

      <g class="mood-layer fx-average-bg${has('fx-average-bg')}">
        <path class="fx-float" d="M97 26 L99 30 L103 31.5 L99 33 L97 37 L95 33 L91 31.5 L95 30 Z" fill="#E3C46B" opacity="0.7" />
        <circle class="fx-float" style="animation-delay:0.6s" cx="105" cy="46" r="2.2" fill="#F3DA8A" opacity="0.6" />
      </g>

      <g class="mood-layer fx-terrible-bg${has('fx-terrible-bg')}">
        <g class="fx-gloom" stroke="#8B5CF6" stroke-width="2" stroke-linecap="round" fill="none">
          <path d="M18 16 Q21 23 18 30 Q15 37 18 44" />
          <path d="M26 14 Q29 20 26 26 Q23 32 26 38" />
          <path d="M94 14 Q97 20 94 26 Q91 32 94 38" />
          <path d="M102 18 Q105 24 102 31 Q99 38 102 44" />
        </g>
      </g>

      <g class="vtuber-rig">
        <path d="M28 52 C24 72 22 92 26 112 L94 112 C98 92 96 72 92 52 C92 24 78 14 60 14 C42 14 28 24 28 52 Z" fill="url(#au-vt-hair)" />
        <path d="M31 66 C30 78 31 86 35 92 L40 84 Z" fill="#D4AE54" opacity="0.55" />
        <path d="M89 66 C90 78 89 86 85 92 L80 84 Z" fill="#D4AE54" opacity="0.55" />

        <rect x="53" y="75" width="14" height="14" rx="4" fill="#F8DAC8" />
        <path d="M53 79 Q60 84 67 79 L67 75 L53 75 Z" fill="#E3BCA6" opacity="0.55" />

        <path d="M20 112 C22 95 36 86 51 84 L69 84 C84 86 98 95 100 112 Z" fill="url(#au-vt-hoodie)" stroke="#2F364A" stroke-width="1" />
        <path d="M40 88 Q60 100 80 88" fill="none" stroke="url(#au-vt-gold)" stroke-width="2.2" stroke-linecap="round" />
        <path d="M51 94 L51 110 M69 94 L69 110" stroke="url(#au-vt-gold)" stroke-width="1.6" stroke-linecap="round" />
        <circle cx="51" cy="109" r="2" fill="#E3C46B" />
        <circle cx="69" cy="109" r="2" fill="#E3C46B" />
        <path d="M60 95 L60 112" stroke="#E3C46B" stroke-width="1.2" stroke-dasharray="2.5 2.5" opacity="0.7" />

        <path d="M36 47 C36 33 46 27 60 27 C74 27 84 33 84 47 C84 63 73 77 60 79 C47 77 36 63 36 47 Z" fill="#FCE2D2" />
        <path d="M48 73 Q60 80 72 73 Q60 76 48 73 Z" fill="#E8BFA9" opacity="0.55" />

        <path class="mood-layer fx-forehead-gloom${has('fx-forehead-gloom')}" d="M36 44 C36 32 46 27 60 27 C74 27 84 32 84 44 L84 52 C70 50 50 50 36 52 Z" fill="url(#au-vt-gloom)" />

        <g class="mood-layer blush-soft${has('blush-soft')}">
          <ellipse cx="44" cy="61" rx="6.5" ry="3.4" fill="url(#au-vt-blush)" opacity="0.55" />
          <ellipse cx="76" cy="61" rx="6.5" ry="3.4" fill="url(#au-vt-blush)" opacity="0.55" />
        </g>
        <g class="mood-layer blush-strong${has('blush-strong')}">
          <ellipse cx="43.5" cy="61.5" rx="8" ry="4.2" fill="url(#au-vt-blush)" />
          <ellipse cx="76.5" cy="61.5" rx="8" ry="4.2" fill="url(#au-vt-blush)" />
          <path d="M40 60 L38.5 63 M43.5 60 L42 63 M47 60 L45.5 63" stroke="#EC4899" stroke-width="0.9" stroke-linecap="round" opacity="0.65" />
          <path d="M73 60 L71.5 63 M76.5 60 L75 63 M80 60 L78.5 63" stroke="#EC4899" stroke-width="0.9" stroke-linecap="round" opacity="0.65" />
        </g>

        <g class="eye-blink-group">
          <g class="mood-layer eyes-normal${has('eyes-normal')}">
            <ellipse cx="47.5" cy="54" rx="5.6" ry="6.2" fill="#FFFFFF" />
            <ellipse cx="47.5" cy="54.6" rx="4.4" ry="5" fill="url(#au-vt-eye-gold)" />
            <circle cx="47.5" cy="54.8" r="2.1" fill="#2A1D0A" />
            <circle cx="45.8" cy="52.4" r="1.6" fill="#FFFFFF" />
            <circle cx="49.5" cy="56.5" r="0.8" fill="#FFFFFF" />
            <path d="M41.5 50.5 Q47.5 46.2 53.5 50.5" fill="none" stroke="#191D2A" stroke-width="2.1" stroke-linecap="round" />

            <ellipse cx="72.5" cy="54" rx="5.6" ry="6.2" fill="#FFFFFF" />
            <ellipse cx="72.5" cy="54.6" rx="4.4" ry="5" fill="url(#au-vt-eye-gold)" />
            <circle cx="72.5" cy="54.8" r="2.1" fill="#2A1D0A" />
            <circle cx="70.8" cy="52.4" r="1.6" fill="#FFFFFF" />
            <circle cx="74.5" cy="56.5" r="0.8" fill="#FFFFFF" />
            <path d="M66.5 50.5 Q72.5 46.2 78.5 50.5" fill="none" stroke="#191D2A" stroke-width="2.1" stroke-linecap="round" />
          </g>

          <g class="mood-layer eyes-starry${has('eyes-starry')}">
            <ellipse cx="47.5" cy="54" rx="6" ry="6.8" fill="#FFFFFF" />
            <ellipse cx="47.5" cy="54.5" rx="4.9" ry="5.6" fill="url(#au-vt-eye-gold)" />
            <path d="M47.5 49.5 L49 53.2 L52.5 54.5 L49 55.8 L47.5 59.5 L46 55.8 L42.5 54.5 L46 53.2 Z" fill="#FFF9DB" />
            <circle cx="45.2" cy="51.6" r="1.4" fill="#FFFFFF" />
            <path d="M41 50.2 Q47.5 45.2 54 50.2" fill="none" stroke="#191D2A" stroke-width="2.2" stroke-linecap="round" />

            <ellipse cx="72.5" cy="54" rx="6" ry="6.8" fill="#FFFFFF" />
            <ellipse cx="72.5" cy="54.5" rx="4.9" ry="5.6" fill="url(#au-vt-eye-gold)" />
            <path d="M72.5 49.5 L74 53.2 L77.5 54.5 L74 55.8 L72.5 59.5 L71 55.8 L67.5 54.5 L71 53.2 Z" fill="#FFF9DB" />
            <circle cx="70.2" cy="51.6" r="1.4" fill="#FFFFFF" />
            <path d="M66 50.2 Q72.5 45.2 79 50.2" fill="none" stroke="#191D2A" stroke-width="2.2" stroke-linecap="round" />
          </g>

          <g class="mood-layer eyes-bored${has('eyes-bored')}">
            <path d="M42 53 L53 53 A5.2 4.8 0 0 1 42 53 Z" fill="#FFFFFF" />
            <path d="M43.5 53 L51.5 53 A3.8 3.6 0 0 1 43.5 53 Z" fill="url(#au-vt-eye-gold)" />
            <circle cx="47.5" cy="54.5" r="1.4" fill="#2A1D0A" />
            <path d="M41.5 52.8 L53.5 52.8" stroke="#191D2A" stroke-width="2.2" stroke-linecap="round" />

            <path d="M67 53 L78 53 A5.2 4.8 0 0 1 67 53 Z" fill="#FFFFFF" />
            <path d="M68.5 53 L76.5 53 A3.8 3.6 0 0 1 68.5 53 Z" fill="url(#au-vt-eye-gold)" />
            <circle cx="72.5" cy="54.5" r="1.4" fill="#2A1D0A" />
            <path d="M66.5 52.8 L78.5 52.8" stroke="#191D2A" stroke-width="2.2" stroke-linecap="round" />
          </g>

          <g class="mood-layer eyes-shocked${has('eyes-shocked')}">
            <ellipse cx="47.5" cy="54.5" rx="5.8" ry="6.2" fill="#FFFFFF" />
            <ellipse cx="47.5" cy="55" rx="3.4" ry="3.8" fill="#6D5CAE" />
            <circle cx="47.5" cy="55" r="1.4" fill="#1E1B4B" />
            <circle cx="45.8" cy="52.6" r="1.7" fill="#FFFFFF" />
            <path d="M42 59.5 Q47.5 62.5 53 59.5" fill="none" stroke="#93C5FD" stroke-width="2.2" stroke-linecap="round" />
            <path d="M42.5 60 Q41 64 42 66.5" fill="none" stroke="#BAE6FD" stroke-width="1.6" stroke-linecap="round" />
            <path d="M41.5 50.8 Q47.5 47.6 53.5 50.8" fill="none" stroke="#191D2A" stroke-width="2" stroke-linecap="round" />

            <ellipse cx="72.5" cy="54.5" rx="5.8" ry="6.2" fill="#FFFFFF" />
            <ellipse cx="72.5" cy="55" rx="3.4" ry="3.8" fill="#6D5CAE" />
            <circle cx="72.5" cy="55" r="1.4" fill="#1E1B4B" />
            <circle cx="70.8" cy="52.6" r="1.7" fill="#FFFFFF" />
            <path d="M67 59.5 Q72.5 62.5 78 59.5" fill="none" stroke="#93C5FD" stroke-width="2.2" stroke-linecap="round" />
            <path d="M77.5 60 Q79 64 78 66.5" fill="none" stroke="#BAE6FD" stroke-width="1.6" stroke-linecap="round" />
            <path d="M66.5 50.8 Q72.5 47.6 78.5 50.8" fill="none" stroke="#191D2A" stroke-width="2" stroke-linecap="round" />
          </g>
        </g>

        <g class="mood-layer brows-normal${has('brows-normal')}" stroke="#1F2433" stroke-width="1.8" stroke-linecap="round" fill="none">
          <path d="M42 44.5 Q47.5 42.5 53 44.5" />
          <path d="M67 44.5 Q72.5 42.5 78 44.5" />
        </g>
        <g class="mood-layer brows-happy${has('brows-happy')}" stroke="#1F2433" stroke-width="1.9" stroke-linecap="round" fill="none">
          <path d="M41.5 42.5 Q47.5 39.5 53.5 42.5" />
          <path d="M66.5 42.5 Q72.5 39.5 78.5 42.5" />
        </g>
        <g class="mood-layer brows-bored${has('brows-bored')}" stroke="#1F2433" stroke-width="1.8" stroke-linecap="round" fill="none">
          <path d="M42 47 L53 47" />
          <path d="M67 47 L78 47" />
        </g>
        <g class="mood-layer brows-shocked${has('brows-shocked')}" stroke="#1F2433" stroke-width="1.8" stroke-linecap="round" fill="none">
          <path d="M42 46 L53 42.5" />
          <path d="M78 46 L67 42.5" />
        </g>

        <g class="mood-layer mouth-idle${has('mouth-idle')}">
          <path d="M55.5 67.5 Q60 70.5 64.5 67.5" fill="none" stroke="#8C4E48" stroke-width="1.8" stroke-linecap="round" />
        </g>
        <g class="mood-layer mouth-masterpiece${has('mouth-masterpiece')}">
          <path d="M52.5 65.5 Q60 75 67.5 65.5 Q60 67.2 52.5 65.5 Z" fill="#C94A5A" stroke="#7A2D38" stroke-width="1.2" />
          <path d="M55 70 Q60 74.2 65 70 Q60 68.2 55 70 Z" fill="#F48A97" />
        </g>
        <g class="mood-layer mouth-happy${has('mouth-happy')}">
          <path d="M54 66 Q60 72.5 66 66 Z" fill="#D45B6A" stroke="#8C3A45" stroke-width="1.1" />
        </g>
        <g class="mood-layer mouth-bored${has('mouth-bored')}">
          <path d="M55.5 69 Q60 67.5 64.5 69" fill="none" stroke="#8C4E48" stroke-width="1.8" stroke-linecap="round" />
        </g>
        <g class="mood-layer mouth-shocked${has('mouth-shocked')}">
          <path d="M53.5 68.5 Q56.5 65.8 60 68.5 Q63.5 71.2 66.5 68.5" fill="none" stroke="#7A2D38" stroke-width="1.9" stroke-linecap="round" />
        </g>

        <path class="mood-layer fx-sweatdrop fx-float${has('fx-sweatdrop')}" d="M84 44 Q88 50 84 53 Q80 50 84 44 Z" fill="#BAE6FD" stroke="#60A5FA" stroke-width="0.9" />

        <g class="mood-layer fx-sigh fx-float${has('fx-sigh')}">
          <circle cx="88" cy="64" r="3" fill="#CBD5E1" opacity="0.55" />
          <circle cx="93" cy="61" r="4.2" fill="#E2E8F0" opacity="0.45" />
        </g>

        <path d="M29 44 C31 24 44 15 60 15 C76 15 89 24 91 44 L86 48 C83 38 77 33 73 42 C68 32 62 34 60 44 C56 34 50 32 45 43 C42 35 37 37 34 48 Z" fill="url(#au-vt-hair)" />
        <path d="M38 29 Q50 23 60 25 Q70 23 82 29" fill="none" stroke="#4B556E" stroke-width="1.6" stroke-linecap="round" opacity="0.5" />

        <g stroke="url(#au-vt-gold)" stroke-width="2" stroke-linecap="round">
          <line x1="76" y1="30" x2="84" y2="33" />
          <line x1="74.5" y1="34" x2="82.5" y2="37" />
        </g>
        <path d="M38 30 L39.5 33.5 L43 35 L39.5 36.5 L38 40 L36.5 36.5 L33 35 L36.5 33.5 Z" fill="url(#au-vt-gold)" />

        <path d="M27 52 C27 24 40 12 60 12 C80 12 93 24 93 52" fill="none" stroke="#1C202E" stroke-width="5.5" stroke-linecap="round" />
        <path d="M27 52 C27 24 40 12 60 12 C80 12 93 24 93 52" fill="none" stroke="url(#au-vt-gold)" stroke-width="1.6" stroke-linecap="round" />
        <rect x="21" y="45" width="11" height="22" rx="5.5" fill="#181C27" stroke="url(#au-vt-gold)" stroke-width="1.8" />
        <circle cx="26.5" cy="56" r="3.2" fill="none" stroke="#E3C46B" stroke-width="1.2" opacity="0.85" />
        <rect x="88" y="45" width="11" height="22" rx="5.5" fill="#181C27" stroke="url(#au-vt-gold)" stroke-width="1.8" />
        <circle cx="93.5" cy="56" r="3.2" fill="none" stroke="#E3C46B" stroke-width="1.2" opacity="0.85" />
      </g>
    </svg>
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
        ${renderVtuberSvgHtml(cfg.show)}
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

  stageEl.querySelectorAll('.mood-layer').forEach((layer) => {
    const isVisible = cfg.show.some((cls) => layer.classList.contains(cls));
    layer.classList.toggle('visible', isVisible);
  });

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
