package com.example

import com.example.service.RatingReactionItem
import com.example.service.RatingReactionVideoStore
import com.example.ui.widgets.VtuberMood
import com.example.ui.widgets.VtuberReactionSpecs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VtuberRatingSpecsTest {

    @Test
    fun forStars_mapsAllNineTiersAndIdleCorrectly() {
        val idle = VtuberReactionSpecs.forStars(0f)
        assertEquals("idle", idle.tierKey)
        assertEquals("", idle.tierLabel)
        assertEquals(VtuberMood.IDLE, idle.mood)

        val terrible = VtuberReactionSpecs.forStars(0.5f)
        assertEquals("terrible", terrible.tierKey)
        assertEquals("Terrible", terrible.tierLabel)
        assertEquals(VtuberMood.TERRIBLE, terrible.mood)

        val bad = VtuberReactionSpecs.forStars(1.5f)
        assertEquals("bad", bad.tierKey)
        assertEquals("Bad", bad.tierLabel)
        assertEquals(VtuberMood.TERRIBLE, bad.mood)

        val boring = VtuberReactionSpecs.forStars(2.0f)
        assertEquals("boring", boring.tierKey)
        assertEquals("Boring", boring.tierLabel)
        assertEquals(VtuberMood.BORED, boring.mood)

        val belowAvg = VtuberReactionSpecs.forStars(2.5f)
        assertEquals("belowavg", belowAvg.tierKey)
        assertEquals("Below Avg", belowAvg.tierLabel)
        assertEquals(VtuberMood.BORED, belowAvg.mood)

        val average = VtuberReactionSpecs.forStars(3.0f)
        assertEquals("average", average.tierKey)
        assertEquals("Average", average.tierLabel)
        assertEquals(VtuberMood.AVERAGE, average.mood)

        val good = VtuberReactionSpecs.forStars(3.5f)
        assertEquals("good", good.tierKey)
        assertEquals("Good", good.tierLabel)
        assertEquals(VtuberMood.HAPPY, good.mood)

        val great = VtuberReactionSpecs.forStars(4.0f)
        assertEquals("great", great.tierKey)
        assertEquals("Great", great.tierLabel)
        assertEquals(VtuberMood.HAPPY, great.mood)

        val excellent = VtuberReactionSpecs.forStars(4.4f)
        assertEquals("excellent", excellent.tierKey)
        assertEquals("Excellent", excellent.tierLabel)
        assertEquals(VtuberMood.HAPPY, excellent.mood)

        val masterpiece = VtuberReactionSpecs.forStars(5.0f)
        assertEquals("masterpiece", masterpiece.tierKey)
        assertEquals("Masterpiece", masterpiece.tierLabel)
        assertEquals(VtuberMood.MASTERPIECE, masterpiece.mood)
    }

    @Test
    fun matchReaction_resolvesExactTierAndMoodFallbacksZeroEgress() {
        val items = listOf(
            item("idle.mp4"),
            item("moods/happy.mp4"),
            item("bored.mp4"),
            item("terrible.webm"),
            item("excellent.mp4"),
            item("masterpiece.mp4")
        )

        // Exact tier clip wins over generic mood clip
        assertEquals("excellent.mp4", RatingReactionVideoStore.matchReaction(items, "excellent", "happy")?.fileName)
        assertEquals("masterpiece.mp4", RatingReactionVideoStore.matchReaction(items, "masterpiece", "masterpiece")?.fileName)

        // Tiers without dedicated clip fall back to matching mood clip
        assertEquals("moods/happy.mp4", RatingReactionVideoStore.matchReaction(items, "great", "happy")?.storagePath)
        assertEquals("bored.mp4", RatingReactionVideoStore.matchReaction(items, "boring", "bored")?.fileName)
        assertEquals("terrible.webm", RatingReactionVideoStore.matchReaction(items, "bad", "terrible")?.fileName)

        // Idle matches idle.mp4
        assertEquals("idle.mp4", RatingReactionVideoStore.matchReaction(items, "idle", "idle")?.fileName)

        // Custom clip names with no keyword match still resolve to a real bucket clip
        val customItems = listOf(item("clip_alpha.mp4"), item("clip_omega.mp4"))
        assertEquals("clip_alpha.mp4", RatingReactionVideoStore.matchReaction(customItems, "terrible", "terrible")?.fileName)
        assertEquals("clip_omega.mp4", RatingReactionVideoStore.matchReaction(customItems, "masterpiece", "masterpiece")?.fileName)

        // Empty manifest returns null
        assertNull(RatingReactionVideoStore.matchReaction(emptyList(), "masterpiece", "masterpiece"))
    }

    private fun item(storagePath: String): RatingReactionItem {
        val fileName = storagePath.substringAfterLast('/')
        val ext = fileName.substringAfterLast('.', "")
        val slug = fileName.substringBeforeLast('.').lowercase()
        return RatingReactionItem(
            id = slug,
            bucketName = "rating_reaction",
            storagePath = storagePath,
            fileName = fileName,
            mimeType = if (ext == "webm") "video/webm" else "video/mp4",
            url = "https://example.supabase.co/storage/v1/object/public/rating_reaction/$storagePath"
        )
    }
}
