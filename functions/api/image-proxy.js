/**
 * Cloudflare Pages Function: /api/image-proxy
 * Proxies anime poster images with CORS headers so HTML5 Canvas exports
 * (Community Template Share & Discord Recommendations) always include the anime poster.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const ALLOWED_IMAGE_HOST_SUFFIXES = [
  'anilist.co',
  'anili.st',
  'myanimelist.net',
  'kitsu.io',
  'kitsu.app',
  'supabase.co',
  'weserv.nl',
  'wsrv.nl',
  'bgm.tv',
  'tmdb.org',
  'thetvdb.com',
  'media-amazon.com',
  'crunchyroll.com',
  'vrv.co',
  'imgur.com',
  'cloudinary.com',
  'googleusercontent.com',
  'shikimori.one',
  'hdslb.com',
  'bilibili.com',
  'qpic.cn',
  'qq.com',
  'doubanio.com',
  'ytimg.com',
  'ggpht.com',
  'nekos.best',
  'giphy.com',
  'tenor.com'
];

function isAllowedImageHost(hostname) {
  const host = String(hostname || '').toLowerCase().trim();
  if (!host || host === 'localhost' || host.endsWith('.local') || /^[0-9.]+$/.test(host) || host.includes(':')) {
    return false;
  }
  return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  try {
    const reqUrl = new URL(context.request.url);
    const rawTarget = String(reqUrl.searchParams.get('url') || '').trim();
    if (!rawTarget || rawTarget.length > 2048) {
      return new Response('Missing or invalid url parameter', { status: 400, headers: CORS_HEADERS });
    }

    let targetUrl;
    try {
      targetUrl = new URL(rawTarget);
    } catch (_) {
      return new Response('Malformed URL', { status: 400, headers: CORS_HEADERS });
    }

    if (targetUrl.protocol === 'http:') {
      targetUrl.protocol = 'https:';
    }
    if (targetUrl.protocol !== 'https:' || !isAllowedImageHost(targetUrl.hostname)) {
      return new Response('Disallowed image host', { status: 403, headers: CORS_HEADERS });
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10000);
    let upstream;
    try {
      upstream = await fetch(targetUrl.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: ac.signal,
        headers: {
          Accept: 'image/png,image/jpeg,image/webp,image/*;q=0.8,*/*;q=0.5',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
        }
      });
    } finally {
      clearTimeout(timer);
    }

    if (!upstream.ok) {
      return new Response('Upstream image unavailable', { status: upstream.status, headers: CORS_HEADERS });
    }

    const contentType = String(upstream.headers.get('content-type') || 'image/jpeg').toLowerCase();
    if (!contentType.startsWith('image/') && !contentType.includes('octet-stream')) {
      return new Response('Upstream resource is not an image', { status: 415, headers: CORS_HEADERS });
    }

    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > 8 * 1024 * 1024) {
      return new Response('Image size out of bounds', { status: 413, headers: CORS_HEADERS });
    }

    return new Response(bytes, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': contentType.startsWith('image/') ? contentType : 'image/jpeg',
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=86400',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch (err) {
    return new Response(err?.message || 'Image proxy error', { status: 500, headers: CORS_HEADERS });
  }
}
