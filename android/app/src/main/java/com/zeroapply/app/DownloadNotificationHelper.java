package com.zeroapply.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.Locale;

/**
 * Shared notification + foreground-service keep-alive utility for large Android downloads
 * (both APK self-updates and the one-time 1.5B local AI brain download).
 */
final class DownloadNotificationHelper {
    static final String PROGRESS_CHANNEL_ID = "zeroapply_updates_progress";
    static final String READY_CHANNEL_ID = "zeroapply_updates_ready";
    static final long THROTTLE_MS = 450L;

    private DownloadNotificationHelper() {}

    static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel progressChannel = new NotificationChannel(
            PROGRESS_CHANNEL_ID,
            "Downloads & App Updates",
            NotificationManager.IMPORTANCE_LOW
        );
        progressChannel.setDescription("Live progress bar while downloading ZeroApply updates or the local AI model");
        progressChannel.setShowBadge(false);
        nm.createNotificationChannel(progressChannel);

        NotificationChannel readyChannel = new NotificationChannel(
            READY_CHANNEL_ID,
            "Downloads Ready",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        readyChannel.setDescription("Notifies when a downloaded update or AI model is ready");
        nm.createNotificationChannel(readyChannel);
    }

    static boolean startForegroundKeepAlive(Context ctx, int notificationId, String title, String body) {
        if (AutoApplyBackgroundService.isServiceRunning) return false;
        try {
            Intent fgIntent = new Intent(ctx, AutoApplyBackgroundService.class);
            fgIntent.putExtra("notificationId", notificationId);
            fgIntent.putExtra("channelId", PROGRESS_CHANNEL_ID);
            fgIntent.putExtra("title", title);
            fgIntent.putExtra("body", body);
            fgIntent.putExtra("smallIcon", android.R.drawable.stat_sys_download);
            fgIntent.putExtra("showProgress", true);
            ContextCompat.startForegroundService(ctx, fgIntent);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    static void stopForegroundKeepAlive(Context ctx, boolean startedKeeper) {
        if (!startedKeeper) return;
        try {
            ctx.stopService(new Intent(ctx, AutoApplyBackgroundService.class));
        } catch (Exception ignored) {}
    }

    static Bitmap decodeAppBitmap(Context ctx) {
        try {
            return BitmapFactory.decodeResource(ctx.getResources(), R.mipmap.ic_launcher);
        } catch (Exception ignored) {
            return null;
        }
    }

    static PendingIntent openAppPendingIntent(Context ctx, int requestCode) {
        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            ctx,
            requestCode,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static void showProgress(
        Context ctx,
        int notificationId,
        Bitmap largeIcon,
        String title,
        String body,
        String subText,
        int progress,
        boolean indeterminate
    ) {
        if (!canPost(ctx)) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, PROGRESS_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(body)
            .setSubText(subText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setProgress(100, Math.max(0, Math.min(100, progress)), indeterminate)
            .setContentIntent(openAppPendingIntent(ctx, notificationId));

        if (largeIcon != null) builder.setLargeIcon(largeIcon);
        try {
            nm.notify(notificationId, builder.build());
        } catch (SecurityException ignored) {}
    }

    static void showCompleted(
        Context ctx,
        int notificationId,
        Bitmap largeIcon,
        String title,
        String body,
        String subText,
        PendingIntent tapIntent
    ) {
        if (!canPost(ctx)) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, READY_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(title)
            .setContentText(body)
            .setSubText(subText)
            .setAutoCancel(true)
            .setOngoing(false)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(tapIntent != null ? tapIntent : openAppPendingIntent(ctx, notificationId));

        if (largeIcon != null) builder.setLargeIcon(largeIcon);
        try {
            nm.notify(notificationId, builder.build());
        } catch (SecurityException ignored) {}
    }

    static void showFailed(
        Context ctx,
        int notificationId,
        Bitmap largeIcon,
        String title,
        String reason
    ) {
        if (!canPost(ctx)) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String msg = reason != null && !reason.trim().isEmpty()
            ? reason.trim()
            : "Tap to retry inside ZeroApply";
        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, READY_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(title)
            .setContentText(msg)
            .setAutoCancel(true)
            .setOngoing(false)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openAppPendingIntent(ctx, notificationId));

        if (largeIcon != null) builder.setLargeIcon(largeIcon);
        try {
            nm.notify(notificationId, builder.build());
        } catch (SecurityException ignored) {}
    }

    static void cancel(Context ctx, int notificationId) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(notificationId);
        } catch (Exception ignored) {}
    }

    static String formatStatus(long downloaded, long total, int pct, double bytesPerSec) {
        String dl = formatBytes(downloaded);
        if (total <= 0 || pct < 0) return dl + " downloaded";
        String tot = formatBytes(total);
        if (bytesPerSec > 20_000 && total > downloaded) {
            long etaSec = Math.max(1L, Math.round((total - downloaded) / bytesPerSec));
            return dl + " / " + tot + " • ~" + formatEta(etaSec) + " left";
        }
        return dl + " / " + tot + " • " + pct + "%";
    }

    static String formatSpeedSubText(double bytesPerSec, int pct) {
        String pctStr = pct >= 0 ? (pct + "%") : "Downloading";
        if (bytesPerSec > 20_000) {
            return pctStr + " • " + formatBytes(Math.round(bytesPerSec)) + "/s";
        }
        return pctStr;
    }

    static String formatBytes(long bytes) {
        if (bytes < 1024L * 1024L) {
            return Math.max(1L, bytes / 1024L) + " KB";
        }
        double mb = bytes / (1024.0 * 1024.0);
        if (mb < 1024.0) {
            return String.format(Locale.US, "%.0f MB", mb);
        }
        return String.format(Locale.US, "%.2f GB", mb / 1024.0);
    }

    private static String formatEta(long seconds) {
        if (seconds < 60) return seconds + "s";
        long mins = seconds / 60;
        long rem = seconds % 60;
        return rem > 0 ? (mins + "m " + rem + "s") : (mins + "m");
    }

    private static boolean canPost(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }
}
