// Shared parser/applier for 「粘贴 Cookie / Token 绑定」 (Android).
//
// Accepts three formats copied from a normal browser:
//   1. JSON cookie array (Cookie-Editor export): [{"name":"...","value":"...","domain":"..."}]
//      (also accepts {"cookies":[...]} or a single {"name":..,"value":..} object)
//   2. Raw `Cookie:` header string: `Cookie: a=1; b=2` or `a=1; b=2`
//   3. Bearer / raw token: `Bearer xxx` or a single token without `=` / `;`
//
// Cookies are written into the shared WebView CookieManager for muse.ai (and
// the original domain when it is a muse.ai subdomain); tokens are stored in
// SharedPreferences (PREF_MUSE_BEARER_TOKEN) and attached as an
// `Authorization: Bearer <token>` header by MainActivity.museFetch and by
// MuseAuthActivity's native probes. Nothing is marked "logged in" here — the
// caller must verify the credentials against /api/me or the space /actions
// endpoint before reporting success.
package top.muse.canvas

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject

object MuseCredentials {
    const val PREFS = "muse-canvas"
    const val PREF_MUSE_BEARER_TOKEN = "muse_bearer_token"

    data class Result(
        val ok: Boolean,
        val kind: String,
        val count: Int,
        val error: String? = null,
    ) {
        fun toJson(): String = JSONObject().apply {
            put("ok", ok)
            put("kind", kind)
            put("count", count)
            if (error != null) put("error", error)
        }.toString()
    }

    fun importCredentials(context: Context, raw: String): Result {
        val text = raw.trim()
        if (text.isEmpty()) {
            return Result(false, "empty", 0, "请先粘贴 Cookie、Cookie-Editor JSON 或 Bearer Token")
        }

        // 1. JSON cookie array / wrapper object / single cookie object.
        if (text.startsWith("[") || text.startsWith("{")) {
            val parsed = parseJsonCookies(text)
            if (parsed != null) {
                if (parsed.isEmpty()) {
                    return Result(false, "cookie-json", 0, "JSON 里没有找到有效的 Cookie（缺少 name / value）")
                }
                val count = applyCookies(parsed)
                return if (count > 0) {
                    Result(true, "cookie-json", count)
                } else {
                    Result(false, "cookie-json", 0, "Cookie 写入 WebView 失败，请检查格式")
                }
            }
            if (text.startsWith("[")) {
                return Result(false, "invalid", 0, "JSON Cookie 解析失败，请确认粘贴的是完整的 Cookie-Editor 导出数组")
            }
        }

        // 2. Explicit `Bearer <token>`.
        if (text.startsWith("bearer ", ignoreCase = true)) {
            val token = cleanToken(text.substring(7))
            if (token.isEmpty()) return Result(false, "bearer-token", 0, "Bearer 后面没有 Token")
            return applyToken(context, token)
        }

        // 3. `Cookie: a=1; b=2` header or `a=1; b=2` raw string.
        val headerText = if (text.startsWith("cookie:", ignoreCase = true)) {
            text.substring(7)
        } else {
            text
        }
        val looksLikeCookieHeader =
            text.startsWith("cookie:", ignoreCase = true) || text.contains(";") || text.contains("=")
        if (looksLikeCookieHeader) {
            val pairs = parseCookieHeader(headerText)
            if (pairs.isNotEmpty()) {
                val count = applyHeaderCookies(pairs.map { it.first to it.second })
                return if (count > 0) {
                    Result(true, "cookie-header", count)
                } else {
                    Result(false, "cookie-header", 0, "Cookie 写入 WebView 失败，请检查格式")
                }
            }
        }

        // 4. Single raw token (no `=` / `;`, not a Cookie header).
        val rawToken = cleanToken(text)
        if (rawToken.isNotEmpty() && !rawToken.contains("\n") && !rawToken.contains(" ")) {
            return applyToken(context, rawToken)
        }
        return Result(false, "invalid", 0, "无法识别格式：请粘贴 Cookie-Editor JSON、Cookie 字符串或 Bearer Token")
    }

    private fun cleanToken(raw: String): String =
        raw.trim().trim('"').trim('\'').removePrefix("Bearer ").removePrefix("bearer ").trim()

    private fun applyToken(context: Context, token: String): Result {
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(PREF_MUSE_BEARER_TOKEN, token)
                .apply()
            return Result(true, "bearer-token", 1)
        } catch (e: Exception) {
            return Result(false, "bearer-token", 0, e.message ?: "Token 保存失败")
        }
    }

    /** Cookie name/value pairs. domain is null for raw header pairs. */
    private data class CookiePair(
        val name: String,
        val value: String,
        val domain: String? = null,
        val path: String? = null,
        val secure: Boolean = false,
        val httpOnly: Boolean = false,
    )

    private fun parseJsonCookies(text: String): List<CookiePair>? {
        return try {
            val trimmed = text.trim()
            val arr: JSONArray = when {
                trimmed.startsWith("[") -> JSONArray(trimmed)
                else -> {
                    val obj = JSONObject(trimmed)
                    obj.optJSONArray("cookies") ?: JSONArray().apply { put(obj) }
                }
            }
            val out = mutableListOf<CookiePair>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val name = o.optString("name", "").trim()
                if (name.isEmpty()) continue
                val value = o.optString("value", "")
                val domain = o.optString("domain", "").trim().ifEmpty { null }
                val path = o.optString("path", "/").trim().ifEmpty { "/" }
                out.add(
                    CookiePair(
                        name = name,
                        value = value,
                        domain = domain,
                        path = path,
                        secure = o.optBoolean("secure", true),
                        httpOnly = o.optBoolean("httpOnly", o.optBoolean("httponly", false)),
                    )
                )
            }
            out
        } catch (_: Exception) {
            null
        }
    }

    private fun parseCookieHeader(text: String): List<Pair<String, String>> {
        val out = mutableListOf<Pair<String, String>>()
        for (piece in text.split(";")) {
            val item = piece.trim()
            if (item.isEmpty()) continue
            val eq = item.indexOf('=')
            if (eq <= 0) continue
            val name = item.substring(0, eq).trim()
            val value = item.substring(eq + 1).trim()
            if (name.isEmpty()) continue
            out.add(name to value)
        }
        return out
    }

    private fun applyHeaderCookies(pairs: List<Pair<String, String>>): Int = applyCookies(
        pairs.map { CookiePair(name = it.first, value = it.second) }
    )

    private fun applyCookies(cookies: List<CookiePair>): Int {
        val cm = CookieManager.getInstance()
        val importedNames = mutableSetOf<String>()
        for (c in cookies) {
            try {
                val rawDomain = (c.domain ?: "muse.ai").trim().trimStart('.').lowercase()
                val museDomain = if (rawDomain == "muse.ai" || rawDomain.endsWith(".muse.ai")) {
                    rawDomain.ifEmpty { "muse.ai" }
                } else {
                    "muse.ai"
                }
                val url = "https://$museDomain/"
                val sb = StringBuilder()
                sb.append(c.name).append('=').append(c.value)
                val path = c.path?.takeIf { it.startsWith("/") } ?: "/"
                sb.append("; Path=").append(path)
                // __Host- cookies must be host-only (no Domain attribute).
                val hostOnly = c.name.startsWith("__Host-")
                if (!hostOnly && c.domain != null && museDomain.endsWith("muse.ai")) {
                    val domainAttr = if (museDomain == "muse.ai") "muse.ai" else ".$museDomain"
                    sb.append("; Domain=").append(domainAttr)
                }
                if (c.secure || museDomain.endsWith("muse.ai")) sb.append("; Secure")
                if (c.httpOnly) sb.append("; HttpOnly")
                cm.setCookie(url, sb.toString())
                importedNames.add(c.name)
                // Always make sure the bare host also has the cookie (museFetch
                // and the login sheet use https://muse.ai).
                if (museDomain != "muse.ai") {
                    val mirror = "$museDomain=${c.value}; Path=$path; Secure"
                    cm.setCookie("https://muse.ai/", mirror)
                }
            } catch (_: Exception) {
                // skip one malformed cookie, keep the rest
            }
        }
        try {
            cm.flush()
        } catch (_: Exception) {
            // best-effort flush
        }
        // Verify at least one imported cookie is now visible in the jar.
        val check = try {
            cm.getCookie("https://muse.ai") ?: ""
        } catch (_: Exception) {
            ""
        }
        return importedNames.count { name ->
            check.split(";").any { it.trim().startsWith("$name=") }
        }
    }
}
