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
import org.json.JSONArray
import org.json.JSONObject
import java.io.InterruptedIOException
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object MuseAccountPool {
    private const val PREFS = "muse-canvas"
    private const val MUSE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    // v0.13.5: safe redirect handling (same rules as client/src/standalone/museQuota.ts)
    private const val REDIRECT_MAX_HOPS = 5
    private val REDIRECT_STATUSES = setOf(301, 302, 303, 307, 308)

    /** Canonical Muse URL: https only, lowercase host, empty path -> "/", no fragment. */
    private fun normalizeMuseUrl(raw: String): String? {
        return try {
            val u = URL(raw.trim())
            if (u.protocol.lowercase() != "https") return null
            val host = (u.host ?: "").lowercase()
            if (host.isEmpty()) return null
            val port = if (u.port == -1 || u.port == 443) "" else ":${u.port}"
            val path = u.path?.takeIf { it.isNotEmpty() } ?: "/"
            val query = u.query?.let { "?$it" } ?: ""
            "https://$host$port$path$query"
        } catch (_: Exception) {
            null
        }
    }

    /** Resolve a (possibly relative) Location header against the current URL. */
    private fun resolveMuseRedirect(base: String, location: String): String? {
        return try {
            val resolved = URL(URL(base), location.trim()).toString()
            normalizeMuseUrl(resolved)
        } catch (_: Exception) {
            null
        }
    }

    /** Only muse.ai / *.muse.ai, never auth.muse.ai or any external host. */
    private fun isMuseRedirectHostAllowed(host: String): Boolean {
        val h = host.lowercase()
        if (h == "auth.muse.ai" || h.endsWith(".auth.muse.ai")) return false
        return h == "muse.ai" || h.endsWith(".muse.ai")
    }

    /**
     * v0.13.7: merge Set-Cookie headers into a Cookie header for the next hop.
     * Muse's OIDC edge answers a signed-in `GET /` with `307 → /` plus a
     * refreshed Set-Cookie (hatch_gw / datr / hatch_sess). Without merging it
     * here every retry looks identical and the loop detector stops with
     * 「检测到循环跳转」. Handles Max-Age<=0 / past Expires deletion and
     * ignores cookies scoped to any domain other than muse.ai.
     */
    private fun mergeSetCookies(cookieHeader: String, setCookies: List<String>): String {
        val jar = LinkedHashMap<String, String>()
        for (piece in cookieHeader.split(";")) {
            val trimmed = piece.trim()
            if (trimmed.isEmpty()) continue
            val eq = trimmed.indexOf('=')
            if (eq <= 0) continue
            val name = trimmed.substring(0, eq).trim()
            if (name.isNotEmpty()) jar[name] = trimmed.substring(eq + 1).trim()
        }
        val now = System.currentTimeMillis()
        for (raw in setCookies) {
            val line = raw.trim()
            if (line.isEmpty()) continue
            val parts = line.split(";")
            val nv = parts[0]
            val eq = nv.indexOf('=')
            if (eq <= 0) continue
            val name = nv.substring(0, eq).trim()
            val value = nv.substring(eq + 1).trim()
            if (name.isEmpty()) continue
            var expired = value.isEmpty()
            var domainOk = true
            for (i in 1 until parts.size) {
                val attr = parts[i].trim()
                val low = attr.lowercase()
                when {
                    low.startsWith("max-age=") -> {
                        val secs = attr.substring(8).trim().toLongOrNull()
                        if (secs != null && secs <= 0L) expired = true
                    }
                    low.startsWith("domain=") -> {
                        val d = attr.substring(7).trim().lowercase().trimStart('.')
                        if (d.isNotEmpty() && d != "muse.ai" && !d.endsWith(".muse.ai")) domainOk = false
                    }
                    low.startsWith("expires=") -> {
                        val ms = parseHttpDateMs(attr.substring(8).trim())
                        if (ms != null && ms <= now) expired = true
                    }
                }
            }
            if (!domainOk) continue
            if (expired) jar.remove(name) else jar[name] = value
        }
        return jar.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    private fun parseHttpDateMs(raw: String): Long? {
        return try {
            val fmt = java.text.SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", java.util.Locale.US)
            fmt.timeZone = java.util.TimeZone.getTimeZone("GMT")
            fmt.isLenient = false
            fmt.parse(raw)?.time
        } catch (_: Exception) {
            null
        }
    }

    private const val PREF_LOGGED_IN = "muse_logged_in"
    private const val PREF_SPACE_ACCESS = "muse_space_access"
    private const val PREF_PROFILE = "muse_profile_json"
    private const val PREF_CHECKED_AT = "muse_checked_at"
    private const val PREF_BACKUP = "muse_pool_login_backup"

    // v0.14.7: identity/profile + quota REST endpoints probed by the pool UI
    // (js reads the chain; kept here as the single documented native list too).
    val IDENTITY_ENDPOINTS = listOf(
        "/api/auth/session", "/api/me", "/api/profile", "/api/user", "/api/account",
        "/api/subscription", "/api/billing", "/api/quota", "/api/usage",
    )

    // v0.9.9: bounded background executor (4 daemon threads) for ALL native
    // HTTP work triggered from JS. @JavascriptInterface methods must only
    // enqueue and return immediately — v0.9.8 froze the whole WebView because
    // OkHttp ran synchronously on the JavaBridge thread.
    private val fetchExecutor: ExecutorService by lazy {
        Executors.newFixedThreadPool(4) { runnable ->
            Thread(runnable, "muse-http").apply { isDaemon = true }
        }
    }

    /** Submit a background network task (used by MainActivity's async bridges). */
    fun submitNetworkTask(task: Runnable): Boolean {
        return try {
            fetchExecutor.execute(task)
            true
        } catch (_: Exception) {
            false
        }
    }

    // v0.9.9 strict per-request timeouts: connect 8s, read 10s, call 12s.
    private const val FETCH_CONNECT_TIMEOUT_MS = 8_000L
    private const val FETCH_READ_TIMEOUT_MS = 10_000L
    private const val FETCH_CALL_TIMEOUT_MS = 12_000L
    private val asyncHttpClientLazy = lazy {
        OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .writeTimeout(8, TimeUnit.SECONDS)
            .callTimeout(12, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(true)
            .build()
    }
    private val asyncHttpClient: OkHttpClient by asyncHttpClientLazy

    /** Current muse.ai session snapshot (strict: loggedIn only after verification). */
    fun snapshot(context: Context): JSONObject {
        return try {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val cookie = mergedMuseCookies()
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

    /** v0.14.7: merge cookies across muse.ai / www.muse.ai / auth.muse.ai. */
    private fun mergedMuseCookies(): String {
        val cm = CookieManager.getInstance()
        val jar = LinkedHashMap<String, String>()
        for (origin in listOf("https://muse.ai/", "https://www.muse.ai/", "https://auth.muse.ai/")) {
            val c = runCatching { cm.getCookie(origin) ?: "" }.getOrDefault("")
            c.split(";").forEach { piece ->
                val idx = piece.indexOf('=')
                if (idx > 0) {
                    val name = piece.substring(0, idx).trim()
                    val value = piece.substring(idx + 1).trim()
                    if (name.isNotEmpty()) jar[name] = value
                }
            }
        }
        return jar.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    /** v0.14.7: deep-search a profile JSON for the account email (user/account/viewer/data/session). */
    fun extractProfileEmail(raw: String): String {
        if (raw.isBlank()) return ""
        return try {
            val o = JSONObject(raw)
            fun find(obj: JSONObject, depth: Int): String {
                if (depth > 5) return ""
                for (k in listOf("email", "email_address", "emailAddress", "user_email", "userEmail")) {
                    val v = obj.optString(k, "").trim().lowercase()
                    if (v.contains("@") && v.length < 120) return v
                }
                for (nk in listOf("user", "account", "viewer", "data", "session", "profile", "me", "currentUser")) {
                    val nested = obj.optJSONObject(nk) ?: continue
                    val hit = find(nested, depth + 1)
                    if (hit.isNotEmpty()) return hit
                }
                return ""
            }
            find(o, 0)
        } catch (_: Exception) {
            ""
        }
    }

    /** Clear all muse.ai cookies + saved token/profile/auth prefs. */
    fun clearSession(context: Context): JSONObject {
        return try {
            val cm = CookieManager.getInstance()
            for (url in listOf("https://muse.ai", "https://muse.ai/", "https://www.muse.ai", "https://auth.muse.ai")) {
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

    // ---- v0.9.8/v0.9.9 per-account HTTP request (no CookieManager mutation) ----

    /**
     * v0.9.9: non-blocking per-account request.
     *
     * Runs on [fetchExecutor] (never on the JavaBridge thread) and delivers the
     * JSON result string ({ ok, status, body, finalUrl, location, error? }) to
     * [callback] from that worker thread. The caller (MainActivity) posts the
     * reply back onto the WebView UI thread via
     * `webView.post { webView.evaluateJavascript("window.__museFetchCallback(...)") }`.
     */
    fun fetchWithCookieAsync(reqId: String, url: String, optionsJson: String, callback: (String) -> Unit) {
        val submitted = submitNetworkTask {
            val resultJson = try {
                fetchWithCookieBlocking(url, optionsJson).toString()
            } catch (t: Throwable) {
                JSONObject()
                    .put("ok", false).put("status", 0).put("body", "")
                    .put("error", t.message ?: t.javaClass.simpleName)
                    .toString()
            }
            try {
                callback(resultJson)
            } catch (_: Throwable) {
                // WebView / page already gone: drop the reply silently.
            }
        }
        if (!submitted) {
            val busy = JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", "请求队列繁忙，请稍后再试").toString()
            runCatching { callback(busy) }
        }
    }

    /**
     * Blocking implementation of the per-account request. ONLY called from
     * [fetchExecutor] workers — never directly from @JavascriptInterface.
     * Per-account request with an EXPLICIT Cookie / Bearer header from the
     * caller: reads a standby account's quota + real name WITHOUT touching the
     * WebView CookieManager (active session stays intact). Cookies are never
     * logged. Strict timeouts: connect 8s, read 10s, whole call 12s (redirects
     * share the same 12s deadline).
     *
     * Input optionsJson: { method, headers, body, timeoutMs, cookieHeader, token }
     * Returns JSON: { ok, status, body, finalUrl, location, redirects, redirectLoop?,
     *                 redirectLimitReached?, error? }
     */
    private fun fetchWithCookieBlocking(url: String, optionsJson: String): JSONObject {
        return try {
            val initialUrl = normalizeMuseUrl(url)
            val uri = Uri.parse(initialUrl ?: url)
            val host = (uri.host ?: "").lowercase()
            if (initialUrl == null || uri.scheme != "https" ||
                (host != "muse.ai" && !host.endsWith(".muse.ai"))
            ) {
                return JSONObject()
                    .put("ok", false).put("status", 0).put("body", "")
                    .put("error", "只允许请求 https://muse.ai 或 *.muse.ai")
            }
            val parsed = if (optionsJson.isBlank()) JSONObject() else JSONObject(optionsJson)
            val method = parsed.optString("method", "GET").uppercase()
            val requestedReadMs = parsed.optInt("timeoutMs", FETCH_CALL_TIMEOUT_MS.toInt()).toLong()
                .coerceIn(1000L, FETCH_CALL_TIMEOUT_MS)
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
                    // v0.10.0: never forward a caller-supplied Accept-Encoding.
                    // OkHttp only transparently gunzips when the caller did NOT
                    // set Accept-Encoding (it then adds `gzip` itself and decodes
                    // the body); a caller-set `gzip, deflate, br` would return
                    // raw compressed bytes as body text (empty/garbled page ->
                    // 「Muse 首页返回为空」).
                    if (low == "cookie" || low == "host" || low == "content-length" ||
                        low == "accept-encoding" || low == "connection") continue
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

            // v0.13.5: active request state across redirect hops — cookies,
            // Origin, Referer and User-Agent stay in activeHeaders on every hop.
            var activeMethod = method
            var activeBody = bodyText
            val activeHeaders = LinkedHashMap(extraHeaders)
            var currentUrl: String = initialUrl ?: url
            var redirects = 0
            // v0.13.7: visited maps URL -> Cookie header at that visit. Revisiting
            // the same URL with a NEW cookie (Set-Cookie merged from the 3xx) is
            // progress, not a loop.
            val visited = LinkedHashMap<String, String>()
            visited[currentUrl] = activeHeaders["Cookie"] ?: ""
            val allSetCookies = ArrayList<String>()
            var result: JSONObject? = null
            val deadline = System.currentTimeMillis() + FETCH_CALL_TIMEOUT_MS
            while (result == null) {
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 250L) {
                    result = JSONObject()
                        .put("ok", false).put("status", 0).put("body", "")
                        .put("error", "请求超时（12 秒）")
                    break
                }
                val builder = Request.Builder().url(currentUrl)
                for ((k, v) in activeHeaders) builder.header(k, v)
                val hasBody = activeBody != null && activeMethod != "GET" && activeMethod != "HEAD"
                val requestBody = if (!hasBody) {
                    null
                } else {
                    val ct = activeHeaders.entries
                        .firstOrNull { it.key.equals("Content-Type", ignoreCase = true) }
                        ?.value?.takeIf { it.isNotBlank() } ?: "text/plain;charset=UTF-8"
                    activeBody!!.toByteArray(Charsets.UTF_8).toRequestBody(ct.toMediaType())
                }
                builder.method(activeMethod, requestBody)
                val client = asyncHttpClient.newBuilder()
                    .connectTimeout(minOf(FETCH_CONNECT_TIMEOUT_MS, remaining), TimeUnit.MILLISECONDS)
                    .readTimeout(minOf(requestedReadMs, FETCH_READ_TIMEOUT_MS, remaining), TimeUnit.MILLISECONDS)
                    .callTimeout(remaining, TimeUnit.MILLISECONDS)
                    .build()
                var followTarget: String? = null
                var followStatus = 0
                client.newCall(builder.build()).execute().use { resp ->
                    val code = resp.code
                    // v0.13.7: merge Set-Cookie into the active Cookie header for
                    // the next hop (and remember raw headers for the JS layer).
                    val setCookies = resp.headers("Set-Cookie")
                    if (setCookies.isNotEmpty()) {
                        for (sc in setCookies) if (allSetCookies.size < 24) allSetCookies.add(sc)
                        val cookieNow = activeHeaders["Cookie"] ?: ""
                        val mergedCookie = mergeSetCookies(cookieNow, setCookies)
                        if (mergedCookie != cookieNow) activeHeaders["Cookie"] = mergedCookie
                    }
                    val nextCookie = activeHeaders["Cookie"] ?: ""
                    val text = if (code in 300..399) "" else (resp.body?.string() ?: "")
                    val location = resp.header("Location") ?: ""
                    val contentType = resp.header("Content-Type") ?: ""
                    val contentEncoding = resp.header("Content-Encoding") ?: ""
                    val resolvedUrl = resp.request.url.toString()
                    if (code in REDIRECT_STATUSES && location.isNotBlank()) {
                        val target = resolveMuseRedirect(resolvedUrl, location)
                        val targetHost = runCatching {
                            URL(target ?: "https://invalid.local").host?.lowercase() ?: ""
                        }.getOrDefault("")
                        if (target != null && isMuseRedirectHostAllowed(targetHost)) {
                            if (visited.containsKey(target) && visited[target] == nextCookie) {
                                // Self-redirect / A→B→A cycle with the same cookies:
                                // nothing changed, stop and report honestly.
                                result = JSONObject()
                                    .put("ok", false).put("status", code).put("body", "")
                                    .put("finalUrl", resolvedUrl)
                                    .put("location", location)
                                    .put("contentType", contentType)
                                    .put("contentEncoding", contentEncoding)
                                    .put("redirectLoop", true)
                                    .put("redirects", redirects)
                                    .put("setCookies", JSONArray(allSetCookies))
                            } else if (redirects >= REDIRECT_MAX_HOPS) {
                                result = JSONObject()
                                    .put("ok", false).put("status", code).put("body", "")
                                    .put("finalUrl", resolvedUrl)
                                    .put("location", location)
                                    .put("contentType", contentType)
                                    .put("contentEncoding", contentEncoding)
                                    .put("redirectLimitReached", true)
                                    .put("redirects", redirects)
                                    .put("setCookies", JSONArray(allSetCookies))
                            } else {
                                followTarget = target
                                followStatus = code
                            }
                        } else {
                            // Auth host / off-domain / invalid target: never follow
                            // (cookies are never sent off-domain).
                            result = JSONObject()
                                .put("ok", false).put("status", code).put("body", "")
                                .put("finalUrl", resolvedUrl)
                                .put("location", location)
                                .put("contentType", contentType)
                                .put("contentEncoding", contentEncoding)
                                .put("redirects", redirects)
                                .put("setCookies", JSONArray(allSetCookies))
                        }
                    } else {
                        result = JSONObject()
                            .put("ok", code in 200..299)
                            .put("status", code)
                            .put("body", text)
                            .put("finalUrl", resolvedUrl)
                            .put("location", location)
                            .put("contentType", contentType)
                            .put("contentEncoding", contentEncoding)
                            .put("redirects", redirects)
                            .put("setCookies", JSONArray(allSetCookies))
                    }
                }
                val next = followTarget
                if (result == null) {
                    if (next != null) {
                        // 303 (and 301/302 for non-GET/HEAD) → GET without body;
                        // 307/308 keep the original method and body (Next.js
                        // Server Action POSTs rely on 307).
                        if (followStatus == 303 ||
                            ((followStatus == 301 || followStatus == 302) &&
                                activeMethod != "GET" && activeMethod != "HEAD")
                        ) {
                            activeMethod = "GET"
                            activeBody = null
                            val drops = activeHeaders.keys.filter {
                                it.equals("Content-Type", ignoreCase = true) ||
                                    it.equals("Content-Length", ignoreCase = true) ||
                                    it.equals("Next-Action", ignoreCase = true)
                            }
                            drops.forEach { activeHeaders.remove(it) }
                        }
                        currentUrl = next
                        visited[next] = activeHeaders["Cookie"] ?: ""
                        redirects += 1
                    } else {
                        result = JSONObject()
                            .put("ok", false).put("status", 0).put("body", "")
                            .put("error", "重定向处理失败")
                    }
                }
            }
            return result ?: JSONObject().put("ok", false).put("status", 0).put("body", "")
        } catch (e: InterruptedIOException) {
            JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", "请求超时（12 秒）")
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", e.message ?: e.javaClass.simpleName)
        }
    }
}
