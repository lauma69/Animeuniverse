package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Article
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.NotificationsNone
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.material.icons.filled.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.example.model.DubLanguage
import com.example.model.DubReleaseStatus
import com.example.model.ExploreAnimeEntry
import com.example.model.ExploreDubEntry
import com.example.model.ExploreNewsArticle
import com.example.model.ExploreSection
import com.example.model.ExploreSortMode
import com.example.service.ExploreDataService
import com.example.ui.widgets.AppEmptyState
import com.example.ui.widgets.AppSearchField
import com.example.ui.theme.AppRadius
import com.example.ui.theme.AppSpacing
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.theme.MicroUpperLabel
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun exploreSectionIcon(section: ExploreSection): ImageVector = when (section) {
    ExploreSection.CATALOG -> Icons.Filled.GridView
    ExploreSection.NEWS -> Icons.Filled.Article
    ExploreSection.SEASONAL -> Icons.Filled.CalendarMonth
    ExploreSection.UPCOMING -> Icons.Filled.AutoAwesome
    ExploreSection.SEQUELS -> Icons.Filled.Layers
    ExploreSection.MOVIES -> Icons.Filled.Movie
    ExploreSection.DUB_EXPLORER -> Icons.Filled.Mic
}

@Composable
fun ExploreMenuTriggerBar(
    activeSection: ExploreSection,
    counts: Map<ExploreSection, Int>,
    isExpanded: Boolean,
    lastUpdatedEpochMs: Long,
    isLoading: Boolean,
    onToggleMenu: () -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val activeBadge = counts[activeSection] ?: 0
    val updatedText = remember(lastUpdatedEpochMs) {
        if (lastUpdatedEpochMs <= 0L) null
        else SimpleDateFormat("h:mm a", Locale.US).format(Date(lastUpdatedEpochMs))
    }

    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = colors.backgroundSecondary.copy(alpha = 0.94f),
            border = BorderStroke(1.dp, if (isExpanded) colors.accentPrimary.copy(alpha = 0.6f) else colors.borderSubtle),
            modifier = Modifier
                .weight(1f)
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(16.dp))
                .clickable(onClick = onToggleMenu)
                .testTag("explore_menu_trigger")
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(
                    imageVector = exploreSectionIcon(activeSection),
                    contentDescription = activeSection.label,
                    tint = colors.accentPrimary,
                    modifier = Modifier.size(20.dp)
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = activeSection.label,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.accentPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (activeSection != ExploreSection.CATALOG && updatedText != null) {
                        Text(
                            text = "Updated $updatedText",
                            fontSize = 10.sp,
                            color = colors.textMuted,
                            maxLines = 1
                        )
                    }
                }
                if (activeBadge > 0) {
                    ExploreCountBadge(count = activeBadge, isActive = true)
                }
                Icon(
                    imageVector = Icons.Filled.KeyboardArrowDown,
                    contentDescription = "Open Explore categories",
                    tint = colors.textSecondary,
                    modifier = Modifier.size(20.dp)
                )
            }
        }

        if (activeSection != ExploreSection.CATALOG) {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = colors.backgroundSecondary.copy(alpha = 0.94f),
                border = BorderStroke(1.dp, colors.borderSubtle),
                modifier = Modifier
                    .size(48.dp)
                    .testTag("explore_refresh_button")
            ) {
                IconButton(onClick = onRefresh, enabled = !isLoading) {
                    if (isLoading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = colors.accentPrimary
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Filled.Refresh,
                            contentDescription = "Refresh Explore data",
                            tint = colors.textPrimary,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun ExploreNavMenuPanel(
    activeSection: ExploreSection,
    counts: Map<ExploreSection, Int>,
    onSelectSection: (ExploreSection) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    Surface(
        shape = RoundedCornerShape(22.dp),
        color = colors.backgroundSecondary,
        border = BorderStroke(1.dp, colors.borderSubtle),
        shadowElevation = 10.dp,
        modifier = modifier
            .fillMaxWidth()
            .testTag("explore_nav_menu_panel")
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            ExploreSection.entries.forEach { section ->
                val isSelected = section == activeSection
                val badgeCount = counts[section] ?: 0
                val rowBg = if (isSelected) {
                    colors.accentPrimary.copy(alpha = if (colors.isDark) 0.16f else 0.14f)
                } else {
                    Color.Transparent
                }
                val contentColor = if (isSelected) colors.accentPrimary else colors.textPrimary

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 50.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(rowBg)
                        .clickable { onSelectSection(section) }
                        .padding(horizontal = 14.dp, vertical = 10.dp)
                        .testTag("explore_menu_item_${section.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Icon(
                        imageVector = exploreSectionIcon(section),
                        contentDescription = section.label,
                        tint = if (isSelected) colors.accentPrimary else colors.textSecondary,
                        modifier = Modifier.size(21.dp)
                    )
                    Text(
                        text = section.label,
                        fontSize = 15.sp,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                        color = contentColor,
                        modifier = Modifier.weight(1f)
                    )
                    ExploreCountBadge(count = badgeCount, isActive = isSelected)
                }
            }
        }
    }
}

@Composable
private fun ExploreCountBadge(count: Int, isActive: Boolean) {
    val colors = AppTheme.colors
    val bg = if (isActive) {
        colors.accentPrimary.copy(alpha = if (colors.isDark) 0.24f else 0.20f)
    } else {
        colors.elevatedSurface
    }
    val fg = if (isActive) colors.accentPrimary else colors.textSecondary
    Box(
        modifier = Modifier
            .heightIn(min = 24.dp)
            .clip(CircleShape)
            .background(bg)
            .padding(horizontal = 9.dp, vertical = 3.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = count.toString(),
            fontSize = 11.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = fg
        )
    }
}

@Composable
private fun ExploreFilterPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    accentOverride: Color? = null,
    testTagName: String? = null
) {
    val colors = AppTheme.colors
    val accent = accentOverride ?: colors.accentPrimary
    Surface(
        shape = CircleShape,
        color = if (selected) accent.copy(alpha = if (colors.isDark) 0.20f else 0.16f) else colors.cardBackground,
        border = BorderStroke(
            1.dp,
            if (selected) accent.copy(alpha = 0.75f) else colors.borderSubtle
        ),
        modifier = Modifier
            .heightIn(min = 48.dp)
            .then(if (testTagName != null) Modifier.testTag(testTagName) else Modifier)
            .clip(CircleShape)
            .clickable(onClick = onClick)
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
        ) {
            Text(
                text = label,
                fontSize = 12.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                color = if (selected) accent else colors.textSecondary,
                maxLines = 1
            )
        }
    }
}

@Composable
private fun ExploreStatusPill(label: String, toneColor: Color) {
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = toneColor.copy(alpha = 0.16f),
        border = BorderStroke(1.dp, toneColor.copy(alpha = 0.45f))
    ) {
        Text(
            text = label.uppercase(Locale.US),
            fontSize = 9.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = toneColor,
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
            maxLines = 1
        )
    }
}

@Composable
private fun dubStatusColor(status: DubReleaseStatus): Color {
    val colors = AppTheme.colors
    return when (status) {
        DubReleaseStatus.RELEASED -> colors.success
        DubReleaseStatus.CONFIRMED -> colors.accentPrimary
        DubReleaseStatus.UPCOMING -> colors.accentSecondary
        DubReleaseStatus.DELAYED -> colors.error
        DubReleaseStatus.DATE_TBA -> colors.textMuted
        DubReleaseStatus.RUMOURED -> colors.warning
        DubReleaseStatus.ALL -> colors.accentPrimary
    }
}

@Composable
fun ExploreNewsView(
    articles: List<ExploreNewsArticle>,
    bookmarkedIds: Set<String>,
    isLoading: Boolean,
    errorMessage: String?,
    onToggleBookmark: (String) -> Unit,
    onRetry: () -> Unit
) {
    val colors = AppTheme.colors
    val uriHandler = LocalUriHandler.current
    var search by remember { mutableStateOf("") }
    var activeFilter by remember { mutableStateOf("All") }
    val filters = listOf("All", "Official", "Dub", "Sequel", "Movie", "Rumoured", "Bookmarked")

    val filtered = remember(articles, search, activeFilter, bookmarkedIds) {
        articles.filter { a ->
            val matchText = search.isBlank() ||
                a.headline.contains(search, true) ||
                a.summary.contains(search, true)
            val matchFilter = when (activeFilter) {
                "All" -> true
                "Bookmarked" -> bookmarkedIds.contains(a.id)
                "Rumoured" -> a.isRumoured
                "Official" -> !a.isRumoured && (a.categoryTag.equals("Official", true) || a.categoryTag.equals("Industry", true))
                else -> a.categoryTag.equals(activeFilter, true)
            }
            matchText && matchFilter
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.padding(horizontal = AppSpacing.md),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            AppSearchField(
                value = search,
                onValueChange = { search = it },
                placeholder = "Search anime news & announcements...",
                modifier = Modifier.testTag("explore_news_search")
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(filters) { f ->
                    ExploreFilterPill(
                        label = f,
                        selected = activeFilter == f,
                        accentOverride = if (f == "Rumoured") colors.warning else null,
                        onClick = { activeFilter = f },
                        testTagName = "explore_news_filter_${f.lowercase(Locale.US)}"
                    )
                }
            }
        }

        if (isLoading && articles.isEmpty()) {
            ExploreLoadingState("Fetching verified Anime News Network updates...")
        } else if (filtered.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize().padding(AppSpacing.xl), contentAlignment = Alignment.Center) {
                AppEmptyState(
                    icon = Icons.Filled.Article,
                    title = if (errorMessage != null) "News unavailable" else "No matching articles",
                    description = errorMessage ?: "Try switching filters or clearing your search query.",
                    actionLabel = "Refresh",
                    onAction = onRetry
                )
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                item {
                    ExploreSectionHeader(
                        title = "Anime News",
                        meta = "${filtered.size} ARTICLES • OFFICIAL RSS"
                    )
                }
                items(filtered, key = { it.id }) { article ->
                    val bookmarked = bookmarkedIds.contains(article.id)
                    Surface(
                        shape = RoundedCornerShape(18.dp),
                        color = colors.cardBackground,
                        border = BorderStroke(
                            1.dp,
                            if (article.isRumoured) colors.warning.copy(alpha = 0.45f) else colors.borderSubtle
                        ),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column {
                            if (!article.coverImage.isNullOrBlank() && ExploreDataService.isSafeExternalUrl(article.coverImage)) {
                                AsyncImage(
                                    model = article.coverImage,
                                    contentDescription = article.headline,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(160.dp)
                                        .clip(RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp))
                                )
                            }
                            Column(
                                modifier = Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        ExploreStatusPill(
                                            label = if (article.isRumoured) "Rumoured • Unconfirmed" else article.categoryTag,
                                            toneColor = if (article.isRumoured) colors.warning else colors.accentPrimary
                                        )
                                        Text(
                                            text = article.publishedAtLabel,
                                            fontSize = 11.sp,
                                            color = colors.textMuted
                                        )
                                    }
                                    IconButton(
                                        onClick = { onToggleBookmark(article.id) },
                                        modifier = Modifier.testTag("explore_news_bookmark_${article.id.hashCode()}")
                                    ) {
                                        Icon(
                                            imageVector = if (bookmarked) Icons.Filled.Bookmark else Icons.Filled.BookmarkBorder,
                                            contentDescription = if (bookmarked) "Remove news bookmark" else "Bookmark article",
                                            tint = if (bookmarked) colors.accentPrimary else colors.textSecondary
                                        )
                                    }
                                }
                                Text(
                                    text = article.headline,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.textPrimary,
                                    lineHeight = 20.sp
                                )
                                if (article.summary.isNotBlank()) {
                                    Text(
                                        text = article.summary,
                                        fontSize = 13.sp,
                                        color = colors.textSecondary,
                                        maxLines = 3,
                                        overflow = TextOverflow.Ellipsis,
                                        lineHeight = 18.sp
                                    )
                                }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = "Source: ${article.sourceName}",
                                        fontSize = 11.sp,
                                        color = colors.textMuted,
                                        modifier = Modifier.weight(1f),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (ExploreDataService.isSafeExternalUrl(article.sourceUrl)) {
                                        OutlinedButton(
                                            onClick = {
                                                runCatching { uriHandler.openUri(article.sourceUrl) }
                                            },
                                            border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.55f)),
                                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                            modifier = Modifier.heightIn(min = 48.dp)
                                        ) {
                                            Text("Read More", fontSize = 12.sp, color = colors.accentPrimary)
                                            Spacer(Modifier.width(4.dp))
                                            Icon(
                                                imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                                contentDescription = "Open original article",
                                                tint = colors.accentPrimary,
                                                modifier = Modifier.size(14.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ExploreSeasonalView(
    selectedSeason: String,
    selectedYear: Int,
    entries: List<ExploreAnimeEntry>,
    bookmarkedAnimeIds: Set<Int>,
    followedAlertIds: Set<Int>,
    isLoading: Boolean,
    onChangeSeasonYear: (String, Int) -> Unit,
    onOpenDetail: (ExploreAnimeEntry) -> Unit,
    onToggleBookmark: (Int) -> Unit,
    onToggleFollowAlert: (Int) -> Unit,
    onRetry: () -> Unit
) {
    val seasons = listOf("WINTER" to "Winter", "SPRING" to "Spring", "SUMMER" to "Summer", "FALL" to "Fall")
    val years = listOf(2025, 2026, 2027)
    var search by remember { mutableStateOf("") }
    var sortMode by remember { mutableStateOf(ExploreSortMode.RELEASE_DATE) }

    val filtered = remember(entries, search, sortMode) {
        val base = entries.filter { search.isBlank() || it.title.contains(search, true) }
        sortExploreEntries(base, sortMode)
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.padding(horizontal = AppSpacing.md),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            AppSearchField(
                value = search,
                onValueChange = { search = it },
                placeholder = "Search seasonal schedule...",
                modifier = Modifier.testTag("explore_seasonal_search")
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(seasons) { (code, label) ->
                    ExploreFilterPill(
                        label = label,
                        selected = selectedSeason.equals(code, true),
                        onClick = { onChangeSeasonYear(code, selectedYear) },
                        testTagName = "explore_season_${code.lowercase(Locale.US)}"
                    )
                }
                items(years) { year ->
                    ExploreFilterPill(
                        label = year.toString(),
                        selected = selectedYear == year,
                        onClick = { onChangeSeasonYear(selectedSeason, year) },
                        testTagName = "explore_year_$year"
                    )
                }
            }
            ExploreSortRow(sortMode = sortMode, onSelect = { sortMode = it })
        }

        ExploreAnimeFeed(
            title = "${selectedSeason.lowercase(Locale.US).replaceFirstChar { it.uppercase() }} $selectedYear Schedule",
            meta = "${filtered.size} TITLES • ANILIST",
            entries = filtered,
            isLoading = isLoading && entries.isEmpty(),
            emptyTitle = "No seasonal entries found",
            emptyDescription = "No anime titles were returned for this season and year yet.",
            bookmarkedAnimeIds = bookmarkedAnimeIds,
            followedAlertIds = followedAlertIds,
            onOpenDetail = onOpenDetail,
            onToggleBookmark = onToggleBookmark,
            onToggleFollowAlert = onToggleFollowAlert,
            onRetry = onRetry
        )
    }
}

@Composable
fun ExploreAnimeListView(
    title: String,
    subtitleTag: String,
    entries: List<ExploreAnimeEntry>,
    bookmarkedAnimeIds: Set<Int>,
    followedAlertIds: Set<Int>,
    isLoading: Boolean,
    emptyDescription: String,
    onOpenDetail: (ExploreAnimeEntry) -> Unit,
    onToggleBookmark: (Int) -> Unit,
    onToggleFollowAlert: (Int) -> Unit,
    onRetry: () -> Unit
) {
    var search by remember { mutableStateOf("") }
    var sortMode by remember { mutableStateOf(ExploreSortMode.RELEASE_DATE) }

    val filtered = remember(entries, search, sortMode) {
        val base = entries.filter { search.isBlank() || it.title.contains(search, true) }
        sortExploreEntries(base, sortMode)
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.padding(horizontal = AppSpacing.md),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            AppSearchField(
                value = search,
                onValueChange = { search = it },
                placeholder = "Search ${title.lowercase(Locale.US)}...",
                modifier = Modifier.testTag("explore_list_search")
            )
            ExploreSortRow(sortMode = sortMode, onSelect = { sortMode = it })
        }

        ExploreAnimeFeed(
            title = title,
            meta = "${filtered.size} $subtitleTag",
            entries = filtered,
            isLoading = isLoading && entries.isEmpty(),
            emptyTitle = "Nothing listed yet",
            emptyDescription = emptyDescription,
            bookmarkedAnimeIds = bookmarkedAnimeIds,
            followedAlertIds = followedAlertIds,
            onOpenDetail = onOpenDetail,
            onToggleBookmark = onToggleBookmark,
            onToggleFollowAlert = onToggleFollowAlert,
            onRetry = onRetry
        )
    }
}

@Composable
private fun ExploreSortRow(
    sortMode: ExploreSortMode,
    onSelect: (ExploreSortMode) -> Unit
) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items(ExploreSortMode.entries) { mode ->
            ExploreFilterPill(
                label = "Sort: ${mode.label}",
                selected = sortMode == mode,
                onClick = { onSelect(mode) },
                testTagName = "explore_sort_${mode.id}"
            )
        }
    }
}

private fun sortExploreEntries(entries: List<ExploreAnimeEntry>, mode: ExploreSortMode): List<ExploreAnimeEntry> {
    return when (mode) {
        ExploreSortMode.RELEASE_DATE -> entries.sortedBy { it.releaseSortKey }
        ExploreSortMode.POPULARITY -> entries.sortedByDescending { it.popularity }
        ExploreSortMode.LATEST_ANNOUNCEMENT -> entries.sortedByDescending { it.id }
    }
}

@Composable
private fun ExploreAnimeFeed(
    title: String,
    meta: String,
    entries: List<ExploreAnimeEntry>,
    isLoading: Boolean,
    emptyTitle: String,
    emptyDescription: String,
    bookmarkedAnimeIds: Set<Int>,
    followedAlertIds: Set<Int>,
    onOpenDetail: (ExploreAnimeEntry) -> Unit,
    onToggleBookmark: (Int) -> Unit,
    onToggleFollowAlert: (Int) -> Unit,
    onRetry: () -> Unit
) {
    val colors = AppTheme.colors
    if (isLoading) {
        ExploreLoadingState("Loading verified anime schedule...")
    } else if (entries.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize().padding(AppSpacing.xl), contentAlignment = Alignment.Center) {
            AppEmptyState(
                icon = Icons.Filled.SearchOff,
                title = emptyTitle,
                description = emptyDescription,
                actionLabel = "Refresh",
                onAction = onRetry
            )
        }
    } else {
        LazyColumn(
            contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            item {
                ExploreSectionHeader(title = title, meta = meta)
            }
            items(entries, key = { it.id }) { entry ->
                val isBookmarked = bookmarkedAnimeIds.contains(entry.id)
                val isFollowing = followedAlertIds.contains(entry.id)
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = colors.cardBackground,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .clickable { onOpenDetail(entry) }
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.Top
                    ) {
                        AsyncImage(
                            model = entry.coverImage,
                            contentDescription = entry.title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .width(82.dp)
                                .aspectRatio(0.70f)
                                .clip(RoundedCornerShape(12.dp))
                                .background(colors.elevatedSurface)
                        )
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Text(
                                text = entry.title,
                                fontSize = 14.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = listOfNotNull(
                                    entry.format.replace('_', ' '),
                                    entry.studio,
                                    entry.episodes?.let { "$it ep" }
                                ).joinToString(" • "),
                                fontSize = 11.5.sp,
                                color = colors.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                ExploreStatusPill(
                                    label = entry.releaseDateLabel,
                                    toneColor = if (entry.releaseDateLabel == "Date TBA") colors.textMuted else colors.accentPrimary
                                )
                                if (entry.isConfirmedSequel) {
                                    ExploreStatusPill(label = "Confirmed Sequel", toneColor = colors.success)
                                }
                            }
                            if (entry.confirmedAudioLanguages.isNotEmpty()) {
                                Text(
                                    text = "Audio: ${entry.confirmedAudioLanguages.joinToString(", ")}",
                                    fontSize = 11.sp,
                                    color = colors.textMuted,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(2.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                IconButton(
                                    onClick = { onToggleBookmark(entry.id) },
                                    modifier = Modifier.testTag("explore_bookmark_${entry.id}")
                                ) {
                                    Icon(
                                        imageVector = if (isBookmarked) Icons.Filled.Bookmark else Icons.Filled.BookmarkBorder,
                                        contentDescription = if (isBookmarked) "Remove bookmark" else "Bookmark anime",
                                        tint = if (isBookmarked) colors.accentPrimary else colors.textSecondary,
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                                IconButton(
                                    onClick = { onToggleFollowAlert(entry.id) },
                                    modifier = Modifier.testTag("explore_follow_${entry.id}")
                                ) {
                                    Icon(
                                        imageVector = if (isFollowing) Icons.Filled.NotificationsActive else Icons.Filled.NotificationsNone,
                                        contentDescription = if (isFollowing) "Disable update alerts" else "Notify about updates",
                                        tint = if (isFollowing) colors.success else colors.textSecondary,
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                                Text(
                                    text = entry.streamingLinks.firstOrNull()?.site ?: "Official info",
                                    fontSize = 10.5.sp,
                                    color = colors.accentPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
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
fun ExploreDubExplorerView(
    dubs: List<ExploreDubEntry>,
    isLoading: Boolean,
    onOpenAnimeById: (Int) -> Unit,
    onRetry: () -> Unit
) {
    val colors = AppTheme.colors
    val uriHandler = LocalUriHandler.current
    var selectedLang by remember { mutableStateOf(DubLanguage.ALL) }
    var selectedStatus by remember { mutableStateOf(DubReleaseStatus.ALL) }
    var selectedYear by remember { mutableStateOf<Int?>(null) }
    var search by remember { mutableStateOf("") }

    val matching = remember(dubs, selectedLang, selectedStatus, selectedYear, search) {
        dubs.filter { entry ->
            val okLang = selectedLang == DubLanguage.ALL || entry.language == selectedLang
            val okStatus = selectedStatus == DubReleaseStatus.ALL || entry.releaseStatus == selectedStatus
            val okYear = selectedYear == null || entry.releaseYear == selectedYear
            val okSearch = search.isBlank() || entry.title.contains(search, true) ||
                entry.languageLabel.contains(search, true)
            okLang && okStatus && okYear && okSearch
        }
    }
    // Strictly separate verified releases from rumoured reports — never mix!
    val verifiedEntries = remember(matching) { matching.filter { !it.isRumoured } }
    val rumouredEntries = remember(matching) { matching.filter { it.isRumoured } }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.padding(horizontal = AppSpacing.md),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            AppSearchField(
                value = search,
                onValueChange = { search = it },
                placeholder = "Filter dub database by title or language...",
                modifier = Modifier.testTag("explore_dub_search")
            )
            Text("DUB LANGUAGE", style = MicroUpperLabel, color = colors.textMuted)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(DubLanguage.entries) { lang ->
                    ExploreFilterPill(
                        label = lang.label,
                        selected = selectedLang == lang,
                        onClick = { selectedLang = lang },
                        testTagName = "dub_lang_${lang.id}"
                    )
                }
            }
            Text("RELEASE STATUS", style = MicroUpperLabel, color = colors.textMuted)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(DubReleaseStatus.entries) { status ->
                    ExploreFilterPill(
                        label = status.label,
                        selected = selectedStatus == status,
                        accentOverride = if (status == DubReleaseStatus.RUMOURED) colors.warning else null,
                        onClick = { selectedStatus = status },
                        testTagName = "dub_status_${status.id}"
                    )
                }
            }
            Text("YEAR", style = MicroUpperLabel, color = colors.textMuted)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(listOf<Int?>(null, 2026, 2027)) { yr ->
                    ExploreFilterPill(
                        label = yr?.toString() ?: "All Years",
                        selected = selectedYear == yr,
                        onClick = { selectedYear = yr },
                        testTagName = "dub_year_${yr ?: "all"}"
                    )
                }
            }
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = colors.elevatedSurface.copy(alpha = 0.55f),
                border = BorderStroke(1.dp, colors.borderSubtle),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Dub data © MyDubList (CC BY 4.0)",
                        fontSize = 11.sp,
                        color = colors.textSecondary,
                        modifier = Modifier
                            .clickable { runCatching { uriHandler.openUri("https://mydublist.com") } }
                    )
                    Text(
                        text = "Report issue",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        color = colors.accentPrimary,
                        modifier = Modifier
                            .clickable { runCatching { uriHandler.openUri("https://github.com/Joelis57/MyDubList/issues/new/choose") } }
                    )
                }
            }
        }

        if (isLoading && dubs.isEmpty()) {
            ExploreLoadingState("Loading verified audio & dub database...")
        } else if (matching.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize().padding(AppSpacing.xl), contentAlignment = Alignment.Center) {
                AppEmptyState(
                    icon = Icons.Filled.Mic,
                    title = "No verified matches",
                    description = "No confirmed ${selectedLang.label} dub entries match these filters yet. We never invent dub announcements.",
                    actionLabel = "Reset Filters",
                    onAction = {
                        selectedLang = DubLanguage.ALL
                        selectedStatus = DubReleaseStatus.ALL
                        selectedYear = null
                        search = ""
                    }
                )
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                if (verifiedEntries.isNotEmpty()) {
                    item {
                        ExploreSectionHeader(
                            title = "Verified Releases",
                            meta = "${verifiedEntries.size} CONFIRMED / LISTED"
                        )
                    }
                    items(verifiedEntries, key = { it.id }) { item ->
                        DubExplorerCard(
                            item = item,
                            onOpenAnime = { item.animeId?.let(onOpenAnimeById) },
                            onOpenSource = {
                                if (ExploreDataService.isSafeExternalUrl(item.sourceUrl)) {
                                    runCatching { uriHandler.openUri(item.sourceUrl) }
                                }
                            }
                        )
                    }
                }
                if (rumouredEntries.isNotEmpty()) {
                    item {
                        Spacer(Modifier.height(4.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Filled.WarningAmber,
                                contentDescription = "Unconfirmed rumours warning",
                                tint = colors.warning,
                                modifier = Modifier.size(18.dp)
                            )
                            Text(
                                text = "Rumoured Reports (Unconfirmed)",
                                fontFamily = CormorantSerifFamily,
                                fontSize = 20.sp,
                                color = colors.warning
                            )
                        }
                    }
                    items(rumouredEntries, key = { it.id }) { item ->
                        DubExplorerCard(
                            item = item,
                            onOpenAnime = { item.animeId?.let(onOpenAnimeById) },
                            onOpenSource = {
                                if (ExploreDataService.isSafeExternalUrl(item.sourceUrl)) {
                                    runCatching { uriHandler.openUri(item.sourceUrl) }
                                }
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DubExplorerCard(
    item: ExploreDubEntry,
    onOpenAnime: () -> Unit,
    onOpenSource: () -> Unit
) {
    val colors = AppTheme.colors
    val statusTone = dubStatusColor(item.releaseStatus)
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = colors.cardBackground,
        border = BorderStroke(
            1.dp,
            if (item.isRumoured) colors.warning.copy(alpha = 0.50f) else colors.borderSubtle
        ),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .clickable { if (item.animeId != null) onOpenAnime() else onOpenSource() }
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top
        ) {
            if (item.coverImage.isNotBlank()) {
                AsyncImage(
                    model = item.coverImage,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .width(74.dp)
                        .aspectRatio(0.70f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.elevatedSurface)
                )
            }
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                Text(
                    text = item.title,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = (listOf(item.format.replace('_', ' ')) + item.genres.take(2)).joinToString(" • "),
                    fontSize = 11.sp,
                    color = colors.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ExploreStatusPill(label = "${item.languageLabel} Dub/Audio", toneColor = colors.accentPrimary)
                    ExploreStatusPill(label = item.releaseStatus.label, toneColor = statusTone)
                }
                Text(
                    text = buildString {
                        append("Release: ").append(item.releaseDateLabel)
                        if (!item.streamingPlatform.isNullOrBlank()) append(" • ").append(item.streamingPlatform)
                    },
                    fontSize = 11.5.sp,
                    color = colors.textSecondary
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "${item.sourceName} • Updated ${item.lastUpdatedLabel}",
                        fontSize = 10.sp,
                        color = colors.textMuted,
                        modifier = Modifier.weight(1f),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (ExploreDataService.isSafeExternalUrl(item.sourceUrl)) {
                        IconButton(onClick = onOpenSource) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                contentDescription = "Open official source",
                                tint = colors.accentPrimary,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ExploreAnimeDetailSheet(
    entry: ExploreAnimeEntry,
    isBookmarked: Boolean,
    isFollowingAlerts: Boolean,
    onToggleBookmark: () -> Unit,
    onToggleFollowAlert: () -> Unit,
    onOpenFullProfile: (Int) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    val uriHandler = LocalUriHandler.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.backgroundSecondary
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = AppSpacing.md, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                AsyncImage(
                    model = entry.coverImage,
                    contentDescription = entry.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .width(100.dp)
                        .aspectRatio(0.70f)
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.elevatedSurface)
                )
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = entry.title,
                        fontFamily = CormorantSerifFamily,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Medium,
                        color = colors.textPrimary,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = listOfNotNull(
                            entry.format.replace('_', ' '),
                            entry.season?.let { "$it ${entry.seasonYear ?: ""}".trim() },
                            entry.episodes?.let { "$it Episodes" }
                        ).joinToString(" • "),
                        fontSize = 12.sp,
                        color = colors.textSecondary
                    )
                    if (!entry.studio.isNullOrBlank()) {
                        Text("Studio: ${entry.studio}", fontSize = 12.sp, color = colors.textMuted)
                    }
                    ExploreStatusPill(label = entry.releaseDateLabel, toneColor = colors.accentPrimary)
                }
            }

            if (entry.synopsis.isNotBlank()) {
                Text(
                    text = entry.synopsis,
                    fontSize = 13.sp,
                    color = colors.textSecondary,
                    lineHeight = 19.sp
                )
            }

            if (entry.genres.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    entry.genres.forEach { g ->
                        ExploreStatusPill(label = g, toneColor = colors.accentSecondary)
                    }
                }
            }

            ExploreDetailInfoBlock(
                label = "CONFIRMED AUDIO LANGUAGES",
                value = if (entry.confirmedAudioLanguages.isNotEmpty()) entry.confirmedAudioLanguages.joinToString(", ") else "Not yet confirmed"
            )
            ExploreDetailInfoBlock(
                label = "SUBTITLES & STREAMING",
                value = buildString {
                    if (entry.streamingLinks.isNotEmpty()) {
                        append(entry.streamingLinks.joinToString(", ") { it.site })
                    } else {
                        append("No confirmed streaming platform listed yet")
                    }
                }
            )
            if (entry.relatedMedia.isNotEmpty()) {
                ExploreDetailInfoBlock(
                    label = "RELATED SEASONS & SEQUELS",
                    value = entry.relatedMedia.joinToString(" • ") { "${it.relationType.replace('_', ' ')}: ${it.title}" }
                )
            }
            ExploreDetailInfoBlock(
                label = "OFFICIAL SOURCE",
                value = "${entry.officialSourceName} • Updated ${entry.lastUpdatedLabel}"
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = onToggleBookmark,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                ) {
                    Icon(
                        imageVector = if (isBookmarked) Icons.Filled.Bookmark else Icons.Filled.BookmarkBorder,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(if (isBookmarked) "Bookmarked" else "Bookmark", fontSize = 12.sp)
                }
                OutlinedButton(
                    onClick = onToggleFollowAlert,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                ) {
                    Icon(
                        imageVector = if (isFollowingAlerts) Icons.Filled.NotificationsActive else Icons.Filled.NotificationsNone,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(if (isFollowingAlerts) "Alerts On" else "Follow Alerts", fontSize = 12.sp)
                }
            }

            Button(
                onClick = { onOpenFullProfile(entry.id) },
                colors = ButtonDefaults.buttonColors(containerColor = colors.accentPrimary, contentColor = colors.onAccentPrimary),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
            ) {
                Text("Open Full Anime Profile", fontWeight = FontWeight.SemiBold)
            }

            if (ExploreDataService.isSafeExternalUrl(entry.officialSourceUrl)) {
                OutlinedButton(
                    onClick = { runCatching { uriHandler.openUri(entry.officialSourceUrl) } },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                ) {
                    Text("View Official Announcement / AniList Page", fontSize = 12.sp)
                    Spacer(Modifier.width(6.dp))
                    Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@Composable
private fun ExploreDetailInfoBlock(label: String, value: String) {
    val colors = AppTheme.colors
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = colors.cardBackground,
        border = BorderStroke(1.dp, colors.borderSubtle),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(label, style = MicroUpperLabel, color = colors.textMuted)
            Text(value, fontSize = 12.5.sp, color = colors.textPrimary, lineHeight = 18.sp)
        }
    }
}

@Composable
private fun ExploreSectionHeader(title: String, meta: String) {
    val colors = AppTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth().padding(bottom = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Bottom
    ) {
        Text(
            text = title,
            fontFamily = CormorantSerifFamily,
            fontSize = 23.sp,
            fontWeight = FontWeight.Medium,
            color = colors.textPrimary
        )
        Text(
            text = meta,
            style = MicroUpperLabel.copy(fontSize = 9.5.sp, letterSpacing = 1.2.sp),
            color = colors.accentPrimary
        )
    }
}

@Composable
private fun ExploreLoadingState(label: String) {
    val colors = AppTheme.colors
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            CircularProgressIndicator(color = colors.accentPrimary)
            Text(label, fontSize = 13.sp, color = colors.textSecondary)
        }
    }
}
