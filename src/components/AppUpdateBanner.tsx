import React, { useEffect, useState } from 'react';
import { Download, LoaderCircle, Sparkles, X } from 'lucide-react';
import { sendMobileSystemNotification } from '../mobile/nativeNotifications';

interface RemoteAndroidVersion {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  notes?: string;
}

interface AppUpdaterPluginApi {
  getAppVersion: () => Promise<{ versionCode: number; versionName: string; packageName: string }>;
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
        if (
          !cancelled &&
          typeof remote.versionCode === 'number' &&
          typeof remote.apkUrl === 'string' &&
          remote.apkUrl.startsWith('https://') &&
          remote.versionCode > Number(installed.versionCode || 0)
        ) {
          setUpdateInfo({
            versionCode: remote.versionCode,
            versionName: remote.versionName || String(remote.versionCode),
            apkUrl: remote.apkUrl,
            notes: remote.notes,
          });
          const notifiedKey = `zeroapply_notified_apk_v_${remote.versionCode}`;
          try {
            if (!localStorage.getItem(notifiedKey)) {
              localStorage.setItem(notifiedKey, '1');
              sendMobileSystemNotification({
                id: 4100 + remote.versionCode,
                title: `Cosmic Apply v${remote.versionName || remote.versionCode} Available`,
                body: remote.notes || 'Tap to open Cosmic Apply and update now.',
                subText: 'App Update Ready',
                tapTab: 'dashboard',
              });
            }
          } catch {}
        }
      } catch {
        // Ignore offline/network errors silently
      }
    };

    void checkForUpdate();

    return () => {
      cancelled = true;
      if (listenerHandle) void listenerHandle.remove();
    };
  }, []);

  if (!updateInfo || dismissed) return null;

  const handleInstallClick = async () => {
    if (downloading) return;
    const plugin = getAppUpdaterPlugin();
    if (!plugin) {
      // Fallback for v1.0 APK before AppUpdaterPlugin was compiled in: open direct APK download
      window.open(updateInfo.apkUrl, '_system');
      setStatusMessage('Downloading APK in browser — open it when finished to update.');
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
        setStatusMessage("Allow 'Install unknown apps' in Settings, then tap Update Now.");
      } else if (res?.started) {
        setStatusMessage('Installer opened — tap Update to finish.');
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Download failed. Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed top-3 left-3 right-3 z-[9999] mx-auto max-w-md rounded-2xl border border-cyan-300/60 bg-slate-900/95 p-3.5 text-white shadow-2xl backdrop-blur-md">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-300">
            <Sparkles size={16} />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-wide text-cyan-200">
              Update Available • v{updateInfo.versionName}
            </div>
            {updateInfo.notes && (
              <p className="mt-0.5 text-[11px] leading-snug text-slate-300 line-clamp-2">
                {updateInfo.notes}
              </p>
            )}
            {statusMessage && (
              <p className="mt-1 text-[11px] font-medium text-amber-300">
                {statusMessage}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          aria-label="Dismiss update"
        >
          <X size={15} />
        </button>
      </div>

      {downloading && (
        <div className="mt-2.5 space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-300"
              style={{ width: `${Math.max(4, progress ?? 6)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-300">
            <span>
              {downloadMetrics && downloadMetrics.totalBytes > 0
                ? `${formatByteSize(downloadMetrics.downloadedBytes)} / ${formatByteSize(downloadMetrics.totalBytes)}`
                : 'Downloading in notification tray...'}
            </span>
            <span>
              {downloadMetrics && downloadMetrics.speedBytesPerSec > 20_000
                ? `${formatByteSize(downloadMetrics.speedBytesPerSec)}/s • ${progress ?? 0}%`
                : `${progress ?? 0}%`}
            </span>
          </div>
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/10"
        >
          Later
        </button>
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          disabled={downloading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-sm hover:bg-cyan-400 disabled:opacity-60"
        >
          {downloading ? (
            <>
              <LoaderCircle size={14} className="animate-spin" />
              <span>{progress !== null ? `Downloading ${progress}%` : 'Downloading...'}</span>
            </>
          ) : (
            <>
              <Download size={14} />
              <span>Update Now</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
