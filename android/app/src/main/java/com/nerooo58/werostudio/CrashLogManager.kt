package com.nerooo58.werostudio

import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicBoolean

object CrashLogManager {

    private const val TAG = "WeroCrashLog"
    private const val LOGS_SUBDIR = "WeroStudio-Logs"
    private const val MAX_BREADCRUMBS = 50
    private const val MB = 1024L * 1024L

    data class SavedLogResult(
        val fileName: String,
        val savedLocation: String,
        val uri: String?
    )

    private val installed = AtomicBoolean(false)
    private val handlingCrash = AtomicBoolean(false)
    private var previousHandler: Thread.UncaughtExceptionHandler? = null

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var lastOperationType: String = "idle"

    @Volatile
    private var lastStepLabel: String = "Uygulama hazır"

    @Volatile
    private var lastStepDetail: String = ""

    @Volatile
    private var lastStepUpdatedAtMs: Long = System.currentTimeMillis()

    @Volatile
    private var activeExportRoute: String = "none"

    @Volatile
    private var activeExportResolution: String = ""

    @Volatile
    private var activeExportSubStage: String = ""

    private val breadcrumbLock = Any()
    private val breadcrumbs = ArrayDeque<String>(MAX_BREADCRUMBS)

    @JvmStatic
    fun installUncaughtHandler(context: Context) {
        val safeAppContext = context.applicationContext ?: context
        appContext = safeAppContext
        if (!installed.compareAndSet(false, true)) {
            return
        }
        previousHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            handleUncaughtException(safeAppContext, thread, throwable)
        }
        addBreadcrumb("SYSTEM", "UncaughtExceptionHandler kuruldu")
    }

    @JvmStatic
    fun updateLastStep(operationType: String, step: String, detail: String = "") {
        val safeOp = sanitizeSensitiveText(operationType).take(40).ifBlank { "general" }
        val safeStep = sanitizeSensitiveText(step).take(220).ifBlank { "Belirsiz adım" }
        val safeDetail = sanitizeSensitiveText(detail).take(260)
        lastOperationType = safeOp
        lastStepLabel = safeStep
        lastStepDetail = safeDetail
        lastStepUpdatedAtMs = System.currentTimeMillis()
        val combined = if (safeDetail.isNotEmpty()) "$safeStep ($safeDetail)" else safeStep
        addBreadcrumb(safeOp.uppercase(Locale.US), combined)
    }

    @JvmStatic
    fun setExportContext(route: String, resolution: String, subStage: String) {
        val safeRoute = sanitizeSensitiveText(route).take(48).ifBlank { "none" }
        val safeRes = sanitizeSensitiveText(resolution).take(48)
        val safeStage = sanitizeSensitiveText(subStage).take(220)
        activeExportRoute = safeRoute
        activeExportResolution = safeRes
        activeExportSubStage = safeStage
        if (safeStage.isNotBlank()) {
            val detail = listOf(safeRoute, safeRes).filter { it.isNotBlank() }.joinToString(" · ")
            updateLastStep("export", safeStage, detail)
        }
    }

    @JvmStatic
    fun addBreadcrumb(tag: String, message: String) {
        val cleanTag = sanitizeSensitiveText(tag).take(24).ifBlank { "APP" }
        val cleanMsg = sanitizeSensitiveText(message).take(300)
        if (cleanMsg.isBlank()) return
        val ts = SimpleDateFormat("HH:mm:ss.SSS", Locale.US).format(Date())
        val line = "[$ts][$cleanTag] $cleanMsg"
        synchronized(breadcrumbLock) {
            if (breadcrumbs.size >= MAX_BREADCRUMBS) {
                breadcrumbs.removeFirst()
            }
            breadcrumbs.addLast(line)
        }
    }

    @JvmStatic
    fun getBreadcrumbsSnapshot(): List<String> {
        synchronized(breadcrumbLock) {
            return breadcrumbs.toList()
        }
    }

    @JvmStatic
    fun getLastStepSummary(): String {
        val ageSec = ((System.currentTimeMillis() - lastStepUpdatedAtMs).coerceAtLeast(0L)) / 1000.0
        val base = "[$lastOperationType] $lastStepLabel"
        val withDetail = if (lastStepDetail.isNotBlank()) "$base — $lastStepDetail" else base
        return "$withDetail (${String.format(Locale.US, "%.1f", ageSec)} sn önce)"
    }

    private fun handleUncaughtException(context: Context, thread: Thread, throwable: Throwable) {
        if (handlingCrash.compareAndSet(false, true)) {
            try {
                val report = buildReport(
                    context = context,
                    title = "Wero Studio Otomatik Çökme Raporu",
                    reason = "Yakalanmamış ${throwable::class.java.name}: ${throwable.message ?: "Detay yok"}",
                    threadName = "${thread.name} (id=${thread.id})",
                    stackTrace = Log.getStackTraceString(throwable),
                    extraJsLines = emptyList()
                )
                val saved = writeTextLogToDownloads(
                    context = context,
                    prefix = "wero-crash",
                    rawContent = report
                )
                Log.e(TAG, "Çökme raporu kaydedildi: ${saved.savedLocation}")
            } catch (writeErr: Throwable) {
                Log.e(TAG, "Çökme raporu diske yazılamadı: ${writeErr.message}")
            }
        }

        val prev = previousHandler
        if (prev != null) {
            prev.uncaughtException(thread, throwable)
        } else {
            android.os.Process.killProcess(android.os.Process.myPid())
            System.exit(10)
        }
    }

    @JvmStatic
    fun buildReport(
        context: Context,
        title: String,
        reason: String,
        threadName: String? = null,
        stackTrace: String? = null,
        extraJsLines: List<String> = emptyList(),
        jsLastStep: String? = null,
        jsMemorySummary: String? = null
    ): String {
        val now = Date()
        val localFmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS Z", Locale.US)
        val utcFmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }

        val sb = StringBuilder(4096)
        sb.appendLine("============================================================")
        sb.appendLine(sanitizeSensitiveText(title))
        sb.appendLine("============================================================")
        sb.appendLine("Tarih (Yerel): ${localFmt.format(now)}")
        sb.appendLine("Tarih (UTC)  : ${utcFmt.format(now)}")
        sb.appendLine()

        val pkgInfo = readPackageInfo(context)
        val versionName = pkgInfo?.versionName ?: "bilinmiyor"
        val versionCode = if (pkgInfo != null) getVersionCodeCompat(pkgInfo) else -1L
        sb.appendLine("--- Uygulama & Cihaz ---")
        sb.appendLine("Uygulama     : Wero Studio (${context.packageName})")
        sb.appendLine("Sürüm        : v$versionName (versionCode $versionCode)")
        sb.appendLine("Cihaz        : ${Build.MANUFACTURER} ${Build.BRAND} ${Build.MODEL} (${Build.DEVICE})")
        sb.appendLine("Android      : ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})")
        sb.appendLine("ABI          : ${(Build.SUPPORTED_ABIS ?: emptyArray()).joinToString(", ")}")
        sb.appendLine()

        sb.appendLine("--- Bellek & Depolama ---")
        sb.appendLine(collectMemorySummary(context))
        if (!jsMemorySummary.isNullOrBlank()) {
            sb.appendLine("WebView JS   : ${sanitizeSensitiveText(jsMemorySummary)}")
        }
        sb.appendLine()

        sb.appendLine("--- Çalışma Durumu & Son Adım ---")
        sb.appendLine("Neden        : ${sanitizeSensitiveText(reason)}")
        if (!threadName.isNullOrBlank()) {
            sb.appendLine("Thread       : ${sanitizeSensitiveText(threadName)}")
        }
        sb.appendLine("Native Adım  : ${sanitizeSensitiveText(getLastStepSummary())}")
        if (activeExportRoute != "none" || activeExportResolution.isNotBlank() || activeExportSubStage.isNotBlank()) {
            sb.appendLine("Export Yolu  : ${sanitizeSensitiveText(activeExportRoute)}")
            if (activeExportResolution.isNotBlank()) {
                sb.appendLine("Export Çıktı : ${sanitizeSensitiveText(activeExportResolution)}")
            }
            if (activeExportSubStage.isNotBlank()) {
                sb.appendLine("Alt Aşama    : ${sanitizeSensitiveText(activeExportSubStage)}")
            }
        }
        if (!jsLastStep.isNullOrBlank()) {
            sb.appendLine("JS Son Adım  : ${sanitizeSensitiveText(jsLastStep)}")
        }
        sb.appendLine()

        val nativeCrumbs = getBreadcrumbsSnapshot()
        if (nativeCrumbs.isNotEmpty()) {
            sb.appendLine("--- Native Son İzler (${nativeCrumbs.size}) ---")
            for (line in nativeCrumbs) {
                sb.appendLine(sanitizeSensitiveText(line))
            }
            sb.appendLine()
        }

        if (!stackTrace.isNullOrBlank()) {
            sb.appendLine("--- Tam Stack Trace ---")
            sb.appendLine(sanitizeSensitiveText(stackTrace.trimEnd()))
            sb.appendLine()
        }

        if (extraJsLines.isNotEmpty()) {
            sb.appendLine("--- JS Olay Tamponu (Son ${extraJsLines.size} Satır) ---")
            for (line in extraJsLines) {
                sb.appendLine(sanitizeSensitiveText(line))
            }
            sb.appendLine()
        }

        return sanitizeSensitiveText(sb.toString())
    }

    @JvmStatic
    fun writeTextLogToDownloads(
        context: Context,
        prefix: String,
        rawContent: String
    ): SavedLogResult {
        val safeContent = sanitizeSensitiveText(rawContent)
        val contentBytes = safeContent.toByteArray(StandardCharsets.UTF_8)
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        val safePrefix = prefix.replace(Regex("[^a-zA-Z0-9_-]"), "").ifBlank { "wero-log" }
        val fileName = "$safePrefix-$stamp.txt"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val resolver = context.contentResolver
                val relativePath = "${Environment.DIRECTORY_DOWNLOADS}/$LOGS_SUBDIR"
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                    put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                    put(MediaStore.Downloads.RELATIVE_PATH, relativePath)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("MediaStore.Downloads null döndü")

                var finalized = false
                try {
                    val out = resolver.openOutputStream(uri, "w")
                        ?: throw IllegalStateException("MediaStore yazma akışı açılamadı")
                    BufferedOutputStream(out, 16 * 1024).use { bos ->
                        bos.write(contentBytes)
                        bos.flush()
                    }
                    val doneValues = ContentValues().apply {
                        put(MediaStore.Downloads.IS_PENDING, 0)
                    }
                    resolver.update(uri, doneValues, null, null)
                    finalized = true
                    return SavedLogResult(
                        fileName = fileName,
                        savedLocation = "Downloads/$LOGS_SUBDIR/$fileName",
                        uri = uri.toString()
                    )
                } finally {
                    if (!finalized) {
                        try {
                            resolver.delete(uri, null, null)
                        } catch (_: Exception) {
                        }
                    }
                }
            } catch (mediaStoreErr: Exception) {
                Log.w(TAG, "MediaStore.Downloads yazımı başarısız, yedek klasör deneniyor: ${mediaStoreErr.message}")
            }
        }

        val publicDownloads = resolveLegacyPublicDownloadsDir()

        val externalAppDownloads = try {
            val base = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            if (base != null) File(base, LOGS_SUBDIR) else null
        } catch (_: Exception) {
            null
        }

        val internalFallback = File(context.filesDir, LOGS_SUBDIR)

        val candidates = listOfNotNull(
            if (publicDownloads != null) Pair(publicDownloads, "Downloads/$LOGS_SUBDIR") else null,
            if (externalAppDownloads != null) Pair(externalAppDownloads, "Android/data/${context.packageName}/files/Download/$LOGS_SUBDIR") else null,
            Pair(internalFallback, "Uygulama İçi/$LOGS_SUBDIR")
        )

        var lastError: Exception? = null
        for ((dir, locationPrefix) in candidates) {
            try {
                if (!dir.exists()) {
                    dir.mkdirs()
                }
                if (!dir.exists() || !dir.isDirectory || !dir.canWrite()) continue
                val targetFile = resolveUniqueFile(dir, fileName)
                BufferedOutputStream(FileOutputStream(targetFile, false), 16 * 1024).use { bos ->
                    bos.write(contentBytes)
                    bos.flush()
                }
                if (locationPrefix.startsWith("Downloads/")) {
                    try {
                        MediaScannerConnection.scanFile(
                            context,
                            arrayOf(targetFile.absolutePath),
                            arrayOf("text/plain"),
                            null
                        )
                    } catch (_: Exception) {
                    }
                }
                return SavedLogResult(
                    fileName = targetFile.name,
                    savedLocation = "$locationPrefix/${targetFile.name}",
                    uri = Uri.fromFile(targetFile).toString()
                )
            } catch (e: Exception) {
                lastError = e
            }
        }

        throw IllegalStateException(
            "Log dosyası kaydedilemedi: ${lastError?.localizedMessage ?: "Depolama erişim hatası"}"
        )
    }

    @JvmStatic
    fun sanitizeSensitiveText(raw: String?): String {
        if (raw.isNullOrEmpty()) return ""
        var text = raw

        // Google / Gemini API keys (AIza...)
        text = text.replace(Regex("AIza[0-9A-Za-z\\-_]{10,}"), "[MASKED_API_KEY]")
        // Google OAuth access & refresh tokens
        text = text.replace(Regex("ya29\\.[0-9A-Za-z\\-_.]+"), "[MASKED_TOKEN]")
        text = text.replace(Regex("\\b1//[0-9A-Za-z\\-_.]+"), "[MASKED_REFRESH_TOKEN]")
        // Google OAuth Client IDs (*.apps.googleusercontent.com)
        text = text.replace(Regex("\\b\\d{6,}-[0-9a-zA-Z_]+\\.apps\\.googleusercontent\\.com\\b"), "[MASKED_CLIENT_ID]")
        // JWT tokens
        text = text.replace(Regex("\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{4,}\\b"), "[MASKED_JWT]")
        // Authorization Bearer/Basic headers
        text = text.replace(Regex("(?i)\\b(Bearer|Basic)\\s+[A-Za-z0-9\\-._~+/=]{6,}"), "$1 [MASKED]")
        // URL query secret parameters
        text = text.replace(
            Regex("(?i)([?&](?:key|api_key|apikey|access_token|refresh_token|id_token|client_id|client_secret|token|password|passwd|secret|auth)=)([^&\\s\"']+)")
        ) { mr -> "${mr.groupValues[1]}[MASKED]" }
        // Key-value assignments (JSON / headers / logs)
        text = text.replace(
            Regex("(?i)(['\"]?(?:api[_-]?key|x-goog-api-key|access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret|client[_-]?id|authorization|password|passwd|secret[_-]?key|private[_-]?key)['\"]?\\s*[:=]\\s*['\"]?)([^\\s\"',;}\\]]+)")
        ) { mr -> "${mr.groupValues[1]}[MASKED]" }

        return text
    }

    @Suppress("DEPRECATION")
    private fun getVersionCodeCompat(pkgInfo: PackageInfo): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pkgInfo.longVersionCode
        } else {
            pkgInfo.versionCode.toLong()
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveLegacyPublicDownloadsDir(): File? {
        return try {
            val base = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            if (base != null) File(base, LOGS_SUBDIR) else null
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun readPackageInfo(context: Context): PackageInfo? {
        return try {
            val pm = context.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                pm.getPackageInfo(context.packageName, 0)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun collectMemorySummary(context: Context): String {
        val sb = StringBuilder()
        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            if (am != null) {
                val mi = ActivityManager.MemoryInfo()
                am.getMemoryInfo(mi)
                val availMb = mi.availMem / MB
                val totalMb = mi.totalMem / MB
                val thresholdMb = mi.threshold / MB
                sb.appendLine("Sistem RAM   : $availMb MB boş / $totalMb MB toplam (lowMemory=${mi.lowMemory}, eşik=$thresholdMb MB)")
            }
        } catch (_: Exception) {
        }
        try {
            val rt = Runtime.getRuntime()
            val maxMb = rt.maxMemory() / MB
            val totalMb = rt.totalMemory() / MB
            val freeMb = rt.freeMemory() / MB
            val usedMb = (rt.totalMemory() - rt.freeMemory()) / MB
            sb.appendLine("JVM Heap     : $usedMb MB kullanımda / $totalMb MB ayrılmış / $maxMb MB max ($freeMb MB boş)")
        } catch (_: Exception) {
        }
        try {
            val cacheMb = context.cacheDir.usableSpace / MB
            val filesMb = context.filesDir.usableSpace / MB
            sb.append("Depolama     : Cache $cacheMb MB boş · Files $filesMb MB boş")
        } catch (_: Exception) {
        }
        return sb.toString().trimEnd()
    }

    private fun resolveUniqueFile(dir: File, fileName: String): File {
        var candidate = File(dir, fileName)
        if (!candidate.exists()) return candidate
        val dot = fileName.lastIndexOf('.')
        val stem = if (dot > 0) fileName.substring(0, dot) else fileName
        val ext = if (dot > 0) fileName.substring(dot) else ".txt"
        for (i in 1..99) {
            candidate = File(dir, "${stem}_$i$ext")
            if (!candidate.exists()) return candidate
        }
        return File(dir, "${stem}_${System.currentTimeMillis()}$ext")
    }
}
