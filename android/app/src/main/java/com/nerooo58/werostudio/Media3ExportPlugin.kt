package com.nerooo58.werostudio

import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.OverlaySettings
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.effect.TextureOverlay
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.common.collect.ImmutableList
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Wero Studio Media3ExportPlugin
 *
 * Zero-copy GPU video export powered by AndroidX Media3 Transformer:
 * - Video frames flow directly from hardware MediaCodec decoder -> GPU Surface -> hardware MediaCodec encoder.
 * - Zero per-frame toDataURL / Base64 bridge traffic across WebView <-> Native.
 * - Static template/image scenes feed directly via MediaItem.setImageDurationMs().
 * - Scene titles/subtitles/cards render ONCE per scene to a transparent PNG overlay
 *   and composite on GPU via OverlayEffect + BitmapOverlay.
 * - Strict 2 GB RAM safety (SM-T510): overlay bitmaps decode lazily for their active
 *   [startUs..endUs] window and are recycled immediately when exiting or releasing.
 * - Emits progress events every 500 ms via transformer.getProgress(progressHolder).
 */
@OptIn(UnstableApi::class)
@CapacitorPlugin(name = "Media3Export")
class Media3ExportPlugin : Plugin() {

    companion object {
        private const val TAG = "Media3Export"
        private const val RELATIVE_MOVIES_DIR = "Movies/Wero Studio"
        private const val PROGRESS_POLL_INTERVAL_MS = 500L
        private const val MIN_VALID_BYTES = 1024L
        private const val MAX_STAGED_AGE_MS = 60L * 60L * 1000L

        private fun safeRecycle(bmp: Bitmap?) {
            try {
                if (bmp != null && !bmp.isRecycled) {
                    bmp.recycle()
                }
            } catch (_: Exception) {
            }
        }

        private fun deleteRecursivelyQuietly(file: File?) {
            if (file == null || !file.exists()) return
            try {
                file.deleteRecursively()
            } catch (_: Exception) {
            }
        }

        private fun sanitizeToken(raw: String): String {
            return raw.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(80).ifEmpty { "item" }
        }

        private fun ensureEvenDimension(value: Int, fallback: Int): Int {
            val safe = if (value > 0) value else fallback
            return (safe and 1.inv()).coerceAtLeast(2)
        }

        private fun normalizeFileName(raw: String?): String {
            val cleaned = raw.orEmpty()
                .replace(Regex("[/\\\\:*?\"<>|]"), "_")
                .trim()
                .ifEmpty { "wero_studio_${System.currentTimeMillis()}.mp4" }
            return if (cleaned.lowercase().endsWith(".mp4")) cleaned else "$cleaned.mp4"
        }

        private fun parseLocalUri(raw: String): Uri {
            val trimmed = raw.trim()
            return if (trimmed.startsWith("/")) {
                Uri.fromFile(File(trimmed))
            } else {
                Uri.parse(trimmed)
            }
        }

        private fun fileFromUriOrPath(raw: String?): File? {
            if (raw.isNullOrBlank()) return null
            val trimmed = raw.trim()
            return when {
                trimmed.startsWith("file://") -> {
                    val path = Uri.parse(trimmed).path ?: return null
                    File(path)
                }
                trimmed.startsWith("/") -> File(trimmed)
                else -> null
            }
        }

        /**
         * Streams a lightweight 44.1 kHz mono 16-bit PCM silent WAV file using a single 4 KB zero buffer.
         * Used to represent audio timeline gaps safely under androidx.media3:1.6.1 without relying on addGap().
         */
        private fun writeSilentWavFile(target: File, durationMs: Long): File {
            val sampleRate = 44100
            val channels = 1
            val bitsPerSample = 16
            val bytesPerSample = bitsPerSample / 8
            val totalSamples = ((durationMs.coerceAtLeast(10L) * sampleRate) / 1000L).coerceAtLeast(1L)
            val dataBytes = totalSamples * channels * bytesPerSample
            val riffChunkSize = 36L + dataBytes
            val byteRate = sampleRate * channels * bytesPerSample
            val blockAlign = channels * bytesPerSample

            fun writeLeInt(out: BufferedOutputStream, value: Int) {
                out.write(value and 0xFF)
                out.write((value ushr 8) and 0xFF)
                out.write((value ushr 16) and 0xFF)
                out.write((value ushr 24) and 0xFF)
            }

            fun writeLeShort(out: BufferedOutputStream, value: Int) {
                out.write(value and 0xFF)
                out.write((value ushr 8) and 0xFF)
            }

            BufferedOutputStream(FileOutputStream(target), 8 * 1024).use { out ->
                out.write("RIFF".toByteArray(Charsets.US_ASCII))
                writeLeInt(out, riffChunkSize.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
                out.write("WAVE".toByteArray(Charsets.US_ASCII))
                out.write("fmt ".toByteArray(Charsets.US_ASCII))
                writeLeInt(out, 16) // PCM fmt chunk size
                writeLeShort(out, 1) // AudioFormat = PCM
                writeLeShort(out, channels)
                writeLeInt(out, sampleRate)
                writeLeInt(out, byteRate)
                writeLeShort(out, blockAlign)
                writeLeShort(out, bitsPerSample)
                out.write("data".toByteArray(Charsets.US_ASCII))
                writeLeInt(out, dataBytes.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())

                val zeros = ByteArray(4096)
                var remaining = dataBytes
                while (remaining > 0L) {
                    val toWrite = minOf(remaining, zeros.size.toLong()).toInt()
                    out.write(zeros, 0, toWrite)
                    remaining -= toWrite
                }
                out.flush()
            }
            return target
        }
    }

    /**
     * Memory-safe per-scene GPU overlay bitmap:
     * - Lazy decodes the transparent PNG only while inside [startUs, endUs].
     * - Immediately recycles the bitmap when outside the window or when released.
     * - Uses a single shared 1x1 transparent fallback bitmap when inactive.
     */
    private class TimedSceneBitmapOverlay(
        private val overlayFile: File,
        private val startUs: Long,
        private val endUs: Long
    ) : BitmapOverlay() {

        @Volatile
        private var activeBitmap: Bitmap? = null

        @Volatile
        private var transparentStub: Bitmap? = null

        @Volatile
        private var recycledByOwner = false

        private val hiddenSettings: OverlaySettings = StaticOverlaySettings.Builder()
            .setAlphaScale(0f)
            .build()

        private val visibleSettings: OverlaySettings = StaticOverlaySettings.Builder()
            .setAlphaScale(1f)
            .setBackgroundFrameAnchor(0f, 0f)
            .setOverlayFrameAnchor(0f, 0f)
            .build()

        private fun getTransparentStub(): Bitmap {
            val existing = transparentStub
            if (existing != null && !existing.isRecycled) return existing
            val stub = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            stub.eraseColor(Color.TRANSPARENT)
            transparentStub = stub
            return stub
        }

        private fun isWithinWindow(presentationTimeUs: Long): Boolean {
            if (endUs <= startUs) return true
            return presentationTimeUs in startUs..endUs
        }

        override fun getBitmap(presentationTimeUs: Long): Bitmap {
            if (recycledByOwner || !overlayFile.exists()) {
                return getTransparentStub()
            }
            if (!isWithinWindow(presentationTimeUs)) {
                if (presentationTimeUs > endUs && activeBitmap != null) {
                    recycleActiveBitmapOnly()
                }
                return getTransparentStub()
            }
            val current = activeBitmap
            if (current != null && !current.isRecycled) {
                return current
            }
            return try {
                val opts = BitmapFactory.Options().apply {
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                    inMutable = false
                }
                val decoded = BitmapFactory.decodeFile(overlayFile.absolutePath, opts)
                if (decoded != null) {
                    activeBitmap = decoded
                    decoded
                } else {
                    getTransparentStub()
                }
            } catch (_: OutOfMemoryError) {
                recycleActiveBitmapOnly()
                System.gc()
                getTransparentStub()
            } catch (_: Exception) {
                getTransparentStub()
            }
        }

        override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings {
            if (recycledByOwner || !overlayFile.exists()) return hiddenSettings
            return if (isWithinWindow(presentationTimeUs)) visibleSettings else hiddenSettings
        }

        fun recycleActiveBitmapOnly() {
            val bmp = activeBitmap
            activeBitmap = null
            safeRecycle(bmp)
        }

        fun forceReleaseAll() {
            recycledByOwner = true
            recycleActiveBitmapOnly()
            val stub = transparentStub
            transparentStub = null
            safeRecycle(stub)
        }

        override fun release() {
            super.release()
            forceReleaseAll()
        }
    }

    private class StageSession(
        val sessionId: String,
        val stageDir: File,
        val files: ConcurrentHashMap<String, File> = ConcurrentHashMap(),
        val streams: ConcurrentHashMap<String, BufferedOutputStream> = ConcurrentHashMap()
    )

    private class ActiveExport(
        val sessionId: String,
        val transformer: Transformer,
        val call: PluginCall,
        val outputFile: File,
        val requestedFileName: String,
        val saveToGallery: Boolean,
        val keepPreviewCopy: Boolean,
        val targetWidth: Int,
        val targetHeight: Int,
        val targetFps: Int,
        val totalDurationMs: Long,
        val sceneCount: Int,
        val audioPathLog: String,
        val startedAtNano: Long,
        val stageDir: File?,
        val overlays: MutableList<TimedSceneBitmapOverlay>,
        val tempFiles: MutableList<File>,
        val finished: AtomicBoolean = AtomicBoolean(false),
        val cancelled: AtomicBoolean = AtomicBoolean(false)
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioThread = HandlerThread("Media3ExportIO").apply { start() }
    private val ioHandler = Handler(ioThread.looper)

    @Volatile
    private var stageSession: StageSession? = null

    @Volatile
    private var activeExport: ActiveExport? = null

    private var progressRunnable: Runnable? = null

    override fun handleOnDestroy() {
        super.handleOnDestroy()
        stopProgressPolling()
        val running = activeExport
        if (running != null && !running.finished.get()) {
            running.cancelled.set(true)
            mainHandler.post {
                try {
                    running.transformer.cancel()
                } catch (_: Exception) {
                }
                cleanupExport(running, deleteStage = true)
            }
        }
        cleanupStageSession(stageSession)
        stageSession = null
        try {
            ioThread.quitSafely()
        } catch (_: Exception) {
        }
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val ctx = context
        val memInfo = ActivityManager.MemoryInfo()
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        am?.getMemoryInfo(memInfo)
        val totalRamMb = if (memInfo.totalMem > 0L) (memInfo.totalMem / (1024L * 1024L)).toInt() else 0
        val availRamMb = if (memInfo.availMem > 0L) (memInfo.availMem / (1024L * 1024L)).toInt() else 0

        val res = JSObject().apply {
            put("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
            put("engine", "Media3Transformer")
            put("media3Version", "1.6.1")
            put("sdkInt", Build.VERSION.SDK_INT)
            put("model", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            put("totalRamMb", totalRamMb)
            put("availableRamMb", availRamMb)
            put("lowMemory", memInfo.lowMemory || (totalRamMb in 1..2560))
        }
        call.resolve(res)
    }

    @PluginMethod
    fun openMediaStage(call: PluginCall) {
        val sessionId = sanitizeToken(call.getString("sessionId") ?: "m3_${System.currentTimeMillis()}")
        val mediaId = sanitizeToken(call.getString("mediaId") ?: "m_${System.currentTimeMillis()}")
        val extension = sanitizeToken(call.getString("extension") ?: "bin").lowercase()

        ioHandler.post {
            try {
                val rootDir = File(context.cacheDir, "media3_stage")
                if (!rootDir.exists()) rootDir.mkdirs()
                cleanupOldDirs(rootDir, MAX_STAGED_AGE_MS)

                var sess = stageSession
                if (sess == null || sess.sessionId != sessionId) {
                    cleanupStageSession(sess)
                    val sDir = File(rootDir, sessionId)
                    if (!sDir.exists()) sDir.mkdirs()
                    sess = StageSession(sessionId, sDir)
                    stageSession = sess
                }

                val outFile = File(sess.stageDir, "${mediaId}.$extension")
                sess.streams.remove(mediaId)?.let { old ->
                    try { old.close() } catch (_: Exception) {}
                }
                val stream = BufferedOutputStream(FileOutputStream(outFile), 64 * 1024)
                sess.files[mediaId] = outFile
                sess.streams[mediaId] = stream

                call.resolve(JSObject().apply {
                    put("mediaId", mediaId)
                    put("path", outFile.absolutePath)
                })
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "Media3 staging başlatılamadı.")
            }
        }
    }

    @PluginMethod
    fun writeMediaChunk(call: PluginCall) {
        val sessionId = sanitizeToken(call.getString("sessionId").orEmpty())
        val mediaId = sanitizeToken(call.getString("mediaId").orEmpty())
        val base64 = call.getString("data").orEmpty()

        ioHandler.post {
            val sess = stageSession
            if (sess == null || sess.sessionId != sessionId) {
                call.reject("Media3 staging oturumu bulunamadı.")
                return@post
            }
            val stream = sess.streams[mediaId]
            if (stream == null) {
                call.reject("Media3 dosya akışı bulunamadı: $mediaId")
                return@post
            }
            try {
                val bytes = Base64.decode(base64, Base64.DEFAULT)
                stream.write(bytes)
                call.resolve(JSObject().apply { put("bytesWritten", bytes.size) })
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "Media3 chunk yazılamadı.")
            }
        }
    }

    @PluginMethod
    fun finishMediaStage(call: PluginCall) {
        val sessionId = sanitizeToken(call.getString("sessionId").orEmpty())
        val mediaId = sanitizeToken(call.getString("mediaId").orEmpty())

        ioHandler.post {
            val sess = stageSession
            if (sess == null || sess.sessionId != sessionId) {
                call.reject("Media3 staging oturumu bulunamadı.")
                return@post
            }
            val stream = sess.streams.remove(mediaId)
            val file = sess.files[mediaId]
            try {
                stream?.flush()
                stream?.close()
                if (file == null || !file.exists()) {
                    call.reject("Media3 staged dosya bulunamadı: $mediaId")
                    return@post
                }
                call.resolve(JSObject().apply {
                    put("mediaId", mediaId)
                    put("path", file.absolutePath)
                    put("uri", Uri.fromFile(file).toString())
                    put("sizeBytes", file.length())
                })
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "Media3 staging kapatılamadı.")
            }
        }
    }

    @PluginMethod
    fun exportWithMedia3(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            call.reject("Media3 Transformer için Android 6.0+ gereklidir.")
            return
        }

        val sessionId = sanitizeToken(call.getString("sessionId") ?: UUID.randomUUID().toString().take(12))
        val targetWidth = ensureEvenDimension(call.getInt("width") ?: 1280, 1280)
        val targetHeight = ensureEvenDimension(call.getInt("height") ?: 720, 720)
        val targetFps = (call.getInt("fps") ?: 24).coerceIn(15, 60)
        val targetBitrate = (call.getInt("bitrate") ?: defaultBitrateFor(targetWidth, targetHeight, targetFps))
            .coerceIn(1_000_000, 20_000_000)
        val totalDurationMs = (call.getDouble("totalDurationMs") ?: 0.0).toLong().coerceAtLeast(200L)
        val fileName = normalizeFileName(call.getString("fileName"))
        val saveToGallery = call.getBoolean("saveToGallery") ?: true
        val keepPreviewCopy = call.getBoolean("keepPreviewCopy") ?: true
        val videoItemsJson = call.getArray("videoItems")
        val audioTracksJson = call.getArray("audioTracks")

        if (videoItemsJson == null || videoItemsJson.length() == 0) {
            call.reject("Media3 export için en az bir sahne gereklidir.")
            return
        }

        // Flush any open stage streams first on IO thread, then start Transformer on main looper
        ioHandler.post {
            val activeStage = stageSession
            activeStage?.streams?.values?.forEach { st ->
                try { st.flush(); st.close() } catch (_: Exception) {}
            }
            activeStage?.streams?.clear()

            mainHandler.post {
                if (activeExport != null) {
                    call.reject("Başka bir Media3 export işlemi devam ediyor.")
                    return@post
                }

                val overlaysToTrack = mutableListOf<TimedSceneBitmapOverlay>()
                val tempSilentFiles = mutableListOf<File>()
                val outDir = File(context.cacheDir, "media3_out")
                if (!outDir.exists()) outDir.mkdirs()
                val tempOutFile = File(outDir, "media3_${sessionId}.mp4")
                if (tempOutFile.exists()) tempOutFile.delete()

                try {
                    val videoEditedItems = mutableListOf<EditedMediaItem>()
                    var primaryAudioPathLog = "none"
                    val hasAnyVideoTrackAudio = (0 until videoItemsJson.length()).any { idx ->
                        val obj = videoItemsJson.optJSONObject(idx) ?: return@any false
                        val kind = obj.optString("kind", "image")
                        kind == "video" && obj.optBoolean("hasAudio", false) && !obj.optBoolean("muteVideoAudio", true)
                    }

                    val presentationEffect: Effect = Presentation.createForWidthAndHeight(
                        targetWidth,
                        targetHeight,
                        Presentation.LAYOUT_SCALE_TO_FIT
                    )

                    for (i in 0 until videoItemsJson.length()) {
                        val obj = videoItemsJson.optJSONObject(i) ?: continue
                        val kind = obj.optString("kind", "image").lowercase()
                        val rawUri = obj.optString("uri", "").trim()
                        if (rawUri.isEmpty()) {
                            throw IllegalArgumentException("Sahne #$i için geçerli URI bulunamadı.")
                        }
                        val itemUri = parseLocalUri(rawUri)
                        val durationMs = obj.optDouble("durationMs", 1000.0).toLong().coerceAtLeast(100L)
                        val trimStartMs = obj.optDouble("trimStartMs", 0.0).toLong().coerceAtLeast(0L)
                        val trimEndMs = obj.optDouble("trimEndMs", -1.0).toLong()

                        val mediaItemBuilder = MediaItem.Builder().setUri(itemUri)
                        if (kind == "image") {
                            mediaItemBuilder.setImageDurationMs(durationMs)
                        } else {
                            val clipBuilder = MediaItem.ClippingConfiguration.Builder()
                                .setStartPositionMs(trimStartMs)
                            if (trimEndMs > trimStartMs) {
                                clipBuilder.setEndPositionMs(trimEndMs)
                            }
                            mediaItemBuilder.setClippingConfiguration(clipBuilder.build())
                        }
                        val mediaItem = mediaItemBuilder.build()

                        val videoEffects = mutableListOf<Effect>(presentationEffect)
                        val overlayPngRaw = obj.optString("overlayPngPath", "").trim()
                        val overlayFile = fileFromUriOrPath(overlayPngRaw)
                        if (overlayFile != null && overlayFile.exists() && overlayFile.length() > 0L) {
                            val ovStartMs = obj.optDouble("overlayStartMs", 0.0).toLong().coerceAtLeast(0L)
                            val ovEndMs = obj.optDouble("overlayEndMs", durationMs.toDouble()).toLong()
                                .coerceAtLeast(ovStartMs + 100L)
                            val overlay = TimedSceneBitmapOverlay(
                                overlayFile = overlayFile,
                                startUs = ovStartMs * 1000L,
                                endUs = ovEndMs * 1000L
                            )
                            overlaysToTrack.add(overlay)
                            videoEffects.add(OverlayEffect(ImmutableList.of<TextureOverlay>(overlay)))
                        }

                        val editedBuilder = EditedMediaItem.Builder(mediaItem)
                            .setEffects(Effects(emptyList(), videoEffects))
                            .setRemoveAudio(kind == "image" || !hasAnyVideoTrackAudio)
                        if (kind == "image") {
                            editedBuilder.setFrameRate(targetFps)
                        }
                        videoEditedItems.add(editedBuilder.build())
                    }

                    if (videoEditedItems.isEmpty()) {
                        throw IllegalArgumentException("Media3 video sekansı boş.")
                    }

                    val sequences = mutableListOf(
                        EditedMediaItemSequence.Builder(videoEditedItems).build()
                    )

                    // Separate audio sequence (e.g. Konuşmasesi.mp3) muxed in one GPU/hardware pass
                    if (audioTracksJson != null && audioTracksJson.length() > 0) {
                        val audioEditedItems = mutableListOf<EditedMediaItem>()
                        var audioCursorMs = 0L
                        var gapCounter = 0

                        // Pick non-overlapping sequential primary tracks sorted by timelineStartMs
                        val sortedAudio = (0 until audioTracksJson.length())
                            .mapNotNull { idx -> audioTracksJson.optJSONObject(idx) }
                            .sortedBy { it.optDouble("timelineStartMs", 0.0) }

                        for (aObj in sortedAudio) {
                            val rawAudioUri = aObj.optString("uri", "").trim()
                            if (rawAudioUri.isEmpty()) continue
                            val aUri = parseLocalUri(rawAudioUri)
                            val tlStartMs = aObj.optDouble("timelineStartMs", 0.0).toLong().coerceAtLeast(0L)
                            val srcStartMs = aObj.optDouble("sourceStartMs", 0.0).toLong().coerceAtLeast(0L)
                            val aDurMs = aObj.optDouble("durationMs", totalDurationMs.toDouble()).toLong().coerceAtLeast(100L)

                            if (primaryAudioPathLog == "none") {
                                primaryAudioPathLog = rawAudioUri
                            }

                            // Skip overlapping secondary audio tracks in single-track sequence;
                            // complex multi-track SFX/music mixing falls back automatically if requested.
                            if (tlStartMs + 50L < audioCursorMs) {
                                continue
                            }

                            val gapMs = (tlStartMs - audioCursorMs).coerceAtLeast(0L)
                            if (gapMs > 0L) {
                                val gapFile = writeSilentWavFile(
                                    File(outDir, "media3_${sessionId}_gap_${gapCounter++}.wav"),
                                    gapMs
                                )
                                tempSilentFiles.add(gapFile)
                                val gapItem = MediaItem.Builder()
                                    .setUri(Uri.fromFile(gapFile))
                                    .build()
                                val editedGap = EditedMediaItem.Builder(gapItem)
                                    .setRemoveVideo(true)
                                    .build()
                                audioEditedItems.add(editedGap)
                                audioCursorMs += gapMs
                            }

                            val remainingTimelineMs = (totalDurationMs - audioCursorMs).coerceAtLeast(0L)
                            if (remainingTimelineMs <= 0L) break
                            val clampedDurMs = minOf(aDurMs, remainingTimelineMs)

                            val aItem = MediaItem.Builder()
                                .setUri(aUri)
                                .setClippingConfiguration(
                                    MediaItem.ClippingConfiguration.Builder()
                                        .setStartPositionMs(srcStartMs)
                                        .setEndPositionMs(srcStartMs + clampedDurMs)
                                        .build()
                                )
                                .build()

                            val editedAudio = EditedMediaItem.Builder(aItem)
                                .setRemoveVideo(true)
                                .build()
                            audioEditedItems.add(editedAudio)
                            audioCursorMs += clampedDurMs
                        }

                        if (audioEditedItems.isNotEmpty()) {
                            sequences.add(EditedMediaItemSequence.Builder(audioEditedItems).build())
                        }
                    }

                    val composition = Composition.Builder(sequences).build()

                    val encoderSettings = VideoEncoderSettings.Builder()
                        .setBitrate(targetBitrate)
                        .build()
                    val encoderFactory = DefaultEncoderFactory.Builder(context)
                        .setRequestedVideoEncoderSettings(encoderSettings)
                        .setEnableFallback(true)
                        .build()

                    val startLog = "[Media3Export] BAŞLADI | engine: \"Media3Transformer\", ${targetWidth}x${targetHeight} @ ${targetFps}fps, bitrate=${targetBitrate}, sceneCount=${videoEditedItems.size}, audioPath=$primaryAudioPathLog"
                    Log.i(TAG, startLog)
                    CrashLogManager.addBreadcrumb(TAG, startLog)
                    CrashLogManager.setExportContext(
                        "Media3Transformer",
                        "${targetWidth}x${targetHeight} @${targetFps}fps",
                        "GPU ile dışa aktarılıyor..."
                    )

                    lateinit var sessionRecord: ActiveExport

                    val transformer = Transformer.Builder(context)
                        .setVideoMimeType(MimeTypes.VIDEO_H264)
                        .setAudioMimeType(MimeTypes.AUDIO_AAC)
                        .setEncoderFactory(encoderFactory)
                        .addListener(object : Transformer.Listener {
                            override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                                handleExportCompleted(sessionRecord, exportResult)
                            }

                            override fun onError(
                                composition: Composition,
                                exportResult: ExportResult,
                                exportException: ExportException
                            ) {
                                handleExportError(sessionRecord, exportException)
                            }
                        })
                        .build()

                    sessionRecord = ActiveExport(
                        sessionId = sessionId,
                        transformer = transformer,
                        call = call,
                        outputFile = tempOutFile,
                        requestedFileName = fileName,
                        saveToGallery = saveToGallery,
                        keepPreviewCopy = keepPreviewCopy,
                        targetWidth = targetWidth,
                        targetHeight = targetHeight,
                        targetFps = targetFps,
                        totalDurationMs = totalDurationMs,
                        sceneCount = videoEditedItems.size,
                        audioPathLog = primaryAudioPathLog,
                        startedAtNano = System.nanoTime(),
                        stageDir = activeStage?.stageDir,
                        overlays = overlaysToTrack,
                        tempFiles = tempSilentFiles
                    )
                    activeExport = sessionRecord

                    startProgressPolling(sessionRecord)
                    transformer.start(composition, tempOutFile.absolutePath)
                } catch (e: Exception) {
                    stopProgressPolling()
                    overlaysToTrack.forEach { it.forceReleaseAll() }
                    tempSilentFiles.forEach { deleteRecursivelyQuietly(it) }
                    deleteRecursivelyQuietly(tempOutFile)
                    val errMsg = e.localizedMessage ?: "Media3 Transformer başlatılamadı."
                    Log.w(TAG, "[Media3Export] Başlatma hatası: $errMsg")
                    CrashLogManager.addBreadcrumb(TAG, "Başlatma hatası: $errMsg")
                    call.reject(errMsg)
                }
            }
        }
    }

    @PluginMethod
    fun cancelMedia3Export(call: PluginCall) {
        mainHandler.post {
            val running = activeExport
            if (running != null && !running.finished.get()) {
                running.cancelled.set(true)
                running.finished.set(true)
                stopProgressPolling()
                try {
                    running.transformer.cancel()
                } catch (_: Exception) {
                }
                cleanupExport(running, deleteStage = true)
                activeExport = null
                running.call.reject("Dışa aktarma iptal edildi.")
            }
            call.resolve(JSObject().apply { put("cancelled", true) })
        }
    }

    private fun startProgressPolling(export: ActiveExport) {
        stopProgressPolling()
        val holder = ProgressHolder()
        val runnable = object : Runnable {
            override fun run() {
                if (export.finished.get() || export.cancelled.get()) return
                try {
                    val state = export.transformer.getProgress(holder)
                    val pct = when (state) {
                        Transformer.PROGRESS_STATE_AVAILABLE -> holder.progress.coerceIn(0, 99)
                        Transformer.PROGRESS_STATE_WAITING_FOR_AVAILABILITY -> 1
                        else -> 0
                    }
                    val elapsedMs = ((System.nanoTime() - export.startedAtNano) / 1_000_000L).coerceAtLeast(0L)
                    val etaMs = if (pct in 5..99 && elapsedMs > 500L) {
                        Math.round(elapsedMs.toDouble() * (100.0 - pct) / pct.toDouble())
                    } else {
                        -1L
                    }
                    val payload = JSObject().apply {
                        put("sessionId", export.sessionId)
                        put("progress", pct)
                        put("elapsedMs", elapsedMs)
                        put("etaMs", etaMs)
                        put("state", state)
                    }
                    notifyListeners("media3Progress", payload)
                } catch (_: Exception) {
                }
                if (!export.finished.get() && !export.cancelled.get()) {
                    mainHandler.postDelayed(this, PROGRESS_POLL_INTERVAL_MS)
                }
            }
        }
        progressRunnable = runnable
        mainHandler.postDelayed(runnable, PROGRESS_POLL_INTERVAL_MS)
    }

    private fun stopProgressPolling() {
        val r = progressRunnable
        progressRunnable = null
        if (r != null) {
            mainHandler.removeCallbacks(r)
        }
    }

    private fun handleExportCompleted(export: ActiveExport, exportResult: ExportResult) {
        if (!export.finished.compareAndSet(false, true)) return
        stopProgressPolling()

        // Release GPU overlay bitmaps immediately before final file copy
        export.overlays.forEach { it.forceReleaseAll() }

        ioHandler.post {
            var previewCopyFile: File? = null
            try {
                val outFile = export.outputFile
                val sizeBytes = if (outFile.exists()) outFile.length() else 0L
                if (sizeBytes < MIN_VALID_BYTES) {
                    throw IllegalStateException("Media3 çıktı dosyası boş veya geçersiz ($sizeBytes B).")
                }

                var previewUri: String? = null
                if (export.keepPreviewCopy) {
                    val previewDir = File(context.cacheDir, "clean_preview")
                    if (!previewDir.exists()) previewDir.mkdirs()
                    cleanupOldFiles(previewDir, MAX_STAGED_AGE_MS)
                    previewCopyFile = File(previewDir, export.requestedFileName)
                    copyFileStreaming(outFile, previewCopyFile)
                    previewUri = Uri.fromFile(previewCopyFile).toString()
                }

                var savedNativeUri: String? = null
                var savedLocation: String? = null
                if (export.saveToGallery) {
                    val saved = saveVideoToGalleryStreaming(outFile, export.requestedFileName)
                    savedNativeUri = saved.first
                    savedLocation = saved.second
                }

                val elapsedMs = ((System.nanoTime() - export.startedAtNano) / 1_000_000L).coerceAtLeast(1L)
                val outDurationMs = if (exportResult.durationMs != C.TIME_UNSET && exportResult.durationMs > 0L) {
                    exportResult.durationMs
                } else {
                    export.totalDurationMs
                }
                val speedX = (outDurationMs.toDouble() / elapsedMs.toDouble())
                val speedFormatted = ((speedX * 100.0).roundToInt() / 100.0)
                val doneLog = "[Media3Export] TAMAMLANDI | elapsedMs=$elapsedMs, outputSizeBytes=$sizeBytes, effectiveSpeedX=${speedFormatted}x, durationMs=$outDurationMs, encoder=${exportResult.videoEncoderName ?: "hw"}"
                Log.i(TAG, doneLog)
                CrashLogManager.addBreadcrumb(TAG, doneLog)

                val res = JSObject().apply {
                    put("engine", "Media3Transformer")
                    put("nativeUri", savedNativeUri ?: previewUri)
                    put("previewUri", previewUri)
                    put("savedLocation", savedLocation ?: RELATIVE_MOVIES_DIR)
                    put("savedToGallery", export.saveToGallery && savedNativeUri != null)
                    put("fileName", export.requestedFileName)
                    put("fileSizeBytes", sizeBytes)
                    put("durationSec", outDurationMs.toDouble() / 1000.0)
                    put("outputWidth", export.targetWidth)
                    put("outputHeight", export.targetHeight)
                    put("actualFps", export.targetFps)
                    put("videoEncoderName", exportResult.videoEncoderName ?: "Media3Hardware")
                    put("audioIncluded", export.audioPathLog != "none")
                    put("elapsedRealMs", elapsedMs)
                    put("effectiveSpeedX", speedFormatted)
                }
                export.call.resolve(res)
            } catch (e: Exception) {
                deleteRecursivelyQuietly(previewCopyFile)
                export.call.reject(e.localizedMessage ?: "Media3 çıktısı kaydedilemedi.")
            } finally {
                cleanupExport(export, deleteStage = true)
                if (activeExport === export) {
                    activeExport = null
                }
            }
        }
    }

    private fun handleExportError(export: ActiveExport, exportException: ExportException) {
        if (!export.finished.compareAndSet(false, true)) return
        stopProgressPolling()
        val msg = "Media3 hatası (${exportException.errorCodeName}): ${exportException.localizedMessage ?: exportException.message ?: "bilinmeyen"}"
        Log.w(TAG, "[Media3Export] $msg")
        CrashLogManager.addBreadcrumb(TAG, msg)
        cleanupExport(export, deleteStage = true)
        if (activeExport === export) {
            activeExport = null
        }
        export.call.reject(msg, exportException.errorCodeName, exportException)
    }

    private fun cleanupExport(export: ActiveExport, deleteStage: Boolean) {
        export.overlays.forEach { it.forceReleaseAll() }
        export.overlays.clear()
        export.tempFiles.forEach { deleteRecursivelyQuietly(it) }
        export.tempFiles.clear()
        deleteRecursivelyQuietly(export.outputFile)
        if (deleteStage) {
            val sess = stageSession
            if (sess != null && sess.stageDir == export.stageDir) {
                cleanupStageSession(sess)
                stageSession = null
            } else {
                deleteRecursivelyQuietly(export.stageDir)
            }
        }
    }

    private fun cleanupStageSession(sess: StageSession?) {
        if (sess == null) return
        sess.streams.values.forEach { st ->
            try { st.close() } catch (_: Exception) {}
        }
        sess.streams.clear()
        sess.files.clear()
        deleteRecursivelyQuietly(sess.stageDir)
    }

    private fun cleanupOldDirs(parent: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        parent.listFiles()?.forEach { child ->
            if (child.lastModified() < cutoff) {
                deleteRecursivelyQuietly(child)
            }
        }
    }

    private fun cleanupOldFiles(dir: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        dir.listFiles()?.forEach { child ->
            if (child.isFile && child.lastModified() < cutoff) {
                try { child.delete() } catch (_: Exception) {}
            }
        }
    }

    private fun defaultBitrateFor(width: Int, height: Int, fps: Int): Int {
        val pixels = max(1, width) * max(1, height)
        val base = when {
            pixels >= 1920 * 1080 -> 8_000_000
            pixels >= 1280 * 720 -> 4_500_000
            else -> 2_500_000
        }
        return if (fps >= 50) (base * 1.4).roundToInt() else if (fps >= 30) (base * 1.15).roundToInt() else base
    }

    private fun copyFileStreaming(src: File, dst: File) {
        BufferedInputStream(FileInputStream(src), 64 * 1024).use { input ->
            BufferedOutputStream(FileOutputStream(dst), 64 * 1024).use { output ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    output.write(buf, 0, read)
                }
                output.flush()
            }
        }
    }

    private fun saveVideoToGalleryStreaming(src: File, displayName: String): Pair<String?, String> {
        val resolver = context.contentResolver
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, displayName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, RELATIVE_MOVIES_DIR)
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("MediaStore kayıt URI oluşturulamadı.")
            try {
                resolver.openOutputStream(uri)?.use { os ->
                    BufferedInputStream(FileInputStream(src), 64 * 1024).use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            os.write(buf, 0, read)
                        }
                        os.flush()
                    }
                } ?: throw IllegalStateException("MediaStore çıkış akışı açılamadı.")

                val doneValues = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(uri, doneValues, null, null)
                return Pair(uri.toString(), RELATIVE_MOVIES_DIR)
            } catch (e: Exception) {
                try { resolver.delete(uri, null, null) } catch (_: Exception) {}
                throw e
            }
        } else {
            @Suppress("DEPRECATION")
            val moviesRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
            val appDir = File(moviesRoot, "Wero Studio")
            if (!appDir.exists()) appDir.mkdirs()
            val target = File(appDir, displayName)
            copyFileStreaming(src, target)
            return Pair(Uri.fromFile(target).toString(), target.absolutePath)
        }
    }
}
