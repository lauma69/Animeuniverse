package com.example.ui.screens

import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.NotificationsNone
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.material.icons.filled.SmartDisplay
import androidx.compose.material.icons.filled.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.example.model.CommunityReview
import com.example.model.DubLanguage
import com.example.model.DubReleaseStatus
import com.example.model.ExploreAnimeEntry
import com.example.model.ExploreDubEntry
import com.example.model.ExploreFormatFilter
import com.example.model.ExploreMovieFilter
import com.example.model.ExploreNewsArticle
import com.example.model.ExploreSection
import com.example.model.ExploreSectionFeedState
import com.example.model.ExploreSortMode
import com.example.service.ExploreDataService
import com.example.ui.components.YouTubeLazyTrailerPlayer
import com.example.ui.theme.AppSpacing
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.theme.MicroUpperLabel
import com.example.ui.widgets.AppEmptyState
import com.example.ui.widgets.AppSearchField
import com.example.ui.widgets.AppSecondaryButton
import kotlinx.coroutines.flow.distinctUntilChanged
import java.util.Locale

private val EXPLORE_VISIBLE_SECTIONS = listOf(
    ExploreSection.CATALOG,
    ExploreSection.NEWS,
    ExploreSection.SEASONAL,
    ExploreSection.UPCOMING,
    ExploreSection.MOVIES
)

private enum class ExploreCardLayoutMode { SEASONAL, UPCOMING, MOVIES }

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
    hasMoreMap: Map<ExploreSection, Boolean> = emptyMap(),
    isExpanded: Boolean,
    lastUpdatedEpochMs: Long = 0L,
    isLoading: Boolean = false,
    onToggleMenu: () -> Unit,
    onRefresh: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val activeBadge = counts[activeSection] ?: 0
    val activeHasMore = hasMoreMap[activeSection] == true
    val chevronRotation by animateFloatAsState(
        targetValue = if (isExpanded) 180f else 0f,
        animationSpec = spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow),
        label = "explore_chevron_rot"
    )
    val capsuleBg = if (colors.isDark) {
        if (isExpanded) Color(0xE0141620) else Color(0xC712141C)
    } else {
        colors.backgroundSecondary.copy(alpha = 0.96f)
    }

    Surface(
        shape = CircleShape,
        color = capsuleBg,
        border = BorderStroke(
            1.dp,
            colors.accentPrimary.copy(alpha = if (isExpanded) 0.58f else 0.36f)
        ),
        shadowElevation = if (isExpanded) 10.dp else 4.dp,
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 66.dp)
            .pointerHoverIcon(PointerIcon.Hand)
            .clip(CircleShape)
            .clickable(onClick = onToggleMenu)
            .testTag("explore_menu_trigger")
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = colors.accentPrimary.copy(alpha = if (colors.isDark) 0.14f else 0.12f),
                border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.35f)),
                modifier = Modifier.size(44.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = exploreSectionIcon(activeSection),
                        contentDescription = activeSection.label,
                        tint = colors.accentPrimary,
                        modifier = Modifier.size(19.dp)
                    )
                }
            }
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(1.dp)
            ) {
                Text(
                    text = "EXPLORE",
                    style = MicroUpperLabel.copy(fontSize = 9.5.sp, letterSpacing = 2.0.sp),
                    color = colors.textMuted,
                    maxLines = 1
                )
                Text(
                    text = activeSection.label,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (colors.isDark) colors.highlight else colors.accentPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.padding(end = 4.dp)
            ) {
                if (activeBadge > 0) {
                    ExploreCountBadge(count = activeBadge, isActive = true, hasMore = activeHasMore)
                }
                Icon(
                    imageVector = Icons.Filled.KeyboardArrowDown,
                    contentDescription = "Open Explore categories",
                    tint = if (isExpanded) colors.accentPrimary else colors.textSecondary,
                    modifier = Modifier
                        .size(20.dp)
                        .rotate(chevronRotation)
                )
            }
        }
    }
}

@Composable
fun ExploreNavMenuPanel(
    activeSection: ExploreSection,
    counts: Map<ExploreSection, Int>,
    hasMoreMap: Map<ExploreSection, Boolean> = emptyMap(),
    onSelectSection: (ExploreSection) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val accent = colors.accentPrimary
    val mutedLine = colors.textMuted.copy(alpha = 0.28f)

    Box(modifier = modifier.fillMaxWidth()) {
        // Vertical thread bridge connecting the capsule trigger to the dropdown panel
        Box(
            modifier = Modifier
                .padding(start = 34.dp)
                .width(2.dp)
                .height(10.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(accent, accent.copy(alpha = 0.45f))
                    )
                )
        )

        Surface(
            shape = RoundedCornerShape(28.dp),
            color = if (colors.isDark) Color(0xF00E1017) else colors.backgroundSecondary.copy(alpha = 0.98f),
            border = BorderStroke(1.dp, accent.copy(alpha = 0.25f)),
            shadowElevation = 14.dp,
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 8.dp)
                .testTag("explore_nav_menu_panel")
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(10.dp)
                    .drawBehind {
                        val trunkX = 24.dp.toPx()
                        val endY = (size.height - 26.dp.toPx()).coerceAtLeast(12f)
                        drawLine(
                            brush = Brush.verticalGradient(
                                colors = listOf(
                                    accent.copy(alpha = 0.85f),
                                    accent.copy(alpha = 0.42f),
                                    mutedLine
                                ),
                                startY = 0f,
                                endY = endY
                            ),
                            start = Offset(trunkX, 0f),
                            end = Offset(trunkX, endY),
                            strokeWidth = 2.dp.toPx(),
                            cap = StrokeCap.Round
                        )
                    },
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                EXPLORE_VISIBLE_SECTIONS.forEach { section ->
                    val isSelected = section == activeSection
                    val badgeCount = counts[section] ?: 0
                    val hasMore = hasMoreMap[section] == true
                    val contentColor = if (isSelected) {
                        if (colors.isDark) colors.highlight else accent
                    } else {
                        colors.textPrimary
                    }

                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .drawBehind {
                                val trunkX = 24.dp.toPx()
                                val dotX = 42.dp.toPx()
                                val midY = size.height / 2f
                                val radius = 10.dp.toPx()
                                val path = Path().apply {
                                    moveTo(trunkX, (midY - 18.dp.toPx()).coerceAtLeast(0f))
                                    lineTo(trunkX, (midY - radius).coerceAtLeast(0f))
                                    quadraticTo(trunkX, midY, trunkX + radius, midY)
                                    lineTo(dotX - 3.dp.toPx(), midY)
                                }
                                drawPath(
                                    path = path,
                                    color = if (isSelected) accent else mutedLine,
                                    style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round)
                                )
                                if (isSelected) {
                                    drawCircle(
                                        color = accent.copy(alpha = 0.34f),
                                        radius = 7.dp.toPx(),
                                        center = Offset(dotX, midY)
                                    )
                                }
                                drawCircle(
                                    color = if (isSelected) accent else colors.textMuted.copy(alpha = 0.48f),
                                    radius = if (isSelected) 3.8.dp.toPx() else 3.3.dp.toPx(),
                                    center = Offset(dotX, midY)
                                )
                                if (isSelected) {
                                    drawCircle(
                                        color = Color(0xFFFFF6D9),
                                        radius = 3.8.dp.toPx(),
                                        center = Offset(dotX, midY),
                                        style = Stroke(width = 1.dp.toPx())
                                    )
                                }
                            }
                            .padding(start = 52.dp, end = 2.dp)
                    ) {
                        val rowBg = if (isSelected) {
                            Brush.horizontalGradient(
                                listOf(accent.copy(alpha = 0.18f), accent.copy(alpha = 0.05f))
                            )
                        } else {
                            Brush.horizontalGradient(listOf(Color.Transparent, Color.Transparent))
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 50.dp)
                                .clip(RoundedCornerShape(16.dp))
                                .background(rowBg)
                                .then(
                                    if (isSelected) {
                                        Modifier.border(
                                            1.dp,
                                            accent.copy(alpha = 0.42f),
                                            RoundedCornerShape(16.dp)
                                        )
                                    } else Modifier
                                )
                                .pointerHoverIcon(PointerIcon.Hand)
                                .clickable { onSelectSection(section) }
                                .padding(horizontal = 12.dp, vertical = 8.dp)
                                .testTag("explore_menu_item_${section.id}"),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = if (isSelected) accent.copy(alpha = 0.16f) else colors.elevatedSurface.copy(alpha = 0.72f),
                                border = BorderStroke(
                                    1.dp,
                                    if (isSelected) accent.copy(alpha = 0.40f) else colors.borderSubtle
                                ),
                                modifier = Modifier.size(36.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = exploreSectionIcon(section),
                                        contentDescription = section.label,
                                        tint = if (isSelected) accent else colors.textSecondary,
                                        modifier = Modifier.size(17.dp)
                                    )
                                }
                            }
                            Text(
                                text = section.label,
                                fontSize = 14.5.sp,
                                fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                                color = contentColor,
                                modifier = Modifier.weight(1f)
                            )
                            ExploreCountBadge(count = badgeCount, isActive = isSelected, hasMore = hasMore)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ExploreCountBadge(count: Int, isActive: Boolean, hasMore: Boolean = false) {
    val colors = AppTheme.colors
    val bg = if (isActive) {
        colors.accentPrimary.copy(alpha = if (colors.isDark) 0.16f else 0.14f)
    } else {
        colors.elevatedSurface
    }
    val borderColor = if (isActive) {
        colors.accentPrimary.copy(alpha = 0.40f)
    } else {
        colors.borderSubtle
    }
    val fg = if (isActive) {
        if (colors.isDark) colors.highlight else colors.accentPrimary
    } else {
        colors.textSecondary
    }
    val label = if (hasMore && count >= 50) "$count+" else count.toString()
    Surface(
        shape = CircleShape,
        color = bg,
        border = BorderStroke(1.dp, borderColor),
        modifier = Modifier
            .widthIn(min = 38.dp)
            .heightIn(min = 26.dp)
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
        ) {
            Text(
                text = label,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = fg
            )
        }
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
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .minimumInteractiveComponentSize()
            .then(if (testTagName != null) Modifier.testTag(testTagName) else Modifier)
            .clip(CircleShape)
            .pointerHoverIcon(PointerIcon.Hand)
            .clickable(onClick = onClick)
    ) {
        Surface(
            shape = CircleShape,
            color = if (selected) accent.copy(alpha = if (colors.isDark) 0.18f else 0.14f) else colors.elevatedSurface.copy(alpha = 0.55f),
            border = BorderStroke(
                1.dp,
                if (selected) accent.copy(alpha = 0.58f) else colors.borderSubtle
            ),
            modifier = Modifier.heightIn(min = 32.dp)
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.padding(horizontal = 13.dp, vertical = 6.dp)
            ) {
                Text(
                    text = label,
                    fontSize = 12.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    color = if (selected) {
                        if (colors.isDark && accentOverride == null) colors.highlight else accent
                    } else {
                        colors.textSecondary
                    },
                    maxLines = 1
                )
            }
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
private fun animeStatusLabelAndTone(status: String): Pair<String, Color> {
    val colors = AppTheme.colors
    return when (status.uppercase(Locale.US)) {
        "RELEASING" -> "Airing" to colors.success
        "FINISHED" -> "Released" to colors.accentSecondary
        "NOT_YET_RELEASED" -> "Upcoming" to colors.accentPrimary
        "HIATUS" -> "Hiatus" to colors.warning
        "CANCELLED" -> "Cancelled" to colors.error
        else -> status.replace('_', ' ') to colors.textMuted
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
    var expandedIds by remember { mutableStateOf(emptySet<String>()) }

    LazyColumn(
        contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "news_header") {
            ExploreCleanTitleHeader(
                title = "News",
                subtitle = "Editorial anime & donghua dispatches."
            )
        }

        if (isLoading && articles.isEmpty()) {
            item(key = "news_loading") {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp)) {
                    ExploreLoadingState("Fetching verified Anime News Network updates...")
                }
            }
        } else if (articles.isEmpty()) {
            item(key = "news_empty") {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 28.dp), contentAlignment = Alignment.Center) {
                    AppEmptyState(
                        icon = Icons.Filled.Article,
                        title = if (errorMessage != null) "News unavailable" else "No dispatches yet",
                        description = errorMessage ?: "No editorial anime dispatches are available right now.",
                        actionLabel = "Refresh",
                        onAction = onRetry
                    )
                }
            }
        } else {
            items(articles, key = { it.id }) { article ->
                val isExpanded = expandedIds.contains(article.id)
                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = colors.cardBackground,
                    border = BorderStroke(
                        1.dp,
                        if (article.isRumoured) colors.warning.copy(alpha = 0.45f) else colors.borderSubtle
                    ),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            ExploreStatusPill(
                                label = if (article.isRumoured) "Rumoured" else article.categoryTag,
                                toneColor = if (article.isRumoured) colors.warning else colors.accentPrimary
                            )
                            Text(
                                text = article.publishedAtLabel,
                                fontSize = 11.sp,
                                color = colors.textMuted
                            )
                        }
                        Text(
                            text = article.headline,
                            fontFamily = CormorantSerifFamily,
                            fontSize = 23.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textPrimary,
                            lineHeight = 27.sp
                        )
                        if (article.summary.isNotBlank()) {
                            Text(
                                text = article.summary,
                                fontSize = 13.sp,
                                color = colors.textSecondary,
                                lineHeight = 20.sp
                            )
                        }
                        if (isExpanded) {
                            HorizontalDivider(color = colors.borderSubtle.copy(alpha = 0.7f))
                            if (article.body.isNotBlank()) {
                                Text(
                                    text = article.body,
                                    fontSize = 13.sp,
                                    color = colors.textPrimary.copy(alpha = 0.88f),
                                    lineHeight = 20.sp
                                )
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Source: ${article.sourceName}",
                                    fontSize = 11.5.sp,
                                    color = colors.textMuted,
                                    modifier = Modifier.weight(1f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                if (ExploreDataService.isSafeExternalUrl(article.sourceUrl)) {
                                    Text(
                                        text = "Open article ↗",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colors.accentPrimary,
                                        modifier = Modifier
                                            .minimumInteractiveComponentSize()
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable { runCatching { uriHandler.openUri(article.sourceUrl) } }
                                            .padding(horizontal = 6.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }
                        Box(
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .clip(RoundedCornerShape(8.dp))
                                .pointerHoverIcon(PointerIcon.Hand)
                                .clickable {
                                    expandedIds = if (isExpanded) expandedIds - article.id else expandedIds + article.id
                                }
                        ) {
                            Text(
                                text = if (isExpanded) "Show less ↑" else "Read full dispatch ↓",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.accentPrimary,
                                modifier = Modifier.padding(vertical = 4.dp)
                            )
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
    searchQuery: String,
    sortMode: ExploreSortMode,
    formatFilter: ExploreFormatFilter,
    feedState: ExploreSectionFeedState,
    bookmarkedAnimeIds: Set<Int>,
    followedAlertIds: Set<Int>,
    onChangeSeasonYear: (String, Int) -> Unit,
    onSearchChange: (String) -> Unit,
    onSortChange: (ExploreSortMode) -> Unit,
    onFormatChange: (ExploreFormatFilter) -> Unit,
    onLoadMore: () -> Unit,
    onOpenDetail: (ExploreAnimeEntry, Boolean) -> Unit,
    onToggleBookmark: (Int) -> Unit,
    onToggleFollowAlert: (Int) -> Unit,
    onRetry: () -> Unit
) {
    val colors = AppTheme.colors
    val years = listOf(2027, 2026, 2025, 2024)
    val seasons = listOf("WINTER" to "Winter", "SPRING" to "Spring", "SUMMER" to "Summer", "FALL" to "Fall")
    val days = listOf("All", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
    var selectedDay by rememberSaveable { mutableStateOf("All") }

    val seasonName = selectedSeason.lowercase(Locale.US).replaceFirstChar { it.uppercase() }
    val filteredItems = remember(feedState.items, selectedDay) {
        if (selectedDay == "All") feedState.items
        else feedState.items.filter { it.airingDay.equals(selectedDay, ignoreCase = true) }
    }
    val displayedFeed = remember(feedState, filteredItems) {
        feedState.copy(items = filteredItems)
    }

    ExploreAnimeFeed(
        feedState = displayedFeed,
        cardMode = ExploreCardLayoutMode.SEASONAL,
        emptyTitle = "No titles indexed",
        emptyDescription = feedState.errorMessage
            ?: "No indexed titles for $seasonName $selectedYear ($selectedDay).",
        bookmarkedAnimeIds = bookmarkedAnimeIds,
        followedAlertIds = followedAlertIds,
        onLoadMore = onLoadMore,
        onOpenDetail = onOpenDetail,
        onToggleBookmark = onToggleBookmark,
        onToggleFollowAlert = onToggleFollowAlert,
        onRetry = onRetry,
        headerContent = {
            item(key = "seasonal_header") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    ExploreCleanTitleHeader(
                        title = "Seasonal",
                        subtitle = "$seasonName $selectedYear simulcast lineups & episode tracking."
                    )
                    Surface(
                        shape = RoundedCornerShape(22.dp),
                        color = colors.cardBackground,
                        border = BorderStroke(1.dp, colors.borderSubtle),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                items(years) { year ->
                                    ExploreFilterPill(
                                        label = year.toString(),
                                        selected = selectedYear == year,
                                        onClick = { onChangeSeasonYear(selectedSeason, year) },
                                        testTagName = "explore_year_$year"
                                    )
                                }
                            }
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                items(seasons) { (code, label) ->
                                    ExploreFilterPill(
                                        label = label,
                                        selected = selectedSeason.equals(code, true),
                                        onClick = { onChangeSeasonYear(code, selectedYear) },
                                        testTagName = "explore_season_${code.lowercase(Locale.US)}"
                                    )
                                }
                            }
                            HorizontalDivider(
                                color = colors.borderSubtle.copy(alpha = 0.7f),
                                modifier = Modifier.padding(vertical = 2.dp)
                            )
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                items(days) { day ->
                                    ExploreFilterPill(
                                        label = day,
                                        selected = selectedDay == day,
                                        onClick = { selectedDay = day },
                                        testTagName = "explore_day_${day.lowercase(Locale.US)}"
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    )
}

@Composable
fun ExploreAnimeListView(
    title: String,
    subtitleTag: String,
    feedState: ExploreSectionFeedState,
    searchQuery: String,
    sortMode: ExploreSortMode,
    formatFilter: ExploreFormatFilter? = null,
    movieFilter: ExploreMovieFilter? = null,
    bookmarkedAnimeIds: Set<Int>,
    followedAlertIds: Set<Int>,
    emptyDescription: String,
    onSearchChange: (String) -> Unit,
    onSortChange: (ExploreSortMode) -> Unit,
    onFormatChange: ((ExploreFormatFilter) -> Unit)? = null,
    onMovieFilterChange: ((ExploreMovieFilter) -> Unit)? = null,
    onLoadMore: () -> Unit,
    onOpenDetail: (ExploreAnimeEntry, Boolean) -> Unit,
    onToggleBookmark: (Int) -> Unit,
    onToggleFollowAlert: (Int) -> Unit,
    onRetry: () -> Unit
) {
    val colors = AppTheme.colors
    val isMovies = movieFilter != null
    val cardMode = if (isMovies) ExploreCardLayoutMode.MOVIES else ExploreCardLayoutMode.UPCOMING
    val cleanTitle = if (isMovies) "Movies" else "Upcoming"
    val subtitleDesc = if (isMovies) {
        "Theatrical anime features — filter by release window or year."
    } else {
        "Anticipated premieres with trailer previews & reminders."
    }
    val moviePills = remember {
        listOf(
            ExploreMovieFilter.ALL,
            ExploreMovieFilter.UPCOMING,
            ExploreMovieFilter.YEAR_2027,
            ExploreMovieFilter.YEAR_2026,
            ExploreMovieFilter.YEAR_2025,
            ExploreMovieFilter.YEAR_2024,
            ExploreMovieFilter.YEAR_2023,
            ExploreMovieFilter.EARLIER
        )
    }

    ExploreAnimeFeed(
        feedState = feedState,
        cardMode = cardMode,
        emptyTitle = if (feedState.errorMessage != null) "Feed unavailable" else "Nothing listed yet",
        emptyDescription = feedState.errorMessage ?: emptyDescription,
        bookmarkedAnimeIds = bookmarkedAnimeIds,
        followedAlertIds = followedAlertIds,
        onLoadMore = onLoadMore,
        onOpenDetail = onOpenDetail,
        onToggleBookmark = onToggleBookmark,
        onToggleFollowAlert = onToggleFollowAlert,
        onRetry = onRetry,
        headerContent = {
            item(key = "list_header") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    ExploreCleanTitleHeader(
                        title = cleanTitle,
                        subtitle = subtitleDesc
                    )
                    if (isMovies && onMovieFilterChange != null) {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            items(moviePills) { mf ->
                                ExploreFilterPill(
                                    label = mf.label,
                                    selected = movieFilter == mf,
                                    onClick = { onMovieFilterChange(mf) },
                                    testTagName = "explore_movie_${mf.id}"
                                )
                            }
                        }
                        val total = feedState.pageInfo.total
                        val shown = feedState.items.size
                        val noun = if (shown == 1) "movie" else "movies"
                        Text(
                            text = if (total > shown) "Showing $shown of $total $noun" else "Showing $shown $noun",
                            fontSize = 11.5.sp,
                            color = colors.textMuted,
                            modifier = Modifier.padding(horizontal = 2.dp)
                        )
                    }
                }
            }
        }
    )
}

@Composable
private fun ExploreCleanTitleHeader(
    title: String,
    subtitle: String
) {
    val colors = AppTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 2.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(
            text = title,
            fontFamily = CormorantSerifFamily,
            fontSize = 35.sp,
            fontWeight = FontWeight.SemiBold,
            color = colors.textPrimary,
            lineHeight = 36.sp
        )
        Text(
            text = subtitle,
            fontSize = 13.sp,
            color = colors.textSecondary,
            lineHeight = 18.sp
        )
    }
}

@Composable
private fun ExploreAnimeFeed(
    feedState: ExploreSectionFeedState,
    cardMode: ExploreCardLayoutMode,
    emptyTitle: String,
    emptyDescription: String,
    bookmarkedAnimeIds: Set<Int>,
    followedAlertIds: Set<Int>,
    onLoadMore: () -> Unit,
    onOpenDetail: (ExploreAnimeEntry, Boolean) -> Unit,
    onToggleBookmark: (Int) -> Unit,
    onToggleFollowAlert: (Int) -> Unit,
    onRetry: () -> Unit,
    headerContent: (LazyListScope.() -> Unit)? = null
) {
    val colors = AppTheme.colors
    val entries = feedState.items
    val listState = rememberLazyListState()

    // Automatic infinite scroll trigger when scrolling within 5 items of the bottom
    LaunchedEffect(listState, entries.size, feedState.pageInfo.hasNextPage, feedState.isLoadingMore, feedState.isLoading) {
        snapshotFlow {
            val info = listState.layoutInfo
            val lastVisible = info.visibleItemsInfo.lastOrNull()?.index ?: -1
            lastVisible to info.totalItemsCount
        }
            .distinctUntilChanged()
            .collect { (lastVisible, total) ->
                if (
                    entries.isNotEmpty() &&
                    feedState.pageInfo.hasNextPage &&
                    !feedState.isLoadingMore &&
                    !feedState.isLoading &&
                    total > 0 &&
                    lastVisible >= total - 5
                ) {
                    onLoadMore()
                }
            }
    }

    LazyColumn(
        state = listState,
        contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        headerContent?.invoke(this)

        if (feedState.isLoading && entries.isEmpty()) {
            item(key = "explore_feed_loading") {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp)) {
                    ExploreLoadingState("Loading live catalogue from AniList...")
                }
            }
        } else if (entries.isEmpty()) {
            item(key = "explore_feed_empty") {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 28.dp), contentAlignment = Alignment.Center) {
                    AppEmptyState(
                        icon = Icons.Filled.SearchOff,
                        title = emptyTitle,
                        description = emptyDescription,
                        actionLabel = "Refresh",
                        onAction = onRetry
                    )
                }
            }
        } else {
            items(entries, key = { it.id }) { entry ->
                val isBookmarked = bookmarkedAnimeIds.contains(entry.id)
                val isFollowing = followedAlertIds.contains(entry.id)
                val bannerArt = entry.bannerImage?.takeIf { ExploreDataService.isSafeExternalUrl(it) }
                    ?: entry.coverImage
                val hasTrailer = ExploreDataService.isValidYouTubeTrailerId(entry.trailerId)
                val bannerHeight = if (cardMode == ExploreCardLayoutMode.MOVIES) 158.dp else 144.dp

                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = colors.cardBackground,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(22.dp))
                        .pointerHoverIcon(PointerIcon.Hand)
                        .clickable { onOpenDetail(entry, false) }
                        .testTag("explore_anime_card_${entry.id}")
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(bannerHeight)
                                .clip(RoundedCornerShape(18.dp))
                                .background(colors.elevatedSurface)
                        ) {
                            AsyncImage(
                                model = bannerArt,
                                contentDescription = entry.title,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize()
                            )
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .background(
                                        Brush.verticalGradient(
                                            colors = listOf(
                                                Color.Black.copy(alpha = 0.14f),
                                                Color.Black.copy(alpha = 0.30f),
                                                Color.Black.copy(alpha = 0.88f)
                                            )
                                        )
                                    )
                            )

                            if (hasTrailer) {
                                Surface(
                                    shape = CircleShape,
                                    color = Color.Black.copy(alpha = 0.58f),
                                    border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.45f)),
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(10.dp)
                                        .minimumInteractiveComponentSize()
                                        .clip(CircleShape)
                                        .pointerHoverIcon(PointerIcon.Hand)
                                        .clickable { onOpenDetail(entry, true) }
                                ) {
                                    Text(
                                        text = "▶ Trailer",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = Color(0xFFF7E5AE),
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                                    )
                                }
                            }

                            Text(
                                text = entry.title,
                                fontFamily = CormorantSerifFamily,
                                fontSize = 24.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color.White,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                lineHeight = 26.sp,
                                modifier = Modifier
                                    .align(Alignment.BottomStart)
                                    .padding(start = 14.dp, end = 14.dp, bottom = 12.dp)
                            )
                        }

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            when (cardMode) {
                                ExploreCardLayoutMode.SEASONAL -> {
                                    val scoreLabel = entry.averageScore?.let {
                                        "★ ${String.format(Locale.US, "%.1f", it / 10.0)}"
                                    }
                                    val line1 = listOfNotNull(
                                        entry.studio ?: entry.format.replace('_', ' '),
                                        scoreLabel
                                    ).joinToString(" • ")
                                    val epLabel = when {
                                        entry.nextEpisodeNumber != null ->
                                            "Ep ${maxOf(1, entry.nextEpisodeNumber - 1)}/${entry.episodes ?: "?"}"
                                        entry.episodes != null -> "${entry.episodes} ep"
                                        else -> entry.releaseDateLabel
                                    }
                                    val dayLabel = entry.airingDay
                                        ?: entry.season?.lowercase(Locale.US)?.replaceFirstChar { it.uppercase() }
                                    val line2 = listOfNotNull(dayLabel, epLabel).joinToString(" • ")

                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = line1,
                                            fontSize = 12.sp,
                                            color = colors.textSecondary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = line2,
                                            fontSize = 12.sp,
                                            color = colors.textMuted,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    ExploreSavePill(
                                        label = if (isBookmarked) "Saved" else "Save",
                                        active = isBookmarked,
                                        onClick = { onToggleBookmark(entry.id) },
                                        testTagName = "explore_bookmark_${entry.id}"
                                    )
                                }
                                ExploreCardLayoutMode.UPCOMING -> {
                                    val windowLabel = entry.season?.let {
                                        "${it.lowercase(Locale.US).replaceFirstChar { c -> c.uppercase() }} ${entry.seasonYear ?: ""}".trim()
                                    } ?: entry.releaseDateLabel
                                    val waitingText = if (entry.popularity >= 1000) {
                                        "${entry.popularity / 1000}k waiting"
                                    } else if (entry.popularity > 0) {
                                        "${entry.popularity} waiting"
                                    } else {
                                        null
                                    }
                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        Surface(
                                            shape = CircleShape,
                                            color = colors.accentPrimary.copy(alpha = 0.14f),
                                            border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.34f))
                                        ) {
                                            Text(
                                                text = windowLabel,
                                                fontSize = 10.5.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = if (colors.isDark) colors.highlight else colors.accentPrimary,
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp),
                                                maxLines = 1
                                            )
                                        }
                                        Text(
                                            text = listOfNotNull(
                                                entry.studio ?: entry.format.replace('_', ' '),
                                                waitingText
                                            ).joinToString(" • "),
                                            fontSize = 12.sp,
                                            color = colors.textSecondary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    ExploreSavePill(
                                        label = if (isFollowing) "✓ Reminder Set" else "🔔 Notify Me",
                                        active = isFollowing,
                                        onClick = { onToggleFollowAlert(entry.id) },
                                        testTagName = "explore_follow_${entry.id}"
                                    )
                                }
                                ExploreCardLayoutMode.MOVIES -> {
                                    val runtime = entry.duration?.let { "$it min" }
                                        ?: if (entry.status.equals("NOT_YET_RELEASED", true)) "TBA" else null
                                    val line1 = listOfNotNull(
                                        entry.studio ?: "Feature",
                                        entry.seasonYear?.toString() ?: entry.releaseDateLabel,
                                        runtime
                                    ).joinToString(" • ")
                                    Text(
                                        text = line1,
                                        fontSize = 12.sp,
                                        color = colors.textSecondary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    ExploreSavePill(
                                        label = if (isBookmarked) "Saved" else "Save",
                                        active = isBookmarked,
                                        onClick = { onToggleBookmark(entry.id) },
                                        testTagName = "explore_bookmark_${entry.id}"
                                    )
                                }
                            }
                        }
                    }
                }
            }

            if (feedState.errorMessage != null) {
                item(key = "explore_feed_error") {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.error.copy(alpha = 0.10f),
                        border = BorderStroke(1.dp, colors.error.copy(alpha = 0.35f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = feedState.errorMessage,
                                fontSize = 12.sp,
                                color = colors.textPrimary,
                                modifier = Modifier.weight(1f)
                            )
                            TextButton(
                                onClick = onRetry,
                                modifier = Modifier.heightIn(min = 48.dp)
                            ) {
                                Text("Retry", color = colors.accentPrimary, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }

            item(key = "explore_feed_pagination_footer") {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    when {
                        feedState.isLoadingMore -> {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.padding(vertical = 10.dp)
                            ) {
                                CircularProgressIndicator(
                                    color = colors.accentPrimary,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(18.dp)
                                )
                                Text(
                                    text = "Loading more anime...",
                                    fontSize = 12.5.sp,
                                    color = colors.textSecondary
                                )
                            }
                        }
                        feedState.pageInfo.hasNextPage -> {
                            OutlinedButton(
                                onClick = onLoadMore,
                                border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.55f)),
                                shape = CircleShape,
                                modifier = Modifier
                                    .heightIn(min = 48.dp)
                                    .testTag("explore_load_more_button")
                            ) {
                                Text(
                                    text = "LOAD MORE ANIME",
                                    style = MicroUpperLabel.copy(fontSize = 10.5.sp, letterSpacing = 1.2.sp),
                                    color = colors.accentPrimary
                                )
                            }
                        }
                        else -> {
                            Text(
                                text = "Showing all ${entries.size} verified titles",
                                fontSize = 11.5.sp,
                                color = colors.textMuted,
                                modifier = Modifier.padding(vertical = 8.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ExploreSavePill(
    label: String,
    active: Boolean,
    onClick: () -> Unit,
    testTagName: String
) {
    val colors = AppTheme.colors
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .minimumInteractiveComponentSize()
            .clip(CircleShape)
            .pointerHoverIcon(PointerIcon.Hand)
            .clickable(onClick = onClick)
            .testTag(testTagName)
    ) {
        Surface(
            shape = CircleShape,
            color = if (active) colors.accentPrimary.copy(alpha = 0.18f) else colors.elevatedSurface.copy(alpha = 0.65f),
            border = BorderStroke(
                1.dp,
                if (active) colors.accentPrimary.copy(alpha = 0.50f) else colors.borderSubtle
            ),
            modifier = Modifier.heightIn(min = 34.dp)
        ) {
            Text(
                text = label,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (active) {
                    if (colors.isDark) colors.highlight else colors.accentPrimary
                } else {
                    colors.textSecondary
                },
                modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp)
            )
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

    LazyColumn(
        contentPadding = PaddingValues(start = AppSpacing.md, end = AppSpacing.md, top = 8.dp, bottom = 112.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "dub_header") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                ExploreSectionHeader(
                    title = "Dub Explorer",
                    subtitle = "Verified audio tracks & dub releases across Hindi, English & regional languages.",
                    meta = "${matching.size}",
                    isLoading = isLoading,
                    onRefresh = onRetry
                )
                AppSearchField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = "Filter dub database by title or language...",
                    modifier = Modifier.testTag("explore_dub_search")
                )
                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = colors.cardBackground,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text("DUB LANGUAGE", style = MicroUpperLabel, color = colors.textMuted)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            items(DubLanguage.entries) { lang ->
                                ExploreFilterPill(
                                    label = lang.label,
                                    selected = selectedLang == lang,
                                    onClick = { selectedLang = lang },
                                    testTagName = "dub_lang_${lang.id}"
                                )
                            }
                        }
                        HorizontalDivider(
                            color = colors.borderSubtle.copy(alpha = 0.7f),
                            modifier = Modifier.padding(vertical = 2.dp)
                        )
                        Text("RELEASE STATUS", style = MicroUpperLabel, color = colors.textMuted)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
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
                        HorizontalDivider(
                            color = colors.borderSubtle.copy(alpha = 0.7f),
                            modifier = Modifier.padding(vertical = 2.dp)
                        )
                        Text("YEAR", style = MicroUpperLabel, color = colors.textMuted)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            items(listOf<Int?>(null, 2026, 2027)) { yr ->
                                ExploreFilterPill(
                                    label = yr?.toString() ?: "All Years",
                                    selected = selectedYear == yr,
                                    onClick = { selectedYear = yr },
                                    testTagName = "dub_year_${yr ?: "all"}"
                                )
                            }
                        }
                    }
                }
                Surface(
                    shape = RoundedCornerShape(14.dp),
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
                                .minimumTouchPaddingClickable { runCatching { uriHandler.openUri("https://mydublist.com") } }
                        )
                        Text(
                            text = "Report issue",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                            color = colors.accentPrimary,
                            modifier = Modifier
                                .minimumTouchPaddingClickable { runCatching { uriHandler.openUri("https://github.com/Joelis57/MyDubList/issues/new/choose") } }
                        )
                    }
                }
            }
        }

        if (isLoading && dubs.isEmpty()) {
            item(key = "dub_loading") {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp)) {
                    ExploreLoadingState("Loading verified audio & dub database...")
                }
            }
        } else if (matching.isEmpty()) {
            item(key = "dub_empty") {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 28.dp), contentAlignment = Alignment.Center) {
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
            }
        } else {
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


private fun Modifier.minimumTouchPaddingClickable(onClick: () -> Unit): Modifier =
    this.minimumInteractiveComponentSize().clickable(onClick = onClick)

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
    communityReviews: List<CommunityReview> = emptyList(),
    isBookmarked: Boolean,
    isFollowingAlerts: Boolean,
    autoPlayTrailer: Boolean = false,
    onToggleBookmark: () -> Unit,
    onToggleFollowAlert: () -> Unit,
    onSelectRelatedAnime: (Int) -> Unit = {},
    onOpenFullProfile: (Int) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    val uriHandler = LocalUriHandler.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var synopsisExpanded by rememberSaveable(entry.id) { mutableStateOf(false) }

    val matchingRatings = remember(entry.id, communityReviews) {
        communityReviews
            .filter { it.animeId == entry.id && (it.rating ?: 0.0) > 0.0 }
            .mapNotNull { it.rating?.coerceIn(0.0, 10.0) }
    }
    val communityAvgFive = remember(matchingRatings) {
        if (matchingRatings.isEmpty()) null else matchingRatings.average() / 2.0
    }
    val heroImage = entry.bannerImage?.takeIf { ExploreDataService.isSafeExternalUrl(it) }
        ?: entry.coverImage.takeIf { ExploreDataService.isSafeExternalUrl(it) }
    val usingPosterBackdrop = entry.bannerImage.isNullOrBlank() || !ExploreDataService.isSafeExternalUrl(entry.bannerImage)
    val (statusLabel, statusTone) = animeStatusLabelAndTone(entry.status)
    val altTitles = remember(entry.title, entry.titleNative, entry.titleRomaji) {
        listOfNotNull(
            entry.titleNative?.takeIf { it.isNotBlank() && it != entry.title },
            entry.titleRomaji?.takeIf { it.isNotBlank() && it != entry.title && it != entry.titleNative }
        ).joinToString(" • ")
    }
    val metaSummary = remember(entry) {
        listOfNotNull(
            entry.format.replace('_', ' '),
            entry.season?.let {
                "${it.lowercase(Locale.US).replaceFirstChar { c -> c.uppercase() }} ${entry.seasonYear ?: ""}".trim()
            } ?: entry.seasonYear?.toString(),
            entry.episodes?.let { "$it Episodes" },
            entry.duration?.let { "${it}m" }
        ).joinToString(" • ")
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.backgroundSecondary
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 760.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // ── 1. Cinematic Top Backdrop & Poster Hero ──────────────────────
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(232.dp)
                    .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
                    .background(colors.elevatedSurface)
            ) {
                if (heroImage != null) {
                    val backdropModifier = if (usingPosterBackdrop && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        Modifier.fillMaxSize().blur(14.dp)
                    } else {
                        Modifier.fillMaxSize()
                    }
                    AsyncImage(
                        model = heroImage,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = backdropModifier
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Black.copy(alpha = 0.28f),
                                    Color.Black.copy(alpha = 0.65f),
                                    Color.Black.copy(alpha = 0.92f)
                                )
                            )
                        )
                )
                Row(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .padding(horizontal = AppSpacing.md, vertical = 14.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalAlignment = Alignment.Bottom
                ) {
                    AsyncImage(
                        model = entry.coverImage,
                        contentDescription = entry.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .width(98.dp)
                            .aspectRatio(0.70f)
                            .clip(RoundedCornerShape(14.dp))
                            .border(1.dp, Color.White.copy(alpha = 0.22f), RoundedCornerShape(14.dp))
                            .background(colors.elevatedSurface)
                    )
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            ExploreStatusPill(label = statusLabel, toneColor = statusTone)
                            ExploreStatusPill(
                                label = entry.releaseDateLabel,
                                toneColor = if (entry.releaseDateLabel == "Date TBA") colors.textMuted else colors.accentPrimary
                            )
                            if (entry.isConfirmedSequel) {
                                ExploreStatusPill(label = "Sequel", toneColor = colors.success)
                            }
                        }
                        Text(
                            text = entry.title,
                            fontFamily = CormorantSerifFamily,
                            fontSize = 23.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color.White,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            lineHeight = 26.sp
                        )
                        if (altTitles.isNotBlank()) {
                            Text(
                                text = altTitles,
                                fontSize = 11.5.sp,
                                color = Color.White.copy(alpha = 0.78f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        if (metaSummary.isNotBlank()) {
                            Text(
                                text = metaSummary,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = Color.White.copy(alpha = 0.86f),
                                maxLines = 2
                            )
                        }
                    }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = AppSpacing.md),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                // ── 2. Dual Scores (AniList + Real Community Rating) ──────────
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.cardBackground,
                        border = BorderStroke(1.dp, colors.borderSubtle),
                        modifier = Modifier.weight(1f)
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Text("ANILIST SCORE", style = MicroUpperLabel, color = colors.textMuted)
                            Text(
                                text = entry.averageScore?.let {
                                    "${String.format(Locale.US, "%.1f", it / 10.0)} / 10 ($it%)"
                                } ?: "Unrated",
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                                color = colors.accentPrimary
                            )
                        }
                    }
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.cardBackground,
                        border = BorderStroke(1.dp, colors.borderSubtle),
                        modifier = Modifier.weight(1f)
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Text("COMMUNITY RATING", style = MicroUpperLabel, color = colors.textMuted)
                            Text(
                                text = if (communityAvgFive != null) {
                                    "★ ${String.format(Locale.US, "%.1f", communityAvgFive)} / 5 (${matchingRatings.size})"
                                } else {
                                    "No community ratings yet"
                                },
                                fontSize = 13.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = colors.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                // ── 3. Watch Trailer Section (High Priority) ──────────────────
                ExploreDetailTrailerBlock(entry = entry, autoPlay = autoPlayTrailer)

                // ── 4. Synopsis with Read More / Show Less ────────────────────
                if (entry.synopsis.isNotBlank()) {
                    val isLong = entry.synopsis.length > 230
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.cardBackground,
                        border = BorderStroke(1.dp, colors.borderSubtle),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text("SYNOPSIS", style = MicroUpperLabel, color = colors.textMuted)
                            Text(
                                text = entry.synopsis,
                                fontSize = 13.sp,
                                color = colors.textSecondary,
                                lineHeight = 19.sp,
                                maxLines = if (synopsisExpanded || !isLong) Int.MAX_VALUE else 4,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (isLong) {
                                TextButton(
                                    onClick = { synopsisExpanded = !synopsisExpanded },
                                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 4.dp),
                                    modifier = Modifier
                                        .heightIn(min = 48.dp)
                                        .testTag("explore_detail_read_more")
                                ) {
                                    Text(
                                        text = if (synopsisExpanded) "Show Less ▲" else "Read More ▼",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = colors.accentPrimary
                                    )
                                }
                            }
                        }
                    }
                }

                // ── 5. Genres & Non-Spoiler Tags ──────────────────────────────
                if (entry.genres.isNotEmpty() || entry.tags.isNotEmpty()) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.cardBackground,
                        border = BorderStroke(1.dp, colors.borderSubtle),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text("GENRES & THEMES", style = MicroUpperLabel, color = colors.textMuted)
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                entry.genres.forEach { g ->
                                    ExploreStatusPill(label = g, toneColor = colors.accentPrimary)
                                }
                                entry.tags.forEach { tag ->
                                    ExploreStatusPill(label = tag, toneColor = colors.textSecondary)
                                }
                            }
                        }
                    }
                }

                // ── 6. Studio & Production ────────────────────────────────────
                val animStudios = entry.studios.ifEmpty { listOfNotNull(entry.studio) }
                ExploreDetailInfoBlock(
                    label = "STUDIO & PRODUCTION",
                    value = buildString {
                        if (animStudios.isNotEmpty()) append("Animation Studio: ${animStudios.joinToString(", ")}")
                        else append("Studio not yet announced")
                        if (entry.producers.isNotEmpty()) append("\nProducers: ${entry.producers.joinToString(", ")}")
                        if (!entry.countryOfOrigin.isNullOrBlank()) append("\nOrigin: ${entry.countryOfOrigin}")
                    }
                )

                // ── 7. Confirmed Audio Languages ──────────────────────────────
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.cardBackground,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text("CONFIRMED AUDIO LANGUAGES", style = MicroUpperLabel, color = colors.textMuted)
                        if (entry.confirmedAudioLanguages.isNotEmpty()) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                entry.confirmedAudioLanguages.forEach { lang ->
                                    ExploreStatusPill(label = lang, toneColor = colors.success)
                                }
                            }
                        } else {
                            Text(
                                text = "Audio languages not yet confirmed",
                                fontSize = 12.5.sp,
                                color = colors.textMuted
                            )
                        }
                    }
                }

                // ── 8. Streaming Platforms & Subtitles ────────────────────────
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.cardBackground,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text("STREAMING PLATFORMS & SUBTITLES", style = MicroUpperLabel, color = colors.textMuted)
                        if (entry.streamingLinks.isNotEmpty()) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                entry.streamingLinks.forEach { link ->
                                    val label = buildString {
                                        append(link.site)
                                        if (!link.language.isNullOrBlank()) append(" (${link.language})")
                                    }
                                    Surface(
                                        shape = CircleShape,
                                        color = colors.accentPrimary.copy(alpha = 0.14f),
                                        border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.45f)),
                                        modifier = Modifier
                                            .heightIn(min = 48.dp)
                                            .clip(CircleShape)
                                            .clickable {
                                                if (ExploreDataService.isSafeExternalUrl(link.url)) {
                                                    runCatching { uriHandler.openUri(link.url) }
                                                }
                                            }
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)
                                        ) {
                                            Text(
                                                text = label,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = colors.accentPrimary
                                            )
                                            Icon(
                                                imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                                contentDescription = "Open ${link.site}",
                                                tint = colors.accentPrimary,
                                                modifier = Modifier.size(14.dp)
                                            )
                                        }
                                    }
                                }
                            }
                            if (entry.confirmedSubtitleLanguages.isNotEmpty()) {
                                Text(
                                    text = "Verified regions/subtitles: ${entry.confirmedSubtitleLanguages.joinToString(", ")}",
                                    fontSize = 11.5.sp,
                                    color = colors.textSecondary
                                )
                            }
                        } else {
                            Text(
                                text = "No confirmed streaming platform listed yet",
                                fontSize = 12.5.sp,
                                color = colors.textMuted
                            )
                        }
                    }
                }

                // ── 9. Related Seasons, Prequels & Sequels (Interactive) ───────
                if (entry.relatedMedia.isNotEmpty()) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.cardBackground,
                        border = BorderStroke(1.dp, colors.borderSubtle),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text("RELATED SEASONS, PREQUELS & SEQUELS", style = MicroUpperLabel, color = colors.textMuted)
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                entry.relatedMedia.forEach { rel ->
                                    Surface(
                                        shape = RoundedCornerShape(12.dp),
                                        color = colors.elevatedSurface,
                                        border = BorderStroke(1.dp, colors.borderSubtle),
                                        modifier = Modifier
                                            .heightIn(min = 48.dp)
                                            .clip(RoundedCornerShape(12.dp))
                                            .clickable { onSelectRelatedAnime(rel.id) }
                                    ) {
                                        Column(
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                                            verticalArrangement = Arrangement.spacedBy(2.dp)
                                        ) {
                                            Text(
                                                text = buildString {
                                                    append(rel.relationType.replace('_', ' '))
                                                    if (rel.year != null) append(" • ${rel.year}")
                                                },
                                                fontSize = 9.5.sp,
                                                fontWeight = FontWeight.Bold,
                                                color = colors.accentPrimary
                                            )
                                            Text(
                                                text = rel.title,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = colors.textPrimary,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.widthIn(max = 220.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // ── 10. Actions: Bookmark, Follow, Profile, Official Source ───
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
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accentPrimary,
                        contentColor = colors.onAccentPrimary
                    ),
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
                        Text("Official Source (${entry.officialSourceName})", fontSize = 12.sp)
                        Spacer(Modifier.width(6.dp))
                        Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun ExploreDetailTrailerBlock(
    entry: ExploreAnimeEntry,
    autoPlay: Boolean = false
) {
    val colors = AppTheme.colors
    val context = LocalContext.current
    val safeVideoId = entry.trailerId?.trim().takeIf { ExploreDataService.isValidYouTubeTrailerId(it) }

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.cardBackground,
        border = BorderStroke(1.dp, colors.borderSubtle),
        modifier = Modifier
            .fillMaxWidth()
            .testTag("explore_detail_trailer_section")
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "WATCH OFFICIAL TRAILER",
                    style = MicroUpperLabel.copy(letterSpacing = 1.4.sp),
                    color = colors.accentPrimary
                )
                if (safeVideoId != null) {
                    Text(
                        text = "YouTube ↗",
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textSecondary,
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .clip(RoundedCornerShape(6.dp))
                            .clickable {
                                val watchUri = Uri.parse("https://www.youtube.com/watch?v=$safeVideoId")
                                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, watchUri)) }
                            }
                            .padding(horizontal = 6.dp, vertical = 4.dp)
                    )
                }
            }

            if (safeVideoId == null) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.elevatedSurface.copy(alpha = 0.65f),
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("explore_detail_trailer_unavailable")
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 20.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Filled.SmartDisplay,
                            contentDescription = "No trailer available",
                            tint = colors.textMuted,
                            modifier = Modifier.size(28.dp)
                        )
                        Text(
                            text = "No official trailer available",
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textPrimary,
                            textAlign = TextAlign.Center
                        )
                        Text(
                            text = "AniList has not published a verified YouTube trailer for this title yet.",
                            fontSize = 12.sp,
                            color = colors.textMuted,
                            textAlign = TextAlign.Center
                        )
                    }
                }
            } else {
                val fallbackThumbUrl = "https://i.ytimg.com/vi/$safeVideoId/hqdefault.jpg"
                val primaryThumbUrl = entry.trailerThumbnail?.trim()
                    ?.takeIf { ExploreDataService.isSafeExternalUrl(it) }
                    ?: fallbackThumbUrl
                var isPlaying by rememberSaveable(entry.id, safeVideoId, autoPlay) { mutableStateOf(autoPlay) }
                var embedFailed by rememberSaveable(entry.id, safeVideoId) { mutableStateOf(false) }
                var thumbStage by rememberSaveable(entry.id, safeVideoId) { mutableIntStateOf(0) }

                val activeThumb = when (thumbStage) {
                    0 -> primaryThumbUrl
                    1 -> if (fallbackThumbUrl != primaryThumbUrl) fallbackThumbUrl else null
                    else -> null
                }

                when {
                    embedFailed -> {
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = colors.elevatedSurface.copy(alpha = 0.72f),
                            border = BorderStroke(1.dp, colors.borderSubtle),
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(16f / 9f)
                                .testTag("explore_detail_trailer_embed_fallback")
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
                                modifier = Modifier.fillMaxSize().padding(16.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.ErrorOutline,
                                    contentDescription = "Trailer unavailable",
                                    tint = colors.accentPrimary,
                                    modifier = Modifier.size(28.dp)
                                )
                                Text(
                                    text = "This trailer is unavailable or embedding is disabled.",
                                    fontSize = 12.5.sp,
                                    color = colors.textSecondary,
                                    textAlign = TextAlign.Center
                                )
                                AppSecondaryButton(
                                    text = "Watch on YouTube",
                                    onClick = {
                                        val watchUri = Uri.parse("https://www.youtube.com/watch?v=$safeVideoId")
                                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, watchUri)) }
                                    }
                                )
                            }
                        }
                    }
                    isPlaying -> {
                        YouTubeLazyTrailerPlayer(
                            videoId = safeVideoId,
                            onRenderError = { embedFailed = true },
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(16f / 9f)
                                .clip(RoundedCornerShape(14.dp))
                                .border(1.dp, colors.borderSubtle, RoundedCornerShape(14.dp))
                                .testTag("explore_detail_youtube_player")
                        )
                    }
                    else -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(16f / 9f)
                                .clip(RoundedCornerShape(14.dp))
                                .border(1.dp, colors.borderSubtle, RoundedCornerShape(14.dp))
                                .background(
                                    Brush.radialGradient(
                                        colors = listOf(colors.elevatedSurface, colors.cardBackground)
                                    )
                                )
                                .pointerHoverIcon(PointerIcon.Hand)
                                .clickable { isPlaying = true }
                                .testTag("explore_detail_play_trailer"),
                            contentAlignment = Alignment.Center
                        ) {
                            if (activeThumb != null) {
                                AsyncImage(
                                    model = activeThumb,
                                    contentDescription = "${entry.title} Official Trailer thumbnail",
                                    contentScale = ContentScale.Crop,
                                    onError = {
                                        thumbStage = if (thumbStage == 0 && fallbackThumbUrl != primaryThumbUrl) 1 else 2
                                    },
                                    modifier = Modifier.fillMaxSize()
                                )
                            }
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .background(
                                        Brush.verticalGradient(
                                            colors = listOf(
                                                Color.Black.copy(alpha = 0.14f),
                                                Color.Black.copy(alpha = 0.52f)
                                            )
                                        )
                                    )
                            )
                            Surface(
                                shape = CircleShape,
                                color = colors.accentPrimary,
                                shadowElevation = 8.dp,
                                modifier = Modifier.size(58.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = Icons.Filled.PlayArrow,
                                        contentDescription = "Play Official Trailer",
                                        tint = colors.onAccentPrimary,
                                        modifier = Modifier.size(32.dp)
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

@Composable
private fun ExploreDetailInfoBlock(label: String, value: String) {
    val colors = AppTheme.colors
    Surface(
        shape = RoundedCornerShape(14.dp),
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
private fun ExploreSectionHeader(
    title: String,
    meta: String,
    subtitle: String? = null,
    isLoading: Boolean = false,
    onRefresh: (() -> Unit)? = null
) {
    val colors = AppTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 4.dp, bottom = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Bottom
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                fontFamily = CormorantSerifFamily,
                fontSize = 31.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.textPrimary,
                lineHeight = 32.sp
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    fontSize = 12.5.sp,
                    color = colors.textSecondary,
                    lineHeight = 17.sp,
                    modifier = Modifier.padding(top = 2.dp)
                )
            }
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Surface(
                shape = CircleShape,
                color = colors.accentPrimary.copy(alpha = 0.14f),
                border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.35f))
            ) {
                Text(
                    text = meta,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (colors.isDark) colors.highlight else colors.accentPrimary,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                )
            }
            if (onRefresh != null) {
                IconButton(
                    onClick = onRefresh,
                    enabled = !isLoading,
                    modifier = Modifier.testTag("explore_refresh_button")
                ) {
                    if (isLoading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = colors.accentPrimary
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Filled.Refresh,
                            contentDescription = "Refresh section",
                            tint = colors.accentPrimary,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }
        }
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
