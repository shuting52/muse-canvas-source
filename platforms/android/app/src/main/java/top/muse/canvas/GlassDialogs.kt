// Clean flat light-blue/white update dialogs for in-app updates (v0.9.7).
//
// Replaces the plain system AlertDialogs for:
//   • 「发现新版本 vX」      (update available)
//   • 「正在下载 vX」        (download progress)
//   • 「需要允许安装」        (unknown-sources permission prompt)
//
// v0.9.7: Liquid Glass theme removed — clean flat Material-style card
//   • soft dim scrim (no window blur / no glass rim)
//   • white rounded card (#FFFFFF) with a subtle 1dp light-blue border
//   • deep ocean navy typography (#0A2239 / #163757), flat light-blue badge pill
//   • flat rounded buttons: light secondary + solid sky-blue primary (#0F7AF5)
//   • flat light-blue track progress bar with solid sky-blue fill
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
    val NAVY = Color.parseColor("#0A2239")
    val SLATE = Color.parseColor("#163757")
    val SUBTLE = Color.parseColor("#3B6483")
    val SECONDARY_TEXT = Color.parseColor("#163757")
    val BADGE_BG = Color.parseColor("#E6F2FF")
    val BADGE_TEXT = Color.parseColor("#0F7AF5")
    val PRIMARY = Color.parseColor("#0F7AF5")
    val PRIMARY_START = Color.parseColor("#0F7AF5")
    val PRIMARY_END = Color.parseColor("#0F7AF5")
    val TRACK = Color.parseColor("#E3F0FF")
    val RIM = Color.parseColor("#D6E6F5")
    val CARD_BG = Color.parseColor("#FFFFFF")
    val CARD_TOP = Color.parseColor("#FFFFFF")
    val CARD_MID = Color.parseColor("#FFFFFF")
    val CARD_BOTTOM = Color.parseColor("#FFFFFF")
    val INSET_BG = Color.parseColor("#F4FAFF")
    val SECONDARY_BG = Color.parseColor("#F2F8FF")
}

internal fun glassDp(context: Context, value: Float): Float =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics)

internal fun glassDpInt(context: Context, value: Float): Int = glassDp(context, value).toInt()

/** 28dp rounded flat white card with a subtle 1dp light-blue border (v0.9.7). */
internal class GlassCardDrawable(
    private val radiusPx: Float,
    private val rimStrokePx: Float,
) : Drawable() {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = rimStrokePx
        color = GlassPalette.RIM
    }

    override fun draw(canvas: Canvas) {
        val b = bounds
        if (b.isEmpty) return
        val rect = RectF(b.left.toFloat(), b.top.toFloat(), b.right.toFloat(), b.bottom.toFloat())
        val inset = rimStrokePx / 2f
        val inner = RectF(rect.left + inset, rect.top + inset, rect.right - inset, rect.bottom - inset)

        fillPaint.color = GlassPalette.CARD_BG
        canvas.drawRoundRect(inner, radiusPx, radiusPx, fillPaint)
        canvas.drawRoundRect(inner, radiusPx, radiusPx, rimPaint)
    }

    override fun getOutline(outline: Outline) {
        outline.setRoundRect(0, 0, bounds.width(), bounds.height(), radiusPx)
    }

    override fun setAlpha(alpha: Int) {
        fillPaint.alpha = alpha
        rimPaint.alpha = alpha
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        fillPaint.colorFilter = colorFilter
        rimPaint.colorFilter = colorFilter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.OPAQUE
}

/** Flat light-blue rounded progress bar (track #E3F0FF, solid fill #0F7AF5). */
internal class GlassProgressBar(context: Context) : View(context) {
    var progress: Int = 0
        set(value) {
            field = value.coerceIn(0, 100)
            invalidate()
        }

    private val density = resources.displayMetrics.density
    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = GlassPalette.TRACK }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = GlassPalette.PRIMARY }
    private val rect = RectF()
    private val clipPath = Path()
    private val fillRect = RectF()

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val r = h / 2f
        rect.set(0f, 0f, w, h)
        canvas.drawRoundRect(rect, r, r, trackPaint)
        val pct = progress.coerceIn(0, 100)
        if (pct <= 0) return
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
            setPadding(pad, pad, pad, pad)
            background = GlassCardDrawable(glassDp(context, 24f), glassDp(context, 1f))
            elevation = glassDp(context, 12f)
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
        val bg: GradientDrawable
        if (primary) {
            bg = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                setColor(GlassPalette.PRIMARY)
                cornerRadius = glassDp(context, 999f)
            }
        } else {
            bg = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                setColor(GlassPalette.SECONDARY_BG)
                cornerRadius = glassDp(context, 999f)
                setStroke(glassDpInt(context, 1f), GlassPalette.RIM)
            }
        }
        return TextView(context).apply {
            this.text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            setTextColor(if (primary) Color.WHITE else GlassPalette.SECONDARY_TEXT)
            minHeight = glassDpInt(context, 46f)
            minimumHeight = glassDpInt(context, 46f)
            setPadding(
                glassDpInt(context, 14f), glassDpInt(context, 11f),
                glassDpInt(context, 14f), glassDpInt(context, 11f),
            )
            background = bg
            includeFontPadding = false
            isClickable = true
            isFocusable = true
            if (primary) elevation = glassDp(context, 3f)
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
                setStroke(glassDpInt(context, 1f), GlassPalette.RIM)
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
                setStroke(glassDpInt(context, 1f), GlassPalette.RIM)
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
