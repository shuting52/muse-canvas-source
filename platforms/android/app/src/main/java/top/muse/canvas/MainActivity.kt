package top.muse.canvas

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread

/**
 * Muse画布大王 安卓端 v0.4.0
 * 登录自己的 Muse 账号后，自动进入原画布空间「Muse画布大王」：
 * 与空间里一模一样的功能、原节点、真生成（用自己账号额度）。
 * 不再是本地画布壳子。
 *
 * v0.4.0 起：应用内更新（启动自动检测新版本→弹窗更新内容→应用内
 * 下载进度条→下载完成直接安装替换，不跳浏览器）+ 统一固定签名
 * （v1+v2+v3 同一证书），以后新版本直接覆盖安装，不用卸载旧版。
 */
class MainActivity : Activity() {

    companion object {
        // In-app update manifest, always the newest release's version.json.
        const val UPDATE_URL =
            "https://github.com/shuting52/muse-canvas-android/releases/latest/download/version.json"
    }
    private lateinit var web: WebView
    private lateinit var tip: TextView
    private lateinit var mask: LinearLayout
    private lateinit var maskText: TextView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val handler = Handler(Looper.getMainLooper())
    private var autoDeadline = 0L
    private var autoDone = false

    // 自动进空间探测：只点明确标着空间名/空间入口的元素，绝不乱点
    private val probe = """
(function(){
  try{
    var txt=(document.body&&document.body.innerText)||'';
    var url=location.href;
    var strong=['返回主页','新建画布','一键整理','待发布中心','短剧工作室','淑婷画布'];
    for(var i=0;i<strong.length;i++) if(txt.indexOf(strong[i])>=0) return 'in-canvas';
    if(/login|signin|sign-in/i.test(url)||document.querySelector('input[type="password"]')) return 'login';
    function visible(el){if(!el)return false;var r=el.getBoundingClientRect();var cs=getComputedStyle(el);
      return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;}
    function realClick(el){
      var r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      var opts={bubbles:true,cancelable:true,view:window,clientX:x,clientY:y,button:0,buttons:1,pointerId:1,pointerType:'touch',isPrimary:true};
      try{el.dispatchEvent(new PointerEvent('pointerdown',opts));}catch(e){}
      try{el.dispatchEvent(new MouseEvent('mousedown',opts));}catch(e){}
      opts.buttons=0;
      try{el.dispatchEvent(new PointerEvent('pointerup',opts));}catch(e){}
      try{el.dispatchEvent(new MouseEvent('mouseup',opts));}catch(e){}
      try{el.dispatchEvent(new MouseEvent('click',opts));}catch(e){}
      if(el.click)try{el.click();}catch(e){}
    }
    function clickable(el){var n=el;for(var k=0;k<8&&n;k++){var tag=(n.tagName||'').toLowerCase();
      var role=n.getAttribute&&n.getAttribute('role');
      if(tag==='a'||tag==='button'||role==='button'||role==='link'||role==='option'||role==='menuitem'||role==='tab'||n.onclick)return n;
      n=n.parentElement;}return el;}
    var st=window.__mc=window.__mc||{spaceAt:0,entryAt:0,entryClicks:0};
    var now=Date.now();
    // 1) 空间面板已开：找空间名（短文本列表项，排除聊天消息长文本）
    if(now-st.spaceAt>2500){
      var els=document.querySelectorAll('a,button,[role="button"],[role="link"],[role="option"],[role="menuitem"],li,div,span,p,h1,h2,h3');
      var best=null,bestScore=1e18;
      for(var j=0;j<els.length;j++){var e=els[j];var t=(e.innerText||e.textContent||'').trim();
        if(t.indexOf('Muse画布大王')<0||t.indexOf('公开版')>=0||t.length>60)continue;
        if(!visible(e))continue;
        var r=e.getBoundingClientRect();
        if(r.width<40||r.height<14||r.height>140)continue;
        if(r.top>innerHeight-110)continue;
        var score=t.length+(r.width>innerWidth*0.95?200:0);
        if(score<bestScore){best=e;bestScore=score;}}
      if(best){st.spaceAt=now;realClick(clickable(best));return 'clicked-space';}
    } else return 'waiting-space';
    // 2) 点底部导航四宫格空间入口：底部栏图标按 x 排序第 5 个（真机截图确认位置）
    if(st.entryClicks>=4) return 'stuck';
    if(now-st.entryAt<4000) return 'waiting-entry';
    var cand=[],btns=document.querySelectorAll('a,button,[role="button"],[role="link"],[role="tab"],[tabindex]');
    for(var b=0;b<btns.length;b++){var br=btns[b].getBoundingClientRect();
      if(!visible(btns[b]))continue;
      if(br.top<innerHeight-130||br.bottom>innerHeight+4)continue;
      if(br.width<28||br.width>110||br.height<28||br.height>110)continue;
      cand.push({el:btns[b],x:br.left+br.width/2,
        lab:((btns[b].getAttribute('aria-label')||'')+' '+(btns[b].getAttribute('title')||'')).trim()});}
    cand.sort(function(a,b2){return a.x-b2.x;});
    var dedup=[];for(var d=0;d<cand.length;d++){if(!dedup.length||Math.abs(cand[d].x-dedup[dedup.length-1].x)>24)dedup.push(cand[d]);}
    var target=null;
    for(var q=0;q<dedup.length;q++){if(/空间|spaces?|library/i.test(dedup[q].lab)){target=dedup[q];break;}}
    if(!target&&dedup.length>=5)target=dedup[4];
    if(!target)return 'waiting-nav-'+dedup.length;
    st.entryClicks++;st.entryAt=now;realClick(target.el);
    return 'clicked-entry';
  }catch(e){return 'error';}
})()
""".trimIndent()

    private val autoTick = object : Runnable {
        override fun run() {
            if (autoDone) return
            if (System.currentTimeMillis() > autoDeadline) {
                mask.visibility = android.view.View.GONE
                tip.text = "自动进入超时：请手动点底部四宫格→「Muse画布大王」，或点上方「自动进画布」重试"
                return
            }
            web.evaluateJavascript(probe) { raw ->
                val state = raw?.trim('"') ?: "waiting"
                when (state) {
                    "in-canvas" -> {
                        autoDone = true
                        mask.visibility = android.view.View.GONE
                        tip.text = "已进入原画布空间：原功能、原节点、真生成"
                    }
                    "login" -> {
                        mask.visibility = android.view.View.GONE
                        tip.text = "请登录你的 Muse 账号（只登录一次，保持登录），登录后自动进画布"
                    }
                    "stuck" -> {
                        mask.visibility = android.view.View.GONE
                        tip.text = "自动进入没找到空间：请手动点底部四宫格→「Muse画布大王」，或点「自动进画布」重试"
                    }
                    "clicked-space" -> { maskText.text = "找到空间「Muse画布大王」，正在进入…"; tip.text = maskText.text }
                    "clicked-entry" -> { maskText.text = "已点底部四宫格空间入口，正在找「Muse画布大王」…"; tip.text = maskText.text }
                    else -> { maskText.text = "正在自动进入原画布空间…"; tip.text = maskText.text }
                }
            }
            handler.postDelayed(this, 1500)
        }
    }

    private fun startAuto() {
        autoDone = false
        autoDeadline = System.currentTimeMillis() + 60_000
        mask.visibility = android.view.View.VISIBLE
        handler.removeCallbacks(autoTick)
        web.evaluateJavascript("window.__mc=null;true", null)
        handler.post(autoTick)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0b0e14"))
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(16, 10, 16, 10)
            setBackgroundColor(Color.parseColor("#121826"))
        }
        tip = TextView(this).apply {
            text = "登录 Muse 后自动进原画布空间"
            setTextColor(Color.parseColor("#aeb9cf"))
            textSize = 13f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        fun barButton(label: String, action: () -> Unit) = Button(this).apply {
            text = label
            textSize = 13f
            setOnClickListener { action() }
        }
        bar.addView(tip)
        bar.addView(barButton("自动进画布") { startAuto() })
        bar.addView(barButton("刷新") { web.reload(); startAuto() })
        bar.addView(barButton("检查更新") { checkUpdate(manual = true) })
        root.addView(bar)

        web = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#0b0e14"))
        }
        // 遮罩盖住聊天页，直到进画布才揭开
        maskText = TextView(this).apply {
            text = "正在自动进入原画布空间…"
            setTextColor(Color.parseColor("#e8ecf4"))
            textSize = 18f
            gravity = Gravity.CENTER
        }
        mask = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(64, 64, 64, 64)
            setBackgroundColor(Color.parseColor("#0b0e14"))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            )
            addView(TextView(this@MainActivity).apply {
                text = "👑 Muse画布大王"
                setTextColor(Color.WHITE)
                textSize = 26f
                gravity = Gravity.CENTER
            })
            addView(ProgressBar(this@MainActivity).apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = 48; bottomMargin = 48; gravity = Gravity.CENTER_HORIZONTAL }
            })
            addView(maskText)
            addView(Button(this@MainActivity).apply {
                text = "手动操作（关遮罩）"
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = 64; gravity = Gravity.CENTER_HORIZONTAL }
                setOnClickListener {
                    autoDone = true
                    handler.removeCallbacks(autoTick)
                    mask.visibility = android.view.View.GONE
                    tip.text = "已关遮罩：手动点底部四宫格→「Muse画布大王」，或点「自动进画布」重试"
                }
            })
        }
        val frame = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
            )
            addView(web)
            addView(mask)
        }
        root.addView(frame)
        setContentView(root)

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(web, true)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = true
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                // Muse / 登录相关域名留在 App 内（保持登录态），其它外链走系统浏览器
                return if (Regex("^https://([^/]*\\.)?(muse\\.ai|meta\\.ai|facebook\\.com|google\\.com|googleapis\\.com)/").containsMatchIn(url)) {
                    false
                } else {
                    try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
                    true
                }
            }
            override fun onPageFinished(view: WebView, url: String) {
                cm.flush()
                if (!autoDone) startAuto()
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    startActivityForResult(params.createIntent(), 1001); true
                } catch (_: Exception) {
                    fileCallback = null; false
                }
            }
            override fun onPermissionRequest(request: PermissionRequest) {
                // 语音输入/摄像头：已授权则直接给网页
                val need = mutableListOf<String>()
                if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
                    checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
                    need.add(Manifest.permission.RECORD_AUDIO)
                if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
                    checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
                    need.add(Manifest.permission.CAMERA)
                if (need.isEmpty()) request.grant(request.resources)
                else {
                    requestPermissions(need.toTypedArray(), 1002)
                    request.grant(request.resources)
                }
            }
        }
        web.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            try {
                val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
                val req = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimeType)
                    setTitle(name)
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
                }
                (getSystemService(DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
                Toast.makeText(this, "开始下载：$name", Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
            }
        }

        if (savedInstanceState == null) {
            web.loadUrl("https://muse.ai")
        } else {
            web.restoreState(savedInstanceState)
        }

        // Auto-check for a newer release on launch (silent unless found).
        checkUpdate(manual = false)
    }

    override fun onResume() {
        super.onResume()
        // Back from the "install unknown apps" settings screen: continue
        // installing the already-downloaded update if permission granted.
        val pending = pendingInstall
        if (pending != null && pending.exists() &&
            packageManager.canRequestPackageInstalls()
        ) {
            pendingInstall = null
            launchInstaller(pending)
        }
    }

    // ---------- In-app update ----------

    private var checkingUpdate = false
    private var downloading = false
    @Volatile private var downloadCancelled = false
    private var pendingInstall: File? = null

    private fun toast(msg: String) =
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()

    private fun currentVersionCode(): Long =
        packageManager.getPackageInfo(packageName, 0).longVersionCode

    private fun currentVersionName(): String =
        packageManager.getPackageInfo(packageName, 0).versionName ?: "?"

    /**
     * Fetch version.json from the latest GitHub release. If its versionCode
     * is newer than ours, offer the update. Auto-check stays silent on
     * errors / no-update; manual check reports both.
     */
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

    /** Download the update APK in-app with a progress bar, verify, install. */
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

        fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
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
                    "新版已下载好。点「去开启」后，在系统设置里允许「Muse画布大王」" +
                        "安装未知应用，返回本应用会自动继续安装。"
                )
                .setPositiveButton("去开启") { _, _ ->
                    startActivity(
                        Intent(
                            android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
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

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 1001) {
            val result = if (resultCode == RESULT_OK) {
                val clip = data?.clipData
                when {
                    clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                    data?.data != null -> arrayOf(data.data!!)
                    else -> null
                }
            } else null
            fileCallback?.onReceiveValue(result)
            fileCallback = null
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }
}
