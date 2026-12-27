package com.example.viewmodel

import android.app.Application
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.BuildConfig
import com.example.auth.AuthCallbackOutcome
import com.example.auth.SignUpOutcome
import com.example.auth.SupabaseAuthService
import com.example.config.AppConfig
import com.example.push.AppVisibilityTracker
import com.example.push.InAppNotificationBannerData
import com.example.push.PushTokenSyncManager
import com.example.data.local.AnimeEntity
import com.example.data.local.AppDatabase
import com.example.data.repository.AnimeRepository
import com.example.data.repository.AppPreferencesState
import com.example.data.repository.OwnerVaultStore
import com.example.data.repository.PreferencesRepository
import com.example.model.AnimeCollection
import com.example.model.AnimeCommentItem
import com.example.model.AnimeRichDetail
import com.example.model.AuthSession
import com.example.model.BuiltInAvatar
import com.example.model.CommunityActivityItem
import com.example.model.CommunityCapacity
import com.example.model.CommunityEmoji
import com.example.model.CommunityMember
import com.example.model.CommunityReview
import com.example.model.DailyAnimeFormatters
import com.example.model.DailyAnimePick
import com.example.model.DatabaseStorageStats
import com.example.model.FlatReplyTo
import com.example.model.InvitationCode
import com.example.model.MemberStatus
import com.example.model.MentionableUser
import com.example.model.NotificationJumpTarget
import com.example.model.PrivacySettings
import com.example.model.StarRatingUtils
import com.example.model.ThemeModePreference
import com.example.model.TopAnimeRankedItem
import com.example.model.TopAnimeSource
import com.example.model.TopAnimeTimeframe
import com.example.model.UnseenDiscussionAnime
import com.example.model.UserNotificationItem
import com.example.model.UserProfile
import com.example.model.VisibilityLevel
import com.example.model.WatchStatus
import com.example.model.WatchlistLayoutMode
import com.example.model.YukiChatMessage
import com.example.model.YukiConnectionIssue
import com.example.model.YukiEmotionCategory
import com.example.model.YukiExpression
import com.example.model.YukiMemoryItem
import com.example.model.YukiMemoryProfile
import com.example.model.YukiProactiveBanner
import com.example.model.YukiProposedAction
import com.example.model.YukiUserSettings
import com.example.service.AniListMetadataProvider
import com.example.service.AppUpdateInfo
import com.example.service.CommunityEmojiCacheService
import com.example.service.DiscussionRealtimeEvent
import com.example.service.MyShuffleAnimeItem
import com.example.service.MyShuffleService
import com.example.service.NotificationRealtimeEvent
import com.example.service.SupabaseDatabaseService
import com.example.service.SupabaseDiscussionService
import com.example.service.YukiAssistantService
import com.example.ui.components.RandomSectionCategory
import com.example.util.DiscussionRules
import com.example.util.ErrorSanitizer
import com.example.worker.ScheduleUpdateWorker
import okhttp3.WebSocket
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDate

enum class ReviewSortOption(val label: String) {
    NEWEST("Newest"),
    HIGHEST_RATED("Highest Rated"),
    MOST_LIKED("Most Liked")
}

enum class OnboardingStage {
    NONE,
    USERNAME,
    AVATAR
}

data class DynamicIslandFeedback(
    val id: Long = System.currentTimeMillis(),
    val title: String,
    val subtitle: String,
    val animeId: Int? = null,
    val previousEpisode: Int? = null,
    val previousStatus: WatchStatus? = null,
    val canUndo: Boolean = false
)

class AnimeViewModel(application: Application) : AndroidViewModel(application) {
    private val database = AppDatabase.getInstance(application)
    private val metadataProvider = AniListMetadataProvider()
    private val repository = AnimeRepository(
        animeDao = database.animeDao(),
        historyDao = database.episodeHistoryDao(),
        apiCacheDao = database.apiCacheDao(),
        deletedAnimeDao = database.deletedAnimeDao(),
        savedAnimeDao = database.savedAnimeDao(),
        metadataProvider = metadataProvider,
        onCompactDatabase = { database.compactDatabase() }
    )
    private val preferencesRepo = PreferencesRepository(application)
    private val ownerVaultStore = OwnerVaultStore(application)
    private val supabaseAuth = SupabaseAuthService(application)
    private val supabaseDb = SupabaseDatabaseService()
    private val supabaseDiscussion = SupabaseDiscussionService()

    @Volatile
    private var activeOwnerKey: String? = null
    private val dirtyPendingSyncIds: MutableSet<Int> = java.util.concurrent.ConcurrentHashMap.newKeySet()
    private var snapshotPersistJob: Job? = null

    // App Preferences (DataStore)
    val preferences: StateFlow<AppPreferencesState> = preferencesRepo.preferencesFlow
        .stateIn(viewModelScope, SharingStarted.Eagerly, AppPreferencesState())

    // Global Feedback & Dynamic Island Morph State
    private val _userMessage = MutableStateFlow<String?>(null)
    val userMessage = _userMessage.asStateFlow()
    fun clearUserMessage() { _userMessage.value = null }
    fun showMessage(message: String) { _userMessage.value = message }

    private val _dynamicIslandFeedback = MutableStateFlow<DynamicIslandFeedback?>(null)
    val dynamicIslandFeedback = _dynamicIslandFeedback.asStateFlow()
    fun dismissDynamicIslandFeedback() { _dynamicIslandFeedback.value = null }

    // Explicit Rating & Community Note Submission Feedback State
    private val _ratingFeedbackMessage = MutableStateFlow<String?>(null)
    val ratingFeedbackMessage = _ratingFeedbackMessage.asStateFlow()
    fun clearRatingFeedback() { _ratingFeedbackMessage.value = null }

    private val _isSubmittingCommunityNote = MutableStateFlow(false)
    val isSubmittingCommunityNote = _isSubmittingCommunityNote.asStateFlow()

    private val _communityNoteFeedback = MutableStateFlow<String?>(null)
    val communityNoteFeedback = _communityNoteFeedback.asStateFlow()

    private val _communityNoteError = MutableStateFlow<String?>(null)
    val communityNoteError = _communityNoteError.asStateFlow()
    fun clearCommunityNoteFeedback() {
        _communityNoteFeedback.value = null
        _communityNoteError.value = null
    }

    // Discussion Comments, Mentions & Threaded Replies State
    private var activeDiscussionAnimeId: Int? = null
    private val _discussionComments = MutableStateFlow<List<AnimeCommentItem>>(emptyList())
    val discussionComments = _discussionComments.asStateFlow()

    private val _discussionTotalCount = MutableStateFlow(0)
    val discussionTotalCount = _discussionTotalCount.asStateFlow()

    private val _discussionHasMore = MutableStateFlow(false)
    val discussionHasMore = _discussionHasMore.asStateFlow()

    private val _isDiscussionLoading = MutableStateFlow(false)
    val isDiscussionLoading = _isDiscussionLoading.asStateFlow()

    // Community — Random Anime of the Day State (IST midnight reset + persistent cache)
    private val dailyRandomPrefs by lazy {
        application.getSharedPreferences(
            "au_daily_random_ist_prefs",
            android.content.Context.MODE_PRIVATE
        )
    }
    private val _dailyRandomAnime = MutableStateFlow<DailyAnimePick?>(null)
    val dailyRandomAnime = _dailyRandomAnime.asStateFlow()

    private val _isDailyRandomLoading = MutableStateFlow(false)
    val isDailyRandomLoading = _isDailyRandomLoading.asStateFlow()

    private val _dailyRandomError = MutableStateFlow<String?>(null)
    val dailyRandomError = _dailyRandomError.asStateFlow()
    private var dailyRandomFetchedIstDate: String? = null
    private var dailyRandomLoadJob: Job? = null
    private var dailyRandomMidnightWatcherJob: Job? = null

    // Community — My Shuffle Personal Random Anime Generator State (zero persistent storage, zero YouTube API)
    private val myShuffleService = MyShuffleService()
    private val _randomSectionCategory = MutableStateFlow(RandomSectionCategory.DAILY_PICK)
    val randomSectionCategory = _randomSectionCategory.asStateFlow()

    private val _myShuffleAnime = MutableStateFlow<MyShuffleAnimeItem?>(null)
    val myShuffleAnime = _myShuffleAnime.asStateFlow()

    private val _isMyShuffleLoading = MutableStateFlow(false)
    val isMyShuffleLoading = _isMyShuffleLoading.asStateFlow()

    private val _myShuffleError = MutableStateFlow<String?>(null)
    val myShuffleError = _myShuffleError.asStateFlow()

    private val _myShuffleSequence = MutableStateFlow(0)
    val myShuffleSequence = _myShuffleSequence.asStateFlow()
    private var myShuffleJob: Job? = null

    // Community — Top Anime Catalogue State
    private val _topAnimeSource = MutableStateFlow(TopAnimeSource.ALL)
    val topAnimeSource = _topAnimeSource.asStateFlow()

    private val _topAnimeLimit = MutableStateFlow(10)
    val topAnimeLimit = _topAnimeLimit.asStateFlow()

    private val _topAnimeTimeframe = MutableStateFlow(TopAnimeTimeframe.ALL_TIME)
    val topAnimeTimeframe = _topAnimeTimeframe.asStateFlow()

    private val _topAnimeItems = MutableStateFlow<List<TopAnimeRankedItem>>(emptyList())
    val topAnimeItems = _topAnimeItems.asStateFlow()

    private val _isTopAnimeLoading = MutableStateFlow(false)
    val isTopAnimeLoading = _isTopAnimeLoading.asStateFlow()

    private val _topAnimeError = MutableStateFlow<String?>(null)
    val topAnimeError = _topAnimeError.asStateFlow()
    private var topAnimeRequestSeq = 0L

    private val _isDiscussionSubmitting = MutableStateFlow(false)
    val isDiscussionSubmitting = _isDiscussionSubmitting.asStateFlow()

    private val _discussionSuccessMessage = MutableStateFlow<String?>(null)
    val discussionSuccessMessage = _discussionSuccessMessage.asStateFlow()

    private val _discussionErrorMessage = MutableStateFlow<String?>(null)
    val discussionErrorMessage = _discussionErrorMessage.asStateFlow()

    private val _mentionSuggestions = MutableStateFlow<List<MentionableUser>>(emptyList())
    val mentionSuggestions = _mentionSuggestions.asStateFlow()
    private var mentionSearchJob: Job? = null
    private var activeChatRealtimeSocket: WebSocket? = null
    private var activeRealtimeAnimeId: Int? = null
    private val chatProfileCache = LinkedHashMap<String, MentionableUser>()

    // Custom Community Emojis (Supabase Storage multi-layer cache)
    private val communityEmojiCache = CommunityEmojiCacheService(application)
    private val _communityEmojis = MutableStateFlow<List<CommunityEmoji>>(emptyList())
    val communityEmojis = _communityEmojis.asStateFlow()

    // Notifications State
    private val _notifications = MutableStateFlow<List<UserNotificationItem>>(emptyList())
    val notifications = _notifications.asStateFlow()

    private val _unreadNotificationCount = MutableStateFlow(0)
    val unreadNotificationCount = _unreadNotificationCount.asStateFlow()

    private val _unseenDiscussionAnime = MutableStateFlow<List<UnseenDiscussionAnime>>(emptyList())
    val unseenDiscussionAnime = _unseenDiscussionAnime.asStateFlow()

    private val _hasMoreNotifications = MutableStateFlow(false)
    val hasMoreNotifications = _hasMoreNotifications.asStateFlow()

    private val _isNotificationsLoading = MutableStateFlow(false)
    val isNotificationsLoading = _isNotificationsLoading.asStateFlow()

    private val _notificationsError = MutableStateFlow<String?>(null)
    val notificationsError = _notificationsError.asStateFlow()

    private val _pendingNotificationJump = MutableStateFlow<NotificationJumpTarget?>(null)
    val pendingNotificationJump = _pendingNotificationJump.asStateFlow()

    fun setPendingNotificationJump(target: NotificationJumpTarget) {
        _pendingNotificationJump.value = target
    }

    fun consumePendingNotificationJump() {
        _pendingNotificationJump.value = null
    }

    /**
     * Extracts deep-link routing fields from an Android push/local notification tap Intent
     * (works for foreground, background, and cold-start FCM taps) and schedules navigation
     * to the exact Anime Live Chat conversation and message.
     */
    fun handleNotificationTapIntent(intent: Intent?) {
        val extras = intent?.extras ?: return
        val animeIdStr = extras.getString("anime_id")?.trim().orEmpty()
        val animeId = animeIdStr.toIntOrNull()
            ?: extras.getInt("anime_id", 0).takeIf { it > 0 }
            ?: 0
        val notificationId = extras.getString("notification_id")?.trim().orEmpty()
        val commentId = extras.getString("comment_id")?.trim()?.takeIf { it.isNotEmpty() }
            ?: extras.getString("message_id")?.trim()?.takeIf { it.isNotEmpty() }
        val threadId = extras.getString("thread_id")?.trim()?.takeIf { it.isNotEmpty() }
        val replyId = extras.getString("reply_id")?.trim()?.takeIf { it.isNotEmpty() }

        if (notificationId.isNotEmpty()) {
            markNotificationRead(notificationId)
        }

        if (animeId > 0) {
            _pendingNotificationJump.value = NotificationJumpTarget(
                animeId = animeId,
                commentId = commentId.orEmpty(),
                threadId = threadId,
                replyId = replyId
            )
        }
    }

    fun syncPushDeviceRegistration(explicitSession: AuthSession? = null) {
        val session = explicitSession ?: _authSession.value ?: return
        if (!AppConfig.isSupabaseConfigured || session.userId.isBlank() || session.accessToken.isBlank()) {
            return
        }
        val appCtx = getApplication<Application>().applicationContext
        val deviceId = PushTokenSyncManager.getOrCreateDeviceId(appCtx)
        val permStatus = PushTokenSyncManager.resolvePermissionStatus(appCtx)
        val deviceName = PushTokenSyncManager.buildDeviceDisplayName()
        PushTokenSyncManager.fetchCurrentFcmToken(appCtx) { token ->
            viewModelScope.launch {
                supabaseDb.registerDeviceToken(
                    session = session,
                    deviceId = deviceId,
                    pushToken = token,
                    permissionStatus = permStatus,
                    deviceName = deviceName,
                    appVersion = BuildConfig.VERSION_NAME
                )
            }
        }
    }

    fun clearDiscussionFeedback() {
        _discussionSuccessMessage.value = null
        _discussionErrorMessage.value = null
    }

    private val _focusedArtworkUrl = MutableStateFlow<String?>(null)
    val focusedArtworkUrl = _focusedArtworkUrl.asStateFlow()
    fun updateFocusedArtwork(url: String?) {
        if (!url.isNullOrBlank()) {
            _focusedArtworkUrl.value = url
        }
    }

    // Auth & Membership State (zero-Keystore-IPC peek on main thread; full token decrypt runs immediately on Dispatchers.IO)
    private val initialFastHint = supabaseAuth.peekFastCachedProfileHint()
    val hasOptimisticSignedInAccount: Boolean = initialFastHint?.onboardingCompleted == true
    private val _authSession = MutableStateFlow<AuthSession?>(null)
    val authSession = _authSession.asStateFlow()

    private val _isRestoringSession = MutableStateFlow(initialFastHint != null)
    val isRestoringSession = _isRestoringSession.asStateFlow()

    private val _isLocalPreviewMode = MutableStateFlow(false)
    val isLocalPreviewMode = _isLocalPreviewMode.asStateFlow()

    private val _userProfile = MutableStateFlow<UserProfile?>(
        if (initialFastHint != null && initialFastHint.onboardingCompleted) {
            UserProfile(
                id = initialFastHint.userId,
                email = "",
                username = initialFastHint.username.takeIf { it.isNotBlank() && !it.contains("@") } ?: "Member",
                avatarKey = initialFastHint.avatarKey.ifBlank { BuiltInAvatar.AVATAR_1.key },
                memberStatus = MemberStatus.ACTIVE
            )
        } else null
    )
    val userProfile = _userProfile.asStateFlow()

    private val _isAuthLoading = MutableStateFlow(false)
    val isAuthLoading = _isAuthLoading.asStateFlow()

    private val _authError = MutableStateFlow<String?>(null)
    val authError = _authError.asStateFlow()

    private val _pendingEmailVerification = MutableStateFlow<String?>(null)
    val pendingEmailVerification = _pendingEmailVerification.asStateFlow()

    private val _needsInviteRedemption = MutableStateFlow(false)
    val needsInviteRedemption = _needsInviteRedemption.asStateFlow()

    private val _isSupabaseReady = MutableStateFlow(AppConfig.isSupabaseConfigured)
    val isSupabaseReady = _isSupabaseReady.asStateFlow()

    private val _isPasswordRecoveryPending = MutableStateFlow(false)
    val isPasswordRecoveryPending = _isPasswordRecoveryPending.asStateFlow()

    private val _onboardingStage = MutableStateFlow(OnboardingStage.NONE)
    val onboardingStage = _onboardingStage.asStateFlow()

    private val _pendingOnboardingUsername = MutableStateFlow("")
    val pendingOnboardingUsername = _pendingOnboardingUsername.asStateFlow()

    private val _isCheckingUsername = MutableStateFlow(false)
    val isCheckingUsername = _isCheckingUsername.asStateFlow()

    private val _usernameAvailabilityError = MutableStateFlow<String?>(null)
    val usernameAvailabilityError = _usernameAvailabilityError.asStateFlow()

    private val _profileError = MutableStateFlow<String?>(null)
    val profileError = _profileError.asStateFlow()

    private val _isProfileSaving = MutableStateFlow(false)
    val isProfileSaving = _isProfileSaving.asStateFlow()

    private val _isDeletingAccount = MutableStateFlow(false)
    val isDeletingAccount = _isDeletingAccount.asStateFlow()

    private val _deleteAccountError = MutableStateFlow<String?>(null)
    val deleteAccountError = _deleteAccountError.asStateFlow()

    private val _isChangingPassword = MutableStateFlow(false)
    val isChangingPassword = _isChangingPassword.asStateFlow()

    private val _isSendingPasswordOtp = MutableStateFlow(false)
    val isSendingPasswordOtp = _isSendingPasswordOtp.asStateFlow()

    private val _changePasswordOtpInfo = MutableStateFlow<String?>(null)
    val changePasswordOtpInfo = _changePasswordOtpInfo.asStateFlow()

    private val _changePasswordError = MutableStateFlow<String?>(null)
    val changePasswordError = _changePasswordError.asStateFlow()

    private val _availableUpdate = MutableStateFlow<AppUpdateInfo?>(null)
    val availableUpdate = _availableUpdate.asStateFlow()

    private val _isCheckingUpdate = MutableStateFlow(false)
    val isCheckingUpdate = _isCheckingUpdate.asStateFlow()

    private var pendingSignUpEmail: String? = null
    private var pendingSignUpPassword: String? = null
    private var verificationPollJob: Job? = null
    private var notificationPollJob: Job? = null
    @Volatile
    private var lastSilentCloudSyncAtMs: Long = 0L
    @Volatile
    private var lastCommunityBackgroundSyncAtMs: Long = 0L
    @Volatile
    private var lastUnreadReconcileAtMs: Long = 0L
    @Volatile
    private var isAwaitingExternalOAuth = false
    @Volatile
    private var isProcessingAuthCallback = false

    private fun hasCompletedProfile(profile: UserProfile?): Boolean {
        if (profile == null) return false
        val cleanName = profile.username.trim()
        return cleanName.length >= 2 &&
            !cleanName.startsWith("traveler_", ignoreCase = true) &&
            !cleanName.contains("@")
    }

    private val _privacySettings = MutableStateFlow(PrivacySettings())
    val privacySettings = _privacySettings.asStateFlow()

    // Watchlist (Library) & Independent Home Schedule
    val watchlist: StateFlow<List<AnimeEntity>> = repository.watchlist
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val homeAnime: StateFlow<List<AnimeEntity>> = repository.homeTrackedAnime
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val favorites: StateFlow<List<AnimeEntity>> = repository.favorites
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000L), emptyList())

    val selectedDay = MutableStateFlow(com.example.model.DailyAnimeFormatters.currentIstDayOfWeek())
    @OptIn(ExperimentalCoroutinesApi::class)
    val dayAnime: StateFlow<List<AnimeEntity>> = selectedDay
        .flatMapLatest { day -> repository.getPlannerAnimeByDay(day) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000L), emptyList())

    @OptIn(ExperimentalCoroutinesApi::class)
    val homeDayAnime: StateFlow<List<AnimeEntity>> = selectedDay
        .flatMapLatest { day -> repository.getHomeAnimeByDay(day) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000L), emptyList())

    // Home Highlights
    private val _trendingAnime = MutableStateFlow<List<AnimeEntity>>(emptyList())
    val trendingAnime = _trendingAnime.asStateFlow()

    private val _isHomeRefreshing = MutableStateFlow(false)
    val isHomeRefreshing = _isHomeRefreshing.asStateFlow()

    private val _homeError = MutableStateFlow<String?>(null)
    val homeError = _homeError.asStateFlow()

    // Discover & Search
    private val _searchQuery = MutableStateFlow("")
    val searchQuery = _searchQuery.asStateFlow()

    private val _filterState = MutableStateFlow(DiscoverFilterState())
    val filterState = _filterState.asStateFlow()

    private val _searchResults = MutableStateFlow<List<AnimeEntity>>(emptyList())
    val searchResults = _searchResults.asStateFlow()

    private val _isSearching = MutableStateFlow(false)
    val isSearching = _isSearching.asStateFlow()

    private val _isNextPageLoading = MutableStateFlow(false)
    val isNextPageLoading = _isNextPageLoading.asStateFlow()

    private val _hasNextDiscoverPage = MutableStateFlow(true)
    val hasNextDiscoverPageState = _hasNextDiscoverPage.asStateFlow()

    private val _discoverLastPageStartIndex = MutableStateFlow(0)
    val discoverLastPageStartIndex = _discoverLastPageStartIndex.asStateFlow()

    private val _searchError = MutableStateFlow<String?>(null)
    val searchError = _searchError.asStateFlow()

    private var currentDiscoverPage = 1
    private var hasNextDiscoverPage = true
    private var searchJob: Job? = null

    // Anime Detail
    private val seasonOverridePrefs by lazy {
        application.getSharedPreferences(
            "anime_universe_season_overrides_v1",
            android.content.Context.MODE_PRIVATE
        )
    }
    private val customizationUnlockPrefs by lazy {
        application.getSharedPreferences(
            "anime_universe_customization_unlock_v1",
            android.content.Context.MODE_PRIVATE
        )
    }
    private val _commentDecorationDisplayMode = MutableStateFlow(
        com.example.model.CommentDecorationDisplayMode.FULL
    )
    val commentDecorationDisplayMode = _commentDecorationDisplayMode.asStateFlow()

    fun setCommentDecorationDisplayMode(mode: com.example.model.CommentDecorationDisplayMode) {
        _commentDecorationDisplayMode.value = mode
        customizationUnlockPrefs.edit().putString("comment_dec_display_mode", mode.storageValue).apply()
    }
    private val _franchiseSeasonOverrides = MutableStateFlow<Map<Int, com.example.model.FranchiseSeasonOverrideMode>>(
        emptyMap()
    )
    val franchiseSeasonOverrides = _franchiseSeasonOverrides.asStateFlow()
    private var lastDetailRootMedia: com.example.data.remote.AniListMedia? = null

    private fun loadSavedFranchiseOverrides(): Map<Int, com.example.model.FranchiseSeasonOverrideMode> {
        val result = mutableMapOf<Int, com.example.model.FranchiseSeasonOverrideMode>()
        for ((k, v) in seasonOverridePrefs.all) {
            val fid = k.toIntOrNull() ?: continue
            val mode = com.example.model.FranchiseSeasonOverrideMode.fromStorage(v as? String)
            if (mode != com.example.model.FranchiseSeasonOverrideMode.AUTO) {
                result[fid] = mode
            }
        }
        return result
    }

    private val _selectedAnimeId = MutableStateFlow<Int?>(null)
    @OptIn(ExperimentalCoroutinesApi::class)
    val selectedAnimeDetail: StateFlow<AnimeEntity?> = _selectedAnimeId
        .flatMapLatest { id -> if (id != null) repository.getAnimeById(id) else flowOf(null) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000L), null)

    private val _selectedRichDetail = MutableStateFlow<AnimeRichDetail?>(null)
    val selectedRichDetail = _selectedRichDetail.asStateFlow()

    private val _isDetailLoading = MutableStateFlow(false)
    val isDetailLoading = _isDetailLoading.asStateFlow()

    private val _animeReviews = MutableStateFlow<List<CommunityReview>>(emptyList())
    val animeReviews = _animeReviews.asStateFlow()

    // Collections
    private val _collections = MutableStateFlow<List<AnimeCollection>>(emptyList())
    val collections = _collections.asStateFlow()

    // Community
    private val _communityCapacity = MutableStateFlow(CommunityCapacity())
    val communityCapacity = _communityCapacity.asStateFlow()

    private val _communityMembers = MutableStateFlow<List<CommunityMember>>(emptyList())
    val communityMembers = _communityMembers.asStateFlow()

    private val _communityReviews = MutableStateFlow<List<CommunityReview>>(emptyList())
    val communityReviews = _communityReviews.asStateFlow()

    private val _communityActivity = MutableStateFlow<List<CommunityActivityItem>>(emptyList())
    val communityActivity = _communityActivity.asStateFlow()

    private val _isCommunityLoading = MutableStateFlow(false)
    val isCommunityLoading = _isCommunityLoading.asStateFlow()

    private val _communityError = MutableStateFlow<String?>(null)
    val communityError = _communityError.asStateFlow()

    private val _reviewSortOption = MutableStateFlow(ReviewSortOption.NEWEST)
    val reviewSortOption = _reviewSortOption.asStateFlow()

    // Selected Member Inspection
    private val _inspectedMemberWatchlist = MutableStateFlow<List<AnimeEntity>>(emptyList())
    val inspectedMemberWatchlist = _inspectedMemberWatchlist.asStateFlow()

    private val _inspectedMemberCollections = MutableStateFlow<List<AnimeCollection>>(emptyList())
    val inspectedMemberCollections = _inspectedMemberCollections.asStateFlow()

    private val _isMemberInspectLoading = MutableStateFlow(false)
    val isMemberInspectLoading = _isMemberInspectLoading.asStateFlow()

    // Admin Invitations & 500 MB Storage Monitoring
    private val _invitations = MutableStateFlow<List<InvitationCode>>(emptyList())
    val invitations = _invitations.asStateFlow()

    private val _storageStats = MutableStateFlow<DatabaseStorageStats?>(null)
    val storageStats = _storageStats.asStateFlow()

    private val _isStorageStatsLoading = MutableStateFlow(false)
    val isStorageStatsLoading = _isStorageStatsLoading.asStateFlow()

    private var hasTriggeredInitialAuthRestore = false
    private val notificationSyncReducer = NotificationSyncReducer()
    private val alertedSystemNotificationIds = mutableSetOf<String>()
    private var hasPrimedSystemNotifications = false
    private var notificationRealtimeSocket: WebSocket? = null
    private var notificationRealtimeUserId: String? = null
    private var notificationRealtimeToken: String? = null
    private var notificationReconnectJob: Job? = null

    // Yuki AI Assistant State
    private val yukiService = YukiAssistantService(application)
    private val _yukiSettings = MutableStateFlow(yukiService.readLocalSettings())
    val yukiSettings = _yukiSettings.asStateFlow()

    private val _yukiMemory = MutableStateFlow(YukiMemoryProfile())
    val yukiMemory = _yukiMemory.asStateFlow()

    private val _yukiExpressions = MutableStateFlow<List<YukiExpression>>(emptyList())
    val yukiExpressions = _yukiExpressions.asStateFlow()
    private val _yukiExpressionCount = MutableStateFlow(0)
    val yukiExpressionCount = _yukiExpressionCount.asStateFlow()

    private val _yukiCurrentEmotion = MutableStateFlow(YukiEmotionCategory.NEUTRAL)
    val yukiCurrentEmotion = _yukiCurrentEmotion.asStateFlow()

    private val _yukiCurrentExpressionId = MutableStateFlow("neutral")
    val yukiCurrentExpressionId = _yukiCurrentExpressionId.asStateFlow()

    private val _yukiCurrentExpressionUrl = MutableStateFlow<String?>(null)
    val yukiCurrentExpressionUrl = _yukiCurrentExpressionUrl.asStateFlow()

    private val _yukiSleepyExpressionUrl = MutableStateFlow<String?>(null)
    val yukiSleepyExpressionUrl = _yukiSleepyExpressionUrl.asStateFlow()

    private val _yukiMessages = MutableStateFlow<List<YukiChatMessage>>(
        yukiService.readPersistedMessages().ifEmpty {
            buildInitialYukiMessages(_yukiSettings.value.preferredLanguage)
        }
    )
    val yukiMessages = _yukiMessages.asStateFlow()

    private fun buildInitialYukiMessages(preferredLanguage: String): List<YukiChatMessage> {
        val norm = com.example.model.YukiLanguageHelper.normalizeLanguage(preferredLanguage)
        return if (norm.isBlank()) {
            listOf(
                YukiChatMessage(
                    id = "yuki_welcome",
                    isUser = false,
                    text = com.example.model.YukiLanguageHelper.firstAskLanguageMessage(),
                    emotion = YukiEmotionCategory.CONFUSED,
                    showLanguagePicker = true
                )
            )
        } else {
            listOf(
                YukiChatMessage(
                    id = "yuki_welcome",
                    isUser = false,
                    text = com.example.model.YukiLanguageHelper.welcomeMessage(norm),
                    emotion = YukiEmotionCategory.TSUNDERE,
                    showLanguagePicker = false
                )
            )
        }
    }

    private val _isYukiSending = MutableStateFlow(false)
    val isYukiSending = _isYukiSending.asStateFlow()

    private val _yukiConnectionIssue = MutableStateFlow(YukiConnectionIssue.NONE)
    val yukiConnectionIssue = _yukiConnectionIssue.asStateFlow()

    private val _yukiProactiveBanner = MutableStateFlow<YukiProactiveBanner?>(null)
    val yukiProactiveBanner = _yukiProactiveBanner.asStateFlow()

    private var hasInitializedYukiForUserId: String? = null
    private var hasCheckedYukiProactiveThisSession = false
    private var lastSentYukiText: String = ""
    private var lastSentYukiAtMs: Long = 0L
    private val yukiRequestSeq = java.util.concurrent.atomic.AtomicLong(0L)

    private fun resetYukiUserSessionState() {
        yukiRequestSeq.incrementAndGet()
        yukiService.clearUserSessionLocalState()
        hasInitializedYukiForUserId = null
        hasCheckedYukiProactiveThisSession = false
        lastSentYukiText = ""
        lastSentYukiAtMs = 0L
        _isYukiSending.value = false
        _yukiProactiveBanner.value = null
        _yukiMemory.value = YukiMemoryProfile()
        _yukiSettings.value = YukiUserSettings()
        _yukiCurrentEmotion.value = YukiEmotionCategory.NEUTRAL
        _yukiCurrentExpressionId.value = "neutral"
        _yukiCurrentExpressionUrl.value = yukiService.resolveExpressionUrl(null, YukiEmotionCategory.NEUTRAL, _yukiExpressions.value)
        _yukiMessages.value = buildInitialYukiMessages("")
    }

    init {
        viewModelScope.launch(Dispatchers.IO) {
            _commentDecorationDisplayMode.value = com.example.model.CommentDecorationDisplayMode.fromStorage(
                customizationUnlockPrefs.getString("comment_dec_display_mode", "FULL")
            )
            _franchiseSeasonOverrides.value = loadSavedFranchiseOverrides()
            restoreCachedDailyRandomForTodayIst()
            val cachedExprs = yukiService.readCachedExpressionsSync()
            if (cachedExprs.isNotEmpty()) {
                _yukiExpressions.value = cachedExprs
                _yukiExpressionCount.value = cachedExprs.size
                _yukiSleepyExpressionUrl.value = yukiService.resolveExpressionUrl(null, YukiEmotionCategory.SLEEPY, cachedExprs)
                val lastBot = _yukiMessages.value.lastOrNull { !it.isUser }
                if (lastBot != null) {
                    _yukiCurrentEmotion.value = lastBot.emotion
                    _yukiCurrentExpressionId.value = lastBot.expressionId
                    _yukiCurrentExpressionUrl.value = lastBot.expressionUrl
                        ?: yukiService.resolveExpressionUrl(lastBot.expressionId, lastBot.emotion, cachedExprs)
                } else {
                    _yukiCurrentExpressionUrl.value = yukiService.resolveExpressionUrl(null, YukiEmotionCategory.TSUNDERE, cachedExprs)
                }
            }
        }
        startDailyRandomIstMidnightWatcher()
        restoreSessionAndInitialData()
        observeAuthSessionForNotifications()
        startAutoCloudSyncLoop()
        startRealtimeNotificationPolling()
    }

    private fun buildOptimisticProfile(session: AuthSession): UserProfile {
        return _userProfile.value ?: UserProfile(
            id = session.userId,
            email = session.email,
            username = session.pendingUsername.takeIf { it.isNotBlank() && !it.contains("@") } ?: "Member",
            avatarKey = session.pendingAvatarKey.ifBlank { BuiltInAvatar.AVATAR_1.key },
            memberStatus = MemberStatus.ACTIVE
        )
    }

    private suspend fun persistCurrentOwnerVaultSnapshot() {
        val key = activeOwnerKey ?: return
        val items = repository.getTrackedAnimeSnapshot()
        val deletedIds = repository.getDeletedAnimeIdsSnapshot()
        ownerVaultStore.saveOwnerVault(key, items, deletedIds)
    }

    private fun scheduleOwnerVaultSnapshotPersist() {
        snapshotPersistJob?.cancel()
        snapshotPersistJob = viewModelScope.launch(Dispatchers.IO) {
            delay(250L)
            persistCurrentOwnerVaultSnapshot()
        }
    }

    private suspend fun switchToOwnerVault(targetOwnerKey: String) {
        val currentKey = activeOwnerKey ?: ownerVaultStore.getLastActiveOwnerKey()
        if (currentKey != null && currentKey != targetOwnerKey) {
            val prevItems = repository.getTrackedAnimeSnapshot()
            val prevDeleted = repository.getDeletedAnimeIdsSnapshot()
            ownerVaultStore.saveOwnerVault(currentKey, prevItems, prevDeleted)
            dirtyPendingSyncIds.clear()
        }
        val alreadyOwnsRoom = currentKey == targetOwnerKey && activeOwnerKey == targetOwnerKey
        if (!alreadyOwnsRoom) {
            val targetSnap = ownerVaultStore.loadOwnerVault(targetOwnerKey)
            if (currentKey != targetOwnerKey) {
                repository.restoreOwnerTrackedItems(targetSnap.items, targetSnap.deletedAnimeIds)
            } else {
                // Same owner across app restart: merge snapshot safely without losing offline edits
                repository.reconcileSavedAnime()
                if (targetSnap.items.isNotEmpty()) {
                    val currentIds = repository.getTrackedAnimeSnapshot().map { it.id }.toSet()
                    val missingFromRoom = targetSnap.items.filter { it.id !in currentIds }
                    if (missingFromRoom.isNotEmpty()) {
                        repository.syncCloudWatchlistEntries(missingFromRoom, replaceMissingFromCloud = false)
                    }
                }
            }
            activeOwnerKey = targetOwnerKey
            ownerVaultStore.setLastActiveOwnerKey(targetOwnerKey)
            syncDisplayedCatalogPersonalFlags()
        }
    }

    private fun syncDisplayedCatalogPersonalFlags(overrides: Map<Int, AnimeEntity?> = emptyMap()) {
        val trackedById = watchlist.value.associateBy { it.id }.toMutableMap<Int, AnimeEntity?>()
        overrides.forEach { (id, entity) ->
            if (entity != null && entity.inWatchlist) {
                trackedById[id] = entity
            } else {
                trackedById.remove(id)
            }
        }
        fun clearFlags(entity: AnimeEntity): AnimeEntity {
            val mine = trackedById[entity.id]
            return if (mine != null) {
                entity.copy(
                    inHome = mine.inHome,
                    inWatchlist = mine.inWatchlist,
                    isWishlist = mine.isWishlist,
                    isFavorite = mine.isFavorite,
                    isPinned = mine.isPinned,
                    watchedEpisodeCount = mine.watchedEpisodeCount,
                    userSeason = mine.userSeason,
                    userStatus = mine.userStatus,
                    userScore = mine.userScore,
                    isWatched = mine.isWatched,
                    userNotes = mine.userNotes
                )
            } else {
                entity.copy(
                    inHome = false,
                    inWatchlist = false,
                    isWishlist = false,
                    isFavorite = false,
                    isPinned = false,
                    watchedEpisodeCount = 0,
                    userSeason = 1,
                    userStatus = null,
                    userScore = null,
                    isWatched = false,
                    userNotes = null
                )
            }
        }
        _searchResults.value = _searchResults.value.map(::clearFlags)
        _trendingAnime.value = _trendingAnime.value.map(::clearFlags)
    }

    private suspend fun migrateGuestVaultToAccountIfNeeded(@Suppress("UNUSED_PARAMETER") session: AuthSession) {
        // Never automatically migrate guest session items into an authenticated user's account
        ownerVaultStore.setGuestModeActive(false)
    }

    private fun restoreSessionAndInitialData() {
        viewModelScope.launch(Dispatchers.IO) {
            // Decrypt saved session off the main thread immediately before any network calls
            val saved = supabaseAuth.getSavedSession()
            if (saved != null) {
                _authSession.value = saved
                _isLocalPreviewMode.value = false
                if (saved.onboardingCompleted && _userProfile.value == null) {
                    _userProfile.value = buildOptimisticProfile(saved)
                }
                // Unblock UI immediately while local vault reconciliation completes in background
                _isRestoringSession.value = false
                ownerVaultStore.setGuestModeActive(false)
                switchToOwnerVault(OwnerVaultStore.userKey(saved.userId))
            } else if (!_isLocalPreviewMode.value) {
                // On Login screen with no active account: unblock AuthScreen immediately
                _isRestoringSession.value = false
                repository.clearUserTrackingStateOnly()
                ownerVaultStore.setLastActiveOwnerKey(null)
                activeOwnerKey = null
            } else {
                _isRestoringSession.value = false
            }

            preferencesRepo.preferencesFlow.collect { prefs ->
                AppConfig.updateRuntimeSupabaseConfig(prefs.supabaseUrl, prefs.supabaseAnonKey)
                val ready = AppConfig.isSupabaseConfigured
                _isSupabaseReady.value = ready
                if (ready && !hasTriggeredInitialAuthRestore) {
                    hasTriggeredInitialAuthRestore = true
                    val currentSaved = _authSession.value ?: supabaseAuth.getSavedSession()
                    if (currentSaved != null) {
                        if (currentSaved.onboardingCompleted && _userProfile.value == null) {
                            _userProfile.value = buildOptimisticProfile(currentSaved)
                        }
                        val refreshed = supabaseAuth.refreshSessionIfNeeded(currentSaved)
                        if (refreshed.isSuccess) {
                            val activeSession = refreshed.getOrThrow()
                            val profileRes = supabaseDb.fetchCurrentProfile(activeSession)
                            val loaded = profileRes.getOrNull()
                            val completed = if (profileRes.isSuccess) {
                                hasCompletedProfile(loaded)
                            } else {
                                activeSession.onboardingCompleted &&
                                    (loaded == null || hasCompletedProfile(loaded))
                            }
                            if (loaded != null) {
                                supabaseAuth.cacheProfileSnapshot(loaded.username, loaded.avatarKey)
                            }
                            val finalizedSession = if (completed && !activeSession.onboardingCompleted && loaded != null) {
                                activeSession.copy(
                                    pendingUsername = loaded.username,
                                    pendingAvatarKey = loaded.avatarKey,
                                    onboardingCompleted = true
                                ).also { supabaseAuth.saveSession(it) }
                            } else {
                                activeSession
                            }
                            _authSession.value = finalizedSession
                            if (!completed) {
                                _userProfile.value = loaded
                                _onboardingStage.value = OnboardingStage.USERNAME
                            } else {
                                _onboardingStage.value = OnboardingStage.NONE
                                if (loaded != null) {
                                    _userProfile.value = loaded
                                    checkAndNotifyCustomizationUnlock(loaded.id, loaded.xp)
                                }
                                loadAuthenticatedWorkspace(finalizedSession)
                            }
                        } else if (refreshed.exceptionOrNull() is SupabaseAuthService.SessionRevokedException) {
                            supabaseAuth.clearSession()
                            repository.clearUserTrackingStateOnly()
                            ownerVaultStore.setLastActiveOwnerKey(null)
                            activeOwnerKey = null
                            _authSession.value = null
                            _userProfile.value = null
                            _userMessage.value = "Your session expired. Please sign in again."
                        } else {
                            // Transient network/offline error: keep cached session active and load local workspace
                            loadAuthenticatedWorkspace(currentSaved)
                        }
                    }
                }
            }
        }
        viewModelScope.launch(Dispatchers.IO) {
            delay(150L)
            refreshHome()
            // Defer storage compaction & update check so they never contend with first-frame startup
            delay(2_000L)
            repository.pruneAndCompactStorage()
            checkForUpdates(manual = false)
        }
    }

    private fun startAutoCloudSyncLoop() {
        viewModelScope.launch {
            while (isActive) {
                delay(480_000L)
                if (AppVisibilityTracker.isAppVisible) {
                    triggerSilentCloudSync()
                }
            }
        }
    }

    fun triggerSilentCloudSync() {
        val current = _authSession.value ?: return
        if (_onboardingStage.value != OnboardingStage.NONE || !current.onboardingCompleted) return
        val capturedUserId = current.userId
        val syncNowMs = System.currentTimeMillis()
        lastSilentCloudSyncAtMs = syncNowMs
        viewModelScope.launch {
            val activeSession = supabaseAuth.refreshSessionIfNeeded(current).getOrDefault(current)
            if (_authSession.value?.userId != capturedUserId) return@launch
            if (activeSession.accessToken != current.accessToken) {
                _authSession.value = activeSession
            }
            if (dirtyPendingSyncIds.isNotEmpty()) {
                val pendingSnapshot = repository.getTrackedAnimeSnapshot().filter { it.id in dirtyPendingSyncIds }
                pendingSnapshot.forEach { item ->
                    supabaseDb.upsertUserAnimeEntry(activeSession, item).onSuccess {
                        dirtyPendingSyncIds.remove(item.id)
                    }
                }
            }
            val shouldSkipWatchlistAndCols =
                dirtyPendingSyncIds.isEmpty() &&
                repository.getTrackedAnimeSnapshot().isNotEmpty() &&
                supabaseDb.isUserCloudUnchanged(activeSession, capturedUserId)
            if (!shouldSkipWatchlistAndCols) {
                supabaseDb.fetchUserWatchlist(activeSession).onSuccess { cloudItems ->
                    if (_authSession.value?.userId != capturedUserId) return@onSuccess
                    repository.syncCloudWatchlistEntries(
                        cloudItems = cloudItems,
                        replaceMissingFromCloud = true,
                        protectedPendingIds = dirtyPendingSyncIds.toSet()
                    )
                    persistCurrentOwnerVaultSnapshot()
                    syncDisplayedCatalogPersonalFlags()
                }
                supabaseDb.fetchCollections(activeSession, creatorUserId = capturedUserId).onSuccess { cols ->
                    if (_authSession.value?.userId == capturedUserId) {
                        _collections.value = cols
                    }
                }
            }
            val nowAfterWatchlist = System.currentTimeMillis()
            if (_userProfile.value?.memberStatus == MemberStatus.ACTIVE &&
                nowAfterWatchlist - lastCommunityBackgroundSyncAtMs >= 600_000L
            ) {
                lastCommunityBackgroundSyncAtMs = nowAfterWatchlist
                val skipCommunityDownload =
                    _communityReviews.value.isNotEmpty() &&
                    supabaseDb.isCommunityFeedUnchanged(activeSession)
                if (!skipCommunityDownload) {
                    val membersRes = supabaseDb.fetchCommunityMembers(activeSession, forceRefresh = false)
                    membersRes.onSuccess { members ->
                        if (_authSession.value?.userId != capturedUserId) return@onSuccess
                        _communityMembers.value = members
                        supabaseDb.fetchCommunityFeed(activeSession, members).onSuccess { (reviews, activity) ->
                            if (_authSession.value?.userId == capturedUserId) {
                                _communityReviews.value = sortReviews(reviews, _reviewSortOption.value)
                                _communityActivity.value = activity
                            }
                        }
                    }
                }
            }
            ensureNotificationRealtimeConnected(activeSession)
            if (notificationRealtimeSocket == null ||
                System.currentTimeMillis() - lastUnreadReconcileAtMs >= 300_000L
            ) {
                reconcileUnreadNotificationCount(activeSession)
            }
        }
    }

    fun onAppForegrounded() {
        if (isAwaitingExternalOAuth && !isProcessingAuthCallback && _authSession.value == null) {
            isAwaitingExternalOAuth = false
            _isAuthLoading.value = false
        }
        val nowMs = System.currentTimeMillis()
        val current = _authSession.value
        if (current != null && AppConfig.isSupabaseConfigured) {
            ensureNotificationRealtimeConnected(current)
            if (notificationRealtimeSocket == null || nowMs - lastUnreadReconcileAtMs >= 180_000L) {
                reconcileUnreadNotificationCount(current)
            }
            syncPushDeviceRegistration(current)
        }
        if (nowMs - lastSilentCloudSyncAtMs >= 90_000L) {
            triggerSilentCloudSync()
        }
    }

    private fun observeAuthSessionForNotifications() {
        viewModelScope.launch {
            _authSession.collect { session ->
                if (session == null || session.userId.isBlank() || session.accessToken.isBlank()) {
                    stopNotificationRealtime()
                    notificationSyncReducer.reset()
                    _unreadNotificationCount.value = 0
                    _unseenDiscussionAnime.value = emptyList()
                    _notifications.value = emptyList()
                } else if (AppConfig.isSupabaseConfigured) {
                    if (notificationRealtimeUserId != session.userId) {
                        notificationSyncReducer.reset()
                    }
                    ensureNotificationRealtimeConnected(session)
                    reconcileUnreadNotificationCount(session)
                    syncPushDeviceRegistration(session)
                }
            }
        }
    }

    private fun ensureNotificationRealtimeConnected(session: AuthSession) {
        if (!AppConfig.isSupabaseConfigured || session.userId.isBlank() || session.accessToken.isBlank()) {
            stopNotificationRealtime()
            return
        }
        if (notificationRealtimeSocket != null &&
            notificationRealtimeUserId == session.userId &&
            notificationRealtimeToken == session.accessToken
        ) {
            return
        }
        stopNotificationRealtime()
        val capturedUserId = session.userId
        val capturedToken = session.accessToken
        notificationRealtimeUserId = capturedUserId
        notificationRealtimeToken = capturedToken
        notificationRealtimeSocket = supabaseDiscussion.subscribeToUserNotificationsRealtime(
            session = session,
            onEvent = { ev ->
                viewModelScope.launch {
                    handleNotificationRealtimeEvent(ev, capturedUserId)
                }
            },
            onConnected = {
                viewModelScope.launch {
                    val active = _authSession.value
                    if (active != null && active.userId == capturedUserId) {
                        reconcileUnreadNotificationCount(active)
                    }
                }
            },
            onDisconnected = {
                viewModelScope.launch {
                    if (notificationRealtimeUserId == capturedUserId) {
                        notificationRealtimeSocket = null
                    }
                    notificationReconnectJob?.cancel()
                    notificationReconnectJob = viewModelScope.launch {
                        delay(5_000L)
                        val latest = _authSession.value
                        if (latest != null &&
                            latest.userId == capturedUserId &&
                            AppConfig.isSupabaseConfigured &&
                            AppVisibilityTracker.isAppVisible
                        ) {
                            val refreshed = supabaseAuth.refreshSessionIfNeeded(latest).getOrDefault(latest)
                            if (refreshed.accessToken != latest.accessToken && _authSession.value?.userId == capturedUserId) {
                                _authSession.value = refreshed
                            }
                            ensureNotificationRealtimeConnected(refreshed)
                        }
                    }
                }
            }
        )
    }

    private fun stopNotificationRealtime() {
        notificationReconnectJob?.cancel()
        notificationReconnectJob = null
        runCatching { notificationRealtimeSocket?.close(1000, "closed") }
        notificationRealtimeSocket = null
        notificationRealtimeUserId = null
        notificationRealtimeToken = null
    }

    private fun handleNotificationRealtimeEvent(
        ev: NotificationRealtimeEvent,
        expectedUserId: String
    ) {
        val currentSession = _authSession.value ?: return
        if (currentSession.userId != expectedUserId) return

        when (ev) {
            is NotificationRealtimeEvent.Insert -> {
                val outcome = notificationSyncReducer.onRealtimeInsert(
                    notificationId = ev.id,
                    recipientUserId = ev.recipientUserId,
                    currentUserId = currentSession.userId,
                    isRead = ev.isRead
                )
                if (outcome.delta != 0) {
                    _unreadNotificationCount.value = outcome.unreadCount
                    if (!ev.isRead && ev.id.isNotBlank()) {
                        val appCtx = getApplication<Application>().applicationContext
                        val isNew = PushTokenSyncManager.markSeenIfNew(appCtx, ev.id)
                        alertedSystemNotificationIds.add(ev.id)
                        when {
                            AppVisibilityTracker.isViewingConversation(ev.animeId) -> {
                                // Already viewing this exact conversation: update silently and clear unread flag.
                                markNotificationRead(ev.id)
                            }
                            isNew && AppVisibilityTracker.isAppActiveAndFocused -> {
                                val preview = ev.previewText.trim().ifEmpty { "Open Anime Universe to view your new message." }
                                AppVisibilityTracker.emitForegroundAlert(
                                    InAppNotificationBannerData(
                                        id = ev.id,
                                        title = "Anime Universe • Community Alert",
                                        body = preview,
                                        type = "message",
                                        animeId = ev.animeId
                                    )
                                )
                            }
                        }
                    }
                    reconcileUnseenAnimeMetadataOnly(currentSession)
                }
            }
            is NotificationRealtimeEvent.Update -> {
                val outcome = notificationSyncReducer.onRealtimeUpdate(
                    notificationId = ev.id,
                    recipientUserId = ev.recipientUserId,
                    currentUserId = currentSession.userId,
                    oldIsRead = ev.oldIsRead,
                    newIsRead = ev.newIsRead,
                    readAt = ev.readAt
                )
                _notifications.value = _notifications.value.map { item ->
                    if (item.id == ev.id) {
                        item.copy(
                            isRead = ev.newIsRead,
                            readAt = ev.readAt ?: item.readAt
                        )
                    } else item
                }
                _unreadNotificationCount.value = outcome.unreadCount
                if (outcome.unreadCount == 0) {
                    _unseenDiscussionAnime.value = emptyList()
                } else if (ev.newIsRead && ev.animeId > 0) {
                    val stillUnreadForAnime = _notifications.value.any { it.animeId == ev.animeId && !it.isRead }
                    if (!stillUnreadForAnime && _notifications.value.any { it.id == ev.id }) {
                        _unseenDiscussionAnime.value = _unseenDiscussionAnime.value.filterNot { it.animeId == ev.animeId }
                    }
                }
                if (outcome.needsReconcile) {
                    reconcileUnreadNotificationCount(currentSession)
                }
            }
        }
    }

    private fun reconcileUnseenAnimeMetadataOnly(session: AuthSession) {
        val capturedUserId = session.userId
        val startGen = notificationSyncReducer.currentGeneration()
        viewModelScope.launch {
            supabaseDiscussion.fetchUnseenDiscussionAnime(session).onSuccess { summary ->
                if (_authSession.value?.userId != capturedUserId) return@onSuccess
                if (startGen < notificationSyncReducer.currentGeneration()) return@onSuccess
                _unseenDiscussionAnime.value = if (_unreadNotificationCount.value == 0) emptyList() else summary.anime
            }
        }
    }

    fun reconcileUnreadNotificationCount(explicitSession: AuthSession? = null) {
        val session = explicitSession ?: _authSession.value ?: return
        if (!AppConfig.isSupabaseConfigured || session.userId.isBlank()) return
        lastUnreadReconcileAtMs = System.currentTimeMillis()
        val capturedUserId = session.userId
        val startGen = notificationSyncReducer.currentGeneration()
        viewModelScope.launch {
            val activeSession = supabaseAuth.refreshSessionIfNeeded(session).getOrDefault(session)
            if (_authSession.value?.userId != capturedUserId) return@launch
            if (activeSession.accessToken != session.accessToken) {
                _authSession.value = activeSession
            }
            val snapRes = supabaseDiscussion.fetchAuthoritativeUnreadSnapshot(activeSession)
            val summaryRes = supabaseDiscussion.fetchUnseenDiscussionAnime(activeSession)
            if (_authSession.value?.userId != capturedUserId) return@launch

            val snap = snapRes.getOrNull()
            if (snap != null) {
                val newlyDetectedIds = if (hasPrimedSystemNotifications) {
                    snap.unreadIds.filter { it !in alertedSystemNotificationIds }
                } else {
                    emptyList()
                }
                alertedSystemNotificationIds.addAll(snap.unreadIds)
                hasPrimedSystemNotifications = true

                val applied = notificationSyncReducer.applyAuthoritativeUnreadIds(
                    fetchedUnreadIds = snap.unreadIds,
                    fetchStartedGeneration = startGen
                )
                if (applied) {
                    val exactCount = notificationSyncReducer.unreadCount
                    _unreadNotificationCount.value = exactCount
                    val unreadSet = snap.unreadIds
                    if (_notifications.value.isNotEmpty()) {
                        _notifications.value = _notifications.value.map { item ->
                            val shouldBeUnread = item.id in unreadSet
                            if (item.isRead == shouldBeUnread) {
                                item.copy(isRead = !shouldBeUnread)
                            } else item
                        }
                    }
                    val summaryAnime = summaryRes.getOrNull()?.anime
                    _unseenDiscussionAnime.value = if (exactCount == 0) {
                        emptyList()
                    } else {
                        summaryAnime?.filter { (snap.unreadCountByAnime[it.animeId] ?: 0) > 0 }
                            ?: _unseenDiscussionAnime.value.filter { (snap.unreadCountByAnime[it.animeId] ?: 0) > 0 }
                    }
                    // Foreground polling updates in-app badges only; FCM delivers background OS alerts.
                }
            } else {
                summaryRes.onSuccess { summary ->
                    if (notificationSyncReducer.confirmServerUnreadCount(summary.totalUnseen, startGen)) {
                        _unreadNotificationCount.value = notificationSyncReducer.unreadCount
                        _unseenDiscussionAnime.value = if (notificationSyncReducer.unreadCount == 0) emptyList() else summary.anime
                    }
                }
            }
        }
    }

    fun checkForUpdates(manual: Boolean = false) {
        viewModelScope.launch {
            if (manual) _isCheckingUpdate.value = true
            val res = supabaseDb.checkAppUpdate(
                currentVersionCode = AppConfig.APP_VERSION_CODE,
                currentVersionName = AppConfig.APP_VERSION
            )
            res.onSuccess { info ->
                if (info != null) {
                    _availableUpdate.value = info
                } else if (manual) {
                    _userMessage.value = "You're on the latest version (v${AppConfig.APP_VERSION})."
                }
            }.onFailure {
                if (manual) {
                    _userMessage.value = "You're on the latest version (v${AppConfig.APP_VERSION})."
                }
            }
            if (manual) _isCheckingUpdate.value = false
        }
    }

    fun dismissUpdatePrompt() {
        val current = _availableUpdate.value
        if (current != null && !current.isMandatory) {
            _availableUpdate.value = null
        }
    }

    fun saveSupabaseConfig(url: String, anonKey: String) {
        val cleanUrl = url.trim().trimEnd('/')
        val cleanKey = anonKey.trim()
        if (!cleanUrl.startsWith("https://") || !cleanUrl.contains(".")) {
            _authError.value = "Invalid cloud configuration."
            return
        }
        if (cleanKey.length <= 20) {
            _authError.value = "Invalid cloud configuration."
            return
        }
        viewModelScope.launch {
            _authError.value = null
            preferencesRepo.setSupabaseConfig(cleanUrl, cleanKey)
            AppConfig.updateRuntimeSupabaseConfig(cleanUrl, cleanKey)
            _isSupabaseReady.value = AppConfig.isSupabaseConfigured
            _userMessage.value = "Cloud sync configuration updated."
        }
    }

    // ------------------------------------------------------------------------
    // AUTH & INVITE FLOWS
    // ------------------------------------------------------------------------

    fun enterLocalPreviewMode() {
        val guestId = ownerVaultStore.getOrCreateGuestId()
        ownerVaultStore.setGuestModeActive(true)
        _authSession.value = null
        _userProfile.value = null
        _privacySettings.value = PrivacySettings()
        _collections.value = emptyList()
        _communityMembers.value = emptyList()
        _communityReviews.value = emptyList()
        _communityActivity.value = emptyList()
        _animeReviews.value = emptyList()
        _selectedAnimeId.value = null
        _selectedRichDetail.value = null
        _isLocalPreviewMode.value = true
        supabaseDb.invalidateCloudWatermarks()
        supabaseDb.invalidateCommunityFeedWatermark()
        viewModelScope.launch {
            switchToOwnerVault(OwnerVaultStore.guestKey(guestId))
            refreshHome()
            ensureDiscoverLoaded()
        }
    }

    fun exitLocalPreviewMode() {
        _isLocalPreviewMode.value = false
        ownerVaultStore.setGuestModeActive(false)
        viewModelScope.launch {
            persistCurrentOwnerVaultSnapshot()
        }
    }

    fun clearAuthMessages() {
        _authError.value = null
        _pendingEmailVerification.value = null
        _usernameAvailabilityError.value = null
        verificationPollJob?.cancel()
        verificationPollJob = null
    }

    fun clearUsernameError() {
        _usernameAvailabilityError.value = null
    }

    fun clearProfileError() {
        _profileError.value = null
    }

    fun clearDeleteAccountError() {
        _deleteAccountError.value = null
    }

    fun signUpEmailOnly(email: String, password: String) {
        val cleanEmail = email.trim()
        if (!cleanEmail.contains("@") || !cleanEmail.contains(".")) {
            _authError.value = "Enter a valid email address."
            return
        }
        if (password.length < 6) {
            _authError.value = "Password must be at least 6 characters."
            return
        }
        pendingSignUpEmail = cleanEmail
        pendingSignUpPassword = password

        viewModelScope.launch {
            _isAuthLoading.value = true
            _authError.value = null
            _pendingEmailVerification.value = null

            val localWaitSec = supabaseAuth.checkLocalEmailCooldownSeconds(cleanEmail)
            if (localWaitSec > 0L) {
                val waitText = SupabaseAuthService.formatRemainingMinutes(localWaitSec)
                _authError.value = "This email was recently deleted. You can register with it again in $waitText."
                _isAuthLoading.value = false
                return@launch
            }

            val remoteCooldown = supabaseDb.checkEmailRegistrationAllowed(cleanEmail).getOrNull()
            if (remoteCooldown != null && !remoteCooldown.allowed) {
                val waitText = SupabaseAuthService.formatRemainingMinutes(remoteCooldown.retryAfterSeconds.coerceAtLeast(60L))
                _authError.value = "This email was recently deleted. You can register with it again in $waitText."
                _isAuthLoading.value = false
                return@launch
            }

            val result = supabaseAuth.signUpEmailOnly(
                email = cleanEmail,
                password = password
            )
            result.onSuccess { outcome ->
                when (outcome) {
                    is SignUpOutcome.Authenticated -> {
                        _authSession.value = outcome.session
                        _isLocalPreviewMode.value = false
                        _onboardingStage.value = OnboardingStage.USERNAME
                        _needsInviteRedemption.value = false
                    }
                    is SignUpOutcome.EmailVerificationRequired -> {
                        _pendingEmailVerification.value = outcome.message
                        startEmailVerificationPolling(cleanEmail, password)
                    }
                }
            }.onFailure { err ->
                _authError.value = ErrorSanitizer.sanitize(err, "Unable to create your account right now.")
            }
            _isAuthLoading.value = false
        }
    }

    private fun startEmailVerificationPolling(email: String, password: String) {
        verificationPollJob?.cancel()
        verificationPollJob = viewModelScope.launch {
            // Automatically detect when the user clicks the confirmation link in Gmail/Chrome
            repeat(60) {
                delay(3500L)
                if (!isActive || _authSession.value != null || _pendingEmailVerification.value.isNullOrBlank()) {
                    return@launch
                }
                val res = supabaseAuth.signInWithEmail(email, password)
                if (res.isSuccess) {
                    val session = res.getOrThrow()
                    _pendingEmailVerification.value = null
                    _isLocalPreviewMode.value = false
                    _needsInviteRedemption.value = false
                    val existingProfile = supabaseDb.fetchCurrentProfile(session).getOrNull()
                    val needsOnboarding = !hasCompletedProfile(existingProfile) && !session.onboardingCompleted
                    val needsOnboardingStrict = !hasCompletedProfile(existingProfile)
                    if (needsOnboarding || needsOnboardingStrict) {
                        _authSession.value = session
                        _userProfile.value = existingProfile
                        _onboardingStage.value = OnboardingStage.USERNAME
                        _userMessage.value = "Email verified! Choose your unique username."
                    } else {
                        val completedSession = session.copy(
                            pendingUsername = existingProfile!!.username,
                            pendingAvatarKey = existingProfile.avatarKey,
                            onboardingCompleted = true
                        )
                        supabaseAuth.saveSession(completedSession)
                        _authSession.value = completedSession
                        _onboardingStage.value = OnboardingStage.NONE
                        _userProfile.value = existingProfile
                        loadAuthenticatedWorkspace(completedSession)
                    }
                    return@launch
                }
            }
        }
    }

    fun handlePastedAuthLink(rawLink: String) {
        val clean = rawLink.trim()
        if (clean.isBlank()) {
            _authError.value = "Paste the link from your email or browser address bar."
            return
        }
        runCatching {
            val uri = Uri.parse(clean)
            handleDeepLinkUri(uri, allowAnyScheme = true)
        }.onFailure {
            _authError.value = "Invalid link format."
        }
    }

    fun confirmEmailAndContinue(email: String, password: String) {
        val targetEmail = email.trim().ifBlank { pendingSignUpEmail.orEmpty() }
        val targetPassword = password.ifBlank { pendingSignUpPassword.orEmpty() }
        if (targetEmail.isBlank() || targetPassword.isBlank()) {
            _authError.value = "Sign in with your email and password to continue setup."
            return
        }
        signInWithIdentifier(targetEmail, targetPassword)
    }

    /**
     * Silently checks in the background while on the "Check Your Inbox" screen whether
     * the user clicked the verification link in Gmail (even if Chrome opened a blank page).
     * As soon as Supabase marks the email confirmed, this automatically signs the user in
     * and opens the Username + Royal PFP onboarding screen.
     */
    suspend fun checkEmailVerifiedSilently(email: String, password: String): Boolean {
        val targetEmail = email.trim().ifBlank { pendingSignUpEmail.orEmpty() }
        val targetPassword = password.ifBlank { pendingSignUpPassword.orEmpty() }
        if (targetEmail.isBlank() || targetPassword.isBlank() || _authSession.value != null) {
            return false
        }
        val res = supabaseAuth.signInWithEmail(targetEmail, targetPassword)
        if (res.isSuccess) {
            val session = res.getOrThrow()
            _pendingEmailVerification.value = null
            _authError.value = null
            _isLocalPreviewMode.value = false
            _needsInviteRedemption.value = false
            val loadedProfile = supabaseDb.fetchCurrentProfile(session).getOrNull()
            if (!hasCompletedProfile(loadedProfile)) {
                _authSession.value = session
                _userProfile.value = loadedProfile
                _onboardingStage.value = OnboardingStage.USERNAME
                _userMessage.value = "Email verified! Claim your unique username."
            } else {
                val completedSession = session.copy(
                    pendingUsername = loadedProfile!!.username,
                    pendingAvatarKey = loadedProfile.avatarKey,
                    onboardingCompleted = true
                )
                supabaseAuth.saveSession(completedSession)
                _authSession.value = completedSession
                _onboardingStage.value = OnboardingStage.NONE
                _userProfile.value = loadedProfile
                pendingSignUpEmail = null
                pendingSignUpPassword = null
                loadAuthenticatedWorkspace(completedSession)
            }
            return true
        }
        return false
    }

    fun processPastedAuthLink(rawLink: String) {
        val trimmed = rawLink.trim()
        if (trimmed.isBlank()) {
            _authError.value = "Paste the link from your email or browser address bar."
            return
        }
        runCatching { Uri.parse(trimmed) }.getOrNull()?.let { uri ->
            handleDeepLinkUri(uri, allowAnyScheme = true)
        } ?: run {
            _authError.value = "Invalid link format."
        }
    }

    fun signInWithIdentifier(identifier: String, password: String) {
        val cleanIdentifier = identifier.trim()
        if (cleanIdentifier.isBlank() || password.isBlank()) {
            _authError.value = "Enter your email or username and password."
            return
        }
        viewModelScope.launch {
            _isAuthLoading.value = true
            _authError.value = null
            _pendingEmailVerification.value = null

            val resolvedEmailRes = if (cleanIdentifier.contains("@") && !cleanIdentifier.startsWith("@")) {
                Result.success(cleanIdentifier)
            } else {
                supabaseDb.resolveLoginEmail(cleanIdentifier)
            }

            if (resolvedEmailRes.isFailure) {
                _authError.value = ErrorSanitizer.sanitize(
                    resolvedEmailRes.exceptionOrNull(),
                    "No account found with that username."
                )
                _isAuthLoading.value = false
                return@launch
            }

            val resolvedEmail = resolvedEmailRes.getOrThrow()
            val res = supabaseAuth.signInWithEmail(resolvedEmail, password)
            res.onSuccess { session ->
                _isLocalPreviewMode.value = false
                _needsInviteRedemption.value = false
                val profileRes = supabaseDb.fetchCurrentProfile(session)
                val existingProfile = profileRes.getOrNull()
                val needsOnboarding = if (profileRes.isSuccess) {
                    !hasCompletedProfile(existingProfile)
                } else {
                    !session.onboardingCompleted || !hasCompletedProfile(existingProfile)
                }

                if (needsOnboarding) {
                    _authSession.value = session
                    _userProfile.value = existingProfile
                    _onboardingStage.value = OnboardingStage.USERNAME
                } else {
                    val completedSession = if (existingProfile != null && !session.onboardingCompleted) {
                        session.copy(
                            pendingUsername = existingProfile.username,
                            pendingAvatarKey = existingProfile.avatarKey,
                            onboardingCompleted = true
                        ).also { supabaseAuth.saveSession(it) }
                    } else {
                        session
                    }
                    _authSession.value = completedSession
                    _onboardingStage.value = OnboardingStage.NONE
                    _userProfile.value = existingProfile
                    if (existingProfile != null) {
                        supabaseAuth.cacheProfileSnapshot(existingProfile.username, existingProfile.avatarKey)
                    }
                    pendingSignUpEmail = null
                    pendingSignUpPassword = null
                    loadAuthenticatedWorkspace(completedSession)
                }
            }.onFailure { err ->
                _authError.value = ErrorSanitizer.sanitize(err, "Incorrect email/username or password.")
            }
            _isAuthLoading.value = false
        }
    }

    fun signInWithEmail(
        email: String,
        password: String,
        pendingInviteCode: String = "",
        pendingAvatarKey: String = BuiltInAvatar.AVATAR_1.key
    ) = signInWithIdentifier(email, password)

    fun verifyAndAdvanceUsername(username: String) {
        val clean = username.trim()
        when {
            clean.length !in 2..32 -> {
                _usernameAvailabilityError.value = "Username must be between 2 and 32 characters."
                return
            }
            clean.contains("@") -> {
                _usernameAvailabilityError.value = "Usernames cannot contain the @ symbol."
                return
            }
            !clean.matches(Regex("^[A-Za-z0-9_ .-]+$")) -> {
                _usernameAvailabilityError.value = "Use letters, numbers, spaces, dots, hyphens, or underscores."
                return
            }
        }
        val session = _authSession.value
        viewModelScope.launch {
            _isCheckingUsername.value = true
            _usernameAvailabilityError.value = null
            _authError.value = null
            val localUserCooldown = supabaseAuth.checkLocalUsernameCooldownSeconds(clean)
            if (localUserCooldown > 0L) {
                _usernameAvailabilityError.value = "That username was recently deleted and will be available again after 24 hours."
                _isCheckingUsername.value = false
                return@launch
            }
            supabaseDb.checkUsernameStatus(
                username = clean,
                accessToken = session?.accessToken,
                currentUserId = session?.userId
            ).onSuccess { status ->
                if (status.available) {
                    _pendingOnboardingUsername.value = clean
                    _onboardingStage.value = OnboardingStage.AVATAR
                } else {
                    _usernameAvailabilityError.value = status.reason
                        ?: "That username is already taken. Please choose a different unique username."
                }
            }.onFailure { err ->
                _usernameAvailabilityError.value = ErrorSanitizer.sanitize(err, "Unable to check username right now.")
            }
            _isCheckingUsername.value = false
        }
    }

    fun backToUsernameStep() {
        _authError.value = null
        _onboardingStage.value = OnboardingStage.USERNAME
    }

    fun completeRoyalAvatarOnboarding(avatarKey: String) {
        val session = _authSession.value ?: return
        val chosenUsername = _pendingOnboardingUsername.value.trim()
        if (chosenUsername.length < 2) {
            _onboardingStage.value = OnboardingStage.USERNAME
            _usernameAvailabilityError.value = "Choose your unique username first."
            return
        }
        viewModelScope.launch {
            _isAuthLoading.value = true
            _authError.value = null
            _usernameAvailabilityError.value = null

            val saveRes = supabaseDb.completeOnboardingProfile(
                session = session,
                username = chosenUsername,
                avatarKey = avatarKey
            )
            saveRes.onSuccess { profile ->
                val metaRes = supabaseAuth.updateAuthUserMetadata(
                    session = session,
                    username = chosenUsername,
                    avatarKey = avatarKey,
                    onboardingCompleted = true
                )
                val updatedSession = metaRes.getOrElse {
                    session.copy(
                        pendingUsername = chosenUsername,
                        pendingAvatarKey = avatarKey,
                        onboardingCompleted = true
                    )
                }
                _authSession.value = updatedSession
                _userProfile.value = profile
                _onboardingStage.value = OnboardingStage.NONE
                _needsInviteRedemption.value = false
                pendingSignUpEmail = null
                pendingSignUpPassword = null
                loadAuthenticatedWorkspace(updatedSession)
                _userMessage.value = "Welcome to ANIME UNIVERSE, $chosenUsername!"
            }.onFailure { err ->
                val cleanMsg = ErrorSanitizer.sanitize(err, "Unable to complete profile setup right now.")
                if (cleanMsg.contains("taken", ignoreCase = true) || cleanMsg.contains("username", ignoreCase = true)) {
                    _usernameAvailabilityError.value = cleanMsg
                    _onboardingStage.value = OnboardingStage.USERNAME
                } else {
                    _authError.value = cleanMsg
                }
            }
            _isAuthLoading.value = false
        }
    }

    fun completeProfileSetup(
        username: String,
        avatarKey: String = BuiltInAvatar.AVATAR_1.key
    ) {
        _pendingOnboardingUsername.value = username.trim()
        completeRoyalAvatarOnboarding(avatarKey)
    }

    fun verifySignUpOtp(email: String, otpCode: String) {
        val targetEmail = email.trim().ifBlank { pendingSignUpEmail.orEmpty() }
        val cleanCode = otpCode.trim().replace(" ", "")
        if (targetEmail.isBlank()) {
            _authError.value = "Enter your email address first."
            return
        }
        if (cleanCode.length !in 6..8) {
            _authError.value = "Enter the verification code sent to your email."
            return
        }
        viewModelScope.launch {
            _isAuthLoading.value = true
            _authError.value = null
            supabaseAuth.verifyEmailOtp(
                email = targetEmail,
                otpCode = cleanCode,
                type = "signup"
            ).onSuccess { session ->
                verificationPollJob?.cancel()
                _authSession.value = session
                _pendingEmailVerification.value = null
                _isLocalPreviewMode.value = false
                _needsInviteRedemption.value = false
                val existingProfile = supabaseDb.fetchCurrentProfile(session).getOrNull()
                val emailPrefix = targetEmail.substringBefore("@").trim()
                val looksLikeEmailOrPlaceholder = existingProfile == null ||
                    existingProfile.username.isBlank() ||
                    existingProfile.username.startsWith("traveler_", ignoreCase = true) ||
                    existingProfile.username.contains("@") ||
                    (emailPrefix.isNotBlank() && existingProfile.username.equals(emailPrefix, ignoreCase = true))
                val needsOnboarding = !session.onboardingCompleted || looksLikeEmailOrPlaceholder
                if (needsOnboarding) {
                    _pendingOnboardingUsername.value = ""
                    _userProfile.value = existingProfile
                    _onboardingStage.value = OnboardingStage.USERNAME
                    _userMessage.value = "Email verified! Choose your username and profile picture."
                } else {
                    _onboardingStage.value = OnboardingStage.NONE
                    _userProfile.value = existingProfile
                    loadAuthenticatedWorkspace(session)
                }
            }.onFailure { err ->
                _authError.value = ErrorSanitizer.sanitize(err, "Invalid or expired verification code.")
            }
            _isAuthLoading.value = false
        }
    }

    fun sendPasswordReset(identifier: String, onSent: () -> Unit = {}) {
        val clean = identifier.trim()
        if (clean.isBlank()) {
            _authError.value = "Enter your email address or username to reset your password."
            return
        }
        viewModelScope.launch {
            _isAuthLoading.value = true
            _authError.value = null
            val emailRes = if (clean.contains("@") && !clean.startsWith("@")) {
                Result.success(clean)
            } else {
                supabaseDb.resolveLoginEmail(clean)
            }
            emailRes.onSuccess { targetEmail ->
                supabaseAuth.sendPasswordReset(targetEmail).onSuccess { msg ->
                    _pendingEmailVerification.value = msg
                    onSent()
                }.onFailure { err ->
                    _authError.value = ErrorSanitizer.sanitize(err, "Unable to send password reset code right now.")
                }
            }.onFailure { err ->
                _authError.value = ErrorSanitizer.sanitize(err, "No account found matching that username.")
            }
            _isAuthLoading.value = false
        }
    }

    fun verifyRecoveryCodeAndSetPassword(
        identifier: String,
        otpOrLink: String,
        newPassword: String,
        onCompleted: () -> Unit = {}
    ) {
        val cleanId = identifier.trim()
        val cleanCode = otpOrLink.trim().replace(" ", "")
        if (cleanId.isBlank()) {
            _authError.value = "Enter your email address or username."
            return
        }
        if (cleanCode.length != 8) {
            _authError.value = "Enter the 8-digit reset code from your email."
            return
        }
        if (newPassword.length < 8) {
            _authError.value = "New password must be at least 8 characters."
            return
        }
        if (cleanCode.startsWith("http://", ignoreCase = true) ||
            cleanCode.startsWith("https://", ignoreCase = true) ||
            cleanCode.startsWith("animeuniverse://", ignoreCase = true)
        ) {
            handlePastedAuthLink(cleanCode)
            onCompleted()
            return
        }
        viewModelScope.launch {
            _isAuthLoading.value = true
            _authError.value = null
            val emailRes = if (cleanId.contains("@") && !cleanId.startsWith("@")) {
                Result.success(cleanId)
            } else {
                supabaseDb.resolveLoginEmail(cleanId)
            }
            if (emailRes.isFailure) {
                _authError.value = ErrorSanitizer.sanitize(emailRes.exceptionOrNull(), "No account found matching that username.")
                _isAuthLoading.value = false
                return@launch
            }
            val targetEmail = emailRes.getOrThrow()
            val verifyRes = supabaseAuth.verifyEmailOtp(
                email = targetEmail,
                otpCode = cleanCode,
                type = "recovery"
            )
            if (verifyRes.isFailure) {
                _authError.value = ErrorSanitizer.sanitize(verifyRes.exceptionOrNull(), "Invalid or expired reset code.")
                _isAuthLoading.value = false
                return@launch
            }
            val session = verifyRes.getOrThrow()
            supabaseAuth.updatePassword(session, newPassword).onSuccess {
                _authSession.value = session
                _isPasswordRecoveryPending.value = false
                _pendingEmailVerification.value = null
                loadAuthenticatedWorkspace(session)
                _userMessage.value = "Password updated successfully!"
                onCompleted()
            }.onFailure { err ->
                _authError.value = ErrorSanitizer.sanitize(err, "Unable to update password right now.")
            }
            _isAuthLoading.value = false
        }
    }

    fun resendVerificationEmail(email: String) {
        val target = email.trim().ifBlank { pendingSignUpEmail.orEmpty() }
        if (target.isBlank()) return
        viewModelScope.launch {
            _isAuthLoading.value = true
            _authError.value = null
            supabaseAuth.resendVerificationEmail(target).onSuccess { msg ->
                _pendingEmailVerification.value = msg
                _userMessage.value = msg
            }.onFailure { err ->
                _authError.value = ErrorSanitizer.sanitize(err, "Unable to resend verification link right now.")
            }
            _isAuthLoading.value = false
        }
    }

    fun beginOAuthSignIn(provider: String): Result<String> {
        _authError.value = null
        _pendingEmailVerification.value = null
        val urlRes = supabaseAuth.startOAuthSignInUrl(provider)
        urlRes.onSuccess {
            isAwaitingExternalOAuth = true
            _isAuthLoading.value = true
        }.onFailure { err ->
            isAwaitingExternalOAuth = false
            _isAuthLoading.value = false
            _authError.value = ErrorSanitizer.sanitize(err, "Unable to open sign-in right now.")
        }
        return urlRes
    }

    fun beginNativeGoogleSignIn() {
        _authError.value = null
        _pendingEmailVerification.value = null
        isAwaitingExternalOAuth = false
        _isAuthLoading.value = true
    }

    fun cancelExternalOAuth(message: String? = null) {
        isAwaitingExternalOAuth = false
        isProcessingAuthCallback = false
        _isAuthLoading.value = false
        if (!message.isNullOrBlank()) {
            _authError.value = message
        }
    }

    fun reportOAuthLaunchFailure(message: String) {
        isAwaitingExternalOAuth = false
        isProcessingAuthCallback = false
        _isAuthLoading.value = false
        _authError.value = message
    }

    fun completeGoogleIdTokenSignIn(
        idToken: String,
        rawNonce: String,
        onFallbackToBrowser: () -> Unit = {}
    ) {
        viewModelScope.launch {
            isProcessingAuthCallback = true
            _isAuthLoading.value = true
            _authError.value = null
            try {
                supabaseAuth.signInWithGoogleIdToken(idToken, rawNonce).onSuccess { session ->
                    finalizeVerifiedExternalSession(session)
                }.onFailure { err ->
                    val clean = ErrorSanitizer.sanitize(err, "")
                    if (clean.contains("permanently deleted", ignoreCase = true)) {
                        _authError.value = clean
                    } else {
                        onFallbackToBrowser()
                    }
                }
            } finally {
                isProcessingAuthCallback = false
                if (!isAwaitingExternalOAuth) {
                    _isAuthLoading.value = false
                }
            }
        }
    }

    private suspend fun finalizeVerifiedExternalSession(session: AuthSession) {
        _pendingEmailVerification.value = null
        _isLocalPreviewMode.value = false
        _needsInviteRedemption.value = false
        val profileRes = supabaseDb.fetchCurrentProfile(session)
        val existingProfile = profileRes.getOrNull()
        val needsOnboarding = if (profileRes.isSuccess) {
            !hasCompletedProfile(existingProfile)
        } else {
            !session.onboardingCompleted || !hasCompletedProfile(existingProfile)
        }
        if (needsOnboarding) {
            _authSession.value = session.copy(onboardingCompleted = false)
            _pendingOnboardingUsername.value = ""
            _userProfile.value = existingProfile
            _onboardingStage.value = OnboardingStage.USERNAME
            _userMessage.value = "Account verified! Choose your unique username."
        } else {
            val resolvedName = existingProfile?.username.orEmpty().ifBlank { session.pendingUsername }
            val resolvedAvatar = existingProfile?.avatarKey.orEmpty().ifBlank { session.pendingAvatarKey.ifBlank { BuiltInAvatar.AVATAR_1.key } }
            val completedSession = session.copy(
                pendingUsername = resolvedName,
                pendingAvatarKey = resolvedAvatar,
                onboardingCompleted = true
            )
            supabaseAuth.saveSession(completedSession)
            if (existingProfile != null) {
                supabaseAuth.cacheProfileSnapshot(existingProfile.username, existingProfile.avatarKey)
            }
            _authSession.value = completedSession
            _onboardingStage.value = OnboardingStage.NONE
            _userProfile.value = existingProfile
            pendingSignUpEmail = null
            pendingSignUpPassword = null
            loadAuthenticatedWorkspace(completedSession)
            _userMessage.value = if (resolvedName.isNotBlank()) {
                "Welcome back, $resolvedName!"
            } else {
                "Welcome to ANIME UNIVERSE."
            }
        }
    }

    fun handleDeepLinkUri(uri: Uri?, allowAnyScheme: Boolean = false) {
        if (uri == null) return
        val isCustomScheme = uri.scheme == "animeuniverse" && uri.host == "auth-callback"
        val hasAuthTokens = uri.fragment?.contains("access_token") == true ||
            uri.fragment?.contains("error") == true ||
            uri.getQueryParameter("access_token") != null ||
            uri.getQueryParameter("code") != null ||
            uri.getQueryParameter("error") != null ||
            uri.getQueryParameter("token_hash") != null ||
            uri.getQueryParameter("token") != null
        if (!isCustomScheme && !(allowAnyScheme && hasAuthTokens)) return
        isAwaitingExternalOAuth = false
        isProcessingAuthCallback = true
        viewModelScope.launch {
            try {
                _isAuthLoading.value = true
                _authError.value = null
                supabaseAuth.handleAuthCallbackUri(uri).onSuccess { outcome ->
                    when (outcome) {
                        is AuthCallbackOutcome.VerifiedSession -> {
                            finalizeVerifiedExternalSession(outcome.session)
                        }
                        is AuthCallbackOutcome.PasswordRecoverySession -> {
                            _authSession.value = outcome.session
                            _isPasswordRecoveryPending.value = true
                        }
                    }
                }.onFailure { err ->
                    val clean = ErrorSanitizer.sanitize(err, "Authentication could not be completed. Please try again.")
                    if (clean.contains("confirmed", ignoreCase = true) && clean.contains("continue", ignoreCase = true)) {
                        _pendingEmailVerification.value = clean
                    } else {
                        _authError.value = clean
                    }
                }
            } finally {
                isProcessingAuthCallback = false
                _isAuthLoading.value = false
            }
        }
    }

    fun submitNewPassword(newPassword: String) {
        val session = _authSession.value ?: return
        if (newPassword.length < 6) {
            _authError.value = "Password must be at least 6 characters."
            return
        }
        viewModelScope.launch {
            _isAuthLoading.value = true
            supabaseAuth.updatePassword(session, newPassword).onSuccess {
                val email = supabaseAuth.resolveSessionEmail(session).getOrNull().orEmpty()
                val freshSession = supabaseAuth.reauthenticateAfterPasswordChange(session, email, newPassword)
                _authSession.value = freshSession
                _isPasswordRecoveryPending.value = false
                loadAuthenticatedWorkspace(freshSession)
                _userMessage.value = "Password updated successfully!"
            }.onFailure { err ->
                _authError.value = ErrorSanitizer.sanitize(err, "Unable to update password right now.")
            }
            _isAuthLoading.value = false
        }
    }

    fun dismissPasswordRecovery() {
        _isPasswordRecoveryPending.value = false
    }

    fun signOut() {
        val current = _authSession.value
        viewModelScope.launch {
            persistCurrentOwnerVaultSnapshot()
            if (current != null) {
                val deviceId = PushTokenSyncManager.getOrCreateDeviceId(
                    getApplication<Application>().applicationContext
                )
                runCatching { supabaseDb.unregisterDeviceToken(current, deviceId) }
            }
            supabaseAuth.signOut(current)
            runCatching {
                CredentialManager.create(getApplication()).clearCredentialState(ClearCredentialStateRequest())
            }
            repository.clearUserTrackingStateOnly()
            dirtyPendingSyncIds.clear()
            supabaseDb.invalidateCloudWatermarks()
            supabaseDb.invalidateCommunityFeedWatermark()
            activeOwnerKey = null
            ownerVaultStore.setLastActiveOwnerKey(null)
            ownerVaultStore.setGuestModeActive(false)
            ownerVaultStore.rotateGuestId()
            _authSession.value = null
            _userProfile.value = null
            _privacySettings.value = PrivacySettings()
            _collections.value = emptyList()
            _communityMembers.value = emptyList()
            _communityReviews.value = emptyList()
            _communityActivity.value = emptyList()
            _animeReviews.value = emptyList()
            _inspectedMemberWatchlist.value = emptyList()
            _inspectedMemberCollections.value = emptyList()
            _invitations.value = emptyList()
            _storageStats.value = null
            _selectedAnimeId.value = null
            _selectedRichDetail.value = null
            _dynamicIslandFeedback.value = null
            _needsInviteRedemption.value = false
            _onboardingStage.value = OnboardingStage.NONE
            _pendingOnboardingUsername.value = ""
            _usernameAvailabilityError.value = null
            _profileError.value = null
            _deleteAccountError.value = null
            pendingSignUpEmail = null
            pendingSignUpPassword = null
            isAwaitingExternalOAuth = false
            isProcessingAuthCallback = false
            _isLocalPreviewMode.value = false
            resetYukiUserSessionState()
            syncDisplayedCatalogPersonalFlags()
            _userMessage.value = "Signed out."
        }
    }

    fun clearChangePasswordError() {
        _changePasswordError.value = null
    }

    fun clearChangePasswordState() {
        _changePasswordError.value = null
        _changePasswordOtpInfo.value = null
    }

    fun sendSettingsPasswordResetOtp(onSent: () -> Unit = {}) {
        val session = _authSession.value
        if (session == null) {
            _changePasswordError.value = "No active account session found."
            return
        }
        if (_isSendingPasswordOtp.value || _isChangingPassword.value) return
        viewModelScope.launch {
            _isSendingPasswordOtp.value = true
            _changePasswordError.value = null
            _changePasswordOtpInfo.value = null

            val emailRes = supabaseAuth.resolveSessionEmail(session)
            if (emailRes.isFailure) {
                _changePasswordError.value = ErrorSanitizer.sanitize(
                    emailRes.exceptionOrNull(),
                    "Unable to verify your account email right now."
                )
                _isSendingPasswordOtp.value = false
                return@launch
            }

            val targetEmail = emailRes.getOrThrow()
            supabaseAuth.sendPasswordReset(targetEmail).onSuccess {
                val masked = ErrorSanitizer.maskEmail(targetEmail).ifBlank { "your email" }
                _changePasswordOtpInfo.value = "8-digit verification code sent to $masked. Check your inbox."
                _userMessage.value = "8-digit password reset OTP sent to your email."
                onSent()
            }.onFailure { err ->
                _changePasswordError.value = ErrorSanitizer.sanitize(
                    err,
                    "Unable to send OTP right now."
                )
            }
            _isSendingPasswordOtp.value = false
        }
    }

    fun resetPasswordViaSettingsOtp(
        otpCode: String,
        newPassword: String,
        confirmPassword: String,
        onSuccess: () -> Unit = {}
    ) {
        val session = _authSession.value
        if (session == null) {
            _changePasswordError.value = "No active account session found."
            return
        }
        val cleanOtp = otpCode.filter { it.isDigit() }
        if (cleanOtp.length != 8) {
            _changePasswordError.value = "Enter the 8-digit verification code from your email."
            return
        }
        if (newPassword.length < 8) {
            _changePasswordError.value = "New password must be at least 8 characters."
            return
        }
        if (newPassword != confirmPassword) {
            _changePasswordError.value = "New passwords do not match."
            return
        }
        viewModelScope.launch {
            _isChangingPassword.value = true
            _changePasswordError.value = null

            val emailRes = supabaseAuth.resolveSessionEmail(session)
            if (emailRes.isFailure) {
                _changePasswordError.value = ErrorSanitizer.sanitize(
                    emailRes.exceptionOrNull(),
                    "Unable to verify your account email right now."
                )
                _isChangingPassword.value = false
                return@launch
            }
            val targetEmail = emailRes.getOrThrow()

            val verifyRes = supabaseAuth.verifyEmailOtp(
                email = targetEmail,
                otpCode = cleanOtp,
                type = "recovery"
            )
            if (verifyRes.isFailure) {
                _changePasswordError.value = ErrorSanitizer.sanitize(
                    verifyRes.exceptionOrNull(),
                    "Invalid or expired OTP code."
                )
                _isChangingPassword.value = false
                return@launch
            }

            val recoveredSession = verifyRes.getOrThrow()
            val updateRes = supabaseAuth.updatePassword(recoveredSession, newPassword)
            if (updateRes.isFailure) {
                _changePasswordError.value = ErrorSanitizer.sanitize(
                    updateRes.exceptionOrNull(),
                    "Unable to update password right now."
                )
                _isChangingPassword.value = false
                return@launch
            }

            val freshSession = supabaseAuth.reauthenticateAfterPasswordChange(recoveredSession, targetEmail, newPassword)
            _authSession.value = freshSession
            _isChangingPassword.value = false
            _changePasswordError.value = null
            _changePasswordOtpInfo.value = null
            _userMessage.value = "Password updated successfully."
            onSuccess()
        }
    }

    fun changePassword(
        currentPassword: String,
        newPassword: String,
        confirmPassword: String,
        onSuccess: () -> Unit = {}
    ) {
        val session = _authSession.value
        if (session == null) {
            _changePasswordError.value = "No active account session found."
            return
        }
        if (currentPassword.isBlank()) {
            _changePasswordError.value = "Enter your current password."
            return
        }
        if (newPassword.length < 8) {
            _changePasswordError.value = "New password must be at least 8 characters."
            return
        }
        if (newPassword != confirmPassword) {
            _changePasswordError.value = "New passwords do not match."
            return
        }
        if (newPassword == currentPassword) {
            _changePasswordError.value = "New password must be different from your current password."
            return
        }
        viewModelScope.launch {
            _isChangingPassword.value = true
            _changePasswordError.value = null

            val verifyRes = supabaseAuth.verifyPassword(session, currentPassword)
            if (verifyRes.isFailure) {
                _changePasswordError.value = ErrorSanitizer.sanitize(
                    verifyRes.exceptionOrNull(),
                    "Current password is incorrect."
                )
                _isChangingPassword.value = false
                return@launch
            }

            val verifiedSession = verifyRes.getOrThrow()
            val updateRes = supabaseAuth.updatePassword(verifiedSession, newPassword)
            if (updateRes.isFailure) {
                _changePasswordError.value = ErrorSanitizer.sanitize(
                    updateRes.exceptionOrNull(),
                    "Unable to update password right now."
                )
                _isChangingPassword.value = false
                return@launch
            }

            val freshSession = supabaseAuth.reauthenticateAfterPasswordChange(verifiedSession, verifiedSession.email, newPassword)
            _authSession.value = freshSession
            _isChangingPassword.value = false
            _changePasswordError.value = null
            _userMessage.value = "Password updated successfully."
            onSuccess()
        }
    }

    fun deleteAccount(
        password: String,
        onSuccess: () -> Unit = {}
    ) {
        val session = _authSession.value
        val currentProfile = _userProfile.value
        if (session == null || currentProfile == null) {
            _deleteAccountError.value = "No active account session found."
            return
        }
        if (password.isBlank()) {
            _deleteAccountError.value = "Enter your password to confirm deletion."
            return
        }
        viewModelScope.launch {
            _isDeletingAccount.value = true
            _deleteAccountError.value = null

            val verifyRes = supabaseAuth.verifyPassword(session, password)
            if (verifyRes.isFailure) {
                _deleteAccountError.value = ErrorSanitizer.sanitize(
                    verifyRes.exceptionOrNull(),
                    "Incorrect password. Please try again."
                )
                _isDeletingAccount.value = false
                return@launch
            }

            val verifiedSession = verifyRes.getOrThrow()
            val deleteRes = supabaseDb.deleteAccountCompletely(verifiedSession)
            if (deleteRes.isFailure) {
                _deleteAccountError.value = ErrorSanitizer.sanitize(
                    deleteRes.exceptionOrNull(),
                    "Unable to delete account right now."
                )
                _isDeletingAccount.value = false
                return@launch
            }

            supabaseAuth.recordDeletionCooldowns(
                email = verifiedSession.email,
                username = currentProfile.username
            )
            supabaseAuth.clearSession()
            repository.clearAllUserData()
            ownerVaultStore.deleteOwnerVault(OwnerVaultStore.userKey(verifiedSession.userId))
            dirtyPendingSyncIds.clear()
            activeOwnerKey = null
            ownerVaultStore.setLastActiveOwnerKey(null)
            ownerVaultStore.setGuestModeActive(false)
            ownerVaultStore.rotateGuestId()

            _authSession.value = null
            _userProfile.value = null
            _privacySettings.value = PrivacySettings()
            _collections.value = emptyList()
            _communityMembers.value = emptyList()
            _communityReviews.value = emptyList()
            _communityActivity.value = emptyList()
            _animeReviews.value = emptyList()
            _invitations.value = emptyList()
            _inspectedMemberWatchlist.value = emptyList()
            _inspectedMemberCollections.value = emptyList()
            _storageStats.value = null
            _selectedAnimeId.value = null
            _selectedRichDetail.value = null
            _dynamicIslandFeedback.value = null
            _needsInviteRedemption.value = false
            _onboardingStage.value = OnboardingStage.NONE
            _pendingOnboardingUsername.value = ""
            _usernameAvailabilityError.value = null
            _profileError.value = null
            _deleteAccountError.value = null
            pendingSignUpEmail = null
            pendingSignUpPassword = null
            _isLocalPreviewMode.value = false
            resetYukiUserSessionState()
            syncDisplayedCatalogPersonalFlags()
            _isDeletingAccount.value = false
            _userMessage.value = "Account deleted. Your email can re-register after 5 minutes and your username after 24 hours."
            onSuccess()
        }
    }

    fun joinCommunity(inviteCode: String = "") {
        val session = _authSession.value
        val profile = _userProfile.value
        if (session == null || profile == null) {
            _userMessage.value = "Sign in first to join the community."
            return
        }
        viewModelScope.launch {
            _isCommunityLoading.value = true
            _communityError.value = null
            supabaseDb.joinCommunity(
                session = session,
                username = profile.username,
                avatarKey = profile.avatarKey,
                inviteCode = inviteCode
            ).onSuccess {
                _privacySettings.value = _privacySettings.value.copy(
                    reviewsVisibility = VisibilityLevel.COMMUNITY,
                    activityVisibility = VisibilityLevel.COMMUNITY
                )
                loadAuthenticatedWorkspace(session)
                _userMessage.value = "Joined community! Your notes and ratings are now shared automatically."
            }.onFailure { err ->
                val msg = ErrorSanitizer.sanitize(err, "Unable to join community.")
                _communityError.value = msg
                _userMessage.value = msg
            }
            _isCommunityLoading.value = false
        }
    }

    fun leaveCommunity() {
        val session = _authSession.value ?: return
        viewModelScope.launch {
            supabaseDb.leaveCommunity(session).onSuccess {
                _userProfile.value = _userProfile.value?.copy(memberStatus = MemberStatus.LEFT)
                _communityMembers.value = emptyList()
                _communityReviews.value = emptyList()
                _communityActivity.value = emptyList()
                _userMessage.value = "You have left the community."
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Unable to leave community.")
            }
        }
    }

    private fun loadAuthenticatedWorkspace(session: AuthSession) {
        val capturedUserId = session.userId
        viewModelScope.launch {
            switchToOwnerVault(OwnerVaultStore.userKey(capturedUserId))
            val loaded = supabaseDb.fetchCurrentProfile(session).getOrNull()
                ?: supabaseDb.ensurePersonalProfile(session).getOrNull()
            if (_authSession.value?.userId != capturedUserId) return@launch
            if (loaded != null) {
                _userProfile.value = loaded
                checkAndNotifyCustomizationUnlock(loaded.id, loaded.xp)
                supabaseAuth.cacheProfileSnapshot(loaded.username, loaded.avatarKey)
                _needsInviteRedemption.value = false
                if (loaded.memberStatus == MemberStatus.ACTIVE) {
                    refreshCommunityData()
                    if (loaded.isInviteCreator) {
                        fetchInvitations()
                    }
                }
                coroutineScope {
                    val privacyDeferred = async { supabaseDb.fetchPrivacySettings(session) }
                    val watchlistDeferred = async { supabaseDb.fetchUserWatchlist(session) }
                    val collectionsDeferred = async { supabaseDb.fetchCollections(session, creatorUserId = capturedUserId) }

                    privacyDeferred.await().onSuccess {
                        if (_authSession.value?.userId == capturedUserId) _privacySettings.value = it
                    }
                    collectionsDeferred.await().onSuccess {
                        if (_authSession.value?.userId == capturedUserId) _collections.value = it
                    }
                    watchlistDeferred.await().onSuccess { cloudItems ->
                        if (_authSession.value?.userId != capturedUserId) return@onSuccess
                        repository.syncCloudWatchlistEntries(
                            cloudItems = cloudItems,
                            replaceMissingFromCloud = true,
                            protectedPendingIds = dirtyPendingSyncIds.toSet()
                        )
                        migrateGuestVaultToAccountIfNeeded(session)
                        persistCurrentOwnerVaultSnapshot()
                        syncDisplayedCatalogPersonalFlags()
                    }.onFailure {
                        migrateGuestVaultToAccountIfNeeded(session)
                        persistCurrentOwnerVaultSnapshot()
                    }
                }
            }
        }
    }

    // ------------------------------------------------------------------------
    // HOME & ANILIST METADATA DISCOVERY
    // ------------------------------------------------------------------------

    fun setSelectedDay(day: Int) {
        selectedDay.value = day.coerceIn(1, 7)
    }

    fun refreshHome() {
        viewModelScope.launch {
            _isHomeRefreshing.value = true
            _homeError.value = null
            val trendingRes = metadataProvider.getTrendingAnime(page = 1, perPage = 16)
            trendingRes.onSuccess { mediaList ->
                val entities = mediaList.map { AniListMetadataProvider.mapMediaToEntity(it) }
                repository.upsertCatalogItems(entities)
                _trendingAnime.value = entities
            }.onFailure { err ->
                _homeError.value = ErrorSanitizer.sanitize(err, "Unable to refresh schedule right now.")
            }
            repository.refreshSchedule()
            if (_authSession.value != null && _userProfile.value?.memberStatus == MemberStatus.ACTIVE) {
                refreshCommunityData()
            }
            _isHomeRefreshing.value = false
        }
    }

    fun ensureDiscoverLoaded() {
        if (_searchResults.value.isEmpty() && !_isSearching.value) {
            performSearch(resetPage = true)
        }
    }

    fun updateSearchQuery(query: String) {
        _searchQuery.value = query
        performSearch(resetPage = true, debounceMs = if (query.isBlank()) 0L else 380L)
    }

    fun updateFilterState(newState: DiscoverFilterState) {
        _filterState.value = newState
        performSearch(resetPage = true)
    }

    fun resetFilters() {
        _filterState.value = DiscoverFilterState()
        _searchQuery.value = ""
        performSearch(resetPage = true)
    }

    fun performSearch(
        resetPage: Boolean = true,
        debounceMs: Long = 0L,
        safeModeOverride: Boolean? = null
    ) {
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            if (debounceMs > 0L) {
                delay(debounceMs)
            }
            if (resetPage) {
                currentDiscoverPage = 1
                hasNextDiscoverPage = true
                _hasNextDiscoverPage.value = true
                _discoverLastPageStartIndex.value = 0
                _isSearching.value = true
            } else {
                if (!hasNextDiscoverPage || _isNextPageLoading.value) return@launch
                _isNextPageLoading.value = true
            }
            _searchError.value = null

            val effectiveSafeMode = safeModeOverride ?: preferences.value.safeModeEnabled
            val isAdultQuery = !effectiveSafeMode
            val filters = _filterState.value
            val country = when {
                filters.mediaType == "DONGHUA" -> "CN"
                filters.mediaType == "ANIME" -> "JP"
                filters.country != "ALL" -> filters.country
                else -> null
            }
            val selectedGenresList = filters.selectedGenres.toList()
            val res = metadataProvider.searchCatalog(
                query = _searchQuery.value,
                genre = selectedGenresList.firstOrNull(),
                season = filters.season,
                seasonYear = filters.yearFrom,
                status = filters.status,
                format = filters.format,
                countryOfOrigin = country,
                sort = filters.sortBy,
                page = currentDiscoverPage,
                perPage = 24,
                isAdult = isAdultQuery,
                genres = selectedGenresList
            )
            res.onSuccess { (mediaList, hasNext) ->
                val countGenreHits: (com.example.data.local.AnimeEntity) -> Int = { entity ->
                    if (selectedGenresList.isEmpty()) {
                        0
                    } else {
                        selectedGenresList.count { g ->
                            AniListMetadataProvider.matchesSelectedGenreOrTag(entity.genres, g)
                        }
                    }
                }
                val filteredEntities = mediaList.map { media ->
                    val existing = repository.getAnimeByIdSync(media.id)
                    AniListMetadataProvider.mapMediaToEntity(
                        if (isAdultQuery && media.isAdult != true) media.copy(isAdult = true) else media,
                        existing
                    )
                }.filter { entity ->
                    val ratingOk = if (effectiveSafeMode) !entity.isAdult else entity.isAdult
                    val genreOk = selectedGenresList.isEmpty() || countGenreHits(entity) >= 1
                    ratingOk && genreOk
                }
                val entities = if (selectedGenresList.size > 1 && filteredEntities.size > 1) {
                    filteredEntities.sortedByDescending { countGenreHits(it) }
                } else {
                    filteredEntities
                }
                repository.upsertCatalogItems(entities)
                hasNextDiscoverPage = hasNext
                _hasNextDiscoverPage.value = hasNext
                if (resetPage) {
                    _discoverLastPageStartIndex.value = 0
                    _searchResults.value = entities
                } else {
                    val prevCount = _searchResults.value.size
                    val merged = (_searchResults.value + entities).distinctBy { it.id }
                    if (merged.size > prevCount) {
                        _discoverLastPageStartIndex.value = prevCount
                    }
                    _searchResults.value = merged
                }
                if (hasNext) currentDiscoverPage += 1
            }.onFailure { err ->
                _searchError.value = ErrorSanitizer.sanitize(err, "Unable to load catalog right now.")
            }

            _isSearching.value = false
            _isNextPageLoading.value = false
        }
    }

    fun loadNextDiscoverPage() {
        if (hasNextDiscoverPage && !_isSearching.value && !_isNextPageLoading.value) {
            performSearch(resetPage = false)
        }
    }

    // ------------------------------------------------------------------------
    // DETAIL SCREEN
    // ------------------------------------------------------------------------

    fun selectAnimeDetail(animeId: Int) {
        _selectedAnimeId.value = animeId
        val cachedPreview = metadataProvider.getCachedSeasonMedia(animeId)
        _selectedRichDetail.value = cachedPreview?.let { AniListMetadataProvider.mapRichDetail(it) }
        _animeReviews.value = emptyList()
        _ratingFeedbackMessage.value = null
        _discussionComments.value = emptyList()
        _discussionTotalCount.value = 0
        _discussionHasMore.value = false
        _discussionSuccessMessage.value = null
        _discussionErrorMessage.value = null
        viewModelScope.launch {
            _isDetailLoading.value = true
            launch { loadAnimeDiscussion(animeId, reset = true) }
            metadataProvider.getMediaDetails(animeId).onSuccess { media ->
                if (media != null) {
                    lastDetailRootMedia = media
                    val existing = repository.getAnimeByIdSync(media.id)
                    val mapped = AniListMetadataProvider.mapMediaToEntity(media, existing)
                    repository.upsertCatalogItems(listOf(mapped), keepFullSynopsis = true)
                    _selectedRichDetail.value = AniListMetadataProvider.mapRichDetail(media)
                    val initialEnriched = metadataProvider.getRichDetailWithSeasons(
                        rootMedia = media,
                        overrideMode = com.example.model.FranchiseSeasonOverrideMode.AUTO
                    )
                    val savedMode = _franchiseSeasonOverrides.value[initialEnriched.franchiseId]
                        ?: com.example.model.FranchiseSeasonOverrideMode.AUTO
                    val finalEnriched = if (savedMode != com.example.model.FranchiseSeasonOverrideMode.AUTO) {
                        metadataProvider.getRichDetailWithSeasons(
                            rootMedia = media,
                            overrideMode = savedMode
                        )
                    } else {
                        initialEnriched
                    }
                    cacheFranchiseCatalogNodes(finalEnriched)
                    if (_selectedAnimeId.value == animeId) {
                        _selectedRichDetail.value = finalEnriched
                    }
                }
            }
            val session = _authSession.value
            if (session != null && _userProfile.value?.memberStatus == MemberStatus.ACTIVE) {
                supabaseDb.fetchCommunityFeed(session, _communityMembers.value, animeIdFilter = animeId)
                    .onSuccess { (reviews, _) ->
                        _animeReviews.value = reviews
                    }
            }
            _isDetailLoading.value = false
        }
    }

    private suspend fun cacheFranchiseCatalogNodes(richDetail: AnimeRichDetail) {
        val candidateIds = (
            richDetail.seasons.flatMap { s -> listOf(s.id) + s.subEntries.map { it.id } } +
                richDetail.moviesAndOvas.map { it.id }
            ).distinct()
        val resolvedFranchiseId = richDetail.franchiseId.takeIf { it > 0 }
        val toUpsert = mutableListOf<AnimeEntity>()
        for (cid in candidateIds) {
            val cachedMedia = metadataProvider.getCachedSeasonMedia(cid) ?: continue
            val existing = repository.getAnimeByIdSync(cid)
            val mapped = AniListMetadataProvider.mapMediaToEntity(cachedMedia, existing)
            toUpsert.add(
                if (resolvedFranchiseId != null) {
                    mapped.copy(
                        franchiseId = resolvedFranchiseId,
                        parentAnimeId = existing?.parentAnimeId ?: mapped.parentAnimeId
                    )
                } else mapped
            )
        }
        if (toUpsert.isNotEmpty()) {
            repository.upsertCatalogItems(toUpsert)
        }
    }

    fun toggleFranchiseSeasonOverride(franchiseId: Int, currentlyMergedAsOne: Boolean) {
        if (franchiseId <= 0) return
        val nextMode = if (currentlyMergedAsOne) {
            com.example.model.FranchiseSeasonOverrideMode.SPLIT_ALL
        } else {
            com.example.model.FranchiseSeasonOverrideMode.MERGE_ONE
        }
        seasonOverridePrefs.edit().putString(franchiseId.toString(), nextMode.storageValue).apply()
        val updatedMap = _franchiseSeasonOverrides.value.toMutableMap()
        updatedMap[franchiseId] = nextMode
        _franchiseSeasonOverrides.value = updatedMap

        val media = lastDetailRootMedia
        val currentId = _selectedAnimeId.value
        if (media != null && currentId != null) {
            viewModelScope.launch {
                val reResolved = metadataProvider.getRichDetailWithSeasons(
                    rootMedia = media,
                    overrideMode = nextMode
                )
                cacheFranchiseCatalogNodes(reResolved)
                if (_selectedAnimeId.value == currentId) {
                    _selectedRichDetail.value = reResolved
                }
                _userMessage.value = if (nextMode == com.example.model.FranchiseSeasonOverrideMode.MERGE_ONE) {
                    "Merged franchise into 1 continuous season."
                } else {
                    "Split franchise into separate numbered seasons."
                }
            }
        }
    }

    fun computeContinuousWatchedProgress(
        seasonEntry: com.example.model.AnimeSeasonEntry?,
        currentEntity: AnimeEntity,
        trackedById: Map<Int, AnimeEntity>
    ): Int {
        if (seasonEntry == null || seasonEntry.subEntries.size <= 1) {
            return currentEntity.watchedEpisodeCount
        }
        var sumOfWatched = 0
        var maxOffsetPlusWatched = 0
        for (seg in seasonEntry.subEntries) {
            val entity = if (seg.id == currentEntity.id) currentEntity else trackedById[seg.id]
            val w = entity?.watchedEpisodeCount ?: 0
            if (w > 0) {
                val segCap = seg.episodes?.takeIf { it > 0 } ?: w
                sumOfWatched += w.coerceIn(0, segCap)
                val impliedContinuous = seg.startEpisodeOffset + w
                if (impliedContinuous > maxOffsetPlusWatched) {
                    maxOffsetPlusWatched = impliedContinuous
                }
            }
        }
        return maxOf(sumOfWatched, maxOffsetPlusWatched)
    }

    suspend fun commitMergedContinuousEpisodeProgress(
        seasonEntry: com.example.model.AnimeSeasonEntry,
        targetContinuousEpisode: Int
    ): Result<AnimeEntity> {
        val currentId = _selectedAnimeId.value ?: seasonEntry.id
        if (seasonEntry.subEntries.size <= 1) {
            return commitEpisodeProgress(currentId, targetContinuousEpisode)
        }
        val totalMerged = seasonEntry.episodes
        val validation = com.example.model.ProgressRules.validateEpisodeInput(
            rawInput = targetContinuousEpisode.toString(),
            totalEpisodes = totalMerged
        )
        val validatedContinuousEp = when (validation) {
            is com.example.model.EpisodeInputValidation.Invalid -> {
                return Result.failure(Exception(validation.message))
            }
            is com.example.model.EpisodeInputValidation.Valid -> validation.episodes
        }

        // Determine which segment owns validatedContinuousEp
        val activeSegment = seasonEntry.subEntries.lastOrNull { seg ->
            validatedContinuousEp > seg.startEpisodeOffset
        } ?: seasonEntry.subEntries.first()

        var primaryUpdated: AnimeEntity? = null
        for (seg in seasonEntry.subEntries) {
            val segMax = seg.episodes?.takeIf { it > 0 }
            val localEp = if (segMax != null) {
                (validatedContinuousEp - seg.startEpisodeOffset).coerceIn(0, segMax)
            } else {
                (validatedContinuousEp - seg.startEpisodeOffset).coerceAtLeast(0)
            }
            var existing = repository.getAnimeByIdSync(seg.id)
            if (existing == null) {
                val cachedMedia = metadataProvider.getCachedSeasonMedia(seg.id)
                if (cachedMedia != null) {
                    val mapped = AniListMetadataProvider.mapMediaToEntity(cachedMedia, null)
                    repository.upsertCatalogItems(listOf(mapped))
                    existing = repository.getAnimeByIdSync(seg.id)
                }
            }
            val shouldUpdateSeg = seg.id == currentId ||
                seg.id == activeSegment.id ||
                existing?.inWatchlist == true ||
                (existing?.watchedEpisodeCount ?: 0) > 0 ||
                localEp > 0
            if (shouldUpdateSeg && existing != null) {
                if (existing.watchedEpisodeCount != localEp || !existing.inWatchlist) {
                    val res = commitEpisodeProgress(seg.id, localEp)
                    if (seg.id == currentId) {
                        primaryUpdated = res.getOrNull()
                    }
                } else if (seg.id == currentId) {
                    primaryUpdated = existing
                }
            }
        }
        val finalEntity = primaryUpdated ?: repository.getAnimeByIdSync(currentId)
            ?: return Result.failure(Exception("Unable to save continuous episode progress."))
        return Result.success(finalEntity)
    }

    fun stepMergedContinuousEpisode(
        seasonEntry: com.example.model.AnimeSeasonEntry,
        currentContinuousWatched: Int,
        delta: Int
    ) {
        viewModelScope.launch {
            val maxEp = seasonEntry.episodes
            val nextEp = (currentContinuousWatched + delta).coerceAtLeast(0).let {
                if (maxEp != null && maxEp > 0) it.coerceAtMost(maxEp) else it
            }
            commitMergedContinuousEpisodeProgress(seasonEntry, nextEp).onFailure { err ->
                _userMessage.value = err.message ?: "Unable to update episode progress."
            }
        }
    }

    // ------------------------------------------------------------------------
    // WATCHLIST, PROGRESS, COLLECTIONS
    // ------------------------------------------------------------------------

    fun addToWatchlist(
        anime: AnimeEntity,
        status: WatchStatus = WatchStatus.WATCHING,
        addToHome: Boolean = status == WatchStatus.WATCHING
    ) {
        viewModelScope.launch {
            val saved = repository.addToWatchlist(anime, status, addToHome = addToHome)
            syncDisplayedCatalogPersonalFlags(mapOf(saved.id to saved))
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = "Added • Saved",
                subtitle = "${saved.displayTitle} (${saved.watchStatusEnum.label})",
                animeId = saved.id
            )
            _userMessage.value = "Added ${saved.displayTitle} to ${saved.watchStatusEnum.label}."
            scheduleOwnerVaultSnapshotPersist()
            val session = _authSession.value ?: return@launch
            dirtyPendingSyncIds.add(saved.id)
            viewModelScope.launch(Dispatchers.IO) {
                val ok = supabaseDb.upsertUserAnimeEntry(session, saved).isSuccess
                if (saved.inHome) {
                    val homeOk = supabaseDb.addToHome(session, saved).isSuccess
                    if (ok && homeOk) dirtyPendingSyncIds.remove(saved.id)
                } else if (ok) {
                    dirtyPendingSyncIds.remove(saved.id)
                }
            }
        }
    }

    fun addToHome(anime: AnimeEntity) {
        viewModelScope.launch {
            val saved = repository.addToHome(anime)
            syncDisplayedCatalogPersonalFlags(mapOf(saved.id to saved))
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = "Added to Home",
                subtitle = saved.displayTitle,
                animeId = saved.id
            )
            _userMessage.value = "Added ${saved.displayTitle} to Home tracking."
            scheduleOwnerVaultSnapshotPersist()
            val session = _authSession.value ?: return@launch
            dirtyPendingSyncIds.add(saved.id)
            viewModelScope.launch(Dispatchers.IO) {
                supabaseDb.addToHome(session, saved).onSuccess {
                    dirtyPendingSyncIds.remove(saved.id)
                }
            }
        }
    }

    fun removeFromHome(animeId: Int) {
        viewModelScope.launch {
            val updated = repository.removeFromHomeOnly(animeId) ?: return@launch
            syncDisplayedCatalogPersonalFlags(mapOf(animeId to updated))
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = "Removed from Home",
                subtitle = "${updated.displayTitle} kept in Library",
                animeId = updated.id
            )
            _userMessage.value = "Removed ${updated.displayTitle} from Home. Kept in Library."
            scheduleOwnerVaultSnapshotPersist()
            val session = _authSession.value ?: return@launch
            dirtyPendingSyncIds.add(animeId)
            viewModelScope.launch(Dispatchers.IO) {
                supabaseDb.removeFromHome(session, animeId).onSuccess {
                    dirtyPendingSyncIds.remove(animeId)
                }
            }
        }
    }

    fun incrementEpisode(animeId: Int) {
        viewModelScope.launch {
            val before = repository.getAnimeByIdSync(animeId) ?: return@launch
            val prevEpisode = before.watchedEpisodeCount
            val prevStatus = before.watchStatusEnum
            val updated = repository.incrementEpisode(animeId) ?: return@launch
            syncDisplayedCatalogPersonalFlags(mapOf(updated.id to updated))
            val autoCompleted = prevStatus != WatchStatus.COMPLETED && updated.watchStatusEnum == WatchStatus.COMPLETED
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = if (autoCompleted) {
                    "Completed"
                } else {
                    "Ep ${updated.watchedEpisodeCount} Logged"
                },
                subtitle = if (autoCompleted) "${updated.displayTitle} moved to Library" else updated.displayTitle,
                animeId = updated.id,
                previousEpisode = prevEpisode,
                previousStatus = prevStatus,
                canUndo = true
            )
            _userMessage.value = if (autoCompleted) {
                "Completed ${updated.displayTitle}! Removed from Home and kept in Library."
            } else {
                "${updated.displayTitle}: Ep ${updated.watchedEpisodeCount}"
            }
            scheduleOwnerVaultSnapshotPersist()
            val session = _authSession.value ?: return@launch
            val removedFromHome = before.inHome && !updated.inHome
            dirtyPendingSyncIds.add(updated.id)
            viewModelScope.launch(Dispatchers.IO) {
                val ok = supabaseDb.upsertUserAnimeEntry(session, updated).isSuccess
                if (removedFromHome) {
                    val homeOk = supabaseDb.removeFromHome(session, updated.id).isSuccess
                    if (ok && homeOk) dirtyPendingSyncIds.remove(updated.id)
                } else if (ok) {
                    dirtyPendingSyncIds.remove(updated.id)
                }
            }
        }
    }

    fun decrementEpisode(animeId: Int) {
        viewModelScope.launch {
            val before = repository.getAnimeByIdSync(animeId) ?: return@launch
            if (before.watchedEpisodeCount <= 0) return@launch
            val prevEpisode = before.watchedEpisodeCount
            val prevStatus = before.watchStatusEnum
            val targetEpisode = (prevEpisode - 1).coerceAtLeast(0)
            val updated = repository.updateUserTrackingState(
                animeId = animeId,
                status = prevStatus,
                episodeProgress = targetEpisode,
                score = before.userScore,
                notes = before.userNotes,
                isFavorite = before.isFavorite
            ) ?: return@launch
            syncDisplayedCatalogPersonalFlags(mapOf(updated.id to updated))
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = "Ep ${updated.watchedEpisodeCount} Logged",
                subtitle = updated.displayTitle,
                animeId = updated.id,
                previousEpisode = prevEpisode,
                previousStatus = prevStatus,
                canUndo = true
            )
            syncSingleEntryToCloudAsync(updated)
        }
    }

    suspend fun commitEpisodeProgress(animeId: Int, targetEpisode: Int): Result<AnimeEntity> {
        val before = repository.getAnimeByIdSync(animeId)
            ?: return Result.failure(Exception("Anime entry not found."))
        val validation = com.example.model.ProgressRules.validateEpisodeInput(
            rawInput = targetEpisode.toString(),
            totalEpisodes = before.totalEpisodes
        )
        val validatedEp = when (validation) {
            is com.example.model.EpisodeInputValidation.Invalid -> {
                return Result.failure(Exception(validation.message))
            }
            is com.example.model.EpisodeInputValidation.Valid -> validation.episodes
        }
        val autoComplete = before.watchStatusEnum == WatchStatus.WATCHING &&
            com.example.model.ProgressRules.shouldAutoComplete(
                officialStatus = before.status,
                totalEpisodes = before.totalEpisodes,
                watchedEpisodes = validatedEp
            )
        // Preserve existing status when editing progress; only transition to Completed on strict official completion
        val nextStatus = when {
            autoComplete -> WatchStatus.COMPLETED
            !before.inWatchlist -> WatchStatus.WATCHING
            else -> before.watchStatusEnum
        }
        val updated = repository.updateUserTrackingState(
            animeId = animeId,
            status = nextStatus,
            episodeProgress = validatedEp,
            score = before.userScore,
            notes = before.userNotes,
            isFavorite = before.isFavorite
        ) ?: return Result.failure(Exception("Unable to save episode progress."))

        val session = _authSession.value
        if (session != null) {
            dirtyPendingSyncIds.add(animeId)
            val cloudRes = supabaseDb.updateEpisodeProgress(session, updated, validatedEp)
            if (cloudRes.isFailure) {
                dirtyPendingSyncIds.remove(animeId)
                // Restore previous value if cloud update fails
                repository.restoreEntitySnapshot(before)
                persistCurrentOwnerVaultSnapshot()
                syncDisplayedCatalogPersonalFlags()
                val msg = ErrorSanitizer.sanitize(cloudRes.exceptionOrNull(), "Failed to sync episode progress.")
                return Result.failure(Exception(msg))
            }
            dirtyPendingSyncIds.remove(animeId)
            if (before.inHome && !updated.inHome) {
                supabaseDb.removeFromHome(session, animeId)
            }
        }
        persistCurrentOwnerVaultSnapshot()
        syncDisplayedCatalogPersonalFlags()

        val syncText = if (session != null) "Synced" else "Saved"
        _dynamicIslandFeedback.value = DynamicIslandFeedback(
            title = if (autoComplete) "Completed • $syncText" else "Ep ${updated.watchedEpisodeCount} Logged • $syncText",
            subtitle = if (autoComplete) "${updated.displayTitle} kept in Library" else updated.displayTitle,
            animeId = updated.id,
            previousEpisode = before.watchedEpisodeCount,
            previousStatus = before.watchStatusEnum,
            canUndo = true
        )
        return Result.success(updated)
    }

    fun setEpisodeProgress(animeId: Int, targetEpisode: Int) {
        viewModelScope.launch {
            commitEpisodeProgress(animeId, targetEpisode).onFailure { err ->
                _userMessage.value = err.message ?: "Unable to update episode progress."
            }
        }
    }

    fun undoLastEpisodeAction() {
        val feedback = _dynamicIslandFeedback.value ?: return
        val targetId = feedback.animeId ?: return
        val prevEp = feedback.previousEpisode ?: return
        val prevStatus = feedback.previousStatus ?: WatchStatus.WATCHING
        viewModelScope.launch {
            val current = repository.getAnimeByIdSync(targetId) ?: return@launch
            val restored = repository.updateUserTrackingState(
                animeId = targetId,
                status = prevStatus,
                episodeProgress = prevEp,
                score = current.userScore,
                notes = current.userNotes,
                isFavorite = current.isFavorite
            )
            if (restored != null) {
                syncSingleEntryToCloud(restored)
            }
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = "Reverted to Ep $prevEp",
                subtitle = feedback.subtitle,
                animeId = targetId,
                canUndo = false
            )
        }
    }

    fun updateTracking(
        animeId: Int,
        status: WatchStatus,
        episodeProgress: Int,
        scoreTenths: Int?,
        notes: String,
        isFavorite: Boolean,
        seasonNumber: Int? = null
    ) {
        viewModelScope.launch {
            val before = repository.getAnimeByIdSync(animeId)
            val updated = repository.updateUserTrackingState(
                animeId = animeId,
                status = status,
                episodeProgress = episodeProgress,
                seasonNumber = seasonNumber,
                score = scoreTenths,
                notes = notes,
                isFavorite = isFavorite
            ) ?: return@launch
            syncDisplayedCatalogPersonalFlags(mapOf(updated.id to updated))
            val hadPreviousScore = (before?.userScore ?: 0) > 0
            val newStars = StarRatingUtils.score100ToStars(updated.userScore)
            val ratingBanner = when {
                newStars > 0f && hadPreviousScore && before?.userScore != updated.userScore ->
                    "Rating updated to ${StarRatingUtils.formatStars(newStars)}★"
                newStars > 0f && !hadPreviousScore ->
                    "Rating saved (${StarRatingUtils.formatStars(newStars)}★)"
                !notes.isNullOrBlank() && notes.trim() != before?.userNotes?.trim().orEmpty() ->
                    "Review & tracking saved"
                else -> "Tracking saved for ${updated.displayTitle}"
            }
            _ratingFeedbackMessage.value = ratingBanner
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = ratingBanner,
                subtitle = "${updated.displayTitle} (S${updated.effectiveSeasonNumber} • ${updated.watchStatusEnum.label})",
                animeId = updated.id
            )
            _userMessage.value = when {
                updated.watchStatusEnum == WatchStatus.DROPPED && before?.inHome == true ->
                    "Marked ${updated.displayTitle} as Dropped. Removed from Home and preserved in Library."
                else -> ratingBanner
            }
            scheduleOwnerVaultSnapshotPersist()
            val session = _authSession.value ?: return@launch
            val removedFromHome = before?.inHome == true && !updated.inHome
            dirtyPendingSyncIds.add(updated.id)
            viewModelScope.launch(Dispatchers.IO) {
                val ok = supabaseDb.upsertUserAnimeEntry(session, updated).isSuccess
                if (removedFromHome) {
                    val homeOk = supabaseDb.removeFromHome(session, updated.id).isSuccess
                    if (ok && homeOk) dirtyPendingSyncIds.remove(updated.id)
                } else if (ok) {
                    dirtyPendingSyncIds.remove(updated.id)
                }
            }
        }
    }

    fun setSeasonProgress(
        animeId: Int,
        seasonNumber: Int,
        resetEpisodes: Boolean = false
    ) {
        viewModelScope.launch {
            val updated = repository.updateSeasonProgress(
                animeId = animeId,
                seasonNumber = seasonNumber,
                resetEpisodes = resetEpisodes
            ) ?: return@launch
            syncDisplayedCatalogPersonalFlags(mapOf(updated.id to updated))
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = "Season ${updated.effectiveSeasonNumber}",
                subtitle = if (resetEpisodes) "${updated.displayTitle} • Ready for Ep 1" else updated.displayTitle,
                animeId = updated.id
            )
            syncSingleEntryToCloudAsync(updated)
        }
    }

    fun toggleFavorite(animeId: Int, isFavorite: Boolean) {
        viewModelScope.launch {
            val updated = repository.toggleFavorite(animeId, isFavorite) ?: return@launch
            syncDisplayedCatalogPersonalFlags(mapOf(updated.id to updated))
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = if (isFavorite) "Favorited" else "Removed Favorite",
                subtitle = updated.displayTitle,
                animeId = updated.id
            )
            syncSingleEntryToCloudAsync(updated)
        }
    }

    fun removeFromWatchlist(animeId: Int) {
        viewModelScope.launch {
            repository.removeFromWatchlist(animeId)
            syncDisplayedCatalogPersonalFlags(mapOf(animeId to null))
            _dynamicIslandFeedback.value = DynamicIslandFeedback(
                title = "Removed from List",
                subtitle = "Watchlist entry cleared",
                animeId = animeId
            )
            _userMessage.value = "Removed from My List. Community notes remain preserved."
            scheduleOwnerVaultSnapshotPersist()
            val session = _authSession.value ?: return@launch
            dirtyPendingSyncIds.remove(animeId)
            supabaseDb.invalidateCloudWatermarks(session.userId)
            viewModelScope.launch(Dispatchers.IO) {
                coroutineScope {
                    val homeJob = async { supabaseDb.removeFromHome(session, animeId) }
                    val entryJob = async { supabaseDb.deleteUserAnimeEntry(session, animeId) }
                    homeJob.await()
                    entryJob.await()
                }
            }
        }
    }

    private fun syncSingleEntryToCloudAsync(entity: AnimeEntity) {
        scheduleOwnerVaultSnapshotPersist()
        val session = _authSession.value ?: return
        dirtyPendingSyncIds.add(entity.id)
        supabaseDb.invalidateCloudWatermarks(session.userId)
        viewModelScope.launch(Dispatchers.IO) {
            supabaseDb.upsertUserAnimeEntry(session, entity).onSuccess {
                dirtyPendingSyncIds.remove(entity.id)
            }
        }
    }

    private suspend fun syncSingleEntryToCloud(entity: AnimeEntity) {
        persistCurrentOwnerVaultSnapshot()
        val session = _authSession.value ?: return
        dirtyPendingSyncIds.add(entity.id)
        supabaseDb.invalidateCloudWatermarks(session.userId)
        // Personal library entries save strictly to public.user_anime and never auto-publish to Community
        supabaseDb.upsertUserAnimeEntry(session, entity).onSuccess {
            dirtyPendingSyncIds.remove(entity.id)
        }
    }

    /**
     * Independent Community note/rating submission:
     * Posting a note, comment, review, or rating MUST NEVER add the anime to Home.
     */
    fun submitCommunityCommentNote(
        animeId: Int,
        animeTitle: String,
        coverImage: String,
        ratingStars: Float,
        noteText: String,
        onSuccessCallback: () -> Unit = {}
    ) {
        if (_isSubmittingCommunityNote.value) return
        val cleanNote = noteText.trim()
        if (cleanNote.isBlank() && ratingStars <= 0f) {
            _communityNoteError.value = "Write a note or select a star rating first."
            _userMessage.value = "Write a note or select a star rating first."
            return
        }
        viewModelScope.launch {
            _isSubmittingCommunityNote.value = true
            _communityNoteError.value = null
            _communityNoteFeedback.value = null
            try {
                val existing = repository.getAnimeByIdSync(animeId)
                val resolvedScoreTenths = if (ratingStars > 0f) {
                    StarRatingUtils.starsToScore100(ratingStars)
                } else {
                    existing?.userScore
                }
                val rating10 = resolvedScoreTenths?.takeIf { it > 0 }?.let { it / 10.0 }
                val finalNote = cleanNote.ifBlank { existing?.userNotes.orEmpty() }

                // If the anime is ALREADY in the user's Library, mirror rating/note without altering inHome!
                if (existing != null && existing.inWatchlist) {
                    val updated = repository.updateUserTrackingState(
                        animeId = animeId,
                        status = existing.watchStatusEnum,
                        episodeProgress = existing.watchedEpisodeCount,
                        seasonNumber = existing.userSeason,
                        score = resolvedScoreTenths,
                        notes = finalNote,
                        isFavorite = existing.isFavorite,
                        explicitInHome = existing.inHome
                    )
                    if (updated != null) {
                        syncSingleEntryToCloud(updated)
                    }
                }

                val session = _authSession.value
                val profile = _userProfile.value
                if (session != null) {
                    val existingReview = _communityReviews.value.firstOrNull {
                        it.animeId == animeId && it.userId == session.userId
                    }
                    val existingGenresStr = existing?.genres.orEmpty()
                    val existingGenresList = existingGenresStr.split(",").map { it.trim() }.filter { it.isNotBlank() }
                    val res = supabaseDb.upsertCommunityNote(
                        session = session,
                        animeId = animeId,
                        animeTitle = animeTitle.ifBlank { existing?.displayTitle ?: "Anime #$animeId" },
                        coverImage = coverImage.ifBlank { existing?.coverImage.orEmpty() },
                        rating10 = rating10,
                        reviewNotes = finalNote,
                        genres = existingGenresStr
                    )
                    res.onSuccess {
                        if (profile != null) {
                            val mergedGenres = (existingGenresList + existingReview?.genres.orEmpty()).distinct()
                            val optimisticReview = CommunityReview(
                                id = existingReview?.id ?: "note-${session.userId}-$animeId",
                                userId = session.userId,
                                username = profile.username,
                                avatarKey = profile.avatarKey,
                                avatarUrl = profile.avatarUrl,
                                animeId = animeId,
                                animeTitle = animeTitle.ifBlank { existing?.displayTitle ?: "Anime #$animeId" },
                                animeCoverImage = coverImage.ifBlank { existing?.coverImage.orEmpty() },
                                rating = rating10,
                                reviewNotes = finalNote,
                                status = existing?.watchStatusEnum ?: WatchStatus.WATCHING,
                                episodeProgress = existing?.watchedEpisodeCount ?: 0,
                                totalEpisodes = existing?.totalEpisodes,
                                updatedAt = Instant.now().toString(),
                                likesCount = existingReview?.likesCount ?: 0,
                                likedByMe = existingReview?.likedByMe ?: false,
                                genres = mergedGenres,
                                isAdult = (existing?.isAdult == true) ||
                                    (existingReview?.isAdult == true) ||
                                    com.example.model.isHentaiOrAdultGenres(mergedGenres)
                            )
                            _communityReviews.value = sortReviews(
                                listOf(optimisticReview) + _communityReviews.value.filterNot {
                                    it.animeId == animeId && it.userId == session.userId
                                },
                                _reviewSortOption.value
                            )
                            if (_selectedAnimeId.value == animeId) {
                                _animeReviews.value = listOf(optimisticReview) + _animeReviews.value.filterNot {
                                    it.userId == session.userId
                                }
                            }
                        }
                        refreshCommunityData()
                        val msg = when {
                            cleanNote.isNotBlank() && ratingStars > 0f ->
                                "Comment & ${StarRatingUtils.formatStars(ratingStars)}★ rating saved successfully"
                            cleanNote.isNotBlank() -> "Comment posted successfully"
                            existingReview != null -> "Rating updated to ${StarRatingUtils.formatStars(ratingStars)}★"
                            else -> "Rating saved (${StarRatingUtils.formatStars(ratingStars)}★)"
                        }
                        _communityNoteFeedback.value = msg
                        _dynamicIslandFeedback.value = DynamicIslandFeedback(
                            title = msg,
                            subtitle = animeTitle,
                            animeId = animeId
                        )
                        _userMessage.value = msg
                        onSuccessCallback()
                    }.onFailure { err ->
                        val msg = ErrorSanitizer.sanitize(err, "Unable to post community note right now.")
                        _communityNoteError.value = msg
                        _userMessage.value = msg
                    }
                } else {
                    _communityNoteError.value = "Sign in to post notes to Community."
                    _userMessage.value = "Sign in to post notes to Community."
                }
            } finally {
                _isSubmittingCommunityNote.value = false
            }
        }
    }

    fun createCollection(name: String, description: String, visibility: VisibilityLevel) {
        val session = _authSession.value
        if (session == null || _userProfile.value == null) {
            _userMessage.value = "Sign in to create cloud collections."
            return
        }
        if (name.isBlank()) return
        viewModelScope.launch {
            supabaseDb.createCollection(session, name, description, visibility).onSuccess { created ->
                _collections.value = listOf(created) + _collections.value
                _userMessage.value = "Created collection \"${created.name}\"."
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Failed to create collection.")
            }
        }
    }

    fun renameOrUpdateCollection(collectionId: String, name: String, visibility: VisibilityLevel) {
        val session = _authSession.value ?: return
        if (name.isBlank()) return
        viewModelScope.launch {
            supabaseDb.updateCollection(session, collectionId, name, visibility).onSuccess {
                _collections.value = _collections.value.map {
                    if (it.id == collectionId) it.copy(name = name.trim(), visibility = visibility) else it
                }
                _userMessage.value = "Collection updated."
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Failed to update collection.")
            }
        }
    }

    fun deleteCollection(collectionId: String) {
        val session = _authSession.value ?: return
        viewModelScope.launch {
            supabaseDb.deleteCollection(session, collectionId).onSuccess {
                _collections.value = _collections.value.filterNot { it.id == collectionId }
                _userMessage.value = "Collection deleted."
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Failed to delete collection.")
            }
        }
    }

    fun addAnimeToCollection(collectionId: String, anime: AnimeEntity) {
        val session = _authSession.value ?: return
        val previousCollections = _collections.value
        _collections.value = previousCollections.map { col ->
            if (col.id == collectionId && !col.animeIds.contains(anime.id)) {
                col.copy(animeIds = col.animeIds + anime.id)
            } else col
        }
        _userMessage.value = "Added to collection."
        viewModelScope.launch(Dispatchers.IO) {
            supabaseDb.addAnimeToCollection(session, collectionId, anime).onFailure { err ->
                _collections.value = previousCollections
                _userMessage.value = ErrorSanitizer.sanitize(err, "Failed to add to collection.")
            }
        }
    }

    fun syncCloudNow() {
        val session = _authSession.value
        if (session == null) {
            _userMessage.value = "Sign in to sync your library to the cloud."
            return
        }
        val capturedUserId = session.userId
        viewModelScope.launch {
            supabaseDb.invalidateCloudWatermarks(capturedUserId)
            supabaseDb.fetchUserWatchlist(session).onSuccess { cloudItems ->
                if (_authSession.value?.userId != capturedUserId) return@onSuccess
                repository.syncCloudWatchlistEntries(
                    cloudItems = cloudItems,
                    replaceMissingFromCloud = true,
                    protectedPendingIds = dirtyPendingSyncIds.toSet()
                )
                persistCurrentOwnerVaultSnapshot()
                syncDisplayedCatalogPersonalFlags()
                _userMessage.value = "Library synced cleanly."
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Unable to sync right now.")
            }
        }
    }

    fun removeAnimeFromCollection(collectionId: String, animeId: Int) {
        val session = _authSession.value ?: return
        val previousCollections = _collections.value
        _collections.value = previousCollections.map { col ->
            if (col.id == collectionId) col.copy(animeIds = col.animeIds.filterNot { it == animeId }) else col
        }
        viewModelScope.launch(Dispatchers.IO) {
            supabaseDb.removeAnimeFromCollection(session, collectionId, animeId).onFailure { err ->
                _collections.value = previousCollections
                _userMessage.value = ErrorSanitizer.sanitize(err, "Failed to remove from collection.")
            }
        }
    }

    // ------------------------------------------------------------------------
    // COMMUNITY, PROFILE, PRIVACY, INVITATIONS
    // ------------------------------------------------------------------------

    fun refreshCommunityData() {
        val session = _authSession.value ?: return
        if (_userProfile.value?.memberStatus != MemberStatus.ACTIVE) return
        viewModelScope.launch {
            _isCommunityLoading.value = true
            _communityError.value = null
            supabaseDb.invalidateCommunityFeedWatermark()
            refreshUnseenDiscussionAnime()
            val (capacityRes, membersRes) = coroutineScope {
                val capacityDeferred = async { supabaseDb.fetchCommunityCapacity(session) }
                val membersDeferred = async { supabaseDb.fetchCommunityMembers(session, forceRefresh = true) }
                capacityDeferred.await() to membersDeferred.await()
            }
            capacityRes.onSuccess { _communityCapacity.value = it }
            membersRes.onSuccess { members ->
                _communityMembers.value = members
                supabaseDb.fetchCommunityFeed(session, members).onSuccess { (reviews, activity) ->
                    _communityReviews.value = sortReviews(reviews, _reviewSortOption.value)
                    _communityActivity.value = activity
                }.onFailure { err ->
                    _communityError.value = ErrorSanitizer.sanitize(err, "Unable to load community feed.")
                }
            }.onFailure { err ->
                _communityError.value = ErrorSanitizer.sanitize(err, "Unable to load community members.")
            }
            _isCommunityLoading.value = false
        }
    }

    fun setReviewSortOption(option: ReviewSortOption) {
        _reviewSortOption.value = option
        _communityReviews.value = sortReviews(_communityReviews.value, option)
    }

    private fun sortReviews(list: List<CommunityReview>, option: ReviewSortOption): List<CommunityReview> {
        return when (option) {
            ReviewSortOption.NEWEST -> list.sortedByDescending { it.updatedAt }
            ReviewSortOption.HIGHEST_RATED -> list.sortedWith(
                compareByDescending<CommunityReview> { it.rating ?: -1.0 }
                    .thenByDescending { it.updatedAt }
            )
            ReviewSortOption.MOST_LIKED -> list.sortedWith(
                compareByDescending<CommunityReview> { it.likesCount }
                    .thenByDescending { it.rating ?: -1.0 }
                    .thenByDescending { it.updatedAt }
            )
        }
    }

    fun toggleReviewLike(review: CommunityReview) {
        val session = _authSession.value ?: return
        val optimisticLiked = !review.likedByMe
        val optimisticCount = maxOf(0, review.likesCount + if (optimisticLiked) 1 else -1)
        _communityReviews.value = _communityReviews.value.map {
            if (it.id == review.id) it.copy(likedByMe = optimisticLiked, likesCount = optimisticCount) else it
        }
        _animeReviews.value = _animeReviews.value.map {
            if (it.id == review.id) it.copy(likedByMe = optimisticLiked, likesCount = optimisticCount) else it
        }
        viewModelScope.launch {
            supabaseDb.toggleReviewLike(session, review.id, review.likedByMe, review.likesCount)
                .onSuccess { (liked, count) ->
                    _communityReviews.value = _communityReviews.value.map {
                        if (it.id == review.id) it.copy(likedByMe = liked, likesCount = count) else it
                    }
                    _animeReviews.value = _animeReviews.value.map {
                        if (it.id == review.id) it.copy(likedByMe = liked, likesCount = count) else it
                    }
                }
        }
    }

    fun refreshStorageStats() {
        val session = _authSession.value ?: return
        viewModelScope.launch {
            _isStorageStatsLoading.value = true
            supabaseDb.fetchDatabaseStorageStats(session).onSuccess { stats ->
                _storageStats.value = stats
            }
            _isStorageStatsLoading.value = false
        }
    }

    fun inspectMemberProfile(member: CommunityMember) {
        val session = _authSession.value ?: return
        _inspectedMemberWatchlist.value = emptyList()
        _inspectedMemberCollections.value = emptyList()
        viewModelScope.launch {
            _isMemberInspectLoading.value = true
            val canViewWatchlist = member.userId == session.userId ||
                member.privacy.watchlistVisibility == VisibilityLevel.COMMUNITY
            if (canViewWatchlist) {
                supabaseDb.fetchUserWatchlist(session, member.userId).onSuccess {
                    _inspectedMemberWatchlist.value = it
                }
            }
            val canViewCollections = member.userId == session.userId ||
                member.privacy.collectionsVisibility == VisibilityLevel.COMMUNITY
            if (canViewCollections) {
                supabaseDb.fetchCollections(session, creatorUserId = member.userId).onSuccess { allCols ->
                    _inspectedMemberCollections.value = allCols.filter {
                        it.creatorId == member.userId && (member.userId == session.userId || it.visibility == VisibilityLevel.COMMUNITY)
                    }
                }
            }
            _isMemberInspectLoading.value = false
        }
    }

    fun updateProfile(
        username: String,
        avatarKey: String,
        clearCustomAvatar: Boolean = true,
        bio: String = "",
        onSuccess: () -> Unit = {}
    ) {
        val session = _authSession.value ?: return
        val current = _userProfile.value ?: return
        val cleanName = username.trim()
        if (cleanName.length !in 2..32) {
            _profileError.value = "Username must be between 2 and 32 characters."
            return
        }
        if (cleanName.contains("@")) {
            _profileError.value = "Usernames cannot contain the @ symbol."
            return
        }
        val targetAvatarUrl = if (clearCustomAvatar) null else current.avatarUrl
        viewModelScope.launch {
            _isProfileSaving.value = true
            _profileError.value = null
            if (!cleanName.equals(current.username, ignoreCase = true) &&
                supabaseAuth.checkLocalUsernameCooldownSeconds(cleanName) > 0L
            ) {
                _profileError.value = "That username was recently deleted and will be available again after 24 hours."
                _isProfileSaving.value = false
                return@launch
            }
            supabaseDb.updateProfile(session, cleanName, avatarKey, targetAvatarUrl, bio).onSuccess {
                _userProfile.value = current.copy(
                    username = cleanName,
                    avatarKey = avatarKey,
                    avatarUrl = targetAvatarUrl,
                    bio = ""
                )
                supabaseAuth.cacheProfileSnapshot(cleanName, avatarKey)
                syncOwnAvatarAcrossCollections(current.id, cleanName, avatarKey, targetAvatarUrl)
                refreshCommunityData()
                _userMessage.value = "Profile updated."
                onSuccess()
            }.onFailure { err ->
                val clean = ErrorSanitizer.sanitize(err, "Unable to update profile.")
                _profileError.value = clean
            }
            _isProfileSaving.value = false
        }
    }

    private fun syncOwnAvatarAcrossCollections(
        userId: String,
        username: String,
        avatarKey: String,
        avatarUrl: String? = null
    ) {
        if (userId.isBlank()) return
        chatProfileCache[userId] = MentionableUser(
            id = userId,
            username = username,
            avatarKey = avatarKey,
            avatarUrl = avatarUrl
        )
        _discussionComments.value = _discussionComments.value.map { c ->
            if (c.userId == userId) c.copy(username = username, avatarKey = avatarKey, avatarUrl = avatarUrl) else c
        }
        _communityReviews.value = _communityReviews.value.map { r ->
            if (r.userId == userId) r.copy(username = username, avatarKey = avatarKey, avatarUrl = avatarUrl) else r
        }
        _communityMembers.value = _communityMembers.value.map { m ->
            if (m.userId == userId) m.copy(username = username, avatarKey = avatarKey, avatarUrl = avatarUrl) else m
        }
    }

    fun equipAvatarFrame(frameKey: String?, userXp: Int) {
        val session = _authSession.value
        val current = _userProfile.value
        val cleanFrame = com.example.model.BuiltInAvatarFrame.extractKey(frameKey)
        val effectiveXp = maxOf(current?.xp ?: 0, userXp)
        if (cleanFrame != null && effectiveXp < com.example.model.AVATAR_FRAME_UNLOCK_XP) {
            _userMessage.value =
                "Requires ${com.example.model.AVATAR_FRAME_UNLOCK_XP} XP to unlock Avatar Frames ($effectiveXp/${com.example.model.AVATAR_FRAME_UNLOCK_XP} XP)."
            return
        }
        if (current == null || session == null) {
            _userMessage.value = "Sign in to equip and share Avatar Frames with all users."
            return
        }
        val nextComposite = com.example.model.BuiltInAvatarFrame.composeAvatarKey(current.avatarKey, cleanFrame)
        if (current.avatarKey == nextComposite) return
        val chosenFrame = com.example.model.BuiltInAvatarFrame.fromRawKey(cleanFrame)
        viewModelScope.launch {
            _isProfileSaving.value = true
            _profileError.value = null
            supabaseDb.equipAvatarFrame(session, current.avatarKey, cleanFrame).onSuccess { (resolvedKey, serverXp) ->
                val nextXp = serverXp ?: effectiveXp
                _userProfile.value = current.copy(
                    avatarKey = resolvedKey,
                    xp = nextXp
                )
                checkAndNotifyCustomizationUnlock(current.id, nextXp)
                supabaseAuth.cacheProfileSnapshot(current.username, resolvedKey)
                syncOwnAvatarAcrossCollections(current.id, current.username, resolvedKey, current.avatarUrl)
                refreshCommunityData()
                _userMessage.value = if (chosenFrame != null) {
                    "Equipped ${chosenFrame.displayName} frame!"
                } else {
                    "Avatar frame removed."
                }
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Unable to update avatar frame.")
            }
            _isProfileSaving.value = false
        }
    }

    fun checkAndNotifyCustomizationUnlock(userId: String?, xp: Int) {
        val uid = userId?.trim().orEmpty()
        if (uid.isEmpty() || xp < com.example.model.CUSTOMIZATION_UNLOCK_XP) return
        val key = "unlocked_50xp_$uid"
        if (!customizationUnlockPrefs.getBoolean(key, false)) {
            customizationUnlockPrefs.edit().putBoolean(key, true).apply()
            _userMessage.value =
                "50 XP Milestone Reached! All Avatar Frames & Comment Decorations are now permanently unlocked!"
        }
    }

    private fun syncOwnCommentDecorationAcrossCollections(
        userId: String,
        decorationId: String?
    ) {
        if (userId.isBlank()) return
        val existingCached = chatProfileCache[userId]
        if (existingCached != null) {
            chatProfileCache[userId] = existingCached.copy(commentDecorationId = decorationId)
        }
        _discussionComments.value = _discussionComments.value.map { c ->
            val updatedReply = if (c.replyTo?.authorUserId == userId) {
                c.replyTo.copy(decorationId = decorationId)
            } else c.replyTo
            if (c.userId == userId) {
                c.copy(commentDecorationId = decorationId, replyTo = updatedReply)
            } else if (updatedReply != c.replyTo) {
                c.copy(replyTo = updatedReply)
            } else c
        }
        _communityReviews.value = _communityReviews.value.map { r ->
            if (r.userId == userId) r.copy(commentDecorationId = decorationId) else r
        }
        _communityMembers.value = _communityMembers.value.map { m ->
            if (m.userId == userId) m.copy(commentDecorationId = decorationId) else m
        }
    }

    fun equipCommentDecoration(decorationId: String?, userXp: Int) {
        val session = _authSession.value
        val current = _userProfile.value
        val cleanDec = com.example.model.BuiltInCommentDecoration.normalizeId(decorationId)
        val effectiveXp = maxOf(current?.xp ?: 0, userXp)
        if (decorationId != null && decorationId.isNotBlank() && cleanDec == null) {
            _userMessage.value = "Invalid comment decoration selected."
            return
        }
        if (cleanDec != null && effectiveXp < com.example.model.CUSTOMIZATION_UNLOCK_XP) {
            val remaining = (com.example.model.CUSTOMIZATION_UNLOCK_XP - effectiveXp).coerceAtLeast(1)
            _userMessage.value =
                "Requires ${com.example.model.CUSTOMIZATION_UNLOCK_XP} XP to unlock Comment Decorations ($effectiveXp/${com.example.model.CUSTOMIZATION_UNLOCK_XP} XP • $remaining XP left)."
            return
        }
        if (current == null || session == null) {
            _userMessage.value = "Sign in to equip and share Comment Decorations with all users."
            return
        }
        if (current.commentDecorationId == cleanDec) return
        val chosenDec = com.example.model.BuiltInCommentDecoration.fromId(cleanDec)
        viewModelScope.launch {
            _isProfileSaving.value = true
            _profileError.value = null
            supabaseDb.equipCommentDecoration(session, cleanDec).onSuccess { (resolvedDec, serverXp) ->
                val nextXp = serverXp ?: effectiveXp
                _userProfile.value = current.copy(
                    commentDecorationId = resolvedDec,
                    xp = nextXp
                )
                syncOwnCommentDecorationAcrossCollections(current.id, resolvedDec)
                checkAndNotifyCustomizationUnlock(current.id, nextXp)
                refreshCommunityData()
                _userMessage.value = if (chosenDec != null) {
                    "Equipped ${chosenDec.displayName} comment decoration!"
                } else {
                    "Comment decoration removed."
                }
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Unable to update comment decoration.")
            }
            _isProfileSaving.value = false
        }
    }

    fun updatePrivacySettings(updated: PrivacySettings) {
        val session = _authSession.value ?: return
        viewModelScope.launch {
            val previous = _privacySettings.value
            _privacySettings.value = updated
            supabaseDb.savePrivacySettings(session, updated).onSuccess {
                refreshCommunityData()
                _userMessage.value = "Privacy settings updated."
            }.onFailure { err ->
                _privacySettings.value = previous
                _userMessage.value = ErrorSanitizer.sanitize(err, "Unable to save privacy settings.")
            }
        }
    }

    fun fetchInvitations() {
        val session = _authSession.value ?: return
        if (_userProfile.value?.isInviteCreator != true) return
        viewModelScope.launch {
            supabaseDb.fetchInvitations(session).onSuccess { _invitations.value = it }
        }
    }

    fun generateInvitation(maxUses: Int = 1, expiresInHours: Int = 168) {
        val session = _authSession.value ?: return
        viewModelScope.launch {
            supabaseDb.createInvitation(session, maxUses, expiresInHours).onSuccess { invite ->
                _invitations.value = listOf(invite) + _invitations.value
                _userMessage.value = "Generated invite code: ${invite.code}"
            }.onFailure { err ->
                _userMessage.value = ErrorSanitizer.sanitize(err, "Unable to create invitation.")
            }
        }
    }

    fun revokeInvitation(invitationId: String) {
        val session = _authSession.value ?: return
        viewModelScope.launch {
            supabaseDb.revokeInvitation(session, invitationId).onSuccess {
                _invitations.value = _invitations.value.map {
                    if (it.id == invitationId) it.copy(isActive = false) else it
                }
                _userMessage.value = "Invitation revoked."
            }
        }
    }

    // ------------------------------------------------------------------------
    // APP PREFERENCES & BACKUP
    // ------------------------------------------------------------------------

    fun setThemeMode(mode: ThemeModePreference) = viewModelScope.launch { preferencesRepo.setThemeMode(mode) }
    fun setAccentTheme(accent: String) = viewModelScope.launch { preferencesRepo.setAccentTheme(accent) }
    fun setWatchlistLayout(layout: WatchlistLayoutMode) = viewModelScope.launch { preferencesRepo.setWatchlistLayout(layout) }
    fun setNotificationsEnabled(enabled: Boolean) = viewModelScope.launch { preferencesRepo.setNotificationsEnabled(enabled) }
    fun setTitleLanguage(lang: String) = viewModelScope.launch { preferencesRepo.setTitleLanguage(lang) }
    fun setSafeModeEnabled(enabled: Boolean) = viewModelScope.launch {
        preferencesRepo.setSafeModeEnabled(enabled)
        performSearch(resetPage = true, safeModeOverride = enabled)
    }

    fun clearCatalogCache() {
        viewModelScope.launch {
            val count = repository.clearMetadataAndApiCache()
            _userMessage.value = "Cleared $count cached catalog entries. Your saved list is safe."
        }
    }

    fun exportBackupToUri(uri: Uri) {
        viewModelScope.launch {
            try {
                val json = repository.exportBackupJson()
                withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openOutputStream(uri)?.use { out ->
                        out.write(json.toByteArray(Charsets.UTF_8))
                    }
                }
                _userMessage.value = "Backup exported successfully."
            } catch (e: Exception) {
                _userMessage.value = "Export failed: ${ErrorSanitizer.sanitize(e, "Unable to write backup file.")}"
            }
        }
    }

    // ------------------------------------------------------------------------
    // ANIME DISCUSSION COMMENTS, @MENTIONS, REPLY THREADS & NOTIFICATIONS
    // ------------------------------------------------------------------------

    fun loadAnimeDiscussion(animeId: Int, reset: Boolean = true) {
        val session = _authSession.value ?: return
        val switchingAnime = activeDiscussionAnimeId != animeId
        if (reset) {
            activeDiscussionAnimeId = animeId
            if (switchingAnime) {
                _discussionComments.value = emptyList()
                _discussionTotalCount.value = 0
                _discussionHasMore.value = false
                _discussionErrorMessage.value = null
                _discussionSuccessMessage.value = null
            }
        }
        viewModelScope.launch {
            _isDiscussionLoading.value = true
            val offset = if (reset) 0 else _discussionComments.value.size
            supabaseDiscussion.fetchAnimeDiscussionPage(session, animeId, limit = 25, offset = offset)
                .onSuccess { page ->
                    if (activeDiscussionAnimeId == animeId) {
                        page.comments.forEach { c ->
                            if (c.userId.isNotBlank() && c.username.isNotBlank()) {
                                chatProfileCache[c.userId] = MentionableUser(
                                    id = c.userId,
                                    username = c.username,
                                    avatarKey = c.avatarKey,
                                    avatarUrl = c.avatarUrl,
                                    commentDecorationId = c.commentDecorationId
                                )
                            }
                        }
                        _discussionTotalCount.value = page.totalComments
                        _discussionHasMore.value = page.hasMore
                        _discussionComments.value = if (reset) {
                            page.comments
                        } else {
                            val existingIds = _discussionComments.value.map { it.id }.toSet()
                            (_discussionComments.value + page.comments.filterNot { it.id in existingIds })
                                .sortedByDescending { it.createdAt }
                        }
                    }
                    if (reset) {
                        markAnimeDiscussionSeen(animeId)
                    }
                }
                .onFailure { err ->
                    if (reset && activeDiscussionAnimeId == animeId) {
                        _discussionErrorMessage.value = err.message
                    }
                }
            _isDiscussionLoading.value = false
        }
    }

    fun startAnimeChatRealtime(animeId: Int) {
        val session = _authSession.value
        if (session == null || animeId <= 0 || !AppConfig.isSupabaseConfigured) {
            stopAnimeChatRealtime()
            return
        }
        if (activeRealtimeAnimeId == animeId && activeChatRealtimeSocket != null) return
        stopAnimeChatRealtime()
        activeDiscussionAnimeId = animeId
        activeRealtimeAnimeId = animeId
        AppVisibilityTracker.setActiveDiscussionAnime(animeId)
        activeChatRealtimeSocket = supabaseDiscussion.subscribeToAnimeChatRealtime(session, animeId) { ev ->
            viewModelScope.launch {
                if (activeDiscussionAnimeId != animeId) return@launch
                when (ev) {
                    is DiscussionRealtimeEvent.InsertComment -> {
                        val raw = ev.row
                        if (_discussionComments.value.any { it.id == raw.id }) return@launch
                        val selfProfile = _userProfile.value
                        val resolvedProfile = when {
                            raw.userId == session.userId && selfProfile != null -> MentionableUser(
                                id = selfProfile.id,
                                username = selfProfile.username,
                                avatarKey = selfProfile.avatarKey,
                                avatarUrl = selfProfile.avatarUrl,
                                commentDecorationId = selfProfile.commentDecorationId
                            )
                            chatProfileCache.containsKey(raw.userId) -> chatProfileCache[raw.userId]
                            else -> supabaseDiscussion.fetchUserProfileSnippet(session, raw.userId)?.also {
                                chatProfileCache[raw.userId] = it
                            }
                        }
                        if (activeDiscussionAnimeId != animeId) return@launch
                        if (_discussionComments.value.any { it.id == raw.id }) return@launch
                        val enriched = raw.copy(
                            username = resolvedProfile?.username ?: raw.username,
                            avatarKey = resolvedProfile?.avatarKey ?: raw.avatarKey,
                            avatarUrl = resolvedProfile?.avatarUrl ?: raw.avatarUrl,
                            commentDecorationId = resolvedProfile?.commentDecorationId ?: raw.commentDecorationId
                        )
                        _discussionComments.value = listOf(enriched) + _discussionComments.value
                        _discussionTotalCount.value = maxOf(_discussionComments.value.size, _discussionTotalCount.value + 1)
                    }
                    is DiscussionRealtimeEvent.UpdateMessage -> {
                        _discussionComments.value = _discussionComments.value.map { c ->
                            if (c.id == ev.id) {
                                c.copy(
                                    content = ev.content.ifBlank { c.content },
                                    updatedAt = ev.updatedAt.ifBlank { c.updatedAt },
                                    replyTo = ev.replyTo ?: c.replyTo
                                )
                            } else c
                        }
                    }
                    is DiscussionRealtimeEvent.DeleteMessage -> {
                        val before = _discussionComments.value.size
                        val next = _discussionComments.value.filterNot { it.id == ev.id }
                        if (next.size != before) {
                            _discussionComments.value = next
                            _discussionTotalCount.value = (before - 1).coerceAtLeast(0)
                        }
                    }
                }
            }
        }
    }

    fun stopAnimeChatRealtime() {
        runCatching { activeChatRealtimeSocket?.close(1000, "closed") }
        activeChatRealtimeSocket = null
        activeRealtimeAnimeId = null
        AppVisibilityTracker.setActiveDiscussionAnime(null)
    }

    fun refreshUnseenDiscussionAnime() {
        reconcileUnreadNotificationCount()
    }

    fun loadCommunityEmojis(forceRefresh: Boolean = false) {
        viewModelScope.launch {
            val cached = withContext(Dispatchers.IO) { communityEmojiCache.readCachedSync() }
            if (cached.isNotEmpty() && _communityEmojis.value.isEmpty()) {
                _communityEmojis.value = cached
                communityEmojiCache.preloadTopEmojis(cached, count = 8)
            }
            val emojis = communityEmojiCache.getEmojis(_authSession.value, forceRefresh = forceRefresh)
            if (emojis.isNotEmpty()) {
                _communityEmojis.value = emojis
                communityEmojiCache.preloadTopEmojis(emojis, count = 8)
            }
        }
    }

    fun recordCustomEmojiUsage(text: String) {
        val ids = CommunityEmojiCacheService.extractEmojiIds(text)
        if (ids.isEmpty()) return
        viewModelScope.launch {
            val updated = communityEmojiCache.recordUsage(_authSession.value, ids)
            if (updated.isNotEmpty()) {
                _communityEmojis.value = updated
            }
        }
    }

    fun markAnimeDiscussionSeen(animeId: Int) {
        val session = _authSession.value ?: return
        if (animeId <= 0) return
        val readAtIso = Instant.now().toString()
        val unreadIdsForAnime = _notifications.value
            .filter { it.animeId == animeId && !it.isRead }
            .map { it.id }
        val hadUnseen = _unseenDiscussionAnime.value.any { it.animeId == animeId }
        val mutGen = if (unreadIdsForAnime.isNotEmpty()) {
            notificationSyncReducer.markLocalReadMany(unreadIdsForAnime)
            notificationSyncReducer.currentGeneration()
        } else {
            notificationSyncReducer.beginLocalMutation()
        }
        if (unreadIdsForAnime.isNotEmpty()) {
            _notifications.value = _notifications.value.map {
                if (it.animeId == animeId && !it.isRead) it.copy(isRead = true, readAt = readAtIso) else it
            }
        }
        if (hadUnseen) {
            val remainingList = _unseenDiscussionAnime.value.filterNot { it.animeId == animeId }
            _unseenDiscussionAnime.value = remainingList
            val optimisticCount = if (unreadIdsForAnime.isNotEmpty()) {
                notificationSyncReducer.unreadCount
            } else {
                remainingList.sumOf { it.unseenCount }
            }
            _unreadNotificationCount.value = optimisticCount
        } else if (unreadIdsForAnime.isNotEmpty()) {
            _unreadNotificationCount.value = notificationSyncReducer.unreadCount
        }
        viewModelScope.launch {
            val activeSession = supabaseAuth.refreshSessionIfNeeded(session).getOrDefault(session)
            supabaseDiscussion.markAnimeNotificationsRead(activeSession, animeId, readAtIso)
                .onSuccess { remaining ->
                    if (notificationSyncReducer.confirmServerUnreadCount(remaining, mutGen)) {
                        _unreadNotificationCount.value = notificationSyncReducer.unreadCount
                        if (remaining == 0) {
                            _unseenDiscussionAnime.value = emptyList()
                            _notifications.value = _notifications.value.map {
                                if (!it.isRead) it.copy(isRead = true, readAt = it.readAt ?: readAtIso) else it
                            }
                        } else {
                            _unseenDiscussionAnime.value = _unseenDiscussionAnime.value.filterNot { it.animeId == animeId }
                        }
                    }
                    reconcileUnreadNotificationCount(activeSession)
                }
                .onFailure {
                    reconcileUnreadNotificationCount(activeSession)
                }
        }
    }

    fun loadMoreAnimeDiscussion(animeId: Int) {
        if (_isDiscussionLoading.value || !_discussionHasMore.value) return
        loadAnimeDiscussion(animeId, reset = false)
    }

    fun searchMentionUsers(query: String) {
        val session = _authSession.value ?: return
        val selfId = _userProfile.value?.id ?: session.userId
        val clean = query.trim().lowercase()

        // Instant local matches from community members & reviews on 1st character
        val localCandidates = buildList {
            _communityMembers.value.forEach { m ->
                if (m.userId != selfId && m.username.isNotBlank() && !m.username.contains("@")) {
                    add(MentionableUser(id = m.userId, username = m.username, avatarKey = m.avatarKey, avatarUrl = m.avatarUrl))
                }
            }
            _communityReviews.value.forEach { r ->
                if (r.userId != selfId && r.username.isNotBlank() && !r.username.contains("@")) {
                    add(MentionableUser(id = r.userId, username = r.username, avatarKey = r.avatarKey, avatarUrl = r.avatarUrl))
                }
            }
        }.distinctBy { it.id }
            .filter { u ->
                clean.isEmpty() || u.username.lowercase().startsWith(clean) || u.username.lowercase().contains(clean)
            }
            .sortedWith(
                compareBy<MentionableUser> { !(clean.isNotEmpty() && it.username.lowercase().startsWith(clean)) }
                    .thenBy { it.username.lowercase() }
            )
            .take(10)

        if (localCandidates.isNotEmpty()) {
            _mentionSuggestions.value = localCandidates
        }

        mentionSearchJob?.cancel()
        mentionSearchJob = viewModelScope.launch {
            delay(110)
            supabaseDiscussion.searchMentionableUsers(session, query, limit = 12)
                .onSuccess { remote ->
                    val merged = (remote + localCandidates)
                        .distinctBy { it.id }
                        .filter { it.id != selfId }
                        .sortedWith(
                            compareBy<MentionableUser> { !(clean.isNotEmpty() && it.username.lowercase().startsWith(clean)) }
                                .thenBy { it.username.lowercase() }
                        )
                        .take(12)
                    _mentionSuggestions.value = merged
                }
        }
    }

    fun clearMentionSuggestions() {
        mentionSearchJob?.cancel()
        _mentionSuggestions.value = emptyList()
    }

    fun postAnimeComment(
        animeId: Int,
        animeTitle: String,
        animeCover: String,
        content: String,
        taggedUserIds: List<String> = emptyList(),
        replyTo: FlatReplyTo? = null,
        onSuccess: () -> Unit = {}
    ) {
        if (_isDiscussionSubmitting.value) return
        val session = _authSession.value
        if (session == null) {
            _discussionErrorMessage.value = "Sign in to post a message."
            return
        }
        val check = DiscussionRules.validateContentMentions(content, explicitTagCount = taggedUserIds.size)
        if (!check.isValid) {
            _discussionErrorMessage.value = check.errorMessage ?: "Invalid message."
            return
        }
        viewModelScope.launch {
            _isDiscussionSubmitting.value = true
            _discussionErrorMessage.value = null
            _discussionSuccessMessage.value = null
            supabaseDiscussion.createAnimeComment(
                session = session,
                animeId = animeId,
                content = content,
                animeTitle = animeTitle,
                animeCover = animeCover,
                taggedUserIds = taggedUserIds,
                replyTo = replyTo
            )
                .onSuccess { (created, total) ->
                    val hydrated = if (created.replyTo == null && replyTo != null) created.copy(replyTo = replyTo) else created
                    _discussionComments.value = listOf(hydrated) + _discussionComments.value.filterNot { it.id == hydrated.id }
                    _discussionTotalCount.value = maxOf(_discussionComments.value.size, total)
                    _discussionSuccessMessage.value = if (replyTo != null) "Reply sent" else "Message sent"
                    recordCustomEmojiUsage(content)
                    onSuccess()
                }
                .onFailure { err ->
                    _discussionErrorMessage.value = err.message ?: "Unable to post message right now."
                }
            _isDiscussionSubmitting.value = false
        }
    }

    fun editAnimeComment(
        commentId: String,
        newContent: String,
        taggedUserIds: List<String> = emptyList(),
        onSuccess: () -> Unit = {}
    ) {
        if (_isDiscussionSubmitting.value) return
        val session = _authSession.value ?: return
        val check = DiscussionRules.validateContentMentions(newContent, explicitTagCount = taggedUserIds.size)
        if (!check.isValid) {
            _discussionErrorMessage.value = check.errorMessage ?: "Invalid message."
            return
        }
        val target = _discussionComments.value.firstOrNull { it.id == commentId }
        viewModelScope.launch {
            _isDiscussionSubmitting.value = true
            _discussionErrorMessage.value = null
            val res = if (target?.sourceType == "reply") {
                supabaseDiscussion.updateThreadReply(session, commentId, newContent, taggedUserIds)
            } else {
                supabaseDiscussion.updateAnimeComment(session, commentId, newContent, taggedUserIds)
            }
            res
                .onSuccess { (updatedText, updatedAt, mentions) ->
                    _discussionComments.value = _discussionComments.value.map { c ->
                        if (c.id == commentId) c.copy(content = updatedText, updatedAt = updatedAt, mentions = mentions) else c
                    }
                    _discussionSuccessMessage.value = "Message updated"
                    onSuccess()
                }
                .onFailure { err ->
                    _discussionErrorMessage.value = err.message ?: "Unable to update message."
                }
            _isDiscussionSubmitting.value = false
        }
    }

    fun deleteAnimeComment(commentId: String) {
        if (_isDiscussionSubmitting.value) return
        val session = _authSession.value ?: return
        val target = _discussionComments.value.firstOrNull { it.id == commentId }
        viewModelScope.launch {
            _isDiscussionSubmitting.value = true
            _discussionErrorMessage.value = null
            if (target?.sourceType == "reply") {
                supabaseDiscussion.deleteThreadReply(session, commentId)
                    .onSuccess {
                        _discussionComments.value = _discussionComments.value.filterNot { it.id == commentId }
                        _discussionTotalCount.value = (_discussionTotalCount.value - 1).coerceAtLeast(0)
                        _discussionSuccessMessage.value = "Message deleted"
                    }
                    .onFailure { err ->
                        _discussionErrorMessage.value = err.message ?: "Unable to delete message."
                    }
            } else {
                supabaseDiscussion.deleteAnimeComment(session, commentId)
                    .onSuccess { total ->
                        _discussionComments.value = _discussionComments.value.filterNot { it.id == commentId }
                        _discussionTotalCount.value = total
                        _discussionSuccessMessage.value = "Message deleted"
                    }
                    .onFailure { err ->
                        _discussionErrorMessage.value = err.message ?: "Unable to delete message."
                    }
            }
            _isDiscussionSubmitting.value = false
        }
    }

    fun startRealtimeNotificationPolling() {
        if (notificationPollJob?.isActive == true) return
        notificationPollJob = viewModelScope.launch {
            while (isActive) {
                delay(90_000L)
                val session = _authSession.value
                if (session != null && AppConfig.isSupabaseConfigured && AppVisibilityTracker.isAppVisible) {
                    ensureNotificationRealtimeConnected(session)
                    val elapsed = System.currentTimeMillis() - lastUnreadReconcileAtMs
                    if (notificationRealtimeSocket == null || elapsed >= 600_000L) {
                        reconcileUnreadNotificationCount(session)
                    }
                }
            }
        }
    }

    fun postThreadReply(
        commentId: String,
        targetUserId: String,
        content: String,
        taggedUserIds: List<String> = emptyList(),
        quotedReplyId: String? = null,
        quotedUsername: String? = null,
        quotedPreview: String? = null,
        onSuccess: (threadId: String) -> Unit = {}
    ) {
        if (_isDiscussionSubmitting.value) return
        val session = _authSession.value
        if (session == null) {
            _discussionErrorMessage.value = "Sign in to post a reply."
            return
        }
        val check = DiscussionRules.validateContentMentions(content, explicitTagCount = taggedUserIds.size)
        if (!check.isValid) {
            _discussionErrorMessage.value = check.errorMessage ?: "Invalid reply."
            return
        }
        viewModelScope.launch {
            _isDiscussionSubmitting.value = true
            _discussionErrorMessage.value = null
            _discussionSuccessMessage.value = null
            supabaseDiscussion.createThreadReply(
                session = session,
                commentId = commentId,
                targetUserId = targetUserId,
                content = content,
                taggedUserIds = taggedUserIds,
                quotedReplyId = quotedReplyId,
                quotedUsername = quotedUsername,
                quotedPreview = quotedPreview
            )
                .onSuccess { created ->
                    val mergedReply = created.reply.copy(
                        parentCommentId = created.reply.parentCommentId
                            ?: created.reply.quotedReplyId
                            ?: quotedReplyId
                            ?: commentId,
                        quotedCommentId = created.reply.quotedCommentId ?: commentId,
                        quotedReplyId = created.reply.quotedReplyId ?: quotedReplyId,
                        quotedUsername = created.reply.quotedUsername?.takeIf { it.isNotBlank() } ?: quotedUsername,
                        quotedPreview = created.reply.quotedPreview?.takeIf { it.isNotBlank() } ?: quotedPreview
                    )
                    _discussionComments.value = _discussionComments.value.map { comment ->
                        if (comment.id == commentId) {
                            DiscussionRules.mergeReplyIntoComment(comment, created.thread, mergedReply)
                        } else {
                            comment
                        }
                    }
                    _discussionSuccessMessage.value = "Reply sent"
                    recordCustomEmojiUsage(content)
                    onSuccess(created.thread.id)
                }
                .onFailure { err ->
                    _discussionErrorMessage.value = err.message ?: "Unable to post reply right now."
                }
            _isDiscussionSubmitting.value = false
        }
    }

    fun editThreadReply(
        commentId: String,
        threadId: String,
        replyId: String,
        newContent: String,
        taggedUserIds: List<String> = emptyList(),
        onSuccess: () -> Unit = {}
    ) {
        if (_isDiscussionSubmitting.value) return
        val session = _authSession.value ?: return
        val check = DiscussionRules.validateContentMentions(newContent, explicitTagCount = taggedUserIds.size)
        if (!check.isValid) {
            _discussionErrorMessage.value = check.errorMessage ?: "Invalid reply."
            return
        }
        viewModelScope.launch {
            _isDiscussionSubmitting.value = true
            _discussionErrorMessage.value = null
            supabaseDiscussion.updateThreadReply(session, replyId, newContent, taggedUserIds)
                .onSuccess { (updatedText, updatedAt, mentions) ->
                    _discussionComments.value = _discussionComments.value.map { comment ->
                        if (comment.id != commentId) comment
                        else comment.copy(
                            threads = comment.threads.map { thread ->
                                if (thread.id != threadId) thread
                                else thread.copy(
                                    replies = thread.replies.map { r ->
                                        if (r.id == replyId) r.copy(content = updatedText, updatedAt = updatedAt, mentions = mentions) else r
                                    }
                                )
                            }
                        )
                    }
                    _discussionSuccessMessage.value = "Reply updated successfully"
                    onSuccess()
                }
                .onFailure { err ->
                    _discussionErrorMessage.value = err.message ?: "Unable to update reply."
                }
            _isDiscussionSubmitting.value = false
        }
    }

    fun deleteThreadReply(commentId: String, threadId: String, replyId: String) {
        if (_isDiscussionSubmitting.value) return
        val session = _authSession.value ?: return
        viewModelScope.launch {
            _isDiscussionSubmitting.value = true
            _discussionErrorMessage.value = null
            supabaseDiscussion.deleteThreadReply(session, replyId)
                .onSuccess { (_, threadRemoved) ->
                    _discussionComments.value = _discussionComments.value.map { comment ->
                        if (comment.id != commentId) comment
                        else {
                            val nextThreads = comment.threads.mapNotNull { thread ->
                                if (thread.id != threadId) thread
                                else {
                                    val remaining = thread.replies.filterNot { it.id == replyId }
                                    if (threadRemoved || remaining.isEmpty()) null else thread.copy(replies = remaining)
                                }
                            }
                            comment.copy(threads = nextThreads)
                        }
                    }
                    _discussionSuccessMessage.value = "Reply deleted"
                }
                .onFailure { err ->
                    _discussionErrorMessage.value = err.message ?: "Unable to delete reply."
                }
            _isDiscussionSubmitting.value = false
        }
    }

    fun refreshNotifications(reset: Boolean = true) {
        val session = _authSession.value ?: return
        val startGen = notificationSyncReducer.currentGeneration()
        viewModelScope.launch {
            _isNotificationsLoading.value = true
            _notificationsError.value = null
            val activeSession = supabaseAuth.refreshSessionIfNeeded(session).getOrDefault(session)
            val offset = if (reset) 0 else _notifications.value.size
            supabaseDiscussion.fetchNotifications(activeSession, limit = 30, offset = offset)
                .onSuccess { page ->
                    _hasMoreNotifications.value = page.hasMore
                    val merged = if (reset) {
                        page.notifications
                    } else {
                        val existing = _notifications.value.map { it.id }.toSet()
                        _notifications.value + page.notifications.filterNot { it.id in existing }
                    }
                    _notifications.value = merged
                    if (notificationSyncReducer.applyFetchedPage(
                            items = page.notifications.map { it.id to it.isRead },
                            authoritativeUnreadCount = page.unreadCount,
                            fetchStartedGeneration = startGen
                        )
                    ) {
                        _unreadNotificationCount.value = notificationSyncReducer.unreadCount
                        if (notificationSyncReducer.unreadCount == 0) {
                            _unseenDiscussionAnime.value = emptyList()
                        }
                    }
                }
                .onFailure { err ->
                    _notificationsError.value = err.message
                }
            _isNotificationsLoading.value = false
        }
    }

    fun loadMoreNotifications() {
        if (_isNotificationsLoading.value || !_hasMoreNotifications.value) return
        refreshNotifications(reset = false)
    }

    fun markNotificationRead(notificationId: String) {
        val session = _authSession.value ?: return
        if (notificationId.isBlank()) return
        val readAtIso = Instant.now().toString()
        val target = _notifications.value.firstOrNull { it.id == notificationId }
        val nextCount = notificationSyncReducer.markLocalRead(notificationId)
        val mutGen = notificationSyncReducer.currentGeneration()

        val nextNotifications = _notifications.value.map {
            if (it.id == notificationId && !it.isRead) it.copy(isRead = true, readAt = readAtIso) else it
        }
        _notifications.value = nextNotifications
        _unreadNotificationCount.value = nextCount
        if (nextCount == 0) {
            _unseenDiscussionAnime.value = emptyList()
        } else if (target != null && nextNotifications.none { it.animeId == target.animeId && !it.isRead }) {
            _unseenDiscussionAnime.value = _unseenDiscussionAnime.value.filterNot { it.animeId == target.animeId }
        }

        viewModelScope.launch {
            val activeSession = supabaseAuth.refreshSessionIfNeeded(session).getOrDefault(session)
            supabaseDiscussion.markNotificationRead(activeSession, notificationId, readAtIso)
                .onSuccess { unread ->
                    if (notificationSyncReducer.confirmServerUnreadCount(unread, mutGen)) {
                        _unreadNotificationCount.value = notificationSyncReducer.unreadCount
                        if (unread == 0) {
                            _unseenDiscussionAnime.value = emptyList()
                            _notifications.value = _notifications.value.map {
                                if (!it.isRead) it.copy(isRead = true, readAt = it.readAt ?: readAtIso) else it
                            }
                        } else {
                            reconcileUnreadNotificationCount(activeSession)
                        }
                    }
                }
                .onFailure {
                    reconcileUnreadNotificationCount(activeSession)
                }
        }
    }

    fun markAllNotificationsRead() {
        val session = _authSession.value ?: return
        val readAtIso = Instant.now().toString()
        notificationSyncReducer.markAllLocalRead()
        val mutGen = notificationSyncReducer.currentGeneration()
        _notifications.value = _notifications.value.map {
            if (!it.isRead) it.copy(isRead = true, readAt = readAtIso) else it
        }
        _unseenDiscussionAnime.value = emptyList()
        _unreadNotificationCount.value = 0
        viewModelScope.launch {
            val activeSession = supabaseAuth.refreshSessionIfNeeded(session).getOrDefault(session)
            supabaseDiscussion.markAllNotificationsRead(activeSession, readAtIso)
                .onSuccess { unread ->
                    if (notificationSyncReducer.confirmServerUnreadCount(unread, mutGen)) {
                        _unreadNotificationCount.value = notificationSyncReducer.unreadCount
                        if (notificationSyncReducer.unreadCount == 0) {
                            _unseenDiscussionAnime.value = emptyList()
                        }
                    }
                }
                .onFailure {
                    reconcileUnreadNotificationCount(activeSession)
                }
        }
    }

    fun importBackupFromUri(uri: Uri) {
        viewModelScope.launch {
            try {
                val json = withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                } ?: throw IllegalStateException("Unable to read selected file.")
                val res = repository.importBackupJson(json)
                _userMessage.value = res.message
            } catch (e: Exception) {
                _userMessage.value = "Import failed: ${ErrorSanitizer.sanitize(e, "Unable to read backup file.")}"
            }
        }
    }

    // ------------------------------------------------------------------------
    // COMMUNITY — RANDOM ANIME OF THE DAY & TOP ANIME CATALOGUE
    // ------------------------------------------------------------------------

    private fun restoreCachedDailyRandomForTodayIst(): DailyAnimePick? {
        val todayIst = DailyAnimeFormatters.getCurrentIstDateString()
        val rawJson = dailyRandomPrefs.getString("daily_random_ist_v3_entrypoint", null) ?: return null
        return runCatching {
            val wrapper = org.json.JSONObject(rawJson)
            val cachedIstDate = wrapper.optString("istDate", "")
            val rowObj = wrapper.optJSONObject("row") ?: return@runCatching null
            if (cachedIstDate != todayIst) return@runCatching null
            val pick = supabaseDb.parseDailyAnimePickJson(rowObj)
            if (DailyAnimeFormatters.isPickEligibleForDate(pick, todayIst)) {
                _dailyRandomAnime.value = pick
                dailyRandomFetchedIstDate = todayIst
                pick
            } else {
                dailyRandomPrefs.edit().remove("daily_random_ist_v3_entrypoint").apply()
                null
            }
        }.getOrNull()
    }

    private fun persistDailyRandomForTodayIst(pick: DailyAnimePick, istDate: String) {
        if (!DailyAnimeFormatters.isPickEligibleForDate(pick, istDate)) return
        runCatching {
            val meta = org.json.JSONObject()
                .put("anilist_id", pick.anilistId)
                .put("title", org.json.JSONObject()
                    .put("english", pick.title)
                    .put("romaji", pick.secondaryTitle.ifBlank { pick.title })
                )
                .put("cover_image", pick.coverImage)
                .put("banner_image", pick.bannerImage ?: org.json.JSONObject.NULL)
                .put("average_score", pick.rating100 ?: 0)
                .put("episodes", pick.episodes ?: org.json.JSONObject.NULL)
                .put("start_date", pick.startDate ?: org.json.JSONObject.NULL)
                .put("end_date", pick.endDate ?: org.json.JSONObject.NULL)
                .put("status", pick.rawStatus ?: org.json.JSONObject.NULL)
                .put("format", pick.rawFormat ?: org.json.JSONObject.NULL)
                .put("season", pick.rawSeason ?: org.json.JSONObject.NULL)
                .put("season_year", pick.releaseYear ?: org.json.JSONObject.NULL)
                .put("genres", org.json.JSONArray(pick.genres))
                .put("tags", org.json.JSONArray(pick.tags))
                .put("is_entry_point", pick.isEntryPoint)
                .put("description", pick.description)
                .put("duration", pick.durationMinutes ?: org.json.JSONObject.NULL)
                .put("source", pick.rawSource ?: org.json.JSONObject.NULL)
                .put("country_of_origin", pick.countryOfOrigin ?: org.json.JSONObject.NULL)
                .put("studios", org.json.JSONArray(pick.studios))
                .put("trailer", org.json.JSONObject().put("id", pick.trailerId.orEmpty()).put("site", "youtube"))

            val rowObj = org.json.JSONObject()
                .put("id", pick.id)
                .put("selection_date", istDate)
                .put("anilist_id", pick.anilistId)
                .put("title", pick.title)
                .put("rating", pick.rating100 ?: 0)
                .put("cover_image", pick.coverImage)
                .put("banner_image", pick.bannerImage ?: org.json.JSONObject.NULL)
                .put("trailer_id", pick.trailerId.orEmpty())
                .put("anime_metadata", meta)

            val wrapper = org.json.JSONObject()
                .put("istDate", istDate)
                .put("row", rowObj)
            dailyRandomPrefs.edit()
                .remove("daily_random_ist_v2")
                .putString("daily_random_ist_v3_entrypoint", wrapper.toString())
                .apply()
        }
    }

    private fun startDailyRandomIstMidnightWatcher() {
        dailyRandomMidnightWatcherJob?.cancel()
        dailyRandomMidnightWatcherJob = viewModelScope.launch {
            while (isActive) {
                val delayMs = DailyAnimeFormatters.millisUntilNextIstMidnight() + 350L
                kotlinx.coroutines.delay(delayMs)
                val newIstDate = DailyAnimeFormatters.getCurrentIstDateString()
                if (dailyRandomFetchedIstDate != newIstDate ||
                    !DailyAnimeFormatters.isPickEligibleForDate(_dailyRandomAnime.value, newIstDate)
                ) {
                    _dailyRandomAnime.value = null
                    dailyRandomFetchedIstDate = null
                    loadDailyRandomAnime(forceRefresh = false)
                }
            }
        }
    }

    private var lastDailyRandomSilentSyncMs: Long = 0L

    private fun reconcileDailyRandomInBackground() {
        val now = System.currentTimeMillis()
        if (dailyRandomLoadJob?.isActive == true || now - lastDailyRandomSilentSyncMs < 5_000L) {
            return
        }
        lastDailyRandomSilentSyncMs = now
        dailyRandomLoadJob = viewModelScope.launch {
            val session = _authSession.value?.let {
                supabaseAuth.refreshSessionIfNeeded(it).getOrDefault(it)
            }
            supabaseDb.fetchDailyRandomAnime(session)
                .onSuccess { pick ->
                    val activeIstDate = DailyAnimeFormatters.getCurrentIstDateString()
                    val candidate = when {
                        DailyAnimeFormatters.isPickEligibleForDate(pick, activeIstDate) -> pick
                        DailyAnimeFormatters.isPickEligibleForDate(pick) -> pick?.copy(selectionDate = activeIstDate)
                        else -> null
                    }
                    if (candidate != null) {
                        val current = _dailyRandomAnime.value
                        if (current == null ||
                            current.anilistId != candidate.anilistId ||
                            current.selectionDate != candidate.selectionDate
                        ) {
                            _dailyRandomAnime.value = candidate
                        }
                        dailyRandomFetchedIstDate = activeIstDate
                        _dailyRandomError.value = null
                        persistDailyRandomForTodayIst(candidate, activeIstDate)
                    }
                }
        }
    }

    fun loadDailyRandomAnime(forceRefresh: Boolean = false) {
        val todayIst = DailyAnimeFormatters.getCurrentIstDateString()
        val currentPick = _dailyRandomAnime.value

        // If the IST date has rolled over or current in-memory pick is invalid, clear it immediately
        if (currentPick != null && !DailyAnimeFormatters.isPickEligibleForDate(currentPick, todayIst)) {
            _dailyRandomAnime.value = null
            dailyRandomFetchedIstDate = null
        }

        // If we already have a valid pick in memory for today's IST date, keep it visible and silently check Supabase for any SQL update
        if (_dailyRandomAnime.value != null &&
            dailyRandomFetchedIstDate == todayIst &&
            DailyAnimeFormatters.isPickEligibleForDate(_dailyRandomAnime.value, todayIst) &&
            _dailyRandomError.value == null
        ) {
            reconcileDailyRandomInBackground()
            return
        }

        // Restore persistent local cache for today's IST date immediately, then silently verify with Supabase in the background
        if (!forceRefresh || _dailyRandomAnime.value == null) {
            val restored = restoreCachedDailyRandomForTodayIst()
            if (restored != null && DailyAnimeFormatters.isPickEligibleForDate(restored, todayIst)) {
                _dailyRandomError.value = null
                _isDailyRandomLoading.value = false
                reconcileDailyRandomInBackground()
                return
            }
        }

        // Prevent multiple simultaneous requests from generating conflicting recommendations
        if (dailyRandomLoadJob?.isActive == true) {
            return
        }

        dailyRandomLoadJob = viewModelScope.launch {
            _isDailyRandomLoading.value = true
            _dailyRandomError.value = null

            val session = _authSession.value?.let {
                supabaseAuth.refreshSessionIfNeeded(it).getOrDefault(it)
            }
            supabaseDb.fetchDailyRandomAnime(session)
                .onSuccess { pick ->
                    val activeIstDate = DailyAnimeFormatters.getCurrentIstDateString()
                    lastDailyRandomSilentSyncMs = System.currentTimeMillis()
                    if (DailyAnimeFormatters.isPickEligibleForDate(pick, activeIstDate) && pick != null) {
                        _dailyRandomAnime.value = pick
                        dailyRandomFetchedIstDate = activeIstDate
                        _dailyRandomError.value = null
                        persistDailyRandomForTodayIst(pick, activeIstDate)
                    } else if (DailyAnimeFormatters.isPickEligibleForDate(pick) && pick != null) {
                        val normalizedForToday = pick.copy(selectionDate = activeIstDate)
                        _dailyRandomAnime.value = normalizedForToday
                        dailyRandomFetchedIstDate = activeIstDate
                        _dailyRandomError.value = null
                        persistDailyRandomForTodayIst(normalizedForToday, activeIstDate)
                    } else {
                        _dailyRandomError.value = "Unable to load today's featured anime."
                    }
                }
                .onFailure { err ->
                    _dailyRandomError.value = err.message ?: "Unable to load today's featured anime."
                }
            _isDailyRandomLoading.value = false
        }
    }

    fun setRandomSectionCategory(category: RandomSectionCategory) {
        if (_randomSectionCategory.value == category) return
        _randomSectionCategory.value = category
        if (category == RandomSectionCategory.MY_SHUFFLE && _myShuffleAnime.value == null && _isMyShuffleLoading.value.not()) {
            shuffleMyAnime()
        }
    }

    fun shuffleMyAnime() {
        if (myShuffleJob?.isActive == true) return
        val currentId = _myShuffleAnime.value?.anilistId
        myShuffleJob = viewModelScope.launch {
            _isMyShuffleLoading.value = true
            _myShuffleError.value = null
            myShuffleService.nextRandomAnime(currentAnilistId = currentId)
                .onSuccess { item ->
                    _myShuffleAnime.value = item
                    _myShuffleSequence.value = _myShuffleSequence.value + 1
                    _myShuffleError.value = null
                }
                .onFailure { err ->
                    _myShuffleError.value = err.message ?: "Unable to shuffle anime right now. Please try again."
                }
            _isMyShuffleLoading.value = false
        }
    }

    fun setTopAnimeSource(source: TopAnimeSource) {
        if (_topAnimeSource.value == source && _topAnimeItems.value.isNotEmpty()) return
        _topAnimeSource.value = source
        loadTopAnime(forceRefresh = false)
    }

    fun setTopAnimeLimit(limit: Int) {
        val safeLimit = if (limit in listOf(10, 25, 50, 100)) limit else 10
        if (_topAnimeLimit.value == safeLimit && _topAnimeItems.value.isNotEmpty()) return
        _topAnimeLimit.value = safeLimit
        loadTopAnime(forceRefresh = false)
    }

    fun setTopAnimeTimeframe(timeframe: TopAnimeTimeframe) {
        if (_topAnimeTimeframe.value == timeframe && _topAnimeItems.value.isNotEmpty()) return
        _topAnimeTimeframe.value = timeframe
        loadTopAnime(forceRefresh = false)
    }

    fun loadTopAnime(forceRefresh: Boolean = false) {
        val source = _topAnimeSource.value
        val limit = _topAnimeLimit.value
        val timeframe = _topAnimeTimeframe.value
        val reqSeq = ++topAnimeRequestSeq

        if (source == TopAnimeSource.COMMUNITY) {
            _isTopAnimeLoading.value = false
            _topAnimeError.value = null
            _topAnimeItems.value = computeCommunityTopAnime(timeframe, limit)
            return
        }

        viewModelScope.launch {
            _isTopAnimeLoading.value = true
            _topAnimeError.value = null
            metadataProvider.fetchTopAnimeRankings(
                timeframe = timeframe,
                limit = limit,
                forceRefresh = forceRefresh
            ).onSuccess { items ->
                if (reqSeq == topAnimeRequestSeq) {
                    _topAnimeItems.value = items
                    _topAnimeError.value = null
                }
            }.onFailure { err ->
                if (reqSeq == topAnimeRequestSeq) {
                    _topAnimeError.value = err.message ?: "Could not load rankings right now. Please try again."
                }
            }
            if (reqSeq == topAnimeRequestSeq) {
                _isTopAnimeLoading.value = false
            }
        }
    }

    private fun computeCommunityTopAnime(timeframe: TopAnimeTimeframe, limit: Int): List<TopAnimeRankedItem> {
        val cutoffMillis = when (timeframe) {
            TopAnimeTimeframe.WEEKLY -> System.currentTimeMillis() - 7L * 86_400_000L
            TopAnimeTimeframe.MONTHLY -> System.currentTimeMillis() - 30L * 86_400_000L
            TopAnimeTimeframe.SEASONAL -> System.currentTimeMillis() - 90L * 86_400_000L
            TopAnimeTimeframe.YEARLY -> System.currentTimeMillis() - 365L * 86_400_000L
            TopAnimeTimeframe.ALL_TIME -> 0L
        }

        data class Bucket(
            val animeId: Int,
            val title: String,
            val coverImage: String,
            val episodes: Int?,
            val genres: List<String>,
            var ratingSum10: Double = 0.0,
            var count: Int = 0
        )

        val buckets = LinkedHashMap<Int, Bucket>()
        for (rev in _communityReviews.value) {
            val rating10 = rev.rating ?: continue
            if (rating10 <= 0.0) continue
            if (cutoffMillis > 0L) {
                val ts = runCatching {
                    Instant.parse(rev.updatedAt).toEpochMilli()
                }.getOrElse {
                    runCatching { java.time.OffsetDateTime.parse(rev.updatedAt).toInstant().toEpochMilli() }.getOrDefault(0L)
                }
                if (ts < cutoffMillis) continue
            }
            val b = buckets.getOrPut(rev.animeId) {
                Bucket(
                    animeId = rev.animeId,
                    title = rev.animeTitle.ifBlank { "Anime #${rev.animeId}" },
                    coverImage = rev.animeCoverImage,
                    episodes = rev.totalEpisodes,
                    genres = rev.genres.take(3)
                )
            }
            b.ratingSum10 += rating10
            b.count += 1
        }

        return buckets.values
            .sortedWith(
                compareByDescending<Bucket> { it.ratingSum10 / it.count.coerceAtLeast(1) }
                    .thenByDescending { it.count }
            )
            .take(limit)
            .map { b ->
                val avgStars = (b.ratingSum10 / b.count.coerceAtLeast(1)) / 2.0
                TopAnimeRankedItem(
                    animeId = b.animeId,
                    title = b.title,
                    coverImage = b.coverImage,
                    scoreDisplay = "%.1f".format(java.util.Locale.US, avgStars),
                    voteCount = b.count,
                    formatLabel = "",
                    releaseYear = null,
                    episodes = b.episodes,
                    genres = b.genres
                )
            }
    }

    // ------------------------------------------------------------------------
    // YUKI AI CHARACTER & PERSONAL ASSISTANT
    // ------------------------------------------------------------------------
    fun onYukiExpressionLoadFailed(failedUrl: String?) {
        yukiService.markExpressionUrlBroken(failedUrl)
    }

    fun ensureYukiInitialized(forceRefresh: Boolean = false) {
        viewModelScope.launch {
            val session = _authSession.value
            val exprs = yukiService.loadExpressions(session, forceRefresh = forceRefresh)
            if (exprs.isNotEmpty()) {
                _yukiExpressions.value = exprs
                _yukiExpressionCount.value = exprs.size
                _yukiSleepyExpressionUrl.value = yukiService.resolveExpressionUrl(null, YukiEmotionCategory.SLEEPY, exprs)
                if (_yukiCurrentExpressionUrl.value.isNullOrBlank()) {
                    val resolved = yukiService.resolveExpressionUrl(_yukiCurrentExpressionId.value, _yukiCurrentEmotion.value, exprs)
                    _yukiCurrentExpressionUrl.value = resolved
                }
                val updatedMsgs = _yukiMessages.value.map { msg ->
                    if (!msg.isUser && msg.expressionUrl.isNullOrBlank()) {
                        msg.copy(expressionUrl = yukiService.resolveExpressionUrl(msg.expressionId, msg.emotion, exprs))
                    } else msg
                }
                if (updatedMsgs != _yukiMessages.value) {
                    _yukiMessages.value = updatedMsgs
                    yukiService.persistMessages(updatedMsgs)
                }
            }
            if (session == null) {
                if (hasInitializedYukiForUserId != null) {
                    resetYukiUserSessionState()
                }
            } else if (forceRefresh || hasInitializedYukiForUserId != session.userId) {
                if (hasInitializedYukiForUserId != null && hasInitializedYukiForUserId != session.userId) {
                    resetYukiUserSessionState()
                }
                hasInitializedYukiForUserId = session.userId
                yukiService.fetchUserState(session).onSuccess { state ->
                    _yukiMemory.value = state.memory
                    _yukiSettings.value = state.settings
                    _yukiCurrentEmotion.value = state.emotionalState
                    state.lastExpressionId?.let { lastId ->
                        _yukiCurrentExpressionId.value = lastId
                        _yukiCurrentExpressionUrl.value = yukiService.resolveExpressionUrl(lastId, state.emotionalState, _yukiExpressions.value)
                    }

                    val curMsgs = _yukiMessages.value
                    val isOnlyInitialWelcome = curMsgs.size == 1 && curMsgs.first().id == "yuki_welcome"
                    if (isOnlyInitialWelcome && state.recentContext.isNotEmpty()) {
                        // Hydrate ongoing cloud conversation so reopening on a fresh install continues seamlessly
                        val hydrated = state.recentContext.mapIndexed { idx, turn ->
                            val isUser = turn.role != "model"
                            val emo = if (isUser) YukiEmotionCategory.NEUTRAL else if (idx == state.recentContext.lastIndex) state.emotionalState else YukiEmotionCategory.TSUNDERE
                            val exprId = if (isUser) "neutral" else if (idx == state.recentContext.lastIndex) (state.lastExpressionId ?: emo.key) else emo.key
                            YukiChatMessage(
                                id = "yuki_ctx_${idx}_${turn.text.hashCode()}",
                                isUser = isUser,
                                text = turn.text,
                                expressionId = exprId,
                                expressionUrl = if (isUser) null else yukiService.resolveExpressionUrl(exprId, emo, _yukiExpressions.value),
                                emotion = emo
                            )
                        }
                        _yukiMessages.value = hydrated.takeLast(40)
                        yukiService.persistMessages(_yukiMessages.value)
                    } else if (state.settings.preferredLanguage.isNotBlank() && isOnlyInitialWelcome && curMsgs.first().showLanguagePicker) {
                        val next = listOf(
                            YukiChatMessage(
                                id = "yuki_welcome",
                                isUser = false,
                                text = com.example.model.YukiLanguageHelper.welcomeMessage(state.settings.preferredLanguage),
                                expressionId = "tsundere",
                                expressionUrl = yukiService.resolveExpressionUrl(null, YukiEmotionCategory.TSUNDERE, _yukiExpressions.value),
                                emotion = YukiEmotionCategory.TSUNDERE,
                                showLanguagePicker = false
                            )
                        )
                        _yukiMessages.value = next
                        yukiService.persistMessages(next)
                    }
                }
                if (!hasCheckedYukiProactiveThisSession && _yukiSettings.value.enabled && _yukiSettings.value.proactiveEnabled) {
                    hasCheckedYukiProactiveThisSession = true
                    triggerYukiProactiveCheck()
                }
            }
        }
    }

    fun triggerYukiProactiveCheck() {
        viewModelScope.launch {
            val session = _authSession.value ?: return@launch
            val sets = _yukiSettings.value
            if (!sets.enabled || !sets.proactiveEnabled) return@launch
            val res = yukiService.checkProactiveTrigger(
                session = session,
                sendNotification = sets.notificationsEnabled,
                preferredLanguage = sets.preferredLanguage.ifBlank { "en" }
            )
            if (res.ok && !res.skipped && res.message.isNotBlank()) {
                val url = res.expressionUrl ?: yukiService.resolveExpressionUrl(res.expressionId, res.emotion, _yukiExpressions.value)
                _yukiCurrentEmotion.value = res.emotion
                _yukiCurrentExpressionId.value = res.expressionId
                _yukiCurrentExpressionUrl.value = url
                _yukiProactiveBanner.value = YukiProactiveBanner(
                    message = com.example.service.YukiConversationEngine.stripEmojiTokensForPrompt(res.message),
                    expressionId = res.expressionId,
                    expressionUrl = url,
                    emotion = res.emotion,
                    reason = res.proactiveReason
                )
                val next = (_yukiMessages.value + YukiChatMessage(
                    id = "yuki_proactive_${System.currentTimeMillis()}",
                    isUser = false,
                    text = res.message,
                    expressionId = res.expressionId,
                    expressionUrl = url,
                    showExpression = res.showExpression && !url.isNullOrBlank(),
                    inlineEmojis = res.inlineEmojis,
                    emotion = res.emotion,
                    animeCards = res.animeCards,
                    isProactive = true
                )).takeLast(40)
                _yukiMessages.value = next
                yukiService.persistMessages(next)
            }
        }
    }

    fun dismissYukiProactiveBanner() {
        _yukiProactiveBanner.value = null
    }

    fun selectYukiLanguage(languageCode: String, fromChat: Boolean = true, echoUserPill: Boolean = true) {
        val norm = com.example.model.YukiLanguageHelper.normalizeLanguage(languageCode)
        if (norm.isBlank()) return
        val nextSettings = _yukiSettings.value.copy(preferredLanguage = norm)
        updateYukiSettings(nextSettings)

        val confirmText = com.example.model.YukiLanguageHelper.languageConfirmedReply(norm)
        val (exprId, exprUrl) = yukiService.pickExpressionForConversation(
            userMessage = norm,
            replyText = confirmText,
            emotion = YukiEmotionCategory.HAPPY
        )
        _yukiCurrentEmotion.value = YukiEmotionCategory.HAPPY
        _yukiCurrentExpressionId.value = exprId
        _yukiCurrentExpressionUrl.value = exprUrl

        if (fromChat) {
            val cleanedHistory = _yukiMessages.value.map { it.copy(showLanguagePicker = false) }
            val additions = buildList {
                if (echoUserPill) {
                    add(
                        YukiChatMessage(
                            id = "u_lang_${System.currentTimeMillis()}",
                            isUser = true,
                            text = com.example.model.YukiLanguageHelper.displayLabel(norm)
                        )
                    )
                }
                val confirmResolvedText = if (!exprUrl.isNullOrBlank()) "$confirmText [[emoji:$exprId]]" else confirmText
                val confirmInlineMap = if (!exprUrl.isNullOrBlank()) mapOf(exprId to exprUrl) else emptyMap()
                add(
                    YukiChatMessage(
                        id = "y_lang_${System.currentTimeMillis() + 1}",
                        isUser = false,
                        text = confirmResolvedText,
                        expressionId = exprId,
                        expressionUrl = exprUrl,
                        showExpression = false,
                        inlineEmojis = confirmInlineMap,
                        emotion = YukiEmotionCategory.HAPPY,
                        showLanguagePicker = false
                    )
                )
            }
            val next = (cleanedHistory + additions).takeLast(40)
            _yukiMessages.value = next
            yukiService.persistMessages(next)
        } else {
            val cur = _yukiMessages.value
            if (cur.size == 1 && cur.first().id == "yuki_welcome") {
                val next = listOf(
                    YukiChatMessage(
                        id = "yuki_welcome",
                        isUser = false,
                        text = com.example.model.YukiLanguageHelper.welcomeMessage(norm),
                        expressionId = exprId,
                        expressionUrl = exprUrl,
                        emotion = YukiEmotionCategory.TSUNDERE,
                        showLanguagePicker = false
                    )
                )
                _yukiMessages.value = next
                yukiService.persistMessages(next)
            }
        }
    }

    fun retryYukiQuery(query: String) {
        val clean = query.trim()
        if (clean.isEmpty() || _isYukiSending.value) return
        lastSentYukiText = ""
        lastSentYukiAtMs = 0L
        sendYukiMessage(clean)
    }

    private var isYukiBulkRunning = false

    fun sendYukiMessage(rawText: String) {
        val clean = rawText.trim()
        if (clean.isEmpty() || _isYukiSending.value) return
        if (!_yukiSettings.value.enabled) return

        val nowMs = System.currentTimeMillis()
        if (clean.equals(lastSentYukiText, ignoreCase = true) && (nowMs - lastSentYukiAtMs) < 1200L) return
        lastSentYukiText = clean
        lastSentYukiAtMs = nowMs

        val currentLang = com.example.model.YukiLanguageHelper.normalizeLanguage(_yukiSettings.value.preferredLanguage)
        val intent = com.example.model.YukiLanguageHelper.parseLanguageIntent(
            rawMessage = clean,
            awaitingInitialChoice = currentLang.isBlank()
        )

        val priorHistory = _yukiMessages.value.map { it.copy(showLanguagePicker = false) }
        val userMsg = YukiChatMessage(
            id = "u_${System.currentTimeMillis()}",
            isUser = true,
            text = clean
        )
        val afterUser = (priorHistory + userMsg).takeLast(40)
        _yukiMessages.value = afterUser
        yukiService.persistMessages(afterUser)

        when (intent) {
            is com.example.model.YukiLanguageIntent.SetLanguage -> {
                selectYukiLanguage(intent.languageCode, fromChat = true, echoUserPill = false)
                return
            }
            com.example.model.YukiLanguageIntent.AskToChange -> {
                val askText = com.example.model.YukiLanguageHelper.askChangeLanguageMessage(currentLang)
                val (exprId, exprUrl) = yukiService.pickExpressionForConversation(clean, askText, YukiEmotionCategory.CONFUSED)
                _yukiCurrentEmotion.value = YukiEmotionCategory.CONFUSED
                _yukiCurrentExpressionId.value = exprId
                _yukiCurrentExpressionUrl.value = exprUrl
                val next = (_yukiMessages.value + YukiChatMessage(
                    id = "y_lang_ask_${System.currentTimeMillis()}",
                    isUser = false,
                    text = askText,
                    expressionId = exprId,
                    expressionUrl = exprUrl,
                    emotion = YukiEmotionCategory.CONFUSED,
                    showLanguagePicker = true
                )).takeLast(40)
                _yukiMessages.value = next
                yukiService.persistMessages(next)
                return
            }
            com.example.model.YukiLanguageIntent.None -> Unit
        }

        val effectiveLang = if (currentLang.isBlank()) {
            val detected = com.example.model.YukiLanguageHelper.detectLanguageFromText(clean)
            updateYukiSettings(_yukiSettings.value.copy(preferredLanguage = detected))
            detected
        } else {
            currentLang
        }

        val bulkList = com.example.service.YukiBulkAnimeImporter.parseBulkListRequest(clean)
        if (bulkList != null) {
            runYukiBulkImportFlow(
                explicitItems = bulkList.items,
                discoverSpec = null,
                defaultStatus = bulkList.defaultStatus,
                inputDuplicateCount = bulkList.inputDuplicateCount
            )
            return
        }

        val bulkDiscover = com.example.service.YukiBulkAnimeImporter.parseBulkDiscoverRequest(clean)
        if (bulkDiscover != null) {
            runYukiBulkImportFlow(
                explicitItems = null,
                discoverSpec = bulkDiscover,
                defaultStatus = bulkDiscover.defaultStatus,
                inputDuplicateCount = 0
            )
            return
        }

        val bulkEdit = com.example.service.YukiBulkEditor.parseBulkEditRequest(clean)
        if (bulkEdit != null) {
            runYukiBulkEditFlow(bulkEdit, isConfirmed = clean.contains("confirm", ignoreCase = true))
            return
        }

        val requestToken = yukiRequestSeq.incrementAndGet()
        val isOnline = yukiService.isNetworkConnected()
        _isYukiSending.value = isOnline

        viewModelScope.launch {
            try {
                val session = _authSession.value
                val res = yukiService.sendMessage(
                    session = session,
                    message = clean,
                    conversationHistory = priorHistory,
                    userLibrary = watchlist.value,
                    communityReviews = _communityReviews.value,
                    intensity = _yukiSettings.value.personalityIntensity,
                    preferredLanguage = effectiveLang
                )
                // Ignore stale/out-of-order responses if memory was cleared or a newer request superseded this one
                if (yukiRequestSeq.get() != requestToken) return@launch

                val isOfflineMsg = res.isLimitedOffline || res.connectionIssue == YukiConnectionIssue.OFFLINE

                _yukiConnectionIssue.value = if (isOfflineMsg) {
                    YukiConnectionIssue.OFFLINE
                } else {
                    YukiConnectionIssue.NONE
                }

                val resolvedUrl = res.expressionUrl
                    ?: yukiService.resolveExpressionUrl(res.expressionId, res.emotion, _yukiExpressions.value)

                _yukiCurrentEmotion.value = res.emotion
                _yukiCurrentExpressionId.value = res.expressionId
                _yukiCurrentExpressionUrl.value = resolvedUrl

                val replyText = res.message.ifBlank {
                    "Wait, I zoned out for a second—mind saying that again?"
                }
                val botMsg = YukiChatMessage(
                    id = "y_${System.currentTimeMillis()}",
                    isUser = false,
                    text = replyText,
                    expressionId = res.expressionId,
                    expressionUrl = resolvedUrl,
                    showExpression = !isOfflineMsg && res.showExpression && !resolvedUrl.isNullOrBlank(),
                    inlineEmojis = if (isOfflineMsg) emptyMap() else res.inlineEmojis,
                    emotion = res.emotion,
                    spoilerWarning = res.spoilerWarning,
                    animeCards = res.animeCards,
                    proposedAction = res.proposedAction,
                    isLimitedOffline = isOfflineMsg,
                    isError = false,
                    errorCode = null,
                    retryQuery = null
                )
                val next = (_yukiMessages.value + botMsg).takeLast(40)
                _yukiMessages.value = next
                yukiService.persistMessages(next)

                if (res.clientActions.isNotEmpty() || res.refreshScopes.isNotEmpty()) {
                    handleYukiBackendActions(res.clientActions, res.refreshScopes)
                }

                if (res.memoryUpdated && session != null) {
                    yukiService.fetchUserState(session).onSuccess { state ->
                        _yukiMemory.value = state.memory
                    }
                }
            } finally {
                if (yukiRequestSeq.get() == requestToken) {
                    _isYukiSending.value = false
                }
            }
        }
    }

    private fun runYukiBulkImportFlow(
        explicitItems: List<com.example.service.YukiBulkRequestItem>?,
        discoverSpec: com.example.service.YukiBulkDiscoverSpec?,
        defaultStatus: String,
        inputDuplicateCount: Int
    ) {
        if (isYukiBulkRunning) {
            val busyMsg = YukiChatMessage(
                id = "y_bulk_busy_${System.currentTimeMillis()}",
                isUser = false,
                text = "H-Hold on! I'm still finishing the current bulk import—wait for it to finish before starting another one!",
                emotion = YukiEmotionCategory.ANNOYED
            )
            val next = (_yukiMessages.value + busyMsg).takeLast(40)
            _yukiMessages.value = next
            yukiService.persistMessages(next)
            return
        }

        val session = _authSession.value
        if (session == null || !com.example.config.AppConfig.isSupabaseConfigured) {
            val errMsg = YukiChatMessage(
                id = "y_bulk_auth_${System.currentTimeMillis()}",
                isUser = false,
                text = "H-Hey! Sign in first before asking me to bulk add anime to your cloud library!",
                emotion = YukiEmotionCategory.ANNOYED,
                isError = true
            )
            val next = (_yukiMessages.value + errMsg).takeLast(40)
            _yukiMessages.value = next
            yukiService.persistMessages(next)
            return
        }

        if (!yukiService.isNetworkConnected()) {
            val offMsg = YukiChatMessage(
                id = "y_bulk_off_${System.currentTimeMillis()}",
                isUser = false,
                text = "You're offline right now! Connect to the internet so I can actually save and verify those anime in Supabase.",
                emotion = YukiEmotionCategory.WORRIED,
                isLimitedOffline = true
            )
            val next = (_yukiMessages.value + offMsg).takeLast(40)
            _yukiMessages.value = next
            yukiService.persistMessages(next)
            return
        }

        val msgId = "y_bulk_${System.currentTimeMillis()}"
        fun updateBulkBubble(text: String, emotion: YukiEmotionCategory, persist: Boolean = false) {
            val cur = _yukiMessages.value
            val existingIdx = cur.indexOfFirst { it.id == msgId }
            val resolvedUrl = yukiService.resolveExpressionUrl(null, emotion, _yukiExpressions.value)
            val msg = YukiChatMessage(
                id = msgId,
                isUser = false,
                text = text,
                expressionId = emotion.key,
                expressionUrl = resolvedUrl,
                showExpression = false,
                emotion = emotion
            )
            val next = if (existingIdx >= 0) {
                cur.toMutableList().apply { set(existingIdx, msg) }
            } else {
                (cur + msg).takeLast(40)
            }
            _yukiMessages.value = next
            if (persist) yukiService.persistMessages(next)
        }

        isYukiBulkRunning = true
        _isYukiSending.value = true
        viewModelScope.launch {
            try {
                val existingIds = watchlist.value.map { it.id }.toSet()
                val items: List<com.example.service.YukiBulkRequestItem>
                val mediaCache: Map<Int, com.example.service.YukiBulkMedia>

                if (discoverSpec != null) {
                    val capNote = if (discoverSpec.cappedFrom > discoverSpec.count) {
                        " (capped from ${discoverSpec.cappedFrom} to ${discoverSpec.count} per import)"
                    } else ""
                    updateBulkBubble(
                        "H-Hold on! Fetching ${discoverSpec.count} ${discoverSpec.label}$capNote from AniList before adding them in verified batches...",
                        YukiEmotionCategory.THINKING
                    )
                    val fetched = com.example.service.YukiBulkAnimeImporter.fetchFromAniList(
                        spec = discoverSpec,
                        existingIds = existingIds,
                        onProgress = { got, target ->
                            updateBulkBubble(
                                "Fetching ${discoverSpec.label} from AniList: $got/$target...",
                                YukiEmotionCategory.THINKING
                            )
                        }
                    )
                    items = fetched.first
                    mediaCache = fetched.second
                    if (items.isEmpty()) {
                        updateBulkBubble(
                            "I couldn't find any new ${discoverSpec.label} to add (they may already be in your library, or AniList didn't return results). Try another genre, year, or status!",
                            YukiEmotionCategory.THINKING,
                            persist = true
                        )
                        return@launch
                    }
                } else {
                    items = explicitItems.orEmpty()
                    mediaCache = emptyMap()
                }

                updateBulkBubble(
                    "Adding anime: 0/${items.size} (batches of ${com.example.service.YukiBulkAnimeImporter.BATCH_SIZE})...",
                    YukiEmotionCategory.THINKING
                )

                val result = com.example.service.YukiBulkAnimeImporter.runImport(
                    session = session,
                    items = items,
                    defaultStatus = defaultStatus,
                    mediaCache = mediaCache,
                    knownExistingIds = existingIds,
                    inputDuplicateCount = inputDuplicateCount,
                    onProgress = { p ->
                        if (p.phase == "running" || p.phase == "verifying") {
                            updateBulkBubble(
                                p.note.ifBlank { "Adding anime: ${p.processed}/${p.total}..." },
                                YukiEmotionCategory.THINKING
                            )
                        }
                    }
                )

                val finalEmotion = when {
                    result.failed > 0 || result.pendingVerification > 0 -> YukiEmotionCategory.ANNOYED
                    result.notFound > 0 -> YukiEmotionCategory.THINKING
                    else -> YukiEmotionCategory.CELEBRATING
                }
                _yukiCurrentEmotion.value = finalEmotion
                updateBulkBubble(
                    com.example.service.YukiBulkAnimeImporter.formatFinalReport(result),
                    finalEmotion,
                    persist = true
                )

                if (result.added > 0 || result.alreadyExisted > 0) {
                    triggerSilentCloudSync()
                }
            } catch (e: Exception) {
                updateBulkBubble(
                    "Bulk import hit an unexpected error: ${e.message ?: "Unknown error"}. Nothing unverified was counted as added.",
                    YukiEmotionCategory.ANNOYED,
                    persist = true
                )
            } finally {
                isYukiBulkRunning = false
                _isYukiSending.value = false
            }
        }
    }

    private fun runYukiBulkEditFlow(
        spec: com.example.service.YukiBulkEditSpec,
        isConfirmed: Boolean
    ) {
        if (spec.requiresConfirmAll && !isConfirmed) {
            val warnMsg = YukiChatMessage(
                id = "y_bedit_confirm_${System.currentTimeMillis()}",
                isUser = false,
                text = "W-Whoa, hold on! That would delete your ENTIRE library! If you're really sure, say \"confirm delete all anime\"—or tell me a specific category like \"remove all dropped anime\".",
                emotion = YukiEmotionCategory.SURPRISED
            )
            val next = (_yukiMessages.value + warnMsg).takeLast(40)
            _yukiMessages.value = next
            yukiService.persistMessages(next)
            return
        }
        val session = _authSession.value
        if (session == null || !com.example.config.AppConfig.isSupabaseConfigured) {
            val errMsg = YukiChatMessage(
                id = "y_bedit_auth_${System.currentTimeMillis()}",
                isUser = false,
                text = "Sign in first so I can safely bulk edit your cloud library!",
                emotion = YukiEmotionCategory.ANNOYED,
                isError = true
            )
            val next = (_yukiMessages.value + errMsg).takeLast(40)
            _yukiMessages.value = next
            yukiService.persistMessages(next)
            return
        }
        if (isYukiBulkRunning) return
        val msgId = "y_bedit_${System.currentTimeMillis()}"
        fun updateBubble(text: String, emotion: YukiEmotionCategory, persist: Boolean = false) {
            val cur = _yukiMessages.value
            val idx = cur.indexOfFirst { it.id == msgId }
            val resolvedUrl = yukiService.resolveExpressionUrl(null, emotion, _yukiExpressions.value)
            val msg = YukiChatMessage(
                id = msgId,
                isUser = false,
                text = text,
                expressionId = emotion.key,
                expressionUrl = resolvedUrl,
                showExpression = false,
                emotion = emotion
            )
            val next = if (idx >= 0) cur.toMutableList().apply { set(idx, msg) } else (cur + msg).takeLast(40)
            _yukiMessages.value = next
            if (persist) yukiService.persistMessages(next)
        }
        isYukiBulkRunning = true
        _isYukiSending.value = true
        viewModelScope.launch {
            try {
                updateBubble("Checking matching anime in your library...", YukiEmotionCategory.THINKING)
                val res = com.example.service.YukiBulkEditor.executeBulkEdit(
                    session = session,
                    spec = spec,
                    onProgress = { note -> updateBubble(note, YukiEmotionCategory.THINKING) }
                )
                val emo = if (res.failed > 0 || !res.ok) YukiEmotionCategory.ANNOYED else YukiEmotionCategory.CELEBRATING
                _yukiCurrentEmotion.value = emo
                updateBubble(com.example.service.YukiBulkEditor.formatResult(res, spec), emo, persist = true)
                if (res.updated > 0 || res.removed > 0) {
                    triggerSilentCloudSync()
                }
            } catch (e: Exception) {
                updateBubble("Bulk edit hit an unexpected error: ${e.message ?: "Unknown error"}", YukiEmotionCategory.ANNOYED, persist = true)
            } finally {
                isYukiBulkRunning = false
                _isYukiSending.value = false
            }
        }
    }

    private val _yukiClientActions = MutableSharedFlow<com.example.model.YukiClientAction>(extraBufferCapacity = 8)
    val yukiClientActions = _yukiClientActions.asSharedFlow()

    private fun handleYukiBackendActions(
        clientActions: List<com.example.model.YukiClientAction>,
        refreshScopes: List<String>
    ) {
        val scopes = refreshScopes.map { it.lowercase() }.toSet()

        for (action in clientActions) {
            val type = action.type.lowercase()
            val p = action.payload
            when (type) {
                "update_settings" -> {
                    when (p["theme_mode"]?.uppercase()) {
                        "DARK" -> setThemeMode(ThemeModePreference.DARK)
                        "LIGHT" -> setThemeMode(ThemeModePreference.LIGHT)
                        "SYSTEM" -> setThemeMode(ThemeModePreference.SYSTEM)
                    }
                    val preset = p["accent_preset"]?.uppercase()
                    val hex = p["accent_hex"]?.trim()
                    if (!preset.isNullOrBlank()) {
                        val accentKey = when {
                            preset == "CUSTOM" && !hex.isNullOrBlank() -> "CUSTOM:${hex.removePrefix("#").uppercase()}"
                            else -> preset
                        }
                        setAccentTheme(accentKey)
                    }
                    p["title_language"]?.uppercase()?.takeIf { it in setOf("ENGLISH", "ROMAJI", "NATIVE") }?.let {
                        setTitleLanguage(it)
                    }
                    when (p["watchlist_layout"]?.uppercase()) {
                        "GRID" -> setWatchlistLayout(WatchlistLayoutMode.GRID)
                        "LIST" -> setWatchlistLayout(WatchlistLayoutMode.LIST)
                    }
                    p["safe_mode"]?.lowercase()?.let {
                        if (it == "true" || it == "false") setSafeModeEnabled(it == "true")
                    }
                    var nextYuki = _yukiSettings.value
                    var yukiChanged = false
                    p["yuki_language"]?.takeIf { it.isNotBlank() }?.let {
                        nextYuki = nextYuki.copy(preferredLanguage = com.example.model.YukiLanguageHelper.normalizeLanguage(it))
                        yukiChanged = true
                    }
                    p["yuki_animate_expressions"]?.lowercase()?.let {
                        if (it == "true" || it == "false") {
                            nextYuki = nextYuki.copy(animateExpressions = it == "true")
                            yukiChanged = true
                        }
                    }
                    p["yuki_personality_intensity"]?.lowercase()?.takeIf { it in setOf("mild", "classic", "spicy") }?.let {
                        nextYuki = nextYuki.copy(personalityIntensity = com.example.model.YukiPersonalityIntensity.fromKey(it))
                        yukiChanged = true
                    }
                    if (yukiChanged) {
                        _yukiSettings.value = nextYuki
                        yukiService.persistLocalSettings(nextYuki)
                    }
                }

                "sync_profile" -> {
                    val cur = _userProfile.value
                    if (cur != null) {
                        _userProfile.value = cur.copy(
                            username = p["username"]?.takeIf { it.isNotBlank() } ?: cur.username,
                            bio = p["bio"] ?: cur.bio,
                            avatarKey = p["avatar_key"]?.takeIf { it.isNotBlank() } ?: cur.avatarKey
                        )
                    }
                }

                "open_page" -> {
                    val dest = p["destination"]?.lowercase().orEmpty()
                    when (dest) {
                        "my_shuffle" -> {
                            setRandomSectionCategory(RandomSectionCategory.MY_SHUFFLE)
                            if (p["trigger_shuffle"] == "true") shuffleMyAnime()
                        }
                        "daily_pick" -> {
                            setRandomSectionCategory(RandomSectionCategory.DAILY_PICK)
                            loadDailyRandomAnime(false)
                        }
                        "search", "discover" -> {
                            p["search_query"]?.takeIf { it.isNotBlank() }?.let { updateSearchQuery(it) }
                        }
                    }
                    _yukiClientActions.tryEmit(action)
                }

                "control_reels" -> {
                    _yukiClientActions.tryEmit(action)
                }
            }
        }

        if (scopes.any { it in setOf("library", "home", "profile", "collections") }) {
            triggerSilentCloudSync()
        }
        if (scopes.any { it in setOf("reviews", "profile", "collections") }) {
            refreshCommunityData()
        }
    }

    fun updateYukiMemoryProfile(next: YukiMemoryProfile) {
        val session = _authSession.value ?: return
        val previous = _yukiMemory.value
        _yukiMemory.value = next
        viewModelScope.launch {
            yukiService.updateMemory(session, next)
                .onSuccess { saved ->
                    _yukiMemory.value = saved
                }
                .onFailure { err ->
                    _yukiMemory.value = previous
                    _userMessage.value = err.message ?: "Could not save Yuki memory update."
                }
        }
    }

    fun editYukiMemoryMapEntry(isCommPref: Boolean, key: String, newValue: String) {
        val cleaned = newValue.replace(Regex("\\s+"), " ").trim().take(120)
        if (cleaned.isEmpty()) return
        val cur = _yukiMemory.value
        val next = if (isCommPref) {
            cur.copy(communicationPreferences = cur.communicationPreferences.toMutableMap().apply { put(key, cleaned) })
        } else {
            cur.copy(profile = cur.profile.toMutableMap().apply { put(key, cleaned) })
        }
        updateYukiMemoryProfile(next)
    }

    fun removeYukiMemoryMapEntry(isCommPref: Boolean, key: String) {
        val cur = _yukiMemory.value
        val next = if (isCommPref) {
            cur.copy(communicationPreferences = cur.communicationPreferences.toMutableMap().apply { remove(key) })
        } else {
            cur.copy(profile = cur.profile.toMutableMap().apply { remove(key) })
        }
        updateYukiMemoryProfile(next)
    }

    fun editYukiMemoryArrayItem(section: String, index: Int, newValue: String) {
        val cleaned = newValue.replace(Regex("\\s+"), " ").trim().take(140)
        if (cleaned.isEmpty()) return
        val cur = _yukiMemory.value
        fun updateList(list: List<YukiMemoryItem>): List<YukiMemoryItem> =
            if (index !in list.indices) list
            else list.mapIndexed { i, item -> if (i == index) item.copy(value = cleaned) else item }
        val next = when (section) {
            "likes" -> cur.copy(likes = updateList(cur.likes))
            "dislikes" -> cur.copy(dislikes = updateList(cur.dislikes))
            "interests" -> cur.copy(interests = updateList(cur.interests))
            "behavioural_observations" -> cur.copy(behaviouralObservations = updateList(cur.behaviouralObservations))
            "goals" -> cur.copy(goals = updateList(cur.goals))
            "social_context" -> cur.copy(socialContext = updateList(cur.socialContext))
            "ongoing_projects" -> cur.copy(ongoingProjects = updateList(cur.ongoingProjects))
            "important_memories" -> cur.copy(importantMemories = updateList(cur.importantMemories))
            "temporary_context" -> cur.copy(temporaryContext = updateList(cur.temporaryContext))
            else -> return
        }
        updateYukiMemoryProfile(next)
    }

    fun removeYukiMemoryArrayItem(section: String, index: Int) {
        val cur = _yukiMemory.value
        fun removeAt(list: List<YukiMemoryItem>): List<YukiMemoryItem> =
            list.filterIndexed { i, _ -> i != index }
        val next = when (section) {
            "likes" -> cur.copy(likes = removeAt(cur.likes))
            "dislikes" -> cur.copy(dislikes = removeAt(cur.dislikes))
            "interests" -> cur.copy(interests = removeAt(cur.interests))
            "behavioural_observations" -> cur.copy(behaviouralObservations = removeAt(cur.behaviouralObservations))
            "goals" -> cur.copy(goals = removeAt(cur.goals))
            "social_context" -> cur.copy(socialContext = removeAt(cur.socialContext))
            "ongoing_projects" -> cur.copy(ongoingProjects = removeAt(cur.ongoingProjects))
            "important_memories" -> cur.copy(importantMemories = removeAt(cur.importantMemories))
            "temporary_context" -> cur.copy(temporaryContext = removeAt(cur.temporaryContext))
            else -> return
        }
        updateYukiMemoryProfile(next)
    }

    fun updateYukiSettings(next: YukiUserSettings) {
        _yukiSettings.value = next
        if (!next.enabled || !next.proactiveEnabled) {
            _yukiProactiveBanner.value = null
        }
        viewModelScope.launch {
            yukiService.updateSettings(_authSession.value, next).onSuccess { saved ->
                _yukiSettings.value = saved
            }
        }
    }

    fun clearYukiMemory() {
        yukiRequestSeq.incrementAndGet()
        _isYukiSending.value = false
        _yukiConnectionIssue.value = YukiConnectionIssue.NONE
        lastSentYukiText = ""
        lastSentYukiAtMs = 0L
        _yukiMemory.value = YukiMemoryProfile()
        _yukiCurrentEmotion.value = YukiEmotionCategory.NEUTRAL
        yukiService.clearPersistedMessages()
        val rememberedLang = _yukiSettings.value.preferredLanguage
        val fresh = if (rememberedLang.isBlank()) {
            buildInitialYukiMessages("")
        } else {
            listOf(
                YukiChatMessage(
                    id = "yuki_fresh_${System.currentTimeMillis()}",
                    isUser = false,
                    text = com.example.model.YukiLanguageHelper.resetMemoryReply(rememberedLang),
                    expressionId = "tsundere",
                    expressionUrl = yukiService.resolveExpressionUrl(null, YukiEmotionCategory.TSUNDERE, _yukiExpressions.value),
                    emotion = YukiEmotionCategory.TSUNDERE
                )
            )
        }
        _yukiMessages.value = fresh
        yukiService.persistMessages(fresh)
        val session = _authSession.value ?: return
        viewModelScope.launch {
            yukiService.clearMemory(session).onSuccess {
                _userMessage.value = "Yuki's memory cleared."
            }
        }
    }

    fun cancelYukiAction(messageId: String) {
        _yukiMessages.value = _yukiMessages.value.map { msg ->
            if (msg.id == messageId && msg.proposedAction != null) {
                msg.copy(proposedAction = msg.proposedAction.copy(state = "cancelled"))
            } else msg
        }
    }

    fun confirmYukiAction(messageId: String, action: YukiProposedAction) {
        val targetId = action.animeId ?: return
        _yukiMessages.value = _yukiMessages.value.map { msg ->
            if (msg.id == messageId && msg.proposedAction != null) {
                msg.copy(proposedAction = msg.proposedAction.copy(state = "confirmed"))
            } else msg
        }
        viewModelScope.launch {
            when (action.type) {
                "remove_from_library" -> removeFromWatchlist(targetId)
                "add_to_library" -> {
                    val status = WatchStatus.fromDbValue(action.status ?: "plan_to_watch")
                    val existing = repository.getAnimeByIdSync(targetId)
                    if (existing != null) {
                        addToWatchlist(existing, status = status)
                    } else {
                        val media = metadataProvider.getMediaDetails(targetId).getOrNull()
                        if (media != null) {
                            addToWatchlist(AniListMetadataProvider.mapMediaToEntity(media), status = status)
                        }
                    }
                }
                "update_status", "update_rating" -> {
                    val existing = repository.getAnimeByIdSync(targetId)
                    if (existing != null) {
                        val nextStatus = action.status?.let { WatchStatus.fromDbValue(it) } ?: existing.watchStatusEnum
                        val nextScore100 = action.rating?.let { (it * 20.0).toInt().coerceIn(10, 100) } ?: existing.userScore
                        updateTracking(
                            animeId = targetId,
                            status = nextStatus,
                            episodeProgress = existing.watchedEpisodeCount,
                            scoreTenths = nextScore100,
                            notes = existing.userNotes.orEmpty(),
                            isFavorite = existing.isFavorite
                        )
                    } else {
                        val media = metadataProvider.getMediaDetails(targetId).getOrNull()
                        if (media != null) {
                            val nextStatus = WatchStatus.fromDbValue(action.status ?: "watching")
                            addToWatchlist(AniListMetadataProvider.mapMediaToEntity(media), status = nextStatus)
                        }
                    }
                }
            }
        }
    }

    override fun onCleared() {
        stopAnimeChatRealtime()
        stopNotificationRealtime()
        super.onCleared()
    }
}
