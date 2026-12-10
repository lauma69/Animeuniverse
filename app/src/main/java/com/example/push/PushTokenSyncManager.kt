package com.example.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import java.util.UUID

/**
 * Manages Android FCM notification channels, per-install device IDs,
 * FCM token caching/fetching, and notification deduplication for the
 * native Compose Android app.
 */
object PushTokenSyncManager {
    private const val PREFS_NAME = "anime_universe_fcm_push_prefs"
    private const val KEY_DEVICE_ID = "persistent_device_id"
    private const val KEY_FCM_TOKEN = "cached_fcm_token"
    private const val KEY_SEEN_IDS = "seen_push_notification_ids"

    const val CHANNEL_COMMUNITY_ALERTS = "anime_community_alerts"
    const val CHANNEL_REMINDERS = "anime_reminders"
    const val CHANNEL_UPDATES = "anime_updates"

    fun ensureNotificationChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        val community = NotificationChannel(
            CHANNEL_COMMUNITY_ALERTS,
            "Mentions & Replies",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Alerts when someone mentions you or replies to your message in Anime Live Chat or Feed Chat."
            enableVibration(true)
        }

        val reminders = NotificationChannel(
            CHANNEL_REMINDERS,
            "Episode Reminders",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Reminders for airing anime episodes."
        }

        val updates = NotificationChannel(
            CHANNEL_UPDATES,
            "Anime Universe Updates",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "General announcements and system updates."
        }

        manager.createNotificationChannel(community)
        manager.createNotificationChannel(reminders)
        manager.createNotificationChannel(updates)
    }

    fun channelIdForType(rawType: String?): String {
        return when (rawType?.trim()?.lowercase()) {
            "reminder" -> CHANNEL_REMINDERS
            "update", "system" -> CHANNEL_UPDATES
            else -> CHANNEL_COMMUNITY_ALERTS
        }
    }

    fun getOrCreateDeviceId(context: Context): String {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val existing = prefs.getString(KEY_DEVICE_ID, null)?.trim().orEmpty()
        if (existing.length >= 8) return existing
        val generated = "au-android-${UUID.randomUUID()}"
        prefs.edit().putString(KEY_DEVICE_ID, generated).apply()
        return generated
    }

    fun getCachedToken(context: Context): String? {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_FCM_TOKEN, null)?.trim()?.takeIf { it.isNotEmpty() }
    }

    fun saveToken(context: Context, token: String) {
        val clean = token.trim()
        if (clean.isEmpty()) return
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_FCM_TOKEN, clean).apply()
    }

    fun resolvePermissionStatus(context: Context): String {
        val managerEnabled = runCatching {
            NotificationManagerCompat.from(context).areNotificationsEnabled()
        }.getOrDefault(false)
        if (!managerEnabled) return "denied"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            return if (granted) "granted" else "prompt"
        }
        return "granted"
    }

    fun isFirebaseConfigured(context: Context): Boolean {
        return runCatching {
            val appCtx = context.applicationContext
            if (FirebaseApp.getApps(appCtx).isEmpty()) {
                FirebaseApp.initializeApp(appCtx) ?: run {
                    val options = com.google.firebase.FirebaseOptions.Builder()
                        .setProjectId("animeunivere-2e3bf")
                        .setApplicationId("1:163805381771:android:65e1b5aab667a6ea77c08e")
                        .setApiKey("AIzaSyCN6B3zqZZ6OY80e2jpWjgWbna7FO5P4Ss")
                        .setGcmSenderId("163805381771")
                        .setStorageBucket("animeunivere-2e3bf.firebasestorage.app")
                        .build()
                    FirebaseApp.initializeApp(appCtx, options)
                }
            }
            FirebaseApp.getApps(appCtx).isNotEmpty()
        }.getOrDefault(false)
    }

    /**
     * Safely requests the current FCM device token when Firebase has been
     * initialized via `app/google-services.json`. Returns null without crashing
     * if Firebase client config is not present in the build.
     */
    fun fetchCurrentFcmToken(context: Context, onResult: (String?) -> Unit) {
        val appCtx = context.applicationContext
        if (!isFirebaseConfigured(appCtx)) {
            onResult(getCachedToken(appCtx))
            return
        }
        runCatching {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (task.isSuccessful) {
                    val token = task.result?.trim()?.takeIf { it.isNotEmpty() }
                    if (token != null) {
                        saveToken(appCtx, token)
                    }
                    onResult(token ?: getCachedToken(appCtx))
                } else {
                    onResult(getCachedToken(appCtx))
                }
            }
        }.onFailure {
            onResult(getCachedToken(appCtx))
        }
    }

    /**
     * Returns true if this notificationId has not been displayed yet and marks it seen.
     */
    @Synchronized
    fun markSeenIfNew(context: Context, notificationId: String): Boolean {
        val clean = notificationId.trim()
        if (clean.isEmpty()) return true
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_SEEN_IDS, "").orEmpty()
        val list = raw.split('\n').filter { it.isNotBlank() }.toMutableList()
        if (list.contains(clean)) return false
        list.add(clean)
        val trimmed = list.takeLast(250).joinToString("\n")
        prefs.edit().putString(KEY_SEEN_IDS, trimmed).apply()
        return true
    }

    fun buildDeviceDisplayName(): String {
        val manufacturer = Build.MANUFACTURER.orEmpty().trim()
        val model = Build.MODEL.orEmpty().trim()
        val combined = if (model.startsWith(manufacturer, ignoreCase = true)) {
            model
        } else {
            "$manufacturer $model".trim()
        }
        return combined.ifBlank { "Android Device" }.take(80)
    }
}
