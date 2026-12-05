/**
 * Cloudflare Pages Function: /api/reels-discover
 * Live Unified Fan-Made Anime & Donghua Reels Discovery & Verification Endpoint.
 *
 * Diverse Content Coverage & Dynamic 3:1:1 (60% / 20% / 20%) Distribution:
 *   - 60% Anime content (2D anime edits, 3D anime animation, sakuga/fight/emotional/character edits)
 *   - 20% 3D Donghua / 3D animation (BTTH, Soul Land, Perfect World, Renegade Immortal, 2D/3D Donghua)
 *   - 20% AMVs / music edits (AMV, phonk edits, typography music edits, MAD)
 *
 * Strictly enforces verified fan-made / animation-edit rules: excludes official
 * studios, trailers, PVs, OP/EDs, full episodes, tutorials, and unverified items.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const UNIFIED_FAN_QUERIES = [
  // Bucket 1: Anime content (60% weight — 2D anime edits/clips, 3D anime, fan edits)
  { q: 'anime edit twixtor after effects #shorts', contentType: 'anime_edit', bucket: 'anime', language: 'en' },
  { q: 'anime velocity edit capcut alight motion #shorts', contentType: 'velocity_edit', bucket: 'anime', language: 'en' },
  { q: 'anime flow transition edit 4k #shorts', contentType: 'transition_edit', bucket: 'anime', language: 'en' },
  { q: 'anime badass character edit #shorts', contentType: 'character_edit', bucket: 'anime', language: 'en' },
  { q: 'anime fight scene sakuga edit #shorts', contentType: 'fight_edit', bucket: 'anime', language: 'en' },
  { q: 'emotional sad anime edit #shorts', contentType: 'emotional_edit', bucket: 'anime', language: 'en' },
  { q: '3d anime fan animation blender fight edit #shorts', contentType: 'anime_3d', bucket: 'anime', language: 'en' },
  { q: 'aesthetic cinematic 2d anime edit #shorts', contentType: 'aesthetic_edit', bucket: 'anime', language: 'en' },
  { q: 'anime edit compilation fanmade #shorts', contentType: 'compilation_edit', bucket: 'anime', language: 'en' },
  { q: 'anime edit español #shorts', contentType: 'anime_edit', bucket: 'anime', language: 'es' },

  // Bucket 2: 3D Donghua / 3D & 2D Chinese animation (20% weight)
  { q: '3d donghua battle through the heavens perfect world edit #shorts', contentType: 'donghua_3d', bucket: 'donghua_3d', language: 'zh' },
  { q: 'donghua cultivation soul land renegade immortal edit #shorts', contentType: 'donghua_3d', bucket: 'donghua_3d', language: 'zh' },
  { q: 'donghua 2d 3d fight edit #shorts', contentType: 'donghua_edit', bucket: 'donghua_3d', language: 'zh' },
  { q: '国漫 3D 剪辑 踩点 #shorts', contentType: 'donghua_3d', bucket: 'donghua_3d', language: 'zh' },
  { q: '3d donghua swollen star throne of seal edit #shorts', contentType: 'donghua_3d', bucket: 'donghua_3d', language: 'zh' },

  // Bucket 3: AMVs & anime music edits (20% weight)
  { q: 'anime amv edit #shorts', contentType: 'amv', bucket: 'amv_music', language: 'en' },
  { q: 'best anime amv flow edit #shorts', contentType: 'amv', bucket: 'amv_music', language: 'en' },
  { q: 'anime typography music edit #shorts', contentType: 'music_edit', bucket: 'amv_music', language: 'en' },
  { q: 'anime phonk brazilian phonk edit #shorts', contentType: 'phonk_edit', bucket: 'amv_music', language: 'en' },
  { q: 'アニメ MAD 手描き 編集 #shorts', contentType: 'mad_edit', bucket: 'amv_music', language: 'ja' }
];

const OFFICIAL_CHANNEL_RE =
  /(\b(crunchyroll|funimation|aniplex|toho\s*animation|kadokawa|kodansha|viz\s*media|shueisha|shonen\s*jump|bandai\s*namco|sunrise|pony\s*canyon|avex\s*pictures|king\s*records|lantis|sony\s*music|warner\s*bros\.?\s*japan|nbcuniversal|muse\s*asia|muse\s*indonesia|muse\s*vietnam|ani-?one|bilibili|tencent\s*video|wetv|iqiyi|youku|netflix\s*anime|netflix|kyoto\s*animation|ufotable|mappa|wit\s*studio|cloverworks|bones\s*studio|madhouse|a-1\s*pictures|toei\s*animation|pierrot|production\s*i\.?g|studio\s*trigger|tbs\s*animation|tv\s*tokyo|official\s*channel|anime\s*official)\b|\s-\s*topic$|\bvevo$)/i;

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
  { re: /\bfan-?made\b|\bfan\s*edit\b|\beditz\b|\b3d\s*(anime|animation)\b/i, type: 'anime_edit' },
  { re: /\bphonk\b/i, type: 'phonk_edit' },
  { re: /\btypography\s*edit\b/i, type: 'music_edit' },
  { re: /剪辑|踩点|混剪|鬼畜|편집|ايديت/i, type: 'anime_edit' }
];

const FAN_STYLE_SIGNALS = [
  { re: /\bdonghua(\s*edit)?\b|国漫|國漫|cultivation\s*edit/i, type: 'donghua_3d' },
  { re: /\b3d\s*(anime|animation|donghua)\b|\bblender\s*anime\b/i, type: 'anime_3d' },
  { re: /\banime\s*edit(s)?\b|#animeedit(s)?\b/i, type: 'anime_edit' },
  { re: /\bfight\s*edit\b|\bbattle\s*edit\b|\bsakuga(\s*edit)?\b/i, type: 'fight_edit' },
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

function getDistributionBucket(contentType, text = '') {
  const ct = String(contentType || '').toLowerCase();
  if (ct === 'donghua_3d' || ct === 'donghua_edit' || DONGHUA_3D_RE.test(text) || /\b3d\s*animation\b/i.test(text)) {
    return 'donghua_3d';
  }
  if (ct === 'amv' || ct === 'phonk_edit' || ct === 'music_edit' || ct === 'mad_edit' || AMV_MUSIC_RE.test(text)) {
    return 'amv_music';
  }
  return 'anime';
}

function classifyFanMadeAnimeVideo(meta) {
  const title = String(meta.title || '').trim();
  const description = String(meta.description || '').trim();
  const channelTitle = String(meta.channelTitle || meta.channel_title || '').trim();
  const tagsText = Array.isArray(meta.tags) ? meta.tags.join(' ') : '';
  const sourceQuery = String(meta.sourceQuery || meta.source_query || '').trim();
  const duration = Number(meta.durationSeconds || meta.duration_seconds || 0);

  if (String(meta.categoryId || '') === '25') {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain', bucket: 'anime' };
  }
  if (OFFICIAL_CHANNEL_RE.test(channelTitle)) {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain', bucket: 'anime' };
  }
  const combined = `${title}\n${description}\n${tagsText}`;
  if (OFFICIAL_CONTENT_RE.test(combined) || SPAM_NOISE_RE.test(combined)) {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain', bucket: 'anime' };
  }
  if (duration > 180 || (duration > 0 && duration < 5)) {
    return { status: 'uncertain', score: 0, contentType: 'uncertain', bucket: 'anime' };
  }

  let score = 0;
  let craftHits = 0;
  let detectedType = meta.defaultContentType || 'anime_edit';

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
      if (!meta.defaultContentType || sig.type === 'donghua_3d' || sig.type === 'anime_3d') {
        detectedType = sig.type;
      }
    }
  }

  if (DONGHUA_3D_RE.test(combined)) {
    detectedType = 'donghua_3d';
  } else if (/\bphonk\b/i.test(combined)) {
    detectedType = 'phonk_edit';
  } else if (/\bamv\b|\bamvs\b/i.test(combined)) {
    detectedType = 'amv';
  } else if (/\b3d\s*(anime|animation)\b|\bblender\b/i.test(combined)) {
    detectedType = 'anime_3d';
  }

  if (CREATOR_CHANNEL_RE.test(channelTitle)) score += 2;
  const hasAnimeContext = ANIME_CONTEXT_RE.test(`${combined} ${channelTitle}`);
  if (hasAnimeContext) score += 2;
  if (meta.isVertical === true || /#shorts?\b/i.test(combined) || (duration >= 6 && duration <= 65)) score += 1;

  if (!hasAnimeContext || craftHits === 0 || score < 5) {
    return { status: 'uncertain', score, contentType: 'uncertain', bucket: 'anime' };
  }

  const bucket = getDistributionBucket(detectedType, combined);
  return { status: 'verified_fan', score, contentType: detectedType, bucket, reason: sourceQuery || 'verified' };
}

function hashStr(s) {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function parseClockDuration(text) {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  const parts = clean.split(':').map((n) => Number(n));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

// Pick 5+ queries balanced ~60% anime (3), 20% 3D donghua/animation (1), 20% AMV/music edits (1)
function pickBalancedQueries(seed, page = 0, count = 5) {
  const animePool = UNIFIED_FAN_QUERIES.filter((q) => q.bucket === 'anime');
  const donghuaPool = UNIFIED_FAN_QUERIES.filter((q) => q.bucket === 'donghua_3d');
  const amvPool = UNIFIED_FAN_QUERIES.filter((q) => q.bucket === 'amv_music');

  const h = hashStr(`${seed || 'au'}:${page}`);
  const picked = [];
  const pattern = ['anime', 'anime', 'donghua_3d', 'anime', 'amv_music'];
  let aIdx = h % animePool.length;
  let dIdx = (h >>> 3) % donghuaPool.length;
  let mIdx = (h >>> 6) % amvPool.length;

  for (let i = 0; i < count; i += 1) {
    const slot = pattern[i % pattern.length];
    if (slot === 'donghua_3d') {
      picked.push(donghuaPool[dIdx % donghuaPool.length]);
      dIdx += 1;
    } else if (slot === 'amv_music') {
      picked.push(amvPool[mIdx % amvPool.length]);
      mIdx += 1;
    } else {
      picked.push(animePool[aIdx % animePool.length]);
      aIdx += 1;
    }
  }
  return picked;
}

// Schedule verified items with soft 3:1:1 ratio and creator/title anti-clustering
function scheduleBalancedReels(items, seed) {
  const buckets = { anime: [], donghua_3d: [], amv_music: [] };
  for (const item of items) {
    const b = buckets[item.distribution_bucket] ? item.distribution_bucket : 'anime';
    buckets[b].push({ item, score: hashStr(`${item.youtube_id}:${seed}`) });
  }
  for (const k of Object.keys(buckets)) {
    buckets[k].sort((a, b) => a.score - b.score);
  }

  const out = [];
  let winIdx = 0;
  let prevCreator = '';
  let prevPrefix = '';

  const pickBestFromBucket = (arr) => {
    if (!arr || arr.length === 0) return null;
    let bestIdx = 0;
    let bestPenalty = Infinity;
    const scan = Math.min(arr.length, 10);
    for (let i = 0; i < scan; i += 1) {
      const cand = arr[i].item;
      const creator = String(cand.channel_title || '').toLowerCase();
      const prefix = String(cand.title || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ');
      let p = i * 0.1;
      if (creator && creator === prevCreator) p += 100;
      if (prefix && prefix === prevPrefix) p += 40;
      if (p < bestPenalty) {
        bestPenalty = p;
        bestIdx = i;
      }
    }
    return arr.splice(bestIdx, 1)[0].item;
  };

  while (buckets.anime.length > 0 || buckets.donghua_3d.length > 0 || buckets.amv_music.length > 0) {
    // Organic per-window shuffle of the 3:1:1 template
    const slots = ['anime', 'anime', 'anime', 'donghua_3d', 'amv_music'];
    for (let i = slots.length - 1; i > 0; i -= 1) {
      const j = hashStr(`${seed}:win:${winIdx}:${i}`) % (i + 1);
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    winIdx += 1;

    for (const targetBucket of slots) {
      const chosen =
        pickBestFromBucket(buckets[targetBucket]) ||
        pickBestFromBucket(buckets.anime) ||
        pickBestFromBucket(buckets.amv_music) ||
        pickBestFromBucket(buckets.donghua_3d);
      if (!chosen) break;
      out.push(chosen);
      prevCreator = String(chosen.channel_title || '').toLowerCase();
      prevPrefix = String(chosen.title || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ');
    }
  }
  return out;
}

function extractCandidatesFromYtInitialData(data, queryMeta) {
  const candidates = [];
  const seen = new Set();

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    if (node.shortsLockupViewModel) {
      const sm = node.shortsLockupViewModel;
      const vid = String(sm.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || '').trim();
      const title = String(sm.overlayMetadata?.primaryText?.content || sm.accessibilityText || '').trim();
      if (YT_ID_RE.test(vid) && !seen.has(vid) && title) {
        seen.add(vid);
        candidates.push({
          youtube_id: vid,
          title: title.slice(0, 220),
          description: '',
          channel_title: '',
          duration_seconds: 30,
          is_vertical: true,
          defaultContentType: queryMeta.contentType,
          language: queryMeta.language,
          source_query: queryMeta.q
        });
      }
    }

    if (node.reelItemRenderer) {
      const rr = node.reelItemRenderer;
      const vid = String(rr.videoId || '').trim();
      const title = String(rr.headline?.simpleText || '').trim();
      if (YT_ID_RE.test(vid) && !seen.has(vid) && title) {
        seen.add(vid);
        candidates.push({
          youtube_id: vid,
          title: title.slice(0, 220),
          description: '',
          channel_title: '',
          duration_seconds: 30,
          is_vertical: true,
          defaultContentType: queryMeta.contentType,
          language: queryMeta.language,
          source_query: queryMeta.q
        });
      }
    }

    if (node.videoRenderer) {
      const vr = node.videoRenderer;
      const vid = String(vr.videoId || '').trim();
      const title = (vr.title?.runs || []).map((r) => r.text || '').join('') || vr.title?.simpleText || '';
      const ch = (vr.ownerText?.runs || vr.longBylineText?.runs || []).map((r) => r.text || '').join('') || '';
      const desc = (vr.detailedMetadataSnippets?.[0]?.snippetText?.runs || vr.descriptionSnippet?.runs || [])
        .map((r) => r.text || '')
        .join('');
      const dur = parseClockDuration(vr.lengthText?.simpleText || '');
      const navUrl = String(vr.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '');
      const isShort = navUrl.includes('/shorts/') || /#shorts?\b/i.test(`${title} ${desc}`);
      if (YT_ID_RE.test(vid) && !seen.has(vid) && title && (dur === 0 || (dur >= 5 && dur <= 180))) {
        seen.add(vid);
        candidates.push({
          youtube_id: vid,
          title: title.trim().slice(0, 220),
          description: desc.trim().slice(0, 600),
          channel_title: ch.trim().slice(0, 120),
          duration_seconds: dur || 32,
          is_vertical: isShort,
          defaultContentType: queryMeta.contentType,
          language: queryMeta.language,
          source_query: queryMeta.q
        });
      }
    }

    for (const val of Object.values(node)) {
      walk(val);
    }
  }

  walk(data);
  return candidates;
}

async function discoverViaLiveSearch(queries, excludeSet, seed) {
  const searchResults = await Promise.allSettled(
    queries.map(async (qMeta) => {
      const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(qMeta.q)}`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      });
      if (!resp.ok) return [];
      const html = await resp.text();
      const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
      if (!match) return [];
      const parsed = JSON.parse(match[1]);
      return extractCandidatesFromYtInitialData(parsed, qMeta);
    })
  );

  // Pull up to 6 candidates per query bucket so all 3 distribution buckets stay balanced
  const bucketQueues = { anime: [], donghua_3d: [], amv_music: [] };
  const seen = new Set();
  for (let i = 0; i < searchResults.length; i += 1) {
    const res = searchResults[i];
    const qMeta = queries[i];
    if (res.status !== 'fulfilled') continue;
    for (const c of res.value) {
      if (seen.has(c.youtube_id) || excludeSet.has(c.youtube_id)) continue;
      if (OFFICIAL_CONTENT_RE.test(c.title) || SPAM_NOISE_RE.test(c.title)) continue;
      if (c.channel_title && OFFICIAL_CHANNEL_RE.test(c.channel_title)) continue;
      seen.add(c.youtube_id);
      bucketQueues[qMeta.bucket || 'anime'].push(c);
    }
  }

  for (const k of Object.keys(bucketQueues)) {
    bucketQueues[k].sort((a, b) => hashStr(`${a.youtube_id}:${seed}`) - hashStr(`${b.youtube_id}:${seed}`));
  }

  // Reserve oEmbed slots roughly 3:1:1 across anime (18), donghua_3d (6), amv_music (6)
  const topCandidates = [
    ...bucketQueues.anime.slice(0, 18),
    ...bucketQueues.donghua_3d.slice(0, 6),
    ...bucketQueues.amv_music.slice(0, 6)
  ].slice(0, 30);

  const enriched = await Promise.allSettled(
    topCandidates.map(async (c) => {
      const oUrl = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${c.youtube_id}`)}`;
      const r = await fetch(oUrl);
      if (!r.ok) return null;
      const oe = await r.json();
      const title = String(oe.title || c.title || '').trim();
      const channelTitle = String(oe.author_name || c.channel_title || '').trim();
      if (!title || !channelTitle) return null;

      const oeWidth = Number(oe.width || 0);
      const oeHeight = Number(oe.height || 0);
      const hasVerifiedDims = Number.isFinite(oeWidth) && Number.isFinite(oeHeight) && oeWidth > 0 && oeHeight > 0;
      const detectedIsVertical = hasVerifiedDims ? oeHeight > oeWidth : Boolean(c.is_vertical);

      const cls = classifyFanMadeAnimeVideo({
        title,
        description: c.description,
        channelTitle,
        durationSeconds: c.duration_seconds,
        isVertical: detectedIsVertical,
        defaultContentType: c.defaultContentType,
        sourceQuery: c.source_query
      });
      if (cls.status !== 'verified_fan') return null;

      return {
        youtube_id: c.youtube_id,
        embed_url: `https://www.youtube.com/embed/${c.youtube_id}`,
        title: title.slice(0, 220),
        description: c.description,
        channel_title: channelTitle.slice(0, 120),
        channel_id: String(oe.author_url || '').split('/').pop() || channelTitle.toLowerCase(),
        thumbnail_url: `https://i.ytimg.com/vi/${c.youtube_id}/hqdefault.jpg`,
        content_type: cls.contentType,
        distribution_bucket: cls.bucket,
        category: cls.contentType,
        source: 'youtube',
        source_query: c.source_query,
        language: c.language,
        duration_seconds: c.duration_seconds,
        is_vertical: detectedIsVertical,
        video_width: hasVerifiedDims ? oeWidth : detectedIsVertical ? 9 : 16,
        video_height: hasVerifiedDims ? oeHeight : detectedIsVertical ? 16 : 9,
        dimensions_verified: hasVerifiedDims,
        verification_status: 'verified_fan',
        fan_confidence_score: cls.score,
        is_available: true
      };
    })
  );

  const verified = [];
  for (const item of enriched) {
    if (item.status === 'fulfilled' && item.value) {
      verified.push(item.value);
    }
  }
  return scheduleBalancedReels(verified, seed);
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  return handleDiscoverRequest(context.request);
}

export async function onRequestPost(context) {
  return handleDiscoverRequest(context.request);
}

async function handleDiscoverRequest(request) {
  try {
    let body = {};
    if (request.method === 'POST') {
      try { body = await request.json(); } catch (_) { body = {}; }
    } else {
      const url = new URL(request.url);
      body = {
        seed: url.searchParams.get('seed') || '',
        page: Number(url.searchParams.get('page') || 0),
        queriesPerRun: Number(url.searchParams.get('queriesPerRun') || 5)
      };
    }

    const seed = String(body.seed || Date.now().toString(36)).slice(0, 48);
    const page = Math.max(0, Number(body.page || 0));
    const queriesPerRun = Math.min(10, Math.max(5, Number(body.queriesPerRun || 5)));
    const excludeSet = new Set(
      Array.isArray(body.excludeIds)
        ? body.excludeIds.map((id) => String(id || '').trim()).filter((id) => YT_ID_RE.test(id))
        : []
    );

    const queries = pickBalancedQueries(seed, page, queriesPerRun);
    const items = await discoverViaLiveSearch(queries, excludeSet, seed);

    return new Response(
      JSON.stringify({
        ok: true,
        items,
        verified_upserted: items.length,
        has_more: true,
        page,
        seed,
        source: 'edge_live_discovery'
      }),
      {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        }
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        items: [],
        verified_upserted: 0,
        error: err?.message || 'Live Reels discovery failed.'
      }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      }
    );
  }
}
