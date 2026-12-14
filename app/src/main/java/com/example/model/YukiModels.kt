package com.example.model

import androidx.annotation.DrawableRes
import com.example.R

/**
 * Semantic expression categories for Yuki (mapped to Supabase Storage bucket `yuki_bot_emojis`).
 */
enum class YukiEmotionCategory(
    val key: String,
    val label: String,
    @DrawableRes val fallbackDrawable: Int
) {
    NEUTRAL("neutral", "Neutral", R.drawable.bot_chibi_what),
    HAPPY("happy", "Happy", R.drawable.bot_chibi_here),
    EXCITED("excited", "Excited", R.drawable.bot_chibi_here),
    LAUGHING("laughing", "Playful", R.drawable.bot_chibi_here),
    EMBARRASSED("embarrassed", "Blushing", R.drawable.bot_chibi_surprised),
    TSUNDERE("tsundere", "Tsundere", R.drawable.bot_chibi_what),
    ANNOYED("annoyed", "Annoyed", R.drawable.bot_chibi_what),
    ANGRY("angry", "Angry", R.drawable.bot_chibi_surprised),
    FRUSTRATED("frustrated", "Frustrated", R.drawable.bot_chibi_surprised),
    SAD("sad", "Down", R.drawable.bot_chibi_sleepy),
    WORRIED("worried", "Caring", R.drawable.bot_chibi_what),
    SURPRISED("surprised", "Surprised", R.drawable.bot_chibi_surprised),
    CONFUSED("confused", "Confused", R.drawable.bot_chibi_what),
    CURIOUS("curious", "Curious", R.drawable.bot_chibi_what),
    THINKING("thinking", "Thinking", R.drawable.bot_chibi_what),
    SLEEPY("sleepy", "Sleepy", R.drawable.bot_chibi_sleepy),
    CELEBRATING("celebrating", "Proud", R.drawable.bot_chibi_here),
    SARCASTIC("sarcastic", "Sarcastic", R.drawable.bot_chibi_here),
    SMUG("smug", "Smug", R.drawable.bot_chibi_here),
    MISCHIEVOUS("mischievous", "Mischievous", R.drawable.bot_chibi_here),
    DISBELIEF("disbelief", "Disbelief", R.drawable.bot_chibi_what);

    companion object {
        private val SYNONYMS: Map<String, YukiEmotionCategory> = mapOf(
            "happiness" to HAPPY,
            "joy" to HAPPY,
            "glad" to HAPPY,
            "cheerful" to HAPPY,
            "excitement" to EXCITED,
            "hyped" to EXCITED,
            "hype" to EXCITED,
            "thrilled" to EXCITED,
            "anger" to ANGRY,
            "mad" to ANGRY,
            "furious" to ANGRY,
            "annoyance" to ANNOYED,
            "irritated" to ANNOYED,
            "frustration" to FRUSTRATED,
            "exasperated" to FRUSTRATED,
            "confusion" to CONFUSED,
            "puzzled" to CONFUSED,
            "curiosity" to CURIOUS,
            "intrigued" to CURIOUS,
            "embarrassment" to EMBARRASSED,
            "blush" to EMBARRASSED,
            "blushing" to EMBARRASSED,
            "flustered" to EMBARRASSED,
            "shy" to EMBARRASSED,
            "sarcasm" to SARCASTIC,
            "snarky" to SARCASTIC,
            "sassy" to SARCASTIC,
            "smugness" to SMUG,
            "smirk" to SMUG,
            "cocky" to SMUG,
            "proud" to CELEBRATING,
            "surprise" to SURPRISED,
            "shocked" to SURPRISED,
            "shock" to SURPRISED,
            "sadness" to SAD,
            "disappointed" to SAD,
            "mischievousness" to MISCHIEVOUS,
            "playful" to LAUGHING,
            "teasing" to MISCHIEVOUS,
            "skeptical" to DISBELIEF,
            "eyeroll" to DISBELIEF,
            "unimpressed" to DISBELIEF,
            "doubt" to DISBELIEF,
            "deadpan" to DISBELIEF,
            "caring" to WORRIED,
            "concerned" to WORRIED,
            "tired" to SLEEPY,
            "pout" to TSUNDERE,
            "pouting" to TSUNDERE,
            "defensive" to TSUNDERE
        )

        fun fromKey(raw: String?): YukiEmotionCategory {
            val cleaned = raw?.trim()?.lowercase()?.replace(Regex("[^a-z_]"), "").orEmpty()
            return entries.firstOrNull { it.key == cleaned } ?: SYNONYMS[cleaned] ?: NEUTRAL
        }

        fun relatedFallbacks(emotion: YukiEmotionCategory): List<YukiEmotionCategory> = when (emotion) {
            EXCITED -> listOf(HAPPY, CELEBRATING, SURPRISED, LAUGHING)
            HAPPY -> listOf(EXCITED, LAUGHING, CELEBRATING)
            LAUGHING -> listOf(MISCHIEVOUS, HAPPY, SARCASTIC, SMUG)
            SMUG -> listOf(SARCASTIC, MISCHIEVOUS, CELEBRATING, TSUNDERE)
            MISCHIEVOUS -> listOf(SMUG, SARCASTIC, LAUGHING, TSUNDERE)
            SARCASTIC -> listOf(SMUG, MISCHIEVOUS, ANNOYED, DISBELIEF, TSUNDERE)
            DISBELIEF -> listOf(ANNOYED, CONFUSED, SARCASTIC, SURPRISED)
            TSUNDERE -> listOf(ANNOYED, SMUG, SARCASTIC, EMBARRASSED)
            FRUSTRATED -> listOf(ANGRY, ANNOYED, DISBELIEF, TSUNDERE)
            ANGRY -> listOf(FRUSTRATED, ANNOYED, TSUNDERE)
            ANNOYED -> listOf(DISBELIEF, FRUSTRATED, SARCASTIC, TSUNDERE)
            EMBARRASSED -> listOf(TSUNDERE, SURPRISED, HAPPY)
            CURIOUS -> listOf(THINKING, CONFUSED, EXCITED, SURPRISED)
            CONFUSED -> listOf(CURIOUS, THINKING, DISBELIEF, SURPRISED)
            THINKING -> listOf(CURIOUS, CONFUSED, NEUTRAL)
            SURPRISED -> listOf(DISBELIEF, EXCITED, CONFUSED)
            WORRIED -> listOf(SAD, NEUTRAL)
            SAD -> listOf(WORRIED, SLEEPY, NEUTRAL)
            CELEBRATING -> listOf(EXCITED, HAPPY, SMUG)
            SLEEPY -> listOf(NEUTRAL, ANNOYED)
            NEUTRAL -> listOf(THINKING, TSUNDERE, CURIOUS)
        }

        fun inferFromPath(path: String): YukiEmotionCategory {
            val n = path.lowercase()
            return when {
                Regex("(blush|embarrass|shy|fluster|bashful|uwu|flirt|heart|love|affection|redface)").containsMatchIn(n) -> EMBARRASSED
                Regex("(smug|cocky|confident|superior|heh|smirk|boast)").containsMatchIn(n) -> SMUG
                Regex("(mischiev|evil|plotting|schem|gremlin|devil|sneaky|devious|wink)").containsMatchIn(n) -> MISCHIEVOUS
                Regex("(sarcas|sass|troll|mock|ironic|snark)").containsMatchIn(n) -> SARCASTIC
                Regex("(disbelief|disgust|wtf|serious|deadpan|stare|staring|blank|bruh|speechless|skeptic|doubt)").containsMatchIn(n) -> DISBELIEF
                Regex("(tsun|hmph|pout|refus|baka|defensive|cross|arms|glare|stubborn)").containsMatchIn(n) -> TSUNDERE
                Regex("(laugh|lol|haha|giggle|chuckle|tease|playful|hehe|kek|rofl|lmao)").containsMatchIn(n) -> LAUGHING
                Regex("(celebrat|proud|motivat|salut|victory|win|party|cheer|trophy|crown|confetti|pose)").containsMatchIn(n) -> CELEBRATING
                Regex("(excit|eager|hype|pumped|thrill|starry|yay|ecstatic)").containsMatchIn(n) -> EXCITED
                Regex("(happy|smile|joy|glad|sparkle|beam|cheerful|delight|bright|grin|greet|wav|approv|agree|reliev)").containsMatchIn(n) -> HAPPY
                Regex("(frustrat|sigh|groan|facepalm|exasperat|headache|fed_up)").containsMatchIn(n) -> FRUSTRATED
                Regex("(angry|mad|rage|furious|fume|yell|shout|explode|steam|fire|wrath)").containsMatchIn(n) -> ANGRY
                Regex("(annoy|irritat|eyeroll|roll|unimpress|done|meh|ugh|judg|bored)").containsMatchIn(n) -> ANNOYED
                Regex("(worr|nervous|care|concern|comfort|gentle|pat|hug|sorry|soft|sympath|warm|kind)").containsMatchIn(n) -> WORRIED
                Regex("(sad|cry|tear|depress|disappoint|sob|gloom|down|hurt|lonely|broken)").containsMatchIn(n) -> SAD
                Regex("(surpris|shock|gasp|whoa|omg|stunn|wide|panic|alarm|ehh|wow|jaw)").containsMatchIn(n) -> SURPRISED
                Regex("(curious|intrigu|interest|peek|inspect|investigat|ooh)").containsMatchIn(n) -> CURIOUS
                Regex("(confus|question|huh|what|tilt|puzzle|wonder|lost)").containsMatchIn(n) -> CONFUSED
                Regex("(think|pensive|hmm|explain|smart|glasses|idea|read|book|study|note|ponder|analyz)").containsMatchIn(n) -> THINKING
                Regex("(sleep|tired|yawn|zzz|nap|drowsy|exhaust|bed|blanket|lazy|snooze)").containsMatchIn(n) -> SLEEPY
                else -> NEUTRAL
            }
        }
    }
}

enum class YukiPersonalityIntensity(val key: String, val label: String, val description: String) {
    MILD("mild", "Warm", "Witty, teasing & playful"),
    CLASSIC("classic", "Balanced", "Sharp, proud & expressive"),
    SPICY("spicy", "Bold", "Razor-sharp sass & banter");

    companion object {
        fun fromKey(raw: String?): YukiPersonalityIntensity {
            val cleaned = raw?.trim()?.lowercase().orEmpty()
            return entries.firstOrNull { it.key == cleaned } ?: CLASSIC
        }
    }
}

data class YukiConversationTurn(
    val role: String, // "user" or "model"
    val text: String
)

data class YukiExpression(
    val id: String,
    val bucketName: String = "yuki_bot_emojis",
    val storagePath: String,
    val fileName: String,
    val category: YukiEmotionCategory,
    val mimeType: String = "image/png",
    val url: String
)

data class YukiUserSettings(
    val enabled: Boolean = true,
    val proactiveEnabled: Boolean = true,
    val notificationsEnabled: Boolean = true,
    val remindersEnabled: Boolean = false,
    val checkinEnabled: Boolean = false,
    val quietHoursStart: Int = 22,
    val quietHoursEnd: Int = 8,
    val animateExpressions: Boolean = true,
    val personalityIntensity: YukiPersonalityIntensity = YukiPersonalityIntensity.CLASSIC,
    val preferredLanguage: String = ""
)

data class YukiMemoryItem(
    val value: String,
    val topic: String = "general",
    val confidence: String = "medium",
    val updatedAt: String = ""
)

data class YukiMemoryProfile(
    val profile: Map<String, String> = emptyMap(),
    val likes: List<YukiMemoryItem> = emptyList(),
    val dislikes: List<YukiMemoryItem> = emptyList(),
    val interests: List<YukiMemoryItem> = emptyList(),
    val communicationPreferences: Map<String, String> = emptyMap(),
    val behaviouralObservations: List<YukiMemoryItem> = emptyList(),
    val goals: List<YukiMemoryItem> = emptyList(),
    val socialContext: List<YukiMemoryItem> = emptyList(),
    val ongoingProjects: List<YukiMemoryItem> = emptyList(),
    val importantMemories: List<YukiMemoryItem> = emptyList(),
    val temporaryContext: List<YukiMemoryItem> = emptyList(),
    val lastUpdated: String = ""
) {
    val totalCount: Int
        get() = profile.size +
            communicationPreferences.size +
            likes.size +
            dislikes.size +
            interests.size +
            behaviouralObservations.size +
            goals.size +
            socialContext.size +
            ongoingProjects.size +
            importantMemories.size +
            temporaryContext.size
}

data class YukiUserStatePayload(
    val memory: YukiMemoryProfile = YukiMemoryProfile(),
    val settings: YukiUserSettings = YukiUserSettings(),
    val recentContext: List<YukiConversationTurn> = emptyList(),
    val emotionalState: YukiEmotionCategory = YukiEmotionCategory.NEUTRAL,
    val lastExpressionId: String? = null
)

data class YukiAnimeCard(
    val animeId: Int,
    val title: String,
    val coverImage: String,
    val summary: String,
    val genres: List<String>,
    val ratingStars: Double?,
    val episodes: Int?,
    val year: Int?,
    val format: String? = null
)

data class YukiProposedAction(
    val type: String, // add_to_library, update_status, update_rating, remove_from_library, open_anime
    val animeId: Int?,
    val animeTitle: String,
    val status: String? = null,
    val rating: Double? = null,
    val reason: String = "",
    val state: String = "pending" // pending, confirmed, cancelled
)

enum class YukiEmojiDisplayMode(val key: String) {
    NONE("none"),
    INLINE("inline"),
    STICKER("sticker");

    companion object {
        fun fromKey(raw: String?): YukiEmojiDisplayMode? = when (raw?.trim()?.lowercase()) {
            "none", "off" -> NONE
            "inline", "sentence", "text" -> INLINE
            "sticker", "normal", "reaction", "standalone" -> STICKER
            else -> null
        }
    }
}

data class YukiChatMessage(
    val id: String,
    val isUser: Boolean,
    val text: String,
    val expressionId: String = "neutral",
    val expressionUrl: String? = null,
    val showExpression: Boolean = false,
    val inlineEmojis: Map<String, String> = emptyMap(),
    val emotion: YukiEmotionCategory = YukiEmotionCategory.NEUTRAL,
    val spoilerWarning: Boolean = false,
    val animeCards: List<YukiAnimeCard> = emptyList(),
    val proposedAction: YukiProposedAction? = null,
    val isProactive: Boolean = false,
    val showLanguagePicker: Boolean = false,
    val isLimitedOffline: Boolean = false,
    val isError: Boolean = false,
    val errorCode: String? = null,
    val retryQuery: String? = null,
    val timestampMs: Long = System.currentTimeMillis()
)

data class YukiProactiveBanner(
    val message: String,
    val expressionId: String,
    val expressionUrl: String?,
    val emotion: YukiEmotionCategory,
    val reason: String?,
    val animeId: Int? = null
)

enum class YukiConnectionIssue(val key: String) {
    NONE("none"),
    OFFLINE("offline"),
    TIMEOUT("timeout"),
    RATE_LIMITED("rate_limited"),
    API_ERROR("api_error")
}

data class YukiClientAction(
    val type: String,
    val payload: Map<String, String> = emptyMap()
)

data class YukiReplyResult(
    val ok: Boolean,
    val message: String,
    val expressionId: String = "neutral",
    val expressionUrl: String? = null,
    val showExpression: Boolean = false,
    val inlineEmojis: Map<String, String> = emptyMap(),
    val emotion: YukiEmotionCategory = YukiEmotionCategory.NEUTRAL,
    val spoilerWarning: Boolean = false,
    val animeCards: List<YukiAnimeCard> = emptyList(),
    val proposedAction: YukiProposedAction? = null,
    val clientActions: List<YukiClientAction> = emptyList(),
    val refreshScopes: List<String> = emptyList(),
    val memoryUpdated: Boolean = false,
    val skipped: Boolean = false,
    val errorCode: String? = null,
    val proactiveReason: String? = null,
    val connectionIssue: YukiConnectionIssue = YukiConnectionIssue.NONE,
    val isLiveResponse: Boolean = false,
    val isLimitedOffline: Boolean = false
)
