package com.kyant.backdrop

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.RenderEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection

sealed interface BackdropEffectScope : Density, RuntimeShaderCache {

    val size: Size

    val layoutDirection: LayoutDirection

    val shape: Shape

    var padding: Float

    var renderEffect: RenderEffect?
}

/**
 * v0.12.2: Size.Unspecified throws IllegalStateException("Size is unspecified")
 * when .width / .height / .minDimension / .isEmpty() is read. Always verify
 * isSpecified FIRST (short-circuits before touching any dimension).
 */
internal val Size.isSpecifiedAndPositive: Boolean
    get() = isSpecified && width.isFinite() && height.isFinite() && width > 0f && height > 0f

internal abstract class BackdropEffectScopeImpl : BackdropEffectScope, RuntimeShaderCache {

    override var density: Float = 1f
    override var fontScale: Float = 1f
    override var size: Size = Size.Unspecified
    override var layoutDirection: LayoutDirection = LayoutDirection.Ltr
    override var padding: Float = 0f
    override var renderEffect: RenderEffect? = null

    private val runtimeShaderCache = RuntimeShaderCacheImpl()

    override fun obtainRuntimeShader(key: String, string: String): RuntimeShader? {
        return runtimeShaderCache.obtainRuntimeShader(key, string)
    }

    fun update(scope: DrawScope): Boolean {
        val newDensity = scope.density
        val newFontScale = scope.fontScale
        // v0.12.2: never adopt an unspecified Size into the effect scope — and
        // never read its dimensions. `newSize != size` only compares packed
        // bits, and is short-circuited by isSpecified anyway.
        val newSize = scope.size
        val hasSpecifiedSize = newSize.isSpecified
        val newLayoutDirection = scope.layoutDirection

        val changed = newDensity != density ||
                newFontScale != fontScale ||
                (hasSpecifiedSize && newSize != size) ||
                newLayoutDirection != layoutDirection

        if (changed) {
            density = newDensity
            fontScale = newFontScale
            if (hasSpecifiedSize) size = newSize
            layoutDirection = newLayoutDirection
        }

        return changed
    }

    fun apply(effects: BackdropEffectScope.() -> Unit) {
        padding = 0f
        renderEffect = null
        try {
            effects()
        } catch (_: Throwable) {
            // v0.12.1: never let a RenderEffect / RuntimeShader failure crash
            // the draw pass — fall back to plain translucent glass.
            padding = 0f
            renderEffect = null
        }
    }

    fun reset() {
        density = 1f
        fontScale = 1f
        size = Size.Unspecified
        layoutDirection = LayoutDirection.Ltr
        padding = 0f
        renderEffect = null
        runtimeShaderCache.clear()
    }
}
