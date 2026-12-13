package com.example.service

import android.content.Context
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.example.config.AppConfig
import com.example.data.local.AnimeEntity
import com.example.model.AuthSession
import com.example.model.CommunityReview
import com.example.model.YukiAnimeCard
import com.example.model.YukiChatMessage
import com.example.model.YukiConversationTurn
import com.example.model.YukiEmotionCategory
import com.example.model.YukiExpression
import com.example.model.YukiLanguageHelper
import com.example.model.YukiMemoryProfile
import com.example.model.YukiPersonalityIntensity
import com.example.model.YukiProposedAction
import com.example.model.YukiReplyResult
import com.example.model.YukiUserSettings
import com.example.model.YukiUserStatePayload
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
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
        private const val EXPR_TTL_MS = 20L * 60L * 1000L
        private const val MAX_PERSISTED_MESSAGES = 40
        private val SUPPORTED_BUCKETS = listOf("yuki_bot_emojis", "yuki-bot-emojis")
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    }

    private val prefs by lazy {
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }
    private val exprMutex = Mutex()
    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(24, TimeUnit.SECONDS)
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
                    add(
                        YukiChatMessage(
                            id = id,
                            isUser = o.optBoolean("is_user", false),
                            text = text,
                            expressionId = o.optString("expression_id", "neutral"),
                            expressionUrl = o.optString("expression_url").takeIf { it.isNotBlank() && it != "null" },
                            emotion = YukiEmotionCategory.fromKey(o.optString("emotion")),
                            spoilerWarning = o.optBoolean("spoiler_warning", false),
                            isProactive = o.optBoolean("is_proactive", false),
                            showLanguagePicker = o.optBoolean("show_language_picker", false),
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
            arr.put(
                JSONObject()
                    .put("id", msg.id)
                    .put("is_user", msg.isUser)
                    .put("text", msg.text)
                    .put("expression_id", msg.expressionId)
                    .put("expression_url", msg.expressionUrl ?: JSONObject.NULL)
                    .put("emotion", msg.emotion.key)
                    .put("spoiler_warning", msg.spoilerWarning)
                    .put("is_proactive", msg.isProactive)
                    .put("show_language_picker", msg.showLanguagePicker)
                    .put("timestamp_ms", msg.timestampMs)
            )
        }
        prefs.edit().putString(KEY_CHAT_HISTORY_JSON, arr.toString()).apply()
    }

    fun clearPersistedMessages() {
        prefs.edit().remove(KEY_CHAT_HISTORY_JSON).apply()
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

    private fun preloadCoreExpressions(list: List<YukiExpression>) {
        if (list.isEmpty()) return
        val loader = context.applicationContext.imageLoader
        val onePerCategory = list.groupBy { it.category }.values.mapNotNull { it.firstOrNull() }.take(21)
        onePerCategory.forEach { expr ->
            val shouldQueue = synchronized(preloadedIds) { preloadedIds.add(expr.id) }
            if (shouldQueue && expr.url.isNotBlank()) {
                val key = "yuki_expr_${expr.id}"
                val req = ImageRequest.Builder(context.applicationContext)
                    .data(expr.url)
                    .memoryCacheKey(key)
                    .diskCacheKey(key)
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

    suspend fun sendMessage(
        session: AuthSession?,
        message: String,
        conversationHistory: List<YukiChatMessage> = emptyList(),
        userLibrary: List<AnimeEntity> = emptyList(),
        communityReviews: List<CommunityReview> = emptyList(),
        intensity: YukiPersonalityIntensity = YukiPersonalityIntensity.CLASSIC,
        preferredLanguage: String = "en"
    ): YukiReplyResult = withContext(Dispatchers.IO) {
        // Refresh expression catalog in background if stale or empty
        val exprStale = cachedExpressions.isEmpty() || (System.currentTimeMillis() - expressionsLoadedAt) >= EXPR_TTL_MS
        if (exprStale) {
            runCatching { loadExpressions(session, forceRefresh = false) }
        }
        val activeLang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }

        // Layer 1: Primary Supabase Edge Function `/functions/v1/yuki-chat` (Gemini API server-side)
        if (session != null && AppConfig.isSupabaseConfigured) {
            val localHour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
            val historyArray = JSONArray()
            conversationHistory
                .filterNot { it.showLanguagePicker }
                .takeLast(18)
                .forEach { m ->
                    historyArray.put(
                        JSONObject()
                            .put("role", if (m.isUser) "user" else "model")
                            .put("text", m.text.take(550))
                    )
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

            val edgeResult = invokeYukiEdgeFunction(session, bodyJson, message)
            if (edgeResult != null) {
                return@withContext edgeResult
            }
        }

        // Layer 2: Context-aware, non-repetitive on-device companion engine + live verified AniList (strictly gated)
        buildSmartLocalYukiReply(
            userMessage = message,
            conversationHistory = conversationHistory,
            userLibrary = userLibrary,
            communityReviews = communityReviews,
            intensity = intensity,
            preferredLanguage = activeLang
        )
    }

    suspend fun checkProactiveTrigger(
        session: AuthSession?,
        sendNotification: Boolean = true,
        preferredLanguage: String = "en"
    ): YukiReplyResult = withContext(Dispatchers.IO) {
        if (session == null || !AppConfig.isSupabaseConfigured) {
            return@withContext YukiReplyResult(ok = true, message = "", skipped = true)
        }
        val localHour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        val bodyJson = JSONObject()
            .put("mode", "proactive")
            .put("local_hour", localHour)
            .put("send_notification", sendNotification)
            .put("preferred_language", YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" })

        invokeYukiEdgeFunction(session, bodyJson, "") ?: YukiReplyResult(ok = true, message = "", skipped = true)
    }

    private fun invokeYukiEdgeFunction(
        session: AuthSession,
        payload: JSONObject,
        userMessage: String
    ): YukiReplyResult? {
        val req = Request.Builder()
            .url("${AppConfig.supabaseUrl}/functions/v1/yuki-chat")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer ${session.accessToken}")
            .addHeader("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA))
            .build()

        return runCatching {
            client.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                if (json?.optBoolean("skipped", false) == true) {
                    return@use YukiReplyResult(ok = true, message = "", skipped = true)
                }
                if (!resp.isSuccessful || json == null || !json.optBoolean("ok", false)) {
                    val code = json?.optString("code").orEmpty()
                    if (code == "RATE_LIMITED" || code == "QUOTA_EXCEEDED") {
                        val (exprId, exprUrl) = pickExpressionForConversation(userMessage, "", YukiEmotionCategory.ANNOYED)
                        return@use YukiReplyResult(
                            ok = false,
                            message = json?.optString("error").orEmpty().ifBlank { "Slow down—give me a minute before firing more messages." },
                            expressionId = exprId,
                            expressionUrl = exprUrl,
                            emotion = YukiEmotionCategory.ANNOYED,
                            errorCode = code
                        )
                    }
                    if (code == "YUKI_DISABLED") {
                        return@use YukiReplyResult(
                            ok = false,
                            message = "You turned me off in Settings! Re-enable Yuki whenever you want to chat.",
                            emotion = YukiEmotionCategory.TSUNDERE,
                            errorCode = code
                        )
                    }
                    return@use null
                }

                val emotion = YukiEmotionCategory.fromKey(json.optString("emotion"))
                val rawReplyText = json.optString("message", "").trim()
                val reqExprId = json.optString("expression", "").trim().ifBlank { null }
                val serverExprUrl = json.optString("expression_url")
                    .takeIf { it.isNotBlank() && it != "null" && it !in brokenUrls }

                val (pickedId, pickedUrl) = if (serverExprUrl != null && reqExprId != null) {
                    recordExpressionUse(reqExprId)
                    reqExprId to serverExprUrl
                } else {
                    pickExpressionForConversation(userMessage, rawReplyText, emotion, reqExprId)
                }

                val replyText = YukiConversationEngine.stripRedundantUnicodeEmojis(rawReplyText, !pickedUrl.isNullOrBlank())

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

                YukiReplyResult(
                    ok = true,
                    message = replyText,
                    expressionId = pickedId,
                    expressionUrl = pickedUrl,
                    emotion = emotion,
                    spoilerWarning = json.optBoolean("spoiler_warning", false),
                    animeCards = cards,
                    proposedAction = proposedAction,
                    memoryUpdated = json.optBoolean("memory_updated", false),
                    proactiveReason = json.optString("proactive_reason").takeIf { it.isNotBlank() && it != "null" }
                )
            }
        }.getOrNull()
    }

    // ------------------------------------------------------------------------
    // CONTEXT-AWARE LOCAL COMPANION ENGINE (Library Actions + Strict Anime Gate)
    // ------------------------------------------------------------------------
    private fun buildSmartLocalYukiReply(
        userMessage: String,
        conversationHistory: List<YukiChatMessage>,
        userLibrary: List<AnimeEntity>,
        communityReviews: List<CommunityReview>,
        intensity: YukiPersonalityIntensity,
        preferredLanguage: String
    ): YukiReplyResult {
        val raw = userMessage.trim()
        val lower = raw.lowercase(Locale.US)
        val lang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }

        // A. Explicit user library / watchlist query (ONLY when user asks!)
        if (Regex("\\b(my list|my library|my watchlist|what am i watching|how many anime|my stats|my favorites|unfinished|meri list|meri watchlist|kya dekh raha|kitne anime|mi lista)\\b").containsMatchIn(lower) ||
            Regex("(मेरी लिस्ट|वॉचलिस्ट|ウォッチリスト)").containsMatchIn(raw)
        ) {
            val watching = userLibrary.filter { it.watchStatusEnum.dbValue == "watching" }
            val completed = userLibrary.filter { it.watchStatusEnum.dbValue == "completed" }
            val topWatch = watching.take(3).joinToString(", ") { item ->
                item.titleEnglish?.takeIf { it.isNotBlank() } ?: item.titleRomaji
            }
            val reply = YukiLanguageHelper.librarySummaryReply(lang, userLibrary.size, completed.size, topWatch)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.THINKING)
            return YukiReplyResult(
                ok = true,
                message = YukiConversationEngine.stripRedundantUnicodeEmojis(reply, !url.isNullOrBlank()),
                expressionId = id,
                expressionUrl = url,
                emotion = YukiEmotionCategory.THINKING
            )
        }

        // B. Explicit add-to-library action request (confirmation-gated)
        val addMatch = Regex("(?:add|put|save)\\s+(.+?)\\s+(?:to\\s+my\\s+(?:list|watchlist|library)|as\\s+(?:watching|completed|plan)|ko\\s+(?:list|watchlist|library))").find(lower)
        if (addMatch != null) {
            val targetQuery = addMatch.groupValues[1].trim()
            val cards = searchVerifiedAniList(targetQuery, null, 1)
            val top = cards.firstOrNull()
            if (top != null) {
                val status = when {
                    lower.contains("watching") -> "watching"
                    lower.contains("completed") -> "completed"
                    else -> "plan_to_watch"
                }
                val reply = YukiLanguageHelper.addFoundReply(lang, top.title)
                val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.HAPPY)
                return YukiReplyResult(
                    ok = true,
                    message = YukiConversationEngine.stripRedundantUnicodeEmojis(reply, !url.isNullOrBlank()),
                    expressionId = id,
                    expressionUrl = url,
                    emotion = YukiEmotionCategory.HAPPY,
                    animeCards = listOf(top),
                    proposedAction = YukiProposedAction(
                        type = "add_to_library",
                        animeId = top.animeId,
                        animeTitle = top.title,
                        status = status,
                        reason = "Add ${top.title} as ${status.replace('_', ' ')}."
                    )
                )
            }
        }

        // C. Delegate conversation comprehension, topic tracking, anti-repetition & tsundere reactions
        val generated = YukiConversationEngine.generateContextualLocalReply(
            userMessage = raw,
            history = conversationHistory,
            intensity = intensity,
            preferredLanguage = lang
        )

        // D. Run live Community + AniList search ONLY when explicit anime discovery intent was detected
        if (generated.shouldSearchAnime) {
            val detectedGenre = generated.detectedGenre
            val searchQuery = generated.animeSearchQuery
            val cards = buildList {
                val commMatches = communityReviews
                    .filter { rev ->
                        val hay = "${rev.animeTitle} ${rev.reviewNotes}".lowercase(Locale.US)
                        (searchQuery.length >= 3 && hay.contains(searchQuery.lowercase(Locale.US))) ||
                            (detectedGenre != null && hay.contains(detectedGenre.lowercase(Locale.US)))
                    }
                    .distinctBy { it.animeId }
                    .take(2)
                commMatches.forEach { rev ->
                    add(
                        YukiAnimeCard(
                            animeId = rev.animeId,
                            title = rev.animeTitle,
                            coverImage = rev.animeCoverImage,
                            summary = rev.reviewNotes.ifBlank { "Community favorite picked by @${rev.username}." }.take(155),
                            genres = listOfNotNull(detectedGenre),
                            ratingStars = rev.rating?.takeIf { it > 0.0 }?.div(2.0),
                            episodes = null,
                            year = null
                        )
                    )
                }
                val needed = 3 - size
                if (needed > 0) {
                    val existingIds = map { it.animeId }.toSet()
                    val anilist = searchVerifiedAniList(
                        search = if (detectedGenre != null && searchQuery.split(" ").size <= 2 && searchQuery.equals(detectedGenre, true)) null else searchQuery.takeIf { it.length >= 2 },
                        genre = detectedGenre,
                        limit = needed + 2
                    )
                    anilist.filter { it.animeId !in existingIds }.take(needed).forEach { add(it) }
                }
            }

            if (cards.isNotEmpty()) {
                val reply = YukiLanguageHelper.discoveryReply(lang, detectedGenre, cards.first().title)
                val emotion = if (cards.size >= 2) YukiEmotionCategory.EXCITED else YukiEmotionCategory.THINKING
                val (id, url) = pickExpressionForConversation(raw, reply, emotion)
                return YukiReplyResult(
                    ok = true,
                    message = YukiConversationEngine.stripRedundantUnicodeEmojis(reply, !url.isNullOrBlank()),
                    expressionId = id,
                    expressionUrl = url,
                    emotion = emotion,
                    animeCards = cards
                )
            }
        }

        val finalText = generated.text.ifBlank {
            "Give me a little more to work with—what specific vibe or angle are you aiming for?"
        }
        val (id, url) = pickExpressionForConversation(raw, finalText, generated.emotion)
        return YukiReplyResult(
            ok = true,
            message = YukiConversationEngine.stripRedundantUnicodeEmojis(finalText, !url.isNullOrBlank()),
            expressionId = id,
            expressionUrl = url,
            emotion = generated.emotion
        )
    }

    private fun searchVerifiedAniList(search: String?, genre: String?, limit: Int): List<YukiAnimeCard> {
        val gql = """
            query(${'$'}search: String, ${'$'}genre: String, ${'$'}perPage: Int) {
              Page(page: 1, perPage: ${'$'}perPage) {
                media(type: ANIME, search: ${'$'}search, genre: ${'$'}genre, sort: [SCORE_DESC, POPULARITY_DESC], isAdult: false) {
                  id
                  title { english romaji }
                  coverImage { large medium }
                  description(asHtml: false)
                  genres
                  averageScore
                  episodes
                  seasonYear
                  format
                }
              }
            }
        """.trimIndent()

        val vars = JSONObject().put("perPage", limit.coerceIn(1, 5))
        if (!search.isNullOrBlank()) vars.put("search", search)
        if (!genre.isNullOrBlank()) vars.put("genre", genre)
        if (search.isNullOrBlank() && genre.isNullOrBlank()) return emptyList()

        val body = JSONObject().put("query", gql).put("variables", vars)
        val req = Request.Builder()
            .url(AppConfig.ANILIST_GRAPHQL_URL)
            .addHeader("Content-Type", "application/json")
            .post(body.toString().toRequestBody(JSON_MEDIA))
            .build()

        return runCatching {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use emptyList()
                val arr = JSONObject(resp.body?.string().orEmpty())
                    .optJSONObject("data")
                    ?.optJSONObject("Page")
                    ?.optJSONArray("media")
                    ?: return@use emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val m = arr.optJSONObject(i) ?: continue
                        val id = m.optInt("id", 0)
                        if (id <= 0) continue
                        val titleObj = m.optJSONObject("title")
                        val title = titleObj?.optString("english")?.takeIf { it.isNotBlank() && it != "null" }
                            ?: titleObj?.optString("romaji")?.takeIf { it.isNotBlank() && it != "null" }
                            ?: continue
                        val coverObj = m.optJSONObject("coverImage")
                        val cover = coverObj?.optString("large")?.takeIf { it.isNotBlank() && it != "null" }
                            ?: coverObj?.optString("medium").orEmpty()
                        val desc = m.optString("description", "")
                            .replace(Regex("<[^>]+>"), " ")
                            .replace(Regex("\\s+"), " ")
                            .trim()
                            .let { if (it.length > 155) it.take(152).trimEnd() + "…" else it }
                        val genresArr = m.optJSONArray("genres")
                        val genres = buildList {
                            if (genresArr != null) {
                                for (g in 0 until genresArr.length()) {
                                    val s = genresArr.optString(g).trim()
                                    if (s.isNotEmpty()) add(s)
                                }
                            }
                        }
                        val score = if (m.isNull("averageScore")) null else m.optInt("averageScore", 0).takeIf { it > 0 }?.let { Math.round((it / 20.0) * 10.0) / 10.0 }
                        val eps = if (m.isNull("episodes")) null else m.optInt("episodes", 0).takeIf { it > 0 }
                        val yr = if (m.isNull("seasonYear")) null else m.optInt("seasonYear", 0).takeIf { it > 0 }
                        add(
                            YukiAnimeCard(
                                animeId = id,
                                title = title,
                                coverImage = cover,
                                summary = desc,
                                genres = genres,
                                ratingStars = score,
                                episodes = eps,
                                year = yr,
                                format = m.optString("format").takeIf { it.isNotBlank() && it != "null" }
                            )
                        )
                    }
                }
            }
        }.getOrDefault(emptyList())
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

    private fun parseMemoryJson(obj: JSONObject?): YukiMemoryProfile {
        if (obj == null) return YukiMemoryProfile()
        fun arrToList(key: String): List<String> {
            val a = obj.optJSONArray(key) ?: return emptyList()
            return buildList {
                for (i in 0 until a.length()) {
                    val v = a.optString(i).trim()
                    if (v.isNotEmpty()) add(v)
                }
            }
        }
        return YukiMemoryProfile(
            favoriteAnime = arrToList("favorite_anime"),
            favoriteGenres = arrToList("favorite_genres"),
            dislikedGenres = arrToList("disliked_genres"),
            favoriteCharacters = arrToList("favorite_characters"),
            previousRecommendations = arrToList("previous_recommendations"),
            ongoingTopics = arrToList("ongoing_topics"),
            conversationPreferences = obj.optString("conversation_preferences", ""),
            moodNote = obj.optString("mood_note", "")
        )
    }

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
