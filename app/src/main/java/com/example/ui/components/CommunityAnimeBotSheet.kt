package com.example.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.EaseInOutSine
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
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.zIndex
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

data class BotAnimeSuggestion(
    val animeId: Int,
    val title: String,
    val coverImage: String,
    val summary: String,
    val genres: List<String>,
    val scoreText: String?,
    val episodes: Int?,
    val year: Int?,
    val fromCommunity: Boolean,
    val communityQuote: String? = null,
    val communityAuthor: String? = null
)

data class BotChatMessage(
    val id: String,
    val isUser: Boolean,
    val text: String,
    val mood: AnimeBotMood = AnimeBotMood.WHAT,
    val suggestions: List<BotAnimeSuggestion> = emptyList()
)

private data class BotSearchIntent(
    val rawLower: String,
    val normalizedText: String,
    val coreTokens: List<String>,
    val matchedConcepts: List<String>,
    val matchedGenres: List<String>,
    val matchedTags: List<String>,
    val excludedGenres: Set<String>,
    val excludedTags: Set<String>,
    val specificNoteKeywords: Set<String>,
    val similarToTitle: String? = null,
    val formatFilter: String? = null,
    val maxEpisodes: Int? = null,
    val minEpisodes: Int? = null,
    val exactYear: Int? = null,
    val minYear: Int? = null,
    val maxYear: Int? = null,
    val highRatedOnly: Boolean = false,
    val isFollowUpMore: Boolean = false
)

private data class BotSearchOutcome(
    val replyText: String,
    val suggestions: List<BotAnimeSuggestion>,
    val mood: AnimeBotMood,
    val resolvedIntent: BotSearchIntent?
)

/**
 * Pure deterministic NLP + Keyword & Trope Engine (no real LLM/AI API).
 * Understands natural sentences, "similar to <anime>", negations ("no romance"),
 * episode/format/year constraints, follow-ups ("more", "something darker"),
 * word-boundary Community review matching (Priority 1), and multi-concept AniList matching (Priority 2).
 */
private object CommunityAnimeKeywordEngine {
    private val greetingExact = setOf(
        "hi", "hii", "hiii", "hey", "heyy", "hello", "yo", "sup", "hola", "namaste",
        "good morning", "good evening", "good night", "gm", "gn"
    )
    private val thanksExact = setOf(
        "thanks", "thank you", "thx", "ty", "tysm", "nice", "cool", "awesome", "great", "ok", "okay", "bye"
    )
    private val helpTriggers = setOf(
        "help", "who are you", "what can you do", "how do you work", "how does this work"
    )

    private val stopWords = setOf(
        "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with", "by",
        "from", "about", "into", "through", "during", "before", "after", "above", "below", "that",
        "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does",
        "did", "will", "would", "should", "could", "can", "may", "might", "must", "its", "it's",
        "i", "me", "my", "we", "our", "you", "your", "he", "she", "it", "they", "them", "their",
        "this", "these", "those", "who", "what", "which", "where", "when", "why", "how",
        "anime", "animes", "show", "shows", "series", "watch", "watching", "watched", "find",
        "suggest", "suggestion", "suggestions", "recommend", "recommendation", "recommendations",
        "looking", "want", "need", "like", "similar", "some", "something", "good", "nice",
        "please", "pls", "plz", "give", "tell", "get", "one", "ones", "really", "very", "super",
        "most", "more", "any", "just", "kind", "type", "style", "gets", "goes", "makes", "very",
        "where", "whose", "been", "also", "else", "other", "another", "different", "next",
        "main", "character", "characters", "mc", "protagonist", "guy", "girl", "boy", "man", "woman",
        "story", "plot", "vibe", "vibes", "mood", "feel", "feels", "feeling", "bit", "lot", "much"
    )

    // Normalize common multi-word anime phrases before tokenization so they never split awkwardly
    private val phraseNormalizations = listOf(
        Regex("\\bover\\s+powered\\b") to "overpowered",
        Regex("\\bop\\s+mc\\b") to "overpowered",
        Regex("\\bstrongest\\s+mc\\b") to "overpowered",
        Regex("\\bslice\\s+of\\s+life\\b") to "slice_of_life",
        Regex("\\btime\\s+travel\\b") to "time_travel",
        Regex("\\btime\\s+loop\\b") to "time_loop",
        Regex("\\bdeath\\s+game\\b") to "death_game",
        Regex("\\bbattle\\s+royale\\b") to "battle_royale",
        Regex("\\benemies\\s+to\\s+lovers\\b") to "enemies_to_lovers",
        Regex("\\bslow\\s+burn\\b") to "slow_burn",
        Regex("\\bweak\\s+to\\s+strong\\b") to "weak_to_strong",
        Regex("\\bzero\\s+to\\s+hero\\b") to "weak_to_strong",
        Regex("\\banti\\s*[-\\s]?hero\\b") to "anti_hero",
        Regex("\\bdark\\s+fantasy\\b") to "dark_fantasy",
        Regex("\\bhigh\\s+school\\b") to "high_school",
        Regex("\\bmartial\\s+arts\\b") to "martial_arts",
        Regex("\\bmagic\\s+school\\b") to "magic_school",
        Regex("\\bmagic\\s+academy\\b") to "magic_school",
        Regex("\\bhidden\\s+power\\b") to "hidden_power",
        Regex("\\bhides\\s+(?:his|her|their)\\s+power\\b") to "hidden_power",
        Regex("\\bfemale\\s+(?:lead|mc|protagonist)\\b") to "female_lead",
        Regex("\\bmale\\s+(?:lead|mc|protagonist)\\b") to "male_lead",
        Regex("\\bsci\\s*[-\\s]?fi\\b") to "scifi",
        Regex("\\brom\\s*[-\\s]?com\\b") to "romcom",
        Regex("\\btear\\s+jerker\\b") to "tearjerker",
        Regex("\\bpost\\s*[-\\s]?apocalyptic\\b") to "post_apocalyptic",
        Regex("\\bmind\\s+games?\\b") to "mindgames",
        Regex("\\blove\\s+triangle\\b") to "love_triangle",
        Regex("\\bdemon\\s+king\\b") to "demon_king",
        Regex("\\bdemon\\s+lord\\b") to "demon_king",
        Regex("\\banother\\s+world\\b") to "isekai",
        Regex("\\bnew\\s+world\\b") to "isekai",
        Regex("\\bvideo\\s+game\\b") to "video_game",
        Regex("\\bvirtual\\s+world\\b") to "virtual_world",
        Regex("\\bmak(?:e|es)\\s+me\\s+cry\\b") to "tearjerker",
        Regex("\\bfeel\\s+good\\b") to "cozy",
        Regex("\\blong\\s+running\\b") to "long_running"
    )

    private data class ConceptRule(
        val id: String,
        val label: String,
        val triggers: Set<String>,
        val genres: List<String> = emptyList(),
        val tags: List<String> = emptyList(),
        val noteWords: List<String> = emptyList(), // Strict specific words safe for Community review text matching
        val synopsisHints: List<String> = emptyList()
    )

    private val conceptRules = listOf(
        ConceptRule(
            id = "isekai",
            label = "Isekai",
            triggers = setOf("isekai", "reincarnated", "reincarnation", "transported", "summoned", "transmigrated", "truck", "portal"),
            genres = listOf("Fantasy"),
            tags = listOf("Isekai", "Reincarnation"),
            noteWords = listOf("isekai", "reincarnated", "reincarnation", "transported", "summoned"),
            synopsisHints = listOf("another world", "reincarnat", "summoned", "isekai", "fantasy world")
        ),
        ConceptRule(
            id = "overpowered",
            label = "Overpowered MC",
            triggers = setOf("overpowered", "op", "strongest", "cheat", "godlike", "unbeatable", "hidden_power", "leveling", "solo", "dungeon", "necromancer", "system", "weak_to_strong", "demon_king"),
            genres = listOf("Action", "Fantasy"),
            tags = listOf("Super Power", "Dungeon"),
            noteWords = listOf("overpowered", "strongest", "dungeon", "leveling", "necromancer", "cheat", "solo", "hype"),
            synopsisHints = listOf("strongest", "overpower", "dungeon", "level", "awakened", "unrivaled", "demon lord", "cheat", "ability")
        ),
        ConceptRule(
            id = "dark_fantasy",
            label = "Dark Fantasy",
            triggers = setOf("dark_fantasy"),
            genres = listOf("Action", "Fantasy", "Drama"),
            tags = listOf("Tragedy", "Gore", "Demons"),
            noteWords = listOf("dark", "brutal", "grim", "bleak", "gore", "demons"),
            synopsisHints = listOf("dark", "demon", "curse", "blood", "brutal", "despair")
        ),
        ConceptRule(
            id = "dark",
            label = "Dark & Gritty",
            triggers = setOf("dark", "gore", "brutal", "grim", "bleak", "mature", "seinen", "edgy", "bloody", "violent", "disturbing"),
            genres = listOf("Drama", "Thriller"),
            tags = listOf("Gore", "Tragedy", "Seinen"),
            noteWords = listOf("dark", "gore", "brutal", "grim", "bleak", "seinen", "mature", "disturbing"),
            synopsisHints = listOf("brutal", "blood", "dark", "cruel", "grim", "corrupt")
        ),
        ConceptRule(
            id = "revenge",
            label = "Revenge & Anti-Hero",
            triggers = setOf("revenge", "vengeance", "betrayed", "betrayal", "anti_hero", "villain", "ruthless", "cold"),
            genres = listOf("Action", "Drama"),
            tags = listOf("Revenge", "Anti-Hero"),
            noteWords = listOf("revenge", "betrayed", "betrayal", "vengeance", "anti-hero", "villain"),
            synopsisHints = listOf("revenge", "betray", "avenge", "vengeance", "ruthless")
        ),
        ConceptRule(
            id = "action",
            label = "Action",
            triggers = setOf("action", "fight", "fights", "fighting", "battle", "battles", "combat", "shonen", "shounen", "epic", "hype", "sakuga", "badass"),
            genres = listOf("Action"),
            tags = listOf("Shounen"),
            noteWords = listOf("action", "fights", "fighting", "battle", "combat", "sakuga", "hype", "badass"),
            synopsisHints = listOf("battle", "fight", "combat", "warrior", "enemy")
        ),
        ConceptRule(
            id = "adventure",
            label = "Adventure",
            triggers = setOf("adventure", "journey", "travel", "quest", "explore", "exploration", "expedition"),
            genres = listOf("Adventure"),
            tags = listOf("Travel"),
            noteWords = listOf("adventure", "journey", "travel", "quest", "expedition"),
            synopsisHints = listOf("journey", "adventure", "quest", "travel", "voyage")
        ),
        ConceptRule(
            id = "fantasy",
            label = "Fantasy",
            triggers = setOf("fantasy", "magic", "mage", "wizard", "witch", "elf", "elves", "dragon", "dragons", "guild", "spell", "medieval", "kingdom", "magic_school"),
            genres = listOf("Fantasy"),
            tags = listOf("Magic"),
            noteWords = listOf("fantasy", "magic", "mage", "wizard", "dragon", "elf", "guild", "medieval"),
            synopsisHints = listOf("magic", "mage", "kingdom", "dragon", "fantasy", "guild", "wizard")
        ),
        ConceptRule(
            id = "psychological",
            label = "Psychological",
            triggers = setOf("psychological", "mindgames", "smart", "genius", "strategy", "strategic", "manipulate", "manipulation", "twist", "twists", "philosophical", "deep", "complex"),
            genres = listOf("Psychological", "Thriller"),
            tags = listOf("Philosophy", "Conspiracy"),
            noteWords = listOf("psychological", "mindgames", "genius", "strategy", "twist", "twists", "manipulate", "philosophical"),
            synopsisHints = listOf("psychological", "genius", "manipulat", "intellect", "mind", "conspiracy", "truth")
        ),
        ConceptRule(
            id = "thriller",
            label = "Thriller",
            triggers = setOf("thriller", "suspense", "intense", "tension", "edge", "cat", "hunt"),
            genres = listOf("Thriller"),
            tags = listOf("Conspiracy"),
            noteWords = listOf("thriller", "suspense", "intense", "tension"),
            synopsisHints = listOf("thriller", "suspense", "killer", "conspiracy", "deadly")
        ),
        ConceptRule(
            id = "mystery",
            label = "Mystery",
            triggers = setOf("mystery", "detective", "crime", "murder", "investigate", "investigation", "palace", "poison", "clues", "whodunit", "conspiracy", "secret"),
            genres = listOf("Mystery"),
            tags = listOf("Detective", "Crime"),
            noteWords = listOf("mystery", "detective", "crime", "murder", "poison", "palace", "investigation"),
            synopsisHints = listOf("mystery", "detective", "murder", "investigat", "crime", "case", "secret")
        ),
        ConceptRule(
            id = "romance",
            label = "Romance",
            triggers = setOf("romance", "romantic", "love", "romcom", "couple", "crush", "wholesome", "cute", "sweet", "heartwarming", "dating", "marriage", "enemies_to_lovers", "slow_burn", "love_triangle", "shoujo", "josei"),
            genres = listOf("Romance"),
            tags = listOf("Heterosexual"),
            noteWords = listOf("romance", "romantic", "romcom", "wholesome", "couple", "sweet", "crush", "heartwarming"),
            synopsisHints = listOf("love", "romance", "crush", "relationship", "feelings", "marry", "heart")
        ),
        ConceptRule(
            id = "sad",
            label = "Emotional & Sad",
            triggers = setOf("sad", "cry", "crying", "emotional", "tearjerker", "tragedy", "tragic", "heartbreak", "depressing", "melancholy", "drama", "bittersweet", "tears"),
            genres = listOf("Drama"),
            tags = listOf("Tragedy"),
            noteWords = listOf("sad", "cry", "crying", "emotional", "tearjerker", "tragedy", "heartbreak", "tears", "bittersweet"),
            synopsisHints = listOf("tragic", "grief", "loss", "tears", "emotional", "pain", "heartbreak")
        ),
        ConceptRule(
            id = "comedy",
            label = "Comedy",
            triggers = setOf("comedy", "funny", "hilarious", "laugh", "parody", "gag", "absurd", "chaotic", "humor", "goofy", "romcom"),
            genres = listOf("Comedy"),
            tags = listOf("Parody", "Slapstick"),
            noteWords = listOf("comedy", "funny", "hilarious", "laugh", "parody", "chaotic", "goofy"),
            synopsisHints = listOf("comedy", "hilarious", "absurd", "misadventure", "chaotic", "parody")
        ),
        ConceptRule(
            id = "cozy",
            label = "Cozy & Slice of Life",
            triggers = setOf("cozy", "chill", "relaxing", "healing", "peaceful", "calm", "slice_of_life", "comfort", "iyashikei", "camp", "camping", "wholesome", "relax"),
            genres = listOf("Slice of Life"),
            tags = listOf("Iyashikei"),
            noteWords = listOf("cozy", "chill", "relaxing", "healing", "peaceful", "iyashikei", "comfort"),
            synopsisHints = listOf("peaceful", "everyday", "daily life", "relax", "gentle", "quiet", "warm")
        ),
        ConceptRule(
            id = "scifi",
            label = "Sci-Fi & Cyberpunk",
            triggers = setOf("scifi", "space", "cyberpunk", "future", "futuristic", "dystopia", "dystopian", "alien", "aliens", "android", "robot", "robots", "tech"),
            genres = listOf("Sci-Fi"),
            tags = listOf("Cyberpunk", "Space"),
            noteWords = listOf("scifi", "sci-fi", "cyberpunk", "space", "futuristic", "dystopian", "android"),
            synopsisHints = listOf("future", "space", "cyber", "colony", "android", "technology", "planet")
        ),
        ConceptRule(
            id = "mecha",
            label = "Mecha",
            triggers = setOf("mecha", "mech", "gundam", "pilot", "eva", "giant"),
            genres = listOf("Mecha"),
            tags = listOf("Real Robot", "Super Robot"),
            noteWords = listOf("mecha", "mech", "gundam", "pilot"),
            synopsisHints = listOf("mecha", "pilot", "giant robot", "mobile suit")
        ),
        ConceptRule(
            id = "time",
            label = "Time Travel & Loops",
            triggers = setOf("time_travel", "time_loop", "timetravel", "timeloop", "rewind", "regression", "timeline", "loop"),
            genres = listOf("Sci-Fi", "Thriller"),
            tags = listOf("Time Manipulation"),
            noteWords = listOf("time travel", "time loop", "timeloop", "rewind", "regression", "timeline"),
            synopsisHints = listOf("time travel", "back in time", "time loop", "past", "timeline", "rewind")
        ),
        ConceptRule(
            id = "horror",
            label = "Horror & Supernatural",
            triggers = setOf("horror", "scary", "creepy", "ghost", "ghosts", "curse", "cursed", "supernatural", "occult", "paranormal", "haunted", "youkai", "spirit", "spirits"),
            genres = listOf("Horror", "Supernatural"),
            tags = listOf("Ghost", "Youkai"),
            noteWords = listOf("horror", "scary", "creepy", "ghost", "curse", "cursed", "supernatural", "occult"),
            synopsisHints = listOf("ghost", "curse", "spirit", "supernatural", "haunt", "terrify", "occult")
        ),
        ConceptRule(
            id = "demons_vampires",
            label = "Demons & Vampires",
            triggers = setOf("demon", "demons", "vampire", "vampires", "devil", "angel", "angels", "undead", "zombie", "zombies", "monster", "monsters"),
            genres = listOf("Action", "Supernatural"),
            tags = listOf("Demons", "Vampire"),
            noteWords = listOf("demon", "demons", "vampire", "vampires", "zombie", "undead", "monsters"),
            synopsisHints = listOf("demon", "vampire", "zombie", "monster", "undead", "devil")
        ),
        ConceptRule(
            id = "school",
            label = "School & Academy",
            triggers = setOf("school", "high_school", "highschool", "academy", "college", "university", "student", "club", "classroom", "delinquent", "magic_school"),
            genres = emptyList(),
            tags = listOf("School"),
            noteWords = listOf("school", "academy", "college", "student", "classroom", "club"),
            synopsisHints = listOf("high school", "academy", "student", "classroom", "school")
        ),
        ConceptRule(
            id = "music",
            label = "Music & Band",
            triggers = setOf("music", "band", "rock", "guitar", "piano", "violin", "idol", "singing", "song", "concert", "jazz", "orchestra"),
            genres = listOf("Music"),
            tags = listOf("Band", "Idol"),
            noteWords = listOf("music", "band", "guitar", "piano", "idol", "concert", "jazz"),
            synopsisHints = listOf("music", "band", "guitar", "piano", "idol", "concert", "song")
        ),
        ConceptRule(
            id = "sports",
            label = "Sports",
            triggers = setOf("sports", "sport", "football", "soccer", "basketball", "volleyball", "boxing", "tennis", "baseball", "racing", "cycling", "swimming", "tournament"),
            genres = listOf("Sports"),
            tags = listOf("Football", "Volleyball", "Basketball", "Boxing"),
            noteWords = listOf("sports", "football", "soccer", "volleyball", "basketball", "boxing", "tournament"),
            synopsisHints = listOf("team", "championship", "tournament", "volleyball", "basketball", "soccer", "boxing", "coach")
        ),
        ConceptRule(
            id = "samurai_war",
            label = "Samurai, Swordplay & War",
            triggers = setOf("samurai", "sword", "swords", "swordsman", "katana", "ninja", "shinobi", "historical", "edo", "war", "military", "army", "soldier", "viking", "vikings"),
            genres = listOf("Action"),
            tags = listOf("Swordplay", "Historical", "Military"),
            noteWords = listOf("samurai", "sword", "katana", "ninja", "historical", "military", "viking"),
            synopsisHints = listOf("samurai", "sword", "ninja", "war", "military", "kingdom", "battlefield", "viking")
        ),
        ConceptRule(
            id = "martial",
            label = "Martial Arts & Cultivation",
            triggers = setOf("martial_arts", "martial", "kungfu", "cultivation", "donghua", "murim", "immortal", "sect", "wuxia", "xianxia"),
            genres = listOf("Action"),
            tags = listOf("Martial Arts", "Cultivation"),
            noteWords = listOf("martial", "cultivation", "donghua", "murim", "sect", "wuxia"),
            synopsisHints = listOf("martial", "cultivat", "sect", "immortal", "qi", "fighter")
        ),
        ConceptRule(
            id = "food",
            label = "Food & Cooking",
            triggers = setOf("food", "cooking", "chef", "gourmet", "baking", "restaurant", "ramen", "cafe", "coffee", "cuisine"),
            genres = listOf("Slice of Life"),
            tags = listOf("Food"),
            noteWords = listOf("food", "cooking", "chef", "gourmet", "ramen", "restaurant"),
            synopsisHints = listOf("cook", "chef", "dish", "restaurant", "food", "cuisine", "cafe")
        ),
        ConceptRule(
            id = "villainess",
            label = "Villainess & Royalty",
            triggers = setOf("villainess", "otome", "duchess", "princess", "royalty", "noble", "nobility", "empress"),
            genres = listOf("Fantasy", "Romance"),
            tags = listOf("Villainess"),
            noteWords = listOf("villainess", "otome", "princess", "duchess", "royalty"),
            synopsisHints = listOf("villainess", "otome", "duke", "princess", "noble", "engagement")
        ),
        ConceptRule(
            id = "survival",
            label = "Survival & Death Games",
            triggers = setOf("survival", "death_game", "battle_royale", "gambling", "apocalypse", "post_apocalyptic", "escape", "trapped"),
            genres = listOf("Thriller", "Action"),
            tags = listOf("Survival", "Battle Royale", "Post-Apocalyptic"),
            noteWords = listOf("survival", "death game", "battle royale", "gambling", "apocalypse"),
            synopsisHints = listOf("survive", "survival", "deadly game", "apocalypse", "gamble", "trapped")
        ),
        ConceptRule(
            id = "gaming",
            label = "Gaming & Virtual Worlds",
            triggers = setOf("gaming", "gamer", "mmorpg", "mmo", "vr", "vrmmo", "video_game", "virtual_world", "esports"),
            genres = listOf("Action", "Adventure"),
            tags = listOf("Video Games", "Virtual World"),
            noteWords = listOf("mmorpg", "vrmmo", "gamer", "virtual", "esports"),
            synopsisHints = listOf("vr", "virtual", "mmorpg", "online game", "player", "guild")
        ),
        ConceptRule(
            id = "crime_mafia",
            label = "Assassins & Underworld",
            triggers = setOf("assassin", "assassins", "hitman", "mafia", "yakuza", "gang", "gangs", "spy", "spies", "espionage", "bounty"),
            genres = listOf("Action"),
            tags = listOf("Assassins", "Mafia", "Crime"),
            noteWords = listOf("assassin", "mafia", "yakuza", "spy", "espionage", "hitman", "bounty"),
            synopsisHints = listOf("assassin", "mafia", "yakuza", "spy", "bounty", "underworld", "syndicate")
        ),
        ConceptRule(
            id = "female_lead",
            label = "Female Lead",
            triggers = setOf("female_lead", "heroine"),
            genres = emptyList(),
            tags = listOf("Female Protagonist"),
            noteWords = listOf("female lead", "heroine", "fmc"),
            synopsisHints = listOf("she ", "her ", "young woman", "girl ")
        ),
        ConceptRule(
            id = "harem",
            label = "Harem",
            triggers = setOf("harem"),
            genres = listOf("Romance"),
            tags = listOf("Harem"),
            noteWords = listOf("harem"),
            synopsisHints = listOf("harem")
        ),
        ConceptRule(
            id = "ecchi",
            label = "Ecchi",
            triggers = setOf("ecchi", "fanservice"),
            genres = listOf("Ecchi"),
            tags = emptyList(),
            noteWords = listOf("ecchi", "fanservice"),
            synopsisHints = listOf("ecchi")
        )
    )

    private fun hasWholeWord(haystack: String, word: String): Boolean {
        if (word.isBlank() || haystack.isBlank()) return false
        val escaped = Regex.escape(word)
        return Regex("(?<![a-z0-9])$escaped(?![a-z0-9])", RegexOption.IGNORE_CASE).containsMatchIn(haystack)
    }

    private fun extractSimilarToTitle(raw: String): String? {
        val patterns = listOf(
            Regex("(?:anime|shows?|series|something|anything|recommendations?)\\s+(?:like|similar\\s+to|same\\s+(?:as|vibe\\s+as)|reminds?\\s+me\\s+of)\\s+([a-z0-9][a-z0-9\\s:'\\-!?.]{1,48})", RegexOption.IGNORE_CASE),
            Regex("^(?:like|similar\\s+to|same\\s+as|after\\s+watching|reminds?\\s+me\\s+of)\\s+([a-z0-9][a-z0-9\\s:'\\-!?.]{1,48})", RegexOption.IGNORE_CASE)
        )
        for (p in patterns) {
            val match = p.find(raw.trim()) ?: continue
            var candidate = match.groupValues[1]
                .replace(Regex("\\b(?:but|with|without|no|not|except|please|pls|plz)\\b.*$", RegexOption.IGNORE_CASE), "")
                .trim(' ', '.', ',', '!', '?', '"', '\'')
            if (candidate.length < 2) continue
            // Make sure the captured text isn't just generic genre words like "like dark fantasy" or "like action anime"
            val normCand = normalizePhrases(candidate.lowercase(Locale.ROOT))
            val candTokens = normCand.split(Regex("\\s+")).filter { it.isNotBlank() && it !in stopWords }
            if (candTokens.isEmpty()) continue
            val allAreGenericConcepts = candTokens.all { tok ->
                conceptRules.any { r -> tok in r.triggers } || tok in setOf("short", "long", "new", "old", "movie", "movies", "peak", "top", "best", "good", "great")
            }
            if (!allAreGenericConcepts) {
                return candidate
            }
        }
        return null
    }

    private fun normalizePhrases(lower: String): String {
        var text = lower
        for ((regex, repl) in phraseNormalizations) {
            text = regex.replace(text, repl)
        }
        return text
    }

    private fun parseIntent(input: String, previousIntent: BotSearchIntent?): BotSearchIntent {
        val rawLower = input.trim().lowercase(Locale.ROOT)
        val normalized = normalizePhrases(rawLower)
        val similarTo = extractSimilarToTitle(input)

        // Extract negations ("no romance", "not isekai", "without harem", "no ecchi")
        val excludedGenres = LinkedHashSet<String>()
        val excludedTags = LinkedHashSet<String>()
        val negatedTerms = LinkedHashSet<String>()
        val negRegex = Regex("\\b(?:no|not|without|except|avoid|hate|minus)\\s+([a-z0-9_]+)(?:\\s+(?:or|and)\\s+([a-z0-9_]+))?")
        for (m in negRegex.findAll(normalized)) {
            listOfNotNull(m.groupValues.getOrNull(1), m.groupValues.getOrNull(2))
                .filter { it.isNotBlank() }
                .forEach { term ->
                    negatedTerms.add(term)
                    conceptRules.filter { term in it.triggers }.forEach { r ->
                        excludedGenres.addAll(r.genres)
                        excludedTags.addAll(r.tags)
                    }
                }
        }

        // Remove negated clauses before extracting positive keywords
        val positiveText = negRegex.replace(normalized, " ")
        val tokens = positiveText
            .replace(Regex("[^a-z0-9_\\s'-]"), " ")
            .split(Regex("\\s+"))
            .map { it.trim('\'', '-') }
            .filter { it.length >= 2 && it !in stopWords && it !in negatedTerms }
            .distinct()

        // Constraints: format, episodes, year, quality
        var formatFilter: String? = null
        if (hasWholeWord(positiveText, "movie") || hasWholeWord(positiveText, "movies") || hasWholeWord(positiveText, "film")) {
            formatFilter = "MOVIE"
        } else if (hasWholeWord(positiveText, "ova")) {
            formatFilter = "OVA"
        }

        var maxEpisodes: Int? = null
        var minEpisodes: Int? = null
        val underEpsMatch = Regex("(?:under|below|less\\s+than|max|<=?)\\s*(\\d{1,3})\\s*(?:eps?|episodes?)?").find(positiveText)
        val exactEpsMatch = Regex("\\b(\\d{1,2})\\s*(?:eps?|episodes?)\\b").find(positiveText)
        if (underEpsMatch != null) {
            maxEpisodes = underEpsMatch.groupValues[1].toIntOrNull()?.coerceIn(1, 200)
        } else if (exactEpsMatch != null) {
            val n = exactEpsMatch.groupValues[1].toIntOrNull()
            if (n != null && n <= 26) maxEpisodes = n + 2
        } else if (hasWholeWord(positiveText, "short") || hasWholeWord(positiveText, "shorter") || hasWholeWord(positiveText, "mini") || hasWholeWord(positiveText, "quick") || positiveText.contains("1 season")) {
            maxEpisodes = 14
        } else if (hasWholeWord(positiveText, "long") || hasWholeWord(positiveText, "longer") || hasWholeWord(positiveText, "long_running") || positiveText.contains("100+")) {
            minEpisodes = 36
        }

        var exactYear: Int? = null
        var minYear: Int? = null
        var maxYear: Int? = null
        val yearMatch = Regex("\\b(19[89]\\d|20[0-2]\\d)\\b").find(positiveText)
        if (yearMatch != null) {
            exactYear = yearMatch.groupValues[1].toIntOrNull()
        } else if (hasWholeWord(positiveText, "new") || hasWholeWord(positiveText, "recent") || hasWholeWord(positiveText, "latest") || hasWholeWord(positiveText, "modern")) {
            minYear = 2022
        } else if (hasWholeWord(positiveText, "classic") || hasWholeWord(positiveText, "old") || hasWholeWord(positiveText, "retro") || hasWholeWord(positiveText, "90s") || hasWholeWord(positiveText, "2000s")) {
            maxYear = 2012
        }

        val highRatedOnly = listOf("peak", "masterpiece", "goat", "goated", "best", "top", "highly rated", "must watch", "10/10", "5/5")
            .any { hasWholeWord(positiveText, it) || positiveText.contains(it) }

        val constraintWords = setOf(
            "movie", "movies", "film", "ova", "short", "shorter", "mini", "quick", "long", "longer",
            "long_running", "new", "recent", "latest", "modern", "classic", "old", "retro", "90s", "2000s",
            "peak", "masterpiece", "goat", "goated", "best", "top", "eps", "ep", "episodes", "episode",
            "season", "under", "below", "completed", "finished", "ongoing", "underrated"
        )

        val matchedConcepts = LinkedHashSet<String>()
        val genres = LinkedHashSet<String>()
        val tags = LinkedHashSet<String>()
        val specificNoteWords = LinkedHashSet<String>()

        for (rule in conceptRules) {
            val hit = tokens.any { tok -> tok in rule.triggers }
            if (hit) {
                matchedConcepts.add(rule.id)
                rule.genres.filter { it !in excludedGenres }.forEach { genres.add(it) }
                rule.tags.filter { it !in excludedTags }.forEach { tags.add(it) }
                rule.noteWords.forEach { specificNoteWords.add(it) }
            }
        }

        val coreTokens = tokens.filter { it !in constraintWords && !it.all(Char::isDigit) }
        coreTokens.filter { it.length >= 3 }.forEach { specificNoteWords.add(it.replace('_', ' ')) }

        // Detect follow-up ("more", "another", "different", "more but darker", "shorter ones")
        val asksMore = hasWholeWord(rawLower, "more") ||
            hasWholeWord(rawLower, "another") ||
            hasWholeWord(rawLower, "different") ||
            hasWholeWord(rawLower, "next") ||
            rawLower.contains("anything else") ||
            rawLower.contains("give me more")

        val isFollowUp = previousIntent != null && (
            asksMore ||
                (coreTokens.isEmpty() && (maxEpisodes != null || minEpisodes != null || formatFilter != null || minYear != null || maxYear != null || excludedGenres.isNotEmpty() || excludedTags.isNotEmpty())) ||
                (rawLower.startsWith("but ") || rawLower.startsWith("something "))
            )

        if (isFollowUp && previousIntent != null) {
            val mergedGenres = (previousIntent.matchedGenres + genres).filter { it !in excludedGenres }.distinct()
            val mergedTags = (previousIntent.matchedTags + tags).filter { it !in excludedTags }.distinct()
            val mergedConcepts = (previousIntent.matchedConcepts + matchedConcepts).distinct()
            val mergedNotes = (previousIntent.specificNoteKeywords + specificNoteWords)
            return BotSearchIntent(
                rawLower = rawLower,
                normalizedText = normalized,
                coreTokens = (coreTokens.ifEmpty { previousIntent.coreTokens }).distinct(),
                matchedConcepts = mergedConcepts,
                matchedGenres = mergedGenres,
                matchedTags = mergedTags,
                excludedGenres = previousIntent.excludedGenres + excludedGenres,
                excludedTags = previousIntent.excludedTags + excludedTags,
                specificNoteKeywords = mergedNotes,
                similarToTitle = similarTo ?: previousIntent.similarToTitle,
                formatFilter = formatFilter ?: previousIntent.formatFilter,
                maxEpisodes = maxEpisodes ?: previousIntent.maxEpisodes,
                minEpisodes = minEpisodes ?: previousIntent.minEpisodes,
                exactYear = exactYear ?: previousIntent.exactYear,
                minYear = minYear ?: previousIntent.minYear,
                maxYear = maxYear ?: previousIntent.maxYear,
                highRatedOnly = highRatedOnly || previousIntent.highRatedOnly,
                isFollowUpMore = true
            )
        }

        return BotSearchIntent(
            rawLower = rawLower,
            normalizedText = normalized,
            coreTokens = coreTokens,
            matchedConcepts = matchedConcepts.toList(),
            matchedGenres = genres.toList(),
            matchedTags = tags.toList(),
            excludedGenres = excludedGenres,
            excludedTags = excludedTags,
            specificNoteKeywords = specificNoteWords,
            similarToTitle = similarTo,
            formatFilter = formatFilter,
            maxEpisodes = maxEpisodes,
            minEpisodes = minEpisodes,
            exactYear = exactYear,
            minYear = minYear,
            maxYear = maxYear,
            highRatedOnly = highRatedOnly,
            isFollowUpMore = false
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
        if (cleaned.length <= 160) return cleaned
        val cut = cleaned.take(157)
        val lastPeriod = cut.lastIndexOf('.')
        val lastSpace = cut.lastIndexOf(' ')
        return when {
            lastPeriod >= 90 -> cut.substring(0, lastPeriod + 1)
            lastSpace >= 90 -> cut.substring(0, lastSpace) + "…"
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
        val romajiTitle: String,
        val cover: String,
        val description: String,
        val genres: List<String>,
        val tags: List<String>,
        val averageScore: Int?,
        val episodes: Int?,
        val year: Int?,
        val format: String?
    )

    private fun parseMediaObject(m: JSONObject?): AniListMeta? {
        if (m == null) return null
        val id = m.optInt("id", 0)
        if (id <= 0) return null
        val titleObj = m.optJSONObject("title")
        val english = titleObj?.optString("english")?.takeIf { it.isNotBlank() && it != "null" }
        val romaji = titleObj?.optString("romaji")?.takeIf { it.isNotBlank() && it != "null" }
        val native = titleObj?.optString("native")?.takeIf { it.isNotBlank() && it != "null" }
        val title = english ?: romaji ?: native ?: "Anime #$id"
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
        val format = m.optString("format", "").takeIf { it.isNotBlank() && it != "null" }
        return AniListMeta(
            id = id,
            title = title,
            romajiTitle = romaji ?: title,
            cover = cover,
            description = m.optString("description", ""),
            genres = genres,
            tags = tags,
            averageScore = avgScore,
            episodes = eps,
            year = year,
            format = format
        )
    }

    private fun parseMediaArray(arr: JSONArray?): List<AniListMeta> {
        if (arr == null) return emptyList()
        val list = ArrayList<AniListMeta>(arr.length())
        for (i in 0 until arr.length()) {
            parseMediaObject(arr.optJSONObject(i))?.let { list.add(it) }
        }
        return list
    }

    private const val MEDIA_FIELDS =
        "id title{english romaji native} coverImage{large extraLarge} description(asHtml:false) genres tags{name} averageScore episodes seasonYear format"

    private fun fetchAniListByIds(ids: List<Int>): Map<Int, AniListMeta> {
        if (ids.isEmpty()) return emptyMap()
        val gql = "query(\$ids:[Int]){Page(page:1,perPage:25){media(type:ANIME,id_in:\$ids,isAdult:false){$MEDIA_FIELDS}}}"
        val vars = JSONObject().put("ids", JSONArray(ids.distinct().take(25)))
        val arr = postAniList(gql, vars)?.optJSONObject("Page")?.optJSONArray("media")
        return parseMediaArray(arr).associateBy { it.id }
    }

    private data class SimilarAnimeResult(
        val referenceAnime: AniListMeta,
        val recommendations: List<AniListMeta>
    )

    private fun fetchSimilarToAnime(titleQuery: String): SimilarAnimeResult? {
        val gql = "query(\$search:String){" +
            "Media(type:ANIME,search:\$search,isAdult:false){" +
            "$MEDIA_FIELDS " +
            "recommendations(sort:[RATING_DESC],page:1,perPage:14){" +
            "nodes{rating mediaRecommendation{$MEDIA_FIELDS}}" +
            "}}}"
        val mediaObj = postAniList(gql, JSONObject().put("search", titleQuery))?.optJSONObject("Media")
        val ref = parseMediaObject(mediaObj) ?: return null
        val recNodes = mediaObj?.optJSONObject("recommendations")?.optJSONArray("nodes")
        val recs = ArrayList<AniListMeta>()
        if (recNodes != null) {
            for (i in 0 until recNodes.length()) {
                val recMedia = parseMediaObject(recNodes.optJSONObject(i)?.optJSONObject("mediaRecommendation"))
                if (recMedia != null && recMedia.id != ref.id) {
                    recs.add(recMedia)
                }
            }
        }
        return SimilarAnimeResult(ref, recs)
    }

    private fun buildFilteredAniListQuery(
        intent: BotSearchIntent,
        useGenres: List<String>,
        useTags: List<String>,
        searchPhrase: String? = null
    ): List<AniListMeta> {
        val varDefs = ArrayList<String>()
        val argList = ArrayList<String>()
        val vars = JSONObject()

        argList.add("type:ANIME")
        argList.add("isAdult:false")

        if (!searchPhrase.isNullOrBlank()) {
            varDefs.add("\$search:String")
            argList.add("search:\$search")
            vars.put("search", searchPhrase)
        }
        if (useGenres.isNotEmpty()) {
            varDefs.add("\$genres:[String]")
            argList.add("genre_in:\$genres")
            vars.put("genres", JSONArray(useGenres.take(3)))
        }
        if (useTags.isNotEmpty()) {
            varDefs.add("\$tags:[String]")
            argList.add("tag_in:\$tags")
            vars.put("tags", JSONArray(useTags.take(4)))
        }
        if (intent.excludedGenres.isNotEmpty()) {
            varDefs.add("\$notGenres:[String]")
            argList.add("genre_not_in:\$notGenres")
            vars.put("notGenres", JSONArray(intent.excludedGenres.toList()))
        }
        if (intent.excludedTags.isNotEmpty()) {
            varDefs.add("\$notTags:[String]")
            argList.add("tag_not_in:\$notTags")
            vars.put("notTags", JSONArray(intent.excludedTags.toList()))
        }
        intent.formatFilter?.let {
            varDefs.add("\$format:MediaFormat")
            argList.add("format:\$format")
            vars.put("format", it)
        }
        intent.maxEpisodes?.let {
            varDefs.add("\$maxEps:Int")
            argList.add("episodes_lesser:\$maxEps")
            vars.put("maxEps", it + 1)
        }
        intent.minEpisodes?.let {
            varDefs.add("\$minEps:Int")
            argList.add("episodes_greater:\$minEps")
            vars.put("minEps", it - 1)
        }
        intent.exactYear?.let {
            varDefs.add("\$year:Int")
            argList.add("seasonYear:\$year")
            vars.put("year", it)
        }
        if (intent.exactYear == null && intent.minYear != null) {
            varDefs.add("\$startDate:FuzzyDateInt")
            argList.add("startDate_greater:\$startDate")
            vars.put("startDate", intent.minYear * 10000)
        }
        if (intent.exactYear == null && intent.maxYear != null) {
            varDefs.add("\$endDate:FuzzyDateInt")
            argList.add("startDate_lesser:\$endDate")
            vars.put("endDate", (intent.maxYear + 1) * 10000)
        }

        val sortExpr = if (!searchPhrase.isNullOrBlank()) "[SEARCH_MATCH,POPULARITY_DESC]" else "[SCORE_DESC,POPULARITY_DESC]"
        argList.add("sort:$sortExpr")

        val header = if (varDefs.isNotEmpty()) "query(${varDefs.joinToString(",")})" else "query"
        val gql = "$header{Page(page:1,perPage:24){media(${argList.joinToString(",")}){$MEDIA_FIELDS}}}"
        return parseMediaArray(postAniList(gql, vars)?.optJSONObject("Page")?.optJSONArray("media"))
    }

    private fun satisfiesConstraints(meta: AniListMeta?, fallbackEpisodes: Int?, intent: BotSearchIntent): Boolean {
        if (meta != null) {
            if (intent.excludedGenres.any { ex -> meta.genres.any { it.equals(ex, true) } }) return false
            if (intent.excludedTags.any { ex -> meta.tags.any { it.equals(ex, true) } }) return false
            if (intent.formatFilter != null && meta.format != null && !meta.format.equals(intent.formatFilter, true)) return false
            val eps = meta.episodes ?: fallbackEpisodes
            if (intent.maxEpisodes != null && eps != null && eps > intent.maxEpisodes) return false
            if (intent.minEpisodes != null && eps != null && eps < intent.minEpisodes) return false
            if (intent.exactYear != null && meta.year != null && meta.year != intent.exactYear) return false
            if (intent.minYear != null && meta.year != null && meta.year < intent.minYear) return false
            if (intent.maxYear != null && meta.year != null && meta.year > intent.maxYear) return false
        }
        return true
    }

    /**
     * Scores how well an AniList anime satisfies EVERY distinct concept the user asked for (AND-style ranking).
     * Returns Pair(score, matchedConceptCount).
     */
    private fun scoreMediaAgainstIntent(meta: AniListMeta, intent: BotSearchIntent): Pair<Double, Int> {
        val titleL = "${meta.title} ${meta.romajiTitle}".lowercase(Locale.ROOT)
        val descL = cleanSummary(meta.description, "").lowercase(Locale.ROOT)
        val genresL = meta.genres.map { it.lowercase(Locale.ROOT) }
        val tagsL = meta.tags.map { it.lowercase(Locale.ROOT) }

        var score = 0.0
        var matchedConcepts = 0

        // Exact or near-exact title search boost (e.g., user typed "frieren" or "solo leveling")
        if (intent.coreTokens.isNotEmpty()) {
            val joinedCore = intent.coreTokens.joinToString(" ").replace('_', ' ')
            if (joinedCore.length >= 3 && titleL.contains(joinedCore)) {
                score += 110.0
            } else {
                var titleTokenHits = 0
                for (tok in intent.coreTokens) {
                    val cleanTok = tok.replace('_', ' ')
                    if (cleanTok.length >= 3 && hasWholeWord(titleL, cleanTok)) {
                        titleTokenHits += 1
                    }
                }
                score += titleTokenHits * 38.0
            }
        }

        // Concept-by-concept AND scoring (crucial so "isekai overpowered" prefers anime matching BOTH!)
        for (cid in intent.matchedConcepts) {
            val rule = conceptRules.firstOrNull { it.id == cid } ?: continue
            var conceptHit = false
            var conceptPts = 0.0

            if (rule.tags.any { rt -> tagsL.any { it.equals(rt, true) } }) {
                conceptHit = true
                conceptPts += 58.0
            }
            if (rule.genres.any { rg -> genresL.any { it.equals(rg, true) } }) {
                conceptHit = true
                conceptPts += 36.0
            }
            if (rule.synopsisHints.any { hint -> descL.contains(hint) || titleL.contains(hint) }) {
                conceptHit = true
                conceptPts += 24.0
            }
            if (conceptHit) {
                matchedConcepts += 1
                score += conceptPts
            }
        }

        // Full multi-concept intersection bonus
        if (intent.matchedConcepts.size >= 2) {
            if (matchedConcepts == intent.matchedConcepts.size) {
                score += 75.0
            } else if (matchedConcepts == 0) {
                score -= 60.0
            }
        }

        // Extra token hits in tags/description for non-rule words (e.g., "pirates", "alchemy", "violin", "chess")
        for (tok in intent.coreTokens) {
            val cleanTok = tok.replace('_', ' ')
            if (cleanTok.length < 3) continue
            if (tagsL.any { hasWholeWord(it, cleanTok) }) score += 32.0
            else if (hasWholeWord(descL, cleanTok)) score += 18.0
        }

        val avgScore = meta.averageScore ?: 70
        score += if (intent.highRatedOnly) avgScore * 0.55 else avgScore * 0.22
        return Pair(score, matchedConcepts)
    }

    private fun normalizeCommunityReviewStars(revList: List<CommunityReview>): Double? {
        val starRatings = revList.mapNotNull { rev ->
            val raw = rev.rating ?: return@mapNotNull null
            if (raw <= 0.0) return@mapNotNull null
            val stars = if (raw > 5.0) raw / 2.0 else raw
            StarRatingUtils.roundTenth(stars.toFloat()).toDouble()
        }
        return if (starRatings.isNotEmpty()) {
            StarRatingUtils.roundTenth(starRatings.average().toFloat()).toDouble()
        } else {
            null
        }
    }

    private fun buildContextPrefix(intent: BotSearchIntent, refTitle: String?): String {
        if (!refTitle.isNullOrBlank()) return "Similar to $refTitle"
        val bits = ArrayList<String>()
        if (intent.maxEpisodes != null) bits.add("≤${intent.maxEpisodes} eps")
        if (intent.minEpisodes != null) bits.add("${intent.minEpisodes}+ eps")
        if (intent.formatFilter == "MOVIE") bits.add("Movies")
        if (intent.exactYear != null) bits.add("${intent.exactYear}")
        else if (intent.minYear != null) bits.add("Recent")
        else if (intent.maxYear != null) bits.add("Classic")
        val conceptNames = intent.matchedConcepts.mapNotNull { id -> conceptRules.firstOrNull { it.id == id }?.label }.take(2)
        bits.addAll(conceptNames)
        if (bits.isEmpty() && intent.coreTokens.isNotEmpty()) {
            bits.add(intent.coreTokens.take(2).joinToString(" ").replace('_', ' '))
        }
        return bits.joinToString(" • ")
    }

    suspend fun findSuggestions(
        userPrompt: String,
        communityReviews: List<CommunityReview>,
        previousIntent: BotSearchIntent? = null,
        alreadyShownIds: Set<Int> = emptySet()
    ): BotSearchOutcome = withContext(Dispatchers.IO) {
        val rawTrimmed = userPrompt.trim()
        val rawLower = rawTrimmed.lowercase(Locale.ROOT).trim('!', '?', '.', ' ')
        if (rawLower.isBlank()) {
            return@withContext BotSearchOutcome(
                replyText = "Tell me a genre, trope, or anime title like \"similar to Solo Leveling\" or \"short dark mystery\".",
                suggestions = emptyList(),
                mood = AnimeBotMood.WHAT,
                resolvedIntent = previousIntent
            )
        }

        // 1) Natural conversational handling (greetings / thanks / help)
        if (rawLower in greetingExact) {
            return@withContext BotSearchOutcome(
                replyText = "Hey! Tell me what vibe you want — try \"similar to Death Note\", \"isekai overpowered\", or \"short cozy anime\".",
                suggestions = emptyList(),
                mood = AnimeBotMood.WHAT,
                resolvedIntent = previousIntent
            )
        }
        if (rawLower in thanksExact) {
            return@withContext BotSearchOutcome(
                replyText = "Anytime! Ask for \"more\" or describe another anime mood whenever you're ready.",
                suggestions = emptyList(),
                mood = AnimeBotMood.HERE,
                resolvedIntent = previousIntent
            )
        }
        if (rawLower in helpTriggers) {
            return@withContext BotSearchOutcome(
                replyText = "I search Community reviews first, then AniList. Try things like \"like Frieren\", \"dark revenge no romance\", or \"short 12 ep mystery\".",
                suggestions = emptyList(),
                mood = AnimeBotMood.WHAT,
                resolvedIntent = previousIntent
            )
        }

        val intent = parseIntent(rawTrimmed, previousIntent)
        val excludeIds = if (intent.isFollowUpMore) alreadyShownIds else emptySet()
        val groupedCommunity = communityReviews.groupBy { it.animeId }

        // ============================================================
        // SPECIAL PATH: "Similar to / Like <Anime Title>"
        // ============================================================
        if (!intent.similarToTitle.isNullOrBlank()) {
            val sim = fetchSimilarToAnime(intent.similarToTitle)
            if (sim != null) {
                val refTitle = sim.referenceAnime.title
                val refLower = refTitle.lowercase(Locale.ROOT)
                val finalPicks = ArrayList<BotAnimeSuggestion>()
                val usedIds = HashSet<Int>(excludeIds).apply { add(sim.referenceAnime.id) }

                // Priority 1: Community reviews that match AniList recommendations OR mention the reference anime
                val recById = sim.recommendations.associateBy { it.id }
                val commSimCandidates = ArrayList<Pair<Double, BotAnimeSuggestion>>()

                for ((cid, revList) in groupedCommunity) {
                    if (cid in usedIds || revList.isEmpty()) continue
                    val recMeta = recById[cid]
                    val mentionsRef = revList.any {
                        val n = it.reviewNotes.lowercase(Locale.ROOT)
                        n.contains(refLower) || n.contains(intent.similarToTitle.lowercase(Locale.ROOT))
                    }
                    if (recMeta == null && !mentionsRef) continue
                    val lead = revList.first()
                    val fallbackEps = revList.firstNotNullOfOrNull { it.totalEpisodes?.takeIf { e -> e > 0 } }
                    if (!satisfiesConstraints(recMeta, fallbackEps, intent)) continue

                    val avgStars = normalizeCommunityReviewStars(revList)
                    val unifiedStars = when {
                        avgStars != null && avgStars > 0.0 -> avgStars.toFloat()
                        recMeta?.averageScore != null -> StarRatingUtils.score100ToStars(recMeta.averageScore)
                        else -> 0f
                    }
                    val noted = revList.firstOrNull {
                        it.reviewNotes.lowercase(Locale.ROOT).contains(intent.similarToTitle.lowercase(Locale.ROOT))
                    } ?: revList.firstOrNull { it.reviewNotes.isNotBlank() }

                    val score = (if (recMeta != null) 140.0 else 90.0) +
                        (if (mentionsRef) 60.0 else 0.0) +
                        ((avgStars ?: 3.5) * 12.0)

                    commSimCandidates.add(
                        score to BotAnimeSuggestion(
                            animeId = cid,
                            title = recMeta?.title?.ifBlank { lead.animeTitle } ?: lead.animeTitle,
                            coverImage = recMeta?.cover?.ifBlank { lead.animeCoverImage } ?: lead.animeCoverImage,
                            summary = cleanSummary(recMeta?.description, "Recommended by the Community for fans of $refTitle."),
                            genres = recMeta?.genres?.take(3).orEmpty(),
                            scoreText = if (unifiedStars > 0f) StarRatingUtils.formatStars(unifiedStars) else null,
                            episodes = recMeta?.episodes ?: fallbackEps,
                            year = recMeta?.year,
                            fromCommunity = true,
                            communityQuote = noted?.reviewNotes?.trim()?.take(125),
                            communityAuthor = noted?.username?.ifBlank { null }
                        )
                    )
                }

                for ((_, suggestion) in commSimCandidates.sortedByDescending { it.first }.take(3)) {
                    if (usedIds.add(suggestion.animeId)) finalPicks.add(suggestion)
                }

                // Priority 2: Top AniList recommendations for the reference anime
                for (rec in sim.recommendations) {
                    if (finalPicks.size >= 5) break
                    if (rec.id in usedIds) continue
                    if (!satisfiesConstraints(rec, null, intent)) continue
                    usedIds.add(rec.id)
                    val aniStars = StarRatingUtils.score100ToStars(rec.averageScore)
                    finalPicks.add(
                        BotAnimeSuggestion(
                            animeId = rec.id,
                            title = rec.title,
                            coverImage = rec.cover,
                            summary = cleanSummary(rec.description, "Recommended for fans of $refTitle."),
                            genres = rec.genres.take(3),
                            scoreText = if (aniStars > 0f) StarRatingUtils.formatStars(aniStars) else null,
                            episodes = rec.episodes,
                            year = rec.year,
                            fromCommunity = false
                        )
                    )
                }

                if (finalPicks.isNotEmpty()) {
                    val commCount = finalPicks.count { it.fromCommunity }
                    val reply = if (commCount > 0) {
                        "Similar to $refTitle — $commCount Community pick${if (commCount > 1) "s" else ""} & ${finalPicks.size - commCount} AniList:"
                    } else {
                        "Similar to $refTitle:"
                    }
                    return@withContext BotSearchOutcome(reply, finalPicks, AnimeBotMood.HERE, intent)
                }
            }
        }

        // ============================================================
        // PRIORITY 1: Community Reviews & Metadata Matching
        // ============================================================
        // Fetch AniList metadata for up to 25 community anime so we know their real genres/tags/episodes!
        val communityIdsPool = groupedCommunity.keys.filter { it > 0 && it !in excludeIds }.take(25)
        val communityMetaMap = fetchAniListByIds(communityIdsPool)

        data class CommunityScored(
            val animeId: Int,
            val score: Double,
            val matchedConcepts: Int,
            val suggestion: BotAnimeSuggestion
        )

        val communityScored = ArrayList<CommunityScored>()

        for ((animeId, revList) in groupedCommunity) {
            if (animeId <= 0 || animeId in excludeIds || revList.isEmpty()) continue
            val lead = revList.first()
            val meta = communityMetaMap[animeId]
            val fallbackEps = revList.firstNotNullOfOrNull { it.totalEpisodes?.takeIf { e -> e > 0 } }
            if (!satisfiesConstraints(meta, fallbackEps, intent)) continue

            val titleLower = "${lead.animeTitle} ${meta?.title.orEmpty()} ${meta?.romajiTitle.orEmpty()}".lowercase(Locale.ROOT)
            var hitScore = 0.0
            var matchedConceptsCount = 0
            var bestQuote: String? = null
            var bestAuthor: String? = null
            var bestNoteHits = 0

            // 1a) Direct title match
            if (intent.coreTokens.isNotEmpty()) {
                val joinedCore = intent.coreTokens.joinToString(" ").replace('_', ' ')
                if (joinedCore.length >= 3 && titleLower.contains(joinedCore)) {
                    hitScore += 120.0
                } else {
                    for (tok in intent.coreTokens) {
                        val cleanTok = tok.replace('_', ' ')
                        if (cleanTok.length >= 3 && hasWholeWord(titleLower, cleanTok)) {
                            hitScore += 42.0
                        }
                    }
                }
            }

            // 1b) Strict whole-word scan of community review notes
            for (rev in revList) {
                val note = rev.reviewNotes.trim()
                if (note.isBlank()) continue
                var noteHits = 0
                for (kw in intent.specificNoteKeywords) {
                    if (kw.length >= 3 && hasWholeWord(note, kw)) {
                        noteHits += 1
                    }
                }
                if (noteHits > 0) {
                    hitScore += noteHits * 42.0 + (rev.likesCount.coerceAtMost(15) * 0.8)
                    if (noteHits > bestNoteHits) {
                        bestNoteHits = noteHits
                        bestQuote = note.replace(Regex("\\s+"), " ").take(125).let {
                            if (note.length > 125) "$it…" else it
                        }
                        bestAuthor = rev.username.ifBlank { null }
                    }
                }
            }

            // 1c) Enriched AniList genres/tags/description concept intersection for Community anime
            if (meta != null && (intent.matchedConcepts.isNotEmpty() || intent.coreTokens.isNotEmpty())) {
                val (metaScore, metaConcepts) = scoreMediaAgainstIntent(meta, intent)
                matchedConceptsCount = metaConcepts
                // Only add metaScore if it actually matched at least one requested concept or keyword
                if (metaConcepts > 0 || metaScore >= 45.0) {
                    hitScore += metaScore * 0.9
                }
            }

            // 1d) If user asked specifically for top/peak/best community picks with no specific genre
            val avgStars = normalizeCommunityReviewStars(revList)
            if (hitScore <= 0.0 && intent.highRatedOnly && intent.matchedConcepts.isEmpty() && intent.coreTokens.isEmpty() && (avgStars ?: 0.0) >= 4.0) {
                hitScore = 60.0 + (avgStars ?: 4.0) * 15.0
            }

            // Require genuine relevance (if user asked 2+ concepts and neither notes nor metadata matched anything, skip!)
            val minRequiredScore = if (intent.matchedConcepts.size >= 2) 45.0 else 28.0
            if (hitScore >= minRequiredScore) {
                val ratingAdjust = when {
                    avgStars == null -> 0.0
                    avgStars >= 3.5 -> avgStars * 10.0
                    avgStars >= 2.5 -> avgStars * 3.0
                    else -> -55.0
                }
                val finalScore = hitScore + ratingAdjust + (if (avgStars != null && avgStars < 2.5) 20.0 else 80.0)
                if (bestQuote == null) {
                    val noted = revList.firstOrNull { it.reviewNotes.isNotBlank() }
                    if (noted != null) {
                        bestQuote = noted.reviewNotes.trim().replace(Regex("\\s+"), " ").take(120)
                        bestAuthor = noted.username.ifBlank { null }
                    }
                }
                val unifiedStars = when {
                    avgStars != null && avgStars > 0.0 -> avgStars.toFloat()
                    meta?.averageScore != null -> StarRatingUtils.score100ToStars(meta.averageScore)
                    else -> 0f
                }
                communityScored.add(
                    CommunityScored(
                        animeId = animeId,
                        score = finalScore,
                        matchedConcepts = matchedConceptsCount,
                        suggestion = BotAnimeSuggestion(
                            animeId = animeId,
                            title = meta?.title?.ifBlank { lead.animeTitle } ?: lead.animeTitle,
                            coverImage = meta?.cover?.ifBlank { lead.animeCoverImage } ?: lead.animeCoverImage,
                            summary = cleanSummary(meta?.description, bestQuote ?: "Highlighted by your Community circle."),
                            genres = meta?.genres?.take(3).orEmpty(),
                            scoreText = if (unifiedStars > 0f) StarRatingUtils.formatStars(unifiedStars) else null,
                            episodes = meta?.episodes ?: fallbackEps,
                            year = meta?.year,
                            fromCommunity = true,
                            communityQuote = bestQuote,
                            communityAuthor = bestAuthor
                        )
                    )
                )
            }
        }

        // ============================================================
        // PRIORITY 2: Smart Multi-Strategy AniList Retrieval & AND Scoring
        // ============================================================
        val aniCandidates = LinkedHashMap<Int, AniListMeta>()

        // Strategy A: Precise Tags + Genres (when tropes/tags were detected, e.g. Isekai + Super Power)
        if (intent.matchedTags.isNotEmpty() || intent.matchedGenres.isNotEmpty()) {
            // Query primary specific tags FIRST so "Isekai" actually returns Isekai, not generic Fantasy!
            if (intent.matchedTags.isNotEmpty()) {
                buildFilteredAniListQuery(intent, emptyList(), intent.matchedTags).forEach { aniCandidates[it.id] = it }
            }
            if (intent.matchedGenres.isNotEmpty() && intent.matchedTags.isNotEmpty()) {
                buildFilteredAniListQuery(intent, intent.matchedGenres, intent.matchedTags).forEach { aniCandidates.putIfAbsent(it.id, it) }
            }
            if (aniCandidates.size < 8 && intent.matchedGenres.isNotEmpty()) {
                buildFilteredAniListQuery(intent, intent.matchedGenres, emptyList()).forEach { aniCandidates.putIfAbsent(it.id, it) }
            }
        }

        // Strategy B: Direct keyword/title search when user typed non-rule words or specific titles (e.g. "frieren", "pirate", "alchemy")
        val nonRuleTokens = intent.coreTokens.filter { tok -> conceptRules.none { tok in it.triggers } }
        val searchPhrase = when {
            nonRuleTokens.isNotEmpty() -> nonRuleTokens.take(4).joinToString(" ").replace('_', ' ')
            intent.matchedConcepts.isEmpty() && intent.coreTokens.isNotEmpty() -> intent.coreTokens.take(3).joinToString(" ").replace('_', ' ')
            else -> null
        }
        if (!searchPhrase.isNullOrBlank()) {
            buildFilteredAniListQuery(intent, emptyList(), emptyList(), searchPhrase = searchPhrase)
                .forEach { aniCandidates.putIfAbsent(it.id, it) }
        }

        // Strategy C: Pure constraint query (e.g. "short 2024 movie" or "best anime")
        if (aniCandidates.isEmpty() && (intent.formatFilter != null || intent.maxEpisodes != null || intent.minEpisodes != null || intent.exactYear != null || intent.minYear != null || intent.maxYear != null || intent.highRatedOnly)) {
            buildFilteredAniListQuery(intent, emptyList(), emptyList()).forEach { aniCandidates[it.id] = it }
        }

        val finalList = ArrayList<BotAnimeSuggestion>()
        val usedIds = HashSet<Int>(excludeIds)

        // Add Priority 1 Community matches first (up to 3)
        for (c in communityScored.sortedByDescending { it.score }.take(3)) {
            if (usedIds.add(c.animeId)) {
                finalList.add(c.suggestion)
            }
        }

        // Score & rank AniList candidates using strict multi-concept intersection
        val rankedAniList = aniCandidates.values
            .filter { it.id !in usedIds && satisfiesConstraints(it, null, intent) }
            .map { meta ->
                val (s, cCount) = scoreMediaAgainstIntent(meta, intent)
                Triple(s, cCount, meta)
            }
            .filter { (s, cCount, _) ->
                // Require at least 1 concept hit when concepts were requested
                if (intent.matchedConcepts.isNotEmpty() && nonRuleTokens.isEmpty()) cCount > 0 && s > 20.0
                else s > 12.0
            }
            .sortedWith(compareByDescending<Triple<Double, Int, AniListMeta>> { it.second }.thenByDescending { it.first })

        for ((_, _, meta) in rankedAniList) {
            if (finalList.size >= 5) break
            if (!usedIds.add(meta.id)) continue
            val aniStars = StarRatingUtils.score100ToStars(meta.averageScore)
            finalList.add(
                BotAnimeSuggestion(
                    animeId = meta.id,
                    title = meta.title,
                    coverImage = meta.cover,
                    summary = cleanSummary(meta.description, "Matched on AniList via ${meta.genres.take(2).joinToString(" • ").ifBlank { "your request" }}."),
                    genres = meta.genres.take(3),
                    scoreText = if (aniStars > 0f) StarRatingUtils.formatStars(aniStars) else null,
                    episodes = meta.episodes,
                    year = meta.year,
                    fromCommunity = false
                )
            )
        }

        if (finalList.isEmpty()) {
            return@withContext BotSearchOutcome(
                replyText = if (intent.isFollowUpMore) {
                    "That's all the fresh matches I found for that vibe! Try describing a new mood or anime title."
                } else {
                    "Couldn't find an exact match for \"$rawTrimmed\". Try a genre, trope, or \"similar to <anime>\"."
                },
                suggestions = emptyList(),
                mood = AnimeBotMood.WHAT,
                resolvedIntent = intent
            )
        }

        val commCount = finalList.count { it.fromCommunity }
        val contextLabel = buildContextPrefix(intent, null)
        val prefix = if (contextLabel.isNotBlank()) "$contextLabel — " else ""
        val reply = when {
            commCount > 0 && commCount < finalList.size ->
                "${prefix}$commCount Community pick${if (commCount > 1) "s" else ""} & ${finalList.size - commCount} AniList:"
            commCount > 0 ->
                "${prefix}Top Community match${if (commCount > 1) "es" else ""}:"
            else ->
                "${prefix}Top AniList match${if (finalList.size > 1) "es" else ""}:"
        }

        BotSearchOutcome(
            replyText = reply,
            suggestions = finalList,
            mood = AnimeBotMood.HERE,
            resolvedIntent = intent
        )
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
    val swayDeg by sleepTransition.animateFloat(
        initialValue = -4.5f,
        targetValue = 4.5f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2800, easing = EaseInOutSine),
            repeatMode = RepeatMode.Reverse
        ),
        label = "bot_sleep_sway"
    )
    val breatheScale by sleepTransition.animateFloat(
        initialValue = 0.97f,
        targetValue = 1.035f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2200, easing = EaseInOutSine),
            repeatMode = RepeatMode.Reverse
        ),
        label = "bot_sleep_breathe"
    )
    val zzzProgress by sleepTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2600, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "bot_sleep_zzz"
    )

    val wakeScale by animateFloatAsState(
        targetValue = if (wakingUp) 1.14f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMedium
        ),
        label = "bot_wake_scale"
    )

    val scope = rememberCoroutineScope()

    Box(
        modifier = modifier
            .size(width = 86.dp, height = 92.dp)
            .testTag("community_ai_bot_fab"),
        contentAlignment = Alignment.Center
    ) {
        if (!wakingUp && !isChatOpen) {
            Text(
                text = "z",
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = colors.accentPrimary,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .offset(
                        x = (-10f + zzzProgress * 8f).dp,
                        y = (16f - zzzProgress * 18f).dp
                    )
                    .alpha((1f - zzzProgress).coerceIn(0f, 0.9f))
            )
            val z2 = (zzzProgress + 0.5f) % 1f
            Text(
                text = "Z",
                fontSize = 14.sp,
                fontWeight = FontWeight.ExtraBold,
                color = colors.highlight,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .offset(
                        x = (-2f + z2 * 10f).dp,
                        y = (12f - z2 * 22f).dp
                    )
                    .alpha((1f - z2).coerceIn(0f, 0.95f))
            )
        }

        Box(
            modifier = Modifier
                .size(72.dp)
                .clip(CircleShape)
                .background(
                    Brush.radialGradient(
                        colors = listOf(
                            colors.accentPrimary.copy(alpha = if (colors.isDark) 0.34f else 0.24f),
                            colors.accentPrimary.copy(alpha = 0f)
                        )
                    )
                )
        )

        Surface(
            shape = CircleShape,
            color = colors.cardBackground.copy(alpha = 0.96f),
            border = BorderStroke(
                width = 1.5.dp,
                brush = Brush.linearGradient(
                    colors = listOf(
                        colors.highlight.copy(alpha = 0.85f),
                        colors.accentPrimary.copy(alpha = 0.65f)
                    )
                )
            ),
            shadowElevation = 14.dp,
            modifier = Modifier
                .size(66.dp)
                .offset(y = if (wakingUp) (-4).dp else bobY.dp)
                .rotate(if (wakingUp) 0f else swayDeg)
                .scale(wakeScale * if (wakingUp) 1f else breatheScale)
                .clip(CircleShape)
                .clickable {
                    if (!wakingUp) {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        wakingUp = true
                        scope.launch {
                            delay(220L)
                            onWakeAndOpen()
                        }
                    }
                }
                .pointerHoverIcon(PointerIcon.Hand)
        ) {
            AnimatedContent(
                targetState = if (wakingUp || isChatOpen) AnimeBotMood.WHAT else AnimeBotMood.SLEEPY,
                transitionSpec = {
                    (fadeIn(tween(150)) + scaleIn(initialScale = 0.8f)) togetherWith
                        (fadeOut(tween(120)) + scaleOut(targetScale = 0.9f))
                },
                label = "fab_chibi_swap"
            ) { mood ->
                Image(
                    painter = painterResource(id = mood.drawableRes()),
                    contentDescription = "Anime Finder Bot",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(4.dp)
                )
            }
        }

        Surface(
            shape = CircleShape,
            color = colors.backgroundMain.copy(alpha = 0.92f),
            border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.55f)),
            shadowElevation = 4.dp,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .offset(y = (-2).dp)
        ) {
            Text(
                text = "ASK BOT",
                fontSize = 9.sp,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = 0.8.sp,
                color = colors.accentPrimary,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
            )
        }
    }
}

/**
 * Full-screen in-tree Anime Scout chat overlay (bulletproof system Back + top-left Back arrow!).
 * Moving chibi mascot floats on the side, no texting status text, no unasked keywords/prompts,
 * unified 5-star ratings + episode badges, and chat clears on close or app exit.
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
    var lastIntent by remember { mutableStateOf<BotSearchIntent?>(null) }
    val shownAnimeIds = remember { mutableStateListOf<Int>() }

    fun buildWelcomeMessage(): BotChatMessage = BotChatMessage(
        id = "welcome_${System.currentTimeMillis()}",
        isUser = false,
        mood = AnimeBotMood.WHAT,
        text = "Describe any anime vibe, trope, or title (like \"similar to Solo Leveling\" or \"short dark mystery\") — I check Community reviews first, then AniList."
    )

    val messages = remember {
        mutableStateListOf(buildWelcomeMessage())
    }

    fun closeAndClearChat() {
        focusManager.clearFocus(force = true)
        keyboardController?.hide()
        messages.clear()
        shownAnimeIds.clear()
        lastIntent = null
        inputText = ""
        isSearching = false
        onDismiss()
    }

    // Bulletproof hardware/gesture Back handling right in the Activity's Compose tree!
    BackHandler(enabled = true) {
        closeAndClearChat()
    }

    // Clear previous chat whenever the app is closed/backgrounded or overlay is disposed
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP || event == Lifecycle.Event.ON_DESTROY) {
                closeAndClearChat()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            messages.clear()
            shownAnimeIds.clear()
            lastIntent = null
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

    // Auto-scroll right to the latest bot reply + first anime template card so it is visible immediately
    LaunchedEffect(messages.size, isSearching) {
        val totalItems = messages.sumOf { 1 + it.suggestions.size } + if (isSearching) 1 else 0
        val lastMsg = messages.lastOrNull()
        val scrollTarget = when {
            isSearching -> (totalItems - 1).coerceAtLeast(0)
            lastMsg != null && !lastMsg.isUser && lastMsg.suggestions.isNotEmpty() -> {
                (totalItems - lastMsg.suggestions.size - 1).coerceAtLeast(0)
            }
            else -> (totalItems - 1).coerceAtLeast(0)
        }
        runCatching { listState.animateScrollToItem(scrollTarget) }
    }

    fun submitQuery(rawQuery: String) {
        val clean = rawQuery.trim()
        if (clean.isBlank() || isSearching) return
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
            delay(220L)
            val outcome = CommunityAnimeKeywordEngine.findSuggestions(
                userPrompt = clean,
                communityReviews = communityReviews,
                previousIntent = lastIntent,
                alreadyShownIds = shownAnimeIds.toSet()
            )
            isSearching = false
            botMood = outcome.mood
            lastIntent = outcome.resolvedIntent
            if (outcome.suggestions.isNotEmpty()) {
                if (outcome.resolvedIntent?.isFollowUpMore != true) {
                    shownAnimeIds.clear()
                }
                outcome.suggestions.forEach { s ->
                    if (s.animeId !in shownAnimeIds) shownAnimeIds.add(s.animeId)
                }
            }
            messages.add(
                BotChatMessage(
                    id = "b_${System.currentTimeMillis()}",
                    isUser = false,
                    mood = outcome.mood,
                    text = outcome.replyText,
                    suggestions = outcome.suggestions
                )
            )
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

    // In-tree full-screen overlay so BackHandler & Back button NEVER get trapped by a Dialog window
    Box(
        modifier = Modifier
            .fillMaxSize()
            .zIndex(50f)
            .background(colors.backgroundMain.copy(alpha = 0.92f))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {} // Intercept touches so underlying Community cards aren't accidentally clicked
            )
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
                // CLEAN MINIMAL HEADER WITH BACK ARROW + CLOSE
                // ====================================================
                Surface(
                    color = colors.cardBackground.copy(alpha = 0.85f),
                    border = BorderStroke(0.5.dp, colors.borderSubtle.copy(alpha = 0.6f))
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        IconButton(
                            onClick = { closeAndClearChat() },
                            modifier = Modifier
                                .size(44.dp)
                                .testTag("back_ai_bot_button")
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                contentDescription = "Back to Community",
                                tint = colors.textPrimary,
                                modifier = Modifier.size(21.dp)
                            )
                        }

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
                                shownAnimeIds.clear()
                                lastIntent = null
                                messages.add(buildWelcomeMessage())
                                botMood = AnimeBotMood.WHAT
                                inputText = ""
                            },
                            modifier = Modifier.size(40.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Refresh,
                                contentDescription = "Reset chat",
                                tint = colors.textSecondary,
                                modifier = Modifier.size(18.dp)
                            )
                        }

                        IconButton(
                            onClick = { closeAndClearChat() },
                            modifier = Modifier
                                .size(40.dp)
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

                                items(
                                    items = msg.suggestions,
                                    key = { "${msg.id}_card_${it.animeId}" }
                                ) { item ->
                                    BotSuggestionAnimeCard(
                                        item = item,
                                        onClick = {
                                            val targetId = item.animeId
                                            closeAndClearChat()
                                            onSelectAnime(targetId)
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
                // CLEAN COMPOSER BAR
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
