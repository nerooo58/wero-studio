package com.nerooo58.werostudio;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int REQUEST_CODE_PEDRO_PERMISSIONS = 2001;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        CrashLogManager.installUncaughtHandler(getApplicationContext());
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(MediaGalleryPlugin.class);
        registerPlugin(YouTubeAuthPlugin.class);
        registerPlugin(CrashLogPlugin.class);
        registerPlugin(WakeWordPlugin.class);
        registerPlugin(DeviceControlPlugin.class);
        registerPlugin(OverlayPlugin.class);
        super.onCreate(savedInstanceState);

        handleWakeIntent(getIntent());
        ensurePedroPermissions();
        configureWebChromeClient();

        WakeWordService.setAppInForeground(this, true);

        if (OverlayVisionService.isEnabledInPrefs(this)
                && OverlayVisionService.canDrawOverlays(this)) {
            OverlayVisionService.start(this);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWakeIntent(intent);
    }

    private void handleWakeIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        boolean fromWakeExtra = intent.getBooleanExtra(WakeWordService.EXTRA_WAKE_WORD_TRIGGERED, false);
        boolean fromAssist = Intent.ACTION_ASSIST.equals(intent.getAction());
        if (fromWakeExtra || fromAssist) {
            intent.removeExtra(WakeWordService.EXTRA_WAKE_WORD_TRIGGERED);
            WakeWordPlugin.markWakeTriggered();
        }
    }

    private void ensurePedroPermissions() {
        List<String> missing = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.RECORD_AUDIO);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.BLUETOOTH_CONNECT);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN)
                    != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.BLUETOOTH_SCAN);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }
        if (!missing.isEmpty()) {
            ActivityCompat.requestPermissions(
                this,
                missing.toArray(new String[0]),
                REQUEST_CODE_PEDRO_PERMISSIONS
            );
        }
    }

    private void configureWebChromeClient() {
        if (this.bridge == null) {
            return;
        }
        WebView webView = this.bridge.getWebView();
        if (webView == null) {
            return;
        }
        webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                if (request == null) {
                    return;
                }
                runOnUiThread(() -> {
                    String[] resources = request.getResources();
                    if (resources != null && resources.length > 0) {
                        request.grant(resources);
                    } else {
                        super.onPermissionRequest(request);
                    }
                });
            }
        });
    }

    @Override
    public void onStart() {
        super.onStart();
        WakeWordService.setAppInForeground(this, true);
    }

    @Override
    public void onResume() {
        super.onResume();
        WakeWordService.setAppInForeground(this, true);
        if (MediaGalleryPlugin.isKeepScreenOnRequested()) {
            MediaGalleryPlugin.applyKeepScreenOn(this, true);
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        if (!isChangingConfigurations()) {
            WakeWordService.setAppInForeground(this, false);
        }
    }

    @Override
    public void onDestroy() {
        if (!isChangingConfigurations()) {
            WakeWordService.setAppInForeground(this, false);
        }
        super.onDestroy();
    }
}
