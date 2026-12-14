/**
 * Cloudflare Pages Function: /api/gemini
 * Protects GEMINI_API_KEY on Cloudflare's Edge Runtime using standard Web fetch.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

const ALLOWED_GEMINI_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-pro'
]);

export async function onRequestPost(context) {
  try {
    const apiKey = context.env && context.env.GEMINI_API_KEY;
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: 'GEMINI_API_KEY is not configured in Cloudflare Pages environment variables.'
        }),
        {
          status: 500,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        }
      );
    }

    const rawBodyText = await context.request.text();
    if (rawBodyText.length > 65536) {
      return new Response(
        JSON.stringify({ error: 'Request payload exceeds maximum allowed size (64 KB).' }),
        {
          status: 413,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        }
      );
    }

    const body = rawBodyText ? JSON.parse(rawBodyText) : {};
    const requestedModel = String(body.model || 'gemini-3.5-flash-lite').trim();
    if (!ALLOWED_GEMINI_MODELS.has(requestedModel)) {
      return new Response(
        JSON.stringify({ error: 'Disallowed or unsupported Gemini model identifier.' }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        }
      );
    }
    const model = requestedModel;

    const contents =
      body.contents ||
      (body.prompt
        ? [{ role: 'user', parts: [{ text: String(body.prompt).slice(0, 16000) }] }]
        : []);

    const payload = {
      contents
    };

    if (body.systemInstruction) {
      payload.systemInstruction =
        typeof body.systemInstruction === 'string'
          ? { parts: [{ text: body.systemInstruction.slice(0, 12000) }] }
          : body.systemInstruction;
    }

    if (body.generationConfig) {
      payload.generationConfig = body.generationConfig;
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await upstream.json();
    if (!upstream.ok) {
      return new Response(JSON.stringify(data), {
        status: upstream.status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      });
    }

    const text =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('') || '';

    return new Response(
      JSON.stringify({
        text,
        candidates: data.candidates || [],
        raw: data
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err?.message || 'Unexpected edge function error' }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      }
    );
  }
}
