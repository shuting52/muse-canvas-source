// Ported from Backdrop 2.0.1 (Apache-2.0, Kyant) internal/LayerRecorder.kt.
// Kotlin 2.0 compatible: the upstream `context(node: DelegatableNode)` receiver
// is replaced with an explicit density parameter.
package com.kyant.backdrop.internal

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
) {
    layer.record(size) {
        val prevDensity = drawContext.density
        drawContext.density = Density(density)
        try {
            this.block()
        } finally {
            drawContext.density = prevDensity
        }
    }
}
