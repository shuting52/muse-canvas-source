// Liquid Glass update dialogs (v0.13.8 — Glass-HQ liquid-glass theme).
//
// Replaces the plain system AlertDialogs for:
//   • 「发现新版本 vX」      (update available)
//   • 「正在下载 vX」        (download progress)
//   • 「需要允许安装」        (unknown-sources permission prompt)
//
// v0.13.8 Liquid Glass: frosted pearl-glass card with a fine specular white
//   rim and layered soft sky shadow, slate ink #111827 typography, iOS blue
//   #0A84FF capsule primary button, glass secondary button, translucent
//   blue-tinted progress track.
package top.muse.canvas

import android.app.Dialog
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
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

/** v0.14.7: structured update-note tag categories (更新 / 修复 / 优化). */
internal enum class UpdateNoteKind(
    val label: String,
    val emoji: String,
    val accent: Int,
    val chipBg: Int,
) {
    UPDATE("更新", "✨", Color.parseColor("#007AFF"), Color.parseColor("#EAF4FF")),
    FIX("修复", "🐛", Color.parseColor("#FF3B5C"), Color.parseColor("#FFECF0")),
    OPTIMIZE("优化", "⚡", Color.parseColor("#10B981"), Color.parseColor("#E7F9F1")),
}

internal data class UpdateNoteItem(val kind: UpdateNoteKind, val text: String)

/** Parse 【更新】/【修复】/【优化】 (plus 新增:/更新:/修复:/优化:/✨/🐛/⚡) prefixes; untagged lines fall back to 更新. */
internal fun parseUpdateNotes(raw: String): List<UpdateNoteItem> {
    val out = ArrayList<UpdateNoteItem>()
    for (rawLine in raw.split('\n')) {
        var line = rawLine.trim()
        if (line.isEmpty()) continue
        line = line.trimStart('-', '•', '*', '·').trim()
        if (line.isEmpty()) continue
        val lower = line.lowercase(Locale.ROOT)
        val kind: UpdateNoteKind = when {
            line.startsWith("【更新】") || line.startsWith("【新增】") ||
                line.startsWith("新增:") || line.startsWith("新增：") ||
                line.startsWith("更新:") || line.startsWith("更新：") ||
                line.startsWith("✨") || lower.startsWith("update:") || lower.startsWith("new:") -> UpdateNoteKind.UPDATE
            line.startsWith("【修复】") || line.startsWith("修复:") || line.startsWith("修复：") ||
                line.startsWith("🐛") || lower.startsWith("fix:") -> UpdateNoteKind.FIX
            line.startsWith("【优化】") || line.startsWith("优化:") || line.startsWith("优化：") ||
                line.startsWith("⚡") || lower.startsWith("optimize:") || lower.startsWith("perf:") -> UpdateNoteKind.OPTIMIZE
            else -> UpdateNoteKind.UPDATE
        }
        val body = if (kind == UpdateNoteKind.UPDATE && !hasKnownUpdatePrefix(line)) line else stripNotePrefix(line)
        out.add(UpdateNoteItem(kind, body.ifBlank { line }))
    }
    return out
}

private fun hasKnownUpdatePrefix(line: String): Boolean {
    val lower = line.lowercase(Locale.ROOT)
    val brackets = listOf("【更新】", "【新增】", "【修复】", "【优化】")
    val words = listOf("新增:", "新增：", "更新:", "更新：", "修复:", "修复：", "优化:", "优化：")
    val emojis = listOf("✨", "🐛", "⚡")
    val en = listOf("update:", "new:", "fix:", "optimize:", "perf:")
    return brackets.any { line.startsWith(it) } || words.any { line.startsWith(it) } ||
        emojis.any { line.startsWith(it) } || en.any { lower.startsWith(it) }
}

private fun stripNotePrefix(line: String): String {
    var s = line.trim()
    for (b in listOf("【更新】", "【新增】", "【修复】", "【优化】")) {
        if (s.startsWith(b)) s = s.removePrefix(b).trim()
    }
    for (p in listOf("新增:", "新增：", "更新:", "更新：", "修复:", "修复：", "优化:", "优化：")) {
        if (s.startsWith(p)) s = s.removePrefix(p).trim()
    }
    for (e in listOf("✨", "🐛", "⚡")) {
        if (s.startsWith(e)) s = s.removePrefix(e).trim()
    }
    val lower = s.lowercase(Locale.ROOT)
    for (p in listOf("update:", "new:", "fix:", "optimize:", "perf:")) {
        if (lower.startsWith(p)) {
            s = s.substring(p.length).trim()
            break
        }
    }
    return s
}

/** Group parsed items in the fixed 更新 → 修复 → 优化 order. */
internal fun groupUpdateNotes(items: List<UpdateNoteItem>): List<Pair<UpdateNoteKind, List<UpdateNoteItem>>> {
    val out = ArrayList<Pair<UpdateNoteKind, List<UpdateNoteItem>>>()
    for (kind in listOf(UpdateNoteKind.UPDATE, UpdateNoteKind.FIX, UpdateNoteKind.OPTIMIZE)) {
        val group = items.filter { it.kind == kind }
        if (group.isNotEmpty()) out.add(kind to group)
    }
    return out
}

internal object GlassPalette {
    val INK = Color.parseColor("#111827")
    val NAVY = INK
    val SLATE = Color.parseColor("#374151")
    val SUBTLE = Color.parseColor("#5B6475")
    val SECONDARY_TEXT = INK
    val BADGE_BG = Color.parseColor("#FFF3D6")
    val BADGE_TEXT = Color.parseColor("#8A5300")
    val PRIMARY = Color.parseColor("#0A84FF")
    val PRIMARY_START = Color.parseColor("#5AC8FA")
    val PRIMARY_END = PRIMARY
    val TRACK = Color.parseColor("#E3ECF7")
    val RIM = Color.parseColor("#FFFFFF")
    val CARD_BG = Color.parseColor("#F8FBFF")
    val CARD_TOP = CARD_BG
    val CARD_MID = CARD_BG
    val CARD_BOTTOM = CARD_BG
    val INSET_BG = Color.parseColor("#D7DCE2")
    val SECONDARY_BG = Color.parseColor("#EEF2F6")
}

/** v0.13.8 Liquid Glass: iOS blue capsule button (#0A84FF) with a white
 *  specular rim and soft sky shadow; glass secondary button. */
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
        color = Color.parseColor("#CCFFFFFF")
    }
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(52, 10, 132, 255) }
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

/** v0.13.8 Liquid Glass card: frosted pearl fill (#F8FBFF), specular white
 *  rim and a soft layered sky shadow. */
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
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(44, 31, 77, 130) }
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
        canvas.drawPath(shadowPath, shadowPaint)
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

/** v0.13.8 Liquid Glass progress bar: soft #E3ECF7 track + #0A84FF fill. */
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
        strokeWidth = 1.5f * density
        color = Color.parseColor("#D7E7F7")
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

        // v0.14.7: grouped 更新 / 修复 / 优化 animated tag-pill card.
        val parsedNotes = parseUpdateNotes(notes)
        val grouped = groupUpdateNotes(parsedNotes)
        val scroll = MaxHeightScrollView(context, glassDpInt(context, 232f))
        val listWrap = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(
                glassDpInt(context, 12f), glassDpInt(context, 12f),
                glassDpInt(context, 12f), glassDpInt(context, 12f),
            )
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = glassDp(context, 18f)
                setColor(GlassPalette.INSET_BG)
                setStroke(glassDpInt(context, 2f), GlassPalette.RIM)
            }
        }
        if (grouped.isEmpty()) {
            val fallback = buildUpdateNoteRow(
                context,
                UpdateNoteItem(UpdateNoteKind.UPDATE, "更新内容以正式发布说明为准。"),
                0,
            )
            listWrap.addView(
                fallback,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ),
            )
        } else {
            var rowIndex = 0
            for ((kind, items) in grouped) {
                val heading = TextView(context).apply {
                    text = "${kind.emoji} ${kind.label} · ${items.size}"
                    setTextColor(kind.accent)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    typeface = Typeface.create("sans-serif", Typeface.BOLD)
                    includeFontPadding = false
                    setPadding(
                        glassDpInt(context, 4f), glassDpInt(context, 4f),
                        glassDpInt(context, 4f), glassDpInt(context, 2f),
                    )
                    alpha = 0f
                    translationY = glassDp(context, 10f)
                }
                listWrap.addView(
                    heading,
                    LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                    ).apply { topMargin = if (rowIndex == 0) 0 else glassDpInt(context, 8f) },
                )
                rowIndex += 1
                for (item in items) {
                    val row = buildUpdateNoteRow(context, item, rowIndex)
                    listWrap.addView(
                        row,
                        LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                        ).apply { topMargin = glassDpInt(context, 5f) },
                    )
                    rowIndex += 1
                }
            }
        }
        scroll.addView(
            listWrap,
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
        val installHint = TextView(context).apply {
            text = "点「立即更新」在应用内下载，进度条满后直接安装替换，不跳浏览器，也不用卸载旧版。"
            setTextColor(GlassPalette.SUBTLE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setLineSpacing(glassDp(context, 2f), 1.12f)
        }
        card.addView(
            installHint,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = glassDpInt(context, 8f) },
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
        // Staggered slide-in + fade entrance for every heading / pill row.
        for (i in 0 until listWrap.childCount) {
            val child = listWrap.getChildAt(i)
            child.animate()
                .alpha(1f)
                .translationY(0f)
                .setStartDelay(i * 45L)
                .setDuration(260L)
                .start()
        }
        return dialog
    }

    /** v0.14.7: one rounded colored tag pill row (tag chip + wrapping text). */
    private fun buildUpdateNoteRow(context: Context, item: UpdateNoteItem, index: Int): LinearLayout {
        val kind = item.kind
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
            setPadding(
                glassDpInt(context, 9f), glassDpInt(context, 7f),
                glassDpInt(context, 10f), glassDpInt(context, 7f),
            )
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = glassDp(context, 14f)
                setColor(kind.chipBg)
                setStroke(
                    glassDpInt(context, 1f),
                    Color.argb(70, Color.red(kind.accent), Color.green(kind.accent), Color.blue(kind.accent)),
                )
            }
            alpha = 0f
            translationY = glassDp(context, 10f)
        }
        val tag = TextView(context).apply {
            text = "${kind.emoji} ${kind.label}"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            gravity = Gravity.CENTER
            includeFontPadding = false
            setPadding(
                glassDpInt(context, 8f), glassDpInt(context, 3f),
                glassDpInt(context, 8f), glassDpInt(context, 3f),
            )
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = glassDp(context, 999f)
                setColor(kind.accent)
            }
        }
        // Gentle sheen pulse on the tag chip (pure view alpha, no blur/WebGL).
        val pulse = ObjectAnimator.ofFloat(tag, View.ALPHA, 0.84f, 1f).apply {
            duration = 1200L
            startDelay = 200L + index * 45L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
        }
        tag.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {
                runCatching { pulse.start() }
            }

            override fun onViewDetachedFromWindow(v: View) {
                runCatching { pulse.cancel() }
            }
        })
        row.addView(
            tag,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { marginEnd = glassDpInt(context, 8f) },
        )
        val body = TextView(context).apply {
            text = item.text
            setTextColor(GlassPalette.INK)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setLineSpacing(glassDp(context, 2f), 1.12f)
        }
        row.addView(
            body,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        return row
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
