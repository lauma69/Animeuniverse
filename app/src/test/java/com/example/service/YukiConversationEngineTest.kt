package com.example.service

import com.example.model.YukiChatMessage
import com.example.model.YukiConnectionIssue
import com.example.model.YukiEmotionCategory
import com.example.model.YukiEmojiDisplayMode
import com.example.model.YukiExpression
import com.example.model.YukiLanguageHelper
import com.example.model.YukiPersonalityIntensity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class YukiConversationEngineTest {

    private fun userMsg(id: String, text: String) = YukiChatMessage(
        id = id,
        isUser = true,
        text = text
    )

    private fun yukiMsg(
        id: String,
        text: String,
        emotion: YukiEmotionCategory = YukiEmotionCategory.SMUG,
        showExpression: Boolean = false
    ) = YukiChatMessage(
        id = id,
        isUser = false,
        text = text,
        emotion = emotion,
        expressionId = emotion.key,
        showExpression = showExpression
    )

    // Scenario 1: Direct factual / arithmetic question accuracy + honest offline fallback
    @Test
    fun scenario1_directFactualQuestionsAccurateAndHonestOffline() {
        val math = YukiConversationEngine.generateContextualLocalReply(
            "What is 25 * 4?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertTrue("Expected exact answer 100, got: ${math.text}", math.text.contains("100"))
        assertFalse(math.shouldSearchAnime)

        val identity = YukiConversationEngine.generateContextualLocalReply(
            "Who are you and what can you do?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertTrue(identity.text.contains("Yuki"))
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(identity.text))

        // Open-ended factual question offline admits limitation honestly without generic filler or fabrication
        val openFact = YukiConversationEngine.generateContextualLocalReply(
            "What is the capital of Mongolia?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en",
            YukiConnectionIssue.OFFLINE
        )
        val openLower = openFact.text.lowercase()
        assertTrue(
            "Expected honest connection/verification notice, got: ${openFact.text}",
            listOf("connection", "network", "disconnected", "verify", "confirm", "guess", "bluff", "online").any { openLower.contains(it) }
        )
        assertFalse("Must never fabricate Mongolia's capital offline", openLower.contains("ulaanbaatar"))
        assertFalse("Must not use robotic boilerplate", openLower.contains("running in offline fallback"))
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(openFact.text))
    }

    // Scenario 2: Follow-up questions ("kya?", "why?", "really?") reference previous message
    @Test
    fun scenario2_followUpQuestionsResolvePreviousContext() {
        val history = mutableListOf(
            userMsg("u1", "My Python API keeps crashing with a null pointer error"),
            yukiMsg("y1", "Drop the stack trace instead of guessing—let's find the root cause.", YukiEmotionCategory.THINKING)
        )

        val kyaRes = YukiConversationEngine.generateContextualLocalReply("kya?", history, YukiPersonalityIntensity.CLASSIC, "hinglish")
        assertTrue("Expected clarification referencing previous Yuki reply, got: ${kyaRes.text}", kyaRes.text.contains("Drop the stack trace"))
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(kyaRes.text))

        val whyRes = YukiConversationEngine.generateContextualLocalReply("why?", history, YukiPersonalityIntensity.CLASSIC, "en")
        assertFalse(whyRes.shouldSearchAnime)
        assertFalse(whyRes.text.lowercase().contains("still watching"))
        assertEquals(YukiTopic.CODING_TECH, YukiConversationEngine.inferActiveTopic("why?", history))

        history.add(userMsg("u2", "why?"))
        history.add(yukiMsg("y2", whyRes.text, whyRes.emotion))

        val reallyRes = YukiConversationEngine.generateContextualLocalReply("really?", history, YukiPersonalityIntensity.CLASSIC, "en")
        assertNotEquals(whyRes.text, reallyRes.text)
        assertFalse(YukiConversationEngine.isTooSimilarToRecent(reallyRes.text, listOf(whyRes.text)))
    }

    // Scenario 3: Ambiguous short messages do not restart or output banned filler
    @Test
    fun scenario3_ambiguousShortMessagesAvoidFillerAndLoops() {
        val history = listOf(
            userMsg("u1", "Just finished my assignment"),
            yukiMsg("y1", "Nice, finally crossed one off.", YukiEmotionCategory.SMUG)
        )
        val okRes = YukiConversationEngine.generateContextualLocalReply("ok", history, YukiPersonalityIntensity.CLASSIC, "hinglish")
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(okRes.text))
        assertFalse(okRes.text.lowercase().contains("next kya scene hai"))
        assertFalse(okRes.text.lowercase().contains("okay, got it"))
    }

    // Scenario 4: Casual conversations ("Kuchh nhi karna.", "bored") follow intent naturally
    @Test
    fun scenario4_casualIdleConversationRespectsIntent() {
        val idleHinglish = YukiConversationEngine.generateContextualLocalReply(
            "Kuchh nhi karna.",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "hinglish"
        )
        assertFalse(idleHinglish.shouldSearchAnime)
        assertFalse("Must not ask what they plan to do: ${idleHinglish.text}", idleHinglish.text.lowercase().contains("karne ka soch"))
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(idleHinglish.text))

        val idleEn = YukiConversationEngine.generateContextualLocalReply(
            "nothing",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(idleEn.text))
    }

    // Scenario 5: Roasting commands & playful arguments
    @Test
    fun scenario5_roastingCommandAndPlayfulArguments() {
        val roastHinglish = YukiConversationEngine.generateContextualLocalReply(
            "Roast karo.",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "hinglish"
        )
        assertEquals(YukiEmotionCategory.MISCHIEVOUS, roastHinglish.emotion)
        assertFalse(roastHinglish.shouldSearchAnime)
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(roastHinglish.text))
        assertTrue("Expected real playful roast, got: ${roastHinglish.text}", roastHinglish.text.length >= 40)

        val sarc = YukiConversationEngine.generateContextualLocalReply(
            "oh wow genius move",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertTrue(sarc.emotion in setOf(YukiEmotionCategory.SARCASTIC, YukiEmotionCategory.SMUG, YukiEmotionCategory.DISBELIEF))

        val harsh = YukiConversationEngine.generateContextualLocalReply(
            "you're wrong and that take is stupid",
            emptyList(),
            YukiPersonalityIntensity.SPICY,
            "en"
        )
        assertTrue(harsh.emotion in setOf(YukiEmotionCategory.ANGRY, YukiEmotionCategory.ANNOYED, YukiEmotionCategory.SMUG, YukiEmotionCategory.TSUNDERE))
    }

    // Scenario 6: Serious conversations drop tsundere attitude with warmth
    @Test
    fun scenario6_seriousDistressDropsTsundereAttitudeWithKindness() {
        val res = YukiConversationEngine.generateContextualLocalReply(
            "I had a really rough day and I feel overwhelmed and sad",
            emptyList(),
            YukiPersonalityIntensity.SPICY,
            "en"
        )
        assertEquals(YukiEmotionCategory.WORRIED, res.emotion)
        assertFalse(res.shouldSearchAnime)
    }

    // Scenario 7: Frustrated user messages receive grounded help without teasing
    @Test
    fun scenario7_frustratedUserGetsGroundedHelpNotTeasing() {
        val res = YukiConversationEngine.generateContextualLocalReply(
            "This thing is still broken and nothing works, I'm so frustrated",
            emptyList(),
            YukiPersonalityIntensity.SPICY,
            "en"
        )
        assertTrue(res.emotion in setOf(YukiEmotionCategory.THINKING, YukiEmotionCategory.WORRIED))
        assertFalse(res.shouldSearchAnime)
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(res.text))
    }

    // Scenario 8: Topic changes track domain cleanly without anime spam
    @Test
    fun scenario8_suddenTopicShiftsTrackCorrectDomainWithoutAnimeSpam() {
        val history = mutableListOf(
            userMsg("u1", "Recommend a dark psychological anime like Death Note"),
            yukiMsg("y1", "Start with Monster or Code Geass if you want sharp mind games.", YukiEmotionCategory.EXCITED)
        )

        val codingShift = YukiConversationEngine.generateContextualLocalReply(
            "Anyway I have a Kotlin compile bug in my Android project",
            history,
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertEquals(YukiTopic.CODING_TECH, YukiConversationEngine.inferActiveTopic("Anyway I have a Kotlin compile bug in my Android project", history))
        assertFalse(codingShift.shouldSearchAnime)

        history.add(userMsg("u2", "Anyway I have a Kotlin compile bug in my Android project"))
        history.add(yukiMsg("y2", codingShift.text, codingShift.emotion))

        val lifeShift = YukiConversationEngine.generateContextualLocalReply(
            "Also I'm super bored at college waiting for my exam",
            history,
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertEquals(YukiTopic.DAILY_LIFE, YukiConversationEngine.inferActiveTopic("Also I'm super bored at college waiting for my exam", history))
        assertFalse(lifeShift.shouldSearchAnime)

        val animeRes = YukiConversationEngine.generateContextualLocalReply(
            "Recommend a great cyberpunk sci-fi anime to watch",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertTrue(animeRes.shouldSearchAnime)
    }

    // Scenario 9: Selective real character emoji selection across emotions
    @Test
    fun scenario9_selectiveEmojiSelectionCooldownAndBrokenUrlExclusion() {
        assertEquals(21, YukiEmotionCategory.entries.size)
        assertEquals(YukiEmotionCategory.SMUG, YukiEmotionCategory.fromKey("smirk"))
        assertEquals(YukiEmotionCategory.DISBELIEF, YukiEmotionCategory.fromKey("eyeroll"))
        assertEquals(YukiEmotionCategory.EMBARRASSED, YukiEmotionCategory.fromKey("flustered"))

        // Never attach inline sticker when no real yuki_bot_emojis bucket asset is loaded
        assertFalse(
            YukiConversationEngine.shouldAttachInlineExpression(
                emotion = YukiEmotionCategory.SMUG,
                userMessage = "roast me",
                replyText = "Bold of you.",
                history = emptyList(),
                hasRealBucketAsset = false
            )
        )

        // Never attach inline sticker on plain neutral reply even with bucket loaded
        assertFalse(
            YukiConversationEngine.shouldAttachInlineExpression(
                emotion = YukiEmotionCategory.NEUTRAL,
                userMessage = "noted",
                replyText = "Fair point.",
                history = emptyList(),
                hasRealBucketAsset = true
            )
        )

        // Attach on expressive reaction with real bucket asset
        assertTrue(
            YukiConversationEngine.shouldAttachInlineExpression(
                emotion = YukiEmotionCategory.MISCHIEVOUS,
                userMessage = "roast karo",
                replyText = "Main character confidence, NPC productivity.",
                history = emptyList(),
                hasRealBucketAsset = true
            )
        )

        // Step down from sticker to inline after 2 consecutive sticker turns for non-peak emotion
        val twoStickerHistory = listOf(
            yukiMsg("b1", "One", YukiEmotionCategory.SMUG, showExpression = true),
            yukiMsg("b2", "Two", YukiEmotionCategory.SARCASTIC, showExpression = true)
        )
        assertEquals(
            YukiEmojiDisplayMode.INLINE,
            YukiConversationEngine.decideEmojiDisplayMode(
                emotion = YukiEmotionCategory.SMUG,
                userMessage = "again",
                replyText = "Sure.",
                history = twoStickerHistory,
                hasRealBucketAsset = true,
                modelSuggestedMode = YukiEmojiDisplayMode.STICKER
            )
        )
        // Peak standalone emotions like ANGRY still get a reaction sticker
        assertEquals(
            YukiEmojiDisplayMode.STICKER,
            YukiConversationEngine.decideEmojiDisplayMode(
                emotion = YukiEmotionCategory.ANGRY,
                userMessage = "you're useless",
                replyText = "Excuse me?!",
                history = twoStickerHistory,
                hasRealBucketAsset = true
            )
        )

        val catalog = listOf(
            YukiExpression(id = "yuki_smug_1", fileName = "smug_1.png", storagePath = "smug_1.png", category = YukiEmotionCategory.SMUG, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/smug_1.png"),
            YukiExpression(id = "yuki_smug_2", fileName = "smug_2.png", storagePath = "smug_2.png", category = YukiEmotionCategory.SMUG, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/smug_2.png"),
            YukiExpression(id = "yuki_smug_broken", fileName = "broken.png", storagePath = "smug_broken.png", category = YukiEmotionCategory.SMUG, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/broken.png"),
            YukiExpression(id = "yuki_worried_1", fileName = "worried_1.png", storagePath = "worried_1.png", category = YukiEmotionCategory.WORRIED, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/worried_1.png")
        )

        val brokenSet = setOf("https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/broken.png")
        val firstPick = YukiConversationEngine.pickExpression(
            userMessage = "nice try",
            replyText = "Obviously I won.",
            emotion = YukiEmotionCategory.SMUG,
            catalog = catalog,
            recentExpressionIds = emptyList(),
            brokenUrls = brokenSet
        )
        assertNotNull(firstPick.second)
        assertFalse(firstPick.second in brokenSet)

        val secondPick = YukiConversationEngine.pickExpression(
            userMessage = "another try",
            replyText = "Still ahead of you.",
            emotion = YukiEmotionCategory.SMUG,
            catalog = catalog,
            recentExpressionIds = listOf(firstPick.first),
            brokenUrls = brokenSet
        )
        assertNotEquals(firstPick.first, secondPick.first)

        val missingAssetPick = YukiConversationEngine.pickExpression(
            userMessage = "hey",
            replyText = "yo",
            emotion = YukiEmotionCategory.HAPPY,
            catalog = listOf(catalog[2]),
            recentExpressionIds = emptyList(),
            brokenUrls = brokenSet
        )
        assertNull(missingAssetPick.second)

        assertEquals("Haha nice try", YukiConversationEngine.stripRedundantUnicodeEmojis("Haha nice try 😂🔥", hasCharacterImage = true))
    }

    // Scenario 10: Repeated messages, long conversations, and banned filler filter
    @Test
    fun scenario10_repeatedMessagesLongConversationsAndZeroBannedFiller() {
        // Banned filler detector catches every forbidden chatbot cliché
        listOf(
            "What should we do next?",
            "Ab kya scene hai?",
            "Okay, got it—par sirf itne pe mat ruko, next kya scene hai?",
            "Hmm, samajh gayi. Ab ispe tum kya karne ka soch rahe ho?",
            "Tell me more.",
            "What are you thinking?",
            "Anything else?",
            "So, what next?"
        ).forEach { phrase ->
            assertTrue("Expected filler detector to catch: $phrase", YukiConversationEngine.isGenericChatbotFiller(phrase))
        }

        // Repeated identical input triggers callout, not loop
        val repeatHistory = listOf(
            userMsg("u1", "tell me something"),
            yukiMsg("y1", "Give me a topic first.", YukiEmotionCategory.SMUG)
        )
        val repeatRes = YukiConversationEngine.generateContextualLocalReply("tell me something", repeatHistory, YukiPersonalityIntensity.CLASSIC, "en")
        assertEquals(YukiEmotionCategory.DISBELIEF, repeatRes.emotion)
        assertNotEquals("Give me a topic first.", repeatRes.text)

        // Long 12-turn conversation with zero duplicate consecutive replies & zero filler
        val inputs = listOf(
            "hey",
            "roast me",
            "what is 12 * 8?",
            "nothing",
            "oh wow genius",
            "you're cute though",
            "my javascript api broke again",
            "why?",
            "hot take: coffee is better than tea",
            "you're wrong",
            "sorry my bad",
            "kya?"
        )
        val history = mutableListOf<YukiChatMessage>()
        val replies = mutableListOf<String>()

        inputs.forEachIndexed { i, input ->
            val res = YukiConversationEngine.generateContextualLocalReply(input, history, YukiPersonalityIntensity.CLASSIC, "en")
            assertTrue("Reply should not be blank for turn $i ($input)", res.text.isNotBlank())
            assertFalse("Reply must not contain banned filler on turn $i: ${res.text}", YukiConversationEngine.isGenericChatbotFiller(res.text))
            if (replies.isNotEmpty()) {
                assertNotEquals("Consecutive duplicate reply on turn $i ($input)", replies.last(), res.text)
            }
            assertFalse("Unexpected watching-status nag on turn $i", res.text.lowercase().contains("still watching"))
            history.add(userMsg("u$i", input))
            history.add(yukiMsg("y$i", res.text, res.emotion))
            replies.add(res.text)
        }

        assertTrue("Expected high reply diversity, got ${replies.toSet().size}", replies.toSet().size >= 11)

        // Language greetings also contain zero banned filler or watching-status nags
        listOf("en", "hinglish", "hi", "ja", "es").forEach { lang ->
            val welcome = YukiLanguageHelper.welcomeMessage(lang)
            val confirmed = YukiLanguageHelper.languageConfirmedReply(lang)
            assertFalse(YukiConversationEngine.isGenericChatbotFiller(welcome))
            assertFalse(YukiConversationEngine.isGenericChatbotFiller(confirmed))
            assertFalse(welcome.lowercase().contains("still watching"))
            assertFalse(confirmed.lowercase().contains("still watching"))
        }
    }

    // Scenario 11: Dynamic inline sentence emojis + standalone reaction stickers from yuki_bot_emojis
    @Test
    fun scenario11_inlineSentenceEmojisStickersAndSafeFallback() {
        val smugUrl = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/yuki_smug.png"
        val angryUrl = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/yuki_angry.png"
        val laughUrl = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/yuki_laugh.png"
        val brokenUrl = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/broken.png"

        val catalog = listOf(
            YukiExpression(id = "yuki_smug", fileName = "yuki_smug.png", storagePath = "yuki_smug.png", category = YukiEmotionCategory.SMUG, url = smugUrl),
            YukiExpression(id = "yuki_angry", fileName = "yuki_angry.png", storagePath = "yuki_angry.png", category = YukiEmotionCategory.ANGRY, url = angryUrl),
            YukiExpression(id = "yuki_laugh", fileName = "yuki_laugh.png", storagePath = "yuki_laugh.png", category = YukiEmotionCategory.LAUGHING, url = laughUrl),
            YukiExpression(id = "yuki_broken", fileName = "broken.png", storagePath = "broken.png", category = YukiEmotionCategory.HAPPY, url = brokenUrl)
        )
        val brokenSet = setOf(brokenUrl)

        // 1. Playful smug banter embeds real bucket emoji inline inside sentence
        val inlineRes = YukiConversationEngine.resolveMessageWithBucketEmojis(
            rawText = "Obviously I knew that — did you actually doubt me?",
            emotion = YukiEmotionCategory.SMUG,
            userMessage = "you got it right",
            history = emptyList(),
            catalog = catalog,
            recentExpressionIds = emptyList(),
            brokenUrls = brokenSet
        )
        assertEquals(YukiEmojiDisplayMode.INLINE, inlineRes.displayMode)
        assertFalse("Inline mode should not duplicate a big standalone sticker", inlineRes.showExpression)
        assertTrue("Expected [[emoji:yuki_smug]] inside text: ${inlineRes.text}", inlineRes.text.contains("[[emoji:yuki_smug]]"))
        assertEquals(smugUrl, inlineRes.inlineEmojis["yuki_smug"])

        // 2. Explicit Unicode emojis are automatically upgraded to real bucket inline tokens
        val unicodeUpgrade = YukiConversationEngine.resolveMessageWithBucketEmojis(
            rawText = "Haha nice try 😂 you really thought that would work 😏",
            emotion = YukiEmotionCategory.LAUGHING,
            userMessage = "gotcha",
            history = emptyList(),
            catalog = catalog,
            recentExpressionIds = emptyList(),
            brokenUrls = brokenSet
        )
        assertEquals(YukiEmojiDisplayMode.INLINE, unicodeUpgrade.displayMode)
        assertTrue(unicodeUpgrade.text.contains("[[emoji:yuki_laugh]]"))
        assertTrue(unicodeUpgrade.text.contains("[[emoji:yuki_smug]]"))
        assertFalse("Unicode emojis must be replaced with real bucket tokens", unicodeUpgrade.text.contains("😂"))

        // 3. Big dramatic reaction (ANGRY) uses normal standalone reaction sticker cleanly
        val stickerRes = YukiConversationEngine.resolveMessageWithBucketEmojis(
            rawText = "Excuse me?! Don't test my patience right now.",
            emotion = YukiEmotionCategory.ANGRY,
            userMessage = "you are dumb",
            history = emptyList(),
            catalog = catalog,
            recentExpressionIds = emptyList(),
            brokenUrls = brokenSet
        )
        assertEquals(YukiEmojiDisplayMode.STICKER, stickerRes.displayMode)
        assertTrue("Sticker mode should show standalone sticker", stickerRes.showExpression)
        assertEquals(angryUrl, stickerRes.expressionUrl)
        assertFalse("Sticker mode text should not contain inline tokens", stickerRes.text.contains("[[emoji:"))

        // 4. Heavy neutral factual answer stays clean plain text (NONE)
        val factual = "Kotlin coroutines suspend execution without blocking the underlying OS thread, allowing thousands of concurrent operations on a small thread pool while structured concurrency ensures child jobs cancel automatically when their parent scope ends. This avoids callback hell and simplifies error propagation across async boundaries."
        val noneRes = YukiConversationEngine.resolveMessageWithBucketEmojis(
            rawText = factual,
            emotion = YukiEmotionCategory.THINKING,
            userMessage = "explain kotlin coroutines",
            history = emptyList(),
            catalog = catalog,
            recentExpressionIds = emptyList(),
            brokenUrls = brokenSet
        )
        assertEquals(YukiEmojiDisplayMode.NONE, noneRes.displayMode)
        assertFalse(noneRes.showExpression)
        assertTrue(noneRes.inlineEmojis.isEmpty())

        // 5. parseTextSegments resolves valid inline tokens and silently strips broken/missing tokens
        val segs = YukiConversationEngine.parseTextSegments(
            text = "Nice [[emoji:yuki_smug]] try [[emoji:yuki_broken]] buddy!",
            inlineEmojis = mapOf("yuki_smug" to smugUrl, "yuki_broken" to brokenUrl),
            catalog = catalog,
            brokenUrls = brokenSet
        )
        val emojiSegs = segs.filterIsInstance<YukiTextSegment.Emoji>()
        assertEquals(1, emojiSegs.size)
        assertEquals("yuki_smug", emojiSegs[0].expressionId)
        assertEquals(smugUrl, emojiSegs[0].url)
        val joinedText = segs.filterIsInstance<YukiTextSegment.Text>().joinToString("") { it.value }
        assertFalse("Raw markup must never leak into rendered text", joinedText.contains("[[emoji:"))

        // 6. Prompt history stripper cleanly removes inline tokens
        assertEquals("Obviously I knew that — nice!", YukiConversationEngine.stripEmojiTokensForPrompt("Obviously I knew that [[emoji:yuki_smug]] — nice!"))
    }

    // Scenario 12: Connection-aware honest fallback variants never fabricate or emit robotic boilerplate
    @Test
    fun scenario12_connectionAwareFallbackModesAreHonestNaturalAndDistinct() {
        val offlineHi = YukiConversationEngine.generateContextualLocalReply(
            "Attack on Titan ka exact release date kya tha?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "hinglish",
            YukiConnectionIssue.OFFLINE
        )
        assertFalse("Banned boilerplate must never appear", offlineHi.text.lowercase().contains("offline fallback mein"))
        assertTrue("Expected natural connection limitation in Hinglish, got: ${offlineHi.text}", listOf("connection", "confirm", "network", "verify").any { offlineHi.text.lowercase().contains(it) })
        assertFalse(YukiConversationEngine.isGenericChatbotFiller(offlineHi.text))

        val timeoutEn = YukiConversationEngine.generateContextualLocalReply(
            "Who directed Akira?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en",
            YukiConnectionIssue.TIMEOUT
        )
        assertTrue("Expected timeout-aware honest reply, got: ${timeoutEn.text}", listOf("timed out", "hung", "guess").any { timeoutEn.text.lowercase().contains(it) })
        assertFalse("Must not hallucinate director", timeoutEn.text.lowercase().contains("otomo"))

        val apiErrEn = YukiConversationEngine.generateContextualLocalReply(
            "Explain episode count of One Piece?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en",
            YukiConnectionIssue.API_ERROR
        )
        assertTrue("Expected api-error honest uncertainty, got: ${apiErrEn.text}", listOf("confirm", "verify", "check", "guess").any { apiErrEn.text.lowercase().contains(it) })

        val rateLimitEn = YukiConversationEngine.generateContextualLocalReply(
            "What happened in chapter 236?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en",
            YukiConnectionIssue.RATE_LIMITED
        )
        assertEquals(YukiEmotionCategory.ANNOYED, rateLimitEn.emotion)
        assertTrue("Expected rate-limit hint, got: ${rateLimitEn.text}", listOf("limit", "slow down", "throttled").any { rateLimitEn.text.lowercase().contains(it) })
    }
}
