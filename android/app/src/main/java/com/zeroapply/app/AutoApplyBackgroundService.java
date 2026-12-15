package com.zeroapply.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

public class AutoApplyBackgroundService extends Service {
    public static final String CHANNEL_ID = "zeroapply_background_channel";
    private static final int NOTIFICATION_ID = 4041;
    public static volatile boolean isServiceRunning = false;
    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        isServiceRunning = true;
        createNotificationChannel();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Cosmic Apply::AutoApplyWakeLock");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(60 * 60 * 1000L);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent != null && intent.hasExtra("title")
            ? intent.getStringExtra("title")
            : "Cosmic Apply is running";
        String body = intent != null && intent.hasExtra("body")
            ? intent.getStringExtra("body")
            : "Working on applications in the background";
        String channelId = intent != null && intent.hasExtra("channelId")
            ? intent.getStringExtra("channelId")
            : CHANNEL_ID;
        int notifId = intent != null
            ? intent.getIntExtra("notificationId", NOTIFICATION_ID)
            : NOTIFICATION_ID;
        int smallIcon = intent != null
            ? intent.getIntExtra("smallIcon", R.drawable.ic_stat_cosmic)
            : R.drawable.ic_stat_cosmic;
        boolean showProgress = intent != null && intent.getBooleanExtra("showProgress", false);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channelId)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(smallIcon)
            .setColor(0xFF0F172A)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(pendingIntent);

        if (showProgress) {
            builder.setProgress(100, 0, true);
        }

        Notification notification = builder.build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(notifId, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(notifId, notification);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        isServiceRunning = false;
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {}
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Cosmic Apply Background Automation",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps AutoApply and Local AI active in the background");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }
}
