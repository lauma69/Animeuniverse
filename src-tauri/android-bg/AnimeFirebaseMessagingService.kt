package com.animeuniverse.app

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Production Firebase Cloud Messaging (FCM) service for Anime Universe Android APK.
 * - Persists new/refreshed FCM tokens to `filesDir/device_push_token.json` AND immediately
 *   syncs them to Supabase (`register-device` + direct `user_devices` PostgREST upsert & patch)
 *   using the persisted session even if the app is closed or backgrounded.
 * - Deduplicates against `seen_notifs.json` so background workers never double-notify.
 * - Preserves full deep-link routing extras (`anime_id`, `comment_id`, `thread_id`,
 *   `reply_id`, `screen`, `target_screen`, `subtab`, `message_id`) on tap.
 */
class AnimeFirebaseMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val cleanToken = token.trim()
        if (cleanToken.isEmpty()) return
        persistPushToken(applicationContext, cleanToken)
        syncTokenToSupabaseInBackground(applicationContext, cleanToken)
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        AnimeNotifScheduler.ensureChannels(applicationContext)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                applicationContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }
        val areEnabled = runCatching {
            NotificationManagerCompat.from(applicationContext).areNotificationsEnabled()
        }.getOrDefault(false)
        if (!areEnabled) return

        val data = remoteMessage.data
        val type = (data["type"] ?: "message").trim().lowercase()

        // Respect local notification preferences synced from user_notification_settings
        val prefsFile = File(applicationContext.filesDir, "notif_prefs.json")
        if (prefsFile.exists()) {
            val prefs = runCatching { JSONObject(prefsFile.readText()) }.getOrNull()
            if (prefs != null) {
                if (!prefs.optBoolean("master_enabled", true)) return
                when (type) {
                    "reply", "thread_reply" -> {
                        if (!prefs.optBoolean("messages_enabled", true)) return
                        if (!prefs.optBoolean("replies_enabled", true)) return
                    }
                    "mention", "mention_comment", "mention_reply" -> {
                        if (!prefs.optBoolean("messages_enabled", true)) return
                        if (!prefs.optBoolean("mentions_enabled", true)) return
                    }
                    "message" -> if (!prefs.optBoolean("messages_enabled", true)) return
                    "update" -> if (!prefs.optBoolean("updates_enabled", true)) return
                    "reminder" -> if (!prefs.optBoolean("reminders_enabled", true)) return
                }
            }
        }

        val notificationId = (data["notification_id"]
            ?: remoteMessage.messageId
            ?: System.currentTimeMillis().toString()).trim()

        val title = (remoteMessage.notification?.title
            ?: data["title"]
            ?: "Anime Universe").trim().ifEmpty { "Anime Universe" }
        val body = (remoteMessage.notification?.body
            ?: data["message"]
            ?: "You have a new notification in Anime Universe.").trim()
            .ifEmpty { "You have a new notification in Anime Universe." }

        val screen = (data["screen"] ?: data["target_screen"] ?: "notifications").trim()
        val targetScreen = (data["target_screen"] ?: screen).trim()
        val subtab = (data["subtab"] ?: "").trim()
        val kind = (data["kind"] ?: "").trim().lowercase()
        val topic = (data["topic"] ?: "general").trim()
        val animeId = (data["anime_id"] ?: "").trim()
        val animeTitle = (data["anime_title"] ?: "").trim()
        val commentId = (data["comment_id"] ?: "").trim()
        val threadId = (data["thread_id"] ?: "").trim()
        val replyId = (data["reply_id"] ?: "").trim()
        val messageId = (data["message_id"] ?: "").trim()
        val parentMessageId = (data["parent_message_id"] ?: "").trim()

        val titleLower = title.lowercase()
        val bodyLower = body.lowercase()
        if (kind == "dm_message" || kind == "dm_request" ||
            subtab.equals("dm", ignoreCase = true) ||
            titleLower == "new encrypted message" ||
            titleLower == "encrypted message request" ||
            bodyLower == "open anime universe to read."
        ) {
            markSeenIfNew(applicationContext, notificationId)
            if (messageId.isNotEmpty()) markSeenIfNew(applicationContext, "msg_$messageId")
            return
        }

        // Deduplicate so FCM, WebView local notifications, and WorkManager never alert twice for the same notification or message
        if (!markSeenIfNew(applicationContext, notificationId)) {
            return
        }
        if (messageId.isNotEmpty() && !markSeenIfNew(applicationContext, "msg_$messageId")) {
            return
        }

        // When the app is open, never post an OS notification — show the in-app banner only
        // (and skip foreground chat/DM pushes because the live WebView socket dispatches the user alert).
        if (MainActivity.isAppInForeground()) {
            if (subtab.equals("chat", ignoreCase = true) || subtab.equals("dm", ignoreCase = true)) {
                return
            }
            val aliasArr = JSONArray().apply {
                put(notificationId)
                if (messageId.isNotEmpty()) {
                    put(messageId)
                    put("msg_$messageId")
                    put("feed_msg_$messageId")
                    put("dm_msg_$messageId")
                }
            }
            val alertPayload = JSONObject().apply {
                put("id", notificationId)
                put("aliasIds", aliasArr)
                put("title", title)
                put("body", body)
                put("type", type)
                put("screen", screen)
                put("targetScreen", targetScreen)
                put("subtab", subtab)
                put("topic", topic)
                put("animeId", animeId.toIntOrNull() ?: JSONObject.NULL)
                put("animeTitle", animeTitle)
                put("commentId", commentId)
                put("threadId", threadId)
                put("replyId", replyId)
                put("messageId", messageId)
                put("parentMessageId", parentMessageId)
                put("senderName", (data["sender_name"] ?: "").trim())
            }
            MainActivity.notifyForegroundAlertToWebView(alertPayload)
            return
        }

        val launchIntent = (applicationContext.packageManager.getLaunchIntentForPackage(applicationContext.packageName)
            ?: Intent(applicationContext, MainActivity::class.java)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("notification_id", notificationId)
            putExtra("type", type)
            putExtra("screen", screen)
            putExtra("target_screen", targetScreen)
            putExtra("subtab", subtab)
            putExtra("topic", topic)
            putExtra("anime_id", animeId)
            putExtra("anime_title", animeTitle)
            putExtra("comment_id", commentId)
            putExtra("thread_id", threadId)
            putExtra("reply_id", replyId)
            putExtra("message_id", messageId)
            putExtra("parent_message_id", parentMessageId)
        }

        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(
            applicationContext,
            notificationId.hashCode(),
            launchIntent,
            pendingFlags
        )

        val channelId = AnimeNotifScheduler.channelForType(type)
        val smallIconRes = AnimeNotifScheduler.resolveSmallIcon(applicationContext)

        val notification = NotificationCompat.Builder(applicationContext, channelId)
            .setSmallIcon(smallIconRes)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(applicationContext).notify("au_$notificationId", 0, notification)
        }
    }

    companion object {
        @Volatile
        var firebaseInitialized: Boolean = false

        @Volatile
        var lastFcmError: String = ""

        fun ensureFirebaseInitialized(context: Context): Boolean {
            return runCatching {
                val appCtx = context.applicationContext
                if (com.google.firebase.FirebaseApp.getApps(appCtx).isEmpty()) {
                    runCatching { com.google.firebase.FirebaseApp.initializeApp(appCtx) }
                }
                if (com.google.firebase.FirebaseApp.getApps(appCtx).isEmpty()) {
                    val options = com.google.firebase.FirebaseOptions.Builder()
                        .setProjectId("animeunivere-2e3bf")
                        .setApplicationId("1:163805381771:android:65e1b5aab667a6ea77c08e")
                        .setApiKey("AIzaSyCN6B3zqZZ6OY80e2jpWjgWbna7FO5P4Ss")
                        .setGcmSenderId("163805381771")
                        .setStorageBucket("animeunivere-2e3bf.firebasestorage.app")
                        .build()
                    com.google.firebase.FirebaseApp.initializeApp(appCtx, options)
                }
                val ok = com.google.firebase.FirebaseApp.getApps(appCtx).isNotEmpty()
                firebaseInitialized = ok
                ok
            }.onFailure { err ->
                lastFcmError = "init_error: ${err.javaClass.simpleName}: ${err.message}"
            }.getOrDefault(false)
        }

        fun fetchAndSyncFcmToken(context: Context, onTokenResolved: ((String) -> Unit)? = null) {
            val appCtx = context.applicationContext
            ensureFirebaseInitialized(appCtx)
            runCatching {
                com.google.firebase.messaging.FirebaseMessaging.getInstance().token
                    .addOnCompleteListener { task ->
                        runCatching {
                            if (task.isSuccessful) {
                                val cleanToken = task.result?.trim().orEmpty()
                                if (cleanToken.isNotEmpty()) {
                                    lastFcmError = ""
                                    persistPushToken(appCtx, cleanToken)
                                    syncTokenToSupabaseInBackground(appCtx, cleanToken)
                                    onTokenResolved?.invoke(cleanToken)
                                } else {
                                    lastFcmError = "empty_token_returned"
                                }
                            } else {
                                val ex = task.exception
                                lastFcmError = "${ex?.javaClass?.simpleName ?: "TaskFailed"}: ${ex?.message ?: "unknown"}"
                            }
                        }
                    }
            }.onFailure { err ->
                lastFcmError = "get_token_error: ${err.javaClass.simpleName}: ${err.message}"
            }
        }

        fun persistPushToken(context: Context, cleanToken: String) {
            runCatching {
                val payload = JSONObject().apply {
                    put("token", cleanToken)
                    put("provider", "fcm")
                    put("updated_at", System.currentTimeMillis())
                }
                File(context.filesDir, "device_push_token.json").writeText(payload.toString())
            }
        }

        fun markSeenIfNew(context: Context, notificationId: String): Boolean {
            if (notificationId.isBlank()) return true
            return runCatching {
                val seenFile = File(context.filesDir, "seen_notifs.json")
                val seen = LinkedHashSet<String>()
                if (seenFile.exists()) {
                    runCatching {
                        val arr = JSONArray(seenFile.readText())
                        for (i in 0 until arr.length()) {
                            val s = arr.optString(i).trim()
                            if (s.isNotEmpty()) seen.add(s)
                        }
                    }
                }
                if (seen.contains(notificationId)) {
                    return@runCatching false
                }
                seen.add(notificationId)
                val out = JSONArray()
                seen.toList().takeLast(400).forEach { out.put(it) }
                seenFile.writeText(out.toString())
                true
            }.getOrDefault(true)
        }

        /**
         * Syncs a refreshed FCM token straight to Supabase in the background
         * using the persisted session file (`notif_session.json`), with automatic JWT refresh on 401,
         * direct PostgREST upsert to `public.user_devices`, and a PATCH to upgrade any existing
         * Android rows for this user that still have `push_token = NULL` or `push_provider = 'tauri_local'`.
         */
        fun syncTokenToSupabaseInBackground(context: Context, cleanToken: String) {
            Thread {
                runCatching {
                    val sessionFile = File(context.filesDir, "notif_session.json")
                    if (!sessionFile.exists()) return@runCatching
                    val session = JSONObject(sessionFile.readText())
                    val supabaseUrl = session.optString("supabase_url").trim().trimEnd('/')
                    val anonKey = session.optString("anon_key").trim()
                    var accessToken = session.optString("access_token").trim()
                    val refreshToken = session.optString("refresh_token").trim()
                    val userId = session.optString("user_id").trim()
                    if (supabaseUrl.isEmpty() || anonKey.isEmpty() || accessToken.isEmpty()) {
                        return@runCatching
                    }

                    val deviceIdFile = File(context.filesDir, "device_id.txt")
                    val deviceId = if (deviceIdFile.exists()) {
                        deviceIdFile.readText().trim().ifEmpty { "au-android-fcm" }
                    } else {
                        "au-android-${Build.MODEL.replace(Regex("[^A-Za-z0-9_-]"), "").take(24)}-${System.currentTimeMillis()}"
                            .also { runCatching { deviceIdFile.writeText(it) } }
                    }

                    val permGranted = NotificationManagerCompat.from(context).areNotificationsEnabled() &&
                        (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                            ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.POST_NOTIFICATIONS
                            ) == PackageManager.PERMISSION_GRANTED)
                    val permStatus = if (permGranted) "granted" else "denied"
                    val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(80)

                    val body = JSONObject().apply {
                        put("device_id", deviceId)
                        put("platform", "android")
                        put("push_token", cleanToken)
                        put("push_provider", "fcm")
                        put("permission_status", permStatus)
                        put("device_name", deviceName)
                        put("app_version", "2.63.0")
                    }.toString()

                    var didRefreshThisRun = false
                    var statusCode = postRegisterDevice(supabaseUrl, anonKey, accessToken, body)
                    val jwtExpNow = AnimeNotifScheduler.extractJwtExp(accessToken)
                    val nowSecCheck = System.currentTimeMillis() / 1000L
                    if (statusCode == 401 && refreshToken.isNotEmpty() && (jwtExpNow == 0L || jwtExpNow <= nowSecCheck + 60L)) {
                        val refreshed = refreshSupabaseAccessToken(supabaseUrl, anonKey, refreshToken, session, sessionFile)
                        didRefreshThisRun = true
                        if (!refreshed.isNullOrBlank()) {
                            accessToken = refreshed
                            statusCode = postRegisterDevice(supabaseUrl, anonKey, accessToken, body)
                        }
                    }

                    // 1. Try RPC upsert_user_device via POST (works even if register-device Edge Function is not deployed)
                    val rpcBody = JSONObject().apply {
                        put("p_device_id", deviceId)
                        put("p_platform", "android")
                        put("p_push_token", cleanToken)
                        put("p_push_provider", "fcm")
                        put("p_permission_status", permStatus)
                        put("p_device_name", deviceName)
                        put("p_app_version", "2.67.0")
                    }.toString()
                    val rpcStatus = postRpcUpsertUserDevice(supabaseUrl, anonKey, accessToken, rpcBody)
                    if (rpcStatus == 401 && !didRefreshThisRun && refreshToken.isNotEmpty()) {
                        val refreshed = refreshSupabaseAccessToken(supabaseUrl, anonKey, refreshToken, session, sessionFile)
                        if (!refreshed.isNullOrBlank()) {
                            accessToken = refreshed
                            postRegisterDevice(supabaseUrl, anonKey, accessToken, body)
                            postRpcUpsertUserDevice(supabaseUrl, anonKey, accessToken, rpcBody)
                        }
                    }

                    if (userId.isNotEmpty()) {
                        // 2. Always run direct PostgREST POST upsert for local deviceId AND all existing Android
                        // device_ids of this user (using strictly GET + POST because Android HttpURLConnection
                        // throws ProtocolException on requestMethod = "PATCH").
                        syncAllAndroidDeviceRowsViaPost(
                            supabaseUrl = supabaseUrl,
                            anonKey = anonKey,
                            accessToken = accessToken,
                            userId = userId,
                            localDeviceId = deviceId,
                            pushToken = cleanToken,
                            permissionStatus = permStatus
                        )
                    }
                }
            }.start()
        }

        private fun postRegisterDevice(
            supabaseUrl: String,
            anonKey: String,
            accessToken: String,
            bodyJson: String
        ): Int {
            val conn = (URL("$supabaseUrl/functions/v1/register-device").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $accessToken")
            }
            return try {
                conn.outputStream.use { it.write(bodyJson.toByteArray(Charsets.UTF_8)) }
                conn.responseCode
            } catch (_: Throwable) {
                0
            } finally {
                conn.disconnect()
            }
        }

        private fun postRpcUpsertUserDevice(
            supabaseUrl: String,
            anonKey: String,
            accessToken: String,
            bodyJson: String
        ): Int {
            val conn = (URL("$supabaseUrl/rest/v1/rpc/upsert_user_device").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $accessToken")
            }
            return try {
                conn.outputStream.use { it.write(bodyJson.toByteArray(Charsets.UTF_8)) }
                conn.responseCode
            } catch (_: Throwable) {
                0
            } finally {
                conn.disconnect()
            }
        }

        private fun postDirectUserDeviceUpsert(
            supabaseUrl: String,
            anonKey: String,
            accessToken: String,
            userId: String,
            deviceId: String,
            pushToken: String,
            permissionStatus: String
        ): Int {
            val conn = (URL("$supabaseUrl/rest/v1/user_devices?on_conflict=user_id,device_id").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Prefer", "resolution=merge-duplicates,return=minimal")
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $accessToken")
            }
            return try {
                val rowJson = JSONObject().apply {
                    put("user_id", userId)
                    put("device_id", deviceId)
                    put("platform", "android")
                    put("push_token", pushToken)
                    put("push_provider", "fcm")
                    put("permission_status", permissionStatus)
                    put("is_active", permissionStatus == "granted")
                }.toString()
                conn.outputStream.use { it.write(rowJson.toByteArray(Charsets.UTF_8)) }
                conn.responseCode
            } catch (_: Throwable) {
                0
            } finally {
                conn.disconnect()
            }
        }

        private fun syncAllAndroidDeviceRowsViaPost(
            supabaseUrl: String,
            anonKey: String,
            accessToken: String,
            userId: String,
            localDeviceId: String,
            pushToken: String,
            permissionStatus: String
        ) {
            val deviceIds = linkedSetOf(localDeviceId)
            val getConn = (URL("$supabaseUrl/rest/v1/user_devices?select=device_id&user_id=eq.$userId&platform=eq.android").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $accessToken")
            }
            try {
                if (getConn.responseCode in 200..299) {
                    val bodyText = getConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    val arr = JSONArray(bodyText)
                    for (i in 0 until arr.length()) {
                        val did = arr.optJSONObject(i)?.optString("device_id")?.trim().orEmpty()
                        if (did.isNotEmpty()) {
                            deviceIds.add(did)
                        }
                    }
                }
            } catch (_: Throwable) {
            } finally {
                getConn.disconnect()
            }

            for (did in deviceIds) {
                postDirectUserDeviceUpsert(
                    supabaseUrl = supabaseUrl,
                    anonKey = anonKey,
                    accessToken = accessToken,
                    userId = userId,
                    deviceId = did,
                    pushToken = pushToken,
                    permissionStatus = permissionStatus
                )
            }
        }

        private fun refreshSupabaseAccessToken(
            supabaseUrl: String,
            anonKey: String,
            refreshToken: String,
            sessionJson: JSONObject,
            sessionFile: File
        ): String? {
            return synchronized(AnimeNotifScheduler.SESSION_REFRESH_LOCK) {
                val currentAccess = sessionJson.optString("access_token").trim()
                val latestJson = runCatching { JSONObject(sessionFile.readText()) }.getOrDefault(sessionJson)
                val latestAccess = latestJson.optString("access_token").trim()
                val latestRefresh = latestJson.optString("refresh_token").trim().ifEmpty { refreshToken }
                val nowSec = System.currentTimeMillis() / 1000L
                if (latestAccess.isNotEmpty() &&
                    latestAccess != currentAccess &&
                    AnimeNotifScheduler.extractJwtExp(latestAccess) > nowSec + 30L
                ) {
                    return@synchronized latestAccess
                }

                val conn = (URL("$supabaseUrl/auth/v1/token?grant_type=refresh_token").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 8000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("apikey", anonKey)
                }
                try {
                    val reqBody = JSONObject().put("refresh_token", latestRefresh).toString()
                    conn.outputStream.use { it.write(reqBody.toByteArray(Charsets.UTF_8)) }
                    if (conn.responseCode in 200..299) {
                        val respText = conn.inputStream.bufferedReader().use { it.readText() }
                        val parsed = JSONObject(respText)
                        val nextAccess = parsed.optString("access_token").trim()
                        val nextRefresh = parsed.optString("refresh_token").trim()
                        if (nextAccess.isNotEmpty()) {
                            latestJson.put("access_token", nextAccess)
                            if (nextRefresh.isNotEmpty()) latestJson.put("refresh_token", nextRefresh)
                            latestJson.put("updated_at", System.currentTimeMillis())
                            runCatching { sessionFile.writeText(latestJson.toString()) }
                            MainActivity.notifyActiveWebViewOfRotatedSession()
                            nextAccess
                        } else null
                    } else null
                } catch (_: Throwable) {
                    null
                } finally {
                    conn.disconnect()
                }
            }
        }
    }
}
