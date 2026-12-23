// Hand-drawn cute sketchbook update dialogs (v0.11.3 — 手绘可爱风).
//
// Replaces the plain system AlertDialogs for:
//   • 「发现新版本 vX」      (update available)
//   • 「正在下载 vX」        (download progress)
//   • 「需要允许安装」        (unknown-sources permission prompt)
//
// v0.11.3: same hand-drawn cute theme as LicenseGateModal / Home Page
//   • soft dim scrim (no window blur / no glass rim)
//   • v0.13.7 Q弹可爱风: plump pure-white card (#FFFFFF) with soft pastel
//     edge and glossy marshmallow shadow (no ink stroke / no hard offset)
//   • cocoa #35313E typography, butter #FFD666 badge pill
//   • plump pastel capsule buttons: #5AB8FF sky primary + #F5F7FD secondary
//   • soft track progress bar with #5AB8FF fill
package top.muse.canvas

import android.app.Dialog
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.Locale

internal object GlassPalette {
    val INK = Color.parseColor("#35313E")
    val NAVY = INK
    val SLATE = Color.parseColor("#4C4759")
    val SUBTLE = Color.parseColor("#766F85")
    val SECONDARY_TEXT = INK
    val BADGE_BG = Color.parseColor("#FFD666")
    val BADGE_TEXT = Color.parseColor("#8A5C00")
    val PRIMARY = Color.parseColor("#5AB8FF")
    val PRIMARY_START = Color.parseColor("#7AC8FF")
    val PRIMARY_END = PRIMARY
    val TRACK = Color.parseColor("#EEF0F8")
    val RIM = Color.parseColor("#E9E6F2")
    val CARD_BG = Color.parseColor("#FFFFFF")
    val CARD_TOP = CARD_BG
    val CARD_MID = CARD_BG
    val CARD_BOTTOM = CARD_BG
    val INSET_BG = Color.parseColor("#F8F9FF")
    val SECONDARY_BG = Color.parseColor("#FFFFFF")
}

/** v0.13.7 Q弹可爱风: plump pastel capsule button (#5AB8FF / #F5F7FD) with
 *  a soft glossy shadow and springy press reaction. */
internal class SketchPillDrawable(
    private val fillColor: Int,
    private val strokePx: Float,
    private val shadowDxPx: Float,
    private val shadowDyPx: Float,
) : Drawable() {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = strokePx
        color = Color.parseColor("#E9E6F2")
    }
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(46, 90, 184, 255) }
    private var pressed = false
    private val card = RectF()

    override fun draw(canvas: Canvas) {
        val b = bounds
        if (b.isEmpty) return
        val inset = strokePx / 2f
        val shift = if (pressed) strokePx * 0.75f else 0f
        card.set(
            b.left + inset + shift,
            b.top + inset + shift,
            b.right - shadowDxPx - inset + shift,
            b.bottom - shadowDyPx - inset + shift,
        )
        if (card.width() <= 0f || card.height() <= 0f) return
        val r = card.height() / 2f
        if (!pressed) {
            canvas.drawRoundRect(
                RectF(card.left + shadowDxPx, card.top + shadowDyPx, card.right + shadowDxPx, card.bottom + shadowDyPx),
                r, r, shadowPaint,
            )
        }
        fillPaint.color = fillColor
        canvas.drawRoundRect(card, r, r, fillPaint)
        canvas.drawRoundRect(card, r, r, strokePaint)
    }

    override fun isStateful(): Boolean = true

    override fun onStateChange(state: IntArray): Boolean {
        val nowPressed = state.contains(android.R.attr.state_pressed)
        if (nowPressed != pressed) {
            pressed = nowPressed
            invalidateSelf()
            return true
        }
        return false
    }

    override fun setAlpha(alpha: Int) {
        fillPaint.alpha = alpha
        strokePaint.alpha = alpha
        shadowPaint.alpha = alpha
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        fillPaint.colorFilter = colorFilter
        strokePaint.colorFilter = colorFilter
        shadowPaint.colorFilter = colorFilter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}

internal fun glassDp(context: Context, value: Float): Float =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics)

internal fun glassDpInt(context: Context, value: Float): Int = glassDp(context, value).toInt()

/** v0.13.7 Q弹可爱风 marshmallow card: #FFFFFF fill, soft pastel rim,
 *  plump rounded corners and glossy soft shadow. */
internal class GlassCardDrawable(
    private val radiusPx: Float,
    private val rimStrokePx: Float,
    private val shadowDxPx: Float = 0f,
    private val shadowDyPx: Float = 0f,
) : Drawable() {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = rimStrokePx
        color = GlassPalette.RIM
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(40, 90, 140, 200) }
    private val cardPath = Path()
    private val shadowPath = Path()

    private fun buildPath(path: Path, rect: RectF) {
        val r = radiusPx
        val radii = floatArrayOf(
            r * 1.12f, r * 1.04f,
            r * 0.94f, r * 1.10f,
            r * 1.06f, r * 0.92f,
            r * 0.90f, r * 1.08f,
        )
        path.reset()
        path.addRoundRect(rect, radii, Path.Direction.CW)
    }

    override fun draw(canvas: Canvas) {
        val b = bounds
        if (b.isEmpty) return
        val inset = rimStrokePx / 2f
        val card = RectF(
            b.left + inset,
            b.top + inset,
            b.right - shadowDxPx - inset,
            b.bottom - shadowDyPx - inset,
        )
        if (card.width() <= 0f || card.height() <= 0f) return
        buildPath(cardPath, card)
        val shadowRect = RectF(
            card.left + shadowDxPx,
            card.top + shadowDyPx,
            card.right + shadowDxPx,
            card.bottom + shadowDyPx,
        )
        buildPath(shadowPath, shadowRect)
        fillPaint.color = GlassPalette.INK
        canvas.drawPath(shadowPath, fillPaint)
        fillPaint.color = GlassPalette.CARD_BG
        canvas.drawPath(cardPath, fillPaint)
        canvas.drawPath(cardPath, rimPaint)
    }

    override fun getOutline(outline: Outline) {
        outline.setRoundRect(0, 0, bounds.width(), bounds.height(), radiusPx)
    }

    override fun setAlpha(alpha: Int) {
        fillPaint.alpha = alpha
        rimPaint.alpha = alpha
        shadowPaint.alpha = alpha
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        fillPaint.colorFilter = colorFilter
        rimPaint.colorFilter = colorFilter
        shadowPaint.colorFilter = colorFilter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.OPAQUE
}

/** v0.13.7 Q弹可爱风 progress bar: soft #EEF0F8 track + #5AB8FF fill. */
internal class GlassProgressBar(context: Context) : View(context) {
    var progress: Int = 0
        set(value) {
            field = value.coerceIn(0, 100)
            invalidate()
        }

    private val density = resources.displayMetrics.density
    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = GlassPalette.TRACK }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = GlassPalette.PRIMARY }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
        color = GlassPalette.INK
        strokeJoin = Paint.Join.ROUND
    }
    private val rect = RectF()
    private val clipPath = Path()
    private val fillRect = RectF()

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val inset = strokePaint.strokeWidth / 2f
        val r = h / 2f
        rect.set(inset, inset, w - inset, h - inset)
        canvas.drawRoundRect(rect, r, r, trackPaint)
        val pct = progress.coerceIn(0, 100)
        if (pct > 0) {
            val fillW = w * pct / 100f
            // Clip to the pill so tiny progress values still look rounded.
            clipPath.reset()
            clipPath.addRoundRect(RectF(0f, 0f, maxOf(fillW, h), h), r, r, Path.Direction.CW)
            canvas.save()
            canvas.clipPath(clipPath)
            fillRect.set(0f, 0f, fillW, h)
            canvas.drawRect(fillRect, fillPaint)
            canvas.restore()
        }
        canvas.drawRoundRect(rect, r, r, strokePaint)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val desiredW = if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED) {
            suggestedMinimumWidth
        } else {
            MeasureSpec.getSize(widthMeasureSpec)
        }
        val desiredH = resolveSize((10f * density).toInt(), heightMeasureSpec)
        setMeasuredDimension(desiredW, desiredH)
    }
}

/** ScrollView capped at a max height so long changelogs scroll inside the card. */
internal class MaxHeightScrollView(context: Context, private val maxHeightPx: Int) : ScrollView(context) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val hSpec = MeasureSpec.makeMeasureSpec(maxHeightPx, MeasureSpec.AT_MOST)
        super.onMeasure(widthMeasureSpec, hSpec)
    }
}

/** Handle for driving the download dialog from the download thread. */
class GlassDownloadController internal constructor(
    private val dialog: Dialog,
    private val percentText: TextView,
    private val readoutText: TextView,
    private val bar: GlassProgressBar,
    private val cancelButton: TextView,
) {
    var onCancelRequested: (() -> Unit)? = null

    fun updateProgress(doneBytes: Long, totalBytes: Long) {
        if (totalBytes > 0) {
            val pct = ((doneBytes * 100) / totalBytes).toInt().coerceIn(0, 100)
            bar.progress = pct
            percentText.text = "$pct%"
            readoutText.text = String.format(
                Locale.US, "%.1f / %.1f MB", doneBytes / 1048576.0, totalBytes / 1048576.0,
            )
        } else {
            percentText.text = ""
            readoutText.text = String.format(Locale.US, "已下载 %.1f MB", doneBytes / 1048576.0)
        }
    }

    fun setFinishing(text: String) {
        bar.progress = 100
        percentText.text = "100%"
        readoutText.text = text
        cancelButton.isEnabled = false
        cancelButton.alpha = 0.5f
    }

    internal fun setCancelling() {
        readoutText.text = "正在取消…"
        cancelButton.isEnabled = false
        cancelButton.alpha = 0.5f
    }

    fun dismiss() {
        try {
            if (dialog.isShowing) dialog.dismiss()
        } catch (_: Exception) {
            // dialog already gone
        }
    }
}

object GlassDialogs {

    // ---- shared builders -------------------------------------------------

    private fun createDialog(context: Context, card: LinearLayout): Dialog {
        val dialog = Dialog(context)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val root = FrameLayout(context).apply {
            setPadding(
                glassDpInt(context, 22f), glassDpInt(context, 26f),
                glassDpInt(context, 22f), glassDpInt(context, 26f),
            )
            addView(
                card,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ),
            )
        }
        dialog.setContentView(root)
        dialog.window?.let { w ->
            w.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            w.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            w.setDimAmount(0.32f)
            w.setLayout(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
            w.setGravity(Gravity.CENTER)
        }
        return dialog
    }

    private fun makeCard(context: Context): LinearLayout {
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val pad = glassDpInt(context, 22f)
            setPadding(pad, pad, pad + glassDpInt(context, 4f), pad + glassDpInt(context, 5f))
            background = GlassCardDrawable(
                glassDp(context, 24f),
                glassDp(context, 2.5f),
                glassDp(context, 4f),
                glassDp(context, 5f),
            )
            elevation = 0f
            clipToOutline = false
        }
        card.layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        )
        return card
    }

    private fun makeBadge(context: Context, text: String): TextView {
        val bg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(GlassPalette.BADGE_BG)
            cornerRadius = glassDp(context, 999f)
            setStroke(glassDpInt(context, 2f), GlassPalette.INK)
        }
        return TextView(context).apply {
            this.text = text
            setTextColor(GlassPalette.BADGE_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(
                glassDpInt(context, 11f), glassDpInt(context, 4f),
                glassDpInt(context, 11f), glassDpInt(context, 4f),
            )
            background = bg
            includeFontPadding = false
        }
    }

    private fun makeTitle(context: Context, text: String): TextView {
        return TextView(context).apply {
            this.text = text
            setTextColor(GlassPalette.NAVY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 19f)
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            includeFontPadding = false
            setLineSpacing(0f, 1.08f)
        }
    }

    private fun makePillButton(
        context: Context,
        label: String,
        primary: Boolean,
        onClick: () -> Unit,
    ): TextView {
        val bg = SketchPillDrawable(
            fillColor = if (primary) GlassPalette.PRIMARY else GlassPalette.SECONDARY_BG,
            strokePx = glassDp(context, 2f),
            shadowDxPx = glassDp(context, 2f),
            shadowDyPx = glassDp(context, 2.5f),
        )
        return TextView(context).apply {
            this.text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            setTextColor(GlassPalette.INK)
            minHeight = glassDpInt(context, 46f)
            minimumHeight = glassDpInt(context, 46f)
            setPadding(
                glassDpInt(context, 14f), glassDpInt(context, 11f),
                glassDpInt(context, 14f), glassDpInt(context, 15f),
            )
            background = bg
            includeFontPadding = false
            isClickable = true
            isFocusable = true
            elevation = 0f
            setOnClickListener { onClick() }
        }
    }

    private fun makeBodyText(context: Context, text: String): TextView {
        return TextView(context).apply {
            this.text = text
            setTextColor(GlassPalette.SLATE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setLineSpacing(glassDp(context, 3f), 1.15f)
        }
    }

    private fun addButtonRow(
        card: LinearLayout,
        context: Context,
        left: TextView,
        right: TextView,
    ) {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val lpLeft = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        val lpRight = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginStart = glassDpInt(context, 10f)
        }
        row.addView(left, lpLeft)
        row.addView(right, lpRight)
        val lpRow = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = glassDpInt(context, 16f) }
        card.addView(row, lpRow)
    }

    // ---- 1. update available dialog --------------------------------------

    fun showUpdateDialog(
        context: Context,
        versionName: String,
        currentVersion: String,
        sizeMb: Double,
        notes: String,
        onUpdate: () -> Unit,
        onLater: () -> Unit = {},
    ): Dialog {
        val card = makeCard(context)

        val header = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleView = makeTitle(context, "发现新版本 v$versionName")
        header.addView(
            titleView,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        header.addView(
            makeBadge(context, "v$versionName"),
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { marginStart = glassDpInt(context, 8f) },
        )
        card.addView(
            header,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )

        val subText = buildString {
            append("当前 v$currentVersion → 新版 v$versionName")
            if (sizeMb > 0) append("（约 ${String.format(Locale.US, "%.1f", sizeMb)} MB）")
        }
        card.addView(
            TextView(context).apply {
                text = subText
                setTextColor(GlassPalette.SUBTLE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            },
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = glassDpInt(context, 5f) },
        )

        // Flat inset scroll area for the changelog (capped height).
        val scroll = MaxHeightScrollView(context, glassDpInt(context, 230f))
        val notesView = makeBodyText(context, notes.ifBlank { "更新内容以正式发布说明为准。" }).apply {
            setPadding(
                glassDpInt(context, 14f), glassDpInt(context, 12f),
                glassDpInt(context, 14f), glassDpInt(context, 12f),
            )
            val box = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = glassDp(context, 16f)
                setColor(GlassPalette.INSET_BG)
                setStroke(glassDpInt(context, 2f), GlassPalette.RIM)
            }
            background = box
        }
        scroll.addView(
            notesView,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )
        scroll.isVerticalScrollBarEnabled = true
        card.addView(
            scroll,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = glassDpInt(context, 14f) },
        )

        val dialog = createDialog(context, card)
        val laterBtn = makePillButton(context, "稍后", primary = false) {
            dialog.dismiss()
            onLater()
        }
        val updateBtn = makePillButton(context, "立即更新", primary = true) {
            dialog.dismiss()
            onUpdate()
        }
        addButtonRow(card, context, laterBtn, updateBtn)
        dialog.show()
        return dialog
    }

    // ---- 2. download progress dialog -------------------------------------

    fun showDownloadDialog(
        context: Context,
        versionName: String,
        onCancel: () -> Unit,
    ): GlassDownloadController {
        val card = makeCard(context)

        val header = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        header.addView(
            makeTitle(context, "正在下载 v$versionName"),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        header.addView(
            makeBadge(context, "v$versionName"),
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { marginStart = glassDpInt(context, 8f) },
        )
        card.addView(
            header,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )

        val percent = TextView(context).apply {
            text = "0%"
            setTextColor(GlassPalette.NAVY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            includeFontPadding = false
        }
        card.addView(
            percent,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = glassDpInt(context, 16f) },
        )

        val readout = TextView(context).apply {
            text = "准备下载…"
            setTextColor(GlassPalette.SUBTLE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        }
        card.addView(
            readout,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = glassDpInt(context, 3f) },
        )

        val bar = GlassProgressBar(context)
        card.addView(
            bar,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                glassDpInt(context, 10f),
            ).apply { topMargin = glassDpInt(context, 14f) },
        )

        val dialog = createDialog(context, card)
        dialog.setCancelable(false)
        dialog.setCanceledOnTouchOutside(false)

        // Create the button first, then wire its click to the controller.
        val cancelBtn = makePillButton(context, "取消", primary = false) {}
        card.addView(
            cancelBtn,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = glassDpInt(context, 18f) },
        )

        val controller = GlassDownloadController(dialog, percent, readout, bar, cancelBtn)
        controller.onCancelRequested = onCancel
        cancelBtn.setOnClickListener {
            controller.setCancelling()
            onCancel()
        }

        dialog.show()
        return controller
    }

    // ---- 3. unknown-sources install permission dialog --------------------

    fun showInstallPermissionDialog(
        context: Context,
        message: String,
        onGo: () -> Unit,
        onCancel: () -> Unit = {},
    ): Dialog {
        val card = makeCard(context)

        val header = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        header.addView(
            makeTitle(context, "需要允许安装"),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        header.addView(
            makeBadge(context, "安装新版"),
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { marginStart = glassDpInt(context, 8f) },
        )
        card.addView(
            header,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )

        val bodyView = makeBodyText(context, message).apply {
            setPadding(
                glassDpInt(context, 14f), glassDpInt(context, 12f),
                glassDpInt(context, 14f), glassDpInt(context, 12f),
            )
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = glassDp(context, 16f)
                setColor(GlassPalette.INSET_BG)
                setStroke(glassDpInt(context, 2f), GlassPalette.RIM)
            }
        }
        card.addView(
            bodyView,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = glassDpInt(context, 14f) },
        )

        val dialog = createDialog(context, card)
        val cancelBtn = makePillButton(context, "取消", primary = false) {
            dialog.dismiss()
            onCancel()
        }
        val goBtn = makePillButton(context, "去开启", primary = true) {
            dialog.dismiss()
            onGo()
        }
        addButtonRow(card, context, cancelBtn, goBtn)
        dialog.show()
        return dialog
    }
}
