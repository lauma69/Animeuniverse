package com.example.ui.widgets

import android.graphics.Paint
import android.graphics.Typeface
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.data.local.AnimeEntity
import com.example.model.CommunityReview
import com.example.model.WatchStatus
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.theme.MicroUpperLabel
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private val TasteBg = Color(0xFF06060E)
private val TasteSurface = Color(0xFF0E0E18)
private val TasteHair = Color(0x14FFFFFF)
private val TasteSnow = Color(0xFFF4F4FA)
private val TasteSoft = Color(0xFFBEBED0)
private val TasteMute = Color(0xFF85859A)
private val TasteGold = Color(0xFFD4B98C)
private val TasteViolet = Color(0xFFB8A4FF)
private val TasteCoral = Color(0xFFFFA896)
private val TasteEase = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)

/**
 * Strictly the 18 official AniList anime genres.
 * Filters out all AniList MediaTags / subgenres (e.g. "Male Protagonist", "Shounen", "Isekai")
 * so the chart stays crisp, accurate, and never explodes to 90+ tags.
 */
private val OfficialGenreCanonicalMap = mapOf(
    "action" to "Action",
    "adventure" to "Adventure",
    "comedy" to "Comedy",
    "drama" to "Drama",
    "ecchi" to "Ecchi",
    "fantasy" to "Fantasy",
    "horror" to "Horror",
    "mahou shoujo" to "Mahou Shoujo",
    "magical girl" to "Mahou Shoujo",
    "mecha" to "Mecha",
    "music" to "Music",
    "mystery" to "Mystery",
    "psychological" to "Psychological",
    "romance" to "Romance",
    "sci-fi" to "Sci-Fi",
    "sci fi" to "Sci-Fi",
    "science fiction" to "Sci-Fi",
    "slice of life" to "Slice of Life",
    "slice-of-life" to "Slice of Life",
    "sports" to "Sports",
    "supernatural" to "Supernatural",
    "thriller" to "Thriller"
)

private val CanonicalGenreColors = mapOf(
    "Fantasy" to Color(0xFFB8A4FF),
    "Slice of Life" to Color(0xFFFFA896),
    "Drama" to Color(0xFFE5D2AC),
    "Mystery" to Color(0xFF9FE5B8),
    "Sci-Fi" to Color(0xFFC4B0FF),
    "Romance" to Color(0xFFFFBCA8),
    "Comedy" to Color(0xFFF0E0B8),
    "Action" to Color(0xFFFF94A8),
    "Adventure" to Color(0xFF8FD8FF),
    "Psychological" to Color(0xFFD5A6FF),
    "Thriller" to Color(0xFFFFB88C),
    "Supernatural" to Color(0xFF9EE8E0),
    "Horror" to Color(0xFFF29EB8),
    "Sports" to Color(0xFFB4EA9C),
    "Music" to Color(0xFFF7C9E8),
    "Mecha" to Color(0xFF9BB8FF),
    "Mahou Shoujo" to Color(0xFFFFC4DC),
    "Ecchi" to Color(0xFFF5C49E)
)

private val DistinctPalettePool = listOf(
    Color(0xFFB8A4FF),
    Color(0xFFFFA896),
    Color(0xFFE5D2AC),
    Color(0xFF9FE5B8),
    Color(0xFFC4B0FF),
    Color(0xFFFFBCA8),
    Color(0xFFF0E0B8),
    Color(0xFF8FD8FF),
    Color(0xFFFF94A8),
    Color(0xFF9EE8E0),
    Color(0xFFD5A6FF),
    Color(0xFFB4EA9C),
    Color(0xFFFFB88C),
    Color(0xFFF7C9E8),
    Color(0xFF9BB8FF),
    Color(0xFFF29EB8),
    Color(0xFFFFC4DC),
    Color(0xFFF5C49E)
)

private val CountWords = listOf(
    "Zero", "One", "Two", "Three", "Four", "Five", "Six",
    "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
    "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen"
)

data class TasteGenreEntry(
    val name: String,
    val value: Int,
    val color: Color,
    val bestRefTitle: String = ""
)

data class TasteRecommendationTag(
    val name: String,
    val color: Color
)

data class TasteRecommendationItem(
    val anilistId: Int,
    val title: String,
    val year: String,
    val eps: String,
    val match: Int,
    val coverImage: String?,
    val tags: List<TasteRecommendationTag>,
    val whyBefore: String,
    val whyEmphasis: String,
    val whyAfter: String
)

data class ComputedAnimeTaste(
    val genres: List<TasteGenreEntry>,
    val totalAnalyzedSeries: Int,
    val hasRealTaste: Boolean,
    val excludedIds: Set<Int>,
    val excludedTitles: Set<String>,
    val signature: String = ""
)

private data class TasteRecPageResult(
    val items: List<TasteRecommendationItem>,
    val nextPage: Int,
    val nextStage: Int,
    val hasMore: Boolean,
    val failed: Boolean
)

private data class CachedTasteRecSession(
    val items: List<TasteRecommendationItem>,
    val seenIds: Set<Int>,
    val nextPage: Int,
    val nextStage: Int,
    val hasMore: Boolean
)

private object TasteMemoCache {
    @Volatile
    private var lastSignature: String? = null

    @Volatile
    private var lastResult: ComputedAnimeTaste? = null

    @Synchronized
    fun get(signature: String): ComputedAnimeTaste? {
        return if (lastSignature == signature) lastResult else null
    }

    @Synchronized
    fun put(signature: String, result: ComputedAnimeTaste) {
        lastSignature = signature
        lastResult = result
    }
}

private object TasteRecommendationSessionCache {
    private val sessions = ConcurrentHashMap<String, CachedTasteRecSession>()
    private val inFlight = ConcurrentHashMap<String, CompletableDeferred<Unit>>()

    fun get(signature: String): CachedTasteRecSession? =
        if (signature.isEmpty()) null else sessions[signature]

    fun put(signature: String, session: CachedTasteRecSession) {
        if (signature.isEmpty()) return
        if (sessions.size > 6 && !sessions.containsKey(signature)) {
            sessions.clear()
        }
        sessions[signature] = session
    }

    suspend fun prefetchIfNeeded(taste: ComputedAnimeTaste) {
        if (!taste.hasRealTaste || taste.signature.isEmpty()) return
        if (sessions.containsKey(taste.signature)) return

        val existing = inFlight[taste.signature]
        if (existing != null) {
            existing.await()
            return
        }

        val deferred = CompletableDeferred<Unit>()
        val race = inFlight.putIfAbsent(taste.signature, deferred)
        if (race != null) {
            race.await()
            return
        }

        try {
            val seen = HashSet<Int>()
            val res = fetchAniListTasteRecommendationsPage(
                taste = taste,
                startPage = 1,
                startStage = 1,
                seenIds = seen
            )
            if (!res.failed || res.items.isNotEmpty()) {
                put(
                    taste.signature,
                    CachedTasteRecSession(
                        items = res.items,
                        seenIds = seen.toSet(),
                        nextPage = res.nextPage,
                        nextStage = res.nextStage,
                        hasMore = res.hasMore
                    )
                )
            }
        } finally {
            inFlight.remove(taste.signature)
            deferred.complete(Unit)
        }
    }
}

suspend fun prefetchAnimeTasteRecommendations(taste: ComputedAnimeTaste) {
    TasteRecommendationSessionCache.prefetchIfNeeded(taste)
}

private fun normalizeTitleKey(raw: String?): String =
    raw.orEmpty()
        .lowercase()
        .replace(Regex("['’`\":!?,\\.\\-()\\[\\]]+"), " ")
        .replace(Regex("\\s+"), " ")
        .trim()

private fun normalizeGenreLabel(raw: String): String {
    val trimmed = raw.trim().lowercase()
    if (trimmed.isEmpty()) return ""
    return OfficialGenreCanonicalMap[trimmed].orEmpty()
}

private fun parseOfficialGenres(raw: String): List<String> {
    if (raw.isBlank()) return emptyList()
    val result = LinkedHashSet<String>()
    raw.split(',', '|').forEach { part ->
        val norm = normalizeGenreLabel(part)
        if (norm.isNotEmpty()) result.add(norm)
    }
    return result.toList()
}

private fun parseOfficialGenreList(rawList: List<String>): List<String> {
    if (rawList.isEmpty()) return emptyList()
    val result = LinkedHashSet<String>()
    rawList.forEach { entry ->
        if (entry.contains(',') || entry.contains('|')) {
            entry.split(',', '|').forEach { part ->
                val norm = normalizeGenreLabel(part)
                if (norm.isNotEmpty()) result.add(norm)
            }
        } else {
            val norm = normalizeGenreLabel(entry)
            if (norm.isNotEmpty()) result.add(norm)
        }
    }
    return result.toList()
}

private fun buildTasteInputSignature(
    watchlist: List<AnimeEntity>,
    ownReviews: List<CommunityReview>,
    currentUserId: String?
): String {
    val sb = StringBuilder(watchlist.size * 24 + ownReviews.size * 24 + 32)
    sb.append(currentUserId.orEmpty()).append('#')
    for (item in watchlist) {
        sb.append(item.id).append(':')
            .append(item.watchStatusEnum.ordinal).append(':')
            .append(if (item.isWatched) '1' else '0').append(':')
            .append(item.watchedEpisodeCount).append(':')
            .append(item.userScore ?: 0).append(':')
            .append(item.genres.length).append(';')
    }
    sb.append('|')
    for (rev in ownReviews) {
        sb.append(rev.animeId).append(':')
            .append(rev.status.ordinal).append(':')
            .append(((rev.rating ?: 0.0) * 10.0).roundToInt()).append(':')
            .append(rev.episodeProgress).append(':')
            .append(rev.genres.size).append(';')
    }
    return sb.toString()
}

private class MergedAnimeSignal(
    val animeId: Int,
    var isCompleted: Boolean = false,
    var isWatching: Boolean = false,
    var isDropped: Boolean = false,
    var isOnHold: Boolean = false,
    var hasReviewNote: Boolean = false,
    var rating5: Double? = null,
    var displayTitle: String = "",
    val genres: LinkedHashSet<String> = LinkedHashSet()
)

/**
 * Computes ONLY the user's real My Anime Taste profile from merged behavioral signals
 * (watchlist entries + the user's own ratings/reviews, deduplicated by anime ID) across
 * strictly the 18 official anime genres:
 *  1. RATED     (0..5★ scale, highest weight)
 *  2. FINISHED  (high positive weight)
 *  3. WATCHING  (medium positive weight)
 *  4. DROPPED   (negative weight)
 *
 * Signature-memoized for instant repeat renders. NEVER fabricates fake genres or counts.
 */
fun computeAnimeTaste(
    watchlist: List<AnimeEntity>,
    communityReviews: List<CommunityReview> = emptyList(),
    currentUserId: String? = null
): ComputedAnimeTaste {
    val ownReviews = if (!currentUserId.isNullOrBlank() && communityReviews.isNotEmpty()) {
        communityReviews.filter { it.userId == currentUserId }
    } else {
        emptyList()
    }

    val signature = buildTasteInputSignature(watchlist, ownReviews, currentUserId)
    TasteMemoCache.get(signature)?.let { return it }

    val merged = LinkedHashMap<Int, MergedAnimeSignal>()
    val excludedIds = HashSet<Int>()
    val excludedTitles = HashSet<String>()
    var syntheticKey = -1

    // 1. Ingest watchlist signals
    for (item in watchlist) {
        val ws = item.watchStatusEnum
        val isCompleted = ws == WatchStatus.COMPLETED || item.isWatched
        val isDropped = ws == WatchStatus.DROPPED
        val isWatching = ws == WatchStatus.WATCHING || (!isCompleted && !isDropped && item.watchedEpisodeCount > 0)
        val rawScore = item.userScore ?: 0
        val isRated = rawScore > 0
        val isOnHold = ws == WatchStatus.ON_HOLD

        if (isCompleted || isWatching || isDropped || isOnHold || isRated) {
            if (item.id > 0) excludedIds.add(item.id)
            listOf(item.titleEnglish, item.titleRomaji, item.titleNative).forEach { t ->
                val nk = normalizeTitleKey(t)
                if (nk.isNotEmpty()) excludedTitles.add(nk)
            }
        }

        val key = if (item.id > 0) item.id else syntheticKey--
        val entry = merged.getOrPut(key) { MergedAnimeSignal(animeId = item.id) }
        if (isCompleted) entry.isCompleted = true
        if (isWatching) entry.isWatching = true
        if (isDropped) entry.isDropped = true
        if (isOnHold) entry.isOnHold = true
        if (isRated) {
            // userScore is 0..100 (100 = 5.0★)
            val stars5 = (if (rawScore > 5) rawScore / 20.0 else rawScore.toDouble()).coerceIn(0.5, 5.0)
            entry.rating5 = stars5
        }
        val title = item.titleEnglish?.takeIf { it.isNotBlank() }
            ?: item.titleRomaji.takeIf { it.isNotBlank() }
            ?: ""
        if (entry.displayTitle.isEmpty() && title.isNotEmpty()) {
            entry.displayTitle = title
        }
        entry.genres.addAll(parseOfficialGenres(item.genres))
    }

    // 2. Merge the user's own reviews/ratings deduplicated by animeId
    for (rev in ownReviews) {
        val rawRating = rev.rating ?: 0.0
        val isRated = rawRating > 0.0
        val isCompleted = rev.status == WatchStatus.COMPLETED
        val isDropped = rev.status == WatchStatus.DROPPED
        val isWatching = rev.status == WatchStatus.WATCHING || (!isCompleted && !isDropped && rev.episodeProgress > 0)
        val isOnHold = rev.status == WatchStatus.ON_HOLD
        val hasNote = rev.reviewNotes.isNotBlank()

        if (rev.animeId > 0) excludedIds.add(rev.animeId)
        val nk = normalizeTitleKey(rev.animeTitle)
        if (nk.isNotEmpty()) excludedTitles.add(nk)

        val key = if (rev.animeId > 0) rev.animeId else syntheticKey--
        val entry = merged.getOrPut(key) { MergedAnimeSignal(animeId = rev.animeId) }
        if (isCompleted) entry.isCompleted = true
        if (isWatching) entry.isWatching = true
        if (isDropped) entry.isDropped = true
        if (isOnHold) entry.isOnHold = true
        if (hasNote) entry.hasReviewNote = true
        if (isRated && entry.rating5 == null) {
            val stars5 = (if (rawRating > 5.0) rawRating / 2.0 else rawRating).coerceIn(0.5, 5.0)
            entry.rating5 = stars5
        }
        if (entry.displayTitle.isEmpty() && rev.animeTitle.isNotBlank()) {
            entry.displayTitle = rev.animeTitle
        }
        entry.genres.addAll(parseOfficialGenreList(rev.genres))
    }

    val scoreMap = LinkedHashMap<String, Double>()
    val bestRefTitleMap = HashMap<String, Pair<Double, String>>()
    var behavioralCount = 0

    for (entry in merged.values) {
        val isRated = entry.rating5 != null
        val hasSignal = entry.isCompleted || entry.isWatching || entry.isDropped || isRated || entry.hasReviewNote
        if (!hasSignal) continue

        behavioralCount += 1
        if (entry.genres.isEmpty()) continue

        var delta = 0.0
        entry.rating5?.let { stars5 ->
            delta += ((stars5 - 2.5) / 2.5) * 4.5
        }
        when {
            entry.isCompleted -> delta += 2.4
            entry.isWatching -> delta += 1.5
            entry.isDropped -> delta -= 2.6
            entry.hasReviewNote && !isRated -> delta += 1.2
        }

        val refStrength = (entry.rating5?.times(4.0) ?: 0.0) +
            when {
                entry.isCompleted -> 6.0
                entry.isWatching -> 3.0
                entry.hasReviewNote -> 2.0
                else -> 0.0
            }

        for (g in entry.genres) {
            scoreMap[g] = (scoreMap[g] ?: 0.0) + delta
            if (!entry.isDropped && entry.displayTitle.isNotEmpty()) {
                val existing = bestRefTitleMap[g]
                if (existing == null || refStrength > existing.first) {
                    bestRefTitleMap[g] = refStrength to entry.displayTitle
                }
            }
        }
    }

    val positive = scoreMap.entries
        .filter { it.value > 0.05 }
        .sortedByDescending { it.value }

    val finalGenres: List<TasteGenreEntry> = if (positive.isNotEmpty()) {
        val maxRaw = positive.first().value
        val topCeiling = minOf(96.0, 80.0 + minOf(16.0, maxRaw * 1.15))
        val qualified = positive.map { (name, raw) ->
            val ratio = if (maxRaw > 0.0) raw / maxRaw else 0.0
            val pct = (ratio.pow(0.78) * topCeiling).roundToInt().coerceIn(6, 98)
            name to pct
        }

        val usedColors = HashSet<Color>()
        val colorMap = HashMap<String, Color>()
        qualified.forEach { (name, _) ->
            val canonical = CanonicalGenreColors[name]
            if (canonical != null && usedColors.add(canonical)) {
                colorMap[name] = canonical
            }
        }
        qualified.mapIndexed { idx, (name, pct) ->
            val col = colorMap[name]
                ?: DistinctPalettePool.firstOrNull { usedColors.add(it) }
                ?: DistinctPalettePool[idx % DistinctPalettePool.size]
            TasteGenreEntry(
                name = name,
                value = pct,
                color = col,
                bestRefTitle = bestRefTitleMap[name]?.second.orEmpty()
            )
        }
    } else {
        emptyList()
    }

    val result = ComputedAnimeTaste(
        genres = finalGenres,
        totalAnalyzedSeries = behavioralCount,
        hasRealTaste = finalGenres.isNotEmpty(),
        excludedIds = excludedIds,
        excludedTitles = excludedTitles,
        signature = signature
    )
    TasteMemoCache.put(signature, result)
    return result
}

private suspend fun fetchAniListTasteRecommendationsPage(
    taste: ComputedAnimeTaste,
    startPage: Int,
    startStage: Int,
    seenIds: MutableSet<Int>
): TasteRecPageResult = withContext(Dispatchers.IO) {
    if (!taste.hasRealTaste || taste.genres.isEmpty()) {
        return@withContext TasteRecPageResult(emptyList(), 1, 1, hasMore = false, failed = false)
    }

    val colorLookup = taste.genres.associate { it.name to it.color }
    val valueLookup = taste.genres.associate { it.name to it.value }
    val refLookup = taste.genres.associate { it.name to it.bestRefTitle }
    val topGenres = taste.genres.take(min(4, taste.genres.size)).map { it.name }
    val allGenres = taste.genres.map { it.name }
    val excludeSample = taste.excludedIds.take(250)

    var stage = startStage
    var page = startPage
    var hasMore = true
    var attempts = 0
    val collected = ArrayList<Pair<Double, TasteRecommendationItem>>()

    while (collected.size < 12 && attempts < 2 && hasMore) {
        attempts += 1
        try {
            val url = URL("https://graphql.anilist.co")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 9000
                readTimeout = 9000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept", "application/json")
            }

            val vars = JSONObject().apply {
                put("page", page)
                put("perPage", 28)
                if (excludeSample.isNotEmpty()) put("excludeIds", JSONArray(excludeSample))
                when (stage) {
                    1 -> {
                        put("genres", JSONArray(topGenres))
                        put("sort", JSONArray(listOf("SCORE_DESC", "POPULARITY_DESC")))
                    }
                    2 -> {
                        put("genres", JSONArray(allGenres))
                        put("sort", JSONArray(listOf("POPULARITY_DESC", "SCORE_DESC")))
                    }
                    else -> {
                        put("sort", JSONArray(listOf("SCORE_DESC", "POPULARITY_DESC")))
                    }
                }
            }

            val payload = JSONObject().apply {
                put(
                    "query",
                    "query(\$page:Int,\$perPage:Int,\$genres:[String],\$excludeIds:[Int],\$sort:[MediaSort]){" +
                        "Page(page:\$page,perPage:\$perPage){" +
                        "pageInfo{hasNextPage currentPage}" +
                        "media(type:ANIME,genre_in:\$genres,id_not_in:\$excludeIds,isAdult:false,sort:\$sort){" +
                        "id title{english romaji native} coverImage{extraLarge large} averageScore episodes seasonYear genres" +
                        "}}}"
                )
                put("variables", vars)
            }

            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            val code = conn.responseCode
            if (code !in 200..299) {
                conn.disconnect()
                return@withContext TasteRecPageResult(
                    items = collected.sortedByDescending { it.first }.map { it.second },
                    nextPage = page,
                    nextStage = stage,
                    hasMore = true,
                    failed = true
                )
            }

            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()

            val pageObj = JSONObject(body).optJSONObject("data")?.optJSONObject("Page")
            val pageHasNext = pageObj?.optJSONObject("pageInfo")?.optBoolean("hasNextPage", false) ?: false
            val mediaArr = pageObj?.optJSONArray("media")

            if (mediaArr != null) {
                for (i in 0 until mediaArr.length()) {
                    val m = mediaArr.optJSONObject(i) ?: continue
                    val id = m.optInt("id", 0)
                    if (id <= 0 || id in seenIds || id in taste.excludedIds) continue

                    val titleObj = m.optJSONObject("title")
                    val tEng = titleObj?.optString("english").orEmpty().takeIf { it != "null" }.orEmpty()
                    val tRom = titleObj?.optString("romaji").orEmpty().takeIf { it != "null" }.orEmpty()
                    val tNat = titleObj?.optString("native").orEmpty().takeIf { it != "null" }.orEmpty()
                    val titleKeys = listOf(tEng, tRom, tNat).map { normalizeTitleKey(it) }.filter { it.isNotEmpty() }
                    if (titleKeys.any { it in taste.excludedTitles }) continue

                    val gArr = m.optJSONArray("genres")
                    val rawGenres = ArrayList<String>()
                    var hasAdult = false
                    if (gArr != null) {
                        for (gi in 0 until gArr.length()) {
                            val rawG = gArr.optString(gi)
                            if (rawG.equals("Hentai", true) || rawG.equals("Erotica", true)) {
                                hasAdult = true
                                break
                            }
                            val norm = normalizeGenreLabel(rawG)
                            if (norm.isNotEmpty()) rawGenres.add(norm)
                        }
                    }
                    if (hasAdult) continue

                    seenIds.add(id)

                    var sum = 0.0
                    var matched = 0
                    val matchedOrdered = ArrayList<Pair<String, Int>>()
                    rawGenres.forEach { g ->
                        val v = valueLookup[g] ?: 0
                        if (v > 0) {
                            sum += v
                            matched += 1
                            matchedOrdered.add(g to v)
                        }
                    }
                    matchedOrdered.sortByDescending { it.second }

                    val avgScore = m.optInt("averageScore", 0)
                    val avgAffinity = if (matched > 0) sum / matched else 46.0
                    val scoreBonus = if (avgScore > 0) ((avgScore - 70.0) / 30.0) * 6.0 else 0.0
                    val synergy = when {
                        matched >= 3 -> 11.0
                        matched == 2 -> 7.0
                        matched == 1 -> 1.0
                        else -> -5.0
                    }
                    val matchPct = (avgAffinity * 0.9 + synergy + scoreBonus).roundToInt().coerceIn(60, 98)

                    val tags = rawGenres
                        .sortedByDescending { valueLookup[it] ?: 0 }
                        .take(2)
                        .map { name ->
                            TasteRecommendationTag(
                                name = name,
                                color = colorLookup[name] ?: CanonicalGenreColors[name] ?: TasteGold
                            )
                        }

                    val coverObj = m.optJSONObject("coverImage")
                    val coverUrl = coverObj?.optString("extraLarge").orEmpty().takeIf { it.startsWith("http") }
                        ?: coverObj?.optString("large").orEmpty().takeIf { it.startsWith("http") }

                    val yearInt = m.optInt("seasonYear", 0)
                    val epsInt = m.optInt("episodes", 0)
                    val displayTitle = tEng.ifBlank { tRom.ifBlank { tNat.ifBlank { "Untitled" } } }

                    val g1 = matchedOrdered.getOrNull(0)?.first.orEmpty()
                    val g2 = matchedOrdered.getOrNull(1)?.first.orEmpty()
                    val ref = refLookup[g1].orEmpty().ifBlank { refLookup[g2].orEmpty() }
                    val seed = abs(id)
                    val (wBefore, wEmph, wAfter) = when {
                        g1.isNotEmpty() && g2.isNotEmpty() -> when (seed % 3) {
                            0 -> Triple("Pairs ", "$g1 & $g2", if (ref.isNotEmpty()) " — echoing what stood out in $ref." else " in the exact rhythm you lean toward.")
                            1 -> Triple("Weaves ", "$g1 and $g2", " into a fresh story outside your watch history.")
                            else -> Triple("Matches your strong pull toward ", "$g1 & $g2", ".")
                        }
                        g1.isNotEmpty() -> Triple(
                            "Leans deeply into ",
                            g1,
                            if (ref.isNotEmpty()) " — aligned with what you liked in $ref." else " tailored to your watch history."
                        )
                        else -> Triple("A standout pick chosen ", "outside your watch history", ".")
                    }

                    val sortKey = matchPct * 100.0 + matched * 18.0 + avgScore * 0.3
                    collected.add(
                        sortKey to TasteRecommendationItem(
                            anilistId = id,
                            title = displayTitle,
                            year = if (yearInt > 0) yearInt.toString() else "—",
                            eps = if (epsInt > 0) "$epsInt eps" else "Series",
                            match = matchPct,
                            coverImage = coverUrl,
                            tags = tags,
                            whyBefore = wBefore,
                            whyEmphasis = wEmph,
                            whyAfter = wAfter
                        )
                    )
                }
            }

            if (pageHasNext && page < 40) {
                page += 1
            } else if (stage < 3) {
                stage += 1
                page = 1
            } else {
                hasMore = false
            }
        } catch (_: Exception) {
            return@withContext TasteRecPageResult(
                items = collected.sortedByDescending { it.first }.map { it.second },
                nextPage = page,
                nextStage = stage,
                hasMore = true,
                failed = true
            )
        }
    }

    TasteRecPageResult(
        items = collected.sortedByDescending { it.first }.map { it.second },
        nextPage = page,
        nextStage = stage,
        hasMore = hasMore,
        failed = false
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AnimeTasteTriggerCard(
    taste: ComputedAnimeTaste,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val cardBrush = Brush.linearGradient(
        colors = listOf(
            TasteViolet.copy(alpha = if (colors.isDark) 0.14f else 0.10f),
            colors.cardBackground,
            TasteGold.copy(alpha = if (colors.isDark) 0.10f else 0.08f)
        )
    )
    val borderBrush = Brush.linearGradient(
        colors = listOf(
            TasteViolet.copy(alpha = 0.45f),
            colors.borderSubtle,
            TasteGold.copy(alpha = 0.42f)
        )
    )

    val countLabel = if (taste.hasRealTaste) {
        "${taste.genres.size} ${if (taste.genres.size == 1) "genre" else "genres"}"
    } else {
        "No data yet"
    }
    val subtitleText = if (taste.hasRealTaste) {
        "Based on ${taste.totalAnalyzedSeries} anime"
    } else {
        "Watch or rate anime to build your taste chart"
    }

    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(26.dp),
        color = Color.Transparent,
        border = BorderStroke(1.dp, borderBrush),
        shadowElevation = if (colors.isDark) 4.dp else 6.dp,
        modifier = modifier
            .fillMaxWidth()
            .pointerHoverIcon(PointerIcon.Hand)
            .testTag("profile_anime_taste_card")
    ) {
        Column(
            modifier = Modifier
                .background(cardBrush)
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(7.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(TasteGold)
                    )
                    Text(
                        text = "MY ANIME TASTE",
                        style = MicroUpperLabel.copy(fontSize = 9.sp, letterSpacing = 2.2.sp),
                        color = TasteGold
                    )
                }

                Surface(
                    shape = CircleShape,
                    color = TasteViolet.copy(alpha = 0.14f),
                    border = BorderStroke(0.75.dp, TasteViolet.copy(alpha = 0.35f))
                ) {
                    Text(
                        text = countLabel,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = TasteViolet,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(62.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(
                            Brush.radialGradient(
                                listOf(TasteViolet.copy(alpha = 0.22f), TasteBg)
                            )
                        )
                        .border(1.dp, Color.White.copy(alpha = 0.10f), RoundedCornerShape(16.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    MiniTasteSpiralChartCanvas(
                        genres = taste.genres.take(6),
                        modifier = Modifier.size(54.dp)
                    )
                }

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = "My Anime Taste",
                        fontFamily = CormorantSerifFamily,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = subtitleText,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (taste.hasRealTaste) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(5.dp),
                            modifier = Modifier.padding(top = 4.dp)
                        ) {
                            taste.genres.take(3).forEach { g ->
                                Surface(
                                    shape = CircleShape,
                                    color = g.color.copy(alpha = 0.16f)
                                ) {
                                    Text(
                                        text = "● ${g.name} ${g.value}%",
                                        fontSize = 10.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = g.color,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                                    )
                                }
                            }
                        }
                    }
                }

                Icon(
                    imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                    contentDescription = "Open My Anime Taste",
                    tint = TasteGold,
                    modifier = Modifier.size(22.dp)
                )
            }
        }
    }
}

@Composable
private fun MiniTasteSpiralChartCanvas(
    genres: List<TasteGenreEntry>,
    modifier: Modifier = Modifier
) {
    Canvas(modifier = modifier) {
        val cx = size.width / 2f
        val cy = size.height / 2f

        if (genres.isEmpty()) {
            val rOuter = size.minDimension * 0.36f
            drawCircle(
                color = Color.White.copy(alpha = 0.14f),
                radius = rOuter,
                center = Offset(cx, cy),
                style = Stroke(width = 2.dp.toPx())
            )
            drawCircle(
                color = TasteGold.copy(alpha = 0.25f),
                radius = rOuter * 0.65f,
                center = Offset(cx, cy),
                style = Stroke(width = 2.dp.toPx())
            )
            drawCircle(color = TasteGold, radius = 2.dp.toPx(), center = Offset(cx, cy))
            return@Canvas
        }

        val rOuter = size.minDimension * 0.42f
        val rInner = size.minDimension * 0.14f
        val n = genres.size.coerceAtLeast(1)
        val step = (rOuter - rInner) / n
        val barWidth = (step * 0.62f).coerceIn(2.dp.toPx(), 4.dp.toPx())
        val startAngle = -(PI / 2.0).toFloat()
        val maxSweep = (PI * 1.72).toFloat()

        genres.forEachIndexed { idx, g ->
            val rStart = rOuter - idx * step
            val drop = step * 0.45f
            val frac = (g.value.coerceIn(6, 100) / 100f)
            val valSweep = max(0.28f, frac * maxSweep)

            val trackPath = buildArchimedeanPath(cx, cy, rStart, drop, startAngle, maxSweep, 28)
            val barPath = buildArchimedeanPath(cx, cy, rStart, drop * frac, startAngle, valSweep, 28)
            drawPath(
                path = trackPath,
                color = Color.White.copy(alpha = 0.08f),
                style = Stroke(width = barWidth, cap = StrokeCap.Round)
            )
            drawPath(
                path = barPath,
                color = g.color.copy(alpha = 0.96f),
                style = Stroke(width = barWidth, cap = StrokeCap.Round)
            )
        }
        drawCircle(color = TasteSnow, radius = 1.8.dp.toPx(), center = Offset(cx, cy))
    }
}

private fun buildArchimedeanPath(
    cx: Float,
    cy: Float,
    rStart: Float,
    spiralDrop: Float,
    startAngle: Float,
    sweepAngle: Float,
    steps: Int
): Path {
    val path = Path()
    val safeSteps = steps.coerceAtLeast(2)
    for (s in 0..safeSteps) {
        val t = s.toFloat() / safeSteps
        val angle = startAngle + t * sweepAngle
        val r = max(8f, rStart - spiralDrop * t)
        val x = cx + r * cos(angle)
        val y = cy + r * sin(angle)
        if (s == 0) path.moveTo(x, y) else path.lineTo(x, y)
    }
    return path
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AnimeTasteFullScreenDialog(
    taste: ComputedAnimeTaste,
    onDismiss: () -> Unit,
    onSelectAnime: (Int) -> Unit
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false
        )
    ) {
        BackHandler(onBack = onDismiss)

        val scope = rememberCoroutineScope()
        val gridState = rememberLazyGridState()
        var focusedGenre by remember(taste.signature) { mutableStateOf<String?>(null) }

        val initialCache = remember(taste.signature) {
            TasteRecommendationSessionCache.get(taste.signature)
        }
        val recommendations = remember(taste.signature) {
            mutableStateListOf<TasteRecommendationItem>().apply {
                if (initialCache != null) addAll(initialCache.items)
            }
        }
        val seenIds = remember(taste.signature) {
            HashSet<Int>().apply {
                if (initialCache != null) addAll(initialCache.seenIds)
            }
        }
        var nextPage by remember(taste.signature) { mutableIntStateOf(initialCache?.nextPage ?: 1) }
        var nextStage by remember(taste.signature) { mutableIntStateOf(initialCache?.nextStage ?: 1) }
        var hasMore by remember(taste.signature) { mutableStateOf(initialCache?.hasMore ?: taste.hasRealTaste) }
        var isLoadingMore by remember(taste.signature) { mutableStateOf(false) }
        var loadFailed by remember(taste.signature) { mutableStateOf(false) }

        fun persistSessionCache() {
            TasteRecommendationSessionCache.put(
                taste.signature,
                CachedTasteRecSession(
                    items = recommendations.toList(),
                    seenIds = seenIds.toSet(),
                    nextPage = nextPage,
                    nextStage = nextStage,
                    hasMore = hasMore
                )
            )
        }

        fun triggerLoadNextPage() {
            if (!taste.hasRealTaste || isLoadingMore || !hasMore) return
            isLoadingMore = true
            loadFailed = false
            scope.launch {
                val res = fetchAniListTasteRecommendationsPage(
                    taste = taste,
                    startPage = nextPage,
                    startStage = nextStage,
                    seenIds = seenIds
                )
                if (res.items.isNotEmpty()) {
                    recommendations.addAll(res.items)
                }
                nextPage = res.nextPage
                nextStage = res.nextStage
                hasMore = res.hasMore
                loadFailed = res.failed
                isLoadingMore = false
                persistSessionCache()
            }
        }

        // Instant hydration if prefetch already completed, or await in-flight prefetch without duplicate calls
        LaunchedEffect(taste.signature) {
            if (taste.hasRealTaste && recommendations.isEmpty()) {
                isLoadingMore = true
                TasteRecommendationSessionCache.prefetchIfNeeded(taste)
                val hydrated = TasteRecommendationSessionCache.get(taste.signature)
                if (hydrated != null && hydrated.items.isNotEmpty()) {
                    recommendations.clear()
                    recommendations.addAll(hydrated.items)
                    seenIds.clear()
                    seenIds.addAll(hydrated.seenIds)
                    nextPage = hydrated.nextPage
                    nextStage = hydrated.nextStage
                    hasMore = hydrated.hasMore
                    isLoadingMore = false
                } else {
                    isLoadingMore = false
                    triggerLoadNextPage()
                }
            }
        }

        val shouldLoadMore by remember {
            derivedStateOf {
                val layout = gridState.layoutInfo
                val total = layout.totalItemsCount
                val lastVisible = layout.visibleItemsInfo.lastOrNull()?.index ?: 0
                total > 0 && lastVisible >= total - 6
            }
        }

        LaunchedEffect(shouldLoadMore, recommendations.size, hasMore, isLoadingMore, loadFailed) {
            if (shouldLoadMore && hasMore && !isLoadingMore && !loadFailed) {
                triggerLoadNextPage()
            }
        }

        // Fast, GPU-friendly 560ms opening sweep (no sluggish multi-second waits or infinite 60fps redraws)
        val sweepAnim = remember(taste.signature) { Animatable(0f) }
        LaunchedEffect(taste.signature) {
            sweepAnim.snapTo(0f)
            sweepAnim.animateTo(
                targetValue = 1f,
                animationSpec = tween(durationMillis = 560, easing = TasteEase)
            )
        }
        val sweep = sweepAnim.value

        val countWord = CountWords.getOrElse(taste.genres.size) { taste.genres.size.toString() }
        val genreNoun = if (taste.genres.size == 1) "genre" else "genres"
        val verb = if (taste.genres.size == 1) "shapes" else "shape"

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(TasteBg)
                .testTag("anime_taste_screen")
        ) {
            // Static lightweight ambient backdrop (zero per-frame recomposition cost)
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.radialGradient(
                            colors = listOf(TasteViolet.copy(alpha = 0.12f), Color.Transparent),
                            center = Offset(180f, 220f),
                            radius = 780f
                        )
                    )
            )

            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = 164.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 18.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding()
            ) {
                // [A] Minimal Header
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Column {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Surface(
                                    onClick = onDismiss,
                                    shape = CircleShape,
                                    color = TasteSurface.copy(alpha = 0.85f),
                                    border = BorderStroke(1.dp, TasteHair),
                                    modifier = Modifier
                                        .size(36.dp)
                                        .testTag("anime_taste_back_button")
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Icon(
                                            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                            contentDescription = "Back to Profile",
                                            tint = TasteSoft,
                                            modifier = Modifier.size(17.dp)
                                        )
                                    }
                                }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(7.dp)
                                            .clip(CircleShape)
                                            .background(TasteGold)
                                    )
                                    Text(
                                        text = "MY ANIME TASTE",
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.Medium,
                                        letterSpacing = 1.4.sp,
                                        color = TasteSnow
                                    )
                                }
                            }

                            if (taste.hasRealTaste) {
                                Text(
                                    text = "${taste.genres.size} $genreNoun",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = TasteSoft
                                )
                            }
                        }

                        Spacer(modifier = Modifier.height(14.dp))

                        Text(
                            text = buildAnnotatedString {
                                if (taste.hasRealTaste) {
                                    append("$countWord $genreNoun ")
                                    withStyle(
                                        SpanStyle(
                                            fontFamily = CormorantSerifFamily,
                                            fontStyle = FontStyle.Italic,
                                            color = TasteGold
                                        )
                                    ) {
                                        append("$verb you")
                                    }
                                    append(".")
                                } else {
                                    append("Your taste chart is ")
                                    withStyle(
                                        SpanStyle(
                                            fontFamily = CormorantSerifFamily,
                                            fontStyle = FontStyle.Italic,
                                            color = TasteGold
                                        )
                                    ) {
                                        append("waiting")
                                    }
                                    append(".")
                                }
                            },
                            fontSize = 29.sp,
                            fontWeight = FontWeight.Normal,
                            lineHeight = 34.sp,
                            color = TasteSnow
                        )
                    }
                }

                if (!taste.hasRealTaste) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Surface(
                            shape = RoundedCornerShape(22.dp),
                            color = TasteSurface.copy(alpha = 0.86f),
                            border = BorderStroke(1.dp, TasteHair),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 18.dp)
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.padding(horizontal = 24.dp, vertical = 32.dp)
                            ) {
                                Text(
                                    text = "No taste data yet",
                                    fontSize = 18.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = TasteSnow
                                )
                                Text(
                                    text = "Watch, finish, or rate anime and your genre spiral chart and personalized recommendations will appear here.",
                                    fontSize = 13.5.sp,
                                    lineHeight = 20.sp,
                                    color = TasteSoft,
                                    textAlign = TextAlign.Center
                                )
                            }
                        }
                    }
                } else {
                    // [B] True Archimedean Spiral Bar Chart + All Official Genres Listed
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .widthIn(max = 560.dp)
                                    .aspectRatio(1.02f),
                                contentAlignment = Alignment.Center
                            ) {
                                FullSpiralBarChartCanvas(
                                    genres = taste.genres,
                                    focusedGenre = focusedGenre,
                                    sweepProgress = sweep,
                                    modifier = Modifier.fillMaxSize()
                                )
                            }

                            Spacer(modifier = Modifier.height(6.dp))

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                taste.genres.forEach { g ->
                                    val isSelected = focusedGenre == g.name
                                    Surface(
                                        onClick = {
                                            focusedGenre = if (isSelected) null else g.name
                                        },
                                        shape = CircleShape,
                                        color = g.color.copy(alpha = if (isSelected) 0.24f else 0.12f),
                                        border = BorderStroke(
                                            width = if (isSelected) 1.25.dp else 0.8.dp,
                                            color = g.color.copy(alpha = if (isSelected) 0.85f else 0.34f)
                                        ),
                                        modifier = Modifier.pointerHoverIcon(PointerIcon.Hand)
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp)
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(7.dp)
                                                    .clip(CircleShape)
                                                    .background(g.color)
                                            )
                                            Text(
                                                text = g.name,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.Medium,
                                                color = TasteSnow
                                            )
                                            Text(
                                                text = "${g.value}%",
                                                fontSize = 11.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = TasteGold
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // [C] Recommendations Section Header
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 8.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                Text(
                                    text = "RECOMMENDATIONS",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    letterSpacing = 1.9.sp,
                                    color = TasteGold
                                )
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(1.dp)
                                        .background(
                                            Brush.horizontalGradient(
                                                listOf(TasteGold.copy(alpha = 0.35f), Color.Transparent)
                                            )
                                        )
                                )
                            }
                            Spacer(modifier = Modifier.height(6.dp))
                            Text(
                                text = "Fresh picks matched to your taste — nothing from your watch history.",
                                fontSize = 13.sp,
                                color = TasteMute
                            )
                        }
                    }

                    // [D] Infinite-Scroll Explore-Sized 2:3 Real-Poster Recommendation Cards
                    itemsIndexed(recommendations, key = { _, rec -> rec.anilistId }) { _, rec ->
                        ExploreSizedTasteRecommendationCard(
                            item = rec,
                            posterUrl = rec.coverImage,
                            ringProgress = sweep,
                            onClick = {
                                onDismiss()
                                onSelectAnime(rec.anilistId)
                            }
                        )
                    }

                    // Infinite-scroll loading / retry sentinel
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 20.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            when {
                                isLoadingMore -> {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                                    ) {
                                        CircularProgressIndicator(
                                            color = TasteGold,
                                            strokeWidth = 2.dp,
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Text(
                                            text = "Loading more recommendations…",
                                            fontSize = 12.5.sp,
                                            color = TasteSoft
                                        )
                                    }
                                }
                                loadFailed -> {
                                    Surface(
                                        onClick = { triggerLoadNextPage() },
                                        shape = CircleShape,
                                        color = TasteGold.copy(alpha = 0.14f),
                                        border = BorderStroke(1.dp, TasteGold.copy(alpha = 0.42f))
                                    ) {
                                        Text(
                                            text = "Load more recommendations",
                                            fontSize = 12.5.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = TasteGold,
                                            modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp)
                                        )
                                    }
                                }
                                else -> Spacer(modifier = Modifier.height(12.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

private class SpiralChartPaints(
    val tickPaint: Paint,
    val namePaint: Paint,
    val pctPaint: Paint,
    val hubPctPaint: Paint,
    val hubNamePaint: Paint
)

@Composable
private fun FullSpiralBarChartCanvas(
    genres: List<TasteGenreEntry>,
    focusedGenre: String?,
    sweepProgress: Float,
    modifier: Modifier = Modifier
) {
    val density = LocalDensity.current
    val n = genres.size.coerceAtLeast(1)

    // Pre-allocate Paint objects once outside Canvas draw loop for smooth 60fps rendering
    val paints = remember(density, n) {
        val sansNormal = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
        val sansBold = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        with(density) {
            SpiralChartPaints(
                tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    textSize = 9.sp.toPx()
                    color = TasteSoft.copy(alpha = 0.48f).toArgb()
                    typeface = sansNormal
                },
                namePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    textSize = (if (n > 10) 8.5.sp else 10.sp).toPx()
                    typeface = sansBold
                },
                pctPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    textSize = (if (n > 10) 8.sp else 9.sp).toPx()
                    typeface = sansBold
                },
                hubPctPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    typeface = sansBold
                    textAlign = Paint.Align.CENTER
                },
                hubNamePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = TasteSoft.toArgb()
                    typeface = sansNormal
                    textAlign = Paint.Align.CENTER
                }
            )
        }
    }

    Canvas(modifier = modifier) {
        val cx = size.width / 2f
        val cy = size.height / 2f
        val minDim = size.minDimension
        val rOuter = minDim * 0.405f
        val rInner = minDim * when {
            n > 14 -> 0.115f
            n > 10 -> 0.135f
            else -> 0.155f
        }
        val trackStep = (rOuter - rInner) / n
        val barWidth = (trackStep * 0.64f).coerceIn(5.dp.toPx(), 15.dp.toPx())
        val spiralDrop = min(trackStep * 0.56f, 11.dp.toPx())
        val startAngle = -(PI / 2.0).toFloat()
        val maxSweep = (PI * 1.66).toFloat()

        // Soft ambient glow behind the spiral chart
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(
                    TasteViolet.copy(alpha = 0.15f),
                    TasteCoral.copy(alpha = 0.06f),
                    Color.Transparent
                ),
                center = Offset(cx, cy),
                radius = rOuter * 1.14f
            ),
            radius = rOuter * 1.14f,
            center = Offset(cx, cy)
        )

        // Radial scale ticks at 0%, 25%, 50%, 75%, 100%
        val ticks = arrayOf(0f to "0%", 0.25f to "25%", 0.5f to "50%", 0.75f to "75%", 1f to "100%")
        val tickInner = rInner - 6.dp.toPx()
        val tickOuter = rOuter + 10.dp.toPx()
        val labelRadius = rOuter + 20.dp.toPx()
        val textOffsetY = 3.dp.toPx()
        for ((frac, label) in ticks) {
            val a = startAngle + frac * maxSweep
            val cosA = cos(a)
            val sinA = sin(a)
            drawLine(
                color = Color.White.copy(alpha = if (frac == 0f) 0.16f else 0.06f),
                start = Offset(cx + tickInner * cosA, cy + tickInner * sinA),
                end = Offset(cx + tickOuter * cosA, cy + tickOuter * sinA),
                strokeWidth = if (frac == 0f) 1.1.dp.toPx() else 0.8.dp.toPx()
            )
            val lx = cx + labelRadius * cosA
            val ly = cy + labelRadius * sinA + textOffsetY
            val w = paints.tickPaint.measureText(label)
            val tx = when {
                cosA > 0.22f -> lx
                cosA < -0.22f -> lx - w
                else -> lx - w / 2f
            }
            drawIntoCanvas { canvas ->
                canvas.nativeCanvas.drawText(label, tx, ly, paints.tickPaint)
            }
        }

        val showInlineLabels = trackStep >= 10.dp.toPx()
        val labelAlpha = ((sweepProgress - 0.35f) / 0.65f).coerceIn(0f, 1f)
        val dotRadius = (barWidth * 0.23f).coerceAtLeast(2.dp.toPx())
        val padLeft = 10.dp.toPx()
        val minLeft = 4.dp.toPx()

        genres.forEachIndexed { idx, g ->
            val rStart = rOuter - idx * trackStep
            val valueFrac = (g.value.coerceIn(6, 100) / 100f)
            val dimFactor = when {
                focusedGenre == null -> 1f
                focusedGenre == g.name -> 1f
                else -> 0.18f
            }

            // Full-scale background spiral track groove (40 vertices max for 60fps smoothness)
            val trackPath = buildArchimedeanPath(cx, cy, rStart, spiralDrop, startAngle, maxSweep, 40)
            drawPath(
                path = trackPath,
                color = Color.White.copy(alpha = 0.055f * dimFactor),
                style = Stroke(width = barWidth, cap = StrokeCap.Round)
            )

            // Animated colored spiral chart bar
            val drawnFrac = valueFrac * sweepProgress
            if (drawnFrac > 0.01f) {
                val valSweep = drawnFrac * maxSweep
                val barSteps = max(16, (40 * drawnFrac).roundToInt())
                val barPath = buildArchimedeanPath(
                    cx = cx,
                    cy = cy,
                    rStart = rStart,
                    spiralDrop = spiralDrop * drawnFrac,
                    startAngle = startAngle,
                    sweepAngle = valSweep,
                    steps = barSteps
                )
                drawPath(
                    path = barPath,
                    color = g.color.copy(alpha = dimFactor),
                    style = Stroke(width = barWidth, cap = StrokeCap.Round)
                )

                val endAngle = startAngle + valSweep
                val endR = max(8f, rStart - spiralDrop * drawnFrac)
                drawCircle(
                    color = TasteSnow.copy(alpha = 0.92f * dimFactor),
                    radius = dotRadius,
                    center = Offset(cx + endR * cos(endAngle), cy + endR * sin(endAngle))
                )
            }

            // Aligned axis label to the left of the 12 o'clock origin
            if (showInlineLabels && labelAlpha > 0.02f) {
                val effectiveAlpha = labelAlpha * dimFactor
                val nameStr = g.name
                val pctStr = " ${g.value}%"
                paints.namePaint.color = g.color.copy(alpha = effectiveAlpha).toArgb()
                paints.pctPaint.color = TasteGold.copy(alpha = effectiveAlpha).toArgb()
                val nameW = paints.namePaint.measureText(nameStr)
                val totalW = nameW + paints.pctPaint.measureText(pctStr)
                val xStart = (cx - padLeft - totalW).coerceAtLeast(minLeft)
                val yBase = cy - rStart + textOffsetY
                drawIntoCanvas { canvas ->
                    canvas.nativeCanvas.drawText(nameStr, xStart, yBase, paints.namePaint)
                    canvas.nativeCanvas.drawText(pctStr, xStart + nameW, yBase, paints.pctPaint)
                }
            }
        }

        // Center hub stat readout (displays focused genre or top genre)
        val activeGenre = genres.firstOrNull { it.name == focusedGenre } ?: genres.firstOrNull()
        val hubRadius = (rInner - 10.dp.toPx()).coerceAtLeast(28.dp.toPx())
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(Color(0xF5141426), Color(0xEB080812)),
                center = Offset(cx, cy),
                radius = hubRadius
            ),
            radius = hubRadius,
            center = Offset(cx, cy)
        )
        drawCircle(
            color = TasteGold.copy(alpha = 0.28f),
            radius = hubRadius,
            center = Offset(cx, cy),
            style = Stroke(width = 1.dp.toPx())
        )

        if (activeGenre != null) {
            paints.hubPctPaint.textSize = (hubRadius * 0.48f).coerceIn(14.sp.toPx(), 23.sp.toPx())
            paints.hubPctPaint.color = activeGenre.color.toArgb()
            paints.hubNamePaint.textSize = (hubRadius * 0.21f).coerceIn(8.5.sp.toPx(), 11.sp.toPx())
            val shortName = if (activeGenre.name.length > 13) {
                activeGenre.name.take(12) + "…"
            } else {
                activeGenre.name
            }
            drawIntoCanvas { canvas ->
                canvas.nativeCanvas.drawText("${activeGenre.value}%", cx, cy + 2.dp.toPx(), paints.hubPctPaint)
                canvas.nativeCanvas.drawText(shortName, cx, cy + 16.dp.toPx(), paints.hubNamePaint)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ExploreSizedTasteRecommendationCard(
    item: TasteRecommendationItem,
    posterUrl: String?,
    ringProgress: Float,
    onClick: () -> Unit
) {
    val ringColor = if (item.match >= 88) TasteViolet else TasteCoral
    val posterShape = RoundedCornerShape(22.dp)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .pointerHoverIcon(PointerIcon.Hand)
    ) {
        Surface(
            onClick = onClick,
            shape = posterShape,
            color = TasteSurface,
            border = BorderStroke(1.dp, Color.White.copy(alpha = 0.10f)),
            shadowElevation = 6.dp,
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
        ) {
            Box(modifier = Modifier.fillMaxSize()) {
                ResilientPosterImage(
                    imageUrl = posterUrl,
                    contentDescription = "${item.title} poster",
                    shape = posterShape,
                    modifier = Modifier.fillMaxSize()
                )

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colorStops = arrayOf(
                                    0.0f to Color.Transparent,
                                    0.48f to Color.Transparent,
                                    0.78f to Color.Black.copy(alpha = 0.55f),
                                    1.0f to Color.Black.copy(alpha = 0.88f)
                                )
                            )
                        )
                )

                // Floating top-right match% ring badge
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(10.dp)
                        .size(46.dp)
                        .clip(CircleShape)
                        .background(TasteBg.copy(alpha = 0.80f))
                        .border(1.dp, Color.White.copy(alpha = 0.14f), CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Canvas(modifier = Modifier.fillMaxSize()) {
                        val strokePx = 3.dp.toPx()
                        val pad = strokePx / 2f + 2.dp.toPx()
                        val arcSize = Size(size.width - pad * 2, size.height - pad * 2)
                        drawArc(
                            color = Color.White.copy(alpha = 0.10f),
                            startAngle = 0f,
                            sweepAngle = 360f,
                            useCenter = false,
                            topLeft = Offset(pad, pad),
                            size = arcSize,
                            style = Stroke(width = strokePx)
                        )
                        drawArc(
                            color = ringColor,
                            startAngle = -90f,
                            sweepAngle = 360f * (item.match / 100f) * ringProgress,
                            useCenter = false,
                            topLeft = Offset(pad, pad),
                            size = arcSize,
                            style = Stroke(width = strokePx, cap = StrokeCap.Round)
                        )
                    }
                    Text(
                        text = "${item.match}%",
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = TasteSnow
                    )
                }

                // Bottom-left release year & episode count
                Text(
                    text = "${item.year} · ${item.eps}",
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = TasteSnow.copy(alpha = 0.92f),
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(horizontal = 12.dp, vertical = 10.dp)
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 9.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(
                text = item.title,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
                lineHeight = 19.sp,
                color = TasteSnow,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                item.tags.forEach { tag ->
                    Surface(
                        shape = CircleShape,
                        color = tag.color.copy(alpha = 0.16f)
                    ) {
                        Text(
                            text = tag.name,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = tag.color,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                        )
                    }
                }
            }

            Text(
                text = buildAnnotatedString {
                    append(item.whyBefore)
                    withStyle(
                        SpanStyle(
                            fontFamily = CormorantSerifFamily,
                            fontStyle = FontStyle.Italic,
                            fontWeight = FontWeight.Medium,
                            color = TasteGold
                        )
                    ) {
                        append(item.whyEmphasis)
                    }
                    append(item.whyAfter)
                },
                fontSize = 12.sp,
                lineHeight = 17.sp,
                color = TasteSoft,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}
