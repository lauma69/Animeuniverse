import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

function isSafeHttpsUrl(raw: unknown): boolean {
  const s = String(raw || "").trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST" && req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const giphyKey = (
      Deno.env.get("GIPHY_API_KEY") ??
      Deno.env.get("GIF_API_KEY") ??
      ""
    ).trim();

    if (!giphyKey) {
      return jsonResponse({
        configured: false,
        provider: "giphy",
        items: [],
      });
    }

    let query = "";
    let category = "";
    let limit = 24;
    let offset = 0;

    if (req.method === "GET") {
      const url = new URL(req.url);
      query = (url.searchParams.get("q") ?? "").trim();
      category = (url.searchParams.get("category") ?? "").trim();
      limit = Number(url.searchParams.get("limit") ?? 24) || 24;
      offset = Number(url.searchParams.get("offset") ?? 0) || 0;
    } else {
      const body = await req.json().catch(() => ({}));
      query = String(body?.q ?? "").trim();
      category = String(body?.category ?? "").trim().toLowerCase();
      limit = Number(body?.limit ?? 24) || 24;
      offset = Number(body?.offset ?? 0) || 0;
    }

    const clampedLimit = Math.max(1, Math.min(40, Math.floor(limit)));
    const clampedOffset = Math.max(0, Math.min(500, Math.floor(offset)));

    const categoryQueryMap: Record<string, string> = {
      anime: "anime",
      happy: "anime happy",
      laugh: "anime laugh",
      love: "anime love",
      sad: "anime sad",
      angry: "anime angry",
      shock: "anime shocked",
      hyped: "anime hype",
    };

    const effectiveQuery = (
      query ||
      categoryQueryMap[category] ||
      (category && category !== "trending" ? category : "")
    ).slice(0, 100);

    const giphyUrl = effectiveQuery
      ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(giphyKey)}&q=${encodeURIComponent(effectiveQuery)}&limit=${clampedLimit}&offset=${clampedOffset}&rating=pg-13`
      : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(giphyKey)}&limit=${clampedLimit}&offset=${clampedOffset}&rating=pg-13`;

    const resp = await fetch(giphyUrl);
    if (!resp.ok) {
      const detail = await resp.text().catch(() => "");
      return jsonResponse(
        {
          configured: true,
          provider: "giphy",
          error:
            resp.status === 401 || resp.status === 403
              ? "Server GIPHY_API_KEY is invalid or unauthorized."
              : `GIPHY upstream error (${resp.status})`,
          detail: detail.slice(0, 200),
          items: [],
        },
        resp.status === 401 || resp.status === 403 ? 502 : resp.status
      );
    }

    const data = await resp.json().catch(() => ({}));
    const rows = Array.isArray(data?.data) ? data.data : [];
    const items = rows
      .map((g: Record<string, unknown>) => {
        const images = (g?.images ?? {}) as Record<string, Record<string, unknown>>;
        const url = String(images?.fixed_height?.url || images?.original?.url || "").trim();
        const preview = String(images?.fixed_height_small?.url || images?.fixed_height?.url || "").trim();
        return {
          id: String(g?.id ?? "").trim(),
          url,
          preview,
          title: String(g?.title ?? "GIF").trim() || "GIF",
        };
      })
      .filter((item: { id: string; url: string; preview: string }) =>
        item.id && isSafeHttpsUrl(item.url) && isSafeHttpsUrl(item.preview)
      );

    return jsonResponse({
      configured: true,
      provider: "giphy",
      items,
    });
  } catch (err) {
    return jsonResponse(
      {
        configured: true,
        provider: "giphy",
        error: err instanceof Error ? err.message : "Failed to load GIFs",
        items: [],
      },
      500
    );
  }
});
