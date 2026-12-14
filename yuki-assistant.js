// ============================================================================
// YUKI — Anime Universe AI Character & Personal Assistant (Web / Tauri Module)
// Lives inside the Community tab floating emoji orb.
// Multi-layer resilient architecture:
//   1. Supabase Edge Function `/functions/v1/yuki-chat` (multi-turn Gemini AI)
//   2. Same-origin `/api/gemini` proxy (true multi-turn alternating contents +
//      anti-repetition diversity retry)
//   3. Context-aware local conversation engine (topic tracking, follow-ups,
//      sarcasm, pushback, banter, anti-repetition ring buffer, gated AniList)
// Expressions: Supabase Storage bucket `yuki_bot_emojis` (21 emotions, 4-turn
// anti-repeat cooldown, broken-URL tracking, transparent inline sticker UI)
// ============================================================================

const YUKI_EXPR_CACHE_KEY = 'au_yuki_expressions_cache_v4';
const YUKI_SETTINGS_LOCAL_KEY = 'au_yuki_settings_local_v1';
const YUKI_CHAT_HISTORY_KEY = 'au_yuki_chat_history_v1';
const YUKI_EXPR_TTL_MS = 20 * 60 * 1000;
const YUKI_MAX_PERSISTED_MESSAGES = 40;
const YUKI_BUCKETS = ['yuki_bot_emojis', 'yuki-bot-emojis'];

const FALLBACK_ASSETS = {
  neutral: '/assets/aistudio/what_d40199d3.png',
  happy: '/assets/aistudio/here_c80bf7f0.png',
  excited: '/assets/aistudio/here_c80bf7f0.png',
  laughing: '/assets/aistudio/here_c80bf7f0.png',
  embarrassed: '/assets/aistudio/surprised_c68b6a3f.png',
  tsundere: '/assets/aistudio/what_d40199d3.png',
  annoyed: '/assets/aistudio/what_d40199d3.png',
  angry: '/assets/aistudio/surprised_c68b6a3f.png',
  frustrated: '/assets/aistudio/surprised_c68b6a3f.png',
  sad: '/assets/aistudio/sleepy_05ef3b19.png',
  worried: '/assets/aistudio/what_d40199d3.png',
  surprised: '/assets/aistudio/surprised_c68b6a3f.png',
  confused: '/assets/aistudio/what_d40199d3.png',
  curious: '/assets/aistudio/what_d40199d3.png',
  thinking: '/assets/aistudio/what_d40199d3.png',
  sleepy: '/assets/aistudio/sleepy_05ef3b19.png',
  celebrating: '/assets/aistudio/here_c80bf7f0.png',
  sarcastic: '/assets/aistudio/here_c80bf7f0.png',
  smug: '/assets/aistudio/here_c80bf7f0.png',
  mischievous: '/assets/aistudio/here_c80bf7f0.png',
  disbelief: '/assets/aistudio/surprised_c68b6a3f.png'
};

const VALID_EMOTIONS = new Set(Object.keys(FALLBACK_ASSETS));

const EMOTION_SYNONYMS = {
  blush: 'embarrassed',
  blushing: 'embarrassed',
  flustered: 'embarrassed',
  shy: 'embarrassed',
  pout: 'tsundere',
  pouting: 'tsundere',
  defensive: 'tsundere',
  teasing: 'mischievous',
  playful: 'mischievous',
  smirk: 'smug',
  cocky: 'smug',
  proud: 'smug',
  snarky: 'sarcastic',
  eyeroll: 'disbelief',
  unimpressed: 'disbelief',
  skeptical: 'disbelief',
  shocked: 'surprised',
  amazed: 'excited',
  hyped: 'excited',
  irritated: 'annoyed',
  mad: 'angry',
  furious: 'angry',
  caring: 'worried',
  concerned: 'worried',
  comforting: 'worried',
  disappointed: 'sad',
  tired: 'sleepy',
  bored: 'sleepy',
  pondering: 'thinking',
  explaining: 'thinking',
  intrigued: 'curious',
  interested: 'curious',
  funny: 'laughing',
  amused: 'laughing'
};

const RELATED_EMOTIONS = {
  smug: ['sarcastic', 'mischievous', 'tsundere', 'happy'],
  sarcastic: ['smug', 'mischievous', 'annoyed', 'tsundere'],
  mischievous: ['smug', 'sarcastic', 'laughing', 'happy'],
  disbelief: ['annoyed', 'surprised', 'confused', 'sarcastic'],
  frustrated: ['angry', 'annoyed', 'tsundere'],
  angry: ['frustrated', 'annoyed', 'tsundere'],
  annoyed: ['disbelief', 'tsundere', 'frustrated', 'sarcastic'],
  tsundere: ['annoyed', 'embarrassed', 'smug', 'sarcastic'],
  embarrassed: ['tsundere', 'surprised', 'happy'],
  excited: ['happy', 'celebrating', 'laughing'],
  celebrating: ['excited', 'happy', 'smug', 'laughing'],
  laughing: ['mischievous', 'happy', 'sarcastic', 'excited'],
  happy: ['excited', 'celebrating', 'laughing', 'neutral'],
  curious: ['thinking', 'confused', 'surprised', 'neutral'],
  thinking: ['curious', 'confused', 'neutral'],
  confused: ['curious', 'disbelief', 'thinking', 'surprised'],
  surprised: ['disbelief', 'confused', 'excited'],
  worried: ['sad', 'neutral'],
  sad: ['worried', 'sleepy', 'neutral'],
  sleepy: ['neutral', 'annoyed', 'sad'],
  neutral: ['thinking', 'curious', 'tsundere', 'happy']
};

function normalizeEmotion(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (VALID_EMOTIONS.has(clean)) return clean;
  if (EMOTION_SYNONYMS[clean]) return EMOTION_SYNONYMS[clean];
  return 'neutral';
}

const DEFAULT_SETTINGS = {
  enabled: true,
  proactive_enabled: true,
  notifications_enabled: true,
  reminders_enabled: false,
  checkin_enabled: false,
  quiet_hours_start: 22,
  quiet_hours_end: 8,
  animate_expressions: true,
  personality_intensity: 'classic',
  preferred_language: ''
};

const YUKI_LANGUAGE_PRESETS = [
  { code: 'en', label: 'English' },
  { code: 'hinglish', label: 'Hinglish' },
  { code: 'hi', label: 'हिंदी' },
  { code: 'ja', label: '日本語' },
  { code: 'es', label: 'Español' }
];

const YUKI_CUSTOM_LANGUAGES = [
  ['french', 'French'],
  ['german', 'German'],
  ['korean', 'Korean'],
  ['tamil', 'Tamil'],
  ['telugu', 'Telugu'],
  ['marathi', 'Marathi'],
  ['bengali', 'Bengali'],
  ['bangla', 'Bengali'],
  ['gujarati', 'Gujarati'],
  ['punjabi', 'Punjabi'],
  ['urdu', 'Urdu'],
  ['malayalam', 'Malayalam'],
  ['kannada', 'Kannada'],
  ['indonesian', 'Indonesian'],
  ['portuguese', 'Portuguese'],
  ['arabic', 'Arabic'],
  ['russian', 'Russian'],
  ['italian', 'Italian'],
  ['turkish', 'Turkish'],
  ['chinese', 'Chinese'],
  ['mandarin', 'Chinese'],
  ['thai', 'Thai'],
  ['vietnamese', 'Vietnamese'],
  ['tagalog', 'Tagalog'],
  ['filipino', 'Filipino']
];

function safeStorageGet(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch (_) {}
}

function safeStorageRemove(key) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch (_) {}
}

function normalizeYukiLanguage(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'en' || lower === 'eng' || lower === 'english') return 'en';
  if (lower === 'hinglish' || lower === 'hindi english' || lower === 'hindi-english') return 'hinglish';
  if (lower === 'hi' || lower === 'hindi' || clean === 'हिंदी' || clean === 'हिन्दी') return 'hi';
  if (lower === 'ja' || lower === 'jp' || lower === 'japanese' || lower === 'nihongo' || clean === '日本語') return 'ja';
  if (lower === 'es' || lower === 'spanish' || lower === 'espanol' || lower === 'español') return 'es';
  const custom = YUKI_CUSTOM_LANGUAGES.find(([k]) => k === lower);
  if (custom) return custom[1];
  return (clean.charAt(0).toUpperCase() + clean.slice(1)).slice(0, 32);
}

function getYukiLanguageLabel(code) {
  const norm = normalizeYukiLanguage(code);
  if (!norm) return 'Language';
  return YUKI_LANGUAGE_PRESETS.find((p) => p.code === norm)?.label || norm;
}

function parseYukiLanguageIntent(rawMessage, awaitingInitial) {
  const trimmed = String(rawMessage || '').trim();
  if (!trimmed) return { type: 'none' };
  const lower = trimmed.toLowerCase();
  const cleaned = lower.replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();

  const matchDirect = () => {
    if (['en', 'eng', 'english', 'in english'].includes(cleaned)) return 'en';
    if (['hinglish', 'in hinglish', 'hindi english'].includes(cleaned)) return 'hinglish';
    if (['hi', 'hindi', 'in hindi'].includes(cleaned) || trimmed === 'हिंदी' || trimmed === 'हिन्दी') return 'hi';
    if (['ja', 'jp', 'japanese', 'in japanese', 'nihongo'].includes(cleaned) || trimmed === '日本語') return 'ja';
    if (['es', 'spanish', 'espanol', 'in spanish'].includes(cleaned) || lower === 'español') return 'es';
    const c = YUKI_CUSTOM_LANGUAGES.find(([k]) => cleaned === k || cleaned === `in ${k}`);
    return c ? c[1] : null;
  };

  const direct = matchDirect();
  if (direct && (awaitingInitial || trimmed.split(/\s+/).length <= 3)) {
    return { type: 'set', language: direct };
  }

  const switchCue =
    /(change|switch|set|use|talk|speak|chat|reply|respond|bolo|bol|baat|bhasha|language|lang)/.test(lower) ||
    /(भाषा|बदल|हिंदी में|हिन्दी में|日本語で|español)/.test(trimmed);

  if (switchCue) {
    let found = null;
    if (/\bhinglish\b/.test(lower)) found = 'hinglish';
    else if (/\b(hindi|devanagari)\b/.test(lower) || trimmed.includes('हिंदी') || trimmed.includes('हिन्दी')) found = 'hi';
    else if (/\benglish\b/.test(lower)) found = 'en';
    else if (/\b(japanese|nihongo)\b/.test(lower) || trimmed.includes('日本語')) found = 'ja';
    else if (/\b(spanish|espanol|español)\b/.test(lower)) found = 'es';
    else {
      const custom = YUKI_CUSTOM_LANGUAGES.find(([k]) => new RegExp(`\\b${k}\\b`).test(lower));
      if (custom) found = custom[1];
    }
    if (found) return { type: 'set', language: found };
    if (
      /\b(change|switch|different|other|reset|badlo|badal)\b.*\b(language|lang|bhasha)\b|\b(language|lang|bhasha)\b.*\b(change|switch|badlo|badal)\b|भाषा बदल/.test(
        lower
      )
    ) {
      return { type: 'ask' };
    }
  }
  return { type: 'none' };
}

function detectLanguageFromText(rawMessage) {
  const trimmed = String(rawMessage || '').trim();
  if (/[\u0900-\u097F]/.test(trimmed)) return 'hi';
  if (/[\u3040-\u30FF\u4E00-\u9FFF]/.test(trimmed)) return 'ja';
  const lower = trimmed.toLowerCase();
  const hinglishHits = (
    lower.match(
      /\b(bhai|yaar|koi|accha|achha|acha|batao|bata|dekhu|dekhna|dekho|kya|hai|hain|mujhe|mera|meri|nahi|nahin|haan|karo|kaise|kaisa|mast|baat|kar|tum|aap|aur|bahut|badiya|badhiya|abhi|thoda|kuch|chahiye|pasand|samajh|bol|bolo|dost|kyu|kyun|sachi|bakwas)\b/g
    ) || []
  ).length;
  if (hinglishHits >= 2) return 'hinglish';
  const esHits = (
    lower.match(/\b(hola|que|qué|como|cómo|recomienda|recomiéndame|ver|quiero|bueno|gracias|por favor|algo|mejor)\b/g) || []
  ).length;
  if (esHits >= 2) return 'es';
  return 'en';
}

function getYukiFirstAskText() {
  return "Hey—before I start roasting your takes, which language are we talking in? Pick one below or type any language, and I'll remember it until you switch.";
}

function getYukiWelcomeText(langCode) {
  switch (normalizeYukiLanguage(langCode)) {
    case 'hinglish':
      return 'Oh, aakhir yaad aa hi gayi meri. Chalo bolo, aaj kis baat pe aaye ho.';
    case 'hi':
      return 'आखिरकार मेरी याद आ ही गई। बोलो, आज क्या बात है।';
    case 'ja':
      return 'べ、別に待ってたわけじゃないし。で、何の用？';
    case 'es':
      return 'Vaya, por fin apareces. Suelta lo que traes hoy.';
    default:
      return "Took you long enough to show up. Go on then, I'm listening.";
  }
}

function getYukiLanguageConfirmedText(langCode) {
  const norm = normalizeYukiLanguage(langCode);
  switch (norm) {
    case 'hinglish':
      return 'Done, Hinglish locked in. Jab tak tum khud change na karo, yahi chalega.';
    case 'hi':
      return 'पक्का, हिंदी तय रही। जब तक तुम खुद न बदलो, यही चलेगी।';
    case 'ja':
      return '了解、日本語でいくね。変えるまでちゃんと覚えておくよ。';
    case 'es':
      return 'Hecho, nos quedamos en español hasta que tú digas.';
    case 'en':
      return 'Locked in—English it is until you tell me otherwise.';
    default:
      return `Locked in—I'll stick to ${norm} until you change it.`;
  }
}

function getYukiAskChangeLangText(langCode) {
  switch (normalizeYukiLanguage(langCode)) {
    case 'hinglish':
      return 'Sure—kaunsi language mein switch karna hai? Neeche se choose karo ya type kar do.';
    case 'hi':
      return 'ठीक है—किस भाषा में बदलना है? नीचे से चुन लो या लिख दो।';
    case 'ja':
      return 'いいよ、どの言語に切り替える？下から選ぶか入力してね。';
    case 'es':
      return 'Claro—¿a qué idioma cambiamos? Elige abajo o escribe el que prefieras.';
    default:
      return 'Sure—which language do you want to switch to? Pick one below or type it out.';
  }
}

function getYukiResetText(langCode) {
  switch (normalizeYukiLanguage(langCode)) {
    case 'hinglish':
      return 'Memory clean. Fresh start—par is baar kuch interesting leke aana.';
    case 'hi':
      return 'मेमोरी साफ हो गई। नई शुरुआत—इस बार कुछ दिलचस्प लेकर आना।';
    case 'ja':
      return 'リセット完了。心機一転、面白い話を持ってきてよね。';
    case 'es':
      return 'Borrón y cuenta nueva. Esta vez tráeme algo interesante.';
    default:
      return 'Clean slate. Fresh start—try to bring something interesting this time.';
  }
}

function getYukiInputPlaceholder(langCode, enabled) {
  if (!enabled) return 'Enable Yuki in Settings to chat';
  switch (normalizeYukiLanguage(langCode)) {
    case 'hinglish':
      return 'Yuki ko message likho…';
    case 'hi':
      return 'युकी को संदेश लिखें…';
    case 'ja':
      return 'ユキにメッセージ…';
    case 'es':
      return 'Escribe a Yuki…';
    case '':
      return 'Pick a language or type one…';
    default:
      return 'Message Yuki…';
  }
}

function buildYukiLanguageInstruction(langCode) {
  const norm = normalizeYukiLanguage(langCode) || 'en';
  if (norm === 'hinglish') {
    return "LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational Hinglish (casual Hindi mixed with natural English words, written ONLY in Roman/Latin script — e.g. 'Arey, itna confidence kaha se laate ho?'). Do NOT use Devanagari script.";
  }
  if (norm === 'hi') {
    return 'LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational Hindi using Devanagari script (हिंदी).';
  }
  if (norm === 'ja') {
    return 'LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural casual Japanese (日本語).';
  }
  if (norm === 'es') {
    return 'LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational Spanish (Español).';
  }
  if (norm === 'en') {
    return 'LANGUAGE REQUIREMENT (MANDATORY): Respond in natural conversational English.';
  }
  return `LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational ${norm}.`;
}

function buildInitialYukiMessages(preferredLang) {
  const norm = normalizeYukiLanguage(preferredLang);
  if (!norm) {
    return [
      {
        id: 'yuki_welcome',
        isUser: false,
        text: getYukiFirstAskText(),
        emotion: 'curious',
        expressionId: 'curious',
        expressionUrl: null,
        spoilerWarning: false,
        animeCards: [],
        proposedAction: null,
        isProactive: false,
        showLanguagePicker: true
      }
    ];
  }
  return [
    {
      id: 'yuki_welcome',
      isUser: false,
      text: getYukiWelcomeText(norm),
      emotion: 'smug',
      expressionId: 'smug',
      expressionUrl: null,
      spoilerWarning: false,
      animeCards: [],
      proposedAction: null,
      isProactive: false,
      showLanguagePicker: false
    }
  ];
}

const DEFAULT_MEMORY = {
  favorite_anime: [],
  favorite_genres: [],
  disliked_genres: [],
  favorite_characters: [],
  previous_recommendations: [],
  ongoing_topics: [],
  conversation_preferences: '',
  mood_note: ''
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inferCategoryFromPath(path) {
  const n = String(path || '').toLowerCase();
  if (/(blush|embarrass|shy|fluster|bashful|uwu|flirt|heart|love|affection|cute_shy)/.test(n)) return 'embarrassed';
  if (/(tsun|hmph|pout|refus|baka|defensive|cross_arms|glare|stubborn)/.test(n)) return 'tsundere';
  if (/(smug|smirk|cocky|confident|heh|superior|flex|sunglass)/.test(n)) return 'smug';
  if (/(mischiev|evil|plotting|schem|troll|devil|sneak|wink|teas)/.test(n)) return 'mischievous';
  if (/(sarcas|sass|irony|deadpan|mock|snark)/.test(n)) return 'sarcastic';
  if (/(disbelief|disgust|bruh|seriously|really|eyeroll|roll|unimpress|wtf|stare|staring|judge|skeptic|doubt)/.test(n)) return 'disbelief';
  if (/(laugh|lol|haha|giggle|chuckle|lmao|hehe|rofl|cackle)/.test(n)) return 'laughing';
  if (/(celebrat|proud|motivat|salut|victory|win|yay|party|cheer|trophy|crown|confetti)/.test(n)) return 'celebrating';
  if (/(excit|eager|hype|sparkle|wow_happy|thrill|starry|pump|woah_happy)/.test(n)) return 'excited';
  if (/(happy|smile|joy|glad|beam|cheerful|delight|bright|peace|thumbs|greet|wav|approv|agree|reliev)/.test(n)) return 'happy';
  if (/(frustrat|sigh|groan|facepalm|stress|headache|exasperat|ugh)/.test(n)) return 'frustrated';
  if (/(angry|mad|rage|furious|fume|yell|shout|explode|steam|fire|angy)/.test(n)) return 'angry';
  if (/(annoy|irritat|done|meh|grumpy|bored_annoy)/.test(n)) return 'annoyed';
  if (/(worr|nervous|care|concern|comfort|gentle|pat|hug|sorry|soft|sympath|warm|kind)/.test(n)) return 'worried';
  if (/(sad|cry|tear|depress|disappoint|sob|gloom|down|hurt|lonely)/.test(n)) return 'sad';
  if (/(surpris|shock|gasp|whoa|omg|stunn|wide|panic|alarm|ehh|wow|what_shock)/.test(n)) return 'surprised';
  if (/(curious|intrigu|interest|peek|lean|wonder|ooh)/.test(n)) return 'curious';
  if (/(confus|question|huh|what|tilt|puzzle|lost|eh\b)/.test(n)) return 'confused';
  if (/(think|pensive|hmm|explain|smart|glasses|idea|read|book|study|note|ponder|analyz)/.test(n)) return 'thinking';
  if (/(sleep|tired|yawn|zzz|nap|drowsy|exhaust|bed|blanket|lazy|snooze)/.test(n)) return 'sleepy';
  return 'neutral';
}

function slugFromPath(path) {
  const base = String(path || '').replace(/\.[^.]+$/, '');
  return base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 96) || 'yuki_neutral';
}

function readLocalSettings() {
  try {
    const raw = safeStorageGet(YUKI_SETTINGS_LOCAL_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeLocalSettings(settings) {
  try {
    safeStorageSet(YUKI_SETTINGS_LOCAL_KEY, JSON.stringify(settings));
  } catch (_) {}
}

function readPersistedChatMessages() {
  try {
    const raw = safeStorageGet(YUKI_CHAT_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.length) return [];
    return arr
      .filter((m) => m && typeof m.text === 'string' && m.text.trim())
      .slice(-YUKI_MAX_PERSISTED_MESSAGES)
      .map((m, idx) => ({
        id: String(m.id || `yuki_restored_${idx}`),
        isUser: Boolean(m.isUser),
        text: String(m.text),
        emotion: normalizeEmotion(m.emotion || 'neutral'),
        expressionId: String(m.expressionId || m.emotion || 'neutral'),
        expressionUrl: m.expressionUrl ? String(m.expressionUrl) : null,
        showExpression: Boolean(m.showExpression),
        inlineEmojis: m.inlineEmojis && typeof m.inlineEmojis === 'object' ? { ...m.inlineEmojis } : {},
        spoilerWarning: Boolean(m.spoilerWarning),
        spoilerRevealed: m.spoilerRevealed !== undefined ? Boolean(m.spoilerRevealed) : !m.spoilerWarning,
        animeCards: Array.isArray(m.animeCards) ? m.animeCards : [],
        proposedAction: m.proposedAction || null,
        isProactive: Boolean(m.isProactive),
        showLanguagePicker: Boolean(m.showLanguagePicker)
      }));
  } catch {
    return [];
  }
}

function persistChatMessages(messages) {
  try {
    const compact = (messages || []).slice(-YUKI_MAX_PERSISTED_MESSAGES).map((m) => ({
      id: m.id,
      isUser: Boolean(m.isUser),
      text: m.text,
      emotion: m.emotion || 'neutral',
      expressionId: m.expressionId || 'neutral',
      expressionUrl: m.expressionUrl || null,
      showExpression: Boolean(m.showExpression),
      inlineEmojis: m.inlineEmojis && typeof m.inlineEmojis === 'object' ? m.inlineEmojis : {},
      spoilerWarning: Boolean(m.spoilerWarning),
      spoilerRevealed: Boolean(m.spoilerRevealed),
      animeCards: Array.isArray(m.animeCards) ? m.animeCards : [],
      proposedAction: m.proposedAction || null,
      isProactive: Boolean(m.isProactive),
      showLanguagePicker: Boolean(m.showLanguagePicker)
    }));
    safeStorageSet(YUKI_CHAT_HISTORY_KEY, JSON.stringify(compact));
  } catch (_) {}
}

function clearPersistedChatMessages() {
  safeStorageRemove(YUKI_CHAT_HISTORY_KEY);
}

// ============================================================================
// ANTI-REPETITION, TOPIC CONTINUITY & TEXT SANITIZATION UTILITIES
// ============================================================================

const INLINE_EMOJI_TOKEN_REGEX = /\[\[emoji:([a-zA-Z0-9_-]{1,64})\]\]/g;
const LOOSE_EMOJI_TOKEN_REGEX = /\[\[emoji:([a-zA-Z0-9_-]{1,64})\]\]|\[emoji:([a-zA-Z0-9_-]{1,64})\]|:(yuki_[a-zA-Z0-9_-]{1,56}):/g;
const UNICODE_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu;

const UNICODE_TO_EMOTION = [
  [/[😂🤣😆😹]/u, 'laughing'],
  [/[😏😎😌😈]/u, 'smug'],
  [/[😒🙄😑🤨]/u, 'annoyed'],
  [/[😠😡🤬💢]/u, 'angry'],
  [/[😳😊🥺💕❤️🩷]/u, 'embarrassed'],
  [/[😤]/u, 'tsundere'],
  [/[😢😭😔😞💔]/u, 'sad'],
  [/[😟😰😨🫂]/u, 'worried'],
  [/[😱😮😲🤯❗]/u, 'surprised'],
  [/[🤔🧐💭]/u, 'thinking'],
  [/[😕❓🤷]/u, 'confused'],
  [/[😴🥱💤]/u, 'sleepy'],
  [/[🎉🥳🙌🏆✨🔥]/u, 'celebrating'],
  [/[😁😄😃😀🙂]/u, 'happy'],
  [/[🤩⚡]/u, 'excited'],
  [/[😜😝🤪😉]/u, 'mischievous']
];

function stripInlineEmojiTokens(text) {
  return String(text || '')
    .replace(LOOSE_EMOJI_TOKEN_REGEX, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim();
}

function containsInlineEmojiToken(text) {
  INLINE_EMOJI_TOKEN_REGEX.lastIndex = 0;
  return INLINE_EMOJI_TOKEN_REGEX.test(String(text || ''));
}

function normalizeForSimilarity(text) {
  return stripInlineEmojiTokens(text)
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\u3040-\u30ff\u4e00-\u9fff\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GENERIC_CHATBOT_FILLER_PATTERNS = [
  /\bwhat should we do next\b/i,
  /\bab kya scene hai\b/i,
  /\bnext kya scene hai\b/i,
  /\btell me more\b/i,
  /\bwhat are you thinking\b/i,
  /\bokay,?\s*got it\b/i,
  /\banything else\??\b/i,
  /\bso,?\s*what next\b/i,
  /\bab ispe tum kya karne ka soch rahe ho\b/i,
  /\bthoda aur explain karo\b/i,
  /\bgive me a bit more context\b/i
];

function isGenericChatbotFiller(text) {
  const clean = stripInlineEmojiTokens(text);
  if (!clean) return true;
  return GENERIC_CHATBOT_FILLER_PATTERNS.some((rx) => rx.test(clean));
}

function isTooSimilarToRecent(candidate, recentReplies) {
  const normCand = normalizeForSimilarity(candidate);
  if (!normCand || isGenericChatbotFiller(candidate)) return true;
  const candWords = normCand.split(' ').filter((w) => w.length >= 2);
  const candSet = new Set(candWords);
  const candPrefix = candWords.slice(0, 5).join(' ');

  for (const prev of (recentReplies || []).slice(-8)) {
    const normPrev = normalizeForSimilarity(prev);
    if (!normPrev) continue;
    if (normCand === normPrev) return true;
    const prevWords = normPrev.split(' ').filter((w) => w.length >= 2);
    if (candWords.length >= 5 && prevWords.length >= 5 && candPrefix === prevWords.slice(0, 5).join(' ')) {
      return true;
    }
    const prevSet = new Set(prevWords);
    let overlap = 0;
    for (const w of candSet) {
      if (prevSet.has(w)) overlap++;
    }
    const union = candSet.size + prevSet.size - overlap;
    if (union > 0 && overlap / union >= 0.58) return true;
  }
  return false;
}

function stripRedundantUnicodeEmojis(text, hasCharacterExpression) {
  if (!hasCharacterExpression) return String(text || '').trim();
  const stripped = String(text || '')
    .replace(UNICODE_EMOJI_REGEX, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim();
  return stripped || String(text || '').trim();
}

function decideEmojiDisplayMode(
  emotion,
  userMessage,
  replyText,
  historyMessages,
  hasRealBucketAsset,
  modelSuggestedInclude = null,
  modelSuggestedMode = null,
  hasInlineTokensInText = false
) {
  if (!hasRealBucketAsset) return 'none';
  if (modelSuggestedInclude === false) return 'none';

  const cat = normalizeEmotion(emotion);
  const plainReply = stripInlineEmojiTokens(replyText);
  const lowerMsg = String(userMessage || '').toLowerCase();

  // Keep long factual/technical answers clean unless model explicitly placed an inline token
  const isHeavyFactual =
    plainReply.length > 260 &&
    ['thinking', 'curious', 'neutral'].includes(cat) &&
    !/\b(roast|joke|funny|cute|baka|idiot|stupid|love|smart)\b/.test(lowerMsg);
  if (isHeavyFactual && !hasInlineTokensInText) return 'none';

  if (cat === 'neutral' && !hasInlineTokensInText && modelSuggestedMode !== 'inline' && modelSuggestedMode !== 'sticker') {
    return 'none';
  }

  const recentBot = (historyMessages || []).filter((m) => m && !m.isUser).slice(-2);
  const consecutiveStickers = recentBot.length === 2 && recentBot.every((m) => Boolean(m.showExpression));

  const stickerPriority = new Set([
    'angry', 'surprised', 'worried', 'sad', 'celebrating', 'sleepy', 'frustrated', 'disbelief'
  ]);
  const inlinePriority = new Set([
    'smug', 'sarcastic', 'mischievous', 'laughing', 'embarrassed',
    'tsundere', 'annoyed', 'happy', 'excited', 'curious', 'confused', 'thinking'
  ]);
  const peakStickerOverride = new Set(['angry', 'surprised', 'worried', 'sad']);

  // Respect explicit inline tokens already placed inside the sentence
  if (hasInlineTokensInText || modelSuggestedMode === 'inline') {
    return 'inline';
  }

  if (modelSuggestedMode === 'sticker') {
    if (consecutiveStickers && !peakStickerOverride.has(cat)) return 'inline';
    return 'sticker';
  }
  if (modelSuggestedMode === 'none') {
    return 'none';
  }

  const hash = Math.abs(
    Array.from(`${userMessage || ''}|${plainReply}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)
  );

  // Big standalone emotional beats -> normal reaction sticker (unless two stickers just fired)
  if (stickerPriority.has(cat)) {
    if (consecutiveStickers && !peakStickerOverride.has(cat)) return 'inline';
    if (plainReply.length > 150 && !peakStickerOverride.has(cat)) return 'inline';
    return 'sticker';
  }

  // Banter, teasing, blushing, laughs, casual reactions -> inline inside sentence (occasionally sticker for short punchy beats)
  if (inlinePriority.has(cat)) {
    if (!consecutiveStickers && plainReply.length <= 75 && ['embarrassed', 'laughing', 'excited'].includes(cat) && hash % 3 === 0) {
      return 'sticker';
    }
    return 'inline';
  }

  return modelSuggestedInclude === true ? 'inline' : 'none';
}

function shouldAttachInlineExpression(emotion, userMessage, replyText, historyMessages, hasRealBucketAsset, modelSuggestedInclude = null) {
  return (
    decideEmojiDisplayMode(
      emotion,
      userMessage,
      replyText,
      historyMessages,
      hasRealBucketAsset,
      modelSuggestedInclude,
      null,
      containsInlineEmojiToken(replyText)
    ) !== 'none'
  );
}

function insertInlineEmojiNaturally(text, expressionId) {
  const clean = String(text || '').trim();
  const token = `[[emoji:${expressionId}]]`;
  if (!clean) return token;
  const sentenceSplit = clean.match(/^([^.!?।。]{8,85}[.!?।。])(\s+.+)$/);
  if (sentenceSplit) {
    const first = sentenceSplit[1].trimEnd();
    const rest = sentenceSplit[2].trimStart();
    const hash = Math.abs(Array.from(clean).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 13));
    if (hash % 2 === 0) {
      return `${first} ${token} ${rest}`;
    }
  }
  return `${clean} ${token}`;
}

/**
 * Resolves a Yuki reply using real `yuki_bot_emojis` images in two natural modes:
 * - "inline": crisp transparent character emoji(s) embedded inside sentences via `[[emoji:<id>]]`
 * - "sticker": larger standalone reaction sticker beside the bubble for big emotional beats
 * - "none": plain text (no emoji clutter)
 */
function resolveMessageWithBucketEmojis({
  rawText,
  emotion,
  userMessage = '',
  historyMessages = null,
  preferredExpressionId = null,
  serverResolvedUrl = null,
  serverInlineEmojis = null,
  modelSuggestedInclude = null,
  modelSuggestedMode = null,
  catalogOverride = null,
  brokenUrlsOverride = null
}) {
  const cat = normalizeEmotion(emotion);
  const broken = brokenUrlsOverride || yukiStore.brokenExprUrls;
  const catalog = Array.isArray(catalogOverride)
    ? catalogOverride.filter((e) => e?.url && !broken.has(e.url))
    : getUsableCatalog();
  const history = Array.isArray(historyMessages) ? historyMessages : yukiStore.messages;

  // Build effective catalog merging any server-resolved URLs
  const effectiveCatalog = [...catalog];
  const seenIds = new Set(effectiveCatalog.map((e) => String(e.id || '').toLowerCase()));
  if (serverResolvedUrl && preferredExpressionId && !broken.has(serverResolvedUrl) && !seenIds.has(String(preferredExpressionId).toLowerCase())) {
    effectiveCatalog.push({ id: preferredExpressionId, category: cat, url: serverResolvedUrl, storage_path: preferredExpressionId });
    seenIds.add(String(preferredExpressionId).toLowerCase());
  }
  if (serverInlineEmojis && typeof serverInlineEmojis === 'object') {
    for (const [k, u] of Object.entries(serverInlineEmojis)) {
      if (k && u && !broken.has(u) && !seenIds.has(k.toLowerCase())) {
        effectiveCatalog.push({ id: k, category: normalizeEmotion(k), url: u, storage_path: k });
        seenIds.add(k.toLowerCase());
      }
    }
  }

  if (!effectiveCatalog.length) {
    return {
      text: stripInlineEmojiTokens(rawText),
      expressionId: preferredExpressionId || cat,
      expressionUrl: FALLBACK_ASSETS[cat] || FALLBACK_ASSETS.neutral,
      showExpression: false,
      inlineEmojis: {},
      displayMode: 'none'
    };
  }

  const inlineEmojis = {};
  const usedInMsg = new Set();

  const pickFromEffective = (rawToken, fallbackEmotion) => {
    const cleanTok = String(rawToken || '').trim().toLowerCase();
    if (cleanTok) {
      const exact = effectiveCatalog.find((e) => String(e.id || '').toLowerCase() === cleanTok);
      if (exact?.url) return { id: exact.id, url: exact.url };
      const fuzzy = effectiveCatalog.find(
        (e) =>
          String(e.id || '').toLowerCase().includes(cleanTok) ||
          String(e.storage_path || '').toLowerCase().replace(/\.[^.]+$/, '') === cleanTok
      );
      if (fuzzy?.url) return { id: fuzzy.id, url: fuzzy.url };
    }
    const tokEmotion =
      cleanTok && (VALID_EMOTIONS.includes(cleanTok) || cleanTok === 'neutral') ? cleanTok : fallbackEmotion;

    // Pick from effectiveCatalog (respecting category, related emotions, and avoiding duplicates within same message)
    let pool = effectiveCatalog.filter((e) => e.category === tokEmotion && !usedInMsg.has(e.id));
    if (!pool.length) pool = effectiveCatalog.filter((e) => e.category === tokEmotion);
    if (!pool.length) {
      for (const alt of RELATED_EMOTIONS[tokEmotion] || ['neutral']) {
        const m = effectiveCatalog.filter((e) => e.category === alt);
        if (m.length) {
          pool = m;
          break;
        }
      }
    }
    if (!pool.length) pool = effectiveCatalog;

    if (!catalogOverride) {
      // Use full contextual scorer when running on live store
      const picked = pickExpressionForConversation(userMessage, rawText, tokEmotion, cleanTok || preferredExpressionId);
      if (picked?.fromBucket && picked.url && !broken.has(picked.url)) {
        return { id: picked.id, url: picked.url };
      }
    }
    const chosen = pool[0];
    return chosen ? { id: chosen.id, url: chosen.url } : { id: tokEmotion, url: null };
  };

  let working = String(rawText || '').trim();
  let inlineCount = 0;

  // Step 1: Resolve explicit `[[emoji:...]]` / `[emoji:...]` / `:yuki_...:` tokens (max 2)
  LOOSE_EMOJI_TOKEN_REGEX.lastIndex = 0;
  if (LOOSE_EMOJI_TOKEN_REGEX.test(working)) {
    LOOSE_EMOJI_TOKEN_REGEX.lastIndex = 0;
    working = working.replace(LOOSE_EMOJI_TOKEN_REGEX, (_m, g1, g2, g3) => {
      if (inlineCount >= 2) return '';
      const rawTok = g1 || g2 || g3 || '';
      const picked = pickFromEffective(rawTok, cat);
      if (picked?.url) {
        inlineCount++;
        usedInMsg.add(picked.id);
        inlineEmojis[picked.id] = picked.url;
        return `[[emoji:${picked.id}]]`;
      }
      return '';
    });
  }

  // Step 2: Replace Unicode face emojis with matching real `yuki_bot_emojis` inline tokens
  UNICODE_EMOJI_REGEX.lastIndex = 0;
  if (inlineCount < 2 && UNICODE_EMOJI_REGEX.test(working)) {
    UNICODE_EMOJI_REGEX.lastIndex = 0;
    working = working.replace(UNICODE_EMOJI_REGEX, (ch) => {
      if (ch === '\uFE0F' || inlineCount >= 2) return '';
      const mapped = UNICODE_TO_EMOTION.find(([rx]) => rx.test(ch))?.[1] || cat;
      const picked = pickFromEffective(null, mapped);
      if (picked?.url) {
        inlineCount++;
        usedInMsg.add(picked.id);
        inlineEmojis[picked.id] = picked.url;
        return ` [[emoji:${picked.id}]] `;
      }
      return '';
    });
  }

  working = working.replace(/[ \t]{2,}/g, ' ').replace(/ +([,.!?])/g, '$1').trim();

  const hasResolvedInline = Object.keys(inlineEmojis).length > 0;
  const mode = decideEmojiDisplayMode(
    cat,
    userMessage,
    working,
    history,
    true,
    modelSuggestedInclude,
    modelSuggestedMode,
    hasResolvedInline
  );

  let primaryId;
  let primaryUrl;
  if (usedInMsg.size > 0) {
    primaryId = Array.from(usedInMsg)[0];
    primaryUrl = inlineEmojis[primaryId];
  } else if (serverResolvedUrl && preferredExpressionId && !broken.has(serverResolvedUrl)) {
    primaryId = preferredExpressionId;
    primaryUrl = serverResolvedUrl;
  } else {
    const picked = pickFromEffective(preferredExpressionId, cat);
    primaryId = picked.id;
    primaryUrl = picked.url;
  }

  if (mode === 'inline') {
    if (!Object.keys(inlineEmojis).length && primaryUrl) {
      inlineEmojis[primaryId] = primaryUrl;
      working = insertInlineEmojiNaturally(working, primaryId);
    }
    return {
      text: stripRedundantUnicodeEmojis(working, true),
      expressionId: primaryId,
      expressionUrl: primaryUrl,
      showExpression: false,
      inlineEmojis,
      displayMode: 'inline'
    };
  }

  if (mode === 'sticker') {
    return {
      text: stripRedundantUnicodeEmojis(stripInlineEmojiTokens(working), true),
      expressionId: primaryId,
      expressionUrl: primaryUrl,
      showExpression: Boolean(primaryUrl),
      inlineEmojis: {},
      displayMode: 'sticker'
    };
  }

  return {
    text: stripInlineEmojiTokens(working),
    expressionId: primaryId,
    expressionUrl: primaryUrl,
    showExpression: false,
    inlineEmojis: {},
    displayMode: 'none'
  };
}

/**
 * Renders Yuki's text into safe HTML with real `yuki_bot_emojis` images embedded cleanly inline
 * inside sentences. Unresolved or broken tokens are silently stripped so raw `[[emoji:...]]` never renders.
 */
function renderRichYukiTextHtml(text, inlineEmojis = {}, animClass = '', catalogOverride = null, brokenUrlsOverride = null) {
  const raw = String(text || '');
  INLINE_EMOJI_TOKEN_REGEX.lastIndex = 0;
  if (!INLINE_EMOJI_TOKEN_REGEX.test(raw)) {
    return escapeHtml(raw);
  }
  const broken = brokenUrlsOverride || yukiStore.brokenExprUrls;
  const catalog = Array.isArray(catalogOverride)
    ? catalogOverride.filter((e) => e?.url && !broken.has(e.url))
    : getUsableCatalog();

  INLINE_EMOJI_TOKEN_REGEX.lastIndex = 0;
  let html = '';
  let lastIdx = 0;
  let match;
  while ((match = INLINE_EMOJI_TOKEN_REGEX.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      html += escapeHtml(raw.slice(lastIdx, match.index));
    }
    const key = match[1];
    const directUrl = inlineEmojis && typeof inlineEmojis === 'object' ? inlineEmojis[key] : null;
    let url = directUrl && !broken.has(directUrl) ? directUrl : null;
    if (!url && catalog.length) {
      const exact = catalog.find((e) => String(e.id || '').toLowerCase() === key.toLowerCase());
      url = exact?.url || null;
      if (!url) {
        const byCat = catalog.find((e) => e.category === normalizeEmotion(key));
        url = byCat?.url || null;
      }
    }
    if (url && !url.startsWith('/assets/')) {
      html += `<img class="yuki-sentence-emoji ${escapeHtml(animClass)}" src="${escapeHtml(url)}" alt="" loading="lazy" data-yuki-expr-url="${escapeHtml(url)}" data-yuki-hide-on-error="1" />`;
    }
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < raw.length) {
    html += escapeHtml(raw.slice(lastIdx));
  }
  return html;
}

function tryEvaluateSimpleArithmetic(raw) {
  const m = String(raw || '').match(/(-?\d+(?:\.\d+)?)\s*([+\-*/×÷x])\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const a = Number(m[1]);
  const op = m[2];
  const b = Number(m[3]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  let res;
  if (op === '+') res = a + b;
  else if (op === '-') res = a - b;
  else if (op === '*' || op === '×' || op === 'x') res = a * b;
  else if (op === '/' || op === '÷') {
    if (b === 0) return "undefined (can't divide by zero)";
    res = a / b;
  } else {
    return null;
  }
  return Number.isInteger(res) ? String(res) : Number(res.toFixed(4)).toString();
}

function pickNonRepetitive(candidates, recentReplies, seedText = '') {
  const list = (candidates || []).filter(Boolean);
  if (!list.length) return '';
  const seed = Math.abs(
    Array.from(`${seedText}:${(recentReplies || []).length}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 17)
  );
  for (let i = 0; i < list.length; i++) {
    const pick = list[(seed + i) % list.length];
    if (!isTooSimilarToRecent(pick, recentReplies)) return pick;
  }
  return list[seed % list.length];
}

function isExplicitAnimeIntent(message) {
  const lower = String(message || '').toLowerCase();
  if (
    /\b(anime|animes|manga|anilist|shonen|shounen|shoujo|seinen|isekai|mecha|slice of life|romcom|waifu|husbando|otaku|episode|episodes|season|opening|ending|ost|filler|dub|sub|crunchyroll|watchlist|watch list|my list|my library|recommend|suggest|what to watch|what should i watch|similar to|anime like|shows like|naruto|one piece|bleach|jujutsu|jjk|aot|attack on titan|demon slayer|chainsaw man|death note|frieren|steins|code geass|fullmetal|hunter x hunter|vinland|berserk|gintama|haikyuu|blue lock|solo leveling|dandadan|spy x family|kaguya|oregairu|horimiya|clannad|evangelion|cowboy bebop|mob psycho|one punch)\b/.test(
      lower
    )
  ) {
    return true;
  }
  if (/\b(dekhu|dekhna|dekho|batao|bata)\b/.test(lower) && /\b(anime|show|series|episode|watch|romcom|action|isekai|thriller|romance|horror|comedy|fantasy|sci-fi|mystery|sports|drama)\b/.test(lower)) {
    return true;
  }
  if (/(एनीमे|वॉचलिस्ट|アニメ|ウォッチリスト|recomienda|recomiéndame)/.test(message)) {
    return true;
  }
  return false;
}

function inferTopicFromMessage(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(sad|depressed|lonely|anxious|stressed|rough day|bad day|crying|overwhelmed|exhausted|hurt|burnout|udaas|dukh|dukhi|akela|tension|mood off|bura din|thak gaya|triste|cansado)\b/.test(lower) || /(उदास|दुखी|तनाव|つらい|悲しい)/.test(text)) {
    return 'support';
  }
  if (/\b(code|coding|bug|debug|python|javascript|typescript|kotlin|java|react|css|html|sql|api|server|database|programming|developer|git|error|crash|compile|algorithm|function|variable|deploy|linux|app)\b/.test(lower)) {
    return 'coding_tech';
  }
  if (isExplicitAnimeIntent(text)) return 'anime';
  if (/\b(school|college|exam|exams|study|studying|work|office|boss|job|homework|assignment|food|dinner|lunch|breakfast|coffee|tea|chai|sleep|tired|bored|boring|weather|rain|gym|workout|weekend|monday|friend|friends|family|life|day)\b/.test(lower)) {
    return 'daily_life';
  }
  if (/\b(unpopular opinion|hot take|overrated|underrated|better than|vs\b|versus|debate|argue|prove me wrong|change my mind|fight me|mid|peak|trash|goat|worst|best)\b/.test(lower)) {
    return 'debate';
  }
  if (/\b(haha|hehe|lol|lmao|rofl|bro|bruh|fr|cap|no cap|jk|kidding|teasing|roast|savage|smartass|genius|sure|whatever)\b/.test(lower)) {
    return 'banter';
  }
  return 'general';
}

function inferConversationTopic(messages) {
  const list = messages || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (!m || !m.text) continue;
    if (m.id === 'yuki_welcome' || m.id?.startsWith('yuki_fresh_')) continue;
    const t = inferTopicFromMessage(m.text);
    if (t !== 'general') return t;
  }
  return 'general';
}

function getLastSubstantiveUserTurn(messages, excludeCurrentText) {
  const normCurr = normalizeForSimilarity(excludeCurrentText);
  const list = messages || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (!m?.isUser) continue;
    const norm = normalizeForSimilarity(m.text);
    if (norm === normCurr) continue;
    if (norm.split(' ').filter(Boolean).length >= 3) return m.text;
  }
  return '';
}

function getRecentAssistantReplies(messages, limit = 8) {
  return (messages || [])
    .filter((m) => m && !m.isUser && m.text)
    .slice(-limit)
    .map((m) => m.text);
}

// ============================================================================
// STORE INITIALIZATION (WITH PERSISTED CHAT CONTINUITY)
// ============================================================================

const initialLocalSettings = readLocalSettings();
const restoredChat = readPersistedChatMessages();
const initialMessages = restoredChat.length ? restoredChat : buildInitialYukiMessages(initialLocalSettings.preferred_language);
const lastBotMsg = [...initialMessages].reverse().find((m) => !m.isUser);

export const yukiStore = {
  isOpen: false,
  pushedHistory: false,
  isSending: false,
  requestSeq: 0,
  langMenuOpen: false,
  expressions: [],
  expressionsFetchedAt: 0,
  recentExprIds: [],
  brokenExprUrls: new Set(),
  settings: initialLocalSettings,
  memory: { ...DEFAULT_MEMORY },
  emotion: lastBotMsg?.emotion || (initialLocalSettings.preferred_language ? 'smug' : 'curious'),
  expressionId: lastBotMsg?.expressionId || (initialLocalSettings.preferred_language ? 'smug' : 'curious'),
  expressionUrl: lastBotMsg?.expressionUrl || null,
  proactiveBanner: null,
  initializedForUserId: null,
  checkedProactiveThisSession: false,
  bridge: null,
  messages: initialMessages
};

function recordPickedExpression(id) {
  if (!id) return;
  yukiStore.recentExprIds = [...yukiStore.recentExprIds.filter((x) => x !== id), id].slice(-4);
}

export function markYukiExpressionUrlBroken(url) {
  const clean = String(url || '').trim();
  if (!clean || clean.startsWith('/assets/')) return;
  yukiStore.brokenExprUrls.add(clean);
}

function buildStorageUrl(baseUrl, bucket, storagePath) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const cleanPath = String(storagePath || '')
    .replace(/^\/+/, '')
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `${cleanBase}/storage/v1/object/public/${encodeURIComponent(bucket)}/${cleanPath}`;
}

function getUsableCatalog() {
  return yukiStore.expressions.filter((e) => e?.url && !yukiStore.brokenExprUrls.has(e.url));
}

export function resolveYukiExpressionUrl(expressionId, emotion) {
  const cat = normalizeEmotion(emotion);
  const catalog = getUsableCatalog();
  if (catalog.length > 0) {
    const target = String(expressionId || '').trim().toLowerCase();
    if (target) {
      const exact = catalog.find((e) => e.id.toLowerCase() === target);
      if (exact?.url) return exact.url;
    }
    const byCat = catalog.find((e) => e.category === cat);
    if (byCat?.url) return byCat.url;
    for (const alt of RELATED_EMOTIONS[cat] || []) {
      const m = catalog.find((e) => e.category === alt);
      if (m?.url) return m.url;
    }
    const neutral = catalog.find((e) => e.category === 'neutral') || catalog[0];
    if (neutral?.url) return neutral.url;
  }
  return FALLBACK_ASSETS[cat] || FALLBACK_ASSETS.neutral;
}

/**
 * Picks the most contextually accurate expression from `yuki_bot_emojis`
 * using 21-emotion mapping, filename keyword scoring, 4-turn cooldown, and
 * automatic exclusion of broken URLs.
 */
function pickExpressionForConversation(userMessage, replyText, emotion, preferredId = null) {
  const cat = normalizeEmotion(emotion);
  const catalog = getUsableCatalog();
  if (!catalog.length) {
    return { id: cat, url: FALLBACK_ASSETS[cat] || FALLBACK_ASSETS.neutral, fromBucket: false };
  }

  const recentSet = new Set(yukiStore.recentExprIds);
  const pref = String(preferredId || '').trim().toLowerCase();
  if (pref) {
    const exact = catalog.find((e) => e.id.toLowerCase() === pref);
    if (exact?.url && (!recentSet.has(exact.id) || catalog.length <= 2)) {
      recordPickedExpression(exact.id);
      return { id: exact.id, url: exact.url, fromBucket: true };
    }
  }

  let pool = catalog.filter((e) => e.category === cat);
  if (!pool.length) {
    for (const alt of RELATED_EMOTIONS[cat] || ['neutral']) {
      const m = catalog.filter((e) => e.category === alt);
      if (m.length) {
        pool = m;
        break;
      }
    }
  }
  if (!pool.length) pool = catalog;

  const tokenSet = new Set(
    `${userMessage || ''} ${replyText || ''}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3)
  );

  let bestScore = -999;
  const scored = pool.map((expr) => {
    const slugTokens = `${expr.id}_${expr.storage_path || ''}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    let score = slugTokens.reduce((acc, t) => acc + (tokenSet.has(t) ? 4 : 0), 0);
    if (expr.category === cat) score += 3;
    const recentIdx = yukiStore.recentExprIds.indexOf(expr.id);
    if (recentIdx >= 0 && pool.length > 1) {
      // Stronger penalty for most recently used expression
      score -= 8 + recentIdx * 3;
    }
    if (score > bestScore) bestScore = score;
    return { expr, score };
  });

  const top = scored.filter((s) => s.score === bestScore).map((s) => s.expr);
  const seed = Math.abs(
    Array.from(`${userMessage || ''}|${replyText || ''}|${yukiStore.messages.length}`).reduce(
      (h, c) => (h * 31 + c.charCodeAt(0)) | 0,
      11
    )
  );
  const chosen = top[seed % top.length] || pool[0];
  recordPickedExpression(chosen.id);
  return { id: chosen.id, url: chosen.url, fromBucket: true };
}

export function getYukiSettings() {
  return yukiStore.settings;
}

export function getYukiProactiveBanner() {
  return yukiStore.settings.enabled ? yukiStore.proactiveBanner : null;
}

export function dismissYukiProactiveBanner() {
  yukiStore.proactiveBanner = null;
}

export function registerYukiBridge(bridge) {
  yukiStore.bridge = bridge;
}

async function listBucketRecursive(baseUrl, anonKey, token, bucket, prefix = '', depth = 0, out = [], seen = new Set()) {
  if (depth > 2) return out;
  try {
    const listRes = await fetch(`${baseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 300, offset: 0, sortBy: { column: 'name', order: 'asc' } })
    });
    if (!listRes.ok) return out;
    const files = await listRes.json();
    if (!Array.isArray(files) || !files.length) return out;
    for (const f of files) {
      const name = String(f?.name || '').trim();
      if (!name || name.startsWith('.')) continue;
      const fullPath = prefix ? `${prefix}/${name}` : name;
      const isFolder = f.id === null && !f.metadata;
      if (isFolder) {
        await listBucketRecursive(baseUrl, anonKey, token, bucket, fullPath.replace(/\/+$/, ''), depth + 1, out, seen);
        continue;
      }
      if (!/\.(png|webp|gif|jpe?g|apng)$/i.test(name)) continue;
      const id = slugFromPath(fullPath);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        storage_path: fullPath,
        category: inferCategoryFromPath(fullPath),
        url: buildStorageUrl(baseUrl, bucket, fullPath)
      });
    }
  } catch (_) {}
  return out;
}

export async function ensureYukiInitialized(force = false) {
  const bridge = yukiStore.bridge;
  if (!bridge) return;
  const baseUrl = bridge.getBaseUrl?.() || '';
  const anonKey = bridge.getAnonKey?.() || '';
  const session = bridge.getSession?.() || null;

  // 1. Hydrate expression catalog from localStorage or Supabase
  if (!yukiStore.expressions.length) {
    try {
      const cached = JSON.parse(safeStorageGet(YUKI_EXPR_CACHE_KEY) || 'null');
      if (cached && Array.isArray(cached.items) && cached.items.length) {
        yukiStore.expressions = cached.items.map((e) => ({
          ...e,
          category: normalizeEmotion(e.category || inferCategoryFromPath(e.storage_path || e.id))
        }));
        yukiStore.expressionsFetchedAt = Number(cached.fetchedAt || 0);
      }
    } catch (_) {}
  }

  const exprStale = !yukiStore.expressions.length || Date.now() - yukiStore.expressionsFetchedAt > YUKI_EXPR_TTL_MS;
  if ((force || exprStale) && baseUrl && anonKey) {
    const token = session?.accessToken || anonKey;
    let fetched = [];
    try {
      const rpcRes = await fetch(`${baseUrl}/rest/v1/rpc/get_yuki_expressions`, {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}'
      });
      if (rpcRes.ok) {
        const json = await rpcRes.json();
        const arr = Array.isArray(json?.expressions) ? json.expressions : Array.isArray(json) ? json : [];
        fetched = arr
          .filter((e) => e?.id && e?.storage_path)
          .map((e) => {
            const rawCat = String(e.category || '').trim().toLowerCase();
            const cat = rawCat && rawCat !== 'neutral' ? normalizeEmotion(rawCat) : inferCategoryFromPath(e.storage_path);
            return {
              id: String(e.id),
              storage_path: String(e.storage_path),
              category: cat,
              url: buildStorageUrl(baseUrl, e.bucket_name || 'yuki_bot_emojis', e.storage_path)
            };
          });
      }
    } catch (_) {}

    if (!fetched.length) {
      for (const bucket of YUKI_BUCKETS) {
        fetched = await listBucketRecursive(baseUrl, anonKey, token, bucket);
        if (fetched.length) break;
      }
      if (!fetched.length && session?.accessToken && token !== anonKey) {
        for (const bucket of YUKI_BUCKETS) {
          fetched = await listBucketRecursive(baseUrl, anonKey, anonKey, bucket);
          if (fetched.length) break;
        }
      }
    }

    if (fetched.length) {
      yukiStore.expressions = fetched;
      yukiStore.expressionsFetchedAt = Date.now();
      safeStorageSet(YUKI_EXPR_CACHE_KEY, JSON.stringify({ fetchedAt: yukiStore.expressionsFetchedAt, items: fetched }));
      const welcome = yukiStore.messages[0];
      if (welcome && !welcome.isUser && (!welcome.expressionUrl || welcome.expressionUrl.startsWith('/assets/'))) {
        welcome.expressionUrl = resolveYukiExpressionUrl(welcome.expressionId, welcome.emotion);
      }
      updateCommunityFabImage();
    }
  }

  yukiStore.expressionUrl = resolveYukiExpressionUrl(yukiStore.expressionId, yukiStore.emotion);

  // 2. Fetch user's private settings, memory & server recent_context for cross-device continuity
  if (session?.accessToken && (force || yukiStore.initializedForUserId !== session.userId)) {
    yukiStore.initializedForUserId = session.userId;
    try {
      const stateRes = await fetch(`${baseUrl}/rest/v1/rpc/get_yuki_state`, {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
        body: '{}'
      });
      if (stateRes.ok) {
        const data = await stateRes.json();
        if (data?.profile_json) yukiStore.memory = { ...DEFAULT_MEMORY, ...data.profile_json };
        if (data?.user_settings) {
          const prevLang = normalizeYukiLanguage(yukiStore.settings.preferred_language);
          const remoteLang = normalizeYukiLanguage(data.user_settings.preferred_language);
          yukiStore.settings = {
            ...DEFAULT_SETTINGS,
            ...data.user_settings,
            preferred_language: remoteLang || prevLang
          };
          writeLocalSettings(yukiStore.settings);
        }

        const hasOnlyDefaultGreeting =
          yukiStore.messages.length === 1 &&
          (yukiStore.messages[0].id === 'yuki_welcome' || yukiStore.messages[0].id?.startsWith('yuki_fresh_'));

        // Hydrate server recent_context when local history only has the placeholder welcome
        const serverTurns = Array.isArray(data?.recent_context) ? data.recent_context : [];
        if (hasOnlyDefaultGreeting && serverTurns.length > 0 && yukiStore.settings.preferred_language) {
          const hydrated = serverTurns
            .filter((t) => t && typeof t.text === 'string' && t.text.trim())
            .slice(-24)
            .map((t, idx) => {
              const isUser = t.role === 'user';
              const em = normalizeEmotion(t.emotion || 'neutral');
              const exprId = String(t.expression || em);
              return {
                id: `yuki_srv_${idx}_${Date.now()}`,
                isUser,
                text: String(t.text).trim(),
                emotion: em,
                expressionId: exprId,
                expressionUrl: isUser ? null : resolveYukiExpressionUrl(exprId, em),
                spoilerWarning: false,
                spoilerRevealed: true,
                animeCards: [],
                proposedAction: null,
                isProactive: false,
                showLanguagePicker: false
              };
            });
          if (hydrated.length) {
            yukiStore.messages = hydrated;
            persistChatMessages(hydrated);
            syncYukiModalDom();
          }
        } else if (
          yukiStore.settings.preferred_language &&
          yukiStore.messages.length === 1 &&
          yukiStore.messages[0].id === 'yuki_welcome' &&
          yukiStore.messages[0].showLanguagePicker
        ) {
          yukiStore.messages = buildInitialYukiMessages(yukiStore.settings.preferred_language);
          yukiStore.messages[0].expressionUrl = resolveYukiExpressionUrl('smug', 'smug');
          persistChatMessages(yukiStore.messages);
          syncYukiModalDom();
        }

        if (data?.emotional_state) {
          yukiStore.emotion = normalizeEmotion(data.emotional_state);
        }
        if (data?.last_expression_id) {
          yukiStore.expressionId = data.last_expression_id;
          yukiStore.expressionUrl = resolveYukiExpressionUrl(data.last_expression_id, yukiStore.emotion);
        }
      }
    } catch (_) {}

    if (!yukiStore.checkedProactiveThisSession && yukiStore.settings.enabled && yukiStore.settings.proactive_enabled) {
      yukiStore.checkedProactiveThisSession = true;
      checkYukiProactive();
    }
  }
}

export async function checkYukiProactive() {
  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();
  if (!session?.accessToken || !yukiStore.settings.enabled || !yukiStore.settings.proactive_enabled) return;
  const baseUrl = bridge.getBaseUrl?.() || '';
  const anonKey = bridge.getAnonKey?.() || '';
  if (!baseUrl) return;

  try {
    const res = await fetch(`${baseUrl}/functions/v1/yuki-chat`, {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'proactive',
        local_hour: new Date().getHours(),
        send_notification: Boolean(yukiStore.settings.notifications_enabled),
        preferred_language: normalizeYukiLanguage(yukiStore.settings.preferred_language) || 'en'
      })
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && !data.skipped && data.message) {
      const emotion = normalizeEmotion(data.emotion);
      const serverUrl = data.expression_url && !yukiStore.brokenExprUrls.has(data.expression_url) ? data.expression_url : null;
      const rawMode = String(data.emoji_mode || '').toLowerCase();
      const serverMode = ['inline', 'sticker', 'none'].includes(rawMode) ? rawMode : null;
      const resolved = resolveMessageWithBucketEmojis({
        rawText: data.message,
        emotion,
        userMessage: 'proactive',
        preferredExpressionId: data.expression || null,
        serverResolvedUrl: serverUrl,
        serverInlineEmojis: data.inline_emojis && typeof data.inline_emojis === 'object' ? data.inline_emojis : null,
        modelSuggestedInclude: typeof data.show_expression === 'boolean' ? data.show_expression : null,
        modelSuggestedMode: serverMode
      });
      yukiStore.emotion = emotion;
      yukiStore.expressionId = resolved.expressionId;
      yukiStore.expressionUrl = resolved.expressionUrl;
      yukiStore.proactiveBanner = {
        message: stripInlineEmojiTokens(resolved.text),
        emotion,
        expressionId: resolved.expressionId,
        expressionUrl: resolved.expressionUrl
      };
      yukiStore.messages.push({
        id: `yuki_proactive_${Date.now()}`,
        isUser: false,
        text: resolved.text,
        emotion,
        expressionId: resolved.expressionId,
        expressionUrl: resolved.expressionUrl,
        showExpression: resolved.showExpression,
        inlineEmojis: resolved.inlineEmojis,
        spoilerWarning: false,
        spoilerRevealed: true,
        animeCards: Array.isArray(data.anime_cards) ? data.anime_cards : [],
        proposedAction: null,
        isProactive: true
      });
      persistChatMessages(yukiStore.messages);
      bridge.onStateUpdated?.();
    }
  } catch (_) {}
}

export async function updateYukiSettings(patch) {
  yukiStore.settings = { ...yukiStore.settings, ...patch };
  writeLocalSettings(yukiStore.settings);
  if (!yukiStore.settings.enabled || !yukiStore.settings.proactive_enabled) {
    yukiStore.proactiveBanner = null;
  }
  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();
  if (session?.accessToken) {
    try {
      await fetch(`${bridge.getBaseUrl()}/rest/v1/rpc/update_yuki_settings`, {
        method: 'POST',
        headers: {
          apikey: bridge.getAnonKey(),
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ p_settings: yukiStore.settings })
      });
    } catch (_) {}
  }
  bridge?.onStateUpdated?.();
}

export function selectYukiLanguage(langCode, { fromChat = true, echoUserPill = true } = {}) {
  const norm = normalizeYukiLanguage(langCode);
  if (!norm) return;
  yukiStore.langMenuOpen = false;
  updateYukiSettings({ preferred_language: norm });

  const confirmText = getYukiLanguageConfirmedText(norm);
  const picked = pickExpressionForConversation(norm, confirmText, 'smug');
  yukiStore.emotion = 'smug';
  yukiStore.expressionId = picked.id;
  yukiStore.expressionUrl = picked.url;

  if (fromChat) {
    yukiStore.messages = yukiStore.messages.map((m) => ({ ...m, showLanguagePicker: false }));
    if (echoUserPill) {
      yukiStore.messages.push({
        id: `u_lang_${Date.now()}`,
        isUser: true,
        text: getYukiLanguageLabel(norm)
      });
    }
    const resolvedConfirm = resolveMessageWithBucketEmojis({
      rawText: confirmText,
      emotion: 'smug',
      userMessage: norm,
      preferredExpressionId: picked.id,
      modelSuggestedMode: 'inline'
    });
    yukiStore.messages.push({
      id: `y_lang_${Date.now() + 1}`,
      isUser: false,
      text: resolvedConfirm.text,
      emotion: 'smug',
      expressionId: resolvedConfirm.expressionId,
      expressionUrl: resolvedConfirm.expressionUrl,
      showExpression: resolvedConfirm.showExpression,
      inlineEmojis: resolvedConfirm.inlineEmojis,
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null,
      showLanguagePicker: false
    });
    if (yukiStore.messages.length > YUKI_MAX_PERSISTED_MESSAGES) {
      yukiStore.messages = yukiStore.messages.slice(-YUKI_MAX_PERSISTED_MESSAGES);
    }
  } else if (yukiStore.messages.length === 1 && yukiStore.messages[0].id === 'yuki_welcome') {
    yukiStore.messages = buildInitialYukiMessages(norm);
    yukiStore.messages[0].expressionUrl = resolveYukiExpressionUrl('smug', 'smug');
  }
  persistChatMessages(yukiStore.messages);
  syncYukiModalDom();
}

export async function clearYukiMemory() {
  yukiStore.memory = { ...DEFAULT_MEMORY };
  yukiStore.recentExprIds = [];
  yukiStore.emotion = 'neutral';
  yukiStore.expressionId = 'neutral';
  yukiStore.expressionUrl = resolveYukiExpressionUrl('neutral', 'neutral');
  clearPersistedChatMessages();
  const rememberedLang = normalizeYukiLanguage(yukiStore.settings.preferred_language);
  yukiStore.messages = rememberedLang
    ? [
        {
          id: `yuki_fresh_${Date.now()}`,
          isUser: false,
          text: getYukiResetText(rememberedLang),
          emotion: 'neutral',
          expressionId: 'neutral',
          expressionUrl: yukiStore.expressionUrl,
          spoilerWarning: false,
          spoilerRevealed: true,
          animeCards: [],
          proposedAction: null,
          isProactive: false,
          showLanguagePicker: false
        }
      ]
    : buildInitialYukiMessages('');
  persistChatMessages(yukiStore.messages);
  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();
  if (session?.accessToken) {
    try {
      await fetch(`${bridge.getBaseUrl()}/rest/v1/rpc/clear_yuki_memory`, {
        method: 'POST',
        headers: {
          apikey: bridge.getAnonKey(),
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ p_clear_context: true })
      });
    } catch (_) {}
  }
  syncYukiModalDom();
  bridge?.showToast?.("Yuki's conversation & memory reset.");
}

// ============================================================================
// LIVE ANILIST VERIFICATION + LAYER 2 (/api/gemini) + LAYER 3 SMART ENGINE
// ============================================================================

async function searchVerifiedAniList(search, genre, limit = 3) {
  const gql = `
    query($search: String, $genre: String, $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(type: ANIME, search: $search, genre: $genre, sort: [SCORE_DESC, POPULARITY_DESC], isAdult: false) {
          id
          title { english romaji }
          coverImage { large medium }
          description(asHtml: false)
          genres
          averageScore
          episodes
          seasonYear
          format
        }
      }
    }
  `;
  const variables = { perPage: Math.min(5, Math.max(1, limit)) };
  if (search) variables.search = search;
  if (genre) variables.genre = genre;
  if (!variables.search && !variables.genre) return [];

  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: gql, variables })
    });
    if (!res.ok) return [];
    const json = await res.json();
    const list = json?.data?.Page?.media || [];
    return list
      .filter((m) => m?.id)
      .map((m) => {
        const title = m.title?.english || m.title?.romaji || `Anime #${m.id}`;
        const rawDesc = String(m.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return {
          animeId: Number(m.id),
          title,
          coverImage: m.coverImage?.large || m.coverImage?.medium || '',
          summary: rawDesc.length > 155 ? `${rawDesc.slice(0, 152).trimEnd()}…` : rawDesc,
          genres: Array.isArray(m.genres) ? m.genres.slice(0, 4) : [],
          ratingStars: m.averageScore ? Math.round((m.averageScore / 20) * 10) / 10 : null,
          episodes: m.episodes || null,
          year: m.seasonYear || null,
          format: m.format || null
        };
      });
  } catch {
    return [];
  }
}

function buildNormalizedGeminiContents(historyMessages, cleanMessage) {
  const turns = [];
  for (const m of (historyMessages || []).slice(-18)) {
    if (!m?.text || m.id === 'yuki_welcome' || m.id?.startsWith('yuki_fresh_')) continue;
    const role = m.isUser ? 'user' : 'model';
    const text = stripInlineEmojiTokens(m.text);
    if (!text) continue;
    if (turns.length && turns[turns.length - 1].role === role) {
      turns[turns.length - 1].parts[0].text += `\n${text}`;
    } else {
      turns.push({ role, parts: [{ text }] });
    }
  }
  while (turns.length && turns[0].role !== 'user') {
    turns.shift();
  }
  const clean = String(cleanMessage || '').trim();
  if (!turns.length || turns[turns.length - 1].role !== 'user' || turns[turns.length - 1].parts[0].text !== clean) {
    if (turns.length && turns[turns.length - 1].role === 'user') {
      turns[turns.length - 1].parts[0].text = clean;
    } else {
      turns.push({ role: 'user', parts: [{ text: clean }] });
    }
  }
  return turns;
}

function shouldIncludeLibraryContext(cleanMessage, topic) {
  if (topic === 'anime') return true;
  const lower = String(cleanMessage || '').toLowerCase();
  return /\b(watchlist|my list|my library|anime|watching|completed|plan to watch|dropped|episodes?|recommend|suggest)\b/.test(lower);
}

const CLOUDFLARE_GEMINI_FALLBACK_URL = 'https://animeuniverse.pages.dev/api/gemini';

async function trySameOriginGeminiProxy(cleanMessage, effectiveLang) {
  const bridge = yukiStore.bridge;
  const vault = bridge?.getVault?.() || [];
  const topic = inferConversationTopic(yukiStore.messages);
  const includeLibrary = shouldIncludeLibraryContext(cleanMessage, topic);
  const recentAssistant = getRecentAssistantReplies(yukiStore.messages, 6);

  const watching = vault.filter((v) => v.status === 'watching').slice(0, 6).map((v) => v.title).join(', ');
  const completedCount = vault.filter((v) => v.status === 'completed').length;
  const usableCatalog = getUsableCatalog();
  const exprCatalogList = usableCatalog
    .slice(0, 50)
    .map((e) => `${e.id} (${e.category})`)
    .join(', ');

  const systemInstruction = [
    'You are Yuki, an intelligent, sharp, genuinely tsundere anime companion inside Anime Universe.',
    buildYukiLanguageInstruction(effectiveLang),
    'CORE PRIORITY ORDER (NEVER VIOLATE): Understanding -> Accuracy -> Relevance -> Personality -> Emoji.',
    'INTERNAL 8-STEP PIPELINE:',
    '1. Understand exact user intent and question first. 2. Resolve pronouns and follow-ups ("it", "that", "why?", "kya?", "then?") using full conversation history. 3. Classify tone (factual, technical, casual, direct command, banter, serious, frustrated). 4. Form an accurate, direct answer (admit uncertainty honestly instead of inventing facts). 5. Apply Yuki\'s authentic tsundere voice WITHOUT blocking accuracy. 6. Decide selectively whether include_emoji should be true or false (do NOT attach an emoji to every message; set false on plain factual/neutral replies). 7. Pick an exact ID from the real yuki_bot_emojis catalog when include_emoji is true. 8. Return a clean, natural reply with ZERO generic filler questions.',
    'STRICT ACCURACY & COMMAND EXECUTION:',
    '- Answer the actual question directly. Never dodge with jokes, teasing, or unrelated questions.',
    '- Execute direct commands immediately (e.g., "Roast karo" -> deliver an actual clever playful roast; "Kuchh nhi karna" -> natural idle tsundere reaction without asking what they plan to do; "Kya?" -> clarify your previous message directly).',
    '- Match natural response length: short and punchy for casual banter, full and detailed for factual/technical questions.',
    'ELIMINATE CHATBOT CLICHES (BANNED UNLESS GENUINELY APPROPRIATE):',
    '- NEVER output filler like "What should we do next?", "Ab kya scene hai?", "Next kya scene hai?", "Tell me more.", "What are you thinking?", "Okay, got it!", "Anything else?", "So, what next?", or "Ab ispe tum kya karne ka soch rahe ho?".',
    '- Do NOT end every message with a question. Do NOT start every message with "Hmph" or "Yuki:".',
    `AUTHENTIC TSUNDERE PERSONALITY (${yukiStore.settings.personality_intensity || 'classic'}):`,
    '- Sassy, slightly arrogant, witty, playfully argumentative, sarcastic when warranted, occasionally unimpressed, occasionally kind without being overly sweet or robotic.',
    '- When the user is frustrated, distressed, or serious: immediately drop the teasing and be calm, grounded, and genuinely helpful.',
    '- Handle ANY topic naturally (coding, science, daily life, jokes, debates, anime) — never force conversations back to anime or ask unsolicited "Still watching X?" questions.',
    includeLibrary
      ? `USER LIBRARY (reference ONLY if relevant to the user's question): ${vault.length} tracked (${completedCount} completed). Watching: ${watching || 'none'}.`
      : 'Do NOT mention the user watchlist or anime library in this reply.',
    recentAssistant.length
      ? `ANTI-REPETITION (NEVER reuse these recent replies, openings, or phrasing):\n${recentAssistant.map((r) => `- ${r}`).join('\n')}`
      : '',
    exprCatalogList
      ? `DYNAMIC CHARACTER EMOJI SYSTEM (real yuki_bot_emojis IDs — NEVER invent IDs): ${exprCatalogList}\n` +
        'Use these images in TWO natural ways based on situation & reaction:\n' +
        '  1) INLINE INSIDE SENTENCES (emoji_mode: "inline"): Embed 1 (max 2) [[emoji:<exact_id>]] tokens right inside your sentence for banter, teasing, smug remarks, sarcasm, light blushing, laughs, or playful replies. Example: "Obviously I knew that [[emoji:<id>]] — did you actually doubt me?"\n' +
        '  2) NORMAL REACTION STICKER (emoji_mode: "sticker"): Leave [[emoji:...]] OUT of your text and set "expression" to an exact ID for big standalone reactions (anger, shock/surprised, worried/comfort, sad, celebrating, sleepy yawn).\n' +
        '  3) NONE (emoji_mode: "none"): Plain text with NO emojis for heavy factual/technical answers or neutral turns.'
      : 'No yuki_bot_emojis assets are currently loaded; set include_emoji to false and emoji_mode to "none".',
    `Recently used expressions (avoid repeating): ${yukiStore.recentExprIds.join(', ') || 'none'}.`,
    'Do NOT use Unicode face emojis (😏 😂 😳 etc.) — use [[emoji:<exact_id>]] or emoji_mode: "sticker" instead.',
    'NEVER invent anime scores/episodes. If genuinely recommending anime, list exact real titles in suggested_anime_queries (max 3), otherwise [].',
    'Return ONLY valid JSON: {"message": string, "emotion": "neutral|happy|excited|laughing|embarrassed|tsundere|annoyed|angry|frustrated|sad|worried|surprised|confused|curious|thinking|sleepy|celebrating|sarcastic|smug|mischievous|disbelief", "expression": string, "include_emoji": boolean, "emoji_mode": "inline|sticker|none", "spoiler_warning": boolean, "suggested_anime_queries": string[]}.'
  ]
    .filter(Boolean)
    .join('\n');

  const contents = buildNormalizedGeminiContents(yukiStore.messages, cleanMessage);

  const endpoints = [];
  if (typeof window !== 'undefined' && window.location?.origin?.startsWith('http')) {
    endpoints.push('/api/gemini');
    if (window.location.origin !== 'https://animeuniverse.pages.dev') {
      endpoints.push(CLOUDFLARE_GEMINI_FALLBACK_URL);
    }
  } else {
    endpoints.push(CLOUDFLARE_GEMINI_FALLBACK_URL);
  }

  const callProxy = async (extraInstruction, temperature) => {
    const payloadStr = JSON.stringify({
      model: 'gemini-2.5-flash',
      systemInstruction: extraInstruction ? `${systemInstruction}\n${extraInstruction}` : systemInstruction,
      contents,
      generationConfig: {
        temperature,
        maxOutputTokens: 900,
        responseMimeType: 'application/json'
      }
    });

    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payloadStr
        });
        if (!res.ok) continue;
        const data = await res.json().catch(() => null);
        const rawText = String(data?.text || '').trim();
        if (!rawText) continue;

        let cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
        const sIdx = cleaned.indexOf('{');
        const eIdx = cleaned.lastIndexOf('}');
        if (sIdx >= 0 && eIdx > sIdx) cleaned = cleaned.slice(sIdx, eIdx + 1);
        const parsed = JSON.parse(cleaned);
        if (parsed?.message) return parsed;
      } catch (_) {}
    }
    return null;
  };

  try {
    let parsed = await callProxy('', 0.78);
    if (!parsed) return null;

    if (isTooSimilarToRecent(parsed.message, recentAssistant) || isGenericChatbotFiller(parsed.message)) {
      const retry = await callProxy(
        `CRITICAL: Your previous draft "${parsed.message}" was repetitive or generic filler. Directly answer "${cleanMessage}" accurately with fresh phrasing and NO trailing filler question.`,
        0.92
      );
      if (retry?.message) parsed = retry;
    }

    const emotion = normalizeEmotion(parsed.emotion);
    const modelInclude = typeof parsed.include_emoji === 'boolean' ? parsed.include_emoji : null;
    const rawMode = String(parsed.emoji_mode || '').toLowerCase();
    const modelMode = ['inline', 'sticker', 'none'].includes(rawMode) ? rawMode : null;
    const resolved = resolveMessageWithBucketEmojis({
      rawText: String(parsed.message).trim(),
      emotion,
      userMessage: cleanMessage,
      preferredExpressionId: parsed.expression || null,
      modelSuggestedInclude: modelInclude,
      modelSuggestedMode: modelMode
    });

    const animeCards = [];
    const queries = Array.isArray(parsed.suggested_anime_queries) ? parsed.suggested_anime_queries.slice(0, 3) : [];
    for (const q of queries) {
      const found = await searchVerifiedAniList(String(q), null, 1);
      if (found[0] && !animeCards.some((c) => c.animeId === found[0].animeId)) {
        animeCards.push(found[0]);
      }
    }

    return {
      text: resolved.text,
      emotion,
      expressionId: resolved.expressionId,
      expressionUrl: resolved.expressionUrl,
      showExpression: resolved.showExpression,
      inlineEmojis: resolved.inlineEmojis,
      spoilerWarning: Boolean(parsed.spoiler_warning),
      animeCards,
      proposedAction: null
    };
  } catch {
    return null;
  }
}

function detectAniListGenre(lower) {
  if (/\b(romance|romcom|love|dating|shoujo|pyar|pyaar|romantic)\b/.test(lower)) return 'Romance';
  if (/\b(isekai|fantasy|magic|dungeon|demon lord|sword|jadui|jaadu)\b/.test(lower)) return 'Fantasy';
  if (/\b(action|fight|shonen|shounen|battle|overpowered|op mc|ladai|fighting)\b/.test(lower)) return 'Action';
  if (/\b(comedy|funny|hilarious|parody|hasane|mazaak|komedi)\b/.test(lower)) return 'Comedy';
  if (/\b(thriller|psychological|mind games|dark|suspense|dimag)\b/.test(lower)) return 'Psychological';
  if (/\b(mystery|detective|crime|rahasya)\b/.test(lower)) return 'Mystery';
  if (/\b(horror|scary|gore|creepy|darawna|bhoot)\b/.test(lower)) return 'Horror';
  if (/\b(sci-fi|scifi|cyberpunk|space|mecha|future)\b/.test(lower)) return 'Sci-Fi';
  if (/\b(slice of life|cozy|chill|wholesome|relaxing|healing|sukoon|shaant)\b/.test(lower)) return 'Slice of Life';
  if (/\b(sports|basketball|volleyball|football|soccer|boxing|khel)\b/.test(lower)) return 'Sports';
  if (/\b(drama|emotional|sad|cry|tearjerker|rona)\b/.test(lower)) return 'Drama';
  if (/\b(adventure|journey|quest|safar)\b/.test(lower)) return 'Adventure';
  if (/\b(supernatural|ghost|spirit|vampire)\b/.test(lower)) return 'Supernatural';
  return null;
}

function extractAnimeSearchQuery(raw) {
  return String(raw || '')
    .replace(
      /\b(please|pls|can you|could you|recommend|suggest|find|give|tell|me|some|good|best|top|great|an|a|the|anime|animes|show|shows|series|to|watch|like|similar|with|about|something|anything|want|looking|for|yuki|koi|accha|achha|acha|batao|bata|dekhna|dekhu|hai|mujhe|bhai|yaar|mast|badhiya|badiya|wala|wali|ka|ki|ke|mein|me|se|ek|do|karo|recomienda|ver|quiero)\b/gi,
      ' '
    )
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

function pickLocalizedList(lang, map, recentReplies, seedText) {
  const norm = normalizeYukiLanguage(lang) || 'en';
  const list = map[norm] || map.en;
  return pickNonRepetitive(list, recentReplies, seedText);
}

function buildLocalConversationalReply(cleanMessage, historyMessages, activeLang = 'en', intensity = 'classic') {
  const lower = String(cleanMessage || '').toLowerCase().trim();
  const lang = normalizeYukiLanguage(activeLang) || 'en';
  const recentAssistant = getRecentAssistantReplies(historyMessages, 8);
  const topic = inferConversationTopic(historyMessages);
  const lastUserTurn = getLastSubstantiveUserTurn(historyMessages, cleanMessage);

  const lastYukiSnippet = (recentAssistant[recentAssistant.length - 1] || '').replace(/\s+/g, ' ').trim().slice(0, 90);

  // 0A. Direct arithmetic calculation — strict accuracy first!
  const mathAns = tryEvaluateSimpleArithmetic(cleanMessage);
  if (mathAns !== null && cleanMessage.length <= 64) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            `${mathAns} hota hai. Iske liye calculator kholne mein bhi aalas aa raha tha kya?`,
            `Seedha ${mathAns}. Ab yeh mat bolna verify karna padega.`
          ],
          hi: [`इसका उत्तर ${mathAns} है।`],
          ja: [`答えは ${mathAns} だよ。電卓くらい自分で叩きなよ。`],
          es: [`Da ${mathAns}. Tampoco hacía falta una supercomputadora para eso.`],
          en: [
            `It's ${mathAns}. Not exactly rocket science, though I'm glad you checked.`,
            `${mathAns}. There—saved you opening a calculator.`
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'smug',
      shouldSearchAnime: false
    };
  }

  // 0B. Direct roast command ("Roast karo.", "roast me", "mujhe roast") — ACTUALLY deliver a roast!
  if (/\b(roast\s*(me|karo|kar|kardo|karna|it|him|her)?|mujhe\s+roast)\b/.test(lower) || /(रोस्ट करो|मुझे रोस्ट)/.test(cleanMessage)) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            "Khud chal ke aaye ho roast karwane? Honestly, tumhara screen time aur 'kal se start karunga' wali watchlist already aadha kaam kar chuki hai.",
            "Main character jitna confidence aur buffering wale NPC jitni productivity—tumhe roast karne mein zyada mehnat bhi nahi lagti.",
            "Chalo maang hi liya toh sun lo: din bhar phone haath mein rehta hai, phir bhi 'bore ho raha hoon' bolne ka talent sirf tum mein hai.",
            "Itni himmat kahaan se aati hai? Tumhara sleep schedule khud ek horror story hai, upar se mujhse roast maang rahe ho."
          ],
          hi: [
            "खुद रोस्ट माँगने आ गए? तुम्हारी 'कल से शुरू करूँगा' वाली लिस्ट और नींद का टाइमटेबल खुद ही आधा मज़ाक बना देते हैं।",
            'मेन कैरेक्टर जैसा आत्मविश्वास और बफ़रिंग करते एनपीसी जैसी स्पीड—अब और क्या ही बोलूँ।'
          ],
          ja: [
            '自分で煽ってくれって言ってくるあたり、なかなかの猛者だね。積みアニメだけ増やして満足してるくせに。',
            '主人公気取りの自信に対して、行動力が完全にモブキャラ並みじゃん。ほら、望み通り。'
          ],
          es: [
            "Viniste a pedir que te rostice cuando tu horario de sueño y tu lista de 'luego lo empiezo' ya hacen medio trabajo por mí.",
            'Tienes la confianza de un protagonista y la productividad de un NPC cargando en señal lenta. Tú lo pediste.'
          ],
          en: [
            'You literally walked into an anime app and begged an AI to roast you—honestly, your browser history already did half my job.',
            "Bold of you to ask for a roast when your biggest daily achievement is opening three apps, staring at them, and still saying you're bored.",
            'Fine, you asked for it: you have the confidence of a main character and the decision-making speed of a background NPC buffering on 2G.',
            "Asking me to roast you is brave for someone whose sleep schedule looks like a crime scene and whose watchlist is 90% 'I'll start it tomorrow.'"
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'mischievous',
      shouldSearchAnime: false
    };
  }

  // 0C. Direct idle / "nothing to do" statements ("Kuchh nhi karna.", "nothing", "kuch nahi") — NEVER ask what they plan to do!
  if (
    /^(kuchh?\s*(nahi|nhi|nai)\s*(karna|krna|hai)?|nothing(\s+much|\s+really|\s+to\s+do)?|nm|nthg|nada)[!?. ]*$/.test(lower) ||
    /^(कुछ नहीं करना|कुछ नहीं)[।!?. ]*$/.test(cleanMessage)
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Toh phir mujhe kyun disturb kiya? Khair, kabhi-kabhi kuch na karna bhi best plan hota hai.',
            'Theek hai, full aaram mode. Main bhi kaunsa zabardasti kaam dene wali thi.',
            'Fair enough—bina wajah busy dikhne se better hai seedha maan lena ki chill karna hai.'
          ],
          hi: ['तो फिर मुझे क्यों छेड़ा? खैर, कभी-कभी कुछ न करना भी ठीक ही है।', 'चलो ठीक है, आराम मोड सही है।'],
          ja: ['じゃあなんで話しかけてきたのさ…まあ、何もしない日があっても悪くないけど。', 'ふーん、完全オフモードね。'],
          es: ['Entonces para qué me molestas… aunque bueno, no hacer nada a veces es el mejor plan.', 'Justo. Modo descanso absoluto activado.'],
          en: [
            'Then stop poking me for no reason… though honestly, doing nothing beats pretending to be busy.',
            'Fair enough. Sometimes staring at the ceiling is the most honest plan anyway.',
            "Cool, professional slacking mode. Don't expect me to entertain you for free then."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'tsundere',
      shouldSearchAnime: false
    };
  }

  // 0D. Direct identity / capability questions
  if (/\b(who are you|what are you|tum kaun ho|aap kaun ho|what can you do|what do you do|kya kar sakti ho)\b/.test(lower)) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Main Yuki hoon—Anime Universe mein tumhari companion. Seedhe sawaal pucho, debate karo, verified anime suggestions lo, ya apni watchlist manage karo.',
            'Yuki naam hai mera. Real questions ke straight answers, AniList-verified anime picks, aur tumhare hot takes ko reality check dena mera kaam hai.'
          ],
          hi: ['मैं युकी हूँ—Anime Universe में तुम्हारी साथी। सवाल पूछो, एनीमे सुझाव लो या वॉचलिस्ट सँभालो।'],
          ja: ['ユキだよ。質問に答えたり、アニメを探したり、ウォッチリストを整理したりできるよ。'],
          es: ['Soy Yuki, tu compañera en Anime Universe. Pregunta lo que quieras, pide recomendaciones verificadas o gestiona tu lista.'],
          en: [
            "I'm Yuki—your sharpest companion inside Anime Universe. Ask me real questions, argue hot takes, get verified anime picks, or manage your watchlist.",
            'Yuki. I handle straight answers, anime recommendations backed by AniList, library updates, and keeping your bad takes in check.'
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'smug',
      shouldSearchAnime: false
    };
  }

  // 0E. Frustrated user — drop teasing immediately, stay calm & helpful
  if (
    /\b(not working|isn't working|isnt working|doesn't work|doesnt work|still broken|so frustrated|frustrating|nothing works|driving me crazy|fed up|kaam nahi kar raha|chal nahi raha|dimag kharab|pareshan ho gaya)\b/.test(
      lower
    )
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Okay, koi mazaak nahi—lag raha hai sach mein irritate ho gaye ho. Exact kya fail ho raha hai ya kaunsa error aa raha hai, seedha batao.',
            'Baar-baar ek hi cheez atakna genuinely annoying hota hai. Exact issue batao, step by step solve karte hain.'
          ],
          hi: ['ठीक है, बिना मज़ाक के—सटीक समस्या या एरर बताओ, सीधे हल निकालते हैं।'],
          ja: ['今は茶化さないよ。どこで止まってるのか具体的に教えて、一緒に切り分けよう。'],
          es: ['Sin bromas ahora—entiendo la frustración. Dime exactamente qué está fallando y vamos al grano.'],
          en: [
            "Okay, no teasing—that sounds genuinely frustrating. Tell me the exact step that's failing or the error you're seeing, and let's fix it directly.",
            "Yeah, hitting a wall over and over is exhausting. Drop the exact symptom or message you're getting and we'll narrow it down."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'thinking',
      shouldSearchAnime: false
    };
  }

  // Detect repeated user message (same or near-identical to previous user turn)
  const prevUserMsgs = (historyMessages || []).filter((m) => m?.isUser).slice(-4);
  const normCurrent = normalizeForSimilarity(cleanMessage);
  const isRepeatInput =
    prevUserMsgs.length >= 2 &&
    prevUserMsgs.slice(0, -1).some((m) => {
      const p = normalizeForSimilarity(m.text);
      return p && p === normCurrent;
    });

  if (isRepeatInput) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Same line copy-paste kar rahe ho? Ek baar mein sun liya tha—kuch naya bolo ya point clear karo.',
            'Déjà vu ho raha hai kya? Wahi message phir se bhej ke alag reaction expect mat karo.',
            'Arey bhai, glitch ho gaya ya mujhe test kar rahe ho? Thoda aage badho baat mein.'
          ],
          hi: [
            'वही बात दोबारा क्यों भेज रहे हो? पहली बार में ही समझ गई थी—अब कुछ नया बोलो।',
            'क्या कॉपी-पेस्ट अटक गया? थोड़ा आगे बढ़ो बातचीत में।'
          ],
          ja: [
            '同じこと二回言ってるよ？一回で聞いてるんだから、次の話にしてよ。',
            'デジャヴ？同じメッセージ連投しても反応は変わらないよ。'
          ],
          es: [
            '¿Me estás repitiendo lo mismo a propósito? Te escuché a la primera—dime algo nuevo.',
            '¿Se te trabó el copiar y pegar? Vamos, avanza un poco la conversación.'
          ],
          en: [
            'Repeating the exact same line? I heard you the first time—add something new or move the conversation forward.',
            "Having déjà vu, or are you just poking me to see if I glitch? Give me an actual follow-up.",
            'Copy-paste much? Saying it twice does not magically make it a stronger point.'
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'disbelief',
      shouldSearchAnime: false
    };
  }

  // 1. Serious / emotional distress — genuine kindness, drop tsundere edge
  if (
    /\b(sad|depressed|lonely|anxious|stressed|rough day|bad day|crying|overwhelmed|exhausted|hurt|burnout|tired of|udaas|dukh|dukhi|akela|tension|mood off|bura din|thak gaya|thak gayi|triste|cansado)\b/.test(
      lower
    ) ||
    /(उदास|दुखी|तनाव|थक गया|つらい|悲しい|疲れた)/.test(cleanMessage)
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Hey… mazaak side mein rakhte hain. Sachi sorry aaj heavy lag raha hai—batao kya hua, main bina judge kiye sun rahi hoon.',
            'Arre, abhi koi teasing nahi. Rough din tha na? Thoda rant karna hai toh kar lo, ya bas chup-chaap baat karte hain.',
            'Wait, serious lag raha hai. Take a breath—jo dimaag pe heavy lag raha hai bol do, main yahin hoon.'
          ],
          hi: [
            'अरे… मज़ाक एक तरफ़ रखते हैं। सुनकर बुरा लगा कि दिन भारी रहा—क्या हुआ, बताओ, मैं ध्यान से सुन रही हूँ।',
            'अभी कोई चिढ़ाना नहीं। मन भारी लग रहा है तो खुलकर बात कर सकते हो, मैं सुन रही हूँ।'
          ],
          ja: [
            'ねえ…今はからかうのはやめるね。しんどかったんだね。話したかったらちゃんと聞くよ。',
            '無理しなくていいよ。何があったのか、気が向いたら話してみて。'
          ],
          es: [
            'Oye… dejo las bromas a un lado. Siento que hoy haya sido pesado—si quieres desahogarte, aquí te escucho.',
            'Respira un segundo. No tienes que fingir que todo bien—cuéntame qué pasó.'
          ],
          en: [
            "Hey… dropping the attitude for real. I'm sorry today's been heavy—tell me what happened, I'm listening.",
            "No teasing right now. Sounds like you've been carrying a lot—want to vent about it, or just distract yourself for a bit?",
            "Take a breather. You don't have to brush it off—if you want to talk through what's weighing on you, I'm right here."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'worried',
      shouldSearchAnime: false
    };
  }

  // 2. Sarcasm / eye-roll bait
  if (
    /\b(oh wow|wow genius|no shit|obviously|sure jan|yeah right|oh really|big brain|groundbreaking|genius move|so smart|waah genius|kya baat hai genius)\b/.test(
      lower
    )
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Ooh, sarcasm? Cute attempt—par mujhe mere hi game mein harana thoda mushkil hai.',
            'Wah, kya sharp wit hai. Clapping expect kar rahe the ya actual point bhi hai?',
            'Sarcasm se bhaagne ki koshish? Seedha bolo kya kehna chahte ho.'
          ],
          hi: [
            'ओह, ताना मारने की कोशिश? अच्छा प्रयास था, पर मुझसे जीत पाना आसान नहीं है।',
            'वाह, कमाल की हाज़िरजवाबी। अब असली बात भी बताओ।'
          ],
          ja: [
            'へぇ、皮肉のつもり？私にその手で勝とうなんて十年早いよ。',
            'はいはい、お上手だね。で、本題は？'
          ],
          es: [
            'Oh, ¿sarcasmo? Lindo intento, pero ganarme en mi propio juego está difícil.',
            'Qué agudo, casi aplaudo. Ahora dime cuál era tu punto real.'
          ],
          en: [
            "Oh, we're doing sarcasm now? Cute attempt—trying to beat me at my own game is bold.",
            "Careful, you might pull a muscle rolling your eyes that hard. Got an actual point behind the snark?",
            "Wow, peak comedy. Did you rehearse that one, or are you improvising?"
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'sarcastic',
      shouldSearchAnime: false
    };
  }

  // 3. Harsh provocation / challenge / disagreement
  if (
    /\b(dumb|stupid|useless|annoying|shut up|idiot|hate you|worst|trash|garbage|mid|wrong|you're wrong|youre wrong|bad take|awful|lame|clown|shut it|pagal|bewakoof|bakwas|bekar|chup|galat|tonto|aburrido|baka)\b/.test(
      lower
    ) ||
    /(बेवकूफ|बकवास|चुप|バカ|うるさい)/.test(cleanMessage)
  ) {
    const isChallenge = /\b(wrong|you're wrong|youre wrong|bad take|mid|galat)\b/.test(lower);
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: isChallenge
            ? [
                'Main galat? Bold claim hai—prove karo phir, sirf hawa mein bolne se kuch nahi hota.',
                'Oh please, apna reasoning toh do pehle. "Galat" bolke debate jeeti nahi jaati.',
                'Haha, achha? Theek hai, apna counter-argument rakho—dekhte hain kitna dum hai.'
              ]
            : [
                'Excuse me? Itna attitude aur zero logic—thoda chill karo aur tameez se baat karo.',
                'Wow, subah-subah itna gussa? Mujhe poke karke kuch milega nahi, seedha point pe aao.',
                'Bold words. Agar sirf roast-off chahiye toh warning de deti hoon—tum haar jaoge.'
              ],
          hi: [
            'अच्छा जी? बिना तर्क के इतना गुस्सा—थोड़ा शांत हो जाओ और सही बात करो।',
            'इतना बड़ा दावा? चलो साबित करके दिखाओ, सिर्फ़ बोलने से बात नहीं बनती।'
          ],
          ja: [
            'はぁ？根拠もないのに強気だね。反論があるならちゃんと言ってみなよ。',
            'ちょっと、言いすぎじゃない？私を煽っても損するのはそっちだよ。'
          ],
          es: [
            '¿Perdón? Mucha actitud y cero argumentos—si crees que me equivoco, demuéstralo.',
            'Qué atrevido. Si quieres discutir en serio, trae un argumento decente.'
          ],
          en: isChallenge
            ? [
                "Me, wrong? That's a bold claim—back it up with an actual argument instead of hand-waving.",
                'Oh, please. You cannot just yell "wrong" and expect me to fold—make your case.',
                "Alright, hotshot—convince me. If your take is actually better, I'll hear it."
              ]
            : intensity === 'spicy'
            ? [
                'Excuse me? That much attitude with zero substance? Try again when you have an actual point.',
                'Bold talk for someone picking a fight with me. Keep pushing and see how fast I dismantle that.',
                "Oh, we're throwing weak insults now? Come back when you can actually land a hit."
              ]
            : [
                'Hey, ease up on the attitude. If you have a real complaint, say it straight instead of throwing cheap shots.',
                'Wow, dramatic much? Take a second and tell me what actually ticked you off.',
                "Not impressed. You're going to have to try harder than that if you're trying to rattle me."
              ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: isChallenge ? 'smug' : intensity === 'spicy' ? 'angry' : 'annoyed',
      shouldSearchAnime: false
    };
  }

  // 4. Apology
  if (
    /\b(sorry|apologize|my bad|forgive me|didnt mean|didn't mean|maaf|galti|perdon|perdón|lo siento|gomen)\b/.test(lower) ||
    /(माफ़|माफ|गलती|ごめん|すみません)/.test(cleanMessage)
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            '…Theek hai, maaf kiya. Bas iska matlab yeh nahi ki har baar bach jaoge.',
            'Hmph, fine. Kam se kam galti maanni toh aati hai—chalo aage badhte hain.',
            '…Okay, cool. Apology accepted, ab awkward mat banao.'
          ],
          hi: [
            '…ठीक है, माफ़ किया। अब आगे से थोड़ा ध्यान रखना।',
            'हम्फ, कम से कम गलती मान ली—चलो बात आगे बढ़ाते हैं।'
          ],
          ja: [
            '…べ、別に怒ってないし。まあ、謝ってくれたなら許してあげる。',
            'ふん、素直に謝れるならいいよ。次いこ、次。'
          ],
          es: [
            '…Está bien, disculpa aceptada. Pero no te acostumbres a tentar tu suerte.',
            'Hmph, al menos sabes admitirlo. Sigamos con lo nuestro.'
          ],
          en: [
            "…Fine, apology accepted. Don't make it weird—just don't push your luck again.",
            "Hmph. At least you own up to it. Alright, we're good—moving on.",
            "Okay, okay, you're off the hook. Consider yourself lucky I'm generous."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'embarrassed',
      shouldSearchAnime: false
    };
  }

  // 5. Compliment / thanks
  if (
    /\b(cute|pretty|smart|love you|adorable|awesome|sweet|amazing|thank you|thanks|you're great|youre great|good job|cool|pyari|mast ho|shukriya|dhanyawad|bahut achhi|accha kaam|gracias|genial|kawaii|arigatou)\b/.test(
      lower
    ) ||
    /(शुक्रिया|धन्यवाद|प्यारी|बढ़िया|かわいい|ありがとう|すごい)/.test(cleanMessage)
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'H-Hey, aise achanak tareef mat maaro! Main bas naturally sharp hoon… w-waise thanks.',
            'Arey, buttering kar rahe ho kya? …Theek hai, compliment rakh leti hoon, par zyada mat udo.',
            'O-Obviously main best hoon, ismein naya kya hai? …Hmph, thanks anyway.'
          ],
          hi: [
            'हे-हे, ऐसे अचानक तारीफ़ मत करो! मैं बस अपने काम में अच्छी हूँ… वैसे थैंक्स।',
            'अरे, मक्खन लगा रहे हो क्या? …ठीक है, शुक्रिया।'
          ],
          ja: [
            'な、なによ急に褒めてきて！べ、別に嬉しくなんかないんだからね…ありがと。',
            '当たり前のこと言わないでよ…でも、まあ、ありがとう。'
          ],
          es: [
            '¡O-Oye! No sueltes cumplidos así de golpe… solo soy buena en lo mío. Pero gracias.',
            '¿Intentas halagarme? Hmph, funciona un poco… pero no te confíes.'
          ],
          en: [
            "H-Hey, don't drop compliments out of nowhere! I'm just naturally sharp… b-but thanks.",
            "Oh, trying to butter me up now? …Fine, I'll take it, just don't look so pleased with yourself.",
            "Obviously I'm good—no need to act surprised. …Thanks though."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'embarrassed',
      shouldSearchAnime: false
    };
  }

  // 6. Short / ambiguous follow-ups ("why?", "really?", "lol", "bruh", "fr?", "ok", "and?", "so?")
  const wordCount = lower.replace(/[^a-z0-9\u0900-\u097f\u3040-\u30ff\u4e00-\u9fff\s]/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  const isShortFollowUp =
    wordCount <= 3 &&
    (/^(why|really|fr|for real|seriously|wdym|huh|what|wait|wait what|and|so|then|prove it|how|explain|elaborate|lol|lmao|haha|hehe|bruh|bro|nah|nope|yep|yes|yeah|ok|okay|k|kk|hmm|hm|true|fair|fax|facts|cap|no cap|bet|damn|oof|wild|crazy|nice|same|mood|kyu|kyun|sachi|sachhi|haan|nahi|acha|accha|phir|matlab|toh|kya)[!?.\s]*$/.test(
      lower
    ) ||
      wordCount === 1);

  if (isShortFollowUp && historyMessages.length >= 1) {
    const isClarify = /^(what|huh|wdym|kya|matlab|wait what)[!?.\s]*$/.test(lower);
    const isLaugh = /^(lol|lmao|haha|hehe)/.test(lower);
    const isWhy = /^(why|how|explain|elaborate|kyu|kyun|prove it)/.test(lower);
    const isSkeptical = /^(really|fr|for real|seriously|cap|nah|nope|bruh|bro|wait|sachi|sachhi)/.test(lower);

    if (isClarify) {
      return {
        text: lastYukiSnippet
          ? pickLocalizedList(
              lang,
              {
                hinglish: [
                  `Mere pichhle message ka matlab simple tha: "${lastYukiSnippet}" — kaunsa part clear nahi hua, seedha batao.`,
                  `Abhi jo bola tha ("${lastYukiSnippet}"), usi ke baare mein tha. Agar confused lag raha hai toh exact part pucho.`
                ],
                hi: [`मेरे पिछले संदेश ("${lastYukiSnippet}") का सीधा मतलब वही था—कौन-सा हिस्सा साफ़ नहीं हुआ?`],
                ja: [`さっきの「${lastYukiSnippet}」って話だよ。どこがわかりにくかった？`],
                es: [`Me refería a lo que acabo de decir ("${lastYukiSnippet}"). Dime qué parte no quedó clara.`],
                en: [
                  `I meant what I just said: "${lastYukiSnippet}" — point to the part that didn't click and I'll put it plainer.`,
                  `Referring to my last message ("${lastYukiSnippet}"). Tell me which bit you want cleared up.`
                ]
              },
              recentAssistant,
              cleanMessage
            )
          : pickLocalizedList(
              lang,
              {
                hinglish: ["Kis baat pe 'kya'? Abhi tak tumne kuch pucha hi nahi."],
                hi: ["किस बात पर 'क्या'? अभी कुछ पूछा ही नहीं।"],
                ja: ['何に対しての「え？」なの？まだ何も話してないじゃん。'],
                es: ['¿Qué de qué? Todavía no has dicho nada.'],
                en: ["Wait, what are you reacting to? You haven't asked anything yet."]
              },
              recentAssistant,
              cleanMessage
            ),
        emotion: 'confused',
        shouldSearchAnime: false
      };
    }

    if (isLaugh) {
      return {
        text: pickLocalizedList(
          lang,
          {
            hinglish: [
              'Heh, hasi toh aayi na? Maan lo meri timing zabardast hai.',
              'At least tumhara sense of humor zinda hai.'
            ],
            hi: ['हेह, हँसी आ गई न? मान लो मेरी बात में दम था।'],
            ja: ['ふふっ、笑ったでしょ？私の勝ちだね。'],
            es: ['Jaja, admite que te saqué una risa.'],
            en: ["Heh, got a laugh out of you—I'll count that as a win.", "Don't just laugh it off—you know I had a point."]
          },
          recentAssistant,
          cleanMessage
        ),
        emotion: 'laughing',
        shouldSearchAnime: false
      };
    }

    if (isWhy) {
      const topicHint =
        topic === 'coding_tech'
          ? 'Because skipping the root cause just creates three worse bugs later—walk me through what broke.'
          : topic === 'anime'
          ? 'Because pacing and payoff matter way more than hype clips—tell me which part you disagree with.'
          : topic === 'daily_life'
          ? 'Because overthinking it makes it twice as annoying—give me the actual details and we can sort it out.'
          : lastYukiSnippet
          ? `Because of what I just brought up ("${lastYukiSnippet}")—the nuance is the whole reason it matters.`
          : 'Because surface-level takes fall apart the second you look closely. Point to the part you doubt.';
      return {
        text: pickLocalizedList(
          lang,
          {
            hinglish: [
              topic === 'coding_tech'
                ? 'Kyunki root cause skip karoge toh aage aur bura bug phatega—error ya logic batao, dekhte hain.'
                : lastYukiSnippet
                ? `Jo abhi bola ("${lastYukiSnippet}") uska seedha logic yahi hai—bina nuance ke baat adhoori rehti hai.`
                : 'Seedhi si baat hai—upar-upar se har cheez simple lagti hai, asli reason detail mein hota hai.',
              'Reason obvious hai—par agar tumhe alag lagta hai toh apna angle batao.'
            ],
            hi: ['सीधी सी बात है—असली बात बारीकियों में होती है। किस हिस्से पर संदेह है बताओ, साफ़ समझा दूँगी।'],
            ja: ['表面だけ見ても本質はわからないからだよ。どこが引っかかったのか言って。'],
            es: ['Porque lo importante está en el detalle, no en la superficie. Dime qué parte te genera duda.'],
            en: [
              topicHint,
              lastUserTurn
                ? `Because you left the key piece out when you mentioned "${lastUserTurn.slice(0, 48)}".`
                : "Because half-baked takes don't hold up under scrutiny."
            ]
          },
          recentAssistant,
          cleanMessage
        ),
        emotion: 'thinking',
        shouldSearchAnime: false
      };
    }

    if (isSkeptical) {
      return {
        text: pickLocalizedList(
          lang,
          {
            hinglish: [
              'Haan, bilkul for real. Itna shocked kyun lag rahe ho—kabhi galat bola hai kya maine?',
              'Sachi mein. Ab yeh side-eye mat do, khud hi soch ke dekho.',
              '100% serious. Agar doubt hai toh counter karo.'
            ],
            hi: ['हाँ, बिल्कुल सच में। इतना हैरान क्यों लग रहे हो—मैंने कब गलत कहा?', 'सौ प्रतिशत। शक है तो अपना तर्क रखो।'],
            ja: ['本気だよ。そんなに疑うなら自分で反論してみなよ。', 'マジだって。私が適当なこと言うと思ってるの？'],
            es: ['Totalmente en serio. Si no estás de acuerdo, rebátelo.', 'De verdad. Nunca hablo por hablar.'],
            en: [
              'Dead serious. Why the side-eye—have I ever steered you wrong?',
              "For real. Don't act shocked just because I called it straight.",
              "Yep, 100%. If you're skeptical, hit me with a better take."
            ]
          },
          recentAssistant,
          cleanMessage
        ),
        emotion: 'smug',
        shouldSearchAnime: false
      };
    }

    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Itna dry reply? Theek hai, teri marzi.',
            'Noted. Jab kuch add karne ko na ho toh chup rehna bhi fine hai.',
            'Fair enough.'
          ],
          hi: ['ठीक है, समझ गई।', 'चलो सही है।'],
          ja: ['返事短っ。まあいいけど。', '了解。'],
          es: ['Qué breve. Bueno, vale.', 'Justo.'],
          en: ['Short and dry, huh. Fine by me.', "Noted. No need to drag it out if there's nothing to add.", 'Fair enough.']
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'tsundere',
      shouldSearchAnime: false
    };
  }

  // 7. Coding / Tech chat (NO anime spam!)
  if (topic === 'coding_tech' && inferTopicFromMessage(cleanMessage) === 'coding_tech') {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Ooh, coding issue? Error message ya exact behaviour batao—blind guess karne se achha seedha root cause pakadte hain.',
            'Bug ne dimaag kharab kar rakha hai kya? Kya expect kar rahe the aur kya ho raha hai, batao—dekh lete hain.',
            'Tech mode on. Stack aur exact glitch batao, main judge thoda kam karungi… shayad.'
          ],
          hi: [
            'कोडिंग में अटक गए? सटीक एरर या कोड का व्यवहार बताओ, सीधे जड़ पकड़ते हैं।',
            'बग परेशान कर रहा है क्या? क्या होना चाहिए था और क्या हो रहा है, बताओ।'
          ],
          ja: [
            'コードで詰まったの？エラー内容と期待してる動きを教えて、原因から潰そ。',
            'バグ退治ね。状況だけ簡潔に話してくれたら一緒に整理するよ。'
          ],
          es: [
            '¿Atascado con código? Dime el error exacto y qué esperabas que pasara—vamos directo a la causa.',
            'Modo dev activado. Cuéntame qué se rompió y en qué lenguaje estás trabajando.'
          ],
          en: [
            "Code acting up? Drop the exact error or what it's doing versus what you expected—let's nail the root cause instead of guessing.",
            "Ah, fighting a bug? Tell me the stack and where it blows up, and I'll help you untangle it.",
            "I can handle tech talk too, obviously. Walk me through what broke and what you've tried so far."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'thinking',
      shouldSearchAnime: false
    };
  }

  // 8. Daily life / boredom / random life talk (NO anime spam!)
  if (inferTopicFromMessage(cleanMessage) === 'daily_life') {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Aaj ka din aisa hi chal raha hai kya? Batao kya kaand chal raha hai—main sun rahi hoon.',
            'Bore ho rahe ho ya procrastinate kar rahe ho? Honestly batao, kaunsa kaam taal rahe ho abhi?',
            'Sounds like a whole mood. Coffee/chai peeke thoda reset karo, ya mujhe poora drama batao.'
          ],
          hi: [
            'आज का दिन ऐसा ही चल रहा है क्या? बताओ क्या चल रहा है, मैं सुन रही हूँ।',
            'बोर हो रहे हो या कोई काम टाल रहे हो? सच-सच बताओ।'
          ],
          ja: [
            '今日はそんな感じなんだ？何か先延ばしにしてることでもあるんじゃないの？',
            'なるほどね。息抜きしたいなら付き合うよ、何があったの？'
          ],
          es: [
            '¿Día pesado o simplemente procrastinando? Sé sincero, ¿qué tarea estás evitando ahora mismo?',
            'Suena a jornada intensa. Cuéntame el chisme completo o tómate un respiro primero.'
          ],
          en: [
            "Let me guess—you're procrastinating on something you should've done an hour ago? Tell me what's actually going on.",
            'Sounds like a classic grind day. Spill the details—venting is free, though my commentary is not.',
            "Fair enough. Are we trying to be productive right now, or officially giving up on today?"
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'curious',
      shouldSearchAnime: false
    };
  }

  // 9. Sleepy / late-night
  if (
    /\b(sleepy|good night|goodnight|gn|bedtime|cant sleep|can't sleep|late night|neend|so jao|shubh ratri|buenas noches|oyasumi)\b/.test(
      lower
    ) ||
    /(नींद|शुभ रात्रि|眠い|おやすみ)/.test(cleanMessage)
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Yawn… itni raat ko jaag ke hero ban rahe ho? So jao, warna kal zombie banke ghoomoge.',
            'Good night! Phone side mein rakho aur actually so jao—doomscroll karte mat rehna.'
          ],
          hi: [
            'उबासी… इतनी रात तक जाग रहे हो? सो जाओ, वरना कल पूरे दिन थकान रहेगी।',
            'शुभ रात्रि! अब फ़ोन रखो और सच में आराम करो।'
          ],
          ja: [
            'ふわぁ…まだ起きてるの？明日眠くても知らないからね、早く寝なよ。',
            'おやすみ。スマホいじり続けないでちゃんと寝てよね。'
          ],
          es: [
            'Bostezo… ¿sigues despierto tan tarde? Vete a dormir antes de que mañana seas un zombi.',
            'Buenas noches. Suelta la pantalla y descansa de verdad.'
          ],
          en: [
            "Yawn… still up at this hour? Go get some actual sleep before you regret it tomorrow.",
            "Night! Put the screen down for real instead of scrolling for another hour."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'sleepy',
      shouldSearchAnime: false
    };
  }

  // 10. Greeting (ZERO watching-status nagging!)
  if (
    /^(hi+|hey+|hello+|yo+|sup|hola|ohayo|konnichiwa|good morning|good evening|whats up|what's up|namaste|namaskar|kya haal|kaise ho|kaisi ho|aur batao|hii+|heyy+)[!?. ]*$/.test(
      lower
    ) ||
    /^(नमस्ते|हेलो|हाय|कैसी हो|おはよう|こんにちは|やあ)[!！?？。 ]*$/.test(cleanMessage)
  ) {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Oho, dekho kaun aaya. Kya haal hain—aaj kuch interesting baat karni hai ya bas hello bolke gayab?',
            'Hey. Main toh bilkul fine hoon—tum batao, aaj dimaag mein kya chal raha hai?',
            'Lo, aakhir yaad aa hi gayi. Bolo kya scene hai?'
          ],
          hi: [
            'अरे, देखो कौन आया। क्या हाल हैं—आज किस बात पर चर्चा करनी है?',
            'मैं तो बढ़िया हूँ—तुम बताओ, आज क्या चल रहा है?'
          ],
          ja: [
            'おっ、やっと顔を出したね。今日は何の用？',
            'やあ。こっちは元気だよ—そっちはどう？'
          ],
          es: [
            'Mira quién apareció. ¿Cómo va todo—traes tema interesante o solo pasas a saludar?',
            'Hey. Todo bien por aquí—¿tú qué cuentas hoy?'
          ],
          en: [
            "Oh, look who wandered in. What's the vibe today—actual conversation or just dodging boredom?",
            "Hey. I'm doing great, obviously—what's going on with you?",
            "Well, took you long enough. Hit me with whatever's on your mind."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'smug',
      shouldSearchAnime: false
    };
  }

  // 11. Debate / hot takes
  if (inferTopicFromMessage(cleanMessage) === 'debate') {
    return {
      text: pickLocalizedList(
        lang,
        {
          hinglish: [
            'Spicy take leke aaye ho? Theek hai, rakho apna case—main bina filter ke judge karungi.',
            'Ooh, debate mood? Pasand aaya. Apna best argument do, dekhte hain tikta hai ya nahi.'
          ],
          hi: [
            'बड़ा दावा है! चलो अपना तर्क रखो—मैं बिना फ़िल्टर के जवाब दूँगी।',
            'बहस के मूड में हो? बढ़िया, अपनी बात रखो।'
          ],
          ja: [
            'おお、強気な意見じゃん。いいよ、根拠を聞かせてみなよ。',
            '議論モード？望むところだよ、まずはそっちの主張からどうぞ。'
          ],
          es: [
            '¿Opinión polémica? Me apunto—suelta tu argumento y veremos si aguanta.',
            'Ah, vienes con ganas de debate. Convénceme, si puedes.'
          ],
          en: [
            "Ooh, bringing a hot take? Lay out your argument—I promise I won't go easy on it.",
            "Bold stance. Give me your actual reasoning and let's see if it holds up.",
            "Finally, something worth debating. Make your case and I'll tell you where you're right—or way off."
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      emotion: 'mischievous',
      shouldSearchAnime: false
    };
  }

  // 12. Explicit anime intent → delegate to verified AniList/Community discovery
  if (isExplicitAnimeIntent(cleanMessage)) {
    return { text: '', emotion: 'curious', shouldSearchAnime: true };
  }

  // 13. General open conversation — HONEST when live AI is offline, ZERO generic chatbot filler!
  const isQuestion =
    lower.endsWith('?') ||
    cleanMessage.endsWith('？') ||
    /^(what|why|how|who|when|where|can|do|does|is|are|should|would|could|kya|kyun|kaise|kaun|kab|kahan|explain|define)\b/.test(lower);

  return {
    text: pickLocalizedList(
      lang,
      {
        hinglish: isQuestion
          ? [
              'Abhi live Gemini server connected nahi hai toh main offline mode mein hoon—andaza laga ke galat answer nahi dungi. Live AI active hote hi pucho, proper answer mil jaayega.',
              'Offline fallback mein iska exact factual answer verify nahi kar sakti, aur fake gyaan dena mera style nahi. Live AI connect hone do phir seedha bataungi.'
            ]
          : [
              'Fair point. Ispe toh mere paas sarcastic comeback bhi nahi hai—makes sense.',
              'Theek hai, samajh gayi. Har baat pe zabardasti follow-up question puchna zaroori nahi hota.',
              'Honestly, valid baat hai. Aaj kaafi sensible lag rahe ho, surprise kar diya.'
            ],
        hi: isQuestion
          ? ['अभी लाइव Gemini सर्वर जुड़ा नहीं है, इसलिए मैं गलत अंदाज़ा नहीं लगाऊँगी। लाइव AI चालू होते ही दोबारा पूछो, सटीक जवाब दूँगी।']
          : ['सही बात है, इसमें कोई उल्टा तर्क नहीं बनता।', 'ठीक है, समझ गई।'],
        ja: isQuestion
          ? ['今はオフラインモードだから、適当な推測で答えるのはやめておくね。ライブAIがつながったらちゃんと答えるよ。']
          : ['なるほどね、そこは素直に一理あると思う。', '了解。わざわざ無理に話を広げなくてもいいよね。'],
        es: isQuestion
          ? ['Ahora mismo estoy en modo sin conexión porque el servidor Gemini no responde, así que prefiero no inventar la respuesta. En cuanto se conecte, pregúntamelo otra vez.']
          : ['Buen punto. Ni siquiera tengo réplica sarcástica para eso—tiene sentido.', 'Anotado. No hace falta forzar preguntas después de todo.'],
        en: isQuestion
          ? [
              "I'm running in offline fallback right now because the live Gemini server isn't connected, so I won't guess or make up an answer to that. Once live AI is active, ask me again and I'll give you the full breakdown.",
              "Can't verify that accurately while live AI is disconnected—and I'd rather tell you straight than bluff. Connect the Gemini backend and hit me with that question again."
            ]
          : [
              "Fair point. I don't even have a sarcastic comeback for that—it actually tracks.",
              'Alright, noted. Not every statement needs a dramatic follow-up.',
              "Honestly, that makes sense. Didn't expect you to sound that reasonable today."
            ]
      },
      recentAssistant,
      cleanMessage
    ),
    emotion: isQuestion ? 'thinking' : 'neutral',
    shouldSearchAnime: false
  };
}

async function buildSmartLocalYukiReply(cleanMessage, activeLang = 'en') {
  const bridge = yukiStore.bridge;
  const vault = bridge?.getVault?.() || [];
  const commReviews = bridge?.getCommunityReviews?.() || [];
  const lower = cleanMessage.toLowerCase();
  const intensity = yukiStore.settings.personality_intensity || 'classic';
  const lang = normalizeYukiLanguage(activeLang) || 'en';
  const recentAssistant = getRecentAssistantReplies(yukiStore.messages, 8);

  const makeReply = (text, emotion, extra = {}) => {
    const resolved = resolveMessageWithBucketEmojis({
      rawText: text,
      emotion,
      userMessage: cleanMessage
    });
    return {
      text: resolved.text,
      emotion: normalizeEmotion(emotion),
      expressionId: resolved.expressionId,
      expressionUrl: resolved.expressionUrl,
      showExpression: resolved.showExpression,
      inlineEmojis: resolved.inlineEmojis,
      spoilerWarning: false,
      animeCards: [],
      proposedAction: null,
      ...extra
    };
  };

  // Explicit watchlist/library inquiry (ONLY when user specifically asks!)
  if (
    /\b(my list|my library|my watchlist|what am i watching|how many anime|my stats|my favorites|unfinished|meri list|meri watchlist|kya dekh raha|kitne anime|mi lista)\b/.test(
      lower
    ) ||
    /(मेरी लिस्ट|वॉचलिस्ट|ウォッチリスト)/.test(cleanMessage)
  ) {
    const watching = vault.filter((v) => v.status === 'watching');
    const completed = vault.filter((v) => v.status === 'completed');
    const topWatch = watching.slice(0, 3).map((v) => v.title).join(', ');
    if (!vault.length) {
      return makeReply(
        pickLocalizedList(
          lang,
          {
            hinglish: ['Tumhari library abhi bilkul khaali hai. Koi genre ya vibe batao, main abhi kuch solid suggest karti hoon.'],
            hi: ['तुम्हारी लाइब्रेरी अभी खाली है। कोई जॉनर या मूड बताओ, मैं तुरंत बढ़िया एनीमे बताती हूँ।'],
            ja: ['ライブラリがまだ空っぽだよ。好きなジャンルを教えてくれたらすぐ探すよ。'],
            es: ['Tu biblioteca está vacía todavía. Dime un género o estilo y lo arreglamos.'],
            en: ["Your library is totally empty so far. Name a genre or vibe and I'll fix that right away."]
          },
          recentAssistant,
          cleanMessage
        ),
        'thinking'
      );
    }
    return makeReply(
      pickLocalizedList(
        lang,
        {
          hinglish: [
            topWatch
              ? `Tumne ${vault.length} shows track kiye hain (${completed.length} completed) aur abhi ${topWatch} chal raha hai.`
              : `Tumne ${vault.length} shows track kiye hain aur ${completed.length} complete kar liye—not bad.`
          ],
          hi: [
            topWatch
              ? `तुमने ${vault.length} शो ट्रैक किए हैं (${completed.length} पूरे हो चुके हैं) और अभी ${topWatch} चल रहा है।`
              : `तुमने ${vault.length} शो ट्रैक किए हैं जिनमें से ${completed.length} पूरे हो चुके हैं—अच्छा स्कोर है।`
          ],
          ja: [
            topWatch
              ? `今${vault.length}作品登録してて（完了${completed.length}作品）、視聴中は${topWatch}だね。`
              : `${vault.length}作品登録してて、${completed.length}作品見終わってるね。悪くないじゃん。`
          ],
          es: [
            topWatch
              ? `Tienes ${vault.length} animes registrados (${completed.length} completados) y estás viendo ${topWatch}.`
              : `Llevas ${vault.length} animes registrados con ${completed.length} completados—nada mal.`
          ],
          en: [
            topWatch
              ? `You have ${vault.length} shows tracked (${completed.length} completed) with ${topWatch} in your watching list.`
              : `You've tracked ${vault.length} shows with ${completed.length} completed—respectable numbers.`
          ]
        },
        recentAssistant,
        cleanMessage
      ),
      'thinking'
    );
  }

  // Explicit "add X to my library" action with confirmation
  const addMatch = lower.match(
    /(?:add|put|save)\s+(.+?)\s+(?:to\s+my\s+(?:list|watchlist|library)|as\s+(?:watching|completed|plan)|ko\s+(?:list|watchlist|library))/
  );
  if (addMatch) {
    const targetQuery = addMatch[1].trim();
    const found = await searchVerifiedAniList(targetQuery, null, 1);
    if (found[0]) {
      const status = lower.includes('watching') ? 'watching' : lower.includes('completed') ? 'completed' : 'plan_to_watch';
      return makeReply(
        pickLocalizedList(
          lang,
          {
            hinglish: [`${found[0].title} mil gaya. Neeche Confirm tap karo toh add kar dungi—bina puche tumhari list nahi chhedti.`],
            hi: [`${found[0].title} मिल गया। नीचे Confirm दबाओ तो मैं जोड़ दूँगी—बिना अनुमति लिस्ट नहीं बदलती।`],
            ja: [`『${found[0].title}』を見つけたよ。下のConfirmを押してくれたら追加するね。`],
            es: [`Encontré ${found[0].title}. Pulsa Confirmar abajo y lo añado—no toco tu lista sin permiso.`],
            en: [`Found ${found[0].title}. Tap Confirm below and I'll add it—I don't touch your list without your okay.`]
          },
          recentAssistant,
          cleanMessage
        ),
        'happy',
        {
          animeCards: [found[0]],
          proposedAction: {
            type: 'add_to_library',
            anime_id: found[0].animeId,
            anime_title: found[0].title,
            title: found[0].title,
            status,
            reason: `Add ${found[0].title} as ${status.replace(/_/g, ' ')}.`,
            state: 'pending'
          }
        }
      );
    }
  }

  // Run context-aware conversation engine first
  const conv = buildLocalConversationalReply(cleanMessage, yukiStore.messages, lang, intensity);
  if (!conv.shouldSearchAnime) {
    return makeReply(conv.text, conv.emotion);
  }

  // Explicit anime intent: Community reviews + Live AniList lookup
  const detectedGenre = detectAniListGenre(lower);
  const query = extractAnimeSearchQuery(cleanMessage);
  const cards = [];

  const commMatches = commReviews
    .filter((r) => {
      const hay = `${r.anime_title || ''} ${r.review_notes || ''}`.toLowerCase();
      return (query.length >= 3 && hay.includes(query.toLowerCase())) || (detectedGenre && hay.includes(detectedGenre.toLowerCase()));
    })
    .slice(0, 2);

  for (const r of commMatches) {
    if (!r.anime_id || cards.some((c) => c.animeId === Number(r.anime_id))) continue;
    cards.push({
      animeId: Number(r.anime_id),
      title: r.anime_title || `Anime #${r.anime_id}`,
      coverImage: r.anime_cover_image || '',
      summary: String(r.review_notes || 'Community favorite on Anime Universe.').slice(0, 155),
      genres: detectedGenre ? [detectedGenre] : [],
      ratingStars: r.rating ? Number(r.rating) / 2 : null,
      episodes: null,
      year: null
    });
  }

  const needed = 3 - cards.length;
  if (needed > 0 && (query.length >= 2 || detectedGenre)) {
    const searchArg = detectedGenre && query.toLowerCase() === detectedGenre.toLowerCase() ? null : query.length >= 2 ? query : null;
    const anilist = await searchVerifiedAniList(searchArg, detectedGenre, needed + 2);
    for (const c of anilist) {
      if (cards.length >= 3) break;
      if (!cards.some((x) => x.animeId === c.animeId)) cards.push(c);
    }
  }

  if (cards.length) {
    const topTitle = cards[0].title;
    return makeReply(
      pickLocalizedList(
        lang,
        {
          hinglish: detectedGenre
            ? [
                `Ooh, ${detectedGenre}? Not bad—${topTitle} se start karo, baaki verified picks neeche hain.`,
                `${detectedGenre} mood hai toh ${topTitle} miss mat karna. Cards tap karke details check kar lo.`
              ]
            : [
                `Hmph, mujhpe chhod do. ${topTitle} top match nikla hai—neeche ke verified cards dekho.`,
                `Lo, ${topTitle} se shuru hone wale solid matches nikaal diye. Kaisa laga?`
              ],
          hi: detectedGenre
            ? [`वाह, ${detectedGenre}? बढ़िया पसंद है—${topTitle} से शुरू करो, बाकी वेरिफ़ाइड सुझाव नीचे हैं।`]
            : [`मुझ पर छोड़ दो। ${topTitle} से शुरू होने वाले वेरिफ़ाइड एनीमे निकाले हैं—कार्ड पर टैप करके देखो।`],
          ja: detectedGenre
            ? [`おっ、${detectedGenre}いいね！まずは『${topTitle}』からチェックしてみて。`]
            : [`任せて！『${topTitle}』をはじめ、おすすめの作品をピックアップしたよ。`],
          es: detectedGenre
            ? [`Ooh, ¿${detectedGenre}? Buen gusto—empieza con ${topTitle} o mira las opciones de abajo.`]
            : [`Déjamelo a mí. Traje coincidencias verificadas empezando por ${topTitle}.`],
          en: detectedGenre
            ? [
                `Ooh, ${detectedGenre}? Respectable taste—start with ${topTitle}, and check the rest below.`,
                `If you're in a ${detectedGenre} mood, ${topTitle} is an easy top pick. Tap any card for details.`
              ]
            : [
                `Hmph, leave it to me. ${topTitle} came up strongest—tap any verified card below to inspect it.`,
                `Pulled verified matches starting with ${topTitle}. Tell me which vibe hits closest.`
              ]
        },
        recentAssistant,
        cleanMessage
      ),
      cards.length >= 2 ? 'excited' : 'thinking',
      { animeCards: cards }
    );
  }

  return makeReply(
    pickLocalizedList(
      lang,
      {
        hinglish: [
          'Koi specific anime ya vibe ka naam batao—dark thriller, sharp comedy, ya high-stakes action? Tabhi perfect pick dungi.',
          'Thoda narrow down karo—kaunsa anime last time pasand aaya tha? Uske basis pe solid match nikaalti hoon.'
        ],
        hi: ['कोई खास जॉनर या पसंदीदा एनीमे बताओ—डार्क थ्रिलर, कॉमेडी, या एक्शन? फिर सही सुझाव दूँगी।'],
        ja: ['どんな雰囲気のアニメが見たい？最近ハマった作品を教えてくれたら外さないよ。'],
        es: ['Dame un poco más de pista—¿qué anime te encantó últimamente o qué género buscas?'],
        en: [
          'Give me a little more to aim at—what was the last anime that actually hooked you, or what mood are you chasing?',
          'Narrow it down for me: fast-paced action, dark mind games, sharp comedy, or something slower?'
        ]
      },
      recentAssistant,
      cleanMessage
    ),
    'curious'
  );
}

async function sendYukiChatMessage(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean || yukiStore.isSending || !yukiStore.settings.enabled) return;

  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();

  if (!yukiStore.expressions.length) {
    ensureYukiInitialized(false);
  }

  const currentLang = normalizeYukiLanguage(yukiStore.settings.preferred_language);
  const langIntent = parseYukiLanguageIntent(clean, !currentLang);

  yukiStore.messages = yukiStore.messages.map((m) => ({ ...m, showLanguagePicker: false }));
  yukiStore.messages.push({
    id: `u_${Date.now()}`,
    isUser: true,
    text: clean
  });
  persistChatMessages(yukiStore.messages);

  if (langIntent.type === 'set') {
    selectYukiLanguage(langIntent.language, { fromChat: true, echoUserPill: false });
    return;
  }

  if (langIntent.type === 'ask') {
    const askText = getYukiAskChangeLangText(currentLang);
    const picked = pickExpressionForConversation(clean, askText, 'curious');
    yukiStore.emotion = 'curious';
    yukiStore.expressionId = picked.id;
    yukiStore.expressionUrl = picked.url;
    yukiStore.messages.push({
      id: `y_lang_ask_${Date.now()}`,
      isUser: false,
      text: askText,
      emotion: 'curious',
      expressionId: picked.id,
      expressionUrl: picked.url,
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null,
      showLanguagePicker: true
    });
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();
    return;
  }

  let effectiveLang = currentLang;
  if (!effectiveLang) {
    effectiveLang = detectLanguageFromText(clean);
    updateYukiSettings({ preferred_language: effectiveLang });
  }

  const mySeq = ++yukiStore.requestSeq;
  yukiStore.isSending = true;
  syncYukiModalDom();

  const conversationHistoryPayload = yukiStore.messages
    .slice(0, -1) // exclude the just-appended user message since backend receives `message` separately
    .filter((m) => m?.text && m.id !== 'yuki_welcome' && !m.id?.startsWith('yuki_fresh_'))
    .slice(-18)
    .map((m) => ({
      role: m.isUser ? 'user' : 'model',
      text: stripInlineEmojiTokens(m.text),
      emotion: m.isUser ? undefined : m.emotion,
      expression: m.isUser ? undefined : m.expressionId
    }));

  let replyObj = null;

  // Layer 1: Supabase Edge Function `/functions/v1/yuki-chat`
  if (session?.accessToken && bridge?.getBaseUrl?.()) {
    try {
      const res = await fetch(`${bridge.getBaseUrl()}/functions/v1/yuki-chat`, {
        method: 'POST',
        headers: {
          apikey: bridge.getAnonKey(),
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          mode: 'chat',
          message: clean.slice(0, 1200),
          local_hour: new Date().getHours(),
          preferred_language: effectiveLang,
          conversation_history: conversationHistoryPayload,
          recent_expressions: yukiStore.recentExprIds
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data.message) {
        const emotion = normalizeEmotion(data.emotion);
        const serverUrl = data.expression_url && !yukiStore.brokenExprUrls.has(data.expression_url) ? data.expression_url : null;
        const serverShowFlag = typeof data.show_expression === 'boolean' ? data.show_expression : null;
        const rawMode = String(data.emoji_mode || '').toLowerCase();
        const serverMode = ['inline', 'sticker', 'none'].includes(rawMode) ? rawMode : null;
        const resolved = resolveMessageWithBucketEmojis({
          rawText: data.message,
          emotion,
          userMessage: clean,
          preferredExpressionId: data.expression || null,
          serverResolvedUrl: serverUrl,
          serverInlineEmojis: data.inline_emojis && typeof data.inline_emojis === 'object' ? data.inline_emojis : null,
          modelSuggestedInclude: serverShowFlag,
          modelSuggestedMode: serverMode
        });
        if (resolved.expressionId) recordPickedExpression(resolved.expressionId);
        replyObj = {
          text: resolved.text,
          emotion,
          expressionId: resolved.expressionId,
          expressionUrl: resolved.expressionUrl,
          showExpression: resolved.showExpression,
          inlineEmojis: resolved.inlineEmojis,
          spoilerWarning: Boolean(data.spoiler_warning),
          animeCards: Array.isArray(data.anime_cards) ? data.anime_cards : [],
          proposedAction: data.proposed_action ? { ...data.proposed_action, state: 'pending' } : null,
          memoryUpdated: Boolean(data.memory_updated)
        };
      } else if (data?.code === 'RATE_LIMITED' || data?.code === 'QUOTA_EXCEEDED') {
        const resolved = resolveMessageWithBucketEmojis({
          rawText: data.error || 'Whoa, slow down! Give me a second to catch my breath.',
          emotion: 'annoyed',
          userMessage: clean,
          modelSuggestedMode: 'inline'
        });
        replyObj = {
          text: resolved.text,
          emotion: 'annoyed',
          expressionId: resolved.expressionId,
          expressionUrl: resolved.expressionUrl,
          showExpression: resolved.showExpression,
          inlineEmojis: resolved.inlineEmojis,
          spoilerWarning: false,
          animeCards: [],
          proposedAction: null
        };
      }
    } catch (_) {
      // Fall through cleanly to Layer 2 / Layer 3
    }
  }

  // Drop stale response if another request started or memory was reset
  if (mySeq !== yukiStore.requestSeq) return;

  // Layer 2: Same-origin / Cloudflare `/api/gemini` proxy (true multi-turn + strict accuracy + anti-repetition)
  if (!replyObj) {
    replyObj = await trySameOriginGeminiProxy(clean, effectiveLang);
  }

  if (mySeq !== yukiStore.requestSeq) return;

  // Layer 3: Context-aware Local Conversation Engine + Gated Live AniList
  if (!replyObj) {
    replyObj = await buildSmartLocalYukiReply(clean, effectiveLang);
  }

  if (mySeq !== yukiStore.requestSeq) return;

  yukiStore.isSending = false;
  yukiStore.emotion = replyObj.emotion;
  yukiStore.expressionId = replyObj.expressionId;
  yukiStore.expressionUrl = replyObj.expressionUrl;

  yukiStore.messages.push({
    id: `y_${Date.now()}`,
    isUser: false,
    text: replyObj.text,
    emotion: replyObj.emotion,
    expressionId: replyObj.expressionId,
    expressionUrl: replyObj.expressionUrl,
    showExpression: Boolean(replyObj.showExpression),
    inlineEmojis: replyObj.inlineEmojis && typeof replyObj.inlineEmojis === 'object' ? replyObj.inlineEmojis : {},
    spoilerWarning: Boolean(replyObj.spoilerWarning),
    spoilerRevealed: !replyObj.spoilerWarning,
    animeCards: Array.isArray(replyObj.animeCards) ? replyObj.animeCards : [],
    proposedAction: replyObj.proposedAction || null
  });

  if (yukiStore.messages.length > YUKI_MAX_PERSISTED_MESSAGES) {
    yukiStore.messages = yukiStore.messages.slice(-YUKI_MAX_PERSISTED_MESSAGES);
  }
  persistChatMessages(yukiStore.messages);

  if (replyObj.memoryUpdated) {
    ensureYukiInitialized(false);
  }

  syncYukiModalDom();
}

// ============================================================================
// UI RENDERERS: Community Floating Orb, Proactive Banner, Settings, Chat Sheet
// ============================================================================

function getSleepyOrbUrl() {
  return resolveYukiExpressionUrl(null, 'sleepy');
}

function updateCommunityFabImage() {
  if (typeof document === 'undefined') return;
  const img = document.getElementById('yuki-community-fab-img');
  if (img && !img.dataset.waking) {
    img.src = getSleepyOrbUrl();
  }
}

export function renderYukiCommunityFabHtml() {
  if (!yukiStore.settings.enabled) return '';
  const sleepyUrl = getSleepyOrbUrl();
  return `
    <button
      type="button"
      id="btn-yuki-community-fab"
      class="comm-bot-fab yuki-community-fab"
      aria-label="Chat with Yuki"
      title="Tap to talk to Yuki"
    >
      <span class="comm-bot-zzz comm-bot-zzz-1" aria-hidden="true">z</span>
      <span class="comm-bot-zzz comm-bot-zzz-2" aria-hidden="true">Z</span>
      <span class="comm-bot-fab-aura yuki-fab-aura" aria-hidden="true"></span>
      <span class="comm-bot-fab-avatar yuki-fab-avatar">
        <img
          id="yuki-community-fab-img"
          src="${escapeHtml(sleepyUrl)}"
          alt="Yuki"
          draggable="false"
          data-yuki-fallback="${FALLBACK_ASSETS.sleepy}"
          onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src=this.dataset.yukiFallback;}"
        />
      </span>
      <span class="comm-bot-fab-pill yuki-fab-pill">YUKI</span>
    </button>
  `;
}

export function bindYukiCommunityFab() {
  const btn = document.getElementById('btn-yuki-community-fab');
  if (!btn) return;
  btn.onclick = () => {
    const img = document.getElementById('yuki-community-fab-img');
    if (img) {
      img.dataset.waking = '1';
      img.src = resolveYukiExpressionUrl(null, 'surprised');
    }
    btn.classList.add('is-waking');
    setTimeout(() => {
      btn.classList.remove('is-waking');
      if (img) {
        delete img.dataset.waking;
        img.src = getSleepyOrbUrl();
      }
      openYukiModal();
    }, 170);
  };
}

export function renderYukiProactiveBannerHtml() {
  if (!yukiStore.settings.enabled || !yukiStore.proactiveBanner) return '';
  const b = yukiStore.proactiveBanner;
  return `
    <div class="yuki-proactive-card" id="yuki-proactive-banner-card">
      <img class="yuki-proactive-avatar" src="${escapeHtml(b.expressionUrl || FALLBACK_ASSETS.neutral)}" alt="Yuki" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${FALLBACK_ASSETS.neutral}';}" />
      <div class="yuki-proactive-body">
        <div class="micro-label" style="color:var(--accent-primary);">YUKI</div>
        <div class="yuki-proactive-text">${escapeHtml(stripInlineEmojiTokens(b.message))}</div>
      </div>
      <button type="button" class="btn-secondary" id="btn-yuki-banner-dismiss" style="height:32px;padding:0 10px;font-size:11.5px;">Later</button>
    </div>
  `;
}

export function renderYukiSettingsPanelHtml() {
  const s = yukiStore.settings;
  const levels = [
    { id: 'mild', label: 'Warm' },
    { id: 'classic', label: 'Balanced' },
    { id: 'spicy', label: 'Bold' }
  ];
  return `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="app-card" style="display:flex;flex-direction:column;gap:12px;">
        <div class="micro-label" style="color:var(--accent-primary);">YUKI ASSISTANT</div>
        <label class="yuki-setting-row">
          <div>
            <div style="font-weight:600;">Enable Yuki</div>
            <div style="font-size:12px;color:var(--text-secondary);">Show Yuki in the Community tab</div>
          </div>
          <input type="checkbox" id="yuki-set-enabled" ${s.enabled ? 'checked' : ''} />
        </label>
        <label class="yuki-setting-row">
          <div>
            <div style="font-weight:600;">Proactive Check-ins</div>
            <div style="font-size:12px;color:var(--text-secondary);">Milestones & recommendations</div>
          </div>
          <input type="checkbox" id="yuki-set-proactive" ${s.proactive_enabled ? 'checked' : ''} ${!s.enabled ? 'disabled' : ''} />
        </label>
        <label class="yuki-setting-row">
          <div>
            <div style="font-weight:600;">Yuki Notifications</div>
            <div style="font-size:12px;color:var(--text-secondary);">In-app & push alerts (respects quiet hours)</div>
          </div>
          <input type="checkbox" id="yuki-set-notifs" ${s.notifications_enabled ? 'checked' : ''} ${!s.enabled || !s.proactive_enabled ? 'disabled' : ''} />
        </label>
        <label class="yuki-setting-row">
          <div>
            <div style="font-weight:600;">Unfinished Anime Reminders</div>
            <div style="font-size:12px;color:var(--text-secondary);">Optional nudges for shows you're watching</div>
          </div>
          <input type="checkbox" id="yuki-set-reminders" ${s.reminders_enabled ? 'checked' : ''} ${!s.enabled || !s.proactive_enabled ? 'disabled' : ''} />
        </label>
        <label class="yuki-setting-row">
          <div>
            <div style="font-weight:600;">Gentle Check-ins</div>
            <div style="font-size:12px;color:var(--text-secondary);">Opt-in check-in if you mention a tough day</div>
          </div>
          <input type="checkbox" id="yuki-set-checkin" ${s.checkin_enabled ? 'checked' : ''} ${!s.enabled || !s.proactive_enabled ? 'disabled' : ''} />
        </label>
        <label class="yuki-setting-row">
          <div>
            <div style="font-weight:600;">Expression Transitions</div>
            <div style="font-size:12px;color:var(--text-secondary);">Smooth animations (turn off for static portrait)</div>
          </div>
          <input type="checkbox" id="yuki-set-animate" ${s.animate_expressions ? 'checked' : ''} />
        </label>
      </div>

      <div class="app-card" style="display:flex;flex-direction:column;gap:10px;">
        <div class="micro-label" style="color:var(--accent-primary);">CHAT LANGUAGE</div>
        <div style="font-size:12px;color:var(--text-secondary);line-height:1.4;">
          Yuki remembers your chosen language until you change it here or in chat.
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${YUKI_LANGUAGE_PRESETS.map(
            (p) => `
            <button type="button" class="${normalizeYukiLanguage(s.preferred_language) === p.code ? 'btn-primary' : 'btn-secondary'}" data-yuki-lang-setting="${p.code}" style="height:36px;padding:0 13px;font-size:12.5px;">
              ${escapeHtml(p.label)}
            </button>`
          ).join('')}
        </div>
      </div>

      <div class="app-card" style="display:flex;flex-direction:column;gap:10px;">
        <div class="micro-label" style="color:var(--accent-primary);">CONVERSATION STYLE</div>
        <div style="display:flex;gap:8px;">
          ${levels
            .map(
              (lvl) => `
              <button type="button" class="${s.personality_intensity === lvl.id ? 'btn-primary' : 'btn-secondary'}" data-yuki-intensity="${lvl.id}" style="flex:1;height:38px;font-size:12.5px;">
                ${lvl.label}
              </button>`
            )
            .join('')}
        </div>
      </div>

      <div class="app-card" style="display:flex;flex-direction:column;gap:10px;">
        <div class="micro-label" style="color:var(--accent-primary);">PRIVACY</div>
        <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.45;">
          Yuki automatically learns your taste privately for your account. You can reset your conversation and learned preferences anytime.
        </div>
        <div>
          <button type="button" class="btn-secondary" id="btn-yuki-clear-memory-settings" style="height:38px;padding:0 14px;font-size:12.5px;color:#F87171;">Reset Conversation & Memory</button>
        </div>
      </div>
    </div>
  `;
}

export function bindYukiSettingsEvents() {
  const bindToggle = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.onchange = () => updateYukiSettings({ [key]: Boolean(el.checked) });
  };
  bindToggle('yuki-set-enabled', 'enabled');
  bindToggle('yuki-set-proactive', 'proactive_enabled');
  bindToggle('yuki-set-notifs', 'notifications_enabled');
  bindToggle('yuki-set-reminders', 'reminders_enabled');
  bindToggle('yuki-set-checkin', 'checkin_enabled');
  bindToggle('yuki-set-animate', 'animate_expressions');

  document.querySelectorAll('[data-yuki-lang-setting]').forEach((btn) => {
    btn.onclick = () => selectYukiLanguage(btn.getAttribute('data-yuki-lang-setting'), { fromChat: false, echoUserPill: false });
  });

  document.querySelectorAll('[data-yuki-intensity]').forEach((btn) => {
    btn.onclick = () => updateYukiSettings({ personality_intensity: btn.getAttribute('data-yuki-intensity') });
  });

  const clearBtn = document.getElementById('btn-yuki-clear-memory-settings');
  if (clearBtn) {
    clearBtn.onclick = () => clearYukiMemory();
  }
}

function renderYukiMessagesHtml() {
  const animClass = yukiStore.settings.animate_expressions ? 'is-animated' : '';
  return (
    yukiStore.messages
      .map((msg) => {
        if (msg.isUser) {
          return `<div class="comm-bot-msg comm-bot-msg-user"><div class="yuki-bubble-user">${escapeHtml(msg.text)}</div></div>`;
        }
        const emotion = normalizeEmotion(msg.emotion);
        const candidateUrl =
          msg.expressionUrl && !yukiStore.brokenExprUrls.has(msg.expressionUrl)
            ? msg.expressionUrl
            : resolveYukiExpressionUrl(msg.expressionId, emotion);
        const isRealBucketUrl = Boolean(candidateUrl && !candidateUrl.startsWith('/assets/'));
        const showInlineSticker = Boolean(msg.showExpression && isRealBucketUrl);

        const cardsHtml = (msg.animeCards || [])
          .map((c) => {
            const epLabel = c.episodes ? `${c.episodes} Eps` : 'Ongoing';
            const scoreBadge = c.ratingStars ? `<span class="comm-bot-score-pill">★ ${Number(c.ratingStars).toFixed(1)}</span>` : '';
            const metaBits = [c.year ? String(c.year) : '', (c.genres || []).slice(0, 3).join(' • ')].filter(Boolean).join(' • ');
            return `
              <button type="button" class="comm-bot-anime-card yuki-anime-card is-anilist" data-yuki-anime-id="${c.animeId}">
                <div class="comm-bot-anime-cover-wrap">
                  ${c.coverImage ? `<img src="${escapeHtml(c.coverImage)}" alt="${escapeHtml(c.title)}" loading="lazy" />` : `<div class="comm-bot-anime-cover-fallback">★</div>`}
                </div>
                <div class="comm-bot-anime-body">
                  <div class="comm-bot-anime-badges">
                    ${scoreBadge}
                    <span class="comm-bot-ep-pill">▶ ${escapeHtml(epLabel)}</span>
                  </div>
                  <div class="comm-bot-anime-title">${escapeHtml(c.title)}</div>
                  ${metaBits ? `<div class="comm-bot-anime-meta">${escapeHtml(metaBits)}</div>` : ''}
                  ${c.summary ? `<p class="comm-bot-anime-summary">${escapeHtml(c.summary)}</p>` : ''}
                </div>
              </button>`;
          })
          .join('');

        let actionHtml = '';
        if (msg.proposedAction) {
          const act = msg.proposedAction;
          const actLabel =
            act.type === 'add_to_library'
              ? 'Add to Library'
              : act.type === 'update_status'
              ? 'Update Status'
              : act.type === 'update_rating'
              ? 'Update Rating'
              : act.type === 'remove_from_library'
              ? 'Remove from Library'
              : 'Open Anime';
          actionHtml = `
            <div class="yuki-action-card">
              <div class="yuki-action-title">✦ ${escapeHtml(actLabel)}: ${escapeHtml(act.anime_title || act.title || '')}</div>
              ${act.reason ? `<div class="yuki-action-reason">${escapeHtml(act.reason)}</div>` : ''}
              ${
                act.state === 'confirmed'
                  ? `<div style="font-size:12px;font-weight:700;color:#4ADE80;">✓ Updated your Anime Universe library.</div>`
                  : act.state === 'cancelled'
                  ? `<div style="font-size:12px;color:var(--text-muted);">Cancelled — no changes made.</div>`
                  : `<div style="display:flex;gap:8px;margin-top:4px;">
                      <button type="button" class="btn-primary" data-yuki-confirm="${escapeHtml(msg.id)}" style="height:34px;padding:0 14px;font-size:12px;">Confirm</button>
                      <button type="button" class="btn-secondary" data-yuki-cancel="${escapeHtml(msg.id)}" style="height:34px;padding:0 14px;font-size:12px;">Cancel</button>
                    </div>`
              }
            </div>`;
        }

        const hasInlineToken = containsInlineEmojiToken(msg.text);
        const bodyHtml =
          msg.spoilerWarning && !msg.spoilerRevealed
            ? `<button type="button" class="yuki-spoiler-shield" data-yuki-reveal="${escapeHtml(msg.id)}">⚠ Spoiler alert — Tap to reveal</button>`
            : `<div class="comm-bot-bubble-text${hasInlineToken ? ' has-inline-emoji' : ''}">${renderRichYukiTextHtml(msg.text, msg.inlineEmojis, animClass)}</div>`;

        const langPickerHtml = msg.showLanguagePicker
          ? `<div class="yuki-lang-chips">${YUKI_LANGUAGE_PRESETS.map(
              (p) => `<button type="button" class="yuki-lang-chip" data-yuki-pick-lang="${p.code}">${escapeHtml(p.label)}</button>`
            ).join('')}</div>`
          : '';

        const inlineStickerHtml = showInlineSticker
          ? `<img
               class="yuki-inline-sticker ${animClass}"
               src="${escapeHtml(candidateUrl)}"
               alt="Yuki expression"
               loading="lazy"
               data-yuki-expr-url="${escapeHtml(candidateUrl)}"
               data-yuki-hide-on-error="1"
             />`
          : '';

        return `
          <div class="comm-bot-msg comm-bot-msg-bot yuki-msg-row">
            <div class="comm-bot-msg-col yuki-msg-col-wide">
              <div class="yuki-bubble-bot">
                <div class="yuki-bubble-bot-inner">
                  ${inlineStickerHtml}
                  <div class="yuki-bubble-content">
                    ${msg.isProactive ? `<div class="micro-label" style="color:var(--accent-primary);margin-bottom:4px;">YUKI</div>` : ''}
                    ${bodyHtml}
                  </div>
                </div>
              </div>
              ${langPickerHtml}
              ${cardsHtml ? `<div class="comm-bot-results-list">${cardsHtml}</div>` : ''}
              ${actionHtml}
            </div>
          </div>`;
      })
      .join('') +
    (yukiStore.isSending
      ? `<div class="comm-bot-msg comm-bot-msg-bot yuki-msg-row">
           <div class="comm-bot-msg-col yuki-msg-col-wide">
             <div class="yuki-bubble-bot comm-bot-searching-bubble">
               <div class="yuki-bubble-bot-inner">
                 <span class="comm-bot-typing-dots"><i></i><i></i><i></i></span>
               </div>
             </div>
           </div>
         </div>`
      : '')
  );
}

function attachExpressionErrorGuards(container) {
  if (!container) return;
  container.querySelectorAll('img[data-yuki-hide-on-error]').forEach((img) => {
    img.addEventListener('error', () => {
      const failedUrl = img.getAttribute('data-yuki-expr-url') || img.src;
      markYukiExpressionUrlBroken(failedUrl);
      img.remove();
    });
  });
  container.querySelectorAll('img[data-yuki-fallback]').forEach((img) => {
    img.addEventListener('error', () => {
      if (img.dataset.fbApplied) return;
      img.dataset.fbApplied = '1';
      const failedUrl = img.getAttribute('data-yuki-expr-url') || img.src;
      markYukiExpressionUrlBroken(failedUrl);
      img.src = img.getAttribute('data-yuki-fallback') || FALLBACK_ASSETS.neutral;
    });
  });
}

function syncYukiModalDom() {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('yuki-assistant-root');
  if (!root) return;

  const headerImg = document.getElementById('yuki-header-portrait');
  const statusEl = document.getElementById('yuki-presence-status');
  const listEl = document.getElementById('yuki-messages-list');
  const langLabelEl = document.getElementById('yuki-header-lang-label');
  const langMenuEl = document.getElementById('yuki-lang-dropdown');
  const inputEl = document.getElementById('yuki-input');

  const curUrl =
    yukiStore.expressionUrl && !yukiStore.brokenExprUrls.has(yukiStore.expressionUrl)
      ? yukiStore.expressionUrl
      : resolveYukiExpressionUrl(yukiStore.expressionId, yukiStore.emotion);
  if (headerImg && headerImg.src !== curUrl) {
    headerImg.dataset.fbApplied = '';
    headerImg.setAttribute('data-yuki-expr-url', curUrl);
    headerImg.src = curUrl;
    if (yukiStore.settings.animate_expressions) {
      headerImg.classList.remove('comm-bot-mood-pop');
      void headerImg.offsetWidth;
      headerImg.classList.add('comm-bot-mood-pop');
    }
  }
  if (statusEl) {
    statusEl.innerHTML = yukiStore.isSending
      ? `<span class="yuki-online-dot is-thinking"></span>Thinking…`
      : `<span class="yuki-online-dot"></span>Online`;
  }
  if (langLabelEl) {
    langLabelEl.textContent = getYukiLanguageLabel(yukiStore.settings.preferred_language);
  }
  if (inputEl) {
    inputEl.placeholder = getYukiInputPlaceholder(yukiStore.settings.preferred_language, yukiStore.settings.enabled);
  }
  if (langMenuEl) {
    langMenuEl.hidden = !yukiStore.langMenuOpen;
    const activeCode = normalizeYukiLanguage(yukiStore.settings.preferred_language);
    langMenuEl.querySelectorAll('[data-yuki-menu-lang]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-yuki-menu-lang') === activeCode);
    });
  }
  if (listEl) {
    listEl.innerHTML = renderYukiMessagesHtml();
    attachExpressionErrorGuards(listEl);
    listEl.querySelectorAll('[data-yuki-pick-lang]').forEach((btn) => {
      btn.onclick = () => {
        const code = btn.getAttribute('data-yuki-pick-lang');
        if (code) selectYukiLanguage(code, { fromChat: true, echoUserPill: true });
      };
    });
    listEl.querySelectorAll('[data-yuki-anime-id]').forEach((btn) => {
      btn.onclick = () => {
        const aid = Number(btn.getAttribute('data-yuki-anime-id') || 0);
        if (aid > 0) {
          closeYukiModal({ skipHistoryBack: true });
          yukiStore.bridge?.openAnimeDetail?.(aid);
        }
      };
    });
    listEl.querySelectorAll('[data-yuki-reveal]').forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute('data-yuki-reveal');
        const msg = yukiStore.messages.find((m) => m.id === mid);
        if (msg) {
          msg.spoilerRevealed = true;
          persistChatMessages(yukiStore.messages);
          syncYukiModalDom();
        }
      };
    });
    listEl.querySelectorAll('[data-yuki-confirm]').forEach((btn) => {
      btn.onclick = async () => {
        const mid = btn.getAttribute('data-yuki-confirm');
        const msg = yukiStore.messages.find((m) => m.id === mid);
        if (msg?.proposedAction && msg.proposedAction.state === 'pending') {
          msg.proposedAction.state = 'confirmed';
          persistChatMessages(yukiStore.messages);
          syncYukiModalDom();
          await yukiStore.bridge?.executeLibraryAction?.(msg.proposedAction);
        }
      };
    });
    listEl.querySelectorAll('[data-yuki-cancel]').forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute('data-yuki-cancel');
        const msg = yukiStore.messages.find((m) => m.id === mid);
        if (msg?.proposedAction) {
          msg.proposedAction.state = 'cancelled';
          persistChatMessages(yukiStore.messages);
          syncYukiModalDom();
        }
      };
    });
    requestAnimationFrame(() => {
      listEl.scrollTop = listEl.scrollHeight;
    });
  }
}

function handleYukiEscape(e) {
  if (e.key === 'Escape' && yukiStore.isOpen) {
    closeYukiModal();
  }
}

export function isYukiModalOpen() {
  return yukiStore.isOpen;
}

export function closeYukiModal({ skipHistoryBack = false } = {}) {
  const wasPushed = yukiStore.pushedHistory;
  yukiStore.pushedHistory = false;
  yukiStore.isOpen = false;
  yukiStore.langMenuOpen = false;
  if (typeof document !== 'undefined') {
    document.removeEventListener('keydown', handleYukiEscape);
    const root = document.getElementById('yuki-assistant-root');
    if (root) root.remove();
  }
  if (!skipHistoryBack && wasPushed && typeof window !== 'undefined' && window.history?.state?.auYukiModal) {
    try {
      window.history.back();
    } catch (_) {}
  }
}

export function openYukiModal() {
  ensureYukiInitialized(false);
  yukiStore.proactiveBanner = null;
  yukiStore.isOpen = true;
  yukiStore.langMenuOpen = false;

  const existing = document.getElementById('yuki-assistant-root');
  if (existing) existing.remove();

  if (typeof window !== 'undefined' && !window.history?.state?.auYukiModal) {
    try {
      window.history.pushState({ auYukiModal: true }, '', window.location.hash || '#/community');
      yukiStore.pushedHistory = true;
    } catch (_) {
      yukiStore.pushedHistory = false;
    }
  }

  const curUrl = yukiStore.expressionUrl || resolveYukiExpressionUrl(yukiStore.expressionId, yukiStore.emotion);
  const root = document.createElement('div');
  root.id = 'yuki-assistant-root';
  root.className = 'comm-bot-backdrop yuki-backdrop';
  root.innerHTML = `
    <div class="comm-bot-sheet yuki-sheet" role="dialog" aria-modal="true" aria-label="Yuki">
      <div class="comm-bot-orb comm-bot-orb-1 yuki-ambient-orb-1" aria-hidden="true"></div>
      <div class="comm-bot-orb comm-bot-orb-2 yuki-ambient-orb-2" aria-hidden="true"></div>

      <header class="yuki-premium-header">
        <div class="yuki-header-left">
          <button type="button" class="yuki-icon-btn" id="yuki-back-btn" aria-label="Go back">←</button>
          <div class="yuki-portrait-halo">
            <img id="yuki-header-portrait" class="yuki-header-portrait" src="${escapeHtml(curUrl)}" alt="Yuki" data-yuki-expr-url="${escapeHtml(curUrl)}" data-yuki-fallback="${FALLBACK_ASSETS.neutral}" />
          </div>
          <div class="yuki-header-identity">
            <h2 class="serif-heading yuki-header-name">Yuki</h2>
            <div class="yuki-presence-status" id="yuki-presence-status">
              <span class="yuki-online-dot"></span>Online
            </div>
          </div>
        </div>
        <div class="yuki-header-actions">
          <div class="yuki-lang-menu-wrap">
            <button type="button" class="yuki-header-lang-btn" id="yuki-lang-toggle-btn" aria-label="Change language">
              <span id="yuki-header-lang-label">${escapeHtml(getYukiLanguageLabel(yukiStore.settings.preferred_language))}</span>
              <span class="yuki-lang-caret">▾</span>
            </button>
            <div class="yuki-lang-dropdown" id="yuki-lang-dropdown" hidden>
              ${YUKI_LANGUAGE_PRESETS.map(
                (p) => `<button type="button" class="yuki-lang-option" data-yuki-menu-lang="${p.code}">${escapeHtml(p.label)}</button>`
              ).join('')}
            </div>
          </div>
          <button type="button" class="yuki-icon-btn" id="yuki-close-btn" aria-label="Close">✕</button>
        </div>
      </header>

      <div class="comm-bot-stage-wrap yuki-stage-wrap">
        <div class="comm-bot-messages yuki-messages-stream" id="yuki-messages-list"></div>
      </div>

      <form class="yuki-premium-composer" id="yuki-form" autocomplete="off">
        <div class="yuki-composer-pill">
          <input
            type="text"
            id="yuki-input"
            class="yuki-composer-input"
            placeholder="${escapeHtml(getYukiInputPlaceholder(yukiStore.settings.preferred_language, yukiStore.settings.enabled))}"
            maxlength="1200"
            ${!yukiStore.settings.enabled ? 'disabled' : ''}
          />
          <button type="submit" class="yuki-send-orb" id="yuki-send-btn" disabled aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2L15 22L11 13L2 9L22 2Z"/></svg>
          </button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(root);
  attachExpressionErrorGuards(root);
  document.addEventListener('keydown', handleYukiEscape);
  syncYukiModalDom();

  root.addEventListener('click', (e) => {
    if (e.target === root) {
      closeYukiModal();
      return;
    }
    if (yukiStore.langMenuOpen && !e.target.closest('.yuki-lang-menu-wrap')) {
      yukiStore.langMenuOpen = false;
      syncYukiModalDom();
    }
  });
  document.getElementById('yuki-back-btn')?.addEventListener('click', () => closeYukiModal());
  document.getElementById('yuki-close-btn')?.addEventListener('click', () => closeYukiModal());
  document.getElementById('yuki-lang-toggle-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    yukiStore.langMenuOpen = !yukiStore.langMenuOpen;
    syncYukiModalDom();
  });
  root.querySelectorAll('[data-yuki-menu-lang]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const code = btn.getAttribute('data-yuki-menu-lang');
      if (code) selectYukiLanguage(code, { fromChat: true, echoUserPill: true });
    });
  });

  const input = document.getElementById('yuki-input');
  const sendBtn = document.getElementById('yuki-send-btn');
  const form = document.getElementById('yuki-form');
  if (input && sendBtn) {
    input.addEventListener('input', () => {
      sendBtn.disabled = !input.value.trim() || yukiStore.isSending || !yukiStore.settings.enabled;
    });
  }
  if (form && input) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value;
      input.value = '';
      input.blur();
      if (sendBtn) sendBtn.disabled = true;
      sendYukiChatMessage(val);
    });
  }
}

// Pure helpers exported for automated scenario verification
export const __yukiTestExports = {
  VALID_EMOTIONS,
  normalizeEmotion,
  inferCategoryFromPath,
  isGenericChatbotFiller,
  isTooSimilarToRecent,
  decideEmojiDisplayMode,
  shouldAttachInlineExpression,
  insertInlineEmojiNaturally,
  resolveMessageWithBucketEmojis,
  stripInlineEmojiTokens,
  renderRichYukiTextHtml,
  tryEvaluateSimpleArithmetic,
  stripRedundantUnicodeEmojis,
  isExplicitAnimeIntent,
  inferConversationTopic,
  buildNormalizedGeminiContents,
  buildLocalConversationalReply,
  pickExpressionForConversation,
  markYukiExpressionUrlBroken,
  getYukiWelcomeText,
  getYukiLanguageConfirmedText,
  renderYukiMessagesHtml
};
