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

import {
  renderYukiCapabilitiesDockHtml,
  renderYukiCapabilitiesOverlayHtml,
  createYukiCapabilitiesController
} from './yuki-capabilities.js?v=2.99.34';

const YUKI_EXPR_CACHE_KEY = 'au_yuki_expressions_cache_v4';
const YUKI_SETTINGS_LOCAL_KEY = 'au_yuki_settings_local_v1';
const YUKI_CHAT_HISTORY_KEY = 'au_yuki_chat_history_v1';
const YUKI_PROACTIVE_TS_KEY = 'au_yuki_proactive_ts_v1';
const YUKI_EXPR_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const YUKI_PROACTIVE_COOLDOWN_MS = 3 * 60 * 60 * 1000;
const YUKI_RETRY_BACKOFF_MS = 450;
const YUKI_EDGE_TIMEOUT_MS = 34000;
const YUKI_PROXY_TIMEOUT_MS = 28000;
const YUKI_MAX_PERSISTED_MESSAGES = 40;
const YUKI_BUCKETS = ['yuki_bot_emojis', 'yuki-bot-emojis'];
const EMOJI_CACHE_NAME = 'community-emoji-cache-v1';
const YUKI_DISCORD_INVITE_KEY = 'au_yuki_discord_invite_v1';
const YUKI_DISCORD_INVITE_MESSAGE = "H-Hey! Do you have Discord? I can send your anime episode reminders there. It's not like I'm worried you'll miss your favourite anime or anything! 💢";
const YUKI_DISCORD_INVITE_DELAY_MS = 1800;
const YUKI_DISCORD_IDLE_AFTER_SEND_MS = 15000;
const YUKI_DISCORD_INVITE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const YUKI_DISCORD_AVATAR_RE = /^https:\/\/cdn\.discordapp\.com\/avatars\/[0-9]{15,22}\/[a-zA-Z0-9_-]+\.(?:png|webp|jpg|jpeg)(?:\?size=\d+)?$/;
const YUKI_MAX_INPUT_LENGTH = 24000;
const YUKI_BULK_BATCH_SIZE = 25;
const YUKI_BULK_BATCH_TIMEOUT_MS = 38000;
const YUKI_BULK_VERIFY_TIMEOUT_MS = 18000;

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
  preferred_language: '',
  discord_invites_enabled: true,
  discord_invite_dismissed: false,
  finished_reminder_enabled: true,
  finished_reminder_day: 0,
  finished_reminder_hour: 0,
  finished_reminder_minute: 1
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
  profile: {},
  likes: [],
  dislikes: [],
  interests: [],
  communication_preferences: {},
  behavioural_observations: [],
  goals: [],
  social_context: [],
  ongoing_projects: [],
  important_memories: [],
  temporary_context: [],
  last_updated: ''
};

function normalizeStructuredMemory(raw) {
  const base = {
    profile: {},
    likes: [],
    dislikes: [],
    interests: [],
    communication_preferences: {},
    behavioural_observations: [],
    goals: [],
    social_context: [],
    ongoing_projects: [],
    important_memories: [],
    temporary_context: [],
    last_updated: ''
  };
  if (!raw || typeof raw !== 'object') return base;
  const arrSections = [
    'likes', 'dislikes', 'interests', 'behavioural_observations', 'goals',
    'social_context', 'ongoing_projects', 'important_memories', 'temporary_context'
  ];
  if (raw.profile && typeof raw.profile === 'object' && !Array.isArray(raw.profile)) {
    base.profile = { ...raw.profile };
  }
  if (raw.communication_preferences && typeof raw.communication_preferences === 'object' && !Array.isArray(raw.communication_preferences)) {
    base.communication_preferences = { ...raw.communication_preferences };
  }
  for (const sec of arrSections) {
    if (Array.isArray(raw[sec])) {
      base[sec] = raw[sec]
        .map((item) => {
          if (typeof item === 'string') return { value: item, confidence: 'confirmed', updated_at: '' };
          if (item && typeof item === 'object' && item.value) return { ...item };
          return null;
        })
        .filter(Boolean);
    }
  }
  if (typeof raw.last_updated === 'string') base.last_updated = raw.last_updated;
  return base;
}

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

function getActiveYukiUserId() {
  try {
    return String(yukiStore?.bridge?.getSession?.()?.userId || yukiStore?.initializedForUserId || '').trim();
  } catch {
    return '';
  }
}

function getScopedStorageKey(baseKey, userId = getActiveYukiUserId()) {
  const cleanId = String(userId || '').trim();
  return cleanId ? `${baseKey}:${cleanId}` : `${baseKey}:guest`;
}

function readDiscordInviteFlags(userId = getActiveYukiUserId()) {
  try {
    const raw = safeStorageGet(getScopedStorageKey(YUKI_DISCORD_INVITE_KEY, userId));
    const parsed = raw ? JSON.parse(raw) : null;
    return {
      dismissed: Boolean(parsed?.dismissed),
      disabled: Boolean(parsed?.disabled),
      lastShownAt: Number(parsed?.lastShownAt || 0) || 0,
      linkedKnown: Boolean(parsed?.linkedKnown)
    };
  } catch {
    return { dismissed: false, disabled: false, lastShownAt: 0, linkedKnown: false };
  }
}

function writeDiscordInviteFlags(patch = {}, userId = getActiveYukiUserId()) {
  const next = { ...readDiscordInviteFlags(userId), ...patch };
  try {
    safeStorageSet(getScopedStorageKey(YUKI_DISCORD_INVITE_KEY, userId), JSON.stringify(next));
  } catch (_) {}
  return next;
}

function safeDiscordAvatarUrl(url) {
  const clean = String(url || '').trim();
  return YUKI_DISCORD_AVATAR_RE.test(clean) ? clean : '';
}

function readLocalSettings(userId = getActiveYukiUserId()) {
  const flags = readDiscordInviteFlags(userId);
  try {
    const raw = safeStorageGet(getScopedStorageKey(YUKI_SETTINGS_LOCAL_KEY, userId));
    const parsed = raw ? JSON.parse(raw) || {} : {};
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      discord_invites_enabled: flags.disabled ? false : (parsed.discord_invites_enabled !== false),
      discord_invite_dismissed: flags.dismissed || Boolean(parsed.discord_invite_dismissed)
    };
  } catch {
    return {
      ...DEFAULT_SETTINGS,
      discord_invites_enabled: !flags.disabled,
      discord_invite_dismissed: flags.dismissed
    };
  }
}

function writeLocalSettings(settings, userId = getActiveYukiUserId()) {
  try {
    safeStorageSet(getScopedStorageKey(YUKI_SETTINGS_LOCAL_KEY, userId), JSON.stringify(settings));
  } catch (_) {}
}

function sanitizeDiscordCandidates(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && /^\d{15,22}$/.test(String(c.id || '').trim()))
    .slice(0, 8)
    .map((c) => ({
      id: String(c.id).trim(),
      username: String(c.username || '').slice(0, 64),
      display_name: String(c.display_name || c.username || 'Discord User').slice(0, 64),
      avatar_url: safeDiscordAvatarUrl(c.avatar_url) || null,
      guild_name: String(c.guild_name || '').slice(0, 80)
    }));
}

function sanitizeDiscordFlowChips(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && typeof c.action === 'string' && typeof c.label === 'string')
    .slice(0, 4)
    .map((c) => ({
      action: String(c.action).slice(0, 32),
      label: String(c.label).slice(0, 40),
      danger: Boolean(c.danger)
    }));
}

function readPersistedChatMessages(userId = getActiveYukiUserId()) {
  try {
    const raw = safeStorageGet(getScopedStorageKey(YUKI_CHAT_HISTORY_KEY, userId));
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
        showLanguagePicker: Boolean(m.showLanguagePicker),
        discordInvite:
          m.discordInvite && typeof m.discordInvite === 'object'
            ? { state: ['pending', 'accepted', 'declined', 'linked'].includes(m.discordInvite.state) ? m.discordInvite.state : 'pending' }
            : null,
        discordCandidates: sanitizeDiscordCandidates(m.discordCandidates),
        discordCandidatesResolved: Boolean(m.discordCandidatesResolved),
        discordFlowChips: sanitizeDiscordFlowChips(m.discordFlowChips),
        bulkProgress: sanitizeBulkProgress(m.bulkProgress)
      }));
  } catch {
    return [];
  }
}

function persistChatMessages(messages, userId = getActiveYukiUserId()) {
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
      showLanguagePicker: Boolean(m.showLanguagePicker),
      discordInvite: m.discordInvite ? { state: m.discordInvite.state } : null,
      discordCandidates: sanitizeDiscordCandidates(m.discordCandidates),
      discordCandidatesResolved: Boolean(m.discordCandidatesResolved),
      discordFlowChips: sanitizeDiscordFlowChips(m.discordFlowChips),
      bulkProgress: sanitizeBulkProgress(m.bulkProgress)
    }));
    safeStorageSet(getScopedStorageKey(YUKI_CHAT_HISTORY_KEY, userId), JSON.stringify(compact));
  } catch (_) {}
}

function clearPersistedChatMessages(userId = getActiveYukiUserId()) {
  safeStorageRemove(getScopedStorageKey(YUKI_CHAT_HISTORY_KEY, userId));
  // Ensure legacy unscoped key cannot leak between accounts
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

const FALLBACK_UNICODE_EMOJI_MAP = {
  smug: '😏',
  sarcastic: '🙄',
  mischievous: '😈',
  laughing: '😂',
  embarrassed: '😳',
  tsundere: '😤',
  annoyed: '😒',
  angry: '😠',
  frustrated: '😩',
  worried: '😟',
  sad: '😢',
  surprised: '😲',
  celebrating: '🎉',
  excited: '✨',
  happy: '😊',
  curious: '🤔',
  confused: '🤨',
  thinking: '💭',
  sleepy: '😴',
  disbelief: '😑',
  neutral: '✨'
};

function inferEmotionFromReplyText(text, fallback = 'smug') {
  const lower = String(text || '').toLowerCase();
  if (/(haha|hehe|lol|lmao|hilarious|funny)/.test(lower)) return 'laughing';
  if (/(hmph|baka|fine|whatever|shut up|not like i)/.test(lower)) return 'tsundere';
  if (/(blush|h-hey|b-but|w-wait|thanks|compliment)/.test(lower)) return 'embarrassed';
  if (/(sorry|rough day|heavy|hang in there|listening)/.test(lower)) return 'worried';
  if (/(whoa|wait what|seriously|no way|shocked)/.test(lower)) return 'surprised';
  if (/(awesome|peak|fire|banger|hype|let's go|nice!)/.test(lower)) return 'excited';
  if (/(ugh|annoying|sigh|really\?|bruh)/.test(lower)) return 'annoyed';
  if (/(hmm|depends|actually|technically|let me think)/.test(lower)) return 'thinking';
  return fallback;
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

  const cat = normalizeEmotion(emotion);
  const plainReply = stripInlineEmojiTokens(replyText);
  const lowerMsg = String(userMessage || '').toLowerCase();

  const recentBot = (historyMessages || []).filter((m) => m && !m.isUser).slice(-2);
  const consecutiveStickers = recentBot.length === 2 && recentBot.every((m) => Boolean(m.showExpression));

  const stickerPriority = new Set([
    'angry', 'surprised', 'worried', 'sad', 'celebrating', 'sleepy', 'frustrated', 'disbelief'
  ]);
  const peakStickerOverride = new Set(['angry', 'surprised', 'worried', 'sad']);

  // 1. Always honor inline tokens already present in the sentence or explicit inline mode
  if (hasInlineTokensInText || modelSuggestedMode === 'inline') {
    return 'inline';
  }

  // 2. Honor explicit sticker mode (stepping down to inline if 2 stickers just fired)
  if (modelSuggestedMode === 'sticker') {
    if (consecutiveStickers && !peakStickerOverride.has(cat)) return 'inline';
    return 'sticker';
  }

  // 3. Deterministic 80% target roll (4 out of 5 replies get a fitting custom emoji!)
  const hash = Math.abs(
    Array.from(`${userMessage || ''}|${plainReply}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)
  );
  const roll = hash % 100;

  // Only skip (~20%) on very long dry technical explanations or the 20% natural breathing-room turns
  const isVeryLongDry =
    plainReply.length > 380 &&
    ['thinking', 'curious', 'neutral'].includes(cat) &&
    !/\b(roast|joke|funny|cute|baka|idiot|stupid|love|smart)\b/.test(lowerMsg);
  if (isVeryLongDry) return 'none';

  if (modelSuggestedInclude !== true && roll >= 80) {
    return 'none';
  }

  // Big standalone emotional beats -> reaction sticker (~1/3 of turns unless 2 stickers already fired)
  if (stickerPriority.has(cat)) {
    if (consecutiveStickers && !peakStickerOverride.has(cat)) return 'inline';
    if (plainReply.length > 150 && !peakStickerOverride.has(cat)) return 'inline';
    return hash % 3 === 0 || peakStickerOverride.has(cat) ? 'sticker' : 'inline';
  }

  if (!consecutiveStickers && plainReply.length <= 75 && ['embarrassed', 'laughing', 'excited'].includes(cat) && hash % 4 === 0) {
    return 'sticker';
  }

  return 'inline';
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
    let cleanText = stripInlineEmojiTokens(rawText);
    const fallbackHash = Math.abs(
      Array.from(`${userMessage || ''}|${cleanText}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 19)
    );
    UNICODE_EMOJI_REGEX.lastIndex = 0;
    const alreadyHasUni = UNICODE_EMOJI_REGEX.test(cleanText);
    if (cleanText && !alreadyHasUni && fallbackHash % 100 < 80 && cleanText.length <= 380) {
      cleanText = `${cleanText} ${FALLBACK_UNICODE_EMOJI_MAP[cat] || '✨'}`;
    }
    return {
      text: cleanText,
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
      cleanTok && (VALID_EMOTIONS.has(cleanTok) || cleanTok === 'neutral') ? cleanTok : fallbackEmotion;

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
  connectionState: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online',
  lastConnectionIssue: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'none',
  initPromise: null,
  preloadedExprUrls: new Set(),
  lastSentText: '',
  lastSentAt: 0,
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
  userPinnedBottom: true,
  bridge: null,
  messages: initialMessages,
  discordFlow: {
    step: 'idle',
    busy: false,
    linked: null,
    link: null,
    botConfigured: null,
    candidates: [],
    selected: null,
    expiresAt: null,
    retryAfterUntilMs: 0,
    statusCheckedForUserId: '',
    inviteShownThisSession: false,
    checkInFlight: false,
    timerId: null
  },
  bulkJob: null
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

export function resetYukiUserSessionState(nextUserId = null) {
  const cleanId = nextUserId ? String(nextUserId).trim() : null;
  yukiStore.initializedForUserId = cleanId;
  yukiStore.checkedProactiveThisSession = false;
  yukiStore.proactiveBanner = null;
  yukiStore.isSending = false;
  yukiStore.lastSentText = '';
  yukiStore.lastSentAt = 0;
  clearYukiDiscordInviteTimer();
  yukiStore.discordFlow = {
    step: 'idle',
    busy: false,
    linked: null,
    link: null,
    botConfigured: null,
    candidates: [],
    selected: null,
    expiresAt: null,
    retryAfterUntilMs: 0,
    statusCheckedForUserId: '',
    inviteShownThisSession: false,
    checkInFlight: false,
    timerId: null
  };
  yukiStore.bulkJob = null;
  yukiStore.memory = normalizeStructuredMemory(DEFAULT_MEMORY);
  const nextSettings = readLocalSettings(cleanId || '');
  yukiStore.settings = nextSettings;
  const restored = readPersistedChatMessages(cleanId || '');
  const nextMessages = restored.length ? restored : buildInitialYukiMessages(nextSettings.preferred_language);
  yukiStore.messages = nextMessages;
  const tailBot = [...nextMessages].reverse().find((m) => !m.isUser);
  yukiStore.emotion = tailBot?.emotion || (nextSettings.preferred_language ? 'smug' : 'curious');
  yukiStore.expressionId = tailBot?.expressionId || (nextSettings.preferred_language ? 'smug' : 'curious');
  yukiStore.expressionUrl = tailBot?.expressionUrl || resolveYukiExpressionUrl(yukiStore.expressionId, yukiStore.emotion);
  safeStorageRemove(YUKI_CHAT_HISTORY_KEY);
  safeStorageRemove(YUKI_SETTINGS_LOCAL_KEY);
}

export function syncYukiUserIsolation() {
  const currentUserId = String(yukiStore.bridge?.getSession?.()?.userId || '').trim() || null;
  if ((yukiStore.initializedForUserId || null) !== currentUserId) {
    resetYukiUserSessionState(currentUserId);
    return true;
  }
  return false;
}

export function registerYukiBridge(bridge) {
  yukiStore.bridge = bridge;
  syncYukiUserIsolation();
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

function isBrowserOnline() {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function delayMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...options,
      signal: controller ? controller.signal : options.signal
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function getGeminiProxyEndpoints() {
  const out = [];
  try {
    if (typeof window !== 'undefined' && window.location) {
      const origin = String(window.location.origin || '');
      const proto = String(window.location.protocol || '');
      if (origin && origin !== 'null' && (proto === 'http:' || proto === 'https:')) {
        out.push(`${origin}/api/gemini`);
      }
    }
  } catch (_) {}
  const prod = 'https://animeuniverse.pages.dev/api/gemini';
  if (!out.includes(prod)) out.push(prod);
  return out;
}

async function callGeminiFallbackEndpoints(payloadObj, timeoutMs = YUKI_PROXY_TIMEOUT_MS) {
  const payloadStr = JSON.stringify(payloadObj);
  const endpoints = getGeminiProxyEndpoints();
  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payloadStr
        },
        timeoutMs
      );
      if (res.status === 404 || res.status === 405) {
        const textPeek = await res.clone().text().catch(() => '');
        if (!textPeek.includes('"error"') && !textPeek.includes('"text"')) continue;
      }
      const data = await res.json().catch(() => null);
      if (res.ok && data) return { ok: true, status: res.status, data };
    } catch (_) {}
  }
  return { ok: false, status: 0, data: null };
}

async function invokeYukiChatEdge(bridge, edgePayloadObj, session) {
  if (typeof bridge?.supabaseRequest === 'function') {
    try {
      const data = await bridge.supabaseRequest('/functions/v1/yuki-chat', 'POST', edgePayloadObj);
      return { ok: true, status: 200, data };
    } catch (err) {
      const status = Number(err?.status || 0);
      if (status > 0) {
        return { ok: false, status, data: err?.data || null, error: err };
      }
      throw err;
    }
  }
  const res = await fetchWithTimeout(
    `${bridge.getBaseUrl()}/functions/v1/yuki-chat`,
    {
      method: 'POST',
      headers: {
        apikey: bridge.getAnonKey(),
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(edgePayloadObj)
    },
    18000
  );
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

function classifyConnectionFailure(err, res = null) {
  if (!isBrowserOnline()) return 'offline';
  if (res) {
    if (res.status === 429) return 'rate_limited';
    if (res.status >= 400) return 'api_error';
  }
  const errName = String(err?.name || '').toLowerCase();
  const errMsg = String(err?.message || '').toLowerCase();
  if (errName === 'aborterror' || errMsg.includes('timeout') || errMsg.includes('timed out') || errMsg.includes('abort')) {
    return 'timeout';
  }
  if (errMsg.includes('network') || errMsg.includes('offline') || errMsg.includes('internet')) {
    return isBrowserOnline() ? 'api_error' : 'offline';
  }
  return err ? 'api_error' : 'none';
}

let networkListenersRegistered = false;
function registerNetworkListeners() {
  if (networkListenersRegistered || typeof window === 'undefined' || !window.addEventListener) return;
  networkListenersRegistered = true;
  window.addEventListener('online', () => {
    yukiStore.connectionState = 'online';
    yukiStore.lastConnectionIssue = 'none';
    syncYukiModalDom();
    if (!yukiStore.expressions.length) {
      ensureYukiInitialized(false);
    }
  });
  window.addEventListener('offline', () => {
    yukiStore.connectionState = 'offline';
    yukiStore.lastConnectionIssue = 'offline';
    syncYukiModalDom();
  });
}

async function warmYukiExpressionCache(expressions, fullWarm = yukiStore.isOpen) {
  if (!Array.isArray(expressions) || !expressions.length || !isBrowserOnline()) return;
  const maxCount = fullWarm ? 4 : 1;
  const targets = expressions
    .filter((e) => e?.url && !String(e.url).startsWith('/assets/') && !yukiStore.brokenExprUrls.has(e.url) && !yukiStore.preloadedExprUrls.has(e.url))
    .slice(0, maxCount);
  if (!targets.length) return;

  targets.forEach((t) => yukiStore.preloadedExprUrls.add(t.url));

  if (typeof caches !== 'undefined' && caches?.open) {
    try {
      const cache = await caches.open(EMOJI_CACHE_NAME);
      for (const expr of targets) {
        try {
          const hit = await cache.match(expr.url);
          if (hit) continue;
          const resp = await fetchWithTimeout(expr.url, { method: 'GET', mode: 'cors', cache: 'force-cache' }, 8000);
          if (resp && resp.ok) {
            await cache.put(expr.url, resp.clone());
          }
        } catch (_) {}
      }
      return;
    } catch (_) {}
  }

  if (typeof Image !== 'undefined') {
    targets.slice(0, fullWarm ? 14 : 2).forEach((expr) => {
      try {
        const img = new Image();
        img.decoding = 'async';
        img.src = expr.url;
      } catch (_) {}
    });
  }
}

export function ensureYukiInitialized(force = false) {
  registerNetworkListeners();
  if (!force && yukiStore.initPromise) {
    return yukiStore.initPromise;
  }
  const run = (async () => {
    const bridge = yukiStore.bridge;
    if (!bridge) return;
    const baseUrl = bridge.getBaseUrl?.() || '';
    const anonKey = bridge.getAnonKey?.() || '';
    const session = bridge.getSession?.() || null;
    syncYukiUserIsolation();

    // 1. Hydrate expression catalog from localStorage first (zero Supabase calls!)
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
    if ((force || exprStale) && baseUrl && anonKey && isBrowserOnline()) {
      const token = session?.accessToken || anonKey;
      let fetched = [];
      try {
        const rpcRes = await fetchWithTimeout(
          `${baseUrl}/rest/v1/rpc/get_yuki_expressions`,
          {
            method: 'POST',
            headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: '{}'
          },
          8000
        );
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

    if (yukiStore.expressions.length) {
      warmYukiExpressionCache(yukiStore.expressions);
    }

    yukiStore.expressionUrl = resolveYukiExpressionUrl(yukiStore.expressionId, yukiStore.emotion);

    // 2. Fetch user's private settings, memory & server recent_context when online
    const shouldFetchUserState = Boolean(session?.accessToken && isBrowserOnline() && (force || yukiStore.initializedForUserId !== session.userId || (yukiStore.messages.length <= 1 && yukiStore.memory.last_updated === '')));
    if (shouldFetchUserState) {
      yukiStore.initializedForUserId = session.userId;
      try {
        const stateRes = await fetchWithTimeout(
          `${baseUrl}/rest/v1/rpc/get_yuki_state`,
          {
            method: 'POST',
            headers: { apikey: anonKey, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
            body: '{}'
          },
          8000
        );
        if (stateRes.ok) {
          const data = await stateRes.json();
          if (data?.profile_json) yukiStore.memory = normalizeStructuredMemory(data.profile_json);
          if (data?.user_settings) {
            const prevLang = normalizeYukiLanguage(yukiStore.settings.preferred_language);
            const remoteLang = normalizeYukiLanguage(data.user_settings.preferred_language);
            const discordFlags = readDiscordInviteFlags();
            yukiStore.settings = {
              ...DEFAULT_SETTINGS,
              ...data.user_settings,
              preferred_language: remoteLang || prevLang,
              discord_invites_enabled: discordFlags.disabled ? false : (data.user_settings.discord_invites_enabled !== false && yukiStore.settings.discord_invites_enabled !== false),
              discord_invite_dismissed: discordFlags.dismissed || Boolean(data.user_settings.discord_invite_dismissed) || Boolean(yukiStore.settings.discord_invite_dismissed)
            };
            writeLocalSettings(yukiStore.settings);
          }

          const hasOnlyDefaultGreeting =
            yukiStore.messages.length === 1 &&
            (yukiStore.messages[0].id === 'yuki_welcome' || yukiStore.messages[0].id?.startsWith('yuki_fresh_'));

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
  })().finally(() => {
    yukiStore.initPromise = null;
  });

  yukiStore.initPromise = run;
  return run;
}

export async function checkYukiProactive() {
  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();
  if (!session?.accessToken || !yukiStore.settings.enabled || !yukiStore.settings.proactive_enabled || !isBrowserOnline()) return;
  const lastCheck = Number(safeStorageGet(getScopedStorageKey(YUKI_PROACTIVE_TS_KEY, session.userId)) || 0);
  if (Date.now() - lastCheck < YUKI_PROACTIVE_COOLDOWN_MS) return;
  const baseUrl = bridge.getBaseUrl?.() || '';
  const anonKey = bridge.getAnonKey?.() || '';
  if (!baseUrl) return;
  safeStorageSet(getScopedStorageKey(YUKI_PROACTIVE_TS_KEY, session.userId), String(Date.now()));

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/functions/v1/yuki-chat`,
      {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'proactive',
          local_hour: new Date().getHours(),
          send_notification: Boolean(yukiStore.settings.notifications_enabled),
          preferred_language: normalizeYukiLanguage(yukiStore.settings.preferred_language) || 'en'
        })
      },
      10000
    );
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

export async function updateYukiMemory(nextProfile) {
  const normalized = normalizeStructuredMemory(nextProfile);
  yukiStore.memory = normalized;
  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();
  if (session?.accessToken && isBrowserOnline()) {
    try {
      const res = await fetchWithTimeout(
        `${bridge.getBaseUrl()}/rest/v1/rpc/update_yuki_memory`,
        {
          method: 'POST',
          headers: {
            apikey: bridge.getAnonKey(),
            Authorization: `Bearer ${session.accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ p_profile: normalized })
        },
        8000
      );
      if (res.ok) {
        const updated = await res.json().catch(() => null);
        if (updated && typeof updated === 'object') {
          yukiStore.memory = normalizeStructuredMemory(updated);
        }
      }
    } catch (_) {}
  }
  bridge?.onStateUpdated?.();
  return yukiStore.memory;
}

export async function clearYukiMemory() {
  yukiStore.memory = normalizeStructuredMemory(DEFAULT_MEMORY);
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

function buildLocalConversationalReply(
  cleanMessage,
  historyMessages,
  activeLang = 'en',
  intensity = 'classic',
  connectionIssue = 'none'
) {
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
            'You literally walked into an anime app and begged me to roast you—honestly, your browser history already did half my job.',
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

  // 13. General open conversation — HONEST & natural when connection/live AI is unavailable, ZERO robotic fallback phrases!
  const isQuestion =
    lower.endsWith('?') ||
    cleanMessage.endsWith('？') ||
    /^(what|why|how|who|when|where|can|do|does|is|are|should|would|could|kya|kyun|kaise|kaun|kab|kahan|explain|define|batao|bata)\b/.test(lower);

  const issue = String(connectionIssue || 'none').toLowerCase();

  let fallbackText;
  if (isQuestion) {
    if (issue === 'rate_limited') {
      fallbackText = pickLocalizedList(
        lang,
        {
          hinglish: [
            'Itni tezi mein sawaal? Thoda saans lo—abhi rate limit hit ho gayi, ek minute baad phir pucho.',
            'Slow down—itni speed se requests mat bhejo. Ek moment ruk ke pucho, tab check karti hoon.'
          ],
          hi: ['थोड़ा धीरे—अभी लगातार अनुरोधों की सीमा पूरी हो गई है, एक पल बाद फिर पूछना।'],
          ja: ['ちょっとペース早すぎ。少し間を置いてからもう一回聞いてみて。'],
          es: ['Baja un cambio—llegamos al límite por ahora. Pregúntame de nuevo en un momento.'],
          en: [
            'Easy—you hit the request limit for a moment. Give it a quick breather and ask again.',
            'Slow down a second. Requests are throttled right now—try again shortly.'
          ]
        },
        recentAssistant,
        cleanMessage
      );
    } else if (issue === 'timeout') {
      fallbackText = pickLocalizedList(
        lang,
        {
          hinglish: [
            'Response beech mein atak gaya aur main tukka maar ke galat jawab nahi dungi. Ek second baad dobara pucho.',
            'Lookup timeout ho gaya—pakka fact check karne ke liye thoda stable signal chahiye.'
          ],
          hi: ['जवाब आने में समय ज़्यादा लग गया और मैं बिना जाँचे अंदाज़ा नहीं लगाऊँगी। थोड़ी देर में फिर पूछो।'],
          ja: ['確認の途中でタイムアウトしちゃった。当てずっぽうで答えるのは嫌だから、少し待ってもう一回聞いて。'],
          es: ['La consulta tardó demasiado y no pienso inventar el dato. Vuelve a intentarlo en un momento.'],
          en: [
            "That lookup timed out before I could verify it, and I'm not about to guess. Try hitting me again in a second.",
            'The response hung mid-check—give it another shot rather than trusting a wild guess.'
          ]
        },
        recentAssistant,
        cleanMessage
      );
    } else if (issue === 'api_error') {
      fallbackText = pickLocalizedList(
        lang,
        {
          hinglish: [
            'Hmm, iska exact answer abhi confirm nahi kar sakti—bina verify kiye galat detail dena mera kaam nahi.',
            'Abhi live verification respond nahi kar rahi, isliye ispe tukka nahi marungi. Thodi der baad try karo.',
            'Honestly, iska pakka fact abhi check nahi ho paa raha—guess karne se better hai seedha bolna.'
          ],
          hi: ['अभी इसकी सटीक पुष्टि नहीं हो पा रही है, और मैं बिना आधार के अंदाज़ा नहीं लगाऊँगी।'],
          ja: ['今は正確な確認が取れないんだ。適当なことを言って誤魔化すわけにはいかないしね。'],
          es: ['Ahora mismo no puedo confirmar ese dato con seguridad, y no voy a improvisar respuestas.'],
          en: [
            "Hmm, I can't confirm the exact answer right now—and I'm not going to make up facts just to sound smart.",
            "I'd rather admit I can't verify that at the moment than feed you bogus info. Try again once it clears up.",
            "Can't double-check that right now, and guessing isn't my style."
          ]
        },
        recentAssistant,
        cleanMessage
      );
    } else {
      fallbackText = pickLocalizedList(
        lang,
        {
          hinglish: [
            'Abhi connection unavailable hai. Pakka answer dene ke liye connection chahiye.',
            'Hmm, iska exact answer abhi confirm nahi kar sakti—bina network ke tukka nahi marungi.',
            'Abhi signal gayab hai, aur bina check kiye main galat gyaan nahi chipkaungi.',
            'Connection wapas aane do, phir iska sahi jawab seedha verify karke batati hoon.'
          ],
          hi: [
            'अभी कनेक्शन उपलब्ध नहीं है। पक्का जवाब देने के लिए कनेक्शन चाहिए।',
            'बिना कनेक्शन के मैं अंदाज़ा नहीं लगाऊँगी—सही जानकारी जाँच कर ही बताऊँगी।'
          ],
          ja: [
            '今ネットにつながってないから、確実な答えは確認できないんだよね。戻ったらちゃんと調べるよ。',
            '接続がない状態で適当なことは言えないし、戻ってからもう一回聞いて。'
          ],
          es: [
            'Ahora mismo no hay conexión disponible, y necesito conexión para darte un dato seguro.',
            'Sin conexión no puedo confirmar eso—y sabes que no voy a inventarte una respuesta.'
          ],
          en: [
            "Can't reach the network right now—I'd need a live connection to give you a real answer.",
            "Hmm, I can't verify the exact answer while we're disconnected, and I won't bluff one.",
            "Connection's out at the moment, so I'm not guessing that. Ask again once you're back online.",
            'I need an active connection to check that properly—not making things up out of thin air.'
          ]
        },
        recentAssistant,
        cleanMessage
      );
    }
  } else {
    fallbackText = pickLocalizedList(
      lang,
      {
        hinglish: [
          'Fair point. Ispe toh mere paas sarcastic comeback bhi nahi hai—makes sense.',
          'Theek hai, samajh gayi. Har baat pe zabardasti lamba lecture dena zaroori nahi.',
          'Honestly, valid baat hai. Aaj kaafi sensible lag rahe ho, surprise kar diya.',
          'Noted. Agar kuch specific check karwana ho toh seedha bolo.'
        ],
        hi: ['सही बात है, इसमें कोई उल्टा तर्क नहीं बनता।', 'ठीक है, समझ गई।'],
        ja: ['なるほどね、そこは素直に一理あると思う。', '了解。わざわざ無理に話を広げなくてもいいよね。'],
        es: ['Buen punto. Ni siquiera tengo réplica sarcástica para eso—tiene sentido.', 'Anotado. No hace falta forzar preguntas después de todo.'],
        en: [
          "Fair point. I don't even have a sarcastic comeback for that—it actually tracks.",
          'Alright, noted. Not every remark needs a dramatic speech back.',
          "Honestly, that makes sense. Didn't expect you to sound that reasonable today.",
          "Got it. If there's something specific you want checked, just say it straight."
        ]
      },
      recentAssistant,
      cleanMessage
    );
  }

  return {
    text: fallbackText,
    emotion: isQuestion ? (issue === 'rate_limited' ? 'annoyed' : 'thinking') : 'neutral',
    shouldSearchAnime: false
  };
}

function formatLibraryTimestamp(iso, timeZone = '') {
  if (!iso) return '';
  const ms = Date.parse(String(iso));
  if (!Number.isFinite(ms)) return '';
  try {
    const opts = {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    };
    if (timeZone) opts.timeZone = timeZone;
    return new Intl.DateTimeFormat('en-US', opts).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

function lookupCachedAnimeInfo(cleanMessage, vault = [], commReviews = [], lang = 'en') {
  const lower = String(cleanMessage || '').toLowerCase().trim();
  if (lower.length < 3) return null;

  const asksSpecificLiveDetail = /\b(exact date|release date|air date|when does|episode count|how many episodes|total episodes|voice actor|studio|director|cast|ending|spoiler)\b/.test(lower);
  const matchedVault = (vault || []).find((item) => {
    const t = String(item?.title || '').trim().toLowerCase();
    return t.length >= 3 && (lower.includes(t) || t.split(/\s+/).filter((w) => w.length >= 4).every((w) => lower.includes(w)));
  });

  if (matchedVault) {
    const statusLabel = String(matchedVault.status || 'tracked').replace(/_/g, ' ');
    const epInfo = Number(matchedVault.watchedEpisodes) > 0 ? `, ${matchedVault.watchedEpisodes} eps watched` : '';
    const ratingInfo = Number(matchedVault.rating) > 0 ? `, rated ${matchedVault.rating}/10` : '';
    const addedStr = formatLibraryTimestamp(matchedVault.dateAdded);
    const addedInfo = addedStr ? `, added on ${addedStr}` : '';
    const summaryEn = `From your saved library (cached, not live lookup): ${matchedVault.title} is marked ${statusLabel}${epInfo}${ratingInfo}${addedInfo}.` +
      (asksSpecificLiveDetail ? " I can't verify extra outside details right now without a live connection." : '');
    const summaryHinglish = `Tumhari saved library (cached data, live lookup nahi) ke hisaab se ${matchedVault.title} abhi ${statusLabel} mein hai${epInfo}${ratingInfo}${addedInfo}.` +
      (asksSpecificLiveDetail ? ' Baaki external details bina live connection ke verify nahi kar sakti.' : '');
    return {
      text: normalizeYukiLanguage(lang) === 'hinglish' ? summaryHinglish : summaryEn,
      emotion: 'thinking'
    };
  }

  const matchedComm = (commReviews || []).find((r) => {
    const t = String(r?.anime_title || '').trim().toLowerCase();
    return t.length >= 4 && lower.includes(t);
  });

  if (matchedComm) {
    const note = String(matchedComm.review_notes || '').trim().slice(0, 110);
    const stars = matchedComm.rating ? ` (rated ${(Number(matchedComm.rating) / 2).toFixed(1)}★ by community)` : '';
    const text = normalizeYukiLanguage(lang) === 'hinglish'
      ? `Cached community notes mein **${matchedComm.anime_title}** mila${stars}${note ? `: "${note}"` : '.'} Live stats ke liye connection chahiye.`
      : `From cached community notes (not live lookup), **${matchedComm.anime_title}** appears${stars}${note ? `: "${note}"` : '.'} I'd need a live connection to verify current external facts.`;
    return { text, emotion: 'curious' };
  }

  return null;
}

async function buildSmartLocalYukiReply(cleanMessage, activeLang = 'en', connectionIssue = 'none') {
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

  // Cached library / community lookup before network fallback (clearly distinguished from live facts)
  const cachedLookup = lookupCachedAnimeInfo(cleanMessage, vault, commReviews, lang);
  if (cachedLookup) {
    return makeReply(cachedLookup.text, cachedLookup.emotion);
  }

  // Run context-aware conversation engine first
  const conv = buildLocalConversationalReply(cleanMessage, yukiStore.messages, lang, intensity, connectionIssue);
  if (!conv.shouldSearchAnime) {
    return makeReply(conv.text, conv.emotion);
  }

  // Explicit anime intent: Community reviews + Live AniList lookup (only hit AniList if browser is online)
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
  if (needed > 0 && isBrowserOnline() && (query.length >= 2 || detectedGenre)) {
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

function buildHonestErrorDetail(errorCode, rawServerError, lang) {
  const norm = normalizeYukiLanguage(lang) || 'en';
  if (errorCode === 'RATE_LIMITED' || errorCode === 'QUOTA_EXCEEDED') {
    return norm === 'hinglish'
      ? 'Arre, itni tezi mein! Ek second saans lo phir baat karte hain.'
      : 'Whoa, slow down a second—give me a quick breather.';
  }
  if (errorCode === 'UNAUTHORIZED') {
    return norm === 'hinglish'
      ? 'Yuki se baat karne ke liye pehle apne account mein sign in karo.'
      : 'Sign in to your Anime Universe account first so we can chat.';
  }
  return norm === 'hinglish'
    ? 'Signal thoda weak lag raha hai abhi—ek second ruko, main yahin hoon.'
    : 'Signal flickered for a moment—give me a second, I am right here.';
}

async function refreshYukiMemoryFromServer() {
  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();
  if (!session?.accessToken || !isBrowserOnline()) return;
  try {
    const res = await fetchWithTimeout(
      `${bridge.getBaseUrl()}/rest/v1/rpc/get_yuki_state`,
      {
        method: 'POST',
        headers: { apikey: bridge.getAnonKey(), Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
        body: '{}'
      },
      7000
    );
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.profile_json) {
        yukiStore.memory = normalizeStructuredMemory(data.profile_json);
        bridge.onStateUpdated?.();
      }
    }
  } catch (_) {}
}

// ============================================================================
// YUKI IN-CHAT DISCORD INVITATION & VERIFICATION FLOW
// Reuses existing `yuki-discord-link` Edge Function, Yuki chat UI & memory.
// ============================================================================

function clearYukiDiscordInviteTimer() {
  const tid = yukiStore?.discordFlow?.timerId;
  if (tid) {
    try { clearTimeout(tid); } catch (_) {}
    yukiStore.discordFlow.timerId = null;
  }
}

function getBrowserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function isYukiDiscordConnectIntent(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return false;
  return /\b(link|connect|setup|set up|pair|bind|enable|add)\s+(my\s+|a\s+)?discord\b/.test(s) ||
    /\bdiscord\s+(link|connect|connection|reminders|setup|verify|verification)\b/.test(s) ||
    /^(discord\s+link|link\s+discord|connect\s+discord)$/.test(s);
}

function isYukiDiscordUnlinkIntent(text) {
  const s = String(text || '').trim().toLowerCase();
  return /\b(unlink|disconnect|remove)\s+(my\s+)?discord\b/.test(s);
}

function isYukiDiscordDisableInvitesIntent(text) {
  const s = String(text || '').trim().toLowerCase();
  return /\b(disable|stop|turn off|mute|hide)\s+(discord\s+)?(invites?|invitations?|asking about discord)\b/.test(s) ||
    /\bno\s+more\s+discord\s+(invites?|invitations?)\b/.test(s);
}

function isYukiDiscordCancelIntent(text) {
  const s = String(text || '').trim().toLowerCase().replace(/[.!?]+$/g, '');
  return /^(cancel|never\s?mind|nevermind|stop|nah|exit|quit|skip|abort|forget it|not now)$/.test(s);
}

function shouldSuppressDiscordInviteForFlags(flags, settings, linked) {
  if (linked === true || flags?.linkedKnown) return true;
  if (settings?.discord_invites_enabled === false || flags?.disabled) return true;
  if (settings?.discord_invite_dismissed === true || flags?.dismissed) return true;
  if (flags?.lastShownAt && Date.now() - Number(flags.lastShownAt) < YUKI_DISCORD_INVITE_COOLDOWN_MS) return true;
  return false;
}

function pushYukiDiscordBotMessage({
  idPrefix = 'yuki_disc',
  text,
  emotion = 'curious',
  discordInvite = null,
  discordCandidates = [],
  discordFlowChips = []
} = {}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return null;
  const em = normalizeEmotion(emotion);
  const picked = pickExpressionForConversation('discord', cleanText, em);
  yukiStore.emotion = em;
  yukiStore.expressionId = picked.id;
  yukiStore.expressionUrl = picked.url;
  const msg = {
    id: `${idPrefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    isUser: false,
    text: cleanText,
    emotion: em,
    expressionId: picked.id,
    expressionUrl: picked.url,
    showExpression: false,
    inlineEmojis: {},
    spoilerWarning: false,
    spoilerRevealed: true,
    animeCards: [],
    proposedAction: null,
    isProactive: false,
    showLanguagePicker: false,
    discordInvite: discordInvite ? { state: discordInvite.state || 'pending' } : null,
    discordCandidates: sanitizeDiscordCandidates(discordCandidates),
    discordCandidatesResolved: false,
    discordFlowChips: sanitizeDiscordFlowChips(discordFlowChips)
  };
  yukiStore.messages.push(msg);
  persistChatMessages(yukiStore.messages);
  syncYukiModalDom();
  return msg;
}

function resolveOpenDiscordInviteMessages(nextState) {
  let changed = false;
  yukiStore.messages = yukiStore.messages.map((m) => {
    if (m.discordInvite && m.discordInvite.state === 'pending') {
      changed = true;
      return { ...m, discordInvite: { state: nextState } };
    }
    return m;
  });
  if (changed) persistChatMessages(yukiStore.messages);
}

function resolveOpenDiscordCandidateLists() {
  let changed = false;
  yukiStore.messages = yukiStore.messages.map((m) => {
    if (Array.isArray(m.discordCandidates) && m.discordCandidates.length && !m.discordCandidatesResolved) {
      changed = true;
      return { ...m, discordCandidatesResolved: true };
    }
    if (Array.isArray(m.discordFlowChips) && m.discordFlowChips.length) {
      changed = true;
      return { ...m, discordFlowChips: [] };
    }
    return m;
  });
  if (changed) persistChatMessages(yukiStore.messages);
}

async function callYukiDiscordLink(payload) {
  const bridge = yukiStore.bridge;
  let session = bridge?.getSession?.();
  if (!session?.accessToken) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Sign in first so I can link Discord to your Anime Universe account.' };
  }
  const baseUrl = String(bridge.getBaseUrl?.() || '').replace(/\/+$/, '');
  const anonKey = bridge.getAnonKey?.() || '';
  if (!baseUrl) {
    return { ok: false, status: 500, error: 'Connection URL is unavailable right now.' };
  }
  if (!isBrowserOnline()) {
    return { ok: false, status: 0, code: 'OFFLINE', error: "You're offline right now—try again once you're back online." };
  }

  let refreshedOnce = false;
  while (true) {
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/functions/v1/yuki-discord-link`,
        {
          method: 'POST',
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${session.accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(payload || { action: 'status' })
        },
        YUKI_EDGE_TIMEOUT_MS
      );
      if (res.status === 401 && !refreshedOnce && typeof bridge?.refreshSession === 'function') {
        refreshedOnce = true;
        try {
          await bridge.refreshSession();
          session = bridge.getSession?.();
          if (session?.accessToken) continue;
        } catch (_) {}
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const retryAfter = Number(data?.retry_after_seconds || res.headers?.get?.('Retry-After') || 0);
        return {
          ok: false,
          status: res.status,
          code: data?.code || 'REQUEST_FAILED',
          retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 0,
          error: data?.error || 'Could not reach Discord verification right now.',
          data
        };
      }
      return data;
    } catch (_) {
      return { ok: false, status: 0, code: 'NETWORK_ERROR', error: 'Network timed out while talking to Discord. Try again in a moment!' };
    }
  }
}

function scheduleYukiDiscordInvitationCheck() {
  clearYukiDiscordInviteTimer();
  const df = yukiStore.discordFlow;
  if (!yukiStore.isOpen || df.inviteShownThisSession || df.checkInFlight || df.step !== 'idle') return;
  const session = yukiStore.bridge?.getSession?.();
  if (!session?.accessToken || !yukiStore.settings.enabled || !isBrowserOnline()) return;

  const flags = readDiscordInviteFlags(session.userId);
  if (shouldSuppressDiscordInviteForFlags(flags, yukiStore.settings, df.linked)) return;
  if (yukiStore.messages.some((m) => m.discordInvite)) return;

  df.timerId = setTimeout(() => {
    df.timerId = null;
    maybeShowYukiDiscordInvitation();
  }, YUKI_DISCORD_INVITE_DELAY_MS);
}

async function maybeShowYukiDiscordInvitation() {
  const df = yukiStore.discordFlow;
  if (!yukiStore.isOpen || yukiStore.isSending || df.inviteShownThisSession || df.checkInFlight || df.step !== 'idle') return;
  const session = yukiStore.bridge?.getSession?.();
  if (!session?.accessToken || !yukiStore.settings.enabled || !isBrowserOnline()) return;

  // Do not interrupt active conversations or typing
  if (yukiStore.lastSentAt && Date.now() - yukiStore.lastSentAt < YUKI_DISCORD_IDLE_AFTER_SEND_MS) return;
  if (typeof document !== 'undefined') {
    const input = document.getElementById('yuki-input');
    if (input && input.value && input.value.trim().length > 0) return;
  }

  const flags = readDiscordInviteFlags(session.userId);
  if (shouldSuppressDiscordInviteForFlags(flags, yukiStore.settings, df.linked)) return;
  if (yukiStore.messages.some((m) => m.discordInvite)) return;

  df.checkInFlight = true;
  try {
    const statusRes = await callYukiDiscordLink({ action: 'status' });
    if (!statusRes.ok) return;
    df.statusCheckedForUserId = session.userId;
    df.botConfigured = statusRes.bot_configured !== false;
    df.linked = Boolean(statusRes.linked);
    df.link = statusRes.link || null;
    if (statusRes.linked) {
      writeDiscordInviteFlags({ linkedKnown: true }, session.userId);
      return;
    }
    if (!df.botConfigured) return;

    // Re-check calm conditions after network call
    if (!yukiStore.isOpen || yukiStore.isSending || df.step !== 'idle') return;
    if (yukiStore.lastSentAt && Date.now() - yukiStore.lastSentAt < YUKI_DISCORD_IDLE_AFTER_SEND_MS) return;
    if (typeof document !== 'undefined') {
      const input = document.getElementById('yuki-input');
      if (input && input.value && input.value.trim().length > 0) return;
    }
    const latestFlags = readDiscordInviteFlags(session.userId);
    if (shouldSuppressDiscordInviteForFlags(latestFlags, yukiStore.settings, df.linked)) return;
    if (yukiStore.messages.some((m) => m.discordInvite)) return;

    df.inviteShownThisSession = true;
    writeDiscordInviteFlags({ lastShownAt: Date.now() }, session.userId);
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_invite',
      text: YUKI_DISCORD_INVITE_MESSAGE,
      emotion: 'tsundere',
      discordInvite: { state: 'pending' }
    });
  } finally {
    df.checkInFlight = false;
  }
}

async function handleYukiDiscordConnectClick(msgId) {
  clearYukiDiscordInviteTimer();
  yukiStore.messages = yukiStore.messages.map((m) =>
    m.id === msgId && m.discordInvite ? { ...m, discordInvite: { state: 'accepted' } } : m
  );
  persistChatMessages(yukiStore.messages);
  yukiStore.messages.push({
    id: `u_disc_yes_${Date.now()}`,
    isUser: true,
    text: 'Connect Discord'
  });
  persistChatMessages(yukiStore.messages);
  syncYukiModalDom();
  await startYukiDiscordLinkFlow();
}

function handleYukiDiscordDeclineClick(msgId) {
  clearYukiDiscordInviteTimer();
  const userId = getActiveYukiUserId();
  yukiStore.messages = yukiStore.messages.map((m) =>
    m.id === msgId && m.discordInvite ? { ...m, discordInvite: { state: 'declined' } } : m
  );
  writeDiscordInviteFlags({ dismissed: true }, userId);
  yukiStore.settings = { ...yukiStore.settings, discord_invite_dismissed: true };
  writeLocalSettings(yukiStore.settings, userId);
  yukiStore.discordFlow.step = 'idle';
  yukiStore.pendingDiscordRequest = null;
  yukiStore.messages.push({
    id: `u_disc_no_${Date.now()}`,
    isUser: true,
    text: 'No thanks'
  });
  persistChatMessages(yukiStore.messages);
  pushYukiDiscordBotMessage({
    idPrefix: 'yuki_disc_declined',
    text: `F-Fine, whatever! I won't bug you about it again. If you ever change your mind, just tell me "Link my Discord", okay?`,
    emotion: 'tsundere'
  });
  // Persist preference silently to server settings too (best effort)
  updateYukiSettings({ discord_invite_dismissed: true }).catch(() => {});
}

async function startYukiDiscordLinkFlow() {
  clearYukiDiscordInviteTimer();
  resolveOpenDiscordCandidateLists();
  const df = yukiStore.discordFlow;
  const session = yukiStore.bridge?.getSession?.();
  if (!session?.accessToken) {
    df.step = 'idle';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_auth',
      text: 'Sign in to your Anime Universe account first, then tell me "Link my Discord" and I will connect it for you!',
      emotion: 'curious'
    });
    return;
  }

  yukiStore.isSending = true;
  syncYukiModalDom();
  let statusRes;
  try {
    statusRes = await callYukiDiscordLink({ action: 'status' });
  } finally {
    yukiStore.isSending = false;
  }

  if (!statusRes.ok) {
    df.step = 'idle';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_err',
      text: statusRes.error || 'Could not check your Discord link status right now. Try again in a bit!',
      emotion: 'worried'
    });
    return;
  }

  df.statusCheckedForUserId = session.userId;
  df.botConfigured = statusRes.bot_configured !== false;
  df.linked = Boolean(statusRes.linked);
  df.link = statusRes.link || null;

  if (statusRes.linked && statusRes.link) {
    writeDiscordInviteFlags({ linkedKnown: true }, session.userId);
    resolveOpenDiscordInviteMessages('linked');
    const handle = statusRes.link.discord_display_name || statusRes.link.discord_username || 'your Discord';
    const remOn = statusRes.link.reminders_enabled !== false;
    df.step = 'idle';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_already',
      text: `You're already linked to ${handle} (@${statusRes.link.discord_username || 'discord'})! Episode reminders are currently ${remOn ? 'ON' : 'OFF'}.`,
      emotion: 'smug',
      discordFlowChips: [
        { action: 'toggle_reminders', label: remOn ? 'Pause Reminders' : 'Resume Reminders' },
        { action: 'unlink', label: 'Unlink Discord', danger: true }
      ]
    });
    return;
  }

  if (!df.botConfigured) {
    df.step = 'idle';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_unconf',
      text: "My Discord bot isn't configured on the server yet—once it's ready, say \"Link my Discord\" and we'll finish setting it up!",
      emotion: 'thinking'
    });
    return;
  }

  // Resume an already-active verification code instead of trapping the user in a resend loop
  const pv = statusRes.pending_verification;
  if (pv?.expires_at && Date.parse(String(pv.expires_at)) > Date.now()) {
    const label = pv.discord_display_name || pv.discord_username || 'your Discord';
    const username = pv.discord_username || '';
    df.selected = {
      id: pv.discord_user_id || df.selected?.id || '',
      display_name: label,
      username
    };
    df.expiresAt = pv.expires_at;
    const waitSec = Math.max(0, Number(pv.retry_after_seconds || 0));
    df.retryAfterUntilMs = waitSec > 0 ? Date.now() + waitSec * 1000 : 0;
    df.step = 'awaiting_otp';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_resume_otp',
      text: `You already have an active 6-digit verification code for ${label}${username ? ` (@${username})` : ''}! Type the code from your Discord DM right here to finish connecting.`,
      emotion: 'happy',
      discordFlowChips: [
        ...(df.selected.id ? [{ action: 'resend_otp', label: 'Resend Code' }] : []),
        { action: 'retry_search', label: 'Use Another Account' },
        { action: 'cancel', label: 'Cancel' }
      ]
    });
    return;
  }

  df.step = 'awaiting_username';
  df.candidates = [];
  df.selected = null;
  df.expiresAt = null;
  df.retryAfterUntilMs = 0;
  pushYukiDiscordBotMessage({
    idPrefix: 'yuki_disc_ask_user',
    text: "Alright! What's your Discord username? (Make sure we share a Discord server so I can find you—or paste your numeric Discord User ID.)",
    emotion: 'happy',
    discordFlowChips: [{ action: 'cancel', label: 'Cancel' }]
  });
}

function formatYukiWaitSeconds(sec) {
  const s = Math.max(1, Math.ceil(Number(sec) || 0));
  if (s >= 3600) {
    const h = Math.ceil(s / 3600);
    return `${h}h`;
  }
  if (s >= 120) {
    const m = Math.ceil(s / 60);
    return `${m}m`;
  }
  return `${s}s`;
}

async function sendYukiDiscordOtp(discordUserId, displayMeta = null) {
  const df = yukiStore.discordFlow;
  resolveOpenDiscordCandidateLists();

  // Keep user on OTP input step during an active local cooldown instead of spamming 429s
  if (
    discordUserId &&
    df.selected?.id === discordUserId &&
    df.expiresAt &&
    Date.parse(String(df.expiresAt)) > Date.now() &&
    df.retryAfterUntilMs > Date.now()
  ) {
    const remSec = Math.max(1, Math.ceil((df.retryAfterUntilMs - Date.now()) / 1000));
    df.step = 'awaiting_otp';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_wait_local',
      text: `Please wait ${formatYukiWaitSeconds(remSec)} before requesting a new code—or type the 6-digit code from your Discord DM right here to connect now.`,
      emotion: 'thinking',
      discordFlowChips: [
        { action: 'resend_otp', label: 'Resend Code' },
        { action: 'retry_search', label: 'Try Another Username' },
        { action: 'cancel', label: 'Cancel' }
      ]
    });
    return;
  }

  yukiStore.isSending = true;
  df.busy = true;
  syncYukiModalDom();
  let res;
  try {
    res = await callYukiDiscordLink({ action: 'request_code', discord_user_id: discordUserId });
  } finally {
    yukiStore.isSending = false;
    df.busy = false;
  }

  if (!res.ok) {
    if (res.code === 'RATE_LIMITED') {
      const waitSec = Number(res.retryAfter || res.data?.retry_after_seconds || 30);
      const pv = res.data?.pending_verification || null;
      const resolvedId = pv?.discord_user_id || discordUserId || df.selected?.id || '';
      const resolvedName = pv?.discord_display_name || displayMeta?.display_name || pv?.discord_username || displayMeta?.username || df.selected?.display_name || 'your Discord';
      const resolvedUser = pv?.discord_username || displayMeta?.username || df.selected?.username || '';
      if (resolvedId) {
        df.selected = { id: resolvedId, display_name: resolvedName, username: resolvedUser };
      }
      if (pv?.expires_at) {
        df.expiresAt = pv.expires_at;
      } else if (!df.expiresAt && waitSec <= 120) {
        df.expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      }
      df.retryAfterUntilMs = waitSec > 0 ? Date.now() + waitSec * 1000 : 0;

      const hasUsablePending = Boolean(
        (pv?.expires_at && Date.parse(String(pv.expires_at)) > Date.now()) ||
          (waitSec <= 120 && df.selected?.id)
      );
      df.step = hasUsablePending ? 'awaiting_otp' : 'awaiting_username';
      const waitLabel = formatYukiWaitSeconds(waitSec);
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_wait',
        text: hasUsablePending
          ? (res.error || `A code was just sent. Please wait ${waitLabel} before requesting a new one—or paste the 6-digit code from your Discord DM right here.`)
          : `You've hit the verification code limit for now. Please wait ${waitLabel} before trying again (or open the Discord panel on the side dock).`,
        emotion: 'thinking',
        discordFlowChips: [
          ...(hasUsablePending && df.selected?.id ? [{ action: 'resend_otp', label: 'Resend Code' }] : []),
          { action: 'retry_search', label: 'Try Another Username' },
          { action: 'cancel', label: 'Cancel' }
        ]
      });
      return;
    }
    df.step = 'awaiting_username';
    const hint =
      res.code === 'DMS_CLOSED'
        ? 'Looks like your DMs are closed! Open "Allow direct messages from server members" in Discord Privacy settings, then try again.'
        : res.error || "Couldn't send the verification DM. Double-check the account and try again.";
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_dm_fail',
      text: hint,
      emotion: 'worried',
      discordFlowChips: [
        { action: 'retry_search', label: 'Try Another Username' },
        { action: 'cancel', label: 'Cancel' }
      ]
    });
    return;
  }

  const pv = res.pending_verification || {};
  const label = pv.discord_display_name || displayMeta?.display_name || pv.discord_username || displayMeta?.username || 'your Discord';
  const username = pv.discord_username || displayMeta?.username || '';
  df.selected = { id: pv.discord_user_id || discordUserId, display_name: label, username };
  df.expiresAt = pv.expires_at || null;
  df.retryAfterUntilMs = Date.now() + Number(pv.retry_after_seconds || 30) * 1000;
  df.step = 'awaiting_otp';

  pushYukiDiscordBotMessage({
    idPrefix: 'yuki_disc_otp_sent',
    text: `I just DMed a 6-digit verification code to ${label}${username ? ` (@${username})` : ''}! Type the code right here in chat—it expires in 5 minutes.`,
    emotion: 'excited',
    discordFlowChips: [
      { action: 'resend_otp', label: 'Resend Code' },
      { action: 'cancel', label: 'Cancel' }
    ]
  });
}

async function handleYukiDiscordCandidateSelect(msgId, idx) {
  const df = yukiStore.discordFlow;
  if (df.busy) return;
  const msg = yukiStore.messages.find((m) => m.id === msgId);
  const candidate = msg?.discordCandidates?.[idx];
  if (!candidate?.id) return;

  yukiStore.messages.push({
    id: `u_disc_pick_${Date.now()}`,
    isUser: true,
    text: `${candidate.display_name || candidate.username}${candidate.username ? ` (@${candidate.username})` : ''}`
  });
  persistChatMessages(yukiStore.messages);
  syncYukiModalDom();
  await sendYukiDiscordOtp(candidate.id, candidate);
}

async function handleYukiDiscordChipClick(action) {
  const df = yukiStore.discordFlow;
  if (df.busy) return;
  resolveOpenDiscordCandidateLists();

  if (action === 'cancel') {
    df.step = 'idle';
    df.candidates = [];
    df.selected = null;
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_cancelled',
      text: 'Okay, cancelled! Just say "Link my Discord" whenever you feel like finishing it.',
      emotion: 'neutral'
    });
    return;
  }

  if (action === 'retry_search') {
    df.step = 'awaiting_username';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_retry',
      text: 'Drop your Discord username (or numeric User ID) and I will search again!',
      emotion: 'curious',
      discordFlowChips: [{ action: 'cancel', label: 'Cancel' }]
    });
    return;
  }

  if (action === 'resend_otp' && df.selected?.id) {
    await sendYukiDiscordOtp(df.selected.id, df.selected);
    return;
  }

  if (action === 'toggle_reminders') {
    const nextEnabled = df.link ? df.link.reminders_enabled === false : true;
    yukiStore.isSending = true;
    syncYukiModalDom();
    let res;
    try {
      res = await callYukiDiscordLink({ action: 'update_prefs', reminders_enabled: nextEnabled });
    } finally {
      yukiStore.isSending = false;
    }
    if (res.ok && res.link) {
      df.link = res.link;
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_pref',
        text: nextEnabled
          ? "Got it! I'll keep DMing your episode reminders on Discord. Don't fall behind!"
          : 'Okay, paused your Discord episode reminders for now.',
        emotion: nextEnabled ? 'happy' : 'neutral',
        discordFlowChips: [
          { action: 'toggle_reminders', label: nextEnabled ? 'Pause Reminders' : 'Resume Reminders' },
          { action: 'unlink', label: 'Unlink Discord', danger: true }
        ]
      });
    } else {
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_pref_err',
        text: res.error || "Couldn't update your Discord reminder setting right now.",
        emotion: 'worried'
      });
    }
    return;
  }

  if (action === 'unlink') {
    df.step = 'confirm_unlink';
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_unlink_ask',
      text: 'Are you sure you want to unlink Discord from your Anime Universe account? I will stop sending episode reminders there.',
      emotion: 'sad',
      discordFlowChips: [
        { action: 'confirm_unlink', label: 'Confirm Unlink', danger: true },
        { action: 'cancel', label: 'Keep Linked' }
      ]
    });
    return;
  }

  if (action === 'confirm_unlink') {
    yukiStore.isSending = true;
    syncYukiModalDom();
    let res;
    try {
      res = await callYukiDiscordLink({ action: 'unlink' });
    } finally {
      yukiStore.isSending = false;
    }
    if (res.ok) {
      const userId = getActiveYukiUserId();
      df.step = 'idle';
      df.linked = false;
      df.link = null;
      writeDiscordInviteFlags({ linkedKnown: false }, userId);
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_unlinked',
        text: "Done—I've unlinked your Discord account. If you ever want reminders again, just say \"Link my Discord\"!",
        emotion: 'neutral'
      });
    } else {
      df.step = 'idle';
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_unlink_err',
        text: res.error || "Couldn't unlink Discord right now. Try again in a second.",
        emotion: 'worried'
      });
    }
  }
}

async function handleYukiDiscordChatInput(clean) {
  const df = yukiStore.discordFlow;

  // Explicit command to stop future Discord invitations
  if (isYukiDiscordDisableInvitesIntent(clean)) {
    const userId = getActiveYukiUserId();
    df.step = 'idle';
    writeDiscordInviteFlags({ disabled: true, dismissed: true }, userId);
    yukiStore.settings = { ...yukiStore.settings, discord_invites_enabled: false, discord_invite_dismissed: true };
    writeLocalSettings(yukiStore.settings, userId);
    resolveOpenDiscordInviteMessages('declined');
    resolveOpenDiscordCandidateLists();
    pushYukiDiscordBotMessage({
      idPrefix: 'yuki_disc_muted',
      text: "Understood—I turned off Discord invitations so I won't ask again. You can still say \"Link my Discord\" anytime if you change your mind.",
      emotion: 'neutral'
    });
    updateYukiSettings({ discord_invites_enabled: false, discord_invite_dismissed: true }).catch(() => {});
    return true;
  }

  // Handle active multi-step Discord linking conversation first
  if (df.step !== 'idle') {
    if (isYukiDiscordCancelIntent(clean)) {
      resolveOpenDiscordCandidateLists();
      df.step = 'idle';
      df.candidates = [];
      df.selected = null;
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_cancel',
        text: 'No problem, stopped the Discord linking flow. Just tell me "Link my Discord" whenever you want to try again!',
        emotion: 'neutral'
      });
      return true;
    }

    if (df.step === 'confirm_unlink') {
      if (/^(yes|confirm|unlink|sure|yep|yeah)\b/i.test(clean)) {
        await handleYukiDiscordChipClick('confirm_unlink');
        return true;
      }
      await handleYukiDiscordChipClick('cancel');
      return true;
    }

    if (df.step === 'awaiting_username' || df.step === 'picking_account') {
      // If user already has an active unexpired OTP and types a 6-digit code, verify it directly!
      if (/^\d{6}$/.test(clean) && df.expiresAt && Date.parse(String(df.expiresAt)) > Date.now()) {
        df.step = 'awaiting_otp';
      } else {
        const idMatch = clean.match(/\b(\d{15,22})\b/);
        if (idMatch) {
          await sendYukiDiscordOtp(idMatch[1], null);
          return true;
        }
      }
    }

    if (df.step === 'awaiting_username' || df.step === 'picking_account') {
      const query = clean.replace(/^@+/, '').trim();
      if (query.length < 2) {
        pushYukiDiscordBotMessage({
          idPrefix: 'yuki_disc_short',
          text: 'Give me at least 2 characters of your Discord username (or your numeric Discord User ID) so I can search properly!',
          emotion: 'confused',
          discordFlowChips: [{ action: 'cancel', label: 'Cancel' }]
        });
        return true;
      }

      resolveOpenDiscordCandidateLists();
      yukiStore.isSending = true;
      df.busy = true;
      syncYukiModalDom();
      let res;
      try {
        res = await callYukiDiscordLink({ action: 'search_member', query });
      } finally {
        yukiStore.isSending = false;
        df.busy = false;
      }

      if (!res.ok) {
        df.step = 'awaiting_username';
        pushYukiDiscordBotMessage({
          idPrefix: 'yuki_disc_search_err',
          text: res.error || "Couldn't search Discord right now. Try again in a moment!",
          emotion: 'worried',
          discordFlowChips: [{ action: 'cancel', label: 'Cancel' }]
        });
        return true;
      }

      const members = sanitizeDiscordCandidates(res.members);
      if (!members.length) {
        df.step = 'awaiting_username';
        const note = res.note ? ` (${res.note})` : '';
        pushYukiDiscordBotMessage({
          idPrefix: 'yuki_disc_none',
          text: `I couldn't find "${query}" in any server I share with you${note}. Try your exact Discord username, or paste your numeric Discord User ID!`,
          emotion: 'thinking',
          discordFlowChips: [{ action: 'cancel', label: 'Cancel' }]
        });
        return true;
      }

      df.candidates = members;
      df.step = 'picking_account';
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_matches',
        text: `Found ${members.length} matching account${members.length === 1 ? '' : 's'}! Tap yours below so I can DM your verification code (or type a different username to search again).`,
        emotion: 'happy',
        discordCandidates: members,
        discordFlowChips: [{ action: 'cancel', label: 'Cancel' }]
      });
      return true;
    }

    if (df.step === 'awaiting_otp') {
      const code = clean.replace(/\D+/g, '').trim();
      if (/^(resend|send again|new code)/i.test(clean) && df.selected?.id) {
        await sendYukiDiscordOtp(df.selected.id, df.selected);
        return true;
      }
      if (!/^\d{6}$/.test(code)) {
        pushYukiDiscordBotMessage({
          idPrefix: 'yuki_disc_bad_fmt',
          text: 'Enter the 6-digit verification code from your Discord DM (digits only), or tap Cancel if you want to stop.',
          emotion: 'confused',
          discordFlowChips: [
            { action: 'resend_otp', label: 'Resend Code' },
            { action: 'cancel', label: 'Cancel' }
          ]
        });
        return true;
      }

      resolveOpenDiscordCandidateLists();
      yukiStore.isSending = true;
      df.busy = true;
      syncYukiModalDom();
      let res;
      try {
        res = await callYukiDiscordLink({ action: 'verify_code', code, timezone: getBrowserTimezone() });
      } finally {
        yukiStore.isSending = false;
        df.busy = false;
      }

      if (!res.ok) {
        const retryNew = ['CODE_EXPIRED', 'MAX_ATTEMPTS', 'NO_ACTIVE_CODE', 'CODE_ALREADY_USED'].includes(res.code);
        if (retryNew) df.step = 'awaiting_username';
        pushYukiDiscordBotMessage({
          idPrefix: 'yuki_disc_verify_err',
          text: res.error || "That verification code didn't match. Check your DM and try again!",
          emotion: 'worried',
          discordFlowChips: retryNew
            ? [
                ...(df.selected?.id ? [{ action: 'resend_otp', label: 'Send New Code' }] : []),
                { action: 'retry_search', label: 'Pick Account Again' },
                { action: 'cancel', label: 'Cancel' }
              ]
            : [
                { action: 'resend_otp', label: 'Resend Code' },
                { action: 'cancel', label: 'Cancel' }
              ]
        });
        return true;
      }

      const userId = getActiveYukiUserId();
      df.step = 'idle';
      df.linked = true;
      df.link = res.link || null;
      df.selected = null;
      df.candidates = [];
      df.expiresAt = null;
      df.retryAfterUntilMs = 0;
      writeDiscordInviteFlags({ linkedKnown: true }, userId);
      resolveOpenDiscordInviteMessages('linked');

      const handle = res.link?.discord_display_name || res.link?.discord_username || 'your Discord';
      const userTag = res.link?.discord_username ? ` (@${res.link.discord_username})` : '';
      pushYukiDiscordBotMessage({
        idPrefix: 'yuki_disc_done',
        text: `Hmph—all done! Your Anime Universe account is now linked to ${handle}${userTag}! I'll DM you when new episodes drop… n-not that I'm keeping track for you or anything!`,
        emotion: 'celebrating',
        discordFlowChips: [
          { action: 'toggle_reminders', label: 'Pause Reminders' },
          { action: 'unlink', label: 'Unlink Discord', danger: true }
        ]
      });
      const pendingReq = String(yukiStore.pendingDiscordRequest || '').trim();
      if (pendingReq) {
        yukiStore.pendingDiscordRequest = null;
        setTimeout(() => {
          sendYukiMessage(pendingReq);
        }, 350);
      }
      return true;
    }
  }

  // Manual trigger to unlink Discord
  if (isYukiDiscordUnlinkIntent(clean)) {
    await handleYukiDiscordChipClick('unlink');
    return true;
  }

  // Manual trigger to start Discord linking anytime (even if invitation was declined/disabled)
  if (isYukiDiscordConnectIntent(clean)) {
    await startYukiDiscordLinkFlow();
    return true;
  }

  return false;
}

// ============================================================================
// BULK ANIME ADDITION ENGINE — Parser, Batched Runner, Progress & Verification
// ============================================================================

function sanitizeBulkProgress(bp) {
  if (!bp || typeof bp !== 'object') return null;
  const phase = ['running', 'verifying', 'done', 'error'].includes(bp.phase) ? bp.phase : 'done';
  const failedItems = Array.isArray(bp.failedItems)
    ? bp.failedItems
        .filter((it) => it && (it.title || it.input || it.anime_id))
        .slice(0, 250)
        .map((it) => ({
          raw: String(it.raw || it.input || it.title || '').slice(0, 180),
          title: String(it.title || it.input || it.raw || '').slice(0, 180),
          anime_id: Number.isInteger(Number(it.anime_id)) && Number(it.anime_id) > 0 ? Number(it.anime_id) : null,
          status: it.status ? String(it.status) : null,
          reason: it.reason ? String(it.reason).slice(0, 140) : ''
        }))
    : [];
  return {
    phase,
    processed: Math.max(0, Number(bp.processed) || 0),
    total: Math.max(0, Number(bp.total) || 0),
    added: Math.max(0, Number(bp.added) || 0),
    alreadyExisted: Math.max(0, Number(bp.alreadyExisted) || 0),
    notFound: Math.max(0, Number(bp.notFound) || 0),
    failed: Math.max(0, Number(bp.failed) || 0),
    pendingVerification: Math.max(0, Number(bp.pendingVerification) || 0),
    defaultStatus: normalizeBulkStatusToken(bp.defaultStatus) || 'plan_to_watch',
    statusNote: String(bp.statusNote || '').slice(0, 120),
    failedItems
  };
}

function normalizeBulkStatusToken(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['watching', 'currently_watching', 'watching_now'].includes(s)) return 'watching';
  if (['completed', 'complete', 'finished', 'watched', 'done'].includes(s)) return 'completed';
  if (['plan_to_watch', 'ptw', 'plan', 'planned', 'watchlist', 'to_watch', 'want_to_watch'].includes(s)) return 'plan_to_watch';
  if (['on_hold', 'onhold', 'hold', 'paused', 'pause'].includes(s)) return 'on_hold';
  if (['dropped', 'drop', 'quit', 'abandoned'].includes(s)) return 'dropped';
  return null;
}

function extractBulkStatusFromClause(raw) {
  const s = String(raw || '').toLowerCase();
  if (/\b(?:completed|finished|watched)\b/.test(s)) return 'completed';
  if (/\b(?:currently\s+watching|to\s+watching|as\s+watching|watching\s+list)\b/.test(s)) return 'watching';
  if (/\b(?:on[\s-]*hold|paused)\b/.test(s)) return 'on_hold';
  if (/\b(?:dropped)\b/.test(s)) return 'dropped';
  if (/\b(?:plan[\s-]*to[\s-]*watch|ptw|watchlist|library|my\s+list)\b/.test(s)) return 'plan_to_watch';
  return null;
}

function parseSingleBulkLine(rawLine, defaultStatus) {
  let line = String(rawLine || '').trim();
  if (!line) return null;
  // Strip list numbering / bullets: "1.", "1)", "1 -", "#1 ", "-", "*", "•", "–"
  line = line.replace(/^(?:#\s*\d+[.):\-\s]+|\d+[.)]\s+|\d+\s+[-–—]\s+|[-*•·‣◦–—]\s+)/, '').trim();
  if (!line) return null;

  // Skip obvious header/footer prose lines
  if (/^(?:here(?:'s| is| are)|my\s+(?:anime|watch)\s*list|anime\s*list|list\s+of\s+anime|please\s+add|can\s+you\s+add|add\s+(?:all|these|this|the\s+following)|import\s+(?:all|these|this)|save\s+(?:all|these|this)|thanks|thank\s+you)\b[^a-z0-9]*$/i.test(line)) {
    return null;
  }
  if (/^add\s+(?:all\s+|these\s+|the\s+following\s+)?(?:\d+\s+)?anime\s+(?:to|in|into|as)\b.*:$/i.test(line)) {
    return null;
  }

  let animeId = null;
  const urlMatch = line.match(/anilist\.co\/anime\/(\d+)/i);
  if (urlMatch) {
    animeId = Number(urlMatch[1]);
    line = line.replace(urlMatch[0], '').replace(/https?:\/\/\S*/gi, '').trim();
  }
  const idMatch = line.match(/\b(?:anilist|id)\s*[:=#]\s*(\d+)\b/i);
  if (!animeId && idMatch) {
    animeId = Number(idMatch[1]);
    line = line.replace(idMatch[0], '').trim();
  }

  let itemStatus = defaultStatus;
  // Optional inline status in brackets/parens: "Naruto [completed]" or "Naruto (watching)"
  const bracketStatus = line.match(/[\[(]\s*(watching|completed|complete|finished|plan[\s_-]*to[\s_-]*watch|ptw|on[\s_-]*hold|hold|paused|dropped)\s*[\])]\s*$/i);
  if (bracketStatus) {
    itemStatus = normalizeBulkStatusToken(bracketStatus[1]) || defaultStatus;
    line = line.slice(0, bracketStatus.index).trim();
  } else {
    // Optional trailing separator status: "Naruto - completed", "Naruto | watching"
    const sepStatus = line.match(/\s*(?:[-–—|:]\s*)(watching|completed|plan[\s_-]*to[\s_-]*watch|ptw|on[\s_-]*hold|dropped)\s*$/i);
    if (sepStatus && sepStatus.index > 1) {
      itemStatus = normalizeBulkStatusToken(sepStatus[1]) || defaultStatus;
      line = line.slice(0, sepStatus.index).trim();
    }
  }

  // Strip surrounding quotes and trailing punctuation noise
  line = line.replace(/^["'`]+|["'`,;]+$/g, '').trim();
  if (!line && !animeId) return null;
  if (line.length > 180) return null;
  return { raw: line || `id:${animeId}`, title: line || '', anime_id: animeId, status: itemStatus };
}

function parseBulkAddAnimeRequest(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const hasAddVerb = /\b(?:add|import|save|insert|put|track|bulk[\s-]*add|mass[\s-]*add)\b/i.test(text);
  const hasLibKeyword = /\b(?:library|watchlist|my\s+list|watching|completed|plan\s+to\s+watch|ptw|on\s+hold|dropped|anime\s+list)\b/i.test(text);
  const rawLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Strict intent check so normal chatting about anime isn't hijacked
  const looksLikeBulkLines = rawLines.length >= 3 && (hasAddVerb || (hasLibKeyword && rawLines.filter((l) => /^(?:\d+[.)]|[-*•])\s+/.test(l)).length >= 2));
  const looksLikeInlineList = rawLines.length <= 2 && hasAddVerb && /[,;\n]/.test(text);

  if (!looksLikeBulkLines && !looksLikeInlineList) return null;
  if (!hasAddVerb && !hasLibKeyword) return null;

  let defaultStatus = 'plan_to_watch';
  let body = text;

  // Detect leading header instruction line (e.g. "Add all these anime to my completed list:\n...")
  if (rawLines.length >= 2) {
    const first = rawLines[0];
    const firstLooksLikeCommand = /\b(?:add|import|save|insert|put|track|here(?:'s| is| are)|my\s+(?:anime|watch)\s*list)\b/i.test(first) &&
      (/:$/.test(first) || /\b(?:following|these|list|library|watchlist|completed|watching|plan\s+to\s+watch|on\s+hold|dropped)\b/i.test(first));
    if (firstLooksLikeCommand && first.split(/[,;]/).length <= 2) {
      defaultStatus = extractBulkStatusFromClause(first) || defaultStatus;
      const colonIdx = first.indexOf(':');
      const afterColon = colonIdx >= 0 ? first.slice(colonIdx + 1).trim() : '';
      body = (afterColon ? [afterColon, ...rawLines.slice(1)] : rawLines.slice(1)).join('\n');
    }
    // Check trailing instruction line (e.g. "...\nadd all of these to completed")
    const bodyLines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (bodyLines.length >= 2) {
      const last = bodyLines[bodyLines.length - 1];
      if (/^(?:please\s+)?(?:add|import|save|put|mark)\s+(?:all|these|them|everything)\b/i.test(last)) {
        defaultStatus = extractBulkStatusFromClause(last) || defaultStatus;
        body = bodyLines.slice(0, -1).join('\n');
      }
    }
  } else {
    // Single-line comma/semicolon list: "Add Naruto, Bleach, One Piece to my completed list"
    const leadMatch = body.match(/^(?:please\s+|can\s+you\s+|yuki[,:\s]+)?(?:bulk[\s-]*add|mass[\s-]*add|add|import|save|insert|put|track)\s+(?:all\s+(?:of\s+)?|these\s+|the\s+following\s+)?(?:anime\s*[:\-]?\s*)?/i);
    if (leadMatch) {
      body = body.slice(leadMatch[0].length).trim();
    }
    const trailMatch = body.match(/\s+(?:to|into|in|as)\s+(?:my\s+)?(completed|watching|plan[\s_-]*to[\s_-]*watch|ptw|on[\s_-]*hold|dropped|watchlist|library|list)(?:\s+list)?[.!]*$/i);
    if (trailMatch) {
      defaultStatus = normalizeBulkStatusToken(trailMatch[1]) || defaultStatus;
      body = body.slice(0, trailMatch.index).trim();
    }
    const leadStatus = body.match(/^to\s+(?:my\s+)?(completed|watching|plan[\s_-]*to[\s_-]*watch|ptw|on[\s_-]*hold|dropped|watchlist|library)\s*[:\-]\s*/i);
    if (leadStatus) {
      defaultStatus = normalizeBulkStatusToken(leadStatus[1]) || defaultStatus;
      body = body.slice(leadStatus[0].length).trim();
    }
    // Strip trailing "and X" inside comma list
    body = body.replace(/,\s+and\s+/gi, ', ');
  }

  let candidateLines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // If user pasted a single/double line of comma or semicolon separated items, split cleanly
  if (candidateLines.length <= 2 && candidateLines.some((l) => l.includes(',') || l.includes(';'))) {
    candidateLines = candidateLines.flatMap((l) => l.split(/[;,]+/)).map((l) => l.trim()).filter(Boolean);
  } else if (candidateLines.length > 2) {
    // Split on spaced/multiple semicolons without breaking unspaced titles like "Steins;Gate"
    const expanded = [];
    for (const l of candidateLines) {
      if (/;\s+/.test(l) || (l.match(/;/g) || []).length >= 2) {
        expanded.push(...l.split(/;\s*/).map((x) => x.trim()).filter(Boolean));
      } else {
        expanded.push(l);
      }
    }
    candidateLines = expanded;
  }

  const items = [];
  const seenKeys = new Set();
  let inputDuplicateCount = 0;
  for (const rawLine of candidateLines) {
    const parsed = parseSingleBulkLine(rawLine, defaultStatus);
    if (!parsed) continue;
    const dedupKey = parsed.anime_id ? `id:${parsed.anime_id}` : `t:${parsed.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
    if (!dedupKey || dedupKey === 't:') continue;
    if (seenKeys.has(dedupKey)) {
      inputDuplicateCount++;
      continue;
    }
    seenKeys.add(dedupKey);
    items.push(parsed);
  }

  // Require at least 2 items (single-item adds go through normal Yuki conversation & function calling!)
  if (items.length < 2) return null;

  return {
    isBulk: true,
    items,
    defaultStatus,
    inputDuplicateCount,
    rawTotalLines: candidateLines.length
  };
}

const YUKI_BULK_DISCOVER_MAX = 500;
const YUKI_ANILIST_GENRES = [
  ['mahou shoujo', 'Mahou Shoujo'],
  ['slice of life', 'Slice of Life'],
  ['psychological', 'Psychological'],
  ['supernatural', 'Supernatural'],
  ['adventure', 'Adventure'],
  ['thriller', 'Thriller'],
  ['mystery', 'Mystery'],
  ['romance', 'Romance'],
  ['fantasy', 'Fantasy'],
  ['sci-fi', 'Sci-Fi'],
  ['scifi', 'Sci-Fi'],
  ['sci fi', 'Sci-Fi'],
  ['comedy', 'Comedy'],
  ['horror', 'Horror'],
  ['sports', 'Sports'],
  ['action', 'Action'],
  ['drama', 'Drama'],
  ['ecchi', 'Ecchi'],
  ['mecha', 'Mecha'],
  ['music', 'Music']
];

function parseBulkDiscoverAnimeRequest(rawText) {
  const text = String(rawText || '').trim();
  if (!text || text.length > 220) return null;
  // Never hijack questions about bugs/features, negations, or deletions
  if (/\b(?:how\s+do\s+i|how\s+to|why\s+can'?t|why\s+cannot|cannot\s+add|can'?t\s+add|don'?t\s+add|do\s+not\s+add|unable\s+to|not\s+working|fix\s+it|remove|delete|drop\s+all|clear\s+my)\b/i.test(text)) {
    return null;
  }
  // Never hijack explicit multi-line / comma lists of titles
  if (text.includes('\n') || (text.match(/,/g) || []).length >= 2) return null;

  const hasAddVerb = /\b(?:bulk[\s-]*add|mass[\s-]*add|add|import|save|insert|put|fill(?:\s+my)?)\b/i.test(text);
  if (!hasAddVerb) return null;

  const mediaNoun = '(?:anime|animes|shows?|series|movies?|films?|ovas?)';
  const countMatch = text.match(new RegExp(`\\b(\\d{1,4})\\s+(?:[a-z0-9\\s-]{0,36}\\s+)?${mediaNoun}\\b`, 'i'));
  const bulkPhraseMatch = text.match(new RegExp(`\\b(?:bulk(?:\\s+(?:amount|number|batch|load|list))?(?:\\s+of)?|a\\s+lot\\s+of|lots\\s+of|a\\s+bunch\\s+of|tons?\\s+of|many|huge\\s+(?:amount|number|list)\\s+of|large\\s+(?:amount|number|list)\\s+of)\\s+(?:[a-z0-9\\s-]{0,32}\\s+)?${mediaNoun}\\b`, 'i'));

  let count = 0;
  let inferredCount = false;
  let cappedFrom = 0;
  if (countMatch) {
    const n = parseInt(countMatch[1], 10);
    if (!Number.isFinite(n) || n < 2) return null;
    if (n > YUKI_BULK_DISCOVER_MAX) {
      cappedFrom = n;
      count = YUKI_BULK_DISCOVER_MAX;
    } else {
      count = n;
    }
  } else if (bulkPhraseMatch || /\b(?:bulk[\s-]*add|mass[\s-]*add)\b/i.test(text)) {
    count = 100;
    inferredCount = true;
  } else {
    return null;
  }

  const lower = text.toLowerCase();
  const defaultStatus = extractBulkStatusFromClause(text) || 'plan_to_watch';

  let sort = 'POPULARITY_DESC';
  let sortLabel = 'popular';
  if (/\b(?:top|best|highest[\s-]*rated|top[\s-]*rated|highest[\s-]*scored)\b/.test(lower)) {
    sort = 'SCORE_DESC';
    sortLabel = 'top-rated';
  } else if (/\b(?:trending|airing|current|latest|newest|recent)\b/.test(lower)) {
    sort = 'TRENDING_DESC';
    sortLabel = 'trending';
  } else if (/\b(?:random|shuffle|surprise)\b/.test(lower)) {
    sort = 'POPULARITY_DESC';
    sortLabel = 'random';
  }

  let format = null;
  if (/\b(?:movies?|films?)\b/.test(lower)) format = 'MOVIE';
  else if (/\bovas?\b/.test(lower)) format = 'OVA';
  else if (/\b(?:tv|shows?|series)\b/.test(lower)) format = 'TV';

  let genre = null;
  for (const [token, canonical] of YUKI_ANILIST_GENRES) {
    if (new RegExp(`\\b${token.replace(/[-]/g, '[-\\s]?')}\\b`, 'i').test(lower)) {
      genre = canonical;
      break;
    }
  }

  const yearMatch = lower.match(/\b(19[7-9]\d|20[0-2]\d|2030)\b/);
  const seasonYear = yearMatch ? Number(yearMatch[1]) : null;

  const descParts = [
    sortLabel,
    seasonYear ? String(seasonYear) : '',
    genre || '',
    format === 'MOVIE' ? 'anime movies' : format === 'OVA' ? 'anime OVAs' : 'anime'
  ].filter(Boolean);

  return {
    isDiscoverBulk: true,
    count,
    inferredCount,
    cappedFrom,
    defaultStatus,
    sort,
    randomStart: sortLabel === 'random',
    genre,
    format,
    seasonYear,
    label: descParts.join(' ')
  };
}

function normalizeAniListBulkMedia(m, fallbackTitle = '') {
  if (!m || !m.id) return null;
  const animeId = Number(m.id);
  const english = m.title?.english ? String(m.title.english).trim() : null;
  const romaji = String(m.title?.romaji || english || fallbackTitle || `Anime #${animeId}`).trim();
  const year = typeof m.seasonYear === 'number'
    ? m.seasonYear
    : (typeof m.startDate?.year === 'number' ? m.startDate.year : null);
  return {
    animeId,
    titleEnglish: english,
    titleRomaji: romaji,
    titleNative: m.title?.native ? String(m.title.native).trim() : null,
    displayTitle: english || romaji,
    coverImage: String(m.coverImage?.large || ''),
    bannerImage: m.bannerImage ? String(m.bannerImage) : null,
    format: m.format ? String(m.format) : 'TV',
    status: m.status ? String(m.status) : 'FINISHED',
    episodes: typeof m.episodes === 'number' ? m.episodes : null,
    averageScore: typeof m.averageScore === 'number' ? m.averageScore : null,
    genres: Array.isArray(m.genres) ? m.genres.map(String).slice(0, 6) : [],
    releaseYear: year
  };
}

async function fetchBulkAnimeFromAniList(spec, knownExistingIds, onProgress) {
  const target = Math.max(1, Math.min(YUKI_BULK_DISCOVER_MAX, Number(spec?.count) || 100));
  const startPage = spec?.randomStart ? (1 + Math.floor(Math.random() * 10)) : 1;
  const maxPages = Math.ceil(target / 50) + 6;
  const collected = [];
  const mediaCache = new Map();
  const seen = new Set(knownExistingIds || []);

  const varDefs = ['$page: Int', '$perPage: Int', '$sort: [MediaSort]'];
  const mediaArgs = ['type: ANIME', 'isAdult: false', 'sort: $sort'];
  if (spec?.genre) {
    varDefs.push('$genre: String');
    mediaArgs.push('genre: $genre');
  }
  if (spec?.format) {
    varDefs.push('$format: MediaFormat');
    mediaArgs.push('format: $format');
  }
  if (spec?.seasonYear) {
    varDefs.push('$year: Int');
    mediaArgs.push('seasonYear: $year');
  }
  const gql = `query(${varDefs.join(', ')}){Page(page: $page, perPage: $perPage){pageInfo{hasNextPage} media(${mediaArgs.join(', ')}){id format status episodes averageScore seasonYear startDate{year} genres title{english romaji native} coverImage{large} bannerImage}}}`;

  let page = startPage;
  let lastError = '';
  for (let step = 0; step < maxPages && collected.length < target; step++, page++) {
    onProgress?.(collected.length, target, `Fetching ${spec?.label || 'anime'} from AniList (page ${page})...`);
    const variables = { page, perPage: 50, sort: [spec?.sort || 'POPULARITY_DESC'] };
    if (spec?.genre) variables.genre = spec.genre;
    if (spec?.format) variables.format = spec.format;
    if (spec?.seasonYear) variables.year = spec.seasonYear;

    let res = null;
    let payload = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await fetchWithTimeout(
          'https://graphql.anilist.co',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ query: gql, variables })
          },
          10000
        );
        if (res.status === 429) {
          const retrySec = Number(res.headers?.get?.('Retry-After') || '0');
          await delayMs(Math.min(8000, Math.max(1500, retrySec > 0 ? retrySec * 1000 : 1800 * (attempt + 1))));
          continue;
        }
        payload = await res.json().catch(() => null);
        if (res.ok && payload?.data?.Page) break;
        lastError = payload?.errors?.[0]?.message || `AniList HTTP ${res.status}`;
        await delayMs(600 * (attempt + 1));
      } catch (err) {
        lastError = err?.message || 'AniList network error';
        await delayMs(600 * (attempt + 1));
      }
    }

    const pageData = payload?.data?.Page;
    const list = Array.isArray(pageData?.media) ? pageData.media : [];
    if (!pageData || !list.length) {
      if (collected.length === 0) return { ok: false, items: [], mediaCache, error: lastError || 'No anime returned from AniList.' };
      break;
    }

    for (const rawMedia of list) {
      const norm = normalizeAniListBulkMedia(rawMedia);
      if (!norm || seen.has(norm.animeId)) continue;
      seen.add(norm.animeId);
      mediaCache.set(norm.animeId, norm);
      collected.push({
        raw: norm.displayTitle,
        title: norm.displayTitle,
        anime_id: norm.animeId,
        status: spec?.defaultStatus || 'plan_to_watch'
      });
      if (collected.length >= target) break;
    }

    if (!pageData.pageInfo?.hasNextPage) break;
    if (collected.length < target) await delayMs(200);
  }

  return { ok: collected.length > 0, items: collected, mediaCache, error: collected.length > 0 ? null : (lastError || 'No matching new anime found.') };
}

async function yukiPostgrestFetch(path, { method = 'GET', body = null, prefer = '' } = {}) {
  const bridge = yukiStore.bridge;
  let session = bridge?.getSession?.();
  if (!session?.accessToken || !session?.userId || !bridge?.getBaseUrl?.()) {
    return { ok: false, status: 401, data: null, error: 'Please sign in first.' };
  }
  const doReq = async (token) => {
    const headers = {
      apikey: bridge.getAnonKey(),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
    if (prefer) headers.Prefer = prefer;
    const res = await fetchWithTimeout(
      `${bridge.getBaseUrl()}${path}`,
      { method, headers, ...(body !== null ? { body: JSON.stringify(body) } : {}) },
      18000
    );
    const text = await res.text().catch(() => '');
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (_) { data = null; }
    }
    return { res, data, text };
  };
  try {
    let { res, data, text } = await doReq(session.accessToken);
    if (res.status === 401 && typeof bridge?.refreshSession === 'function') {
      try { await bridge.refreshSession(); } catch (_) {}
      const refreshed = bridge?.getSession?.();
      if (refreshed?.accessToken) {
        session = refreshed;
        ({ res, data, text } = await doReq(session.accessToken));
      }
    }
    if (res.ok) return { ok: true, status: res.status, data, error: null, userId: session.userId };
    const errMsg = data?.message || data?.error || data?.hint || text?.slice(0, 160) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, data, error: errMsg, userId: session.userId };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err?.message || 'Network error', userId: session.userId };
  }
}

async function verifyBulkIdsDirectPostgrest(animeIds) {
  const cleanIds = Array.from(new Set((animeIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0)));
  const existingIds = new Set();
  const uid = yukiStore.bridge?.getSession?.()?.userId;
  if (!cleanIds.length) return { ok: true, existingIds, error: null };
  if (!uid) return { ok: false, existingIds, error: 'Please sign in first.' };
  for (let i = 0; i < cleanIds.length; i += 150) {
    const chunk = cleanIds.slice(i, i + 150);
    const res = await yukiPostgrestFetch(
      `/rest/v1/user_anime?user_id=eq.${encodeURIComponent(uid)}&anime_id=in.(${chunk.join(',')})&select=anime_id,user_id`
    );
    if (!res.ok) return { ok: false, existingIds, error: res.error || 'Verification query failed' };
    for (const row of (Array.isArray(res.data) ? res.data : [])) {
      if (row && String(row.user_id) === String(uid) && Number(row.anime_id) > 0) {
        existingIds.add(Number(row.anime_id));
      }
    }
  }
  return { ok: true, existingIds, error: null };
}

async function fetchAniListChunkDirectClient(chunk, attempt = 0) {
  const out = new Map();
  if (!chunk.length) return out;
  const varDefs = [];
  const fields = [];
  const variables = {};
  chunk.forEach((item, i) => {
    const alias = `a${i}`;
    if (item.anime_id && item.anime_id > 0) {
      varDefs.push(`$id${i}: Int`);
      variables[`id${i}`] = item.anime_id;
      fields.push(`${alias}: Media(id: $id${i}, type: ANIME){id format status episodes averageScore seasonYear startDate{year} genres title{english romaji native} coverImage{large} bannerImage}`);
    } else {
      varDefs.push(`$s${i}: String`);
      variables[`s${i}`] = item.title;
      fields.push(`${alias}: Media(search: $s${i}, type: ANIME){id format status episodes averageScore seasonYear startDate{year} genres title{english romaji native} coverImage{large} bannerImage}`);
    }
  });
  const query = `query(${varDefs.join(',')}){${fields.join(' ')}}`;
  try {
    const res = await fetchWithTimeout(
      'https://graphql.anilist.co',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables })
      },
      9000
    );
    if (res.status === 429) {
      const retrySec = Number(res.headers?.get?.('Retry-After') || '0');
      const waitMs = Math.min(8000, Math.max(1200, retrySec > 0 ? retrySec * 1000 : 1500 * Math.pow(2, attempt)));
      if (attempt < 2) {
        await delayMs(waitMs);
        return await fetchAniListChunkDirectClient(chunk, attempt + 1);
      }
      for (const item of chunk) out.set(item._idx, { status: 'error', reason: 'AniList rate limited (HTTP 429)', rateLimited: true, retryAfterMs: waitMs });
      return out;
    }
    const payload = await res.json().catch(() => null);
    if (!payload || typeof payload !== 'object' || (res.status >= 500 && attempt < 2)) {
      if (attempt < 2) {
        await delayMs(700 * Math.pow(2, attempt));
        return await fetchAniListChunkDirectClient(chunk, attempt + 1);
      }
      if (chunk.length > 1) {
        const mid = Math.ceil(chunk.length / 2);
        const left = await fetchAniListChunkDirectClient(chunk.slice(0, mid), 0);
        const right = await fetchAniListChunkDirectClient(chunk.slice(mid), 0);
        left.forEach((v, k) => out.set(k, v));
        right.forEach((v, k) => out.set(k, v));
        return out;
      }
      for (const item of chunk) out.set(item._idx, { status: 'error', reason: `AniList HTTP ${res.status}` });
      return out;
    }
    const dataObj = payload.data && typeof payload.data === 'object' ? payload.data : {};
    chunk.forEach((item, i) => {
      const norm = normalizeAniListBulkMedia(dataObj[`a${i}`], item.title);
      if (norm) out.set(item._idx, { status: 'found', anime: norm });
      else out.set(item._idx, { status: 'not_found' });
    });
    return out;
  } catch (err) {
    if (attempt < 2) {
      await delayMs(600 * Math.pow(2, attempt));
      return await fetchAniListChunkDirectClient(chunk, attempt + 1);
    }
    for (const item of chunk) out.set(item._idx, { status: 'error', reason: err?.message || 'AniList request failed' });
    return out;
  }
}

function mediaToCatalogPayload(a) {
  return {
    anilist_id: a.animeId,
    title_english: (a.titleEnglish || a.displayTitle || 'Anime').slice(0, 140),
    title_romaji: (a.titleRomaji || a.displayTitle || `Anime #${a.animeId}`).slice(0, 140),
    title_native: a.titleNative ? a.titleNative.slice(0, 100) : null,
    cover_image: a.coverImage || '',
    banner_image: a.bannerImage || null,
    format: a.format || 'TV',
    status: a.status || 'FINISHED',
    episodes: a.episodes,
    average_score: a.averageScore,
    genres: Array.isArray(a.genres) ? a.genres.slice(0, 6) : [],
    release_year: a.releaseYear
  };
}

async function processBulkBatchDirectPostgrest(batchItems, defaultStatus, preKnownIds, mediaCache) {
  const uid = yukiStore.bridge?.getSession?.()?.userId;
  const result = {
    ok: true,
    verified: false,
    user_id: uid || '',
    batch_total: batchItems.length,
    added: [],
    already_existed: [],
    not_found: [],
    failed: [],
    pending_verification: [],
    rate_limited: false,
    retry_after_ms: 0,
    db_error: null
  };
  if (!uid) {
    result.ok = false;
    result.db_error = 'Please sign in first.';
    batchItems.forEach((it) => result.failed.push({ input: it.raw || it.title, title: it.title || it.raw, anime_id: it.anime_id, reason: result.db_error }));
    return result;
  }

  const normalized = batchItems.map((it, idx) => ({
    _idx: idx,
    raw: String(it.raw || it.title || (it.anime_id ? `id:${it.anime_id}` : '')).trim(),
    title: String(it.title || it.raw || '').trim(),
    anime_id: Number.isInteger(Number(it.anime_id)) && Number(it.anime_id) > 0 ? Number(it.anime_id) : null,
    status: normalizeBulkStatusToken(it.status) || defaultStatus || 'plan_to_watch'
  }));

  const resolvedByIdx = new Map();
  const misses = [];
  for (const item of normalized) {
    if (item.anime_id && mediaCache?.has(item.anime_id)) {
      resolvedByIdx.set(item._idx, mediaCache.get(item.anime_id));
    } else if (item.anime_id || item.title) {
      misses.push(item);
    } else {
      result.not_found.push({ input: item.raw, title: item.title, reason: 'Empty title' });
    }
  }

  for (let i = 0; i < misses.length; i += 8) {
    const chunk = misses.slice(i, i + 8);
    const chunkOut = await fetchAniListChunkDirectClient(chunk, 0);
    for (const item of chunk) {
      const o = chunkOut.get(item._idx);
      if (o?.status === 'found' && o.anime) {
        resolvedByIdx.set(item._idx, o.anime);
        mediaCache?.set(o.anime.animeId, o.anime);
      } else if (o?.status === 'error') {
        if (o.rateLimited) {
          result.rate_limited = true;
          result.retry_after_ms = Math.max(result.retry_after_ms, o.retryAfterMs || 2000);
        }
        result.failed.push({ input: item.raw, title: item.title || item.raw, anime_id: item.anime_id, reason: o.reason });
      } else {
        result.not_found.push({ input: item.raw, title: item.title || item.raw, reason: 'Not found on AniList' });
      }
    }
    if (i + 8 < misses.length) await delayMs(180);
  }

  const resolved = normalized.filter((it) => resolvedByIdx.has(it._idx)).map((meta) => ({ meta, anime: resolvedByIdx.get(meta._idx) }));
  if (!resolved.length) {
    result.verified = true;
    return result;
  }

  // Upsert shared catalog rows in one batch under authenticated RLS
  const catMap = new Map();
  for (const x of resolved) {
    if (x.anime.animeId > 0 && !catMap.has(x.anime.animeId)) catMap.set(x.anime.animeId, mediaToCatalogPayload(x.anime));
  }
  const catRows = Array.from(catMap.values());
  const catErrIds = new Set();
  let catErr = null;
  if (catRows.length) {
    const catRes = await yukiPostgrestFetch('/rest/v1/anime?on_conflict=anilist_id', {
      method: 'POST',
      body: catRows,
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
    if (!catRes.ok) {
      // Check which IDs already exist in public.anime so valid rows still succeed
      const existCat = await yukiPostgrestFetch(`/rest/v1/anime?anilist_id=in.(${catRows.map((r) => r.anilist_id).join(',')})&select=anilist_id`);
      const existingCatIds = new Set((Array.isArray(existCat.data) ? existCat.data : []).map((r) => Number(r.anilist_id)));
      catErr = catRes.error;
      for (const r of catRows) {
        if (!existingCatIds.has(r.anilist_id)) catErrIds.add(r.anilist_id);
      }
    }
  }

  const ready = resolved.filter((x) => {
    if (catErrIds.has(x.anime.animeId)) {
      result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: x.anime.animeId, reason: catErr || 'Catalog sync blocked' });
      return false;
    }
    return true;
  });
  if (!ready.length) {
    result.db_error = catErr;
    result.verified = true;
    return result;
  }

  const uniqueIds = Array.from(new Set(ready.map((x) => x.anime.animeId)));
  const preCheck = await verifyBulkIdsDirectPostgrest(uniqueIds);
  if (!preCheck.ok) {
    result.ok = false;
    result.db_error = preCheck.error;
    ready.forEach((x) => result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: x.anime.animeId, reason: preCheck.error }));
    return result;
  }
  const existingBefore = new Set([...preCheck.existingIds, ...(preKnownIds || [])]);
  const seenInBatch = new Set();
  const nowIso = new Date().toISOString();
  const rowsToInsert = [];

  for (const x of ready) {
    const aid = x.anime.animeId;
    if (seenInBatch.has(aid) || existingBefore.has(aid)) continue;
    seenInBatch.add(aid);
    const isDone = x.meta.status === 'completed';
    const tot = typeof x.anime.episodes === 'number' && x.anime.episodes >= 0
      ? x.anime.episodes
      : (['MOVIE', 'SPECIAL'].includes(String(x.anime.format || '').toUpperCase()) ? 1 : null);
    const ep = isDone && tot && tot > 0 ? tot : 0;
    rowsToInsert.push({
      user_id: uid,
      anime_id: aid,
      status: x.meta.status,
      episode_progress: tot !== null && tot > 0 ? Math.min(ep, tot) : ep,
      total_episodes: tot,
      personal_rating: null,
      review_notes: '',
      is_favorite: false,
      updated_at: nowIso
    });
  }

  let insertErr = null;
  if (rowsToInsert.length) {
    const ins = await yukiPostgrestFetch('/rest/v1/user_anime?on_conflict=user_id,anime_id', {
      method: 'POST',
      body: rowsToInsert,
      prefer: 'resolution=ignore-duplicates,return=representation'
    });
    if (!ins.ok) {
      insertErr = ins.error;
      result.db_error = ins.error;
    }
  }

  const postCheck = await verifyBulkIdsDirectPostgrest(uniqueIds);
  if (!postCheck.ok) {
    result.verified = false;
    result.db_error = result.db_error || postCheck.error;
    const assigned = new Set();
    for (const x of ready) {
      const aid = x.anime.animeId;
      if (existingBefore.has(aid) || assigned.has(aid)) {
        result.already_existed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status });
      } else if (insertErr) {
        result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, reason: insertErr });
      } else {
        result.pending_verification.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status, reason: postCheck.error });
      }
      assigned.add(aid);
    }
    return result;
  }

  result.verified = true;
  const confirmedAdded = new Set();
  for (const x of ready) {
    const aid = x.anime.animeId;
    const existsNow = postCheck.existingIds.has(aid);
    if (existsNow && (existingBefore.has(aid) || confirmedAdded.has(aid))) {
      result.already_existed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status });
    } else if (existsNow) {
      confirmedAdded.add(aid);
      result.added.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status });
    } else if (insertErr) {
      result.failed.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, reason: insertErr });
    } else {
      result.pending_verification.push({ input: x.meta.raw, title: x.anime.displayTitle, anime_id: aid, status: x.meta.status, reason: 'Row not found in database after insert' });
    }
  }
  return result;
}

async function callYukiBulkApi(payload, timeoutMs = YUKI_BULK_BATCH_TIMEOUT_MS) {
  const bridge = yukiStore.bridge;
  let session = bridge?.getSession?.();
  if (!session?.accessToken || !bridge?.getBaseUrl?.()) {
    return { ok: false, status: 401, data: null, error: 'Please sign in first.', retryAfterMs: 0, timedOut: false };
  }
  const url = `${bridge.getBaseUrl()}/functions/v1/yuki-chat`;
  const doPost = async (token) => {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          apikey: bridge.getAnonKey(),
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      },
      timeoutMs
    );
    const data = await res.json().catch(() => null);
    return { res, data };
  };

  try {
    let { res, data } = await doPost(session.accessToken);
    if (res.status === 401 && typeof bridge?.refreshSession === 'function') {
      try { await bridge.refreshSession(); } catch (_) {}
      const refreshed = bridge?.getSession?.();
      if (refreshed?.accessToken) {
        session = refreshed;
        ({ res, data } = await doPost(session.accessToken));
      }
    }
    const retryHdr = Number(res.headers?.get?.('Retry-After') || '0');
    const retryAfterMs = retryHdr > 0 ? retryHdr * 1000 : Number(data?.retry_after_ms || 0);
    if (res.ok && data) {
      return { ok: Boolean(data.ok), status: res.status, data, error: data.ok ? null : (data.error || data.db_error || 'Batch failed'), retryAfterMs, timedOut: false };
    }
    return {
      ok: false,
      status: res.status,
      data,
      error: data?.error || data?.db_error || `HTTP ${res.status}`,
      retryAfterMs,
      timedOut: res.status === 504
    };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError' || /timeout|aborted/i.test(String(err?.message || ''));
    return {
      ok: false,
      status: isTimeout ? 504 : 0,
      data: null,
      error: isTimeout ? 'Request timed out' : (err?.message || 'Network error'),
      retryAfterMs: 0,
      timedOut: isTimeout
    };
  }
}

async function verifyBulkIdsOnServer(animeIds) {
  const cleanIds = Array.from(new Set((animeIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0)));
  const existingIds = new Set();
  if (!cleanIds.length) return { ok: true, existingIds, error: null };
  for (let i = 0; i < cleanIds.length; i += 200) {
    const chunk = cleanIds.slice(i, i + 200);
    const res = await callYukiBulkApi({ mode: 'bulk_verify', anime_ids: chunk }, YUKI_BULK_VERIFY_TIMEOUT_MS);
    if (!res.ok || !res.data?.verified) {
      return { ok: false, existingIds, error: res.error || 'Verification failed' };
    }
    for (const id of (Array.isArray(res.data.existing_ids) ? res.data.existing_ids : [])) {
      const n = Number(id);
      if (Number.isInteger(n) && n > 0) existingIds.add(n);
    }
  }
  return { ok: true, existingIds, error: null };
}

function buildBulkProgressMessageText(bp, lang = 'en') {
  const isHinglish = normalizeYukiLanguage(lang) === 'hinglish';
  if (bp.phase === 'verifying') {
    return isHinglish
      ? `Ruko—database se har entry verify kar rahi hoon (${bp.processed}/${bp.total})...`
      : `Hold on—double-checking every saved entry in the database (${bp.processed}/${bp.total})...`;
  }
  return isHinglish
    ? `Adding anime: ${bp.processed}/${bp.total}\nSab kuch batches mein save aur verify kar rahi hoon, band mat karna!`
    : `Adding anime: ${bp.processed}/${bp.total}\nHmph, processing in verified batches—don't close this until I'm done!`;
}

function buildBulkFinalReportText(bp, details = {}, lang = 'en') {
  const isHinglish = normalizeYukiLanguage(lang) === 'hinglish';
  const total = bp.total;
  const added = bp.added;
  const existing = bp.alreadyExisted;
  const notFound = bp.notFound;
  const failed = bp.failed;
  const pending = bp.pendingVerification;
  const verifiedInDb = added + existing;
  const cleanAll = notFound === 0 && failed === 0 && pending === 0;
  const dupInput = Number(details.inputDuplicateCount || 0);

  const lines = [];
  if (cleanAll) {
    lines.push(
      isHinglish
        ? `Done! Completed: ${verifiedInDb}/${total} anime database mein confirmed hain! Zyada khush mat ho, bas sab verify kiya hai!`
        : `Done! Completed: ${verifiedInDb}/${total} anime confirmed in your library! It's not like I double-checked every single row just for you or anything!`
    );
  } else {
    lines.push(
      isHinglish
        ? `Done! Added ${added}/${total} anime (sab add nahi hue—exact verified report ye raha):`
        : `Done! Added ${added}/${total} anime. Some entries didn't go through, so here's the exact verified report:`
    );
  }
  lines.push(`- Successfully added: ${added}`);
  lines.push(`- Already in your library: ${existing}${dupInput > 0 ? ` (+${dupInput} duplicate line${dupInput === 1 ? '' : 's'} skipped)` : ''}`);
  lines.push(`- Not found: ${notFound}`);
  lines.push(`- Failed to save: ${failed}`);
  if (pending > 0) lines.push(`- Pending verification: ${pending}`);

  const notFoundList = Array.isArray(details.notFoundTitles) ? details.notFoundTitles.filter(Boolean) : [];
  if (notFoundList.length) {
    const shown = notFoundList.slice(0, 12).join(', ');
    const more = notFound > 12 ? ` (+${notFound - 12} more)` : '';
    lines.push(`\nNot found: ${shown}${more}`);
  }
  const failedList = Array.isArray(details.failedSummary) ? details.failedSummary.filter(Boolean) : [];
  if (failedList.length) {
    const shown = failedList.slice(0, 6).join('; ');
    const more = failed > 6 ? ` (+${failed - 6} more)` : '';
    lines.push(`\nFailed: ${shown}${more}`);
  }
  if (details.dbWarning) {
    lines.push(`\nNote: ${details.dbWarning}`);
  }
  return lines.join('\n');
}

async function runYukiBulkAnimeImport(rawItems, opts = {}) {
  const items = Array.isArray(rawItems) ? rawItems.filter((it) => it && (it.title || it.raw || it.anime_id)) : [];
  if (!items.length) return null;
  if (yukiStore.bulkJob?.running) {
    yukiStore.messages.push({
      id: `y_bulk_busy_${Date.now()}`,
      isUser: false,
      text: 'H-Hold on! I am still finishing the current bulk import—wait for it to finish before starting another one!',
      emotion: 'annoyed',
      expressionId: 'annoyed',
      expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
      showExpression: false,
      inlineEmojis: {},
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null
    });
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();
    return null;
  }

  const effectiveLang = normalizeYukiLanguage(opts.effectiveLang || yukiStore.settings.preferred_language) || 'en';
  const defaultStatus = normalizeBulkStatusToken(opts.defaultStatus) || 'plan_to_watch';
  const prior = opts.priorCounts || {};
  const priorAdded = Math.max(0, Number(prior.added) || 0);
  const priorExisting = Math.max(0, Number(prior.alreadyExisted) || 0);
  const priorNotFound = Math.max(0, Number(prior.notFound) || 0);
  const priorFailed = Math.max(0, Number(prior.failed) || 0);
  const totalRequested = Math.max(items.length + priorAdded + priorExisting + priorNotFound + priorFailed, Number(opts.totalRequested) || 0);
  const batchSize = Math.max(1, Math.min(25, Number(opts.batchSize) || YUKI_BULK_BATCH_SIZE));
  const mediaCache = opts.mediaCache instanceof Map ? opts.mediaCache : new Map();
  let useDirectFallback = Boolean(opts.forceDirectFallback);

  // Track IDs already known in the user's library before this job starts so cross-batch duplicates are never double-counted
  const knownExistingIds = new Set();
  for (const v of (yukiStore.bridge?.getVault?.() || [])) {
    const id = Number(v?.animeId);
    if (Number.isInteger(id) && id > 0) knownExistingIds.add(id);
  }
  const addedMap = new Map(); // anime_id -> item
  const existingSet = new Set();
  const notFoundTitles = [];
  const failedItems = [];
  const pendingItems = [];
  const failedReasons = [];

  const msgId = opts.targetMessageId || `y_bulk_${Date.now()}`;
  const bp = {
    phase: 'running',
    processed: priorAdded + priorExisting + priorNotFound + priorFailed,
    total: totalRequested,
    added: priorAdded,
    alreadyExisted: priorExisting,
    notFound: priorNotFound,
    failed: priorFailed,
    pendingVerification: 0,
    defaultStatus,
    statusNote: `Starting ${items.length} anime in batches of ${batchSize}...`,
    failedItems: []
  };

  let msgObj = yukiStore.messages.find((m) => m.id === msgId);
  if (!msgObj) {
    msgObj = {
      id: msgId,
      isUser: false,
      text: buildBulkProgressMessageText(bp, effectiveLang),
      emotion: 'thinking',
      expressionId: 'thinking',
      expressionUrl: resolveYukiExpressionUrl('thinking', 'thinking'),
      showExpression: false,
      inlineEmojis: {},
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null,
      bulkProgress: sanitizeBulkProgress(bp)
    };
    yukiStore.messages.push(msgObj);
  } else {
    msgObj.text = buildBulkProgressMessageText(bp, effectiveLang);
    msgObj.bulkProgress = sanitizeBulkProgress(bp);
  }

  yukiStore.bulkJob = { running: true, msgId, total: totalRequested };
  yukiStore.userPinnedBottom = true;
  syncYukiModalDom();

  const updateProgressUi = (note = '') => {
    bp.statusNote = note;
    bp.failedItems = [...failedItems, ...pendingItems].slice(0, 250);
    msgObj.text = buildBulkProgressMessageText(bp, effectiveLang);
    msgObj.bulkProgress = sanitizeBulkProgress(bp);
    syncYukiModalDom();
  };

  try {
    let anyDbError = null;
    for (let offset = 0; offset < items.length; offset += batchSize) {
      const batch = items.slice(offset, offset + batchSize);
      const batchNum = Math.floor(offset / batchSize) + 1;
      const totalBatches = Math.ceil(items.length / batchSize);
      const batchPayloadItems = batch.map((it) => ({
        raw: it.raw || it.title || (it.anime_id ? `id:${it.anime_id}` : ''),
        title: it.title || '',
        anime_id: it.anime_id || null,
        status: it.status || defaultStatus
      }));

      updateProgressUi(`Batch ${batchNum}/${totalBatches} (${batch.length} anime)...`);

      let batchRes = null;
      let lastErr = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        if (useDirectFallback) {
          updateProgressUi(`Saving batch ${batchNum}/${totalBatches} via Supabase...`);
          const directData = await processBulkBatchDirectPostgrest(batchPayloadItems, defaultStatus, knownExistingIds, mediaCache);
          batchRes = {
            ok: Boolean(directData.ok),
            status: directData.ok ? 200 : 500,
            data: directData,
            error: directData.db_error || null,
            retryAfterMs: directData.retry_after_ms || 0,
            timedOut: false
          };
          if (batchRes.ok) break;
          lastErr = batchRes.error || 'Batch failed';
          break;
        }

        if (attempt > 0) {
          // If prior attempt timed out and we have explicit IDs, verify DB first
          const explicitIds = batchPayloadItems.map((x) => Number(x.anime_id)).filter((n) => Number.isInteger(n) && n > 0);
          if (batchRes?.timedOut && explicitIds.length) {
            await verifyBulkIdsOnServer(explicitIds).catch(() => null);
          }
          const waitMs = Math.min(8000, Math.max(900 * attempt, Number(batchRes?.retryAfterMs || 0)));
          updateProgressUi(`Retrying batch ${batchNum}/${totalBatches} (attempt ${attempt + 1}/3)...`);
          await delayMs(waitMs);
        }

        batchRes = await callYukiBulkApi(
          {
            mode: 'bulk_add_batch',
            default_status: defaultStatus,
            items: batchPayloadItems,
            known_existing_ids: Array.from(knownExistingIds).slice(0, 1500),
            timezone: getBrowserTimezone()
          },
          YUKI_BULK_BATCH_TIMEOUT_MS
        );

        if (batchRes.ok && batchRes.data) break;
        const needsDirectFallback =
          batchRes.data?.code === 'EMPTY_MESSAGE' ||
          batchRes.data?.error === 'EMPTY_MESSAGE' ||
          /EMPTY_MESSAGE/i.test(String(batchRes.error || '')) ||
          batchRes.status === 404 ||
          batchRes.status === 501;
        if (needsDirectFallback) {
          // Live yuki-chat Edge Function hasn't been redeployed yet — switch cleanly to verified authenticated Supabase REST
          useDirectFallback = true;
          const directData = await processBulkBatchDirectPostgrest(batchPayloadItems, defaultStatus, knownExistingIds, mediaCache);
          batchRes = {
            ok: Boolean(directData.ok),
            status: directData.ok ? 200 : 500,
            data: directData,
            error: directData.db_error || null,
            retryAfterMs: directData.retry_after_ms || 0,
            timedOut: false
          };
          lastErr = batchRes.error || 'Batch failed';
          break;
        }
        lastErr = batchRes.error || 'Batch failed';
        // Stop retrying immediately on unauthorized/bad-request errors
        if (batchRes.status === 401 || batchRes.status === 403 || batchRes.status === 400) break;
      }

      if (batchRes?.ok && batchRes.data) {
        const d = batchRes.data;
        if (d.db_error) anyDbError = d.db_error;
        for (const a of (Array.isArray(d.added) ? d.added : [])) {
          const aid = Number(a?.anime_id);
          if (aid > 0 && !addedMap.has(aid) && !existingSet.has(aid)) {
            addedMap.set(aid, a);
            knownExistingIds.add(aid);
            bp.added++;
          } else if (aid > 0) {
            existingSet.add(aid);
            bp.alreadyExisted++;
          }
        }
        for (const e of (Array.isArray(d.already_existed) ? d.already_existed : [])) {
          const aid = Number(e?.anime_id);
          if (aid > 0) {
            existingSet.add(aid);
            knownExistingIds.add(aid);
          }
          bp.alreadyExisted++;
        }
        for (const nf of (Array.isArray(d.not_found) ? d.not_found : [])) {
          notFoundTitles.push(String(nf?.title || nf?.input || '').trim());
          bp.notFound++;
        }
        for (const fl of (Array.isArray(d.failed) ? d.failed : [])) {
          const title = String(fl?.title || fl?.input || '').trim();
          failedItems.push({ raw: fl?.input || title, title, anime_id: fl?.anime_id || null, status: defaultStatus, reason: fl?.reason || 'Failed to save' });
          failedReasons.push(`${title}: ${fl?.reason || 'Failed'}`);
          bp.failed++;
        }
        for (const pv of (Array.isArray(d.pending_verification) ? d.pending_verification : [])) {
          const title = String(pv?.title || pv?.input || '').trim();
          pendingItems.push({ raw: pv?.input || title, title, anime_id: pv?.anime_id || null, status: defaultStatus, reason: pv?.reason || 'Unverified' });
          bp.pendingVerification++;
        }
        bp.processed += batch.length;
        updateProgressUi(`Saved ${bp.added} new • ${bp.alreadyExisted} existing`);

        if (offset + batchSize < items.length) {
          const paceMs = d.rate_limited ? Math.min(4000, Number(d.retry_after_ms || 1500)) : 220;
          await delayMs(paceMs);
        }
      } else {
        // Entire batch failed — preserve all prior batches and record exact failed items for retry!
        anyDbError = anyDbError || lastErr || 'Batch request failed';
        for (const it of batchPayloadItems) {
          failedItems.push({ raw: it.raw, title: it.title || it.raw, anime_id: it.anime_id, status: it.status, reason: lastErr || 'Batch failed' });
          bp.failed++;
        }
        failedReasons.push(`Batch ${batchNum}: ${lastErr || 'Failed'}`);
        bp.processed += batch.length;
        updateProgressUi(`Batch ${batchNum} failed — continuing remaining batches...`);
        if (batchRes?.status === 401 || batchRes?.data?.code === 'EMPTY_MESSAGE') break;
      }
    }

    // MANDATORY FINAL DATABASE CROSS-VERIFICATION on every newly added ID
    const addedIds = Array.from(addedMap.keys());
    let dbWarning = '';
    if (addedIds.length > 0) {
      bp.phase = 'verifying';
      updateProgressUi(`Cross-checking ${addedIds.length} saved rows in Supabase...`);
      const finalCheck = useDirectFallback
        ? await verifyBulkIdsDirectPostgrest(addedIds)
        : await verifyBulkIdsOnServer(addedIds);
      if (!finalCheck.ok) {
        // Cannot confirm live rows — downgrade honestly to pending verification!
        for (const [aid, item] of addedMap.entries()) {
          pendingItems.push({ raw: item.input || item.title, title: item.title, anime_id: aid, status: item.status || defaultStatus, reason: finalCheck.error || 'Could not confirm in database' });
        }
        bp.pendingVerification += addedMap.size;
        bp.added = Math.max(0, bp.added - addedMap.size);
        dbWarning = 'Final database verification could not complete—please tap Retry to confirm.';
      } else {
        let missingCount = 0;
        for (const [aid, item] of addedMap.entries()) {
          if (!finalCheck.existingIds.has(aid)) {
            missingCount++;
            pendingItems.push({ raw: item.input || item.title, title: item.title, anime_id: aid, status: item.status || defaultStatus, reason: 'Missing in final database check' });
          }
        }
        if (missingCount > 0) {
          bp.added = Math.max(0, bp.added - missingCount);
          bp.pendingVerification += missingCount;
          dbWarning = `${missingCount} row(s) did not appear in the final database check and were moved to Pending verification.`;
        }
      }
    }
    if (anyDbError && !dbWarning && bp.failed > 0) {
      dbWarning = anyDbError;
    }

    bp.phase = bp.failed > 0 && bp.added === 0 && bp.alreadyExisted === 0 ? 'error' : 'done';
    bp.failedItems = [...failedItems, ...pendingItems].slice(0, 250);
    const finalText = buildBulkFinalReportText(bp, {
      inputDuplicateCount: opts.inputDuplicateCount || 0,
      notFoundTitles,
      failedSummary: failedReasons,
      dbWarning
    }, effectiveLang);

    const finalEmotion = bp.failed > 0 || bp.pendingVerification > 0 ? 'annoyed' : bp.notFound > 0 ? 'thinking' : 'celebrating';
    const picked = resolveMessageWithBucketEmojis({
      rawText: finalText,
      emotion: finalEmotion,
      userMessage: 'bulk add',
      modelSuggestedInclude: true
    });
    yukiStore.emotion = finalEmotion;
    yukiStore.expressionId = picked.expressionId;
    yukiStore.expressionUrl = picked.expressionUrl;
    msgObj.text = picked.text;
    msgObj.emotion = finalEmotion;
    msgObj.expressionId = picked.expressionId;
    msgObj.expressionUrl = picked.expressionUrl;
    msgObj.showExpression = false;
    msgObj.inlineEmojis = picked.inlineEmojis || {};
    msgObj.bulkProgress = sanitizeBulkProgress(bp);
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();

    // Refresh Library UI from the exact same public.user_anime table!
    if (bp.added > 0 || bp.alreadyExisted > 0) {
      try {
        await yukiStore.bridge?.handleYukiActionResult?.({
          clientActions: [],
          executedActions: [{ tool: 'bulk_add_anime_library', ok: true, summary: `Added ${bp.added}/${bp.total}` }],
          refreshScopes: ['library']
        });
      } catch (_) {}
    }

    return bp;
  } finally {
    yukiStore.bulkJob = null;
  }
}

async function handleYukiBulkRetryClick(msgId) {
  const msg = yukiStore.messages.find((m) => m.id === msgId);
  const retryList = msg?.bulkProgress?.failedItems || [];
  if (!retryList.length || yukiStore.bulkJob?.running) return;
  await runYukiBulkAnimeImport(retryList, {
    defaultStatus: msg.bulkProgress.defaultStatus || 'plan_to_watch',
    effectiveLang: yukiStore.settings.preferred_language
  });
}

async function runYukiBulkAnimeEdit(spec, opts = {}) {
  const effectiveLang = normalizeYukiLanguage(opts.effectiveLang || yukiStore.settings.preferred_language) || 'en';
  const session = yukiStore.bridge?.getSession?.();
  if (!session?.accessToken || !session?.userId) {
    yukiStore.messages.push({
      id: `y_bedit_auth_${Date.now()}`,
      isUser: false,
      text: buildHonestErrorDetail('UNAUTHORIZED', '', effectiveLang),
      emotion: 'annoyed',
      expressionId: 'annoyed',
      expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
      showExpression: false,
      inlineEmojis: {},
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null,
      isError: true
    });
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();
    return null;
  }
  if (spec.requiresConfirmAll && !opts.confirmed) {
    yukiStore.messages.push({
      id: `y_bedit_confirm_${Date.now()}`,
      isUser: false,
      text: `W-Whoa, hold on! That would delete your ENTIRE library! If you're really sure, say "confirm delete all anime"—or pick a specific category like "remove all dropped anime".`,
      emotion: 'surprised',
      expressionId: 'surprised',
      expressionUrl: resolveYukiExpressionUrl('surprised', 'surprised'),
      showExpression: false,
      inlineEmojis: {},
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null
    });
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();
    return { confirmedRequired: true };
  }
  if (yukiStore.bulkJob?.running) {
    yukiStore.messages.push({
      id: `y_bedit_busy_${Date.now()}`,
      isUser: false,
      text: 'H-Hold on! I am still finishing the current bulk operation—wait a second!',
      emotion: 'annoyed',
      expressionId: 'annoyed',
      expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
      showExpression: false,
      inlineEmojis: {},
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null
    });
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();
    return null;
  }

  const msgId = `y_bedit_${Date.now()}`;
  const msgObj = {
    id: msgId,
    isUser: false,
    text: 'Checking matching anime in your Supabase library...',
    emotion: 'thinking',
    expressionId: 'thinking',
    expressionUrl: resolveYukiExpressionUrl('thinking', 'thinking'),
    showExpression: false,
    inlineEmojis: {},
    spoilerWarning: false,
    spoilerRevealed: true,
    animeCards: [],
    proposedAction: null
  };
  yukiStore.messages.push(msgObj);
  yukiStore.bulkJob = { running: true, msgId, total: 0 };
  yukiStore.userPinnedBottom = true;
  syncYukiModalDom();

  const statusLabel = (st) => ({
    plan_to_watch: 'Plan to Watch',
    completed: 'Completed',
    watching: 'Watching',
    on_hold: 'On Hold',
    dropped: 'Dropped',
    favorites: 'Favorites'
  }[st] || 'library');

  try {
    const fetchRes = await yukiPostgrestFetch(`/rest/v1/user_anime?user_id=eq.${encodeURIComponent(session.userId)}&select=anime_id,status,episode_progress,total_episodes,personal_rating,is_favorite,anime(title_english,title_romaji)&order=updated_at.desc&limit=500`, { method: 'GET' });
    if (!fetchRes.ok) {
      msgObj.text = `Bulk edit failed — couldn't read your library. Reason: ${fetchRes.error || 'Database error'}`;
      msgObj.emotion = 'annoyed';
      msgObj.isError = true;
      persistChatMessages(yukiStore.messages);
      syncYukiModalDom();
      return { ok: false, matched: 0, updated: 0, removed: 0, failed: 0, error: fetchRes.error };
    }
    const allRows = Array.isArray(fetchRes.data) ? fetchRes.data : [];
    const lowerTitles = (spec.explicitTitles || []).map((t) => t.toLowerCase());
    let matched = allRows.filter((r) => {
      if (lowerTitles.length) {
        const eng = String(r.anime?.title_english || '').toLowerCase();
        const rom = String(r.anime?.title_romaji || '').toLowerCase();
        return lowerTitles.some((t) => (eng && (eng === t || eng.includes(t))) || (rom && (rom === t || rom.includes(t))));
      }
      if (spec.fromStatus === 'favorites') return r.is_favorite === true;
      if (spec.fromStatus) return normalizeBulkStatusToken(r.status) === spec.fromStatus;
      return true;
    });
    if (spec.limit) matched = matched.slice(0, spec.limit);
    if (!matched.length) {
      msgObj.text = `I checked your library, but I didn't find any matching anime in ${statusLabel(spec.fromStatus)} to edit.`;
      msgObj.emotion = 'thinking';
      persistChatMessages(yukiStore.messages);
      syncYukiModalDom();
      return { ok: true, matched: 0, updated: 0, removed: 0, failed: 0 };
    }

    const nowIso = new Date().toISOString();
    let updated = 0;
    let removed = 0;
    let failed = 0;
    const errors = [];
    for (let i = 0; i < matched.length; i += 25) {
      const chunk = matched.slice(i, i + 25);
      msgObj.text = `Bulk editing anime: ${i}/${matched.length}...`;
      syncYukiModalDom();
      const ids = chunk.map((r) => Number(r.anime_id)).filter((n) => Number.isInteger(n) && n > 0);
      if (!ids.length) continue;

      if (spec.operation === 'remove') {
        const delRes = await yukiPostgrestFetch(`/rest/v1/user_anime?user_id=eq.${encodeURIComponent(session.userId)}&anime_id=in.(${ids.join(',')})`, { method: 'DELETE' });
        if (!delRes.ok) {
          failed += ids.length;
          errors.push(delRes.error || 'Delete failed');
          continue;
        }
        const checkRes = await verifyBulkIdsDirectPostgrest(ids);
        if (!checkRes.ok) {
          failed += ids.length;
          errors.push(checkRes.error || 'Could not confirm deletion');
        } else {
          removed += Math.max(0, ids.length - checkRes.existingIds.size);
          failed += checkRes.existingIds.size;
        }
      } else if (spec.operation === 'update_status' && spec.toStatus === 'completed') {
        for (const row of chunk) {
          const aid = Number(row.anime_id);
          const tot = typeof row.total_episodes === 'number' && row.total_episodes > 0 ? row.total_episodes : null;
          const patch = { status: 'completed', updated_at: nowIso };
          if (tot !== null) patch.episode_progress = tot;
          const pRes = await yukiPostgrestFetch(`/rest/v1/user_anime?user_id=eq.${encodeURIComponent(session.userId)}&anime_id=eq.${aid}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
          if (pRes.ok) updated++;
          else { failed++; if (errors.length < 4) errors.push(pRes.error || 'Update failed'); }
        }
      } else {
        const patch = { updated_at: nowIso };
        if (spec.operation === 'update_status') patch.status = spec.toStatus;
        if (spec.operation === 'set_favorite') patch.is_favorite = spec.isFavorite === true;
        if (spec.operation === 'set_rating') patch.personal_rating = spec.rating;
        if (spec.operation === 'clear_rating') patch.personal_rating = null;
        const pRes = await yukiPostgrestFetch(`/rest/v1/user_anime?user_id=eq.${encodeURIComponent(session.userId)}&anime_id=in.(${ids.join(',')})`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
        if (pRes.ok) updated += ids.length;
        else { failed += ids.length; errors.push(pRes.error || 'Update failed'); }
      }
    }

    const errNote = Array.from(new Set(errors)).slice(0, 3).join('; ');
    if (errNote && updated === 0 && removed === 0) {
      msgObj.text = `Bulk edit failed — nothing was changed in your library. Reason: ${errNote}`;
      msgObj.emotion = 'annoyed';
    } else if (spec.operation === 'remove') {
      msgObj.text = [
        `Done! Removed ${removed}/${matched.length} anime from your library (verified in Supabase).`,
        `- Verified removed: ${removed}`,
        `- Failed: ${failed}`,
        errNote ? `Note: ${errNote}` : ''
      ].filter(Boolean).join('\n');
      msgObj.emotion = failed > 0 ? 'annoyed' : 'celebrating';
    } else {
      const detail = spec.operation === 'update_status' ? `to ${statusLabel(spec.toStatus)}`
        : spec.operation === 'set_favorite' ? (spec.isFavorite ? 'as Favorites' : 'unfavorited')
        : spec.operation === 'set_rating' ? `to ${spec.rating}/5 stars`
        : '(ratings cleared)';
      msgObj.text = [
        `Done! Updated ${updated}/${matched.length} anime ${detail} (verified in Supabase). It's not like I enjoy organizing your shelf or anything!`,
        `- Verified updated: ${updated}`,
        `- Failed: ${failed}`,
        errNote ? `Note: ${errNote}` : ''
      ].filter(Boolean).join('\n');
      msgObj.emotion = failed > 0 ? 'annoyed' : 'celebrating';
    }
    msgObj.expressionId = msgObj.emotion;
    msgObj.expressionUrl = resolveYukiExpressionUrl(msgObj.emotion, msgObj.emotion);
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();

    if (updated > 0 || removed > 0) {
      try {
        await yukiStore.bridge?.handleYukiActionResult?.({
          clientActions: [],
          executedActions: [{ tool: 'bulk_edit_anime_library', ok: failed === 0, summary: `${spec.operation}: ${updated || removed}/${matched.length}` }],
          refreshScopes: ['library']
        });
      } catch (_) {}
    }
    return { ok: failed === 0, matched: matched.length, updated, removed, failed, error: errNote };
  } finally {
    yukiStore.bulkJob = null;
  }
}

function parseBulkEditAnimeRequest(rawText) {
  const text = String(rawText || '').trim();
  if (!text || text.length > 4000) return null;
  if (/\b(?:how\s+do\s+i|how\s+to|why\s+can'?t|why\s+cannot|cannot\s+edit|not\s+working|no\s+tool|don'?t\s+(?:edit|remove|delete|move)|do\s+not\s+(?:edit|remove|delete|move))\b/i.test(text)) {
    return null;
  }
  const lower = text.toLowerCase();
  const hasBulkScope = /\b(?:all|every|bulk|mass|entire\s+library|everything|whole\s+library)\b/.test(lower) ||
    /\b\d{1,3}\s+(?:[a-z\s-]{0,24}\s+)?anime\b/.test(lower) ||
    (text.includes(',') && text.split(',').length >= 2);
  if (!hasBulkScope) return null;

  const limitMatch = lower.match(/\b(?:first|top|last)?\s*(\d{1,3})\s+(?:[a-z\s-]{0,24}\s+)?anime\b/);
  const limit = limitMatch ? Math.max(1, Math.min(500, Number(limitMatch[1]))) : null;

  const isStatusVerb = /\b(?:move|change|set|update|mark|bulk[\s-]*edit|edit|switch|convert)\b/.test(lower);
  const hasRatingWord = /\b(?:rating|ratings|score|scores)\b/.test(lower);
  const isRemoveVerb = /\b(?:remove|delete|clear|wipe|purge)\b/.test(lower) && !hasRatingWord;
  const isClearRating = /\b(?:clear|remove|delete|reset)\b/.test(lower) && hasRatingWord;
  const isUnfav = /\bunfav(?:ou?rite)?\b/.test(lower);
  const isFav = !isUnfav && /\b(?:fav(?:ou?rite)?|heart)\b/.test(lower) && /\b(?:all|every|bulk|mark|set|add|make)\b/.test(lower);
  const ratingMatch = lower.match(/\b(?:rate|rating|score)\b[^\d]{0,24}(\d+(?:\.\d+)?)(?:\s*\/\s*(5|10)|\s*stars?)?/);

  const splitTo = lower.split(/\s+(?:to|as|into)\s+/i);
  const fromPart = splitTo[0] || lower;
  const toPart = splitTo.length >= 2 ? splitTo.slice(1).join(' ') : '';
  const extractEditStatus = (s) => {
    const t = String(s || '').toLowerCase();
    if (/\b(?:plan(?:ned)?\s+to\s+watch|ptw|watchlist|watch\s+later)\b/.test(t)) return 'plan_to_watch';
    if (/\b(?:completed|finished|watched|done)\b/.test(t)) return 'completed';
    if (/\b(?:watching|currently\s+watching)\b/.test(t)) return 'watching';
    if (/\b(?:on[\s-]*hold|paused)\b/.test(t)) return 'on_hold';
    if (/\b(?:dropped)\b/.test(t)) return 'dropped';
    return null;
  };
  const fromStatus = (/\bfav(?:ou?rite)?s?\b/.test(fromPart) && !isFav && !isUnfav)
    ? 'favorites'
    : (extractEditStatus(fromPart) || (splitTo.length < 2 ? extractEditStatus(lower) : null));
  const toStatus = toPart ? extractEditStatus(toPart) : null;

  const explicitTitles = (text.includes(',') || text.includes('\n'))
    ? Array.from(new Set(
        text.split(/[,\n]/).map((s) =>
          s.trim()
            .replace(/^(?:please\s+)?(?:remove|delete|move|change|mark|update|edit|fav(?:ou?rite)?|unfav(?:ou?rite)?|rate)\s+(?:my\s+)?/i, '')
            .replace(/\s+(?:from|to|as|into)\s+(?:my\s+)?(?:library|plan(?:ned)?\s+to\s+watch|ptw|watchlist|completed|watching|on[\s-]*hold|dropped).*$/i, '')
            .replace(/^(?:\d+[.)]|[-*•])\s*/, '')
            .trim()
        ).filter((s) => s.length >= 2 && s.length <= 120 && !/^(?:all|my|anime|animes|shows?|library|favorites?)$/i.test(s))
      ))
    : [];

  if (isClearRating) return { operation: 'clear_rating', fromStatus, explicitTitles, limit, requiresConfirmAll: false };
  if (isRemoveVerb) {
    const safeFilter = Boolean(fromStatus || explicitTitles.length || limit);
    return { operation: 'remove', fromStatus, explicitTitles, limit, requiresConfirmAll: !safeFilter };
  }
  if (ratingMatch) {
    const rawNum = Number(ratingMatch[1]);
    if (!Number.isFinite(rawNum)) return null;
    const stars = (ratingMatch[2] === '10' || rawNum > 5) ? rawNum / 2 : rawNum;
    return { operation: 'set_rating', fromStatus, rating: Math.max(0.1, Math.min(5, Math.round(stars * 10) / 10)), explicitTitles, limit, requiresConfirmAll: false };
  }
  if (isUnfav) return { operation: 'set_favorite', fromStatus, isFavorite: false, explicitTitles, limit, requiresConfirmAll: false };
  if (isFav) return { operation: 'set_favorite', fromStatus, isFavorite: true, explicitTitles, limit, requiresConfirmAll: false };
  if (isStatusVerb && toStatus) return { operation: 'update_status', fromStatus, toStatus, explicitTitles, limit, requiresConfirmAll: false };
  return null;
}

async function sendYukiChatMessage(rawText) {
  registerNetworkListeners();
  const clean = String(rawText || '').trim();
  if (!clean || yukiStore.isSending || !yukiStore.settings.enabled) return;

  const nowMs = Date.now();
  if (yukiStore.lastSentText && clean.toLowerCase() === yukiStore.lastSentText.toLowerCase() && nowMs - yukiStore.lastSentAt < 1200) {
    return;
  }
  yukiStore.lastSentText = clean;
  yukiStore.lastSentAt = nowMs;
  clearYukiDiscordInviteTimer();

  const bridge = yukiStore.bridge;
  let session = bridge?.getSession?.();
  syncYukiUserIsolation();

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

  if (await handleYukiDiscordChatInput(clean)) {
    return;
  }

  let effectiveLang = currentLang;
  if (!effectiveLang) {
    effectiveLang = detectLanguageFromText(clean);
    updateYukiSettings({ preferred_language: effectiveLang });
  }

  // Direct deterministic bulk anime import (supports 100-500+ entries with zero Gemini truncation)
  const bulkParsed = parseBulkAddAnimeRequest(clean);
  if (bulkParsed?.isBulk) {
    if (!isBrowserOnline()) {
      yukiStore.connectionState = 'offline';
      yukiStore.messages.push({
        id: `y_bulk_off_${Date.now()}`,
        isUser: false,
        text: "Looks like you're offline—I can't verify and save a bulk list to Supabase without internet.",
        emotion: 'annoyed',
        expressionId: 'annoyed',
        expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
        showExpression: false,
        inlineEmojis: {},
        spoilerWarning: false,
        spoilerRevealed: true,
        animeCards: [],
        proposedAction: null,
        isLimitedOffline: true
      });
      persistChatMessages(yukiStore.messages);
      syncYukiModalDom();
      return;
    }
    if (!session?.accessToken || !bridge?.getBaseUrl?.()) {
      yukiStore.messages.push({
        id: `y_bulk_auth_${Date.now()}`,
        isUser: false,
        text: buildHonestErrorDetail('UNAUTHORIZED', '', effectiveLang),
        emotion: 'annoyed',
        expressionId: 'annoyed',
        expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
        showExpression: false,
        inlineEmojis: {},
        spoilerWarning: false,
        spoilerRevealed: true,
        animeCards: [],
        proposedAction: null,
        isError: true
      });
      persistChatMessages(yukiStore.messages);
      syncYukiModalDom();
      return;
    }
    await runYukiBulkAnimeImport(bulkParsed.items, {
      defaultStatus: bulkParsed.defaultStatus,
      inputDuplicateCount: bulkParsed.inputDuplicateCount,
      effectiveLang
    });
    return;
  }

  // Count-based / discovery bulk add (e.g. "add 100 anime", "add bulk amount of anime", "add 50 top action anime")
  const discoverBulk = parseBulkDiscoverAnimeRequest(clean);
  if (discoverBulk?.isDiscoverBulk) {
    if (!isBrowserOnline()) {
      yukiStore.connectionState = 'offline';
      yukiStore.messages.push({
        id: `y_dbulk_off_${Date.now()}`,
        isUser: false,
        text: "Looks like you're offline—I can't fetch and save a bulk list to Supabase without internet.",
        emotion: 'annoyed',
        expressionId: 'annoyed',
        expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
        showExpression: false,
        inlineEmojis: {},
        spoilerWarning: false,
        spoilerRevealed: true,
        animeCards: [],
        proposedAction: null,
        isLimitedOffline: true
      });
      persistChatMessages(yukiStore.messages);
      syncYukiModalDom();
      return;
    }
    if (!session?.accessToken || !bridge?.getBaseUrl?.()) {
      yukiStore.messages.push({
        id: `y_dbulk_auth_${Date.now()}`,
        isUser: false,
        text: buildHonestErrorDetail('UNAUTHORIZED', '', effectiveLang),
        emotion: 'annoyed',
        expressionId: 'annoyed',
        expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
        showExpression: false,
        inlineEmojis: {},
        spoilerWarning: false,
        spoilerRevealed: true,
        animeCards: [],
        proposedAction: null,
        isError: true
      });
      persistChatMessages(yukiStore.messages);
      syncYukiModalDom();
      return;
    }

    const existingIds = new Set();
    for (const v of (bridge?.getVault?.() || [])) {
      const id = Number(v?.animeId);
      if (Number.isInteger(id) && id > 0) existingIds.add(id);
    }

    const fetchMsgId = `y_bulk_${Date.now()}`;
    const capNote = discoverBulk.cappedFrom > discoverBulk.count
      ? ` (capped from ${discoverBulk.cappedFrom} to ${discoverBulk.count} per import)`
      : '';
    const fetchMsg = {
      id: fetchMsgId,
      isUser: false,
      text: `H-Hold on! Fetching ${discoverBulk.count} ${discoverBulk.label}${capNote} from AniList before adding them in verified batches...`,
      emotion: 'thinking',
      expressionId: 'thinking',
      expressionUrl: resolveYukiExpressionUrl('thinking', 'thinking'),
      showExpression: false,
      inlineEmojis: {},
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null,
      bulkProgress: sanitizeBulkProgress({
        phase: 'running',
        processed: 0,
        total: discoverBulk.count,
        added: 0,
        alreadyExisted: 0,
        notFound: 0,
        failed: 0,
        pendingVerification: 0,
        defaultStatus: discoverBulk.defaultStatus,
        statusNote: `Fetching ${discoverBulk.label} from AniList...`,
        failedItems: []
      })
    };
    yukiStore.messages.push(fetchMsg);
    yukiStore.userPinnedBottom = true;
    syncYukiModalDom();

    const fetched = await fetchBulkAnimeFromAniList(discoverBulk, existingIds, (got, total, note) => {
      fetchMsg.bulkProgress = sanitizeBulkProgress({
        ...fetchMsg.bulkProgress,
        total,
        statusNote: `${note} (${got}/${total} found)`
      });
      syncYukiModalDom();
    });

    if (!fetched.ok || !fetched.items.length) {
      fetchMsg.text = `Couldn't fetch anime from AniList right now: ${fetched.error || 'No new anime found.'}`;
      fetchMsg.emotion = 'annoyed';
      fetchMsg.expressionId = 'annoyed';
      fetchMsg.expressionUrl = resolveYukiExpressionUrl('annoyed', 'annoyed');
      fetchMsg.bulkProgress = null;
      fetchMsg.isError = true;
      persistChatMessages(yukiStore.messages);
      syncYukiModalDom();
      return;
    }

    await runYukiBulkAnimeImport(fetched.items, {
      defaultStatus: discoverBulk.defaultStatus,
      totalRequested: fetched.items.length,
      targetMessageId: fetchMsgId,
      mediaCache: fetched.mediaCache,
      effectiveLang
    });
    return;
  }

  // Verified bulk edit / move / favorite / rate / remove commands (works even before redeploying yuki-chat)
  const bulkEditSpec = parseBulkEditAnimeRequest(clean);
  if (bulkEditSpec) {
    await runYukiBulkAnimeEdit(bulkEditSpec, {
      effectiveLang,
      confirmed: /\bconfirm\b/i.test(clean)
    });
    return;
  }

  // True Offline Mode: zero fake AI typing indicator; clearly badged Limited Offline Mode
  if (!isBrowserOnline()) {
    yukiStore.connectionState = 'offline';
    yukiStore.lastConnectionIssue = 'offline';
    const vault = bridge?.getVault?.() || [];
    const commReviews = bridge?.getCommunityReviews?.() || [];
    const mathAnswer = clean.length <= 64 ? tryEvaluateSimpleArithmetic(clean) : null;
    const cachedLookup = lookupCachedAnimeInfo(clean, vault, commReviews, effectiveLang);
    const offlineNotice = cachedLookup
      ? cachedLookup.text
      : mathAnswer !== null
      ? `${mathAnswer} (checked locally while offline).`
      : normalizeYukiLanguage(effectiveLang) === 'hinglish'
      ? 'Abhi internet nahi hai—offline mein sirf tumhari saved library dekh sakti hoon.'
      : "Looks like you're offline right now—I can only check your saved library until you're back online.";

    const resolvedOffline = resolveMessageWithBucketEmojis({
      rawText: offlineNotice,
      emotion: cachedLookup?.emotion || 'thinking',
      userMessage: clean,
      modelSuggestedInclude: true
    });
    yukiStore.emotion = cachedLookup?.emotion || 'thinking';
    yukiStore.expressionId = resolvedOffline.expressionId;
    yukiStore.expressionUrl = resolvedOffline.expressionUrl;
    yukiStore.messages.push({
      id: `y_off_${Date.now()}`,
      isUser: false,
      text: resolvedOffline.text,
      emotion: yukiStore.emotion,
      expressionId: resolvedOffline.expressionId,
      expressionUrl: resolvedOffline.expressionUrl,
      showExpression: resolvedOffline.showExpression,
      inlineEmojis: resolvedOffline.inlineEmojis,
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null,
      isLimitedOffline: true
    });
    if (yukiStore.messages.length > YUKI_MAX_PERSISTED_MESSAGES) {
      yukiStore.messages = yukiStore.messages.slice(-YUKI_MAX_PERSISTED_MESSAGES);
    }
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();
    return;
  }

  // Require authenticated session for per-user memory & Edge Function
  if (!session?.accessToken || !bridge?.getBaseUrl?.()) {
    const authErrText = buildHonestErrorDetail('UNAUTHORIZED', '', effectiveLang);
    yukiStore.connectionState = 'degraded';
    yukiStore.lastConnectionIssue = 'api_error';
    yukiStore.messages.push({
      id: `y_err_${Date.now()}`,
      isUser: false,
      text: authErrText,
      emotion: 'annoyed',
      expressionId: 'annoyed',
      expressionUrl: resolveYukiExpressionUrl('annoyed', 'annoyed'),
      showExpression: false,
      inlineEmojis: {},
      spoilerWarning: false,
      spoilerRevealed: true,
      animeCards: [],
      proposedAction: null,
      isError: true,
      errorCode: 'UNAUTHORIZED',
      retryQuery: clean
    });
    persistChatMessages(yukiStore.messages);
    syncYukiModalDom();
    return;
  }

  const mySeq = ++yukiStore.requestSeq;
  yukiStore.isSending = true;
  syncYukiModalDom();

  const conversationHistoryPayload = yukiStore.messages
    .slice(0, -1)
    .filter((m) => m?.text && !m.isError && !m.isLimitedOffline && m.id !== 'yuki_welcome' && !m.id?.startsWith('yuki_fresh_'))
    .slice(-16)
    .map((m) => ({
      role: m.isUser ? 'user' : 'model',
      text: stripInlineEmojiTokens(m.text),
      emotion: m.isUser ? undefined : m.emotion,
      expression: m.isUser ? undefined : m.expressionId
    }));

  try {
    let replyObj = null;
    let errorInfo = null;

    const userTz = getBrowserTimezone();
    const edgePayloadObj = {
      mode: 'chat',
      message: clean.slice(0, YUKI_MAX_INPUT_LENGTH),
      local_hour: new Date().getHours(),
      timezone: userTz,
      preferred_language: effectiveLang,
      conversation_history: conversationHistoryPayload,
      recent_expressions: yukiStore.recentExprIds
    };

    const tryDirectProxyFallback = async () => {
      if (!isBrowserOnline()) {
        return null;
      }
      const catalogHint = getUsableCatalog()
        .slice(0, 24)
        .map((e) => `${e.id}(${e.category})`)
        .join(', ');
      const fallbackVault = (bridge?.getVault?.() || [])
        .slice()
        .sort((a, b) => (Date.parse(b?.dateAdded || '') || 0) - (Date.parse(a?.dateAdded || '') || 0))
        .slice(0, 40)
        .map((v) => {
          const addedStr = formatLibraryTimestamp(v?.dateAdded, userTz);
          const ep = `${v?.watchedEpisodes || 0}/${v?.totalEpisodes || '?'}`;
          return `${v?.title || `Anime #${v?.animeId}`} [${v?.status || 'saved'}, ep ${ep}${addedStr ? `, added ${addedStr}` : ''}]`;
        })
        .join(' | ');
      const fallbackContents = buildNormalizedGeminiContents(yukiStore.messages, clean);
      const sysPrompt = [
        'You are Yuki, the tsundere-inspired, witty, sharp, genuinely warm companion inside Anime Universe.',
        'NEVER mention "Gemini", "AI", "chatbot", "language model", or "bot". Stay naturally in character as Yuki.',
        buildYukiLanguageInstruction(effectiveLang),
        `CURRENT_TIME: ${formatLibraryTimestamp(new Date().toISOString(), userTz)} (${userTz}).`,
        fallbackVault ? `USER_LIBRARY (newest added first, local date/time): ${fallbackVault}` : '',
        catalogHint
          ? `Use custom emojis in ~80% of replies by placing 1 [[emoji:<exact_id>]] from: ${catalogHint}`
          : 'Use fitting expressive emojis in ~80% of replies.',
        'Keep replies concise, natural, and conversational.'
      ].filter(Boolean).join('\n');

      for (let pAttempt = 0; pAttempt < 2; pAttempt++) {
        try {
          const fallbackRes = await callGeminiFallbackEndpoints(
            {
              model: 'gemini-3.5-flash-lite',
              systemInstruction: sysPrompt,
              contents: fallbackContents,
              generationConfig: { temperature: 0.78, topP: 0.92, maxOutputTokens: 768 }
            },
            YUKI_PROXY_TIMEOUT_MS
          );
          const fallbackData = fallbackRes?.data || null;
          const fallbackText = String(fallbackData?.text || '').trim();
          if (fallbackRes.ok && fallbackText) {
            const inferredEmotion = inferEmotionFromReplyText(fallbackText, 'smug');
            const resolved = resolveMessageWithBucketEmojis({
              rawText: fallbackText,
              emotion: inferredEmotion,
              userMessage: clean,
              preferredExpressionId: null,
              serverResolvedUrl: null,
              serverInlineEmojis: null,
              modelSuggestedInclude: null,
              modelSuggestedMode: null
            });
            if (resolved.expressionId) recordPickedExpression(resolved.expressionId);
            return {
              text: resolved.text,
              emotion: inferredEmotion,
              expressionId: resolved.expressionId,
              expressionUrl: resolved.expressionUrl,
              showExpression: resolved.showExpression,
              inlineEmojis: resolved.inlineEmojis,
              spoilerWarning: false,
              animeCards: [],
              proposedAction: null,
              memoryUpdated: false,
              isLiveResponse: true
            };
          }
        } catch (_) {
          // Auto-retry next attempt silently
        }
        if (pAttempt === 0 && isBrowserOnline()) {
          await delayMs(YUKI_RETRY_BACKOFF_MS);
        }
      }
      return null;
    };

    // Automatic silent retry (up to 3 attempts, plus silent 401 token refresh) — never ask the user to manually retry
    let refreshedAuthOnce = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await invokeYukiChatEdge(bridge, edgePayloadObj, session);
        const data = res?.data || null;
        if (res.ok && data?.ok && data.message) {
          const emotion = normalizeEmotion(data.emotion);
          const serverUrl = data.expression_url && !yukiStore.brokenExprUrls.has(data.expression_url) ? data.expression_url : null;
          const serverShowFlag = typeof data.show_expression === 'boolean' ? data.show_expression : null;
          const rawMode = String(data.emoji_mode || '').toLowerCase();
          const serverMode = ['inline', 'sticker', 'none'].includes(rawMode) ? rawMode : null;
          const serverInlineObj = data.inline_emojis && typeof data.inline_emojis === 'object' ? data.inline_emojis : null;
          const serverHasInline = Boolean(serverInlineObj && Object.keys(serverInlineObj).length > 0);
          // CRITICAL FIX: server sets show_expression=false for inline mode — do NOT treat that as "disable emojis"!
          const effectiveModelInclude =
            serverMode === 'inline' || serverMode === 'sticker' || serverHasInline || serverShowFlag === true
              ? true
              : null;
          const resolved = resolveMessageWithBucketEmojis({
            rawText: data.message,
            emotion,
            userMessage: clean,
            preferredExpressionId: data.expression || null,
            serverResolvedUrl: serverUrl,
            serverInlineEmojis: serverInlineObj,
            modelSuggestedInclude: effectiveModelInclude,
            modelSuggestedMode: serverMode === 'none' ? null : serverMode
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
            executedActions: Array.isArray(data.executed_actions) ? data.executed_actions : [],
            clientActions: Array.isArray(data.client_actions) ? data.client_actions : [],
            refreshScopes: Array.isArray(data.refresh_scopes) ? data.refresh_scopes : [],
            memoryUpdated: Boolean(data.memory_updated),
            isLiveResponse: true
          };
          break;
        }

        const code = String(data?.code || (res.status === 429 ? 'RATE_LIMITED' : res.status === 401 ? 'UNAUTHORIZED' : res.status === 504 ? 'TIMEOUT' : 'UPSTREAM_ERROR'));
        console.warn('[Yuki] yuki-chat failed:', res.status, code, data?.error || '');

        if (res.status === 401 && !refreshedAuthOnce && typeof bridge?.refreshSession === 'function') {
          refreshedAuthOnce = true;
          try {
            await bridge.refreshSession();
          } catch (_) {}
          const refreshed = bridge?.getSession?.();
          if (refreshed?.accessToken) {
            session = refreshed;
            continue;
          }
        }

        const issue = classifyConnectionFailure(null, res);
        errorInfo = {
          code,
          issue,
          message: buildHonestErrorDetail(code, String(data?.error || ''), effectiveLang)
        };

        if (res.status === 401 || code === 'UNAUTHORIZED' || code === 'YUKI_DISABLED') {
          break;
        }

        // Automatically retry silently on timeout/5xx/429/invalid output
        if (attempt < 2 && isBrowserOnline()) {
          await delayMs(YUKI_RETRY_BACKOFF_MS * (attempt + 1));
          continue;
        }
        break;
      } catch (err) {
        const issue = classifyConnectionFailure(err, null);
        console.warn('[Yuki] yuki-chat network/timeout:', issue, err?.message || err);
        const code = issue === 'offline' ? 'OFFLINE' : issue === 'timeout' ? 'TIMEOUT' : 'NETWORK_ERROR';
        errorInfo = {
          code,
          issue,
          message: issue === 'offline'
            ? (normalizeYukiLanguage(effectiveLang) === 'hinglish'
                ? 'Connection beech mein chala gaya—wapas online aate hi baat karte hain.'
                : 'Connection dropped for a second—once you are back online, let us keep going.')
            : buildHonestErrorDetail(code, '', effectiveLang)
        };
        if (issue !== 'offline' && attempt < 2 && isBrowserOnline()) {
          await delayMs(YUKI_RETRY_BACKOFF_MS * (attempt + 1));
          continue;
        }
        break;
      }
    }

    // If Supabase Edge Function still couldn't reply, automatically fetch from /api/gemini silently!
    if (!replyObj && errorInfo?.code !== 'UNAUTHORIZED' && errorInfo?.code !== 'YUKI_DISABLED' && isBrowserOnline()) {
      replyObj = await tryDirectProxyFallback();
    }

    if (mySeq !== yukiStore.requestSeq) return;

    if (replyObj) {
      yukiStore.connectionState = 'online';
      yukiStore.lastConnectionIssue = 'none';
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
      if (Array.isArray(replyObj.clientActions) && replyObj.clientActions.length) {
        for (const ca of replyObj.clientActions) {
          if (ca?.type === 'update_settings' && ca.payload) {
            let localYukiChanged = false;
            if (typeof ca.payload.yuki_language === 'string' && ca.payload.yuki_language.trim()) {
              yukiStore.settings.preferred_language = normalizeYukiLanguage(ca.payload.yuki_language);
              localYukiChanged = true;
            }
            if (typeof ca.payload.yuki_animate_expressions === 'boolean') {
              yukiStore.settings.animate_expressions = ca.payload.yuki_animate_expressions;
              localYukiChanged = true;
            }
            if (typeof ca.payload.yuki_personality_intensity === 'string') {
              yukiStore.settings.personality_intensity = ca.payload.yuki_personality_intensity;
              localYukiChanged = true;
            }
            if (localYukiChanged) writeLocalSettings(yukiStore.settings);
          }
        }
      }
      if (
        (Array.isArray(replyObj.clientActions) && replyObj.clientActions.length) ||
        (Array.isArray(replyObj.refreshScopes) && replyObj.refreshScopes.length)
      ) {
        try {
          yukiStore.bridge?.handleYukiActionResult?.({
            clientActions: replyObj.clientActions || [],
            executedActions: replyObj.executedActions || [],
            refreshScopes: replyObj.refreshScopes || []
          });
        } catch (_) {}
      }
      // Automatically continue any server-split bulk add handoff without asking the user!
      const contAct = Array.isArray(replyObj.clientActions)
        ? replyObj.clientActions.find((ca) => ca?.type === 'continue_bulk_add' && ca?.payload?.pending_json)
        : null;
      if (contAct) {
        try {
          const pendingList = JSON.parse(String(contAct.payload.pending_json || '[]'));
          if (Array.isArray(pendingList) && pendingList.length) {
            setTimeout(() => {
              runYukiBulkAnimeImport(pendingList, {
                defaultStatus: contAct.payload.default_status || 'plan_to_watch',
                totalRequested: Number(contAct.payload.total_requested) || pendingList.length,
                priorCounts: {
                  added: Number(contAct.payload.prior_added) || 0,
                  alreadyExisted: Number(contAct.payload.prior_existing) || 0,
                  notFound: Number(contAct.payload.prior_not_found) || 0,
                  failed: Number(contAct.payload.prior_failed) || 0
                },
                effectiveLang
              });
            }, 150);
          }
        } catch (_) {}
      }
      // If Discord isn't linked yet, show the existing inline Connect / Not Now popup and resume after linking!
      const promptDiscordAct = Array.isArray(replyObj.clientActions)
        ? replyObj.clientActions.find((ca) => ca?.type === 'prompt_discord_connect')
        : null;
      if (promptDiscordAct) {
        yukiStore.pendingDiscordRequest = clean;
        const alreadyHasPendingInvite = yukiStore.messages.some((m) => m.discordInvite && m.discordInvite.state === 'pending');
        if (!alreadyHasPendingInvite) {
          pushYukiDiscordBotMessage({
            idPrefix: 'yuki_disc_prompt',
            text: "Connect your Discord account below and I'll finish sending that right away—no pressure if you'd rather not!",
            emotion: 'tsundere',
            discordInvite: { state: 'pending' }
          });
        }
      }
      if (replyObj.memoryUpdated) {
        refreshYukiMemoryFromServer();
      }
    } else {
      const issue = errorInfo?.issue || 'api_error';
      yukiStore.lastConnectionIssue = issue;
      yukiStore.connectionState = issue === 'offline' ? 'offline' : 'online';
      const fallbackMsgText = errorInfo?.message || buildHonestErrorDetail('UPSTREAM_ERROR', '', effectiveLang);
      const resolvedFallback = resolveMessageWithBucketEmojis({
        rawText: fallbackMsgText,
        emotion: 'tsundere',
        userMessage: clean,
        modelSuggestedInclude: true
      });
      yukiStore.messages.push({
        id: `y_msg_${Date.now()}`,
        isUser: false,
        text: resolvedFallback.text,
        emotion: 'tsundere',
        expressionId: resolvedFallback.expressionId,
        expressionUrl: resolvedFallback.expressionUrl,
        showExpression: resolvedFallback.showExpression,
        inlineEmojis: resolvedFallback.inlineEmojis,
        spoilerWarning: false,
        spoilerRevealed: true,
        animeCards: [],
        proposedAction: null,
        isLimitedOffline: errorInfo?.code === 'OFFLINE'
      });
    }

    if (yukiStore.messages.length > YUKI_MAX_PERSISTED_MESSAGES) {
      yukiStore.messages = yukiStore.messages.slice(-YUKI_MAX_PERSISTED_MESSAGES);
    }
    persistChatMessages(yukiStore.messages);
  } finally {
    if (mySeq === yukiStore.requestSeq) {
      yukiStore.isSending = false;
      syncYukiModalDom();
    }
  }
}

// ============================================================================
// UI RENDERERS: Community Floating Orb, Proactive Banner, Settings, Chat Sheet
// ============================================================================

function getSleepyOrbUrl() {
  return resolveYukiExpressionUrl(null, 'sleepy');
}

function updateCommunityFabImage() {
  if (typeof document === 'undefined') return;
  const sleepyUrl = getSleepyOrbUrl();
  ['yuki-community-fab-img', 'yuki-community-inline-img'].forEach((id) => {
    const img = document.getElementById(id);
    if (img && !img.dataset.waking) {
      img.src = sleepyUrl;
    }
  });
}

export function renderYukiInlineTriggerHtml() {
  if (!yukiStore.settings.enabled) return '';
  const sleepyUrl = getSleepyOrbUrl();
  const isOffline = !isBrowserOnline() || yukiStore.connectionState === 'offline';
  const dotClass = isOffline
    ? 'yuki-online-dot is-offline'
    : yukiStore.connectionState === 'reconnecting'
    ? 'yuki-online-dot is-reconnecting'
    : 'yuki-online-dot';
  return `
    <button
      type="button"
      id="btn-yuki-community-inline"
      class="community-yuki-inline-btn"
      aria-label="Chat with Yuki"
      title="Talk to Yuki"
    >
      <span class="community-yuki-inline-avatar" aria-hidden="true">
        <img
          id="yuki-community-inline-img"
          src="${escapeHtml(sleepyUrl)}"
          alt=""
          draggable="false"
          data-yuki-fallback="${FALLBACK_ASSETS.sleepy}"
          onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src=this.dataset.yukiFallback;}"
        />
      </span>
      <span class="community-yuki-inline-label">YUKI</span>
      <span class="${dotClass}" aria-hidden="true"></span>
    </button>
  `;
}

export function renderYukiCommunityFabHtml() {
  // Removed duplicate floating Yuki button in Community — only the top header Yuki button is shown.
  return '';
}

export function bindYukiCommunityFab() {
  const triggerOpen = (btn, imgId) => {
    const img = document.getElementById(imgId);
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

  const fab = document.getElementById('btn-yuki-community-fab');
  if (fab) {
    fab.onclick = () => triggerOpen(fab, 'yuki-community-fab-img');
  }

  const inlineBtn = document.getElementById('btn-yuki-community-inline');
  if (inlineBtn) {
    inlineBtn.onclick = () => triggerOpen(inlineBtn, 'yuki-community-inline-img');
  }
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

const YUKI_MEMORY_SECTION_LABELS = [
  { key: 'likes', label: 'Likes & Favorites' },
  { key: 'dislikes', label: 'Dislikes' },
  { key: 'interests', label: 'Interests' },
  { key: 'goals', label: 'Goals' },
  { key: 'ongoing_projects', label: 'Ongoing Projects' },
  { key: 'social_context', label: 'Social Context' },
  { key: 'important_memories', label: 'Important Memories' },
  { key: 'behavioural_observations', label: 'Observations' },
  { key: 'temporary_context', label: 'Temporary Context' }
];

function renderYukiMemoryItemsHtml() {
  const mem = normalizeStructuredMemory(yukiStore.memory);
  const parts = [];

  for (const [k, v] of Object.entries(mem.profile || {})) {
    if (!v) continue;
    parts.push(`
      <div class="yuki-memory-row">
        <span class="yuki-memory-tag">${escapeHtml(k.replace(/_/g, ' '))}</span>
        <span class="yuki-memory-val">${escapeHtml(v)}</span>
        <button type="button" class="yuki-memory-mini-btn" data-yuki-mem-edit-map="profile:${escapeHtml(k)}" title="Edit">✎</button>
        <button type="button" class="yuki-memory-mini-btn is-del" data-yuki-mem-del-map="profile:${escapeHtml(k)}" title="Delete">✕</button>
      </div>`);
  }
  for (const [k, v] of Object.entries(mem.communication_preferences || {})) {
    if (!v) continue;
    parts.push(`
      <div class="yuki-memory-row">
        <span class="yuki-memory-tag">style: ${escapeHtml(k.replace(/_/g, ' '))}</span>
        <span class="yuki-memory-val">${escapeHtml(v)}</span>
        <button type="button" class="yuki-memory-mini-btn" data-yuki-mem-edit-map="communication_preferences:${escapeHtml(k)}" title="Edit">✎</button>
        <button type="button" class="yuki-memory-mini-btn is-del" data-yuki-mem-del-map="communication_preferences:${escapeHtml(k)}" title="Delete">✕</button>
      </div>`);
  }
  for (const sec of YUKI_MEMORY_SECTION_LABELS) {
    const items = mem[sec.key] || [];
    items.forEach((item, idx) => {
      const val = typeof item === 'string' ? item : item?.value || '';
      if (!val) return;
      const confBadge = item?.confidence === 'tentative' ? ' <span class="yuki-memory-conf">(tentative)</span>' : '';
      parts.push(`
        <div class="yuki-memory-row">
          <span class="yuki-memory-tag">${escapeHtml(sec.label)}</span>
          <span class="yuki-memory-val">${escapeHtml(val)}${confBadge}</span>
          <button type="button" class="yuki-memory-mini-btn" data-yuki-mem-edit-arr="${sec.key}:${idx}" title="Edit">✎</button>
          <button type="button" class="yuki-memory-mini-btn is-del" data-yuki-mem-del-arr="${sec.key}:${idx}" title="Delete">✕</button>
        </div>`);
    });
  }

  if (!parts.length) {
    return `<div style="font-size:12px;color:var(--text-muted);padding:6px 0;">No learned memories yet. Yuki learns organically as you chat naturally.</div>`;
  }
  return parts.join('');
}

export function renderYukiSettingsPanelHtml() {
  const s = yukiStore.settings;
  return `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="app-card" style="display:flex;flex-direction:column;gap:12px;">
        <div class="micro-label" style="color:var(--accent-primary);">YUKI</div>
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
        <div class="micro-label" style="color:var(--accent-primary);">LEARNED MEMORY & PRIVACY</div>
        <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.45;">
          Yuki remembers details you voluntarily share privately for your account. Inspect, edit, or delete any entry below—or reset everything anytime.
        </div>
        <div id="yuki-memory-manager-box" class="yuki-memory-list">${renderYukiMemoryItemsHtml()}</div>
        <div>
          <button type="button" class="btn-secondary" id="btn-yuki-clear-memory-settings" style="height:38px;padding:0 14px;font-size:12.5px;color:#F87171;">Reset Conversation & Memory</button>
        </div>
      </div>
    </div>
  `;
}

function refreshYukiMemoryManagerDom() {
  const box = document.getElementById('yuki-memory-manager-box');
  if (!box) return;
  box.innerHTML = renderYukiMemoryItemsHtml();
  bindYukiMemoryEvents();
}

function bindYukiMemoryEvents() {
  document.querySelectorAll('[data-yuki-mem-del-arr]').forEach((btn) => {
    btn.onclick = async () => {
      const [sec, idxStr] = String(btn.getAttribute('data-yuki-mem-del-arr') || '').split(':');
      const idx = Number(idxStr);
      const next = normalizeStructuredMemory(yukiStore.memory);
      if (Array.isArray(next[sec]) && Number.isInteger(idx)) {
        next[sec] = next[sec].filter((_, i) => i !== idx);
        await updateYukiMemory(next);
        refreshYukiMemoryManagerDom();
      }
    };
  });
  document.querySelectorAll('[data-yuki-mem-edit-arr]').forEach((btn) => {
    btn.onclick = async () => {
      const [sec, idxStr] = String(btn.getAttribute('data-yuki-mem-edit-arr') || '').split(':');
      const idx = Number(idxStr);
      const next = normalizeStructuredMemory(yukiStore.memory);
      const item = next[sec]?.[idx];
      if (!item || typeof window === 'undefined') return;
      const edited = window.prompt('Edit learned memory:', item.value);
      if (edited === null) return;
      const clean = edited.trim().slice(0, 140);
      if (!clean) {
        next[sec] = next[sec].filter((_, i) => i !== idx);
      } else {
        next[sec][idx] = { ...item, value: clean, confidence: 'confirmed', updated_at: new Date().toISOString() };
      }
      await updateYukiMemory(next);
      refreshYukiMemoryManagerDom();
    };
  });
  document.querySelectorAll('[data-yuki-mem-del-map]').forEach((btn) => {
    btn.onclick = async () => {
      const [sec, key] = String(btn.getAttribute('data-yuki-mem-del-map') || '').split(':');
      const next = normalizeStructuredMemory(yukiStore.memory);
      if (next[sec] && key in next[sec]) {
        delete next[sec][key];
        await updateYukiMemory(next);
        refreshYukiMemoryManagerDom();
      }
    };
  });
  document.querySelectorAll('[data-yuki-mem-edit-map]').forEach((btn) => {
    btn.onclick = async () => {
      const [sec, key] = String(btn.getAttribute('data-yuki-mem-edit-map') || '').split(':');
      const next = normalizeStructuredMemory(yukiStore.memory);
      if (!next[sec] || typeof window === 'undefined') return;
      const edited = window.prompt(`Edit ${key.replace(/_/g, ' ')}:`, String(next[sec][key] || ''));
      if (edited === null) return;
      const clean = edited.trim().slice(0, 140);
      if (!clean) delete next[sec][key];
      else next[sec][key] = clean;
      await updateYukiMemory(next);
      refreshYukiMemoryManagerDom();
    };
  });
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

  bindYukiMemoryEvents();

  const clearBtn = document.getElementById('btn-yuki-clear-memory-settings');
  if (clearBtn) {
    clearBtn.onclick = async () => {
      await clearYukiMemory();
      refreshYukiMemoryManagerDom();
    };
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

        const statusBadgeHtml = msg.isLimitedOffline
          ? `<div class="yuki-mode-badge is-offline">Offline</div>`
          : '';

        const isDiscordInvite = Boolean(msg.discordInvite);
        const discordInviteTagHtml = isDiscordInvite
          ? `<div class="yuki-discord-invite-tag">DISCORD REMINDERS</div>`
          : '';
        let discordInviteFooterHtml = '';
        if (isDiscordInvite) {
          const st = msg.discordInvite.state || 'pending';
          if (st === 'pending') {
            discordInviteFooterHtml = `
              <div class="yuki-discord-invite-actions">
                <button type="button" class="yuki-discord-btn-connect" data-yuki-discord-connect="${escapeHtml(msg.id)}">Connect Discord</button>
                <button type="button" class="yuki-discord-btn-decline" data-yuki-discord-decline="${escapeHtml(msg.id)}">No thanks</button>
              </div>`;
          } else if (st === 'linked') {
            discordInviteFooterHtml =
              yukiStore.discordFlow?.linked === false
                ? `<div class="yuki-discord-status-note is-muted">Unlinked — say "Link my Discord" to reconnect.</div>`
                : `<div class="yuki-discord-status-note is-done">✓ Discord connected!</div>`;
          } else if (st === 'accepted') {
            discordInviteFooterHtml =
              yukiStore.discordFlow?.linked === true
                ? `<div class="yuki-discord-status-note is-done">✓ Discord connected!</div>`
                : `<div class="yuki-discord-status-note is-muted">Tap Discord on the side dock to finish linking.</div>`;
          } else if (st === 'declined') {
            discordInviteFooterHtml = `<div class="yuki-discord-status-note is-muted">Dismissed — say "Link my Discord" anytime.</div>`;
          }
        }

        const discordCandidatesHtml =
          Array.isArray(msg.discordCandidates) && msg.discordCandidates.length && !msg.discordCandidatesResolved
            ? `<div class="yuki-discord-account-list">${msg.discordCandidates
                .map((c, idx) => {
                  const safeAv = safeDiscordAvatarUrl(c.avatar_url);
                  const display = c.display_name || c.username || 'Discord User';
                  const initial = escapeHtml(display.charAt(0).toUpperCase() || 'D');
                  const avatarHtml = safeAv
                    ? `<img class="yuki-discord-account-avatar" src="${escapeHtml(safeAv)}" alt="${escapeHtml(display)}" loading="lazy" />`
                    : `<div class="yuki-discord-account-avatar-fb" aria-hidden="true">${initial}</div>`;
                  const metaParts = [c.username ? `@${c.username}` : '', c.guild_name || ''].filter(Boolean).join(' • ');
                  return `<button type="button" class="yuki-discord-account-btn" data-yuki-discord-select="${escapeHtml(msg.id)}:${idx}">
                    ${avatarHtml}
                    <span style="min-width:0;flex:1;display:flex;flex-direction:column;gap:2px;text-align:left;">
                      <span class="yuki-discord-account-name">${escapeHtml(display)}</span>
                      ${metaParts ? `<span class="yuki-discord-account-meta">${escapeHtml(metaParts)}</span>` : ''}
                    </span>
                    <span class="yuki-discord-select-pill">Select</span>
                  </button>`;
                })
                .join('')}</div>`
            : '';

        const discordFlowChipsHtml =
          Array.isArray(msg.discordFlowChips) && msg.discordFlowChips.length
            ? `<div class="yuki-discord-flow-chips">${msg.discordFlowChips
                .map(
                  (chip) => `<button type="button" class="yuki-discord-flow-chip${chip.danger ? ' is-danger' : ''}" data-yuki-discord-chip="${escapeHtml(chip.action)}">${escapeHtml(chip.label)}</button>`
                )
                .join('')}</div>`
            : '';

        let bulkCardHtml = '';
        if (msg.bulkProgress && msg.bulkProgress.total > 0) {
          const bp = msg.bulkProgress;
          const pct = Math.min(100, Math.round((bp.processed / Math.max(1, bp.total)) * 100));
          const isRunning = bp.phase === 'running' || bp.phase === 'verifying';
          const retryCount = Array.isArray(bp.failedItems) ? bp.failedItems.length : 0;
          const label = isRunning
            ? (bp.phase === 'verifying' ? `Verifying: ${bp.processed}/${bp.total}` : `Adding anime: ${bp.processed}/${bp.total}`)
            : `Completed: ${bp.added + bp.alreadyExisted}/${bp.total} in library`;
          bulkCardHtml = `
            <div class="yuki-bulk-progress-card${isRunning ? ' is-running' : bp.failed > 0 || bp.pendingVerification > 0 ? ' is-partial' : ' is-done'}">
              <div class="yuki-bulk-progress-head">
                <span class="yuki-bulk-progress-title">${escapeHtml(label)}</span>
                <span class="yuki-bulk-progress-pct">${pct}%</span>
              </div>
              <div class="yuki-bulk-progress-bar"><div class="yuki-bulk-progress-fill" style="width:${pct}%"></div></div>
              <div class="yuki-bulk-stats-row">
                <span class="yuki-bulk-stat is-added">Added: ${bp.added}</span>
                <span class="yuki-bulk-stat is-existing">Existing: ${bp.alreadyExisted}</span>
                ${bp.notFound > 0 ? `<span class="yuki-bulk-stat is-nf">Not found: ${bp.notFound}</span>` : ''}
                ${bp.failed > 0 ? `<span class="yuki-bulk-stat is-fail">Failed: ${bp.failed}</span>` : ''}
                ${bp.pendingVerification > 0 ? `<span class="yuki-bulk-stat is-pending">Pending: ${bp.pendingVerification}</span>` : ''}
              </div>
              ${bp.statusNote && isRunning ? `<div class="yuki-bulk-status-note">${escapeHtml(bp.statusNote)}</div>` : ''}
              ${!isRunning && retryCount > 0 ? `<button type="button" class="yuki-bulk-retry-btn" data-yuki-bulk-retry="${escapeHtml(msg.id)}">Retry failed (${retryCount})</button>` : ''}
            </div>`;
        }

        const retryHtml = '';

        return `
          <div class="comm-bot-msg comm-bot-msg-bot yuki-msg-row">
            <div class="comm-bot-msg-col yuki-msg-col-wide">
              <div class="yuki-bubble-bot${isDiscordInvite ? ' is-discord-invite' : msg.isError ? ' is-error-state' : msg.isLimitedOffline ? ' is-offline-state' : ''}">
                <div class="yuki-bubble-bot-inner">
                  ${inlineStickerHtml}
                  <div class="yuki-bubble-content">
                    ${statusBadgeHtml}
                    ${discordInviteTagHtml}
                    ${msg.isProactive ? `<div class="micro-label" style="color:var(--accent-primary);margin-bottom:4px;">YUKI</div>` : ''}
                    ${bodyHtml}
                    ${bulkCardHtml}
                    ${discordInviteFooterHtml}
                    ${retryHtml}
                  </div>
                </div>
              </div>
              ${langPickerHtml}
              ${discordCandidatesHtml}
              ${discordFlowChipsHtml}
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
  yukiCapabilitiesCtrl?.sync?.();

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
    if (yukiStore.connectionState === 'reconnecting') {
      statusEl.innerHTML = `<span class="yuki-online-dot is-reconnecting"></span>Reconnecting…`;
    } else if (yukiStore.isSending) {
      statusEl.innerHTML = `<span class="yuki-online-dot is-thinking"></span>Typing…`;
    } else if (!isBrowserOnline() || yukiStore.connectionState === 'offline') {
      statusEl.innerHTML = `<span class="yuki-online-dot is-offline"></span>Offline`;
    } else {
      statusEl.innerHTML = `<span class="yuki-online-dot"></span>Online`;
    }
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
    const prevCount = Number(listEl.dataset.yukiMsgCount || '0');
    const nextCount = (yukiStore.messages || []).length + (yukiStore.isSending ? 1 : 0);
    const hadContent = listEl.childElementCount > 0;
    const prevScrollTop = listEl.scrollTop;
    const forcePin = listEl.dataset.yukiForcePin === '1';
    if (forcePin) delete listEl.dataset.yukiForcePin;
    const nearBottomNow = !hadContent || (listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 96);
    const shouldPinBottom = forcePin || !hadContent || yukiStore.userPinnedBottom !== false || nearBottomNow || nextCount > prevCount;

    listEl.style.scrollBehavior = 'auto';
    listEl.innerHTML = renderYukiMessagesHtml();
    listEl.dataset.yukiMsgCount = String(nextCount);
    attachExpressionErrorGuards(listEl);
    listEl.querySelectorAll('[data-yuki-pick-lang]').forEach((btn) => {
      btn.onclick = () => {
        const code = btn.getAttribute('data-yuki-pick-lang');
        if (code) selectYukiLanguage(code, { fromChat: true, echoUserPill: true });
      };
    });
    listEl.querySelectorAll('[data-yuki-retry]').forEach((btn) => {
      btn.onclick = () => {
        const q = btn.getAttribute('data-yuki-retry');
        if (q) sendYukiChatMessage(q);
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
    listEl.querySelectorAll('[data-yuki-discord-connect]').forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute('data-yuki-discord-connect');
        if (mid) handleYukiDiscordConnectClick(mid);
      };
    });
    listEl.querySelectorAll('[data-yuki-discord-decline]').forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute('data-yuki-discord-decline');
        if (mid) handleYukiDiscordDeclineClick(mid);
      };
    });
    listEl.querySelectorAll('[data-yuki-discord-select]').forEach((btn) => {
      btn.onclick = () => {
        const raw = btn.getAttribute('data-yuki-discord-select') || '';
        const sep = raw.lastIndexOf(':');
        if (sep > 0) {
          const mid = raw.slice(0, sep);
          const idx = Number(raw.slice(sep + 1));
          if (Number.isFinite(idx) && idx >= 0) handleYukiDiscordCandidateSelect(mid, idx);
        }
      };
    });
    listEl.querySelectorAll('[data-yuki-discord-chip]').forEach((btn) => {
      btn.onclick = () => {
        const action = btn.getAttribute('data-yuki-discord-chip');
        if (action) handleYukiDiscordChipClick(action);
      };
    });
    listEl.querySelectorAll('[data-yuki-bulk-retry]').forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute('data-yuki-bulk-retry');
        if (mid) handleYukiBulkRetryClick(mid);
      };
    });
    if (shouldPinBottom) {
      yukiStore.userPinnedBottom = true;
      pinYukiMessagesToBottom(listEl);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (yukiStore.isOpen && yukiStore.userPinnedBottom) pinYukiMessagesToBottom(listEl);
        });
      }
      if (typeof setTimeout === 'function') {
        setTimeout(() => {
          if (yukiStore.isOpen && yukiStore.userPinnedBottom && listEl.isConnected) pinYukiMessagesToBottom(listEl);
        }, 80);
      }
    } else {
      listEl.scrollTop = Math.max(0, Math.min(prevScrollTop, Math.max(0, listEl.scrollHeight - listEl.clientHeight)));
    }
    listEl.querySelectorAll?.('img').forEach((img) => {
      if (img.complete) return;
      img.addEventListener(
        'load',
        () => {
          if (yukiStore.isOpen && yukiStore.userPinnedBottom && listEl.isConnected) {
            pinYukiMessagesToBottom(listEl);
          }
        },
        { once: true }
      );
    });
  }
}

let yukiProgrammaticScroll = false;

function pinYukiMessagesToBottom(listEl) {
  if (!listEl) return;
  yukiProgrammaticScroll = true;
  try {
    if (listEl.style) listEl.style.scrollBehavior = 'auto';
    const maxTop = Math.max(0, (listEl.scrollHeight || 0) - (listEl.clientHeight || 0));
    listEl.scrollTop = maxTop > 0 ? listEl.scrollHeight : 0;
  } finally {
    yukiProgrammaticScroll = false;
  }
}

function focusYukiInputNoScroll(inputEl) {
  const target = inputEl || (typeof document !== 'undefined' ? document.getElementById('yuki-input') : null);
  if (!target || target.disabled || !target.isConnected) return;
  try {
    target.focus({ preventScroll: true });
  } catch (_) {
    try { target.focus(); } catch (__) {}
  }
  try {
    const len = target.value.length;
    target.setSelectionRange(len, len);
  } catch (_) {}
}

function handleYukiKeydown(e) {
  if (!yukiStore.isOpen) return;
  if (e.key === 'Escape') {
    if (yukiCapabilitiesCtrl?.isOpen?.()) {
      yukiCapabilitiesCtrl.handleBack();
      return;
    }
    closeYukiModal();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (e.key.length !== 1) return;
  const active = document.activeElement;
  if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) {
    return;
  }
  const input = document.getElementById('yuki-input');
  if (input && !input.disabled) {
    focusYukiInputNoScroll(input);
  }
}

export function isYukiModalOpen() {
  return yukiStore.isOpen;
}

let yukiViewportCleanup = null;
let yukiCapabilitiesCtrl = null;

async function saveYukiFinishedReminderPrefs(patch) {
  const clean = {};
  if (typeof patch?.finished_reminder_enabled === 'boolean') {
    clean.finished_reminder_enabled = patch.finished_reminder_enabled;
  }
  if (patch?.finished_reminder_day !== undefined && patch?.finished_reminder_day !== null) {
    const d = Math.floor(Number(patch.finished_reminder_day));
    if (Number.isFinite(d) && d >= 0 && d <= 6) clean.finished_reminder_day = d;
  }
  if (patch?.finished_reminder_hour !== undefined && patch?.finished_reminder_hour !== null) {
    const h = Math.floor(Number(patch.finished_reminder_hour));
    if (Number.isFinite(h) && h >= 0 && h <= 23) clean.finished_reminder_hour = h;
  }
  if (patch?.finished_reminder_minute !== undefined && patch?.finished_reminder_minute !== null) {
    const m = Math.floor(Number(patch.finished_reminder_minute));
    if (Number.isFinite(m) && m >= 0 && m <= 59) clean.finished_reminder_minute = m;
  }
  if (!Object.keys(clean).length) return { ok: true };

  const prev = { ...yukiStore.settings };
  yukiStore.settings = { ...yukiStore.settings, ...clean };
  writeLocalSettings(yukiStore.settings);

  const bridge = yukiStore.bridge;
  const session = bridge?.getSession?.();
  if (!session?.accessToken) {
    return { ok: false, error: 'Sign in first to save your reminder schedule.' };
  }

  // Primary: yuki-discord-link Edge Function (service-role write to yuki_user_memory.user_settings)
  const edgeRes = await callYukiDiscordLink({ action: 'update_prefs', ...clean });
  const confirmedByEdge =
    edgeRes?.ok &&
    Object.keys(clean).every((k) => edgeRes[k] !== undefined);
  if (confirmedByEdge) {
    bridge?.onStateUpdated?.();
    return { ok: true };
  }

  // Fallback for older deployed edge function: RLS-scoped read-merge-PATCH on yuki_user_memory
  const baseUrl = String(bridge.getBaseUrl?.() || '').replace(/\/+$/, '');
  const anonKey = bridge.getAnonKey?.() || '';
  if (baseUrl) {
    try {
      const headers = {
        apikey: anonKey,
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json'
      };
      const getRes = await fetchWithTimeout(
        `${baseUrl}/rest/v1/yuki_user_memory?select=user_settings&user_id=eq.${encodeURIComponent(session.userId)}`,
        { method: 'GET', headers },
        8000
      );
      if (getRes.ok) {
        const rows = await getRes.json().catch(() => []);
        const current = rows?.[0]?.user_settings && typeof rows[0].user_settings === 'object' ? rows[0].user_settings : {};
        const merged = { ...current, ...clean };
        const patchRes = rows?.length
          ? await fetchWithTimeout(
              `${baseUrl}/rest/v1/yuki_user_memory?user_id=eq.${encodeURIComponent(session.userId)}`,
              {
                method: 'PATCH',
                headers: { ...headers, Prefer: 'return=minimal' },
                body: JSON.stringify({ user_settings: merged, updated_at: new Date().toISOString() })
              },
              8000
            )
          : await fetchWithTimeout(
              `${baseUrl}/rest/v1/yuki_user_memory`,
              {
                method: 'POST',
                headers: { ...headers, Prefer: 'return=minimal' },
                body: JSON.stringify({ user_id: session.userId, user_settings: merged, updated_at: new Date().toISOString() })
              },
              8000
            );
        if (patchRes.ok) {
          bridge?.onStateUpdated?.();
          return { ok: true };
        }
      }
    } catch (_) {}
  }

  yukiStore.settings = prev;
  writeLocalSettings(prev);
  return { ok: false, error: edgeRes?.error || 'Could not save your finished-anime reminder schedule.' };
}

function detachYukiViewportLock() {
  if (typeof yukiViewportCleanup === 'function') {
    try { yukiViewportCleanup(); } catch (_) {}
    yukiViewportCleanup = null;
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('yuki-modal-open');
    document.body.classList.remove('yuki-modal-open');
  }
}

function attachYukiViewportLock(root, input, listEl = null) {
  detachYukiViewportLock();
  if (typeof window === 'undefined' || typeof document === 'undefined' || !root) return;

  const savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const savedBodyStyles = {
    position: document.body.style.position,
    top: document.body.style.top,
    left: document.body.style.left,
    right: document.body.style.right,
    width: document.body.style.width,
    height: document.body.style.height
  };

  document.documentElement.classList.add('yuki-modal-open');
  document.body.classList.add('yuki-modal-open');
  document.body.style.position = 'fixed';
  document.body.style.top = `-${savedScrollY}px`;
  document.body.style.left = '0';
  document.body.style.right = '0';
  document.body.style.width = '100%';
  document.body.style.height = '100%';

  let rafId = 0;
  let lastAppliedTop = -1;
  let lastAppliedHeight = -1;
  let lastKbOpen = null;
  const initVv = window.visualViewport;
  let baselineHeight = Math.max(window.innerHeight || 0, initVv ? initVv.height : 0);
  let lastWidth = window.innerWidth || 0;

  const applyViewport = () => {
    rafId = 0;
    if (!root.isConnected) return;
    const vv = window.visualViewport;
    const curW = window.innerWidth || 0;
    const targetH = Math.max(200, Math.round(vv ? vv.height : (window.innerHeight || 0)));
    const targetTop = Math.max(0, Math.round(vv ? vv.offsetTop : 0));

    if (Math.abs(curW - lastWidth) > 40) {
      lastWidth = curW;
      baselineHeight = Math.max(window.innerHeight || 0, targetH);
    } else if (targetH > baselineHeight) {
      baselineHeight = targetH;
    }

    const kbOpen = baselineHeight - targetH > 110;
    if (kbOpen !== lastKbOpen) {
      lastKbOpen = kbOpen;
      root.classList.toggle('is-keyboard-open', kbOpen);
      root.style.setProperty('--yuki-safe-bottom', kbOpen ? '0px' : 'env(safe-area-inset-bottom, 0px)');
    }

    // Apply only meaningful pixel deltas to keep the container completely rigid (no subpixel bounce)
    if (Math.abs(targetTop - lastAppliedTop) >= 1) {
      lastAppliedTop = targetTop;
      root.style.top = `${targetTop}px`;
      root.style.bottom = 'auto';
    }
    if (Math.abs(targetH - lastAppliedHeight) >= 1) {
      lastAppliedHeight = targetH;
      root.style.height = `${targetH}px`;
      const activeList = listEl || document.getElementById('yuki-messages-list');
      if (activeList && yukiStore.userPinnedBottom) {
        pinYukiMessagesToBottom(activeList);
      }
    }
  };

  const scheduleApply = () => {
    if (rafId) return;
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(applyViewport);
    } else {
      applyViewport();
    }
  };

  const activeList = listEl || document.getElementById('yuki-messages-list');
  const onListScroll = () => {
    if (yukiProgrammaticScroll || !activeList) return;
    const dist = activeList.scrollHeight - activeList.scrollTop - activeList.clientHeight;
    yukiStore.userPinnedBottom = dist <= 72;
  };
  if (activeList) {
    activeList.addEventListener('scroll', onListScroll, { passive: true });
  }

  let resizeObserver = null;
  if (activeList && typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      if (yukiStore.isOpen && yukiStore.userPinnedBottom) {
        pinYukiMessagesToBottom(activeList);
      }
    });
    resizeObserver.observe(activeList);
  }

  const onFocus = () => scheduleApply();
  const onBlur = () => scheduleApply();

  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', scheduleApply);
    vv.addEventListener('scroll', scheduleApply);
  }
  window.addEventListener('resize', scheduleApply);
  if (input) {
    input.addEventListener('focus', onFocus);
    input.addEventListener('blur', onBlur);
  }
  applyViewport();

  yukiViewportCleanup = () => {
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch (_) {}
      resizeObserver = null;
    }
    if (activeList) {
      activeList.removeEventListener('scroll', onListScroll);
    }
    if (vv) {
      vv.removeEventListener('resize', scheduleApply);
      vv.removeEventListener('scroll', scheduleApply);
    }
    window.removeEventListener('resize', scheduleApply);
    if (input) {
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('blur', onBlur);
    }
    document.body.style.position = savedBodyStyles.position;
    document.body.style.top = savedBodyStyles.top;
    document.body.style.left = savedBodyStyles.left;
    document.body.style.right = savedBodyStyles.right;
    document.body.style.width = savedBodyStyles.width;
    document.body.style.height = savedBodyStyles.height;
    try {
      if (savedScrollY > 0) window.scrollTo(0, savedScrollY);
    } catch (_) {}
  };
}

export function closeYukiModal({ skipHistoryBack = false } = {}) {
  const wasPushed = yukiStore.pushedHistory;
  yukiStore.pushedHistory = false;
  yukiStore.isOpen = false;
  yukiStore.langMenuOpen = false;
  clearYukiDiscordInviteTimer();
  yukiCapabilitiesCtrl?.destroy?.();
  yukiCapabilitiesCtrl = null;
  detachYukiViewportLock();
  if (typeof document !== 'undefined') {
    document.removeEventListener('keydown', handleYukiKeydown);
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
  if (yukiStore.expressions.length) {
    warmYukiExpressionCache(yukiStore.expressions, true);
  }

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
        ${renderYukiCapabilitiesDockHtml()}
        <div class="comm-bot-messages yuki-messages-stream" id="yuki-messages-list"></div>
      </div>

      <form class="yuki-premium-composer" id="yuki-form" autocomplete="off">
        <div class="yuki-composer-pill">
          <textarea
            rows="1"
            id="yuki-input"
            class="yuki-composer-input"
            placeholder="${escapeHtml(getYukiInputPlaceholder(yukiStore.settings.preferred_language, yukiStore.settings.enabled))}"
            maxlength="${YUKI_MAX_INPUT_LENGTH}"
            ${!yukiStore.settings.enabled ? 'disabled' : ''}
          ></textarea>
          <button type="submit" class="yuki-send-orb" id="yuki-send-btn" disabled aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2L15 22L11 13L2 9L22 2Z"/></svg>
          </button>
        </div>
      </form>

      ${renderYukiCapabilitiesOverlayHtml(YUKI_LANGUAGE_PRESETS)}
    </div>
  `;

  document.body.appendChild(root);
  yukiCapabilitiesCtrl?.destroy?.();
  yukiCapabilitiesCtrl = createYukiCapabilitiesController(root, {
    getSettings: () => yukiStore.settings,
    mergeLocalSettings: (patch) => {
      yukiStore.settings = { ...yukiStore.settings, ...patch };
      writeLocalSettings(yukiStore.settings);
    },
    updateSettings: (patch) => updateYukiSettings(patch),
    saveFinishedReminderPrefs: (patch) => saveYukiFinishedReminderPrefs(patch),
    normalizeLanguage: (code) => normalizeYukiLanguage(code),
    selectLanguage: (code) => selectYukiLanguage(code, { fromChat: false, echoUserPill: false }),
    getDiscordFlow: () => yukiStore.discordFlow,
    getSession: () => yukiStore.bridge?.getSession?.() || null,
    callDiscordLink: (payload) => callYukiDiscordLink(payload),
    onDiscordLinked: () => {
      writeDiscordInviteFlags({ linkedKnown: true }, getActiveYukiUserId());
      resolveOpenDiscordInviteMessages('linked');
      syncYukiModalDom();
    },
    onDiscordUnlinked: () => {
      writeDiscordInviteFlags({ linkedKnown: false }, getActiveYukiUserId());
      syncYukiModalDom();
    }
  });
  attachExpressionErrorGuards(root);
  document.addEventListener('keydown', handleYukiKeydown);

  const input = document.getElementById('yuki-input');
  const sendBtn = document.getElementById('yuki-send-btn');
  const form = document.getElementById('yuki-form');
  const listEl = document.getElementById('yuki-messages-list');

  // Lock viewport FIRST so initial message render measures exact final height
  yukiStore.userPinnedBottom = true;
  if (listEl) listEl.dataset.yukiForcePin = '1';
  attachYukiViewportLock(root, input, listEl);
  syncYukiModalDom();
  if (yukiStore.bridge?.getSession?.()?.accessToken) {
    yukiCapabilitiesCtrl?.refreshStatus?.(false);
  }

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
      if (code) {
        selectYukiLanguage(code, { fromChat: true, echoUserPill: true });
        focusYukiInputNoScroll();
      }
    });
  });

  const resizeYukiInput = () => {
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(108, Math.max(36, input.scrollHeight || 36))}px`;
  };
  if (input && sendBtn) {
    input.addEventListener('input', () => {
      resizeYukiInput();
      sendBtn.disabled = !input.value.trim() || yukiStore.isSending || !yukiStore.settings.enabled;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (input.value.trim() && !sendBtn.disabled) {
          form?.dispatchEvent(new Event('submit', { cancelable: true }));
        }
      }
    });
  }
  if (form && input) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value;
      input.value = '';
      resizeYukiInput();
      if (sendBtn) sendBtn.disabled = true;
      yukiStore.userPinnedBottom = true;
      focusYukiInputNoScroll(input);
      sendYukiChatMessage(val);
    });
  }
  // Auto-focus only on desktop fine-pointer devices so mobile doesn't jump keyboard open on entry
  const isFinePointerDesktop =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (isFinePointerDesktop && input && !input.disabled) {
    focusYukiInputNoScroll(input);
  }
  scheduleYukiDiscordInvitationCheck();
}

export async function askYukiInChat({
  prompt = '',
  history = [],
  senderName = 'Member',
  channelType = 'general',
  peerName = ''
} = {}) {
  const bridge = yukiStore.bridge;
  const effectiveLang = resolveEffectiveYukiLanguage();
  const cleanPrompt = String(prompt || '').replace(/(?:^|[^A-Za-z0-9_])@yuki(?![A-Za-z0-9_])/gi, ' ').replace(/\s+/g, ' ').trim() || 'Hey Yuki!';
  const userTz = getBrowserTimezone();

  const normalizeForChatReply = (rawText) => {
    let txt = stripInlineEmojiTokens(String(rawText || '').trim());
    txt = txt.replace(/\n{3,}/g, '\n\n').trim();
    if (txt.length > 1300) txt = `${txt.slice(0, 1297).trimEnd()}…`;
    return txt;
  };

  if (!isBrowserOnline()) {
    const fallbackText =
      normalizeYukiLanguage(effectiveLang) === 'hinglish'
        ? 'Abhi connection offline lag raha hai — online aate hi @yuki se phir poochhna!'
        : "Looks like we're offline right now — tag @yuki again once you're back online!";
    return {
      ok: true,
      text: fallbackText,
      emotion: 'thinking',
      expressionId: 'thinking',
      expressionUrl: '/assets/aistudio/what_d40199d3.png'
    };
  }

  let session = bridge?.getSession?.();
  const roomContextNote = channelType === 'dm'
    ? `[Context: You are replying inline inside a private Direct Message conversation between @${senderName}${peerName ? ` and @${peerName}` : ''}. Reply directly in 1-4 concise, natural sentences as Yuki without saying "Gemini", "AI bot", or "language model". No markdown code blocks unless asked.]`
    : `[Context: You are replying inline inside Anime Universe General Community Chat to @${senderName}. Reply directly in 1-4 concise, friendly, engaging sentences as Yuki without saying "Gemini", "AI bot", or "language model".]`;

  const contextualPrompt = `${roomContextNote}\nUser message: ${cleanPrompt.slice(0, 1200)}`;
  const normalizedHistory = Array.isArray(history)
    ? history
        .filter((h) => h && h.text)
        .slice(-10)
        .map((h) => ({
          role: h.role === 'model' ? 'model' : 'user',
          text: String(h.text).slice(0, 600)
        }))
    : [];

  let result = null;

  if (session?.accessToken && (typeof bridge?.supabaseRequest === 'function' || bridge?.getBaseUrl?.())) {
    const edgePayloadObj = {
      mode: 'chat',
      message: contextualPrompt.slice(0, YUKI_MAX_INPUT_LENGTH),
      local_hour: new Date().getHours(),
      timezone: userTz,
      preferred_language: effectiveLang,
      conversation_history: normalizedHistory,
      recent_expressions: yukiStore.recentExprIds
    };

    let refreshedAuthOnce = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await invokeYukiChatEdge(bridge, edgePayloadObj, session);
        const data = res?.data || null;
        if (res.ok && data?.ok && data.message) {
          const emotion = normalizeEmotion(data.emotion);
          const cleanBody = normalizeForChatReply(data.message);
          if (cleanBody) {
            const localFallback = FALLBACK_ASSETS[emotion] || FALLBACK_ASSETS.happy || '/assets/aistudio/here_c80bf7f0.png';
            const safeUrl = data.expression_url && !yukiStore.brokenExprUrls.has(data.expression_url)
              ? data.expression_url
              : localFallback;
            result = {
              ok: true,
              text: cleanBody,
              emotion,
              expressionId: data.expression || emotion,
              expressionUrl: safeUrl
            };
            break;
          }
        }
        if (res.status === 401 && !refreshedAuthOnce && typeof bridge?.refreshSession === 'function') {
          refreshedAuthOnce = true;
          try { await bridge.refreshSession(); } catch (_) {}
          const refreshed = bridge?.getSession?.();
          if (refreshed?.accessToken) {
            session = refreshed;
            continue;
          }
        }
        if (res.status === 401 || res.status === 404 || String(data?.code || '') === 'YUKI_DISABLED') break;
      } catch (_) {
        // Fall through immediately to /api/gemini fallback if edge call fails
        break;
      }
      if (attempt === 0 && isBrowserOnline()) {
        await delayMs(350);
      }
    }
  }

  if (!result && isBrowserOnline()) {
    try {
      const geminiContents = normalizedHistory.map((h) => ({
        role: h.role === 'model' ? 'model' : 'user',
        parts: [{ text: h.text }]
      }));
      geminiContents.push({
        role: 'user',
        parts: [{ text: `${senderName}: ${cleanPrompt}` }]
      });
      const sysPrompt = [
        'You are Yuki, the witty, expressive, warm anime companion inside Anime Universe.',
        channelType === 'dm'
          ? `You were tagged with @yuki inside a private Direct Message between ${senderName}${peerName ? ` and ${peerName}` : ''}.`
          : `You were tagged with @yuki inside Anime Universe General Community Chat by ${senderName}.`,
        buildYukiLanguageInstruction(effectiveLang),
        'NEVER mention "Gemini", "AI", "chatbot", or "language model". Reply in 1-4 short conversational sentences. You may include 1-2 standard emojis naturally.'
      ].filter(Boolean).join('\n');

      const fallbackRes = await callGeminiFallbackEndpoints(
        {
          model: 'gemini-3.5-flash-lite',
          systemInstruction: sysPrompt,
          contents: geminiContents,
          generationConfig: { temperature: 0.78, topP: 0.92, maxOutputTokens: 512 }
        },
        YUKI_PROXY_TIMEOUT_MS
      );
      const fallbackData = fallbackRes?.data || null;
      const fallbackText = normalizeForChatReply(fallbackData?.text || '');
      if (fallbackRes.ok && fallbackText) {
        const inferredEmotion = inferEmotionFromReplyText(fallbackText, 'smug');
        const localFallback = FALLBACK_ASSETS[inferredEmotion] || FALLBACK_ASSETS.happy || '/assets/aistudio/here_c80bf7f0.png';
        result = {
          ok: true,
          text: fallbackText,
          emotion: inferredEmotion,
          expressionId: inferredEmotion,
          expressionUrl: localFallback
        };
      }
    } catch (_) {}
  }

  if (!result) {
    return {
      ok: false,
      text: normalizeYukiLanguage(effectiveLang) === 'hinglish'
        ? 'Hmm, abhi network thoda slow lag raha hai — ek second baad phir @yuki try karna!'
        : "Sorry, my connection hiccuped for a moment — try tagging @yuki again in a second!",
      emotion: 'thinking',
      expressionId: 'thinking',
      expressionUrl: '/assets/aistudio/what_d40199d3.png'
    };
  }
  return result;
}

// Pure helpers exported for automated scenario verification
export const __yukiTestExports = {
  VALID_EMOTIONS,
  YUKI_EXPR_TTL_MS,
  yukiStore,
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
  buildSmartLocalYukiReply,
  lookupCachedAnimeInfo,
  classifyConnectionFailure,
  isBrowserOnline,
  warmYukiExpressionCache,
  ensureYukiInitialized,
  resetYukiUserSessionState,
  syncYukiUserIsolation,
  sendYukiChatMessage,
  askYukiInChat,
  updateYukiMemory,
  normalizeStructuredMemory,
  pickExpressionForConversation,
  markYukiExpressionUrlBroken,
  getYukiWelcomeText,
  getYukiLanguageConfirmedText,
  renderYukiMessagesHtml,
  renderYukiSettingsPanelHtml,
  renderYukiInlineTriggerHtml,
  renderYukiCommunityFabHtml,
  YUKI_DISCORD_INVITE_MESSAGE,
  safeDiscordAvatarUrl,
  readDiscordInviteFlags,
  writeDiscordInviteFlags,
  handleYukiDiscordConnectClick,
  handleYukiDiscordDeclineClick,
  isYukiDiscordConnectIntent,
  isYukiDiscordDisableInvitesIntent,
  shouldSuppressDiscordInviteForFlags,
  pinYukiMessagesToBottom,
  formatLibraryTimestamp,
  YUKI_BULK_BATCH_SIZE,
  parseBulkAddAnimeRequest,
  parseBulkDiscoverAnimeRequest,
  buildBulkProgressMessageText,
  buildBulkFinalReportText,
  runYukiBulkAnimeImport,
  parseBulkEditAnimeRequest,
  runYukiBulkAnimeEdit
};
