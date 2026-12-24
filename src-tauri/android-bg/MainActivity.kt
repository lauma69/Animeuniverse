package com.animeuniverse.app

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class MainActivity : TauriActivity() {
    companion object {
        private const val REQ_CODE_POST_NOTIFICATIONS = 7001
        private const val PREFS_NAME = "anime_universe_notif_bridge"
        private const val KEY_HAS_USER_RESPONDED_ONCE = "has_user_responded_post_notifications_v2"
        const val OAUTH_REDIRECT_SCHEME = "com.animeuniverse.app"
        const val OAUTH_REDIRECT_HOST = "auth-callback"
        const val OAUTH_REDIRECT_URI = "$OAUTH_REDIRECT_SCHEME://$OAUTH_REDIRECT_HOST"
        private val NEXT_NOTIF_ID = AtomicInteger(10000)
        private val APP_IN_FOREGROUND = AtomicBoolean(false)
        @Volatile
        private var activeInstanceRef: WeakReference<MainActivity>? = null

        fun isAppInForeground(): Boolean = APP_IN_FOREGROUND.get()

        fun notifyForegroundAlertToWebView(payload: JSONObject) {
            runCatching {
                val instance = activeInstanceRef?.get() ?: return
                val jsonLiteral = JSONObject.quote(payload.toString())
                instance.runOnUiThread {
                    instance.activeWebView?.evaluateJavascript(
                        "window.__onAnimeNativeForegroundAlert && window.__onAnimeNativeForegroundAlert(JSON.parse($jsonLiteral));",
                        null
                    )
                }
            }
        }

        fun notifyActiveWebViewOfRotatedSession() {
            runCatching {
                activeInstanceRef?.get()?.notifyWebViewNativeSessionIfPresent()
            }
        }
    }

    private var activeWebView: WebView? = null
    private var autoPromptDispatchedThisLaunch: Boolean = false
    private var lastReportedPermissionStatus: String? = null
    private var lastFcmSyncKey: String = ""
    private var lastFcmSyncAtMs: Long = 0L
    @Volatile
    private var pendingOAuthCallbackUrl: String = ""
    private val credentialExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        activeInstanceRef = WeakReference(this)
        runCatching { captureNotificationClickIntent(intent) }
        runCatching { captureOAuthCallbackIntent(intent) }
        runCatching {
            addOnNewIntentListener { newIntent ->
                runCatching {
                    setIntent(newIntent)
                    captureNotificationClickIntent(newIntent)
                    captureOAuthCallbackIntent(newIntent)
                }
            }
        }
        val runStartupInit = {
            Thread({
                runCatching { AnimeNotifScheduler.ensureChannels(applicationContext) }
                runCatching { AnimeFirebaseMessagingService.ensureFirebaseInitialized(applicationContext) }
                runCatching { AnimeNotifScheduler.schedulePeriodic(applicationContext) }
                runCatching { refreshFcmPushTokenIfAvailable() }
            }, "au-tauri-startup-bg").start()
        }
        runCatching {
            window?.decorView?.post { runStartupInit() }
        }.onFailure {
            runStartupInit()
        }

        // Proactively ask for real Android 13+ POST_NOTIFICATIONS runtime permission on launch
        // once the Activity window is attached, so the OS dialog always appears on fresh installs.
        runCatching {
            window?.decorView?.postDelayed({
                requestNotificationPermissionIfNeededOnLaunch()
            }, 900L)
        }
    }

    private fun requestNotificationPermissionIfNeededOnLaunch() {
        if (autoPromptDispatchedThisLaunch) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        runCatching {
            val runtimeGranted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (runtimeGranted) return

            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val respondedBefore = prefs.getBoolean(KEY_HAS_USER_RESPONDED_ONCE, false)
            val showRationale = runCatching {
                ActivityCompat.shouldShowRequestPermissionRationale(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                )
            }.getOrDefault(false)

            // Ask immediately on first launch (or when Android still allows showing rationale).
            if (!respondedBefore || showRationale) {
                autoPromptDispatchedThisLaunch = true
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_CODE_POST_NOTIFICATIONS
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        activeInstanceRef = WeakReference(this)
        APP_IN_FOREGROUND.set(true)
        // Immediately notify WebView if background workers rotated the JWT or user changed OS notification settings
        runCatching {
            val oauthCallback = pendingOAuthCallbackUrl
            if (oauthCallback.isNotEmpty()) {
                dispatchOAuthCallbackToWebView(oauthCallback)
            }
            notifyWebViewNativeSessionIfPresent()
            AnimeNotifScheduler.ensureChannels(applicationContext)
            refreshFcmPushTokenIfAvailable()
            val status = resolveCurrentOsPermissionStatus()
            val becameGranted = status == "granted" && lastReportedPermissionStatus != "granted"
            lastReportedPermissionStatus = status
            notifyWebViewPermissionChanged(status)
            if (becameGranted) {
                AnimeNotifScheduler.schedulePeriodic(applicationContext)
                AnimeNotifScheduler.triggerImmediateCheck(applicationContext)
            }
        }
    }

    override fun onPause() {
        APP_IN_FOREGROUND.set(false)
        super.onPause()
    }

    override fun onStop() {
        APP_IN_FOREGROUND.set(false)
        super.onStop()
        // Ensure background polling worker is armed when app moves to background
        runCatching {
            if (resolveCurrentOsPermissionStatus() == "granted") {
                AnimeNotifScheduler.schedulePeriodic(applicationContext)
                AnimeNotifScheduler.scheduleNextFastPoll(applicationContext, 20L)
            }
        }
    }

    override fun onDestroy() {
        if (activeInstanceRef?.get() === this) {
            activeInstanceRef = null
        }
        APP_IN_FOREGROUND.set(false)
        runCatching { credentialExecutor.shutdownNow() }
        super.onDestroy()
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        activeWebView = webView
        runCatching {
            webView.addJavascriptInterface(AnimeAndroidNotifBridge(this), "AnimeNativeBridge")
        }
    }

    @Suppress("DEPRECATION")
    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_CODE_POST_NOTIFICATIONS) {
            runCatching {
                // Only mark responded AFTER Android actually returned a result from the dialog
                if (permissions.isNotEmpty() || grantResults.isNotEmpty()) {
                    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putBoolean(KEY_HAS_USER_RESPONDED_ONCE, true)
                        .apply()
                }
                val status = resolveCurrentOsPermissionStatus()
                lastReportedPermissionStatus = status
                notifyWebViewPermissionResult(status)
                notifyWebViewPermissionChanged(status)
                if (status == "granted") {
                    AnimeNotifScheduler.schedulePeriodic(applicationContext)
                    AnimeNotifScheduler.triggerImmediateCheck(applicationContext)
                }
            }
        }
    }

    fun resolveCurrentOsPermissionStatus(): String {
        return runCatching {
            AnimeNotifScheduler.ensureChannels(applicationContext)
            val areEnabledInManager = runCatching {
                NotificationManagerCompat.from(applicationContext).areNotificationsEnabled()
            }.getOrDefault(false)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val runtimeGranted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED

                if (runtimeGranted && areEnabledInManager) {
                    return@runCatching "granted"
                }
                if (runtimeGranted && !areEnabledInManager) {
                    return@runCatching "denied"
                }

                val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val respondedBefore = prefs.getBoolean(KEY_HAS_USER_RESPONDED_ONCE, false)
                val showRationale = runCatching {
                    ActivityCompat.shouldShowRequestPermissionRationale(
                        this,
                        Manifest.permission.POST_NOTIFICATIONS
                    )
                }.getOrDefault(false)
                if (!respondedBefore || showRationale) "prompt" else "denied"
            } else {
                if (areEnabledInManager) "granted" else "denied"
            }
        }.getOrDefault("prompt")
    }

    fun triggerNativePermissionRequest() {
        runOnUiThread {
            runCatching {
                AnimeNotifScheduler.ensureChannels(applicationContext)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val runtimeGranted = ContextCompat.checkSelfPermission(
                        this,
                        Manifest.permission.POST_NOTIFICATIONS
                    ) == PackageManager.PERMISSION_GRANTED

                    if (runtimeGranted) {
                        val status = resolveCurrentOsPermissionStatus()
                        notifyWebViewPermissionResult(status)
                        notifyWebViewPermissionChanged(status)
                        return@runCatching
                    }

                    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    val respondedBefore = prefs.getBoolean(KEY_HAS_USER_RESPONDED_ONCE, false)
                    val showRationale = runCatching {
                        ActivityCompat.shouldShowRequestPermissionRationale(
                            this,
                            Manifest.permission.POST_NOTIFICATIONS
                        )
                    }.getOrDefault(false)

                    // Only skip the runtime dialog if Android previously returned a real denial
                    // and now refuses to show the rationale dialog again.
                    if (respondedBefore && !showRationale) {
                        notifyWebViewPermissionResult("denied")
                        return@runCatching
                    }

                    ActivityCompat.requestPermissions(
                        this,
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQ_CODE_POST_NOTIFICATIONS
                    )
                } else {
                    val status = resolveCurrentOsPermissionStatus()
                    notifyWebViewPermissionResult(status)
                    notifyWebViewPermissionChanged(status)
                }
            }.onFailure {
                notifyWebViewPermissionResult("denied")
            }
        }
    }

    fun launchAppNotificationSettings(): Boolean {
        runOnUiThread {
            runCatching {
                val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                        putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                }
                startActivity(intent)
            }.onFailure {
                runCatching {
                    val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(fallback)
                }
            }
        }
        return true
    }

    fun postDirectLocalNotification(title: String, body: String, type: String = "message"): Boolean {
        if (resolveCurrentOsPermissionStatus() != "granted") {
            return false
        }
        return runCatching {
            if (APP_IN_FOREGROUND.get() && type.trim().lowercase() != "system") {
                return@runCatching false
            }
            AnimeNotifScheduler.ensureChannels(applicationContext)
            val notifIdInt = NEXT_NOTIF_ID.incrementAndGet()
            val launchIntent = (applicationContext.packageManager.getLaunchIntentForPackage(packageName)
                ?: Intent(applicationContext, MainActivity::class.java)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                putExtra("notification_id", "local_${notifIdInt}_${System.currentTimeMillis()}")
                putExtra("target_screen", "notifications")
                putExtra("type", type)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pendingIntent = PendingIntent.getActivity(
                applicationContext,
                notifIdInt,
                launchIntent,
                flags
            )
            val cleanTitle = title.trim().ifEmpty { "Anime Universe" }
            val cleanBody = body.trim().ifEmpty { "You have a new notification." }
            val channelId = AnimeNotifScheduler.channelForType(type)
            val smallIconRes = AnimeNotifScheduler.resolveSmallIcon(applicationContext)

            val notification = NotificationCompat.Builder(applicationContext, channelId)
                .setSmallIcon(smallIconRes)
                .setContentTitle(cleanTitle)
                .setContentText(cleanBody)
                .setStyle(NotificationCompat.BigTextStyle().bigText(cleanBody))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setOnlyAlertOnce(false)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build()

            NotificationManagerCompat.from(applicationContext).notify(notifIdInt, notification)
            true
        }.getOrDefault(false)
    }

    fun readAuthSessionFromFilesDir(): String {
        return runCatching {
            synchronized(AnimeNotifScheduler.SESSION_REFRESH_LOCK) {
                val file = File(applicationContext.filesDir, "notif_session.json")
                if (!file.exists()) return@synchronized ""
                file.readText().trim()
            }
        }.getOrDefault("")
    }

    private fun notifyWebViewNativeSessionIfPresent() {
        val raw = readAuthSessionFromFilesDir()
        if (raw.isEmpty() || !raw.startsWith("{")) return
        val jsonLiteral = JSONObject.quote(raw)
        runOnUiThread {
            activeWebView?.evaluateJavascript(
                "window.__onAnimeNativeSessionSynced && window.__onAnimeNativeSessionSynced(JSON.parse($jsonLiteral));",
                null
            )
        }
    }

    fun writeAuthSessionToFilesDir(
        supabaseUrl: String,
        anonKey: String,
        accessToken: String,
        refreshToken: String,
        userId: String
    ): Boolean {
        return runCatching {
            var preservedNewerNative = false
            synchronized(AnimeNotifScheduler.SESSION_REFRESH_LOCK) {
                val sessionFile = File(applicationContext.filesDir, "notif_session.json")
                if (sessionFile.exists()) {
                    val existing = runCatching { JSONObject(sessionFile.readText()) }.getOrNull()
                    if (existing != null && existing.optString("user_id").trim() == userId.trim()) {
                        val existingExp = AnimeNotifScheduler.extractJwtExp(existing.optString("access_token"))
                        val incomingExp = AnimeNotifScheduler.extractJwtExp(accessToken)
                        // Never overwrite a strictly newer JWT rotated by background workers with a stale WebView JWT!
                        if (existingExp > incomingExp && existing.optString("access_token").isNotBlank()) {
                            preservedNewerNative = true
                        }
                    }
                }
                if (!preservedNewerNative) {
                    val payload = JSONObject().apply {
                        put("supabase_url", supabaseUrl.trimEnd('/'))
                        put("anon_key", anonKey)
                        put("access_token", accessToken)
                        put("refresh_token", refreshToken)
                        put("user_id", userId)
                        put("updated_at", System.currentTimeMillis())
                    }
                    sessionFile.writeText(payload.toString())
                }
            }
            if (preservedNewerNative) {
                notifyWebViewNativeSessionIfPresent()
            }
            if (resolveCurrentOsPermissionStatus() == "granted") {
                AnimeNotifScheduler.schedulePeriodic(applicationContext)
            }
            val existingToken = readStoredPushToken()
            val nowMs = System.currentTimeMillis()
            val syncKey = "${userId.trim()}|$existingToken"
            if (existingToken.isNotEmpty() && (syncKey != lastFcmSyncKey || nowMs - lastFcmSyncAtMs > 30L * 60L * 1000L)) {
                lastFcmSyncKey = syncKey
                lastFcmSyncAtMs = nowMs
                runCatching {
                    AnimeFirebaseMessagingService.syncTokenToSupabaseInBackground(applicationContext, existingToken)
                }
            }
            if (existingToken.isEmpty()) {
                refreshFcmPushTokenIfAvailable()
            }
            true
        }.getOrDefault(false)
    }

    fun clearAuthSessionInFilesDir(): Boolean {
        return runCatching {
            synchronized(AnimeNotifScheduler.SESSION_REFRESH_LOCK) {
                val file = File(applicationContext.filesDir, "notif_session.json")
                if (file.exists()) file.delete()
            }
            true
        }.getOrDefault(false)
    }

    fun writeLocalPrefsToFilesDir(
        masterEnabled: Boolean,
        messagesEnabled: Boolean,
        updatesEnabled: Boolean,
        remindersEnabled: Boolean,
        osPermissionStatus: String
    ): Boolean {
        return runCatching {
            val payload = JSONObject().apply {
                put("master_enabled", masterEnabled)
                put("messages_enabled", messagesEnabled)
                put("updates_enabled", updatesEnabled)
                put("reminders_enabled", remindersEnabled)
                put("os_permission_status", osPermissionStatus)
            }
            File(applicationContext.filesDir, "notif_prefs.json").writeText(payload.toString())
            true
        }.getOrDefault(false)
    }

    fun mergeSeenIdsInFilesDir(idsJson: String): Boolean {
        return runCatching {
            val incoming = JSONArray(idsJson)
            if (incoming.length() == 0) return true
            val seenFile = File(applicationContext.filesDir, "seen_notifs.json")
            val seen = LinkedHashSet<String>()
            if (seenFile.exists()) {
                runCatching {
                    val existing = JSONArray(seenFile.readText())
                    for (i in 0 until existing.length()) {
                        val s = existing.optString(i).trim()
                        if (s.isNotEmpty()) seen.add(s)
                    }
                }
            }
            for (i in 0 until incoming.length()) {
                val s = incoming.optString(i).trim()
                if (s.isNotEmpty()) seen.add(s)
            }
            val out = JSONArray()
            seen.toList().takeLast(400).forEach { out.put(it) }
            seenFile.writeText(out.toString())
            true
        }.getOrDefault(false)
    }

    private fun notifyWebViewPermissionResult(status: String) {
        val safeStatus = status.replace("'", "")
        runOnUiThread {
            activeWebView?.evaluateJavascript(
                "window.__onAnimeNativeNotifPermResult && window.__onAnimeNativeNotifPermResult('$safeStatus');",
                null
            )
        }
    }

    private fun notifyWebViewPermissionChanged(status: String) {
        val safeStatus = status.replace("'", "")
        runOnUiThread {
            activeWebView?.evaluateJavascript(
                "window.__onAnimeNativeNotifPermChanged && window.__onAnimeNativeNotifPermChanged('$safeStatus');",
                null
            )
        }
    }

    private fun captureNotificationClickIntent(incomingIntent: Intent?) {
        val extras = incomingIntent?.extras ?: return
        val notificationId = extras.getString("notification_id")
            ?: extras.getString("google.message_id")
            ?: return
        val screen = extras.getString("screen")
            ?: extras.getString("target_screen")
            ?: "notifications"
        val targetScreen = extras.getString("target_screen") ?: screen
        val subtab = extras.getString("subtab") ?: ""
        val topic = extras.getString("topic") ?: "general"
        val animeId = extras.getString("anime_id")
            ?: extras.getInt("anime_id", 0).takeIf { it > 0 }?.toString()
            ?: ""
        val animeTitle = extras.getString("anime_title") ?: ""
        val commentId = extras.getString("comment_id") ?: ""
        val threadId = extras.getString("thread_id") ?: ""
        val replyId = extras.getString("reply_id") ?: ""
        val messageId = extras.getString("message_id") ?: ""
        val parentMessageId = extras.getString("parent_message_id") ?: ""
        val type = extras.getString("type") ?: "message"

        runCatching {
            val payload = JSONObject().apply {
                put("notification_id", notificationId)
                put("screen", screen)
                put("target_screen", targetScreen)
                put("subtab", subtab)
                put("topic", topic)
                put("anime_id", animeId)
                put("anime_title", animeTitle)
                put("comment_id", commentId)
                put("thread_id", threadId)
                put("reply_id", replyId)
                put("message_id", messageId)
                put("parent_message_id", parentMessageId)
                put("type", type)
                put("clicked_at", System.currentTimeMillis())
            }
            val file = File(applicationContext.filesDir, "pending_notif_click.json")
            file.writeText(payload.toString())

            // If WebView is already live (app backgrounded/foregrounded), route immediately
            val jsonLiteral = JSONObject.quote(payload.toString())
            runOnUiThread {
                activeWebView?.evaluateJavascript(
                    "window.__onAnimeNativeNotifClick && window.__onAnimeNativeNotifClick(JSON.parse($jsonLiteral));",
                    null
                )
            }
        }
    }

    fun readStoredPushToken(): String {
        return runCatching {
            val file = File(applicationContext.filesDir, "device_push_token.json")
            if (!file.exists()) return@runCatching ""
            val raw = file.readText().trim()
            if (raw.startsWith("{")) {
                JSONObject(raw).optString("token", "").trim()
            } else {
                raw
            }
        }.getOrDefault("")
    }

    fun getSharedDeviceId(): String {
        return runCatching {
            val file = File(applicationContext.filesDir, "device_id.txt")
            if (file.exists()) {
                val existing = file.readText().trim()
                if (existing.isNotEmpty()) return@runCatching existing
            }
            val aid = runCatching {
                Settings.Secure.getString(applicationContext.contentResolver, Settings.Secure.ANDROID_ID)
            }.getOrNull()?.trim().orEmpty()
            val generated = if (aid.isNotEmpty()) "and_$aid" else "and_${System.currentTimeMillis()}"
            runCatching { file.writeText(generated) }
            generated
        }.getOrDefault("")
    }

    fun setSharedDeviceId(deviceId: String): Boolean {
        val clean = deviceId.trim()
        if (clean.isEmpty()) return false
        return runCatching {
            File(applicationContext.filesDir, "device_id.txt").writeText(clean)
            true
        }.getOrDefault(false)
    }

    fun getFcmDiagnosticsJson(): String {
        return runCatching {
            val token = readStoredPushToken()
            JSONObject().apply {
                put("bridge_version", "2.63.0")
                put("has_token", token.isNotEmpty())
                put("token", token)
                put("device_id", getSharedDeviceId())
                put("firebase_init", AnimeFirebaseMessagingService.firebaseInitialized)
                put("last_error", AnimeFirebaseMessagingService.lastFcmError)
            }.toString()
        }.getOrDefault("{\"bridge_version\":\"2.63.0\",\"has_token\":false}")
    }

    fun consumePendingNotificationClickJson(): String {
        return runCatching {
            val file = File(applicationContext.filesDir, "pending_notif_click.json")
            if (!file.exists()) return@runCatching ""
            val raw = file.readText().trim()
            file.delete()
            raw
        }.getOrDefault("")
    }

    fun captureOAuthCallbackIntent(incomingIntent: Intent?) {
        val dataUri = incomingIntent?.data ?: return
        val scheme = dataUri.scheme?.lowercase().orEmpty()
        val host = dataUri.host?.lowercase().orEmpty()
        if (scheme != OAUTH_REDIRECT_SCHEME || host != OAUTH_REDIRECT_HOST) return
        val callbackUrl = dataUri.toString().trim()
        if (callbackUrl.isEmpty()) return
        pendingOAuthCallbackUrl = callbackUrl
        runCatching { incomingIntent.data = null }
        dispatchOAuthCallbackToWebView(callbackUrl)
    }

    private fun dispatchOAuthCallbackToWebView(callbackUrl: String) {
        val clean = callbackUrl.trim()
        if (clean.isEmpty()) return
        val quoted = JSONObject.quote(clean)
        runOnUiThread {
            activeWebView?.evaluateJavascript(
                "window.__onAnimeNativeOAuthCallback && window.__onAnimeNativeOAuthCallback($quoted);",
                null
            )
        }
    }

    fun consumePendingOAuthCallbackUrl(): String {
        val current = pendingOAuthCallbackUrl.trim()
        pendingOAuthCallbackUrl = ""
        return current
    }

    fun resolveGoogleWebClientId(): String {
        val resId = resources.getIdentifier("default_web_client_id", "string", packageName)
        if (resId == 0) return ""
        val value = runCatching { getString(resId).trim() }.getOrDefault("")
        return if (
            value.endsWith(".apps.googleusercontent.com", ignoreCase = true) &&
            !value.contains("your-", ignoreCase = true)
        ) value else ""
    }

    private fun generateRawNonce(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun sha256HexExact(raw: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(raw.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun dispatchNativeGoogleIdTokenResult(payload: JSONObject) {
        val quoted = JSONObject.quote(payload.toString())
        runOnUiThread {
            activeWebView?.evaluateJavascript(
                "window.__onAnimeNativeGoogleIdToken && window.__onAnimeNativeGoogleIdToken(JSON.parse($quoted));",
                null
            )
        }
    }

    private fun extractGoogleIdToken(result: GetCredentialResponse): String? {
        val cred = result.credential
        return if (
            cred is CustomCredential &&
            cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
        ) {
            runCatching { GoogleIdTokenCredential.createFrom(cred.data).idToken }.getOrNull()
        } else {
            null
        }
    }

    fun launchNativeGoogleSignIn(): Boolean {
        val webClientId = resolveGoogleWebClientId()
        if (webClientId.isBlank()) return false

        val rawNonce = generateRawNonce()
        val hashedNonce = sha256HexExact(rawNonce)

        runOnUiThread {
            val credentialManager = CredentialManager.create(this)

            fun launchAllAccountsPicker() {
                runCatching {
                    val signInOption = GetSignInWithGoogleOption.Builder(webClientId)
                        .setNonce(hashedNonce)
                        .build()
                    val fallbackRequest = GetCredentialRequest.Builder()
                        .addCredentialOption(signInOption)
                        .build()
                    credentialManager.getCredentialAsync(
                        context = this,
                        request = fallbackRequest,
                        cancellationSignal = null,
                        executor = credentialExecutor,
                        callback = object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                            override fun onResult(result: GetCredentialResponse) {
                                val idToken = extractGoogleIdToken(result)
                                if (!idToken.isNullOrBlank()) {
                                    dispatchNativeGoogleIdTokenResult(
                                        JSONObject()
                                            .put("idToken", idToken)
                                            .put("rawNonce", rawNonce)
                                    )
                                } else {
                                    dispatchNativeGoogleIdTokenResult(
                                        JSONObject().put("fallback", true).put("reason", "empty_id_token")
                                    )
                                }
                            }

                            override fun onError(e: GetCredentialException) {
                                if (e is GetCredentialCancellationException) {
                                    dispatchNativeGoogleIdTokenResult(JSONObject().put("cancelled", true))
                                } else {
                                    dispatchNativeGoogleIdTokenResult(
                                        JSONObject()
                                            .put("fallback", true)
                                            .put("reason", e.message ?: "credential_error")
                                    )
                                }
                            }
                        }
                    )
                }.onFailure { err ->
                    dispatchNativeGoogleIdTokenResult(
                        JSONObject().put("fallback", true).put("reason", err.message ?: "picker_failed")
                    )
                }
            }

            runCatching {
                val authorizedOption = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(true)
                    .setServerClientId(webClientId)
                    .setAutoSelectEnabled(false)
                    .setNonce(hashedNonce)
                    .build()
                val primaryRequest = GetCredentialRequest.Builder()
                    .addCredentialOption(authorizedOption)
                    .build()
                credentialManager.getCredentialAsync(
                    context = this,
                    request = primaryRequest,
                    cancellationSignal = null,
                    executor = credentialExecutor,
                    callback = object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                        override fun onResult(result: GetCredentialResponse) {
                            val idToken = extractGoogleIdToken(result)
                            if (!idToken.isNullOrBlank()) {
                                dispatchNativeGoogleIdTokenResult(
                                    JSONObject()
                                        .put("idToken", idToken)
                                        .put("rawNonce", rawNonce)
                                )
                            } else {
                                launchAllAccountsPicker()
                            }
                        }

                        override fun onError(e: GetCredentialException) {
                            when (e) {
                                is GetCredentialCancellationException -> {
                                    dispatchNativeGoogleIdTokenResult(JSONObject().put("cancelled", true))
                                }
                                else -> {
                                    launchAllAccountsPicker()
                                }
                            }
                        }
                    }
                )
            }.onFailure {
                launchAllAccountsPicker()
            }
        }
        return true
    }

    fun launchOAuthInCustomTab(authUrl: String): Boolean {
        val trimmed = authUrl.trim()
        val parsed = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase().orEmpty()
        if (scheme != "https" && scheme != "http") return false
        pendingOAuthCallbackUrl = ""
        val preferredPkg = runCatching {
            CustomTabsClient.getPackageName(
                this,
                listOf("com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.sec.android.app.sbrowser"),
                true
            ) ?: CustomTabsClient.getPackageName(this, null, false)
        }.getOrNull()
        return runCatching {
            runOnUiThread {
                val customTabLaunched = runCatching {
                    val colorParams = CustomTabColorSchemeParams.Builder()
                        .setToolbarColor(0xFF08090D.toInt())
                        .setNavigationBarColor(0xFF08090D.toInt())
                        .build()
                    val customTabsIntent = CustomTabsIntent.Builder()
                        .setColorScheme(CustomTabsIntent.COLOR_SCHEME_DARK)
                        .setDefaultColorSchemeParams(colorParams)
                        .setShowTitle(true)
                        .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
                        .build()
                    if (!preferredPkg.isNullOrBlank()) {
                        customTabsIntent.intent.`package` = preferredPkg
                    }
                    customTabsIntent.launchUrl(this, parsed)
                }.isSuccess
                if (!customTabLaunched) {
                    val browserIntent = Intent(Intent.ACTION_VIEW, parsed).apply {
                        addCategory(Intent.CATEGORY_BROWSABLE)
                    }
                    startActivity(browserIntent)
                }
            }
            true
        }.getOrDefault(false)
    }

    fun refreshFcmPushTokenIfAvailable() {
        runCatching {
            AnimeFirebaseMessagingService.fetchAndSyncFcmToken(applicationContext) { cleanToken ->
                val quotedToken = JSONObject.quote(cleanToken)
                runOnUiThread {
                    activeWebView?.evaluateJavascript(
                        "window.__onAnimeNativePushToken && window.__onAnimeNativePushToken($quotedToken, 'fcm');",
                        null
                    )
                }
            }
        }
    }
}

class AnimeAndroidNotifBridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun getPermissionStatus(): String {
        return activity.resolveCurrentOsPermissionStatus()
    }

    @JavascriptInterface
    fun requestPermission() {
        activity.triggerNativePermissionRequest()
    }

    @JavascriptInterface
    fun openNotificationSettings(): Boolean {
        return activity.launchAppNotificationSettings()
    }

    @JavascriptInterface
    fun getPushToken(): String {
        return activity.readStoredPushToken()
    }

    @JavascriptInterface
    fun refreshPushToken() {
        activity.refreshFcmPushTokenIfAvailable()
    }

    @JavascriptInterface
    fun getDeviceId(): String {
        return activity.getSharedDeviceId()
    }

    @JavascriptInterface
    fun setDeviceId(deviceId: String): Boolean {
        return activity.setSharedDeviceId(deviceId)
    }

    @JavascriptInterface
    fun getFcmDiagnostics(): String {
        return activity.getFcmDiagnosticsJson()
    }

    @JavascriptInterface
    fun consumePendingNotificationClick(): String {
        return activity.consumePendingNotificationClickJson()
    }

    @JavascriptInterface
    fun isAppInForeground(): Boolean {
        return MainActivity.isAppInForeground()
    }

    @JavascriptInterface
    fun sendLocalNotification(title: String, body: String): Boolean {
        return activity.postDirectLocalNotification(title, body, "message")
    }

    @JavascriptInterface
    fun sendLocalNotificationWithType(title: String, body: String, type: String): Boolean {
        return activity.postDirectLocalNotification(title, body, type)
    }

    @JavascriptInterface
    fun syncAuthSession(
        supabaseUrl: String,
        anonKey: String,
        accessToken: String,
        refreshToken: String,
        userId: String
    ): Boolean {
        return activity.writeAuthSessionToFilesDir(supabaseUrl, anonKey, accessToken, refreshToken, userId)
    }

    @JavascriptInterface
    fun getAuthSession(): String {
        return activity.readAuthSessionFromFilesDir()
    }

    @JavascriptInterface
    fun clearAuthSession(): Boolean {
        return activity.clearAuthSessionInFilesDir()
    }

    @JavascriptInterface
    fun syncLocalPrefs(
        masterEnabled: Boolean,
        messagesEnabled: Boolean,
        updatesEnabled: Boolean,
        remindersEnabled: Boolean,
        osPermissionStatus: String
    ): Boolean {
        return activity.writeLocalPrefsToFilesDir(
            masterEnabled,
            messagesEnabled,
            updatesEnabled,
            remindersEnabled,
            osPermissionStatus
        )
    }

    @JavascriptInterface
    fun markSeenIds(idsJson: String): Boolean {
        return activity.mergeSeenIdsInFilesDir(idsJson)
    }

    @JavascriptInterface
    fun hasNativeGoogleSignIn(): Boolean {
        return activity.resolveGoogleWebClientId().isNotBlank()
    }

    @JavascriptInterface
    fun launchNativeGoogleSignIn(): Boolean {
        return activity.launchNativeGoogleSignIn()
    }

    @JavascriptInterface
    fun getOAuthRedirectUri(): String {
        return MainActivity.OAUTH_REDIRECT_URI
    }

    @JavascriptInterface
    fun launchOAuthInBrowser(authUrl: String): Boolean {
        return activity.launchOAuthInCustomTab(authUrl)
    }

    @JavascriptInterface
    fun consumePendingOAuthCallback(): String {
        return activity.consumePendingOAuthCallbackUrl()
    }
}
