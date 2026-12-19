package com.zeroapply.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BackgroundKeepAlive")
public class BackgroundKeepAlivePlugin extends Plugin {
    private static final int NOTIFICATION_PERM_REQ = 1002;

    @PluginMethod
    public void isBackgroundAllowed(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            allowed = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        }
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestBackgroundPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            String pkg = getContext().getPackageName();
            if (pm != null && !pm.isIgnoringBatteryOptimizations(pkg)) {
                try {
                    Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    i.setData(Uri.parse("package:" + pkg));
                    getActivity().startActivity(i);
                } catch (Exception ignored) {}
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        boolean granted = DownloadNotificationHelper.canPost(getContext());
        if (!granted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getActivity() != null) {
            ActivityCompat.requestPermissions(
                getActivity(),
                new String[]{Manifest.permission.POST_NOTIFICATIONS},
                NOTIFICATION_PERM_REQ
            );
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void showSystemNotification(PluginCall call) {
        String title = call.getString("title", "Cosmic Apply");
        String body = call.getString("body", "");
        String subText = call.getString("subText", "Cosmic Apply Alert");
        String tapTab = call.getString("tapTab", "");
        int id = call.getInt("id", (int) (System.currentTimeMillis() & 0x7FFFFFFF));

        Context ctx = getContext().getApplicationContext();
        if (!DownloadNotificationHelper.canPost(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getActivity() != null) {
            ActivityCompat.requestPermissions(
                getActivity(),
                new String[]{Manifest.permission.POST_NOTIFICATIONS},
                NOTIFICATION_PERM_REQ
            );
        }
        DownloadNotificationHelper.showAlertNotification(ctx, id, title, body, subText, tapTab);
        JSObject ret = new JSObject();
        ret.put("posted", DownloadNotificationHelper.canPost(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void startBackgroundService(PluginCall call) {
        String title = call.getString("title", "Cosmic Apply AutoApply Active");
        String body = call.getString("body", "Running applications & Local AI in the background");
        Intent intent = new Intent(getContext(), AutoApplyBackgroundService.class);
        intent.putExtra("title", title);
        intent.putExtra("body", body);
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void stopBackgroundService(PluginCall call) {
        Intent intent = new Intent(getContext(), AutoApplyBackgroundService.class);
        getContext().stopService(intent);
        call.resolve();
    }

    @PluginMethod
    public void setAutoApplySchedule(PluginCall call) {
        Context ctx = getContext().getApplicationContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        int hour = call.getInt("hour", 9);
        int minute = call.getInt("minute", 0);
        String repeatMode = call.getString("repeatMode", "daily");
        int daysMask = call.getInt("daysMask", 0b1111111);
        String platform = call.getString("platform", "linkedin");
        String role = call.getString("role", "");

        SharedPreferences prefs = ctx.getSharedPreferences(ScheduledAutoApplyReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(ScheduledAutoApplyReceiver.KEY_ENABLED, enabled)
            .putInt(ScheduledAutoApplyReceiver.KEY_HOUR, Math.max(0, Math.min(23, hour)))
            .putInt(ScheduledAutoApplyReceiver.KEY_MINUTE, Math.max(0, Math.min(59, minute)))
            .putString(ScheduledAutoApplyReceiver.KEY_REPEAT_MODE, repeatMode != null ? repeatMode : "daily")
            .putInt(ScheduledAutoApplyReceiver.KEY_DAYS_MASK, daysMask)
            .putString(ScheduledAutoApplyReceiver.KEY_PLATFORM, platform != null ? platform : "linkedin")
            .putString(ScheduledAutoApplyReceiver.KEY_ROLE, role != null ? role : "")
            .apply();

        long nextTriggerAt = enabled ? ScheduledAutoApplyReceiver.scheduleFromPrefs(ctx) : 0L;
        if (!enabled) {
            ScheduledAutoApplyReceiver.cancelAlarm(ctx);
        }

        JSObject ret = new JSObject();
        ret.put("scheduled", enabled && nextTriggerAt > 0L);
        ret.put("nextTriggerAt", nextTriggerAt);
        ret.put("canExactAlarm", ScheduledAutoApplyReceiver.canScheduleExactAlarms(ctx));
        ret.put("batteryUnrestricted", isBatteryUnrestricted(ctx));
        ret.put("notificationsGranted", DownloadNotificationHelper.canPost(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void getAutoApplyScheduleStatus(PluginCall call) {
        Context ctx = getContext().getApplicationContext();
        SharedPreferences prefs = ctx.getSharedPreferences(ScheduledAutoApplyReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        JSObject ret = new JSObject();
        ret.put("enabled", prefs.getBoolean(ScheduledAutoApplyReceiver.KEY_ENABLED, false));
        ret.put("nextTriggerAt", prefs.getLong(ScheduledAutoApplyReceiver.KEY_NEXT_TRIGGER_AT, 0L));
        ret.put("canExactAlarm", ScheduledAutoApplyReceiver.canScheduleExactAlarms(ctx));
        ret.put("batteryUnrestricted", isBatteryUnrestricted(ctx));
        ret.put("notificationsGranted", DownloadNotificationHelper.canPost(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestExactAlarmPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getActivity() != null) {
            try {
                Intent i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                i.setData(Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(i);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    private static boolean isBatteryUnrestricted(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
    }
}
