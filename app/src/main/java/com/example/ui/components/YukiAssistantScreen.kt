package com.example.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.EaseInOutSine
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.SubcomposeAsyncImage
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.example.R
import com.example.model.YukiAnimeCard
import com.example.model.YukiChatMessage
import com.example.model.YukiConnectionIssue
import com.example.model.YukiEmotionCategory
import com.example.model.YukiExpression
import com.example.model.YukiLanguageHelper
import com.example.model.YukiLanguagePreset
import com.example.model.YukiProposedAction
import com.example.service.YukiConversationEngine
import com.example.service.YukiTextSegment
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.widgets.ObsidianAmbientBackground
import com.example.viewmodel.AnimeViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun YukiExpressionAvatar(
    expressionUrl: String?,
    expressionId: String,
    emotion: YukiEmotionCategory,
    animate: Boolean,
    size: Dp = 64.dp,
    showHalo: Boolean = false,
    onLoadFailed: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val context = LocalContext.current
    val shape = RoundedCornerShape(size * 0.34f)

    Box(
        modifier = modifier
            .size(size)
            .then(
                if (showHalo) {
                    Modifier.shadow(
                        elevation = 14.dp,
                        shape = shape,
                        ambientColor = colors.accentPrimary.copy(alpha = 0.45f),
                        spotColor = colors.accentPrimary.copy(alpha = 0.45f)
                    )
                } else Modifier
            )
            .clip(shape)
            .background(
                Brush.radialGradient(
                    colors = listOf(
                        colors.accentPrimary.copy(alpha = 0.16f),
                        colors.elevatedSurface.copy(alpha = 0.96f),
                        colors.cardBackground.copy(alpha = 0.98f)
                    )
                )
            )
            .border(
                width = 1.dp,
                brush = Brush.linearGradient(
                    listOf(
                        colors.accentPrimary.copy(alpha = 0.65f),
                        colors.borderSubtle.copy(alpha = 0.45f)
                    )
                ),
                shape = shape
            )
            .padding(3.dp),
        contentAlignment = Alignment.Center
    ) {
        val renderContent: @Composable (Pair<String?, YukiEmotionCategory>) -> Unit = { (url, em) ->
            if (!url.isNullOrBlank()) {
                val req = remember(url, expressionId) {
                    ImageRequest.Builder(context)
                        .data(url)
                        .memoryCacheKey("yuki_expr_$expressionId")
                        .diskCacheKey("yuki_expr_$expressionId")
                        .memoryCachePolicy(CachePolicy.ENABLED)
                        .diskCachePolicy(CachePolicy.ENABLED)
                        .crossfade(animate)
                        .build()
                }
                SubcomposeAsyncImage(
                    model = req,
                    contentDescription = "Yuki",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize(),
                    error = {
                        LaunchedEffect(url) { onLoadFailed?.invoke(url) }
                        Image(
                            painter = painterResource(id = em.fallbackDrawable),
                            contentDescription = "Yuki",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize()
                        )
                    },
                    loading = {
                        Image(
                            painter = painterResource(id = em.fallbackDrawable),
                            contentDescription = "Yuki",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                )
            } else {
                Image(
                    painter = painterResource(id = em.fallbackDrawable),
                    contentDescription = "Yuki",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize()
                )
            }
        }

        if (animate) {
            AnimatedContent(
                targetState = expressionUrl to emotion,
                transitionSpec = {
                    (fadeIn(tween(220)) + scaleIn(initialScale = 0.92f, animationSpec = tween(220))) togetherWith
                        fadeOut(tween(150))
                },
                label = "yuki_expression_transition"
            ) { state ->
                renderContent(state)
            }
        } else {
            renderContent(expressionUrl to emotion)
        }
    }
}

/**
 * Transparent, crisp anime character expression sticker rendered directly inside Yuki's chat message.
 * Preserves PNG/WebP transparency without opaque box clipping and degrades cleanly on missing assets.
 */
@Composable
private fun YukiInlineExpressionSticker(
    expressionUrl: String,
    expressionId: String,
    animate: Boolean,
    size: Dp = 64.dp,
    onLoadFailed: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    var failed by remember(expressionUrl) { mutableStateOf(false) }
    if (failed) return

    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .size(size)
            .testTag("yuki_inline_expression_$expressionId")
    ) {
        val req = remember(expressionUrl, expressionId) {
            ImageRequest.Builder(context)
                .data(expressionUrl)
                .memoryCacheKey("yuki_expr_$expressionId")
                .diskCacheKey("yuki_expr_$expressionId")
                .memoryCachePolicy(CachePolicy.ENABLED)
                .diskCachePolicy(CachePolicy.ENABLED)
                .crossfade(animate)
                .build()
        }
        SubcomposeAsyncImage(
            model = req,
            contentDescription = "Yuki expression",
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
            error = {
                LaunchedEffect(expressionUrl) {
                    failed = true
                    onLoadFailed?.invoke(expressionUrl)
                }
            }
        )
    }
}

/**
 * Renders Yuki's message text with real `yuki_bot_emojis` images embedded cleanly inline inside
 * sentences via Compose `InlineTextContent`. Any missing or failed image URL is silently skipped
 * so raw `[[emoji:...]]` markup never appears to the user.
 */
@Composable
private fun YukiRichMessageText(
    text: String,
    inlineEmojis: Map<String, String>,
    expressionsCatalog: List<YukiExpression>,
    animate: Boolean,
    color: Color,
    onExpressionLoadFailed: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    var failedUrls by remember(text, inlineEmojis) { mutableStateOf<Set<String>>(emptySet()) }

    val segments = remember(text, inlineEmojis, expressionsCatalog, failedUrls) {
        YukiConversationEngine.parseTextSegments(
            text = text,
            inlineEmojis = inlineEmojis,
            catalog = expressionsCatalog,
            brokenUrls = failedUrls
        )
    }

    val hasInlineEmoji = remember(segments) {
        segments.any { it is YukiTextSegment.Emoji }
    }

    if (!hasInlineEmoji) {
        val plainText = remember(segments, text) {
            if (segments.isEmpty()) YukiConversationEngine.stripEmojiTokensForPrompt(text)
            else segments.filterIsInstance<YukiTextSegment.Text>().joinToString("") { it.value }
        }
        Text(
            text = plainText,
            color = color,
            fontSize = 14.5.sp,
            lineHeight = 21.sp,
            modifier = modifier
        )
        return
    }

    val inlineContentMap = remember(segments, animate) {
        val map = LinkedHashMap<String, InlineTextContent>()
        segments.forEachIndexed { idx, seg ->
            if (seg is YukiTextSegment.Emoji) {
                val slotKey = "yuki_inline_${idx}_${seg.expressionId}"
                map[slotKey] = InlineTextContent(
                    placeholder = Placeholder(
                        width = 26.sp,
                        height = 26.sp,
                        placeholderVerticalAlign = PlaceholderVerticalAlign.TextCenter
                    )
                ) {
                    val req = remember(seg.url, seg.expressionId) {
                        ImageRequest.Builder(context)
                            .data(seg.url)
                            .memoryCacheKey("yuki_expr_${seg.expressionId}")
                            .diskCacheKey("yuki_expr_${seg.expressionId}")
                            .memoryCachePolicy(CachePolicy.ENABLED)
                            .diskCachePolicy(CachePolicy.ENABLED)
                            .crossfade(animate)
                            .build()
                    }
                    SubcomposeAsyncImage(
                        model = req,
                        contentDescription = "Yuki emoji",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 1.dp)
                            .testTag("yuki_sentence_emoji_${seg.expressionId}"),
                        error = {
                            LaunchedEffect(seg.url) {
                                failedUrls = failedUrls + seg.url
                                onExpressionLoadFailed?.invoke(seg.url)
                            }
                        }
                    )
                }
            }
        }
        map
    }

    val annotatedText = remember(segments) {
        buildAnnotatedString {
            segments.forEachIndexed { idx, seg ->
                when (seg) {
                    is YukiTextSegment.Text -> append(seg.value)
                    is YukiTextSegment.Emoji -> appendInlineContent(
                        id = "yuki_inline_${idx}_${seg.expressionId}",
                        alternateText = " "
                    )
                }
            }
        }
    }

    Text(
        text = annotatedText,
        inlineContent = inlineContentMap,
        color = color,
        fontSize = 14.5.sp,
        lineHeight = 26.sp,
        modifier = modifier
    )
}

/**
 * Floating animated Yuki orb inside the Community tab.
 * Gently floats in sleepy mode using `yuki_bot_emojis` (with bundled chibi fallback),
 * wakes briefly on tap, and opens Yuki's full AI chat studio.
 */
@Composable
fun YukiCommunityInlineButton(
    sleepyUrl: String?,
    animate: Boolean,
    onWakeAndOpen: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isWaking by remember { mutableStateOf(false) }

    val wakeScale by animateFloatAsState(
        targetValue = if (isWaking) 1.06f else 1f,
        animationSpec = spring(dampingRatio = 0.6f, stiffness = 420f),
        label = "yuki_inline_wake_scale"
    )

    Surface(
        shape = CircleShape,
        color = colors.elevatedSurface.copy(alpha = 0.88f),
        border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.58f)),
        shadowElevation = 6.dp,
        modifier = modifier
            .height(46.dp)
            .scale(wakeScale)
            .clip(CircleShape)
            .clickable {
                if (isWaking) return@clickable
                isWaking = true
                scope.launch {
                    delay(140)
                    isWaking = false
                    onWakeAndOpen()
                }
            }
            .testTag("community_yuki_inline_button")
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.padding(start = 7.dp, end = 13.dp, top = 5.dp, bottom = 5.dp)
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(32.dp)
                    .clip(CircleShape)
                    .background(colors.cardBackground)
                    .border(1.dp, colors.accentPrimary.copy(alpha = 0.48f), CircleShape)
                    .padding(2.dp)
            ) {
                if (!sleepyUrl.isNullOrBlank() && !isWaking) {
                    val req = remember(sleepyUrl) {
                        ImageRequest.Builder(context)
                            .data(sleepyUrl)
                            .memoryCachePolicy(CachePolicy.ENABLED)
                            .diskCachePolicy(CachePolicy.ENABLED)
                            .crossfade(true)
                            .build()
                    }
                    SubcomposeAsyncImage(
                        model = req,
                        contentDescription = "Chat with Yuki",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize(),
                        error = {
                            Image(
                                painter = painterResource(id = R.drawable.bot_chibi_sleepy),
                                contentDescription = "Chat with Yuki",
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                    )
                } else {
                    Image(
                        painter = painterResource(
                            id = if (isWaking) R.drawable.bot_chibi_surprised else R.drawable.bot_chibi_sleepy
                        ),
                        contentDescription = "Chat with Yuki",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }
            Text(
                text = "YUKI",
                fontSize = 11.sp,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = 1.4.sp,
                color = colors.highlight,
                maxLines = 1
            )
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(colors.accentPrimary)
            )
        }
    }
}

@Composable
fun YukiCommunityFloatingButton(
    sleepyUrl: String?,
    animate: Boolean,
    onWakeAndOpen: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isWaking by remember { mutableStateOf(false) }

    val infiniteTransition = rememberInfiniteTransition(label = "yuki_community_float")
    val floatOffsetY by infiniteTransition.animateFloat(
        initialValue = 0f,
        targetValue = if (animate) -5f else 0f,
        animationSpec = infiniteRepeatable(
            animation = tween(2200, easing = EaseInOutSine),
            repeatMode = RepeatMode.Reverse
        ),
        label = "yuki_float_y"
    )
    val zzzAlpha by infiniteTransition.animateFloat(
        initialValue = 0.25f,
        targetValue = if (animate) 0.9f else 0.5f,
        animationSpec = infiniteRepeatable(
            animation = tween(1900, easing = EaseInOutSine),
            repeatMode = RepeatMode.Reverse
        ),
        label = "yuki_zzz_alpha"
    )
    val wakeScale by animateFloatAsState(
        targetValue = if (isWaking) 1.1f else 1f,
        animationSpec = spring(dampingRatio = 0.55f, stiffness = 420f),
        label = "yuki_wake_scale"
    )

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(5.dp),
        modifier = modifier
            .offset(y = floatOffsetY.dp)
            .scale(wakeScale)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) {
                if (isWaking) return@clickable
                isWaking = true
                scope.launch {
                    delay(150)
                    isWaking = false
                    onWakeAndOpen()
                }
            }
            .testTag("community_yuki_floating_button")
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(74.dp)
        ) {
            // Soft ambient aura
            Box(
                modifier = Modifier
                    .size(74.dp)
                    .clip(CircleShape)
                    .background(
                        Brush.radialGradient(
                            colors = listOf(
                                colors.accentPrimary.copy(alpha = 0.28f),
                                colors.accentPrimary.copy(alpha = 0.05f),
                                Color.Transparent
                            )
                        )
                    )
            )

            // Main frosted orb
            Box(
                modifier = Modifier
                    .size(62.dp)
                    .shadow(14.dp, CircleShape, ambientColor = colors.accentPrimary.copy(alpha = 0.5f), spotColor = colors.accentPrimary.copy(alpha = 0.5f))
                    .clip(CircleShape)
                    .background(
                        Brush.linearGradient(
                            listOf(
                                colors.elevatedSurface.copy(alpha = 0.96f),
                                colors.cardBackground.copy(alpha = 0.98f)
                            )
                        )
                    )
                    .border(
                        width = 1.5.dp,
                        brush = Brush.linearGradient(
                            listOf(
                                colors.accentPrimary.copy(alpha = 0.85f),
                                colors.accentPrimary.copy(alpha = 0.28f)
                            )
                        ),
                        shape = CircleShape
                    )
                    .padding(4.dp),
                contentAlignment = Alignment.Center
            ) {
                if (!sleepyUrl.isNullOrBlank() && !isWaking) {
                    val req = remember(sleepyUrl) {
                        ImageRequest.Builder(context)
                            .data(sleepyUrl)
                            .memoryCachePolicy(CachePolicy.ENABLED)
                            .diskCachePolicy(CachePolicy.ENABLED)
                            .crossfade(true)
                            .build()
                    }
                    SubcomposeAsyncImage(
                        model = req,
                        contentDescription = "Chat with Yuki",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize(),
                        error = {
                            Image(
                                painter = painterResource(id = R.drawable.bot_chibi_sleepy),
                                contentDescription = "Chat with Yuki",
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                    )
                } else {
                    Image(
                        painter = painterResource(
                            id = if (isWaking) R.drawable.bot_chibi_surprised else R.drawable.bot_chibi_sleepy
                        ),
                        contentDescription = "Chat with Yuki",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }

            if (!isWaking) {
                Text(
                    text = "zZ",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.accentPrimary,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(top = 2.dp, end = 2.dp)
                        .alpha(zzzAlpha)
                )
            }
        }

        Surface(
            color = colors.cardBackground.copy(alpha = 0.94f),
            shape = RoundedCornerShape(999.dp),
            border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.45f)),
            shadowElevation = 6.dp
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .widthIn(min = 56.dp)
                    .height(22.dp)
                    .padding(horizontal = 10.dp)
            ) {
                Text(
                    text = "YUKI",
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.4.sp,
                    color = colors.accentPrimary,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
fun YukiAssistantScreen(
    viewModel: AnimeViewModel,
    onSelectAnime: (Int) -> Unit,
    onBack: () -> Unit
) {
    val colors = AppTheme.colors
    val messages by viewModel.yukiMessages.collectAsState()
    val isSending by viewModel.isYukiSending.collectAsState()
    val connectionIssue by viewModel.yukiConnectionIssue.collectAsState()
    val settings by viewModel.yukiSettings.collectAsState()
    val currentEmotion by viewModel.yukiCurrentEmotion.collectAsState()
    val currentExpressionId by viewModel.yukiCurrentExpressionId.collectAsState()
    val currentExpressionUrl by viewModel.yukiCurrentExpressionUrl.collectAsState()
    val expressionsCatalog by viewModel.yukiExpressions.collectAsState()

    val listState = rememberLazyListState()
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current

    var inputText by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        viewModel.ensureYukiInitialized()
        viewModel.dismissYukiProactiveBanner()
    }

    LaunchedEffect(messages.size, isSending) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem((messages.size - 1).coerceAtLeast(0))
        }
    }

    val handleBack = {
        focusManager.clearFocus(force = true)
        keyboardController?.hide()
        onBack()
    }

    BackHandler(onBack = handleBack)

    fun submitInput() {
        val clean = inputText.trim()
        if (clean.isEmpty() || isSending) return
        inputText = ""
        focusManager.clearFocus(force = true)
        keyboardController?.hide()
        viewModel.sendYukiMessage(clean)
    }

    ObsidianAmbientBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .testTag("yuki_assistant_screen")
        ) {
            // Premium Frosted Header — Clean, minimal, no emotion/personality tags or manual memory button
            Surface(
                color = colors.cardBackground.copy(alpha = 0.84f),
                border = BorderStroke(0.75.dp, colors.accentPrimary.copy(alpha = 0.22f)),
                shadowElevation = 8.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 12.dp)
                ) {
                    Surface(
                        onClick = handleBack,
                        shape = CircleShape,
                        color = colors.elevatedSurface.copy(alpha = 0.85f),
                        border = BorderStroke(1.dp, colors.borderSubtle.copy(alpha = 0.65f)),
                        modifier = Modifier
                            .size(42.dp)
                            .testTag("yuki_back_button")
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                contentDescription = "Back",
                                tint = colors.textPrimary,
                                modifier = Modifier.size(19.dp)
                            )
                        }
                    }

                    YukiExpressionAvatar(
                        expressionUrl = currentExpressionUrl,
                        expressionId = currentExpressionId,
                        emotion = currentEmotion,
                        animate = settings.animateExpressions,
                        size = 54.dp,
                        showHalo = true,
                        onLoadFailed = { viewModel.onYukiExpressionLoadFailed(it) }
                    )

                    Column(
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(
                            text = "Yuki",
                            fontFamily = CormorantSerifFamily,
                            fontSize = 26.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 0.3.sp,
                            color = colors.textPrimary
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            val statusDotColor = when {
                                isSending -> colors.accentPrimary
                                connectionIssue == YukiConnectionIssue.OFFLINE -> Color(0xFF94A3B8)
                                connectionIssue != YukiConnectionIssue.NONE -> Color(0xFFFBBF24)
                                else -> Color(0xFF4ADE80)
                            }
                            val statusLabel = when {
                                isSending -> "Thinking…"
                                connectionIssue == YukiConnectionIssue.OFFLINE -> "Offline • Limited Mode"
                                connectionIssue != YukiConnectionIssue.NONE -> "AI Connection Issue"
                                else -> "Online • Gemini AI"
                            }
                            Box(
                                modifier = Modifier
                                    .size(7.dp)
                                    .clip(CircleShape)
                                    .background(statusDotColor)
                            )
                            Text(
                                text = statusLabel,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = colors.textSecondary
                            )
                        }
                    }

                    // Compact Language Switcher in Header (remembered until changed)
                    var showLangMenu by remember { mutableStateOf(false) }
                    Box {
                        Surface(
                            onClick = { showLangMenu = true },
                            shape = RoundedCornerShape(14.dp),
                            color = colors.elevatedSurface.copy(alpha = 0.88f),
                            border = BorderStroke(0.9.dp, colors.accentPrimary.copy(alpha = 0.34f)),
                            modifier = Modifier.testTag("yuki_language_switcher")
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.Language,
                                    contentDescription = "Language",
                                    tint = colors.accentPrimary,
                                    modifier = Modifier.size(15.dp)
                                )
                                Text(
                                    text = YukiLanguageHelper.displayLabel(settings.preferredLanguage),
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.textPrimary,
                                    maxLines = 1
                                )
                                Icon(
                                    imageVector = Icons.Filled.KeyboardArrowDown,
                                    contentDescription = "Change Language",
                                    tint = colors.textSecondary,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                        }

                        DropdownMenu(
                            expanded = showLangMenu,
                            onDismissRequest = { showLangMenu = false },
                            modifier = Modifier.background(colors.cardBackground)
                        ) {
                            YukiLanguagePreset.entries.forEach { preset ->
                                val isSelected = YukiLanguageHelper.normalizeLanguage(settings.preferredLanguage) == preset.code
                                DropdownMenuItem(
                                    text = {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                text = preset.label,
                                                color = if (isSelected) colors.accentPrimary else colors.textPrimary,
                                                fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                                                fontSize = 13.5.sp
                                            )
                                            if (isSelected) {
                                                Spacer(Modifier.width(12.dp))
                                                Icon(
                                                    imageVector = Icons.Filled.Check,
                                                    contentDescription = "Selected",
                                                    tint = colors.accentPrimary,
                                                    modifier = Modifier.size(16.dp)
                                                )
                                            }
                                        }
                                    },
                                    onClick = {
                                        showLangMenu = false
                                        viewModel.selectYukiLanguage(preset.code, fromChat = true, echoUserPill = true)
                                    }
                                )
                            }
                        }
                    }
                }
            }

            // Messages Stream
            LazyColumn(
                state = listState,
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                items(messages, key = { it.id }) { msg ->
                    YukiMessageRow(
                        msg = msg,
                        expressionsCatalog = expressionsCatalog,
                        animate = settings.animateExpressions,
                        onSelectAnime = onSelectAnime,
                        onConfirmAction = { action -> viewModel.confirmYukiAction(msg.id, action) },
                        onCancelAction = { viewModel.cancelYukiAction(msg.id) },
                        onPickLanguage = { langCode -> viewModel.selectYukiLanguage(langCode, fromChat = true, echoUserPill = true) },
                        onRetryQuery = { q -> viewModel.retryYukiQuery(q) },
                        onExpressionLoadFailed = { failedUrl -> viewModel.onYukiExpressionLoadFailed(failedUrl) }
                    )
                }

                if (isSending) {
                    item(key = "yuki_thinking_indicator") {
                        YukiTypingIndicatorRow(
                            expressionUrl = currentExpressionUrl,
                            expressionId = currentExpressionId,
                            animate = settings.animateExpressions
                        )
                    }
                }
            }

            // Floating Glassmorphic Capsule Composer
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(Color.Transparent, colors.backgroundMain.copy(alpha = 0.94f))
                        )
                    )
                    .padding(horizontal = 14.dp, vertical = 12.dp)
            ) {
                Surface(
                    color = colors.cardBackground.copy(alpha = 0.96f),
                    shape = RoundedCornerShape(28.dp),
                    border = BorderStroke(
                        1.dp,
                        if (inputText.isNotBlank()) colors.accentPrimary.copy(alpha = 0.55f)
                        else colors.borderSubtle.copy(alpha = 0.75f)
                    ),
                    shadowElevation = 10.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 18.dp, end = 6.dp, top = 6.dp, bottom = 6.dp)
                    ) {
                        Box(
                            contentAlignment = Alignment.CenterStart,
                            modifier = Modifier
                                .weight(1f)
                                .padding(vertical = 8.dp)
                        ) {
                            if (inputText.isEmpty()) {
                                Text(
                                    text = YukiLanguageHelper.inputPlaceholder(settings.preferredLanguage, settings.enabled),
                                    fontSize = 14.5.sp,
                                    color = colors.textMuted
                                )
                            }
                            BasicTextField(
                                value = inputText,
                                onValueChange = { if (it.length <= 1200) inputText = it },
                                enabled = settings.enabled && !isSending,
                                singleLine = true,
                                textStyle = TextStyle(
                                    color = colors.textPrimary,
                                    fontSize = 14.5.sp,
                                    fontWeight = FontWeight.Normal
                                ),
                                cursorBrush = SolidColor(colors.accentPrimary),
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                                keyboardActions = KeyboardActions(onSend = { submitInput() }),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .testTag("yuki_message_input")
                            )
                        }

                        val canSend = settings.enabled && inputText.isNotBlank() && !isSending
                        Surface(
                            onClick = { submitInput() },
                            enabled = canSend,
                            shape = CircleShape,
                            color = if (canSend) colors.accentPrimary else colors.elevatedSurface,
                            shadowElevation = if (canSend) 6.dp else 0.dp,
                            modifier = Modifier
                                .size(44.dp)
                                .testTag("yuki_send_button")
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.Send,
                                    contentDescription = "Send",
                                    tint = if (canSend) Color(0xFF0A0A12) else colors.textMuted,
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

@Composable
private fun YukiTypingIndicatorRow(
    expressionUrl: String?,
    expressionId: String,
    animate: Boolean
) {
    val colors = AppTheme.colors
    val infinite = rememberInfiniteTransition(label = "yuki_dots")
    val pulse by infinite.animateFloat(
        initialValue = 0.3f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(750), RepeatMode.Reverse),
        label = "yuki_dot_pulse"
    )
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        YukiExpressionAvatar(
            expressionUrl = expressionUrl,
            expressionId = expressionId,
            emotion = YukiEmotionCategory.THINKING,
            animate = animate,
            size = 44.dp
        )
        Surface(
            color = colors.cardBackground.copy(alpha = 0.88f),
            shape = RoundedCornerShape(18.dp),
            border = BorderStroke(0.75.dp, colors.accentPrimary.copy(alpha = 0.25f))
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)
            ) {
                repeat(3) { idx ->
                    val alphaVal = ((pulse + idx * 0.25f) % 1f).coerceIn(0.28f, 1f)
                    Box(
                        modifier = Modifier
                            .size(6.5.dp)
                            .clip(CircleShape)
                            .background(colors.accentPrimary.copy(alpha = alphaVal))
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun YukiMessageRow(
    msg: YukiChatMessage,
    expressionsCatalog: List<YukiExpression>,
    animate: Boolean,
    onSelectAnime: (Int) -> Unit,
    onConfirmAction: (YukiProposedAction) -> Unit,
    onCancelAction: () -> Unit,
    onPickLanguage: (String) -> Unit,
    onRetryQuery: (String) -> Unit,
    onExpressionLoadFailed: (String) -> Unit
) {
    val colors = AppTheme.colors

    if (msg.isUser) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End
        ) {
            Surface(
                shape = RoundedCornerShape(22.dp, 22.dp, 6.dp, 22.dp),
                color = colors.accentPrimary,
                shadowElevation = 4.dp,
                modifier = Modifier.widthIn(max = 295.dp)
            ) {
                Text(
                    text = msg.text,
                    color = Color(0xFF0A0A12),
                    fontSize = 14.5.sp,
                    fontWeight = FontWeight.Medium,
                    lineHeight = 20.5.sp,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 11.dp)
                )
            }
        }
        return
    }

    var spoilerRevealed by remember(msg.id) { mutableStateOf(!msg.spoilerWarning) }
    val bubbleBorderColor = when {
        msg.isError -> Color(0xFFF87171).copy(alpha = 0.52f)
        msg.isLimitedOffline -> Color(0xFF94A3B8).copy(alpha = 0.42f)
        else -> colors.accentPrimary.copy(alpha = 0.24f)
    }

    Column(
        verticalArrangement = Arrangement.spacedBy(9.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Surface(
            color = if (msg.isError) Color(0xFF2B1418).copy(alpha = 0.92f) else colors.cardBackground.copy(alpha = 0.92f),
            shape = RoundedCornerShape(10.dp, 22.dp, 22.dp, 22.dp),
            border = BorderStroke(0.9.dp, bubbleBorderColor),
            shadowElevation = 4.dp,
            modifier = Modifier.fillMaxWidth(0.95f)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
            ) {
                val realStickerUrl = msg.expressionUrl?.takeIf { msg.showExpression && !msg.isError && !msg.isLimitedOffline && it.isNotBlank() }
                if (realStickerUrl != null) {
                    YukiInlineExpressionSticker(
                        expressionUrl = realStickerUrl,
                        expressionId = msg.expressionId,
                        animate = animate,
                        size = 64.dp,
                        onLoadFailed = onExpressionLoadFailed
                    )
                }

                Column(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    if (msg.isLimitedOffline) {
                        Surface(
                            color = Color(0xFF94A3B8).copy(alpha = 0.16f),
                            shape = RoundedCornerShape(999.dp),
                            modifier = Modifier.testTag("yuki_offline_mode_badge")
                        ) {
                            Text(
                                text = "Offline • Limited Mode",
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFFCBD5E1),
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
                            )
                        }
                    } else if (msg.isError) {
                        Surface(
                            color = Color(0xFFF87171).copy(alpha = 0.18f),
                            shape = RoundedCornerShape(999.dp),
                            modifier = Modifier.testTag("yuki_error_mode_badge")
                        ) {
                            Text(
                                text = "⚠ Live AI Error",
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFFFCA5A5),
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
                            )
                        }
                    }

                    if (msg.spoilerWarning && !spoilerRevealed) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(Color(0xFFF59E0B).copy(alpha = 0.14f))
                                .clickable { spoilerRevealed = true }
                                .padding(10.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Filled.WarningAmber,
                                contentDescription = "Spoiler Warning",
                                tint = Color(0xFFFBBF24),
                                modifier = Modifier.size(18.dp)
                            )
                            Text(
                                text = "Spoiler alert — Tap to reveal",
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                                modifier = Modifier.weight(1f)
                            )
                            Icon(
                                imageVector = Icons.Filled.Visibility,
                                contentDescription = "Reveal",
                                tint = colors.accentPrimary,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    } else {
                        YukiRichMessageText(
                            text = msg.text,
                            inlineEmojis = msg.inlineEmojis,
                            expressionsCatalog = expressionsCatalog,
                            animate = animate,
                            color = colors.textPrimary,
                            onExpressionLoadFailed = onExpressionLoadFailed
                        )
                    }

                    val retryQ = msg.retryQuery?.takeIf { it.isNotBlank() && (msg.isError || msg.isLimitedOffline) }
                    if (retryQ != null) {
                        OutlinedButton(
                            onClick = { onRetryQuery(retryQ) },
                            border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.55f)),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                            modifier = Modifier
                                .height(36.dp)
                                .testTag("yuki_retry_button")
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Refresh,
                                contentDescription = "Retry with Gemini",
                                tint = colors.accentPrimary,
                                modifier = Modifier.size(15.dp)
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                text = "Retry with Gemini",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.accentPrimary
                            )
                        }
                    }
                }
            }
        }

        if (msg.showLanguagePicker) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 2.dp)
            ) {
                YukiLanguagePreset.entries.forEach { preset ->
                    Surface(
                        onClick = { onPickLanguage(preset.code) },
                        shape = RoundedCornerShape(999.dp),
                        color = colors.elevatedSurface.copy(alpha = 0.94f),
                        border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.45f)),
                        shadowElevation = 3.dp,
                        modifier = Modifier.testTag("yuki_pick_lang_${preset.code}")
                    ) {
                        Text(
                            text = preset.label,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.accentPrimary,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            }
        }

        msg.animeCards.forEach { card ->
            YukiVerifiedAnimeCard(card = card, onClick = { onSelectAnime(card.animeId) })
        }

        msg.proposedAction?.let { action ->
            YukiActionConfirmationCard(
                action = action,
                onConfirm = { onConfirmAction(action) },
                onCancel = onCancelAction
            )
        }
    }
}

@Composable
private fun YukiVerifiedAnimeCard(
    card: YukiAnimeCard,
    onClick: () -> Unit
) {
    val colors = AppTheme.colors
    Surface(
        onClick = onClick,
        color = colors.elevatedSurface.copy(alpha = 0.94f),
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(0.9.dp, colors.accentPrimary.copy(alpha = 0.30f)),
        shadowElevation = 4.dp,
        modifier = Modifier
            .fillMaxWidth()
            .testTag("yuki_anime_card_${card.animeId}")
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top,
            modifier = Modifier.padding(11.dp)
        ) {
            SubcomposeAsyncImage(
                model = card.coverImage,
                contentDescription = card.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(width = 62.dp, height = 88.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.cardBackground)
            )
            Column(
                verticalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.weight(1f)
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (card.ratingStars != null && card.ratingStars > 0.0) {
                        Surface(
                            color = colors.accentPrimary.copy(alpha = 0.16f),
                            shape = RoundedCornerShape(999.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(3.dp),
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.Star,
                                    contentDescription = null,
                                    tint = colors.accentPrimary,
                                    modifier = Modifier.size(11.dp)
                                )
                                Text(
                                    text = String.format(Locale.US, "%.1f", card.ratingStars),
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = colors.accentPrimary
                                )
                            }
                        }
                    }
                    Surface(
                        color = colors.cardBackground,
                        shape = RoundedCornerShape(999.dp)
                    ) {
                        Text(
                            text = if (card.episodes != null) "▶ ${card.episodes} Eps" else "Ongoing",
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textSecondary,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                        )
                    }
                }

                Text(
                    text = card.title,
                    fontSize = 14.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )

                val metaText = buildList {
                    card.year?.let { add(it.toString()) }
                    if (card.genres.isNotEmpty()) add(card.genres.take(3).joinToString(" • "))
                }.joinToString(" • ")

                if (metaText.isNotBlank()) {
                    Text(
                        text = metaText,
                        fontSize = 11.sp,
                        color = colors.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                if (card.summary.isNotBlank()) {
                    Text(
                        text = card.summary,
                        fontSize = 12.sp,
                        color = colors.textSecondary,
                        lineHeight = 16.5.sp,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
private fun YukiActionConfirmationCard(
    action: YukiProposedAction,
    onConfirm: () -> Unit,
    onCancel: () -> Unit
) {
    val colors = AppTheme.colors
    val actionTitle = when (action.type) {
        "add_to_library" -> "Add to Library"
        "update_status" -> "Update Watch Status"
        "update_rating" -> "Update Rating"
        "remove_from_library" -> "Remove from Library"
        "open_anime" -> "Open Anime Page"
        else -> "Confirm Action"
    }

    Surface(
        color = colors.cardBackground,
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.padding(14.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Icon(
                    imageVector = Icons.Filled.AutoAwesome,
                    contentDescription = null,
                    tint = colors.accentPrimary,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = "$actionTitle: ${action.animeTitle}",
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary
                )
            }
            if (action.reason.isNotBlank()) {
                Text(
                    text = action.reason,
                    fontSize = 12.sp,
                    color = colors.textSecondary
                )
            }

            when (action.state) {
                "confirmed" -> Text(
                    text = "✓ Done — updated your Anime Universe library.",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Color(0xFF4ADE80)
                )
                "cancelled" -> Text(
                    text = "Cancelled — no changes made.",
                    fontSize = 12.sp,
                    color = colors.textMuted
                )
                else -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = onConfirm,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.accentPrimary,
                            contentColor = Color(0xFF0A0A12)
                        ),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                        modifier = Modifier.testTag("yuki_confirm_action_button")
                    ) {
                        Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Confirm", fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                    }
                    OutlinedButton(
                        onClick = onCancel,
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                        modifier = Modifier.testTag("yuki_cancel_action_button")
                    ) {
                        Icon(Icons.Filled.Close, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Cancel", fontSize = 12.5.sp)
                    }
                }
            }
        }
    }
}
