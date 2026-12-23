// v0.12.1 — crash catcher. v0.13.0: pure-WebView build, so every report is
// simply attributed to the WebView stage (the native Compose layer is gone).
//
// Installs a process-wide UncaughtExceptionHandler as the very first thing
// at launch. When anything crashes (an OEM ROM / WebView quirk / JS bridge
// edge case), it writes a small sanitized report to SharedPreferences before
// delegating to the platform handler. On the next launch MainActivity shows
// a copyable dialog (「复制报错」) so the exact stack trace can be sent back
// without guesswork.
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
    private const val KEY_SHOWN_TIME = "last_report_shown_time"

    private const val MAX_FRAMES = 12
    private const val MAX_REPORT_CHARS = 5000

    @Volatile private var installed = false

    /** Installed as the first statement of Application.onCreate and MainActivity.onCreate. */
    @Synchronized
    fun install(context: Context) {
        val app = runCatching { context.applicationContext ?: context }.getOrNull() ?: return
        if (installed) return
        installed = true
        runCatching {
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                runCatching { recordCrash(app, throwable) }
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

    // ---------------- recording ----------------

    private fun recordCrash(context: Context, throwable: Throwable) {
        saveReport(context, buildReport(throwable))
    }

    /** Record a handled (non-fatal) failure for the next-launch dialog. */
    fun recordNonFatal(context: Context, tag: String, throwable: Throwable?) {
        runCatching {
            val prefix = "【已自动降级】$tag"
            val report = if (throwable != null) {
                prefix + "\n" + buildReport(throwable)
            } else {
                prefix + "\n" + basicHeader()
            }
            saveReport(context, report)
        }
    }

    private fun saveReport(context: Context, report: String) {
        runCatching {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(KEY_LAST_REPORT, report)
                .putString(KEY_LAST_TIME, System.currentTimeMillis().toString())
                .commit() // synchronous: the process may be dying right now
        }
    }

    private fun basicHeader(): String {
        val time = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        val device = "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"
        return "【崩溃记录】v${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})\n" +
            "时间: $time\n" +
            "机型: ${sanitize(device)}"
    }

    private fun buildReport(throwable: Throwable): String {
        val header = basicHeader()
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
        val degraded = pending.startsWith("【已自动降级】")
        runCatching {
            // v0.12.2: explicit light dialog theme — AppTheme is a dark Material
            // theme whose accent (#2D2A26) made the buttons nearly invisible on
            // Vivo OriginOS. The light dialog gives dark text + blue buttons.
            AlertDialog.Builder(activity, R.style.CrashDialogTheme)
                .setTitle(if (degraded) "上次有功能已自动降级" else "上次闪退了")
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
                .show()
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
