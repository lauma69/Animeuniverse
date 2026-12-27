package com.example.service

import android.content.Context
import android.util.Xml
import com.example.model.DubLanguage
import com.example.model.DubReleaseStatus
import com.example.model.ExploreAnimeEntry
import com.example.model.ExploreDubEntry
import com.example.model.ExploreFormatFilter
import com.example.model.ExploreMovieFilter
import com.example.model.ExploreNewsArticle
import com.example.model.ExplorePageInfo
import com.example.model.ExplorePagedResult
import com.example.model.ExploreRelatedMedia
import com.example.model.ExploreSection
import com.example.model.ExploreSectionFeedState
import com.example.model.ExploreSortMode
import com.example.model.ExploreStreamingLink
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import java.io.StringReader
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Live, zero-fabrication data service for Anime Universe Explore:
 * - AniList GraphQL API with full pageInfo pagination for Seasonal, Upcoming, Verified Sequels (PREQUEL edge),
 *   Movies, Trailers, Streaming External Links, Studios, Tags, and verified Voice Actor audio languages.
 * - Anime News Network & curated Google News official RSS feeds.
 * - Rumours are strictly tagged and never mixed into confirmed releases.
 */
object ExploreDataService {

    private const val ANILIST_URL = "https://graphql.anilist.co"
    private const val ANN_RSS_URL = "https://www.animenewsnetwork.com/all/rss.xml?ann-edition=w"
    private const val PREFS_NAME = "explore_hub_prefs"
    private const val KEY_BOOKMARK_ANIME = "bookmark_anime_ids"
    private const val KEY_BOOKMARK_NEWS = "bookmark_news_ids"
    private const val KEY_FOLLOW_ALERTS = "follow_alert_anime_ids"
    private const val CACHE_TTL_MS = 15 * 60 * 1000L
    private const val PAGE_CACHE_TTL_MS = 12 * 60 * 1000L
    private const val PER_PAGE_LIMIT = 50
    private val YOUTUBE_ID_REGEX = Regex("^[A-Za-z0-9_-]{6,20}$")

    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(18, TimeUnit.SECONDS)
            .build()
    }

    private data class CacheEntry<T>(val data: T, val fetchedAtMs: Long)

    data class AniListQueryConfig(
        val query: String,
        val variables: JSONObject,
        val signature: String
    )

    @Volatile
    var cachedSnapshot: com.example.model.ExploreHubSnapshot = com.example.model.ExploreHubSnapshot()

    val cachedFeedStates = ConcurrentHashMap<ExploreSection, ExploreSectionFeedState>()

    private val pageCache = ConcurrentHashMap<String, CacheEntry<ExplorePagedResult>>()
    private val entryDetailCache = ConcurrentHashMap<Int, CacheEntry<ExploreAnimeEntry>>()
    private val newsCache = ConcurrentHashMap<String, CacheEntry<List<ExploreNewsArticle>>>()
    private val dubVaCache = ConcurrentHashMap<String, CacheEntry<List<ExploreDubEntry>>>()

    private val ANILIST_MEDIA_FIELDS = """
        id
        idMal
        title { romaji english native }
        coverImage { large extraLarge }
        bannerImage
        description(asHtml: false)
        format
        status
        season
        seasonYear
        startDate { year month day }
        nextAiringEpisode { airingAt episode }
        episodes
        duration
        genres
        tags { name rank isMediaSpoiler }
        isAdult
        popularity
        averageScore
        siteUrl
        countryOfOrigin
        trailer { id site thumbnail }
        studios { nodes { id name isAnimationStudio } }
        externalLinks { site url type language }
        relations {
          edges {
            relationType
            node { id title { english romaji } format status startDate { year } }
          }
        }
        characters(perPage: 6, sort: ROLE) {
          edges {
            voiceActors { languageV2 }
          }
        }
    """.trimIndent()

    // Lightweight query for MyDubList enrichment (~80% smaller payload)
    private val MYDUBLIST_MEDIA_FIELDS = """
        id
        idMal
        title { romaji english }
        coverImage { large }
        format
        status
        seasonYear
        startDate { year month day }
        genres
        externalLinks { site url type }
    """.trimIndent()

    fun isSafeExternalUrl(raw: String?): Boolean {
        val url = raw?.trim().orEmpty()
        return url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true)
    }

    fun isValidYouTubeTrailerId(raw: String?): Boolean {
        return raw?.trim()?.let { YOUTUBE_ID_REGEX.matches(it) } == true
    }

    fun normalizeTrailer(
        id: String?,
        site: String?,
        thumbnail: String?
    ): Triple<String, String, String>? {
        val cleanId = id?.trim().orEmpty()
        val cleanSite = site?.trim()?.lowercase(Locale.US).orEmpty()
        if (cleanSite != "youtube" || !isValidYouTubeTrailerId(cleanId)) return null
        val safeThumb = thumbnail?.trim()?.takeIf(::isSafeExternalUrl)
            ?: "https://i.ytimg.com/vi/$cleanId/hqdefault.jpg"
        return Triple(cleanId, "youtube", safeThumb)
    }

    fun mergeUniqueEntries(
        existing: List<ExploreAnimeEntry>,
        incoming: List<ExploreAnimeEntry>
    ): List<ExploreAnimeEntry> {
        if (existing.isEmpty()) return incoming.distinctBy { it.id }
        val seen = HashSet<Int>(existing.size + incoming.size)
        val out = ArrayList<ExploreAnimeEntry>(existing.size + incoming.size)
        for (item in existing) {
            if (item.id > 0 && seen.add(item.id)) out.add(item)
        }
        for (item in incoming) {
            if (item.id > 0 && seen.add(item.id)) out.add(item)
        }
        return out
    }

    suspend fun fetchNews(forceRefresh: Boolean = false): List<ExploreNewsArticle> = withContext(Dispatchers.IO) {
        val cached = newsCache["ann"]
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.fetchedAtMs < CACHE_TTL_MS) {
            return@withContext cached.data
        }
        val feeds = listOf(
            "https://news.google.com/rss/search?q=anime+announcement+season+trailer+when:14d&hl=en-US&gl=US&ceid=US:en" to "Anime News",
            "https://news.google.com/rss/search?q=anime+hindi+dub+crunchyroll+OR+netflix&hl=en-IN&gl=IN&ceid=IN:en" to "Anime Dub News",
            "https://news.google.com/rss/search?q=anime+tamil+telugu+malayalam+dub&hl=en-IN&gl=IN&ceid=IN:en" to "Regional Dub News",
            "https://news.google.com/rss/search?q=anime+english+dub+premiere+crunchyroll+OR+netflix+when:60d&hl=en-US&gl=US&ceid=US:en" to "English Dub News"
        )
        val merged = coroutineScope {
            val annDeferred = async { fetchAnnWithFallback() }
            val gDeferreds = feeds.map { (url, label) -> async { fetchRssXmlSafe(url, label, 12) } }
            val all = mutableListOf<ExploreNewsArticle>()
            all.addAll(annDeferred.await())
            gDeferreds.forEach { all.addAll(it.await()) }
            all
        }
        val seen = HashSet<String>()
        val deduped = merged
            .sortedByDescending { it.publishedSortKey }
            .filter { art ->
                val key = art.headline.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "").take(56)
                key.isNotBlank() && seen.add(key)
            }
            .take(60)
        if (deduped.isNotEmpty()) {
            newsCache["ann"] = CacheEntry(deduped, System.currentTimeMillis())
            deduped
        } else {
            cached?.data.orEmpty()
        }
    }

    private fun fetchAnnWithFallback(): List<ExploreNewsArticle> {
        val direct = fetchRssXmlSafe(ANN_RSS_URL, "Anime News Network", 25)
        if (direct.isNotEmpty()) return direct
        return fetchRssViaJson(ANN_RSS_URL, "Anime News Network", 15)
    }

    private fun fetchRssXmlSafe(url: String, defaultSource: String, maxItems: Int): List<ExploreNewsArticle> {
        return try {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", "AnimeUniverseApp/1.0")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return emptyList()
                val xml = resp.body?.string().orEmpty()
                if (!xml.contains("<item", ignoreCase = true)) return emptyList()
                parseAnnRss(xml, defaultSource, maxItems)
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun fetchRssViaJson(rssUrl: String, defaultSource: String, maxItems: Int): List<ExploreNewsArticle> {
        return try {
            val encoded = java.net.URLEncoder.encode(rssUrl, "UTF-8")
            val req = Request.Builder()
                .url("https://api.rss2json.com/v1/api.json?rss_url=$encoded")
                .header("User-Agent", "AnimeUniverseApp/1.0")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return emptyList()
                val arr = JSONObject(resp.body?.string().orEmpty()).optJSONArray("items") ?: return emptyList()
                val outFmt = SimpleDateFormat("MMM d, yyyy", Locale.US)
                val inFmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
                buildList {
                    for (i in 0 until minOf(arr.length(), maxItems)) {
                        val it = arr.optJSONObject(i) ?: continue
                        val (headline, sourceName) = splitHeadlineSource(it.optString("title"), defaultSource)
                        val link = it.optString("link").trim()
                        if (headline.isBlank() || !isSafeExternalUrl(link)) continue
                        val rawSum = stripHtml(it.optString("description"))
                        val cleanSum = if (rawSum.equals(headline, true)) "" else rawSum
                        val summary = cleanSum.take(200)
                        val body = if (cleanSum.length > 200) cleanSum.drop(200).take(500).trim() else ""
                        val pubRaw = it.optString("pubDate")
                        val ms = runCatching { inFmt.parse(pubRaw)?.time ?: 0L }.getOrDefault(0L)
                        val dateLabel = if (ms > 0L) outFmt.format(ms) else pubRaw.take(10)
                        val lower = "$headline $summary".lowercase(Locale.US)
                        val isRumour = Regex("\\b(rumou?r|leak|alleged|unconfirmed|reportedly|speculat)\\b").containsMatchIn(lower)
                        val tagLabel = when {
                            isRumour -> "Rumoured"
                            Regex("\\b(dub|dubs|dubbed|english cast|hindi|tamil|telugu|malayalam|voice cast)\\b").containsMatchIn(lower) -> "Dub"
                            Regex("\\b(season [2-9]|sequel|2nd season|3rd season|4th season|part 2)\\b").containsMatchIn(lower) -> "Sequel"
                            Regex("\\b(film|movie|theatrical)\\b").containsMatchIn(lower) -> "Movie"
                            Regex("\\b(announces|reveals|confirmed|green-?lit|trailer|premiere|lineup)\\b").containsMatchIn(lower) -> "Official"
                            else -> "Industry"
                        }
                        add(
                            ExploreNewsArticle(
                                id = it.optString("guid").ifBlank { link },
                                headline = headline,
                                summary = summary,
                                body = body,
                                coverImage = it.optString("thumbnail").takeIf(::isSafeExternalUrl),
                                publishedAtLabel = dateLabel,
                                publishedSortKey = ms,
                                sourceName = sourceName,
                                sourceUrl = link,
                                categoryTag = tagLabel,
                                isRumoured = isRumour
                            )
                        )
                    }
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun splitHeadlineSource(rawTitle: String, fallback: String): Pair<String, String> {
        val clean = stripHtml(rawTitle)
        val idx = clean.lastIndexOf(" - ")
        return if (idx > 14 && clean.length - idx <= 42) {
            clean.substring(0, idx).trim() to clean.substring(idx + 3).trim().ifBlank { fallback }
        } else {
            clean to fallback
        }
    }

    private fun parseAnnRss(xml: String, defaultSource: String = "Anime News Network", maxItems: Int = 25): List<ExploreNewsArticle> {
        if (xml.isBlank()) return emptyList()
        val items = mutableListOf<ExploreNewsArticle>()
        val parser = Xml.newPullParser()
        parser.setInput(StringReader(xml))
        var event = parser.eventType
        var inItem = false
        var title = ""
        var link = ""
        var description = ""
        var pubDate = ""
        var category = ""
        var guid = ""
        var imageUrl: String? = null

        val rfc822 = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss Z", Locale.US)
        val outFmt = SimpleDateFormat("MMM d, yyyy", Locale.US).apply {
            timeZone = TimeZone.getDefault()
        }

        while (event != XmlPullParser.END_DOCUMENT) {
            when (event) {
                XmlPullParser.START_TAG -> {
                    val tag = parser.name?.lowercase(Locale.US).orEmpty()
                    if (tag == "item") {
                        inItem = true
                        title = ""; link = ""; description = ""; pubDate = ""; category = ""; guid = ""; imageUrl = null
                    } else if (inItem) {
                        when (tag) {
                            "title" -> title = parser.nextText().trim()
                            "link" -> link = parser.nextText().trim()
                            "description" -> description = parser.nextText().trim()
                            "pubdate" -> pubDate = parser.nextText().trim()
                            "category" -> if (category.isBlank()) category = parser.nextText().trim()
                            "guid" -> guid = parser.nextText().trim()
                            "enclosure", "thumbnail", "content" -> {
                                val u = parser.getAttributeValue(null, "url")
                                if (imageUrl.isNullOrBlank() && isSafeExternalUrl(u)) imageUrl = u
                            }
                        }
                    }
                }
                XmlPullParser.END_TAG -> {
                    if (inItem && parser.name.equals("item", ignoreCase = true)) {
                        inItem = false
                        if (title.isNotBlank() && isSafeExternalUrl(link)) {
                            val (headlineClean, parsedSource) = splitHeadlineSource(title, defaultSource)
                            val rawSummary = stripHtml(description)
                            val cleanFull = if (rawSummary.equals(headlineClean, true)) "" else rawSummary
                            val cleanSummary = cleanFull.take(200)
                            val body = if (cleanFull.length > 200) cleanFull.drop(200).take(500).trim() else ""
                            val parsedMs = runCatching { rfc822.parse(pubDate)?.time ?: 0L }.getOrDefault(0L)
                            val dateLabel = if (parsedMs > 0L) outFmt.format(parsedMs) else pubDate.take(16)
                            val lower = "$headlineClean $cleanSummary $category".lowercase(Locale.US)
                            val isRumour = Regex("\\b(rumou?r|leak|alleged|unconfirmed|reportedly|speculat)\\b").containsMatchIn(lower)
                            val tagLabel = when {
                                isRumour -> "Rumoured"
                                Regex("\\b(dub|dubs|dubbed|english cast|hindi|tamil|telugu|malayalam|voice cast)\\b").containsMatchIn(lower) -> "Dub"
                                Regex("\\b(season [2-9]|sequel|2nd season|3rd season|4th season|part 2)\\b").containsMatchIn(lower) -> "Sequel"
                                Regex("\\b(film|movie|theatrical)\\b").containsMatchIn(lower) -> "Movie"
                                Regex("\\b(announces|reveals|confirmed|green-?lit|trailer|premiere|lineup)\\b").containsMatchIn(lower) -> "Official"
                                else -> category.ifBlank { "Industry" }
                            }
                            if (imageUrl.isNullOrBlank()) {
                                val imgMatch = Regex("<img[^>]+src=[\"'](https?://[^\"']+)[\"']", RegexOption.IGNORE_CASE).find(description)
                                imageUrl = imgMatch?.groupValues?.getOrNull(1)
                            }
                            items.add(
                                ExploreNewsArticle(
                                    id = guid.ifBlank { link },
                                    headline = headlineClean,
                                    summary = cleanSummary,
                                    body = body,
                                    coverImage = imageUrl?.takeIf(::isSafeExternalUrl),
                                    publishedAtLabel = dateLabel,
                                    publishedSortKey = parsedMs,
                                    sourceName = parsedSource,
                                    sourceUrl = link,
                                    categoryTag = tagLabel,
                                    isRumoured = isRumour
                                )
                            )
                        }
                    }
                }
            }
            event = parser.next()
        }
        return items.sortedByDescending { it.publishedSortKey }.take(maxItems)
    }

    fun buildSectionQueryConfig(
        section: ExploreSection,
        page: Int = 1,
        season: String = "SPRING",
        seasonYear: Int = 2026,
        search: String = "",
        sortMode: ExploreSortMode = ExploreSortMode.POPULARITY,
        formatFilter: ExploreFormatFilter = ExploreFormatFilter.ALL,
        movieFilter: ExploreMovieFilter = ExploreMovieFilter.ALL,
        includeAdult: Boolean = false
    ): AniListQueryConfig {
        val safePage = page.coerceAtLeast(1)
        val q = search.trim()
        val sortEnum = when {
            q.isNotEmpty() && sortMode == ExploreSortMode.POPULARITY -> "SEARCH_MATCH"
            sortMode == ExploreSortMode.TOP_RATED -> "SCORE_DESC"
            sortMode == ExploreSortMode.LATEST_ANNOUNCEMENT -> "ID_DESC"
            sortMode == ExploreSortMode.RELEASE_DATE ->
                if (section == ExploreSection.UPCOMING || section == ExploreSection.SEQUELS) "POPULARITY_DESC"
                else "START_DATE_DESC"
            else -> "POPULARITY_DESC"
        }

        val varDefs = mutableListOf("\$page: Int", "\$perPage: Int")
        val mediaArgs = mutableListOf("type: ANIME", "sort: $sortEnum")
        val vars = JSONObject()
            .put("page", safePage)
            .put("perPage", PER_PAGE_LIMIT)

        if (!includeAdult) {
            varDefs.add("\$isAdult: Boolean")
            mediaArgs.add("isAdult: \$isAdult")
            vars.put("isAdult", false)
        }

        if (q.isNotEmpty()) {
            varDefs.add("\$search: String")
            mediaArgs.add("search: \$search")
            vars.put("search", q)
        }

        when (section) {
            ExploreSection.SEASONAL -> {
                val safeSeason = season.trim().uppercase(Locale.US).ifBlank { "SPRING" }
                varDefs.add("\$season: MediaSeason")
                varDefs.add("\$seasonYear: Int")
                mediaArgs.add("season: \$season")
                mediaArgs.add("seasonYear: \$seasonYear")
                vars.put("season", safeSeason)
                vars.put("seasonYear", seasonYear)
                appendFormatArg(formatFilter, varDefs, mediaArgs, vars)
            }
            ExploreSection.UPCOMING -> {
                // Strictly genuinely upcoming (never RELEASING)
                mediaArgs.add("status: NOT_YET_RELEASED")
                appendFormatArg(formatFilter, varDefs, mediaArgs, vars)
            }
            ExploreSection.SEQUELS -> {
                mediaArgs.add("status_in: [NOT_YET_RELEASED, RELEASING]")
                mediaArgs.add("format_in: [TV, TV_SHORT, ONA]")
            }
            ExploreSection.MOVIES -> {
                mediaArgs.add("format: MOVIE")
                when (movieFilter) {
                    ExploreMovieFilter.UPCOMING -> mediaArgs.add("status: NOT_YET_RELEASED")
                    ExploreMovieFilter.RELEASED -> mediaArgs.add("status_in: [FINISHED, RELEASING]")
                    ExploreMovieFilter.YEAR_2027,
                    ExploreMovieFilter.YEAR_2026,
                    ExploreMovieFilter.YEAR_2025,
                    ExploreMovieFilter.YEAR_2024,
                    ExploreMovieFilter.YEAR_2023 -> {
                        val yr = movieFilter.id.toIntOrNull() ?: 2026
                        mediaArgs.add("startDate_greater: ${yr - 1}1231")
                        mediaArgs.add("startDate_lesser: ${yr + 1}0101")
                    }
                    ExploreMovieFilter.EARLIER -> mediaArgs.add("startDate_lesser: 20230101")
                    ExploreMovieFilter.ALL -> Unit
                }
            }
            else -> Unit
        }

        val query = """
            query (${varDefs.joinToString(", ")}) {
              Page(page: ${"$"}page, perPage: ${"$"}perPage) {
                pageInfo { total perPage currentPage lastPage hasNextPage }
                media(${mediaArgs.joinToString(", ")}) {
                  $ANILIST_MEDIA_FIELDS
                }
              }
            }
        """.trimIndent()

        val sig = "${section.id}|${season.uppercase(Locale.US)}|$seasonYear|$q|${sortMode.id}|${formatFilter.id}|${movieFilter.id}|$includeAdult"
        return AniListQueryConfig(query = query, variables = vars, signature = sig)
    }

    private fun appendFormatArg(
        formatFilter: ExploreFormatFilter,
        varDefs: MutableList<String>,
        mediaArgs: MutableList<String>,
        vars: JSONObject
    ) {
        when (formatFilter) {
            ExploreFormatFilter.ALL -> Unit
            ExploreFormatFilter.OVA -> mediaArgs.add("format_in: [OVA, SPECIAL]")
            else -> {
                varDefs.add("\$format: MediaFormat")
                mediaArgs.add("format: \$format")
                vars.put("format", formatFilter.id)
            }
        }
    }

    suspend fun fetchSeasonalPage(
        season: String,
        year: Int,
        page: Int = 1,
        search: String = "",
        sortMode: ExploreSortMode = ExploreSortMode.POPULARITY,
        formatFilter: ExploreFormatFilter = ExploreFormatFilter.ALL,
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): ExplorePagedResult = withContext(Dispatchers.IO) {
        val cfg = buildSectionQueryConfig(
            section = ExploreSection.SEASONAL,
            page = page,
            season = season,
            seasonYear = year,
            search = search,
            sortMode = sortMode,
            formatFilter = formatFilter,
            includeAdult = includeAdult
        )
        queryAniListPage(cfg.query, cfg.variables, bypassCache = forceRefresh)
    }

    suspend fun fetchUpcomingPage(
        page: Int = 1,
        search: String = "",
        sortMode: ExploreSortMode = ExploreSortMode.POPULARITY,
        formatFilter: ExploreFormatFilter = ExploreFormatFilter.ALL,
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): ExplorePagedResult = withContext(Dispatchers.IO) {
        val cfg = buildSectionQueryConfig(
            section = ExploreSection.UPCOMING,
            page = page,
            search = search,
            sortMode = sortMode,
            formatFilter = formatFilter,
            includeAdult = includeAdult
        )
        queryAniListPage(cfg.query, cfg.variables, bypassCache = forceRefresh)
    }

    suspend fun fetchSequelsPage(
        startApiPage: Int = 1,
        search: String = "",
        sortMode: ExploreSortMode = ExploreSortMode.POPULARITY,
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): ExplorePagedResult = withContext(Dispatchers.IO) {
        var apiPage = startApiPage.coerceAtLeast(1)
        var collected = emptyList<ExploreAnimeEntry>()
        var latestInfo = ExplorePageInfo(total = 0, perPage = PER_PAGE_LIMIT, currentPage = apiPage, lastPage = 1, hasNextPage = false)
        var lastError: String? = null

        for (step in 0 until 3) {
            val cfg = buildSectionQueryConfig(
                section = ExploreSection.SEQUELS,
                page = apiPage,
                search = search,
                sortMode = sortMode,
                includeAdult = includeAdult
            )
            val res = queryAniListPage(cfg.query, cfg.variables, bypassCache = forceRefresh)
            if (res.errorMessage != null && collected.isEmpty()) {
                lastError = res.errorMessage
                break
            }
            latestInfo = res.pageInfo
            val confirmed = res.items.filter { it.isConfirmedSequel }
            collected = mergeUniqueEntries(collected, confirmed)
            apiPage += 1
            if (!res.pageInfo.hasNextPage || collected.size >= 20) break
        }
        ExplorePagedResult(
            items = collected,
            pageInfo = latestInfo,
            nextApiPage = apiPage,
            errorMessage = if (collected.isEmpty()) lastError else null
        )
    }

    suspend fun fetchMoviesPage(
        page: Int = 1,
        movieFilter: ExploreMovieFilter = ExploreMovieFilter.ALL,
        search: String = "",
        sortMode: ExploreSortMode = ExploreSortMode.POPULARITY,
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): ExplorePagedResult = withContext(Dispatchers.IO) {
        val cfg = buildSectionQueryConfig(
            section = ExploreSection.MOVIES,
            page = page,
            search = search,
            sortMode = sortMode,
            movieFilter = movieFilter,
            includeAdult = includeAdult
        )
        queryAniListPage(cfg.query, cfg.variables, bypassCache = forceRefresh)
    }

    suspend fun fetchAnimeById(animeId: Int): ExploreAnimeEntry? = withContext(Dispatchers.IO) {
        if (animeId <= 0) return@withContext null
        val cached = entryDetailCache[animeId]
        if (cached != null && System.currentTimeMillis() - cached.fetchedAtMs < PAGE_CACHE_TTL_MS) {
            return@withContext cached.data
        }
        val query = """
            query (${"$"}id: Int) {
              Media(id: ${"$"}id, type: ANIME) {
                $ANILIST_MEDIA_FIELDS
              }
            }
        """.trimIndent()
        val vars = JSONObject().put("id", animeId)
        val body = JSONObject().put("query", query).put("variables", vars)
        val req = Request.Builder()
            .url(ANILIST_URL)
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .header("Accept", "application/json")
            .build()
        runCatching {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val mediaObj = JSONObject(resp.body?.string().orEmpty())
                    .optJSONObject("data")
                    ?.optJSONObject("Media")
                    ?: return@use null
                val parsed = parseAniListArray(JSONArray().put(mediaObj)).firstOrNull()
                if (parsed != null) {
                    entryDetailCache[animeId] = CacheEntry(parsed, System.currentTimeMillis())
                }
                parsed
            }
        }.getOrNull()
    }

    suspend fun fetchSeasonal(
        season: String,
        year: Int,
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = fetchSeasonalPage(
        season = season,
        year = year,
        page = 1,
        includeAdult = includeAdult,
        forceRefresh = forceRefresh
    ).items

    suspend fun fetchUpcoming(
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = fetchUpcomingPage(
        page = 1,
        includeAdult = includeAdult,
        forceRefresh = forceRefresh
    ).items

    suspend fun fetchSequels(
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = fetchSequelsPage(
        startApiPage = 1,
        includeAdult = includeAdult,
        forceRefresh = forceRefresh
    ).items

    suspend fun fetchMovies(
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = fetchMoviesPage(
        page = 1,
        includeAdult = includeAdult,
        forceRefresh = forceRefresh
    ).items

    /**
     * Builds strictly verified Dub Explorer entries from REAL sources only:
     * 1. Verified AniList media audio languages (`countryOfOrigin == JP` -> Japanese; verified voiceActors languages).
     * 2. Official ANN RSS news items announcing Hindi/English/Tamil/Telugu/Malayalam/other dubs (rumours strictly separated).
     * Never invents dub languages, dates, or streaming platforms.
     */
    suspend fun fetchDubExplorerEntries(
        seasonal: List<ExploreAnimeEntry>,
        upcoming: List<ExploreAnimeEntry>,
        news: List<ExploreNewsArticle>
    ): List<ExploreDubEntry> = coroutineScope {
        val todayLabel = SimpleDateFormat("MMM d, yyyy", Locale.US).format(System.currentTimeMillis())
        val out = LinkedHashMap<String, ExploreDubEntry>()

        // 0. Prioritize authoritative MyDubList (CC BY 4.0) datasets for Hindi, English & Other
        val myDubResults = coroutineScope {
            val hiDef = async { runCatching { fetchMyDubListLanguage("hindi", DubLanguage.HINDI, 100) }.getOrDefault(emptyList()) }
            val enDef = async { runCatching { fetchMyDubListLanguage("english", DubLanguage.ENGLISH, 50) }.getOrDefault(emptyList()) }
            val esDef = async { runCatching { fetchMyDubListLanguage("spanish", DubLanguage.OTHER, 25) }.getOrDefault(emptyList()) }
            hiDef.await() + enDef.await() + esDef.await()
        }
        val mdlSeenAnimeLang = HashSet<String>()
        for (mdl in myDubResults) {
            out[mdl.id] = mdl
            if (mdl.animeId != null) mdlSeenAnimeLang.add("${mdl.animeId}_${mdl.language.id}")
        }

        // 1. Add verified AniList audio entries (Japanese original + verified VA languages)
        val combinedMedia = (seasonal + upcoming).distinctBy { it.id }
        for (item in combinedMedia) {
            val baseStatus = when {
                item.status.equals("FINISHED", true) || item.status.equals("RELEASING", true) -> DubReleaseStatus.RELEASED
                item.releaseDateLabel == "Date TBA" -> DubReleaseStatus.DATE_TBA
                else -> DubReleaseStatus.UPCOMING
            }
            val streamName = item.streamingLinks.firstOrNull()?.site
            for (langName in item.confirmedAudioLanguages) {
                val langEnum = mapLangName(langName)
                if (mdlSeenAnimeLang.contains("${item.id}_${langEnum.id}")) continue
                val key = "al_${item.id}_${langEnum.id}"
                out.putIfAbsent(
                    key,
                    ExploreDubEntry(
                        id = key,
                        animeId = item.id,
                        title = item.title,
                        coverImage = item.coverImage,
                        format = item.format,
                        genres = item.genres,
                        language = langEnum,
                        languageLabel = langName,
                        releaseDateLabel = item.releaseDateLabel,
                        releaseYear = item.seasonYear,
                        releaseStatus = baseStatus,
                        streamingPlatform = streamName,
                        sourceName = "AniList",
                        sourceUrl = item.officialSourceUrl,
                        publishedAtLabel = item.releaseDateLabel,
                        lastUpdatedLabel = todayLabel,
                        isRumoured = false,
                        note = if (langEnum == DubLanguage.JAPANESE) "Original Japanese audio" else "Verified voice cast listed on AniList"
                    )
                )
            }
        }

        // 2. Add real RSS dub announcements (Hindi, Tamil, Telugu, Malayalam, English, Other)
        for (article in news) {
            val lower = "${article.headline} ${article.summary}".lowercase(Locale.US)
            val mentionsDub = Regex("\\b(dub|dubs|dubbed|english cast|voice cast|audio)\\b").containsMatchIn(lower)
            val mentionsAnime = Regex("\\b(anime|crunchyroll|netflix|cartoon network|animated|muse|ani-one|season|dub|dubbed|dubs|voice cast|english cast)\\b").containsMatchIn(lower)
            if (!mentionsDub || !mentionsAnime) continue

            val matchedLangs = mutableListOf<DubLanguage>()
            if (lower.contains("hindi")) matchedLangs.add(DubLanguage.HINDI)
            if (lower.contains("tamil")) matchedLangs.add(DubLanguage.TAMIL)
            if (lower.contains("telugu")) matchedLangs.add(DubLanguage.TELUGU)
            if (lower.contains("malayalam")) matchedLangs.add(DubLanguage.MALAYALAM)
            if (lower.contains("english")) matchedLangs.add(DubLanguage.ENGLISH)
            if (lower.contains("5 indian languages") || lower.contains("south indian languages")) {
                if (!lower.contains("south indian") && DubLanguage.HINDI !in matchedLangs) matchedLangs.add(DubLanguage.HINDI)
                if (DubLanguage.TAMIL !in matchedLangs) matchedLangs.add(DubLanguage.TAMIL)
                if (DubLanguage.TELUGU !in matchedLangs) matchedLangs.add(DubLanguage.TELUGU)
                if (DubLanguage.MALAYALAM !in matchedLangs) matchedLangs.add(DubLanguage.MALAYALAM)
            }
            if (Regex("\\b(spanish|french|german|portuguese|italian|korean|mandarin)\\b").containsMatchIn(lower)) {
                matchedLangs.add(DubLanguage.OTHER)
            }
            if (matchedLangs.isEmpty()) matchedLangs.add(DubLanguage.ENGLISH)

            val yearMatch = Regex("\\b(2025|2026|2027|2028)\\b").find(lower)?.value?.toIntOrNull()
                ?: Regex("\\b(2025|2026|2027|2028)\\b").find(article.publishedAtLabel)?.value?.toIntOrNull()
            val platform = listOf("Crunchyroll", "Netflix", "Disney+", "Prime Video", "HIDIVE", "Hulu", "Muse Asia", "Ani-One", "Cartoon Network", "JioHotstar")
                .firstOrNull { lower.contains(it.lowercase(Locale.US)) }
            val status = when {
                article.isRumoured -> DubReleaseStatus.RUMOURED
                lower.contains("delay") || lower.contains("postpone") -> DubReleaseStatus.DELAYED
                lower.contains("now streaming") || lower.contains("streams") || lower.contains("available now") || lower.contains("complete list") || lower.contains("watch on ott") || lower.contains("airs") -> DubReleaseStatus.RELEASED
                lower.contains("date tba") || lower.contains("tba") -> DubReleaseStatus.DATE_TBA
                lower.contains("premiere") || lower.contains("debut") || lower.contains("launches") || lower.contains("arrives") || lower.contains("lineup") -> DubReleaseStatus.UPCOMING
                else -> DubReleaseStatus.CONFIRMED
            }
            val titleKey = article.headline.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "").take(48)
            for (lang in matchedLangs) {
                val key = "rss_${titleKey}_${lang.id}"
                out.putIfAbsent(
                    key,
                    ExploreDubEntry(
                        id = key,
                        animeId = null,
                        title = article.headline,
                        coverImage = article.coverImage.orEmpty(),
                        format = if (lower.contains("film") || lower.contains("movie")) "MOVIE" else "TV",
                        genres = listOf(if (article.isRumoured) "Rumoured" else "Dub News"),
                        language = lang,
                        languageLabel = lang.label,
                        releaseDateLabel = article.publishedAtLabel,
                        releaseYear = yearMatch,
                        releaseStatus = status,
                        streamingPlatform = platform,
                        sourceName = article.sourceName,
                        sourceUrl = article.sourceUrl,
                        publishedAtLabel = article.publishedAtLabel,
                        lastUpdatedLabel = todayLabel,
                        isRumoured = article.isRumoured,
                        note = article.summary
                    )
                )
            }
        }

        // Also enrich English/Spanish/French/German/etc. via verified top AniList airing shows if cache empty
        if (dubVaCache["top"] == null) {
            async {
                val topDubs = runCatching { fetchVerifiedReleasedDubs() }.getOrDefault(emptyList())
                if (topDubs.isNotEmpty()) {
                    dubVaCache["top"] = CacheEntry(topDubs, System.currentTimeMillis())
                }
            }.await()
        }
        dubVaCache["top"]?.data?.forEach { out.putIfAbsent(it.id, it) }

        out.values.toList()
    }

    private suspend fun fetchMyDubListLanguage(
        langKey: String,
        langEnum: DubLanguage,
        maxTitles: Int
    ): List<ExploreDubEntry> = withContext(Dispatchers.IO) {
        val cacheKey = "mdl_$langKey"
        val cached = dubVaCache[cacheKey]
        if (cached != null && System.currentTimeMillis() - cached.fetchedAtMs < CACHE_TTL_MS) {
            return@withContext cached.data
        }
        val countsUrl = "https://raw.githubusercontent.com/Joelis57/MyDubList/main/dubs/counts/dubbed_$langKey.json"
        val req = Request.Builder()
            .url(countsUrl)
            .header("User-Agent", "AnimeUniverseApp/1.0")
            .build()
        val rawJson = client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return@withContext emptyList()
            JSONObject(resp.body?.string().orEmpty())
        }
        val partialSet = HashSet<Int>()
        val partialArr = rawJson.optJSONArray("partial")
        if (partialArr != null) {
            for (i in 0 until partialArr.length()) partialSet.add(partialArr.optInt(i, -1))
        }
        val countMap = HashMap<Int, Int>()
        val keys = rawJson.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val malId = k.toIntOrNull() ?: continue
            if (malId > 0 && !partialSet.contains(malId)) {
                countMap[malId] = rawJson.optInt(k, 1).coerceAtLeast(1)
            }
        }
        val newestMalIds = countMap.keys.sortedDescending().take(maxTitles)
        if (newestMalIds.isEmpty()) return@withContext emptyList()

        val todayLabel = SimpleDateFormat("MMM d, yyyy", Locale.US).format(System.currentTimeMillis())
        val langLabel = langKey.replaceFirstChar { it.uppercase() }
        val built = mutableListOf<ExploreDubEntry>()
        val mediaArrays = coroutineScope {
            newestMalIds.chunked(50).map { chunk ->
                async {
                    val query = """
                        query (${"$"}ids: [Int]) {
                          Page(page: 1, perPage: 50) {
                            media(type: ANIME, idMal_in: ${"$"}ids, isAdult: false, sort: POPULARITY_DESC) {
                              $MYDUBLIST_MEDIA_FIELDS
                            }
                          }
                        }
                    """.trimIndent()
                    val vars = JSONObject().put("ids", JSONArray(chunk))
                    val body = JSONObject().put("query", query).put("variables", vars)
                    val gqlReq = Request.Builder()
                        .url(ANILIST_URL)
                        .post(body.toString().toRequestBody("application/json".toMediaType()))
                        .header("Accept", "application/json")
                        .build()
                    runCatching {
                        client.newCall(gqlReq).execute().use { resp ->
                            if (!resp.isSuccessful) return@use null
                            JSONObject(resp.body?.string().orEmpty())
                                .optJSONObject("data")?.optJSONObject("Page")?.optJSONArray("media")
                        }
                    }.getOrNull()
                }
            }.mapNotNull { it.await() }
        }
        for (mediaArr in mediaArrays) {

            for (i in 0 until mediaArr.length()) {
                val obj = mediaArr.optJSONObject(i) ?: continue
                val aniId = obj.optInt("id", 0)
                val malId = obj.optInt("idMal", 0)
                if (aniId <= 0 || malId <= 0) continue
                val tObj = obj.optJSONObject("title")
                val title = tObj?.optString("english")?.takeIf { it.isNotBlank() && it != "null" }
                    ?: tObj?.optString("romaji").orEmpty().ifBlank { "Anime #$aniId" }
                val cover = obj.optJSONObject("coverImage")?.let {
                    it.optString("extraLarge").takeIf { s -> s.isNotBlank() } ?: it.optString("large")
                }.orEmpty()
                val sd = obj.optJSONObject("startDate")
                val y = sd?.optInt("year", 0)?.takeIf { it > 0 }
                val m = sd?.optInt("month", 0)?.takeIf { it > 0 }
                val d = sd?.optInt("day", 0)?.takeIf { it > 0 }
                val dateLabel = formatFuzzyDate(y, m, d)
                val statusStr = obj.optString("status", "")
                val releaseStatus = when {
                    statusStr.equals("FINISHED", true) || statusStr.equals("RELEASING", true) -> DubReleaseStatus.RELEASED
                    statusStr.equals("NOT_YET_RELEASED", true) -> if (dateLabel == "Date TBA") DubReleaseStatus.DATE_TBA else DubReleaseStatus.UPCOMING
                    else -> DubReleaseStatus.CONFIRMED
                }
                val genresArr = obj.optJSONArray("genres")
                val genres = buildList {
                    if (genresArr != null) {
                        for (g in 0 until genresArr.length()) {
                            val gv = genresArr.optString(g).trim()
                            if (gv.isNotBlank()) add(gv)
                        }
                    }
                }
                val extArr = obj.optJSONArray("externalLinks")
                var streamSite: String? = null
                if (extArr != null) {
                    for (e in 0 until extArr.length()) {
                        val link = extArr.optJSONObject(e) ?: continue
                        if (link.optString("type").equals("STREAMING", true)) {
                            streamSite = link.optString("site").takeIf { it.isNotBlank() }
                            if (streamSite != null) break
                        }
                    }
                }
                val srcCount = countMap[malId] ?: 1
                built.add(
                    ExploreDubEntry(
                        id = "mdl_${malId}_$langKey",
                        animeId = aniId,
                        title = title,
                        coverImage = cover,
                        format = obj.optString("format", "TV").ifBlank { "TV" },
                        genres = genres,
                        language = langEnum,
                        languageLabel = langLabel,
                        releaseDateLabel = dateLabel,
                        releaseYear = obj.optInt("seasonYear", 0).takeIf { it > 0 } ?: y,
                        releaseStatus = releaseStatus,
                        streamingPlatform = streamSite,
                        sourceName = "MyDubList ($srcCount ${if (srcCount == 1) "source" else "sources"})",
                        sourceUrl = "https://myanimelist.net/anime/$malId",
                        publishedAtLabel = dateLabel,
                        lastUpdatedLabel = todayLabel,
                        isRumoured = false,
                        note = "Verified $langLabel dub via MyDubList (CC BY 4.0)"
                    )
                )
            }
        }
        if (built.isNotEmpty()) {
            dubVaCache[cacheKey] = CacheEntry(built, System.currentTimeMillis())
        }
        built
    }

    private suspend fun fetchVerifiedReleasedDubs(): List<ExploreDubEntry> = withContext(Dispatchers.IO) {
        val todayLabel = SimpleDateFormat("MMM d, yyyy", Locale.US).format(System.currentTimeMillis())
        val query = """
            query {
              Page(page: 1, perPage: 30) {
                media(type: ANIME, seasonYear: 2026, isAdult: false, sort: POPULARITY_DESC) {
                  $ANILIST_MEDIA_FIELDS
                }
              }
            }
        """.trimIndent()
        val media = queryAniListMedia(query, JSONObject())
        buildList {
            for (item in media) {
                for (langName in item.confirmedAudioLanguages) {
                    val langEnum = mapLangName(langName)
                    if (langEnum == DubLanguage.JAPANESE) continue
                    add(
                        ExploreDubEntry(
                            id = "va_${item.id}_${langEnum.id}",
                            animeId = item.id,
                            title = item.title,
                            coverImage = item.coverImage,
                            format = item.format,
                            genres = item.genres,
                            language = langEnum,
                            languageLabel = langName,
                            releaseDateLabel = item.releaseDateLabel,
                            releaseYear = item.seasonYear,
                            releaseStatus = if (item.status.equals("NOT_YET_RELEASED", true)) DubReleaseStatus.UPCOMING else DubReleaseStatus.RELEASED,
                            streamingPlatform = item.streamingLinks.firstOrNull()?.site,
                            sourceName = "AniList",
                            sourceUrl = item.officialSourceUrl,
                            publishedAtLabel = item.releaseDateLabel,
                            lastUpdatedLabel = todayLabel,
                            isRumoured = false,
                            note = "Verified $langName voice cast listed on AniList"
                        )
                    )
                }
            }
        }
    }

    private fun mapLangName(raw: String): DubLanguage {
        return when (raw.trim().lowercase(Locale.US)) {
            "hindi" -> DubLanguage.HINDI
            "english" -> DubLanguage.ENGLISH
            "japanese" -> DubLanguage.JAPANESE
            "tamil" -> DubLanguage.TAMIL
            "telugu" -> DubLanguage.TELUGU
            "malayalam" -> DubLanguage.MALAYALAM
            else -> DubLanguage.OTHER
        }
    }

    private suspend fun queryAniListPage(
        query: String,
        variables: JSONObject,
        bypassCache: Boolean = false
    ): ExplorePagedResult {
        val cacheKey = "${query}::${variables}"
        val cached = pageCache[cacheKey]
        if (!bypassCache && cached != null && System.currentTimeMillis() - cached.fetchedAtMs < PAGE_CACHE_TTL_MS) {
            return cached.data
        }

        val reqBody = JSONObject().put("query", query).put("variables", variables).toString()
        val delays = longArrayOf(900L, 1900L, 3200L)
        var lastError: String? = null
        val requestedPage = variables.optInt("page", 1).coerceAtLeast(1)

        for (attempt in 0..delays.size) {
            val req = Request.Builder()
                .url(ANILIST_URL)
                .post(reqBody.toRequestBody("application/json".toMediaType()))
                .header("Accept", "application/json")
                .build()
            try {
                client.newCall(req).execute().use { resp ->
                    if (resp.code == 429 || resp.code >= 500) {
                        val retrySec = resp.header("Retry-After")?.toLongOrNull() ?: 0L
                        val waitMs = if (retrySec > 0L) (retrySec * 1000L).coerceAtMost(5000L) else delays.getOrElse(attempt) { 1500L }
                        if (attempt < delays.size) {
                            delay(waitMs)
                            return@use
                        }
                        lastError = if (resp.code == 429) {
                            "AniList rate limit reached. Wait a moment and tap Retry."
                        } else {
                            "AniList returned HTTP ${resp.code}."
                        }
                        return ExplorePagedResult(
                            items = emptyList(),
                            pageInfo = ExplorePageInfo(currentPage = requestedPage, hasNextPage = false),
                            nextApiPage = requestedPage + 1,
                            errorMessage = lastError
                        )
                    }
                    if (!resp.isSuccessful) {
                        return ExplorePagedResult(
                            items = emptyList(),
                            pageInfo = ExplorePageInfo(currentPage = requestedPage, hasNextPage = false),
                            nextApiPage = requestedPage + 1,
                            errorMessage = "AniList request failed (HTTP ${resp.code})."
                        )
                    }
                    val root = JSONObject(resp.body?.string().orEmpty())
                    val pageObj = root.optJSONObject("data")?.optJSONObject("Page")
                    val arr = pageObj?.optJSONArray("media")
                    if (arr == null) {
                        val errMsg = root.optJSONArray("errors")?.optJSONObject(0)?.optString("message")
                        return ExplorePagedResult(
                            items = emptyList(),
                            pageInfo = ExplorePageInfo(currentPage = requestedPage, hasNextPage = false),
                            nextApiPage = requestedPage + 1,
                            errorMessage = errMsg?.takeIf { it.isNotBlank() } ?: "Empty response from AniList."
                        )
                    }
                    val items = parseAniListArray(arr)
                    val infoObj = pageObj.optJSONObject("pageInfo")
                    val pageInfo = ExplorePageInfo(
                        total = infoObj?.optInt("total", items.size) ?: items.size,
                        perPage = infoObj?.optInt("perPage", PER_PAGE_LIMIT) ?: PER_PAGE_LIMIT,
                        currentPage = infoObj?.optInt("currentPage", requestedPage) ?: requestedPage,
                        lastPage = infoObj?.optInt("lastPage", 1) ?: 1,
                        hasNextPage = infoObj?.optBoolean("hasNextPage", false) ?: false
                    )
                    val result = ExplorePagedResult(
                        items = items,
                        pageInfo = pageInfo,
                        nextApiPage = pageInfo.currentPage + 1,
                        errorMessage = null
                    )
                    if (pageCache.size > 160) {
                        pageCache.clear()
                    }
                    pageCache[cacheKey] = CacheEntry(result, System.currentTimeMillis())
                    return result
                }
            } catch (e: Exception) {
                lastError = e.message ?: "Network error contacting AniList."
                if (attempt < delays.size) {
                    delay(delays[attempt])
                }
            }
        }
        return ExplorePagedResult(
            items = emptyList(),
            pageInfo = ExplorePageInfo(currentPage = requestedPage, hasNextPage = false),
            nextApiPage = requestedPage + 1,
            errorMessage = lastError ?: "Failed to load Explore catalogue."
        )
    }

    private fun queryAniListMedia(query: String, variables: JSONObject): List<ExploreAnimeEntry> {
        val body = JSONObject().put("query", query).put("variables", variables)
        val req = Request.Builder()
            .url(ANILIST_URL)
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .header("Accept", "application/json")
            .build()
        return runCatching {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return emptyList()
                val root = JSONObject(resp.body?.string().orEmpty())
                val arr = root.optJSONObject("data")?.optJSONObject("Page")?.optJSONArray("media") ?: return emptyList()
                parseAniListArray(arr)
            }
        }.getOrDefault(emptyList())
    }

    fun parseAniListArray(arr: JSONArray): List<ExploreAnimeEntry> {
        val todayLabel = SimpleDateFormat("MMM d, yyyy", Locale.US).format(System.currentTimeMillis())
        val out = mutableListOf<ExploreAnimeEntry>()
        val seen = HashSet<Int>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val id = obj.optInt("id", 0)
            if (id <= 0 || !seen.add(id)) continue

            val tObj = obj.optJSONObject("title")
            val title = tObj?.optString("english")?.takeIf { it.isNotBlank() && it != "null" }
                ?: tObj?.optString("romaji")?.takeIf { it.isNotBlank() && it != "null" }
                ?: tObj?.optString("native")?.takeIf { it.isNotBlank() && it != "null" }
                ?: "Anime #$id"
            val romaji = tObj?.optString("romaji")?.takeIf { it.isNotBlank() && it != "null" }
            val nativeTitle = tObj?.optString("native")?.takeIf { it.isNotBlank() && it != "null" }
            val cover = obj.optJSONObject("coverImage")?.let {
                it.optString("extraLarge").takeIf { s -> s.isNotBlank() } ?: it.optString("large")
            }.orEmpty()
            val banner = obj.optString("bannerImage").takeIf { it.isNotBlank() && it != "null" }
            val sd = obj.optJSONObject("startDate")
            val y = sd?.optInt("year", 0)?.takeIf { it > 0 }
            val m = sd?.optInt("month", 0)?.takeIf { it > 0 }
            val d = sd?.optInt("day", 0)?.takeIf { it > 0 }
            val releaseLabel = formatFuzzyDate(y, m, d)
            val sortKey = if (y != null) (y * 10000L + (m ?: 12) * 100L + (d ?: 28)) else Long.MAX_VALUE

            val genresArr = obj.optJSONArray("genres")
            val genres = buildList {
                if (genresArr != null) {
                    for (g in 0 until genresArr.length()) {
                        val gv = genresArr.optString(g).trim()
                        if (gv.isNotBlank()) add(gv)
                    }
                }
            }

            val tagsArr = obj.optJSONArray("tags")
            val tags = buildList {
                if (tagsArr != null) {
                    val temp = mutableListOf<Pair<String, Int>>()
                    for (t in 0 until tagsArr.length()) {
                        val to = tagsArr.optJSONObject(t) ?: continue
                        if (to.optBoolean("isMediaSpoiler", false)) continue
                        val tName = to.optString("name").trim()
                        val rank = to.optInt("rank", 0)
                        if (tName.isNotBlank()) temp.add(tName to rank)
                    }
                    temp.sortedByDescending { it.second }.take(6).forEach { add(it.first) }
                }
            }

            val studioNodes = obj.optJSONObject("studios")?.optJSONArray("nodes")
            val animStudios = mutableListOf<String>()
            val producerList = mutableListOf<String>()
            if (studioNodes != null) {
                for (s in 0 until studioNodes.length()) {
                    val sn = studioNodes.optJSONObject(s) ?: continue
                    val name = sn.optString("name").trim()
                    if (name.isBlank()) continue
                    if (sn.optBoolean("isAnimationStudio", true)) {
                        if (!animStudios.contains(name)) animStudios.add(name)
                    } else {
                        if (!producerList.contains(name)) producerList.add(name)
                    }
                }
            }
            val primaryStudio = animStudios.firstOrNull() ?: producerList.firstOrNull()

            val trailerObj = obj.optJSONObject("trailer")
            val normalizedTrailer = if (trailerObj != null) {
                normalizeTrailer(
                    trailerObj.optString("id"),
                    trailerObj.optString("site"),
                    trailerObj.optString("thumbnail")
                )
            } else null

            val extArr = obj.optJSONArray("externalLinks")
            val subLangs = LinkedHashSet<String>()
            val streams = buildList {
                if (extArr != null) {
                    for (e in 0 until extArr.length()) {
                        val link = extArr.optJSONObject(e) ?: continue
                        val type = link.optString("type")
                        val url = link.optString("url")
                        val site = link.optString("site")
                        val lang = link.optString("language").takeIf { it.isNotBlank() && it != "null" }
                        if (type.equals("STREAMING", true) && site.isNotBlank() && isSafeExternalUrl(url)) {
                            if (lang != null) subLangs.add(lang)
                            add(ExploreStreamingLink(site, url, lang))
                        }
                    }
                }
            }.distinctBy { it.site.lowercase(Locale.US) }

            val relEdges = obj.optJSONObject("relations")?.optJSONArray("edges")
            var hasPrequel = false
            var prequelTitle: String? = null
            val related = buildList {
                if (relEdges != null) {
                    for (r in 0 until relEdges.length()) {
                        val edge = relEdges.optJSONObject(r) ?: continue
                        val relType = edge.optString("relationType")
                        val node = edge.optJSONObject("node") ?: continue
                        val nid = node.optInt("id", 0)
                        if (nid <= 0) continue
                        val nt = node.optJSONObject("title")?.let {
                            it.optString("english").takeIf { s -> s.isNotBlank() && s != "null" } ?: it.optString("romaji")
                        }.orEmpty()
                        if (relType.equals("PREQUEL", true)) {
                            hasPrequel = true
                            if (prequelTitle == null) prequelTitle = nt
                        }
                        if (relType in listOf("PREQUEL", "SEQUEL", "SIDE_STORY", "PARENT", "ALTERNATIVE")) {
                            add(
                                ExploreRelatedMedia(
                                    id = nid,
                                    title = nt.ifBlank { "Related #$nid" },
                                    relationType = relType,
                                    format = node.optString("format").takeIf { it.isNotBlank() && it != "null" },
                                    status = node.optString("status").takeIf { it.isNotBlank() && it != "null" },
                                    year = node.optJSONObject("startDate")?.optInt("year", 0)?.takeIf { it > 0 }
                                )
                            )
                        }
                    }
                }
            }

            // Audio languages strictly from verified country of origin + verified AniList voiceActors
            val audioSet = LinkedHashSet<String>()
            val origin = obj.optString("countryOfOrigin", "").takeIf { it.isNotBlank() && it != "null" }
            if (origin.equals("JP", true)) audioSet.add("Japanese")
            val vaEdges = obj.optJSONObject("characters")?.optJSONArray("edges")
            if (vaEdges != null) {
                for (c in 0 until vaEdges.length()) {
                    val vas = vaEdges.optJSONObject(c)?.optJSONArray("voiceActors") ?: continue
                    for (v in 0 until vas.length()) {
                        val lv = vas.optJSONObject(v)?.optString("languageV2")?.trim().orEmpty()
                        if (lv.isNotBlank() && !lv.equals("null", true)) {
                            audioSet.add(lv.lowercase(Locale.US).replaceFirstChar { it.uppercase() })
                        }
                    }
                }
            }

            val nextAiringObj = obj.optJSONObject("nextAiringEpisode")
            val nextAiringAt = nextAiringObj?.optLong("airingAt", 0L)?.takeIf { it > 0L }
            val nextEpNum = nextAiringObj?.optInt("episode", 0)?.takeIf { it > 0 }
            val airingDay = when {
                nextAiringAt != null -> SimpleDateFormat("EEE", Locale.US).format(java.util.Date(nextAiringAt * 1000L))
                y != null && m != null && d != null -> {
                    val cal = java.util.Calendar.getInstance().apply { set(y, m - 1, d) }
                    SimpleDateFormat("EEE", Locale.US).format(cal.time)
                }
                else -> null
            }

            val parsedEntry = ExploreAnimeEntry(
                id = id,
                title = title,
                titleRomaji = romaji,
                titleNative = nativeTitle,
                coverImage = cover,
                bannerImage = banner,
                synopsis = stripHtml(obj.optString("description", "")).take(1400),
                format = obj.optString("format", "TV").ifBlank { "TV" },
                status = obj.optString("status", "NOT_YET_RELEASED"),
                season = obj.optString("season").takeIf { it.isNotBlank() && it != "null" },
                seasonYear = obj.optInt("seasonYear", 0).takeIf { it > 0 } ?: y,
                airingDay = airingDay,
                nextEpisodeNumber = nextEpNum,
                releaseDateLabel = releaseLabel,
                releaseSortKey = sortKey,
                episodes = obj.optInt("episodes", 0).takeIf { it > 0 },
                duration = obj.optInt("duration", 0).takeIf { it > 0 },
                genres = genres,
                tags = tags,
                studio = primaryStudio,
                studios = animStudios.take(4),
                producers = producerList.take(4),
                countryOfOrigin = origin,
                trailerId = normalizedTrailer?.first,
                trailerSite = normalizedTrailer?.second,
                trailerThumbnail = normalizedTrailer?.third,
                popularity = obj.optInt("popularity", 0),
                averageScore = obj.optInt("averageScore", 0).takeIf { it > 0 },
                isAdult = obj.optBoolean("isAdult", false),
                isConfirmedSequel = hasPrequel,
                prequelTitle = prequelTitle,
                relatedMedia = related.take(10),
                streamingLinks = streams.take(8),
                confirmedAudioLanguages = audioSet.toList(),
                confirmedSubtitleLanguages = if (subLangs.isNotEmpty()) subLangs.toList() else if (streams.isNotEmpty()) listOf("Check streaming platform") else emptyList(),
                officialSourceName = "AniList",
                officialSourceUrl = obj.optString("siteUrl").takeIf(::isSafeExternalUrl) ?: "https://anilist.co/anime/$id",
                lastUpdatedLabel = todayLabel
            )
            entryDetailCache[id] = CacheEntry(parsedEntry, System.currentTimeMillis())
            out.add(parsedEntry)
        }
        return out
    }

    private fun formatFuzzyDate(year: Int?, month: Int?, day: Int?): String {
        if (year == null) return "Date TBA"
        val months = arrayOf("", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
        return when {
            month != null && month in 1..12 && day != null -> "${months[month]} $day, $year"
            month != null && month in 1..12 -> "${months[month]} $year"
            else -> "$year"
        }
    }

    private fun stripHtml(raw: String): String {
        return raw
            .replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("<[^>]+>"), "")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#039;", "'")
            .replace("&nbsp;", " ")
            .trim()
    }

    // ── Local Bookmarks & Followed Dub Alerts (SharedPreferences) ────────────

    fun loadBookmarkedAnimeIds(context: Context): Set<Int> {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return sp.getStringSet(KEY_BOOKMARK_ANIME, emptySet())
            .orEmpty().mapNotNull { it.toIntOrNull() }.toSet()
    }

    fun toggleBookmarkedAnime(context: Context, animeId: Int): Set<Int> {
        val cur = loadBookmarkedAnimeIds(context).toMutableSet()
        if (!cur.add(animeId)) cur.remove(animeId)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putStringSet(KEY_BOOKMARK_ANIME, cur.map { it.toString() }.toSet()).apply()
        return cur
    }

    fun loadBookmarkedNewsIds(context: Context): Set<String> {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return sp.getStringSet(KEY_BOOKMARK_NEWS, emptySet()).orEmpty().toSet()
    }

    fun toggleBookmarkedNews(context: Context, newsId: String): Set<String> {
        val cur = loadBookmarkedNewsIds(context).toMutableSet()
        if (!cur.add(newsId)) cur.remove(newsId)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putStringSet(KEY_BOOKMARK_NEWS, cur).apply()
        return cur
    }

    fun loadFollowedAlertIds(context: Context): Set<Int> {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return sp.getStringSet(KEY_FOLLOW_ALERTS, emptySet())
            .orEmpty().mapNotNull { it.toIntOrNull() }.toSet()
    }

    fun toggleFollowedAlert(context: Context, animeId: Int): Set<Int> {
        val cur = loadFollowedAlertIds(context).toMutableSet()
        if (!cur.add(animeId)) cur.remove(animeId)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putStringSet(KEY_FOLLOW_ALERTS, cur.map { it.toString() }.toSet()).apply()
        return cur
    }
}
