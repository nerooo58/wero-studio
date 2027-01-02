package com.nerooo58.werostudio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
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

/**
 * Lightweight, low-power Foreground Service that listens locally on-device for
 * "Hey Pedro" / "Pedro" using Android's built-in SpeechRecognizer and brings
 * MainActivity to the foreground to start a Pedro Live session.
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

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var isPausedForLiveSession: Boolean = false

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
        fun start(context: Context) {
            val appCtx = context.applicationContext
            if (ContextCompat.checkSelfPermission(
                    appCtx,
                    android.Manifest.permission.RECORD_AUDIO
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val intent = Intent(appCtx, WakeWordService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(appCtx, intent)
            } else {
                appCtx.startService(intent)
            }
        }

        @JvmStatic
        fun stop(context: Context) {
            val appCtx = context.applicationContext
            appCtx.stopService(Intent(appCtx, WakeWordService::class.java))
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var destroyed = false
    private var restartDelayMs = 650L

    private val restartRunnable = Runnable {
        if (!destroyed && !isPausedForLiveSession) {
            startListeningCycle()
        } else if (!destroyed) {
            scheduleRestart(1800L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        destroyed = false
        isRunning = true
        createNotificationChannel()
        startForegroundSafe()
        initWakeLock()
        mainHandler.post { startListeningCycle() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!isEnabledInPrefs(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        startForegroundSafe()
        if (!isPausedForLiveSession) {
            mainHandler.post { startListeningCycle() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        destroyed = true
        isRunning = false
        mainHandler.removeCallbacks(restartRunnable)
        mainHandler.post { destroyRecognizer() }
        releaseWakeLock()
        super.onDestroy()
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

    private fun destroyRecognizer() {
        try {
            recognizer?.stopListening()
            recognizer?.cancel()
            recognizer?.destroy()
        } catch (_: Exception) {
            // Safe ignore
        }
        recognizer = null
    }

    private fun startListeningCycle() {
        if (destroyed || isPausedForLiveSession) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            scheduleRestart(8000L)
            return
        }
        if (ContextCompat.checkSelfPermission(
                this,
                android.Manifest.permission.RECORD_AUDIO
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            stopSelf()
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
            recognizer?.startListening(intent)
        } catch (_: Exception) {
            destroyRecognizer()
            scheduleRestart(3500L)
        }
    }

    private fun createListener(): RecognitionListener {
        return object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                restartDelayMs = 600L
            }

            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}

            override fun onError(error: Int) {
                if (destroyed) return
                val delay = when (error) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                        stopSelf()
                        return
                    }
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                        destroyRecognizer()
                        1000L
                    }
                    SpeechRecognizer.ERROR_CLIENT -> {
                        destroyRecognizer()
                        700L
                    }
                    SpeechRecognizer.ERROR_NO_MATCH,
                    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                        550L
                    }
                    else -> {
                        restartDelayMs = (restartDelayMs + 100L).coerceIn(550L, 800L)
                        restartDelayMs
                    }
                }
                scheduleRestart(delay)
            }

            override fun onPartialResults(partialResults: Bundle?) {
                checkMatches(partialResults)
            }

            override fun onResults(results: Bundle?) {
                if (!checkMatches(results)) {
                    scheduleRestart(600L)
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
        destroyRecognizer()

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

        // Resume background listening automatically after cooldown if session closes
        scheduleRestart(12_000L)
    }

    private fun scheduleRestart(delayMs: Long) {
        mainHandler.removeCallbacks(restartRunnable)
        if (!destroyed) {
            mainHandler.postDelayed(restartRunnable, delayMs)
        }
    }
}
