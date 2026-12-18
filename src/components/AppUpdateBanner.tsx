import React, { useEffect, useState } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import logoImg from '../assets/logo.png';
import { sendMobileSystemNotification } from '../mobile/nativeNotifications';

interface RemoteAndroidVersion {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  notes?: string;
}

interface AppUpdaterPluginApi {
  getAppVersion: () => Promise<{ versionCode: number; versionName: string; packageName: string }>;
  clearUpdateNotifications?: () => Promise<void>;
  downloadAndInstall: (opts: { apkUrl: string; versionName?: string }) => Promise<{
    started?: boolean;
    needsInstallPermission?: boolean;
    alreadyDownloading?: boolean;
  }>;
  addListener?: (
    eventName: 'downloadProgress',
    cb: (data: {
      progress?: number;
      downloadedBytes?: number;
      totalBytes?: number;
      speedBytesPerSec?: number;
    }) => void
  ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function isAndroidNativeApp(): boolean {
  const win = window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  };
  return Boolean(win.Capacitor?.isNativePlatform?.() && win.Capacitor?.getPlatform?.() === 'android');
}

function getAppUpdaterPlugin(): AppUpdaterPluginApi | null {
  const win = window as unknown as {
    Capacitor?: {
      Plugins?: { AppUpdater?: AppUpdaterPluginApi };
    };
  };
  return isAndroidNativeApp() ? (win.Capacitor?.Plugins?.AppUpdater ?? null) : null;
}

export const AppUpdateBanner: React.FC = () => {
  const [updateInfo, setUpdateInfo] = useState<RemoteAndroidVersion | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [downloadMetrics, setDownloadMetrics] = useState<{
    downloadedBytes: number;
    totalBytes: number;
    speedBytesPerSec: number;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isAndroidNativeApp()) return;
    const plugin = getAppUpdaterPlugin();

    let cancelled = false;
    let listenerHandle: { remove: () => Promise<void> | void } | null = null;

    if (plugin?.addListener) {
      const maybePromise = plugin.addListener('downloadProgress', (ev) => {
        if (!cancelled && typeof ev?.progress === 'number') {
          setProgress(ev.progress);
          if (typeof ev.downloadedBytes === 'number' && typeof ev.totalBytes === 'number') {
            setDownloadMetrics({
              downloadedBytes: ev.downloadedBytes,
              totalBytes: ev.totalBytes,
              speedBytesPerSec: ev.speedBytesPerSec || 0,
            });
          }
        }
      });
      if (typeof (maybePromise as Promise<{ remove: () => Promise<void> }>).then === 'function') {
        void (maybePromise as Promise<{ remove: () => Promise<void> }>).then((h) => {
          if (cancelled) void h.remove();
          else listenerHandle = h;
        });
      } else {
        listenerHandle = maybePromise as { remove: () => void };
      }
    }

    const checkForUpdate = async () => {
      try {
        const [installed, res] = await Promise.all([
          plugin ? plugin.getAppVersion() : Promise.resolve({ versionCode: 1, versionName: '1.0', packageName: 'com.zeroapply.app' }),
          fetch(`/android-version.json?t=${Date.now()}`, { cache: 'no-store' }),
        ]);
        if (!res.ok) return;
        const remote = (await res.json()) as Partial<RemoteAndroidVersion>;
        const installedCode = Number(installed.versionCode || 0);
        if (
          !cancelled &&
          typeof remote.versionCode === 'number' &&
          typeof remote.apkUrl === 'string' &&
          remote.apkUrl.startsWith('https://')
        ) {
          if (remote.versionCode > installedCode) {
            setUpdateInfo({
              versionCode: remote.versionCode,
              versionName: remote.versionName || String(remote.versionCode),
              apkUrl: remote.apkUrl,
              notes: remote.notes,
            });
            const notifiedKey = `zeroapply_notified_apk_v_${remote.versionCode}`;
            try {
              if (!localStorage.getItem(notifiedKey)) {
                const posted = await sendMobileSystemNotification({
                  id: 4100 + remote.versionCode,
                  title: `Cosmic Apply v${remote.versionName || remote.versionCode} is available`,
                  body: remote.notes || 'Open Cosmic Apply to install the latest version.',
                  subText: 'Update',
                  tapTab: 'dashboard',
                });
                if (posted) {
                  localStorage.setItem(notifiedKey, '1');
                }
              }
            } catch {}
          } else {
            // Already up-to-date: hide any stale in-app card and clear old Android update notifications
            setUpdateInfo(null);
            setDownloading(false);
            void plugin?.clearUpdateNotifications?.().catch(() => {});
          }
        }
      } catch {
        // Ignore offline/network errors silently
      }
    };

    void checkForUpdate();

    const onResumeCheck = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate();
      }
    };
    document.addEventListener('visibilitychange', onResumeCheck);
    window.addEventListener('focus', onResumeCheck);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onResumeCheck);
      window.removeEventListener('focus', onResumeCheck);
      if (listenerHandle) void listenerHandle.remove();
    };
  }, []);

  if (!updateInfo || dismissed) return null;

  const handleInstallClick = async () => {
    if (downloading) return;
    const plugin = getAppUpdaterPlugin();
    if (!plugin) {
      window.open(updateInfo.apkUrl, '_system');
      setStatusMessage('Download started in your browser. Open the file once it finishes.');
      return;
    }
    setDownloading(true);
    setProgress(null);
    setDownloadMetrics(null);
    setStatusMessage(null);
    try {
      const res = await plugin.downloadAndInstall({
        apkUrl: updateInfo.apkUrl,
        versionName: updateInfo.versionName,
      });
      if (res?.needsInstallPermission) {
        setStatusMessage("Allow 'Install unknown apps' in Settings, then tap Update again.");
      } else if (res?.started) {
        setStatusMessage('Installer opened. Tap Update to finish.');
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Download failed. Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed bottom-[88px] left-3 right-3 z-[9999] mx-auto max-w-[400px] md:top-4 md:bottom-auto md:left-auto md:right-4 md:mx-0 md:w-[360px] rounded-[22px] border border-slate-200/90 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 p-3.5 text-slate-900 dark:text-slate-100 shadow-[0_18px_42px_rgba(15,23,42,0.22)] dark:shadow-[0_20px_48px_rgba(0,0,0,0.65)] backdrop-blur-xl"
      role="dialog"
      aria-label="App update"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-3 min-w-0">
          <img
            src={logoImg}
            alt="Cosmic Apply"
            className="mt-0.5 h-10 w-10 shrink-0 rounded-[11px] border border-slate-200/80 dark:border-white/15 object-cover shadow-xs"
          />
          <div className="min-w-0">
            <div className="text-[13px] font-bold tracking-tight text-slate-900 dark:text-white">
              Cosmic Apply v{updateInfo.versionName} is ready
            </div>
            <p className="mt-0.5 text-[11.5px] leading-snug text-slate-600 dark:text-slate-300 line-clamp-2">
              {updateInfo.notes || 'Includes the latest improvements and bug fixes.'}
            </p>
            {statusMessage && (
              <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                {statusMessage}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
          aria-label="Dismiss update"
        >
          <X size={15} />
        </button>
      </div>

      {downloading && (
        <div className="mt-3 space-y-1.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-slate-900 dark:bg-white transition-all duration-300"
              style={{ width: `${Math.max(4, progress ?? 6)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10.5px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
            <span>
              {downloadMetrics && downloadMetrics.totalBytes > 0
                ? `${formatByteSize(downloadMetrics.downloadedBytes)} of ${formatByteSize(downloadMetrics.totalBytes)}`
                : 'Downloading...'}
            </span>
            <span>
              {downloadMetrics && downloadMetrics.speedBytesPerSec > 20_000
                ? `${formatByteSize(downloadMetrics.speedBytesPerSec)}/s • ${progress ?? 0}%`
                : `${progress ?? 0}%`}
            </span>
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="rounded-xl px-3.5 py-2 text-[12px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
        >
          Later
        </button>
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          disabled={downloading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-white px-4 py-2 text-[12px] font-bold text-white dark:text-slate-950 shadow-sm hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-60 transition-colors"
        >
          {downloading ? (
            <>
              <LoaderCircle size={13} className="animate-spin" />
              <span>{progress !== null ? `Downloading ${progress}%` : 'Downloading...'}</span>
            </>
          ) : (
            <span>Update</span>
          )}
        </button>
      </div>
    </div>
  );
};
