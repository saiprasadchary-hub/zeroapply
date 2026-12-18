import { liveTelemetry } from './liveTelemetry';

export interface ManualInterventionAlertOptions {
  kind: 'captcha' | 'otp' | 'login' | 'rare_question';
  title: string;
  body: string;
  jobTitle?: string;
  companyName?: string;
}

/**
 * Posts a real mobile notification (via Capacitor BackgroundKeepAlive on Android)
 * and emits live telemetry so the user immediately sees CAPTCHA or rare question prompts
 * while keeping the already-filled website visible in Browser.
 */
export async function notifyManualInterventionNeeded(options: ManualInterventionAlertOptions): Promise<void> {
  const { kind, title, body } = options;

  liveTelemetry.emit({
    type: 'status',
    title: `${title}: ${body}`,
    status: 'failed',
  });

  try {
    if (typeof window === 'undefined') return;
    const plugin = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            BackgroundKeepAlive?: {
              showSystemNotification?: (opts: {
                title: string;
                body: string;
                subText?: string;
                tapTab?: string;
                id?: number;
              }) => Promise<{ posted?: boolean }>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.BackgroundKeepAlive;

    if (plugin && typeof plugin.showSystemNotification === 'function') {
      const notifId = kind === 'captcha' ? 4201 : kind === 'rare_question' ? 4202 : 4203;
      await plugin.showSystemNotification({
        title,
        body,
        subText: options.companyName ? `${options.companyName} Application` : 'Cosmic Apply Action Needed',
        tapTab: 'browser',
        id: notifId,
      });
    }
  } catch {
    // Non-Android / desktop test environment — ignore native plugin error cleanly
  }
}
