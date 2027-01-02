package com.nerooo58.werostudio

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "OverlayPlugin")
class OverlayPlugin : Plugin() {

    companion object {
        @Volatile
        private var activeInstance: OverlayPlugin? = null

        @JvmStatic
        fun emitOverlayAction(action: String) {
            val data = JSObject().apply {
                put("action", action)
            }
            activeInstance?.notifyListeners("overlayAction", data, true)
        }
    }

    private var lastKnownOverlayPermission: Boolean = false

    override fun load() {
        super.load()
        activeInstance = this
        lastKnownOverlayPermission = OverlayVisionService.canDrawOverlays(context)
    }

    override fun handleOnResume() {
        super.handleOnResume()
        val granted = OverlayVisionService.canDrawOverlays(context)
        if (granted != lastKnownOverlayPermission) {
            lastKnownOverlayPermission = granted
            notifyListeners(
                "overlayPermissionChanged",
                JSObject().apply { put("granted", granted) },
                true
            )
        }
        if (granted && OverlayVisionService.isEnabledInPrefs(context) && !OverlayVisionService.isRunning) {
            OverlayVisionService.start(context)
        }
    }

    override fun handleOnDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        super.handleOnDestroy()
    }

    private fun buildStateObject(): JSObject {
        val hasPerm = OverlayVisionService.canDrawOverlays(context)
        return JSObject().apply {
            put("enabled", OverlayVisionService.isEnabledInPrefs(context))
            put("running", OverlayVisionService.isRunning)
            put("hasPermission", hasPerm)
            put("state", OverlayVisionService.currentState)
        }
    }

    @PluginMethod
    fun getState(call: PluginCall) {
        call.resolve(buildStateObject())
    }

    @PluginMethod
    fun requestOverlayPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || OverlayVisionService.canDrawOverlays(context)) {
            call.resolve(
                JSObject().apply {
                    put("granted", true)
                    put("openedSettings", false)
                }
            )
            return
        }

        var opened = false
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            opened = true
        } catch (_: Throwable) {
            try {
                val fallback = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                opened = true
            } catch (_: Throwable) {
                opened = false
            }
        }

        call.resolve(
            JSObject().apply {
                put("granted", OverlayVisionService.canDrawOverlays(context))
                put("openedSettings", opened)
            }
        )
    }

    @PluginMethod
    fun startOverlay(call: PluginCall) {
        val initialState = call.getString("state")
        if (!initialState.isNullOrBlank()) {
            OverlayVisionService.updateOrbState(initialState)
        }

        if (!OverlayVisionService.canDrawOverlays(context)) {
            call.resolve(
                JSObject().apply {
                    put("ok", false)
                    put("started", false)
                    put("permissionRequired", true)
                    put("hasPermission", false)
                    put("enabled", OverlayVisionService.isEnabledInPrefs(context))
                    put("running", OverlayVisionService.isRunning)
                }
            )
            return
        }

        OverlayVisionService.setEnabledInPrefs(context, true)
        OverlayVisionService.start(context)

        call.resolve(
            JSObject().apply {
                put("ok", true)
                put("started", true)
                put("permissionRequired", false)
                put("hasPermission", true)
                put("enabled", true)
                put("running", true)
                put("state", OverlayVisionService.currentState)
            }
        )
    }

    @PluginMethod
    fun stopOverlay(call: PluginCall) {
        OverlayVisionService.setEnabledInPrefs(context, false)
        OverlayVisionService.stop(context)
        call.resolve(
            JSObject().apply {
                put("ok", true)
                put("stopped", true)
                put("enabled", false)
                put("running", false)
            }
        )
    }

    @PluginMethod
    fun syncState(call: PluginCall) {
        val nextState = OverlayVisionService.normalizeState(call.getString("state"))
        OverlayVisionService.updateOrbState(nextState)
        call.resolve(
            JSObject().apply {
                put("ok", true)
                put("state", nextState)
            }
        )
    }

    @PluginMethod
    fun captureSingleScreenFrame(call: PluginCall) {
        OverlayVisionService.requestSingleFrameCapture(context) { res ->
            call.resolve(
                JSObject().apply {
                    put("ok", res.ok)
                    put("mimeType", res.mimeType)
                    put("width", res.width)
                    put("height", res.height)
                    if (!res.base64.isNullOrEmpty()) {
                        put("base64", res.base64)
                    }
                    if (!res.error.isNullOrEmpty()) {
                        put("error", res.error)
                    }
                    put("permissionDenied", res.permissionDenied)
                }
            )
        }
    }
}
