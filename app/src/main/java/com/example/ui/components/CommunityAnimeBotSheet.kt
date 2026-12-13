package com.example.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.EaseInOutSine
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.example.R
import com.example.model.CommunityReview
import com.example.model.StarRatingUtils
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.widgets.ResilientPosterImage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

enum class AnimeBotMood {
    SLEEPY,
    WHAT,
    SURPRISED,
    HERE
}

private fun AnimeBotMood.drawableRes(): Int = when (this) {
    AnimeBotMood.SLEEPY -> R.drawable.bot_chibi_sleepy
    AnimeBotMood.WHAT -> R.drawable.bot_chibi_what
    AnimeBotMood.SURPRISED -> R.drawable.bot_chibi_surprised
    AnimeBotMood.HERE -> R.drawable.bot_chibi_here
}

private fun AnimeBotMood.statusLabel(isSearching: Boolean): String = when {
    isSearching -> "Scanning reviews & AniList..."
    this == AnimeBotMood.SLEEPY -> "Zzz... napping"
    this == AnimeBotMood.WHAT -> "Hmm? What anime?"
    this == AnimeBotMood.SURPRISED -> "Ooh! Listening closely!"
    this == AnimeBotMood.HERE -> "Ta-da! Found matches!"
    else -> "Ready"
}

data class BotAnimeSuggestion(
    val animeId: Int,
    val title: String,
    val coverImage: String,
    val summary: String,
    val genres: List<String>,
    val scoreText: String?,
    val episodes: Int?,
    val year: Int?,
    val matchedKeywords: List<String>,
    val fromCommunity: Boolean,
    val communityQuote: String? = null,
    val communityAuthor: String? = null
)

data class BotChatMessage(
    val id: String,
    val isUser: Boolean,
    val text: String,
    val mood: AnimeBotMood = AnimeBotMood.WHAT,
    val suggestions: List<BotAnimeSuggestion> = emptyList(),
    val extractedKeywords: List<String> = emptyList()
)

private object CommunityAnimeKeywordEngine {
    private val stopWords = setOf(
        "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with", "by",
        "from", "about", "into", "through", "during", "before", "after", "above", "below",
        "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does",
        "did", "will", "would", "should", "could", "can", "may", "might", "must",
        "i", "me", "my", "we", "our", "you", "your", "he", "she", "it", "they", "them", "their",
        "this", "that", "these", "those", "who", "what", "which", "where", "when", "why", "how",
        "anime", "show", "series", "watch", "watching", "watched", "find", "suggest", "suggestion",
        "recommend", "recommendation", "looking", "want", "need", "like", "similar", "some",
        "something", "good", "nice", "please", "pls", "plz", "give", "tell", "get", "one",
        "main", "character", "mc", "protagonist", "guy", "girl", "boy", "story", "plot", "vibe",
        "vibes", "mood", "feel", "feels", "really", "very", "super", "most", "more", "best", "top",
        "any", "just", "kind", "type", "style", "where", "gets", "goes", "has", "makes"
    )

    private data class KeywordRule(
        val triggers: List<String>,
        val genres: List<String> = emptyList(),
        val tags: List<String> = emptyList(),
        val relatedWords: List<String> = emptyList()
    )

    private val keywordRules = listOf(
        KeywordRule(
            triggers = listOf("action", "fight", "fighting", "battle", "combat", "shonen", "shounen", "epic", "hype"),
            genres = listOf("Action"),
            tags = listOf("Shounen"),
            relatedWords = listOf("action", "fight", "battle", "combat", "sakuga", "hype")
        ),
        KeywordRule(
            triggers = listOf("adventure", "journey", "travel", "quest", "explore", "world", "party"),
            genres = listOf("Adventure"),
            tags = listOf("Travel"),
            relatedWords = listOf("adventure", "journey", "travel", "quest", "party")
        ),
        KeywordRule(
            triggers = listOf("fantasy", "magic", "mage", "wizard", "elf", "dragon", "guild", "spell", "medieval"),
            genres = listOf("Fantasy"),
            tags = listOf("Magic"),
            relatedWords = listOf("fantasy", "magic", "mage", "elf", "dragon", "guild")
        ),
        KeywordRule(
            triggers = listOf("isekai", "reincarnated", "reincarnation", "another world", "transported", "summoned", "portal", "truck"),
            genres = listOf("Fantasy", "Adventure"),
            tags = listOf("Isekai", "Reincarnation"),
            relatedWords = listOf("isekai", "reincarnated", "reincarnation", "world", "summoned")
        ),
        KeywordRule(
            triggers = listOf("overpowered", "op", "strongest", "cheat", "leveling", "level", "dungeon", "hunter", "necromancer", "system"),
            genres = listOf("Action", "Fantasy"),
            tags = listOf("Dungeon", "Super Power"),
            relatedWords = listOf("overpowered", "strongest", "dungeon", "level", "hunter", "system")
        ),
        KeywordRule(
            triggers = listOf("dark", "gore", "brutal", "grim", "bleak", "mature", "seinen", "revenge", "betrayal", "edgy"),
            genres = listOf("Action", "Drama", "Thriller"),
            tags = listOf("Revenge", "Tragedy", "Seinen"),
            relatedWords = listOf("dark", "brutal", "revenge", "betrayal", "tragic", "grim", "seinen")
        ),
        KeywordRule(
            triggers = listOf("psychological", "mind", "mindgame", "mindgames", "smart", "genius", "strategy", "manipulate", "twist", "thriller"),
            genres = listOf("Psychological", "Thriller"),
            tags = listOf("Philosophy", "Conspiracy"),
            relatedWords = listOf("psychological", "mind", "genius", "strategy", "twist", "thriller", "smart")
        ),
        KeywordRule(
            triggers = listOf("mystery", "detective", "crime", "murder", "investigate", "investigation", "palace", "poison", "secret", "conspiracy"),
            genres = listOf("Mystery"),
            tags = listOf("Detective", "Crime"),
            relatedWords = listOf("mystery", "detective", "crime", "murder", "poison", "palace", "clue")
        ),
        KeywordRule(
            triggers = listOf("romance", "love", "romcom", "couple", "crush", "wholesome", "cute", "sweet", "heartwarming", "dating", "marriage"),
            genres = listOf("Romance"),
            tags = listOf("Heterosexual"),
            relatedWords = listOf("romance", "love", "romcom", "cute", "wholesome", "couple", "sweet")
        ),
        KeywordRule(
            triggers = listOf("sad", "cry", "crying", "emotional", "tearjerker", "tragedy", "heartbreak", "depressing", "melancholy", "drama"),
            genres = listOf("Drama"),
            tags = listOf("Tragedy"),
            relatedWords = listOf("sad", "cry", "emotional", "tragedy", "heartbreak", "drama", "tears")
        ),
        KeywordRule(
            triggers = listOf("comedy", "funny", "hilarious", "laugh", "parody", "gag", "absurd", "chaotic"),
            genres = listOf("Comedy"),
            tags = listOf("Parody", "Slapstick"),
            relatedWords = listOf("comedy", "funny", "hilarious", "laugh", "parody", "chaotic")
        ),
        KeywordRule(
            triggers = listOf("cozy", "chill", "relaxing", "healing", "peaceful", "calm", "slice", "comfort", "iyashikei", "camp", "camping", "slow"),
            genres = listOf("Slice of Life"),
            tags = listOf("Iyashikei"),
            relatedWords = listOf("cozy", "chill", "relaxing", "healing", "peaceful", "slice", "comfort")
        ),
        KeywordRule(
            triggers = listOf("scifi", "sci-fi", "space", "future", "cyberpunk", "robot", "android", "alien", "aliens", "dystopia"),
            genres = listOf("Sci-Fi"),
            tags = listOf("Space", "Cyberpunk"),
            relatedWords = listOf("sci-fi", "scifi", "space", "cyberpunk", "future", "alien", "robot")
        ),
        KeywordRule(
            triggers = listOf("mecha", "mech", "gundam", "titan", "giant"),
            genres = listOf("Mecha", "Sci-Fi"),
            tags = listOf("Real Robot", "Super Robot"),
            relatedWords = listOf("mecha", "mech", "robot", "titan", "pilot")
        ),
        KeywordRule(
            triggers = listOf("time", "timetravel", "loop", "timeloop", "rewind", "past", "future"),
            genres = listOf("Sci-Fi", "Thriller"),
            tags = listOf("Time Manipulation"),
            relatedWords = listOf("time", "loop", "rewind", "past", "timeline")
        ),
        KeywordRule(
            triggers = listOf("horror", "scary", "ghost", "ghosts", "vampire", "zombie", "curse", "cursed", "demon", "demons", "supernatural", "occult"),
            genres = listOf("Horror", "Supernatural"),
            tags = listOf("Demons", "Ghost", "Vampire"),
            relatedWords = listOf("horror", "scary", "ghost", "vampire", "demon", "curse", "supernatural")
        ),
        KeywordRule(
            triggers = listOf("school", "highschool", "academy", "student", "club", "classroom", "college"),
            genres = listOf("Slice of Life", "Romance", "Comedy"),
            tags = listOf("School"),
            relatedWords = listOf("school", "academy", "student", "club", "classroom")
        ),
        KeywordRule(
            triggers = listOf("music", "band", "rock", "guitar", "piano", "idol", "singing", "song", "concert"),
            genres = listOf("Music"),
            tags = listOf("Band"),
            relatedWords = listOf("music", "band", "guitar", "piano", "song", "concert")
        ),
        KeywordRule(
            triggers = listOf("sports", "sport", "football", "soccer", "basketball", "volleyball", "boxing", "tennis", "baseball", "racing", "tournament"),
            genres = listOf("Sports"),
            tags = listOf("Football", "Volleyball", "Basketball", "Boxing"),
            relatedWords = listOf("sports", "soccer", "football", "volleyball", "basketball", "boxing", "match")
        ),
        KeywordRule(
            triggers = listOf("samurai", "sword", "swords", "katana", "ninja", "shinobi", "historical", "edo", "war", "military"),
            genres = listOf("Action"),
            tags = listOf("Swordplay", "Historical", "Military"),
            relatedWords = listOf("samurai", "sword", "katana", "ninja", "historical", "war", "military")
        ),
        KeywordRule(
            triggers = listOf("food", "cooking", "chef", "gourmet", "baking", "restaurant", "eat", "meal"),
            genres = listOf("Slice of Life"),
            tags = listOf("Food"),
            relatedWords = listOf("food", "cooking", "chef", "gourmet", "meal", "cook")
        ),
        KeywordRule(
            triggers = listOf("villainess", "otome", "nobility", "duchess", "princess", "royalty", "kingdom"),
            genres = listOf("Fantasy", "Romance"),
            tags = listOf("Villainess"),
            relatedWords = listOf("villainess", "otome", "princess", "duchess", "royal", "noble")
        ),
        KeywordRule(
            triggers = listOf("survival", "death game", "battle royale", "game", "gambling", "escape", "apocalypse"),
            genres = listOf("Thriller", "Action"),
            tags = listOf("Survival", "Battle Royale"),
            relatedWords = listOf("survival", "game", "gambling", "apocalypse", "escape")
        ),
        KeywordRule(
            triggers = listOf("peak", "masterpiece", "underrated", "goat", "amazing", "best", "favorite", "top"),
            genres = emptyList(),
            tags = emptyList(),
            relatedWords = listOf("peak", "masterpiece", "amazing", "incredible", "insane", "best", "10/10", "goated", "phenomenal")
        )
    )

    private data class ParsedQuery(
        val rawLower: String,
        val keywords: List<String>,
        val matchedGenres: List<String>,
        val matchedTags: List<String>,
        val expandedWords: Set<String>
    )

    private fun parseQuery(input: String): ParsedQuery {
        val rawLower = input.trim().lowercase(Locale.ROOT)
        val cleanedTokens = rawLower
            .replace(Regex("[^a-z0-9\\s'-]"), " ")
            .split(Regex("\\s+"))
            .map { it.trim('\'', '-') }
            .filter { it.length >= 2 && it !in stopWords }
            .distinct()

        val genres = LinkedHashSet<String>()
        val tags = LinkedHashSet<String>()
        val expanded = LinkedHashSet<String>(cleanedTokens)

        for (rule in keywordRules) {
            val hit = rule.triggers.any { trig ->
                if (' ' in trig) rawLower.contains(trig)
                else cleanedTokens.any { tok -> tok == trig || tok.startsWith(trig) || (tok.length >= 4 && trig.startsWith(tok)) }
            }
            if (hit) {
                genres.addAll(rule.genres)
                tags.addAll(rule.tags)
                expanded.addAll(rule.relatedWords)
            }
        }

        val displayKeywords = (cleanedTokens + genres.map { it.lowercase(Locale.ROOT) })
            .distinct()
            .take(6)

        return ParsedQuery(
            rawLower = rawLower,
            keywords = displayKeywords,
            matchedGenres = genres.toList().take(4),
            matchedTags = tags.toList().take(4),
            expandedWords = expanded
        )
    }

    private fun cleanSummary(rawHtml: String?, fallback: String): String {
        val cleaned = rawHtml
            .orEmpty()
            .replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("<[^>]+>"), "")
            .replace("&quot;", "\"")
            .replace("&#039;", "'")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace(Regex("\\(Source:.*?\\)", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (cleaned.isBlank()) return fallback
        if (cleaned.length <= 165) return cleaned
        val cut = cleaned.take(162)
        val lastPeriod = cut.lastIndexOf('.')
        val lastSpace = cut.lastIndexOf(' ')
        return when {
            lastPeriod >= 95 -> cut.substring(0, lastPeriod + 1)
            lastSpace >= 95 -> cut.substring(0, lastSpace) + "…"
            else -> "$cut…"
        }
    }

    private fun postAniList(query: String, variables: JSONObject): JSONObject? {
        return try {
            val url = URL("https://graphql.anilist.co")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept", "application/json")
            }
            val payload = JSONObject().apply {
                put("query", query)
                put("variables", variables)
            }
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            val code = conn.responseCode
            if (code !in 200..299) {
                conn.disconnect()
                return null
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()
            JSONObject(body).optJSONObject("data")
        } catch (_: Exception) {
            null
        }
    }

    private data class AniListMeta(
        val id: Int,
        val title: String,
        val cover: String,
        val description: String,
        val genres: List<String>,
        val tags: List<String>,
        val averageScore: Int?,
        val episodes: Int?,
        val year: Int?
    )

    private fun parseMediaArray(arr: JSONArray?): List<AniListMeta> {
        if (arr == null) return emptyList()
        val list = ArrayList<AniListMeta>(arr.length())
        for (i in 0 until arr.length()) {
            val m = arr.optJSONObject(i) ?: continue
            val id = m.optInt("id", 0)
            if (id <= 0) continue
            val titleObj = m.optJSONObject("title")
            val title = titleObj?.optString("english")?.takeIf { it.isNotBlank() && it != "null" }
                ?: titleObj?.optString("romaji")?.takeIf { it.isNotBlank() && it != "null" }
                ?: titleObj?.optString("native").orEmpty()
            val coverObj = m.optJSONObject("coverImage")
            val cover = coverObj?.optString("large")?.takeIf { it.isNotBlank() && it != "null" }
                ?: coverObj?.optString("extraLarge").orEmpty()
            val genres = mutableListOf<String>()
            val gArr = m.optJSONArray("genres")
            if (gArr != null) {
                for (g in 0 until gArr.length()) {
                    val gv = gArr.optString(g).trim()
                    if (gv.isNotEmpty()) genres.add(gv)
                }
            }
            val tags = mutableListOf<String>()
            val tArr = m.optJSONArray("tags")
            if (tArr != null) {
                for (t in 0 until tArr.length()) {
                    val tv = tArr.optJSONObject(t)?.optString("name")?.trim().orEmpty()
                    if (tv.isNotEmpty()) tags.add(tv)
                }
            }
            val avgScore = if (m.isNull("averageScore")) null else m.optInt("averageScore", 0).takeIf { it > 0 }
            val eps = if (m.isNull("episodes")) null else m.optInt("episodes", 0).takeIf { it > 0 }
            val year = if (m.isNull("seasonYear")) null else m.optInt("seasonYear", 0).takeIf { it > 0 }
            list.add(
                AniListMeta(
                    id = id,
                    title = title,
                    cover = cover,
                    description = m.optString("description", ""),
                    genres = genres,
                    tags = tags,
                    averageScore = avgScore,
                    episodes = eps,
                    year = year
                )
            )
        }
        return list
    }

    private fun fetchAniListByIds(ids: List<Int>): Map<Int, AniListMeta> {
        if (ids.isEmpty()) return emptyMap()
        val gql = "query(\$ids:[Int]){" +
            "Page(page:1,perPage:20){" +
            "media(type:ANIME,id_in:\$ids,isAdult:false){" +
            "id title{english romaji native} coverImage{large extraLarge} description(asHtml:false) genres tags{name} averageScore episodes seasonYear" +
            "}}}"
        val vars = JSONObject().put("ids", JSONArray(ids.distinct().take(20)))
        val arr = postAniList(gql, vars)?.optJSONObject("Page")?.optJSONArray("media")
        return parseMediaArray(arr).associateBy { it.id }
    }

    private fun searchAniListCandidates(parsed: ParsedQuery): List<AniListMeta> {
        val results = LinkedHashMap<Int, AniListMeta>()

        // 1) Tag + Genre match if semantic triggers were recognized
        if (parsed.matchedGenres.isNotEmpty() || parsed.matchedTags.isNotEmpty()) {
            val gql = "query(\$genres:[String],\$tags:[String]){" +
                "Page(page:1,perPage:18){" +
                "media(type:ANIME,genre_in:\$genres,tag_in:\$tags,isAdult:false,sort:[SCORE_DESC,POPULARITY_DESC]){" +
                "id title{english romaji native} coverImage{large extraLarge} description(asHtml:false) genres tags{name} averageScore episodes seasonYear" +
                "}}}"
            val vars = JSONObject().apply {
                if (parsed.matchedGenres.isNotEmpty()) put("genres", JSONArray(parsed.matchedGenres))
                if (parsed.matchedTags.isNotEmpty()) put("tags", JSONArray(parsed.matchedTags))
            }
            val list = parseMediaArray(postAniList(gql, vars)?.optJSONObject("Page")?.optJSONArray("media"))
            list.forEach { results[it.id] = it }

            // If genre+tag intersection was too narrow, broaden to genre-only
            if (results.size < 4 && parsed.matchedGenres.isNotEmpty() && parsed.matchedTags.isNotEmpty()) {
                val broadVars = JSONObject().put("genres", JSONArray(parsed.matchedGenres))
                val broadList = parseMediaArray(postAniList(gql, broadVars)?.optJSONObject("Page")?.optJSONArray("media"))
                broadList.forEach { results.putIfAbsent(it.id, it) }
            }
        }

        // 2) Direct AniList keyword search for specific words (titles, concepts, tropes)
        val searchPhrase = parsed.keywords.take(3).joinToString(" ").ifBlank { parsed.rawLower.take(40) }
        if (searchPhrase.isNotBlank()) {
            val searchGql = "query(\$search:String){" +
                "Page(page:1,perPage:14){" +
                "media(type:ANIME,search:\$search,isAdult:false,sort:[SEARCH_MATCH,POPULARITY_DESC]){" +
                "id title{english romaji native} coverImage{large extraLarge} description(asHtml:false) genres tags{name} averageScore episodes seasonYear" +
                "}}}"
            val list = parseMediaArray(
                postAniList(searchGql, JSONObject().put("search", searchPhrase))
                    ?.optJSONObject("Page")
                    ?.optJSONArray("media")
            )
            list.forEach { results.putIfAbsent(it.id, it) }
        }

        return results.values.toList()
    }

    suspend fun findSuggestions(
        userPrompt: String,
        communityReviews: List<CommunityReview>
    ): Pair<List<String>, List<BotAnimeSuggestion>> = withContext(Dispatchers.IO) {
        val parsed = parseQuery(userPrompt)
        if (parsed.expandedWords.isEmpty() && parsed.rawLower.isBlank()) {
            return@withContext Pair(emptyList(), emptyList())
        }

        // ============================================================
        // PRIORITY 1: Community Reviews & Notes Keyword Matching
        // ============================================================
        data class CommunityHit(
            val animeId: Int,
            val title: String,
            val cover: String,
            val score: Double,
            val matchedWords: List<String>,
            val bestQuote: String?,
            val bestAuthor: String?,
            val avgStars: Double?
        )

        val groupedCommunity = communityReviews.groupBy { it.animeId }
        val communityHits = ArrayList<CommunityHit>()

        for ((animeId, revList) in groupedCommunity) {
            if (animeId <= 0 || revList.isEmpty()) continue
            val lead = revList.first()
            val titleLower = lead.animeTitle.lowercase(Locale.ROOT)
            val matched = LinkedHashSet<String>()
            var hitScore = 0.0
            var bestQuote: String? = null
            var bestAuthor: String? = null
            var bestNoteMatches = -1

            // Direct phrase / title match in community anime
            if (parsed.rawLower.length >= 3 && titleLower.contains(parsed.rawLower)) {
                hitScore += 90.0
                matched.add(parsed.rawLower.take(18))
            }
            for (kw in parsed.expandedWords) {
                if (kw.length >= 3 && titleLower.contains(kw)) {
                    hitScore += 36.0
                    matched.add(kw)
                }
            }

            // Scan every community review note for keywords
            for (rev in revList) {
                val note = rev.reviewNotes.trim()
                if (note.isBlank()) continue
                val noteLower = note.lowercase(Locale.ROOT)
                var noteHits = 0
                for (kw in parsed.expandedWords) {
                    if (kw.length >= 3 && noteLower.contains(kw)) {
                        noteHits += 1
                        matched.add(kw)
                    }
                }
                if (noteHits > 0) {
                    hitScore += noteHits * 34.0 + (rev.likesCount.coerceAtMost(20) * 0.8)
                    if (noteHits > bestNoteMatches) {
                        bestNoteMatches = noteHits
                        bestQuote = note.replace(Regex("\\s+"), " ").take(125).let {
                            if (note.length > 125) "$it…" else it
                        }
                        bestAuthor = rev.username.ifBlank { null }
                    }
                }
            }

            // If user specifically asked for peak/top/best community picks, include top-rated community entries
            val asksTopCommunity = parsed.rawLower.contains("community") ||
                parsed.rawLower.contains("peak") ||
                parsed.rawLower.contains("masterpiece") ||
                parsed.rawLower.contains("favorite")
            val ratings = revList.mapNotNull { it.rating }.filter { it > 0.0 }
            val avgRating10 = if (ratings.isNotEmpty()) ratings.average() else null
            val avgStars = avgRating10?.let { StarRatingUtils.rating10ToStars(it).toDouble() }

            if (hitScore == 0.0 && asksTopCommunity && avgRating10 != null && avgRating10 >= 8.0) {
                hitScore = 25.0 + avgRating10 * 2.5
                matched.add("community pick")
                val noted = revList.firstOrNull { it.reviewNotes.isNotBlank() }
                if (noted != null) {
                    bestQuote = noted.reviewNotes.trim().take(125)
                    bestAuthor = noted.username.ifBlank { null }
                }
            }

            if (hitScore > 0.0) {
                if (avgRating10 != null) hitScore += avgRating10 * 1.4
                communityHits.add(
                    CommunityHit(
                        animeId = animeId,
                        title = lead.animeTitle,
                        cover = lead.animeCoverImage,
                        score = hitScore + 120.0, // Strong Priority 1 boost for Community matches
                        matchedWords = matched.toList().take(4),
                        bestQuote = bestQuote,
                        bestAuthor = bestAuthor,
                        avgStars = avgStars
                    )
                )
            }
        }

        // ============================================================
        // PRIORITY 2: AniList Keywords, Tags, Genres & Descriptions
        // ============================================================
        val topCommunityIds = communityHits.sortedByDescending { it.score }.take(6).map { it.animeId }
        val communityMetaMap = fetchAniListByIds(topCommunityIds)
        val aniListCandidates = searchAniListCandidates(parsed)

        // Also boost Community anime whose AniList genres/tags/synopsis match user's keywords!
        val communityIdsNotYetHit = groupedCommunity.keys
            .filter { id -> id > 0 && topCommunityIds.none { it == id } }
            .take(14)
        val extraCommunityMeta = if (communityHits.size < 3 && communityIdsNotYetHit.isNotEmpty()) {
            fetchAniListByIds(communityIdsNotYetHit)
        } else {
            emptyMap()
        }

        for ((cid, meta) in extraCommunityMeta) {
            val haystack = (meta.title + " " + meta.genres.joinToString(" ") + " " + meta.tags.joinToString(" ") + " " + meta.description).lowercase(Locale.ROOT)
            val hits = parsed.expandedWords.filter { it.length >= 3 && haystack.contains(it) }
            val genreOverlap = meta.genres.count { g -> parsed.matchedGenres.any { it.equals(g, true) } }
            if (hits.isNotEmpty() || genreOverlap > 0) {
                val revList = groupedCommunity[cid].orEmpty()
                val lead = revList.firstOrNull() ?: continue
                val noted = revList.firstOrNull { it.reviewNotes.isNotBlank() }
                val ratings = revList.mapNotNull { it.rating }.filter { it > 0.0 }
                val avgStars = if (ratings.isNotEmpty()) StarRatingUtils.rating10ToStars(ratings.average()).toDouble() else null
                communityHits.add(
                    CommunityHit(
                        animeId = cid,
                        title = meta.title.ifBlank { lead.animeTitle },
                        cover = meta.cover.ifBlank { lead.animeCoverImage },
                        score = 100.0 + genreOverlap * 28.0 + hits.size * 18.0,
                        matchedWords = (hits + meta.genres.filter { g -> parsed.matchedGenres.any { it.equals(g, true) } }).distinct().take(4),
                        bestQuote = noted?.reviewNotes?.trim()?.take(125),
                        bestAuthor = noted?.username?.ifBlank { null },
                        avgStars = avgStars
                    )
                )
            }
        }

        val allCommunityMeta = communityMetaMap + extraCommunityMeta
        val finalList = ArrayList<BotAnimeSuggestion>()
        val usedIds = HashSet<Int>()

        // Add top Priority 1 (Community) suggestions first (up to 3)
        for (hit in communityHits.sortedByDescending { it.score }.take(3)) {
            if (!usedIds.add(hit.animeId)) continue
            val meta = allCommunityMeta[hit.animeId]
            val scoreStr = when {
                hit.avgStars != null && hit.avgStars > 0 -> String.format(Locale.US, "%.1f/5", hit.avgStars)
                meta?.averageScore != null -> String.format(Locale.US, "%.1f/10", meta.averageScore / 10.0)
                else -> null
            }
            val fallbackEpisodes = groupedCommunity[hit.animeId]
                ?.firstNotNullOfOrNull { it.totalEpisodes?.takeIf { ep -> ep > 0 } }
            val fallbackSummary = if (!hit.bestQuote.isNullOrBlank()) {
                "Community members highlighted this pick for ${hit.matchedWords.joinToString(", ")}."
            } else {
                "Recommended by your Community circle."
            }
            finalList.add(
                BotAnimeSuggestion(
                    animeId = hit.animeId,
                    title = meta?.title?.ifBlank { hit.title } ?: hit.title,
                    coverImage = meta?.cover?.ifBlank { hit.cover } ?: hit.cover,
                    summary = cleanSummary(meta?.description, fallbackSummary),
                    genres = meta?.genres?.take(3).orEmpty(),
                    scoreText = scoreStr,
                    episodes = meta?.episodes ?: fallbackEpisodes,
                    year = meta?.year,
                    matchedKeywords = hit.matchedWords.ifEmpty { parsed.keywords.take(3) },
                    fromCommunity = true,
                    communityQuote = hit.bestQuote,
                    communityAuthor = hit.bestAuthor
                )
            )
        }

        // Score & add Priority 2 (AniList) suggestions to fill up to 5 total rich cards
        val scoredAniList = aniListCandidates
            .filter { it.id !in usedIds }
            .map { meta ->
                val titleL = meta.title.lowercase(Locale.ROOT)
                val descL = meta.description.lowercase(Locale.ROOT)
                val tagSetL = meta.tags.map { it.lowercase(Locale.ROOT) }
                val genreSetL = meta.genres.map { it.lowercase(Locale.ROOT) }
                val matched = LinkedHashSet<String>()
                var score = (meta.averageScore ?: 70) * 0.35

                for (g in parsed.matchedGenres) {
                    if (genreSetL.any { it.equals(g, true) }) {
                        score += 32.0
                        matched.add(g.lowercase(Locale.ROOT))
                    }
                }
                for (t in parsed.matchedTags) {
                    if (tagSetL.any { it.contains(t.lowercase(Locale.ROOT)) }) {
                        score += 28.0
                        matched.add(t.lowercase(Locale.ROOT))
                    }
                }
                for (kw in parsed.expandedWords) {
                    if (kw.length < 3) continue
                    when {
                        titleL.contains(kw) -> { score += 45.0; matched.add(kw) }
                        tagSetL.any { it.contains(kw) } -> { score += 26.0; matched.add(kw) }
                        descL.contains(kw) -> { score += 16.0; matched.add(kw) }
                    }
                }
                Triple(score, matched.toList().take(4), meta)
            }
            .sortedByDescending { it.first }

        for ((_, matchedKws, meta) in scoredAniList) {
            if (finalList.size >= 5) break
            if (!usedIds.add(meta.id)) continue
            finalList.add(
                BotAnimeSuggestion(
                    animeId = meta.id,
                    title = meta.title,
                    coverImage = meta.cover,
                    summary = cleanSummary(meta.description, "Matched via AniList genres & story tags."),
                    genres = meta.genres.take(3),
                    scoreText = meta.averageScore?.let { String.format(Locale.US, "%.1f/10", it / 10.0) },
                    episodes = meta.episodes,
                    year = meta.year,
                    matchedKeywords = matchedKws.ifEmpty { meta.genres.take(2).map { it.lowercase(Locale.ROOT) } },
                    fromCommunity = false
                )
            )
        }

        Pair(parsed.keywords, finalList)
    }
}

/**
 * Floating sleeping chibi mascot docked in the Community screen.
 * Normally shows the "sleepy" chibi gently breathing/swaying with floating Zzzs;
 * swaps to "what" with a spring bounce when tapped to wake her up and open the dedicated chat.
 */
@Composable
fun SleepingBotFloatingButton(
    isChatOpen: Boolean,
    onWakeAndOpen: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val haptic = LocalHapticFeedback.current
    var wakingUp by remember { mutableStateOf(false) }

    LaunchedEffect(isChatOpen) {
        if (!isChatOpen) wakingUp = false
    }

    val sleepTransition = rememberInfiniteTransition(label = "bot_sleep_motion")
    val bobY by sleepTransition.animateFloat(
        initialValue = -3.5f,
        targetValue = 3.5f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2200, easing = EaseInOutSine),
            repeatMode = RepeatMode.Reverse
        ),
        label = "bot_sleep_bob"
    )
    val tiltDeg by sleepTransition.animateFloat(
        initialValue = -4.5f,
        targetValue = 4.5f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 3000, easing = EaseInOutSine),
            repeatMode = RepeatMode.Reverse
        ),
        label = "bot_sleep_tilt"
    )
    val breatheScale by sleepTransition.animateFloat(
        initialValue = 0.985f,
        targetValue = 1.035f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2200, easing = EaseInOutSine),
            repeatMode = RepeatMode.Reverse
        ),
        label = "bot_sleep_scale"
    )
    val zzzProgress by sleepTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2600, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "bot_zzz_float"
    )

    val activeMood = if (wakingUp || isChatOpen) AnimeBotMood.WHAT else AnimeBotMood.SLEEPY
    val popScale by animateFloatAsState(
        targetValue = if (wakingUp) 1.12f else 1f,
        animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Spring.StiffnessMedium),
        label = "bot_wake_pop"
    )

    Box(
        modifier = modifier
            .testTag("community_ai_bot_fab")
            .pointerHoverIcon(PointerIcon.Hand)
            .clickable {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                wakingUp = true
                onWakeAndOpen()
            },
        contentAlignment = Alignment.BottomEnd
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            Box(
                modifier = Modifier.size(76.dp),
                contentAlignment = Alignment.Center
            ) {
                // Soft theme-tinted aura glow behind sleeping mascot
                Box(
                    modifier = Modifier
                        .size(64.dp)
                        .clip(CircleShape)
                        .background(
                            Brush.radialGradient(
                                colors = listOf(
                                    colors.accentPrimary.copy(alpha = if (colors.isDark) 0.34f else 0.24f),
                                    colors.accentSecondary.copy(alpha = 0.08f),
                                    Color.Transparent
                                )
                            )
                        )
                )

                // Floating "Z" "z" sleep particle while dozing
                if (activeMood == AnimeBotMood.SLEEPY) {
                    val zAlpha = if (zzzProgress < 0.2f) zzzProgress / 0.2f else (1f - zzzProgress)
                    Text(
                        text = "zZ",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = colors.accentPrimary,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .offset(
                                x = (-4 + zzzProgress * 8f).dp,
                                y = (6 - zzzProgress * 18f).dp
                            )
                            .alpha(zAlpha.coerceIn(0f, 1f))
                    )
                }

                // Mascot glass circular pod
                Surface(
                    shape = CircleShape,
                    color = colors.cardBackground.copy(alpha = 0.94f),
                    border = BorderStroke(
                        width = 1.5.dp,
                        brush = Brush.linearGradient(
                            colors = listOf(
                                colors.highlight.copy(alpha = 0.85f),
                                colors.accentPrimary.copy(alpha = 0.45f)
                            )
                        )
                    ),
                    shadowElevation = 14.dp,
                    modifier = Modifier
                        .size(64.dp)
                        .offset(y = if (activeMood == AnimeBotMood.SLEEPY) bobY.dp else 0.dp)
                        .rotate(if (activeMood == AnimeBotMood.SLEEPY) tiltDeg else 0f)
                        .scale(if (activeMood == AnimeBotMood.SLEEPY) breatheScale else popScale)
                ) {
                    AnimatedContent(
                        targetState = activeMood,
                        transitionSpec = {
                            (fadeIn(tween(180)) + scaleIn(initialScale = 0.82f)) togetherWith
                                (fadeOut(tween(140)) + scaleOut(targetScale = 0.88f))
                        },
                        label = "fab_mascot_swap"
                    ) { mood ->
                        Image(
                            painter = painterResource(id = mood.drawableRes()),
                            contentDescription = "Anime Finder Bot",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(3.dp)
                        )
                    }
                }
            }

            // Tiny sleek floating label pill
            Surface(
                shape = CircleShape,
                color = colors.cardBackground.copy(alpha = 0.92f),
                border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.42f)),
                shadowElevation = 6.dp
            ) {
                Text(
                    text = if (activeMood == AnimeBotMood.SLEEPY) "Ask Bot" else "What?",
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.5.sp,
                    color = colors.accentPrimary,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
                )
            }
        }
    }
}

private val QuickPromptStarters = listOf(
    "Cozy fantasy adventure with an elf",
    "Dark psychological thriller & mind games",
    "Overpowered MC dungeon isekai",
    "Emotional romance & music",
    "Peak community favorites"
)

/**
 * Lively, visually rich dedicated Anime Finder Bot chat dialog.
 * Priority: Community reviews first -> AniList keywords/tags/genres second.
 * Mascot moods: WHAT (on open) -> SURPRISED (when typing / searching) -> HERE (when found result) -> SLEEPY (idle).
 */
@Composable
fun CommunityAnimeBotDialog(
    communityReviews: List<CommunityReview>,
    onSelectAnime: (Int) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val lifecycleOwner = LocalLifecycleOwner.current

    var inputText by remember { mutableStateOf("") }
    var isSearching by remember { mutableStateOf(false) }
    var botMood by remember { mutableStateOf(AnimeBotMood.WHAT) }

    fun buildWelcomeMessage(): BotChatMessage = BotChatMessage(
        id = "welcome_${System.currentTimeMillis()}",
        isUser = false,
        mood = AnimeBotMood.WHAT,
        text = "Describe any anime vibe, plot, or genre — I'll check Community reviews first, then AniList."
    )

    val messages = remember {
        mutableStateListOf(buildWelcomeMessage())
    }

    // Clear previous chat whenever the app is closed/backgrounded or the dialog is disposed
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP || event == Lifecycle.Event.ON_DESTROY) {
                messages.clear()
                inputText = ""
                isSearching = false
                botMood = AnimeBotMood.SLEEPY
                onDismiss()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            messages.clear()
        }
    }

    // Drift gently back to SLEEPY if idle with empty input and no active search for 18 seconds
    LaunchedEffect(botMood, inputText, isSearching) {
        if (!isSearching && inputText.isBlank() && botMood != AnimeBotMood.SLEEPY) {
            delay(18_000L)
            if (!isSearching && inputText.isBlank()) {
                botMood = AnimeBotMood.SLEEPY
            }
        }
    }

    // Auto-scroll right to the latest bot reply + first anime template card so it is visible immediately without manual scroll
    LaunchedEffect(messages.size, isSearching) {
        val totalItems = messages.sumOf { 1 + it.suggestions.size } + if (isSearching) 1 else 0
        val lastMsg = messages.lastOrNull()
        val scrollTarget = when {
            isSearching -> (totalItems - 1).coerceAtLeast(0)
            lastMsg != null && !lastMsg.isUser && lastMsg.suggestions.isNotEmpty() -> {
                // Land right on the bot reply line so the first full anime template card (rating + episodes + summary) sits in full view
                (totalItems - lastMsg.suggestions.size - 1).coerceAtLeast(0)
            }
            else -> (totalItems - 1).coerceAtLeast(0)
        }
        runCatching { listState.animateScrollToItem(scrollTarget) }
    }

    fun submitQuery(rawQuery: String) {
        val clean = rawQuery.trim()
        if (clean.isBlank() || isSearching) return
        // Dismiss keyboard on submit so the anime template cards have full screen space
        focusManager.clearFocus(force = true)
        keyboardController?.hide()

        inputText = ""
        botMood = AnimeBotMood.SURPRISED
        isSearching = true
        messages.add(
            BotChatMessage(
                id = "u_${System.currentTimeMillis()}",
                isUser = true,
                text = clean
            )
        )
        scope.launch {
            delay(260L)
            val (_, results) = CommunityAnimeKeywordEngine.findSuggestions(clean, communityReviews)
            isSearching = false
            if (results.isNotEmpty()) {
                botMood = AnimeBotMood.HERE
                val commCount = results.count { it.fromCommunity }
                val intro = when {
                    commCount > 0 && commCount < results.size ->
                        "Found $commCount Community pick${if (commCount > 1) "s" else ""} & ${results.size - commCount} AniList match${if (results.size - commCount > 1) "es" else ""}:"
                    commCount > 0 ->
                        "Top Community match${if (commCount > 1) "es" else ""} for you:"
                    else ->
                        "Top AniList match${if (results.size > 1) "es" else ""} for you:"
                }
                messages.add(
                    BotChatMessage(
                        id = "b_${System.currentTimeMillis()}",
                        isUser = false,
                        mood = AnimeBotMood.HERE,
                        text = intro,
                        suggestions = results
                    )
                )
            } else {
                botMood = AnimeBotMood.WHAT
                messages.add(
                    BotChatMessage(
                        id = "b_${System.currentTimeMillis()}",
                        isUser = false,
                        mood = AnimeBotMood.WHAT,
                        text = "No exact match for \"$clean\". Try another genre, theme, or title keyword."
                    )
                )
            }
        }
    }

    val activeMood = if (isSearching) AnimeBotMood.SURPRISED else botMood

    val moodTransition = rememberInfiniteTransition(label = "side_mascot_motion")
    val sideFloatY by moodTransition.animateFloat(
        initialValue = -5f,
        targetValue = 5f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = if (activeMood == AnimeBotMood.SURPRISED) 560 else 2100,
                easing = EaseInOutSine
            ),
            repeatMode = RepeatMode.Reverse
        ),
        label = "side_mascot_bob"
    )
    val sideTilt by moodTransition.animateFloat(
        initialValue = if (activeMood == AnimeBotMood.SURPRISED) -7f else -4f,
        targetValue = if (activeMood == AnimeBotMood.SURPRISED) 7f else 4f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = if (activeMood == AnimeBotMood.SURPRISED) 620 else 2500,
                easing = EaseInOutSine
            ),
            repeatMode = RepeatMode.Reverse
        ),
        label = "side_mascot_tilt"
    )
    val sideSleepZzz by moodTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(2400, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "side_sleep_zzz"
    )

    val moodGlowColor by animateColorAsState(
        targetValue = when (activeMood) {
            AnimeBotMood.SURPRISED -> Color(0xFFF4729B)
            AnimeBotMood.HERE -> if (colors.isDark) Color(0xFF7FD4A0) else Color(0xFF127A4E)
            AnimeBotMood.SLEEPY -> Color(0xFFA794FF)
            AnimeBotMood.WHAT -> colors.accentPrimary
        },
        animationSpec = tween(240),
        label = "side_mood_glow"
    )

    val accentGrad = remember(colors.isDark, colors.highlight, colors.accentPrimary, colors.accentSecondary) {
        if (colors.isDark) listOf(colors.highlight, colors.accentPrimary)
        else listOf(colors.accentPrimary, colors.accentSecondary)
    }

    Dialog(
        onDismissRequest = {
            messages.clear()
            onDismiss()
        },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false
        )
    ) {
        BackHandler {
            messages.clear()
            onDismiss()
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.backgroundMain.copy(alpha = 0.88f))
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 10.dp, vertical = 10.dp),
            contentAlignment = Alignment.Center
        ) {
            Surface(
                shape = RoundedCornerShape(28.dp),
                color = colors.backgroundSecondary,
                border = BorderStroke(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            colors.accentPrimary.copy(alpha = 0.42f),
                            colors.borderSubtle.copy(alpha = 0.55f)
                        )
                    )
                ),
                shadowElevation = 28.dp,
                modifier = Modifier
                    .widthIn(max = 560.dp)
                    .fillMaxSize()
                    .testTag("community_ai_bot_dialog")
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .drawBehind {
                            drawCircle(
                                brush = Brush.radialGradient(
                                    colors = listOf(
                                        colors.accentPrimary.copy(alpha = if (colors.isDark) 0.12f else 0.08f),
                                        Color.Transparent
                                    ),
                                    center = Offset(size.width * 0.14f, size.height * 0.08f),
                                    radius = size.width * 0.6f
                                ),
                                center = Offset(size.width * 0.14f, size.height * 0.08f),
                                radius = size.width * 0.6f
                            )
                            drawCircle(
                                brush = Brush.radialGradient(
                                    colors = listOf(
                                        moodGlowColor.copy(alpha = if (colors.isDark) 0.11f else 0.06f),
                                        Color.Transparent
                                    ),
                                    center = Offset(size.width * 0.90f, size.height * 0.86f),
                                    radius = size.width * 0.52f
                                ),
                                center = Offset(size.width * 0.90f, size.height * 0.86f),
                                radius = size.width * 0.52f
                            )
                        }
                ) {
                    // ====================================================
                    // CLEAN MINIMAL HEADER (No mascot or status texts at top)
                    // ====================================================
                    Surface(
                        color = colors.cardBackground.copy(alpha = 0.82f),
                        border = BorderStroke(0.5.dp, colors.borderSubtle.copy(alpha = 0.6f))
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = buildAnnotatedString {
                                    append("Anime ")
                                    withStyle(
                                        SpanStyle(
                                            fontFamily = CormorantSerifFamily,
                                            fontStyle = FontStyle.Italic,
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 23.sp,
                                            brush = Brush.linearGradient(colors = accentGrad)
                                        )
                                    ) {
                                        append("Scout")
                                    }
                                },
                                fontSize = 19.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                                modifier = Modifier.weight(1f)
                            )

                            IconButton(
                                onClick = {
                                    messages.clear()
                                    messages.add(buildWelcomeMessage())
                                    botMood = AnimeBotMood.WHAT
                                    inputText = ""
                                },
                                modifier = Modifier.size(38.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.Refresh,
                                    contentDescription = "Reset chat",
                                    tint = colors.textSecondary,
                                    modifier = Modifier.size(18.dp)
                                )
                            }

                            IconButton(
                                onClick = {
                                    messages.clear()
                                    onDismiss()
                                },
                                modifier = Modifier
                                    .size(38.dp)
                                    .testTag("close_ai_bot_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.Close,
                                    contentDescription = "Close Anime Scout",
                                    tint = colors.textSecondary,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                        }
                    }

                    // ====================================================
                    // MESSAGE STREAM + MOVING SIDE CHIBI COMPANION
                    // ====================================================
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                    ) {
                        LazyColumn(
                            state = listState,
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(
                                start = 14.dp,
                                end = 14.dp,
                                top = 12.dp,
                                bottom = 86.dp
                            ),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            messages.forEach { msg ->
                                if (msg.isUser) {
                                    item(key = msg.id) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.End
                                        ) {
                                            Surface(
                                                shape = RoundedCornerShape(18.dp, 18.dp, 6.dp, 18.dp),
                                                color = colors.accentPrimary,
                                                modifier = Modifier.widthIn(max = 300.dp)
                                            ) {
                                                Text(
                                                    text = msg.text,
                                                    color = colors.onAccentPrimary,
                                                    fontSize = 14.sp,
                                                    fontWeight = FontWeight.Medium,
                                                    lineHeight = 19.sp,
                                                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp)
                                                )
                                            }
                                        }
                                    }
                                } else {
                                    item(key = msg.id) {
                                        Surface(
                                            shape = RoundedCornerShape(6.dp, 18.dp, 18.dp, 18.dp),
                                            color = colors.cardBackground.copy(alpha = 0.92f),
                                            border = BorderStroke(1.dp, colors.borderSubtle.copy(alpha = 0.7f)),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                text = msg.text,
                                                color = colors.textPrimary,
                                                fontSize = 13.5.sp,
                                                lineHeight = 19.sp,
                                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)
                                            )
                                        }
                                    }

                                    // Each Anime Template Card is its own LazyColumn item so it renders immediately with rating & episodes
                                    items(
                                        items = msg.suggestions,
                                        key = { "${msg.id}_card_${it.animeId}" }
                                    ) { item ->
                                        BotSuggestionAnimeCard(
                                            item = item,
                                            onClick = {
                                                messages.clear()
                                                onDismiss()
                                                onSelectAnime(item.animeId)
                                            }
                                        )
                                    }
                                }
                            }

                            if (isSearching) {
                                item(key = "bot_searching_dots") {
                                    Surface(
                                        shape = RoundedCornerShape(16.dp),
                                        color = colors.cardBackground.copy(alpha = 0.88f),
                                        border = BorderStroke(1.dp, moodGlowColor.copy(alpha = 0.36f))
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            repeat(3) { idx ->
                                                val dotScale by moodTransition.animateFloat(
                                                    initialValue = 0.55f,
                                                    targetValue = 1.15f,
                                                    animationSpec = infiniteRepeatable(
                                                        animation = tween(550, delayMillis = idx * 140, easing = EaseInOutSine),
                                                        repeatMode = RepeatMode.Reverse
                                                    ),
                                                    label = "search_dot_$idx"
                                                )
                                                Box(
                                                    modifier = Modifier
                                                        .size(7.dp)
                                                        .scale(dotScale)
                                                        .clip(CircleShape)
                                                        .background(colors.accentPrimary)
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // Moving Chibi Mascot docked cleanly on the RIGHT SIDE (never at top, no status text!)
                        Box(
                            modifier = Modifier
                                .align(Alignment.BottomEnd)
                                .padding(end = 10.dp, bottom = 10.dp)
                                .size(74.dp)
                                .testTag("side_moving_bot_emoji"),
                            contentAlignment = Alignment.Center
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(72.dp)
                                    .clip(CircleShape)
                                    .background(
                                        Brush.radialGradient(
                                            colors = listOf(
                                                moodGlowColor.copy(alpha = 0.34f),
                                                Color.Transparent
                                            )
                                        )
                                    )
                            )

                            Surface(
                                shape = CircleShape,
                                color = colors.cardBackground.copy(alpha = 0.92f),
                                border = BorderStroke(1.5.dp, moodGlowColor.copy(alpha = 0.65f)),
                                shadowElevation = 10.dp,
                                modifier = Modifier
                                    .size(64.dp)
                                    .offset(y = sideFloatY.dp)
                                    .rotate(sideTilt)
                            ) {
                                AnimatedContent(
                                    targetState = activeMood,
                                    transitionSpec = {
                                        (fadeIn(tween(180)) + scaleIn(
                                            initialScale = 0.72f,
                                            animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy)
                                        )) togetherWith (fadeOut(tween(120)) + scaleOut(targetScale = 0.85f))
                                    },
                                    label = "side_mascot_expression"
                                ) { mood ->
                                    Image(
                                        painter = painterResource(id = mood.drawableRes()),
                                        contentDescription = "Anime Scout Mascot",
                                        contentScale = ContentScale.Fit,
                                        modifier = Modifier
                                            .fillMaxSize()
                                            .padding(4.dp)
                                    )
                                }
                            }

                            if (activeMood == AnimeBotMood.SLEEPY) {
                                Text(
                                    text = "zZ",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = colors.accentPrimary,
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .offset(
                                            x = (sideSleepZzz * 6f).dp,
                                            y = (-4f - sideSleepZzz * 14f).dp
                                        )
                                        .alpha((1f - sideSleepZzz).coerceIn(0f, 0.95f))
                                )
                            }
                        }
                    }

                    // ====================================================
                    // CLEAN COMPOSER BAR (No unasked keyboard / prompt bar)
                    // ====================================================
                    Surface(
                        color = colors.cardBackground.copy(alpha = 0.90f),
                        border = BorderStroke(0.5.dp, colors.borderSubtle.copy(alpha = 0.65f))
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Surface(
                                shape = RoundedCornerShape(24.dp),
                                color = colors.backgroundMain.copy(alpha = 0.84f),
                                border = BorderStroke(
                                    width = 1.dp,
                                    color = if (inputText.isNotBlank()) colors.accentPrimary.copy(alpha = 0.65f) else colors.borderSubtle
                                ),
                                modifier = Modifier.weight(1f)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 16.dp, vertical = 12.dp),
                                    contentAlignment = Alignment.CenterStart
                                ) {
                                    if (inputText.isEmpty()) {
                                        Text(
                                            text = "Describe anime...",
                                            fontSize = 13.5.sp,
                                            color = colors.textMuted,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    BasicTextField(
                                        value = inputText,
                                        onValueChange = { next ->
                                            inputText = next
                                            if (!isSearching) {
                                                botMood = if (next.isNotBlank()) AnimeBotMood.SURPRISED else AnimeBotMood.WHAT
                                            }
                                        },
                                        enabled = !isSearching,
                                        singleLine = true,
                                        textStyle = TextStyle(
                                            color = colors.textPrimary,
                                            fontSize = 14.sp
                                        ),
                                        cursorBrush = SolidColor(colors.accentPrimary),
                                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                                        keyboardActions = KeyboardActions(onSend = { submitQuery(inputText) }),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .testTag("ai_bot_chat_input")
                                    )
                                }
                            }

                            val canSend = inputText.isNotBlank() && !isSearching
                            Box(
                                modifier = Modifier
                                    .size(48.dp)
                                    .clip(CircleShape)
                                    .background(
                                        brush = if (canSend) {
                                            Brush.linearGradient(colors = accentGrad)
                                        } else {
                                            Brush.linearGradient(colors = accentGrad.map { it.copy(alpha = 0.28f) })
                                        }
                                    )
                                    .clickable(enabled = canSend) { submitQuery(inputText) }
                                    .pointerHoverIcon(PointerIcon.Hand)
                                    .testTag("ai_bot_send_button"),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.Send,
                                    contentDescription = "Send description",
                                    tint = if (canSend) colors.onAccentPrimary else colors.onAccentPrimary.copy(alpha = 0.55f),
                                    modifier = Modifier.size(19.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BotSuggestionAnimeCard(
    item: BotAnimeSuggestion,
    onClick: () -> Unit
) {
    val colors = AppTheme.colors
    val sourceColor = if (item.fromCommunity) colors.accentPrimary else Color(0xFF9D8CFF)

    Surface(
        shape = RoundedCornerShape(22.dp),
        color = colors.cardBackground.copy(alpha = 0.96f),
        border = BorderStroke(
            width = 1.dp,
            color = if (item.fromCommunity) colors.accentPrimary.copy(alpha = 0.48f) else colors.borderSubtle.copy(alpha = 0.78f)
        ),
        shadowElevation = 6.dp,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .clickable(onClick = onClick)
            .pointerHoverIcon(PointerIcon.Hand)
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.Top
            ) {
                ResilientPosterImage(
                    imageUrl = item.coverImage,
                    contentDescription = item.title,
                    modifier = Modifier
                        .width(74.dp)
                        .height(108.dp)
                        .clip(RoundedCornerShape(14.dp))
                )

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    // Priority Badge + Prominent Rating & Episodes Pills
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Surface(
                            shape = CircleShape,
                            color = sourceColor.copy(alpha = 0.16f),
                            border = BorderStroke(0.75.dp, sourceColor.copy(alpha = 0.44f))
                        ) {
                            Text(
                                text = if (item.fromCommunity) "★ Community" else "AniList",
                                fontSize = 9.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = sourceColor,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                            )
                        }

                        if (!item.scoreText.isNullOrBlank()) {
                            Surface(
                                shape = CircleShape,
                                color = colors.accentPrimary.copy(alpha = 0.15f),
                                border = BorderStroke(0.75.dp, colors.accentPrimary.copy(alpha = 0.38f))
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(3.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Filled.Star,
                                        contentDescription = null,
                                        tint = colors.accentPrimary,
                                        modifier = Modifier.size(11.dp)
                                    )
                                    Text(
                                        text = item.scoreText,
                                        fontSize = 10.5.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = colors.highlight
                                    )
                                }
                            }
                        }

                        Surface(
                            shape = CircleShape,
                            color = colors.elevatedSurface.copy(alpha = 0.92f),
                            border = BorderStroke(0.75.dp, colors.borderSubtle)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.PlayArrow,
                                    contentDescription = null,
                                    tint = colors.textSecondary,
                                    modifier = Modifier.size(11.dp)
                                )
                                Text(
                                    text = item.episodes?.let { "$it Eps" } ?: "Ongoing",
                                    fontSize = 10.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.textPrimary
                                )
                            }
                        }
                    }

                    Text(
                        text = item.title,
                        fontSize = 15.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        lineHeight = 19.sp
                    )

                    val metaLine = buildList {
                        item.year?.let { add(it.toString()) }
                        if (item.genres.isNotEmpty()) add(item.genres.take(3).joinToString(" • "))
                    }.joinToString(" • ")
                    if (metaLine.isNotBlank()) {
                        Text(
                            text = metaLine,
                            fontSize = 11.sp,
                            color = colors.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    Text(
                        text = item.summary,
                        fontSize = 12.sp,
                        color = colors.textSecondary,
                        lineHeight = 16.5.sp,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            if (!item.communityQuote.isNullOrBlank()) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.accentPrimary.copy(alpha = 0.09f),
                    border = BorderStroke(0.75.dp, colors.accentPrimary.copy(alpha = 0.25f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = buildAnnotatedString {
                            if (!item.communityAuthor.isNullOrBlank()) {
                                withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = colors.accentPrimary)) {
                                    append("@${item.communityAuthor}: ")
                                }
                            }
                            append("“${item.communityQuote}”")
                        },
                        fontSize = 11.5.sp,
                        color = colors.textSecondary,
                        lineHeight = 16.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)
                    )
                }
            }
        }
    }
}
