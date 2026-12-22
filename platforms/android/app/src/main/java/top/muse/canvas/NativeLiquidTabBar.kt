// v0.9.5 — Native Android AGSL "Liquid Glass" bottom tab bar.
// v0.9.6 — ultra-clear transparent glass (top 0x14FFFFFF → 0x05FFFFFF →
// 0x0DFFFFFF, ~8%→2%→5% white) so the page behind shows through cleanly while
// keeping the AGSL refraction, rainbow chromatic rim, specular highlight and
// the crisp active droplet lens pill.
//
// Implements the Kyant Backdrop 2.0.1 architecture (Apache-2.0, see attribution
// below) as a lightweight, zero-dependency native View overlay:
//   • AGSL `RuntimeShader` refraction WITH chromatic dispersion
//     (RoundedRectRefractionWithDispersionShaderString, verbatim from Backdrop)
//   • Real backdrop pixels: the WebView region directly behind the bar is
//     captured with PixelCopy (API 26+) into a small Bitmap and sampled by the
//     AGSL `content` shader input through a BitmapShader — real, live
//     refraction of the page content (cards, images, text) behind the glass.
//   • Ultra-clear, non-frosted transparent glass (v0.9.6: 底部Tab背景透明化):
//     NO blur, only vibrancy (saturation) + lens refraction + chromatic
//     dispersion rim + bright specular highlight + very light white tint
//     (top ~8% → middle ~2% → bottom ~5%).
//   • Damped spring drag physics (DampedDragAnimation values: value spring
//     stiffness 1000 / ratio 1.0, press 1000/1.0, scaleX 250/0.6, scaleY
//     250/0.7, velocity 300/0.5, panel offset 300/1.0; pressedScale 78/56).
//   • API < 33 (or if a device rejects the AGSL shader) falls back gracefully
//     to a crisp translucent glass capsule + the same spring drag physics.
//
// The bar is hosted in a non-focusable PopupWindow sized exactly to the
// capsule (plus a small shadow pad) so PixelCopy of the Activity window only
// sees the WebView (not the bar itself) and touches outside the bar still
// reach the page.
//
// AGSL shaders below are taken from Backdrop 2.0.1
// (https://github.com/Kyant0/AndroidLiquidGlass, Apache License 2.0,
// Copyright 2025 Kyant). The SDF / refraction / dispersion / highlight
// shader sources are kept verbatim so they behave exactly like the library.

package top.muse.canvas

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Choreographer
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import android.widget.PopupWindow
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sign
import kotlin.math.sin
import kotlin.math.sqrt

/** One tab shown in the native bar. `id` matches the Home Page tab ids. */
data class LiquidTabItem(val id: String, val label: String)

val LIQUID_DEFAULT_TABS = listOf(
    LiquidTabItem("home", "首页"),
    LiquidTabItem("works", "作品"),
    LiquidTabItem("skills", "技能"),
    LiquidTabItem("me", "我的"),
)

/**
 * Owns the PopupWindow, the live backdrop capture (PixelCopy) and the JS bridge
 * plumbing for the native Liquid Glass tab bar. All methods must be called on
 * the main thread except the constructor fields marked @Volatile.
 */
class NativeLiquidTabBarController(
    private val activity: Activity,
    private val root: FrameLayout,
    private val webView: WebView,
) {
    private val density = activity.resources.displayMetrics.density
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile private var available = true
    private var attached = false
    private var hostResumed = true
    private var webVisible = false
    private var imeOpen = false
    private var isShown = false

    private var barView: LiquidTabBarView? = null
    private var popup: PopupWindow? = null

    private var items: List<LiquidTabItem> = LIQUID_DEFAULT_TABS
    private var selectedId: String = LIQUID_DEFAULT_TABS.first().id

    // Popup offset from Gravity.BOTTOM|CENTER_HORIZONTAL, corrected once after
    // showing by measuring the real on-screen window placement (works whether
    // the OEM lays popup windows out inside or outside the system bars).
    private var xOff = 0
    private var yOff = 0

    private val canUseAglsInitially = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
    private var aglUsable = canUseAglsInitially
    private var captureFailures = 0

    // Backdrop capture (double-buffered bitmap swap, main thread only).
    private var captureBuffer: Bitmap? = null
    private var drawBuffer: Bitmap? = null
    private var captureInFlight = false
    private var capturePending = false
    private var captureScheduled = false
    private var lastCaptureAt = 0L

    private val captureThrottleMs = 70L
    private val captureRunnable = Runnable {
        captureScheduled = false
        performCapture()
    }
    private val idleRefreshRunnable = object : Runnable {
        override fun run() {
            if (isShown) {
                requestBackdropRefresh(force = true)
                mainHandler.postDelayed(this, 1100L)
            }
        }
    }

    private val layoutChanged = View.OnLayoutChangeListener { _, l, t, r, b, ol, ot, oright, obottom ->
        if (r - l != oright - ol || b - t != obottom - ot) onRootMetricsChanged()
    }
    private val globalLayout = ViewTreeObserver.OnGlobalLayoutListener { refreshImeState() }

    // ---------------------------------------------------------------- public

    fun isAvailable(): Boolean = available

    /** Called from root.post { } AFTER setContentView(root) (v0.9.1 lesson). */
    fun attach() {
        if (attached) return
        attached = true
        runCatching {
            val view = LiquidTabBarView(activity).apply {
                setItems(LIQUID_DEFAULT_TABS, preferredId = selectedId)
                onTabSelected = { id -> handleNativeTabSelected(id) }
                onInteraction = { scheduleBackdropRefresh() }
                onGeometryChanged = {
                    if (isShown) {
                        post {
                            correctPopupPosition()
                            scheduleBackdropRefresh(delayMs = 40L)
                        }
                    }
                }
            }
            barView = view
            root.addOnLayoutChangeListener(layoutChanged)
            root.viewTreeObserver.addOnGlobalLayoutListener(globalLayout)
            applyMetrics()
            refreshImeState()
            updateVisibility()
        }
    }

    fun onHostResume() {
        hostResumed = true
        updateVisibility()
    }

    fun onHostPause() {
        hostResumed = false
        updateVisibility()
    }

    fun destroy() {
        runCatching { hideBar() }
        attached = false
        available = false
        runCatching { root.removeOnLayoutChangeListener(layoutChanged) }
        runCatching { root.viewTreeObserver.removeOnGlobalLayoutListener(globalLayout) }
        mainHandler.removeCallbacksAndMessages(null)
        captureBuffer = null
        drawBuffer = null
        barView = null
        popup = null
    }

    fun setVisible(visible: Boolean) {
        if (webVisible == visible) return
        webVisible = visible
        updateVisibility()
    }

    fun setSelectedIndex(index: Int) {
        val view = barView ?: return
        view.setSelectedIndexFromHost(index)
        selectedId = view.selectedId()
        // New tab content is painted; refresh the backdrop behind the bar soon.
        scheduleBackdropRefresh(delayMs = 140L)
    }

    fun setItemsJson(json: String) {
        try {
            val arr = JSONArray(json)
            val parsed = ArrayList<LiquidTabItem>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id", "").trim()
                val label = o.optString("label", "").trim()
                if (id.isNotEmpty() && label.isNotEmpty()) parsed.add(LiquidTabItem(id, label))
            }
            if (parsed.isEmpty()) return
            items = parsed
            val view = barView ?: return
            view.setItems(parsed, preferredId = selectedId)
            selectedId = view.selectedId()
            applyMetrics()
        } catch (_: Exception) {
            // Keep the built-in four tabs if the payload is malformed.
        }
    }

    /** JS scroll hook -> throttled backdrop re-capture. */
    fun notifyScroll() {
        scheduleBackdropRefresh()
    }

    // ----------------------------------------------------------- visibility

    private fun setImeOpen(open: Boolean) {
        if (imeOpen == open) return
        imeOpen = open
        updateVisibility()
    }

    private fun refreshImeState() {
        val compat = runCatching { ViewCompat.getRootWindowInsets(root) }.getOrNull()
        val visible = compat?.isVisible(WindowInsetsCompat.Type.ime()) ?: false
        setImeOpen(visible)
    }

    private fun updateVisibility() {
        val shouldShow = attached && hostResumed && webVisible && !imeOpen
        if (shouldShow && !isShown) showBar()
        else if (!shouldShow && isShown) hideBar()
        else if (shouldShow && isShown) correctPopupPositionIfAttached()
    }

    private fun correctPopupPositionIfAttached() {
        if (!isShown) return
        val view = barView ?: return
        if (view.isAttachedToWindow) correctPopupPosition()
    }

    private fun computeViewSize(): Pair<Int, Int> {
        val rootW = if (root.width > 0) root.width else activity.resources.displayMetrics.widthPixels
        val maxCapsuleW = (322f * density).toInt() // 4 × 78dp tabs + 10dp padding
        val sideMargin = (12f * density).toInt()
        val capsuleW = max((160f * density).toInt(), min(maxCapsuleW, rootW - sideMargin * 2))
        val capsuleH = (LiquidTabBarView.CAPSULE_HEIGHT_DP * density).toInt()
        val viewW = capsuleW + (2f * LiquidTabBarView.SHADOW_PAD_H_DP * density).toInt()
        val viewH = capsuleH + ((LiquidTabBarView.SHADOW_PAD_TOP_DP + LiquidTabBarView.SHADOW_PAD_BOTTOM_DP) * density).toInt()
        return viewW to viewH
    }

    private fun applyMetrics() {
        val view = barView ?: return
        val (w, h) = computeViewSize()
        val pop = popup
        if (isShown && pop != null) {
            runCatching { pop.update(xOff, yOff, w, h) }
            view.post {
                correctPopupPosition()
                requestBackdropRefresh(force = true)
            }
        }
    }

    private fun onRootMetricsChanged() {
        if (!attached) return
        applyMetrics()
    }

    private fun createPopup(view: LiquidTabBarView): PopupWindow {
        val pop = PopupWindow(
            view,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            false,
        )
        pop.isTouchable = true
        pop.isOutsideTouchable = false // no ACTION_OUTSIDE / no auto-dismiss
        pop.isFocusable = false        // FLAG_NOT_FOCUSABLE + NOT_TOUCH_MODAL
        pop.setBackgroundDrawable(null)
        pop.elevation = 0f
        pop.inputMethodMode = PopupWindow.INPUT_METHOD_NOT_NEEDED
        runCatching { pop.setTouchModal(false) }
        runCatching { pop.setAnimationStyle(0) } // no system popup animation
        return pop
    }

    private fun showBar() {
        if (!attached || isShown) return
        val view = barView ?: return
        if (root.width <= 0 || root.height <= 0) return
        val (w, h) = computeViewSize()
        val pop = popup ?: runCatching { createPopup(view) }.getOrNull() ?: return
        popup = pop
        runCatching {
            pop.width = w
            pop.height = h
            pop.showAtLocation(root, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL, xOff, yOff)
        }.onFailure {
            isShown = false
            return
        }
        isShown = true
        view.post {
            if (!isShown) return@post
            correctPopupPosition()
            // First frames: web page / images may still be painting.
            scheduleBackdropRefresh(delayMs = 40L)
            mainHandler.postDelayed({ if (isShown) requestBackdropRefresh(force = true) }, 260L)
            mainHandler.postDelayed({ if (isShown) requestBackdropRefresh(force = true) }, 700L)
        }
        mainHandler.removeCallbacks(idleRefreshRunnable)
        mainHandler.postDelayed(idleRefreshRunnable, 1200L)
    }

    private fun correctPopupPosition() {
        if (!isShown) return
        val view = barView ?: return
        val pop = popup ?: return
        if (view.width <= 0 || view.height <= 0) return
        val rootLoc = IntArray(2)
        val viewLoc = IntArray(2)
        runCatching {
            root.getLocationOnScreen(rootLoc)
            view.getLocationOnScreen(viewLoc)
        }.onFailure { return }
        val desiredLeft = rootLoc[0] + (root.width - view.width) / 2
        // view bottom == root bottom; the capsule itself sits SHADOW_PAD_BOTTOM
        // (~12dp) above the bottom edge, matching the DOM dock's 10dp gap.
        val desiredTop = rootLoc[1] + root.height - view.height
        val dx = viewLoc[0] - desiredLeft
        val dy = viewLoc[1] - desiredTop
        if (abs(dx) > 1 || abs(dy) > 1) {
            // Gravity.CENTER_HORIZONTAL: +x moves right. Gravity.BOTTOM: +y lifts up.
            xOff -= dx
            yOff += dy
            runCatching { pop.update(xOff, yOff, view.width, view.height) }
        }
    }

    private fun hideBar() {
        if (!isShown) return
        isShown = false
        mainHandler.removeCallbacks(idleRefreshRunnable)
        mainHandler.removeCallbacks(captureRunnable)
        captureScheduled = false
        capturePending = false
        captureInFlight = false
        runCatching { popup?.dismiss() }
    }

    // ------------------------------------------------------------ selection

    private fun handleNativeTabSelected(id: String) {
        selectedId = id
        runCatching { root.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK) }
        val quoted = runCatching { JSONObject.quote(id) }.getOrDefault("\"$id\"")
        val js = "window.__museSelectHomeTab && window.__museSelectHomeTab($quoted)"
        mainHandler.post {
            runCatching { webView.evaluateJavascript(js, null) }
        }
        scheduleBackdropRefresh(delayMs = 140L)
    }

    // ------------------------------------------------------------- backdrop

    private fun scheduleBackdropRefresh(delayMs: Long = 0L) {
        if (!isShown || !aglUsable) return
        if (delayMs > 0L) {
            mainHandler.postDelayed({ requestBackdropRefresh() }, delayMs)
            return
        }
        requestBackdropRefresh()
    }

    private fun requestBackdropRefresh(force: Boolean = false) {
        if (!isShown || !aglUsable) return
        val now = SystemClock.uptimeMillis()
        val since = now - lastCaptureAt
        if (!force && since < captureThrottleMs) {
            if (!captureScheduled) {
                captureScheduled = true
                mainHandler.postDelayed(captureRunnable, captureThrottleMs - since)
            }
            return
        }
        performCapture()
    }

    private fun performCapture() {
        if (!isShown || !aglUsable || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (captureInFlight) {
            capturePending = true
            return
        }
        val view = barView ?: return
        if (view.width <= 0 || view.height <= 0) return
        val rootLocScr = IntArray(2)
        val rootLocWin = IntArray(2)
        val viewLocScr = IntArray(2)
        runCatching {
            root.getLocationOnScreen(rootLocScr)
            root.getLocationInWindow(rootLocWin)
            view.getLocationOnScreen(viewLocScr)
        }.onFailure { return }
        val viewWinX = rootLocWin[0] + (viewLocScr[0] - rootLocScr[0])
        val viewWinY = rootLocWin[1] + (viewLocScr[1] - rootLocScr[1])
        val pad = (22f * density).toInt()
        val left = max(rootLocWin[0], viewWinX - pad)
        val top = max(rootLocWin[1], viewWinY - pad)
        val right = min(rootLocWin[0] + root.width, viewWinX + view.width + pad)
        val bottom = min(rootLocWin[1] + root.height, viewWinY + view.height + pad)
        if (right - left < 8 || bottom - top < 8) return
        val rect = Rect(left, top, right, bottom)
        val bw = rect.width()
        val bh = rect.height()
        var target = captureBuffer
        if (target == null || target.isRecycled || target.width != bw || target.height != bh) {
            target = runCatching { Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888) }.getOrNull() ?: return
            captureBuffer = target
        }
        val bmp = target
        val originX = (left - viewWinX).toFloat()
        val originY = (top - viewWinY).toFloat()
        captureInFlight = true
        lastCaptureAt = SystemClock.uptimeMillis()
        try {
            PixelCopy.request(
                activity.window,
                rect,
                bmp,
                { result ->
                    captureInFlight = false
                    if (!isShown) {
                        capturePending = false
                        return@request
                    }
                    if (result == PixelCopy.SUCCESS) {
                        captureFailures = 0
                        // Swap buffers so the render thread never reads a
                        // bitmap that PixelCopy is about to overwrite.
                        val previousDraw = drawBuffer
                        drawBuffer = bmp
                        captureBuffer = if (previousDraw != null &&
                            !previousDraw.isRecycled &&
                            previousDraw.width == bw && previousDraw.height == bh
                        ) previousDraw else null
                        barView?.setBackdrop(bmp, originX, originY)
                    } else {
                        captureFailures += 1
                        if (captureFailures >= 4) fallBackFromAgls()
                    }
                    if (capturePending) {
                        capturePending = false
                        requestBackdropRefresh(force = true)
                    }
                },
                mainHandler,
            )
        } catch (_: Throwable) {
            captureInFlight = false
            captureFailures += 1
            if (captureFailures >= 4) fallBackFromAgls()
        }
    }

    private fun fallBackFromAgls() {
        aglUsable = false
        capturePending = false
        barView?.onAglUnavailable()
    }
}

// ---------------------------------------------------------------------------
// Damped spring math — matches androidx.compose.animation.core.spring(
// dampingRatio, stiffness) (mass = 1) used by DampedDragAnimation.
// ---------------------------------------------------------------------------

internal class LiquidSpring(
    initial: Float,
    private val stiffness: Float,
    private val dampingRatio: Float,
    private val threshold: Float,
) {
    var value: Float = initial
        private set
    var target: Float = initial
        private set
    private var startValue: Float = initial
    private var startVelocity: Float = 0f
    private var startTimeMs: Long = -1L

    var active: Boolean = false
        private set

    fun snapTo(v: Float) {
        value = v
        target = v
        startValue = v
        startVelocity = 0f
        active = false
    }

    fun animateTo(targetValue: Float, initialVelocity: Float = 0f) {
        startValue = value
        target = targetValue
        startVelocity = initialVelocity
        startTimeMs = -1L
        active = true
    }

    /** Advances with a Choreographer frame time (nanos). Returns true if value changed. */
    fun update(frameTimeNanos: Long): Boolean {
        if (!active) return false
        if (startTimeMs < 0L) startTimeMs = frameTimeNanos
        val t = ((frameTimeNanos - startTimeMs).coerceAtLeast(0L)) / 1_000_000_000f
        val w = sqrt(stiffness)
        val z = dampingRatio
        val d0 = startValue - target
        val pos: Float
        val vel: Float
        if (abs(z - 1f) < 1e-3f) {
            val b = startVelocity + w * d0
            val e = exp(-w * t)
            pos = target + (d0 + b * t) * e
            vel = (b - w * (d0 + b * t)) * e
        } else if (z < 1f) {
            val wd = w * sqrt(1f - z * z)
            val a = d0
            val b = (startVelocity + z * w * d0) / wd
            val e = exp(-z * w * t)
            val c = cos(wd * t)
            val s = sin(wd * t)
            pos = target + e * (a * c + b * s)
            vel = e * ((-z * w * a + b * wd) * c + (-z * w * b - a * wd) * s)
        } else {
            val r = sqrt(z * z - 1f)
            val r1 = -w * (z - r)
            val r2 = -w * (z + r)
            val c1 = (startVelocity - r2 * d0) / (r1 - r2)
            val c2 = d0 - c1
            val e1 = exp(r1 * t)
            val e2 = exp(r2 * t)
            pos = target + c1 * e1 + c2 * e2
            vel = c1 * r1 * e1 + c2 * r2 * e2
        }
        value = pos
        if ((abs(target - pos) < threshold && abs(vel) < maxOf(threshold * 20f, 0.002f)) || t > 3f) {
            value = target
            active = false
        }
        return true
    }
}

// ---------------------------------------------------------------------------
// The bar View: AGSL glass capsule + moving refracted pill + icons + labels.
// ---------------------------------------------------------------------------

class LiquidTabBarView(context: Context) : View(context) {

    companion object {
        const val SHADOW_PAD_H_DP = 10f
        const val SHADOW_PAD_TOP_DP = 10f
        const val SHADOW_PAD_BOTTOM_DP = 12f
        const val CAPSULE_HEIGHT_DP = 64f
        const val INNER_PAD_DP = 4f
        const val ICON_SIZE_DP = 26f
        const val LABEL_SIZE_DP = 11f
        const val LABEL_GAP_DP = 4f
        const val CONTENT_HEIGHT_DP = ICON_SIZE_DP + LABEL_GAP_DP + LABEL_SIZE_DP // 41dp
        const val REFRACTION_HEIGHT_DP = 24f
        const val REFRACTION_AMOUNT_DP = 24f
        const val PILL_REFRACTION_HEIGHT_DP = 10f
        const val PILL_REFRACTION_AMOUNT_DP = 14f
        const val PRESSED_SCALE = 78f / 56f
        const val CAPSULE_MAX_WIDTH_DP = 322f
    }

    private val density = context.resources.displayMetrics.density
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

    private val dp = { v: Float -> v * density }

    // Geometry (rebuilt in onSizeChanged).
    private val capsuleRect = RectF()
    private var padH = 0f
    private var padTop = 0f
    private var padBottom = 0f
    private var capsuleLeft = 0f
    private var capsuleTop = 0f
    private var capsuleW = 0f
    private var capsuleH = 0f
    private var capsuleRadius = 0f
    private val capsulePath = Path()
    private val capsuleLocalPath = Path()
    private val pillPath = Path()
    private val pillRect = RectF()

    // Content.
    private var tabs: List<LiquidTabItem> = LIQUID_DEFAULT_TABS
    private var selectedIndex: Int = 0
    var onTabSelected: ((String) -> Unit)? = null
    var onInteraction: (() -> Unit)? = null
    var onGeometryChanged: (() -> Unit)? = null

    // Springs (khớp DampedDragAnimation).
    private val valueSpring = LiquidSpring(0f, 1000f, 1.0f, 0.001f)
    private val velocitySpring = LiquidSpring(0f, 300f, 0.5f, 0.005f)
    private val pressSpring = LiquidSpring(0f, 1000f, 1.0f, 0.001f)
    private val scaleXSpring = LiquidSpring(1f, 250f, 0.6f, 0.001f)
    private val scaleYSpring = LiquidSpring(1f, 250f, 0.7f, 0.001f)
    private val offsetSpring = LiquidSpring(0f, 300f, 1.0f, 0.5f)
    private var pendingRelease = false

    // Touch / drag.
    private var touchActive = false
    private var dragging = false
    private var downX = 0f
    private var downY = 0f
    private var lastX = 0f
    private var highlightX = 0f
    private var highlightY = 0f
    private val velocitySamples = ArrayDeque<LongArray>() // [timeMs, valueBits]

    // AGSL state.
    private var mainShader: RuntimeShader? = null
    private var pillShader: RuntimeShader? = null
    private var highlightShader: RuntimeShader? = null
    private var radialShader: RuntimeShader? = null
    private var aglReady = false
    private var aglFailed = false
    private var contentBitmap: Bitmap? = null
    private var contentOriginX = 0f
    private var contentOriginY = 0f
    private var boundBitmap: Bitmap? = null

    // Paints.
    private val glassPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val pillGlassPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val highlightPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val radialPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val additivePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val tintPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val innerShadePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(1.15f)
    }
    private val pillTintPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val pillRimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(1f)
    }
    private val pillShadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val fallbackFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        strokeWidth = 1.8f
    }
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }

    private val vibrancyFilter: ColorFilter by lazy {
        val sat = 1.34f
        val inv = 1f - sat
        val r = 0.213f
        val g = 0.715f
        val b = 0.072f
        val matrix = ColorMatrix(
            floatArrayOf(
                r * inv + sat, g * inv, b * inv, 0f, 0f,
                r * inv, g * inv + sat, b * inv, 0f, 0f,
                r * inv, g * inv, b * inv + sat, 0f, 0f,
                0f, 0f, 0f, 1f, 0f,
            ),
        )
        ColorMatrixColorFilter(matrix)
    }

    // Icon paths (24×24 viewport, stroke 1.8, round caps/joins — same paths as
    // client/src/icons.tsx: IconHome, IconCanvasTab, IconWand, IconUser).
    private val iconHome = Path().apply {
        moveTo(3f, 10.5f); lineTo(12f, 3f); lineTo(21f, 10.5f)
        moveTo(5f, 9.5f); lineTo(5f, 21f); lineTo(19f, 21f); lineTo(19f, 9.5f)
        moveTo(9.5f, 21f); lineTo(9.5f, 15f); lineTo(14.5f, 15f); lineTo(14.5f, 21f)
    }
    private val iconWorks = Path().apply {
        addRoundRect(3f, 3f, 21f, 21f, 4f, 4f, Path.Direction.CW)
        moveTo(12f, 8f); lineTo(12f, 16f)
        moveTo(8f, 12f); lineTo(16f, 12f)
    }
    private val iconSkills = Path().apply {
        moveTo(5f, 19f); lineTo(14.5f, 9.5f)
        moveTo(15f, 4f); lineTo(15.6f, 5.9f); lineTo(17.5f, 6.5f); lineTo(15.6f, 7.1f)
        lineTo(15f, 9f); lineTo(14.4f, 7.1f); lineTo(12.5f, 6.5f); lineTo(14.4f, 5.9f); close()
        moveTo(19.5f, 10.5f); lineTo(19.9f, 11.6f); lineTo(21f, 12f); lineTo(19.9f, 12.4f)
        lineTo(19.5f, 13.5f); lineTo(19.1f, 12.4f); lineTo(18f, 12f); lineTo(19.1f, 11.6f); close()
    }
    private val iconMe = Path().apply {
        addCircle(12f, 8f, 4f, Path.Direction.CW)
        moveTo(4.5f, 21f)
        cubicTo(5.7f, 17.4f, 8.5f, 15.5f, 12f, 15.5f)
        cubicTo(15.5f, 15.5f, 18.3f, 17.4f, 19.5f, 21f)
    }
    private val iconFallback = Path().apply {
        addCircle(12f, 12f, 7f, Path.Direction.CW)
        moveTo(9f, 12f); lineTo(15f, 12f)
    }

    // Choreographer frame loop.
    private val choreographer = Choreographer.getInstance()
    private var frameScheduled = false
    private val frameCallback = Choreographer.FrameCallback { frameTimeNanos ->
        frameScheduled = false
        var changed = false
        if (valueSpring.update(frameTimeNanos)) changed = true
        if (velocitySpring.update(frameTimeNanos)) changed = true
        if (pressSpring.update(frameTimeNanos)) changed = true
        if (scaleXSpring.update(frameTimeNanos)) changed = true
        if (scaleYSpring.update(frameTimeNanos)) changed = true
        if (offsetSpring.update(frameTimeNanos)) changed = true
        if (pendingRelease && !valueSpring.active) {
            pendingRelease = false
            startRelease()
            changed = true
        }
        if (anySpringActive()) scheduleFrame()
        if (changed) invalidate()
    }

    init {
        // Light theme colours (Home Page is always light: #EBF7FF).
        setBackgroundColor(Color.TRANSPARENT)
        isClickable = false
        isFocusable = false
        initAgls()
    }

    private fun initAgls() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || aglFailed) return
        runCatching {
            val main = RuntimeShader(AGSL_REFRACTION_WITH_DISPERSION)
            val pill = RuntimeShader(AGSL_REFRACTION_WITH_DISPERSION)
            val hl = RuntimeShader(AGSL_DEFAULT_HIGHLIGHT)
            val radial = RuntimeShader(AGSL_RADIAL_HIGHLIGHT)
            mainShader = main
            pillShader = pill
            highlightShader = hl
            radialShader = radial
            aglReady = true
        }.onFailure {
            aglReady = false
            aglFailed = true
        }
    }

    fun onAglUnavailable() {
        aglReady = false
        aglFailed = true
        contentBitmap = null
        boundBitmap = null
        invalidate()
    }

    fun setBackdrop(bitmap: Bitmap, originX: Float, originY: Float) {
        if (!aglReady) return
        contentBitmap = bitmap
        contentOriginX = originX
        contentOriginY = originY
        if (boundBitmap !== bitmap) {
            boundBitmap = bitmap
            bindContentShaders()
        }
        invalidate()
    }

    // -------------------------------------------------------------- tabs API

    fun setItems(newItems: List<LiquidTabItem>, preferredId: String) {
        if (newItems.isEmpty()) return
        val oldId = selectedId()
        tabs = newItems
        val keepId = preferredId.ifEmpty { oldId }
        val idx = tabs.indexOfFirst { it.id == keepId }
        selectedIndex = if (idx >= 0) idx else selectedIndex.coerceIn(0, tabs.size - 1)
        valueSpring.snapTo(selectedIndex.toFloat())
        velocitySpring.snapTo(0f)
        invalidate()
    }

    fun selectedId(): String = tabs.getOrNull(selectedIndex)?.id ?: tabs.firstOrNull()?.id ?: "home"

    fun setSelectedIndexFromHost(index: Int) {
        if (tabs.isEmpty()) return
        val clamped = index.coerceIn(0, tabs.size - 1)
        if (clamped == selectedIndex && !valueSpring.active) {
            valueSpring.snapTo(clamped.toFloat())
            invalidate()
            return
        }
        selectedIndex = clamped
        animateToValue(clamped.toFloat())
    }

    // ---------------------------------------------------------- spring ops

    private fun anySpringActive(): Boolean =
        valueSpring.active || velocitySpring.active || pressSpring.active ||
            scaleXSpring.active || scaleYSpring.active || offsetSpring.active

    private fun scheduleFrame() {
        if (frameScheduled) return
        frameScheduled = true
        choreographer.postFrameCallback(frameCallback)
    }

    private fun press() {
        velocitySamples.clear()
        pressSpring.animateTo(1f)
        scaleXSpring.animateTo(PRESSED_SCALE)
        scaleYSpring.animateTo(PRESSED_SCALE)
        scheduleFrame()
    }

    private fun startRelease() {
        pressSpring.animateTo(0f)
        scaleXSpring.animateTo(1f)
        scaleYSpring.animateTo(1f)
        scheduleFrame()
    }

    /** Mirrors DampedDragAnimation.animateToValue: press → animate value → release. */
    private fun animateToValue(target: Float) {
        press()
        val clamped = target.coerceIn(0f, (tabs.size - 1).coerceAtLeast(0).toFloat())
        valueSpring.animateTo(clamped)
        if (abs(velocitySpring.value) > 0.001f || velocitySpring.active) {
            velocitySpring.animateTo(0f)
        }
        pendingRelease = true
        scheduleFrame()
        invalidate()
    }

    private fun commitSelection(index: Int) {
        val clamped = index.coerceIn(0, (tabs.size - 1).coerceAtLeast(0))
        if (clamped == selectedIndex) return
        selectedIndex = clamped
        onTabSelected?.invoke(tabs.getOrNull(clamped)?.id ?: return)
    }

    // --------------------------------------------------------------- touch

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (tabs.isEmpty()) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (!capsuleRect.contains(event.x, event.y)) return false
                touchActive = true
                dragging = false
                downX = event.x
                downY = event.y
                lastX = event.x
                highlightX = event.x
                highlightY = event.y
                addVelocitySample(valueSpring.target, SystemClock.uptimeMillis())
                press()
                onInteraction?.invoke()
                invalidate()
                return true
            }

            MotionEvent.ACTION_MOVE -> {
                if (!touchActive) return false
                val dx = event.x - lastX
                lastX = event.x
                highlightX = event.x
                highlightY = event.y
                if (!dragging && hypot((event.x - downX).toDouble(), (event.y - downY).toDouble()) > touchSlop) {
                    dragging = true
                }
                if (dragging) {
                    val pillWidth = pillWidthPx()
                    if (pillWidth > 0f) {
                        val maxIndex = (tabs.size - 1).coerceAtLeast(0).toFloat()
                        val nextTarget = (valueSpring.target + dx / pillWidth).coerceIn(0f, maxIndex)
                        valueSpring.animateTo(nextTarget)
                        offsetSpring.snapTo(offsetSpring.value + dx)
                        val now = SystemClock.uptimeMillis()
                        addVelocitySample(nextTarget, now)
                        val normalizedVelocity = computeNormalizedVelocity()
                        velocitySpring.animateTo(normalizedVelocity)
                        scheduleFrame()
                    }
                }
                invalidate()
                return true
            }

            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                if (!touchActive) return false
                touchActive = false
                val wasDragging = dragging
                dragging = false
                if (event.actionMasked == MotionEvent.ACTION_CANCEL) {
                    animateToValue(selectedIndex.toFloat())
                    offsetSpring.animateTo(0f)
                } else if (wasDragging) {
                    val targetIndex = valueSpring.target.roundToInt().coerceIn(0, tabs.size - 1)
                    commitSelection(targetIndex)
                    animateToValue(targetIndex.toFloat())
                    offsetSpring.animateTo(0f)
                } else {
                    // Tap: select the tab under the finger (with spring pop).
                    val idx = indexAtX(downX)
                    commitSelection(idx)
                    animateToValue(idx.toFloat())
                    offsetSpring.animateTo(0f)
                }
                scheduleFrame()
                invalidate()
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    private fun indexAtX(x: Float): Int {
        if (tabs.isEmpty()) return 0
        val pillWidth = pillWidthPx()
        if (pillWidth <= 0f) return 0
        val innerLeft = capsuleLeft + dp(INNER_PAD_DP)
        val raw = ((x - innerLeft) / pillWidth).toInt()
        return raw.coerceIn(0, tabs.size - 1)
    }

    private fun addVelocitySample(value: Float, timeMs: Long) {
        velocitySamples.addLast(longArrayOf(timeMs, value.toRawBits().toLong()))
        val cutoff = timeMs - 110L
        while (velocitySamples.size > 2 && velocitySamples.first()[0] < cutoff) {
            velocitySamples.removeFirst()
        }
    }

    private fun computeNormalizedVelocity(): Float {
        if (velocitySamples.size < 2) return 0f
        val first = velocitySamples.first()
        val last = velocitySamples.last()
        val dt = (last[0] - first[0]).coerceAtLeast(1L)
        val v0 = Float.fromBits(first[1].toInt())
        val v1 = Float.fromBits(last[1].toInt())
        val range = ((tabs.size - 1).coerceAtLeast(1)).toFloat()
        return ((v1 - v0) * 1000f / dt) / range
    }

    private fun pillWidthPx(): Float {
        if (tabs.isEmpty()) return 0f
        return ((capsuleW - dp(INNER_PAD_DP) * 2f) / tabs.size).coerceAtLeast(1f)
    }

    // -------------------------------------------------------------- drawing

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        padH = dp(SHADOW_PAD_H_DP)
        padTop = dp(SHADOW_PAD_TOP_DP)
        padBottom = dp(SHADOW_PAD_BOTTOM_DP)
        capsuleLeft = padH
        capsuleTop = padTop
        capsuleW = (w - padH * 2f).coerceAtLeast(1f)
        capsuleH = (h - padTop - padBottom).coerceAtLeast(1f)
        capsuleRadius = capsuleH / 2f
        capsuleRect.set(capsuleLeft, capsuleTop, capsuleLeft + capsuleW, capsuleTop + capsuleH)
        capsulePath.reset()
        capsulePath.addRoundRect(capsuleRect, capsuleRadius, capsuleRadius, Path.Direction.CW)
        capsuleLocalPath.reset()
        capsuleLocalPath.addRoundRect(
            0f, 0f, capsuleW, capsuleH, capsuleRadius, capsuleRadius, Path.Direction.CW,
        )

        // v0.9.6: ultra-clear transparent glass tint — top 0x14FFFFFF (~8%),
        // middle 0x05FFFFFF (~2%), bottom 0x0DFFFFFF (~5%). The WebView content
        // behind the bar stays clearly visible; no milky white fill.
        tintPaint.shader = LinearGradient(
            0f, capsuleTop, 0f, capsuleTop + capsuleH,
            intArrayOf(0x14FFFFFF, 0x05FFFFFF, 0x0DFFFFFF),
            floatArrayOf(0f, 0.5f, 1f),
            Shader.TileMode.CLAMP,
        )
        innerShadePaint.shader = LinearGradient(
            0f, capsuleTop + capsuleH * 0.55f, 0f, capsuleTop + capsuleH,
            Color.TRANSPARENT, Color.argb((0.04f * 255).toInt(), 15, 76, 129),
            Shader.TileMode.CLAMP,
        )
        rimPaint.shader = LinearGradient(
            capsuleLeft, capsuleTop, capsuleLeft + capsuleW, capsuleTop + capsuleH,
            intArrayOf(
                Color.argb((0.95f * 255).toInt(), 255, 255, 255),
                Color.argb((0.58f * 255).toInt(), 255, 214, 240),
                Color.argb((0.68f * 255).toInt(), 207, 247, 255),
                Color.argb((0.35f * 255).toInt(), 255, 255, 255),
                Color.argb((0.55f * 255).toInt(), 214, 255, 226),
                Color.argb((0.82f * 255).toInt(), 186, 230, 253),
            ),
            floatArrayOf(0f, 0.16f, 0.36f, 0.54f, 0.78f, 1f),
            Shader.TileMode.CLAMP,
        )
        // Fallback (API < 33 / AGSL unavailable): very transparent glass too.
        fallbackFillPaint.shader = LinearGradient(
            0f, capsuleTop, 0f, capsuleTop + capsuleH,
            Color.argb((0.20f * 255).toInt(), 255, 255, 255),
            Color.argb((0.10f * 255).toInt(), 236, 247, 255),
            Shader.TileMode.CLAMP,
        )
        pillTintPaint.shader = null
        labelPaint.textSize = dp(LABEL_SIZE_DP)
        onGeometryChanged?.invoke()
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (capsuleW <= 0f || capsuleH <= 0f) return
        val panelOffset = computePanelOffset()
        val pressProgress = pressSpring.value.coerceIn(0f, 1f)

        canvas.save()
        canvas.translate(panelOffset, 0f)

        // 1. Soft drop shadow under the capsule (pure-canvas layered falloff).
        drawCapsuleShadow(canvas)

        // 2. Glass capsule clipped to the capsule shape.
        canvas.save()
        canvas.clipPath(capsulePath)
        var drewAgl = false
        if (aglReady && !aglFailed && contentBitmap != null && mainShader != null) {
            if (boundBitmap !== contentBitmap) {
                boundBitmap = contentBitmap
                bindContentShaders()
            }
            val main = mainShader!!
            drewAgl = runCatching {
                main.setFloatUniform("size", capsuleW, capsuleH)
                main.setFloatUniform("offset", -capsuleLeft, -capsuleTop)
                main.setFloatUniform(
                    "cornerRadii",
                    floatArrayOf(capsuleRadius, capsuleRadius, capsuleRadius, capsuleRadius),
                )
                main.setFloatUniform("refractionHeight", dp(REFRACTION_HEIGHT_DP))
                main.setFloatUniform("refractionAmount", -dp(REFRACTION_AMOUNT_DP))
                main.setFloatUniform("depthEffect", 0f)
                main.setFloatUniform("chromaticAberration", 1f)
                main.setFloatUniform("contentOffset", panelOffset - contentOriginX, -contentOriginY)
                glassPaint.shader = main
                glassPaint.colorFilter = vibrancyFilter
                canvas.drawPath(capsulePath, glassPaint)
                glassPaint.colorFilter = null
            }.isSuccess
            if (!drewAgl) onAglUnavailable()
        }
        if (!drewAgl) {
            glassPaint.colorFilter = null
            canvas.drawPath(capsulePath, fallbackFillPaint)
        }

        // Ultra-clear transparent glass tint (8% → 2% → 5%) + faint bottom inner shade.
        canvas.drawRect(capsuleRect, tintPaint)
        canvas.drawRect(capsuleRect, innerShadePaint)

        // AGSL directional specular sheen (Backdrop Highlight.Default, 45°).
        drawSpecularHighlight(canvas)

        // Crisp rainbow iridescent rim + bright top-left specular edge.
        canvas.drawPath(capsulePath, rimPaint)

        // Additive finger highlight (InteractiveHighlight AGSL radial).
        drawInteractiveHighlight(canvas, panelOffset, pressProgress)

        canvas.restore() // capsule clip

        // 3. Selected / pressed lens pill.
        drawPill(canvas, panelOffset, pressProgress)

        // 4. Icons + labels (scale 1.0 -> 1.2 with pressProgress).
        drawTabs(canvas, pressProgress)

        canvas.restore()
    }

    private fun computePanelOffset(): Float {
        val fraction = (offsetSpring.value / width.coerceAtLeast(1)).coerceIn(-1f, 1f)
        if (fraction == 0f) return 0f
        val eased = cubicBezierEaseOut(abs(fraction))
        return dp(4f) * fraction.sign * eased
    }

    private fun cubicBezierEaseOut(t: Float): Float {
        // Compose EaseOut = CubicBezierEasing(0f, 0f, 0.58f, 1f)
        val x = t.coerceIn(0f, 1f)
        var lo = 0f
        var hi = 1f
        repeat(14) {
            val mid = (lo + hi) * 0.5f
            val bx = 1.74f * (1f - mid) * mid * mid + mid * mid * mid
            if (bx < x) lo = mid else hi = mid
        }
        val u = (lo + hi) * 0.5f
        return 3f * (1f - u) * u * u + u * u * u
    }

    private fun bindContentShaders() {
        val bmp = contentBitmap ?: return
        runCatching {
            // Identity-mapped BitmapShader: bitmap pixel (x, y) == shader coord
            // (x, y). The per-frame `contentOffset` uniform (panelOffset -
            // origin) shifts sampling so the refracted pixels stay anchored to
            // the page while the panel shifts by panelOffset.
            val bs = BitmapShader(bmp, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            mainShader?.setInputShader("content", bs)
            pillShader?.setInputShader("content", bs)
        }
    }

    private fun drawCapsuleShadow(canvas: Canvas) {
        // Layered rounded-rect falloff standing in for a blurred drop shadow.
        val layers = floatArrayOf(0f, 2.5f, 5.5f, 9f)
        val alphas = floatArrayOf(0.055f, 0.04f, 0.026f, 0.014f)
        for (i in layers.indices) {
            val e = dp(layers[i])
            shadowPaint.color = Color.argb((alphas[i] * 255).toInt(), 15, 76, 129)
            val top = capsuleTop - e + dp(2.5f)
            val bottom = capsuleTop + capsuleH + e + dp(3.5f)
            val left = capsuleLeft - e
            val right = capsuleLeft + capsuleW + e
            val r = capsuleRadius + e
            canvas.drawRoundRect(left, top, right, bottom, r, r, shadowPaint)
        }
    }

    private fun drawSpecularHighlight(canvas: Canvas) {
        val hl = highlightShader ?: return
        runCatching {
            hl.setFloatUniform("size", capsuleW, capsuleH)
            hl.setFloatUniform(
                "cornerRadii",
                floatArrayOf(capsuleRadius, capsuleRadius, capsuleRadius, capsuleRadius),
            )
            val alpha = (0.24f * 255).toInt()
            hl.setColorUniform("color", Color.argb(alpha, 255, 255, 255))
            hl.setFloatUniform("angle", (45f * Math.PI / 180f).toFloat())
            hl.setFloatUniform("falloff", 1f)
            // The highlight shader has no `offset` uniform: draw in shape-local
            // coordinates (0..size) translated onto the capsule position.
            canvas.save()
            canvas.translate(capsuleLeft, capsuleTop)
            highlightPaint.shader = hl
            setAdditive(highlightPaint)
            canvas.drawPath(capsuleLocalPath, highlightPaint)
            canvas.restore()
            highlightPaint.shader = null
        }
    }

    private fun drawInteractiveHighlight(canvas: Canvas, panelOffset: Float, pressProgress: Float) {
        if (pressProgress <= 0.01f) return
        val shader = radialShader
        runCatching {
            additivePaint.color = Color.argb((0.075f * pressProgress * 255).toInt(), 255, 255, 255)
            setAdditive(additivePaint)
            canvas.drawRect(capsuleRect, additivePaint)
            if (shader != null) {
                shader.setColorUniform(
                    "color",
                    Color.argb((0.17f * pressProgress * 255).toInt(), 255, 255, 255),
                )
                shader.setFloatUniform("radius", min(capsuleW, capsuleH) * 1.5f)
                val px = (highlightX - panelOffset).coerceIn(capsuleLeft, capsuleLeft + capsuleW)
                val py = highlightY.coerceIn(capsuleTop, capsuleTop + capsuleH)
                shader.setFloatUniform("position", px, py)
                radialPaint.shader = shader
                setAdditive(radialPaint)
                canvas.drawRect(capsuleRect, radialPaint)
                radialPaint.shader = null
            }
        }
    }

    private fun setAdditive(paint: Paint) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            paint.blendMode = BlendMode.PLUS
        } else {
            paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.ADD)
        }
    }

    private fun drawPill(canvas: Canvas, panelOffset: Float, pressProgress: Float) {
        if (tabs.isEmpty()) return
        val pillWidth = pillWidthPx()
        val innerPad = dp(INNER_PAD_DP)
        val pillHeight = (capsuleH - innerPad * 2f).coerceAtLeast(1f)
        val baseLeft = capsuleLeft + innerPad + valueSpring.value * pillWidth
        val baseTop = capsuleTop + innerPad
        val centerX = baseLeft + pillWidth / 2f
        val centerY = baseTop + pillHeight / 2f

        // Reference layerBlock: velocity stretch + pressedScale spring.
        val velocity = velocitySpring.value / 10f
        var scaleX = scaleXSpring.value / (1f - (velocity * 0.75f).coerceIn(-0.2f, 0.2f))
        var scaleY = scaleYSpring.value * (1f - (velocity * 0.25f).coerceIn(-0.2f, 0.2f))
        scaleX = scaleX.coerceIn(0.55f, 2.4f)
        scaleY = scaleY.coerceIn(0.55f, 2.4f)

        // Pressed pill shadow (Shadow(alpha = progress)).
        if (pressProgress > 0.01f) {
            val e = dp(10f) * pressProgress
            pillShadowPaint.color = Color.argb((0.11f * pressProgress * 255).toInt(), 2, 8, 20)
            val scx = centerX
            val scy = centerY + dp(3f) * pressProgress
            val halfW = pillWidth / 2f * scaleX + e
            val halfH = pillHeight / 2f * scaleY + e
            val r = min(halfW, halfH)
            canvas.drawRoundRect(scx - halfW, scy - halfH, scx + halfW, scy + halfH, r, r, pillShadowPaint)
        }

        pillRect.set(baseLeft, baseTop, baseLeft + pillWidth, baseTop + pillHeight)
        val pillRadius = pillHeight / 2f
        pillPath.reset()
        pillPath.addRoundRect(pillRect, pillRadius, pillRadius, Path.Direction.CW)

        canvas.save()
        canvas.scale(scaleX, scaleY, centerX, centerY)
        canvas.clipPath(pillPath)

        var drewPillAgl = false
        if (aglReady && !aglFailed && contentBitmap != null && pillShader != null) {
            val ps = pillShader!!
            drewPillAgl = runCatching {
                ps.setFloatUniform("size", pillWidth, pillHeight)
                ps.setFloatUniform("offset", -baseLeft, -baseTop)
                ps.setFloatUniform("cornerRadii", floatArrayOf(pillRadius, pillRadius, pillRadius, pillRadius))
                ps.setFloatUniform("refractionHeight", dp(PILL_REFRACTION_HEIGHT_DP) * pressProgress)
                ps.setFloatUniform("refractionAmount", -dp(PILL_REFRACTION_AMOUNT_DP) * pressProgress)
                ps.setFloatUniform("depthEffect", 0f)
                ps.setFloatUniform("chromaticAberration", 1f)
                ps.setFloatUniform("contentOffset", panelOffset - contentOriginX, -contentOriginY)
                pillGlassPaint.shader = ps
                pillGlassPaint.colorFilter = vibrancyFilter
                canvas.drawPath(pillPath, pillGlassPaint)
                pillGlassPaint.colorFilter = null
            }.isSuccess
            if (!drewPillAgl) onAglUnavailable()
        }
        if (!drewPillAgl) {
            // Idle / fallback pill (sky-blue like the DOM bar).
            pillGlassPaint.colorFilter = null
            pillGlassPaint.shader = LinearGradient(
                baseLeft, baseTop, baseLeft + pillWidth, baseTop + pillHeight,
                Color.parseColor("#33A8FF"), Color.parseColor("#0F7AF5"), Shader.TileMode.CLAMP,
            )
            canvas.drawPath(pillPath, pillGlassPaint)
            pillGlassPaint.shader = null
        }

        if (aglReady && !aglFailed && contentBitmap != null) {
            // Subtle translucent glass surface on the active pill so the icon
            // and label stay crisp over both light-blue and dark backgrounds.
            val surfaceAlpha = (0.36f * (1f - pressProgress) + 0.16f * pressProgress)
            pillTintPaint.shader = LinearGradient(
                baseLeft, baseTop, baseLeft, baseTop + pillHeight,
                Color.argb((surfaceAlpha * 255).toInt(), 255, 255, 255),
                Color.argb((surfaceAlpha * 0.72f * 255).toInt(), 235, 247, 255),
                Shader.TileMode.CLAMP,
            )
            canvas.drawPath(pillPath, pillTintPaint)

            // Bottom inner shade (InnerShadow radius 8dp * progress).
            if (pressProgress > 0.01f) {
                pillTintPaint.shader = LinearGradient(
                    baseLeft, baseTop + pillHeight * 0.35f, baseLeft, baseTop + pillHeight,
                    Color.TRANSPARENT,
                    Color.argb((0.13f * pressProgress * 255).toInt(), 2, 8, 20),
                    Shader.TileMode.CLAMP,
                )
                canvas.drawPath(pillPath, pillTintPaint)
            }
        }

        // Subtle translucent pill rim (Highlight alpha = progress + glass edge).
        val rimAlpha = 0.42f + 0.32f * pressProgress
        pillRimPaint.color = Color.argb((rimAlpha.coerceAtMost(1f) * 255).toInt(), 255, 255, 255)
        canvas.drawPath(pillPath, pillRimPaint)

        canvas.restore()
    }

    private fun drawTabs(canvas: Canvas, pressProgress: Float) {
        if (tabs.isEmpty()) return
        val count = tabs.size
        val pillWidth = pillWidthPx()
        val innerPad = dp(INNER_PAD_DP)
        val iconSize = dp(ICON_SIZE_DP)
        val contentHeight = dp(CONTENT_HEIGHT_DP)
        val contentTop = capsuleTop + (capsuleH - contentHeight) / 2f
        val iconCenterY = contentTop + iconSize / 2f
        val labelCenterY = contentTop + iconSize + dp(LABEL_GAP_DP) + dp(LABEL_SIZE_DP) / 2f
        val tabScale = 1f + 0.2f * pressProgress
        val activeIndex = valueSpring.value.roundToInt().coerceIn(0, count - 1)
        // AGSL glass pill -> blue active tab on white glass; fallback sky-blue
        // pill -> white active tab (same as the DOM home-light GlassTabBar).
        val activeColor = if (aglReady && !aglFailed) Color.parseColor("#0F7AF5") else Color.WHITE
        val accent = activeColor
        val inactiveIcon = Color.argb((0.86f * 255).toInt(), 31, 69, 104)
        val inactiveLabel = Color.argb((0.90f * 255).toInt(), 36, 75, 112)

        for (i in 0 until count) {
            val item = tabs[i]
            val active = i == activeIndex
            val centerX = capsuleLeft + innerPad + (i + 0.5f) * pillWidth
            canvas.save()
            canvas.scale(tabScale, tabScale, centerX, capsuleTop + capsuleH / 2f)

            // Icon
            canvas.save()
            canvas.translate(centerX - iconSize / 2f, iconCenterY - iconSize / 2f)
            val iconScale = iconSize / 24f
            canvas.scale(iconScale, iconScale)
            iconPaint.color = if (active) accent else inactiveIcon
            canvas.drawPath(iconPathFor(item.id), iconPaint)
            canvas.restore()

            // Label
            labelPaint.color = if (active) accent else inactiveLabel
            val fm = labelPaint.fontMetrics
            val baseline = labelCenterY - (fm.ascent + fm.descent) / 2f
            canvas.drawText(item.label, centerX, baseline, labelPaint)
            canvas.restore()
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        choreographer.removeFrameCallback(frameCallback)
        frameScheduled = false
    }

    private fun iconPathFor(id: String): Path = when (id) {
        "home" -> iconHome
        "works" -> iconWorks
        "skills" -> iconSkills
        "me" -> iconMe
        else -> iconFallback
    }
}

// ---------------------------------------------------------------------------
// AGSL shaders — verbatim from Kyant Backdrop 2.0.1 (Apache-2.0).
// ---------------------------------------------------------------------------

private const val AGSL_ROUNDED_RECT_SDF = """
float radiusAt(float2 coord, float4 radii) {
    if (coord.x >= 0.0) {
        if (coord.y <= 0.0) return radii.y;
        else return radii.z;
    } else {
        if (coord.y <= 0.0) return radii.x;
        else return radii.w;
    }
}

float sdRoundedRect(float2 coord, float2 halfSize, float radius) {
    float2 cornerCoord = abs(coord) - (halfSize - float2(radius));
    float outside = length(max(cornerCoord, 0.0)) - radius;
    float inside = min(max(cornerCoord.x, cornerCoord.y), 0.0);
    return outside + inside;
}

float2 gradSdRoundedRect(float2 coord, float2 halfSize, float radius) {
    float2 cornerCoord = abs(coord) - (halfSize - float2(radius));
    if (cornerCoord.x >= 0.0 || cornerCoord.y >= 0.0) {
        return sign(coord) * normalize(max(cornerCoord, 0.0));
    } else {
        float gradX = step(cornerCoord.y, cornerCoord.x);
        return sign(coord) * float2(gradX, 1.0 - gradX);
    }
}
"""

/** Backdrop 2.0.1 RoundedRectRefractionWithDispersionShaderString. */
private val AGSL_REFRACTION_WITH_DISPERSION = """
uniform shader content;

uniform float2 size;
uniform float2 offset;
uniform float4 cornerRadii;
uniform float refractionHeight;
uniform float refractionAmount;
uniform float depthEffect;
uniform float chromaticAberration;
// Added by MuseCanvas: shifts sampling into the captured backdrop Bitmap
// (same shader math as Backdrop, with an identity BitmapShader input).
uniform float2 contentOffset;

$AGSL_ROUNDED_RECT_SDF

float circleMap(float x) {
    return 1.0 - sqrt(1.0 - x * x);
}

half4 main(float2 coord) {
    float2 halfSize = size * 0.5;
    float2 centeredCoord = (coord + offset) - halfSize;
    float radius = radiusAt(coord, cornerRadii);

    float sd = sdRoundedRect(centeredCoord, halfSize, radius);
    if (-sd >= refractionHeight) {
        return content.eval(coord + contentOffset);
    }
    sd = min(sd, 0.0);

    float d = circleMap(1.0 - -sd / refractionHeight) * refractionAmount;
    float gradRadius = min(radius * 1.5, min(halfSize.x, halfSize.y));
    float2 grad = normalize(gradSdRoundedRect(centeredCoord, halfSize, gradRadius) + depthEffect * normalize(centeredCoord));

    float2 refractedCoord = coord + d * grad;
    float dispersionIntensity = chromaticAberration * ((centeredCoord.x * centeredCoord.y) / (halfSize.x * halfSize.y));
    float2 dispersedCoord = d * grad * dispersionIntensity;

    half4 color = half4(0.0);

    half4 red = content.eval(refractedCoord + dispersedCoord + contentOffset);
    color.r += red.r / 3.5;
    color.a += red.a / 7.0;

    half4 orange = content.eval(refractedCoord + dispersedCoord * (2.0 / 3.0) + contentOffset);
    color.r += orange.r / 3.5;
    color.g += orange.g / 7.0;
    color.a += orange.a / 7.0;

    half4 yellow = content.eval(refractedCoord + dispersedCoord * (1.0 / 3.0) + contentOffset);
    color.r += yellow.r / 3.5;
    color.g += yellow.g / 3.5;
    color.a += yellow.a / 7.0;

    half4 green = content.eval(refractedCoord + contentOffset);
    color.g += green.g / 3.5;
    color.a += green.a / 7.0;

    half4 cyan = content.eval(refractedCoord - dispersedCoord * (1.0 / 3.0) + contentOffset);
    color.g += cyan.g / 3.5;
    color.b += cyan.b / 3.0;
    color.a += cyan.a / 7.0;

    half4 blue = content.eval(refractedCoord - dispersedCoord * (2.0 / 3.0) + contentOffset);
    color.b += blue.b / 3.0;
    color.a += blue.a / 7.0;

    half4 purple = content.eval(refractedCoord - dispersedCoord + contentOffset);
    color.r += purple.r / 7.0;
    color.b += purple.b / 3.0;
    color.a += purple.a / 7.0;

    return color;
}
"""

/** Backdrop 2.0.1 DefaultHighlightShaderString. */
private val AGSL_DEFAULT_HIGHLIGHT = """
uniform float2 size;
uniform float4 cornerRadii;
layout(color) uniform half4 color;
uniform float angle;
uniform float falloff;

$AGSL_ROUNDED_RECT_SDF

half4 main(float2 coord) {
    float2 halfSize = size * 0.5;
    float2 centeredCoord = coord - halfSize;
    float radius = radiusAt(coord, cornerRadii);

    float gradRadius = min(radius * 1.5, min(halfSize.x, halfSize.y));
    float2 grad = gradSdRoundedRect(centeredCoord, halfSize, gradRadius);
    float2 normal = float2(cos(angle), sin(angle));
    float d = dot(grad, normal);
    float intensity = pow(abs(d), falloff);
    return color * intensity;
}
"""

/** Backdrop 2.0.1 InteractiveHighlight shader. */
private const val AGSL_RADIAL_HIGHLIGHT = """
uniform float2 size;
layout(color) uniform half4 color;
uniform float radius;
uniform float2 position;

half4 main(float2 coord) {
    float dist = distance(coord, position);
    float intensity = smoothstep(radius, radius * 0.5, dist);
    return color * intensity;
}
"""
