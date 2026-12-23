// v0.12.1 — Application entry that installs CrashGuard before any Activity
// is created, so even a crash during early startup / class loading is caught.
package top.muse.canvas

import android.app.Application

class MuseCanvasApp : Application() {
    override fun onCreate() {
        super.onCreate()
        runCatching { CrashGuard.install(this) }
    }
}
