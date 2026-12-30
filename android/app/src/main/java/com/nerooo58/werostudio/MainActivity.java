package com.nerooo58.werostudio;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(MediaGalleryPlugin.class);
        registerPlugin(NativeExportPlugin.class);
        registerPlugin(YouTubeAuthPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
