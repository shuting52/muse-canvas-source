package top.muse.canvas

import android.net.Uri
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * v0.14.13 — CORS-free reference-image downloader for Muse direct mode.
 * v0.14.14 — redirect / header / MIME hardening:
 *   - only real redirect codes (301/302/303/307/308) are followed (≤ 5 hops),
 *     relative Location resolved, http(s) scheme enforced, redirect loops
 *     rejected;
 *   - browser-like User-Agent / Accept / Accept-Language headers (Accept-
 *     Encoding: identity so CDN gzip never corrupts magic-byte sniffing);
 *   - magic-byte sniffing (JPEG / PNG / GIF / WebP) is authoritative: a CDN
 *     that omits Content-Type or sends the wrong image MIME still yields the
 *     correct mime (and a non-image / HTML error page is rejected clearly).
 *
 * This helper runs on the bounded background network executor (never on the
 * JavaBridge thread) and returns the raw bytes base64-encoded to JS, which
 * attaches them to the Muse `/chat/stream` request as real image items.
 */
object RefImageDownloader {
    private const val MAX_BYTES_DEFAULT = 20 * 1024 * 1024
    private const val MAX_REDIRECTS = 5
    // Browser-like Chrome mobile UA (some CDNs block non-browser agents).
    private const val UA =
        "Mozilla/5.0 (Linux; Android 13; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/120.0.0.0 Mobile Safari/537.36 MuseCanvas/1.0"
    private const val ACCEPT_HEADER =
        "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8"
    private val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)

    private fun err(message: String, status: Int = 0): String =
        JSONObject()
            .put("ok", false)
            .put("status", status)
            .put("error", message)
            .toString()

    /** Normalize a Content-Type header to bare lower-case mime (image/jpg → image/jpeg). */
    internal fun normalizeMime(raw: String?): String {
        val bare = raw.orEmpty().substringBefore(";").trim().lowercase()
        return if (bare == "image/jpg" || bare == "image/pjpeg") "image/jpeg" else bare
    }

    /** Magic-byte sniffing: JPEG / PNG / GIF / WebP, else "". */
    internal fun sniffImageMime(bytes: ByteArray): String {
        if (bytes.size >= 3 &&
            (bytes[0].toInt() and 0xff) == 0xff &&
            (bytes[1].toInt() and 0xff) == 0xd8 &&
            (bytes[2].toInt() and 0xff) == 0xff
        ) return "image/jpeg"
        if (bytes.size >= 8 &&
            (bytes[0].toInt() and 0xff) == 0x89 &&
            (bytes[1].toInt() and 0xff) == 0x50 &&
            (bytes[2].toInt() and 0xff) == 0x4e &&
            (bytes[3].toInt() and 0xff) == 0x47
        ) return "image/png"
        if (bytes.size >= 6 &&
            (bytes[0].toInt() and 0xff) == 0x47 &&
            (bytes[1].toInt() and 0xff) == 0x49 &&
            (bytes[2].toInt() and 0xff) == 0x46
        ) return "image/gif"
        if (bytes.size >= 12 &&
            (bytes[0].toInt() and 0xff) == 0x52 &&
            (bytes[1].toInt() and 0xff) == 0x49 &&
            (bytes[2].toInt() and 0xff) == 0x46 &&
            (bytes[3].toInt() and 0xff) == 0x46 &&
            (bytes[8].toInt() and 0xff) == 0x57 &&
            (bytes[9].toInt() and 0xff) == 0x45 &&
            (bytes[10].toInt() and 0xff) == 0x42 &&
            (bytes[11].toInt() and 0xff) == 0x50
        ) return "image/webp"
        return ""
    }

    /**
     * Resolve bytes + headers to a safe image MIME.
     * Magic bytes always win; header is used only when bytes are not a known
     * image format. Returns "" when neither says image (caller decides).
     */
    internal fun resolveImageMime(headerMime: String?, bytes: ByteArray): String {
        val sniffed = sniffImageMime(bytes)
        if (sniffed.isNotEmpty()) return sniffed
        val header = normalizeMime(headerMime)
        if (header.startsWith("image/")) return header
        return ""
    }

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
            val visited = HashSet<String>()
            visited.add(current.toString())
            while (true) {
                val conn = current.openConnection() as HttpURLConnection
                try {
                    conn.requestMethod = "GET"
                    conn.connectTimeout = minOf(timeout, 15000)
                    conn.readTimeout = timeout
                    conn.instanceFollowRedirects = false
                    conn.useCaches = false
                    conn.setRequestProperty("Accept", ACCEPT_HEADER)
                    conn.setRequestProperty("User-Agent", UA)
                    conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
                    // Keep raw bytes (no gzip) so magic-byte sniffing is reliable.
                    conn.setRequestProperty("Accept-Encoding", "identity")
                    conn.setRequestProperty("Cache-Control", "no-cache")
                    val code = conn.responseCode
                    if (code in REDIRECT_CODES) {
                        if (redirects >= MAX_REDIRECTS) return err("重定向次数过多（>$MAX_REDIRECTS）", code)
                        val location = conn.getHeaderField("Location")
                        if (location.isNullOrBlank()) return err("重定向缺少地址", code)
                        val next = URL(current, location)
                        val nextScheme = (next.protocol ?: "").lowercase()
                        if (nextScheme != "https" && nextScheme != "http") {
                            return err("重定向到了不支持的地址（$nextScheme）", code)
                        }
                        val key = next.toString()
                        if (!visited.add(key)) return err("重定向出现循环", code)
                        current = next
                        redirects += 1
                        continue
                    }
                    if (code in 300..399) {
                        return err("未处理的重定向（HTTP $code）", code)
                    }
                    if (code !in 200..299) {
                        return err("下载失败（HTTP $code）", code)
                    }
                    val headerMime = normalizeMime(conn.contentType)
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
                    val mime = resolveImageMime(headerMime, bytes)
                    if (mime.isEmpty()) {
                        val got = headerMime.ifBlank { "未知" }
                        return err("返回的不是图片（$got）", code)
                    }
                    return JSONObject()
                        .put("ok", true)
                        .put("status", code)
                        .put("mime", mime)
                        .put("headerMime", headerMime)
                        .put("bytes", bytes.size)
                        .put("redirects", redirects)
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
