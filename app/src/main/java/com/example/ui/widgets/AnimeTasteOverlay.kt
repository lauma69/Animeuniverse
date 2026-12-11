package com.example.ui.widgets

import android.graphics.Paint
import android.graphics.Typeface
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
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
import com.example.model.WatchStatus
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.theme.MicroUpperLabel
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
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
    "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"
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
    val excludedTitles: Set<String>
)

private data class TasteRecPageResult(
    val items: List<TasteRecommendationItem>,
    val nextPage: Int,
    val nextStage: Int,
    val hasMore: Boolean,
    val failed: Boolean
)

private fun normalizeTitleKey(raw: String?): String =
    raw.orEmpty()
        .lowercase()
        .replace(Regex("['’`\":!?,\\.\\-()\\[\\]]+"), " ")
        .replace(Regex("\\s+"), " ")
        .trim()

private fun normalizeGenreLabel(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return ""
    return when (trimmed.lowercase()) {
        "slice of life", "slice-of-life" -> "Slice of Life"
        "sci-fi", "sci fi", "science fiction" -> "Sci-Fi"
        "mahou shoujo" -> "Mahou Shoujo"
        "hentai", "erotica", "adult", "donghua" -> ""
        else -> trimmed
    }
}

/**
 * Computes ONLY the user's real Anime Taste profile from 4 behavioral inputs:
 *  1. RATED     (0..100 scale mapped to 0..5★, highest weight)
 *  2. FINISHED  (high positive weight)
 *  3. WATCHING  (medium positive weight)
 *  4. DROPPED   (negative weight)
 *
 * NEVER fabricates or falls back to fake genres or fake counts.
 */
fun computeAnimeTaste(watchlist: List<AnimeEntity>): ComputedAnimeTaste {
    val scoreMap = LinkedHashMap<String, Double>()
    val bestRefTitleMap = HashMap<String, Pair<Double, String>>()
    val excludedIds = HashSet<Int>()
    val excludedTitles = HashSet<String>()
    var behavioralCount = 0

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

        if (!isCompleted && !isWatching && !isDropped && !isRated) continue
        behavioralCount += 1

        val genres = item.genres
            .split(',', '|')
            .map { normalizeGenreLabel(it) }
            .filter { it.isNotEmpty() }
            .distinct()
        if (genres.isEmpty()) continue

        var delta = 0.0
        if (isRated) {
            // userScore is 0..100 (100 = 5.0★, 50 = 2.5★)
            val stars5 = if (rawScore > 5) rawScore / 20.0 else rawScore.toDouble()
            delta += ((stars5 - 2.5) / 2.5) * 4.5
        }
        if (isCompleted) delta += 2.4
        else if (isWatching) delta += 1.5
        else if (isDropped) delta -= 2.6

        val displayTitle = item.titleEnglish?.takeIf { it.isNotBlank() }
            ?: item.titleRomaji.takeIf { it.isNotBlank() }
            ?: ""
        val refStrength = (if (isRated) rawScore / 5.0 else 0.0) +
            when {
                isCompleted -> 6.0
                isWatching -> 3.0
                else -> 0.0
            }

        for (g in genres) {
            scoreMap[g] = (scoreMap[g] ?: 0.0) + delta
            if (!isDropped && displayTitle.isNotEmpty()) {
                val existing = bestRefTitleMap[g]
                if (existing == null || refStrength > existing.first) {
                    bestRefTitleMap[g] = refStrength to displayTitle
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

    return ComputedAnimeTaste(
        genres = finalGenres,
        totalAnalyzedSeries = behavioralCount,
        hasRealTaste = finalGenres.isNotEmpty(),
        excludedIds = excludedIds,
        excludedTitles = excludedTitles
    )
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
        "Based on ${taste.totalAnalyzedSeries} anime in your history"
    } else {
        "Watch or rate anime to build your real taste chart"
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
                        text = "ANIME TASTE",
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
                        text = "Your Taste Spiral",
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
                    contentDescription = "Open Anime Taste",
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

            val trackPath = buildArchimedeanPath(cx, cy, rStart, drop, startAngle, maxSweep, 48)
            val barPath = buildArchimedeanPath(cx, cy, rStart, drop * frac, startAngle, valSweep, 48)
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
        var focusedGenre by remember { mutableStateOf<String?>(null) }

        val recommendations = remember(taste) { mutableStateListOf<TasteRecommendationItem>() }
        val seenIds = remember(taste) { HashSet<Int>() }
        var nextPage by remember(taste) { mutableIntStateOf(1) }
        var nextStage by remember(taste) { mutableIntStateOf(1) }
        var hasMore by remember(taste) { mutableStateOf(taste.hasRealTaste) }
        var isLoadingMore by remember(taste) { mutableStateOf(false) }
        var loadFailed by remember(taste) { mutableStateOf(false) }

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
            }
        }

        LaunchedEffect(taste) {
            if (taste.hasRealTaste) {
                triggerLoadNextPage()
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

        val masterTimeline = remember { Animatable(0f) }
        LaunchedEffect(taste) {
            masterTimeline.snapTo(0f)
            masterTimeline.animateTo(
                targetValue = 3.0f,
                animationSpec = tween(durationMillis = 2600, easing = LinearEasing)
            )
        }

        val infinite = rememberInfiniteTransition(label = "taste_atmosphere")
        val ambientPulse by infinite.animateFloat(
            initialValue = 0.72f,
            targetValue = 1.0f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 7000, easing = TasteEase),
                repeatMode = RepeatMode.Reverse
            ),
            label = "ambient_pulse"
        )
        val particleShift by infinite.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 16000, easing = LinearEasing),
                repeatMode = RepeatMode.Restart
            ),
            label = "particle_drift"
        )

        val t = masterTimeline.value
        val headerAlpha = ((t - 0.04f) / 0.5f).coerceIn(0f, 1f)
        val chartAlpha = ((t - 0.18f) / 0.65f).coerceIn(0f, 1f)
        val listAlpha = ((t - 1.15f) / 0.5f).coerceIn(0f, 1f)
        val secAlpha = ((t - 1.35f) / 0.5f).coerceIn(0f, 1f)

        val countWord = CountWords.getOrElse(taste.genres.size) { taste.genres.size.toString() }
        val genreNoun = if (taste.genres.size == 1) "genre" else "genres"
        val verb = if (taste.genres.size == 1) "shapes" else "shape"

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(TasteBg)
                .testTag("anime_taste_screen")
        ) {
            // Ambient glows + 22 drifting particles backdrop
            Canvas(modifier = Modifier.fillMaxSize()) {
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(TasteViolet.copy(alpha = 0.14f * ambientPulse), Color.Transparent),
                        center = Offset(size.width * 0.22f, size.height * 0.16f),
                        radius = size.maxDimension * 0.48f
                    ),
                    radius = size.maxDimension * 0.48f,
                    center = Offset(size.width * 0.22f, size.height * 0.16f)
                )
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(TasteCoral.copy(alpha = 0.11f * ambientPulse), Color.Transparent),
                        center = Offset(size.width * 0.82f, size.height * 0.72f),
                        radius = size.maxDimension * 0.45f
                    ),
                    radius = size.maxDimension * 0.45f,
                    center = Offset(size.width * 0.82f, size.height * 0.72f)
                )

                for (i in 0 until 22) {
                    val xFrac = ((i * 37 + 11) % 94 + 3) / 100f
                    val phase = (particleShift + i * 0.045f) % 1f
                    val yFrac = 1.04f - phase * 1.1f
                    val alpha = when {
                        phase < 0.12f -> phase / 0.12f
                        phase > 0.85f -> (1f - phase) / 0.15f
                        else -> 1f
                    } * 0.34f
                    val col = DistinctPalettePool[i % DistinctPalettePool.size]
                    drawCircle(
                        color = col.copy(alpha = alpha.coerceIn(0f, 0.4f)),
                        radius = (1.2f + (i % 3) * 0.45f).dp.toPx(),
                        center = Offset(size.width * xFrac, size.height * yFrac)
                    )
                }
            }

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
                    Column(modifier = Modifier.alpha(headerAlpha)) {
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
                                        text = "ANIME TASTE",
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
                                    text = "Watch, finish, or rate anime in your library and your real genre spiral chart and infinite recommendations will appear here.",
                                    fontSize = 13.5.sp,
                                    lineHeight = 20.sp,
                                    color = TasteSoft,
                                    textAlign = TextAlign.Center
                                )
                            }
                        }
                    }
                } else {
                    // [B] True Archimedean Spiral Bar Chart + All Genres Listed in Chart
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .widthIn(max = 560.dp)
                                    .aspectRatio(1.02f)
                                    .alpha(chartAlpha),
                                contentAlignment = Alignment.Center
                            ) {
                                FullSpiralBarChartCanvas(
                                    genres = taste.genres,
                                    focusedGenre = focusedGenre,
                                    timelineSec = t,
                                    glowPulse = ambientPulse,
                                    modifier = Modifier.fillMaxSize()
                                )
                            }

                            Spacer(modifier = Modifier.height(6.dp))

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .alpha(listAlpha)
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
                                .alpha(secAlpha)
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
                    itemsIndexed(recommendations, key = { _, rec -> rec.anilistId }) { idx, rec ->
                        val cardProgress = if (idx < 8) {
                            TasteEase.transform(((t - (1.25f + idx * 0.06f)) / 0.45f).coerceIn(0f, 1f))
                        } else {
                            1f
                        }
                        val ringProgress = if (idx < 8) {
                            TasteEase.transform(((t - (1.45f + idx * 0.06f)) / 0.55f).coerceIn(0f, 1f))
                        } else {
                            1f
                        }
                        ExploreSizedTasteRecommendationCard(
                            item = rec,
                            posterUrl = rec.coverImage,
                            cardAlpha = cardProgress,
                            ringProgress = ringProgress,
                            onClick = {
                                onDismiss()
                                onSelectAnime(rec.anilistId)
                            }
                        )
                    }

                    // Infinite-scroll loading / retry sentinel (NO "Computed on-device" or "Live" footer)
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

@Composable
private fun FullSpiralBarChartCanvas(
    genres: List<TasteGenreEntry>,
    focusedGenre: String?,
    timelineSec: Float,
    glowPulse: Float,
    modifier: Modifier = Modifier
) {
    Canvas(modifier = modifier) {
        val cx = size.width / 2f
        val cy = size.height / 2f
        val minDim = size.minDimension
        val n = genres.size.coerceAtLeast(1)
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

        // Soft bloom behind the spiral chart
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(
                    TasteViolet.copy(alpha = 0.18f * glowPulse),
                    TasteCoral.copy(alpha = 0.08f * glowPulse),
                    Color.Transparent
                ),
                center = Offset(cx, cy),
                radius = rOuter * 1.16f
            ),
            radius = rOuter * 1.16f,
            center = Offset(cx, cy)
        )

        val tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = 9.sp.toPx()
            color = TasteSoft.copy(alpha = 0.45f).toArgb()
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
        }

        // Radial scale ticks at 0%, 25%, 50%, 75%, 100%
        listOf(0f to "0%", 0.25f to "25%", 0.5f to "50%", 0.75f to "75%", 1f to "100%").forEach { (frac, label) ->
            val a = startAngle + frac * maxSweep
            val cosA = cos(a)
            val sinA = sin(a)
            drawLine(
                color = Color.White.copy(alpha = if (frac == 0f) 0.16f else 0.06f),
                start = Offset(cx + (rInner - 6.dp.toPx()) * cosA, cy + (rInner - 6.dp.toPx()) * sinA),
                end = Offset(cx + (rOuter + 10.dp.toPx()) * cosA, cy + (rOuter + 10.dp.toPx()) * sinA),
                strokeWidth = if (frac == 0f) 1.1.dp.toPx() else 0.8.dp.toPx()
            )
            val lx = cx + (rOuter + 20.dp.toPx()) * cosA
            val ly = cy + (rOuter + 20.dp.toPx()) * sinA + 3.dp.toPx()
            val w = tickPaint.measureText(label)
            val tx = when {
                cosA > 0.22f -> lx
                cosA < -0.22f -> lx - w
                else -> lx - w / 2f
            }
            drawIntoCanvas { canvas ->
                canvas.nativeCanvas.drawText(label, tx, ly, tickPaint)
            }
        }

        val namePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = (if (n > 10) 8.5.sp else 10.sp).toPx()
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        val pctPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = (if (n > 10) 8.sp else 9.sp).toPx()
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }

        val staggerStep = min(0.08f, 0.8f / n)
        val showInlineLabels = trackStep >= 10.dp.toPx()

        genres.forEachIndexed { idx, g ->
            val rStart = rOuter - idx * trackStep
            val valueFrac = (g.value.coerceIn(6, 100) / 100f)
            val dimFactor = when {
                focusedGenre == null -> 1f
                focusedGenre == g.name -> 1f
                else -> 0.18f
            }

            // Full-scale background spiral track groove
            val trackPath = buildArchimedeanPath(cx, cy, rStart, spiralDrop, startAngle, maxSweep, 100)
            drawPath(
                path = trackPath,
                color = Color.White.copy(alpha = 0.05f * dimFactor),
                style = Stroke(width = barWidth, cap = StrokeCap.Round)
            )

            // Animated colored spiral chart bar
            val barProgress = TasteEase.transform(
                ((timelineSec - (0.25f + idx * staggerStep)) / 1.05f).coerceIn(0f, 1f)
            )
            val drawnFrac = valueFrac * barProgress
            if (drawnFrac > 0.01f) {
                val valSweep = drawnFrac * maxSweep
                val barPath = buildArchimedeanPath(
                    cx = cx,
                    cy = cy,
                    rStart = rStart,
                    spiralDrop = spiralDrop * drawnFrac,
                    startAngle = startAngle,
                    sweepAngle = valSweep,
                    steps = max(36, (100 * drawnFrac).roundToInt())
                )
                drawPath(
                    path = barPath,
                    color = g.color.copy(alpha = 0.22f * dimFactor),
                    style = Stroke(width = barWidth + 4.dp.toPx(), cap = StrokeCap.Round)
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
                    radius = (barWidth * 0.23f).coerceAtLeast(2.dp.toPx()),
                    center = Offset(cx + endR * cos(endAngle), cy + endR * sin(endAngle))
                )
            }

            // Aligned axis label to the left of the 12 o'clock origin
            if (showInlineLabels) {
                val labelAlpha = TasteEase.transform(
                    ((timelineSec - (0.85f + idx * staggerStep)) / 0.45f).coerceIn(0f, 1f)
                ) * dimFactor
                if (labelAlpha > 0.02f) {
                    val nameStr = g.name
                    val pctStr = " ${g.value}%"
                    namePaint.color = g.color.copy(alpha = labelAlpha).toArgb()
                    pctPaint.color = TasteGold.copy(alpha = labelAlpha).toArgb()
                    val totalW = namePaint.measureText(nameStr) + pctPaint.measureText(pctStr)
                    val xStart = (cx - 10.dp.toPx() - totalW).coerceAtLeast(4.dp.toPx())
                    val yBase = cy - rStart + 3.dp.toPx()
                    drawIntoCanvas { canvas ->
                        canvas.nativeCanvas.drawText(nameStr, xStart, yBase, namePaint)
                        canvas.nativeCanvas.drawText(pctStr, xStart + namePaint.measureText(nameStr), yBase, pctPaint)
                    }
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
            val hubPctPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                textSize = (hubRadius * 0.48f).coerceIn(14.sp.toPx(), 23.sp.toPx())
                color = activeGenre.color.toArgb()
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                textAlign = Paint.Align.CENTER
            }
            val hubNamePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                textSize = (hubRadius * 0.21f).coerceIn(8.5.sp.toPx(), 11.sp.toPx())
                color = TasteSoft.toArgb()
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
                textAlign = Paint.Align.CENTER
            }
            val shortName = if (activeGenre.name.length > 13) {
                activeGenre.name.take(12) + "…"
            } else {
                activeGenre.name
            }
            drawIntoCanvas { canvas ->
                canvas.nativeCanvas.drawText("${activeGenre.value}%", cx, cy + 2.dp.toPx(), hubPctPaint)
                canvas.nativeCanvas.drawText(shortName, cx, cy + 16.dp.toPx(), hubNamePaint)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ExploreSizedTasteRecommendationCard(
    item: TasteRecommendationItem,
    posterUrl: String?,
    cardAlpha: Float,
    ringProgress: Float,
    onClick: () -> Unit
) {
    val ringColor = if (item.match >= 88) TasteViolet else TasteCoral
    val posterShape = RoundedCornerShape(22.dp)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .alpha(cardAlpha)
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

                // Floating top-right animated match% ring badge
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
