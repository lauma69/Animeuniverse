package com.example.ui.widgets

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.zIndex
import com.example.R
import com.example.model.BuiltInAvatarFrame
import com.example.model.BuiltInCommentDecoration
import com.example.model.CUSTOMIZATION_UNLOCK_XP
import com.example.ui.theme.AppTheme

@DrawableRes
fun BuiltInCommentDecoration.drawableRes(): Int = when (this) {
    BuiltInCommentDecoration.ARLECCHINO -> R.drawable.comment_dec_arlecchino
    BuiltInCommentDecoration.FURINA -> R.drawable.comment_dec_furina
    BuiltInCommentDecoration.FLINS -> R.drawable.comment_dec_flins
    BuiltInCommentDecoration.LINNEA -> R.drawable.comment_dec_linnea
    BuiltInCommentDecoration.CITLALI -> R.drawable.comment_dec_citlali
    BuiltInCommentDecoration.LAUMA -> R.drawable.comment_dec_lauma
    BuiltInCommentDecoration.TURBO_SPARK -> R.drawable.comment_dec_turbo_spark
    BuiltInCommentDecoration.TIGHNARI -> R.drawable.comment_dec_tighnari
    BuiltInCommentDecoration.AINO -> R.drawable.comment_dec_aino
    BuiltInCommentDecoration.BOOTHILL -> R.drawable.comment_dec_boothill
    BuiltInCommentDecoration.ASTRAL_ORBIT -> R.drawable.comment_dec_astral_orbit
    BuiltInCommentDecoration.SOLAR_GRIMOIRE -> R.drawable.comment_dec_solar_grimoire
    BuiltInCommentDecoration.CLOCKWORK_CREST -> R.drawable.comment_dec_clockwork_crest
    BuiltInCommentDecoration.CRIMSON_COMPASS -> R.drawable.comment_dec_crimson_compass
}

/**
 * Resolves automatic viewer-based horizontal mirroring.
 * - Author viewing their own message (authorUserId == viewerUserId): original artwork on RIGHT (scaleX = 1f)
 * - Another user viewing the message (authorUserId != viewerUserId): horizontally mirrored artwork on LEFT (scaleX = -1f)
 */
fun isAuthorViewingOwnDecoration(authorUserId: String?, viewerUserId: String?): Boolean {
    val a = authorUserId?.trim().orEmpty()
    val v = viewerUserId?.trim().orEmpty()
    return a.isNotEmpty() && v.isNotEmpty() && a == v
}

/**
 * Reusable HoYoLAB-inspired Comment Decoration & Synchronized Comment Cloud wrapper for message bubbles.
 * Applies horizontal mirroring (`scaleX = -1f`) EXCLUSIVELY to the transparent character artwork
 * layer — NEVER to the bubble container, text, username, avatar, timestamp, or interactive controls.
 * Automatically derives the comment cloud background, border, highlight, and WCAG contrast-safe colors
 * from the decoration's canonical configuration while supporting Full, Minimal, and Classic display modes.
 */
@Composable
fun DecoratedMessageBubble(
    decorationId: String?,
    authorUserId: String?,
    viewerUserId: String?,
    bubbleShape: Shape,
    bubbleColor: Color,
    defaultBorder: BorderStroke?,
    displayMode: com.example.model.CommentDecorationDisplayMode = com.example.model.CommentDecorationDisplayMode.FULL,
    modifier: Modifier = Modifier,
    bubbleModifier: Modifier = Modifier,
    content: @Composable () -> Unit
) {
    val decoration = BuiltInCommentDecoration.fromId(decorationId)
    if (decoration == null || displayMode == com.example.model.CommentDecorationDisplayMode.CLASSIC) {
        Surface(
            shape = bubbleShape,
            color = bubbleColor,
            border = defaultBorder,
            modifier = modifier.then(bubbleModifier)
        ) {
            content()
        }
        return
    }

    val palette = remember(decoration.id) { decoration.deriveCloudPalette() }
    val isAuthorViewing = isAuthorViewingOwnDecoration(authorUserId, viewerUserId)
    val shouldMirror = !isAuthorViewing
    val artworkAlignment = if (isAuthorViewing) Alignment.TopEnd else Alignment.TopStart
    val isMinimal = displayMode == com.example.model.CommentDecorationDisplayMode.MINIMAL

    Box(
        modifier = modifier
            .padding(top = if (isMinimal) 10.dp else 24.dp)
            .testTag("decorated_bubble_${decoration.id}_${if (shouldMirror) "mirrored" else "original"}")
    ) {
        // Synchronized comment cloud sits underneath the decorative rim without ever being flipped
        Surface(
            shape = bubbleShape,
            color = Color.Transparent,
            border = BorderStroke(1.5.dp, palette.border),
            modifier = bubbleModifier
                .widthIn(min = if (isMinimal) 144.dp else 172.dp)
                .padding(top = if (isMinimal) 2.dp else 4.dp)
        ) {
            Box(
                modifier = Modifier
                    .background(
                        Brush.linearGradient(
                            colors = listOf(palette.bgStart, palette.bgEnd)
                        )
                    )
                    .padding(top = if (isMinimal) 4.dp else 6.dp)
            ) {
                content()
            }
        }

        if (isMinimal) {
            // Minimal mode: compact character crest badge with synchronized cloud palette
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = palette.bgStart,
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .align(artworkAlignment)
                    .offset(x = if (isAuthorViewing) (-8).dp else 8.dp, y = (-8).dp)
                    .zIndex(2f)
            ) {
                Row(
                    modifier = Modifier.padding(start = 5.dp, end = 8.dp, top = 2.dp, bottom = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Image(
                        painter = painterResource(id = decoration.drawableRes()),
                        contentDescription = null,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .height(16.dp)
                            .widthIn(max = 38.dp)
                            .graphicsLayer {
                                scaleX = if (shouldMirror) -1f else 1f
                            }
                    )
                    Text(
                        text = decoration.displayName,
                        style = MaterialTheme.typography.labelSmall.copy(
                            fontSize = 9.sp,
                            fontWeight = FontWeight.ExtraBold
                        ),
                        color = palette.accentTextColor,
                        maxLines = 1
                    )
                }
            }
        } else {
            // Full mode: transparent illustrated character artwork perched on top edge (ONLY artwork flips!)
            Image(
                painter = painterResource(id = decoration.drawableRes()),
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .align(artworkAlignment)
                    .offset(x = if (isAuthorViewing) 4.dp else (-4).dp, y = (-24).dp)
                    .height(44.dp)
                    .widthIn(max = 216.dp)
                    .zIndex(2f)
                    .graphicsLayer {
                        scaleX = if (shouldMirror) -1f else 1f
                    }
            )
        }
    }
}

/**
 * Compact decoration strip for quoted reply previews, preserving original author's decoration
 * and viewer-relative mirroring without inflating vertical height.
 */
@Composable
fun CompactReplyDecorationStrip(
    decorationId: String?,
    authorUserId: String?,
    viewerUserId: String?,
    displayMode: com.example.model.CommentDecorationDisplayMode = com.example.model.CommentDecorationDisplayMode.FULL,
    modifier: Modifier = Modifier
) {
    if (displayMode == com.example.model.CommentDecorationDisplayMode.CLASSIC) return
    val decoration = BuiltInCommentDecoration.fromId(decorationId) ?: return
    val isAuthorViewing = isAuthorViewingOwnDecoration(authorUserId, viewerUserId)
    val shouldMirror = !isAuthorViewing
    val isMinimal = displayMode == com.example.model.CommentDecorationDisplayMode.MINIMAL
    Image(
        painter = painterResource(id = decoration.drawableRes()),
        contentDescription = null,
        contentScale = ContentScale.Fit,
        modifier = modifier
            .height(if (isMinimal) 16.dp else 22.dp)
            .widthIn(max = if (isMinimal) 44.dp else 64.dp)
            .graphicsLayer {
                scaleX = if (shouldMirror) -1f else 1f
            }
    )
}

@Composable
fun CommentDecorationsTriggerButton(
    equippedDecorationId: String?,
    userXp: Int,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val activeDec = BuiltInCommentDecoration.fromId(equippedDecorationId)
    val previewDec = activeDec ?: BuiltInCommentDecoration.ARLECCHINO
    val unlocked = userXp >= CUSTOMIZATION_UNLOCK_XP

    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(22.dp),
        color = colors.cardBackground,
        border = BorderStroke(
            width = 1.dp,
            color = if (unlocked) colors.accentPrimary.copy(alpha = 0.55f) else colors.borderSubtle
        ),
        modifier = modifier
            .fillMaxWidth()
            .testTag("comment_decorations_trigger_btn")
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(
                    Brush.horizontalGradient(
                        listOf(
                            colors.accentPrimary.copy(alpha = 0.14f),
                            colors.cardBackground
                        )
                    )
                )
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .width(66.dp)
                    .height(42.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.elevatedSurface)
                    .border(1.dp, colors.borderSubtle, RoundedCornerShape(12.dp))
                    .padding(4.dp),
                contentAlignment = Alignment.Center
            ) {
                Image(
                    painter = painterResource(id = previewDec.drawableRes()),
                    contentDescription = previewDec.displayName,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize()
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "CHAT & COMMENTS",
                    style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 1.6.sp),
                    fontWeight = FontWeight.Bold,
                    color = colors.accentPrimary
                )
                Text(
                    text = "Comment Decorations",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary
                )
                Text(
                    text = if (activeDec != null) {
                        "Equipped: ${activeDec.displayName}"
                    } else {
                        "${BuiltInCommentDecoration.entries.size} Illustrated Character Decorations"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.14f) else colors.accentPrimary.copy(alpha = 0.14f),
                border = BorderStroke(
                    1.dp,
                    if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.45f) else colors.accentPrimary.copy(alpha = 0.42f)
                )
            ) {
                Text(
                    text = if (unlocked) "UNLOCKED" else "$userXp / $CUSTOMIZATION_UNLOCK_XP XP",
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                    fontWeight = FontWeight.ExtraBold,
                    color = if (unlocked) Color(0xFF4ADE80) else colors.accentPrimary,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                )
            }
            Icon(
                imageVector = Icons.Filled.ChevronRight,
                contentDescription = "Open Comment Decorations",
                tint = colors.accentPrimary
            )
        }
    }
}

@Composable
fun CommentDecorationsDialog(
    avatarKey: String,
    avatarUrl: String?,
    username: String,
    currentUserId: String?,
    equippedDecorationId: String?,
    userXp: Int,
    displayMode: com.example.model.CommentDecorationDisplayMode = com.example.model.CommentDecorationDisplayMode.FULL,
    onChangeDisplayMode: (com.example.model.CommentDecorationDisplayMode) -> Unit = {},
    onSelectDecoration: (String?) -> Unit,
    onLockedAttempt: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    val unlocked = userXp >= CUSTOMIZATION_UNLOCK_XP
    val activeDecId = BuiltInCommentDecoration.normalizeId(equippedDecorationId)

    var previewDecId by remember(equippedDecorationId) {
        mutableStateOf<String?>(activeDecId ?: BuiltInCommentDecoration.ARLECCHINO.id)
    }
    val previewDec = BuiltInCommentDecoration.fromId(previewDecId)
    val previewPalette = remember(previewDec?.id, displayMode) {
        if (displayMode == com.example.model.CommentDecorationDisplayMode.CLASSIC) null else previewDec?.deriveCloudPalette()
    }
    val isPreviewEquipped = previewDecId == activeDecId
    val previewAuthorId = currentUserId?.takeIf { it.isNotBlank() } ?: "preview_author_self"

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            shape = RoundedCornerShape(26.dp),
            color = colors.cardBackground,
            border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.42f)),
            modifier = Modifier
                .fillMaxWidth(0.95f)
                .heightIn(max = 720.dp)
                .testTag("comment_decorations_dialog")
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Comment Decorations",
                            style = MaterialTheme.typography.headlineSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textPrimary
                        )
                    }
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.14f) else colors.accentPrimary.copy(alpha = 0.14f),
                        border = BorderStroke(
                            1.dp,
                            if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.45f) else colors.accentPrimary.copy(alpha = 0.42f)
                        )
                    ) {
                        Text(
                            text = if (unlocked) "UNLOCKED" else "$userXp / $CUSTOMIZATION_UNLOCK_XP XP",
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                            fontWeight = FontWeight.ExtraBold,
                            color = if (unlocked) Color(0xFF4ADE80) else colors.accentPrimary,
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                        )
                    }
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.testTag("close_comment_decorations_btn")
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Close,
                            contentDescription = "Close",
                            tint = colors.textSecondary
                        )
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))

                // Rigid Dual-Side Preview (fixed at top, never scrolls away)
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = colors.elevatedSurface,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        // Display Mode Selector: Full / Minimal / Classic
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(colors.cardBackground)
                                .border(1.dp, colors.borderSubtle, RoundedCornerShape(12.dp))
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = "CLOUD STYLE",
                                style = MaterialTheme.typography.labelSmall.copy(
                                    fontSize = 10.sp,
                                    letterSpacing = 0.8.sp,
                                    fontWeight = FontWeight.ExtraBold
                                ),
                                color = colors.textSecondary
                            )
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                com.example.model.CommentDecorationDisplayMode.entries.forEach { mode ->
                                    val isSelected = displayMode == mode
                                    Surface(
                                        onClick = { onChangeDisplayMode(mode) },
                                        shape = RoundedCornerShape(999.dp),
                                        color = if (isSelected) colors.accentPrimary else colors.elevatedSurface,
                                        border = BorderStroke(
                                            1.dp,
                                            if (isSelected) colors.accentPrimary else colors.borderSubtle
                                        ),
                                        modifier = Modifier.testTag("comment_dec_mode_${mode.storageValue.lowercase()}")
                                    ) {
                                        Text(
                                            text = mode.label,
                                            style = MaterialTheme.typography.labelSmall.copy(
                                                fontSize = 10.5.sp,
                                                fontWeight = FontWeight.Bold
                                            ),
                                            color = if (isSelected) colors.onAccentPrimary else colors.textSecondary,
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                                        )
                                    }
                                }
                            }
                        }

                        // Right side preview
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 82.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(colors.cardBackground)
                                .border(1.dp, colors.borderSubtle, RoundedCornerShape(14.dp))
                                .padding(10.dp),
                            horizontalAlignment = Alignment.End,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Row(
                                verticalAlignment = Alignment.Bottom,
                                horizontalArrangement = Arrangement.End
                            ) {
                                DecoratedMessageBubble(
                                    decorationId = previewDecId,
                                    authorUserId = previewAuthorId,
                                    viewerUserId = previewAuthorId,
                                    bubbleShape = RoundedCornerShape(16.dp, 16.dp, 4.dp, 16.dp),
                                    bubbleColor = colors.accentPrimary.copy(alpha = 0.14f),
                                    defaultBorder = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.42f)),
                                    displayMode = displayMode
                                ) {
                                    Text(
                                        text = "That finale animation was unreal!",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = previewPalette?.textColor ?: colors.textPrimary,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                                    )
                                }
                                Spacer(modifier = Modifier.width(6.dp))
                                MemberAvatar(
                                    avatarKey = avatarKey,
                                    avatarUrl = avatarUrl,
                                    username = username,
                                    size = 28.dp
                                )
                            }
                        }

                        // Left side preview (mirrored artwork)
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 82.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(colors.cardBackground)
                                .border(1.dp, colors.borderSubtle, RoundedCornerShape(14.dp))
                                .padding(10.dp),
                            horizontalAlignment = Alignment.Start,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Row(
                                verticalAlignment = Alignment.Bottom,
                                horizontalArrangement = Arrangement.Start
                            ) {
                                MemberAvatar(
                                    avatarKey = avatarKey,
                                    avatarUrl = avatarUrl,
                                    username = username,
                                    size = 28.dp
                                )
                                Spacer(modifier = Modifier.width(6.dp))
                                DecoratedMessageBubble(
                                    decorationId = previewDecId,
                                    authorUserId = previewAuthorId,
                                    viewerUserId = "preview_other_viewer",
                                    bubbleShape = RoundedCornerShape(16.dp, 16.dp, 16.dp, 4.dp),
                                    bubbleColor = colors.elevatedSurface,
                                    defaultBorder = BorderStroke(1.dp, colors.borderSubtle),
                                    displayMode = displayMode
                                ) {
                                    Text(
                                        text = "That finale animation was unreal!",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = previewPalette?.textColor ?: colors.textPrimary,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                                    )
                                }
                            }
                        }

                        // Equip / Remove controls
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            if (activeDecId != null) {
                                OutlinedButton(
                                    onClick = {
                                        previewDecId = null
                                        onSelectDecoration(null)
                                    },
                                    shape = RoundedCornerShape(14.dp),
                                    modifier = Modifier.testTag("remove_comment_decoration_btn")
                                ) {
                                    Text("Remove")
                                }
                            }
                            Button(
                                onClick = {
                                    if (previewDecId != null && !unlocked) {
                                        onLockedAttempt()
                                    } else {
                                        onSelectDecoration(previewDecId)
                                    }
                                },
                                enabled = !isPreviewEquipped,
                                shape = RoundedCornerShape(14.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = colors.accentPrimary,
                                    contentColor = colors.onAccentPrimary
                                ),
                                modifier = Modifier
                                    .weight(1f)
                                    .testTag("equip_comment_decoration_btn")
                            ) {
                                Text(
                                    text = when {
                                        isPreviewEquipped -> "Equipped"
                                        previewDecId == null -> "Use None"
                                        unlocked -> "Equip"
                                        else -> "$CUSTOMIZATION_UNLOCK_XP XP"
                                    },
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))

                LazyVerticalGrid(
                    columns = GridCells.Fixed(2),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f, fill = false)
                ) {
                    // None (Undecorated) option
                    item {
                        val isPreviewing = previewDecId == null
                        val isEquipped = activeDecId == null
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = if (isEquipped) colors.accentPrimary.copy(alpha = 0.14f) else colors.elevatedSurface,
                            border = BorderStroke(
                                width = if (isPreviewing) 2.dp else 1.dp,
                                color = if (isPreviewing) colors.accentPrimary else colors.borderSubtle
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .clickable { previewDecId = null }
                                .testTag("comment_dec_tile_none")
                        ) {
                            Column(
                                modifier = Modifier.padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(52.dp)
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(colors.cardBackground)
                                        .border(1.dp, colors.borderSubtle, RoundedCornerShape(10.dp)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = "Clean Bubble",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.textMuted
                                    )
                                }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = "None",
                                            style = MaterialTheme.typography.labelMedium,
                                            fontWeight = FontWeight.Bold,
                                            color = colors.textPrimary,
                                            maxLines = 1
                                        )
                                        Text(
                                            text = "Undecorated",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.textSecondary,
                                            maxLines = 1
                                        )
                                    }
                                    if (isEquipped) {
                                        Icon(
                                            imageVector = Icons.Filled.Check,
                                            contentDescription = "Equipped",
                                            tint = Color(0xFF4ADE80),
                                            modifier = Modifier.size(18.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // All 14 illustrated Comment Decorations
                    items(BuiltInCommentDecoration.entries, key = { it.id }) { dec ->
                        val isPreviewing = previewDecId == dec.id
                        val isEquipped = activeDecId == dec.id
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = if (isEquipped) colors.accentPrimary.copy(alpha = 0.14f) else colors.elevatedSurface,
                            border = BorderStroke(
                                width = if (isPreviewing) 2.dp else 1.dp,
                                color = if (isPreviewing) dec.accentColor else colors.borderSubtle
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .alpha(if (unlocked) 1f else 0.86f)
                                .clip(RoundedCornerShape(16.dp))
                                .clickable { previewDecId = dec.id }
                                .testTag("comment_dec_tile_${dec.id}")
                        ) {
                            Column(
                                modifier = Modifier.padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(52.dp)
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(colors.cardBackground)
                                        .border(1.dp, colors.borderSubtle, RoundedCornerShape(10.dp))
                                        .padding(4.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Image(
                                        painter = painterResource(id = dec.drawableRes()),
                                        contentDescription = dec.displayName,
                                        contentScale = ContentScale.Fit,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                    if (!unlocked) {
                                        Box(
                                            modifier = Modifier
                                                .align(Alignment.TopEnd)
                                                .size(20.dp)
                                                .clip(CircleShape)
                                                .background(Color(0xD90E1018)),
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Icon(
                                                imageVector = Icons.Filled.Lock,
                                                contentDescription = "Locked",
                                                tint = colors.accentPrimary,
                                                modifier = Modifier.size(12.dp)
                                            )
                                        }
                                    }
                                }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = dec.displayName,
                                            style = MaterialTheme.typography.labelMedium,
                                            fontWeight = FontWeight.Bold,
                                            color = colors.textPrimary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = dec.subtitle,
                                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                                            color = colors.textSecondary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    if (isEquipped) {
                                        Icon(
                                            imageVector = Icons.Filled.Check,
                                            contentDescription = "Equipped",
                                            tint = Color(0xFF4ADE80),
                                            modifier = Modifier.size(18.dp)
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

@Composable
fun CustomProfileTriggerButton(
    currentAvatarKey: String,
    username: String,
    activeFrame: BuiltInAvatarFrame?,
    equippedDecorationId: String?,
    userXp: Int,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val activeDec = BuiltInCommentDecoration.fromId(equippedDecorationId)
    val previewDec = activeDec ?: BuiltInCommentDecoration.ARLECCHINO
    val unlocked = userXp >= CUSTOMIZATION_UNLOCK_XP
    val summaryParts = buildList {
        if (activeFrame != null) add(activeFrame.displayName)
        if (activeDec != null) add(activeDec.displayName)
    }
    val subText = if (summaryParts.isNotEmpty()) {
        summaryParts.joinToString(" • ")
    } else {
        "Avatar Frames & Comment Decorations"
    }

    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(24.dp),
        color = colors.cardBackground,
        border = BorderStroke(
            width = 1.dp,
            color = if (unlocked) colors.accentPrimary.copy(alpha = 0.55f) else colors.borderSubtle
        ),
        modifier = modifier
            .fillMaxWidth()
            .testTag("custom_profile_trigger_btn")
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(
                    Brush.horizontalGradient(
                        listOf(
                            colors.accentPrimary.copy(alpha = 0.14f),
                            colors.cardBackground
                        )
                    )
                )
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                MemberAvatar(
                    avatarKey = currentAvatarKey,
                    avatarUrl = null,
                    username = username,
                    size = 40.dp
                )
                Box(
                    modifier = Modifier
                        .width(50.dp)
                        .height(34.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.elevatedSurface)
                        .border(1.dp, colors.borderSubtle, RoundedCornerShape(10.dp))
                        .padding(3.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Image(
                        painter = painterResource(id = previewDec.drawableRes()),
                        contentDescription = previewDec.displayName,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Custom Profile",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary
                )
                Text(
                    text = subText,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.14f) else colors.accentPrimary.copy(alpha = 0.14f),
                border = BorderStroke(
                    1.dp,
                    if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.45f) else colors.accentPrimary.copy(alpha = 0.42f)
                )
            ) {
                Text(
                    text = if (unlocked) "UNLOCKED" else "$userXp / $CUSTOMIZATION_UNLOCK_XP XP",
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                    fontWeight = FontWeight.ExtraBold,
                    color = if (unlocked) Color(0xFF4ADE80) else colors.accentPrimary,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                )
            }
            Icon(
                imageVector = Icons.Filled.ChevronRight,
                contentDescription = "Open Custom Profile",
                tint = colors.accentPrimary
            )
        }
    }
}

@Composable
fun CustomProfileDialog(
    currentAvatarKey: String,
    username: String,
    activeFrame: BuiltInAvatarFrame?,
    equippedDecorationId: String?,
    userXp: Int,
    onOpenAvatarFrames: () -> Unit,
    onOpenCommentDecorations: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    val unlocked = userXp >= CUSTOMIZATION_UNLOCK_XP
    val progressFraction = (userXp.toFloat() / CUSTOMIZATION_UNLOCK_XP.toFloat()).coerceIn(0f, 1f)
    val activeDec = BuiltInCommentDecoration.fromId(equippedDecorationId)
    val previewDec = activeDec ?: BuiltInCommentDecoration.ARLECCHINO

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            shape = RoundedCornerShape(26.dp),
            color = colors.cardBackground,
            border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.42f)),
            modifier = Modifier
                .fillMaxWidth(0.92f)
                .widthIn(max = 460.dp)
                .testTag("custom_profile_dialog")
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Custom Profile",
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                        modifier = Modifier.weight(1f)
                    )
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.14f) else colors.accentPrimary.copy(alpha = 0.14f),
                        border = BorderStroke(
                            1.dp,
                            if (unlocked) Color(0xFF4ADE80).copy(alpha = 0.45f) else colors.accentPrimary.copy(alpha = 0.42f)
                        )
                    ) {
                        Text(
                            text = if (unlocked) "UNLOCKED" else "$userXp / $CUSTOMIZATION_UNLOCK_XP XP",
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                            fontWeight = FontWeight.ExtraBold,
                            color = if (unlocked) Color(0xFF4ADE80) else colors.accentPrimary,
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                        )
                    }
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.testTag("close_custom_profile_btn")
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Close,
                            contentDescription = "Close",
                            tint = colors.textSecondary
                        )
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(6.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(colors.elevatedSurface)
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(progressFraction)
                            .clip(RoundedCornerShape(999.dp))
                            .background(
                                Brush.horizontalGradient(listOf(colors.accentPrimary, colors.highlight))
                            )
                    )
                }

                // Option 1: Avatar Frames
                Surface(
                    onClick = onOpenAvatarFrames,
                    shape = RoundedCornerShape(18.dp),
                    color = colors.elevatedSurface,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("custom_profile_open_frames_btn")
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        MemberAvatar(
                            avatarKey = currentAvatarKey,
                            avatarUrl = null,
                            username = username,
                            size = 42.dp
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Avatar Frames",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary
                            )
                            Text(
                                text = activeFrame?.displayName ?: "${BuiltInAvatarFrame.entries.size} Frames",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Icon(
                            imageVector = Icons.Filled.ChevronRight,
                            contentDescription = "Open Avatar Frames",
                            tint = colors.accentPrimary
                        )
                    }
                }

                // Option 2: Comment Decorations
                Surface(
                    onClick = onOpenCommentDecorations,
                    shape = RoundedCornerShape(18.dp),
                    color = colors.elevatedSurface,
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("custom_profile_open_decorations_btn")
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .width(56.dp)
                                .height(38.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(colors.cardBackground)
                                .border(1.dp, colors.borderSubtle, RoundedCornerShape(10.dp))
                                .padding(4.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Image(
                                painter = painterResource(id = previewDec.drawableRes()),
                                contentDescription = previewDec.displayName,
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Comment Decorations",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary
                            )
                            Text(
                                text = activeDec?.displayName ?: "${BuiltInCommentDecoration.entries.size} Decorations",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Icon(
                            imageVector = Icons.Filled.ChevronRight,
                            contentDescription = "Open Comment Decorations",
                            tint = colors.accentPrimary
                        )
                    }
                }
            }
        }
    }
}

