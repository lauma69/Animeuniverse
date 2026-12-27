package com.example.ui.components

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.example.ui.theme.AppTheme
import com.example.ui.theme.MicroUpperLabel
import com.example.ui.widgets.AppCard
import com.example.ui.widgets.AppSecondaryButton

@Composable
fun OfficialDetailTrailerSection(
    animeId: Int,
    animeTitle: String,
    trailerId: String,
    thumbnailUrl: String?,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val context = LocalContext.current
    val safeVideoId = trailerId.trim()
    val fallbackThumbUrl = "https://i.ytimg.com/vi/$safeVideoId/hqdefault.jpg"
    val primaryThumbUrl = thumbnailUrl?.trim()?.takeIf { it.startsWith("https://", ignoreCase = true) } ?: fallbackThumbUrl

    var isPlaying by rememberSaveable(animeId, safeVideoId) { mutableStateOf(false) }
    var embedFailed by rememberSaveable(animeId, safeVideoId) { mutableStateOf(false) }
    var thumbStage by rememberSaveable(animeId, safeVideoId) { mutableIntStateOf(0) }

    val activeThumbUrl = when (thumbStage) {
        0 -> primaryThumbUrl
        1 -> if (fallbackThumbUrl != primaryThumbUrl) fallbackThumbUrl else null
        else -> null
    }

    AppCard(
        shape = RoundedCornerShape(24.dp),
        modifier = modifier
            .fillMaxWidth()
            .testTag("detail_official_trailer_section")
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Official Trailer",
                    style = MicroUpperLabel.copy(
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.6.sp
                    ),
                    color = colors.accentPrimary
                )
            }

            when {
                embedFailed -> {
                    Surface(
                        shape = RoundedCornerShape(18.dp),
                        color = colors.elevatedSurface.copy(alpha = 0.72f),
                        border = BorderStroke(1.dp, colors.borderSubtle),
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f)
                            .testTag("detail_trailer_fallback_card")
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(horizontal = 20.dp, vertical = 16.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Filled.ErrorOutline,
                                contentDescription = "Trailer unavailable",
                                tint = colors.accentPrimary,
                                modifier = Modifier.size(28.dp)
                            )
                            Text(
                                text = "This trailer is unavailable or embedding is disabled.",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                textAlign = TextAlign.Center
                            )
                            AppSecondaryButton(
                                text = "Watch on YouTube",
                                onClick = {
                                    val watchUri = Uri.parse("https://www.youtube.com/watch?v=$safeVideoId")
                                    runCatching {
                                        context.startActivity(Intent(Intent.ACTION_VIEW, watchUri))
                                    }
                                },
                                modifier = Modifier.testTag("detail_trailer_watch_youtube_button")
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
                            .clip(RoundedCornerShape(18.dp))
                            .border(1.dp, colors.borderSubtle, RoundedCornerShape(18.dp))
                            .testTag("detail_trailer_youtube_player")
                    )
                }
                else -> {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f)
                            .clip(RoundedCornerShape(18.dp))
                            .border(1.dp, colors.borderSubtle, RoundedCornerShape(18.dp))
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(
                                        colors.elevatedSurface,
                                        colors.cardBackground
                                    )
                                )
                            )
                            .pointerHoverIcon(PointerIcon.Hand)
                            .clickable { isPlaying = true }
                            .testTag("detail_trailer_play_button"),
                        contentAlignment = Alignment.Center
                    ) {
                        if (activeThumbUrl != null) {
                            AsyncImage(
                                model = activeThumbUrl,
                                contentDescription = "$animeTitle Official Trailer thumbnail",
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
                                            Color.Black.copy(alpha = 0.16f),
                                            Color.Black.copy(alpha = 0.50f)
                                        )
                                    )
                                )
                        )

                        Surface(
                            shape = CircleShape,
                            color = colors.accentPrimary,
                            shadowElevation = 8.dp,
                            modifier = Modifier.size(60.dp)
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    imageVector = Icons.Filled.PlayArrow,
                                    contentDescription = "Play Official Trailer",
                                    tint = colors.onAccentPrimary,
                                    modifier = Modifier.size(34.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun YouTubeLazyTrailerPlayer(
    videoId: String,
    onRenderError: () -> Unit,
    modifier: Modifier = Modifier
) {
    val safeVideoId = videoId.trim()
    val context = LocalContext.current
    val embedOrigin = "https://${context.packageName.lowercase().replace('_', '-')}.app"
    val mainHandler = remember { Handler(Looper.getMainLooper()) }

    var fullscreenView by remember { mutableStateOf<View?>(null) }
    var fullscreenCallback by remember { mutableStateOf<WebChromeClient.CustomViewCallback?>(null) }

    val exitFullscreen = remember {
        {
            runCatching { fullscreenCallback?.onCustomViewHidden() }
            fullscreenCallback = null
            fullscreenView = null
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            runCatching { fullscreenCallback?.onCustomViewHidden() }
            fullscreenCallback = null
            fullscreenView = null
        }
    }

    // Official YouTube IFrame Player API hosted under a valid HTTPS app origin so YouTube
    // always receives a valid HTTP Referer (prevents YouTube Error 153 in Android WebView).
    val html = """
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
          <meta name="referrer" content="strict-origin-when-cross-origin">
          <style>
            html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
            #player, iframe { width: 100%; height: 100%; border: 0; display: block; }
          </style>
        </head>
        <body>
          <div id="player"></div>
          <script>
            var videoId = "$safeVideoId";
            var originUrl = "$embedOrigin";
            var fallbackLoaded = false;

            function loadDirectIframe() {
              if (fallbackLoaded) return;
              fallbackLoaded = true;
              var wrap = document.getElementById('player');
              if (!wrap) return;
              wrap.innerHTML = '<iframe ' +
                'src="https://www.youtube.com/embed/' + videoId + '?autoplay=1&playsinline=1&rel=0&modestbranding=1&fs=1&enablejsapi=1&origin=' + encodeURIComponent(originUrl) + '" ' +
                'referrerpolicy="strict-origin-when-cross-origin" ' +
                'allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen" ' +
                'allowfullscreen></iframe>';
            }

            window.onYouTubeIframeAPIReady = function() {
              try {
                new YT.Player('player', {
                  width: '100%',
                  height: '100%',
                  videoId: videoId,
                  host: 'https://www.youtube.com',
                  playerVars: {
                    autoplay: 1,
                    playsinline: 1,
                    rel: 0,
                    modestbranding: 1,
                    fs: 1,
                    enablejsapi: 1,
                    origin: originUrl,
                    widget_referrer: originUrl
                  },
                  events: {
                    onReady: function(ev) {
                      try { ev.target.playVideo(); } catch (e) {}
                    },
                    onError: function(ev) {
                      if (window.AndroidYT && typeof window.AndroidYT.onPlayerError === 'function') {
                        window.AndroidYT.onPlayerError(Number(ev && ev.data ? ev.data : -1));
                      }
                    }
                  }
                });
              } catch (e) {
                loadDirectIframe();
              }
            };

            var tag = document.createElement('script');
            tag.src = 'https://www.youtube.com/iframe_api';
            tag.onerror = loadDirectIframe;
            document.head.appendChild(tag);

            setTimeout(function() {
              if (!window.YT || !window.YT.Player) {
                loadDirectIframe();
              }
            }, 3500);
          </script>
        </body>
        </html>
    """.trimIndent()

    AndroidView(
        factory = { ctx ->
            WebView(ctx).apply {
                setBackgroundColor(android.graphics.Color.BLACK)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.databaseEnabled = true
                settings.allowContentAccess = true
                settings.javaScriptCanOpenWindowsAutomatically = true
                settings.mediaPlaybackRequiresUserGesture = false
                settings.loadWithOverviewMode = true
                settings.useWideViewPort = true
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                // Strip "; wv" token so YouTube mobile player treats WebView like standard Chrome Mobile
                settings.userAgentString = settings.userAgentString.replace("; wv", "")

                runCatching {
                    val cookieManager = CookieManager.getInstance()
                    cookieManager.setAcceptCookie(true)
                    cookieManager.setAcceptThirdPartyCookies(this, true)
                }

                addJavascriptInterface(
                    object {
                        @JavascriptInterface
                        fun onPlayerError(errorCode: Int) {
                            // 100 = not found, 101/150/152/153 = owner/embed restricted
                            if (errorCode in setOf(2, 5, 100, 101, 150, 152, 153)) {
                                mainHandler.post { onRenderError() }
                            }
                        }
                    },
                    "AndroidYT"
                )

                webChromeClient = object : WebChromeClient() {
                    override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                        if (view == null) {
                            callback?.onCustomViewHidden()
                            return
                        }
                        mainHandler.post {
                            if (fullscreenView != null) {
                                runCatching { fullscreenCallback?.onCustomViewHidden() }
                            }
                            fullscreenView = view
                            fullscreenCallback = callback
                        }
                    }

                    override fun onHideCustomView() {
                        mainHandler.post {
                            exitFullscreen()
                        }
                    }
                }
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val uri = request?.url ?: return false
                        val host = uri.host?.lowercase().orEmpty()
                        val isAllowedInFrame =
                            host.endsWith("youtube.com") ||
                            host.endsWith("youtube-nocookie.com") ||
                            host.endsWith("ytimg.com") ||
                            host.endsWith("googlevideo.com") ||
                            host.endsWith("gstatic.com") ||
                            host.endsWith("google.com") ||
                            host == context.packageName.lowercase().replace('_', '-') + ".app"

                        // If user taps "Watch on YouTube" logo inside player, open YouTube app/browser
                        if (request.isForMainFrame && (host.endsWith("youtube.com") || host == "youtu.be") && !uri.path.orEmpty().startsWith("/embed")) {
                            runCatching {
                                ctx.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            }
                            return true
                        }
                        if (!isAllowedInFrame && request.isForMainFrame) {
                            runCatching {
                                ctx.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            }
                            return true
                        }
                        return false
                    }

                    override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                        runCatching {
                            view?.stopLoading()
                            view?.destroy()
                        }
                        mainHandler.post { onRenderError() }
                        return true
                    }
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    runCatching {
                        setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
                    }
                }
                loadDataWithBaseURL("$embedOrigin/", html, "text/html", "UTF-8", null)
            }
        },
        onRelease = { webView ->
            exitFullscreen()
            runCatching {
                webView.removeJavascriptInterface("AndroidYT")
                webView.stopLoading()
                webView.loadUrl("about:blank")
                webView.onPause()
                webView.removeAllViews()
                webView.destroy()
            }
        },
        modifier = modifier
    )

    val fsView = fullscreenView
    if (fsView != null) {
        Dialog(
            onDismissRequest = { exitFullscreen() },
            properties = DialogProperties(
                usePlatformDefaultWidth = false,
                decorFitsSystemWindows = false
            )
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black)
            ) {
                AndroidView(
                    factory = { ctx ->
                        FrameLayout(ctx).apply {
                            (fsView.parent as? ViewGroup)?.removeView(fsView)
                            addView(
                                fsView,
                                FrameLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT
                                )
                            )
                        }
                    },
                    onRelease = { container ->
                        container.removeAllViews()
                    },
                    modifier = Modifier.fillMaxSize()
                )
            }
        }
    }
}
