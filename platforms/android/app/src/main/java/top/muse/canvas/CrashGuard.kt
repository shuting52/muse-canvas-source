// v0.12.1 — crash catcher + WebView safe mode.
//
// Installs a process-wide UncaughtExceptionHandler as the very first thing
// at launch. When anything crashes (Compose / Backdrop / AGSL / OEM ROM
// quirk), it writes a small sanitized report to SharedPreferences before
// delegating to the platform handler. On the next launch MainActivity shows
// a copyable dialog (「复制报错」) so the exact stack trace can be sent back
// without guesswork.
//
// If the crash happened while the native Jetpack Compose Liquid Glass Home
// was visible (or NativeHomeController failed to initialise), the next
// launch of the SAME versionCode automatically skips the native Compose
// layer and falls back to the working WebView home ("safe mode"), so the
// app can never get stuck in a crash loop. Installing a new versionCode
// resets safe mode automatically, and the dialog also offers a manual
// 「重新启用原生玻璃界面」 button.
package top.muse.canvas

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Process
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object CrashGuard {

    private const val PREFS = "muse_crash_guard"
    private const val KEY_LAST_REPORT = "last_report"
    private const val KEY_LAST_TIME = "last_report_time"
    private const val KEY_NATIVE_VISIBLE = "last_report_native_visible"
    private const val KEY_SHOWN_TIME = "last_report_shown_time"
    private const val KEY_SAFE_MODE_VERSION = "native_safe_mode_version"

    private const val MAX_FRAMES = 12
    private const val MAX_REPORT_CHARS = 5000

    @Volatile private var installed = false
    @Volatile private var appContextRef: Context? = null

    /** Installed as the first statement of Application.onCreate and MainActivity.onCreate. */
    @Synchronized
    fun install(context: Context) {
        val app = runCatching { context.applicationContext ?: context }.getOrNull() ?: return
        appContextRef = app
        if (installed) return
        installed = true
        runCatching {
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                runCatching {
                    val nativeVisible = runCatching { NativeHomeController.nativeVisibleNow }.getOrDefault(false)
                    recordCrash(app, throwable, nativeVisible)
                }
                // Chain to the platform handler so Android behaves normally.
                if (previous != null) {
                    runCatching { previous.uncaughtException(thread, throwable) }
                } else {
                    runCatching {
                        Process.killProcess(Process.myPid())
                    }
                }
            }
        }
    }

    // ---------------- native Compose safe mode ----------------

    fun isNativeSafeMode(context: Context): Boolean {
        return runCatching {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            prefs.getInt(KEY_SAFE_MODE_VERSION, -1) == BuildConfig.VERSION_CODE
        }.getOrDefault(false)
    }

    fun setNativeSafeMode(context: Context, enabled: Boolean) {
        runCatching {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            prefs.edit().apply {
                if (enabled) putInt(KEY_SAFE_MODE_VERSION, BuildConfig.VERSION_CODE)
                else remove(KEY_SAFE_MODE_VERSION)
            }.commit()
        }
    }

    // ---------------- recording ----------------

    private fun recordCrash(context: Context, throwable: Throwable, nativeVisible: Boolean) {
        val report = buildReport(throwable, nativeVisible)
        saveReport(context, report, nativeVisible)
        if (nativeVisible) {
            // Auto safe mode: next launch uses the WebView home for this versionCode.
            setNativeSafeMode(context, true)
        }
    }

    /** Record a handled (non-fatal) native/Compose failure for the next-launch dialog. */
    fun recordNonFatal(context: Context, tag: String, throwable: Throwable?) {
        runCatching {
            val nativeVisible = runCatching { NativeHomeController.nativeVisibleNow }.getOrDefault(false)
            val prefix = "【已自动降级】$tag"
            val report = if (throwable != null) {
                prefix + "\n" + buildReport(throwable, nativeVisible)
            } else {
                prefix + "\n" + basicHeader(nativeVisible)
            }
            saveReport(context, report, nativeVisible)
        }
    }

    private fun saveReport(context: Context, report: String, nativeVisible: Boolean) {
        runCatching {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(KEY_LAST_REPORT, report)
                .putString(KEY_LAST_TIME, System.currentTimeMillis().toString())
                .putBoolean(KEY_NATIVE_VISIBLE, nativeVisible)
                .commit() // synchronous: the process may be dying right now
        }
    }

    private fun basicHeader(nativeVisible: Boolean): String {
        val time = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        val device = "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"
        val stage = if (nativeVisible) "原生液态玻璃首页可见时" else "WebView 阶段"
        return "【崩溃记录】v${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})\n" +
            "时间: $time\n" +
            "机型: ${sanitize(device)}\n" +
            "阶段: $stage"
    }

    private fun buildReport(throwable: Throwable, nativeVisible: Boolean): String {
        val header = basicHeader(nativeVisible)
        val name = throwable.javaClass.name.ifBlank { "Throwable" }
        val message = sanitize(throwable.message ?: "").take(600)
        val frames = ArrayList<String>()
        var cursor: Throwable? = throwable
        var depth = 0
        while (cursor != null && depth < 3) {
            val ste = cursor.stackTrace
            if (ste != null) {
                for (frame in ste) {
                    if (frames.size >= MAX_FRAMES) break
                    frames.add(sanitize(frame.toString()).take(260))
                }
            }
            if (frames.size >= MAX_FRAMES) break
            cursor = cursor.cause
            depth += 1
        }
        val sb = StringBuilder(header)
        sb.append("\n异常: ").append(sanitize(name).take(200))
        if (message.isNotBlank()) sb.append("\n消息: ").append(message)
        if (frames.isNotEmpty()) {
            sb.append("\n堆栈(前 ${frames.size} 帧):")
            for (f in frames) sb.append("\n  at ").append(f)
        }
        return sb.toString().take(MAX_REPORT_CHARS)
    }

    /** Mirror of the client redactLicenseSecrets / ErrorBoundary shape scrub. */
    fun sanitize(text: String?): String {
        if (text.isNullOrEmpty()) return ""
        var out: String = text ?: ""
        runCatching {
            out = out.replace(Regex("\\b[a-f0-9]{64}\\b", RegexOption.IGNORE_CASE), "****")
            out = out.replace(Regex("\\b[A-Z0-9]{4}(?:-[A-Z0-9]{4}){2,3}\\b"), "****")
            out = out.replace(Regex("\\b[A-Za-z0-9+/]{43}="), "****")
            out = out.replace(Regex("(?i)(bearer\\s+)[A-Za-z0-9._\\-]+"), "$1****")
            out = out.replace(Regex("(?i)(cookie\\s*[:=]\\s*)[^\\n\\r;]+"), "$1****")
            out = out.replace(Regex("https?://[^\\s\"'<>]+"), "https://****")
        }
        return out
    }

    // ---------------- next-launch dialog ----------------

    /**
     * Shows the copyable crash dialog if a crash recorded since the last
     * shown report exists. Safe to call from the UI thread after setContentView.
     */
    fun showPendingDialogIfAny(activity: Activity) {
        val pending = takePendingForDisplay(activity) ?: return
        val safeMode = isNativeSafeMode(activity)
        val degraded = pending.startsWith("【已自动降级】")
        runCatching {
            // v0.12.2: explicit light dialog theme — AppTheme is a dark Material
            // theme whose accent (#2D2A26) made the buttons nearly invisible on
            // Vivo OriginOS. The light dialog gives dark text + blue buttons.
            val builder = AlertDialog.Builder(activity, R.style.CrashDialogTheme)
                .setTitle(
                    when {
                        safeMode -> "上次闪退了 · 已切换 WebView 兼容界面"
                        degraded -> "上次有功能已自动降级"
                        else -> "上次闪退了"
                    }
                )
                .setMessage(pending)
                .setPositiveButton("复制报错") { dialog, _ ->
                    runCatching {
                        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("Muse 崩溃记录", pending))
                        Toast.makeText(activity, "已复制报错，可发给开发者排查", Toast.LENGTH_LONG).show()
                    }
                    dialog?.dismiss()
                }
                .setNegativeButton("关闭", null)
            if (safeMode) {
                builder.setNeutralButton("重新启用原生玻璃界面") { _, _ ->
                    setNativeSafeMode(activity, false)
                    Toast.makeText(activity, "已重新启用原生玻璃界面，下次打开生效", Toast.LENGTH_LONG).show()
                }
            }
            builder.show()
        }
    }

    private fun takePendingForDisplay(context: Context): String? {
        return runCatching {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val report = prefs.getString(KEY_LAST_REPORT, null)?.takeIf { it.isNotBlank() } ?: return null
            val time = prefs.getString(KEY_LAST_TIME, "") ?: ""
            val shown = prefs.getString(KEY_SHOWN_TIME, "") ?: ""
            if (time.isNotBlank() && time == shown) return null
            prefs.edit().putString(KEY_SHOWN_TIME, time).commit()
            report
        }.getOrNull()
    }

    /** For tests/diagnostics: read the last stored report without consuming it. */
    fun peekLastReport(context: Context): String? =
        runCatching {
            context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(KEY_LAST_REPORT, null)
        }.getOrNull()
}
