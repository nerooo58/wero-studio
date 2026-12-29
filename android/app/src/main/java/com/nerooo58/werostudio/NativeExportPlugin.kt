package com.nerooo58.werostudio

import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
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
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.Presentation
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
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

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

    private data class ActiveExportJob(
        val id: String,
        val transformer: Transformer,
        val progressRunnable: Runnable,
        val outputFile: File,
        val stagedInputFile: File?,
        val deleteInputAfter: Boolean,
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

    private data class VideoProbeResult(
        val durationMs: Long,
        val width: Int,
        val height: Int,
        val fps: Float
    )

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
        saveToGallery: Boolean
    ) {
        val startedElapsedMs = SystemClock.elapsedRealtime()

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
                                val durationDiffMs = kotlin.math.abs(outputDurationMs - requestedDurationMs)

                                Log.i(
                                    TAG,
                                    "Phase1 completed in ${elapsedMs}ms | req=${requestedDurationMs}ms out=${outputDurationMs}ms diff=${durationDiffMs}ms size=${fileSizeBytes}B enc=${videoEncName.ifEmpty { "transmux/unknown" }} hw=$isHardwareEncoder"
                                )

                                val payload = JSObject().apply {
                                    put("elapsedMs", elapsedMs)
                                    put("requestedDurationMs", requestedDurationMs)
                                    put("outputDurationMs", outputDurationMs)
                                    put("durationDiffMs", durationDiffMs)
                                    put("fileSizeBytes", fileSizeBytes)
                                    put("outputWidth", if (outProbe.width > 0) outProbe.width else exportResult.width)
                                    put("outputHeight", if (outProbe.height > 0) outProbe.height else exportResult.height)
                                    put("videoEncoderName", videoEncName)
                                    put("audioEncoderName", audioEncName)
                                    put("isHardwareEncoder", isHardwareEncoder)
                                    put("usedFallback", usedFallback)
                                    put("savedToGallery", saveToGallery && savedNativeUri != null)
                                    put("nativeUri", savedNativeUri)
                                    put("savedLocation", savedLocation)
                                    put("progressSupported", progressSupported)
                                }
                                call.resolve(payload)
                            } catch (e: Exception) {
                                call.reject("Native test sonucu doğrulanamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
                            } finally {
                                deleteFileQuietly(outputFile)
                                if (deleteInputAfter && stagedInputFile != null) {
                                    deleteIfInsideStageDir(stagedInputFile)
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
                                Log.e(
                                    TAG,
                                    "Phase1 failed in ${elapsedMs}ms code=${exportException.errorCode} (${exportException.errorCodeName})",
                                    exportException
                                )
                                call.reject(formatExportExceptionMessage(exportException))
                            } finally {
                                deleteFileQuietly(outputFile)
                                if (deleteInputAfter && stagedInputFile != null) {
                                    deleteIfInsideStageDir(stagedInputFile)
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
                deleteInputAfter = deleteInputAfter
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
            }
            call.reject("Native dışa aktarma sırasında bellek doldu (OOM). 720p veya daha kısa kesit deneyin.")
        } catch (e: Exception) {
            activeExportJob = null
            executor.execute {
                deleteFileQuietly(outputFile)
                if (deleteInputAfter && stagedInputFile != null) {
                    deleteIfInsideStageDir(stagedInputFile)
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

    private fun cleanupOldFiles(dir: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        dir.listFiles()?.forEach { f ->
            if (f.isFile && f.lastModified() < cutoff) {
                deleteFileQuietly(f)
            }
        }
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
    }
}
