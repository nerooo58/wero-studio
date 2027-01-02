package com.nerooo58.werostudio

import android.Manifest
import android.content.pm.PackageManager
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

    @PluginMethod
    fun isEnabled(call: PluginCall) {
        val enabled = WakeWordService.isEnabledInPrefs(context)
        val res = JSObject().apply {
            put("enabled", enabled)
            put("running", WakeWordService.isRunning)
            put("phrases", WakeWordService.getWakePhrasesRaw(context))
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
                    put("permissionRequired", true)
                }
                call.resolve(res)
                return
            }
            WakeWordService.isPausedForLiveSession = false
            WakeWordService.start(context)
        } else {
            WakeWordService.stop(context)
        }

        val res = JSObject().apply {
            put("enabled", enabled)
            put("running", enabled)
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
        WakeWordService.isPausedForLiveSession = active
        val res = JSObject().apply {
            put("paused", active)
        }
        call.resolve(res)
    }
}
