package com.zeroapply.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Lightweight OS-scheduled background job (zero extra dependencies, low battery) that checks
 * https://zero-apply.web.app/android-version.json even when Cosmic Apply is closed or backgrounded,
 * and posts a real heads-up notification immediately when a new APK version is available.
 */
public class UpdateCheckJobService extends JobService {
    private static final int JOB_ID = 7301;
    private static final long CHECK_INTERVAL_MS = 4L * 60L * 60L * 1000L;
    private static final String MANIFEST_URL = "https://zero-apply.web.app/android-version.json";
    private static final String PREFS = "zeroapply_bg_update_prefs";
    private static final String KEY_LAST_NOTIFIED_CODE = "last_notified_version_code";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    static void schedule(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return;
        try {
            JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return;
            ComponentName component = new ComponentName(ctx, UpdateCheckJobService.class);
            JobInfo.Builder builder = new JobInfo.Builder(JOB_ID, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setPeriodic(CHECK_INTERVAL_MS);
            scheduler.schedule(builder.build());
        } catch (Exception ignored) {}
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        final Context appCtx = getApplicationContext();
        executor.execute(() -> {
            boolean needsReschedule = false;
            try {
                if (!DownloadNotificationHelper.canPost(appCtx)) {
                    jobFinished(params, false);
                    return;
                }
                PackageInfo pInfo = appCtx.getPackageManager().getPackageInfo(appCtx.getPackageName(), 0);
                long installedCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pInfo.getLongVersionCode()
                    : pInfo.versionCode;

                HttpURLConnection conn = (HttpURLConnection) new URL(MANIFEST_URL + "?t=" + System.currentTimeMillis()).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                int status = conn.getResponseCode();
                if (status >= 200 && status < 300) {
                    StringBuilder sb = new StringBuilder();
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = br.readLine()) != null) sb.append(line);
                    }
                    JSONObject remote = new JSONObject(sb.toString());
                    int remoteCode = remote.optInt("versionCode", 0);
                    String remoteName = remote.optString("versionName", String.valueOf(remoteCode));
                    String notes = remote.optString("notes", "Open Cosmic Apply to update.");
                    SharedPreferences prefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                    int lastNotified = prefs.getInt(KEY_LAST_NOTIFIED_CODE, 0);

                    if (remoteCode > installedCode && remoteCode > lastNotified) {
                        prefs.edit().putInt(KEY_LAST_NOTIFIED_CODE, remoteCode).apply();
                        DownloadNotificationHelper.showAlertNotification(
                            appCtx,
                            4100 + remoteCode,
                            "Cosmic Apply v" + remoteName + " is ready",
                            notes,
                            "Update",
                            "dashboard"
                        );
                    }
                } else {
                    needsReschedule = true;
                }
                conn.disconnect();
            } catch (Exception ignored) {
                needsReschedule = true;
            }
            jobFinished(params, needsReschedule);
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
