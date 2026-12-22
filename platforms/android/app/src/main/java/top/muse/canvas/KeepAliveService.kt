// v0.11.0 — True Android background keep-alive (切出后台正常工作).
//
// ForegroundService (foregroundServiceType="dataSync") with a subtle ongoing
// notification on the low-importance channel `muse_keep_alive` that shows the
// current autopilot / generation status and returns to the app on tap.
// While active it holds a PARTIAL_WAKE_LOCK and a WifiManager.WifiLock so
// generation keeps running when the user switches to another app; both locks
// are always released on stop / onDestroy.
package top.muse.canvas

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class KeepAliveService : Service() {

    companion object {
        const val CHANNEL_ID = "muse_keep_alive"
        const val NOTIFICATION_ID = 4201
        const val ACTION_START = "top.muse.canvas.keepalive.START"
        const val ACTION_UPDATE = "top.muse.canvas.keepalive.UPDATE"
        const val ACTION_STOP = "top.muse.canvas.keepalive.STOP"
        const val EXTRA_TITLE = "title"
        const val EXTRA_TEXT = "text"
        private const val DEFAULT_TITLE = "Muse 正在创作"
        private const val DEFAULT_TEXT = "后台生成中，切到别的应用也会继续"

        @Volatile
        var running: Boolean = false
            private set

        /** Create the low-importance ongoing channel (safe to call repeatedly). */
        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            runCatching {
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
            }
        }

        /** Start or update the foreground keep-alive service. */
        fun start(context: Context, title: String, text: String) {
            ensureChannel(context)
            val intent = Intent(context, KeepAliveService::class.java).apply {
                action = if (running) ACTION_UPDATE else ACTION_START
                putExtra(EXTRA_TITLE, title.ifBlank { DEFAULT_TITLE })
                putExtra(EXTRA_TEXT, text.ifBlank { DEFAULT_TEXT })
            }
            runCatching { ContextCompat.startForegroundService(context, intent) }
                .onFailure {
                    // Android 12+ background FGS restriction or OEM block: fall
                    // back to a plain startService so a visible app still works.
                    runCatching { context.startService(intent) }
                }
        }

        /** Stop the service and release all wake/wifi locks. */
        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context, KeepAliveService::class.java))
            }
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var lastTitle: String = DEFAULT_TITLE
    private var lastText: String = DEFAULT_TEXT

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        ensureChannel(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_START
        if (action == ACTION_STOP) {
            stopSelfSafely()
            return START_NOT_STICKY
        }
        lastTitle = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: DEFAULT_TITLE
        lastText = intent?.getStringExtra(EXTRA_TEXT)?.takeIf { it.isNotBlank() } ?: DEFAULT_TEXT
        runCatching { startForegroundCompat(buildNotification()) }
            .onFailure {
                // API 34+ edge case (permission/type): keep running best-effort.
            }
        acquireLocks()
        return START_NOT_STICKY
    }

    private fun startForegroundCompat(notification: android.app.Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(): android.app.Notification {
        val launch = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        val contentIntent = PendingIntent.getActivity(this, 0, launch, flags)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(lastTitle)
            .setContentText(lastText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(lastText))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentIntent)
            .apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                }
            }
            .build()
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

    private fun stopSelfSafely() {
        releaseLocks()
        runCatching { stopForeground(true) }
        runCatching { stopSelf() }
    }

    override fun onDestroy() {
        running = false
        releaseLocks()
        super.onDestroy()
    }
}
