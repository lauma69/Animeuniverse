package com.example.service

import com.example.model.YukiChatMessage
import com.example.model.YukiConnectionIssue
import com.example.model.YukiEmotionCategory
import com.example.model.YukiMemoryItem
import com.example.model.YukiMemoryProfile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class YukiMemoryModelsAndJsonTest {

    @Test
    fun structuredMemoryTotalCount_aggregatesAllSections() {
        val profile = YukiMemoryProfile(
            profile = mapOf("preferred_name" to "Aarav", "preferred_language" to "en"),
            likes = listOf(YukiMemoryItem("Steins;Gate", "anime", "high")),
            dislikes = listOf(YukiMemoryItem("Harem", "genre", "medium")),
            interests = listOf(YukiMemoryItem("Kotlin Compose", "coding", "high")),
            communicationPreferences = mapOf("detail_level" to "concise"),
            behaviouralObservations = listOf(YukiMemoryItem("Prefers direct answers", "style", "medium")),
            goals = listOf(YukiMemoryItem("Ship app update", "career", "high")),
            socialContext = listOf(YukiMemoryItem("Sibling loves One Piece", "family", "low")),
            ongoingProjects = listOf(YukiMemoryItem("Anime Universe", "coding", "high")),
            importantMemories = listOf(YukiMemoryItem("Completed marathon", "personal", "high")),
            temporaryContext = listOf(YukiMemoryItem("Watching ep 14 tonight", "anime", "medium")),
            lastUpdated = "2026-12-13T00:00:00Z"
        )
        assertEquals(12, profile.totalCount)
    }

    @Test
    fun chatMessage_distinguishesLiveOfflineAndErrorStates() {
        val live = YukiChatMessage(
            id = "live_1",
            isUser = false,
            text = "Real Gemini answer.",
            emotion = YukiEmotionCategory.HAPPY
        )
        assertFalse(live.isLimitedOffline)
        assertFalse(live.isError)
        assertNull(live.retryQuery)

        val offline = YukiChatMessage(
            id = "off_1",
            isUser = false,
            text = "Offline cached notice.",
            isLimitedOffline = true,
            retryQuery = "What is Steins;Gate?"
        )
        assertTrue(offline.isLimitedOffline)
        assertFalse(offline.isError)
        assertEquals("What is Steins;Gate?", offline.retryQuery)

        val error = YukiChatMessage(
            id = "err_1",
            isUser = false,
            text = "Gemini API key missing.",
            isError = true,
            errorCode = "GEMINI_KEY_REQUIRED",
            retryQuery = "Explain coroutines"
        )
        assertTrue(error.isError)
        assertFalse(error.isLimitedOffline)
        assertEquals("GEMINI_KEY_REQUIRED", error.errorCode)
        assertEquals(YukiConnectionIssue.API_ERROR.key, "api_error")
    }
}
