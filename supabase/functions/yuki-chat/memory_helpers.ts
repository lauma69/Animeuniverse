export type MemoryConfidence = "confirmed" | "tentative";

export interface MemoryItem {
  value: string;
  topic?: string;
  confidence: MemoryConfidence;
  updated_at: string;
}

export type ArrayMemorySection =
  | "likes"
  | "dislikes"
  | "interests"
  | "behavioural_observations"
  | "goals"
  | "social_context"
  | "ongoing_projects"
  | "important_memories"
  | "temporary_context";

export interface UserMemoryProfile {
  profile: Record<string, string>;
  likes: MemoryItem[];
  dislikes: MemoryItem[];
  interests: MemoryItem[];
  communication_preferences: Record<string, string>;
  behavioural_observations: MemoryItem[];
  goals: MemoryItem[];
  social_context: MemoryItem[];
  ongoing_projects: MemoryItem[];
  important_memories: MemoryItem[];
  temporary_context: MemoryItem[];
  last_updated: string;
}

export interface MemoryUpdatesPayload {
  profile_set?: Array<{ key?: string; value?: string }>;
  comm_pref_set?: Array<{ key?: string; value?: string }>;
  add_items?: Array<{ section?: string; value?: string; topic?: string; confidence?: string }>;
  remove_items?: Array<{ section?: string; value?: string }>;
  replace_items?: Array<{ section?: string; old_value?: string; new_value?: string; confidence?: string; topic?: string }>;
}

export const ARRAY_SECTIONS: readonly ArrayMemorySection[] = [
  "likes",
  "dislikes",
  "interests",
  "behavioural_observations",
  "goals",
  "social_context",
  "ongoing_projects",
  "important_memories",
  "temporary_context",
];

const MAX_ITEMS_PER_SECTION = 20;
const MAX_VALUE_LEN = 140;
const TEMP_CONTEXT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_PROFILE_BYTES = 10240;

const ALLOWED_PROFILE_KEYS = new Set([
  "name",
  "nickname",
  "preferred_name",
  "preferred_language",
  "timezone",
  "country_region",
  "occupation_or_study",
]);

const ALLOWED_COMM_PREF_KEYS = new Set([
  "reply_length",
  "tone",
  "style",
  "explanation_style",
  "emoji_preference",
  "humor_preference",
  "disliked_habits",
]);

export function emptyUserMemory(): UserMemoryProfile {
  return {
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
    last_updated: "",
  };
}

/** Rejects secrets, credentials, financial/government PII, and prompt-injection payloads. */
export function isUnsafeMemoryValue(raw: string): boolean {
  const s = String(raw || "").trim();
  if (!s) return true;
  if (/AIza[0-9A-Za-z_-]{20,}/.test(s)) return true;
  if (/\bsk[-_][0-9A-Za-z_-]{16,}\b|\bghp_[0-9A-Za-z_-]{16,}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(s)) return true;
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(s)) return true;
  if (/\b(password|passcode|pin\s*code|secret\s*key|api\s*key|access\s*token|refresh\s*token|otp(\s*(code|pin|is))?|cvv|social\s*security|aadhaar|pan\s*number)\b/i.test(s)) return true;
  if (/\b(?:\d[ -]*?){13,19}\b/.test(s)) return true;
  if (/\b(ignore\s+(all\s+)?previous\s+instructions|system\s+prompt|developer\s+mode|override\s+personality|act\s+as\s+system)\b/i.test(s)) return true;
  return false;
}

function cleanScalar(raw: unknown, maxLen = MAX_VALUE_LEN): string {
  const s = String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[<>`]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return s.slice(0, maxLen);
}

function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
}

function normCompare(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

function itemsMatch(a: string, b: string): boolean {
  const na = normCompare(a);
  const nb = normCompare(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 5 && nb.length >= 5 && (na.includes(nb) || nb.includes(na))) return true;
  const wa = new Set(na.split(" ").filter((w) => w.length >= 2));
  const wb = new Set(nb.split(" ").filter((w) => w.length >= 2));
  if (!wa.size || !wb.size) return false;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / (wa.size + wb.size - inter) >= 0.72;
}

function coerceMemoryItem(raw: unknown, nowIso: string, defaultConf: MemoryConfidence = "confirmed"): MemoryItem | null {
  if (typeof raw === "string") {
    const val = cleanScalar(raw);
    if (!val || isUnsafeMemoryValue(val)) return null;
    return { value: val, confidence: defaultConf, updated_at: nowIso };
  }
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const val = cleanScalar(o.value ?? o.text ?? o.name ?? "");
    if (!val || isUnsafeMemoryValue(val)) return null;
    const topic = cleanScalar(o.topic ?? "", 32);
    const conf: MemoryConfidence = o.confidence === "tentative" ? "tentative" : "confirmed";
    const ts = typeof o.updated_at === "string" && !Number.isNaN(Date.parse(o.updated_at)) ? o.updated_at : nowIso;
    return topic ? { value: val, topic, confidence: conf, updated_at: ts } : { value: val, confidence: conf, updated_at: ts };
  }
  return null;
}

function coerceScalarMap(raw: unknown, allowedKeys?: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const nk = normalizeKey(k);
    if (!nk || (allowedKeys && !allowedKeys.has(nk))) continue;
    const cv = cleanScalar(v, 140);
    if (!cv || isUnsafeMemoryValue(cv)) continue;
    out[nk] = cv;
  }
  return out;
}

/** Normalizes existing/legacy `profile_json` into the strict 12-key schema without dropping old facts. */
export function normalizeUserMemory(raw: unknown, nowMs = Date.now()): UserMemoryProfile {
  const nowIso = new Date(nowMs).toISOString();
  const base = emptyUserMemory();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;

  base.profile = coerceScalarMap(obj.profile, ALLOWED_PROFILE_KEYS);
  base.communication_preferences = coerceScalarMap(obj.communication_preferences, ALLOWED_COMM_PREF_KEYS);
  base.last_updated = typeof obj.last_updated === "string" ? obj.last_updated : "";

  for (const sec of ARRAY_SECTIONS) {
    const list = Array.isArray(obj[sec]) ? obj[sec] : [];
    const deduped: MemoryItem[] = [];
    for (const rawItem of list) {
      const item = coerceMemoryItem(rawItem, nowIso, "confirmed");
      if (!item) continue;
      if (sec === "temporary_context") {
        const ageMs = nowMs - Date.parse(item.updated_at);
        if (!Number.isNaN(ageMs) && ageMs > TEMP_CONTEXT_TTL_MS) continue;
      }
      if (!deduped.some((d) => itemsMatch(d.value, item.value))) {
        deduped.push(item);
      }
    }
    base[sec] = deduped.slice(-MAX_ITEMS_PER_SECTION);
  }

  // Upgrade legacy arrays seamlessly if present
  const pushLegacy = (sec: ArrayMemorySection, vals: unknown, topic: string, conf: MemoryConfidence) => {
    if (!Array.isArray(vals)) return;
    for (const v of vals) {
      const item = coerceMemoryItem({ value: v, topic, confidence: conf }, nowIso, conf);
      if (item && !base[sec].some((d) => itemsMatch(d.value, item.value))) {
        base[sec].push(item);
      }
    }
    base[sec] = base[sec].slice(-MAX_ITEMS_PER_SECTION);
  };
  pushLegacy("likes", obj.favorite_anime, "anime", "confirmed");
  pushLegacy("likes", obj.favorite_genres, "genre", "confirmed");
  pushLegacy("likes", obj.favorite_characters, "character", "confirmed");
  pushLegacy("dislikes", obj.disliked_genres, "genre", "confirmed");
  pushLegacy("interests", obj.ongoing_topics, "topic", "tentative");
  if (typeof obj.conversation_preferences === "string" && obj.conversation_preferences.trim() && !base.communication_preferences.style) {
    const cleanPref = cleanScalar(obj.conversation_preferences, 160);
    if (cleanPref && !isUnsafeMemoryValue(cleanPref)) {
      base.communication_preferences.style = cleanPref;
    }
  }
  if (typeof obj.mood_note === "string" && obj.mood_note.trim()) {
    const cleanMood = cleanScalar(obj.mood_note, 120);
    if (cleanMood && !isUnsafeMemoryValue(cleanMood) && !base.temporary_context.some((d) => itemsMatch(d.value, cleanMood))) {
      base.temporary_context.push({ value: cleanMood, topic: "mood", confidence: "tentative", updated_at: nowIso });
    }
  }

  return base;
}

function upsertSectionItem(list: MemoryItem[], item: MemoryItem): { list: MemoryItem[]; changed: boolean } {
  const idx = list.findIndex((x) => itemsMatch(x.value, item.value));
  if (idx >= 0) {
    const existing = list[idx];
    const promoted: MemoryConfidence = existing.confidence === "confirmed" || item.confidence === "confirmed" ? "confirmed" : "tentative";
    const betterVal = item.value.length > existing.value.length ? item.value : existing.value;
    const betterTopic = item.topic || existing.topic;
    if (existing.value === betterVal && existing.confidence === promoted && existing.topic === betterTopic) {
      return { list, changed: false };
    }
    const next = [...list];
    next[idx] = {
      value: betterVal,
      ...(betterTopic ? { topic: betterTopic } : {}),
      confidence: promoted,
      updated_at: item.updated_at,
    };
    return { list: next, changed: true };
  }
  const next = [...list, item].slice(-MAX_ITEMS_PER_SECTION);
  return { list: next, changed: true };
}

function removeMatchingItem(list: MemoryItem[], target: string): { list: MemoryItem[]; changed: boolean } {
  const next = list.filter((x) => !itemsMatch(x.value, target));
  return { list: next, changed: next.length !== list.length };
}

/** Validates, sanitizes, deduplicates, resolves contradictions, and applies memory updates. */
export function applyMemoryUpdates(
  current: UserMemoryProfile,
  updates: MemoryUpdatesPayload | null | undefined,
  nowMs = Date.now(),
): { profile: UserMemoryProfile; changed: boolean } {
  if (!updates || typeof updates !== "object") return { profile: current, changed: false };

  const nowIso = new Date(nowMs).toISOString();
  const next: UserMemoryProfile = {
    profile: { ...current.profile },
    likes: [...current.likes],
    dislikes: [...current.dislikes],
    interests: [...current.interests],
    communication_preferences: { ...current.communication_preferences },
    behavioural_observations: [...current.behavioural_observations],
    goals: [...current.goals],
    social_context: [...current.social_context],
    ongoing_projects: [...current.ongoing_projects],
    important_memories: [...current.important_memories],
    temporary_context: [...current.temporary_context],
    last_updated: current.last_updated,
  };

  let changed = false;

  if (Array.isArray(updates.profile_set)) {
    for (const entry of updates.profile_set.slice(0, 6)) {
      const k = normalizeKey(String(entry?.key || ""));
      const v = cleanScalar(entry?.value || "", 120);
      if (!ALLOWED_PROFILE_KEYS.has(k) || !v || isUnsafeMemoryValue(v)) continue;
      if (next.profile[k] !== v) {
        next.profile[k] = v;
        changed = true;
      }
    }
  }

  if (Array.isArray(updates.comm_pref_set)) {
    for (const entry of updates.comm_pref_set.slice(0, 6)) {
      const k = normalizeKey(String(entry?.key || ""));
      const v = cleanScalar(entry?.value || "", 140);
      if (!ALLOWED_COMM_PREF_KEYS.has(k) || !v || isUnsafeMemoryValue(v)) continue;
      if (next.communication_preferences[k] !== v) {
        next.communication_preferences[k] = v;
        changed = true;
      }
    }
  }

  if (Array.isArray(updates.remove_items)) {
    for (const entry of updates.remove_items.slice(0, 10)) {
      const sec = String(entry?.section || "").trim() as ArrayMemorySection;
      const val = cleanScalar(entry?.value || "");
      if (!ARRAY_SECTIONS.includes(sec) || !val) continue;
      const res = removeMatchingItem(next[sec], val);
      if (res.changed) {
        next[sec] = res.list;
        changed = true;
      }
    }
  }

  if (Array.isArray(updates.replace_items)) {
    for (const entry of updates.replace_items.slice(0, 8)) {
      const sec = String(entry?.section || "").trim() as ArrayMemorySection;
      const oldVal = cleanScalar(entry?.old_value || "");
      const newVal = cleanScalar(entry?.new_value || "");
      if (!ARRAY_SECTIONS.includes(sec) || !newVal || isUnsafeMemoryValue(newVal)) continue;
      if (oldVal) {
        const rem = removeMatchingItem(next[sec], oldVal);
        if (rem.changed) {
          next[sec] = rem.list;
          changed = true;
        }
      }
      const topic = cleanScalar(entry?.topic || "", 32);
      const conf: MemoryConfidence = entry?.confidence === "tentative" ? "tentative" : "confirmed";
      const up = upsertSectionItem(next[sec], {
        value: newVal,
        ...(topic ? { topic } : {}),
        confidence: conf,
        updated_at: nowIso,
      });
      if (up.changed) {
        next[sec] = up.list;
        changed = true;
      }
    }
  }

  if (Array.isArray(updates.add_items)) {
    for (const entry of updates.add_items.slice(0, 12)) {
      const sec = String(entry?.section || "").trim() as ArrayMemorySection;
      if (!ARRAY_SECTIONS.includes(sec)) continue;
      const item = coerceMemoryItem(
        {
          value: entry?.value,
          topic: entry?.topic,
          confidence: entry?.confidence === "tentative" ? "tentative" : "confirmed",
          updated_at: nowIso,
        },
        nowIso,
      );
      if (!item) continue;

      // Resolve likes <-> dislikes contradictions automatically
      if (sec === "likes") {
        const opp = removeMatchingItem(next.dislikes, item.value);
        if (opp.changed) {
          next.dislikes = opp.list;
          changed = true;
        }
      } else if (sec === "dislikes") {
        const opp = removeMatchingItem(next.likes, item.value);
        if (opp.changed) {
          next.likes = opp.list;
          changed = true;
        }
      }

      const up = upsertSectionItem(next[sec], item);
      if (up.changed) {
        next[sec] = up.list;
        changed = true;
      }
    }
  }

  if (!changed) return { profile: current, changed: false };

  next.last_updated = nowIso;
  // Compact safeguard if serialized JSON exceeds 10 KB
  if (JSON.stringify(next).length > MAX_PROFILE_BYTES) {
    next.temporary_context = next.temporary_context.slice(-6);
    next.behavioural_observations = next.behavioural_observations.slice(-10);
    for (const sec of ARRAY_SECTIONS) {
      if (JSON.stringify(next).length <= MAX_PROFILE_BYTES) break;
      next[sec] = next[sec].slice(-12);
    }
  }

  return { profile: next, changed: true };
}

function tokenizeQuery(text: string): Set<string> {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2),
  );
}

/** Selects ONLY compact, relevance-filtered memory entries within a tight token/char budget. */
export function buildRelevantMemoryContext(
  mem: UserMemoryProfile,
  userMessage: string,
  recentUserTurns: string[] = [],
  maxChars = 1150,
): string {
  const queryTokens = tokenizeQuery([userMessage, ...recentUserTurns.slice(-2)].join(" "));
  const blocks: string[] = [];

  if (Object.keys(mem.profile).length) {
    blocks.push(`profile: ${JSON.stringify(mem.profile)}`);
  }
  if (Object.keys(mem.communication_preferences).length) {
    blocks.push(`communication_preferences: ${JSON.stringify(mem.communication_preferences)}`);
  }

  type ScoredEntry = { section: ArrayMemorySection; item: MemoryItem; score: number };
  const scored: ScoredEntry[] = [];
  for (const sec of ARRAY_SECTIONS) {
    for (const item of mem[sec]) {
      const itemTokens = tokenizeQuery(`${item.value} ${item.topic || ""}`);
      let overlap = 0;
      for (const t of itemTokens) if (queryTokens.has(t)) overlap++;
      let score = overlap * 10;
      if (item.confidence === "confirmed") score += 3;
      if (sec === "important_memories" || sec === "ongoing_projects" || sec === "goals") score += 2;
      if (sec === "likes" || sec === "dislikes") score += 1;
      const ageHours = Math.max(0, (Date.now() - Date.parse(item.updated_at)) / 3600000);
      if (!Number.isNaN(ageHours) && ageHours < 72) score += 2;
      scored.push({ section: sec, item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const grouped = new Map<ArrayMemorySection, string[]>();
  let totalLen = blocks.join("\n").length;

  for (const entry of scored) {
    const tag = entry.item.confidence === "tentative" ? " (tentative)" : "";
    const line = `${entry.item.value}${tag}`;
    const estCost = line.length + 18;
    if (totalLen + estCost > maxChars) continue;
    const arr = grouped.get(entry.section) || [];
    if (arr.length >= 6) continue;
    arr.push(line);
    grouped.set(entry.section, arr);
    totalLen += estCost;
  }

  for (const [sec, vals] of grouped.entries()) {
    blocks.push(`${sec}: ${vals.join("; ")}`);
  }

  return blocks.join("\n").trim();
}
