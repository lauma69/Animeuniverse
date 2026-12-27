package com.example.service

import android.content.Context
import com.example.config.AppConfig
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
import java.io.File
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

data class RatingReactionItem(
    val id: String,
    val bucketName: String,
    val storagePath: String,
    val fileName: String,
    val mimeType: String,
    val url: String
) {
    val slug: String = fileName.substringBeforeLast('.').lowercase(Locale.US)
        .replace(Regex("[^a-z0-9]+"), "_").trim('_')
    val compact: String = slug.replace("_", "")
    val ext: String = fileName.substringAfterLast('.', "").lowercase(Locale.US)
    val isAnimatedImage: Boolean = ext in setOf("gif", "webp", "apng")
    val isVideo: Boolean = ext in setOf("mp4", "webm", "mov", "m4v")
}

data class ResolvedReactionMedia(
    val item: RatingReactionItem,
    val localFile: File
)

/**
 * Discovers uploaded mood/tier clips from the Supabase Storage `rating_reaction` bucket
 * (`get_rating_reactions` RPC + folder-aware storage fallback) and caches each file
 * strictly ONCE onto local disk (`cacheDir/rating_reactions/`).
 *
 * Nonstop looping playback reads purely from the local [File] -> 0 Supabase egress on loops,
 * slider scrubs, modal re-opens, or app restarts.
 */
object RatingReactionVideoStore {
    private const val PREFS_NAME = "anime_universe_rating_reactions_v2"
    private const val KEY_MANIFEST_JSON = "manifest_json"
    private const val KEY_MANIFEST_AT = "manifest_at"
    private const val MANIFEST_TTL_MS = 7L * 24L * 60L * 60L * 1000L // 7 days when non-empty
    private const val EMPTY_TTL_MS = 5L * 60L * 1000L // 5m in-memory only when empty/pending
    private val BUCKET_CANDIDATES = listOf("Rating_reaction", "rating_reaction", "Rating_Reaction", "rating-reaction")
    private val SUPPORTED_EXTS = setOf("mp4", "webm", "mov", "m4v", "gif", "webp", "apng")
    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

    private val manifestMutex = Mutex()
    private val downloadLocks = ConcurrentHashMap<String, Mutex>()
    private val failedUrls = ConcurrentHashMap.newKeySet<String>()

    @Volatile
    private var memoryManifest: List<RatingReactionItem> = emptyList()

    @Volatile
    private var memoryManifestAt: Long = 0L

    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .build()
    }

    fun isClipCachedLocally(
        context: Context,
        tierKey: String,
        moodKey: String
    ): Boolean {
        val appCtx = context.applicationContext
        val manifest = readCachedManifestSync(appCtx)
        if (manifest.isEmpty()) return false
        val match = matchReaction(manifest, tierKey, moodKey) ?: return false
        val dir = File(appCtx.cacheDir, "rating_reactions")
        val hash = sha256Short(match.url)
        val safeExt = match.ext.ifBlank { "mp4" }
        val target = File(dir, "${hash}_${match.slug.take(24)}.$safeExt")
        return target.exists() && target.length() > 0L
    }

    suspend fun resolveAndCacheLocalMedia(
        context: Context,
        tierKey: String,
        moodKey: String,
        accessToken: String? = null
    ): ResolvedReactionMedia? = withContext(Dispatchers.IO) {
        val appCtx = context.applicationContext
        val manifest = ensureManifest(appCtx, accessToken)
        if (manifest.isEmpty()) return@withContext null

        val match = matchReaction(manifest, tierKey, moodKey) ?: return@withContext null
        val file = getOrDownloadLocalFile(appCtx, match, accessToken) ?: return@withContext null
        ResolvedReactionMedia(item = match, localFile = file)
    }

    private suspend fun ensureManifest(appCtx: Context, accessToken: String?): List<RatingReactionItem> {
        val cached = readCachedManifestSync(appCtx)
        val now = System.currentTimeMillis()
        val ttl = if (cached.isNotEmpty()) MANIFEST_TTL_MS else EMPTY_TTL_MS
        if (memoryManifestAt > 0L && (now - memoryManifestAt) < ttl) {
            return cached
        }

        return manifestMutex.withLock {
            val recheckNow = System.currentTimeMillis()
            val recheckTtl = if (memoryManifest.isNotEmpty()) MANIFEST_TTL_MS else EMPTY_TTL_MS
            if (memoryManifestAt > 0L && (recheckNow - memoryManifestAt) < recheckTtl) {
                return@withLock memoryManifest
            }
            if (!AppConfig.isSupabaseConfigured) return@withLock memoryManifest

            val fetched = fetchViaRpc(accessToken)
                ?: fetchViaStorageList(accessToken)
                ?: emptyList()

            memoryManifest = fetched
            memoryManifestAt = System.currentTimeMillis()
            persistManifest(appCtx, fetched, memoryManifestAt)
            fetched
        }
    }

    private fun readCachedManifestSync(appCtx: Context): List<RatingReactionItem> {
        if (memoryManifestAt > 0L) return memoryManifest
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_MANIFEST_JSON, null)
        val loadedAt = prefs.getLong(KEY_MANIFEST_AT, 0L)
        if (raw.isNullOrBlank()) {
            return emptyList()
        }
        val parsed = runCatching { parseManifestJson(JSONArray(raw)) }.getOrDefault(emptyList())
        if (parsed.isNotEmpty()) {
            memoryManifest = parsed
            memoryManifestAt = loadedAt
        }
        return parsed
    }

    private fun persistManifest(appCtx: Context, items: List<RatingReactionItem>, ts: Long) {
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (items.isEmpty()) {
            prefs.edit().remove(KEY_MANIFEST_JSON).remove(KEY_MANIFEST_AT).apply()
            return
        }
        val arr = JSONArray()
        items.forEach { it ->
            arr.put(
                JSONObject()
                    .put("id", it.id)
                    .put("bucket_name", it.bucketName)
                    .put("storage_path", it.storagePath)
                    .put("file_name", it.fileName)
                    .put("mime_type", it.mimeType)
            )
        }
        prefs.edit()
            .putString(KEY_MANIFEST_JSON, arr.toString())
            .putLong(KEY_MANIFEST_AT, ts)
            .apply()
    }

    private fun parseManifestJson(arr: JSONArray): List<RatingReactionItem> {
        val list = ArrayList<RatingReactionItem>()
        val seen = HashSet<String>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val storagePath = obj.optString("storage_path").ifBlank { obj.optString("name") }.trim()
            val fileName = obj.optString("file_name").ifBlank { storagePath.substringAfterLast('/') }.trim()
            val ext = fileName.substringAfterLast('.', "").lowercase(Locale.US)
            if (storagePath.isBlank() || ext !in SUPPORTED_EXTS) continue
            val bucketName = obj.optString("bucket_name").ifBlank { "Rating_reaction" }.trim()
            if (!seen.add("$bucketName:$storagePath")) continue
            val id = obj.optString("id").ifBlank {
                fileName.substringBeforeLast('.').lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_").trim('_')
            }
            val mime = obj.optString("mime_type").ifBlank {
                when (ext) {
                    "mp4" -> "video/mp4"
                    "webm" -> "video/webm"
                    "mov" -> "video/quicktime"
                    "m4v" -> "video/x-m4v"
                    "gif" -> "image/gif"
                    else -> "image/webp"
                }
            }
            val url = buildPublicUrl(bucketName, storagePath)
            if (url.isBlank()) continue
            list.add(RatingReactionItem(id, bucketName, storagePath, fileName, mime, url))
        }
        return list
    }

    private fun buildPublicUrl(bucket: String, storagePath: String): String {
        val base = AppConfig.supabaseUrl.trimEnd('/')
        if (base.isBlank()) return ""
        val encBucket = URLEncoder.encode(bucket, "UTF-8").replace("+", "%20")
        val encPath = storagePath.trimStart('/')
            .split('/')
            .filter { it.isNotEmpty() }
            .joinToString("/") { URLEncoder.encode(it, "UTF-8").replace("+", "%20") }
        return "$base/storage/v1/object/public/$encBucket/$encPath"
    }

    private fun fetchViaRpc(accessToken: String?): List<RatingReactionItem>? {
        val base = AppConfig.supabaseUrl.trimEnd('/')
        val key = AppConfig.supabaseAnonKey
        if (base.isBlank() || key.isBlank()) return null
        val bearer = accessToken?.takeIf { it.isNotBlank() } ?: key
        return runCatching {
            val req = Request.Builder()
                .url("$base/rest/v1/rpc/get_rating_reactions")
                .post("{}".toRequestBody(JSON_MEDIA))
                .addHeader("apikey", key)
                .addHeader("Authorization", "Bearer $bearer")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching null
                val body = resp.body?.string().orEmpty()
                if (body.isBlank()) return@runCatching null
                val arr = if (body.trimStart().startsWith("[")) {
                    JSONArray(body)
                } else {
                    JSONObject(body).optJSONArray("reactions") ?: return@runCatching null
                }
                parseManifestJson(arr)
            }
        }.getOrNull()
    }

    private fun fetchViaStorageList(accessToken: String?): List<RatingReactionItem>? {
        val base = AppConfig.supabaseUrl.trimEnd('/')
        val key = AppConfig.supabaseAnonKey
        if (base.isBlank() || key.isBlank()) return null
        val bearer = accessToken?.takeIf { it.isNotBlank() } ?: key

        for (bucket in BUCKET_CANDIDATES) {
            val found = listBucketRecursive(base, key, bearer, bucket, "", 0)
            if (found != null) {
                if (found.isNotEmpty()) return found
            }
        }
        return emptyList()
    }

    private fun listBucketRecursive(
        base: String,
        key: String,
        bearer: String,
        bucket: String,
        prefix: String,
        depth: Int
    ): List<RatingReactionItem>? {
        return runCatching {
            val payload = JSONObject()
                .put("prefix", prefix)
                .put("limit", 200)
                .put("offset", 0)
                .put("sortBy", JSONObject().put("column", "name").put("order", "asc"))
                .toString()
            val encBucket = URLEncoder.encode(bucket, "UTF-8").replace("+", "%20")
            val req = Request.Builder()
                .url("$base/storage/v1/object/list/$encBucket")
                .post(payload.toRequestBody(JSON_MEDIA))
                .addHeader("apikey", key)
                .addHeader("Authorization", "Bearer $bearer")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching null
                val body = resp.body?.string().orEmpty()
                val arr = JSONArray(body)
                val out = ArrayList<RatingReactionItem>()
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val name = obj.optString("name").trim()
                    if (name.isBlank() || name.startsWith(".")) continue
                    val fullPath = if (prefix.isBlank()) name else "${prefix.trimEnd('/')}/$name"
                    val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
                    val isFolder = obj.isNull("id") && obj.optJSONObject("metadata") == null && ext !in SUPPORTED_EXTS
                    if (isFolder && depth < 1) {
                        listBucketRecursive(base, key, bearer, bucket, fullPath, depth + 1)?.let { out.addAll(it) }
                    } else if (ext in SUPPORTED_EXTS) {
                        val slug = name.substringBeforeLast('.').lowercase(Locale.US)
                            .replace(Regex("[^a-z0-9]+"), "_").trim('_')
                        val mime = obj.optJSONObject("metadata")?.optString("mimetype").orEmpty().ifBlank {
                            when (ext) {
                                "mp4" -> "video/mp4"
                                "webm" -> "video/webm"
                                "mov" -> "video/quicktime"
                                "m4v" -> "video/x-m4v"
                                "gif" -> "image/gif"
                                else -> "image/webp"
                            }
                        }
                        val url = buildPublicUrl(bucket, fullPath)
                        if (url.isNotBlank()) {
                            out.add(RatingReactionItem(slug, bucket, fullPath, name, mime, url))
                        }
                    }
                }
                out
            }
        }.getOrNull()
    }

    private val tierPositionOrder = listOf(
        "terrible",
        "bad",
        "boring",
        "belowavg",
        "average",
        "idle",
        "good",
        "great",
        "excellent",
        "masterpiece"
    )

    internal fun matchReaction(
        items: List<RatingReactionItem>,
        tierKey: String,
        moodKey: String
    ): RatingReactionItem? {
        val usable = items.filter { it.url !in failedUrls }
        if (usable.isEmpty()) return null

        val candidates = when (tierKey) {
            "masterpiece" -> listOf("masterpiece", "cinema", "peak", "5star", "5_0", "5", "ecstatic", "excited", "love", "hyped", "sparkles", "happy", "idle")
            "excellent" -> listOf("excellent", "45", "4_5", "happy", "excited", "joy", "great", "5star", "masterpiece", "idle")
            "great" -> listOf("great", "4star", "4_0", "4", "happy", "smile", "cheer", "excellent", "good", "idle")
            "good" -> listOf("good", "35", "3_5", "happy", "smile", "nice", "thumbs", "worth", "average", "idle")
            "average" -> listOf("average", "avg", "neutral", "ok", "meh", "3star", "3_0", "3", "hmm", "think", "idle")
            "belowavg" -> listOf("belowavg", "below_avg", "below_average", "25", "2_5", "bored", "boring", "meh", "shrug", "average")
            "boring" -> listOf("boring", "bored", "sleepy", "yawn", "tired", "2star", "2_0", "2", "sigh", "belowavg")
            "bad" -> listOf("bad", "15", "1_5", "disappointed", "sad", "cry", "angry", "annoyed", "terrible", "shocked", "waste", "1star", "1")
            "terrible" -> listOf("terrible", "awful", "worst", "trash", "oof", "despair", "cry", "crying", "shocked", "angry", "mad", "bad", "0star", "1star", "1", "0")
            "idle" -> listOf("idle", "unrated", "default", "neutral", "wait", "waiting", "intro", "average")
            else -> listOf(tierKey, moodKey, "idle")
        } + listOfNotNull(moodKey.takeIf { it.isNotBlank() })

        for (rawTok in candidates) {
            val slugTok = rawTok.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_").trim('_')
            val compactTok = slugTok.replace("_", "")
            usable.firstOrNull {
                it.compact == compactTok || it.slug == slugTok || it.id.equals(slugTok, ignoreCase = true)
            }?.let { return it }
        }
        for (rawTok in candidates) {
            val compactTok = rawTok.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "")
            if (compactTok.length < 3) continue
            usable.firstOrNull {
                val compactPath = it.storagePath.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "")
                it.compact.startsWith(compactTok) ||
                    it.compact.endsWith(compactTok) ||
                    it.compact.contains(compactTok) ||
                    compactPath.contains(compactTok)
            }?.let { return it }
        }

        // Always pick a real clip from the bucket if clips exist under custom filenames
        val sorted = usable.sortedBy { it.fileName.lowercase(Locale.US) }
        val tierIdx = tierPositionOrder.indexOf(tierKey).coerceAtLeast(0)
        val mappedIdx = ((tierIdx.toFloat() / tierPositionOrder.size.toFloat()) * sorted.size)
            .toInt()
            .coerceIn(0, sorted.lastIndex)
        return sorted[mappedIdx]
    }

    private suspend fun getOrDownloadLocalFile(
        appCtx: Context,
        item: RatingReactionItem,
        accessToken: String?
    ): File? {
        if (item.url in failedUrls) return null
        val dir = File(appCtx.cacheDir, "rating_reactions").apply { mkdirs() }
        val hash = sha256Short(item.url)
        val safeExt = item.ext.ifBlank { "mp4" }
        val target = File(dir, "${hash}_${item.slug.take(24)}.$safeExt")
        if (target.exists() && target.length() > 0L) {
            return target
        }

        val lock = downloadLocks.getOrPut(item.url) { Mutex() }
        return lock.withLock {
            if (target.exists() && target.length() > 0L) return@withLock target
            val tmp = File(dir, "${target.name}.part")
            val ok = runCatching {
                val reqBuilder = Request.Builder().url(item.url).get()
                if (!accessToken.isNullOrBlank()) {
                    reqBuilder.addHeader("apikey", AppConfig.supabaseAnonKey)
                    reqBuilder.addHeader("Authorization", "Bearer $accessToken")
                }
                client.newCall(reqBuilder.build()).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        failedUrls.add(item.url)
                        return@runCatching false
                    }
                    val body = resp.body ?: return@runCatching false
                    tmp.outputStream().use { out ->
                        body.byteStream().use { input ->
                            input.copyTo(out, bufferSize = 16 * 1024)
                        }
                    }
                    if (tmp.length() <= 0L) {
                        tmp.delete()
                        failedUrls.add(item.url)
                        return@runCatching false
                    }
                    if (target.exists()) target.delete()
                    tmp.renameTo(target)
                }
            }.getOrDefault(false)
            if (!ok) {
                tmp.delete()
                null
            } else {
                target
            }
        }
    }

    private fun sha256Short(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return digest.take(8).joinToString("") { "%02x".format(it) }
    }
}
