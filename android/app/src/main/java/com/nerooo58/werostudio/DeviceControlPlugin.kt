package com.nerooo58.werostudio

import android.Manifest
import android.annotation.SuppressLint
import android.app.SearchManager
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.view.KeyEvent
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

@CapacitorPlugin(name = "DeviceControlPlugin")
class DeviceControlPlugin : Plugin() {

    private val trLocale = Locale("tr", "TR")

    private fun hasBluetoothConnectPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH_CONNECT
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun getBluetoothAdapter(): BluetoothAdapter? {
        val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        return manager?.adapter
    }

    private fun isDeviceConnected(device: BluetoothDevice): Boolean {
        return try {
            val method = device.javaClass.getMethod("isConnected")
            (method.invoke(device) as? Boolean) ?: false
        } catch (_: Throwable) {
            false
        }
    }

    private fun isAudioDevice(device: BluetoothDevice): Boolean {
        return try {
            val major = device.bluetoothClass?.majorDeviceClass
            if (major == BluetoothClass.Device.Major.AUDIO_VIDEO) return true
            val name = (device.name ?: "").lowercase(trLocale)
            name.contains("airpod") ||
                name.contains("buds") ||
                name.contains("head") ||
                name.contains("kulak") ||
                name.contains("hoparl") ||
                name.contains("speaker") ||
                name.contains("jbl") ||
                name.contains("bose") ||
                name.contains("sony") ||
                name.contains("beats") ||
                name.contains("sound") ||
                name.contains("audio") ||
                name.contains("marshall") ||
                name.contains("anker") ||
                name.contains("redmi") ||
                name.contains("xiaomi") ||
                name.contains("tws") ||
                name.contains("pod")
        } catch (_: Throwable) {
            false
        }
    }

    private fun openBluetoothSettings(deviceName: String? = null): Boolean {
        return try {
            val intent = Intent(Settings.ACTION_BLUETOOTH_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun listBluetoothDevices(call: PluginCall) {
        if (!hasBluetoothConnectPermission()) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("permissionRequired", true)
                    put("devices", JSArray())
                    put("message", "Bluetooth erişim izni gerekli.")
                }
            )
            return
        }

        val adapter = getBluetoothAdapter()
        if (adapter == null) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("devices", JSArray())
                    put("message", "Bu cihazda Bluetooth desteği bulunamadı.")
                }
            )
            return
        }

        if (!adapter.isEnabled) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("bluetoothOff", true)
                    put("devices", JSArray())
                    put("message", "Bluetooth kapalı.")
                }
            )
            return
        }

        val arr = JSArray()
        try {
            val bonded = adapter.bondedDevices ?: emptySet()
            for (device in bonded) {
                val name = try {
                    device.name ?: "Bilinmeyen Cihaz"
                } catch (_: Throwable) {
                    "Bilinmeyen Cihaz"
                }
                val item = JSObject().apply {
                    put("name", name)
                    put("address", device.address ?: "")
                    put("connected", isDeviceConnected(device))
                    put("isAudio", isAudioDevice(device))
                }
                arr.put(item)
            }
            call.resolve(
                JSObject().apply {
                    put("ok", true)
                    put("devices", arr)
                    put("message", "${arr.length()} eşleşmiş cihaz bulundu.")
                }
            )
        } catch (e: Throwable) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("devices", JSArray())
                    put("message", e.message ?: "Bluetooth cihazları okunamadı.")
                }
            )
        }
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun connectBluetoothDevice(call: PluginCall) {
        val rawQuery = (call.getString("query") ?: call.getString("deviceQuery") ?: "").trim()
        val query = rawQuery.lowercase(trLocale)

        if (!hasBluetoothConnectPermission()) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("permissionRequired", true)
                    put("message", "Bluetooth bağlantı izni gerekli.")
                }
            )
            return
        }

        val adapter = getBluetoothAdapter()
        if (adapter == null) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("message", "Bu cihazda Bluetooth desteği bulunamadı.")
                }
            )
            return
        }

        if (!adapter.isEnabled) {
            openBluetoothSettings()
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("bluetoothOff", true)
                    put("openedSettings", true)
                    put("message", "Bluetooth kapalı; Bluetooth ayarları açıldı.")
                }
            )
            return
        }

        val bonded = try {
            adapter.bondedDevices?.toList() ?: emptyList()
        } catch (_: Throwable) {
            emptyList()
        }

        if (bonded.isEmpty()) {
            openBluetoothSettings()
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("openedSettings", true)
                    put("message", "Eşleşmiş Bluetooth cihazı bulunamadı; ayarlar açıldı.")
                }
            )
            return
        }

        val wantsGenericAudio = query.isEmpty() ||
            query.contains("kulaklık") ||
            query.contains("kulaklik") ||
            query.contains("hoparlör") ||
            query.contains("hoparlor") ||
            query.contains("headset") ||
            query.contains("headphone") ||
            query.contains("speaker") ||
            query.contains("airpod") ||
            query.contains("buds") ||
            query.contains("ses")

        val target: BluetoothDevice? =
            if (query.isNotEmpty()) {
                bonded.firstOrNull { (it.name ?: "").lowercase(trLocale) == query }
                    ?: bonded.firstOrNull { (it.name ?: "").lowercase(trLocale).contains(query) }
                    ?: if (wantsGenericAudio) bonded.firstOrNull { isAudioDevice(it) } else null
            } else {
                bonded.firstOrNull { isAudioDevice(it) } ?: bonded.firstOrNull()
            }

        if (target == null) {
            openBluetoothSettings()
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("openedSettings", true)
                    put("message", "\"$rawQuery\" ile eşleşen cihaz bulunamadı; Bluetooth ayarları açıldı.")
                }
            )
            return
        }

        val targetName = try {
            target.name ?: "Bluetooth Cihazı"
        } catch (_: Throwable) {
            "Bluetooth Cihazı"
        }
        val targetAddr = target.address ?: ""

        if (isDeviceConnected(target)) {
            call.resolve(
                JSObject().apply {
                    put("ok", true)
                    put("connected", true)
                    put("alreadyConnected", true)
                    put("deviceName", targetName)
                    put("address", targetAddr)
                    put("message", "$targetName zaten bağlı.")
                }
            )
            return
        }

        val resolved = AtomicBoolean(false)
        val mainHandler = Handler(Looper.getMainLooper())

        val finishWithSettingsFallback: (String) -> Unit = { reason ->
            if (resolved.compareAndSet(false, true)) {
                openBluetoothSettings(targetName)
                call.resolve(
                    JSObject().apply {
                        put("ok", true)
                        put("connected", false)
                        put("openedSettings", true)
                        put("deviceName", targetName)
                        put("address", targetAddr)
                        put("message", reason)
                    }
                )
            }
        }

        mainHandler.postDelayed({
            finishWithSettingsFallback("$targetName için Bluetooth ayarları açıldı.")
        }, 2500L)

        try {
            val proxyStarted = adapter.getProfileProxy(
                context,
                object : BluetoothProfile.ServiceListener {
                    override fun onServiceConnected(profile: Int, proxy: BluetoothProfile?) {
                        if (proxy == null) {
                            finishWithSettingsFallback("$targetName için Bluetooth ayarları açıldı.")
                            return
                        }
                        var connectedAttempt = false
                        try {
                            val method = proxy.javaClass.getMethod("connect", BluetoothDevice::class.java)
                            connectedAttempt = (method.invoke(proxy, target) as? Boolean) ?: false
                        } catch (_: Throwable) {
                            connectedAttempt = false
                        } finally {
                            try {
                                adapter.closeProfileProxy(profile, proxy)
                            } catch (_: Throwable) {
                                // Ignore cleanup error
                            }
                        }

                        if (connectedAttempt) {
                            if (resolved.compareAndSet(false, true)) {
                                call.resolve(
                                    JSObject().apply {
                                        put("ok", true)
                                        put("connected", true)
                                        put("deviceName", targetName)
                                        put("address", targetAddr)
                                        put("message", "$targetName bağlanıyor.")
                                    }
                                )
                            }
                        } else {
                            finishWithSettingsFallback(
                                "$targetName doğrudan bağlanamadı; Bluetooth ayarları açıldı."
                            )
                        }
                    }

                    override fun onServiceDisconnected(profile: Int) {
                        // No-op
                    }
                },
                BluetoothProfile.A2DP
            )
            if (!proxyStarted) {
                finishWithSettingsFallback("$targetName için Bluetooth ayarları açıldı.")
            }
        } catch (_: Throwable) {
            finishWithSettingsFallback("$targetName için Bluetooth ayarları açıldı.")
        }
    }

    private fun resolveStreamType(streamName: String?): Pair<String, Int> {
        return when ((streamName ?: "music").trim().lowercase(trLocale)) {
            "ring", "zil", "call" -> "ring" to AudioManager.STREAM_RING
            "alarm" -> "alarm" to AudioManager.STREAM_ALARM
            else -> "music" to AudioManager.STREAM_MUSIC
        }
    }

    @PluginMethod
    fun setVolume(call: PluginCall) {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (audioManager == null) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("message", "Ses yöneticisi erişilemedi.")
                }
            )
            return
        }

        val (streamKey, streamType) = resolveStreamType(call.getString("stream"))
        val rawLevel = call.getInt("level")
        val rawAction = (call.getString("action") ?: if (rawLevel != null) "set" else "up")
            .trim()
            .lowercase(Locale.ROOT)

        try {
            val maxVol = max(1, audioManager.getStreamMaxVolume(streamType))
            val curVol = audioManager.getStreamVolume(streamType)
            val step = max(1, (maxVol * 0.15f).roundToInt())

            when (rawAction) {
                "mute" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        audioManager.adjustStreamVolume(streamType, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI)
                    } else {
                        audioManager.setStreamVolume(streamType, 0, AudioManager.FLAG_SHOW_UI)
                    }
                }
                "unmute" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        audioManager.adjustStreamVolume(streamType, AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI)
                    }
                }
                "up" -> {
                    val next = min(maxVol, curVol + step)
                    audioManager.setStreamVolume(streamType, next, AudioManager.FLAG_SHOW_UI)
                }
                "down" -> {
                    val next = max(0, curVol - step)
                    audioManager.setStreamVolume(streamType, next, AudioManager.FLAG_SHOW_UI)
                }
                else -> {
                    val clampedPct = min(100, max(0, rawLevel ?: 50))
                    val targetIdx = ((clampedPct / 100f) * maxVol).roundToInt()
                    audioManager.setStreamVolume(streamType, targetIdx, AudioManager.FLAG_SHOW_UI)
                }
            }

            val updatedVol = audioManager.getStreamVolume(streamType)
            val pct = ((updatedVol.toFloat() / maxVol.toFloat()) * 100f).roundToInt()
            val muted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                audioManager.isStreamMute(streamType)
            } else {
                updatedVol == 0
            }

            call.resolve(
                JSObject().apply {
                    put("ok", true)
                    put("stream", streamKey)
                    put("action", rawAction)
                    put("level", pct)
                    put("muted", muted)
                    put("message", if (muted) "Ses susturuldu." else "Ses %$pct olarak ayarlandı.")
                }
            )
        } catch (e: SecurityException) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("message", "Rahatsız Etmeyin kısıtı nedeniyle ses değiştirilemedi.")
                }
            )
        } catch (e: Throwable) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("message", e.message ?: "Ses seviyesi ayarlanamadı.")
                }
            )
        }
    }

    @PluginMethod
    fun getVolumeStatus(call: PluginCall) {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (audioManager == null) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("level", 0)
                    put("muted", false)
                }
            )
            return
        }

        val maxVol = max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC))
        val curVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
        val pct = ((curVol.toFloat() / maxVol.toFloat()) * 100f).roundToInt()
        val muted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            audioManager.isStreamMute(AudioManager.STREAM_MUSIC)
        } else {
            curVol == 0
        }

        call.resolve(
            JSObject().apply {
                put("ok", true)
                put("level", pct)
                put("muted", muted)
                put("currentVolume", curVol)
                put("maxVolume", maxVol)
            }
        )
    }

    @PluginMethod
    fun playMusic(call: PluginCall) {
        val query = (call.getString("query") ?: "").trim()
        val appRaw = (call.getString("app") ?: "").trim().lowercase(trLocale)

        val preferredPackage: String? = when {
            appRaw.contains("spotify") -> "com.spotify.music"
            appRaw.contains("youtube") || appRaw == "yt" -> "com.google.android.apps.youtube.music"
            appRaw.contains("samsung") -> "com.sec.android.app.music"
            else -> null
        }

        val pm = context.packageManager

        val tryLaunch: (Intent) -> Boolean = { intent ->
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (intent.resolveActivity(pm) != null) {
                    context.startActivity(intent)
                    true
                } else {
                    false
                }
            } catch (_: Throwable) {
                false
            }
        }

        // 1) App-targeted MediaStore play-from-search
        if (preferredPackage != null) {
            val targeted = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).apply {
                setPackage(preferredPackage)
                putExtra(SearchManager.QUERY, query)
                putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
            }
            if (tryLaunch(targeted)) {
                call.resolve(
                    JSObject().apply {
                        put("ok", true)
                        put("app", appRaw)
                        put("query", query)
                        put("message", if (query.isNotEmpty()) "\"$query\" çalınıyor." else "Müzik açılıyor.")
                    }
                )
                return
            }

            // Secondary YouTube package fallback
            if (appRaw.contains("youtube")) {
                val ytIntent = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).apply {
                    setPackage("com.google.android.youtube")
                    putExtra(SearchManager.QUERY, query)
                }
                if (tryLaunch(ytIntent)) {
                    call.resolve(
                        JSObject().apply {
                            put("ok", true)
                            put("app", "youtube")
                            put("query", query)
                            put("message", "\"$query\" YouTube'da açılıyor.")
                        }
                    )
                    return
                }
            }
        }

        // 2) Default media player play-from-search intent
        val genericSearch = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).apply {
            putExtra(SearchManager.QUERY, query)
            putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
        }
        if (tryLaunch(genericSearch)) {
            call.resolve(
                JSObject().apply {
                    put("ok", true)
                    put("app", appRaw.ifEmpty { "default" })
                    put("query", query)
                    put("message", if (query.isNotEmpty()) "\"$query\" çalınıyor." else "Müzik çalar açıldı.")
                }
            )
            return
        }

        // 3) Deep link / browser fallback
        val encoded = Uri.encode(query)
        val fallbackUri = if (appRaw.contains("spotify")) {
            Uri.parse("spotify:search:$encoded")
        } else {
            Uri.parse("https://music.youtube.com/search?q=$encoded")
        }
        val viewIntent = Intent(Intent.ACTION_VIEW, fallbackUri)
        if (tryLaunch(viewIntent)) {
            call.resolve(
                JSObject().apply {
                    put("ok", true)
                    put("app", appRaw.ifEmpty { "youtube_music" })
                    put("query", query)
                    put("message", "\"$query\" açılıyor.")
                }
            )
            return
        }

        call.resolve(
            JSObject().apply {
                put("ok", false)
                put("message", "Uygun müzik uygulaması bulunamadı.")
            }
        )
    }

    @PluginMethod
    fun mediaControl(call: PluginCall) {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (audioManager == null) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("message", "Medya kontrolü kullanılamıyor.")
                }
            )
            return
        }

        val command = (call.getString("command") ?: "play").trim().lowercase(Locale.ROOT)
        val keyCode = when (command) {
            "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "pause", "stop" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            "toggle", "playpause" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            "next", "skip" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "previous", "prev", "back" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            else -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
        }

        return try {
            val downEvent = KeyEvent(KeyEvent.ACTION_DOWN, keyCode)
            val upEvent = KeyEvent(KeyEvent.ACTION_UP, keyCode)
            audioManager.dispatchMediaKeyEvent(downEvent)
            audioManager.dispatchMediaKeyEvent(upEvent)

            val label = when (command) {
                "play" -> "Oynatılıyor."
                "pause", "stop" -> "Duraklatıldı."
                "next", "skip" -> "Sonraki parçaya geçildi."
                "previous", "prev", "back" -> "Önceki parçaya geçildi."
                else -> "Medya komutu gönderildi."
            }

            call.resolve(
                JSObject().apply {
                    put("ok", true)
                    put("command", command)
                    put("message", label)
                }
            )
        } catch (e: Throwable) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("message", e.message ?: "Medya komutu gönderilemedi.")
                }
            )
        }
    }
}
