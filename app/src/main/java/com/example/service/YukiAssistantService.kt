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
import com.example.model.YukiEmotionCategory
import com.example.model.YukiExpression
import com.example.model.YukiLanguageHelper
import com.example.model.YukiMemoryProfile
import com.example.model.YukiPersonalityIntensity
import com.example.model.YukiProposedAction
import com.example.model.YukiReplyResult
import com.example.model.YukiUserSettings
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
import java.util.concurrent.TimeUnit

/**
 * Manages Yuki's expression catalog (`yuki_bot_emojis` Supabase Storage bucket with recursive folder scan),
 * secure backend chat/proactive calls (`/functions/v1/yuki-chat`),
 * automatic conversation-aware local fallback (live AniList GraphQL + Community Reviews + User Library)
 * so Yuki never breaks with a "couldn't reach server" wall,
 * and per-user isolated memory & settings (`yuki_user_memory` RPCs).
 *
 * Security: Never holds or sends any Gemini API key on the client.
 */
class YukiAssistantService(private val context: Context) {

    companion object {
        private const val PREFS_NAME = "anime_universe_yuki_cache_v1"
        private const val KEY_EXPR_JSON = "yuki_expressions_json"
        private const val KEY_EXPR_UPDATED_AT = "yuki_expressions_updated_at"
        private const val KEY_SETTINGS_JSON = "yuki_settings_json"
        private const val EXPR_TTL_MS = 30L * 60L * 1000L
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

    @Volatile
    private var lastPickedExpressionId: String? = null

    private val preloadedIds = LinkedHashSet<String>()

    fun readLocalSettings(): YukiUserSettings {
        val raw = prefs.getString(KEY_SETTINGS_JSON, null) ?: return YukiUserSettings()
        return runCatching { parseSettingsJson(JSONObject(raw)) }.getOrDefault(YukiUserSettings())
    }

    fun persistLocalSettings(settings: YukiUserSettings) {
        prefs.edit().putString(KEY_SETTINGS_JSON, serializeSettingsJson(settings).toString()).apply()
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
        if (catalog.isEmpty()) return null
        val target = expressionId?.trim()?.lowercase().orEmpty()
        if (target.isNotEmpty()) {
            catalog.firstOrNull { it.id.equals(target, ignoreCase = true) }?.let { return it.url }
        }
        catalog.firstOrNull { it.category == emotion }?.let { return it.url }
        catalog.firstOrNull { it.category == YukiEmotionCategory.NEUTRAL }?.let { return it.url }
        return catalog.firstOrNull()?.url
    }

    /**
     * Picks the best matching image from the `yuki_bot_emojis` bucket based on
     * conversation keywords + detected emotion category, avoiding immediate repeats when alternatives exist.
     */
    fun pickExpressionForConversation(
        userMessage: String,
        replyText: String,
        emotion: YukiEmotionCategory,
        preferredId: String? = null,
        catalog: List<YukiExpression> = cachedExpressions
    ): Pair<String, String?> {
        if (catalog.isEmpty()) return emotion.key to null
        val pref = preferredId?.trim()?.lowercase().orEmpty()
        if (pref.isNotEmpty()) {
            catalog.firstOrNull { it.id.equals(pref, ignoreCase = true) }?.let {
                lastPickedExpressionId = it.id
                return it.id to it.url
            }
        }

        val combinedTokens = (userMessage + " " + replyText).lowercase()
            .split(Regex("[^a-z0-9]+"))
            .filter { it.length >= 3 }
            .toSet()

        val catPool = catalog.filter { it.category == emotion }.ifEmpty {
            val related = when (emotion) {
                YukiEmotionCategory.TSUNDERE -> listOf(YukiEmotionCategory.ANNOYED, YukiEmotionCategory.SARCASTIC, YukiEmotionCategory.EMBARRASSED)
                YukiEmotionCategory.LAUGHING -> listOf(YukiEmotionCategory.HAPPY, YukiEmotionCategory.SARCASTIC)
                YukiEmotionCategory.CELEBRATING -> listOf(YukiEmotionCategory.HAPPY, YukiEmotionCategory.LAUGHING)
                YukiEmotionCategory.ANGRY -> listOf(YukiEmotionCategory.ANNOYED, YukiEmotionCategory.TSUNDERE)
                YukiEmotionCategory.WORRIED -> listOf(YukiEmotionCategory.SAD, YukiEmotionCategory.NEUTRAL)
                YukiEmotionCategory.CONFUSED -> listOf(YukiEmotionCategory.THINKING, YukiEmotionCategory.SURPRISED)
                else -> listOf(YukiEmotionCategory.NEUTRAL)
            }
            related.firstNotNullOfOrNull { alt -> catalog.filter { it.category == alt }.takeIf { it.isNotEmpty() } }
                ?: catalog
        }

        // Score candidates by filename keyword overlap with conversation context and variety
        val scored = catPool.map { expr ->
            val slugTokens = (expr.id + "_" + expr.storagePath).lowercase()
                .split(Regex("[^a-z0-9]+"))
                .filter { it.length >= 3 }
            var score = slugTokens.count { it in combinedTokens } * 4
            if (expr.id == lastPickedExpressionId && catPool.size > 1) score -= 5
            expr to score
        }.sortedByDescending { it.second }

        val topScore = scored.first().second
        val topCandidates = scored.filter { it.second == topScore }.map { it.first }
        val seed = (userMessage.hashCode() * 31 + replyText.length).let { if (it < 0) -it else it }
        val chosen = topCandidates[seed % topCandidates.size]
        lastPickedExpressionId = chosen.id
        return chosen.id to chosen.url
    }

    private fun preloadCoreExpressions(list: List<YukiExpression>) {
        if (list.isEmpty()) return
        val loader = context.applicationContext.imageLoader
        val onePerCategory = list.groupBy { it.category }.values.mapNotNull { it.firstOrNull() }.take(15)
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

    suspend fun fetchUserState(session: AuthSession): Result<Pair<YukiMemoryProfile, YukiUserSettings>> =
        withContext(Dispatchers.IO) {
            if (!AppConfig.isSupabaseConfigured) {
                return@withContext Result.success(YukiMemoryProfile() to readLocalSettings())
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
                    if (!resp.isSuccessful) {
                        return@runCatching YukiMemoryProfile() to readLocalSettings()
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
                    profile to mergedSettings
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
                        val merged = parseSettingsJson(JSONObject(body))
                        persistLocalSettings(merged)
                        merged
                    } else {
                        settings
                    }
                }
            }
        }

    suspend fun clearMemory(session: AuthSession): Result<Unit> = withContext(Dispatchers.IO) {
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
        userLibrary: List<AnimeEntity> = emptyList(),
        communityReviews: List<CommunityReview> = emptyList(),
        intensity: YukiPersonalityIntensity = YukiPersonalityIntensity.CLASSIC,
        preferredLanguage: String = "en"
    ): YukiReplyResult = withContext(Dispatchers.IO) {
        if (cachedExpressions.isEmpty()) {
            runCatching { loadExpressions(session, forceRefresh = false) }
        }
        val activeLang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }

        // Layer 1: Primary Supabase Edge Function `/functions/v1/yuki-chat` (Gemini API server-side)
        if (session != null && AppConfig.isSupabaseConfigured) {
            val localHour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
            val bodyJson = JSONObject()
                .put("mode", "chat")
                .put("message", message.take(1200))
                .put("local_hour", localHour)
                .put("preferred_language", activeLang)

            val edgeResult = invokeYukiEdgeFunction(session, bodyJson, message)
            if (edgeResult != null) {
                return@withContext edgeResult
            }
        }

        // Layer 2: Seamless On-Device Conversational + Live AniList + Community Reviews + Watchlist Fallback
        // Guarantees Yuki NEVER breaks with a "couldn't reach server" error even before Edge Function deployment
        buildSmartLocalYukiReply(
            userMessage = message,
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
                            message = json?.optString("error").orEmpty().ifBlank { "Whoa, slow down! Give me a second to catch my breath." },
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
                    // For 404 / 5xx / GEMINI_KEY_REQUIRED / undeployed function, return null so smart fallback answers seamlessly
                    return@use null
                }

                val emotion = YukiEmotionCategory.fromKey(json.optString("emotion"))
                val replyText = json.optString("message", "").trim()
                val reqExprId = json.optString("expression", "").trim().ifBlank { null }
                val serverExprUrl = json.optString("expression_url").takeIf { it.isNotBlank() && it != "null" }
                val (pickedId, pickedUrl) = if (serverExprUrl != null && reqExprId != null) {
                    lastPickedExpressionId = reqExprId
                    reqExprId to serverExprUrl
                } else {
                    pickExpressionForConversation(userMessage, replyText, emotion, reqExprId)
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
    // SMART LOCAL FALLBACK ENGINE (Conversation-Aware + Live AniList + Library)
    // ------------------------------------------------------------------------
    private fun buildSmartLocalYukiReply(
        userMessage: String,
        userLibrary: List<AnimeEntity>,
        communityReviews: List<CommunityReview>,
        intensity: YukiPersonalityIntensity,
        preferredLanguage: String
    ): YukiReplyResult {
        val raw = userMessage.trim()
        val lower = raw.lowercase(Locale.US)
        val isSpicy = intensity == YukiPersonalityIntensity.SPICY
        val isMild = intensity == YukiPersonalityIntensity.MILD
        val lang = YukiLanguageHelper.normalizeLanguage(preferredLanguage).ifBlank { "en" }

        // 1. Serious / emotional distress — drop tsundere act, respond gently
        if (Regex("\\b(sad|depressed|lonely|anxious|stressed|rough day|bad day|crying|overwhelmed|exhausted|hurt|burnout|tired of|udaas|dukh|dukhi|akela|tension|mood off|bura din|thak gaya|thak gayi|triste|cansado)\\b").containsMatchIn(lower) ||
            Regex("(उदास|दुखी|तनाव|थक गया|つらい|悲しい|疲れた)").containsMatchIn(raw)
        ) {
            val reply = YukiLanguageHelper.distressReply(lang)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.WORRIED)
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.WORRIED)
        }

        // 2. Apology — soften gracefully
        if (Regex("\\b(sorry|apologize|my bad|forgive me|didnt mean|didn't mean|maaf|galti|perdon|perdón|lo siento|gomen)\\b").containsMatchIn(lower) ||
            Regex("(माफ़|माफ|गलती|ごめん|すみません)").containsMatchIn(raw)
        ) {
            val reply = YukiLanguageHelper.apologyReply(lang)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.EMBARRASSED)
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.EMBARRASSED)
        }

        // 3. Compliment — blush & flustered tsundere reaction
        if (Regex("\\b(cute|pretty|smart|best|love you|adorable|awesome|sweet|amazing|thank you|thanks|you're great|youre great|good job|pyari|mast ho|shukriya|dhanyawad|bahut achhi|accha kaam|gracias|genial|kawaii|arigatou)\\b").containsMatchIn(lower) ||
            Regex("(शुक्रिया|धन्यवाद|प्यारी|बढ़िया|かわいい|ありがとう|すごい)").containsMatchIn(raw)
        ) {
            val reply = YukiLanguageHelper.complimentReply(lang, isMild)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.EMBARRASSED)
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.EMBARRASSED)
        }

        // 4. Provocation / insult — mildly annoyed/defensive, never abusive
        if (Regex("\\b(dumb|stupid|useless|annoying|shut up|idiot|hate you|worst|boring|trash|pagal|bewakoof|bakwas|bekar|chup|tonto|aburrido|baka)\\b").containsMatchIn(lower) ||
            Regex("(बेवकूफ|बकवास|चुप|バカ|うるさい)").containsMatchIn(raw)
        ) {
            val reply = YukiLanguageHelper.provocationReply(lang, isSpicy)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.ANNOYED)
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.ANNOYED)
        }

        // 5. Laughter / jokes
        if (Regex("\\b(haha|hehe|lol|lmao|rofl|funny|joke|hilarious|jaja|hahaha|mazaak|hasna)\\b").containsMatchIn(lower) ||
            Regex("(हाहा|मज़ाक|笑|ww+)").containsMatchIn(raw)
        ) {
            val reply = YukiLanguageHelper.laughterReply(lang)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.LAUGHING)
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.LAUGHING)
        }

        // 6. Sleepy / late-night vibe
        if (Regex("\\b(sleepy|good night|goodnight|gn|bedtime|cant sleep|can't sleep|late night|neend|so jao|shubh ratri|buenas noches|oyasumi)\\b").containsMatchIn(lower) ||
            Regex("(नींद|शुभ रात्रि|眠い|おやすみ)").containsMatchIn(raw)
        ) {
            val reply = YukiLanguageHelper.sleepyReply(lang)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.SLEEPY)
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.SLEEPY)
        }

        // 7. Pure greeting
        if (Regex("^(hi+|hey+|hello+|yo+|sup|hola|ohayo|konnichiwa|good morning|good evening|whats up|what's up|namaste|namaskar|kya haal|kaise ho|kaisi ho|aur batao|hii+|heyy+)[!?. ]*$").matches(lower) ||
            Regex("^(नमस्ते|हेलो|हाय|कैसी हो|おはよう|こんにちは|やあ)[!！?？。 ]*$").matches(raw)
        ) {
            val watching = userLibrary.firstOrNull { it.watchStatusEnum.dbValue == "watching" }
            val watchingTitle = watching?.let { it.titleEnglish?.takeIf { t -> t.isNotBlank() } ?: it.titleRomaji }
            val reply = YukiLanguageHelper.greetingReply(lang, watchingTitle)
            val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.TSUNDERE)
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.TSUNDERE)
        }

        // 8. User asking about their own library / watchlist / stats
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
            return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.THINKING)
        }

        // 9. Library action request (add to watchlist) — verify via AniList first & require confirmation!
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
                    message = reply,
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

        // 10. Anime discovery / recommendation / question — query real Community + AniList GraphQL live!
        val detectedGenre = detectAniListGenre(lower)
        val searchQuery = extractAnimeSearchQuery(raw)
        val cards = buildList {
            // Priority 1: Check matching Community reviews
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
            // Priority 2: Verified AniList GraphQL results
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
            val topTitle = cards.first().title
            val reply = YukiLanguageHelper.discoveryReply(lang, detectedGenre, topTitle)
            val emotion = if (cards.size >= 2) YukiEmotionCategory.HAPPY else YukiEmotionCategory.THINKING
            val (id, url) = pickExpressionForConversation(raw, reply, emotion)
            return YukiReplyResult(
                ok = true,
                message = reply,
                expressionId = id,
                expressionUrl = url,
                emotion = emotion,
                animeCards = cards
            )
        }

        // General natural conversational response
        val reply = YukiLanguageHelper.generalFallbackReply(lang, lower.endsWith("?") || raw.endsWith("？"))
        val (id, url) = pickExpressionForConversation(raw, reply, YukiEmotionCategory.CONFUSED)
        return YukiReplyResult(ok = true, message = reply, expressionId = id, expressionUrl = url, emotion = YukiEmotionCategory.CONFUSED)
    }

    private fun detectAniListGenre(lower: String): String? = when {
        Regex("\\b(romance|romcom|love|dating|shoujo|pyar|pyaar|romantic)\\b").containsMatchIn(lower) -> "Romance"
        Regex("\\b(isekai|fantasy|magic|dungeon|demon lord|sword|jadui|jaadu)\\b").containsMatchIn(lower) -> "Fantasy"
        Regex("\\b(action|fight|shonen|shounen|battle|overpowered|op mc|ladai|fighting)\\b").containsMatchIn(lower) -> "Action"
        Regex("\\b(comedy|funny|hilarious|parody|hasane|mazaak|komedi)\\b").containsMatchIn(lower) -> "Comedy"
        Regex("\\b(thriller|psychological|mind games|dark|suspense|dimag)\\b").containsMatchIn(lower) -> "Psychological"
        Regex("\\b(mystery|detective|crime|rahasya)\\b").containsMatchIn(lower) -> "Mystery"
        Regex("\\b(horror|scary|gore|creepy|darawna|bhoot)\\b").containsMatchIn(lower) -> "Horror"
        Regex("\\b(sci-fi|scifi|cyberpunk|space|mecha|future)\\b").containsMatchIn(lower) -> "Sci-Fi"
        Regex("\\b(slice of life|cozy|chill|wholesome|relaxing|healing|sukoon|shaant)\\b").containsMatchIn(lower) -> "Slice of Life"
        Regex("\\b(sports|basketball|volleyball|football|soccer|boxing|khel)\\b").containsMatchIn(lower) -> "Sports"
        Regex("\\b(drama|emotional|sad|cry|tearjerker|rona)\\b").containsMatchIn(lower) -> "Drama"
        Regex("\\b(adventure|journey|quest|safar)\\b").containsMatchIn(lower) -> "Adventure"
        Regex("\\b(supernatural|ghost|spirit|vampire)\\b").containsMatchIn(lower) -> "Supernatural"
        else -> null
    }

    private fun extractAnimeSearchQuery(raw: String): String {
        val cleaned = raw
            .replace(Regex("(?i)\\b(please|pls|can you|could you|recommend|suggest|find|give|tell|me|some|good|best|top|great|an|a|the|anime|animes|show|shows|series|to|watch|like|similar|with|about|something|anything|want|looking|for|yuki|koi|accha|achha|acha|batao|bata|dekhna|dekhu|hai|mujhe|bhai|yaar|mast|badhiya|badiya|wala|wali|ka|ki|ke|mein|me|se|ek|do|karo|recomienda|ver|quiero)\\b"), " ")
            .replace(Regex("[^a-zA-Z0-9\\s-]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        return cleaned.take(60)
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
                        add(
                            YukiExpression(
                                id = id,
                                bucketName = bucket,
                                storagePath = path,
                                fileName = o.optString("file_name", path.substringAfterLast('/')),
                                category = YukiEmotionCategory.fromKey(o.optString("category")),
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
            remindersEnabled = obj.optBoolean("reminders_enabled", true),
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
