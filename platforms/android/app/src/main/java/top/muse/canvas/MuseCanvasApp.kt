// v0.12.1 — Application entry that installs CrashGuard before any Activity
// is created, so even a crash during early startup / class loading is caught.
// v0.14.6 — also tracks whether any Activity is started/visible so
// KeepAliveService never calls startForegroundService() from the background
// (Android 12+ FGS restriction / vivo FGS-start timeout crash).
package top.muse.canvas

import android.app.Activity
import android.app.Application
import android.os.Bundle

class MuseCanvasApp : Application() {

    /** Started-Activity count (visible app window ⇒ allowed to start a FGS). */
    private var startedActivities: Int = 0

    override fun onCreate() {
        super.onCreate()
        runCatching { CrashGuard.install(this) }
        runCatching {
            registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
                override fun onActivityStarted(activity: Activity) {
                    startedActivities += 1
                    KeepAliveService.setAppInForeground(true)
                }

                override fun onActivityStopped(activity: Activity) {
                    startedActivities = (startedActivities - 1).coerceAtLeast(0)
                    KeepAliveService.setAppInForeground(startedActivities > 0)
                }

                override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
                override fun onActivityResumed(activity: Activity) {}
                override fun onActivityPaused(activity: Activity) {}
                override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
                override fun onActivityDestroyed(activity: Activity) {}
            })
        }
    }
}
