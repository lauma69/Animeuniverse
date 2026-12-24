package com.example.ui.widgets

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt

// ============================================================================
// ANIME UNIVERSE — INTELLIGENT ANIME TASTE RECOMMENDATION ENGINE (ANDROID)
// Lightweight 100-point engine mirroring Web anime-taste-engine.js:
//   - Hidden AniList MediaTags (IDF-weighted, spoiler/rank filtered)
//   - Rating, favorite, recency & damped negative preference learning
//   - Genre combos, tag pairs, genre×tag combos & multi-anchor similarity
//   - Independent 3-metric scoring: Personal Taste, Bayesian Quality, Confidence
//   - 3-stage AniList fetching with cached metadata & sequel predecessor gating
//   - Post-scoring diversity selection (franchise cap, genre share, novelty)
// ============================================================================

data class TasteScoringWeights(
    val personalTaste: Double = 30.0,
    val hiddenTags: Double = 20.0,
    val similarAnime: Double = 15.0,
    val genreCombos: Double = 10.0,
    val quality: Double = 15.0,
    val ratingConfidence: Double = 5.0,
    val discovery: Double = 5.0
)

object TasteEngineConfig {
    const val MIN_TAG_RANK = 45
    const val MAX_TAGS_PER_ANIME = 16
    const val MAX_TOP_HIDDEN_TAGS = 28
    const val MAX_TAG_PAIRS = 24
    const val MAX_GENRE_TAG_COMBOS = 24
    const val MAX_GENRE_COMBOS = 18
    const val MAX_ANCHOR_ANIME = 10
    const val MAX_CANDIDATES_PER_SESSION = 360
    const val MAX_METADATA_CACHE_ENTRIES = 600
    const val METADATA_CACHE_TTL_MS = 7L * 24L * 60L * 60L * 1000L
    const val BAYESIAN_PRIOR_MEAN = 70.0
    const val BAYESIAN_MIN_VOTES = 1200.0
    const val RECENCY_MIN_WEIGHT = 0.78
    const val RECENCY_MAX_WEIGHT = 1.22
    const val RECENCY_HALF_LIFE_DAYS = 240.0
    const val PAGE_TARGET_SIZE = 12
    const val MAX_PER_FRANCHISE_PER_PAGE = 1
    const val MAX_PER_FRANCHISE_PER_SESSION = 2
    const val MAX_GENRE_SHARE_PER_PAGE = 0.42
    const val NEAR_DUPLICATE_JACCARD = 0.72
}

data class HiddenTagItem(
    val name: String,
    val category: String,
    val rank: Int
)

data class AnchorRecEdge(
    val id: Int,
    val rating: Int
)

data class CachedAniListMeta(
    val id: Int,
    val cachedAtMs: Long,
    val genres: List<String>,
    val tags: List<HiddenTagItem>,
    val averageScore: Int,
    val meanScore: Int,
    val votes: Int,
    val popularity: Int,
    val favourites: Int,
    val format: String,
    val status: String,
    val seasonYear: Int,
    val episodes: Int,
    val titleEnglish: String,
    val titleRomaji: String,
    val titleNative: String,
    val coverImage: String?,
    val relationIds: List<Int>,
    val prequelIds: List<Int>,
    val sequelIds: List<Int>,
    val recEdges: List<AnchorRecEdge>,
    val metaHydrated: Boolean = false,
    val recsHydrated: Boolean = false
)

data class TasteAnchor(
    val id: Int,
    val title: String,
    val strength: Double,
    val genres: List<String>,
    val tagKeys: Set<String>,
    val isFavorite: Boolean
)

data class AnchorRecSignal(
    var score: Double = 0.0,
    var count: Int = 0,
    val refs: MutableList<String> = mutableListOf()
)

data class GenreComboPreference(
    val key: String,
    val a: String,
    val b: String,
    val count: Int,
    val weight: Double
)

data class HiddenTagPreference(
    val key: String,
    val name: String,
    val category: String,
    val weight: Double,
    val count: Int,
    val idf: Double
)

data class TasteQualityEvaluation(
    val animeQuality: Double,
    val dataConfidence: Int,
    val rawScore: Int,
    val effectiveVotes: Int
)

data class ExtendedTasteContext(
    val genreNetScores: Map<String, Double>,
    val genreBestRefTitles: Map<String, String>,
    val topHiddenTags: List<HiddenTagPreference>,
    val hiddenTagWeights: Map<String, Double>,
    val negativeTagWeights: Map<String, Double>,
    val maxTagWeight: Double,
    val topGenreCombos: List<GenreComboPreference>,
    val genreComboMap: Map<String, GenreComboPreference>,
    val tagPairWeights: Map<String, Double>,
    val genreTagWeights: Map<String, Double>,
    val anchors: List<TasteAnchor>,
    val anchorRecMap: Map<Int, AnchorRecSignal>,
    val completedIds: Set<Int>,
    val allLibraryIds: Set<Int>,
    val missingMetaIds: List<Int>,
    val confidence: Double,
    val ratedCount: Int,
    val favoriteCount: Int,
    val behavioralCount: Int
)

data class TasteCandidateMetrics(
    val personalTasteCompatibility: Int,
    val animeQuality: Int,
    val dataConfidence: Int,
    val totalScore: Double,
    val stage: Int
)

data class ScoredTasteCandidate(
    val meta: CachedAniListMeta,
    val genres: List<String>,
    val tagKeys: Set<String>,
    val franchiseKey: Int,
    val primaryGenre: String,
    val isDiscovery: Boolean,
    val sortKey: Double,
    val item: TasteRecommendationItem,
    val metrics: TasteCandidateMetrics
)

private val GenericTagPriorDamping = mapOf(
    "male protagonist" to 0.35,
    "female protagonist" to 0.35,
    "ensemble cast" to 0.45,
    "primarily teen cast" to 0.40,
    "primarily male cast" to 0.42,
    "primarily female cast" to 0.42,
    "primarily adult cast" to 0.55,
    "school" to 0.50,
    "shounen" to 0.45,
    "seinen" to 0.52,
    "shoujo" to 0.52,
    "josei" to 0.65,
    "coming of age" to 0.55,
    "urban" to 0.52,
    "urban fantasy" to 0.72,
    "heterosexual" to 0.30,
    "episodic" to 0.55,
    "ensemble" to 0.45,
    "foreign" to 0.45,
    "language barrier" to 0.60
)

private val TightFranchiseRelations = setOf(
    "PREQUEL", "SEQUEL", "PARENT", "SIDE_STORY", "SUMMARY", "COMPILATION", "ALTERNATIVE"
)

private val AdultBlockedRegex = Regex("hentai|erotica", RegexOption.IGNORE_CASE)

object TasteMetadataCache {
    private val cache = ConcurrentHashMap<Int, CachedAniListMeta>()

    fun get(id: Int): CachedAniListMeta? {
        if (id <= 0) return null
        val hit = cache[id] ?: return null
        if (System.currentTimeMillis() - hit.cachedAtMs >= TasteEngineConfig.METADATA_CACHE_TTL_MS) {
            cache.remove(id)
            return null
        }
        return hit
    }

    fun put(meta: CachedAniListMeta) {
        if (meta.id <= 0) return
        if (cache.size > TasteEngineConfig.MAX_METADATA_CACHE_ENTRIES && !cache.containsKey(meta.id)) {
            val oldest = cache.entries.sortedBy { it.value.cachedAtMs }.take(80)
            oldest.forEach { cache.remove(it.key) }
        }
        cache[meta.id] = meta
    }

    fun snapshotValues(): List<CachedAniListMeta> = cache.values.toList()

    val attemptedMetaIds: MutableSet<Int> = ConcurrentHashMap.newKeySet()
    val attemptedRecIds: MutableSet<Int> = ConcurrentHashMap.newKeySet()
}

object TasteDiversitySessionStore {
    private class State(
        val franchiseCounts: MutableMap<Int, Int> = HashMap(),
        val leftover: MutableList<ScoredTasteCandidate> = ArrayList(),
        var totalFetched: Int = 0,
        var anchorsHydrated: Boolean = false
    )

    private val states = ConcurrentHashMap<String, State>()

    fun franchiseCounts(sig: String): MutableMap<Int, Int> = state(sig).franchiseCounts
    fun leftover(sig: String): MutableList<ScoredTasteCandidate> = state(sig).leftover
    fun totalFetched(sig: String): Int = state(sig).totalFetched
    fun addFetched(sig: String, delta: Int) { state(sig).totalFetched += delta }
    fun shouldHydrateAnchors(sig: String): Boolean {
        val st = state(sig)
        if (st.anchorsHydrated) return false
        st.anchorsHydrated = true
        return true
    }

    private fun state(sig: String): State {
        if (states.size > 8 && !states.containsKey(sig)) {
            states.clear()
        }
        return states.getOrPut(sig) { State() }
    }
}

private fun normTagKey(raw: String): String = raw.trim().lowercase()
private fun comboPairKey(a: String, b: String): String = if (a < b) "$a||$b" else "$b||$a"

internal fun ratingToPreferenceDelta(rawRating5: Double): Double {
    if (rawRating5 <= 0.0) return 0.0
    val stars = rawRating5.coerceIn(0.5, 5.0)
    return if (stars >= 3.0) {
        0.2 + ((stars - 3.0) / 2.0).pow(0.92) * 4.3
    } else {
        0.2 - ((3.0 - stars) / 2.5).pow(1.05) * 4.4
    }
}

internal fun computeRecencyWeight(timestampMs: Long?, nowMs: Long = System.currentTimeMillis()): Double {
    if (timestampMs == null || timestampMs <= 0L) return 1.0
    val ageDays = max(0.0, (nowMs - timestampMs).toDouble() / 86_400_000.0)
    val decay = exp(-ageDays / TasteEngineConfig.RECENCY_HALF_LIFE_DAYS)
    return TasteEngineConfig.RECENCY_MIN_WEIGHT +
        (TasteEngineConfig.RECENCY_MAX_WEIGHT - TasteEngineConfig.RECENCY_MIN_WEIGHT) * decay
}

internal fun evaluateAnimeQuality(meta: CachedAniListMeta): TasteQualityEvaluation {
    val rawScore = if (meta.averageScore > 0) meta.averageScore else meta.meanScore
    val hasExactVotes = meta.votes > 0
    val effectiveVotes = if (hasExactVotes) {
        meta.votes.toDouble()
    } else if (meta.popularity > 0) {
        min(2500.0, meta.popularity * 0.12)
    } else {
        0.0
    }
    val c = TasteEngineConfig.BAYESIAN_PRIOR_MEAN
    val m = TasteEngineConfig.BAYESIAN_MIN_VOTES
    if (rawScore <= 0) {
        return TasteQualityEvaluation(
            animeQuality = c * 0.96,
            dataConfidence = if (hasExactVotes) 15 else 8,
            rawScore = 0,
            effectiveVotes = 0
        )
    }
    val bayesian = (effectiveVotes / (effectiveVotes + m)) * rawScore + (m / (effectiveVotes + m)) * c
    val voteConf = if (effectiveVotes > 0.0) {
        ((log10(effectiveVotes + 1.0) / log10(25000.0)) * 100.0).coerceIn(12.0, 100.0)
    } else {
        12.0
    }
    val dataConf = (if (hasExactVotes) voteConf else voteConf * 0.68).roundToInt().coerceIn(5, 100)
    return TasteQualityEvaluation(
        animeQuality = bayesian,
        dataConfidence = dataConf,
        rawScore = rawScore,
        effectiveVotes = effectiveVotes.roundToInt()
    )
}

internal fun resolveTasteFranchiseKey(animeId: Int, relationIds: List<Int>, explicitFranchiseId: Int? = null, explicitParentId: Int? = null): Int {
    val candidates = ArrayList<Int>(relationIds.size + 3)
    if (animeId > 0) candidates.add(animeId)
    if (explicitFranchiseId != null && explicitFranchiseId > 0) candidates.add(explicitFranchiseId)
    if (explicitParentId != null && explicitParentId > 0) candidates.add(explicitParentId)
    relationIds.forEach { if (it > 0) candidates.add(it) }
    return candidates.minOrNull() ?: animeId
}

private fun tagJaccard(a: Set<String>, b: Set<String>): Double {
    if (a.isEmpty() || b.isEmpty()) return 0.0
    var inter = 0
    for (k in a) if (k in b) inter += 1
    val union = a.size + b.size - inter
    return if (union > 0) inter.toDouble() / union.toDouble() else 0.0
}

private fun buildTagIdf(corpus: List<CachedAniListMeta>): Pair<Map<String, Double>, Int> {
    val df = HashMap<String, Int>()
    var n = 0
    for (m in corpus) {
        if (m.tags.isEmpty()) continue
        n += 1
        val seen = HashSet<String>()
        for (t in m.tags) {
            val k = normTagKey(t.name)
            if (k.isNotEmpty() && seen.add(k)) {
                df[k] = (df[k] ?: 0) + 1
            }
        }
    }
    val out = HashMap<String, Double>(df.size)
    for ((k, count) in df) {
        val raw = ln(1.0 + (n + 2.0) / (1.0 + count))
        val damp = GenericTagPriorDamping[k] ?: 1.0
        out[k] = (raw * damp).coerceIn(0.22, 2.8)
    }
    return out to n
}

private fun getTagIdf(tagKey: String, idfMap: Map<String, Double>, corpusSize: Int): Double {
    idfMap[tagKey]?.let { return it }
    val damp = GenericTagPriorDamping[tagKey] ?: 1.0
    val fallback = ln(1.0 + (max(corpusSize, 12) + 2.0) / 2.0)
    return (fallback * damp).coerceIn(0.28, 2.2)
}

internal fun parseCompactAniListMedia(
    m: JSONObject,
    normalizeGenre: (String) -> String
): CachedAniListMeta? {
    val id = m.optInt("id", 0)
    if (id <= 0) return null

    val prev = TasteMetadataCache.get(id)

    val gArr = m.optJSONArray("genres")
    val genres = LinkedHashSet<String>()
    if (gArr != null) {
        for (i in 0 until gArr.length()) {
            val norm = normalizeGenre(gArr.optString(i))
            if (norm.isNotEmpty()) genres.add(norm)
        }
    }

    val tArr = m.optJSONArray("tags")
    val tags = ArrayList<HiddenTagItem>()
    val seenTag = HashSet<String>()
    if (tArr != null) {
        for (i in 0 until tArr.length()) {
            val t = tArr.optJSONObject(i) ?: continue
            if (t.optBoolean("isMediaSpoiler", false) ||
                t.optBoolean("isGeneralSpoiler", false) ||
                t.optBoolean("isAdult", false)
            ) continue
            val rank = t.optInt("rank", 0)
            if (rank < TasteEngineConfig.MIN_TAG_RANK) continue
            val name = t.optString("name").trim()
            if (name.isEmpty() || AdultBlockedRegex.containsMatchIn(name)) continue
            val tk = normTagKey(name)
            if (!seenTag.add(tk)) continue
            tags.add(HiddenTagItem(name, t.optString("category").trim().take(32), rank.coerceIn(0, 100)))
        }
    }
    tags.sortByDescending { it.rank }
    val trimmedTags = tags.take(TasteEngineConfig.MAX_TAGS_PER_ANIME)

    var votes = 0
    val dist = m.optJSONObject("stats")?.optJSONArray("scoreDistribution")
    if (dist != null) {
        for (i in 0 until dist.length()) {
            val amt = dist.optJSONObject(i)?.optInt("amount", 0) ?: 0
            if (amt > 0) votes += amt
        }
    }

    val relIds = LinkedHashSet<Int>()
    val preIds = LinkedHashSet<Int>()
    val seqIds = LinkedHashSet<Int>()
    val edges = m.optJSONObject("relations")?.optJSONArray("edges")
    if (edges != null) {
        for (i in 0 until edges.length()) {
            val e = edges.optJSONObject(i) ?: continue
            val rt = e.optString("relationType").uppercase()
            val node = e.optJSONObject("node") ?: continue
            if (!node.optString("type").equals("ANIME", true)) continue
            val nid = node.optInt("id", 0)
            if (nid <= 0) continue
            if (rt in TightFranchiseRelations) relIds.add(nid)
            if (rt == "PREQUEL") preIds.add(nid)
            if (rt == "SEQUEL") seqIds.add(nid)
        }
    }

    val recEdges = ArrayList<AnchorRecEdge>()
    val recNodes = m.optJSONObject("recommendations")?.optJSONArray("nodes")
    if (recNodes != null) {
        for (i in 0 until recNodes.length()) {
            val rn = recNodes.optJSONObject(i) ?: continue
            val rid = rn.optJSONObject("mediaRecommendation")?.optInt("id", 0) ?: 0
            val rating = rn.optInt("rating", 0)
            if (rid > 0 && rating >= 0) {
                recEdges.add(AnchorRecEdge(rid, min(200, rating)))
            }
        }
    }

    val titleObj = m.optJSONObject("title")
    val coverObj = m.optJSONObject("coverImage")
    val coverUrl = coverObj?.optString("extraLarge").orEmpty().takeIf { it.startsWith("http") }
        ?: coverObj?.optString("large").orEmpty().takeIf { it.startsWith("http") }
        ?: prev?.coverImage

    val compact = CachedAniListMeta(
        id = id,
        cachedAtMs = System.currentTimeMillis(),
        genres = if (genres.isNotEmpty()) genres.toList() else prev?.genres.orEmpty(),
        tags = if (trimmedTags.isNotEmpty()) trimmedTags else prev?.tags.orEmpty(),
        averageScore = m.optInt("averageScore", 0).takeIf { it > 0 } ?: prev?.averageScore ?: 0,
        meanScore = m.optInt("meanScore", 0).takeIf { it > 0 } ?: prev?.meanScore ?: 0,
        votes = if (votes > 0) votes else prev?.votes ?: 0,
        popularity = m.optInt("popularity", 0).takeIf { it > 0 } ?: prev?.popularity ?: 0,
        favourites = m.optInt("favourites", 0).takeIf { it > 0 } ?: prev?.favourites ?: 0,
        format = m.optString("format").uppercase().ifBlank { prev?.format.orEmpty() },
        status = m.optString("status").uppercase().ifBlank { prev?.status.orEmpty() },
        seasonYear = m.optInt("seasonYear", 0).takeIf { it > 0 } ?: prev?.seasonYear ?: 0,
        episodes = m.optInt("episodes", 0).takeIf { it > 0 } ?: prev?.episodes ?: 0,
        titleEnglish = titleObj?.optString("english").orEmpty().takeIf { it != "null" && it.isNotBlank() } ?: prev?.titleEnglish.orEmpty(),
        titleRomaji = titleObj?.optString("romaji").orEmpty().takeIf { it != "null" && it.isNotBlank() } ?: prev?.titleRomaji.orEmpty(),
        titleNative = titleObj?.optString("native").orEmpty().takeIf { it != "null" && it.isNotBlank() } ?: prev?.titleNative.orEmpty(),
        coverImage = coverUrl,
        relationIds = if (relIds.isNotEmpty()) relIds.take(20) else prev?.relationIds.orEmpty(),
        prequelIds = if (preIds.isNotEmpty()) preIds.take(8) else prev?.prequelIds.orEmpty(),
        sequelIds = if (seqIds.isNotEmpty()) seqIds.take(8) else prev?.sequelIds.orEmpty(),
        recEdges = if (recEdges.isNotEmpty()) recEdges.take(12) else prev?.recEdges.orEmpty(),
        metaHydrated = m.has("tags") || m.optJSONObject("stats")?.has("scoreDistribution") == true || m.optJSONObject("relations")?.has("edges") == true || prev?.metaHydrated == true,
        recsHydrated = m.optJSONObject("recommendations")?.has("nodes") == true || prev?.recsHydrated == true
    )
    TasteMetadataCache.put(compact)
    return compact
}

internal fun buildAniListMediaFields(includeRecs: Boolean): String =
    "id type format status seasonYear episodes averageScore meanScore popularity favourites " +
        "title{english romaji native} coverImage{extraLarge large} genres " +
        "tags{name category rank isMediaSpoiler isGeneralSpoiler isAdult} " +
        "stats{scoreDistribution{score amount}} " +
        "relations{edges{relationType node{id type format}}}" +
        if (includeRecs) " recommendations(sort:[RATING_DESC],page:1,perPage:10){nodes{rating mediaRecommendation{id}}}" else ""

internal suspend fun hydrateTasteMetadataBatch(
    ids: List<Int>,
    includeRecs: Boolean,
    normalizeGenre: (String) -> String
): Boolean = withContext(Dispatchers.IO) {
    val missing = ids.asSequence()
        .filter { it > 0 }
        .distinct()
        .filter { id ->
            val m = TasteMetadataCache.get(id)
            if (m == null || !m.metaHydrated) {
                id !in TasteMetadataCache.attemptedMetaIds
            } else if (includeRecs && !m.recsHydrated) {
                id !in TasteMetadataCache.attemptedRecIds
            } else {
                false
            }
        }
        .take(50)
        .toList()
    if (missing.isEmpty()) return@withContext false

    try {
        val conn = (URL("https://graphql.anilist.co").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 9000
            readTimeout = 9000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
        }
        val payload = JSONObject().apply {
            put(
                "query",
                "query(\$ids:[Int]){Page(perPage:50){media(id_in:\$ids,type:ANIME){${buildAniListMediaFields(includeRecs)}}}}"
            )
            put("variables", JSONObject().apply { put("ids", JSONArray(missing)) })
        }
        OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
        val code = conn.responseCode
        if (code !in 200..299) {
            conn.disconnect()
            return@withContext false
        }
        val body = conn.inputStream.bufferedReader().use { it.readText() }
        conn.disconnect()
        missing.forEach {
            TasteMetadataCache.attemptedMetaIds.add(it)
            if (includeRecs) TasteMetadataCache.attemptedRecIds.add(it)
        }
        val arr = JSONObject(body).optJSONObject("data")?.optJSONObject("Page")?.optJSONArray("media")
            ?: return@withContext false
        var changed = false
        for (i in 0 until arr.length()) {
            val m = arr.optJSONObject(i) ?: continue
            if (parseCompactAniListMedia(m, normalizeGenre) != null) changed = true
        }
        changed
    } catch (_: Exception) {
        false
    }
}

internal class RawTasteSignal(
    val animeId: Int,
    var isCompleted: Boolean = false,
    var isWatching: Boolean = false,
    var isDropped: Boolean = false,
    var isOnHold: Boolean = false,
    var isFavorite: Boolean = false,
    var hasReviewNote: Boolean = false,
    var rating5: Double? = null,
    var updatedAtMs: Long? = null,
    var displayTitle: String = "",
    val genres: LinkedHashSet<String> = LinkedHashSet()
)

internal fun buildExtendedTasteContext(merged: Collection<RawTasteSignal>): ExtendedTasteContext {
    val corpus = ArrayList<CachedAniListMeta>(merged.size + 180)
    merged.forEach { entry ->
        TasteMetadataCache.get(entry.animeId)?.let { corpus.add(it) }
    }
    corpus.addAll(TasteMetadataCache.snapshotValues().take(200))
    val (idfMap, corpusSize) = buildTagIdf(corpus)

    data class GStat(var pos: Double = 0.0, var neg: Double = 0.0, var posCount: Int = 0, var negCount: Int = 0, var bestRef: String = "", var bestStr: Double = -1.0)
    data class TStat(val name: String, val cat: String, var pos: Double = 0.0, var neg: Double = 0.0, var posCount: Int = 0, var negCount: Int = 0, val idf: Double)
    data class PairStat(val a: String, val b: String, var score: Double = 0.0, var count: Int = 0)

    val gStats = HashMap<String, GStat>()
    val tStats = HashMap<String, TStat>()
    val gCombos = HashMap<String, PairStat>()
    val tPairs = HashMap<String, PairStat>()
    val gtCombos = HashMap<String, PairStat>()
    val anchors = ArrayList<TasteAnchor>()
    val anchorRecs = HashMap<Int, AnchorRecSignal>()
    val completedIds = HashSet<Int>()
    val allLibraryIds = HashSet<Int>()
    val missingMeta = LinkedHashSet<Int>()
    var ratedCount = 0
    var favCount = 0
    val ratingsList = ArrayList<Double>()
    var behavioralCount = 0

    for (entry in merged) {
        if (entry.animeId > 0) allLibraryIds.add(entry.animeId)
        if (entry.isCompleted && entry.animeId > 0) completedIds.add(entry.animeId)
        val meta = if (entry.animeId > 0) TasteMetadataCache.get(entry.animeId) else null
        if (entry.animeId > 0 && (meta == null || !meta.metaHydrated)) {
            missingMeta.add(entry.animeId)
        }

        val isRated = entry.rating5 != null
        val hasSignal = entry.isCompleted || entry.isWatching || entry.isDropped || isRated || entry.isFavorite || entry.hasReviewNote
        if (!hasSignal) continue
        behavioralCount += 1

        val rw = computeRecencyWeight(entry.updatedAtMs)
        var rawDelta = 0.0
        entry.rating5?.let { r5 ->
            rawDelta += ratingToPreferenceDelta(r5)
            ratedCount += 1
            ratingsList.add(r5)
        }
        if (entry.isFavorite) {
            rawDelta += 3.0
            favCount += 1
        }
        when {
            entry.isCompleted -> rawDelta += if (isRated || entry.isFavorite) 0.35 else 0.65
            entry.isWatching -> rawDelta += if (isRated || entry.isFavorite) 0.25 else 0.48
            entry.isDropped -> rawDelta += if (isRated) -0.4 else -0.75
            entry.hasReviewNote && !isRated -> rawDelta += 0.55
        }

        val delta = rawDelta.coerceIn(-4.6, 5.2) * rw
        val isPositive = delta > 0.15
        val isStrongPos = delta >= 2.1 || entry.isFavorite || (entry.rating5 != null && entry.rating5!! >= 4.0)
        val genres = if (entry.genres.isNotEmpty()) entry.genres.toList() else meta?.genres.orEmpty()
        val tags = meta?.tags.orEmpty()

        val refStrength = (entry.rating5?.times(3.6) ?: 0.0) +
            (if (entry.isFavorite) 8.5 else 0.0) +
            (if (entry.isCompleted) 2.5 else if (entry.isWatching) 1.5 else 0.0)

        for (g in genres) {
            val st = gStats.getOrPut(g) { GStat() }
            if (delta >= 0.0) { st.pos += delta; st.posCount += 1 } else { st.neg += -delta; st.negCount += 1 }
            if (!entry.isDropped && entry.displayTitle.isNotEmpty() && refStrength > st.bestStr) {
                st.bestStr = refStrength
                st.bestRef = entry.displayTitle
            }
        }

        val weightedTags = ArrayList<Pair<String, Double>>(tags.size)
        for (t in tags) {
            val tk = normTagKey(t.name)
            if (tk.isEmpty()) continue
            val idf = getTagIdf(tk, idfMap, corpusSize)
            val w = idf * (t.rank / 100.0).coerceIn(0.4, 1.0)
            weightedTags.add(tk to w)
            val ts = tStats.getOrPut(tk) { TStat(t.name, t.category, idf = idf) }
            if (delta >= 0.0) { ts.pos += delta * w; ts.posCount += 1 } else { ts.neg += -delta * w; ts.negCount += 1 }
        }

        if (isPositive && genres.size >= 2) {
            val sortedG = genres.distinct().sorted().take(5)
            for (i in sortedG.indices) {
                for (j in i + 1 until sortedG.size) {
                    val k = comboPairKey(sortedG[i], sortedG[j])
                    val p = gCombos.getOrPut(k) { PairStat(sortedG[i], sortedG[j]) }
                    p.score += delta
                    p.count += 1
                }
            }
        }

        if (isPositive && weightedTags.isNotEmpty()) {
            val topT = weightedTags.sortedByDescending { it.second }.take(6)
            for (i in topT.indices) {
                for (j in i + 1 until topT.size) {
                    val k = comboPairKey(topT[i].first, topT[j].first)
                    val p = tPairs.getOrPut(k) { PairStat(topT[i].first, topT[j].first) }
                    p.score += delta * min(topT[i].second, topT[j].second)
                    p.count += 1
                }
            }
            for (g in genres.take(3)) {
                for (t in topT.take(4)) {
                    val k = "$g::${t.first}"
                    val p = gtCombos.getOrPut(k) { PairStat(g, t.first) }
                    p.score += delta * t.second
                    p.count += 1
                }
            }
        }

        if (isStrongPos && entry.animeId > 0) {
            val topTagSet = weightedTags.sortedByDescending { it.second }.take(10).map { it.first }.toSet()
            anchors.add(
                TasteAnchor(
                    id = entry.animeId,
                    title = entry.displayTitle.ifBlank { meta?.titleEnglish ?: meta?.titleRomaji.orEmpty() },
                    strength = refStrength * rw,
                    genres = genres,
                    tagKeys = topTagSet,
                    isFavorite = entry.isFavorite
                )
            )
            meta?.recEdges?.forEach { edge ->
                val sig = anchorRecs.getOrPut(edge.id) { AnchorRecSignal() }
                sig.score += (1.0 + log10(max(1, edge.rating) + 1.0) * 0.45) * (if (entry.isFavorite) 1.2 else 1.0)
                sig.count += 1
                if (entry.displayTitle.isNotEmpty() && sig.refs.size < 2 && entry.displayTitle !in sig.refs) {
                    sig.refs.add(entry.displayTitle)
                }
            }
        }
    }

    val genreNet = HashMap<String, Double>()
    val genreRefs = HashMap<String, String>()
    for ((g, st) in gStats) {
        val damp = if (st.negCount == 1 && st.posCount >= 1) 0.45 else if (st.negCount == 1) 0.65 else 1.0
        genreNet[g] = st.pos - st.neg * damp
        if (st.bestRef.isNotEmpty()) genreRefs[g] = st.bestRef
    }

    val posTags = ArrayList<HiddenTagPreference>()
    val negTags = HashMap<String, Double>()
    for ((tk, ts) in tStats) {
        val damp = if (ts.negCount == 1 && ts.posCount >= 1) 0.4 else if (ts.negCount == 1) 0.6 else 1.0
        val net = ts.pos - ts.neg * damp
        if (net > 0.25 && ts.posCount >= 1) {
            val recBoost = if (ts.posCount >= 3) 1.25 else if (ts.posCount == 2) 1.12 else 0.85
            posTags.add(HiddenTagPreference(tk, ts.name, ts.cat, net * recBoost, ts.posCount, ts.idf))
        } else if (net < -0.9 && ts.negCount >= 2) {
            negTags[tk] = min(2.5, -net * 0.45)
        }
    }
    posTags.sortByDescending { it.weight }
    val topTags = posTags.take(TasteEngineConfig.MAX_TOP_HIDDEN_TAGS)

    val topGCombos = gCombos.entries
        .map { (k, p) -> GenreComboPreference(k, p.a, p.b, p.count, p.score * if (p.count >= 2) 1.25 else 0.8) }
        .filter { it.weight > 0.4 }
        .sortedByDescending { it.weight }
        .take(TasteEngineConfig.MAX_GENRE_COMBOS)

    val topTPairs = tPairs.entries
        .map { (k, p) -> k to (p.score * if (p.count >= 2) 1.3 else 0.7) }
        .filter { it.second > 0.35 }
        .sortedByDescending { it.second }
        .take(TasteEngineConfig.MAX_TAG_PAIRS)
        .toMap()

    val topGTCombos = gtCombos.entries
        .map { (k, p) -> k to (p.score * if (p.count >= 2) 1.28 else 0.75) }
        .filter { it.second > 0.4 }
        .sortedByDescending { it.second }
        .take(TasteEngineConfig.MAX_GENRE_TAG_COMBOS)
        .toMap()

    val positiveGenreCount = genreNet.values.count { it > 0.05 }
    val consistency = if (ratingsList.size >= 3) {
        val mean = ratingsList.average()
        val variance = ratingsList.sumOf { (it - mean) * (it - mean) } / ratingsList.size
        (0.45 + min(0.55, sqrt(variance) * 0.45)).coerceIn(0.45, 1.0)
    } else 0.5
    val volume = ((ratedCount * 0.9 + favCount * 1.1 + behavioralCount * 0.18) / 14.0).coerceIn(0.0, 1.0)
    val diversity = (positiveGenreCount / 6.0).coerceIn(0.0, 1.0)
    val confidence = (volume * 0.62 + diversity * 0.2 + consistency * 0.18).coerceIn(0.12, 1.0)

    return ExtendedTasteContext(
        genreNetScores = genreNet,
        genreBestRefTitles = genreRefs,
        topHiddenTags = topTags,
        hiddenTagWeights = topTags.associate { it.key to it.weight },
        negativeTagWeights = negTags,
        maxTagWeight = topTags.firstOrNull()?.weight ?: 1.0,
        topGenreCombos = topGCombos,
        genreComboMap = topGCombos.associateBy { it.key },
        tagPairWeights = topTPairs,
        genreTagWeights = topGTCombos,
        anchors = anchors.sortedByDescending { it.strength }.take(TasteEngineConfig.MAX_ANCHOR_ANIME),
        anchorRecMap = anchorRecs,
        completedIds = completedIds,
        allLibraryIds = allLibraryIds,
        missingMetaIds = missingMeta.toList(),
        confidence = confidence,
        ratedCount = ratedCount,
        favoriteCount = favCount,
        behavioralCount = behavioralCount
    )
}

internal fun scoreCandidateAgainstExtendedTaste(
    meta: CachedAniListMeta,
    taste: ComputedAnimeTaste,
    stage: Int,
    baseWeights: TasteScoringWeights = TasteScoringWeights()
): ScoredTasteCandidate? {
    val ext = taste.extendedContext ?: return null
    val valLookup = taste.genres.associate { it.name to it.value }
    val colorLookup = taste.genres.associate { it.name to it.color }

    val c = ext.confidence.coerceIn(0.1, 1.0)
    val shift = (1.0 - c) * 14.0
    val wPersonal = max(16.0, baseWeights.personalTaste - shift * 0.45)
    val wTags = max(8.0, baseWeights.hiddenTags - shift * 0.35)
    val wSimilar = max(6.0, baseWeights.similarAnime - shift * 0.2)
    val wCombo = max(5.0, baseWeights.genreCombos - shift * 0.15)
    val wQuality = baseWeights.quality + shift * 0.72
    val wConf = baseWeights.ratingConfidence + shift * 0.23
    val wDisc = baseWeights.discovery + shift * 0.2

    val qual = evaluateAnimeQuality(meta)

    // 1. Personal main genre compatibility
    var gSum = 0.0
    val matchedGenres = ArrayList<Pair<String, Int>>()
    for (g in meta.genres) {
        val v = valLookup[g] ?: 0
        if (v > 0) {
            gSum += v
            matchedGenres.add(g to v)
        }
    }
    matchedGenres.sortByDescending { it.second }
    val isUnfamiliar = matchedGenres.isEmpty()
    val genreRatio = if (!isUnfamiliar) {
        (((gSum / matchedGenres.size) / 96.0) * 0.72 + (min(matchedGenres.size, 3) / 3.0) * 0.28).coerceIn(0.0, 1.0)
    } else 0.12

    // 2. Hidden tags + pairs + genre×tag combos
    var tSum = 0.0
    var tCount = 0
    var tNeg = 0.0
    val matchedTagKeys = ArrayList<String>()
    val allTagKeys = HashSet<String>(meta.tags.size)
    for (t in meta.tags) {
        val tk = normTagKey(t.name)
        allTagKeys.add(tk)
        val rn = (t.rank / 100.0).coerceIn(0.4, 1.0)
        val pw = ext.hiddenTagWeights[tk] ?: 0.0
        if (pw > 0.0) {
            tSum += (pw / max(ext.maxTagWeight, 1.0)) * rn
            tCount += 1
            matchedTagKeys.add(tk)
        }
        val nw = ext.negativeTagWeights[tk] ?: 0.0
        if (nw > 0.0) tNeg += nw * rn * 0.18
    }
    var pairHits = 0
    for (i in 0 until min(matchedTagKeys.size, 6)) {
        for (j in i + 1 until min(matchedTagKeys.size, 6)) {
            if (ext.tagPairWeights.containsKey(comboPairKey(matchedTagKeys[i], matchedTagKeys[j]))) pairHits += 1
        }
    }
    var gtHits = 0
    for (g in meta.genres.take(3)) {
        for (tk in matchedTagKeys.take(5)) {
            if (ext.genreTagWeights.containsKey("$g::$tk")) gtHits += 1
        }
    }
    val tagBase = if (tCount > 0) (tSum / min(3.0, max(1.2, tCount * 0.55))).coerceIn(0.0, 1.0) else 0.0
    val hiddenTagRatio = (tagBase + min(0.25, pairHits * 0.08 + gtHits * 0.05) - tNeg).coerceIn(0.0, 1.0)

    // 3. Genre combinations
    val matchedCombos = ArrayList<GenreComboPreference>()
    if (meta.genres.size >= 2 && ext.genreComboMap.isNotEmpty()) {
        val sortedG = meta.genres.sorted()
        for (i in sortedG.indices) {
            for (j in i + 1 until sortedG.size) {
                ext.genreComboMap[comboPairKey(sortedG[i], sortedG[j])]?.let { matchedCombos.add(it) }
            }
        }
        matchedCombos.sortByDescending { it.weight }
    }
    val topComboW = ext.topGenreCombos.firstOrNull()?.weight ?: 1.0
    val comboRatio = if (matchedCombos.isNotEmpty()) {
        ((matchedCombos[0].weight / max(topComboW, 1.0)) * 0.72 + min(matchedCombos.size - 1, 2) * 0.14).coerceIn(0.0, 1.0)
    } else 0.0

    // 4. Similar anime intelligence
    val recHit = ext.anchorRecMap[meta.id]
    var bestSim = 0.0
    var bestRef = ""
    var multiHits = 0
    for (anchor in ext.anchors) {
        if (anchor.id == meta.id) continue
        val tJ = tagJaccard(allTagKeys, anchor.tagKeys)
        val gInter = meta.genres.count { it in anchor.genres }
        val gUnion = (meta.genres + anchor.genres).toSet().size.coerceAtLeast(1)
        val sim = tJ * 0.68 + (gInter.toDouble() / gUnion) * 0.32
        if (sim >= 0.28) multiHits += 1
        if (sim > bestSim) {
            bestSim = sim
            bestRef = anchor.title
        }
    }
    val recNorm = if (recHit != null) {
        (0.45 + min(0.4, (recHit.count - 1) * 0.18) + min(0.15, recHit.score * 0.04)).coerceIn(0.0, 1.0)
    } else 0.0
    val similarRatio = (max(recNorm, bestSim * 1.15) + min(0.16, max(0, multiHits - 1) * 0.06)).coerceIn(0.0, 1.0)
    if (recHit?.refs?.isNotEmpty() == true) bestRef = recHit.refs[0]

    // 5. Quality, 6. Confidence, 7. Discovery
    val qualityRatio = ((qual.animeQuality - 50.0) / 44.0).coerceIn(0.0, 1.0)
    val confRatio = (qual.dataConfidence / 100.0).coerceIn(0.05, 1.0)
    val wellRatedDisc = qual.animeQuality >= 76.0 && (isUnfamiliar || (stage == 3 && tCount >= 1))
    val hiddenGem = qual.animeQuality >= 78.0 && qual.effectiveVotes in 1..8999
    val discRatio = when {
        wellRatedDisc -> if (hiddenGem) 1.0 else 0.78
        hiddenGem && (genreRatio > 0.35 || hiddenTagRatio > 0.3) -> 0.62
        matchedGenres.size == 1 && tCount >= 2 && qual.animeQuality >= 74.0 -> 0.55
        else -> 0.15
    }

    var totalScore = genreRatio * wPersonal + hiddenTagRatio * wTags + similarRatio * wSimilar +
        comboRatio * wCombo + qualityRatio * wQuality + confRatio * wConf + discRatio * wDisc

    if (qual.rawScore in 1..57 && qual.dataConfidence >= 40) totalScore *= 0.68
    else if (qual.rawScore in 1..63 && qual.dataConfidence >= 55) totalScore *= 0.84

    val personalCompat = ((genreRatio * 0.44 + hiddenTagRatio * 0.3 + similarRatio * 0.16 + comboRatio * 0.1) * 100.0)
        .roundToInt().coerceIn(0, 100)
    val matchPct = (56.0 + totalScore * 0.44).roundToInt().coerceIn(60, 98)

    val g1 = matchedGenres.getOrNull(0)?.first.orEmpty()
    val g2 = matchedGenres.getOrNull(1)?.first.orEmpty()
    val (wBefore, wEmph, wAfter) = when {
        isUnfamiliar && qual.animeQuality >= 74.0 ->
            Triple("A highly rated discovery ", "outside your usual genres", ".")
        matchedCombos.isNotEmpty() ->
            Triple("Matches your preferred ", "${matchedCombos[0].a} + ${matchedCombos[0].b}", " combination.")
        similarRatio >= 0.42 && bestRef.isNotEmpty() ->
            Triple("Similar themes to your highly rated ", bestRef, ".")
        g1.isNotEmpty() && g2.isNotEmpty() ->
            Triple("Pairs ", "$g1 & $g2", " to match your taste profile.")
        g1.isNotEmpty() && tCount >= 1 ->
            Triple("Matches your preferred ", g1, " themes.")
        g1.isNotEmpty() ->
            Triple("Aligned with your interest in ", g1, ".")
        else ->
            Triple("A well-rated pick chosen for ", "quality and variety", ".")
    }

    val tags = meta.genres
        .sortedByDescending { valLookup[it] ?: 0 }
        .take(2)
        .map { name -> TasteRecommendationTag(name, colorLookup[name] ?: ColorFallbackGold) }

    val displayTitle = meta.titleEnglish.ifBlank { meta.titleRomaji.ifBlank { meta.titleNative.ifBlank { "Untitled" } } }
    val sortKey = totalScore * 100.0 + qual.animeQuality * 0.5 + matchedGenres.size * 10.0

    return ScoredTasteCandidate(
        meta = meta,
        genres = meta.genres,
        tagKeys = allTagKeys,
        franchiseKey = resolveTasteFranchiseKey(meta.id, meta.relationIds),
        primaryGenre = g1.ifBlank { meta.genres.firstOrNull().orEmpty() },
        isDiscovery = stage == 3 || isUnfamiliar,
        sortKey = sortKey,
        item = TasteRecommendationItem(
            anilistId = meta.id,
            title = displayTitle,
            year = if (meta.seasonYear > 0) meta.seasonYear.toString() else "—",
            eps = if (meta.episodes > 0) "${meta.episodes} eps" else "Series",
            match = matchPct,
            coverImage = meta.coverImage,
            tags = tags,
            whyBefore = wBefore,
            whyEmphasis = wEmph,
            whyAfter = wAfter
        ),
        metrics = TasteCandidateMetrics(
            personalTasteCompatibility = personalCompat,
            animeQuality = qual.animeQuality.roundToInt(),
            dataConfidence = qual.dataConfidence,
            totalScore = totalScore,
            stage = stage
        )
    )
}

private val ColorFallbackGold = androidx.compose.ui.graphics.Color(0xFFD4B98C)

internal fun shouldExcludeCandidate(
    meta: CachedAniListMeta,
    taste: ComputedAnimeTaste,
    seenIds: Set<Int>
): Boolean {
    if (meta.id <= 0 || meta.id in seenIds) return true
    val ext = taste.extendedContext
    if (meta.id in taste.excludedIds || (ext != null && meta.id in ext.allLibraryIds)) return true
    if (meta.genres.any { AdultBlockedRegex.containsMatchIn(it) }) return true
    if (meta.tags.any { AdultBlockedRegex.containsMatchIn(it.name) }) return true
    val tKeys = listOf(meta.titleEnglish, meta.titleRomaji, meta.titleNative)
        .map { it.lowercase().replace(Regex("['’`\":!?,\\.\\-()\\[\\]]+"), " ").replace(Regex("\\s+"), " ").trim() }
        .filter { it.isNotEmpty() }
    if (tKeys.any { it in taste.excludedTitles }) return true
    if (meta.format in setOf("MUSIC", "PV", "CM")) return true
    // Sequel predecessor gate
    if (meta.prequelIds.isNotEmpty() && ext != null && meta.prequelIds.none { it in ext.completedIds }) {
        return true
    }
    if ((meta.format == "SPECIAL" || meta.format == "OVA") && ext != null &&
        meta.relationIds.any { it in ext.allLibraryIds }
    ) return true
    return false
}

internal fun selectDiverseTastePage(
    candidates: List<ScoredTasteCandidate>,
    targetCount: Int,
    sessionFranchiseCounts: MutableMap<Int, Int>
): Pair<List<ScoredTasteCandidate>, List<ScoredTasteCandidate>> {
    val remaining = candidates.sortedByDescending { it.sortKey }.toMutableList()
    val selected = ArrayList<ScoredTasteCandidate>(targetCount)
    val pageFranCounts = HashMap<Int, Int>()
    val pageGenreCounts = HashMap<String, Int>()
    val maxGenre = max(2, kotlin.math.ceil(targetCount * TasteEngineConfig.MAX_GENRE_SHARE_PER_PAGE).toInt())
    val targetDisc = min(2, max(1, targetCount / 6))
    var discPicked = 0

    while (selected.size < targetCount && remaining.isNotEmpty()) {
        var bestIdx = -1
        val wantDisc = selected.size >= 4 && discPicked < targetDisc
        for (i in remaining.indices) {
            val c = remaining[i]
            if ((pageFranCounts[c.franchiseKey] ?: 0) >= TasteEngineConfig.MAX_PER_FRANCHISE_PER_PAGE) continue
            if ((sessionFranchiseCounts[c.franchiseKey] ?: 0) >= TasteEngineConfig.MAX_PER_FRANCHISE_PER_SESSION) continue
            if (wantDisc && !c.isDiscovery) continue
            if (c.primaryGenre.isNotEmpty() && (pageGenreCounts[c.primaryGenre] ?: 0) >= maxGenre) continue
            val prev = selected.lastOrNull()
            if (prev != null && tagJaccard(c.tagKeys, prev.tagKeys) >= TasteEngineConfig.NEAR_DUPLICATE_JACCARD) continue
            bestIdx = i
            break
        }
        if (bestIdx == -1) {
            bestIdx = remaining.indexOfFirst {
                (pageFranCounts[it.franchiseKey] ?: 0) < TasteEngineConfig.MAX_PER_FRANCHISE_PER_PAGE
            }
        }
        if (bestIdx == -1) break
        val picked = remaining.removeAt(bestIdx)
        selected.add(picked)
        pageFranCounts[picked.franchiseKey] = (pageFranCounts[picked.franchiseKey] ?: 0) + 1
        sessionFranchiseCounts[picked.franchiseKey] = (sessionFranchiseCounts[picked.franchiseKey] ?: 0) + 1
        if (picked.primaryGenre.isNotEmpty()) {
            pageGenreCounts[picked.primaryGenre] = (pageGenreCounts[picked.primaryGenre] ?: 0) + 1
        }
        if (picked.isDiscovery) discPicked += 1
    }
    return selected to remaining
}
