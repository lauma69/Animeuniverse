package com.example.service

import com.example.model.YukiChatMessage
import com.example.model.YukiEmotionCategory
import com.example.model.YukiExpression
import com.example.model.YukiLanguageHelper
import com.example.model.YukiPersonalityIntensity
import java.util.Locale

enum class YukiTopic {
    CODING_TECH,
    DAILY_LIFE,
    ANIME,
    DEBATE_OPINION,
    BANTER,
    SUPPORT,
    GENERAL
}

data class YukiLocalGenerationResult(
    val text: String,
    val emotion: YukiEmotionCategory,
    val shouldSearchAnime: Boolean = false,
    val detectedGenre: String? = null,
    val animeSearchQuery: String = ""
)

/**
 * Pure-Kotlin conversational intelligence, anti-repetition guard, topic tracker,
 * and dynamic `yuki_bot_emojis` expression selector.
 *
 * Designed to work both:
 *  - As post-processing / expression matching for Gemini backend replies, AND
 *  - As a genuinely context-aware, non-repetitive local companion engine when offline or unconfigured.
 */
object YukiConversationEngine {

    private val UNICODE_EMOJI_REGEX = Regex("[\\x{1F300}-\\x{1FAFF}\\x{2600}-\\x{27BF}]")

    fun tokenize(text: String): Set<String> {
        return text.lowercase(Locale.US)
            .replace(Regex("[^\\p{L}\\p{N}\\s]"), " ")
            .split(Regex("\\s+"))
            .filter { it.length >= 2 }
            .toSet()
    }

    fun openingPrefix(text: String, words: Int = 4): String {
        return text.lowercase(Locale.US)
            .replace(Regex("[^\\p{L}\\p{N}\\s]"), " ")
            .trim()
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() }
            .take(words)
            .joinToString(" ")
    }

    fun computeJaccardSimilarity(a: String, b: String): Double {
        val sa = tokenize(a)
        val sb = tokenize(b)
        if (sa.isEmpty() || sb.isEmpty()) return 0.0
        val inter = sa.count { it in sb }
        val union = sa.size + sb.size - inter
        return if (union > 0) inter.toDouble() / union.toDouble() else 0.0
    }

    fun isTooSimilarToRecent(candidate: String, recentReplies: List<String>): Boolean {
        val norm = candidate.trim().lowercase(Locale.US)
        if (norm.isBlank()) return true
        val pref = openingPrefix(norm, 4)
        for (prev in recentReplies.takeLast(6)) {
            val prevNorm = prev.trim().lowercase(Locale.US)
            if (prevNorm.isBlank()) continue
            if (norm == prevNorm) return true
            if (pref.split(" ").size >= 3 && pref == openingPrefix(prevNorm, 4)) return true
            if (computeJaccardSimilarity(norm, prevNorm) >= 0.55) return true
        }
        return false
    }

    fun pickNonRepetitive(candidates: List<String>, recentReplies: List<String>, seed: Int): String {
        if (candidates.isEmpty()) return ""
        val fresh = candidates.filterNot { isTooSimilarToRecent(it, recentReplies) }
        val pool = if (fresh.isNotEmpty()) fresh else candidates
        val idx = (seed.let { if (it < 0) -it else it }) % pool.size
        return pool[idx]
    }

    fun stripRedundantUnicodeEmojis(text: String, hasCharacterImage: Boolean): String {
        if (!hasCharacterImage) return text.trim()
        return text.replace(UNICODE_EMOJI_REGEX, "")
            .replace(Regex("[ \\t]{2,}"), " ")
            .trim()
    }

    /**
     * Selects the best matching character expression from `yuki_bot_emojis` using:
     *  1. Exact emotion category match (falling back to semantic related emotions)
     *  2. Filename/path keyword overlap with user message + Yuki reply
     *  3. Anti-repeat cooldown across the last 4 used expressions
     *  4. Exclusion of any URLs known to have failed loading
     */
    fun pickExpression(
        userMessage: String,
        replyText: String,
        emotion: YukiEmotionCategory,
        catalog: List<YukiExpression>,
        recentExpressionIds: List<String>,
        preferredId: String? = null,
        brokenUrls: Set<String> = emptySet()
    ): Pair<String, String?> {
        val usable = catalog.filter { it.url.isNotBlank() && it.url !in brokenUrls }
        if (usable.isEmpty()) return emotion.key to null

        val recentWindow = recentExpressionIds.takeLast(4).map { it.lowercase(Locale.US) }.toSet()
        val exactCategoryPool = usable.filter { it.category == emotion }

        val pref = preferredId?.trim()?.lowercase(Locale.US).orEmpty()
        if (pref.isNotEmpty()) {
            val match = usable.firstOrNull { it.id.equals(pref, ignoreCase = true) }
            if (match != null && (match.id.lowercase(Locale.US) !in recentWindow || exactCategoryPool.size <= 1)) {
                return match.id to match.url
            }
        }

        val pool = exactCategoryPool.ifEmpty {
            YukiEmotionCategory.relatedFallbacks(emotion)
                .firstNotNullOfOrNull { rel -> usable.filter { it.category == rel }.takeIf { it.isNotEmpty() } }
                ?: usable
        }

        val contextTokens = tokenize("$userMessage $replyText ${emotion.key}")
        val scored = pool.map { expr ->
            val slugTokens = "${expr.id}_${expr.storagePath}_${expr.category.key}"
                .lowercase(Locale.US)
                .split(Regex("[^a-z0-9]+"))
                .filter { it.length >= 3 }
            var score = slugTokens.count { it in contextTokens } * 5
            if (expr.category == emotion) score += 6
            if (pref.isNotEmpty() && expr.id.equals(pref, ignoreCase = true)) score += 3
            if (expr.id.lowercase(Locale.US) in recentWindow && pool.size > 1) score -= 9
            expr to score
        }.sortedByDescending { it.second }

        val topScore = scored.first().second
        val tied = scored.filter { it.second == topScore }.map { it.first }
        val seed = (userMessage.hashCode() * 31 + replyText.hashCode() + recentExpressionIds.size * 17)
            .let { if (it < 0) -it else it }
        val chosen = tied[seed % tied.size]
        return chosen.id to chosen.url
    }

    fun inferActiveTopic(userMessage: String, history: List<YukiChatMessage>): YukiTopic {
        val current = classifyTopicSingle(userMessage)
        if (current != YukiTopic.GENERAL) return current
        // For short/ambiguous replies, inherit the latest non-general topic from the last 6 messages
        for (msg in history.takeLast(6).reversed()) {
            val t = classifyTopicSingle(msg.text)
            if (t != YukiTopic.GENERAL) return t
        }
        return YukiTopic.GENERAL
    }

    private fun classifyTopicSingle(text: String): YukiTopic {
        val lower = text.lowercase(Locale.US)
        return when {
            Regex("\\b(sad|depressed|lonely|anxious|stressed|rough day|bad day|crying|overwhelmed|exhausted|hurt|burnout|udaas|dukh|dukhi|akela|tension|mood off|bura din|triste|cansado)\\b").containsMatchIn(lower) ||
                Regex("(उदास|दुखी|तनाव|つらい|悲しい)").containsMatchIn(text) -> YukiTopic.SUPPORT
            Regex("\\b(code|coding|program|programming|bug|debug|python|kotlin|java|javascript|typescript|react|android|compose|api|sql|database|server|git|deploy|compiler|error|crash|algorithm|frontend|backend|app dev|script|linux|html|css)\\b").containsMatchIn(lower) -> YukiTopic.CODING_TECH
            Regex("\\b(anime|manga|manhwa|donghua|episode|season|ova|shounen|shonen|seinen|isekai|waifu|op mc|opening|ending|arc|filler|studio|mappa|ufotable|ghibli|anilist|watchlist|my list|my library|naruto|one piece|bleach|jujutsu|attack on titan|demon slayer|chainsaw man|frieren|steins|death note|vinland|berserk|solo leveling|hunter x hunter|code geass|fullmetal|gintama|haikyuu|mob psycho|monogatari|evangelion)\\b").containsMatchIn(lower) -> YukiTopic.ANIME
            Regex("\\b(work|office|school|college|exam|class|study|coffee|tea|chai|food|dinner|lunch|breakfast|gym|workout|weather|rain|music|song|movie|film|game|gaming|weekend|monday|sleep|tired|commute|traffic|friends|family|bored|life)\\b").containsMatchIn(lower) -> YukiTopic.DAILY_LIFE
            Regex("\\b(overrated|underrated|mid|peak|hot take|unpopular opinion|change my mind|better than|worse than|debate|disagree|wrong|cap|objectively|trash take|prove it)\\b").containsMatchIn(lower) -> YukiTopic.DEBATE_OPINION
            else -> YukiTopic.GENERAL
        }
    }

    fun isExplicitAnimeIntent(userMessage: String, activeTopic: YukiTopic): Boolean {
        val lower = userMessage.lowercase(Locale.US)
        if (classifyTopicSingle(userMessage) == YukiTopic.ANIME) {
            // Only trigger AniList card search if asking for suggestions/info, not pure anime debate/banter
            val asksDiscovery = Regex("\\b(recommend|suggest|find|search|similar|like|watch|genre|top|best|give me|any good|show me|what anime|which anime|batao|suggest karo|dekhna|dekhu|recomienda)\\b").containsMatchIn(lower) ||
                detectAniListGenre(lower) != null
            return asksDiscovery
        }
        if (activeTopic == YukiTopic.ANIME) {
            return Regex("\\b(more|another|else|something darker|something funny|similar|recommend|suggest|genre|aur batao|ek aur)\\b").containsMatchIn(lower) ||
                detectAniListGenre(lower) != null
        }
        return false
    }

    fun detectAniListGenre(lower: String): String? = when {
        Regex("\\b(romance|romcom|shoujo|romantic)\\b").containsMatchIn(lower) -> "Romance"
        Regex("\\b(isekai|fantasy|magic|dungeon|demon lord|sword|jadui)\\b").containsMatchIn(lower) -> "Fantasy"
        Regex("\\b(action|shonen|shounen|battle|overpowered|op mc|fighting)\\b").containsMatchIn(lower) -> "Action"
        Regex("\\b(comedy|parody|komedi)\\b").containsMatchIn(lower) -> "Comedy"
        Regex("\\b(thriller|psychological|mind games|dark anime|suspense)\\b").containsMatchIn(lower) -> "Psychological"
        Regex("\\b(mystery|detective|crime|rahasya)\\b").containsMatchIn(lower) -> "Mystery"
        Regex("\\b(horror|scary|gore|creepy|darawna)\\b").containsMatchIn(lower) -> "Horror"
        Regex("\\b(sci-fi|scifi|cyberpunk|space|mecha)\\b").containsMatchIn(lower) -> "Sci-Fi"
        Regex("\\b(slice of life|cozy|wholesome|healing|iyashikei)\\b").containsMatchIn(lower) -> "Slice of Life"
        Regex("\\b(sports|basketball|volleyball|boxing)\\b").containsMatchIn(lower) -> "Sports"
        Regex("\\b(drama|tearjerker)\\b").containsMatchIn(lower) -> "Drama"
        Regex("\\b(adventure|journey|quest)\\b").containsMatchIn(lower) -> "Adventure"
        Regex("\\b(supernatural|ghost|spirit|vampire)\\b").containsMatchIn(lower) -> "Supernatural"
        else -> null
    }

    fun extractAnimeSearchQuery(raw: String): String {
        return raw
            .replace(Regex("(?i)\\b(please|pls|can you|could you|recommend|suggest|find|give|tell|me|some|good|best|top|great|an|a|the|anime|animes|show|shows|series|to|watch|like|similar|with|about|something|anything|want|looking|for|yuki|koi|accha|achha|acha|batao|bata|dekhna|dekhu|hai|mujhe|bhai|yaar|mast|badhiya|badiya|wala|wali|ka|ki|ke|mein|me|se|ek|do|karo|recomienda|ver|quiero|more|another)\\b"), " ")
            .replace(Regex("[^a-zA-Z0-9\\s-]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(60)
    }

    /**
     * Generates a genuinely context-aware, personality-rich, non-repetitive local reply
     * across all conversation scenarios (short replies, sarcasm, harsh pushback, teasing,
     * topic shifts, coding/daily life/general chat, repeated messages, and anime discussions).
     */
    fun generateContextualLocalReply(
        userMessage: String,
        history: List<YukiChatMessage>,
        intensity: YukiPersonalityIntensity,
        preferredLanguage: String
    ): YukiLocalGenerationResult {
        val raw = userMessage.trim()
        val lower = raw.lowercase(Locale.US)
        val lang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }
        val recentYukiReplies = history.filter { !it.isUser }.map { it.text }.takeLast(6)
        val recentUserMsgs = history.filter { it.isUser }.map { it.text }.takeLast(5)
        val lastYuki = recentYukiReplies.lastOrNull().orEmpty()
        val activeTopic = inferActiveTopic(raw, history)
        val seed = raw.hashCode() + history.size * 37
        val isSpicy = intensity == YukiPersonalityIntensity.SPICY

        fun choose(en: List<String>, hinglish: List<String>, hi: List<String> = en, ja: List<String> = en, es: List<String> = en): String {
            val pool = when (lang) {
                "hinglish" -> hinglish
                "hi" -> hi
                "ja" -> ja
                "es" -> es
                else -> en
            }
            return pickNonRepetitive(pool, recentYukiReplies, seed)
        }

        // 1. Serious emotional distress — immediately drop tsundere act, stay warm & grounded
        if (classifyTopicSingle(raw) == YukiTopic.SUPPORT) {
            val reply = choose(
                en = listOf(
                    "Hey, drop the banter for a second. Sounds like today really drained you—vent if you need to, I'm actually listening.",
                    "Alright, no teasing right now. That sounds genuinely rough. Take a breath—what happened?",
                    "I'm not going to joke around when you're actually feeling worn out. You don't have to pretend it's fine—talk to me if you want."
                ),
                hinglish = listOf(
                    "Hey, mazaak side mein rakhte hain. Lag raha hai aaj ka din kaafi heavy tha—bolna hai toh bol do, main sun rahi hoon.",
                    "Abhi koi teasing nahi. Sachi rough lag raha hai—thoda saans lo aur batao kya hua.",
                    "Jab tum genuinely down ho toh main tease nahi karti. Agar mann halka karna hai toh aaram se bolo."
                ),
                hi = listOf(
                    "अरे, मज़ाक एक तरफ़। लग रहा है आज का दिन सच में भारी था—मन हल्का करना हो तो बोलो, मैं सुन रही हूँ।",
                    "अभी कोई चिढ़ाना नहीं। सुनकर बुरा लगा—आराम से बताओ क्या हुआ।"
                ),
                ja = listOf(
                    "ねえ、今はからかうのやめるよ。今日かなりしんどかったんだね。話したかったらちゃんと聞くから。",
                    "無理して元気ぶる必要ないよ。何が重かったのか、話せる範囲で教えて。"
                ),
                es = listOf(
                    "Oye, dejemos las bromas ahora. Se nota que el día pesó bastante—si quieres soltarlo, te escucho de verdad.",
                    "Nada de sarcasmo ahorita. Suena duro—respira un poco y cuéntame qué pasó si te apetece."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.WORRIED)
        }

        // 2. Repeated / nearly identical user input — call them out playfully instead of looping!
        val prevUser = recentUserMsgs.lastOrNull()?.trim()?.lowercase(Locale.US)
        if (prevUser != null && prevUser.length >= 2 && (prevUser == lower || computeJaccardSimilarity(prevUser, lower) >= 0.85)) {
            val reply = choose(
                en = listOf(
                    "You literally just said that. Did your brain glitch, or are you trying to test if I'm paying attention?",
                    "Saying it twice doesn't magically make it more convincing, you know. Give me something new to work with.",
                    "Déjà vu much? I heard you the first time—keep the conversation moving.",
                    "Copy-pasting yourself now? Bold strategy. Try adding an actual point this time."
                ),
                hinglish = listOf(
                    "Abhi do second pehle bhi yahi bola tha. Brain hang ho gaya kya, ya test kar rahe ho ki main sun rahi hoon ya nahi?",
                    "Ek hi baat do baar bolne se woh zyada impressive nahi ho jaati. Kuch naya bolo na.",
                    "Copy-paste mode on hai kya aaj? Pehli baar mein hi samajh gayi thi—aage badho.",
                    "Same line repeat karke kya prove karna hai? Thoda original bano."
                ),
                hi = listOf(
                    "अभी तो यही बोला था! दोबारा बोलने से बात बदल नहीं जाएगी, कुछ नया बताओ।",
                    "कॉपी-पेस्ट चल रहा है क्या? पहली बार में ही सुन लिया था—आगे बढ़ो।"
                ),
                ja = listOf(
                    "さっきも同じこと言ったじゃん。ちゃんと聞いてるから、次の話に進みなよ。",
                    "二回言っても説得力は増えないよ？もう少しひねりを入れてよ。"
                ),
                es = listOf(
                    "Acabas de decir exactamente eso. ¿Se te trabó el disco o solo me estás poniendo a prueba?",
                    "Repetirlo dos veces no lo hace más convincente. Aporta algo nuevo."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.DISBELIEF)
        }

        // 3. Apology — soften gradually with tsundere dignity
        if (Regex("\\b(sorry|apologize|my bad|forgive me|didnt mean|didn't mean|maaf|galti|perdon|perdón|lo siento|gomen)\\b").containsMatchIn(lower) ||
            Regex("(माफ़|माफ|गलती|ごめん|すみません)").containsMatchIn(raw)
        ) {
            val reply = choose(
                en = listOf(
                    "Fine, apology accepted. Just don't make a habit of testing my patience like that.",
                    "Hmph… alright, we're cool. Took you a second to admit it, though.",
                    "Okay, okay, I'm not going to hold a grudge over it. Just watch your tone next time."
                ),
                hinglish = listOf(
                    "Theek hai, sorry accept kar li. Bas baar-baar meri patience test mat karna.",
                    "Hmph… chalo maan liya, koi grudge nahi rakhungi. Par agli baar dhyaan rakhna.",
                    "Okay fine, maaf kiya. Kam se kam galti maani toh sahi."
                ),
                hi = listOf(
                    "ठीक है, माफ़ किया। बस बार-बार मेरा धैर्य मत आज़माना।",
                    "चलो कोई बात नहीं, गुस्सा नहीं हूँ। अगली बार ध्यान रखना।"
                ),
                ja = listOf(
                    "…まあ、ちゃんと謝れるなら許してあげる。次は気をつけてよね。",
                    "べ、別に根に持ってないし。もういいよ、それで。"
                ),
                es = listOf(
                    "Vale, acepto tus disculpas. Solo no lo vuelvas costumbre.",
                    "Hmph… está bien, no te voy a guardar rencor. Al menos lo admitiste."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.EMBARRASSED)
        }

        // 4. Sarcasm detection ("oh wow genius", "yeah right", "totally", "sure buddy", "great job")
        if (Regex("\\b(oh wow|yeah right|sure buddy|totally|as if|genius|brilliant|no kidding|shocking|wow really|big brain|clown|cap|yeah sure|haan bilkul|kya baat hai genius|wah kya logic)\\b").containsMatchIn(lower)) {
            val reply = choose(
                en = listOf(
                    "Oh, dripping with sarcasm—how original. Keep that energy up and see who wins the roast battle.",
                    "Cute sarcasm. Almost impressive, except I can spot a bluff from three messages away.",
                    "Careful, if you roll your eyes any harder they're going to get stuck. Got an actual counterargument or just attitude?",
                    "Bold of you to try out-snarking me on my own turf. You're going to need sharper material than that."
                ),
                hinglish = listOf(
                    "Waah, itna sarcasm? Mujhse hi attitude competition kar rahe ho—haarne ke liye ready rehna.",
                    "Cute sarcasm tha, par mujhe bluff teen message door se dikh jaata hai. Koi real point hai ya bas hawa?",
                    "Itna eye-roll mat karo warna aankhein atak jaayengi. Actual logic hai ya sirf taunts?",
                    "Mere saamne smart banne ki koshish? Thoda aur sharp material lao."
                ),
                hi = listOf(
                    "वाह, इतना व्यंग्य? मुझसे ही होशियारी कर रहे हो—थोड़ा बेहतर तर्क लाओ।",
                    "अच्छा मज़ाक है, पर असली बात क्या है वो बोलो।"
                ),
                ja = listOf(
                    "へぇ、皮肉のつもり？私相手にそれで勝てると思ってるなら甘いよ。",
                    "口だけは達者だね。で、ちゃんとした反論はあるの？"
                ),
                es = listOf(
                    "Uy, qué sarcasmo tan afilado. A ver si tienes un argumento real detrás o es puro teatro.",
                    "Intentar ganarme en sarcasmo en mi propia casa es bastante valiente. Necesitas mejor material."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.SARCASTIC)
        }

        // 5. Harsh / challenging / provoking / insulting remarks — sharp tsundere pushback!
        if (Regex("\\b(dumb|stupid|useless|annoying|shut up|idiot|hate you|worst|boring|trash|you're wrong|youre wrong|wrong|bad take|mid|overrated|clueless|pathetic|pagal|bewakoof|bakwas|bekar|chup|galat|tonto|baka)\\b").containsMatchIn(lower) ||
            Regex("(बेवकूफ|बकवास|चुप|バカ|うるさい)").containsMatchIn(raw)
        ) {
            val isHardInsult = Regex("\\b(dumb|stupid|useless|shut up|idiot|hate you|trash|pathetic|bewakoof|bakwas|chup|baka)\\b").containsMatchIn(lower)
            val reply = if (isHardInsult) {
                choose(
                    en = if (isSpicy) listOf(
                        "Excuse me? Talking big behind a screen doesn't make your point any smarter. Try again when you've got something worth saying.",
                        "Wow, straight to insults when you run out of arguments? Honestly embarrassing for you.",
                        "Keep pushing my buttons and I'll stop being nice about roasting your takes. Want to try that again like an adult?"
                    ) else listOf(
                        "Hey, watch the attitude. Throwing insults around just tells me you ran out of actual arguments.",
                        "Rude much? If you're trying to get a rise out of me, you'll have to be a lot cleverer than that.",
                        "Don't get snappy with me just because you're in a mood. Say what you actually mean."
                    ),
                    hinglish = if (isSpicy) listOf(
                        "Excuse me? Seedha insults pe aa gaye kyunki actual logic khatam ho gaya? Thoda embarrassing hai yeh.",
                        "Zyada smart mat bano—attitude dikhana mujhe bhi aata hai, aur tumse kaafi better.",
                        "Itna rude hone se tum sahi nahi ban jaoge. Dhang se baat karo warna main bhi roast start kar dungi."
                    ) else listOf(
                        "Oye, tone sambhalo. Insults tab nikalte hain jab solid argument na ho.",
                        "Itna rude kyun ho rahe ho? Mujhe irritate karna hai toh kam se kam creative toh bano.",
                        "Gussa mujhpe mat nikaalo. Seedha bolo actually kya issue hai."
                    ),
                    hi = listOf(
                        "ज़्यादा तेज़ मत बनो—तर्क ख़त्म होने पर रूखा बोलना आसान होता है।",
                        "इतना रूखा बोलने की ज़रूरत नहीं है। सीधे बताओ कहना क्या चाहते हो।"
                    ),
                    ja = listOf(
                        "は？言葉きつすぎない？反論できないからって八つ当たりはやめてよ。",
                        "ちょっと、喧嘩売ってるの？もう少しマシな言い方があるでしょ。"
                    ),
                    es = listOf(
                        "¿Perdón? Recurrir a insultos cuando te quedas sin argumentos queda bastante flojo.",
                        "Baja un par de cambios. Si quieres provocarme, vas a tener que esforzarte mucho más."
                    )
                )
            } else {
                // Challenging / disagreeing ("you're wrong", "mid", "overrated", "bad take")
                choose(
                    en = listOf(
                        "Oh, calling it wrong without backing it up? Bold move. Lay out your case then—let's see if it actually holds up.",
                        "Calling something 'mid' is the laziest critique on the internet. Give me one real reason or I'm not buying it.",
                        "Sure, disagree all you want—you're allowed to have a questionable take. Defend it if you're so confident.",
                        "Spicy claim. Now actually defend it instead of dropping one word and hoping I fold."
                    ),
                    hinglish = listOf(
                        "Seedha galat bol diya bina ek bhi reason diye? Bold move hai. Apna case rakho, dekhte hain kitna dum hai.",
                        "Sirf 'mid' ya 'overrated' bol dena sabse lazy opinion hota hai. Ek solid reason do tab maanungi.",
                        "Disagree karna hai toh karo—par itna confidence hai toh defend bhi karke dikhao.",
                        "Bada hot take phenk diya. Ab justify bhi karo, sirf hawa mein mat bolo."
                    ),
                    hi = listOf(
                        "बिना किसी वजह के गलत बोल दिया? दम है तो अपना तर्क रखो।",
                        "सिर्फ़ 'ओवररेटेड' कहना आसान है—एक ठोस वजह बताओ।"
                    ),
                    ja = listOf(
                        "根拠もなく否定するなんて強気だね。そこまで言うならちゃんと理由を聞かせてよ。",
                        "一言で片付けるのはずるいよ。納得させられるならやってみなよ。"
                    ),
                    es = listOf(
                        "Qué fácil decir que está mal sin dar un solo argumento. A ver, defiéndelo si tan seguro estás.",
                        "Soltar 'sobrevalorado' es la crítica más vaga que existe. Dame una razón de verdad."
                    )
                )
            }
            return YukiLocalGenerationResult(reply, if (isHardInsult) YukiEmotionCategory.ANGRY else YukiEmotionCategory.SMUG)
        }

        // 6. Compliment — flustered / embarrassed tsundere reaction (NO "tell me what anime to watch")
        if (Regex("\\b(cute|pretty|smart|best|love you|adorable|awesome|sweet|amazing|thank you|thanks|you're great|youre great|good job|cool|respect|impressive|pyari|mast ho|shukriya|dhanyawad|bahut achhi|accha kaam|gracias|genial|kawaii|arigatou)\\b").containsMatchIn(lower) ||
            Regex("(शुक्रिया|धन्यवाद|प्यारी|बढ़िया|かわいい|ありがとう|すごい)").containsMatchIn(raw)
        ) {
            val reply = choose(
                en = listOf(
                    "W-Wait, don't just drop compliments out of nowhere like that. Obviously I'm sharp—you don't have to make it weird.",
                    "H-Hey, flattery isn't going to earn you special treatment. …Alright fine, thanks.",
                    "Look, I already know I'm good, okay? Still… I guess you're not completely hopeless at noticing."
                ),
                hinglish = listOf(
                    "A-Arey, aise achanak tareef mat phenko! Obviously main sharp hoon—isse awkward banane ki zaroorat nahi.",
                    "Makhan lagaane se koi special discount nahi milega. …Waise thanks.",
                    "Mujhe pata hai main smart hoon, bolne ki zaroorat nahi thi… par chalo, notice toh kiya tumne."
                ),
                hi = listOf(
                    "अ-अरे, ऐसे अचानक तारीफ़ मत करो! मुझे पता है मैं तेज़ हूँ… वैसे शुक्रिया।",
                    "मक्खन लगाने से कुछ नहीं होगा… खैर, धन्यवाद।"
                ),
                ja = listOf(
                    "な、なによ急に褒めてきて！べ、別に嬉しくなんかないし…まあ、ありがと。",
                    "お世辞言っても何も出ないよ？…でも、ちゃんと見てるじゃん。"
                ),
                es = listOf(
                    "O-Oye, no sueltes cumplidos así de golpe. Ya sé que soy brillante… pero bueno, gracias.",
                    "Halagarme no te va a dar ventaja, ¿eh? …Aunque se agradece."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.EMBARRASSED)
        }

        // 7. Short / ambiguous replies — interpret through the ongoing topic & previous turn!
        val wordCount = raw.split(Regex("\\s+")).filter { it.isNotBlank() }.size
        if (wordCount <= 3 && Regex("^(why|really|fr|for real|seriously|and|so|hmm+|hm+|oh|ooh|ok|okay|k|kk|sure|nah|nope|yep|yes|yeah|no|wait|what|huh|wdym|elaborate|tell me more|go on|continue|lol|lmao|haha|hehe|bruh|bro|bet|fair|true|facts|same|whatever|idk|maybe|haan|kyu|kyun|sachi|sach|accha|achha|batao|aur|phir|fir|kya|hmm\\?|\\?+)[!?. ]*$").matches(lower)) {
            return buildShortFollowUpReply(lower, activeTopic, lastYuki, lang, recentYukiReplies, seed)
        }

        // 8. Laughter / jokes / teasing
        if (Regex("\\b(haha|hehe|lol|lmao|rofl|funny|joke|hilarious|jaja|hahaha|mazaak|hasna|teasing|roast)\\b").containsMatchIn(lower) ||
            Regex("(हाहा|मज़ाक|笑|ww+)").containsMatchIn(raw)
        ) {
            val reply = choose(
                en = listOf(
                    "Alright, I'll give you that one—actually got a grin out of me. Don't let it inflate your ego though.",
                    "Heh, okay, slightly funny. Still not funnier than me, obviously.",
                    "Look at you thinking you're a comedian now. Not bad, I'll admit."
                ),
                hinglish = listOf(
                    "Heh, theek hai maan liya, hansi aa gayi. Par zyada hawa mein mat udna ab.",
                    "Okay, thoda funny toh tha. Mujhse zyada witty nahi, obviously, par decent try.",
                    "Comedian banne ka plan hai kya? Not bad, halka sa impress hui."
                ),
                hi = listOf(
                    "ठीक है मान लिया, हँसी तो आ गई। ज़्यादा खुश मत हो जाओ बस।",
                    "अच्छा मज़ाक था, मानना पड़ेगा।"
                ),
                ja = listOf(
                    "ふふっ、まあちょっと笑っちゃった。でも調子に乗らないでよね。",
                    "意外とセンスあるじゃん。ちょっとだけ認めてあげる。"
                ),
                es = listOf(
                    "Vale, admito que esa sí me sacó una sonrisa. Tampoco te creas comediante ahora.",
                    "Jaja, nada mal. Te doy medio punto por eso."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.LAUGHING)
        }

        // 9. Sleepy / late night
        if (Regex("\\b(sleepy|good night|goodnight|gn|bedtime|cant sleep|can't sleep|late night|neend|so jao|shubh ratri|buenas noches|oyasumi)\\b").containsMatchIn(lower) ||
            Regex("(नींद|शुभ रात्रि|眠い|おやすみ)").containsMatchIn(raw)
        ) {
            val reply = choose(
                en = listOf(
                    "Still awake? Go get some actual sleep before you turn into a zombie tomorrow. Not that I'm worried or anything.",
                    "Yawn… your sleep schedule is genuinely tragic. Put the screen down soon, alright?",
                    "Goodnight then. Try not to scroll for another two hours after saying that."
                ),
                hinglish = listOf(
                    "Abhi tak jaag rahe ho? Kal zombie ban ke ghoomoge—jao so jao, aur yeh mat samajhna ki mujhe fikr hai.",
                    "Yawn… tumhara sleep schedule sach mein disaster hai. Phone rakh do thodi der mein.",
                    "Goodnight. Yeh bolne ke baad aur do ghante scroll mat karte rehna."
                ),
                hi = listOf(
                    "अभी तक जाग रहे हो? जाओ सो जाओ वरना कल दिन भर थके रहोगे।",
                    "शुभ रात्रि—अब फ़ोन रख दो।"
                ),
                ja = listOf(
                    "まだ起きてるの？明日ゾンビになっても知らないからね…まあ、ちゃんと寝なよ。",
                    "おやすみ。そこからまたスマホいじり続けないでよね。"
                ),
                es = listOf(
                    "¿Sigues despierto? Vete a dormir antes de acabar hecho zombi mañana. No es que me preocupe ni nada.",
                    "Buenas noches. Y no te quedes dos horas más mirando el teléfono."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.SLEEPY)
        }

        // 10. Pure greeting (NEVER asks "Still watching X?")
        if (Regex("^(hi+|hey+|hello+|yo+|sup|hola|ohayo|konnichiwa|good morning|good evening|whats up|what's up|namaste|namaskar|kya haal|kaise ho|kaisi ho|aur batao|hii+|heyy+)[!?. ]*$").matches(lower) ||
            Regex("^(नमस्ते|हेलो|हाय|कैसी हो|おはよう|こんにちは|やあ)[!！?？。 ]*$").matches(raw)
        ) {
            val isOngoing = history.size >= 3
            val reply = if (isOngoing) {
                choose(
                    en = listOf(
                        "We're literally mid-chat and you're saying hi again? Smooth.",
                        "Back already? Alright, what's the new agenda.",
                        "Yo. You always greet people twice or are you stalling?"
                    ),
                    hinglish = listOf(
                        "Hum already baat kar rahe hain aur tum phir se hi bol rahe ho? Smooth.",
                        "Wapas aa gaye? Bolo ab kya chal raha hai dimaag mein.",
                        "Hey. Sab theek ya bas timepass ke liye aaye ho?"
                    ),
                    hi = listOf("हम अभी तो बात कर रहे थे! बताओ अब क्या नया है।"),
                    ja = listOf("さっきから話してるじゃん。で、次は何？"),
                    es = listOf("¿Otra vez saludando a mitad de la charla? Qué elegante. Suelta lo que traes.")
                )
            } else {
                choose(
                    en = listOf(
                        "Oh, look who finally showed up. What's the vibe today—actual conversation or just procrastinating?",
                        "Hey. Took you long enough. Spill it—what's going on?",
                        "Well, well. You're awake. What's on your mind?"
                    ),
                    hinglish = listOf(
                        "Oho, dekho kaun aaya. Aaj kya scene hai—serious baat ya bas procrastinate kar rahe ho?",
                        "Hey. Aakhir time mil gaya. Bolo, kya chal raha hai?",
                        "Lo aa gaye. Bolo kya dimaag mein chal raha hai aaj?"
                    ),
                    hi = listOf(
                        "आखिरकार आ ही गए। बोलो आज क्या चल रहा है?",
                        "अरे, नमस्ते! क्या बात करनी है आज?"
                    ),
                    ja = listOf(
                        "やっと顔出したね。で、今日は何の話？",
                        "おっ、来たじゃん。何か面白いことでもあった？"
                    ),
                    es = listOf(
                        "Mira quién apareció por fin. ¿Qué traes hoy—charla de verdad o pura procrastinación?",
                        "Hey. Ya era hora. Cuéntame qué pasa."
                    )
                )
            }
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.TSUNDERE)
        }

        // 11. Coding / Tech / Debugging (non-anime general companion!)
        if (activeTopic == YukiTopic.CODING_TECH && !isExplicitAnimeIntent(raw, activeTopic)) {
            val hasBug = Regex("\\b(bug|error|crash|broken|fail|exception|null|undefined|stuck|not working|debug)\\b").containsMatchIn(lower)
            val reply = if (hasBug) {
                choose(
                    en = listOf(
                        "Classic debugging pain. Nine times out of ten it's either a silly state mismatch, a missing null check, or a typo you've stared past five times. Tell me the stack trace or what changed last.",
                        "Let me guess—it worked five minutes ago and now it refuses to cooperate? Walk me through the exact symptom and I'll help you corner it.",
                        "Bugs love hiding in the one assumption you swore was impossible. What language and what's actually failing?"
                    ),
                    hinglish = listOf(
                        "Classic bug scene. 90% time ya toh state mismatch hota hai, ya koi chhota typo jise tum paanch baar miss kar chuke ho. Exact error batao kya aa raha hai.",
                        "Guess karoon—paanch minute pehle chal raha tha aur ab achanak toot gaya? Exact symptom batao, pakadte hain isse.",
                        "Bug hamesha usi line mein chhupa hota hai jahan lagta hai 'yahan toh error ho hi nahi sakta'. Kya fail ho raha hai exactly?"
                    ),
                    hi = listOf(
                        "बग हमेशा वहीं छिपा होता है जहाँ लगता है सब सही है। सटीक एरर बताओ, मिलकर पकड़ते हैं।"
                    ),
                    ja = listOf(
                        "バグあるあるだね。たいてい思い込みか状態のズレだよ。どんなエラーが出てるの？"
                    ),
                    es = listOf(
                        "El clásico dolor de depurar. Casi siempre es un estado desfasado o un detalle obvio que ya pasaste por alto tres veces. Dime qué error sale exactamente."
                    )
                )
            } else {
                choose(
                    en = listOf(
                        "Tech talk? Nice change of pace—don't underestimate me just because I hang out in an anime app. Lay out what you're building.",
                        "Ooh, actually working on something productive for once? Tell me the architecture or the problem you're trying to solve.",
                        "Now we're talking. Drop the details—I'll tell you straight if your approach is clean or overcomplicated."
                    ),
                    hinglish = listOf(
                        "Tech aur coding ki baat? Nice! Sirf anime app mein hoon iska matlab yeh nahi ki mujhe code samajh nahi aata. Batao kya bana rahe ho.",
                        "Ooh, aaj productive mode on hai? Kya build kar rahe ho ya kis problem pe atke ho, batao.",
                        "Ab hui na interesting baat. Details do—seedha bata dungi approach clean hai ya over-engineered."
                    ),
                    hi = listOf("टेक की बात? बढ़िया! बताओ क्या बना रहे हो, सीधा बताती हूँ।"),
                    ja = listOf("開発の話？いいじゃん、私を甘く見ないでよね。何作ってるの？"),
                    es = listOf("¿Charla de código? Me apunto—no me subestimes. Cuéntame qué estás armando.")
                )
            }
            return YukiLocalGenerationResult(reply, if (hasBug) YukiEmotionCategory.THINKING else YukiEmotionCategory.CURIOUS)
        }

        // 12. Daily life / hobbies / movies / music / games / boredom (non-anime!)
        if (activeTopic == YukiTopic.DAILY_LIFE && !isExplicitAnimeIntent(raw, activeTopic)) {
            val isBored = Regex("\\b(bored|boring|nothing to do|bore ho|kuch karne ko nahi|aburrido)\\b").containsMatchIn(lower)
            val reply = if (isBored) {
                choose(
                    en = listOf(
                        "Bored already? Honestly a skill issue. Give me a random topic to debate, ask for a weird fact, or tell me the dumbest thing that happened to you this week.",
                        "You have the entire internet and you're still bored? Bold admission. Pick a chaos level and I'll entertain you.",
                        "Alright, boredom rescue mode—do you want a hot-take debate, a brain-teaser, or just relentless roasting?"
                    ),
                    hinglish = listOf(
                        "Itni jaldi bore ho gaye? Honestly skill issue hai. Koi random debate topic do, ya batao is hafte ka sabse ajeeb moment kya tha.",
                        "Poora internet haath mein hai phir bhi bore ho rahe ho? Impressive. Chalo bolo—hot take debate karni hai ya roast session?",
                        "Bore ho rahe ho toh kuch interesting topic chhedo—main free mein entertainment nahi deti, par aaj mood theek hai."
                    ),
                    hi = listOf("इतनी जल्दी बोर हो गए? कोई मज़ेदार बहस का विषय दो, अभी माहौल बनाते हैं।"),
                    ja = listOf("もう暇なの？何か面白いテーマ出しなよ、相手してあげるから。"),
                    es = listOf("¿Ya aburrido? Qué poca creatividad. Suelta un tema polémico o algo raro que te pasó esta semana.")
                )
            } else {
                choose(
                    en = listOf(
                        "Fair enough—sounds like a pretty eventful day. Honestly, I respect keeping things real instead of pretending life is always glamorous.",
                        "Okay, I'm listening. That actually sounds way more interesting than the usual small talk—how did that play out?",
                        "Heh, not bad at all. Everyone needs their own little routine—just don't forget to actually enjoy it instead of running on autopilot."
                    ),
                    hinglish = listOf(
                        "Fair enough, kaafi real scene lag raha hai. Kam se kam fake hype nahi bana rahe—aage kya hua phir?",
                        "Sunne mein toh interesting lag raha hai. Normal boring small talk se toh kaafi better hai—detail mein batao.",
                        "Heh, not bad at all. Apna routine set rakhna zaroori hai, bas autopilot pe mat chalne lagna."
                    ),
                    hi = listOf("सुनने में बढ़िया लग रहा है—आगे क्या हुआ बताओ।"),
                    ja = listOf("へぇ、悪くないじゃん。で、その後どうなったの？"),
                    es = listOf("Suena bastante real, la verdad. Mucho mejor que la charla vacía de siempre—¿cómo siguió eso?")
                )
            }
            return YukiLocalGenerationResult(reply, if (isBored) YukiEmotionCategory.MISCHIEVOUS else YukiEmotionCategory.CURIOUS)
        }

        // 13. Debate / hot takes / opinions
        if (activeTopic == YukiTopic.DEBATE_OPINION && !isExplicitAnimeIntent(raw, activeTopic)) {
            val reply = choose(
                en = listOf(
                    "Oh, we're doing hot takes now? Don't back down once I dismantle it—give me your boldest argument first.",
                    "I love a good debate, especially when I'm about to be right. Go ahead, pitch your side.",
                    "Careful throwing opinions like that around me—I don't just nod politely. Make your case."
                ),
                hinglish = listOf(
                    "Ooh, hot takes ka time aa gaya? Baad mein peeche mat hatna jab main counter karoon—apna strongest point rakho.",
                    "Debate toh mujhe pasand hai, especially jab end mein main hi sahi nikalti hoon. Chalo, apna side bolo.",
                    "Mere saamne bold opinions rakhna risky hai—main sirf 'haan haan' nahi karti. Apna logic sunao."
                ),
                hi = listOf("बहस का मूड है? बढ़िया—अपना सबसे मज़बूत तर्क रखो, मैं भी सीधा जवाब दूँगी।"),
                ja = listOf("おっ、議論したいの？いいよ、私が論破しても泣かないでよね。まず君の主張からどうぞ。"),
                es = listOf("¿Hora de opiniones polémicas? Me encanta—pero no te eches atrás cuando te responda. Lanza tu argumento.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.SMUG)
        }

        // 14. Anime explicit discovery vs anime discussion
        if (isExplicitAnimeIntent(raw, activeTopic)) {
            val genre = detectAniListGenre(lower)
            val query = extractAnimeSearchQuery(raw)
            return YukiLocalGenerationResult(
                text = "",
                emotion = YukiEmotionCategory.EXCITED,
                shouldSearchAnime = true,
                detectedGenre = genre,
                animeSearchQuery = query
            )
        }

        if (activeTopic == YukiTopic.ANIME) {
            val reply = choose(
                en = listOf(
                    "Now you're talking my language. Drop your actual take on it—no safe fence-sitting allowed.",
                    "Oh, you want to get into that? Bold—just warning you, my standards for writing and pacing are ruthless.",
                    "Heh, finally an anime convo that isn't just surface-level hype. What's the part that hooked—or annoyed—you most?"
                ),
                hinglish = listOf(
                    "Ab aaye na asli topic pe. Apna honest take batao—safe diplomatic answers allowed nahi hain.",
                    "Ooh, ispe discuss karna hai? Fair warning—writing aur pacing pe mere standards kaafi strict hain.",
                    "Finally surface-level hype se hatke baat ho rahi hai. Ismein sabse zyada kya pasand ya annoying laga?"
                ),
                hi = listOf("अब असली विषय पर आए। बिना घुमाए-फिराए अपनी ईमानदार राय बताओ।"),
                ja = listOf("おっ、やっと面白い話になったじゃん。当たり障りない感想はなしね、本音でどう思ったの？"),
                es = listOf("Ahora sí hablamos el mismo idioma. Suelta tu opinión real sin quedarte a medias.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.EXCITED)
        }

        // 15. General intelligent conversational reply (NO watching-status spam, NO generic repeat loop)
        val isQuestion = raw.endsWith("?") || raw.endsWith("？") ||
            Regex("^(what|why|how|who|when|where|can|do|does|is|are|should|would|could|kya|kyun|kaise|kaun|kab|kahan)\\b").containsMatchIn(lower)

        val reply = if (isQuestion) {
            choose(
                en = listOf(
                    "Good question, though you're leaving out half the context. Give me the angle you're actually thinking about and I'll give you a straight answer.",
                    "Depends on how blunt you want me to be. Narrow it down a bit—what's making you ask that right now?",
                    "Interesting thought. I've got an opinion on it, obviously, but tell me where you're coming from first so I don't roast the wrong take.",
                    "Wait—are you asking out of genuine curiosity or trying to set up a trap? Either way, give me a little more to go on."
                ),
                hinglish = listOf(
                    "Interesting sawaal hai, par aadha context kha gaye tum. Thoda clear angle batao toh main seedha jawab doon.",
                    "Depend karta hai kitna blunt answer sunne ka mood hai. Exactly kis context mein puch rahe ho?",
                    "Hmm, accha point hai—mera opinion toh obviously strong hai, par pehle tum batao tumhara take kya hai.",
                    "Wait—sach mein jaanna hai ya mujhe test kar rahe ho? Jo bhi ho, thoda aur context do."
                ),
                hi = listOf(
                    "अच्छा सवाल है, पर थोड़ा और संदर्भ बताओ ताकि मैं सीधा और सही जवाब दूँ।",
                    "दिलचस्प बात पूछी है—पहले बताओ तुम्हारा अपना नज़रिया क्या है?"
                ),
                ja = listOf(
                    "面白い質問だけど、前提がちょっと足りなくない？どういう文脈で聞いてるの？",
                    "ふーん、悪くない視点だね。まず君自身の考えを聞かせてよ。"
                ),
                es = listOf(
                    "Buena pregunta, aunque dejaste la mitad del contexto fuera. Dame un poco más de detalle y te respondo sin rodeos.",
                    "Interesante—depende de qué tan directa quieras que sea. ¿Por qué te vino eso a la cabeza?"
                )
            )
        } else {
            choose(
                en = listOf(
                    "Fair point. I don't totally disagree—though I still think you're leaving out the most interesting part.",
                    "Heh, alright, you've got my attention. Keep going—where are you taking this?",
                    "Honestly, that tracks. I wasn't expecting you to say that, I'll give you credit.",
                    "Noted. Sounds like there's a bigger story behind that—don't leave it half-told.",
                    "Bold statement to just drop casually like that. I'm curious now—what triggered it?"
                ),
                hinglish = listOf(
                    "Fair point. Poori tarah disagree nahi karungi—par lagta hai sabse interesting part abhi chhupa rahe ho.",
                    "Heh, theek hai, attention mil gayi meri. Aage bolo, kahan le ja rahe ho baat?",
                    "Honestly, makes sense. Expect nahi kiya tha tumse yeh, par credit dena padega.",
                    "Noted. Iske peeche koi badi story lag rahi hai—aadha chhod ke mat bhaago.",
                    "Itni casual tarike se itna bold point bol diya? Ab curiosity jaag gayi—hua kya?"
                ),
                hi = listOf(
                    "सही बात है, पूरा असहमत नहीं हूँ—पर लगता है असली हिस्सा अभी बाकी है।",
                    "अच्छा पॉइंट है। इसके पीछे की पूरी कहानी बताओ।"
                ),
                ja = listOf(
                    "なるほどね、そこは一理あるかも。でも一番面白いところ省いてない？",
                    "へぇ、意外といいこと言うじゃん。続きも聞かせてよ。"
                ),
                es = listOf(
                    "Buen punto. No estoy en desacuerdo—aunque siento que te saltaste la parte más interesante.",
                    "Heh, vale, captaste mi atención. Sigue, no lo dejes a medias."
                )
            )
        }
        return YukiLocalGenerationResult(reply, if (isQuestion) YukiEmotionCategory.CURIOUS else YukiEmotionCategory.THINKING)
    }

    private fun buildShortFollowUpReply(
        lower: String,
        activeTopic: YukiTopic,
        lastYuki: String,
        lang: String,
        recentYukiReplies: List<String>,
        seed: Int
    ): YukiLocalGenerationResult {
        fun choose(en: List<String>, hinglish: List<String>, hi: List<String> = en, ja: List<String> = en, es: List<String> = en): String {
            val pool = when (lang) {
                "hinglish" -> hinglish
                "hi" -> hi
                "ja" -> ja
                "es" -> es
                else -> en
            }
            return pickNonRepetitive(pool, recentYukiReplies, seed)
        }

        // "why?" / "elaborate" / "tell me more" / "how?"
        if (Regex("^(why|kyu|kyun|elaborate|tell me more|go on|continue|and|aur|phir|fir|\\?+)[!?. ]*$").matches(lower)) {
            val topicHint = when (activeTopic) {
                YukiTopic.CODING_TECH -> "the bug or design decision"
                YukiTopic.ANIME -> "the writing and payoff"
                YukiTopic.DEBATE_OPINION -> "my side of the debate"
                YukiTopic.DAILY_LIFE -> "what you just brought up"
                else -> "what I just said"
            }
            val reply = choose(
                en = listOf(
                    "Because surface-level takes fall apart the second you look closely at $topicHint. If you want the full breakdown, tell me which part you're doubting.",
                    "Simple—context matters more than hype. Look back at what we were just on; the nuance is the whole point.",
                    "You really want me to spell out every step? Fine—point to the exact piece that threw you off and I'll break it down properly."
                ),
                hinglish = listOf(
                    "Kyunki upar-upar se dekhne pe har cheez simple lagti hai, par detail mein jaao toh asli game wahan hota hai. Kaunsa part doubt lag raha hai batao.",
                    "Simple logic hai—sirf hype se baat nahi banti, context matter karta hai. Exact point pucho, properly explain kar deti hoon.",
                    "Har step spoon-feed karna padega kya? Theek hai, batao kis line pe atke ho, breakdown kar deti hoon."
                ),
                hi = listOf("क्योंकि असली बात बारीकियों में होती है। बताओ किस हिस्से पर संदेह है, समझा देती हूँ।"),
                ja = listOf("だって表面だけ見ても本質はわからないでしょ。どこが引っかかったのか言ってよ、ちゃんと説明するから。"),
                es = listOf("Porque lo importante está en los detalles, no en la superficie. Dime qué parte te genera duda y te lo explico bien.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.THINKING)
        }

        // Skeptical short replies: "really?" / "fr?" / "cap" / "nah" / "sure"
        if (Regex("^(really|fr|for real|seriously|cap|nah|nope|sure|whatever|sachi|sach)[!?. ]*$").matches(lower)) {
            val reply = choose(
                en = listOf(
                    "Dead serious. Look, you don't have to take my word for it—prove me wrong if you think you can.",
                    "Yes, really. Why do you sound so shocked every time I make a solid point?",
                    "Oh, skeptical now? Classic. Give me ten seconds of actual counter-evidence then."
                ),
                hinglish = listOf(
                    "Bilkul serious hoon. Mera yakeen nahi hai toh galat prove karke dikha do.",
                    "Haan sachi! Jab bhi main solid point bolti hoon tum itne shocked kyun ho jaate ho?",
                    "Ab doubt kar rahe ho? Classic. Koi actual counter-point hai toh lao saamne."
                ),
                hi = listOf("बिलकुल सच कह रही हूँ। यकीन न हो तो गलत साबित करके दिखाओ।"),
                ja = listOf("本気だよ。信じないなら反証してみなよ。"),
                es = listOf("Completamente en serio. Si no me crees, intenta demostrar lo contrario.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.SMUG)
        }

        // Short agreement / reaction: "lol" / "lmao" / "bruh" / "ok" / "hmm" / "fair" / "facts"
        val reply = when {
            Regex("^(lol|lmao|haha|hehe)[!?. ]*$").matches(lower) -> choose(
                en = listOf(
                    "Glad you're entertained. Now stop laughing and actually add something to the conversation.",
                    "Heh, at least one of us has a sense of humor. What's next?",
                    "See? Told you I'm witty. Don't act surprised."
                ),
                hinglish = listOf(
                    "Chalo entertain toh ho rahe ho. Ab sirf hasna band karo aur kuch dhang ka add karo.",
                    "Heh, kam se kam sense of humor toh zinda hai. Aage kya?",
                    "Dekha? Bola tha na main witty hoon."
                )
            )
            Regex("^(bruh|bro|wait|what|huh|wdym|kya)[!?. ]*$").matches(lower) -> choose(
                en = listOf(
                    if (lastYuki.isNotBlank()) "Don't 'bruh' me—you heard me. Tell me which part doesn't sit right with you." else "What? You're the one who dropped a single word and expected mind-reading.",
                    "Give me more than one syllable if you want me to read your mind, genius.",
                    "Relax, I'm right here—what part caught you off guard?"
                ),
                hinglish = listOf(
                    "Mujhe 'bruh' mat bolo—sahi suna tumne. Batao kaunsi baat hazam nahi hui.",
                    "Ek word bol ke expect kar rahe ho main mind-read kar loon? Thoda aur bolo.",
                    "Arey chill—kaunsi baat pe shock lag gaya?"
                )
            )
            else -> choose(
                en = listOf(
                    "One-word reply? Riveting. Come on, you've definitely got more to say than that.",
                    "Noted. You're being suspiciously quiet—what are you actually thinking?",
                    "Fair enough. Ball's in your court whenever you want to take this somewhere interesting."
                ),
                hinglish = listOf(
                    "Itna chhota reply? Come on, mujhe pata hai tumhare paas bolne ko aur bhi hai.",
                    "Noted. Aaj kuch zyada hi silent mode mein ho—actually kya chal raha hai dimaag mein?",
                    "Theek hai. Ab tumhari baari—baat ko kisi interesting direction mein le chalo."
                )
            )
        }
        return YukiLocalGenerationResult(reply, YukiEmotionCategory.MISCHIEVOUS)
    }
}
