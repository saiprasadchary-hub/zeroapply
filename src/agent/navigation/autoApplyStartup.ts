import { matchesStartupDestination } from '../../../AgentBrowser/browser-navigation.js';
export { matchesStartupDestination };
import type { WebviewTarget } from '../domScanner/injectedScanner';

interface StartupPageState {
  url: string;
  ready: boolean;
  loginRequired: boolean;
  blocked: boolean;
  linkedInAuthenticated?: boolean;
}

export const AUTO_APPLY_STARTUP_SCRIPT = `(() => {
  const url = location.href;
  const host = location.hostname || '';
  const path = location.pathname || '';
  const cookieStr = typeof document.cookie === 'string' ? document.cookie : '';
  const heading = (document.querySelector('h1')?.textContent || '').trim();
  const isLinkedIn = /(^|\\.)linkedin\\.com$/i.test(host);
  const loginRequired = /\\/(?:login|signin|sign-in|authwall|checkpoint|uas\\/login)(?:[/?#]|$)/i.test(path)
    || (isLinkedIn && Boolean(document.querySelector('form.login__form, form[action*="/uas/login"], .authwall')));
  const linkedInAuthenticated = isLinkedIn && !loginRequired && (
    Boolean(document.querySelector(
      '.global-nav__me, .global-nav__primary-link-me-menu-trigger, [data-test-global-nav-me], ' +
      'nav a[href*="/mynetwork"], nav a[href*="/notifications"], nav button[aria-label^="Messaging" i]'
    ))
    || /(?:^|;\\s*)liap=true(?:;|$)/i.test(cookieStr)
    || /^\\/(?:feed|mynetwork|messaging|notifications)(?:\\/|$)/i.test(path)
  );
  return {
    url,
    ready: document.readyState === 'interactive' || document.readyState === 'complete',
    loginRequired,
    linkedInAuthenticated,
    blocked: /^(sorry,? you have been blocked|access denied|you have been blocked)/i.test(heading)
      || /attention required.*cloudflare/i.test(document.title || '')
  };
})()`;

/** Probe immediately, then wait only while the requested document is unavailable. */
export async function waitForAutoApplyPage(
  getView: () => WebviewTarget | undefined,
  requestedUrl: string,
  isActive: () => boolean,
  onLoginRequired: () => void,
  timeoutMs = 30_000,
  linkedInConnection?: {
    onConnected: () => boolean;
    returnToSearch: () => Promise<void>;
  },
): Promise<WebviewTarget | null> {
  let deadline = Date.now() + timeoutMs;
  let notifiedLogin = false;
  let confirmedConnection = false;
  let pendingProbe: Promise<StartupPageState> | undefined;
  let probeView: WebviewTarget | undefined;
  while (isActive() && Date.now() < deadline) {
    const view = getView();
    if (view) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let state: StartupPageState | undefined;
      try {
        if (!pendingProbe || probeView !== view) {
          probeView = view;
          pendingProbe = view.executeJavaScript<StartupPageState>(AUTO_APPLY_STARTUP_SCRIPT);
        }
        state = await Promise.race([
          pendingProbe,
          new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), Math.min(1000, Math.max(0, deadline - Date.now()))); }),
        ]);
        if (state !== undefined) pendingProbe = undefined;
      } catch {
        pendingProbe = undefined;
        // Navigation can replace the execution context between probes.
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      if (!isActive()) return null;
      if (state?.blocked && matchesStartupDestination(state.url, requestedUrl)) throw new Error('This website denied access. Resolve access in the browser before starting AutoApply.');
      if (state?.loginRequired) {
        if (!notifiedLogin) {
          onLoginRequired();
          notifiedLogin = true;
          if (linkedInConnection) deadline = Date.now() + 10 * 60_000;
        }
      } else if (notifiedLogin && linkedInConnection && !confirmedConnection && state?.ready && state.linkedInAuthenticated) {
        if (!linkedInConnection.onConnected() || !isActive()) return null;
        confirmedConnection = true;
        deadline = Date.now() + timeoutMs;
        if (!matchesStartupDestination(state.url, requestedUrl)) await linkedInConnection.returnToSearch();
        else return view;
      } else if (state?.ready && matchesStartupDestination(state.url, requestedUrl)
        && (!notifiedLogin || !linkedInConnection || confirmedConnection)) {
        return view;
      }
    }
    if (!isActive()) return null;
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now()))));
  }
  if (!isActive()) return null;
  throw new Error(notifiedLogin ? 'Sign in to the website, then start AutoApply again.' : 'The requested page is not ready. Check the browser page, then start AutoApply again.');
}
