import { loadStoredSettings } from '../settings/settingsManager';

interface BackgroundKeepAliveNotificationApi {
  showSystemNotification?: (opts: {
    id?: number;
    title: string;
    body: string;
    subText?: string;
    tapTab?: string;
  }) => Promise<{ posted?: boolean }>;
  requestNotificationPermission?: () => Promise<{ granted?: boolean }>;
}

function getKeepAlivePlugin(): BackgroundKeepAliveNotificationApi | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as {
    Capacitor?: { Plugins?: { BackgroundKeepAlive?: BackgroundKeepAliveNotificationApi } };
  }).Capacitor;
  return cap?.Plugins?.BackgroundKeepAlive ?? null;
}

/**
 * Posts a real OS notification to the user's phone status bar, lock screen, and
 * notification drawer via Android's BackgroundKeepAlive native bridge (falling back
 * to standard HTML5 Notification on desktop/web).
 */
export async function sendMobileSystemNotification(opts: {
  id?: number;
  title: string;
  body: string;
  subText?: string;
  tapTab?: 'dashboard' | 'browser' | 'resume' | 'qa' | 'profile';
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const settings = loadStoredSettings();
    if (settings.desktopNotifications === false) return false;
  } catch {
    // Ignore storage read issues; proceed with notification
  }

  const nativePlugin = getKeepAlivePlugin();
  if (nativePlugin?.showSystemNotification) {
    try {
      const res = await nativePlugin.showSystemNotification({
        id: opts.id ?? Math.floor((Date.now() % 1_000_000) + Math.random() * 1000),
        title: opts.title,
        body: opts.body,
        subText: opts.subText || 'Cosmic Apply',
        tapTab: opts.tapTab || '',
      });
      return res?.posted !== false;
    } catch {
      return false;
    }
  }

  if ('Notification' in window) {
    try {
      if (Notification.permission === 'granted') {
        new Notification(opts.title, { body: opts.body, icon: '/logo.png' });
        return true;
      } else if (Notification.permission !== 'denied') {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          new Notification(opts.title, { body: opts.body, icon: '/logo.png' });
          return true;
        }
      }
    } catch {}
  }
  return false;
}

export function requestMobileNotificationPermission(): void {
  const nativePlugin = getKeepAlivePlugin();
  if (nativePlugin?.requestNotificationPermission) {
    void nativePlugin.requestNotificationPermission().catch(() => {});
  }
}
