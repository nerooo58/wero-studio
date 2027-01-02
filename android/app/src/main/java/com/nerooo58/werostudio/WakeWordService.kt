package com.nerooo58.werostudio

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.Locale
import kotlin.math.max

/**
 * Lightweight, low-power Foreground Service that listens locally on-device for
 * "Hey Pedro" / "Pedro" ONLY when:
 *  - User enabled wake-word in Settings,
 *  - Pedro app is NOT in the foreground,
 *  - Gemini Live session is NOT active,
 *  - Floating Overlay service is NOT active.
 *
 * Temporarily silences system/music/notification beep streams around SpeechRecognizer
 * start/teardown cycles and restores the exact prior volumes safely.
 */
class WakeWordService : Service() {
    companion object {
        const val CHANNEL_ID = "pedro_wake_word_channel"
        const val NOTIFICATION_ID = 4201
        const val PREFS_NAME = "pedro_wake_prefs"
        const val KEY_ENABLED = "wake_word_enabled"
        const val KEY_WAKE_PHRASES = "wake_word_phrases"
        const val DEFAULT_WAKE_PHRASES = "hey pedro, pedro"
        const val EXTRA_WAKE_WORD_TRIGGERED = "wake_word_triggered"

        private const val MIN_RESTART_DELAY_MS = 1400L
        private const val BASE_RESTART_DELAY_MS = 1600L
        private const val MAX_RESTART_DELAY_MS = 5000L

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var isPausedForLiveSession: Boolean = false

        @Volatile
        var isAppInForeground: Boolean = false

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
        fun getWakePhrasesRaw(context: Context): String {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val saved = prefs.getString(KEY_WAKE_PHRASES, DEFAULT_WAKE_PHRASES)?.trim()
            return if (saved.isNullOrEmpty()) DEFAULT_WAKE_PHRASES else saved
        }

        @JvmStatic
        fun setWakePhrasesRaw(context: Context, raw: String) {
            val cleaned = raw.trim().ifEmpty { DEFAULT_WAKE_PHRASES }
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(KEY_WAKE_PHRASES, cleaned).apply()
        }

        @JvmStatic
        fun getWakePhrasesList(context: Context): List<String> {
            val tr = Locale("tr", "TR")
            return getWakePhrasesRaw(context)
                .split(",")
                .map { it.lowercase(tr).trim() }
                .filter { it.isNotEmpty() }
                .ifEmpty { listOf("hey pedro", "pedro") }
        }

        @JvmStatic
        fun shouldRun(context: Context): Boolean {
            val appCtx = context.applicationContext
            if (!isEnabledInPrefs(appCtx)) return false
            if (isAppInForeground) return false
            if (isPausedForLiveSession) return false
            if (OverlayVisionService.isRunning) return false
            if (ContextCompat.checkSelfPermission(
                    appCtx,
                    Manifest.permission.RECORD_AUDIO
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                return false
            }
            return true
        }

        @JvmStatic
        fun syncLifecycle(context: Context) {
            val appCtx = context.applicationContext
            if (shouldRun(appCtx)) {
                start(appCtx)
            } else {
                stop(appCtx)
            }
        }

        @JvmStatic
        fun setAppInForeground(context: Context, inForeground: Boolean) {
            isAppInForeground = inForeground
            syncLifecycle(context)
        }

        @JvmStatic
        fun setLiveOrOverlayActive(context: Context, active: Boolean) {
            isPausedForLiveSession = active
            syncLifecycle(context)
        }

        @JvmStatic
        fun start(context: Context) {
            val appCtx = context.applicationContext
            if (!shouldRun(appCtx)) {
                stop(appCtx)
                return
            }
            if (isRunning) {
                return
            }
            val intent = Intent(appCtx, WakeWordService::class.java)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ContextCompat.startForegroundService(appCtx, intent)
                } else {
                    appCtx.startService(intent)
                }
            } catch (_: Exception) {
                // Safe ignore if system restricts background FGS start
            }
        }

        @JvmStatic
        fun stop(context: Context) {
            val appCtx = context.applicationContext
            try {
                appCtx.stopService(Intent(appCtx, WakeWordService::class.java))
            } catch (_: Exception) {
                // Safe ignore
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var destroyed = false
    private var isListening = false
    private var consecutiveErrors = 0

    private val beepStreams = intArrayOf(
        AudioManager.STREAM_MUSIC,
        AudioManager.STREAM_SYSTEM,
        AudioManager.STREAM_NOTIFICATION
    )
    private val savedStreamVolumes = mutableMapOf<Int, Int>()
    private val mutedStreamsByUs = mutableSetOf<Int>()
    private var beepMuted = false

    private val restoreBeepRunnable = Runnable {
        restoreBeepStreamsNow()
    }

    private val restartRunnable = Runnable {
        if (!destroyed && shouldRun(this)) {
            startListeningCycle()
        } else if (!destroyed) {
            stopSelfSafely()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        destroyed = false
        createNotificationChannel()
        startForegroundSafe()
        if (!shouldRun(this)) {
            stopSelfSafely()
            return
        }
        isRunning = true
        initWakeLock()
        mainHandler.post {
            if (!destroyed && shouldRun(this)) {
                startListeningCycle()
            } else {
                stopSelfSafely()
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundSafe()
        if (!shouldRun(this)) {
            stopSelfSafely()
            return START_NOT_STICKY
        }
        isRunning = true
        mainHandler.post {
            if (!destroyed && shouldRun(this)) {
                if (!isListening) {
                    startListeningCycle()
                }
            } else {
                stopSelfSafely()
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        destroyed = true
        isRunning = false
        isListening = false
        mainHandler.removeCallbacksAndMessages(null)
        destroyRecognizerSync()
        restoreBeepStreamsNow()
        releaseWakeLock()
        super.onDestroy()
    }

    private fun stopSelfSafely() {
        isRunning = false
        isListening = false
        mainHandler.removeCallbacks(restartRunnable)
        destroyRecognizerSync()
        restoreBeepStreamsNow()
        stopSelf()
    }

    private fun initWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Pedro::WakeWordLock").apply {
                setReferenceCounted(false)
            }
        } catch (_: Exception) {
            // Safe ignore on restricted ROMs
        }
    }

    private fun acquireShortWakeLock() {
        try {
            wakeLock?.let {
                if (!it.isHeld) {
                    it.acquire(10_000L)
                }
            }
        } catch (_: Exception) {
            // Safe ignore
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let {
                if (it.isHeld) {
                    it.release()
                }
            }
        } catch (_: Exception) {
            // Safe ignore
        }
    }

    private fun isStreamMutedSafe(am: AudioManager, stream: Int): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.isStreamMute(stream)
            } else {
                am.getStreamVolume(stream) <= 0
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun muteBeepStreamsTemporarily(autoRestoreDelayMs: Long = 1200L) {
        mainHandler.removeCallbacks(restoreBeepRunnable)
        val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return

        if (!beepMuted) {
            for (stream in beepStreams) {
                try {
                    val curVol = am.getStreamVolume(stream)
                    val alreadyMuted = isStreamMutedSafe(am, stream)
                    if (!alreadyMuted && curVol > 0) {
                        savedStreamVolumes[stream] = curVol
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            am.adjustStreamVolume(stream, AudioManager.ADJUST_MUTE, 0)
                        } else {
                            am.setStreamVolume(stream, 0, 0)
                        }
                        mutedStreamsByUs.add(stream)
                    }
                } catch (_: SecurityException) {
                    // DND / notification policy may block STREAM_NOTIFICATION on some OEMs
                } catch (_: Throwable) {
                    // Ignore OEM audio restriction
                }
            }
            beepMuted = true
        }

        if (autoRestoreDelayMs > 0L && !destroyed) {
            mainHandler.postDelayed(restoreBeepRunnable, autoRestoreDelayMs)
        }
    }

    private fun scheduleBeepRestore(delayMs: Long) {
        mainHandler.removeCallbacks(restoreBeepRunnable)
        if (!destroyed) {
            mainHandler.postDelayed(restoreBeepRunnable, delayMs)
        } else {
            restoreBeepStreamsNow()
        }
    }

    private fun restoreBeepStreamsNow() {
        mainHandler.removeCallbacks(restoreBeepRunnable)
        if (!beepMuted && mutedStreamsByUs.isEmpty()) return

        val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (am != null) {
            for (stream in mutedStreamsByUs) {
                val savedVol = savedStreamVolumes[stream]
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        if (am.isStreamMute(stream)) {
                            am.adjustStreamVolume(stream, AudioManager.ADJUST_UNMUTE, 0)
                        }
                        if (savedVol != null && savedVol > 0 && am.getStreamVolume(stream) == 0) {
                            val maxVol = am.getStreamMaxVolume(stream)
                            am.setStreamVolume(stream, savedVol.coerceIn(0, maxVol), 0)
                        }
                    } else if (savedVol != null) {
                        val maxVol = am.getStreamMaxVolume(stream)
                        am.setStreamVolume(stream, savedVol.coerceIn(0, maxVol), 0)
                    }
                } catch (_: SecurityException) {
                    // Safe ignore
                } catch (_: Throwable) {
                    // Safe ignore
                }
            }
        }

        mutedStreamsByUs.clear()
        savedStreamVolumes.clear()
        beepMuted = false
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Pedro Uyandırma Servisi",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Hey Pedro sesli uyandırma dinlemesi"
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
        val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags)

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Pedro Dinliyor")
            .setContentText("“Hey Pedro” dediğinizde asistan açılır.")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun startForegroundSafe() {
        val notification = buildNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {
            stopSelf()
        }
    }

    private fun destroyRecognizerSync() {
        isListening = false
        val rec = recognizer ?: return
        recognizer = null
        try {
            rec.stopListening()
        } catch (_: Exception) {
            // Safe ignore
        }
        try {
            rec.cancel()
        } catch (_: Exception) {
            // Safe ignore
        }
        try {
            rec.destroy()
        } catch (_: Exception) {
            // Safe ignore
        }
    }

    private fun startListeningCycle() {
        if (destroyed || !shouldRun(this)) {
            stopSelfSafely()
            return
        }
        if (isListening) return

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            scheduleRestart(8000L)
            return
        }

        try {
            if (recognizer == null) {
                recognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
                    setRecognitionListener(createListener())
                }
            }

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                )
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "tr-TR")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
            }

            // Mute system/music/notification beep streams right before startListening
            muteBeepStreamsTemporarily(autoRestoreDelayMs = 1200L)
            isListening = true
            recognizer?.startListening(intent)
        } catch (_: Exception) {
            isListening = false
            destroyRecognizerSync()
            scheduleBeepRestore(350L)
            scheduleRestart(3000L)
        }
    }

    private fun createListener(): RecognitionListener {
        return object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                consecutiveErrors = 0
                // Start chime finishes within ~300ms; safely restore user's audio streams
                scheduleBeepRestore(320L)
            }

            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}

            override fun onEndOfSpeech() {
                if (!destroyed) {
                    muteBeepStreamsTemporarily(autoRestoreDelayMs = 800L)
                }
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}

            override fun onError(error: Int) {
                isListening = false
                if (destroyed || !shouldRun(this@WakeWordService)) {
                    destroyRecognizerSync()
                    restoreBeepStreamsNow()
                    if (!destroyed) stopSelfSafely()
                    return
                }
                if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                    stopSelfSafely()
                    return
                }

                // Silence any end/error chime cleanly, then restore before next cycle starts
                muteBeepStreamsTemporarily(autoRestoreDelayMs = 450L)

                val delay = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH,
                    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                        consecutiveErrors = (consecutiveErrors + 1).coerceAtMost(4)
                        (BASE_RESTART_DELAY_MS + (consecutiveErrors - 1) * 350L)
                            .coerceIn(1500L, 2650L)
                    }
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY,
                    SpeechRecognizer.ERROR_CLIENT -> {
                        destroyRecognizerSync()
                        consecutiveErrors = (consecutiveErrors + 1).coerceAtMost(5)
                        (1800L + (consecutiveErrors - 1) * 600L)
                            .coerceIn(1800L, MAX_RESTART_DELAY_MS)
                    }
                    else -> {
                        destroyRecognizerSync()
                        consecutiveErrors = (consecutiveErrors + 1).coerceAtMost(5)
                        (2000L + (consecutiveErrors - 1) * 750L)
                            .coerceIn(2000L, MAX_RESTART_DELAY_MS)
                    }
                }
                scheduleRestart(delay)
            }

            override fun onPartialResults(partialResults: Bundle?) {
                checkMatches(partialResults)
            }

            override fun onResults(results: Bundle?) {
                isListening = false
                consecutiveErrors = 0
                if (!checkMatches(results)) {
                    muteBeepStreamsTemporarily(autoRestoreDelayMs = 450L)
                    scheduleRestart(BASE_RESTART_DELAY_MS)
                }
            }
        }
    }

    private fun checkMatches(bundle: Bundle?): Boolean {
        val matches = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return false
        val tr = Locale("tr", "TR")
        val phrases = getWakePhrasesList(this)
        for (raw in matches) {
            val normalized = raw.lowercase(tr).trim()
            if (phrases.any { phrase -> normalized.contains(phrase) }) {
                triggerPedroWake()
                return true
            }
        }
        return false
    }

    private fun triggerPedroWake() {
        acquireShortWakeLock()
        isPausedForLiveSession = true
        isListening = false
        mainHandler.removeCallbacks(restartRunnable)
        destroyRecognizerSync()
        restoreBeepStreamsNow()

        WakeWordPlugin.markWakeTriggered()

        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_WAKE_WORD_TRIGGERED, true)
        }
        try {
            startActivity(launchIntent)
        } catch (_: Exception) {
            // Safe ignore
        }

        // Stop completely; MainActivity / Live session will manage lifecycle and resume only after exit
        stopSelfSafely()
    }

    private fun scheduleRestart(delayMs: Long) {
        mainHandler.removeCallbacks(restartRunnable)
        if (!destroyed && shouldRun(this)) {
            val safeDelay = max(MIN_RESTART_DELAY_MS, delayMs)
            mainHandler.postDelayed(restartRunnable, safeDelay)
        } else if (!destroyed) {
            stopSelfSafely()
        }
    }
}
