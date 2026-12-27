package com.example.ui.widgets

import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import coil.compose.AsyncImage
import com.example.model.StarRatingUtils
import com.example.service.RatingReactionVideoStore
import com.example.service.ResolvedReactionMedia
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.theme.MicroUpperLabel
import com.example.ui.theme.TabularNumSmall
import kotlinx.coroutines.delay
import java.io.File
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

enum class VtuberMood(val key: String) {
    IDLE("idle"),
    MASTERPIECE("masterpiece"),
    HAPPY("happy"),
    AVERAGE("average"),
    BORED("bored"),
    TERRIBLE("terrible")
}

data class VtuberReactionSpec(
    val tierKey: String,
    val tierLabel: String,
    val mood: VtuberMood,
    val quote: String
)

object VtuberReactionSpecs {
    fun forStars(rawStars: Float): VtuberReactionSpec {
        val v = if (rawStars <= 0f) 0f else StarRatingUtils.roundTenth(rawStars)
        return when {
            v <= 0f -> VtuberReactionSpec(
                tierKey = "idle",
                tierLabel = "",
                mood = VtuberMood.IDLE,
                quote = "How did this one hit you? Drop your honest verdict."
            )
            v >= 4.6f -> VtuberReactionSpec(
                tierKey = "masterpiece",
                tierLabel = "Masterpiece",
                mood = VtuberMood.MASTERPIECE,
                quote = "Absolute peak cinema! Instant hall-of-fame favorite!"
            )
            v >= 4.2f -> VtuberReactionSpec(
                tierKey = "excellent",
                tierLabel = "Excellent",
                mood = VtuberMood.HAPPY,
                quote = "Seriously impressive from start to finish. Total standout!"
            )
            v >= 3.8f -> VtuberReactionSpec(
                tierKey = "great",
                tierLabel = "Great",
                mood = VtuberMood.HAPPY,
                quote = "Okay, this one cooked! Really glad I didn't sleep on it."
            )
            v >= 3.3f -> VtuberReactionSpec(
                tierKey = "good",
                tierLabel = "Good",
                mood = VtuberMood.HAPPY,
                quote = "Actually had a good time with this! Definitely worth the watch."
            )
            v >= 2.8f -> VtuberReactionSpec(
                tierKey = "average",
                tierLabel = "Average",
                mood = VtuberMood.AVERAGE,
                quote = "Not bad, not crazy either. Decent background watch."
            )
            v >= 2.3f -> VtuberReactionSpec(
                tierKey = "belowavg",
                tierLabel = "Below Avg",
                mood = VtuberMood.BORED,
                quote = "Had a couple ideas, but it just never clicked for me."
            )
            v >= 1.8f -> VtuberReactionSpec(
                tierKey = "boring",
                tierLabel = "Boring",
                mood = VtuberMood.BORED,
                quote = "I was fighting for my life trying to stay awake halfway through."
            )
            v >= 1.3f -> VtuberReactionSpec(
                tierKey = "bad",
                tierLabel = "Bad",
                mood = VtuberMood.TERRIBLE,
                quote = "Yeah, that really didn't land. Tough one to sit through."
            )
            else -> VtuberReactionSpec(
                tierKey = "terrible",
                tierLabel = "Terrible",
                mood = VtuberMood.TERRIBLE,
                quote = "Oof... my eyes! What did we just watch? Skip this immediately."
            )
        }
    }
}

@Composable
fun InteractiveVtuberRatingCard(
    stars: Float,
    onStarsChanged: (Float) -> Unit,
    modifier: Modifier = Modifier,
    compact: Boolean = false
) {
    val colors = AppTheme.colors
    val clamped = stars.coerceIn(0f, 5f)
    val spec = remember(clamped) { VtuberReactionSpecs.forStars(clamped) }

    val panelBorderColor = when (spec.mood) {
        VtuberMood.MASTERPIECE -> colors.accentPrimary.copy(alpha = 0.45f)
        VtuberMood.TERRIBLE -> Color(0xFF8B5CF6).copy(alpha = 0.38f)
        else -> colors.borderSubtle
    }
    val panelShadowColor = when (spec.mood) {
        VtuberMood.MASTERPIECE -> colors.accentPrimary.copy(alpha = 0.25f)
        VtuberMood.TERRIBLE -> Color(0xFF8B5CF6).copy(alpha = 0.22f)
        else -> Color.Black.copy(alpha = 0.16f)
    }

    Surface(
        shape = RoundedCornerShape(if (compact) 20.dp else 26.dp),
        color = colors.cardBackground,
        border = BorderStroke(1.dp, panelBorderColor),
        shadowElevation = if (compact) 2.dp else 8.dp,
        modifier = modifier
            .fillMaxWidth()
            .shadow(
                elevation = if (spec.mood == VtuberMood.MASTERPIECE || spec.mood == VtuberMood.TERRIBLE) 14.dp else 0.dp,
                shape = RoundedCornerShape(if (compact) 20.dp else 26.dp),
                ambientColor = panelShadowColor,
                spotColor = panelShadowColor
            )
            .testTag("vtuber_rating_panel")
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = if (compact) 14.dp else 18.dp, vertical = if (compact) 12.dp else 16.dp),
            verticalArrangement = Arrangement.spacedBy(if (compact) 10.dp else 14.dp)
        ) {
            // 1. Top Header: YOUR STAR RATING + Score + Tier badge + ±0.1 nudge pills
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top
            ) {
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    Text(
                        text = "YOUR STAR RATING",
                        style = MicroUpperLabel.copy(fontSize = 9.5.sp, letterSpacing = 1.6.sp),
                        color = colors.accentPrimary
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = if (clamped > 0f) "${StarRatingUtils.formatStars(clamped)} ★" else "Unrated",
                            fontFamily = CormorantSerifFamily,
                            fontSize = if (compact) 26.sp else 32.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = if (clamped > 0f) colors.highlight else colors.textMuted,
                            modifier = Modifier.testTag("vtuber_score_display")
                        )
                        if (spec.tierLabel.isNotEmpty()) {
                            Surface(
                                shape = CircleShape,
                                color = colors.accentPrimary.copy(alpha = 0.14f),
                                border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.38f))
                            ) {
                                Text(
                                    text = spec.tierLabel.uppercase(),
                                    style = MicroUpperLabel.copy(fontSize = 9.sp, letterSpacing = 0.9.sp),
                                    color = colors.highlight,
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
                                )
                            }
                        }
                    }
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    VtuberNudgePill(
                        label = "−0.1 ★",
                        onClick = {
                            val next = if (clamped <= 0f) 0.1f else StarRatingUtils.roundTenth((clamped - 0.1f).coerceAtLeast(0.1f))
                            onStarsChanged(next)
                        },
                        modifier = Modifier.testTag("vtuber_nudge_minus")
                    )
                    VtuberNudgePill(
                        label = "+0.1 ★",
                        onClick = {
                            val next = if (clamped <= 0f) 0.1f else StarRatingUtils.roundTenth((clamped + 0.1f).coerceAtMost(5.0f))
                            onStarsChanged(next)
                        },
                        modifier = Modifier.testTag("vtuber_nudge_plus")
                    )
                }
            }

            // 2. Horizontal Character + Nonstop Reaction Stage
            VtuberReactionStage(
                spec = spec,
                compact = compact
            )

            // 3. Bare Precision Rating Bar (0.1★ .. 5.0★)
            VtuberPrecisionSlider(
                stars = clamped,
                onStarsChanged = onStarsChanged,
                modifier = Modifier.testTag("vtuber_rating_slider")
            )
        }
    }
}

@Composable
private fun VtuberNudgePill(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    Box(
        modifier = modifier
            .minimumInteractiveComponentSize()
            .clip(CircleShape)
            .background(if (colors.isDark) Color.White.copy(alpha = 0.04f) else colors.elevatedSurface.copy(alpha = 0.7f))
            .border(1.dp, if (colors.isDark) Color.White.copy(alpha = 0.14f) else colors.borderSubtle, CircleShape)
            .clickable(onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            style = TabularNumSmall.copy(fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold),
            color = colors.textPrimary
        )
    }
}

@Composable
fun VtuberReactionStage(
    spec: VtuberReactionSpec,
    compact: Boolean = false,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val stageBgBrush = when (spec.mood) {
        VtuberMood.MASTERPIECE -> if (colors.isDark) {
            Brush.linearGradient(listOf(Color(0xBF2E2412), Color(0xF5141620)))
        } else {
            Brush.linearGradient(listOf(Color(0xFFFDF3D7), Color(0xFFFFFBF2)))
        }
        VtuberMood.HAPPY -> if (colors.isDark) {
            Brush.linearGradient(listOf(Color(0x9E241F14), Color(0xF512161F)))
        } else {
            Brush.linearGradient(listOf(Color(0xFFFAF3E2), Color(0xFFFCFBF8)))
        }
        VtuberMood.AVERAGE -> if (colors.isDark) {
            Brush.linearGradient(listOf(Color(0xC719202E), Color(0xF510141D)))
        } else {
            Brush.linearGradient(listOf(Color(0xFFECEFF6), Color(0xFFF8FAFC)))
        }
        VtuberMood.BORED -> if (colors.isDark) {
            Brush.linearGradient(listOf(Color(0xE0161A23), Color(0xFA0D1018)))
        } else {
            Brush.linearGradient(listOf(Color(0xFFE2E7F0), Color(0xFFF2F4F8)))
        }
        VtuberMood.TERRIBLE -> if (colors.isDark) {
            Brush.linearGradient(listOf(Color(0xBF26163A), Color(0xFA100F1C)))
        } else {
            Brush.linearGradient(listOf(Color(0xFFF0EAFC), Color(0xFFF8F5FE)))
        }
        VtuberMood.IDLE -> if (colors.isDark) {
            Brush.linearGradient(listOf(Color(0xF2161B26), Color(0xF20F131C)))
        } else {
            Brush.linearGradient(listOf(Color(0xFFEBEEF6), Color(0xFFF6F8FC)))
        }
    }

    val stageBorder = when (spec.mood) {
        VtuberMood.MASTERPIECE -> colors.accentPrimary.copy(alpha = 0.44f)
        VtuberMood.HAPPY -> colors.accentPrimary.copy(alpha = 0.28f)
        VtuberMood.TERRIBLE -> Color(0xFF8B5CF6).copy(alpha = 0.36f)
        else -> if (colors.isDark) Color.White.copy(alpha = 0.08f) else colors.borderSubtle
    }

    val bubbleBg = when (spec.mood) {
        VtuberMood.MASTERPIECE -> colors.accentPrimary.copy(alpha = if (colors.isDark) 0.10f else 0.14f)
        VtuberMood.TERRIBLE -> Color(0xFF8B5CF6).copy(alpha = if (colors.isDark) 0.10f else 0.11f)
        else -> if (colors.isDark) Color.White.copy(alpha = 0.045f) else Color.White.copy(alpha = 0.85f)
    }
    val bubbleBorder = when (spec.mood) {
        VtuberMood.MASTERPIECE -> colors.accentPrimary.copy(alpha = 0.36f)
        VtuberMood.TERRIBLE -> Color(0xFFA78BFA).copy(alpha = 0.32f)
        else -> if (colors.isDark) Color.White.copy(alpha = 0.10f) else colors.borderSubtle
    }

    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(if (compact) 16.dp else 20.dp))
            .background(stageBgBrush)
            .border(1.dp, stageBorder, RoundedCornerShape(if (compact) 16.dp else 20.dp))
            .padding(
                start = if (compact) 8.dp else 10.dp,
                end = if (compact) 10.dp else 14.dp,
                top = if (compact) 8.dp else 11.dp,
                bottom = if (compact) 8.dp else 11.dp
            )
            .testTag("vtuber_stage"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (compact) 10.dp else 13.dp)
    ) {
        VtuberReactionAvatarBox(
            spec = spec,
            size = if (compact) 78.dp else 96.dp
        )

        Surface(
            shape = RoundedCornerShape(if (compact) 13.dp else 16.dp),
            color = bubbleBg,
            border = BorderStroke(1.dp, bubbleBorder),
            modifier = Modifier.weight(1f)
        ) {
            AnimatedContent(
                targetState = spec.quote,
                transitionSpec = {
                    fadeIn(tween(220)) togetherWith fadeOut(tween(150))
                },
                label = "vtuber_quote"
            ) { quote ->
                Text(
                    text = quote,
                    style = MaterialTheme.typography.bodyMedium.copy(
                        fontSize = if (compact) 12.2.sp else 13.4.sp,
                        lineHeight = if (compact) 16.5.sp else 18.5.sp,
                        fontWeight = FontWeight.Medium
                    ),
                    color = colors.textPrimary,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = if (compact) 9.dp else 11.dp)
                )
            }
        }
    }
}

@Composable
private fun VtuberReactionAvatarBox(
    spec: VtuberReactionSpec,
    size: Dp
) {
    val colors = AppTheme.colors
    val context = LocalContext.current
    var resolvedMedia by remember { mutableStateOf<ResolvedReactionMedia?>(null) }
    var videoReady by remember { mutableStateOf(false) }

    LaunchedEffect(spec.tierKey, spec.mood.key) {
        val media = RatingReactionVideoStore.resolveAndCacheLocalMedia(
            context = context,
            tierKey = spec.tierKey,
            moodKey = spec.mood.key
        )
        if (resolvedMedia?.localFile?.absolutePath != media?.localFile?.absolutePath) {
            videoReady = false
        }
        resolvedMedia = media
    }

    val frameBorder = when (spec.mood) {
        VtuberMood.MASTERPIECE -> colors.accentPrimary.copy(alpha = 0.58f)
        VtuberMood.TERRIBLE -> Color(0xFFA78BFA).copy(alpha = 0.52f)
        else -> if (colors.isDark) Color.White.copy(alpha = 0.09f) else colors.borderSubtle
    }

    val frameBg = if (colors.isDark) {
        Brush.radialGradient(listOf(colors.accentPrimary.copy(alpha = 0.14f), Color(0xFF090B10)))
    } else {
        Brush.radialGradient(listOf(colors.accentPrimary.copy(alpha = 0.14f), Color(0xFFDCE2F0)))
    }

    Box(
        modifier = Modifier
            .size(size)
            .clip(RoundedCornerShape(16.dp))
            .background(frameBg)
            .border(1.dp, frameBorder, RoundedCornerShape(16.dp)),
        contentAlignment = Alignment.Center
    ) {
        // Fallback animated Compose VTuber character always rendered seamlessly beneath
        VtuberCharacterCanvas(
            mood = spec.mood,
            modifier = Modifier
                .fillMaxSize()
                .alpha(if (videoReady && resolvedMedia != null) 0f else 1f)
        )

        val currentMedia = resolvedMedia
        if (currentMedia != null && currentMedia.localFile.exists()) {
            if (currentMedia.item.isAnimatedImage) {
                AsyncImage(
                    model = currentMedia.localFile,
                    contentDescription = "Character reaction",
                    contentScale = ContentScale.Crop,
                    onSuccess = { videoReady = true },
                    onError = { videoReady = false },
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                LocalCachedLoopingVideo(
                    file = currentMedia.localFile,
                    onFirstFrameReady = { videoReady = true },
                    onError = { videoReady = false },
                    modifier = Modifier
                        .fillMaxSize()
                        .alpha(if (videoReady) 1f else 0f)
                )
            }
        }
    }
}

@Composable
private fun LocalCachedLoopingVideo(
    file: File,
    onFirstFrameReady: () -> Unit,
    onError: () -> Unit,
    modifier: Modifier = Modifier
) {
    val currentPath by rememberUpdatedState(file.absolutePath)
    val latestFirstFrameReady by rememberUpdatedState(onFirstFrameReady)
    val latestError by rememberUpdatedState(onError)
    var currentPlayer by remember { mutableStateOf<MediaPlayer?>(null) }
    var currentSurface by remember { mutableStateOf<Surface?>(null) }

    fun releaseActivePlayer() {
        runCatching {
            currentPlayer?.stop()
            currentPlayer?.release()
        }
        currentPlayer = null
        runCatching { currentSurface?.release() }
        currentSurface = null
    }

    DisposableEffect(currentPath) {
        onDispose {
            releaseActivePlayer()
        }
    }

    AndroidView(
        factory = { ctx ->
            TextureView(ctx).apply {
                isOpaque = false
                surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    override fun onSurfaceTextureAvailable(surfaceTexture: SurfaceTexture, w: Int, h: Int) {
                        releaseActivePlayer()
                        startLocalPlayer(
                            textureView = this@apply,
                            surfaceTexture = surfaceTexture,
                            filePath = currentPath,
                            viewW = w,
                            viewH = h,
                            onPlayerCreated = { mp, surf ->
                                currentPlayer = mp
                                currentSurface = surf
                            },
                            onFirstFrameReady = { latestFirstFrameReady() },
                            onError = { latestError() }
                        )
                    }

                    override fun onSurfaceTextureSizeChanged(surfaceTexture: SurfaceTexture, w: Int, h: Int) {
                        val mp = currentPlayer ?: return
                        applyCenterCropTransform(this@apply, w, h, mp.videoWidth, mp.videoHeight)
                    }

                    override fun onSurfaceTextureDestroyed(surfaceTexture: SurfaceTexture): Boolean {
                        releaseActivePlayer()
                        return true
                    }

                    override fun onSurfaceTextureUpdated(surfaceTexture: SurfaceTexture) = Unit
                }
            }
        },
        update = { view ->
            val currentBound = view.tag as? String
            if (currentBound != currentPath && view.isAvailable) {
                view.surfaceTexture?.let { st ->
                    releaseActivePlayer()
                    startLocalPlayer(
                        textureView = view,
                        surfaceTexture = st,
                        filePath = currentPath,
                        viewW = view.width,
                        viewH = view.height,
                        onPlayerCreated = { mp, surf ->
                            currentPlayer = mp
                            currentSurface = surf
                        },
                        onFirstFrameReady = { latestFirstFrameReady() },
                        onError = { latestError() }
                    )
                }
            }
        },
        modifier = modifier
    )
}

private fun startLocalPlayer(
    textureView: TextureView,
    surfaceTexture: SurfaceTexture,
    filePath: String,
    viewW: Int,
    viewH: Int,
    onPlayerCreated: (MediaPlayer, Surface) -> Unit,
    onFirstFrameReady: () -> Unit,
    onError: () -> Unit
) {
    textureView.tag = filePath
    runCatching {
        val surface = Surface(surfaceTexture)
        val mp = MediaPlayer().apply {
            setDataSource(filePath)
            setSurface(surface)
            isLooping = true
            setVolume(0f, 0f)
            setOnVideoSizeChangedListener { player, vw, vh ->
                applyCenterCropTransform(textureView, viewW, viewH, vw, vh)
                if (vw > 0 && vh > 0 && player.isPlaying) {
                    onFirstFrameReady()
                }
            }
            setOnInfoListener { _, what, _ ->
                if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) {
                    onFirstFrameReady()
                }
                false
            }
            setOnPreparedListener { player ->
                player.isLooping = true
                player.setVolume(0f, 0f)
                applyCenterCropTransform(textureView, textureView.width, textureView.height, player.videoWidth, player.videoHeight)
                player.start()
                onFirstFrameReady()
            }
            setOnErrorListener { _, _, _ ->
                onError()
                true
            }
            prepareAsync()
        }
        onPlayerCreated(mp, surface)
    }.onFailure {
        onError()
    }
}

private fun applyCenterCropTransform(
    textureView: TextureView,
    viewWidth: Int,
    viewHeight: Int,
    videoWidth: Int,
    videoHeight: Int
) {
    if (viewWidth <= 0 || viewHeight <= 0 || videoWidth <= 0 || videoHeight <= 0) return
    val sx = viewWidth.toFloat() / videoWidth.toFloat()
    val sy = viewHeight.toFloat() / videoHeight.toFloat()
    val maxScale = maxOf(sx, sy)
    val scaledW = maxScale * videoWidth
    val scaledH = maxScale * videoHeight
    val matrix = Matrix().apply {
        setScale(scaledW / viewWidth, scaledH / viewHeight, viewWidth / 2f, viewHeight / 2f)
    }
    textureView.setTransform(matrix)
}

@Composable
private fun VtuberPrecisionSlider(
    stars: Float,
    onStarsChanged: (Float) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val targetFraction = if (stars <= 0f) 0f else ((stars - 0.1f) / 4.9f).coerceIn(0f, 1f)
    val animatedFraction by animateFloatAsState(
        targetValue = targetFraction,
        animationSpec = spring(dampingRatio = 0.85f, stiffness = 500f),
        label = "vtuber_slider_pct"
    )
    var trackWidthPx by remember { mutableFloatStateOf(1f) }
    val ticks = remember { listOf(0.1f to "0.1★", 1f to "1", 2f to "2", 3f to "3", 4f to "4", 5f to "5.0★") }

    fun updateFromOffset(offsetX: Float) {
        val ratio = (offsetX / trackWidthPx.coerceAtLeast(1f)).coerceIn(0f, 1f)
        val raw = 0.1f + ratio * 4.9f
        val snapped = StarRatingUtils.roundTenth(raw)
        onStarsChanged(snapped)
    }

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .pointerInput(Unit) {
                    detectTapGestures { offset ->
                        trackWidthPx = size.width.toFloat().coerceAtLeast(1f)
                        updateFromOffset(offset.x)
                    }
                }
                .pointerInput(Unit) {
                    detectHorizontalDragGestures { change, _ ->
                        change.consume()
                        trackWidthPx = size.width.toFloat().coerceAtLeast(1f)
                        updateFromOffset(change.position.x)
                    }
                },
            contentAlignment = Alignment.CenterStart
        ) {
            val activePct = animatedFraction.coerceIn(0f, 1f)
            Canvas(modifier = Modifier.fillMaxSize()) {
                val trackY = size.height / 2f
                val trackRadius = 4.dp.toPx()
                val usableW = (size.width - 28.dp.toPx()).coerceAtLeast(1f)
                val startX = 14.dp.toPx()

                // Track background
                drawRoundRect(
                    color = if (colors.isDark) Color(0xFF232939) else Color(0xFFD7DCE8),
                    topLeft = Offset(startX, trackY - trackRadius),
                    size = Size(usableW, trackRadius * 2f),
                    cornerRadius = CornerRadius(trackRadius, trackRadius)
                )

                // Active fill
                val fillW = usableW * activePct
                if (fillW > 0f) {
                    drawRoundRect(
                        brush = Brush.horizontalGradient(
                            colors = listOf(colors.accentSecondary, colors.accentPrimary, colors.highlight),
                            startX = startX,
                            endX = startX + usableW
                        ),
                        topLeft = Offset(startX, trackY - trackRadius),
                        size = Size(fillW, trackRadius * 2f),
                        cornerRadius = CornerRadius(trackRadius, trackRadius)
                    )
                }

                // Thumb
                val thumbCenter = Offset(startX + fillW, trackY)
                drawCircle(
                    color = colors.accentPrimary.copy(alpha = 0.22f),
                    radius = 18.dp.toPx(),
                    center = thumbCenter
                )
                drawCircle(
                    color = Color(0xFF1B1F2B),
                    radius = 13.dp.toPx(),
                    center = thumbCenter
                )
                drawCircle(
                    color = colors.accentPrimary,
                    radius = 13.dp.toPx(),
                    center = thumbCenter,
                    style = Stroke(width = 2.dp.toPx())
                )
                drawCircle(
                    color = colors.accentPrimary,
                    radius = 8.dp.toPx(),
                    center = thumbCenter
                )
                drawCircle(
                    color = Color(0xFF141720),
                    radius = 3.2.dp.toPx(),
                    center = thumbCenter
                )
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 6.dp),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            ticks.forEach { (tickVal, label) ->
                val isLit = if (stars <= 0f) tickVal == 0.1f else stars >= tickVal - 0.05f
                Text(
                    text = label,
                    style = TabularNumSmall.copy(
                        fontSize = 10.5.sp,
                        fontWeight = if (isLit) FontWeight.Bold else FontWeight.Medium
                    ),
                    color = if (isLit) colors.accentPrimary else colors.textMuted
                )
            }
        }
    }
}

@Composable
fun VtuberCharacterCanvas(
    mood: VtuberMood,
    modifier: Modifier = Modifier
) {
    val infinite = rememberInfiniteTransition(label = "vtuber_idle")
    val phase by infinite.animateFloat(
        initialValue = 0f,
        targetValue = 6.283185f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 3200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "vtuber_phase"
    )
    var isBlinking by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(4100L)
            isBlinking = true
            delay(140L)
            isBlinking = false
        }
    }

    val yOffsetFactor = when (mood) {
        VtuberMood.MASTERPIECE -> -3.5f * kotlin.math.abs(sin(phase * 3.5f))
        VtuberMood.HAPPY -> -2.2f * sin(phase * 1.8f)
        VtuberMood.AVERAGE -> -1.2f * sin(phase)
        VtuberMood.BORED -> 2.5f + 1.1f * sin(phase * 0.8f)
        VtuberMood.TERRIBLE -> 0.8f * sin(phase * 16f)
        VtuberMood.IDLE -> -1.8f * sin(phase)
    }
    val xJitter = if (mood == VtuberMood.TERRIBLE) 1.2f * cos(phase * 19f) else 0f
    val rotDeg = when (mood) {
        VtuberMood.MASTERPIECE -> 1.6f * sin(phase * 3.5f)
        VtuberMood.HAPPY -> 1.1f * sin(phase * 1.8f)
        VtuberMood.AVERAGE -> 2.8f + 0.8f * sin(phase)
        VtuberMood.BORED -> -1.5f - 0.6f * sin(phase * 0.8f)
        VtuberMood.TERRIBLE -> 0.9f * sin(phase * 14f)
        VtuberMood.IDLE -> 0.4f * sin(phase)
    }

    Canvas(modifier = modifier) {
        val sx = size.width / 120f
        val sy = size.height / 112f

        fun p(x: Float, y: Float) = Offset(x * sx, y * sy)

        // Background mood FX
        if (mood == VtuberMood.MASTERPIECE) {
            val haloAlpha = 0.7f + 0.3f * sin(phase * 2f)
            drawOval(
                color = Color(0xFFE3C46B).copy(alpha = haloAlpha),
                topLeft = p(38f, 18.5f),
                size = Size(44f * sx, 11f * sy),
                style = Stroke(width = 2f * sx)
            )
            val starOffsets = listOf(16f to 34f, 103f to 29f, 98f to 67.5f, 22f to 71.5f)
            starOffsets.forEachIndexed { idx, (cx, cy) ->
                val pulse = 0.55f + 0.45f * sin(phase * 2.5f + idx)
                val r = 5.2f * pulse
                val path = Path().apply {
                    moveTo(cx * sx, (cy - r) * sy)
                    lineTo((cx + r * 0.3f) * sx, (cy - r * 0.3f) * sy)
                    lineTo((cx + r) * sx, cy * sy)
                    lineTo((cx + r * 0.3f) * sx, (cy + r * 0.3f) * sy)
                    lineTo(cx * sx, (cy + r) * sy)
                    lineTo((cx - r * 0.3f) * sx, (cy + r * 0.3f) * sy)
                    lineTo((cx - r) * sx, cy * sy)
                    lineTo((cx - r * 0.3f) * sx, (cy - r * 0.3f) * sy)
                    close()
                }
                drawPath(path, Color(0xFFF6E3A1).copy(alpha = pulse))
            }
        } else if (mood == VtuberMood.TERRIBLE) {
            val gloomColor = Color(0xFF8B5CF6).copy(alpha = 0.78f)
            listOf(18f, 26f, 94f, 102f).forEach { gx ->
                drawLine(
                    color = gloomColor,
                    start = p(gx, 14f),
                    end = p(gx, 42f),
                    strokeWidth = 2f * sx,
                    cap = StrokeCap.Round
                )
            }
        }

        translate(left = xJitter * sx, top = yOffsetFactor * sy) {
            rotate(degrees = rotDeg, pivot = p(60f, 108f)) {
                // Hair back silhouette
                val hairBack = Path().apply {
                    moveTo(28f * sx, 52f * sy)
                    cubicTo(24f * sx, 72f * sy, 22f * sx, 92f * sy, 26f * sx, 112f * sy)
                    lineTo(94f * sx, 112f * sy)
                    cubicTo(98f * sx, 92f * sy, 96f * sx, 72f * sy, 92f * sx, 52f * sy)
                    cubicTo(92f * sx, 24f * sy, 78f * sx, 14f * sy, 60f * sx, 14f * sy)
                    cubicTo(42f * sx, 14f * sy, 28f * sx, 24f * sy, 28f * sx, 52f * sy)
                    close()
                }
                drawPath(
                    hairBack,
                    Brush.verticalGradient(listOf(Color(0xFF282E42), Color(0xFF191D2A), Color(0xFF11141E)))
                )

                // Neck
                drawRoundRect(
                    color = Color(0xFFF8DAC8),
                    topLeft = p(53f, 75f),
                    size = Size(14f * sx, 14f * sy),
                    cornerRadius = CornerRadius(4f * sx, 4f * sx)
                )

                // Hoodie body
                val hoodie = Path().apply {
                    moveTo(20f * sx, 112f * sy)
                    cubicTo(22f * sx, 95f * sy, 36f * sx, 86f * sy, 51f * sx, 84f * sy)
                    lineTo(69f * sx, 84f * sy)
                    cubicTo(84f * sx, 86f * sy, 98f * sx, 95f * sy, 100f * sx, 112f * sy)
                    close()
                }
                drawPath(
                    hoodie,
                    Brush.verticalGradient(listOf(Color(0xFF212636), Color(0xFF12151F)))
                )
                // Gold hoodie strings & collar
                drawLine(Color(0xFFE3C46B), p(51f, 94f), p(51f, 109f), strokeWidth = 1.6f * sx, cap = StrokeCap.Round)
                drawLine(Color(0xFFE3C46B), p(69f, 94f), p(69f, 109f), strokeWidth = 1.6f * sx, cap = StrokeCap.Round)
                drawCircle(Color(0xFFE3C46B), radius = 2f * sx, center = p(51f, 109f))
                drawCircle(Color(0xFFE3C46B), radius = 2f * sx, center = p(69f, 109f))

                // Face
                val facePath = Path().apply {
                    moveTo(36f * sx, 47f * sy)
                    cubicTo(36f * sx, 33f * sy, 46f * sx, 27f * sy, 60f * sx, 27f * sy)
                    cubicTo(74f * sx, 27f * sy, 84f * sx, 33f * sy, 84f * sx, 47f * sy)
                    cubicTo(84f * sx, 63f * sy, 73f * sx, 77f * sy, 60f * sx, 79f * sy)
                    cubicTo(47f * sx, 77f * sy, 36f * sx, 63f * sy, 36f * sx, 47f * sy)
                    close()
                }
                drawPath(facePath, Color(0xFFFCE2D2))

                if (mood == VtuberMood.TERRIBLE) {
                    drawPath(
                        facePath,
                        Brush.verticalGradient(
                            colors = listOf(Color(0xBF4C1D95), Color.Transparent),
                            startY = 27f * sy,
                            endY = 55f * sy
                        )
                    )
                }

                // Blush
                if (mood == VtuberMood.MASTERPIECE || mood == VtuberMood.HAPPY || mood == VtuberMood.IDLE || mood == VtuberMood.AVERAGE) {
                    val blushAlpha = if (mood == VtuberMood.MASTERPIECE || mood == VtuberMood.HAPPY) 0.58f else 0.34f
                    drawOval(Color(0xFFF472B6).copy(alpha = blushAlpha), p(37.5f, 58f), Size(13f * sx, 6.8f * sy))
                    drawOval(Color(0xFFF472B6).copy(alpha = blushAlpha), p(69.5f, 58f), Size(13f * sx, 6.8f * sy))
                }

                // Eyes (both left=47.5, right=72.5)
                val eyeCenters = listOf(47.5f, 72.5f)
                eyeCenters.forEach { ex ->
                    if (isBlinking) {
                        drawLine(
                            color = Color(0xFF191D2A),
                            start = p(ex - 5.5f, 54.5f),
                            end = p(ex + 5.5f, 54.5f),
                            strokeWidth = 2.1f * sx,
                            cap = StrokeCap.Round
                        )
                    } else when (mood) {
                        VtuberMood.BORED -> {
                            drawOval(Color.White, p(ex - 5.2f, 52.5f), Size(10.4f * sx, 6.5f * sy))
                            drawCircle(Color(0xFFD9A83E), radius = 3.2f * sx, center = p(ex, 55f))
                            drawCircle(Color(0xFF2A1D0A), radius = 1.4f * sx, center = p(ex, 55f))
                            drawLine(Color(0xFF191D2A), p(ex - 5.8f, 52.6f), p(ex + 5.8f, 52.6f), strokeWidth = 2.2f * sx, cap = StrokeCap.Round)
                        }
                        VtuberMood.TERRIBLE -> {
                            drawOval(Color.White, p(ex - 5.6f, 48.5f), Size(11.2f * sx, 12.2f * sy))
                            drawCircle(Color(0xFF6D5CAE), radius = 3.6f * sx, center = p(ex, 55f))
                            drawCircle(Color(0xFF1E1B4B), radius = 1.5f * sx, center = p(ex, 55f))
                            drawCircle(Color.White, radius = 1.7f * sx, center = p(ex - 1.7f, 52.6f))
                            drawArc(
                                color = Color(0xFF93C5FD),
                                startAngle = 15f,
                                sweepAngle = 150f,
                                useCenter = false,
                                topLeft = p(ex - 5.5f, 57f),
                                size = Size(11f * sx, 6f * sy),
                                style = Stroke(width = 2.1f * sx, cap = StrokeCap.Round)
                            )
                            drawLine(Color(0xFF191D2A), p(ex - 5.8f, 49.5f), p(ex + 5.8f, 49.5f), strokeWidth = 2f * sx, cap = StrokeCap.Round)
                        }
                        else -> {
                            drawOval(Color.White, p(ex - 5.6f, 48f), Size(11.2f * sx, 12.4f * sy))
                            drawCircle(Color(0xFFD9A83E), radius = 4.6f * sx, center = p(ex, 54.6f))
                            if (mood == VtuberMood.MASTERPIECE) {
                                drawCircle(Color(0xFFFFF9DB), radius = 2.4f * sx, center = p(ex, 54.6f))
                            } else {
                                drawCircle(Color(0xFF2A1D0A), radius = 2.1f * sx, center = p(ex, 54.8f))
                            }
                            drawCircle(Color.White, radius = 1.6f * sx, center = p(ex - 1.7f, 52.4f))
                            drawLine(Color(0xFF191D2A), p(ex - 6f, 49.2f), p(ex + 6f, 49.2f), strokeWidth = 2.1f * sx, cap = StrokeCap.Round)
                        }
                    }

                    // Eyebrows
                    val browOffsetY = when (mood) {
                        VtuberMood.MASTERPIECE, VtuberMood.HAPPY -> -2f
                        VtuberMood.BORED -> 2f
                        else -> 0f
                    }
                    drawLine(
                        color = Color(0xFF1F2433),
                        start = p(ex - 5.2f, 44.5f + browOffsetY),
                        end = p(ex + 5.2f, 44.5f + browOffsetY + if (mood == VtuberMood.TERRIBLE) -2.2f else 0f),
                        strokeWidth = 1.8f * sx,
                        cap = StrokeCap.Round
                    )
                }

                // Mouth
                when (mood) {
                    VtuberMood.MASTERPIECE -> {
                        val m = Path().apply {
                            moveTo(52.5f * sx, 65.5f * sy)
                            quadraticTo(60f * sx, 75f * sy, 67.5f * sx, 65.5f * sy)
                            close()
                        }
                        drawPath(m, Color(0xFFC94A5A))
                    }
                    VtuberMood.HAPPY -> {
                        val m = Path().apply {
                            moveTo(54f * sx, 66f * sy)
                            quadraticTo(60f * sx, 72.5f * sy, 66f * sx, 66f * sy)
                            close()
                        }
                        drawPath(m, Color(0xFFD45B6A))
                    }
                    VtuberMood.BORED -> {
                        drawLine(Color(0xFF8C4E48), p(55.5f, 69f), p(64.5f, 69f), strokeWidth = 1.8f * sx, cap = StrokeCap.Round)
                    }
                    VtuberMood.TERRIBLE -> {
                        val m = Path().apply {
                            moveTo(53.5f * sx, 68.5f * sy)
                            quadraticTo(56.5f * sx, 65.5f * sy, 60f * sx, 68.5f * sy)
                            quadraticTo(63.5f * sx, 71.5f * sy, 66.5f * sx, 68.5f * sy)
                        }
                        drawPath(m, Color(0xFF7A2D38), style = Stroke(width = 1.9f * sx, cap = StrokeCap.Round))
                    }
                    else -> {
                        val m = Path().apply {
                            moveTo(55.5f * sx, 67.5f * sy)
                            quadraticTo(60f * sx, 70.5f * sy, 64.5f * sx, 67.5f * sy)
                        }
                        drawPath(m, Color(0xFF8C4E48), style = Stroke(width = 1.8f * sx, cap = StrokeCap.Round))
                    }
                }

                // Hair bangs
                val bangs = Path().apply {
                    moveTo(29f * sx, 44f * sy)
                    cubicTo(31f * sx, 24f * sy, 44f * sx, 15f * sy, 60f * sx, 15f * sy)
                    cubicTo(76f * sx, 15f * sy, 89f * sx, 24f * sy, 91f * sx, 44f * sy)
                    lineTo(86f * sx, 48f * sy)
                    cubicTo(83f * sx, 38f * sy, 77f * sx, 33f * sy, 73f * sx, 42f * sy)
                    cubicTo(68f * sx, 32f * sy, 62f * sx, 34f * sy, 60f * sx, 44f * sy)
                    cubicTo(56f * sx, 34f * sy, 50f * sx, 32f * sy, 45f * sx, 43f * sy)
                    cubicTo(42f * sx, 35f * sy, 37f * sx, 37f * sy, 34f * sx, 48f * sy)
                    close()
                }
                drawPath(
                    bangs,
                    Brush.verticalGradient(listOf(Color(0xFF282E42), Color(0xFF191D2A), Color(0xFF11141E)))
                )

                // Hairpins
                drawLine(Color(0xFFE3C46B), p(76f, 30f), p(84f, 33f), strokeWidth = 2f * sx, cap = StrokeCap.Round)
                drawLine(Color(0xFFE3C46B), p(74.5f, 34f), p(82.5f, 37f), strokeWidth = 2f * sx, cap = StrokeCap.Round)

                // Headphones
                val bandPath = Path().apply {
                    moveTo(27f * sx, 52f * sy)
                    cubicTo(27f * sx, 24f * sy, 40f * sx, 12f * sy, 60f * sx, 12f * sy)
                    cubicTo(80f * sx, 12f * sy, 93f * sx, 24f * sy, 93f * sx, 52f * sy)
                }
                drawPath(bandPath, Color(0xFF1C202E), style = Stroke(width = 5.5f * sx, cap = StrokeCap.Round))
                drawPath(bandPath, Color(0xFFE3C46B), style = Stroke(width = 1.6f * sx, cap = StrokeCap.Round))

                listOf(21f, 88f).forEachIndexed { idx, rx ->
                    drawRoundRect(
                        color = Color(0xFF181C27),
                        topLeft = p(rx, 45f),
                        size = Size(11f * sx, 22f * sy),
                        cornerRadius = CornerRadius(5.5f * sx, 5.5f * sx)
                    )
                    drawRoundRect(
                        color = Color(0xFFE3C46B),
                        topLeft = p(rx, 45f),
                        size = Size(11f * sx, 22f * sy),
                        cornerRadius = CornerRadius(5.5f * sx, 5.5f * sx),
                        style = Stroke(width = 1.8f * sx)
                    )
                    val cx = if (idx == 0) 26.5f else 93.5f
                    drawCircle(
                        color = Color(0xFFE3C46B).copy(alpha = 0.85f),
                        radius = 3.2f * sx,
                        center = p(cx, 56f),
                        style = Stroke(width = 1.2f * sx)
                    )
                }
            }
        }
    }
}

@Composable
fun VtuberConfettiBurstOverlay(
    burstTrigger: Int,
    modifier: Modifier = Modifier
) {
    if (burstTrigger <= 0) return
    val colors = AppTheme.colors
    var progress by remember(burstTrigger) { mutableFloatStateOf(0f) }

    LaunchedEffect(burstTrigger) {
        val start = System.nanoTime()
        val durationNs = 680_000_000L
        while (true) {
            val elapsed = System.nanoTime() - start
            if (elapsed >= durationNs) {
                progress = 1f
                break
            }
            progress = (elapsed.toFloat() / durationNs.toFloat()).coerceIn(0f, 1f)
            delay(16L)
        }
    }

    if (progress < 1f) {
        val palette = listOf(colors.accentPrimary, colors.highlight, Color.White, colors.accentSecondary)
        Canvas(modifier = modifier.fillMaxWidth().height(56.dp)) {
            val cx = size.width / 2f
            val cy = size.height / 2f
            for (i in 0 until 18) {
                val angle = (2.0 * Math.PI * i) / 18.0
                val dist = (38f + (i % 4) * 18f) * progress
                val px = cx + (cos(angle) * dist).toFloat()
                val py = cy + (sin(angle) * dist - 14f * progress).toFloat()
                drawCircle(
                    color = palette[i % palette.size].copy(alpha = (1f - progress).coerceIn(0f, 1f)),
                    radius = (4.5f - 2.5f * progress).coerceAtLeast(1f).dp.toPx(),
                    center = Offset(px, py)
                )
            }
        }
    }
}
