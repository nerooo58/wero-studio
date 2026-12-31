package com.nerooo58.werostudio

import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.view.Surface
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * Wero Studio CleanExportPlugin (v1.0.64)
 *
 * Pure Android API video export engine:
 * - Zero androidx.media3 dependencies
 * - Zero custom OpenGL / GLSL ES shaders or manual UV flips
 * - Zero OfflineAudioContext / JS Float32 PCM mixdown
 * - Encodes upright Canvas 2D frames via MediaCodec (H.264) + Surface.lockCanvas()
 *   with automatic same-codec YUV420 ByteBuffer fallback if Surface.lockCanvas() is unavailable.
 * - Mixes video audio, speech clips, and looped/ducked background music in fixed 4096-sample PCM
 *   chunks via MediaExtractor + MediaCodec -> AAC-LC (44.1 kHz stereo, 160 kbps) -> MediaMuxer.
 * - Streams finalized MP4 directly to Movies/Wero Studio (MediaStore) and cleans every resource
 *   inside finally.
 */
@CapacitorPlugin(name = "CleanExport")
class CleanExportPlugin : Plugin() {

    companion object {
        private const val TAG = "CleanExport"
        private const val VIDEO_MIME = MediaFormat.MIMETYPE_VIDEO_AVC
        private const val AUDIO_MIME = MediaFormat.MIMETYPE_AUDIO_AAC
        private const val TARGET_SAMPLE_RATE = 44100
        private const val TARGET_CHANNELS = 2
        private const val AUDIO_BITRATE = 160_000
        private const val PCM_CHUNK_FRAMES = 4096
        private const val INTEGRITY_MIN_BYTES = 1024L
        private const val INTEGRITY_TIMEOUT_SECONDS = 5L
        private const val DRAIN_TIMEOUT_US = 10_000L
        private const val RELATIVE_MOVIES_DIR = "Movies/Wero Studio"

        private fun MediaFormat.getIntegerOrDefault(key: String, fallback: Int): Int {
            return try {
                if (containsKey(key)) getInteger(key) else fallback
            } catch (_: Exception) {
                fallback
            }
        }

        private fun safeReleaseSurface(surface: Surface?) {
            try {
                surface?.release()
            } catch (_: Exception) {
            }
        }

        private fun safeReleaseCodec(codec: MediaCodec?) {
            if (codec == null) return
            try {
                codec.stop()
            } catch (_: Exception) {
            }
            try {
                codec.release()
            } catch (_: Exception) {
            }
        }

        private fun safeReleaseMuxer(muxer: MediaMuxer?) {
            if (muxer == null) return
            try {
                muxer.stop()
            } catch (_: Exception) {
            }
            try {
                muxer.release()
            } catch (_: Exception) {
            }
        }

        private fun computeDeterministicPtsUs(frameIndex: Long, fps: Int): Long {
            val safeFps = max(1, fps).toDouble()
            return Math.round(frameIndex.coerceAtLeast(0L).toDouble() * 1_000_000.0 / safeFps)
        }

        private fun clampMonotonicPtsUs(candidatePtsUs: Long, lastPtsUs: Long): Long {
            val nonNegative = candidatePtsUs.coerceAtLeast(0L)
            return if (lastPtsUs >= 0L) max(lastPtsUs + 1L, nonNegative) else nonNegative
        }

        private fun configureEncoderFormatSafe(codec: MediaCodec, format: MediaFormat) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                format.setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
            }
            try {
                codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            } catch (e: Exception) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    Log.w(TAG, "Encoder rejected KEY_MAX_B_FRAMES=0 (${e.message}); retrying with encoder default.")
                    try {
                        codec.reset()
                    } catch (_: Exception) {
                    }
                    val fallbackFmt = MediaFormat.createVideoFormat(
                        format.getString(MediaFormat.KEY_MIME) ?: VIDEO_MIME,
                        format.getInteger(MediaFormat.KEY_WIDTH),
                        format.getInteger(MediaFormat.KEY_HEIGHT)
                    ).apply {
                        setInteger(MediaFormat.KEY_COLOR_FORMAT, format.getInteger(MediaFormat.KEY_COLOR_FORMAT))
                        setInteger(MediaFormat.KEY_BIT_RATE, format.getInteger(MediaFormat.KEY_BIT_RATE))
                        setInteger(MediaFormat.KEY_FRAME_RATE, format.getInteger(MediaFormat.KEY_FRAME_RATE))
                        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, format.getInteger(MediaFormat.KEY_I_FRAME_INTERVAL))
                    }
                    codec.configure(fallbackFmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                } else {
                    throw e
                }
            }
        }
    }

    private data class EnvelopePoint(val timeSec: Double, val gain: Float)

    private data class AudioTrackSpec(
        val id: String,
        val uri: Uri?,
        val stagedFile: File?,
        val timelineStartMs: Long,
        val sourceStartMs: Long,
        val durationMs: Long,
        val gain: Float,
        val loop: Boolean,
        val envelope: List<EnvelopePoint>
    )

    private data class ProfileAttempt(
        val width: Int,
        val height: Int,
        val fps: Int,
        val bitrate: Int
    )

    private class ActiveSession(
        val sessionId: String,
        val outDir: File,
        val tempVideoFile: File,
        val requestedFileName: String,
        val requestedWidth: Int,
        val requestedHeight: Int,
        val requestedFps: Int,
        val totalDurationMs: Long,
        val totalFrames: Int,
        val saveToGallery: Boolean,
        val keepPreviewCopy: Boolean,
        var actualWidth: Int,
        var actualHeight: Int,
        var actualFps: Int,
        var actualBitrate: Int,
        var downgraded: Boolean,
        var downgradeTag: String,
        var downgradeNotice: String?,
        var videoEncoderName: String,
        var inputMode: String, // "surface" | "bytebuffer"
        var colorFormat: Int,
        var videoCodec: MediaCodec,
        var inputSurface: Surface?,
        var videoMuxer: MediaMuxer,
        var videoTrackIndex: Int = -1,
        var muxerStarted: Boolean = false,
        var framesWritten: Int = 0,
        var lastPtsUs: Long = -1L,
        var lastMuxedVideoPtsUs: Long = -1L,
        var muxedVideoSampleCount: Int = 0,
        var lastMuxedAudioPtsUs: Long = -1L,
        val startedAtNano: Long = System.nanoTime(),
        val pendingVideoPtsUs: ArrayDeque<Long> = ArrayDeque(),
        val bufferInfo: MediaCodec.BufferInfo = MediaCodec.BufferInfo(),
        val cancelled: AtomicBoolean = AtomicBoolean(false),
        val released: AtomicBoolean = AtomicBoolean(false),
        val paint: Paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG),
        var argbScratch: IntArray? = null,
        var yuvScratch: ByteArray? = null
    ) {
        val stagedAudioFiles = mutableMapOf<String, File>()
        val stagedAudioStreams = mutableMapOf<String, BufferedOutputStream>()
    }

    private val workerThread = HandlerThread("wero-clean-export").apply { start() }
    private val workerHandler = Handler(workerThread.looper)
    private val integrityExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "wero-clean-integrity").apply { isDaemon = true }
    }

    @Volatile
    private var activeSession: ActiveSession? = null

    override fun handleOnDestroy() {
        val session = activeSession
        activeSession = null
        if (session != null) {
            session.cancelled.set(true)
            workerHandler.post { releaseSessionResources(session, deleteVideoTemp = true) }
        }
        integrityExecutor.shutdownNow()
        workerThread.quitSafely()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        workerHandler.post {
            try {
                val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
                val memInfo = ActivityManager.MemoryInfo()
                am.getMemoryInfo(memInfo)

                val hwEncoders = listHardwareAvcEncoders()
                val preferred = hwEncoders.firstOrNull()

                val res = JSObject().apply {
                    put("platform", "android")
                    put("engine", "clean_android_mediacodec")
                    put("androidVersion", Build.VERSION.RELEASE ?: "")
                    put("sdkInt", Build.VERSION.SDK_INT)
                    put("model", Build.MODEL ?: "")
                    put("totalRamMb", (memInfo.totalMem / (1024L * 1024L)).toInt())
                    put("availableRamMb", (memInfo.availMem / (1024L * 1024L)).toInt())
                    put("lowMemory", memInfo.lowMemory)
                    put("hasHardwareH264", preferred != null)
                    put("preferredEncoderName", preferred?.name ?: "")
                }
                call.resolve(res)
            } catch (e: Exception) {
                call.reject("Cihaz yetenekleri okunamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            }
        }
    }

    @PluginMethod
    fun startSession(call: PluginCall) {
        val reqWidth = ensureEven((call.getInt("width") ?: 1920).coerceIn(320, 3840))
        val reqHeight = ensureEven((call.getInt("height") ?: 1080).coerceIn(320, 3840))
        val reqFps = (call.getInt("fps") ?: 30).coerceIn(15, 60)
        val totalFrames = (call.getInt("totalFrames") ?: 0).coerceAtLeast(1)
        val totalDurationMs = (call.getDouble("totalDurationMs") ?: 0.0).toLong().coerceAtLeast(100L)
        val saveToGallery = call.getBoolean("saveToGallery") ?: true
        val keepPreviewCopy = call.getBoolean("keepPreviewCopy") ?: true
        val fileName = sanitizeVideoFileName(
            call.getString("fileName") ?: "wero-studio-${System.currentTimeMillis()}.mp4"
        )

        workerHandler.post {
            try {
                // Clean up any stale previous session safely
                activeSession?.let {
                    it.cancelled.set(true)
                    releaseSessionResources(it, deleteVideoTemp = true)
                    activeSession = null
                }

                val outDir = File(context.cacheDir, "clean_export_out")
                if (!outDir.exists()) outDir.mkdirs()
                cleanupOldFiles(outDir, maxAgeMs = 2L * 60L * 60L * 1000L)

                if (outDir.usableSpace < 32L * 1024L * 1024L) {
                    call.reject("Cihaz önbelleğinde yeterli boş alan yok (en az 32 MB gerekli).")
                    return@post
                }

                val sessionId = "clean_${UUID.randomUUID().toString().replace("-", "").take(12)}"
                val tempVideoFile = File(outDir, "${sessionId}_vid.mp4")
                val attempts = buildProfileFallbackChain(reqWidth, reqHeight, reqFps)

                var openedSession: ActiveSession? = null
                var lastErr: Exception? = null

                for ((idx, attempt) in attempts.withIndex()) {
                    var codec: MediaCodec? = null
                    var surface: Surface? = null
                    var muxer: MediaMuxer? = null
                    try {
                        val encInfo = selectPreferredAvcEncoder()
                        codec = if (encInfo != null) {
                            MediaCodec.createByCodecName(encInfo.name)
                        } else {
                            MediaCodec.createEncoderByType(VIDEO_MIME)
                        }
                        val format = MediaFormat.createVideoFormat(VIDEO_MIME, attempt.width, attempt.height).apply {
                            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                            setInteger(MediaFormat.KEY_BIT_RATE, attempt.bitrate)
                            setInteger(MediaFormat.KEY_FRAME_RATE, attempt.fps)
                            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
                        }
                        configureEncoderFormatSafe(codec, format)
                        surface = codec.createInputSurface()
                        codec.start()
                        muxer = MediaMuxer(tempVideoFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

                        val isDowngraded = idx > 0
                        val actualShort = min(attempt.width, attempt.height)
                        val resLabel = if (actualShort <= 720) "720p" else "1080p"
                        val downgradeTag = if (isDowngraded) "_${resLabel}${attempt.fps}" else ""
                        val downgradeNotice = if (isDowngraded) {
                            val reqShort = min(reqWidth, reqHeight)
                            val reqLabel = if (reqShort <= 720) "720p" else "1080p"
                            "Donanım sınırları nedeniyle çıktı $reqLabel $reqFps FPS yerine $resLabel ${attempt.fps} FPS olarak oluşturuldu."
                        } else {
                            null
                        }

                        openedSession = ActiveSession(
                            sessionId = sessionId,
                            outDir = outDir,
                            tempVideoFile = tempVideoFile,
                            requestedFileName = fileName,
                            requestedWidth = reqWidth,
                            requestedHeight = reqHeight,
                            requestedFps = reqFps,
                            totalDurationMs = totalDurationMs,
                            totalFrames = totalFrames,
                            saveToGallery = saveToGallery,
                            keepPreviewCopy = keepPreviewCopy,
                            actualWidth = attempt.width,
                            actualHeight = attempt.height,
                            actualFps = attempt.fps,
                            actualBitrate = attempt.bitrate,
                            downgraded = isDowngraded,
                            downgradeTag = downgradeTag,
                            downgradeNotice = downgradeNotice,
                            videoEncoderName = codec.name,
                            inputMode = "surface",
                            colorFormat = MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface,
                            videoCodec = codec,
                            inputSurface = surface,
                            videoMuxer = muxer
                        )
                        break
                    } catch (e: Exception) {
                        lastErr = e
                        Log.w(TAG, "Profile ${attempt.width}x${attempt.height}@${attempt.fps} failed: ${e.message}")
                        safeReleaseSurface(surface)
                        safeReleaseCodec(codec)
                        safeReleaseMuxer(muxer)
                        deleteQuietly(tempVideoFile)
                    }
                }

                if (openedSession == null) {
                    call.reject(
                        "Cihaz donanım video kodlayıcısı başlatılamadı: ${lastErr?.localizedMessage ?: "Bilinmeyen hata"}"
                    )
                    return@post
                }

                activeSession = openedSession
                CrashLogManager.setExportContext(
                    "CleanExport Native",
                    "${openedSession.actualWidth}x${openedSession.actualHeight} @${openedSession.actualFps}fps",
                    "Kareler işleniyor"
                )
                val res = JSObject().apply {
                    put("sessionId", openedSession.sessionId)
                    put("actualWidth", openedSession.actualWidth)
                    put("actualHeight", openedSession.actualHeight)
                    put("actualFps", openedSession.actualFps)
                    put("inputMode", openedSession.inputMode)
                    put("videoEncoderName", openedSession.videoEncoderName)
                    put("downgraded", openedSession.downgraded)
                    put("downgradeTag", openedSession.downgradeTag)
                    put("downgradeNotice", openedSession.downgradeNotice)
                }
                call.resolve(res)
            } catch (e: Exception) {
                call.reject("Dışa aktarma oturumu açılamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            }
        }
    }

    @PluginMethod
    fun pushFrame(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val dataBase64 = call.getString("dataBase64").orEmpty()
        val frameIndex = (call.getInt("frameIndex") ?: 0).coerceAtLeast(0)
        val repeatCount = (call.getInt("repeatCount") ?: 1).coerceIn(1, 30)

        workerHandler.post {
            val session = activeSession
            if (session == null || session.sessionId != sessionId) {
                call.reject("Dışa aktarma oturumu bulunamadı.")
                return@post
            }
            if (session.cancelled.get()) {
                call.reject("Dışa aktarma iptal edildi.")
                return@post
            }
            if (dataBase64.isEmpty()) {
                call.reject("Boş video karesi alındı.")
                return@post
            }

            var bitmap: Bitmap? = null
            try {
                val rawBytes = Base64.decode(dataBase64, Base64.DEFAULT)
                val opts = BitmapFactory.Options().apply {
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                    inScaled = false
                }
                bitmap = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, opts)
                if (bitmap == null) {
                    call.reject("Video karesi çözülemedi (kare $frameIndex).")
                    return@post
                }

                val destRect = Rect(0, 0, session.actualWidth, session.actualHeight)

                for (r in 0 until repeatCount) {
                    if (session.cancelled.get()) {
                        call.reject("Dışa aktarma iptal edildi.")
                        return@post
                    }
                    // Deterministic timeline PTS (never derived from wall-clock System.nanoTime())
                    val targetFrameIndex = frameIndex.toLong() + r.toLong()
                    val exactPtsUs = computeDeterministicPtsUs(targetFrameIndex, session.actualFps)
                    val ptsUs = clampMonotonicPtsUs(exactPtsUs, session.lastPtsUs)
                    var drawn = false

                    if (session.inputMode == "surface") {
                        val surface = session.inputSurface
                        if (surface != null) {
                            try {
                                val canvas: Canvas = surface.lockCanvas(null)
                                try {
                                    canvas.drawColor(Color.BLACK)
                                    canvas.drawBitmap(bitmap, null, destRect, session.paint)
                                } finally {
                                    surface.unlockCanvasAndPost(canvas)
                                }
                                session.pendingVideoPtsUs.addLast(ptsUs)
                                drainVideoEncoder(session, endOfStream = false)
                                drawn = true
                            } catch (surfaceErr: Exception) {
                                // Only switch once if lockCanvas is unsupported on this device
                                if (session.framesWritten == 0) {
                                    Log.w(TAG, "Surface.lockCanvas rejected (${surfaceErr.message}); switching same MediaCodec to YUV420 ByteBuffer mode.")
                                    session.pendingVideoPtsUs.clear()
                                    switchSessionToByteBufferMode(session)
                                } else {
                                    throw surfaceErr
                                }
                            }
                        } else {
                            switchSessionToByteBufferMode(session)
                        }
                    }

                    if (!drawn) {
                        val queued = encodeBitmapViaByteBuffer(session, bitmap, ptsUs)
                        if (queued) {
                            session.pendingVideoPtsUs.addLast(ptsUs)
                        }
                        drainVideoEncoder(session, endOfStream = false)
                    }

                    session.lastPtsUs = ptsUs
                    session.framesWritten++
                }

                val res = JSObject().apply {
                    put("accepted", true)
                    put("frameIndex", frameIndex)
                    put("repeatCount", repeatCount)
                    put("framesWritten", session.framesWritten)
                    put("inputMode", session.inputMode)
                    put("lastPtsUs", session.lastPtsUs)
                }
                call.resolve(res)
            } catch (oom: OutOfMemoryError) {
                session.cancelled.set(true)
                releaseSessionResources(session, deleteVideoTemp = true)
                activeSession = null
                call.reject("Video karesi işlenirken bellek doldu (OOM). 720p 30 FPS ile tekrar deneyin.")
            } catch (e: Exception) {
                call.reject("Kare kodlama hatası: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                if (bitmap != null && !bitmap.isRecycled) {
                    bitmap.recycle()
                }
            }
        }
    }

    @PluginMethod
    fun openAudioStage(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val audioId = sanitizeToken(call.getString("audioId") ?: "aud_${System.currentTimeMillis()}")
        workerHandler.post {
            val session = activeSession
            if (session == null || session.sessionId != sessionId) {
                call.reject("Dışa aktarma oturumu bulunamadı.")
                return@post
            }
            try {
                val f = File(session.outDir, "${sessionId}_${audioId}.tmp")
                val out = BufferedOutputStream(FileOutputStream(f), 64 * 1024)
                session.stagedAudioFiles[audioId] = f
                session.stagedAudioStreams[audioId] = out
                call.resolve(JSObject().apply { put("audioId", audioId) })
            } catch (e: Exception) {
                call.reject("Geçici ses dosyası oluşturulamadı: ${e.localizedMessage}")
            }
        }
    }

    @PluginMethod
    fun writeAudioChunk(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val audioId = sanitizeToken(call.getString("audioId").orEmpty())
        val data = call.getString("data").orEmpty()
        workerHandler.post {
            val session = activeSession
            val stream = session?.stagedAudioStreams?.get(audioId)
            if (session == null || session.sessionId != sessionId || stream == null) {
                call.reject("Geçici ses akışı bulunamadı.")
                return@post
            }
            try {
                val bytes = Base64.decode(data, Base64.DEFAULT)
                stream.write(bytes)
                call.resolve(JSObject().apply { put("bytesWritten", bytes.size) })
            } catch (e: Exception) {
                call.reject("Ses parçası yazılamadı: ${e.localizedMessage}")
            }
        }
    }

    @PluginMethod
    fun finishAudioStage(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val audioId = sanitizeToken(call.getString("audioId").orEmpty())
        workerHandler.post {
            val session = activeSession
            if (session == null || session.sessionId != sessionId) {
                call.reject("Dışa aktarma oturumu bulunamadı.")
                return@post
            }
            try {
                session.stagedAudioStreams.remove(audioId)?.let {
                    it.flush()
                    it.close()
                }
                val f = session.stagedAudioFiles[audioId]
                call.resolve(JSObject().apply {
                    put("audioId", audioId)
                    put("path", f?.absolutePath ?: "")
                })
            } catch (e: Exception) {
                call.reject("Geçici ses dosyası kapatılamadı: ${e.localizedMessage}")
            }
        }
    }

    @PluginMethod
    fun finishSession(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val audioTracksArr = call.getArray("audioTracks")
        val sfxEventsArr = call.getArray("sfxEvents")

        workerHandler.post {
            val session = activeSession
            if (session == null || session.sessionId != sessionId) {
                call.reject("Dışa aktarma oturumu bulunamadı.")
                return@post
            }
            var finalOutputFile: File? = null
            var previewCopyFile: File? = null
            try {
                if (session.cancelled.get()) {
                    throw IllegalStateException("Dışa aktarma iptal edildi.")
                }

                // 1) Finalize H.264 video track
                if (session.inputMode == "surface") {
                    try {
                        session.videoCodec.signalEndOfInputStream()
                    } catch (_: Exception) {
                    }
                } else {
                    queueByteBufferEos(session)
                }
                drainVideoEncoder(session, endOfStream = true)
                stopAndReleaseVideoWriterOnly(session)

                if (!session.tempVideoFile.exists() || session.tempVideoFile.length() <= INTEGRITY_MIN_BYTES) {
                    throw IllegalStateException("Kodlanan video dosyası boş veya geçersiz oluştu.")
                }

                val frameDurUs = Math.round(1_000_000.0 / max(1, session.actualFps).toDouble()).coerceAtLeast(1L)
                val finalVideoFrames = max(session.muxedVideoSampleCount, session.framesWritten)
                val alignedVideoDurationMs = if (session.lastMuxedVideoPtsUs >= 0L) {
                    Math.round((session.lastMuxedVideoPtsUs + frameDurUs).toDouble() / 1000.0).coerceAtLeast(100L)
                } else {
                    session.totalDurationMs
                }

                // 2) Native streaming PCM mix (tracks + offline synthesized SFX) -> AAC-LC -> mux with lossless H.264 copy
                val audioSpecs = parseAudioTrackSpecs(session, audioTracksArr)
                val sfxEvents = parseSfxEventSpecs(sfxEventsArr)
                var audioIncluded = false
                if ((audioSpecs.isNotEmpty() || sfxEvents.isNotEmpty()) && !session.cancelled.get()) {
                    CrashLogManager.setExportContext(
                        "CleanExport Native",
                        "${session.actualWidth}x${session.actualHeight} @${session.actualFps}fps",
                        "Ses karıştırılıyor..."
                    )
                    val mixedFile = File(session.outDir, "${sessionId}_final.mp4")
                    val audioResult = try {
                        muxVideoWithMixedAudioStreaming(
                            videoOnlyMp4 = session.tempVideoFile,
                            outputMp4 = mixedFile,
                            tracks = audioSpecs,
                            sfxEvents = sfxEvents,
                            totalDurationMs = alignedVideoDurationMs,
                            cancelled = session.cancelled
                        )
                    } catch (audioErr: Exception) {
                        Log.w(TAG, "Audio mixing skipped due to error: ${audioErr.message}")
                        deleteQuietly(mixedFile)
                        AudioMuxResult(success = false, lastVideoPtsUs = session.lastMuxedVideoPtsUs, lastAudioPtsUs = -1L)
                    }
                    if (audioResult.lastVideoPtsUs >= 0L) {
                        session.lastMuxedVideoPtsUs = audioResult.lastVideoPtsUs
                    }
                    if (audioResult.lastAudioPtsUs >= 0L) {
                        session.lastMuxedAudioPtsUs = audioResult.lastAudioPtsUs
                    }
                    if (audioResult.success && mixedFile.exists() && mixedFile.length() > INTEGRITY_MIN_BYTES) {
                        finalOutputFile = mixedFile
                        audioIncluded = true
                    } else {
                        deleteQuietly(mixedFile)
                        finalOutputFile = session.tempVideoFile
                    }
                } else {
                    finalOutputFile = session.tempVideoFile
                }

                if (session.cancelled.get()) {
                    throw IllegalStateException("Dışa aktarma iptal edildi.")
                }

                // 3) Append downgrade tag to filename if needed
                val finalFileName = appendFileTag(session.requestedFileName, session.downgradeTag)

                // 4) Optional fast local preview copy for WebView playback
                var previewUri: String? = null
                if (session.keepPreviewCopy) {
                    val previewDir = File(context.cacheDir, "clean_preview")
                    if (!previewDir.exists()) previewDir.mkdirs()
                    cleanupOldFiles(previewDir, maxAgeMs = 60L * 60L * 1000L)
                    previewCopyFile = File(previewDir, finalFileName)
                    copyFileStreaming(finalOutputFile, previewCopyFile)
                    previewUri = Uri.fromFile(previewCopyFile).toString()
                }

                // 5) Save directly to Movies/Wero Studio via MediaStore (streaming)
                CrashLogManager.setExportContext(
                    "CleanExport Native",
                    "${session.actualWidth}x${session.actualHeight} @${session.actualFps}fps",
                    "MP4 kaydediliyor..."
                )
                var savedNativeUri: String? = null
                var savedLocation: String? = null
                if (session.saveToGallery) {
                    val saved = saveVideoToGalleryStreaming(finalOutputFile, finalFileName)
                    savedNativeUri = saved.first
                    savedLocation = saved.second
                }

                // 6) Ultra-fast existence + size check (hard 5s timeout, never hangs at %98)
                val checkTarget = finalOutputFile
                val fastCheck = runFastIntegrityCheck(checkTarget)
                val fileSizeBytes = checkTarget.length()

                val elapsedRealMs = ((System.nanoTime() - session.startedAtNano) / 1_000_000L).coerceAtLeast(0L)
                val lastVideoPtsMs = if (session.lastMuxedVideoPtsUs >= 0L) Math.round(session.lastMuxedVideoPtsUs.toDouble() / 1000.0) else 0L
                val lastAudioPtsMs = if (session.lastMuxedAudioPtsUs >= 0L) Math.round(session.lastMuxedAudioPtsUs.toDouble() / 1000.0) else -1L
                val summaryLog = "[CleanExport] Export tamamlandı | beklenenSüre=${session.totalDurationMs}ms | videoKare=$finalVideoFrames | sonVideoPts=${lastVideoPtsMs}ms | sonSesPts=${lastAudioPtsMs}ms | gerçekSüre=${elapsedRealMs}ms | mod=${session.inputMode}"
                Log.i(TAG, summaryLog)
                CrashLogManager.addBreadcrumb("CleanExport", summaryLog)

                CrashLogManager.setExportContext(
                    "CleanExport Native",
                    "${session.actualWidth}x${session.actualHeight} @${session.actualFps}fps",
                    "Tamamlandı"
                )

                val res = JSObject().apply {
                    put("nativeUri", savedNativeUri ?: previewUri)
                    put("previewUri", previewUri)
                    put("savedLocation", savedLocation ?: RELATIVE_MOVIES_DIR)
                    put("savedToGallery", session.saveToGallery && savedNativeUri != null)
                    put("fileName", finalFileName)
                    put("fileSizeBytes", fileSizeBytes)
                    put("durationSec", alignedVideoDurationMs.toDouble() / 1000.0)
                    put("outputWidth", session.actualWidth)
                    put("outputHeight", session.actualHeight)
                    put("actualFps", session.actualFps)
                    put("videoEncoderName", session.videoEncoderName)
                    put("inputMode", session.inputMode)
                    put("audioIncluded", audioIncluded)
                    put("videoFramesWritten", finalVideoFrames)
                    put("lastVideoPtsMs", lastVideoPtsMs)
                    put("lastAudioPtsMs", lastAudioPtsMs)
                    put("elapsedRealMs", elapsedRealMs)
                    put("downgraded", session.downgraded)
                    put("downgradeTag", session.downgradeTag)
                    put("downgradeNotice", session.downgradeNotice)
                    put("integrityValid", fastCheck.valid)
                    put("integritySkipped", fastCheck.skipped)
                    put("integrityMessage", fastCheck.message)
                }
                call.resolve(res)
            } catch (oom: OutOfMemoryError) {
                deleteQuietly(previewCopyFile)
                call.reject("MP4 kaydedilirken bellek doldu (OOM).")
            } catch (e: Exception) {
                deleteQuietly(previewCopyFile)
                call.reject(e.localizedMessage ?: "MP4 tamamlanırken hata oluştu.")
            } finally {
                if (finalOutputFile != null && finalOutputFile != session.tempVideoFile) {
                    deleteQuietly(finalOutputFile)
                }
                releaseSessionResources(session, deleteVideoTemp = true)
                activeSession = null
            }
        }
    }

    @PluginMethod
    fun cancelSession(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val target = activeSession
        if (target != null && (sessionId.isEmpty() || target.sessionId == sessionId)) {
            target.cancelled.set(true)
            workerHandler.post {
                releaseSessionResources(target, deleteVideoTemp = true)
                if (activeSession === target) {
                    activeSession = null
                }
                call.resolve(JSObject().apply { put("cancelled", true) })
            }
        } else {
            call.resolve(JSObject().apply { put("cancelled", false) })
        }
    }

    // =========================================================================
    // Video Encoding Helpers (Surface + YUV420 ByteBuffer Fallback)
    // =========================================================================

    private fun switchSessionToByteBufferMode(session: ActiveSession) {
        safeReleaseSurface(session.inputSurface)
        session.inputSurface = null
        safeReleaseCodec(session.videoCodec)

        val encInfo = selectPreferredAvcEncoder()
        val chosenColor = pickYuv420ColorFormat(encInfo)
        val codec = if (encInfo != null) {
            MediaCodec.createByCodecName(encInfo.name)
        } else {
            MediaCodec.createEncoderByType(VIDEO_MIME)
        }
        val format = MediaFormat.createVideoFormat(VIDEO_MIME, session.actualWidth, session.actualHeight).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, chosenColor)
            setInteger(MediaFormat.KEY_BIT_RATE, session.actualBitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, session.actualFps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        configureEncoderFormatSafe(codec, format)
        codec.start()

        session.videoCodec = codec
        session.videoEncoderName = codec.name
        session.inputMode = "bytebuffer"
        session.colorFormat = chosenColor
    }

    private fun encodeBitmapViaByteBuffer(session: ActiveSession, bitmap: Bitmap, ptsUs: Long): Boolean {
        val w = session.actualWidth
        val h = session.actualHeight
        val scaled = if (bitmap.width == w && bitmap.height == h) bitmap else Bitmap.createScaledBitmap(bitmap, w, h, true)
        try {
            val argbSize = w * h
            val yuvSize = (w * h * 3) / 2
            val argb = session.argbScratch?.takeIf { it.size == argbSize } ?: IntArray(argbSize).also { session.argbScratch = it }
            val yuv = session.yuvScratch?.takeIf { it.size == yuvSize } ?: ByteArray(yuvSize).also { session.yuvScratch = it }

            scaled.getPixels(argb, 0, w, 0, 0, w, h)
            val semiPlanar = session.colorFormat == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar
            convertArgbToYuv420(argb, yuv, w, h, semiPlanar)

            val codec = session.videoCodec
            for (attempt in 0..8) {
                val inputIdx = codec.dequeueInputBuffer(DRAIN_TIMEOUT_US)
                if (inputIdx >= 0) {
                    val inputBuf = codec.getInputBuffer(inputIdx) ?: return false
                    inputBuf.clear()
                    val copyLen = min(inputBuf.remaining(), yuv.size)
                    inputBuf.put(yuv, 0, copyLen)
                    codec.queueInputBuffer(inputIdx, 0, copyLen, ptsUs, 0)
                    return true
                }
                drainVideoEncoder(session, endOfStream = false)
            }
            return false
        } finally {
            if (scaled !== bitmap && !scaled.isRecycled) {
                scaled.recycle()
            }
        }
    }

    private fun queueByteBufferEos(session: ActiveSession) {
        val codec = session.videoCodec
        for (attempt in 0..8) {
            val idx = codec.dequeueInputBuffer(DRAIN_TIMEOUT_US)
            if (idx >= 0) {
                codec.queueInputBuffer(idx, 0, 0, max(0L, session.lastPtsUs + 1L), MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                return
            }
            drainVideoEncoder(session, endOfStream = false)
        }
    }

    private fun convertArgbToYuv420(argb: IntArray, yuv: ByteArray, width: Int, height: Int, semiPlanar: Boolean) {
        val frameSize = width * height
        var yIndex = 0
        var uIndex = frameSize
        var vIndex = frameSize + frameSize / 4
        var uvIndex = frameSize

        for (j in 0 until height) {
            val rowOffset = j * width
            for (i in 0 until width) {
                val pixel = argb[rowOffset + i]
                val r = (pixel shr 16) and 0xFF
                val g = (pixel shr 8) and 0xFF
                val b = pixel and 0xFF

                val y = ((66 * r + 129 * g + 25 * b + 128) shr 8) + 16
                yuv[yIndex++] = y.coerceIn(0, 255).toByte()

                if ((j and 1) == 0 && (i and 1) == 0) {
                    val u = ((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128
                    val v = ((112 * r - 94 * g - 18 * b + 128) shr 8) + 128
                    if (semiPlanar) {
                        yuv[uvIndex++] = u.coerceIn(0, 255).toByte()
                        yuv[uvIndex++] = v.coerceIn(0, 255).toByte()
                    } else {
                        yuv[uIndex++] = u.coerceIn(0, 255).toByte()
                        yuv[vIndex++] = v.coerceIn(0, 255).toByte()
                    }
                }
            }
        }
    }

    private fun drainVideoEncoder(session: ActiveSession, endOfStream: Boolean) {
        val codec = session.videoCodec
        val info = session.bufferInfo
        var eosSeen = false
        var tryAgainCount = 0
        var totalSpins = 0
        val maxSpins = if (endOfStream) 2000 else 250

        while (!eosSeen && totalSpins < maxSpins) {
            totalSpins++
            val outIdx = codec.dequeueOutputBuffer(info, if (endOfStream) DRAIN_TIMEOUT_US else 0L)
            when {
                outIdx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                    if (!endOfStream) return
                    tryAgainCount++
                    if (tryAgainCount >= 250) return
                }
                outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    if (session.muxerStarted) {
                        throw IllegalStateException("Video output format changed twice")
                    }
                    session.videoTrackIndex = session.videoMuxer.addTrack(codec.outputFormat)
                    session.videoMuxer.start()
                    session.muxerStarted = true
                }
                outIdx >= 0 -> {
                    tryAgainCount = 0
                    val outBuf = codec.getOutputBuffer(outIdx)
                    if (outBuf != null && (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && info.size > 0 && session.muxerStarted) {
                        // Override encoder's wall-clock PTS with deterministic timeline PTS from FIFO queue
                        val queuedPtsUs = if (session.pendingVideoPtsUs.isNotEmpty()) {
                            session.pendingVideoPtsUs.removeFirst()
                        } else {
                            computeDeterministicPtsUs(session.muxedVideoSampleCount.toLong(), session.actualFps)
                        }
                        val deterministicPtsUs = clampMonotonicPtsUs(queuedPtsUs, session.lastMuxedVideoPtsUs)
                        info.presentationTimeUs = deterministicPtsUs
                        outBuf.position(info.offset)
                        outBuf.limit(info.offset + info.size)
                        session.videoMuxer.writeSampleData(session.videoTrackIndex, outBuf, info)
                        session.lastMuxedVideoPtsUs = deterministicPtsUs
                        session.muxedVideoSampleCount++
                    }
                    codec.releaseOutputBuffer(outIdx, false)
                    if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        eosSeen = true
                    }
                }
            }
        }
    }

    // =========================================================================
    // Native Streaming Audio Mixing (Fixed 4096-sample PCM chunks -> AAC-LC)
    // =========================================================================

    private class StreamingPcmReader(val spec: AudioTrackSpec) {
        private var extractor: MediaExtractor? = null
        private var codec: MediaCodec? = null
        private var wavStream: java.io.RandomAccessFile? = null
        private var wavDataStart = 0L
        private var wavDataRemaining = 0L
        private var wavBitsPerSample = 16
        private var wavReadBuf = ByteArray(0)
        private var srcSampleRate = TARGET_SAMPLE_RATE
        private var srcChannels = TARGET_CHANNELS
        private var inputDone = false
        private var outputDone = false
        private var pendingPcm = ShortArray(0)
        private var pendingFramePos = 0.0
        private val info = MediaCodec.BufferInfo()
        private var initialized = false

        private fun tryOpenWavDirect(file: File): Boolean {
            if (!file.exists() || file.length() < 44L) return false
            var raf: java.io.RandomAccessFile? = null
            return try {
                raf = java.io.RandomAccessFile(file, "r")
                val header = ByteArray(12)
                if (raf.read(header) != 12) {
                    raf.close()
                    return false
                }
                val riff = String(header, 0, 4, Charsets.US_ASCII)
                val wave = String(header, 8, 4, Charsets.US_ASCII)
                if (riff != "RIFF" || wave != "WAVE") {
                    raf.close()
                    return false
                }
                var audioFormat = 0
                var channels = 1
                var sampleRate = TARGET_SAMPLE_RATE
                var bitsPerSample = 16
                var dataStart = -1L
                var dataSize = 0L
                val chunkHdr = ByteArray(8)
                while (raf.filePointer + 8L <= raf.length()) {
                    if (raf.read(chunkHdr) != 8) break
                    val id = String(chunkHdr, 0, 4, Charsets.US_ASCII)
                    val bb = ByteBuffer.wrap(chunkHdr, 4, 4).order(ByteOrder.LITTLE_ENDIAN)
                    val size = bb.int.toLong() and 0xFFFFFFFFL
                    val payloadPos = raf.filePointer
                    if (id == "fmt " && size >= 16L) {
                        val fmtBuf = ByteArray(16)
                        if (raf.read(fmtBuf) != 16) break
                        val fbb = ByteBuffer.wrap(fmtBuf).order(ByteOrder.LITTLE_ENDIAN)
                        audioFormat = fbb.short.toInt() and 0xFFFF
                        channels = fbb.short.toInt() and 0xFFFF
                        sampleRate = fbb.int
                        fbb.int // byteRate
                        fbb.short // blockAlign
                        bitsPerSample = fbb.short.toInt() and 0xFFFF
                    } else if (id == "data") {
                        dataStart = payloadPos
                        dataSize = min(size, (raf.length() - payloadPos).coerceAtLeast(0L))
                        break
                    }
                    val nextPos = payloadPos + size + (size and 1L)
                    if (nextPos <= payloadPos || nextPos > raf.length()) break
                    raf.seek(nextPos)
                }
                if (audioFormat != 1 || dataStart < 0L || (bitsPerSample != 16 && bitsPerSample != 8) || channels !in 1..2) {
                    raf.close()
                    return false
                }
                val bytesPerFrame = channels * (bitsPerSample / 8)
                val skipBytes = if (spec.sourceStartMs > 0L) {
                    val skipFrames = (spec.sourceStartMs * sampleRate.toLong()) / 1000L
                    (skipFrames * bytesPerFrame).coerceIn(0L, dataSize)
                } else {
                    0L
                }
                raf.seek(dataStart + skipBytes)
                wavStream = raf
                wavDataStart = dataStart + skipBytes
                wavDataRemaining = (dataSize - skipBytes).coerceAtLeast(0L)
                wavBitsPerSample = bitsPerSample
                wavReadBuf = ByteArray(PCM_CHUNK_FRAMES * bytesPerFrame)
                srcSampleRate = sampleRate.coerceIn(8000, 96000)
                srcChannels = channels
                initialized = true
                true
            } catch (_: Exception) {
                try {
                    raf?.close()
                } catch (_: Exception) {
                }
                false
            }
        }

        fun open(context: Context): Boolean {
            val directFile = spec.stagedFile ?: spec.uri?.let {
                if (it.scheme == "file" && !it.path.isNullOrEmpty()) File(it.path!!) else null
            }
            if (directFile != null && tryOpenWavDirect(directFile)) {
                return true
            }
            val uri = spec.uri ?: spec.stagedFile?.let { Uri.fromFile(it) } ?: return false
            return try {
                val ex = MediaExtractor()
                if (uri.scheme == "file" && !uri.path.isNullOrEmpty()) {
                    ex.setDataSource(uri.path!!)
                } else {
                    ex.setDataSource(context, uri, null)
                }
                var audioIdx = -1
                var audioFmt: MediaFormat? = null
                for (i in 0 until ex.trackCount) {
                    val f = ex.getTrackFormat(i)
                    val mime = f.getString(MediaFormat.KEY_MIME).orEmpty()
                    if (mime.startsWith("audio/")) {
                        audioIdx = i
                        audioFmt = f
                        break
                    }
                }
                if (audioIdx < 0 || audioFmt == null) {
                    ex.release()
                    return false
                }
                ex.selectTrack(audioIdx)
                if (spec.sourceStartMs > 0L) {
                    ex.seekTo(spec.sourceStartMs * 1000L, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
                }
                val mime = audioFmt.getString(MediaFormat.KEY_MIME) ?: return false
                srcSampleRate = audioFmt.getIntegerOrDefault(MediaFormat.KEY_SAMPLE_RATE, TARGET_SAMPLE_RATE)
                srcChannels = audioFmt.getIntegerOrDefault(MediaFormat.KEY_CHANNEL_COUNT, TARGET_CHANNELS).coerceIn(1, 2)

                val dec = MediaCodec.createDecoderByType(mime)
                dec.configure(audioFmt, null, null, 0)
                dec.start()
                extractor = ex
                codec = dec
                initialized = true
                true
            } catch (e: Exception) {
                Log.w(TAG, "Audio track open failed (${spec.id}): ${e.message}")
                release()
                false
            }
        }

        private fun resetForLoop() {
            val raf = wavStream
            if (raf != null) {
                try {
                    raf.seek(wavDataStart)
                    wavDataRemaining = (raf.length() - wavDataStart).coerceAtLeast(0L)
                    pendingPcm = ShortArray(0)
                    pendingFramePos = 0.0
                } catch (_: Exception) {
                    outputDone = true
                }
                return
            }
            val ex = extractor ?: return
            val dec = codec ?: return
            try {
                ex.seekTo(spec.sourceStartMs * 1000L, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
                dec.flush()
                inputDone = false
                outputDone = false
                pendingPcm = ShortArray(0)
                pendingFramePos = 0.0
            } catch (_: Exception) {
                outputDone = true
            }
        }

        fun readStereoResampled(destInterleaved: FloatArray, framesNeeded: Int, gain: Float) {
            if (!initialized || gain <= 0.0005f) return
            var outFrame = 0
            val ratio = srcSampleRate.toDouble() / TARGET_SAMPLE_RATE.toDouble()

            while (outFrame < framesNeeded) {
                val totalSrcFrames = pendingPcm.size / srcChannels
                val srcFrameIdx = pendingFramePos.toInt()
                if (srcFrameIdx >= totalSrcFrames) {
                    val carryOver = if (totalSrcFrames > 0) (pendingFramePos - totalSrcFrames) else 0.0
                    if (!decodeNextPcmChunk()) {
                        if (spec.loop) {
                            resetForLoop()
                            if (!decodeNextPcmChunk()) break
                        } else {
                            break
                        }
                    } else {
                        pendingFramePos = carryOver.coerceAtLeast(0.0)
                    }
                    continue
                }
                val sampleIdx = srcFrameIdx * srcChannels
                val left = pendingPcm[sampleIdx].toFloat() / 32768f
                val right = if (srcChannels > 1 && sampleIdx + 1 < pendingPcm.size) {
                    pendingPcm[sampleIdx + 1].toFloat() / 32768f
                } else {
                    left
                }
                destInterleaved[outFrame * 2] += left * gain
                destInterleaved[outFrame * 2 + 1] += right * gain
                outFrame++
                pendingFramePos += ratio
            }
        }

        private fun decodeNextPcmChunk(): Boolean {
            val raf = wavStream
            if (raf != null) {
                if (wavDataRemaining <= 0L) return false
                val bytesPerSample = wavBitsPerSample / 8
                val maxRead = min(wavReadBuf.size.toLong(), wavDataRemaining).toInt()
                val read = raf.read(wavReadBuf, 0, maxRead)
                if (read <= 0) {
                    wavDataRemaining = 0L
                    return false
                }
                wavDataRemaining -= read.toLong()
                val sampleCount = read / bytesPerSample
                if (sampleCount <= 0) return false
                val pcm = ShortArray(sampleCount)
                if (wavBitsPerSample == 16) {
                    ByteBuffer.wrap(wavReadBuf, 0, sampleCount * 2)
                        .order(ByteOrder.LITTLE_ENDIAN)
                        .asShortBuffer()
                        .get(pcm)
                } else {
                    for (i in 0 until sampleCount) {
                        val u8 = wavReadBuf[i].toInt() and 0xFF
                        pcm[i] = ((u8 - 128) shl 8).toShort()
                    }
                }
                pendingPcm = pcm
                pendingFramePos = 0.0
                return true
            }

            val ex = extractor ?: return false
            val dec = codec ?: return false
            if (outputDone) return false

            for (attempt in 0..24) {
                if (!inputDone) {
                    val inIdx = dec.dequeueInputBuffer(5_000L)
                    if (inIdx >= 0) {
                        val inBuf = dec.getInputBuffer(inIdx)
                        if (inBuf != null) {
                            val sampleSize = ex.readSampleData(inBuf, 0)
                            if (sampleSize < 0) {
                                dec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputDone = true
                            } else {
                                dec.queueInputBuffer(inIdx, 0, sampleSize, ex.sampleTime, 0)
                                ex.advance()
                            }
                        }
                    }
                }

                val outIdx = dec.dequeueOutputBuffer(info, 5_000L)
                when {
                    outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val fmt = dec.outputFormat
                        srcSampleRate = fmt.getIntegerOrDefault(MediaFormat.KEY_SAMPLE_RATE, srcSampleRate)
                        srcChannels = fmt.getIntegerOrDefault(MediaFormat.KEY_CHANNEL_COUNT, srcChannels).coerceIn(1, 2)
                    }
                    outIdx >= 0 -> {
                        val outBuf = dec.getOutputBuffer(outIdx)
                        var gotSamples = false
                        if (outBuf != null && info.size > 0) {
                            outBuf.position(info.offset)
                            outBuf.limit(info.offset + info.size)
                            val shortCount = info.size / 2
                            val pcm = ShortArray(shortCount)
                            outBuf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm)
                            pendingPcm = pcm
                            pendingFramePos = 0.0
                            gotSamples = shortCount > 0
                        }
                        dec.releaseOutputBuffer(outIdx, false)
                        if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            outputDone = true
                        }
                        if (gotSamples) return true
                        if (outputDone) return false
                    }
                    outIdx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                        if (inputDone) return false
                    }
                }
            }
            return false
        }

        fun release() {
            try {
                wavStream?.close()
            } catch (_: Exception) {
            }
            wavStream = null
            wavReadBuf = ByteArray(0)
            safeReleaseCodec(codec)
            codec = null
            try {
                extractor?.release()
            } catch (_: Exception) {
            }
            extractor = null
            pendingPcm = ShortArray(0)
            initialized = false
        }
    }

    private data class AudioMuxResult(
        val success: Boolean,
        val lastVideoPtsUs: Long,
        val lastAudioPtsUs: Long
    )

    private data class SfxEventSpec(
        val type: String,
        val startFrame: Long,
        val gainLinear: Float
    )

    private fun parseSfxEventSpecs(arr: JSArray?): List<SfxEventSpec> {
        if (arr == null || arr.length() == 0) return emptyList()
        val list = mutableListOf<SfxEventSpec>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val type = obj.optString("type", "").trim().lowercase()
            if (type !in setOf("whoosh", "pop", "click", "impact")) continue
            val startSec = obj.optDouble("startSec", -1.0)
            if (startSec < 0.0 || !startSec.isFinite()) continue
            val gainDb = obj.optDouble("gainDb", -21.0).coerceIn(-48.0, -6.0)
            val gainLinear = 10.0.pow(gainDb / 20.0).toFloat().coerceIn(0f, 1f)
            val startFrame = Math.round(startSec * TARGET_SAMPLE_RATE.toDouble()).coerceAtLeast(0L)
            list.add(SfxEventSpec(type = type, startFrame = startFrame, gainLinear = gainLinear))
        }
        return list.sortedBy { it.startFrame }
    }

    private fun synthesizeSfxWaveform(type: String, sampleRate: Int): FloatArray {
        val sr = sampleRate.coerceIn(8000, 96000)
        var rng = when (type) {
            "whoosh" -> 0x57484F4FL
            "click" -> 0x434C4943L
            else -> 0x494D5041L
        } and 0xFFFFFFFFL
        fun nextNoise(): Float {
            rng = (rng xor ((rng shl 13) and 0xFFFFFFFFL)) and 0xFFFFFFFFL
            rng = (rng xor (rng ushr 17)) and 0xFFFFFFFFL
            rng = (rng xor ((rng shl 5) and 0xFFFFFFFFL)) and 0xFFFFFFFFL
            return ((rng.toDouble() / 0xFFFFFFFFL.toDouble()) * 2.0 - 1.0).toFloat()
        }

        val samples: FloatArray = when (type) {
            "whoosh" -> {
                val len = max(1, Math.round(sr * 0.30).toInt())
                val out = FloatArray(len)
                var lp1 = 0f
                var lp2 = 0f
                for (i in 0 until len) {
                    val t = i.toDouble() / len.toDouble()
                    val env = (sin(PI * t.pow(0.72)) * (1.0 - t).pow(0.45)).toFloat()
                    val cutoff = (0.04 + 0.32 * sin(PI * t)).toFloat()
                    val n = nextNoise()
                    lp1 += cutoff * (n - lp1)
                    lp2 += cutoff * 0.65f * (lp1 - lp2)
                    out[i] = (lp1 - lp2 * 0.78f) * env * 2.2f
                }
                out
            }
            "pop" -> {
                val len = max(1, Math.round(sr * 0.11).toInt())
                val out = FloatArray(len)
                var phase = 0.0
                for (i in 0 until len) {
                    val t = i.toDouble() / len.toDouble()
                    val env = (min(1.0, t / 0.06) * exp(-t * 6.2)).toFloat()
                    val freq = 440.0 - 290.0 * t.pow(0.55)
                    phase += (2.0 * PI * freq) / sr.toDouble()
                    out[i] = (sin(phase) * env).toFloat()
                }
                out
            }
            "click" -> {
                val len = max(1, Math.round(sr * 0.045).toInt())
                val out = FloatArray(len)
                var phase = 0.0
                for (i in 0 until len) {
                    val t = i.toDouble() / len.toDouble()
                    val env = (min(1.0, t / 0.03) * exp(-t * 11.5)).toFloat()
                    val freq = 1950.0 - 750.0 * t
                    phase += (2.0 * PI * freq) / sr.toDouble()
                    out[i] = ((sin(phase) * 0.78 + nextNoise() * 0.22) * env).toFloat()
                }
                out
            }
            else -> {
                val len = max(1, Math.round(sr * 0.42).toInt())
                val out = FloatArray(len)
                var phase = 0.0
                var thumpLp = 0f
                for (i in 0 until len) {
                    val t = i.toDouble() / len.toDouble()
                    val subEnv = (min(1.0, t / 0.018) * exp(-t * 4.8)).toFloat()
                    val freq = 128.0 * exp(-t * 3.1) + 34.0
                    phase += (2.0 * PI * freq) / sr.toDouble()
                    val noiseEnv = exp(-t * 16.0).toFloat()
                    thumpLp += 0.14f * (nextNoise() - thumpLp)
                    out[i] = (sin(phase).toFloat() * subEnv * 0.85f) + (thumpLp * noiseEnv * 1.4f)
                }
                out
            }
        }

        var maxAbs = 0f
        for (s in samples) {
            val a = abs(s)
            if (a > maxAbs) maxAbs = a
        }
        if (maxAbs > 0.0001f) {
            val scale = 0.92f / maxAbs
            for (i in samples.indices) {
                samples[i] = (samples[i] * scale).coerceIn(-1f, 1f)
            }
        }
        return samples
    }

    private fun muxVideoWithMixedAudioStreaming(
        videoOnlyMp4: File,
        outputMp4: File,
        tracks: List<AudioTrackSpec>,
        sfxEvents: List<SfxEventSpec>,
        totalDurationMs: Long,
        cancelled: AtomicBoolean
    ): AudioMuxResult {
        val readers = mutableListOf<StreamingPcmReader>()
        val sfxBuffers = HashMap<String, FloatArray>()
        var videoExtractor: MediaExtractor? = null
        var aacCodec: MediaCodec? = null
        var muxer: MediaMuxer? = null
        var lastMuxedVideoPtsUs = -1L
        var lastMuxedAudioPtsUs = -1L

        try {
            // Open only valid readable audio sources
            for (spec in tracks) {
                val r = StreamingPcmReader(spec)
                if (r.open(context)) {
                    readers.add(r)
                }
            }
            if (sfxEvents.isNotEmpty()) {
                for (ev in sfxEvents) {
                    if (!sfxBuffers.containsKey(ev.type)) {
                        sfxBuffers[ev.type] = synthesizeSfxWaveform(ev.type, TARGET_SAMPLE_RATE)
                    }
                }
            }
            if (readers.isEmpty() && sfxEvents.isEmpty()) {
                return AudioMuxResult(success = false, lastVideoPtsUs = -1L, lastAudioPtsUs = -1L)
            }

            val extractor = MediaExtractor().apply { setDataSource(videoOnlyMp4.absolutePath) }
            videoExtractor = extractor
            var srcVideoIdx = -1
            var srcVideoFmt: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val f = extractor.getTrackFormat(i)
                if (f.getString(MediaFormat.KEY_MIME).orEmpty().startsWith("video/")) {
                    srcVideoIdx = i
                    srcVideoFmt = f
                    break
                }
            }
            if (srcVideoIdx < 0 || srcVideoFmt == null) {
                return AudioMuxResult(success = false, lastVideoPtsUs = -1L, lastAudioPtsUs = -1L)
            }
            extractor.selectTrack(srcVideoIdx)

            // Configure AAC-LC encoder (44.1 kHz, stereo, 160 kbps)
            val aacFmt = MediaFormat.createAudioFormat(AUDIO_MIME, TARGET_SAMPLE_RATE, TARGET_CHANNELS).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, AUDIO_BITRATE)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, PCM_CHUNK_FRAMES * TARGET_CHANNELS * 4)
            }
            val enc = MediaCodec.createEncoderByType(AUDIO_MIME)
            aacCodec = enc
            enc.configure(aacFmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            enc.start()

            // Align audio sample count strictly with the deterministic video timeline (0 µs origin)
            val totalSamples = Math.round((totalDurationMs.toDouble() / 1000.0) * TARGET_SAMPLE_RATE).coerceAtLeast(1L)
            val maxAudioPtsUs = totalDurationMs.coerceAtLeast(1L) * 1000L
            val mixFloat = FloatArray(PCM_CHUNK_FRAMES * TARGET_CHANNELS)
            val mixBytes = ByteArray(PCM_CHUNK_FRAMES * TARGET_CHANNELS * 2)
            val aacInfo = MediaCodec.BufferInfo()

            var writtenSamples = 0L
            var muxerStarted = false
            var outVideoTrack = -1
            var outAudioTrack = -1
            val outMuxer = MediaMuxer(outputMp4.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            muxer = outMuxer

            val ensureMuxerStarted = {
                if (!muxerStarted && outVideoTrack >= 0 && outAudioTrack >= 0) {
                    outMuxer.start()
                    muxerStarted = true
                }
            }

            outVideoTrack = outMuxer.addTrack(srcVideoFmt)

            val drainAac = { eos: Boolean ->
                var spin = 0
                var tryAgain = 0
                while (spin < 500) {
                    spin++
                    val outIdx = enc.dequeueOutputBuffer(aacInfo, if (eos) DRAIN_TIMEOUT_US else 0L)
                    when {
                        outIdx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                            if (!eos) break
                            tryAgain++
                            if (tryAgain >= 160) break
                        }
                        outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                            if (outAudioTrack < 0) {
                                outAudioTrack = outMuxer.addTrack(enc.outputFormat)
                                ensureMuxerStarted()
                            }
                        }
                        outIdx >= 0 -> {
                            tryAgain = 0
                            val buf = enc.getOutputBuffer(outIdx)
                            if (buf != null && (aacInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && aacInfo.size > 0 && muxerStarted) {
                                val alignedPtsUs = clampMonotonicPtsUs(aacInfo.presentationTimeUs, lastMuxedAudioPtsUs)
                                if (alignedPtsUs <= maxAudioPtsUs) {
                                    aacInfo.presentationTimeUs = alignedPtsUs
                                    buf.position(aacInfo.offset)
                                    buf.limit(aacInfo.offset + aacInfo.size)
                                    outMuxer.writeSampleData(outAudioTrack, buf, aacInfo)
                                    lastMuxedAudioPtsUs = alignedPtsUs
                                }
                            }
                            enc.releaseOutputBuffer(outIdx, false)
                            if ((aacInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break
                        }
                    }
                }
            }

            // Stream mixed 4096-sample PCM chunks into AAC encoder
            var videoCopied = false
            while (writtenSamples < totalSamples && !cancelled.get()) {
                val chunkFrames = min(PCM_CHUNK_FRAMES.toLong(), totalSamples - writtenSamples).toInt()
                mixFloat.fill(0f)
                val chunkStartSec = writtenSamples.toDouble() / TARGET_SAMPLE_RATE.toDouble()
                val chunkStartMs = (chunkStartSec * 1000.0).toLong()
                val chunkEndMs = chunkStartMs + ((chunkFrames.toDouble() / TARGET_SAMPLE_RATE.toDouble()) * 1000.0).toLong()

                for (reader in readers) {
                    val spec = reader.spec
                    val trackEndMs = if (spec.loop) totalDurationMs else (spec.timelineStartMs + spec.durationMs)
                    if (chunkEndMs <= spec.timelineStartMs || chunkStartMs >= trackEndMs) continue
                    val envGain = evaluateEnvelopeGain(spec.envelope, chunkStartSec, spec.gain)
                    reader.readStereoResampled(mixFloat, chunkFrames, envGain)
                }

                // Mix synthesized offline royalty-free SFX events directly into PCM chunk (zero OfflineAudioContext)
                if (sfxEvents.isNotEmpty()) {
                    val chunkStartFrame = writtenSamples
                    val chunkEndFrame = writtenSamples + chunkFrames.toLong()
                    for (ev in sfxEvents) {
                        val buf = sfxBuffers[ev.type] ?: continue
                        val evEndFrame = ev.startFrame + buf.size.toLong()
                        if (evEndFrame <= chunkStartFrame || ev.startFrame >= chunkEndFrame) continue
                        val overlapStart = max(chunkStartFrame, ev.startFrame)
                        val overlapEnd = min(chunkEndFrame, evEndFrame)
                        val gain = ev.gainLinear
                        for (f in overlapStart until overlapEnd) {
                            val outIdx = (f - chunkStartFrame).toInt() * TARGET_CHANNELS
                            val srcIdx = (f - ev.startFrame).toInt()
                            val sample = buf[srcIdx] * gain
                            mixFloat[outIdx] += sample
                            mixFloat[outIdx + 1] += sample
                        }
                    }
                }

                // Soft limiter / clamp to Int16 LE
                var byteCursor = 0
                for (s in 0 until chunkFrames * TARGET_CHANNELS) {
                    val v = (mixFloat[s].coerceIn(-1f, 1f) * 32767f).toInt()
                    mixBytes[byteCursor++] = (v and 0xFF).toByte()
                    mixBytes[byteCursor++] = ((v shr 8) and 0xFF).toByte()
                }

                val inIdx = enc.dequeueInputBuffer(DRAIN_TIMEOUT_US)
                if (inIdx >= 0) {
                    val inBuf = enc.getInputBuffer(inIdx)
                    if (inBuf != null) {
                        inBuf.clear()
                        inBuf.put(mixBytes, 0, byteCursor)
                        val ptsUs = Math.round((writtenSamples.toDouble() * 1_000_000.0) / TARGET_SAMPLE_RATE.toDouble())
                        enc.queueInputBuffer(inIdx, 0, byteCursor, ptsUs, 0)
                        writtenSamples += chunkFrames.toLong()
                    }
                }
                drainAac(false)

                // Copy video track packets once muxer has both track formats
                if (muxerStarted && !videoCopied) {
                    lastMuxedVideoPtsUs = copyVideoSamplesLossless(extractor, outMuxer, outVideoTrack)
                    videoCopied = true
                }
            }

            // Send EOS to AAC encoder and finish draining
            val eosInIdx = enc.dequeueInputBuffer(DRAIN_TIMEOUT_US)
            if (eosInIdx >= 0) {
                val endPtsUs = Math.round((writtenSamples.toDouble() * 1_000_000.0) / TARGET_SAMPLE_RATE.toDouble())
                enc.queueInputBuffer(eosInIdx, 0, 0, endPtsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            }
            drainAac(true)

            if (muxerStarted && !videoCopied) {
                lastMuxedVideoPtsUs = copyVideoSamplesLossless(extractor, outMuxer, outVideoTrack)
            }

            return AudioMuxResult(
                success = muxerStarted,
                lastVideoPtsUs = lastMuxedVideoPtsUs,
                lastAudioPtsUs = lastMuxedAudioPtsUs
            )
        } finally {
            readers.forEach { it.release() }
            safeReleaseCodec(aacCodec)
            try {
                videoExtractor?.release()
            } catch (_: Exception) {
            }
            safeReleaseMuxer(muxer)
        }
    }

    private fun copyVideoSamplesLossless(extractor: MediaExtractor, muxer: MediaMuxer, trackIndex: Int): Long {
        val sampleBuf = ByteBuffer.allocateDirect(1024 * 1024)
        val info = MediaCodec.BufferInfo()
        var lastPtsUs = -1L
        while (true) {
            sampleBuf.clear()
            val size = extractor.readSampleData(sampleBuf, 0)
            if (size < 0) break
            val alignedPtsUs = clampMonotonicPtsUs(extractor.sampleTime, lastPtsUs)
            info.offset = 0
            info.size = size
            info.presentationTimeUs = alignedPtsUs
            info.flags = if ((extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                MediaCodec.BUFFER_FLAG_KEY_FRAME
            } else {
                0
            }
            muxer.writeSampleData(trackIndex, sampleBuf, info)
            lastPtsUs = alignedPtsUs
            extractor.advance()
        }
        return lastPtsUs
    }

    private fun evaluateEnvelopeGain(points: List<EnvelopePoint>, timeSec: Double, baseGain: Float): Float {
        if (points.isEmpty()) return baseGain
        if (timeSec <= points.first().timeSec) return points.first().gain
        if (timeSec >= points.last().timeSec) return points.last().gain
        for (i in 0 until points.size - 1) {
            val a = points[i]
            val b = points[i + 1]
            if (timeSec in a.timeSec..b.timeSec) {
                val span = max(0.0001, b.timeSec - a.timeSec)
                val t = ((timeSec - a.timeSec) / span).toFloat()
                return a.gain + (b.gain - a.gain) * t
            }
        }
        return baseGain
    }

    private fun parseAudioTrackSpecs(session: ActiveSession, arr: JSArray?): List<AudioTrackSpec> {
        if (arr == null || arr.length() == 0) return emptyList()
        val list = mutableListOf<AudioTrackSpec>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val id = obj.optString("id", "aud_$i")
            val uriStr = obj.optString("uri", "").trim()
            val stagedId = obj.optString("stagedId", "").trim()
            val stagedFile = if (stagedId.isNotEmpty()) session.stagedAudioFiles[sanitizeToken(stagedId)] else null
            val uri = if (uriStr.isNotEmpty()) Uri.parse(uriStr) else null
            if (uri == null && (stagedFile == null || !stagedFile.exists())) continue

            val envList = mutableListOf<EnvelopePoint>()
            val envArr = obj.optJSONArray("envelopePoints")
            if (envArr != null) {
                for (j in 0 until envArr.length()) {
                    val p = envArr.optJSONObject(j) ?: continue
                    envList.add(EnvelopePoint(p.optDouble("timeSec", 0.0), p.optDouble("gain", 1.0).toFloat().coerceIn(0f, 2f)))
                }
            }
            list.add(
                AudioTrackSpec(
                    id = id,
                    uri = uri,
                    stagedFile = stagedFile,
                    timelineStartMs = obj.optDouble("timelineStartMs", 0.0).toLong().coerceAtLeast(0L),
                    sourceStartMs = obj.optDouble("sourceStartMs", 0.0).toLong().coerceAtLeast(0L),
                    durationMs = obj.optDouble("durationMs", session.totalDurationMs.toDouble()).toLong().coerceAtLeast(50L),
                    gain = obj.optDouble("gain", 1.0).toFloat().coerceIn(0f, 2f),
                    loop = obj.optBoolean("loop", false),
                    envelope = envList.sortedBy { it.timeSec }
                )
            )
        }
        return list
    }

    // =========================================================================
    // Storage, Fast 5s Check & Cleanup Helpers
    // =========================================================================

    private data class FastIntegrityResult(val valid: Boolean, val skipped: Boolean, val message: String)

    private fun runFastIntegrityCheck(file: File): FastIntegrityResult {
        val future = integrityExecutor.submit<FastIntegrityResult> {
            val exists = file.exists() && file.canRead()
            val size = if (exists) file.length() else 0L
            if (exists && size > INTEGRITY_MIN_BYTES) {
                FastIntegrityResult(valid = true, skipped = false, message = "Dosya doğrulandı ($size bayt).")
            } else {
                FastIntegrityResult(valid = false, skipped = false, message = "Çıktı dosyası boş veya bulunamadı.")
            }
        }
        return try {
            future.get(INTEGRITY_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } catch (_: TimeoutException) {
            future.cancel(true)
            val fallbackOk = file.exists() && file.length() > INTEGRITY_MIN_BYTES
            FastIntegrityResult(
                valid = fallbackOk,
                skipped = true,
                message = "Video kaydedildi; hızlı bütünlük kontrolü zaman aşımına uğradığı için atlandı."
            )
        } catch (e: Exception) {
            val fallbackOk = file.exists() && file.length() > INTEGRITY_MIN_BYTES
            FastIntegrityResult(
                valid = fallbackOk,
                skipped = fallbackOk,
                message = e.localizedMessage ?: "Bütünlük kontrolü tamamlanamadı."
            )
        }
    }

    private fun saveVideoToGalleryStreaming(sourceFile: File, fileName: String): Pair<String?, String> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, fileName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, RELATIVE_MOVIES_DIR)
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("MediaStore video kaydı oluşturulamadı.")
            try {
                resolver.openOutputStream(uri)?.use { out ->
                    BufferedInputStream(FileInputStream(sourceFile), 128 * 1024).use { input ->
                        input.copyTo(out, 128 * 1024)
                    }
                } ?: throw IllegalStateException("Galeri çıktı akışı açılamadı.")

                val doneValues = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(uri, doneValues, null, null)
                Pair(uri.toString(), RELATIVE_MOVIES_DIR)
            } catch (e: Exception) {
                try {
                    resolver.delete(uri, null, null)
                } catch (_: Exception) {
                }
                throw e
            }
        } else {
            @Suppress("DEPRECATION")
            val moviesDir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), "Wero Studio")
            if (!moviesDir.exists()) moviesDir.mkdirs()
            val dest = File(moviesDir, fileName)
            copyFileStreaming(sourceFile, dest)
            MediaScannerConnection.scanFile(context, arrayOf(dest.absolutePath), arrayOf("video/mp4"), null)
            Pair(Uri.fromFile(dest).toString(), RELATIVE_MOVIES_DIR)
        }
    }

    private fun stopAndReleaseVideoWriterOnly(session: ActiveSession) {
        safeReleaseSurface(session.inputSurface)
        session.inputSurface = null
        safeReleaseCodec(session.videoCodec)
        if (session.muxerStarted) {
            try {
                session.videoMuxer.stop()
            } catch (_: Exception) {
            }
            session.muxerStarted = false
        }
        try {
            session.videoMuxer.release()
        } catch (_: Exception) {
        }
    }

    private fun releaseSessionResources(session: ActiveSession, deleteVideoTemp: Boolean) {
        if (!session.released.compareAndSet(false, true)) return
        stopAndReleaseVideoWriterOnly(session)
        session.stagedAudioStreams.values.forEach {
            try {
                it.close()
            } catch (_: Exception) {
            }
        }
        session.stagedAudioStreams.clear()
        session.stagedAudioFiles.values.forEach { deleteQuietly(it) }
        session.stagedAudioFiles.clear()
        session.argbScratch = null
        session.yuvScratch = null
        if (deleteVideoTemp) {
            deleteQuietly(session.tempVideoFile)
        }
    }

    // =========================================================================
    // Encoder & Utility Helpers
    // =========================================================================

    private fun buildProfileFallbackChain(width: Int, height: Int, fps: Int): List<ProfileAttempt> {
        val list = mutableListOf<ProfileAttempt>()
        val w = ensureEven(width)
        val h = ensureEven(height)
        val isPortrait = h > w
        val shortSide = min(w, h)

        list.add(ProfileAttempt(w, h, fps, computeBitrate(w, h, fps)))
        if (shortSide >= 1080 && fps > 30) {
            list.add(ProfileAttempt(w, h, 30, computeBitrate(w, h, 30)))
        }
        if (shortSide > 720) {
            val w720 = if (isPortrait) 720 else 1280
            val h720 = if (isPortrait) 1280 else 720
            list.add(ProfileAttempt(w720, h720, 30, computeBitrate(w720, h720, 30)))
        }
        return list.distinctBy { "${it.width}x${it.height}@${it.fps}" }
    }

    private fun computeBitrate(width: Int, height: Int, fps: Int): Int {
        val pixels = width.toLong() * height.toLong()
        return when {
            pixels <= 1280L * 720L -> if (fps >= 50) 6_500_000 else 5_000_000
            pixels <= 1920L * 1080L -> if (fps >= 50) 12_000_000 else 8_000_000
            else -> if (fps >= 50) 20_000_000 else 14_000_000
        }
    }

    private fun listHardwareAvcEncoders(): List<MediaCodecInfo> {
        return try {
            val list = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
            list.filter { info ->
                if (!info.isEncoder) return@filter false
                val supportsAvc = info.supportedTypes.any { it.equals(VIDEO_MIME, ignoreCase = true) }
                if (!supportsAvc) return@filter false
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    info.isHardwareAccelerated
                } else {
                    !info.name.startsWith("OMX.google.", ignoreCase = true) &&
                        !info.name.startsWith("c2.android.", ignoreCase = true)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun selectPreferredAvcEncoder(): MediaCodecInfo? = listHardwareAvcEncoders().firstOrNull()

    private fun pickYuv420ColorFormat(info: MediaCodecInfo?): Int {
        if (info == null) return MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible
        return try {
            val formats = info.getCapabilitiesForType(VIDEO_MIME).colorFormats
            when {
                formats.contains(MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar) ->
                    MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar
                formats.contains(MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar) ->
                    MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar
                else -> MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible
            }
        } catch (_: Exception) {
            MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible
        }
    }

    private fun ensureEven(v: Int): Int = ((v / 2) * 2).coerceAtLeast(320)

    private fun sanitizeToken(raw: String): String {
        val cleaned = raw.replace(Regex("[^a-zA-Z0-9_-]"), "")
        return if (cleaned.isNotEmpty()) cleaned.take(48) else "t_${abs(raw.hashCode())}"
    }

    private fun sanitizeVideoFileName(raw: String): String {
        val cleaned = raw.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "wero-studio.mp4" }
        return if (cleaned.endsWith(".mp4", ignoreCase = true)) cleaned else "$cleaned.mp4"
    }

    private fun appendFileTag(fileName: String, tag: String): String {
        if (tag.isEmpty()) return fileName
        val dot = fileName.lastIndexOf('.')
        val stem = if (dot > 0) fileName.substring(0, dot) else fileName
        val ext = if (dot > 0) fileName.substring(dot) else ".mp4"
        return if (stem.endsWith(tag)) fileName else "$stem$tag$ext"
    }

    private fun copyFileStreaming(src: File, dst: File) {
        BufferedInputStream(FileInputStream(src), 128 * 1024).use { input ->
            BufferedOutputStream(FileOutputStream(dst), 128 * 1024).use { out ->
                input.copyTo(out, 128 * 1024)
                out.flush()
            }
        }
    }

    private fun cleanupOldFiles(dir: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        dir.listFiles()?.forEach { f ->
            if (f.isFile && f.lastModified() < cutoff) {
                deleteQuietly(f)
            }
        }
    }

    private fun deleteQuietly(file: File?) {
        try {
            if (file != null && file.exists()) file.delete()
        } catch (_: Exception) {
        }
    }
}
