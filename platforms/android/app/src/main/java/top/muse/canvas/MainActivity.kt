package top.muse.canvas

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

data class Node(
    var id: Long,
    var type: String,
    var title: String,
    var prompt: String,
    var x: Float,
    var y: Float,
    var seed: Int
) {
    val w: Float get() = 300f
    val h: Float get() = if (type == "text" || type == "script") 190f else 250f
}

data class Edge(var from: Long, var to: Long)

val NODE_TYPES = listOf(
    Triple("video", "视频", "▶"),
    Triple("image", "图片", "▦"),
    Triple("audio", "音频", "♪"),
    Triple("text", "文本", "✎"),
    Triple("script", "脚本", "☰"),
    Triple("compose", "视频合成", "✂")
)

fun typeLabel(type: String): String = NODE_TYPES.firstOrNull { it.first == type }?.second ?: type
fun typeIcon(type: String): String = NODE_TYPES.firstOrNull { it.first == type }?.third ?: "◆"

class CanvasView(ctx: Context) : View(ctx) {
    var nodes = mutableListOf<Node>()
    var edges = mutableListOf<Edge>()
    var selectedId: Long? = null
    var scale = 0.85f
    var offX = 60f
    var offY = 160f

    var onSelectionChanged: ((Node?) -> Unit)? = null
    var onChanged: (() -> Unit)? = null
    var onAddDownstream: ((Node) -> Unit)? = null
    var onNodeMenu: ((Node) -> Unit)? = null
    var onBlankLongPress: ((Float, Float) -> Unit)? = null

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val handler = Handler(Looper.getMainLooper())

    private var downX = 0f
    private var downY = 0f
    private var lastX = 0f
    private var lastY = 0f
    private var dragNode: Node? = null
    private var moved = false
    private var pinchDist = 0f
    private var pinchMidX = 0f
    private var pinchMidY = 0f
    private var longPressFired = false
    private var downNode: Node? = null
    private var downOnPlus = false

    private val longPressRunnable = Runnable {
        longPressFired = true
        val n = downNode
        if (n != null) {
            selectedId = n.id
            onSelectionChanged?.invoke(n)
            onNodeMenu?.invoke(n)
        } else {
            onBlankLongPress?.invoke(screenToWorldX(downX), screenToWorldY(downY))
        }
        invalidate()
    }

    fun screenToWorldX(sx: Float) = (sx - offX) / scale
    fun screenToWorldY(sy: Float) = (sy - offY) / scale
    fun selected(): Node? = nodes.firstOrNull { it.id == selectedId }

    private fun hitNode(sx: Float, sy: Float): Node? {
        val wx = screenToWorldX(sx)
        val wy = screenToWorldY(sy)
        return nodes.asReversed().firstOrNull { wx in it.x..(it.x + it.w) && wy in it.y..(it.y + it.h) }
    }

    private fun hitPlus(sx: Float, sy: Float): Boolean {
        val n = selected() ?: return false
        val cx = (n.x + n.w + 34f) * scale + offX
        val cy = (n.y + n.h / 2f) * scale + offY
        return hypot(sx - cx, sy - cy) < 52f
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x; downY = event.y; lastX = event.x; lastY = event.y
                moved = false; longPressFired = false
                downOnPlus = hitPlus(event.x, event.y)
                downNode = if (downOnPlus) null else hitNode(event.x, event.y)
                dragNode = downNode
                handler.postDelayed(longPressRunnable, 480)
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                handler.removeCallbacks(longPressRunnable)
                dragNode = null
                if (event.pointerCount >= 2) {
                    pinchDist = hypot(event.getX(0) - event.getX(1), event.getY(0) - event.getY(1))
                    pinchMidX = (event.getX(0) + event.getX(1)) / 2f
                    pinchMidY = (event.getY(0) + event.getY(1)) / 2f
                }
            }
            MotionEvent.ACTION_MOVE -> {
                if (event.pointerCount >= 2) {
                    val d = hypot(event.getX(0) - event.getX(1), event.getY(0) - event.getY(1))
                    val midX = (event.getX(0) + event.getX(1)) / 2f
                    val midY = (event.getY(0) + event.getY(1)) / 2f
                    if (pinchDist > 0f) {
                        val wx = screenToWorldX(midX)
                        val wy = screenToWorldY(midY)
                        scale = (scale * d / pinchDist).coerceIn(0.25f, 2.5f)
                        offX = midX - wx * scale
                        offY = midY - wy * scale
                    }
                    pinchDist = d; pinchMidX = midX; pinchMidY = midY
                    moved = true
                    invalidate()
                } else {
                    val dx = event.x - lastX
                    val dy = event.y - lastY
                    if (abs(event.x - downX) + abs(event.y - downY) > 18f) {
                        if (!moved) handler.removeCallbacks(longPressRunnable)
                        moved = true
                    }
                    if (moved) {
                        val dn = dragNode
                        if (dn != null) {
                            dn.x += dx / scale
                            dn.y += dy / scale
                        } else if (!downOnPlus) {
                            offX += dx; offY += dy
                        }
                        invalidate()
                    }
                    lastX = event.x; lastY = event.y
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                handler.removeCallbacks(longPressRunnable)
                if (!longPressFired && !moved && event.actionMasked == MotionEvent.ACTION_UP) {
                    when {
                        downOnPlus -> selected()?.let { onAddDownstream?.invoke(it) }
                        downNode != null -> {
                            selectedId = downNode!!.id
                            onSelectionChanged?.invoke(downNode)
                        }
                        else -> {
                            selectedId = null
                            onSelectionChanged?.invoke(null)
                        }
                    }
                }
                if (moved && dragNode != null) onChanged?.invoke()
                dragNode = null; downNode = null; downOnPlus = false
                invalidate()
            }
        }
        return true
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        // deep blue gradient background
        paint.shader = LinearGradient(0f, 0f, w, h, Color.parseColor("#0A2148"), Color.parseColor("#04070F"), Shader.TileMode.CLAMP)
        paint.style = Paint.Style.FILL
        canvas.drawRect(0f, 0f, w, h, paint)
        paint.shader = null

        // dot grid
        paint.color = Color.argb(70, 150, 200, 255)
        val gap = 56f * scale
        if (gap > 14f) {
            var gx = offX % gap
            if (gx < 0) gx += gap
            var gy = offY % gap
            if (gy < 0) gy += gap
            var x = gx
            while (x < w) {
                var y = gy
                while (y < h) {
                    canvas.drawCircle(x, y, 2.2f, paint)
                    y += gap
                }
                x += gap
            }
        }

        canvas.save()
        canvas.translate(offX, offY)
        canvas.scale(scale, scale)

        // edges
        for (e in edges) {
            val a = nodes.firstOrNull { it.id == e.from } ?: continue
            val b = nodes.firstOrNull { it.id == e.to } ?: continue
            val x1 = a.x + a.w; val y1 = a.y + a.h / 2f
            val x2 = b.x; val y2 = b.y + b.h / 2f
            val bend = max(70f, abs(x2 - x1) * 0.45f)
            val path = Path()
            path.moveTo(x1, y1)
            path.cubicTo(x1 + bend, y1, x2 - bend, y2, x2, y2)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 3.5f / scale
            paint.color = if (e.from == selectedId || e.to == selectedId) Color.parseColor("#38E1FF") else Color.argb(170, 120, 190, 255)
            canvas.drawPath(path, paint)
            paint.style = Paint.Style.FILL
            canvas.drawCircle(x1, y1, 6f / scale, paint)
            canvas.drawCircle(x2, y2, 6f / scale, paint)
        }

        for (n in nodes) drawNode(canvas, n)

        // plus button on selected
        val sel = selected()
        if (sel != null) {
            val cx = sel.x + sel.w + 34f
            val cy = sel.y + sel.h / 2f
            paint.style = Paint.Style.FILL
            paint.color = Color.argb(220, 20, 90, 160)
            canvas.drawCircle(cx, cy, 30f, paint)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 2.5f
            paint.color = Color.parseColor("#9BE8FF")
            canvas.drawCircle(cx, cy, 30f, paint)
            paint.style = Paint.Style.FILL
            textPaint.color = Color.WHITE
            textPaint.textSize = 44f
            textPaint.textAlign = Paint.Align.CENTER
            textPaint.typeface = Typeface.DEFAULT
            canvas.drawText("+", cx, cy + 15f, textPaint)
        }
        canvas.restore()
    }

    private fun drawNode(canvas: Canvas, n: Node) {
        val rect = RectF(n.x, n.y, n.x + n.w, n.y + n.h)
        val isSel = n.id == selectedId
        // glass body
        paint.style = Paint.Style.FILL
        paint.shader = LinearGradient(n.x, n.y, n.x, n.y + n.h, Color.argb(215, 26, 48, 86), Color.argb(225, 10, 20, 40), Shader.TileMode.CLAMP)
        canvas.drawRoundRect(rect, 30f, 30f, paint)
        paint.shader = null
        // highlight border
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = if (isSel) 4f else 2f
        paint.color = if (isSel) Color.parseColor("#38E1FF") else Color.argb(140, 170, 220, 255)
        canvas.drawRoundRect(rect, 30f, 30f, paint)
        paint.style = Paint.Style.FILL

        // header
        textPaint.textAlign = Paint.Align.LEFT
        textPaint.typeface = Typeface.DEFAULT_BOLD
        textPaint.textSize = 27f
        textPaint.color = Color.parseColor("#DFF4FF")
        canvas.drawText("${typeIcon(n.type)} ${n.title}", n.x + 22f, n.y + 42f, textPaint)
        textPaint.typeface = Typeface.DEFAULT
        textPaint.textSize = 20f
        textPaint.color = Color.argb(200, 150, 205, 255)
        textPaint.textAlign = Paint.Align.RIGHT
        canvas.drawText(typeLabel(n.type), n.x + n.w - 20f, n.y + 42f, textPaint)
        textPaint.textAlign = Paint.Align.LEFT

        if (n.type == "text" || n.type == "script") {
            drawWrapped(canvas, n.prompt, n.x + 22f, n.y + 84f, n.w - 44f, 23f, 4)
        } else {
            // placeholder media block with per-node gradient
            val hues = listOf(
                intArrayOf(Color.parseColor("#1D4E89"), Color.parseColor("#7FB2E5")),
                intArrayOf(Color.parseColor("#5B2A86"), Color.parseColor("#C39BD3")),
                intArrayOf(Color.parseColor("#0E5A5A"), Color.parseColor("#7FD8C9")),
                intArrayOf(Color.parseColor("#8A4B12"), Color.parseColor("#F2C078")),
                intArrayOf(Color.parseColor("#7A1F3D"), Color.parseColor("#F29BB4"))
            )
            val pair = hues[abs(n.seed) % hues.size]
            val mr = RectF(n.x + 16f, n.y + 60f, n.x + n.w - 16f, n.y + n.h - 58f)
            paint.shader = LinearGradient(mr.left, mr.top, mr.right, mr.bottom, pair[0], pair[1], Shader.TileMode.CLAMP)
            canvas.drawRoundRect(mr, 20f, 20f, paint)
            paint.shader = null
            // big glyph
            textPaint.textAlign = Paint.Align.CENTER
            textPaint.textSize = 64f
            textPaint.color = Color.argb(215, 255, 255, 255)
            canvas.drawText(typeIcon(n.type), mr.centerX(), mr.centerY() + 22f, textPaint)
            if (n.type == "compose") {
                // timeline ticks
                paint.color = Color.argb(200, 255, 255, 255)
                val ty = mr.bottom - 18f
                canvas.drawRect(mr.left + 14f, ty, mr.right - 14f, ty + 4f, paint)
                for (i in 0..4) {
                    val tx = mr.left + 14f + (mr.width() - 28f) * i / 4f
                    canvas.drawRect(tx, ty - 7f, tx + 3f, ty + 4f, paint)
                }
            }
            textPaint.textAlign = Paint.Align.LEFT
            drawWrapped(canvas, n.prompt, n.x + 22f, n.y + n.h - 22f, n.w - 44f, 21f, 1)
        }
    }

    private fun drawWrapped(canvas: Canvas, text: String, x: Float, y: Float, maxW: Float, size: Float, maxLines: Int) {
        textPaint.textSize = size
        textPaint.color = Color.argb(225, 215, 235, 255)
        var line = ""
        var lines = 0
        var cy = y
        for (ch in text) {
            if (textPaint.measureText(line + ch) > maxW) {
                canvas.drawText(line, x, cy, textPaint)
                lines++
                if (lines >= maxLines) return
                cy += size * 1.35f
                line = ch.toString()
            } else {
                line += ch
            }
        }
        if (line.isNotEmpty() && lines < maxLines) canvas.drawText(line, x, cy, textPaint)
    }
}

class MainActivity : Activity() {
    private lateinit var canvasView: CanvasView
    private lateinit var promptInput: EditText
    private lateinit var modelChip: TextView
    private lateinit var ratioChip: TextView
    private var nextId = 100L
    private val undoStack = mutableListOf<String>()
    private val redoStack = mutableListOf<String>()
    private val models = listOf("Muse Video", "Muse Image", "Muse Audio")
    private val ratios = listOf("9:16", "16:9", "1:1", "3:4")
    private var modelIdx = 0
    private var ratioIdx = 0

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun glassBg(alpha: Int = 200, radius: Int = 28): GradientDrawable {
        val d = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(Color.argb(alpha, 30, 58, 102), Color.argb(alpha + 20, 10, 24, 48))
        )
        d.cornerRadius = dp(radius).toFloat()
        d.setStroke(dp(1), Color.argb(150, 160, 220, 255))
        return d
    }

    private fun pill(text: String, size: Float = 15f): TextView {
        val tv = TextView(this)
        tv.text = text
        tv.textSize = size
        tv.setTextColor(Color.parseColor("#E6F5FF"))
        tv.background = glassBg(190, 999)
        tv.setPadding(dp(16), dp(9), dp(16), dp(9))
        tv.gravity = Gravity.CENTER
        return tv
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#04070F"))

        canvasView = CanvasView(this)
        root.addView(canvasView, FrameLayout.LayoutParams(-1, -1))

        // top glass bar
        val topBar = LinearLayout(this)
        topBar.orientation = LinearLayout.HORIZONTAL
        topBar.gravity = Gravity.CENTER_VERTICAL
        topBar.background = glassBg(205, 999)
        topBar.setPadding(dp(18), dp(8), dp(10), dp(8))
        val title = TextView(this)
        title.text = "👑 Muse画布大王 · 重生八零"
        title.textSize = 16f
        title.setTextColor(Color.WHITE)
        title.typeface = Typeface.DEFAULT_BOLD
        topBar.addView(title, LinearLayout.LayoutParams(0, -2, 1f))
        val undoBtn = pill("↩", 17f)
        val redoBtn = pill("↪", 17f)
        val fitBtn = pill("⤢", 17f)
        for (b in listOf(undoBtn, redoBtn, fitBtn)) {
            val lp = LinearLayout.LayoutParams(-2, -2)
            lp.leftMargin = dp(8)
            topBar.addView(b, lp)
        }
        undoBtn.setOnClickListener { undo() }
        redoBtn.setOnClickListener { redo() }
        fitBtn.setOnClickListener { fitAll() }
        val topLp = FrameLayout.LayoutParams(-1, -2)
        topLp.setMargins(dp(12), dp(36), dp(12), 0)
        root.addView(topBar, topLp)

        // big + button bottom-left
        val plus = TextView(this)
        plus.text = "+"
        plus.textSize = 34f
        plus.setTextColor(Color.WHITE)
        plus.gravity = Gravity.CENTER
        val plusBg = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(Color.argb(235, 38, 120, 200), Color.argb(235, 16, 60, 130))
        )
        plusBg.shape = GradientDrawable.OVAL
        plusBg.setStroke(dp(1), Color.argb(180, 170, 230, 255))
        plus.background = plusBg
        plus.elevation = dp(8).toFloat()
        val plusLp = FrameLayout.LayoutParams(dp(62), dp(62))
        plusLp.gravity = Gravity.BOTTOM or Gravity.START
        plusLp.setMargins(dp(16), 0, 0, dp(150))
        root.addView(plus, plusLp)
        plus.setOnClickListener {
            val cx = canvasView.screenToWorldX(canvasView.width / 2f)
            val cy = canvasView.screenToWorldY(canvasView.height / 2f)
            showAddMenu(cx - 150f, cy - 110f, null)
        }

        // bottom generate bar
        val bottom = LinearLayout(this)
        bottom.orientation = LinearLayout.VERTICAL
        bottom.background = glassBg(215, 30)
        bottom.setPadding(dp(14), dp(10), dp(14), dp(12))
        val chipsRow = LinearLayout(this)
        chipsRow.orientation = LinearLayout.HORIZONTAL
        modelChip = pill(models[modelIdx], 14f)
        ratioChip = pill(ratios[ratioIdx], 14f)
        val durChip = pill("5s", 14f)
        for (c in listOf(modelChip, ratioChip, durChip)) {
            val lp = LinearLayout.LayoutParams(-2, -2)
            lp.rightMargin = dp(8)
            chipsRow.addView(c, lp)
        }
        modelChip.setOnClickListener {
            modelIdx = (modelIdx + 1) % models.size
            modelChip.text = models[modelIdx]
        }
        ratioChip.setOnClickListener {
            ratioIdx = (ratioIdx + 1) % ratios.size
            ratioChip.text = ratios[ratioIdx]
        }
        val chipsScroll = HorizontalScrollView(this)
        chipsScroll.isHorizontalScrollBarEnabled = false
        chipsScroll.addView(chipsRow)
        bottom.addView(chipsScroll)

        val inputRow = LinearLayout(this)
        inputRow.orientation = LinearLayout.HORIZONTAL
        inputRow.gravity = Gravity.CENTER_VERTICAL
        promptInput = EditText(this)
        promptInput.hint = "选中节点，描述要生成的内容…"
        promptInput.setHintTextColor(Color.argb(160, 180, 215, 255))
        promptInput.setTextColor(Color.WHITE)
        promptInput.textSize = 15f
        promptInput.background = glassBg(150, 20)
        promptInput.setPadding(dp(14), dp(10), dp(14), dp(10))
        promptInput.maxLines = 2
        inputRow.addView(promptInput, LinearLayout.LayoutParams(0, -2, 1f))
        val genBtn = TextView(this)
        genBtn.text = "立即生成"
        genBtn.textSize = 16f
        genBtn.typeface = Typeface.DEFAULT_BOLD
        genBtn.setTextColor(Color.WHITE)
        genBtn.gravity = Gravity.CENTER
        val genBg = GradientDrawable(
            GradientDrawable.Orientation.LEFT_RIGHT,
            intArrayOf(Color.parseColor("#0EA5C6"), Color.parseColor("#2E7CF6"))
        )
        genBg.cornerRadius = dp(999).toFloat()
        genBg.setStroke(dp(1), Color.argb(200, 190, 240, 255))
        genBtn.background = genBg
        genBtn.setPadding(dp(20), dp(13), dp(20), dp(13))
        val genLp = LinearLayout.LayoutParams(-2, -2)
        genLp.leftMargin = dp(10)
        inputRow.addView(genBtn, genLp)
        val inputLp = LinearLayout.LayoutParams(-1, -2)
        inputLp.topMargin = dp(10)
        bottom.addView(inputRow, inputLp)
        genBtn.setOnClickListener { onGenerate() }

        val bottomLp = FrameLayout.LayoutParams(-1, -2)
        bottomLp.gravity = Gravity.BOTTOM
        bottomLp.setMargins(dp(12), 0, dp(12), dp(14))
        root.addView(bottom, bottomLp)

        setContentView(root)

        canvasView.onSelectionChanged = { n ->
            if (n != null) {
                promptInput.setText(n.prompt)
                modelIdx = when (n.type) {
                    "image" -> 1
                    "audio" -> 2
                    else -> 0
                }
                modelChip.text = models[modelIdx]
            }
        }
        canvasView.onChanged = { pushUndo(); save() }
        canvasView.onAddDownstream = { n -> showAddMenu(n.x + n.w + 90f, n.y, n) }
        canvasView.onNodeMenu = { n -> showNodeMenu(n) }
        canvasView.onBlankLongPress = { wx, wy -> showAddMenu(wx - 150f, wy - 110f, null) }

        load()
        if (canvasView.nodes.isEmpty()) seed()
        fitAll()
    }

    private fun seed() {
        val defs = listOf(
            Node(1, "image", "角色卡 · 林晚", "三视图锁脸，1980年代碎花衬衫", 0f, 0f, 1),
            Node(2, "script", "分镜表 · 第1集", "9镜60秒：醒来→退亲→重启荒厂→机器轰鸣", 420f, 0f, 2),
            Node(3, "video", "镜头01 · 醒来", "林晚猛地睁眼，土炕老屋，晨光", 840f, -60f, 3),
            Node(4, "video", "镜头03 · 退亲", "堂屋对峙，平静有力", 840f, 260f, 4),
            Node(5, "audio", "配音 · 林晚", "清冷女声：这一世，我抢时间！", 1260f, 100f, 0),
            Node(6, "compose", "第1集 · 合成", "9镜+配音+BGM 一键合成", 1680f, 60f, 2)
        )
        canvasView.nodes.addAll(defs)
        canvasView.edges.addAll(listOf(Edge(1, 3), Edge(2, 3), Edge(2, 4), Edge(3, 6), Edge(4, 6), Edge(5, 6)))
        nextId = 100L
        save()
    }

    private fun fitAll() {
        if (canvasView.nodes.isEmpty() || canvasView.width == 0) {
            canvasView.post { fitAll() }
            return
        }
        val minX = canvasView.nodes.minOf { it.x }
        val minY = canvasView.nodes.minOf { it.y }
        val maxX = canvasView.nodes.maxOf { it.x + it.w }
        val maxY = canvasView.nodes.maxOf { it.y + it.h }
        val sx = canvasView.width / (maxX - minX + 160f)
        val sy = (canvasView.height - dp(320)) / (maxY - minY + 160f)
        canvasView.scale = min(sx, sy).coerceIn(0.2f, 1.1f)
        canvasView.offX = (canvasView.width - (maxX - minX) * canvasView.scale) / 2f - minX * canvasView.scale
        canvasView.offY = dp(120).toFloat() - minY * canvasView.scale
        canvasView.invalidate()
    }

    private fun showAddMenu(wx: Float, wy: Float, from: Node?) {
        val labels = NODE_TYPES.map { "${it.third}  ${it.second}" }.toTypedArray()
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle(if (from != null) "添加下游节点" else "添加节点")
            .setItems(labels) { _, which ->
                pushUndo()
                val type = NODE_TYPES[which].first
                val node = Node(nextId++, type, "${typeLabel(type)}节点", "", wx, wy, (nextId % 5).toInt())
                canvasView.nodes.add(node)
                if (from != null) canvasView.edges.add(Edge(from.id, node.id))
                canvasView.selectedId = node.id
                canvasView.onSelectionChanged?.invoke(node)
                save()
                canvasView.invalidate()
            }
            .show()
    }

    private fun showNodeMenu(n: Node) {
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("${typeIcon(n.type)} ${n.title}")
            .setItems(arrayOf("添加下游节点", "复制节点", "删除节点")) { _, which ->
                when (which) {
                    0 -> showAddMenu(n.x + n.w + 90f, n.y, n)
                    1 -> {
                        pushUndo()
                        val copy = Node(nextId++, n.type, n.title + " 副本", n.prompt, n.x + 60f, n.y + 60f, n.seed)
                        canvasView.nodes.add(copy)
                        canvasView.selectedId = copy.id
                        save(); canvasView.invalidate()
                    }
                    2 -> {
                        pushUndo()
                        canvasView.nodes.removeAll { it.id == n.id }
                        canvasView.edges.removeAll { it.from == n.id || it.to == n.id }
                        if (canvasView.selectedId == n.id) canvasView.selectedId = null
                        save(); canvasView.invalidate()
                    }
                }
            }
            .show()
    }

    private fun onGenerate() {
        val n = canvasView.selected()
        if (n == null) {
            Toast.makeText(this, "先点选一个节点", Toast.LENGTH_SHORT).show()
            return
        }
        n.prompt = promptInput.text.toString()
        save()
        canvasView.invalidate()
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("生成接口待接入")
            .setMessage("这是画布形态验证版，生成接口待接入卡密 API。\n\n节点「${n.title}」的提示词已保存，接上接口后点这里就会直接在画布里生成并回填。")
            .setPositiveButton("知道了", null)
            .show()
    }

    private fun snapshot(): String {
        val root = JSONObject()
        val arr = JSONArray()
        for (n in canvasView.nodes) {
            arr.put(JSONObject().apply {
                put("id", n.id); put("type", n.type); put("title", n.title)
                put("prompt", n.prompt); put("x", n.x.toDouble()); put("y", n.y.toDouble()); put("seed", n.seed)
            })
        }
        root.put("nodes", arr)
        val earr = JSONArray()
        for (e in canvasView.edges) earr.put(JSONObject().apply { put("from", e.from); put("to", e.to) })
        root.put("edges", earr)
        root.put("nextId", nextId)
        return root.toString()
    }

    private fun restore(json: String) {
        try {
            val root = JSONObject(json)
            val arr = root.getJSONArray("nodes")
            val list = mutableListOf<Node>()
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                list.add(Node(o.getLong("id"), o.getString("type"), o.getString("title"), o.optString("prompt"), o.getDouble("x").toFloat(), o.getDouble("y").toFloat(), o.optInt("seed")))
            }
            val earr = root.getJSONArray("edges")
            val elist = mutableListOf<Edge>()
            for (i in 0 until earr.length()) {
                val o = earr.getJSONObject(i)
                elist.add(Edge(o.getLong("from"), o.getLong("to")))
            }
            canvasView.nodes = list
            canvasView.edges = elist
            nextId = root.optLong("nextId", 100L)
            canvasView.invalidate()
        } catch (e: Exception) {
            // ignore corrupt state
        }
    }

    private fun pushUndo() {
        undoStack.add(snapshot())
        if (undoStack.size > 50) undoStack.removeAt(0)
        redoStack.clear()
    }

    private fun undo() {
        if (undoStack.isEmpty()) { Toast.makeText(this, "没有可撤销的", Toast.LENGTH_SHORT).show(); return }
        redoStack.add(snapshot())
        restore(undoStack.removeAt(undoStack.size - 1))
        save()
    }

    private fun redo() {
        if (redoStack.isEmpty()) { Toast.makeText(this, "没有可重做的", Toast.LENGTH_SHORT).show(); return }
        undoStack.add(snapshot())
        restore(redoStack.removeAt(redoStack.size - 1))
        save()
    }

    private fun save() {
        getSharedPreferences("canvas", MODE_PRIVATE).edit().putString("state", snapshot()).apply()
    }

    private fun load() {
        val s = getSharedPreferences("canvas", MODE_PRIVATE).getString("state", null)
        if (s != null) restore(s)
    }
}
