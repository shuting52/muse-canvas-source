package com.kyant.backdrop.effects

import androidx.annotation.FloatRange
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.TileMode
import com.kyant.backdrop.BackdropEffectScope
import com.kyant.backdrop.isRenderEffectSupported

fun BackdropEffectScope.blur(
    @FloatRange(from = 0.0) radius: Float,
    edgeTreatment: TileMode = TileMode.Clamp
) {
    if (!isRenderEffectSupported()) return
    // v0.12.1: reject Zero / NaN / negative radii — RenderEffect.createBlurEffect
    // throws IllegalArgumentException when a radius is not strictly positive.
    if (!radius.isFinite() || radius <= 0f) return
    if (size.width <= 0f || size.height <= 0f || !size.width.isFinite() || !size.height.isFinite()) return
    val safeRadius = radius.coerceAtLeast(0.01f)

    if (edgeTreatment != TileMode.Clamp || renderEffect != null) {
        if (safeRadius > padding) {
            padding = safeRadius
        }
    }

    runCatching {
        renderEffect =
            BlurEffect(
                renderEffect,
                safeRadius,
                safeRadius,
                edgeTreatment
            )
    }
}
