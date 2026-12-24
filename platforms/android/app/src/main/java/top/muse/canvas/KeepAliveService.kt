// v0.14.6 — Bulletproof Android 12+/13+ foreground keep-alive (切出后台正常工作).
//
// v0.14.5 crashed on vivo V2219A (Android 13 / API 33) with:
//   android.app.RemoteServiceException$ForegroundServiceDidNotStartInTimeException:
//   Context.startForegroundService() did not then call Service.startForeground():
//   ServiceRecord{... top.muse.canvas/.KeepAliveService}
//
// The OS arms a 5s timer on every Context.startForegroundService() call and
// kills the process if Service.startForeground() has not succeeded by then. In
// v0.14.5:
//   * updates fired from the JS keep-alive effect called startForegroundService()
//     again while the app could already be in the background (vivo allows the
//     call through, then startForeground() throws ForegroundServiceStartNotAllowed
//     and the exception was swallowed) → timer expired → crash;
//   * ACTION_STOP returned before ever calling startForeground();
//   * buildNotification()/startForeground() failures were silently swallowed
//     inside runCatching without stopping the service;
//   * the notification reused the adaptive launcher icon instead of a dedicated
//     small icon drawable.
//
// v0.14.6 contract:
//   1. Updates to an already-running service refresh the notification in place
//      (NotificationManager.notify) — NEVER startForegroundService().
//   2. A brand-new foreground service is only started while an Activity is
//      visible (app foreground); background starts are skipped safely.
//   3. Every startForegroundService() call is wrapped for
//      ForegroundServiceStartNotAllowedException / IllegalStateException /
//      SecurityException (API 31+ background FGS restrictions, vivo OEM quirks).
//   4. onStartCommand() ALWAYS calls promoteToForeground() FIRST — on every path
//      (null intent, ACTION_STOP, missing extras, internal errors).
//   5. If startForeground() cannot succeed the service calls stopSelf() right
//      away, which cancels the OS FGS timeout instead of letting it kill us.
//   6. Stopping is always Context.stopService(Intent) — never ACTION_STOP via
//      startForegroundService().
//   7. Notification channel (IMPORTANCE_LOW) + dedicated small icon drawable
//      `R.drawable.ic_stat_muse` are created/verified before promoting, with a
//      minimal android.app.Notification.Builder fallback that cannot throw.
package top.muse.canvas

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class KeepAliveService : Service() {

    companion object {
        private const val TAG = "MuseKeepAlive"
        const val CHANNEL_ID = "muse_keep_alive"
        const val NOTIFICATION_ID = 4201
        const val ACTION_START = "top.muse.canvas.keepalive.START"
        const val ACTION_UPDATE = "top.muse.canvas.keepalive.UPDATE"
        const val ACTION_STOP = "top.muse.canvas.keepalive.STOP"
        const val EXTRA_TITLE = "title"
        const val EXTRA_TEXT = "text"
        private const val DEFAULT_TITLE = "Muse 正在创作"
        private const val DEFAULT_TEXT = "后台生成中，切到别的应用也会继续"
        // v0.14.14: if JS generation progress stops updating for 2 minutes
        // while keep-alive is active (WebSocket dropped in background), flip
        // the ongoing notification to an honest stalled hint so tapping it
        // brings the app back to the resume recovery pass.
        private const val STALE_AFTER_MS = 120_000L
        private const val STALE_CHECK_INTERVAL_MS = 30_000L
        private const val STALLED_TEXT = "生成进度长时间未更新，点开画布自动检测并重试"

        /** True while the foreground keep-alive service is alive. */
        fun isRunning(): Boolean = instance != null && running

        /** Live service instance while created (cleared in onDestroy). */
        @Volatile
        private var instance: KeepAliveService? = null

        /** True while this service is actually in the foreground state. */
        @Volatile
        var running: Boolean = false
            private set

        /** Number of started Activities, maintained by MuseCanvasApp lifecycle callbacks. */
        @Volatile
        private var appInForeground: Boolean = false

        /** Latest notification copy requested from JS, used by onCreate/first promote. */
        @Volatile
        private var pendingTitle: String = DEFAULT_TITLE
        @Volatile
        private var pendingText: String = DEFAULT_TEXT

        /** Called from MuseCanvasApp ActivityLifecycleCallbacks (started/stopped). */
        fun setAppInForeground(foreground: Boolean) {
            appInForeground = foreground
        }

        fun isAppInForeground(): Boolean = appInForeground

        /** Create the low-importance ongoing channel (safe to call repeatedly). */
        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            try {
                val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                if (mgr.getNotificationChannel(CHANNEL_ID) != null) return
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "后台创作保活",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "全自动创作 / 生成进行中时保持后台运行"
                    setShowBadge(false)
                    enableLights(false)
                    enableVibration(false)
                    setSound(null, null)
                }
                mgr.createNotificationChannel(channel)
            } catch (t: Throwable) {
                Log.w(TAG, "ensureChannel failed: ${t.javaClass.simpleName}")
            }
        }

        /**
         * Start or update the foreground keep-alive service.
         *
         * If the service is already alive the notification is refreshed in place
         * (no startForegroundService → no OS FGS timeout to violate). Otherwise it
         * is started via startForegroundService() ONLY while an Activity is visible
         * and every background/OEM restriction exception is caught here.
         */
        fun start(context: Context, title: String, text: String) {
            val t = title.ifBlank { DEFAULT_TITLE }
            val x = text.ifBlank { DEFAULT_TEXT }
            pendingTitle = t
            pendingText = x
            runCatching { ensureChannel(context) }

            val inst = instance
            if (inst != null) {
                // Already running: update notification directly, never restart FGS.
                inst.update(t, x)
                return
            }

            if (!appInForeground) {
                // App is in background and no service is alive: Android 12+ forbids
                // starting a foreground service from background. Skip instead of
                // risking ForegroundServiceStartNotAllowedException / FGS timeout.
                Log.i(TAG, "skip start: app is in background")
                return
            }

            val intent = Intent(context, KeepAliveService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_TITLE, t)
                putExtra(EXTRA_TEXT, x)
            }
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (e: IllegalStateException) {
                // Includes ForegroundServiceStartNotAllowedException (API 31+,
                // background FGS restriction) on vivo FuntouchOS / OriginOS.
                Log.w(TAG, "startForegroundService blocked (${e.javaClass.simpleName})")
                runCatching { context.startService(intent) }
            } catch (e: SecurityException) {
                Log.w(TAG, "startForegroundService security denied: ${e.message}")
            } catch (t2: Throwable) {
                Log.w(TAG, "startForegroundService failed: ${t2.javaClass.simpleName}")
            }
        }

        /** Stop the service and release all wake/wifi locks (NEVER startForegroundService). */
        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context, KeepAliveService::class.java))
            }
        }
    }

    private val mainHandler: Handler by lazy { Handler(Looper.getMainLooper()) }
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var lastTitle: String = DEFAULT_TITLE
    private var lastText: String = DEFAULT_TEXT
    private var foregroundActive: Boolean = false
    private var lastStartId: Int = -1
    @Volatile
    private var lastUpdateAtMs: Long = 0L
    @Volatile
    private var staleWarned: Boolean = false
    private val watchdog = object : Runnable {
        override fun run() {
            if (!running || !foregroundActive) return
            val now = System.currentTimeMillis()
            if (!staleWarned && lastUpdateAtMs > 0L && now - lastUpdateAtMs > STALE_AFTER_MS) {
                staleWarned = true
                lastText = STALLED_TEXT
                refreshNotificationInPlace()
            }
            mainHandler.postDelayed(this, STALE_CHECK_INTERVAL_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        running = true
        // Channel + last copy requested from JS are ready before the very first
        // notification is built (a missing channel makes startForeground throw).
        ensureChannel(this)
        lastTitle = pendingTitle
        lastText = pendingText
        lastUpdateAtMs = System.currentTimeMillis()
        staleWarned = false
        // Promote as early as possible: if the main thread is busy and
        // onStartCommand is delayed, this still satisfies the OS FGS contract.
        promoteToForeground()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        running = true
        // Read extras defensively; nothing in this block may skip the promotion.
        val action = runCatching { intent?.action }.getOrNull() ?: ACTION_START
        if (action != ACTION_STOP) {
            runCatching {
                intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() }?.let { lastTitle = it }
                intent?.getStringExtra(EXTRA_TEXT)?.takeIf { it.isNotBlank() }?.let { lastText = it }
            }
        }
        // ALWAYS satisfy the startForegroundService() contract FIRST, on every
        // path: null intent, ACTION_STOP, missing extras, or internal failure.
        val promoted = promoteToForeground()
        if (action == ACTION_STOP) {
            // ACTION_STOP is normally never sent via startForegroundService (see
            // stop()), but if it arrives we already promoted above, then remove
            // the notification and stop — the OS contract is never violated.
            stopSelfSafely(startId)
            return START_NOT_STICKY
        }
        if (!promoted) {
            // startForeground() failed (e.g. OEM/background restriction). Stop
            // immediately so the OS cancels its FGS-start timeout instead of
            // raising ForegroundServiceDidNotStartInTimeException.
            stopSelfSafely(startId)
            return START_NOT_STICKY
        }
        acquireLocks()
        lastUpdateAtMs = System.currentTimeMillis()
        mainHandler.removeCallbacks(watchdog)
        mainHandler.postDelayed(watchdog, STALE_CHECK_INTERVAL_MS)
        return START_NOT_STICKY
    }

    /** Refresh the ongoing notification in place (never starts an FGS). */
    private fun refreshNotificationInPlace() {
        runCatching {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureChannel(this)
            nm.notify(NOTIFICATION_ID, buildNotificationSafely())
        }
    }

    /** Refresh notification/locks from a JS keep-alive update while already running. */
    private fun update(title: String, text: String) {
        mainHandler.post {
            if (!running || instance !== this) return@post
            lastTitle = title
            lastText = text
            lastUpdateAtMs = System.currentTimeMillis()
            staleWarned = false
            if (foregroundActive) {
                // Already a foreground service: refresh the ongoing notification
                // in place (NotificationManager.notify can never violate the OS
                // startForegroundService() contract).
                runCatching {
                    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    ensureChannel(this)
                    nm.notify(NOTIFICATION_ID, buildNotificationSafely())
                }
                renewLocks()
            } else {
                if (promoteToForeground()) renewLocks() else stopSelfSafely(lastStartId)
            }
        }
    }

    /**
     * Promote to foreground. Never throws. Tries the typed DATA_SYNC variant
     * (API 29+), then the manifest-type variant, then a minimal built-in
     * Notification.Builder notification.
     */
    private fun promoteToForeground(): Boolean {
        try {
            ensureChannel(this)
        } catch (_: Throwable) {
            // ensureChannel already guards internally; keep promoting.
        }
        val notification = buildNotificationSafely()
        if (tryStartForeground(notification, typed = true)) return true
        if (tryStartForeground(notification, typed = false)) return true
        // Last resort: minimal framework notification (cannot fail on style/PI).
        val minimal = buildMinimalNotification()
        if (tryStartForeground(minimal, typed = true)) return true
        if (tryStartForeground(minimal, typed = false)) return true
        return false
    }

    private fun tryStartForeground(notification: Notification, typed: Boolean): Boolean {
        return try {
            if (typed && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            foregroundActive = true
            true
        } catch (t: Throwable) {
            // ForegroundServiceStartNotAllowedException / SecurityException /
            // invalid channel / OEM quirks: caller falls back or stops safely.
            Log.w(
                TAG,
                "startForeground(typed=$typed) failed: ${t.javaClass.simpleName}: ${t.message}",
            )
            false
        }
    }

    /** Full styled notification; falls back to the minimal one on any error. */
    private fun buildNotificationSafely(): Notification {
        return try {
            buildNotification()
        } catch (t: Throwable) {
            Log.w(TAG, "buildNotification failed, using minimal: ${t.javaClass.simpleName}")
            buildMinimalNotification()
        }
    }

    private fun buildNotification(): Notification {
        val launch = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val contentIntent = runCatching {
            PendingIntent.getActivity(this, 0, launch, flags)
        }.getOrNull()
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_muse)
            .setContentTitle(lastTitle)
            .setContentText(lastText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(lastText))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        if (contentIntent != null) builder.setContentIntent(contentIntent)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder.build()
    }

    /** Minimal framework notification with valid channel + small icon; cannot throw. */
    private fun buildMinimalNotification(): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        builder
            .setSmallIcon(R.drawable.ic_stat_muse)
            .setContentTitle(lastTitle.ifBlank { DEFAULT_TITLE })
            .setContentText(lastText.ifBlank { DEFAULT_TEXT })
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
        @Suppress("DEPRECATION")
        builder.setPriority(Notification.PRIORITY_LOW)
        return builder.build()
    }

    private fun acquireLocks() {
        if (wakeLock == null) {
            runCatching {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "muse-canvas:keepalive",
                ).apply {
                    setReferenceCounted(false)
                    acquire(6 * 60 * 60 * 1000L) // 6h safety cap; renewed on update
                }
            }
        } else {
            runCatching { if (!wakeLock!!.isHeld) wakeLock!!.acquire(6 * 60 * 60 * 1000L) }
        }
        if (wifiLock == null) {
            runCatching {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                if (wm != null) {
                    @Suppress("DEPRECATION")
                    wifiLock = wm.createWifiLock(
                        WifiManager.WIFI_MODE_FULL_HIGH_PERF,
                        "muse-canvas:keepalive",
                    ).apply {
                        setReferenceCounted(false)
                        acquire()
                    }
                }
            }
        } else {
            runCatching { if (!wifiLock!!.isHeld) wifiLock!!.acquire() }
        }
    }

    /** Renew the 6h wake-lock cap while the keep-alive notification keeps updating. */
    private fun renewLocks() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.acquire(6 * 60 * 60 * 1000L)
        }
        runCatching {
            if (wifiLock?.isHeld != true) wifiLock?.acquire()
        }
    }

    private fun releaseLocks() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        runCatching {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        }
        wakeLock = null
        wifiLock = null
    }

    private fun stopSelfSafely(startId: Int = -1) {
        foregroundActive = false
        mainHandler.removeCallbacks(watchdog)
        releaseLocks()
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        runCatching { if (startId > 0) stopSelf(startId) else stopSelf() }
    }

    override fun onDestroy() {
        running = false
        foregroundActive = false
        mainHandler.removeCallbacks(watchdog)
        if (instance === this) instance = null
        releaseLocks()
        super.onDestroy()
    }
}
