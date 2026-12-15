package com.zeroapply.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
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
}
