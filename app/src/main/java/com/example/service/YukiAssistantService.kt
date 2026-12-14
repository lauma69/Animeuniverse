package com.example.service

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.example.config.AppConfig
import com.example.data.local.AnimeEntity
import com.example.model.AuthSession
import com.example.model.CommunityReview
import com.example.model.YukiAnimeCard
import com.example.model.YukiChatMessage
import com.example.model.YukiConnectionIssue
import com.example.model.YukiConversationTurn
import com.example.model.YukiEmojiDisplayMode
import com.example.model.YukiEmotionCategory
import com.example.model.YukiExpression
import com.example.model.YukiLanguageHelper
import com.example.model.YukiMemoryItem
import com.example.model.YukiMemoryProfile
import com.example.model.YukiPersonalityIntensity
import com.example.model.YukiProposedAction
import com.example.model.YukiReplyResult
import com.example.model.YukiUserSettings
import com.example.model.YukiUserStatePayload
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.URLEncoder
import java.net.UnknownHostException
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Manages Yuki's expression catalog (`yuki_bot_emojis` Supabase Storage bucket with recursive folder scan),
 * persistent local & cloud conversation continuity,
 * secure backend chat/proactive calls (`/functions/v1/yuki-chat`) with multi-turn history & anti-repetition,
 * and a context-aware local companion fallback (delegated to `YukiConversationEngine`).
 *
 * Security: Never holds or sends any Gemini API key or Supabase service-role key on the client.
 */
class YukiAssistantService(private val context: Context) {

    companion object {
        private const val PREFS_NAME = "anime_universe_yuki_cache_v2"
        private const val KEY_EXPR_JSON = "yuki_expressions_json"
        private const val KEY_EXPR_UPDATED_AT = "yuki_expressions_updated_at"
        private const val KEY_SETTINGS_JSON = "yuki_settings_json"
        private const val KEY_CHAT_HISTORY_JSON = "yuki_chat_history_json"
        private const val KEY_PROACTIVE_CHECKED_AT = "yuki_proactive_checked_at"
        private const val EXPR_TTL_MS = 12L * 60L * 60L * 1000L
        private const val PROACTIVE_COOLDOWN_MS = 3L * 60L * 60L * 1000L
        private const val RETRY_BACKOFF_MS = 450L
        private const val MAX_PERSISTED_MESSAGES = 40
        private val SUPPORTED_BUCKETS = listOf("yuki_bot_emojis", "yuki-bot-emojis")
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

        private fun safeTrim(raw: String?, maxLen: Int = 140): String =
            raw.orEmpty().replace(Regex("\\s+"), " ").trim().take(maxLen)

        private fun mapFromJson(obj: JSONObject?): Map<String, String> {
            if (obj == null) return emptyMap()
            return buildMap {
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = safeTrim(keys.next(), 48)
                    val v = safeTrim(obj.optString(k), 120)
                    if (k.isNotEmpty() && v.isNotEmpty() && v != "null") put(k, v)
                }
            }
        }

        private fun itemsFromJsonArray(arr: JSONArray?): List<YukiMemoryItem> {
            if (arr == null) return emptyList()
            val out = ArrayList<YukiMemoryItem>()
            val seen = HashSet<String>()
            for (i in 0 until arr.length()) {
                val rawItem = arr.opt(i) ?: continue
                val item = when (rawItem) {
                    is JSONObject -> {
                        val value = safeTrim(rawItem.optString("value"), 140)
                        if (value.isEmpty()) null else YukiMemoryItem(
                            value = value,
                            topic = safeTrim(rawItem.optString("topic", "general"), 48).ifEmpty { "general" },
                            confidence = when (rawItem.optString("confidence").lowercase(Locale.US)) {
                                "high" -> "high"
                                "low" -> "low"
                                else -> "medium"
                            },
                            updatedAt = safeTrim(rawItem.optString("updated_at"), 40)
                        )
                    }
                    is String -> {
                        val value = safeTrim(rawItem, 140)
                        if (value.isEmpty()) null else YukiMemoryItem(value = value)
                    }
                    else -> null
                } ?: continue
                val key = item.value.lowercase(Locale.US)
                if (seen.add(key)) out.add(item)
            }
            return out
        }

        internal fun parseMemoryJson(obj: JSONObject?): YukiMemoryProfile {
            if (obj == null) return YukiMemoryProfile()

            val profileMap = LinkedHashMap<String, String>().apply {
                putAll(mapFromJson(obj.optJSONObject("profile")))
            }
            val legacyMood = safeTrim(obj.optString("mood_note"), 100)
            if (legacyMood.isNotEmpty() && !profileMap.containsKey("mood_note")) {
                profileMap["mood_note"] = legacyMood
            }

            val commPrefs = LinkedHashMap<String, String>().apply {
                putAll(mapFromJson(obj.optJSONObject("communication_preferences")))
            }
            val legacyConvPref = safeTrim(obj.optString("conversation_preferences"), 120)
            if (legacyConvPref.isNotEmpty() && !commPrefs.containsKey("style")) {
                commPrefs["style"] = legacyConvPref
            }

            fun mergeLegacy(modernKey: String, legacyKey: String, defaultTopic: String): List<YukiMemoryItem> {
                val merged = ArrayList<YukiMemoryItem>(itemsFromJsonArray(obj.optJSONArray(modernKey)))
                val seen = merged.map { it.value.lowercase(Locale.US) }.toHashSet()
                val legacyArr = obj.optJSONArray(legacyKey)
                if (legacyArr != null) {
                    for (i in 0 until legacyArr.length()) {
                        val v = safeTrim(legacyArr.optString(i), 140)
                        if (v.isNotEmpty() && seen.add(v.lowercase(Locale.US))) {
                            merged.add(YukiMemoryItem(value = v, topic = defaultTopic, confidence = "medium"))
                        }
                    }
                }
                return merged
            }

            val likes = ArrayList<YukiMemoryItem>(itemsFromJsonArray(obj.optJSONArray("likes")))
            val likesSeen = likes.map { it.value.lowercase(Locale.US) }.toHashSet()
            listOf(
                "favorite_anime" to "anime",
                "favorite_genres" to "genre",
                "favorite_characters" to "character"
            ).forEach { (legacyKey, topic) ->
                val arr = obj.optJSONArray(legacyKey) ?: return@forEach
                for (i in 0 until arr.length()) {
                    val v = safeTrim(arr.optString(i), 140)
                    if (v.isNotEmpty() && likesSeen.add(v.lowercase(Locale.US))) {
                        likes.add(YukiMemoryItem(value = v, topic = topic, confidence = "high"))
                    }
                }
            }

            val dislikes = mergeLegacy("dislikes", "disliked_genres", "genre")
            val interests = mergeLegacy("interests", "ongoing_topics", "general")
            val tempCtx = mergeLegacy("temporary_context", "previous_recommendations", "anime")

            return YukiMemoryProfile(
                profile = profileMap,
                likes = likes,
                dislikes = dislikes,
                interests = interests,
                communicationPreferences = commPrefs,
                behaviouralObservations = itemsFromJsonArray(obj.optJSONArray("behavioural_observations")),
                goals = itemsFromJsonArray(obj.optJSONArray("goals")),
                socialContext = itemsFromJsonArray(obj.optJSONArray("social_context")),
                ongoingProjects = itemsFromJsonArray(obj.optJSONArray("ongoing_projects")),
                importantMemories = itemsFromJsonArray(obj.optJSONArray("important_memories")),
                temporaryContext = tempCtx,
                lastUpdated = safeTrim(obj.optString("last_updated"), 40)
            )
        }

        internal fun serializeMemoryJson(mem: YukiMemoryProfile): JSONObject {
            fun itemsArray(items: List<YukiMemoryItem>): JSONArray {
                val arr = JSONArray()
                items.forEach { item ->
                    val v = safeTrim(item.value, 140)
                    if (v.isNotEmpty()) {
                        arr.put(
                            JSONObject()
                                .put("value", v)
                                .put("topic", safeTrim(item.topic, 48).ifEmpty { "general" })
                                .put("confidence", item.confidence.ifBlank { "medium" })
                                .put("updated_at", item.updatedAt)
                        )
                    }
                }
                return arr
            }

            val profileObj = JSONObject()
            mem.profile.forEach { (k, v) ->
                val ck = safeTrim(k, 48)
                val cv = safeTrim(v, 120)
                if (ck.isNotEmpty() && cv.isNotEmpty()) profileObj.put(ck, cv)
            }
            val commObj = JSONObject()
            mem.communicationPreferences.forEach { (k, v) ->
                val ck = safeTrim(k, 48)
                val cv = safeTrim(v, 120)
                if (ck.isNotEmpty() && cv.isNotEmpty()) commObj.put(ck, cv)
            }

            return JSONObject()
                .put("profile", profileObj)
                .put("likes", itemsArray(mem.likes))
                .put("dislikes", itemsArray(mem.dislikes))
                .put("interests", itemsArray(mem.interests))
                .put("communication_preferences", commObj)
                .put("behavioural_observations", itemsArray(mem.behaviouralObservations))
                .put("goals", itemsArray(mem.goals))
                .put("social_context", itemsArray(mem.socialContext))
                .put("ongoing_projects", itemsArray(mem.ongoingProjects))
                .put("important_memories", itemsArray(mem.importantMemories))
                .put("temporary_context", itemsArray(mem.temporaryContext))
                .put("last_updated", mem.lastUpdated)
        }
    }

    private data class YukiAttemptOutcome(
        val result: YukiReplyResult? = null,
        val issue: YukiConnectionIssue = YukiConnectionIssue.NONE,
        val errorCode: String? = null,
        val serverError: String? = null,
        val shouldRetry: Boolean = false
    )

    private val prefs by lazy {
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }
    private val exprMutex = Mutex()
    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(38, TimeUnit.SECONDS)
            .writeTimeout(14, TimeUnit.SECONDS)
            .build()
    }

    @Volatile
    private var cachedExpressions: List<YukiExpression> = emptyList()

    @Volatile
    private var expressionsLoadedAt: Long = 0L

    private val recentExpressionIds = ArrayDeque<String>()
    private val brokenUrls: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val preloadedIds = LinkedHashSet<String>()

    fun markExpressionUrlBroken(url: String?) {
        if (!url.isNullOrBlank()) {
            brokenUrls.add(url)
        }
    }

    private fun recordExpressionUse(id: String) {
        synchronized(recentExpressionIds) {
            if (recentExpressionIds.size >= 6) recentExpressionIds.removeFirst()
            recentExpressionIds.addLast(id)
        }
    }

    private fun snapshotRecentExpressions(): List<String> = synchronized(recentExpressionIds) {
        recentExpressionIds.toList()
    }

    fun readLocalSettings(): YukiUserSettings {
        val raw = prefs.getString(KEY_SETTINGS_JSON, null) ?: return YukiUserSettings()
        return runCatching { parseSettingsJson(JSONObject(raw)) }.getOrDefault(YukiUserSettings())
    }

    fun persistLocalSettings(settings: YukiUserSettings) {
        prefs.edit().putString(KEY_SETTINGS_JSON, serializeSettingsJson(settings).toString()).apply()
    }

    fun readPersistedMessages(): List<YukiChatMessage> {
        val raw = prefs.getString(KEY_CHAT_HISTORY_JSON, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val id = o.optString("id").trim()
                    val text = o.optString("text").trim()
                    if (id.isEmpty() || text.isEmpty()) continue
                    val inlineObj = o.optJSONObject("inline_emojis")
                    val inlineMap = buildMap<String, String> {
                        if (inlineObj != null) {
                            val keys = inlineObj.keys()
                            while (keys.hasNext()) {
                                val k = keys.next()
                                val v = inlineObj.optString(k).trim()
                                if (k.isNotBlank() && v.isNotBlank() && v != "null") put(k, v)
                            }
                        }
                    }
                    add(
                        YukiChatMessage(
                            id = id,
                            isUser = o.optBoolean("is_user", false),
                            text = text,
                            expressionId = o.optString("expression_id", "neutral"),
                            expressionUrl = o.optString("expression_url").takeIf { it.isNotBlank() && it != "null" },
                            showExpression = o.optBoolean("show_expression", false),
                            inlineEmojis = inlineMap,
                            emotion = YukiEmotionCategory.fromKey(o.optString("emotion")),
                            spoilerWarning = o.optBoolean("spoiler_warning", false),
                            isProactive = o.optBoolean("is_proactive", false),
                            showLanguagePicker = o.optBoolean("show_language_picker", false),
                            isLimitedOffline = o.optBoolean("is_limited_offline", false),
                            isError = o.optBoolean("is_error", false),
                            errorCode = o.optString("error_code").takeIf { it.isNotBlank() && it != "null" },
                            retryQuery = o.optString("retry_query").takeIf { it.isNotBlank() && it != "null" },
                            timestampMs = o.optLong("timestamp_ms", System.currentTimeMillis())
                        )
                    )
                }
            }.takeLast(MAX_PERSISTED_MESSAGES)
        }.getOrDefault(emptyList())
    }

    fun persistMessages(messages: List<YukiChatMessage>) {
        val arr = JSONArray()
        messages.takeLast(MAX_PERSISTED_MESSAGES).forEach { msg ->
            val inlineJson = JSONObject()
            msg.inlineEmojis.forEach { (k, v) ->
                if (k.isNotBlank() && v.isNotBlank()) inlineJson.put(k, v)
            }
            arr.put(
                JSONObject()
                    .put("id", msg.id)
                    .put("is_user", msg.isUser)
                    .put("text", msg.text)
                    .put("expression_id", msg.expressionId)
                    .put("expression_url", msg.expressionUrl ?: JSONObject.NULL)
                    .put("show_expression", msg.showExpression)
                    .put("inline_emojis", inlineJson)
                    .put("emotion", msg.emotion.key)
                    .put("spoiler_warning", msg.spoilerWarning)
                    .put("is_proactive", msg.isProactive)
                    .put("show_language_picker", msg.showLanguagePicker)
                    .put("is_limited_offline", msg.isLimitedOffline)
                    .put("is_error", msg.isError)
                    .put("error_code", msg.errorCode ?: JSONObject.NULL)
                    .put("retry_query", msg.retryQuery ?: JSONObject.NULL)
                    .put("timestamp_ms", msg.timestampMs)
            )
        }
        prefs.edit().putString(KEY_CHAT_HISTORY_JSON, arr.toString()).apply()
    }

    fun clearPersistedMessages() {
        prefs.edit().remove(KEY_CHAT_HISTORY_JSON).apply()
    }

    fun clearUserSessionLocalState() {
        synchronized(recentExpressionIds) { recentExpressionIds.clear() }
        prefs.edit()
            .remove(KEY_CHAT_HISTORY_JSON)
            .remove(KEY_SETTINGS_JSON)
            .remove(KEY_PROACTIVE_CHECKED_AT)
            .apply()
    }

    fun readCachedExpressionsSync(): List<YukiExpression> {
        if (cachedExpressions.isNotEmpty()) return cachedExpressions
        val raw = prefs.getString(KEY_EXPR_JSON, null) ?: return emptyList()
        val parsed = runCatching { parseExpressionsCache(raw) }.getOrDefault(emptyList())
        if (parsed.isNotEmpty()) {
            cachedExpressions = parsed
            expressionsLoadedAt = prefs.getLong(KEY_EXPR_UPDATED_AT, 0L)
        }
        return parsed
    }

    suspend fun loadExpressions(
        session: AuthSession?,
        forceRefresh: Boolean = false
    ): List<YukiExpression> = withContext(Dispatchers.IO) {
        val local = readCachedExpressionsSync()
        val fresh = local.isNotEmpty() && (System.currentTimeMillis() - expressionsLoadedAt) < EXPR_TTL_MS
        if (!forceRefresh && fresh) {
            preloadCoreExpressions(local)
            return@withContext local
        }
        exprMutex.withLock {
            if (!forceRefresh && cachedExpressions.isNotEmpty() && (System.currentTimeMillis() - expressionsLoadedAt) < EXPR_TTL_MS) {
                return@withLock cachedExpressions
            }
            if (!AppConfig.isSupabaseConfigured) return@withLock local

            val remote = fetchExpressionsViaRpc(session)
                ?: fetchExpressionsViaStorage(session)
                ?: if (session != null) fetchExpressionsViaStorage(null) else null

            if (!remote.isNullOrEmpty()) {
                brokenUrls.clear()
                cachedExpressions = remote
                expressionsLoadedAt = System.currentTimeMillis()
                persistExpressionsCache(remote, expressionsLoadedAt)
                preloadCoreExpressions(remote)
                return@withLock remote
            }
            return@withLock local
        }
    }

    fun resolveExpressionUrl(
        expressionId: String?,
        emotion: YukiEmotionCategory,
        catalog: List<YukiExpression> = cachedExpressions
    ): String? {
        val usable = catalog.filter { it.url.isNotBlank() && it.url !in brokenUrls }
        if (usable.isEmpty()) return null
        val target = expressionId?.trim()?.lowercase(Locale.US).orEmpty()
        if (target.isNotEmpty()) {
            usable.firstOrNull { it.id.equals(target, ignoreCase = true) }?.let { return it.url }
        }
        usable.firstOrNull { it.category == emotion }?.let { return it.url }
        YukiEmotionCategory.relatedFallbacks(emotion).forEach { rel ->
            usable.firstOrNull { it.category == rel }?.let { return it.url }
        }
        usable.firstOrNull { it.category == YukiEmotionCategory.NEUTRAL }?.let { return it.url }
        return usable.firstOrNull()?.url
    }

    fun pickExpressionForConversation(
        userMessage: String,
        replyText: String,
        emotion: YukiEmotionCategory,
        preferredId: String? = null,
        catalog: List<YukiExpression> = cachedExpressions
    ): Pair<String, String?> {
        val picked = YukiConversationEngine.pickExpression(
            userMessage = userMessage,
            replyText = replyText,
            emotion = emotion,
            catalog = catalog,
            recentExpressionIds = snapshotRecentExpressions(),
            preferredId = preferredId,
            brokenUrls = brokenUrls
        )
        recordExpressionUse(picked.first)
        return picked
    }

    fun isNetworkConnected(): Boolean {
        return runCatching {
            val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return true
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        }.getOrDefault(true)
    }

    private fun classifyExceptionIssue(err: Throwable): YukiConnectionIssue = when (err) {
        is SocketTimeoutException, is InterruptedIOException -> YukiConnectionIssue.TIMEOUT
        is UnknownHostException, is ConnectException, is NoRouteToHostException -> YukiConnectionIssue.OFFLINE
        else -> if (!isNetworkConnected()) YukiConnectionIssue.OFFLINE else YukiConnectionIssue.API_ERROR
    }

    private fun preloadCoreExpressions(list: List<YukiExpression>) {
        if (list.isEmpty() || !isNetworkConnected()) return
        val loader = context.applicationContext.imageLoader
        val priorityCategories = setOf(
            YukiEmotionCategory.SLEEPY,
            YukiEmotionCategory.SMUG,
            YukiEmotionCategory.TSUNDERE,
            YukiEmotionCategory.HAPPY,
            YukiEmotionCategory.THINKING,
            YukiEmotionCategory.SURPRISED,
            YukiEmotionCategory.ANGRY,
            YukiEmotionCategory.LAUGHING,
            YukiEmotionCategory.WORRIED,
            YukiEmotionCategory.MISCHIEVOUS
        )
        val prioritized = list.filter { it.category in priorityCategories }
            .groupBy { it.category }
            .values
            .mapNotNull { it.firstOrNull() }
        val onePerCategory = (prioritized + list.groupBy { it.category }.values.mapNotNull { it.firstOrNull() })
            .distinctBy { it.id }
            .take(12)
        onePerCategory.forEach { expr ->
            if (expr.url.isBlank() || expr.url in brokenUrls) return@forEach
            val shouldQueue = synchronized(preloadedIds) { preloadedIds.add(expr.url) }
            if (shouldQueue) {
                val req = ImageRequest.Builder(context.applicationContext)
                    .data(expr.url)
                    .memoryCachePolicy(CachePolicy.ENABLED)
                    .diskCachePolicy(CachePolicy.ENABLED)
                    .size(256)
                    .build()
                loader.enqueue(req)
            }
        }
    }

    suspend fun fetchUserState(session: AuthSession): Result<YukiUserStatePayload> =
        withContext(Dispatchers.IO) {
            if (!AppConfig.isSupabaseConfigured) {
                return@withContext Result.success(YukiUserStatePayload(settings = readLocalSettings()))
            }
            runCatching {
                val req = Request.Builder()
                    .url("${AppConfig.supabaseUrl}/rest/v1/rpc/get_yuki_state")
                    .addHeader("apikey", AppConfig.supabaseAnonKey)
                    .addHeader("Authorization", "Bearer ${session.accessToken}")
                    .addHeader("Content-Type", "application/json")
                    .post("{}".toRequestBody(JSON_MEDIA))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val body = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful || !body.trim().startsWith("{")) {
                        return@runCatching YukiUserStatePayload(settings = readLocalSettings())
                    }
                    val obj = JSONObject(body)
                    val profile = parseMemoryJson(obj.optJSONObject("profile_json"))
                    val localSets = readLocalSettings()
                    val remoteSets = parseSettingsJson(obj.optJSONObject("user_settings"))
                    val mergedSettings = if (remoteSets.preferredLanguage.isBlank() && localSets.preferredLanguage.isNotBlank()) {
                        remoteSets.copy(preferredLanguage = localSets.preferredLanguage)
                    } else {
                        remoteSets
                    }
                    persistLocalSettings(mergedSettings)

                    val recentArr = obj.optJSONArray("recent_context")
                    val turns = buildList {
                        if (recentArr != null) {
                            for (i in 0 until recentArr.length()) {
                                val t = recentArr.optJSONObject(i) ?: continue
                                val text = t.optString("text").trim()
                                if (text.isEmpty()) continue
                                val role = if (t.optString("role") == "model") "model" else "user"
                                add(YukiConversationTurn(role = role, text = text))
                            }
                        }
                    }

                    YukiUserStatePayload(
                        memory = profile,
                        settings = mergedSettings,
                        recentContext = turns,
                        emotionalState = YukiEmotionCategory.fromKey(obj.optString("emotional_state")),
                        lastExpressionId = obj.optString("last_expression_id").takeIf { it.isNotBlank() && it != "null" }
                    )
                }
            }
        }

    suspend fun updateSettings(session: AuthSession?, settings: YukiUserSettings): Result<YukiUserSettings> =
        withContext(Dispatchers.IO) {
            persistLocalSettings(settings)
            if (session == null || !AppConfig.isSupabaseConfigured) {
                return@withContext Result.success(settings)
            }
            runCatching {
                val payload = JSONObject().put("p_settings", serializeSettingsJson(settings))
                val req = Request.Builder()
                    .url("${AppConfig.supabaseUrl}/rest/v1/rpc/update_yuki_settings")
                    .addHeader("apikey", AppConfig.supabaseAnonKey)
                    .addHeader("Authorization", "Bearer ${session.accessToken}")
                    .addHeader("Content-Type", "application/json")
                    .post(payload.toString().toRequestBody(JSON_MEDIA))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val body = resp.body?.string().orEmpty()
                    if (resp.isSuccessful && body.trim().startsWith("{")) {
                        val remote = parseSettingsJson(JSONObject(body))
                        val merged = if (remote.preferredLanguage.isBlank() && settings.preferredLanguage.isNotBlank()) {
                            remote.copy(preferredLanguage = settings.preferredLanguage)
                        } else remote
                        persistLocalSettings(merged)
                        merged
                    } else {
                        settings
                    }
                }
            }
        }

    suspend fun clearMemory(session: AuthSession): Result<Unit> = withContext(Dispatchers.IO) {
        clearPersistedMessages()
        if (!AppConfig.isSupabaseConfigured) return@withContext Result.success(Unit)
        runCatching {
            val payload = JSONObject().put("p_clear_context", true)
            val req = Request.Builder()
                .url("${AppConfig.supabaseUrl}/rest/v1/rpc/clear_yuki_memory")
                .addHeader("apikey", AppConfig.supabaseAnonKey)
                .addHeader("Authorization", "Bearer ${session.accessToken}")
                .addHeader("Content-Type", "application/json")
                .post(payload.toString().toRequestBody(JSON_MEDIA))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw Exception("Could not clear Yuki memory (${resp.code})")
                }
            }
            Unit
        }
    }

    suspend fun updateMemory(session: AuthSession, profile: YukiMemoryProfile): Result<YukiMemoryProfile> =
        withContext(Dispatchers.IO) {
            if (!AppConfig.isSupabaseConfigured) return@withContext Result.success(profile)
            runCatching {
                val payload = JSONObject().put("p_profile", serializeMemoryJson(profile))
                val req = Request.Builder()
                    .url("${AppConfig.supabaseUrl}/rest/v1/rpc/update_yuki_memory")
                    .addHeader("apikey", AppConfig.supabaseAnonKey)
                    .addHeader("Authorization", "Bearer ${session.accessToken}")
                    .addHeader("Content-Type", "application/json")
                    .post(payload.toString().toRequestBody(JSON_MEDIA))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val body = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful || !body.trim().startsWith("{")) {
                        val errJson = runCatching { JSONObject(body) }.getOrNull()
                        val msg = errJson?.optString("message").orEmpty().ifBlank { "Could not save memory (${resp.code})." }
                        throw Exception(msg)
                    }
                    parseMemoryJson(JSONObject(body))
                }
            }
        }

    suspend fun sendMessage(
        session: AuthSession?,
        message: String,
        conversationHistory: List<YukiChatMessage> = emptyList(),
        userLibrary: List<AnimeEntity> = emptyList(),
        communityReviews: List<CommunityReview> = emptyList(),
        intensity: YukiPersonalityIntensity = YukiPersonalityIntensity.CLASSIC,
        preferredLanguage: String = "en"
    ): YukiReplyResult = withContext(Dispatchers.IO) {
        val onlineNow = isNetworkConnected()
        val exprStale = cachedExpressions.isEmpty() || (System.currentTimeMillis() - expressionsLoadedAt) >= EXPR_TTL_MS
        if (exprStale && onlineNow) {
            runCatching { loadExpressions(session, forceRefresh = false) }
        }
        val activeLang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }

        // True Offline Mode: no fake AI simulation — inspect local library or show honest Limited Offline Mode notice
        if (!onlineNow) {
            return@withContext buildOfflineLimitedReply(
                userMessage = message,
                conversationHistory = conversationHistory,
                userLibrary = userLibrary,
                preferredLanguage = activeLang
            )
        }

        // Live AI Mode: require authenticated Supabase session + Edge Function `/functions/v1/yuki-chat`
        if (session == null || !AppConfig.isSupabaseConfigured) {
            val (exprId, exprUrl) = pickExpressionForConversation(message, "", YukiEmotionCategory.ANNOYED)
            return@withContext YukiReplyResult(
                ok = false,
                message = buildHonestErrorDetail("UNAUTHORIZED", "", activeLang),
                expressionId = exprId,
                expressionUrl = exprUrl,
                emotion = YukiEmotionCategory.ANNOYED,
                errorCode = "UNAUTHORIZED",
                connectionIssue = YukiConnectionIssue.API_ERROR,
                isLiveResponse = false
            )
        }

        val localHour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        val historyArray = JSONArray()
        conversationHistory
            .filterNot { it.showLanguagePicker || it.isError || it.isLimitedOffline }
            .takeLast(16)
            .forEach { m ->
                val plainText = YukiConversationEngine.stripEmojiTokensForPrompt(m.text).take(550)
                if (plainText.isNotEmpty()) {
                    historyArray.put(
                        JSONObject()
                            .put("role", if (m.isUser) "user" else "model")
                            .put("text", plainText)
                    )
                }
            }
        val recentExprArray = JSONArray()
        snapshotRecentExpressions().takeLast(4).forEach { recentExprArray.put(it) }

        val bodyJson = JSONObject()
            .put("mode", "chat")
            .put("message", message.take(1200))
            .put("local_hour", localHour)
            .put("preferred_language", activeLang)
            .put("conversation_history", historyArray)
            .put("recent_expressions", recentExprArray)

        // Silent automatic retries on timeout / transient upstream hiccup — never ask the user to tap Retry
        val maxAttempts = 3
        var edgeOutcome = YukiAttemptOutcome()
        for (attempt in 0 until maxAttempts) {
            edgeOutcome = invokeYukiEdgeFunction(session, bodyJson, message, conversationHistory, activeLang)
            if (edgeOutcome.result != null) {
                return@withContext edgeOutcome.result!!
            }
            if (!edgeOutcome.shouldRetry || !isNetworkConnected() || attempt == maxAttempts - 1) {
                break
            }
            delay(RETRY_BACKOFF_MS * (attempt + 1))
        }

        // Seamless in-character fallback if all live attempts still hiccuped (no error card, no Retry prompt)
        val localGen = YukiConversationEngine.generateContextualLocalReply(
            userMessage = message,
            history = conversationHistory,
            intensity = intensity,
            preferredLanguage = activeLang,
            connectionIssue = YukiConnectionIssue.NONE
        )
        val fallbackRaw = localGen.text.ifBlank {
            buildHonestErrorDetail(
                edgeOutcome.errorCode ?: "UPSTREAM_ERROR",
                "",
                activeLang
            )
        }
        val resolvedFallback = YukiConversationEngine.resolveMessageWithBucketEmojis(
            rawText = fallbackRaw,
            emotion = localGen.emotion,
            userMessage = message,
            history = conversationHistory,
            catalog = cachedExpressions,
            recentExpressionIds = snapshotRecentExpressions(),
            preferredExpressionId = null,
            brokenUrls = brokenUrls,
            modelSuggestedInclude = null,
            modelSuggestedMode = null,
            serverResolvedUrl = null
        )
        recordExpressionUse(resolvedFallback.expressionId)
        resolvedFallback.inlineEmojis.keys.forEach { recordExpressionUse(it) }
        YukiReplyResult(
            ok = true,
            message = resolvedFallback.text,
            expressionId = resolvedFallback.expressionId,
            expressionUrl = resolvedFallback.expressionUrl,
            showExpression = resolvedFallback.showExpression,
            inlineEmojis = resolvedFallback.inlineEmojis,
            emotion = localGen.emotion,
            connectionIssue = YukiConnectionIssue.NONE,
            isLiveResponse = false
        )
    }

    suspend fun checkProactiveTrigger(
        session: AuthSession?,
        sendNotification: Boolean = true,
        preferredLanguage: String = "en"
    ): YukiReplyResult = withContext(Dispatchers.IO) {
        if (session == null || !AppConfig.isSupabaseConfigured || !isNetworkConnected()) {
            return@withContext YukiReplyResult(ok = true, message = "", skipped = true)
        }
        val lastCheck = prefs.getLong(KEY_PROACTIVE_CHECKED_AT, 0L)
        if ((System.currentTimeMillis() - lastCheck) < PROACTIVE_COOLDOWN_MS) {
            return@withContext YukiReplyResult(ok = true, message = "", skipped = true)
        }
        prefs.edit().putLong(KEY_PROACTIVE_CHECKED_AT, System.currentTimeMillis()).apply()

        val activeLang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }
        val localHour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        val bodyJson = JSONObject()
            .put("mode", "proactive")
            .put("local_hour", localHour)
            .put("send_notification", sendNotification)
            .put("preferred_language", activeLang)

        val outcome = invokeYukiEdgeFunction(session, bodyJson, "", emptyList(), activeLang)
        if (outcome.result != null && outcome.result.ok) outcome.result
        else YukiReplyResult(ok = true, message = "", skipped = true)
    }

    private fun invokeYukiEdgeFunction(
        session: AuthSession,
        payload: JSONObject,
        userMessage: String,
        conversationHistory: List<YukiChatMessage> = emptyList(),
        preferredLanguage: String = "en"
    ): YukiAttemptOutcome {
        val req = Request.Builder()
            .url("${AppConfig.supabaseUrl}/functions/v1/yuki-chat")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer ${session.accessToken}")
            .addHeader("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA))
            .build()

        return try {
            client.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                if (json?.optBoolean("skipped", false) == true) {
                    return YukiAttemptOutcome(YukiReplyResult(ok = true, message = "", skipped = true))
                }

                val code = json?.optString("code").orEmpty()
                val serverErr = json?.optString("error").orEmpty()

                if (resp.code == 429 || code == "RATE_LIMITED" || code == "QUOTA_EXCEEDED") {
                    val effectiveCode = code.ifBlank { "RATE_LIMITED" }
                    return YukiAttemptOutcome(
                        result = null,
                        issue = YukiConnectionIssue.RATE_LIMITED,
                        errorCode = effectiveCode,
                        serverError = serverErr,
                        shouldRetry = true
                    )
                }

                if (code == "YUKI_DISABLED") {
                    return YukiAttemptOutcome(
                        result = YukiReplyResult(
                            ok = false,
                            message = "You turned me off in Settings! Re-enable Yuki whenever you want to chat.",
                            emotion = YukiEmotionCategory.TSUNDERE,
                            errorCode = code,
                            isLiveResponse = false
                        ),
                        issue = YukiConnectionIssue.NONE,
                        errorCode = code,
                        shouldRetry = false
                    )
                }

                if (code == "GEMINI_KEY_REQUIRED" || resp.code == 401 || code == "UNAUTHORIZED") {
                    val effectiveCode = code.ifBlank { "UNAUTHORIZED" }
                    val (exprId, exprUrl) = pickExpressionForConversation(userMessage, "", YukiEmotionCategory.ANNOYED)
                    return YukiAttemptOutcome(
                        result = YukiReplyResult(
                            ok = false,
                            message = buildHonestErrorDetail(effectiveCode, serverErr, preferredLanguage),
                            expressionId = exprId,
                            expressionUrl = exprUrl,
                            emotion = YukiEmotionCategory.ANNOYED,
                            errorCode = effectiveCode,
                            connectionIssue = YukiConnectionIssue.API_ERROR,
                            isLiveResponse = false
                        ),
                        issue = YukiConnectionIssue.API_ERROR,
                        errorCode = effectiveCode,
                        serverError = serverErr,
                        shouldRetry = false
                    )
                }

                if (!resp.isSuccessful || json == null || !json.optBoolean("ok", false)) {
                    val transient = resp.code in listOf(408, 429, 500, 502, 503, 504) ||
                        code in listOf("TIMEOUT", "UPSTREAM_ERROR", "INVALID_OUTPUT")
                    val issue = if (resp.code in listOf(408, 504) || code == "TIMEOUT") YukiConnectionIssue.TIMEOUT else YukiConnectionIssue.API_ERROR
                    val effectiveCode = code.ifBlank { if (issue == YukiConnectionIssue.TIMEOUT) "TIMEOUT" else "UPSTREAM_ERROR" }
                    return YukiAttemptOutcome(
                        result = null,
                        issue = issue,
                        errorCode = effectiveCode,
                        serverError = serverErr,
                        shouldRetry = transient
                    )
                }

                val emotion = YukiEmotionCategory.fromKey(json.optString("emotion"))
                val rawReplyText = json.optString("message", "").trim()
                val reqExprId = json.optString("expression", "").trim().ifBlank { null }
                val serverExprUrl = json.optString("expression_url")
                    .takeIf { it.isNotBlank() && it != "null" && it !in brokenUrls }
                val serverShowFlag = if (json.has("show_expression")) json.optBoolean("show_expression", true) else null
                val serverEmojiMode = YukiEmojiDisplayMode.fromKey(json.optString("emoji_mode"))
                val serverInlineMap = buildMap<String, String> {
                    val obj = json.optJSONObject("inline_emojis")
                    if (obj != null) {
                        val keys = obj.keys()
                        while (keys.hasNext()) {
                            val k = keys.next()
                            val v = obj.optString(k).trim()
                            if (k.isNotBlank() && v.isNotBlank() && v != "null" && v !in brokenUrls) put(k, v)
                        }
                    }
                }
                val mergedCatalog = if (serverInlineMap.isNotEmpty()) {
                    val existingIds = cachedExpressions.map { it.id.lowercase(Locale.US) }.toSet()
                    val extras = serverInlineMap.entries
                        .filter { it.key.lowercase(Locale.US) !in existingIds }
                        .map { (k, url) ->
                            YukiExpression(
                                id = k,
                                storagePath = "$k.png",
                                fileName = "$k.png",
                                category = YukiEmotionCategory.inferFromPath(k),
                                url = url
                            )
                        }
                    cachedExpressions + extras
                } else {
                    cachedExpressions
                }

                val hasServerEmojiSignal =
                    serverEmojiMode == YukiEmojiDisplayMode.INLINE ||
                    serverEmojiMode == YukiEmojiDisplayMode.STICKER ||
                    serverInlineMap.isNotEmpty() ||
                    serverShowFlag == true

                val resolved = YukiConversationEngine.resolveMessageWithBucketEmojis(
                    rawText = rawReplyText,
                    emotion = emotion,
                    userMessage = userMessage,
                    history = conversationHistory,
                    catalog = mergedCatalog,
                    recentExpressionIds = snapshotRecentExpressions(),
                    preferredExpressionId = reqExprId,
                    brokenUrls = brokenUrls,
                    modelSuggestedInclude = if (hasServerEmojiSignal) true else null,
                    modelSuggestedMode = serverEmojiMode.takeUnless { it == YukiEmojiDisplayMode.NONE },
                    serverResolvedUrl = serverExprUrl
                )
                recordExpressionUse(resolved.expressionId)
                resolved.inlineEmojis.keys.forEach { recordExpressionUse(it) }
                val finalInlineEmojis = LinkedHashMap<String, String>().apply {
                    putAll(serverInlineMap)
                    putAll(resolved.inlineEmojis)
                }

                val cards = buildList {
                    val arr = json.optJSONArray("anime_cards")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val c = arr.optJSONObject(i) ?: continue
                            val id = c.optInt("animeId", 0)
                            if (id <= 0) continue
                            val genresArr = c.optJSONArray("genres")
                            val genres = buildList {
                                if (genresArr != null) {
                                    for (g in 0 until genresArr.length()) {
                                        val s = genresArr.optString(g).trim()
                                        if (s.isNotEmpty()) add(s)
                                    }
                                }
                            }
                            add(
                                YukiAnimeCard(
                                    animeId = id,
                                    title = c.optString("title", "Anime #$id"),
                                    coverImage = c.optString("coverImage", ""),
                                    summary = c.optString("summary", ""),
                                    genres = genres,
                                    ratingStars = if (c.isNull("ratingStars")) null else c.optDouble("ratingStars"),
                                    episodes = if (c.isNull("episodes")) null else c.optInt("episodes"),
                                    year = if (c.isNull("year")) null else c.optInt("year"),
                                    format = c.optString("format").takeIf { it.isNotBlank() && it != "null" }
                                )
                            )
                        }
                    }
                }

                val actionObj = json.optJSONObject("proposed_action")
                val proposedAction = if (actionObj != null && actionObj.optString("type").isNotBlank()) {
                    YukiProposedAction(
                        type = actionObj.optString("type"),
                        animeId = if (actionObj.isNull("anime_id")) null else actionObj.optInt("anime_id"),
                        animeTitle = actionObj.optString("anime_title", ""),
                        status = actionObj.optString("status").takeIf { it.isNotBlank() && it != "null" },
                        rating = if (actionObj.isNull("rating")) null else actionObj.optDouble("rating"),
                        reason = actionObj.optString("reason", "")
                    )
                } else null

                val clientActions = buildList {
                    val caArr = json.optJSONArray("client_actions")
                    if (caArr != null) {
                        for (i in 0 until caArr.length()) {
                            val obj = caArr.optJSONObject(i) ?: continue
                            val type = obj.optString("type").trim()
                            if (type.isEmpty()) continue
                            val payloadObj = obj.optJSONObject("payload")
                            val map = buildMap<String, String> {
                                if (payloadObj != null) {
                                    val keys = payloadObj.keys()
                                    while (keys.hasNext()) {
                                        val k = keys.next()
                                        if (!payloadObj.isNull(k)) {
                                            val v = payloadObj.opt(k)?.toString()?.trim().orEmpty()
                                            if (k.isNotBlank()) put(k, v)
                                        }
                                    }
                                }
                            }
                            add(com.example.model.YukiClientAction(type = type, payload = map))
                        }
                    }
                }

                val refreshScopes = buildList {
                    val rsArr = json.optJSONArray("refresh_scopes")
                    if (rsArr != null) {
                        for (i in 0 until rsArr.length()) {
                            val s = rsArr.optString(i).trim()
                            if (s.isNotEmpty()) add(s)
                        }
                    }
                }

                YukiAttemptOutcome(
                    result = YukiReplyResult(
                        ok = true,
                        message = resolved.text,
                        expressionId = resolved.expressionId,
                        expressionUrl = resolved.expressionUrl,
                        showExpression = resolved.showExpression,
                        inlineEmojis = finalInlineEmojis,
                        emotion = emotion,
                        spoilerWarning = json.optBoolean("spoiler_warning", false),
                        animeCards = cards,
                        proposedAction = proposedAction,
                        clientActions = clientActions,
                        refreshScopes = refreshScopes,
                        memoryUpdated = json.optBoolean("memory_updated", false),
                        proactiveReason = json.optString("proactive_reason").takeIf { it.isNotBlank() && it != "null" },
                        connectionIssue = YukiConnectionIssue.NONE,
                        isLiveResponse = true
                    ),
                    issue = YukiConnectionIssue.NONE
                )
            }
        } catch (err: Throwable) {
            val issue = classifyExceptionIssue(err)
            YukiAttemptOutcome(
                result = null,
                issue = issue,
                shouldRetry = issue != YukiConnectionIssue.OFFLINE
            )
        }
    }

    private fun buildHonestErrorDetail(errorCode: String, serverError: String, preferredLanguage: String): String {
        val isHinglish = YukiLanguageHelper.normalizeLanguage(preferredLanguage) == "hinglish"
        return when (errorCode) {
            "GEMINI_KEY_REQUIRED" -> if (isHinglish) {
                "Abhi server setup complete nahi hai. Thodi der baad baat karte hain!"
            } else {
                "Server setup isn't finished yet—check back in a bit!"
            }
            "RATE_LIMITED", "QUOTA_EXCEEDED" -> if (isHinglish) {
                "Arey thoda slow down karo! Ek second saans lene do mujhe."
            } else {
                "Whoa, slow down a second—give me a breath before firing the next one."
            }
            "TIMEOUT" -> if (isHinglish) {
                "Hmm, ek second ke liye dhyan bhatak gaya—phir se bolna?"
            } else {
                "Wait, I zoned out for a second—mind saying that again?"
            }
            "UNAUTHORIZED" -> if (isHinglish) {
                "Mujhse baat karne ke liye pehle Anime Universe mein sign in karo."
            } else {
                "Sign in to Anime Universe so we can chat."
            }
            "NETWORK_OFFLINE" -> if (isHinglish) {
                "Abhi internet connection nahi hai — online aate hi baat karte hain."
            } else {
                "Looks like you're offline right now — I'll be right here once you're back online."
            }
            else -> if (isHinglish) {
                "Hmph, ek chhota sa glitch aa gaya. Ek baar phir bolo kya keh rahe the?"
            } else {
                "Hmph, hit a tiny hiccup there. What were you saying?"
            }
        }
    }

    private fun buildOfflineLimitedReply(
        userMessage: String,
        conversationHistory: List<YukiChatMessage>,
        userLibrary: List<AnimeEntity>,
        preferredLanguage: String
    ): YukiReplyResult {
        val raw = userMessage.trim()
        val lower = raw.lowercase(Locale.US)
        val lang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }

        fun finalizeOffline(text: String, emotion: YukiEmotionCategory): YukiReplyResult {
            val (exprId, exprUrl) = pickExpressionForConversation(raw, text, emotion)
            return YukiReplyResult(
                ok = true,
                message = text,
                expressionId = exprId,
                expressionUrl = exprUrl,
                showExpression = false,
                inlineEmojis = emptyMap(),
                emotion = emotion,
                connectionIssue = YukiConnectionIssue.OFFLINE,
                isLiveResponse = false,
                isLimitedOffline = true
            )
        }

        if (Regex("\\b(my list|my library|my watchlist|what am i watching|how many anime|my stats|my favorites|unfinished|meri list|meri watchlist|kya dekh raha|kitne anime|mi lista)\\b").containsMatchIn(lower) ||
            Regex("(मेरी लिस्ट|वॉचलिस्ट|ウォッチリスト)").containsMatchIn(raw)
        ) {
            val watching = userLibrary.filter { it.watchStatusEnum.dbValue == "watching" }
            val completed = userLibrary.filter { it.watchStatusEnum.dbValue == "completed" }
            val topWatch = watching.take(3).joinToString(", ") { item ->
                item.titleEnglish?.takeIf { it.isNotBlank() } ?: item.titleRomaji
            }
            return finalizeOffline(
                YukiLanguageHelper.librarySummaryReply(lang, userLibrary.size, completed.size, topWatch),
                YukiEmotionCategory.THINKING
            )
        }

        val queryWords = lower.split(Regex("[^a-z0-9]+")).filter { it.length >= 4 }
        val matchedSaved = if (queryWords.isNotEmpty()) {
            userLibrary.firstOrNull { item ->
                val titles = listOfNotNull(item.titleEnglish, item.titleRomaji).map { it.lowercase(Locale.US) }
                titles.any { t -> lower.contains(t) || (t.length >= 4 && queryWords.any { w -> t.contains(w) }) }
            }
        } else null
        if (matchedSaved != null) {
            val title = matchedSaved.titleEnglish?.takeIf { it.isNotBlank() } ?: matchedSaved.titleRomaji
            val totalEps = matchedSaved.totalEpisodes ?: 0
            val epText = if (totalEps > 0) "${matchedSaved.watchedEpisodeCount}/$totalEps" else "${matchedSaved.watchedEpisodeCount}"
            val ratingText = matchedSaved.userScore?.takeIf { it > 0 }?.let { score100 ->
                " • Rated ${String.format(Locale.US, "%.1f", score100 / 10.0)}/10"
            }.orEmpty()
            val statusText = matchedSaved.watchStatusEnum.dbValue.replace('_', ' ')
            val cachedReply = when (lang) {
                "hinglish" -> "Tumhari saved list ke hisaab se $title abhi $statusText pe hai ($epText eps$ratingText). Baaki latest details ke liye internet chahiye hoga."
                "hi" -> "तुम्हारी सेव्ड लिस्ट के अनुसार $title अभी $statusText पर है ($epText एपिसोड$ratingText)। बाकी जानकारी के लिए इंटरनेट चाहिए होगा।"
                "ja" -> "保存済みのリストだと『$title』は現在${matchedSaved.watchStatusEnum.dbValue}（$epText 話$ratingText）だよ。詳しい話はネットにつながってからにしようね。"
                "es" -> "Según tu lista guardada, $title está en $statusText ($epText eps$ratingText). Necesito conexión para charlar a fondo."
                else -> "From your saved library, $title is currently $statusText ($epText eps$ratingText). I'll need an internet connection to chat more."
            }
            return finalizeOffline(cachedReply, YukiEmotionCategory.THINKING)
        }

        val offlineMsg = when (lang) {
            "hinglish" -> "Lagta hai internet offline hai — abhi sirf tumhari saved library check kar sakti hoon. Online aate hi baat karte hain!"
            "hi" -> "लगता है इंटरनेट बंद है — अभी सिर्फ़ तुम्हारी सेव्ड लाइब्रेरी देख सकती हूँ। ऑनलाइन आते ही बात करते हैं!"
            "ja" -> "今オフラインみたいだね。保存済みライブラリなら確認できるけど、戻ったらまた話そう！"
            "es" -> "Parece que estás sin conexión ahora mismo. Solo puedo ver tu biblioteca guardada hasta que vuelvas a conectarte."
            else -> "Looks like you're offline right now — I can only check your saved library until you're back online."
        }
        return finalizeOffline(offlineMsg, YukiEmotionCategory.THINKING)
    }

    private fun fetchExpressionsViaRpc(session: AuthSession?): List<YukiExpression>? {
        val token = session?.accessToken ?: AppConfig.supabaseAnonKey
        val req = Request.Builder()
            .url("${AppConfig.supabaseUrl}/rest/v1/rpc/get_yuki_expressions")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer $token")
            .addHeader("Content-Type", "application/json")
            .post("{}".toRequestBody(JSON_MEDIA))
            .build()
        return runCatching {
            client.newCall(req).execute().use { resp ->
                val body = resp.body?.string().orEmpty().trim()
                if (!resp.isSuccessful) return@use null
                val arr = when {
                    body.startsWith("{") -> JSONObject(body).optJSONArray("expressions")
                    body.startsWith("[") -> JSONArray(body)
                    else -> null
                } ?: return@use null
                buildList {
                    for (i in 0 until arr.length()) {
                        val o = arr.optJSONObject(i) ?: continue
                        val id = o.optString("id").trim()
                        val path = o.optString("storage_path").trim()
                        val bucket = o.optString("bucket_name", "yuki_bot_emojis").ifBlank { "yuki_bot_emojis" }
                        if (id.isEmpty() || path.isEmpty()) continue
                        val rawCat = o.optString("category")
                        val category = if (rawCat.isNotBlank() && rawCat != "neutral") {
                            YukiEmotionCategory.fromKey(rawCat)
                        } else {
                            YukiEmotionCategory.inferFromPath(path)
                        }
                        add(
                            YukiExpression(
                                id = id,
                                bucketName = bucket,
                                storagePath = path,
                                fileName = o.optString("file_name", path.substringAfterLast('/')),
                                category = category,
                                mimeType = o.optString("mime_type", "image/png"),
                                url = buildPublicStorageUrl(bucket, path)
                            )
                        )
                    }
                }.takeIf { it.isNotEmpty() }
            }
        }.getOrNull()
    }

    private fun fetchExpressionsViaStorage(session: AuthSession?): List<YukiExpression>? {
        val token = session?.accessToken ?: AppConfig.supabaseAnonKey
        val out = ArrayList<YukiExpression>()
        val seen = HashSet<String>()
        for (bucket in SUPPORTED_BUCKETS) {
            listStoragePrefixRecursive(bucket = bucket, token = token, prefix = "", depth = 0, out = out, seen = seen)
            if (out.isNotEmpty()) break
        }
        return out.takeIf { it.isNotEmpty() }
    }

    private fun listStoragePrefixRecursive(
        bucket: String,
        token: String,
        prefix: String,
        depth: Int,
        out: MutableList<YukiExpression>,
        seen: MutableSet<String>
    ) {
        if (depth > 2) return
        runCatching {
            val payload = JSONObject()
                .put("prefix", prefix)
                .put("limit", 300)
                .put("offset", 0)
                .put("sortBy", JSONObject().put("column", "name").put("order", "asc"))
            val req = Request.Builder()
                .url("${AppConfig.supabaseUrl}/storage/v1/object/list/$bucket")
                .addHeader("apikey", AppConfig.supabaseAnonKey)
                .addHeader("Authorization", "Bearer $token")
                .addHeader("Content-Type", "application/json")
                .post(payload.toString().toRequestBody(JSON_MEDIA))
                .build()
            client.newCall(req).execute().use { resp ->
                val body = resp.body?.string().orEmpty().trim()
                if (!resp.isSuccessful || !body.startsWith("[")) return@use
                val arr = JSONArray(body)
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val name = o.optString("name").trim()
                    if (name.isEmpty() || name.startsWith(".")) continue
                    val fullPath = if (prefix.isBlank()) name else "$prefix/$name"
                    val isFolder = o.isNull("id") && o.isNull("metadata")
                    if (isFolder) {
                        listStoragePrefixRecursive(bucket, token, fullPath.trimEnd('/'), depth + 1, out, seen)
                        continue
                    }
                    val lower = name.lowercase(Locale.US)
                    if (!lower.endsWith(".png") && !lower.endsWith(".webp") && !lower.endsWith(".gif") && !lower.endsWith(".jpg") && !lower.endsWith(".jpeg")) continue
                    val slug = fullPath.substringBeforeLast('.')
                        .lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_").trim('_').ifBlank { "yuki_${out.size}" }
                    if (!seen.add(slug)) continue
                    out.add(
                        YukiExpression(
                            id = slug,
                            bucketName = bucket,
                            storagePath = fullPath,
                            fileName = name.substringAfterLast('/'),
                            category = YukiEmotionCategory.inferFromPath(fullPath),
                            mimeType = o.optJSONObject("metadata")?.optString("mimetype")?.takeIf { it.isNotBlank() } ?: "image/png",
                            url = buildPublicStorageUrl(bucket, fullPath)
                        )
                    )
                }
            }
        }
    }

    private fun buildPublicStorageUrl(bucket: String, path: String): String {
        val base = AppConfig.supabaseUrl.trimEnd('/')
        val encoded = path.trimStart('/').split('/').joinToString("/") { seg ->
            URLEncoder.encode(seg, "UTF-8").replace("+", "%20")
        }
        return "$base/storage/v1/object/public/$bucket/$encoded"
    }

    private fun parseSettingsJson(obj: JSONObject?): YukiUserSettings {
        if (obj == null) return YukiUserSettings()
        return YukiUserSettings(
            enabled = obj.optBoolean("enabled", true),
            proactiveEnabled = obj.optBoolean("proactive_enabled", true),
            notificationsEnabled = obj.optBoolean("notifications_enabled", true),
            remindersEnabled = obj.optBoolean("reminders_enabled", false),
            checkinEnabled = obj.optBoolean("checkin_enabled", false),
            quietHoursStart = obj.optInt("quiet_hours_start", 22).coerceIn(0, 23),
            quietHoursEnd = obj.optInt("quiet_hours_end", 8).coerceIn(0, 23),
            animateExpressions = obj.optBoolean("animate_expressions", true),
            personalityIntensity = YukiPersonalityIntensity.fromKey(obj.optString("personality_intensity", "classic")),
            preferredLanguage = YukiLanguageHelper.normalizeLanguage(obj.optString("preferred_language", ""))
        )
    }

    private fun serializeSettingsJson(s: YukiUserSettings): JSONObject = JSONObject()
        .put("enabled", s.enabled)
        .put("proactive_enabled", s.proactiveEnabled)
        .put("notifications_enabled", s.notificationsEnabled)
        .put("reminders_enabled", s.remindersEnabled)
        .put("checkin_enabled", s.checkinEnabled)
        .put("quiet_hours_start", s.quietHoursStart)
        .put("quiet_hours_end", s.quietHoursEnd)
        .put("animate_expressions", s.animateExpressions)
        .put("personality_intensity", s.personalityIntensity.key)
        .put("preferred_language", s.preferredLanguage)



    private fun persistExpressionsCache(list: List<YukiExpression>, updatedAt: Long) {
        val arr = JSONArray()
        list.forEach { e ->
            arr.put(
                JSONObject()
                    .put("id", e.id)
                    .put("bucket_name", e.bucketName)
                    .put("storage_path", e.storagePath)
                    .put("file_name", e.fileName)
                    .put("category", e.category.key)
                    .put("mime_type", e.mimeType)
                    .put("url", e.url)
            )
        }
        prefs.edit()
            .putString(KEY_EXPR_JSON, arr.toString())
            .putLong(KEY_EXPR_UPDATED_AT, updatedAt)
            .apply()
    }

    private fun parseExpressionsCache(raw: String): List<YukiExpression> {
        val arr = JSONArray(raw)
        return buildList {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id")
                val url = o.optString("url")
                if (id.isBlank() || url.isBlank()) continue
                add(
                    YukiExpression(
                        id = id,
                        bucketName = o.optString("bucket_name", "yuki_bot_emojis"),
                        storagePath = o.optString("storage_path", ""),
                        fileName = o.optString("file_name", ""),
                        category = YukiEmotionCategory.fromKey(o.optString("category")),
                        mimeType = o.optString("mime_type", "image/png"),
                        url = url
                    )
                )
            }
        }
    }
}
