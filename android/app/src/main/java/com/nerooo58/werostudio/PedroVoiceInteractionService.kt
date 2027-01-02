package com.nerooo58.werostudio

import android.content.Intent
import android.service.voice.VoiceInteractionService

/**
 * Optional Android Digital Assistant registration so the user can choose Pedro
 * under Settings > Default Apps > Digital Assistant.
 */
class PedroVoiceInteractionService : VoiceInteractionService() {
    override fun onLaunchVoiceAssistFromKeyguard() {
        super.onLaunchVoiceAssistFromKeyguard()
        WakeWordPlugin.markWakeTriggered()
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(WakeWordService.EXTRA_WAKE_WORD_TRIGGERED, true)
        }
        startActivity(intent)
    }
}
