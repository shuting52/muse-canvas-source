package top.muse.canvas

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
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
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

/**
 * Muse画布大王 安卓端 v0.2.0
 * 登录自己的 Muse 账号后，自动进入原画布空间「Muse画布大王」：
 * 与空间里一模一样的功能、原节点、真生成（用自己账号额度）。
 * 不再是本地画布壳子。
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var tip: TextView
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
    function clickable(el){var n=el;for(var k=0;k<8&&n;k++){var tag=(n.tagName||'').toLowerCase();
      var role=n.getAttribute&&n.getAttribute('role');
      if(tag==='a'||tag==='button'||role==='button'||role==='link'||role==='option'||role==='menuitem'||n.onclick)return n;
      n=n.parentElement;}return el;}
    var st=window.__mc=window.__mc||{spaceAt:0,entryAt:0};
    var now=Date.now();
    if(now-st.spaceAt>2500){
      var els=document.querySelectorAll('a,button,[role="button"],[role="link"],[role="option"],[role="menuitem"],li,div,span,p,h1,h2,h3');
      var best=null,bestScore=1e18;
      for(var j=0;j<els.length;j++){var e=els[j];var t=(e.innerText||e.textContent||'').trim();
        if(t.indexOf('Muse画布大王')<0||t.indexOf('公开版')>=0)continue;
        if(!visible(e))continue;
        var r=e.getBoundingClientRect();
        if(r.width<40||r.height<14)continue;
        var score=t.length+(r.width>innerWidth*0.95?200:0);
        if(score<bestScore){best=e;bestScore=score;}}
      if(best&&bestScore<800){st.spaceAt=now;var c=clickable(best);c.click&&c.click();return 'clicked-space';}
    } else return 'waiting-space';
    // 没找到空间名：只点 aria-label/title 明确写着空间/Spaces/Library 的入口
    if(now-st.entryAt>4000){
      var btns=document.querySelectorAll('a,button,[role="button"],[role="link"]');
      for(var b=0;b<btns.length;b++){var lab=((btns[b].getAttribute('aria-label')||'')+' '+(btns[b].getAttribute('title')||'')).trim();
        if(/^(空间|spaces?|library|我的空间)$/i.test(lab)&&visible(btns[b])){
          st.entryAt=now;btns[b].click&&btns[b].click();return 'clicked-entry';}}
    }
    return 'waiting';
  }catch(e){return 'error';}
})()
""".trimIndent()

    private val autoTick = object : Runnable {
        override fun run() {
            if (autoDone) return
            if (System.currentTimeMillis() > autoDeadline) {
                tip.text = "自动进入超时：请手动打开空间「Muse画布大王」，或点上方「自动进画布」重试"
                return
            }
            web.evaluateJavascript(probe) { raw ->
                val state = raw?.trim('"') ?: "waiting"
                when (state) {
                    "in-canvas" -> {
                        autoDone = true
                        tip.text = "已进入原画布空间：原功能、原节点、真生成"
                    }
                    "login" -> tip.text = "请登录你的 Muse 账号（只登录一次，保持登录），登录后自动进画布"
                    "clicked-space" -> tip.text = "找到空间「Muse画布大王」，正在进入…"
                    "clicked-entry" -> tip.text = "已打开空间入口，正在找「Muse画布大王」…"
                    else -> tip.text = "正在自动进入原画布空间…"
                }
            }
            handler.postDelayed(this, 1500)
        }
    }

    private fun startAuto() {
        autoDone = false
        autoDeadline = System.currentTimeMillis() + 90_000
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
        root.addView(bar)

        web = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
            )
            setBackgroundColor(Color.parseColor("#0b0e14"))
        }
        root.addView(web)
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
