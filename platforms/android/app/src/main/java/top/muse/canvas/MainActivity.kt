// Muse无限画布 · 安卓版（v0.6.0 原项目独立版）
//
// 直接加载打包进 APK 的原项目 client/ 独立构建（file:///android_asset/web/index.html），
// 不再套壳打开 muse.ai，也不再注入 PROBE 脚本模拟点击空间入口。
// 独立版的后端 / 流量池地址在页面内配置（localStorage: muse-canvas-api-base，
// 默认 ./actions 用于 Muse 空间）；Muse 空间 slug 可在页面内配置
// （localStorage: muse-canvas-muse-space-slug，并同步到 SharedPreferences）。
// 也可用 SharedPreferences 的 standalone_url 或 intent extra `standalone_url`
// 指定自定义独立页面 URL。
// 应用内更新与统一签名（v1+v2+v3）沿用 v0.4.0 的实现。
package top.muse.canvas

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.content.FileProvider
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : ComponentActivity() {

    companion object {
        // In-app update manifest. The primary URL is BuildConfig.UPDATE_URL
        // (muse-canvas-source releases/latest). The old muse-canvas-android
        // repo is stuck at v0.5.5 and is deliberately no longer queried.
        private const val SOURCE_UPDATE_URL =
            "https://github.com/shuting52/muse-canvas-source/releases/latest/download/version.json"
        private const val REQ_FILE = 2003
        private const val REQ_MUSE_LOGIN = 2004
        private const val REQ_MUSE_POOL_LOGIN = 2005
        private const val REQ_POST_NOTIFICATIONS = 2006
        private const val PREF_POST_NOTIF_ASKED = "post_notifications_asked"
        private const val ASSET_ENTRY = "file:///android_asset/web/index.html"
        private const val PREFS = "muse-canvas"
        private const val PREF_STANDALONE_URL = "standalone_url"
        private const val PREF_UPDATE_URL = "update_url"
        private const val PREF_MUSE_LOGGED_IN = "muse_logged_in"
        private const val PREF_MUSE_SPACE_ACCESS = "muse_space_access"
        private const val PREF_MUSE_PROFILE = "muse_profile_json"
        private const val PREF_MUSE_CHECKED_AT = "muse_checked_at"
    }

    // v0.13.9: Liquid Glass soft neutral warm-sky launch surface (#D7DCE2, no flash).
    private val cBg = Color.parseColor("#D7DCE2")
    // v0.11.0: true while KeepAliveService is active — lifecycle hooks must
    // NEVER pause WebView timers / JS execution in that state.
    @Volatile private var keepAliveActive = false
    // v0.11.2: APK signing-certificate pin result (checked in onCreate; the
    // license bridge refuses activation/check when the APK was repacked and
    // re-signed with a different certificate).
    @Volatile private var appIntegrityOk = false

    private lateinit var webView: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    // v0.9.0: native OkHttp WebSocket bridge for the Muse direct-mode Noise WS.
    private var nativeWs: NativeWsBridge? = null

    // WebView methods may ONLY be called on the UI thread. @JavascriptInterface
    // methods run on the background "JavaBridge" thread, and touching
    // webView.settings there throws:
    //   java.lang.Throwable: A WebView method was called on thread 'JavaBridge'.
    // Cache the User-Agent on the main thread in onCreate and read this field
    // from the bridge instead.
    @Volatile private var cachedUserAgent: String =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()

    private fun entryUrl(): String {
        val custom = getSharedPreferences(PREFS, MODE_PRIVATE)
            .getString(PREF_STANDALONE_URL, null)?.trim().orEmpty()
        if (custom.startsWith("http://") || custom.startsWith("https://")) return custom
        return ASSET_ENTRY
    }

    // v0.13.9: Liquid Glass soft neutral warm-sky launch surface (#D7DCE2) + dark system-bar icons so
    // the hand-drawn sketchbook Home Page has no blue/dark flash and the clock/battery
    // glyphs stay legible against cream. API 30+ uses WindowInsetsController, API 26–29
    // falls back to the legacy LIGHT_STATUS_BAR / LIGHT_NAVIGATION_BAR flags.
    //
    // v0.9.2 hotfix: NEVER call this before setContentView()! On v0.9.1 this
    // ran right after super.onCreate(), before the DecorView existed, and
    // window.insetsController.setSystemBarsAppearance() crashed the app
    // immediately on launch on Vivo/OriginOS. Everything here is now wrapped
    // in runCatching and invoked from root.post { } after setContentView().
    @Suppress("DEPRECATION")
    private fun applyLightSystemBars() {
        runCatching { window.statusBarColor = cBg }
        runCatching { window.navigationBarColor = cBg }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            val appliedViaController = runCatching {
                val controller = window.insetsController
                if (controller != null) {
                    controller.setSystemBarsAppearance(lightBars, lightBars)
                    true
                } else {
                    false
                }
            }.getOrDefault(false)
            if (appliedViaController) return
        }
        // Legacy path (API 26–29) or fallback when an OEM insetsController
        // is null / throws: use the DecorView systemUiVisibility flags.
        runCatching {
            var flags = window.decorView.systemUiVisibility
            flags = flags or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
            flags = flags or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            window.decorView.systemUiVisibility = flags
        }
    }

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        // v0.12.1: install the crash catcher as the VERY FIRST line of onCreate
        // (before super.onCreate) so any startup crash is recorded and the next
        // launch can fall back to the WebView UI + show the copyable report.
        runCatching { CrashGuard.install(applicationContext) }
        super.onCreate(savedInstanceState)

        // v0.11.2: verify the running APK is signed with our pinned release
        // certificate (strictly by cert SHA-256, never by FLAG_DEBUGGABLE).
        appIntegrityOk = LicenseBridge.verifyAppIntegrity(this)

        // Optional override: `adb shell am start ... --es standalone_url https://...`
        intent?.getStringExtra("standalone_url")?.trim()?.let { urlOverride ->
            if (urlOverride.startsWith("http://") || urlOverride.startsWith("https://")) {
                getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .putString(PREF_STANDALONE_URL, urlOverride).apply()
            }
        }

        // v0.9.6: if the process died while the fresh-account login sheet was
        // open, the native backup still holds the previous session — restore
        // it so the user is never logged out by accident.
        runCatching { if (MuseAccountPool.hasBackup(this)) MuseAccountPool.restoreBackup(this) }

        val root = FrameLayout(this).apply { setBackgroundColor(cBg) }

        webView = WebView(this)
        // v0.9.1: match the light HTML floor; no dark WebView surface flash
        // before the first frame. Hardware acceleration stays on by default
        // (manifest explicitly enables it); we never force LAYER_TYPE_SOFTWARE.
        webView.setBackgroundColor(cBg)
        webView.settings.apply {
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
            allowFileAccess = true
            // The bundled page runs from file:///android_asset/web/ and calls a
            // configurable remote action gateway / traffic pool, so allow its
            // fetch() requests across origins.
            allowFileAccessFromFileURLs = true
            allowUniversalAccessFromFileURLs = true
            userAgentString = cachedUserAgent
        }
        // Main thread: snapshot the real WebView User-Agent for the JS bridge.
        cachedUserAgent = webView.settings.userAgentString
        val wsBridge = NativeWsBridge(webView) { cachedUserAgent }
        nativeWs = wsBridge
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest,
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith("http://") || url.startsWith("https://") ||
                    url.startsWith("file://")
                ) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))); true
                } catch (_: Exception) { true }
            }

            override fun onPageFinished(view: WebView, url: String) {
                CookieManager.getInstance().flush()
            }

            override fun onReceivedError(
                view: WebView, request: WebResourceRequest, error: WebResourceError,
            ) {
                if (!request.isForMainFrame) return
                val url = request.url.toString()
                if (url.startsWith("file:///android_asset/web/")) {
                    val html = """
                        <!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
                        <meta name="viewport" content="width=device-width,initial-scale=1">
                        <style>body{margin:0;min-height:100vh;display:grid;place-items:center;
                        background:linear-gradient(170deg,#C3D0DE 0%,#D7DCE2 46%,#E7D6BC 100%);color:#111827;font-family:sans-serif;padding:24px;text-align:center}
                        h1{font-size:20px;margin:0 0 10px;color:#111827}p{color:#5B6475;font-size:14px;line-height:1.8;margin:0}
                        code{color:#1F5F87}</style></head><body><div>
                        <h1>还没有打包前端页面</h1>
                        <p>APK 里缺少 <code>assets/web/index.html</code>。<br>
                        请在源码仓库根目录运行 <code>bun run build:standalone:android</code> 后重新构建 APK。</p>
                        </div></body></html>
                    """.trimIndent()
                    view.loadDataWithBaseURL("file:///android_asset/web/", html, "text/html", "utf-8", null)
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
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
                request.grant(request.resources)
            }

            override fun onCreateWindow(
                view: WebView, isDialog: Boolean, isUserGesture: Boolean,
                resultMsg: android.os.Message,
            ): Boolean {
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                val popup = WebView(this@MainActivity)
                popup.settings.javaScriptEnabled = true
                popup.settings.domStorageEnabled = true
                popup.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        v: WebView, request: WebResourceRequest,
                    ): Boolean {
                        val url = request.url.toString()
                        if (url.startsWith("http://") || url.startsWith("https://")) {
                            return try {
                                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))); true
                            } catch (_: Exception) { true }
                        }
                        return true
                    }
                }
                transport.webView = popup
                resultMsg.sendToTarget()
                return true
            }
        }
        webView.setDownloadListener { url, _, _, _, _ ->
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
            catch (_: Exception) { toast("打不开下载链接") }
        }
        // JS bridge: `window.MuseAndroid.*` — update checks plus the Muse.ai
        // login/session bridge (auto-detected login + cookie-authenticated
        // requests to the private Muse space actions endpoint, no CORS).
        webView.addJavascriptInterface(object {
            @android.webkit.JavascriptInterface
            fun checkUpdate() {
                runOnUiThread { checkUpdate(manual = true) }
            }

            @android.webkit.JavascriptInterface
            fun getVersionName(): String = BuildConfig.VERSION_NAME

            @android.webkit.JavascriptInterface
            fun getVersionCode(): Int = BuildConfig.VERSION_CODE

            /**
             * v0.14.12 客户端下载: direct in-app download of the Android APK
             * (kind="android") or the Windows installer (kind="windows").
             * Uses Android DownloadManager (system notification + public
             * Downloads folder) and streams progress to
             * `window.__museClientDownloadProgress(json)` — never opens an
             * external browser and never exposes the repository URL.
             */
            @android.webkit.JavascriptInterface
            fun downloadClientPackage(kind: String): String =
                runCatching { startClientPackageDownload(kind) }
                    .getOrElse { e ->
                        JSONObject()
                            .put("ok", false)
                            .put("error", e.message ?: "无法开始下载")
                            .toString()
                    }

            /** Save exported JSON backups into the device Downloads folder. */
            @android.webkit.JavascriptInterface
            fun saveTextFile(fileName: String, content: String, mimeType: String) {
                runCatching {
                    saveTextFileToDownloads(fileName, content, mimeType)
                }.onFailure { e ->
                    runOnUiThread { toast("保存失败：${e.message ?: "未知错误"}") }
                }
            }

            // ---- Muse.ai login bridge ----
            @android.webkit.JavascriptInterface
            fun getMuseAuthStatus(): String =
                runCatching { museAuthStatusJson() }.getOrDefault("{}")

            @android.webkit.JavascriptInterface
            fun setMuseAuthStatus(json: String) {
                try {
                    val o = JSONObject(json)
                    val prefs = getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    if (o.has("loggedIn")) prefs.putBoolean(PREF_MUSE_LOGGED_IN, o.optBoolean("loggedIn", false))
                    if (o.has("spaceAccess")) prefs.putBoolean(PREF_MUSE_SPACE_ACCESS, o.optBoolean("spaceAccess", false))
                    if (o.has("profile")) prefs.putString(PREF_MUSE_PROFILE, o.optJSONObject("profile")?.toString() ?: "{}")
                    if (o.has("updatedAt")) prefs.putLong(PREF_MUSE_CHECKED_AT, o.optLong("updatedAt", System.currentTimeMillis()))
                    prefs.apply()
                    if (o.has("spaceSlug")) {
                        val slug = MuseSpace.normalize(o.optString("spaceSlug", ""))
                        if (slug.isNotEmpty()) MuseSpace.setSlug(this@MainActivity, slug)
                    }
                } catch (_: Exception) {
                    // ignore malformed status payload
                }
            }

            /** Configured Muse space slug (synced with localStorage). */
            @android.webkit.JavascriptInterface
            fun getMuseSpaceSlug(): String =
                runCatching { MuseSpace.getSlug(this@MainActivity) }.getOrDefault("")

            @android.webkit.JavascriptInterface
            fun setMuseSpaceSlug(slug: String) {
                try {
                    MuseSpace.setSlug(this@MainActivity, slug)
                } catch (_: Exception) {
                    // ignore invalid slug input
                }
            }

            @android.webkit.JavascriptInterface
            fun openMuseLogin() {
                runOnUiThread {
                    try {
                        startActivityForResult(Intent(this@MainActivity, MuseAuthActivity::class.java), REQ_MUSE_LOGIN)
                    } catch (e: Exception) {
                        toast("打不开 Muse.ai 登录：${e.message}")
                    }
                }
            }

            /**
             * 「粘贴 Cookie / Token 绑定」: auto-detects a Cookie-Editor JSON
             * array / raw Cookie header / Bearer token, writes it into the
             * WebView CookieManager or SharedPreferences, and returns
             * JSON { ok, kind, count, error? }. The caller must STILL verify
             * via the space /actions + /api/me probe before marking loggedIn.
             */
            @android.webkit.JavascriptInterface
            fun importMuseCredentials(raw: String): String =
                MuseCredentials.importCredentials(this@MainActivity, raw).toJson()

            @android.webkit.JavascriptInterface
            fun logoutMuse() {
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
                    cm.flush()
                } catch (_: Exception) {
                    // cookie cleanup is best-effort
                }
                getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .remove(PREF_MUSE_LOGGED_IN)
                    .remove(PREF_MUSE_SPACE_ACCESS)
                    .remove(PREF_MUSE_PROFILE)
                    .remove(PREF_MUSE_CHECKED_AT)
                    .remove(MuseCredentials.PREF_MUSE_BEARER_TOKEN)
                    .apply()
                runOnUiThread {
                    webView.evaluateJavascript("window.__museAuthChanged && window.__museAuthChanged()", null)
                }
            }

            // ---- v0.9.6 multi-account Muse.ai pool ----
            /** Current native muse.ai session snapshot JSON (cookies/token/profile). */
            @android.webkit.JavascriptInterface
            fun getMuseAccountSnapshot(): String =
                runCatching { MuseAccountPool.snapshot(this@MainActivity).toString() }.getOrDefault("{}")

            /** Switch the native session to one pool account (cookies + token + profile). */
            @android.webkit.JavascriptInterface
            fun applyMuseAccount(json: String): String =
                MuseAccountPool.applyAccount(this@MainActivity, json).toString()

            /** Clear the native muse.ai session (no active pool account). */
            @android.webkit.JavascriptInterface
            fun clearMuseAccount(): String =
                MuseAccountPool.clearSession(this@MainActivity).toString()

            /**
             * 「+ 登录新账号」: saves the current session as a native backup,
             * clears muse.ai cookies, then opens MuseAuthActivity in
             * addAccount=fresh mode so the user can log into a brand-new
             * Account B without overwriting Account A. Cancelling restores
             * the backup automatically in onActivityResult.
             */
            @android.webkit.JavascriptInterface
            fun openMuseLoginForPool() {
                runOnUiThread {
                    try {
                        MuseAccountPool.backupAndClearForFreshLogin(this@MainActivity)
                        val intent = Intent(this@MainActivity, MuseAuthActivity::class.java)
                        intent.putExtra("addAccount", true)
                        pendingReloginAccountId = ""
                        startActivityForResult(intent, REQ_MUSE_POOL_LOGIN)
                    } catch (e: Exception) {
                        toast("打不开 Muse.ai 登录：${e.message}")
                    }
                }
            }

            /**
             * v0.13.6 「重新登录」: same backup + clear + full-screen login sheet as
             * 「+ 登录新账号」, but tagged with the pool account id so the login result
             * updates THAT account in place (same label / order) instead of adding a
             * duplicate account. Pool credentials live in the page's localStorage and
             * are never touched here — only the login WebView's CookieManager jar is
             * cleared (and restored from the backup if the user closes the sheet).
             */
            /**
             * v0.14.3: strict email-locked relogin hint — the account email we
             * expect this login to be. Passed to MuseAuthActivity so it can
             * gently prefill the email field (never passwords/OTPs) and capture
             * the typed email as a hint.
             */
            @android.webkit.JavascriptInterface
            fun setMuseReloginHint(accountId: String, expectedEmail: String) {
                runOnUiThread {
                    reloginExpectedEmail = expectedEmail.trim()
                    reloginHintAccountId = accountId
                }
            }

            /** v0.14.3: restore the pre-relogin native session backup (email mismatch). */
            @android.webkit.JavascriptInterface
            fun restoreMusePoolBackup(): String {
                val ok = MuseAccountPool.restoreBackup(this@MainActivity)
                return JSONObject().put("ok", ok).toString()
            }

            /** v0.14.3: drop the relogin backup after a verified matching login. */
            @android.webkit.JavascriptInterface
            fun consumeMusePoolBackup(): String {
                MuseAccountPool.consumeBackup(this@MainActivity)
                return JSONObject().put("ok", true).toString()
            }

            /** v0.14.3: 清空全部账号 — clear every muse.ai cookie / token / profile. */
            @android.webkit.JavascriptInterface
            fun clearAllMuseAccounts(): String {
                MuseAccountPool.consumeBackup(this@MainActivity)
                return MuseAccountPool.clearSession(this@MainActivity).toString()
            }

            @android.webkit.JavascriptInterface
            fun openMuseReloginForPool(accountId: String) {
                runOnUiThread {
                    try {
                        // v0.14.3: always start from a clean session so the
                        // login sheet can never silently resume Account B.
                        MuseAccountPool.backupAndClearForFreshLogin(this@MainActivity)
                        val intent = Intent(this@MainActivity, MuseAuthActivity::class.java)
                        intent.putExtra("addAccount", true)
                        intent.putExtra("reloginAccountId", accountId)
                        val expected = if (reloginHintAccountId == accountId) reloginExpectedEmail else ""
                        if (expected.isNotBlank()) intent.putExtra("expectedEmail", expected)
                        pendingReloginAccountId = accountId
                        pendingReloginExpectedEmail = expected
                        startActivityForResult(intent, REQ_MUSE_POOL_LOGIN)
                    } catch (e: Exception) {
                        pendingReloginAccountId = ""
                        pendingReloginExpectedEmail = ""
                        toast("打不开 Muse.ai 登录：${e.message}")
                    }
                }
            }

            /** Native Toast for user-facing notices (account failover etc.). */
            @android.webkit.JavascriptInterface
            fun showToast(msg: String) {
                runOnUiThread { toast(msg) }
            }

            // ---- v0.11.0 true Android background keep-alive ----
            /**
             * updateKeepAlive(true, title, text) starts/updates the
             * dataSync ForegroundService (subtle ongoing notification, partial
             * wake lock + wifi lock); updateKeepAlive(false, "", "") stops it.
             * All API 34+ / permission edge cases are caught safely.
             */
            @android.webkit.JavascriptInterface
            fun updateKeepAlive(active: Boolean, title: String, text: String) {
                runOnUiThread {
                    try {
                        keepAliveActive = active
                        if (active) {
                            // v0.14.6: start/refresh the FGS FIRST while the
                            // Activity is still the visible foreground app, then
                            // ask for notification permission a moment later so
                            // the permission dialog can never race the FGS
                            // promotion (Android 12+ blocks background FGS start).
                            KeepAliveService.start(
                                this@MainActivity,
                                title.ifBlank { "Muse 正在创作" },
                                text.ifBlank { "后台生成中，切到别的应用也会继续" },
                            )
                            runCatching {
                                webView.postDelayed({ requestPostNotificationsOnce() }, 800L)
                            }
                            // Keep JS timers ticking while the app is in background.
                            runCatching { webView.resumeTimers() }
                        } else {
                            // v0.14.6: stopping always uses Context.stopService
                            // inside KeepAliveService.stop() — never a
                            // startForegroundService()/ACTION_STOP intent.
                            KeepAliveService.stop(this@MainActivity)
                        }
                    } catch (_: Throwable) {
                        // Android 12+ background FGS restrictions / OEM quirks:
                        // keep-alive is best-effort and must never crash the app.
                    }
                }
            }

            @android.webkit.JavascriptInterface
            fun isIgnoringBatteryOptimizations(): Boolean = isIgnoringBatteryOpt()

            /** One-tap 「开启后台白名单」 → system battery-optimization allow dialog. */
            @android.webkit.JavascriptInterface
            fun requestIgnoreBatteryOptimizations() {
                runOnUiThread {
                    try {
                        if (isIgnoringBatteryOpt()) {
                            toast("已在后台白名单中")
                            return@runOnUiThread
                        }
                        val opened = runCatching {
                            startActivity(
                                Intent(
                                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                    Uri.parse("package:$packageName"),
                                ),
                            )
                            true
                        }.getOrDefault(false)
                        if (!opened) {
                            runCatching {
                                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                            }.onFailure {
                                toast("请到系统设置 → 电池 → 应用耗电管理，把 Muse无限画布 设为允许后台运行")
                            }
                        }
                    } catch (_: Throwable) {
                        toast("打不开系统电池白名单设置，请手动在系统设置里允许后台运行")
                    }
                }
            }

            // ---- v0.11.0 card-key licensing (device fingerprint + HTTP) ----
            /**
             * v0.11.2 JSON { machineId, machineLabel, integrityOk, tampered,
             * debuggable } — privacy-safe hashed identity + tamper flag.
             */
            @android.webkit.JavascriptInterface
            fun getLicenseMachine(): String =
                runCatching { LicenseBridge.identityJson(this@MainActivity) }.getOrElse {
                    "{\"machineId\":\"unknown\",\"machineLabel\":\"\",\"integrityOk\":false,\"tampered\":true,\"debuggable\":false}"
                }

            /** v0.11.2: true only when signed with our pinned release cert. */
            @android.webkit.JavascriptInterface
            fun verifyAppIntegrity(): Boolean =
                runCatching { LicenseBridge.verifyAppIntegrity(this@MainActivity) }.getOrDefault(false)

            /** v0.11.2: informational only (never blocks licensing). */
            @android.webkit.JavascriptInterface
            fun isDebuggable(): Boolean =
                runCatching { LicenseBridge.isDebuggable(this@MainActivity) }.getOrDefault(false)

            /** v0.11.2: encrypted native license record (AES-256-GCM). */
            @android.webkit.JavascriptInterface
            fun saveLicenseRecord(json: String): Boolean =
                runCatching { LicenseBridge.saveLicenseRecord(this@MainActivity, json) }.getOrDefault(false)

            @android.webkit.JavascriptInterface
            fun loadLicenseRecord(): String =
                runCatching { LicenseBridge.loadLicenseRecord(this@MainActivity) }.getOrDefault("")

            @android.webkit.JavascriptInterface
            fun clearLicenseRecord(): Boolean =
                runCatching { LicenseBridge.clearLicenseRecord(this@MainActivity) }.getOrDefault(false)

            /**
             * Non-blocking POST JSON to the license server(s). Enqueues on the
             * bounded background executor and delivers { ok, status, body, error? }
             * via window.__museFetchCallback(reqId, resultJson).
             * Refuses activation/check with the tamper message when the APK
             * signing certificate does not match our pinned cert.
             */
            @android.webkit.JavascriptInterface
            fun licensePostAsync(reqId: String, url: String, bodyJson: String) {
                if (!appIntegrityOk || !LicenseBridge.verifyAppIntegrity(this@MainActivity)) {
                    deliverFetchCallback(
                        reqId,
                        JSONObject().put("ok", false).put("status", 0).put("body", "")
                            .put("error", LicenseBridge.TAMPERED_MESSAGE).toString(),
                    )
                    return
                }
                val submitted = MuseAccountPool.submitNetworkTask {
                    val resultJson = try {
                        LicenseBridge.postJson(this@MainActivity, url, bodyJson)
                    } catch (t: Throwable) {
                        JSONObject()
                            .put("ok", false).put("status", 0).put("body", "")
                            .put("error", t.message ?: t.javaClass.simpleName).toString()
                    }
                    deliverFetchCallback(reqId, resultJson)
                }
                if (!submitted) {
                    deliverFetchCallback(
                        reqId,
                        JSONObject().put("ok", false).put("status", 0).put("body", "")
                            .put("error", "请求队列繁忙，请稍后再试").toString(),
                    )
                }
            }

            // ---- v0.9.0 native OkHttp WebSocket bridge (Noise WS) ----
            // Lets the page open wss://hatch.metaaivm.com/v1/noise with a
            // real browser Origin / clean Chrome UA / cookies and report the
            // actual HTTP upgrade status + sanitized body on failure.
            @android.webkit.JavascriptInterface
            fun hasNativeWs(): Boolean = true

            @android.webkit.JavascriptInterface
            fun wsOpen(connId: String, url: String, headersJson: String) {
                wsBridge.open(connId, url, headersJson)
            }

            @android.webkit.JavascriptInterface
            fun wsSendBinary(connId: String, base64Data: String) {
                wsBridge.sendBinary(connId, base64Data)
            }

            @android.webkit.JavascriptInterface
            fun wsSendText(connId: String, text: String) {
                wsBridge.sendText(connId, text)
            }

            @android.webkit.JavascriptInterface
            fun wsClose(connId: String, code: Int, reason: String) {
                wsBridge.close(connId, code, reason)
            }

            /**
             * v0.9.9: synchronous museFetch is DISABLED — it performed blocking
             * HttpURLConnection I/O on the JavaBridge thread, which freezes the
             * whole WebView until the request finishes. Use museFetchAsync;
             * this stub only keeps the bridge method present for feature
             * detection (`hasNativeMuseBridge`).
             */
            @android.webkit.JavascriptInterface
            fun museFetch(url: String, optionsJson: String): String {
                return JSONObject()
                    .put("ok", false).put("status", 0).put("body", "")
                    .put("error", "同步网络请求已禁用，请使用 museFetchAsync")
                    .toString()
            }

            /**
             * v0.14.13: reference-image download for Muse direct mode. Any
             * http(s) image URL (pose library / CDN / GitHub) is fetched on
             * the background network executor, bypassing WebView CORS, and
             * answered via `window.__museFetchCallback(reqId, resultJson)`
             * with JSON { ok, status, mime, base64, bytes, error? }.
             */
            @android.webkit.JavascriptInterface
            fun downloadRefImageAsync(reqId: String, url: String, optionsJson: String) {
                val submitted = MuseAccountPool.submitNetworkTask {
                    val resultJson = try {
                        RefImageDownloader.downloadBlocking(url, optionsJson)
                    } catch (t: Throwable) {
                        JSONObject()
                            .put("ok", false).put("status", 0).put("base64", "")
                            .put("error", t.message ?: t.javaClass.simpleName).toString()
                    }
                    deliverFetchCallback(reqId, resultJson)
                }
                if (!submitted) {
                    deliverFetchCallback(
                        reqId,
                        JSONObject()
                            .put("ok", false).put("status", 0).put("base64", "")
                            .put("error", "请求队列繁忙，请稍后再试").toString(),
                    )
                }
            }

            /**
             * v0.9.9: non-blocking museFetch. Enqueues the request on the
             * bounded background executor and returns immediately; the JSON
             * result is delivered on the UI thread via
             * `window.__museFetchCallback(reqId, resultJson)`.
             */
            @android.webkit.JavascriptInterface
            fun museFetchAsync(reqId: String, url: String, optionsJson: String) {
                val submitted = MuseAccountPool.submitNetworkTask {
                    val resultJson = try {
                        museFetchBlocking(url, optionsJson)
                    } catch (t: Throwable) {
                        JSONObject()
                            .put("ok", false).put("status", 0).put("body", "")
                            .put("error", t.message ?: t.javaClass.simpleName).toString()
                    }
                    deliverFetchCallback(reqId, resultJson)
                }
                if (!submitted) {
                    deliverFetchCallback(
                        reqId,
                        JSONObject().put("ok", false).put("status", 0).put("body", "")
                            .put("error", "请求队列繁忙，请稍后再试").toString(),
                    )
                }
            }

            /**
             * v0.9.8's synchronous fetchWithCookie was the v0.9.8 launch-freeze
             * cause (blocking OkHttp on the JavaBridge thread). v0.9.9 keeps it
             * only as a fast, non-blocking error stub; real work goes through
             * fetchWithCookieAsync below.
             */
            @android.webkit.JavascriptInterface
            fun fetchWithCookie(url: String, optionsJson: String): String {
                return JSONObject()
                    .put("ok", false).put("status", 0).put("body", "")
                    .put("error", "同步请求已禁用，请使用 fetchWithCookieAsync")
                    .toString()
            }

            /**
             * v0.9.9: non-blocking per-account request with an EXPLICIT Cookie
             * header, so the account pool can read every standby account's
             * live Muse quota + real name without changing the active
             * CookieManager session. Enqueues on the background executor and
             * returns immediately; the JSON result is delivered via
             * `window.__museFetchCallback(reqId, resultJson)`.
             */
            @android.webkit.JavascriptInterface
            fun fetchWithCookieAsync(reqId: String, url: String, optionsJson: String) {
                MuseAccountPool.fetchWithCookieAsync(reqId, url, optionsJson) { resultJson ->
                    deliverFetchCallback(reqId, resultJson)
                }
            }
        }, "MuseAndroid")

        root.addView(webView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        setContentView(root)
        // v0.14.7: layered hardware/gesture back via OnBackPressedDispatcher
        // (predictive-back safe on API 33+) — JS closes the top-most sheet /
        // returns canvas → 首页 / non-Home tab → 首页; "root" needs a double press.
        setupBackNavigation()
        // v0.9.2 hotfix: only touch the system bars once the DecorView is
        // attached and laid out (root.post runs after setContentView), and
        // never let an OEM system-bar quirk crash launch.
        root.post {
            runCatching { applyLightSystemBars() }
            // v0.12.1: if the previous launch crashed, show the copyable report.
            runCatching { CrashGuard.showPendingDialogIfAny(this@MainActivity) }
        }
        webView.loadUrl(entryUrl())
        checkUpdate(manual = false)
    }

    /** v0.14.7: forward the live fetch-spy captures (Next-Action id / email) to JS. */
    private fun deliverAuthNetCapture(data: Intent?) {
        try {
            val idsRaw = data?.getStringExtra("capturedNextActionIds") ?: return
            val ids = runCatching { JSONArray(idsRaw) }.getOrDefault(JSONArray())
            val email = data?.getStringExtra("capturedEmail") ?: ""
            if (ids.length() == 0 && email.isBlank()) return
            val payload = JSONObject().apply {
                put("actionIds", ids)
                put("email", email)
            }.toString()
            webView.post {
                runCatching {
                    webView.evaluateJavascript(
                        "window.__museQuotaNetCapture && window.__museQuotaNetCapture(${JSONObject.quote(payload)})",
                        null,
                    )
                }
            }
        } catch (_: Throwable) {
            /* capture forwarding is best-effort */
        }
    }

    /** Post an async JS-bridge result to the page on the UI thread (JSON-escaped). */
    private fun deliverFetchCallback(reqId: String, resultJson: String) {
        try {
            webView.post {
                try {
                    if (isFinishing || isDestroyed) return@post
                    val js = "window.__museFetchCallback && window.__museFetchCallback(" +
                        JSONObject.quote(reqId) + ", " + JSONObject.quote(resultJson) + ")"
                    webView.evaluateJavascript(js, null)
                } catch (_: Throwable) {
                    // WebView destroyed while the request was in flight.
                }
            }
        } catch (_: Throwable) {
            // Activity already gone: drop the reply silently.
        }
    }

    /**
     * Blocking HTTP request body for museFetchAsync. ONLY runs on the bounded
     * background executor (MuseAccountPool.submitNetworkTask) — never on the
     * JavaBridge thread. Cookie-authenticated request to muse.ai with
     * HttpURLConnection + WebView CookieManager.
     * optionsJson: { method, headers, body, timeoutMs }
     * returns JSON: { ok, status, body, error? }
     */
    private fun museFetchBlocking(url: String, optionsJson: String): String {
        return try {
            val uri = Uri.parse(url)
            val host = (uri.host ?: "").lowercase()
            if (uri.scheme != "https" || (host != "muse.ai" && !host.endsWith(".muse.ai"))) {
                return JSONObject()
                    .put("ok", false).put("status", 0).put("body", "")
                    .put("error", "museFetch 只允许请求 https://muse.ai").toString()
            }
            val parsed = if (optionsJson.isBlank()) JSONObject() else JSONObject(optionsJson)
            val method = parsed.optString("method", "GET").uppercase()
            val timeout = parsed.optInt("timeoutMs", 60000).coerceIn(5000, 180000)
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.requestMethod = method
            conn.connectTimeout = minOf(timeout, 20000)
            conn.readTimeout = timeout
            conn.instanceFollowRedirects = true
            conn.doInput = true
            val headers = parsed.optJSONObject("headers")
            headers?.let { h ->
                h.keys().forEach { key -> conn.setRequestProperty(key, h.optString(key)) }
            }
            if (headers == null || !headers.has("User-Agent")) {
                conn.setRequestProperty("User-Agent", cachedUserAgent)
            }
            if (headers == null || !headers.has("Origin")) conn.setRequestProperty("Origin", "https://muse.ai")
            if (headers == null || !headers.has("Referer")) conn.setRequestProperty("Referer", "https://muse.ai/")
            CookieManager.getInstance().getCookie(url)?.takeIf { it.isNotBlank() }?.let {
                conn.setRequestProperty("Cookie", it)
            }
            // A pasted Bearer token (「粘贴凭证」) is attached in addition
            // to the CookieManager cookies unless the caller already
            // supplied an Authorization header.
            val bearerToken = try {
                getSharedPreferences(PREFS, MODE_PRIVATE)
                    .getString(MuseCredentials.PREF_MUSE_BEARER_TOKEN, "")
                    ?.trim().orEmpty()
            } catch (_: Exception) { "" }
            if (bearerToken.isNotEmpty() && (headers == null || !headers.has("Authorization"))) {
                conn.setRequestProperty("Authorization", "Bearer $bearerToken")
            }
            val bodyValue = if (parsed.isNull("body")) null else parsed.optString("body", "")
            if (method != "GET" && method != "HEAD" && bodyValue != null) {
                val bytes = bodyValue.toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() } ?: ""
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

    /** Android 13+ notification permission: asked once, only when keep-alive starts. */
    private fun requestPostNotificationsOnce() {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            ) return
            val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
            if (prefs.getBoolean(PREF_POST_NOTIF_ASKED, false)) return
            prefs.edit().putBoolean(PREF_POST_NOTIF_ASKED, true).apply()
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_POST_NOTIFICATIONS)
        } catch (_: Throwable) {
            // Never let a notification-permission quirk break keep-alive.
        }
    }

    private fun isIgnoringBatteryOpt(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        return runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            pm.isIgnoringBatteryOptimizations(packageName)
        }.getOrDefault(false)
    }

    override fun onResume() {
        super.onResume()
        // v0.11.0: whatever happened while backgrounded, JS timers stay live.
        runCatching { webView.resumeTimers() }
        // v0.14.14: tell JS the app returned to foreground so it can run the
        // one-shot direct WebSocket reconnect / status re-check / stalled-task
        // reaper (visibilitychange alone is unreliable in some WebViews).
        runCatching {
            webView.post {
                runCatching {
                    webView.evaluateJavascript(
                        "window.__museNativeResume && window.__museNativeResume()",
                        null,
                    )
                }
            }
        }
        val pending = pendingInstall
        if (pending != null && pending.exists() && packageManager.canRequestPackageInstalls()) {
            pendingInstall = null
            launchInstaller(pending)
        }
    }

    override fun onPause() {
        super.onPause()
        // v0.11.0: NEVER pauseTimers()/pause JS while keep-alive is active — the
        // foreground service only helps if the page's generation loops keep
        // running while the user is in another app.
        if (keepAliveActive) {
            runCatching { webView.resumeTimers() }
        }
    }

    override fun onStop() {
        super.onStop()
        if (keepAliveActive) {
            runCatching { webView.resumeTimers() }
        }
    }

    /**
     * v0.13.0: Save a UTF-8 text file (JSON backup) to the public Downloads folder
     * via MediaStore on Android 10+, or app-external Downloads on older. Moved here
     * from the removed native host helper so WebView backup export still works.
     */
    private fun saveTextFileToDownloads(fileName: String, content: String, mimeType: String) {
        val safeName = fileName.replace(Regex("[\\\\/:*?\"<>|]"), "_").take(120)
            .ifBlank { "muse-canvas-backup.json" }
        val bytes = content.toByteArray(Charsets.UTF_8)
        val path: String = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
                put(MediaStore.MediaColumns.MIME_TYPE, mimeType.ifBlank { "application/json" })
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            }
            val resolver = contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("无法在下载目录创建文件")
            resolver.openOutputStream(uri)?.use { out -> out.write(bytes) }
                ?: throw IllegalStateException("无法写入下载目录")
            "下载/$safeName"
        } else {
            val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                ?: File(filesDir, "downloads")
            dir.mkdirs()
            val out = File(dir, safeName)
            out.writeBytes(bytes)
            out.absolutePath
        }
        runOnUiThread { toast("已导出备份：$path") }
    }

    /**
     * v0.14.12 客户端下载: resolve the release URL + saved file name for the
     * requested client kind (never displayed in the Web UI).
     */
    private fun clientDownloadTarget(kind: String): Pair<String, String> =
        if (kind == "windows") {
            "https://github.com/shuting52/muse-canvas-windows/releases/latest/download/MuseCanvasWindows.exe" to
                "MuseCanvasWindows.exe"
        } else {
            "https://github.com/shuting52/muse-canvas-source/releases/latest/download/muse-canvas.apk" to
                "muse-canvas-v${BuildConfig.VERSION_NAME}.apk"
        }

    private fun dispatchClientDownloadProgress(
        kind: String,
        progress: Int,
        status: String,
        message: String = "",
        savedPath: String = "",
    ) {
        val payload = JSONObject()
            .put("kind", kind)
            .put("progress", progress)
            .put("status", status)
            .put("message", message)
            .apply { if (savedPath.isNotEmpty()) put("savedPath", savedPath) }
        val jsArg = JSONObject.quote(payload.toString())
        runOnUiThread {
            try {
                webView.evaluateJavascript(
                    "window.__museClientDownloadProgress && window.__museClientDownloadProgress($jsArg)",
                    null,
                )
            } catch (_: Exception) {
                /* page may be gone */
            }
            when (status) {
                "done" -> toast(message.ifBlank { "已保存到系统「下载」文件夹" })
                "error" -> toast("下载失败：${message.ifBlank { "未知错误" }}")
            }
        }
    }

    private fun startClientPackageDownload(kind: String): String {
        val normKind = if (kind == "windows") "windows" else "android"
        val (url, fileName) = clientDownloadTarget(normKind)
        val dm = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
        if (dm != null) {
            try {
                val mime = if (normKind == "windows") {
                    "application/octet-stream"
                } else {
                    "application/vnd.android.package-archive"
                }
                val req = DownloadManager.Request(Uri.parse(url))
                    .setTitle(fileName)
                    .setDescription("Muse无限画布 客户端下载")
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                    .setMimeType(mime)
                val id = dm.enqueue(req)
                dispatchClientDownloadProgress(normKind, -1, "downloading", "已加入系统下载")
                thread {
                    var lastPct = -1
                    while (true) {
                        try {
                            Thread.sleep(500)
                        } catch (_: InterruptedException) {
                            break
                        }
                        val cursor = try {
                            dm.query(DownloadManager.Query().setFilterById(id))
                        } catch (_: Exception) {
                            null
                        } ?: break
                        try {
                            if (!cursor.moveToFirst()) break
                            val status = cursor.getInt(
                                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS),
                            )
                            val done = cursor.getLong(
                                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR),
                            )
                            val total = cursor.getLong(
                                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES),
                            )
                            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                                dispatchClientDownloadProgress(
                                    normKind,
                                    100,
                                    "done",
                                    "已保存到系统「下载」文件夹：下载/$fileName",
                                    "下载/$fileName",
                                )
                                break
                            }
                            if (status == DownloadManager.STATUS_FAILED) {
                                val reason = cursor.getInt(
                                    cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON),
                                )
                                dispatchClientDownloadProgress(
                                    normKind,
                                    0,
                                    "error",
                                    "系统下载失败（code $reason）",
                                )
                                break
                            }
                            val pct = if (total > 0) {
                                ((done * 100) / total).toInt().coerceIn(0, 99)
                            } else {
                                -1
                            }
                            if (pct != lastPct) {
                                lastPct = pct
                                dispatchClientDownloadProgress(normKind, pct, "downloading", "正在下载…")
                            }
                        } finally {
                            cursor.close()
                        }
                    }
                }
                return JSONObject()
                    .put("ok", true)
                    .put("kind", normKind)
                    .put("fileName", fileName)
                    .toString()
            } catch (_: Exception) {
                // fall through to the in-app stream fallback
            }
        }
        thread { streamClientPackageToDownloads(normKind, url, fileName) }
        return JSONObject()
            .put("ok", true)
            .put("kind", normKind)
            .put("fileName", fileName)
            .toString()
    }

    /** Fallback: background HTTP stream to public Downloads with progress callbacks. */
    private fun streamClientPackageToDownloads(kind: String, url: String, fileName: String) {
        var uri: Uri? = null
        try {
            val conn = URL(url).openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = true
                conn.connectTimeout = 20000
                conn.readTimeout = 60000
                val code = conn.responseCode
                if (code !in 200..299) throw Exception("下载服务器返回 $code")
                val total = conn.contentLengthLong
                val mime = if (kind == "windows") {
                    "application/octet-stream"
                } else {
                    "application/vnd.android.package-archive"
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                        put(MediaStore.MediaColumns.MIME_TYPE, mime)
                        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: throw IllegalStateException("无法在下载目录创建文件")
                    contentResolver.openOutputStream(uri)?.use { out ->
                        copyStreamWithProgress(conn.inputStream, out, total, kind)
                    } ?: throw IllegalStateException("无法写入下载目录")
                } else {
                    val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                        ?: File(filesDir, "downloads")
                    dir.mkdirs()
                    val f = File(dir, fileName)
                    FileOutputStream(f).use { out ->
                        copyStreamWithProgress(conn.inputStream, out, total, kind)
                    }
                }
                dispatchClientDownloadProgress(
                    kind,
                    100,
                    "done",
                    "已保存到系统「下载」文件夹：下载/$fileName",
                    "下载/$fileName",
                )
            } finally {
                conn.disconnect()
            }
        } catch (e: Exception) {
            try {
                uri?.let { contentResolver.delete(it, null, null) }
            } catch (_: Exception) {
                /* ignore cleanup errors */
            }
            dispatchClientDownloadProgress(kind, 0, "error", e.message ?: "下载失败")
        }
    }

    private fun copyStreamWithProgress(
        input: java.io.InputStream,
        out: java.io.OutputStream,
        total: Long,
        kind: String,
    ) {
        val buf = ByteArray(64 * 1024)
        var done = 0L
        var lastPct = -1
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            done += n
            val pct = if (total > 0) ((done * 100) / total).toInt().coerceIn(0, 99) else -1
            if (pct != lastPct) {
                lastPct = pct
                dispatchClientDownloadProgress(kind, pct, "downloading", "正在下载…")
            }
        }
        out.flush()
    }

    /**
     * v0.14.7: Android hardware / gesture back bridge.
     * One OnBackPressedCallback registered on the dispatcher (never calls
     * finish() directly). Every press asks the Web SPA first:
     *   • "handled" → JS already closed the top-most modal / drawer / menu /
     *     panel, returned from the canvas to 首页, or switched a non-Home tab
     *     back to 首页.
     *   • "root"    → user is on 首页 with nothing open: first press shows
     *     「再按一次返回桌面」, a second press within 2 seconds backgrounds the app.
     * webView.canGoBack() is only a fallback when the JS bridge is unavailable.
     */
    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                handleHardwareBack()
            }
        })
    }

    private var lastRootBackAt: Long = 0L
    private var rootBackToast: Toast? = null

    private fun handleHardwareBack() {
        val probe = "window.__museHandleBack && window.__museHandleBack()"
        try {
            webView.evaluateJavascript(probe) { raw ->
                val result = (raw ?: "").trim().trim('"')
                when (result) {
                    "handled" -> { /* JS closed one layer / navigated a level back */ }
                    "root" -> onRootBack()
                    else -> {
                        // Page still loading / old bundle without the bridge:
                        // never surprise-exit on the first press.
                        if (webView.canGoBack()) webView.goBack() else onRootBack()
                    }
                }
            }
        } catch (_: Throwable) {
            onRootBack()
        }
    }

    private fun onRootBack() {
        val now = SystemClock.elapsedRealtime()
        if (lastRootBackAt > 0L && now - lastRootBackAt in 0..2000L) {
            lastRootBackAt = 0L
            rootBackToast?.cancel()
            rootBackToast = null
            if (!moveTaskToBack(true)) finish()
        } else {
            lastRootBackAt = now
            rootBackToast?.cancel()
            rootBackToast = Toast.makeText(this, "再按一次返回桌面", Toast.LENGTH_SHORT)
            rootBackToast?.show()
        }
    }

    override fun onDestroy() {
        try {
            nativeWs?.shutdown()
        } catch (_: Exception) {
            /* ignore */
        }
        nativeWs = null
        // v0.11.0: no page left to keep alive once the activity is finishing.
        if (isFinishing && keepAliveActive) {
            keepAliveActive = false
            runCatching { KeepAliveService.stop(this) }
        }
        super.onDestroy()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_MUSE_POOL_LOGIN) {
            // v0.13.6: a relogin result carries the target account id either in the
            // returned intent or in the pending field set when the sheet opened.
            val reloginId = (data?.getStringExtra("reloginAccountId") ?: pendingReloginAccountId).orEmpty()
            pendingReloginAccountId = ""
            pendingReloginExpectedEmail = ""
            val isRelogin = reloginId.isNotBlank()
            if (resultCode == RESULT_OK) {
                // v0.14.3: for relogin keep the native backup until the page
                // verifies the returned email matches the target account
                // (consumeMusePoolBackup / restoreMusePoolBackup).
                if (!isRelogin) MuseAccountPool.consumeBackup(this)
                data?.getStringExtra("spaceSlug")?.let { slug ->
                    if (MuseSpace.normalize(slug).isNotEmpty()) MuseSpace.setSlug(this, slug)
                }
                toast(if (isRelogin) "已重新登录，正在原位更新该账号…" else "新账号已登录，正在加入账号池…")
                val resultJson = JSONObject().apply {
                    put("ok", true)
                    put("spaceAccess", data?.getBooleanExtra("spaceAccess", false) ?: false)
                    data?.getStringExtra("profile")?.let { p ->
                        runCatching { put("profile", JSONObject(p)) }
                    }
                    data?.getStringExtra("spaceSlug")?.let { put("spaceSlug", it) }
                    if (isRelogin) put("reloginAccountId", reloginId)
                }.toString()
                // v0.14.7: hand the live-captured Next-Action hash / email to the SPA.
                deliverAuthNetCapture(data)
                webView.post {
                    webView.evaluateJavascript(
                        if (isRelogin) {
                            "window.__museAccountReloginDone && window.__museAccountReloginDone(${JSONObject.quote(resultJson)})"
                        } else {
                            "window.__museAccountLoginDone && window.__museAccountLoginDone(${JSONObject.quote(resultJson)})"
                        },
                        null,
                    )
                }
            } else {
                val restored = MuseAccountPool.restoreBackup(this)
                toast(
                    if (isRelogin) {
                        if (restored) "已取消重新登录，保持原账号" else "已取消重新登录"
                    } else {
                        if (restored) "已取消登录，保持原账号" else "已取消登录"
                    },
                )
                webView.post {
                    webView.evaluateJavascript(
                        if (isRelogin) {
                            "window.__museAccountReloginCancelled && window.__museAccountReloginCancelled(${JSONObject.quote(reloginId)})"
                        } else {
                            "window.__musePoolFreshLoginCancelled && window.__musePoolFreshLoginCancelled()"
                        },
                        null,
                    )
                }
            }
        }
        if (requestCode == REQ_MUSE_LOGIN) {
            // MuseAuthActivity saved the session profile; let the page know
            // the auth state changed so it re-probes and refreshes the UI.
            if (resultCode == RESULT_OK) {
                data?.getStringExtra("spaceSlug")?.let { slug ->
                    if (MuseSpace.normalize(slug).isNotEmpty()) MuseSpace.setSlug(this, slug)
                }
                deliverAuthNetCapture(data)
                toast("Muse.ai 已登录")
            }
            webView.post {
                webView.evaluateJavascript(
                    "window.__museAuthChanged && window.__museAuthChanged()", null
                )
            }
        }
        if (requestCode == REQ_FILE) {
            val cb = fileCallback ?: return
            fileCallback = null
            if (resultCode != RESULT_OK || data == null) {
                cb.onReceiveValue(null)
                return
            }
            val uris = mutableListOf<Uri>()
            data.data?.let { uris.add(it) }
            data.clipData?.let { clip ->
                for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
            }
            cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
        }
    }

    // ---------- Muse.ai auth state (shared with the login sheet) ----------
    private fun looksLikeAuthCookieName(name: String): Boolean {
        val n = name.lowercase()
        return n == "c_user" || n == "xs" || n == "uid" || n == "user_id" ||
            n.contains("session") || n.contains("token") || n.contains("auth") ||
            n == "hatch_session" || n.startsWith("__host-") || n.startsWith("__secure-")
    }

    private fun museAuthStatusJson(): String {
        return try {
            val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
            val cookie = try { CookieManager.getInstance().getCookie("https://muse.ai") ?: "" } catch (_: Exception) { "" }
            val bearer = try {
                prefs.getString(MuseCredentials.PREF_MUSE_BEARER_TOKEN, "")?.trim().orEmpty()
            } catch (_: Exception) { "" }
            val hasCredential = cookie.isNotEmpty() || bearer.isNotEmpty()
            val names = cookie.split(";").map { it.trim().substringBefore("=") }.filter { it.isNotEmpty() }
            val authCookieHint = names.any { looksLikeAuthCookieName(it) } || bearer.isNotEmpty()
            val savedLoggedIn = prefs.getBoolean(PREF_MUSE_LOGGED_IN, false)
            val savedSpace = prefs.getBoolean(PREF_MUSE_SPACE_ACCESS, false)
            val profile = try { JSONObject(prefs.getString(PREF_MUSE_PROFILE, "{}") ?: "{}") } catch (_: Exception) { JSONObject() }
            // STRICT: PREF_MUSE_LOGGED_IN is only written after a verified
            // Muse identity (HTTP 2xx space action or a real user object from
            // /api/me). Anonymous visitor cookies must NEVER count as "logged
            // in" — the old cookie-name heuristic caused the false "已登录
            // Muse.ai · 暂无空间权限" state before anyone signed in.
            val loggedIn = savedLoggedIn && hasCredential
            JSONObject()
                .put("loggedIn", loggedIn)
                .put("hasSessionCookies", hasCredential)
                .put("authCookie", authCookieHint && loggedIn)
                .put("spaceAccess", savedSpace && loggedIn)
                .put("spaceSlug", MuseSpace.getSlug(this))
                .put("profile", profile)
                .put("updatedAt", prefs.getLong(PREF_MUSE_CHECKED_AT, 0L))
                .toString()
        } catch (e: Exception) {
            "{\"loggedIn\":false,\"hasSessionCookies\":false,\"authCookie\":false,\"spaceAccess\":false,\"profile\":{}}"
        }
    }

    // ---------- 应用内更新（沿用 v0.4.0，统一签名直接替换） ----------
    private var checkingUpdate = false
    private var downloading = false
    @Volatile private var downloadCancelled = false
    private var pendingInstall: File? = null
    // v0.13.6: pool account id waiting for the 「重新登录」 login-sheet result.
    private var pendingReloginAccountId: String = ""
    private var pendingReloginExpectedEmail: String = ""
    private var reloginExpectedEmail: String = ""
    private var reloginHintAccountId: String = ""

    private fun currentVersionCode(): Long = BuildConfig.VERSION_CODE.toLong()

    private fun currentVersionName(): String = BuildConfig.VERSION_NAME

    private fun updateUrls(): List<String> {
        val custom = getSharedPreferences(PREFS, MODE_PRIVATE)
            .getString(PREF_UPDATE_URL, null)?.trim().orEmpty()
        val urls = mutableListOf<String>()
        if (custom.startsWith("http://") || custom.startsWith("https://")) urls.add(custom)
        urls.add(BuildConfig.UPDATE_URL)
        urls.add(SOURCE_UPDATE_URL)
        return urls.distinct()
    }

    private fun fetchUpdateManifest(url: String): JSONObject {
        // Cache-bust the manifest so Android WebView/HttpURLConnection and
        // GitHub's CDN never hand back a stale version.json after a release.
        val sep = if (url.contains("?")) "&" else "?"
        val bustedUrl = "$url${sep}t=${System.currentTimeMillis()}"
        val conn = URL(bustedUrl).openConnection() as HttpURLConnection
        conn.instanceFollowRedirects = true
        conn.useCaches = false
        conn.connectTimeout = 15000
        conn.readTimeout = 15000
        conn.setRequestProperty("Accept", "application/json")
        conn.setRequestProperty("Cache-Control", "no-cache")
        conn.setRequestProperty("Pragma", "no-cache")
        conn.setRequestProperty("User-Agent", "MuseCanvas/${BuildConfig.VERSION_NAME}")
        val code = conn.responseCode
        val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() }
            ?: ""
        conn.disconnect()
        if (code !in 200..299) throw Exception("更新服务器返回 $code")
        return JSONObject(text)
    }

    private fun checkUpdate(manual: Boolean) {
        if (checkingUpdate || downloading) return
        checkingUpdate = true
        if (manual) toast("正在检查更新…")
        thread {
            var json: JSONObject? = null
            var err: String? = null
            for (url in updateUrls()) {
                try {
                    json = fetchUpdateManifest(url)
                    break
                } catch (e: Exception) {
                    err = e.message ?: e.javaClass.simpleName
                }
            }
            runOnUiThread {
                checkingUpdate = false
                if (isFinishing || isDestroyed) return@runOnUiThread
                val j = json
                when {
                    j == null -> if (manual) toast("检查更新失败：${err ?: "网络异常"}")
                    j.optLong("versionCode") > currentVersionCode() -> showUpdateDialog(j)
                    else -> if (manual) toast("已是最新版本 v${currentVersionName()}")
                }
            }
        }
    }

    private fun showUpdateDialog(j: JSONObject) {
        val name = j.optString("versionName", "?")
        // Accept both `releaseNotes` (new manifest key) and `changelog` (v0.4–v0.6).
        val changelog = j.optString("releaseNotes", "").ifBlank { j.optString("changelog", "") }.trim()
        val sizeMb = j.optLong("size") / 1024.0 / 1024.0
        // v0.14.7: pass the raw structured notes (【更新】/【修复】/【优化】 lines);
        // GlassDialogs renders them as animated colored tag pills and appends
        // the install hint itself.
        GlassDialogs.showUpdateDialog(
            context = this,
            versionName = name,
            currentVersion = currentVersionName(),
            sizeMb = sizeMb,
            notes = changelog,
            onUpdate = { downloadUpdate(j) },
            onLater = {},
        )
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

        val controller = GlassDialogs.showDownloadDialog(
            context = this,
            versionName = name,
            onCancel = { downloadCancelled = true },
        )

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
                                controller.updateProgress(d, total)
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
                    controller.setFinishing("下载完成，正在安装…")
                }
                file = out
            } catch (e: Exception) {
                err = e.message ?: e.javaClass.simpleName
            }
            runOnUiThread {
                downloading = false
                controller.dismiss()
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
            GlassDialogs.showInstallPermissionDialog(
                context = this,
                message = "新版已下载好。点「去开启」后，在系统设置里允许「Muse无限画布」" +
                    "安装未知应用，返回本应用会自动继续安装。",
                onGo = {
                    startActivity(
                        Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:$packageName")
                        )
                    )
                },
                onCancel = { pendingInstall = null },
            )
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
