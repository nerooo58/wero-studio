package com.nerooo58.werostudio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Restarts WakeWordService after device reboot only when the user enabled it in Settings.
 */
class WakeWordBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED) {
            if (WakeWordService.isEnabledInPrefs(context)) {
                WakeWordService.syncLifecycle(context)
            }
        }
    }
}
