package top.muse.canvas

import android.net.Uri
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * v0.14.13 — CORS-free reference-image downloader for Muse direct mode.
 *
 * Reference images picked from the pose/character library (or any external
 * https URL) cannot be fetched by the WebView page because of CORS. This
 * helper runs on the bounded background network executor (never on the
 * JavaBridge thread) and returns the raw bytes base64-encoded to JS, which
 * attaches them to the Muse `/chat/stream` request as real image items.
 */
object RefImageDownloader {
    private const val MAX_BYTES_DEFAULT = 20 * 1024 * 1024
    private const val MAX_REDIRECTS = 5
    private const val UA = "Mozilla/5.0 (Linux; Android 13) MuseCanvas/1.0"

    private fun err(message: String, status: Int = 0): String =
        JSONObject()
            .put("ok", false)
            .put("status", status)
            .put("error", message)
            .toString()

    fun downloadBlocking(rawUrl: String, optionsJson: String): String {
        return try {
            val uri = Uri.parse(rawUrl.trim())
            val scheme = (uri.scheme ?: "").lowercase()
            if (scheme != "https" && scheme != "http") return err("只支持 http(s) 图片地址")
            val parsed = if (optionsJson.isBlank()) JSONObject() else JSONObject(optionsJson)
            val timeout = parsed.optInt("timeoutMs", 30000).coerceIn(5000, 120000)
            val maxBytes = parsed.optInt("maxBytes", MAX_BYTES_DEFAULT).coerceIn(1024, 30 * 1024 * 1024)
            var current = URL(rawUrl.trim())
            var redirects = 0
            while (true) {
                val conn = current.openConnection() as HttpURLConnection
                try {
                    conn.requestMethod = "GET"
                    conn.connectTimeout = minOf(timeout, 15000)
                    conn.readTimeout = timeout
                    conn.instanceFollowRedirects = false
                    conn.setRequestProperty("Accept", "image/*,*/*;q=0.8")
                    conn.setRequestProperty("User-Agent", UA)
                    val code = conn.responseCode
                    if (code in 300..399 && redirects < MAX_REDIRECTS) {
                        val location = conn.getHeaderField("Location")
                        if (location.isNullOrBlank()) return err("重定向缺少地址", code)
                        current = URL(current, location)
                        redirects += 1
                        continue
                    }
                    if (code !in 200..299) {
                        return err("下载失败（HTTP $code）", code)
                    }
                    val mime = conn.contentType?.substringBefore(";")?.trim()?.lowercase().orEmpty()
                    val buf = ByteArrayOutputStream()
                    val chunk = ByteArray(16 * 1024)
                    conn.inputStream.use { input ->
                        var total = 0
                        while (true) {
                            val n = input.read(chunk)
                            if (n < 0) break
                            total += n
                            if (total > maxBytes) {
                                return err("图片超过 ${maxBytes / 1024 / 1024}MB 上限", code)
                            }
                            buf.write(chunk, 0, n)
                        }
                    }
                    val bytes = buf.toByteArray()
                    if (bytes.isEmpty()) return err("下载到的图片是空文件", code)
                    return JSONObject()
                        .put("ok", true)
                        .put("status", code)
                        .put("mime", mime)
                        .put("bytes", bytes.size)
                        .put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                        .toString()
                } finally {
                    runCatching { conn.disconnect() }
                }
            }
            @Suppress("UNREACHABLE_CODE")
            err("下载失败")
        } catch (e: Exception) {
            err(e.message ?: e.javaClass.simpleName)
        }
    }
}
