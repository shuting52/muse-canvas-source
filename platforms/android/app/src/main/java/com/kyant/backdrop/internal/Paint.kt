// Ported from Backdrop 2.0.1 (Apache-2.0, Kyant) androidMain internal/Paint.kt.
package com.kyant.backdrop.internal

import android.graphics.BlurMaskFilter
import androidx.compose.ui.graphics.Paint
import com.kyant.backdrop.RuntimeShader
import com.kyant.backdrop.asAndroidRuntimeShader

internal fun Paint.blur(radius: Float) {
    if (!radius.isFinite() || radius <= 0f) {
        runCatching { this.asFrameworkPaint().maskFilter = null }
        return
    }
    runCatching {
        this.asFrameworkPaint().maskFilter = BlurMaskFilter(radius, BlurMaskFilter.Blur.NORMAL)
    }
}

internal fun Paint.setRuntimeShader(runtimeShader: RuntimeShader?) {
    runCatching {
        this.asFrameworkPaint().shader = runtimeShader?.asAndroidRuntimeShader()
    }
}
