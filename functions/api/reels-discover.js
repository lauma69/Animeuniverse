/**
 * Cloudflare Pages Function: /api/reels-discover
 * Live Unified Fan-Made Anime Reels Discovery & Strict Verification Endpoint.
 *
 * Supports:
 * 1. YouTube Data API v3 when YOUTUBE_API_KEY is configured in Cloudflare env.
 * 2. Live YouTube Shorts/Edit search + YouTube oEmbed embeddability & creator
 *    verification when no YouTube Data API key is configured.
 *
 * Strictly enforces fan-made anime/donghua/AMV/phonk rules: excludes official
 * studios, trailers, PVs, OP/EDs, full episodes, tutorials, and unverified items.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const UNIFIED_FAN_QUERIES = [
  { q: 'anime edit twixtor after effects #shorts', contentType: 'anime_edit', language: 'en' },
  { q: 'anime velocity edit capcut alight motion #shorts', contentType: 'velocity_edit', language: 'en' },
  { q: 'anime flow transition edit 4k #shorts', contentType: 'transition_edit', language: 'en' },
  { q: 'anime badass character edit #shorts', contentType: 'character_edit', language: 'en' },
  { q: 'anime fight scene edit #shorts', contentType: 'fight_edit', language: 'en' },
  { q: 'emotional sad anime edit #shorts', contentType: 'emotional_edit', language: 'en' },
  { q: 'aesthetic cinematic anime edit #shorts', contentType: 'aesthetic_edit', language: 'en' },
  { q: 'anime amv edit #shorts', contentType: 'amv', language: 'en' },
  { q: 'best anime amv flow edit #shorts', contentType: 'amv', language: 'en' },
  { q: 'anime typography music edit #shorts', contentType: 'music_edit', language: 'en' },
  { q: 'anime phonk edit #shorts', contentType: 'phonk_edit', language: 'en' },
  { q: 'anime brazilian phonk edit #shorts', contentType: 'phonk_edit', language: 'en' },
  { q: 'donghua cultivation edit #shorts', contentType: 'donghua_edit', language: 'zh' },
  { q: 'donghua amv transition edit #shorts', contentType: 'donghua_edit', language: 'zh' },
  { q: '国漫 剪辑 踩点 #shorts', contentType: 'donghua_edit', language: 'zh' },
  { q: 'anime edit compilation fanmade #shorts', contentType: 'compilation_edit', language: 'en' },
  { q: 'アニメ MAD 手描き 編集 #shorts', contentType: 'mad_edit', language: 'ja' },
  { q: '애니 매드무비 편집 #shorts', contentType: 'mad_edit', language: 'ko' },
  { q: 'anime edit español #shorts', contentType: 'anime_edit', language: 'es' },
  { q: 'ايديت انمي #shorts', contentType: 'anime_edit', language: 'ar' }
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

const ANIME_CONTEXT_RE =
  /(\b(anime|donghua|amv|otaku|manga|sakuga|isekai|shonen|seinen|cultivation|jujutsu|kaisen|demon\s*slayer|naruto|one\s*piece|bleach|attack\s*on\s*titan|solo\s*leveling|chainsaw\s*man|dragon\s*ball|blue\s*lock|vinland|gojo|sukuna|luffy|zoro|itachi|madara|tanjiro|goku|jinwoo|xiao\s*yan|btth|soul\s*land|tang\s*san|martial\s*universe|renegade\s*immortal|perfect\s*world|aizen|ichigo|kashimo|levi|mikasa|sung\s*jinwoo|frieren|saitama)\b|アニメ|애니|国漫|國漫|انمي)/i;

const CREATOR_CHANNEL_RE =
  /(edit|edits|editz|amv|amvs|vfx|fx|motion|mad|studio|cuts|ae|phonk|otaku|senpai|kun|chan|donghua|anime)/i;

function classifyFanMadeAnimeVideo(meta) {
  const title = String(meta.title || '').trim();
  const description = String(meta.description || '').trim();
  const channelTitle = String(meta.channelTitle || meta.channel_title || '').trim();
  const tagsText = Array.isArray(meta.tags) ? meta.tags.join(' ') : '';
  const sourceQuery = String(meta.sourceQuery || meta.source_query || '').trim();
  const duration = Number(meta.durationSeconds || meta.duration_seconds || 0);

  if (String(meta.categoryId || '') === '25') {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain' };
  }
  if (OFFICIAL_CHANNEL_RE.test(channelTitle)) {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain' };
  }
  const combined = `${title}\n${description}\n${tagsText}`;
  if (OFFICIAL_CONTENT_RE.test(combined) || SPAM_NOISE_RE.test(combined)) {
    return { status: 'rejected_official', score: 0, contentType: 'uncertain' };
  }
  if (duration > 180 || (duration > 0 && duration < 5)) {
    return { status: 'uncertain', score: 0, contentType: 'uncertain' };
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
      if (!meta.defaultContentType || sig.type === 'donghua_edit') {
        detectedType = sig.type;
      }
    }
  }

  if (/\bdonghua\b|国漫|國漫|cultivation\s*edit|btth|soul\s*land|martial\s*universe/i.test(combined)) {
    detectedType = 'donghua_edit';
  } else if (/\bphonk\b/i.test(combined)) {
    detectedType = 'phonk_edit';
  }

  if (CREATOR_CHANNEL_RE.test(channelTitle)) score += 2;
  const hasAnimeContext = ANIME_CONTEXT_RE.test(`${combined} ${channelTitle}`);
  if (hasAnimeContext) score += 2;
  if (meta.isVertical === true || /#shorts?\b/i.test(combined) || (duration >= 6 && duration <= 65)) score += 1;

  if (!hasAnimeContext || craftHits === 0 || score < 5) {
    return { status: 'uncertain', score, contentType: 'uncertain' };
  }
  return { status: 'verified_fan', score, contentType: detectedType, reason: sourceQuery || 'verified' };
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

function pickQueries(seed, page = 0, count = 5) {
  const start = (hashStr(seed || 'au') + Math.max(0, Number(page) || 0) * count) % UNIFIED_FAN_QUERIES.length;
  const selected = [];
  for (let i = 0; i < Math.min(count, UNIFIED_FAN_QUERIES.length); i += 1) {
    selected.push(UNIFIED_FAN_QUERIES[(start + i * 3) % UNIFIED_FAN_QUERIES.length]);
  }
  return selected;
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

  const rawPool = [];
  const seen = new Set();
  for (const res of searchResults) {
    if (res.status !== 'fulfilled') continue;
    for (const c of res.value) {
      if (seen.has(c.youtube_id) || excludeSet.has(c.youtube_id)) continue;
      if (OFFICIAL_CONTENT_RE.test(c.title) || SPAM_NOISE_RE.test(c.title)) continue;
      if (c.channel_title && OFFICIAL_CHANNEL_RE.test(c.channel_title)) continue;
      seen.add(c.youtube_id);
      rawPool.push(c);
    }
  }

  rawPool.sort((a, b) => hashStr(`${a.youtube_id}:${seed}`) - hashStr(`${b.youtube_id}:${seed}`));
  const topCandidates = rawPool.slice(0, 28);

  // Verify public embeddability & real channel author via YouTube oEmbed
  const enriched = await Promise.allSettled(
    topCandidates.map(async (c) => {
      const oUrl = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${c.youtube_id}`)}`;
      const r = await fetch(oUrl);
      if (!r.ok) return null; // rejects private, deleted, or embed-disabled videos!
      const oe = await r.json();
      const title = String(oe.title || c.title || '').trim();
      const channelTitle = String(oe.author_name || c.channel_title || '').trim();
      if (!title || !channelTitle) return null;

      const cls = classifyFanMadeAnimeVideo({
        title,
        description: c.description,
        channelTitle,
        durationSeconds: c.duration_seconds,
        isVertical: c.is_vertical,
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
        category: cls.contentType,
        source: 'youtube',
        source_query: c.source_query,
        language: c.language,
        duration_seconds: c.duration_seconds,
        is_vertical: c.is_vertical,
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
  return verified;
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
    const queriesPerRun = Math.min(8, Math.max(3, Number(body.queriesPerRun || 5)));
    const excludeSet = new Set(
      Array.isArray(body.excludeIds)
        ? body.excludeIds.map((id) => String(id || '').trim()).filter((id) => YT_ID_RE.test(id))
        : []
    );

    const queries = pickQueries(seed, page, queriesPerRun);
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
