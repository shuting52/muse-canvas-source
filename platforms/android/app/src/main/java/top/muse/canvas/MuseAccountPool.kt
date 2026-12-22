// v0.9.6 — Multi-account Muse.ai pool bridge helpers (Android).
//
// Mirrors the active account chosen in the JS account pool
// (client/src/standalone/museAccountPool.ts) into the WebView CookieManager
// and SharedPreferences so every native fetch (museFetch), the login sheet and
// the direct-mode Noise WS always use exactly one account at a time.
//
// Also implements the fresh-session "登录新账号" backup: before clearing
// cookies for a brand-new login the current session is snapshotted into
// SharedPreferences (PREF_BACKUP); if the user cancels the login sheet the
// backup is restored so they are never logged out accidentally.
//
// Cookies / tokens are only stored in app-private storage and are never logged.
package top.muse.canvas

import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URL
import java.util.concurrent.TimeUnit

object MuseAccountPool {
    private const val PREFS = "muse-canvas"
    private const val MUSE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    private val httpClientLazy = lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(true)
            .build()
    }
    private val httpClient: OkHttpClient by httpClientLazy
    private const val PREF_LOGGED_IN = "muse_logged_in"
    private const val PREF_SPACE_ACCESS = "muse_space_access"
    private const val PREF_PROFILE = "muse_profile_json"
    private const val PREF_CHECKED_AT = "muse_checked_at"
    private const val PREF_BACKUP = "muse_pool_login_backup"

    /** Current muse.ai session snapshot (strict: loggedIn only after verification). */
    fun snapshot(context: Context): JSONObject {
        return try {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val cookie = runCatching {
                CookieManager.getInstance().getCookie("https://muse.ai") ?: ""
            }.getOrDefault("")
            val token = prefs.getString(MuseCredentials.PREF_MUSE_BEARER_TOKEN, "")?.trim().orEmpty()
            val hasCred = cookie.isNotBlank() || token.isNotEmpty()
            val savedLoggedIn = prefs.getBoolean(PREF_LOGGED_IN, false)
            val savedSpace = prefs.getBoolean(PREF_SPACE_ACCESS, false)
            val profile = runCatching {
                JSONObject(prefs.getString(PREF_PROFILE, "{}") ?: "{}")
            }.getOrElse { JSONObject() }
            JSONObject()
                .put("cookieHeader", cookie)
                .put("token", token)
                .put("loggedIn", savedLoggedIn && hasCred)
                .put("hasSessionCookies", hasCred)
                .put("spaceAccess", savedSpace && savedLoggedIn && hasCred)
                .put("spaceSlug", MuseSpace.getSlug(context))
                .put("profile", profile)
                .put("updatedAt", prefs.getLong(PREF_CHECKED_AT, 0L))
        } catch (_: Exception) {
            JSONObject()
                .put("cookieHeader", "")
                .put("token", "")
                .put("loggedIn", false)
                .put("hasSessionCookies", false)
                .put("spaceAccess", false)
                .put("profile", JSONObject())
        }
    }

    /** Clear all muse.ai cookies + saved token/profile/auth prefs. */
    fun clearSession(context: Context): JSONObject {
        return try {
            val cm = CookieManager.getInstance()
            for (url in listOf("https://muse.ai", "https://muse.ai/", "https://www.muse.ai")) {
                val cookie = runCatching { cm.getCookie(url) ?: "" }.getOrDefault("")
                cookie.split(";").forEach { piece ->
                    val name = piece.trim().substringBefore("=").trim()
                    if (name.isNotEmpty()) {
                        cm.setCookie("https://muse.ai", "$name=; Max-Age=0; Path=/")
                        cm.setCookie("https://muse.ai", "$name=; Max-Age=0; Path=/; Domain=.muse.ai")
                        cm.setCookie("https://www.muse.ai", "$name=; Max-Age=0; Path=/")
                    }
                }
            }
            // NOTE: deliberately NOT cm.removeAllCookies(null) here —
            // its removal is asynchronous and could race with the setCookie
            // calls that apply the next account's cookies right after. The
            // explicit expiry above (host + .muse.ai domain + www) clears
            // every muse.ai cookie synchronously instead.
            runCatching { cm.flush() }
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .remove(PREF_LOGGED_IN)
                .remove(PREF_SPACE_ACCESS)
                .remove(PREF_PROFILE)
                .remove(PREF_CHECKED_AT)
                .remove(MuseCredentials.PREF_MUSE_BEARER_TOKEN)
                .apply()
            JSONObject().put("ok", true)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: e.javaClass.simpleName)
        }
    }

    /**
     * Apply one pool account to the native session: clear the old cookies,
     * write this account's cookieHeader + Bearer token, and mirror its profile
     * / spaceAccess into SharedPreferences.
     *
     * Input JSON: { id, label, email, userId, cookieHeader, token, loggedIn,
     *               spaceAccess, profile: { name, email, avatarUrl, id } }
     */
    fun applyAccount(context: Context, rawJson: String): JSONObject {
        return try {
            val o = JSONObject(rawJson)
            val cookieHeader = o.optString("cookieHeader", "").trim()
            val token = o.optString("token", "").trim()
            val hasCred = cookieHeader.isNotEmpty() || token.isNotEmpty()
            clearSession(context)
            var imported = 0
            if (cookieHeader.isNotEmpty()) {
                val res = MuseCredentials.importCredentials(context, cookieHeader)
                imported = res.count
            }
            if (token.isNotEmpty()) {
                MuseCredentials.importCredentials(context, "Bearer $token")
            }
            val profile = o.optJSONObject("profile") ?: JSONObject().apply {
                o.optString("email", "").takeIf { it.isNotBlank() }?.let { put("email", it) }
                o.optString("userId", "").takeIf { it.isNotBlank() }?.let { put("id", it) }
                o.optString("label", "").takeIf { it.isNotBlank() }?.let { put("name", it) }
            }
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            if (hasCred) {
                prefs.putBoolean(PREF_LOGGED_IN, o.optBoolean("loggedIn", true))
                prefs.putBoolean(PREF_SPACE_ACCESS, o.optBoolean("spaceAccess", false))
                prefs.putString(PREF_PROFILE, profile.toString())
                prefs.putLong(PREF_CHECKED_AT, System.currentTimeMillis())
            }
            prefs.apply()
            runCatching { CookieManager.getInstance().flush() }
            JSONObject()
                .put("ok", true)
                .put("cookieCount", imported)
                .put("hasToken", token.isNotEmpty())
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: e.javaClass.simpleName)
        }
    }

    // ---- fresh-session login backup/restore ----

    fun hasBackup(context: Context): Boolean {
        return try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(PREF_BACKUP, null)?.isNotBlank() == true
        } catch (_: Exception) {
            false
        }
    }

    fun saveBackup(context: Context): Boolean {
        return try {
            val snap = snapshot(context)
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(PREF_BACKUP, snap.toString())
                .apply()
            true
        } catch (_: Exception) {
            false
        }
    }

    /** Save the current session, then clear cookies so a new account can log in. */
    fun backupAndClearForFreshLogin(context: Context): Boolean {
        saveBackup(context)
        clearSession(context)
        return true
    }

    fun restoreBackup(context: Context): Boolean {
        return try {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val raw = prefs.getString(PREF_BACKUP, null) ?: return false
            val snap = JSONObject(raw)
            applySnapshot(context, snap)
            prefs.edit().remove(PREF_BACKUP).apply()
            true
        } catch (_: Exception) {
            false
        }
    }

    fun consumeBackup(context: Context) {
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .remove(PREF_BACKUP)
                .apply()
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun applySnapshot(context: Context, snap: JSONObject) {
        val cookieHeader = snap.optString("cookieHeader", "")
        val token = snap.optString("token", "")
        val loggedIn = snap.optBoolean("loggedIn", false)
        val spaceAccess = snap.optBoolean("spaceAccess", false)
        val profile = snap.optJSONObject("profile") ?: JSONObject()
        clearSession(context)
        if (cookieHeader.isNotBlank()) {
            MuseCredentials.importCredentials(context, cookieHeader)
        }
        if (token.isNotBlank()) {
            MuseCredentials.importCredentials(context, "Bearer $token")
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(PREF_LOGGED_IN, loggedIn)
            .putBoolean(PREF_SPACE_ACCESS, spaceAccess)
            .putString(PREF_PROFILE, profile.toString())
            .putLong(PREF_CHECKED_AT, System.currentTimeMillis())
            .apply()
    }

    // ---- v0.9.8 per-account HTTP request (no CookieManager mutation) ----

    /**
     * Perform one HTTPS request to muse.ai with an EXPLICIT Cookie / Bearer
     * header from the caller — used to read a standby account's quota + real
     * name WITHOUT touching the WebView CookieManager (active session stays
     * intact). Cookies are never logged.
     *
     * Input optionsJson: { method, headers, body, timeoutMs, cookieHeader, token }
     * Returns JSON: { ok, status, body, finalUrl, location, error? }
     */
    fun fetchWithCookie(url: String, optionsJson: String): JSONObject {
        return try {
            val uri = Uri.parse(url)
            val host = (uri.host ?: "").lowercase()
            if (uri.scheme != "https" || (host != "muse.ai" && !host.endsWith(".muse.ai"))) {
                return JSONObject()
                    .put("ok", false).put("status", 0).put("body", "")
                    .put("error", "只允许请求 https://muse.ai 或 *.muse.ai")
            }
            val parsed = if (optionsJson.isBlank()) JSONObject() else JSONObject(optionsJson)
            val method = parsed.optString("method", "GET").uppercase()
            val timeoutMs = parsed.optInt("timeoutMs", 20000).coerceIn(3000, 60000)
            val cookieHeader = parsed.optString("cookieHeader", "").trim()
            val token = parsed.optString("token", "").trim()
            val headersObj = parsed.optJSONObject("headers")
            val bodyRaw = parsed.opt("body")
            val bodyText: String? = if (bodyRaw == null || bodyRaw === JSONObject.NULL) null else bodyRaw.toString()

            val extraHeaders = LinkedHashMap<String, String>()
            var hasUa = false
            var hasOrigin = false
            var hasReferer = false
            var hasAuth = false
            if (headersObj != null) {
                val keys = headersObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val low = k.lowercase()
                    if (low == "cookie" || low == "host" || low == "content-length") continue
                    val v = headersObj.optString(k, "")
                    extraHeaders[k] = v
                    if (low == "user-agent") hasUa = true
                    if (low == "origin") hasOrigin = true
                    if (low == "referer") hasReferer = true
                    if (low == "authorization") hasAuth = true
                }
            }
            if (!hasUa) extraHeaders["User-Agent"] = MUSE_UA
            if (!hasOrigin) extraHeaders["Origin"] = "https://muse.ai"
            if (!hasReferer) extraHeaders["Referer"] = "https://muse.ai/"
            if (cookieHeader.isNotEmpty()) extraHeaders["Cookie"] = cookieHeader
            if (token.isNotEmpty() && !hasAuth) extraHeaders["Authorization"] = "Bearer $token"

            var currentUrl = url
            var redirects = 0
            var result: JSONObject? = null
            while (result == null) {
                val builder = Request.Builder().url(currentUrl)
                for ((k, v) in extraHeaders) builder.header(k, v)
                val requestBody = if (method == "GET" || method == "HEAD") {
                    null
                } else {
                    val media = (headersObj?.optString("Content-Type", "")?.takeIf { it.isNotBlank() }
                        ?: "text/plain;charset=UTF-8").toMediaType()
                    (bodyText ?: "").toByteArray(Charsets.UTF_8).toRequestBody(media)
                }
                builder.method(method, requestBody)
                val client = httpClient.newBuilder()
                    .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
                    .build()
                var followTarget: String? = null
                client.newCall(builder.build()).execute().use { resp ->
                    val code = resp.code
                    val text = if (code in 300..399) "" else (resp.body?.string() ?: "")
                    val location = resp.header("Location") ?: ""
                    val resolvedUrl = resp.request.url.toString()
                    if (code in 300..399 && location.isNotBlank() && redirects < 3) {
                        val target = runCatching { URL(URL(resolvedUrl), location).toString() }.getOrNull()
                        val targetHost = runCatching { Uri.parse(target ?: "").host?.lowercase() ?: "" }.getOrDefault("")
                        val isMuseHost = targetHost == "muse.ai" || targetHost.endsWith(".muse.ai")
                        val isAuthHost = targetHost == "auth.muse.ai" || targetHost.endsWith(".auth.muse.ai")
                        if (target != null && isMuseHost && !isAuthHost) {
                            followTarget = target
                        } else {
                            result = JSONObject()
                                .put("ok", false).put("status", code).put("body", "")
                                .put("finalUrl", resolvedUrl)
                                .put("location", location)
                        }
                    } else {
                        result = JSONObject()
                            .put("ok", code in 200..299)
                            .put("status", code)
                            .put("body", text)
                            .put("finalUrl", resolvedUrl)
                            .put("location", location)
                    }
                }
                val next = followTarget
                if (result == null) {
                    if (next != null) {
                        currentUrl = next
                        redirects += 1
                    } else {
                        result = JSONObject()
                            .put("ok", false).put("status", 0).put("body", "")
                            .put("error", "重定向处理失败")
                    }
                }
            }
            return result ?: JSONObject().put("ok", false).put("status", 0).put("body", "")
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", e.message ?: e.javaClass.simpleName)
        }
    }
}
