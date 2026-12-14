package com.example.service

import com.example.model.YukiChatMessage
import com.example.model.YukiEmotionCategory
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

        // Open-ended factual question offline admits disconnection honestly instead of generic filler
        val openFact = YukiConversationEngine.generateContextualLocalReply(
            "What is the capital of Mongolia?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertTrue(
            "Expected honest offline notice, got: ${openFact.text}",
            openFact.text.lowercase().contains("offline") || openFact.text.lowercase().contains("disconnected")
        )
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

        // Skip after 2 consecutive sticker turns for non-peak emotion
        val twoStickerHistory = listOf(
            yukiMsg("b1", "One", YukiEmotionCategory.SMUG, showExpression = true),
            yukiMsg("b2", "Two", YukiEmotionCategory.SARCASTIC, showExpression = true)
        )
        assertFalse(
            YukiConversationEngine.shouldAttachInlineExpression(
                emotion = YukiEmotionCategory.SMUG,
                userMessage = "again",
                replyText = "Sure.",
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
}
