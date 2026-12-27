package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.example.model.CommunityReview
import com.example.model.ExploreAnimeEntry
import com.example.model.ExploreFormatFilter
import com.example.model.ExploreMovieFilter
import com.example.model.ExploreSection
import com.example.model.ExploreSortMode
import com.example.model.ThemeModePreference
import com.example.model.WatchStatus
import com.example.service.ExploreDataService
import com.example.ui.screens.ExploreAnimeDetailSheet
import com.example.ui.theme.AnimeUniverseTheme
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h915dp-xxhdpi")
class ExplorePaginationAndDetailsTest {

    @get:Rule
    val composeTestRule = createComposeRule()

    @Test
    fun `mergeUniqueEntries appends beyond 50 without duplicates`() {
        val page1 = (1..50).map { ExploreAnimeEntry(id = it, title = "Anime $it") }
        val page2 = listOf(ExploreAnimeEntry(id = 50, title = "Dup 50")) +
            (51..85).map { ExploreAnimeEntry(id = it, title = "Anime $it") }

        val merged = ExploreDataService.mergeUniqueEntries(page1, page2)
        assertEquals(85, merged.size)
        assertEquals("Anime 50", merged[49].title)
        assertEquals(85, merged.map { it.id }.toSet().size)
    }

    @Test
    fun `buildSectionQueryConfig generates accurate AniList paginated queries`() {
        val seasonalCfg = ExploreDataService.buildSectionQueryConfig(
            section = ExploreSection.SEASONAL,
            page = 2,
            season = "SPRING",
            seasonYear = 2026,
            sortMode = ExploreSortMode.TOP_RATED,
            formatFilter = ExploreFormatFilter.TV
        )
        assertEquals(2, seasonalCfg.variables.getInt("page"))
        assertEquals("SPRING", seasonalCfg.variables.getString("season"))
        assertEquals(2026, seasonalCfg.variables.getInt("seasonYear"))
        assertEquals("TV", seasonalCfg.variables.getString("format"))
        assertTrue(seasonalCfg.query.contains("hasNextPage"))
        assertTrue(seasonalCfg.query.contains("SCORE_DESC"))

        val upcomingCfg = ExploreDataService.buildSectionQueryConfig(
            section = ExploreSection.UPCOMING,
            page = 3
        )
        assertEquals(3, upcomingCfg.variables.getInt("page"))
        assertTrue(upcomingCfg.query.contains("status: NOT_YET_RELEASED"))
        assertFalse(upcomingCfg.query.contains("RELEASING"))

        val moviesUpCfg = ExploreDataService.buildSectionQueryConfig(
            section = ExploreSection.MOVIES,
            page = 1,
            movieFilter = ExploreMovieFilter.UPCOMING
        )
        assertTrue(moviesUpCfg.query.contains("format: MOVIE"))
        assertTrue(moviesUpCfg.query.contains("status: NOT_YET_RELEASED"))

        val moviesRelCfg = ExploreDataService.buildSectionQueryConfig(
            section = ExploreSection.MOVIES,
            page = 1,
            movieFilter = ExploreMovieFilter.RELEASED
        )
        assertTrue(moviesRelCfg.query.contains("status_in: [FINISHED, RELEASING]"))
    }

    @Test
    fun `parseAniListArray extracts native title studios tags trailer and never fabricates missing trailers`() {
        val media1 = JSONObject()
            .put("id", 154587)
            .put("title", JSONObject().put("english", "Frieren: Beyond Journey's End").put("romaji", "Sousou no Frieren").put("native", "葬送のフリーレン"))
            .put("coverImage", JSONObject().put("extraLarge", "https://s4.anilist.co/frieren.jpg"))
            .put("bannerImage", "https://s4.anilist.co/frieren-banner.jpg")
            .put("format", "TV")
            .put("status", "FINISHED")
            .put("duration", 24)
            .put("averageScore", 91)
            .put("genres", JSONArray().put("Adventure").put("Fantasy"))
            .put("tags", JSONArray()
                .put(JSONObject().put("name", "Magic").put("rank", 92).put("isMediaSpoiler", false))
                .put(JSONObject().put("name", "SecretSpoiler").put("rank", 99).put("isMediaSpoiler", true)))
            .put("studios", JSONObject().put("nodes", JSONArray()
                .put(JSONObject().put("name", "Madhouse").put("isAnimationStudio", true))
                .put(JSONObject().put("name", "Toho").put("isAnimationStudio", false))))
            .put("trailer", JSONObject().put("id", "ZEkwCGJ3o7M").put("site", "youtube").put("thumbnail", "https://i.ytimg.com/vi/ZEkwCGJ3o7M/hqdefault.jpg"))

        val media2 = JSONObject()
            .put("id", 999002)
            .put("title", JSONObject().put("romaji", "No Trailer Show"))
            .put("format", "TV")
            .put("status", "NOT_YET_RELEASED")
            .put("trailer", JSONObject().put("id", "bad").put("site", "dailymotion"))

        val parsed = ExploreDataService.parseAniListArray(JSONArray().put(media1).put(media2))
        assertEquals(2, parsed.size)

        val frieren = parsed[0]
        assertEquals("葬送のフリーレン", frieren.titleNative)
        assertEquals("ZEkwCGJ3o7M", frieren.trailerId)
        assertEquals("youtube", frieren.trailerSite)
        assertNotNull(frieren.trailerThumbnail)
        assertEquals(listOf("Madhouse"), frieren.studios)
        assertEquals(listOf("Toho"), frieren.producers)
        assertEquals(listOf("Magic"), frieren.tags)

        val noTrailer = parsed[1]
        assertNull(noTrailer.trailerId)
        assertNull(noTrailer.trailerThumbnail)
    }

    @Test
    fun `ExploreAnimeDetailSheet renders real trailer thumbnail and community rating`() {
        val sampleEntry = ExploreAnimeEntry(
            id = 5501,
            title = "Solo Leveling Season 2",
            titleRomaji = "Ore dake Level Up na Ken Season 2",
            titleNative = "俺だけレベルアップな件",
            format = "TV",
            status = "FINISHED",
            season = "WINTER",
            seasonYear = 2025,
            episodes = 13,
            duration = 24,
            averageScore = 88,
            synopsis = "A".repeat(320),
            studios = listOf("A-1 Pictures"),
            trailerId = "ZEkwCGJ3o7M",
            trailerSite = "youtube",
            trailerThumbnail = "https://i.ytimg.com/vi/ZEkwCGJ3o7M/hqdefault.jpg"
        )
        val reviews = listOf(
            CommunityReview(
                id = "r1",
                userId = "u1",
                username = "Alex",
                avatarKey = "",
                avatarUrl = null,
                animeId = 5501,
                animeTitle = "Solo Leveling Season 2",
                animeCoverImage = "",
                rating = 9.0,
                reviewNotes = "Great",
                status = WatchStatus.COMPLETED,
                episodeProgress = 13,
                totalEpisodes = 13,
                updatedAt = "2026-01-01"
            )
        )

        composeTestRule.setContent {
            AnimeUniverseTheme(themeMode = ThemeModePreference.DARK) {
                ExploreAnimeDetailSheet(
                    entry = sampleEntry,
                    communityReviews = reviews,
                    isBookmarked = false,
                    isFollowingAlerts = false,
                    onToggleBookmark = {},
                    onToggleFollowAlert = {},
                    onOpenFullProfile = {},
                    onDismiss = {}
                )
            }
        }
        composeTestRule.waitForIdle()

        composeTestRule.onNodeWithText("Solo Leveling Season 2").assertIsDisplayed()
        composeTestRule.onNodeWithText("8.8 / 10 (88%)").assertIsDisplayed()
        composeTestRule.onNodeWithText("★ 4.5 / 5 (1)").assertIsDisplayed()
        composeTestRule.onNodeWithTag("explore_detail_trailer_section").performScrollTo().assertIsDisplayed()
        composeTestRule.onNodeWithTag("explore_detail_play_trailer").assertIsDisplayed()
        composeTestRule.onNodeWithTag("explore_detail_read_more").performScrollTo().performClick()
        composeTestRule.onNodeWithText("Show Less ▲").assertIsDisplayed()
    }

    @Test
    fun `ExploreAnimeDetailSheet shows clean unavailable state when no trailer exists`() {
        val noTrailerEntry = ExploreAnimeEntry(
            id = 5502,
            title = "Mystery OVA",
            format = "OVA",
            status = "NOT_YET_RELEASED",
            trailerId = null
        )

        composeTestRule.setContent {
            AnimeUniverseTheme(themeMode = ThemeModePreference.DARK) {
                ExploreAnimeDetailSheet(
                    entry = noTrailerEntry,
                    communityReviews = emptyList(),
                    isBookmarked = false,
                    isFollowingAlerts = false,
                    onToggleBookmark = {},
                    onToggleFollowAlert = {},
                    onOpenFullProfile = {},
                    onDismiss = {}
                )
            }
        }
        composeTestRule.waitForIdle()

        composeTestRule.onNodeWithText("No community ratings yet").assertIsDisplayed()
        composeTestRule.onNodeWithTag("explore_detail_trailer_unavailable").performScrollTo().assertIsDisplayed()
        composeTestRule.onNodeWithText("No official trailer available").assertIsDisplayed()
    }
}
