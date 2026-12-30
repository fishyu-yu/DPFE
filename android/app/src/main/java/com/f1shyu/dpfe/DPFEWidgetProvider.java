package com.f1shyu.dpfe;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;

public final class DPFEWidgetProvider extends AppWidgetProvider {
    private static final String MIDNIGHT = "com.f1shyu.dpfe.WIDGET_MIDNIGHT";

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("dpfe_widget", Context.MODE_PRIVATE);
    }

    // API 24/25 have no java.time. Map local date labels to UTC days so a
    // 23- or 25-hour day still counts as one calendar day.
    static long dayNumber(String value) {
        if (value.length() != 10) return Long.MIN_VALUE;
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        format.setLenient(false);
        try {
            Date date = format.parse(value);
            if (date != null && format.format(date).equals(value)) {
                return TimeUnit.MILLISECONDS.toDays(date.getTime());
            }
        } catch (ParseException ignored) {
            // An invalid exam date is equivalent to no exam.
        }
        return Long.MIN_VALUE;
    }

    static PendingIntent open(Context context, boolean review) {
        Uri uri = Uri.parse(review ? "dpfe://open/review" : "dpfe://open/home");
        Intent intent = new Intent(Intent.ACTION_VIEW, uri, context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent midnight(Context context) {
        Intent intent = new Intent(context, DPFEWidgetProvider.class).setAction(MIDNIGHT);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (MIDNIGHT.equals(action) || Intent.ACTION_DATE_CHANGED.equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            refresh(context);
        } else {
            super.onReceive(context, intent);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    @Override
    public void onDisabled(Context context) {
        context.getSystemService(AlarmManager.class).cancel(midnight(context));
    }

    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, DPFEWidgetProvider.class));
        if (ids.length == 0) return;

        SharedPreferences prefs = preferences(context);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.dpfe_widget);
        PendingIntent home = open(context, false);
        views.setOnClickPendingIntent(R.id.dpfe_widget, home);
        views.setOnClickPendingIntent(R.id.dpfe_review, home);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (prefs.getBoolean("loggedIn", false)) {
            Calendar now = Calendar.getInstance(TimeZone.getTimeZone("GMT+08:00"));
            long today = TimeUnit.MILLISECONDS.toDays(now.getTimeInMillis() + TimeUnit.HOURS.toMillis(8));
            long offset = today - prefs.getLong("day", today);
            int done = offset == 0 ? prefs.getInt("done", 0) : 0;
            int goal = prefs.getInt("goal", 0);
            int wrong = prefs.getInt("due" + Math.min(15, Math.max(0, offset)), prefs.getInt("wrong", 0));
            int streak = offset == 0 || (offset == 1 && prefs.getInt("done", 0) > 0) ? prefs.getInt("streak", 0) : 0;
            views.setTextViewText(R.id.dpfe_progress, context.getString(R.string.dpfe_widget_progress, done, goal));
            views.setContentDescription(R.id.dpfe_progress,
                context.getString(R.string.dpfe_widget_progress_description, done, goal));
            views.setTextViewText(R.id.dpfe_review, context.getString(R.string.dpfe_widget_review, wrong, streak));
            if (wrong > 0) views.setOnClickPendingIntent(R.id.dpfe_review, open(context, true));

            long exam = prefs.getLong("exam", Long.MIN_VALUE);
            if (exam >= today) {
                views.setTextViewText(R.id.dpfe_exam, exam == today
                    ? context.getString(R.string.dpfe_widget_exam_today)
                    : context.getString(R.string.dpfe_widget_exam, exam - today));
                views.setViewVisibility(R.id.dpfe_exam, View.VISIBLE);
            } else {
                views.setViewVisibility(R.id.dpfe_exam, View.GONE);
            }
            // Non-wakeup, inexact alarm. Periodic AppWidget updates also recover after reboot.
            now.add(Calendar.DATE, 1);
            now.set(Calendar.HOUR_OF_DAY, 0);
            now.set(Calendar.MINUTE, 0);
            now.set(Calendar.SECOND, 0);
            now.set(Calendar.MILLISECOND, 0);
            alarms.set(AlarmManager.RTC, now.getTimeInMillis(), midnight(context));
        } else {
            // Launchers may reapply RemoteViews to the previous account's layout.
            views.setTextViewText(R.id.dpfe_progress, context.getString(R.string.dpfe_widget_login));
            views.setContentDescription(R.id.dpfe_progress, null);
            views.setTextViewText(R.id.dpfe_review, context.getString(R.string.dpfe_widget_open));
            views.setViewVisibility(R.id.dpfe_exam, View.GONE);
            alarms.cancel(midnight(context));
        }
        manager.updateAppWidget(ids, views);
    }
}
