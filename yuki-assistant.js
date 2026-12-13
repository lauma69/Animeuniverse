// ============================================================================
// YUKI — Anime Universe AI Character & Personal Assistant (Web / Tauri Module)
// Lives inside the Community tab floating emoji orb.
// Multi-layer resilient backend:
//   1. Supabase Edge Function `/functions/v1/yuki-chat` (Gemini API server-side)
//   2. Same-origin `/api/gemini` proxy (Cloudflare Pages/Worker if configured)
//   3. Smart Conversation + Live AniList + Community Reviews + Watchlist Fallback
// Expressions: Supabase Storage bucket `yuki_bot_emojis` (recursive folder scan)
// Memory & Settings: Automatic private per-user memory (no manual editor UI)
// ============================================================================

const YUKI_EXPR_CACHE_KEY = 'au_yuki_expressions_cache_v2';
const YUKI_SETTINGS_LOCAL_KEY = 'au_yuki_settings_local_v1';
const YUKI_EXPR_TTL_MS = 30 * 60 * 1000;
const YUKI_BUCKETS = ['yuki_bot_emojis', 'yuki-bot-emojis'];

const FALLBACK_ASSETS = {
  neutral: '/assets/aistudio/what_d40199d3.png',
  happy: '/assets/aistudio/here_c80bf7f0.png',
  laughing: '/assets/aistudio/here_c80bf7f0.png',
  embarrassed: '/assets/aistudio/surprised_c68b6a3f.png',
  tsundere: '/assets/aistudio/what_d40199d3.png',
  annoyed: '/assets/aistudio/what_d40199d3.png',
  angry: '/assets/aistudio/surprised_c68b6a3f.png',
  sad: '/assets/aistudio/sleepy_05ef3b19.png',
  worried: '/assets/aistudio/what_d40199d3.png',
  surprised: '/assets/aistudio/surprised_c68b6a3f.png',
  confused: '/assets/aistudio/what_d40199d3.png',
  thinking: '/assets/aistudio/what_d40199d3.png',
  sleepy: '/assets/aistudio/sleepy_05ef3b19.png',
  celebrating: '/assets/aistudio/here_c80bf7f0.png',
  sarcastic: '/assets/aistudio/here_c80bf7f0.png'
};

const VALID_EMOTIONS = new Set(Object.keys(FALLBACK_ASSETS));

const DEFAULT_SETTINGS = {
  enabled: true,
  proactive_enabled: true,
  notifications_enabled: true,
  reminders_enabled: true,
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
    if (/\b(change|switch|different|other|reset|badlo|badal)\b.*\b(language|lang|bhasha)\b|\b(language|lang|bhasha)\b.*\b(change|switch|badlo|badal)\b|भाषा बदल/.test(lower)) {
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
  const hinglishHits = (lower.match(/\b(bhai|yaar|koi|accha|achha|acha|batao|bata|dekhu|dekhna|dekho|kya|hai|hain|mujhe|mera|meri|nahi|nahin|haan|karo|kaise|kaisa|mast|baat|kar|tum|aap|aur|bahut|badiya|badhiya|abhi|thoda|kuch|chahiye|pasand|samajh|bol|bolo|dost)\b/g) || []).length;
  if (hinglishHits >= 2) return 'hinglish';
  const esHits = (lower.match(/\b(hola|que|qué|como|cómo|recomienda|recomiéndame|ver|quiero|bueno|gracias|por favor|algo|mejor)\b/g) || []).length;
  if (esHits >= 2) return 'es';
  return 'en';
}

function getYukiFirstAskText() {
  return "Hey! Before we start—which language should I talk to you in? Pick one below or type any language you want, and I'll remember it until you change it.";
}

function getYukiWelcomeText(langCode) {
  switch (normalizeYukiLanguage(langCode)) {
    case 'hinglish':
      return 'Hmph, finally yaad aaya mujhse baat karne ka? Anime recommendations, watchlist advice, ya kuch bhi puchna ho toh bolo! (¬‿¬)';
    case 'hi':
      return 'हम्फ, आखिरकार मुझसे बात करने का समय मिल ही गया? एनीमे रिकमेंडेशन या वॉचलिस्ट के बारे में जो पूछना है पूछो! (¬‿¬)';
    case 'ja':
      return 'べ、別に待ってたわけじゃないんだからね！おすすめアニメでもウォッチリストのことでも、なんでも聞いてよ。(¬‿¬)';
    case 'es':
      return 'Hmph, ¿por fin decidiste hablar conmigo? Pídeme recomendaciones de anime o ayuda con tu lista cuando quieras. (¬‿¬)';
    default:
      return 'Hmph, finally decided to wake me up? Ask me for anime recommendations, watchlist advice, or anything about Anime Universe. (¬‿¬)';
  }
}

function getYukiLanguageConfirmedText(langCode) {
  const norm = normalizeYukiLanguage(langCode);
  switch (norm) {
    case 'hinglish':
      return 'Done! Ab se main tumse Hinglish mein hi baat karungi aur yeh yaad rakhungi jab tak tum change na karo. Batao, kis type ka anime dekhne ka mood hai? (¬‿¬)';
    case 'hi':
      return 'पक्का! अब से मैं तुमसे हिंदी में ही बात करूँगी और जब तक तुम बदलो नहीं, यही याद रखूँगी। बताओ, आज किस तरह का एनीमे देखना है? (¬‿¬)';
    case 'ja':
      return '了解！これからは日本語で話すね、変更するまでちゃんと覚えておくよ。今日はどんなアニメが見たい気分？(¬‿¬)';
    case 'es':
      return '¡Hecho! A partir de ahora te hablaré en español y lo recordaré hasta que lo cambies. ¿Qué tipo de anime te apetece ver hoy? (¬‿¬)';
    case 'en':
      return "Got it! I'll stick to English and remember it until you change it. So, what kind of anime are you in the mood for? (¬‿¬)";
    default:
      return `Got it! I'll remember ${norm} and talk to you in ${norm} until you change it. What anime are you in the mood for? (¬‿¬)`;
  }
}

function getYukiAskChangeLangText(langCode) {
  switch (normalizeYukiLanguage(langCode)) {
    case 'hinglish':
      return 'Sure! Kaunsi language mein baat karni hai? Neeche se choose karo ya koi bhi language type kar do—main yaad rakhungi.';
    case 'hi':
      return 'ठीक है! किस भाषा में बात करनी है? नीचे से चुन लो या कोई भी भाषा लिख दो—मैं याद रखूँगी।';
    case 'ja':
      return 'いいよ！どの言語で話そうか？下から選ぶか、好きな言語を教えてね。';
    case 'es':
      return '¡Claro! ¿En qué idioma quieres que hablemos? Elige uno abajo o escribe el que prefieras y lo recordaré.';
    default:
      return 'Sure—which language do you want me to switch to? Pick one below or type any language you prefer.';
  }
}

function getYukiResetText(langCode) {
  switch (normalizeYukiLanguage(langCode)) {
    case 'hinglish':
      return 'Lo, memory bilkul clean kar di! Fresh start—batao ab kis vibe ya genre ka anime dekhna hai?';
    case 'hi':
      return 'लो, मेमोरी बिल्कुल साफ कर दी! नई शुरुआत—बताओ अब किस मूड या जॉनर का एनीमे देखना है?';
    case 'ja':
      return 'メモリをリセットしたよ！心機一転、今はどんなジャンルのアニメが気になってる？';
    case 'es':
      return '¡Memoria reiniciada! Empezamos de cero—dime qué género o estilo de anime te provoca ver.';
    default:
      return 'Fresh slate! Tell me what vibe or anime you are in the mood for.';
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
    return "LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational Hinglish (casual Hindi mixed with natural English words, written ONLY in Roman/Latin script — e.g. 'Arey, yeh anime abhi tak nahi dekha? Sachi mein peak hai!'). Do NOT use Devanagari script.";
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
        emotion: 'confused',
        expressionId: 'confused',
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
      emotion: 'tsundere',
      expressionId: 'tsundere',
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
  if (/(blush|embarrass|shy|fluster|bashful|uwu|flirt|heart|love)/.test(n)) return 'embarrassed';
  if (/(tsun|hmph|pout|baka|defensive|cross|arms|glare|stubborn)/.test(n)) return 'tsundere';
  if (/(laugh|lol|haha|giggle|chuckle|tease|playful|wink|hehe)/.test(n)) return 'laughing';
  if (/(smug|sarcas|mischiev|grin|evil|smirk|plotting|troll|sass)/.test(n)) return 'sarcastic';
  if (/(celebrat|proud|victory|win|yay|party|cheer|trophy|star|crown|confetti)/.test(n)) return 'celebrating';
  if (/(happy|smile|joy|excit|glad|sparkle|beam|cheerful|delight|bright|here)/.test(n)) return 'happy';
  if (/(angry|mad|rage|furious|fume|yell|shout|frustrat|explode|steam|fire)/.test(n)) return 'angry';
  if (/(annoy|irritat|sigh|eyeroll|roll|bruh|stare|unimpress|done|meh|ugh|judg)/.test(n)) return 'annoyed';
  if (/(worr|care|concern|comfort|gentle|pat|hug|sorry|soft|sympath|warm|kind)/.test(n)) return 'worried';
  if (/(sad|cry|tear|depress|disappoint|sob|gloom|down|hurt|lonely)/.test(n)) return 'sad';
  if (/(surpris|shock|gasp|whoa|omg|stunn|wide|panic|alarm|ehh|wow)/.test(n)) return 'surprised';
  if (/(confus|curious|question|huh|what|tilt|puzzle|wonder|lost)/.test(n)) return 'confused';
  if (/(think|hmm|explain|smart|glasses|idea|read|book|study|note|ponder|analyz)/.test(n)) return 'thinking';
  if (/(sleep|tired|yawn|zzz|nap|drowsy|exhaust|bed|blanket|lazy|snooze)/.test(n)) return 'sleepy';
  return 'neutral';
}

function slugFromPath(path) {
  const base = String(path || '').replace(/\.[^.]+$/, '');
  return base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 96) || 'yuki_neutral';
}

function readLocalSettings() {
  try {
    const raw = localStorage.getItem(YUKI_SETTINGS_LOCAL_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeLocalSettings(settings) {
  try {
    localStorage.setItem(YUKI_SETTINGS_LOCAL_KEY, JSON.stringify(settings));
  } catch (_) {}
}

const initialLocalSettings = readLocalSettings();

export const yukiStore = {
  isOpen: false,
  pushedHistory: false,
  isSending: false,
  langMenuOpen: false,
  expressions: [],
  expressionsFetchedAt: 0,
  lastPickedExprId: null,
  settings: initialLocalSettings,
  memory: { ...DEFAULT_MEMORY },
  emotion: initialLocalSettings.preferred_language ? 'tsundere' : 'confused',
  expressionId: initialLocalSettings.preferred_language ? 'tsundere' : 'confused',
  expressionUrl: null,
  proactiveBanner: null,
  initializedForUserId: null,
  checkedProactiveThisSession: false,
  bridge: null,
  messages: buildInitialYukiMessages(initialLocalSettings.preferred_language)
};

function buildStorageUrl(baseUrl, bucket, storagePath) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const cleanPath = String(storagePath || '')
    .replace(/^\/+/, '')
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `${cleanBase}/storage/v1/object/public/${encodeURIComponent(bucket)}/${cleanPath}`;
}

export function resolveYukiExpressionUrl(expressionId, emotion) {
  const cat = VALID_EMOTIONS.has(emotion) ? emotion : 'neutral';
  if (yukiStore.expressions.length > 0) {
    const target = String(expressionId || '').trim().toLowerCase();
    if (target) {
      const exact = yukiStore.expressions.find((e) => e.id.toLowerCase() === target);
      if (exact?.url) return exact.url;
    }
    const byCat = yukiStore.expressions.find((e) => e.category === cat);
    if (byCat?.url) return byCat.url;
    const neutral = yukiStore.expressions.find((e) => e.category === 'neutral') || yukiStore.expressions[0];
    if (neutral?.url) return neutral.url;
  }
  return FALLBACK_ASSETS[cat] || FALLBACK_ASSETS.neutral;
}

/**
 * Picks the most contextually accurate expression from `yuki_bot_emojis` based on
 * conversation keywords + emotion category while avoiding immediate repeats.
 */
function pickExpressionForConversation(userMessage, replyText, emotion, preferredId = null) {
  const cat = VALID_EMOTIONS.has(emotion) ? emotion : 'neutral';
  const catalog = yukiStore.expressions;
  if (!catalog.length) {
    return { id: cat, url: FALLBACK_ASSETS[cat] || FALLBACK_ASSETS.neutral };
  }
  const pref = String(preferredId || '').trim().toLowerCase();
  if (pref) {
    const exact = catalog.find((e) => e.id.toLowerCase() === pref);
    if (exact?.url) {
      yukiStore.lastPickedExprId = exact.id;
      return { id: exact.id, url: exact.url };
    }
  }

  let pool = catalog.filter((e) => e.category === cat);
  if (!pool.length) {
    const fallbacks = {
      tsundere: ['annoyed', 'sarcastic', 'embarrassed'],
      laughing: ['happy', 'sarcastic'],
      celebrating: ['happy', 'laughing'],
      angry: ['annoyed', 'tsundere'],
      worried: ['sad', 'neutral'],
      confused: ['thinking', 'surprised']
    }[cat] || ['neutral'];
    for (const alt of fallbacks) {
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
    if (expr.id === yukiStore.lastPickedExprId && pool.length > 1) score -= 5;
    if (score > bestScore) bestScore = score;
    return { expr, score };
  });

  const top = scored.filter((s) => s.score === bestScore).map((s) => s.expr);
  const seed = Math.abs(
    Array.from(`${userMessage || ''}${replyText || ''}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)
  );
  const chosen = top[seed % top.length] || pool[0];
  yukiStore.lastPickedExprId = chosen.id;
  return { id: chosen.id, url: chosen.url };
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
      const cached = JSON.parse(localStorage.getItem(YUKI_EXPR_CACHE_KEY) || 'null');
      if (cached && Array.isArray(cached.items) && cached.items.length) {
        yukiStore.expressions = cached.items;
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
          .map((e) => ({
            id: String(e.id),
            storage_path: String(e.storage_path),
            category: VALID_EMOTIONS.has(e.category) ? e.category : inferCategoryFromPath(e.storage_path),
            url: buildStorageUrl(baseUrl, e.bucket_name || 'yuki_bot_emojis', e.storage_path)
          }));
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
      try {
        localStorage.setItem(YUKI_EXPR_CACHE_KEY, JSON.stringify({ fetchedAt: yukiStore.expressionsFetchedAt, items: fetched }));
      } catch (_) {}
      // Update welcome message & Community FAB portrait immediately once real bucket emojis arrive
      const welcome = yukiStore.messages[0];
      if (welcome && !welcome.isUser && !welcome.expressionUrl) {
        welcome.expressionUrl = resolveYukiExpressionUrl(welcome.expressionId, welcome.emotion);
      }
      updateCommunityFabImage();
    }
  }

  yukiStore.expressionUrl = resolveYukiExpressionUrl(yukiStore.expressionId, yukiStore.emotion);

  // 2. Fetch user's private settings & automatic background memory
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
          if (
            yukiStore.settings.preferred_language &&
            yukiStore.messages.length === 1 &&
            yukiStore.messages[0].id === 'yuki_welcome' &&
            yukiStore.messages[0].showLanguagePicker
          ) {
            yukiStore.messages = buildInitialYukiMessages(yukiStore.settings.preferred_language);
            yukiStore.messages[0].expressionUrl = resolveYukiExpressionUrl('tsundere', 'tsundere');
            syncYukiModalDom();
          }
        }
        if (data?.emotional_state && VALID_EMOTIONS.has(data.emotional_state)) {
          yukiStore.emotion = data.emotional_state;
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
      const emotion = VALID_EMOTIONS.has(data.emotion) ? data.emotion : 'neutral';
      const exprUrl = data.expression_url || resolveYukiExpressionUrl(data.expression, emotion);
      yukiStore.emotion = emotion;
      yukiStore.expressionId = data.expression || emotion;
      yukiStore.expressionUrl = exprUrl;
      yukiStore.proactiveBanner = {
        message: data.message,
        emotion,
        expressionId: data.expression || emotion,
        expressionUrl: exprUrl
      };
      yukiStore.messages.push({
        id: `yuki_proactive_${Date.now()}`,
        isUser: false,
        text: data.message,
        emotion,
        expressionId: data.expression || emotion,
        expressionUrl: exprUrl,
        spoilerWarning: false,
        animeCards: Array.isArray(data.anime_cards) ? data.anime_cards : [],
        proposedAction: null,
        isProactive: true
      });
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
  const picked = pickExpressionForConversation(norm, confirmText, 'happy');
  yukiStore.emotion = 'happy';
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
    yukiStore.messages.push({
      id: `y_lang_${Date.now() + 1}`,
      isUser: false,
      text: confirmText,
      emotion: 'happy',
      expressionId: picked.id,
      expressionUrl: picked.url,
      spoilerWarning: false,
      animeCards: [],
      proposedAction: null,
      showLanguagePicker: false
    });
    if (yukiStore.messages.length > 40) {
      yukiStore.messages = yukiStore.messages.slice(-40);
    }
  } else if (yukiStore.messages.length === 1 && yukiStore.messages[0].id === 'yuki_welcome') {
    yukiStore.messages = buildInitialYukiMessages(norm);
    yukiStore.messages[0].expressionUrl = resolveYukiExpressionUrl('tsundere', 'tsundere');
  }
  syncYukiModalDom();
}

export async function clearYukiMemory() {
  yukiStore.memory = { ...DEFAULT_MEMORY };
  yukiStore.emotion = 'neutral';
  yukiStore.expressionId = 'neutral';
  yukiStore.expressionUrl = resolveYukiExpressionUrl('neutral', 'neutral');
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
          animeCards: [],
          proposedAction: null,
          isProactive: false,
          showLanguagePicker: false
        }
      ]
    : buildInitialYukiMessages('');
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

// ----------------------------------------------------------------------------
// LIVE ANILIST VERIFICATION + LAYER 2 (/api/gemini) + LAYER 3 LOCAL FALLBACK
// ----------------------------------------------------------------------------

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

async function trySameOriginGeminiProxy(cleanMessage) {
  if (typeof window === 'undefined' || !window.location?.origin?.startsWith('http')) return null;
  const bridge = yukiStore.bridge;
  const vault = bridge?.getVault?.() || [];
  const watching = vault.filter((v) => v.status === 'watching').slice(0, 6).map((v) => v.title).join(', ');
  const completedCount = vault.filter((v) => v.status === 'completed').length;
  const exprCatalogList = yukiStore.expressions
    .slice(0, 45)
    .map((e) => `${e.id} (${e.category})`)
    .join(', ');

  const recentTurns = yukiStore.messages
    .slice(-6)
    .map((m) => `${m.isUser ? 'User' : 'Yuki'}: ${m.text}`)
    .join('\n');

  const systemInstruction = [
    'You are Yuki, a witty, proud, playfully sarcastic anime girl integrated inside Anime Universe.',
    buildYukiLanguageInstruction(yukiStore.settings.preferred_language || 'en'),
    'Keep replies short and natural (1-3 sentences), never robotic, never start with your own name.',
    'Blush/act flustered when complimented, playfully tease on jokes, get mildly defensive if provoked, soften on apology, and immediately drop the teasing and show genuine kindness if the user is upset or discussing something serious.',
    'NEVER invent anime metadata or scores. If recommending anime, list exact real titles in suggested_anime_queries (max 3).',
    `Personality intensity: ${yukiStore.settings.personality_intensity || 'classic'}.`,
    `User library summary: ${vault.length} tracked (${completedCount} completed). Currently watching: ${watching || 'none'}.`,
    exprCatalogList ? `Available Yuki expression IDs from yuki_bot_emojis: ${exprCatalogList}` : '',
    'Return ONLY valid JSON: {"message": string, "emotion": "neutral|happy|laughing|embarrassed|tsundere|annoyed|angry|sad|worried|surprised|confused|thinking|sleepy|celebrating|sarcastic", "expression": string, "spoiler_warning": boolean, "suggested_anime_queries": string[]}.'
  ].filter(Boolean).join('\n');

  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-2.5-flash',
        systemInstruction,
        contents: [
          {
            role: 'user',
            parts: [{ text: `${recentTurns ? `Recent chat:\n${recentTurns}\n\n` : ''}User: ${cleanMessage}` }]
          }
        ],
        generationConfig: {
          temperature: 0.8,
          maxOutputTokens: 420,
          responseMimeType: 'application/json'
        }
      })
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const rawText = String(data?.text || '').trim();
    if (!rawText) return null;

    let cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const sIdx = cleaned.indexOf('{');
    const eIdx = cleaned.lastIndexOf('}');
    if (sIdx >= 0 && eIdx > sIdx) cleaned = cleaned.slice(sIdx, eIdx + 1);
    const parsed = JSON.parse(cleaned);
    if (!parsed?.message) return null;

    const emotion = VALID_EMOTIONS.has(parsed.emotion) ? parsed.emotion : 'neutral';
    const picked = pickExpressionForConversation(cleanMessage, parsed.message, emotion, parsed.expression);

    const animeCards = [];
    const queries = Array.isArray(parsed.suggested_anime_queries) ? parsed.suggested_anime_queries.slice(0, 3) : [];
    for (const q of queries) {
      const found = await searchVerifiedAniList(String(q), null, 1);
      if (found[0] && !animeCards.some((c) => c.animeId === found[0].animeId)) {
        animeCards.push(found[0]);
      }
    }

    return {
      text: String(parsed.message).trim(),
      emotion,
      expressionId: picked.id,
      expressionUrl: picked.url,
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
    .replace(/\b(please|pls|can you|could you|recommend|suggest|find|give|tell|me|some|good|best|top|great|an|a|the|anime|animes|show|shows|series|to|watch|like|similar|with|about|something|anything|want|looking|for|yuki|koi|accha|achha|acha|batao|bata|dekhna|dekhu|hai|mujhe|bhai|yaar|mast|badhiya|badiya|wala|wali|ka|ki|ke|mein|me|se|ek|do|karo|recomienda|ver|quiero)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

function pickLocalized(lang, map) {
  const norm = normalizeYukiLanguage(lang) || 'en';
  return map[norm] || map.en;
}

async function buildSmartLocalYukiReply(cleanMessage, activeLang = 'en') {
  const bridge = yukiStore.bridge;
  const vault = bridge?.getVault?.() || [];
  const commReviews = bridge?.getCommunityReviews?.() || [];
  const lower = cleanMessage.toLowerCase();
  const intensity = yukiStore.settings.personality_intensity || 'classic';
  const lang = normalizeYukiLanguage(activeLang) || 'en';

  const makeReply = (text, emotion, extra = {}) => {
    const picked = pickExpressionForConversation(cleanMessage, text, emotion);
    return {
      text,
      emotion,
      expressionId: picked.id,
      expressionUrl: picked.url,
      spoilerWarning: false,
      animeCards: [],
      proposedAction: null,
      ...extra
    };
  };

  // 1. Serious / emotional distress — genuine kindness
  if (
    /\b(sad|depressed|lonely|anxious|stressed|rough day|bad day|crying|overwhelmed|exhausted|hurt|burnout|tired of|udaas|dukh|dukhi|akela|tension|mood off|bura din|thak gaya|thak gayi|triste|cansado)\b/.test(lower) ||
    /(उदास|दुखी|तनाव|थक गया|つらい|悲しい|疲れた)/.test(cleanMessage)
  ) {
    return makeReply(
      pickLocalized(lang, {
        hinglish: 'Hey… mazaak side mein rakhte hain. Sachi sorry aaj ka din heavy lag raha hai—thoda baat karni hai, ya main koi warm aur comforting slice-of-life anime suggest karoon mood fresh karne ke liye?',
        hi: 'अरे… मज़ाक एक तरफ़ रखते हैं। सुनकर बुरा लगा कि आज का दिन भारी था—थोड़ा मन हल्का करना चाहते हो, या मैं कोई सुकून देने वाला slice-of-life एनीमे बताऊँ?',
        ja: 'ねえ…今はからかうのはやめるね。大変な一日だったんだね。少し話を聞こうか、それとも心が落ち着く優しい日常アニメを探そうか？',
        es: 'Oye… dejemos las bromas por un momento. Siento mucho que hoy haya sido un día pesado—¿quieres desahogarte o prefieres un anime cálido y relajante?',
        en: "Hey… drop the teasing for a second. I'm really sorry today's been heavy on you—want to talk it out, or should I find a warm, comforting slice-of-life anime to help you unwind?"
      }),
      'worried'
    );
  }

  // 2. Apology
  if (
    /\b(sorry|apologize|my bad|forgive me|didnt mean|didn't mean|maaf|galti|perdon|perdón|lo siento|gomen)\b/.test(lower) ||
    /(माफ़|माफ|गलती|ごめん|すみません)/.test(cleanMessage)
  ) {
    return makeReply(
      pickLocalized(lang, {
        hinglish: '…Theek hai, sorry accept kar li. Bas baar-baar meri patience test mat karna, okay? Ab batao kis anime ki baat kar rahe the?',
        hi: '…ठीक है, माफ़ किया। बस बार-बार मेरा धैर्य मत आज़माना, समझे? अब बताओ किस एनीमे की बात चल रही थी?',
        ja: '…べ、別に気にしてないし、許してあげる。でも次からは気をつけてよね？で、どのアニメの話だったっけ？',
        es: '…Está bien, acepto tus disculpas. Solo no vuelvas a tentar mi paciencia, ¿vale? Ahora dime, ¿de qué anime hablábamos?',
        en: "…Fine, I accept your apology. Just don't make a habit of testing my patience, okay? Now what were we watching?"
      }),
      'embarrassed'
    );
  }

  // 3. Compliment
  if (
    /\b(cute|pretty|smart|best|love you|adorable|awesome|sweet|amazing|thank you|thanks|you're great|youre great|good job|pyari|mast ho|shukriya|dhanyawad|bahut achhi|accha kaam|gracias|genial|kawaii|arigatou)\b/.test(lower) ||
    /(शुक्रिया|धन्यवाद|प्यारी|बढ़िया|かわいい|ありがとう|すごい)/.test(cleanMessage)
  ) {
    return makeReply(
      pickLocalized(lang, {
        hinglish: intensity === 'mild'
          ? 'A-Arey, aise achanak tareef mat kiya karo! …Thanks waise. Ab batao aage kya dekhna hai. (⁄ ⁄•⁄ω⁄•⁄ ⁄)'
          : 'H-Hey! Aise random compliments mat maaro—main bas apne kaam mein genuinely achhi hoon! …W-Waise thanks. (⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)',
        hi: 'हे-हे! ऐसे अचानक तारीफ़ मत उछालो—मैं बस अपने काम में सच में अच्छी हूँ! …वैसे थैंक्स। (⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)',
        ja: 'な、なによ急に褒めてきて！べ、別に嬉しくなんかないんだからね…ありがと。(⁄ ⁄•⁄ω⁄•⁄ ⁄)',
        es: '¡O-Oye! No sueltes cumplidos así de la nada—¡solo soy buena en lo que hago! …P-Pero gracias. (⁄ ⁄•⁄ω⁄•⁄ ⁄)',
        en: intensity === 'mild'
          ? "W-Wait, don't say stuff like that out of nowhere! …Thanks though. Tell me what you want to watch next. (⁄ ⁄•⁄ω⁄•⁄ ⁄)"
          : "H-Hey! Don't throw compliments at me like that—I'm obviously just good at my job! …B-But thanks. (⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)"
      }),
      'embarrassed'
    );
  }

  // 4. Provocation
  if (
    /\b(dumb|stupid|useless|annoying|shut up|idiot|hate you|worst|boring|trash|pagal|bewakoof|bakwas|bekar|chup|tonto|aburrido|baka)\b/.test(lower) ||
    /(बेवकूफ|बकवास|चुप|バカ|うるさい)/.test(cleanMessage)
  ) {
    return makeReply(
      pickLocalized(lang, {
        hinglish: intensity === 'spicy'
          ? 'Excuse me?! Itne bade dialogue us insaan se jisne apni aadhi watchlist bhi khatam nahi ki. Thoda tameez se pucho next time. (¬_¬)'
          : 'Hey, itna rude kyun? Aur tang kiya na toh sirf filler arcs recommend karungi. Chill karo aur batao actually kya chahiye.',
        hi: 'सुनो, इतना रूखा बोलने की ज़रूरत नहीं है! ज़्यादा चिढ़ाओगे तो सिर्फ़ फिलर एपिसोड बताऊँगी। शांत हो जाओ और बताओ क्या चाहिए। (¬_¬)',
        ja: 'ちょっと、ひどくない？あんまりからかうとフィラー回しかおすすめしないからね。落ち着いて何が知りたいか言ってよ。(¬_¬)',
        es: '¿Perdón? Qué atrevido para alguien que ni ha terminado la mitad de su lista. Respira hondo y dime qué quieres de verdad. (¬_¬)',
        en: intensity === 'spicy'
          ? "Excuse me?! Bold words for someone who still hasn't finished half their watchlist. Try asking nicely next time. (¬_¬)"
          : "Hey, rude much? Keep pushing my buttons and I'll recommend nothing but filler arcs. Take a breath and tell me what you actually want."
      }),
      'annoyed'
    );
  }

  // 5. Joke / laughter
  if (/\b(haha|hehe|lol|lmao|rofl|funny|joke|hilarious|jaja|hahaha|mazaak|hasna)\b/.test(lower) || /(हाहा|मज़ाक|笑|ww+)/.test(cleanMessage)) {
    return makeReply(
      pickLocalized(lang, {
        hinglish: 'Heh, theek hai, maan liya hansi toh aa gayi. Par zyada hawa mein mat udna! (≧▽≦)',
        hi: 'हेह, ठीक है मान लिया, हँसी तो आ गई। पर ज़्यादा खुश मत हो जाओ! (≧▽≦)',
        ja: 'ふふっ、まあちょっと笑っちゃったけど…調子に乗らないでよね！(≧▽≦)',
        es: 'Jaja, vale, admito que me hiciste reír. ¡Pero no te lo creas demasiado! (≧▽≦)',
        en: "Heh, alright, I'll admit that got a laugh out of me. Don't let it go to your head though! (≧▽≦)"
      }),
      'laughing'
    );
  }

  // 6. Sleepy
  if (
    /\b(sleepy|good night|goodnight|gn|bedtime|cant sleep|can't sleep|late night|neend|so jao|shubh ratri|buenas noches|oyasumi)\b/.test(lower) ||
    /(नींद|शुभ रात्रि|眠い|おやすみ)/.test(cleanMessage)
  ) {
    return makeReply(
      pickLocalized(lang, {
        hinglish: 'Yawn… abhi tak jaag rahe ho? Kal neend aaye toh mujhe blame mat karna—haan, sone se pehle ek cozy episode chalta hai.',
        hi: 'उबासी… अभी तक जाग रहे हो? कल नींद आए तो मुझे दोष मत देना—वैसे सोने से पहले एक हल्का-फुल्का एपिसोड चल सकता है।',
        ja: 'ふわぁ…まだ起きてるの？明日眠くても知らないからね。まあ、寝る前に優しい1話くらいならいいけど。',
        es: 'Bostezo… ¿sigues despierto? No me culpes mañana si tienes sueño—aunque un episodio tranquilo antes de dormir no hace daño.',
        en: "Yawn… still awake? Don't blame me when you're tired tomorrow—unless it's just one cozy episode before bed."
      }),
      'sleepy'
    );
  }

  // 7. Greeting
  if (
    /^(hi+|hey+|hello+|yo+|sup|hola|ohayo|konnichiwa|good morning|good evening|whats up|what's up|namaste|namaskar|kya haal|kaise ho|kaisi ho|aur batao|hii+|heyy+)[!?. ]*$/.test(lower) ||
    /^(नमस्ते|हेलो|हाय|कैसी हो|おはよう|こんにちは|やあ)[!！?？。 ]*$/.test(cleanMessage)
  ) {
    const watching = vault.find((v) => v.status === 'watching');
    return makeReply(
      pickLocalized(lang, {
        hinglish: watching
          ? `Oho, dekho kaun aaya! Abhi bhi ${watching.title} dekh rahe ho, ya koi naya anime dhoondhna hai?`
          : 'Lo, aakhir aa hi gaye! Koi solid anime pick chahiye, ya bas mera taste test karne aaye ho? (¬‿¬)',
        hi: watching
          ? `अरे, देखो कौन आया! अभी भी ${watching.title} देख रहे हो, या कोई नया एनीमे ढूँढना है?`
          : 'चलो, आखिर आ ही गए! कोई बढ़िया एनीमे चाहिए या बस मेरा टेस्ट परखने आए हो? (¬‿¬)',
        ja: watching
          ? `おっ、やっと来たね。まだ『${watching.title}』の途中？それとも新しいアニメ探し？`
          : 'やっと顔を出したね。おすすめアニメを探しに来たの？(¬‿¬)',
        es: watching
          ? `Mira quién apareció. ¿Sigues viendo ${watching.title} o buscas algo nuevo hoy?`
          : 'Por fin pasaste por aquí. ¿Buscas una buena recomendación de anime o vienes a poner a prueba mi gusto? (¬‿¬)',
        en: watching
          ? `Oh, look who showed up. Still making your way through ${watching.title}, or hunting for something new?`
          : 'Well, look who finally stopped by. Looking for a sharp anime pick, or just here to test my taste? (¬‿¬)'
      }),
      'tsundere'
    );
  }

  // 8. Watchlist / library question
  if (
    /\b(my list|my library|my watchlist|what am i watching|how many anime|my stats|my favorites|unfinished|meri list|meri watchlist|kya dekh raha|kitne anime|mi lista)\b/.test(lower) ||
    /(मेरी लिस्ट|वॉचलिस्ट|ウォッチリスト)/.test(cleanMessage)
  ) {
    const watching = vault.filter((v) => v.status === 'watching');
    const completed = vault.filter((v) => v.status === 'completed');
    const topWatch = watching.slice(0, 3).map((v) => v.title).join(', ');
    if (!vault.length) {
      return makeReply(
        pickLocalized(lang, {
          hinglish: 'Tumhari library abhi bilkul khaali hai! Koi genre ya vibe batao, main abhi mast shows suggest karti hoon.',
          hi: 'तुम्हारी लाइब्रेरी अभी खाली है! कोई जॉनर या मूड बताओ, मैं तुरंत बढ़िया एनीमे बताती हूँ।',
          ja: 'ライブラリがまだ空っぽだよ！好きなジャンルや気分を教えてくれたらすぐ探すよ。',
          es: '¡Tu biblioteca está vacía todavía! Dime un género o estilo y lo soluciono enseguida.',
          en: "Your library's looking pretty empty so far! Tell me a genre or vibe you're into and I'll fix that right away."
        }),
        'thinking'
      );
    }
    return makeReply(
      pickLocalized(lang, {
        hinglish: topWatch
          ? `Tumne ${vault.length} shows track kiye hain (${completed.length} completed) aur abhi ${topWatch} dekh rahe ho. Koi complete karna hai ya naya recommendation chahiye?`
          : `Tumne ${vault.length} shows track kiye hain aur ${completed.length} complete kar liye! Next banger anime suggest karoon?`,
        hi: topWatch
          ? `तुमने ${vault.length} शो ट्रैक किए हैं (${completed.length} पूरे हो चुके हैं) और अभी ${topWatch} देख रहे हो। कोई पूरा करना है या नया सुझाव चाहिए?`
          : `तुमने ${vault.length} शो ट्रैक किए हैं जिनमें से ${completed.length} पूरे हो चुके हैं! अगला बेहतरीन एनीमे बताऊँ?`,
        ja: topWatch
          ? `今${vault.length}作品登録してて（完了${completed.length}作品）、視聴中は${topWatch}だね。続きを見る？それとも新作を探す？`
          : `${vault.length}作品登録してて、${completed.length}作品見終わってるね！次に見るおすすめを探そうか？`,
        es: topWatch
          ? `Tienes ${vault.length} animes registrados (${completed.length} completados) y estás viendo ${topWatch}. ¿Seguimos con uno o te recomiendo algo nuevo?`
          : `Llevas ${vault.length} animes registrados con ${completed.length} completados. ¿Quieres que te recomiende tu próxima obsesión?`,
        en: topWatch
          ? `You've got ${vault.length} shows tracked (${completed.length} completed) and you're currently watching ${topWatch}. Want a nudge to finish one or a fresh pick?`
          : `You've tracked ${vault.length} shows with ${completed.length} completed! Want me to recommend your next obsession?`
      }),
      'thinking'
    );
  }

  // 9. Add to library confirmation request
  const addMatch = lower.match(/(?:add|put|save)\s+(.+?)\s+(?:to\s+my\s+(?:list|watchlist|library)|as\s+(?:watching|completed|plan)|ko\s+(?:list|watchlist|library))/);
  if (addMatch) {
    const targetQuery = addMatch[1].trim();
    const found = await searchVerifiedAniList(targetQuery, null, 1);
    if (found[0]) {
      const status = lower.includes('watching') ? 'watching' : lower.includes('completed') ? 'completed' : 'plan_to_watch';
      return makeReply(
        pickLocalized(lang, {
          hinglish: `${found[0].title} mil gaya! Neeche Confirm tap karo aur main library mein add kar dungi—tumhari permission ke bina list touch nahi karti.`,
          hi: `${found[0].title} मिल गया! नीचे Confirm दबाओ तो मैं इसे लाइब्रेरी में जोड़ दूँगी—तुम्हारी अनुमति के बिना लिस्ट नहीं बदलती।`,
          ja: `『${found[0].title}』を見つけたよ！下の「Confirm」を押してくれたらライブラリに追加するね。`,
          es: `¡Encontré ${found[0].title}! Pulsa Confirmar abajo y lo añado a tu biblioteca—no cambio tu lista sin tu permiso.`,
          en: `Found ${found[0].title}! Tap Confirm below and I'll add it to your library—I won't change your list without your okay.`
        }),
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

  // 10. Live Community + AniList anime discovery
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
  if (needed > 0) {
    const searchArg = detectedGenre && query.toLowerCase() === detectedGenre.toLowerCase() ? null : (query.length >= 2 ? query : null);
    const anilist = await searchVerifiedAniList(searchArg, detectedGenre, needed + 2);
    for (const c of anilist) {
      if (cards.length >= 3) break;
      if (!cards.some((x) => x.animeId === c.animeId)) cards.push(c);
    }
  }

  if (cards.length) {
    const topTitle = cards[0].title;
    return makeReply(
      pickLocalized(lang, {
        hinglish: detectedGenre
          ? `Ooh, ${detectedGenre}? Badhiya taste hai—${topTitle} se start karo, ya neeche ke verified picks dekho!`
          : `Hmph, mujhpe chhod do. ${topTitle} se shuru hone wale verified matches nikaale hain—kisi bhi card pe tap karke details dekho!`,
        hi: detectedGenre
          ? `वाह, ${detectedGenre}? बढ़िया पसंद है—${topTitle} से शुरुआत करो, या नीचे के वेरिफ़ाइड सुझाव देखो!`
          : `मुझ पर छोड़ दो! ${topTitle} से शुरू होने वाले वेरिफ़ाइड एनीमे निकाले हैं—किसी भी कार्ड पर टैप करके जानकारी देखो।`,
        ja: detectedGenre
          ? `おっ、${detectedGenre} いいね！まずは『${topTitle}』からチェックしてみて！`
          : `任せて！『${topTitle}』をはじめ、おすすめの作品をピックアップしたからカードをタップしてみてね。`,
        es: detectedGenre
          ? `Ooh, ¿${detectedGenre}? Buen gusto—empieza con ${topTitle} o mira estas opciones verificadas.`
          : `Déjamelo a mí. Traje coincidencias verificadas empezando por ${topTitle}—toca cualquier tarjeta para ver episodios y detalles.`,
        en: detectedGenre
          ? `Ooh, ${detectedGenre}? Good taste—start with ${topTitle}, or explore these verified picks I pulled for you!`
          : `Hmph, leave it to me. I pulled verified AniList matches starting with ${topTitle}—tap any card to inspect episodes and details.`
      }),
      cards.length >= 2 ? 'happy' : 'thinking',
      { animeCards: cards }
    );
  }

  const isQuestion = lower.endsWith('?') || cleanMessage.endsWith('？');
  return makeReply(
    pickLocalized(lang, {
      hinglish: isQuestion
        ? 'Hmm, interesting sawaal hai! Koi genre, mood, ya favourite anime batao—main turant kuch genuinely dekhne laayak suggest karti hoon.'
        : 'Samajh gayi—batao kis vibe, genre, ya anime ka mood hai, ya apni watchlist ke baare mein pucho!',
      hi: isQuestion
        ? 'हम्म, अच्छा सवाल है! कोई जॉनर, मूड या पसंदीदा एनीमे बताओ, मैं तुरंत कुछ बेहतरीन सुझाती हूँ।'
        : 'समझ गई—बताओ किस मूड या जॉनर का एनीमे देखना है, या अपनी वॉचलिस्ट के बारे में पूछो!',
      ja: isQuestion
        ? 'うーん、いい質問だね！好きなジャンルや気分、面白かったアニメを教えてくれたらぴったりな作品を探すよ。'
        : 'なるほどね！見たいジャンルや気分、ウォッチリストのことでも気軽に聞いてね。',
      es: isQuestion
        ? 'Mmm, ¡buena pregunta! Dime un género, estado de ánimo o un anime que te haya encantado y buscaré algo que valga la pena.'
        : 'Entendido—dime qué estilo o género de anime buscas, o pregúntame por tu lista.',
      en: isQuestion
        ? 'Hmm, interesting question! Tell me a genre, mood, or anime you loved and I will narrow down something genuinely worth watching.'
        : 'Got it—tell me what vibe, genre, or anime you are in the mood for, or ask me about your watchlist and I will sort you out.'
    }),
    'confused'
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

  if (langIntent.type === 'set') {
    selectYukiLanguage(langIntent.language, { fromChat: true, echoUserPill: false });
    return;
  }

  if (langIntent.type === 'ask') {
    const askText = getYukiAskChangeLangText(currentLang);
    const picked = pickExpressionForConversation(clean, askText, 'confused');
    yukiStore.emotion = 'confused';
    yukiStore.expressionId = picked.id;
    yukiStore.expressionUrl = picked.url;
    yukiStore.messages.push({
      id: `y_lang_ask_${Date.now()}`,
      isUser: false,
      text: askText,
      emotion: 'confused',
      expressionId: picked.id,
      expressionUrl: picked.url,
      spoilerWarning: false,
      animeCards: [],
      proposedAction: null,
      showLanguagePicker: true
    });
    syncYukiModalDom();
    return;
  }

  let effectiveLang = currentLang;
  if (!effectiveLang) {
    effectiveLang = detectLanguageFromText(clean);
    updateYukiSettings({ preferred_language: effectiveLang });
  }

  yukiStore.isSending = true;
  syncYukiModalDom();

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
          preferred_language: effectiveLang
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data.message) {
        const emotion = VALID_EMOTIONS.has(data.emotion) ? data.emotion : 'neutral';
        const picked =
          data.expression_url && data.expression
            ? { id: data.expression, url: data.expression_url }
            : pickExpressionForConversation(clean, data.message, emotion, data.expression);
        replyObj = {
          text: data.message,
          emotion,
          expressionId: picked.id,
          expressionUrl: picked.url,
          spoilerWarning: Boolean(data.spoiler_warning),
          animeCards: Array.isArray(data.anime_cards) ? data.anime_cards : [],
          proposedAction: data.proposed_action ? { ...data.proposed_action, state: 'pending' } : null,
          memoryUpdated: Boolean(data.memory_updated)
        };
      } else if (data?.code === 'RATE_LIMITED' || data?.code === 'QUOTA_EXCEEDED') {
        const picked = pickExpressionForConversation(clean, '', 'annoyed');
        replyObj = {
          text: data.error || 'Whoa, slow down! Give me a second to catch my breath.',
          emotion: 'annoyed',
          expressionId: picked.id,
          expressionUrl: picked.url,
          spoilerWarning: false,
          animeCards: [],
          proposedAction: null
        };
      }
    } catch (_) {
      // Fall through cleanly to Layer 2 / Layer 3
    }
  }

  // Layer 2: Same-origin Cloudflare `/api/gemini` proxy (if configured on deployment)
  if (!replyObj) {
    replyObj = await trySameOriginGeminiProxy(clean);
  }

  // Layer 3: Seamless Smart Conversation + Live AniList + Community Reviews + Watchlist Fallback
  if (!replyObj) {
    replyObj = await buildSmartLocalYukiReply(clean, effectiveLang);
  }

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
    spoilerWarning: Boolean(replyObj.spoilerWarning),
    spoilerRevealed: !replyObj.spoilerWarning,
    animeCards: Array.isArray(replyObj.animeCards) ? replyObj.animeCards : [],
    proposedAction: replyObj.proposedAction || null
  });

  if (yukiStore.messages.length > 40) {
    yukiStore.messages = yukiStore.messages.slice(-40);
  }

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
          onerror="this.src='${FALLBACK_ASSETS.sleepy}'"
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
      <img class="yuki-proactive-avatar" src="${escapeHtml(b.expressionUrl || FALLBACK_ASSETS.neutral)}" alt="Yuki" onerror="this.src='${FALLBACK_ASSETS.neutral}'" />
      <div class="yuki-proactive-body">
        <div class="micro-label" style="color:var(--accent-primary);">YUKI</div>
        <div class="yuki-proactive-text">${escapeHtml(b.message)}</div>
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
            <div style="font-size:12px;color:var(--text-secondary);">Milestones, watch follow-ups & recommendations</div>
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
            <div style="font-size:12px;color:var(--text-secondary);">Occasional nudges for shows you're watching</div>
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
          Yuki automatically learns your anime taste privately for your account. You can reset your conversation and learned preferences anytime.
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
        const exprUrl = msg.expressionUrl || resolveYukiExpressionUrl(msg.expressionId, msg.emotion);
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

        const bodyHtml =
          msg.spoilerWarning && !msg.spoilerRevealed
            ? `<button type="button" class="yuki-spoiler-shield" data-yuki-reveal="${escapeHtml(msg.id)}">⚠ Spoiler alert — Tap to reveal</button>`
            : `<div class="comm-bot-bubble-text">${escapeHtml(msg.text)}</div>`;

        const langPickerHtml = msg.showLanguagePicker
          ? `<div class="yuki-lang-chips">${YUKI_LANGUAGE_PRESETS.map(
              (p) => `<button type="button" class="yuki-lang-chip" data-yuki-pick-lang="${p.code}">${escapeHtml(p.label)}</button>`
            ).join('')}</div>`
          : '';

        return `
          <div class="comm-bot-msg comm-bot-msg-bot yuki-msg-row">
            <img class="yuki-msg-avatar ${animClass}" src="${escapeHtml(exprUrl)}" alt="Yuki" onerror="this.src='${FALLBACK_ASSETS.neutral}'" />
            <div class="comm-bot-msg-col">
              <div class="yuki-bubble-bot">
                ${msg.isProactive ? `<div class="micro-label" style="color:var(--accent-primary);margin-bottom:4px;">YUKI</div>` : ''}
                ${bodyHtml}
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
           <img class="yuki-msg-avatar" src="${escapeHtml(resolveYukiExpressionUrl(null, 'thinking'))}" alt="Yuki" onerror="this.src='${FALLBACK_ASSETS.neutral}'" />
           <div class="yuki-bubble-bot comm-bot-searching-bubble"><span class="comm-bot-typing-dots"><i></i><i></i><i></i></span></div>
         </div>`
      : '')
  );
}

function syncYukiModalDom() {
  const root = document.getElementById('yuki-assistant-root');
  if (!root) return;

  const headerImg = document.getElementById('yuki-header-portrait');
  const statusEl = document.getElementById('yuki-presence-status');
  const listEl = document.getElementById('yuki-messages-list');
  const langLabelEl = document.getElementById('yuki-header-lang-label');
  const langMenuEl = document.getElementById('yuki-lang-dropdown');
  const inputEl = document.getElementById('yuki-input');

  const curUrl = yukiStore.expressionUrl || resolveYukiExpressionUrl(yukiStore.expressionId, yukiStore.emotion);
  if (headerImg && headerImg.src !== curUrl) {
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
  document.removeEventListener('keydown', handleYukiEscape);
  const root = document.getElementById('yuki-assistant-root');
  if (root) root.remove();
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
            <img id="yuki-header-portrait" class="yuki-header-portrait" src="${escapeHtml(curUrl)}" alt="Yuki" onerror="this.src='${FALLBACK_ASSETS.neutral}'" />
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
