package com.f1shyu.dpfe;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DPFEWidgetPlugin.class);
        registerPlugin(ShareInboxPlugin.class);
        registerPlugin(UpdatePlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null) {
            getBridge().getWebView().setBackgroundColor(android.graphics.Color.TRANSPARENT);
        }
    }
}
