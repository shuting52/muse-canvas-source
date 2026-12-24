// Muse.ai in-app login sheet for Muse无限画布.
//
// Opens https://muse.ai inside a full-screen WebView. The user signs in with
// their Muse account (mobile/email or the linked Meta/Facebook/Instagram
// flow). The WebView uses a standard Chrome Mobile UA (no "; wv" WebView
// marker) and shared cookies so muse.ai's security-code / OTP check works.
// Only when onPageFinished lands on a non-auth page (/, /s/..., /dashboard)
// do we inject a JS probe (document.cookie, localStorage hints, GET /api/me
// and a real POST to the space actions endpoint) and do one native
// CookieManager check. No timers or background polling run while the user is
// on login / OTP pages. v0.13.5: the bulky top header is removed — the
// WebView is full-screen with just a tiny floating × close pill in the
// top-right corner; manual credential paste lives in Settings. AndroidX WebKit's
// REQUESTED_WITH_HEADER_ALLOW_LIST (empty set) suppresses `X-Requested-With`
// so Muse.ai no longer sees an embedded-WebView request header. 「粘贴凭证」
// accepts a Cookie-Editor JSON export / raw Cookie header / Bearer token and
// verifies it against Muse before closing. Once authenticated (HTTP 2xx from
// the space actions endpoint or a verified /api/me user), the profile is saved and
// the sheet closes itself so the main WebView can continue with
// `window.MuseAndroid` museFetch routing (cookies included, zero CORS).
package top.muse.canvas

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

class MuseAuthActivity : Activity() {

    companion object {
        private const val PREFS = "muse-canvas"
        private const val PREF_LOGGED_IN = "muse_logged_in"
        private const val PREF_SPACE_ACCESS = "muse_space_access"
        private const val PREF_PROFILE = "muse_profile_json"
        private const val PREF_CHECKED_AT = "muse_checked_at"
        private const val MUSE_ORIGIN = "https://muse.ai/"
    }

    // Candidate slugs in probe order: the /s/<slug> the user actually visited
    // inside this login sheet first, then the configured slug.
    private fun candidateSlugs(): List<String> {
        val out = mutableListOf<String>()
        MuseSpace.getHint(this)?.let { out.add(it) }
        val configured = MuseSpace.getSlug(this)
        if (!out.contains(configured)) out.add(configured)
        return out
    }

    private fun captureSpaceSlug(url: String) {
        MuseSpace.extractSlugFromUrl(url)?.let { MuseSpace.setHint(this, it) }
    }

    private lateinit var webView: WebView
    private lateinit var root: FrameLayout
    private var closePill: TextView? = null
    private var popup: WebView? = null
    private val finished = AtomicBoolean(false)
    private val checking = AtomicBoolean(false)
    // v0.14.3: the email the user typed into Muse's login form (email inputs
    // ONLY — never passwords / OTP codes). Used as an identity hint so the
    // pool shows the exact login email even before quota refresh finishes.
    @Volatile private var typedLoginEmail: String = ""
    // v0.14.7: live-fetch spy captures — real Next-Action hashes + email from
    // the authenticated WebView (never passwords or OTP codes).
    @Volatile private var capturedEmail: String = ""
    private val capturedActionIds = ArrayList<String>()
    private val uiHandler = Handler(Looper.getMainLooper())
    private var emailProbeToken = 0
    private var pendingFinishProfile: JSONObject? = null
    private var pendingFinishSpaceAccess = false
    private var pendingFinishSlug: String? = null
    // v0.14.3: strict email-locked relogin — expected email prefilled into the
    // email field on the auth page (never passwords/OTPs).
    private var expectedEmail: String = ""
    private val emailRegex = Regex("^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$")
    private val systemEmailRegex = Regex(
        "noreply|no-reply|support@|example\\.com|@muse\\.ai$|@auth\\.muse\\.ai$|@meta\\.com$|facebookmail|instagram",
        RegexOption.IGNORE_CASE,
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val density = resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density).toInt()

        // v0.13.9: full-screen Muse.ai login page. While the external site is
        // still loading, the wrapper uses our own soft neutral warm-sky
        // (#D7DCE2) with light system-bar icons — no dark flash from our UI.
        // Once Muse.ai's own dark login page lands (onPageFinished) the bars
        // and root tint switch to Muse's dark palette (#1B1C1E / #0D1424) so
        // the page chrome matches the external site, as before.
        applyMusePageChrome(loaded = false)
        root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#D7DCE2"))
        }
        webView = WebView(this)
        configureWebView(webView)
        webView.addJavascriptInterface(object {
            @JavascriptInterface
            fun onResult(json: String) {
                runOnUiThread { handleProbe(json) }
            }
        }, "__museProbe")
        webView.addJavascriptInterface(object {
            @JavascriptInterface
            fun onEmail(value: String) {
                val v = value.trim()
                if (isValidUserEmail(v)) {
                    runOnUiThread { typedLoginEmail = v }
                }
            }
        }, "__museEmail")
        // v0.14.7: quick post-login email probe reply (<= 1.8s timeout).
        webView.addJavascriptInterface(object {
            @JavascriptInterface
            fun onResult(json: String) {
                runOnUiThread { handleEmailProbe(json) }
            }
        }, "__museEmailProbe")
        // v0.14.7: live fetch spy — captures the REAL rotated Next-Action id +
        // any email returned by Muse's own API calls (never passwords/OTPs).
        webView.addJavascriptInterface(object {
            @JavascriptInterface
            fun onAction(actionId: String) {
                val id = actionId.trim().lowercase()
                if (!Regex("^[0-9a-f]{32,64}$").matches(id)) return
                runOnUiThread {
                    if (!capturedActionIds.contains(id)) {
                        capturedActionIds.add(0, id)
                        while (capturedActionIds.size > 8) capturedActionIds.removeAt(capturedActionIds.size - 1)
                    }
                }
            }

            @JavascriptInterface
            fun onApi(url: String, body: String) {
                // v0.14.14: never accept auth/OTP/password/reset responses as
                // profile clues (defence in depth — the JS spy already filters).
                if (Regex("otp|verify|verification|password|reset|challenge|2fa|mfa|signin|signup", RegexOption.IGNORE_CASE)
                        .containsMatchIn(url)
                ) return
                if (body.contains("password", ignoreCase = true) || body.contains("otp", ignoreCase = true)) return
                val email = extractEmailDeep(body)
                if (email != null) runOnUiThread { if (capturedEmail.isBlank()) capturedEmail = email }
            }
        }, "__museNetSpy")
        expectedEmail = intent?.getStringExtra("expectedEmail")?.trim().orEmpty()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest,
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith("http://") || url.startsWith("https://")) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url)); true
                } catch (_: Exception) { true }
            }

            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                applyMusePageChrome(loaded = false)
                injectNetSpy(view)
            }

            override fun onPageFinished(view: WebView, url: String) {
                applyMusePageChrome(loaded = true)
                CookieManager.getInstance().flush()
                injectNetSpy(view)
                // Only probe once the user has actually left the login / OTP
                // pages and landed on a normal muse.ai page (/, /s/...,
                // /dashboard). Never fire /api/me or /actions while the OTP
                // form is open — that is what triggered the security-code
                // "我们无法完成该请求，请重试" error.
                if (isNonAuthPage(url)) {
                    captureSpaceSlug(url)
                    injectProbe(view)
                    checkCookiesAndSpace(manual = false)
                } else {
                    // v0.14.3: watch ONLY email inputs while on the login page
                    // (gently capture the typed email as an identity hint).
                    injectEmailCapture(view)
                    if (expectedEmail.isNotBlank()) prefillExpectedEmail(view, expectedEmail)
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(
                view: WebView, isDialog: Boolean, isUserGesture: Boolean,
                resultMsg: android.os.Message,
            ): Boolean {
                // OAuth / login popups (Meta, Facebook, Instagram) open in an
                // overlaid WebView that shares the same CookieManager.
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                val p = WebView(this@MuseAuthActivity)
                configureWebView(p)
                p.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(v: WebView, url: String) {
                        CookieManager.getInstance().flush()
                        injectNetSpy(v)
                        if (isNonAuthPage(url)) {
                            captureSpaceSlug(url)
                            injectProbe(webView)
                            checkCookiesAndSpace(manual = false)
                        } else {
                            injectEmailCapture(v)
                            if (expectedEmail.isNotBlank()) prefillExpectedEmail(v, expectedEmail)
                        }
                    }
                }
                p.webChromeClient = WebChromeClient()
                p.layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                popup?.let { old ->
                    root.removeView(old)
                    old.destroy()
                }
                popup = p
                root.addView(p)
                closePill?.bringToFront()
                transport.webView = p
                resultMsg.sendToTarget()
                return true
            }

            override fun onCloseWindow(window: WebView) {
                if (window === popup) {
                    root.removeView(window)
                    window.destroy()
                    popup = null
                }
            }
        }
        root.addView(webView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // v0.13.5: tiny discreet floating × close pill (36dp touch target) in
        // the top-right corner; it floats over the full-screen WebView (and
        // above any OAuth popup WebView).
        closePill = TextView(this).apply {
            text = "×"
            textSize = 18f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            includeFontPadding = false
            contentDescription = "关闭登录"
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(18).toFloat()
                setColor(Color.parseColor("#B31B1C1E"))
                setStroke((1f * density).toInt().coerceAtLeast(1), Color.parseColor("#40FFFFFF"))
            }
            setOnClickListener { finishWithResult(false) }
            layoutParams = FrameLayout.LayoutParams(dp(36), dp(36)).apply {
                gravity = Gravity.TOP or Gravity.END
                topMargin = dp(10)
                marginEnd = dp(10)
            }
        }
        root.addView(closePill)

        setContentView(root)
        setResult(RESULT_CANCELED)

        val startUrl = intent?.getStringExtra("url")?.takeIf {
            it.startsWith("https://muse.ai")
        } ?: MUSE_ORIGIN
        webView.loadUrl(startUrl)
    }

    /** v0.13.9: light wrapper chrome while loading, Muse.ai dark page chrome once loaded. */
    private fun applyMusePageChrome(loaded: Boolean) {
        runCatching {
            if (loaded) {
                window.statusBarColor = Color.parseColor("#1B1C1E")
                window.navigationBarColor = Color.parseColor("#0D1424")
                window.decorView.systemUiVisibility =
                    window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
                if (::root.isInitialized) root.setBackgroundColor(Color.parseColor("#1B1C1E"))
            } else {
                window.statusBarColor = Color.parseColor("#D7DCE2")
                window.navigationBarColor = Color.parseColor("#D7DCE2")
                window.decorView.systemUiVisibility =
                    window.decorView.systemUiVisibility or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                if (::root.isInitialized) root.setBackgroundColor(Color.parseColor("#D7DCE2"))
            }
        }
    }

    private fun configureWebView(view: WebView) {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            // Muse.ai's security-code / OTP check rejects embedded Android
            // WebViews whose UA carries the "wv" token. Start from the real
            // default UA, then strip the WebView markers so Muse sees a
            // standard Chrome Mobile browser.
            val defaultUa = try {
                WebSettings.getDefaultUserAgent(applicationContext)
            } catch (_: Exception) {
                ""
            }
            val fallbackUa = "Mozilla/5.0 (Linux; Android 14; Pixel 8) " +
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
            userAgentString = (defaultUa.ifBlank { fallbackUa })
                .replace("; wv", "")
                .replace(" wv", "")
                .replace("Version/4.0 ", "")
        }
        // Muse.ai rejects Android WebViews that send `X-Requested-With:
        // top.muse.canvas`. With AndroidX WebKit we can pass an empty origin
        // allow-list so WebView stops sending that header to any site.
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
                WebSettingsCompat.setRequestedWithHeaderOriginAllowList(view.settings, emptySet())
            }
        } catch (_: Exception) {
            // Older WebView without the allow-list feature: keep going.
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        try {
            CookieManager.getInstance().flush()
        } catch (_: Exception) {
            // best-effort cookie flush
        }
    }

    /** Login / OTP / challenge pages where muse.ai must not be probed. */
    private fun isAuthPage(url: String): Boolean {
        val path = (Uri.parse(url).path ?: "").lowercase()
        val markers = listOf(
            "login", "signin", "sign-in", "signup", "sign-up", "register", "auth",
            "otp", "verify", "verification", "security", "challenge", "2fa", "mfa",
            "password", "reset", "callback", "code",
        )
        return path.split("/").filter { it.isNotEmpty() }.any { seg ->
            markers.any { m -> seg == m || seg.startsWith("$m-") || seg.contains("-$m") }
        }
    }

    /**
     * A normal post-login muse.ai page: landing (/), a space (/s/...), the
     * dashboard, or the home path. Only these pages are auto-probed.
     */
    private fun isNonAuthPage(url: String): Boolean {
        if (!url.startsWith("https://muse.ai")) return false
        if (isAuthPage(url)) return false
        val path = Uri.parse(url).path ?: "/"
        return path.isEmpty() || path == "/" || path.startsWith("/s/") ||
            path.startsWith("/dashboard") || path.startsWith("/home")
    }

    private fun currentWebView(): WebView {
        val p = popup
        return if (p != null && p.visibility == android.view.View.VISIBLE) p else webView
    }

    private fun reloadCurrent() {
        if (finished.get()) return
        try {
            currentWebView().reload()
        } catch (_: Exception) {
            Toast.makeText(this, "刷新失败，请重试", Toast.LENGTH_SHORT).show()
        }
    }

    private fun clearCacheAndRetry() {
        if (finished.get()) return
        try {
            val cm = CookieManager.getInstance()
            val cookie = cm.getCookie("https://muse.ai") ?: ""
            cookie.split(";").forEach { piece ->
                val name = piece.trim().substringBefore("=").trim()
                if (name.isNotEmpty()) {
                    cm.setCookie("https://muse.ai", "$name=; Max-Age=0; Path=/")
                    cm.setCookie("https://muse.ai", "$name=; Max-Age=0; Path=/; Domain=.muse.ai")
                    cm.setCookie("https://www.muse.ai", "$name=; Max-Age=0; Path=/")
                }
            }
            cm.removeAllCookies(null)
            cm.flush()
        } catch (_: Exception) {
            // cookie cleanup is best-effort
        }
        try {
            WebStorage.getInstance().deleteAllData()
        } catch (_: Exception) {
            // storage cleanup is best-effort
        }
        try {
            val w = currentWebView()
            w.clearCache(true)
            w.clearHistory()
            w.loadUrl(MUSE_ORIGIN)
        } catch (_: Exception) {
            Toast.makeText(this, "清除缓存失败，请重试", Toast.LENGTH_SHORT).show()
            return
        }
        Toast.makeText(this, "已清除 WebView 缓存与 Cookie，正在重新加载 Muse.ai…", Toast.LENGTH_SHORT).show()
    }

    private fun readClipboardText(): String? {
        return try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip ?: return null
            if (clip.itemCount <= 0) return null
            clip.getItemAt(0).coerceToText(this)?.toString()
        } catch (_: Exception) {
            null
        }
    }

    // v0.13.5: kept as an unused programmatic fallback (no UI button anymore;
    // manual credential paste lives in Settings). Lets a caller paste a
    // Cookie-Editor JSON export, raw Cookie header or Bearer token; credentials
    // are verified against Muse's /actions + /api/me before being marked logged in.
    private fun showPasteCredentialsDialog() {
        if (finished.get()) return
        val density = resources.displayMetrics.density
        val pad = (18 * density).toInt()
        val input = EditText(this).apply {
            hint = "粘贴 Cookie-Editor 导出的 JSON 数组、Cookie 字符串（a=1; b=2）或 Bearer Token"
            textSize = 13f
            setTextColor(Color.parseColor("#EEF4FF"))
            setHintTextColor(Color.parseColor("#7A89A6"))
            setBackgroundColor(Color.parseColor("#0D1424"))
            setPadding(pad, pad, pad, pad)
            minLines = 5
            maxLines = 10
            gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setSingleLine(false)
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
        }
        val tips = TextView(this).apply {
            text = "在系统浏览器登录 muse.ai 后：Cookie-Editor 导出 JSON（推荐），或开发者工具复制 Cookie 请求头 / Authorization Bearer。写入后会立即用 Muse 服务器验证，验证通过才会显示已登录。"
            textSize = 12f
            setTextColor(Color.parseColor("#9FB0CC"))
            setLineSpacing(0f, 1.2f)
        }
        box.addView(tips)
        box.addView(input, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        val dialog = AlertDialog.Builder(this)
            .setTitle("粘贴 Cookie / Token 绑定")
            .setView(box)
            .setPositiveButton("验证并绑定", null)
            .setNeutralButton("从剪贴板粘贴", null)
            .setNegativeButton("取消", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                val clip = readClipboardText()
                if (clip.isNullOrBlank()) {
                    Toast.makeText(this, "剪贴板里没有文本", Toast.LENGTH_SHORT).show()
                } else {
                    input.setText(clip)
                    input.setSelection(clip.length)
                }
            }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val raw = input.text?.toString().orEmpty()
                if (raw.isBlank()) {
                    Toast.makeText(this, "请先粘贴凭证", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                val res = MuseCredentials.importCredentials(this, raw)
                if (!res.ok) {
                    Toast.makeText(this, res.error ?: "无法识别凭证格式", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                input.setText("")
                dialog.dismiss()
                Toast.makeText(
                    this,
                    if (res.kind == "bearer-token") "已保存 Token，正在验证…"
                    else "已写入 ${res.count} 条 Cookie，正在验证…",
                    Toast.LENGTH_SHORT,
                ).show()
                checkCookiesAndSpace(manual = true)
            }
        }
        dialog.show()
    }

    private fun openInSystemBrowser() {
        val url = currentWebView().url?.takeIf { it.startsWith("https://muse.ai") } ?: MUSE_ORIGIN
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: Exception) {
            Toast.makeText(this, "没有可用的系统浏览器", Toast.LENGTH_SHORT).show()
        }
    }

    private fun manualCheck() {
        if (finished.get()) return
        Toast.makeText(this, "正在确认 Muse.ai 登录…", Toast.LENGTH_SHORT).show()
        val current = currentWebView()
        if (isNonAuthPage(current.url ?: "")) injectProbe(current)
        checkCookiesAndSpace(manual = true)
    }

    private fun isValidUserEmail(v: String): Boolean {
        val s = v.trim().lowercase()
        if (s.length !in 5..120 || !emailRegex.matches(s)) return false
        if (systemEmailRegex.containsMatchIn(s)) return false
        return true
    }

    /** v0.14.7: deep-search JSON/text for a real user email (filters system senders). */
    private fun extractEmailDeep(raw: String): String? {
        if (raw.isBlank()) return null
        try {
            val o = JSONObject(raw)
            val found = findString(
                o,
                listOf("email", "email_address", "emailAddress", "user_email", "userEmail", "contact_email", "login_email", "mail"),
            )
            if (found != null && isValidUserEmail(found)) return found.trim().lowercase()
        } catch (_: Exception) {
            /* not JSON: fall through to regex scan */
        }
        val re = Regex("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")
        for (m in re.findAll(raw)) {
            val e = m.value.trim()
            if (isValidUserEmail(e)) return e.lowercase()
        }
        return null
    }

    /** v0.14.7: cookies merged across all three Muse hosts. */
    private fun mergedMuseCookieHeader(): String {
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

    /** v0.14.7: lightweight window.fetch spy (never reads passwords / OTP codes). */
    private fun injectNetSpy(view: WebView) {
        val js = """
            (function(){
              try {
                if (window.__museNetSpyInstalled) return;
                window.__museNetSpyInstalled = true;
                var origFetch = window.fetch;
                if (typeof origFetch !== 'function') return;
                window.fetch = function(input, init){
                  var url = typeof input === 'string' ? input : ((input && input.url) || '');
                  // v0.14.14: only muse.ai same-site traffic; never read request
                  // bodies (they may carry a password / OTP code).
                  var sameSite = /^https?:\/\/([a-z0-9-]+\.)*muse\.ai\//i.test(url) || /^\/(?!\/)/.test(url);
                  var authPath = /(otp|verify|verification|password|reset|challenge|2fa|mfa|signin|signup)/i.test(url);
                  var actionId = '';
                  try {
                    var headers = (init && init.headers) || (input && input.headers) || null;
                    if (headers) {
                      if (typeof Headers !== 'undefined' && headers instanceof Headers) {
                        actionId = headers.get('Next-Action') || headers.get('next-action') || '';
                      } else if (Array.isArray(headers)) {
                        for (var i = 0; i < headers.length; i++) {
                          if (String(headers[i][0] || '').toLowerCase() === 'next-action') actionId = String(headers[i][1] || '');
                        }
                      } else {
                        for (var k in headers) {
                          if (String(k).toLowerCase() === 'next-action') actionId = String(headers[k] || '');
                        }
                      }
                    }
                  } catch (e) {}
                  var p = origFetch.apply(this, arguments);
                  try {
                    p.then(function(res){
                      if (!res || !res.clone) return;
                      if (!sameSite || authPath) return;
                      var interesting = /\/(api\/(auth\/session|me|profile|user|account|subscription|billing|quota|usage))([?#]|$)/i.test(url);
                      if (!actionId && !interesting) return;
                      try {
                        res.clone().text().then(function(t){
                          if (!t) return;
                          if (actionId && /^[0-9a-f]{32,64}$/i.test(actionId) && /(percentUsed|percent_used|quotaStatus|quota_status|subscriptionType|usageRowValueLabel|usage_row_value_label|topupBalance|topup_balance)/i.test(t)) {
                            try { window.__museNetSpy && window.__museNetSpy.onAction(actionId); } catch (e) {}
                          }
                          if (interesting && (/@/.test(t) || /(percentUsed|quota|subscription|usage|email)/i.test(t))) {
                            try { window.__museNetSpy && window.__museNetSpy.onApi(url, String(t).slice(0, 12000)); } catch (e) {}
                          }
                        }).catch(function(){});
                      } catch (e) {}
                    }).catch(function(){});
                  } catch (e) {}
                  return p;
                };
              } catch (e) {}
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    /** v0.14.3: attach ONLY to email inputs; reports the typed email string. */
    private fun injectEmailCapture(view: WebView) {
        val js = """
            (function(){
              try {
                var sel = 'input[type="email"], input[name*="email" i], input[id*="email" i], input[autocomplete="email"], input[placeholder*="email" i], input[placeholder*="邮箱"]';
                var reportAll = function(){
                  try {
                    var all = document.querySelectorAll(sel);
                    for (var j = 0; j < all.length; j++) {
                      var val = all[j].value || '';
                      if (val) window.__museEmail && window.__museEmail.onEmail(val);
                    }
                  } catch (e) {}
                };
                var fields = document.querySelectorAll(sel);
                for (var i = 0; i < fields.length; i++) {
                  var el = fields[i];
                  if (el.dataset.museEmailBound === '1') continue;
                  el.dataset.museEmailBound = '1';
                  var report = function(){ try { window.__museEmail && window.__museEmail.onEmail(el.value || ''); } catch (e) {} };
                  el.addEventListener('input', report);
                  el.addEventListener('change', report);
                  el.addEventListener('blur', report);
                  if (el.form && el.form.dataset.museEmailSubmit !== '1') {
                    el.form.dataset.museEmailSubmit = '1';
                    el.form.addEventListener('submit', reportAll, true);
                  }
                  report();
                }
                if (!window.__museEmailDocSubmitBound) {
                  window.__museEmailDocSubmitBound = true;
                  document.addEventListener('submit', reportAll, true);
                }
              } catch (e) {}
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    /** v0.14.3: gently prefill the expected email on the login form (never password/OTP). */
    private fun prefillExpectedEmail(view: WebView, email: String) {
        val jsEmail = JSONObject.quote(email)
        val js = """
            (function(){
              try {
                var sel = 'input[type="email"], input[name*="email" i], input[id*="email" i], input[autocomplete="email"], input[placeholder*="email" i], input[placeholder*="邮箱"]';
                var el = document.querySelector(sel);
                if (!el) return;
                var v = $jsEmail;
                if (el.value === v) return;
                var desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
                if (desc && desc.set) desc.set.call(el, v); else el.value = v;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
              } catch (e) {}
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    // JS probe runs inside the muse.ai page origin: cookies are attached
    // automatically, so the space actions POST is a real end-to-end check.
    // Candidate slugs (captured /s/<slug> hint first, then configured slug)
    // are probed in order until one answers HTTP 2xx.
    private fun injectProbe(view: WebView) {
        val slugsJson = JSONArray(candidateSlugs()).toString()
        val js = """
            (function(){
              try {
                var slugs = $slugsJson;
                var out = { url: location.href, cookies: document.cookie || "", storage: [], spaceResults: [], meStatus: 0, meBody: "" };
                try {
                  for (var i = 0; i < localStorage.length; i++) {
                    var k = localStorage.key(i) || "";
                    if (/token|session|auth|user|account|uid/i.test(k)) {
                      out.storage.push(k + "=" + String(localStorage.getItem(k) || "").slice(0, 160));
                    }
                  }
                } catch (e) {}
                var done = function(){ try { window.__museProbe.onResult(JSON.stringify(out)); } catch (e) {} };
                var tasks = [];
                var chain = Promise.resolve();
                slugs.forEach(function(slug){
                  chain = chain.then(function(){
                    var already = out.spaceResults.some(function(x){ return x.status >= 200 && x.status < 300 || x.status === 401; });
                    if (already) return;
                    return fetch("/s/" + encodeURIComponent(slug) + "/actions", {
                      method: "POST", credentials: "include",
                      headers: { "content-type": "application/json", "accept": "application/json" },
                      body: JSON.stringify({ action: "listCanvases", args: {} })
                    }).then(function(r){
                      return r.text().then(function(t){
                        out.spaceResults.push({ slug: slug, status: r.status, body: t.slice(0, 300) });
                      });
                    }).catch(function(e){
                      out.spaceResults.push({ slug: slug, status: 0, body: "", error: String(e) });
                    });
                  });
                });
                tasks.push(chain);
                try {
                  tasks.push(fetch("/api/me", { credentials: "include", headers: { "accept": "application/json" } })
                    .then(function(r){ out.meStatus = r.status; return r.text().then(function(t){ out.meBody = t.slice(0, 2000); }); }).catch(function(e){}));
                } catch (e) {}
                try {
                  tasks.push(fetch("/api/profile", { credentials: "include", headers: { "accept": "application/json" } })
                    .then(function(r){ return r.text().then(function(t){ out.profileBody = t.slice(0, 2000); }); }).catch(function(e){}));
                  tasks.push(fetch("/api/user", { credentials: "include", headers: { "accept": "application/json" } })
                    .then(function(r){ return r.text().then(function(t){ out.userBody = t.slice(0, 2000); }); }).catch(function(e){}));
                  tasks.push(fetch("/api/auth/session", { credentials: "include", headers: { "accept": "application/json" } })
                    .then(function(r){ return r.text().then(function(t){ out.sessionBody = t.slice(0, 2000); }); }).catch(function(e){}));
                  tasks.push(fetch("/api/account", { credentials: "include", headers: { "accept": "application/json" } })
                    .then(function(r){ return r.text().then(function(t){ out.accountBody = t.slice(0, 2000); }); }).catch(function(e){}));
                } catch (e) {}
                Promise.all(tasks).then(done, done);
              } catch (e) {}
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    private fun handleProbe(json: String) {
        if (finished.get()) return
        try {
            val o = JSONObject(json)
            val meStatus = o.optInt("meStatus", 0)
            val meBody = o.optString("meBody", "")
            // v0.14.3: merge identity from /api/me + /api/profile + /api/user,
            // and fall back to the email typed into the login form.
            val mergedProfile = JSONObject()
            fun mergeProfile(src: JSONObject) {
                val ks = src.keys()
                while (ks.hasNext()) {
                    val k = ks.next()
                    val v = src.optString(k, "")
                    if (v.isNotBlank() && mergedProfile.optString(k, "").isBlank()) mergedProfile.put(k, v)
                }
            }
            mergeProfile(extractProfile(meBody))
            mergeProfile(extractProfile(o.optString("profileBody", "")))
            mergeProfile(extractProfile(o.optString("userBody", "")))
            mergeProfile(extractProfile(o.optString("sessionBody", "")))
            mergeProfile(extractProfile(o.optString("accountBody", "")))
            if (mergedProfile.optString("email", "").isBlank()) {
                val deep = extractEmailDeep(meBody) ?: extractEmailDeep(o.optString("sessionBody", ""))
                    ?: extractEmailDeep(o.optString("accountBody", "")) ?: extractEmailDeep(o.optString("profileBody", ""))
                if (deep != null) mergedProfile.put("email", deep)
            }
            if (mergedProfile.optString("email", "").isBlank() && typedLoginEmail.isNotBlank() && isValidUserEmail(typedLoginEmail)) {
                mergedProfile.put("email", typedLoginEmail)
            }
            if (mergedProfile.optString("email", "").isBlank() && capturedEmail.isNotBlank() && isValidUserEmail(capturedEmail)) {
                mergedProfile.put("email", capturedEmail)
            }
            val results = o.optJSONArray("spaceResults")
            var winningSlug: String? = null
            if (results != null) {
                for (i in 0 until results.length()) {
                    val r = results.optJSONObject(i) ?: continue
                    val status = r.optInt("status", 0)
                    if (status in 200..299) {
                        val slug = MuseSpace.normalize(r.optString("slug", ""))
                        if (slug.isNotEmpty()) {
                            winningSlug = slug
                            break
                        }
                    }
                }
            }
            // Real proof of a Muse space session: HTTP 2xx from a space's own
            // actions endpoint with the page cookies.
            if (winningSlug != null) {
                if (winningSlug != MuseSpace.getSlug(this)) MuseSpace.setSlug(this, winningSlug)
                captureEmailThenFinish(mergedProfile, spaceAccess = true, spaceSlug = winningSlug)
                return
            }
            // Otherwise require a verified user identity from /api/me. A 200
            // with `{user:null}` (anonymous visitor) is NOT a login.
            if (meStatus == 200 && hasVerifiedMuseUser(meBody)) {
                captureEmailThenFinish(mergedProfile, spaceAccess = false)
                return
            }
        } catch (_: Exception) {
            // ignore malformed probe payload
        }
    }

    /**
     * True only when the JSON body describes a real signed-in Muse user:
     * an object carrying a non-empty identity field (id / email / username /
     * handle, or a nested user/profile/account object). `{user:null}`,
     * error payloads and empty objects return false.
     */
    private fun hasVerifiedMuseUser(raw: String): Boolean {
        if (raw.isBlank()) return false
        return try {
            val root = JSONObject(raw)
            fun looksLikeUser(o: JSONObject): Boolean {
                for (k in listOf("id", "user_id", "userId", "uid", "email", "username", "handle")) {
                    val v = o.optString(k, "").trim()
                    if (v.isNotEmpty() && v != "null" && v != "0" && v != "false") return true
                }
                if (o.optBoolean("authenticated", false) || o.optBoolean("loggedIn", false)) return true
                // A display name alone only counts inside a nested user object.
                for (k in listOf("name", "display_name", "displayName")) {
                    val v = o.optString(k, "").trim()
                    if (v.isNotEmpty() && v != "null") return true
                }
                return false
            }
            for (k in listOf("user", "profile", "account", "data", "me", "viewer", "currentUser")) {
                val nested = root.optJSONObject(k)
                if (nested != null && nested.length() > 0 && looksLikeUser(nested)) return true
            }
            // Root-level identity fields (but not error objects with only "name").
            for (k in listOf("id", "user_id", "userId", "uid", "email", "username", "handle")) {
                val v = root.optString(k, "").trim()
                if (v.isNotEmpty() && v != "null" && v != "0" && v != "false") return true
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun probeMe(cookie: String, bearer: String = ""): Pair<Int, String> {
        return try {
            val conn = URL("https://muse.ai/api/me").openConnection() as HttpURLConnection
            conn.requestMethod = "GET"
            conn.connectTimeout = 10000
            conn.readTimeout = 15000
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Origin", "https://muse.ai")
            conn.setRequestProperty("Referer", MUSE_ORIGIN)
            if (cookie.isNotEmpty()) conn.setRequestProperty("Cookie", cookie)
            if (bearer.isNotEmpty()) conn.setRequestProperty("Authorization", "Bearer $bearer")
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() } ?: ""
            conn.disconnect()
            code to text
        } catch (_: Exception) {
            0 to ""
        }
    }

    // CookieManager is shared across WebViews (main app + login sheet +
    // popup). This is called only from onPageFinished on a non-auth page or
    // from the old manual-check button (removed from the UI in v0.13.5) — never on a timer.
    private fun checkCookiesAndSpace(manual: Boolean = false) {
        if (finished.get() || checking.get()) return
        checking.set(true)
        thread {
            try {
                val cookie = mergedMuseCookieHeader()
                val bearer = try {
                    getSharedPreferences(MuseCredentials.PREFS, MODE_PRIVATE)
                        .getString(MuseCredentials.PREF_MUSE_BEARER_TOKEN, "")
                        ?.trim().orEmpty()
                } catch (_: Exception) { "" }
                if (cookie.isEmpty() && bearer.isEmpty()) {
                    if (manual) runOnUiThread {
                        if (!finished.get()) {
                            Toast.makeText(
                                this@MuseAuthActivity,
                                "还没有检测到 Muse.ai 登录，请先在页面里完成登录，或点「粘贴凭证」",
                                Toast.LENGTH_SHORT,
                            ).show()
                        }
                    }
                    return@thread
                }
                var code = 0
                var body = ""
                var winningSlug: String? = null
                for (slug in candidateSlugs()) {
                    val probe = probeSpaceActions(slug, cookie, bearer)
                    code = probe.first
                    body = probe.second
                    if (code in 200..299) {
                        winningSlug = slug
                        break
                    }
                    if (code == 401) break
                }
                var meBody = ""
                var verifiedUser = false
                if (winningSlug == null) {
                    // Space actions didn't succeed. Only a verified /api/me
                    // user counts as "logged in but no space access" — an
                    // anonymous 403 stays NOT logged in.
                    val me = probeMe(cookie, bearer)
                    meBody = me.second
                    verifiedUser = me.first == 200 && hasVerifiedMuseUser(meBody)
                }
                runOnUiThread {
                    if (finished.get()) return@runOnUiThread
                    if (winningSlug != null) {
                        val target = winningSlug
                        if (target != MuseSpace.getSlug(this@MuseAuthActivity)) {
                            MuseSpace.setSlug(this@MuseAuthActivity, target)
                        }
                        captureEmailThenFinish(extractProfile(body), spaceAccess = true, spaceSlug = target)
                    } else if (verifiedUser) {
                        val prof = extractProfile(meBody)
                        if (prof.optString("email", "").isBlank() && typedLoginEmail.isNotBlank() && isValidUserEmail(typedLoginEmail)) {
                            prof.put("email", typedLoginEmail)
                        }
                        captureEmailThenFinish(prof, spaceAccess = false)
                    } else if (manual) {
                        Toast.makeText(
                            this@MuseAuthActivity,
                            "验证未通过：Muse 服务器没有认可当前登录态（请检查凭证是否过期，或先在页面里完成验证码）",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                }
            } finally {
                checking.set(false)
            }
        }
    }

    private fun looksLikeAuthCookieString(cookie: String): Boolean {
        if (cookie.isBlank()) return false
        return cookie.split(";").any { piece ->
            val name = piece.trim().substringBefore("=").lowercase()
            name == "c_user" || name == "xs" || name == "uid" || name == "user_id" ||
                name.contains("session") || name.contains("token") || name.contains("auth") ||
                name == "hatch_session" || name.startsWith("__host-") || name.startsWith("__secure-")
        }
    }

    // Pull a display name / email / avatar out of whatever JSON the profile
    // endpoint answers (best effort — never required for login success).
    private fun extractProfile(raw: String): JSONObject {
        val out = JSONObject()
        if (raw.isBlank()) return out
        try {
            val o = JSONObject(raw)
            findString(o, listOf("name", "display_name", "displayName", "full_name", "username"))?.let {
                if (it.length in 1..80) out.put("name", it)
            }
            findString(o, listOf("email", "email_address", "emailAddress", "user_email", "userEmail", "contact_email", "mail"))?.let {
                val clean = it.trim().lowercase()
                if (clean.contains("@") && clean.length < 120 && emailRegex.matches(clean)) out.put("email", clean)
            }
            findString(o, listOf("avatar_url", "avatarUrl", "picture", "profile_picture", "profilePicUrl"))?.let {
                if (it.startsWith("http")) out.put("avatarUrl", it)
            }
            // v0.9.6: keep the Muse user id for the multi-account pool.
            findString(o, listOf("id", "user_id", "userId", "uid"))?.let {
                if (it.length in 1..80 && it != "0") out.put("id", it)
            }
        } catch (_: Exception) { /* non-JSON body: keep empty profile */ }
        return out
    }

    private fun findString(o: JSONObject, keys: List<String>, depth: Int = 0): String? {
        if (depth > 5) return null
        for (k in keys) {
            val v = o.optString(k, "")
            if (v.isNotBlank() && v != "null") return v
        }
        for (nkey in listOf("user", "profile", "account", "data", "me", "viewer", "currentUser", "session")) {
            val nested = o.optJSONObject(nkey) ?: continue
            val hit = findString(nested, keys, depth + 1)
            if (hit != null) return hit
        }
        return null
    }

    private fun probeSpaceActions(slug: String, cookie: String, bearer: String): Pair<Int, String> {
        return try {
            val conn = URL(MuseSpace.actionsUrl(slug)).openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = 10000
            conn.readTimeout = 15000
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Origin", "https://muse.ai")
            conn.setRequestProperty("Referer", "${MuseSpace.spaceUrl(slug)}")
            if (cookie.isNotEmpty()) conn.setRequestProperty("Cookie", cookie)
            if (bearer.isNotEmpty()) conn.setRequestProperty("Authorization", "Bearer $bearer")
            val payload = """{"action":"listCanvases","args":{}}""".toByteArray(Charsets.UTF_8)
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(payload.size)
            conn.outputStream.use { it.write(payload) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() } ?: ""
            conn.disconnect()
            code to text
        } catch (_: Exception) {
            0 to ""
        }
    }

    // v0.14.7: before auto-closing on login success, run a quick non-blocking
    // JS probe (<= 1.8s) inside the live authenticated WebView for the email.
    private fun captureEmailThenFinish(profile: JSONObject, spaceAccess: Boolean, spaceSlug: String? = null) {
        if (finished.get()) return
        pendingFinishProfile = profile
        pendingFinishSpaceAccess = spaceAccess
        pendingFinishSlug = spaceSlug
        val token = ++emailProbeToken
        uiHandler.postDelayed({
            if (!finished.get() && emailProbeToken == token && pendingFinishProfile != null) {
                finishPendingLogin(null, token)
            }
        }, 1800L)
        val view = runCatching { currentWebView() }.getOrNull()
        if (view == null) {
            finishPendingLogin(null, token)
            return
        }
        injectSessionEmailProbe(view, token)
    }

    private fun injectSessionEmailProbe(view: WebView, token: Int) {
        val js = """
            (function(){
              try {
                var token = $token;
                var out = { token: token, bodies: [], nextData: "", storage: [], domText: "" };
                function pushBody(kind, text) { if (text) out.bodies.push(kind + ":" + String(text).slice(0, 4000)); }
                try {
                  var nd = document.getElementById("__NEXT_DATA__");
                  if (nd && nd.textContent) out.nextData = String(nd.textContent).slice(0, 6000);
                } catch (e) {}
                try { if (window.__NEXT_DATA__) out.nextData += "\n" + JSON.stringify(window.__NEXT_DATA__).slice(0, 6000); } catch (e) {}
                try {
                  for (var i = 0; i < localStorage.length && i < 40; i++) {
                    var k = localStorage.key(i) || "";
                    if (/pass|otp|code/i.test(k)) continue;
                    var v = String(localStorage.getItem(k) || "");
                    if (v && v.length < 5000) out.storage.push(k + ":" + v.slice(0, 1500));
                  }
                } catch (e) {}
                try {
                  for (var j = 0; j < sessionStorage.length && j < 40; j++) {
                    var k2 = sessionStorage.key(j) || "";
                    if (/pass|otp|code/i.test(k2)) continue;
                    var v2 = String(sessionStorage.getItem(k2) || "");
                    if (v2 && v2.length < 5000) out.storage.push("s:" + k2 + ":" + v2.slice(0, 1500));
                  }
                } catch (e) {}
                try { out.domText = String((document.body && document.body.innerText) || "").slice(0, 12000); } catch (e) {}
                var done = function(){ try { window.__museEmailProbe && window.__museEmailProbe.onResult(JSON.stringify(out)); } catch (e) {} };
                var paths = ["/api/auth/session", "/api/me", "/api/profile", "/api/user", "/api/account"];
                var tasks = paths.map(function(p){
                  try {
                    return fetch(p, { credentials: "include", headers: { "accept": "application/json" } })
                      .then(function(r){ return r.text().then(function(t){ pushBody(p, t.slice(0, 4000)); }); })
                      .catch(function(){});
                  } catch (e) { return Promise.resolve(); }
                });
                Promise.all(tasks).then(done, done);
              } catch (e) {}
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    private fun handleEmailProbe(json: String) {
        if (finished.get()) return
        try {
            val o = JSONObject(json)
            val token = o.optInt("token", -1)
            if (token != emailProbeToken || pendingFinishProfile == null) return
            finishPendingLogin(o, token)
        } catch (_: Exception) {
            finishPendingLogin(null, emailProbeToken)
        }
    }

    private fun finishPendingLogin(probe: JSONObject?, token: Int) {
        if (token != emailProbeToken) return
        emailProbeToken += 1 // invalidate timeout / duplicate replies
        val profile = pendingFinishProfile ?: return
        pendingFinishProfile = null
        val spaceAccess = pendingFinishSpaceAccess
        val slug = pendingFinishSlug
        pendingFinishSlug = null
        if (profile.optString("email", "").isBlank()) {
            var email: String? = null
            if (probe != null) {
                val bodies = probe.optJSONArray("bodies")
                if (bodies != null) {
                    for (i in 0 until bodies.length()) {
                        if (email != null) break
                        email = extractEmailDeep(bodies.optString(i, ""))
                    }
                }
                if (email == null) email = extractEmailDeep(probe.optString("nextData", ""))
                if (email == null) {
                    val storage = probe.optJSONArray("storage")
                    if (storage != null) {
                        for (i in 0 until storage.length()) {
                            if (email != null) break
                            email = extractEmailDeep(storage.optString(i, ""))
                        }
                    }
                }
                if (email == null) email = extractEmailDeep(probe.optString("domText", ""))
            }
            if (email == null && capturedEmail.isNotBlank() && isValidUserEmail(capturedEmail)) email = capturedEmail
            if (email == null && typedLoginEmail.isNotBlank() && isValidUserEmail(typedLoginEmail)) email = typedLoginEmail
            if (email != null) profile.put("email", email)
        }
        finishSuccess(profile, spaceAccess, slug)
    }

    private fun finishSuccess(profile: JSONObject, spaceAccess: Boolean, spaceSlug: String? = null) {
        if (!finished.compareAndSet(false, true)) return
        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        val oldProfile = try { JSONObject(prefs.getString(PREF_PROFILE, "{}") ?: "{}") } catch (_: Exception) { JSONObject() }
        // Prefer freshly extracted values, keep previously saved ones missing now.
        val merged = JSONObject()
        for (k in listOf("name", "email", "avatarUrl", "id", "username")) {
            val v = profile.optString(k, "").ifBlank { oldProfile.optString(k, "") }
            if (v.isNotBlank()) merged.put(k, v)
        }
        // v0.14.3: if neither /api/me nor the profile said an email, keep the
        // exact email the user typed into Muse's login form as the identity hint.
        if (merged.optString("email", "").isBlank() && capturedEmail.isNotBlank() && isValidUserEmail(capturedEmail)) {
            merged.put("email", capturedEmail)
        }
        if (merged.optString("email", "").isBlank() && typedLoginEmail.isNotBlank() && isValidUserEmail(typedLoginEmail)) {
            merged.put("email", typedLoginEmail)
        }
        prefs.edit()
            .putBoolean(PREF_LOGGED_IN, true)
            .putBoolean(PREF_SPACE_ACCESS, spaceAccess)
            .putString(PREF_PROFILE, merged.toString())
            .putLong(PREF_CHECKED_AT, System.currentTimeMillis())
            .apply()
        CookieManager.getInstance().flush()
        Toast.makeText(
            this,
            if (spaceAccess) "已识别 Muse.ai 登录，正在连接 Muse 空间…" else "已识别 Muse.ai 登录",
            Toast.LENGTH_SHORT,
        ).show()
        val data = Intent().apply {
            putExtra("spaceAccess", spaceAccess)
            putExtra("profile", merged.toString())
            if (!spaceSlug.isNullOrBlank()) putExtra("spaceSlug", spaceSlug)
            // v0.14.7: hand live-captured Next-Action hashes + email + cookies back.
            putExtra("capturedNextActionIds", JSONArray(capturedActionIds.toList()).toString())
            if (merged.optString("email", "").isNotBlank()) putExtra("capturedEmail", merged.optString("email", ""))
            putExtra("mergedCookies", mergedMuseCookieHeader())
            // v0.13.6: echo the pool account id for an in-place 「重新登录」.
            intent?.getStringExtra("reloginAccountId")?.takeIf { it.isNotBlank() }?.let {
                putExtra("reloginAccountId", it)
            }
        }
        setResult(RESULT_OK, data)
        finish()
    }

    private fun finishWithResult(ok: Boolean) {
        if (!finished.compareAndSet(false, true)) return
        if (!ok) setResult(RESULT_CANCELED)
        finish()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val w = popup
        if (w != null && w.canGoBack()) {
            w.goBack()
            return
        }
        if (webView.canGoBack()) {
            webView.goBack()
            return
        }
        finishWithResult(false)
    }

    override fun onDestroy() {
        super.onDestroy()
    }
}
