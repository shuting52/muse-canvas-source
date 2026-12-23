package com.kyant.backdrop.effects

import androidx.annotation.FloatRange
import androidx.compose.foundation.shape.AbsoluteRoundedCornerShape
import androidx.compose.foundation.shape.CornerBasedShape
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.util.fastCoerceAtLeast
import androidx.compose.ui.util.fastCoerceAtMost
import com.kyant.backdrop.BackdropEffectScope
import com.kyant.backdrop.internal.RoundedRectRefractionShaderString
import com.kyant.backdrop.internal.RoundedRectRefractionWithDispersionShaderString
import com.kyant.backdrop.internal.RuntimeShaderEffect
import com.kyant.backdrop.isRuntimeShaderSupported
import com.kyant.shapes.RoundedRectangularShape

fun BackdropEffectScope.lens(
    @FloatRange(from = 0.0) refractionHeight: Float,
    @FloatRange(from = 0.0) refractionAmount: Float,
    depthEffect: Boolean = false,
    chromaticAberration: Boolean = false
) {
    if (!isRuntimeShaderSupported()) return
    if (!refractionHeight.isFinite() || !refractionAmount.isFinite()) return
    if (refractionHeight <= 0f || refractionAmount <= 0f) return
    // v0.12.2: isSpecified MUST be checked before ANY size dimension read
    // (Size.width / .height / .minDimension throw on Size.Unspecified).
    if (!size.isSpecified) return
    if (!size.width.isFinite() || !size.height.isFinite()) return
    if (size.width <= 0f || size.height <= 0f) return

    if (padding > 0f) {
        padding = (padding - refractionHeight).fastCoerceAtLeast(0f)
    }

    val cornerRadii = cornerRadii
    if (cornerRadii == null) {
        // v0.12.1: unsupported shape — simply skip the refraction effect and
        // keep vibrancy + blur glass instead of failing the draw pass.
        return
    }
    if (cornerRadii.any { !it.isFinite() || it < 0f }) return

    val effect = runCatching {
        val shader =
            if (!chromaticAberration) {
                obtainRuntimeShader(
                    "Refraction",
                    RoundedRectRefractionShaderString
                )
            } else {
                obtainRuntimeShader(
                    "RefractionWithDispersion",
                    RoundedRectRefractionWithDispersionShaderString
                )
            } ?: return
        shader.apply {
            setFloatUniform("size", size.width, size.height)
            setFloatUniform("offset", -padding, -padding)
            setFloatUniform("cornerRadii", cornerRadii)
            setFloatUniform("refractionHeight", refractionHeight)
            setFloatUniform("refractionAmount", -refractionAmount)
            setFloatUniform("depthEffect", if (depthEffect) 1f else 0f)
            if (chromaticAberration) {
                setFloatUniform("chromaticAberration", 1f)
            }
        }
        RuntimeShaderEffect(shader, "content")
    }.getOrNull() ?: return

    effect(effect)
}

private val BackdropEffectScope.cornerRadii: FloatArray?
    get() {
        val s = size
        // v0.12.2: isSpecified FIRST — Size.width/.minDimension throw on Unspecified.
        if (!s.isSpecified) return null
        return when (val shape = shape) {
            is RoundedRectangularShape -> {
                val corners = shape.corners(s, layoutDirection, this)
                floatArrayOf(
                    corners.topLeft,
                    corners.topRight,
                    corners.bottomRight,
                    corners.bottomLeft
                )
            }

            is AbsoluteRoundedCornerShape -> {
                val maxRadius = s.minDimension / 2f
                val topLeft = shape.topStart.toPx(s, this)
                val topRight = shape.topEnd.toPx(s, this)
                val bottomRight = shape.bottomEnd.toPx(s, this)
                val bottomLeft = shape.bottomStart.toPx(s, this)
                floatArrayOf(
                    topLeft.fastCoerceAtMost(maxRadius),
                    topRight.fastCoerceAtMost(maxRadius),
                    bottomRight.fastCoerceAtMost(maxRadius),
                    bottomLeft.fastCoerceAtMost(maxRadius)
                )
            }

            is CornerBasedShape -> {
                val maxRadius = s.minDimension / 2f
                val isLtr = layoutDirection == LayoutDirection.Ltr
                val topLeft =
                    if (isLtr) shape.topStart.toPx(s, this)
                    else shape.topEnd.toPx(s, this)
                val topRight =
                    if (isLtr) shape.topEnd.toPx(s, this)
                    else shape.topStart.toPx(s, this)
                val bottomRight =
                    if (isLtr) shape.bottomEnd.toPx(s, this)
                    else shape.bottomStart.toPx(s, this)
                val bottomLeft =
                    if (isLtr) shape.bottomStart.toPx(s, this)
                    else shape.bottomEnd.toPx(s, this)
                floatArrayOf(
                    topLeft.fastCoerceAtMost(maxRadius),
                    topRight.fastCoerceAtMost(maxRadius),
                    bottomRight.fastCoerceAtMost(maxRadius),
                    bottomLeft.fastCoerceAtMost(maxRadius)
                )
            }

            else -> null
        }
    }
