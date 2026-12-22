package com.f1shyu.dpfe;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.UUID;

@CapacitorPlugin(name = "DPFEInbox")
public class ShareInboxPlugin extends Plugin {
    private SharedPreferences inbox() {
        return getContext().getSharedPreferences("dpfe_inbox", Context.MODE_PRIVATE);
    }

    @Override
    protected synchronized void handleOnNewIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction()) ||
            !"text/plain".equals(intent.getType())) return;
        CharSequence value = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_TEXT);
        if (value == null || value.length() > 200000 || value.toString().trim().isEmpty()) return;
        inbox().edit().putString("text",value.toString()).putString("id",UUID.randomUUID().toString())
            .putLong("time", System.currentTimeMillis()).apply();
        notifyListeners("available",new JSObject());
    }

    @PluginMethod
    public synchronized void peek(PluginCall call) {
        SharedPreferences data = inbox();
        JSObject result = new JSObject();
        if (System.currentTimeMillis() - data.getLong("time",0) > 86400000L) {
            data.edit().clear().apply();
        } else if (data.contains("id")) {
            result.put("id",data.getString("id",""));
            result.put("text",data.getString("text",""));
        }
        call.resolve(result);
    }

    @PluginMethod
    public synchronized void discard(PluginCall call) {
        if (call.getString("id", "").equals(inbox().getString("id", null))) inbox().edit().clear().apply();
        call.resolve();
    }
}
