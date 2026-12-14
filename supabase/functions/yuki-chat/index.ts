import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const EMOTIONS = new Set([
  "neutral", "happy", "excited", "laughing", "embarrassed", "tsundere",
  "annoyed", "angry", "frustrated", "sad", "worried", "surprised",
  "confused", "curious", "thinking", "sleepy", "celebrating",
  "sarcastic", "smug", "mischievous", "disbelief",
]);

const SYNONYMS: Record<string, string> = {
  joy: "happy", glad: "happy", hype: "excited", mad: "angry", furious: "angry",
  irritated: "annoyed", puzzled: "confused", blush: "embarrassed", blushing: "embarrassed",
  flustered: "embarrassed", shy: "embarrassed", sass: "sarcastic", snarky: "sarcastic",
  smirk: "smug", cocky: "smug", proud: "celebrating", shocked: "surprised", shock: "surprised",
  disappointed: "sad", playful: "laughing", teasing: "mischievous", skeptical: "disbelief",
  deadpan: "disbelief", caring: "worried", tired: "sleepy", pout: "tsundere", defensive: "tsundere",
};

const RELATED: Record<string, string[]> = {
  excited: ["happy", "celebrating", "surprised"], happy: ["excited", "laughing", "celebrating"],
  laughing: ["mischievous", "happy", "smug"], smug: ["sarcastic", "mischievous", "tsundere"],
  mischievous: ["smug", "laughing", "tsundere"], sarcastic: ["smug", "annoyed", "disbelief"],
  disbelief: ["annoyed", "confused", "sarcastic"], tsundere: ["annoyed", "smug", "embarrassed"],
  frustrated: ["angry", "annoyed", "disbelief"], angry: ["frustrated", "annoyed", "tsundere"],
  annoyed: ["disbelief", "frustrated", "tsundere"], embarrassed: ["tsundere", "surprised", "happy"],
  curious: ["thinking", "confused", "excited"], confused: ["curious", "thinking", "disbelief"],
  thinking: ["curious", "confused", "neutral"], surprised: ["disbelief", "excited", "confused"],
  worried: ["sad", "neutral"], sad: ["worried", "sleepy", "neutral"],
  celebrating: ["excited", "happy", "smug"], sleepy: ["neutral", "annoyed"], neutral: ["thinking", "tsundere"],
};

const LEGACY_DB_EMOTIONS = new Set([
  "neutral", "happy", "laughing", "embarrassed", "tsundere", "annoyed", "angry",
  "sad", "worried", "surprised", "confused", "thinking", "sleepy", "celebrating", "sarcastic",
]);

const VALID_ACTIONS = new Set(["add_to_library", "update_status", "update_rating", "remove_from_library", "open_anime"]);
const STICKER_EMOTIONS = new Set(["angry", "surprised", "worried", "sad", "celebrating", "sleepy", "frustrated"]);

type Turn = { role: "user" | "model"; text: string };
type Expr = { id: string; bucket_name: string; storage_path: string; category: string };

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const normEmotion = (raw: unknown) => {
  const c = String(raw || "neutral").trim().toLowerCase().replace(/[^a-z_]/g, "");
  return EMOTIONS.has(c) ? c : (SYNONYMS[c] || "neutral");
};

const stripTokens = (t: string) =>
  String(t || "")
    .replace(/\[\[emoji:[a-zA-Z0-9_-]{1,96}\]\]|\[emoji:[a-zA-Z0-9_-]{1,96}\]|:yuki_[a-zA-Z0-9_-]{1,80}:/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?])/g, "$1")
    .trim();

const stripUnicodeEmojis = (t: string) =>
  t.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").replace(/[ \t]{2,}/g, " ").trim();

const inferCat = (path: string): string => {
  const n = path.toLowerCase();
  if (/(blush|embarrass|shy|fluster|love|affection|heart)/.test(n)) return "embarrassed";
  if (/(smug|smirk|cocky)/.test(n)) return "smug";
  if (/(mischiev|wink|evil|sneak)/.test(n)) return "mischievous";
  if (/(sarcas|sass|mock)/.test(n)) return "sarcastic";
  if (/(disbelief|disgust|stare|staring|deadpan|eyeroll)/.test(n)) return "disbelief";
  if (/(tsun|hmph|pout|refus|baka)/.test(n)) return "tsundere";
  if (/(laugh|lol|haha|giggle)/.test(n)) return "laughing";
  if (/(celebrat|proud|motivat|salut|victory)/.test(n)) return "celebrating";
  if (/(excit|eager|starry|hype)/.test(n)) return "excited";
  if (/(happy|smile|delight|greet|wav|approv|agree|reliev)/.test(n)) return "happy";
  if (/(frustrat|sigh|groan|facepalm)/.test(n)) return "frustrated";
  if (/(angry|mad|rage|furious)/.test(n)) return "angry";
  if (/(annoy|irritat|bored)/.test(n)) return "annoyed";
  if (/(worr|nervous|care|concern|comfort)/.test(n)) return "worried";
  if (/(sad|cry|tear|disappoint)/.test(n)) return "sad";
  if (/(surpris|shock|gasp)/.test(n)) return "surprised";
  if (/(curious|intrigu|peek)/.test(n)) return "curious";
  if (/(confus|question|puzzle)/.test(n)) return "confused";
  if (/(think|pensive|hmm|study|ponder)/.test(n)) return "thinking";
  if (/(sleep|tired|yawn|zzz)/.test(n)) return "sleepy";
  return "neutral";
};

const pubUrl = (base: string, bucket: string, path: string) =>
  `${base.replace(/\/+$/, "")}/storage/v1/object/public/${encodeURIComponent(bucket)}/${path.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`;

const langGuide = (raw: string) => {
  const l = raw.toLowerCase();
  if (l === "hinglish") return "Respond ONLY in natural conversational Hinglish (Roman script Hindi + English, NO Devanagari).";
  if (l === "hi" || l === "hindi") return "Respond ONLY in natural Hindi (Devanagari).";
  if (l === "ja" || l === "japanese") return "Respond ONLY in natural casual anime-style Japanese.";
  if (l === "es" || l === "spanish") return "Respond ONLY in natural conversational Spanish.";
  if (!l || l === "en" || l === "english") return "Respond in natural, sharp conversational English.";
  return `Respond ONLY in natural conversational ${raw}.`;
};

const isFiller = (s: string) =>
  /\b(what should we do next|ab kya scene hai|next kya scene hai|tell me more|what are you thinking|okay,? got it|anything else\??|so,? what next|how can i help you today)\b/i.test(s);

const isRepetitive = (cand: string, prevs: string[]) => {
  const c = stripTokens(cand).toLowerCase();
  if (!c || isFiller(c)) return true;
  const cw = new Set(c.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length >= 2));
  for (const p of prevs.slice(-4)) {
    const pn = stripTokens(p).toLowerCase();
    if (!pn) continue;
    if (c === pn) return true;
    const pw = new Set(pn.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length >= 2));
    let inter = 0;
    for (const w of cw) if (pw.has(w)) inter++;
    if (cw.size + pw.size - inter > 0 && inter / (cw.size + pw.size - inter) >= 0.6) return true;
  }
  return false;
};

// deno-lint-ignore no-explicit-any
async function loadCatalog(admin: any): Promise<Expr[]> {
  try {
    const { data } = await admin.from("yuki_expressions").select("id,bucket_name,storage_path,category").eq("is_active", true);
    if (Array.isArray(data) && data.length) {
      return data.map((e: Expr) => {
        const rc = String(e.category || "").trim().toLowerCase();
        return { ...e, category: rc && rc !== "neutral" ? normEmotion(rc) : inferCat(e.storage_path) };
      });
    }
  } catch { /* fallback to storage */ }
  const { data: items } = await admin.storage.from("yuki_bot_emojis").list("", { limit: 200 });
  return (items || [])
    .filter((i: { name?: string }) => i?.name && /\.(png|webp|gif|jpe?g)$/i.test(i.name))
    .map((i: { name: string }) => ({
      id: i.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
      bucket_name: "yuki_bot_emojis",
      storage_path: i.name,
      category: inferCat(i.name),
    }));
}

function pickExpr(reqId: string, emotion: string, recent: string[], catalog: Expr[], baseUrl: string) {
  const em = normEmotion(emotion);
  if (!catalog.length) return { id: reqId || em, emotion: em, url: null as string | null };
  const recentSet = new Set(recent.slice(-4).map((s) => s.toLowerCase()));
  const req = reqId.toLowerCase();
  const exact = req ? catalog.find((e) => e.id.toLowerCase() === req || e.storage_path.toLowerCase().startsWith(req)) : undefined;
  if (exact && (!recentSet.has(exact.id.toLowerCase()) || catalog.length <= 2)) {
    return { id: exact.id, emotion: em, url: pubUrl(baseUrl, exact.bucket_name, exact.storage_path) };
  }
  let pool = catalog.filter((e) => e.category === em);
  if (!pool.length) {
    for (const r of RELATED[em] || ["neutral"]) {
      const m = catalog.filter((e) => e.category === r);
      if (m.length) { pool = m; break; }
    }
  }
  if (!pool.length) pool = catalog;
  const fresh = pool.filter((e) => !recentSet.has(e.id.toLowerCase()));
  const list = fresh.length ? fresh : pool;
  const chosen = list[Math.floor(Math.random() * list.length)] || catalog[0];
  return { id: chosen.id, emotion: em, url: pubUrl(baseUrl, chosen.bucket_name, chosen.storage_path) };
}

async function fetchAniListCards(queries: string[]) {
  const uniq = Array.from(new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))).slice(0, 3);
  if (!uniq.length) return [];
  const gql = `query($s:String){Media(type:ANIME,search:$s,isAdult:false){id format title{english romaji}coverImage{large}description(asHtml:false)genres averageScore episodes seasonYear}}`;
  const cards: Record<string, unknown>[] = [];
  const seen = new Set<number>();
  await Promise.all(uniq.map(async (s) => {
    try {
      const r = await fetch("https://graphql.anilist.co", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: gql, variables: { s } }),
      });
      const m = (await r.json())?.data?.Media;
      if (!m?.id || seen.has(m.id)) return;
      seen.add(m.id);
      const desc = String(m.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      cards.push({
        animeId: Number(m.id),
        title: m.title?.english || m.title?.romaji || s,
        coverImage: m.coverImage?.large || "",
        summary: desc.length > 145 ? `${desc.slice(0, 142)}…` : desc,
        genres: Array.isArray(m.genres) ? m.genres.slice(0, 3) : [],
        ratingStars: m.averageScore ? Number((Math.round((m.averageScore / 20) * 10) / 10).toFixed(1)) : null,
        episodes: m.episodes || null,
        year: m.seasonYear || null,
        format: m.format || null,
      });
    } catch { /* ignore */ }
  }));
  return cards;
}

async function callGemini(apiKey: string, model: string, systemInstruction: string, contents: Turn[], temp: number) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: contents.map((c) => ({ role: c.role, parts: [{ text: c.text }] })),
      generationConfig: {
        temperature: temp,
        topP: 0.92,
        maxOutputTokens: 900,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            message: { type: "STRING" },
            expression: { type: "STRING" },
            emotion: { type: "STRING" },
            include_emoji: { type: "BOOLEAN" },
            emoji_mode: { type: "STRING" },
            spoiler_warning: { type: "BOOLEAN" },
            suggested_anime_queries: { type: "ARRAY", items: { type: "STRING" } },
            proposed_action: {
              type: "OBJECT", nullable: true,
              properties: {
                type: { type: "STRING" }, anime_id: { type: "INTEGER", nullable: true },
                anime_title: { type: "STRING" }, status: { type: "STRING", nullable: true },
                rating: { type: "NUMBER", nullable: true }, reason: { type: "STRING" },
              },
            },
          },
          required: ["message", "expression", "emotion", "include_emoji", "emoji_mode"],
        },
      },
    }),
  });
  if (res.status === 429) return { ok: false as const, status: 429, code: "QUOTA_EXCEEDED", error: "Gemini quota reached. Try again shortly." };
  const raw = await res.json().catch(() => null);
  if (!res.ok || !raw) return { ok: false as const, status: 502, code: "UPSTREAM_ERROR", error: raw?.error?.message || `Gemini HTTP ${res.status}` };
  const txt = (raw?.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p?.text || "").join("").trim();
  const s = txt.indexOf("{"), e = txt.lastIndexOf("}");
  try {
    const obj = JSON.parse(s >= 0 && e > s ? txt.slice(s, e + 1) : txt);
    if (!obj?.message) return { ok: false as const, status: 502, code: "INVALID_OUTPUT", error: "Empty AI reply." };
    return { ok: true as const, data: obj };
  } catch {
    return { ok: false as const, status: 502, code: "INVALID_OUTPUT", error: "Malformed AI JSON." };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return jsonRes({ error: "Use POST" }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return jsonRes({ error: "Unauthorized" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const geminiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
    const model = (Deno.env.get("YUKI_GEMINI_MODEL") ?? "gemini-2.5-flash").trim();

    if (!geminiKey) return jsonRes({ ok: false, code: "GEMINI_KEY_REQUIRED", error: "GEMINI_API_KEY secret missing." }, 503);

    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) return jsonRes({ error: "Invalid session" }, 401);

    const admin = createClient(supabaseUrl, serviceKey);
    const body = await req.json().catch(() => ({}));
    const mode = body?.mode === "proactive" ? "proactive" : "chat";
    const userMessage = String(body?.message || "").trim().slice(0, 1200);
    if (mode === "chat" && !userMessage) return jsonRes({ error: "Empty message" }, 400);

    await admin.from("yuki_user_memory").upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true });
    const { data: mem } = await admin.from("yuki_user_memory").select("*").eq("user_id", user.id).single();
    const settings = { enabled: true, proactive_enabled: true, personality_intensity: "classic", preferred_language: "en", ...(mem?.user_settings || {}) };
    const lang = String(body?.preferred_language || settings.preferred_language || "en").trim();
    if (body?.preferred_language) settings.preferred_language = lang;
    if (!settings.enabled) return jsonRes({ ok: false, code: "YUKI_DISABLED", error: "Yuki is disabled." }, 403);
    if (mode === "proactive") return jsonRes({ ok: true, skipped: true, reason: "quiet" });

    // Merge alternating conversation history
    const rawTurns = Array.isArray(body?.conversation_history) && body.conversation_history.length ? body.conversation_history : (mem?.recent_context || []);
    const prior: Turn[] = [];
    for (const t of rawTurns.slice(-18)) {
      const text = stripTokens(String(t?.text || "")).slice(0, 600);
      if (!text) continue;
      const role: "user" | "model" = t?.role === "model" || t?.role === "assistant" ? "model" : "user";
      if (prior.length && prior[prior.length - 1].role === role) prior[prior.length - 1].text += `\n${text}`;
      else prior.push({ role, text });
    }
    while (prior.length && prior[0].role === "model") prior.shift();
    if (prior.length && prior[prior.length - 1].role === "user" && prior[prior.length - 1].text.toLowerCase() === userMessage.toLowerCase()) prior.pop();

    const needsLib = /\b(watchlist|my list|my library|anime|manga|episode|recommend|suggest|watching|completed|meri list|kya dekhu)\b/i.test(userMessage);
    const [catalog, libRes] = await Promise.all([
      loadCatalog(admin),
      needsLib
        ? admin.from("user_anime").select("anime_id,status,episode_progress,personal_rating,anime(anilist_id,title_english,title_romaji)").eq("user_id", user.id).limit(25)
        : Promise.resolve({ data: [] }),
    ]);

    const libSummary = needsLib && Array.isArray(libRes?.data) && libRes.data.length
      ? libRes.data.slice(0, 10).map((r: Record<string, unknown>) => {
          const a = (r.anime || {}) as Record<string, unknown>;
          return `${a.title_english || a.title_romaji || r.anime_id} (${r.status})`;
        }).join(", ")
      : null;

    const catalogList = catalog.map((e) => `${e.id}(${e.category})`).join(", ");
    const recentModels = prior.filter((t) => t.role === "model").map((t) => t.text).slice(-4);
    const recentExprs: string[] = Array.isArray(body?.recent_expressions) ? body.recent_expressions.slice(-5) : [];

    const sys = [
      "You are Yuki — an intelligent, sharp, authentic tsundere anime companion in Anime Universe.",
      "PRIORITY: Understanding -> Accuracy -> Relevance -> Personality -> Emoji. Never let teasing block an accurate direct answer.",
      langGuide(lang),
      "Execute direct commands immediately (e.g. 'Roast karo' -> actual clever playful roast; 'Kya?' -> clarify your previous point).",
      "NEVER output generic filler like 'What should we do next?', 'Ab kya scene hai?', 'Tell me more.', 'Okay, got it!', or 'Anything else?'. Don't end every reply with a question.",
      "If the user is upset, stressed, or serious, drop teasing immediately and respond with genuine warmth (emotion='worried').",
      libSummary ? `USER LIBRARY (reference only if relevant): ${libSummary}` : "Do NOT bring up anime or watchlist unless asked.",
      recentModels.length ? `NEVER repeat these recent replies: ${recentModels.map((r) => `"${r.slice(0, 120)}"`).join(" | ")}` : "",
      `DYNAMIC EMOJI SYSTEM (real yuki_bot_emojis IDs — NEVER invent IDs): ${catalogList}`,
      "Choose emoji_mode based on situation & reaction:",
      '  1) "inline" (banter, teasing, smug, sarcasm, blushing, laughs): Embed 1 (max 2) [[emoji:<exact_id>]] tokens right inside your sentence.',
      '  2) "sticker" (big standalone reactions: angry, shocked, worried, sad, celebrating, sleepy): Leave [[emoji:...]] OUT of text and set expression to exact ID.',
      '  3) "none" (heavy factual/technical explanations or plain neutral turns): No emojis.',
      "Do NOT use Unicode emojis (😂🔥😏) — use [[emoji:<exact_id>]] or sticker mode instead.",
      "Return ONLY JSON matching the schema. Only fill suggested_anime_queries if recommending anime.",
    ].filter(Boolean).join("\n");

    const contents: Turn[] = [...prior, { role: "user", text: userMessage }];
    let ai = await callGemini(geminiKey, model, sys, contents, 0.78);
    if (!ai.ok) return jsonRes({ ok: false, code: ai.code, error: ai.error }, ai.status);

    if (isRepetitive(String(ai.data.message), recentModels)) {
      const retry = await callGemini(geminiKey, model, `${sys}\nCRITICAL: Rewrite freshly without repetition or generic filler.`, contents, 0.92);
      if (retry.ok) ai = retry;
    }

    const out = ai.data;
    const emotion = normEmotion(out.emotion);
    const primary = pickExpr(String(out.expression || ""), emotion, recentExprs, catalog, supabaseUrl);

    // Resolve inline [[emoji:...]] tokens against real bucket catalog
    const inlineEmojis: Record<string, string> = {};
    let msg = String(out.message).trim();
    const tokRx = /(?:\[\[emoji:([a-zA-Z0-9_-]{1,96})\]\]|\[emoji:([a-zA-Z0-9_-]{1,96})\]|:(yuki_[a-zA-Z0-9_-]{1,80}):)/g;
    let count = 0;
    msg = msg.replace(tokRx, (_m, g1, g2, g3) => {
      if (count >= 2 || !catalog.length) return "";
      const tok = String(g1 || g2 || g3 || "").trim();
      const picked = pickExpr(tok, EMOTIONS.has(tok.toLowerCase()) ? tok : emotion, recentExprs, catalog, supabaseUrl);
      if (!picked.url) return "";
      inlineEmojis[picked.id] = picked.url;
      count++;
      return `[[emoji:${picked.id}]]`;
    }).replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?])/g, "$1").trim();

    const rawMode = String(out.emoji_mode || "").toLowerCase();
    let finalMode: "inline" | "sticker" | "none" = "none";
    if (Object.keys(inlineEmojis).length > 0) {
      finalMode = "inline";
    } else if (rawMode === "inline" && primary.url) {
      inlineEmojis[primary.id] = primary.url;
      msg = `${msg} [[emoji:${primary.id}]]`;
      finalMode = "inline";
    } else if ((rawMode === "sticker" || (out.include_emoji && STICKER_EMOTIONS.has(emotion))) && primary.url) {
      msg = stripTokens(msg);
      finalMode = "sticker";
    } else if (out.include_emoji && primary.url && emotion !== "neutral") {
      inlineEmojis[primary.id] = primary.url;
      msg = `${msg} [[emoji:${primary.id}]]`;
      finalMode = "inline";
    } else {
      msg = stripTokens(msg);
    }

    const finalMsg = finalMode !== "none" ? stripUnicodeEmojis(msg) : msg;
    const plainMsg = stripTokens(finalMsg);
    const queries = Array.isArray(out.suggested_anime_queries) ? out.suggested_anime_queries.slice(0, 3) : [];
    const cards = await fetchAniListCards(queries);

    let action = null;
    if (out.proposed_action && VALID_ACTIONS.has(String(out.proposed_action.type || "").toLowerCase()) && out.proposed_action.anime_title) {
      action = out.proposed_action;
    }

    const nextContext = [...prior, { role: "user", text: userMessage.slice(0, 500) }, { role: "model", text: plainMsg.slice(0, 500) }].slice(-20);
    const dbEmotion = LEGACY_DB_EMOTIONS.has(emotion) ? emotion : (RELATED[emotion]?.find((r) => LEGACY_DB_EMOTIONS.has(r)) || "neutral");
    await admin.from("yuki_user_memory").update({
      recent_context: nextContext,
      emotional_state: dbEmotion,
      last_expression_id: primary.id,
      user_settings: settings,
      last_interaction_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("user_id", user.id);

    return jsonRes({
      ok: true,
      provider: "gemini",
      message: finalMsg,
      expression: primary.id,
      emotion,
      expression_url: primary.url,
      show_expression: finalMode === "sticker" && Boolean(primary.url),
      emoji_mode: finalMode,
      inline_emojis: inlineEmojis,
      spoiler_warning: Boolean(out.spoiler_warning),
      anime_cards: cards,
      proposed_action: action,
      memory_updated: false,
    });
  } catch (err) {
    return jsonRes({ ok: false, code: "INTERNAL_ERROR", error: err instanceof Error ? err.message : "Server error" }, 500);
  }
});
