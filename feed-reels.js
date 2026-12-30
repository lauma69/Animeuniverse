// ============================================================================
// ANIME UNIVERSE — Unified Fan-Made Anime Reels Feed (9:16 Shorts Experience)
// - Single unified, category-free continuous vertical 9:16 scrolling feed
// - Mixed randomized verified fan-made content (anime edits, donghua edits,
//   AMVs, music/phonk edits, velocity, transitions, fight/emotional/character)
// - Multi-signal official-source exclusion & fan-creation classifier (never
//   converts official trailers/PVs or falls back to official content)
// - Strict single active YouTube IFrame playback, mobile swipe, desktop
//   wheel/keyboard navigation, video preloading, mute/unmute, and desktop
//   fullscreen support
// - Minimal uncluttered interface (no Like, Save, Chat, or extra action icons)
// ============================================================================

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const REELS_CACHE_KEY = 'au_feed_reels_unified_cache_v4';
const REELS_MUTE_KEY = 'au_feed_reels_muted';
const REELS_DIMS_CACHE_KEY = 'au_feed_reels_dims_v2';
const REELS_LEGACY_DIMS_CACHE_KEY = 'au_feed_reels_dims_v1';
const REELS_SEED_KEY = 'au_feed_reels_seed_v1';
const REELS_VIEWED_KEY = 'au_feed_reels_viewed_v1';
const VIEWED_TTL_MS = 48 * 60 * 60 * 1000;
const SEED_TTL_MS = 20 * 60 * 1000;
const MAX_VIEWED_MEMORY = 150;

// Official studios, distributors, broadcasters, streaming platforms & music labels
const OFFICIAL_CHANNEL_RE =
  /(\b(crunchyroll|funimation|aniplex|toho\s*animation|kadokawa|kodansha|viz\s*media|shueisha|shonen\s*jump|bandai\s*namco|sunrise|pony\s*canyon|avex\s*pictures|king\s*records|lantis|sony\s*music|warner\s*bros\.?\s*japan|nbcuniversal|muse\s*asia|muse\s*indonesia|muse\s*vietnam|ani-?one|bilibili|tencent\s*video|wetv|iqiyi|youku|netflix\s*anime|netflix|kyoto\s*animation|ufotable|mappa|wit\s*studio|cloverworks|bones\s*studio|madhouse|a-1\s*pictures|toei\s*animation|pierrot|production\s*i\.?g|studio\s*trigger|tbs\s*animation|tv\s*tokyo|official\s*channel|anime\s*official)\b|\s-\s*topic$|\bvevo$)/i;

// Official trailers, teasers, PVs, promos, OP/EDs, full episodes & unedited raw uploads
const OFFICIAL_CONTENT_RE =
  /(\b(official\s+(trailer|teaser|pv|preview|opening|ending|op|ed|music\s*video|mv|lyric\s*video|clip|announcement|cm|commercial|promo|dub)|promotional\s*video|teaser\s*trailer|main\s*trailer|final\s*trailer|character\s*pv|non-?credit\s*(op|ed|opening|ending)|creditless\s*(op|ed|opening|ending)|blu-?ray\s*(cm|pv|spot)|bd\s*&\s*dvd|full\s+(episode|movie|film)|episode\s+\d+\s+(preview|full|synopsis)|web\s*preview|raw\s+clip|unedited\s+(clip|scene|footage)|anime\s+news|press\s+conference|season\s+\d+\s+trailer|cour\s+\d+\s+pv)\b|公式(PV|予告|OP|ED|アニメ)|ノンクレジット|本予告|特報|予告編|官方(预告|PV)|定档预告)/i;

const SPAM_NOISE_RE =
  /\b(casino|gambling|betting|crypto\s*signal|forex\s*bot|free\s*robux|ai\s*voice\s*cover\s*scam|reaction\s+to\s+episode|tutorial|how\s+to\s+(make|edit|twixtor)|step-by-step|project\s*file|preset\s*pack|ronaldo|messi|neymar|mbappe|football|soccer|cricket|roblox|minecraft|fortnite|valorant)\b/i;

const FAN_CRAFT_SIGNALS = [
  { re: /\btwixtor\b/i, type: 'velocity_edit' },
  { re: /\bvelocity(\s*edit)?\b/i, type: 'velocity_edit' },
  { re: /\bafter\s*effects\b|\bae\s*edit\b/i, type: 'transition_edit' },
  { re: /\balight\s*motion\b/i, type: 'transition_edit' },
  { re: /\bcapcut\b/i, type: 'anime_edit' },
  { re: /\bvideo\s*star\b|\bsony\s*vegas\b|\bpremiere\s*pro\b|\bdavinci\s*resolve\b/i, type: 'transition_edit' },
  { re: /\bflow\s*edit\b|\bshake\s*preset\b|\bcc\s*pack\b|\brsmb\b|\bflash\s*warning\b/i, type: 'transition_edit' },
  { re: /\bamv\b|\bamvs\b/i, type: 'amv' },
  { re: /\bmad\b|マッド|매드무비/i, type: 'mad_edit' },
  { re: /\bfan-?made\b|\bfan\s*edit\b|\beditz\b/i, type: 'anime_edit' },
  { re: /\bphonk\b/i, type: 'phonk_edit' },
  { re: /\btypography\s*edit\b/i, type: 'music_edit' },
  { re: /剪辑|踩点|混剪|鬼畜|편집|ايديت/i, type: 'anime_edit' }
];

const FAN_STYLE_SIGNALS = [
  { re: /\bdonghua(\s*edit)?\b|国漫|國漫|cultivation\s*edit/i, type: 'donghua_edit' },
  { re: /\banime\s*edit(s)?\b|#animeedit(s)?\b/i, type: 'anime_edit' },
  { re: /\bfight\s*edit\b|\bbattle\s*edit\b|\bsakuga\s*edit\b/i, type: 'fight_edit' },
  { re: /\bemotional\s*edit\b|\bsad\s*edit\b|\bcinematic\s*edit\b/i, type: 'emotional_edit' },
  { re: /\baesthetic\s*edit\b|\bretro\s*anime\s*edit\b/i, type: 'aesthetic_edit' },
  { re: /\bcharacter\s*edit\b/i, type: 'character_edit' },
  { re: /\bcompilation\b|\bmontage\b/i, type: 'compilation_edit' },
  { re: /\btransition(s)?\b|\bmusic\s*edit\b/i, type: 'transition_edit' },
  { re: /\b4k\s*edit\b|\b60fps\b|#amv\b|#donghua\b|#animereels?\b|#animeshorts?\b/i, type: 'anime_edit' }
];

const DONGHUA_3D_RE =
  /(\bdonghua\b|国漫|國漫|cultivation\s*edit|battle\s*through\s*the\s*heavens|\bbtth\b|soul\s*land|douluo\s*dalu|perfect\s*world|wanmei\s*shijie|renegade\s*immortal|xian\s*ni|swallowed\s*star|throne\s*of\s*seal|jade\s*dynasty|mortal'?s?\s*journey|xiao\s*yan|tang\s*san|shi\s*hao|wang\s*lin|ling\s*dong|martial\s*universe|link\s*click|fog\s*hill|3d\s*(donghua|chinese\s*animation))/i;

const AMV_MUSIC_RE =
  /(\bamv\b|\bamvs\b|\bmad\b|マッド|매드무비|\bphonk\b|\btypography\s*edit\b|\bmusic\s*edit\b|\blyric\s*edit\b)/i;

const ANIME_CONTEXT_RE =
  /(\b(anime|donghua|amv|otaku|manga|sakuga|isekai|shonen|seinen|cultivation|jujutsu|kaisen|demon\s*slayer|naruto|one\s*piece|bleach|attack\s*on\s*titan|solo\s*leveling|chainsaw\s*man|dragon\s*ball|blue\s*lock|vinland|gojo|sukuna|luffy|zoro|itachi|madara|tanjiro|goku|jinwoo|xiao\s*yan|btth|soul\s*land|tang\s*san|martial\s*universe|renegade\s*immortal|perfect\s*world|swallowed\s*star|throne\s*of\s*seal|shi\s*hao|wang\s*lin|aizen|ichigo|kashimo|levi|mikasa|sung\s*jinwoo|frieren|saitama|link\s*click|fog\s*hill)\b|アニメ|애니|国漫|國漫|انمي)/i;

const CREATOR_CHANNEL_RE =
  /(edit|edits|editz|amv|amvs|vfx|fx|motion|mad|studio|cuts|ae|phonk|otaku|senpai|kun|chan|donghua|anime|3d)/i;

function resolveDistributionBucket(contentType, text = '') {
  const ct = String(contentType || '').toLowerCase();
  if (ct === 'donghua_3d' || ct === 'donghua_edit' || DONGHUA_3D_RE.test(text) || /\b3d\s*animation\b/i.test(text)) {
    return 'donghua_3d';
  }
  if (ct === 'amv' || ct === 'phonk_edit' || ct === 'music_edit' || ct === 'mad_edit' || AMV_MUSIC_RE.test(text)) {
    return 'amv_music';
  }
  return 'anime';
}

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

/**
 * Multi-signal fan-made anime content verification classifier.
 * Never trusts titles alone: inspects title, description, tags, channel name,
 * duration, and YouTube categoryId. Rejects official studios/trailers/PVs/OPs
 * and classifies uncertain videos as 'uncertain'.
 */
export function classifyFanMadeAnimeVideo(meta = {}) {
  const title = String(meta.title || '').trim();
  const description = String(meta.description || '').trim();
  const channelTitle = String(meta.channelTitle || meta.channel_title || '').trim();
  const tags = Array.isArray(meta.tags) ? meta.tags.map((t) => String(t).trim()).filter(Boolean) : [];
  const tagsText = tags.join(' ');
  const sourceQuery = String(meta.source_query || meta.sourceQuery || '').trim();
  const duration = Number(meta.durationSeconds ?? meta.duration_seconds ?? 0);

  if (sourceQuery === 'anilist_public_oembed') {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain', reason: 'official_trailer_source' };
  }
  if (String(meta.categoryId || '') === '25') {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain', reason: 'news_category' };
  }
  if (OFFICIAL_CHANNEL_RE.test(channelTitle)) {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain', reason: 'official_channel' };
  }

  const combined = `${title}\n${description}\n${tagsText}`;
  if (OFFICIAL_CONTENT_RE.test(combined) || SPAM_NOISE_RE.test(combined)) {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain', reason: 'official_or_excluded_content' };
  }

  if (duration > 180 || (duration > 0 && duration < 5)) {
    return { status: 'uncertain', score: 0, contentType: 'uncertain', reason: 'duration_out_of_range' };
  }

  // If already server-verified in feed_reels and free of official red flags above, preserve verification
  if (meta.verification_status === 'verified_fan' && isValidYouTubeId(meta.youtube_id)) {
    const type = String(meta.content_type || meta.category || 'anime_edit').trim() || 'anime_edit';
    return {
      status: 'verified_fan',
      score: Math.max(5, Number(meta.fan_confidence_score || 6)),
      contentType: type,
      reason: 'server_verified_fan'
    };
  }

  let score = 0;
  let craftHits = 0;
  let detectedType = String(meta.content_type || meta.category || 'anime_edit').trim() || 'anime_edit';

  for (const sig of FAN_CRAFT_SIGNALS) {
    if (sig.re.test(combined)) {
      score += 3;
      craftHits++;
      detectedType = sig.type;
    }
  }

  for (const sig of FAN_STYLE_SIGNALS) {
    if (sig.re.test(combined)) {
      score += 2;
      craftHits++;
      detectedType = sig.type;
    }
  }

  if (/\bdonghua\b|国漫|國漫|cultivation\s*edit|btth|soul\s*land/i.test(combined)) {
    detectedType = 'donghua_edit';
  } else if (/\bphonk\b/i.test(combined)) {
    detectedType = 'phonk_edit';
  }

  if (CREATOR_CHANNEL_RE.test(channelTitle)) {
    score += 2;
  }

  const hasAnimeContext = ANIME_CONTEXT_RE.test(`${combined} ${channelTitle} ${sourceQuery}`);
  if (hasAnimeContext) {
    score += 2;
  }

  if (meta.is_vertical === true || /#shorts?\b/i.test(combined) || (duration >= 6 && duration <= 65)) {
    score += 1;
  }

  if (!hasAnimeContext || craftHits === 0 || score < 5) {
    return {
      status: 'uncertain',
      score,
      contentType: 'uncertain',
      reason: !hasAnimeContext ? 'missing_anime_context' : craftHits === 0 ? 'no_fan_craft_signal' : 'low_confidence'
    };
  }

  return {
    status: 'verified_fan',
    score,
    contentType: detectedType,
    reason: 'verified_fan'
  };
}

/**
 * Classifies a video's actual pixel dimensions (videoWidth x videoHeight or verified oEmbed dims):
 * - 'portrait' (ratio <= 0.72, ~0.5625 for 9:16): exact original full-screen vertical rendering.
 * - 'landscape_16_9' (ratio >= 1.55, ~1.7778 for 16:9): ONLY these use the centered 16:9 layout
 *   with a blurred, enlarged video background.
 * - 'other' (0.72 < ratio < 1.55): preserves original proportional rendering without breaking layouts.
 */
export function classifyVideoAspectRatio(rawWidth, rawHeight) {
  let w = Number(rawWidth || 0);
  let h = Number(rawHeight || 0);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    w = 9;
    h = 16;
  }

  let ratio = w / h;
  let cssAspectRatio = `${w} / ${h}`;

  // Snap near-canonical ratios caused by YouTube oEmbed integer rounding (e.g. 200x113 -> 16/9, 113x200 -> 9/16)
  if (Math.abs(ratio - 16 / 9) <= 0.025) {
    ratio = 16 / 9;
    cssAspectRatio = '16 / 9';
  } else if (Math.abs(ratio - 9 / 16) <= 0.025) {
    ratio = 9 / 16;
    cssAspectRatio = '9 / 16';
  } else if (Math.abs(ratio - 4 / 3) <= 0.02) {
    ratio = 4 / 3;
    cssAspectRatio = '4 / 3';
  } else if (Math.abs(ratio - 1) <= 0.02) {
    ratio = 1;
    cssAspectRatio = '1 / 1';
  }

  const mode = ratio <= 0.72 ? 'portrait' : ratio >= 1.55 ? 'landscape_16_9' : 'other';
  return {
    mode,
    width: w,
    height: h,
    ratio,
    cssAspectRatio,
    isLandscape16x9: mode === 'landscape_16_9',
    isVerticalFull: mode !== 'landscape_16_9'
  };
}

/**
 * Resolves the initial aspect ratio for a reel.
 * Always defaults to original 9:16 portrait full-screen rendering unless real verified dimensions
 * (or explicit is_vertical === false) confirm it is a 16:9 landscape video.
 */
export function resolveInitialReelAspect(reel, dimCache = null) {
  if (!reel) return classifyVideoAspectRatio(9, 16);

  const ytId = String(reel.youtube_id || '').trim();
  const cached = ytId && dimCache && typeof dimCache.get === 'function' ? dimCache.get(ytId) : null;
  if (cached && Number(cached.w) > 0 && Number(cached.h) > 0) {
    return classifyVideoAspectRatio(cached.w, cached.h);
  }

  const w = Number(reel.video_width || 0);
  const h = Number(reel.video_height || 0);
  const hasRealDims = Boolean(
    w > 0 && h > 0 && (reel.dimensions_verified === true || (w > 20 && h > 20))
  );
  if (hasRealDims) {
    return classifyVideoAspectRatio(w, h);
  }

  if (reel.is_vertical === false) {
    return classifyVideoAspectRatio(16, 9);
  }

  return classifyVideoAspectRatio(9, 16);
}

function normalizeAndVerifyReel(item) {
  if (!item || !isValidYouTubeId(item.youtube_id)) return null;
  const cls = classifyFanMadeAnimeVideo(item);
  if (cls.status !== 'verified_fan') return null;

  const ytId = String(item.youtube_id).trim();
  const title = String(item.title || 'Anime Fan Edit').trim().slice(0, 220);
  const channelTitle = String(item.channel_title || 'Creator').trim().slice(0, 120);
  const w = Number(item.video_width || 0);
  const h = Number(item.video_height || 0);
  const hasVerifiedDims = Boolean(
    w > 0 && h > 0 && (item.dimensions_verified === true || (w > 20 && h > 20))
  );
  const explicitVertical = hasVerifiedDims
    ? h > w
    : item.is_vertical === false
      ? false
      : item.is_vertical === true
        ? true
        : true;

  const bucket = item.distribution_bucket || resolveDistributionBucket(cls.contentType, `${item.title || ''} ${item.description || ''}`);
  return {
    ...item,
    youtube_id: ytId,
    embed_url: item.embed_url || `https://www.youtube.com/embed/${ytId}`,
    source: item.source || 'youtube',
    title,
    channel_title: channelTitle,
    thumbnail_url: sanitizeReelThumbUrl(item.thumbnail_url, ytId),
    content_type: cls.contentType,
    distribution_bucket: bucket,
    verification_status: 'verified_fan',
    fan_confidence_score: cls.score,
    is_vertical: explicitVertical,
    dimensions_verified: hasVerifiedDims,
    video_width: hasVerifiedDims ? w : explicitVertical ? 9 : 16,
    video_height: hasVerifiedDims ? h : explicitVertical ? 16 : 9
  };
}

function hashStringSeed(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function titleFingerprint(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/#\S+/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ');
}

/**
 * Randomizes eligible reels using the session seed with dynamic ~60% anime,
 * ~20% 3D Donghua/animation, and ~20% AMV/music-edit (3:1:1) distribution,
 * spacing out repeated creators and titles while keeping unseen reels first.
 */
function diversifyAndShuffleReels(items, viewedMap = new Map(), seed = '') {
  const unseen = [];
  const recentlyViewed = [];

  for (const item of items || []) {
    const score = hashStringSeed(`${item.youtube_id}:${seed}`);
    const entry = { item, score };
    if (viewedMap.has(item.youtube_id)) recentlyViewed.push(entry);
    else unseen.push(entry);
  }

  unseen.sort((a, b) => a.score - b.score);
  recentlyViewed.sort((a, b) => {
    const ta = Number(viewedMap.get(a.item.youtube_id) || 0);
    const tb = Number(viewedMap.get(b.item.youtube_id) || 0);
    return ta - tb || a.score - b.score;
  });

  const scheduleBucketed = (entries, saltTag) => {
    const buckets = { anime: [], donghua_3d: [], amv_music: [] };
    for (const e of entries) {
      const b = e.item.distribution_bucket || resolveDistributionBucket(e.item.content_type, e.item.title);
      if (buckets[b]) buckets[b].push(e.item);
      else buckets.anime.push(e.item);
    }

    const out = [];
    let winIdx = 0;
    let prevCreator = '';
    let prevStyle = '';
    let prevTitlePrefix = '';

    const pickFrom = (pool) => {
      if (!pool || pool.length === 0) return null;
      let bestIdx = 0;
      let bestPenalty = Infinity;
      const scanLimit = Math.min(pool.length, 14);
      for (let i = 0; i < scanLimit; i += 1) {
        const cand = pool[i];
        const creator = String(cand.channel_id || cand.channel_title || '').toLowerCase();
        const style = String(cand.content_type || cand.category || '').toLowerCase();
        const tPrefix = titleFingerprint(cand.title);
        let penalty = i * 0.08;
        if (creator && creator === prevCreator) penalty += 100;
        if (style && style === prevStyle) penalty += 20;
        if (tPrefix && tPrefix === prevTitlePrefix) penalty += 45;
        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          bestIdx = i;
        }
      }
      return pool.splice(bestIdx, 1)[0];
    };

    while (buckets.anime.length > 0 || buckets.donghua_3d.length > 0 || buckets.amv_music.length > 0) {
      const slots = ['anime', 'anime', 'anime', 'donghua_3d', 'amv_music'];
      for (let i = slots.length - 1; i > 0; i -= 1) {
        const j = hashStringSeed(`${seed}:${saltTag}:${winIdx}:${i}`) % (i + 1);
        [slots[i], slots[j]] = [slots[j], slots[i]];
      }
      winIdx += 1;

      for (const targetBucket of slots) {
        const picked =
          pickFrom(buckets[targetBucket]) ||
          pickFrom(buckets.anime) ||
          pickFrom(buckets.amv_music) ||
          pickFrom(buckets.donghua_3d);
        if (!picked) break;
        out.push(picked);
        prevCreator = String(picked.channel_id || picked.channel_title || '').toLowerCase();
        prevStyle = String(picked.content_type || picked.category || '').toLowerCase();
        prevTitlePrefix = titleFingerprint(picked.title);
      }
    }
    return out;
  };

  return [...scheduleBucketed(unseen, 'u'), ...scheduleBucketed(recentlyViewed, 'v')];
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
  const clean = String(name || 'Creator')
    .replace(/^@+/, '')
    .replace(/\s+/g, '')
    .slice(0, 28);
  return clean ? `@${clean}` : '@Creator';
}

function classifyDiscoveryFailure(err) {
  const msg = String(err?.message || err || '').trim();
  const status = Number(err?.status || 0);
  const lower = msg.toLowerCase();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      initStatus: 'offline',
      error: 'You are offline. Reconnect to discover and watch fan-made anime Reels.'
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
      error: 'Network request failed while loading fan-made anime Reels.'
    };
  }
  if (status === 429 || lower.includes('quota_exceeded') || lower.includes('quotaexceeded') || lower.includes('daily quota')) {
    return {
      initStatus: 'quota_exceeded',
      error: msg || 'YouTube Data API daily quota exceeded. Discovery will resume when quota resets.'
    };
  }
  if (status === 404 || lower.includes('requested function was not found') || lower.includes('"not_found"')) {
    return {
      initStatus: 'init_failed',
      error: 'Reels discovery service ("feed-reels-discovery") is not deployed in Supabase yet.'
    };
  }
  if (status === 503 || lower.includes('youtube_api_key')) {
    return {
      initStatus: 'init_failed',
      error: 'YOUTUBE_API_KEY is not configured in Supabase Edge Function Secrets.'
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
    error: msg || 'Unable to load verified fan-made Reels right now.'
  };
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

function createFreshSeed() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export const REEL_LONG_PRESS_DELAY_MS = 280;
export const REEL_SWIPE_CANCEL_PX = 10;
export const REEL_SPEED_SCROLL_CANCEL_PX = 18;
export const REEL_LEFT_ZONE_MAX = 0.35;
export const REEL_RIGHT_ZONE_MIN = 0.65;

/**
 * Classifies horizontal tap/press position into 'left', 'center', or 'right' zone.
 */
export function classifyReelGestureZone(clientX, rect) {
  if (!rect || !rect.width || rect.width <= 0) return 'center';
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  if (ratio < REEL_LEFT_ZONE_MAX) return 'left';
  if (ratio > REEL_RIGHT_ZONE_MIN) return 'right';
  return 'center';
}

/**
 * Applies playback rate safely using the official YouTube IFrame Player API
 * (or native HTML5 <video>.playbackRate if present). Gracefully handles sources
 * that do not support 2x speed without breaking playback.
 */
export function applyPlayerPlaybackRate(player, targetRate = 1, directVideoEl = null) {
  const desired = Number(targetRate) > 1 ? Number(targetRate) : 1;

  if (directVideoEl && typeof directVideoEl.playbackRate === 'number') {
    try {
      directVideoEl.playbackRate = desired;
      return { applied: true, rate: desired, supported: true };
    } catch (_) {
      return { applied: false, rate: 1, supported: false };
    }
  }

  if (!player || typeof player.setPlaybackRate !== 'function') {
    return { applied: false, rate: 1, supported: false };
  }

  try {
    if (desired <= 1) {
      player.setPlaybackRate(1);
      return { applied: true, rate: 1, supported: true };
    }
    const available =
      typeof player.getAvailablePlaybackRates === 'function'
        ? player.getAvailablePlaybackRates()
        : null;
    if (Array.isArray(available) && available.length > 0) {
      if (available.includes(desired)) {
        player.setPlaybackRate(desired);
        return { applied: true, rate: desired, supported: true };
      }
      const faster = available.filter((r) => Number(r) > 1).sort((a, b) => b - a);
      if (faster.length > 0) {
        const chosen = Number(faster[0]);
        player.setPlaybackRate(chosen);
        return { applied: true, rate: chosen, supported: true };
      }
      return { applied: false, rate: 1, supported: false };
    }
    player.setPlaybackRate(desired);
    return { applied: true, rate: desired, supported: true };
  } catch (_) {
    return { applied: false, rate: 1, supported: false };
  }
}

/**
 * Pure, touch + mouse pointer gesture recognizer for vertical Reels:
 * - Single tap -> toggles Play/Pause with temporary center animation
 * - Long-press on Left or Right side (~280ms) -> temporary 2x playback speed
 * - Immediate 1x restoration on release, cancel, or vertical swipe drag
 * - Never conflicts with vertical swipe scrolling
 */
export function createReelGestureRecognizer({
  longPressDelayMs = REEL_LONG_PRESS_DELAY_MS,
  moveCancelPx = REEL_SWIPE_CANCEL_PX,
  speedScrollCancelPx = REEL_SPEED_SCROLL_CANCEL_PX,
  onSingleTap = () => {},
  onSpeedStart = () => {},
  onSpeedEnd = () => {},
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id)
} = {}) {
  let active = null;

  function clearActiveTimer() {
    if (active && active.timer != null) {
      clearTimer(active.timer);
      active.timer = null;
    }
  }

  function finishPointer(pointerId, isCancel, reason) {
    if (!active) return;
    if (pointerId != null && active.pointerId !== pointerId) return;
    clearActiveTimer();
    const snap = active;
    active = null;

    if (snap.speedActive) {
      onSpeedEnd(reason || (isCancel ? 'cancel' : 'release'));
      return;
    }
    if (!isCancel && !snap.moved) {
      onSingleTap(snap.zone);
    }
  }

  return {
    onPointerDown({ pointerId = 0, button = 0, pointerType = 'touch', clientX = 0, clientY = 0, rect = null } = {}) {
      // Ignore secondary/right mouse clicks
      if (pointerType === 'mouse' && typeof button === 'number' && button !== 0) return;
      if (active) {
        finishPointer(active.pointerId, true, 'replaced');
      }
      const zone = classifyReelGestureZone(clientX, rect);
      active = {
        pointerId,
        startX: clientX,
        startY: clientY,
        zone,
        moved: false,
        speedActive: false,
        timer: null
      };

      if (zone === 'left' || zone === 'right') {
        const expectedId = pointerId;
        active.timer = setTimer(() => {
          if (!active || active.pointerId !== expectedId || active.moved) return;
          active.timer = null;
          active.speedActive = true;
          onSpeedStart(active.zone);
        }, longPressDelayMs);
      }
    },

    onPointerMove({ pointerId = 0, clientX = 0, clientY = 0 } = {}) {
      if (!active || active.pointerId !== pointerId) return;
      const dx = clientX - active.startX;
      const dy = clientY - active.startY;
      const dist = Math.hypot(dx, dy);

      if (dist > moveCancelPx || Math.abs(dy) > moveCancelPx) {
        active.moved = true;
        clearActiveTimer();
        if (active.speedActive && Math.abs(dy) > speedScrollCancelPx) {
          active.speedActive = false;
          onSpeedEnd('scroll');
        }
      }
    },

    onPointerUp({ pointerId = 0 } = {}) {
      finishPointer(pointerId, false, 'release');
    },

    onPointerCancel({ pointerId = 0 } = {}) {
      finishPointer(pointerId, true, 'cancel');
    },

    cancel(reason = 'cancel') {
      if (!active) return;
      finishPointer(active.pointerId, true, reason);
    },

    isSpeedActive() {
      return Boolean(active && active.speedActive);
    }
  };
}

export function buildCleanYouTubePlayerVars(autoplay = false, origin = undefined) {
  return {
    autoplay: autoplay ? 1 : 0,
    playsinline: 1,
    controls: 0,
    modestbranding: 1,
    rel: 0,
    fs: 0,
    iv_load_policy: 3,
    cc_load_policy: 0,
    disablekb: 1,
    enablejsapi: 1,
    ...(origin ? { origin } : {})
  };
}

export function createFeedReelsController(bridge) {
  const initSeed = (() => {
    try {
      const raw = sessionStorage.getItem(REELS_SEED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.seed && Date.now() - Number(parsed.ts || 0) < SEED_TTL_MS) {
          return String(parsed.seed);
        }
      }
    } catch (_) {}
    const fresh = createFreshSeed();
    try { sessionStorage.setItem(REELS_SEED_KEY, JSON.stringify({ seed: fresh, ts: Date.now() })); } catch (_) {}
    return fresh;
  })();

  const viewedMap = (() => {
    const m = new Map();
    const raw = readLocalJson(REELS_VIEWED_KEY, {});
    const now = Date.now();
    if (raw && typeof raw === 'object') {
      for (const [ytId, ts] of Object.entries(raw)) {
        const nTs = Number(ts || 0);
        if (isValidYouTubeId(ytId) && now - nTs < VIEWED_TTL_MS) {
          m.set(ytId, nTs);
        }
      }
    }
    return m;
  })();

  const state = {
    reels: [],
    currentIndex: 0,
    poolTotal: null,
    feedSeed: initSeed,
    // Separate explicit initialization & playback states:
    // 'initializing' | 'loading_videos' | 'ready' | 'empty_pool' | 'network_error' | 'offline' | 'quota_exceeded' | 'init_failed' | 'playback_error'
    initStatus: 'initializing',
    loading: false,
    loadingMore: false,
    hasMore: true,
    nextOffset: 0,
    error: '',
    offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
    syncingAdmin: false,
    active: false,

    // Playback state (single active YouTube player)
    player: null,
    playerMountedVideoId: null,
    playerReady: false,
    playerBuffering: false,
    showBufferSpinner: false,
    isPlaying: false,
    videoFrameVisible: false,
    isScrolling: false,
    userPaused: false,
    autoplayBlocked: false,
    centerFlashIcon: '', // 'play' | 'pause' | ''
    playbackSpeed: 1,
    speedZone: '', // 'left' | 'right' | ''
    openedFromChat: false,
    isFullscreen: false,
    isMuted: (() => {
      try { return sessionStorage.getItem(REELS_MUTE_KEY) === '1'; } catch (_) { return false; }
    })(),
    currentTime: 0,
    duration: 0,
    seeking: false,
    unavailableMap: new Map()
  };

  let containerEl = null;
  let slideObserver = null;
  let scrollDebounceTimer = null;
  let scrollIdleTimer = null;
  let videoRevealTimer = null;
  let bufferSpinnerTimer = null;
  let progressTimer = null;
  let autoplayWatchTimer = null;
  let bufferingWatchTimer = null;
  let bufferingRecoveryAttempted = false;
  let centerFlashTimer = null;
  let activePlayerSlideIdx = -1;
  let wheelLockUntil = 0;
  let programmaticScrollLockUntil = 0;
  let discoveryAttempted = false;
  let supportsExtendedRpc = true;
  let liveDiscoveryMode = false;
  let liveDiscoveryPage = 0;
  let onShareCallback = null;
  let onReturnToChatCallback = null;
  let onOpenFeedChatCallback = null;
  let onSwitchSubTabCallback = null;
  let getUnreadCountCallback = null;
  let hasFeedTagUnreadCallback = null;
  let activeGestureCanceler = null;
  let preconnectInjected = false;
  const preloadedThumbs = new Set();
  const prewarmedMetaIds = new Set();
  const inFlightDimProbes = new Map(); // youtubeId -> Promise<{w, h} | null>
  const verifiedDimCache = (() => {
    const map = new Map();
    try {
      sessionStorage.removeItem(REELS_LEGACY_DIMS_CACHE_KEY);
      const raw = sessionStorage.getItem(REELS_DIMS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            const w = Number(v?.w || 0);
            const h = Number(v?.h || 0);
            if (w > 0 && h > 0) map.set(k, { w, h });
          }
        }
      }
    } catch (_) {}
    return map;
  })();
  // Live blurred enlarged background video player — strictly for active 16:9 landscape reels only
  let landscapeBgPlayer = null;
  let landscapeBgSlideIdx = -1;
  let landscapeBgVideoId = null;
  let landscapeBgReady = false;
  let landscapeBgStartedAt = 0;
  let landscapeBgDisabledForSession = false;
  let directVideoBgRaf = null;
  const preloadedPlayers = new Map(); // slideIdx -> { ytId, player, ready, hostEl, shouldWarmBuffer, warming, warmBuffered, warmHoldTimer }
  const preloadAbortControllers = new Map(); // slideIdx -> AbortController
  const preloadTimers = new Set();
  let keydownBound = null;
  let onlineBound = null;
  let offlineBound = null;
  let visibilityBound = null;
  let windowBlurBound = null;
  let fullscreenBound = null;

  function esc(v) {
    return bridge.escapeHtml(String(v ?? ''));
  }

  function rotateFeedSeed() {
    state.feedSeed = createFreshSeed();
    try {
      sessionStorage.setItem(REELS_SEED_KEY, JSON.stringify({ seed: state.feedSeed, ts: Date.now() }));
    } catch (_) {}
    return state.feedSeed;
  }

  function markReelViewed(youtubeId) {
    if (!isValidYouTubeId(youtubeId)) return;
    viewedMap.set(youtubeId, Date.now());
    if (viewedMap.size > MAX_VIEWED_MEMORY) {
      const oldest = Array.from(viewedMap.entries()).sort((a, b) => a[1] - b[1]);
      while (viewedMap.size > MAX_VIEWED_MEMORY && oldest.length > 0) {
        viewedMap.delete(oldest.shift()[0]);
      }
    }
    const obj = {};
    viewedMap.forEach((ts, k) => { obj[k] = ts; });
    writeLocalJson(REELS_VIEWED_KEY, obj);
  }

  function getRecentlyViewedList() {
    return Array.from(viewedMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 80)
      .map((e) => e[0]);
  }

  function boundedSupabaseRequest(path, method = 'GET', body = undefined, timeoutMs = 13000) {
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

  function readCachedReels() {
    try {
      const raw = sessionStorage.getItem(REELS_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) return null;
      if (Date.now() - Number(parsed.ts || 0) > 6 * 60 * 1000) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeCachedReels(items, hasMore, nextOffset) {
    try {
      sessionStorage.setItem(
        REELS_CACHE_KEY,
        JSON.stringify({
          items: items.slice(0, 80),
          hasMore: Boolean(hasMore),
          nextOffset: Number(nextOffset || items.length),
          ts: Date.now()
        })
      );
    } catch (_) {}
  }

  function getCurrentReel() {
    return state.reels[state.currentIndex] || null;
  }

  function persistVerifiedDimensions(youtubeId, w, h) {
    if (!isValidYouTubeId(youtubeId)) return;
    const nw = Number(w || 0);
    const nh = Number(h || 0);
    if (!Number.isFinite(nw) || !Number.isFinite(nh) || nw <= 0 || nh <= 0) return;
    verifiedDimCache.set(youtubeId, { w: nw, h: nh });
    if (verifiedDimCache.size > 240) {
      const firstKey = verifiedDimCache.keys().next().value;
      if (firstKey) verifiedDimCache.delete(firstKey);
    }
    try {
      const obj = {};
      verifiedDimCache.forEach((val, key) => { obj[key] = val; });
      sessionStorage.setItem(REELS_DIMS_CACHE_KEY, JSON.stringify(obj));
    } catch (_) {}
  }

  function resolveReelAspect(reel) {
    return resolveInitialReelAspect(reel, verifiedDimCache);
  }

  function stopDirectVideoBgMirror() {
    if (directVideoBgRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(directVideoBgRaf);
    }
    directVideoBgRaf = null;
  }

  function destroyLandscapeBgPlayer() {
    stopDirectVideoBgMirror();
    if (landscapeBgPlayer) {
      try { landscapeBgPlayer.stopVideo?.(); } catch (_) {}
      try { landscapeBgPlayer.destroy?.(); } catch (_) {}
    }
    landscapeBgPlayer = null;
    landscapeBgReady = false;
    landscapeBgVideoId = null;
    landscapeBgStartedAt = 0;
    if (containerEl) {
      containerEl.querySelectorAll('.au-reel-landscape-bg-yt-host').forEach((el) => {
        el.classList.remove('is-bg-video-live');
        el.innerHTML = '';
      });
    }
    landscapeBgSlideIdx = -1;
  }

  function syncLandscapeBgPlayerPlayback(action = 'sync', rate = null) {
    if (!landscapeBgPlayer || !landscapeBgReady) return;
    try {
      landscapeBgPlayer.mute?.();
      if (rate !== null && typeof landscapeBgPlayer.setPlaybackRate === 'function') {
        landscapeBgPlayer.setPlaybackRate(rate);
      }
      if (action === 'pause') {
        landscapeBgPlayer.pauseVideo?.();
        return;
      }
      if (action === 'play') {
        if (state.player && state.playerReady) {
          const t = Number(state.player.getCurrentTime?.() || 0);
          if (Number.isFinite(t) && t >= 0) landscapeBgPlayer.seekTo?.(t, true);
        }
        landscapeBgPlayer.playVideo?.();
        return;
      }
      if (action === 'restart') {
        landscapeBgPlayer.seekTo?.(0, true);
        landscapeBgPlayer.playVideo?.();
        return;
      }
      if (state.player && state.playerReady && state.isPlaying) {
        const mainT = Number(state.player.getCurrentTime?.() || 0);
        const bgT = Number(landscapeBgPlayer.getCurrentTime?.() || 0);
        if (Number.isFinite(mainT) && Number.isFinite(bgT) && Math.abs(mainT - bgT) > 0.45) {
          landscapeBgPlayer.seekTo?.(mainT, true);
        }
        const bgState = landscapeBgPlayer.getPlayerState?.();
        if (bgState !== 1 && bgState !== 3) {
          landscapeBgPlayer.playVideo?.();
        }
      }
    } catch (_) {}
  }

  async function ensureLandscapeBgPlayer(reel, slideIdx) {
    if (!state.active || !containerEl || !reel || landscapeBgDisabledForSession) return;
    if (slideIdx !== state.currentIndex || !state.isPlaying || state.userPaused) return;
    const aspect = resolveReelAspect(reel);
    if (!aspect.isLandscape16x9) {
      destroyLandscapeBgPlayer();
      return;
    }
    if (getAdaptivePreloadProfile().tier === 'slow') return;

    const slideEl = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${slideIdx}"]`);
    const bgHost = slideEl?.querySelector('.au-reel-landscape-bg-yt-host');
    if (!bgHost) return;

    if (
      landscapeBgPlayer &&
      landscapeBgSlideIdx === slideIdx &&
      landscapeBgVideoId === reel.youtube_id &&
      bgHost.querySelector('iframe')
    ) {
      syncLandscapeBgPlayerPlayback('play', state.playbackSpeed);
      return;
    }

    destroyLandscapeBgPlayer();
    landscapeBgSlideIdx = slideIdx;
    landscapeBgVideoId = reel.youtube_id;
    landscapeBgStartedAt = Date.now();

    try {
      const YT = await loadYouTubeIframeApi();
      if (!state.active || !containerEl || state.currentIndex !== slideIdx || getCurrentReel()?.youtube_id !== reel.youtube_id) {
        return;
      }
      if (!resolveReelAspect(reel).isLandscape16x9) return;
      const curBgHost = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${slideIdx}"] .au-reel-landscape-bg-yt-host`);
      if (!curBgHost) return;

      const bgDomId = `au-reel-yt-bg-${slideIdx}-${reel.youtube_id}`;
      curBgHost.innerHTML = `<div id="${bgDomId}"></div>`;

      const bgVars = {
        ...buildOfficialPlayerVars(reel.youtube_id, true),
        mute: 1
      };

      landscapeBgPlayer = new YT.Player(bgDomId, {
        videoId: reel.youtube_id,
        width: '100%',
        height: '100%',
        host: 'https://www.youtube.com',
        playerVars: bgVars,
        events: {
          onReady: (ev) => {
            if (landscapeBgPlayer !== ev.target || state.currentIndex !== slideIdx || !state.active) {
              try { ev.target.destroy?.(); } catch (_) {}
              return;
            }
            landscapeBgReady = true;
            try {
              ev.target.mute();
              const t = Number(state.player?.getCurrentTime?.() || 0);
              if (Number.isFinite(t) && t > 0) ev.target.seekTo(t, true);
              if (state.playbackSpeed > 1) ev.target.setPlaybackRate?.(state.playbackSpeed);
              if (state.isPlaying && !state.userPaused) ev.target.playVideo();
            } catch (_) {}
          },
          onStateChange: (ev) => {
            if (landscapeBgPlayer !== ev.target) return;
            const liveHost = containerEl?.querySelector(`.au-reel-slide[data-slide-idx="${slideIdx}"] .au-reel-landscape-bg-yt-host`);
            if (ev.data === 1) {
              liveHost?.classList.add('is-bg-video-live');
            } else if (ev.data === 0) {
              try {
                ev.target.seekTo(0, true);
                if (state.isPlaying && !state.userPaused) ev.target.playVideo();
              } catch (_) {}
            }
          },
          onError: () => {
            destroyLandscapeBgPlayer();
          }
        }
      });
    } catch (_) {
      destroyLandscapeBgPlayer();
    }
  }

  function startDirectVideoBgMirror(slideEl, videoEl) {
    stopDirectVideoBgMirror();
    const canvas = slideEl?.querySelector('.au-reel-landscape-bg-canvas');
    if (!canvas || !videoEl || typeof requestAnimationFrame !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = 160;
    canvas.height = 90;
    const draw = () => {
      if (!state.active || !videoEl.isConnected) {
        stopDirectVideoBgMirror();
        return;
      }
      if (!videoEl.paused && !videoEl.ended && videoEl.readyState >= 2) {
        try {
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          canvas.classList.add('is-bg-video-live');
        } catch (_) {}
      }
      directVideoBgRaf = requestAnimationFrame(draw);
    };
    directVideoBgRaf = requestAnimationFrame(draw);
  }

  function applySlideAspectLayoutInPlace(slideIdx, reel) {
    if (!containerEl || !reel) return;
    const slideEl = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${slideIdx}"]`);
    if (!slideEl || slideEl.getAttribute('data-youtube-id') !== reel.youtube_id) return;

    const aspect = resolveReelAspect(reel);
    const isLandscape16x9 = aspect.isLandscape16x9;
    slideEl.setAttribute('data-aspect-mode', aspect.mode);
    slideEl.classList.toggle('is-landscape-16-9', isLandscape16x9);

    const cardEl = slideEl.querySelector('.au-reel-slide-card');
    if (cardEl) cardEl.setAttribute('data-aspect-mode', aspect.mode);

    const stageEl = slideEl.querySelector('.au-reel-media-stage');
    if (stageEl) {
      stageEl.classList.remove('is-vertical', 'is-landscape-16-9', 'is-other-aspect');
      stageEl.classList.add(isLandscape16x9 ? 'is-landscape-16-9' : 'is-vertical');
      if (aspect.mode === 'other') stageEl.classList.add('is-other-aspect');
      stageEl.style.setProperty('--reel-aspect-ratio', aspect.cssAspectRatio);
      stageEl.style.setProperty('--reel-ar-num', aspect.ratio.toFixed(6));
    }

    if (slideIdx === state.currentIndex) {
      if (isLandscape16x9 && state.isPlaying && !state.userPaused) {
        const directVideo = slideEl.querySelector('video');
        if (directVideo) startDirectVideoBgMirror(slideEl, directVideo);
        else ensureLandscapeBgPlayer(reel, slideIdx);
      } else if (!isLandscape16x9 && landscapeBgSlideIdx === slideIdx) {
        destroyLandscapeBgPlayer();
      }
    }
  }

  function bindDirectVideoDimensionDetector(slideEl, slideIdx, reel) {
    const videoEl = slideEl?.querySelector('video');
    if (!videoEl || !reel || videoEl.dataset.auDimBound === '1') return;
    videoEl.dataset.auDimBound = '1';
    const applyFromVideo = () => {
      const vw = Number(videoEl.videoWidth || 0);
      const vh = Number(videoEl.videoHeight || 0);
      if (vw > 0 && vh > 0) {
        reel.video_width = vw;
        reel.video_height = vh;
        reel.is_vertical = vh > vw;
        reel.dimensions_verified = true;
        persistVerifiedDimensions(reel.youtube_id, vw, vh);
        applySlideAspectLayoutInPlace(slideIdx, reel);
      }
    };
    if (videoEl.readyState >= 1 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      applyFromVideo();
    } else {
      videoEl.addEventListener('loadedmetadata', applyFromVideo, { once: true });
    }
  }

  function detectAndApplyReelDimensions(reel, slideIdx, { signal = undefined } = {}) {
    if (!reel || !isValidYouTubeId(reel.youtube_id)) return Promise.resolve(null);
    const ytId = reel.youtube_id;

    // 1. Instant hit from session dimension cache
    const cached = verifiedDimCache.get(ytId);
    if (cached && cached.w > 0 && cached.h > 0) {
      const changed =
        !reel.dimensions_verified ||
        Number(reel.video_width) !== cached.w ||
        Number(reel.video_height) !== cached.h;
      reel.video_width = cached.w;
      reel.video_height = cached.h;
      reel.is_vertical = cached.h > cached.w;
      reel.dimensions_verified = true;
      if (changed) applySlideAspectLayoutInPlace(slideIdx, reel);
      return Promise.resolve(cached);
    }

    // 2. Already verified (e.g. from /api/reels-discover /shorts/ oEmbed or direct video metadata)
    if (reel.dimensions_verified && Number(reel.video_width) > 0 && Number(reel.video_height) > 0) {
      persistVerifiedDimensions(ytId, reel.video_width, reel.video_height);
      applySlideAspectLayoutInPlace(slideIdx, reel);
      return Promise.resolve({ w: Number(reel.video_width), h: Number(reel.video_height) });
    }

    // 3. Probe official YouTube /shorts/ oEmbed (CRITICAL: /watch?v= forces landscape 200x113/200x150
    // even for 9:16 Shorts, whereas /shorts/<id> returns 113x200 for 9:16 Shorts and 200x113 for 16:9!)
    if (typeof fetch !== 'function') return Promise.resolve(null);
    if (inFlightDimProbes.has(ytId)) {
      return inFlightDimProbes.get(ytId).then((dims) => {
        if (dims && dims.w > 0 && dims.h > 0) {
          reel.video_width = dims.w;
          reel.video_height = dims.h;
          reel.is_vertical = dims.h > dims.w;
          reel.dimensions_verified = true;
          applySlideAspectLayoutInPlace(slideIdx, reel);
        }
        return dims;
      });
    }

    prewarmedMetaIds.add(ytId);
    const oUrl = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/shorts/${ytId}`)}`;
    const probePromise = fetch(oUrl, signal ? { signal } : undefined)
      .then((r) => (r.ok ? r.json() : null))
      .then((oe) => {
        if (!oe) return null;
        if (oe.author_name && (!reel.channel_title || reel.channel_title === 'Creator')) {
          reel.channel_title = String(oe.author_name).slice(0, 120);
        }
        if (oe.title && !reel.title) {
          reel.title = String(oe.title).slice(0, 220);
        }
        const ow = Number(oe.width || 0);
        const oh = Number(oe.height || 0);
        if (Number.isFinite(ow) && Number.isFinite(oh) && ow > 0 && oh > 0) {
          reel.video_width = ow;
          reel.video_height = oh;
          reel.is_vertical = oh > ow;
          reel.dimensions_verified = true;
          persistVerifiedDimensions(ytId, ow, oh);
          applySlideAspectLayoutInPlace(slideIdx, reel);
          return { w: ow, h: oh };
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        inFlightDimProbes.delete(ytId);
      });

    inFlightDimProbes.set(ytId, probePromise);
    return probePromise;
  }

  function injectYouTubePreconnects() {
    if (preconnectInjected || typeof document === 'undefined' || !document.head) return;
    preconnectInjected = true;
    for (const origin of ['https://www.youtube.com', 'https://i.ytimg.com', 'https://s.ytimg.com']) {
      if (!document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)) {
        const link = document.createElement('link');
        link.rel = 'preconnect';
        link.href = origin;
        link.crossOrigin = 'anonymous';
        document.head.appendChild(link);
      }
    }
    if (!document.head.querySelector('link[rel="dns-prefetch"][href="https://googlevideo.com"]')) {
      const dns = document.createElement('link');
      dns.rel = 'dns-prefetch';
      dns.href = 'https://googlevideo.com';
      document.head.appendChild(dns);
    }
  }

  function getAdaptivePreloadProfile() {
    try {
      const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection;
      const effectiveType = String(conn?.effectiveType || '').toLowerCase();
      const saveData = Boolean(conn?.saveData);
      const memGb = Number(navigator?.deviceMemory || 0);

      if (saveData || effectiveType === 'slow-2g' || effectiveType === '2g') {
        return { queueDepth: 2, playerDepth: 1, warmBufferDepth: 0, delays: [350, 900], tier: 'slow' };
      }
      if (effectiveType === '3g' || (memGb > 0 && memGb <= 2)) {
        return { queueDepth: 2, playerDepth: 1, warmBufferDepth: 1, delays: [200, 850], tier: 'moderate' };
      }
    } catch (_) {}
    // Prioritize 100% bandwidth to active reel first; then warm-start next reel's opening chunk
    return { queueDepth: 3, playerDepth: 2, warmBufferDepth: 1, delays: [120, 900, 1400], tier: 'fast' };
  }

  function clearPendingPreloadTimers() {
    for (const t of preloadTimers) {
      clearTimeout(t);
    }
    preloadTimers.clear();
  }

  function abortPreloadRequest(slideIdx) {
    const ac = preloadAbortControllers.get(slideIdx);
    if (!ac) return;
    preloadAbortControllers.delete(slideIdx);
    try { ac.abort(); } catch (_) {}
  }

  function destroyPreloadedEntry(slideIdx) {
    abortPreloadRequest(slideIdx);
    const entry = preloadedPlayers.get(slideIdx);
    if (!entry) return;
    preloadedPlayers.delete(slideIdx);
    if (entry.warmHoldTimer) {
      clearTimeout(entry.warmHoldTimer);
      entry.warmHoldTimer = null;
    }
    try { entry.player?.stopVideo?.(); } catch (_) {}
    try { entry.player?.destroy?.(); } catch (_) {}
    if (entry.hostEl && entry.hostEl.isConnected !== false) {
      entry.hostEl.innerHTML = '';
    }
  }

  function releaseAllPreloadedPlayers() {
    clearPendingPreloadTimers();
    for (const idx of Array.from(preloadAbortControllers.keys())) {
      abortPreloadRequest(idx);
    }
    for (const idx of Array.from(preloadedPlayers.keys())) {
      destroyPreloadedEntry(idx);
    }
  }

  function releaseDistantPreloadedPlayers(profile = getAdaptivePreloadProfile()) {
    const minKeep = state.currentIndex + 1;
    const maxKeep = state.currentIndex + profile.queueDepth;
    for (const idx of Array.from(preloadAbortControllers.keys())) {
      if (idx < minKeep || idx > maxKeep) {
        abortPreloadRequest(idx);
      }
    }
    for (const [idx, entry] of Array.from(preloadedPlayers.entries())) {
      const expectedId = state.reels[idx]?.youtube_id;
      if (idx < minKeep || idx > maxKeep || !expectedId || entry.ytId !== expectedId) {
        destroyPreloadedEntry(idx);
      }
    }
  }

  function clearVideoRevealTimer() {
    if (videoRevealTimer) {
      clearTimeout(videoRevealTimer);
      videoRevealTimer = null;
    }
  }

  function scheduleVideoFrameReveal(delayMs = 150) {
    clearVideoRevealTimer();
    if (delayMs <= 0) {
      if (state.isPlaying && state.playerReady && !state.userPaused && !state.isScrolling) {
        state.videoFrameVisible = true;
        syncControlsDom();
      }
      return;
    }
    videoRevealTimer = setTimeout(() => {
      videoRevealTimer = null;
      if (state.isPlaying && state.playerReady && !state.userPaused && !state.isScrolling) {
        state.videoFrameVisible = true;
        syncControlsDom();
      }
    }, delayMs);
  }

  function clearBufferSpinnerTimer() {
    if (bufferSpinnerTimer) {
      clearTimeout(bufferSpinnerTimer);
      bufferSpinnerTimer = null;
    }
    state.showBufferSpinner = false;
  }

  function scheduleBufferSpinner(delayMs = 380) {
    if (bufferSpinnerTimer || state.showBufferSpinner) return;
    bufferSpinnerTimer = setTimeout(() => {
      bufferSpinnerTimer = null;
      if (state.playerBuffering && !state.isPlaying && !state.userPaused && !state.autoplayBlocked) {
        state.showBufferSpinner = true;
        syncControlsDom();
      }
    }, delayMs);
  }

  function clearBufferingWatch() {
    if (bufferingWatchTimer) {
      clearTimeout(bufferingWatchTimer);
      bufferingWatchTimer = null;
    }
    bufferingRecoveryAttempted = false;
  }

  function startBufferingWatchdog(reel, slideIdx) {
    if (!reel || !state.active) return;
    if (bufferingWatchTimer) {
      clearTimeout(bufferingWatchTimer);
      bufferingWatchTimer = null;
    }
    const isStillBufferingSame = () =>
      state.active &&
      state.currentIndex === slideIdx &&
      getCurrentReel()?.youtube_id === reel.youtube_id &&
      state.playerBuffering &&
      !state.isPlaying &&
      !state.userPaused &&
      !state.autoplayBlocked;

    bufferingWatchTimer = setTimeout(() => {
      bufferingWatchTimer = null;
      if (!isStillBufferingSame()) return;

      if (!bufferingRecoveryAttempted && state.player) {
        bufferingRecoveryAttempted = true;
        logDebug('buffering_watchdog_retry', reel.youtube_id);
        try {
          state.player.seekTo?.(Math.max(0, state.currentTime || 0), true);
          state.player.playVideo?.();
        } catch (_) {}

        bufferingWatchTimer = setTimeout(() => {
          bufferingWatchTimer = null;
          if (!isStillBufferingSame()) return;
          logWarn('buffering_watchdog_stalled', reel.youtube_id);
          state.playerBuffering = false;
          state.unavailableMap.set(
            reel.youtube_id,
            'Playback stalled while buffering. Tap Retry or swipe to the next reel.'
          );
          destroyPlayer();
          render();
        }, 6000);
      }
    }, 6500);
  }

  function attachYoutubePlayerEvents(playerGetter, reel, slideIdx, { isPreload = false } = {}) {
    const isCurrentlyActive = () =>
      state.active &&
      state.currentIndex === slideIdx &&
      state.player === playerGetter() &&
      getCurrentReel()?.youtube_id === reel.youtube_id;

    return {
      onReady: (ev) => {
        const preEntry = preloadedPlayers.get(slideIdx);
        if (preEntry && preEntry.player === ev.target) {
          preEntry.ready = true;
        }
        if (!isCurrentlyActive()) {
          // Keep background players strictly muted; warm-buffer opening frames when eligible
          try {
            ev.target.mute();
            if (preEntry && preEntry.player === ev.target && preEntry.shouldWarmBuffer && !preEntry.warmBuffered && !preEntry.warming) {
              preEntry.warming = true;
              ev.target.playVideo();
            } else {
              ev.target.pauseVideo();
            }
          } catch (_) {}
          return;
        }

        state.playerReady = true;
        state.playerBuffering = false;
        markReelViewed(reel.youtube_id);
        try {
          if (state.isMuted) ev.target.mute();
          else ev.target.unMute();
          if (!state.userPaused) ev.target.playVideo();
        } catch (_) {}

        if (!state.userPaused) {
          armAutoplayWatch(isCurrentlyActive);
        }

        startProgressLoop();
        syncControlsDom();
      },
      onStateChange: (ev) => {
        const code = ev.data;
        if (!isCurrentlyActive()) {
          if (code === 1) {
            const preEntry = preloadedPlayers.get(slideIdx);
            if (preEntry && preEntry.player === ev.target && !preEntry.warmBuffered) {
              // Hold muted warm-buffer for ~380ms so YouTube caches the opening segment in RAM,
              // then rewind to 0 & pause so swiping starts instantaneously while streaming the rest!
              if (!preEntry.warmHoldTimer) {
                try { ev.target.mute(); } catch (_) {}
                preEntry.warmHoldTimer = setTimeout(() => {
                  preEntry.warmHoldTimer = null;
                  if (isCurrentlyActive()) return;
                  try {
                    ev.target.pauseVideo();
                    ev.target.seekTo?.(0, true);
                  } catch (_) {}
                  preEntry.warming = false;
                  preEntry.warmBuffered = true;
                }, 380);
              }
            } else {
              try {
                ev.target.pauseVideo();
                ev.target.seekTo?.(0, true);
              } catch (_) {}
            }
          }
          return;
        }
        if (code === 1) {
          clearAutoplayWatch();
          clearBufferingWatch();
          clearBufferSpinnerTimer();
          state.isPlaying = true;
          state.userPaused = false;
          state.playerBuffering = false;
          state.autoplayBlocked = false;
          markReelViewed(reel.youtube_id);
          startProgressLoop();
          // Reveal video after YouTube's internal brief startup HUD clears (~150ms)
          scheduleVideoFrameReveal(state.videoFrameVisible ? 0 : 150);
          // For 16:9 landscape reels only, start/sync the blurred enlarged background video once active playback begins
          if (resolveReelAspect(reel).isLandscape16x9) {
            ensureLandscapeBgPlayer(reel, slideIdx);
          } else {
            destroyLandscapeBgPlayer();
          }
          // Phase 2: Now that active reel is actively playing, warm-start the next reel's opening chunk!
          prewarmNearbyReels(true, { allowPlayerPreload: true });
        } else if (code === 2) {
          // Guard: if a device's media decoder paused the main video right as the blurred bg video started,
          // disable the live bg player for this session and keep the crisp blurred frame so playback never stalls.
          if (
            landscapeBgPlayer &&
            landscapeBgStartedAt > 0 &&
            Date.now() - landscapeBgStartedAt < 1800 &&
            !state.userPaused &&
            !state.isScrolling
          ) {
            landscapeBgDisabledForSession = true;
            destroyLandscapeBgPlayer();
            try { ev.target.playVideo(); } catch (_) {}
            return;
          }
          clearBufferingWatch();
          clearBufferSpinnerTimer();
          clearVideoRevealTimer();
          state.isPlaying = false;
          state.videoFrameVisible = false;
          state.playerBuffering = false;
          syncLandscapeBgPlayerPlayback('pause');
        } else if (code === 3) {
          if (!state.autoplayBlocked && !state.userPaused) {
            state.isPlaying = false;
            state.playerBuffering = true;
            scheduleBufferSpinner(380);
            startBufferingWatchdog(reel, slideIdx);
          }
        } else if (code === 0) {
          try {
            ev.target.seekTo(0, true);
            ev.target.playVideo();
          } catch (_) {}
          syncLandscapeBgPlayerPlayback('restart');
        }
        syncControlsDom();
      },
      onError: (ev) => {
        if (!isCurrentlyActive()) {
          if (isPreload) destroyPreloadedEntry(slideIdx);
          return;
        }
        const errCode = Number(ev.data || 0);
        const reason =
          errCode === 101 || errCode === 150
            ? 'Embedding was disabled by the creator on YouTube.'
            : errCode === 100
              ? 'This video was removed or set to private on YouTube.'
              : errCode === 2
                ? 'Invalid YouTube video ID.'
                : 'This video cannot be played in the embedded player right now.';
        logWarn('youtube_player_error', `${reel.youtube_id} code=${errCode} ${reason}`);
        clearBufferingWatch();
        clearBufferSpinnerTimer();
        clearVideoRevealTimer();
        state.unavailableMap.set(reel.youtube_id, reason);
        if (bridge.getSession()?.accessToken) {
          bridge.supabaseRequest('/rest/v1/rpc/mark_feed_reel_unavailable', 'POST', {
            p_youtube_id: reel.youtube_id
          }).catch(() => {});
        }
        destroyPlayer();
        render();
      }
    };
  }

  function armAutoplayWatch(isCurrentlyActive) {
    clearAutoplayWatch();
    autoplayWatchTimer = setTimeout(() => {
      if (!isCurrentlyActive()) return;
      try {
        const ps = state.player.getPlayerState?.();
        if (ps !== 1 && ps !== 3) {
          if (!state.isMuted) {
            persistMute(true);
            state.player.mute();
            state.player.playVideo();
            setTimeout(() => {
              if (!state.isPlaying && isCurrentlyActive()) {
                state.playerBuffering = false;
                state.autoplayBlocked = true;
                syncControlsDom();
              }
            }, 700);
          } else {
            state.playerBuffering = false;
            state.autoplayBlocked = true;
            syncControlsDom();
          }
        }
      } catch (_) {}
    }, 950);
  }

  function buildOfficialPlayerVars(youtubeId, autoplay) {
    const origin =
      typeof window !== 'undefined' && window.location?.origin && window.location.origin.startsWith('http')
        ? window.location.origin
        : undefined;
    // Deliberately omit playlist/loop params: passing playlist=id triggers YouTube's
    // built-in Prev/Pause/Next playlist HUD. Seamless looping is handled via onStateChange(0).
    return buildCleanYouTubePlayerVars(autoplay, origin);
  }

  async function preloadUpcomingReelSlot(targetIdx, rank = 1, profile = getAdaptivePreloadProfile()) {
    if (!state.active || !containerEl) return;
    if (targetIdx <= state.currentIndex || targetIdx > state.currentIndex + profile.queueDepth) return;
    const upcoming = state.reels[targetIdx];
    if (!upcoming || !isValidYouTubeId(upcoming.youtube_id) || state.unavailableMap.has(upcoming.youtube_id)) {
      return;
    }

    // 1. Thumbnail prefetch (deduplicated)
    const thumbUrl = upcoming.thumbnail_url || buildYouTubeThumbnailUrl(upcoming.youtube_id);
    if (thumbUrl && !preloadedThumbs.has(thumbUrl)) {
      preloadedThumbs.add(thumbUrl);
      if (typeof Image === 'function') {
        const img = new Image();
        img.decoding = 'async';
        try { img.fetchPriority = rank <= 2 ? 'high' : 'low'; } catch (_) {}
        img.src = thumbUrl;
      }
    }

    // 2. Automatic dimension & metadata prefetch via official YouTube oEmbed
    // Ensures 16:9 / 4:3 / 1:1 / 9:16 layout is already accurate BEFORE the user swipes to this reel.
    const needsDims = !upcoming.dimensions_verified && !verifiedDimCache.has(upcoming.youtube_id);
    const needsMeta = !upcoming.title || !upcoming.channel_title || upcoming.channel_title === 'Creator';
    if ((needsDims || (needsMeta && !prewarmedMetaIds.has(upcoming.youtube_id))) && typeof fetch === 'function') {
      abortPreloadRequest(targetIdx);
      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      if (ac) preloadAbortControllers.set(targetIdx, ac);
      detectAndApplyReelDimensions(upcoming, targetIdx, { signal: ac?.signal }).finally(() => {
        if (ac && preloadAbortControllers.get(targetIdx) === ac) {
          preloadAbortControllers.delete(targetIdx);
        }
      });
    } else if (verifiedDimCache.has(upcoming.youtube_id)) {
      detectAndApplyReelDimensions(upcoming, targetIdx);
    }

    // 3. Adaptive YouTube player pre-initialization & opening-segment warm-buffering
    // Only spawn background iframes AFTER the active reel has started playing (zero bandwidth theft!)
    if (!profile.allowPlayerPreload || rank > profile.playerDepth) return;
    const shouldWarmBuffer = rank <= profile.warmBufferDepth;

    const existing = preloadedPlayers.get(targetIdx);
    if (existing && existing.ytId === upcoming.youtube_id && existing.hostEl?.querySelector('iframe')) {
      if (shouldWarmBuffer && !existing.shouldWarmBuffer) {
        existing.shouldWarmBuffer = true;
        if (existing.ready && !existing.warmBuffered && !existing.warming) {
          existing.warming = true;
          try {
            existing.player?.mute?.();
            existing.player?.playVideo?.();
          } catch (_) {}
        }
      }
      return;
    }
    destroyPreloadedEntry(targetIdx);

    const targetSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${targetIdx}"]`);
    const hostEl = targetSlide?.querySelector('.au-reel-yt-host');
    if (!hostEl) return;

    try {
      const YT = await loadYouTubeIframeApi();
      if (!state.active || !containerEl) return;
      const latestProfile = getAdaptivePreloadProfile();
      if (targetIdx <= state.currentIndex || targetIdx > state.currentIndex + latestProfile.queueDepth) return;
      if (state.reels[targetIdx]?.youtube_id !== upcoming.youtube_id) return;

      const domId = `au-reel-yt-pre-${targetIdx}-${upcoming.youtube_id}`;
      hostEl.innerHTML = `<div id="${domId}"></div>`;

      let prePlayer = null;
      const events = attachYoutubePlayerEvents(() => prePlayer, upcoming, targetIdx, { isPreload: true });

      prePlayer = new YT.Player(domId, {
        videoId: upcoming.youtube_id,
        width: '100%',
        height: '100%',
        host: 'https://www.youtube.com',
        playerVars: buildOfficialPlayerVars(upcoming.youtube_id, false),
        events
      });

      preloadedPlayers.set(targetIdx, {
        ytId: upcoming.youtube_id,
        player: prePlayer,
        ready: false,
        hostEl,
        shouldWarmBuffer,
        warming: false,
        warmBuffered: false,
        warmHoldTimer: null
      });
    } catch (_) {}
  }

  function prewarmNearbyReels(allowLoadMore = true, { allowPlayerPreload = false } = {}) {
    injectYouTubePreconnects();
    clearPendingPreloadTimers();
    const baseProfile = getAdaptivePreloadProfile();
    const canSpawnPlayers = Boolean(allowPlayerPreload || (state.isPlaying && state.playerReady));
    const profile = { ...baseProfile, allowPlayerPreload: canSpawnPlayers };
    releaseDistantPreloadedPlayers(baseProfile);

    if (state.active) {
      for (let rank = 1; rank <= profile.queueDepth; rank += 1) {
        const targetIdx = state.currentIndex + rank;
        if (targetIdx >= state.reels.length) break;
        const delayMs = canSpawnPlayers ? (profile.delays[rank - 1] ?? rank * 450) : 0;
        const timerId = setTimeout(() => {
          preloadTimers.delete(timerId);
          preloadUpcomingReelSlot(targetIdx, rank, profile);
        }, delayMs);
        preloadTimers.add(timerId);
      }
    }

    // Fetch next batch early so the rolling preload queue never runs dry
    if (allowLoadMore && state.hasMore && !state.loadingMore && state.reels.length - state.currentIndex <= 6) {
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
          if (landscapeBgPlayer && landscapeBgReady) {
            syncLandscapeBgPlayerPlayback('sync');
          }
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
    const pct = state.duration > 0 ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100)) : 0;
    if (fill) fill.style.width = `${pct.toFixed(2)}%`;
    if (thumb) thumb.style.left = `${pct.toFixed(2)}%`;
  }

  function flashCenterFeedback(iconKind) {
    if (centerFlashTimer) clearTimeout(centerFlashTimer);
    state.centerFlashIcon = iconKind;
    syncControlsDom();
    centerFlashTimer = setTimeout(() => {
      state.centerFlashIcon = '';
      syncControlsDom();
    }, 520);
  }

  function getActiveDirectVideoEl() {
    if (!containerEl) return null;
    const activeSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
    return activeSlide?.querySelector('video') || null;
  }

  function activateSpeedBoost(zone = 'right') {
    if (!state.active || !state.player || !state.playerReady) return false;
    let isCurrentlyPlaying = state.isPlaying;
    try {
      const ps = state.player.getPlayerState?.();
      if (ps === 1) isCurrentlyPlaying = true;
      else if (ps === 2 || ps === 0) isCurrentlyPlaying = false;
    } catch (_) {}
    if (!isCurrentlyPlaying || state.userPaused) return false;

    const result = applyPlayerPlaybackRate(state.player, 2, getActiveDirectVideoEl());
    if (!result.applied || result.rate <= 1) return false;

    state.playbackSpeed = result.rate;
    state.speedZone = zone === 'left' ? 'left' : 'right';
    syncLandscapeBgPlayerPlayback('sync', result.rate);
    syncControlsDom();
    return true;
  }

  function restoreNormalSpeed() {
    const wasFast = state.playbackSpeed !== 1 || Boolean(state.speedZone);
    state.playbackSpeed = 1;
    state.speedZone = '';
    if (state.player && state.playerReady) {
      applyPlayerPlaybackRate(state.player, 1, getActiveDirectVideoEl());
    } else if (getActiveDirectVideoEl()) {
      applyPlayerPlaybackRate(null, 1, getActiveDirectVideoEl());
    }
    syncLandscapeBgPlayerPlayback('sync', 1);
    if (wasFast) {
      syncControlsDom();
    }
  }

  function cancelActiveGesture(reason = 'reset') {
    if (typeof activeGestureCanceler === 'function') {
      try { activeGestureCanceler(reason); } catch (_) {}
      activeGestureCanceler = null;
    }
    restoreNormalSpeed();
  }

  function destroyPlayer({ preserveHostIdx = -1 } = {}) {
    cancelActiveGesture('destroy');
    destroyLandscapeBgPlayer();
    clearVideoRevealTimer();
    clearBufferSpinnerTimer();
    stopProgressLoop();
    clearAutoplayWatch();
    clearBufferingWatch();
    state.videoFrameVisible = false;
    state.isPlaying = false;
    // Cover iframe with poster BEFORE calling stop/destroy so YouTube HUD never flashes
    if (containerEl) {
      containerEl.querySelectorAll('.au-reel-slide').forEach((slideEl) => {
        const sIdx = Number(slideEl.getAttribute('data-slide-idx'));
        if (sIdx !== preserveHostIdx) {
          slideEl.classList.remove('is-playing-live', 'is-buffering-live');
        }
      });
    }
    if (state.player) {
      try { state.player.setPlaybackRate?.(1); } catch (_) {}
      try { state.player.stopVideo?.(); } catch (_) {}
      try { state.player.destroy?.(); } catch (_) {}
    }
    state.player = null;
    state.playerMountedVideoId = null;
    activePlayerSlideIdx = -1;
    state.playerReady = false;
    state.playerBuffering = false;
    state.userPaused = false;
    state.autoplayBlocked = false;
    state.playbackSpeed = 1;
    state.speedZone = '';
    state.currentTime = 0;
    state.duration = 0;

    if (containerEl) {
      // Preserve promoted host and all active preloaded player hosts
      containerEl.querySelectorAll('.au-reel-slide').forEach((slideEl) => {
        const sIdx = Number(slideEl.getAttribute('data-slide-idx'));
        if (sIdx !== preserveHostIdx && !preloadedPlayers.has(sIdx)) {
          const host = slideEl.querySelector('.au-reel-yt-host');
          if (host) host.innerHTML = '';
        }
      });
    }
  }

  function pausePlayback() {
    cancelActiveGesture('pause');
    clearVideoRevealTimer();
    clearBufferSpinnerTimer();
    clearAutoplayWatch();
    clearBufferingWatch();
    state.isPlaying = false;
    state.videoFrameVisible = false;
    // Cover iframe with crisp poster BEFORE calling pauseVideo so YouTube's pause/prev/next overlay never appears
    syncControlsDom();
    if (state.player && state.playerReady) {
      try { state.player.setPlaybackRate?.(1); } catch (_) {}
      try { state.player.pauseVideo?.(); } catch (_) {}
    }
    syncLandscapeBgPlayerPlayback('pause');
  }

  function togglePlayPause() {
    if (!state.player || !state.playerReady) return;
    restoreNormalSpeed();
    state.autoplayBlocked = false;
    try {
      const ps = state.player.getPlayerState?.();
      if (ps === 1 || ps === 3 || state.isPlaying) {
        clearVideoRevealTimer();
        state.userPaused = true;
        state.isPlaying = false;
        state.videoFrameVisible = false;
        syncControlsDom();
        state.player.pauseVideo();
        syncLandscapeBgPlayerPlayback('pause');
        flashCenterFeedback('pause');
      } else {
        state.userPaused = false;
        state.player.playVideo();
        syncLandscapeBgPlayerPlayback('play');
        flashCenterFeedback('play');
      }
    } catch (_) {}
    syncControlsDom();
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

  async function toggleDesktopFullscreen() {
    if (typeof document === 'undefined' || !containerEl) return;
    const targetEl =
      containerEl.querySelector('.au-reel-viewport-wrap') ||
      containerEl.querySelector('.au-reels-shell') ||
      containerEl;

    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement || null;
      if (fsEl) {
        if (typeof document.exitFullscreen === 'function') await document.exitFullscreen();
        else if (typeof document.webkitExitFullscreen === 'function') await document.webkitExitFullscreen();
        state.isFullscreen = false;
      } else if (typeof targetEl.requestFullscreen === 'function') {
        await targetEl.requestFullscreen();
        state.isFullscreen = true;
      } else if (typeof targetEl.webkitRequestFullscreen === 'function') {
        await targetEl.webkitRequestFullscreen();
        state.isFullscreen = true;
      } else {
        bridge.showToast('Fullscreen is not supported in this window.', false);
      }
    } catch (_) {
      state.isFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    }
    syncControlsDom();
  }

  function syncControlsDom() {
    if (!containerEl) return;
    const wrap = containerEl.querySelector('.au-reel-viewport-wrap');
    if (wrap) wrap.classList.toggle('is-fullscreen', state.isFullscreen);

    const activeSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
    if (activeSlide) {
      const reel = getCurrentReel();
      const isUnavailable = Boolean(state.unavailableMap.has(reel?.youtube_id));
      const showBlackBuffering = Boolean(
        state.showBufferSpinner &&
        state.playerBuffering &&
        !state.isPlaying &&
        !state.userPaused &&
        !state.autoplayBlocked &&
        !isUnavailable
      );
      const liveVisible = Boolean(
        state.isPlaying &&
        state.playerReady &&
        state.videoFrameVisible &&
        !state.userPaused &&
        !state.isScrolling
      );
      activeSlide.classList.toggle('is-playing-live', liveVisible);
      activeSlide.classList.toggle('is-buffering-live', showBlackBuffering);

      // Transient-only center tap Play/Pause animation (auto-hides; zero permanent play buttons)
      const gestureFeedback = activeSlide.querySelector('.au-reel-gesture-feedback');
      if (gestureFeedback) {
        const showTransientPulse = Boolean(!showBlackBuffering && !isUnavailable && state.centerFlashIcon);
        gestureFeedback.classList.toggle('is-visible', showTransientPulse);
        if (showTransientPulse) {
          gestureFeedback.innerHTML =
            state.centerFlashIcon === 'pause'
              ? `<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>`
              : `<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>`;
        }
      }

      // Subtle 2x Speed Indicator Pill (visible ONLY while left/right long-press is active)
      const speedBadge = activeSlide.querySelector('.au-reel-speed-badge');
      if (speedBadge) {
        const isFast = state.playbackSpeed > 1 && !isUnavailable && !showBlackBuffering;
        speedBadge.classList.toggle('is-visible', isFast);
        speedBadge.setAttribute('aria-hidden', isFast ? 'false' : 'true');
        if (isFast) {
          const rateLabel = Number.isInteger(state.playbackSpeed)
            ? `${state.playbackSpeed}x Speed`
            : `${state.playbackSpeed.toFixed(2).replace(/0$/, '')}x Speed`;
          const textNode = speedBadge.querySelector('.au-reel-speed-label');
          if (textNode) textNode.textContent = rateLabel;
        }
      }

      const muteBtn = activeSlide.querySelector('[data-reel-action="toggle-mute"]');
      if (muteBtn) {
        muteBtn.setAttribute('aria-label', state.isMuted ? 'Unmute' : 'Mute');
        muteBtn.classList.toggle('is-active', !state.isMuted);
        muteBtn.innerHTML = state.isMuted
          ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
          : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
      }

      const fsBtn = activeSlide.querySelector('[data-reel-action="toggle-fullscreen"]');
      if (fsBtn) {
        fsBtn.setAttribute('aria-label', state.isFullscreen ? 'Exit fullscreen' : 'Fullscreen');
        fsBtn.classList.toggle('is-active', state.isFullscreen);
        fsBtn.innerHTML = state.isFullscreen
          ? `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`
          : `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
      }

      const loader = activeSlide.querySelector('.au-reel-black-buffer-curtain');
      if (loader) {
        loader.classList.toggle('visible', showBlackBuffering);
      }
    }

    updateProgressDomInPlace();
  }

  async function mountActivePlayer() {
    if (!state.active || !containerEl) return;
    const reel = getCurrentReel();
    if (!reel || !isValidYouTubeId(reel.youtube_id) || state.unavailableMap.has(reel.youtube_id)) {
      destroyPlayer();
      return;
    }

    const targetSlideIdx = state.currentIndex;
    const activeSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${targetSlideIdx}"]`);
    if (!activeSlide) return;
    const hostEl = activeSlide.querySelector('.au-reel-yt-host');
    if (!hostEl) return;

    // Immediately verify real video dimensions & apply proportional layout in parallel with player init
    bindDirectVideoDimensionDetector(activeSlide, targetSlideIdx, reel);
    detectAndApplyReelDimensions(reel, targetSlideIdx);

    // Case 1: Active player already mounted cleanly on this exact slide (never restart playing video)
    if (
      state.player &&
      activePlayerSlideIdx === targetSlideIdx &&
      state.playerMountedVideoId === reel.youtube_id &&
      hostEl.querySelector('iframe')
    ) {
      if (state.playerReady && !state.userPaused) {
        try {
          if (state.isMuted) state.player.mute();
          else state.player.unMute();
          const ps = state.player.getPlayerState?.();
          if (ps !== 1 && ps !== 3) state.player.playVideo();
        } catch (_) {}
        startProgressLoop();
      }
      syncControlsDom();
      return;
    }

    // Case 2: Atomic promotion of preloaded/warm-buffered player for instantaneous playback
    const preEntry = preloadedPlayers.get(targetSlideIdx);
    if (preEntry && preEntry.ytId === reel.youtube_id && preEntry.hostEl === hostEl && hostEl.querySelector('iframe')) {
      if (preEntry.warmHoldTimer) {
        clearTimeout(preEntry.warmHoldTimer);
        preEntry.warmHoldTimer = null;
      }
      preloadedPlayers.delete(targetSlideIdx);
      abortPreloadRequest(targetSlideIdx);
      destroyPlayer({ preserveHostIdx: targetSlideIdx });
      state.player = preEntry.player;
      activePlayerSlideIdx = targetSlideIdx;
      state.playerMountedVideoId = reel.youtube_id;
      state.duration = Number(reel.duration_seconds || 0);
      state.playerReady = Boolean(preEntry.ready);
      state.playerBuffering = !preEntry.ready && !preEntry.warmBuffered;
      if (state.playerBuffering) scheduleBufferSpinner(380);
      syncControlsDom();

      const isCurrentlyActive = () =>
        state.active &&
        state.currentIndex === targetSlideIdx &&
        state.player === preEntry.player &&
        getCurrentReel()?.youtube_id === reel.youtube_id;

      if (preEntry.ready) {
        markReelViewed(reel.youtube_id);
        try {
          if (state.isMuted) state.player.mute();
          else state.player.unMute();
          state.player.playVideo();
        } catch (_) {}
        armAutoplayWatch(isCurrentlyActive);
        startProgressLoop();
      } else {
        startBufferingWatchdog(reel, targetSlideIdx);
      }
      return;
    }

    // Case 3: Fresh YT.Player initialization (100% bandwidth dedicated until PLAYING fires)
    destroyPlayer();
    state.playerBuffering = true;
    scheduleBufferSpinner(380);
    state.playerMountedVideoId = reel.youtube_id;
    activePlayerSlideIdx = targetSlideIdx;
    state.duration = Number(reel.duration_seconds || 0);
    syncControlsDom();
    startBufferingWatchdog(reel, targetSlideIdx);

    try {
      const YT = await loadYouTubeIframeApi();
      if (!state.active || !containerEl) return;
      const cur = getCurrentReel();
      if (!cur || cur.youtube_id !== reel.youtube_id || state.currentIndex !== targetSlideIdx) return;

      const curSlide = containerEl.querySelector(`.au-reel-slide[data-slide-idx="${targetSlideIdx}"]`);
      const targetHost = curSlide?.querySelector('.au-reel-yt-host');
      if (!targetHost) return;

      const playerDomId = `au-reel-yt-inner-${targetSlideIdx}-${reel.youtube_id}`;
      targetHost.innerHTML = `<div id="${playerDomId}"></div>`;

      const events = attachYoutubePlayerEvents(() => state.player, reel, targetSlideIdx, { isPreload: false });

      state.player = new YT.Player(playerDomId, {
        videoId: reel.youtube_id,
        width: '100%',
        height: '100%',
        host: 'https://www.youtube.com',
        playerVars: buildOfficialPlayerVars(reel.youtube_id, true),
        events
      });
    } catch (err) {
      logWarn('youtube_api_init_failed', err?.message || err);
      clearBufferingWatch();
      state.playerBuffering = false;
      state.initStatus = typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'playback_error';
      state.error = err?.message || 'Unable to initialize YouTube player.';
      if (state.reels.length === 0) render();
      else bridge.showToast(state.error, true);
    }
  }

  function getEdgeDiscoveryEndpoints() {
    const endpoints = [];
    try {
      if (typeof window !== 'undefined' && window.location) {
        const origin = String(window.location.origin || '');
        const proto = String(window.location.protocol || '');
        if (origin && origin !== 'null' && (proto === 'http:' || proto === 'https:')) {
          endpoints.push(`${origin}/api/reels-discover`);
        }
      }
    } catch (_) {}
    const prodEndpoint = 'https://animeuniverse.pages.dev/api/reels-discover';
    if (!endpoints.includes(prodEndpoint)) {
      endpoints.push(prodEndpoint);
    }
    return endpoints;
  }

  async function runEdgeLiveDiscovery({ page = 0, queriesPerRun = 5 } = {}) {
    if (typeof fetch !== 'function') {
      return { ok: false, initStatus: 'network_error', error: 'Fetch API unavailable.', items: [], upserted: 0 };
    }
    const excludeSet = new Set(getRecentlyViewedList());
    for (const r of state.reels) {
      if (r?.youtube_id) excludeSet.add(r.youtube_id);
    }
    const endpoints = getEdgeDiscoveryEndpoints();
    let lastErr = null;

    for (const endpoint of endpoints) {
      try {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 14000) : null;
        try {
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              seed: state.feedSeed,
              page,
              queriesPerRun,
              excludeIds: Array.from(excludeSet).slice(0, 120)
            }),
            ...(controller ? { signal: controller.signal } : {})
          });
          if (resp.status === 404 || resp.status === 405) continue;
          const data = await resp.json().catch(() => null);
          if (!resp.ok || !data?.ok || !Array.isArray(data.items)) {
            lastErr = new Error(data?.error || `Live discovery failed (${resp.status})`);
            continue;
          }
          const verified = data.items.map(normalizeAndVerifyReel).filter(Boolean);
          logDebug('edge_live_discovery_response', `items=${verified.length} page=${page}`);
          return {
            ok: true,
            items: verified,
            upserted: verified.length,
            hasMore: data.has_more !== false,
            source: 'edge_live_discovery'
          };
        } finally {
          if (timer) clearTimeout(timer);
        }
      } catch (err) {
        lastErr = err;
      }
    }
    const cls = classifyDiscoveryFailure(lastErr || new Error('Network request failed while discovering fan-made Reels.'));
    return { ok: false, initStatus: cls.initStatus, error: cls.error, items: [], upserted: 0 };
  }

  async function queryUnifiedReelsRpc(offset = 0) {
    if (supportsExtendedRpc) {
      try {
        return await boundedSupabaseRequest(
          '/rest/v1/rpc/get_feed_reels_page',
          'POST',
          {
            p_limit: 16,
            p_offset: offset,
            p_category: null,
            p_seed: state.feedSeed,
            p_exclude_ids: getRecentlyViewedList()
          },
          13000
        );
      } catch (err) {
        const msg = String(err?.message || '').toLowerCase();
        if (err?.status === 404 || msg.includes('pgrst202') || msg.includes('could not find the function')) {
          supportsExtendedRpc = false;
        } else {
          throw err;
        }
      }
    }

    return boundedSupabaseRequest(
      '/rest/v1/rpc/get_feed_reels_page',
      'POST',
      {
        p_limit: 16,
        p_offset: offset,
        p_category: null
      },
      13000
    );
  }

  async function runDiscovery({ force = false, queriesPerRun = 8, page = 0 } = {}) {
    if (state.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      state.offline = true;
      state.initStatus = 'offline';
      state.error = 'Network unavailable. Reconnect to discover fan-made anime Reels.';
      return { ok: false, initStatus: 'offline', upserted: 0, items: [] };
    }

    if (typeof bridge.discoverFanReels === 'function') {
      return bridge.discoverFanReels({ force, queriesPerRun, seed: state.feedSeed, page });
    }

    let edgeFnFailure = null;
    try {
      const payload = {
        force: Boolean(force),
        queriesPerRun
      };

      const data = await boundedSupabaseRequest('/functions/v1/feed-reels-discovery', 'POST', payload, 12000);
      logDebug('edge_discovery_response', `ok=${Boolean(data?.ok)} upserted=${data?.verified_upserted || 0}`);

      if (data?.ok && Number(data?.verified_upserted || 0) > 0) {
        return {
          ok: true,
          upserted: Number(data.verified_upserted || 0),
          code: data?.code || data?.status || 'synced',
          items: Array.isArray(data?.items) ? data.items : [],
          data
        };
      }
      if (data?.quota_exhausted && Number(data?.verified_upserted || 0) === 0) {
        edgeFnFailure = {
          ok: false,
          initStatus: 'quota_exceeded',
          error: data.error || 'YouTube Data API daily quota exceeded. Please try again later.',
          upserted: 0,
          data
        };
      } else if (data?.skipped || data?.ok === false) {
        const cls = classifyDiscoveryFailure(new Error(data.reason || data.error || 'Discovery unavailable.'));
        edgeFnFailure = {
          ok: false,
          initStatus: cls.initStatus,
          error: data.reason || data.error || cls.error,
          upserted: Number(data?.verified_upserted || 0),
          data
        };
      }
    } catch (err) {
      const cls = classifyDiscoveryFailure(err);
      logDebug('edge_discovery_error', cls.error);
      edgeFnFailure = {
        ok: false,
        initStatus: cls.initStatus,
        error: cls.error,
        upserted: 0
      };
    }

    // Fallback cleanly to Cloudflare Edge /api/reels-discover when Supabase Edge Function is undeployed/empty/blocked
    const liveDisc = await runEdgeLiveDiscovery({ page, queriesPerRun: Math.min(6, queriesPerRun) });
    if (liveDisc.ok && liveDisc.items.length > 0) {
      return liveDisc;
    }

    return edgeFnFailure && edgeFnFailure.initStatus !== 'empty_pool' ? edgeFnFailure : liveDisc;
  }

  async function fetchReelsPage(reset = false, opts = {}) {
    const manualRetry = Boolean(opts.manualRetry);
    const fallbackReels = Array.isArray(opts.fallbackReels) ? opts.fallbackReels : [];
    let hydratedFromCache = false;

    if (reset) {
      state.loading = true;
      state.initStatus = state.offline ? 'offline' : 'initializing';
      state.error = '';
      state.hasMore = true;
      state.nextOffset = 0;
      if (manualRetry) {
        rotateFeedSeed();
        discoveryAttempted = false;
        liveDiscoveryMode = false;
        liveDiscoveryPage = 0;
        releaseAllPreloadedPlayers();
        destroyPlayer();
      }

      if (!manualRetry) {
        const cached = readCachedReels();
        if (cached && cached.items.length > 0 && state.reels.length === 0) {
          const verifiedCached = cached.items.map(normalizeAndVerifyReel).filter(Boolean);
          if (verifiedCached.length > 0) {
            hydratedFromCache = true;
            state.reels = diversifyAndShuffleReels(verifiedCached, viewedMap, state.feedSeed);
            state.hasMore = Boolean(cached.hasMore);
            state.nextOffset = Number(cached.nextOffset || verifiedCached.length);
            state.initStatus = 'ready';
            state.loading = false;
            render();
            if (state.active) {
              mountActivePlayer();
              prewarmNearbyReels(false);
            }
          } else {
            render();
          }
        } else {
          render();
        }
      } else {
        render();
      }
    } else {
      if (state.loadingMore || !state.hasMore) return;
      state.loadingMore = true;
    }

    let appendedNewSlides = false;

    try {
      if (reset && !hydratedFromCache) {
        state.initStatus = state.offline ? 'offline' : 'loading_videos';
      }

      if (!reset && liveDiscoveryMode) {
        const batch = await runEdgeLiveDiscovery({ page: liveDiscoveryPage, queriesPerRun: 5 });
        liveDiscoveryPage += 1;
        if (batch.ok && batch.items.length > 0) {
          const seen = new Set(state.reels.map((r) => r.youtube_id));
          const freshOnly = batch.items.filter((it) => !seen.has(it.youtube_id));
          const diversifiedBatch = diversifyAndShuffleReels(freshOnly, viewedMap, state.feedSeed);
          if (diversifiedBatch.length > 0) {
            state.reels.push(...diversifiedBatch);
            appendedNewSlides = true;
            writeCachedReels(state.reels, true, state.reels.length);
          }
          state.hasMore = state.reels.length < 180;
        } else {
          state.hasMore = false;
        }
        return;
      }

      const offset = reset ? 0 : state.nextOffset;
      let res = null;
      let rpcErr = null;
      try {
        res = await queryUnifiedReelsRpc(offset);
      } catch (err) {
        rpcErr = err;
        logWarn('rpc_fetch_reels_error', err?.message || err);
      }

      const rawIncoming = Array.isArray(res?.items) ? res.items : [];
      const verifiedIncoming = rawIncoming.map(normalizeAndVerifyReel).filter(Boolean);

      if (typeof res?.pool_total === 'number') {
        state.poolTotal = Math.max(0, Number(res.pool_total));
      }

      if (reset && hydratedFromCache) {
        // Never restart or replace the active playing video after cache hydration — append unseen items only
        if (res) {
          const seen = new Set(state.reels.map((r) => r.youtube_id));
          const freshOnly = [];
          for (const item of verifiedIncoming) {
            if (!seen.has(item.youtube_id)) {
              seen.add(item.youtube_id);
              freshOnly.push(item);
            }
          }
          const diversifiedFresh = diversifyAndShuffleReels(freshOnly, viewedMap, state.feedSeed);
          if (diversifiedFresh.length > 0) {
            state.reels.push(...diversifiedFresh);
            appendedNewSlides = true;
          }
          state.nextOffset = Math.max(state.nextOffset, rawIncoming.length);
          state.hasMore = Boolean(res.has_more);
          writeCachedReels(state.reels, state.hasMore, state.nextOffset);
        }
      } else if (reset) {
        const deduped = [];
        const seen = new Set();
        for (const item of verifiedIncoming) {
          if (!seen.has(item.youtube_id)) {
            seen.add(item.youtube_id);
            deduped.push(item);
          }
        }
        state.reels = diversifyAndShuffleReels(deduped, viewedMap, state.feedSeed);
        state.currentIndex = 0;
        state.nextOffset = rawIncoming.length;
        state.hasMore = res ? Boolean(res.has_more) : false;
      } else if (res) {
        const seen = new Set(state.reels.map((r) => r.youtube_id));
        const newBatch = [];
        for (const item of verifiedIncoming) {
          if (!seen.has(item.youtube_id)) {
            seen.add(item.youtube_id);
            newBatch.push(item);
          }
        }
        const diversifiedBatch = diversifyAndShuffleReels(newBatch, viewedMap, state.feedSeed);
        if (diversifiedBatch.length > 0) {
          state.reels.push(...diversifiedBatch);
          appendedNewSlides = true;
        }
        state.nextOffset = offset + rawIncoming.length;
        state.hasMore = Boolean(res.has_more);
      }

      state.error = '';

      if (state.reels.length > 0) {
        state.initStatus = 'ready';
        writeCachedReels(state.reels, state.hasMore, state.nextOffset);
      } else if (reset) {
        const shouldDiscover = manualRetry || !discoveryAttempted;
        let disc = { ok: false, initStatus: 'empty_pool', error: '', upserted: 0, items: [] };

        if (shouldDiscover) {
          discoveryAttempted = true;
          state.loading = true;
          state.initStatus = 'loading_videos';
          render();

          disc = await runDiscovery({
            force: manualRetry,
            queriesPerRun: 8,
            page: 0
          });

          if (disc.ok && Array.isArray(disc.items) && disc.items.length > 0) {
            const verifiedDirect = disc.items.map(normalizeAndVerifyReel).filter(Boolean);
            if (verifiedDirect.length > 0) {
              state.reels = diversifyAndShuffleReels(verifiedDirect, viewedMap, state.feedSeed);
              state.currentIndex = 0;
              state.nextOffset = verifiedDirect.length;
              liveDiscoveryMode = true;
              liveDiscoveryPage = 1;
              state.hasMore = true;
              state.initStatus = 'ready';
              writeCachedReels(state.reels, state.hasMore, state.nextOffset);
            }
          } else if (disc.ok && disc.upserted > 0 && !rpcErr) {
            const refreshed = await queryUnifiedReelsRpc(0);
            const rawFresh = Array.isArray(refreshed?.items) ? refreshed.items : [];
            const verifiedFresh = rawFresh.map(normalizeAndVerifyReel).filter(Boolean);
            if (typeof refreshed?.pool_total === 'number') {
              state.poolTotal = Math.max(0, Number(refreshed.pool_total));
            }
            if (verifiedFresh.length > 0) {
              state.reels = diversifyAndShuffleReels(verifiedFresh, viewedMap, state.feedSeed);
              state.currentIndex = 0;
              state.nextOffset = rawFresh.length;
              state.hasMore = Boolean(refreshed?.has_more);
              state.initStatus = 'ready';
              writeCachedReels(state.reels, state.hasMore, state.nextOffset);
            }
          }
        }

        if (state.reels.length === 0) {
          if (fallbackReels.length > 0) {
            state.reels = diversifyAndShuffleReels(fallbackReels, viewedMap, state.feedSeed);
            state.currentIndex = 0;
            state.hasMore = true;
            state.initStatus = 'ready';
            state.error = '';
          } else if (!disc.ok && disc.initStatus && disc.initStatus !== 'empty_pool') {
            state.initStatus = disc.initStatus;
            state.error = disc.error || 'Unable to load verified fan-made Reels right now.';
          } else if (rpcErr) {
            const cls = classifyDiscoveryFailure(rpcErr);
            state.initStatus = cls.initStatus;
            state.error = cls.error;
          } else {
            state.initStatus = 'empty_pool';
            state.error = '';
          }
        }
      }
    } catch (err) {
      logWarn('fetch_reels_error', err?.message || err);
      if (reset && state.reels.length === 0) {
        if (fallbackReels.length > 0) {
          state.reels = diversifyAndShuffleReels(fallbackReels, viewedMap, state.feedSeed);
          state.currentIndex = 0;
          state.hasMore = true;
          state.initStatus = 'ready';
          state.error = '';
        } else {
          const cls = classifyDiscoveryFailure(err);
          state.initStatus = cls.initStatus;
          state.error = cls.error;
        }
      }
    } finally {
      state.loading = false;
      state.loadingMore = false;
      if ((reset && !hydratedFromCache) || state.reels.length === 0) {
        render();
        if (state.active && state.reels.length > 0) {
          const viewport = containerEl?.querySelector('.au-reels-scroll-viewport');
          if (viewport) {
            programmaticScrollLockUntil = Date.now() + 250;
            viewport.scrollTop = 0;
          }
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

  async function refreshReels() {
    if (state.loading && state.reels.length === 0) return;
    cancelActiveGesture('refresh');
    state.openedFromChat = false;
    state.userPaused = false;
    state.currentIndex = 0;
    const previousReels = state.reels.slice();

    if (state.offline && previousReels.length > 0) {
      rotateFeedSeed();
      releaseAllPreloadedPlayers();
      destroyPlayer();
      state.reels = diversifyAndShuffleReels(previousReels, viewedMap, state.feedSeed);
      state.initStatus = 'ready';
      render();
      const viewport = containerEl?.querySelector('.au-reels-scroll-viewport');
      if (viewport) {
        programmaticScrollLockUntil = Date.now() + 250;
        viewport.scrollTop = 0;
      }
      if (state.active) {
        mountActivePlayer();
        prewarmNearbyReels(false);
      }
      return;
    }

    state.reels = [];
    await fetchReelsPage(true, { manualRetry: true, fallbackReels: previousReels });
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
        queriesPerRun: 10
      });
      if (!disc.ok) {
        if (state.reels.length === 0) {
          state.initStatus = disc.initStatus || 'init_failed';
          state.error = disc.error || 'Discovery sync failed.';
        }
        bridge.showToast(disc.error || 'Discovery sync failed.', true);
      } else {
        bridge.showToast(`Verified ${disc.upserted} fan-made anime reels.`);
        discoveryAttempted = false;
        await fetchReelsPage(true, { manualRetry: true });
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
      // Cover outgoing iframe with poster FIRST, then reset speed & pause so YouTube overlay NEVER flashes
      cancelActiveGesture('slide-change');
      clearVideoRevealTimer();
      clearBufferSpinnerTimer();
      state.videoFrameVisible = false;
      state.isPlaying = false;
      if (containerEl) {
        containerEl.querySelectorAll('.au-reel-slide.is-playing-live').forEach((el) => {
          el.classList.remove('is-playing-live');
        });
      }
      if (state.player) {
        try { state.player.setPlaybackRate?.(1); } catch (_) {}
        try { state.player.pauseVideo?.(); } catch (_) {}
      }
      clearAutoplayWatch();
      clearBufferingWatch();
      state.userPaused = false;
      state.autoplayBlocked = false;
      state.centerFlashIcon = '';
      state.currentIndex = bounded;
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
      }
      return;
    }
    activateSlide(nextIdx, { scroll: true });
  }

  function refreshSlideVisualClasses() {
    if (!containerEl) return;
    const depth = getAdaptivePreloadProfile().queueDepth;
    containerEl.querySelectorAll('.au-reel-slide').forEach((slideEl) => {
      const idx = Number(slideEl.getAttribute('data-slide-idx'));
      const isCurrent = idx === state.currentIndex;
      const isNear = idx >= state.currentIndex && idx <= state.currentIndex + depth;
      slideEl.classList.toggle('is-active-slide', isCurrent);
      slideEl.classList.toggle('is-nearby-slide', isNear);
    });
    syncControlsDom();
  }

  function openSpecificReel(reelMeta, fromChat = false) {
    if (!reelMeta || !isValidYouTubeId(reelMeta.youtube_id)) {
      bridge.showToast('This video cannot be played right now.', true);
      return;
    }
    const openedViaChat = Boolean(fromChat || reelMeta.from_shared_chat);
    const checkMeta =
      openedViaChat &&
      classifyFanMadeAnimeVideo(reelMeta).status !== 'rejected_official'
        ? { ...reelMeta, verification_status: 'verified_fan' }
        : reelMeta;

    const verified = normalizeAndVerifyReel(checkMeta);
    if (!verified) {
      bridge.showToast('This video could not be verified for playback.', true);
      return;
    }
    cancelActiveGesture('open-specific');
    state.unavailableMap.delete(verified.youtube_id);
    releaseAllPreloadedPlayers();
    state.openedFromChat = openedViaChat;

    const existingIdx = state.reels.findIndex((r) => r.youtube_id === verified.youtube_id);
    if (existingIdx >= 0) {
      if (verified.id && !state.reels[existingIdx].id) {
        state.reels[existingIdx] = { ...state.reels[existingIdx], id: verified.id };
      }
      state.currentIndex = existingIdx;
    } else {
      state.reels.unshift(verified);
      state.currentIndex = 0;
    }
    state.initStatus = 'ready';
    render();
    if (state.active) {
      mountActivePlayer();
      prewarmNearbyReels();
    }
  }

  function buildBottomNavIndicatorHtml() {
    const unread = typeof getUnreadCountCallback === 'function' ? Number(getUnreadCountCallback() || 0) : 0;
    const badgeText = unread > 99 ? '99+' : String(unread);
    const hasTagDot = Boolean(typeof hasFeedTagUnreadCallback === 'function' && hasFeedTagUnreadCallback());
    return `
      <nav class="au-reel-bottom-nav-wrap" aria-label="Return to Messages">
        <button type="button" class="au-reel-bottom-nav-btn" data-reel-subtab="chat" style="display:inline-flex;align-items:center;gap:7px;padding:8px 16px;border-radius:99px;background:rgba(14,17,24,0.86);border:1px solid rgba(212,175,55,0.35);color:#F2D47B;backdrop-filter:blur(10px);font-weight:600;font-size:13px;">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          <span>Messages</span>
          <span class="au-feed-unread-pill" data-feed-chat-badge ${unread > 0 ? '' : 'hidden'}>${badgeText}</span>
          ${hasTagDot ? '<span class="feed-chat-tag-red-dot" data-feed-tag-dot="1" aria-label="You were tagged in Chat"></span>' : ''}
        </button>
      </nav>
    `;
  }

  function buildSlideHtml(reel, idx) {
    const ytId = reel.youtube_id;
    const thumbUrl = sanitizeReelThumbUrl(reel.thumbnail_url, ytId);
    const unavailableReason = state.unavailableMap.get(ytId);
    const isActive = idx === state.currentIndex;
    const isNear = idx >= state.currentIndex && idx <= state.currentIndex + 4;
    const aspect = resolveReelAspect(reel);
    const isLandscape16x9 = aspect.isLandscape16x9;
    const stageClass = isLandscape16x9
      ? 'is-landscape-16-9'
      : aspect.mode === 'other'
        ? 'is-vertical is-other-aspect'
        : 'is-vertical';
    const stageStyle = `--reel-aspect-ratio: ${aspect.cssAspectRatio}; --reel-ar-num: ${aspect.ratio.toFixed(6)};`;
    const pct = isActive && state.duration > 0 ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100)) : 0;
    const showBlackBuffering = Boolean(
      isActive && state.playerBuffering && !state.isPlaying && !state.userPaused && !state.autoplayBlocked && !unavailableReason
    );
    const showSpeedPill = Boolean(isActive && state.playbackSpeed > 1 && !showBlackBuffering && !unavailableReason);

    return `
      <article class="au-reel-slide ${isActive ? 'is-active-slide' : ''} ${isNear ? 'is-nearby-slide' : ''} ${isLandscape16x9 ? 'is-landscape-16-9' : ''}" data-slide-idx="${idx}" data-youtube-id="${esc(ytId)}" data-aspect-mode="${aspect.mode}">
        <div class="au-reel-slide-card" data-aspect-mode="${aspect.mode}">
          <!-- Blurred enlarged video backdrop — strictly hidden on 9:16 portrait reels, shown ONLY for 16:9 landscape reels -->
          <div class="au-reel-landscape-bg-layer" aria-hidden="true">
            <div class="au-reel-landscape-bg-frame" style="background-image:url('${esc(thumbUrl)}');"></div>
            <div class="au-reel-landscape-bg-yt-host"></div>
            <canvas class="au-reel-landscape-bg-canvas"></canvas>
            <div class="au-reel-landscape-bg-tint"></div>
          </div>

          <!-- Video Stage: exact original full-screen for 9:16 portrait reels; centered 16:9 only for landscape reels -->
          <div class="au-reel-media-stage ${stageClass}" style="${stageStyle}">
            ${
              unavailableReason
                ? `<div class="au-reel-unavail-overlay" data-init-status="video_unavailable">
                     <div class="au-reel-empty-icon">🎬</div>
                     <h4>Video Unavailable</h4>
                     <p>${esc(unavailableReason)}</p>
                     <div class="au-reel-empty-actions">
                       <button type="button" class="au-feed-btn-secondary" data-reel-action="retry-slide">Retry</button>
                     </div>
                   </div>`
                : `<div class="au-reel-yt-host"></div>
                   <img
                     class="au-reel-poster-img"
                     src="${esc(thumbUrl)}"
                     alt="${esc(reel.title || 'Anime Fan Edit')}"
                     loading="${isNear ? 'eager' : 'lazy'}"
                   />`
            }
          </div>

          <!-- Native Gesture Layer: Single-tap Play/Pause + Left/Right Long-Press 2x Speed -->
          ${
            !unavailableReason
              ? `<div class="au-reel-gesture-layer" data-reel-gesture="1" role="presentation" aria-label="Tap to play or pause, hold left or right edge for 2x speed"></div>`
              : ''
          }

          <!-- Clean Cinematic Buffering Curtain (Zero Text, Only Centered Theme Spinner While Buffering) -->
          <div class="au-reel-black-buffer-curtain ${showBlackBuffering ? 'visible' : ''}" aria-hidden="true">
            <div class="au-reel-cinematic-spinner"></div>
          </div>

          <!-- Subtle 2x Playback Speed Indicator Pill (Visible only while long-pressing left/right side) -->
          <div class="au-reel-speed-badge ${showSpeedPill ? 'is-visible' : ''}" role="status" aria-live="polite" aria-hidden="${showSpeedPill ? 'false' : 'true'}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/></svg>
            <span class="au-reel-speed-label">2x Speed</span>
          </div>

          <!-- Transient Center Play/Pause Tap Feedback Animation (Non-interactive, auto-hides) -->
          <div class="au-reel-gesture-feedback" aria-hidden="true"></div>

          <!-- Minimal Floating Top Utilities (Back to Chat when opened from chat + Share/Mute/Fullscreen) -->
          <div class="au-reel-top-overlay">
            <div class="au-reel-top-left">
              ${
                state.openedFromChat
                  ? `<button type="button" class="au-reel-back-chat-btn" data-reel-action="back-to-chat" aria-label="Back to Chat">
                       <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                       <span>Back to Chat</span>
                     </button>`
                  : ''
              }
            </div>
            <div class="au-reel-top-right">
              <button type="button" class="au-reel-icon-pill" data-reel-action="share" aria-label="Share to Chat" title="Share to Chat">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
              </button>
              <button type="button" class="au-reel-icon-pill ${!state.isMuted ? 'is-active' : ''}" data-reel-action="toggle-mute" aria-label="${state.isMuted ? 'Unmute' : 'Mute'}" title="Mute / Unmute (M)">
                ${
                  state.isMuted
                    ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
                    : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
                }
              </button>
              <button type="button" class="au-reel-icon-pill au-reel-fs-btn ${state.isFullscreen ? 'is-active' : ''}" data-reel-action="toggle-fullscreen" aria-label="${state.isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}" title="Desktop Fullscreen (F)">
                ${
                  state.isFullscreen
                    ? `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`
                    : `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`
                }
              </button>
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

    // Incrementally bind & observe only the newly appended slides
    const allSlides = viewport.querySelectorAll('.au-reel-slide');
    for (let i = existingCount; i < allSlides.length; i += 1) {
      const slideEl = allSlides[i];
      bindSlideEvents(slideEl);
      if (slideObserver) {
        try { slideObserver.observe(slideEl); } catch (_) {}
      }
    }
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
        if (act === 'back-to-chat') {
          cancelActiveGesture('back-to-chat');
          state.openedFromChat = false;
          if (typeof onReturnToChatCallback === 'function') {
            onReturnToChatCallback();
          } else if (typeof onSwitchSubTabCallback === 'function') {
            onSwitchSubTabCallback('chat');
          }
        } else if (act === 'toggle-mute') toggleMute();
        else if (act === 'toggle-fullscreen') toggleDesktopFullscreen();
        else if (act === 'share') {
          cancelActiveGesture('share');
          if (typeof onShareCallback === 'function' && targetReel) {
            onShareCallback(targetReel);
          } else if (typeof bridge.openShareSheet === 'function' && targetReel) {
            bridge.openShareSheet(targetReel);
          }
        } else if (act === 'retry-slide') {
          if (targetReel?.youtube_id) {
            state.unavailableMap.delete(targetReel.youtube_id);
            render();
            if (state.active) {
              mountActivePlayer();
              prewarmNearbyReels(false);
            }
          }
        } else if (act === 'retry') fetchReelsPage(true, { manualRetry: true });
        else if (act === 'admin-sync') triggerAdminDiscoverySync();
      };
    });

    scopeEl.querySelectorAll('[data-reel-gesture="1"]').forEach((layer) => {
      if (layer.dataset.bound === '1') return;
      layer.dataset.bound = '1';

      const recognizer = createReelGestureRecognizer({
        onSingleTap: () => {
          togglePlayPause();
        },
        onSpeedStart: (zone) => {
          activateSpeedBoost(zone);
        },
        onSpeedEnd: () => {
          restoreNormalSpeed();
        }
      });

      layer.addEventListener('pointerdown', (e) => {
        activeGestureCanceler = (reason) => recognizer.cancel(reason);
        recognizer.onPointerDown({
          pointerId: e.pointerId ?? 0,
          button: e.button ?? 0,
          pointerType: e.pointerType || 'touch',
          clientX: e.clientX || 0,
          clientY: e.clientY || 0,
          rect: layer.getBoundingClientRect()
        });
      });

      layer.addEventListener('pointermove', (e) => {
        recognizer.onPointerMove({
          pointerId: e.pointerId ?? 0,
          clientX: e.clientX || 0,
          clientY: e.clientY || 0
        });
      });

      const handleRelease = (e) => {
        recognizer.onPointerUp({ pointerId: e.pointerId ?? 0 });
      };
      const handleCancel = (e) => {
        recognizer.onPointerCancel({ pointerId: e.pointerId ?? 0 });
      };

      layer.addEventListener('pointerup', handleRelease);
      layer.addEventListener('pointercancel', handleCancel);
      layer.addEventListener('lostpointercapture', handleCancel);
      layer.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse' && recognizer.isSpeedActive()) {
          recognizer.onPointerCancel({ pointerId: e.pointerId ?? 0 });
        }
      });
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
    const bottomNavHtml = buildBottomNavIndicatorHtml();

    let stageHtml = '';
    if ((state.offline && !reel) || state.initStatus === 'offline') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="offline">
          <div class="au-reel-empty-icon">📡</div>
          <h3>Network Unavailable</h3>
          <p>${esc(state.error || 'Reconnect to the internet to stream fan-made anime Reels.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Retry</button>
          </div>
        </div>
        ${bottomNavHtml}
      `;
    } else if (state.loading && !reel) {
      stageHtml = `
        <div class="au-reel-black-loader-viewport" data-init-status="${esc(state.initStatus)}">
          <div class="au-reel-cinematic-spinner" aria-hidden="true"></div>
          ${bottomNavHtml}
        </div>
      `;
    } else if (!reel && state.initStatus === 'quota_exceeded') {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="quota_exceeded">
          <div class="au-reel-empty-icon">⏳</div>
          <h3>API Quota Exceeded</h3>
          <p>${esc(state.error || 'YouTube Data API daily quota reached. Discovery resumes when quota resets.')}</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Try Again</button>
          </div>
        </div>
        ${bottomNavHtml}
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
        ${bottomNavHtml}
      `;
    } else if (!reel && (state.initStatus === 'init_failed' || state.error)) {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="init_failed">
          <div class="au-reel-empty-icon">⚠️</div>
          <h3>Fan Feed Discovery Unavailable</h3>
          <p>${esc(state.error || 'Unable to verify fan-made Reels right now.')}</p>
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
        ${bottomNavHtml}
      `;
    } else if (!reel) {
      stageHtml = `
        <div class="au-reel-empty-card" data-init-status="empty_pool">
          <div class="au-reel-empty-icon">🎬</div>
          <h3>No Verified Fan Edits Available</h3>
          <p>Discovery checked the catalog, and only verified fan-made anime edits and AMVs are shown in this feed.</p>
          <div class="au-reel-empty-actions">
            <button type="button" class="au-feed-btn-primary" data-reel-action="retry">Refresh Feed</button>
            ${
              isAdmin
                ? `<button type="button" class="au-feed-btn-secondary" data-reel-action="admin-sync" ${state.syncingAdmin ? 'disabled' : ''}>
                    ${state.syncingAdmin ? 'Syncing Reels...' : 'Discover Fan Edits'}
                  </button>`
                : ''
            }
          </div>
        </div>
        ${bottomNavHtml}
      `;
    } else {
      const slidesHtml = state.reels.map((item, idx) => buildSlideHtml(item, idx)).join('');
      stageHtml = `
        <div class="au-reel-viewport-wrap ${state.isFullscreen ? 'is-fullscreen' : ''}" data-init-status="ready">
          <div class="au-reels-stage-frame">
            <div class="au-reels-scroll-viewport" role="region" aria-label="Unified vertical anime fan reels feed" tabindex="0">
              ${slidesHtml}
            </div>
            ${bottomNavHtml}
          </div>
        </div>
      `;
    }

    containerEl.innerHTML = `
      <div class="au-reels-shell">
        <div class="au-reels-body">${stageHtml}</div>
      </div>
    `;
    bindDomEvents();
  }

  function bindDomEvents() {
    if (!containerEl) return;

    bindSlideEvents(containerEl);

    containerEl.querySelectorAll('[data-reel-subtab]').forEach((btn) => {
      const stopGesture = (e) => {
        e.stopPropagation();
      };
      btn.addEventListener('pointerdown', stopGesture);
      btn.addEventListener('touchstart', stopGesture, { passive: true });
      btn.addEventListener('mousedown', stopGesture);
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        cancelActiveGesture('reel-nav-btn');
        const target = btn.getAttribute('data-reel-subtab');
        if (target === 'chat') {
          if (typeof onOpenFeedChatCallback === 'function') {
            onOpenFeedChatCallback();
          } else if (typeof onSwitchSubTabCallback === 'function') {
            onSwitchSubTabCallback('chat');
          }
        } else if (target === 'reels' && typeof onSwitchSubTabCallback === 'function') {
          onSwitchSubTabCallback('reels');
        }
      };
    });

    const viewport = containerEl.querySelector('.au-reels-scroll-viewport');
    if (viewport) {
      observeSlides(viewport);

      viewport.addEventListener(
        'scroll',
        () => {
          // Immediately shield video with crisp poster during active scroll so YouTube HUD never flashes
          if (!state.isScrolling) {
            state.isScrolling = true;
            state.videoFrameVisible = false;
            clearVideoRevealTimer();
            containerEl?.querySelectorAll('.au-reel-slide.is-playing-live').forEach((el) => {
              el.classList.remove('is-playing-live');
            });
          }
          if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
          scrollIdleTimer = setTimeout(() => {
            scrollIdleTimer = null;
            state.isScrolling = false;
            if (state.isPlaying && state.playerReady && !state.userPaused) {
              scheduleVideoFrameReveal(60);
            }
          }, 150);

          if (Date.now() < programmaticScrollLockUntil) return;
          if (scrollDebounceTimer) clearTimeout(scrollDebounceTimer);
          scrollDebounceTimer = setTimeout(() => {
            const h = viewport.clientHeight || 0;
            if (h <= 0) return;
            const settledIdx = Math.max(0, Math.min(state.reels.length - 1, Math.round(viewport.scrollTop / h)));
            if (settledIdx !== state.currentIndex) {
              activateSlide(settledIdx, { scroll: false });
            }
          }, 110);
        },
        { passive: true }
      );

      viewport.addEventListener(
        'wheel',
        (e) => {
          const now = Date.now();
          if (Math.abs(e.deltaY) < 16) return;
          e.preventDefault();
          if (now < wheelLockUntil) return;
          wheelLockUntil = now + 420;
          navigateReel(e.deltaY > 0 ? 1 : -1);
        },
        { passive: false }
      );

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
        } else if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          toggleDesktopFullscreen();
        }
      };
      window.addEventListener('keydown', keydownBound);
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
    if (!fullscreenBound && typeof document !== 'undefined') {
      fullscreenBound = () => {
        state.isFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        syncControlsDom();
      };
      document.addEventListener('fullscreenchange', fullscreenBound);
      document.addEventListener('webkitfullscreenchange', fullscreenBound);
    }
    if (!visibilityBound && typeof document !== 'undefined') {
      visibilityBound = () => {
        if (document.hidden && state.active) pausePlayback();
      };
      document.addEventListener('visibilitychange', visibilityBound);
    }
    if (!windowBlurBound && typeof window !== 'undefined') {
      windowBlurBound = () => {
        cancelActiveGesture('blur');
      };
      window.addEventListener('blur', windowBlurBound);
    }
  }

  return {
    mount(el, callbacks = {}) {
      if (callbacks && typeof callbacks.onShare === 'function') {
        onShareCallback = callbacks.onShare;
      }
      if (callbacks && typeof callbacks.onReturnToChat === 'function') {
        onReturnToChatCallback = callbacks.onReturnToChat;
      }
      if (callbacks && typeof callbacks.onOpenFeedChat === 'function') {
        onOpenFeedChatCallback = callbacks.onOpenFeedChat;
      }
      if (callbacks && typeof callbacks.onSwitchSubTab === 'function') {
        onSwitchSubTabCallback = callbacks.onSwitchSubTab;
      }
      if (callbacks && typeof callbacks.getUnreadCount === 'function') {
        getUnreadCountCallback = callbacks.getUnreadCount;
      }
      if (callbacks && typeof callbacks.hasFeedTagUnread === 'function') {
        hasFeedTagUnreadCallback = callbacks.hasFeedTagUnread;
      }

      // Eagerly preconnect & begin loading YouTube IFrame API immediately on Feed mount
      injectYouTubePreconnects();
      loadYouTubeIframeApi().catch(() => {});

      const sameContainer = containerEl === el;
      const curReel = getCurrentReel();
      const preservedIframe = Boolean(
        sameContainer &&
          el?.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"] .au-reel-yt-host iframe`) &&
          state.player &&
          state.playerReady &&
          activePlayerSlideIdx === state.currentIndex &&
          curReel &&
          state.playerMountedVideoId === curReel.youtube_id
      );

      containerEl = el;
      state.active = true;
      attachGlobalListeners();

      if (callbacks && callbacks.forceRefresh) {
        refreshReels();
        return;
      }

      if (preservedIframe) {
        mountActivePlayer();
        prewarmNearbyReels();
        return;
      }

      render();
      if (state.reels.length === 0) {
        fetchReelsPage(true);
      } else {
        const viewport = containerEl?.querySelector('.au-reels-scroll-viewport');
        const targetSlide = containerEl?.querySelector(`.au-reel-slide[data-slide-idx="${state.currentIndex}"]`);
        if (viewport && targetSlide) {
          programmaticScrollLockUntil = Date.now() + 250;
          viewport.scrollTop = targetSlide.offsetTop || 0;
        }
        mountActivePlayer();
        prewarmNearbyReels();
      }
    },
    unmount() {
      cancelActiveGesture('unmount');
      state.active = false;
      state.openedFromChat = false;
      if (slideObserver) {
        try { slideObserver.disconnect(); } catch (_) {}
        slideObserver = null;
      }
      if (scrollDebounceTimer) {
        clearTimeout(scrollDebounceTimer);
        scrollDebounceTimer = null;
      }
      if (scrollIdleTimer) {
        clearTimeout(scrollIdleTimer);
        scrollIdleTimer = null;
      }
      clearVideoRevealTimer();
      clearBufferSpinnerTimer();
      if (centerFlashTimer) {
        clearTimeout(centerFlashTimer);
        centerFlashTimer = null;
      }
      clearBufferingWatch();
      releaseAllPreloadedPlayers();
      destroyPlayer();
      containerEl = null;
    },
    pause() {
      cancelActiveGesture('pause-controller');
      state.active = false;
      releaseAllPreloadedPlayers();
      pausePlayback();
    },
    play() {
      if (!state.active) state.active = true;
      state.userPaused = false;
      state.autoplayBlocked = false;
      if (state.player && state.playerReady) {
        try {
          state.player.playVideo();
          syncLandscapeBgPlayerPlayback('play');
          flashCenterFeedback('play');
        } catch (_) {}
        syncControlsDom();
      } else {
        mountActivePlayer();
      }
    },
    togglePlayPause() {
      togglePlayPause();
    },
    nextReel() {
      if (!state.reels.length) return;
      const target = Math.min(state.reels.length - 1, state.currentIndex + 1);
      if (target !== state.currentIndex) {
        activateSlide(target, { scroll: true });
      } else if (state.hasMore && !state.loadingMore) {
        fetchReelsPage(false).then(() => {
          if (state.currentIndex + 1 < state.reels.length) {
            activateSlide(state.currentIndex + 1, { scroll: true });
          }
        });
      }
    },
    prevReel() {
      if (!state.reels.length) return;
      const target = Math.max(0, state.currentIndex - 1);
      if (target !== state.currentIndex) {
        activateSlide(target, { scroll: true });
      }
    },
    toggleMute() {
      toggleMute();
    },
    setMuted(flag) {
      persistMute(Boolean(flag));
      if (state.player && state.playerReady) {
        try {
          if (state.isMuted) state.player.mute();
          else state.player.unMute();
        } catch (_) {}
      }
      syncControlsDom();
    },
    setOpenedFromChat(flag) {
      const next = Boolean(flag);
      if (state.openedFromChat !== next) {
        state.openedFromChat = next;
        if (state.active && containerEl) {
          render();
          mountActivePlayer();
          prewarmNearbyReels();
        }
      }
    },
    refreshReels,
    openSpecificReel,
    activateSlide,
    toggleDesktopFullscreen,
    getCurrentReel,
    getInitStatus: () => state.initStatus,
    getState: () => {
      const profile = getAdaptivePreloadProfile();
      return {
        currentIndex: state.currentIndex,
        activePlayerSlideIdx,
        initStatus: state.initStatus,
        isPlaying: state.isPlaying,
        userPaused: state.userPaused,
        playbackSpeed: state.playbackSpeed,
        speedZone: state.speedZone,
        openedFromChat: state.openedFromChat,
        isMuted: state.isMuted,
        isFullscreen: state.isFullscreen,
        currentAspectMode: resolveReelAspect(getCurrentReel()).mode,
        reelsCount: state.reels.length,
        preloadedCount: preloadedPlayers.size,
        preloadedIndices: Array.from(preloadedPlayers.keys()).sort((a, b) => a - b),
        warmBufferedIndices: Array.from(preloadedPlayers.entries())
          .filter(([, entry]) => Boolean(entry.warmBuffered))
          .map(([idx]) => idx)
          .sort((a, b) => a - b),
        preloadTier: profile.tier,
        preloadWindowDepth: profile.queueDepth,
        feedSeed: state.feedSeed,
        recentlyViewedCount: viewedMap.size
      };
    }
  };
}
