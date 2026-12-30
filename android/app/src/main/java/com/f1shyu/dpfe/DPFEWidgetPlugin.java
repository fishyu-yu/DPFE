package com.f1shyu.dpfe;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.JSArray;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DPFEWidget")
public final class DPFEWidgetPlugin extends Plugin {
    private static final String CHANNEL = "dpfe_badge";
    private static final String TAG = "DPFEWidget";
    private static final int BADGE_ID = 1;

    @PluginMethod
    public void update(PluginCall call) {
        Context context = getContext();
        SharedPreferences.Editor editor = DPFEWidgetProvider.preferences(context).edit().clear();
        if (call.getBoolean("loggedIn", false)) {
            JSArray due = call.getArray("due");
            if (due != null) {
                for (int offset = 0; offset < Math.min(16, due.length()); offset++) {
                    editor.putInt("due" + offset, Math.max(0, due.optInt(offset)));
                }
            }
            editor.putBoolean("loggedIn", true)
                .putInt("streak", Math.max(0, call.getInt("streak", 0)))
                .putLong("day", DPFEWidgetProvider.dayNumber(call.getString("day", "")))
                .putInt("done", Math.max(0, call.getInt("done", 0)))
                .putInt("goal", Math.max(0, call.getInt("goal", 0)))
                .putInt("wrong", Math.max(0, call.getInt("wrong", 0)))
                .putLong("exam", DPFEWidgetProvider.dayNumber(call.getString("exam", "")));
        }
        editor.apply();
        // Serialize rendering with AppWidgetProvider broadcasts, including logout.
        getBridge().executeOnMainThread(() -> {
            DPFEWidgetProvider.refresh(context);
            call.resolve();
        });
    }

    @PluginMethod
    public void setBadge(PluginCall call) {
        Context context = getContext();
        int count = Math.max(0, call.getInt("count", 0));
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (count == 0) {
            manager.cancel(TAG, BADGE_ID);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.areNotificationsEnabled()
                && (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                    || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)) {
            NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
            if (channel == null) {
                channel = new NotificationChannel(CHANNEL, context.getString(R.string.dpfe_badge_channel),
                    NotificationManager.IMPORTANCE_LOW);
                channel.setShowBadge(true);
                channel.setSound(null, null);
                channel.enableVibration(false);
                channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
                manager.createNotificationChannel(channel);
                channel = manager.getNotificationChannel(CHANNEL);
            }
            // Never override channel preferences, or post if the user made this channel audible.
            if (channel != null && channel.canShowBadge() && channel.getSound() == null
                    && !channel.shouldVibrate() && channel.getImportance() > NotificationManager.IMPORTANCE_NONE
                    && channel.getImportance() <= NotificationManager.IMPORTANCE_LOW) {
                Notification notification = new NotificationCompat.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_dpfe_badge)
                    .setContentTitle(context.getString(R.string.app_name))
                    .setContentText(context.getString(R.string.dpfe_badge_text))
                    .setContentIntent(DPFEWidgetProvider.open(context, false))
                    .setVisibility(NotificationCompat.VISIBILITY_SECRET)
                    .setSilent(true)
                    .setOnlyAlertOnce(true)
                    .setAutoCancel(true)
                    .setNumber(count)
                    .build();
                try {
                    manager.notify(TAG, BADGE_ID, notification);
                } catch (SecurityException ignored) {
                    // Permission may be revoked between checking and posting.
                }
            }
        }
        call.resolve();
    }
}
