package com.example.model

import com.example.data.local.AnimeEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AnimeUniverseUpgradeTest {

    // ── Part 3: Completion & Episode Progress Synchronization ──────────────────

    @Test
    fun markCompletedAutoFillsKnownTotalAndPreservesPreviousProgress() {
        val res = ProgressRules.resolveCompletionProgress(
            previousStatus = WatchStatus.WATCHING,
            previousWatched = 8,
            storedPreviousProgress = null,
            requestedStatus = WatchStatus.COMPLETED,
            requestedProgress = 8, // ViewModel always passes current ep count
            officialStatus = "FINISHED",
            totalEpisodes = 24
        )
        assertEquals(WatchStatus.COMPLETED, res.effectiveStatus)
        assertEquals(24, res.finalProgress)
        assertEquals(8, res.previousProgressToStore)
    }

    @Test
    fun markCompletedNeverInventsTotalForOngoingUnknownCountAnime() {
        val res = ProgressRules.resolveCompletionProgress(
            previousStatus = WatchStatus.WATCHING,
            previousWatched = 12,
            storedPreviousProgress = null,
            requestedStatus = WatchStatus.COMPLETED,
            requestedProgress = 12,
            officialStatus = "RELEASING",
            totalEpisodes = null
        )
        assertEquals(WatchStatus.COMPLETED, res.effectiveStatus)
        assertEquals(12, res.finalProgress)
    }

    @Test
    fun undoCompletionRestoresPreviousEpisodeProgress() {
        val res = ProgressRules.resolveCompletionProgress(
            previousStatus = WatchStatus.COMPLETED,
            previousWatched = 24,
            storedPreviousProgress = 8,
            requestedStatus = WatchStatus.WATCHING,
            requestedProgress = 24, // user didn't pick a different episode explicitly
            officialStatus = "FINISHED",
            totalEpisodes = 24
        )
        assertEquals(WatchStatus.WATCHING, res.effectiveStatus)
        assertEquals(8, res.finalProgress)
        assertNull(res.previousProgressToStore)
    }

    @Test
    fun undoCompletionRespectsExplicitlyChosenEpisode() {
        val res = ProgressRules.resolveCompletionProgress(
            previousStatus = WatchStatus.COMPLETED,
            previousWatched = 24,
            storedPreviousProgress = 8,
            requestedStatus = WatchStatus.WATCHING,
            requestedProgress = 15,
            officialStatus = "FINISHED",
            totalEpisodes = 24
        )
        assertEquals(WatchStatus.WATCHING, res.effectiveStatus)
        assertEquals(15, res.finalProgress)
        assertNull(res.previousProgressToStore)
    }

    // ── Parts 4 & 5: Verified Franchise Counting & Centralized Stats ───────────

    @Test
    fun franchiseCountingMatchesFourSeasonsTwoRelatedMoviesOneStandaloneMovieOneOva() {
        fun entry(
            id: Int,
            title: String,
            format: String,
            status: String,
            watched: Int,
            total: Int?,
            franchiseId: Int? = null,
            parentAnimeId: Int? = null,
            genres: String = "Action"
        ) = AnimeEntity(
            id = id,
            titleRomaji = title,
            titleEnglish = title,
            coverImage = "",
            format = format,
            status = "FINISHED",
            totalEpisodes = total,
            watchedEpisodeCount = watched,
            userStatus = status,
            inWatchlist = true,
            isWatched = status == "completed",
            genres = genres,
            franchiseId = franchiseId,
            parentAnimeId = parentAnimeId
        )

        val library = listOf(
            // Main franchise (ID 100): 4 seasons + 2 related movies
            entry(100, "Attack on Titan", "TV", "completed", 25, 25, franchiseId = 100),
            entry(101, "Attack on Titan S2", "TV", "completed", 12, 12, franchiseId = 100, parentAnimeId = 100),
            entry(102, "Attack on Titan S3", "TV", "completed", 22, 22, franchiseId = 100, parentAnimeId = 100),
            entry(103, "Attack on Titan Final", "TV", "completed", 28, 28, franchiseId = 100, parentAnimeId = 100),
            entry(104, "AOT Chronicle Movie", "MOVIE", "completed", 1, 1, franchiseId = 100, parentAnimeId = 100),
            entry(105, "AOT Last Attack Movie", "MOVIE", "completed", 1, 1, franchiseId = 100, parentAnimeId = 100),
            // Standalone movie (no parent)
            entry(200, "Your Name", "MOVIE", "completed", 1, 1, genres = "Romance"),
            // Independent OVA (no parent)
            entry(300, "Standalone OVA", "OVA", "watching", 2, 4, genres = "Sci-Fi")
        )

        val stats = LibraryStatsCalculator.calculate(library)
        assertEquals(3, stats.uniqueFranchises)
        assertEquals(8, stats.totalEntries)
        assertEquals(4, stats.totalSeasons)
        assertEquals(3, stats.totalMovies)
        assertEquals(1, stats.totalOvasOnasSpecials)
        assertEquals(92, stats.totalEpisodesWatched) // 25+12+22+28+1+1+1+2
        assertEquals(2, stats.completedFranchises) // AOT franchise + Your Name
        assertEquals(7, stats.completedEntries)
        assertEquals(1, stats.watchingEntries)
    }

    @Test
    fun similarTitlesWithoutVerifiedFranchiseIdRemainSeparate() {
        val a = AnimeEntity(id = 1, titleRomaji = "Alpha", coverImage = "", format = "TV", userStatus = "watching", inWatchlist = true)
        val b = AnimeEntity(id = 2, titleRomaji = "Alpha: Zero", coverImage = "", format = "TV", userStatus = "watching", inWatchlist = true)
        val stats = LibraryStatsCalculator.calculate(listOf(a, b))
        assertEquals(2, stats.uniqueFranchises)
        assertEquals(2, stats.totalEntries)
    }
}
