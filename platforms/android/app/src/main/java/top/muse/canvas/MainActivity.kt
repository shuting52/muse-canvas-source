// Muse无限画布 · 安卓版（v0.5.5 全屏直进原空间）
//
// 打开即全屏原画布空间：无顶部按钮、无底部 Tab、无原生备用壳子，
// WebView 直达空间深链，登录一次保持登录；进不去时遮罩露出页面
// 并出现「重试进画布」小按钮手动重试/手动点空间入口。
// 应用内更新与统一签名（v1+v2+v3）沿用 v0.4.0 的实现。
package top.muse.canvas

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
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
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.json.JSONObject

class MainActivity : Activity() {

    companion object {
        private const val UPDATE_URL =
            "https://github.com/shuting52/muse-canvas-android/releases/latest/download/version.json"
        private const val REQ_FILE = 2003
        private const val SPACE_NAME = "Muse无限画布"
        private const val MUSE_HOME = "https://muse.ai"
        private const val SPACE_DEEP_LINK = "https://muse.ai/s/libtvshi-wu-xian-hua-bu"
    }

    private val cBg = Color.parseColor("#05070D")
    private val cDim = Color.parseColor("#9AA7BD")
    private val cAccent = Color.parseColor("#22D3EE")

    private lateinit var webView: WebView
    private lateinit var mask: FrameLayout
    private lateinit var maskLog: TextView
    private lateinit var retryChip: Button
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private var autoRunning = false
    private var autoDone = false
    private var autoDeadline = 0L
    private var autoStartedAt = 0L
    private var homeFallbackTried = false
    private val logLines = mutableListOf<String>()

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = FrameLayout(this).apply { setBackgroundColor(cBg) }

        webView = WebView(this)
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
            userAgentString = "Mozilla/5.0 (Linux; Android 14; Pixel 8) " +
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
        webView.webViewClient = object : WebViewClient() {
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
                        webView.loadUrl(request.url.toString())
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
        root.addView(webView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // 进入遮罩：只在自动进入期间盖住页面，进画布/登录/超时即消失
        mask = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0B0E14"))
            isClickable = true
        }
        val maskBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(28), dp(28), dp(28), dp(28))
        }
        maskBox.addView(ProgressBar(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
        })
        maskBox.addView(TextView(this).apply {
            text = "正在进入画布…"
            textSize = 24f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, dp(18), 0, dp(8))
        })
        maskBox.addView(TextView(this).apply {
            text = "正在打开原空间「$SPACE_NAME」，不用自己找。登录页会露出让你登录，只登录一次。"
            textSize = 14f
            setTextColor(cDim)
            gravity = Gravity.CENTER
        })
        maskLog = TextView(this).apply {
            textSize = 12f
            setTextColor(cDim)
            gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, 0)
        }
        maskBox.addView(maskLog)
        mask.addView(maskBox, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER))
        root.addView(mask, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // 卡住/超时才出现的小按钮，平时不存在（无壳子）
        retryChip = Button(this).apply {
            text = "重试进画布"
            textSize = 14f
            setTextColor(Color.BLACK)
            background = GradientDrawable().apply {
                setColor(cAccent)
                cornerRadius = dp(22).toFloat()
            }
            visibility = View.GONE
            setOnClickListener { startEnter(reset = true, reload = true) }
        }
        root.addView(retryChip, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM or Gravity.END).apply {
            setMargins(dp(16), dp(16), dp(16), dp(28))
        })

        setContentView(root)
        webView.loadUrl(SPACE_DEEP_LINK)
        startEnter(reset = true, reload = false)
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

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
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

    // ---------- 自动进入原空间 ----------
    private fun setMask(on: Boolean, log: String? = null) {
        mask.visibility = if (on) View.VISIBLE else View.GONE
        if (log != null && logLines.lastOrNull() != log) {
            logLines.add(log)
            while (logLines.size > 5) logLines.removeAt(0)
            maskLog.text = logLines.joinToString("\n")
        }
    }

    private fun showStuck(hint: String) {
        autoRunning = false
        setMask(false)
        retryChip.visibility = View.VISIBLE
        toast(hint)
    }

    private fun startEnter(reset: Boolean, reload: Boolean) {
        if (reset) {
            autoDone = false
            homeFallbackTried = false
            logLines.clear()
            maskLog.text = ""
            retryChip.visibility = View.GONE
            try { webView.evaluateJavascript("window.__mc2=null;true", null) } catch (_: Exception) {}
            if (reload) webView.loadUrl(SPACE_DEEP_LINK)
        }
        autoRunning = true
        autoStartedAt = System.currentTimeMillis()
        autoDeadline = autoStartedAt + 50_000
        setMask(true, "开始自动进入原空间…")
        enterTick()
    }

    private fun scheduleTick(delayMs: Long) {
        webView.postDelayed({ enterTick() }, delayMs)
    }

    private fun enterTick() {
        if (!autoRunning || autoDone) return
        if (System.currentTimeMillis() > autoDeadline) {
            showStuck("自动进入超时：页面已露出，可手动点空间入口再点「$SPACE_NAME」，或点右下「重试进画布」")
            return
        }
        webView.evaluateJavascript(SPACE_PROBE_JS) { raw ->
            if (!autoRunning || autoDone) return@evaluateJavascript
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
            val elapsed = System.currentTimeMillis() - autoStartedAt
            when {
                state == "in-canvas" -> {
                    autoDone = true
                    autoRunning = false
                    setMask(false)
                    retryChip.visibility = View.GONE
                }
                state == "login" -> {
                    // 登录页露出；登录耗时不计入超时，登录后继续自动进入
                    autoDeadline = System.currentTimeMillis() + 50_000
                    setMask(false)
                    scheduleTick(1600)
                }
                state == "stuck" -> showStuck(step.ifEmpty { "自动进入已停下，请手动点空间入口" })
                !homeFallbackTried && elapsed > 18_000 && state == "waiting" -> {
                    // 深链长时间没进画布（空白/加载卡住/停在聊天页）：回主页走空间入口
                    homeFallbackTried = true
                    autoStartedAt = System.currentTimeMillis()
                    autoDeadline = autoStartedAt + 50_000
                    try { webView.evaluateJavascript("window.__mc2=null;true", null) } catch (_: Exception) {}
                    setMask(true, "深链没直达，改走主页空间入口…")
                    webView.loadUrl(MUSE_HOME)
                    scheduleTick(2200)
                }
                else -> {
                    setMask(true, step.ifEmpty { "正在打开原空间…" })
                    scheduleTick(1400)
                }
            }
        }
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

// 原画布自动进入探测：只点空间入口与空间名「Muse无限画布」，找不到停下露出页面。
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
    var strong=['三端下载','新建画布','我的画布','一键整理','待发布中心','短剧工作室','生成配置','添加下游节点','精选技能'];
    for(var si=0;si<strong.length;si++)if(txt.indexOf(strong[si])>=0)
      return JSON.stringify({state:'in-canvas',step:'已进入原空间',loggedIn:true,url:url});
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
        return JSON.stringify({state:'clicked-space',step:'找到「Muse无限画布」已点击，等待进入…',loggedIn:true,url:url});
      }
    }else return JSON.stringify({state:'waiting',step:'已点空间，等待画布打开…',loggedIn:true,url:url});
    // 登录态判断（放宽：任意可见按钮/链接够多、有输入框、或正文有内容）
    var all=document.querySelectorAll('a,button,[role="button"],[role="link"],[tabindex]');
    var navLike=0,bottom=[],rail=[],visibleCount=0;
    for(var i=0;i<all.length;i++){var el=all[i];if(!visible(el))continue;
      visibleCount++;
      var r=el.getBoundingClientRect();
      if(r.width<20||r.width>110||r.height<20||r.height>100)continue;
      var lab=((el.getAttribute&&((el.getAttribute('aria-label')||'')+' '+(el.getAttribute('title')||'')))||'').trim();
      var item={el:el,x:r.left+r.width/2,y:r.top+r.height/2,lab:lab,w:r.width,h:r.height};
      if(r.top>innerHeight*0.80){bottom.push(item);navLike++;}
      else if(r.left<110){rail.push(item);navLike++;}
    }
    var hasInput=!!document.querySelector('textarea,[contenteditable="true"]');
    var loggedIn=navLike>=3||hasInput||visibleCount>=6||txt.trim().length>120;
    if(!loggedIn)return JSON.stringify({state:'waiting',step:'页面加载中…',loggedIn:false,url:url});
    if(st.entryClicks>=3){
      if(now-st.entryAt<4000)return JSON.stringify({state:'waiting',step:'已点空间入口，等待空间面板出现…',loggedIn:true,url:url});
      st.stuck='点了空间入口3次没找到「Muse无限画布」，已停下不乱点，请手动点空间入口';
      return JSON.stringify({state:'stuck',step:st.stuck,loggedIn:true,url:url});
    }
    function dedupSort(arr,key){arr.sort(function(a,b){return a[key]-b[key];});
      var out=[];for(var d=0;d<arr.length;d++){if(!out.length||Math.abs(arr[d][key]-out[out.length-1][key])>18)out.push(arr[d]);}return out;}
    var cand=null,how='';
    var pool=bottom.concat(rail);
    for(var k=0;k<pool.length;k++){
      if(/空间|spaces?/i.test(pool[k].lab)){cand=pool[k];how='空间入口';break;}
    }
    if(!cand){
      var b=dedupSort(bottom.slice(),'x');
      for(var m=0;m<b.length;m++){
        var svg=b[m].el.querySelector&&b[m].el.querySelector('svg');
        var rects=svg?svg.querySelectorAll('rect').length:0;
        if(rects>=4){cand=b[m];how='底部四宫格空间入口';break;}
      }
      if(!cand&&b.length>=4){cand=b[b.length-2];how='底部空间入口';}
    }
    if(!cand){
      var rl=dedupSort(rail.slice(),'y');
      if(rl.length>=6&&rl[5].y>innerHeight*0.30&&rl[5].y<innerHeight*0.75){cand=rl[5];how='左侧栏空间入口';}
    }
    if(!cand){
      if(now-st.entryAt<4000&&st.entryClicks>0)
        return JSON.stringify({state:'waiting',step:'等待空间面板出现…',loggedIn:true,url:url});
      return JSON.stringify({state:'waiting',step:'等待空间入口出现…',loggedIn:true,url:url});
    }
    st.entryClicks++;st.entryAt=now;realClick(cand.el);
    return JSON.stringify({state:'clicked-entry',step:'点击'+how+'（第'+st.entryClicks+'次）',loggedIn:true,url:url});
  }catch(err){return JSON.stringify({state:'waiting',step:'探测异常，等待页面…',loggedIn:false,url:location.href});}
})()
"""
