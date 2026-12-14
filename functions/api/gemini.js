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

const FREE_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview'
];

const ALLOWED_GEMINI_MODELS = new Set(FREE_GEMINI_MODELS);

const DEPRECATED_REMAP_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-3.1-flash-lite-preview'
]);

function shouldFallbackGeminiError(status, errMsg) {
  if (status === 401 || /api key not valid|api_key_invalid/i.test(errMsg)) return false;
  return (
    status === 404 ||
    status === 403 ||
    status === 429 ||
    status === 500 ||
    status === 503 ||
    /no longer available|not available to new users|not found|not supported|deprecated|quota|rate limit|resource_exhausted|overloaded|unavailable/i.test(errMsg)
  );
}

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
    const rawModel = String(body.model || FREE_GEMINI_MODELS[0]).trim().replace(/^models\//i, '');
    const primaryModel = DEPRECATED_REMAP_MODELS.has(rawModel.toLowerCase()) ? FREE_GEMINI_MODELS[0] : rawModel;
    if (!ALLOWED_GEMINI_MODELS.has(primaryModel)) {
      return new Response(
        JSON.stringify({ error: 'Disallowed or unsupported Gemini model identifier.' }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
        }
      );
    }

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
      payload.generationConfig = { ...body.generationConfig };
    } else {
      payload.generationConfig = {};
    }
    if (payload.generationConfig.thinkingConfig === undefined) {
      payload.generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const candidates = Array.from(new Set([primaryModel, ...FREE_GEMINI_MODELS]));
    let lastStatus = 502;
    let lastData = { error: { message: 'Service temporarily busy.' } };

    for (const model of candidates) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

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

      let attempt = await sendOnce(payload);
      if (
        !attempt.ok &&
        attempt.status === 400 &&
        payload.generationConfig?.thinkingConfig &&
        /thinking|thinkingConfig|thinking_config|thinkingBudget/i.test(String(attempt.data?.error?.message || ''))
      ) {
        const { thinkingConfig: _removed, ...restGenCfg } = payload.generationConfig;
        attempt = await sendOnce({ ...payload, generationConfig: restGenCfg });
      }

      if (attempt.ok) {
        const text =
          attempt.data?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || '')
            .join('') || '';

        return new Response(
          JSON.stringify({
            text,
            model,
            candidates: attempt.data.candidates || [],
            raw: attempt.data
          }),
          {
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
          }
        );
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
    return new Response(
      JSON.stringify({ error: err?.message || 'Unexpected edge function error' }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
      }
    );
  }
}
