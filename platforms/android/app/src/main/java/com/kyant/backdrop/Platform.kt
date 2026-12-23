// Ported from Backdrop 2.0.1 (Apache-2.0, Kyant) androidMain Platform.kt.
package com.kyant.backdrop

import android.os.Build
import androidx.annotation.ChecksSdkIntAtLeast

@ChecksSdkIntAtLeast(Build.VERSION_CODES.S)
fun isRenderEffectSupported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

@ChecksSdkIntAtLeast(Build.VERSION_CODES.TIRAMISU)
fun isRuntimeShaderSupported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

/**
 * v0.12.2 — non-fatal failure hook for degraded glass effects.
 *
 * A GPU / RenderEffect / RuntimeShader failure no longer crashes the draw pass;
 * it is caught and reported here so the host app can log it through CrashGuard
 * (recordNonFatal) without interrupting the user.
 */
@Volatile
var onBackdropFailure: ((tag: String, throwable: Throwable) -> Unit)? = null

internal fun reportBackdropFailure(tag: String, throwable: Throwable?) {
    runCatching {
        onBackdropFailure?.invoke(tag, throwable ?: IllegalStateException(tag))
    }
}
