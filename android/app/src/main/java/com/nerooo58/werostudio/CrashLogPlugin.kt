package com.nerooo58.werostudio

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors

@CapacitorPlugin(name = "CrashLog")
class CrashLogPlugin : Plugin() {

    private val executor = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun setLastStep(call: PluginCall) {
        val op = call.getString("operationType") ?: "general"
        val step = call.getString("step") ?: ""
        val detail = call.getString("detail") ?: ""
        CrashLogManager.updateLastStep(op, step, detail)
        call.resolve(JSObject().apply { put("ok", true) })
    }

    @PluginMethod
    fun setExportContext(call: PluginCall) {
        val route = call.getString("route") ?: "none"
        val resolution = call.getString("resolution") ?: ""
        val subStage = call.getString("subStage") ?: ""
        CrashLogManager.setExportContext(route, resolution, subStage)
        call.resolve(JSObject().apply { put("ok", true) })
    }

    @PluginMethod
    fun saveDiagnosticLog(call: PluginCall) {
        saveLogToDownloads(call)
    }

    @PluginMethod
    fun saveLogToDownloads(call: PluginCall) {
        val prefix = call.getString("prefix") ?: "wero-log"
        val title = call.getString("title") ?: "Wero Studio Tanı Logu"
        val reason = call.getString("reason") ?: "Kullanıcı tarafından log kaydedildi"
        val jsLastStep = call.getString("lastStep") ?: ""
        val jsMemorySummary = call.getString("memorySummary") ?: ""
        val linesArray = call.getArray("lines")

        val jsLines = ArrayList<String>(linesArray?.length() ?: 0)
        if (linesArray != null) {
            for (i in 0 until linesArray.length()) {
                val item = linesArray.optString(i, "")
                if (item.isNotBlank()) {
                    jsLines.add(item)
                }
            }
        }

        executor.execute {
            try {
                val report = CrashLogManager.buildReport(
                    context = context.applicationContext ?: context,
                    title = title,
                    reason = reason,
                    extraJsLines = jsLines,
                    jsLastStep = jsLastStep,
                    jsMemorySummary = jsMemorySummary
                )
                val saved = CrashLogManager.writeTextLogToDownloads(
                    context = context.applicationContext ?: context,
                    prefix = prefix,
                    rawContent = report
                )
                call.resolve(
                    JSObject().apply {
                        put("fileName", saved.fileName)
                        put("savedLocation", saved.savedLocation)
                        put("uri", saved.uri)
                        put("lineCount", jsLines.size)
                    }
                )
            } catch (e: Exception) {
                call.reject("Log kaydedilemedi: ${e.localizedMessage ?: "Bilinmeyen hata"}")
            }
        }
    }

    override fun handleOnDestroy() {
        executor.shutdownNow()
        super.handleOnDestroy()
    }
}
