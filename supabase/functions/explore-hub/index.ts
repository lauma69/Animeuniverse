// ============================================================================
// EXPLORE HUB — Real Live Anime News, Seasonal, Upcoming, Sequels, Movies & Dubs
// Sources: Anime News Network Official RSS + AniList GraphQL API
// Zero fabricated release dates, dub languages, or streaming platforms.
// ============================================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const ANILIST_URL = "https://graphql.anilist.co";
const ANN_RSS_URL = "https://www.animenewsnetwork.com/all/rss.xml?ann-edition=w";

const MEDIA_FIELDS = `
  id
  idMal
  title { romaji english native }
  coverImage { large extraLarge }
  bannerImage
  description(asHtml: false)
  format
  status
  season
  seasonYear
  startDate { year month day }
  episodes
  duration
  genres
  tags { name rank isMediaSpoiler }
  isAdult
  popularity
  averageScore
  trailer { id site thumbnail }
  siteUrl
  countryOfOrigin
  studios { nodes { id name isAnimationStudio } }
  externalLinks { site url type language }
  relations {
    edges {
      relationType
      node { id title { english romaji } format status startDate { year } }
    }
  }
  characters(perPage: 6, sort: ROLE) {
    edges { voiceActors { languageV2 } }
  }
`;

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
    },
  });

const stripHtml = (raw: string) =>
  String(raw || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();

const isSafeUrl = (u: string) => /^https?:\/\//i.test(String(u || "").trim());

function splitHeadlineSource(rawTitle: string, fallbackSource: string) {
  const clean = stripHtml(rawTitle);
  const idx = clean.lastIndexOf(" - ");
  if (idx > 14 && clean.length - idx <= 42) {
    return {
      headline: clean.slice(0, idx).trim(),
      sourceName: clean.slice(idx + 3).trim() || fallbackSource,
    };
  }
  return { headline: clean, sourceName: fallbackSource };
}

function classifyNews(headline: string, summary: string, cat: string) {
  const lower = `${headline} ${summary} ${cat}`.toLowerCase();
  const isRumoured = /\b(rumou?r|leak|alleged|unconfirmed|reportedly|speculat)\b/.test(lower);
  const categoryTag = isRumoured
    ? "Rumoured"
    : /\b(dub|dubs|dubbed|english cast|hindi|tamil|telugu|malayalam|voice cast)\b/.test(lower)
    ? "Dub"
    : /\b(season [2-9]|sequel|2nd season|3rd season|4th season|part 2)\b/.test(lower)
    ? "Sequel"
    : /\b(film|movie|theatrical)\b/.test(lower)
    ? "Movie"
    : /\b(announces|reveals|confirmed|green-?lit|trailer|premiere|lineup)\b/.test(lower)
    ? "Official"
    : (cat || "Industry");
  return { isRumoured, categoryTag };
}

function parseAnnRss(xml: string, defaultSource = "Anime News Network", maxItems = 25) {
  const items: Array<Record<string, unknown>> = [];
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches.slice(0, maxItems)) {
    const tag = (name: string) => {
      const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, "i"));
      return m ? m[1] : "";
    };
    const { headline, sourceName } = splitHeadlineSource(tag("title"), defaultSource);
    const link = stripHtml(tag("link"));
    if (!headline || !isSafeUrl(link)) continue;
    const rawDesc = tag("description");
    const summaryRaw = stripHtml(rawDesc);
    const summary = summaryRaw.toLowerCase() === headline.toLowerCase() ? "" : summaryRaw.slice(0, 280);
    const pubRaw = stripHtml(tag("pubDate"));
    const pubMs = pubRaw ? Date.parse(pubRaw) || 0 : 0;
    const pubLabel = pubMs > 0
      ? new Date(pubMs).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
      : pubRaw.slice(0, 16);
    const cat = stripHtml(tag("category"));
    const sourceTag = stripHtml(tag("source")) || sourceName;
    const imgMatch = rawDesc.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i) ||
      block.match(/<(?:enclosure|media:thumbnail|media:content)[^>]+url=["'](https?:\/\/[^"']+)["']/i);
    const coverImage = imgMatch && isSafeUrl(imgMatch[1]) ? imgMatch[1] : null;
    const { isRumoured, categoryTag } = classifyNews(headline, summary, cat);
    items.push({
      id: stripHtml(tag("guid")) || link,
      headline,
      summary,
      coverImage,
      publishedAtLabel: pubLabel,
      publishedSortKey: pubMs,
      sourceName: sourceTag,
      sourceUrl: link,
      categoryTag,
      isRumoured,
    });
  }
  return items.sort((a, b) => Number(b.publishedSortKey || 0) - Number(a.publishedSortKey || 0));
}

async function fetchRssViaJson(rssUrl: string, defaultSource: string, maxItems = 15) {
  try {
    const r = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rssUrl)}`);
    if (!r.ok) return [];
    const j = await r.json().catch(() => null);
    const arr = Array.isArray(j?.items) ? j.items : [];
    const out: Array<Record<string, unknown>> = [];
    for (const it of arr.slice(0, maxItems)) {
      const { headline, sourceName } = splitHeadlineSource(String(it?.title || ""), defaultSource);
      const link = String(it?.link || "").trim();
      if (!headline || !isSafeUrl(link)) continue;
      const summaryRaw = stripHtml(String(it?.description || ""));
      const summary = summaryRaw.toLowerCase() === headline.toLowerCase() ? "" : summaryRaw.slice(0, 280);
      const pubRaw = String(it?.pubDate || "").replace(" ", "T") + (String(it?.pubDate || "").includes("Z") ? "" : "Z");
      const pubMs = Date.parse(pubRaw) || Date.parse(String(it?.pubDate || "")) || 0;
      const pubLabel = pubMs > 0
        ? new Date(pubMs).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
        : String(it?.pubDate || "").slice(0, 10);
      const cover = isSafeUrl(String(it?.thumbnail || "")) ? String(it.thumbnail) : null;
      const { isRumoured, categoryTag } = classifyNews(headline, summary, "");
      out.push({
        id: String(it?.guid || link),
        headline,
        summary,
        coverImage: cover,
        publishedAtLabel: pubLabel,
        publishedSortKey: pubMs,
        sourceName,
        sourceUrl: link,
        categoryTag,
        isRumoured,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchAllVerifiedNews() {
  const gNews = [
    { url: "https://news.google.com/rss/search?q=anime+announcement+season+trailer+when:14d&hl=en-US&gl=US&ceid=US:en", label: "Anime News" },
    { url: "https://news.google.com/rss/search?q=anime+hindi+dub+crunchyroll+OR+netflix&hl=en-IN&gl=IN&ceid=IN:en", label: "Anime Dub News" },
    { url: "https://news.google.com/rss/search?q=anime+tamil+telugu+malayalam+dub&hl=en-IN&gl=IN&ceid=IN:en", label: "Regional Dub News" },
    { url: "https://news.google.com/rss/search?q=anime+english+dub+premiere+crunchyroll+OR+netflix+when:60d&hl=en-US&gl=US&ceid=US:en", label: "English Dub News" },
  ];

  const annPromise = fetch(ANN_RSS_URL, { headers: { "User-Agent": "AnimeUniverseExplore/1.0" } })
    .then(async (r) => {
      if (r.ok) {
        const xml = await r.text();
        if (xml.includes("<item")) return parseAnnRss(xml, "Anime News Network", 25);
      }
      return fetchRssViaJson(ANN_RSS_URL, "Anime News Network", 15);
    })
    .catch(() => fetchRssViaJson(ANN_RSS_URL, "Anime News Network", 15));

  const gPromises = gNews.map((feed) =>
    fetch(feed.url, { headers: { "User-Agent": "AnimeUniverseExplore/1.0" } })
      .then((r) => (r.ok ? r.text() : ""))
      .then((xml) => (xml.includes("<item") ? parseAnnRss(xml, feed.label, 12) : []))
      .catch(() => [])
  );

  const buckets = await Promise.all([annPromise, ...gPromises]);
  const seen = new Set<string>();
  const merged: Array<Record<string, unknown>> = [];
  for (const list of buckets) {
    for (const item of list) {
      const key = String(item.headline || "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 60);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged.sort((a, b) => Number(b.publishedSortKey || 0) - Number(a.publishedSortKey || 0)).slice(0, 60);
}

function fmtDate(sd: { year?: number; month?: number; day?: number } | null | undefined) {
  if (!sd?.year) return { label: "Date TBA", sortKey: 99999999 };
  const months = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = sd.month && sd.month >= 1 && sd.month <= 12 ? sd.month : null;
  const d = sd.day && sd.day >= 1 && sd.day <= 31 ? sd.day : null;
  const label = m && d ? `${months[m]} ${d}, ${sd.year}` : m ? `${months[m]} ${sd.year}` : `${sd.year}`;
  return { label, sortKey: sd.year * 10000 + (m || 12) * 100 + (d || 28) };
}

// deno-lint-ignore no-explicit-any
function normalizeMedia(obj: any, todayLabel: string) {
  const title = obj?.title?.english || obj?.title?.romaji || `Anime #${obj?.id}`;
  const fd = fmtDate(obj?.startDate);
  const relEdges = Array.isArray(obj?.relations?.edges) ? obj.relations.edges : [];
  let isConfirmedSequel = false;
  let prequelTitle: string | null = null;
  const relatedMedia: Array<Record<string, unknown>> = [];
  for (const edge of relEdges) {
    const rt = String(edge?.relationType || "");
    const node = edge?.node;
    if (!node?.id) continue;
    const nt = node?.title?.english || node?.title?.romaji || `Related #${node.id}`;
    if (rt === "PREQUEL") {
      isConfirmedSequel = true;
      if (!prequelTitle) prequelTitle = nt;
    }
    if (["PREQUEL", "SEQUEL", "SIDE_STORY", "PARENT", "ALTERNATIVE"].includes(rt)) {
      relatedMedia.push({
        id: node.id,
        title: nt,
        relationType: rt,
        format: node.format || null,
        status: node.status || null,
        year: node?.startDate?.year || null,
      });
    }
  }
  const streamingLinks = (Array.isArray(obj?.externalLinks) ? obj.externalLinks : [])
    .filter((l: { type?: string; url?: string; site?: string }) =>
      String(l?.type || "").toUpperCase() === "STREAMING" && l?.site && isSafeUrl(l?.url || "")
    )
    .map((l: { site: string; url: string; language?: string }) => ({
      site: l.site,
      url: l.url,
      language: l.language || null,
    }))
    .slice(0, 8);

  const audioSet = new Set<string>();
  if (String(obj?.countryOfOrigin || "").toUpperCase() === "JP") audioSet.add("Japanese");
  else if (String(obj?.countryOfOrigin || "").toUpperCase() === "CN") audioSet.add("Mandarin");
  else if (String(obj?.countryOfOrigin || "").toUpperCase() === "KR") audioSet.add("Korean");
  const vaEdges = obj?.characters?.edges || [];
  for (const c of vaEdges) {
    for (const va of (c?.voiceActors || [])) {
      const lv = String(va?.languageV2 || "").trim();
      if (lv) audioSet.add(lv.charAt(0).toUpperCase() + lv.slice(1).toLowerCase());
    }
  }

  const studioNodes = Array.isArray(obj?.studios?.nodes) ? obj.studios.nodes : [];
  const animationStudios = studioNodes
    .filter((s: { isAnimationStudio?: boolean; name?: string }) => s?.isAnimationStudio && s?.name)
    .map((s: { name: string }) => s.name);
  const producers = studioNodes
    .filter((s: { isAnimationStudio?: boolean; name?: string }) => !s?.isAnimationStudio && s?.name)
    .map((s: { name: string }) => s.name);

  const rawTrailer = obj?.trailer;
  const trailerSite = String(rawTrailer?.site || "").toLowerCase();
  const trailerId = typeof rawTrailer?.id === "string" ? rawTrailer.id.trim() : "";
  const validTrailer = trailerSite === "youtube" && /^[A-Za-z0-9_-]{6,20}$/.test(trailerId)
    ? {
        id: trailerId,
        site: "youtube",
        thumbnail: isSafeUrl(rawTrailer?.thumbnail || "")
          ? rawTrailer.thumbnail
          : `https://i.ytimg.com/vi/${trailerId}/hqdefault.jpg`,
      }
    : null;

  const tags = (Array.isArray(obj?.tags) ? obj.tags : [])
    .filter((t: { name?: string; rank?: number; isMediaSpoiler?: boolean }) =>
      t?.name && !t?.isMediaSpoiler && Number(t?.rank || 0) >= 50
    )
    .sort((a: { rank?: number }, b: { rank?: number }) => Number(b.rank || 0) - Number(a.rank || 0))
    .slice(0, 8)
    .map((t: { name: string }) => t.name);

  const subLangs = Array.from(
    new Set(
      streamingLinks
        .map((l: { language?: string | null }) => String(l.language || "").trim())
        .filter(Boolean)
    )
  );

  return {
    id: obj.id,
    idMal: obj.idMal || null,
    title,
    titleRomaji: obj?.title?.romaji || null,
    titleNative: obj?.title?.native || null,
    coverImage: obj?.coverImage?.extraLarge || obj?.coverImage?.large || "",
    bannerImage: obj?.bannerImage || null,
    synopsis: stripHtml(obj?.description || "").slice(0, 1400),
    format: obj?.format || "TV",
    status: obj?.status || "NOT_YET_RELEASED",
    season: obj?.season || null,
    seasonYear: obj?.seasonYear || obj?.startDate?.year || null,
    releaseDateLabel: fd.label,
    releaseSortKey: fd.sortKey,
    episodes: obj?.episodes || null,
    duration: obj?.duration || null,
    genres: Array.isArray(obj?.genres) ? obj.genres : [],
    tags,
    studio: animationStudios[0] || studioNodes[0]?.name || null,
    studios: animationStudios,
    producers: producers.slice(0, 4),
    countryOfOrigin: obj?.countryOfOrigin || null,
    popularity: obj?.popularity || 0,
    averageScore: obj?.averageScore || null,
    trailer: validTrailer,
    isAdult: Boolean(obj?.isAdult),
    isConfirmedSequel,
    prequelTitle,
    relatedMedia: relatedMedia.slice(0, 8),
    streamingLinks,
    confirmedAudioLanguages: Array.from(audioSet),
    confirmedSubtitleLanguages: subLangs,
    officialSourceName: "AniList",
    officialSourceUrl: isSafeUrl(obj?.siteUrl || "") ? obj.siteUrl : `https://anilist.co/anime/${obj.id}`,
    lastUpdatedLabel: todayLabel,
  };
}

async function fetchAniList(query: string, variables: Record<string, unknown>, todayLabel: string) {
  const resp = await fetch(ANILIST_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!resp.ok) return { items: [], pageInfo: { total: 0, perPage: 50, currentPage: 1, lastPage: 1, hasNextPage: false } };
  const data = await resp.json().catch(() => null);
  const pageObj = data?.data?.Page;
  const arr = pageObj?.media;
  const pageInfo = pageObj?.pageInfo || { total: Array.isArray(arr) ? arr.length : 0, perPage: 50, currentPage: 1, lastPage: 1, hasNextPage: false };
  if (!Array.isArray(arr)) return { items: [], pageInfo };
  const seen = new Set<number>();
  const items = arr
    .filter((m) => m?.id && !seen.has(m.id) && seen.add(m.id))
    .map((m) => normalizeMedia(m, todayLabel));
  return { items, pageInfo };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const section = String(body?.section || "all").toLowerCase();
  const season = String(body?.season || "SPRING").toUpperCase();
  const year = Number(body?.year) || 2026;
  const page = Math.max(1, Number(body?.page) || 1);
  const includeAdult = Boolean(body?.includeAdult);
  const todayLabel = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

  try {
    const tasks: Array<Promise<void>> = [];
    const out: Record<string, unknown> = { ok: true, lastUpdated: todayLabel, lastUpdatedMs: Date.now() };
    const pageMeta: Record<string, unknown> = {};

    if (section === "all" || section === "news" || section === "dubs") {
      tasks.push(
        fetchAllVerifiedNews()
          .then((items) => { out.news = items; })
          .catch(() => { out.news = []; }),
      );
    }
    if (section === "all" || section === "seasonal" || section === "dubs") {
      tasks.push(
        fetchAniList(
          `query ($page: Int, $season: MediaSeason, $year: Int, $isAdult: Boolean) { Page(page: $page, perPage: 50) { pageInfo { total perPage currentPage lastPage hasNextPage } media(type: ANIME, season: $season, seasonYear: $year, isAdult: $isAdult, sort: POPULARITY_DESC) { ${MEDIA_FIELDS} } } }`,
          includeAdult ? { page, season, year } : { page, season, year, isAdult: false },
          todayLabel,
        ).then((res) => {
          out.seasonal = res.items;
          pageMeta.seasonal = res.pageInfo;
        }),
      );
    }
    if (section === "all" || section === "upcoming" || section === "sequels" || section === "dubs") {
      tasks.push(
        fetchAniList(
          `query ($page: Int, $isAdult: Boolean) { Page(page: $page, perPage: 50) { pageInfo { total perPage currentPage lastPage hasNextPage } media(type: ANIME, status: NOT_YET_RELEASED, isAdult: $isAdult, sort: POPULARITY_DESC) { ${MEDIA_FIELDS} } } }`,
          includeAdult ? { page } : { page, isAdult: false },
          todayLabel,
        ).then((res) => {
          out.upcoming = res.items;
          pageMeta.upcoming = res.pageInfo;
          out.sequels = res.items.filter((m) => m.isConfirmedSequel);
        }),
      );
    }
    if (section === "all" || section === "movies") {
      tasks.push(
        fetchAniList(
          `query ($page: Int, $isAdult: Boolean) { Page(page: $page, perPage: 50) { pageInfo { total perPage currentPage lastPage hasNextPage } media(type: ANIME, format: MOVIE, isAdult: $isAdult, sort: POPULARITY_DESC) { ${MEDIA_FIELDS} } } }`,
          includeAdult ? { page } : { page, isAdult: false },
          todayLabel,
        ).then((res) => {
          out.movies = res.items;
          pageMeta.movies = res.pageInfo;
        }),
      );
    }

    await Promise.all(tasks);
    out.pageInfo = pageMeta;
    return jsonRes(out);
  } catch (err) {
    return jsonRes({ ok: false, error: err instanceof Error ? err.message : "Explore fetch error" }, 500);
  }
});
