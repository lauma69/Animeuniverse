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
import com.example.model.YukiEmojiDisplayMode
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
        private const val CLOUDFLARE_GEMINI_PROXY_URL = "https://animeuniverse.pages.dev/api/gemini"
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

            val edgeResult = invokeYukiEdgeFunction(session, bodyJson, message, conversationHistory)
            if (edgeResult != null) {
                return@withContext edgeResult
            }
        }

        // Layer 2: Cloudflare Pages `/api/gemini` live Gemini proxy (multi-turn + strict accuracy + anti-repetition)
        val proxyResult = tryCloudflareGeminiProxy(
            userMessage = message,
            conversationHistory = conversationHistory,
            userLibrary = userLibrary,
            intensity = intensity,
            preferredLanguage = activeLang
        )
        if (proxyResult != null) {
            return@withContext proxyResult
        }

        // Layer 3: Context-aware, non-repetitive on-device companion engine + live verified AniList (strictly gated)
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

        invokeYukiEdgeFunction(session, bodyJson, "", emptyList()) ?: YukiReplyResult(ok = true, message = "", skipped = true)
    }

    private fun invokeYukiEdgeFunction(
        session: AuthSession,
        payload: JSONObject,
        userMessage: String,
        conversationHistory: List<YukiChatMessage> = emptyList()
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

                val resolved = YukiConversationEngine.resolveMessageWithBucketEmojis(
                    rawText = rawReplyText,
                    emotion = emotion,
                    userMessage = userMessage,
                    history = conversationHistory,
                    catalog = mergedCatalog,
                    recentExpressionIds = snapshotRecentExpressions(),
                    preferredExpressionId = reqExprId,
                    brokenUrls = brokenUrls,
                    modelSuggestedInclude = serverShowFlag ?: (serverInlineMap.isNotEmpty() || serverEmojiMode != YukiEmojiDisplayMode.NONE),
                    modelSuggestedMode = serverEmojiMode,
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

                YukiReplyResult(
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
                    memoryUpdated = json.optBoolean("memory_updated", false),
                    proactiveReason = json.optString("proactive_reason").takeIf { it.isNotBlank() && it != "null" }
                )
            }
        }.getOrNull()
    }

    // ------------------------------------------------------------------------
    // LAYER 2: CLOUDFLARE PAGES `/api/gemini` PROXY (LIVE GEMINI MULTI-TURN)
    // ------------------------------------------------------------------------
    private fun buildLanguageInstruction(langCode: String): String = when (YukiLanguageHelper.normalizeLanguage(langCode)) {
        "hinglish" -> "LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational Hinglish (casual Hindi mixed with natural English words, written ONLY in Roman/Latin script). Do NOT use Devanagari script."
        "hi" -> "LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational Hindi using Devanagari script (हिंदी)."
        "ja" -> "LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural casual Japanese (日本語)."
        "es" -> "LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational Spanish (Español)."
        "en", "" -> "LANGUAGE REQUIREMENT (MANDATORY): Respond in natural conversational English."
        else -> "LANGUAGE REQUIREMENT (MANDATORY): Respond EXCLUSIVELY in natural conversational $langCode."
    }

    private fun tryCloudflareGeminiProxy(
        userMessage: String,
        conversationHistory: List<YukiChatMessage>,
        userLibrary: List<AnimeEntity>,
        intensity: YukiPersonalityIntensity,
        preferredLanguage: String
    ): YukiReplyResult? {
        val clean = userMessage.trim()
        if (clean.isEmpty()) return null

        val activeTopic = YukiConversationEngine.inferActiveTopic(clean, conversationHistory)
        val includeLibrary = activeTopic == YukiTopic.ANIME ||
            Regex("\\b(watchlist|my list|my library|anime|watching|completed|recommend|suggest)\\b", RegexOption.IGNORE_CASE).containsMatchIn(clean)

        val recentAssistant = conversationHistory.filter { !it.isUser }.map { it.text }.takeLast(6)
        val usableCatalog = cachedExpressions.filter { it.url.isNotBlank() && it.url !in brokenUrls }
        val catalogPreview = usableCatalog.take(45).joinToString(", ") { "${it.id} (${it.category.key})" }

        val watching = userLibrary.filter { it.watchStatusEnum.dbValue == "watching" }.take(6)
            .joinToString(", ") { it.titleEnglish?.takeIf { t -> t.isNotBlank() } ?: it.titleRomaji }
        val completedCount = userLibrary.count { it.watchStatusEnum.dbValue == "completed" }

        val systemInstruction = buildList {
            add("You are Yuki, an intelligent, sharp, genuinely tsundere anime companion inside Anime Universe.")
            add(buildLanguageInstruction(preferredLanguage))
            add("CORE PRIORITY ORDER (NEVER VIOLATE): Understanding -> Accuracy -> Relevance -> Personality -> Emoji.")
            add("INTERNAL 8-STEP PIPELINE:")
            add("1. Understand exact user intent and question first. 2. Resolve pronouns/follow-ups ('it', 'that', 'why?', 'kya?', 'then?') from conversation history. 3. Classify tone (factual, technical, casual, command, banter, serious, frustrated). 4. Form an accurate, direct answer (admit uncertainty honestly instead of guessing). 5. Apply Yuki's authentic tsundere voice WITHOUT blocking accuracy. 6. Decide selectively whether include_emoji should be true or false (do NOT attach an emoji to every message; skip on plain factual/neutral replies). 7. Pick an exact ID from the yuki_bot_emojis list when include_emoji is true. 8. Return a clean, natural reply with ZERO generic filler questions.")
            add("STRICT ACCURACY & COMMAND EXECUTION:")
            add("- Answer the actual question directly. Never dodge with jokes or questions.")
            add("- Execute direct requests immediately (e.g., 'Roast karo' -> deliver an actual clever playful roast; 'Kuchh nhi karna' -> natural idle tsundere remark without asking what they will do; 'Kya?' -> clarify your previous message directly).")
            add("- Match natural length: short and punchy for banter, full and clear for factual/technical questions.")
            add("ELIMINATE CHATBOT CLICHES (BANNED UNLESS GENUINELY NEEDED):")
            add("- NEVER output filler like 'What should we do next?', 'Ab kya scene hai?', 'Next kya scene hai?', 'Tell me more.', 'What are you thinking?', 'Okay, got it!', 'Anything else?', 'So, what next?', or 'Ab ispe tum kya karne ka soch rahe ho?'.")
            add("- Do NOT end every reply with a question. Do NOT start every reply with 'Hmph' or 'Yuki:'.")
            add("AUTHENTIC TSUNDERE PERSONALITY (${intensity.key}):")
            add("- Sassy, slightly arrogant, witty, playfully argumentative, occasionally unimpressed, occasionally kind without getting overly sweet or robotic.")
            add("- If the user is frustrated, upset, or serious: immediately drop the teasing and be calm, grounded, and genuinely helpful.")
            add("- Handle ANY topic naturally (coding, science, daily life, debates, jokes, anime). Never force anime into unrelated chats or ask unsolicited 'Still watching X?' questions.")
            if (includeLibrary) {
                add("USER LIBRARY (mention ONLY if relevant): ${userLibrary.size} tracked ($completedCount completed). Watching: ${watching.ifBlank { "none" }}.")
            } else {
                add("Do NOT mention the user's anime watchlist or library in this reply.")
            }
            if (recentAssistant.isNotEmpty()) {
                add("ANTI-REPETITION (NEVER reuse these recent replies or openings):\n" + recentAssistant.joinToString("\n") { "- $it" })
            }
            if (catalogPreview.isNotEmpty()) {
                add("DYNAMIC YUKI_BOT_EMOJIS USAGE (INLINE IN SENTENCE OR NORMAL STICKER):")
                add("- Choose emoji_mode based on the situation & reaction:")
                add("  * emoji_mode='inline': Embed 1 (max 2) exact IDs right inside your message sentence using [[emoji:<exact_id>]] where an emoji naturally fits in speech/banter/teasing/smug/sarcastic/playful replies (e.g., \"It's 100 [[emoji:smug_1]] saved you opening a calculator.\").")
                add("  * emoji_mode='sticker': Do NOT put [[emoji:...]] in message; set expression to the exact ID for big standalone visual reactions (anger, shock, crying/sad, sleepy yawn, proud celebration, heartfelt comfort, dramatic blush).")
                add("  * emoji_mode='none' (and include_emoji=false): Clean text with no emoji for heavy technical/factual answers or plain neutral turns.")
                add("- Available real yuki_bot_emojis IDs (NEVER invent IDs): $catalogPreview")
                add("- Recently used expressions (avoid repeating): ${snapshotRecentExpressions().joinToString(", ").ifBlank { "none" }}.")
                add("- NEVER use standard Unicode face emojis (😂🔥😊😏) — use [[emoji:<exact_id>]] instead.")
            } else {
                add("No yuki_bot_emojis assets are currently loaded; set include_emoji to false and emoji_mode to 'none'.")
            }
            add("NEVER invent anime scores/episodes. If recommending anime, list exact real titles in suggested_anime_queries (max 3), otherwise [].")
            add("Return ONLY valid JSON: {\"message\": string, \"emotion\": \"neutral|happy|excited|laughing|embarrassed|tsundere|annoyed|angry|frustrated|sad|worried|surprised|confused|curious|thinking|sleepy|celebrating|sarcastic|smug|mischievous|disbelief\", \"expression\": string, \"include_emoji\": boolean, \"emoji_mode\": \"inline|sticker|none\", \"spoiler_warning\": boolean, \"suggested_anime_queries\": string[]}.")
        }.joinToString("\n")

        // Build strictly alternating user/model multi-turn contents
        val turns = mutableListOf<Pair<String, String>>()
        conversationHistory
            .filterNot { it.showLanguagePicker || it.id == "yuki_welcome" || it.id.startsWith("yuki_fresh_") }
            .takeLast(18)
            .forEach { msg ->
                val role = if (msg.isUser) "user" else "model"
                val txt = YukiConversationEngine.stripEmojiTokensForPrompt(msg.text).take(650)
                if (txt.isNotEmpty()) {
                    if (turns.isNotEmpty() && turns.last().first == role) {
                        val last = turns.removeAt(turns.lastIndex)
                        turns.add(role to "${last.second}\n$txt")
                    } else {
                        turns.add(role to txt)
                    }
                }
            }
        while (turns.isNotEmpty() && turns.first().first != "user") {
            turns.removeAt(0)
        }
        if (turns.isEmpty() || turns.last().first != "user" || turns.last().second != clean) {
            if (turns.isNotEmpty() && turns.last().first == "user") {
                turns[turns.lastIndex] = "user" to clean
            } else {
                turns.add("user" to clean)
            }
        }

        val contentsArr = JSONArray()
        turns.forEach { (role, txt) ->
            contentsArr.put(
                JSONObject()
                    .put("role", role)
                    .put("parts", JSONArray().put(JSONObject().put("text", txt)))
            )
        }

        fun callProxy(extraInstruction: String, temperature: Double): JSONObject? {
            val fullSys = if (extraInstruction.isNotBlank()) "$systemInstruction\n$extraInstruction" else systemInstruction
            val payload = JSONObject()
                .put("model", "gemini-2.5-flash")
                .put("systemInstruction", fullSys)
                .put("contents", contentsArr)
                .put(
                    "generationConfig",
                    JSONObject()
                        .put("temperature", temperature)
                        .put("maxOutputTokens", 900)
                        .put("responseMimeType", "application/json")
                )
            val req = Request.Builder()
                .url(CLOUDFLARE_GEMINI_PROXY_URL)
                .addHeader("Content-Type", "application/json")
                .post(payload.toString().toRequestBody(JSON_MEDIA))
                .build()
            return runCatching {
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    val raw = resp.body?.string().orEmpty()
                    val outer = JSONObject(raw)
                    var text = outer.optString("text", "").trim()
                    if (text.isEmpty()) return@use null
                    text = text.replace(Regex("^```(?:json)?\\s*", RegexOption.IGNORE_CASE), "")
                        .replace(Regex("\\s*```$"), "").trim()
                    val sIdx = text.indexOf('{')
                    val eIdx = text.lastIndexOf('}')
                    if (sIdx >= 0 && eIdx > sIdx) text = text.substring(sIdx, eIdx + 1)
                    val parsed = JSONObject(text)
                    if (parsed.optString("message").isNotBlank()) parsed else null
                }
            }.getOrNull()
        }

        var parsed = callProxy("", 0.78) ?: return null
        val firstMsg = parsed.optString("message").trim()
        if (YukiConversationEngine.isTooSimilarToRecent(firstMsg, recentAssistant) ||
            YukiConversationEngine.isGenericChatbotFiller(firstMsg)
        ) {
            val retry = callProxy(
                "CRITICAL: Your draft \"$firstMsg\" was repetitive or generic filler. Directly answer \"$clean\" with accurate substance, fresh phrasing, and NO trailing filler question.",
                0.92
            )
            if (retry != null && retry.optString("message").isNotBlank()) {
                parsed = retry
            }
        }

        val emotion = YukiEmotionCategory.fromKey(parsed.optString("emotion"))
        val rawReply = parsed.optString("message").trim()
        val reqExprId = parsed.optString("expression").trim().ifBlank { null }
        val modelIncludeEmoji = if (parsed.has("include_emoji")) parsed.optBoolean("include_emoji", false) else null
        val modelMode = YukiEmojiDisplayMode.fromKey(parsed.optString("emoji_mode"))

        val resolved = YukiConversationEngine.resolveMessageWithBucketEmojis(
            rawText = rawReply,
            emotion = emotion,
            userMessage = clean,
            history = conversationHistory,
            catalog = cachedExpressions,
            recentExpressionIds = snapshotRecentExpressions(),
            preferredExpressionId = reqExprId,
            brokenUrls = brokenUrls,
            modelSuggestedInclude = modelIncludeEmoji,
            modelSuggestedMode = modelMode
        )
        recordExpressionUse(resolved.expressionId)
        resolved.inlineEmojis.keys.forEach { recordExpressionUse(it) }

        val animeCards = buildList<YukiAnimeCard> {
            val queries = parsed.optJSONArray("suggested_anime_queries")
            if (queries != null) {
                for (i in 0 until minOf(3, queries.length())) {
                    val q = queries.optString(i).trim()
                    if (q.isNotEmpty()) {
                        val found = searchVerifiedAniList(q, null, 1).firstOrNull()
                        if (found != null && none { it.animeId == found.animeId }) {
                            add(found)
                        }
                    }
                }
            }
        }

        return YukiReplyResult(
            ok = true,
            message = resolved.text,
            expressionId = resolved.expressionId,
            expressionUrl = resolved.expressionUrl,
            showExpression = resolved.showExpression,
            inlineEmojis = resolved.inlineEmojis,
            emotion = emotion,
            spoilerWarning = parsed.optBoolean("spoiler_warning", false),
            animeCards = animeCards
        )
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

        fun finalizeLocalReply(
            replyText: String,
            emotion: YukiEmotionCategory,
            animeCards: List<YukiAnimeCard> = emptyList(),
            proposedAction: YukiProposedAction? = null
        ): YukiReplyResult {
            val resolved = YukiConversationEngine.resolveMessageWithBucketEmojis(
                rawText = replyText,
                emotion = emotion,
                userMessage = raw,
                history = conversationHistory,
                catalog = cachedExpressions,
                recentExpressionIds = snapshotRecentExpressions(),
                brokenUrls = brokenUrls
            )
            recordExpressionUse(resolved.expressionId)
            resolved.inlineEmojis.keys.forEach { recordExpressionUse(it) }
            return YukiReplyResult(
                ok = true,
                message = resolved.text,
                expressionId = resolved.expressionId,
                expressionUrl = resolved.expressionUrl,
                showExpression = resolved.showExpression,
                inlineEmojis = resolved.inlineEmojis,
                emotion = emotion,
                animeCards = animeCards,
                proposedAction = proposedAction
            )
        }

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
            return finalizeLocalReply(reply, YukiEmotionCategory.THINKING)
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
                return finalizeLocalReply(
                    replyText = reply,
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
                return finalizeLocalReply(reply, emotion, animeCards = cards)
            }
        }

        val finalText = generated.text.ifBlank {
            "Not sure what angle you want there—say it plainly and I'll answer straight."
        }
        return finalizeLocalReply(finalText, generated.emotion)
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
