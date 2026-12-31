/**
 * Cloudflare Worker Entry Point (wrangler deploy)
 * Serves static assets from ./public via env.ASSETS and handles /api/supabase, /api/gemini, /api/image-proxy & /api/reels-discover edge routes.
 */

import { onRequestGet as reelsDiscoverGet, onRequestPost as reelsDiscoverPost } from './functions/api/reels-discover.js';
import { onRequestGet as gifSearchGet, onRequestPost as gifSearchPost } from './functions/api/gif-search.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const U0 = [142, 189, 7, 111, 21, 58, 232, 139, 161, 70, 101, 29, 63, 238];
const U1 = [43, 201, 206, 190, 74, 112, 5, 42, 241, 204, 185, 85, 61];
const U2 = [96, 73, 56, 236, 149, 160, 65, 121, 4, 40, 231, 158, 171];

const K0 = [33, 201, 136, 171, 66, 89, 93, 40, 211, 176, 163, 127, 113, 73, 97, 192];
const K1 = [105, 3, 52, 217, 130, 142, 98, 95, 28, 103, 247, 138, 144, 105, 66];
const K2 = [159, 77, 121, 19, 3, 255, 136, 136, 105, 67, 65, 20, 182, 173, 170];

function reconstructVault(s0, s1, s2, len, seedByte) {
  const bytes = new Uint8Array(len);
  let i0 = 0, i1 = 0, i2 = 0;
  for (let i = 0; i < len; i++) {
    const masked = i % 3 === 0 ? s0[i0++] : i % 3 === 1 ? s1[i1++] : s2[i2++];
    const salt = ((i * 73 + seedByte * 31 + 19) ^ 0x5a) & 0xff;
    bytes[i] = (masked ^ salt) & 0xff;
  }
  return new TextDecoder().decode(bytes);
}

const ALLOWED_PROXY_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD']);
const FREE_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-2.5-flash-lite'
];
const ALLOWED_GEMINI_MODELS = new Set(FREE_GEMINI_MODELS);
const DEPRECATED_REMAP_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-3.1-flash-lite-preview'
]);

function shouldFallbackGeminiError(status, errMsg) {
  if (status === 401 || /api key not valid|api_key_invalid|api key expired/i.test(errMsg)) return false;
  return (
    status === 400 ||
    status === 404 ||
    status === 403 ||
    status === 429 ||
    status === 500 ||
    status === 503 ||
    /no longer available|not available to new users|not found|not supported|deprecated|quota|rate limit|resource_exhausted|overloaded|unavailable/i.test(errMsg)
  );
}

async function handleSupabaseProxy(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  try {
    const supabaseUrl = ((env && env.SUPABASE_URL) || reconstructVault(U0, U1, U2, 40, 0x37)).replace(/\/+$/, '');
    const supabaseKey = ((env && env.SUPABASE_ANON_KEY) || reconstructVault(K0, K1, K2, 46, 0x6b)).trim();

    const reqBody = await request.json();
    const path = String(reqBody.path || '').trim();
    const method = String(reqBody.method || 'GET').toUpperCase().trim();
    const accessToken = String(reqBody.accessToken || '').replace(/[\r\n]/g, '').trim();
    const prefer = String(reqBody.prefer || '').replace(/[\r\n]/g, '').trim();
    const payload = reqBody.body;
    const bodyBase64 = typeof reqBody.bodyBase64 === 'string' ? reqBody.bodyBase64 : '';
    const customContentType = String(reqBody.contentType || '').replace(/[\r\n]/g, '').trim();
    const upsert = String(reqBody.upsert || '').replace(/[\r\n]/g, '').trim();
    const cacheControl = String(reqBody.cacheControl || '').replace(/[\r\n]/g, '').trim();

    if (!ALLOWED_PROXY_METHODS.has(method)) {
      return new Response(JSON.stringify({ error: 'Disallowed HTTP method' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const isAllowedPrefix = (p) =>
      p.startsWith('/auth/v1/') ||
      p.startsWith('/rest/v1/') ||
      p.startsWith('/functions/v1/') ||
      p.startsWith('/storage/v1/');

    if (
      !isAllowedPrefix(path) ||
      path.startsWith('//') ||
      path.includes('..') ||
      path.includes('\\') ||
      /[\r\n\0]/.test(path)
    ) {
      return new Response(JSON.stringify({ error: 'Disallowed Supabase endpoint path' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const baseOriginUrl = new URL(supabaseUrl);
    const targetUrl = new URL(path, supabaseUrl);
    if (targetUrl.origin !== baseOriginUrl.origin || !isAllowedPrefix(targetUrl.pathname)) {
      return new Response(JSON.stringify({ error: 'Invalid normalized Supabase endpoint path' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const headers = {
      apikey: supabaseKey,
      Authorization: `Bearer ${accessToken || supabaseKey}`,
      'Content-Type': customContentType || 'application/json'
    };
    if (prefer) headers.Prefer = prefer;
    if (upsert) headers['x-upsert'] = upsert;
    if (cacheControl) headers['cache-control'] = cacheControl;

    const fetchInit = { method, headers };
    if (method !== 'GET' && method !== 'HEAD') {
      if (bodyBase64) {
        const bin = atob(bodyBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        fetchInit.body = bytes;
      } else if (payload !== undefined) {
        fetchInit.body = typeof payload === 'string' ? payload : JSON.stringify(payload);
      }
    }

    const upstream = await fetch(targetUrl.toString(), fetchInit);
    const isNullBodyStatus =
      upstream.status === 101 ||
      upstream.status === 204 ||
      upstream.status === 205 ||
      upstream.status === 304;
    const respHeaders = {
      ...CORS_HEADERS,
      'Access-Control-Expose-Headers': 'Content-Range'
    };
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) {
      respHeaders['Content-Range'] = contentRange;
    }

    if (isNullBodyStatus || method === 'HEAD') {
      return new Response(null, {
        status: upstream.status,
        headers: respHeaders
      });
    }

    const text = await upstream.text();
    const upstreamCt = upstream.headers.get('content-type');
    respHeaders['Content-Type'] = upstreamCt && upstreamCt.trim() ? upstreamCt : 'application/json';
    return new Response(text, {
      status: upstream.status,
      headers: respHeaders
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err?.message || 'Supabase edge proxy error' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  }
}

async function handleGeminiProxy(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  try {
    const apiKey = env && env.GEMINI_API_KEY;
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'GEMINI_API_KEY is not configured.' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }
    const rawBodyText = await request.text();
    if (rawBodyText.length > 65536) {
      return new Response(JSON.stringify({ error: 'Request payload exceeds maximum allowed size (64 KB).' }), {
        status: 413,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }
    const body = rawBodyText ? JSON.parse(rawBodyText) : {};
    const rawModel = String(body.model || FREE_GEMINI_MODELS[0]).trim().replace(/^models\//i, '');
    const primaryModel = DEPRECATED_REMAP_MODELS.has(rawModel.toLowerCase()) ? FREE_GEMINI_MODELS[0] : rawModel;
    if (!ALLOWED_GEMINI_MODELS.has(primaryModel)) {
      return new Response(JSON.stringify({ error: 'Disallowed or unsupported Gemini model identifier.' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }
    const contents = body.contents || (body.prompt ? [{ role: 'user', parts: [{ text: String(body.prompt).slice(0, 16000) }] }] : []);
    const payload = { contents };
    if (body.systemInstruction) {
      payload.systemInstruction = typeof body.systemInstruction === 'string'
        ? { parts: [{ text: body.systemInstruction.slice(0, 12000) }] }
        : body.systemInstruction;
    }
    payload.generationConfig = body.generationConfig ? { ...body.generationConfig } : {};

    const candidates = Array.from(new Set([primaryModel, ...FREE_GEMINI_MODELS]));
    let lastStatus = 502;
    let lastData = { error: { message: 'Service temporarily busy.' } };

    for (const model of candidates) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const sendOnce = async (reqPayload) => {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 11000);
        try {
          const upstream = await fetch(endpoint, {
            method: 'POST',
            signal: ac.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reqPayload)
          });
          const data = await upstream.json().catch(() => ({ error: { message: `HTTP ${upstream.status}` } }));
          return { ok: upstream.ok, status: upstream.status, data };
        } catch (err) {
          return {
            ok: false,
            status: err?.name === 'AbortError' ? 504 : 502,
            data: { error: { message: err?.name === 'AbortError' ? 'timeout' : 'network error' } }
          };
        } finally {
          clearTimeout(timer);
        }
      };

      const attempt = await sendOnce(payload);
      if (attempt.ok) {
        const parts = attempt.data?.candidates?.[0]?.content?.parts || [];
        const visibleText = parts.filter((p) => !p?.thought && typeof p?.text === 'string').map((p) => p.text).join('');
        const text = visibleText || parts.map((p) => p.text || '').join('') || '';
        return new Response(JSON.stringify({ text, model, candidates: attempt.data.candidates || [], raw: attempt.data }), {
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        });
      }
      lastStatus = attempt.status;
      lastData = attempt.data;
      const errMsg = String(attempt.data?.error?.message || `HTTP ${attempt.status}`);
      if (attempt.status !== 504 && attempt.status !== 502 && !shouldFallbackGeminiError(attempt.status, errMsg)) {
        break;
      }
    }
    return new Response(JSON.stringify(lastData), {
      status: lastStatus,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err?.message || 'Unexpected edge function error' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
  }
}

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

async function handleImageProxy(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  try {
    const reqUrl = new URL(request.url);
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

async function handleReelsDiscover(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method === 'GET') {
    return reelsDiscoverGet({ request });
  }
  return reelsDiscoverPost({ request });
}

async function handleGifSearch(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method === 'GET') {
    return gifSearchGet({ request, env });
  }
  return gifSearchPost({ request, env });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/supabase') {
      return handleSupabaseProxy(request, env);
    }
    if (url.pathname === '/api/gemini') {
      return handleGeminiProxy(request, env);
    }
    if (url.pathname === '/api/image-proxy') {
      return handleImageProxy(request);
    }
    if (url.pathname === '/api/reels-discover') {
      return handleReelsDiscover(request);
    }
    if (url.pathname === '/api/gif-search') {
      return handleGifSearch(request, env);
    }
    if (env && env.ASSETS) {
      const assetResp = await env.ASSETS.fetch(request);
      if (url.pathname.startsWith('/downloads/')) {
        const ct = (assetResp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) {
          return new Response('Application package not found', { status: 404 });
        }
        const fileName = url.pathname.split('/').pop() || 'AnimeUniverse-Package';
        const headers = new Headers(assetResp.headers);
        if (fileName.endsWith('.apk')) {
          headers.set('Content-Type', 'application/vnd.android.package-archive');
        } else if (fileName.endsWith('.exe')) {
          headers.set('Content-Type', 'application/vnd.microsoft.portable-executable');
        } else if (fileName.endsWith('.dmg')) {
          headers.set('Content-Type', 'application/x-apple-diskimage');
        }
        headers.set('Content-Disposition', `attachment; filename="${fileName}"`);
        return new Response(assetResp.body, {
          status: assetResp.status,
          headers
        });
      }
      if (url.pathname.endsWith('.wasm') || url.pathname.startsWith('/vendor/vodozemac/')) {
        const ct = (assetResp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) {
          return new Response('Encryption asset not found', { status: 404 });
        }
        const headers = new Headers(assetResp.headers);
        if (url.pathname.endsWith('.wasm')) {
          headers.set('Content-Type', 'application/wasm');
        } else if (url.pathname.endsWith('.js')) {
          headers.set('Content-Type', 'text/javascript; charset=utf-8');
        }
        headers.set('Cache-Control', 'public, max-age=86400');
        return new Response(assetResp.body, {
          status: assetResp.status,
          headers
        });
      }
      if (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/sw.js') {
        const noCacheHeaders = new Headers(assetResp.headers);
        noCacheHeaders.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        return new Response(assetResp.body, {
          status: assetResp.status,
          headers: noCacheHeaders
        });
      }
      return assetResp;
    }
    return new Response('Not Found', { status: 404 });
  }
};

