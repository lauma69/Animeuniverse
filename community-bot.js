// ============================================================================
// COMMUNITY ANIME FINDER BOT — Keyword-Driven Assistant (No Real AI / LLM)
// Priority 1: Community Reviews & Notes  |  Priority 2: AniList Keywords/Tags
// 4 Mascot Moods: sleepy (idle) -> what (click) -> surprised (typing) -> here (found)
// ============================================================================

export const BOT_MASCOT_ASSETS = {
  sleepy: '/assets/aistudio/sleepy_05ef3b19.png',
  what: '/assets/aistudio/what_d40199d3.png',
  surprised: '/assets/aistudio/surprised_c68b6a3f.png',
  here: '/assets/aistudio/here_c80bf7f0.png'
};

const MOOD_META = {
  sleepy: { label: 'Dozing off… zZ', badge: 'SLEEPY', tone: 'muted' },
  what: { label: 'Huh? What vibe today?', badge: 'AWAKE', tone: 'accent' },
  surprised: { label: 'Ooh! Listening closely!', badge: 'SCANNING', tone: 'excited' },
  here: { label: 'Here you go! Found picks!', badge: 'FOUND', tone: 'success' }
};

const QUICK_PROMPTS = [
  'Dark psychological thriller',
  'Cozy fantasy journey',
  'Wholesome school romance',
  'OP dungeon leveling',
  'Emotional tearjerker',
  'Smart mystery detective'
];

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
  'from', 'about', 'into', 'through', 'during', 'before', 'after', 'above', 'below',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does',
  'did', 'will', 'would', 'should', 'could', 'can', 'may', 'might', 'must',
  'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she', 'it', 'they', 'them', 'their',
  'this', 'that', 'these', 'those', 'who', 'what', 'which', 'where', 'when', 'why', 'how',
  'anime', 'show', 'series', 'watch', 'watching', 'watched', 'find', 'suggest', 'suggestion',
  'recommend', 'recommendation', 'looking', 'want', 'need', 'like', 'similar', 'some',
  'something', 'good', 'nice', 'please', 'pls', 'plz', 'give', 'tell', 'get', 'one',
  'main', 'character', 'mc', 'protagonist', 'guy', 'girl', 'boy', 'story', 'plot', 'vibe',
  'vibes', 'mood', 'feel', 'feels', 'really', 'very', 'super', 'most', 'more', 'best', 'top',
  'any', 'just', 'kind', 'type', 'style', 'gets', 'goes', 'makes', 'about', 'with'
]);

const KEYWORD_RULES = [
  {
    triggers: ['action', 'fight', 'fighting', 'battle', 'combat', 'shonen', 'shounen', 'epic', 'hype'],
    genres: ['Action'],
    tags: ['Shounen'],
    related: ['action', 'fight', 'battle', 'combat', 'sakuga', 'hype']
  },
  {
    triggers: ['adventure', 'journey', 'travel', 'quest', 'explore', 'world', 'party'],
    genres: ['Adventure'],
    tags: ['Travel'],
    related: ['adventure', 'journey', 'travel', 'quest', 'party']
  },
  {
    triggers: ['fantasy', 'magic', 'mage', 'wizard', 'elf', 'dragon', 'guild', 'spell', 'medieval'],
    genres: ['Fantasy'],
    tags: ['Magic'],
    related: ['fantasy', 'magic', 'mage', 'elf', 'dragon', 'guild']
  },
  {
    triggers: ['isekai', 'reincarnated', 'reincarnation', 'another world', 'transported', 'summoned', 'portal', 'truck'],
    genres: ['Fantasy', 'Adventure'],
    tags: ['Isekai', 'Reincarnation'],
    related: ['isekai', 'reincarnated', 'reincarnation', 'world', 'summoned']
  },
  {
    triggers: ['overpowered', 'op', 'strongest', 'cheat', 'leveling', 'level', 'dungeon', 'hunter', 'necromancer', 'system'],
    genres: ['Action', 'Fantasy'],
    tags: ['Dungeon', 'Super Power'],
    related: ['overpowered', 'strongest', 'dungeon', 'level', 'hunter', 'system']
  },
  {
    triggers: ['dark', 'gore', 'brutal', 'grim', 'bleak', 'mature', 'seinen', 'revenge', 'betrayal', 'edgy'],
    genres: ['Action', 'Drama', 'Thriller'],
    tags: ['Revenge', 'Tragedy', 'Seinen'],
    related: ['dark', 'brutal', 'revenge', 'betrayal', 'tragic', 'grim', 'seinen']
  },
  {
    triggers: ['psychological', 'mind', 'mindgame', 'mindgames', 'smart', 'genius', 'strategy', 'manipulate', 'twist', 'thriller'],
    genres: ['Psychological', 'Thriller'],
    tags: ['Philosophy', 'Conspiracy'],
    related: ['psychological', 'mind', 'genius', 'strategy', 'twist', 'thriller', 'smart']
  },
  {
    triggers: ['mystery', 'detective', 'crime', 'murder', 'investigate', 'investigation', 'palace', 'poison', 'secret', 'conspiracy'],
    genres: ['Mystery'],
    tags: ['Detective', 'Crime'],
    related: ['mystery', 'detective', 'crime', 'murder', 'poison', 'palace', 'clue']
  },
  {
    triggers: ['romance', 'love', 'romcom', 'couple', 'crush', 'wholesome', 'cute', 'sweet', 'heartwarming', 'dating', 'marriage'],
    genres: ['Romance'],
    tags: ['Heterosexual'],
    related: ['romance', 'love', 'romcom', 'cute', 'wholesome', 'couple', 'sweet']
  },
  {
    triggers: ['sad', 'cry', 'crying', 'emotional', 'tearjerker', 'tragedy', 'heartbreak', 'depressing', 'melancholy', 'drama'],
    genres: ['Drama'],
    tags: ['Tragedy'],
    related: ['sad', 'cry', 'emotional', 'tragedy', 'heartbreak', 'drama', 'tears']
  },
  {
    triggers: ['comedy', 'funny', 'hilarious', 'laugh', 'parody', 'gag', 'absurd', 'chaotic'],
    genres: ['Comedy'],
    tags: ['Parody', 'Slapstick'],
    related: ['comedy', 'funny', 'hilarious', 'laugh', 'parody', 'chaotic']
  },
  {
    triggers: ['cozy', 'chill', 'relaxing', 'healing', 'peaceful', 'calm', 'slice', 'comfort', 'iyashikei', 'camp', 'camping', 'slow'],
    genres: ['Slice of Life'],
    tags: ['Iyashikei'],
    related: ['cozy', 'chill', 'relaxing', 'healing', 'peaceful', 'slice', 'comfort', 'warm']
  },
  {
    triggers: ['scifi', 'sci-fi', 'space', 'cyberpunk', 'future', 'futuristic', 'dystopian', 'alien', 'ai', 'android', 'robot'],
    genres: ['Sci-Fi'],
    tags: ['Cyberpunk', 'Space'],
    related: ['sci-fi', 'space', 'cyberpunk', 'future', 'dystopian', 'alien', 'android']
  },
  {
    triggers: ['mecha', 'mech', 'gundam', 'giant robot', 'pilot', 'eva'],
    genres: ['Mecha', 'Sci-Fi'],
    tags: ['Real Robot', 'Super Robot'],
    related: ['mecha', 'mech', 'robot', 'pilot', 'gundam']
  },
  {
    triggers: ['horror', 'scary', 'creepy', 'ghost', 'curse', 'cursed', 'monster', 'supernatural', 'occult', 'paranormal'],
    genres: ['Horror', 'Supernatural'],
    tags: ['Ghost', 'Youkai'],
    related: ['horror', 'scary', 'ghost', 'curse', 'monster', 'supernatural', 'occult']
  },
  {
    triggers: ['sports', 'sport', 'basketball', 'volleyball', 'football', 'soccer', 'boxing', 'tennis', 'baseball', 'running', 'tournament'],
    genres: ['Sports'],
    tags: ['Tournament'],
    related: ['sports', 'volleyball', 'basketball', 'soccer', 'boxing', 'tournament', 'team']
  },
  {
    triggers: ['music', 'band', 'rock', 'guitar', 'piano', 'idol', 'singing', 'concert', 'jazz', 'orchestra'],
    genres: ['Music'],
    tags: ['Band', 'Idol'],
    related: ['music', 'band', 'rock', 'guitar', 'piano', 'idol', 'song']
  },
  {
    triggers: ['school', 'highschool', 'academy', 'college', 'student', 'club', 'classroom', 'delinquent'],
    genres: ['Slice of Life', 'Comedy'],
    tags: ['School', 'School Club'],
    related: ['school', 'academy', 'student', 'club', 'classroom', 'high school']
  },
  {
    triggers: ['time', 'timetravel', 'loop', 'timeloop', 'rewind', 'past', 'future', 'regression'],
    genres: ['Sci-Fi', 'Thriller'],
    tags: ['Time Manipulation'],
    related: ['time', 'loop', 'rewind', 'past', 'regression', 'timeline']
  },
  {
    triggers: ['samurai', 'ninja', 'shinobi', 'sword', 'katana', 'historical', 'edo', 'war', 'military', 'kingdom'],
    genres: ['Action', 'Drama'],
    tags: ['Swordplay', 'Historical', 'Military'],
    related: ['samurai', 'ninja', 'sword', 'historical', 'war', 'military', 'kingdom']
  },
  {
    triggers: ['food', 'cooking', 'chef', 'restaurant', 'baking', 'ramen', 'cafe', 'coffee'],
    genres: ['Slice of Life', 'Comedy'],
    tags: ['Food'],
    related: ['food', 'cooking', 'chef', 'restaurant', 'cafe', 'ramen']
  },
  {
    triggers: ['vampire', 'demon', 'demons', 'angel', 'devil', 'undead', 'zombie', 'apocalypse', 'survival'],
    genres: ['Action', 'Supernatural'],
    tags: ['Demons', 'Vampire', 'Survival'],
    related: ['vampire', 'demon', 'zombie', 'apocalypse', 'survival', 'undead']
  },
  {
    triggers: ['martial', 'kungfu', 'cultivation', 'donghua', 'murim', 'immortal', 'sect'],
    genres: ['Action', 'Fantasy'],
    tags: ['Martial Arts', 'Cultivation'],
    related: ['martial', 'cultivation', 'donghua', 'sect', 'immortal', 'murim']
  }
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanSynopsis(raw, maxChars = 155) {
  if (!raw) return '';
  let text = String(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/\(Source:[^)]+\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const lastPeriod = slice.lastIndexOf('.');
  if (lastPeriod > maxChars * 0.55) return slice.slice(0, lastPeriod + 1).trim();
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

function parseUserPrompt(rawInput) {
  const lower = String(rawInput || '').toLowerCase().trim();
  const rawTokens = lower
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const tokens = Array.from(new Set(rawTokens));
  const matchedGenres = new Set();
  const matchedTags = new Set();
  const expandedKeywords = new Set(tokens);

  for (const rule of KEYWORD_RULES) {
    const hit = rule.triggers.some((trigger) => {
      if (trigger.includes(' ')) return lower.includes(trigger);
      return tokens.includes(trigger) || tokens.some((tok) => tok.length >= 4 && (tok.startsWith(trigger) || trigger.startsWith(tok)));
    });
    if (hit) {
      rule.genres.forEach((g) => matchedGenres.add(g));
      rule.tags.forEach((t) => matchedTags.add(t));
      rule.related.forEach((w) => expandedKeywords.add(w));
    }
  }

  return {
    raw: String(rawInput || '').trim(),
    lower,
    tokens,
    matchedGenres: Array.from(matchedGenres),
    matchedTags: Array.from(matchedTags),
    expandedKeywords: Array.from(expandedKeywords)
  };
}

async function postAniListGraphQL(query, variables) {
  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ query, variables })
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data || null;
  } catch {
    return null;
  }
}

function normalizeAniListMedia(m) {
  if (!m || !Number(m.id)) return null;
  const title =
    (m.title?.english && m.title.english !== 'null' ? m.title.english : null) ||
    (m.title?.romaji && m.title.romaji !== 'null' ? m.title.romaji : null) ||
    m.title?.native ||
    `Anime #${m.id}`;
  const cover = m.coverImage?.large || m.coverImage?.extraLarge || '';
  const genres = Array.isArray(m.genres) ? m.genres.filter(Boolean) : [];
  const tags = Array.isArray(m.tags) ? m.tags.map((t) => t?.name).filter(Boolean) : [];
  return {
    id: Number(m.id),
    title,
    cover,
    description: m.description || '',
    genres,
    tags,
    averageScore: typeof m.averageScore === 'number' && m.averageScore > 0 ? m.averageScore : null,
    episodes: typeof m.episodes === 'number' && m.episodes > 0 ? m.episodes : null,
    year: typeof m.seasonYear === 'number' && m.seasonYear > 0 ? m.seasonYear : null
  };
}

async function fetchAniListByIds(ids) {
  const uniqueIds = Array.from(new Set(ids.map((n) => Number(n)).filter((n) => n > 0))).slice(0, 20);
  if (!uniqueIds.length) return new Map();
  const gql = `query($ids:[Int]){
    Page(page:1,perPage:20){
      media(type:ANIME,id_in:$ids,isAdult:false){
        id title{english romaji native} coverImage{large extraLarge}
        description(asHtml:false) genres tags{name} averageScore episodes seasonYear
      }
    }
  }`;
  const data = await postAniListGraphQL(gql, { ids: uniqueIds });
  const list = data?.Page?.media || [];
  const map = new Map();
  for (const raw of list) {
    const item = normalizeAniListMedia(raw);
    if (item) map.set(item.id, item);
  }
  return map;
}

async function searchAniListCandidates(parsed) {
  const results = new Map();

  // 1) Matched genres + tags
  if (parsed.matchedGenres.length || parsed.matchedTags.length) {
    const gql = `query($genres:[String],$tags:[String]){
      Page(page:1,perPage:18){
        media(type:ANIME,genre_in:$genres,tag_in:$tags,isAdult:false,sort:[SCORE_DESC,POPULARITY_DESC]){
          id title{english romaji native} coverImage{large extraLarge}
          description(asHtml:false) genres tags{name} averageScore episodes seasonYear
        }
      }
    }`;
    const vars = {};
    if (parsed.matchedGenres.length) vars.genres = parsed.matchedGenres.slice(0, 3);
    if (parsed.matchedTags.length) vars.tags = parsed.matchedTags.slice(0, 4);
    const data = await postAniListGraphQL(gql, vars);
    for (const raw of data?.Page?.media || []) {
      const item = normalizeAniListMedia(raw);
      if (item && !results.has(item.id)) results.set(item.id, item);
    }

    // If strict genre+tag intersection returned few items, broaden to genres only
    if (results.size < 4 && parsed.matchedGenres.length && parsed.matchedTags.length) {
      const broadData = await postAniListGraphQL(gql, { genres: parsed.matchedGenres.slice(0, 3) });
      for (const raw of broadData?.Page?.media || []) {
        const item = normalizeAniListMedia(raw);
        if (item && !results.has(item.id)) results.set(item.id, item);
      }
    }
  }

  // 2) Direct AniList keyword search
  const searchTerm = parsed.tokens.slice(0, 3).join(' ') || parsed.raw;
  if (searchTerm) {
    const gql = `query($search:String){
      Page(page:1,perPage:14){
        media(type:ANIME,search:$search,isAdult:false,sort:[SEARCH_MATCH,POPULARITY_DESC]){
          id title{english romaji native} coverImage{large extraLarge}
          description(asHtml:false) genres tags{name} averageScore episodes seasonYear
        }
      }
    }`;
    const data = await postAniListGraphQL(gql, { search: searchTerm });
    for (const raw of data?.Page?.media || []) {
      const item = normalizeAniListMedia(raw);
      if (item && !results.has(item.id)) results.set(item.id, item);
    }
  }

  // 3) Secondary single keyword search if still low
  if (results.size < 4 && parsed.tokens.length > 1) {
    const strongest = [...parsed.tokens].sort((a, b) => b.length - a.length)[0];
    if (strongest) {
      const gql = `query($search:String){
        Page(page:1,perPage:10){
          media(type:ANIME,search:$search,isAdult:false,sort:[POPULARITY_DESC]){
            id title{english romaji native} coverImage{large extraLarge}
            description(asHtml:false) genres tags{name} averageScore episodes seasonYear
          }
        }
      }`;
      const data = await postAniListGraphQL(gql, { search: strongest });
      for (const raw of data?.Page?.media || []) {
        const item = normalizeAniListMedia(raw);
        if (item && !results.has(item.id)) results.set(item.id, item);
      }
    }
  }

  return Array.from(results.values());
}

export async function findAnimeByKeywords(userQuery, communityReviews = []) {
  const parsed = parseUserPrompt(userQuery);
  if (!parsed.raw) {
    return {
      suggestions: [],
      matchedKeywords: [],
      communityMatchCount: 0,
      anilistMatchCount: 0
    };
  }

  // =====================================================================
  // PRIORITY 1: Scan Community Reviews, Notes, Titles & Genres first
  // =====================================================================
  const grouped = new Map();
  for (const rev of Array.isArray(communityReviews) ? communityReviews : []) {
    const aid = Number(rev?.anime_id ?? rev?.animeId ?? 0);
    if (aid <= 0) continue;
    if (!grouped.has(aid)) grouped.set(aid, []);
    grouped.get(aid).push(rev);
  }

  const communityCandidates = [];
  for (const [animeId, revs] of grouped.entries()) {
    let score = 0;
    const hitKeywords = new Set();
    let bestQuote = null;
    let bestQuoteAuthor = null;
    let bestQuoteHits = -1;

    const first = revs[0];
    const title = String(first.anime_title || first.animeTitle || `Anime #${animeId}`);
    const titleLower = title.toLowerCase();
    const cover = String(first.anime_cover_image || first.animeCoverImage || '');
    const genresSet = new Set();

    revs.forEach((r) => {
      if (Array.isArray(r.genres)) r.genres.forEach((g) => g && genresSet.add(String(g)));
    });
    const genres = Array.from(genresSet);
    const genresLower = genres.join(' ').toLowerCase();

    // Direct phrase hit on title
    if (parsed.lower.length >= 3 && titleLower.includes(parsed.lower)) {
      score += 42;
      hitKeywords.add(parsed.raw);
    }

    for (const tok of parsed.tokens) {
      if (titleLower.includes(tok)) {
        score += 24;
        hitKeywords.add(tok);
      }
      if (genresLower.includes(tok)) {
        score += 14;
        hitKeywords.add(tok);
      }
    }

    for (const g of parsed.matchedGenres) {
      if (genres.some((rg) => rg.toLowerCase() === g.toLowerCase())) {
        score += 18;
        hitKeywords.add(g);
      }
    }

    // Score each community review note
    for (const rev of revs) {
      const note = String(rev.review_notes || rev.reviewNotes || '').trim();
      if (!note) continue;
      const noteLower = note.toLowerCase();
      let noteScore = 0;

      if (parsed.lower.length >= 4 && noteLower.includes(parsed.lower)) {
        noteScore += 32;
        hitKeywords.add(parsed.raw);
      }
      for (const tok of parsed.tokens) {
        if (noteLower.includes(tok)) {
          noteScore += 18;
          hitKeywords.add(tok);
        }
      }
      for (const kw of parsed.expandedKeywords) {
        if (!parsed.tokens.includes(kw) && noteLower.includes(kw)) {
          noteScore += 9;
          hitKeywords.add(kw);
        }
      }

      if (noteScore > 0) {
        score += noteScore + Math.min(Number(rev.likes_count ?? rev.likesCount ?? 0), 8) * 1.2;
        if (noteScore > bestQuoteHits) {
          bestQuoteHits = noteScore;
          bestQuote = cleanSynopsis(note, 118);
          bestQuoteAuthor = String(rev.username || 'Member');
        }
      }
    }

    if (score > 0) {
      const ratings = revs
        .map((r) => Number(r.rating))
        .filter((v) => Number.isFinite(v) && v > 0);
      const avgRating10 = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
      const avgStars = avgRating10 ? Number(((avgRating10 / 2)).toFixed(1)) : null;
      if (avgRating10) score += avgRating10 * 0.6;
      score += Math.min(revs.length, 5) * 2.5;

      communityCandidates.push({
        animeId,
        title,
        cover,
        genres,
        score,
        matchedKeywords: Array.from(hitKeywords).slice(0, 4),
        bestQuote,
        bestQuoteAuthor,
        avgStars
      });
    }
  }

  communityCandidates.sort((a, b) => b.score - a.score);
  const topCommunity = communityCandidates.slice(0, 4);

  // Enrich Community picks with AniList synopsis/genres + search AniList Priority 2 in parallel
  const [enrichedMap, anilistRaw] = await Promise.all([
    fetchAniListByIds(topCommunity.map((c) => c.animeId)),
    searchAniListCandidates(parsed)
  ]);

  const communitySuggestions = topCommunity.map((c) => {
    const meta = enrichedMap.get(c.animeId);
    const summary =
      cleanSynopsis(meta?.description || '', 155) ||
      c.bestQuote ||
      `Loved by the Anime Universe community for ${c.matchedKeywords.join(', ') || 'its standout vibe'}.`;
    return {
      animeId: c.animeId,
      title: meta?.title || c.title,
      coverImage: meta?.cover || c.cover,
      summary,
      genres: (meta?.genres?.length ? meta.genres : c.genres).slice(0, 3),
      scoreLabel: c.avgStars
        ? `★ ${c.avgStars.toFixed(1)} Community`
        : meta?.averageScore
          ? `${meta.averageScore}% AniList`
          : 'Community Pick',
      episodes: meta?.episodes || null,
      year: meta?.year || null,
      source: 'community',
      matchedKeywords: c.matchedKeywords.length ? c.matchedKeywords : parsed.tokens.slice(0, 3),
      communityQuote: c.bestQuote,
      communityAuthor: c.bestQuoteAuthor
    };
  });

  // =====================================================================
  // PRIORITY 2: Score AniList Candidates by Title, Tags, Genres & Synopsis
  // =====================================================================
  const seenIds = new Set(communitySuggestions.map((s) => s.animeId));
  const scoredAniList = [];

  for (const media of anilistRaw) {
    if (seenIds.has(media.id)) continue;
    let score = 0;
    const hitKeywords = new Set();

    const titleLower = media.title.toLowerCase();
    const descLower = cleanSynopsis(media.description, 600).toLowerCase();
    const genresLower = media.genres.map((g) => g.toLowerCase());
    const tagsLower = media.tags.map((t) => t.toLowerCase());

    if (parsed.lower.length >= 3 && titleLower.includes(parsed.lower)) {
      score += 36;
      hitKeywords.add(parsed.raw);
    }

    for (const g of parsed.matchedGenres) {
      if (genresLower.includes(g.toLowerCase())) {
        score += 20;
        hitKeywords.add(g);
      }
    }

    for (const t of parsed.matchedTags) {
      if (tagsLower.some((mt) => mt === t.toLowerCase() || mt.includes(t.toLowerCase()))) {
        score += 22;
        hitKeywords.add(t);
      }
    }

    for (const tok of parsed.tokens) {
      if (titleLower.includes(tok)) {
        score += 20;
        hitKeywords.add(tok);
      }
      if (tagsLower.some((mt) => mt.includes(tok))) {
        score += 16;
        hitKeywords.add(tok);
      }
      if (genresLower.some((mg) => mg.includes(tok))) {
        score += 14;
        hitKeywords.add(tok);
      }
      if (descLower.includes(tok)) {
        score += 9;
        hitKeywords.add(tok);
      }
    }

    for (const kw of parsed.expandedKeywords) {
      if (!parsed.tokens.includes(kw) && descLower.includes(kw)) {
        score += 5;
        hitKeywords.add(kw);
      }
    }

    if (media.averageScore) score += media.averageScore * 0.08;
    if (score > 0 || anilistRaw.length <= 6) {
      scoredAniList.push({
        media,
        score,
        matchedKeywords: Array.from(hitKeywords).slice(0, 4)
      });
    }
  }

  scoredAniList.sort((a, b) => b.score - a.score);
  const anilistSlots = Math.max(2, 6 - communitySuggestions.length);
  const anilistSuggestions = scoredAniList.slice(0, anilistSlots).map(({ media, matchedKeywords }) => {
    const revGroup = grouped.get(media.id);
    const ratings = (revGroup || []).map((r) => Number(r.rating)).filter((v) => Number.isFinite(v) && v > 0);
    const avgStars = ratings.length ? Number((ratings.reduce((a, b) => a + b, 0) / ratings.length / 2).toFixed(1)) : null;
    const summary =
      cleanSynopsis(media.description, 155) ||
      `Matched on AniList via ${media.genres.slice(0, 2).join(' · ') || 'your keywords'}.`;

    return {
      animeId: media.id,
      title: media.title,
      coverImage: media.cover,
      summary,
      genres: media.genres.slice(0, 3),
      scoreLabel: avgStars
        ? `★ ${avgStars.toFixed(1)} Community`
        : media.averageScore
          ? `${media.averageScore}% AniList`
          : 'AniList Match',
      episodes: media.episodes,
      year: media.year,
      source: 'anilist',
      matchedKeywords: matchedKeywords.length ? matchedKeywords : media.genres.slice(0, 3),
      communityQuote: null,
      communityAuthor: null
    };
  });

  const combined = [...communitySuggestions, ...anilistSuggestions].slice(0, 6);
  const topKeywords = Array.from(
    new Set([
      ...parsed.matchedGenres,
      ...parsed.matchedTags,
      ...parsed.tokens
    ])
  ).slice(0, 5);

  return {
    suggestions: combined,
    matchedKeywords: topKeywords,
    communityMatchCount: communitySuggestions.length,
    anilistMatchCount: anilistSuggestions.length
  };
}

// ============================================================================
// EPHEMERAL CHAT SESSION STATE (Cleared on close or app exit)
// ============================================================================
function createFreshMessages() {
  return [
    {
      id: `welcome_${Date.now()}`,
      isUser: false,
      mood: 'what',
      text: "Describe any anime vibe, plot, or genre — I'll check Community reviews first, then AniList.",
      suggestions: []
    }
  ];
}

const botSession = {
  isOpen: false,
  mood: 'what',
  isSearching: false,
  draft: '',
  idleTimer: null,
  onSelectAnime: null,
  getCommunityReviews: null,
  messages: createFreshMessages()
};

function clearPreviousBotChat() {
  botSession.messages = createFreshMessages();
  botSession.draft = '';
  botSession.isSearching = false;
  botSession.mood = 'what';
}

// Automatically clear previous chat when app/tab is closed or hidden
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    clearPreviousBotChat();
    if (botSession.isOpen) closeCommunityBotModal();
  });
  window.addEventListener('beforeunload', () => {
    clearPreviousBotChat();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearPreviousBotChat();
      if (botSession.isOpen) closeCommunityBotModal();
    }
  });
}

export function renderCommunityBotFabHtml() {
  return `
    <button
      type="button"
      id="btn-community-ai-bot"
      class="comm-bot-fab"
      aria-label="Open Community Anime Finder Bot"
      title="Tap to wake Anime Scout"
    >
      <span class="comm-bot-zzz comm-bot-zzz-1" aria-hidden="true">z</span>
      <span class="comm-bot-zzz comm-bot-zzz-2" aria-hidden="true">Z</span>
      <span class="comm-bot-fab-aura" aria-hidden="true"></span>
      <span class="comm-bot-fab-avatar">
        <img
          id="comm-bot-fab-img"
          src="${BOT_MASCOT_ASSETS.sleepy}"
          alt="Sleepy Anime Finder Bot"
          draggable="false"
        />
      </span>
      <span class="comm-bot-fab-pill">FIND ANIME</span>
    </button>
  `;
}

function setBotMood(nextMood, { resetIdle = true } = {}) {
  botSession.mood = nextMood;
  if (botSession.idleTimer) {
    clearTimeout(botSession.idleTimer);
    botSession.idleTimer = null;
  }

  const img = document.getElementById('comm-bot-side-img');
  const sideStage = document.getElementById('comm-bot-side-mascot');

  if (img) {
    const targetSrc = BOT_MASCOT_ASSETS[nextMood] || BOT_MASCOT_ASSETS.what;
    if (!img.getAttribute('src')?.endsWith(targetSrc)) {
      img.src = targetSrc;
    }
    img.classList.remove('comm-bot-mood-pop');
    void img.offsetWidth;
    img.classList.add('comm-bot-mood-pop');
  }

  if (sideStage) {
    sideStage.setAttribute('data-mood', nextMood);
  }

  // Gently fall back to sleepy after 18s of inactivity when not typing/searching
  if (resetIdle && botSession.isOpen && nextMood !== 'sleepy' && !botSession.isSearching && !botSession.draft.trim()) {
    botSession.idleTimer = setTimeout(() => {
      if (botSession.isOpen && !botSession.isSearching && !botSession.draft.trim()) {
        setBotMood('sleepy', { resetIdle: false });
      }
    }, 18000);
  }
}

function formatBotScorePill(item) {
  if (item.scoreLabel) {
    const clean = String(item.scoreLabel)
      .replace(/★/g, '')
      .replace(/Community/gi, '/5')
      .replace(/AniList/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean && clean !== 'Pick' && clean !== 'Match') return `★ ${clean}`;
  }
  return '';
}

function renderMessageHtml(msg, isLastResultGroup = false) {
  if (msg.isUser) {
    return `
      <div class="comm-bot-msg comm-bot-msg-user">
        <div class="comm-bot-bubble-user">${escapeHtml(msg.text)}</div>
      </div>
    `;
  }

  const cardsHtml = msg.suggestions?.length
    ? `<div class="comm-bot-results-list">
        ${msg.suggestions
          .map((item) => {
            const isCommunity = item.source === 'community';
            const scoreBadge = formatBotScorePill(item);
            const episodesLabel = item.episodes ? `${item.episodes} Eps` : 'Ongoing';
            const metaBits = [];
            if (item.year) metaBits.push(String(item.year));
            if (item.genres?.length) metaBits.push(item.genres.slice(0, 3).join(' • '));

            return `
              <button
                type="button"
                class="comm-bot-anime-card ${isCommunity ? 'is-community' : 'is-anilist'}"
                data-bot-anime-id="${item.animeId}"
              >
                <div class="comm-bot-anime-cover-wrap">
                  ${
                    item.coverImage
                      ? `<img src="${escapeHtml(item.coverImage)}" alt="${escapeHtml(item.title)}" loading="lazy" />`
                      : `<div class="comm-bot-anime-cover-fallback">★</div>`
                  }
                </div>
                <div class="comm-bot-anime-body">
                  <div class="comm-bot-anime-badges">
                    <span class="comm-bot-source-pill ${isCommunity ? 'is-community' : 'is-anilist'}">
                      ${isCommunity ? '★ Community' : 'AniList'}
                    </span>
                    ${scoreBadge ? `<span class="comm-bot-score-pill">${escapeHtml(scoreBadge)}</span>` : ''}
                    <span class="comm-bot-ep-pill">▶ ${escapeHtml(episodesLabel)}</span>
                  </div>
                  <div class="comm-bot-anime-title">${escapeHtml(item.title)}</div>
                  ${metaBits.length ? `<div class="comm-bot-anime-meta">${escapeHtml(metaBits.join(' • '))}</div>` : ''}
                  <p class="comm-bot-anime-summary">${escapeHtml(item.summary)}</p>
                  ${
                    item.communityQuote
                      ? `<div class="comm-bot-quote-box">
                          <span class="comm-bot-quote-author">@${escapeHtml(item.communityAuthor || 'Member')}:</span>
                          “${escapeHtml(item.communityQuote)}”
                        </div>`
                      : ''
                  }
                </div>
              </button>
            `;
          })
          .join('')}
      </div>`
    : '';

  return `
    <div class="comm-bot-msg comm-bot-msg-bot" ${isLastResultGroup ? 'data-bot-latest-results="1"' : ''}>
      <div class="comm-bot-msg-col">
        <div class="comm-bot-bubble-bot">
          <div class="comm-bot-bubble-text">${escapeHtml(msg.text)}</div>
        </div>
        ${cardsHtml}
      </div>
    </div>
  `;
}

function renderSearchingRowHtml() {
  if (!botSession.isSearching) return '';
  return `
    <div class="comm-bot-msg comm-bot-msg-bot" id="comm-bot-searching-row">
      <div class="comm-bot-bubble-bot comm-bot-searching-bubble" aria-label="Searching">
        <span class="comm-bot-typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>
      </div>
    </div>
  `;
}

function syncBotMessagesDom() {
  const listEl = document.getElementById('comm-bot-messages-list');
  if (!listEl) return;
  const lastIdx = botSession.messages.length - 1;
  listEl.innerHTML =
    botSession.messages
      .map((m, idx) => renderMessageHtml(m, idx === lastIdx && !m.isUser && m.suggestions?.length > 0))
      .join('') + renderSearchingRowHtml();

  listEl.querySelectorAll('[data-bot-anime-id]').forEach((btn) => {
    btn.onclick = () => {
      const aid = Number(btn.getAttribute('data-bot-anime-id') || 0);
      if (aid > 0) {
        closeCommunityBotModal();
        if (typeof botSession.onSelectAnime === 'function') {
          botSession.onSelectAnime(aid);
        }
      }
    };
  });

  requestAnimationFrame(() => {
    const latestResultsEl = listEl.querySelector('[data-bot-latest-results="1"]');
    if (latestResultsEl && !botSession.isSearching) {
      // Align the latest bot reply + first anime template card cleanly into full view without needing manual scroll
      latestResultsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      listEl.scrollTop = listEl.scrollHeight;
    }
  });
}

async function submitBotQuery(rawText) {
  const query = String(rawText || '').trim();
  if (!query || botSession.isSearching) return;

  const input = document.getElementById('comm-bot-input');
  const sendBtn = document.getElementById('comm-bot-send-btn');

  botSession.draft = '';
  if (input) {
    input.value = '';
    input.blur();
  }
  if (sendBtn) sendBtn.disabled = true;

  botSession.messages.push({
    id: `u_${Date.now()}`,
    isUser: true,
    mood: 'surprised',
    text: query,
    suggestions: []
  });

  botSession.isSearching = true;
  setBotMood('surprised', { resetIdle: false });
  syncBotMessagesDom();

  const reviews = typeof botSession.getCommunityReviews === 'function'
    ? botSession.getCommunityReviews()
    : [];

  let result;
  try {
    result = await findAnimeByKeywords(query, reviews);
  } catch {
    result = { suggestions: [], matchedKeywords: [], communityMatchCount: 0, anilistMatchCount: 0 };
  }

  botSession.isSearching = false;

  if (result.suggestions.length > 0) {
    const replyText =
      result.communityMatchCount > 0 && result.anilistMatchCount > 0
        ? `Found ${result.communityMatchCount} Community pick${result.communityMatchCount > 1 ? 's' : ''} & ${result.anilistMatchCount} AniList match${result.anilistMatchCount > 1 ? 'es' : ''}:`
        : result.communityMatchCount > 0
          ? `Top Community match${result.communityMatchCount > 1 ? 'es' : ''} for you:`
          : `Top AniList match${result.anilistMatchCount > 1 ? 'es' : ''} for you:`;

    botSession.messages.push({
      id: `b_${Date.now()}`,
      isUser: false,
      mood: 'here',
      text: replyText,
      suggestions: result.suggestions
    });
    setBotMood('here', { resetIdle: true });
  } else {
    botSession.messages.push({
      id: `b_${Date.now()}`,
      isUser: false,
      mood: 'what',
      text: `No exact match for "${query}". Try another genre, theme, or title keyword.`,
      suggestions: []
    });
    setBotMood('what', { resetIdle: true });
  }

  syncBotMessagesDom();
}

function handleEscapeKey(e) {
  if (e.key === 'Escape' && botSession.isOpen) {
    closeCommunityBotModal();
  }
}

export function closeCommunityBotModal() {
  botSession.isOpen = false;
  if (botSession.idleTimer) {
    clearTimeout(botSession.idleTimer);
    botSession.idleTimer = null;
  }
  // Always clear previous chat when closing
  clearPreviousBotChat();
  document.removeEventListener('keydown', handleEscapeKey);
  const existing = document.getElementById('comm-bot-modal-root');
  if (existing) existing.remove();
  const fabImg = document.getElementById('comm-bot-fab-img');
  const fabBtn = document.getElementById('btn-community-ai-bot');
  if (fabImg) fabImg.src = BOT_MASCOT_ASSETS.sleepy;
  if (fabBtn) fabBtn.classList.remove('is-waking');
}

export function isCommunityBotModalOpen() {
  return botSession.isOpen;
}

export function openCommunityBotModal({ getCommunityReviews, onSelectAnime } = {}) {
  botSession.getCommunityReviews = getCommunityReviews || (() => []);
  botSession.onSelectAnime = onSelectAnime || null;
  clearPreviousBotChat();
  botSession.isOpen = true;
  botSession.mood = 'what';

  const existing = document.getElementById('comm-bot-modal-root');
  if (existing) existing.remove();

  const root = document.createElement('div');
  root.id = 'comm-bot-modal-root';
  root.className = 'comm-bot-backdrop';
  root.innerHTML = `
    <div class="comm-bot-sheet" role="dialog" aria-modal="true" aria-label="Anime Scout">
      <div class="comm-bot-orb comm-bot-orb-1" aria-hidden="true"></div>
      <div class="comm-bot-orb comm-bot-orb-2" aria-hidden="true"></div>

      <header class="comm-bot-header comm-bot-header-slim">
        <h2 class="serif-heading comm-bot-title">Anime <em>Scout</em></h2>
        <div class="comm-bot-header-actions">
          <button type="button" class="comm-bot-close-btn" id="comm-bot-reset-btn" aria-label="Reset chat" title="Reset chat">↻</button>
          <button type="button" class="comm-bot-close-btn" id="comm-bot-close-btn" aria-label="Close Anime Scout">✕</button>
        </div>
      </header>

      <div class="comm-bot-stage-wrap">
        <div class="comm-bot-messages" id="comm-bot-messages-list"></div>

        <div class="comm-bot-side-mascot" id="comm-bot-side-mascot" data-mood="what" aria-hidden="true">
          <div class="comm-bot-side-ring"></div>
          <img
            id="comm-bot-side-img"
            src="${BOT_MASCOT_ASSETS.what}"
            alt=""
            class="comm-bot-mood-pop"
            draggable="false"
          />
          <span class="comm-bot-stage-zzz">zZ</span>
        </div>
      </div>

      <form class="comm-bot-composer" id="comm-bot-form" autocomplete="off">
        <input
          type="text"
          id="comm-bot-input"
          class="comm-bot-input"
          placeholder="Describe anime…"
          maxlength="240"
        />
        <button type="submit" class="comm-bot-send-btn" id="comm-bot-send-btn" disabled aria-label="Find anime">
          <span>Find</span>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4 20-7Z"/></svg>
        </button>
      </form>
    </div>
  `;

  document.body.appendChild(root);
  document.addEventListener('keydown', handleEscapeKey);
  syncBotMessagesDom();
  setBotMood('what', { resetIdle: true });

  root.addEventListener('click', (e) => {
    if (e.target === root) closeCommunityBotModal();
  });

  const closeBtn = document.getElementById('comm-bot-close-btn');
  if (closeBtn) closeBtn.onclick = () => closeCommunityBotModal();

  const resetBtn = document.getElementById('comm-bot-reset-btn');
  if (resetBtn) {
    resetBtn.onclick = () => {
      clearPreviousBotChat();
      const inp = document.getElementById('comm-bot-input');
      const sBtn = document.getElementById('comm-bot-send-btn');
      if (inp) inp.value = '';
      if (sBtn) sBtn.disabled = true;
      setBotMood('what', { resetIdle: true });
      syncBotMessagesDom();
    };
  }

  const input = document.getElementById('comm-bot-input');
  const sendBtn = document.getElementById('comm-bot-send-btn');
  const form = document.getElementById('comm-bot-form');

  if (input) {
    input.addEventListener('input', () => {
      botSession.draft = input.value;
      const hasText = botSession.draft.trim().length > 0;
      if (sendBtn) sendBtn.disabled = !hasText || botSession.isSearching;
      if (!botSession.isSearching) {
        if (hasText) {
          if (botSession.mood !== 'surprised') {
            setBotMood('surprised', { resetIdle: false });
          }
        } else if (botSession.mood === 'surprised') {
          setBotMood('what', { resetIdle: true });
        }
      }
    });
  }

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      submitBotQuery(input ? input.value : botSession.draft);
    });
  }
}

export function bindCommunityBotFab({ getCommunityReviews, onSelectAnime } = {}) {
  const fabBtn = document.getElementById('btn-community-ai-bot');
  if (!fabBtn) return;
  fabBtn.onclick = (e) => {
    e.stopPropagation();
    const fabImg = document.getElementById('comm-bot-fab-img');
    if (fabImg) fabImg.src = BOT_MASCOT_ASSETS.what;
    fabBtn.classList.add('is-waking');
    setTimeout(() => {
      openCommunityBotModal({ getCommunityReviews, onSelectAnime });
    }, 150);
  };
}
