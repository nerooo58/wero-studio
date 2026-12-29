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
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

@CapacitorPlugin(name = "Updater")
class UpdaterPlugin : Plugin() {

    private val executor = Executors.newFixedThreadPool(4)

    @PluginMethod
    fun fetchManifest(call: PluginCall) {
        val urlsArray = call.getArray("urls")
        val urls = mutableListOf<String>()
        if (urlsArray != null) {
            for (i in 0 until urlsArray.length()) {
                val u = urlsArray.optString(i, "").trim()
                if (isHttpsUrl(u)) {
                    urls.add(u)
                }
            }
        }

        if (urls.isEmpty()) {
            call.reject("Geçerli güncelleme adresi bulunamadı.")
            return
        }

        executor.execute {
            var lastError = "Güncelleme sunucusuna ulaşılamadı."
            var bestBody: String? = null
            var bestSourceUrl: String? = null
            var bestVersionCode = -1
            var bestHasSha = false

            for (url in urls) {
                var connection: HttpURLConnection? = null
                try {
                    connection = openFollowingRedirects(url)
                    val code = connection.responseCode
                    if (code !in 200..299) {
                        lastError = "Sunucu yanıtı geçersiz (HTTP $code)."
                        continue
                    }

                    val body = connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }.trim()
                    if (body.isEmpty()) {
                        lastError = "Güncelleme dosyası boş."
                        continue
                    }

                    val json = JSONObject(body)
                    val candidateCode = json.optInt("versionCode", -1)
                    val sha = json.optString("sha256", "").trim()
                    val hasSha = sha.length == 64 && sha.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }

                    val isBetter = bestBody == null ||
                        candidateCode > bestVersionCode ||
                        (candidateCode == bestVersionCode && hasSha && !bestHasSha)

                    if (isBetter) {
                        bestBody = body
                        bestSourceUrl = url
                        bestVersionCode = candidateCode
                        bestHasSha = hasSha
                    }
                } catch (e: Exception) {
                    val detail = e.localizedMessage?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName
                    lastError = "Bağlantı hatası: $detail"
                } finally {
                    connection?.disconnect()
                }
            }

            if (bestBody != null && bestSourceUrl != null) {
                val ret = JSObject().apply {
                    put("jsonText", bestBody)
                    put("sourceUrl", bestSourceUrl)
                }
                call.resolve(ret)
            } else {
                call.reject(lastError)
            }
        }
    }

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
            val act = activity
            if (act != null) {
                act.runOnUiThread { act.startActivity(intent) }
            } else {
                context.startActivity(intent)
            }
        }
        val ret = JSObject()
        ret.put("opened", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun downloadAndInstallApk(call: PluginCall) {
        val apkUrl = call.getString("url")?.trim()
        if (apkUrl.isNullOrEmpty() || !isHttpsUrl(apkUrl)) {
            call.reject("Yalnızca güvenli HTTPS APK bağlantıları kabul edilir.")
            return
        }

        val expectedSha256 = call.getString("sha256")?.trim()?.lowercase() ?: ""
        if (!SHA256_REGEX.matches(expectedSha256)) {
            call.reject("Güncelleme doğrulama kodu (SHA-256) eksik veya geçersiz. Güvenlik nedeniyle kurulum reddedildi.")
            return
        }

        val rawFileName = call.getString("fileName") ?: "wero-studio-update.apk"
        val cleanedName = rawFileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val safeFileName = if (cleanedName.isBlank() || cleanedName == "." || cleanedName == ".." || !cleanedName.endsWith(".apk", ignoreCase = true)) {
            "wero-studio-update.apk"
        } else {
            cleanedName
        }

        executor.execute {
            var connection: HttpURLConnection? = null
            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            val tempFile = File(updatesDir, "$safeFileName.part")
            val targetFile = File(updatesDir, safeFileName)

            try {
                // Clean old cached APKs to keep storage tidy
                updatesDir.listFiles()?.forEach { existing ->
                    if (existing.isFile && existing.name != safeFileName) {
                        existing.delete()
                    }
                }
                if (tempFile.exists()) {
                    tempFile.delete()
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
                    FileOutputStream(tempFile, false).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            downloadedBytes += read

                            val now = System.currentTimeMillis()
                            if (now - lastEmitTime >= 100L || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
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

                val actualBytes = digest.digest()
                val actualSha256 = actualBytes.joinToString("") { "%02x".format(it) }
                val expectedBytes = expectedSha256.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
                if (!MessageDigest.isEqual(actualBytes, expectedBytes)) {
                    tempFile.delete()
                    call.reject("SHA-256 doğrulaması başarısız. Güncelleme dosyası bozuk veya güvenilir değil.")
                    return@execute
                }

                if (targetFile.exists()) {
                    targetFile.delete()
                }
                if (!tempFile.renameTo(targetFile)) {
                    tempFile.copyTo(targetFile, overwrite = true)
                    tempFile.delete()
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
                if (tempFile.exists()) {
                    tempFile.delete()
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
        if (!apkFile.path.startsWith(updatesDir.path + File.separator) || !apkFile.exists()) {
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

    private fun isHttpsUrl(value: String): Boolean {
        return try {
            val parsed = URL(value)
            parsed.protocol.equals("https", ignoreCase = true) && !parsed.host.isNullOrBlank()
        } catch (_: Exception) {
            false
        }
    }

    private fun openFollowingRedirects(startUrl: String): HttpURLConnection {
        var currentUrl = startUrl
        repeat(8) {
            if (!isHttpsUrl(currentUrl)) {
                throw SecurityException("Yalnızca güvenli HTTPS bağlantıları kabul edilir.")
            }
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 20_000
                readTimeout = 35_000
                useCaches = false
                setRequestProperty("User-Agent", "WeroStudio-Updater/1.1")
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
                val resolved = URL(URL(currentUrl), nextLocation).toString()
                if (!isHttpsUrl(resolved)) {
                    throw SecurityException("Güvenli olmayan HTTP yönlendirmesi engellendi.")
                }
                currentUrl = resolved
            } else {
                return conn
            }
        }
        throw IllegalStateException("Çok fazla yönlendirme.")
    }

    companion object {
        private val SHA256_REGEX = Regex("^[a-f0-9]{64}$")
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
        val act = activity
        if (act != null) {
            act.runOnUiThread { act.startActivity(installIntent) }
        } else {
            context.startActivity(installIntent)
        }
    }
}
