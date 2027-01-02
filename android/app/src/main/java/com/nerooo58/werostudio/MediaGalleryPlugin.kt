package com.nerooo58.werostudio

import android.content.ContentValues
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.WindowManager
import androidx.core.content.FileProvider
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
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Memory-safe, streaming MediaStore video writer for Android.
 * Accepts small fixed chunks over the Capacitor bridge and writes directly to
 * Movies/Wero Studio without ever holding the entire video or a giant Base64 string in RAM.
 */
@CapacitorPlugin(name = "MediaGallery")
class MediaGalleryPlugin : Plugin() {

    companion object {
        @Volatile
        private var keepScreenOnRequested: Boolean = false

        @JvmStatic
        fun isKeepScreenOnRequested(): Boolean = keepScreenOnRequested

        @JvmStatic
        fun applyKeepScreenOn(activity: android.app.Activity?, enabled: Boolean): Boolean {
            if (activity == null) return false
            return try {
                if (enabled) {
                    activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    activity.window.decorView.keepScreenOn = true
                } else {
                    activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    activity.window.decorView.keepScreenOn = false
                }
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    private data class StreamSession(
        val id: String,
        val fileName: String,
        val mimeType: String,
        val outputStream: OutputStream,
        val mediaStoreUri: Uri? = null,
        val targetFile: File? = null,
        val tempInputFile: File? = null,
        val savedLocation: String,
        var bytesWritten: Long = 0L
    )

    private val executor = Executors.newSingleThreadExecutor()
    private val sessions = ConcurrentHashMap<String, StreamSession>()

    @PluginMethod
    fun openVideoStream(call: PluginCall) {
        val rawName = call.getString("fileName") ?: "wero-studio-video.mp4"
        val safeName = sanitizeVideoFileName(rawName)
        val mimeType = normalizeVideoMimeType(call.getString("mimeType"), safeName)

        executor.execute {
            var openedStream: OutputStream? = null
            var pendingUri: Uri? = null
            var targetFile: File? = null
            var tempInputFile: File? = null
            var success = false

            try {
                val sessionId = UUID.randomUUID().toString()
                val savedLocation: String

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val resolver = context.contentResolver
                    val relativeDir = "${Environment.DIRECTORY_MOVIES}/Wero Studio"
                    val values = ContentValues().apply {
                        put(MediaStore.Video.Media.DISPLAY_NAME, safeName)
                        put(MediaStore.Video.Media.MIME_TYPE, mimeType)
                        put(MediaStore.Video.Media.RELATIVE_PATH, relativeDir)
                        put(MediaStore.Video.Media.IS_PENDING, 1)
                    }

                    pendingUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                        ?: throw IllegalStateException("Galeri kaydı oluşturulamadı (MediaStore null döndü).")

                    savedLocation = "Galeri/Movies/Wero Studio/$safeName"
                } else {
                    val publicMovies = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
                    val publicDir = File(publicMovies, "Wero Studio")
                    val chosenDir = if (ensureWritableDir(publicDir)) {
                        savedLocation = "Galeri/Movies/Wero Studio/$safeName"
                        publicDir
                    } else {
                        val fallbackExternal = context.getExternalFilesDir(Environment.DIRECTORY_MOVIES)
                        val appMoviesDir = if (fallbackExternal != null) File(fallbackExternal, "Wero Studio") else null
                        if (appMoviesDir != null && ensureWritableDir(appMoviesDir)) {
                            savedLocation = "Uygulama Filmleri/Wero Studio/$safeName"
                            appMoviesDir
                        } else {
                            val cacheExports = File(context.cacheDir, "exports")
                            if (!ensureWritableDir(cacheExports)) {
                                throw IllegalStateException("Depolama klasörü oluşturulamadı.")
                            }
                            savedLocation = "Önbellek/exports/$safeName"
                            cacheExports
                        }
                    }

                    targetFile = resolveUniqueFile(chosenDir, safeName)
                }

                // Buffer incoming chunks in a local cache temp file so finishVideoStream
                // can remux fragmented MP4 into a standard MP4 (MediaExtractor + MediaMuxer)
                // without re-encoding or holding the full video in RAM.
                val tmpDir = File(context.cacheDir, "exports_tmp")
                if (!ensureWritableDir(tmpDir)) {
                    throw IllegalStateException("Geçici video önbellek klasörü oluşturulamadı.")
                }
                tempInputFile = File(tmpDir, "raw_${sessionId}.mp4")
                openedStream = BufferedOutputStream(FileOutputStream(tempInputFile, false), 64 * 1024)

                val session = StreamSession(
                    id = sessionId,
                    fileName = targetFile?.name ?: safeName,
                    mimeType = mimeType,
                    outputStream = openedStream,
                    mediaStoreUri = pendingUri,
                    targetFile = targetFile,
                    tempInputFile = tempInputFile,
                    savedLocation = savedLocation
                )
                sessions[sessionId] = session
                success = true

                val ret = JSObject().apply {
                    put("sessionId", sessionId)
                }
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject("Video kaydı başlatılamadı: ${e.localizedMessage ?: "Depolama erişim hatası"}")
            } finally {
                if (!success) {
                    closeQuietly(openedStream)
                    deleteFileQuietly(tempInputFile)
                    if (pendingUri != null) {
                        deleteMediaStoreRowQuietly(pendingUri)
                    }
                    deleteFileQuietly(targetFile)
                }
            }
        }
    }

    @PluginMethod
    fun writeVideoChunk(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val chunkBase64 = call.getString("data")

        if (sessionId.isEmpty() || chunkBase64.isNullOrEmpty()) {
            call.reject("Geçersiz video veri parçası.")
            return
        }

        executor.execute {
            val session = sessions[sessionId]
            if (session == null) {
                call.reject("Video kayıt oturumu bulunamadı veya kapatıldı.")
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
                cleanupSession(sessionId, deleteIncomplete = true)
                val detail = e.localizedMessage?.takeIf { it.isNotBlank() } ?: "Yazma hatası"
                call.reject("Video cihaz galerisine yazılamadı (depolama dolu olabilir): $detail")
            }
        }
    }

    @PluginMethod
    fun finishVideoStream(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        if (sessionId.isEmpty()) {
            call.reject("Kayıt oturumu kimliği eksik.")
            return
        }

        executor.execute {
            val session = sessions.remove(sessionId)
            if (session == null) {
                call.reject("Video kayıt oturumu bulunamadı.")
                return@execute
            }

            var finalized = false
            var tempRemuxFile: File? = null
            val tempInputFile = session.tempInputFile
            try {
                session.outputStream.flush()
                closeQuietly(session.outputStream)

                if (session.bytesWritten <= 0L) {
                    throw IllegalStateException("Video içeriği boş olduğu için kaydedilmedi.")
                }

                var fileToPublish: File? = tempInputFile
                var remuxed = false
                var remuxError: String? = null
                var remuxStatus = "skipped"

                if (tempInputFile != null && tempInputFile.exists() && tempInputFile.length() > 0L) {
                    val isMp4 = session.mimeType == "video/mp4" || session.fileName.lowercase().endsWith(".mp4")
                    if (isMp4) {
                        val tmpDir = tempInputFile.parentFile ?: File(context.cacheDir, "exports_tmp")
                        ensureWritableDir(tmpDir)
                        tempRemuxFile = File(tmpDir, "muxed_${session.id}.mp4")
                        try {
                            remuxFragmentedMp4(tempInputFile, tempRemuxFile)
                            if (tempRemuxFile.exists() && tempRemuxFile.length() > 0L) {
                                fileToPublish = tempRemuxFile
                                remuxed = true
                                remuxStatus = "ok"
                                CrashLogManager.addBreadcrumb(
                                    "EXPORT",
                                    "MP4 remux tamamlandı: ${tempInputFile.length()} B -> ${tempRemuxFile.length()} B"
                                )
                            } else {
                                remuxStatus = "failed"
                                remuxError = "Remux çıktı dosyası boş oluştu."
                                CrashLogManager.addBreadcrumb("EXPORT", "MP4 remux başarısız: $remuxError")
                            }
                        } catch (remuxEx: Exception) {
                            remuxStatus = "failed"
                            remuxError = remuxEx.localizedMessage?.takeIf { it.isNotBlank() }
                                ?: remuxEx.javaClass.simpleName
                            CrashLogManager.addBreadcrumb(
                                "EXPORT",
                                "MP4 remux başarısız, orijinal dosya korunuyor: $remuxError"
                            )
                            deleteFileQuietly(tempRemuxFile)
                            fileToPublish = tempInputFile
                        }
                    }
                }

                if (fileToPublish == null || !fileToPublish.exists() || fileToPublish.length() <= 0L) {
                    throw IllegalStateException("Yayınlanacak video dosyası bulunamadı veya boş.")
                }

                val finalBytesWritten = fileToPublish.length()
                val resultUriString: String
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && session.mediaStoreUri != null) {
                    val resolver = context.contentResolver
                    val rawOut = resolver.openOutputStream(session.mediaStoreUri, "w")
                        ?: throw IllegalStateException("Galeri yazma akışı açılamadı.")
                    copyFileToStream(fileToPublish, rawOut)
                    val values = ContentValues().apply {
                        put(MediaStore.Video.Media.IS_PENDING, 0)
                        put(MediaStore.Video.Media.SIZE, finalBytesWritten)
                    }
                    resolver.update(session.mediaStoreUri, values, null, null)
                    resultUriString = session.mediaStoreUri.toString()
                } else if (session.targetFile != null) {
                    val file = session.targetFile
                    copyFileToStream(fileToPublish, FileOutputStream(file, false))
                    try {
                        MediaScannerConnection.scanFile(
                            context,
                            arrayOf(file.absolutePath),
                            arrayOf(session.mimeType),
                            null
                        )
                    } catch (_: Exception) {
                    }
                    resultUriString = try {
                        FileProvider.getUriForFile(
                            context,
                            "${context.packageName}.fileprovider",
                            file
                        ).toString()
                    } catch (_: Exception) {
                        Uri.fromFile(file).toString()
                    }
                } else {
                    throw IllegalStateException("Video hedef konumu bulunamadı.")
                }

                finalized = true
                val ret = JSObject().apply {
                    put("uri", resultUriString)
                    put("savedLocation", session.savedLocation)
                    put("bytesWritten", finalBytesWritten)
                    put("remuxed", remuxed)
                    put("remuxStatus", remuxStatus)
                    if (remuxError != null) {
                        put("remuxError", remuxError)
                    }
                }
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject("Video kaydı tamamlanamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                closeQuietly(session.outputStream)
                deleteFileQuietly(tempRemuxFile)
                deleteFileQuietly(tempInputFile)
                if (!finalized) {
                    if (session.mediaStoreUri != null) {
                        deleteMediaStoreRowQuietly(session.mediaStoreUri)
                    }
                    deleteFileQuietly(session.targetFile)
                }
            }
        }
    }

    @PluginMethod
    fun abortVideoStream(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        executor.execute {
            if (sessionId.isNotEmpty()) {
                cleanupSession(sessionId, deleteIncomplete = true)
            }
            call.resolve(JSObject().apply { put("aborted", true) })
        }
    }

    @PluginMethod
    fun openImageStream(call: PluginCall) {
        val rawName = call.getString("fileName") ?: "wero-studio-kapak.jpg"
        val safeName = sanitizeImageFileName(rawName)
        val mimeType = normalizeImageMimeType(call.getString("mimeType"), safeName)

        executor.execute {
            var openedStream: OutputStream? = null
            var pendingUri: Uri? = null
            var targetFile: File? = null
            var success = false

            try {
                val sessionId = UUID.randomUUID().toString()
                val savedLocation: String

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val resolver = context.contentResolver
                    val relativeDir = "${Environment.DIRECTORY_PICTURES}/Wero Studio"
                    val values = ContentValues().apply {
                        put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                        put(MediaStore.Images.Media.MIME_TYPE, mimeType)
                        put(MediaStore.Images.Media.RELATIVE_PATH, relativeDir)
                        put(MediaStore.Images.Media.IS_PENDING, 1)
                    }

                    val mediaUri = try {
                        resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                    } catch (sec: SecurityException) {
                        CrashLogManager.addBreadcrumb("THUMBNAIL", "MediaStore izin reddi, uygulama klasörüne düşülüyor: ${sec.message}")
                        null
                    } catch (msErr: Exception) {
                        CrashLogManager.addBreadcrumb("THUMBNAIL", "MediaStore insert hatası, uygulama klasörüne düşülüyor: ${msErr.message}")
                        null
                    }

                    if (mediaUri != null) {
                        val rawOut = resolver.openOutputStream(mediaUri, "w")
                        if (rawOut != null) {
                            pendingUri = mediaUri
                            openedStream = BufferedOutputStream(rawOut, 64 * 1024)
                            savedLocation = "Galeri/Pictures/Wero Studio/$safeName"
                        } else {
                            deleteMediaStoreRowQuietly(mediaUri)
                            val fallbackDir = resolveFallbackImageDir()
                            targetFile = resolveUniqueFile(fallbackDir.first, safeName)
                            openedStream = BufferedOutputStream(FileOutputStream(targetFile, false), 64 * 1024)
                            savedLocation = "${fallbackDir.second}/${targetFile.name}"
                        }
                    } else {
                        val fallbackDir = resolveFallbackImageDir()
                        targetFile = resolveUniqueFile(fallbackDir.first, safeName)
                        openedStream = BufferedOutputStream(FileOutputStream(targetFile, false), 64 * 1024)
                        savedLocation = "${fallbackDir.second}/${targetFile.name}"
                    }
                } else {
                    val publicPictures = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
                    val publicDir = File(publicPictures, "Wero Studio")
                    val chosenDir = if (ensureWritableDir(publicDir)) {
                        savedLocation = "Galeri/Pictures/Wero Studio/$safeName"
                        publicDir
                    } else {
                        val fallbackExternal = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)
                        val appPicsDir = if (fallbackExternal != null) File(fallbackExternal, "Wero Studio") else null
                        if (appPicsDir != null && ensureWritableDir(appPicsDir)) {
                            savedLocation = "Uygulama Görselleri/Wero Studio/$safeName"
                            appPicsDir
                        } else {
                            val cacheExports = File(context.cacheDir, "exports")
                            if (!ensureWritableDir(cacheExports)) {
                                throw IllegalStateException("Depolama klasörü oluşturulamadı.")
                            }
                            savedLocation = "Önbellek/exports/$safeName"
                            cacheExports
                        }
                    }

                    targetFile = resolveUniqueFile(chosenDir, safeName)
                    openedStream = BufferedOutputStream(FileOutputStream(targetFile, false), 64 * 1024)
                }

                val session = StreamSession(
                    id = sessionId,
                    fileName = targetFile?.name ?: safeName,
                    mimeType = mimeType,
                    outputStream = openedStream,
                    mediaStoreUri = pendingUri,
                    targetFile = targetFile,
                    savedLocation = savedLocation
                )
                sessions[sessionId] = session
                success = true

                val ret = JSObject().apply {
                    put("sessionId", sessionId)
                }
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject("Görsel kaydı başlatılamadı: ${e.localizedMessage ?: "Depolama erişim hatası"}")
            } finally {
                if (!success) {
                    closeQuietly(openedStream)
                    if (pendingUri != null) {
                        deleteMediaStoreRowQuietly(pendingUri)
                    }
                    if (targetFile != null && targetFile.exists()) {
                        try {
                            targetFile.delete()
                        } catch (_: Exception) {
                        }
                    }
                }
            }
        }
    }

    @PluginMethod
    fun writeImageChunk(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        val chunkBase64 = call.getString("data")

        if (sessionId.isEmpty() || chunkBase64.isNullOrEmpty()) {
            call.reject("Geçersiz görsel veri parçası.")
            return
        }

        executor.execute {
            val session = sessions[sessionId]
            if (session == null) {
                call.reject("Görsel kayıt oturumu bulunamadı veya kapatıldı.")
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
                cleanupSession(sessionId, deleteIncomplete = true)
                val detail = e.localizedMessage?.takeIf { it.isNotBlank() } ?: "Yazma hatası"
                call.reject("Görsel cihaz galerisine yazılamadı (depolama dolu olabilir): $detail")
            }
        }
    }

    @PluginMethod
    fun finishImageStream(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        if (sessionId.isEmpty()) {
            call.reject("Kayıt oturumu kimliği eksik.")
            return
        }

        executor.execute {
            val session = sessions.remove(sessionId)
            if (session == null) {
                call.reject("Görsel kayıt oturumu bulunamadı.")
                return@execute
            }

            var finalized = false
            try {
                session.outputStream.flush()
                closeQuietly(session.outputStream)

                if (session.bytesWritten <= 0L) {
                    throw IllegalStateException("Görsel içeriği boş olduğu için kaydedilmedi.")
                }

                val resultUriString: String
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && session.mediaStoreUri != null) {
                    val values = ContentValues().apply {
                        put(MediaStore.Images.Media.IS_PENDING, 0)
                    }
                    context.contentResolver.update(session.mediaStoreUri, values, null, null)
                    resultUriString = session.mediaStoreUri.toString()
                } else if (session.targetFile != null) {
                    val file = session.targetFile
                    try {
                        MediaScannerConnection.scanFile(
                            context,
                            arrayOf(file.absolutePath),
                            arrayOf(session.mimeType),
                            null
                        )
                    } catch (_: Exception) {
                    }
                    resultUriString = try {
                        FileProvider.getUriForFile(
                            context,
                            "${context.packageName}.fileprovider",
                            file
                        ).toString()
                    } catch (_: Exception) {
                        Uri.fromFile(file).toString()
                    }
                } else {
                    throw IllegalStateException("Görsel hedef konumu bulunamadı.")
                }

                finalized = true
                CrashLogManager.addBreadcrumb("THUMBNAIL", "Kapak kaydedildi: ${session.savedLocation} (${session.bytesWritten} B)")
                val ret = JSObject().apply {
                    put("uri", resultUriString)
                    put("savedLocation", session.savedLocation)
                    put("bytesWritten", session.bytesWritten)
                }
                call.resolve(ret)
            } catch (e: Exception) {
                CrashLogManager.addBreadcrumb("THUMBNAIL", "Kapak kayıt hatası: ${e.message}")
                call.reject("Görsel kaydı tamamlanamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                closeQuietly(session.outputStream)
                if (!finalized) {
                    if (session.mediaStoreUri != null) {
                        deleteMediaStoreRowQuietly(session.mediaStoreUri)
                    }
                    if (session.targetFile != null && session.targetFile.exists()) {
                        try {
                            session.targetFile.delete()
                        } catch (_: Exception) {
                        }
                    }
                }
            }
        }
    }

    @PluginMethod
    fun abortImageStream(call: PluginCall) {
        val sessionId = call.getString("sessionId")?.trim().orEmpty()
        executor.execute {
            if (sessionId.isNotEmpty()) {
                cleanupSession(sessionId, deleteIncomplete = true)
            }
            call.resolve(JSObject().apply { put("aborted", true) })
        }
    }

    @PluginMethod
    fun setKeepScreenOn(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        keepScreenOnRequested = enabled
        val act = activity
        if (act == null) {
            call.resolve(JSObject().apply { put("active", false) })
            return
        }
        act.runOnUiThread {
            val applied = applyKeepScreenOn(act, enabled)
            call.resolve(JSObject().apply { put("active", applied && enabled) })
        }
    }

    override fun handleOnResume() {
        super.handleOnResume()
        if (keepScreenOnRequested) {
            val act = activity ?: return
            act.runOnUiThread {
                if (keepScreenOnRequested) {
                    applyKeepScreenOn(act, true)
                }
            }
        }
    }

    override fun handleOnDestroy() {
        keepScreenOnRequested = false
        val act = activity
        if (act != null) {
            act.runOnUiThread {
                applyKeepScreenOn(act, false)
            }
        }
        val activeIds = sessions.keys.toList()
        for (id in activeIds) {
            cleanupSession(id, deleteIncomplete = true)
        }
        executor.shutdownNow()
        super.handleOnDestroy()
    }

    private fun cleanupSession(sessionId: String, deleteIncomplete: Boolean) {
        val session = sessions.remove(sessionId) ?: return
        try {
            closeQuietly(session.outputStream)
        } finally {
            deleteFileQuietly(session.tempInputFile)
            if (deleteIncomplete) {
                if (session.mediaStoreUri != null) {
                    deleteMediaStoreRowQuietly(session.mediaStoreUri)
                }
                deleteFileQuietly(session.targetFile)
            }
        }
    }

    /**
     * Remuxes a fragmented MP4 into a standard non-fragmented MP4 using MediaExtractor + MediaMuxer
     * with ZERO re-encoding so Android Gallery reads accurate duration metadata (fixing 00:00).
     */
    private fun remuxFragmentedMp4(inputFile: File, outputFile: File) {
        val extractor = MediaExtractor()
        var muxer: MediaMuxer? = null
        var muxerStarted = false
        try {
            extractor.setDataSource(inputFile.absolutePath)
            val trackCount = extractor.trackCount
            if (trackCount <= 0) {
                throw IllegalStateException("Giriş MP4 dosyasında iz (track) bulunamadı.")
            }

            muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val trackIndexMap = HashMap<Int, Int>()
            val lastPtsByTrack = HashMap<Int, Long>()
            var maxBufferSize = 256 * 1024
            var orientationHint = 0
            var hasVideoTrack = false

            for (i in 0 until trackCount) {
                val format = extractor.getTrackFormat(i)
                val mime = format.getString(MediaFormat.KEY_MIME).orEmpty()
                if (!mime.startsWith("video/") && !mime.startsWith("audio/")) continue

                if (mime.startsWith("video/")) {
                    hasVideoTrack = true
                    if (format.containsKey(MediaFormat.KEY_ROTATION)) {
                        try {
                            orientationHint = format.getInteger(MediaFormat.KEY_ROTATION)
                        } catch (_: Exception) {
                        }
                    }
                }
                if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    try {
                        val trackMax = format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE)
                        if (trackMax > maxBufferSize) {
                            maxBufferSize = trackMax
                        }
                    } catch (_: Exception) {
                    }
                }

                val dstIndex = muxer.addTrack(format)
                trackIndexMap[i] = dstIndex
                extractor.selectTrack(i)
            }

            if (!hasVideoTrack || trackIndexMap.isEmpty()) {
                throw IllegalStateException("Remux için uygun video izi bulunamadı.")
            }

            if (orientationHint != 0) {
                muxer.setOrientationHint(orientationHint)
            }

            val safeBufSize = maxBufferSize.coerceIn(64 * 1024, 4 * 1024 * 1024)
            val buffer = ByteBuffer.allocateDirect(safeBufSize)
            val bufferInfo = MediaCodec.BufferInfo()

            muxer.start()
            muxerStarted = true

            while (true) {
                buffer.clear()
                val sampleSize = extractor.readSampleData(buffer, 0)
                if (sampleSize < 0) break

                val srcTrack = extractor.sampleTrackIndex
                val dstTrack = trackIndexMap[srcTrack]
                if (dstTrack == null) {
                    if (!extractor.advance()) break
                    continue
                }

                val rawPtsUs = extractor.sampleTime.coerceAtLeast(0L)
                val prevPtsUs = lastPtsByTrack[dstTrack]
                val safePtsUs = if (prevPtsUs != null && rawPtsUs < prevPtsUs) prevPtsUs + 1L else rawPtsUs
                lastPtsByTrack[dstTrack] = safePtsUs

                val extractorFlags = extractor.sampleFlags
                var muxerFlags = 0
                if ((extractorFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                    muxerFlags = muxerFlags or MediaCodec.BUFFER_FLAG_KEY_FRAME
                }

                bufferInfo.offset = 0
                bufferInfo.size = sampleSize
                bufferInfo.presentationTimeUs = safePtsUs
                bufferInfo.flags = muxerFlags

                muxer.writeSampleData(dstTrack, buffer, bufferInfo)
                if (!extractor.advance()) break
            }
        } finally {
            try {
                if (muxerStarted) {
                    muxer?.stop()
                }
            } catch (_: Exception) {
            }
            try {
                muxer?.release()
            } catch (_: Exception) {
            }
            try {
                extractor.release()
            } catch (_: Exception) {
            }
        }
    }

    private fun copyFileToStream(source: File, destination: OutputStream) {
        BufferedInputStream(FileInputStream(source), 64 * 1024).use { input ->
            BufferedOutputStream(destination, 64 * 1024).use { output ->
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

    private fun deleteFileQuietly(file: File?) {
        if (file == null) return
        try {
            if (file.exists()) {
                file.delete()
            }
        } catch (_: Exception) {
        }
    }

    private fun closeQuietly(stream: OutputStream?) {
        if (stream == null) return
        try {
            stream.close()
        } catch (_: Exception) {
        }
    }

    private fun deleteMediaStoreRowQuietly(uri: Uri) {
        try {
            context.contentResolver.delete(uri, null, null)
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

    private fun resolveFallbackImageDir(): Pair<File, String> {
        val fallbackExternal = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)
        val appPicsDir = if (fallbackExternal != null) File(fallbackExternal, "Wero Studio") else null
        if (appPicsDir != null && ensureWritableDir(appPicsDir)) {
            return appPicsDir to "Uygulama Görselleri/Wero Studio"
        }
        val cacheExports = File(context.cacheDir, "exports")
        if (!ensureWritableDir(cacheExports)) {
            throw IllegalStateException("Depolama klasörü oluşturulamadı.")
        }
        return cacheExports to "Önbellek/exports"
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
            cleaned.isBlank() || cleaned == "." || cleaned == ".." -> "wero-studio-${System.currentTimeMillis()}.mp4"
            hasValidExt -> cleaned
            else -> "$cleaned.mp4"
        }
    }

    private fun normalizeVideoMimeType(rawMime: String?, fileName: String): String {
        val clean = rawMime?.substringBefore(';')?.trim()?.lowercase().orEmpty()
        if (clean.startsWith("video/")) return clean
        val lowerName = fileName.lowercase()
        return when {
            lowerName.endsWith(".webm") -> "video/webm"
            lowerName.endsWith(".mov") -> "video/quicktime"
            lowerName.endsWith(".mkv") -> "video/x-matroska"
            else -> "video/mp4"
        }
    }

    private fun sanitizeImageFileName(rawName: String): String {
        val leaf = rawName.substringAfterLast('/').substringAfterLast('\\')
        val cleaned = leaf.replace(Regex("[^a-zA-Z0-9._-]"), "_").trim('_', '.')
        val lower = cleaned.lowercase()
        val hasValidExt = lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png") || lower.endsWith(".webp")
        return when {
            cleaned.isBlank() || cleaned == "." || cleaned == ".." -> "wero-studio-kapak-${System.currentTimeMillis()}.jpg"
            hasValidExt -> cleaned
            else -> "$cleaned.jpg"
        }
    }

    private fun normalizeImageMimeType(rawMime: String?, fileName: String): String {
        val clean = rawMime?.substringBefore(';')?.trim()?.lowercase().orEmpty()
        if (clean == "image/jpeg" || clean == "image/png" || clean == "image/webp") return clean
        val lowerName = fileName.lowercase()
        return when {
            lowerName.endsWith(".png") -> "image/png"
            lowerName.endsWith(".webp") -> "image/webp"
            else -> "image/jpeg"
        }
    }
}
