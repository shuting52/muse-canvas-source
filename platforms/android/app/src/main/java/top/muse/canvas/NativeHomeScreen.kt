// v0.12.0 — Native Jetpack Compose + Backdrop 2.0.1 (ported from Kyant's
// AndroidLiquidGlass 2.0.1) Liquid Glass Home / Canvas list / Settings.
//
// API 33+ (Android 13+): real AGSL lens refraction + chromatic dispersion,
//   vibrancy + blur(4dp) + lens(16dp, 32dp) over the live LayerBackdrop.
// API 31–32 (Android 12): vibrancy + blur(4dp) + specular highlight rim.
// API < 31: crisp translucent glass surface + highlight border (Backdrop's
//   RenderEffect paths are skipped by the library itself — never crashes).
@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package top.muse.canvas

import android.graphics.BitmapFactory
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.backdrops.layerBackdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.backdrop.effects.lens
import com.kyant.backdrop.effects.vibrancy
import com.kyant.backdrop.highlight.Highlight
import com.kyant.backdrop.shadow.Shadow
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedCornerStyle
import com.kyant.shapes.RoundedRectangle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// ---------------- palette ----------------
private val Ink = Color(0xFF102D4A)
private val InkSoft = Color(0xFF426382)
private val InkFaint = Color(0xFF6E8AA6)
private val AccentBlue = Color(0xFF0F7AF5)
private val AccentSky = Color(0xFF4AA8FF)
private val AccentMint = Color(0xFF10B981)
private val AccentAmber = Color(0xFFF59E0B)
private val AccentRed = Color(0xFFE5484D)
private val GlassShadowColor = Color(0xFF1B5E9E).copy(alpha = 0.18f)

private val TitleStyle = TextStyle(color = Ink, fontSize = 22.sp, fontWeight = FontWeight.Bold)
private val CardTitleStyle = TextStyle(color = Ink, fontSize = 15.sp, fontWeight = FontWeight.Bold)
private val BodyStyle = TextStyle(color = Ink, fontSize = 13.sp, lineHeight = 18.sp)
private val SubStyle = TextStyle(color = InkSoft, fontSize = 12.sp, lineHeight = 16.sp)
private val TinyStyle = TextStyle(color = InkFaint, fontSize = 11.sp, lineHeight = 14.sp)

// ---------------- icons ----------------

enum class GlassIconKind {
    Home, Canvas, Settings, Plus, Search, Download, More, Edit, Trash, Refresh,
    Battery, Shield, ChevronRight, Check, Close, Video, Image, Bell, Cloud, Bolt,
}

@Composable
fun GlassIcon(
    kind: GlassIconKind,
    size: Dp = 18.dp,
    tint: Color = Ink,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier.size(size)) {
        // v0.12.2: never read .width/.height while Size is Unspecified.
        if (!this.size.isSpecified || this.size.width <= 0f || this.size.height <= 0f) return@Canvas
        val w = this.size.width
        val h = this.size.height
        val sw = w * 0.095f
        val stroke = Stroke(width = sw, cap = StrokeCap.Round, join = StrokeJoin.Round)
        fun pt(x: Float, y: Float) = Offset(x * w, y * h)
        when (kind) {
            GlassIconKind.Home -> {
                val p = Path().apply {
                    moveTo(w * 0.16f, h * 0.48f)
                    lineTo(w * 0.5f, h * 0.16f)
                    lineTo(w * 0.84f, h * 0.48f)
                }
                drawPath(p, tint, style = stroke)
                val p2 = Path().apply {
                    moveTo(w * 0.26f, h * 0.44f)
                    lineTo(w * 0.26f, h * 0.82f)
                    lineTo(w * 0.74f, h * 0.82f)
                    lineTo(w * 0.74f, h * 0.44f)
                }
                drawPath(p2, tint, style = stroke)
            }
            GlassIconKind.Canvas -> {
                drawRoundRect(
                    color = tint,
                    topLeft = pt(0.14f, 0.18f),
                    size = Size(w * 0.72f, h * 0.64f),
                    cornerRadius = CornerRadius(w * 0.14f),
                    style = stroke,
                )
                drawCircle(tint, radius = w * 0.07f, center = pt(0.36f, 0.40f))
                drawCircle(tint, radius = w * 0.07f, center = pt(0.64f, 0.62f))
                drawLine(tint, pt(0.38f, 0.44f), pt(0.62f, 0.58f), sw, StrokeCap.Round)
            }
            GlassIconKind.Settings -> {
                drawCircle(tint, radius = w * 0.17f, center = pt(0.5f, 0.5f), style = stroke)
                drawCircle(tint, radius = w * 0.055f, center = pt(0.5f, 0.5f))
                for (i in 0 until 8) {
                    val a = Math.PI * 2 * i / 8.0
                    val cx = 0.5 + Math.cos(a) * 0.33
                    val cy = 0.5 + Math.sin(a) * 0.33
                    val ex = 0.5 + Math.cos(a) * 0.43
                    val ey = 0.5 + Math.sin(a) * 0.43
                    drawLine(tint, pt(cx.toFloat(), cy.toFloat()), pt(ex.toFloat(), ey.toFloat()), sw, StrokeCap.Round)
                }
            }
            GlassIconKind.Plus -> {
                drawLine(tint, pt(0.5f, 0.2f), pt(0.5f, 0.8f), sw * 1.1f, StrokeCap.Round)
                drawLine(tint, pt(0.2f, 0.5f), pt(0.8f, 0.5f), sw * 1.1f, StrokeCap.Round)
            }
            GlassIconKind.Search -> {
                drawCircle(tint, radius = w * 0.24f, center = pt(0.44f, 0.44f), style = stroke)
                drawLine(tint, pt(0.62f, 0.62f), pt(0.84f, 0.84f), sw, StrokeCap.Round)
            }
            GlassIconKind.Download -> {
                drawLine(tint, pt(0.5f, 0.14f), pt(0.5f, 0.62f), sw, StrokeCap.Round)
                val p = Path().apply {
                    moveTo(w * 0.3f, h * 0.46f)
                    lineTo(w * 0.5f, h * 0.66f)
                    lineTo(w * 0.7f, h * 0.46f)
                }
                drawPath(p, tint, style = stroke)
                drawLine(tint, pt(0.18f, 0.84f), pt(0.82f, 0.84f), sw, StrokeCap.Round)
            }
            GlassIconKind.More -> {
                drawCircle(tint, radius = w * 0.075f, center = pt(0.22f, 0.5f))
                drawCircle(tint, radius = w * 0.075f, center = pt(0.5f, 0.5f))
                drawCircle(tint, radius = w * 0.075f, center = pt(0.78f, 0.5f))
            }
            GlassIconKind.Edit -> {
                drawLine(tint, pt(0.2f, 0.8f), pt(0.74f, 0.26f), sw * 1.15f, StrokeCap.Round)
                drawLine(tint, pt(0.66f, 0.18f), pt(0.82f, 0.34f), sw * 1.15f, StrokeCap.Round)
                drawLine(tint, pt(0.2f, 0.8f), pt(0.36f, 0.78f), sw, StrokeCap.Round)
            }
            GlassIconKind.Trash -> {
                drawLine(tint, pt(0.18f, 0.28f), pt(0.82f, 0.28f), sw, StrokeCap.Round)
                drawLine(tint, pt(0.38f, 0.16f), pt(0.62f, 0.16f), sw, StrokeCap.Round)
                val p = Path().apply {
                    moveTo(w * 0.26f, h * 0.34f)
                    lineTo(w * 0.31f, h * 0.84f)
                    lineTo(w * 0.69f, h * 0.84f)
                    lineTo(w * 0.74f, h * 0.34f)
                }
                drawPath(p, tint, style = stroke)
                drawLine(tint, pt(0.42f, 0.44f), pt(0.44f, 0.72f), sw * 0.8f, StrokeCap.Round)
                drawLine(tint, pt(0.58f, 0.44f), pt(0.56f, 0.72f), sw * 0.8f, StrokeCap.Round)
            }
            GlassIconKind.Refresh -> {
                drawArc(
                    color = tint,
                    startAngle = -60f,
                    sweepAngle = 290f,
                    useCenter = false,
                    topLeft = pt(0.16f, 0.16f),
                    size = Size(w * 0.68f, h * 0.68f),
                    style = stroke,
                )
                val p = Path().apply {
                    moveTo(w * 0.78f, h * 0.18f)
                    lineTo(w * 0.84f, h * 0.4f)
                    lineTo(w * 0.62f, h * 0.36f)
                }
                drawPath(p, tint, style = stroke)
            }
            GlassIconKind.Battery -> {
                drawRoundRect(
                    color = tint,
                    topLeft = pt(0.12f, 0.3f),
                    size = Size(w * 0.68f, h * 0.4f),
                    cornerRadius = CornerRadius(w * 0.1f),
                    style = stroke,
                )
                drawRoundRect(
                    color = tint,
                    topLeft = pt(0.84f, 0.42f),
                    size = Size(w * 0.08f, h * 0.16f),
                    cornerRadius = CornerRadius(w * 0.03f),
                )
                drawRoundRect(
                    color = tint,
                    topLeft = pt(0.2f, 0.38f),
                    size = Size(w * 0.34f, h * 0.24f),
                    cornerRadius = CornerRadius(w * 0.05f),
                )
            }
            GlassIconKind.Shield -> {
                val p = Path().apply {
                    moveTo(w * 0.5f, h * 0.12f)
                    lineTo(w * 0.82f, h * 0.26f)
                    lineTo(w * 0.78f, h * 0.58f)
                    quadraticTo(w * 0.72f, h * 0.78f, w * 0.5f, h * 0.9f)
                    quadraticTo(w * 0.28f, h * 0.78f, w * 0.22f, h * 0.58f)
                    lineTo(w * 0.18f, h * 0.26f)
                    close()
                }
                drawPath(p, tint, style = stroke)
                val ck = Path().apply {
                    moveTo(w * 0.36f, h * 0.5f)
                    lineTo(w * 0.47f, h * 0.62f)
                    lineTo(w * 0.66f, h * 0.38f)
                }
                drawPath(ck, tint, style = stroke)
            }
            GlassIconKind.ChevronRight -> {
                val p = Path().apply {
                    moveTo(w * 0.36f, h * 0.2f)
                    lineTo(w * 0.68f, h * 0.5f)
                    lineTo(w * 0.36f, h * 0.8f)
                }
                drawPath(p, tint, style = stroke)
            }
            GlassIconKind.Check -> {
                val p = Path().apply {
                    moveTo(w * 0.18f, h * 0.52f)
                    lineTo(w * 0.42f, h * 0.76f)
                    lineTo(w * 0.84f, h * 0.24f)
                }
                drawPath(p, tint, style = stroke)
            }
            GlassIconKind.Close -> {
                drawLine(tint, pt(0.22f, 0.22f), pt(0.78f, 0.78f), sw, StrokeCap.Round)
                drawLine(tint, pt(0.78f, 0.22f), pt(0.22f, 0.78f), sw, StrokeCap.Round)
            }
            GlassIconKind.Video -> {
                drawRoundRect(
                    color = tint,
                    topLeft = pt(0.1f, 0.24f),
                    size = Size(w * 0.8f, h * 0.52f),
                    cornerRadius = CornerRadius(w * 0.12f),
                    style = stroke,
                )
                val p = Path().apply {
                    moveTo(w * 0.42f, h * 0.38f)
                    lineTo(w * 0.62f, h * 0.5f)
                    lineTo(w * 0.42f, h * 0.62f)
                    close()
                }
                drawPath(p, tint)
            }
            GlassIconKind.Image -> {
                drawRoundRect(
                    color = tint,
                    topLeft = pt(0.14f, 0.18f),
                    size = Size(w * 0.72f, h * 0.64f),
                    cornerRadius = CornerRadius(w * 0.12f),
                    style = stroke,
                )
                drawCircle(tint, radius = w * 0.07f, center = pt(0.34f, 0.36f))
                val p = Path().apply {
                    moveTo(w * 0.2f, h * 0.72f)
                    lineTo(w * 0.42f, h * 0.5f)
                    lineTo(w * 0.56f, h * 0.62f)
                    lineTo(w * 0.68f, h * 0.52f)
                    lineTo(w * 0.82f, h * 0.68f)
                }
                drawPath(p, tint, style = stroke)
            }
            GlassIconKind.Bell -> {
                val p = Path().apply {
                    moveTo(w * 0.22f, h * 0.7f)
                    quadraticTo(w * 0.3f, h * 0.6f, w * 0.3f, h * 0.42f)
                    quadraticTo(w * 0.32f, h * 0.16f, w * 0.5f, h * 0.16f)
                    quadraticTo(w * 0.68f, h * 0.16f, w * 0.7f, h * 0.42f)
                    quadraticTo(w * 0.7f, h * 0.6f, w * 0.78f, h * 0.7f)
                    close()
                }
                drawPath(p, tint, style = stroke)
                drawCircle(tint, radius = w * 0.07f, center = pt(0.5f, 0.84f))
            }
            GlassIconKind.Bolt -> {
                val p = Path().apply {
                    moveTo(w * 0.56f, h * 0.1f)
                    lineTo(w * 0.24f, h * 0.56f)
                    lineTo(w * 0.48f, h * 0.56f)
                    lineTo(w * 0.42f, h * 0.9f)
                    lineTo(w * 0.76f, h * 0.44f)
                    lineTo(w * 0.52f, h * 0.44f)
                    close()
                }
                drawPath(p, tint)
            }
            GlassIconKind.Cloud -> {
                drawCircle(tint, radius = w * 0.19f, center = pt(0.36f, 0.58f))
                drawCircle(tint, radius = w * 0.24f, center = pt(0.54f, 0.46f))
                drawCircle(tint, radius = w * 0.17f, center = pt(0.7f, 0.6f))
                drawRoundRect(
                    color = tint,
                    topLeft = pt(0.24f, 0.56f),
                    size = Size(w * 0.56f, h * 0.24f),
                    cornerRadius = CornerRadius(w * 0.12f),
                )
            }
        }
    }
}

// ---------------- glass building blocks ----------------

@Composable
private fun Modifier.glassButtonBackdrop(
    backdrop: Backdrop,
    pressed: Float = 0f,
): Modifier = this.drawBackdrop(
    backdrop = backdrop,
    shape = { Capsule() },
    effects = {
        vibrancy()
        blur(4.dp.toPx())
        lens(16.dp.toPx(), 32.dp.toPx())
    },
    highlight = { Highlight.Default.copy(alpha = 0.55f + 0.35f * pressed) },
    shadow = {
        Shadow(
            radius = 14.dp,
            offset = DpOffset(0.dp, 6.dp),
            color = GlassShadowColor,
            alpha = 0.55f,
        )
    },
    layerBlock = {
        val s = 1f + 0.03f * pressed
        scaleX = s
        scaleY = s
    },
    onDrawSurface = { drawRect(Color.White.copy(alpha = 0.30f + 0.10f * pressed)) },
)

@Composable
fun GlassPillButton(
    backdrop: Backdrop,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
    content: @Composable () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val p by animateFloatAsState(
        targetValue = if (pressed) 1f else 0f,
        animationSpec = spring(dampingRatio = 0.6f, stiffness = 700f),
        label = "pillPress",
    )
    Box(
        modifier
            .glassButtonBackdrop(backdrop, p)
            .clip(Capsule())
            .combinedClickable(
                interactionSource = interaction,
                indication = null,
                onClick = onClick,
            )
            .padding(contentPadding),
        contentAlignment = Alignment.Center,
    ) {
        content()
    }
}

@Composable
fun GlassCard(
    backdrop: Backdrop,
    modifier: Modifier = Modifier,
    shape: RoundedRectangle = RoundedRectangle(26.dp, RoundedCornerStyle.Continuous),
    surfaceAlpha: Float = 0.30f,
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    contentPadding: PaddingValues = PaddingValues(16.dp),
    blurRadius: Dp = 4.dp,
    refractionHeight: Dp = 16.dp,
    refractionAmount: Dp = 32.dp,
    content: @Composable BoxScope.() -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed && onClick != null) 0.975f else 1f,
        animationSpec = spring(dampingRatio = 0.55f, stiffness = 700f),
        label = "cardPress",
    )
    val clickModifier = if (onClick != null) {
        Modifier.combinedClickable(
            interactionSource = interaction,
            indication = null,
            onClick = onClick,
            onLongClick = onLongClick,
        )
    } else {
        Modifier
    }
    Box(
        modifier
            .drawBackdrop(
                backdrop = backdrop,
                shape = { shape },
                effects = {
                    vibrancy()
                    blur(blurRadius.toPx())
                    lens(refractionHeight.toPx(), refractionAmount.toPx())
                },
                highlight = { Highlight.Default.copy(alpha = 0.6f) },
                shadow = {
                    Shadow(
                        radius = 18.dp,
                        offset = DpOffset(0.dp, 8.dp),
                        color = GlassShadowColor,
                        alpha = 0.65f,
                    )
                },
                layerBlock = {
                    scaleX = scale
                    scaleY = scale
                },
                onDrawSurface = { drawRect(Color.White.copy(alpha = surfaceAlpha)) },
            )
            .then(clickModifier)
            .padding(contentPadding),
        content = content,
    )
}

private fun Modifier.glassPanel(
    color: Color = Color.White.copy(alpha = 0.78f),
    shape: RoundedCornerShape = RoundedCornerShape(24.dp),
    borderColor: Color = Color.White.copy(alpha = 0.9f),
): Modifier = this
    .shadow(22.dp, shape, ambientColor = Color(0x331B5E9E), spotColor = Color(0x331B5E9E))
    .background(
        Brush.verticalGradient(
            listOf(color, color.copy(alpha = (color.alpha * 0.92f).coerceIn(0f, 1f))),
        ),
        shape,
    )
    .drawBehind {
        drawRoundRect(
            color = borderColor,
            style = Stroke(width = 1.5.dp.toPx()),
            cornerRadius = CornerRadius(24.dp.toPx()),
        )
    }

// ---------------- atmospheric canvas (real pixels behind the glass) ----------------

@Composable
private fun AtmosphericCanvas(modifier: Modifier = Modifier) {
    val transition = rememberInfiniteTransition(label = "orbs")
    val t by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(16000, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "orbPhase",
    )
    val t2 by transition.animateFloat(
        initialValue = 1f,
        targetValue = 0f,
        animationSpec = infiniteRepeatable(
            animation = tween(21000, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "orbPhase2",
    )
    Canvas(modifier) {
        // Guard: zero-size first layout pass would create degenerate gradients.
        // v0.12.2: isSpecified MUST be checked before reading size.width/height.
        if (!size.isSpecified || size.width <= 0f || size.height <= 0f) return@Canvas
        // Luminous soft light-blue / sky-white floor.
        drawRect(
            brush = Brush.linearGradient(
                colors = listOf(
                    Color(0xFFDDF0FF),
                    Color(0xFFF3FAFF),
                    Color(0xFFE4F3FF),
                    Color(0xFFDCEEFF),
                ),
                start = Offset(0f, 0f),
                end = Offset(size.width, size.height),
            ),
        )

        fun orb(cx: Float, cy: Float, radius: Float, color: Color, alpha: Float) {
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(color.copy(alpha = alpha), color.copy(alpha = alpha * 0.35f), Color.Transparent),
                    center = Offset(cx, cy),
                    radius = radius,
                ),
                radius = radius,
                center = Offset(cx, cy),
            )
        }

        val w = size.width
        val h = size.height
        orb(w * (0.12f + 0.10f * t), h * (0.14f + 0.05f * t2), w * 0.62f, Color(0xFF63B8FF), 0.52f)
        orb(w * (0.92f - 0.10f * t2), h * (0.24f + 0.08f * t), w * 0.56f, Color(0xFF9FB6FF), 0.50f)
        orb(w * (0.20f + 0.16f * t2), h * (0.58f - 0.05f * t), w * 0.52f, Color(0xFFFFC98A), 0.42f)
        orb(w * (0.86f - 0.12f * t), h * (0.72f + 0.05f * t2), w * 0.55f, Color(0xFF8CF0D6), 0.46f)
        orb(w * (0.50f + 0.08f * t), h * (0.90f - 0.04f * t2), w * 0.64f, Color(0xFFFFA8D4), 0.36f)
        orb(w * (0.40f - 0.10f * t2), h * (0.36f + 0.08f * t), w * 0.40f, Color.White, 0.55f)

        // Fine dot texture so refraction/dispersion has crisp detail to bend.
        val step = 22.dp.toPx()
        var y = step * 0.5f
        while (y < h) {
            var x = step * 0.5f
            while (x < w) {
                drawCircle(Color(0xFF2E6EA6).copy(alpha = 0.10f), radius = 1.2.dp.toPx(), center = Offset(x, y))
                x += step
            }
            y += step
        }
    }
}

// ---------------- tab bar ----------------

@Composable
private fun LiquidGlassTabBar(
    backdrop: Backdrop,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tabs = listOf(
        Triple("首页", GlassIconKind.Home, null),
        Triple("画布", GlassIconKind.Canvas, null),
        Triple("设置", GlassIconKind.Settings, null),
    )
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val selected = remember { Animatable(selectedIndex.toFloat()) }
    val press = remember { Animatable(0f) }
    var dragging by remember { mutableStateOf(false) }

    LaunchedEffect(selectedIndex) {
        if (!dragging) {
            selected.animateTo(
                selectedIndex.toFloat(),
                spring(dampingRatio = 0.62f, stiffness = 420f),
            )
        }
    }

    BoxWithConstraints(
        modifier
            .height(66.dp)
            .fillMaxWidth(),
    ) {
        val barWidth = constraints.maxWidth.toFloat()
        val inset = with(density) { 5.dp.toPx() }
        val tabWidth = (barWidth - inset * 2f) / 3f

        // Glass capsule container.
        Box(
            Modifier
                .matchParentSize()
                .drawBackdrop(
                    backdrop = backdrop,
                    shape = { Capsule() },
                    effects = {
                        vibrancy()
                        blur(4.dp.toPx())
                        lens(16.dp.toPx(), 32.dp.toPx())
                    },
                    highlight = { Highlight.Default },
                    shadow = {
                        Shadow(
                            radius = 24.dp,
                            offset = DpOffset(0.dp, 10.dp),
                            color = GlassShadowColor,
                            alpha = 0.8f,
                        )
                    },
                    onDrawSurface = { drawRect(Color.White.copy(alpha = 0.34f)) },
                ),
        )

        // Draggable / springy liquid-glass pill indicator.
        Box(
            Modifier
                .graphicsLayer {
                    val idx = selected.value
                    translationX = inset + idx * tabWidth
                    val p = press.value
                    val s = 1f + 0.06f * p
                    scaleX = s
                    scaleY = s
                }
                .padding(4.dp)
                .width(with(density) { tabWidth.toDp() })
                .fillMaxHeight()
                .drawBackdrop(
                    backdrop = backdrop,
                    shape = { Capsule() },
                    effects = {
                        vibrancy()
                        blur(4.dp.toPx())
                        lens(16.dp.toPx(), 32.dp.toPx(), chromaticAberration = true)
                    },
                    highlight = { Highlight.Default.copy(alpha = 0.85f) },
                    shadow = {
                        Shadow(
                            radius = 10.dp,
                            offset = DpOffset(0.dp, 4.dp),
                            color = GlassShadowColor,
                            alpha = 0.55f,
                        )
                    },
                    onDrawSurface = {
                        drawRect(Color.White.copy(alpha = 0.44f))
                        drawRect(AccentSky.copy(alpha = 0.12f))
                    },
                ),
        )

        // Tabs (visual only — gestures live on the overlay below so taps and
        // horizontal drags share the same hit target).
        Row(Modifier.fillMaxSize()) {
            tabs.forEachIndexed { index, tab ->
                val active = selectedIndex == index
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    GlassIcon(
                        kind = tab.second,
                        size = 21.dp,
                        tint = if (active) AccentBlue else InkSoft,
                    )
                    Spacer(Modifier.height(2.dp))
                    BasicText(
                        tab.first,
                        style = TextStyle(
                            color = if (active) AccentBlue else InkSoft,
                            fontSize = 11.sp,
                            fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                        ),
                        maxLines = 1,
                    )
                }
            }
        }

        // Tap + horizontal drag across the bar for the springy pill slide.
        Box(
            Modifier
                .matchParentSize()
                .pointerInput(tabWidth, inset) {
                    detectTapGestures { offset ->
                        val index = ((offset.x - inset) / tabWidth).toInt().coerceIn(0, 2)
                        onSelect(index)
                    }
                }
                .pointerInput(tabWidth) {
                    detectHorizontalDragGestures(
                        onDragStart = {
                            dragging = true
                            scope.launch { press.animateTo(1f, spring(0.6f, 600f)) }
                        },
                        onDragEnd = {
                            dragging = false
                            scope.launch {
                                press.animateTo(0f, spring(0.6f, 600f))
                                val target = selected.value.toInt().coerceIn(0, 2)
                                selected.animateTo(target.toFloat(), spring(0.62f, 420f))
                                onSelect(target)
                            }
                        },
                        onDragCancel = {
                            dragging = false
                            scope.launch { press.animateTo(0f, spring(0.6f, 600f)) }
                        },
                        onHorizontalDrag = { change, dragAmount ->
                            change.consume()
                            scope.launch {
                                val next = (selected.value + dragAmount / tabWidth).coerceIn(0f, 2f)
                                selected.snapTo(next)
                            }
                        },
                    )
                },
        )
    }
}

// ---------------- shared pieces ----------------

@Composable
private fun SectionHeader(
    title: String,
    subtitle: String,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Bottom,
    ) {
        Column(Modifier.weight(1f)) {
            BasicText(title, style = TextStyle(color = Ink, fontSize = 17.sp, fontWeight = FontWeight.Bold))
            BasicText(subtitle, style = TinyStyle, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (actionLabel != null && onAction != null) {
            GlassTextAction(label = actionLabel, onClick = onAction)
        }
    }
}

@Composable
private fun GlassTextAction(label: String, onClick: () -> Unit) {
    BasicText(
        label,
        modifier = Modifier
            .clip(Capsule())
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 6.dp),
        style = TextStyle(color = AccentBlue, fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
        maxLines = 1,
    )
}

@Composable
private fun EmptyGlassCard(text: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .glassPanel(Color.White.copy(alpha = 0.55f), RoundedCornerShape(22.dp))
            .padding(vertical = 22.dp, horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(text, style = SubStyle)
    }
}

private fun formatTime(raw: String): String {
    if (raw.isBlank()) return ""
    return try {
        val parser = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US)
        val date: Date = parser.parse(raw.take(19)) ?: return raw.take(16)
        SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(date)
    } catch (_: Throwable) {
        raw.take(16).replace('T', ' ')
    }
}

private val coverCache = android.util.LruCache<String, ImageBitmap>(32)

/**
 * v0.12.1 CRASH FIX: loading the app icon via Compose painterResource on the
 * mipmap ic_launcher resource crashed on every API 26+ device because the app
 * icon is an adaptive-icon XML (`mipmap-anydpi-v26/ic_launcher.xml`) and
 * Compose's painterResource only accepts VectorDrawable XML or raster bitmaps —
 * it threw `IllegalArgumentException: Only VectorDrawables and rasterized
 * asset types are supported ex. PNG, JPG, WEBP` on the very first Home
 * composition.
 *
 * Decode a plain raster PNG (`drawable-nodpi/ic_launcher_native.png`) with
 * BitmapFactory inside runCatching so the icon can never crash the UI.
 */
@Composable
private fun rememberAppIconBitmap(): ImageBitmap? {
    val context = LocalContext.current
    return remember(context) {
        runCatching {
            BitmapFactory.decodeResource(context.resources, R.drawable.ic_launcher_native)
                ?.asImageBitmap()
        }.getOrNull()
    }
}

@Composable
private fun AppIconBadge(size: Dp, corner: Dp) {
    val icon = rememberAppIconBitmap()
    val shape = RoundedCornerShape(corner)
    if (icon != null) {
        Image(
            bitmap = icon,
            contentDescription = null,
            modifier = Modifier
                .size(size)
                .clip(shape),
        )
    } else {
        Box(
            Modifier
                .size(size)
                .clip(shape)
                .background(Brush.linearGradient(listOf(Color(0xFF8FD0FF), Color(0xFF5B7CFF)))),
            contentAlignment = Alignment.Center,
        ) {
            BasicText(
                "M",
                style = TextStyle(color = Color.White, fontSize = (size.value * 0.5f).sp, fontWeight = FontWeight.Bold),
            )
        }
    }
}

@Composable
private fun rememberCover(cover: String): ImageBitmap? {
    val context = LocalContext.current
    val state = produceState<ImageBitmap?>(initialValue = coverCache.get(cover), key1 = cover) {
        if (cover.isBlank()) {
            value = null
            return@produceState
        }
        val cached = coverCache.get(cover)
        if (cached != null) {
            value = cached
            return@produceState
        }
        val loaded = withContext(Dispatchers.IO) {
            runCatching {
                context.assets.open("web/$cover").use { stream ->
                    val opts = BitmapFactory.Options().apply { inSampleSize = 2 }
                    BitmapFactory.decodeStream(stream, null, opts)?.asImageBitmap()
                }
            }.getOrNull()
        }
        if (loaded != null) coverCache.put(cover, loaded)
        value = loaded
    }
    return state.value
}

// ---------------- app root ----------------

@Composable
fun NativeHomeApp(
    snapshot: NativeHomeSnapshot,
    keepAliveOn: Boolean,
    batteryExempt: Boolean,
    tabIndex: Int,
    onTabSelected: (Int) -> Unit,
    onUiAction: (JSONObject) -> Unit,
) {
    val backdrop = rememberLayerBackdrop()
    var query by remember { mutableStateOf("") }
    var showMore by remember { mutableStateOf(false) }
    var actionSheetCanvas by remember { mutableStateOf<NativeCanvasSummary?>(null) }
    var renameTarget by remember { mutableStateOf<NativeCanvasSummary?>(null) }
    var deleteTarget by remember { mutableStateOf<NativeCanvasSummary?>(null) }

    Box(Modifier.fillMaxSize()) {
        // v0.12.1: ONLY the atmospheric background is recorded into the
        // LayerBackdrop layer. Glass cards / the tab bar are siblings drawn on
        // top of it, so the recorded layer never contains drawLayer(backdrop)
        // itself (a self-referential RenderNode record/draw cycle that can
        // break GPU rendering / crash on some OEM drivers).
        Box(Modifier.fillMaxSize().layerBackdrop(backdrop)) {
            AtmosphericCanvas(Modifier.matchParentSize())
        }

        when (tabIndex) {
                0 -> HomeTabContent(
                    backdrop = backdrop,
                    snapshot = snapshot,
                    onUiAction = onUiAction,
                    onSwitchTab = onTabSelected,
                    onShowMore = { showMore = true },
                    onCanvasMore = { actionSheetCanvas = it },
                )
                1 -> CanvasTabContent(
                    backdrop = backdrop,
                    snapshot = snapshot,
                    query = query,
                    onQueryChange = { query = it },
                    onUiAction = onUiAction,
                    onRename = { renameTarget = it },
                    onDelete = { deleteTarget = it },
                )
                else -> SettingsTabContent(
                    backdrop = backdrop,
                    snapshot = snapshot,
                    keepAliveOn = keepAliveOn,
                    batteryExempt = batteryExempt,
                    onUiAction = onUiAction,
                )
            }
            LiquidGlassTabBar(
                backdrop = backdrop,
                selectedIndex = tabIndex,
                onSelect = onTabSelected,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .navigationBarsPadding()
                    .padding(start = 18.dp, end = 18.dp, top = 8.dp, bottom = 10.dp),
        )

        if (showMore) {
            NativeSheetDialog(onDismiss = { showMore = false }) {
                SheetTitle("更多")
                SheetRow("导出备份", GlassIconKind.Download, "把全部画布导出为 JSON 备份") {
                    showMore = false
                    onUiAction(NativeHomeActions.openBackupExport())
                }
                SheetRow("导入备份", GlassIconKind.Refresh, "从备份 JSON 恢复为新画布") {
                    showMore = false
                    onUiAction(NativeHomeActions.openBackupImport())
                }
                SheetRow("刷新额度", GlassIconKind.Refresh, "刷新账号池额度与 Muse 登录态") {
                    showMore = false
                    onUiAction(NativeHomeActions.refreshQuotas())
                }
                SheetRow("检查更新", GlassIconKind.Download, "当前 v${snapshot.appVersion}（${snapshot.versionCode}）") {
                    showMore = false
                    onUiAction(JSONObject().put("type", "checkUpdate"))
                }
            }
        }

        if (actionSheetCanvas != null) {
            val c = actionSheetCanvas!!
            NativeSheetDialog(onDismiss = { actionSheetCanvas = null }) {
                SheetTitle(c.title)
                SheetRow("打开画布", GlassIconKind.Canvas, "${c.nodeCount} 节点 · ${c.edgeCount} 连线") {
                    actionSheetCanvas = null
                    onUiAction(NativeHomeActions.openCanvas(c.id))
                }
                SheetRow("重命名", GlassIconKind.Edit, "修改画布名称") {
                    actionSheetCanvas = null
                    renameTarget = c
                }
                SheetRow("删除", GlassIconKind.Trash, "从本机移除这张画布", destructive = true) {
                    actionSheetCanvas = null
                    deleteTarget = c
                }
            }
        }

        if (renameTarget != null) {
            val c = renameTarget!!
            RenameCanvasDialog(
                initial = c.title,
                onDismiss = { renameTarget = null },
                onConfirm = { newTitle ->
                    renameTarget = null
                    onUiAction(NativeHomeActions.renameCanvas(c.id, newTitle))
                },
            )
        }

        if (deleteTarget != null) {
            val c = deleteTarget!!
            ConfirmDeleteDialog(
                title = c.title,
                onDismiss = { deleteTarget = null },
                onConfirm = {
                    deleteTarget = null
                    onUiAction(NativeHomeActions.deleteCanvas(c.id))
                },
            )
        }
    }
}

// ---------------- Home tab ----------------

@Composable
private fun HomeTabContent(
    backdrop: Backdrop,
    snapshot: NativeHomeSnapshot,
    onUiAction: (JSONObject) -> Unit,
    onSwitchTab: (Int) -> Unit,
    onShowMore: () -> Unit,
    onCanvasMore: (NativeCanvasSummary) -> Unit,
) {
    val scroll = rememberScrollState()
    var promptsExpanded by remember { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(scroll)
            .statusBarsPadding()
            .padding(horizontal = 16.dp)
            .padding(bottom = 130.dp),
    ) {
        Spacer(Modifier.height(8.dp))

        // ---- top header ----
        Row(verticalAlignment = Alignment.CenterVertically) {
            AppIconBadge(40.dp, 12.dp)
            Spacer(Modifier.width(9.dp))
            Column(Modifier.weight(1f)) {
                BasicText(
                    "Muse无限画布",
                    style = TextStyle(color = Ink, fontSize = 16.sp, fontWeight = FontWeight.Bold),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                BasicText(
                    "液态玻璃首页 · v${snapshot.appVersion}",
                    style = TinyStyle,
                    maxLines = 1,
                )
            }
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.openWatermarkModal()) },
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp),
            ) {
                GlassIcon(GlassIconKind.Download, 14.dp, Ink)
                Spacer(Modifier.width(4.dp))
                BasicText("去水印", style = TextStyle(color = Ink, fontSize = 12.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
            Spacer(Modifier.width(6.dp))
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onSwitchTab(1) },
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp),
            ) {
                GlassIcon(GlassIconKind.Search, 14.dp, Ink)
                Spacer(Modifier.width(4.dp))
                BasicText("搜索", style = TextStyle(color = Ink, fontSize = 12.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
            Spacer(Modifier.width(6.dp))
            GlassPillButton(
                backdrop = backdrop,
                onClick = onShowMore,
                contentPadding = PaddingValues(9.dp),
            ) {
                GlassIcon(GlassIconKind.More, 16.dp, Ink)
            }
        }

        Spacer(Modifier.height(16.dp))

        // ---- hero glass CTA ----
        GlassCard(
            backdrop = backdrop,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedRectangle(32.dp, RoundedCornerStyle.Continuous),
            surfaceAlpha = 0.28f,
            onClick = { onUiAction(NativeHomeActions.createCanvas()) },
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 20.dp),
        ) {
            Column(
                Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier
                        .size(58.dp)
                        .shadow(14.dp, Capsule(), ambientColor = Color(0x440F7AF5), spotColor = Color(0x440F7AF5))
                        .background(
                            Brush.linearGradient(listOf(Color(0xFF59B4FF), Color(0xFF0F7AF5))),
                            Capsule(),
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    GlassIcon(GlassIconKind.Plus, 28.dp, Color.White)
                }
                Spacer(Modifier.height(12.dp))
                BasicText(
                    "新建画布",
                    style = TextStyle(color = Ink, fontSize = 20.sp, fontWeight = FontWeight.Bold),
                )
                Spacer(Modifier.height(4.dp))
                BasicText(
                    "从空白画布开始 · 或在下方一键去水印 / 精选提示词开始创作",
                    style = SubStyle,
                    maxLines = 2,
                )
            }
        }

        Spacer(Modifier.height(10.dp))
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.openWatermarkModal()) },
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
            ) {
                GlassIcon(GlassIconKind.Download, 15.dp, Ink)
                Spacer(Modifier.width(6.dp))
                BasicText("去水印下载", style = TextStyle(color = Ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
            Box(
                Modifier
                    .weight(1f)
                    .drawBackdrop(
                        backdrop = backdrop,
                        shape = { Capsule() },
                        effects = {
                            vibrancy()
                            blur(4.dp.toPx())
                            lens(12.dp.toPx(), 22.dp.toPx())
                        },
                        highlight = { Highlight.Default.copy(alpha = 0.5f) },
                        shadow = null,
                        onDrawSurface = { drawRect(Color(0xFF6CC4FF).copy(alpha = 0.28f)) },
                    )
                    .padding(horizontal = 10.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                BasicText(
                    "Muse Video 2 · 30s 音画同步",
                    style = TextStyle(color = Color(0xFF0B4F8A), fontSize = 11.sp, fontWeight = FontWeight.Bold),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }

        // ---- 创作精选 ----
        Spacer(Modifier.height(20.dp))
        SectionHeader(
            title = "创作精选",
            subtitle = "只收视频和图片提示词 · 点一张打开提示词",
            actionLabel = if (promptsExpanded) "收起" else "全部 ${snapshot.prompts.size} 张 →",
            onAction = { promptsExpanded = !promptsExpanded },
        )
        Spacer(Modifier.height(10.dp))
        val shownPrompts = if (promptsExpanded) snapshot.prompts else snapshot.prompts.take(6)
        if (shownPrompts.isEmpty()) {
            EmptyGlassCard("提示词加载中…")
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                shownPrompts.chunked(2).forEach { pair ->
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        pair.forEach { prompt ->
                            PromptCard(
                                backdrop = backdrop,
                                prompt = prompt,
                                modifier = Modifier.weight(1f),
                                onClick = { onUiAction(NativeHomeActions.openPrompt(prompt.id)) },
                            )
                        }
                        if (pair.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }

        // ---- 最近画布 ----
        Spacer(Modifier.height(20.dp))
        SectionHeader(
            title = "最近画布",
            subtitle = "来自 WebView localStore 的真实项目",
            actionLabel = "全部 ${snapshot.canvases.size} 个 →",
            onAction = { onSwitchTab(1) },
        )
        Spacer(Modifier.height(10.dp))
        if (snapshot.canvases.isEmpty()) {
            EmptyGlassCard("还没有画布，点上面「新建画布」开始创作")
        } else {
            Row(
                Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                snapshot.canvases.take(10).forEach { canvas ->
                    RecentCanvasCard(
                        backdrop = backdrop,
                        canvas = canvas,
                        onOpen = { onUiAction(NativeHomeActions.openCanvas(canvas.id)) },
                        onMore = { onCanvasMore(canvas) },
                    )
                }
            }
        }
    }
}

@Composable
private fun PromptCard(
    backdrop: Backdrop,
    prompt: NativePrompt,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val shape = RoundedRectangle(22.dp, RoundedCornerStyle.Continuous)
    val clipShape = RoundedCornerShape(22.dp)
    val cover = rememberCover(prompt.cover)
    GlassCard(
        backdrop = backdrop,
        modifier = modifier.aspectRatio(3f / 4f),
        shape = shape,
        surfaceAlpha = 0.22f,
        onClick = onClick,
        contentPadding = PaddingValues(0.dp),
        blurRadius = 3.dp,
        refractionHeight = 12.dp,
        refractionAmount = 24.dp,
    ) {
        Box(Modifier.fillMaxSize().clip(clipShape)) {
            if (cover != null) {
                Image(
                    bitmap = cover,
                    contentDescription = prompt.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(
                            Brush.linearGradient(
                                listOf(Color(0xFF8FD0FF), Color(0xFFC7B9FF), Color(0xFFFFD1E8)),
                            ),
                        ),
                )
            }
            // Bottom scrim.
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(130.dp)
                    .align(Alignment.BottomCenter)
                    .background(
                        Brush.verticalGradient(
                            listOf(Color.Transparent, Color(0xB3071A2E), Color(0xE0071A2E)),
                        ),
                    ),
            )
            // Kind badge.
            Box(
                Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp)
                    .background(Color(0x99071A2E), Capsule())
                    .padding(horizontal = 8.dp, vertical = 4.dp),
            ) {
                BasicText(
                    if (prompt.kind == "video") "视频提示词" else "图片提示词",
                    style = TextStyle(color = Color.White.copy(alpha = 0.92f), fontSize = 9.sp, fontWeight = FontWeight.SemiBold),
                    maxLines = 1,
                )
            }
            if (prompt.hasVideo) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp)
                        .size(28.dp)
                        .background(Color(0x66071A2E), Capsule()),
                    contentAlignment = Alignment.Center,
                ) {
                    GlassIcon(GlassIconKind.Video, 14.dp, Color.White)
                }
            }
            Column(
                Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 10.dp),
            ) {
                BasicText(
                    prompt.title,
                    style = TextStyle(color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold, lineHeight = 18.sp),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(2.dp))
                BasicText(
                    prompt.subtitle,
                    style = TextStyle(color = Color.White.copy(alpha = 0.78f), fontSize = 10.5.sp, lineHeight = 14.sp),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun RecentCanvasCard(
    backdrop: Backdrop,
    canvas: NativeCanvasSummary,
    onOpen: () -> Unit,
    onMore: () -> Unit,
) {
    GlassCard(
        backdrop = backdrop,
        modifier = Modifier.width(156.dp).height(108.dp),
        shape = RoundedRectangle(24.dp, RoundedCornerStyle.Continuous),
        surfaceAlpha = 0.30f,
        onClick = onOpen,
        onLongClick = onMore,
        contentPadding = PaddingValues(12.dp),
    ) {
        Column(Modifier.fillMaxSize()) {
            Row(verticalAlignment = Alignment.Top) {
                BasicText(
                    canvas.title,
                    modifier = Modifier.weight(1f),
                    style = TextStyle(color = Ink, fontSize = 13.5.sp, fontWeight = FontWeight.Bold, lineHeight = 17.sp),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Box(
                    Modifier
                        .size(28.dp)
                        .clip(Capsule())
                        .clickable(onClick = onMore),
                    contentAlignment = Alignment.Center,
                ) {
                    GlassIcon(GlassIconKind.More, 15.dp, InkSoft)
                }
            }
            Spacer(Modifier.weight(1f))
            BasicText(
                "${canvas.nodeCount} 节点 · ${canvas.edgeCount} 连线",
                style = TextStyle(color = InkSoft, fontSize = 10.5.sp, fontWeight = FontWeight.Medium),
                maxLines = 1,
            )
            BasicText(
                formatTime(canvas.updatedAt),
                style = TinyStyle,
                maxLines = 1,
            )
        }
    }
}

// ---------------- Canvas tab ----------------

@Composable
private fun CanvasTabContent(
    backdrop: Backdrop,
    snapshot: NativeHomeSnapshot,
    query: String,
    onQueryChange: (String) -> Unit,
    onUiAction: (JSONObject) -> Unit,
    onRename: (NativeCanvasSummary) -> Unit,
    onDelete: (NativeCanvasSummary) -> Unit,
) {
    val scroll = rememberScrollState()
    val totalNodes = snapshot.canvases.sumOf { it.nodeCount }
    val totalEdges = snapshot.canvases.sumOf { it.edgeCount }
    val filtered = snapshot.canvases.filter {
        query.isBlank() || it.title.lowercase().contains(query.trim().lowercase())
    }
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(scroll)
            .statusBarsPadding()
            .padding(horizontal = 16.dp)
            .padding(bottom = 130.dp),
    ) {
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                BasicText("画布", style = TitleStyle)
                BasicText(
                    "画布库 ${snapshot.canvases.size} 张 · $totalNodes 节点 · $totalEdges 连线",
                    style = TinyStyle,
                    maxLines = 1,
                )
            }
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.createCanvas()) },
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
            ) {
                GlassIcon(GlassIconKind.Plus, 15.dp, AccentBlue)
                Spacer(Modifier.width(5.dp))
                BasicText("新建画布", style = TextStyle(color = AccentBlue, fontSize = 13.sp, fontWeight = FontWeight.Bold), maxLines = 1)
            }
        }

        Spacer(Modifier.height(14.dp))

        // Glass search bar.
        Box(
            Modifier
                .fillMaxWidth()
                .drawBackdrop(
                    backdrop = backdrop,
                    shape = { RoundedRectangle(22.dp, RoundedCornerStyle.Continuous) },
                    effects = {
                        vibrancy()
                        blur(4.dp.toPx())
                        lens(14.dp.toPx(), 28.dp.toPx())
                    },
                    highlight = { Highlight.Default.copy(alpha = 0.55f) },
                    shadow = {
                        Shadow(radius = 12.dp, offset = DpOffset(0.dp, 5.dp), color = GlassShadowColor, alpha = 0.5f)
                    },
                    onDrawSurface = { drawRect(Color.White.copy(alpha = 0.32f)) },
                )
                .padding(horizontal = 14.dp, vertical = 11.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                GlassIcon(GlassIconKind.Search, 16.dp, InkSoft)
                Spacer(Modifier.width(8.dp))
                BasicTextField(
                    value = query,
                    onValueChange = onQueryChange,
                    singleLine = true,
                    textStyle = TextStyle(color = Ink, fontSize = 14.sp),
                    cursorBrush = SolidColor(AccentBlue),
                    modifier = Modifier.weight(1f),
                    decorationBox = { inner ->
                        Box(Modifier.fillMaxWidth()) {
                            if (query.isEmpty()) {
                                BasicText("搜索画布…", style = TextStyle(color = InkFaint, fontSize = 14.sp))
                            }
                            inner()
                        }
                    },
                )
                if (query.isNotEmpty()) {
                    Box(
                        Modifier
                            .size(24.dp)
                            .clip(Capsule())
                            .clickable { onQueryChange("") },
                        contentAlignment = Alignment.Center,
                    ) {
                        GlassIcon(GlassIconKind.Close, 13.dp, InkSoft)
                    }
                }
            }
        }

        Spacer(Modifier.height(10.dp))
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.createCanvas()) },
                modifier = Modifier.weight(1f),
            ) {
                GlassIcon(GlassIconKind.Plus, 14.dp, Ink)
                Spacer(Modifier.width(4.dp))
                BasicText("新建画布", style = TextStyle(color = Ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.openBackupExport()) },
                modifier = Modifier.weight(1f),
            ) {
                GlassIcon(GlassIconKind.Download, 14.dp, Ink)
                Spacer(Modifier.width(4.dp))
                BasicText("导出备份", style = TextStyle(color = Ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.openBackupImport()) },
                modifier = Modifier.weight(1f),
            ) {
                GlassIcon(GlassIconKind.Refresh, 14.dp, Ink)
                Spacer(Modifier.width(4.dp))
                BasicText("导入备份", style = TextStyle(color = Ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
        }

        Spacer(Modifier.height(14.dp))
        if (filtered.isEmpty()) {
            EmptyGlassCard(
                if (snapshot.canvases.isEmpty()) "还没有画布，点「新建画布」开始创作" else "没有找到匹配「$query」的画布",
            )
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                filtered.forEach { canvas ->
                    CanvasRowCard(
                        backdrop = backdrop,
                        canvas = canvas,
                        onOpen = { onUiAction(NativeHomeActions.openCanvas(canvas.id)) },
                        onRename = { onRename(canvas) },
                        onDelete = { onDelete(canvas) },
                    )
                }
            }
        }
    }
}

@Composable
private fun CanvasRowCard(
    backdrop: Backdrop,
    canvas: NativeCanvasSummary,
    onOpen: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
) {
    GlassCard(
        backdrop = backdrop,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedRectangle(24.dp, RoundedCornerStyle.Continuous),
        surfaceAlpha = 0.30f,
        onClick = onOpen,
        contentPadding = PaddingValues(14.dp),
    ) {
        Column(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .size(38.dp)
                        .background(Color(0x334AA8FF), Capsule()),
                    contentAlignment = Alignment.Center,
                ) {
                    GlassIcon(GlassIconKind.Canvas, 18.dp, AccentBlue)
                }
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    BasicText(
                        canvas.title,
                        style = CardTitleStyle,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    BasicText(
                        "${canvas.nodeCount} 节点 · ${canvas.edgeCount} 连线 · ${formatTime(canvas.updatedAt)}",
                        style = TinyStyle,
                        maxLines = 1,
                    )
                }
                GlassPillButton(
                    backdrop = backdrop,
                    onClick = onOpen,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 7.dp),
                ) {
                    BasicText("打开画布", style = TextStyle(color = AccentBlue, fontSize = 11.5.sp, fontWeight = FontWeight.Bold), maxLines = 1)
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                GlassPillButton(
                    backdrop = backdrop,
                    onClick = onRename,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    GlassIcon(GlassIconKind.Edit, 12.dp, InkSoft)
                    Spacer(Modifier.width(4.dp))
                    BasicText("重命名", style = TextStyle(color = Ink, fontSize = 11.5.sp, fontWeight = FontWeight.Medium), maxLines = 1)
                }
                GlassPillButton(
                    backdrop = backdrop,
                    onClick = onDelete,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    GlassIcon(GlassIconKind.Trash, 12.dp, AccentRed)
                    Spacer(Modifier.width(4.dp))
                    BasicText("删除", style = TextStyle(color = AccentRed, fontSize = 11.5.sp, fontWeight = FontWeight.Medium), maxLines = 1)
                }
            }
        }
    }
}

// ---------------- Settings tab ----------------

@Composable
private fun SettingsTabContent(
    backdrop: Backdrop,
    snapshot: NativeHomeSnapshot,
    keepAliveOn: Boolean,
    batteryExempt: Boolean,
    onUiAction: (JSONObject) -> Unit,
) {
    val scroll = rememberScrollState()
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(scroll)
            .statusBarsPadding()
            .padding(horizontal = 16.dp)
            .padding(bottom = 130.dp),
    ) {
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            AppIconBadge(42.dp, 12.dp)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                BasicText("设置", style = TitleStyle)
                BasicText("原生液态玻璃 · v${snapshot.appVersion}（${snapshot.versionCode}）", style = TinyStyle, maxLines = 1)
            }
        }

        Spacer(Modifier.height(14.dp))

        // ---- Muse 账号池 ----
        SettingsCard(
            backdrop = backdrop,
            icon = GlassIconKind.Cloud,
            iconTint = AccentBlue,
            title = "Muse 账号池",
            subtitle = buildString {
                append("可用 ${snapshot.accountsSummary.available} / 共 ${snapshot.accountsSummary.total}")
                if (snapshot.accountsSummary.activeLabel.isNotBlank()) {
                    append(" · 当前：${snapshot.accountsSummary.activeLabel}")
                }
            },
            trailing = {
                StatusBadge(
                    text = "${snapshot.accountsSummary.available}/${snapshot.accountsSummary.total}",
                    color = if (snapshot.accountsSummary.available > 0) AccentMint else AccentAmber,
                )
            },
            onClick = { onUiAction(NativeHomeActions.openAccountPool()) },
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                BasicText(
                    snapshot.accountsSummary.quotaLabel.ifBlank { "点击刷新额度" },
                    style = SubStyle,
                    modifier = Modifier.weight(1f),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                GlassPillButton(
                    backdrop = backdrop,
                    onClick = { onUiAction(NativeHomeActions.refreshQuotas()) },
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    GlassIcon(GlassIconKind.Refresh, 12.dp, AccentBlue)
                    Spacer(Modifier.width(4.dp))
                    BasicText("刷新额度", style = TextStyle(color = AccentBlue, fontSize = 11.5.sp, fontWeight = FontWeight.Bold), maxLines = 1)
                }
            }
        }

        Spacer(Modifier.height(10.dp))

        // ---- 直连模式 ----
        SettingsCard(
            backdrop = backdrop,
            icon = GlassIconKind.Bolt,
            iconTint = if (snapshot.directStatus.ready) AccentMint else InkFaint,
            title = "直连模式",
            subtitle = snapshot.directStatus.detail.ifBlank { "未登录 Muse.ai" },
            trailing = {
                StatusBadge(
                    text = snapshot.directStatus.label,
                    color = if (snapshot.directStatus.ready) AccentMint else AccentAmber,
                )
            },
            onClick = { onUiAction(NativeHomeActions.openSettingsSection("direct")) },
        )

        Spacer(Modifier.height(10.dp))

        // ---- 后台保活（直接调用原生 KeepAliveService / 电池白名单）----
        SettingsCard(
            backdrop = backdrop,
            icon = GlassIconKind.Bell,
            iconTint = AccentAmber,
            title = "后台保活",
            subtitle = if (keepAliveOn) "已开启 · 切到后台也会继续生成" else "未开启 · 切到后台可能暂停生成",
            trailing = {
                GlassSwitch(
                    checked = keepAliveOn,
                    onCheckedChange = { enabled ->
                        onUiAction(JSONObject().put("type", "toggleKeepAlive").put("enabled", enabled))
                    },
                )
            },
        ) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .clickable { onUiAction(JSONObject().put("type", "requestBatteryWhitelist")) }
                    .padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GlassIcon(GlassIconKind.Battery, 15.dp, InkSoft)
                Spacer(Modifier.width(6.dp))
                Column(Modifier.weight(1f)) {
                    BasicText("电池优化白名单", style = TextStyle(color = Ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold))
                    BasicText(
                        if (batteryExempt) "已加入白名单 · 后台更稳" else "未加入 · 点此去系统设置允许后台运行",
                        style = TinyStyle,
                        maxLines = 2,
                    )
                }
                GlassIcon(GlassIconKind.ChevronRight, 15.dp, InkFaint)
            }
        }

        Spacer(Modifier.height(10.dp))

        // ---- 授权状态 / 卡密 ----
        SettingsCard(
            backdrop = backdrop,
            icon = GlassIconKind.Shield,
            iconTint = if (snapshot.license.unlocked) AccentMint else AccentAmber,
            title = "授权状态 / 卡密",
            subtitle = buildString {
                append(snapshot.license.statusLabel)
                if (snapshot.license.planLabel.isNotBlank()) append(" · ${snapshot.license.planLabel}")
                append(" · 卡密 ${snapshot.license.maskedKey} · 设备码 ${snapshot.license.maskedDevice}")
            },
            trailing = {
                StatusBadge(
                    text = if (snapshot.license.unlocked) "已授权" else "需激活",
                    color = if (snapshot.license.unlocked) AccentMint else AccentAmber,
                )
            },
            onClick = { onUiAction(NativeHomeActions.openSettingsSection("license")) },
        )

        Spacer(Modifier.height(10.dp))

        // ---- 检查更新 / 版本 ----
        SettingsCard(
            backdrop = backdrop,
            icon = GlassIconKind.Download,
            iconTint = AccentBlue,
            title = "检查更新",
            subtitle = "Muse无限画布 v${snapshot.appVersion}（${snapshot.versionCode}）· 应用内安装",
            trailing = {
                GlassPillButton(
                    backdrop = backdrop,
                    onClick = { onUiAction(JSONObject().put("type", "checkUpdate")) },
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    BasicText("检查", style = TextStyle(color = AccentBlue, fontSize = 11.5.sp, fontWeight = FontWeight.Bold), maxLines = 1)
                }
            },
        )

        Spacer(Modifier.height(10.dp))

        // ---- 更多 ----
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.openBackupExport()) },
                modifier = Modifier.weight(1f),
            ) {
                GlassIcon(GlassIconKind.Download, 14.dp, Ink)
                Spacer(Modifier.width(4.dp))
                BasicText("导出备份", style = TextStyle(color = Ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
            GlassPillButton(
                backdrop = backdrop,
                onClick = { onUiAction(NativeHomeActions.openSettingsSection("backend")) },
                modifier = Modifier.weight(1f),
            ) {
                GlassIcon(GlassIconKind.Settings, 14.dp, Ink)
                Spacer(Modifier.width(4.dp))
                BasicText("后端设置", style = TextStyle(color = Ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
            }
        }
    }
}

@Composable
private fun SettingsCard(
    backdrop: Backdrop,
    icon: GlassIconKind,
    iconTint: Color,
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
    trailing: @Composable (() -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    extra: (@Composable () -> Unit)? = null,
) {
    GlassCard(
        backdrop = backdrop,
        modifier = modifier.fillMaxWidth(),
        shape = RoundedRectangle(24.dp, RoundedCornerStyle.Continuous),
        surfaceAlpha = 0.30f,
        onClick = onClick,
        contentPadding = PaddingValues(14.dp),
    ) {
        Column(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .size(38.dp)
                        .background(iconTint.copy(alpha = 0.16f), Capsule()),
                    contentAlignment = Alignment.Center,
                ) {
                    GlassIcon(icon, 18.dp, iconTint)
                }
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    BasicText(title, style = CardTitleStyle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    BasicText(subtitle, style = TinyStyle, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                if (trailing != null) {
                    Spacer(Modifier.width(8.dp))
                    trailing()
                }
            }
            if (extra != null) {
                Spacer(Modifier.height(8.dp))
                extra()
            }
        }
    }
}

@Composable
private fun StatusBadge(text: String, color: Color) {
    Box(
        Modifier
            .background(color.copy(alpha = 0.16f), Capsule())
            .padding(horizontal = 8.dp, vertical = 4.dp),
    ) {
        BasicText(
            text,
            style = TextStyle(color = color, fontSize = 10.5.sp, fontWeight = FontWeight.Bold),
            maxLines = 1,
        )
    }
}

@Composable
private fun GlassSwitch(checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val thumb by animateFloatAsState(
        targetValue = if (checked) 1f else 0f,
        animationSpec = spring(dampingRatio = 0.65f, stiffness = 500f),
        label = "switchThumb",
    )
    Box(
        Modifier
            .size(width = 50.dp, height = 30.dp)
            .clip(Capsule())
            .background(
                if (checked) Brush.linearGradient(listOf(Color(0xFF59B4FF), Color(0xFF0F7AF5)))
                else Brush.linearGradient(listOf(Color(0x557890A8), Color(0x557890A8))),
                Capsule(),
            )
            .clickable { onCheckedChange(!checked) }
            .padding(3.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(
            Modifier
                .padding(start = (thumb * 20f).dp)
                .size(24.dp)
                .shadow(6.dp, Capsule())
                .background(Color.White, Capsule())
                .drawBehind {
                    if (checked) {
                        drawCircle(AccentBlue.copy(alpha = 0.5f), radius = 3.dp.toPx())
                    }
                },
        )
    }
}

// ---------------- dialogs / sheets ----------------

@Composable
private fun NativeSheetDialog(
    onDismiss: () -> Unit,
    content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color(0x40102030))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss,
                )
                .navigationBarsPadding()
                .padding(16.dp),
            contentAlignment = Alignment.BottomCenter,
        ) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .widthIn(max = 480.dp)
                    .glassPanel(Color.White.copy(alpha = 0.94f), RoundedCornerShape(28.dp))
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {},
                    )
                    .padding(16.dp),
                content = content,
            )
        }
    }
}

@Composable
private fun SheetTitle(title: String) {
    BasicText(
        title,
        modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp),
        style = TextStyle(color = Ink, fontSize = 15.sp, fontWeight = FontWeight.Bold),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
    Spacer(Modifier.height(6.dp))
}

@Composable
private fun SheetRow(
    title: String,
    icon: GlassIconKind,
    subtitle: String,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    val tint = if (destructive) AccentRed else Ink
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(34.dp)
                .background(tint.copy(alpha = 0.10f), Capsule()),
            contentAlignment = Alignment.Center,
        ) {
            GlassIcon(icon, 16.dp, tint)
        }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            BasicText(title, style = TextStyle(color = tint, fontSize = 14.sp, fontWeight = FontWeight.SemiBold))
            BasicText(subtitle, style = TinyStyle, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        GlassIcon(GlassIconKind.ChevronRight, 15.dp, InkFaint)
    }
}

@Composable
private fun RenameCanvasDialog(
    initial: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var value by remember(initial) { mutableStateOf(initial) }
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color(0x40102030))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss,
                )
                .padding(20.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .widthIn(max = 420.dp)
                    .glassPanel(Color.White.copy(alpha = 0.95f), RoundedCornerShape(26.dp))
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {},
                    )
                    .padding(18.dp),
            ) {
                BasicText("重命名画布", style = TextStyle(color = Ink, fontSize = 16.sp, fontWeight = FontWeight.Bold))
                Spacer(Modifier.height(12.dp))
                Box(
                    Modifier
                        .fillMaxWidth()
                        .background(Color(0xFFEAF4FF), RoundedCornerShape(14.dp))
                        .padding(horizontal = 12.dp, vertical = 12.dp),
                ) {
                    BasicTextField(
                        value = value,
                        onValueChange = { value = it.take(120) },
                        singleLine = true,
                        textStyle = TextStyle(color = Ink, fontSize = 15.sp),
                        cursorBrush = SolidColor(AccentBlue),
                        modifier = Modifier.fillMaxWidth(),
                        decorationBox = { inner ->
                            Box(Modifier.fillMaxWidth()) {
                                if (value.isEmpty()) {
                                    BasicText("输入新的画布名称", style = TextStyle(color = InkFaint, fontSize = 15.sp))
                                }
                                inner()
                            }
                        },
                    )
                }
                Spacer(Modifier.height(14.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SheetButton(
                        text = "取消",
                        primary = false,
                        modifier = Modifier.weight(1f),
                        onClick = onDismiss,
                    )
                    SheetButton(
                        text = "保存",
                        primary = true,
                        enabled = value.trim().isNotEmpty(),
                        modifier = Modifier.weight(1f),
                        onClick = { onConfirm(value.trim()) },
                    )
                }
            }
        }
    }
}

@Composable
private fun ConfirmDeleteDialog(
    title: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color(0x40102030))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss,
                )
                .padding(20.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .widthIn(max = 420.dp)
                    .glassPanel(Color.White.copy(alpha = 0.95f), RoundedCornerShape(26.dp))
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {},
                    )
                    .padding(18.dp),
            ) {
                BasicText("删除画布？", style = TextStyle(color = Ink, fontSize = 16.sp, fontWeight = FontWeight.Bold))
                Spacer(Modifier.height(8.dp))
                BasicText("「$title」会从本机移除，无法恢复。", style = SubStyle)
                Spacer(Modifier.height(16.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SheetButton(
                        text = "取消",
                        primary = false,
                        modifier = Modifier.weight(1f),
                        onClick = onDismiss,
                    )
                    SheetButton(
                        text = "删除",
                        primary = true,
                        destructive = true,
                        modifier = Modifier.weight(1f),
                        onClick = onConfirm,
                    )
                }
            }
        }
    }
}

@Composable
private fun SheetButton(
    text: String,
    primary: Boolean,
    modifier: Modifier = Modifier,
    destructive: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val bg = when {
        destructive -> AccentRed
        primary -> AccentBlue
        else -> Color(0xFFEAF4FF)
    }
    val fg = if (primary || destructive) Color.White else Ink
    Box(
        modifier
            .clip(Capsule())
            .background(if (enabled) bg else bg.copy(alpha = 0.45f), Capsule())
            .clickable(enabled = enabled, onClick = onClick)
            .padding(vertical = 11.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(text, style = TextStyle(color = fg, fontSize = 14.sp, fontWeight = FontWeight.Bold), maxLines = 1)
    }
}
