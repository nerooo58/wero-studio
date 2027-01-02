package com.nerooo58.werostudio;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
    private static final int REQUEST_CODE_RECORD_AUDIO = 2001;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        CrashLogManager.installUncaughtHandler(getApplicationContext());
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(MediaGalleryPlugin.class);
        registerPlugin(YouTubeAuthPlugin.class);
        registerPlugin(CrashLogPlugin.class);
        super.onCreate(savedInstanceState);

        ensureAudioPermission();
        configureWebChromeClient();
    }

    private void ensureAudioPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            int status = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO);
            if (status != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    this,
                    new String[]{ Manifest.permission.RECORD_AUDIO },
                    REQUEST_CODE_RECORD_AUDIO
                );
            }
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
    public void onResume() {
        super.onResume();
        if (MediaGalleryPlugin.isKeepScreenOnRequested()) {
            MediaGalleryPlugin.applyKeepScreenOn(this, true);
        }
    }
}
