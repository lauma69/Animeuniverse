/**
 * Cloudflare Pages Function: /api/supabase
 * Proxies Supabase Auth & REST requests on Cloudflare's Edge Runtime using standard fetch.
 * Reads SUPABASE_URL and SUPABASE_ANON_KEY from context.env with built-in obfuscated vault fallback.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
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

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

const ALLOWED_PROXY_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD']);

export async function onRequestPost(context) {
  try {
    const supabaseUrl = (
      (context.env && context.env.SUPABASE_URL) ||
      reconstructVault(U0, U1, U2, 40, 0x37)
    ).replace(/\/+$/, '');

    const supabaseKey = (
      (context.env && context.env.SUPABASE_ANON_KEY) ||
      reconstructVault(K0, K1, K2, 46, 0x6b)
    ).trim();

    const reqBody = await context.request.json();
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
    if (
      targetUrl.origin !== baseOriginUrl.origin ||
      !isAllowedPrefix(targetUrl.pathname)
    ) {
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
    return new Response(
      JSON.stringify({ error: err?.message || 'Supabase edge proxy error' }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      }
    );
  }
}
