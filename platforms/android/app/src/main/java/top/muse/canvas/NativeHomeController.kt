// v0.12.0 — Native Jetpack Compose + Backdrop 2.0.1 Liquid Glass Home host.
// v0.12.1 — crash hardening: safe-mode fallback to the WebView home when the
//           native Compose layer fails to initialise or throws at runtime.
// v0.12.2 — hotfix: flip nativeVisibleNow before the first Compose frame so a
//           native-stage crash triggers safe mode; wire onBackdropFailure into
//           CrashGuard.recordNonFatal; contain composition failures.
//
// Owns the ComposeView overlay above the WebView, reacts to WebView snapshot
// pushes, dispatches Compose user actions back into the page and handles the
// purely native bits (keep-alive service toggle, battery whitelist, updates,
// backup file saving).
package top.muse.canvas

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import com.kyant.backdrop.onBackdropFailure
import org.json.JSONObject
import java.io.File

class NativeHomeController(
    private val activity: MainActivity,
    private val webView: WebView,
    parent: ViewGroup,
) {
    private val snapshotState = mutableStateOf<NativeHomeSnapshot?>(null)
    private var keepAliveState by mutableStateOf(false)
    private var batteryExemptState by mutableStateOf(false)
    private var tabIndexState by mutableIntStateOf(0)

    var isVisible: Boolean = false
        private set

    /** True once the native layer has failed and handed control back to WebView. */
    var failed: Boolean = false
        private set

    /** False after a fallback; MainActivity's hasNativeHome() exposes this to JS. */
    val isAvailable: Boolean
        get() = !failed

    private val composeView = ComposeView(activity).apply {
        visibility = View.GONE
        setContent {
            val snap = snapshotState.value
            if (snap != null) {
                // v0.12.2: mark the native stage BEFORE composing content — any
                // Compose / Backdrop crash must be attributed to the native layer
                // so CrashGuard enables WebView safe mode on the next launch.
                NativeHomeController.nativeVisibleNow = true
                runCatching {
                    NativeHomeApp(
                        snapshot = snap,
                        keepAliveOn = keepAliveState,
                        batteryExempt = batteryExemptState,
                        tabIndex = tabIndexState,
                        onTabSelected = { index ->
                            if (index in 0..2) tabIndexState = index
                        },
                        onUiAction = { action -> handleUiAction(action) },
                    )
                }.onFailure { t ->
                    // v0.12.2: a composition/attach failure degrades to the
                    // WebView home instead of killing the process.
                    runCatching { fallbackToWeb("compose", t) }
                }
            }
        }
    }

    private val reportedBackdropFailures = mutableSetOf<String>()

    init {
        // v0.12.2: glass-effect failures are caught inside com.kyant.backdrop and
        // reported here so CrashGuard can record the non-fatal degradation.
        runCatching {
            onBackdropFailure = { tag, throwable ->
                val key = "$tag:${throwable.javaClass.name}:${throwable.message ?: ""}"
                val firstTime = synchronized(reportedBackdropFailures) {
                    reportedBackdropFailures.add(key)
                }
                if (firstTime) {
                    CrashGuard.recordNonFatal(activity, "Backdrop/$tag", throwable)
                }
            }
        }
        parent.addView(
            composeView,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
    }

    /** Called on the UI thread whenever the WebView pushes a snapshot. */
    fun onSnapshot(json: String) {
        if (failed) return
        val parsed = runCatching { NativeHomeSnapshot.parse(json) }.getOrNull() ?: return
        val show = parsed.nativeHomeVisible
        runCatching {
            // v0.12.2: flip nativeVisibleNow BEFORE writing snapshotState so a
            // crash during the very first Compose frame/attach is attributed to
            // the native stage (CrashGuard safe mode) instead of "WebView 阶段".
            if (show) nativeVisibleNow = true
            snapshotState.value = parsed
            refreshNativeState()
            if (show != isVisible) {
                isVisible = show
                nativeVisibleNow = show
                composeView.visibility = if (show) View.VISIBLE else View.GONE
            }
        }.onFailure { t ->
            fallbackToWeb("onSnapshot", t)
        }
    }

    /** Hide the native layer and stay on the WebView UI (never crash again this run). */
    fun fallbackToWeb(tag: String, t: Throwable? = null) {
        if (failed) return
        failed = true
        isVisible = false
        nativeVisibleNow = false
        runCatching { composeView.visibility = View.GONE }
        runCatching { CrashGuard.recordNonFatal(activity, "NativeHome/$tag", t) }
        // Tell the page native home is off so it shows the WebView home instead.
        runCatching {
            dispatchToWeb(
                JSONObject()
                    .put("type", "nativeHomeFallback")
                    .put("reason", CrashGuard.sanitize(t?.javaClass?.name ?: tag).take(80))
            )
        }
    }

    fun refreshNativeState() {
        keepAliveState = activity.nativeKeepAliveActive()
        batteryExemptState = activity.nativeBatteryWhitelisted()
    }

    /** Returns true when the native layer consumed the Back press. */
    fun onBackPressed(): Boolean {
        if (!isVisible) return false
        if (tabIndexState != 0) {
            tabIndexState = 0
            return true
        }
        return false
    }

    private fun handleUiAction(action: JSONObject) {
        val type = action.optString("type", "")
        when (type) {
            "toggleKeepAlive" -> {
                val enabled = action.optBoolean("enabled", false)
                activity.nativeSetKeepAlive(enabled)
                keepAliveState = activity.nativeKeepAliveActive()
            }
            "requestBatteryWhitelist" -> {
                activity.nativeRequestBatteryWhitelist()
            }
            "checkUpdate" -> activity.nativeCheckUpdate()
            "refreshNativeState" -> refreshNativeState()
            else -> dispatchToWeb(action)
        }
    }

    /** Send an action JSON to `window.__museNativeHomeAction(actionJson)`. */
    fun dispatchToWeb(action: JSONObject) {
        val js = "window.__museNativeHomeAction && window.__museNativeHomeAction(" +
            JSONObject.quote(action.toString()) + ")"
        webView.post {
            runCatching { webView.evaluateJavascript(js, null) }
        }
    }

    companion object {
        /** v0.12.1: true while the native Compose layer is covering the screen. */
        @Volatile var nativeVisibleNow: Boolean = false

        /**
         * Save a UTF-8 text file (JSON backup) to the public Downloads folder
         * via MediaStore on Android 10+, or app-external Downloads on older.
         */
        fun saveTextFile(context: Context, fileName: String, content: String, mimeType: String) {
            val safeName = fileName.replace(Regex("[\\\\/:*?\"<>|]"), "_").take(120)
                .ifBlank { "muse-canvas-backup.json" }
            val bytes = content.toByteArray(Charsets.UTF_8)
            val path: String = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
                    put(MediaStore.MediaColumns.MIME_TYPE, mimeType.ifBlank { "application/json" })
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("无法在下载目录创建文件")
                resolver.openOutputStream(uri)?.use { out -> out.write(bytes) }
                    ?: throw IllegalStateException("无法写入下载目录")
                "下载/$safeName"
            } else {
                val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                    ?: File(context.filesDir, "downloads")
                dir.mkdirs()
                val out = File(dir, safeName)
                out.writeBytes(bytes)
                out.absolutePath
            }
            Runnable {
                Toast.makeText(context, "已导出备份：$path", Toast.LENGTH_LONG).show()
            }.let { context.let { ctx -> android.os.Handler(ctx.mainLooper).post(it) } }
        }
    }
}
