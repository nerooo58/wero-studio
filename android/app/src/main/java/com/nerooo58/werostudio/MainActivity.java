package com.nerooo58.werostudio;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        CrashLogManager.installUncaughtHandler(getApplicationContext());
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(MediaGalleryPlugin.class);
        registerPlugin(NativeExportPlugin.class);
        registerPlugin(YouTubeAuthPlugin.class);
        registerPlugin(CrashLogPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
