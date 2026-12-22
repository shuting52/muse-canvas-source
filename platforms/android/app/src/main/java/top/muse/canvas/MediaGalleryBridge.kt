// v0.11.5 — Watermark-free media downloader helpers (Android gallery + clipboard).
// v0.11.6 — also routes built-in zero-config share-link parsing
//           (`parseShareUrlAsync` → BuiltinMediaParser) on a background pool.
//
// Exposed through `window.MuseAndroid.*` (see MainActivity):
//   • saveMediaToGalleryAsync(reqId, urlOrBase64, mimeType, fileName)
//       Fire-and-forget: queues work on a small background executor (never
//       blocks the WebView JS thread), downloads an https URL or decodes a
//       base64 / data URL, then writes it into the system gallery:
//         - API 29+ : MediaStore scoped storage, Pictures/MuseCanvas (images)
//                     or Movies/MuseCanvas (videos), zero legacy permissions.
//         - API 26–28: public Pictures|Movies/MuseCanvas when permitted,
//                     otherwise graceful fallback to the app's external files
//                     dir (no runtime permission popup), then media scan.
//       Answers `window.__museGalleryCallback(reqId, resultJson)` with
//       { ok, uri, savedPath, error? }.
//   • peekClipboardUrl()
//       Reads the clipboard text ONCE (only called from an explicit user tap)
//       and returns JSON { ok, text, url } with the first detected http(s) link.
//
// Everything is wrapped in runCatching — a failure answers { ok:false, error }
// and never crashes the app or throws into JS.
package top.muse.canvas

import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.WebView
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object MediaGalleryBridge {
    private const val MAX_BYTES = 300L * 1024 * 1024
    private const val UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    private val URL_RE = Regex("https?://[^\\s，。！？、；：）】》」』\"'<>]+")

    private val executor by lazy {
        Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "muse-gallery").apply { isDaemon = true }
        }
    }

    private val http: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(90, TimeUnit.SECONDS)
            .callTimeout(150, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    private fun callback(webView: WebView, reqId: String, payload: JSONObject) {
        val js = "window.__museGalleryCallback && window.__museGalleryCallback(" +
            JSONObject.quote(reqId) + "," + JSONObject.quote(payload.toString()) + ")"
        runCatching { webView.post { runCatching { webView.evaluateJavascript(js, null) } } }
    }

    /** Enqueue one built-in share-link parse; answers `window.__museParseCallback`. */
    fun parseShareUrlAsync(webView: WebView, reqId: String, url: String) {
        BuiltinMediaParser.parseShareUrlAsync(webView, reqId, url)
    }

    /** Enqueue one gallery save; returns immediately (never blocks JS). */
    fun saveMediaToGalleryAsync(
        context: Context,
        webView: WebView,
        reqId: String,
        urlOrBase64: String,
        mimeType: String,
        fileName: String,
    ) {
        val appCtx = context.applicationContext
        val queued = runCatching {
            executor.execute {
                val result = runCatching {
                    saveInternal(appCtx, urlOrBase64, mimeType, fileName)
                }.getOrElse { e ->
                    JSONObject()
                        .put("ok", false)
                        .put("error", e.message ?: "保存到相册失败")
                }
                callback(webView, reqId, result)
            }
        }
        if (queued.isFailure) {
            callback(
                webView,
                reqId,
                JSONObject().put("ok", false).put("error", "相册后台任务繁忙，请稍后重试"),
            )
        }
    }

    /** Read clipboard once (explicit user tap only). Always returns JSON. */
    fun peekClipboardUrl(context: Context): String {
        return runCatching {
            onMainSync {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                val clip = cm.primaryClip
                val text = if (clip != null && clip.itemCount > 0) {
                    runCatching { clip.getItemAt(0).coerceToText(context)?.toString() ?: "" }
                        .getOrDefault("")
                } else ""
                val url = URL_RE.find(text)?.value?.trim().orEmpty()
                JSONObject()
                    .put("ok", text.isNotEmpty())
                    .put("text", text.take(2000))
                    .put("url", url)
                    .toString()
            }
        }.getOrDefault("{\"ok\":false}")
    }

    private fun onMainSync(block: () -> String): String {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        val latch = CountDownLatch(1)
        var result = "{\"ok\":false}"
        val posted = runCatching {
            Handler(Looper.getMainLooper()).post {
                try {
                    result = block()
                } catch (_: Throwable) {
                    result = "{\"ok\":false}"
                } finally {
                    latch.countDown()
                }
            }
        }
        if (posted.isFailure) return result
        runCatching { latch.await(1200, TimeUnit.MILLISECONDS) }
        return result
    }

    private fun readBytes(input: String, fallbackMime: String): Pair<ByteArray, String> {
        val raw = input.trim()
        if (raw.isEmpty()) throw IllegalArgumentException("媒体内容为空")
        if (raw.startsWith("data:", ignoreCase = true)) {
            val comma = raw.indexOf(',')
            if (comma < 0) throw IllegalArgumentException("无效的 data URL")
            val header = raw.substring(5, comma)
            val body = raw.substring(comma + 1)
            val resolvedMime = header.substringBefore(';').ifBlank { fallbackMime }
            val bytes = if (header.contains(";base64", ignoreCase = true)) {
                Base64.decode(body, Base64.DEFAULT)
            } else {
                android.net.Uri.decode(body).toByteArray()
            }
            return Pair(bytes, resolvedMime)
        }
        if (raw.startsWith("http://", ignoreCase = true) || raw.startsWith("https://", ignoreCase = true)) {
            val host = runCatching { java.net.URI(raw).host?.lowercase().orEmpty() }.getOrDefault("")
            // Some platform CDNs (Bilibili / Douyin / Xiaohongshu / Kuaishou) check
            // the Referer of the mobile browser that played the media.
            val referer = when {
                host.endsWith("bilibili.com") || host.endsWith("bilivideo.com") || host.endsWith("bilivideo.cn") ->
                    "https://www.bilibili.com/"
                host.endsWith("douyin.com") || host.endsWith("douyinvod.com") || host.endsWith("iesdouyin.com") ->
                    "https://www.douyin.com/"
                host.endsWith("xiaohongshu.com") || host.endsWith("xhscdn.com") ->
                    "https://www.xiaohongshu.com/"
                host.endsWith("kuaishou.com") || host.endsWith("kwaicdn.com") || host.endsWith("gifshow.com") ->
                    "https://www.kuaishou.com/"
                else -> null
            }
            val request = Request.Builder()
                .url(raw)
                .header("User-Agent", UA)
                .header("Accept", "*/*")
                .apply { if (referer != null) header("Referer", referer) }
                .build()
            http.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw IllegalStateException("媒体下载失败 HTTP ${resp.code}")
                val body = resp.body ?: throw IllegalStateException("媒体响应为空")
                if (body.contentLength() > MAX_BYTES) throw IllegalStateException("文件超过 300MB，无法保存到相册")
                val out = ByteArrayOutputStream()
                body.byteStream().use { ins ->
                    val buf = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val n = ins.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_BYTES) throw IllegalStateException("文件超过 300MB，无法保存到相册")
                        out.write(buf, 0, n)
                    }
                }
                val resolvedMime = resp.header("Content-Type")
                    ?.substringBefore(';')?.trim()?.ifBlank { fallbackMime }
                    ?: fallbackMime
                return Pair(out.toByteArray(), resolvedMime)
            }
        }
        val bytes = runCatching { Base64.decode(raw, Base64.DEFAULT) }
            .getOrElse { throw IllegalArgumentException("既不是 http(s) 链接也不是有效的 base64 数据") }
        return Pair(bytes, fallbackMime)
    }

    private fun mimeFor(fileName: String, mime: String): String {
        val m = mime.trim().lowercase()
        if (m.contains("/")) return m
        val ext = fileName.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "mp4", "m4v" -> "video/mp4"
            "mov" -> "video/quicktime"
            "webm" -> "video/webm"
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "avif" -> "image/avif"
            else -> "application/octet-stream"
        }
    }

    private fun extensionFor(mime: String): String = when {
        mime.contains("mp4") -> "mp4"
        mime.contains("quicktime") -> "mov"
        mime.contains("webm") -> "webm"
        mime.contains("png") -> "png"
        mime.contains("webp") -> "webp"
        mime.contains("gif") -> "gif"
        mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
        else -> "bin"
    }

    private fun sanitizeFileName(fileName: String, mime: String): String {
        val base = fileName.trim().replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]+"), "_")
            .takeIf { it.isNotEmpty() } ?: "muse-canvas_${System.currentTimeMillis()}"
        return if (base.contains('.')) base else "$base.${extensionFor(mime)}"
    }

    private fun saveInternal(
        context: Context,
        urlOrBase64: String,
        mimeType: String,
        fileName: String,
    ): JSONObject {
        val (bytes, mime0) = readBytes(urlOrBase64, mimeType)
        if (bytes.isEmpty()) throw IllegalStateException("媒体内容为空")
        val mime = mimeFor(fileName, mime0.ifBlank { mimeType })
        val isVideo = mime.startsWith("video/")
        val safeName = sanitizeFileName(fileName, mime)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveScoped(context, bytes, mime, safeName, isVideo)
        } else {
            saveLegacy(context, bytes, mime, safeName, isVideo)
        }
    }

    private fun saveScoped(
        context: Context,
        bytes: ByteArray,
        mime: String,
        name: String,
        isVideo: Boolean,
    ): JSONObject {
        val resolver = context.contentResolver
        val collection = if (isVideo) {
            MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        }
        val relative = (if (isVideo) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES) +
            "/MuseCanvas"
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, relative)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(collection, values)
            ?: throw IllegalStateException("系统相册不允许写入（MediaStore insert 返回空）")
        try {
            val out = resolver.openOutputStream(uri)
                ?: throw IllegalStateException("无法打开相册写入流")
            out.use { it.write(bytes) }
            val done = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
            resolver.update(uri, done, null, null)
        } catch (e: Exception) {
            runCatching { resolver.delete(uri, null, null) }
            throw e
        }
        return JSONObject()
            .put("ok", true)
            .put("uri", uri.toString())
            .put("savedPath", "$relative/$name")
    }

    @Suppress("DEPRECATION")
    private fun saveLegacy(
        context: Context,
        bytes: ByteArray,
        mime: String,
        name: String,
        isVideo: Boolean,
    ): JSONObject {
        val dirType = if (isVideo) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
        val candidates = listOf(
            File(Environment.getExternalStoragePublicDirectory(dirType), "MuseCanvas"),
            File(context.getExternalFilesDir(dirType), "MuseCanvas"),
            File(context.filesDir, "gallery"),
        )
        var lastError: Throwable? = null
        for (dir in candidates) {
            try {
                if (!dir.exists() && !dir.mkdirs()) continue
                val file = File(dir, name)
                file.writeBytes(bytes)
                runCatching {
                    MediaScannerConnection.scanFile(
                        context,
                        arrayOf(file.absolutePath),
                        arrayOf(mime),
                        null,
                    )
                }
                return JSONObject()
                    .put("ok", true)
                    .put("uri", "file://${file.absolutePath}")
                    .put("savedPath", file.absolutePath)
            } catch (e: Throwable) {
                lastError = e
            }
        }
        throw IllegalStateException(
            "Android 9 及以下无法写入公共相册：${lastError?.message ?: "存储不可用"}",
        )
    }
}
