package com.example.service

import com.example.config.AppConfig
import com.example.model.AuthSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.Locale
import java.util.concurrent.TimeUnit

data class YukiBulkRequestItem(
    val raw: String,
    val title: String,
    val animeId: Int? = null,
    val status: String = "plan_to_watch"
)

data class YukiBulkParsedList(
    val items: List<YukiBulkRequestItem>,
    val defaultStatus: String,
    val inputDuplicateCount: Int
)

data class YukiBulkDiscoverSpec(
    val count: Int,
    val inferredCount: Boolean,
    val cappedFrom: Int,
    val defaultStatus: String,
    val sort: String,
    val genre: String?,
    val format: String?,
    val seasonYear: Int?,
    val label: String
)

data class YukiBulkMedia(
    val animeId: Int,
    val displayTitle: String,
    val titleEnglish: String?,
    val titleRomaji: String?,
    val titleNative: String?,
    val coverImage: String,
    val bannerImage: String?,
    val format: String,
    val status: String,
    val episodes: Int?,
    val averageScore: Int?,
    val genres: List<String>,
    val releaseYear: Int?
)

data class YukiBulkProgress(
    val phase: String,
    val processed: Int,
    val total: Int,
    val added: Int,
    val alreadyExisted: Int,
    val notFound: Int,
    val failed: Int,
    val pendingVerification: Int,
    val note: String = "",
    val dbWarning: String = "",
    val failedSummary: List<String> = emptyList(),
    val notFoundTitles: List<String> = emptyList()
)

object YukiBulkAnimeImporter {
    const val BATCH_SIZE = 25
    const val DISCOVER_MAX = 500
    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    private const val ANILIST_URL = "https://graphql.anilist.co"

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(35, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .build()
    }

    private val GENRE_MAP = listOf(
        "slice of life" to "Slice of Life",
        "mahou shoujo" to "Mahou Shoujo",
        "magical girl" to "Mahou Shoujo",
        "sci-fi" to "Sci-Fi",
        "scifi" to "Sci-Fi",
        "science fiction" to "Sci-Fi",
        "action" to "Action",
        "adventure" to "Adventure",
        "comedy" to "Comedy",
        "drama" to "Drama",
        "fantasy" to "Fantasy",
        "horror" to "Horror",
        "mecha" to "Mecha",
        "music" to "Music",
        "mystery" to "Mystery",
        "psychological" to "Psychological",
        "romance" to "Romance",
        "sports" to "Sports",
        "supernatural" to "Supernatural",
        "thriller" to "Thriller"
    )

    private fun extractStatus(text: String): String? {
        val l = text.lowercase(Locale.US)
        return when {
            Regex("\\b(?:plan(?:ned)?\\s+to\\s+watch|ptw|watchlist|watch\\s+later|to\\s+watch)\\b").containsMatchIn(l) -> "plan_to_watch"
            Regex("\\b(?:completed|finished|watched|done)\\b").containsMatchIn(l) -> "completed"
            Regex("\\b(?:watching|currently\\s+watching)\\b").containsMatchIn(l) -> "watching"
            Regex("\\b(?:on[\\s-]*hold|paused)\\b").containsMatchIn(l) -> "on_hold"
            Regex("\\b(?:dropped)\\b").containsMatchIn(l) -> "dropped"
            else -> null
        }
    }

    fun parseBulkListRequest(rawText: String): YukiBulkParsedList? {
        val text = rawText.trim()
        if (text.isEmpty() || text.length > 20000) return null
        if (Regex("\\b(?:how\\s+do\\s+i|how\\s+to|why\\s+can'?t|why\\s+cannot|cannot\\s+add|can'?t\\s+add|don'?t\\s+add|do\\s+not\\s+add|remove|delete|clear\\s+my)\\b", RegexOption.IGNORE_CASE).containsMatchIn(text)) {
            return null
        }
        val hasAddVerb = Regex("\\b(?:bulk[\\s-]*add|mass[\\s-]*add|add|import|save|insert|put)\\b", RegexOption.IGNORE_CASE).containsMatchIn(text)
        if (!hasAddVerb) return null

        val rawLines = text.split('\n').map { it.trim() }.filter { it.isNotEmpty() }
        val commandHead = rawLines.firstOrNull().orEmpty()
        val defaultStatus = extractStatus(commandHead) ?: "plan_to_watch"

        val candidates = mutableListOf<String>()
        rawLines.forEachIndexed { idx, line ->
            var content = line
            if (idx == 0 && Regex("^(?:please\\s+)?(?:bulk[\\s-]*add|mass[\\s-]*add|add|import|save|insert|put)\\b", RegexOption.IGNORE_CASE).containsMatchIn(content)) {
                val colonIdx = content.indexOf(':')
                content = if (colonIdx >= 0 && colonIdx < content.length - 1) {
                    content.substring(colonIdx + 1).trim()
                } else if (rawLines.size > 1) {
                    return@forEachIndexed
                } else {
                    content.replace(Regex("^(?:please\\s+)?(?:bulk[\\s-]*add|mass[\\s-]*add|add|import|save|insert|put)\\s+(?:these|the\\s+following|my)?\\s*(?:anime|animes|shows?|list)?\\s*:?\\s*", RegexOption.IGNORE_CASE), "").trim()
                }
            }
            if (content.isEmpty()) return@forEachIndexed
            val parts = when {
                Regex(";\\s+").containsMatchIn(content) || content.count { it == ';' } >= 2 -> content.split(';')
                content.contains(',') -> content.split(',')
                else -> listOf(content)
            }
            parts.forEach { p ->
                var t = p.trim()
                t = t.replace(Regex("^(?:\\d+[.)]|[-*•])\\s*"), "")
                    .replace(Regex("\\s+(?:to|in|into|as)\\s+(?:my\\s+)?(?:plan(?:ned)?\\s+to\\s+watch|ptw|watchlist|completed|watching|on[\\s-]*hold|dropped|library).*$", RegexOption.IGNORE_CASE), "")
                    .trim()
                if (t.length in 2..140 && !Regex("^(?:to|in|into|my|library|list|anime|animes|please|thanks)$", RegexOption.IGNORE_CASE).matches(t)) {
                    candidates.add(t)
                }
            }
        }

        if (candidates.size < 2) return null
        val seen = mutableSetOf<String>()
        val items = mutableListOf<YukiBulkRequestItem>()
        var dups = 0
        for (title in candidates) {
            val key = title.lowercase(Locale.US)
            if (!seen.add(key)) {
                dups++
                continue
            }
            items.add(YukiBulkRequestItem(raw = title, title = title, status = defaultStatus))
        }
        return if (items.size >= 2) YukiBulkParsedList(items, defaultStatus, dups) else null
    }

    fun parseBulkDiscoverRequest(rawText: String): YukiBulkDiscoverSpec? {
        val text = rawText.trim()
        if (text.isEmpty() || text.length > 220) return null
        if (Regex("\\b(?:how\\s+do\\s+i|how\\s+to|why\\s+can'?t|why\\s+cannot|cannot\\s+add|can'?t\\s+add|don'?t\\s+add|do\\s+not\\s+add|unable\\s+to|not\\s+working|fix\\s+it|remove|delete|drop\\s+all|clear\\s+my)\\b", RegexOption.IGNORE_CASE).containsMatchIn(text)) {
            return null
        }
        if (text.contains('\n') || text.count { it == ',' } >= 2) return null
        val hasAddVerb = Regex("\\b(?:bulk[\\s-]*add|mass[\\s-]*add|add|import|save|insert|put|fill(?:\\s+my)?)\\b", RegexOption.IGNORE_CASE).containsMatchIn(text)
        if (!hasAddVerb) return null

        val noun = "(?:anime|animes|shows?|series|movies?|films?|ovas?)"
        val countMatch = Regex("\\b(\\d{1,4})\\s+(?:[a-z0-9\\s-]{0,36}\\s+)?$noun\\b", RegexOption.IGNORE_CASE).find(text)
        val bulkPhrase = Regex("\\b(?:bulk(?:\\s+(?:amount|number|batch|load|list))?(?:\\s+of)?|a\\s+lot\\s+of|lots\\s+of|a\\s+bunch\\s+of|tons?\\s+of|many|huge\\s+(?:amount|number|list)\\s+of|large\\s+(?:amount|number|list)\\s+of)\\s+(?:[a-z0-9\\s-]{0,32}\\s+)?$noun\\b", RegexOption.IGNORE_CASE).containsMatchIn(text)

        var count: Int
        var inferred = false
        var cappedFrom = 0
        when {
            countMatch != null -> {
                val n = countMatch.groupValues[1].toIntOrNull() ?: return null
                if (n < 2) return null
                if (n > DISCOVER_MAX) {
                    cappedFrom = n
                    count = DISCOVER_MAX
                } else {
                    count = n
                }
            }
            bulkPhrase || Regex("\\b(?:bulk[\\s-]*add|mass[\\s-]*add)\\b", RegexOption.IGNORE_CASE).containsMatchIn(text) -> {
                count = 100
                inferred = true
            }
            else -> return null
        }

        val lower = text.lowercase(Locale.US)
        val defaultStatus = extractStatus(text) ?: "plan_to_watch"
        val (sort, sortLabel) = when {
            Regex("\\b(?:top|best|highest[\\s-]*rated|top[\\s-]*rated|highest[\\s-]*scored)\\b").containsMatchIn(lower) -> "SCORE_DESC" to "top-rated"
            Regex("\\b(?:trending|airing|current|latest|newest|recent)\\b").containsMatchIn(lower) -> "TRENDING_DESC" to "trending"
            else -> "POPULARITY_DESC" to "popular"
        }
        val format = when {
            Regex("\\b(?:movies?|films?)\\b").containsMatchIn(lower) -> "MOVIE"
            Regex("\\bovas?\\b").containsMatchIn(lower) -> "OVA"
            Regex("\\b(?:tv|shows?|series)\\b").containsMatchIn(lower) -> "TV"
            else -> null
        }
        val genre = GENRE_MAP.firstOrNull { (tok, _) ->
            Regex("\\b${tok.replace("-", "[-\\s]?")}\\b", RegexOption.IGNORE_CASE).containsMatchIn(lower)
        }?.second
        val year = Regex("\\b(19[7-9]\\d|20[0-2]\\d|2030)\\b").find(lower)?.groupValues?.get(1)?.toIntOrNull()

        val label = listOfNotNull(
            sortLabel,
            year?.toString(),
            genre,
            when (format) {
                "MOVIE" -> "anime movies"
                "OVA" -> "anime OVAs"
                else -> "anime"
            }
        ).joinToString(" ")

        return YukiBulkDiscoverSpec(count, inferred, cappedFrom, defaultStatus, sort, genre, format, year, label)
    }

    suspend fun fetchFromAniList(
        spec: YukiBulkDiscoverSpec,
        existingIds: Set<Int>,
        onProgress: (fetched: Int, target: Int) -> Unit
    ): Pair<List<YukiBulkRequestItem>, Map<Int, YukiBulkMedia>> = withContext(Dispatchers.IO) {
        val items = mutableListOf<YukiBulkRequestItem>()
        val cache = LinkedHashMap<Int, YukiBulkMedia>()
        val seen = existingIds.toMutableSet()
        val query = """
            query (${'$'}page: Int, ${'$'}perPage: Int, ${'$'}sort: [MediaSort], ${'$'}genre: String, ${'$'}format: MediaFormat, ${'$'}seasonYear: Int) {
              Page(page: ${'$'}page, perPage: ${'$'}perPage) {
                pageInfo { hasNextPage }
                media(type: ANIME, isAdult: false, sort: ${'$'}sort, genre: ${'$'}genre, format: ${'$'}format, seasonYear: ${'$'}seasonYear) {
                  id
                  title { english romaji native }
                  coverImage { extraLarge large }
                  bannerImage
                  format
                  status
                  episodes
                  averageScore
                  genres
                  seasonYear
                }
              }
            }
        """.trimIndent()

        var page = 1
        var attempts = 0
        while (items.size < spec.count && page <= 18) {
            val vars = JSONObject()
                .put("page", page)
                .put("perPage", 50)
                .put("sort", JSONArray().put(spec.sort))
                .apply {
                    if (spec.genre != null) put("genre", spec.genre)
                    if (spec.format != null) put("format", spec.format)
                    if (spec.seasonYear != null) put("seasonYear", spec.seasonYear)
                }
            val payload = JSONObject().put("query", query).put("variables", vars)
            val req = Request.Builder()
                .url(ANILIST_URL)
                .addHeader("Content-Type", "application/json")
                .post(payload.toString().toRequestBody(JSON_MEDIA))
                .build()
            val (code, body, retryAfter) = runCatching {
                client.newCall(req).execute().use { r ->
                    Triple(r.code, r.body?.string().orEmpty(), r.header("Retry-After")?.toLongOrNull() ?: 0L)
                }
            }.getOrElse { Triple(0, "", 0L) }

            if (code == 429 || code in 500..599 || code == 0) {
                if (attempts < 3) {
                    attempts++
                    delay(if (retryAfter > 0) (retryAfter * 1000L).coerceAtMost(6000L) else 1000L * attempts)
                    continue
                }
                break
            }
            attempts = 0
            if (code !in 200..299) break
            val pageObj = runCatching { JSONObject(body).optJSONObject("data")?.optJSONObject("Page") }.getOrNull() ?: break
            val mediaArr = pageObj.optJSONArray("media") ?: break
            for (i in 0 until mediaArr.length()) {
                if (items.size >= spec.count) break
                val norm = normalizeMedia(mediaArr.optJSONObject(i)) ?: continue
                if (!seen.add(norm.animeId)) continue
                cache[norm.animeId] = norm
                items.add(
                    YukiBulkRequestItem(
                        raw = norm.displayTitle,
                        title = norm.displayTitle,
                        animeId = norm.animeId,
                        status = spec.defaultStatus
                    )
                )
            }
            onProgress(items.size, spec.count)
            val hasNext = pageObj.optJSONObject("pageInfo")?.optBoolean("hasNextPage", false) == true
            if (!hasNext) break
            page++
            if (items.size < spec.count) delay(220L)
        }
        items to cache
    }

    suspend fun runImport(
        session: AuthSession,
        items: List<YukiBulkRequestItem>,
        defaultStatus: String,
        mediaCache: Map<Int, YukiBulkMedia>,
        knownExistingIds: Set<Int>,
        inputDuplicateCount: Int = 0,
        onProgress: (YukiBulkProgress) -> Unit
    ): YukiBulkProgress = withContext(Dispatchers.IO) {
        val cache = mediaCache.toMutableMap()
        val known = knownExistingIds.toMutableSet()
        val addedMap = LinkedHashMap<Int, YukiBulkRequestItem>()
        val existingSet = mutableSetOf<Int>()
        val notFoundTitles = mutableListOf<String>()
        val failedSummary = mutableListOf<String>()
        var notFoundCount = 0
        var failedCount = 0
        var pendingCount = 0
        var processed = 0
        var dbWarning = ""
        var useDirectFallback = false

        fun emit(phase: String, note: String) {
            onProgress(
                YukiBulkProgress(
                    phase = phase,
                    processed = processed,
                    total = items.size,
                    added = addedMap.size,
                    alreadyExisted = existingSet.size,
                    notFound = notFoundCount,
                    failed = failedCount,
                    pendingVerification = pendingCount,
                    note = note,
                    dbWarning = dbWarning,
                    failedSummary = failedSummary.take(8),
                    notFoundTitles = notFoundTitles.take(10)
                )
            )
        }

        val chunks = items.chunked(BATCH_SIZE)
        for ((idx, batch) in chunks.withIndex()) {
            val batchNum = idx + 1
            emit("running", "Adding anime: $processed/${items.size} (batch $batchNum/${chunks.size})...")
            val edgeJson = if (!useDirectFallback) callEdgeBatch(session, batch, defaultStatus, known) else null
            if (edgeJson != null && edgeJson.optBoolean("__fallback_needed", false)) {
                useDirectFallback = true
            }

            if (!useDirectFallback && edgeJson != null && edgeJson.optBoolean("ok", false)) {
                val addedArr = edgeJson.optJSONArray("added") ?: JSONArray()
                for (i in 0 until addedArr.length()) {
                    val o = addedArr.optJSONObject(i) ?: continue
                    val aid = o.optInt("anime_id", 0)
                    if (aid > 0 && !addedMap.containsKey(aid) && aid !in existingSet) {
                        addedMap[aid] = YukiBulkRequestItem(o.optString("input"), o.optString("title"), aid, o.optString("status", defaultStatus))
                        known.add(aid)
                    } else if (aid > 0) {
                        existingSet.add(aid)
                    }
                }
                val exArr = edgeJson.optJSONArray("already_existed") ?: JSONArray()
                for (i in 0 until exArr.length()) {
                    val aid = exArr.optJSONObject(i)?.optInt("anime_id", 0) ?: 0
                    if (aid > 0) { existingSet.add(aid); known.add(aid) }
                }
                val nfArr = edgeJson.optJSONArray("not_found") ?: JSONArray()
                for (i in 0 until nfArr.length()) {
                    notFoundTitles.add(nfArr.optJSONObject(i)?.optString("title").orEmpty().ifBlank { nfArr.optJSONObject(i)?.optString("input").orEmpty() })
                    notFoundCount++
                }
                val flArr = edgeJson.optJSONArray("failed") ?: JSONArray()
                for (i in 0 until flArr.length()) {
                    val o = flArr.optJSONObject(i)
                    failedSummary.add("${o?.optString("title").orEmpty()}: ${o?.optString("reason").orEmpty()}")
                    failedCount++
                }
                val pvArr = edgeJson.optJSONArray("pending_verification") ?: JSONArray()
                pendingCount += pvArr.length()
                edgeJson.optString("db_error").takeIf { it.isNotBlank() && it != "null" }?.let { dbWarning = it }
            } else {
                // Verified authenticated PostgREST fallback (never bypasses RLS)
                val direct = processBatchDirect(session, batch, defaultStatus, known, cache)
                direct.added.forEach { (aid, it) ->
                    if (!addedMap.containsKey(aid) && aid !in existingSet) {
                        addedMap[aid] = it
                        known.add(aid)
                    }
                }
                direct.existing.forEach { aid -> existingSet.add(aid); known.add(aid) }
                notFoundTitles.addAll(direct.notFound)
                notFoundCount += direct.notFound.size
                failedSummary.addAll(direct.failed)
                failedCount += direct.failed.size
                pendingCount += direct.pending
                if (direct.dbError.isNotBlank() && dbWarning.isBlank()) dbWarning = direct.dbError
            }

            processed += batch.size
            emit("running", "Adding anime: $processed/${items.size} (${addedMap.size} verified)")
            if (batchNum < chunks.size) delay(220L)
        }

        // Mandatory final database cross-verification on every newly added ID
        val addedIds = addedMap.keys.toList()
        if (addedIds.isNotEmpty()) {
            emit("verifying", "Verifying ${addedIds.size} saved anime in Supabase...")
            val verified = verifyIdsDirect(session, addedIds)
            if (verified == null) {
                pendingCount += addedMap.size
                addedMap.clear()
                dbWarning = "Could not confirm saved rows in database—please check your library before retrying."
            } else {
                val missing = addedMap.keys.filter { it !in verified }
                missing.forEach { addedMap.remove(it) }
                pendingCount += missing.size
                if (missing.isNotEmpty()) {
                    dbWarning = "${missing.size} row(s) were not found during final database verification."
                }
            }
        }

        val phase = if (failedCount > 0 && addedMap.isEmpty() && existingSet.isEmpty()) "error" else "done"
        val finalProgress = YukiBulkProgress(
            phase = phase,
            processed = items.size,
            total = items.size,
            added = addedMap.size,
            alreadyExisted = existingSet.size,
            notFound = notFoundCount,
            failed = failedCount,
            pendingVerification = pendingCount,
            note = if (inputDuplicateCount > 0) "Skipped $inputDuplicateCount duplicate title(s) from your list." else "",
            dbWarning = dbWarning,
            failedSummary = failedSummary.take(8),
            notFoundTitles = notFoundTitles.take(10)
        )
        onProgress(finalProgress)
        finalProgress
    }

    fun formatFinalReport(p: YukiBulkProgress): String {
        val lines = mutableListOf<String>()
        val header = if (p.failed == 0 && p.notFound == 0 && p.pendingVerification == 0) {
            "Done! Completed: ${p.added + p.alreadyExisted}/${p.total} anime confirmed in your library! It's not like I double-checked every single row just for you or anything!"
        } else {
            "Done! Added ${p.added}/${p.total} anime. Some entries didn't go through, so here's the exact verified report:"
        }
        lines.add(header)
        lines.add("- Successfully added: ${p.added}")
        lines.add("- Already in your library: ${p.alreadyExisted}")
        lines.add("- Not found: ${p.notFound}")
        lines.add("- Failed to save: ${p.failed}")
        if (p.pendingVerification > 0) lines.add("- Pending verification: ${p.pendingVerification}")
        if (p.notFoundTitles.isNotEmpty()) {
            lines.add("Not found: ${p.notFoundTitles.joinToString(", ")}${if (p.notFound > p.notFoundTitles.size) " (+${p.notFound - p.notFoundTitles.size} more)" else ""}")
        }
        if (p.failedSummary.isNotEmpty()) {
            lines.add("Failed: ${p.failedSummary.joinToString("; ")}${if (p.failed > p.failedSummary.size) " (+${p.failed - p.failedSummary.size} more)" else ""}")
        }
        if (p.dbWarning.isNotBlank()) lines.add("Note: ${p.dbWarning}")
        return lines.joinToString("\n")
    }

    private fun callEdgeBatch(session: AuthSession, batch: List<YukiBulkRequestItem>, defaultStatus: String, known: Set<Int>): JSONObject {
        val arr = JSONArray()
        batch.forEach { it ->
            arr.put(JSONObject().put("raw", it.raw).put("title", it.title).put("anime_id", it.animeId ?: JSONObject.NULL).put("status", it.status))
        }
        val payload = JSONObject()
            .put("mode", "bulk_add_batch")
            .put("default_status", defaultStatus)
            .put("items", arr)
            .put("known_existing_ids", JSONArray(known.take(1500)))
        val req = Request.Builder()
            .url("${AppConfig.supabaseUrl}/functions/v1/yuki-chat")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer ${session.accessToken}")
            .addHeader("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA))
            .build()
        return runCatching {
            client.newCall(req).execute().use { r ->
                val raw = r.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull() ?: JSONObject()
                val code = json.optString("code")
                val err = json.optString("error")
                val needsFallback = code == "EMPTY_MESSAGE" || err == "EMPTY_MESSAGE" || raw.contains("EMPTY_MESSAGE", ignoreCase = true) || r.code == 404 || r.code == 501
                if (needsFallback) JSONObject().put("__fallback_needed", true) else json
            }
        }.getOrElse { JSONObject().put("__fallback_needed", true) }
    }

    private data class DirectBatchResult(
        val added: Map<Int, YukiBulkRequestItem>,
        val existing: Set<Int>,
        val notFound: List<String>,
        val failed: List<String>,
        val pending: Int,
        val dbError: String
    )

    private fun processBatchDirect(
        session: AuthSession,
        batch: List<YukiBulkRequestItem>,
        defaultStatus: String,
        preKnown: Set<Int>,
        cache: MutableMap<Int, YukiBulkMedia>
    ): DirectBatchResult {
        val added = LinkedHashMap<Int, YukiBulkRequestItem>()
        val existing = mutableSetOf<Int>()
        val notFound = mutableListOf<String>()
        val failed = mutableListOf<String>()
        var pending = 0
        var dbError = ""

        val resolved = mutableListOf<Pair<YukiBulkRequestItem, YukiBulkMedia>>()
        val misses = mutableListOf<YukiBulkRequestItem>()
        batch.forEach { it ->
            val cached = it.animeId?.let { id -> cache[id] }
            if (cached != null) resolved.add(it to cached) else misses.add(it)
        }
        misses.chunked(8).forEach { chunk ->
            val out = resolveTitlesOnAniList(chunk)
            chunk.forEach { item ->
                val media = out[item.raw]
                if (media != null) {
                    cache[media.animeId] = media
                    resolved.add(item to media)
                } else {
                    notFound.add(item.title.ifBlank { item.raw })
                }
            }
        }
        if (resolved.isEmpty()) return DirectBatchResult(added, existing, notFound, failed, 0, "")

        val catRows = JSONArray()
        val catIds = linkedSetOf<Int>()
        resolved.forEach { (_, m) ->
            if (catIds.add(m.animeId)) {
                catRows.put(
                    JSONObject()
                        .put("anilist_id", m.animeId)
                        .put("title_english", (m.titleEnglish ?: m.displayTitle).take(140))
                        .put("title_romaji", (m.titleRomaji ?: m.displayTitle).take(140))
                        .put("title_native", m.titleNative?.take(100) ?: JSONObject.NULL)
                        .put("cover_image", m.coverImage)
                        .put("banner_image", m.bannerImage ?: JSONObject.NULL)
                        .put("format", m.format)
                        .put("status", m.status)
                        .put("episodes", m.episodes ?: JSONObject.NULL)
                        .put("average_score", m.averageScore ?: JSONObject.NULL)
                        .put("genres", JSONArray(m.genres.take(6)))
                        .put("release_year", m.releaseYear ?: JSONObject.NULL)
                )
            }
        }
        val catResp = postgrestPost(session, "/rest/v1/anime?on_conflict=anilist_id", catRows.toString(), "resolution=merge-duplicates,return=minimal")
        val blockedIds = mutableSetOf<Int>()
        if (!catResp.first) {
            val presentCat = fetchExistingCatalogIds(session, catIds.toList())
            catIds.filter { it !in presentCat }.forEach { blockedIds.add(it) }
            if (blockedIds.isNotEmpty()) dbError = catResp.second
        }

        val ready = resolved.filter { (it, m) ->
            if (m.animeId in blockedIds) {
                failed.add("${m.displayTitle}: ${catResp.second.ifBlank { "Catalog sync blocked" }}")
                false
            } else true
        }
        if (ready.isEmpty()) return DirectBatchResult(added, existing, notFound, failed, 0, dbError)

        val uniqueIds = ready.map { it.second.animeId }.distinct()
        val preDb = verifyIdsDirect(session, uniqueIds)
        if (preDb == null) {
            ready.forEach { (_, m) -> failed.add("${m.displayTitle}: Database check failed") }
            return DirectBatchResult(added, existing, notFound, failed, 0, "Database verification failed")
        }
        val existingBefore = preDb + preKnown
        val nowIso = Instant.now().toString()
        val insertRows = JSONArray()
        val seenInBatch = mutableSetOf<Int>()
        ready.forEach { (item, m) ->
            if (m.animeId in existingBefore || !seenInBatch.add(m.animeId)) return@forEach
            val isDone = item.status == "completed"
            val tot = m.episodes ?: if (m.format in listOf("MOVIE", "SPECIAL")) 1 else null
            val ep = if (isDone && tot != null && tot > 0) tot else 0
            insertRows.put(
                JSONObject()
                    .put("user_id", session.userId)
                    .put("anime_id", m.animeId)
                    .put("status", item.status.ifBlank { defaultStatus })
                    .put("episode_progress", if (tot != null && tot > 0) ep.coerceAtMost(tot) else ep)
                    .put("total_episodes", tot ?: JSONObject.NULL)
                    .put("personal_rating", JSONObject.NULL)
                    .put("review_notes", "")
                    .put("is_favorite", false)
                    .put("updated_at", nowIso)
            )
        }
        var insertErr = ""
        if (insertRows.length() > 0) {
            val ins = postgrestPost(session, "/rest/v1/user_anime?on_conflict=user_id,anime_id", insertRows.toString(), "resolution=ignore-duplicates,return=representation")
            if (!ins.first) {
                insertErr = ins.second
                dbError = ins.second
            }
        }
        val postDb = verifyIdsDirect(session, uniqueIds)
        if (postDb == null) {
            ready.forEach { (_, m) ->
                if (m.animeId in existingBefore) existing.add(m.animeId)
                else if (insertErr.isNotBlank()) failed.add("${m.displayTitle}: $insertErr")
                else pending++
            }
            return DirectBatchResult(added, existing, notFound, failed, pending, dbError)
        }
        val confirmedNew = mutableSetOf<Int>()
        ready.forEach { (item, m) ->
            val aid = m.animeId
            val nowExists = aid in postDb
            when {
                nowExists && (aid in existingBefore || aid in confirmedNew) -> existing.add(aid)
                nowExists -> {
                    confirmedNew.add(aid)
                    added[aid] = item.copy(title = m.displayTitle, animeId = aid)
                }
                insertErr.isNotBlank() -> failed.add("${m.displayTitle}: $insertErr")
                else -> pending++
            }
        }
        return DirectBatchResult(added, existing, notFound, failed, pending, dbError)
    }

    private fun resolveTitlesOnAniList(chunk: List<YukiBulkRequestItem>): Map<String, YukiBulkMedia> {
        val vars = JSONObject()
        val decls = mutableListOf<String>()
        val fields = mutableListOf<String>()
        chunk.forEachIndexed { i, item ->
            if (item.animeId != null && item.animeId > 0) {
                decls.add("${'$'}id$i: Int")
                vars.put("id$i", item.animeId)
                fields.add("a$i: Media(id: ${'$'}id$i, type: ANIME, isAdult: false) { id title { english romaji native } coverImage { extraLarge large } bannerImage format status episodes averageScore genres seasonYear }")
            } else {
                decls.add("${'$'}s$i: String")
                vars.put("s$i", item.title)
                fields.add("a$i: Media(search: ${'$'}s$i, type: ANIME, isAdult: false) { id title { english romaji native } coverImage { extraLarge large } bannerImage format status episodes averageScore genres seasonYear }")
            }
        }
        val query = "query (${decls.joinToString(", ")}) { ${fields.joinToString("\n")} }"
        val req = Request.Builder()
            .url(ANILIST_URL)
            .addHeader("Content-Type", "application/json")
            .post(JSONObject().put("query", query).put("variables", vars).toString().toRequestBody(JSON_MEDIA))
            .build()
        val result = LinkedHashMap<String, YukiBulkMedia>()
        runCatching {
            client.newCall(req).execute().use { r ->
                if (!r.isSuccessful) return result
                val data = JSONObject(r.body?.string().orEmpty()).optJSONObject("data") ?: return result
                chunk.forEachIndexed { i, item ->
                    normalizeMedia(data.optJSONObject("a$i"))?.let { result[item.raw] = it }
                }
            }
        }
        return result
    }

    private fun postgrestPost(session: AuthSession, path: String, jsonBody: String, prefer: String): Pair<Boolean, String> {
        val req = Request.Builder()
            .url("${AppConfig.supabaseUrl}$path")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer ${session.accessToken}")
            .addHeader("Content-Type", "application/json")
            .addHeader("Prefer", prefer)
            .post(jsonBody.toRequestBody(JSON_MEDIA))
            .build()
        return runCatching {
            client.newCall(req).execute().use { r ->
                val body = r.body?.string().orEmpty()
                if (r.isSuccessful) true to ""
                else {
                    val msg = runCatching { JSONObject(body).optString("message") }.getOrNull().orEmpty().ifBlank { "HTTP ${r.code}" }
                    false to msg
                }
            }
        }.getOrElse { false to (it.message ?: "Network error") }
    }

    private fun verifyIdsDirect(session: AuthSession, ids: List<Int>): Set<Int>? {
        val found = mutableSetOf<Int>()
        for (chunk in ids.distinct().chunked(120)) {
            val req = Request.Builder()
                .url("${AppConfig.supabaseUrl}/rest/v1/user_anime?user_id=eq.${session.userId}&anime_id=in.(${chunk.joinToString(",")})&select=anime_id")
                .addHeader("apikey", AppConfig.supabaseAnonKey)
                .addHeader("Authorization", "Bearer ${session.accessToken}")
                .get()
                .build()
            val ok = runCatching {
                client.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) return@use false
                    val arr = JSONArray(r.body?.string().orEmpty())
                    for (i in 0 until arr.length()) {
                        arr.optJSONObject(i)?.optInt("anime_id", 0)?.takeIf { it > 0 }?.let { found.add(it) }
                    }
                    true
                }
            }.getOrDefault(false)
            if (!ok) return null
        }
        return found
    }

    private fun fetchExistingCatalogIds(session: AuthSession, ids: List<Int>): Set<Int> {
        val found = mutableSetOf<Int>()
        ids.distinct().chunked(120).forEach { chunk ->
            val req = Request.Builder()
                .url("${AppConfig.supabaseUrl}/rest/v1/anime?anilist_id=in.(${chunk.joinToString(",")})&select=anilist_id")
                .addHeader("apikey", AppConfig.supabaseAnonKey)
                .addHeader("Authorization", "Bearer ${session.accessToken}")
                .get()
                .build()
            runCatching {
                client.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) return@use
                    val arr = JSONArray(r.body?.string().orEmpty())
                    for (i in 0 until arr.length()) {
                        arr.optJSONObject(i)?.optInt("anilist_id", 0)?.takeIf { it > 0 }?.let { found.add(it) }
                    }
                }
            }
        }
        return found
    }

    private fun normalizeMedia(m: JSONObject?): YukiBulkMedia? {
        if (m == null) return null
        val id = m.optInt("id", 0)
        if (id <= 0) return null
        val titleObj = m.optJSONObject("title")
        val eng = titleObj?.optString("english")?.takeIf { it.isNotBlank() && it != "null" }
        val rom = titleObj?.optString("romaji")?.takeIf { it.isNotBlank() && it != "null" }
        val nat = titleObj?.optString("native")?.takeIf { it.isNotBlank() && it != "null" }
        val coverObj = m.optJSONObject("coverImage")
        val cover = coverObj?.optString("extraLarge")?.takeIf { it.isNotBlank() && it != "null" }
            ?: coverObj?.optString("large")?.takeIf { it.isNotBlank() && it != "null" }.orEmpty()
        val genres = mutableListOf<String>()
        m.optJSONArray("genres")?.let { arr ->
            for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotBlank() }?.let { genres.add(it) }
        }
        return YukiBulkMedia(
            animeId = id,
            displayTitle = eng ?: rom ?: nat ?: "Anime #$id",
            titleEnglish = eng,
            titleRomaji = rom,
            titleNative = nat,
            coverImage = cover,
            bannerImage = m.optString("bannerImage").takeIf { it.isNotBlank() && it != "null" },
            format = m.optString("format", "TV").ifBlank { "TV" },
            status = m.optString("status", "FINISHED").ifBlank { "FINISHED" },
            episodes = if (m.isNull("episodes")) null else m.optInt("episodes"),
            averageScore = if (m.isNull("averageScore")) null else m.optInt("averageScore"),
            genres = genres,
            releaseYear = if (m.isNull("seasonYear")) null else m.optInt("seasonYear")
        )
    }
}
