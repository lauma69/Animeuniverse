package com.example.service

import com.example.model.YukiChatMessage
import com.example.model.YukiConnectionIssue
import com.example.model.YukiEmojiDisplayMode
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

sealed class YukiTextSegment {
    data class Text(val value: String) : YukiTextSegment()
    data class Emoji(val expressionId: String, val url: String) : YukiTextSegment()
}

data class YukiResolvedEmojiMessage(
    val text: String,
    val expressionId: String,
    val expressionUrl: String?,
    val showExpression: Boolean,
    val inlineEmojis: Map<String, String>,
    val displayMode: YukiEmojiDisplayMode
)

/**
 * Pure-Kotlin conversational intelligence, anti-repetition guard, topic tracker,
 * and dynamic `yuki_bot_emojis` expression selector (supporting both inline sentence emojis
 * and standalone reaction stickers based on situation and emotion).
 */
object YukiConversationEngine {

    private val UNICODE_EMOJI_REGEX = Regex("[\\x{1F300}-\\x{1FAFF}\\x{2600}-\\x{27BF}\\x{FE0F}]")
    private val INLINE_EMOJI_TOKEN_REGEX = Regex("\\[\\[emoji:([a-zA-Z0-9_-]{1,96})\\]\\]")
    private val LOOSE_EMOJI_TOKEN_REGEX = Regex("(?:\\[\\[emoji:([a-zA-Z0-9_-]{1,96})\\]\\]|\\[emoji:([a-zA-Z0-9_-]{1,96})\\]|:(yuki_[a-zA-Z0-9_-]{1,80}):)")

    private val UNICODE_TO_EMOTION: List<Pair<Regex, YukiEmotionCategory>> = listOf(
        Regex("[😏😎😌]") to YukiEmotionCategory.SMUG,
        Regex("[😈😜😝😉]") to YukiEmotionCategory.MISCHIEVOUS,
        Regex("[🙄😒😑😐]") to YukiEmotionCategory.DISBELIEF,
        Regex("[😂🤣😆😁]") to YukiEmotionCategory.LAUGHING,
        Regex("[😳😊🥺🫶❤💕💗]") to YukiEmotionCategory.EMBARRASSED,
        Regex("[😤😠😡🤬💢]") to YukiEmotionCategory.ANGRY,
        Regex("[😣😖😩😫]") to YukiEmotionCategory.FRUSTRATED,
        Regex("[😮😲😱🤯😨]") to YukiEmotionCategory.SURPRISED,
        Regex("[🤔🧐💭]") to YukiEmotionCategory.THINKING,
        Regex("[🤨😕❓]") to YukiEmotionCategory.CONFUSED,
        Regex("[😴🥱💤]") to YukiEmotionCategory.SLEEPY,
        Regex("[😢😭😔😞💔]") to YukiEmotionCategory.SAD,
        Regex("[🤗💛🫂]") to YukiEmotionCategory.WORRIED,
        Regex("[🎉🥳🏆👑✨🌟🔥]") to YukiEmotionCategory.CELEBRATING,
        Regex("[😄😃😀🙂]") to YukiEmotionCategory.HAPPY,
        Regex("[🤩😍]") to YukiEmotionCategory.EXCITED,
        Regex("[😅😬]") to YukiEmotionCategory.TSUNDERE
    )

    fun stripEmojiTokensForPrompt(text: String): String {
        return text.replace(LOOSE_EMOJI_TOKEN_REGEX, " ")
            .replace(Regex("[ \\t]{2,}"), " ")
            .replace(Regex(" +([,.!?])"), "$1")
            .trim()
    }

    fun containsInlineEmojiToken(text: String): Boolean = LOOSE_EMOJI_TOKEN_REGEX.containsMatchIn(text)

    fun tokenize(text: String): Set<String> {
        return stripEmojiTokensForPrompt(text).lowercase(Locale.US)
            .replace(Regex("[^\\p{L}\\p{N}\\s]"), " ")
            .split(Regex("\\s+"))
            .filter { it.length >= 2 }
            .toSet()
    }

    fun openingPrefix(text: String, words: Int = 4): String {
        return stripEmojiTokensForPrompt(text).lowercase(Locale.US)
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

    private val GENERIC_FILLER_PATTERNS = listOf(
        Regex("\\bwhat should we do next\\b"),
        Regex("\\bab kya scene hai\\b"),
        Regex("\\bnext kya scene hai\\b"),
        Regex("\\btell me more\\b"),
        Regex("\\bwhat are you thinking\\b"),
        Regex("\\bokay,?\\s*got it\\b"),
        Regex("\\banything else\\??\\b"),
        Regex("\\bso,?\\s*what next\\b"),
        Regex("\\bab ispe tum kya karne ka soch rahe ho\\b"),
        Regex("\\bthoda aur explain karo\\b"),
        Regex("\\bgive me a bit more context\\b")
    )

    fun isGenericChatbotFiller(text: String): Boolean {
        val norm = stripEmojiTokensForPrompt(text).lowercase(Locale.US)
        if (norm.isBlank()) return true
        return GENERIC_FILLER_PATTERNS.any { it.containsMatchIn(norm) }
    }

    fun isTooSimilarToRecent(candidate: String, recentReplies: List<String>): Boolean {
        val norm = stripEmojiTokensForPrompt(candidate).lowercase(Locale.US)
        if (norm.isBlank() || isGenericChatbotFiller(norm)) return true
        val pref = openingPrefix(norm, 4)
        for (prev in recentReplies.takeLast(6)) {
            val prevNorm = stripEmojiTokensForPrompt(prev).lowercase(Locale.US)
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
     * Decides how Yuki should use her `yuki_bot_emojis` bucket images for this turn:
     *  - `INLINE`: crisp custom emoji embedded naturally inside her sentence
     *  - `STICKER`: larger standalone reaction sticker next to her reply for big emotional beats
     *  - `NONE`: clean text without emoji clutter (e.g. heavy factual/technical answers or no bucket assets)
     */
    fun decideEmojiDisplayMode(
        emotion: YukiEmotionCategory,
        userMessage: String,
        replyText: String,
        history: List<YukiChatMessage>,
        hasRealBucketAsset: Boolean,
        modelSuggestedInclude: Boolean? = null,
        modelSuggestedMode: YukiEmojiDisplayMode? = null,
        hasInlineTokensInText: Boolean = containsInlineEmojiToken(replyText)
    ): YukiEmojiDisplayMode {
        if (!hasRealBucketAsset) return YukiEmojiDisplayMode.NONE

        // If model explicitly embedded valid inline emoji tokens in the sentence, honor INLINE mode
        if (hasInlineTokensInText && modelSuggestedMode != YukiEmojiDisplayMode.NONE) {
            return YukiEmojiDisplayMode.INLINE
        }

        if (modelSuggestedInclude == false || modelSuggestedMode == YukiEmojiDisplayMode.NONE) {
            return YukiEmojiDisplayMode.NONE
        }

        val plainLen = stripEmojiTokensForPrompt(replyText).length
        val isHeavyFactual = plainLen > 280 && emotion in setOf(
            YukiEmotionCategory.THINKING,
            YukiEmotionCategory.CURIOUS,
            YukiEmotionCategory.NEUTRAL
        )
        if (isHeavyFactual) return YukiEmojiDisplayMode.NONE

        if (emotion == YukiEmotionCategory.NEUTRAL && modelSuggestedInclude != true && modelSuggestedMode == null) {
            return YukiEmojiDisplayMode.NONE
        }

        // Honor explicit model choice when it fits the situation
        if (modelSuggestedMode == YukiEmojiDisplayMode.INLINE) return YukiEmojiDisplayMode.INLINE
        if (modelSuggestedMode == YukiEmojiDisplayMode.STICKER) {
            // Avoid 3 giant side stickers in a row — gracefully step down to inline emoji
            val recentStickers = history.filter { !it.isUser }.takeLast(2)
            if (recentStickers.size == 2 && recentStickers.all { it.showExpression }) {
                return YukiEmojiDisplayMode.INLINE
            }
            return YukiEmojiDisplayMode.STICKER
        }

        val recentBot = history.filter { !it.isUser }.takeLast(2)
        val recentConsecutiveStickers = recentBot.size == 2 && recentBot.all { it.showExpression }
        val lastWasInline = recentBot.lastOrNull()?.inlineEmojis?.isNotEmpty() == true

        // Dramatic standalone reaction moments -> normal reaction sticker
        val stickerFavoredEmotions = setOf(
            YukiEmotionCategory.ANGRY,
            YukiEmotionCategory.SURPRISED,
            YukiEmotionCategory.WORRIED,
            YukiEmotionCategory.SAD,
            YukiEmotionCategory.CELEBRATING,
            YukiEmotionCategory.SLEEPY,
            YukiEmotionCategory.FRUSTRATED
        )

        // Sentence-flow / banter / witty emotions -> crisp inline emoji inside the sentence
        val inlineFavoredEmotions = setOf(
            YukiEmotionCategory.SMUG,
            YukiEmotionCategory.SARCASTIC,
            YukiEmotionCategory.MISCHIEVOUS,
            YukiEmotionCategory.TSUNDERE,
            YukiEmotionCategory.LAUGHING,
            YukiEmotionCategory.EMBARRASSED,
            YukiEmotionCategory.HAPPY,
            YukiEmotionCategory.EXCITED,
            YukiEmotionCategory.ANNOYED,
            YukiEmotionCategory.DISBELIEF,
            YukiEmotionCategory.CURIOUS,
            YukiEmotionCategory.CONFUSED
        )

        if (emotion in stickerFavoredEmotions) {
            // Alternate to inline if we just showed 2 normal stickers back-to-back (except peak anger/worried/surprised)
            val isPeak = emotion in setOf(YukiEmotionCategory.ANGRY, YukiEmotionCategory.WORRIED, YukiEmotionCategory.SURPRISED)
            return if (recentConsecutiveStickers && !isPeak) YukiEmojiDisplayMode.INLINE else YukiEmojiDisplayMode.STICKER
        }

        if (emotion in inlineFavoredEmotions) {
            val hash = (userMessage.hashCode() * 31 + replyText.hashCode()).let { if (it < 0) -it else it }
            // Short punchy dramatic reactions (~30% of turns when previous was inline) use normal reaction sticker for natural variety
            val wantsStickerVariety = !recentConsecutiveStickers &&
                emotion in setOf(
                    YukiEmotionCategory.EMBARRASSED,
                    YukiEmotionCategory.LAUGHING,
                    YukiEmotionCategory.MISCHIEVOUS,
                    YukiEmotionCategory.ANNOYED,
                    YukiEmotionCategory.DISBELIEF,
                    YukiEmotionCategory.EXCITED
                ) &&
                (plainLen <= 95 || (lastWasInline && hash % 3 == 0))
            return if (wantsStickerVariety) YukiEmojiDisplayMode.STICKER else YukiEmojiDisplayMode.INLINE
        }

        // Calm THINKING replies: inline emoji only when brief or model explicitly asked
        if (emotion == YukiEmotionCategory.THINKING) {
            return if (modelSuggestedInclude == true || plainLen <= 140) YukiEmojiDisplayMode.INLINE else YukiEmojiDisplayMode.NONE
        }

        return if (modelSuggestedInclude == true) YukiEmojiDisplayMode.INLINE else YukiEmojiDisplayMode.NONE
    }

    /**
     * Backward-compatible helper retained for tests/callers checking standalone sticker mode.
     */
    fun shouldAttachInlineExpression(
        emotion: YukiEmotionCategory,
        userMessage: String,
        replyText: String,
        history: List<YukiChatMessage>,
        hasRealBucketAsset: Boolean,
        modelSuggestedInclude: Boolean? = null
    ): Boolean {
        val mode = decideEmojiDisplayMode(
            emotion = emotion,
            userMessage = userMessage,
            replyText = replyText,
            history = history,
            hasRealBucketAsset = hasRealBucketAsset,
            modelSuggestedInclude = modelSuggestedInclude,
            modelSuggestedMode = null,
            hasInlineTokensInText = false
        )
        return mode != YukiEmojiDisplayMode.NONE
    }

    /**
     * Resolves a Yuki reply so real `yuki_bot_emojis` images are seamlessly used either:
     *  - Inline inside the sentence (`[[emoji:<id>]]` + `inlineEmojis` URL map), OR
     *  - As a normal reaction sticker (`showExpression = true`), OR
     *  - Clean text (`NONE`).
     * Never leaks raw `[[emoji:...]]` markup if the bucket has no usable image.
     */
    fun resolveMessageWithBucketEmojis(
        rawText: String,
        emotion: YukiEmotionCategory,
        userMessage: String,
        history: List<YukiChatMessage>,
        catalog: List<YukiExpression>,
        recentExpressionIds: List<String>,
        preferredExpressionId: String? = null,
        brokenUrls: Set<String> = emptySet(),
        modelSuggestedInclude: Boolean? = null,
        modelSuggestedMode: YukiEmojiDisplayMode? = null,
        serverResolvedUrl: String? = null
    ): YukiResolvedEmojiMessage {
        val usable = catalog.filter { it.url.isNotBlank() && it.url !in brokenUrls }
        val effectiveCatalog = if (usable.isNotEmpty()) {
            usable
        } else if (!serverResolvedUrl.isNullOrBlank() && serverResolvedUrl !in brokenUrls) {
            val id = preferredExpressionId?.takeIf { it.isNotBlank() } ?: emotion.key
            listOf(
                YukiExpression(
                    id = id,
                    storagePath = "$id.png",
                    fileName = "$id.png",
                    category = emotion,
                    url = serverResolvedUrl
                )
            )
        } else {
            emptyList()
        }

        val hasRealBucket = effectiveCatalog.isNotEmpty()
        if (!hasRealBucket) {
            val stripped = stripEmojiTokensForPrompt(rawText)
            return YukiResolvedEmojiMessage(
                text = stripped,
                expressionId = preferredExpressionId ?: emotion.key,
                expressionUrl = null,
                showExpression = false,
                inlineEmojis = emptyMap(),
                displayMode = YukiEmojiDisplayMode.NONE
            )
        }

        val usedInThisMsg = mutableListOf<String>()
        val inlineMap = LinkedHashMap<String, String>()

        fun pickForToken(token: String?, fallbackEmotion: YukiEmotionCategory): Pair<String, String?> {
            val cleanTok = token?.trim()?.lowercase(Locale.US).orEmpty()
            // 1. Direct exact ID or substring match in real bucket catalog
            if (cleanTok.isNotEmpty()) {
                effectiveCatalog.firstOrNull { it.id.equals(cleanTok, ignoreCase = true) }?.let {
                    return it.id to it.url
                }
                effectiveCatalog.firstOrNull {
                    it.id.contains(cleanTok, ignoreCase = true) || it.fileName.substringBeforeLast('.').equals(cleanTok, ignoreCase = true)
                }?.let {
                    return it.id to it.url
                }
            }
            // 2. Map token name as emotion category if recognized, else fallbackEmotion
            val tokEmotion = if (cleanTok.isNotEmpty()) {
                val parsed = YukiEmotionCategory.fromKey(cleanTok)
                if (parsed != YukiEmotionCategory.NEUTRAL || cleanTok == "neutral") parsed else fallbackEmotion
            } else fallbackEmotion
            return pickExpression(
                userMessage = userMessage,
                replyText = rawText,
                emotion = tokEmotion,
                catalog = effectiveCatalog,
                recentExpressionIds = recentExpressionIds + usedInThisMsg,
                preferredId = cleanTok.ifBlank { preferredExpressionId },
                brokenUrls = brokenUrls
            )
        }

        // Step 1: Resolve any explicit `[[emoji:...]]` / `[emoji:...]` / `:yuki_...:` tokens already inside the sentence
        var working = rawText.trim()
        var inlineCount = 0
        if (LOOSE_EMOJI_TOKEN_REGEX.containsMatchIn(working)) {
            working = LOOSE_EMOJI_TOKEN_REGEX.replace(working) { match ->
                val rawTok = match.groupValues.drop(1).firstOrNull { it.isNotBlank() }.orEmpty()
                if (inlineCount >= 2) {
                    ""
                } else {
                    val (resolvedId, resolvedUrl) = pickForToken(rawTok, emotion)
                    if (!resolvedUrl.isNullOrBlank()) {
                        inlineCount++
                        usedInThisMsg.add(resolvedId)
                        inlineMap[resolvedId] = resolvedUrl
                        "[[emoji:$resolvedId]]"
                    } else {
                        ""
                    }
                }
            }
        }

        // Step 2: Replace up to (2 - inlineCount) Unicode emojis with matching real `yuki_bot_emojis` inline tokens
        if (inlineCount < 2 && UNICODE_EMOJI_REGEX.containsMatchIn(working)) {
            working = UNICODE_EMOJI_REGEX.replace(working) { match ->
                val ch = match.value
                if (ch == "\uFE0F") return@replace ""
                if (inlineCount >= 2) return@replace ""
                val mappedEmotion = UNICODE_TO_EMOTION.firstOrNull { it.first.containsMatchIn(ch) }?.second ?: emotion
                val (resolvedId, resolvedUrl) = pickForToken(null, mappedEmotion)
                if (!resolvedUrl.isNullOrBlank()) {
                    inlineCount++
                    usedInThisMsg.add(resolvedId)
                    inlineMap[resolvedId] = resolvedUrl
                    " [[emoji:$resolvedId]] "
                } else {
                    ""
                }
            }
        }

        working = working
            .replace(Regex("[ \\t]{2,}"), " ")
            .replace(Regex(" +([,.!?])"), "$1")
            .trim()

        // Step 3: Decide display mode (INLINE vs STICKER vs NONE)
        val hasResolvedInline = inlineMap.isNotEmpty()
        val mode = decideEmojiDisplayMode(
            emotion = emotion,
            userMessage = userMessage,
            replyText = working,
            history = history,
            hasRealBucketAsset = true,
            modelSuggestedInclude = modelSuggestedInclude,
            modelSuggestedMode = modelSuggestedMode,
            hasInlineTokensInText = hasResolvedInline
        )

        // Pick primary header/reaction expression
        val (primaryId, primaryUrl) = if (usedInThisMsg.isNotEmpty()) {
            val firstId = usedInThisMsg.first()
            firstId to inlineMap[firstId]
        } else if (!serverResolvedUrl.isNullOrBlank() && !preferredExpressionId.isNullOrBlank() && serverResolvedUrl !in brokenUrls) {
            preferredExpressionId to serverResolvedUrl
        } else {
            pickExpression(
                userMessage = userMessage,
                replyText = working,
                emotion = emotion,
                catalog = effectiveCatalog,
                recentExpressionIds = recentExpressionIds,
                preferredId = preferredExpressionId,
                brokenUrls = brokenUrls
            )
        }

        return when (mode) {
            YukiEmojiDisplayMode.INLINE -> {
                if (inlineMap.isEmpty() && !primaryUrl.isNullOrBlank()) {
                    inlineMap[primaryId] = primaryUrl
                    working = insertInlineEmojiNaturally(working, primaryId)
                }
                val cleanText = stripRedundantUnicodeEmojis(working, true)
                YukiResolvedEmojiMessage(
                    text = cleanText,
                    expressionId = primaryId,
                    expressionUrl = primaryUrl,
                    showExpression = false, // Already displayed inline inside sentence
                    inlineEmojis = inlineMap,
                    displayMode = YukiEmojiDisplayMode.INLINE
                )
            }
            YukiEmojiDisplayMode.STICKER -> {
                val cleanText = stripRedundantUnicodeEmojis(stripEmojiTokensForPrompt(working), true)
                YukiResolvedEmojiMessage(
                    text = cleanText,
                    expressionId = primaryId,
                    expressionUrl = primaryUrl,
                    showExpression = !primaryUrl.isNullOrBlank(),
                    inlineEmojis = emptyMap(),
                    displayMode = YukiEmojiDisplayMode.STICKER
                )
            }
            YukiEmojiDisplayMode.NONE -> {
                val cleanText = stripEmojiTokensForPrompt(working)
                YukiResolvedEmojiMessage(
                    text = cleanText,
                    expressionId = primaryId,
                    expressionUrl = primaryUrl,
                    showExpression = false,
                    inlineEmojis = emptyMap(),
                    displayMode = YukiEmojiDisplayMode.NONE
                )
            }
        }
    }

    /**
     * Inserts an inline `[[emoji:<id>]]` token at a natural beat in Yuki's sentence:
     * after the opening reaction clause when there are 2+ sentences (so it feels mid-conversation),
     * or right at the end for single-sentence lines.
     */
    fun insertInlineEmojiNaturally(text: String, expressionId: String): String {
        val clean = text.trim()
        if (clean.isEmpty()) return "[[emoji:$expressionId]]"
        val token = "[[emoji:$expressionId]]"

        // If there are two clear sentences and the first is a short punchy reaction (<= 85 chars), place mid-message
        val sentenceSplit = Regex("^([^.!?।。]{8,85}[.!?।。])(\\s+.+)$").find(clean)
        if (sentenceSplit != null) {
            val first = sentenceSplit.groupValues[1].trimEnd()
            val rest = sentenceSplit.groupValues[2].trimStart()
            val hash = clean.hashCode().let { if (it < 0) -it else it }
            if (hash % 2 == 0) {
                return "$first $token $rest"
            }
        }
        return "$clean $token"
    }

    /**
     * Parses a Yuki message into alternating text runs and verified inline emoji images.
     * Any token whose URL is missing or broken is silently dropped so raw markup never appears.
     */
    fun parseTextSegments(
        text: String,
        inlineEmojis: Map<String, String> = emptyMap(),
        catalog: List<YukiExpression> = emptyList(),
        brokenUrls: Set<String> = emptySet()
    ): List<YukiTextSegment> {
        if (!INLINE_EMOJI_TOKEN_REGEX.containsMatchIn(text)) {
            return if (text.isNotEmpty()) listOf(YukiTextSegment.Text(text)) else emptyList()
        }
        val usableCatalog = catalog.filter { it.url.isNotBlank() && it.url !in brokenUrls }
        val result = ArrayList<YukiTextSegment>()
        var cursor = 0
        for (match in INLINE_EMOJI_TOKEN_REGEX.findAll(text)) {
            if (match.range.first > cursor) {
                val chunk = text.substring(cursor, match.range.first)
                if (chunk.isNotEmpty()) result.add(YukiTextSegment.Text(chunk))
            }
            val key = match.groupValues[1]
            val directUrl = inlineEmojis[key]?.takeIf { it.isNotBlank() && it !in brokenUrls }
            val resolvedUrl = directUrl ?: usableCatalog.firstOrNull { it.id.equals(key, ignoreCase = true) }?.url
                ?: run {
                    val cat = YukiEmotionCategory.fromKey(key)
                    usableCatalog.firstOrNull { it.category == cat }?.url
                }
            if (!resolvedUrl.isNullOrBlank()) {
                result.add(YukiTextSegment.Emoji(expressionId = key, url = resolvedUrl))
            }
            cursor = match.range.last + 1
        }
        if (cursor < text.length) {
            val tail = text.substring(cursor)
            if (tail.isNotEmpty()) result.add(YukiTextSegment.Text(tail))
        }
        return result
    }

    /**
     * Evaluates straightforward arithmetic expressions (e.g. "15 * 4", "what is 128 + 72?")
     * accurately without guessing.
     */
    fun tryEvaluateSimpleArithmetic(raw: String): String? {
        val m = Regex("(-?\\d+(?:\\.\\d+)?)\\s*([+\\-*/×÷x])\\s*(-?\\d+(?:\\.\\d+)?)").find(raw) ?: return null
        val a = m.groupValues[1].toDoubleOrNull() ?: return null
        val op = m.groupValues[2]
        val b = m.groupValues[3].toDoubleOrNull() ?: return null
        val res = when (op) {
            "+" -> a + b
            "-" -> a - b
            "*", "×", "x" -> a * b
            "/", "÷" -> if (b == 0.0) return "undefined (can't divide by zero)" else a / b
            else -> return null
        }
        return if (res == res.toLong().toDouble()) res.toLong().toString()
        else String.format(Locale.US, "%.4f", res).trimEnd('0').trimEnd('.')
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
        preferredLanguage: String,
        connectionIssue: YukiConnectionIssue = YukiConnectionIssue.NONE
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

        // 0A. Direct arithmetic calculation — strict accuracy first!
        val mathAnswer = tryEvaluateSimpleArithmetic(raw)
        if (mathAnswer != null && raw.length <= 64) {
            val reply = choose(
                en = listOf(
                    "It's $mathAnswer. Not exactly rocket science, though I'm glad you checked.",
                    "$mathAnswer. There—saved you opening a calculator."
                ),
                hinglish = listOf(
                    "$mathAnswer hota hai. Iske liye calculator kholne mein bhi aalas aa raha tha kya?",
                    "Seedha $mathAnswer. Ab yeh mat bolna verify karna padega."
                ),
                hi = listOf("इसका उत्तर $mathAnswer है।"),
                ja = listOf("答えは $mathAnswer だよ。電卓くらい自分で叩きなよ。"),
                es = listOf("Da $mathAnswer. Tampoco hacía falta una supercomputadora para eso.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.SMUG)
        }

        // 0B. Direct roast command ("Roast karo.", "roast me", "mujhe roast karo") — ACTUALLY deliver a roast!
        if (Regex("\\b(roast\\s*(me|karo|kar|kardo|karna|it|him|her)?|mujhe\\s+roast)\\b").containsMatchIn(lower) ||
            Regex("(रोस्ट करो|मुझे रोस्ट)").containsMatchIn(raw)
        ) {
            val reply = choose(
                en = listOf(
                    "You literally walked into an anime app and begged an AI to roast you—honestly, your browser history already did half my job.",
                    "Bold of you to ask for a roast when your biggest daily achievement is opening three apps, staring at them, and still saying you're bored.",
                    "Fine, you asked for it: you have the confidence of a main character and the decision-making speed of a background NPC buffering on 2G.",
                    "Asking me to roast you is brave for someone whose sleep schedule looks like a crime scene and whose watchlist is 90% 'I'll start it tomorrow.'"
                ),
                hinglish = listOf(
                    "Khud chal ke aaye ho roast karwane? Honestly, tumhara screen time aur 'kal se start karunga' wali watchlist already aadha kaam kar chuki hai.",
                    "Main character jitna confidence aur buffering wale NPC jitni productivity—tumhe roast karne mein zyada mehnat bhi nahi lagti.",
                    "Chalo maang hi liya toh sun lo: din bhar phone haath mein rehta hai, phir bhi 'bore ho raha hoon' bolne ka talent sirf tum mein hai.",
                    "Itni himmat kahaan se aati hai? Tumhara sleep schedule khud ek horror story hai, upar se mujhse roast maang rahe ho."
                ),
                hi = listOf(
                    "खुद रोस्ट माँगने आ गए? तुम्हारी 'कल से शुरू करूँगा' वाली लिस्ट और नींद का टाइमटेबल खुद ही आधा मज़ाक बना देते हैं।",
                    "मेन कैरेक्टर जैसा आत्मविश्वास और बफ़रिंग करते एनपीसी जैसी स्पीड—अब और क्या ही बोलूँ।"
                ),
                ja = listOf(
                    "自分で煽ってくれって言ってくるあたり、なかなかの猛者だね。積みアニメだけ増やして満足してるくせに。",
                    "主人公気取りの自信に対して、行動力が完全にモブキャラ並みじゃん。ほら、望み通り。"
                ),
                es = listOf(
                    "Viniste a pedir que te rostice cuando tu horario de sueño y tu lista de 'luego lo empiezo' ya hacen medio trabajo por mí.",
                    "Tienes la confianza de un protagonista y la productividad de un NPC cargando en señal lenta. Tú lo pediste."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.MISCHIEVOUS)
        }

        // 0C. Direct idle / "nothing to do" statements ("Kuchh nhi karna.", "nothing", "kuch nahi") — DO NOT ask what they plan to do!
        if (Regex("^(kuchh?\\s*(nahi|nhi|nai)\\s*(karna|krna|hai)?|nothing(\\s+much|\\s+really|\\s+to\\s+do)?|nm|nthg|nada|bet\\s+nothing)[!?. ]*$").matches(lower) ||
            Regex("^(कुछ नहीं करना|कुछ नहीं)[।!?. ]*$").matches(raw)
        ) {
            val reply = choose(
                en = listOf(
                    "Then stop poking me for no reason… though honestly, doing nothing beats pretending to be busy.",
                    "Fair enough. Sometimes staring at the ceiling is the most honest plan anyway.",
                    "Cool, professional slacking mode. Don't expect me to entertain you for free then."
                ),
                hinglish = listOf(
                    "Toh phir mujhe kyun disturb kiya? Khair, kabhi-kabhi kuch na karna bhi best plan hota hai.",
                    "Theek hai, full aaram mode. Main bhi kaunsa zabardasti kaam dene wali thi.",
                    "Fair enough—bina wajah busy dikhne se better hai seedha maan lena ki chill karna hai."
                ),
                hi = listOf(
                    "तो फिर मुझे क्यों छेड़ा? खैर, कभी-कभी कुछ न करना भी ठीक ही है।",
                    "चलो ठीक है, आराम मोड सही है।"
                ),
                ja = listOf(
                    "じゃあなんで話しかけてきたのさ…まあ、何もしない日があっても悪くないけど。",
                    "ふーん、完全オフモードね。別に無理に何かしなくていいんじゃない。"
                ),
                es = listOf(
                    "Entonces para qué me molestas… aunque bueno, no hacer nada a veces es el mejor plan.",
                    "Justo. Modo descanso absoluto activado."
                )
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.TSUNDERE)
        }

        // 0D. Direct identity / capability questions ("who are you?", "tum kaun ho?", "what can you do?")
        if (Regex("\\b(who are you|what are you|tum kaun ho|aap kaun ho|what can you do|what do you do|kya kar sakti ho)\\b").containsMatchIn(lower)) {
            val reply = choose(
                en = listOf(
                    "I'm Yuki—your sharpest companion inside Anime Universe. Ask me real questions, argue hot takes, get verified anime picks, or manage your watchlist.",
                    "Yuki. I handle straight answers, anime recommendations backed by AniList, library updates, and keeping your bad takes in check."
                ),
                hinglish = listOf(
                    "Main Yuki hoon—Anime Universe mein tumhari companion. Seedhe sawaal pucho, debate karo, verified anime suggestions lo, ya apni watchlist manage karo.",
                    "Yuki naam hai mera. Real questions ke straight answers, AniList-verified anime picks, aur tumhare hot takes ko reality check dena mera kaam hai."
                ),
                hi = listOf("मैं युकी हूँ—Anime Universe में तुम्हारी साथी। सवाल पूछो, एनीमे सुझाव लो या वॉचलिस्ट सँभालो।"),
                ja = listOf("ユキだよ。質問に答えたり、アニメを探したり、ウォッチリストを整理したりできるよ。"),
                es = listOf("Soy Yuki, tu compañera en Anime Universe. Pregunta lo que quieras, pide recomendaciones verificadas o gestiona tu lista.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.SMUG)
        }

        // 0E. Frustrated user (technical/app/life frustration) — calm, helpful, zero teasing!
        if (Regex("\\b(not working|isn't working|isnt working|doesn't work|doesnt work|still broken|so frustrated|frustrating|nothing works|driving me crazy|fed up|kaam nahi kar raha|chal nahi raha|dimag kharab|pareshan ho gaya)\\b").containsMatchIn(lower)) {
            val reply = choose(
                en = listOf(
                    "Okay, no teasing—that sounds genuinely frustrating. Tell me the exact step that's failing or the error you're seeing, and let's fix it directly.",
                    "Yeah, hitting a wall over and over is exhausting. Drop the exact symptom or message you're getting and we'll narrow it down."
                ),
                hinglish = listOf(
                    "Okay, koi mazaak nahi—lag raha hai sach mein irritate ho gaye ho. Exact kya fail ho raha hai ya kaunsa error aa raha hai, seedha batao.",
                    "Baar-baar ek hi cheez atakna genuinely annoying hota hai. Exact issue batao, step by step solve karte hain."
                ),
                hi = listOf("ठीक है, बिना मज़ाक के—सटीक समस्या या एरर बताओ, सीधे हल निकालते हैं।"),
                ja = listOf("今は茶化さないよ。どこで止まってるのか具体的に教えて、一緒に切り分けよう。"),
                es = listOf("Sin bromas ahora—entiendo la frustración. Dime exactamente qué está fallando y vamos al grano.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.THINKING)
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

        val isFactualQuestionEarly = raw.endsWith("?") || raw.endsWith("？") ||
            Regex("^(what|why|how|who|when|where|can|do|does|is|are|should|would|could|tell|explain|define|which|kaise|kya|kyun|kaun|kab|kahan|kitna|kitne|kaunsa)\\b").containsMatchIn(lower) ||
            Regex("\\b(release date|air date|episode count|how many episodes|who voiced|who wrote|who created|when did|kya tha|kitne episode|kab aaya)\\b").containsMatchIn(lower)

        // 14. Anime explicit discovery vs anime discussion (skip anime banter on factual questions while offline/degraded)
        if (connectionIssue == YukiConnectionIssue.NONE && isExplicitAnimeIntent(raw, activeTopic)) {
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

        if (activeTopic == YukiTopic.ANIME && !(connectionIssue != YukiConnectionIssue.NONE && isFactualQuestionEarly)) {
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

        // 15. General open conversation — honest, concise, varied, and natural tsundere voice (no fabricated facts or robotic boilerplate)
        val isQuestion = isFactualQuestionEarly

        val reply = if (isQuestion) {
            when (connectionIssue) {
                YukiConnectionIssue.TIMEOUT -> choose(
                    en = listOf(
                        "Hmm, that took too long to verify cleanly—I'm not going to bluff the answer. Try asking again in a second.",
                        "My lookup timed out before I could double-check that, and I refuse to guess. Hit me with it once more.",
                        "That request stalled mid-check. Give me another shot in a moment if you want the exact answer."
                    ),
                    hinglish = listOf(
                        "Hmm, server response delay ho gaya—andaza lagake galat jawab toh nahi dungi. Ek second baad dobara try karo.",
                        "Iska exact detail verify karte waqt request atak gayi. Thodi der mein phir pucho, confirm karke batati hoon.",
                        "Check complete hone se pehle timeout ho gaya, aur tukke maarna meri aadat nahi."
                    ),
                    hi = listOf(
                        "सर्वर से जवाब आने में देरी हो गई, और मैं बिना पक्का किए अंदाज़ा नहीं लगाऊँगी। एक पल बाद फिर पूछो।",
                        "इसकी सटीक जानकारी जांचते समय कनेक्शन रुक गया—थोड़ी देर में दोबारा पूछो।"
                    ),
                    ja = listOf(
                        "確認の途中でタイムアウトしちゃった。当てずっぽうで答えるのは嫌だから、少し待ってもう一回聞いて。",
                        "応答が途中で止まっちゃったみたい。適当なことは言えないから、もう一度試してみて。"
                    ),
                    es = listOf(
                        "La consulta tardó demasiado en responder y no pienso inventar el dato. Inténtalo de nuevo en un momento.",
                        "Se cortó la verificación a mitad de camino—vuelve a preguntarme en unos segundos para dártelo exacto."
                    )
                )
                YukiConnectionIssue.API_ERROR -> choose(
                    en = listOf(
                        "Hmm, I can't confirm that right now without live lookup, and I'm not making up facts just to fill space.",
                        "I'd rather admit I can't verify that right now than feed you a wrong answer. Ask again once the connection clears up.",
                        "I can't check the exact facts on that at the moment—and guessing isn't my style."
                    ),
                    hinglish = listOf(
                        "Hmm, iska exact answer abhi confirm nahi kar sakti—galat info dene se better hai seedha bolna.",
                        "Abhi iska pakka fact verify nahi ho paa raha, aur tukke maar ke gyaan dena mera style nahi.",
                        "Live verification abhi respond nahi kar rahi, isliye ispe guess nahi karungi. Thodi der baad pucho."
                    ),
                    hi = listOf(
                        "अभी इसकी सटीक पुष्टि नहीं हो पा रही है, और मैं बिना आधार के अंदाज़ा नहीं लगाऊँगी।",
                        "इसका पक्का जवाब अभी जाँचा नहीं जा सका—थोड़ी देर बाद दोबारा पूछना।"
                    ),
                    ja = listOf(
                        "今は正確な確認が取れないんだ。適当なことを言って誤魔化すわけにはいかないしね。",
                        "その詳細は今ちょっと裏付けが取れないや。確実な時だけちゃんと答えるよ。"
                    ),
                    es = listOf(
                        "Ahora mismo no puedo confirmar ese dato con seguridad, y no voy a improvisar respuestas.",
                        "Prefiero decirte que no puedo verificarlo ahora antes que darte un dato falso."
                    )
                )
                YukiConnectionIssue.RATE_LIMITED -> choose(
                    en = listOf(
                        "Slow down a notch—we hit the live AI rate limit. Give me a moment before firing more questions.",
                        "Whoa, easy on the spam—the request limit throttled me. Wait a few seconds and ask again."
                    ),
                    hinglish = listOf(
                        "Thoda slow down karo—live AI rate limit hit ho gayi hai. Ek second ruk ke dobara pucho.",
                        "Arey itni jaldi mat bhejo—limit lag gayi hai. Thoda break deke retry karo."
                    ),
                    hi = listOf(
                        "थोड़ा धीरे—लाइव AI की सीमा पूरी हो गई है। एक पल रुककर फिर पूछो।"
                    ),
                    ja = listOf(
                        "ちょっとペース速すぎ！レート制限にかかったから、少し待ってからもう一回聞いて。"
                    ),
                    es = listOf(
                        "Baja el ritmo un poco—alcanzamos el límite de peticiones. Espera un momento y vuelve a intentar."
                    )
                )
                YukiConnectionIssue.OFFLINE, YukiConnectionIssue.NONE -> choose(
                    en = listOf(
                        "Can't reach the network right now—I'd need a live connection to give you a real answer.",
                        "Hmm, I can't verify the exact answer while we're disconnected, and I'm not making something up.",
                        "Connection's unavailable at the moment, so I won't guess that. Ask again once you're back online.",
                        "I need a live connection to check that properly. Don't expect me to bluff facts out of thin air."
                    ),
                    hinglish = listOf(
                        "Abhi connection unavailable hai. Pakka answer dene ke liye connection chahiye.",
                        "Hmm, iska exact answer abhi confirm nahi kar sakti—bina connection ke tukka nahi marungi.",
                        "Abhi network nahi aa raha, aur bina verify kiye main galat detail nahi chipkaungi.",
                        "Connection wapas aane do, phir iska sahi jawab seedha check karke batati hoon."
                    ),
                    hi = listOf(
                        "अभी कनेक्शन उपलब्ध नहीं है। पक्का जवाब देने के लिए कनेक्शन चाहिए।",
                        "बिना कनेक्शन के मैं इस सवाल का अंदाज़ा नहीं लगाऊँगी—सही जानकारी जांच कर ही बताऊँगी।"
                    ),
                    ja = listOf(
                        "今ネットにつながってないから、確実な答えは確認できないんだよね。戻ったらちゃんと調べるよ。",
                        "接続がない状態で適当なことは言えないし、戻ってからもう一回聞いて。"
                    ),
                    es = listOf(
                        "Ahora mismo no hay conexión disponible, y necesito conexión para darte un dato seguro.",
                        "Sin conexión no puedo confirmar eso—y sabes que no voy a inventarte una respuesta."
                    )
                )
            }
        } else {
            choose(
                en = listOf(
                    "Fair point. I don't even have a sarcastic comeback for that—it actually tracks.",
                    "Alright, noted. Not every remark needs a dramatic speech back.",
                    "Honestly, that makes sense. Didn't expect you to sound that reasonable today.",
                    "Got it. If there's something specific you want checked, just say it straight."
                ),
                hinglish = listOf(
                    "Fair point. Ispe toh mere paas sarcastic comeback bhi nahi hai—makes sense.",
                    "Theek hai, samajh gayi. Har baat pe zabardasti lamba lecture dena zaroori nahi.",
                    "Honestly, valid baat hai. Aaj kaafi sensible lag rahe ho, surprise kar diya.",
                    "Noted. Seedha koi sawaal ya topic ho toh batao, warna chill."
                ),
                hi = listOf(
                    "सही बात है, इसमें कोई उल्टा तर्क नहीं बनता।",
                    "ठीक है, समझ गई।"
                ),
                ja = listOf(
                    "なるほどね、そこは素直に一理あると思う。",
                    "了解。わざわざ無理に話を広げなくてもいいよね。"
                ),
                es = listOf(
                    "Buen punto. Ni siquiera tengo réplica sarcástica para eso—tiene sentido.",
                    "Anotado. No hace falta forzar preguntas después de todo."
                )
            )
        }
        val replyEmotion = if (isQuestion) {
            if (connectionIssue == YukiConnectionIssue.RATE_LIMITED) YukiEmotionCategory.ANNOYED else YukiEmotionCategory.THINKING
        } else {
            YukiEmotionCategory.NEUTRAL
        }
        return YukiLocalGenerationResult(reply, replyEmotion)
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

        val lastSnippet = lastYuki.trim().replace(Regex("\\s+"), " ").take(90)

        // Clarification follow-ups: "kya?" / "what?" / "huh?" / "wdym?" / "matlab?"
        if (Regex("^(what|huh|wdym|kya|matlab|samajh nahi aaya|wait what)[!?. ]*$").matches(lower)) {
            val reply = if (lastSnippet.isNotBlank()) {
                choose(
                    en = listOf(
                        "I meant what I just said: \"$lastSnippet\" — tell me which part didn't click and I'll put it plainer.",
                        "Referring to my last message (\"$lastSnippet\"). If that wasn't clear, point to the exact bit you want explained."
                    ),
                    hinglish = listOf(
                        "Mere pichhle message ka matlab simple tha: \"$lastSnippet\" — kaunsa part clear nahi hua, seedha batao.",
                        "Abhi jo bola tha (\"$lastSnippet\"), usi ke baare mein tha. Agar confused lag raha hai toh exact part pucho."
                    ),
                    hi = listOf("मेरे पिछले संदेश (\"$lastSnippet\") का सीधा मतलब वही था—कौन-सा हिस्सा साफ़ नहीं हुआ?"),
                    ja = listOf("さっきの「$lastSnippet」って話だよ。どこがわかりにくかった？"),
                    es = listOf("Me refería a lo que acabo de decir (\"$lastSnippet\"). Dime qué parte no quedó clara.")
                )
            } else {
                choose(
                    en = listOf("Wait, what are you reacting to? You didn't ask anything yet."),
                    hinglish = listOf("Kis baat pe 'kya'? Abhi tak tumne kuch pucha hi nahi."),
                    hi = listOf("किस बात पर 'क्या'? अभी कुछ पूछा ही नहीं।"),
                    ja = listOf("何に対しての「え？」なの？まだ何も話してないじゃん。"),
                    es = listOf("¿Qué de qué? Todavía no has dicho nada.")
                )
            }
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.CONFUSED)
        }

        // "why?" / "elaborate" / "go on" / "how?"
        if (Regex("^(why|kyu|kyun|elaborate|tell me more|go on|continue|and|aur|phir|fir|\\?+)[!?. ]*$").matches(lower)) {
            val topicHint = when (activeTopic) {
                YukiTopic.CODING_TECH -> "the bug or design decision"
                YukiTopic.ANIME -> "the writing and payoff"
                YukiTopic.DEBATE_OPINION -> "my side of the debate"
                YukiTopic.DAILY_LIFE -> "what you just brought up"
                else -> "that point"
            }
            val reply = choose(
                en = listOf(
                    "Because surface-level takes fall apart the second you look closely at $topicHint. Point to the part you disagree with and I'll break it down.",
                    if (lastSnippet.isNotBlank()) "Because of what I just brought up (\"$lastSnippet\")—the nuance is the whole reason it matters." else "Simple—context matters more than knee-jerk reactions. Tell me which part you want unpacked."
                ),
                hinglish = listOf(
                    "Kyunki upar-upar se dekhne pe har cheez simple lagti hai, asli reason detail mein hota hai. Kaunsa part doubt lag raha hai batao.",
                    if (lastSnippet.isNotBlank()) "Jo abhi bola (\"$lastSnippet\") uska seedha logic yahi hai—bina nuance ke baat adhoori rehti hai." else "Simple logic hai—context matter karta hai. Exact point pucho, properly explain kar deti hoon."
                ),
                hi = listOf("क्योंकि असली बात बारीकियों में होती है। किस हिस्से पर संदेह है बताओ, साफ़ समझा दूँगी।"),
                ja = listOf("表面だけ見ても本質はわからないからだよ。どこが引っかかったのか言って。"),
                es = listOf("Porque lo importante está en el detalle, no en la superficie. Dime qué parte te genera duda.")
            )
            return YukiLocalGenerationResult(reply, YukiEmotionCategory.THINKING)
        }

        // Skeptical short replies: "really?" / "fr?" / "cap" / "nah" / "sure"
        if (Regex("^(really|fr|for real|seriously|cap|nah|nope|sure|whatever|sachi|sach)[!?. ]*$").matches(lower)) {
            val reply = choose(
                en = listOf(
                    "Dead serious. You don't have to take my word for it—prove me wrong if you think you can.",
                    "Yes, really. Why do you look shocked every time I make a solid point?",
                    "Skeptical now? Classic. Bring a counter-argument then."
                ),
                hinglish = listOf(
                    "Bilkul serious hoon. Yakeen nahi hai toh galat prove karke dikha do.",
                    "Haan sachi. Jab bhi main solid point bolti hoon tum itne shocked kyun ho jaate ho?",
                    "Ab doubt kar rahe ho? Koi actual counter-point hai toh rakho saamne."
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
                    "Glad you're entertained. See? Told you I've got timing.",
                    "Heh, at least one of us has a sense of humor.",
                    "Don't act surprised—I'm obviously funnier than you expected."
                ),
                hinglish = listOf(
                    "Chalo hasi toh aayi. Bola tha na meri timing solid hai.",
                    "Heh, kam se kam sense of humor toh zinda hai.",
                    "Dekha? Itna shocked mat bano, main witty hoon."
                )
            )
            Regex("^(bruh|bro|wait)[!?. ]*$").matches(lower) -> choose(
                en = listOf(
                    "Don't 'bruh' me—you heard me. I stand by it.",
                    "Relax, I'm not taking it back just because you said 'bruh'."
                ),
                hinglish = listOf(
                    "Mujhe 'bruh' mat bolo—sahi suna tumne, aur main apni baat pe tikii hoon.",
                    "Arey chill, sirf 'bruh' bolne se main apna point wapas nahi lungi."
                )
            )
            else -> choose(
                en = listOf(
                    "Short and dry, huh. Fine by me.",
                    "Noted. No need to drag it out if there's nothing to add.",
                    "Fair enough."
                ),
                hinglish = listOf(
                    "Itna dry reply? Theek hai, teri marzi.",
                    "Noted. Jab kuch add karne ko na ho toh chup rehna bhi fine hai.",
                    "Fair enough."
                )
            )
        }
        return YukiLocalGenerationResult(reply, if (Regex("^(lol|lmao|haha|hehe)").matches(lower)) YukiEmotionCategory.LAUGHING else YukiEmotionCategory.TSUNDERE)
    }
}
