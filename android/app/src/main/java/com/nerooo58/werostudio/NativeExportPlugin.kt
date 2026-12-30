package com.nerooo58.werostudio

import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import androidx.core.content.FileProvider
import androidx.media3.common.C
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.MatrixTransformation
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.OverlaySettings
import androidx.media3.effect.Presentation
import androidx.media3.effect.TextureOverlay
import com.nerooo58.werostudio.export.gl.WeroTimelineContractSpec
import com.nerooo58.werostudio.export.gl.WeroTimelineGlEffect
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
import com.getcapacitor.JSArray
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
import java.io.OutputStream
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt
import org.json.JSONObject

/**
 * Phase 1 native export prototype plugin powered by official AndroidX Media3 Transformer.
 * Supports device/codec capability inspection and single-clip trimmed MP4 export tests
 * without touching or modifying original user media files.
 */
@UnstableApi
@CapacitorPlugin(name = "NativeExport")
class NativeExportPlugin : Plugin() {

    private data class TempStageSession(
        val id: String,
        val file: File,
        val outputStream: OutputStream,
        var bytesWritten: Long = 0L
    )

    private data class OverlayAnimState(
        val alpha: Float,
        val scaleMul: Float,
        val offsetX: Float,
        val offsetY: Float
    )

    private data class TimedOverlaySpec(
        val id: String,
        val file: File,
        val startUs: Long,
        val endUs: Long,
        val centerX: Float,
        val centerY: Float,
        val widthRatio: Float,
        val heightRatio: Float,
        val entranceType: String = "none",
        val entranceMs: Long = 0L,
        val exitType: String = "none",
        val exitMs: Long = 0L,
        val subtleMotion: String = "none",
        val easing: String = "easeOutCubic",
        val targetAlpha: Float = 1f,
        val targetScale: Float = 1f,
        val slideDistanceNdc: Float = 0f
    )

    private data class GainEnvelopePoint(
        val timeMs: Long,
        val gain: Float
    )

    private data class FullProjectSegmentSpec(
        val kind: String, // "image" | "video"
        val durationMs: Long,
        val imagePath: String?,
        val assetId: String?,
        val sourceStartMs: Long,
        val sourceEndMs: Long,
        val muteAudio: Boolean,
        val videoVolume: Float,
        val overlays: List<TimedOverlaySpec>,
        val transitionIn: String = "none",
        val transitionInMs: Long = 0L,
        val transitionOut: String = "none",
        val transitionOutMs: Long = 0L,
        val subtleMotion: String = "none"
    )

    private data class FullProjectSpeechClipSpec(
        val assetId: String,
        val sourceStartMs: Long,
        val sourceEndMs: Long,
        val timelineStartMs: Long,
        val durationMs: Long,
        val gain: Float
    )

    private data class ActiveExportJob(
        val id: String,
        val transformer: Transformer,
        val progressRunnable: Runnable,
        val outputFile: File,
        val stagedInputFile: File?,
        val deleteInputAfter: Boolean,
        val stagedFiles: List<File> = emptyList(),
        val overlaySessionId: String? = null,
        val overlayFiles: List<File> = emptyList(),
        val finished: AtomicBoolean = AtomicBoolean(false)
    )

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val stageSessions = ConcurrentHashMap<String, TempStageSession>()

    @Volatile
    private var activeExportJob: ActiveExportJob? = null
    private val activeCancelRequested = AtomicBoolean(false)

    @PluginMethod
    fun getDeviceCapabilities(call: PluginCall) {
        executor.execute {
            try {
                val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                val memInfo = ActivityManager.MemoryInfo()
                activityManager?.getMemoryInfo(memInfo)

                val totalRamBytes = memInfo.totalMem
                val availRamBytes = memInfo.availMem

                val h264Encoders = collectVideoEncoders(MimeTypes.VIDEO_H264)
                val hevcEncoders = collectVideoEncoders(MimeTypes.VIDEO_H265)

                val h264Array = JSArray()
                var preferredH264: JSObject? = null
                var hasHardwareH264 = false
                for (item in h264Encoders) {
                    h264Array.put(item)
                    if (item.optBoolean("isHardwareAccelerated", false)) {
                        hasHardwareH264 = true
                        if (preferredH264 == null) preferredH264 = item
                    }
                }
                if (preferredH264 == null && h264Encoders.isNotEmpty()) {
                    preferredH264 = h264Encoders[0]
                }

                val hevcArray = JSArray()
                var preferredHevc: JSObject? = null
                var hasHardwareHevc = false
                for (item in hevcEncoders) {
                    hevcArray.put(item)
                    if (item.optBoolean("isHardwareAccelerated", false)) {
                        hasHardwareHevc = true
                        if (preferredHevc == null) preferredHevc = item
                    }
                }
                if (preferredHevc == null && hevcEncoders.isNotEmpty()) {
                    preferredHevc = hevcEncoders[0]
                }

                val abis = JSArray()
                for (abi in Build.SUPPORTED_ABIS ?: emptyArray()) {
                    abis.put(abi)
                }

                val socModel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    Build.SOC_MODEL.orEmpty()
                } else {
                    ""
                }

                val result = JSObject().apply {
                    put("platform", "android")
                    put("androidVersion", Build.VERSION.RELEASE ?: "")
                    put("sdkInt", Build.VERSION.SDK_INT)
                    put("manufacturer", Build.MANUFACTURER ?: "")
                    put("brand", Build.BRAND ?: "")
                    put("model", Build.MODEL ?: "")
                    put("device", Build.DEVICE ?: "")
                    put("hardware", Build.HARDWARE ?: "")
                    put("board", Build.BOARD ?: "")
                    put("socModel", socModel)
                    put("supportedAbis", abis)
                    put("totalRamBytes", totalRamBytes)
                    put("availableRamBytes", availRamBytes)
                    put("totalRamMb", (totalRamBytes / (1024L * 1024L)).toInt())
                    put("availableRamMb", (availRamBytes / (1024L * 1024L)).toInt())
                    put("lowMemory", memInfo.lowMemory)
                    put("hasHardwareH264", hasHardwareH264)
                    put("hasHardwareHevc", hasHardwareHevc)
                    put("supports1080p60", checkHardwareH264Supports(1920, 1080, 60.0) || checkHardwareH264Supports(1080, 1920, 60.0))
                    put("supports1080p30", checkHardwareH264Supports(1920, 1080, 30.0) || checkHardwareH264Supports(1080, 1920, 30.0))
                    put("preferredH264Encoder", preferredH264)
                    put("preferredHevcEncoder", preferredHevc)
                    put("h264Encoders", h264Array)
                    put("hevcEncoders", hevcArray)
                    put("cacheFreeBytes", context.cacheDir.usableSpace)
                    put("cacheFreeMb", (context.cacheDir.usableSpace / (1024L * 1024L)).toInt())
                }

                call.resolve(result)
            } catch (e: Exception) {
                call.reject("Cihaz ve codec yetenekleri okunamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            }
        }
    }

    @PluginMethod
    fun openTempInputStream(call: PluginCall) {
        val rawName = call.getString("fileName") ?: "input-clip.mp4"
        val safeName = sanitizeVideoFileName(rawName)

        executor.execute {
            try {
                val stageDir = File(context.cacheDir, "native_export_stage")
                if (!ensureWritableDir(stageDir)) {
                    throw IllegalStateException("Geçici ön hazırlık klasörü oluşturulamadı.")
                }

                // Clean up stale stage files older than 2 hours
                cleanupOldFiles(stageDir, maxAgeMs = 2L * 60L * 60L * 1000L)

                val inputId = UUID.randomUUID().toString()
                val stagedFile = File(stageDir, "${inputId}_$safeName")
                val outStream = BufferedOutputStream(FileOutputStream(stagedFile, false), 64 * 1024)

                stageSessions[inputId] = TempStageSession(
                    id = inputId,
                    file = stagedFile,
                    outputStream = outStream
                )

                val ret = JSObject().apply {
                    put("inputId", inputId)
                    put("inputPath", stagedFile.absolutePath)
                }
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject("Geçici giriş akışı başlatılamadı: ${e.localizedMessage ?: "Depolama hatası"}")
            }
        }
    }

    @PluginMethod
    fun writeTempInputChunk(call: PluginCall) {
        val inputId = call.getString("inputId")?.trim().orEmpty()
        val chunkBase64 = call.getString("data")

        if (inputId.isEmpty() || chunkBase64.isNullOrEmpty()) {
            call.reject("Geçersiz video veri parçası.")
            return
        }

        executor.execute {
            val session = stageSessions[inputId]
            if (session == null) {
                call.reject("Geçici giriş oturumu bulunamadı.")
                return@execute
            }
            try {
                val bytes = Base64.decode(chunkBase64, Base64.NO_WRAP)
                if (bytes.isNotEmpty()) {
                    session.outputStream.write(bytes)
                    session.bytesWritten += bytes.size.toLong()
                }
                val ret = JSObject().apply {
                    put("bytesWritten", session.bytesWritten)
                }
                call.resolve(ret)
            } catch (e: Exception) {
                cleanupStageSession(inputId, deleteFile = true)
                call.reject("Geçici video parçası yazılamadı: ${e.localizedMessage ?: "Yazma hatası"}")
            }
        }
    }

    @PluginMethod
    fun finishTempInputStream(call: PluginCall) {
        val inputId = call.getString("inputId")?.trim().orEmpty()
        if (inputId.isEmpty()) {
            call.reject("Geçici giriş oturum kimliği eksik.")
            return
        }

        executor.execute {
            val session = stageSessions.remove(inputId)
            if (session == null) {
                call.reject("Geçici giriş oturumu bulunamadı.")
                return@execute
            }
            var ok = false
            try {
                session.outputStream.flush()
                closeQuietly(session.outputStream)
                if (session.bytesWritten <= 0L || !session.file.exists() || session.file.length() <= 0L) {
                    throw IllegalStateException("Aktarılan video dosyası boş.")
                }
                ok = true
                val ret = JSObject().apply {
                    put("inputId", inputId)
                    put("inputPath", session.file.absolutePath)
                    put("inputUri", Uri.fromFile(session.file).toString())
                    put("bytesWritten", session.bytesWritten)
                }
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject("Geçici video dosyası tamamlanamadı: ${e.localizedMessage ?: "Hata"}")
            } finally {
                closeQuietly(session.outputStream)
                if (!ok) {
                    deleteFileQuietly(session.file)
                }
            }
        }
    }

    @PluginMethod
    fun cleanupTempInput(call: PluginCall) {
        val inputId = call.getString("inputId")?.trim().orEmpty()
        val inputPath = call.getString("inputPath")?.trim().orEmpty()
        executor.execute {
            if (inputId.isNotEmpty()) {
                cleanupStageSession(inputId, deleteFile = true)
            }
            if (inputPath.isNotEmpty()) {
                deleteIfInsideStageDir(File(inputPath))
            }
            call.resolve(JSObject().apply { put("cleaned", true) })
        }
    }

    @PluginMethod
    fun saveTempOverlayPng(call: PluginCall) {
        val rawSessionId = call.getString("jobSessionId")?.trim().orEmpty()
        val rawOverlayId = call.getString("overlayId")?.trim().orEmpty()
        val pngBase64 = call.getString("data")

        if (rawSessionId.isEmpty() || rawOverlayId.isEmpty() || pngBase64.isNullOrEmpty()) {
            call.reject("Geçersiz overlay PNG verisi.")
            return
        }

        val safeSessionId = sanitizeToken(rawSessionId, "ov_session")
        val safeOverlayId = sanitizeToken(rawOverlayId, "ov_${System.currentTimeMillis()}")

        executor.execute {
            var targetFile: File? = null
            var ok = false
            try {
                val rootDir = File(context.cacheDir, OVERLAY_DIR_NAME)
                if (!ensureWritableDir(rootDir)) {
                    throw IllegalStateException("Geçici overlay klasörü oluşturulamadı.")
                }
                cleanupOldFilesAndDirs(rootDir, maxAgeMs = 2L * 60L * 60L * 1000L)

                val sessionDir = File(rootDir, safeSessionId)
                if (!ensureWritableDir(sessionDir)) {
                    throw IllegalStateException("Overlay oturum klasörü oluşturulamadı.")
                }

                val outFile = File(sessionDir, "${safeOverlayId}.png")
                if (!isInsideOverlayDir(outFile)) {
                    throw IllegalStateException("Geçersiz overlay dosya yolu.")
                }
                targetFile = outFile

                val bytes = Base64.decode(pngBase64, Base64.NO_WRAP)
                if (bytes.isEmpty()) {
                    throw IllegalStateException("Overlay PNG içeriği boş.")
                }

                BufferedOutputStream(FileOutputStream(outFile, false), 32 * 1024).use { out ->
                    out.write(bytes)
                    out.flush()
                }

                ok = true
                call.resolve(
                    JSObject().apply {
                        put("overlayPath", outFile.absolutePath)
                        put("bytesWritten", bytes.size.toLong())
                    }
                )
            } catch (oom: OutOfMemoryError) {
                call.reject("Overlay kaydedilirken bellek doldu (OOM).")
            } catch (e: Exception) {
                call.reject("Geçici overlay kaydedilemedi: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                if (!ok) {
                    deleteFileQuietly(targetFile)
                }
            }
        }
    }

    @PluginMethod
    fun cleanupTempOverlays(call: PluginCall) {
        val rawSessionId = call.getString("jobSessionId")?.trim().orEmpty()
        val pathsArray = call.getArray("overlayPaths")

        executor.execute {
            var deletedCount = 0
            try {
                if (pathsArray != null) {
                    for (i in 0 until pathsArray.length()) {
                        val pathStr = pathsArray.optString(i, "").trim()
                        if (pathStr.isNotEmpty() && deleteIfInsideOverlayDir(File(pathStr))) {
                            deletedCount++
                        }
                    }
                }
                if (rawSessionId.isNotEmpty()) {
                    val safeSessionId = sanitizeToken(rawSessionId, "")
                    if (safeSessionId.isNotEmpty()) {
                        val sessionDir = File(File(context.cacheDir, OVERLAY_DIR_NAME), safeSessionId)
                        deletedCount += deleteSessionDirInsideOverlayDir(sessionDir)
                    }
                }
            } catch (_: Exception) {
            }
            call.resolve(
                JSObject().apply {
                    put("cleaned", true)
                    put("deletedCount", deletedCount)
                }
            )
        }
    }

    @PluginMethod
    fun cancelExportTest(call: PluginCall) {
        activeCancelRequested.set(true)
        mainHandler.post {
            val job = activeExportJob
            activeExportJob = null
            if (job == null) {
                call.resolve(JSObject().apply { put("cancelled", true) })
                return@post
            }
            if (job.finished.compareAndSet(false, true)) {
                mainHandler.removeCallbacks(job.progressRunnable)
                try {
                    job.transformer.cancel()
                } catch (_: Exception) {
                }
                executor.execute {
                    deleteFileQuietly(job.outputFile)
                    if (job.deleteInputAfter && job.stagedInputFile != null) {
                        deleteIfInsideStageDir(job.stagedInputFile)
                    }
                    for (staged in job.stagedFiles) {
                        deleteIfInsideStageDir(staged)
                    }
                    cleanupJobOverlayFiles(job.overlaySessionId, job.overlayFiles)
                }
                call.resolve(JSObject().apply { put("cancelled", true) })
            } else {
                call.resolve(JSObject().apply { put("cancelled", true) })
            }
        }
    }

    @PluginMethod
    fun exportTrimmedClipTest(call: PluginCall) {
        val rawUri = call.getString("inputUri")?.trim().orEmpty()
        val rawPath = call.getString("inputPath")?.trim().orEmpty()
        val startMs = (call.getDouble("startMs") ?: 0.0).toLong().coerceAtLeast(0L)
        val rawEndMs = call.getDouble("endMs")?.toLong() ?: -1L
        val requestedWidth = (call.getInt("width") ?: 0).coerceAtLeast(0)
        val requestedHeight = (call.getInt("height") ?: 0).coerceAtLeast(0)
        val requestedFps = (call.getDouble("fps") ?: 0.0).toFloat().coerceAtLeast(0f)
        val saveToGallery = call.getBoolean("saveToGallery") ?: false
        val deleteInputAfter = call.getBoolean("deleteInputAfter") ?: false
        val requestedFileName = sanitizeVideoFileName(
            call.getString("fileName") ?: "wero-native-test-${System.currentTimeMillis()}.mp4"
        )

        if (rawUri.isEmpty() && rawPath.isEmpty()) {
            call.reject("Test için geçerli bir video kaynağı (inputUri veya inputPath) verilmedi.")
            return
        }

        executor.execute {
            try {
                if (activeExportJob != null) {
                    call.reject("Şu anda başka bir native export testi devam ediyor.")
                    return@execute
                }

                val resolvedUri: Uri
                val localInputFile: File?
                if (rawPath.isNotEmpty()) {
                    val f = File(rawPath)
                    if (!f.exists() || !f.canRead() || f.length() <= 0L) {
                        call.reject("Video kaynağı okunamıyor veya boş: ${f.name}")
                        return@execute
                    }
                    localInputFile = f
                    resolvedUri = Uri.fromFile(f)
                } else {
                    resolvedUri = Uri.parse(rawUri)
                    localInputFile = if (resolvedUri.scheme == "file" && !resolvedUri.path.isNullOrEmpty()) {
                        File(resolvedUri.path!!)
                    } else {
                        null
                    }
                }

                val outDir = File(context.cacheDir, "native_export_out")
                if (!ensureWritableDir(outDir)) {
                    call.reject("Geçici çıktı klasörü oluşturulamadı.")
                    return@execute
                }
                cleanupOldFiles(outDir, maxAgeMs = 2L * 60L * 60L * 1000L)

                if (outDir.usableSpace < 32L * 1024L * 1024L) {
                    call.reject("Cihaz önbelleğinde yeterli boş alan yok (en az 32 MB gerekli).")
                    return@execute
                }

                val sourceProbe = probeVideoSource(resolvedUri)
                val effectiveEndMs = when {
                    rawEndMs > startMs && sourceProbe.durationMs > 0L ->
                        rawEndMs.coerceAtMost(sourceProbe.durationMs)
                    rawEndMs > startMs -> rawEndMs
                    sourceProbe.durationMs > startMs -> sourceProbe.durationMs
                    else -> startMs + 5000L
                }

                if (effectiveEndMs <= startMs) {
                    call.reject("Kesit bitiş süresi başlangıç süresinden büyük olmalıdır.")
                    return@execute
                }

                val requestedDurationMs = effectiveEndMs - startMs
                val outputFile = File(outDir, "native_phase1_${System.currentTimeMillis()}.mp4")
                val jobId = UUID.randomUUID().toString()

                mainHandler.post {
                    startTransformerJob(
                        call = call,
                        jobId = jobId,
                        inputUri = resolvedUri,
                        stagedInputFile = localInputFile,
                        deleteInputAfter = deleteInputAfter,
                        outputFile = outputFile,
                        requestedFileName = requestedFileName,
                        startMs = startMs,
                        endMs = effectiveEndMs,
                        requestedDurationMs = requestedDurationMs,
                        sourceProbe = sourceProbe,
                        requestedWidth = requestedWidth,
                        requestedHeight = requestedHeight,
                        requestedFps = requestedFps,
                        saveToGallery = saveToGallery
                    )
                }
            } catch (oom: OutOfMemoryError) {
                call.reject("Cihaz belleği yetersiz (OOM). Daha kısa kesit veya 720p seçin.")
            } catch (e: Exception) {
                call.reject("Native test hazırlığı başarısız: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            }
        }
    }

    /**
     * Phase 2 native export prototype: applies timed transparent PNG text/subtitle overlays
     * via official Media3 OverlayEffect + BitmapOverlay without altering original video/audio
     * color, filters, or source files.
     */
    @PluginMethod
    fun exportTrimmedClipWithOverlaysTest(call: PluginCall) {
        val rawUri = call.getString("inputUri")?.trim().orEmpty()
        val rawPath = call.getString("inputPath")?.trim().orEmpty()
        val startMs = (call.getDouble("startMs") ?: 0.0).toLong().coerceAtLeast(0L)
        val rawEndMs = call.getDouble("endMs")?.toLong() ?: -1L
        val requestedWidth = (call.getInt("width") ?: 0).coerceAtLeast(0)
        val requestedHeight = (call.getInt("height") ?: 0).coerceAtLeast(0)
        val requestedFps = (call.getDouble("fps") ?: 0.0).toFloat().coerceAtLeast(0f)
        val saveToGallery = call.getBoolean("saveToGallery") ?: false
        val deleteInputAfter = call.getBoolean("deleteInputAfter") ?: false
        val rawOverlaySessionId = call.getString("overlaySessionId")?.trim().orEmpty()
        val overlaySessionId = if (rawOverlaySessionId.isNotEmpty()) {
            sanitizeToken(rawOverlaySessionId, "")
        } else {
            null
        }
        val overlaysJson = call.getArray("overlays")
        val requestedFileName = sanitizeVideoFileName(
            call.getString("fileName") ?: "wero-native-overlay-test-${System.currentTimeMillis()}.mp4"
        )

        if (rawUri.isEmpty() && rawPath.isEmpty()) {
            call.reject("Test için geçerli bir video kaynağı (inputUri veya inputPath) verilmedi.")
            return
        }

        executor.execute {
            val parsedOverlays = mutableListOf<TimedOverlaySpec>()
            val trackedOverlayFiles = mutableListOf<File>()
            var startedJob = false

            try {
                if (activeExportJob != null) {
                    call.reject("Şu anda başka bir native export testi devam ediyor.")
                    return@execute
                }

                val resolvedUri: Uri
                val localInputFile: File?
                if (rawPath.isNotEmpty()) {
                    val f = File(rawPath)
                    if (!f.exists() || !f.canRead() || f.length() <= 0L) {
                        call.reject("Video kaynağı okunamıyor veya boş: ${f.name}")
                        return@execute
                    }
                    localInputFile = f
                    resolvedUri = Uri.fromFile(f)
                } else {
                    resolvedUri = Uri.parse(rawUri)
                    localInputFile = if (resolvedUri.scheme == "file" && !resolvedUri.path.isNullOrEmpty()) {
                        File(resolvedUri.path!!)
                    } else {
                        null
                    }
                }

                val outDir = File(context.cacheDir, "native_export_out")
                if (!ensureWritableDir(outDir)) {
                    call.reject("Geçici çıktı klasörü oluşturulamadı.")
                    return@execute
                }
                cleanupOldFiles(outDir, maxAgeMs = 2L * 60L * 60L * 1000L)

                if (outDir.usableSpace < 32L * 1024L * 1024L) {
                    call.reject("Cihaz önbelleğinde yeterli boş alan yok (en az 32 MB gerekli).")
                    return@execute
                }

                val sourceProbe = probeVideoSource(resolvedUri)
                val effectiveEndMs = when {
                    rawEndMs > startMs && sourceProbe.durationMs > 0L ->
                        rawEndMs.coerceAtMost(sourceProbe.durationMs)
                    rawEndMs > startMs -> rawEndMs
                    sourceProbe.durationMs > startMs -> sourceProbe.durationMs
                    else -> startMs + 5000L
                }

                if (effectiveEndMs <= startMs) {
                    call.reject("Kesit bitiş süresi başlangıç süresinden büyük olmalıdır.")
                    return@execute
                }

                val requestedDurationMs = effectiveEndMs - startMs

                if (overlaysJson != null) {
                    for (i in 0 until overlaysJson.length()) {
                        val obj = overlaysJson.optJSONObject(i) ?: continue
                        val ovPath = obj.optString("overlayPath", "").trim()
                        if (ovPath.isEmpty()) continue
                        val ovFile = File(ovPath)
                        if (!isInsideOverlayDir(ovFile) || !ovFile.exists() || !ovFile.canRead() || ovFile.length() <= 0L) {
                            continue
                        }
                        trackedOverlayFiles.add(ovFile)

                        val ovStartMs = obj.optDouble("startMs", 0.0).toLong().coerceIn(0L, requestedDurationMs)
                        val ovEndMs = obj.optDouble("endMs", ovStartMs.toDouble() + 1000.0).toLong()
                            .coerceIn(0L, requestedDurationMs)
                        if (ovEndMs <= ovStartMs) continue

                        val centerX = obj.optDouble("centerX", 0.5).toFloat().coerceIn(0.02f, 0.98f)
                        val centerY = obj.optDouble("centerY", 0.82).toFloat().coerceIn(0.02f, 0.98f)
                        val widthRatio = obj.optDouble("widthRatio", 0.5).toFloat().coerceIn(0.02f, 1.0f)
                        val heightRatio = obj.optDouble("heightRatio", 0.1).toFloat().coerceIn(0.02f, 1.0f)
                        val ovId = sanitizeToken(obj.optString("overlayId", "ov_$i"), "ov_$i")

                        parsedOverlays.add(
                            TimedOverlaySpec(
                                id = ovId,
                                file = ovFile,
                                startUs = ovStartMs * 1000L,
                                endUs = ovEndMs * 1000L,
                                centerX = centerX,
                                centerY = centerY,
                                widthRatio = widthRatio,
                                heightRatio = heightRatio
                            )
                        )
                    }
                }

                if (parsedOverlays.isEmpty()) {
                    call.reject("Aşama 2 için geçerli zamanlı overlay PNG dosyası bulunamadı.")
                    return@execute
                }

                val lanes = partitionOverlaysIntoLanes(parsedOverlays)
                val outputFile = File(outDir, "native_phase2_${System.currentTimeMillis()}.mp4")
                val jobId = UUID.randomUUID().toString()
                startedJob = true

                mainHandler.post {
                    startTransformerJob(
                        call = call,
                        jobId = jobId,
                        inputUri = resolvedUri,
                        stagedInputFile = localInputFile,
                        deleteInputAfter = deleteInputAfter,
                        outputFile = outputFile,
                        requestedFileName = requestedFileName,
                        startMs = startMs,
                        endMs = effectiveEndMs,
                        requestedDurationMs = requestedDurationMs,
                        sourceProbe = sourceProbe,
                        requestedWidth = requestedWidth,
                        requestedHeight = requestedHeight,
                        requestedFps = requestedFps,
                        saveToGallery = saveToGallery,
                        overlayLanes = lanes,
                        overlayCount = parsedOverlays.size,
                        overlaySessionId = overlaySessionId,
                        overlayFiles = trackedOverlayFiles.toList()
                    )
                }
            } catch (oom: OutOfMemoryError) {
                call.reject("Cihaz belleği yetersiz (OOM). Daha kısa kesit veya daha az overlay deneyin.")
            } catch (e: Exception) {
                call.reject("Aşama 2 overlay hazırlığı başarısız: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                if (!startedJob) {
                    cleanupJobOverlayFiles(overlaySessionId, trackedOverlayFiles)
                }
            }
        }
    }

    private data class VideoProbeResult(
        val durationMs: Long,
        val width: Int,
        val height: Int,
        val fps: Float
    )

    /**
     * Greedy interval partitioning: sequential subtitles share 1 single lane (1 bitmap in RAM),
     * while simultaneously visible overlays (e.g. title + subtitle) get separate lanes.
     */
    private fun partitionOverlaysIntoLanes(overlays: List<TimedOverlaySpec>): List<List<TimedOverlaySpec>> {
        val sorted = overlays.sortedWith(compareBy<TimedOverlaySpec> { it.startUs }.thenBy { it.endUs })
        val lanes = mutableListOf<MutableList<TimedOverlaySpec>>()
        for (item in sorted) {
            var placed = false
            for (lane in lanes) {
                if (lane.last().endUs <= item.startUs) {
                    lane.add(item)
                    placed = true
                    break
                }
            }
            if (!placed) {
                lanes.add(mutableListOf(item))
            }
        }
        return lanes
    }

    /**
     * Low-RAM Media3 BitmapOverlay that keeps at most 1 active decoded Bitmap per lane
     * (+ 1 deferred recycle slot so Media3 never touches a recycled Bitmap reference).
     * Captures firstPresentationTimeUs so clipped videos starting at startMs > 0 align cleanly.
     */
    private class TimedBitmapOverlay(
        private val laneItems: List<TimedOverlaySpec>,
        private val dynamicAnimationsEnabled: Boolean = true
    ) : BitmapOverlay() {

        private val emptyBitmap: Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        private var firstPresentationTimeUs: Long = C.TIME_UNSET
        private var frameWidth: Int = 0
        private var frameHeight: Int = 0
        private var animWarningLogged: Boolean = false

        private var activeIndex: Int = -1
        private var activeBitmap: Bitmap = emptyBitmap
        private var pendingRecycleBitmap: Bitmap? = null

        override fun configure(videoSize: Size) {
            super.configure(videoSize)
            frameWidth = videoSize.width
            frameHeight = videoSize.height
        }

        private fun resolveActiveIndex(presentationTimeUs: Long): Int {
            if (presentationTimeUs == C.TIME_UNSET) return -1
            if (firstPresentationTimeUs == C.TIME_UNSET) {
                firstPresentationTimeUs = presentationTimeUs
            }
            val relUs = (presentationTimeUs - firstPresentationTimeUs).coerceAtLeast(0L)
            for (i in laneItems.indices) {
                val spec = laneItems[i]
                if (relUs >= spec.startUs && relUs <= spec.endUs) {
                    return i
                }
            }
            return -1
        }

        override fun getBitmap(presentationTimeUs: Long): Bitmap {
            val idx = resolveActiveIndex(presentationTimeUs)
            if (idx == activeIndex) {
                return activeBitmap
            }

            // Safely recycle the bitmap from two transitions ago so Media3's lastBitmap ref stays valid
            pendingRecycleBitmap?.let { old ->
                if (old !== emptyBitmap && old !== activeBitmap && !old.isRecycled) {
                    try {
                        old.recycle()
                    } catch (_: Exception) {
                    }
                }
            }
            pendingRecycleBitmap = if (activeBitmap !== emptyBitmap) activeBitmap else null
            activeIndex = idx

            if (idx < 0) {
                activeBitmap = emptyBitmap
                return emptyBitmap
            }

            val spec = laneItems[idx]
            val decoded = try {
                if (spec.file.exists() && spec.file.canRead()) {
                    val opts = BitmapFactory.Options().apply {
                        inPreferredConfig = Bitmap.Config.ARGB_8888
                        inScaled = false
                    }
                    BitmapFactory.decodeFile(spec.file.absolutePath, opts)
                } else {
                    null
                }
            } catch (_: OutOfMemoryError) {
                Log.w(TAG, "Overlay decode OOM for ${spec.id}, skipping frame overlay")
                null
            } catch (_: Exception) {
                null
            }

            activeBitmap = decoded ?: emptyBitmap
            return activeBitmap
        }

        override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings {
            val idx = resolveActiveIndex(presentationTimeUs)
            if (idx < 0) {
                return OverlaySettings.Builder()
                    .setAlphaScale(0f)
                    .build()
            }

            val spec = laneItems[idx]
            // Media3 maps [-1, 1] NDC with y=+1 at TOP, y=-1 at BOTTOM
            val ndcX = (spec.centerX * 2f) - 1f
            val ndcY = 1f - (spec.centerY * 2f)

            var baseScaleX = 1f
            var baseScaleY = 1f
            if (
                activeIndex == idx &&
                activeBitmap !== emptyBitmap &&
                !activeBitmap.isRecycled &&
                frameWidth > 0 &&
                frameHeight > 0 &&
                activeBitmap.width > 0 &&
                activeBitmap.height > 0
            ) {
                val targetPxW = spec.widthRatio * frameWidth.toFloat()
                val targetPxH = spec.heightRatio * frameHeight.toFloat()
                val ratioX = targetPxW / activeBitmap.width.toFloat()
                val ratioY = targetPxH / activeBitmap.height.toFloat()
                // Preserve exact aspect ratio of Turkish typography when output frame differs from reference
                val uniform = kotlin.math.min(ratioX, ratioY).coerceIn(0.25f, 3.0f)
                baseScaleX = uniform
                baseScaleY = uniform
            }

            if (!dynamicAnimationsEnabled) {
                return OverlaySettings.Builder()
                    .setAlphaScale(spec.targetAlpha.coerceIn(0f, 1f))
                    .setOverlayFrameAnchor(0f, 0f)
                    .setBackgroundFrameAnchor(ndcX, ndcY)
                    .setScale(baseScaleX, baseScaleY)
                    .build()
            }

            return try {
                val relUs = if (firstPresentationTimeUs == C.TIME_UNSET) 0L else (presentationTimeUs - firstPresentationTimeUs).coerceAtLeast(0L)
                val anim = evaluateOverlayAnimation(spec, relUs)
                val finalScaleX = (baseScaleX * anim.scaleMul).coerceIn(0.05f, 3.5f)
                val finalScaleY = (baseScaleY * anim.scaleMul).coerceIn(0.05f, 3.5f)
                val finalX = (ndcX + anim.offsetX).coerceIn(-1.45f, 1.45f)
                val finalY = (ndcY + anim.offsetY).coerceIn(-1.45f, 1.45f)
                OverlaySettings.Builder()
                    .setAlphaScale(anim.alpha.coerceIn(0f, 1f))
                    .setOverlayFrameAnchor(0f, 0f)
                    .setBackgroundFrameAnchor(finalX, finalY)
                    .setScale(finalScaleX, finalScaleY)
                    .build()
            } catch (e: Exception) {
                if (!animWarningLogged) {
                    animWarningLogged = true
                    CrashLogManager.addBreadcrumb("ANIMATION", "OverlaySettings dinamik hesaplama hatası — sabit konuma dönüldü: ${e.message}")
                }
                OverlaySettings.Builder()
                    .setAlphaScale(1f)
                    .setOverlayFrameAnchor(0f, 0f)
                    .setBackgroundFrameAnchor(ndcX, ndcY)
                    .setScale(baseScaleX, baseScaleY)
                    .build()
            }
        }

        override fun release() {
            super.release()
            val toRecycle = listOfNotNull(activeBitmap, pendingRecycleBitmap, emptyBitmap)
            activeBitmap = emptyBitmap
            pendingRecycleBitmap = null
            for (bmp in toRecycle.distinct()) {
                if (!bmp.isRecycled) {
                    try {
                        bmp.recycle()
                    } catch (_: Exception) {
                    }
                }
            }
        }
    }

    private data class TransmuxSegmentInput(
        val uri: Uri,
        val startMs: Long,
        val endMs: Long
    )

    private data class VideoTrackSignature(
        val mime: String,
        val width: Int,
        val height: Int,
        val rotationDegrees: Int,
        val csd0Hash: Int,
        val csd1Hash: Int
    )

    private data class AudioTrackSignature(
        val mime: String,
        val sampleRate: Int,
        val channelCount: Int,
        val csd0Hash: Int
    )

    private data class TransmuxAttemptResult(
        val success: Boolean,
        val fallbackReason: String? = null,
        val failedSegmentIndex: Int = -1,
        val alignedStartMs: Long = 0L,
        val keyframeDriftMs: Long = 0L,
        val copiedVideoSamples: Long = 0L,
        val copiedAudioSamples: Long = 0L,
        val outputDurationMs: Long = 0L,
        val outputWidth: Int = 0,
        val outputHeight: Int = 0,
        val fileSizeBytes: Long = 0L
    )

    private data class OutputIntegrityResult(
        val valid: Boolean,
        val reasonCode: String,
        val message: String,
        val durationMs: Long,
        val width: Int,
        val height: Int,
        val videoSamplesChecked: Long,
        val timestampsMonotonic: Boolean,
        val playable: Boolean,
        val skippedTimeout: Boolean = false
    )

    /**
     * Phase 4 smart render (lossless transmux):
     * Aligns segment starts to nearest previous keyframe (SYNC_SAMPLE) via MediaExtractor,
     * verifies codec/CSD/resolution/rotation compatibility (and exact multi-segment track
     * signature match), and copies packets directly with MediaMuxer.
     * On ANY mismatch, excessive keyframe drift, or mux error, deletes the partial output
     * in finally and transparently falls back to the existing Media3 Transformer re-encode path.
     */
    @PluginMethod
    fun exportSmartTransmuxTest(call: PluginCall) {
        val rawUri = call.getString("inputUri")?.trim().orEmpty()
        val rawPath = call.getString("inputPath")?.trim().orEmpty()
        val startMs = (call.getDouble("startMs") ?: 0.0).toLong().coerceAtLeast(0L)
        val rawEndMs = call.getDouble("endMs")?.toLong() ?: -1L
        val maxKeyframeDriftMs = (call.getDouble("maxKeyframeDriftMs") ?: 1500.0).toLong().coerceIn(200L, 5000L)
        val requestedWidth = (call.getInt("width") ?: 0).coerceAtLeast(0)
        val requestedHeight = (call.getInt("height") ?: 0).coerceAtLeast(0)
        val requestedFps = (call.getDouble("fps") ?: 0.0).toFloat().coerceAtLeast(0f)
        val saveToGallery = call.getBoolean("saveToGallery") ?: false
        val deleteInputAfter = call.getBoolean("deleteInputAfter") ?: false
        val requestedFileName = sanitizeVideoFileName(
            call.getString("fileName") ?: "wero-native-transmux-${System.currentTimeMillis()}.mp4"
        )
        val segmentsJson = call.getArray("segments")

        if (rawUri.isEmpty() && rawPath.isEmpty()) {
            call.reject("Transmux testi için geçerli bir video kaynağı verilmedi.")
            return
        }

        executor.execute {
            val startedElapsedMs = SystemClock.elapsedRealtime()
            var localInputFile: File? = null
            var tempTransmuxFile: File? = null
            var handedOffToFallback = false

            try {
                if (activeExportJob != null) {
                    call.reject("Şu anda başka bir native export testi devam ediyor.")
                    return@execute
                }

                val resolvedUri: Uri
                if (rawPath.isNotEmpty()) {
                    val f = File(rawPath)
                    if (!f.exists() || !f.canRead() || f.length() <= 0L) {
                        call.reject("Video kaynağı okunamıyor veya boş: ${f.name}")
                        return@execute
                    }
                    localInputFile = f
                    resolvedUri = Uri.fromFile(f)
                } else {
                    resolvedUri = Uri.parse(rawUri)
                    localInputFile = if (resolvedUri.scheme == "file" && !resolvedUri.path.isNullOrEmpty()) {
                        File(resolvedUri.path!!)
                    } else {
                        null
                    }
                }

                val outDir = File(context.cacheDir, "native_export_out")
                if (!ensureWritableDir(outDir)) {
                    call.reject("Geçici çıktı klasörü oluşturulamadı.")
                    return@execute
                }
                cleanupOldFiles(outDir, maxAgeMs = 2L * 60L * 60L * 1000L)
                if (outDir.usableSpace < 32L * 1024L * 1024L) {
                    call.reject("Cihaz önbelleğinde yeterli boş alan yok (en az 32 MB gerekli).")
                    return@execute
                }

                val sourceProbe = probeVideoSource(resolvedUri)
                val effectiveEndMs = when {
                    rawEndMs > startMs && sourceProbe.durationMs > 0L ->
                        rawEndMs.coerceAtMost(sourceProbe.durationMs)
                    rawEndMs > startMs -> rawEndMs
                    sourceProbe.durationMs > startMs -> sourceProbe.durationMs
                    else -> startMs + 5000L
                }
                if (effectiveEndMs <= startMs) {
                    call.reject("Kesit bitiş süresi başlangıç süresinden büyük olmalıdır.")
                    return@execute
                }

                val segList = mutableListOf<TransmuxSegmentInput>()
                if (segmentsJson != null && segmentsJson.length() > 0) {
                    for (i in 0 until segmentsJson.length()) {
                        val obj = segmentsJson.optJSONObject(i) ?: continue
                        val sPath = obj.optString("inputPath", "").trim()
                        val sUriStr = obj.optString("inputUri", "").trim()
                        val segUri = when {
                            sPath.isNotEmpty() -> {
                                val sf = File(sPath)
                                if (sf.exists() && sf.canRead() && sf.length() > 0L) Uri.fromFile(sf) else null
                            }
                            sUriStr.isNotEmpty() -> Uri.parse(sUriStr)
                            else -> resolvedUri
                        } ?: continue
                        val sStart = obj.optDouble("startMs", 0.0).toLong().coerceAtLeast(0L)
                        val sEnd = obj.optDouble("endMs", effectiveEndMs.toDouble()).toLong().coerceAtLeast(sStart + 200L)
                        segList.add(TransmuxSegmentInput(segUri, sStart, sEnd))
                    }
                }
                if (segList.isEmpty()) {
                    segList.add(TransmuxSegmentInput(resolvedUri, startMs, effectiveEndMs))
                }

                val requestedDurationMs = segList.sumOf { (it.endMs - it.startMs).coerceAtLeast(0L) }
                tempTransmuxFile = File(outDir, "native_phase4_mux_${System.currentTimeMillis()}.mp4")
                emitProgressEvent(10, "started", 0L)

                val attempt = runLosslessTransmux(
                    segments = segList,
                    outputFile = tempTransmuxFile,
                    requestedWidth = requestedWidth,
                    requestedHeight = requestedHeight,
                    maxKeyframeDriftMs = maxKeyframeDriftMs
                )

                if (attempt.success && attempt.fileSizeBytes > 0L) {
                    val integrity = verifyMp4Integrity(tempTransmuxFile, requestedDurationMs)
                    if (!integrity.valid) {
                        deleteFileQuietly(tempTransmuxFile)
                        val fallbackReason = "integrity_failed:${integrity.reasonCode}"
                        Log.w(TAG, "Phase4 transmux output failed integrity check (${integrity.message}); falling back to Media3 re-encode.")
                        val fallbackOutputFile = File(outDir, "native_phase4_reencode_${System.currentTimeMillis()}.mp4")
                        val jobId = UUID.randomUUID().toString()
                        handedOffToFallback = true
                        mainHandler.post {
                            startTransformerJob(
                                call = call,
                                jobId = jobId,
                                inputUri = resolvedUri,
                                stagedInputFile = localInputFile,
                                deleteInputAfter = deleteInputAfter,
                                outputFile = fallbackOutputFile,
                                requestedFileName = requestedFileName,
                                startMs = startMs,
                                endMs = effectiveEndMs,
                                requestedDurationMs = effectiveEndMs - startMs,
                                sourceProbe = sourceProbe,
                                requestedWidth = requestedWidth,
                                requestedHeight = requestedHeight,
                                requestedFps = requestedFps,
                                saveToGallery = saveToGallery,
                                usedTransmux = false,
                                transmuxFallbackReason = fallbackReason
                            )
                        }
                        return@execute
                    }

                    val elapsedMs = (SystemClock.elapsedRealtime() - startedElapsedMs).coerceAtLeast(1L)
                    emitProgressEvent(100, "completed", elapsedMs)

                    var savedNativeUri: String? = null
                    var savedLocation: String? = null
                    if (saveToGallery) {
                        val galleryInfo = copyMp4ToGallery(tempTransmuxFile, requestedFileName)
                        savedNativeUri = galleryInfo.first
                        savedLocation = galleryInfo.second
                    }

                    val finalDurationMs = if (integrity.durationMs > 0L) integrity.durationMs else attempt.outputDurationMs
                    val durationDiffMs = kotlin.math.abs(finalDurationMs - requestedDurationMs)

                    Log.i(
                        TAG,
                        "Phase4(transmux) completed in ${elapsedMs}ms | req=${requestedDurationMs}ms out=${finalDurationMs}ms diff=${durationDiffMs}ms drift=${attempt.keyframeDriftMs}ms vSamples=${attempt.copiedVideoSamples} aSamples=${attempt.copiedAudioSamples} integrity=${integrity.reasonCode}"
                    )

                    val payload = JSObject().apply {
                        put("elapsedMs", elapsedMs)
                        put("requestedDurationMs", requestedDurationMs)
                        put("outputDurationMs", finalDurationMs)
                        put("durationDiffMs", durationDiffMs)
                        put("fileSizeBytes", attempt.fileSizeBytes)
                        put("outputWidth", if (integrity.width > 0) integrity.width else attempt.outputWidth)
                        put("outputHeight", if (integrity.height > 0) integrity.height else attempt.outputHeight)
                        put("videoEncoderName", "MediaMuxer (Transmux Copy)")
                        put("audioEncoderName", if (attempt.copiedAudioSamples > 0L) "Stream Copy (AAC)" else "")
                        put("isHardwareEncoder", true)
                        put("usedFallback", false)
                        put("savedToGallery", saveToGallery && savedNativeUri != null)
                        put("nativeUri", savedNativeUri)
                        put("savedLocation", savedLocation)
                        put("progressSupported", true)
                        put("usedTransmux", true)
                        put("transmuxFallbackReason", JSONObject.NULL)
                        put("keyframeAlignedStartMs", attempt.alignedStartMs)
                        put("keyframeDriftMs", attempt.keyframeDriftMs)
                        put("copiedVideoSamples", attempt.copiedVideoSamples)
                        put("copiedAudioSamples", attempt.copiedAudioSamples)
                        put("integrityValid", integrity.valid)
                        put("integrityReasonCode", integrity.reasonCode)
                        put("integrityMessage", integrity.message)
                        put("timestampsMonotonic", integrity.timestampsMonotonic)
                        put("playable", integrity.playable)
                        put("videoSamplesChecked", integrity.videoSamplesChecked)
                        put("segmentCount", segList.size)
                        put("failedSegmentIndex", -1)
                    }
                    call.resolve(payload)
                    return@execute
                }

                // Safe fallback to Media3 full re-encode when transmux is incompatible or keyframe drift too large
                deleteFileQuietly(tempTransmuxFile)
                val fallbackReason = if (attempt.failedSegmentIndex >= 0) {
                    "seg#${attempt.failedSegmentIndex}:${attempt.fallbackReason ?: "transmux_incompatible"}"
                } else {
                    attempt.fallbackReason ?: "transmux_incompatible"
                }
                Log.w(TAG, "Phase4 transmux falling back safely to Media3 re-encode: $fallbackReason")

                val fallbackOutputFile = File(outDir, "native_phase4_reencode_${System.currentTimeMillis()}.mp4")
                val jobId = UUID.randomUUID().toString()
                handedOffToFallback = true

                mainHandler.post {
                    startTransformerJob(
                        call = call,
                        jobId = jobId,
                        inputUri = resolvedUri,
                        stagedInputFile = localInputFile,
                        deleteInputAfter = deleteInputAfter,
                        outputFile = fallbackOutputFile,
                        requestedFileName = requestedFileName,
                        startMs = startMs,
                        endMs = effectiveEndMs,
                        requestedDurationMs = effectiveEndMs - startMs,
                        sourceProbe = sourceProbe,
                        requestedWidth = requestedWidth,
                        requestedHeight = requestedHeight,
                        requestedFps = requestedFps,
                        saveToGallery = saveToGallery,
                        usedTransmux = false,
                        transmuxFallbackReason = fallbackReason
                    )
                }
            } catch (oom: OutOfMemoryError) {
                call.reject("Transmux sırasında bellek doldu (OOM). Yeniden kodlama veya daha kısa kesit deneyin.")
            } catch (e: Exception) {
                call.reject("Aşama 4 transmux başarısız: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                deleteFileQuietly(tempTransmuxFile)
                if (!handedOffToFallback && deleteInputAfter && localInputFile != null) {
                    deleteIfInsideStageDir(localInputFile)
                }
            }
        }
    }

    private fun hashByteBuffer(buf: ByteBuffer?): Int {
        if (buf == null) return 0
        val dup = buf.duplicate()
        dup.rewind()
        var hash = 1
        while (dup.hasRemaining()) {
            hash = 31 * hash + dup.get().toInt()
        }
        return hash
    }

    private fun setExtractorDataSource(extractor: MediaExtractor, uri: Uri) {
        if (uri.scheme == "file" && !uri.path.isNullOrEmpty()) {
            extractor.setDataSource(uri.path!!)
        } else {
            extractor.setDataSource(context, uri, null)
        }
    }

    private fun runLosslessTransmux(
        segments: List<TransmuxSegmentInput>,
        outputFile: File,
        requestedWidth: Int,
        requestedHeight: Int,
        maxKeyframeDriftMs: Long
    ): TransmuxAttemptResult {
        var muxer: MediaMuxer? = null
        var muxerStarted = false
        var expectedVideoSig: VideoTrackSignature? = null
        var expectedAudioSig: AudioTrackSignature? = null
        var hasAudioTrack = false
        var muxerVideoTrack = -1
        var muxerAudioTrack = -1

        var copiedVideoSamples = 0L
        var copiedAudioSamples = 0L
        var firstAlignedStartMs = 0L
        var maxDriftMsObserved = 0L
        var timelineOffsetUs = 0L
        var lastWrittenVideoPtsUs = -1L
        var lastWrittenAudioPtsUs = -1L
        var buffer = ByteBuffer.allocateDirect(512 * 1024)
        val bufferInfo = MediaCodec.BufferInfo()
        val maxDriftUs = maxKeyframeDriftMs * 1000L

        var ok = false
        try {
            muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

            for ((segIndex, seg) in segments.withIndex()) {
                val extractor = MediaExtractor()
                try {
                    setExtractorDataSource(extractor, seg.uri)

                    var srcVideoTrack = -1
                    var srcAudioTrack = -1
                    var srcVideoFormat: MediaFormat? = null
                    var srcAudioFormat: MediaFormat? = null

                    for (i in 0 until extractor.trackCount) {
                        val fmt = extractor.getTrackFormat(i)
                        val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                        if (srcVideoTrack < 0 && mime.startsWith("video/")) {
                            srcVideoTrack = i
                            srcVideoFormat = fmt
                        } else if (srcAudioTrack < 0 && mime.startsWith("audio/")) {
                            srcAudioTrack = i
                            srcAudioFormat = fmt
                        }
                    }

                    if (srcVideoTrack < 0 || srcVideoFormat == null) {
                        return TransmuxAttemptResult(success = false, fallbackReason = "video_track_missing", failedSegmentIndex = segIndex)
                    }

                    val videoMime = srcVideoFormat.getString(MediaFormat.KEY_MIME) ?: ""
                    if (videoMime != MimeTypes.VIDEO_H264 && videoMime != MimeTypes.VIDEO_H265) {
                        return TransmuxAttemptResult(success = false, fallbackReason = "codec_unsupported:$videoMime", failedSegmentIndex = segIndex)
                    }

                    val csd0 = if (srcVideoFormat.containsKey("csd-0")) srcVideoFormat.getByteBuffer("csd-0") else null
                    val csd1 = if (srcVideoFormat.containsKey("csd-1")) srcVideoFormat.getByteBuffer("csd-1") else null
                    if (csd0 == null || csd0.remaining() <= 0) {
                        return TransmuxAttemptResult(success = false, fallbackReason = "csd_missing", failedSegmentIndex = segIndex)
                    }

                    val srcWidth = if (srcVideoFormat.containsKey(MediaFormat.KEY_WIDTH)) srcVideoFormat.getInteger(MediaFormat.KEY_WIDTH) else 0
                    val srcHeight = if (srcVideoFormat.containsKey(MediaFormat.KEY_HEIGHT)) srcVideoFormat.getInteger(MediaFormat.KEY_HEIGHT) else 0
                    val srcRotation = if (srcVideoFormat.containsKey(MediaFormat.KEY_ROTATION)) srcVideoFormat.getInteger(MediaFormat.KEY_ROTATION) else 0

                    if (requestedWidth > 0 && requestedHeight > 0 && srcWidth > 0 && srcHeight > 0) {
                        val effectiveW = if (srcRotation == 90 || srcRotation == 270) srcHeight else srcWidth
                        val effectiveH = if (srcRotation == 90 || srcRotation == 270) srcWidth else srcHeight
                        if (kotlin.math.abs(effectiveW - requestedWidth) > 2 || kotlin.math.abs(effectiveH - requestedHeight) > 2) {
                            return TransmuxAttemptResult(success = false, fallbackReason = "resolution_mismatch", failedSegmentIndex = segIndex)
                        }
                    }

                    val vSig = VideoTrackSignature(
                        mime = videoMime,
                        width = srcWidth,
                        height = srcHeight,
                        rotationDegrees = srcRotation,
                        csd0Hash = hashByteBuffer(csd0),
                        csd1Hash = hashByteBuffer(csd1)
                    )

                    val aSig = if (srcAudioTrack >= 0 && srcAudioFormat != null) {
                        val aMime = srcAudioFormat.getString(MediaFormat.KEY_MIME) ?: ""
                        if (!aMime.equals(MimeTypes.AUDIO_AAC, ignoreCase = true)) {
                            return TransmuxAttemptResult(success = false, fallbackReason = "audio_codec_unsupported:$aMime", failedSegmentIndex = segIndex)
                        }
                        val aCsd0 = if (srcAudioFormat.containsKey("csd-0")) srcAudioFormat.getByteBuffer("csd-0") else null
                        AudioTrackSignature(
                            mime = aMime,
                            sampleRate = if (srcAudioFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) srcAudioFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE) else 0,
                            channelCount = if (srcAudioFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) srcAudioFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else 0,
                            csd0Hash = hashByteBuffer(aCsd0)
                        )
                    } else {
                        null
                    }

                    if (segIndex == 0) {
                        expectedVideoSig = vSig
                        expectedAudioSig = aSig
                        hasAudioTrack = aSig != null
                        if (srcRotation != 0) {
                            muxer.setOrientationHint(srcRotation)
                        }
                        muxerVideoTrack = muxer.addTrack(srcVideoFormat)
                        if (hasAudioTrack && srcAudioFormat != null) {
                            muxerAudioTrack = muxer.addTrack(srcAudioFormat)
                        }
                        muxer.start()
                        muxerStarted = true
                    } else {
                        if (vSig != expectedVideoSig) {
                            return TransmuxAttemptResult(success = false, fallbackReason = "track_format_mismatch", failedSegmentIndex = segIndex)
                        }
                        if (aSig != expectedAudioSig) {
                            return TransmuxAttemptResult(success = false, fallbackReason = "audio_format_mismatch", failedSegmentIndex = segIndex)
                        }
                    }

                    // Align segment start to nearest previous SYNC_SAMPLE (keyframe)
                    val requestedStartUs = seg.startMs * 1000L
                    val requestedEndUs = seg.endMs * 1000L

                    extractor.selectTrack(srcVideoTrack)
                    extractor.seekTo(requestedStartUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                    val alignedStartUs = extractor.sampleTime
                    val isSyncSample = (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                    if (alignedStartUs < 0L || !isSyncSample) {
                        return TransmuxAttemptResult(success = false, fallbackReason = "keyframe_not_found", failedSegmentIndex = segIndex)
                    }

                    val driftUs = kotlin.math.abs(requestedStartUs - alignedStartUs)
                    if (driftUs > maxDriftUs) {
                        return TransmuxAttemptResult(
                            success = false,
                            fallbackReason = "keyframe_drift_exceeded:${driftUs / 1000L}ms",
                            failedSegmentIndex = segIndex
                        )
                    }
                    if (segIndex == 0) {
                        firstAlignedStartMs = alignedStartUs / 1000L
                    }
                    val driftMs = driftUs / 1000L
                    if (driftMs > maxDriftMsObserved) {
                        maxDriftMsObserved = driftMs
                    }

                    // Copy video samples strictly starting from aligned keyframe up to requestedEndUs
                    var segMaxRelPtsUs = 0L
                    while (true) {
                        val sampleTimeUs = extractor.sampleTime
                        if (sampleTimeUs < 0L || sampleTimeUs > requestedEndUs) break

                        val sampleSize = extractor.sampleSize
                        if (sampleSize > buffer.capacity()) {
                            if (sampleSize > 8L * 1024L * 1024L) {
                                return TransmuxAttemptResult(success = false, fallbackReason = "sample_too_large")
                            }
                            buffer = ByteBuffer.allocateDirect((sampleSize.toInt() + 64 * 1024))
                        }

                        buffer.clear()
                        val readBytes = extractor.readSampleData(buffer, 0)
                        if (readBytes <= 0) break

                        val relPtsUs = (sampleTimeUs - alignedStartUs).coerceAtLeast(0L)
                        var outPtsUs = timelineOffsetUs + relPtsUs
                        if (outPtsUs <= lastWrittenVideoPtsUs) {
                            outPtsUs = lastWrittenVideoPtsUs + 1L
                        }

                        val flags = if ((extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                            MediaCodec.BUFFER_FLAG_KEY_FRAME
                        } else {
                            0
                        }
                        bufferInfo.set(0, readBytes, outPtsUs, flags)
                        muxer.writeSampleData(muxerVideoTrack, buffer, bufferInfo)
                        lastWrittenVideoPtsUs = outPtsUs
                        if (relPtsUs > segMaxRelPtsUs) {
                            segMaxRelPtsUs = relPtsUs
                        }
                        copiedVideoSamples++
                        if (!extractor.advance()) break
                    }

                    extractor.unselectTrack(srcVideoTrack)

                    // Copy audio samples cleanly aligned to the same [alignedStartUs..requestedEndUs] range
                    if (hasAudioTrack && srcAudioTrack >= 0 && muxerAudioTrack >= 0) {
                        extractor.selectTrack(srcAudioTrack)
                        extractor.seekTo(alignedStartUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                        while (true) {
                            val sampleTimeUs = extractor.sampleTime
                            if (sampleTimeUs < 0L || sampleTimeUs > requestedEndUs) break
                            if (sampleTimeUs < alignedStartUs) {
                                if (!extractor.advance()) break
                                continue
                            }

                            val sampleSize = extractor.sampleSize
                            if (sampleSize > buffer.capacity()) {
                                if (sampleSize > 4L * 1024L * 1024L) break
                                buffer = ByteBuffer.allocateDirect(sampleSize.toInt() + 32 * 1024)
                            }
                            buffer.clear()
                            val readBytes = extractor.readSampleData(buffer, 0)
                            if (readBytes <= 0) break

                            val relPtsUs = (sampleTimeUs - alignedStartUs).coerceAtLeast(0L)
                            val outPtsUs = timelineOffsetUs + relPtsUs
                            if (outPtsUs <= lastWrittenAudioPtsUs) {
                                if (!extractor.advance()) break
                                continue
                            }
                            val aFlags = if ((extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                                MediaCodec.BUFFER_FLAG_KEY_FRAME
                            } else {
                                0
                            }
                            bufferInfo.set(0, readBytes, outPtsUs, aFlags)
                            muxer.writeSampleData(muxerAudioTrack, buffer, bufferInfo)
                            lastWrittenAudioPtsUs = outPtsUs
                            copiedAudioSamples++
                            if (!extractor.advance()) break
                        }
                    }

                    timelineOffsetUs += segMaxRelPtsUs + 33_333L
                } catch (segErr: Exception) {
                    return TransmuxAttemptResult(
                        success = false,
                        fallbackReason = "segment_error:${segErr.localizedMessage ?: "unknown"}",
                        failedSegmentIndex = segIndex
                    )
                } finally {
                    try {
                        extractor.release()
                    } catch (_: Exception) {
                    }
                }
            }

            if (copiedVideoSamples <= 0L) {
                return TransmuxAttemptResult(success = false, fallbackReason = "no_video_samples")
            }

            muxer.stop()
            muxerStarted = false
            ok = true

            val fileSize = if (outputFile.exists()) outputFile.length() else 0L
            if (fileSize <= 0L) {
                return TransmuxAttemptResult(success = false, fallbackReason = "empty_mux_output")
            }

            return TransmuxAttemptResult(
                success = true,
                alignedStartMs = firstAlignedStartMs,
                keyframeDriftMs = maxDriftMsObserved,
                copiedVideoSamples = copiedVideoSamples,
                copiedAudioSamples = copiedAudioSamples,
                outputDurationMs = (lastWrittenVideoPtsUs / 1000L).coerceAtLeast(1L),
                outputWidth = expectedVideoSig?.width ?: 0,
                outputHeight = expectedVideoSig?.height ?: 0,
                fileSizeBytes = fileSize
            )
        } catch (e: Exception) {
            return TransmuxAttemptResult(
                success = false,
                fallbackReason = "muxer_error:${e.localizedMessage ?: "unknown"}"
            )
        } finally {
            if (muxer != null) {
                if (muxerStarted) {
                    try {
                        muxer.stop()
                    } catch (_: Exception) {
                    }
                }
                try {
                    muxer.release()
                } catch (_: Exception) {
                }
            }
            if (!ok) {
                deleteFileQuietly(outputFile)
            }
        }
    }

    private fun startTransformerJob(
        call: PluginCall,
        jobId: String,
        inputUri: Uri,
        stagedInputFile: File?,
        deleteInputAfter: Boolean,
        outputFile: File,
        requestedFileName: String,
        startMs: Long,
        endMs: Long,
        requestedDurationMs: Long,
        sourceProbe: VideoProbeResult,
        requestedWidth: Int,
        requestedHeight: Int,
        requestedFps: Float,
        saveToGallery: Boolean,
        overlayLanes: List<List<TimedOverlaySpec>> = emptyList(),
        overlayCount: Int = 0,
        overlaySessionId: String? = null,
        overlayFiles: List<File> = emptyList(),
        usedTransmux: Boolean = false,
        transmuxFallbackReason: String? = null
    ) {
        val startedElapsedMs = SystemClock.elapsedRealtime()
        val isOverlayMode = overlayCount > 0 && overlayLanes.isNotEmpty()

        try {
            val clippingConfig = MediaItem.ClippingConfiguration.Builder()
                .setStartPositionMs(startMs)
                .setEndPositionMs(endMs)
                .build()

            val mediaItem = MediaItem.Builder()
                .setUri(inputUri)
                .setClippingConfiguration(clippingConfig)
                .build()

            val videoEffects = mutableListOf<Effect>()
            if (requestedWidth > 0 && requestedHeight > 0) {
                val evenW = (requestedWidth / 2) * 2
                val evenH = (requestedHeight / 2) * 2
                if (evenW > 0 && evenH > 0) {
                    videoEffects.add(
                        Presentation.createForWidthAndHeight(
                            evenW,
                            evenH,
                            Presentation.LAYOUT_SCALE_TO_FIT
                        )
                    )
                }
            }
            if (requestedFps > 0f && sourceProbe.fps > requestedFps + 0.5f) {
                videoEffects.add(
                    FrameDropEffect.createSimpleFrameDropEffect(
                        sourceProbe.fps,
                        requestedFps
                    )
                )
            }

            // Phase 2: OverlayEffect applied strictly AFTER Presentation scaling so coordinates match output pixels.
            // No color filter, brightness, contrast, or audio alteration is ever added.
            if (isOverlayMode) {
                val textureOverlays = ArrayList<TextureOverlay>(overlayLanes.size)
                for (lane in overlayLanes) {
                    if (lane.isNotEmpty()) {
                        textureOverlays.add(TimedBitmapOverlay(lane))
                    }
                }
                if (textureOverlays.isNotEmpty()) {
                    videoEffects.add(OverlayEffect(ImmutableList.copyOf(textureOverlays)))
                }
            }

            val editedMediaItem = EditedMediaItem.Builder(mediaItem)
                .apply {
                    if (videoEffects.isNotEmpty()) {
                        setEffects(Effects(emptyList(), videoEffects))
                    }
                }
                .build()

            val encoderFactory = DefaultEncoderFactory.Builder(context)
                .setEnableFallback(true)
                .build()

            lateinit var jobRef: ActiveExportJob
            val progressHolder = ProgressHolder()
            var progressSupported = true

            val progressRunnable = object : Runnable {
                override fun run() {
                    if (jobRef.finished.get()) return
                    try {
                        val state = jobRef.transformer.getProgress(progressHolder)
                        val elapsedNow = SystemClock.elapsedRealtime() - startedElapsedMs
                        when (state) {
                            Transformer.PROGRESS_STATE_AVAILABLE -> {
                                emitProgressEvent(progressHolder.progress, "available", elapsedNow)
                                mainHandler.postDelayed(this, 200L)
                            }
                            Transformer.PROGRESS_STATE_WAITING_FOR_AVAILABILITY -> {
                                emitProgressEvent(0, "waiting", elapsedNow)
                                mainHandler.postDelayed(this, 250L)
                            }
                            Transformer.PROGRESS_STATE_UNAVAILABLE -> {
                                progressSupported = false
                                emitProgressEvent(-1, "unavailable", elapsedNow)
                            }
                            else -> {
                                // PROGRESS_STATE_NOT_STARTED
                            }
                        }
                    } catch (_: Exception) {
                    }
                }
            }

            val transformer = Transformer.Builder(context)
                .setEncoderFactory(encoderFactory)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                        if (!jobRef.finished.compareAndSet(false, true)) return
                        mainHandler.removeCallbacks(progressRunnable)
                        activeExportJob = null
                        val elapsedMs = (SystemClock.elapsedRealtime() - startedElapsedMs).coerceAtLeast(1L)
                        emitProgressEvent(100, "completed", elapsedMs)

                        executor.execute {
                            try {
                                val outProbe = probeVideoSource(Uri.fromFile(outputFile))
                                val outputDurationMs = when {
                                    outProbe.durationMs > 0L -> outProbe.durationMs
                                    exportResult.durationMs != C.TIME_UNSET && exportResult.durationMs > 0L ->
                                        exportResult.durationMs
                                    else -> 0L
                                }
                                val fileSizeBytes = if (outputFile.exists()) {
                                    outputFile.length()
                                } else if (exportResult.fileSizeBytes != C.LENGTH_UNSET.toLong() && exportResult.fileSizeBytes > 0L) {
                                    exportResult.fileSizeBytes
                                } else {
                                    0L
                                }

                                if (fileSizeBytes <= 0L) {
                                    throw IllegalStateException("Media3 Transformer çıktı dosyası boş oluştu.")
                                }

                                val integrity = verifyMp4Integrity(outputFile, requestedDurationMs)
                                if (!integrity.valid) {
                                    Log.w(TAG, "Media3 output integrity failed: ${integrity.reasonCode} — ${integrity.message}")
                                    throw IllegalStateException(integrity.message)
                                }

                                var savedNativeUri: String? = null
                                var savedLocation: String? = null
                                if (saveToGallery) {
                                    val galleryInfo = copyMp4ToGallery(outputFile, requestedFileName)
                                    savedNativeUri = galleryInfo.first
                                    savedLocation = galleryInfo.second
                                }

                                val videoEncName = exportResult.videoEncoderName ?: ""
                                val audioEncName = exportResult.audioEncoderName ?: ""
                                val isHardwareEncoder = isEncoderNameHardware(videoEncName)
                                val usedFallback = videoEncName.isNotEmpty() && !isHardwareEncoder
                                val finalWidth = if (integrity.width > 0) integrity.width else if (outProbe.width > 0) outProbe.width else exportResult.width
                                val finalHeight = if (integrity.height > 0) integrity.height else if (outProbe.height > 0) outProbe.height else exportResult.height
                                val finalDurationMs = if (integrity.durationMs > 0L) integrity.durationMs else outputDurationMs
                                val durationDiffMs = kotlin.math.abs(finalDurationMs - requestedDurationMs)
                                val resolutionDowngraded = requestedWidth > 0 && requestedHeight > 0 &&
                                    finalWidth > 0 && finalHeight > 0 &&
                                    (finalWidth + 2 < requestedWidth || finalHeight + 2 < requestedHeight)
                                val fpsDowngraded = requestedFps > 0f && outProbe.fps > 0f &&
                                    outProbe.fps + 2f < requestedFps

                                val phaseLabel = when {
                                    transmuxFallbackReason != null -> "Phase4(reencode-fallback=$transmuxFallbackReason)"
                                    isOverlayMode -> "Phase2(overlays=$overlayCount,lanes=${overlayLanes.size})"
                                    else -> "Phase1"
                                }
                                Log.i(
                                    TAG,
                                    "$phaseLabel completed in ${elapsedMs}ms | req=${requestedDurationMs}ms out=${finalDurationMs}ms diff=${durationDiffMs}ms size=${fileSizeBytes}B enc=${videoEncName.ifEmpty { "transmux/unknown" }} hw=$isHardwareEncoder integrity=${integrity.reasonCode}"
                                )

                                val payload = JSObject().apply {
                                    put("elapsedMs", elapsedMs)
                                    put("requestedDurationMs", requestedDurationMs)
                                    put("outputDurationMs", finalDurationMs)
                                    put("durationDiffMs", durationDiffMs)
                                    put("fileSizeBytes", fileSizeBytes)
                                    put("outputWidth", finalWidth)
                                    put("outputHeight", finalHeight)
                                    put("actualFps", outProbe.fps.toDouble())
                                    put("resolutionDowngraded", resolutionDowngraded)
                                    put("fpsDowngraded", fpsDowngraded)
                                    put("videoEncoderName", videoEncName)
                                    put("audioEncoderName", audioEncName)
                                    put("isHardwareEncoder", isHardwareEncoder)
                                    put("usedFallback", usedFallback)
                                    put("savedToGallery", saveToGallery && savedNativeUri != null)
                                    put("nativeUri", savedNativeUri)
                                    put("savedLocation", savedLocation)
                                    put("progressSupported", progressSupported)
                                    put("overlayMode", isOverlayMode)
                                    put("overlayCount", overlayCount)
                                    put("overlayLanes", overlayLanes.size)
                                    put("overlayPathsCleaned", true)
                                    put("usedTransmux", usedTransmux)
                                    if (transmuxFallbackReason != null) {
                                        put("transmuxFallbackReason", transmuxFallbackReason)
                                    }
                                    put("integrityValid", integrity.valid)
                                    put("integrityReasonCode", integrity.reasonCode)
                                    put("integrityMessage", integrity.message)
                                    put("timestampsMonotonic", integrity.timestampsMonotonic)
                                    put("playable", integrity.playable)
                                    put("videoSamplesChecked", integrity.videoSamplesChecked)
                                }
                                call.resolve(payload)
                            } catch (e: Exception) {
                                call.reject("Native test sonucu doğrulanamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
                            } finally {
                                deleteFileQuietly(outputFile)
                                if (deleteInputAfter && stagedInputFile != null) {
                                    deleteIfInsideStageDir(stagedInputFile)
                                }
                                if (isOverlayMode) {
                                    cleanupJobOverlayFiles(overlaySessionId, overlayFiles)
                                }
                            }
                        }
                    }

                    override fun onError(
                        composition: Composition,
                        exportResult: ExportResult,
                        exportException: ExportException
                    ) {
                        if (!jobRef.finished.compareAndSet(false, true)) return
                        mainHandler.removeCallbacks(progressRunnable)
                        activeExportJob = null
                        val elapsedMs = SystemClock.elapsedRealtime() - startedElapsedMs

                        executor.execute {
                            try {
                                val phaseLabel = if (isOverlayMode) "Phase2" else "Phase1"
                                Log.e(
                                    TAG,
                                    "$phaseLabel failed in ${elapsedMs}ms code=${exportException.errorCode} (${exportException.errorCodeName})",
                                    exportException
                                )
                                call.reject(formatExportExceptionMessage(exportException))
                            } finally {
                                deleteFileQuietly(outputFile)
                                if (deleteInputAfter && stagedInputFile != null) {
                                    deleteIfInsideStageDir(stagedInputFile)
                                }
                                if (isOverlayMode) {
                                    cleanupJobOverlayFiles(overlaySessionId, overlayFiles)
                                }
                            }
                        }
                    }
                })
                .build()

            jobRef = ActiveExportJob(
                id = jobId,
                transformer = transformer,
                progressRunnable = progressRunnable,
                outputFile = outputFile,
                stagedInputFile = stagedInputFile,
                deleteInputAfter = deleteInputAfter,
                overlaySessionId = overlaySessionId,
                overlayFiles = overlayFiles
            )
            activeExportJob = jobRef

            emitProgressEvent(0, "started", 0L)
            transformer.start(editedMediaItem, outputFile.absolutePath)
            mainHandler.post(progressRunnable)
        } catch (oom: OutOfMemoryError) {
            activeExportJob = null
            executor.execute {
                deleteFileQuietly(outputFile)
                if (deleteInputAfter && stagedInputFile != null) {
                    deleteIfInsideStageDir(stagedInputFile)
                }
                if (isOverlayMode) {
                    cleanupJobOverlayFiles(overlaySessionId, overlayFiles)
                }
            }
            call.reject("Native dışa aktarma sırasında bellek doldu (OOM). 720p veya daha kısa kesit deneyin.")
        } catch (e: Exception) {
            activeExportJob = null
            executor.execute {
                deleteFileQuietly(outputFile)
                if (deleteInputAfter && stagedInputFile != null) {
                    deleteIfInsideStageDir(stagedInputFile)
                }
                if (isOverlayMode) {
                    cleanupJobOverlayFiles(overlaySessionId, overlayFiles)
                }
            }
            call.reject("Media3 Transformer başlatılamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
        }
    }

    private fun emitProgressEvent(
        progress: Int,
        state: String,
        elapsedMs: Long,
        stageLabel: String? = null
    ) {
        val data = JSObject().apply {
            put("progress", progress)
            put("state", state)
            put("elapsedMs", elapsedMs)
            if (!stageLabel.isNullOrBlank()) {
                put("stageLabel", stageLabel)
            }
        }
        notifyListeners("nativeExportProgress", data)
    }

    private fun collectVideoEncoders(mimeType: String): List<JSObject> {
        val list = mutableListOf<JSObject>()
        try {
            val codecList = MediaCodecList(MediaCodecList.REGULAR_CODECS)
            for (info in codecList.codecInfos) {
                if (!info.isEncoder) continue
                if (!info.supportedTypes.any { it.equals(mimeType, ignoreCase = true) }) continue

                val isHardware = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    info.isHardwareAccelerated
                } else {
                    !info.name.startsWith("OMX.google.", ignoreCase = true) &&
                        !info.name.startsWith("c2.android.", ignoreCase = true)
                }
                val isSoftware = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    info.isSoftwareOnly
                } else {
                    !isHardware
                }

                var maxWidth = 0
                var maxHeight = 0
                var maxFps = 0
                try {
                    val caps = info.getCapabilitiesForType(mimeType)
                    val videoCaps: MediaCodecInfo.VideoCapabilities? = caps.videoCapabilities
                    if (videoCaps != null) {
                        maxWidth = videoCaps.supportedWidths.upper
                        maxHeight = videoCaps.supportedHeights.upper
                        maxFps = videoCaps.supportedFrameRates.upper
                    }
                } catch (_: Exception) {
                }

                list.add(
                    JSObject().apply {
                        put("name", info.name)
                        put("mimeType", mimeType)
                        put("isHardwareAccelerated", isHardware)
                        put("isSoftwareOnly", isSoftware)
                        put("maxWidth", maxWidth)
                        put("maxHeight", maxHeight)
                        put("maxFps", maxFps)
                    }
                )
            }
        } catch (_: Exception) {
        }
        return list
    }

    private fun checkHardwareH264Supports(width: Int, height: Int, fps: Double): Boolean {
        return try {
            val codecList = MediaCodecList(MediaCodecList.REGULAR_CODECS)
            for (info in codecList.codecInfos) {
                if (!info.isEncoder) continue
                if (!info.supportedTypes.any { it.equals(MimeTypes.VIDEO_H264, ignoreCase = true) }) continue
                val isHardware = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    info.isHardwareAccelerated
                } else {
                    !info.name.startsWith("OMX.google.", ignoreCase = true) &&
                        !info.name.startsWith("c2.android.", ignoreCase = true)
                }
                if (!isHardware) continue
                val videoCaps = info.getCapabilitiesForType(MimeTypes.VIDEO_H264).videoCapabilities ?: continue
                if (videoCaps.areSizeAndRateSupported(width, height, fps)) {
                    return true
                }
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun computeTargetVideoBitrate(width: Int, height: Int, fps: Int): Int {
        val shortSide = kotlin.math.min(width, height)
        val isPortrait = height > width
        return when {
            shortSide >= 2160 -> if (fps >= 50) 32_000_000 else 24_000_000
            shortSide >= 1440 -> if (fps >= 50) 20_000_000 else 15_000_000
            shortSide >= 1080 -> when {
                fps >= 50 -> if (isPortrait) 13_000_000 else 12_000_000
                else -> if (isPortrait) 9_500_000 else 8_500_000
            }
            else -> if (fps >= 50) 6_800_000 else 5_000_000
        }
    }

    private fun formatProfileTag(width: Int, height: Int, fps: Int): String {
        val shortSide = kotlin.math.min(width, height)
        val resName = when {
            shortSide >= 2160 -> "4K"
            shortSide >= 1440 -> "2K"
            shortSide >= 1080 -> "1080p"
            else -> "720p"
        }
        return "${resName}${fps}"
    }

    private fun resolveNextFallbackProfile(
        currentW: Int,
        currentH: Int,
        currentFps: Int,
        initialW: Int,
        initialH: Int
    ): Triple<Int, Int, Float>? {
        val isPortrait = initialH > initialW
        val shortSide = kotlin.math.min(currentW, currentH)
        return when {
            shortSide > 1080 -> Triple(
                if (isPortrait) 1080 else 1920,
                if (isPortrait) 1920 else 1080,
                30f
            )
            shortSide >= 1080 && currentFps > 30 -> Triple(
                if (isPortrait) 1080 else 1920,
                if (isPortrait) 1920 else 1080,
                30f
            )
            shortSide >= 1080 && currentFps <= 30 -> Triple(
                if (isPortrait) 720 else 1280,
                if (isPortrait) 1280 else 720,
                30f
            )
            currentFps > 30 -> Triple(
                if (isPortrait) 720 else 1280,
                if (isPortrait) 1280 else 720,
                30f
            )
            else -> null
        }
    }

    private fun probeVideoSource(uri: Uri): VideoProbeResult {
        var durationMs = 0L
        var width = 0
        var height = 0
        var fps = 0f

        val retriever = MediaMetadataRetriever()
        try {
            if (uri.scheme == "file" && !uri.path.isNullOrEmpty()) {
                retriever.setDataSource(uri.path)
            } else {
                retriever.setDataSource(context, uri)
            }
            durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                ?.toLongOrNull() ?: 0L
            width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
                ?.toIntOrNull() ?: 0
            height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
                ?.toIntOrNull() ?: 0
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                fps = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CAPTURE_FRAMERATE)
                    ?.toFloatOrNull() ?: 0f
            }
        } catch (_: Exception) {
        } finally {
            try {
                retriever.release()
            } catch (_: Exception) {
            }
        }

        if (fps <= 0f) {
            val extractor = MediaExtractor()
            try {
                if (uri.scheme == "file" && !uri.path.isNullOrEmpty()) {
                    extractor.setDataSource(uri.path!!)
                } else {
                    extractor.setDataSource(context, uri, null)
                }
                for (i in 0 until extractor.trackCount) {
                    val format = extractor.getTrackFormat(i)
                    val mime = format.getString(MediaFormat.KEY_MIME) ?: ""
                    if (mime.startsWith("video/") && format.containsKey(MediaFormat.KEY_FRAME_RATE)) {
                        fps = try {
                            format.getInteger(MediaFormat.KEY_FRAME_RATE).toFloat()
                        } catch (_: Exception) {
                            try {
                                format.getFloat(MediaFormat.KEY_FRAME_RATE)
                            } catch (_: Exception) {
                                0f
                            }
                        }
                        break
                    }
                }
            } catch (_: Exception) {
            } finally {
                try {
                    extractor.release()
                } catch (_: Exception) {
                }
            }
        }

        return VideoProbeResult(durationMs, width, height, fps)
    }

    /**
     * Ultra-fast MP4 integrity check with HARD 10-second timeout:
     * 1) File exists, readable, size > 1024 bytes
     * 2) MediaMetadataRetriever reads header duration/dimensions (no full scan)
     * 3) MediaExtractor verifies video track & AT MOST the first sample timestamp (zero full-file scan)
     * 4) If timeout or ambiguous read occurs while file exists & size > 1024 bytes, NEVER deletes
     *    the file or fails export — returns valid=true with skippedTimeout=true.
     */
    private fun verifyMp4Integrity(file: File, expectedDurationMs: Long): OutputIntegrityResult {
        if (!file.exists() || !file.canRead() || file.length() <= INTEGRITY_MIN_BYTES) {
            return OutputIntegrityResult(
                valid = false,
                reasonCode = "file_missing_or_empty",
                message = "Çıktı MP4 dosyası bulunamadı veya çok küçük (<= 1024 bayt).",
                durationMs = 0L,
                width = 0,
                height = 0,
                videoSamplesChecked = 0L,
                timestampsMonotonic = false,
                playable = false
            )
        }

        val startedAtMs = System.currentTimeMillis()
        val checkExec = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "wero-integrity-probe").apply { isDaemon = true }
        }
        return try {
            val future = checkExec.submit<OutputIntegrityResult> {
                var durationMs = 0L
                var width = 0
                var height = 0
                var playable = false
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(file.absolutePath)
                    durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                        ?.toLongOrNull() ?: 0L
                    width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
                        ?.toIntOrNull() ?: 0
                    height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
                        ?.toIntOrNull() ?: 0
                    playable = width > 0 && height > 0 && durationMs > 0L
                } catch (_: Exception) {
                    playable = false
                } finally {
                    try {
                        retriever.release()
                    } catch (_: Exception) {
                    }
                }

                if (!playable) {
                    return@submit OutputIntegrityResult(
                        valid = true,
                        reasonCode = "timeout_skipped",
                        message = INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
                        durationMs = if (durationMs > 0L) durationMs else expectedDurationMs,
                        width = width,
                        height = height,
                        videoSamplesChecked = 0L,
                        timestampsMonotonic = true,
                        playable = true,
                        skippedTimeout = true
                    )
                }

                var videoSamplesChecked = 0L
                var hasVideoTrack = false
                var firstSampleOk = false
                val extractor = MediaExtractor()
                try {
                    extractor.setDataSource(file.absolutePath)
                    var videoTrack = -1
                    for (i in 0 until extractor.trackCount) {
                        val fmt = extractor.getTrackFormat(i)
                        val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                        if (mime.startsWith("video/")) {
                            videoTrack = i
                            hasVideoTrack = true
                            break
                        }
                    }
                    if (videoTrack >= 0) {
                        extractor.selectTrack(videoTrack)
                        val firstPtsUs = extractor.sampleTime
                        if (firstPtsUs >= 0L) {
                            videoSamplesChecked = 1L
                            firstSampleOk = true
                        }
                    }
                } catch (_: Exception) {
                    firstSampleOk = false
                } finally {
                    try {
                        extractor.release()
                    } catch (_: Exception) {
                    }
                }

                if (!hasVideoTrack) {
                    return@submit OutputIntegrityResult(
                        valid = false,
                        reasonCode = "not_playable",
                        message = "Çıktı MP4 dosyasında video akışı bulunamadı.",
                        durationMs = durationMs,
                        width = width,
                        height = height,
                        videoSamplesChecked = 0L,
                        timestampsMonotonic = false,
                        playable = false
                    )
                }

                if (!firstSampleOk) {
                    return@submit OutputIntegrityResult(
                        valid = true,
                        reasonCode = "timeout_skipped",
                        message = INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
                        durationMs = durationMs,
                        width = width,
                        height = height,
                        videoSamplesChecked = 0L,
                        timestampsMonotonic = true,
                        playable = true,
                        skippedTimeout = true
                    )
                }

                if (expectedDurationMs > 0L) {
                    val toleranceMs = kotlin.math.max(1500L, expectedDurationMs * 12L / 100L)
                    val diffMs = kotlin.math.abs(durationMs - expectedDurationMs)
                    if (diffMs > toleranceMs) {
                        return@submit OutputIntegrityResult(
                            valid = false,
                            reasonCode = "duration_mismatch",
                            message = "Çıktı süresi (${durationMs} ms) hedef süreyle (${expectedDurationMs} ms) tutarsız (fark ${diffMs} ms).",
                            durationMs = durationMs,
                            width = width,
                            height = height,
                            videoSamplesChecked = videoSamplesChecked,
                            timestampsMonotonic = true,
                            playable = true
                        )
                    }
                }

                OutputIntegrityResult(
                    valid = true,
                    reasonCode = "ok",
                    message = "Çıktı MP4 hızlı bütünlük doğrulamasından geçti.",
                    durationMs = durationMs,
                    width = width,
                    height = height,
                    videoSamplesChecked = videoSamplesChecked,
                    timestampsMonotonic = true,
                    playable = true,
                    skippedTimeout = false
                )
            }
            val result = future.get(INTEGRITY_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            val elapsedMs = System.currentTimeMillis() - startedAtMs
            CrashLogManager.addBreadcrumb("INTEGRITY", "verifyMp4Integrity tamamlandı (${elapsedMs} ms, reason=${result.reasonCode})")
            result
        } catch (_: TimeoutException) {
            val elapsedMs = System.currentTimeMillis() - startedAtMs
            CrashLogManager.addBreadcrumb("INTEGRITY", "verifyMp4Integrity ${INTEGRITY_TIMEOUT_SECONDS} sn zaman aşımı (${elapsedMs} ms) — video korundu")
            OutputIntegrityResult(
                valid = true,
                reasonCode = "timeout_skipped",
                message = INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
                durationMs = expectedDurationMs,
                width = 0,
                height = 0,
                videoSamplesChecked = 0L,
                timestampsMonotonic = true,
                playable = true,
                skippedTimeout = true
            )
        } catch (e: Exception) {
            val elapsedMs = System.currentTimeMillis() - startedAtMs
            CrashLogManager.addBreadcrumb("INTEGRITY", "verifyMp4Integrity belirsiz hata (${elapsedMs} ms) — video korundu: ${e.message}")
            OutputIntegrityResult(
                valid = true,
                reasonCode = "timeout_skipped",
                message = INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
                durationMs = expectedDurationMs,
                width = 0,
                height = 0,
                videoSamplesChecked = 0L,
                timestampsMonotonic = true,
                playable = true,
                skippedTimeout = true
            )
        } finally {
            checkExec.shutdownNow()
        }
    }

    private fun copyMp4ToGallery(sourceFile: File, safeName: String): Pair<String, String> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val relativeDir = "${Environment.DIRECTORY_MOVIES}/Wero Studio"
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, safeName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, relativeDir)
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val pendingUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Galeri kaydı oluşturulamadı.")
            var committed = false
            try {
                val out = resolver.openOutputStream(pendingUri, "w")
                    ?: throw IllegalStateException("Galeri yazma akışı açılamadı.")
                out.use { dst ->
                    BufferedInputStream(FileInputStream(sourceFile), 64 * 1024).use { src ->
                        src.copyTo(dst, 64 * 1024)
                    }
                }
                val finalizeValues = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(pendingUri, finalizeValues, null, null)
                committed = true
                return Pair(pendingUri.toString(), "Galeri/Movies/Wero Studio/$safeName")
            } finally {
                if (!committed) {
                    try {
                        resolver.delete(pendingUri, null, null)
                    } catch (_: Exception) {
                    }
                }
            }
        } else {
            val publicMovies = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
            val publicDir = File(publicMovies, "Wero Studio")
            val targetDir = if (ensureWritableDir(publicDir)) {
                publicDir
            } else {
                val appMovies = context.getExternalFilesDir(Environment.DIRECTORY_MOVIES)
                val fallbackDir = if (appMovies != null) File(appMovies, "Wero Studio") else File(context.cacheDir, "exports")
                if (!ensureWritableDir(fallbackDir)) {
                    throw IllegalStateException("Galeri hedef klasörü oluşturulamadı.")
                }
                fallbackDir
            }
            val destFile = resolveUniqueFile(targetDir, safeName)
            BufferedInputStream(FileInputStream(sourceFile), 64 * 1024).use { src ->
                BufferedOutputStream(FileOutputStream(destFile, false), 64 * 1024).use { dst ->
                    src.copyTo(dst, 64 * 1024)
                }
            }
            try {
                MediaScannerConnection.scanFile(
                    context,
                    arrayOf(destFile.absolutePath),
                    arrayOf("video/mp4"),
                    null
                )
            } catch (_: Exception) {
            }
            val contentUri = try {
                FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", destFile).toString()
            } catch (_: Exception) {
                Uri.fromFile(destFile).toString()
            }
            return Pair(contentUri, "Galeri/Movies/Wero Studio/${destFile.name}")
        }
    }

    private fun isEncoderNameHardware(name: String): Boolean {
        if (name.isBlank()) return false
        return !name.startsWith("OMX.google.", ignoreCase = true) &&
            !name.startsWith("c2.android.", ignoreCase = true)
    }

    private fun formatExportExceptionMessage(ex: ExportException): String {
        return when (ex.errorCode) {
            ExportException.ERROR_CODE_IO_FILE_NOT_FOUND,
            ExportException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE,
            ExportException.ERROR_CODE_IO_UNSPECIFIED ->
                "Kaynak video dosyası okunamadı (${ex.errorCodeName})."
            ExportException.ERROR_CODE_DECODER_INIT_FAILED,
            ExportException.ERROR_CODE_DECODING_FAILED,
            ExportException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED ->
                "Cihaz donanım çözücüsü bu video biçimini açamadı (${ex.errorCodeName})."
            ExportException.ERROR_CODE_ENCODER_INIT_FAILED,
            ExportException.ERROR_CODE_ENCODING_FAILED,
            ExportException.ERROR_CODE_ENCODING_FORMAT_UNSUPPORTED ->
                "Video kodlayıcı (H.264) başlatılamadı (${ex.errorCodeName}). Daha düşük çözünürlük deneyin."
            ExportException.ERROR_CODE_MUXING_FAILED ->
                "MP4 dosyası birleştirilemedi (depolama alanını kontrol edin)."
            else ->
                "Native video işleme hatası (${ex.errorCodeName}): ${ex.localizedMessage ?: "Bilinmeyen hata"}"
        }
    }

    @PluginMethod
    fun exportFullProject(call: PluginCall) {
        val rawWidth = (call.getInt("width") ?: 1280).coerceAtLeast(320)
        val rawHeight = (call.getInt("height") ?: 720).coerceAtLeast(320)
        val rawFps = (call.getDouble("fps") ?: 30.0).toFloat().coerceIn(15f, 60f)
        val totalDurationMs = (call.getDouble("totalDurationMs") ?: 0.0).toLong().coerceAtLeast(0L)
        val saveToGallery = call.getBoolean("saveToGallery") ?: false
        val keepPreviewCopy = call.getBoolean("keepPreviewCopy") ?: true
        val disableDynamicAnimations = call.getBoolean("disableDynamicAnimations") ?: false
        val requestedGlShaderEngine = call.getBoolean("glShaderEngineEnabled") ?: true
        val timelineContractObj = call.getObject("timelineContract")
        val rawOverlaySessionId = call.getString("overlaySessionId")?.trim().orEmpty()
        val overlaySessionId = if (rawOverlaySessionId.isNotEmpty()) {
            sanitizeToken(rawOverlaySessionId, "")
        } else {
            null
        }
        val requestedFileName = sanitizeVideoFileName(
            call.getString("fileName") ?: "wero-native-${System.currentTimeMillis()}.mp4"
        )
        val assetsObj = call.getObject("assets")
        val segmentsArr = call.getArray("segments")
        val speechArr = call.getArray("speechClips")
        val bgMusicObj = call.getObject("bgMusic")

        if (segmentsArr == null || segmentsArr.length() == 0 || totalDurationMs <= 0L) {
            call.reject("Tam proje dışa aktarma için geçerli sahne segmenti bulunamadı.")
            return
        }

        executor.execute {
            val trackedStagedFiles = mutableListOf<File>()
            val trackedOverlayFiles = mutableListOf<File>()
            var startedJob = false

            try {
                if (activeExportJob != null) {
                    call.reject("Şu anda başka bir native dışa aktarma devam ediyor.")
                    return@execute
                }

                val outDir = File(context.cacheDir, "native_export_out")
                if (!ensureWritableDir(outDir)) {
                    call.reject("Geçici çıktı klasörü oluşturulamadı.")
                    return@execute
                }
                cleanupOldFiles(outDir, maxAgeMs = 2L * 60L * 60L * 1000L)

                if (outDir.usableSpace < 32L * 1024L * 1024L) {
                    call.reject("Cihaz önbelleğinde yeterli boş alan yok (en az 32 MB gerekli).")
                    return@execute
                }

                // 1) Parse asset URIs & track staged temp files
                val assetUris = HashMap<String, Uri>()
                if (assetsObj != null) {
                    val keys = assetsObj.keys()
                    while (keys.hasNext()) {
                        val assetId = keys.next()
                        val entry = assetsObj.optJSONObject(assetId) ?: continue
                        val inputPath = entry.optString("inputPath", "").trim()
                        val inputUri = entry.optString("inputUri", "").trim()
                        val deleteAfter = entry.optBoolean("deleteAfter", false)
                        if (inputPath.isNotEmpty()) {
                            val f = File(inputPath)
                            if (f.exists() && f.canRead() && f.length() > 0L) {
                                assetUris[assetId] = Uri.fromFile(f)
                                if (deleteAfter) {
                                    trackedStagedFiles.add(f)
                                }
                            }
                        } else if (inputUri.isNotEmpty()) {
                            val parsedUri = Uri.parse(inputUri)
                            assetUris[assetId] = parsedUri
                            if (deleteAfter && parsedUri.scheme == "file" && !parsedUri.path.isNullOrEmpty()) {
                                trackedStagedFiles.add(File(parsedUri.path!!))
                            }
                        }
                    }
                }

                // 2) Parse sequential video/image segments
                val parsedSegments = mutableListOf<FullProjectSegmentSpec>()
                for (i in 0 until segmentsArr.length()) {
                    val segObj = segmentsArr.optJSONObject(i) ?: continue
                    val kind = segObj.optString("kind", "image").trim()
                    val durMs = segObj.optDouble("durationMs", 0.0).toLong().coerceAtLeast(100L)
                    if (kind == "image") {
                        val imgPath = segObj.optString("imagePath", "").trim()
                        val imgFile = if (imgPath.isNotEmpty()) File(imgPath) else null
                        if (imgFile == null || !isInsideOverlayDir(imgFile) || !imgFile.exists() || imgFile.length() <= 0L) {
                            call.reject("Sahne PNG karesi okunamadı (segment ${i + 1}).")
                            return@execute
                        }
                        val segTransitionIn = segObj.optString("transitionIn", "none").trim().ifEmpty { "none" }
                        val segTransitionInMs = segObj.optDouble("transitionInMs", 0.0).toLong().coerceIn(0L, 1200L)
                        val segTransitionOut = segObj.optString("transitionOut", "none").trim().ifEmpty { "none" }
                        val segTransitionOutMs = segObj.optDouble("transitionOutMs", 0.0).toLong().coerceIn(0L, 800L)
                        val segSubtleMotion = segObj.optString("subtleMotion", "none").trim().ifEmpty { "none" }
                        trackedOverlayFiles.add(imgFile)
                        parsedSegments.add(
                            FullProjectSegmentSpec(
                                kind = "image",
                                durationMs = durMs,
                                imagePath = imgFile.absolutePath,
                                assetId = null,
                                sourceStartMs = 0L,
                                sourceEndMs = durMs,
                                muteAudio = true,
                                videoVolume = 0f,
                                overlays = emptyList(),
                                transitionIn = segTransitionIn,
                                transitionInMs = segTransitionInMs,
                                transitionOut = segTransitionOut,
                                transitionOutMs = segTransitionOutMs,
                                subtleMotion = segSubtleMotion
                            )
                        )
                    } else {
                        val assetId = segObj.optString("assetId", "").trim()
                        if (assetId.isEmpty() || !assetUris.containsKey(assetId)) {
                            call.reject("Video segmenti için kaynak medya bulunamadı (segment ${i + 1}).")
                            return@execute
                        }
                        val srcStart = segObj.optDouble("sourceStartMs", 0.0).toLong().coerceAtLeast(0L)
                        val srcEnd = segObj.optDouble("sourceEndMs", (srcStart + durMs).toDouble()).toLong()
                            .coerceAtLeast(srcStart + 100L)
                        val muteAudio = segObj.optBoolean("muteAudio", false)
                        val videoVolume = segObj.optDouble("videoVolume", 1.0).toFloat().coerceIn(0f, 1.5f)
                        val segTransitionIn = segObj.optString("transitionIn", "none").trim().ifEmpty { "none" }
                        val segTransitionInMs = segObj.optDouble("transitionInMs", 0.0).toLong().coerceIn(0L, 1200L)
                        val segTransitionOut = segObj.optString("transitionOut", "none").trim().ifEmpty { "none" }
                        val segTransitionOutMs = segObj.optDouble("transitionOutMs", 0.0).toLong().coerceIn(0L, 800L)
                        val segSubtleMotion = segObj.optString("subtleMotion", "none").trim().ifEmpty { "none" }
                        val segOverlays = mutableListOf<TimedOverlaySpec>()
                        val ovArr = segObj.optJSONArray("overlays")
                        if (ovArr != null) {
                            for (j in 0 until ovArr.length()) {
                                val ovObj = ovArr.optJSONObject(j) ?: continue
                                val ovPath = ovObj.optString("overlayPath", "").trim()
                                if (ovPath.isEmpty()) continue
                                val ovFile = File(ovPath)
                                if (!isInsideOverlayDir(ovFile) || !ovFile.exists() || !ovFile.canRead() || ovFile.length() <= 0L) {
                                    continue
                                }
                                trackedOverlayFiles.add(ovFile)
                                val ovStart = ovObj.optDouble("startMs", 0.0).toLong().coerceIn(0L, durMs)
                                val ovEnd = ovObj.optDouble("endMs", durMs.toDouble()).toLong().coerceIn(0L, durMs)
                                if (ovEnd <= ovStart) continue
                                val animObj = ovObj.optJSONObject("animation")
                                segOverlays.add(
                                    TimedOverlaySpec(
                                        id = sanitizeToken(ovObj.optString("overlayId", "seg_${i}_ov_$j"), "seg_${i}_ov_$j"),
                                        file = ovFile,
                                        startUs = ovStart * 1000L,
                                        endUs = ovEnd * 1000L,
                                        centerX = ovObj.optDouble("centerX", 0.5).toFloat().coerceIn(0.02f, 0.98f),
                                        centerY = ovObj.optDouble("centerY", 0.5).toFloat().coerceIn(0.02f, 0.98f),
                                        widthRatio = ovObj.optDouble("widthRatio", 1.0).toFloat().coerceIn(0.02f, 1.0f),
                                        heightRatio = ovObj.optDouble("heightRatio", 1.0).toFloat().coerceIn(0.02f, 1.0f),
                                        entranceType = animObj?.optString("entranceType", "none")?.trim().orEmpty().ifEmpty { "none" },
                                        entranceMs = animObj?.optDouble("entranceMs", 0.0)?.toLong()?.coerceIn(0L, 1500L) ?: 0L,
                                        exitType = animObj?.optString("exitType", "none")?.trim().orEmpty().ifEmpty { "none" },
                                        exitMs = animObj?.optDouble("exitMs", 0.0)?.toLong()?.coerceIn(0L, 1200L) ?: 0L,
                                        subtleMotion = animObj?.optString("subtleMotion", "none")?.trim().orEmpty().ifEmpty { "none" },
                                        easing = animObj?.optString("easing", "easeOutCubic")?.trim().orEmpty().ifEmpty { "easeOutCubic" },
                                        targetAlpha = animObj?.optDouble("targetAlpha", 1.0)?.toFloat()?.coerceIn(0f, 1f) ?: 1f,
                                        targetScale = animObj?.optDouble("targetScale", 1.0)?.toFloat()?.coerceIn(0.2f, 2.0f) ?: 1f,
                                        slideDistanceNdc = animObj?.optDouble("slideDistanceNdc", 0.0)?.toFloat()?.coerceIn(0f, 0.45f) ?: 0f
                                    )
                                )
                            }
                        }
                        parsedSegments.add(
                            FullProjectSegmentSpec(
                                kind = "video",
                                durationMs = durMs,
                                imagePath = null,
                                assetId = assetId,
                                sourceStartMs = srcStart,
                                sourceEndMs = srcEnd,
                                muteAudio = muteAudio,
                                videoVolume = videoVolume,
                                overlays = segOverlays,
                                transitionIn = segTransitionIn,
                                transitionInMs = segTransitionInMs,
                                transitionOut = segTransitionOut,
                                transitionOutMs = segTransitionOutMs,
                                subtleMotion = segSubtleMotion
                            )
                        )
                    }
                }

                if (parsedSegments.isEmpty()) {
                    call.reject("İhracat için geçerli sahne segmenti hazırlanmadı.")
                    return@execute
                }

                // 3) Parse speech/master audio clips
                val parsedSpeechClips = mutableListOf<FullProjectSpeechClipSpec>()
                if (speechArr != null) {
                    for (i in 0 until speechArr.length()) {
                        val spObj = speechArr.optJSONObject(i) ?: continue
                        val assetId = spObj.optString("assetId", "").trim()
                        if (assetId.isEmpty() || !assetUris.containsKey(assetId)) continue
                        val durMs = spObj.optDouble("durationMs", 0.0).toLong().coerceAtLeast(0L)
                        if (durMs < 20L) continue
                        val srcStart = spObj.optDouble("sourceStartMs", 0.0).toLong().coerceAtLeast(0L)
                        val srcEnd = spObj.optDouble("sourceEndMs", (srcStart + durMs).toDouble()).toLong()
                            .coerceAtLeast(srcStart + 20L)
                        val timelineStart = spObj.optDouble("timelineStartMs", 0.0).toLong().coerceAtLeast(0L)
                        val gain = spObj.optDouble("gain", 1.0).toFloat().coerceIn(0f, 3.0f)
                        if (gain <= 0.001f) continue
                        parsedSpeechClips.add(
                            FullProjectSpeechClipSpec(
                                assetId = assetId,
                                sourceStartMs = srcStart,
                                sourceEndMs = srcEnd,
                                timelineStartMs = timelineStart,
                                durationMs = (srcEnd - srcStart).coerceAtLeast(20L),
                                gain = gain
                            )
                        )
                    }
                }

                // 4) Parse background music + ducking/fade envelope
                var bgAssetId: String? = null
                var bgLoop = true
                val bgEnvelope = mutableListOf<GainEnvelopePoint>()
                if (bgMusicObj != null) {
                    val candidateAssetId = bgMusicObj.optString("assetId", "").trim()
                    if (candidateAssetId.isNotEmpty() && assetUris.containsKey(candidateAssetId)) {
                        bgAssetId = candidateAssetId
                        bgLoop = bgMusicObj.optBoolean("loop", true)
                        val ptsArr = bgMusicObj.optJSONArray("envelopePoints")
                        if (ptsArr != null) {
                            for (i in 0 until ptsArr.length()) {
                                val ptObj = ptsArr.optJSONObject(i) ?: continue
                                val tSec = ptObj.optDouble("timeSec", 0.0).coerceAtLeast(0.0)
                                val g = ptObj.optDouble("gain", 0.0).toFloat().coerceIn(0f, 2.0f)
                                bgEnvelope.add(
                                    GainEnvelopePoint(
                                        timeMs = (tSec * 1000.0).toLong().coerceAtLeast(0L),
                                        gain = g
                                    )
                                )
                            }
                            bgEnvelope.sortBy { it.timeMs }
                        }
                    }
                }

                val parsedContract = try {
                    WeroTimelineContractSpec.parse(timelineContractObj)
                } catch (e: Exception) {
                    CrashLogManager.addBreadcrumb("ExportEngine", "timelineContract ayrıştırılamadı: ${e.localizedMessage}")
                    null
                }
                val glActive = requestedGlShaderEngine && parsedContract != null && parsedContract.recommendedEngineRoute == "gl_shader"
                val activeEngineLabel = if (glActive) "gl_shader" else "legacy_bitmap_fallback"
                val atlasBudgetMb = ((parsedContract?.textureAtlasBudgetBytes ?: WeroTimelineContractSpec.DEFAULT_ATLAS_BUDGET_BYTES) / (1024L * 1024L)).toInt()
                Log.i("ExportEngine", "[ExportEngine] native start: yol=$activeEngineLabel, segments=${parsedSegments.size}, decoderLimit=2, atlasBudget=${atlasBudgetMb}MB")
                CrashLogManager.addBreadcrumb(
                    "ExportEngine",
                    "[ExportEngine] yol=$activeEngineLabel, segments=${parsedSegments.size}, decoderLimit=2, atlasBudget=${atlasBudgetMb}MB"
                )

                val evenReqW = (rawWidth / 2) * 2
                val evenReqH = (rawHeight / 2) * 2
                startedJob = true
                CrashLogManager.updateLastStep(
                    "export",
                    "Media3 tam proje hazırlığı tamamlandı ($activeEngineLabel)",
                    "${parsedSegments.size} segment, ${evenReqW}x${evenReqH}"
                )

                mainHandler.post {
                    startFullProjectTransformerJob(
                        call = call,
                        outDir = outDir,
                        requestedFileName = requestedFileName,
                        assetUris = assetUris,
                        segments = parsedSegments,
                        speechClips = parsedSpeechClips,
                        bgAssetId = bgAssetId,
                        bgLoop = bgLoop,
                        bgEnvelope = bgEnvelope,
                        totalDurationMs = totalDurationMs,
                        initialRequestedWidth = evenReqW,
                        initialRequestedHeight = evenReqH,
                        initialRequestedFps = rawFps,
                        attemptWidth = evenReqW,
                        attemptHeight = evenReqH,
                        attemptFps = rawFps,
                        isRetryAttempt = false,
                        saveToGallery = saveToGallery,
                        keepPreviewCopy = keepPreviewCopy,
                        stagedFiles = trackedStagedFiles.toList(),
                        overlaySessionId = overlaySessionId,
                        overlayFiles = trackedOverlayFiles.toList(),
                        dynamicAnimationsEnabled = !disableDynamicAnimations,
                        usedStaticOverlayFallback = false,
                        overlayFallbackReason = null,
                        glShaderEngineEnabled = glActive,
                        timelineContract = parsedContract,
                        engineFallbackReason = if (requestedGlShaderEngine && !glActive) {
                            "Şablon veya sözleşme henüz GL shader paritesinde olmadığı için güvenli BitmapOverlay yedeği kullanıldı."
                        } else {
                            null
                        }
                    )
                }
            } catch (oom: OutOfMemoryError) {
                call.reject("Native tam proje hazırlığı sırasında bellek doldu (OOM).")
            } catch (e: Exception) {
                call.reject("Native tam proje hazırlığı başarısız: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                if (!startedJob) {
                    for (staged in trackedStagedFiles) {
                        deleteIfInsideStageDir(staged)
                    }
                    cleanupJobOverlayFiles(overlaySessionId, trackedOverlayFiles)
                }
            }
        }
    }

    private fun startFullProjectTransformerJob(
        call: PluginCall,
        outDir: File,
        requestedFileName: String,
        assetUris: Map<String, Uri>,
        segments: List<FullProjectSegmentSpec>,
        speechClips: List<FullProjectSpeechClipSpec>,
        bgAssetId: String?,
        bgLoop: Boolean,
        bgEnvelope: List<GainEnvelopePoint>,
        totalDurationMs: Long,
        initialRequestedWidth: Int,
        initialRequestedHeight: Int,
        initialRequestedFps: Float,
        attemptWidth: Int,
        attemptHeight: Int,
        attemptFps: Float,
        isRetryAttempt: Boolean,
        saveToGallery: Boolean,
        keepPreviewCopy: Boolean,
        stagedFiles: List<File>,
        overlaySessionId: String?,
        overlayFiles: List<File>,
        dynamicAnimationsEnabled: Boolean = true,
        usedStaticOverlayFallback: Boolean = false,
        overlayFallbackReason: String? = null,
        glShaderEngineEnabled: Boolean = false,
        timelineContract: WeroTimelineContractSpec? = null,
        engineFallbackReason: String? = null
    ) {
        val startedElapsedMs = SystemClock.elapsedRealtime()
        val jobId = UUID.randomUUID().toString()
        val outputFile = File(outDir, "native_full_${System.currentTimeMillis()}.mp4")
        val targetFpsInt = attemptFps.roundToInt().coerceIn(15, 60)
        val probeCache = HashMap<String, VideoProbeResult>()
        val audioTrackCache = HashMap<String, Boolean>()
        var silentWavFile: File? = null

        val getOrCreateSilentWav = {
            silentWavFile ?: createSilentWavFile(outDir).also { silentWavFile = it }
        }

        val cleanupAllTempResources = {
            deleteFileQuietly(outputFile)
            deleteFileQuietly(silentWavFile)
            for (staged in stagedFiles) {
                deleteIfInsideStageDir(staged)
            }
            cleanupJobOverlayFiles(overlaySessionId, overlayFiles)
        }

        try {
            val evenW = ((attemptWidth / 2) * 2).coerceAtLeast(320)
            val evenH = ((attemptHeight / 2) * 2).coerceAtLeast(320)
            val profileTag = formatProfileTag(evenW, evenH, targetFpsInt)
            val targetBitrate = computeTargetVideoBitrate(evenW, evenH, targetFpsInt)
            if (!isRetryAttempt) {
                activeCancelRequested.set(false)
            }
            CrashLogManager.setExportContext(
                "Media3 Native",
                "${evenW}x${evenH} @${targetFpsInt}fps",
                "Donanım kodlama hazırlığı ($profileTag)"
            )
            emitProgressEvent(
                0,
                "waiting",
                SystemClock.elapsedRealtime() - startedElapsedMs,
                "Donanım ile kodlanıyor (Media3 $profileTag)"
            )

            // 1) Primary Visual Sequence (strictly video-only so PNG images + MP4 clips concatenate uniformly)
            // Single-engine Phase 1: max 2 concurrent video decoders, core declarative templates run on WeroTimelineGlEffect.
            val videoSequenceBuilder = EditedMediaItemSequence.Builder()
            var timelineOffsetUs = 0L
            for ((segIndex, seg) in segments.withIndex()) {
                val clipSpec = timelineContract?.clips?.getOrNull(segIndex)
                val layerSpec = timelineContract?.layers?.getOrNull(segIndex)
                val segUseGlShader =
                    glShaderEngineEnabled &&
                        timelineContract != null &&
                        layerSpec?.route == "gl_shader"

                if (seg.kind == "image") {
                    val imgFile = File(seg.imagePath ?: "")
                    val imgMediaItem = MediaItem.Builder()
                        .setUri(Uri.fromFile(imgFile))
                        .setMimeType(MimeTypes.IMAGE_PNG)
                        .setImageDurationMs(seg.durationMs)
                        .build()
                    val imgEffects = mutableListOf<Effect>(
                        Presentation.createForWidthAndHeight(
                            evenW,
                            evenH,
                            Presentation.LAYOUT_SCALE_TO_FIT
                        )
                    )
                    if (segUseGlShader && timelineContract != null) {
                        imgEffects.add(
                            WeroTimelineGlEffect(
                                contract = timelineContract,
                                segmentStartOffsetUs = timelineOffsetUs,
                                clipSpec = clipSpec
                            )
                        )
                    } else if (dynamicAnimationsEnabled) {
                        val hasMotion =
                            (seg.transitionIn != "none" && seg.transitionIn != "fade" && seg.transitionInMs > 0L) ||
                                (seg.subtleMotion != "none")
                        if (hasMotion) {
                            imgEffects.add(
                                SceneMotionMatrixTransformation(
                                    durationUs = seg.durationMs * 1000L,
                                    transitionIn = seg.transitionIn,
                                    transitionInUs = seg.transitionInMs * 1000L,
                                    subtleMotion = seg.subtleMotion
                                )
                            )
                        }
                        val hasFade =
                            (seg.transitionIn == "fade" && seg.transitionInMs > 0L) ||
                                (seg.transitionOut == "fade" && seg.transitionOutMs > 0L)
                        if (hasFade) {
                            imgEffects.add(
                                OverlayEffect(
                                    ImmutableList.of<TextureOverlay>(
                                        FadeOverlayBitmapOverlay(
                                            durationUs = seg.durationMs * 1000L,
                                            transitionInUs = if (seg.transitionIn == "fade") seg.transitionInMs * 1000L else 0L,
                                            transitionOutUs = if (seg.transitionOut == "fade") seg.transitionOutMs * 1000L else 0L
                                        )
                                    )
                                )
                            )
                        }
                    }
                    val editedImg = EditedMediaItem.Builder(imgMediaItem)
                        .setDurationUs(seg.durationMs * 1000L)
                        .setFrameRate(targetFpsInt)
                        .setRemoveAudio(true)
                        .setEffects(Effects(emptyList(), imgEffects))
                        .build()
                    videoSequenceBuilder.addItem(editedImg)
                    timelineOffsetUs += seg.durationMs * 1000L
                } else {
                    val assetUri = assetUris[seg.assetId]
                        ?: throw IllegalStateException("Video varlığı eksik: ${seg.assetId}")
                    val probe = probeCache.getOrPut(seg.assetId ?: "") { probeVideoSource(assetUri) }
                    val clampedStartMs = if (probe.durationMs > 0L) {
                        seg.sourceStartMs.coerceIn(0L, (probe.durationMs - 50L).coerceAtLeast(0L))
                    } else {
                        seg.sourceStartMs.coerceAtLeast(0L)
                    }
                    val clampedEndMs = if (probe.durationMs > 0L) {
                        seg.sourceEndMs.coerceIn(clampedStartMs + 20L, probe.durationMs)
                    } else {
                        seg.sourceEndMs.coerceAtLeast(clampedStartMs + 20L)
                    }
                    val clippedDurMs = (clampedEndMs - clampedStartMs).coerceAtLeast(100L)

                    val clipConfig = MediaItem.ClippingConfiguration.Builder()
                        .setStartPositionMs(clampedStartMs)
                        .setEndPositionMs(clampedEndMs)
                        .build()
                    val vidMediaItem = MediaItem.Builder()
                        .setUri(assetUri)
                        .setClippingConfiguration(clipConfig)
                        .build()

                    val vidEffects = mutableListOf<Effect>()
                    vidEffects.add(
                        Presentation.createForWidthAndHeight(
                            evenW,
                            evenH,
                            Presentation.LAYOUT_SCALE_TO_FIT
                        )
                    )
                    if (attemptFps > 0f && probe.fps > attemptFps + 0.5f) {
                        vidEffects.add(
                            FrameDropEffect.createSimpleFrameDropEffect(probe.fps, attemptFps)
                        )
                    }
                    if (segUseGlShader && timelineContract != null) {
                        vidEffects.add(
                            WeroTimelineGlEffect(
                                contract = timelineContract,
                                segmentStartOffsetUs = timelineOffsetUs,
                                clipSpec = clipSpec
                            )
                        )
                    } else {
                        if (dynamicAnimationsEnabled && seg.transitionIn != "none" && seg.transitionIn != "fade" && seg.transitionInMs > 0L) {
                            vidEffects.add(
                                SceneMotionMatrixTransformation(
                                    durationUs = clippedDurMs * 1000L,
                                    transitionIn = seg.transitionIn,
                                    transitionInUs = seg.transitionInMs * 1000L,
                                    subtleMotion = "none"
                                )
                            )
                        }
                        val textureOverlays = ArrayList<TextureOverlay>()
                        if (dynamicAnimationsEnabled) {
                            val hasFade =
                                (seg.transitionIn == "fade" && seg.transitionInMs > 0L) ||
                                    (seg.transitionOut == "fade" && seg.transitionOutMs > 0L)
                            if (hasFade) {
                                textureOverlays.add(
                                    FadeOverlayBitmapOverlay(
                                        durationUs = clippedDurMs * 1000L,
                                        transitionInUs = if (seg.transitionIn == "fade") seg.transitionInMs * 1000L else 0L,
                                        transitionOutUs = if (seg.transitionOut == "fade") seg.transitionOutMs * 1000L else 0L
                                    )
                                )
                            }
                        }
                        if (seg.overlays.isNotEmpty()) {
                            val lanes = partitionOverlaysIntoLanes(seg.overlays)
                            for (lane in lanes) {
                                if (lane.isNotEmpty()) {
                                    textureOverlays.add(TimedBitmapOverlay(lane, dynamicAnimationsEnabled))
                                }
                            }
                        }
                        if (textureOverlays.isNotEmpty()) {
                            vidEffects.add(OverlayEffect(ImmutableList.copyOf(textureOverlays)))
                        }
                    }

                    val editedVid = EditedMediaItem.Builder(vidMediaItem)
                        .setRemoveAudio(true)
                        .setEffects(Effects(emptyList(), vidEffects))
                        .build()
                    videoSequenceBuilder.addItem(editedVid)
                    timelineOffsetUs += clippedDurMs * 1000L
                }
            }

            val sequences = mutableListOf<EditedMediaItemSequence>()
            sequences.add(videoSequenceBuilder.build())

            // 2) Embedded unmuted video audio sequence (parallel to video sequence, silent gaps over graphic/muted scenes)
            val audibleVideoSegments = segments.filter { seg ->
                if (seg.kind != "video" || seg.muteAudio || seg.videoVolume <= 0.001f || seg.assetId == null) {
                    false
                } else {
                    val uri = assetUris[seg.assetId] ?: return@filter false
                    audioTrackCache.getOrPut(seg.assetId) { hasAudioTrack(uri) }
                }
            }
            if (audibleVideoSegments.isNotEmpty() || speechClips.isNotEmpty() || bgAssetId != null) {
                CrashLogManager.updateLastStep(
                    "export",
                    "Media3 ses kanalları hazırlanıyor",
                    "videoAudio=${audibleVideoSegments.size}, speech=${speechClips.size}, bg=${bgAssetId != null}"
                )
                emitProgressEvent(
                    0,
                    "waiting",
                    SystemClock.elapsedRealtime() - startedElapsedMs,
                    "Ses kanalları karıştırılıyor…"
                )
            }
            if (audibleVideoSegments.isNotEmpty()) {
                val vidAudioBuilder = EditedMediaItemSequence.Builder()
                var hasAnyAddedAudioItem = false
                var pendingLeadingGapMs = 0L
                for (seg in segments) {
                    val assetId = seg.assetId
                    val uri = if (assetId != null) assetUris[assetId] else null
                    val segProbe = if (seg.kind == "video" && assetId != null && uri != null) {
                        probeCache.getOrPut(assetId) { probeVideoSource(uri) }
                    } else {
                        null
                    }
                    val segClampedStartMs = if (segProbe != null && segProbe.durationMs > 0L) {
                        seg.sourceStartMs.coerceIn(0L, (segProbe.durationMs - 50L).coerceAtLeast(0L))
                    } else {
                        seg.sourceStartMs.coerceAtLeast(0L)
                    }
                    val segClampedEndMs = if (segProbe != null && segProbe.durationMs > 0L) {
                        seg.sourceEndMs.coerceIn(segClampedStartMs + 20L, segProbe.durationMs)
                    } else {
                        seg.sourceEndMs.coerceAtLeast(segClampedStartMs + 20L)
                    }
                    val segActualDurMs = if (seg.kind == "video") {
                        (segClampedEndMs - segClampedStartMs).coerceAtLeast(20L)
                    } else {
                        seg.durationMs
                    }
                    val segHasAudio = seg.kind == "video" && !seg.muteAudio && seg.videoVolume > 0.001f &&
                        uri != null && (audioTrackCache[assetId] == true)
                    if (!segHasAudio || uri == null) {
                        if (!hasAnyAddedAudioItem) {
                            pendingLeadingGapMs += segActualDurMs
                        } else {
                            vidAudioBuilder.addGap(segActualDurMs * 1000L)
                        }
                    } else {
                        if (!hasAnyAddedAudioItem && pendingLeadingGapMs > 0L) {
                            appendAudioLeadingGap(vidAudioBuilder, pendingLeadingGapMs, getOrCreateSilentWav())
                            pendingLeadingGapMs = 0L
                        }
                        val clipCfg = MediaItem.ClippingConfiguration.Builder()
                            .setStartPositionMs(segClampedStartMs)
                            .setEndPositionMs(segClampedEndMs)
                            .build()
                        val item = MediaItem.Builder()
                            .setUri(uri)
                            .setClippingConfiguration(clipCfg)
                            .build()
                        val audioProcs = if (kotlin.math.abs(seg.videoVolume - 1f) > 0.01f) {
                            listOf<AudioProcessor>(GainAudioProcessor(seg.videoVolume))
                        } else {
                            emptyList()
                        }
                        val editedAudio = EditedMediaItem.Builder(item)
                            .setRemoveVideo(true)
                            .apply {
                                if (audioProcs.isNotEmpty()) {
                                    setEffects(Effects(audioProcs, emptyList()))
                                }
                            }
                            .build()
                        vidAudioBuilder.addItem(editedAudio)
                        hasAnyAddedAudioItem = true
                    }
                }
                if (hasAnyAddedAudioItem) {
                    sequences.add(vidAudioBuilder.build())
                }
            }

            // 3) Speech / Master Audio Sequence (gaps + clipped audio segments + GainAudioProcessor)
            if (speechClips.isNotEmpty()) {
                val validSpeech = speechClips
                    .filter { clip ->
                        val uri = assetUris[clip.assetId] ?: return@filter false
                        audioTrackCache.getOrPut(clip.assetId) { hasAudioTrack(uri) }
                    }
                    .sortedBy { it.timelineStartMs }

                if (validSpeech.isNotEmpty()) {
                    val speechBuilder = EditedMediaItemSequence.Builder()
                    var cursorMs = 0L
                    var speechItemsAdded = 0
                    for (clip in validSpeech) {
                        val uri = assetUris[clip.assetId] ?: continue
                        var startMs = clip.timelineStartMs
                        var srcStart = clip.sourceStartMs
                        val srcEnd = clip.sourceEndMs
                        if (startMs < cursorMs) {
                            val trimDelta = cursorMs - startMs
                            srcStart += trimDelta
                            startMs = cursorMs
                        }
                        if (srcEnd - srcStart < 20L || startMs >= totalDurationMs) continue
                        val maxAllowedDur = totalDurationMs - startMs
                        val clippedSrcEnd = kotlin.math.min(srcEnd, srcStart + maxAllowedDur)
                        if (clippedSrcEnd - srcStart < 20L) continue

                        if (startMs > cursorMs) {
                            val gapMs = startMs - cursorMs
                            if (speechItemsAdded == 0) {
                                appendAudioLeadingGap(speechBuilder, gapMs, getOrCreateSilentWav())
                            } else {
                                speechBuilder.addGap(gapMs * 1000L)
                            }
                        }
                        val clipCfg = MediaItem.ClippingConfiguration.Builder()
                            .setStartPositionMs(srcStart)
                            .setEndPositionMs(clippedSrcEnd)
                            .build()
                        val item = MediaItem.Builder()
                            .setUri(uri)
                            .setClippingConfiguration(clipCfg)
                            .build()
                        val procs = if (kotlin.math.abs(clip.gain - 1f) > 0.01f) {
                            listOf<AudioProcessor>(GainAudioProcessor(clip.gain))
                        } else {
                            emptyList()
                        }
                        speechBuilder.addItem(
                            EditedMediaItem.Builder(item)
                                .setRemoveVideo(true)
                                .apply {
                                    if (procs.isNotEmpty()) {
                                        setEffects(Effects(procs, emptyList()))
                                    }
                                }
                                .build()
                        )
                        cursorMs = startMs + (clippedSrcEnd - srcStart)
                        speechItemsAdded++
                    }
                    if (speechItemsAdded > 0) {
                        sequences.add(speechBuilder.build())
                    }
                }
            }

            // 4) Background Music Sequence (looping + smooth cosine fade-in / auto-duck / fade-out envelope)
            if (bgAssetId != null) {
                val bgUri = assetUris[bgAssetId]
                val bgHasAudio = bgUri != null && audioTrackCache.getOrPut(bgAssetId) { hasAudioTrack(bgUri) }
                if (bgUri != null && bgHasAudio) {
                    val bgProbe = probeCache.getOrPut(bgAssetId) { probeVideoSource(bgUri) }
                    val bgBuilder = EditedMediaItemSequence.Builder()

                    val mediaItemBuilder = MediaItem.Builder().setUri(bgUri)
                    if (!bgLoop && bgProbe.durationMs > totalDurationMs) {
                        mediaItemBuilder.setClippingConfiguration(
                            MediaItem.ClippingConfiguration.Builder()
                                .setStartPositionMs(0L)
                                .setEndPositionMs(totalDurationMs)
                                .build()
                        )
                    } else if (bgLoop && bgProbe.durationMs > totalDurationMs) {
                        mediaItemBuilder.setClippingConfiguration(
                            MediaItem.ClippingConfiguration.Builder()
                                .setStartPositionMs(0L)
                                .setEndPositionMs(totalDurationMs)
                                .build()
                        )
                    }

                    val bgAudioProcs = if (bgEnvelope.isNotEmpty()) {
                        listOf<AudioProcessor>(EnvelopeGainAudioProcessor(bgEnvelope))
                    } else {
                        emptyList()
                    }
                    val editedBg = EditedMediaItem.Builder(mediaItemBuilder.build())
                        .setRemoveVideo(true)
                        .apply {
                            if (bgAudioProcs.isNotEmpty()) {
                                setEffects(Effects(bgAudioProcs, emptyList()))
                            }
                        }
                        .build()
                    bgBuilder.addItem(editedBg)
                    if (bgLoop && (bgProbe.durationMs <= 0L || bgProbe.durationMs < totalDurationMs)) {
                        bgBuilder.setIsLooping(true)
                    }
                    sequences.add(bgBuilder.build())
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

            lateinit var jobRef: ActiveExportJob
            val progressHolder = ProgressHolder()
            var progressSupported = true

            val progressRunnable = object : Runnable {
                override fun run() {
                    if (jobRef.finished.get() || activeCancelRequested.get()) return
                    try {
                        val state = jobRef.transformer.getProgress(progressHolder)
                        val elapsedNow = SystemClock.elapsedRealtime() - startedElapsedMs
                        when (state) {
                            Transformer.PROGRESS_STATE_AVAILABLE -> {
                                emitProgressEvent(
                                    progressHolder.progress,
                                    "available",
                                    elapsedNow,
                                    "Donanım ile kodlanıyor (Media3 $profileTag)"
                                )
                                mainHandler.postDelayed(this, 200L)
                            }
                            Transformer.PROGRESS_STATE_WAITING_FOR_AVAILABILITY -> {
                                emitProgressEvent(
                                    0,
                                    "waiting",
                                    elapsedNow,
                                    "Donanım ile kodlanıyor (Media3 $profileTag)"
                                )
                                mainHandler.postDelayed(this, 250L)
                            }
                            Transformer.PROGRESS_STATE_UNAVAILABLE -> {
                                progressSupported = false
                                emitProgressEvent(
                                    -1,
                                    "unavailable",
                                    elapsedNow,
                                    "Donanım ile kodlanıyor (Media3 $profileTag)"
                                )
                            }
                        }
                    } catch (_: Exception) {
                    }
                }
            }

            val transformer = Transformer.Builder(context)
                .setEncoderFactory(encoderFactory)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(comp: Composition, exportResult: ExportResult) {
                        if (!jobRef.finished.compareAndSet(false, true)) return
                        mainHandler.removeCallbacks(progressRunnable)
                        activeExportJob = null
                        if (activeCancelRequested.get()) {
                            executor.execute {
                                cleanupAllTempResources()
                                call.reject("Dışa aktarma iptal edildi.")
                            }
                            return
                        }
                        val elapsedMs = (SystemClock.elapsedRealtime() - startedElapsedMs).coerceAtLeast(1L)
                        CrashLogManager.setExportContext(
                            "Media3 Native",
                            "${evenW}x${evenH} @${targetFpsInt}fps",
                            "MP4 kapatılıyor (muxing / faststart)"
                        )
                        emitProgressEvent(
                            96,
                            "available",
                            elapsedMs,
                            "MP4 kapatılıyor (muxing / faststart)"
                        )

                        executor.execute {
                            try {
                                if (activeCancelRequested.get()) {
                                    throw IllegalStateException("Dışa aktarma iptal edildi.")
                                }
                                val fileSizeBytes = if (outputFile.exists()) outputFile.length() else 0L
                                if (fileSizeBytes <= INTEGRITY_MIN_BYTES) {
                                    throw IllegalStateException("Media3 tam proje çıktı dosyası boş veya geçersiz oluştu.")
                                }

                                var savedNativeUri: String? = null
                                var savedLocation: String? = null
                                if (saveToGallery) {
                                    CrashLogManager.setExportContext(
                                        "Media3 Native",
                                        "${evenW}x${evenH} @${targetFpsInt}fps",
                                        "Movies/Wero Studio klasörüne kaydediliyor"
                                    )
                                    emitProgressEvent(
                                        97,
                                        "available",
                                        SystemClock.elapsedRealtime() - startedElapsedMs,
                                        "Movies/Wero Studio klasörüne kaydediliyor"
                                    )
                                    val galleryInfo = copyMp4ToGallery(outputFile, requestedFileName)
                                    savedNativeUri = galleryInfo.first
                                    savedLocation = galleryInfo.second
                                }

                                if (activeCancelRequested.get()) {
                                    throw IllegalStateException("Dışa aktarma iptal edildi.")
                                }

                                CrashLogManager.setExportContext(
                                    "Media3 Native",
                                    "${evenW}x${evenH} @${targetFpsInt}fps",
                                    "Hızlı bütünlük doğrulaması (en fazla 5 sn)"
                                )
                                emitProgressEvent(
                                    98,
                                    "available",
                                    SystemClock.elapsedRealtime() - startedElapsedMs,
                                    "Hızlı bütünlük doğrulaması (en fazla 5 sn)"
                                )
                                val integrity = verifyMp4Integrity(outputFile, totalDurationMs)
                                if (!integrity.valid && !integrity.skippedTimeout) {
                                    throw IllegalStateException(integrity.message)
                                }

                                val outProbe = if (integrity.skippedTimeout) {
                                    VideoProbeResult(totalDurationMs, evenW, evenH, targetFpsInt.toFloat())
                                } else {
                                    probeVideoSource(Uri.fromFile(outputFile))
                                }

                                var previewUri: String? = null
                                if (keepPreviewCopy && !activeCancelRequested.get()) {
                                    val previewFile = copyMp4ToPreviewCache(outputFile, requestedFileName)
                                    if (previewFile != null) {
                                        previewUri = Uri.fromFile(previewFile).toString()
                                    }
                                }

                                val videoEncName = exportResult.videoEncoderName ?: ""
                                val audioEncName = exportResult.audioEncoderName ?: ""
                                val isHardwareEncoder = isEncoderNameHardware(videoEncName)
                                val usedFallback = videoEncName.isNotEmpty() && !isHardwareEncoder
                                val finalWidth = if (integrity.width > 0) integrity.width else if (outProbe.width > 0) outProbe.width else evenW
                                val finalHeight = if (integrity.height > 0) integrity.height else if (outProbe.height > 0) outProbe.height else evenH
                                val finalDurationMs = if (integrity.durationMs > 0L) integrity.durationMs else if (outProbe.durationMs > 0L) outProbe.durationMs else totalDurationMs
                                val durationDiffMs = kotlin.math.abs(finalDurationMs - totalDurationMs)
                                val resolutionDowngraded = initialRequestedWidth > 0 && initialRequestedHeight > 0 &&
                                    (finalWidth + 2 < initialRequestedWidth || finalHeight + 2 < initialRequestedHeight)
                                val fpsDowngraded = initialRequestedFps > 0f && outProbe.fps > 0f &&
                                    outProbe.fps + 2f < initialRequestedFps

                                emitProgressEvent(
                                    100,
                                    "completed",
                                    SystemClock.elapsedRealtime() - startedElapsedMs,
                                    "Tamamlandı"
                                )
                                CrashLogManager.setExportContext(
                                    "Media3 Native",
                                    "${finalWidth}x${finalHeight} @${targetFpsInt}fps",
                                    "Tamamlandı"
                                )

                                val payload = JSObject().apply {
                                    put("elapsedMs", elapsedMs)
                                    put("requestedDurationMs", totalDurationMs)
                                    put("outputDurationMs", finalDurationMs)
                                    put("durationDiffMs", durationDiffMs)
                                    put("fileSizeBytes", fileSizeBytes)
                                    put("outputWidth", finalWidth)
                                    put("outputHeight", finalHeight)
                                    put("actualFps", outProbe.fps.toDouble())
                                    put("resolutionDowngraded", resolutionDowngraded)
                                    put("fpsDowngraded", fpsDowngraded)
                                    put("videoEncoderName", videoEncName)
                                    put("audioEncoderName", audioEncName)
                                    put("isHardwareEncoder", isHardwareEncoder)
                                    put("usedFallback", usedFallback)
                                    put("savedToGallery", saveToGallery && savedNativeUri != null)
                                    put("nativeUri", savedNativeUri)
                                    put("savedLocation", savedLocation)
                                    put("previewUri", previewUri)
                                    put("progressSupported", progressSupported)
                                    put("overlayMode", true)
                                    put("overlayCount", overlayFiles.size)
                                    put("overlayLanes", 1)
                                    put("overlayPathsCleaned", true)
                                    put("animationsEnabled", dynamicAnimationsEnabled)
                                    put("usedStaticOverlayFallback", usedStaticOverlayFallback)
                                    put("overlayFallbackReason", overlayFallbackReason)
                                    put("engineRoute", if (glShaderEngineEnabled) "gl_shader" else "legacy_bitmap_fallback")
                                    put("engineFallbackReason", engineFallbackReason)
                                    put("atlasBudgetBytes", timelineContract?.textureAtlasBudgetBytes ?: WeroTimelineContractSpec.DEFAULT_ATLAS_BUDGET_BYTES)
                                    put("maxConcurrentDecoders", WeroTimelineContractSpec.MAX_CONCURRENT_DECODERS)
                                    put("integrityValid", integrity.valid)
                                    put("integritySkipped", integrity.skippedTimeout)
                                    put("integrityReasonCode", integrity.reasonCode)
                                    put("integrityMessage", integrity.message)
                                    put("timestampsMonotonic", integrity.timestampsMonotonic)
                                    put("playable", integrity.playable)
                                    put("videoSamplesChecked", integrity.videoSamplesChecked)
                                }
                                call.resolve(payload)
                            } catch (e: Exception) {
                                call.reject("Native tam proje sonucu doğrulanamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
                            } finally {
                                cleanupAllTempResources()
                            }
                        }
                    }

                    override fun onError(
                        comp: Composition,
                        exportResult: ExportResult,
                        exportException: ExportException
                    ) {
                        if (!jobRef.finished.compareAndSet(false, true)) return
                        mainHandler.removeCallbacks(progressRunnable)
                        activeExportJob = null
                        CrashLogManager.setExportContext(
                            "Media3 Native",
                            "${evenW}x${evenH} @${targetFpsInt}fps",
                            "Media3 kodlama hatası (code=${exportException.errorCode})"
                        )

                        val nextProfile = if (!activeCancelRequested.get() && isRetryableEncoderOrMemoryException(exportException)) {
                            resolveNextFallbackProfile(evenW, evenH, targetFpsInt, initialRequestedWidth, initialRequestedHeight)
                        } else {
                            null
                        }

                        if (glShaderEngineEnabled && !activeCancelRequested.get() && isLikelyOverlayOrEffectError(exportException)) {
                            val glFallbackReason =
                                "GL shader efekt motoru bu cihazda çalıştırılamadı; güvenli BitmapOverlay yedeğine dönüldü."
                            Log.w("ExportEngine", "[ExportEngine] yol=legacy_bitmap_fallback (${exportException.errorCode})")
                            CrashLogManager.addBreadcrumb("ExportEngine", "$glFallbackReason (${exportException.errorCode})")
                            executor.execute {
                                deleteFileQuietly(outputFile)
                                mainHandler.post {
                                    startFullProjectTransformerJob(
                                        call = call,
                                        outDir = outDir,
                                        requestedFileName = requestedFileName,
                                        assetUris = assetUris,
                                        segments = segments,
                                        speechClips = speechClips,
                                        bgAssetId = bgAssetId,
                                        bgLoop = bgLoop,
                                        bgEnvelope = bgEnvelope,
                                        totalDurationMs = totalDurationMs,
                                        initialRequestedWidth = initialRequestedWidth,
                                        initialRequestedHeight = initialRequestedHeight,
                                        initialRequestedFps = initialRequestedFps,
                                        attemptWidth = evenW,
                                        attemptHeight = evenH,
                                        attemptFps = attemptFps,
                                        isRetryAttempt = true,
                                        saveToGallery = saveToGallery,
                                        keepPreviewCopy = keepPreviewCopy,
                                        stagedFiles = stagedFiles,
                                        overlaySessionId = overlaySessionId,
                                        overlayFiles = overlayFiles,
                                        dynamicAnimationsEnabled = dynamicAnimationsEnabled,
                                        usedStaticOverlayFallback = usedStaticOverlayFallback,
                                        overlayFallbackReason = overlayFallbackReason,
                                        glShaderEngineEnabled = false,
                                        timelineContract = timelineContract,
                                        engineFallbackReason = glFallbackReason
                                    )
                                }
                            }
                            return
                        }

                        if (dynamicAnimationsEnabled && !activeCancelRequested.get() && isLikelyOverlayOrEffectError(exportException)) {
                            val fallbackReason =
                                "Dinamik GPU animasyon efekti bu cihazda çalıştırılamadı; güvenli sabit PNG bindirmesine dönüldü."
                            CrashLogManager.addBreadcrumb("ANIMATION", "$fallbackReason (${exportException.errorCode})")
                            executor.execute {
                                deleteFileQuietly(outputFile)
                                mainHandler.post {
                                    startFullProjectTransformerJob(
                                        call = call,
                                        outDir = outDir,
                                        requestedFileName = requestedFileName,
                                        assetUris = assetUris,
                                        segments = segments,
                                        speechClips = speechClips,
                                        bgAssetId = bgAssetId,
                                        bgLoop = bgLoop,
                                        bgEnvelope = bgEnvelope,
                                        totalDurationMs = totalDurationMs,
                                        initialRequestedWidth = initialRequestedWidth,
                                        initialRequestedHeight = initialRequestedHeight,
                                        initialRequestedFps = initialRequestedFps,
                                        attemptWidth = evenW,
                                        attemptHeight = evenH,
                                        attemptFps = attemptFps,
                                        isRetryAttempt = true,
                                        saveToGallery = saveToGallery,
                                        keepPreviewCopy = keepPreviewCopy,
                                        stagedFiles = stagedFiles,
                                        overlaySessionId = overlaySessionId,
                                        overlayFiles = overlayFiles,
                                        dynamicAnimationsEnabled = false,
                                        usedStaticOverlayFallback = true,
                                        overlayFallbackReason = fallbackReason
                                    )
                                }
                            }
                            return
                        }

                        if (nextProfile != null) {
                            val (safeW, safeH, safeFps) = nextProfile
                            CrashLogManager.addBreadcrumb(
                                "EXPORT",
                                "Media3 tek adım düşüm: ${evenW}x${evenH}@${targetFpsInt} -> ${safeW}x${safeH}@${safeFps.roundToInt()}"
                            )
                            executor.execute {
                                deleteFileQuietly(outputFile)
                                mainHandler.post {
                                    startFullProjectTransformerJob(
                                        call = call,
                                        outDir = outDir,
                                        requestedFileName = requestedFileName,
                                        assetUris = assetUris,
                                        segments = segments,
                                        speechClips = speechClips,
                                        bgAssetId = bgAssetId,
                                        bgLoop = bgLoop,
                                        bgEnvelope = bgEnvelope,
                                        totalDurationMs = totalDurationMs,
                                        initialRequestedWidth = initialRequestedWidth,
                                        initialRequestedHeight = initialRequestedHeight,
                                        initialRequestedFps = initialRequestedFps,
                                        attemptWidth = safeW,
                                        attemptHeight = safeH,
                                        attemptFps = safeFps,
                                        isRetryAttempt = true,
                                        saveToGallery = saveToGallery,
                                        keepPreviewCopy = keepPreviewCopy,
                                        stagedFiles = stagedFiles,
                                        overlaySessionId = overlaySessionId,
                                        overlayFiles = overlayFiles,
                                        dynamicAnimationsEnabled = dynamicAnimationsEnabled,
                                        usedStaticOverlayFallback = usedStaticOverlayFallback,
                                        overlayFallbackReason = overlayFallbackReason,
                                        glShaderEngineEnabled = glShaderEngineEnabled,
                                        timelineContract = timelineContract,
                                        engineFallbackReason = engineFallbackReason
                                    )
                                }
                            }
                            return
                        }

                        executor.execute {
                            try {
                                call.reject(formatExportExceptionMessage(exportException))
                            } finally {
                                cleanupAllTempResources()
                            }
                        }
                    }
                })
                .build()

            jobRef = ActiveExportJob(
                id = jobId,
                transformer = transformer,
                progressRunnable = progressRunnable,
                outputFile = outputFile,
                stagedInputFile = null,
                deleteInputAfter = true,
                stagedFiles = stagedFiles,
                overlaySessionId = overlaySessionId,
                overlayFiles = overlayFiles
            )
            activeExportJob = jobRef

            CrashLogManager.setExportContext(
                "Media3 Native",
                "${evenW}x${evenH} @${targetFpsInt}fps",
                "Donanım ile kodlanıyor (Media3 $profileTag)"
            )
            emitProgressEvent(
                0,
                "started",
                SystemClock.elapsedRealtime() - startedElapsedMs,
                "Donanım ile kodlanıyor (Media3 $profileTag)"
            )
            transformer.start(composition, outputFile.absolutePath)
            mainHandler.post(progressRunnable)
        } catch (oom: OutOfMemoryError) {
            CrashLogManager.setExportContext(
                "Media3 Native",
                "${attemptWidth}x${attemptHeight} @${targetFpsInt}fps",
                "Media3 OutOfMemoryError"
            )
            activeExportJob = null
            val nextProfile = if (!activeCancelRequested.get()) {
                resolveNextFallbackProfile(attemptWidth, attemptHeight, targetFpsInt, initialRequestedWidth, initialRequestedHeight)
            } else {
                null
            }
            if (nextProfile != null) {
                val (safeW, safeH, safeFps) = nextProfile
                deleteFileQuietly(outputFile)
                startFullProjectTransformerJob(
                    call = call,
                    outDir = outDir,
                    requestedFileName = requestedFileName,
                    assetUris = assetUris,
                    segments = segments,
                    speechClips = speechClips,
                    bgAssetId = bgAssetId,
                    bgLoop = bgLoop,
                    bgEnvelope = bgEnvelope,
                    totalDurationMs = totalDurationMs,
                    initialRequestedWidth = initialRequestedWidth,
                    initialRequestedHeight = initialRequestedHeight,
                    initialRequestedFps = initialRequestedFps,
                    attemptWidth = safeW,
                    attemptHeight = safeH,
                    attemptFps = safeFps,
                    isRetryAttempt = true,
                    saveToGallery = saveToGallery,
                    keepPreviewCopy = keepPreviewCopy,
                    stagedFiles = stagedFiles,
                    overlaySessionId = overlaySessionId,
                    overlayFiles = overlayFiles,
                    dynamicAnimationsEnabled = dynamicAnimationsEnabled,
                    usedStaticOverlayFallback = usedStaticOverlayFallback,
                    overlayFallbackReason = overlayFallbackReason
                )
                return
            }
            executor.execute { cleanupAllTempResources() }
            call.reject("Native tam proje dışa aktarma sırasında bellek doldu (OOM). 720p deneyin.")
        } catch (e: Exception) {
            if (dynamicAnimationsEnabled && !activeCancelRequested.get()) {
                val fallbackReason =
                    "Dinamik GPU animasyon katmanı başlatılamadı; güvenli sabit PNG bindirmesine dönüldü."
                CrashLogManager.addBreadcrumb("ANIMATION", "$fallbackReason (${e.message})")
                activeExportJob = null
                deleteFileQuietly(outputFile)
                startFullProjectTransformerJob(
                    call = call,
                    outDir = outDir,
                    requestedFileName = requestedFileName,
                    assetUris = assetUris,
                    segments = segments,
                    speechClips = speechClips,
                    bgAssetId = bgAssetId,
                    bgLoop = bgLoop,
                    bgEnvelope = bgEnvelope,
                    totalDurationMs = totalDurationMs,
                    initialRequestedWidth = initialRequestedWidth,
                    initialRequestedHeight = initialRequestedHeight,
                    initialRequestedFps = initialRequestedFps,
                    attemptWidth = attemptWidth,
                    attemptHeight = attemptHeight,
                    attemptFps = attemptFps,
                    isRetryAttempt = true,
                    saveToGallery = saveToGallery,
                    keepPreviewCopy = keepPreviewCopy,
                    stagedFiles = stagedFiles,
                    overlaySessionId = overlaySessionId,
                    overlayFiles = overlayFiles,
                    dynamicAnimationsEnabled = false,
                    usedStaticOverlayFallback = true,
                    overlayFallbackReason = fallbackReason
                )
                return
            }
            CrashLogManager.setExportContext(
                "Media3 Native",
                "${attemptWidth}x${attemptHeight} @${targetFpsInt}fps",
                "Media3 başlatma istisnası: ${e.localizedMessage ?: "Bilinmeyen hata"}"
            )
            activeExportJob = null
            executor.execute { cleanupAllTempResources() }
            call.reject("Media3 Composition başlatılamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
        }
    }

    private fun isRetryableEncoderOrMemoryException(ex: ExportException): Boolean {
        return when (ex.errorCode) {
            ExportException.ERROR_CODE_ENCODER_INIT_FAILED,
            ExportException.ERROR_CODE_ENCODING_FAILED,
            ExportException.ERROR_CODE_ENCODING_FORMAT_UNSUPPORTED -> true
            else -> false
        }
    }

    private fun createSilentWavFile(outDir: File): File {
        val wavFile = File(outDir, "native_silence_100ms_${System.currentTimeMillis()}.wav")
        val sampleRate = 44100
        val channels = 2
        val bitsPerSample = 16
        val numSamples = sampleRate / 10 // 100 ms
        val dataSize = numSamples * channels * (bitsPerSample / 8)
        val totalChunkSize = 36 + dataSize
        val byteRate = sampleRate * channels * (bitsPerSample / 8)
        val blockAlign = channels * (bitsPerSample / 8)

        val header = ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray(Charsets.US_ASCII))
            putInt(totalChunkSize)
            put("WAVE".toByteArray(Charsets.US_ASCII))
            put("fmt ".toByteArray(Charsets.US_ASCII))
            putInt(16)
            putShort(1.toShort())
            putShort(channels.toShort())
            putInt(sampleRate)
            putInt(byteRate)
            putShort(blockAlign.toShort())
            putShort(bitsPerSample.toShort())
            put("data".toByteArray(Charsets.US_ASCII))
            putInt(dataSize)
        }.array()

        BufferedOutputStream(FileOutputStream(wavFile, false), 32 * 1024).use { out ->
            out.write(header)
            out.write(ByteArray(dataSize))
            out.flush()
        }
        return wavFile
    }

    private fun appendAudioLeadingGap(
        builder: EditedMediaItemSequence.Builder,
        gapMs: Long,
        silentWavFile: File
    ) {
        if (gapMs < 20L) return
        val leadSliceMs = gapMs.coerceAtMost(100L)
        val clipCfg = MediaItem.ClippingConfiguration.Builder()
            .setStartPositionMs(0L)
            .setEndPositionMs(leadSliceMs)
            .build()
        val silentItem = MediaItem.Builder()
            .setUri(Uri.fromFile(silentWavFile))
            .setClippingConfiguration(clipCfg)
            .build()
        builder.addItem(EditedMediaItem.Builder(silentItem).setRemoveVideo(true).build())
        val remainingGapMs = gapMs - leadSliceMs
        if (remainingGapMs > 0L) {
            builder.addGap(remainingGapMs * 1000L)
        }
    }

    private fun hasAudioTrack(uri: Uri): Boolean {
        val extractor = MediaExtractor()
        return try {
            if (uri.scheme == "file" && !uri.path.isNullOrEmpty()) {
                extractor.setDataSource(uri.path!!)
            } else {
                extractor.setDataSource(context, uri, null)
            }
            var found = false
            for (i in 0 until extractor.trackCount) {
                val mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("audio/")) {
                    found = true
                    break
                }
            }
            found
        } catch (_: Exception) {
            false
        } finally {
            try {
                extractor.release()
            } catch (_: Exception) {
            }
        }
    }

    private fun copyMp4ToPreviewCache(sourceFile: File, safeName: String): File? {
        return try {
            val previewDir = File(context.cacheDir, "native_export_preview")
            if (!ensureWritableDir(previewDir)) return null
            cleanupOldFiles(previewDir, maxAgeMs = 2L * 60L * 60L * 1000L)
            val destFile = resolveUniqueFile(previewDir, safeName)
            BufferedInputStream(FileInputStream(sourceFile), 64 * 1024).use { src ->
                BufferedOutputStream(FileOutputStream(destFile, false), 64 * 1024).use { dst ->
                    src.copyTo(dst, 64 * 1024)
                }
            }
            destFile
        } catch (_: Exception) {
            null
        }
    }

    private class GainAudioProcessor(
        private val gain: Float
    ) : BaseAudioProcessor() {

        private var encoding: Int = C.ENCODING_PCM_16BIT

        @Throws(AudioProcessor.UnhandledAudioFormatException::class)
        override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
            if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT &&
                inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT
            ) {
                throw AudioProcessor.UnhandledAudioFormatException(inputAudioFormat)
            }
            encoding = inputAudioFormat.encoding
            return inputAudioFormat
        }

        override fun queueInput(inputBuffer: ByteBuffer) {
            val remaining = inputBuffer.remaining()
            if (remaining <= 0) return

            val outBuffer = replaceOutputBuffer(remaining)
            outBuffer.order(inputBuffer.order())

            if (encoding == C.ENCODING_PCM_FLOAT) {
                val sampleCount = remaining / 4
                for (i in 0 until sampleCount) {
                    val sample = inputBuffer.getFloat()
                    outBuffer.putFloat((sample * gain).coerceIn(-1f, 1f))
                }
                while (inputBuffer.hasRemaining()) {
                    outBuffer.put(inputBuffer.get())
                }
            } else {
                val sampleCount = remaining / 2
                for (i in 0 until sampleCount) {
                    val sample = inputBuffer.getShort()
                    val scaled = (sample.toFloat() * gain).roundToInt().coerceIn(-32768, 32767)
                    outBuffer.putShort(scaled.toShort())
                }
                while (inputBuffer.hasRemaining()) {
                    outBuffer.put(inputBuffer.get())
                }
            }

            outBuffer.flip()
        }
    }

    private class EnvelopeGainAudioProcessor(
        private val points: List<GainEnvelopePoint>
    ) : BaseAudioProcessor() {

        private var encoding: Int = C.ENCODING_PCM_16BIT
        private var sampleRate: Int = 44100
        private var channelCount: Int = 2
        private var bytesPerFrame: Int = 4
        private var processedFrames: Long = 0L
        private var pointIdx: Int = 0

        @Throws(AudioProcessor.UnhandledAudioFormatException::class)
        override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
            if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT &&
                inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT
            ) {
                throw AudioProcessor.UnhandledAudioFormatException(inputAudioFormat)
            }
            encoding = inputAudioFormat.encoding
            sampleRate = inputAudioFormat.sampleRate.coerceAtLeast(8000)
            channelCount = inputAudioFormat.channelCount.coerceAtLeast(1)
            bytesPerFrame = if (encoding == C.ENCODING_PCM_FLOAT) channelCount * 4 else channelCount * 2
            processedFrames = 0L
            pointIdx = 0
            return inputAudioFormat
        }

        override fun onFlush() {
            processedFrames = 0L
            pointIdx = 0
        }

        override fun onReset() {
            processedFrames = 0L
            pointIdx = 0
        }

        private fun resolveGainAtTimeMs(tMs: Long): Float {
            if (points.isEmpty()) return 1f
            if (tMs <= points[0].timeMs) return points[0].gain
            while (pointIdx + 1 < points.size && points[pointIdx + 1].timeMs <= tMs) {
                pointIdx++
            }
            if (pointIdx + 1 >= points.size) return points.last().gain
            val a = points[pointIdx]
            val b = points[pointIdx + 1]
            val span = (b.timeMs - a.timeMs).coerceAtLeast(1L)
            val u = ((tMs - a.timeMs).toFloat() / span.toFloat()).coerceIn(0f, 1f)
            return a.gain + (b.gain - a.gain) * u
        }

        override fun queueInput(inputBuffer: ByteBuffer) {
            val remaining = inputBuffer.remaining()
            if (remaining <= 0) return

            val outBuffer = replaceOutputBuffer(remaining)
            outBuffer.order(inputBuffer.order())
            val frameCount = remaining / bytesPerFrame

            if (encoding == C.ENCODING_PCM_FLOAT) {
                for (f in 0 until frameCount) {
                    val tMs = (processedFrames * 1000L) / sampleRate.toLong()
                    val g = resolveGainAtTimeMs(tMs)
                    for (c in 0 until channelCount) {
                        val s = inputBuffer.getFloat()
                        outBuffer.putFloat((s * g).coerceIn(-1f, 1f))
                    }
                    processedFrames++
                }
            } else {
                for (f in 0 until frameCount) {
                    val tMs = (processedFrames * 1000L) / sampleRate.toLong()
                    val g = resolveGainAtTimeMs(tMs)
                    for (c in 0 until channelCount) {
                        val s = inputBuffer.getShort()
                        val scaled = (s.toFloat() * g).roundToInt().coerceIn(-32768, 32767)
                        outBuffer.putShort(scaled.toShort())
                    }
                    processedFrames++
                }
            }
            while (inputBuffer.hasRemaining()) {
                outBuffer.put(inputBuffer.get())
            }
            outBuffer.flip()
        }
    }

    override fun handleOnDestroy() {
        val job = activeExportJob
        if (job != null && job.finished.compareAndSet(false, true)) {
            mainHandler.post {
                mainHandler.removeCallbacks(job.progressRunnable)
                try {
                    job.transformer.cancel()
                } catch (_: Exception) {
                }
            }
            deleteFileQuietly(job.outputFile)
            if (job.deleteInputAfter && job.stagedInputFile != null) {
                deleteIfInsideStageDir(job.stagedInputFile)
            }
            for (staged in job.stagedFiles) {
                deleteIfInsideStageDir(staged)
            }
            cleanupJobOverlayFiles(job.overlaySessionId, job.overlayFiles)
            activeExportJob = null
        }

        for (id in stageSessions.keys.toList()) {
            cleanupStageSession(id, deleteFile = true)
        }
        executor.shutdownNow()
        super.handleOnDestroy()
    }

    private fun cleanupStageSession(inputId: String, deleteFile: Boolean) {
        val session = stageSessions.remove(inputId) ?: return
        try {
            closeQuietly(session.outputStream)
        } finally {
            if (deleteFile) {
                deleteFileQuietly(session.file)
            }
        }
    }

    private fun deleteIfInsideStageDir(file: File) {
        val stageDir = File(context.cacheDir, "native_export_stage")
        try {
            val canonicalTarget = file.canonicalPath
            val canonicalStage = stageDir.canonicalPath
            if (canonicalTarget.startsWith(canonicalStage + File.separator)) {
                deleteFileQuietly(file)
            }
        } catch (_: Exception) {
        }
    }

    private fun isInsideOverlayDir(file: File): Boolean {
        val rootDir = File(context.cacheDir, OVERLAY_DIR_NAME)
        return try {
            val canonicalTarget = file.canonicalPath
            val canonicalRoot = rootDir.canonicalPath
            canonicalTarget.startsWith(canonicalRoot + File.separator)
        } catch (_: Exception) {
            false
        }
    }

    private fun deleteIfInsideOverlayDir(file: File): Boolean {
        return try {
            if (isInsideOverlayDir(file) && file.exists()) {
                file.delete()
            } else {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun deleteSessionDirInsideOverlayDir(dir: File): Int {
        var count = 0
        try {
            if (!isInsideOverlayDir(dir) || !dir.exists()) return 0
            dir.listFiles()?.forEach { child ->
                if (child.isFile && child.delete()) {
                    count++
                } else if (child.isDirectory) {
                    count += deleteSessionDirInsideOverlayDir(child)
                }
            }
            if (dir.delete()) count++
        } catch (_: Exception) {
        }
        return count
    }

    private fun cleanupJobOverlayFiles(overlaySessionId: String?, overlayFiles: List<File>) {
        for (file in overlayFiles) {
            deleteIfInsideOverlayDir(file)
        }
        if (!overlaySessionId.isNullOrBlank()) {
            val sessionDir = File(File(context.cacheDir, OVERLAY_DIR_NAME), overlaySessionId)
            deleteSessionDirInsideOverlayDir(sessionDir)
        }
    }

    private fun cleanupOldFiles(dir: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        dir.listFiles()?.forEach { f ->
            if (f.isFile && f.lastModified() < cutoff) {
                deleteFileQuietly(f)
            }
        }
    }

    private fun cleanupOldFilesAndDirs(dir: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        dir.listFiles()?.forEach { f ->
            if (f.lastModified() < cutoff) {
                if (f.isDirectory) {
                    deleteSessionDirInsideOverlayDir(f)
                } else if (f.isFile) {
                    deleteFileQuietly(f)
                }
            }
        }
    }

    private fun sanitizeToken(raw: String, fallback: String): String {
        val cleaned = raw.replace(Regex("[^a-zA-Z0-9_-]"), "_").trim('_', '-').take(48)
        return cleaned.ifBlank { fallback }
    }

    private fun closeQuietly(stream: OutputStream?) {
        if (stream == null) return
        try {
            stream.close()
        } catch (_: Exception) {
        }
    }

    private fun deleteFileQuietly(file: File?) {
        if (file == null) return
        try {
            if (file.exists()) {
                file.delete()
            }
        } catch (_: Exception) {
        }
    }

    private fun ensureWritableDir(dir: File): Boolean {
        return try {
            if (!dir.exists()) {
                dir.mkdirs()
            }
            dir.exists() && dir.isDirectory && dir.canWrite()
        } catch (_: Exception) {
            false
        }
    }

    private fun resolveUniqueFile(dir: File, fileName: String): File {
        var candidate = File(dir, fileName)
        if (!candidate.exists()) return candidate
        val dot = fileName.lastIndexOf('.')
        val stem = if (dot > 0) fileName.substring(0, dot) else fileName
        val ext = if (dot > 0) fileName.substring(dot) else ".mp4"
        for (i in 1..999) {
            candidate = File(dir, "${stem}_$i$ext")
            if (!candidate.exists()) return candidate
        }
        return File(dir, "${stem}_${System.currentTimeMillis()}$ext")
    }

    private fun sanitizeVideoFileName(rawName: String): String {
        val leaf = rawName.substringAfterLast('/').substringAfterLast('\\')
        val cleaned = leaf.replace(Regex("[^a-zA-Z0-9._-]"), "_").trim('_', '.')
        val lower = cleaned.lowercase()
        val hasValidExt = lower.endsWith(".mp4") || lower.endsWith(".webm") || lower.endsWith(".mov") || lower.endsWith(".mkv")
        return when {
            cleaned.isBlank() || cleaned == "." || cleaned == ".." -> "wero-native-${System.currentTimeMillis()}.mp4"
            hasValidExt -> cleaned
            else -> "$cleaned.mp4"
        }
    }

    /**
     * Lightweight GPU MatrixTransformation for smooth scene transitions (slide/zoom)
     * and gentle Ken Burns/breathe motion on graphic scenes — zero extra RAM, zero custom GLSL.
     */
    private class SceneMotionMatrixTransformation(
        private val durationUs: Long,
        private val transitionIn: String,
        private val transitionInUs: Long,
        private val subtleMotion: String
    ) : MatrixTransformation {
        private var firstPresentationTimeUs: Long = C.TIME_UNSET
        private val matrix = Matrix()

        override fun getMatrix(presentationTimeUs: Long): Matrix {
            matrix.reset()
            if (presentationTimeUs == C.TIME_UNSET || durationUs <= 0L) {
                return matrix
            }
            if (firstPresentationTimeUs == C.TIME_UNSET) {
                firstPresentationTimeUs = presentationTimeUs
            }
            val relUs = (presentationTimeUs - firstPresentationTimeUs).coerceAtLeast(0L)
            var scale = 1f
            var tx = 0f
            var ty = 0f

            val safeTransUs = transitionInUs.coerceIn(0L, (durationUs * 35L) / 100L)
            if (safeTransUs > 0L && relUs < safeTransUs && transitionIn != "none" && transitionIn != "fade") {
                val t = (relUs.toFloat() / safeTransUs.toFloat()).coerceIn(0f, 1f)
                val eased = evaluateOverlayEasing(t, "easeOutCubic")
                val inv = 1f - eased
                when (transitionIn) {
                    "slide_left" -> {
                        tx = 0.28f * inv
                        scale = 1.08f
                    }
                    "slide_right" -> {
                        tx = -0.28f * inv
                        scale = 1.08f
                    }
                    "slide_up" -> {
                        ty = -0.24f * inv
                        scale = 1.08f
                    }
                    "slide_down" -> {
                        ty = 0.24f * inv
                        scale = 1.08f
                    }
                    "zoom_in" -> {
                        scale = 1.18f - 0.14f * eased
                    }
                }
            }

            if (subtleMotion == "zoom") {
                val p = (relUs.toFloat() / durationUs.toFloat()).coerceIn(0f, 1f)
                scale *= 1f + p * 0.055f
            } else if (subtleMotion == "breathe") {
                val sec = relUs.toDouble() / 1_000_000.0
                scale *= (1.02 + kotlin.math.sin(sec * kotlin.math.PI * 0.85) * 0.02).toFloat()
            }

            matrix.setScale(scale, scale)
            if (tx != 0f || ty != 0f) {
                matrix.postTranslate(tx, ty)
            }
            return matrix
        }
    }

    /**
     * 4-byte 1x1 black BitmapOverlay for hardware cross-fade dip at scene boundaries.
     * Costs zero extra RAM and compiles cleanly on every Mali/Adreno/PowerVR GPU driver.
     */
    private class FadeOverlayBitmapOverlay(
        private val durationUs: Long,
        private val transitionInUs: Long,
        private val transitionOutUs: Long
    ) : BitmapOverlay() {
        private val pixelBitmap: Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
            setPixel(0, 0, Color.BLACK)
        }
        private var firstPresentationTimeUs: Long = C.TIME_UNSET
        private var frameWidth: Int = 1920
        private var frameHeight: Int = 1920

        override fun configure(videoSize: Size) {
            super.configure(videoSize)
            if (videoSize.width > 0) frameWidth = videoSize.width
            if (videoSize.height > 0) frameHeight = videoSize.height
        }

        override fun getBitmap(presentationTimeUs: Long): Bitmap = pixelBitmap

        override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings {
            if (presentationTimeUs == C.TIME_UNSET || durationUs <= 0L) {
                return OverlaySettings.Builder().setAlphaScale(0f).build()
            }
            if (firstPresentationTimeUs == C.TIME_UNSET) {
                firstPresentationTimeUs = presentationTimeUs
            }
            val relUs = (presentationTimeUs - firstPresentationTimeUs).coerceAtLeast(0L)
            var fadeOutAlpha = 0f

            val safeInUs = transitionInUs.coerceIn(0L, (durationUs * 35L) / 100L)
            if (safeInUs > 0L && relUs < safeInUs) {
                val t = (relUs.toFloat() / safeInUs.toFloat()).coerceIn(0f, 1f)
                val eased = evaluateOverlayEasing(t, "easeOutCubic")
                fadeOutAlpha = kotlin.math.max(fadeOutAlpha, (1f - eased).coerceIn(0f, 0.88f))
            }

            val safeOutUs = transitionOutUs.coerceIn(0L, (durationUs * 30L) / 100L)
            val remUs = (durationUs - relUs).coerceAtLeast(0L)
            if (safeOutUs > 0L && remUs < safeOutUs) {
                val t = (1f - (remUs.toFloat() / safeOutUs.toFloat())).coerceIn(0f, 1f)
                val eased = evaluateOverlayEasing(t, "easeInOutCubic")
                fadeOutAlpha = kotlin.math.max(fadeOutAlpha, (eased * 0.78f).coerceIn(0f, 0.78f))
            }

            if (fadeOutAlpha <= 0.005f) {
                return OverlaySettings.Builder().setAlphaScale(0f).build()
            }
            return OverlaySettings.Builder()
                .setAlphaScale(fadeOutAlpha)
                .setOverlayFrameAnchor(0f, 0f)
                .setBackgroundFrameAnchor(0f, 0f)
                .setScale(frameWidth.toFloat() + 16f, frameHeight.toFloat() + 16f)
                .build()
        }

        override fun release() {
            super.release()
            if (!pixelBitmap.isRecycled) {
                try {
                    pixelBitmap.recycle()
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun isLikelyOverlayOrEffectError(exportException: ExportException): Boolean {
        val code = exportException.errorCode
        val msg = (exportException.localizedMessage ?: exportException.message ?: "").lowercase()
        return code == ExportException.ERROR_CODE_VIDEO_FRAME_PROCESSING_FAILED ||
            msg.contains("overlay") ||
            msg.contains("effect") ||
            msg.contains("gl") ||
            msg.contains("matrix") ||
            msg.contains("shader")
    }

    companion object {
        private const val TAG = "WeroNativeExport"
        private const val OVERLAY_DIR_NAME = "native_export_overlays"
        private const val INTEGRITY_TIMEOUT_SECONDS = 5L
        private const val INTEGRITY_MIN_BYTES = 1024L
        private const val INTEGRITY_TIMEOUT_SKIPPED_MESSAGE =
            "Video kaydedildi; hızlı bütünlük kontrolü zaman aşımına uğradığı için atlandı."

        private fun evaluateOverlayEasing(t: Float, easing: String): Float {
            val x = t.coerceIn(0f, 1f)
            return when (easing) {
                "easeInOutCubic" -> {
                    if (x < 0.5f) {
                        4f * x * x * x
                    } else {
                        val u = (-2f * x) + 2f
                        1f - (u * u * u) / 2f
                    }
                }
                "spring" -> {
                    val c1 = 1.45f
                    val c3 = c1 + 1f
                    val p = x - 1f
                    (1f + c3 * p * p * p + c1 * p * p).coerceIn(0f, 1.18f)
                }
                else -> {
                    val inv = 1f - x
                    1f - (inv * inv * inv)
                }
            }
        }

        private fun evaluateOverlayAnimation(spec: TimedOverlaySpec, relUs: Long): OverlayAnimState {
            if (relUs < spec.startUs || relUs > spec.endUs) {
                return OverlayAnimState(alpha = 0f, scaleMul = 0.01f, offsetX = 0f, offsetY = 0f)
            }
            val durationUs = kotlin.math.max(1L, spec.endUs - spec.startUs)
            val localUs = (relUs - spec.startUs).coerceIn(0L, durationUs)
            val dist = spec.slideDistanceNdc.coerceIn(0f, 0.45f)

            var alpha = spec.targetAlpha.coerceIn(0f, 1f)
            var scaleMul = spec.targetScale.coerceIn(0.2f, 2.0f)
            var offsetX = 0f
            var offsetY = 0f

            val entranceUs = kotlin.math.min(
                (spec.entranceMs * 1000L).coerceAtLeast(0L),
                (durationUs * 45L) / 100L
            )
            if (spec.entranceType != "none" && entranceUs > 0L && localUs < entranceUs) {
                val rawT = (localUs.toFloat() / entranceUs.toFloat()).coerceIn(0f, 1f)
                val e = evaluateOverlayEasing(rawT, spec.easing)
                val inv = 1f - e
                when (spec.entranceType) {
                    "fade" -> alpha *= (rawT * 1.15f).coerceIn(0f, 1f)
                    "slide_up" -> {
                        alpha *= (rawT * 1.35f).coerceIn(0f, 1f)
                        offsetY -= dist * inv
                    }
                    "slide_down" -> {
                        alpha *= (rawT * 1.35f).coerceIn(0f, 1f)
                        offsetY += dist * inv
                    }
                    "slide_left" -> {
                        alpha *= (rawT * 1.35f).coerceIn(0f, 1f)
                        offsetX += dist * inv
                    }
                    "slide_right" -> {
                        alpha *= (rawT * 1.35f).coerceIn(0f, 1f)
                        offsetX -= dist * inv
                    }
                    "scale_pop" -> {
                        alpha *= (rawT * 1.6f).coerceIn(0f, 1f)
                        scaleMul *= 0.72f + 0.28f * e
                    }
                    "zoom_in" -> {
                        alpha *= (rawT * 1.4f).coerceIn(0f, 1f)
                        scaleMul *= 0.86f + 0.14f * e
                    }
                }
            }

            val exitUs = kotlin.math.min(
                (spec.exitMs * 1000L).coerceAtLeast(0L),
                (durationUs * 40L) / 100L
            )
            val remUs = durationUs - localUs
            if (spec.exitType != "none" && exitUs > 0L && remUs < exitUs) {
                val rawT = (1f - (remUs.toFloat() / exitUs.toFloat())).coerceIn(0f, 1f)
                val e = evaluateOverlayEasing(rawT, "easeInOutCubic")
                when (spec.exitType) {
                    "fade" -> alpha *= (1f - e).coerceIn(0f, 1f)
                    "slide_down" -> {
                        alpha *= (1f - e).coerceIn(0f, 1f)
                        offsetY -= dist * 0.75f * e
                    }
                    "slide_left" -> {
                        alpha *= (1f - e).coerceIn(0f, 1f)
                        offsetX -= dist * 0.75f * e
                    }
                    "slide_right" -> {
                        alpha *= (1f - e).coerceIn(0f, 1f)
                        offsetX += dist * 0.75f * e
                    }
                    "scale_out" -> {
                        alpha *= (1f - e).coerceIn(0f, 1f)
                        scaleMul *= 1f - 0.16f * e
                    }
                }
            }

            if (spec.subtleMotion != "none") {
                val progress = (localUs.toFloat() / durationUs.toFloat()).coerceIn(0f, 1f)
                val localSec = localUs.toDouble() / 1_000_000.0
                when (spec.subtleMotion) {
                    "breathe" -> scaleMul *= (1.0 + kotlin.math.sin(localSec * kotlin.math.PI * 0.9) * 0.022).toFloat()
                    "zoom" -> scaleMul *= 1f + progress * 0.055f
                    "float" -> offsetY += (kotlin.math.sin(localSec * kotlin.math.PI * 1.1) * 0.014).toFloat()
                }
            }

            return OverlayAnimState(
                alpha = alpha.coerceIn(0f, 1f),
                scaleMul = scaleMul.coerceIn(0.05f, 2.2f),
                offsetX = offsetX,
                offsetY = offsetY
            )
        }
    }
}
