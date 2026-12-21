package com.example.push

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.example.BuildConfig
import com.example.MainActivity
import com.example.R
import com.example.auth.SupabaseAuthService
import com.example.service.SupabaseDatabaseService
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Firebase Cloud Messaging (FCM) receiver for native Android Anime Universe builds.
 * - Handles token rotation (`onNewToken`) even when the app is backgrounded or closed
 *   by syncing the refreshed token to Supabase `register-device` using the stored session.
 * - Handles incoming FCM push payloads (`onMessageReceived`) with permission checks,
 *   deduplication, and full deep-link extras so tapping opens the exact chat & message.
 */
class AnimePushMessagingService : FirebaseMessagingService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val cleanToken = token.trim()
        if (cleanToken.isEmpty()) return

        PushTokenSyncManager.saveToken(applicationContext, cleanToken)

        serviceScope.launch {
            runCatching {
                val authService = SupabaseAuthService(applicationContext)
                val session = authService.getFastCachedSession() ?: return@runCatching
                if (session.userId.isBlank() || session.accessToken.isBlank()) return@runCatching

                val dbService = SupabaseDatabaseService()
                dbService.registerDeviceToken(
                    session = session,
                    deviceId = PushTokenSyncManager.getOrCreateDeviceId(applicationContext),
                    pushToken = cleanToken,
                    permissionStatus = PushTokenSyncManager.resolvePermissionStatus(applicationContext),
                    deviceName = PushTokenSyncManager.buildDeviceDisplayName(),
                    appVersion = BuildConfig.VERSION_NAME
                )
            }
        }
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        PushTokenSyncManager.ensureNotificationChannels(applicationContext)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                applicationContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }
        val notificationsEnabled = runCatching {
            NotificationManagerCompat.from(applicationContext).areNotificationsEnabled()
        }.getOrDefault(false)
        if (!notificationsEnabled) return

        val data = remoteMessage.data
        val notificationId = (data["notification_id"]
            ?: remoteMessage.messageId
            ?: System.currentTimeMillis().toString()).trim()

        if (!PushTokenSyncManager.markSeenIfNew(applicationContext, notificationId)) {
            return
        }

        val title = (remoteMessage.notification?.title
            ?: data["title"]
            ?: "Anime Universe").trim().ifEmpty { "Anime Universe" }
        val body = (remoteMessage.notification?.body
            ?: data["message"]
            ?: "You have a new notification in Anime Universe.").trim()
            .ifEmpty { "You have a new notification in Anime Universe." }
        val type = (data["type"] ?: "message").trim().lowercase()
        val animeId = data["anime_id"]?.trim()?.toIntOrNull() ?: 0
        val screen = (data["screen"] ?: data["target_screen"] ?: "notifications").trim().lowercase()
        val subtab = data["subtab"]?.trim()?.lowercase().orEmpty()
        val isFeedChat = screen == "feed" || subtab == "chat"

        // If user is already focused inside the exact conversation, update silently.
        if (AppVisibilityTracker.isViewingConversation(animeId = animeId, isFeedChat = isFeedChat)) {
            return
        }

        // If the app is active and focused on screen, never send an OS notification — show in-app banner.
        if (AppVisibilityTracker.isAppActiveAndFocused) {
            AppVisibilityTracker.emitForegroundAlert(
                InAppNotificationBannerData(
                    id = notificationId,
                    title = title,
                    body = body,
                    type = type,
                    animeId = animeId,
                    commentId = (data["comment_id"] ?: data["message_id"]).orEmpty(),
                    threadId = data["thread_id"]?.takeIf { it.isNotBlank() },
                    replyId = data["reply_id"]?.takeIf { it.isNotBlank() },
                    isFeedChat = isFeedChat
                )
            )
            return
        }

        val launchIntent = Intent(applicationContext, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("notification_id", notificationId)
            putExtra("type", type)
            putExtra("screen", data["screen"] ?: data["target_screen"] ?: "notifications")
            putExtra("target_screen", data["target_screen"] ?: data["screen"] ?: "notifications")
            putExtra("subtab", data["subtab"].orEmpty())
            putExtra("anime_id", data["anime_id"].orEmpty())
            putExtra("anime_title", data["anime_title"].orEmpty())
            putExtra("comment_id", data["comment_id"].orEmpty())
            putExtra("thread_id", data["thread_id"].orEmpty())
            putExtra("reply_id", data["reply_id"].orEmpty())
            putExtra("message_id", data["message_id"].orEmpty())
            putExtra("parent_message_id", data["parent_message_id"].orEmpty())
        }

        val pendingIntent = PendingIntent.getActivity(
            applicationContext,
            notificationId.hashCode(),
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val channelId = PushTokenSyncManager.channelIdForType(type)
        val notification = NotificationCompat.Builder(applicationContext, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            val tag = "au_$notificationId"
            NotificationManagerCompat.from(applicationContext).notify(tag, 0, notification)
        }
    }
}
