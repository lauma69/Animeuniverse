package com.example.model

import java.util.Locale

enum class YukiLanguagePreset(
    val code: String,
    val label: String,
    val shortLabel: String
) {
    ENGLISH("en", "English", "EN"),
    HINGLISH("hinglish", "Hinglish", "Hinglish"),
    HINDI("hi", "हिंदी", "हिंदी"),
    JAPANESE("ja", "日本語", "日本語"),
    SPANISH("es", "Español", "ES")
}

sealed interface YukiLanguageIntent {
    data object None : YukiLanguageIntent
    data object AskToChange : YukiLanguageIntent
    data class SetLanguage(val languageCode: String) : YukiLanguageIntent
}

object YukiLanguageHelper {

    private val KNOWN_CUSTOM_LANGUAGES = listOf(
        "french" to "French",
        "german" to "German",
        "korean" to "Korean",
        "tamil" to "Tamil",
        "telugu" to "Telugu",
        "marathi" to "Marathi",
        "bengali" to "Bengali",
        "bangla" to "Bengali",
        "gujarati" to "Gujarati",
        "punjabi" to "Punjabi",
        "urdu" to "Urdu",
        "malayalam" to "Malayalam",
        "kannada" to "Kannada",
        "indonesian" to "Indonesian",
        "portuguese" to "Portuguese",
        "arabic" to "Arabic",
        "russian" to "Russian",
        "italian" to "Italian",
        "turkish" to "Turkish",
        "chinese" to "Chinese",
        "mandarin" to "Chinese",
        "thai" to "Thai",
        "vietnamese" to "Vietnamese",
        "tagalog" to "Tagalog",
        "filipino" to "Filipino"
    )

    fun normalizeLanguage(raw: String?): String {
        val clean = raw?.trim().orEmpty()
        if (clean.isEmpty()) return ""
        val lower = clean.lowercase(Locale.US)
        return when {
            lower == "en" || lower == "eng" || lower == "english" -> "en"
            lower == "hinglish" || lower == "hindi english" || lower == "hindi-english" -> "hinglish"
            lower == "hi" || lower == "hindi" || clean == "हिंदी" || clean == "हिन्दी" -> "hi"
            lower == "ja" || lower == "jp" || lower == "japanese" || lower == "nihongo" || clean == "日本語" -> "ja"
            lower == "es" || lower == "spanish" || lower == "espanol" || lower == "español" -> "es"
            else -> {
                KNOWN_CUSTOM_LANGUAGES.firstOrNull { it.first == lower }?.second
                    ?: clean.replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale.US) else it.toString() }.take(32)
            }
        }
    }

    fun displayLabel(code: String?): String {
        val norm = normalizeLanguage(code)
        if (norm.isEmpty()) return "Language"
        return YukiLanguagePreset.entries.firstOrNull { it.code == norm }?.label ?: norm
    }

    fun parseLanguageIntent(rawMessage: String, awaitingInitialChoice: Boolean): YukiLanguageIntent {
        val trimmed = rawMessage.trim()
        if (trimmed.isEmpty()) return YukiLanguageIntent.None
        val lower = trimmed.lowercase(Locale.US)

        // Direct preset or short language reply (especially during first-run onboarding)
        val directMatch = matchSingleLanguageToken(trimmed, lower)
        if (directMatch != null && (awaitingInitialChoice || trimmed.split(Regex("\\s+")).size <= 3)) {
            return YukiLanguageIntent.SetLanguage(directMatch)
        }

        // Explicit language switch requests in any turn
        val switchCue = Regex(
            "(change|switch|set|use|talk|speak|chat|reply|respond|bolo|bol|baat|bhasha|language|lang)"
        ).containsMatchIn(lower) || Regex("(भाषा|बदल|हिंदी में|हिन्दी में|日本語で|español)").containsMatchIn(trimmed)

        if (switchCue) {
            val mentioned = findMentionedLanguage(trimmed, lower)
            if (mentioned != null) {
                return YukiLanguageIntent.SetLanguage(mentioned)
            }
            if (Regex("\\b(change|switch|different|other|reset|badlo|badal)\\b.*\\b(language|lang|bhasha)\\b|\\b(language|lang|bhasha)\\b.*\\b(change|switch|badlo|badal)\\b|भाषा बदल").containsMatchIn(lower)) {
                return YukiLanguageIntent.AskToChange
            }
        }

        return YukiLanguageIntent.None
    }

    private fun matchSingleLanguageToken(trimmed: String, lower: String): String? {
        val cleaned = lower.replace(Regex("[^a-z\\s]"), " ").replace(Regex("\\s+"), " ").trim()
        return when {
            cleaned in setOf("en", "eng", "english", "in english") -> "en"
            cleaned in setOf("hinglish", "in hinglish", "hindi english") -> "hinglish"
            cleaned in setOf("hi", "hindi", "in hindi") || trimmed == "हिंदी" || trimmed == "हिन्दी" -> "hi"
            cleaned in setOf("ja", "jp", "japanese", "in japanese", "nihongo") || trimmed == "日本語" -> "ja"
            cleaned in setOf("es", "spanish", "espanol", "in spanish") || lower == "español" -> "es"
            else -> KNOWN_CUSTOM_LANGUAGES.firstOrNull { cleaned == it.first || cleaned == "in ${it.first}" }?.second
        }
    }

    private fun findMentionedLanguage(trimmed: String, lower: String): String? {
        return when {
            Regex("\\bhinglish\\b").containsMatchIn(lower) -> "hinglish"
            Regex("\\b(hindi|devanagari)\\b").containsMatchIn(lower) || trimmed.contains("हिंदी") || trimmed.contains("हिन्दी") -> "hi"
            Regex("\\benglish\\b").containsMatchIn(lower) -> "en"
            Regex("\\b(japanese|nihongo)\\b").containsMatchIn(lower) || trimmed.contains("日本語") -> "ja"
            Regex("\\b(spanish|espanol|español)\\b").containsMatchIn(lower) -> "es"
            else -> KNOWN_CUSTOM_LANGUAGES.firstOrNull { Regex("\\b${it.first}\\b").containsMatchIn(lower) }?.second
        }
    }

    fun detectLanguageFromText(rawMessage: String): String {
        val trimmed = rawMessage.trim()
        if (Regex("[\\u0900-\\u097F]").containsMatchIn(trimmed)) return "hi"
        if (Regex("[\\u3040-\\u30FF\\u4E00-\\u9FFF]").containsMatchIn(trimmed)) return "ja"
        val lower = trimmed.lowercase(Locale.US)
        val hinglishHits = Regex(
            "\\b(bhai|yaar|koi|accha|achha|acha|batao|bata|dekhu|dekhna|dekho|kya|hai|hain|mujhe|mera|meri|nahi|nahin|haan|karo|kaise|kaisa|mast|baat|kar|tum|aap|ya|aur|bahut|badiya|badhiya|abhi|thoda|kuch|chahiye|pasand|samajh|bol|bolo|dost|bro)\\b"
        ).findAll(lower).count()
        if (hinglishHits >= 2) return "hinglish"
        val spanishHits = Regex(
            "\\b(hola|que|qué|como|cómo|recomienda|recomiéndame|ver|quiero|bueno|gracias|por favor|algo|mejor|anime para)\\b"
        ).findAll(lower).count()
        if (spanishHits >= 2) return "es"
        return "en"
    }

    fun firstAskLanguageMessage(): String =
        "Hey! Before we start—which language should I talk to you in? Pick one below or type any language you want, and I'll remember it until you change it."

    fun askChangeLanguageMessage(currentLang: String): String = when (normalizeLanguage(currentLang)) {
        "hinglish" -> "Sure! Kaunsi language mein baat karni hai? Neeche se choose karo ya koi bhi language type kar do—main yaad rakhungi."
        "hi" -> "ठीक है! किस भाषा में बात करनी है? नीचे से चुन लो या कोई भी भाषा लिख दो—मैं याद रखूँगी।"
        "ja" -> "いいよ！どの言語で話そうか？下から選ぶか、好きな言語を教えてね。"
        "es" -> "¡Claro! ¿En qué idioma quieres que hablemos? Elige uno abajo o escribe el que prefieras y lo recordaré."
        else -> "Sure—which language do you want me to switch to? Pick one below or type any language you prefer."
    }

    fun welcomeMessage(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "Hmph, finally yaad aaya mujhse baat karne ka? Anime recommendations, watchlist advice, ya kuch bhi puchna ho toh bolo! (¬‿¬)"
        "hi" -> "हम्फ, आखिरकार मुझसे बात करने का समय मिल ही गया? एनीमे रिकमेंडेशन या वॉचलिस्ट के बारे में जो पूछना है पूछो! (¬‿¬)"
        "ja" -> "べ、別に待ってたわけじゃないんだからね！おすすめアニメでもウォッチリストのことでも、なんでも聞いてよ。(¬‿¬)"
        "es" -> "Hmph, ¿por fin decidiste hablar conmigo? Pídeme recomendaciones de anime o ayuda con tu lista cuando quieras. (¬‿¬)"
        else -> "Hmph, finally decided to talk to me? Ask me for anime recommendations, watchlist advice, or anything about Anime Universe. (¬‿¬)"
    }

    fun languageConfirmedReply(langCode: String): String {
        val norm = normalizeLanguage(langCode)
        return when (norm) {
            "hinglish" -> "Done! Ab se main tumse Hinglish mein hi baat karungi aur yeh yaad rakhungi jab tak tum change na karo. Batao, kis type ka anime dekhne ka mood hai? (¬‿¬)"
            "hi" -> "पक्का! अब से मैं तुमसे हिंदी में ही बात करूँगी और जब तक तुम बदलो नहीं, यही याद रखूँगी। बताओ, आज किस तरह का एनीमे देखना है? (¬‿¬)"
            "ja" -> "了解！これからは日本語で話すね、変更するまでちゃんと覚えておくよ。今日はどんなアニメが見たい気分？(¬‿¬)"
            "es" -> "¡Hecho! A partir de ahora te hablaré en español y lo recordaré hasta que lo cambies. ¿Qué tipo de anime te apetece ver hoy? (¬‿¬)"
            "en" -> "Got it! I'll stick to English and remember it until you change it. So, what kind of anime are you in the mood for? (¬‿¬)"
            else -> "Got it! I'll remember $norm and talk to you in $norm until you change it. What anime are you in the mood for? (¬‿¬)"
        }
    }

    fun resetMemoryReply(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "Lo, memory bilkul clean kar di! Fresh start—batao ab kis vibe ya genre ka anime dekhna hai?"
        "hi" -> "लो, मेमोरी बिल्कुल साफ कर दी! नई शुरुआत—बताओ अब किस मूड या जॉनर का एनीमे देखना है?"
        "ja" -> "メモリをリセットしたよ！心機一転、今はどんなジャンルのアニメが気になってる？"
        "es" -> "¡Memoria reiniciada! Empezamos de cero—dime qué género o estilo de anime te provoca ver."
        else -> "Memory wiped clean! Starting fresh—tell me what vibe or genre you feel like watching."
    }

    fun inputPlaceholder(langCode: String, enabled: Boolean): String {
        if (!enabled) return "Enable Yuki in Settings to chat"
        return when (normalizeLanguage(langCode)) {
            "hinglish" -> "Yuki ko message likho…"
            "hi" -> "युकी को संदेश लिखें…"
            "ja" -> "ユキにメッセージ…"
            "es" -> "Escribe a Yuki…"
            "" -> "Pick a language or type one…"
            else -> "Message Yuki…"
        }
    }

    fun distressReply(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "Hey… mazaak side mein rakhte hain. Sachi sorry aaj ka din heavy lag raha hai—thoda baat karni hai, ya main koi warm aur comforting slice-of-life anime suggest karoon mood fresh karne ke liye?"
        "hi" -> "अरे… मज़ाक एक तरफ़ रखते हैं। सुनकर बुरा लगा कि आज का दिन भारी था—थोड़ा मन हल्का करना चाहते हो, या मैं कोई सुकून देने वाला slice-of-life एनीमे बताऊँ?"
        "ja" -> "ねえ…今はからかうのはやめるね。大変な一日だったんだね。少し話を聞こうか、それとも心が落ち着く優しい日常アニメを探そうか？"
        "es" -> "Oye… dejemos las bromas por un momento. Siento mucho que hoy haya sido un día pesado—¿quieres desahogarte o prefieres un anime cálido y relajante para despejarte?"
        else -> "Hey… drop the jokes for a second. I'm really sorry today's been heavy on you—want to vent for a bit, or should I find a warm, comforting slice-of-life show to take your mind off things?"
    }

    fun apologyReply(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "…Theek hai, sorry accept kar li. Bas baar-baar meri patience test mat karna, okay? Ab batao kis anime ki baat kar rahe the?"
        "hi" -> "…ठीक है, माफ़ किया। बस बार-बार मेरा धैर्य मत आज़माना, समझे? अब बताओ किस एनीमे की बात चल रही थी?"
        "ja" -> "…べ、別に気にしてないし、許してあげる。でも次からは気をつけてよね？で、どのアニメの話だったっけ？"
        "es" -> "…Está bien, acepto tus disculpas. Solo no vuelvas a tentar mi paciencia, ¿vale? Ahora dime, ¿de qué anime hablábamos?"
        else -> "…Fine, I accept your apology. Just don't make a habit of testing my patience, okay? Now what anime were we talking about?"
    }

    fun complimentReply(langCode: String, isMild: Boolean): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> if (isMild) {
            "A-Arey, aise achanak tareef mat kiya karo! …Thanks waise. Ab batao aage kya dekhna hai. (⁄ ⁄•⁄ω⁄•⁄ ⁄)"
        } else {
            "H-Hey! Aise random compliments mat maaro—main bas apne kaam mein genuinely achhi hoon! …W-Waise thanks. (⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)"
        }
        "hi" -> if (isMild) {
            "अ-अरे, ऐसे अचानक तारीफ़ मत करो! …वैसे शुक्रिया। अब बताओ आगे क्या देखना है। (⁄ ⁄•⁄ω⁄•⁄ ⁄)"
        } else {
            "हे-हे! ऐसे अचानक तारीफ़ मत उछालो—मैं बस अपने काम में सच में अच्छी हूँ! …वैसे थैंक्स। (⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)"
        }
        "ja" -> "な、なによ急に褒めてきて！べ、別に嬉しくなんかないんだからね…ありがと。(⁄ ⁄•⁄ω⁄•⁄ ⁄)"
        "es" -> "¡O-Oye! No sueltes cumplidos así de la nada—¡solo soy buena en lo que hago! …P-Pero gracias. (⁄ ⁄•⁄ω⁄•⁄ ⁄)"
        else -> if (isMild) {
            "W-Wait, don't say stuff like that out of nowhere! …Thanks though. Tell me what you want to watch next. (⁄ ⁄•⁄ω⁄•⁄ ⁄)"
        } else {
            "H-Hey! Don't throw compliments at me like that—I'm obviously just good at my job, that's all! …B-But thanks. (⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)"
        }
    }

    fun provocationReply(langCode: String, isSpicy: Boolean): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> if (isSpicy) {
            "Excuse me?! Itne bade dialogue us insaan se jisne apni aadhi watchlist bhi khatam nahi ki. Thoda tameez se pucho next time. (¬_¬)"
        } else {
            "Hey, itna rude kyun? Aur tang kiya na toh sirf filler arcs recommend karungi. Chill karo aur batao actually kya chahiye."
        }
        "hi" -> "सुनो, इतना रूखा बोलने की ज़रूरत नहीं है! ज़्यादा चिढ़ाओगे तो सिर्फ़ फिलर एपिसोड बताऊँगी। शांत हो जाओ और बताओ क्या चाहिए। (¬_¬)"
        "ja" -> "ちょっと、ひどくない？あんまりからかうとフィラー回しかおすすめしないからね。落ち着いて何が知りたいか言ってよ。(¬_¬)"
        "es" -> "¿Perdón? Qué atrevido para alguien que ni ha terminado la mitad de su lista. Respira hondo y dime qué quieres de verdad. (¬_¬)"
        else -> if (isSpicy) {
            "Excuse me?! Bold words for someone who still hasn't finished half their watchlist. Try asking nicely next time. (¬_¬)"
        } else {
            "Hey, rude much? Keep pushing my buttons and I'll recommend you nothing but filler arcs. Take a breath and tell me what you actually want."
        }
    }

    fun laughterReply(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "Heh, theek hai, maan liya hansi toh aa gayi. Par zyada hawa mein mat udna! (≧▽≦)"
        "hi" -> "हेह, ठीक है मान लिया, हँसी तो आ गई। पर ज़्यादा खुश मत हो जाओ! (≧▽≦)"
        "ja" -> "ふふっ、まあちょっと笑っちゃったけど…調子に乗らないでよね！(≧▽≦)"
        "es" -> "Jaja, vale, admito que me hiciste reír. ¡Pero no te lo creas demasiado! (≧▽≦)"
        else -> "Heh, alright, I'll admit that got a laugh out of me. Don't let it go to your head though! (≧▽≦)"
    }

    fun sleepyReply(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "Yawn… abhi tak jaag rahe ho? Kal neend aaye toh mujhe blame mat karna—haan, sone se pehle ek cozy episode chalta hai."
        "hi" -> "उबासी… अभी तक जाग रहे हो? कल नींद आए तो मुझे दोष मत देना—वैसे सोने से पहले एक हल्का-फुल्का एपिसोड चल सकता है।"
        "ja" -> "ふわぁ…まだ起きてるの？明日眠くても知らないからね。まあ、寝る前に優しい1話くらいならいいけど。"
        "es" -> "Bostezo… ¿sigues despierto? No me culpes mañana si tienes sueño—aunque un episodio tranquilo antes de dormir no hace daño."
        else -> "Yawn… still awake? Don't blame me when you're tired tomorrow—unless it's just one cozy episode before bed."
    }

    fun greetingReply(langCode: String, watchingTitle: String?): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> if (watchingTitle != null) {
            "Oho, dekho kaun aaya! Abhi bhi $watchingTitle dekh rahe ho, ya koi naya anime dhoondhna hai?"
        } else {
            "Lo, aakhir aa hi gaye! Koi solid anime pick chahiye, ya bas mera taste test karne aaye ho? (¬‿¬)"
        }
        "hi" -> if (watchingTitle != null) {
            "अरे, देखो कौन आया! अभी भी $watchingTitle देख रहे हो, या कोई नया एनीमे ढूँढना है?"
        } else {
            "चलो, आखिर आ ही गए! कोई बढ़िया एनीमे चाहिए या बस मेरा टेस्ट परखने आए हो? (¬‿¬)"
        }
        "ja" -> if (watchingTitle != null) {
            "おっ、やっと来たね。まだ『$watchingTitle』の途中？それとも新しいアニメ探し？"
        } else {
            "やっと顔を出したね。おすすめアニメを探しに来たの？(¬‿¬)"
        }
        "es" -> if (watchingTitle != null) {
            "Mira quién apareció. ¿Sigues viendo $watchingTitle o buscas algo nuevo hoy?"
        } else {
            "Por fin pasaste por aquí. ¿Buscas una buena recomendación de anime o vienes a poner a prueba mi gusto? (¬‿¬)"
        }
        else -> if (watchingTitle != null) {
            "Oh, look who showed up. Still making your way through $watchingTitle, or are you hunting for something new?"
        } else {
            "Well, look who finally stopped by. Looking for a sharp anime pick, or just here to test my taste? (¬‿¬)"
        }
    }

    fun librarySummaryReply(langCode: String, total: Int, completed: Int, topWatching: String): String =
        when (normalizeLanguage(langCode)) {
            "hinglish" -> when {
                total == 0 -> "Tumhari library abhi bilkul khaali hai! Koi genre ya vibe batao, main abhi mast shows suggest karti hoon."
                topWatching.isNotEmpty() -> "Tumne $total shows track kiye hain ($completed completed) aur abhi $topWatching dekh rahe ho. Koi complete karna hai ya naya recommendation chahiye?"
                else -> "Tumne $total shows track kiye hain aur $completed complete kar liye! Next banger anime suggest karoon?"
            }
            "hi" -> when {
                total == 0 -> "तुम्हारी लाइब्रेरी अभी खाली है! कोई जॉनर या मूड बताओ, मैं तुरंत बढ़िया एनीमे बताती हूँ।"
                topWatching.isNotEmpty() -> "तुमने $total शो ट्रैक किए हैं ($completed पूरे हो चुके हैं) और अभी $topWatching देख रहे हो। कोई पूरा करना है या नया सुझाव चाहिए?"
                else -> "तुमने $total शो ट्रैक किए हैं जिनमें से $completed पूरे हो चुके हैं! अगला बेहतरीन एनीमे बताऊँ?"
            }
            "ja" -> when {
                total == 0 -> "ライブラリがまだ空っぽだよ！好きなジャンルや気分を教えてくれたらすぐ探すよ。"
                topWatching.isNotEmpty() -> "今${total}作品登録してて（完了${completed}作品）、視聴中は${topWatching}だね。続きを見る？それとも新作を探す？"
                else -> "${total}作品登録してて、${completed}作品見終わってるね！次に見るおすすめを探そうか？"
            }
            "es" -> when {
                total == 0 -> "¡Tu biblioteca está vacía todavía! Dime un género o estilo y lo soluciono enseguida."
                topWatching.isNotEmpty() -> "Tienes $total animes registrados ($completed completados) y estás viendo $topWatching. ¿Seguimos con uno o te recomiendo algo nuevo?"
                else -> "Llevas $total animes registrados con $completed completados. ¿Quieres que te recomiende tu próxima obsesión?"
            }
            else -> when {
                total == 0 -> "Your library's looking pretty empty so far! Tell me a genre or vibe you're into and I'll fix that right away."
                topWatching.isNotEmpty() -> "You've got $total shows tracked ($completed completed) and you're currently watching $topWatching. Need a nudge to finish one or want a fresh recommendation?"
                else -> "You've tracked $total shows with $completed completed! Want me to recommend your next obsession based on your taste?"
            }
        }

    fun addFoundReply(langCode: String, title: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "$title mil gaya! Neeche Confirm tap karo aur main library mein add kar dungi—tumhari permission ke bina list touch nahi karti."
        "hi" -> "$title मिल गया! नीचे Confirm दबाओ तो मैं इसे लाइब्रेरी में जोड़ दूँगी—तुम्हारी अनुमति के बिना लिस्ट नहीं बदलती।"
        "ja" -> "『$title』を見つけたよ！下の「Confirm」を押してくれたらライブラリに追加するね。"
        "es" -> "¡Encontré $title! Pulsa Confirmar abajo y lo añado a tu biblioteca—no cambio tu lista sin tu permiso."
        else -> "Found $title! Tap Confirm below and I'll add it to your library—I won't touch your list without your okay."
    }

    fun discoveryReply(langCode: String, genre: String?, topTitle: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> if (genre != null) {
            "Ooh, $genre? Badhiya taste hai—$topTitle se start karo, ya neeche ke verified picks dekho!"
        } else {
            "Hmph, mujhpe chhod do. $topTitle se shuru hone wale verified matches nikaale hain—kisi bhi card pe tap karke details dekho!"
        }
        "hi" -> if (genre != null) {
            "वाह, $genre? बढ़िया पसंद है—$topTitle से शुरुआत करो, या नीचे के वेरिफ़ाइड सुझाव देखो!"
        } else {
            "मुझ पर छोड़ दो! $topTitle से शुरू होने वाले वेरिफ़ाइड एनीमे निकाले हैं—किसी भी कार्ड पर टैप करके जानकारी देखो।"
        }
        "ja" -> if (genre != null) {
            "おっ、$genre いいね！まずは『$topTitle』からチェックしてみて！"
        } else {
            "任せて！『$topTitle』をはじめ、おすすめの作品をピックアップしたからカードをタップしてみてね。"
        }
        "es" -> if (genre != null) {
            "Ooh, ¿$genre? Buen gusto—empieza con $topTitle o mira estas opciones verificadas que traje para ti."
        } else {
            "Déjamelo a mí. Traje coincidencias verificadas empezando por $topTitle—toca cualquier tarjeta para ver episodios y detalles."
        }
        else -> if (genre != null) {
            "Ooh, $genre? Good taste—start with $topTitle, or check these verified picks I pulled for you!"
        } else {
            "Hmph, leave it to me. I pulled verified AniList matches starting with $topTitle—tap any card to inspect episodes and details."
        }
    }

    fun generalFallbackReply(langCode: String, isQuestion: Boolean): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> if (isQuestion) {
            "Hmm, interesting sawaal hai! Koi genre, mood, ya favourite anime batao—main turant kuch genuinely dekhne laayak suggest karti hoon."
        } else {
            "Samajh gayi—batao kis vibe, genre, ya anime ka mood hai, ya apni watchlist ke baare mein pucho!"
        }
        "hi" -> if (isQuestion) {
            "हम्म, अच्छा सवाल है! कोई जॉनर, मूड या पसंदीदा एनीमे बताओ, मैं तुरंत कुछ बेहतरीन सुझाती हूँ।"
        } else {
            "समझ गई—बताओ किस मूड या जॉनर का एनीमे देखना है, या अपनी वॉचलिस्ट के बारे में पूछो!"
        }
        "ja" -> if (isQuestion) {
            "うーん、いい質問だね！好きなジャンルや気分、面白かったアニメを教えてくれたらぴったりな作品を探すよ。"
        } else {
            "なるほどね！見たいジャンルや気分、ウォッチリストのことでも気軽に聞いてね。"
        }
        "es" -> if (isQuestion) {
            "Mmm, ¡buena pregunta! Dime un género, estado de ánimo o un anime que te haya encantado y buscaré algo que valga la pena."
        } else {
            "Entendido—dime qué estilo o género de anime buscas, o pregúntame por tu lista."
        }
        else -> if (isQuestion) {
            "Hmm, interesting question! Give me a genre, mood, or an anime you loved and I'll narrow down something genuinely worth watching."
        } else {
            "Got it—tell me what vibe, genre, or anime you're in the mood for, or ask me about your watchlist and I'll sort you out."
        }
    }
}
