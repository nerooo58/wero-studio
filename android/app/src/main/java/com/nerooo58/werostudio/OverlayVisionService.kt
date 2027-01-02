package com.nerooo58.werostudio

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.SweepGradient
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Compact 56dp x 56dp dark-glass floating Pedro core overlay with on-demand,
 * single-frame JPEG screen capture (max 720p, 55% quality, immediate memory cleanup).
 * Never performs continuous video recording or background frame streaming.
 */
class OverlayVisionService : Service() {

    data class CaptureResult(
        val ok: Boolean,
        val base64: String? = null,
        val mimeType: String = "image/jpeg",
        val width: Int = 0,
        val height: Int = 0,
        val error: String? = null,
        val permissionDenied: Boolean = false
    )

    companion object {
        const val CHANNEL_ID = "pedro_overlay_channel"
        const val NOTIFICATION_ID = 4301
        const val PREFS_NAME = "pedro_overlay_prefs"
        const val KEY_ENABLED = "overlay_enabled"
        const val KEY_POS_X = "overlay_pos_x"
        const val KEY_POS_Y = "overlay_pos_y"

        const val STATE_IDLE = "idle"
        const val STATE_LISTENING = "listening"
        const val STATE_SPEAKING = "speaking"
        const val STATE_THINKING = "thinking"

        private const val ACTION_CAPTURE_READY = "com.nerooo58.werostudio.ACTION_OVERLAY_CAPTURE_READY"
        private const val EXTRA_RESULT_CODE = "capture_result_code"
        private const val EXTRA_RESULT_DATA = "capture_result_data"

        private const val MAX_CAPTURE_DIMENSION = 720
        private const val JPEG_QUALITY = 55
        private const val CAPTURE_SETTLE_DELAY_MS = 240L
        private const val CAPTURE_TIMEOUT_MS = 2600L

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var currentState: String = STATE_IDLE
            private set

        @Volatile
        private var activeService: OverlayVisionService? = null

        private val pendingCaptureCallback = AtomicReference<((CaptureResult) -> Unit)?>(null)
        private val captureInProgress = AtomicBoolean(false)

        @JvmStatic
        fun normalizeState(raw: String?): String {
            return when (raw?.trim()?.lowercase()) {
                STATE_LISTENING -> STATE_LISTENING
                STATE_SPEAKING -> STATE_SPEAKING
                STATE_THINKING -> STATE_THINKING
                else -> STATE_IDLE
            }
        }

        @JvmStatic
        fun canDrawOverlays(context: Context): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Settings.canDrawOverlays(context.applicationContext)
            } else {
                true
            }
        }

        @JvmStatic
        fun isEnabledInPrefs(context: Context): Boolean {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getBoolean(KEY_ENABLED, false)
        }

        @JvmStatic
        fun setEnabledInPrefs(context: Context, enabled: Boolean) {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(KEY_ENABLED, enabled).apply()
        }

        @JvmStatic
        fun start(context: Context) {
            val appCtx = context.applicationContext
            if (!canDrawOverlays(appCtx)) return
            val intent = Intent(appCtx, OverlayVisionService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(appCtx, intent)
            } else {
                appCtx.startService(intent)
            }
        }

        @JvmStatic
        fun stop(context: Context) {
            val appCtx = context.applicationContext
            appCtx.stopService(Intent(appCtx, OverlayVisionService::class.java))
        }

        @JvmStatic
        fun updateOrbState(rawState: String?) {
            val normalized = normalizeState(rawState)
            currentState = normalized
            activeService?.postOrbState(normalized)
        }

        @JvmStatic
        fun requestSingleFrameCapture(context: Context, callback: (CaptureResult) -> Unit) {
            if (!captureInProgress.compareAndSet(false, true)) {
                callback(
                    CaptureResult(
                        ok = false,
                        error = "Zaten tek seferlik bir ekran karesi yakalanıyor."
                    )
                )
                return
            }

            pendingCaptureCallback.set(callback)
            val appCtx = context.applicationContext
            val consentIntent = Intent(appCtx, ScreenCaptureActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_NO_ANIMATION or
                        Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
                )
            }
            try {
                appCtx.startActivity(consentIntent)
            } catch (e: Throwable) {
                completePendingCapture(
                    CaptureResult(
                        ok = false,
                        error = e.message ?: "Ekran yakalama izin ekranı açılamadı."
                    )
                )
            }
        }

        @JvmStatic
        fun onCapturePermissionResult(context: Context, resultCode: Int, data: Intent?) {
            val appCtx = context.applicationContext
            if (resultCode != Activity.RESULT_OK || data == null) {
                completePendingCapture(
                    CaptureResult(
                        ok = false,
                        permissionDenied = true,
                        error = "Ekran karesi yakalama izni verilmedi."
                    )
                )
                return
            }

            val svcIntent = Intent(appCtx, OverlayVisionService::class.java).apply {
                action = ACTION_CAPTURE_READY
                putExtra(EXTRA_RESULT_CODE, resultCode)
                putExtra(EXTRA_RESULT_DATA, data)
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ContextCompat.startForegroundService(appCtx, svcIntent)
                } else {
                    appCtx.startService(svcIntent)
                }
            } catch (e: Throwable) {
                completePendingCapture(
                    CaptureResult(
                        ok = false,
                        error = e.message ?: "Ekran karesi servisi başlatılamadı."
                    )
                )
            }
        }

        private fun completePendingCapture(result: CaptureResult) {
            captureInProgress.set(false)
            val cb = pendingCaptureCallback.getAndSet(null) ?: return
            Handler(Looper.getMainLooper()).post {
                cb(result)
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var windowManager: WindowManager? = null
    private var orbView: PedroMiniOrbView? = null
    private var orbLayoutParams: WindowManager.LayoutParams? = null
    private var edgeSnapAnimator: ValueAnimator? = null
    private var overlayAttached = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        activeService = this
        isRunning = true
        WakeWordService.syncLifecycle(this)
        windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        createNotificationChannel()
        startOverlayForeground(includeMediaProjection = false)
        if (isEnabledInPrefs(this) && canDrawOverlays(this)) {
            attachFloatingOrb()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_CAPTURE_READY) {
            val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            val data: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(EXTRA_RESULT_DATA)
            }

            if (resultCode == Activity.RESULT_OK && data != null) {
                startOverlayForeground(includeMediaProjection = true)
                if (isEnabledInPrefs(this) && canDrawOverlays(this) && !overlayAttached) {
                    attachFloatingOrb()
                }
                mainHandler.postDelayed({
                    captureSingleScreenFrameInternal(resultCode, data)
                }, CAPTURE_SETTLE_DELAY_MS)
            } else {
                completePendingCapture(
                    CaptureResult(
                        ok = false,
                        permissionDenied = true,
                        error = "Ekran karesi yakalama izni alınamadı."
                    )
                )
            }
            return if (isEnabledInPrefs(this)) START_STICKY else START_NOT_STICKY
        }

        if (!isEnabledInPrefs(this) || !canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }

        startOverlayForeground(includeMediaProjection = false)
        if (!overlayAttached) {
            attachFloatingOrb()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        if (activeService === this) {
            activeService = null
        }
        edgeSnapAnimator?.cancel()
        edgeSnapAnimator = null
        detachFloatingOrb()
        OverlayPlugin.emitOverlayAction("overlayHidden")
        WakeWordService.syncLifecycle(this)
        super.onDestroy()
    }

    private fun postOrbState(state: String) {
        mainHandler.post {
            orbView?.setOrbState(state)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Pedro Yüzen Çekirdek",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Kompakt yüzen Pedro çekirdeği ve isteğe bağlı tek kare ekran rehberi"
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pendingIntent = PendingIntent.getActivity(this, 102, openIntent, piFlags)

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Pedro Yüzen Çekirdek")
            .setContentText("Tek dokunuşla mikrofon, basılı tutarak kapatın.")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun startOverlayForeground(includeMediaProjection: Boolean) {
        val notification = buildNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val type = if (includeMediaProjection) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                } else {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                }
                startForeground(NOTIFICATION_ID, notification, type)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                if (includeMediaProjection) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Throwable) {
            if (!includeMediaProjection) {
                stopSelf()
            }
        }
    }

    private fun dpToPx(dp: Int): Int {
        return (dp * resources.displayMetrics.density).roundToInt()
    }

    private fun getScreenBounds(): Pair<Int, Int> {
        val dm = resources.displayMetrics
        val wm = windowManager
        if (wm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = wm.currentWindowMetrics.bounds
            if (bounds.width() > 0 && bounds.height() > 0) {
                return bounds.width() to bounds.height()
            }
        }
        return max(320, dm.widthPixels) to max(480, dm.heightPixels)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun attachFloatingOrb() {
        val wm = windowManager ?: return
        if (overlayAttached || !canDrawOverlays(this)) return

        val orbSize = dpToPx(56)
        val marginX = dpToPx(10)
        val (screenW, screenH) = getScreenBounds()
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val defaultX = max(marginX, screenW - orbSize - marginX)
        val defaultY = max(dpToPx(72), (screenH * 0.34f).roundToInt())
        val savedX = prefs.getInt(KEY_POS_X, defaultX).coerceIn(marginX, max(marginX, screenW - orbSize - marginX))
        val savedY = prefs.getInt(KEY_POS_Y, defaultY).coerceIn(dpToPx(36), max(dpToPx(36), screenH - orbSize - dpToPx(56)))

        val windowType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            orbSize,
            orbSize,
            windowType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = savedX
            y = savedY
        }

        val view = PedroMiniOrbView(this).apply {
            contentDescription = "Pedro Yüzen Çekirdek"
            setOrbState(currentState)
        }

        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        val longPressMs = max(420L, ViewConfiguration.getLongPressTimeout().toLong())
        var downRawX = 0f
        var downRawY = 0f
        var startX = 0
        var startY = 0
        var dragging = false
        var longPressTriggered = false

        val longPressRunnable = Runnable {
            longPressTriggered = true
            view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            setEnabledInPrefs(this, false)
            OverlayPlugin.emitOverlayAction("closeOverlay")
            stopSelf()
        }

        view.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    edgeSnapAnimator?.cancel()
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = params.x
                    startY = params.y
                    dragging = false
                    longPressTriggered = false
                    v.animate().scaleX(0.93f).scaleY(0.93f).setDuration(90).start()
                    mainHandler.removeCallbacks(longPressRunnable)
                    mainHandler.postDelayed(longPressRunnable, longPressMs)
                    true
                }

                MotionEvent.ACTION_MOVE -> {
                    if (longPressTriggered) return@setOnTouchListener true
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                        dragging = true
                        mainHandler.removeCallbacks(longPressRunnable)
                    }
                    if (dragging) {
                        val (curW, curH) = getScreenBounds()
                        params.x = (startX + dx).roundToInt().coerceIn(0, max(0, curW - orbSize))
                        params.y = (startY + dy).roundToInt().coerceIn(dpToPx(24), max(dpToPx(24), curH - orbSize - dpToPx(24)))
                        try {
                            wm.updateViewLayout(v, params)
                        } catch (_: Throwable) {
                            // Ignore transient detach
                        }
                    }
                    true
                }

                MotionEvent.ACTION_UP -> {
                    mainHandler.removeCallbacks(longPressRunnable)
                    v.animate().scaleX(1f).scaleY(1f).setDuration(140).start()
                    if (longPressTriggered) {
                        return@setOnTouchListener true
                    }
                    if (!dragging) {
                        v.performClick()
                        OverlayPlugin.emitOverlayAction("toggleMic")
                    } else {
                        val (curW, _) = getScreenBounds()
                        val leftTarget = marginX
                        val rightTarget = max(marginX, curW - orbSize - marginX)
                        val center = params.x + orbSize / 2
                        val snapX = if (center < curW / 2) leftTarget else rightTarget
                        val animStart = params.x
                        edgeSnapAnimator?.cancel()
                        edgeSnapAnimator = ValueAnimator.ofInt(animStart, snapX).apply {
                            duration = 210L
                            interpolator = DecelerateInterpolator()
                            addUpdateListener { anim ->
                                params.x = anim.animatedValue as Int
                                try {
                                    wm.updateViewLayout(v, params)
                                } catch (_: Throwable) {
                                    cancel()
                                }
                            }
                            start()
                        }
                        prefs.edit()
                            .putInt(KEY_POS_X, snapX)
                            .putInt(KEY_POS_Y, params.y)
                            .apply()
                    }
                    true
                }

                MotionEvent.ACTION_CANCEL -> {
                    mainHandler.removeCallbacks(longPressRunnable)
                    v.animate().scaleX(1f).scaleY(1f).setDuration(120).start()
                    true
                }

                else -> false
            }
        }

        try {
            wm.addView(view, params)
            orbView = view
            orbLayoutParams = params
            overlayAttached = true
            OverlayPlugin.emitOverlayAction("overlayShown")
        } catch (_: Throwable) {
            overlayAttached = false
            orbView = null
            orbLayoutParams = null
        }
    }

    private fun detachFloatingOrb() {
        val view = orbView
        val wm = windowManager
        orbView = null
        orbLayoutParams = null
        overlayAttached = false
        if (view != null && wm != null) {
            try {
                wm.removeViewImmediate(view)
            } catch (_: Throwable) {
                try {
                    wm.removeView(view)
                } catch (_: Throwable) {
                    // Already removed
                }
            }
        }
    }

    /**
     * Captures ONE low-resolution JPEG frame (<= 720p longest side, 55% quality) on demand
     * and immediately tears down VirtualDisplay, ImageReader, Bitmaps, and MediaProjection.
     */
    private fun captureSingleScreenFrameInternal(resultCode: Int, data: Intent) {
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mpm == null) {
            restoreNonProjectionForegroundIfNeeded()
            completePendingCapture(CaptureResult(ok = false, error = "MediaProjection servisi bulunamadı."))
            return
        }

        val projection: MediaProjection? = try {
            mpm.getMediaProjection(resultCode, data)
        } catch (e: Throwable) {
            restoreNonProjectionForegroundIfNeeded()
            completePendingCapture(
                CaptureResult(
                    ok = false,
                    error = e.message ?: "Ekran projeksiyonu başlatılamadı."
                )
            )
            return
        }

        if (projection == null) {
            restoreNonProjectionForegroundIfNeeded()
            completePendingCapture(CaptureResult(ok = false, error = "Ekran projeksiyonu alınamadı."))
            return
        }

        val (rawW, rawH) = getScreenBounds()
        val maxSide = max(rawW, rawH).coerceAtLeast(1)
        val scale = if (maxSide > MAX_CAPTURE_DIMENSION) {
            MAX_CAPTURE_DIMENSION.toFloat() / maxSide.toFloat()
        } else {
            1f
        }
        val targetW = max(240, (rawW * scale).roundToInt()) and 1.inv()
        val targetH = max(240, (rawH * scale).roundToInt()) and 1.inv()
        val densityDpi = resources.displayMetrics.densityDpi.coerceAtLeast(DisplayMetrics.DENSITY_LOW)

        val captureThread = HandlerThread("PedroSingleFrame").apply { start() }
        val captureHandler = Handler(captureThread.looper)

        val captured = AtomicBoolean(false)
        var imageReader: ImageReader? = null
        var virtualDisplay: VirtualDisplay? = null

        val cleanupResources = {
            try {
                virtualDisplay?.release()
            } catch (_: Throwable) {
            }
            virtualDisplay = null
            try {
                imageReader?.setOnImageAvailableListener(null, null)
                imageReader?.close()
            } catch (_: Throwable) {
            }
            imageReader = null
            try {
                projection.stop()
            } catch (_: Throwable) {
            }
            try {
                captureThread.quitSafely()
            } catch (_: Throwable) {
            }
            mainHandler.post {
                restoreNonProjectionForegroundIfNeeded()
            }
        }

        val projectionCallback = object : MediaProjection.Callback() {
            override fun onStop() {
                if (captured.compareAndSet(false, true)) {
                    cleanupResources()
                    completePendingCapture(
                        CaptureResult(ok = false, error = "Ekran yakalama sistem tarafından durduruldu.")
                    )
                }
            }
        }

        val timeoutRunnable = Runnable {
            if (captured.compareAndSet(false, true)) {
                cleanupResources()
                completePendingCapture(
                    CaptureResult(ok = false, error = "Ekran karesi zaman aşımına uğradı.")
                )
            }
        }

        try {
            projection.registerCallback(projectionCallback, captureHandler)
            val reader = ImageReader.newInstance(targetW, targetH, PixelFormat.RGBA_8888, 2)
            imageReader = reader

            reader.setOnImageAvailableListener({ ir ->
                if (captured.get()) return@setOnImageAvailableListener
                val image = try {
                    ir.acquireLatestImage()
                } catch (_: Throwable) {
                    null
                } ?: return@setOnImageAvailableListener

                if (!captured.compareAndSet(false, true)) {
                    try {
                        image.close()
                    } catch (_: Throwable) {
                    }
                    return@setOnImageAvailableListener
                }

                captureHandler.removeCallbacks(timeoutRunnable)

                var rowBitmap: Bitmap? = null
                var croppedBitmap: Bitmap? = null
                try {
                    val planes = image.planes
                    if (planes.isEmpty()) {
                        completePendingCapture(CaptureResult(ok = false, error = "Boş ekran karesi."))
                        return@setOnImageAvailableListener
                    }
                    val plane = planes[0]
                    val buffer = plane.buffer
                    val pixelStride = plane.pixelStride
                    val rowStride = plane.rowStride
                    val rowPadding = max(0, rowStride - pixelStride * targetW)
                    val bufferWidth = targetW + rowPadding / max(1, pixelStride)

                    rowBitmap = Bitmap.createBitmap(bufferWidth, targetH, Bitmap.Config.ARGB_8888)
                    rowBitmap.copyPixelsFromBuffer(buffer)

                    val finalBitmap = if (bufferWidth != targetW) {
                        Bitmap.createBitmap(rowBitmap, 0, 0, targetW, targetH).also {
                            croppedBitmap = it
                        }
                    } else {
                        rowBitmap
                    }

                    val baos = ByteArrayOutputStream()
                    finalBitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, baos)
                    val jpegBytes = baos.toByteArray()
                    val base64 = Base64.encodeToString(jpegBytes, Base64.NO_WRAP)

                    completePendingCapture(
                        CaptureResult(
                            ok = true,
                            base64 = base64,
                            mimeType = "image/jpeg",
                            width = targetW,
                            height = targetH
                        )
                    )
                } catch (e: Throwable) {
                    completePendingCapture(
                        CaptureResult(
                            ok = false,
                            error = e.message ?: "Ekran karesi JPEG olarak işlenemedi."
                        )
                    )
                } finally {
                    try {
                        image.close()
                    } catch (_: Throwable) {
                    }
                    try {
                        if (croppedBitmap != null && croppedBitmap !== rowBitmap) {
                            croppedBitmap?.recycle()
                        }
                    } catch (_: Throwable) {
                    }
                    try {
                        rowBitmap?.recycle()
                    } catch (_: Throwable) {
                    }
                    cleanupResources()
                }
            }, captureHandler)

            virtualDisplay = projection.createVirtualDisplay(
                "PedroSingleFrame",
                targetW,
                targetH,
                densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.surface,
                null,
                captureHandler
            )

            captureHandler.postDelayed(timeoutRunnable, CAPTURE_TIMEOUT_MS)
        } catch (e: Throwable) {
            if (captured.compareAndSet(false, true)) {
                cleanupResources()
                completePendingCapture(
                    CaptureResult(
                        ok = false,
                        error = e.message ?: "Ekran görüntüsü yakalanamadı."
                    )
                )
            }
        }
    }

    private fun restoreNonProjectionForegroundIfNeeded() {
        if (isEnabledInPrefs(this) && canDrawOverlays(this)) {
            startOverlayForeground(includeMediaProjection = false)
        } else {
            stopSelf()
        }
    }

    /**
     * Ultra-lightweight 56dp x 56dp dark-glass floating sphere view.
     * Supports idle, listening (Ice Blue), speaking (Gold-Amber), and thinking (rotating arc).
     */
    private class PedroMiniOrbView(context: Context) : View(context) {
        private var state: String = STATE_IDLE
        private var phase: Float = 0f

        private val glassFillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val glassRimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
        }
        private val orbGlowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val specularPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val thinkingArcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
        }
        private val arcBounds = RectF()

        private var animator: ValueAnimator? = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 2400L
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener { anim ->
                phase = anim.animatedValue as Float
                invalidate()
            }
        }

        fun setOrbState(next: String) {
            if (state != next) {
                state = next
                invalidate()
            }
        }

        override fun onAttachedToWindow() {
            super.onAttachedToWindow()
            if (animator?.isStarted != true) {
                animator?.start()
            }
        }

        override fun onDetachedFromWindow() {
            animator?.cancel()
            super.onDetachedFromWindow()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0f || h <= 0f) return

            val cx = w * 0.5f
            val cy = h * 0.5f
            val outerR = min(w, h) * 0.455f
            val twoPi = (Math.PI * 2.0).toFloat()
            val breath = 0.5f + 0.5f * sin(phase * twoPi)

            // Dark glass housing (#0B0D12)
            glassFillPaint.color = Color.argb(232, 11, 13, 18)
            canvas.drawCircle(cx, cy, outerR, glassFillPaint)

            val (coreColor, midColor, rimColor, innerRatio) = when (state) {
                STATE_SPEAKING -> QuadColor(
                    Color.argb(245, 254, 243, 199),
                    Color.argb(215, 245, 158, 11),
                    Color.argb(170, 251, 191, 36),
                    0.56f + breath * 0.14f
                )

                STATE_THINKING -> QuadColor(
                    Color.argb(230, 224, 242, 254),
                    Color.argb(185, 56, 189, 248),
                    Color.argb(145, 245, 158, 11),
                    0.48f + breath * 0.08f
                )

                STATE_LISTENING -> QuadColor(
                    Color.argb(240, 224, 242, 254),
                    Color.argb(210, 34, 211, 238),
                    Color.argb(155, 56, 189, 248),
                    0.52f + breath * 0.12f
                )

                else -> QuadColor(
                    Color.argb(190, 186, 230, 253),
                    Color.argb(135, 14, 165, 233),
                    Color.argb(85, 255, 255, 255),
                    0.42f + breath * 0.05f
                )
            }

            // Inner fluid orb radial glow
            val orbR = outerR * innerRatio
            val driftX = cx + cos(phase * twoPi) * outerR * 0.08f
            val driftY = cy + sin(phase * twoPi) * outerR * 0.08f
            orbGlowPaint.shader = RadialGradient(
                driftX,
                driftY,
                max(4f, orbR),
                intArrayOf(coreColor, midColor, Color.TRANSPARENT),
                floatArrayOf(0f, 0.52f, 1f),
                Shader.TileMode.CLAMP
            )
            canvas.drawCircle(cx, cy, orbR, orbGlowPaint)

            // Subtle VisionOS top-left specular gleam
            specularPaint.shader = RadialGradient(
                cx - outerR * 0.34f,
                cy - outerR * 0.34f,
                max(4f, outerR * 0.45f),
                intArrayOf(Color.argb(90, 255, 255, 255), Color.TRANSPARENT),
                floatArrayOf(0f, 1f),
                Shader.TileMode.CLAMP
            )
            canvas.drawCircle(cx - outerR * 0.3f, cy - outerR * 0.3f, outerR * 0.42f, specularPaint)

            // Crisp dark-glass outer rim
            glassRimPaint.color = rimColor
            glassRimPaint.strokeWidth = max(1.5f, outerR * 0.075f)
            canvas.drawCircle(cx, cy, outerR - glassRimPaint.strokeWidth * 0.5f, glassRimPaint)

            // Rotating thin light arc when thinking / processing
            if (state == STATE_THINKING) {
                val arcInset = outerR * 0.14f
                arcBounds.set(
                    cx - outerR + arcInset,
                    cy - outerR + arcInset,
                    cx + outerR - arcInset,
                    cy + outerR - arcInset
                )
                val startDeg = phase * 360f
                thinkingArcPaint.strokeWidth = max(2f, outerR * 0.085f)
                thinkingArcPaint.shader = SweepGradient(
                    cx,
                    cy,
                    intArrayOf(
                        Color.TRANSPARENT,
                        Color.argb(220, 34, 211, 238),
                        Color.argb(245, 245, 158, 11)
                    ),
                    floatArrayOf(0f, 0.65f, 1f)
                )
                canvas.save()
                canvas.rotate(startDeg, cx, cy)
                canvas.drawArc(arcBounds, 0f, 118f, false, thinkingArcPaint)
                canvas.restore()
            }
        }

        private data class QuadColor(
            val core: Int,
            val mid: Int,
            val rim: Int,
            val ratio: Float
        )
    }
}
