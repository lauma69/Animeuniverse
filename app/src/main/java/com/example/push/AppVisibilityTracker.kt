package com.example.push

import android.app.Activity
import android.app.Application
import android.os.Bundle
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

data class InAppNotificationBannerData(
    val id: String,
    val title: String,
    val body: String,
    val type: String = "message",
    val animeId: Int = 0,
    val commentId: String = "",
    val threadId: String? = null,
    val replyId: String? = null,
    val isFeedChat: Boolean = false
)

/**
 * Tracks actual application visibility, window focus, and currently open conversation.
 * Used by both FCM and foreground Realtime handlers so:
 * - Active & focused + viewing same chat -> silent update (no OS alert, no banner)
 * - Active & focused + elsewhere in app  -> in-app banner only (no OS alert)
 * - Minimized / backgrounded / closed    -> native OS notification only
 */
object AppVisibilityTracker : Application.ActivityLifecycleCallbacks {
    private val startedActivities = AtomicInteger(0)
    private val resumedActivities = AtomicInteger(0)
    private val hasWindowFocus = AtomicBoolean(false)

    @Volatile
    private var activeDiscussionAnimeId: Int = 0

    @Volatile
    private var activeFeedChatOpen: Boolean = false

    private val _foregroundAlerts = MutableSharedFlow<InAppNotificationBannerData>(extraBufferCapacity = 16)
    val foregroundAlerts = _foregroundAlerts.asSharedFlow()

    val isAppVisible: Boolean
        get() = startedActivities.get() > 0

    val isAppResumed: Boolean
        get() = resumedActivities.get() > 0

    val isAppActiveAndFocused: Boolean
        get() = resumedActivities.get() > 0 && hasWindowFocus.get()

    // Kept for backwards compatibility with existing callers
    val isAppInForeground: Boolean
        get() = isAppResumed

    fun onWindowFocusChanged(focused: Boolean) {
        hasWindowFocus.set(focused)
    }

    fun setActiveDiscussionAnime(animeId: Int?) {
        activeDiscussionAnimeId = animeId?.takeIf { it > 0 } ?: 0
    }

    fun setActiveFeedChatOpen(isOpen: Boolean) {
        activeFeedChatOpen = isOpen
    }

    fun isViewingConversation(animeId: Int, isFeedChat: Boolean = false): Boolean {
        if (!isAppActiveAndFocused) return false
        if (isFeedChat && activeFeedChatOpen) return true
        return animeId > 0 && activeDiscussionAnimeId == animeId
    }

    fun emitForegroundAlert(alert: InAppNotificationBannerData) {
        _foregroundAlerts.tryEmit(alert)
    }

    override fun onActivityStarted(activity: Activity) {
        startedActivities.incrementAndGet()
    }

    override fun onActivityResumed(activity: Activity) {
        resumedActivities.incrementAndGet()
    }

    override fun onActivityPaused(activity: Activity) {
        resumedActivities.updateAndGet { current -> (current - 1).coerceAtLeast(0) }
    }

    override fun onActivityStopped(activity: Activity) {
        startedActivities.updateAndGet { current -> (current - 1).coerceAtLeast(0) }
        if (startedActivities.get() == 0) {
            hasWindowFocus.set(false)
        }
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
}
