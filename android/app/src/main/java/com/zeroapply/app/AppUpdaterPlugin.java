package com.zeroapply.app;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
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

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final int UPDATE_PROGRESS_NOTIFICATION_ID = 4042;
    private static final int UPDATE_READY_NOTIFICATION_ID = 4043;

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
    public void clearUpdateNotifications(PluginCall call) {
        cleanupInstalledUpdateArtifacts(getContext(), true);
        call.resolve();
    }

    static void cleanupInstalledUpdateArtifacts(Context ctx, boolean forceClearTray) {
        if (ctx == null) return;
        long installedCode = 0;
        try {
            PackageInfo pInfo = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            installedCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pInfo.getLongVersionCode()
                : pInfo.versionCode;
        } catch (Exception ignored) {}

        boolean deletedInstalledApk = false;
        try {
            File updatesDir = new File(ctx.getCacheDir(), "updates");
            File[] files = updatesDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (!f.getName().endsWith(".apk")) continue;
                    PackageInfo archive = ctx.getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0);
                    long apkCode = 0;
                    if (archive != null) {
                        apkCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                            ? archive.getLongVersionCode()
                            : archive.versionCode;
                    }
                    if (archive == null || (installedCode > 0 && apkCode <= installedCode)) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                        deletedInstalledApk = true;
                        if (apkCode > 0 && apkCode < 900) {
                            DownloadNotificationHelper.cancel(ctx, 4100 + (int) apkCode);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}

        if (forceClearTray || deletedInstalledApk) {
            DownloadNotificationHelper.cancel(ctx, UPDATE_READY_NOTIFICATION_ID);
            for (int v = 1; v <= Math.min(250, Math.max(40, (int) installedCode + 2)); v++) {
                DownloadNotificationHelper.cancel(ctx, 4100 + v);
            }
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
        DownloadNotificationHelper.ensureChannels(appContext);
        if (!DownloadNotificationHelper.canPost(appContext)
            && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getActivity() != null) {
            ActivityCompat.requestPermissions(
                getActivity(),
                new String[]{Manifest.permission.POST_NOTIFICATIONS},
                1003
            );
        }

        final String versionTitle = versionLabel != null && !versionLabel.isEmpty() && !versionLabel.equals("latest")
            ? "Cosmic Apply v" + versionLabel
            : "Cosmic Apply Update";
        final Bitmap largeIcon = DownloadNotificationHelper.decodeAppBitmap(appContext);
        final boolean startedKeeper = DownloadNotificationHelper.startForegroundKeepAlive(
            appContext,
            UPDATE_PROGRESS_NOTIFICATION_ID,
            "Downloading " + versionTitle,
            "Starting download..."
        );

        DownloadNotificationHelper.cancel(appContext, UPDATE_READY_NOTIFICATION_ID);
        DownloadNotificationHelper.showProgress(
            appContext,
            UPDATE_PROGRESS_NOTIFICATION_ID,
            largeIcon,
            "Downloading " + versionTitle,
            "Starting download...",
            "Update",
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
                        boolean timeElapsed = (nowMs - lastNotifyMs) >= DownloadNotificationHelper.THROTTLE_MS;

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
                                DownloadNotificationHelper.showProgress(
                                    appContext,
                                    UPDATE_PROGRESS_NOTIFICATION_ID,
                                    largeIcon,
                                    "Downloading " + versionTitle,
                                    DownloadNotificationHelper.formatStatus(downloaded, totalBytes, pct, bytesPerSec),
                                    DownloadNotificationHelper.formatSpeedSubText(bytesPerSec, pct),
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

                DownloadNotificationHelper.stopForegroundKeepAlive(appContext, startedKeeper);
                DownloadNotificationHelper.cancel(appContext, UPDATE_PROGRESS_NOTIFICATION_ID);

                PendingIntent installPending = PendingIntent.getActivity(
                    appContext,
                    UPDATE_READY_NOTIFICATION_ID,
                    installIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                long finalSize = totalBytes > 0 ? totalBytes : downloaded;
                DownloadNotificationHelper.showCompleted(
                    appContext,
                    UPDATE_READY_NOTIFICATION_ID,
                    largeIcon,
                    versionTitle + " is ready",
                    "Tap to install update (" + DownloadNotificationHelper.formatBytes(finalSize) + ")",
                    "Cosmic Apply",
                    installPending
                );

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
                DownloadNotificationHelper.stopForegroundKeepAlive(appContext, startedKeeper);
                DownloadNotificationHelper.cancel(appContext, UPDATE_PROGRESS_NOTIFICATION_ID);
                DownloadNotificationHelper.showFailed(
                    appContext,
                    UPDATE_READY_NOTIFICATION_ID,
                    largeIcon,
                    "Couldn't update Cosmic Apply",
                    e.getMessage()
                );
                call.reject("Update download failed: " + e.getMessage());
            } finally {
                isDownloading = false;
                if (conn != null) conn.disconnect();
            }
        }).start();
    }
}
