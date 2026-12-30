/**
 * Cloudflare Pages / Worker Endpoint: /api/gif-search
 * Priority:
 *   1. GIPHY_API_KEY / GIF_API_KEY / GIPHY_KEY (when set in Cloudflare secrets)
 *   2. TENOR_API_KEY / TENOR_KEY (when set in Cloudflare secrets)
 *   3. Free, zero-key SFW anime reaction GIFs via nekos.best API v2
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const VALID_NEKOS_CATEGORIES = new Set([
  'angry', 'baka', 'bite', 'bleh', 'blowkiss', 'blush', 'bonk', 'bored', 'carry',
  'clap', 'confused', 'cry', 'cuddle', 'dance', 'facepalm', 'feed', 'handhold',
  'handshake', 'happy', 'highfive', 'hug', 'kabedon', 'kick', 'kiss', 'laugh',
  'lurk', 'nod', 'nom', 'nope', 'nya', 'pat', 'peck', 'poke', 'pout', 'punch',
  'run', 'salute', 'shake', 'shoot', 'shock', 'shocked', 'shrug', 'sip', 'slap',
  'sleep', 'smile', 'smug', 'spin', 'stare', 'tableflip', 'teehee', 'think',
  'thumbsup', 'tickle', 'wag', 'wave', 'wink'
]);

const NEKOS_CATEGORY_MAP = {
  trending: 'smile',
  anime: 'happy',
  happy: 'happy',
  laugh: 'laugh',
  love: 'hug',
  sad: 'cry',
  cry: 'cry',
  angry: 'angry',
  shock: 'shocked',
  smug: 'smug',
  sleepy: 'sleep',
  blush: 'blush',
  hype: 'dance',
  hyped: 'dance',
  wave: 'wave'
};

const GIPHY_CATEGORY_MAP = {
  anime: 'anime',
  happy: 'anime happy',
  laugh: 'anime laugh',
  love: 'anime love',
  sad: 'anime cry',
  cry: 'anime cry',
  angry: 'anime angry',
  shock: 'anime shock',
  smug: 'anime smug',
  sleepy: 'anime sleepy',
  blush: 'anime blush',
  hype: 'anime hype',
  hyped: 'anime hype',
  wave: 'anime wave'
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=120'
    }
  });
}

function isSafeHttpsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    return new URL(s).protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function inferNekosCategory(query, category) {
  const q = String(query || '').toLowerCase().trim();
  if (q) {
    for (const token of q.split(/\s+/)) {
      if (VALID_NEKOS_CATEGORIES.has(token)) return token;
      if (token === 'sad') return 'cry';
      if (token === 'shocking') return 'shocked';
      if (token === 'sleepy') return 'sleep';
      if (token === 'hype' || token === 'hyped' || token === 'excited') return 'dance';
      if (token === 'love' || token === 'romance' || token === 'cute') return 'hug';
      if (token === 'lol' || token === 'funny' || token === 'haha') return 'laugh';
      if (token === 'mad' || token === 'rage') return 'angry';
      if (token === 'hi' || token === 'hello' || token === 'bye') return 'wave';
    }
  }
  return NEKOS_CATEGORY_MAP[String(category || '').toLowerCase()] || 'happy';
}

async function fetchNekosBest({ typedQuery, category, limit }) {
  const amount = Math.max(1, Math.min(20, Math.floor(limit || 20)));
  const cleanQuery = String(typedQuery || '').trim();

  const mapRows = (rows, fallbackTitle) =>
    (Array.isArray(rows) ? rows : [])
      .map((r, idx) => {
        const url = String(r?.url || '').trim();
        const idPart = url.split('/').pop()?.replace(/\.[^.]+$/, '') || `nk_${idx}`;
        const title = String(r?.anime_name || fallbackTitle || 'Anime GIF').trim();
        return {
          id: idPart,
          url,
          preview: url,
          title
        };
      })
      .filter((item) => item.id && isSafeHttpsUrl(item.url));

  if (cleanQuery) {
    const searchUrl = `https://nekos.best/api/v2/search?query=${encodeURIComponent(cleanQuery)}&type=2&amount=${amount}`;
    const sResp = await fetch(searchUrl, { headers: { Accept: 'application/json' } });
    if (sResp.ok) {
      const sData = await sResp.json().catch(() => ({}));
      const items = mapRows(sData?.results, cleanQuery);
      if (items.length > 0) return items;
    }
  }

  const nekosCat = inferNekosCategory(cleanQuery, category);
  const catUrl = `https://nekos.best/api/v2/${encodeURIComponent(nekosCat)}?amount=${amount}`;
  const cResp = await fetch(catUrl, { headers: { Accept: 'application/json' } });
  if (!cResp.ok) {
    throw new Error(`nekos.best error (${cResp.status})`);
  }
  const cData = await cResp.json().catch(() => ({}));
  return mapRows(cData?.results, nekosCat);
}

async function handleRequest(request, env = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    let q = '';
    let typedQuery = '';
    let category = '';
    let limit = 24;
    let offset = 0;

    if (request.method === 'GET') {
      const url = new URL(request.url);
      q = (url.searchParams.get('q') || '').trim();
      typedQuery = (url.searchParams.get('typedQuery') || q).trim();
      category = (url.searchParams.get('category') || '').trim().toLowerCase();
      limit = Number(url.searchParams.get('limit') || 24) || 24;
      offset = Number(url.searchParams.get('offset') || 0) || 0;
    } else {
      const body = await request.json().catch(() => ({}));
      q = String(body?.q || '').trim();
      typedQuery = String(body?.typedQuery ?? q).trim();
      category = String(body?.category || '').trim().toLowerCase();
      limit = Number(body?.limit || 24) || 24;
      offset = Number(body?.offset || 0) || 0;
    }

    const clampedLimit = Math.max(1, Math.min(40, Math.floor(limit)));
    const clampedOffset = Math.max(0, Math.min(500, Math.floor(offset)));
    const giphyKey = String(env.GIPHY_API_KEY || env.GIF_API_KEY || env.GIPHY_KEY || '').trim();
    const tenorKey = String(env.TENOR_API_KEY || env.TENOR_KEY || '').trim();
    const effectiveQuery = (
      q ||
      GIPHY_CATEGORY_MAP[category] ||
      (category && category !== 'trending' ? `anime ${category}` : '')
    ).slice(0, 100);

    if (giphyKey) {
      const giphyUrl = effectiveQuery
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(giphyKey)}&q=${encodeURIComponent(effectiveQuery)}&limit=${clampedLimit}&offset=${clampedOffset}&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(giphyKey)}&limit=${clampedLimit}&offset=${clampedOffset}&rating=pg-13`;
      const resp = await fetch(giphyUrl);
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        const rows = Array.isArray(data?.data) ? data.data : [];
        const items = rows
          .map((g) => {
            const images = g?.images || {};
            const url = String(images?.fixed_height?.url || images?.original?.url || '').trim();
            const preview = String(images?.fixed_height_small?.url || images?.fixed_height?.url || '').trim();
            return {
              id: String(g?.id || '').trim(),
              url,
              preview,
              title: String(g?.title || 'GIF').trim() || 'GIF'
            };
          })
          .filter((item) => item.id && isSafeHttpsUrl(item.url) && isSafeHttpsUrl(item.preview));
        if (items.length) {
          return jsonResponse({ configured: true, provider: 'giphy', items });
        }
      }
    }

    if (tenorKey) {
      const tenorUrl = effectiveQuery
        ? `https://tenor.googleapis.com/v2/search?key=${encodeURIComponent(tenorKey)}&q=${encodeURIComponent(effectiveQuery)}&limit=${clampedLimit}&contentfilter=medium&media_filter=gif,tinygif`
        : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(tenorKey)}&limit=${clampedLimit}&contentfilter=medium&media_filter=gif,tinygif`;
      const resp = await fetch(tenorUrl);
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        const rows = Array.isArray(data?.results) ? data.results : [];
        const items = rows
          .map((g) => {
            const mf = g?.media_formats || {};
            const url = String(mf?.gif?.url || mf?.mediumgif?.url || mf?.tinygif?.url || '').trim();
            const preview = String(mf?.tinygif?.url || mf?.nanogif?.url || mf?.gif?.url || '').trim();
            return {
              id: String(g?.id || '').trim(),
              url,
              preview,
              title: String(g?.content_description || g?.title || 'GIF').trim() || 'GIF'
            };
          })
          .filter((item) => item.id && isSafeHttpsUrl(item.url) && isSafeHttpsUrl(item.preview));
        if (items.length) {
          return jsonResponse({ configured: true, provider: 'tenor', items });
        }
      }
    }

    const items = await fetchNekosBest({ typedQuery, category, limit: clampedLimit });
    return jsonResponse({ configured: true, provider: 'nekos.best', items });
  } catch (err) {
    return jsonResponse(
      {
        configured: true,
        provider: 'nekos.best',
        error: err?.message || 'Failed to load GIFs',
        items: []
      },
      500
    );
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  return handleRequest(context.request, context.env || {});
}

export async function onRequestPost(context) {
  return handleRequest(context.request, context.env || {});
}
