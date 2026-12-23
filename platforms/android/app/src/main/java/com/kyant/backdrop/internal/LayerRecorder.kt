// Ported from Backdrop 2.0.1 (Apache-2.0, Kyant) internal/LayerRecorder.kt.
// Kotlin 2.0 compatible: the upstream `context(node: DelegatableNode)` receiver
// is replaced with an explicit density parameter.
package com.kyant.backdrop.internal

import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.toIntSize

internal fun DrawScope.recordLayer(
    layer: GraphicsLayer,
    density: Float,
    size: IntSize = this.size.toIntSize(),
    block: DrawScope.() -> Unit
): Boolean {
    // v0.12.2: toIntSize() reads .width/.height — guard the source Size first.
    if (!this.size.isSpecified) return false
    // v0.12.1: a zero / negative / NaN size would make RenderNode.record throw.
    if (size.width <= 0 || size.height <= 0) return false
    if (!density.isFinite() || density <= 0f) return false
    return runCatching {
        layer.record(size) {
            val prevDensity = drawContext.density
            drawContext.density = Density(density)
            try {
                this.block()
            } finally {
                drawContext.density = prevDensity
            }
        }
        true
    }.getOrDefault(false)
}
