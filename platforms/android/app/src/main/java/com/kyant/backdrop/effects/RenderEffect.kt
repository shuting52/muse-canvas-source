package com.kyant.backdrop.effects

import androidx.compose.ui.graphics.RenderEffect
import com.kyant.backdrop.BackdropEffectScope
import com.kyant.backdrop.RuntimeShader
import com.kyant.backdrop.internal.RuntimeShaderEffect
import com.kyant.backdrop.internal.chain
import com.kyant.backdrop.isRenderEffectSupported
import com.kyant.backdrop.isRuntimeShaderSupported

fun BackdropEffectScope.effect(effect: RenderEffect) {
    if (!isRenderEffectSupported()) return

    // v0.12.1: createChainEffect can throw on exotic GPU drivers.
    runCatching { renderEffect = renderEffect.chain(effect) }
}

fun BackdropEffectScope.runtimeShaderEffect(
    key: String,
    shaderString: String,
    uniformShaderName: String,
    block: RuntimeShader.() -> Unit
) {
    if (!isRuntimeShaderSupported()) return

    runCatching {
        val shader = obtainRuntimeShader(key, shaderString) ?: return
        shader.apply(block)
        val effect = RuntimeShaderEffect(
            runtimeShader = shader,
            uniformShaderName = uniformShaderName
        )
        renderEffect = renderEffect.chain(effect)
    }
}
