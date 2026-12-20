package com.example.model

import com.example.data.local.AnimeEntity
import kotlin.math.roundToInt

/**
 * Centralized franchise-aware library statistics calculator.
 *
 * Counting rules:
 * 1. Main anime count (`uniqueFranchises`) groups entries ONLY by verified
 *    `parentAnimeId` / `franchiseId` relationships — NEVER by title similarity.
 * 2. Multiple seasons and related movies linked to the same franchise count as 1 franchise.
 * 3. Independent standalone movies, OVAs, ONAs, and specials without a verified parent
 *    each count as their own franchise.
 * 4. Individual entries (`totalEntries`), seasons (`totalSeasons`), movies (`totalMovies`),
 *    and episodes watched (`totalEpisodesWatched`) are always tracked separately.
 * 5. Never merges, mutates, or deletes individual entries.
 */
data class CentralizedLibraryStats(
    val uniqueFranchises: Int = 0,
    val totalEntries: Int = 0,
    val totalSeasons: Int = 0,
    val totalMovies: Int = 0,
    val totalOvasOnasSpecials: Int = 0,
    val totalEpisodesWatched: Int = 0,
    val completedFranchises: Int = 0,
    val completedEntries: Int = 0,
    val watchingEntries: Int = 0,
    val plannedEntries: Int = 0,
    val onHoldEntries: Int = 0,
    val droppedEntries: Int = 0,
    val favoriteEntries: Int = 0,
    val startedEntries: Int = 0,
    val meanRating100: Int? = null,
    val favoriteGenres: List<String> = emptyList()
)

object LibraryStatsCalculator {

    fun franchiseKeyFor(entity: AnimeEntity): String {
        val parent = entity.parentAnimeId?.takeIf { it > 0 }
        val franchise = entity.franchiseId?.takeIf { it > 0 }
        val verifiedId = parent ?: franchise ?: entity.id
        return "fr:$verifiedId"
    }

    fun calculate(entries: List<AnimeEntity>): CentralizedLibraryStats {
        if (entries.isEmpty()) return CentralizedLibraryStats()

        val franchiseGroups = LinkedHashMap<String, MutableList<AnimeEntity>>()
        var totalSeasons = 0
        var totalMovies = 0
        var totalOvasOnasSpecials = 0
        var totalEpisodesWatched = 0
        var completedEntries = 0
        var watchingEntries = 0
        var plannedEntries = 0
        var onHoldEntries = 0
        var droppedEntries = 0
        var favoriteEntries = 0
        var startedEntries = 0
        val scores = mutableListOf<Int>()
        val genreCounts = HashMap<String, Int>()

        for (entry in entries) {
            val key = franchiseKeyFor(entry)
            franchiseGroups.getOrPut(key) { mutableListOf() }.add(entry)

            val fmt = entry.format?.trim()?.uppercase().orEmpty()
            when (fmt) {
                "MOVIE" -> totalMovies++
                "OVA", "ONA", "SPECIAL" -> totalOvasOnasSpecials++
                "MUSIC" -> Unit
                else -> totalSeasons++
            }

            val ep = entry.watchedEpisodeCount.coerceAtLeast(0)
            totalEpisodesWatched += ep
            if (ep >= 1) startedEntries++

            when (entry.watchStatusEnum) {
                WatchStatus.COMPLETED -> completedEntries++
                WatchStatus.WATCHING -> watchingEntries++
                WatchStatus.PLAN_TO_WATCH -> plannedEntries++
                WatchStatus.ON_HOLD -> onHoldEntries++
                WatchStatus.DROPPED -> droppedEntries++
            }

            if (entry.isFavorite) favoriteEntries++

            val score = entry.userScore?.takeIf { it > 0 }
            if (score != null) scores.add(score)

            val genreWeight = if (entry.isFavorite) 2 else 1
            entry.genres.split(",")
                .map { it.trim() }
                .filter { it.isNotBlank() }
                .forEach { g -> genreCounts[g] = (genreCounts[g] ?: 0) + genreWeight }
        }

        // A franchise counts as completed when at least one of its main entries is completed
        // AND none of its entries are still actively watching or on hold.
        var completedFranchises = 0
        for (group in franchiseGroups.values) {
            val hasCompleted = group.any { it.watchStatusEnum == WatchStatus.COMPLETED }
            val hasActive = group.any {
                it.watchStatusEnum == WatchStatus.WATCHING || it.watchStatusEnum == WatchStatus.ON_HOLD
            }
            if (hasCompleted && !hasActive) {
                completedFranchises++
            }
        }

        val meanScore = if (scores.isEmpty()) null else scores.average().roundToInt()
        val topGenres = genreCounts.entries
            .sortedByDescending { it.value }
            .take(5)
            .map { it.key }

        return CentralizedLibraryStats(
            uniqueFranchises = franchiseGroups.size,
            totalEntries = entries.size,
            totalSeasons = totalSeasons,
            totalMovies = totalMovies,
            totalOvasOnasSpecials = totalOvasOnasSpecials,
            totalEpisodesWatched = totalEpisodesWatched,
            completedFranchises = completedFranchises,
            completedEntries = completedEntries,
            watchingEntries = watchingEntries,
            plannedEntries = plannedEntries,
            onHoldEntries = onHoldEntries,
            droppedEntries = droppedEntries,
            favoriteEntries = favoriteEntries,
            startedEntries = startedEntries,
            meanRating100 = meanScore,
            favoriteGenres = topGenres
        )
    }
}
