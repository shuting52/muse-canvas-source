// Ported from Backdrop 2.0.1 (Apache-2.0, Kyant) commonMain + androidMain RuntimeShader.kt.
//
// v0.12.1 hardening: every AGSL RuntimeShader call is guarded. On some OEM
// GPU drivers (Vivo / MediaTek / Adreno Skia) shader compilation or a uniform
// upload can throw IllegalArgumentException instead of failing quietly. These
// wrappers swallow those failures so the glass surface degrades gracefully
// instead of crashing the app.
package com.kyant.backdrop

import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.toArgb

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
fun RuntimeShader(shaderString: String): RuntimeShader {
    val shader = android.graphics.RuntimeShader(shaderString)
    return AndroidRuntimeShader(shader)
}

fun RuntimeShader.asComposeShader(): Shader {
    return this.asAndroidRuntimeShader()
}

fun RuntimeShader.asAndroidRuntimeShader(): android.graphics.RuntimeShader {
    return (this as AndroidRuntimeShader).shader
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class AndroidRuntimeShader(val shader: android.graphics.RuntimeShader) : RuntimeShader {

    override fun setFloatUniform(name: String, value: Float) {
        runCatching { shader.setFloatUniform(name, value) }
    }

    override fun setFloatUniform(name: String, value1: Float, value2: Float) {
        runCatching { shader.setFloatUniform(name, value1, value2) }
    }

    override fun setFloatUniform(name: String, value1: Float, value2: Float, value3: Float) {
        runCatching { shader.setFloatUniform(name, value1, value2, value3) }
    }

    override fun setFloatUniform(name: String, value1: Float, value2: Float, value3: Float, value4: Float) {
        runCatching { shader.setFloatUniform(name, value1, value2, value3, value4) }
    }

    override fun setFloatUniform(name: String, values: FloatArray) {
        runCatching { shader.setFloatUniform(name, values) }
    }

    override fun setIntUniform(name: String, value: Int) {
        runCatching { shader.setIntUniform(name, value) }
    }

    override fun setIntUniform(name: String, value1: Int, value2: Int) {
        runCatching { shader.setIntUniform(name, value1, value2) }
    }

    override fun setIntUniform(name: String, value1: Int, value2: Int, value3: Int) {
        runCatching { shader.setIntUniform(name, value1, value2, value3) }
    }

    override fun setIntUniform(name: String, value1: Int, value2: Int, value3: Int, value4: Int) {
        runCatching { shader.setIntUniform(name, value1, value2, value3, value4) }
    }

    override fun setIntUniform(name: String, values: IntArray) {
        runCatching { shader.setIntUniform(name, values) }
    }

    override fun setColorUniform(name: String, color: Color) {
        runCatching { shader.setColorUniform(name, color.toArgb()) }
    }
}

interface RuntimeShader {

    fun setFloatUniform(name: String, value: Float)
    fun setFloatUniform(name: String, value1: Float, value2: Float)
    fun setFloatUniform(name: String, value1: Float, value2: Float, value3: Float)
    fun setFloatUniform(name: String, value1: Float, value2: Float, value3: Float, value4: Float)
    fun setFloatUniform(name: String, values: FloatArray)

    fun setIntUniform(name: String, value: Int)
    fun setIntUniform(name: String, value1: Int, value2: Int)
    fun setIntUniform(name: String, value1: Int, value2: Int, value3: Int)
    fun setIntUniform(name: String, value1: Int, value2: Int, value3: Int, value4: Int)
    fun setIntUniform(name: String, values: IntArray)

    fun setColorUniform(name: String, color: Color)
}
