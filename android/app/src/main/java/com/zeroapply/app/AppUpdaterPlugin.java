package com.zeroapply.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String UPDATE_PROGRESS_CHANNEL_ID = "zeroapply_updates_progress";
    private static final String UPDATE_READY_CHANNEL_ID = "zeroapply_updates_ready";
    private static final int UPDATE_PROGRESS_NOTIFICATION_ID = 4042;
    private static final int UPDATE_READY_NOTIFICATION_ID = 4043;
    private static final long NOTIFY_THROTTLE_MS = 450L;

    private volatile boolean isDownloading = false;

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo pInfo = getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pInfo.getLongVersionCode()
                : pInfo.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionCode", versionCode);
            ret.put("versionName", pInfo.versionName != null ? pInfo.versionName : "1.0");
            ret.put("packageName", getContext().getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read app version: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String apkUrl = call.getString("apkUrl", "");
        String versionLabel = call.getString("versionName", "latest");
        if (apkUrl == null || !(apkUrl.startsWith("https://") || apkUrl.startsWith("http://"))) {
            call.reject("Valid apkUrl is required");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(permIntent);
            } catch (Exception ignored) {}
            JSObject ret = new JSObject();
            ret.put("needsInstallPermission", true);
            call.resolve(ret);
            return;
        }

        if (isDownloading) {
            JSObject ret = new JSObject();
            ret.put("alreadyDownloading", true);
            call.resolve(ret);
            return;
        }

        final Context appContext = getContext().getApplicationContext();
        ensureNotificationChannels(appContext);

        final String versionTitle = versionLabel != null && !versionLabel.isEmpty() && !versionLabel.equals("latest")
            ? "ZeroApply v" + versionLabel
            : "ZeroApply Update";
        final Bitmap largeIcon = decodeAppBitmap(appContext);
        final boolean startedForegroundKeeper = !AutoApplyBackgroundService.isServiceRunning;
        if (startedForegroundKeeper) {
            try {
                Intent fgIntent = new Intent(appContext, AutoApplyBackgroundService.class);
                fgIntent.putExtra("notificationId", UPDATE_PROGRESS_NOTIFICATION_ID);
                fgIntent.putExtra("channelId", UPDATE_PROGRESS_CHANNEL_ID);
                fgIntent.putExtra("title", "Downloading " + versionTitle);
                fgIntent.putExtra("body", "Connecting to update server...");
                fgIntent.putExtra("smallIcon", android.R.drawable.stat_sys_download);
                fgIntent.putExtra("showProgress", true);
                ContextCompat.startForegroundService(appContext, fgIntent);
            } catch (Exception ignored) {}
        }

        cancelNotification(appContext, UPDATE_READY_NOTIFICATION_ID);
        postProgressNotification(
            appContext,
            largeIcon,
            "Downloading " + versionTitle,
            "Connecting to update server...",
            "App Update",
            0,
            true
        );

        isDownloading = true;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                File outFile = new File(appContext.getCacheDir(), "zeroapply-update.apk");
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }

                String currentUrl = apkUrl;
                for (int redirects = 0; redirects < 6; redirects++) {
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(60000);
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307
                        || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) break;
                        currentUrl = loc;
                        continue;
                    }
                    break;
                }

                if (conn == null || conn.getResponseCode() >= 400) {
                    int status = conn != null ? conn.getResponseCode() : -1;
                    throw new IllegalStateException("Download failed with HTTP " + status);
                }

                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0;
                long startMs = SystemClock.elapsedRealtime();
                long lastNotifyMs = 0L;
                int lastPercent = -1;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[65536];
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        out.write(buf, 0, read);
                        downloaded += read;

                        long nowMs = SystemClock.elapsedRealtime();
                        int pct = totalBytes > 0
                            ? (int) Math.min(100, (downloaded * 100L) / totalBytes)
                            : -1;

                        boolean pctChanged = pct >= 0 && pct != lastPercent;
                        boolean timeElapsed = (nowMs - lastNotifyMs) >= NOTIFY_THROTTLE_MS;

                        if (pctChanged || timeElapsed) {
                            long elapsedMs = Math.max(250L, nowMs - startMs);
                            double bytesPerSec = (downloaded * 1000.0) / elapsedMs;

                            if (pctChanged) {
                                lastPercent = pct;
                                JSObject prog = new JSObject();
                                prog.put("progress", pct);
                                prog.put("downloadedBytes", downloaded);
                                prog.put("totalBytes", totalBytes);
                                prog.put("speedBytesPerSec", Math.round(bytesPerSec));
                                notifyListeners("downloadProgress", prog);
                            }

                            if (timeElapsed || pct == 100) {
                                lastNotifyMs = nowMs;
                                String statusText = formatNotificationStatus(downloaded, totalBytes, pct, bytesPerSec);
                                String subText = formatSpeedSubText(bytesPerSec, pct);
                                postProgressNotification(
                                    appContext,
                                    largeIcon,
                                    "Downloading " + versionTitle,
                                    statusText,
                                    subText,
                                    Math.max(0, pct),
                                    totalBytes <= 0
                                );
                            }
                        }
                    }
                    out.flush();
                }

                Uri apkUri = FileProvider.getUriForFile(
                    appContext,
                    appContext.getPackageName() + ".fileprovider",
                    outFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

                stopProgressKeepAlive(appContext, startedForegroundKeeper);
                cancelNotification(appContext, UPDATE_PROGRESS_NOTIFICATION_ID);
                postReadyToInstallNotification(appContext, largeIcon, versionTitle, totalBytes > 0 ? totalBytes : downloaded, installIntent);

                if (getActivity() != null) {
                    getActivity().runOnUiThread(() -> {
                        try {
                            getActivity().startActivity(installIntent);
                        } catch (Exception ignored) {}
                    });
                }

                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Exception e) {
                stopProgressKeepAlive(appContext, startedForegroundKeeper);
                cancelNotification(appContext, UPDATE_PROGRESS_NOTIFICATION_ID);
                postFailedNotification(appContext, largeIcon, versionTitle, e.getMessage());
                call.reject("Update download failed: " + e.getMessage());
            } finally {
                isDownloading = false;
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private static void stopProgressKeepAlive(Context ctx, boolean startedForegroundKeeper) {
        if (!startedForegroundKeeper) return;
        try {
            ctx.stopService(new Intent(ctx, AutoApplyBackgroundService.class));
        } catch (Exception ignored) {}
    }

    private static void ensureNotificationChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel progressChannel = new NotificationChannel(
            UPDATE_PROGRESS_CHANNEL_ID,
            "App Update Progress",
            NotificationManager.IMPORTANCE_LOW
        );
        progressChannel.setDescription("Live download progress bar while updating ZeroApply");
        progressChannel.setShowBadge(false);
        nm.createNotificationChannel(progressChannel);

        NotificationChannel readyChannel = new NotificationChannel(
            UPDATE_READY_CHANNEL_ID,
            "App Update Ready",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        readyChannel.setDescription("Notifies you when a downloaded ZeroApply update is ready to install");
        nm.createNotificationChannel(readyChannel);
    }

    private static boolean canPostNotifications(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private static Bitmap decodeAppBitmap(Context ctx) {
        try {
            return BitmapFactory.decodeResource(ctx.getResources(), R.mipmap.ic_launcher);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static PendingIntent buildOpenAppPendingIntent(Context ctx) {
        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            ctx,
            UPDATE_PROGRESS_NOTIFICATION_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static void postProgressNotification(
        Context ctx,
        Bitmap largeIcon,
        String title,
        String body,
        String subText,
        int progress,
        boolean indeterminate
    ) {
        if (!canPostNotifications(ctx)) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, UPDATE_PROGRESS_CHANNEL_ID)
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
            .setContentIntent(buildOpenAppPendingIntent(ctx));

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }
        try {
            nm.notify(UPDATE_PROGRESS_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {}
    }

    private static void postReadyToInstallNotification(
        Context ctx,
        Bitmap largeIcon,
        String versionTitle,
        long sizeBytes,
        Intent installIntent
    ) {
        if (!canPostNotifications(ctx)) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        PendingIntent installPending = PendingIntent.getActivity(
            ctx,
            UPDATE_READY_NOTIFICATION_ID,
            installIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String sizeLabel = formatBytes(sizeBytes);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, UPDATE_READY_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(versionTitle + " Ready to Install")
            .setContentText("Download complete (" + sizeLabel + ") — tap to install")
            .setSubText("Update Ready")
            .setAutoCancel(true)
            .setOngoing(false)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(installPending);

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }
        try {
            nm.notify(UPDATE_READY_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {}
    }

    private static void postFailedNotification(
        Context ctx,
        Bitmap largeIcon,
        String versionTitle,
        String reason
    ) {
        if (!canPostNotifications(ctx)) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String msg = reason != null && !reason.trim().isEmpty()
            ? reason.trim()
            : "Tap to retry inside ZeroApply";
        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, UPDATE_READY_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(versionTitle + " Update Failed")
            .setContentText(msg)
            .setAutoCancel(true)
            .setOngoing(false)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(buildOpenAppPendingIntent(ctx));

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }
        try {
            nm.notify(UPDATE_READY_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {}
    }

    private static void cancelNotification(Context ctx, int id) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(id);
        } catch (Exception ignored) {}
    }

    private static String formatNotificationStatus(long downloaded, long total, int pct, double bytesPerSec) {
        String dl = formatBytes(downloaded);
        if (total <= 0 || pct < 0) {
            return dl + " downloaded";
        }
        String tot = formatBytes(total);
        if (bytesPerSec > 20_000 && total > downloaded) {
            long etaSec = Math.max(1L, Math.round((total - downloaded) / bytesPerSec));
            return dl + " / " + tot + " • ~" + formatEta(etaSec) + " left";
        }
        return dl + " / " + tot + " • " + pct + "%";
    }

    private static String formatSpeedSubText(double bytesPerSec, int pct) {
        String pctStr = pct >= 0 ? (pct + "%") : "Downloading";
        if (bytesPerSec > 20_000) {
            return pctStr + " • " + formatBytes(Math.round(bytesPerSec)) + "/s";
        }
        return pctStr;
    }

    private static String formatEta(long seconds) {
        if (seconds < 60) return seconds + "s";
        long mins = seconds / 60;
        long rem = seconds % 60;
        return rem > 0 ? (mins + "m " + rem + "s") : (mins + "m");
    }

    private static String formatBytes(long bytes) {
        if (bytes < 1024L * 1024L) {
            return Math.max(1L, bytes / 1024L) + " KB";
        }
        double mb = bytes / (1024.0 * 1024.0);
        if (mb < 1024.0) {
            return String.format(Locale.US, "%.0f MB", mb);
        }
        double gb = mb / 1024.0;
        return String.format(Locale.US, "%.2f GB", gb);
    }
}
