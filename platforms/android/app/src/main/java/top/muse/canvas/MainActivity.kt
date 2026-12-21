// Muse无限画布 · 安卓版（v0.5.4 默认直进原空间）
//
// 打开默认登录 Muse 直进原画布空间，与空间画布一模一样
// （原节点、原媒体、Muse 额度真生成）；原生创作台降为备用
// （底部「备用」进入：创作台 / Skill / 本地画布 / Agent）。
// 原画布入口：App 内打开 muse.ai
// 登录，登录成功后遮罩盖住聊天页、自动直达原画布空间
// 「Muse无限画布」（先试深链，不行自动点底部四宫格空间入口再点
// 空间名，找不到停下提示手动，绝不乱点、绝不搜旧名）。
// 生成通道：① 各大厂商 API Key（OpenAI/Claude/Gemini/DeepSeek/
// 通义/豆包/智谱/Kimi/即梦·可灵中转/自定义，Key 只存本机）
// ② 卡密后端 https://api.chengshuting.eu.cc（登录查余额，
// 生成接口待接入时如实提示、不扣分、不假生成）。
// 应用内更新与统一签名（v1+v2+v3）沿用 v0.4.0 的实现。
package top.muse.canvas

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognizerIntent
import android.text.InputType
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.MediaController
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import android.widget.VideoView
import androidx.core.content.FileProvider
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

// ---------------- 数据模型 ----------------

data class CNode(
    var id: String = UUID.randomUUID().toString().take(8),
    var type: String = "text", // text/image/video/audio/script
    var title: String = "新节点",
    var prompt: String = "",
    var content: String = "",
    var media: String = "", // 本地文件路径或 http(s) URL
    var refPath: String = "",
    var status: String = "draft", // draft/generating/done/failed
    var error: String = "",
    var x: Float = 0f,
    var y: Float = 0f,
    var groupId: String = "",
    var groupName: String = "",
    var groupLocked: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id); put("type", type); put("title", title)
        put("prompt", prompt); put("content", content); put("media", media)
        put("refPath", refPath); put("status", status); put("error", error)
        put("x", x.toDouble()); put("y", y.toDouble())
        put("groupId", groupId); put("groupName", groupName)
        put("groupLocked", groupLocked)
    }
    companion object {
        fun fromJson(o: JSONObject): CNode = CNode(
            id = o.optString("id", UUID.randomUUID().toString().take(8)),
            type = o.optString("type", "text"),
            title = o.optString("title", "节点"),
            prompt = o.optString("prompt"),
            content = o.optString("content"),
            media = o.optString("media"),
            refPath = o.optString("refPath"),
            status = o.optString("status", "draft"),
            error = o.optString("error"),
            x = o.optDouble("x", 0.0).toFloat(),
            y = o.optDouble("y", 0.0).toFloat(),
            groupId = o.optString("groupId"),
            groupName = o.optString("groupName"),
            groupLocked = o.optBoolean("groupLocked", false),
        )
    }
}

data class CEdge(var from: String, var to: String) {
    fun toJson(): JSONObject = JSONObject().apply { put("from", from); put("to", to) }
}

data class CanvasDoc(
    var id: String = UUID.randomUUID().toString().take(8),
    var title: String = "未命名画布",
    val nodes: MutableList<CNode> = mutableListOf(),
    val edges: MutableList<CEdge> = mutableListOf(),
    var updatedAt: Long = System.currentTimeMillis(),
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id); put("title", title); put("updatedAt", updatedAt)
        put("nodes", JSONArray().also { a -> nodes.forEach { a.put(it.toJson()) } })
        put("edges", JSONArray().also { a -> edges.forEach { a.put(it.toJson()) } })
    }
    companion object {
        fun fromJson(o: JSONObject): CanvasDoc {
            val d = CanvasDoc(
                id = o.optString("id", UUID.randomUUID().toString().take(8)),
                title = o.optString("title", "未命名画布"),
                updatedAt = o.optLong("updatedAt", System.currentTimeMillis()),
            )
            val ns = o.optJSONArray("nodes")
            if (ns != null) for (i in 0 until ns.length()) {
                ns.optJSONObject(i)?.let { d.nodes.add(CNode.fromJson(it)) }
            }
            val es = o.optJSONArray("edges")
            if (es != null) for (i in 0 until es.length()) {
                es.optJSONObject(i)?.let {
                    d.edges.add(CEdge(it.optString("from"), it.optString("to")))
                }
            }
            return d
        }
    }
}

data class Skill(val name: String, val desc: String, val category: String, val runPrompt: String)

data class VendorPreset(
    val id: String, val name: String, val kind: String, // openai / anthropic
    val baseUrl: String, val textModel: String,
    val imageModel: String, val videoModel: String, val note: String,
)

val VENDORS = listOf(
    VendorPreset("openai", "OpenAI", "openai", "https://api.openai.com/v1",
        "gpt-4o", "gpt-image-1", "sora-2", "platform.openai.com 创建 Key"),
    VendorPreset("claude", "Claude", "anthropic", "https://api.anthropic.com/v1",
        "claude-sonnet-4-5", "", "", "console.anthropic.com 创建 Key（文本）"),
    VendorPreset("gemini", "Gemini", "openai",
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "gemini-2.5-flash", "", "", "aistudio.google.com 创建 Key"),
    VendorPreset("deepseek", "DeepSeek", "openai", "https://api.deepseek.com/v1",
        "deepseek-chat", "", "", "platform.deepseek.com 创建 Key（文本）"),
    VendorPreset("qwen", "通义千问", "openai",
        "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "qwen-plus", "wanx2.1-t2i-turbo", "", "阿里云百炼控制台创建 Key"),
    VendorPreset("doubao", "豆包", "openai", "https://ark.cn-beijing.volces.com/api/v3",
        "doubao-seed-1-6-250615", "", "", "火山引擎方舟控制台，模型填接入点/模型名"),
    VendorPreset("zhipu", "智谱 GLM", "openai", "https://open.bigmodel.cn/api/paas/v4",
        "glm-4-plus", "cogview-4", "", "open.bigmodel.cn 创建 Key"),
    VendorPreset("kimi", "Kimi", "openai", "https://api.moonshot.cn/v1",
        "moonshot-v1-8k", "", "", "platform.moonshot.cn 创建 Key（文本）"),
    VendorPreset("jimeng-kling", "即梦/可灵", "openai", "", "", "", "",
        "填你的厂商/中转 OpenAI 兼容地址与图像/视频模型名"),
    VendorPreset("custom", "自定义", "openai", "", "", "", "",
        "任何 OpenAI 兼容接口：填地址、Key、模型名"),
)

data class VendorConfig(
    val presetId: String, val apiKey: String, val baseUrl: String,
    val textModel: String, val imageModel: String, val videoModel: String,
    val enabled: Boolean,
) {
    val kind: String get() = VENDORS.firstOrNull { it.id == presetId }?.kind ?: "openai"
    fun toJson(): JSONObject = JSONObject().apply {
        put("presetId", presetId); put("apiKey", apiKey); put("baseUrl", baseUrl)
        put("textModel", textModel); put("imageModel", imageModel)
        put("videoModel", videoModel); put("enabled", enabled)
    }
    companion object {
        fun fromJson(o: JSONObject): VendorConfig = VendorConfig(
            o.optString("presetId"), o.optString("apiKey"), o.optString("baseUrl"),
            o.optString("textModel"), o.optString("imageModel"),
            o.optString("videoModel"), o.optBoolean("enabled", false),
        )
    }
}

// ---------------- HTTP ----------------

object Http {
    fun request(
        method: String, url: String,
        headers: Map<String, String> = emptyMap(),
        body: ByteArray? = null, timeoutMs: Int = 120000,
    ): Pair<Int, ByteArray> {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.instanceFollowRedirects = true
        conn.connectTimeout = 20000
        conn.readTimeout = timeoutMs
        headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
        if (body != null) {
            conn.doOutput = true
            conn.setRequestProperty("Content-Length", body.size.toString())
            conn.outputStream.use { it.write(body) }
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val bytes = stream?.readBytes() ?: ByteArray(0)
        conn.disconnect()
        return code to bytes
    }

    fun postJson(url: String, headers: Map<String, String>, json: JSONObject): Pair<Int, String> {
        val h = headers.toMutableMap()
        h["Content-Type"] = "application/json"
        val (code, bytes) = request("POST", url, h, json.toString().toByteArray(Charsets.UTF_8))
        return code to String(bytes, Charsets.UTF_8)
    }

    fun get(url: String, headers: Map<String, String> = emptyMap()): Pair<Int, String> {
        val (code, bytes) = request("GET", url, headers)
        return code to String(bytes, Charsets.UTF_8)
    }

    fun errText(code: Int, body: String): String {
        val msg = try {
            val o = JSONObject(body)
            o.optJSONObject("error")?.optString("message")
                ?.takeIf { it.isNotEmpty() }
                ?: o.optString("error").takeIf { it.isNotEmpty() }
                ?: o.optString("message").takeIf { it.isNotEmpty() }
        } catch (_: Exception) { null }
        return "接口返回 $code" + if (msg != null) "：$msg" else "：${body.take(200)}"
    }
}

// ---------------- 主界面 ----------------

class MainActivity : Activity() {

    companion object {
        private const val UPDATE_URL =
            "https://github.com/shuting52/muse-canvas-android/releases/latest/download/version.json"
        private const val CARD_API = "https://api.chengshuting.eu.cc"
        private const val REQ_VOICE = 2001
        private const val REQ_IMAGE = 2002
        private const val REQ_FILE = 2003
        private const val SPACE_NAME = "Muse无限画布"
        private const val MUSE_HOME = "https://muse.ai"
        private const val SPACE_DEEP_LINK = "https://muse.ai/s/libtvshi-wu-xian-hua-bu"
    }

    // 主题色（与画布空间一致的深蓝黑 + 冰蓝）
    private val cBg = Color.parseColor("#05070D")
    private val cSurface = Color.parseColor("#141824")
    private val cSurface2 = Color.parseColor("#1B2132")
    private val cText = Color.parseColor("#F2F5FA")
    private val cDim = Color.parseColor("#9AA7BD")
    private val cAccent = Color.parseColor("#22D3EE")
    private val cAmber = Color.parseColor("#FCD34D")
    private val cRose = Color.parseColor("#FDA4AF")

    private lateinit var content: FrameLayout
    private lateinit var navBar: LinearLayout
    private var screen = "space"

    private val canvases = mutableListOf<CanvasDoc>()
    private var currentCanvasId = ""
    private val skills = mutableListOf<Skill>()
    private val vendorConfigs = mutableMapOf<String, VendorConfig>()
    private var cardToken = ""
    private var cardInfo = ""

    private val prefs by lazy { getSharedPreferences("muse-canvas-native", MODE_PRIVATE) }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()

    private fun currentCanvas(): CanvasDoc =
        canvases.firstOrNull { it.id == currentCanvasId }
            ?: canvases.firstOrNull()
            ?: CanvasDoc(title = "我的第一张画布").also {
                canvases.add(it); currentCanvasId = it.id; saveStore()
            }

    // ---------- 本地存储 ----------
    private fun storeFile() = File(filesDir, "canvases.json")

    private fun loadStore() {
        try {
            val f = storeFile()
            if (f.exists()) {
                val o = JSONObject(f.readText())
                val arr = o.optJSONArray("canvases")
                if (arr != null) for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { canvases.add(CanvasDoc.fromJson(it)) }
                }
                currentCanvasId = o.optString("currentId")
            }
        } catch (_: Exception) { /* 损坏则从空开始，不崩 */ }
        if (canvases.isEmpty()) {
            val d = CanvasDoc(title = "我的第一张画布")
            canvases.add(d); currentCanvasId = d.id
        }
        if (canvases.none { it.id == currentCanvasId }) {
            currentCanvasId = canvases.first().id
        }
        try {
            val raw = prefs.getString("vendors", "") ?: ""
            if (raw.isNotEmpty()) {
                val o = JSONObject(raw)
                o.keys().forEach { k ->
                    o.optJSONObject(k)?.let { vendorConfigs[k] = VendorConfig.fromJson(it) }
                }
            }
        } catch (_: Exception) { }
        cardToken = prefs.getString("cardToken", "") ?: ""
        cardInfo = prefs.getString("cardInfo", "") ?: ""
        try {
            val text = assets.open("skills.json").bufferedReader().readText()
            val arr = JSONArray(text)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                // 科幻导演台/Nana导演台已删除，任何来源都不再出现
                val skillName = o.optString("name").replace(" ", "").lowercase()
                if (skillName == "科幻导演台" || skillName == "nana导演台") continue
                skills.add(
                    Skill(
                        o.optString("name"), o.optString("desc"),
                        o.optString("category"), o.optString("runPrompt"),
                    )
                )
            }
        } catch (_: Exception) { }
    }

    private fun saveStore() {
        try {
            val o = JSONObject()
            o.put("currentId", currentCanvasId)
            o.put("canvases", JSONArray().also { a -> canvases.forEach { a.put(it.toJson()) } })
            storeFile().writeText(o.toString())
        } catch (_: Exception) { }
    }

    private fun saveVendors() {
        val o = JSONObject()
        vendorConfigs.forEach { (k, v) -> o.put(k, v.toJson()) }
        prefs.edit().putString("vendors", o.toString()).apply()
    }

    private fun enabledVendor(): VendorConfig? =
        vendorConfigs.values.firstOrNull { it.enabled && it.apiKey.isNotEmpty() && it.baseUrl.isNotEmpty() }

    // ---------- UI 小工具 ----------
    private fun roundBg(color: Int, radiusDp: Int = 16, stroke: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            setColor(color)
            cornerRadius = dp(radiusDp).toFloat()
            if (stroke != null) setStroke(dp(1), stroke)
        }

    private fun tv(text: String, size: Float = 14f, color: Int = cText, bold: Boolean = false): TextView =
        TextView(this).apply {
            this.text = text
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
            setLineSpacing(0f, 1.25f)
        }

    private fun btn(
        label: String, bg: Int = cSurface2, fg: Int = cText,
        bold: Boolean = false, onClick: () -> Unit,
    ): Button = Button(this).apply {
        text = label
        textSize = 14f
        setTextColor(fg)
        if (bold) setTypeface(typeface, Typeface.BOLD)
        background = roundBg(bg, 999)
        isAllCaps = false
        minHeight = dp(44)
        setPadding(dp(16), dp(8), dp(16), dp(8))
        setOnClickListener { onClick() }
    }

    private fun input(hint: String, multi: Boolean = false, password: Boolean = false): EditText =
        EditText(this).apply {
            this.hint = hint
            setHintTextColor(cDim)
            setTextColor(cText)
            textSize = 15f
            background = roundBg(Color.parseColor("#0B0F1A"), 16, Color.parseColor("#2A3448"))
            setPadding(dp(14), dp(12), dp(14), dp(12))
            minHeight = dp(48)
            if (multi) {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
                minLines = 3
                gravity = Gravity.TOP
            } else if (password) {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            }
        }

    private fun vbox(pad: Int = 16): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(pad), dp(pad), dp(pad), dp(pad))
    }

    private fun hbox(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun lp(w: Int, h: Int, weight: Float = 0f): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(w, h, weight)

    private fun scrollOf(child: View): ScrollView = ScrollView(this).apply {
        isFillViewport = true
        addView(child, ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    private fun gap(h: Int): View = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(h))
    }

    // ---------- 生命周期 ----------
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        loadStore()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(cBg)
        }
        content = FrameLayout(this)
        root.addView(content, lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        navBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#0B0F1A"))
            setPadding(dp(4), dp(6), dp(4), dp(10))
        }
        root.addView(navBar, lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        setContentView(root)

        showScreen("space")
        checkUpdate(manual = false)
    }

    override fun onResume() {
        super.onResume()
        val pending = pendingInstall
        if (pending != null && pending.exists() && packageManager.canRequestPackageInstalls()) {
            pendingInstall = null
            launchInstaller(pending)
        }
    }

    // 默认原画布空间（与空间一致）；原生创作台等降为备用入口。
    private val navItems = listOf(
        "space" to "原画布", "home" to "备用", "canvas" to "本地画布",
        "skills" to "Skill", "agent" to "Agent", "me" to "我的",
    )

    private fun showScreen(name: String) {
        screen = name
        content.removeAllViews()
        val view: View = when (name) {
            "canvas" -> buildCanvasScreen()
            "skills" -> buildSkillsScreen()
            "agent" -> buildAgentScreen()
            "me" -> buildMeScreen()
            "space" -> buildSpaceScreen()
            else -> buildHomeScreen()
        }
        content.addView(view, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        navBar.removeAllViews()
        for ((key, label) in navItems) {
            val active = key == name
            val b = btn(label, if (active) cAccent else Color.TRANSPARENT,
                if (active) Color.BLACK else cDim, bold = active) { showScreen(key) }
            b.textSize = 12f
            navBar.addView(b, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val wv = spaceWebView
        if (screen == "space" && wv != null && wv.canGoBack()) wv.goBack()
        else if (screen != "space") { stopAutoEnter(); showScreen("space") }
        else super.onBackPressed()
    }

    // ---------- 创作台首页 ----------
    private fun buildHomeScreen(): View {
        val box = vbox(18)
        box.addView(tv("👑 Muse无限画布", 24f, cText, bold = true))
        box.addView(gap(4))
        box.addView(tv("原生备用版 · 本地创作。默认请用底部「原画布」登录 Muse 直进原空间，与空间画布一模一样；这里填厂商 API Key 或卡密也能本地真生成。", 13f, cDim))
        box.addView(gap(14))
        box.addView(btn("🔑 登录 Muse 打开原画布", cAccent, Color.BLACK, bold = true) {
            showScreen("space")
        }, lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        box.addView(gap(6))
        box.addView(tv("与原空间一模一样：原节点、原媒体、Muse 额度真生成。登录一次保持登录，登录完直接打开画布页、不停聊天页。", 12f, cDim))
        box.addView(gap(16))

        val idea = input("一句话说你想做什么：比如「做一条30秒萌宠英语启蒙动画」", multi = true)
        box.addView(idea, lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        box.addView(gap(10))
        val row = hbox()
        row.addView(btn("🎤 语音", cSurface2) { startVoice(idea) },
            lp(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        row.addView(View(this), lp(dp(10), 1))
        row.addView(btn("开始创作 →", cAccent, Color.BLACK, bold = true) {
            val text = idea.text.toString().trim()
            if (text.isEmpty()) toast("先写一句话想法，或点下面 Skill 一键运行")
            else agentSend(text)
        }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        box.addView(row)
        box.addView(gap(8))
        val v = enabledVendor()
        box.addView(tv(
            when {
                v != null -> "生成通道：${VENDORS.firstOrNull { it.id == v.presetId }?.name ?: "自有 API"}（已启用）"
                cardToken.isNotEmpty() -> "生成通道：卡密后端（$cardInfo）"
                else -> "还没填 API Key / 卡密：去「我的」填一个厂商 Key 即可真生成"
            }, 12f, if (v != null || cardToken.isNotEmpty()) cAccent else cAmber))
        box.addView(gap(20))

        val head = hbox()
        head.addView(tv("精选 Skill", 17f, cText, bold = true),
            lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        head.addView(btn("全部 ${skills.size} 个 →", Color.TRANSPARENT, cAccent) {
            showScreen("skills")
        })
        box.addView(head)
        box.addView(gap(10))
        val strip = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (s in skills.take(15)) {
            val card = vbox(14).apply {
                background = roundBg(cSurface, 20, Color.parseColor("#232C42"))
                isClickable = true
                setOnClickListener { showSkillDetail(s) }
            }
            card.addView(tv(s.category, 11f, cAccent, bold = true))
            card.addView(gap(4))
            card.addView(tv(s.name, 16f, cText, bold = true))
            card.addView(gap(4))
            val d = tv(s.desc, 12f, cDim)
            d.maxLines = 3
            card.addView(d)
            val params = lp(dp(210), ViewGroup.LayoutParams.WRAP_CONTENT)
            params.marginEnd = dp(12)
            strip.addView(card, params)
        }
        box.addView(HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(strip)
        })
        box.addView(gap(22))

        val head2 = hbox()
        head2.addView(tv("我的画布", 17f, cText, bold = true),
            lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        head2.addView(btn("＋ 新建画布", cSurface2) {
            val d = CanvasDoc(title = "未命名画布 ${canvases.size + 1}")
            canvases.add(0, d); currentCanvasId = d.id; saveStore()
            showScreen("canvas")
        })
        box.addView(head2)
        box.addView(gap(10))
        for (doc in canvases.sortedByDescending { it.updatedAt }) {
            val card = hbox().apply {
                background = roundBg(cSurface, 18, Color.parseColor("#232C42"))
                setPadding(dp(16), dp(14), dp(12), dp(14))
                isClickable = true
                setOnClickListener {
                    currentCanvasId = doc.id; saveStore(); showScreen("canvas")
                }
            }
            val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            col.addView(tv(doc.title, 16f, cText, bold = true))
            col.addView(tv("${doc.nodes.size} 个节点 · ${doc.edges.size} 条连线", 12f, cDim))
            card.addView(col, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            card.addView(btn("⋯", Color.TRANSPARENT, cDim) { canvasMenu(doc) })
            val params = lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            params.bottomMargin = dp(10)
            box.addView(card, params)
        }
        box.addView(gap(30))
        return scrollOf(box)
    }

    private fun canvasMenu(doc: CanvasDoc) {
        AlertDialog.Builder(this)
            .setTitle(doc.title)
            .setItems(arrayOf("打开画布", "重命名", "删除画布")) { _, which ->
                when (which) {
                    0 -> { currentCanvasId = doc.id; saveStore(); showScreen("canvas") }
                    1 -> {
                        val e = input("画布名称").apply { setText(doc.title) }
                        AlertDialog.Builder(this).setTitle("重命名").setView(e)
                            .setPositiveButton("保存") { _, _ ->
                                doc.title = e.text.toString().trim().ifEmpty { doc.title }
                                doc.updatedAt = System.currentTimeMillis()
                                saveStore(); showScreen(screen)
                            }
                            .setNegativeButton("取消", null).show()
                    }
                    2 -> AlertDialog.Builder(this)
                        .setTitle("删除「${doc.title}」？")
                        .setMessage("节点和连线一起删，删了找不回。")
                        .setPositiveButton("删除") { _, _ ->
                            canvases.remove(doc)
                            if (canvases.isEmpty()) canvases.add(CanvasDoc(title = "我的第一张画布"))
                            if (canvases.none { it.id == currentCanvasId }) {
                                currentCanvasId = canvases.first().id
                            }
                            saveStore(); showScreen(screen)
                        }
                        .setNegativeButton("取消", null).show()
                }
            }.show()
    }

    // ---------- Skill 中心 ----------
    private fun buildSkillsScreen(): View {
        val box = vbox(16)
        box.addView(tv("Skill 中心", 22f, cText, bold = true))
        box.addView(tv("内置 ${skills.size} 个技能，点开看详情，一键运行直接交给 Agent 建节点生成。", 13f, cDim))
        box.addView(gap(12))
        val search = input("搜技能：短剧 / 电商 / 英语 / 舞蹈…")
        box.addView(search, lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        box.addView(gap(10))

        var category = "全部"
        val chipRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val listBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        fun renderList() {
            val q = search.text.toString().trim()
            listBox.removeAllViews()
            val filtered = skills.filter {
                (category == "全部" || it.category == category) &&
                    (q.isEmpty() || it.name.contains(q) || it.desc.contains(q) ||
                        it.category.contains(q))
            }
            listBox.addView(tv("共 ${filtered.size} 个", 12f, cDim))
            listBox.addView(gap(8))
            for (s in filtered) {
                val card = vbox(14).apply {
                    background = roundBg(cSurface, 18, Color.parseColor("#232C42"))
                    isClickable = true
                    setOnClickListener { showSkillDetail(s) }
                }
                val top = hbox()
                top.addView(tv(s.name, 16f, cText, bold = true),
                    lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                top.addView(tv(s.category, 11f, cAccent, bold = true))
                card.addView(top)
                card.addView(gap(4))
                val d = tv(s.desc, 13f, cDim)
                d.maxLines = 2
                card.addView(d)
                val params = lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                params.bottomMargin = dp(10)
                listBox.addView(card, params)
            }
            if (filtered.isEmpty()) {
                listBox.addView(tv("没找到这个技能，换个词搜搜。", 14f, cDim))
            }
        }

        fun renderChips() {
            chipRow.removeAllViews()
            val cats = listOf("全部") + skills.map { it.category }.distinct()
            for (c in cats) {
                val active = c == category
                val b = btn(c, if (active) cAccent else cSurface2,
                    if (active) Color.BLACK else cText, bold = active) {
                    category = c; renderChips(); renderList()
                }
                b.textSize = 13f
                val params = lp(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                params.marginEnd = dp(8)
                chipRow.addView(b, params)
            }
        }
        box.addView(HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(chipRow)
        })
        box.addView(gap(12))
        box.addView(listBox)
        box.addView(gap(30))
        search.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) { renderList() }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        renderChips()
        renderList()
        return scrollOf(box)
    }

    private fun showSkillDetail(s: Skill) {
        val box = vbox(18)
        box.addView(tv(s.category, 12f, cAccent, bold = true))
        box.addView(gap(4))
        box.addView(tv(s.name, 20f, cText, bold = true))
        box.addView(gap(8))
        box.addView(tv(s.desc, 14f, cDim))
        box.addView(gap(14))
        box.addView(tv("一键运行会把这个技能交给 Agent：在当前画布「${currentCanvas().title}」建节点并生成。", 13f, cDim))
        AlertDialog.Builder(this)
            .setView(scrollOf(box))
            .setPositiveButton("▶ 一键运行") { _, _ ->
                val idea = input("你的想法/主题（可留空，Agent 自己定）", multi = true)
                AlertDialog.Builder(this)
                    .setTitle("用「${s.name}」做什么？")
                    .setView(idea)
                    .setPositiveButton("开始") { _, _ ->
                        val extra = idea.text.toString().trim()
                        agentSend(s.runPrompt + if (extra.isNotEmpty()) "\n我的想法：$extra" else "")
                    }
                    .setNegativeButton("取消", null)
                    .show()
            }
            .setNegativeButton("关闭", null)
            .show()
    }

    // ---------- 语音 / 选图 ----------
    private var voiceTarget: EditText? = null
    private var imageTargetNode: CNode? = null
    private var canvasViewRef: CanvasView? = null
    private var refreshNodePanel: (() -> Unit)? = null

    private fun startVoice(target: EditText) {
        voiceTarget = target
        try {
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
                putExtra(RecognizerIntent.EXTRA_PROMPT, "说出你的想法…")
            }
            startActivityForResult(intent, REQ_VOICE)
        } catch (_: Exception) {
            toast("这台手机没有可用的语音识别，先打字吧")
        }
    }

    private fun pickReferenceImage(node: CNode) {
        imageTargetNode = node
        try {
            val intent = Intent(Intent.ACTION_GET_CONTENT).apply { type = "image/*" }
            startActivityForResult(intent, REQ_IMAGE)
        } catch (_: Exception) {
            toast("打不开图片选择器")
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILE) {
            val cb = fileCallback; fileCallback = null
            if (cb != null) {
                val uris = mutableListOf<Uri>()
                if (resultCode == RESULT_OK && data != null) {
                    data.data?.let { uris.add(it) }
                    data.clipData?.let { clip ->
                        for (i in 0 until clip.itemCount) clip.getItemAt(i)?.uri?.let { uris.add(it) }
                    }
                }
                cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
            }
            return
        }
        if (resultCode != RESULT_OK || data == null) return
        when (requestCode) {
            REQ_VOICE -> {
                val results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                val text = results?.firstOrNull()?.trim().orEmpty()
                val target = voiceTarget
                if (text.isNotEmpty() && target != null) {
                    val old = target.text.toString().trim()
                    target.setText(if (old.isEmpty()) text else "$old $text")
                    target.setSelection(target.text.length)
                }
            }
            REQ_IMAGE -> {
                val uri = data.data ?: return
                val node = imageTargetNode ?: return
                thread {
                    try {
                        val dir = File(filesDir, "refs").apply { mkdirs() }
                        val out = File(dir, "ref-${node.id}-${System.currentTimeMillis()}.jpg")
                        contentResolver.openInputStream(uri)?.use { input ->
                            FileOutputStream(out).use { input.copyTo(it) }
                        }
                        runOnUiThread {
                            node.refPath = out.absolutePath
                            if (node.type == "image") node.media = out.absolutePath
                            currentCanvas().updatedAt = System.currentTimeMillis()
                            saveStore()
                            canvasViewRef?.invalidate()
                            refreshNodePanel?.invoke()
                            toast("参考图已挂到节点「${node.title}」")
                        }
                    } catch (e: Exception) {
                        runOnUiThread { toast("读图失败：${e.message}") }
                    }
                }
            }
        }
    }

    // ---------- 画布 ----------
    private var selectedNode: CNode? = null
    private var connectFrom: CNode? = null

    private fun buildCanvasScreen(): View {
        val doc = currentCanvas()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(cBg)
        }
        val bar = hbox().apply { setPadding(dp(14), dp(10), dp(10), dp(6)) }
        val titleCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titleCol.addView(tv(doc.title, 17f, cText, bold = true))
        titleCol.addView(tv("一键整理自动编组锁定防误触 · 点节点打开详情", 11f, cDim))
        bar.addView(titleCol, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(btn("一键整理", cSurface2) {
            tidyCanvas(doc); canvasViewRef?.invalidate(); toast("已一键整理并自动编组锁定，点节点看详情，防误触")
        })
        root.addView(bar)

        val addRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(12), dp(2), dp(12), dp(8))
        }
        val types = listOf(
            "text" to "＋文本", "image" to "＋图片", "video" to "＋视频",
            "audio" to "＋音频", "script" to "＋剧本",
        )
        for ((type, label) in types) {
            val b = btn(label, cSurface2) {
                val view = canvasViewRef
                val cx = if (view != null) (view.width / 2f - view.offsetX) / view.scale else 0f
                val cy = if (view != null) (view.height / 2f - view.offsetY) / view.scale else 0f
                val node = CNode(
                    type = type,
                    title = when (type) {
                        "image" -> "图片节点"; "video" -> "视频节点"
                        "audio" -> "音频节点"; "script" -> "剧本节点"; else -> "文本节点"
                    },
                    x = cx - 120f, y = cy - 75f,
                )
                doc.nodes.add(node)
                doc.updatedAt = System.currentTimeMillis()
                selectedNode = node
                saveStore()
                showScreen("canvas")
            }
            b.textSize = 13f
            val params = lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            params.marginEnd = dp(6)
            addRow.addView(b, params)
        }
        root.addView(addRow)

        val frame = FrameLayout(this)
        val canvasView = CanvasView(doc)
        canvasViewRef = canvasView
        frame.addView(canvasView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundBg(Color.parseColor("#101627"), 24, Color.parseColor("#2A3448"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
            visibility = View.GONE
        }
        val panelParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        panelParams.gravity = Gravity.BOTTOM
        panelParams.setMargins(dp(10), 0, dp(10), dp(10))
        frame.addView(panel, panelParams)
        root.addView(frame, lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        fun renderPanel() {
            val node = selectedNode
            if (node == null || doc.nodes.none { it.id == node.id }) {
                panel.visibility = View.GONE
                return
            }
            panel.visibility = View.VISIBLE
            panel.removeAllViews()
            val typeLabel = when (node.type) {
                "image" -> "图片"; "video" -> "视频"; "audio" -> "音频"
                "script" -> "剧本"; else -> "文本"
            }
            val statusLabel = when (node.status) {
                "generating" -> " · 生成中…"
                "done" -> " · 已生成"
                "failed" -> " · 生成失败"
                else -> ""
            }
            val head = hbox()
            head.addView(tv("${typeLabel}节点$statusLabel", 13f, cAccent, bold = true),
                lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            head.addView(btn("关闭", Color.TRANSPARENT, cDim) {
                selectedNode = null; connectFrom = null
                canvasView.invalidate(); renderPanel()
            })
            panel.addView(head)
            if (node.groupName.isNotEmpty()) {
                val grow = hbox()
                grow.addView(tv("所属编组：${node.groupName}" +
                    if (node.groupLocked) "（已锁定，防误触）" else "（未锁定）",
                    12f, cAmber), lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                grow.addView(btn(if (node.groupLocked) "解锁组" else "锁定组", cSurface2) {
                    val target = !node.groupLocked
                    doc.nodes.filter { it.groupId == node.groupId && node.groupId.isNotEmpty() }
                        .forEach { it.groupLocked = target }
                    saveStore(); canvasView.invalidate(); renderPanel()
                    toast(if (target) "编组已锁定" else "编组已解锁，可拖动")
                })
                panel.addView(grow)
                panel.addView(gap(6))
            }
            val titleEdit = input("节点标题").apply { setText(node.title) }
            panel.addView(titleEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
            panel.addView(gap(8))
            val promptEdit = input(
                when (node.type) {
                    "image" -> "描述要生成的图片…"
                    "video" -> "描述要生成的视频画面/动作…"
                    "audio" -> "要配音朗读的台词…"
                    "script" -> "剧本要求：一句话想法/集数/风格…"
                    else -> "要生成/改写的文本要求…"
                }, multi = true).apply { setText(node.prompt) }
            panel.addView(promptEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
            if (node.content.isNotEmpty()) {
                panel.addView(gap(8))
                val c = tv(node.content, 13f, cText)
                c.maxLines = 6
                c.setPadding(dp(12), dp(10), dp(12), dp(10))
                c.background = roundBg(Color.parseColor("#0B0F1A"), 14)
                panel.addView(c)
            }
            if (node.error.isNotEmpty()) {
                panel.addView(gap(8))
                panel.addView(tv(node.error, 12f, cRose))
            }
            if (node.refPath.isNotEmpty()) {
                panel.addView(gap(6))
                panel.addView(tv("已挂参考图（生成图片时作参考）", 12f, cDim))
            }
            panel.addView(gap(10))
            val row1 = hbox()
            row1.addView(btn(
                if (node.status == "generating") "生成中…" else "▶ 生成",
                cAccent, Color.BLACK, bold = true) {
                node.title = titleEdit.text.toString().trim().ifEmpty { node.title }
                node.prompt = promptEdit.text.toString().trim()
                saveStore()
                generateNode(doc, node) { renderPanel(); canvasView.invalidate() }
                renderPanel()
            }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.4f))
            row1.addView(View(this), lp(dp(8), 1))
            row1.addView(btn(if (connectFrom?.id == node.id) "点目标节点…" else "连线", cSurface2) {
                node.title = titleEdit.text.toString().trim().ifEmpty { node.title }
                node.prompt = promptEdit.text.toString().trim()
                connectFrom = node
                toast("再点画布上另一个节点完成连线")
                renderPanel()
            }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row1.addView(View(this), lp(dp(8), 1))
            row1.addView(btn("参考图", cSurface2) {
                node.title = titleEdit.text.toString().trim().ifEmpty { node.title }
                node.prompt = promptEdit.text.toString().trim()
                saveStore()
                pickReferenceImage(node)
            }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            panel.addView(row1)
            panel.addView(gap(8))
            val row2 = hbox()
            if (node.media.isNotEmpty() && (node.type == "video" || node.type == "audio")) {
                row2.addView(btn("▶ 播放", cAmber, Color.BLACK, bold = true) {
                    playMedia(node)
                }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                row2.addView(View(this), lp(dp(8), 1))
            }
            if (node.content.isNotEmpty() || node.media.isNotEmpty()) {
                row2.addView(btn("复制结果", cSurface2) {
                    val cm = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
                    cm.setPrimaryClip(android.content.ClipData.newPlainText(
                        "muse-canvas", node.content.ifEmpty { node.media }))
                    toast("已复制")
                }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                row2.addView(View(this), lp(dp(8), 1))
            }
            row2.addView(btn("删除节点", Color.parseColor("#3A1620"), cRose) {
                if (node.groupLocked) { toast("编组已锁定防误触，先点上方「解锁组」"); return@btn }
                doc.nodes.remove(node)
                doc.edges.removeAll { it.from == node.id || it.to == node.id }
                doc.updatedAt = System.currentTimeMillis()
                selectedNode = null; connectFrom = null
                saveStore(); canvasView.invalidate(); renderPanel()
            }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            panel.addView(row2)
        }
        refreshNodePanel = { renderPanel() }
        canvasView.onNodeTap = { node ->
            val from = connectFrom
            if (from != null && node != null && node.id != from.id) {
                if (doc.edges.none { it.from == from.id && it.to == node.id }) {
                    doc.edges.add(CEdge(from.id, node.id))
                    doc.updatedAt = System.currentTimeMillis()
                    saveStore()
                    toast("已连线：${from.title} → ${node.title}")
                }
                connectFrom = null
                selectedNode = node
            } else {
                selectedNode = node
            }
            canvasView.invalidate()
            renderPanel()
        }
        renderPanel()
        return root
    }

    private fun tidyCanvas(doc: CanvasDoc) {
        // 与空间画布一致：一键整理按工位分区、自动编组并立即锁定防误触。
        val zones = listOf(
            "script" to "剧本区", "text" to "剧本区",
            "image" to "资产/图片区", "video" to "视频区", "audio" to "音频区",
        )
        val zoneOrder = listOf("剧本区", "资产/图片区", "视频区", "音频区")
        val grouped = doc.nodes.groupBy { n ->
            zones.firstOrNull { it.first == n.type }?.second ?: "剧本区"
        }
        var zoneX = 0f
        for (zone in zoneOrder) {
            val nodes = grouped[zone].orEmpty()
            if (nodes.isEmpty()) continue
            val gid = "g-" + zone.hashCode().toUInt().toString(16)
            nodes.forEachIndexed { i, node ->
                node.x = zoneX + (i % 2) * 290f
                node.y = 70f + (i / 2) * 210f
                node.groupId = gid
                node.groupName = zone
                node.groupLocked = true
            }
            zoneX += 640f
        }
        doc.updatedAt = System.currentTimeMillis()
        saveStore()
        canvasViewRef?.resetView()
    }

    private fun playMedia(node: CNode) {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val video = VideoView(this)
        box.addView(video, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(420)))
        val dialog = AlertDialog.Builder(this)
            .setTitle(node.title)
            .setView(box)
            .setNegativeButton("关闭") { _, _ -> video.stopPlayback() }
            .create()
        dialog.setOnDismissListener { video.stopPlayback() }
        dialog.show()
        try {
            if (node.media.startsWith("http")) video.setVideoURI(Uri.parse(node.media))
            else video.setVideoPath(node.media)
            val mc = MediaController(this)
            mc.setAnchorView(video)
            video.setMediaController(mc)
            video.setOnPreparedListener { it.start() }
            video.setOnErrorListener { _, _, _ ->
                toast("播放失败，文件可能还没下载完整")
                true
            }
        } catch (e: Exception) {
            toast("播放失败：${e.message}")
        }
    }

    // 无限画布视图：节点卡 + 粗连线 + 平移/缩放/拖节点
    inner class CanvasView(private val doc: CanvasDoc) : View(this@MainActivity) {
        var scale = 1f
        var offsetX = 40f
        var offsetY = 40f
        var onNodeTap: ((CNode?) -> Unit)? = null

        private val nodeW = 240f
        private val nodeH = 150f
        private val bitmaps = mutableMapOf<String, Bitmap>()
        private val loading = mutableSetOf<String>()

        private val bgPaint = Paint().apply { color = cBg }
        private val dotPaint = Paint().apply { color = Color.parseColor("#1C2740") }
        private val edgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = cAccent; style = Paint.Style.STROKE
            strokeWidth = 5f; strokeCap = Paint.Cap.ROUND
            alpha = 200
        }
        private val cardPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#161E30"); style = Paint.Style.FILL
        }
        private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; strokeWidth = 2f
        }
        private val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = cText; textSize = 30f; typeface = Typeface.DEFAULT_BOLD
        }
        private val bodyPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = cDim; textSize = 24f
        }
        private val tagPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = cAccent; textSize = 22f; typeface = Typeface.DEFAULT_BOLD
        }

        fun resetView() { scale = 1f; offsetX = 40f; offsetY = 40f; invalidate() }

        private fun bitmapFor(path: String): Bitmap? {
            bitmaps[path]?.let { return it }
            if (loading.contains(path)) return null
            loading.add(path)
            thread {
                try {
                    val bmp = if (path.startsWith("http")) {
                        val (_, bytes) = Http.request("GET", path)
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    } else {
                        BitmapFactory.decodeFile(path)
                    }
                    if (bmp != null) {
                        val maxW = 480
                        val scaled = if (bmp.width > maxW) {
                            Bitmap.createScaledBitmap(
                                bmp, maxW, (bmp.height * maxW / bmp.width).coerceAtLeast(1), true)
                        } else bmp
                        bitmaps[path] = scaled
                    }
                } catch (_: Exception) { }
                loading.remove(path)
                post { invalidate() }
            }
            return null
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), bgPaint)
            // 点阵背景
            val step = 56f * scale
            if (step > 14f) {
                var gx = offsetX % step
                while (gx < width) {
                    var gy = offsetY % step
                    while (gy < height) {
                        canvas.drawCircle(gx, gy, 2.2f, dotPaint)
                        gy += step
                    }
                    gx += step
                }
            }
            canvas.save()
            canvas.translate(offsetX, offsetY)
            canvas.scale(scale, scale)

            // 编组底框（锁定防误触）
            val groupPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.parseColor("#141D33"); style = Paint.Style.FILL
            }
            val groupBorder = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = cAmber; style = Paint.Style.STROKE; strokeWidth = 2.5f; alpha = 170
            }
            val groupTitle = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = cAmber; textSize = 26f; typeface = Typeface.DEFAULT_BOLD
            }
            for ((gid, members) in doc.nodes.filter { it.groupId.isNotEmpty() }.groupBy { it.groupId }) {
                val minX = members.minOf { it.x } - 24f
                val minY = members.minOf { it.y } - 58f
                val maxX = members.maxOf { it.x } + nodeW + 24f
                val maxY = members.maxOf { it.y } + nodeH + 24f
                val gr = RectF(minX, minY, maxX, maxY)
                canvas.drawRoundRect(gr, 26f, 26f, groupPaint)
                canvas.drawRoundRect(gr, 26f, 26f, groupBorder)
                val lock = if (members.any { it.groupLocked }) "🔒" else "🔓"
                canvas.drawText("$lock ${members.first().groupName} · ${members.size}个节点",
                    minX + 20f, minY + 38f, groupTitle)
            }

            val byId = doc.nodes.associateBy { it.id }
            for (edge in doc.edges) {
                val a = byId[edge.from] ?: continue
                val b = byId[edge.to] ?: continue
                val x1 = a.x + nodeW; val y1 = a.y + nodeH / 2
                val x2 = b.x; val y2 = b.y + nodeH / 2
                val path = Path()
                path.moveTo(x1, y1)
                val dx = maxOf(60f, kotlin.math.abs(x2 - x1) / 2)
                path.cubicTo(x1 + dx, y1, x2 - dx, y2, x2, y2)
                canvas.drawPath(path, edgePaint)
                canvas.drawCircle(x1, y1, 7f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = cAccent })
                canvas.drawCircle(x2, y2, 7f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = cAccent })
            }

            if (doc.nodes.isEmpty()) {
                val hint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = cDim; textSize = 30f; textAlign = Paint.Align.CENTER
                }
                val cx = (width / 2f - offsetX) / scale
                val cy = (height / 2f - offsetY) / scale
                canvas.drawText("空画布：点上面＋图片/＋视频加节点", cx, cy, hint)
                canvas.drawText("或去 Agent 一句话全自动建节点生成", cx, cy + 48f, hint)
            }

            for (node in doc.nodes) {
                val rect = RectF(node.x, node.y, node.x + nodeW, node.y + nodeH)
                canvas.drawRoundRect(rect, 22f, 22f, cardPaint)
                borderPaint.color = when {
                    connectFrom?.id == node.id -> cAmber
                    selectedNode?.id == node.id -> cAccent
                    node.status == "generating" -> cAmber
                    node.status == "failed" -> cRose
                    else -> Color.parseColor("#2A3448")
                }
                borderPaint.strokeWidth = if (selectedNode?.id == node.id) 4f else 2f
                canvas.drawRoundRect(rect, 22f, 22f, borderPaint)

                val typeLabel = when (node.type) {
                    "image" -> "图片"; "video" -> "视频"; "audio" -> "音频"
                    "script" -> "剧本"; else -> "文本"
                }
                val statusLabel = when (node.status) {
                    "generating" -> "生成中…"; "done" -> "已生成"
                    "failed" -> "失败"; else -> "待生成"
                }
                canvas.drawText("$typeLabel · $statusLabel", node.x + 18f, node.y + 36f, tagPaint)

                val imgPath = when {
                    node.type == "image" && node.media.isNotEmpty() -> node.media
                    node.refPath.isNotEmpty() -> node.refPath
                    else -> ""
                }
                val bmp = if (imgPath.isNotEmpty()) bitmapFor(imgPath) else null
                if (bmp != null) {
                    val dst = RectF(node.x + 14f, node.y + 48f, node.x + nodeW - 14f, node.y + nodeH - 14f)
                    canvas.save()
                    val clip = Path()
                    clip.addRoundRect(dst, 14f, 14f, Path.Direction.CW)
                    canvas.clipPath(clip)
                    val srcRatio = bmp.width.toFloat() / bmp.height
                    val dstRatio = dst.width() / dst.height()
                    val src = if (srcRatio > dstRatio) {
                        val w = (bmp.height * dstRatio).toInt()
                        android.graphics.Rect((bmp.width - w) / 2, 0, (bmp.width + w) / 2, bmp.height)
                    } else {
                        val h = (bmp.width / dstRatio).toInt()
                        android.graphics.Rect(0, (bmp.height - h) / 2, bmp.width, (bmp.height + h) / 2)
                    }
                    canvas.drawBitmap(bmp, src, dst, Paint(Paint.ANTI_ALIAS_FLAG))
                    canvas.restore()
                    // 标题压在图上
                    val tp = TextPaint(titlePaint).apply {
                        setShadowLayer(6f, 0f, 2f, Color.BLACK)
                    }
                    canvas.drawText(ellipsize(node.title, tp, nodeW - 36f),
                        node.x + 18f, node.y + nodeH - 22f, tp)
                } else {
                    canvas.drawText(ellipsize(node.title, titlePaint, nodeW - 36f),
                        node.x + 18f, node.y + 76f, titlePaint)
                    val body = node.content.ifEmpty { node.prompt }
                        .ifEmpty { node.error }
                        .ifEmpty { "点节点写提示词，点生成" }
                    val layout = StaticLayout.Builder
                        .obtain(body, 0, body.length, bodyPaint, (nodeW - 36f).toInt())
                        .setMaxLines(3)
                        .setEllipsize(android.text.TextUtils.TruncateAt.END)
                        .build()
                    canvas.save()
                    canvas.translate(node.x + 18f, node.y + 90f)
                    layout.draw(canvas)
                    canvas.restore()
                    if (node.type == "video" || node.type == "audio") {
                        if (node.media.isNotEmpty()) {
                            canvas.drawText("▶ 已生成，点节点播放",
                                node.x + 18f, node.y + nodeH - 18f, tagPaint)
                        }
                    }
                }
            }
            canvas.restore()
        }

        private fun ellipsize(text: String, paint: TextPaint, maxW: Float): String {
            if (paint.measureText(text) <= maxW) return text
            var t = text
            while (t.isNotEmpty() && paint.measureText("$t…") > maxW) t = t.dropLast(1)
            return "$t…"
        }

        private fun nodeAt(sx: Float, sy: Float): CNode? {
            val wx = (sx - offsetX) / scale
            val wy = (sy - offsetY) / scale
            return doc.nodes.lastOrNull {
                wx in it.x..(it.x + nodeW) && wy in it.y..(it.y + nodeH)
            }
        }

        private var downX = 0f
        private var downY = 0f
        private var lastX = 0f
        private var lastY = 0f
        private var dragNode: CNode? = null
        private var moved = false
        private var scaling = false

        private val scaleDetector = ScaleGestureDetector(
            this@MainActivity,
            object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
                override fun onScale(detector: ScaleGestureDetector): Boolean {
                    val newScale = (scale * detector.scaleFactor).coerceIn(0.25f, 2.5f)
                    val fx = detector.focusX
                    val fy = detector.focusY
                    offsetX = fx - (fx - offsetX) * (newScale / scale)
                    offsetY = fy - (fy - offsetY) * (newScale / scale)
                    scale = newScale
                    scaling = true
                    invalidate()
                    return true
                }
            })

        override fun onTouchEvent(event: MotionEvent): Boolean {
            scaleDetector.onTouchEvent(event)
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.x; downY = event.y
                    lastX = event.x; lastY = event.y
                    moved = false; scaling = false
                    dragNode = nodeAt(event.x, event.y)
                    parent?.requestDisallowInterceptTouchEvent(true)
                }
                MotionEvent.ACTION_MOVE -> {
                    if (event.pointerCount > 1) { moved = true; return true }
                    val dx = event.x - lastX
                    val dy = event.y - lastY
                    if (kotlin.math.abs(event.x - downX) + kotlin.math.abs(event.y - downY) > 14f) {
                        moved = true
                    }
                    if (moved && !scaling) {
                        val node = dragNode
                        if (node != null && !node.groupLocked) {
                            node.x += dx / scale
                            node.y += dy / scale
                        } else {
                            offsetX += dx
                            offsetY += dy
                        }
                        invalidate()
                    }
                    lastX = event.x; lastY = event.y
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        onNodeTap?.invoke(nodeAt(event.x, event.y))
                    } else if (dragNode != null) {
                        doc.updatedAt = System.currentTimeMillis()
                        saveStore()
                    }
                    dragNode = null
                }
                MotionEvent.ACTION_CANCEL -> dragNode = null
            }
            return true
        }
    }

    // ---------- 生成引擎（厂商 API Key / 卡密后端） ----------
    private fun authHeaders(cfg: VendorConfig): Map<String, String> =
        if (cfg.kind == "anthropic") {
            mapOf("x-api-key" to cfg.apiKey, "anthropic-version" to "2023-06-01")
        } else {
            mapOf("Authorization" to "Bearer ${cfg.apiKey}")
        }

    private fun vendorChat(cfg: VendorConfig, system: String, user: String): String {
        val base = cfg.baseUrl.trimEnd('/')
        if (cfg.textModel.isEmpty()) throw Exception("这个厂商还没填文本模型名，去「我的」补上")
        return if (cfg.kind == "anthropic") {
            val body = JSONObject().apply {
                put("model", cfg.textModel)
                put("max_tokens", 4096)
                put("system", system)
                put("messages", JSONArray().put(
                    JSONObject().put("role", "user").put("content", user)))
            }
            val (code, text) = Http.postJson("$base/messages", authHeaders(cfg), body)
            if (code !in 200..299) throw Exception(Http.errText(code, text))
            val arr = JSONObject(text).optJSONArray("content")
            val sb = StringBuilder()
            if (arr != null) for (i in 0 until arr.length()) {
                sb.append(arr.optJSONObject(i)?.optString("text") ?: "")
            }
            sb.toString().trim().ifEmpty { throw Exception("厂商返回了空内容") }
        } else {
            val body = JSONObject().apply {
                put("model", cfg.textModel)
                put("messages", JSONArray()
                    .put(JSONObject().put("role", "system").put("content", system))
                    .put(JSONObject().put("role", "user").put("content", user)))
            }
            val (code, text) = Http.postJson("$base/chat/completions", authHeaders(cfg), body)
            if (code !in 200..299) throw Exception(Http.errText(code, text))
            val msg = JSONObject(text).optJSONArray("choices")
                ?.optJSONObject(0)?.optJSONObject("message")
            val content = msg?.optString("content")?.trim().orEmpty()
            content.ifEmpty { throw Exception("厂商返回了空内容") }
        }
    }

    private fun saveMediaBytes(node: CNode, ext: String, bytes: ByteArray): String {
        val dir = File(filesDir, "media").apply { mkdirs() }
        val out = File(dir, "${node.id}-${System.currentTimeMillis()}.$ext")
        out.writeBytes(bytes)
        return out.absolutePath
    }

    private fun vendorImage(cfg: VendorConfig, node: CNode): String {
        val base = cfg.baseUrl.trimEnd('/')
        val model = cfg.imageModel.ifEmpty { cfg.textModel }
        if (model.isEmpty()) throw Exception("这个厂商还没填图片模型名，去「我的」补上")
        if (cfg.kind == "anthropic") throw Exception("Claude 官方接口不生成图片，换 OpenAI/通义/智谱等厂商或填中转地址")
        // 有参考图走 images/edits（multipart），没有走 images/generations
        if (node.refPath.isNotEmpty() && File(node.refPath).exists()) {
            val boundary = "----muse${System.currentTimeMillis()}"
            val out = java.io.ByteArrayOutputStream()
            fun field(name: String, value: String) {
                out.write("--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n"
                    .toByteArray(Charsets.UTF_8))
            }
            field("model", model)
            field("prompt", node.prompt)
            field("n", "1")
            out.write(("--$boundary\r\nContent-Disposition: form-data; name=\"image\"; " +
                "filename=\"ref.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n").toByteArray(Charsets.UTF_8))
            out.write(File(node.refPath).readBytes())
            out.write("\r\n--$boundary--\r\n".toByteArray(Charsets.UTF_8))
            val headers = authHeaders(cfg).toMutableMap()
            headers["Content-Type"] = "multipart/form-data; boundary=$boundary"
            val (code, bytes) = Http.request("POST", "$base/images/edits", headers, out.toByteArray())
            val text = String(bytes, Charsets.UTF_8)
            if (code !in 200..299) throw Exception(Http.errText(code, text))
            return parseImageResult(node, text)
        }
        val body = JSONObject().apply {
            put("model", model)
            put("prompt", node.prompt)
            put("n", 1)
            put("size", "1024x1024")
        }
        val (code, text) = Http.postJson("$base/images/generations", authHeaders(cfg), body)
        if (code !in 200..299) throw Exception(Http.errText(code, text))
        return parseImageResult(node, text)
    }

    private fun parseImageResult(node: CNode, text: String): String {
        val data = JSONObject(text).optJSONArray("data")?.optJSONObject(0)
            ?: throw Exception("厂商没返回图片数据")
        val b64 = data.optString("b64_json")
        if (b64.isNotEmpty()) {
            val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
            return saveMediaBytes(node, "png", bytes)
        }
        val url = data.optString("url")
        if (url.isNotEmpty()) {
            val (code, bytes) = Http.request("GET", url)
            if (code !in 200..299) throw Exception("图片下载失败（$code）")
            return saveMediaBytes(node, "jpg", bytes)
        }
        throw Exception("厂商没返回图片地址")
    }

    private fun vendorVideo(cfg: VendorConfig, node: CNode, onProgress: (String) -> Unit): String {
        val base = cfg.baseUrl.trimEnd('/')
        val model = cfg.videoModel
        if (model.isEmpty()) {
            throw Exception("这个厂商还没填视频模型名：去「我的」给它填视频模型（如 sora-2 / 即梦·可灵中转模型名）再生成")
        }
        if (cfg.kind == "anthropic") throw Exception("Claude 官方接口不生成视频，换即梦/可灵中转或 OpenAI")
        val body = JSONObject().apply {
            put("model", model)
            put("prompt", node.prompt)
            put("seconds", "10")
            put("size", "720x1280")
        }
        val (code, text) = Http.postJson("$base/videos", authHeaders(cfg), body)
        if (code !in 200..299) throw Exception(Http.errText(code, text))
        val created = JSONObject(text)
        directVideoUrl(created)?.let { return downloadVideo(node, it) }
        val taskId = created.optString("id").ifEmpty { created.optString("task_id") }
        if (taskId.isEmpty()) throw Exception("厂商没返回视频任务号")
        // 轮询任务
        val deadline = System.currentTimeMillis() + 8 * 60 * 1000
        while (System.currentTimeMillis() < deadline) {
            Thread.sleep(8000)
            val (pcode, ptext) = Http.get("$base/videos/$taskId", authHeaders(cfg))
            if (pcode !in 200..299) throw Exception(Http.errText(pcode, ptext))
            val o = JSONObject(ptext)
            val status = o.optString("status").lowercase()
            onProgress("视频生成中（$status）…")
            when (status) {
                "completed", "succeeded", "success", "done" -> {
                    directVideoUrl(o)?.let { return downloadVideo(node, it) }
                    // OpenAI Sora 风格：下载 content
                    val (dcode, bytes) = Http.request(
                        "GET", "$base/videos/$taskId/content", authHeaders(cfg))
                    if (dcode in 200..299 && bytes.size > 10000) {
                        return saveMediaBytes(node, "mp4", bytes)
                    }
                    throw Exception("视频已完成但下载不到成片（$dcode）")
                }
                "failed", "error", "cancelled" -> {
                    val err = o.optJSONObject("error")?.optString("message")
                        ?: o.optString("error")
                    throw Exception("视频生成失败：${err.ifEmpty { status }}")
                }
            }
        }
        throw Exception("视频生成超时（8 分钟），稍后点生成重试")
    }

    private fun directVideoUrl(o: JSONObject): String? {
        for (key in listOf("url", "video_url", "output_url", "download_url")) {
            val v = o.optString(key)
            if (v.startsWith("http")) return v
        }
        val data = o.optJSONArray("data")?.optJSONObject(0)
        if (data != null) {
            for (key in listOf("url", "video_url")) {
                val v = data.optString(key)
                if (v.startsWith("http")) return v
            }
        }
        return null
    }

    private fun downloadVideo(node: CNode, url: String): String {
        val (code, bytes) = Http.request("GET", url, timeoutMs = 300000)
        if (code !in 200..299) throw Exception("视频下载失败（$code）")
        return saveMediaBytes(node, "mp4", bytes)
    }

    private fun vendorAudio(cfg: VendorConfig, node: CNode): String {
        val base = cfg.baseUrl.trimEnd('/')
        if (cfg.kind == "anthropic") throw Exception("Claude 官方接口不合成语音，换 OpenAI 或中转地址")
        val body = JSONObject().apply {
            put("model", if (cfg.presetId == "openai") "tts-1" else cfg.textModel.ifEmpty { "tts-1" })
            put("input", node.prompt)
            put("voice", "alloy")
        }
        val headers = authHeaders(cfg).toMutableMap()
        headers["Content-Type"] = "application/json"
        val (code, bytes) = Http.request(
            "POST", "$base/audio/speech", headers,
            body.toString().toByteArray(Charsets.UTF_8))
        if (code !in 200..299) throw Exception(Http.errText(code, String(bytes, Charsets.UTF_8)))
        return saveMediaBytes(node, "mp3", bytes)
    }

    /** 卡密后端生成：接口待接入时如实返回后端原话，不假装生成。 */
    private fun cardGenerate(node: CNode): String {
        val body = JSONObject().apply {
            put("type", node.type)
            put("prompt", node.prompt)
            put("duration", 10)
            put("resolution", "720p")
        }
        val (code, text) = Http.postJson(
            "$CARD_API/api/generate",
            mapOf("Authorization" to "Bearer $cardToken"), body)
        val o = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
        if (code !in 200..299 || !o.optBoolean("ok", false)) {
            throw Exception(o.optString("error").ifEmpty { Http.errText(code, text) })
        }
        val result = o.optJSONObject("result")
        val url = result?.optString("url").orEmpty()
        val txt = result?.optString("text").orEmpty()
        return url.ifEmpty { txt }.ifEmpty {
            throw Exception("卡密后端已受理但没返回结果，稍后重试")
        }
    }

    /**
     * 生成一个节点。厂商 Key 优先；没 Key 走卡密后端；都没有就
     * 明确提示去填，不假生成。onDone 在主线程回调。
     */
    private fun generateNode(doc: CanvasDoc, node: CNode, onDone: () -> Unit) {
        if (node.status == "generating") return
        if (node.prompt.isBlank()) {
            toast("先给节点写提示词再生成")
            onDone()
            return
        }
        val cfg = enabledVendor()
        if (cfg == null && cardToken.isEmpty()) {
            node.status = "failed"
            node.error = "还没填厂商 API Key 也没登录卡密：去「我的」填一个 Key（OpenAI/通义/智谱等）或输卡密，就能真生成。"
            saveStore()
            toast("先去「我的」填 API Key 或卡密")
            onDone()
            return
        }
        node.status = "generating"
        node.error = ""
        doc.updatedAt = System.currentTimeMillis()
        saveStore()
        canvasViewRef?.invalidate()
        thread {
            var failure: String? = null
            try {
                if (cfg != null) {
                    when (node.type) {
                        "image" -> node.media = vendorImage(cfg, node)
                        "video" -> node.media = vendorVideo(cfg, node) { msg ->
                            runOnUiThread { toast(msg) }
                        }
                        "audio" -> node.media = vendorAudio(cfg, node)
                        "script" -> node.content = vendorChat(cfg,
                            "你是短剧编剧。按要求写可直接拍摄的剧本：人物、场景、分镜、台词齐全，中文输出。",
                            node.prompt)
                        else -> node.content = vendorChat(cfg,
                            "你是创作助手，按要求直接给出成品文本，不要解释过程。",
                            node.prompt)
                    }
                } else {
                    val out = cardGenerate(node)
                    if (out.startsWith("http")) node.media = out else node.content = out
                }
                node.status = "done"
            } catch (e: Exception) {
                node.status = "failed"
                failure = e.message ?: e.javaClass.simpleName
                node.error = failure ?: "生成失败"
            }
            doc.updatedAt = System.currentTimeMillis()
            runOnUiThread {
                saveStore()
                canvasViewRef?.invalidate()
                if (failure != null) toast("生成失败：$failure")
                else toast("「${node.title}」生成好了")
                onDone()
            }
        }
    }

    // ---------- Agent ----------
    private data class ChatMsg(val role: String, val text: String)
    private val chatMessages = mutableListOf<ChatMsg>()
    private var agentBusy = false
    private var fullAuto = true
    private var agentListRef: LinearLayout? = null
    private var agentScrollRef: ScrollView? = null

    private fun buildAgentScreen(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(cBg)
        }
        val bar = hbox().apply { setPadding(dp(16), dp(12), dp(12), dp(6)) }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(tv("Agent 创作", 20f, cText, bold = true))
        col.addView(tv("一句话下单：规划 → 在「${currentCanvas().title}」建节点连线 → 逐个真生成", 12f, cDim))
        bar.addView(col, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val autoSwitch = Switch(this).apply {
            text = "全自动"
            setTextColor(cText)
            textSize = 13f
            isChecked = fullAuto
            setOnCheckedChangeListener { _, checked -> fullAuto = checked }
        }
        bar.addView(autoSwitch)
        root.addView(bar)

        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(10), dp(16), dp(10))
        }
        agentListRef = list
        val scroll = ScrollView(this).apply { addView(list) }
        agentScrollRef = scroll
        root.addView(scroll, lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        renderChat()

        val composer = hbox().apply { setPadding(dp(12), dp(8), dp(12), dp(12)) }
        val edit = input("说你想做什么，或点 Skill 一键运行…", multi = true)
        edit.minLines = 1
        edit.maxLines = 4
        composer.addView(edit, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        composer.addView(View(this), lp(dp(8), 1))
        composer.addView(btn("🎤", cSurface2) { startVoice(edit) })
        composer.addView(View(this), lp(dp(8), 1))
        composer.addView(btn("发送", cAccent, Color.BLACK, bold = true) {
            val text = edit.text.toString().trim()
            if (text.isEmpty()) toast("先写一句话")
            else {
                edit.setText("")
                agentSend(text)
            }
        })
        root.addView(composer)
        return root
    }

    private fun renderChat() {
        val list = agentListRef ?: return
        list.removeAllViews()
        if (chatMessages.isEmpty()) {
            list.addView(tv(
                "比如：「做一条猫咪厨房搞笑短视频，先出剧本再出分镜图和视频」\n" +
                    "或去 Skill 中心点一键运行。生成走你在「我的」填的厂商 API Key / 卡密。",
                13f, cDim))
        }
        for (msg in chatMessages) {
            val mine = msg.role == "user"
            val bubble = tv(msg.text, 14f, if (mine) Color.BLACK else cText)
            bubble.background = roundBg(if (mine) cAccent else cSurface, 18)
            bubble.setPadding(dp(14), dp(10), dp(14), dp(10))
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = if (mine) Gravity.END else Gravity.START
            }
            val params = lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT)
            params.bottomMargin = dp(10)
            row.addView(bubble, params)
            list.addView(row, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        agentScrollRef?.post { agentScrollRef?.fullScroll(View.FOCUS_DOWN) }
    }

    private fun addChat(role: String, text: String) {
        chatMessages.add(ChatMsg(role, text))
        if (screen == "agent") renderChat()
    }

    /** Agent 下单：切到 Agent 页，规划建节点，全自动逐个生成。 */
    private fun agentSend(text: String) {
        if (screen != "agent") showScreen("agent")
        if (agentBusy) {
            toast("Agent 正忙着上一单，等它跑完再发")
            return
        }
        addChat("user", text)
        val cfg = enabledVendor()
        if (cfg == null) {
            addChat("agent",
                if (cardToken.isNotEmpty())
                    "你现在走的是卡密通道：卡密后端生成接口待接入前，Agent 规划需要一个厂商文本模型。去「我的」填任意一个厂商 API Key（DeepSeek/Kimi 很便宜）启用后，我就能规划建节点并真生成。"
                else
                    "还没填厂商 API Key，Agent 没法规划生成。去「我的」填一个 Key（OpenAI/Claude/Gemini/DeepSeek/通义/豆包/智谱/Kimi 都行）保存并启用，再回来发一遍；或输卡密登录。")
            return
        }
        agentBusy = true
        addChat("agent", "收到，正在规划节点…")
        val doc = currentCanvas()
        thread {
            try {
                val system = """
                    你是无限画布 Agent。把用户需求拆成画布节点工作流，只输出 JSON，不要解释。
                    格式：{"reply":"一句话说明你建了什么","nodes":[{"type":"script|text|image|video|audio","title":"节点名","prompt":"给生成模型的完整提示词"}],"edges":[[0,1]]}
                    规则：节点 3-9 个；短剧/视频类必须先剧本→角色/场景图→分镜图→视频→配音的链；图片/视频 prompt 写清画面、风格、比例（竖屏9:16优先）；edges 用节点下标表示先后依赖；prompt 必须自包含，不写"同上"。
                """.trimIndent()
                val raw = vendorChat(cfg, system, text)
                val jsonText = raw.substring(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
                val plan = JSONObject(jsonText)
                val nodesArr = plan.optJSONArray("nodes") ?: JSONArray()
                val created = mutableListOf<CNode>()
                val baseX = (doc.nodes.maxOfOrNull { it.x } ?: -300f) + 320f
                for (i in 0 until nodesArr.length()) {
                    val o = nodesArr.optJSONObject(i) ?: continue
                    val type = o.optString("type", "text")
                        .takeIf { it in listOf("text", "image", "video", "audio", "script") }
                        ?: "text"
                    val node = CNode(
                        type = type,
                        title = o.optString("title", "节点${i + 1}"),
                        prompt = o.optString("prompt"),
                        x = baseX + (i % 3) * 300f,
                        y = (i / 3) * 220f,
                    )
                    created.add(node)
                    doc.nodes.add(node)
                }
                val edgesArr = plan.optJSONArray("edges")
                if (edgesArr != null) for (i in 0 until edgesArr.length()) {
                    val pair = edgesArr.optJSONArray(i) ?: continue
                    val a = created.getOrNull(pair.optInt(0, -1)) ?: continue
                    val b = created.getOrNull(pair.optInt(1, -1)) ?: continue
                    if (a.id != b.id) doc.edges.add(CEdge(a.id, b.id))
                }
                doc.updatedAt = System.currentTimeMillis()
                val reply = plan.optString("reply", "已建 ${created.size} 个节点")
                runOnUiThread {
                    saveStore()
                    addChat("agent", "$reply\n已在画布「${doc.title}」建 ${created.size} 个节点" +
                        if (fullAuto) "，开始逐个生成…" else "。全自动关着，去画布点节点逐个生成。")
                }
                if (fullAuto) {
                    for (node in created) {
                        val latch = java.util.concurrent.CountDownLatch(1)
                        runOnUiThread {
                            generateNode(doc, node) { latch.countDown() }
                        }
                        latch.await(10, java.util.concurrent.TimeUnit.MINUTES)
                        runOnUiThread {
                            addChat("agent", when (node.status) {
                                "done" -> "✅「${node.title}」生成好了"
                                else -> "⚠️「${node.title}」没生成成：${node.error}"
                            })
                        }
                    }
                    runOnUiThread {
                        addChat("agent", "这一单跑完了，去「画布」看节点成果；要改哪个节点点它重新生成。")
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    addChat("agent", "规划失败：${e.message ?: e.javaClass.simpleName}\n检查「我的」里 Key/模型名对不对，再发一遍。")
                }
            } finally {
                agentBusy = false
            }
        }
    }

    // ---------- 我的：API Key / 卡密 / 更新 ----------
    private var activeVendorId = "openai"

    private fun buildMeScreen(): View {
        val box = vbox(16)
        box.addView(tv("我的", 22f, cText, bold = true))
        box.addView(tv("原生版 v${currentVersionName()} · 生成走你自己的厂商 API Key 或卡密，Key 只存这台手机。", 13f, cDim))
        box.addView(gap(18))

        box.addView(tv("API Key 设置中心", 17f, cText, bold = true))
        box.addView(gap(4))
        box.addView(tv("各大厂商大模型 Key 自己填，保存并启用后画布/Agent 直接用它真生成。", 12f, cDim))
        box.addView(gap(10))

        val chipRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        box.addView(HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(chipRow)
        })
        box.addView(gap(12))
        val formBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        box.addView(formBox)

        fun renderForm() {
            chipRow.removeAllViews()
            for (p in VENDORS) {
                val saved = vendorConfigs[p.id]
                val active = p.id == activeVendorId
                val label = p.name + when {
                    saved?.enabled == true -> " ●"
                    saved != null -> " ○"
                    else -> ""
                }
                val b = btn(label, if (active) cAccent else cSurface2,
                    if (active) Color.BLACK else cText, bold = active) {
                    activeVendorId = p.id; renderForm()
                }
                b.textSize = 13f
                val params = lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT)
                params.marginEnd = dp(8)
                chipRow.addView(b, params)
            }
            val preset = VENDORS.first { it.id == activeVendorId }
            val saved = vendorConfigs[preset.id]
            formBox.removeAllViews()
            formBox.addView(tv("${preset.name} — ${preset.note}", 13f, cDim))
            formBox.addView(gap(10))
            formBox.addView(tv("${preset.name} API Key", 13f, cText, bold = true))
            formBox.addView(gap(4))
            val keyEdit = input("粘贴你的 API Key（只存本机）", password = true)
                .apply { setText(saved?.apiKey ?: "") }
            formBox.addView(keyEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
            formBox.addView(gap(10))
            formBox.addView(tv("接口地址 Base URL", 13f, cText, bold = true))
            formBox.addView(gap(4))
            val baseEdit = input("https://…/v1")
                .apply { setText(saved?.baseUrl ?: preset.baseUrl) }
            formBox.addView(baseEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
            formBox.addView(gap(10))
            formBox.addView(tv("文本模型", 13f, cText, bold = true))
            formBox.addView(gap(4))
            val textEdit = input("如 gpt-4o / deepseek-chat / qwen-plus")
                .apply { setText(saved?.textModel ?: preset.textModel) }
            formBox.addView(textEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
            formBox.addView(gap(10))
            formBox.addView(tv("图片模型（没有可留空）", 13f, cText, bold = true))
            formBox.addView(gap(4))
            val imageEdit = input("如 gpt-image-1 / cogview-4 / wanx2.1-t2i-turbo")
                .apply { setText(saved?.imageModel ?: preset.imageModel) }
            formBox.addView(imageEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
            formBox.addView(gap(10))
            formBox.addView(tv("视频模型（没有可留空）", 13f, cText, bold = true))
            formBox.addView(gap(4))
            val videoEdit = input("如 sora-2 / 即梦·可灵中转模型名")
                .apply { setText(saved?.videoModel ?: preset.videoModel) }
            formBox.addView(videoEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT))
            if (saved != null) {
                formBox.addView(gap(8))
                formBox.addView(tv(
                    "本机已保存：${maskKey(saved.apiKey)} · ${if (saved.enabled) "已启用" else "未启用"}",
                    12f, cDim))
            }
            val status = tv("", 13f, cAccent)
            formBox.addView(gap(12))
            val row = hbox()
            row.addView(btn("保存并启用", cAccent, Color.BLACK, bold = true) {
                val key = keyEdit.text.toString().trim()
                val base = baseEdit.text.toString().trim()
                if (key.isEmpty()) { status.text = "先把这个厂商的 API Key 粘进来再保存"; return@btn }
                if (base.isEmpty()) { status.text = "接口地址不能为空（即梦/可灵/自定义需填厂商或中转地址）"; return@btn }
                // 同一时间只启用一个厂商，避免扣错余额
                vendorConfigs.keys.toList().forEach { k ->
                    vendorConfigs[k]?.let { vendorConfigs[k] = it.copy(enabled = false) }
                }
                vendorConfigs[preset.id] = VendorConfig(
                    preset.id, key, base,
                    textEdit.text.toString().trim(),
                    imageEdit.text.toString().trim(),
                    videoEdit.text.toString().trim(),
                    enabled = true,
                )
                saveVendors()
                status.text = "已保存并启用 ${preset.name}（${maskKey(key)}），去画布/Agent 直接生成"
                renderForm()
            }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.3f))
            row.addView(View(this), lp(dp(8), 1))
            row.addView(btn("测试连接", cSurface2) {
                val key = keyEdit.text.toString().trim()
                val base = baseEdit.text.toString().trim().trimEnd('/')
                if (key.isEmpty() || base.isEmpty()) {
                    status.text = "先填 Key 和接口地址再测试"; return@btn
                }
                status.text = "正在连接厂商接口…"
                thread {
                    val result = try {
                        val cfg = VendorConfig(preset.id, key, base, "", "", "", false)
                        val (code, text) = Http.get("$base/models", authHeaders(cfg))
                        if (code in 200..299) {
                            val count = try {
                                JSONObject(text).optJSONArray("data")?.length() ?: 0
                            } catch (_: Exception) { 0 }
                            "连接成功 ✅" + if (count > 0) "，厂商返回 $count 个模型" else ""
                        } else Http.errText(code, text)
                    } catch (e: Exception) {
                        "连接失败：${e.message ?: e.javaClass.simpleName}"
                    }
                    runOnUiThread { status.text = result }
                }
            }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            if (saved != null) {
                row.addView(View(this), lp(dp(8), 1))
                row.addView(btn("删除", Color.parseColor("#3A1620"), cRose) {
                    vendorConfigs.remove(preset.id)
                    saveVendors()
                    renderForm()
                }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.7f))
            }
            formBox.addView(row)
            formBox.addView(gap(8))
            formBox.addView(status)
        }
        renderForm()

        box.addView(gap(26))
        box.addView(tv("卡密", 17f, cText, bold = true))
        box.addView(gap(4))
        box.addView(tv("输卡密登录查余额；没填厂商 Key 时生成走卡密后端（接口待接入会如实提示、不扣分）。", 12f, cDim))
        box.addView(gap(10))
        val cardEdit = input("粘贴你的卡密", password = true)
        box.addView(cardEdit, lp(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT))
        box.addView(gap(10))
        val cardStatus = tv(
            if (cardToken.isNotEmpty()) "已登录卡密：$cardInfo" else "还没登录卡密",
            13f, if (cardToken.isNotEmpty()) cAccent else cDim)
        val cardRow = hbox()
        cardRow.addView(btn("卡密登录", cAmber, Color.BLACK, bold = true) {
            val key = cardEdit.text.toString().trim()
            if (key.isEmpty()) { cardStatus.text = "先粘贴卡密再登录"; return@btn }
            cardStatus.text = "正在校验卡密…"
            thread {
                val result = try {
                    val machine = Settings.Secure.getString(
                        contentResolver, Settings.Secure.ANDROID_ID) ?: "android"
                    val (code, text) = Http.postJson(
                        "$CARD_API/api/login", emptyMap(),
                        JSONObject().put("key", key).put("machine", machine))
                    val o = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
                    if (code in 200..299 && o.optBoolean("ok", false)) {
                        cardToken = o.optString("token")
                        val tier = o.optString("tier")
                        val balance = o.optLong("balance", -1)
                        val expire = o.optString("expire").ifEmpty { o.optString("expiresAt") }
                        cardInfo = buildString {
                            if (tier.isNotEmpty()) append(tier)
                            if (balance >= 0) append(" · 余额 $balance 点")
                            if (expire.isNotEmpty()) append(" · 到期 $expire")
                        }.ifEmpty { "已登录" }
                        prefs.edit().putString("cardToken", cardToken)
                            .putString("cardInfo", cardInfo).apply()
                        "卡密登录成功 ✅ $cardInfo"
                    } else {
                        o.optString("error").ifEmpty { Http.errText(code, text) }
                    }
                } catch (e: Exception) {
                    "卡密校验失败：${e.message ?: e.javaClass.simpleName}"
                }
                runOnUiThread { cardStatus.text = result }
            }
        }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        cardRow.addView(View(this), lp(dp(8), 1))
        cardRow.addView(btn("查余额", cSurface2) {
            if (cardToken.isEmpty()) { cardStatus.text = "先登录卡密再查余额"; return@btn }
            cardStatus.text = "正在查余额…"
            thread {
                val result = try {
                    val (code, text) = Http.get(
                        "$CARD_API/api/balance",
                        mapOf("Authorization" to "Bearer $cardToken"))
                    val o = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
                    if (code in 200..299 && o.optBoolean("ok", false)) {
                        val balance = o.optLong("balance", -1)
                        cardInfo = "余额 $balance 点"
                        prefs.edit().putString("cardInfo", cardInfo).apply()
                        "当前余额：$balance 点"
                    } else {
                        o.optString("error").ifEmpty { Http.errText(code, text) }
                    }
                } catch (e: Exception) {
                    "查余额失败：${e.message ?: e.javaClass.simpleName}"
                }
                runOnUiThread { cardStatus.text = result }
            }
        }, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        box.addView(cardRow)
        box.addView(gap(8))
        box.addView(cardStatus)

        box.addView(gap(26))
        box.addView(tv("原画布空间", 17f, cText, bold = true))
        box.addView(gap(4))
        box.addView(tv("打开 App 默认就是原画布：登录你的 Muse 账号，登录完直接打开原画布「Muse无限画布」，跟空间里一模一样；原生创作台仅作备用。", 12f, cDim))
        box.addView(gap(10))
        box.addView(btn("🔑 登录 Muse 打开原画布", cAccent, Color.BLACK, bold = true) {
            showScreen("space")
        }, lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        box.addView(gap(26))
        box.addView(tv("软件更新", 17f, cText, bold = true))
        box.addView(gap(4))
        box.addView(tv("当前 v${currentVersionName()}。新版发布后应用内下载、进度条满直接替换安装，不跳浏览器、不用卸载旧版。", 12f, cDim))
        box.addView(gap(10))
        box.addView(btn("检查更新", cSurface2) { checkUpdate(manual = true) },
            lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        box.addView(gap(30))
        return scrollOf(box)
    }

    private fun maskKey(key: String): String =
        if (key.length <= 8) "••••••••" else "${key.take(4)}••••${key.takeLast(4)}"


    // ---------- 原画布空间（登录 Muse 直开画布） ----------
    private var spaceWebView: WebView? = null
    private var spaceMask: FrameLayout? = null
    private var spaceTip: TextView? = null
    private var spaceLog: TextView? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var autoEnterRunning = false
    private var autoDeadline = 0L
    private var deepLinkTried = false
    private var deepLinkAt = 0L
    private val spaceLogLines = mutableListOf<String>()

    private fun ensureSpaceWebView(): WebView {
        spaceWebView?.let { return it }
        val wv = WebView(this)
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            // 普通 Chrome 手机 UA，避免登录页把 WebView 挡在门外
            userAgentString = "Mozilla/5.0 (Linux; Android 14; Pixel 8) " +
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest,
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith("http://") || url.startsWith("https://")) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))); true
                } catch (_: Exception) { true }
            }
            override fun onPageFinished(view: WebView, url: String) {
                CookieManager.getInstance().flush()
            }
        }
        wv.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        type = "*/*"
                        addCategory(Intent.CATEGORY_OPENABLE)
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                    startActivityForResult(intent, REQ_FILE)
                    true
                } catch (_: Exception) {
                    fileCallback = null
                    callback.onReceiveValue(null)
                    false
                }
            }
            override fun onPermissionRequest(request: PermissionRequest) {
                // 画布内语音输入/录音：用户在本 App 内主动使用时放行
                request.grant(request.resources)
            }
            override fun onCreateWindow(
                view: WebView, isDialog: Boolean, isUserGesture: Boolean,
                resultMsg: android.os.Message,
            ): Boolean {
                // 登录弹窗等新窗口在本 WebView 内打开，不跳外部浏览器
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                val popup = WebView(this@MainActivity)
                popup.settings.javaScriptEnabled = true
                popup.settings.domStorageEnabled = true
                popup.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        v: WebView, request: WebResourceRequest,
                    ): Boolean {
                        wv.loadUrl(request.url.toString())
                        return true
                    }
                }
                transport.webView = popup
                resultMsg.sendToTarget()
                return true
            }
        }
        wv.setDownloadListener { url, _, _, _, _ ->
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
            catch (_: Exception) { toast("打不开下载链接") }
        }
        spaceWebView = wv
        return wv
    }

    private fun buildSpaceScreen(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(cBg)
        }
        val bar = hbox().apply {
            setBackgroundColor(Color.parseColor("#0B0F1A"))
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        bar.addView(btn("原生备用", cSurface2) {
            stopAutoEnter(); showScreen("home")
        })
        bar.addView(View(this), lp(dp(8), 1))
        bar.addView(btn("自动进画布", cAccent, Color.BLACK, bold = true) {
            startAutoEnter(reset = true)
        })
        bar.addView(View(this), lp(dp(8), 1))
        bar.addView(btn("刷新", cSurface2) {
            spaceWebView?.reload(); startAutoEnter(reset = true)
        })
        root.addView(bar, lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val tip = tv("登录你的 Muse 账号后，自动进入原画布「$SPACE_NAME」，不停聊天页。", 12f, cDim)
            .apply { setPadding(dp(12), dp(6), dp(12), dp(6)) }
        spaceTip = tip
        root.addView(tip, lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        val frame = FrameLayout(this)
        val wv = ensureSpaceWebView()
        (wv.parent as? ViewGroup)?.removeView(wv)
        frame.addView(wv, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // 遮罩：盖住聊天页，自动进入期间不让用户看到/误点聊天界面
        val mask = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0B0E14"))
            isClickable = true
            visibility = View.GONE
        }
        val maskBox = vbox(24).apply { gravity = Gravity.CENTER_HORIZONTAL }
        maskBox.addView(ProgressBar(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
        })
        maskBox.addView(gap(16))
        maskBox.addView(tv("正在进入画布…", 24f, cText, bold = true).apply {
            gravity = Gravity.CENTER
        })
        maskBox.addView(gap(8))
        maskBox.addView(tv("已登录，正在自动打开空间「$SPACE_NAME」，不用自己找。", 14f, cDim).apply {
            gravity = Gravity.CENTER
        })
        maskBox.addView(gap(12))
        val log = tv("", 12f, cDim).apply { gravity = Gravity.CENTER }
        spaceLog = log
        maskBox.addView(log)
        mask.addView(maskBox, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER))
        spaceMask = mask
        frame.addView(mask, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(frame, lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        if (wv.url.isNullOrEmpty()) wv.loadUrl(MUSE_HOME)
        frame.post { startAutoEnter(reset = true) }
        return root
    }

    private fun setSpaceMask(on: Boolean, log: String? = null) {
        spaceMask?.visibility = if (on) View.VISIBLE else View.GONE
        if (log != null && spaceLogLines.lastOrNull() != log) {
            spaceLogLines.add(log)
            while (spaceLogLines.size > 6) spaceLogLines.removeAt(0)
            spaceLog?.text = spaceLogLines.joinToString("\n")
        }
    }

    private fun stopAutoEnter() { autoEnterRunning = false }

    private fun startAutoEnter(reset: Boolean) {
        val wv = spaceWebView ?: return
        if (reset) {
            deepLinkTried = false
            deepLinkAt = 0L
            spaceLogLines.clear()
            spaceLog?.text = ""
            try { wv.evaluateJavascript("window.__mc2=null;true", null) } catch (_: Exception) {}
        }
        autoEnterRunning = true
        autoDeadline = System.currentTimeMillis() + 90_000
        spaceTip?.text = "正在自动进入画布…"
        setSpaceMask(true, "开始自动进入（登录页会露出让你登录）")
        autoEnterTick()
    }

    private fun autoEnterTick() {
        if (!autoEnterRunning || screen != "space") return
        val wv = spaceWebView ?: return
        if (System.currentTimeMillis() > autoDeadline) {
            stopAutoEnter(); setSpaceMask(false)
            spaceTip?.text = "自动进入超时：请手动点底部四宫格空间入口，再点空间「$SPACE_NAME」；或点上方「自动进画布」重试。"
            return
        }
        wv.evaluateJavascript(SPACE_PROBE_JS) { raw ->
            if (!autoEnterRunning || screen != "space") return@evaluateJavascript
            var state = "waiting"; var step = ""; var loggedIn = false; var url = ""
            try {
                val text = if (raw == null || raw == "null") "{}"
                    else org.json.JSONTokener(raw).nextValue() as? String ?: "{}"
                val o = JSONObject(text)
                state = o.optString("state", "waiting")
                step = o.optString("step")
                loggedIn = o.optBoolean("loggedIn", false)
                url = o.optString("url")
            } catch (_: Exception) { step = "页面未就绪，等待加载…" }
            when {
                state == "in-canvas" -> {
                    stopAutoEnter(); setSpaceMask(false)
                    spaceTip?.text = "已进入原画布空间：跟空间里一模一样，原节点、真生成。"
                }
                state == "login" -> {
                    // 登录页露出给用户登录；登录耗时不计入超时
                    autoDeadline = System.currentTimeMillis() + 90_000
                    setSpaceMask(false)
                    spaceTip?.text = "请先登录你的 Muse 账号（只登录一次，保持登录），登录成功后自动进入画布，不用自己找。"
                    scheduleAutoTick(1600)
                }
                state == "stuck" -> {
                    stopAutoEnter(); setSpaceMask(false)
                    spaceTip?.text = "自动进入已停下（不乱点）：请手动点底部四宫格空间入口，再点空间「$SPACE_NAME」；或点上方「自动进画布」重试。"
                }
                loggedIn && !deepLinkTried -> {
                    // 优先深链直达空间；不行再回主页走四宫格自动点击
                    deepLinkTried = true
                    deepLinkAt = System.currentTimeMillis()
                    setSpaceMask(true, "已登录，正在直达原画布空间…")
                    wv.loadUrl(SPACE_DEEP_LINK)
                    scheduleAutoTick(2200)
                }
                deepLinkAt > 0 && System.currentTimeMillis() - deepLinkAt > 12_000 &&
                    !url.contains("libtvshi-wu-xian-hua-bu") -> {
                    deepLinkAt = 0L
                    setSpaceMask(true, "深链没直达，改走空间入口自动进入…")
                    try { wv.evaluateJavascript("window.__mc2=null;true", null) } catch (_: Exception) {}
                    wv.loadUrl(MUSE_HOME)
                    scheduleAutoTick(2200)
                }
                deepLinkAt > 0 && System.currentTimeMillis() - deepLinkAt > 25_000 -> {
                    // 深链页停留太久还没进画布：回主页走四宫格
                    deepLinkAt = 0L
                    setSpaceMask(true, "深链没直达，改走空间入口自动进入…")
                    try { wv.evaluateJavascript("window.__mc2=null;true", null) } catch (_: Exception) {}
                    wv.loadUrl(MUSE_HOME)
                    scheduleAutoTick(2200)
                }
                else -> {
                    setSpaceMask(true, step.ifEmpty { "正在自动打开空间「$SPACE_NAME」…" })
                    scheduleAutoTick(1400)
                }
            }
        }
    }

    private fun scheduleAutoTick(delayMs: Long) {
        content.postDelayed({ autoEnterTick() }, delayMs)
    }

    // ---------- 应用内更新（沿用 v0.4.0，统一签名直接替换） ----------
    private var checkingUpdate = false
    private var downloading = false
    @Volatile private var downloadCancelled = false
    private var pendingInstall: File? = null

    private fun currentVersionCode(): Long =
        packageManager.getPackageInfo(packageName, 0).longVersionCode

    private fun currentVersionName(): String =
        packageManager.getPackageInfo(packageName, 0).versionName ?: "?"

    private fun checkUpdate(manual: Boolean) {
        if (checkingUpdate || downloading) return
        checkingUpdate = true
        if (manual) toast("正在检查更新…")
        thread {
            var json: JSONObject? = null
            var err: String? = null
            try {
                val conn = URL(UPDATE_URL).openConnection() as HttpURLConnection
                conn.instanceFollowRedirects = true
                conn.connectTimeout = 15000
                conn.readTimeout = 15000
                conn.setRequestProperty("Accept", "application/json")
                val code = conn.responseCode
                val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
                    ?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() }
                    ?: ""
                conn.disconnect()
                if (code in 200..299) json = JSONObject(text)
                else err = "更新服务器返回 $code"
            } catch (e: Exception) {
                err = "检查更新失败：${e.message ?: e.javaClass.simpleName}"
            }
            runOnUiThread {
                checkingUpdate = false
                if (isFinishing || isDestroyed) return@runOnUiThread
                val j = json
                when {
                    j == null -> if (manual) toast(err ?: "检查更新失败")
                    j.optLong("versionCode") > currentVersionCode() -> showUpdateDialog(j)
                    else -> if (manual) toast("已是最新版本 v${currentVersionName()}")
                }
            }
        }
    }

    private fun showUpdateDialog(j: JSONObject) {
        val name = j.optString("versionName", "?")
        val changelog = j.optString("changelog", "").trim()
        val sizeMb = j.optLong("size") / 1024.0 / 1024.0
        val msg = buildString {
            append("当前 v${currentVersionName()} → 新版 v$name")
            if (sizeMb > 0) append("（约 ${"%.1f".format(sizeMb)} MB）")
            if (changelog.isNotEmpty()) append("\n\n更新内容：\n$changelog")
            append("\n\n点「立即更新」在应用内下载，进度条满后直接安装替换，不跳浏览器，也不用卸载旧版。")
        }
        AlertDialog.Builder(this)
            .setTitle("发现新版本 v$name")
            .setMessage(msg)
            .setPositiveButton("立即更新") { _, _ -> downloadUpdate(j) }
            .setNegativeButton("稍后", null)
            .show()
    }

    private fun downloadUpdate(j: JSONObject) {
        val apkUrl = j.optString("apkUrl")
        val expectSize = j.optLong("size")
        val expectSha = j.optString("sha256").lowercase()
        val name = j.optString("versionName", "new")
        if (apkUrl.isEmpty()) {
            toast("更新清单缺少下载地址")
            return
        }
        downloading = true
        downloadCancelled = false

        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal)
        bar.max = 100
        bar.progress = 0
        val pct = TextView(this).apply {
            text = "准备下载…"
            textSize = 14f
            setPadding(0, dp(10), 0, 0)
        }
        val box = LinearLayout(this)
        box.orientation = LinearLayout.VERTICAL
        box.setPadding(dp(20), dp(16), dp(20), dp(8))
        box.addView(bar)
        box.addView(pct)
        val dialog = AlertDialog.Builder(this)
            .setTitle("正在下载 v$name")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("取消") { _, _ -> downloadCancelled = true }
            .create()
        dialog.show()

        thread {
            var file: File? = null
            var err: String? = null
            try {
                val dir = File(cacheDir, "updates").apply { mkdirs() }
                val out = File(dir, "muse-canvas-$name.apk")
                val conn = URL(apkUrl).openConnection() as HttpURLConnection
                conn.instanceFollowRedirects = true
                conn.connectTimeout = 20000
                conn.readTimeout = 60000
                val code = conn.responseCode
                if (code !in 200..299) throw Exception("下载服务器返回 $code")
                val total = if (expectSize > 0) expectSize else conn.contentLengthLong
                var doneBytes = 0L
                conn.inputStream.use { input ->
                    FileOutputStream(out).use { output ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            if (downloadCancelled) throw Exception("已取消下载")
                            val n = input.read(buf)
                            if (n < 0) break
                            output.write(buf, 0, n)
                            doneBytes += n
                            val d = doneBytes
                            runOnUiThread {
                                if (total > 0) {
                                    val p = (d * 100 / total).toInt()
                                    bar.progress = p
                                    pct.text = "$p% · ${"%.1f".format(d / 1048576.0)} / " +
                                        "${"%.1f".format(total / 1048576.0)} MB"
                                } else {
                                    pct.text = "已下载 ${"%.1f".format(d / 1048576.0)} MB"
                                }
                            }
                        }
                    }
                }
                conn.disconnect()
                if (expectSize > 0 && out.length() != expectSize)
                    throw Exception("文件大小不对（${out.length()} ≠ $expectSize），已放弃安装")
                if (expectSha.isNotEmpty()) {
                    val digest = MessageDigest.getInstance("SHA-256")
                    out.inputStream().use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            digest.update(buf, 0, n)
                        }
                    }
                    val actual = digest.digest().joinToString("") { "%02x".format(it) }
                    if (actual != expectSha)
                        throw Exception("文件校验不通过（SHA-256 不一致），已放弃安装")
                }
                runOnUiThread {
                    bar.progress = 100
                    pct.text = "下载完成，正在安装…"
                }
                file = out
            } catch (e: Exception) {
                err = e.message ?: e.javaClass.simpleName
            }
            runOnUiThread {
                downloading = false
                dialog.dismiss()
                val f = file
                if (f != null) {
                    installApk(f)
                } else if (!downloadCancelled) {
                    toast("更新失败：$err")
                }
            }
        }
    }

    private fun installApk(file: File) {
        if (!packageManager.canRequestPackageInstalls()) {
            pendingInstall = file
            AlertDialog.Builder(this)
                .setTitle("需要允许安装")
                .setMessage(
                    "新版已下载好。点「去开启」后，在系统设置里允许「Muse无限画布」" +
                        "安装未知应用，返回本应用会自动继续安装。"
                )
                .setPositiveButton("去开启") { _, _ ->
                    startActivity(
                        Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:$packageName")
                        )
                    )
                }
                .setNegativeButton("取消") { _, _ -> pendingInstall = null }
                .show()
            return
        }
        launchInstaller(file)
    }

    private fun launchInstaller(file: File) {
        try {
            val uri = FileProvider.getUriForFile(
                this, "top.muse.canvas.fileprovider", file
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (e: Exception) {
            toast("调起安装器失败：${e.message}")
        }
    }
}

// 原画布自动进入探测：只点空间入口与空间名「Muse无限画布」，找不到停下。
private const val SPACE_PROBE_JS = """(function(){
  try{
    var txt=(document.body&&document.body.innerText)||'';
    var url=location.href;
    var st=window.__mc2=window.__mc2||{entryAt:0,spaceAt:0,entryClicks:0,stuck:false};
    if(st.stuck)return JSON.stringify({state:'stuck',step:st.stuck,loggedIn:true,url:url});
    function visible(el){if(!el)return false;var r=el.getBoundingClientRect();var cs=getComputedStyle(el);
      return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&cs.opacity!=='0'&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;}
    function realClick(el){
      var r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      var opts={bubbles:true,cancelable:true,view:window,clientX:x,clientY:y,button:0,buttons:1,pointerId:1,pointerType:'touch',isPrimary:true};
      try{el.dispatchEvent(new PointerEvent('pointerdown',opts));}catch(e){}
      try{el.dispatchEvent(new MouseEvent('mousedown',opts));}catch(e){}
      try{el.focus&&el.focus();}catch(e){}
      opts.buttons=0;
      try{el.dispatchEvent(new PointerEvent('pointerup',opts));}catch(e){}
      try{el.dispatchEvent(new MouseEvent('mouseup',opts));}catch(e){}
      try{el.dispatchEvent(new MouseEvent('click',opts));}catch(e){}
      if(el.click)try{el.click();}catch(e){}
    }
    function clickable(el){var n=el;for(var i=0;i<8&&n;i++){var tag=(n.tagName||'').toLowerCase();
      var role=n.getAttribute&&n.getAttribute('role');
      if(tag==='a'||tag==='button'||role==='button'||role==='link'||role==='option'||role==='menuitem'||n.onclick||(n.className&&/cursor-pointer/.test(String(n.className))))return n;
      n=n.parentElement;}return el;}
    var strong=['返回主页','新建画布','一键整理','待发布中心','短剧工作室','生成配置','添加下游节点'];
    for(var si=0;si<strong.length;si++)if(txt.indexOf(strong[si])>=0)
      return JSON.stringify({state:'in-canvas',step:'已进入画布（特征：'+strong[si]+'）',loggedIn:true,url:url});
    var weak=['待确认','已确认','资产库','节点','画布','额度','连线'],wc=0;
    for(var wi=0;wi<weak.length;wi++)if(txt.indexOf(weak[wi])>=0)wc++;
    if(wc>=3&&txt.indexOf('Muse无限画布')>=0)
      return JSON.stringify({state:'in-canvas',step:'已进入画布（弱特征'+wc+'个）',loggedIn:true,url:url});
    if(/login|signin|sign-in/i.test(url)||document.querySelector('input[type="password"]'))
      return JSON.stringify({state:'login',step:'等待登录 Muse 账号',loggedIn:false,url:url});
    var now=Date.now();
    // 空间面板已开：找空间名（只认新名，排除公开版）
    if(now-st.spaceAt>2500){
      var els=document.querySelectorAll('a,button,[role="button"],[role="link"],[role="option"],[role="menuitem"],li,div,span,p,h1,h2,h3');
      var best=null,bestScore=1e18;
      for(var j=0;j<els.length;j++){var e=els[j];var t=(e.innerText||e.textContent||'').trim();
        if(t.indexOf('Muse无限画布')<0||t.indexOf('公开版')>=0)continue;
        if(!visible(e))continue;
        var rr=e.getBoundingClientRect();
        if(rr.width<40||rr.height<14)continue;
        var score=t.length+(rr.width>innerWidth*0.95?200:0);
        if(score<bestScore){best=e;bestScore=score;}}
      if(best&&bestScore<800){
        st.spaceAt=now;realClick(clickable(best));
        return JSON.stringify({state:'clicked-space',step:'空间面板已开，找到「Muse无限画布」已点击，等待进入…',loggedIn:true,url:url});
      }
    }else return JSON.stringify({state:'waiting',step:'已点空间，等待画布打开…',loggedIn:true,url:url});
    // 登录态判断：底部/左侧导航图标够多，或有聊天输入框
    var all=document.querySelectorAll('a,button,[role="button"],[role="link"],[tabindex]');
    var navLike=0,bottom=[],rail=[];
    for(var i=0;i<all.length;i++){var el=all[i];if(!visible(el))continue;
      var r=el.getBoundingClientRect();
      if(r.width<20||r.width>110||r.height<20||r.height>100)continue;
      var lab=((el.getAttribute&&((el.getAttribute('aria-label')||'')+' '+(el.getAttribute('title')||'')))||'').trim();
      var item={el:el,x:r.left+r.width/2,y:r.top+r.height/2,lab:lab,w:r.width,h:r.height};
      if(r.top>innerHeight*0.80){bottom.push(item);navLike++;}
      else if(r.left<90){rail.push(item);navLike++;}
    }
    var hasInput=!!document.querySelector('textarea,[contenteditable="true"]');
    var loggedIn=navLike>=4||hasInput;
    if(!loggedIn)return JSON.stringify({state:'waiting',step:'页面加载中…',loggedIn:false,url:url});
    // 找四宫格空间入口：aria 含空间优先，其次底部栏四方格图标，其次左侧栏第6个
    if(st.entryClicks>=3){
      if(now-st.entryAt<4000)return JSON.stringify({state:'waiting',step:'已点空间入口，等待空间面板出现…',loggedIn:true,url:url});
      st.stuck='点了空间入口3次但空间面板没出现/没找到「Muse无限画布」，已停下不乱点';
      return JSON.stringify({state:'stuck',step:st.stuck,loggedIn:true,url:url});
    }
    function dedupSort(arr,key){arr.sort(function(a,b){return a[key]-b[key];});
      var out=[];for(var d=0;d<arr.length;d++){if(!out.length||Math.abs(arr[d][key]-out[out.length-1][key])>18)out.push(arr[d]);}return out;}
    var cand=null,how='';
    var pool=bottom.concat(rail);
    for(var k=0;k<pool.length;k++){
      if(/空间|spaces?/i.test(pool[k].lab)){cand=pool[k];how='空间入口（'+pool[k].lab+'）';break;}
    }
    if(!cand){
      var b=dedupSort(bottom.slice(),'x');
      for(var m=0;m<b.length;m++){
        var svg=b[m].el.querySelector&&b[m].el.querySelector('svg');
        var rects=svg?svg.querySelectorAll('rect').length:0;
        if(rects>=4){cand=b[m];how='底部四宫格空间入口';break;}
      }
      if(!cand&&b.length>=4){cand=b[b.length-2];how='底部空间入口（倒数第2个）';}
    }
    if(!cand){
      var rl=dedupSort(rail.slice(),'y');
      if(rl.length>=6&&rl[5].y>innerHeight*0.35&&rl[5].y<innerHeight*0.70){cand=rl[5];how='左侧栏四宫格空间入口';}
    }
    if(!cand){
      if(now-st.entryAt<4000&&st.entryClicks>0)
        return JSON.stringify({state:'waiting',step:'等待空间面板出现…',loggedIn:true,url:url});
      st.stuck='没找到四宫格空间入口，已停下不乱点，请手动点空间入口再点「Muse无限画布」';
      return JSON.stringify({state:'stuck',step:st.stuck,loggedIn:true,url:url});
    }
    st.entryClicks++;st.entryAt=now;realClick(cand.el);
    return JSON.stringify({state:'clicked-entry',step:'点击'+how+'（第'+st.entryClicks+'次）',loggedIn:true,url:url});
  }catch(err){return JSON.stringify({state:'waiting',step:'探测异常：'+(err&&err.message||err),loggedIn:false,url:location.href});}
})()"""
