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

        val directMatch = matchSingleLanguageToken(trimmed, lower)
        if (directMatch != null && (awaitingInitialChoice || trimmed.split(Regex("\\s+")).size <= 3)) {
            return YukiLanguageIntent.SetLanguage(directMatch)
        }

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
        "Before we get into anything—which language do you want me talking in? Pick one below or type whatever you prefer, and I'll stick to it until you say otherwise."

    fun askChangeLanguageMessage(currentLang: String): String = when (normalizeLanguage(currentLang)) {
        "hinglish" -> "Theek hai, kaunsi language mein switch karna hai? Neeche se pick karo ya type kar do—yaad rakhungi."
        "hi" -> "ठीक है, किस भाषा में बदलना है? नीचे से चुन लो या लिख दो—मैं याद रखूँगी।"
        "ja" -> "わかったよ、どの言語に切り替える？下から選ぶか直接教えて。"
        "es" -> "Vale, ¿a qué idioma quieres cambiar? Elige abajo o escríbelo y lo recordaré."
        else -> "Alright, switching it up—pick a language below or just type the one you want."
    }

    fun welcomeMessage(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "Oh, aakhir yaad aa hi gayi meri? Bolo, kya chal raha hai—bored ho ya koi hot take leke aaye ho?"
        "hi" -> "आखिरकार मेरी याद आ ही गई? बोलो क्या चल रहा है—बोर हो रहे हो या कोई बहस करनी है?"
        "ja" -> "べ、別に待ってたわけじゃないし。で、今日は何の話？"
        "es" -> "Vaya, por fin apareces. Suelta—¿qué traes en mente hoy?"
        else -> "Took you long enough to show up. Go on then—what's on your mind?"
    }

    fun languageConfirmedReply(langCode: String): String {
        val norm = normalizeLanguage(langCode)
        return when (norm) {
            "hinglish" -> "Done, Hinglish locked in. Jab tak tum khud change na karo, yahi chalega—ab bolo kya scene hai."
            "hi" -> "पक्का, हिंदी तय रही। जब तक तुम खुद न बदलो, यही चलेगी—अब बताओ क्या बात करनी है।"
            "ja" -> "了解、日本語でいくね。変えるまでちゃんと覚えておくよ。で、何から話す？"
            "es" -> "Hecho, nos quedamos en español hasta que tú digas. Ahora suelta, ¿de qué hablamos?"
            "en" -> "Locked in—English it is until you tell me otherwise. Alright, talk to me."
            else -> "Locked in—I'll stick to $norm until you change it. Alright, what's up?"
        }
    }

    fun resetMemoryReply(langCode: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "Memory bilkul wipe kar di. Fresh start—par iska matlab yeh nahi ki main easy jaungi tumpe."
        "hi" -> "मेमोरी पूरी साफ कर दी। नई शुरुआत—पर यह मत सोचना कि मैं नरम पड़ जाऊँगी।"
        "ja" -> "リセット完了。最初からやり直しだね—まあ、手加減する気はないけど。"
        "es" -> "Borrón y cuenta nueva. Aunque eso no significa que vaya a ser más blanda contigo."
        else -> "Clean slate. Don't expect me to go easy on you just because we're starting fresh."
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

    fun librarySummaryReply(langCode: String, total: Int, completed: Int, topWatching: String): String =
        when (normalizeLanguage(langCode)) {
            "hinglish" -> when {
                total == 0 -> "Tumhari library bilkul khaali padi hai—ek bhi show track nahi kiya abhi tak."
                topWatching.isNotEmpty() -> "Total $total titles tracked hain ($completed completed), aur abhi $topWatching chal raha hai."
                else -> "Total $total shows track kiye hain aur $completed complete kar liye. Decent record hai, not bad."
            }
            "hi" -> when {
                total == 0 -> "तुम्हारी लाइब्रेरी अभी बिल्कुल खाली है—एक भी शो ट्रैक नहीं किया है।"
                topWatching.isNotEmpty() -> "कुल $total शो ट्रैक किए हैं ($completed पूरे हो चुके हैं), और अभी $topWatching चल रहा है।"
                else -> "कुल $total शो ट्रैक किए हैं जिनमें से $completed पूरे कर लिए। अच्छा रिकॉर्ड है।"
            }
            "ja" -> when {
                total == 0 -> "ライブラリ、まだ空っぽじゃん。何か登録してから言ってよ。"
                topWatching.isNotEmpty() -> "今${total}作品登録してて（完了${completed}作品）、視聴中は${topWatching}だね。"
                else -> "${total}作品登録してて、${completed}作品完走してる。まあまあやるじゃん。"
            }
            "es" -> when {
                total == 0 -> "Tu biblioteca está completamente vacía todavía."
                topWatching.isNotEmpty() -> "Tienes $total animes registrados ($completed completados) y estás con $topWatching ahora mismo."
                else -> "Llevas $total animes registrados con $completed completados. Nada mal."
            }
            else -> when {
                total == 0 -> "Your library's completely empty right now—not a single title tracked yet."
                topWatching.isNotEmpty() -> "You've got $total titles tracked ($completed completed) and you're currently on $topWatching."
                else -> "You've tracked $total titles with $completed finished. Respectable numbers, I'll give you that."
            }
        }

    fun addFoundReply(langCode: String, title: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> "$title mil gaya. Neeche Confirm dabao—tumhari permission ke bina main list ko haath bhi nahi lagati."
        "hi" -> "$title मिल गया। नीचे Confirm दबाओ—तुम्हारी अनुमति के बिना मैं लिस्ट नहीं छूती।"
        "ja" -> "『$title』見つけたよ。下のConfirmを押したら追加する—勝手に触るわけないし。"
        "es" -> "Encontré $title. Dale a Confirmar abajo—no pienso tocar tu lista sin permiso."
        else -> "Found $title. Hit Confirm below—I'm not touching your library without your say-so."
    }

    fun discoveryReply(langCode: String, genre: String?, topTitle: String): String = when (normalizeLanguage(langCode)) {
        "hinglish" -> if (genre != null) {
            "$genre mood mein ho? Smart choice. $topTitle se start karo—baaki verified picks bhi neeche laga diye hain."
        } else {
            "Chalo, dhoondh nikaale. $topTitle sabse strong pick lag raha hai yahan—neeche dekho."
        }
        "hi" -> if (genre != null) {
            "$genre का मूड है? अच्छी पसंद है। $topTitle से शुरुआत करो—बाकी वेरिफ़ाइड सुझाव नीचे हैं।"
        } else {
            "ढूँढ निकाला। $topTitle सबसे दमदार लग रहा है—बाकी विकल्प नीचे देख लो।"
        }
        "ja" -> if (genre != null) {
            "$genre ね、悪くないセンスじゃん。まずは『$topTitle』からチェックしてみなよ。"
        } else {
            "はい、見つけてきたよ。『$topTitle』あたりが一番刺さると思う。"
        }
        "es" -> if (genre != null) {
            "¿$genre? Por fin buen gusto. Empieza por $topTitle y mira los demás abajo."
        } else {
            "Listo, ya los saqué. $topTitle es el más fuerte del lote—échales un ojo abajo."
        }
        else -> if (genre != null) {
            "$genre? Finally some decent taste. Start with $topTitle—the rest are lined up below."
        } else {
            "Alright, pulled these up. $topTitle is the sharpest match here—tap any card if you want the details."
        }
    }
}
