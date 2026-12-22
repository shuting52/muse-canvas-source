// v0.11.6 — Built-in zero-config watermark-free media parsers (Android).
//
// NO user API / endpoint / cobalt / yt-dlp configuration anywhere: every
// supported platform is parsed natively on a background thread pool with
// OkHttp (transparent redirects, clean mobile UA, timeouts, zero CORS):
//
//   1. direct media URLs  .mp4/.m4v/.mov/.webm/.jpg/.jpeg/.png/.webp/.gif/.avif/.bmp
//   2. X / Twitter        api.fxtwitter.com → api.vxtwitter.com (public, no auth)
//   3. TikTok             www.tikwm.com/api (hd=1, watermark-free play / images)
//   4. 抖音 Douyin         v.douyin.com redirect → iesdouyin share page
//                         window._ROUTER_DATA → play_addr (playwm→play) / images
//   5. 快手 Kuaishou       v.kuaishou.com redirect → window.INIT_STATE
//                         srcNoMark / mainMvUrls / photoUrl
//   6. 小红书 Xiaohongshu  xhslink redirect → window.__INITIAL_STATE__
//                         stream.h264 masterUrl / imageList urlDefault
//   7. B站 Bilibili        b23.tv redirect → BV id → view API (cid) → playurl
//                         html5 qn=64 → durl / dash MP4
//   8. YouTube             clean attempt at streamingData.formats; honest error
//                         when signature cipher / bot check blocks it
//   9. 微信视频号           honest error (WeChat encrypted link → local import)
//
// Every call answers via `window.__museParseCallback(reqId, resultJson)`:
//   { ok: true, platform, title?, items: [{kind, mediaUrl, coverUrl?, title?}] }
//   { ok: false, platform, error, canLocalImport }
// Wrapped in runCatching everywhere — never throws into JS or crashes the app.
package top.muse.canvas

import android.webkit.WebView
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object BuiltinMediaParser {
    private const val UA_CHROME =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    private const val UA_IPHONE =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 " +
            "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"

    private val DIRECT_VIDEO_RE = Regex("\\.(mp4|m4v|mov|webm)(?:$|[?#])", RegexOption.IGNORE_CASE)
    private val DIRECT_IMAGE_RE = Regex("\\.(jpe?g|png|webp|gif|avif|bmp)(?:$|[?#])", RegexOption.IGNORE_CASE)
    private val URL_RE = Regex("https?://[^\\s，。！？、；：）】》」』\"'<>]+")

    private val executor by lazy {
        Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "muse-parser").apply { isDaemon = true }
        }
    }

    private val http: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .callTimeout(45, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    /** Enqueue one share-link parse; returns immediately (never blocks JS). */
    fun parseShareUrlAsync(webView: WebView, reqId: String, rawUrl: String) {
        val queued = runCatching {
            executor.execute {
                val result = runCatching { parse(rawUrl) }.getOrElse { e ->
                    errorResult(platformOf(rawUrl), "内置解析失败：${e.message ?: "未知错误"}")
                }
                callback(webView, reqId, result)
            }
        }
        if (queued.isFailure) {
            callback(webView, reqId, errorResult(platformOf(rawUrl), "解析后台任务繁忙，请稍后重试"))
        }
    }

    private fun callback(webView: WebView, reqId: String, payload: JSONObject) {
        val js = "window.__museParseCallback && window.__museParseCallback(" +
            JSONObject.quote(reqId) + "," + JSONObject.quote(payload.toString()) + ")"
        runCatching { webView.post { runCatching { webView.evaluateJavascript(js, null) } } }
    }

    /* ---------------- main dispatch ---------------- */

    fun parse(rawUrl: String): JSONObject {
        val url = normalizeUrl(rawUrl)
        if (url.isEmpty()) return errorResult("unknown", "没有找到有效链接（需要 http/https 开头）")
        val platform = platformOf(url)
        val direct = directMediaKind(url)
        if (direct != null) {
            val items = ArrayList<JSONObject>()
            addItem(items, direct, url, null, null)
            return okResult(platform, null, items)
        }
        return when (platform) {
            "x" -> parseX(url)
            "tiktok" -> parseTikTok(url)
            "douyin" -> parseDouyin(url)
            "kuaishou" -> parseKuaishou(url)
            "xiaohongshu" -> parseXiaohongshu(url)
            "bilibili" -> parseBilibili(url)
            "youtube" -> parseYoutube(url)
            "wechat_channels" -> errorResult(
                platform,
                "微信视频号有微信端加密，纯链接无法去水印下载。请把视频先保存/转发到本机，再用「选本地视频/图片二创」。",
            )
            else -> errorResult(
                platform,
                "没有识别到支持的平台链接。可以直接贴 .mp4 / .jpg 直链，或用「选本地视频/图片二创」。",
            )
        }
    }

    /* ---------------- X / Twitter ---------------- */

    private fun parseX(url: String): JSONObject {
        var target = url
        if (hostOf(target) == "t.co") target = runCatching { finalUrl(target, UA_CHROME) }.getOrDefault(target)
        val m = Regex("(?:twitter\\.com|x\\.com)/([^/?#]+)/status/(\\d+)", RegexOption.IGNORE_CASE).find(target)
            ?: return errorResult("x", "这条 X / Twitter 链接里没找到推文编号")
        val user = m.groupValues[1]
        val id = m.groupValues[2]
        var lastError = ""
        runCatching {
            val fx = getJsonObject("https://api.fxtwitter.com/$user/status/$id", UA_CHROME)
            parseFxJson(fx)?.let { return it }
        }.onFailure { lastError = it.message ?: "" }
        runCatching {
            val vx = getJsonObject("https://api.vxtwitter.com/$user/status/$id", UA_CHROME)
            parseVxJson(vx)?.let { return it }
        }.onFailure { if (lastError.isBlank()) lastError = it.message ?: "" }
        return errorResult(
            "x",
            "X 推文解析失败（可能已删除、受保护或解析服务暂时不可用）" +
                if (lastError.isNotBlank()) "：$lastError" else "",
        )
    }

    private fun parseFxJson(j: JSONObject): JSONObject? {
        if (j.has("code") && j.optInt("code") != 200) return null
        val tweet = j.optJSONObject("tweet") ?: return null
        val title = cleanTitle(tweet.optString("text"))
        val items = ArrayList<JSONObject>()
        val media = tweet.optJSONObject("media")
        val entries = ArrayList<JSONObject>()
        media?.optJSONArray("all")?.let { arr ->
            for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { entries.add(it) }
        }
        if (entries.isEmpty()) {
            media?.optJSONArray("videos")?.let { arr ->
                for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { entries.add(it) }
            }
            media?.optJSONArray("photos")?.let { arr ->
                for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { entries.add(it) }
            }
        }
        for (entry in entries) {
            val type = entry.optString("type").lowercase()
            if (type == "photo" || type == "image") {
                val u = entry.optString("url").ifBlank { entry.optString("thumbnail_url") }
                addItem(items, "image", u, null, null)
                continue
            }
            var best = ""
            var bestBitrate = -1L
            val variants = entry.optJSONArray("variants")
            if (variants != null) {
                for (i in 0 until variants.length()) {
                    val v = variants.optJSONObject(i) ?: continue
                    val vu = v.optString("url")
                    if (!vu.startsWith("http")) continue
                    val ct = v.optString("content_type").ifBlank { v.optString("contentType") }.lowercase()
                    if (ct.isNotEmpty() && !ct.contains("mp4")) continue
                    val br = v.optLong("bitrate", 0L)
                    if (br > bestBitrate) {
                        bestBitrate = br
                        best = vu
                    }
                }
            }
            if (best.isBlank()) best = entry.optString("url")
            addItem(items, "video", best, entry.optString("thumbnail_url"), null)
        }
        if (items.isEmpty()) return null
        return okResult("x", title, items)
    }

    private fun parseVxJson(j: JSONObject): JSONObject? {
        val arr = j.optJSONArray("media_extended") ?: return null
        val title = cleanTitle(j.optString("text"))
        val items = ArrayList<JSONObject>()
        for (i in 0 until arr.length()) {
            val entry = arr.optJSONObject(i) ?: continue
            val type = entry.optString("type").lowercase()
            val kind = if (type == "image") "image" else "video"
            addItem(items, kind, entry.optString("url"), entry.optString("thumbnail_url"), null)
        }
        if (items.isEmpty()) return null
        return okResult("x", title, items)
    }

    /* ---------------- TikTok (tikwm public API) ---------------- */

    private fun parseTikTok(url: String): JSONObject {
        val api = "https://www.tikwm.com/api/?url=" + URLEncoder.encode(url, "UTF-8") + "&hd=1"
        val j = runCatching { getJsonObject(api, UA_CHROME, "https://www.tikwm.com/") }.getOrElse { e ->
            return errorResult("tiktok", "TikTok 解析服务连不上：${e.message ?: "网络错误"}")
        }
        if (j.optInt("code", -1) != 0) {
            val msg = j.optString("msg").ifBlank { "可能已删除、私密或地区限制" }
            return errorResult("tiktok", "TikTok 解析失败：$msg")
        }
        val data = j.optJSONObject("data") ?: return errorResult("tiktok", "TikTok 没有返回媒体数据")
        val title = cleanTitle(data.optString("title"))
        val items = ArrayList<JSONObject>()
        val images = data.optJSONArray("images")
        if (images != null && images.length() > 0) {
            for (i in 0 until images.length()) {
                val u = tikwmAbs(images.optString(i)) ?: continue
                addItem(items, "image", u, null, null)
            }
        }
        if (items.isEmpty()) {
            val play = tikwmAbs(data.optString("hdplay"))
                ?: tikwmAbs(data.optString("play"))
                ?: tikwmAbs(data.optString("wmplay"))
            val cover = tikwmAbs(data.optString("origin_cover")) ?: tikwmAbs(data.optString("cover"))
            addItem(items, "video", play, cover, null)
        }
        if (items.isEmpty()) return errorResult("tiktok", "TikTok 没有返回可下载的视频或图片")
        return okResult("tiktok", title, items)
    }

    private fun tikwmAbs(value: String?): String? {
        val s = value?.trim().orEmpty()
        if (s.isEmpty()) return null
        if (s.startsWith("http://") || s.startsWith("https://")) return s
        if (s.startsWith("//")) return "https:$s"
        return "https://www.tikwm.com/" + s.trimStart('/')
    }

    /* ---------------- 抖音 Douyin ---------------- */

    private fun parseDouyin(url: String): JSONObject {
        var target = url
        var id = extractDouyinId(target)
        if (id.isNullOrEmpty()) {
            target = runCatching { finalUrl(url, UA_IPHONE) }.getOrDefault(url)
            id = extractDouyinId(target)
        }
        if (id.isNullOrEmpty()) {
            return errorResult("douyin", "抖音链接里没找到作品编号（v.douyin.com 短链可能已失效）")
        }
        val pages = listOf(
            "https://www.iesdouyin.com/share/video/$id/",
            "https://www.iesdouyin.com/share/note/$id/",
        )
        for (page in pages) {
            val res = runCatching { parseDouyinPage(page) }.getOrNull()
            if (res != null) return res
        }
        return errorResult("douyin", "抖音页面解析失败（可能作品已删除、私密或需要验证）")
    }

    private fun extractDouyinId(url: String): String? {
        val patterns = listOf(
            Regex("/(?:video|note|slides)/(\\d{10,})"),
            Regex("modal_id=(\\d{10,})"),
            Regex("aweme_id=(\\d{10,})"),
            Regex("/(?:share|item)/(?:video|note)?/?(\\d{10,})"),
        )
        for (p in patterns) {
            val m = p.find(url) ?: continue
            return m.groupValues[1]
        }
        return null
    }

    private fun parseDouyinPage(pageUrl: String): JSONObject? {
        val html = getText(pageUrl, UA_IPHONE, "https://www.douyin.com/")
        val items = ArrayList<JSONObject>()
        var title: String? = null
        val jsonText = extractAssignedJson(html, "window._ROUTER_DATA")
        if (jsonText != null) {
            val root = runCatching { JSONObject(cleanJsAssign(jsonText)) }.getOrNull()
            val item = findFirstObject(root) { o ->
                o.has("aweme_id") || (o.has("desc") && (o.has("video") || o.has("images")))
            }
            if (item != null) {
                title = cleanTitle(item.optString("desc"))
                val video = item.optJSONObject("video")
                val playUrl = video?.optJSONObject("play_addr")?.optJSONArray("url_list")?.let { pickUrl(it) }
                val coverUrl = video?.optJSONObject("cover")?.optJSONArray("url_list")?.let { pickUrl(it) }
                if (!playUrl.isNullOrBlank()) {
                    addItem(items, "video", playUrl.replace("playwm", "play"), coverUrl, null)
                }
                val images = item.optJSONArray("images")
                if (images != null && images.length() > 0) {
                    for (i in 0 until images.length()) {
                        val img = images.optJSONObject(i) ?: continue
                        val u = img.optJSONArray("url_list")?.let { pickUrl(it) } ?: img.optString("url")
                        addItem(items, "image", u, null, null)
                    }
                }
            }
        }
        if (items.isEmpty()) {
            val ogVideo = metaContent(html, "og:video") ?: metaContent(html, "og:video:url")
            val ogImage = metaContent(html, "og:image")
            if (!ogVideo.isNullOrBlank()) addItem(items, "video", ogVideo, ogImage, null)
            else if (!ogImage.isNullOrBlank()) addItem(items, "image", ogImage, null, null)
            if (title.isNullOrBlank()) title = metaContent(html, "og:title")?.let { cleanTitle(it) }
        }
        if (items.isEmpty()) return null
        return okResult("douyin", title, items)
    }

    /* ---------------- 快手 Kuaishou ---------------- */

    private fun parseKuaishou(url: String): JSONObject {
        val target = runCatching { finalUrl(url, UA_IPHONE) }.getOrDefault(url)
        val html = runCatching { getText(target, UA_IPHONE, "https://www.kuaishou.com/") }.getOrElse { e ->
            return errorResult("kuaishou", "快手页面打不开：${e.message ?: "网络错误"}")
        }
        val items = ArrayList<JSONObject>()
        var title: String? = null
        val stateText = extractAssignedJson(html, "window.INIT_STATE")
        if (stateText != null) {
            val root = runCatching { JSONObject(cleanJsAssign(stateText)) }.getOrNull()
            val detail = findFirstObject(root) { o ->
                o.has("srcNoMark") || o.has("mainMvUrls") || o.has("photoUrl") || o.has("playUrl")
            }
            if (detail != null) {
                title = cleanTitle(detail.optString("caption"))
                val cover = detail.optString("coverUrl").takeIf { it.startsWith("http") }
                val srcNoMark = detail.optString("srcNoMark").takeIf { it.startsWith("http") }
                val mainMv = detail.optJSONArray("mainMvUrls")?.optJSONObject(0)?.optString("url")
                    ?.takeIf { it.startsWith("http") }
                val photo = detail.optString("photoUrl").takeIf { it.startsWith("http") }
                val videoUrl = srcNoMark ?: mainMv ?: photo
                if (!videoUrl.isNullOrBlank()) addItem(items, "video", videoUrl, cover, null)
                val atlas = detail.optJSONArray("atlas") ?: detail.optJSONArray("images")
                if (atlas != null) {
                    for (i in 0 until atlas.length()) {
                        val img = atlas.optJSONObject(i) ?: continue
                        addItem(items, "image", img.optString("url"), null, null)
                    }
                }
            }
        }
        if (items.isEmpty()) {
            val ogVideo = metaContent(html, "og:video")
            val ogImage = metaContent(html, "og:image")
            if (!ogVideo.isNullOrBlank()) addItem(items, "video", ogVideo, ogImage, null)
            else if (!ogImage.isNullOrBlank()) addItem(items, "image", ogImage, null, null)
        }
        if (items.isEmpty()) {
            val m = Regex("\"(?:srcNoMark|playUrl|photoUrl)\"\\s*:\\s*\"(https:[^\"]+)\"").find(html)
            if (m != null) addItem(items, "video", unescapeUrl(m.groupValues[1]), null, null)
        }
        if (items.isEmpty()) {
            return errorResult("kuaishou", "快手页面解析失败（可能需要登录或页面结构变化）")
        }
        return okResult("kuaishou", title, items)
    }

    /* ---------------- 小红书 Xiaohongshu ---------------- */

    private fun parseXiaohongshu(url: String): JSONObject {
        val target = runCatching { finalUrl(url, UA_IPHONE) }.getOrDefault(url)
        val html = runCatching { getText(target, UA_IPHONE, "https://www.xiaohongshu.com/") }.getOrElse { e ->
            return errorResult("xiaohongshu", "小红书页面打不开：${e.message ?: "网络错误"}")
        }
        val items = ArrayList<JSONObject>()
        var title: String? = null
        val stateText = extractAssignedJson(html, "window.__INITIAL_STATE__")
        if (stateText != null) {
            val cleaned = Regex("([:\\[,]\\s*)undefined\\b").replace(stateText, "$1null")
            val root = runCatching { JSONObject(cleaned) }.getOrNull()
            val note = findFirstObject(root) { o -> o.has("imageList") || (o.has("video") && (o.has("title") || o.has("desc"))) }
            if (note != null) {
                title = cleanTitle(note.optString("title").ifBlank { note.optString("desc") })
                val stream = note.optJSONObject("video")?.optJSONObject("media")?.optJSONObject("stream")
                val videoUrl = firstStreamVideoUrl(stream)
                if (videoUrl.isNotBlank()) {
                    addItem(items, "video", videoUrl, null, null)
                }
                val images = note.optJSONArray("imageList")
                if (images != null && images.length() > 0) {
                    for (i in 0 until images.length()) {
                        val img = images.optJSONObject(i) ?: continue
                        val u = img.optString("urlDefault").ifBlank { img.optString("urlPre") }.ifBlank {
                            img.optJSONArray("infoList")?.optJSONObject(0)?.optString("url").orEmpty()
                        }
                        addItem(items, "image", u, null, null)
                    }
                }
            }
        }
        if (items.isEmpty()) {
            val ogVideo = metaContent(html, "og:video")
            val ogImage = metaContent(html, "og:image")
            if (!ogVideo.isNullOrBlank()) addItem(items, "video", ogVideo, ogImage, null)
            else if (!ogImage.isNullOrBlank()) addItem(items, "image", ogImage, null, null)
            if (title.isNullOrBlank()) title = metaContent(html, "og:title")?.let { cleanTitle(it) }
        }
        if (items.isEmpty()) {
            return errorResult("xiaohongshu", "小红书页面解析失败（可能需要登录或页面结构变化）")
        }
        return okResult("xiaohongshu", title, items)
    }

    private fun firstStreamVideoUrl(stream: JSONObject?): String {
        if (stream == null) return ""
        val arr = stream.optJSONArray("h264") ?: stream.optJSONArray("h265") ?: stream.optJSONArray("av1")
            ?: return ""
        for (i in 0 until arr.length()) {
            val v = arr.optJSONObject(i) ?: continue
            val master = v.optString("masterUrl").ifBlank { v.optString("master_url") }
            if (master.startsWith("http")) return master
            val backups = v.optJSONArray("backupUrls") ?: v.optJSONArray("backup_urls")
            if (backups != null) {
                for (j in 0 until backups.length()) {
                    val b = backups.optString(j)
                    if (b.startsWith("http")) return b
                }
            }
        }
        return ""
    }

    /* ---------------- B站 Bilibili ---------------- */

    private fun parseBilibili(url: String): JSONObject {
        val referer = "https://www.bilibili.com/"
        var target = url
        if (hostOf(target) == "b23.tv" || hostOf(target) == "bili2233.cn") {
            target = runCatching { finalUrl(url, UA_CHROME) }.getOrDefault(url)
        }
        val bv = Regex("BV[0-9A-Za-z]{10}").find(target)?.value
            ?: runCatching { Regex("BV[0-9A-Za-z]{10}").find(finalUrl(url, UA_CHROME))?.value }.getOrNull()
            ?: return errorResult("bilibili", "B站链接里没找到 BV 号")
        val view = runCatching {
            getJsonObject("https://api.bilibili.com/x/web-interface/view?bvid=$bv", UA_CHROME, referer)
        }.getOrElse { e ->
            return errorResult("bilibili", "B站接口连不上：${e.message ?: "网络错误"}")
        }
        if (view.optInt("code", -1) != 0) {
            return errorResult("bilibili", "B站接口返回：${view.optString("message").ifBlank { "解析失败" }}")
        }
        val data = view.optJSONObject("data") ?: return errorResult("bilibili", "B站没有返回视频信息")
        val cid = data.optLong("cid", 0L)
        val title = cleanTitle(data.optString("title"))
        val pic = data.optString("pic")
        if (cid <= 0L) return errorResult("bilibili", "B站没有返回 cid（番剧/直播暂不支持）")
        val play = runCatching {
            getJsonObject(
                "https://api.bilibili.com/x/player/playurl?bvid=$bv&cid=$cid&qn=64&fnval=1&platform=html5&high_quality=1",
                UA_CHROME,
                referer,
            )
        }.getOrElse { e ->
            return errorResult("bilibili", "B站播放地址接口连不上：${e.message ?: "网络错误"}")
        }
        val pdata = play.optJSONObject("data") ?: return errorResult("bilibili", "B站播放地址接口没有返回数据")
        val items = ArrayList<JSONObject>()
        val durl = pdata.optJSONArray("durl")
        if (durl != null && durl.length() > 0) {
            addItem(items, "video", durl.optJSONObject(0)?.optString("url"), pic, null)
        }
        if (items.isEmpty()) {
            val dashVideos = pdata.optJSONObject("dash")?.optJSONArray("video")
            if (dashVideos != null && dashVideos.length() > 0) {
                var best = ""
                var bestBw = -1L
                for (i in 0 until dashVideos.length()) {
                    val v = dashVideos.optJSONObject(i) ?: continue
                    val u = v.optString("baseUrl").ifBlank { v.optString("base_url") }
                    val bw = v.optLong("bandwidth", 0L)
                    if (u.startsWith("http") && bw > bestBw) {
                        bestBw = bw
                        best = u
                    }
                }
                addItem(items, "video", best, pic, null)
            }
        }
        if (items.isEmpty()) return errorResult("bilibili", "B站没有拿到可播放的 MP4 地址（可能是大会员/付费内容）")
        return okResult("bilibili", title, items)
    }

    /* ---------------- YouTube (clean attempt + honest fallback) ---------------- */

    private fun parseYoutube(url: String): JSONObject {
        val videoId = extractYoutubeId(url)
            ?: return errorResult("youtube", "YouTube 链接里没找到视频编号")
        val html = runCatching {
            getText("https://www.youtube.com/watch?v=$videoId&hl=zh-CN", UA_CHROME)
        }.getOrElse { e ->
            return errorResult(
                "youtube",
                "YouTube 解析失败：${e.message ?: "网络不可用"}（不会伪造结果，可先用「选本地视频/图片二创」）",
            )
        }
        val title = Regex("<title>([^<]+)</title>").find(html)?.groupValues?.get(1)
            ?.replace(" - YouTube", "")?.let { cleanTitle(it) }
        val streamsText = extractAssignedJson(html, "\"streamingData\"")
        if (streamsText != null) {
            val root = runCatching { JSONObject(streamsText) }.getOrNull()
            val formats = root?.optJSONArray("formats")
            if (formats != null) {
                var best = ""
                var bestH = -1
                for (i in 0 until formats.length()) {
                    val f = formats.optJSONObject(i) ?: continue
                    val u = f.optString("url")
                    val mime = f.optString("mimeType")
                    if (!u.startsWith("http") || !mime.contains("video/mp4")) continue
                    val h = f.optInt("height", 0)
                    if (h > bestH) {
                        bestH = h
                        best = u
                    }
                }
                if (best.isNotBlank()) {
                    val items = ArrayList<JSONObject>()
                    addItem(items, "video", best, null, null)
                    return okResult("youtube", title, items)
                }
            }
        }
        return errorResult(
            "youtube",
            "YouTube 需要签名解密/可能触发人机验证，内置解析暂未拿到直链（不会伪造结果）；可以先保存到本机再用「选本地视频/图片二创」上画布。",
        )
    }

    private fun extractYoutubeId(url: String): String? {
        val patterns = listOf(
            Regex("youtu\\.be/([A-Za-z0-9_-]{6,})"),
            Regex("[?&]v=([A-Za-z0-9_-]{6,})"),
            Regex("/shorts/([A-Za-z0-9_-]{6,})"),
            Regex("/embed/([A-Za-z0-9_-]{6,})"),
            Regex("/(?:live|embed)/([A-Za-z0-9_-]{6,})"),
        )
        for (p in patterns) {
            val m = p.find(url) ?: continue
            return m.groupValues[1]
        }
        return null
    }

    /* ---------------- HTTP helpers ---------------- */

    private fun getText(url: String, ua: String, referer: String? = null): String {
        val builder = Request.Builder()
            .url(url)
            .header("User-Agent", ua)
            .header("Accept", "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
        if (!referer.isNullOrBlank()) builder.header("Referer", referer)
        http.newCall(builder.build()).execute().use { resp ->
            if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code}")
            return resp.body?.string() ?: ""
        }
    }

    private fun getJsonObject(url: String, ua: String, referer: String? = null): JSONObject {
        val text = getText(url, ua, referer)
        return JSONObject(text)
    }

    private fun finalUrl(url: String, ua: String): String {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", ua)
            .header("Accept", "*/*")
            .build()
        http.newCall(req).execute().use { return it.request.url.toString() }
    }

    /* ---------------- JSON / HTML helpers ---------------- */

    private fun okResult(platform: String, title: String?, items: List<JSONObject>): JSONObject {
        val arr = JSONArray()
        for (it in items) arr.put(it)
        val o = JSONObject().put("ok", true).put("platform", platform).put("items", arr)
        if (!title.isNullOrBlank()) o.put("title", title)
        return o
    }

    private fun errorResult(platform: String, message: String): JSONObject =
        JSONObject()
            .put("ok", false)
            .put("platform", platform)
            .put("error", message)
            .put("canLocalImport", true)

    private fun addItem(
        items: MutableList<JSONObject>,
        kind: String,
        url: String?,
        cover: String?,
        title: String?,
    ) {
        val u = unescapeUrl(url?.trim().orEmpty())
        if (!u.startsWith("http://") && !u.startsWith("https://")) return
        val o = JSONObject().put("kind", kind).put("mediaUrl", u)
        val c = unescapeUrl(cover?.trim().orEmpty())
        if (c.startsWith("http://") || c.startsWith("https://")) o.put("coverUrl", c)
        if (!title.isNullOrBlank()) o.put("title", title)
        items.add(o)
    }

    private fun cleanTitle(raw: String?): String? {
        val s = raw?.replace(Regex("\\s+"), " ")?.trim().orEmpty()
        return if (s.isEmpty()) null else s.take(120)
    }

    private fun unescapeUrl(s: String): String =
        s.replace("\\u002F", "/")
            .replace("\\/", "/")
            .replace("&amp;", "&")
            .replace("\\u0026", "&")
            .replace("\\u003D", "=")
            .replace("\\u003F", "?")

    private fun pickUrl(arr: JSONArray): String? {
        for (i in 0 until arr.length()) {
            val u = unescapeUrl(arr.optString(i))
            if (u.startsWith("http")) return u
        }
        return null
    }

    private fun normalizeUrl(raw: String): String {
        val trimmed = raw.replace("\u200b", "").replace("\ufeff", "").trim()
        if (trimmed.isEmpty()) return ""
        val m = URL_RE.find(trimmed)
        if (m != null) return m.value.trimEnd('.', ',', ')', '，', '。')
        if (trimmed.contains(" ")) return ""
        val withScheme = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
        return if (withScheme.contains(".")) withScheme else ""
    }

    private fun hostOf(url: String): String = runCatching {
        java.net.URI(url).host?.lowercase().orEmpty()
    }.getOrDefault("")

    private fun hostMatches(host: String, domain: String): Boolean =
        host == domain || host.endsWith(".$domain")

    private fun platformOf(url: String): String {
        val host = hostOf(normalizeUrl(url))
        if (host.isEmpty()) return "unknown"
        return when {
            hostMatches(host, "douyin.com") || hostMatches(host, "iesdouyin.com") ||
                hostMatches(host, "douyinvod.com") -> "douyin"
            hostMatches(host, "kuaishou.com") || hostMatches(host, "gifshow.com") ||
                hostMatches(host, "kuaishouapp.com") -> "kuaishou"
            hostMatches(host, "youtube.com") || hostMatches(host, "youtu.be") ||
                hostMatches(host, "youtube-nocookie.com") -> "youtube"
            hostMatches(host, "tiktok.com") || hostMatches(host, "tiktokv.com") -> "tiktok"
            hostMatches(host, "x.com") || hostMatches(host, "twitter.com") || host == "t.co" -> "x"
            hostMatches(host, "xiaohongshu.com") || host == "xhslink.com" -> "xiaohongshu"
            hostMatches(host, "bilibili.com") || host == "b23.tv" || hostMatches(host, "bilibili.tv") -> "bilibili"
            host == "channels.weixin.qq.com" || host == "finder.video.qq.com" ||
                hostMatches(host, "weixin.qq.com") -> "wechat_channels"
            else -> "unknown"
        }
    }

    private fun directMediaKind(url: String): String? {
        val path = runCatching { java.net.URI(url).path ?: "" }.getOrDefault(url)
        if (DIRECT_VIDEO_RE.containsMatchIn(path)) return "video"
        if (DIRECT_IMAGE_RE.containsMatchIn(path)) return "image"
        return null
    }

    /**
     * Extract the first balanced JSON object/array assigned right after `marker`
     * (e.g. `window._ROUTER_DATA = {...}`) from an HTML page, respecting strings.
     */
    internal fun extractAssignedJson(html: String, marker: String): String? {
        val idx = html.indexOf(marker)
        if (idx < 0) return null
        var i = idx + marker.length
        var guard = 0
        while (i < html.length && html[i] != '{' && html[i] != '[') {
            i++
            guard++
            if (guard > 2000) return null
        }
        if (i >= html.length) return null
        val open = html[i]
        val close = if (open == '{') '}' else ']'
        var depth = 0
        var inStr = false
        var quote = '"'
        var escaped = false
        val start = i
        while (i < html.length) {
            val c = html[i]
            if (inStr) {
                when {
                    escaped -> escaped = false
                    c == '\\' -> escaped = true
                    c == quote -> inStr = false
                }
            } else {
                when (c) {
                    '"', '\'' -> {
                        inStr = true
                        quote = c
                    }
                    open -> depth++
                    close -> {
                        depth--
                        if (depth == 0) return html.substring(start, i + 1)
                    }
                }
            }
            i++
        }
        return null
    }

    private fun cleanJsAssign(json: String): String {
        // Some share pages put bare `undefined` values into the assignment.
        return Regex("([:\\[,]\\s*)undefined\\b").replace(json, "$1null")
    }

    private fun findFirstObject(root: Any?, predicate: (JSONObject) -> Boolean): JSONObject? {
        when (root) {
            is JSONObject -> {
                if (predicate(root)) return root
                val keys = root.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    findFirstObject(root.opt(k), predicate)?.let { return it }
                }
            }
            is JSONArray -> {
                for (i in 0 until root.length()) {
                    findFirstObject(root.opt(i), predicate)?.let { return it }
                }
            }
        }
        return null
    }

    private fun metaContent(html: String, property: String): String? {
        val p = Regex.escape(property)
        val r1 = Regex(
            "<meta[^>]+(?:property|name|itemprop)=[\"']$p[\"'][^>]*content=[\"']([^\"']*)[\"']",
            RegexOption.IGNORE_CASE,
        )
        val r2 = Regex(
            "<meta[^>]+content=[\"']([^\"']*)[\"'][^>]*(?:property|name|itemprop)=[\"']$p[\"']",
            RegexOption.IGNORE_CASE,
        )
        val m = r1.find(html) ?: r2.find(html) ?: return null
        val v = unescapeUrl(m.groupValues[1]).replace("&quot;", "\"").trim()
        return if (v.startsWith("http")) v else null
    }
}
