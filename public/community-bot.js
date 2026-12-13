// ============================================================================
// COMMUNITY ANIME SCOUT BOT — Smart Local NLP & Keyword Engine (No Real AI/LLM)
// Priority 1: Community Reviews & Notes  |  Priority 2: AniList Tags/Recs/Search
// 4 Mascot Moods: sleepy (idle) -> what (click) -> surprised (typing) -> here (found)
// ============================================================================

export const BOT_MASCOT_ASSETS = {
  sleepy: '/assets/aistudio/sleepy_05ef3b19.png',
  what: '/assets/aistudio/what_d40199d3.png',
  surprised: '/assets/aistudio/surprised_c68b6a3f.png',
  here: '/assets/aistudio/here_c80bf7f0.png'
};

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
  'from', 'about', 'into', 'through', 'during', 'before', 'after', 'above', 'below', 'as',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does',
  'did', 'will', 'would', 'should', 'could', 'can', 'may', 'might', 'must', 'am',
  'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she', 'it', 'they', 'them', 'their',
  'this', 'that', 'these', 'those', 'who', 'what', 'which', 'where', 'when', 'why', 'how',
  'anime', 'animes', 'show', 'shows', 'series', 'watch', 'watching', 'watched', 'find',
  'suggest', 'suggestion', 'suggestions', 'recommend', 'recommendation', 'recommendations',
  'looking', 'want', 'wanna', 'need', 'give', 'tell', 'get', 'got', 'one', 'ones',
  'please', 'pls', 'plz', 'some', 'something', 'anything', 'good', 'nice', 'great',
  'really', 'very', 'super', 'most', 'any', 'just', 'kind', 'type', 'style', 'vibe',
  'vibes', 'mood', 'feel', 'feels', 'feeling', 'story', 'plot', 'main', 'character',
  'characters', 'mc', 'protagonist', 'guy', 'girl', 'boy', 'man', 'woman', 'person',
  'gets', 'goes', 'makes', 'where', 'with', 'there', 'here', 'also', 'too', 'much',
  'many', 'lot', 'lots', 'bit', 'little', 'pretty', 'quite', 'only', 'even', 'still'
]);

const GREETING_WORDS = new Set([
  'hi', 'hello', 'hey', 'heyy', 'heyyy', 'yo', 'sup', 'wassup', 'hola', 'greetings',
  'namaste', 'konnichiwa', 'ohayo', 'good morning', 'good afternoon', 'good evening',
  'hii', 'hiii', 'howdy'
]);

const THANKS_WORDS = new Set([
  'thanks', 'thank', 'thank you', 'thx', 'ty', 'tysm', 'appreciate', 'awesome', 'nice',
  'cool', 'perfect', 'great', 'love it', 'loved it', 'helpful', 'cheers'
]);

const HELP_PHRASES = [
  'help', 'what can you do', 'how do you work', 'how to use', 'what are you',
  'who are you', 'commands', 'examples'
];

const FOLLOW_UP_MORE_WORDS = new Set([
  'more', 'another', 'different', 'other', 'others', 'next', 'again', 'else',
  'something else', 'more like this', 'more please', 'more pls', 'show more',
  'give me more', 'any more', 'anything else', 'other ones', 'different ones'
]);

const PHRASE_NORMALIZATIONS = [
  [/\bover\s+powered\b/g, 'overpowered'],
  [/\bover-powered\b/g, 'overpowered'],
  [/\bslice\s+of\s+life\b/g, 'slice_of_life'],
  [/\btime\s+loop\b/g, 'time_loop'],
  [/\btime\s+travel\b/g, 'time_travel'],
  [/\bweak\s+to\s+strong\b/g, 'weak_to_strong'],
  [/\bzero\s+to\s+hero\b/g, 'weak_to_strong'],
  [/\banti[\s-]+hero\b/g, 'anti_hero'],
  [/\bdark\s+fantasy\b/g, 'dark_fantasy'],
  [/\bsci[\s-]+fi\b/g, 'scifi'],
  [/\bscience\s+fiction\b/g, 'scifi'],
  [/\bhigh\s+school\b/g, 'high_school'],
  [/\bmind\s+games?\b/g, 'mindgames'],
  [/\bbattle\s+royale?\b/g, 'battle_royale'],
  [/\bdeath\s+game\b/g, 'battle_royale'],
  [/\bpost[\s-]+apocalyptic\b/g, 'post_apocalyptic'],
  [/\bmagic\s+(school|academy)\b/g, 'magic_school'],
  [/\bhidden\s+gems?\b/g, 'hidden_gem'],
  [/\bmartial\s+arts?\b/g, 'martial_arts'],
  [/\bdemon\s+lord\b/g, 'demon_lord'],
  [/\banother\s+world\b/g, 'isekai'],
  [/\bother\s+world\b/g, 'isekai'],
  [/\bnew\s+world\b/g, 'isekai'],
  [/\brom[\s-]+com\b/g, 'romcom'],
  [/\bslow\s+burn\b/g, 'slow_burn'],
  [/\bfound\s+family\b/g, 'found_family'],
  [/\btop\s+rated\b/g, 'top_rated'],
  [/\bhighest\s+rated\b/g, 'top_rated'],
  [/\bplot\s+twist\b/g, 'plot_twist'],
  [/\bno\s+filler\b/g, 'no_filler'],
  [/\bgiant\s+robot\b/g, 'mecha'],
  [/\bsolo\s+leveling\b/g, 'solo leveling']
];

const CONCEPT_RULES = [
  {
    id: 'isekai',
    label: 'Isekai',
    triggers: ['isekai', 'reincarnated', 'reincarnation', 'transported', 'summoned', 'truck', 'transmigrated', 'portal'],
    genres: ['Fantasy'],
    tags: ['Isekai', 'Reincarnation'],
    relatedWords: ['isekai', 'reincarnated', 'reincarnation', 'summoned', 'another world', 'transported']
  },
  {
    id: 'overpowered',
    label: 'Overpowered MC',
    triggers: ['overpowered', 'op', 'strongest', 'godlike', 'unbeatable', 'invincible', 'broken', 'cheat', 'badass'],
    genres: ['Action'],
    tags: ['Super Power', 'Male Protagonist'],
    relatedWords: ['overpowered', 'strongest', 'invincible', 'cheat', 'op mc', 'badass', 'dominates']
  },
  {
    id: 'weak_to_strong',
    label: 'Weak to Strong',
    triggers: ['weak_to_strong', 'underdog', 'training', 'grinding', 'growth', 'glowup', 'leveling'],
    genres: ['Action'],
    tags: ['Shounen', 'Super Power'],
    relatedWords: ['underdog', 'training', 'leveling', 'stronger', 'growth', 'weak to strong']
  },
  {
    id: 'dungeon_system',
    label: 'Dungeon & System',
    triggers: ['dungeon', 'hunter', 'hunters', 'system', 'necromancer', 'guild', 'raid', 'boss', 'rpg', 'game', 'mmorpg', 'tower', 'gate', 'gates', 'mana', 'stats'],
    genres: ['Action', 'Fantasy'],
    tags: ['Dungeon', 'Video Games', 'Virtual World'],
    relatedWords: ['dungeon', 'hunter', 'system', 'necromancer', 'guild', 'raid', 'rpg', 'level', 'tower']
  },
  {
    id: 'dark_fantasy',
    label: 'Dark Fantasy',
    triggers: ['dark_fantasy'],
    genres: ['Action', 'Fantasy', 'Drama'],
    tags: ['Tragedy', 'Gore', 'Seinen'],
    relatedWords: ['dark fantasy', 'grim', 'brutal', 'curse', 'demon', 'bleak']
  },
  {
    id: 'dark',
    label: 'Dark & Mature',
    triggers: ['dark', 'gore', 'brutal', 'grim', 'bleak', 'mature', 'seinen', 'revenge', 'betrayal', 'edgy', 'bloody', 'violent', 'disturbing', 'fucked'],
    genres: ['Thriller', 'Drama'],
    tags: ['Gore', 'Revenge', 'Tragedy', 'Seinen'],
    relatedWords: ['dark', 'brutal', 'revenge', 'betrayal', 'tragic', 'grim', 'gore', 'seinen', 'mature']
  },
  {
    id: 'anti_hero',
    label: 'Anti-Hero / Villain MC',
    triggers: ['anti_hero', 'antihero', 'villain', 'evil', 'ruthless', 'morally', 'cold', 'calculating', 'manipulative'],
    genres: ['Thriller', 'Psychological'],
    tags: ['Anti-Hero', 'Villainess'],
    relatedWords: ['anti-hero', 'antihero', 'villain', 'ruthless', 'manipulative', 'cold', 'morally grey']
  },
  {
    id: 'psychological',
    label: 'Psychological / Mind Games',
    triggers: ['psychological', 'mindgames', 'smart', 'genius', 'strategy', 'strategic', 'manipulate', 'plot_twist', 'twist', 'thriller', 'suspense', 'intense', 'cat', 'mastermind', 'iq', 'bigbrain'],
    genres: ['Psychological', 'Thriller'],
    tags: ['Philosophy', 'Conspiracy', 'Denpa'],
    relatedWords: ['psychological', 'mind games', 'genius', 'strategy', 'twist', 'thriller', 'smart', 'suspense', 'manipulate']
  },
  {
    id: 'mystery',
    label: 'Mystery & Detective',
    triggers: ['mystery', 'detective', 'crime', 'murder', 'investigate', 'investigation', 'whodunit', 'poison', 'secret', 'conspiracy', 'clue', 'solve', 'solving', 'palace'],
    genres: ['Mystery'],
    tags: ['Detective', 'Crime'],
    relatedWords: ['mystery', 'detective', 'crime', 'murder', 'poison', 'clue', 'investigation', 'conspiracy']
  },
  {
    id: 'romance',
    label: 'Romance',
    triggers: ['romance', 'romantic', 'love', 'romcom', 'couple', 'crush', 'wholesome', 'sweet', 'dating', 'marriage', 'slow_burn', 'heartwarming', 'fluff', 'fluffy', 'shoujo', 'josei'],
    genres: ['Romance'],
    tags: ['Heterosexual', 'Female Protagonist'],
    relatedWords: ['romance', 'love', 'romcom', 'couple', 'wholesome', 'sweet', 'crush', 'heartwarming', 'dating']
  },
  {
    id: 'harem',
    label: 'Harem',
    triggers: ['harem', 'ecchi', 'fanservice'],
    genres: ['Ecchi', 'Romance'],
    tags: ['Harem', 'Male Harem', 'Female Harem'],
    relatedWords: ['harem', 'ecchi', 'fanservice']
  },
  {
    id: 'sad',
    label: 'Emotional / Tearjerker',
    triggers: ['sad', 'cry', 'crying', 'emotional', 'tearjerker', 'tragedy', 'tragic', 'heartbreak', 'heartbreaking', 'depressing', 'melancholy', 'bittersweet', 'feels', 'tears', 'drama'],
    genres: ['Drama'],
    tags: ['Tragedy', 'Coming of Age'],
    relatedWords: ['sad', 'cry', 'emotional', 'tragedy', 'heartbreak', 'tears', 'bittersweet', 'drama', 'depressing']
  },
  {
    id: 'comedy',
    label: 'Comedy',
    triggers: ['comedy', 'funny', 'hilarious', 'laugh', 'laughing', 'parody', 'gag', 'absurd', 'chaotic', 'goofy', 'silly', 'humor'],
    genres: ['Comedy'],
    tags: ['Parody', 'Slapstick', 'Surreal Comedy'],
    relatedWords: ['comedy', 'funny', 'hilarious', 'laugh', 'parody', 'chaotic', 'absurd']
  },
  {
    id: 'cozy',
    label: 'Cozy / Slice of Life',
    triggers: ['cozy', 'chill', 'relaxing', 'healing', 'peaceful', 'calm', 'slice_of_life', 'comfort', 'iyashikei', 'camp', 'camping', 'wholesome', 'soothing', 'warm', 'found_family'],
    genres: ['Slice of Life'],
    tags: ['Iyashikei', 'Cute Girls Doing Cute Things'],
    relatedWords: ['cozy', 'chill', 'relaxing', 'healing', 'peaceful', 'slice of life', 'comfort', 'warm', 'iyashikei']
  },
  {
    id: 'action',
    label: 'Action & Battles',
    triggers: ['action', 'fight', 'fighting', 'fights', 'battle', 'battles', 'combat', 'shonen', 'shounen', 'hype', 'sakuga', 'animation', 'brawl'],
    genres: ['Action'],
    tags: ['Shounen', 'Super Power'],
    relatedWords: ['action', 'fight', 'battle', 'combat', 'sakuga', 'hype', 'animation']
  },
  {
    id: 'adventure',
    label: 'Adventure & Journey',
    triggers: ['adventure', 'journey', 'travel', 'quest', 'explore', 'exploration', 'pirate', 'pirates', 'treasure', 'expedition', 'voyage'],
    genres: ['Adventure'],
    tags: ['Travel'],
    relatedWords: ['adventure', 'journey', 'travel', 'quest', 'explore', 'pirate', 'treasure']
  },
  {
    id: 'fantasy',
    label: 'Fantasy & Magic',
    triggers: ['fantasy', 'magic', 'magical', 'mage', 'wizard', 'witch', 'elf', 'dragon', 'dragons', 'spell', 'medieval', 'alchemy', 'sorcerer', 'demon_lord'],
    genres: ['Fantasy'],
    tags: ['Magic'],
    relatedWords: ['fantasy', 'magic', 'mage', 'elf', 'dragon', 'wizard', 'medieval', 'alchemy']
  },
  {
    id: 'magic_school',
    label: 'Magic Academy',
    triggers: ['magic_school', 'academy'],
    genres: ['Fantasy', 'Action'],
    tags: ['Magic', 'School'],
    relatedWords: ['magic school', 'academy', 'mage', 'students', 'magic']
  },
  {
    id: 'scifi',
    label: 'Sci-Fi & Space',
    triggers: ['scifi', 'space', 'future', 'futuristic', 'dystopian', 'dystopia', 'alien', 'aliens', 'android', 'spaceship', 'galaxy', 'planet'],
    genres: ['Sci-Fi'],
    tags: ['Space', 'Dystopian'],
    relatedWords: ['sci-fi', 'space', 'future', 'dystopian', 'alien', 'android', 'galaxy']
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    triggers: ['cyberpunk', 'hacker', 'hacking', 'neon', 'cyborg', 'virtual', 'matrix'],
    genres: ['Sci-Fi', 'Action'],
    tags: ['Cyberpunk'],
    relatedWords: ['cyberpunk', 'cyborg', 'hacker', 'neon', 'dystopian', 'futuristic']
  },
  {
    id: 'mecha',
    label: 'Mecha',
    triggers: ['mecha', 'mech', 'gundam', 'pilot', 'eva', 'robot', 'robots'],
    genres: ['Mecha', 'Sci-Fi'],
    tags: ['Real Robot', 'Super Robot'],
    relatedWords: ['mecha', 'mech', 'robot', 'pilot', 'gundam']
  },
  {
    id: 'horror',
    label: 'Horror',
    triggers: ['horror', 'scary', 'creepy', 'terrifying', 'ghost', 'ghosts', 'haunted', 'paranormal', 'slasher', 'nightmare'],
    genres: ['Horror'],
    tags: ['Ghost', 'Gore', 'Survival'],
    relatedWords: ['horror', 'scary', 'creepy', 'ghost', 'haunted', 'nightmare']
  },
  {
    id: 'supernatural',
    label: 'Supernatural & Occult',
    triggers: ['supernatural', 'occult', 'curse', 'cursed', 'curses', 'spirit', 'spirits', 'youkai', 'yokai', 'exorcist', 'exorcism', 'shrine'],
    genres: ['Supernatural'],
    tags: ['Youkai', 'Urban Fantasy'],
    relatedWords: ['supernatural', 'occult', 'curse', 'spirit', 'youkai', 'exorcist']
  },
  {
    id: 'demons_vampire',
    label: 'Demons / Vampires / Undead',
    triggers: ['vampire', 'vampires', 'demon', 'demons', 'angel', 'angels', 'devil', 'undead', 'zombie', 'zombies', 'monster', 'monsters'],
    genres: ['Action', 'Supernatural'],
    tags: ['Demons', 'Vampire', 'Zombie'],
    relatedWords: ['vampire', 'demon', 'devil', 'zombie', 'undead', 'monster']
  },
  {
    id: 'battle_royale',
    label: 'Survival / Battle Royale',
    triggers: ['battle_royale', 'survival', 'survive', 'deadly', 'gamble', 'gambling'],
    genres: ['Action', 'Thriller'],
    tags: ['Survival', 'Battle Royale', 'Gambling'],
    relatedWords: ['survival', 'battle royale', 'death game', 'gamble', 'survive']
  },
  {
    id: 'post_apocalyptic',
    label: 'Post-Apocalyptic',
    triggers: ['post_apocalyptic', 'apocalypse', 'apocalyptic', 'wasteland', 'ruins', 'extinction'],
    genres: ['Sci-Fi', 'Adventure', 'Drama'],
    tags: ['Post-Apocalyptic', 'Survival'],
    relatedWords: ['apocalypse', 'post-apocalyptic', 'wasteland', 'ruins', 'survival']
  },
  {
    id: 'sports',
    label: 'Sports',
    triggers: ['sports', 'sport', 'basketball', 'volleyball', 'football', 'soccer', 'boxing', 'tennis', 'baseball', 'running', 'swimming', 'cycling', 'skating', 'tournament', 'athlete'],
    genres: ['Sports'],
    tags: ['Tournament', 'Team Sports'],
    relatedWords: ['sports', 'volleyball', 'basketball', 'soccer', 'boxing', 'tournament', 'team']
  },
  {
    id: 'music',
    label: 'Music & Bands',
    triggers: ['music', 'musical', 'band', 'rock', 'guitar', 'piano', 'violin', 'idol', 'singing', 'singer', 'concert', 'jazz', 'orchestra', 'classical'],
    genres: ['Music'],
    tags: ['Band', 'Idol', 'Musical'],
    relatedWords: ['music', 'band', 'rock', 'guitar', 'piano', 'idol', 'concert', 'jazz']
  },
  {
    id: 'school',
    label: 'School Life',
    triggers: ['school', 'high_school', 'highschool', 'college', 'university', 'student', 'students', 'club', 'classroom', 'delinquent'],
    genres: ['Slice of Life', 'Comedy'],
    tags: ['School', 'School Club'],
    relatedWords: ['school', 'high school', 'student', 'club', 'classroom', 'college']
  },
  {
    id: 'time',
    label: 'Time Travel / Loop',
    triggers: ['time_loop', 'time_travel', 'timetravel', 'timeloop', 'loop', 'rewind', 'regression', 'timeline'],
    genres: ['Sci-Fi', 'Thriller'],
    tags: ['Time Manipulation'],
    relatedWords: ['time travel', 'time loop', 'rewind', 'regression', 'timeline', 'loop']
  },
  {
    id: 'samurai',
    label: 'Samurai / Historical / War',
    triggers: ['samurai', 'ninja', 'shinobi', 'sword', 'swords', 'swordplay', 'katana', 'historical', 'edo', 'war', 'military', 'kingdom', 'empire', 'viking', 'vikings'],
    genres: ['Action', 'Drama'],
    tags: ['Swordplay', 'Historical', 'Military', 'War'],
    relatedWords: ['samurai', 'ninja', 'sword', 'katana', 'historical', 'war', 'military', 'kingdom', 'viking']
  },
  {
    id: 'food',
    label: 'Food & Cooking',
    triggers: ['food', 'cooking', 'cook', 'chef', 'restaurant', 'baking', 'bakery', 'ramen', 'cafe', 'coffee', 'gourmet'],
    genres: ['Slice of Life', 'Comedy'],
    tags: ['Food'],
    relatedWords: ['food', 'cooking', 'chef', 'restaurant', 'cafe', 'ramen', 'gourmet']
  },
  {
    id: 'martial',
    label: 'Martial Arts / Cultivation',
    triggers: ['martial_arts', 'martial', 'kungfu', 'cultivation', 'donghua', 'murim', 'immortal', 'sect', 'karate', 'mma'],
    genres: ['Action'],
    tags: ['Martial Arts', 'Cultivation'],
    relatedWords: ['martial arts', 'kung fu', 'cultivation', 'donghua', 'sect', 'murim']
  },
  {
    id: 'superhero',
    label: 'Superhero',
    triggers: ['superhero', 'superheroes', 'hero', 'heroes', 'vigilante', 'superpower', 'superpowers'],
    genres: ['Action'],
    tags: ['Superhero', 'Super Power'],
    relatedWords: ['superhero', 'hero', 'vigilante', 'superpower']
  },
  {
    id: 'villainess',
    label: 'Villainess / Otome',
    triggers: ['villainess', 'otome', 'noble', 'duke', 'royalty'],
    genres: ['Fantasy', 'Romance'],
    tags: ['Villainess', 'Reincarnation', 'Isekai'],
    relatedWords: ['villainess', 'otome', 'reincarnated', 'noble', 'duke']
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

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeWord(haystackLower, phraseLower) {
  if (!haystackLower || !phraseLower) return false;
  const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(phraseLower)}(?![a-z0-9])`, 'i');
  return re.test(haystackLower);
}

function cleanSynopsis(raw, maxChars = 155) {
  if (!raw) return '';
  const text = String(raw)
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

function normalizeBotStarRating(rawRating) {
  if (rawRating === null || rawRating === undefined || rawRating === '') return null;
  const num = Number(rawRating);
  if (!Number.isFinite(num) || num <= 0) return null;
  const scaled = num > 5.0 ? num / 2.0 : num;
  const rounded = Math.round(scaled * 10) / 10;
  return Number(Math.min(5.0, Math.max(0.1, rounded)).toFixed(1));
}

function score100ToBotStars(score100) {
  const num = Number(score100);
  if (!Number.isFinite(num) || num <= 0) return null;
  const rounded = Math.round((num / 20) * 10) / 10;
  return Number(Math.min(5.0, Math.max(0.1, rounded)).toFixed(1));
}

function formatBotScorePill(item) {
  if (typeof item.ratingStars === 'number' && item.ratingStars > 0) {
    return `★ ${item.ratingStars.toFixed(1)}`;
  }
  return '';
}

function normalizePhrases(lower) {
  let out = String(lower || '').replace(/['’]/g, '');
  for (const [pattern, replacement] of PHRASE_NORMALIZATIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function extractSimilarToTitle(rawTrimmed) {
  const patterns = [
    /(?:similar\s+to|anime\s+like|shows?\s+like|something\s+like|anything\s+like|same\s+vibe\s+as|same\s+as|reminds\s+me\s+of|like\s+watching|after\s+watching|after\s+finishing|just\s+finished|loved|if\s+i\s+liked|fans?\s+of)\s+["']?([^,.!?;]+?)["']?(?:\s+(?:but|without|with|no|not|except|that|please|pls|plz|$)|[,.!?;]|$)/i,
    /^like\s+["']?([^,.!?;]+?)["']?(?:\s+(?:but|without|no|not|please|pls|$)|$)/i
  ];
  for (const regex of patterns) {
    const m = rawTrimmed.match(regex);
    if (m && m[1]) {
      let candidate = m[1].trim()
        .replace(/^(the\s+anime\s+|an\s+anime\s+|anime\s+)/i, '')
        .replace(/\s+(anime|series|show)$/i, '')
        .trim();
      const candLower = candidate.toLowerCase();
      const isGeneric =
        candidate.length < 2 ||
        ['this', 'that', 'it', 'them', 'these', 'those', 'me', 'you', 'a', 'an', 'the', 'what'].includes(candLower) ||
        CONCEPT_RULES.some((r) => r.triggers.includes(candLower));
      if (!isGeneric) return candidate;
    }
  }
  return null;
}

function parseUserIntent(rawInput, previousIntent = null) {
  const raw = String(rawInput || '').trim();
  const lower = raw.toLowerCase();
  const stripped = lower.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  if (!raw) return { kind: 'EMPTY', raw };

  // 1) Conversational intents
  if (GREETING_WORDS.has(stripped) || /^(hi|hello|hey|yo|sup)\s+(bot|scout|there|bro|man|dude)$/i.test(stripped)) {
    return { kind: 'GREETING', raw };
  }
  if (THANKS_WORDS.has(stripped) || /^(thanks|thank you|thx|ty)\s*(so much|a lot|bot|scout)?$/i.test(stripped)) {
    return { kind: 'THANKS', raw };
  }
  if (HELP_PHRASES.some((p) => stripped === p || stripped.startsWith(`${p} `))) {
    return { kind: 'HELP', raw };
  }

  // 2) Pure "more / another / different" follow-up
  if (
    previousIntent &&
    (FOLLOW_UP_MORE_WORDS.has(stripped) ||
      /^(give\s+me\s+|show\s+me\s+|any\s+|got\s+)?(more|another|different|other)(\s+ones?|\s+picks?|\s+anime)?$/i.test(stripped))
  ) {
    return {
      ...previousIntent,
      raw,
      isFollowUp: true
    };
  }

  const normalized = normalizePhrases(lower);
  const similarToTitle = extractSimilarToTitle(raw);

  // 3) Constraints (format, episode count, year/era, quality)
  let format = null;
  if (containsWholeWord(normalized, 'movie') || containsWholeWord(normalized, 'movies') || containsWholeWord(normalized, 'film')) {
    format = 'MOVIE';
  } else if (containsWholeWord(normalized, 'ova') || containsWholeWord(normalized, 'ovas')) {
    format = 'OVA';
  }

  let maxEpisodes = null;
  let minEpisodes = null;
  const underEpMatch = normalized.match(/(?:under|below|less\s+than|max|<=|upto|up\s+to)\s*(\d{1,3})\s*(?:ep|eps|episode|episodes)?/);
  const exactEpMatch = normalized.match(/\b(\d{1,2})\s*(?:ep|eps|episode|episodes)\b/);
  const overEpMatch = normalized.match(/(?:over|more\s+than|at\s+least|>=|min)\s*(\d{1,3})\s*(?:ep|eps|episode|episodes)?/);

  if (underEpMatch) {
    maxEpisodes = Math.max(1, Number(underEpMatch[1]));
  } else if (exactEpMatch) {
    const n = Number(exactEpMatch[1]);
    if (n <= 26) maxEpisodes = n + 2;
  } else if (
    containsWholeWord(normalized, 'short') ||
    containsWholeWord(normalized, 'shorter') ||
    containsWholeWord(normalized, 'mini') ||
    containsWholeWord(normalized, 'quick') ||
    containsWholeWord(normalized, 'bingeable') ||
    containsWholeWord(normalized, 'one season')
  ) {
    maxEpisodes = 14;
  }

  if (overEpMatch) {
    minEpisodes = Number(overEpMatch[1]);
  } else if (
    containsWholeWord(normalized, 'long') ||
    containsWholeWord(normalized, 'longer') ||
    containsWholeWord(normalized, '100+')
  ) {
    minEpisodes = 45;
  }

  let exactYear = null;
  let minYear = null;
  let maxYear = null;
  const yearMatch = normalized.match(/\b(19[89]\d|20[0-2]\d)\b/);
  if (yearMatch) {
    const y = Number(yearMatch[1]);
    if (/(?:after|since|from)\s+\d{4}/.test(normalized)) {
      minYear = y;
    } else if (/(?:before|pre|older\s+than)\s+\d{4}/.test(normalized)) {
      maxYear = y;
    } else {
      exactYear = y;
    }
  } else if (
    containsWholeWord(normalized, 'recent') ||
    containsWholeWord(normalized, 'modern') ||
    containsWholeWord(normalized, 'new') ||
    containsWholeWord(normalized, 'newest') ||
    containsWholeWord(normalized, 'latest')
  ) {
    minYear = 2020;
  } else if (
    containsWholeWord(normalized, 'classic') ||
    containsWholeWord(normalized, 'retro') ||
    containsWholeWord(normalized, 'old') ||
    containsWholeWord(normalized, '90s') ||
    containsWholeWord(normalized, '80s')
  ) {
    maxYear = 2009;
  }

  const highRatedOnly =
    containsWholeWord(normalized, 'peak') ||
    containsWholeWord(normalized, 'masterpiece') ||
    containsWholeWord(normalized, 'top_rated') ||
    containsWholeWord(normalized, 'best') ||
    containsWholeWord(normalized, 'underrated') ||
    containsWholeWord(normalized, 'hidden_gem');

  // 4) Negations ("no romance", "without harem", "not horror", "except comedy")
  const excludedGenres = new Set();
  const excludedTags = new Set();
  const excludedConceptIds = new Set();
  let positiveText = normalized;

  const negationRegex = /\b(?:no|not|without|except|avoid|hate|minus|skip|never)\s+([a-z0-9_]+(?:\s+(?:or|and)\s+[a-z0-9_]+)?)/g;
  let negMatch;
  while ((negMatch = negationRegex.exec(normalized)) !== null) {
    const negChunk = negMatch[1] || '';
    const negWords = negChunk.split(/\s+(?:or|and)\s+|\s+/).filter(Boolean);
    for (const w of negWords) {
      for (const rule of CONCEPT_RULES) {
        if (rule.triggers.includes(w)) {
          excludedConceptIds.add(rule.id);
          rule.genres.forEach((g) => excludedGenres.add(g));
          rule.tags.forEach((t) => excludedTags.add(t));
        }
      }
    }
    positiveText = positiveText.replace(negMatch[0], ' ');
  }

  // 5) Tokenize positive portion
  const rawTokens = positiveText
    .replace(/[^a-z0-9_\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));

  const tokens = Array.from(new Set(rawTokens));

  // 6) Match positive concepts using STRICT whole-word/token matching
  const matchedConcepts = [];
  const matchedGenres = new Set();
  const matchedTags = new Set();
  const expandedKeywords = new Set();

  for (const rule of CONCEPT_RULES) {
    if (excludedConceptIds.has(rule.id)) continue;
    const hit = rule.triggers.some((trig) => tokens.includes(trig) || containsWholeWord(positiveText, trig));
    if (hit) {
      matchedConcepts.push(rule);
      rule.genres.forEach((g) => { if (!excludedGenres.has(g)) matchedGenres.add(g); });
      rule.tags.forEach((t) => { if (!excludedTags.has(t)) matchedTags.add(t); });
      rule.relatedWords.forEach((w) => expandedKeywords.add(w));
    }
  }

  // Non-constraint residual tokens (for freeform plot words / titles)
  const constraintWords = new Set([
    'movie', 'movies', 'film', 'ova', 'short', 'shorter', 'mini', 'quick', 'long', 'longer',
    'recent', 'modern', 'new', 'newest', 'latest', 'classic', 'retro', 'old', '90s', '80s',
    'peak', 'masterpiece', 'top_rated', 'best', 'underrated', 'hidden_gem', 'ep', 'eps',
    'episode', 'episodes', 'under', 'below', 'less', 'than', 'over', 'more', 'but', 'make'
  ]);
  const contentTokens = tokens.filter((t) => !constraintWords.has(t));

  // 7) Modifier follow-up merging ("but darker", "shorter", "without romance")
  const startsWithModifier = /^(but|make\s+it|something|try|more|less|without|no|with)\b/i.test(raw);
  if (
    previousIntent &&
    !similarToTitle &&
    startsWithModifier &&
    (matchedConcepts.length <= 1 || format || maxEpisodes || minEpisodes || exactYear || minYear || maxYear || excludedConceptIds.size > 0)
  ) {
    const mergedConcepts = [...previousIntent.matchedConcepts];
    for (const c of matchedConcepts) {
      if (!mergedConcepts.some((pc) => pc.id === c.id) && !excludedConceptIds.has(c.id)) {
        mergedConcepts.push(c);
      }
    }
    const filteredConcepts = mergedConcepts.filter((c) => !excludedConceptIds.has(c.id));
    const mergedGenres = new Set([...previousIntent.matchedGenres, ...matchedGenres]);
    const mergedTags = new Set([...previousIntent.matchedTags, ...matchedTags]);
    excludedGenres.forEach((g) => mergedGenres.delete(g));
    excludedTags.forEach((t) => mergedTags.delete(t));

    return {
      kind: 'SEARCH',
      raw,
      lower,
      isFollowUp: true,
      similarToTitle: previousIntent.similarToTitle || null,
      matchedConcepts: filteredConcepts,
      matchedGenres: Array.from(mergedGenres),
      matchedTags: Array.from(mergedTags),
      excludedGenres: Array.from(new Set([...(previousIntent.excludedGenres || []), ...excludedGenres])),
      excludedTags: Array.from(new Set([...(previousIntent.excludedTags || []), ...excludedTags])),
      excludedConceptIds: Array.from(new Set([...(previousIntent.excludedConceptIds || []), ...excludedConceptIds])),
      tokens: Array.from(new Set([...previousIntent.tokens, ...contentTokens])),
      expandedKeywords: Array.from(new Set([...previousIntent.expandedKeywords, ...expandedKeywords])),
      format: format || previousIntent.format || null,
      maxEpisodes: maxEpisodes ?? previousIntent.maxEpisodes ?? null,
      minEpisodes: minEpisodes ?? previousIntent.minEpisodes ?? null,
      exactYear: exactYear ?? previousIntent.exactYear ?? null,
      minYear: minYear ?? previousIntent.minYear ?? null,
      maxYear: maxYear ?? previousIntent.maxYear ?? null,
      highRatedOnly: highRatedOnly || previousIntent.highRatedOnly
    };
  }

  // Detect if user probably typed a specific anime title (no concept rules & no constraints)
  const isLikelyTitleSearch =
    !similarToTitle &&
    matchedConcepts.length === 0 &&
    !format &&
    !maxEpisodes &&
    !minEpisodes &&
    !exactYear &&
    !minYear &&
    !maxYear &&
    !highRatedOnly &&
    contentTokens.length >= 1 &&
    contentTokens.length <= 5;

  return {
    kind: similarToTitle ? 'SIMILAR_TO' : 'SEARCH',
    raw,
    lower,
    isFollowUp: false,
    similarToTitle,
    isLikelyTitleSearch,
    matchedConcepts,
    matchedGenres: Array.from(matchedGenres),
    matchedTags: Array.from(matchedTags),
    excludedGenres: Array.from(excludedGenres),
    excludedTags: Array.from(excludedTags),
    excludedConceptIds: Array.from(excludedConceptIds),
    tokens: contentTokens,
    expandedKeywords: Array.from(expandedKeywords),
    format,
    maxEpisodes,
    minEpisodes,
    exactYear,
    minYear,
    maxYear,
    highRatedOnly
  };
}

// ============================================================================
// ANILIST GRAPHQL FETCHERS
// ============================================================================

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
    romaji: m.title?.romaji || '',
    english: m.title?.english || '',
    cover,
    description: m.description || '',
    genres,
    tags,
    format: m.format || null,
    averageScore: typeof m.averageScore === 'number' && m.averageScore > 0 ? m.averageScore : null,
    episodes: typeof m.episodes === 'number' && m.episodes > 0 ? m.episodes : null,
    year: typeof m.seasonYear === 'number' && m.seasonYear > 0 ? m.seasonYear : null
  };
}

async function fetchAniListByIds(ids) {
  const uniqueIds = Array.from(new Set(ids.map((n) => Number(n)).filter((n) => n > 0))).slice(0, 25);
  if (!uniqueIds.length) return new Map();
  const gql = `query($ids:[Int]){
    Page(page:1,perPage:25){
      media(type:ANIME,id_in:$ids,isAdult:false){
        id format title{english romaji native} coverImage{large extraLarge}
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

async function fetchAniListSimilarTo(titleQuery) {
  const gql = `query($search:String){
    Media(type:ANIME,search:$search,isAdult:false){
      id format title{english romaji native} coverImage{large extraLarge}
      description(asHtml:false) genres tags{name} averageScore episodes seasonYear
      recommendations(sort:[RATING_DESC],page:1,perPage:16){
        nodes{
          rating
          mediaRecommendation{
            id format title{english romaji native} coverImage{large extraLarge}
            description(asHtml:false) genres tags{name} averageScore episodes seasonYear
          }
        }
      }
    }
  }`;
  const data = await postAniListGraphQL(gql, { search: titleQuery });
  const refRaw = data?.Media;
  if (!refRaw) return { reference: null, recommendations: [] };
  const reference = normalizeAniListMedia(refRaw);
  const recs = [];
  const seen = new Set([reference.id]);
  for (const node of refRaw.recommendations?.nodes || []) {
    const recMedia = normalizeAniListMedia(node?.mediaRecommendation);
    if (recMedia && !seen.has(recMedia.id)) {
      seen.add(recMedia.id);
      recs.push({ media: recMedia, recRating: Number(node?.rating || 0) });
    }
  }
  return { reference, recommendations: recs };
}

function passesConstraints(mediaOrMeta, intent) {
  if (!mediaOrMeta) return true;
  const genresLower = (mediaOrMeta.genres || []).map((g) => g.toLowerCase());
  const tagsLower = (mediaOrMeta.tags || []).map((t) => t.toLowerCase());

  if (intent.excludedGenres?.length) {
    for (const eg of intent.excludedGenres) {
      if (genresLower.includes(eg.toLowerCase())) return false;
    }
  }
  if (intent.excludedTags?.length) {
    for (const et of intent.excludedTags) {
      if (tagsLower.includes(et.toLowerCase())) return false;
    }
  }
  if (intent.format && mediaOrMeta.format && mediaOrMeta.format !== intent.format) return false;
  if (intent.maxEpisodes && mediaOrMeta.episodes && mediaOrMeta.episodes > intent.maxEpisodes) return false;
  if (intent.minEpisodes && mediaOrMeta.episodes && mediaOrMeta.episodes < intent.minEpisodes) return false;
  if (intent.exactYear && mediaOrMeta.year && mediaOrMeta.year !== intent.exactYear) return false;
  if (intent.minYear && mediaOrMeta.year && mediaOrMeta.year < intent.minYear) return false;
  if (intent.maxYear && mediaOrMeta.year && mediaOrMeta.year > intent.maxYear) return false;
  return true;
}

async function searchAniListCandidates(intent) {
  const results = new Map();

  const buildFilterVars = (useGenres, useTags) => {
    const vars = {};
    if (useGenres && intent.matchedGenres.length) vars.genres = intent.matchedGenres.slice(0, 3);
    if (useTags && intent.matchedTags.length) vars.tags = intent.matchedTags.slice(0, 4);
    if (intent.excludedGenres.length) vars.genresNot = intent.excludedGenres.slice(0, 4);
    if (intent.excludedTags.length) vars.tagsNot = intent.excludedTags.slice(0, 4);
    if (intent.format) vars.format = intent.format;
    if (intent.maxEpisodes) vars.epLesser = intent.maxEpisodes + 1;
    if (intent.minEpisodes) vars.epGreater = intent.minEpisodes - 1;
    if (intent.exactYear) {
      vars.yearGreater = intent.exactYear * 10000;
      vars.yearLesser = (intent.exactYear + 1) * 10000;
    } else {
      if (intent.minYear) vars.yearGreater = intent.minYear * 10000;
      if (intent.maxYear) vars.yearLesser = (intent.maxYear + 1) * 10000;
    }
    return vars;
  };

  const filterGql = `query(
    $genres:[String], $tags:[String], $genresNot:[String], $tagsNot:[String],
    $format:MediaFormat, $epLesser:Int, $epGreater:Int, $yearGreater:FuzzyDateInt, $yearLesser:FuzzyDateInt
  ){
    Page(page:1,perPage:24){
      media(
        type:ANIME, isAdult:false,
        genre_in:$genres, tag_in:$tags, genre_not_in:$genresNot, tag_not_in:$tagsNot,
        format:$format, episodes_lesser:$epLesser, episodes_greater:$epGreater,
        startDate_greater:$yearGreater, startDate_lesser:$yearLesser,
        sort:[SCORE_DESC,POPULARITY_DESC]
      ){
        id format title{english romaji native} coverImage{large extraLarge}
        description(asHtml:false) genres tags{name} averageScore episodes seasonYear
      }
    }
  }`;

  const addMedia = (list) => {
    for (const raw of list || []) {
      const item = normalizeAniListMedia(raw);
      if (item && !results.has(item.id)) results.set(item.id, item);
    }
  };

  const hasStructuredFilters =
    intent.matchedGenres.length > 0 ||
    intent.matchedTags.length > 0 ||
    Boolean(intent.format || intent.maxEpisodes || intent.minEpisodes || intent.exactYear || intent.minYear || intent.maxYear || intent.highRatedOnly);

  // 1) Structured multi-concept query (genres + tags + constraints)
  if (hasStructuredFilters) {
    const data = await postAniListGraphQL(filterGql, buildFilterVars(true, true));
    addMedia(data?.Page?.media);

    // If strict genre+tag returned few, try tags-only (tags are much more specific than broad genres like Action/Fantasy)
    if (results.size < 8 && intent.matchedTags.length > 0) {
      const tagData = await postAniListGraphQL(filterGql, buildFilterVars(false, true));
      addMedia(tagData?.Page?.media);
    }
    // If still few and we have genres, try genres-only with all constraints preserved
    if (results.size < 6 && intent.matchedGenres.length > 0) {
      const genreData = await postAniListGraphQL(filterGql, buildFilterVars(true, false));
      addMedia(genreData?.Page?.media);
    }
  }

  // 2) Direct AniList title/keyword search (crucial for titles or niche plot terms)
  const shouldRunDirectSearch =
    intent.isLikelyTitleSearch ||
    intent.matchedConcepts.length === 0 ||
    (results.size < 6 && intent.tokens.length > 0);

  if (shouldRunDirectSearch) {
    const searchTerm = intent.isLikelyTitleSearch
      ? intent.raw
      : intent.tokens.map((t) => t.replace(/_/g, ' ')).slice(0, 3).join(' ') || intent.raw;
    if (searchTerm) {
      const searchGql = `query($search:String){
        Page(page:1,perPage:16){
          media(type:ANIME,search:$search,isAdult:false,sort:[SEARCH_MATCH,POPULARITY_DESC]){
            id format title{english romaji native} coverImage{large extraLarge}
            description(asHtml:false) genres tags{name} averageScore episodes seasonYear
          }
        }
      }`;
      const data = await postAniListGraphQL(searchGql, { search: searchTerm });
      addMedia(data?.Page?.media);
    }
  }

  return Array.from(results.values());
}

// ============================================================================
// MULTI-CONCEPT INTERSECTION SCORER (Community Priority 1 -> AniList Priority 2)
// ============================================================================

function scoreMediaAgainstIntent(media, intent) {
  if (!passesConstraints(media, intent)) return { score: -1, conceptsHit: 0, hitKeywords: [] };

  const titleLower = `${media.title} ${media.english || ''} ${media.romaji || ''}`.toLowerCase();
  const descLower = cleanSynopsis(media.description, 700).toLowerCase();
  const genresLower = (media.genres || []).map((g) => g.toLowerCase());
  const tagsLower = (media.tags || []).map((t) => t.toLowerCase());

  let score = 0;
  let conceptsHit = 0;
  const hitKeywords = new Set();

  // Direct title match
  if (intent.lower.length >= 3 && containsWholeWord(titleLower, intent.lower)) {
    score += 75;
    hitKeywords.add(intent.raw);
  }

  // Multi-concept AND intersection scoring
  for (const concept of intent.matchedConcepts) {
    let matchedThisConcept = false;
    for (const tag of concept.tags) {
      const tl = tag.toLowerCase();
      if (tagsLower.some((mt) => mt === tl || containsWholeWord(mt, tl))) {
        score += 34;
        hitKeywords.add(tag);
        matchedThisConcept = true;
      }
    }
    for (const genre of concept.genres) {
      const gl = genre.toLowerCase();
      if (genresLower.includes(gl)) {
        score += 20;
        hitKeywords.add(genre);
        matchedThisConcept = true;
      }
    }
    for (const rw of concept.relatedWords) {
      if (containsWholeWord(titleLower, rw) || containsWholeWord(descLower, rw)) {
        score += 14;
        hitKeywords.add(concept.label);
        matchedThisConcept = true;
        break;
      }
    }
    if (matchedThisConcept) conceptsHit += 1;
  }

  // Huge bonus when anime satisfies ALL requested concepts (e.g., isekai + overpowered!)
  if (intent.matchedConcepts.length >= 2) {
    if (conceptsHit === intent.matchedConcepts.length) {
      score += 75;
    } else if (conceptsHit > 0) {
      score += conceptsHit * 18;
    } else {
      score -= 30;
    }
  }

  // Token-level whole-word hits
  for (const tok of intent.tokens) {
    const cleanTok = tok.replace(/_/g, ' ');
    if (containsWholeWord(titleLower, cleanTok)) {
      score += 28;
      hitKeywords.add(cleanTok);
    }
    if (tagsLower.some((mt) => containsWholeWord(mt, cleanTok))) {
      score += 22;
      hitKeywords.add(cleanTok);
    }
    if (genresLower.some((mg) => containsWholeWord(mg, cleanTok))) {
      score += 16;
      hitKeywords.add(cleanTok);
    }
    if (containsWholeWord(descLower, cleanTok)) {
      score += 10;
      hitKeywords.add(cleanTok);
    }
  }

  // Quality & constraint bonuses
  if (media.averageScore) {
    score += intent.highRatedOnly ? media.averageScore * 0.35 : media.averageScore * 0.12;
  }
  if (intent.format && media.format === intent.format) score += 25;
  if (intent.exactYear && media.year === intent.exactYear) score += 25;
  if (intent.maxEpisodes && media.episodes && media.episodes <= intent.maxEpisodes) score += 16;
  if (intent.minEpisodes && media.episodes && media.episodes >= intent.minEpisodes) score += 16;

  return { score, conceptsHit, hitKeywords: Array.from(hitKeywords).slice(0, 4) };
}

export async function findAnimeByKeywords(userQuery, communityReviews = [], sessionContext = {}) {
  const previousIntent = sessionContext.lastIntent || null;
  const excludeIds = new Set(Array.isArray(sessionContext.excludeIds) ? sessionContext.excludeIds : []);
  const intent = parseUserIntent(userQuery, previousIntent);

  // Conversational replies (never dump random anime!)
  if (intent.kind === 'EMPTY') {
    return { kind: 'EMPTY', replyText: '', suggestions: [], communityMatchCount: 0, anilistMatchCount: 0, intent: null };
  }
  if (intent.kind === 'GREETING') {
    return {
      kind: 'CONVERSATION',
      replyText: 'Hey! Tell me what kind of anime you want — try "similar to Solo Leveling", "short dark mystery no romance", or "cozy fantasy 2024".',
      suggestions: [],
      communityMatchCount: 0,
      anilistMatchCount: 0,
      intent: previousIntent
    };
  }
  if (intent.kind === 'THANKS') {
    return {
      kind: 'CONVERSATION',
      replyText: 'Anytime! Say "more" for fresh picks, or describe a new vibe whenever you want.',
      suggestions: [],
      communityMatchCount: 0,
      anilistMatchCount: 0,
      intent: previousIntent
    };
  }
  if (intent.kind === 'HELP') {
    return {
      kind: 'CONVERSATION',
      replyText: 'I check Community reviews first, then AniList! You can ask by vibe ("dark psychological"), similar titles ("like Death Note"), exclusions ("isekai no harem"), length ("short under 12 eps"), movies, years ("2024"), or say "more".',
      suggestions: [],
      communityMatchCount: 0,
      anilistMatchCount: 0,
      intent: previousIntent
    };
  }

  // Group Community reviews by animeId
  const grouped = new Map();
  for (const rev of Array.isArray(communityReviews) ? communityReviews : []) {
    const aid = Number(rev?.anime_id ?? rev?.animeId ?? 0);
    if (aid <= 0) continue;
    if (!grouped.has(aid)) grouped.set(aid, []);
    grouped.get(aid).push(rev);
  }

  const getCommunityStats = (animeId) => {
    const revs = grouped.get(animeId) || [];
    const starRatings = revs
      .map((r) => normalizeBotStarRating(r.rating))
      .filter((v) => v !== null && v > 0);
    const avgStars = starRatings.length
      ? Number((starRatings.reduce((a, b) => a + b, 0) / starRatings.length).toFixed(1))
      : null;
    const fallbackEpisodes = revs.map((r) => Number(r.total_episodes ?? r.totalEpisodes ?? 0)).find((n) => n > 0) || null;
    const bestRev = revs
      .filter((r) => String(r.review_notes || r.reviewNotes || '').trim().length > 0)
      .sort((a, b) => Number(b.likes_count ?? b.likesCount ?? 0) - Number(a.likes_count ?? a.likesCount ?? 0))[0];
    return {
      revs,
      avgStars,
      fallbackEpisodes,
      bestQuote: bestRev ? cleanSynopsis(bestRev.review_notes || bestRev.reviewNotes, 118) : null,
      bestQuoteAuthor: bestRev ? String(bestRev.username || 'Member') : null
    };
  };

  // =========================================================================
  // SPECIAL PATH: "Similar to / Like <Anime Title>"
  // =========================================================================
  if (intent.kind === 'SIMILAR_TO' && intent.similarToTitle) {
    const { reference, recommendations } = await fetchAniListSimilarTo(intent.similarToTitle);
    if (reference) {
      const refExclude = new Set([...excludeIds, reference.id]);
      const communityRecPicks = [];
      const anilistRecPicks = [];
      const refLower = reference.title.toLowerCase();

      // Priority 1A: Community reviews that explicitly mention the reference anime
      for (const [aid, revs] of grouped.entries()) {
        if (refExclude.has(aid)) continue;
        const mentionsRef = revs.some((r) =>
          containsWholeWord(String(r.review_notes || r.reviewNotes || '').toLowerCase(), refLower) ||
          containsWholeWord(String(r.review_notes || r.reviewNotes || '').toLowerCase(), intent.similarToTitle.toLowerCase())
        );
        if (mentionsRef) {
          const stats = getCommunityStats(aid);
          const first = revs[0];
          communityRecPicks.push({
            animeId: aid,
            title: String(first.anime_title || first.animeTitle || `Anime #${aid}`),
            coverImage: String(first.anime_cover_image || first.animeCoverImage || ''),
            summary: stats.bestQuote || `Recommended by Community fans of ${reference.title}.`,
            genres: Array.isArray(first.genres) ? first.genres.slice(0, 3) : [],
            ratingStars: stats.avgStars,
            episodes: stats.fallbackEpisodes,
            year: null,
            source: 'community',
            communityQuote: stats.bestQuote,
            communityAuthor: stats.bestQuoteAuthor,
            _priority: 1000
          });
          refExclude.add(aid);
        }
      }

      // Priority 1B & Priority 2: AniList recommendations (elevate ones that also have Community reviews!)
      for (const { media, recRating } of recommendations) {
        if (refExclude.has(media.id)) continue;
        if (!passesConstraints(media, intent)) continue;
        const hasCommunity = grouped.has(media.id);
        const stats = getCommunityStats(media.id);
        const stars = stats.avgStars || score100ToBotStars(media.averageScore);
        const card = {
          animeId: media.id,
          title: media.title,
          coverImage: media.cover,
          summary: cleanSynopsis(media.description, 155) || `Recommended for fans of ${reference.title}.`,
          genres: media.genres.slice(0, 3),
          ratingStars: stars,
          episodes: media.episodes || stats.fallbackEpisodes,
          year: media.year,
          source: hasCommunity ? 'community' : 'anilist',
          communityQuote: hasCommunity ? stats.bestQuote : null,
          communityAuthor: hasCommunity ? stats.bestQuoteAuthor : null,
          _priority: recRating + (hasCommunity ? 200 : 0)
        };
        if (hasCommunity) communityRecPicks.push(card);
        else anilistRecPicks.push(card);
      }

      // Enrich any mention-only community picks with AniList synopsis/episodes
      const missingMetaIds = communityRecPicks.filter((c) => !c.episodes || !c.year).map((c) => c.animeId);
      if (missingMetaIds.length) {
        const metaMap = await fetchAniListByIds(missingMetaIds);
        for (const c of communityRecPicks) {
          const meta = metaMap.get(c.animeId);
          if (meta) {
            c.title = meta.title || c.title;
            c.coverImage = meta.cover || c.coverImage;
            c.summary = cleanSynopsis(meta.description, 155) || c.summary;
            c.genres = meta.genres.length ? meta.genres.slice(0, 3) : c.genres;
            c.episodes = meta.episodes || c.episodes;
            c.year = meta.year || c.year;
            if (!c.ratingStars) c.ratingStars = score100ToBotStars(meta.averageScore);
          }
        }
      }

      const finalCommunity = communityRecPicks.slice(0, 3);
      const finalAniList = anilistRecPicks.slice(0, Math.max(2, 6 - finalCommunity.length));
      const combined = [...finalCommunity, ...finalAniList].slice(0, 6);

      if (combined.length > 0) {
        const replyText = intent.isFollowUp
          ? `More picks similar to ${reference.title}:`
          : `Because you liked ${reference.title}, here are the closest ${finalCommunity.length > 0 ? 'Community & AniList ' : 'AniList '}matches:`;
        return {
          kind: 'RESULTS',
          replyText,
          suggestions: combined,
          communityMatchCount: finalCommunity.length,
          anilistMatchCount: finalAniList.length,
          intent
        };
      }
    }
    // If AniList couldn't resolve the reference title, fall through to normal keyword search!
  }

  // =========================================================================
  // PRIORITY 1: Community Reviews (enriched with AniList metadata for accuracy)
  // =========================================================================
  const rawCommunityIds = Array.from(grouped.keys()).filter((aid) => !excludeIds.has(aid));
  // Pre-rank community IDs quickly to pick top 25 for AniList enrichment
  const preScoredCommunity = rawCommunityIds.map((animeId) => {
    const revs = grouped.get(animeId);
    const first = revs[0];
    const title = String(first.anime_title || first.animeTitle || `Anime #${animeId}`);
    const titleLower = title.toLowerCase();
    const genres = Array.from(new Set(revs.flatMap((r) => (Array.isArray(r.genres) ? r.genres : [])).filter(Boolean)));
    const genresLower = genres.map((g) => g.toLowerCase());
    let preScore = 0;

    if (intent.lower.length >= 3 && containsWholeWord(titleLower, intent.lower)) preScore += 60;
    for (const tok of intent.tokens) {
      const ct = tok.replace(/_/g, ' ');
      if (containsWholeWord(titleLower, ct)) preScore += 24;
      if (genresLower.some((g) => containsWholeWord(g, ct))) preScore += 14;
    }
    for (const g of intent.matchedGenres) {
      if (genresLower.includes(g.toLowerCase())) preScore += 18;
    }
    for (const rev of revs) {
      const noteLower = String(rev.review_notes || rev.reviewNotes || '').toLowerCase();
      if (!noteLower) continue;
      for (const tok of intent.tokens) {
        if (containsWholeWord(noteLower, tok.replace(/_/g, ' '))) preScore += 20;
      }
      for (const kw of intent.expandedKeywords) {
        if (containsWholeWord(noteLower, kw)) preScore += 10;
      }
    }
    return { animeId, preScore };
  });

  const idsToEnrich = preScoredCommunity
    .sort((a, b) => b.preScore - a.preScore)
    .slice(0, 25)
    .map((x) => x.animeId);

  const [enrichedMap, anilistRaw] = await Promise.all([
    fetchAniListByIds(idsToEnrich),
    searchAniListCandidates(intent)
  ]);

  const communityCandidates = [];
  for (const animeId of rawCommunityIds) {
    const revs = grouped.get(animeId);
    const first = revs[0];
    const meta = enrichedMap.get(animeId) || null;
    const title = meta?.title || String(first.anime_title || first.animeTitle || `Anime #${animeId}`);
    const titleLower = title.toLowerCase();
    const genres = meta?.genres?.length
      ? meta.genres
      : Array.from(new Set(revs.flatMap((r) => (Array.isArray(r.genres) ? r.genres : [])).filter(Boolean)));

    const candidateMeta = meta || {
      id: animeId,
      title,
      genres,
      tags: [],
      description: '',
      format: null,
      episodes: revs.map((r) => Number(r.total_episodes ?? r.totalEpisodes ?? 0)).find((n) => n > 0) || null,
      year: null,
      averageScore: null
    };

    if (!passesConstraints(candidateMeta, intent)) continue;

    // Score review notes + AniList metadata together using whole-word intersection
    const baseEval = scoreMediaAgainstIntent(candidateMeta, intent);
    let score = Math.max(0, baseEval.score);
    let conceptsHit = baseEval.conceptsHit;
    const matchedConceptIds = new Set();
    let reviewNoteHits = 0;
    let bestQuote = null;
    let bestQuoteAuthor = null;
    let bestQuoteScore = -1;

    for (const rev of revs) {
      const note = String(rev.review_notes || rev.reviewNotes || '').trim();
      if (!note) continue;
      const noteLower = note.toLowerCase();
      let noteScore = 0;

      if (intent.lower.length >= 4 && containsWholeWord(noteLower, intent.lower)) {
        noteScore += 40;
      }
      for (const concept of intent.matchedConcepts) {
        const hitInNote =
          concept.triggers.some((tr) => containsWholeWord(noteLower, tr.replace(/_/g, ' '))) ||
          concept.relatedWords.some((rw) => containsWholeWord(noteLower, rw));
        if (hitInNote) {
          noteScore += 28;
          matchedConceptIds.add(concept.id);
        }
      }
      for (const tok of intent.tokens) {
        if (containsWholeWord(noteLower, tok.replace(/_/g, ' '))) {
          noteScore += 20;
        }
      }

      if (noteScore > 0) {
        reviewNoteHits += 1;
        score += noteScore + Math.min(Number(rev.likes_count ?? rev.likesCount ?? 0), 8) * 1.5;
        if (noteScore > bestQuoteScore) {
          bestQuoteScore = noteScore;
          bestQuote = cleanSynopsis(note, 118);
          bestQuoteAuthor = String(rev.username || 'Member');
        }
      }
    }

    conceptsHit = Math.max(conceptsHit, matchedConceptIds.size);
    const hasRelevantMatch =
      reviewNoteHits > 0 ||
      baseEval.score >= 22 ||
      (intent.matchedConcepts.length === 0 && (intent.format || intent.maxEpisodes || intent.minEpisodes || intent.exactYear || intent.minYear || intent.maxYear || intent.highRatedOnly));

    if (!hasRelevantMatch) continue;
    // If user asked for 2+ distinct concepts, require meeting at least 1 strong concept + review or 2 concepts
    if (intent.matchedConcepts.length >= 2 && conceptsHit === 0 && reviewNoteHits === 0) continue;

    const stats = getCommunityStats(animeId);
    if (stats.avgStars !== null) {
      if (stats.avgStars >= 3.8) score += stats.avgStars * 9;
      else if (stats.avgStars >= 2.8) score += stats.avgStars * 3;
      else score -= 45;
    }
    score += Math.min(revs.length, 5) * 3;

    const stars = stats.avgStars || score100ToBotStars(meta?.averageScore);
    const summary =
      cleanSynopsis(meta?.description || '', 155) ||
      bestQuote ||
      stats.bestQuote ||
      `Highlighted in the Anime Universe community.`;

    communityCandidates.push({
      animeId,
      title,
      coverImage: meta?.cover || String(first.anime_cover_image || first.animeCoverImage || ''),
      summary,
      genres: genres.slice(0, 3),
      ratingStars: stars,
      episodes: meta?.episodes || stats.fallbackEpisodes || null,
      year: meta?.year || null,
      source: 'community',
      communityQuote: bestQuote || (reviewNoteHits > 0 ? stats.bestQuote : null),
      communityAuthor: bestQuoteAuthor || (reviewNoteHits > 0 ? stats.bestQuoteAuthor : null),
      _score: score,
      _conceptsHit: conceptsHit
    });
  }

  communityCandidates.sort((a, b) => (b._conceptsHit - a._conceptsHit) || (b._score - a._score));
  const topCommunity = communityCandidates.slice(0, 3);

  // =========================================================================
  // PRIORITY 2: AniList Candidates with Multi-Concept Intersection
  // =========================================================================
  const seenIds = new Set([...excludeIds, ...topCommunity.map((c) => c.animeId)]);
  const scoredAniList = [];

  for (const media of anilistRaw) {
    if (seenIds.has(media.id)) continue;
    const evalRes = scoreMediaAgainstIntent(media, intent);
    if (evalRes.score <= 0) continue;
    if (intent.matchedConcepts.length >= 2 && evalRes.conceptsHit === 0) continue;
    scoredAniList.push({ media, score: evalRes.score, conceptsHit: evalRes.conceptsHit });
  }

  scoredAniList.sort((a, b) => (b.conceptsHit - a.conceptsHit) || (b.score - a.score));
  const anilistSlots = Math.max(2, 6 - topCommunity.length);
  const anilistSuggestions = scoredAniList.slice(0, anilistSlots).map(({ media }) => {
    const stats = getCommunityStats(media.id);
    const stars = stats.avgStars || score100ToBotStars(media.averageScore);
    return {
      animeId: media.id,
      title: media.title,
      coverImage: media.cover,
      summary: cleanSynopsis(media.description, 155) || `Matched on AniList via ${media.genres.slice(0, 2).join(' · ') || 'your description'}.`,
      genres: media.genres.slice(0, 3),
      ratingStars: stars,
      episodes: media.episodes || stats.fallbackEpisodes,
      year: media.year,
      source: 'anilist',
      communityQuote: null,
      communityAuthor: null
    };
  });

  const combined = [...topCommunity, ...anilistSuggestions].slice(0, 6);

  // Build smart, natural summary reply describing what we understood
  const understoodParts = [];
  if (intent.matchedConcepts.length) {
    understoodParts.push(intent.matchedConcepts.slice(0, 3).map((c) => c.label).join(' + '));
  }
  if (intent.format) understoodParts.push(intent.format === 'MOVIE' ? 'Movies' : intent.format);
  if (intent.maxEpisodes) understoodParts.push(`≤${intent.maxEpisodes} eps`);
  if (intent.minEpisodes) understoodParts.push(`${intent.minEpisodes}+ eps`);
  if (intent.exactYear) understoodParts.push(`${intent.exactYear}`);
  else if (intent.minYear) understoodParts.push(`${intent.minYear}+`);
  else if (intent.maxYear) understoodParts.push(`Classic`);
  if (intent.excludedGenres.length) understoodParts.push(`no ${intent.excludedGenres[0]}`);

  const descriptor = understoodParts.length ? ` for ${understoodParts.join(' · ')}` : '';
  let replyText;
  if (combined.length > 0) {
    if (intent.isFollowUp) {
      replyText = `Here are fresh picks${descriptor}:`;
    } else if (topCommunity.length > 0 && anilistSuggestions.length > 0) {
      replyText = `Found ${topCommunity.length} Community pick${topCommunity.length > 1 ? 's' : ''} & ${anilistSuggestions.length} AniList match${anilistSuggestions.length > 1 ? 'es' : ''}${descriptor}:`;
    } else if (topCommunity.length > 0) {
      replyText = `Top Community match${topCommunity.length > 1 ? 'es' : ''}${descriptor}:`;
    } else {
      replyText = `Top AniList match${anilistSuggestions.length > 1 ? 'es' : ''}${descriptor}:`;
    }
  } else {
    replyText = intent.isFollowUp
      ? `That's all the fresh matches I found${descriptor}. Try tweaking the vibe or naming an anime you liked!`
      : `Couldn't find a strong match for "${intent.raw}". Try a vibe like "dark psychological thriller", "short isekai no romance", or "similar to Solo Leveling".`;
  }

  return {
    kind: combined.length > 0 ? 'RESULTS' : 'NO_MATCH',
    replyText,
    suggestions: combined,
    communityMatchCount: topCommunity.length,
    anilistMatchCount: anilistSuggestions.length,
    intent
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
      text: 'Describe any anime vibe, trope, or title (like "similar to Solo Leveling" or "short dark mystery") — I check Community reviews first, then AniList.',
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
  pushedHistory: false,
  lastIntent: null,
  shownAnimeIds: new Set(),
  onSelectAnime: null,
  getCommunityReviews: null,
  messages: createFreshMessages()
};

function clearPreviousBotChat() {
  botSession.messages = createFreshMessages();
  botSession.draft = '';
  botSession.isSearching = false;
  botSession.mood = 'what';
  botSession.lastIntent = null;
  botSession.shownAnimeIds.clear();
}

// Automatically clear previous chat when app/tab is closed or hidden
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    clearPreviousBotChat();
    if (botSession.isOpen) closeCommunityBotModal({ skipHistoryBack: true });
  });
  window.addEventListener('beforeunload', () => {
    clearPreviousBotChat();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearPreviousBotChat();
      if (botSession.isOpen) closeCommunityBotModal({ skipHistoryBack: true });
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
        closeCommunityBotModal({ skipHistoryBack: true });
        if (typeof botSession.onSelectAnime === 'function') {
          botSession.onSelectAnime(aid);
        }
      }
    };
  });

  requestAnimationFrame(() => {
    const latestResultsEl = listEl.querySelector('[data-bot-latest-results="1"]');
    if (latestResultsEl && !botSession.isSearching) {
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
    result = await findAnimeByKeywords(query, reviews, {
      lastIntent: botSession.lastIntent,
      excludeIds: Array.from(botSession.shownAnimeIds)
    });
  } catch {
    result = {
      kind: 'NO_MATCH',
      replyText: 'Connection hiccup — please try again in a second.',
      suggestions: [],
      communityMatchCount: 0,
      anilistMatchCount: 0,
      intent: botSession.lastIntent
    };
  }

  botSession.isSearching = false;

  if (result.intent && (result.kind === 'RESULTS' || result.kind === 'NO_MATCH')) {
    if (!result.intent.isFollowUp) {
      botSession.shownAnimeIds.clear();
    }
    botSession.lastIntent = result.intent;
  }

  if (result.suggestions.length > 0) {
    result.suggestions.forEach((s) => botSession.shownAnimeIds.add(s.animeId));
    botSession.messages.push({
      id: `b_${Date.now()}`,
      isUser: false,
      mood: 'here',
      text: result.replyText,
      suggestions: result.suggestions
    });
    setBotMood('here', { resetIdle: true });
  } else {
    botSession.messages.push({
      id: `b_${Date.now()}`,
      isUser: false,
      mood: 'what',
      text: result.replyText || `No strong match for "${query}". Try another vibe or title.`,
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

export function closeCommunityBotModal({ skipHistoryBack = false } = {}) {
  const wasPushed = botSession.pushedHistory;
  botSession.pushedHistory = false;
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

  // Pop the lightweight modal history entry cleanly if closed via button/Escape/Tauri Back
  if (!skipHistoryBack && wasPushed && typeof window !== 'undefined' && window.history?.state?.auBotModal) {
    try {
      window.history.back();
    } catch (_) {}
  }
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

  // Push a lightweight history entry so Browser / PWA hardware Back closes the bot smoothly
  if (typeof window !== 'undefined' && !window.history?.state?.auBotModal) {
    try {
      window.history.pushState({ auBotModal: true }, '', window.location.hash || '#/community');
      botSession.pushedHistory = true;
    } catch (_) {
      botSession.pushedHistory = false;
    }
  }

  const root = document.createElement('div');
  root.id = 'comm-bot-modal-root';
  root.className = 'comm-bot-backdrop';
  root.innerHTML = `
    <div class="comm-bot-sheet" role="dialog" aria-modal="true" aria-label="Anime Scout">
      <div class="comm-bot-orb comm-bot-orb-1" aria-hidden="true"></div>
      <div class="comm-bot-orb comm-bot-orb-2" aria-hidden="true"></div>

      <header class="comm-bot-header comm-bot-header-slim">
        <div class="comm-bot-header-left">
          <button type="button" class="comm-bot-close-btn comm-bot-back-btn" id="comm-bot-back-btn" aria-label="Back to Community" title="Back">←</button>
          <h2 class="serif-heading comm-bot-title">Anime <em>Scout</em></h2>
        </div>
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
          placeholder="Describe anime or say 'like Solo Leveling'…"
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

  const backBtn = document.getElementById('comm-bot-back-btn');
  if (backBtn) backBtn.onclick = () => closeCommunityBotModal();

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
