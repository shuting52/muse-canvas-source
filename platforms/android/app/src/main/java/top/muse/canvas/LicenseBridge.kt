// v0.11.0 — Card-key licensing device fingerprint + HTTP bridge (Android).
//
// Privacy-safe machine identity: sha256("muse-canvas|" + ANDROID_ID + "|" +
// Build.MANUFACTURER + "|" + Build.MODEL + "|" + Build.BOARD) — only the hash
// ever leaves the device; the human-readable code is its first 12 hex chars
// grouped as XXXX-XXXX-XXXX.
//
// Network: only the card-key license servers are allowed (primary
// https://license.chengshuting.eu.cc + its backup domain); POST JSON bodies
// are sent on a background executor by MainActivity (never on JavaBridge).
package top.muse.canvas

import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.Settings
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID

object LicenseBridge {
    private const val PREFS = "muse-canvas"
    private const val PREF_FALLBACK_ID = "license_fallback_machine_id"

    /** Exact licence hosts allowed for client verification (license + backup). */
    val allowedHosts: Set<String> = setOf(
        "license.chengshuting.eu.cc",
        "1550807331-be0wfgadnb.ap-guangzhou.tencentscf.com",
    )

    private fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) sb.append(String.format("%02x", b))
        return sb.toString()
    }

    private fun androidId(context: Context): String {
        val fromSystem = runCatching {
            Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        }.getOrNull()?.trim().orEmpty()
        if (fromSystem.isNotEmpty()) return fromSystem
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val saved = prefs.getString(PREF_FALLBACK_ID, null)
        if (!saved.isNullOrEmpty()) return saved
        val fresh = UUID.randomUUID().toString()
        runCatching { prefs.edit().putString(PREF_FALLBACK_ID, fresh).apply() }
        return fresh
    }

    /** Stable privacy-safe device fingerprint (64 hex chars). */
    fun machineId(context: Context): String {
        val raw = "muse-canvas|" + androidId(context) + "|" +
            Build.MANUFACTURER + "|" + Build.MODEL + "|" + Build.BOARD
        return sha256Hex(raw)
    }

    /** Short human-readable code: first 12 hex chars as XXXX-XXXX-XXXX. */
    fun displayCode(context: Context): String {
        val hex = machineId(context).take(12).uppercase()
        return "${hex.substring(0, 4)}-${hex.substring(4, 8)}-${hex.substring(8, 12)}"
    }

    fun identityJson(context: Context): String =
        JSONObject()
            .put("machineId", machineId(context))
            .put("machineLabel", displayCode(context))
            .toString()

    fun isAllowedUrl(url: String): Boolean {
        return runCatching {
            val uri = Uri.parse(url)
            uri.scheme == "https" && allowedHosts.contains((uri.host ?: "").lowercase())
        }.getOrDefault(false)
    }

    /**
     * Blocking POST JSON to an allowed license host. ONLY call from the
     * bounded background executor (MuseAccountPool.submitNetworkTask).
     * Returns JSON: { ok, status, body, error? } — same envelope as the
     * existing __museFetchCallback async bridge.
     */
    fun postJson(url: String, bodyJson: String, timeoutMs: Int = 12000): String {
        if (!isAllowedUrl(url)) {
            return JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", "只允许请求卡密验证服务器").toString()
        }
        val timeout = timeoutMs.coerceIn(4000, 30000)
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = minOf(timeout, 8000)
            conn.readTimeout = timeout
            conn.instanceFollowRedirects = true
            conn.doInput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 " +
                    "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
            )
            val bytes = bodyJson.toByteArray(Charsets.UTF_8)
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText()
            } ?: ""
            conn.disconnect()
            JSONObject()
                .put("ok", code in 200..299)
                .put("status", code)
                .put("body", text)
                .toString()
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", e.message ?: e.javaClass.simpleName).toString()
        }
    }
}
