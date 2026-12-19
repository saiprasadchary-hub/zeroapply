package com.zeroapply.app;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.Calendar;

/**
 * Fires at the user's configured alarm time to wake Cosmic Apply, start its foreground keep-alive
 * service, and launch MainActivity directly into Auto-Apply for the configured platform & role.
 */
public class ScheduledAutoApplyReceiver extends BroadcastReceiver {
    static final String PREFS_NAME = "zeroapply_schedule_prefs";
    static final String KEY_ENABLED = "enabled";
    static final String KEY_HOUR = "hour";
    static final String KEY_MINUTE = "minute";
    static final String KEY_REPEAT_MODE = "repeat_mode";
    static final String KEY_DAYS_MASK = "days_mask";
    static final String KEY_PLATFORM = "platform";
    static final String KEY_ROLE = "role";
    static final String KEY_NEXT_TRIGGER_AT = "next_trigger_at";

    static final String ACTION_TRIGGER = "com.zeroapply.app.ACTION_SCHEDULED_AUTO_APPLY";
    private static final int ALARM_REQUEST_CODE = 5104;
    private static final int SCHEDULE_NOTIFICATION_ID = 5105;
    private static final String TAG = "ScheduledAutoApply";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(KEY_ENABLED, false);

        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || "android.intent.action.QUICKBOOT_POWERON".equals(action)) {
            if (enabled) {
                scheduleFromPrefs(context);
            }
            return;
        }

        if (!ACTION_TRIGGER.equals(action) || !enabled) {
            return;
        }

        int hour = prefs.getInt(KEY_HOUR, 9);
        int minute = prefs.getInt(KEY_MINUTE, 0);
        String repeatMode = prefs.getString(KEY_REPEAT_MODE, "daily");
        int daysMask = prefs.getInt(KEY_DAYS_MASK, 0b1111111);
        String platform = prefs.getString(KEY_PLATFORM, "linkedin");
        String role = prefs.getString(KEY_ROLE, "");

        if ("once".equals(repeatMode)) {
            prefs.edit()
                .putBoolean(KEY_ENABLED, false)
                .putLong(KEY_NEXT_TRIGGER_AT, 0L)
                .apply();
        } else {
            scheduleFromPrefs(context);
        }

        String displayRole = (role != null && !role.trim().isEmpty()) ? role.trim() : "your target role";
        String displayPlatform = capitalizePlatform(platform);

        try {
            Intent fgIntent = new Intent(context, AutoApplyBackgroundService.class);
            fgIntent.putExtra("title", "Scheduled Auto-Apply Active");
            fgIntent.putExtra("body", "Applying for " + displayRole + " on " + displayPlatform);
            fgIntent.putExtra("channelId", DownloadNotificationHelper.PROGRESS_CHANNEL_ID);
            fgIntent.putExtra("notificationId", 4041);
            ContextCompat.startForegroundService(context, fgIntent);
        } catch (Exception e) {
            Log.w(TAG, "Foreground service start failed: " + e.getMessage());
        }

        String triggerId = "alarm_" + System.currentTimeMillis();
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        launchIntent.putExtra("zeroapply_scheduled_autostart", true);
        launchIntent.putExtra("zeroapply_scheduled_platform", platform != null ? platform : "linkedin");
        launchIntent.putExtra("zeroapply_scheduled_role", role != null ? role : "");
        launchIntent.putExtra("zeroapply_scheduled_trigger_id", triggerId);

        postScheduledWakeNotification(context, launchIntent, displayRole, displayPlatform);

        try {
            context.startActivity(launchIntent);
        } catch (Exception e) {
            Log.w(TAG, "Direct background activity launch restricted by OS; notification posted: " + e.getMessage());
        }
    }

    private static void postScheduledWakeNotification(
        Context ctx,
        Intent launchIntent,
        String displayRole,
        String displayPlatform
    ) {
        if (!DownloadNotificationHelper.canPost(ctx)) return;
        DownloadNotificationHelper.ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        PendingIntent pi = PendingIntent.getActivity(
            ctx,
            SCHEDULE_NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Bitmap largeIcon = DownloadNotificationHelper.decodeAppBitmap(ctx);
        String body = "Starting Auto-Apply for " + displayRole + " on " + displayPlatform + ".";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, DownloadNotificationHelper.READY_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_cosmic)
            .setColor(0xFF0F172A)
            .setContentTitle("Scheduled Auto-Apply Triggered")
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setSubText("Auto-Apply Alarm")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(pi);

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }
        try {
            nm.notify(SCHEDULE_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {}
    }

    static long scheduleFromPrefs(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(KEY_ENABLED, false);
        if (!enabled) {
            cancelAlarm(ctx);
            return 0L;
        }
        int hour = prefs.getInt(KEY_HOUR, 9);
        int minute = prefs.getInt(KEY_MINUTE, 0);
        String repeatMode = prefs.getString(KEY_REPEAT_MODE, "daily");
        int daysMask = prefs.getInt(KEY_DAYS_MASK, 0b1111111);

        long triggerAt = computeNextTriggerMillis(hour, minute, repeatMode, daysMask);
        if (triggerAt <= 0L) {
            cancelAlarm(ctx);
            return 0L;
        }

        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return 0L;

        Intent alarmIntent = new Intent(ctx, ScheduledAutoApplyReceiver.class);
        alarmIntent.setAction(ACTION_TRIGGER);
        PendingIntent pi = PendingIntent.getBroadcast(
            ctx,
            ALARM_REQUEST_CODE,
            alarmIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (am.canScheduleExactAlarms()) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            }
            prefs.edit().putLong(KEY_NEXT_TRIGGER_AT, triggerAt).apply();
            return triggerAt;
        } catch (SecurityException se) {
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                prefs.edit().putLong(KEY_NEXT_TRIGGER_AT, triggerAt).apply();
                return triggerAt;
            } catch (Exception ignored) {
                return 0L;
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed to schedule alarm: " + e.getMessage());
            return 0L;
        }
    }

    static void cancelAlarm(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                Intent alarmIntent = new Intent(ctx, ScheduledAutoApplyReceiver.class);
                alarmIntent.setAction(ACTION_TRIGGER);
                PendingIntent pi = PendingIntent.getBroadcast(
                    ctx,
                    ALARM_REQUEST_CODE,
                    alarmIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                am.cancel(pi);
                pi.cancel();
            }
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putLong(KEY_NEXT_TRIGGER_AT, 0L)
                .apply();
        } catch (Exception ignored) {}
    }

    static boolean canScheduleExactAlarms(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    static long computeNextTriggerMillis(int hour, int minute, String repeatMode, int daysMask) {
        long now = System.currentTimeMillis();
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(now);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        cal.set(Calendar.HOUR_OF_DAY, Math.max(0, Math.min(23, hour)));
        cal.set(Calendar.MINUTE, Math.max(0, Math.min(59, minute)));

        if (cal.getTimeInMillis() <= now + 2_000L) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }

        if ("once".equals(repeatMode) || "daily".equals(repeatMode)) {
            return cal.getTimeInMillis();
        }

        int effectiveMask = "weekdays".equals(repeatMode)
            ? 0b0111110 // Mon(1)..Fri(5) in 0=Sun..6=Sat
            : (daysMask & 0b1111111);
        if (effectiveMask == 0) {
            effectiveMask = 0b1111111;
        }

        for (int i = 0; i < 8; i++) {
            int dayIdx = cal.get(Calendar.DAY_OF_WEEK) - 1; // Sunday=0 .. Saturday=6
            if ((effectiveMask & (1 << dayIdx)) != 0) {
                return cal.getTimeInMillis();
            }
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }
        return cal.getTimeInMillis();
    }

    private static String capitalizePlatform(String platform) {
        if (platform == null || platform.trim().isEmpty()) return "LinkedIn";
        String lower = platform.trim().toLowerCase();
        if ("linkedin".equals(lower)) return "LinkedIn";
        if ("auto".equals(lower)) return "Auto-Detect";
        return Character.toUpperCase(lower.charAt(0)) + lower.substring(1);
    }
}
