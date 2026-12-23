package com.kyant.backdrop.internal

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection

@Immutable
internal class ShapeProvider(val shapeBlock: () -> Shape) {

    private var _shape: Shape? = null
    private var _outline: Outline? = null
    private var _size: Size = Size.Unspecified
    private var _layoutDirection: LayoutDirection? = null
    private var _density: Float? = null

    val innerShape
        get() = shapeBlock()

    val shape = object : Shape {

        override fun createOutline(
            size: Size,
            layoutDirection: LayoutDirection,
            density: Density
        ): Outline {
            // v0.12.2: Size.Unspecified throws on .width/.height — bail out with
            // an empty rectangle BEFORE reading any dimension.
            if (!size.isSpecified) return Outline.Rectangle(Rect.Zero)
            // v0.12.1: any shape/outline failure (NaN radius, degenerate size…)
            // falls back to a plain rectangle instead of crashing the draw pass.
            return runCatching {
                val shape = shapeBlock()
                if (_shape != shape) {
                    _shape = shape
                    _outline = null
                }
                if (_outline == null || _size != size || _layoutDirection != layoutDirection || _density != density.density) {
                    _size = size
                    _layoutDirection = layoutDirection
                    _density = density.density
                    _outline = shape.createOutline(size, layoutDirection, density)
                }

                _outline!!
            }.getOrElse {
                val w = if (size.isSpecified && size.width.isFinite()) size.width.coerceAtLeast(0f) else 0f
                val h = if (size.isSpecified && size.height.isFinite()) size.height.coerceAtLeast(0f) else 0f
                Outline.Rectangle(Rect(0f, 0f, w, h))
            }
        }
    }
}
