// Ported from Backdrop 2.0.1 (Apache-2.0, Kyant) RuntimeShaderCache.kt.
//
// v0.12.1 hardening: AGSL shader compilation is wrapped in runCatching and a
// failed shader is cached as null so an unsupported OEM GPU driver degrades
// to blur + vibrancy glass instead of throwing on every draw.
package com.kyant.backdrop

sealed interface RuntimeShaderCache {

    /** Returns null when the AGSL program failed to compile on this device. */
    fun obtainRuntimeShader(key: String, string: String): RuntimeShader?
}

internal class RuntimeShaderCacheImpl : RuntimeShaderCache {

    private val runtimeShaders = mutableMapOf<String, RuntimeShader?>()

    override fun obtainRuntimeShader(key: String, string: String): RuntimeShader? {
        if (runtimeShaders.containsKey(key)) return runtimeShaders[key]
        val created = runCatching { RuntimeShader(string) }.getOrNull()
        runtimeShaders[key] = created
        return created
    }

    fun clear() {
        runtimeShaders.clear()
    }
}
