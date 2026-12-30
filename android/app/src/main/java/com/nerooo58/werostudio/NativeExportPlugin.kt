package com.nerooo58.werostudio

import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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
import androidx.media3.common.OverlaySettings
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.effect.TextureOverlay
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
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
import java.util.concurrent.atomic.AtomicBoolean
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

    private data class TimedOverlaySpec(
        val id: String,
        val file: File,
        val startUs: Long,
        val endUs: Long,
        val centerX: Float,
        val centerY: Float,
        val widthRatio: Float,
        val heightRatio: Float
    )

    private data class ActiveExportJob(
        val id: String,
        val transformer: Transformer,
        val progressRunnable: Runnable,
        val outputFile: File,
        val stagedInputFile: File?,
        val deleteInputAfter: Boolean,
        val overlaySessionId: String? = null,
        val overlayFiles: List<File> = emptyList(),
        val finished: AtomicBoolean = AtomicBoolean(false)
    )

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val stageSessions = ConcurrentHashMap<String, TempStageSession>()

    @Volatile
    private var activeExportJob: ActiveExportJob? = null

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
        mainHandler.post {
            val job = activeExportJob
            if (job == null) {
                call.resolve(JSObject().apply { put("cancelled", false) })
                return@post
            }
            if (job.finished.compareAndSet(false, true)) {
                mainHandler.removeCallbacks(job.progressRunnable)
                try {
                    job.transformer.cancel()
                } catch (_: Exception) {
                }
                activeExportJob = null
                executor.execute {
                    deleteFileQuietly(job.outputFile)
                    if (job.deleteInputAfter && job.stagedInputFile != null) {
                        deleteIfInsideStageDir(job.stagedInputFile)
                    }
                    cleanupJobOverlayFiles(job.overlaySessionId, job.overlayFiles)
                }
                call.resolve(JSObject().apply { put("cancelled", true) })
            } else {
                call.resolve(JSObject().apply { put("cancelled", false) })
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
        private val laneItems: List<TimedOverlaySpec>
    ) : BitmapOverlay() {

        private val emptyBitmap: Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        private var firstPresentationTimeUs: Long = C.TIME_UNSET
        private var frameWidth: Int = 0
        private var frameHeight: Int = 0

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
                return StaticOverlaySettings.Builder()
                    .setAlphaScale(0f)
                    .build()
            }

            val spec = laneItems[idx]
            // Media3 maps [-1, 1] NDC with y=+1 at TOP, y=-1 at BOTTOM
            val ndcX = (spec.centerX * 2f) - 1f
            val ndcY = 1f - (spec.centerY * 2f)

            var scaleX = 1f
            var scaleY = 1f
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
                scaleX = uniform
                scaleY = uniform
            }

            return StaticOverlaySettings.Builder()
                .setAlphaScale(1f)
                .setOverlayFrameAnchor(0f, 0f)
                .setBackgroundFrameAnchor(ndcX, ndcY)
                .setScale(scaleX, scaleY)
                .build()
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
        val playable: Boolean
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

    private fun emitProgressEvent(progress: Int, state: String, elapsedMs: Long) {
        val data = JSObject().apply {
            put("progress", progress)
            put("state", state)
            put("elapsedMs", elapsedMs)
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
     * Phase 5 lightweight MP4 integrity check:
     * 1) File exists, readable, size > 0
     * 2) MediaMetadataRetriever can open it and read valid duration/dimensions
     * 3) MediaExtractor verifies >= 1 video sample and non-decreasing timestamps (zero buffer copy)
     * 4) Output duration matches expectedDurationMs within tolerance
     */
    private fun verifyMp4Integrity(file: File, expectedDurationMs: Long): OutputIntegrityResult {
        if (!file.exists() || !file.canRead() || file.length() <= 0L) {
            return OutputIntegrityResult(
                valid = false,
                reasonCode = "file_missing_or_empty",
                message = "Çıktı MP4 dosyası bulunamadı veya boş.",
                durationMs = 0L,
                width = 0,
                height = 0,
                videoSamplesChecked = 0L,
                timestampsMonotonic = false,
                playable = false
            )
        }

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
            return OutputIntegrityResult(
                valid = false,
                reasonCode = "not_playable",
                message = "Çıktı MP4 oynatılabilir durumda doğrulanamadı (MediaMetadataRetriever).",
                durationMs = durationMs,
                width = width,
                height = height,
                videoSamplesChecked = 0L,
                timestampsMonotonic = false,
                playable = false
            )
        }

        var videoSamplesChecked = 0L
        var monotonic = true
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(file.absolutePath)
            var videoTrack = -1
            for (i in 0 until extractor.trackCount) {
                val fmt = extractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("video/")) {
                    videoTrack = i
                    break
                }
            }
            if (videoTrack < 0) {
                return OutputIntegrityResult(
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
            extractor.selectTrack(videoTrack)
            var lastPtsUs = -1L
            while (true) {
                val ptsUs = extractor.sampleTime
                if (ptsUs < 0L) break
                if (lastPtsUs >= 0L && ptsUs < lastPtsUs) {
                    monotonic = false
                    break
                }
                lastPtsUs = ptsUs
                videoSamplesChecked++
                if (!extractor.advance()) break
            }
        } catch (_: Exception) {
            return OutputIntegrityResult(
                valid = false,
                reasonCode = "not_playable",
                message = "Çıktı MP4 akışı MediaExtractor ile okunamadı.",
                durationMs = durationMs,
                width = width,
                height = height,
                videoSamplesChecked = videoSamplesChecked,
                timestampsMonotonic = false,
                playable = false
            )
        } finally {
            try {
                extractor.release()
            } catch (_: Exception) {
            }
        }

        if (videoSamplesChecked <= 0L) {
            return OutputIntegrityResult(
                valid = false,
                reasonCode = "not_playable",
                message = "Çıktı MP4 dosyasında oynatılabilir video karesi yok.",
                durationMs = durationMs,
                width = width,
                height = height,
                videoSamplesChecked = 0L,
                timestampsMonotonic = false,
                playable = false
            )
        }

        if (!monotonic) {
            return OutputIntegrityResult(
                valid = false,
                reasonCode = "timestamps_non_monotonic",
                message = "Video kare zaman damgaları sıralı değil (bozuk akış riski).",
                durationMs = durationMs,
                width = width,
                height = height,
                videoSamplesChecked = videoSamplesChecked,
                timestampsMonotonic = false,
                playable = true
            )
        }

        if (expectedDurationMs > 0L) {
            val toleranceMs = kotlin.math.max(1500L, expectedDurationMs * 12L / 100L)
            val diffMs = kotlin.math.abs(durationMs - expectedDurationMs)
            if (diffMs > toleranceMs) {
                return OutputIntegrityResult(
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

        return OutputIntegrityResult(
            valid = true,
            reasonCode = "ok",
            message = "Çıktı MP4 bütünlük doğrulamasından geçti.",
            durationMs = durationMs,
            width = width,
            height = height,
            videoSamplesChecked = videoSamplesChecked,
            timestampsMonotonic = true,
            playable = true
        )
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

    companion object {
        private const val TAG = "WeroNativeExport"
        private const val OVERLAY_DIR_NAME = "native_export_overlays"
    }
}
