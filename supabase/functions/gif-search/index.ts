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
      Deno.env.get("GIPHY_KEY") ??
      ""
    ).trim();

    const tenorKey = (
      Deno.env.get("TENOR_API_KEY") ??
      Deno.env.get("TENOR_KEY") ??
      ""
    ).trim();

    if (!giphyKey && !tenorKey) {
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
      category = (url.searchParams.get("category") ?? "").trim().toLowerCase();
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
      sad: "anime cry",
      cry: "anime cry",
      angry: "anime angry",
      shock: "anime shock",
      smug: "anime smug",
      sleepy: "anime sleepy",
      blush: "anime blush",
      hype: "anime hype",
      hyped: "anime hype",
      wave: "anime wave",
    };

    const effectiveQuery = (
      query ||
      categoryQueryMap[category] ||
      (category && category !== "trending" ? `anime ${category}` : "")
    ).slice(0, 100);

    if (giphyKey) {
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
                ? "Server GIPHY_API_KEY was rejected by GIPHY."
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
    }

    const tenorUrl = effectiveQuery
      ? `https://tenor.googleapis.com/v2/search?key=${encodeURIComponent(tenorKey)}&q=${encodeURIComponent(effectiveQuery)}&limit=${clampedLimit}&contentfilter=medium&media_filter=gif,tinygif`
      : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(tenorKey)}&limit=${clampedLimit}&contentfilter=medium&media_filter=gif,tinygif`;

    const resp = await fetch(tenorUrl);
    if (!resp.ok) {
      const detail = await resp.text().catch(() => "");
      return jsonResponse(
        {
          configured: true,
          provider: "tenor",
          error:
            resp.status === 401 || resp.status === 403
              ? "Server TENOR_API_KEY was rejected by Tenor."
              : `Tenor upstream error (${resp.status})`,
          detail: detail.slice(0, 200),
          items: [],
        },
        resp.status === 401 || resp.status === 403 ? 502 : resp.status
      );
    }

    const data = await resp.json().catch(() => ({}));
    const rows = Array.isArray(data?.results) ? data.results : [];
    const items = rows
      .map((g: Record<string, unknown>) => {
        const mf = (g?.media_formats ?? {}) as Record<string, Record<string, unknown>>;
        const url = String(mf?.gif?.url || mf?.mediumgif?.url || mf?.tinygif?.url || "").trim();
        const preview = String(mf?.tinygif?.url || mf?.nanogif?.url || mf?.gif?.url || "").trim();
        return {
          id: String(g?.id ?? "").trim(),
          url,
          preview,
          title: String(g?.content_description ?? g?.title ?? "GIF").trim() || "GIF",
        };
      })
      .filter((item: { id: string; url: string; preview: string }) =>
        item.id && isSafeHttpsUrl(item.url) && isSafeHttpsUrl(item.preview)
      );

    return jsonResponse({
      configured: true,
      provider: "tenor",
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
