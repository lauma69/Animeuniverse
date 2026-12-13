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

    private fun yukiMsg(id: String, text: String, emotion: YukiEmotionCategory = YukiEmotionCategory.SMUG) = YukiChatMessage(
        id = id,
        isUser = false,
        text = text,
        emotion = emotion,
        expressionId = emotion.key
    )

    @Test
    fun shortAndAmbiguousRepliesContinuePreviousTopicWithoutReset() {
        val history = mutableListOf(
            userMsg("u1", "My Python API keeps crashing with a null pointer error"),
            yukiMsg("y1", "Drop the stack trace instead of guessing—let's find the root cause.", YukiEmotionCategory.THINKING)
        )

        val whyRes = YukiConversationEngine.generateContextualLocalReply("why?", history, YukiPersonalityIntensity.CLASSIC, "en")
        assertFalse(whyRes.shouldSearchAnime)
        assertFalse(whyRes.text.lowercase().contains("still watching"))
        assertFalse(whyRes.text.lowercase().contains("wake me up"))
        assertEquals(YukiTopic.CODING_TECH, YukiConversationEngine.inferActiveTopic("why?", history))

        history.add(userMsg("u2", "why?"))
        history.add(yukiMsg("y2", whyRes.text, whyRes.emotion))

        val reallyRes = YukiConversationEngine.generateContextualLocalReply("really?", history, YukiPersonalityIntensity.CLASSIC, "en")
        assertNotEquals(whyRes.text, reallyRes.text)
        assertFalse(YukiConversationEngine.isTooSimilarToRecent(reallyRes.text, listOf(whyRes.text)))

        history.add(userMsg("u3", "really?"))
        history.add(yukiMsg("y3", reallyRes.text, reallyRes.emotion))

        val lolRes = YukiConversationEngine.generateContextualLocalReply("lol", history, YukiPersonalityIntensity.CLASSIC, "en")
        assertNotEquals(reallyRes.text, lolRes.text)
        assertTrue(lolRes.emotion in setOf(YukiEmotionCategory.LAUGHING, YukiEmotionCategory.MISCHIEVOUS, YukiEmotionCategory.SMUG))
    }

    @Test
    fun sarcasmAndHarshChallengesGetSharpPushback() {
        val sarc = YukiConversationEngine.generateContextualLocalReply(
            "oh wow genius move",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertTrue(sarc.emotion in setOf(YukiEmotionCategory.SARCASTIC, YukiEmotionCategory.SMUG, YukiEmotionCategory.DISBELIEF))
        assertFalse(sarc.shouldSearchAnime)

        val harsh = YukiConversationEngine.generateContextualLocalReply(
            "you're wrong and that take is stupid",
            emptyList(),
            YukiPersonalityIntensity.SPICY,
            "en"
        )
        assertTrue(harsh.emotion in setOf(YukiEmotionCategory.ANGRY, YukiEmotionCategory.ANNOYED, YukiEmotionCategory.SMUG, YukiEmotionCategory.TSUNDERE))
        assertFalse(harsh.shouldSearchAnime)
    }

    @Test
    fun seriousDistressDropsTsundereAttitudeWithKindness() {
        val res = YukiConversationEngine.generateContextualLocalReply(
            "I had a really rough day and I feel overwhelmed and sad",
            emptyList(),
            YukiPersonalityIntensity.SPICY,
            "en"
        )
        assertEquals(YukiEmotionCategory.WORRIED, res.emotion)
        assertFalse(res.shouldSearchAnime)
    }

    @Test
    fun suddenTopicShiftsTrackCorrectDomainWithoutAnimeSpam() {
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
    }

    @Test
    fun longMultiTurnConversationAvoidsRepetitiveResponseLoops() {
        val inputs = listOf(
            "hey",
            "I'm bored today",
            "why?",
            "lol",
            "oh wow genius",
            "you're cute though",
            "my javascript api broke again",
            "really?",
            "hot take: coffee is better than tea",
            "you're wrong",
            "sorry my bad",
            "what should I do tonight?"
        )
        val history = mutableListOf<YukiChatMessage>()
        val replies = mutableListOf<String>()

        inputs.forEachIndexed { i, input ->
            val res = YukiConversationEngine.generateContextualLocalReply(input, history, YukiPersonalityIntensity.CLASSIC, "en")
            assertTrue("Reply should not be blank for turn $i ($input)", res.text.isNotBlank())
            if (replies.isNotEmpty()) {
                assertNotEquals("Consecutive duplicate reply on turn $i ($input)", replies.last(), res.text)
            }
            assertFalse("Unexpected watching-status nag on turn $i", res.text.lowercase().contains("still watching"))
            assertFalse("Unexpected watching-status nag on turn $i", res.text.lowercase().contains("still making your way"))
            history.add(userMsg("u$i", input))
            history.add(yukiMsg("y$i", res.text, res.emotion))
            replies.add(res.text)
        }

        // At least 10 distinct replies across 12 diverse turns
        assertTrue("Expected high reply diversity, got ${replies.toSet().size}", replies.toSet().size >= 10)
    }

    @Test
    fun repeatedIdenticalUserInputTriggersCalloutNotLoop() {
        val history = listOf(
            userMsg("u1", "tell me something"),
            yukiMsg("y1", "Give me a topic first—I am not a mind reader.", YukiEmotionCategory.SMUG)
        )
        val repeatRes = YukiConversationEngine.generateContextualLocalReply("tell me something", history, YukiPersonalityIntensity.CLASSIC, "en")
        assertEquals(YukiEmotionCategory.DISBELIEF, repeatRes.emotion)
        assertNotEquals("Give me a topic first—I am not a mind reader.", repeatRes.text)
    }

    @Test
    fun animeIntentTriggersSearchWhileGeneralChatDoesNot() {
        val animeRes = YukiConversationEngine.generateContextualLocalReply(
            "Recommend a great cyberpunk sci-fi anime to watch",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertTrue(animeRes.shouldSearchAnime)

        val nonAnimeRes = YukiConversationEngine.generateContextualLocalReply(
            "How do I fix a race condition in my database query?",
            emptyList(),
            YukiPersonalityIntensity.CLASSIC,
            "en"
        )
        assertFalse(nonAnimeRes.shouldSearchAnime)
    }

    @Test
    fun expressionPickerSupports21EmotionsCooldownAndBrokenUrlExclusion() {
        // Verify all 21 emotions & synonym normalization
        assertEquals(21, YukiEmotionCategory.entries.size)
        assertEquals(YukiEmotionCategory.SMUG, YukiEmotionCategory.fromKey("smirk"))
        assertEquals(YukiEmotionCategory.DISBELIEF, YukiEmotionCategory.fromKey("eyeroll"))
        assertEquals(YukiEmotionCategory.EMBARRASSED, YukiEmotionCategory.fromKey("flustered"))

        val catalog = listOf(
            YukiExpression(id = "yuki_smug_1", fileName = "smug_1.png", storagePath = "smug_1.png", category = YukiEmotionCategory.SMUG, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/smug_1.png"),
            YukiExpression(id = "yuki_smug_2", fileName = "smug_2.png", storagePath = "smug_2.png", category = YukiEmotionCategory.SMUG, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/smug_2.png"),
            YukiExpression(id = "yuki_smug_broken", fileName = "broken.png", storagePath = "smug_broken.png", category = YukiEmotionCategory.SMUG, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/broken.png"),
            YukiExpression(id = "yuki_worried_1", fileName = "worried_1.png", storagePath = "worried_1.png", category = YukiEmotionCategory.WORRIED, url = "https://example.supabase.co/storage/v1/object/public/yuki_bot_emojis/worried_1.png")
        )

        // Broken URL must never be picked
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

        // Cooldown rotates away from the recently picked expression
        val secondPick = YukiConversationEngine.pickExpression(
            userMessage = "another try",
            replyText = "Still ahead of you.",
            emotion = YukiEmotionCategory.SMUG,
            catalog = catalog,
            recentExpressionIds = listOf(firstPick.first),
            brokenUrls = brokenSet
        )
        assertNotEquals(firstPick.first, secondPick.first)
        assertFalse(secondPick.second in brokenSet)

        // Empty/all-broken catalog degrades cleanly to null URL (local drawable fallback)
        val missingAssetPick = YukiConversationEngine.pickExpression(
            userMessage = "hey",
            replyText = "yo",
            emotion = YukiEmotionCategory.HAPPY,
            catalog = listOf(catalog[2]),
            recentExpressionIds = emptyList(),
            brokenUrls = brokenSet
        )
        assertNull(missingAssetPick.second)

        // Redundant Unicode emojis stripped when character expression image is displayed
        val stripped = YukiConversationEngine.stripRedundantUnicodeEmojis("Haha nice try 😂🔥", hasCharacterImage = true)
        assertEquals("Haha nice try", stripped)
    }

    @Test
    fun languageSupportPreservesZeroWatchingStatusNagging() {
        listOf("en", "hinglish", "hi", "ja", "es").forEach { lang ->
            val welcome = YukiLanguageHelper.welcomeMessage(lang)
            val confirmed = YukiLanguageHelper.languageConfirmedReply(lang)
            assertTrue(welcome.isNotBlank())
            assertTrue(confirmed.isNotBlank())
            assertFalse(welcome.lowercase().contains("still watching"))
            assertFalse(confirmed.lowercase().contains("still watching"))
        }
    }
}
