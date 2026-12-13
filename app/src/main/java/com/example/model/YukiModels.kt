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
    LAUGHING("laughing", "Playful", R.drawable.bot_chibi_here),
    EMBARRASSED("embarrassed", "Blushing", R.drawable.bot_chibi_surprised),
    TSUNDERE("tsundere", "Tsundere", R.drawable.bot_chibi_what),
    ANNOYED("annoyed", "Annoyed", R.drawable.bot_chibi_what),
    ANGRY("angry", "Frustrated", R.drawable.bot_chibi_surprised),
    SAD("sad", "Down", R.drawable.bot_chibi_sleepy),
    WORRIED("worried", "Caring", R.drawable.bot_chibi_what),
    SURPRISED("surprised", "Surprised", R.drawable.bot_chibi_surprised),
    CONFUSED("confused", "Curious", R.drawable.bot_chibi_what),
    THINKING("thinking", "Thinking", R.drawable.bot_chibi_what),
    SLEEPY("sleepy", "Sleepy", R.drawable.bot_chibi_sleepy),
    CELEBRATING("celebrating", "Proud", R.drawable.bot_chibi_here),
    SARCASTIC("sarcastic", "Mischievous", R.drawable.bot_chibi_here);

    companion object {
        fun fromKey(raw: String?): YukiEmotionCategory {
            val cleaned = raw?.trim()?.lowercase().orEmpty()
            return entries.firstOrNull { it.key == cleaned } ?: NEUTRAL
        }

        fun inferFromPath(path: String): YukiEmotionCategory {
            val n = path.lowercase()
            return when {
                Regex("(blush|embarrass|shy|fluster|bashful|uwu|flirt|heart|love)").containsMatchIn(n) -> EMBARRASSED
                Regex("(tsun|hmph|pout|baka|defensive|cross|arms|glare|stubborn)").containsMatchIn(n) -> TSUNDERE
                Regex("(laugh|lol|haha|giggle|chuckle|tease|playful|wink|hehe)").containsMatchIn(n) -> LAUGHING
                Regex("(smug|sarcas|mischiev|grin|evil|smirk|plotting|troll|sass)").containsMatchIn(n) -> SARCASTIC
                Regex("(celebrat|proud|victory|win|party|cheer|trophy|star|crown|confetti)").containsMatchIn(n) -> CELEBRATING
                Regex("(happy|smile|joy|excit|glad|sparkle|beam|cheerful|delight|bright|yay|here)").containsMatchIn(n) -> HAPPY
                Regex("(angry|mad|rage|furious|fume|yell|shout|frustrat|explode|steam|fire)").containsMatchIn(n) -> ANGRY
                Regex("(annoy|irritat|sigh|eyeroll|roll|bruh|stare|unimpress|done|meh|ugh|judg)").containsMatchIn(n) -> ANNOYED
                Regex("(worr|care|concern|comfort|gentle|pat|hug|sorry|soft|sympath|warm|kind)").containsMatchIn(n) -> WORRIED
                Regex("(sad|cry|tear|depress|disappoint|sob|gloom|down|hurt|lonely)").containsMatchIn(n) -> SAD
                Regex("(surpris|shock|gasp|whoa|omg|stunn|wide|panic|alarm|ehh|wow)").containsMatchIn(n) -> SURPRISED
                Regex("(confus|curious|question|huh|what|tilt|puzzle|wonder|lost)").containsMatchIn(n) -> CONFUSED
                Regex("(think|hmm|explain|smart|glasses|idea|read|book|study|note|ponder|analyz)").containsMatchIn(n) -> THINKING
                Regex("(sleep|tired|yawn|zzz|nap|drowsy|exhaust|bed|blanket|lazy|snooze)").containsMatchIn(n) -> SLEEPY
                else -> NEUTRAL
            }
        }
    }
}

enum class YukiPersonalityIntensity(val key: String, val label: String, val description: String) {
    MILD("mild", "Warm", "Gentle, playful banter"),
    CLASSIC("classic", "Balanced", "Witty, proud & expressive"),
    SPICY("spicy", "Bold", "Sharper teasing & sass");

    companion object {
        fun fromKey(raw: String?): YukiPersonalityIntensity {
            val cleaned = raw?.trim()?.lowercase().orEmpty()
            return entries.firstOrNull { it.key == cleaned } ?: CLASSIC
        }
    }
}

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
    val remindersEnabled: Boolean = true,
    val checkinEnabled: Boolean = false,
    val quietHoursStart: Int = 22,
    val quietHoursEnd: Int = 8,
    val animateExpressions: Boolean = true,
    val personalityIntensity: YukiPersonalityIntensity = YukiPersonalityIntensity.CLASSIC,
    val preferredLanguage: String = ""
)

data class YukiMemoryProfile(
    val favoriteAnime: List<String> = emptyList(),
    val favoriteGenres: List<String> = emptyList(),
    val dislikedGenres: List<String> = emptyList(),
    val favoriteCharacters: List<String> = emptyList(),
    val previousRecommendations: List<String> = emptyList(),
    val ongoingTopics: List<String> = emptyList(),
    val conversationPreferences: String = "",
    val moodNote: String = ""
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

data class YukiChatMessage(
    val id: String,
    val isUser: Boolean,
    val text: String,
    val expressionId: String = "neutral",
    val expressionUrl: String? = null,
    val emotion: YukiEmotionCategory = YukiEmotionCategory.NEUTRAL,
    val spoilerWarning: Boolean = false,
    val animeCards: List<YukiAnimeCard> = emptyList(),
    val proposedAction: YukiProposedAction? = null,
    val isProactive: Boolean = false,
    val showLanguagePicker: Boolean = false,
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

data class YukiReplyResult(
    val ok: Boolean,
    val message: String,
    val expressionId: String = "neutral",
    val expressionUrl: String? = null,
    val emotion: YukiEmotionCategory = YukiEmotionCategory.NEUTRAL,
    val spoilerWarning: Boolean = false,
    val animeCards: List<YukiAnimeCard> = emptyList(),
    val proposedAction: YukiProposedAction? = null,
    val memoryUpdated: Boolean = false,
    val skipped: Boolean = false,
    val errorCode: String? = null,
    val proactiveReason: String? = null
)
