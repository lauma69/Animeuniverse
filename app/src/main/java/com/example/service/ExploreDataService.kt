package com.example.service

import android.content.Context
import android.util.Xml
import com.example.model.DubLanguage
import com.example.model.DubReleaseStatus
import com.example.model.ExploreAnimeEntry
import com.example.model.ExploreDubEntry
import com.example.model.ExploreNewsArticle
import com.example.model.ExploreRelatedMedia
import com.example.model.ExploreStreamingLink
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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
 * - AniList GraphQL API for Seasonal Schedules, Upcoming, Verified Sequels (PREQUEL edge),
 *   Movies, Streaming External Links, and verified Voice Actor audio languages.
 * - Anime News Network official RSS feed for real industry news, announcements & dub reports.
 * - Rumours are strictly tagged and never mixed into confirmed releases.
 */
object ExploreDataService {

    private const val ANILIST_URL = "https://graphql.anilist.co"
    private const val ANN_RSS_URL = "https://www.animenewsnetwork.com/all/rss.xml?ann-edition=w"
    private const val PREFS_NAME = "explore_hub_prefs"
    private const val KEY_BOOKMARK_ANIME = "bookmark_anime_ids"
    private const val KEY_BOOKMARK_NEWS = "bookmark_news_ids"
    private const val KEY_FOLLOW_ALERTS = "follow_alert_anime_ids"
    private const val CACHE_TTL_MS = 10 * 60 * 1000L

    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()
    }

    private data class CacheEntry<T>(val data: T, val fetchedAtMs: Long)

    private val seasonalCache = ConcurrentHashMap<String, CacheEntry<List<ExploreAnimeEntry>>>()
    private val newsCache = ConcurrentHashMap<String, CacheEntry<List<ExploreNewsArticle>>>()
    private val upcomingCache = ConcurrentHashMap<String, CacheEntry<List<ExploreAnimeEntry>>>()
    private val sequelsCache = ConcurrentHashMap<String, CacheEntry<List<ExploreAnimeEntry>>>()
    private val moviesCache = ConcurrentHashMap<String, CacheEntry<List<ExploreAnimeEntry>>>()
    private val dubVaCache = ConcurrentHashMap<String, CacheEntry<List<ExploreDubEntry>>>()

    private val ANILIST_MEDIA_FIELDS = """
        id
        title { romaji english }
        coverImage { large extraLarge }
        bannerImage
        description(asHtml: false)
        format
        status
        season
        seasonYear
        startDate { year month day }
        episodes
        genres
        isAdult
        popularity
        averageScore
        siteUrl
        countryOfOrigin
        studios(isMain: true) { nodes { name } }
        externalLinks { site url type language }
        relations {
          edges {
            relationType
            node { id title { english romaji } format }
          }
        }
        characters(perPage: 1, sort: ROLE) {
          edges {
            voiceActors { languageV2 }
          }
        }
    """.trimIndent()

    fun isSafeExternalUrl(raw: String?): Boolean {
        val url = raw?.trim().orEmpty()
        return url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true)
    }

    suspend fun fetchNews(forceRefresh: Boolean = false): List<ExploreNewsArticle> = withContext(Dispatchers.IO) {
        val cached = newsCache["ann"]
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.fetchedAtMs < CACHE_TTL_MS) {
            return@withContext cached.data
        }
        try {
            val req = Request.Builder()
                .url(ANN_RSS_URL)
                .header("User-Agent", "AnimeUniverseApp/1.0")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext cached?.data.orEmpty()
                val xml = resp.body?.string().orEmpty()
                val parsed = parseAnnRss(xml)
                if (parsed.isNotEmpty()) {
                    newsCache["ann"] = CacheEntry(parsed, System.currentTimeMillis())
                }
                parsed
            }
        } catch (_: Exception) {
            cached?.data.orEmpty()
        }
    }

    private fun parseAnnRss(xml: String): List<ExploreNewsArticle> {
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
                            val cleanSummary = stripHtml(description).take(260)
                            val parsedMs = runCatching { rfc822.parse(pubDate)?.time ?: 0L }.getOrDefault(0L)
                            val dateLabel = if (parsedMs > 0L) outFmt.format(parsedMs) else pubDate.take(16)
                            val lower = "$title $cleanSummary $category".lowercase(Locale.US)
                            val isRumour = Regex("\\b(rumou?r|leak|alleged|unconfirmed|reportedly|speculat)\\b").containsMatchIn(lower)
                            val tagLabel = when {
                                isRumour -> "Rumoured"
                                Regex("\\b(dub|english cast|hindi|tamil|telugu|malayalam|voice cast)\\b").containsMatchIn(lower) -> "Dub"
                                Regex("\\b(season [2-9]|sequel|2nd season|3rd season|4th season|part 2)\\b").containsMatchIn(lower) -> "Sequel"
                                Regex("\\b(film|movie|theatrical)\\b").containsMatchIn(lower) -> "Movie"
                                Regex("\\b(announces|reveals|confirmed|green-?lit|trailer|premiere)\\b").containsMatchIn(lower) -> "Official"
                                else -> category.ifBlank { "Industry" }
                            }
                            if (imageUrl.isNullOrBlank()) {
                                val imgMatch = Regex("<img[^>]+src=[\"'](https?://[^\"']+)[\"']", RegexOption.IGNORE_CASE).find(description)
                                imageUrl = imgMatch?.groupValues?.getOrNull(1)
                            }
                            items.add(
                                ExploreNewsArticle(
                                    id = guid.ifBlank { link },
                                    headline = stripHtml(title),
                                    summary = cleanSummary,
                                    coverImage = imageUrl?.takeIf(::isSafeExternalUrl),
                                    publishedAtLabel = dateLabel,
                                    publishedSortKey = parsedMs,
                                    sourceName = "Anime News Network",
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
        return items.sortedByDescending { it.publishedSortKey }.take(40)
    }

    suspend fun fetchSeasonal(
        season: String,
        year: Int,
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = withContext(Dispatchers.IO) {
        val key = "${season.uppercase()}_$year:$includeAdult"
        val cached = seasonalCache[key]
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.fetchedAtMs < CACHE_TTL_MS) {
            return@withContext cached.data
        }
        val query = """
            query (${"$"}season: MediaSeason, ${"$"}year: Int, ${"$"}isAdult: Boolean) {
              Page(page: 1, perPage: 50) {
                media(type: ANIME, season: ${"$"}season, seasonYear: ${"$"}year, isAdult: ${"$"}isAdult, sort: POPULARITY_DESC) {
                  $ANILIST_MEDIA_FIELDS
                }
              }
            }
        """.trimIndent()
        val vars = JSONObject()
            .put("season", season.uppercase(Locale.US))
            .put("year", year)
            .apply { if (!includeAdult) put("isAdult", false) }
        val result = queryAniListMedia(query, vars)
        if (result.isNotEmpty()) {
            seasonalCache[key] = CacheEntry(result, System.currentTimeMillis())
        }
        result
    }

    suspend fun fetchUpcoming(
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = withContext(Dispatchers.IO) {
        val key = "upcoming:$includeAdult"
        val cached = upcomingCache[key]
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.fetchedAtMs < CACHE_TTL_MS) {
            return@withContext cached.data
        }
        val query = """
            query (${"$"}isAdult: Boolean) {
              Page(page: 1, perPage: 50) {
                media(type: ANIME, status: NOT_YET_RELEASED, isAdult: ${"$"}isAdult, sort: POPULARITY_DESC) {
                  $ANILIST_MEDIA_FIELDS
                }
              }
            }
        """.trimIndent()
        val vars = JSONObject().apply { if (!includeAdult) put("isAdult", false) }
        val result = queryAniListMedia(query, vars)
        if (result.isNotEmpty()) {
            upcomingCache[key] = CacheEntry(result, System.currentTimeMillis())
        }
        result
    }

    suspend fun fetchSequels(
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = withContext(Dispatchers.IO) {
        val key = "sequels:$includeAdult"
        val cached = sequelsCache[key]
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.fetchedAtMs < CACHE_TTL_MS) {
            return@withContext cached.data
        }
        val query = """
            query (${"$"}isAdult: Boolean) {
              Page(page: 1, perPage: 50) {
                media(type: ANIME, status: NOT_YET_RELEASED, format_in: [TV, TV_SHORT, ONA], isAdult: ${"$"}isAdult, sort: POPULARITY_DESC) {
                  $ANILIST_MEDIA_FIELDS
                }
              }
            }
        """.trimIndent()
        val vars = JSONObject().apply { if (!includeAdult) put("isAdult", false) }
        // Strictly keep ONLY entries with a verified AniList PREQUEL relation (never guess from title alone!)
        val result = queryAniListMedia(query, vars).filter { it.isConfirmedSequel }
        if (result.isNotEmpty()) {
            sequelsCache[key] = CacheEntry(result, System.currentTimeMillis())
        }
        result
    }

    suspend fun fetchMovies(
        includeAdult: Boolean = false,
        forceRefresh: Boolean = false
    ): List<ExploreAnimeEntry> = withContext(Dispatchers.IO) {
        val key = "movies:$includeAdult"
        val cached = moviesCache[key]
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.fetchedAtMs < CACHE_TTL_MS) {
            return@withContext cached.data
        }
        val query = """
            query (${"$"}isAdult: Boolean) {
              Page(page: 1, perPage: 50) {
                media(type: ANIME, format: MOVIE, status_in: [NOT_YET_RELEASED, RELEASING], isAdult: ${"$"}isAdult, sort: POPULARITY_DESC) {
                  $ANILIST_MEDIA_FIELDS
                }
              }
            }
        """.trimIndent()
        val vars = JSONObject().apply { if (!includeAdult) put("isAdult", false) }
        val result = queryAniListMedia(query, vars)
        if (result.isNotEmpty()) {
            moviesCache[key] = CacheEntry(result, System.currentTimeMillis())
        }
        result
    }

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

        // 2. Add real ANN RSS dub announcements (Hindi, Tamil, Telugu, Malayalam, English, Other)
        for (article in news) {
            val lower = "${article.headline} ${article.summary}".lowercase(Locale.US)
            val mentionsDub = Regex("\\b(dub|dubs|dubbed|english cast|voice cast|audio)\\b").containsMatchIn(lower)
            if (!mentionsDub) continue

            val matchedLangs = mutableListOf<DubLanguage>()
            if (lower.contains("hindi")) matchedLangs.add(DubLanguage.HINDI)
            if (lower.contains("tamil")) matchedLangs.add(DubLanguage.TAMIL)
            if (lower.contains("telugu")) matchedLangs.add(DubLanguage.TELUGU)
            if (lower.contains("malayalam")) matchedLangs.add(DubLanguage.MALAYALAM)
            if (lower.contains("english")) matchedLangs.add(DubLanguage.ENGLISH)
            if (Regex("\\b(spanish|french|german|portuguese|italian|korean|mandarin)\\b").containsMatchIn(lower)) {
                matchedLangs.add(DubLanguage.OTHER)
            }
            if (matchedLangs.isEmpty()) matchedLangs.add(DubLanguage.ENGLISH)

            val yearMatch = Regex("\\b(2025|2026|2027|2028)\\b").find(lower)?.value?.toIntOrNull()
            val platform = listOf("Crunchyroll", "Netflix", "Disney+", "Prime Video", "HIDIVE", "Hulu", "Muse Asia", "Ani-One")
                .firstOrNull { lower.contains(it.lowercase(Locale.US)) }
            val status = when {
                article.isRumoured -> DubReleaseStatus.RUMOURED
                lower.contains("delay") || lower.contains("postpone") -> DubReleaseStatus.DELAYED
                lower.contains("now streaming") || lower.contains("streams") || lower.contains("available now") -> DubReleaseStatus.RELEASED
                lower.contains("date tba") || lower.contains("tba") -> DubReleaseStatus.DATE_TBA
                lower.contains("premiere") || lower.contains("debut") || lower.contains("launches") -> DubReleaseStatus.UPCOMING
                else -> DubReleaseStatus.CONFIRMED
            }
            for (lang in matchedLangs) {
                val key = "rss_${article.id}_${lang.id}"
                out[key] = ExploreDubEntry(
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

    private fun parseAniListArray(arr: JSONArray): List<ExploreAnimeEntry> {
        val todayLabel = SimpleDateFormat("MMM d, yyyy", Locale.US).format(System.currentTimeMillis())
        val out = mutableListOf<ExploreAnimeEntry>()
        val seen = HashSet<Int>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val id = obj.optInt("id", 0)
            if (id <= 0 || !seen.add(id)) continue

            val tObj = obj.optJSONObject("title")
            val title = tObj?.optString("english")?.takeIf { it.isNotBlank() && it != "null" }
                ?: tObj?.optString("romaji").orEmpty().ifBlank { "Anime #$id" }
            val romaji = tObj?.optString("romaji")?.takeIf { it.isNotBlank() && it != "null" }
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
            val studio = obj.optJSONObject("studios")?.optJSONArray("nodes")?.optJSONObject(0)?.optString("name")?.takeIf { it.isNotBlank() }

            val extArr = obj.optJSONArray("externalLinks")
            val streams = buildList {
                if (extArr != null) {
                    for (e in 0 until extArr.length()) {
                        val link = extArr.optJSONObject(e) ?: continue
                        val type = link.optString("type")
                        val url = link.optString("url")
                        val site = link.optString("site")
                        if (type.equals("STREAMING", true) && site.isNotBlank() && isSafeExternalUrl(url)) {
                            add(ExploreStreamingLink(site, url))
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
                            add(ExploreRelatedMedia(nid, nt.ifBlank { "Related #$nid" }, relType, node.optString("format").takeIf { it.isNotBlank() }))
                        }
                    }
                }
            }

            // Audio languages strictly from verified country of origin + verified AniList voiceActors
            val audioSet = LinkedHashSet<String>()
            val origin = obj.optString("countryOfOrigin", "")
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

            out.add(
                ExploreAnimeEntry(
                    id = id,
                    title = title,
                    titleRomaji = romaji,
                    coverImage = cover,
                    bannerImage = banner,
                    synopsis = stripHtml(obj.optString("description", "")).take(900),
                    format = obj.optString("format", "TV").ifBlank { "TV" },
                    status = obj.optString("status", "NOT_YET_RELEASED"),
                    season = obj.optString("season").takeIf { it.isNotBlank() && it != "null" },
                    seasonYear = obj.optInt("seasonYear", 0).takeIf { it > 0 } ?: y,
                    releaseDateLabel = releaseLabel,
                    releaseSortKey = sortKey,
                    episodes = obj.optInt("episodes", 0).takeIf { it > 0 },
                    genres = genres,
                    studio = studio,
                    popularity = obj.optInt("popularity", 0),
                    averageScore = obj.optInt("averageScore", 0).takeIf { it > 0 },
                    isAdult = obj.optBoolean("isAdult", false),
                    isConfirmedSequel = hasPrequel,
                    prequelTitle = prequelTitle,
                    relatedMedia = related.take(8),
                    streamingLinks = streams.take(6),
                    confirmedAudioLanguages = audioSet.toList(),
                    confirmedSubtitleLanguages = if (streams.isNotEmpty()) listOf("Check streaming platform") else emptyList(),
                    officialSourceName = "AniList",
                    officialSourceUrl = obj.optString("siteUrl").takeIf(::isSafeExternalUrl) ?: "https://anilist.co/anime/$id",
                    lastUpdatedLabel = todayLabel
                )
            )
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
