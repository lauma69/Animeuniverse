package com.example.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.ViewList
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.example.data.local.AnimeEntity
import com.example.model.ExploreAnimeEntry
import com.example.model.ExploreFormatFilter
import com.example.model.ExploreHubSnapshot
import com.example.model.ExploreMovieFilter
import com.example.model.ExploreSection
import com.example.model.ExploreSectionFeedState
import com.example.model.ExploreSortMode
import com.example.model.WatchStatus
import com.example.model.WatchlistLayoutMode
import com.example.service.ExploreDataService
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import com.example.ui.theme.AppRadius
import com.example.ui.theme.AppSpacing
import com.example.ui.theme.AppTheme
import com.example.ui.theme.ChampagneGold
import com.example.ui.theme.ChampagneGoldSoft
import com.example.ui.theme.ChampagneOnGold
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.theme.MicroUpperLabel
import com.example.ui.widgets.AnimeGridCard
import com.example.ui.widgets.AnimeListRowCard
import com.example.ui.widgets.AppCard
import com.example.ui.widgets.AppEmptyState
import com.example.ui.widgets.AppIconButton
import com.example.ui.widgets.AppPrimaryButton
import com.example.ui.widgets.AppSearchField
import com.example.ui.widgets.ObsidianAmbientBackground
import com.example.ui.widgets.ObsidianTopBar
import com.example.ui.widgets.QuickContextActionSheet
import com.example.ui.widgets.ShimmerSkeletonBox
import com.example.viewmodel.AnimeViewModel
import com.example.viewmodel.DiscoverFilterState
import java.time.LocalDate
import java.time.Year

private data class DiscoverGenreCategory(
    val id: String,
    val label: String,
    val genres: List<String>
)

private val DISCOVER_GENRE_CATEGORIES = listOf(
    DiscoverGenreCategory(
        id = "core",
        label = "Core Genres",
        genres = listOf(
            "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy",
            "Horror", "Mahou Shoujo", "Mecha", "Music", "Mystery", "Psychological",
            "Romance", "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller"
        )
    ),
    DiscoverGenreCategory(
        id = "fantasy",
        label = "Fantasy, Isekai & Cultivation",
        genres = listOf(
            "Isekai", "Cultivation", "Reincarnation", "Magic", "Dark Fantasy", "Urban Fantasy",
            "Mythology", "Demons", "Gods", "Dragons", "Dungeon", "Vampire", "Werewolf",
            "Witches", "Elves", "Ghost", "Youkai", "Kaiju & Monsters", "Zombie",
            "Fairy Tale", "Alchemy", "Necromancy", "Angels", "Goblin", "Monster Girl"
        )
    ),
    DiscoverGenreCategory(
        id = "action",
        label = "Action & Martial Arts",
        genres = listOf(
            "Martial Arts", "Swordplay", "Super Power", "Superheroes", "Samurai", "Ninja",
            "Military", "War", "Guns", "Battle Royale", "Assassins", "Espionage",
            "Pirates", "Fugitive", "Archery", "Fencing"
        )
    ),
    DiscoverGenreCategory(
        id = "scifi",
        label = "Sci-Fi, Cyberpunk & Tech",
        genres = listOf(
            "Cyberpunk", "Steampunk", "Space", "Space Opera", "Time Travel", "Post-Apocalyptic",
            "Dystopian", "Artificial Intelligence", "Robots", "Super Robot", "Real Robot",
            "Virtual World", "Video Games", "Clone", "Cyborg", "Augmented Reality"
        )
    ),
    DiscoverGenreCategory(
        id = "mystery",
        label = "Mystery, Crime & Survival",
        genres = listOf(
            "Survival", "Death Game", "Revenge", "Detective", "Crime", "Mafia",
            "Yakuza", "Gangs", "Conspiracy", "Politics", "Police", "Prison",
            "Terrorism", "Heist"
        )
    ),
    DiscoverGenreCategory(
        id = "romance",
        label = "Romance, Drama & Relationships",
        genres = listOf(
            "Harem", "Reverse Harem", "Love Triangle", "Unrequited Love", "Office Romance",
            "Arranged Marriage", "Cohabitation", "Boys Love (BL)", "Girls Love (Yuri)",
            "Tsundere", "Yandere", "Kuudere", "Coming of Age", "Tragedy", "Family Life",
            "Amnesia", "Rehabilitation"
        )
    ),
    DiscoverGenreCategory(
        id = "life",
        label = "School, Life & Setting",
        genres = listOf(
            "School", "School Club", "College", "Work", "Idol", "Band",
            "Food & Cooking", "Medical", "Historical", "Travel", "Outdoor",
            "Camping", "Animals & Pets", "Iyashikei (Healing)", "Rural", "Agriculture"
        )
    ),
    DiscoverGenreCategory(
        id = "demographics",
        label = "Demographics & Tone",
        genres = listOf(
            "Shounen", "Seinen", "Shoujo", "Josei", "Anti-Hero", "Villainess",
            "Parody", "Satire", "Slapstick", "Surreal Comedy", "Cute Girls Doing Cute Things",
            "Philosophical", "Noir", "Gore", "Cosmic Horror", "Body Horror"
        )
    ),
    DiscoverGenreCategory(
        id = "sports",
        label = "Sports, Games & Arts",
        genres = listOf(
            "E-Sports", "Boxing", "Basketball", "Baseball", "Football", "Tennis",
            "Volleyball", "Cycling", "Swimming", "Motorsports", "Ice Skating",
            "Card Battle", "Gambling", "Board Game", "Shogi", "Mahjong",
            "Drawing", "Acting", "Photography", "Fashion"
        )
    )
)

private val ANILIST_GENRES: List<String> =
    DISCOVER_GENRE_CATEGORIES.flatMap { it.genres }.distinct()

private val DISCOVER_QUICK_GENRES: List<String> = listOf(
    "Action", "Adventure", "Fantasy", "Isekai", "Cultivation", "Romance", "Comedy",
    "Drama", "Sci-Fi", "Martial Arts", "Supernatural", "Mystery", "Thriller", "Horror",
    "Psychological", "Slice of Life", "Sports", "Mecha", "Cyberpunk", "Time Travel",
    "Reincarnation", "Magic", "Dark Fantasy", "Revenge", "Survival", "Vampire",
    "Samurai", "Super Power", "School", "Shounen", "Seinen", "Music", "Ecchi"
)

private val SORT_OPTIONS = listOf(
    "POPULARITY_DESC" to "Popular",
    "TRENDING_DESC" to "Trending",
    "SCORE_DESC" to "Highest-Rated",
    "START_DATE_DESC" to "Newest",
    "TITLE_ROMAJI" to "Title"
)

private data class QuickDiscoveryMode(
    val id: String,
    val label: String,
    val isActive: (DiscoverFilterState, String, Int) -> Boolean,
    val transform: (DiscoverFilterState, String, Int) -> DiscoverFilterState
)

private fun currentAnimeSeason(): String {
    return when (com.example.model.DailyAnimeFormatters.currentIstDate().monthValue) {
        1, 2, 3 -> "WINTER"
        4, 5, 6 -> "SPRING"
        7, 8, 9 -> "SUMMER"
        else -> "FALL"
    }
}

private val DISCOVERY_SECTIONS = listOf(
    QuickDiscoveryMode(
        id = "trending",
        label = "Trending",
        isActive = { f, _, _ -> f.sortBy == "TRENDING_DESC" && f.mediaType == "ALL" && f.season == null },
        transform = { f, _, _ ->
            f.copy(mediaType = "ALL", country = "ALL", season = null, yearFrom = null, sortBy = "TRENDING_DESC")
        }
    ),
    QuickDiscoveryMode(
        id = "popular",
        label = "Popular",
        isActive = { f, _, _ -> f.sortBy == "POPULARITY_DESC" && f.mediaType == "ALL" && f.season == null && f.status == "ALL" },
        transform = { f, _, _ ->
            f.copy(mediaType = "ALL", country = "ALL", status = "ALL", season = null, yearFrom = null, sortBy = "POPULARITY_DESC")
        }
    ),
    QuickDiscoveryMode(
        id = "highest_rated",
        label = "Top Rated",
        isActive = { f, _, _ -> f.sortBy == "SCORE_DESC" && f.mediaType == "ALL" },
        transform = { f, _, _ ->
            f.copy(mediaType = "ALL", country = "ALL", season = null, yearFrom = null, sortBy = "SCORE_DESC")
        }
    ),
    QuickDiscoveryMode(
        id = "seasonal",
        label = "Seasonal",
        isActive = { f, curSeason, curYear -> f.season == curSeason && f.yearFrom == curYear },
        transform = { f, curSeason, curYear ->
            f.copy(mediaType = "ALL", country = "ALL", season = curSeason, yearFrom = curYear, sortBy = "POPULARITY_DESC")
        }
    ),
    QuickDiscoveryMode(
        id = "donghua",
        label = "Donghua",
        isActive = { f, _, _ -> f.mediaType == "DONGHUA" },
        transform = { f, _, _ ->
            f.copy(mediaType = "DONGHUA", country = "CN", season = null, yearFrom = null)
        }
    ),
    QuickDiscoveryMode(
        id = "airing",
        label = "Airing",
        isActive = { f, _, _ -> f.status == "RELEASING" && f.mediaType == "ALL" },
        transform = { f, _, _ ->
            f.copy(mediaType = "ALL", country = "ALL", status = "RELEASING")
        }
    )
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DiscoverScreen(
    viewModel: AnimeViewModel,
    onSelectAnime: (Int) -> Unit,
    onNavigateToProfile: () -> Unit = {}
) {
    val colors = AppTheme.colors
    val userProfile by viewModel.userProfile.collectAsState()
    val searchQuery by viewModel.searchQuery.collectAsState()
    val filterState by viewModel.filterState.collectAsState()
    val results by viewModel.searchResults.collectAsState()
    val isSearching by viewModel.isSearching.collectAsState()
    val isNextPageLoading by viewModel.isNextPageLoading.collectAsState()
    val hasNextPage by viewModel.hasNextDiscoverPageState.collectAsState()
    val lastPageStartIndex by viewModel.discoverLastPageStartIndex.collectAsState()
    val searchError by viewModel.searchError.collectAsState()
    val preferences by viewModel.preferences.collectAsState()
    val watchlist by viewModel.watchlist.collectAsState()
    val communityReviews by viewModel.communityReviews.collectAsState()

    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val savedIds = remember(watchlist) { watchlist.map { it.id }.toSet() }
    var showFilterSheet by remember { mutableStateOf(false) }
    var contextAnime by remember { mutableStateOf<AnimeEntity?>(null) }

    val curSeason = remember { currentAnimeSeason() }
    val curYear = remember { Year.now().value }
    val activeSectionTitle = remember(filterState, curSeason, curYear) {
        DISCOVERY_SECTIONS.firstOrNull { it.isActive(filterState, curSeason, curYear) }?.label ?: "Catalog Results"
    }

    // Explore section state (Catalog preserved as default)
    var activeExploreSection by remember { mutableStateOf(ExploreSection.CATALOG) }
    var showExploreMenu by remember { mutableStateOf(false) }
    var exploreSnapshot by remember { mutableStateOf(ExploreDataService.cachedSnapshot) }
    var exploreLoading by remember { mutableStateOf(false) }
    var exploreError by remember { mutableStateOf<String?>(null) }
    var exploreSeason by remember { mutableStateOf(curSeason.ifBlank { "WINTER" }) }
    var exploreYear by remember { mutableStateOf(curYear.coerceIn(2024, 2027)) }
    var exploreSearchQuery by remember { mutableStateOf("") }
    var exploreSortMode by remember { mutableStateOf(ExploreSortMode.POPULARITY) }
    var exploreFormatFilter by remember { mutableStateOf(ExploreFormatFilter.ALL) }
    var exploreMovieFilter by remember { mutableStateOf(ExploreMovieFilter.ALL) }
    var exploreFeeds by remember {
        mutableStateOf(
            ExploreSection.entries.associateWith { sec ->
                ExploreDataService.cachedFeedStates[sec] ?: when (sec) {
                    ExploreSection.SEASONAL -> ExploreSectionFeedState(items = exploreSnapshot.seasonal)
                    ExploreSection.UPCOMING -> ExploreSectionFeedState(items = exploreSnapshot.upcoming)
                    ExploreSection.MOVIES -> ExploreSectionFeedState(items = exploreSnapshot.movies)
                    else -> ExploreSectionFeedState()
                }
            }
        )
    }
    var selectedExploreEntry by remember { mutableStateOf<ExploreAnimeEntry?>(null) }
    var autoPlayExploreTrailer by remember { mutableStateOf(false) }
    var bookmarkedAnimeIds by remember { mutableStateOf(ExploreDataService.loadBookmarkedAnimeIds(context)) }
    var bookmarkedNewsIds by remember { mutableStateOf(ExploreDataService.loadBookmarkedNewsIds(context)) }
    var followedAlertIds by remember { mutableStateOf(ExploreDataService.loadFollowedAlertIds(context)) }
    val sectionJobs = remember { mutableMapOf<ExploreSection, Job>() }
    var searchDebounceJob by remember { mutableStateOf<Job?>(null) }

    fun updateSectionFeed(section: ExploreSection, transform: (ExploreSectionFeedState) -> ExploreSectionFeedState) {
        val next = transform(exploreFeeds[section] ?: ExploreSectionFeedState())
        exploreFeeds = exploreFeeds + (section to next)
        ExploreDataService.cachedFeedStates[section] = next
    }

    val loadExploreSectionPage: (
        ExploreSection,
        Boolean,
        Boolean,
        String,
        Int,
        String,
        ExploreSortMode,
        ExploreFormatFilter,
        ExploreMovieFilter
    ) -> Unit = remember(preferences.safeModeEnabled) {
        { sec, append, force, seasonArg, yearArg, searchArg, sortArg, formatArg, movieArg ->
            val current = exploreFeeds[sec] ?: ExploreSectionFeedState()
            if (append && (current.isLoadingMore || !current.pageInfo.hasNextPage)) {
                // Skip duplicate append requests
            } else {
                if (!append) sectionJobs[sec]?.cancel()
                val job = scope.launch {
                    val includeAdult = !preferences.safeModeEnabled
                    val targetPage = if (append) maxOf(2, current.nextApiPage) else 1
                    updateSectionFeed(sec) { cur ->
                        if (append) cur.copy(isLoadingMore = true, errorMessage = null)
                        else cur.copy(isLoading = cur.items.isEmpty() || force, errorMessage = null)
                    }
                    val res = when (sec) {
                        ExploreSection.SEASONAL -> ExploreDataService.fetchSeasonalPage(
                            season = seasonArg,
                            year = yearArg,
                            page = targetPage,
                            search = searchArg,
                            sortMode = sortArg,
                            formatFilter = formatArg,
                            includeAdult = includeAdult,
                            forceRefresh = force
                        )
                        ExploreSection.UPCOMING -> ExploreDataService.fetchUpcomingPage(
                            page = targetPage,
                            search = searchArg,
                            sortMode = sortArg,
                            formatFilter = formatArg,
                            includeAdult = includeAdult,
                            forceRefresh = force
                        )
                        ExploreSection.MOVIES -> ExploreDataService.fetchMoviesPage(
                            page = targetPage,
                            movieFilter = movieArg,
                            search = searchArg,
                            sortMode = sortArg,
                            includeAdult = includeAdult,
                            forceRefresh = force
                        )
                        else -> return@launch
                    }

                    val existingItems = exploreFeeds[sec]?.items.orEmpty()
                    val merged = if (append) {
                        ExploreDataService.mergeUniqueEntries(existingItems, res.items)
                    } else if (res.errorMessage != null && res.items.isEmpty()) {
                        existingItems
                    } else {
                        res.items
                    }

                    updateSectionFeed(sec) { cur ->
                        cur.copy(
                            items = merged,
                            pageInfo = if (res.errorMessage != null && res.items.isEmpty()) cur.pageInfo else res.pageInfo,
                            nextApiPage = if (res.errorMessage != null && res.items.isEmpty()) cur.nextApiPage else res.nextApiPage,
                            isLoading = false,
                            isLoadingMore = false,
                            errorMessage = res.errorMessage,
                            signature = "$seasonArg|$yearArg|$searchArg|${sortArg.id}|${formatArg.id}|${movieArg.id}|$includeAdult"
                        )
                    }

                    val updatedSnap = when (sec) {
                        ExploreSection.SEASONAL -> exploreSnapshot.copy(
                            seasonal = merged,
                            seasonalKey = "${seasonArg}_$yearArg",
                            lastUpdatedEpochMs = System.currentTimeMillis()
                        )
                        ExploreSection.UPCOMING -> exploreSnapshot.copy(upcoming = merged, lastUpdatedEpochMs = System.currentTimeMillis())
                        ExploreSection.MOVIES -> exploreSnapshot.copy(movies = merged, lastUpdatedEpochMs = System.currentTimeMillis())
                        else -> exploreSnapshot
                    }
                    exploreSnapshot = updatedSnap
                    ExploreDataService.cachedSnapshot = updatedSnap
                }
                if (!append) sectionJobs[sec] = job
            }
        }
    }

    val loadExploreData: (Boolean, String, Int) -> Unit = remember(preferences.safeModeEnabled) {
        { force, seasonArg, yearArg ->
            scope.launch {
                val hasWarm = exploreSnapshot.lastUpdatedEpochMs > 0L &&
                    (exploreSnapshot.seasonal.isNotEmpty() || exploreSnapshot.news.isNotEmpty() || exploreSnapshot.upcoming.isNotEmpty() || exploreSnapshot.movies.isNotEmpty())
                val isFresh = hasWarm && System.currentTimeMillis() - exploreSnapshot.lastUpdatedEpochMs < 15 * 60 * 1000L
                if (!force && isFresh) return@launch

                exploreLoading = !hasWarm
                exploreError = null
                try {
                    val includeAdult = !preferences.safeModeEnabled
                    coroutineScope {
                        val newsDef = async {
                            val items = ExploreDataService.fetchNews(forceRefresh = force)
                            if (items.isNotEmpty()) {
                                exploreSnapshot = exploreSnapshot.copy(news = items, lastUpdatedEpochMs = System.currentTimeMillis())
                                ExploreDataService.cachedSnapshot = exploreSnapshot
                            }
                            items
                        }
                        val seasonalDef = async {
                            val res = ExploreDataService.fetchSeasonalPage(seasonArg, yearArg, page = 1, includeAdult = includeAdult, forceRefresh = force)
                            if (res.items.isNotEmpty()) {
                                updateSectionFeed(ExploreSection.SEASONAL) {
                                    it.copy(items = res.items, pageInfo = res.pageInfo, nextApiPage = res.nextApiPage, isLoading = false, errorMessage = res.errorMessage)
                                }
                                exploreSnapshot = exploreSnapshot.copy(seasonal = res.items, seasonalKey = "${seasonArg}_$yearArg", lastUpdatedEpochMs = System.currentTimeMillis())
                                ExploreDataService.cachedSnapshot = exploreSnapshot
                            }
                            res.items
                        }
                        val upcomingDef = async {
                            val res = ExploreDataService.fetchUpcomingPage(page = 1, includeAdult = includeAdult, forceRefresh = force)
                            if (res.items.isNotEmpty()) {
                                updateSectionFeed(ExploreSection.UPCOMING) {
                                    it.copy(items = res.items, pageInfo = res.pageInfo, nextApiPage = res.nextApiPage, isLoading = false, errorMessage = res.errorMessage)
                                }
                                exploreSnapshot = exploreSnapshot.copy(upcoming = res.items, lastUpdatedEpochMs = System.currentTimeMillis())
                                ExploreDataService.cachedSnapshot = exploreSnapshot
                            }
                            res.items
                        }
                        val moviesDef = async {
                            val res = ExploreDataService.fetchMoviesPage(page = 1, includeAdult = includeAdult, forceRefresh = force)
                            if (res.items.isNotEmpty()) {
                                updateSectionFeed(ExploreSection.MOVIES) {
                                    it.copy(items = res.items, pageInfo = res.pageInfo, nextApiPage = res.nextApiPage, isLoading = false, errorMessage = res.errorMessage)
                                }
                                exploreSnapshot = exploreSnapshot.copy(movies = res.items, lastUpdatedEpochMs = System.currentTimeMillis())
                                ExploreDataService.cachedSnapshot = exploreSnapshot
                            }
                            res.items
                        }
                        newsDef.await()
                        seasonalDef.await()
                        upcomingDef.await()
                        moviesDef.await()
                        val finalSnap = exploreSnapshot.copy(
                            lastUpdatedEpochMs = System.currentTimeMillis(),
                            seasonalKey = "${seasonArg}_$yearArg"
                        )
                        exploreSnapshot = finalSnap
                        ExploreDataService.cachedSnapshot = finalSnap
                        if (finalSnap.news.isEmpty() && finalSnap.seasonal.isEmpty()) {
                            exploreError = "Unable to reach live anime feeds right now."
                        }
                    }
                } catch (e: Exception) {
                    exploreError = e.message ?: "Failed to load Explore feed."
                } finally {
                    exploreLoading = false
                }
            }
        }
    }

    LaunchedEffect(activeExploreSection) {
        if (activeExploreSection != ExploreSection.CATALOG) {
            if (activeExploreSection in listOf(ExploreSection.SEASONAL, ExploreSection.UPCOMING, ExploreSection.MOVIES)) {
                val curFeed = exploreFeeds[activeExploreSection]
                if (curFeed == null || curFeed.items.isEmpty()) {
                    loadExploreSectionPage(
                        activeExploreSection,
                        false,
                        false,
                        exploreSeason,
                        exploreYear,
                        exploreSearchQuery,
                        exploreSortMode,
                        exploreFormatFilter,
                        exploreMovieFilter
                    )
                }
            } else if (!exploreLoading) {
                val isStale = exploreSnapshot.lastUpdatedEpochMs == 0L ||
                    System.currentTimeMillis() - exploreSnapshot.lastUpdatedEpochMs >= 15 * 60 * 1000L
                if (isStale) loadExploreData(false, exploreSeason, exploreYear)
            }
        }
    }

    BackHandler(enabled = showExploreMenu || activeExploreSection != ExploreSection.CATALOG) {
        if (showExploreMenu) showExploreMenu = false
        else activeExploreSection = ExploreSection.CATALOG
    }

    val exploreCounts = remember(results.size, exploreSnapshot, exploreFeeds) {
        mapOf(
            ExploreSection.CATALOG to results.size,
            ExploreSection.NEWS to exploreSnapshot.news.size,
            ExploreSection.SEASONAL to maxOf(
                exploreFeeds[ExploreSection.SEASONAL]?.items?.size ?: 0,
                exploreFeeds[ExploreSection.SEASONAL]?.pageInfo?.total ?: 0
            ),
            ExploreSection.UPCOMING to maxOf(
                exploreFeeds[ExploreSection.UPCOMING]?.items?.size ?: 0,
                exploreFeeds[ExploreSection.UPCOMING]?.pageInfo?.total ?: 0
            ),
            ExploreSection.MOVIES to maxOf(
                exploreFeeds[ExploreSection.MOVIES]?.items?.size ?: 0,
                exploreFeeds[ExploreSection.MOVIES]?.pageInfo?.total ?: 0
            )
        )
    }

    val exploreHasMoreMap = remember(exploreFeeds) {
        mapOf(
            ExploreSection.SEASONAL to (exploreFeeds[ExploreSection.SEASONAL]?.pageInfo?.hasNextPage == true),
            ExploreSection.UPCOMING to (exploreFeeds[ExploreSection.UPCOMING]?.pageInfo?.hasNextPage == true),
            ExploreSection.MOVIES to (exploreFeeds[ExploreSection.MOVIES]?.pageInfo?.hasNextPage == true)
        )
    }

    val isGrid = preferences.watchlistLayout == WatchlistLayoutMode.GRID
    val gridState = rememberLazyGridState()

    LaunchedEffect(Unit) {
        viewModel.ensureDiscoverLoaded()
    }

    LaunchedEffect(filterState, searchQuery, preferences.safeModeEnabled) {
        gridState.scrollToItem(0)
    }

    // Automatically load next page once the 3rd row of the active batch is crossed
    LaunchedEffect(gridState, isGrid, results.size, lastPageStartIndex, hasNextPage, isSearching, isNextPageLoading) {
        snapshotFlow {
            val layoutInfo = gridState.layoutInfo
            val visible = layoutInfo.visibleItemsInfo
            val lastVisibleItemIndex = visible.lastOrNull()?.index ?: -1
            val cols = if (isGrid) {
                visible.filter { it.index > 0 }.map { it.column }.distinct().size.coerceAtLeast(2)
            } else {
                1
            }
            // Account for the header item at index 0
            val lastVisibleResultIdx = lastVisibleItemIndex - 1
            Pair(lastVisibleResultIdx, cols)
        }.collect { (lastVisibleResultIdx, cols) ->
            val count = results.size
            if (count > 0 && lastVisibleResultIdx >= 0 && hasNextPage && !isSearching && !isNextPageLoading) {
                val rowThreshold = if (isGrid) cols * 3 else 4
                val triggerIdx = minOf(count - 1, maxOf(0, lastPageStartIndex + rowThreshold - 1))
                if (lastVisibleResultIdx >= triggerIdx) {
                    viewModel.loadNextDiscoverPage()
                }
            }
        }
    }

    ObsidianAmbientBackground {
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.TopCenter
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 1280.dp)
                    .fillMaxSize()
                    .statusBarsPadding()
                    .testTag("discover_screen")
            ) {
                BackHandler(enabled = showExploreMenu) {
                    showExploreMenu = false
                }

                // Top Header + Sleek Frosted Capsule Trigger
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = AppSpacing.md, end = AppSpacing.md, top = AppSpacing.xs, bottom = 0.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    if (activeExploreSection == ExploreSection.CATALOG) {
                        ObsidianTopBar(
                            title = "Discover",
                            subtitle = "The Global Catalog",
                            userProfile = userProfile,
                            onOpenProfile = onNavigateToProfile,
                            actions = {
                                AppIconButton(
                                    icon = if (preferences.watchlistLayout == WatchlistLayoutMode.GRID) {
                                        Icons.Filled.ViewList
                                    } else {
                                        Icons.Filled.GridView
                                    },
                                    contentDescription = "Toggle grid or list view",
                                    onClick = {
                                        val nextLayout = if (preferences.watchlistLayout == WatchlistLayoutMode.GRID) {
                                            WatchlistLayoutMode.LIST
                                        } else {
                                            WatchlistLayoutMode.GRID
                                        }
                                        viewModel.setWatchlistLayout(nextLayout)
                                    }
                                )

                                val totalActiveFilters = filterState.activeFilterCount + if (!preferences.safeModeEnabled) 1 else 0
                                BadgedBox(
                                    badge = {
                                        if (totalActiveFilters > 0) {
                                            Badge(containerColor = colors.accentPrimary, contentColor = colors.onAccentPrimary) {
                                                Text(totalActiveFilters.toString())
                                            }
                                        }
                                    }
                                ) {
                                    AppIconButton(
                                        icon = Icons.Filled.FilterList,
                                        contentDescription = "Open filter tab",
                                        onClick = { showFilterSheet = !showFilterSheet },
                                        modifier = Modifier.testTag("discover_filter_button")
                                    )
                                }
                            }
                        )
                    } else {
                        val savedTotal = watchlist.size + bookmarkedAnimeIds.size
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 4.dp, vertical = 4.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(colors.accentPrimary)
                                )
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        text = "ANIME ",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        letterSpacing = 2.4.sp,
                                        color = colors.textPrimary.copy(alpha = 0.86f)
                                    )
                                    Text(
                                        text = "UNIVERSE",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        letterSpacing = 2.4.sp,
                                        color = colors.accentPrimary
                                    )
                                }
                            }
                            Text(
                                text = "Watchlist: $savedTotal",
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = colors.textSecondary
                            )
                        }
                    }

                    val activeFeedLoading = exploreLoading || (exploreFeeds[activeExploreSection]?.isLoading == true)
                    ExploreMenuTriggerBar(
                        activeSection = activeExploreSection,
                        counts = exploreCounts,
                        hasMoreMap = exploreHasMoreMap,
                        isExpanded = showExploreMenu,
                        lastUpdatedEpochMs = exploreSnapshot.lastUpdatedEpochMs,
                        isLoading = activeFeedLoading,
                        onToggleMenu = { showExploreMenu = !showExploreMenu },
                        onRefresh = {
                            if (activeExploreSection in listOf(ExploreSection.SEASONAL, ExploreSection.UPCOMING, ExploreSection.MOVIES)) {
                                loadExploreSectionPage(
                                    activeExploreSection,
                                    false,
                                    true,
                                    exploreSeason,
                                    exploreYear,
                                    exploreSearchQuery,
                                    exploreSortMode,
                                    exploreFormatFilter,
                                    exploreMovieFilter
                                )
                            } else {
                                loadExploreData(true, exploreSeason, exploreYear)
                            }
                        }
                    )
                }

                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                ) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(top = 8.dp)
                ) {
                    if (activeExploreSection == ExploreSection.CATALOG) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = AppSpacing.md, vertical = 2.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                    AppSearchField(
                        value = searchQuery,
                        onValueChange = { viewModel.updateSearchQuery(it) },
                        placeholder = "Search 25,000+ anime & Donghua...",
                        modifier = Modifier.testTag("discover_search_input")
                    )

                    if (showFilterSheet) {
                        DiscoverFilterTabPanel(
                            current = filterState,
                            safeModeEnabled = preferences.safeModeEnabled,
                            onToggleSafeMode = { viewModel.setSafeModeEnabled(it) },
                            onUpdateFilterState = { updated -> viewModel.updateFilterState(updated) },
                            onReset = {
                                viewModel.setSafeModeEnabled(true)
                                viewModel.resetFilters()
                            },
                            onClose = { showFilterSheet = false }
                        )
                    }

                    // Catalogue Discovery Dock (Capsule Pills with Champagne Gold Active Gradient)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(DISCOVERY_SECTIONS, key = { it.id }) { section ->
                            val active = section.isActive(filterState, curSeason, curYear)
                            val bgBrush = if (active) {
                                if (colors.isDark) Brush.linearGradient(listOf(ChampagneGoldSoft, ChampagneGold))
                                else Brush.linearGradient(listOf(colors.accentPrimary, colors.accentSecondary))
                            } else {
                                Brush.linearGradient(listOf(colors.elevatedSurface.copy(alpha = 0.58f), colors.cardBackground.copy(alpha = 0.76f)))
                            }
                            Box(
                                modifier = Modifier
                                    .height(35.dp)
                                    .pointerHoverIcon(PointerIcon.Hand)
                                    .clip(CircleShape)
                                    .background(bgBrush)
                                    .clickable {
                                        viewModel.updateFilterState(section.transform(filterState, curSeason, curYear))
                                    }
                                    .padding(horizontal = 15.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = section.label.uppercase(),
                                    style = MicroUpperLabel.copy(fontSize = 9.5.sp, letterSpacing = 0.9.sp),
                                    color = if (active) {
                                        if (colors.isDark) ChampagneOnGold else colors.onAccentPrimary
                                    } else {
                                        colors.textSecondary
                                    }
                                )
                            }
                        }
                        item(key = "safe_mode_chip") {
                            val safeOn = preferences.safeModeEnabled
                            Surface(
                                shape = CircleShape,
                                color = if (safeOn) colors.success.copy(alpha = 0.10f) else Color(0xFFE11D48).copy(alpha = 0.18f),
                                border = BorderStroke(
                                    1.dp,
                                    if (safeOn) colors.success.copy(alpha = 0.45f) else Color(0xFFF43F5E).copy(alpha = 0.72f)
                                ),
                                modifier = Modifier
                                    .height(35.dp)
                                    .pointerHoverIcon(PointerIcon.Hand)
                                    .clip(CircleShape)
                                    .clickable { viewModel.setSafeModeEnabled(!safeOn) }
                                    .testTag("discover_safe_18_toggle")
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.padding(horizontal = 13.dp)
                                ) {
                                    Age18PlusSymbolBadge(isAdultMode = !safeOn)
                                    Text(
                                        text = if (safeOn) "SAFE MODE" else "18+ MODE ON",
                                        style = MicroUpperLabel.copy(fontSize = 9.sp, letterSpacing = 0.7.sp, fontWeight = FontWeight.ExtraBold),
                                        color = if (safeOn) colors.success else Color(0xFFFDA4AF)
                                    )
                                }
                            }
                        }
                    }

                    // Genre Pills
                    val quickGenrePills = remember(filterState.selectedGenres) {
                        (filterState.selectedGenres.toList() + DISCOVER_QUICK_GENRES).distinct()
                    }
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        item(key = "genre_all") {
                            GenreFilterPill(
                                label = "All Genres",
                                selected = filterState.selectedGenres.isEmpty(),
                                onClick = { viewModel.updateFilterState(filterState.copy(selectedGenres = emptySet())) }
                            )
                        }
                        items(quickGenrePills, key = { it }) { genre ->
                            val selected = filterState.selectedGenres.contains(genre)
                            GenreFilterPill(
                                label = genre,
                                selected = selected,
                                onClick = {
                                    val next = if (selected) filterState.selectedGenres - genre else filterState.selectedGenres + genre
                                    viewModel.updateFilterState(filterState.copy(selectedGenres = next))
                                }
                            )
                        }
                        item(key = "genre_more_all") {
                            GenreFilterPill(
                                label = "+ All ${ANILIST_GENRES.size} Genres",
                                selected = showFilterSheet,
                                onClick = { showFilterSheet = true }
                            )
                        }
                    }
                    } // end Catalog header controls
                }

                if (activeExploreSection != ExploreSection.CATALOG) {
                    val triggerReloadSection: (ExploreSection, String, Int, String, ExploreSortMode, ExploreFormatFilter, ExploreMovieFilter) -> Unit =
                        { sec, sArg, yArg, qArg, sortArg, fmtArg, movArg ->
                            loadExploreSectionPage(sec, false, false, sArg, yArg, qArg, sortArg, fmtArg, movArg)
                        }
                    val onSearchChangedDebounced: (ExploreSection, String) -> Unit = { sec, q ->
                        exploreSearchQuery = q
                        searchDebounceJob?.cancel()
                        searchDebounceJob = scope.launch {
                            delay(360L)
                            triggerReloadSection(sec, exploreSeason, exploreYear, q, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                        }
                    }

                    when (activeExploreSection) {
                        ExploreSection.NEWS -> ExploreNewsView(
                            articles = exploreSnapshot.news,
                            bookmarkedIds = bookmarkedNewsIds,
                            isLoading = exploreLoading,
                            errorMessage = exploreError,
                            onToggleBookmark = { id -> bookmarkedNewsIds = ExploreDataService.toggleBookmarkedNews(context, id) },
                            onRetry = { loadExploreData(true, exploreSeason, exploreYear) }
                        )
                        ExploreSection.SEASONAL -> ExploreSeasonalView(
                            selectedSeason = exploreSeason,
                            selectedYear = exploreYear,
                            searchQuery = exploreSearchQuery,
                            sortMode = exploreSortMode,
                            formatFilter = exploreFormatFilter,
                            feedState = exploreFeeds[ExploreSection.SEASONAL] ?: ExploreSectionFeedState(),
                            bookmarkedAnimeIds = bookmarkedAnimeIds,
                            followedAlertIds = followedAlertIds,
                            onChangeSeasonYear = { s, y ->
                                exploreSeason = s
                                exploreYear = y
                                triggerReloadSection(ExploreSection.SEASONAL, s, y, exploreSearchQuery, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                            },
                            onSearchChange = { q -> onSearchChangedDebounced(ExploreSection.SEASONAL, q) },
                            onSortChange = { sort ->
                                exploreSortMode = sort
                                triggerReloadSection(ExploreSection.SEASONAL, exploreSeason, exploreYear, exploreSearchQuery, sort, exploreFormatFilter, exploreMovieFilter)
                            },
                            onFormatChange = { fmt ->
                                exploreFormatFilter = fmt
                                triggerReloadSection(ExploreSection.SEASONAL, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, fmt, exploreMovieFilter)
                            },
                            onLoadMore = {
                                loadExploreSectionPage(ExploreSection.SEASONAL, true, false, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                            },
                            onOpenDetail = { entry, playTrailer ->
                                selectedExploreEntry = entry
                                autoPlayExploreTrailer = playTrailer
                            },
                            onToggleBookmark = { id -> bookmarkedAnimeIds = ExploreDataService.toggleBookmarkedAnime(context, id) },
                            onToggleFollowAlert = { id -> followedAlertIds = ExploreDataService.toggleFollowedAlert(context, id) },
                            onRetry = {
                                loadExploreSectionPage(ExploreSection.SEASONAL, false, true, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                            }
                        )
                        ExploreSection.UPCOMING -> ExploreAnimeListView(
                            title = "Upcoming Anime",
                            subtitleTag = "NOT YET RELEASED • ANILIST",
                            feedState = exploreFeeds[ExploreSection.UPCOMING] ?: ExploreSectionFeedState(),
                            searchQuery = exploreSearchQuery,
                            sortMode = exploreSortMode,
                            formatFilter = exploreFormatFilter,
                            bookmarkedAnimeIds = bookmarkedAnimeIds,
                            followedAlertIds = followedAlertIds,
                            emptyDescription = "No genuinely upcoming releases matched right now.",
                            onSearchChange = { q -> onSearchChangedDebounced(ExploreSection.UPCOMING, q) },
                            onSortChange = { sort ->
                                exploreSortMode = sort
                                triggerReloadSection(ExploreSection.UPCOMING, exploreSeason, exploreYear, exploreSearchQuery, sort, exploreFormatFilter, exploreMovieFilter)
                            },
                            onFormatChange = { fmt ->
                                exploreFormatFilter = fmt
                                triggerReloadSection(ExploreSection.UPCOMING, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, fmt, exploreMovieFilter)
                            },
                            onLoadMore = {
                                loadExploreSectionPage(ExploreSection.UPCOMING, true, false, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                            },
                            onOpenDetail = { entry, playTrailer ->
                                selectedExploreEntry = entry
                                autoPlayExploreTrailer = playTrailer
                            },
                            onToggleBookmark = { id -> bookmarkedAnimeIds = ExploreDataService.toggleBookmarkedAnime(context, id) },
                            onToggleFollowAlert = { id -> followedAlertIds = ExploreDataService.toggleFollowedAlert(context, id) },
                            onRetry = {
                                loadExploreSectionPage(ExploreSection.UPCOMING, false, true, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                            }
                        )
                        ExploreSection.MOVIES -> ExploreAnimeListView(
                            title = "Anime Movies",
                            subtitleTag = "THEATRICAL & STREAMING",
                            feedState = exploreFeeds[ExploreSection.MOVIES] ?: ExploreSectionFeedState(),
                            searchQuery = exploreSearchQuery,
                            sortMode = exploreSortMode,
                            movieFilter = exploreMovieFilter,
                            bookmarkedAnimeIds = bookmarkedAnimeIds,
                            followedAlertIds = followedAlertIds,
                            emptyDescription = "No anime movies matched this filter right now.",
                            onSearchChange = { q -> onSearchChangedDebounced(ExploreSection.MOVIES, q) },
                            onSortChange = { sort ->
                                exploreSortMode = sort
                                triggerReloadSection(ExploreSection.MOVIES, exploreSeason, exploreYear, exploreSearchQuery, sort, exploreFormatFilter, exploreMovieFilter)
                            },
                            onMovieFilterChange = { mf ->
                                exploreMovieFilter = mf
                                triggerReloadSection(ExploreSection.MOVIES, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, exploreFormatFilter, mf)
                            },
                            onLoadMore = {
                                loadExploreSectionPage(ExploreSection.MOVIES, true, false, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                            },
                            onOpenDetail = { entry, playTrailer ->
                                selectedExploreEntry = entry
                                autoPlayExploreTrailer = playTrailer
                            },
                            onToggleBookmark = { id -> bookmarkedAnimeIds = ExploreDataService.toggleBookmarkedAnime(context, id) },
                            onToggleFollowAlert = { id -> followedAlertIds = ExploreDataService.toggleFollowedAlert(context, id) },
                            onRetry = {
                                loadExploreSectionPage(ExploreSection.MOVIES, false, true, exploreSeason, exploreYear, exploreSearchQuery, exploreSortMode, exploreFormatFilter, exploreMovieFilter)
                            }
                        )
                        ExploreSection.SEQUELS,
                        ExploreSection.DUB_EXPLORER,
                        ExploreSection.CATALOG -> Unit
                    }
                } else {
                PullToRefreshBox(
                    isRefreshing = isSearching && results.isNotEmpty(),
                    onRefresh = { viewModel.performSearch(resetPage = true) },
                    modifier = Modifier.fillMaxSize()
                ) {
                    if (isSearching && results.isEmpty()) {
                        LazyVerticalGrid(
                            columns = GridCells.Adaptive(minSize = 156.dp),
                            contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
                            horizontalArrangement = Arrangement.spacedBy(14.dp),
                            verticalArrangement = Arrangement.spacedBy(14.dp),
                            modifier = Modifier.fillMaxSize()
                        ) {
                            items(6) {
                                ShimmerSkeletonBox(
                                    shape = RoundedCornerShape(20.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .aspectRatio(0.56f)
                                )
                            }
                        }
                    } else if (!searchError.isNullOrBlank() && results.isEmpty()) {
                        Box(modifier = Modifier.fillMaxSize().padding(AppSpacing.xl), contentAlignment = Alignment.Center) {
                            AppEmptyState(
                                icon = Icons.Filled.SearchOff,
                                title = "Catalog unavailable",
                                description = searchError ?: "Failed to load catalog from AniList.",
                                actionLabel = "Retry",
                                onAction = { viewModel.performSearch(resetPage = true) }
                            )
                        }
                    } else if (results.isEmpty()) {
                        Box(modifier = Modifier.fillMaxSize().padding(AppSpacing.xl), contentAlignment = Alignment.Center) {
                            AppEmptyState(
                                icon = Icons.Filled.SearchOff,
                                title = "No matching titles",
                                description = "Adjust your search query, genre, year, or format filters to see more anime.",
                                actionLabel = "Reset Filters",
                                onAction = { viewModel.resetFilters() }
                            )
                        }
                    } else {
                        LazyVerticalGrid(
                            state = gridState,
                            columns = if (isGrid) GridCells.Adaptive(minSize = 164.dp) else GridCells.Fixed(1),
                            contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                            verticalArrangement = Arrangement.spacedBy(16.dp),
                            modifier = Modifier.fillMaxSize()
                        ) {
                            item(span = { GridItemSpan(maxLineSpan) }) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.Bottom
                                ) {
                                    val baseTitle = if (searchQuery.isNotBlank()) "Search Results" else activeSectionTitle
                                    Text(
                                        text = if (!preferences.safeModeEnabled) "$baseTitle • 18+ Catalog" else baseTitle,
                                        fontFamily = CormorantSerifFamily,
                                        fontSize = 23.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = colors.textPrimary
                                    )
                                    Text(
                                        text = "${results.size} TITLES",
                                        style = MicroUpperLabel.copy(fontSize = 9.5.sp, letterSpacing = 1.5.sp),
                                        color = colors.accentPrimary
                                    )
                                }
                            }

                            items(results, key = { it.id }) { anime ->
                                val liveAnime = remember(anime, watchlist) {
                                    watchlist.firstOrNull { it.id == anime.id } ?: anime
                                }
                                val inList = savedIds.contains(anime.id) || liveAnime.inWatchlist
                                if (isGrid) {
                                    AnimeGridCard(
                                        anime = liveAnime,
                                        titlePreference = preferences.titleLanguage,
                                        isInUserList = inList,
                                        onClick = { onSelectAnime(liveAnime.id) },
                                        onLongClick = { contextAnime = liveAnime },
                                        onQuickAddOrIncrement = {
                                            if (inList) viewModel.incrementEpisode(liveAnime.id)
                                            else viewModel.addToWatchlist(liveAnime, WatchStatus.WATCHING)
                                        },
                                        modifier = Modifier.animateItem()
                                    )
                                } else {
                                    AnimeListRowCard(
                                        anime = liveAnime,
                                        titlePreference = preferences.titleLanguage,
                                        onClick = { onSelectAnime(liveAnime.id) },
                                        onLongClick = { contextAnime = liveAnime },
                                        onIncrementEpisode = {
                                            if (inList) viewModel.incrementEpisode(liveAnime.id)
                                            else viewModel.addToWatchlist(liveAnime, WatchStatus.WATCHING)
                                        },
                                        modifier = Modifier.animateItem()
                                    )
                                }
                            }

                            if (isNextPageLoading || hasNextPage) {
                                item(
                                    key = "discover_pagination_footer",
                                    span = { GridItemSpan(maxLineSpan) }
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(vertical = 12.dp),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        if (isNextPageLoading) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                                            ) {
                                                CircularProgressIndicator(
                                                    color = colors.accentPrimary,
                                                    strokeWidth = 2.dp,
                                                    modifier = Modifier.size(18.dp)
                                                )
                                                Text(
                                                    text = "Loading more anime...",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    color = colors.textSecondary
                                                )
                                            }
                                        } else {
                                            Surface(
                                                shape = CircleShape,
                                                color = colors.elevatedSurface.copy(alpha = 0.72f),
                                                border = BorderStroke(1.dp, colors.borderStrong.copy(alpha = 0.6f)),
                                                modifier = Modifier
                                                    .clip(CircleShape)
                                                    .clickable { viewModel.loadNextDiscoverPage() }
                                                    .testTag("discover_load_more_button")
                                            ) {
                                                Text(
                                                    text = "LOAD MORE ANIME",
                                                    style = MicroUpperLabel.copy(fontSize = 10.sp, letterSpacing = 1.2.sp),
                                                    color = colors.accentPrimary,
                                                    modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp)
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                } // end Catalog content
                } // end content Column

                if (showExploreMenu) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .zIndex(30f)
                            .background(Color.Black.copy(alpha = 0.45f))
                            .clickable(
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null
                            ) { showExploreMenu = false }
                    )
                }

                androidx.compose.animation.AnimatedVisibility(
                    visible = showExploreMenu,
                    enter = fadeIn() +
                        scaleIn(initialScale = 0.97f, transformOrigin = TransformOrigin(0.5f, 0f)) +
                        slideInVertically { -14 },
                    exit = fadeOut() +
                        scaleOut(targetScale = 0.97f, transformOrigin = TransformOrigin(0.5f, 0f)) +
                        slideOutVertically { -14 },
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(horizontal = AppSpacing.md)
                        .zIndex(40f)
                ) {
                    ExploreNavMenuPanel(
                        activeSection = activeExploreSection,
                        counts = exploreCounts,
                        hasMoreMap = exploreHasMoreMap,
                        onSelectSection = { section ->
                            activeExploreSection = section
                            showExploreMenu = false
                        }
                    )
                }
                } // end overlay Box
            }
        }
    }

    selectedExploreEntry?.let { entry ->
        ExploreAnimeDetailSheet(
            entry = entry,
            communityReviews = communityReviews,
            isBookmarked = bookmarkedAnimeIds.contains(entry.id),
            isFollowingAlerts = followedAlertIds.contains(entry.id),
            autoPlayTrailer = autoPlayExploreTrailer,
            onToggleBookmark = { bookmarkedAnimeIds = ExploreDataService.toggleBookmarkedAnime(context, entry.id) },
            onToggleFollowAlert = { followedAlertIds = ExploreDataService.toggleFollowedAlert(context, entry.id) },
            onSelectRelatedAnime = { relId ->
                scope.launch {
                    val fetched = ExploreDataService.fetchAnimeById(relId)
                    if (fetched != null) {
                        autoPlayExploreTrailer = false
                        selectedExploreEntry = fetched
                    } else {
                        autoPlayExploreTrailer = false
                        selectedExploreEntry = null
                        onSelectAnime(relId)
                    }
                }
            },
            onOpenFullProfile = { id ->
                autoPlayExploreTrailer = false
                selectedExploreEntry = null
                onSelectAnime(id)
            },
            onDismiss = {
                autoPlayExploreTrailer = false
                selectedExploreEntry = null
            }
        )
    }

    // Inline DiscoverFilterTabPanel is rendered at the top of the screen when showFilterSheet is true

    contextAnime?.let { target ->
        val liveTarget = watchlist.firstOrNull { it.id == target.id } ?: target
        val isTargetInList = savedIds.contains(target.id) || liveTarget.inWatchlist
        QuickContextActionSheet(
            anime = liveTarget,
            titlePreference = preferences.titleLanguage,
            isInUserList = isTargetInList,
            onDismiss = { contextAnime = null },
            onSave = { status, progress, seasonNumber, scoreTenths, fav ->
                viewModel.updateTracking(
                    animeId = liveTarget.id,
                    status = status,
                    episodeProgress = progress,
                    scoreTenths = scoreTenths,
                    notes = liveTarget.userNotes.orEmpty(),
                    isFavorite = fav,
                    seasonNumber = seasonNumber
                )
                contextAnime = null
            },
            onOpenFullEditor = {
                contextAnime = null
                onSelectAnime(liveTarget.id)
            },
            onRemove = if (isTargetInList) {
                {
                    viewModel.removeFromWatchlist(liveTarget.id)
                    contextAnime = null
                }
            } else null
        )
    }
}

@Composable
private fun GenreFilterPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    val colors = AppTheme.colors
    Surface(
        shape = CircleShape,
        color = if (selected) colors.accentPrimary.copy(alpha = 0.18f) else colors.elevatedSurface.copy(alpha = 0.65f),
        border = if (selected) BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.65f)) else null,
        modifier = Modifier
            .height(30.dp)
            .pointerHoverIcon(PointerIcon.Hand)
            .clip(CircleShape)
            .clickable(onClick = onClick)
    ) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 12.dp)) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                color = if (selected) colors.highlight else colors.textSecondary
            )
        }
    }
}

@Composable
private fun Age18PlusSymbolBadge(
    isAdultMode: Boolean,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    Surface(
        shape = RoundedCornerShape(6.dp),
        color = if (isAdultMode) Color(0xFFE11D48) else colors.success.copy(alpha = 0.16f),
        border = BorderStroke(
            1.2.dp,
            if (isAdultMode) Color(0xFFFDA4AF).copy(alpha = 0.9f) else colors.success.copy(alpha = 0.7f)
        ),
        modifier = modifier.height(20.dp)
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.padding(horizontal = 5.dp)
        ) {
            Text(
                text = "18+",
                style = MicroUpperLabel.copy(
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = (-0.2).sp
                ),
                color = if (isAdultMode) Color.White else colors.success
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun DiscoverFilterTabPanel(
    current: DiscoverFilterState,
    safeModeEnabled: Boolean,
    onToggleSafeMode: (Boolean) -> Unit,
    onUpdateFilterState: (DiscoverFilterState) -> Unit,
    onReset: () -> Unit,
    onClose: () -> Unit
) {
    val colors = AppTheme.colors
    var activeSubTab by remember { mutableStateOf("ALL") }
    var yearInput by remember(current.yearFrom) { mutableStateOf(current.yearFrom?.toString() ?: "") }
    val currentYear = remember { Year.now().value }
    val quickYears = remember(currentYear) { listOf(currentYear, currentYear - 1, currentYear - 2, currentYear - 5) }

    val subTabs = listOf(
        "ALL" to "All Filters",
        "RATING" to "18+ / Safe Mode",
        "ORIGIN" to "Origin & Sort",
        "FORMAT" to "Format & Status",
        "SEASON" to "Season & Year",
        "GENRES" to "Genres"
    )

    AppCard(
        shape = RoundedCornerShape(22.dp),
        modifier = Modifier
            .fillMaxWidth()
            .testTag("discover_filter_tab_panel")
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .height(420.dp)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = AppSpacing.md, vertical = AppSpacing.sm),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text("EXPLORE CATALOGUE • FILTER TAB", style = MicroUpperLabel, color = colors.accentPrimary)
                    Text("Catalog Filters", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = colors.textPrimary)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = onReset) { Text("Reset All", color = colors.accentPrimary) }
                    TextButton(onClick = onClose) { Text("Done ✕", color = colors.textPrimary) }
                }
            }

            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(subTabs, key = { it.first }) { (tabKey, tabLabel) ->
                    FilterChip(
                        selected = activeSubTab == tabKey,
                        onClick = { activeSubTab = tabKey },
                        shape = CircleShape,
                        leadingIcon = if (tabKey == "RATING") {
                            { Age18PlusSymbolBadge(isAdultMode = !safeModeEnabled) }
                        } else null,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text(tabLabel) }
                    )
                }
            }

            if (activeSubTab == "ALL" || activeSubTab == "RATING") {
                Text("CONTENT RATING (SAFE / 18+ MODE)", style = MicroUpperLabel, color = colors.accentPrimary)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    FilterChip(
                        selected = safeModeEnabled,
                        onClick = { onToggleSafeMode(true) },
                        shape = CircleShape,
                        leadingIcon = { Age18PlusSymbolBadge(isAdultMode = false) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.success.copy(alpha = 0.18f),
                            selectedLabelColor = colors.success
                        ),
                        label = { Text("Safe Mode (Hide 18+)") }
                    )
                    FilterChip(
                        selected = !safeModeEnabled,
                        onClick = { onToggleSafeMode(false) },
                        shape = CircleShape,
                        leadingIcon = { Age18PlusSymbolBadge(isAdultMode = true) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = Color(0xFFE11D48).copy(alpha = 0.22f),
                            selectedLabelColor = Color(0xFFFDA4AF)
                        ),
                        label = { Text("18+ Mode (Adult Catalog)") }
                    )
                }
            }

            if (activeSubTab == "ALL" || activeSubTab == "ORIGIN") {
                Text("ORIGIN", style = MicroUpperLabel, color = colors.accentPrimary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                    listOf("ALL" to "All Catalog", "ANIME" to "Anime (JP)", "DONGHUA" to "Donghua (CN)").forEach { (key, label) ->
                        FilterChip(
                            selected = current.mediaType == key,
                            onClick = {
                                onUpdateFilterState(
                                    current.copy(
                                        mediaType = key,
                                        country = when (key) {
                                            "DONGHUA" -> "CN"
                                            "ANIME" -> "JP"
                                            else -> "ALL"
                                        }
                                    )
                                )
                            },
                            shape = CircleShape,
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                                selectedLabelColor = colors.highlight
                            ),
                            label = { Text(label) }
                        )
                    }
                }

                Text("SORT BY", style = MicroUpperLabel, color = colors.accentPrimary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                    SORT_OPTIONS.forEach { (key, label) ->
                        FilterChip(
                            selected = current.sortBy == key,
                            onClick = { onUpdateFilterState(current.copy(sortBy = key)) },
                            shape = CircleShape,
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                                selectedLabelColor = colors.highlight
                            ),
                            label = { Text(label) }
                        )
                    }
                }
            }

            if (activeSubTab == "ALL" || activeSubTab == "FORMAT") {
                Text("FORMAT", style = MicroUpperLabel, color = colors.accentPrimary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                    listOf("ALL", "TV", "MOVIE", "OVA", "ONA", "SPECIAL").forEach { fmt ->
                        FilterChip(
                            selected = current.format == fmt,
                            onClick = { onUpdateFilterState(current.copy(format = fmt)) },
                            shape = CircleShape,
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                                selectedLabelColor = colors.highlight
                            ),
                            label = { Text(fmt) }
                        )
                    }
                }

                Text("AIRING STATUS", style = MicroUpperLabel, color = colors.accentPrimary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                    listOf(
                        "ALL" to "All",
                        "RELEASING" to "Airing",
                        "FINISHED" to "Finished",
                        "NOT_YET_RELEASED" to "Upcoming"
                    ).forEach { (key, label) ->
                        FilterChip(
                            selected = current.status == key,
                            onClick = { onUpdateFilterState(current.copy(status = key)) },
                            shape = CircleShape,
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                                selectedLabelColor = colors.highlight
                            ),
                            label = { Text(label) }
                        )
                    }
                }
            }

            if (activeSubTab == "ALL" || activeSubTab == "SEASON") {
                Text("SEASON & YEAR", style = MicroUpperLabel, color = colors.accentPrimary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                    listOf(null to "Any", "WINTER" to "Winter", "SPRING" to "Spring", "SUMMER" to "Summer", "FALL" to "Fall").forEach { (key, label) ->
                        FilterChip(
                            selected = current.season == key,
                            onClick = { onUpdateFilterState(current.copy(season = key)) },
                            shape = CircleShape,
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                                selectedLabelColor = colors.highlight
                            ),
                            label = { Text(label) }
                        )
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                    FilterChip(
                        selected = current.yearFrom == null,
                        onClick = { yearInput = ""; onUpdateFilterState(current.copy(yearFrom = null)) },
                        shape = CircleShape,
                        label = { Text("Any Year") }
                    )
                    quickYears.forEach { yr ->
                        FilterChip(
                            selected = current.yearFrom == yr,
                            onClick = { yearInput = yr.toString(); onUpdateFilterState(current.copy(yearFrom = yr)) },
                            shape = CircleShape,
                            label = { Text(yr.toString()) }
                        )
                    }
                }
                OutlinedTextField(
                    value = yearInput,
                    onValueChange = { raw ->
                        yearInput = raw.filter { it.isDigit() }.take(4)
                        val yr = yearInput.takeIf { it.length == 4 }?.toIntOrNull()
                        if (yearInput.isEmpty() || yr != null) {
                            onUpdateFilterState(current.copy(yearFrom = yr))
                        }
                    },
                    label = { Text("Custom Release Year") },
                    singleLine = true,
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier.fillMaxWidth()
                )
            }

            if (activeSubTab == "ALL" || activeSubTab == "GENRES") {
                DiscoverGenreFilterSection(
                    selectedGenres = current.selectedGenres,
                    onUpdateSelectedGenres = { next ->
                        onUpdateFilterState(current.copy(selectedGenres = next))
                    }
                )
            }

            AppPrimaryButton(
                text = "Apply & View Results",
                onClick = onClose,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun DiscoverFilterBottomSheet(
    current: DiscoverFilterState,
    safeModeEnabled: Boolean,
    onToggleSafeMode: (Boolean) -> Unit,
    onDismiss: () -> Unit,
    onApply: (DiscoverFilterState) -> Unit,
    onReset: () -> Unit
) {
    val colors = AppTheme.colors
    var draft by remember(current) { mutableStateOf(current) }
    var yearInput by remember(current) { mutableStateOf(current.yearFrom?.toString() ?: "") }
    val currentYear = remember { Year.now().value }
    val quickYears = remember(currentYear) { listOf(currentYear, currentYear - 1, currentYear - 2, currentYear - 5) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.backgroundSecondary,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = AppSpacing.lg, vertical = AppSpacing.xs),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.md)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Catalog Filters", style = MaterialTheme.typography.headlineSmall, color = colors.textPrimary)
                TextButton(onClick = onReset) { Text("Reset", color = colors.accentPrimary) }
            }

            Text("ORIGIN", style = MicroUpperLabel, color = colors.accentPrimary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                listOf("ALL" to "All Catalog", "ANIME" to "Anime (JP)", "DONGHUA" to "Donghua (CN)").forEach { (key, label) ->
                    FilterChip(
                        selected = draft.mediaType == key,
                        onClick = {
                            draft = draft.copy(
                                mediaType = key,
                                country = when (key) {
                                    "DONGHUA" -> "CN"
                                    "ANIME" -> "JP"
                                    else -> "ALL"
                                }
                            )
                        },
                        shape = CircleShape,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text(label) }
                    )
                }
            }

            Text("SORT BY", style = MicroUpperLabel, color = colors.accentPrimary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                SORT_OPTIONS.forEach { (key, label) ->
                    FilterChip(
                        selected = draft.sortBy == key,
                        onClick = { draft = draft.copy(sortBy = key) },
                        shape = CircleShape,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text(label) }
                    )
                }
            }

            Text("FORMAT", style = MicroUpperLabel, color = colors.accentPrimary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                listOf("ALL", "TV", "MOVIE", "OVA", "ONA", "SPECIAL").forEach { fmt ->
                    FilterChip(
                        selected = draft.format == fmt,
                        onClick = { draft = draft.copy(format = fmt) },
                        shape = CircleShape,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text(fmt) }
                    )
                }
            }

            Text("AIRING STATUS", style = MicroUpperLabel, color = colors.accentPrimary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                listOf(
                    "ALL" to "All",
                    "RELEASING" to "Airing",
                    "FINISHED" to "Finished",
                    "NOT_YET_RELEASED" to "Upcoming"
                ).forEach { (key, label) ->
                    FilterChip(
                        selected = draft.status == key,
                        onClick = { draft = draft.copy(status = key) },
                        shape = CircleShape,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text(label) }
                    )
                }
            }

            Text("SEASON & YEAR", style = MicroUpperLabel, color = colors.accentPrimary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                listOf(null to "Any", "WINTER" to "Winter", "SPRING" to "Spring", "SUMMER" to "Summer", "FALL" to "Fall").forEach { (key, label) ->
                    FilterChip(
                        selected = draft.season == key,
                        onClick = { draft = draft.copy(season = key) },
                        shape = CircleShape,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text(label) }
                    )
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs), verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                FilterChip(
                    selected = draft.yearFrom == null,
                    onClick = { yearInput = ""; draft = draft.copy(yearFrom = null) },
                    shape = CircleShape,
                    label = { Text("Any Year") }
                )
                quickYears.forEach { yr ->
                    FilterChip(
                        selected = draft.yearFrom == yr,
                        onClick = { yearInput = yr.toString(); draft = draft.copy(yearFrom = yr) },
                        shape = CircleShape,
                        label = { Text(yr.toString()) }
                    )
                }
            }
            OutlinedTextField(
                value = yearInput,
                onValueChange = { raw ->
                    yearInput = raw.filter { it.isDigit() }.take(4)
                    draft = draft.copy(yearFrom = yearInput.toIntOrNull())
                },
                label = { Text("Custom Release Year") },
                singleLine = true,
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth()
            )

            DiscoverGenreFilterSection(
                selectedGenres = draft.selectedGenres,
                onUpdateSelectedGenres = { next ->
                    draft = draft.copy(selectedGenres = next)
                }
            )

            AppCard(shape = RoundedCornerShape(22.dp)) {
                Row(
                    modifier = Modifier.padding(horizontal = AppSpacing.md, vertical = AppSpacing.sm),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Safe Mode (Hide 18+ Adult Tags)", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = colors.textPrimary)
                        Text("Filter explicit catalog results discreetly", style = MaterialTheme.typography.bodySmall, color = colors.textSecondary)
                    }
                    Switch(checked = safeModeEnabled, onCheckedChange = onToggleSafeMode)
                }
            }

            AppPrimaryButton(
                text = "Apply Filters",
                onClick = { onApply(draft) },
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(AppSpacing.md))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun DiscoverGenreFilterSection(
    selectedGenres: Set<String>,
    onUpdateSelectedGenres: (Set<String>) -> Unit
) {
    val colors = AppTheme.colors
    var selectedCategoryId by remember { mutableStateOf("all") }
    var genreSearchQuery by remember { mutableStateOf("") }

    val trimmedQuery = genreSearchQuery.trim()
    val visibleGenres = remember(selectedCategoryId, trimmedQuery) {
        if (trimmedQuery.isNotEmpty()) {
            ANILIST_GENRES.filter { it.contains(trimmedQuery, ignoreCase = true) }
        } else if (selectedCategoryId == "all") {
            ANILIST_GENRES
        } else {
            DISCOVER_GENRE_CATEGORIES.firstOrNull { it.id == selectedCategoryId }?.genres ?: ANILIST_GENRES
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "GENRES, SUBGENRES & THEMES (${ANILIST_GENRES.size})",
                style = MicroUpperLabel,
                color = colors.accentPrimary
            )
            if (selectedGenres.isNotEmpty()) {
                TextButton(
                    onClick = { onUpdateSelectedGenres(emptySet()) },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = "Clear (${selectedGenres.size})",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.accentPrimary
                    )
                }
            }
        }

        OutlinedTextField(
            value = genreSearchQuery,
            onValueChange = { genreSearchQuery = it },
            label = { Text("Search ${ANILIST_GENRES.size}+ genres & themes (e.g. Isekai, Cultivation)") },
            singleLine = true,
            shape = RoundedCornerShape(18.dp),
            trailingIcon = {
                if (genreSearchQuery.isNotEmpty()) {
                    TextButton(
                        onClick = { genreSearchQuery = "" },
                        contentPadding = PaddingValues(0.dp)
                    ) {
                        Text("✕", color = colors.textSecondary)
                    }
                }
            },
            modifier = Modifier.fillMaxWidth()
        )

        if (trimmedQuery.isEmpty()) {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                item(key = "cat_all") {
                    FilterChip(
                        selected = selectedCategoryId == "all",
                        onClick = { selectedCategoryId = "all" },
                        shape = CircleShape,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.22f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text("All (${ANILIST_GENRES.size})") }
                    )
                }
                items(DISCOVER_GENRE_CATEGORIES, key = { it.id }) { category ->
                    FilterChip(
                        selected = selectedCategoryId == category.id,
                        onClick = { selectedCategoryId = category.id },
                        shape = CircleShape,
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentPrimary.copy(alpha = 0.22f),
                            selectedLabelColor = colors.highlight
                        ),
                        label = { Text("${category.label} (${category.genres.size})") }
                    )
                }
            }
        }

        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(AppSpacing.xs),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)
        ) {
            FilterChip(
                selected = selectedGenres.isEmpty(),
                onClick = { onUpdateSelectedGenres(emptySet()) },
                shape = CircleShape,
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                    selectedLabelColor = colors.highlight
                ),
                label = { Text("All Genres") }
            )
            visibleGenres.forEach { genre ->
                val selected = selectedGenres.contains(genre)
                FilterChip(
                    selected = selected,
                    onClick = {
                        val next = if (selected) selectedGenres - genre else selectedGenres + genre
                        onUpdateSelectedGenres(next)
                    },
                    shape = CircleShape,
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = colors.accentPrimary.copy(alpha = 0.2f),
                        selectedLabelColor = colors.highlight
                    ),
                    label = { Text(genre) }
                )
            }
        }
    }
}

