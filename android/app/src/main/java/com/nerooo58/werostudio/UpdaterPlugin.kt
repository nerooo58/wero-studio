package com.nerooo58.werostudio

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

@CapacitorPlugin(name = "Updater")
class UpdaterPlugin : Plugin() {

    private val executor = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun canRequestPackageInstalls(call: PluginCall) {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
        val ret = JSObject()
        ret.put("granted", granted)
        call.resolve(ret)
    }

    @PluginMethod
    fun openInstallPermissionSettings(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
        val ret = JSObject()
        ret.put("opened", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun downloadAndInstallApk(call: PluginCall) {
        val apkUrl = call.getString("url")?.trim()
        if (apkUrl.isNullOrEmpty() || (!apkUrl.startsWith("https://") && !apkUrl.startsWith("http://"))) {
            call.reject("Geçerli bir APK indirme adresi verilmedi.")
            return
        }

        val expectedSha256 = call.getString("sha256")?.trim()?.lowercase() ?: ""
        val rawFileName = call.getString("fileName") ?: "wero-studio-update.apk"
        val safeFileName = rawFileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")

        executor.execute {
            var connection: HttpURLConnection? = null
            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            val targetFile = File(updatesDir, safeFileName)

            try {
                // Clean old cached APKs to keep storage clean
                updatesDir.listFiles()?.forEach { existing ->
                    if (existing.isFile && existing.name != safeFileName) {
                        existing.delete()
                    }
                }

                connection = openFollowingRedirects(apkUrl)
                val statusCode = connection.responseCode
                if (statusCode !in 200..299) {
                    call.reject("APK indirilemedi (HTTP $statusCode).")
                    return@execute
                }

                val totalBytes = connection.contentLengthLong
                val digest = MessageDigest.getInstance("SHA-256")
                var downloadedBytes = 0L
                var lastEmitTime = 0L

                BufferedInputStream(connection.inputStream, 32 * 1024).use { input ->
                    FileOutputStream(targetFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            downloadedBytes += read

                            val now = System.currentTimeMillis()
                            if (now - lastEmitTime >= 120L || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
                                lastEmitTime = now
                                val pct = if (totalBytes > 0) {
                                    ((downloadedBytes * 100.0) / totalBytes).toInt().coerceIn(0, 100)
                                } else {
                                    -1
                                }
                                val progressObj = JSObject().apply {
                                    put("progress", pct)
                                    put("downloadedBytes", downloadedBytes)
                                    put("totalBytes", totalBytes)
                                }
                                notifyListeners("downloadProgress", progressObj)
                            }
                        }
                        output.flush()
                    }
                }

                val actualSha256 = digest.digest().joinToString("") { "%02x".format(it) }
                if (expectedSha256.isNotEmpty() && actualSha256 != expectedSha256) {
                    targetFile.delete()
                    call.reject("SHA-256 doğrulaması başarısız. Güncelleme dosyası bozuk veya güvenilir değil.")
                    return@execute
                }

                val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.packageManager.canRequestPackageInstalls()
                } else {
                    true
                }

                if (!canInstall) {
                    val ret = JSObject().apply {
                        put("status", "needs_permission")
                        put("filePath", targetFile.absolutePath)
                        put("sha256", actualSha256)
                    }
                    call.resolve(ret)
                    return@execute
                }

                launchApkInstaller(targetFile)
                val ret = JSObject().apply {
                    put("status", "installer_launched")
                    put("filePath", targetFile.absolutePath)
                    put("sha256", actualSha256)
                }
                call.resolve(ret)
            } catch (e: Exception) {
                if (targetFile.exists()) {
                    targetFile.delete()
                }
                call.reject("Güncelleme indirilirken hata oluştu: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            } finally {
                connection?.disconnect()
            }
        }
    }

    @PluginMethod
    fun installDownloadedApk(call: PluginCall) {
        val filePath = call.getString("filePath")
        if (filePath.isNullOrEmpty()) {
            call.reject("APK dosya yolu belirtilmedi.")
            return
        }

        val updatesDir = File(context.cacheDir, "updates").canonicalFile
        val apkFile = File(filePath).canonicalFile
        if (!apkFile.path.startsWith(updatesDir.path) || !apkFile.exists()) {
            call.reject("İndirilen APK dosyası bulunamadı.")
            return
        }

        val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }

        if (!canInstall) {
            val ret = JSObject().apply {
                put("status", "needs_permission")
                put("filePath", apkFile.absolutePath)
            }
            call.resolve(ret)
            return
        }

        launchApkInstaller(apkFile)
        val ret = JSObject().apply {
            put("status", "installer_launched")
            put("filePath", apkFile.absolutePath)
        }
        call.resolve(ret)
    }

    private fun openFollowingRedirects(startUrl: String): HttpURLConnection {
        var currentUrl = startUrl
        repeat(6) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 20_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "WeroStudio-Updater/1.0")
                setRequestProperty("Cache-Control", "no-store")
            }
            conn.connect()
            val code = conn.responseCode
            if (code in listOf(
                    HttpURLConnection.HTTP_MOVED_PERM,
                    HttpURLConnection.HTTP_MOVED_TEMP,
                    HttpURLConnection.HTTP_SEE_OTHER,
                    307,
                    308
                )
            ) {
                val nextLocation = conn.getHeaderField("Location")
                conn.disconnect()
                if (nextLocation.isNullOrEmpty()) {
                    throw IllegalStateException("Yönlendirme adresi boş.")
                }
                currentUrl = URL(URL(currentUrl), nextLocation).toString()
            } else {
                return conn
            }
        }
        throw IllegalStateException("Çok fazla yönlendirme.")
    }

    private fun launchApkInstaller(apkFile: File) {
        val contentUri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(contentUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(installIntent)
    }
}
