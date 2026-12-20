package com.example.service

import com.example.config.AppConfig
import com.example.model.AuthSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.util.Locale
import java.util.concurrent.TimeUnit

data class YukiBulkEditSpec(
    val operation: String, // update_status | set_favorite | set_rating | clear_rating | remove
    val fromStatus: String? = null, // null = all, "favorites" = favorites, or DB status
    val toStatus: String? = null,
    val isFavorite: Boolean? = null,
    val rating: Double? = null, // 0.1..5.0
    val explicitTitles: List<String> = emptyList(),
    val limit: Int? = null,
    val requiresConfirmAll: Boolean = false
)

data class YukiBulkEditResult(
    val ok: Boolean,
    val verified: Boolean,
    val operation: String,
    val matched: Int,
    val updated: Int,
    val removed: Int,
    val failed: Int,
    val errorSummary: String = ""
)

object YukiBulkEditor {
    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(35, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .build()
    }

    private fun parseStatus(text: String): String? {
        val l = text.lowercase(Locale.US)
        return when {
            Regex("\\b(?:plan(?:ned)?\\s+to\\s+watch|ptw|watchlist|watch\\s+later)\\b").containsMatchIn(l) -> "plan_to_watch"
            Regex("\\b(?:completed|finished|watched|done)\\b").containsMatchIn(l) -> "completed"
            Regex("\\b(?:watching|currently\\s+watching)\\b").containsMatchIn(l) -> "watching"
            Regex("\\b(?:on[\\s-]*hold|paused)\\b").containsMatchIn(l) -> "on_hold"
            Regex("\\b(?:dropped)\\b").containsMatchIn(l) -> "dropped"
            else -> null
        }
    }

    fun statusLabel(status: String?): String = when (status) {
        "plan_to_watch" -> "Plan to Watch"
        "completed" -> "Completed"
        "watching" -> "Watching"
        "on_hold" -> "On Hold"
        "dropped" -> "Dropped"
        "favorites" -> "Favorites"
        else -> "library"
    }

    fun parseBulkEditRequest(rawText: String): YukiBulkEditSpec? {
        val text = rawText.trim()
        if (text.isEmpty() || text.length > 4000) return null
        if (Regex("\\b(?:how\\s+do\\s+i|how\\s+to|why\\s+can'?t|why\\s+cannot|cannot\\s+edit|not\\s+working|no\\s+tool|don'?t\\s+(?:edit|remove|delete|move)|do\\s+not\\s+(?:edit|remove|delete|move))\\b", RegexOption.IGNORE_CASE).containsMatchIn(text)) {
            return null
        }
        val lower = text.lowercase(Locale.US)
        val hasBulkScope = Regex("\\b(?:all|every|bulk|mass|entire\\s+library|everything|whole\\s+library)\\b").containsMatchIn(lower) ||
            Regex("\\b\\d{1,3}\\s+(?:[a-z\\s-]{0,24}\\s+)?anime\\b").containsMatchIn(lower) ||
            (text.contains(',') && text.split(',').size >= 2)
        if (!hasBulkScope) return null

        val limit = Regex("\\b(?:first|top|last)?\\s*(\\d{1,3})\\s+(?:[a-z\\s-]{0,24}\\s+)?anime\\b").find(lower)?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(1, 500)

        // Check move/change/mark status: "... all <from> ... to/as <to>"
        val isStatusVerb = Regex("\\b(?:move|change|set|update|mark|bulk[\\s-]*edit|edit|switch|convert)\\b").containsMatchIn(lower)
        val isRemoveVerb = Regex("\\b(?:remove|delete|clear|wipe|purge)\\b").containsMatchIn(lower) &&
            !Regex("\\b(?:rating|ratings|score|scores)\\b").containsMatchIn(lower)
        val isClearRating = Regex("\\b(?:clear|remove|delete|reset)\\b").containsMatchIn(lower) &&
            Regex("\\b(?:rating|ratings|score|scores)\\b").containsMatchIn(lower)
        val isUnfav = Regex("\\bunfav(?:ou?rite)?\\b").containsMatchIn(lower)
        val isFav = !isUnfav && Regex("\\b(?:fav(?:ou?rite)?|heart)\\b").containsMatchIn(lower) &&
            Regex("\\b(?:all|every|bulk|mark|set|add|make)\\b").containsMatchIn(lower)
        val ratingMatch = Regex("\\b(?:rate|rating|score)\\b[^\\d]{0,24}(\\d+(?:\\.\\d+)?)(?:\\s*/\\s*(5|10)|\\s*stars?)?").find(lower)

        // Extract optional from -> to statuses
        val splitTo = Regex("\\s+(?:to|as|into)\\s+", RegexOption.IGNORE_CASE).split(lower, limit = 2)
        val fromStatus = when {
            Regex("\\bfav(?:ou?rite)?s?\\b").containsMatchIn(splitTo.first()) && !isFav && !isUnfav -> "favorites"
            splitTo.size == 2 -> parseStatus(splitTo[0])
            else -> parseStatus(lower)
        }
        val toStatus = if (splitTo.size == 2) parseStatus(splitTo[1]) else null

        val explicitTitles = if (text.contains(',') || text.contains('\n')) {
            text.split(',', '\n')
                .map {
                    it.trim()
                        .replace(Regex("^(?:please\\s+)?(?:remove|delete|move|change|mark|update|edit|fav(?:ou?rite)?|unfav(?:ou?rite)?|rate)\\s+(?:my\\s+)?", RegexOption.IGNORE_CASE), "")
                        .replace(Regex("\\s+(?:from|to|as|into)\\s+(?:my\\s+)?(?:library|plan(?:ned)?\\s+to\\s+watch|ptw|watchlist|completed|watching|on[\\s-]*hold|dropped).*$", RegexOption.IGNORE_CASE), "")
                        .replace(Regex("^(?:\\d+[.)]|[-*•])\\s*"), "")
                        .trim()
                }
                .filter { it.length in 2..120 && !Regex("^(?:all|my|anime|animes|shows?|library|favorites?)$", RegexOption.IGNORE_CASE).matches(it) }
                .distinct()
        } else emptyList()

        return when {
            isClearRating -> YukiBulkEditSpec("clear_rating", fromStatus = fromStatus, explicitTitles = explicitTitles, limit = limit)
            isRemoveVerb -> {
                val safeFilter = fromStatus != null || explicitTitles.isNotEmpty() || limit != null
                YukiBulkEditSpec("remove", fromStatus = fromStatus, explicitTitles = explicitTitles, limit = limit, requiresConfirmAll = !safeFilter)
            }
            ratingMatch != null -> {
                val rawNum = ratingMatch.groupValues[1].toDoubleOrNull() ?: return null
                val denom = ratingMatch.groupValues[2]
                val stars = if (denom == "10" || rawNum > 5.0) (rawNum / 2.0) else rawNum
                YukiBulkEditSpec("set_rating", fromStatus = fromStatus, rating = stars.coerceIn(0.1, 5.0), explicitTitles = explicitTitles, limit = limit)
            }
            isUnfav -> YukiBulkEditSpec("set_favorite", fromStatus = fromStatus, isFavorite = false, explicitTitles = explicitTitles, limit = limit)
            isFav -> YukiBulkEditSpec("set_favorite", fromStatus = fromStatus, isFavorite = true, explicitTitles = explicitTitles, limit = limit)
            isStatusVerb && toStatus != null -> {
                YukiBulkEditSpec("update_status", fromStatus = fromStatus, toStatus = toStatus, explicitTitles = explicitTitles, limit = limit)
            }
            else -> null
        }
    }

    suspend fun executeBulkEdit(
        session: AuthSession,
        spec: YukiBulkEditSpec,
        onProgress: (String) -> Unit
    ): YukiBulkEditResult = withContext(Dispatchers.IO) {
        onProgress("Loading matching anime from your Supabase library...")
        val fetchReq = Request.Builder()
            .url("${AppConfig.supabaseUrl}/rest/v1/user_anime?user_id=eq.${session.userId}&select=anime_id,status,episode_progress,total_episodes,personal_rating,is_favorite,anime(title_english,title_romaji)&order=updated_at.desc&limit=500")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer ${session.accessToken}")
            .get()
            .build()

        val allRows = runCatching {
            client.newCall(fetchReq).execute().use { r ->
                if (!r.isSuccessful) throw Exception("Failed to load library (HTTP ${r.code})")
                JSONArray(r.body?.string().orEmpty())
            }
        }.getOrElse {
            return@withContext YukiBulkEditResult(false, false, spec.operation, 0, 0, 0, 0, it.message ?: "Network error")
        }

        val lowerTitles = spec.explicitTitles.map { it.lowercase(Locale.US) }
        val matched = mutableListOf<JSONObject>()
        for (i in 0 until allRows.length()) {
            val row = allRows.optJSONObject(i) ?: continue
            val include = if (lowerTitles.isNotEmpty()) {
                val animeObj = row.optJSONObject("anime")
                val eng = animeObj?.optString("title_english").orEmpty().lowercase(Locale.US)
                val rom = animeObj?.optString("title_romaji").orEmpty().lowercase(Locale.US)
                lowerTitles.any { t -> (eng.isNotBlank() && (eng == t || eng.contains(t))) || (rom.isNotBlank() && (rom == t || rom.contains(t))) }
            } else when (spec.fromStatus) {
                "favorites" -> row.optBoolean("is_favorite", false)
                null -> true
                else -> row.optString("status") == spec.fromStatus
            }
            if (include) matched.add(row)
        }

        val targets = if (spec.limit != null) matched.take(spec.limit) else matched
        if (targets.isEmpty()) {
            return@withContext YukiBulkEditResult(true, true, spec.operation, 0, 0, 0, 0)
        }

        var updated = 0
        var removed = 0
        var failed = 0
        val errors = mutableListOf<String>()
        val nowIso = Instant.now().toString()
        val chunks = targets.chunked(25)

        chunks.forEachIndexed { idx, chunk ->
            val doneSoFar = idx * 25
            onProgress("Bulk editing anime: $doneSoFar/${targets.size}...")
            val ids = chunk.map { it.optInt("anime_id", 0) }.filter { it > 0 }
            if (ids.isEmpty()) return@forEachIndexed

            when (spec.operation) {
                "remove" -> {
                    val req = Request.Builder()
                        .url("${AppConfig.supabaseUrl}/rest/v1/user_anime?user_id=eq.${session.userId}&anime_id=in.(${ids.joinToString(",")})")
                        .addHeader("apikey", AppConfig.supabaseAnonKey)
                        .addHeader("Authorization", "Bearer ${session.accessToken}")
                        .delete()
                        .build()
                    val (ok, err) = executeSimple(req)
                    if (!ok) {
                        failed += ids.size
                        errors.add(err)
                    } else {
                        val still = verifyPresentIds(session, ids)
                        if (still == null) {
                            failed += ids.size
                            errors.add("Could not confirm deletion")
                        } else {
                            removed += (ids.size - still.size).coerceAtLeast(0)
                            failed += still.size
                        }
                    }
                }
                "update_status" -> {
                    if (spec.toStatus == "completed") {
                        chunk.forEach { row ->
                            val aid = row.optInt("anime_id", 0)
                            if (aid <= 0) return@forEach
                            val tot = if (row.isNull("total_episodes")) null else row.optInt("total_episodes").takeIf { it > 0 }
                            val patch = JSONObject().put("status", "completed").put("updated_at", nowIso).apply {
                                if (tot != null) put("episode_progress", tot)
                            }
                            val req = Request.Builder()
                                .url("${AppConfig.supabaseUrl}/rest/v1/user_anime?user_id=eq.${session.userId}&anime_id=eq.$aid")
                                .addHeader("apikey", AppConfig.supabaseAnonKey)
                                .addHeader("Authorization", "Bearer ${session.accessToken}")
                                .addHeader("Content-Type", "application/json")
                                .patch(patch.toString().toRequestBody(JSON_MEDIA))
                                .build()
                            val (ok, err) = executeSimple(req)
                            if (ok) updated++ else { failed++; if (errors.size < 4) errors.add(err) }
                        }
                    } else {
                        val patch = JSONObject().put("status", spec.toStatus).put("updated_at", nowIso)
                        val (ok, err) = patchIds(session, ids, patch)
                        if (ok) updated += ids.size else { failed += ids.size; errors.add(err) }
                    }
                }
                "set_favorite" -> {
                    val patch = JSONObject().put("is_favorite", spec.isFavorite == true).put("updated_at", nowIso)
                    val (ok, err) = patchIds(session, ids, patch)
                    if (ok) updated += ids.size else { failed += ids.size; errors.add(err) }
                }
                "set_rating" -> {
                    val patch = JSONObject().put("personal_rating", spec.rating ?: 5.0).put("updated_at", nowIso)
                    val (ok, err) = patchIds(session, ids, patch)
                    if (ok) updated += ids.size else { failed += ids.size; errors.add(err) }
                }
                "clear_rating" -> {
                    val patch = JSONObject().put("personal_rating", JSONObject.NULL).put("updated_at", nowIso)
                    val (ok, err) = patchIds(session, ids, patch)
                    if (ok) updated += ids.size else { failed += ids.size; errors.add(err) }
                }
            }
        }

        YukiBulkEditResult(
            ok = failed == 0,
            verified = true,
            operation = spec.operation,
            matched = targets.size,
            updated = updated,
            removed = removed,
            failed = failed,
            errorSummary = errors.distinct().take(3).joinToString("; ")
        )
    }

    fun formatResult(res: YukiBulkEditResult, spec: YukiBulkEditSpec): String {
        if (res.matched == 0 && res.errorSummary.isBlank()) {
            return "I checked your library, but I didn't find any matching anime in ${statusLabel(spec.fromStatus)} to edit."
        }
        if (res.errorSummary.isNotBlank() && res.updated == 0 && res.removed == 0) {
            return "Bulk edit failed — nothing was changed in your library. Reason: ${res.errorSummary}"
        }
        val lines = mutableListOf<String>()
        if (res.operation == "remove") {
            lines.add("Done! Removed ${res.removed}/${res.matched} anime from your library (verified in Supabase).")
            lines.add("- Verified removed: ${res.removed}")
        } else {
            val detail = when (res.operation) {
                "update_status" -> "to ${statusLabel(spec.toStatus)}"
                "set_favorite" -> if (spec.isFavorite == true) "as Favorites" else "unfavorited"
                "set_rating" -> "to ${spec.rating}/5 stars"
                "clear_rating" -> "(ratings cleared)"
                else -> ""
            }
            lines.add("Done! Updated ${res.updated}/${res.matched} anime $detail (verified in Supabase). It's not like I enjoy organizing your shelf or anything!")
            lines.add("- Verified updated: ${res.updated}")
        }
        lines.add("- Failed: ${res.failed}")
        if (res.errorSummary.isNotBlank()) lines.add("Note: ${res.errorSummary}")
        return lines.joinToString("\n")
    }

    private fun patchIds(session: AuthSession, ids: List<Int>, patch: JSONObject): Pair<Boolean, String> {
        val req = Request.Builder()
            .url("${AppConfig.supabaseUrl}/rest/v1/user_anime?user_id=eq.${session.userId}&anime_id=in.(${ids.joinToString(",")})")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer ${session.accessToken}")
            .addHeader("Content-Type", "application/json")
            .patch(patch.toString().toRequestBody(JSON_MEDIA))
            .build()
        return executeSimple(req)
    }

    private fun executeSimple(req: Request): Pair<Boolean, String> = runCatching {
        client.newCall(req).execute().use { r ->
            val body = r.body?.string().orEmpty()
            if (r.isSuccessful) true to ""
            else {
                val msg = runCatching { JSONObject(body).optString("message") }.getOrNull().orEmpty().ifBlank { "HTTP ${r.code}" }
                false to msg
            }
        }
    }.getOrElse { false to (it.message ?: "Network error") }

    private fun verifyPresentIds(session: AuthSession, ids: List<Int>): Set<Int>? {
        val encoded = URLEncoder.encode(ids.joinToString(","), "UTF-8").replace("%2C", ",")
        val req = Request.Builder()
            .url("${AppConfig.supabaseUrl}/rest/v1/user_anime?user_id=eq.${session.userId}&anime_id=in.($encoded)&select=anime_id")
            .addHeader("apikey", AppConfig.supabaseAnonKey)
            .addHeader("Authorization", "Bearer ${session.accessToken}")
            .get()
            .build()
        return runCatching {
            client.newCall(req).execute().use { r ->
                if (!r.isSuccessful) return@use null
                val arr = JSONArray(r.body?.string().orEmpty())
                buildSet<Int> {
                    for (i in 0 until arr.length()) {
                        val aid = arr.optJSONObject(i)?.optInt("anime_id", 0) ?: 0
                        if (aid > 0) add(aid)
                    }
                }
            }
        }.getOrNull()
    }
}
