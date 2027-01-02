package com.nerooo58.werostudio

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts

/**
 * Translucent, no-history helper activity that prompts Android's system screen-capture
 * consent once on demand without pulling MainActivity to the foreground, then hands
 * the token straight to OverlayVisionService for a single low-res JPEG frame.
 */
class ScreenCaptureActivity : ComponentActivity() {

    private var launcher: ActivityResultLauncher<Intent>? = null
    private var completed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        launcher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) { result ->
            completed = true
            OverlayVisionService.onCapturePermissionResult(
                applicationContext,
                result.resultCode,
                result.data
            )
            finishNoAnim()
        }

        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mpm == null) {
            completed = true
            OverlayVisionService.onCapturePermissionResult(applicationContext, Activity.RESULT_CANCELED, null)
            finishNoAnim()
            return
        }

        try {
            launcher?.launch(mpm.createScreenCaptureIntent())
        } catch (_: Throwable) {
            completed = true
            OverlayVisionService.onCapturePermissionResult(applicationContext, Activity.RESULT_CANCELED, null)
            finishNoAnim()
        }
    }

    override fun onDestroy() {
        if (!completed && isFinishing) {
            OverlayVisionService.onCapturePermissionResult(applicationContext, Activity.RESULT_CANCELED, null)
        }
        super.onDestroy()
    }

    private fun finishNoAnim() {
        finish()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }
}
