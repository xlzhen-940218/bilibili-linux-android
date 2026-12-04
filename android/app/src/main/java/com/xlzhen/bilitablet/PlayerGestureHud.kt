package com.xlzhen.bilitablet

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.animation.LinearInterpolator
import java.util.Locale
import kotlin.math.cos
import kotlin.math.sin

/**
 * 播放页手势提示层。
 *
 * - 调亮度：画面中央的小太阳图标持续转圈，外圈弧线表示当前亮度；
 * - 调音量：扬声器图标右侧的声波弧线随音量增减；
 * - 快进/快退、长按倍速：在触摸位置弹出半透明圆角气泡文本。
 *
 * 这一层只负责绘制，不参与触摸分发（onTouchEvent 始终返回 false），
 * 事件会继续交给下面的 WebView，页面按钮照常可用。
 */
class PlayerGestureHud(context: Context) : View(context) {

    private enum class Mode { NONE, BRIGHTNESS, VOLUME, MESSAGE }

    private val density = resources.displayMetrics.density
    private val handler = Handler(Looper.getMainLooper())

    private var mode = Mode.NONE
    private var level = 0f
    private var message = ""
    private var anchorX = 0f
    private var anchorY = 0f
    private var rotation = 0f

    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.FILL
    }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 3f * density
        strokeCap = Paint.Cap.ROUND
    }
    private val platePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(0x66, 0, 0, 0)
        style = Paint.Style.FILL
    }
    private val bubblePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(0xB0, 0, 0, 0)
        style = Paint.Style.FILL
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 16f * resources.displayMetrics.scaledDensity
        textAlign = Paint.Align.CENTER
    }
    private val tmpRect = RectF()

    /** 小太阳缓慢自转。 */
    private val rotationAnimator = ValueAnimator.ofFloat(0f, 360f).apply {
        duration = 1500L
        interpolator = LinearInterpolator()
        repeatCount = ValueAnimator.INFINITE
        addUpdateListener {
            rotation = it.animatedValue as Float
            invalidate()
        }
    }

    private val autoHide = Runnable { dismiss() }

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        setWillNotDraw(false)
    }

    /** 亮度提示：0..1，小太阳转圈 + 外圈弧线。 */
    fun showBrightness(value: Float) {
        mode = Mode.BRIGHTNESS
        level = value.coerceIn(0f, 1f)
        showNow()
        if (!rotationAnimator.isStarted) {
            rotationAnimator.start()
        }
    }

    /** 音量提示：0..1，扬声器声波随音量变化。 */
    fun showVolume(value: Float) {
        mode = Mode.VOLUME
        level = value.coerceIn(0f, 1f)
        stopRotation()
        showNow()
    }

    /** 快进 / 快退气泡，显示在触摸位置。 */
    fun showSeek(x: Float, y: Float, seconds: Int, forward: Boolean) {
        mode = Mode.MESSAGE
        stopRotation()
        message = if (forward) "前进中 $seconds 秒…" else "后退中 $seconds 秒…"
        anchorX = x
        anchorY = y
        showNow()
    }

    /** 长按倍速气泡，显示在触摸位置。 */
    fun showSpeed(x: Float, y: Float, rate: Double) {
        mode = Mode.MESSAGE
        stopRotation()
        message = "倍速 ${String.format(Locale.US, "%.1f", rate)}x 播放中…"
        anchorX = x
        anchorY = y
        showNow()
    }

    /** 单次提示气泡（如评论区收起 / 展开），显示约 1 秒后自动淡出。 */
    fun showToast(x: Float, y: Float, text: String) {
        mode = Mode.MESSAGE
        stopRotation()
        message = text
        anchorX = x
        anchorY = y
        showNow()
        handler.postDelayed(autoHide, 1000)
    }

    /** 淡出并隐藏。 */
    fun dismiss() {
        handler.removeCallbacks(autoHide)
        stopRotation()
        if (visibility != VISIBLE) {
            return
        }
        animate().cancel()
        animate().alpha(0f).setDuration(140).start()
        handler.postDelayed({ if (alpha <= 0.01f) visibility = GONE }, 180)
    }

    private fun showNow() {
        handler.removeCallbacks(autoHide)
        animate().cancel()
        alpha = 1f
        visibility = VISIBLE
        invalidate()
        // 亮度 / 音量松手后自动收起；气泡由调用方在松手时关闭。
        if (mode != Mode.MESSAGE) {
            handler.postDelayed(autoHide, 700)
        }
    }

    private fun stopRotation() {
        if (rotationAnimator.isStarted) {
            rotationAnimator.cancel()
        }
    }

    override fun onDetachedFromWindow() {
        handler.removeCallbacks(autoHide)
        stopRotation()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        if (visibility != VISIBLE || mode == Mode.NONE) {
            return
        }
        when (mode) {
            Mode.BRIGHTNESS -> drawLevel(canvas) { drawSun(canvas) }
            Mode.VOLUME -> drawLevel(canvas) { drawSpeaker(canvas) }
            Mode.MESSAGE -> drawBubble(canvas)
            Mode.NONE -> Unit
        }
    }

    /** 中央半透明圆盘 + 外圈轨道 + 当前档位弧线，图标画在中间。 */
    private fun drawLevel(canvas: Canvas, drawIcon: () -> Unit) {
        val cx = width / 2f
        val cy = height / 2f
        val plate = 74f * density
        val ring = 62f * density
        canvas.drawCircle(cx, cy, plate, platePaint)

        tmpRect.set(cx - ring, cy - ring, cx + ring, cy + ring)
        strokePaint.color = Color.argb(0x55, 255, 255, 255)
        strokePaint.strokeWidth = 4f * density
        canvas.drawArc(tmpRect, 0f, 360f, false, strokePaint)

        strokePaint.color = Color.WHITE
        canvas.drawArc(tmpRect, -90f, 360f * level, false, strokePaint)
        drawIcon()
    }

    private fun drawSun(canvas: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        val core = 12f * density
        fillPaint.color = Color.WHITE
        canvas.save()
        canvas.rotate(rotation, cx, cy)
        canvas.drawCircle(cx, cy, core, fillPaint)
        strokePaint.color = Color.WHITE
        strokePaint.strokeWidth = 3.2f * density
        for (i in 0 until 8) {
            val angle = Math.toRadians((i * 45).toDouble())
            val c = cos(angle).toFloat()
            val s = sin(angle).toFloat()
            canvas.drawLine(
                cx + c * (core + 6f * density), cy + s * (core + 6f * density),
                cx + c * (core + 13f * density), cy + s * (core + 13f * density),
                strokePaint
            )
        }
        canvas.restore()
    }

    private fun drawSpeaker(canvas: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        val body = Path()
        body.moveTo(cx - 23f * density, cy - 7f * density)
        body.lineTo(cx - 13f * density, cy - 7f * density)
        body.lineTo(cx - 3f * density, cy - 17f * density)
        body.lineTo(cx - 3f * density, cy + 17f * density)
        body.lineTo(cx - 13f * density, cy + 7f * density)
        body.lineTo(cx - 23f * density, cy + 7f * density)
        body.close()
        fillPaint.color = Color.WHITE
        canvas.drawPath(body, fillPaint)

        // 三段声波：音量越大越亮、越靠外的也出现。
        val hornX = cx - 1f * density
        strokePaint.strokeWidth = 3f * density
        for (i in 0 until 3) {
            val alpha = (level * 3f - i).coerceIn(0f, 1f)
            if (alpha <= 0.01f) {
                continue
            }
            strokePaint.color = Color.argb((255 * alpha).toInt(), 255, 255, 255)
            val radius = (9f + i * 7f) * density
            canvas.drawArc(
                hornX - radius, cy - radius, hornX + radius, cy + radius,
                -50f, 100f, false, strokePaint
            )
        }
    }

    private fun drawBubble(canvas: Canvas) {
        val padH = 20f * density
        val padV = 13f * density
        val w = textPaint.measureText(message) + padH * 2
        val h = textPaint.textSize + padV * 2
        var x = anchorX - w / 2f
        var y = anchorY - h / 2f - 88f * density
        x = x.coerceIn(8f * density, (width - w - 8f * density).coerceAtLeast(8f * density))
        y = y.coerceIn(8f * density, (height - h - 8f * density).coerceAtLeast(8f * density))

        tmpRect.set(x, y, x + w, y + h)
        canvas.drawRoundRect(tmpRect, 14f * density, 14f * density, bubblePaint)
        val baseline = y + h / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText(message, x + w / 2f, baseline, textPaint)
    }
}
