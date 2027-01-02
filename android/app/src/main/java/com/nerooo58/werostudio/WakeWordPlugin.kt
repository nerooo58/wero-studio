package com.nerooo58.werostudio

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "WakeWordPlugin")
class WakeWordPlugin : Plugin() {
    companion object {
        @Volatile
        private var pendingWakeTrigger: Boolean = false

        @Volatile
        private var activeInstance: WakeWordPlugin? = null

        @JvmStatic
        fun markWakeTriggered() {
            pendingWakeTrigger = true
            activeInstance?.notifyWakeEvent()
        }
    }

    override fun load() {
        super.load()
        activeInstance = this
    }

    override fun handleOnDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        super.handleOnDestroy()
    }

    private fun notifyWakeEvent() {
        val data = JSObject().apply {
            put("triggered", true)
        }
        notifyListeners("wakeWordTriggered", data, true)
    }

    private fun hasMicPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun hasNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun isBatteryOptimized(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val ignoring = pm?.isIgnoringBatteryOptimizations(context.packageName) == true
            !ignoring
        } else {
            false
        }
    }

    @PluginMethod
    fun isEnabled(call: PluginCall) {
        val enabled = WakeWordService.isEnabledInPrefs(context)
        val paused = WakeWordService.isAppInForeground ||
            WakeWordService.isPausedForLiveSession ||
            OverlayVisionService.isRunning
        val res = JSObject().apply {
            put("enabled", enabled)
            put("running", WakeWordService.isRunning)
            put("paused", paused)
            put("phrases", WakeWordService.getWakePhrasesRaw(context))
            put("hasMicPermission", hasMicPermission())
            put("hasNotificationPermission", hasNotificationPermission())
            put("batteryOptimized", isBatteryOptimized())
        }
        call.resolve(res)
    }

    @PluginMethod
    fun requestIgnoreBatteryOptimizations(call: PluginCall) {
        val alreadyIgnored = !isBatteryOptimized()
        if (alreadyIgnored || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            val res = JSObject().apply {
                put("opened", false)
                put("alreadyIgnored", true)
            }
            call.resolve(res)
            return
        }
        var opened = false
        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            opened = true
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                opened = true
            } catch (_: Exception) {
                opened = false
            }
        }
        val res = JSObject().apply {
            put("opened", opened)
            put("alreadyIgnored", false)
        }
        call.resolve(res)
    }

    @PluginMethod
    fun getWakePhrases(call: PluginCall) {
        val res = JSObject().apply {
            put("phrases", WakeWordService.getWakePhrasesRaw(context))
        }
        call.resolve(res)
    }

    @PluginMethod
    fun setWakePhrases(call: PluginCall) {
        val raw = call.getString("phrases") ?: WakeWordService.DEFAULT_WAKE_PHRASES
        WakeWordService.setWakePhrasesRaw(context, raw)
        val res = JSObject().apply {
            put("phrases", WakeWordService.getWakePhrasesRaw(context))
        }
        call.resolve(res)
    }

    @PluginMethod
    fun setEnabled(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        WakeWordService.setEnabledInPrefs(context, enabled)

        if (enabled) {
            val hasMic = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasMic) {
                val res = JSObject().apply {
                    put("enabled", true)
                    put("running", false)
                    put("paused", false)
                    put("permissionRequired", true)
                }
                call.resolve(res)
                return
            }
            WakeWordService.syncLifecycle(context)
        } else {
            WakeWordService.stop(context)
        }

        val paused = WakeWordService.isAppInForeground ||
            WakeWordService.isPausedForLiveSession ||
            OverlayVisionService.isRunning
        val res = JSObject().apply {
            put("enabled", enabled)
            put("running", WakeWordService.isRunning)
            put("paused", paused)
            put("hasMicPermission", hasMicPermission())
            put("hasNotificationPermission", hasNotificationPermission())
            put("batteryOptimized", isBatteryOptimized())
        }
        call.resolve(res)
    }

    @PluginMethod
    fun consumeLaunchTrigger(call: PluginCall) {
        val triggered = pendingWakeTrigger
        pendingWakeTrigger = false
        val res = JSObject().apply {
            put("triggered", triggered)
        }
        call.resolve(res)
    }

    @PluginMethod
    fun notifySessionState(call: PluginCall) {
        val active = call.getBoolean("active") ?: false
        WakeWordService.setLiveOrOverlayActive(context, active)
        val res = JSObject().apply {
            put("paused", active)
            put("running", WakeWordService.isRunning)
        }
        call.resolve(res)
    }
}
