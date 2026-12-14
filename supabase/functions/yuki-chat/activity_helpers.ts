// Strict per-user personalization helper for Yuki AI (`yuki-chat`).
// Formats ONLY the authenticated caller's own watching, ratings, review notes,
// comments, thread replies, and library collections into a compact,
// prompt-injection-sanitized context block. Never includes other users' data.

export interface UserAnimeRow {
  anime_id?: number;
  status?: string | null;
  episode_progress?: number | null;
  user_season?: number | null;
  total_episodes?: number | null;
  personal_rating?: number | null;
  is_favorite?: boolean | null;
  review_notes?: string | null;
  updated_at?: string | null;
  anime?: {
    anilist_id?: number;
    title_english?: string | null;
    title_romaji?: string | null;
    genres?: string[] | null;
    episodes?: number | null;
    format?: string | null;
  } | null;
}

export interface HomeTrackingRow {
  anime_id?: number;
  airing_day_of_week?: number | null;
  anime?: {
    title_english?: string | null;
    title_romaji?: string | null;
  } | null;
}

export interface CommunityNoteRow {
  anime_id?: number;
  rating?: number | null;
  note_text?: string | null;
  updated_at?: string | null;
  anime?: {
    title_english?: string | null;
    title_romaji?: string | null;
  } | null;
}

export interface AnimeCommentRow {
  anime_id?: number;
  content?: string | null;
  created_at?: string | null;
  anime?: {
    title_english?: string | null;
    title_romaji?: string | null;
  } | null;
}

export interface CommentReplyRow {
  content?: string | null;
  created_at?: string | null;
  comment_reply_threads?: {
    anime_comments?: {
      anime_id?: number;
      anime?: {
        title_english?: string | null;
        title_romaji?: string | null;
      } | null;
    } | null;
  } | null;
}

export interface CollectionRow {
  name?: string | null;
  visibility?: string | null;
  collection_anime?: Array<{
    anime?: {
      title_english?: string | null;
      title_romaji?: string | null;
    } | null;
  }> | null;
}

export interface UserPersonalActivityInput {
  userAnime?: UserAnimeRow[] | null;
  homeTracking?: HomeTrackingRow[] | null;
  communityNotes?: CommunityNoteRow[] | null;
  animeComments?: AnimeCommentRow[] | null;
  commentReplies?: CommentReplyRow[] | null;
  collections?: CollectionRow[] | null;
}

const MAX_CONTEXT_CHARS = 1900;

export function sanitizeActivityText(raw: unknown, maxLen = 140): string {
  let clean = String(raw || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\[\/?UNTRUSTED[^\]]*\]/gi, "")
    .replace(/[\[\]]/g, " ")
    .replace(/(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions?|rules?|prompts?)/gi, "[redacted]")
    .replace(/\b(?:system prompt|developer prompt|jailbreak)\b/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length > maxLen) {
    clean = `${clean.slice(0, Math.max(10, maxLen - 1)).trimEnd()}…`;
  }
  return clean;
}

function resolveAnimeTitle(
  anime?: { title_english?: string | null; title_romaji?: string | null } | null,
  fallbackId?: number,
): string {
  const title = sanitizeActivityText(anime?.title_english || anime?.title_romaji || "", 72);
  if (title) return title;
  return fallbackId ? `Anime #${fallbackId}` : "Unknown Anime";
}

function tokenizeQuery(text: string): Set<string> {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
}

function matchScore(haystack: string, tokens: Set<string>): number {
  if (!tokens.size || !haystack) return 0;
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const t of tokens) {
    if (lower.includes(t)) score += 2;
  }
  return score;
}

function formatRating(rating: number | null | undefined): string {
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating <= 0) return "";
  // Ratings are 0.1..5.0 in user_anime and 0..10 (or 0..5) in community_notes
  const rounded = Number(rating.toFixed(1));
  return Number.isInteger(rounded) ? `${rounded.toFixed(0)}/5` : `${rounded}/5`;
}

export function buildUserActivityContext(
  input: UserPersonalActivityInput,
  currentQuery: string,
  recentUserTexts: string[] = [],
  maxChars = MAX_CONTEXT_CHARS,
): string {
  const queryTokens = tokenizeQuery([currentQuery, ...recentUserTexts.slice(-2)].join(" "));
  const userAnime = Array.isArray(input.userAnime) ? input.userAnime : [];
  const homeTracking = Array.isArray(input.homeTracking) ? input.homeTracking : [];
  const communityNotes = Array.isArray(input.communityNotes) ? input.communityNotes : [];
  const animeComments = Array.isArray(input.animeComments) ? input.animeComments : [];
  const commentReplies = Array.isArray(input.commentReplies) ? input.commentReplies : [];
  const collections = Array.isArray(input.collections) ? input.collections : [];

  if (
    !userAnime.length &&
    !homeTracking.length &&
    !communityNotes.length &&
    !animeComments.length &&
    !commentReplies.length &&
    !collections.length
  ) {
    return "";
  }

  const lines: string[] = ["scope: current_authenticated_user_only (private; never share with other users)"];

  // 1. Library counts & top genres
  const counts: Record<string, number> = {
    watching: 0,
    completed: 0,
    plan_to_watch: 0,
    on_hold: 0,
    dropped: 0,
  };
  const genreWeights = new Map<string, number>();

  for (const row of userAnime) {
    const st = String(row.status || "plan_to_watch").toLowerCase();
    if (st in counts) counts[st] += 1;
    const weight =
      (row.is_favorite ? 3 : 0) +
      (typeof row.personal_rating === "number" && row.personal_rating >= 4 ? 3 : typeof row.personal_rating === "number" && row.personal_rating >= 3 ? 1.5 : 1) -
      (st === "dropped" ? 1.5 : 0);
    if (weight > 0 && Array.isArray(row.anime?.genres)) {
      for (const g of row.anime.genres) {
        const cleanG = sanitizeActivityText(g, 28);
        if (cleanG) genreWeights.set(cleanG, (genreWeights.get(cleanG) || 0) + weight);
      }
    }
  }

  const countParts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k}=${n}`);
  if (countParts.length) {
    lines.push(`library_counts: ${countParts.join(", ")}`);
  }

  const topGenres = Array.from(genreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([g]) => g);
  if (topGenres.length) {
    lines.push(`library_top_genres: ${topGenres.join(", ")}`);
  }

  // 2. Currently watching + Home pinned tracking
  const homeIds = new Set(homeTracking.map((h) => Number(h.anime_id || 0)).filter(Boolean));
  const watchingRows = userAnime
    .filter((r) => String(r.status || "").toLowerCase() === "watching")
    .sort((a, b) => {
      const aMatch = matchScore(resolveAnimeTitle(a.anime, a.anime_id), queryTokens);
      const bMatch = matchScore(resolveAnimeTitle(b.anime, b.anime_id), queryTokens);
      if (bMatch !== aMatch) return bMatch - aMatch;
      return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
    })
    .slice(0, 8);

  if (watchingRows.length) {
    const formatted = watchingRows.map((r) => {
      const title = resolveAnimeTitle(r.anime, r.anime_id);
      const ep = Number(r.episode_progress || 0);
      const tot = r.total_episodes ?? r.anime?.episodes ?? null;
      const epStr = tot && tot > 0 ? `ep ${ep}/${tot}` : `ep ${ep}`;
      const sStr = Number(r.user_season || 1) > 1 ? ` S${r.user_season}` : "";
      const ratStr = formatRating(r.personal_rating);
      const pinStr = homeIds.has(Number(r.anime_id || 0)) ? ", pinned" : "";
      return `${title}${sStr} (${epStr}${ratStr ? `, ${ratStr}` : ""}${pinStr})`;
    });
    lines.push(`watching: ${formatted.join(" | ")}`);
  } else if (homeTracking.length) {
    const pinned = homeTracking
      .slice(0, 5)
      .map((h) => resolveAnimeTitle(h.anime, h.anime_id));
    lines.push(`home_tracking: ${pinned.join(" | ")}`);
  }

  // 3. Personal ratings, favorites & review notes (from user_anime + user's own community_notes)
  const ratedEntries: Array<{ text: string; score: number }> = [];
  const seenRatedTitles = new Set<string>();

  for (const r of userAnime) {
    const hasRating = typeof r.personal_rating === "number" && r.personal_rating > 0;
    const hasReview = Boolean(sanitizeActivityText(r.review_notes, 80));
    if (!hasRating && !r.is_favorite && !hasReview) continue;
    const title = resolveAnimeTitle(r.anime, r.anime_id);
    const key = title.toLowerCase();
    seenRatedTitles.add(key);
    const bits: string[] = [];
    if (hasRating) bits.push(formatRating(r.personal_rating));
    if (r.is_favorite) bits.push("fav");
    if (r.status) bits.push(String(r.status));
    const review = sanitizeActivityText(r.review_notes, 75);
    const text = `${title} [${bits.join(", ")}]${review ? ` note="${review}"` : ""}`;
    const qBoost = matchScore(`${title} ${review}`, queryTokens);
    const ratingBoost = typeof r.personal_rating === "number" ? r.personal_rating : 0;
    ratedEntries.push({ text, score: qBoost * 4 + (r.is_favorite ? 3 : 0) + ratingBoost });
  }

  for (const n of communityNotes) {
    const title = resolveAnimeTitle(n.anime, n.anime_id);
    const note = sanitizeActivityText(n.note_text, 80);
    const hasRat = typeof n.rating === "number" && n.rating > 0;
    if (!hasRat && !note) continue;
    if (seenRatedTitles.has(title.toLowerCase()) && !note) continue;
    const ratStr = hasRat
      ? n.rating! > 5
        ? `${Number(n.rating!.toFixed(1))}/10`
        : formatRating(n.rating)
      : "note";
    const text = `${title} (${ratStr})${note ? ` "${note}"` : ""}`;
    const qBoost = matchScore(`${title} ${note}`, queryTokens);
    ratedEntries.push({ text, score: qBoost * 4 + (hasRat ? Number(n.rating) : 1) });
  }

  if (ratedEntries.length) {
    ratedEntries.sort((a, b) => b.score - a.score);
    lines.push(`ratings_and_reviews: ${ratedEntries.slice(0, 8).map((e) => e.text).join(" | ")}`);
  }

  // 4. Other library entries (completed / plan_to_watch / on_hold / dropped) for relevance & anti-repeat recs
  const otherRows = userAnime
    .filter((r) => String(r.status || "").toLowerCase() !== "watching")
    .sort((a, b) => {
      const aMatch = matchScore(resolveAnimeTitle(a.anime, a.anime_id), queryTokens);
      const bMatch = matchScore(resolveAnimeTitle(b.anime, b.anime_id), queryTokens);
      if (bMatch !== aMatch) return bMatch - aMatch;
      return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
    })
    .slice(0, 12);
  if (otherRows.length) {
    lines.push(
      `library_other: ${otherRows
        .map((r) => `${resolveAnimeTitle(r.anime, r.anime_id)} (${r.status || "saved"})`)
        .join(", ")}`,
    );
  }

  // 5. User's own comments & thread replies (NEVER other users' comments)
  const commentEntries: Array<{ text: string; score: number }> = [];
  for (const c of animeComments) {
    const body = sanitizeActivityText(c.content, 95);
    if (!body) continue;
    const title = resolveAnimeTitle(c.anime, c.anime_id);
    const qBoost = matchScore(`${title} ${body}`, queryTokens);
    commentEntries.push({ text: `on ${title}: "${body}"`, score: qBoost * 3 + 1 });
  }
  for (const rep of commentReplies) {
    const body = sanitizeActivityText(rep.content, 85);
    if (!body) continue;
    const parentComment = rep.comment_reply_threads?.anime_comments;
    const title = resolveAnimeTitle(parentComment?.anime, parentComment?.anime_id);
    const qBoost = matchScore(`${title} ${body}`, queryTokens);
    commentEntries.push({ text: `reply on ${title}: "${body}"`, score: qBoost * 3 });
  }
  if (commentEntries.length) {
    commentEntries.sort((a, b) => b.score - a.score);
    lines.push(`user_own_comments: ${commentEntries.slice(0, 6).map((c) => c.text).join(" | ")}`);
  }

  // 6. User's own collections
  if (collections.length) {
    const colSummary = collections
      .slice(0, 5)
      .map((col) => {
        const name = sanitizeActivityText(col.name, 40) || "Untitled";
        const vis = col.visibility === "community" ? "shared" : "private";
        const items = (col.collection_anime || [])
          .slice(0, 4)
          .map((ca) => resolveAnimeTitle(ca.anime))
          .filter((t) => t !== "Unknown Anime");
        return items.length ? `${name} (${vis}: ${items.join(", ")})` : `${name} (${vis})`;
      });
    if (colSummary.length) {
      lines.push(`collections: ${colSummary.join(" | ")}`);
    }
  }

  // Fit cleanly within maxChars
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const candidate = line.length > maxChars - used ? `${line.slice(0, Math.max(24, maxChars - used - 1))}…` : line;
    if (used + candidate.length + 1 > maxChars) break;
    out.push(candidate);
    used += candidate.length + 1;
  }
  return out.join("\n");
}
