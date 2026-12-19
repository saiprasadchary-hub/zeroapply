import { SITE_ACCESS_CHECK_SCRIPT } from '../src/agent/security/siteAccess';
import { initWebLlmEngine, stopEmbeddedModel, subscribeWebLlmState } from '../src/agent/llm/webLlmEngine';
import { AutomationRecoveryPanel } from '../src/components/AutomationRecoveryPanel';
import { canonicalJobUrl } from '../src/agent/workflow/automationStore';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Lock,
  RotateCw,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Plus,
  X,
  AlertTriangle,
  LoaderCircle,
  Home,
  Search,
  MoreVertical,
  ZoomIn,
  ZoomOut,
  ChevronUp,
  ChevronDown,
  Unlock,
  Bookmark,
  History,
  Monitor,
  Smartphone,
  Copy,
  Trash2,
  Check,
  Share2,
} from 'lucide-react';
import type { PersonaData } from '../src/types';
import { AgentEngine } from '../src/agent/orchestrator/agentEngine';
import { buildSearchUrl, searchAndNavigate } from '../src/agent/search';
import type { StateMachineContext } from '../src/agent/stateMachine/appStateMachine';
import { AutoApplyEngine } from '../src/agent/autoApply/autoApplyEngine';
import { StandardFormsEngine } from '../src/agent/All supported forms';
import { isAgentControlBarEnabled, loadStoredSettings, saveStoredSettings } from '../src/settings/settingsManager';
import { CHATGPT_TEMP_CHAT_URL, registerChatGptExecutor } from '../src/agent/localLlm/chatgptApplyBridge';
import { QuestionMemoryBank } from '../src/agent/memory/questionMemory';
import { launchChromeAgentPage, normalizeBrowserMode, type ChromeAgentPage, type BrowserMode } from '../src/browserSelect';
import { PersonaManager } from '../src/persona/personaManager';
import { ErrorLogger } from '../src/agent/tracker/errorLogger';
import { isRecoverableWorkflowError } from '../src/agent/recovery/workflowRecovery';
import { matchesStartupDestination, waitForAutoApplyPage } from '../src/agent/navigation/autoApplyStartup';
import {
  ensureVisualCursor,
  cursorSyncAll,
  cursorSetTheme,
  cursorSetCombination,
  cursorSetPointer,
  cursorSetAvatar,
  cursorSetDisplayMode,
} from '../src/agent/stealth/agentCursor';
import {
  loadStoredCursorId,
  loadStoredPointerId,
  loadStoredAvatarId,
  loadStoredDisplayMode,
  loadStoredAvatarScale,
  getPointerOption,
  getAvatarOption,
  type CursorPointerId,
  type CursorAvatarId,
  type CursorDisplayMode,
} from '../src/cursors';
import { processTracker } from '../src/agent/tracker/processTracker';
import { isWhatsAppUrl, notifyAndCopyWhatsAppLink } from '../src/agent/workflow/whatsappHandler';
import {
  DEFAULT_HOME_URL,
  MAX_BROWSER_TABS,
  createBrowserTab,
  resolveOmniboxInput,
  restoreBrowserSession,
  safeBrowserUrl,
  saveBrowserSession,
  titleFromUrl,
  type BrowserTab,
  browserNavigationKey,
} from './browserSession';

declare global {
  namespace JSX {
    interface IntrinsicElements {
      webview: any;
    }
  }
}

import { AgentControlBar, type PlatformId } from '../src/agent/ui/AgentControlBar';

interface EmbeddedStartTarget { tabId: string; platform: PlatformId }

interface AgentBrowserProps {
  active?: boolean;
  persona: PersonaData;
  onSaveToast: (message: string) => void;
  onGlobalLog?: (log: any) => void;
  pendingAction?: { action: 'search' | 'fillApply' | 'autoApply'; platform: PlatformId; timestamp: number } | null;
  onNavigateToTab?: (tab: 'dashboard' | 'browser' | 'qa' | 'resume' | 'profile') => void;
  onAutoApplyingChange?: (running: boolean) => void;
  stopSignal?: number;
}

interface NativeBrowserPluginApi {
  setBounds: (opts: { tabId: string; x: number; y: number; width: number; height: number; visible: boolean }) => Promise<void>;
  loadUrl: (opts: { tabId: string; url: string }) => Promise<void>;
  goBack: (opts: { tabId: string }) => Promise<void>;
  goForward: (opts: { tabId: string }) => Promise<void>;
  reload: (opts: { tabId: string }) => Promise<void>;
  stop: (opts: { tabId: string }) => Promise<void>;
  destroyTab?: (opts: { tabId: string }) => Promise<void>;
  getState: (opts: { tabId: string }) => Promise<{ url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean }>;
  executeJavaScript: (opts: { tabId: string; code: string }) => Promise<{ resultJson: string }>;
  setDesktopMode?: (opts: { tabId: string; desktop: boolean }) => Promise<void>;
  setAutomationLock?: (opts: { freezeTouch: boolean; suppressKeyboard: boolean }) => Promise<void>;
  clearCookies?: (opts: { tabId: string; reload?: boolean }) => Promise<void>;
  openExternal?: (opts: { tabId: string; url?: string }) => Promise<void>;
  findInPage?: (opts: { tabId: string; query: string; step?: boolean; forward?: boolean }) => Promise<void>;
  stopFindInPage?: (opts: { tabId: string }) => Promise<void>;
  shareUrl?: (opts: { tabId: string; url?: string; title?: string }) => Promise<void>;
  printPage?: (opts: { tabId: string }) => Promise<void>;
  saveResumeFile?: (opts: { fileName: string; base64Data: string }) => Promise<void>;
  getSessionStatus?: () => Promise<Record<string, boolean>>;
  addListener?: (eventName: string, cb: (data: any) => void) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

function getNativeBrowserPlugin(): NativeBrowserPluginApi | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: { Plugins?: { NativeBrowser?: NativeBrowserPluginApi } } }).Capacitor?.Plugins?.NativeBrowser;
}

const LINKEDIN_SIGNUP_URL = 'https://www.linkedin.com/signup/cold-join';

const LOCK_PC_VIEWPORT_SCRIPT = `(() => {
  try {
    const h = (location.hostname || '').toLowerCase();
    const isExternalAuthOrChallenge =
      h.includes('accounts.google.') ||
      h.includes('accounts.youtube.') ||
      h.includes('myaccount.google.') ||
      h.includes('gds.google.com') ||
      h.includes('apis.google.com') ||
      h.includes('appleid.') ||
      h.includes('login.microsoftonline.') ||
      h.includes('login.live.') ||
      h.includes('challenges.cloudflare.com') ||
      h.includes('recaptcha.net') ||
      h.includes('hcaptcha.com');
    if (isExternalAuthOrChallenge) {
      const vp = document.querySelector('meta[name="viewport"]');
      if (vp && (vp.getAttribute('content') || '').includes('1180')) {
        vp.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=5.0');
      }
      return;
    }
    const c = 'width=1180, minimum-scale=0.25, maximum-scale=3.0';
    const apply = () => {
      if (!document.head) return;
      const vp = document.querySelector('meta[name="viewport"]');
      if (vp) {
        if (vp.getAttribute('content') !== c) vp.setAttribute('content', c);
      } else {
        const m = document.createElement('meta');
        m.name = 'viewport';
        m.content = c;
        document.head.appendChild(m);
      }
    };
    apply();
    if (!window.__zaVpObs && typeof MutationObserver !== 'undefined' && document.head) {
      window.__zaVpObs = new MutationObserver(apply);
      window.__zaVpObs.observe(document.head, { childList: true, subtree: false });
    }
  } catch {}
})()`;

const WEBVIEW_LIGHT_DARK_CSS_POLYFILL = `(() => {
  try {
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('color', 'light-dark(#000, #fff)')) {
      return false;
    }
    const unwrapLightDark = (s, depth = 0) => {
      if (depth > 8 || !s.includes('light-dark(')) return s;
      let out = '', i = 0;
      const needle = 'light-dark(';
      while (i < s.length) {
        const idx = s.indexOf(needle, i);
        if (idx === -1) { out += s.slice(i); break; }
        out += s.slice(i, idx);
        let j = idx + needle.length, d = 1, comma = -1;
        while (j < s.length && d > 0) {
          const ch = s[j];
          if (ch === '(') d++;
          else if (ch === ')') d--;
          else if (ch === ',' && d === 1 && comma === -1) comma = j;
          j++;
        }
        if (d === 0 && comma > 0) {
          const lightArg = s.slice(idx + needle.length, comma).trim();
          out += unwrapLightDark(lightArg, depth + 1);
          i = j;
        } else {
          out += needle;
          i = idx + needle.length;
        }
      }
      return out;
    };
    const rewriteCss = (css) => {
      let out = unwrapLightDark(css);
      if (out.includes('rgb(from ')) {
        out = out.replace(/rgb\\(\\s*from\\s+(var\\([^)]+\\)|#[0-9a-fA-F]{3,8})\\s+r\\s+g\\s+b\\s*\\/\\s*calc\\(alpha\\s*\\*\\s*0\\.?0*\\)\\s*\\)/g, 'transparent');
        out = out.replace(/rgb\\(\\s*from\\s+(var\\([^)]+\\)|#[0-9a-fA-F]{3,8})\\s+r\\s+g\\s+b\\s*\\/\\s*[^)]+\\)/g, '$1');
      }
      return out;
    };
    const patchLink = async (link) => {
      if (!link || link.dataset?.zaCssPatched || !link.href) return;
      link.dataset.zaCssPatched = '1';
      try {
        const cache = (window.__zaCssCache = window.__zaCssCache || new Map());
        let compatCss = cache.get(link.href);
        if (compatCss === undefined) {
          const resp = await fetch(link.href);
          if (!resp.ok) return;
          const raw = await resp.text();
          if (!raw.includes('light-dark(') && !raw.includes('rgb(from ')) {
            cache.set(link.href, '');
            return;
          }
          compatCss = rewriteCss(raw);
          cache.set(link.href, compatCss);
        }
        if (!compatCss) return;
        const styleEl = document.createElement('style');
        styleEl.dataset.zaCssCompat = '1';
        styleEl.textContent = compatCss;
        link.parentNode?.insertBefore(styleEl, link.nextSibling);
      } catch {}
    };
    const patchInlineStyle = (styleNode) => {
      if (!styleNode || styleNode.dataset?.zaCssCompat || styleNode.dataset?.zaCssPatched) return;
      const raw = styleNode.textContent || '';
      if (!raw.includes('light-dark(') && !raw.includes('rgb(from ')) return;
      styleNode.dataset.zaCssPatched = '1';
      try {
        styleNode.textContent = rewriteCss(raw);
      } catch {}
    };
    if (!document.getElementById('za-dialog-surface-safety') && document.head) {
      const safetyStyle = document.createElement('style');
      safetyStyle.id = 'za-dialog-surface-safety';
      safetyStyle.dataset.zaCssCompat = '1';
      safetyStyle.textContent = '@supports not (color: light-dark(#000, #fff)) { :root { color-scheme: light; } dialog[open] { background-color: #ffffff; color: #0f172a; } }';
      document.head.appendChild(safetyStyle);
    }
    document.querySelectorAll('link[rel="stylesheet"]').forEach((el) => { void patchLink(el); });
    document.querySelectorAll('style').forEach((el) => { patchInlineStyle(el); });
    if (!window.__zaCssObs && document.head && typeof MutationObserver !== 'undefined') {
      window.__zaCssObs = new MutationObserver((muts) => {
        for (const m of muts) {
          for (const node of m.addedNodes) {
            if (!node) continue;
            if (node.tagName === 'LINK' && node.rel === 'stylesheet') {
              void patchLink(node);
            } else if (node.tagName === 'STYLE') {
              patchInlineStyle(node);
            }
          }
        }
      });
      window.__zaCssObs.observe(document.head, { childList: true });
    }
    return true;
  } catch {
    return false;
  }
})()`;

const PLATFORMS: Array<{ id: PlatformId; label: string; loginUrl: string }> = [
  { id: 'linkedin', label: 'LinkedIn', loginUrl: 'https://www.linkedin.com/login' },
  { id: 'unstop', label: 'Unstop', loginUrl: 'https://unstop.com/auth/login' },
  { id: 'indeed', label: 'Indeed', loginUrl: 'https://secure.indeed.com/account/login' },
  { id: 'glassdoor', label: 'Glassdoor', loginUrl: 'https://www.glassdoor.com/profile/login_input.htm' },
  { id: 'naukri', label: 'Naukri', loginUrl: 'https://www.naukri.com/nlogin/login' },
  { id: 'testbed', label: 'LinkedIn Demo (Clone)', loginUrl: 'http://localhost:5173/clone-linkedin/index.html' },
  { id: 'auto', label: 'Auto-Detect', loginUrl: 'https://www.google.com' },
];

function isAuthLoginUrl(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('accounts.google.') ||
    lower.includes('appleid.apple.') ||
    lower.includes('login.microsoftonline.') ||
    /\/(login|signin|sign-in|signup|sign-up|uas\/login|auth|checkpoint|challenge|two-factor|2fa|otp|nlogin)/.test(lower)
  );
}

function isJobListingOrSearchUrl(url: string): boolean {
  if (!url || isAuthLoginUrl(url)) return false;
  const lower = url.toLowerCase();
  return /\/jobs|\/internships|\/job\/|\/viewjob|currentjobid=|vjk=|jk=|keywords=/.test(lower);
}

function isPostLoginFeedLanding(url: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (h.includes('linkedin.com')) {
      return p === '/' || p.startsWith('/feed') || p.startsWith('/onboarding') || p.startsWith('/mynetwork');
    }
    if (h.includes('naukri.com')) {
      return p === '/' || p.startsWith('/mnjuser/homepage');
    }
    if (h.includes('glassdoor.')) {
      return p === '/' || p.startsWith('/member/home');
    }
    if (h.includes('indeed.com')) {
      return h === 'www.indeed.com' && (p === '/' || p === '/m/');
    }
    if (h.includes('unstop.com')) {
      return p === '/' || p.startsWith('/dashboard');
    }
  } catch { }
  return false;
}

interface BrowserWebviewProps {
  tab: BrowserTab;
  active: boolean;
  onReady: (tabId: string, view: any | null) => void;
  onNavigate: (tabId: string, url: string) => void;
  onTitle: (tabId: string, title: string) => void;
  onLoading: (tabId: string, loading: boolean) => void;
  onError: (tabId: string, message?: string) => void;
  onFavicon: (tabId: string, favicon?: string) => void;
  onFound: (tabId: string, activeMatch: number, matches: number) => void;
  onIpcMessage: (tabId: string, event: { channel?: string; args?: unknown[] }) => void;
  onNewWindow?: (tabId: string, url: string) => void;
}

// React must serialize Electron's nonstandard boolean attribute as a string.
const WEBVIEW_POPUP_ATTRIBUTES: Record<string, string> = { allowpopups: 'true' };

const BrowserWebview: React.FC<BrowserWebviewProps> = ({
  tab,
  active,
  onReady,
  onNavigate,
  onTitle,
  onLoading,
  onError,
  onFavicon,
  onFound,
  onIpcMessage,
  onNewWindow,
}) => {
  const ref = useRef<any>(null);
  const initialUrl = useRef(tab.loadUrl);
  const requestedUrl = useRef(tab.loadUrl);

  const callbacksRef = useRef({
    onReady,
    onNavigate,
    onTitle,
    onLoading,
    onError,
    onFavicon,
    onFound,
    onIpcMessage,
    onNewWindow,
  });

  useEffect(() => {
    callbacksRef.current = {
      onReady,
      onNavigate,
      onTitle,
      onLoading,
      onError,
      onFavicon,
      onFound,
      onIpcMessage,
      onNewWindow,
    };
  });

  useEffect(() => {
    const view = ref.current;
    if (!view) return;

    const handleNavigate = (event: { url?: string; isMainFrame?: boolean }) => {
      if (event.isMainFrame === false) return;
      const actualUrl = typeof view.getURL === 'function' ? view.getURL() : event.url;
      const targetUrl = actualUrl || event.url;
      if (targetUrl) {
        try {
          const host = new URL(targetUrl).hostname.toLowerCase();
          if (host.includes('cs.ns1p.net') || host.endsWith('.ns1p.net')) return;
        } catch { }
        callbacksRef.current.onNavigate(tab.id, targetUrl);
      }
    };
    const handleTitle = (event: { title?: string }) => {
      if (event.title) callbacksRef.current.onTitle(tab.id, event.title);
    };
    const handleFinished = () => {
      const title = typeof view.getTitle === 'function' ? view.getTitle() : '';
      if (title) callbacksRef.current.onTitle(tab.id, title);
      const currentUrl = typeof view.getURL === 'function' ? view.getURL() : '';
      if (currentUrl) {
        try {
          const host = new URL(currentUrl).hostname.toLowerCase();
          if (!host.includes('cs.ns1p.net') && !host.endsWith('.ns1p.net')) {
            callbacksRef.current.onNavigate(tab.id, currentUrl);
          }
        } catch { }
      }
      void cursorSyncAll(view).catch(() => { });
    };
    const handleStartLoading = (event: { isMainFrame?: boolean; isInPlace?: boolean }): void => {
      if (event.isMainFrame === true && !event.isInPlace) {
        callbacksRef.current.onLoading(tab.id, true);
      }
    };
    const handleStopLoading = () => callbacksRef.current.onLoading(tab.id, false);
    const handleLoadFailure = (event: { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }) => {
      if (event.isMainFrame === false || event.errorCode === -3 || event.errorCode === -21) return;
      const detail = `${event.errorDescription || 'Page failed to load'}${event.errorCode ? ` (${event.errorCode})` : ''}`;
      callbacksRef.current.onError(tab.id, detail);
    };
    const handleRendererGone = (event: { reason?: string; details?: { reason?: string } }) => {
      const reason = event.details?.reason || event.reason;
      callbacksRef.current.onError(tab.id, `The page process stopped${reason ? `: ${reason}` : '.'}`);
    };
    const handleFavicon = (event: { favicons?: string[] }) => {
      const favicon = event.favicons?.find((candidate) => /^https?:|^data:image\//i.test(candidate));
      callbacksRef.current.onFavicon(tab.id, favicon);
    };
    const handleFound = (event: { result?: { activeMatchOrdinal?: number; matches?: number } }) => {
      callbacksRef.current.onFound(tab.id, event.result?.activeMatchOrdinal || 0, event.result?.matches || 0);
    };
    const handleDomReady = () => {
      callbacksRef.current.onLoading(tab.id, false);
      callbacksRef.current.onReady(tab.id, view);
      void cursorSyncAll(view).catch(() => { });
    };
    const handleIpc = (event: { channel?: string; args?: unknown[] }) => callbacksRef.current.onIpcMessage(tab.id, event);
    const handleNewWindow = (event: { url?: string }) => {
      if (event?.url && callbacksRef.current.onNewWindow) {
        callbacksRef.current.onNewWindow(tab.id, event.url);
      }
    };

    view.addEventListener('dom-ready', handleDomReady);
    view.addEventListener('did-navigate', handleNavigate);
    view.addEventListener('did-navigate-in-page', handleNavigate);
    view.addEventListener('page-title-updated', handleTitle);
    view.addEventListener('did-finish-load', handleFinished);
    view.addEventListener('did-start-navigation', handleStartLoading);
    view.addEventListener('did-stop-loading', handleStopLoading);
    view.addEventListener('did-fail-load', handleLoadFailure);
    view.addEventListener('render-process-gone', handleRendererGone);
    view.addEventListener('page-favicon-updated', handleFavicon);
    view.addEventListener('found-in-page', handleFound);
    view.addEventListener('ipc-message', handleIpc);
    view.addEventListener('new-window', handleNewWindow);

    return () => {
      view.removeEventListener('dom-ready', handleDomReady);
      view.removeEventListener('did-navigate', handleNavigate);
      view.removeEventListener('did-navigate-in-page', handleNavigate);
      view.removeEventListener('page-title-updated', handleTitle);
      view.removeEventListener('did-finish-load', handleFinished);
      view.removeEventListener('did-start-navigation', handleStartLoading);
      view.removeEventListener('did-stop-loading', handleStopLoading);
      view.removeEventListener('did-fail-load', handleLoadFailure);
      view.removeEventListener('render-process-gone', handleRendererGone);
      view.removeEventListener('page-favicon-updated', handleFavicon);
      view.removeEventListener('found-in-page', handleFound);
      view.removeEventListener('ipc-message', handleIpc);
      view.removeEventListener('new-window', handleNewWindow);
      callbacksRef.current.onReady(tab.id, null);
    };
  }, [tab.id]);

  useEffect(() => {
    const view = ref.current;
    if (!view || requestedUrl.current === tab.loadUrl) return;
    requestedUrl.current = tab.loadUrl;
    try {
      view.src = tab.loadUrl;
    } catch { }
  }, [tab.loadUrl]);

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        position: 'absolute',
        top: 0,
        left: 0,
        visibility: active ? 'visible' : 'hidden',
        pointerEvents: active ? 'auto' : 'none',
        zIndex: active ? 1 : 0,
      }}
    >
      <webview
        ref={ref}
        src={initialUrl.current}
        partition="persist:zeroapply_auth"
        {...WEBVIEW_POPUP_ATTRIBUTES}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
        }}
      />
    </div>
  );
};

function isInternalJobUrl(targetUrl: string, sourceUrl?: string): boolean {
  if (!targetUrl) return false;
  try {
    const targetObj = new URL(targetUrl);
    const targetHost = targetObj.hostname.toLowerCase();

    // Check if target is LinkedIn job search / card / listing / collections
    if (targetHost === 'linkedin.com' || targetHost.endsWith('.linkedin.com')) {
      if (
        targetObj.pathname.includes('/jobs/search') ||
        targetObj.pathname.includes('/jobs/view') ||
        targetObj.pathname.includes('/jobs/') ||
        targetObj.searchParams.has('currentJobId') ||
        targetObj.pathname.includes('/jobs/collections') ||
        targetObj.pathname.includes('/jobs/tracker')
      ) {
        return true;
      }
    }

    if (sourceUrl) {
      const sourceObj = new URL(sourceUrl);
      const sourceHost = sourceObj.hostname.toLowerCase();
      const isSameHost = targetHost === sourceHost || targetHost.endsWith('.' + sourceHost) || sourceHost.endsWith('.' + targetHost);
      if (isSameHost) {
        const portalHosts = ['linkedin.com', 'indeed.com', 'glassdoor.com', 'naukri.com', 'unstop.com'];
        if (portalHosts.some((h) => targetHost === h || targetHost.endsWith('.' + h))) {
          if (
            targetObj.pathname.includes('/jobs/') ||
            targetObj.pathname.includes('/search') ||
            targetObj.pathname.includes('/job/') ||
            targetObj.pathname.includes('/viewjob') ||
            targetObj.searchParams.has('currentJobId') ||
            targetObj.searchParams.has('jk') ||
            targetObj.searchParams.has('vjk')
          ) {
            return true;
          }
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

const AndroidNativeWebView: React.FC<{
  tab: BrowserTab;
  active: boolean;
  browserTabVisible: boolean;
  onReady: (tabId: string, view: any | null) => void;
  onNavigate: (tabId: string, url: string) => void;
  onTitle: (tabId: string, title: string) => void;
  onLoading: (tabId: string, loading: boolean) => void;
  onProgress?: (tabId: string, progress: number) => void;
  onNavFlags?: (tabId: string, flags: { canGoBack: boolean; canGoForward: boolean }) => void;
  onError: (tabId: string, message?: string) => void;
  onFound?: (tabId: string, active: number, total: number) => void;
  onNewWindow?: (tabId: string, url: string) => void;
}> = ({ tab, active, browserTabVisible, onReady, onNavigate, onTitle, onLoading, onProgress, onNavFlags, onError, onFound, onNewWindow }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({
    url: tab.loadUrl,
    canGoBack: false,
    canGoForward: false,
    loading: false,
  });
  const requestedUrlRef = useRef(tab.loadUrl);
  const callbacksRef = useRef({ onReady, onNavigate, onTitle, onLoading, onProgress, onNavFlags, onError, onFound, onNewWindow });
  callbacksRef.current = { onReady, onNavigate, onTitle, onLoading, onProgress, onNavFlags, onError, onFound, onNewWindow };

  useEffect(() => {
    const plugin = getNativeBrowserPlugin();
    if (!plugin) return;

    const adapter = {
      loadURL: (url: string) => {
        stateRef.current.url = url;
        requestedUrlRef.current = url;
        return plugin.loadUrl({ tabId: tab.id, url });
      },
      getURL: () => stateRef.current.url,
      getAttribute: (attr: string) => (attr === 'src' ? stateRef.current.url : undefined),
      goBack: () => plugin.goBack({ tabId: tab.id }),
      goForward: () => plugin.goForward({ tabId: tab.id }),
      reload: () => plugin.reload({ tabId: tab.id }),
      reloadIgnoringCache: () => plugin.reload({ tabId: tab.id }),
      setZoomFactor: (factor: number) => {
        const clamped = Math.min(2, Math.max(0.5, Number(factor) || 1));
        void plugin.executeJavaScript({
          tabId: tab.id,
          code: `document.documentElement.style.zoom = ${JSON.stringify(String(clamped))};`,
        }).catch(() => { });
      },
      stop: () => plugin.stop({ tabId: tab.id }),
      canGoBack: () => stateRef.current.canGoBack,
      canGoForward: () => stateRef.current.canGoForward,
      isLoading: () => stateRef.current.loading,
      findInPage: (query: string, opts?: { findNext?: boolean; forward?: boolean }) =>
        plugin.findInPage?.({ tabId: tab.id, query, step: Boolean(opts?.findNext), forward: opts?.forward ?? true }),
      stopFindInPage: () => plugin.stopFindInPage?.({ tabId: tab.id }),
      print: () => plugin.printPage?.({ tabId: tab.id }),
      executeJavaScript: async (code: string) => {
        const res = await plugin.executeJavaScript({ tabId: tab.id, code });
        if (!res?.resultJson || res.resultJson === 'null' || res.resultJson === 'undefined') return null;
        try {
          return JSON.parse(res.resultJson);
        } catch {
          return res.resultJson;
        }
      },
      addEventListener: () => { },
      removeEventListener: () => { },
    };

    callbacksRef.current.onReady(tab.id, adapter);
    void plugin.loadUrl({ tabId: tab.id, url: requestedUrlRef.current });

    const handles: Array<Promise<{ remove: () => Promise<void> }> | { remove: () => void }> = [];
    if (plugin.addListener) {
      handles.push(
        plugin.addListener('state', (ev: any) => {
          if (!ev || (ev.tabId && ev.tabId !== tab.id)) return;
          if (typeof ev.url === 'string' && ev.url) {
            stateRef.current.url = ev.url;
            callbacksRef.current.onNavigate(tab.id, ev.url);
          }
          if (typeof ev.title === 'string' && ev.title) callbacksRef.current.onTitle(tab.id, ev.title);
          if (typeof ev.loading === 'boolean') {
            stateRef.current.loading = ev.loading;
            callbacksRef.current.onLoading(tab.id, ev.loading);
          }
          if (typeof ev.progress === 'number') {
            callbacksRef.current.onProgress?.(tab.id, ev.progress);
          }
          const nextCanBack = Boolean(ev.canGoBack);
          const nextCanFwd = Boolean(ev.canGoForward);
          if (stateRef.current.canGoBack !== nextCanBack || stateRef.current.canGoForward !== nextCanFwd) {
            stateRef.current.canGoBack = nextCanBack;
            stateRef.current.canGoForward = nextCanFwd;
            callbacksRef.current.onNavFlags?.(tab.id, { canGoBack: nextCanBack, canGoForward: nextCanFwd });
          }
          if (ev.error) callbacksRef.current.onError(tab.id, String(ev.error));
        })
      );
      handles.push(
        plugin.addListener('newWindow', (ev: any) => {
          if (!ev || (ev.tabId && ev.tabId !== tab.id)) return;
          if (typeof ev.url === 'string' && ev.url) {
            callbacksRef.current.onNewWindow?.(tab.id, ev.url);
          }
        })
      );
      handles.push(
        plugin.addListener('findResult', (ev: any) => {
          if (!ev || (ev.tabId && ev.tabId !== tab.id)) return;
          callbacksRef.current.onFound?.(tab.id, Number(ev.activeMatch || 0), Number(ev.matches || 0));
        })
      );
    }

    return () => {
      callbacksRef.current.onReady(tab.id, null);
      void plugin.destroyTab?.({ tabId: tab.id }).catch(() => { });
      for (const h of handles) {
        if (typeof (h as any).then === 'function') {
          void (h as Promise<{ remove: () => Promise<void> }>).then((resolved) => resolved.remove()).catch(() => { });
        } else if (typeof (h as any).remove === 'function') {
          (h as { remove: () => void }).remove();
        }
      }
    };
  }, [tab.id]);

  useEffect(() => {
    const plugin = getNativeBrowserPlugin();
    if (!plugin || requestedUrlRef.current === tab.loadUrl) return;
    requestedUrlRef.current = tab.loadUrl;
    void plugin.loadUrl({ tabId: tab.id, url: tab.loadUrl });
  }, [tab.id, tab.loadUrl]);

  useEffect(() => {
    const plugin = getNativeBrowserPlugin();
    const el = containerRef.current;
    if (!plugin || !el) return;

    let lastBoundsKey = '';
    const syncBounds = () => {
      const visible = active && browserTabVisible;
      if (!visible) {
        if (lastBoundsKey === 'hidden') return;
        lastBoundsKey = 'hidden';
        void plugin.setBounds({ tabId: tab.id, x: 0, y: 0, width: 0, height: 0, visible: false });
        return;
      }
      const rect = el.getBoundingClientRect();
      const nx = Math.round(rect.left);
      const ny = Math.round(rect.top);
      const nw = Math.round(rect.width);
      const nh = Math.round(rect.height);
      const vis = nw > 4 && nh > 4;
      const nextKey = vis ? `${nx},${ny},${nw},${nh}` : 'hidden';
      if (lastBoundsKey === nextKey) return;
      lastBoundsKey = nextKey;
      void plugin.setBounds({
        tabId: tab.id,
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        visible: vis,
      });
    };

    syncBounds();
    const animTimer = window.setTimeout(syncBounds, 290);
    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    window.addEventListener('resize', syncBounds);
    return () => {
      window.clearTimeout(animTimer);
      ro.disconnect();
      window.removeEventListener('resize', syncBounds);
      void plugin.setBounds({ tabId: tab.id, x: 0, y: 0, width: 0, height: 0, visible: false });
    };
  }, [tab.id, active, browserTabVisible]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        position: 'absolute',
        inset: 0,
        visibility: active ? 'visible' : 'hidden',
        pointerEvents: active ? 'auto' : 'none',
        zIndex: active ? 1 : 0,
      }}
    />
  );
};

export const AgentBrowser: React.FC<AgentBrowserProps> = ({
  active: browserTabVisible = true,
  persona,
  onSaveToast,
  onGlobalLog,
  pendingAction,
  onNavigateToTab,
  onAutoApplyingChange,
  stopSignal = 0,
}) => {
  const initialSession = useMemo(() => restoreBrowserSession(PLATFORMS[0].loginUrl, 'linkedin'), []);
  const initialActiveTab = initialSession.tabs.find((tab) => tab.id === initialSession.activeTabId) || initialSession.tabs[0];
  const [tabs, setTabs] = useState<BrowserTab[]>(initialSession.tabs);
  const [activeTabId, setActiveTabId] = useState(initialActiveTab.id);
  const [address, setAddress] = useState(initialActiveTab.url);
  const [isElectron] = useState(() => window.zeroApply?.isDesktop === true);
  const [isAndroidNativeBrowser] = useState(() => Boolean(getNativeBrowserPlugin()));
  useEffect(() => {
    if (!isAndroidNativeBrowser) return;
    const plugin = getNativeBrowserPlugin();
    if (!plugin?.saveResumeFile) return;
    void import('../src/agent/autofill/resumeInjector')
      .then(({ getSavedResumeFileFromStorage }) => {
        const stored = getSavedResumeFileFromStorage();
        const b64 = stored?.base64 || stored?.base64Data || '';
        if (stored?.name && b64 && !b64.startsWith('data:application/pdf;base64,JVBERi0xLjQKJcTl')) {
          void plugin.saveResumeFile?.({ fileName: stored.name, base64Data: b64 }).catch(() => { });
        }
      })
      .catch(() => { });
  }, [isAndroidNativeBrowser]);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResult, setFindResult] = useState({ active: 0, total: 0 });
  const [browserMenuOpen, setBrowserMenuOpen] = useState(false);
  const [desktopMode, setDesktopMode] = useState(true);
  const desktopModeRef = useRef(desktopMode);
  desktopModeRef.current = desktopMode;
  const [freezeBrowserOnAutoApply, setFreezeBrowserOnAutoApply] = useState<boolean>(
    () => loadStoredSettings().freezeBrowserOnAutoApply !== false
  );
  const [tabProgressMap, setTabProgressMap] = useState<Record<string, number>>({});
  const [tabNavFlags, setTabNavFlags] = useState<Record<string, { canGoBack: boolean; canGoForward: boolean }>>({});
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [bookmarks, setBookmarks] = useState<Array<{ url: string; title: string; savedAt: number }>>(() => {
    try {
      const raw = localStorage.getItem('zeroapply_browser_bookmarks_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [browserHistory, setBrowserHistory] = useState<Array<{ url: string; title: string; visitedAt: number }>>(() => {
    try {
      const raw = localStorage.getItem('zeroapply_browser_history_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const webviewRefs = useRef<Map<string, any>>(new Map());
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const closedTabsRef = useRef<BrowserTab[]>([]);
  const browserCommandsRef = useRef<Record<string, () => void>>({});
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const automationTabIdRef = useRef<string | null>(null);
  const pendingAutomationPopupTabIdRef = useRef<string | null>(null);
  const isAutoApplyingRef = useRef(false);
  const manualStepInFlightRef = useRef(false);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const lastHandledActionTimeRef = useRef<number>(0);
  const lastStartupRequestRef = useRef<typeof pendingAction>(null);
  useEffect(() => () => {
    isAutoApplyingRef.current = false;
    lastHandledActionTimeRef.current = -1;
  }, []);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) || tabs[0];
  const selectedPlatform = activeTab?.platform || 'linkedin';
  const activeUrl = activeTab?.url || PLATFORMS[0].loginUrl;

  const agentEngineRef = useRef<AgentEngine>(new AgentEngine());
  const autoApplyEngineRef = useRef<AutoApplyEngine>(new AutoApplyEngine());
  const standardFormsEngineRef = useRef<StandardFormsEngine>(new StandardFormsEngine());
  const [isAutoApplying, setIsAutoApplying] = useState(false);
  const [automationStatus, setAutomationStatus] = useState('');
  const [sessionStatus, setSessionStatus] = useState<Record<string, boolean>>({});
  const [savedReturnJobUrl, setSavedReturnJobUrl] = useState<string | null>(null);
  const returnUrlBeforeLoginRef = useRef<string | null>(null);
  const wasInAuthRef = useRef(false);

  const refreshSessionStatus = useCallback(() => {
    const plugin = getNativeBrowserPlugin();
    if (!plugin?.getSessionStatus) return;
    void plugin.getSessionStatus()
      .then((res) => {
        if (res && typeof res === 'object') setSessionStatus(res);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (isAndroidNativeBrowser && browserTabVisible) {
      refreshSessionStatus();
    }
  }, [isAndroidNativeBrowser, browserTabVisible, refreshSessionStatus]);
  useEffect(() => {
    void window.zeroApply?.setAutoApplyActive?.(isAutoApplying).catch(() => { });
    const bgPlugin = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            BackgroundKeepAlive?: {
              startBackgroundService?: (opts: { title?: string; body?: string }) => Promise<void>;
              stopBackgroundService?: () => Promise<void>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.BackgroundKeepAlive;
    if (isAutoApplying) {
      void bgPlugin?.startBackgroundService?.({
        title: 'Cosmic Apply AutoApply Active',
        body: 'Applying to jobs in the background',
      }).catch(() => { });
    } else {
      void bgPlugin?.stopBackgroundService?.().catch(() => { });
    }
    return () => {
      void window.zeroApply?.setAutoApplyActive?.(false).catch(() => { });
      void bgPlugin?.stopBackgroundService?.().catch(() => { });
    };
  }, [isAutoApplying]);
  const [controlBarVisible, setControlBarVisible] = useState(() => isAgentControlBarEnabled());
  const [browserMode, setBrowserMode] = useState<BrowserMode>(() => normalizeBrowserMode(persona?.browserMode));

  const [activeCursorPointerId, setActiveCursorPointerId] = useState<CursorPointerId>(() => loadStoredPointerId());
  const [activeCursorAvatarId, setActiveCursorAvatarId] = useState<CursorAvatarId>(() => loadStoredAvatarId());
  const [activeCursorDisplayMode, setActiveCursorDisplayMode] = useState<CursorDisplayMode>(() => loadStoredDisplayMode());
  const [activeCursorAvatarScale, setActiveCursorAvatarScale] = useState<number>(() => loadStoredAvatarScale());

  const activePointerOpt = useMemo(() => getPointerOption(activeCursorPointerId), [activeCursorPointerId]);
  const activeAvatarOpt = useMemo(() => getAvatarOption(activeCursorAvatarId), [activeCursorAvatarId]);

  const handleSelectBrowserMode = useCallback((mode: BrowserMode) => {
    setBrowserMode(mode);
    try {
      PersonaManager.updateActiveProfileData({ browserMode: mode });
    } catch { }
    onSaveToast(
      mode === 'agent'
        ? '🚀 Switched to Real Chrome Agent: Applications run in your persistent Chrome browser with real saved logins.'
        : '🖥️ Switched to In-App Embedded Browser: Applications run inside this Cosmic Apply window.'
    );
  }, [onSaveToast]);

  const [isOpeningChromeLogin, setIsOpeningChromeLogin] = useState(false);
  const openChromeLogin = useCallback(async (): Promise<void> => {
    if (isOpeningChromeLogin || isAutoApplyingRef.current) return;
    setIsOpeningChromeLogin(true);
    try {
      const destination = new URL(activeUrl);
      if (!/^https?:$/.test(destination.protocol) || destination.username || destination.password) {
        throw new Error('Enter a valid website address before opening Chrome.');
      }
      const loginUrl = destination.href;
      agentPageRef.current = await launchChromeAgentPage(loginUrl);
      handleSelectBrowserMode('agent');
      onSaveToast('Continue in Chrome, then return to Cosmic Apply. This Chrome profile keeps its own saved logins; no application has been started.');
    } catch (error: unknown) {
      onSaveToast(error instanceof Error ? error.message : 'Could not open Chrome for sign-in.');
    } finally {
      setIsOpeningChromeLogin(false);
    }
  }, [activeUrl, isOpeningChromeLogin, handleSelectBrowserMode, onSaveToast]);

  useEffect(() => {
    if (persona?.browserMode) {
      setBrowserMode(normalizeBrowserMode(persona.browserMode));
    }
  }, [persona?.browserMode]);

  useEffect(() => {
    const syncCursorToWebviews = (
      themeIdOverride?: string,
      pointerIdOverride?: CursorPointerId,
      avatarIdOverride?: CursorAvatarId,
      modeOverride?: CursorDisplayMode,
      scaleOverride?: number
    ) => {
      const targetTheme = themeIdOverride || loadStoredCursorId();
      const targetPointer = pointerIdOverride || loadStoredPointerId();
      const targetAvatar = avatarIdOverride || loadStoredAvatarId();
      const targetMode = modeOverride || loadStoredDisplayMode();
      const targetScale = typeof scaleOverride === 'number' ? scaleOverride : loadStoredAvatarScale();

      queueMicrotask(() => {
        setActiveCursorPointerId(targetPointer);
        setActiveCursorAvatarId(targetAvatar);
        setActiveCursorDisplayMode(targetMode);
        setActiveCursorAvatarScale(targetScale);
      });

      const syncConfig = {
        themeId: targetTheme,
        pointerId: targetPointer,
        avatarId: targetAvatar,
        mode: targetMode,
        scale: targetScale,
      };

      for (const view of webviewRefs.current.values()) {
        if (view && typeof view.executeJavaScript === 'function') {
          void cursorSyncAll(view, syncConfig).catch(() => { });
        }
      }

      if (agentPageRef.current && typeof agentPageRef.current.executeJavaScript === 'function') {
        void cursorSyncAll(agentPageRef.current, syncConfig).catch(() => { });
      }
    };

    const handleCursorChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ id?: string }>;
      syncCursorToWebviews(customEvent.detail?.id);
    };

    const handlePointerChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ id?: CursorPointerId }>;
      if (customEvent.detail?.id) {
        syncCursorToWebviews(undefined, customEvent.detail.id);
      }
    };

    const handleAvatarChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ id?: CursorAvatarId }>;
      if (customEvent.detail?.id) {
        syncCursorToWebviews(undefined, undefined, customEvent.detail.id);
      }
    };

    const handleScaleChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ scale?: number }>;
      if (typeof customEvent.detail?.scale === 'number') {
        syncCursorToWebviews(undefined, undefined, undefined, undefined, customEvent.detail.scale);
      }
    };

    const handleCombinationChange = (e: Event) => {
      const customEvent = e as CustomEvent<{
        pointerId?: CursorPointerId;
        avatarId?: CursorAvatarId;
        mode?: CursorDisplayMode;
        baseThemeId?: string;
        avatarScale?: number;
      }>;
      if (customEvent.detail) {
        syncCursorToWebviews(
          customEvent.detail.baseThemeId,
          customEvent.detail.pointerId,
          customEvent.detail.avatarId,
          customEvent.detail.mode,
          customEvent.detail.avatarScale
        );
      }
    };

    const handleDisplayModeChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ mode?: CursorDisplayMode }>;
      if (customEvent.detail?.mode) {
        syncCursorToWebviews(undefined, undefined, undefined, customEvent.detail.mode);
      }
    };

    const handleSettingsUpdate = (e: Event) => {
      queueMicrotask(() => {
        setControlBarVisible(isAgentControlBarEnabled());
        const customEvent = e as CustomEvent<{ cursorTheme?: string }>;
        syncCursorToWebviews(customEvent.detail?.cursorTheme);
      });
    };

    const handleSync = () => {
      syncCursorToWebviews();
      queueMicrotask(() => {
        setControlBarVisible(isAgentControlBarEnabled());
      });
    };

    window.addEventListener('zeroapply_cursor_changed', handleCursorChange);
    window.addEventListener('zeroapply_cursor_pointer_changed', handlePointerChange);
    window.addEventListener('zeroapply_cursor_avatar_changed', handleAvatarChange);
    window.addEventListener('zeroapply_cursor_avatar_scale_changed', handleScaleChange);
    window.addEventListener('zeroapply_cursor_combination_changed', handleCombinationChange);
    window.addEventListener('zeroapply_cursor_display_mode_changed', handleDisplayModeChange);
    window.addEventListener('zeroapply_settings_updated', handleSettingsUpdate);
    window.addEventListener('storage', handleSync);
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleSync);

    // Initial sync
    syncCursorToWebviews();

    return () => {
      window.removeEventListener('zeroapply_cursor_changed', handleCursorChange);
      window.removeEventListener('zeroapply_cursor_pointer_changed', handlePointerChange);
      window.removeEventListener('zeroapply_cursor_avatar_changed', handleAvatarChange);
      window.removeEventListener('zeroapply_cursor_avatar_scale_changed', handleScaleChange);
      window.removeEventListener('zeroapply_cursor_combination_changed', handleCombinationChange);
      window.removeEventListener('zeroapply_cursor_display_mode_changed', handleDisplayModeChange);
      window.removeEventListener('zeroapply_settings_updated', handleSettingsUpdate);
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
    };
  }, []);

  const [agentContext, setAgentContext] = useState<StateMachineContext>(() =>
    agentEngineRef.current.getStateMachine().getContext()
  );

  const actionsRef = useRef<{ handleSearchAndApply: () => Promise<void>; handleAutoFillAndApply: (forceStart?: boolean, target?: EmbeddedStartTarget) => Promise<void> }>({
    handleSearchAndApply: async () => { },
    handleAutoFillAndApply: async () => { },
  });
  // The agent uses the dedicated persistent Chrome profile.
  const agentPageRef = useRef<ChromeAgentPage | null>(null);

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
    const view = (browserMode === 'agent' && agentPageRef.current) ? agentPageRef.current : webviewRefs.current.get(activeTabId);
    if (view && typeof view.executeJavaScript === 'function') {
      void cursorSyncAll(view).catch(() => { });
    }
  }, [activeTabId, browserMode]);

  useEffect(() => {
    const timer = setTimeout(() => saveBrowserSession(tabs, activeTabId), 300);
    return () => clearTimeout(timer);
  }, [activeTabId, tabs]);

  const updateTab = useCallback((tabId: string, updates: Partial<BrowserTab>) => {
    setTabs((current) => {
      const nextTabs = current.map((tab) => tab.id === tabId ? { ...tab, ...updates } : tab);
      tabsRef.current = nextTabs;
      return nextTabs;
    });
  }, []);

  const registerWebview = useCallback((tabId: string, view: any | null) => {
    if (view) {
      webviewRefs.current.set(tabId, view);
      const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
      if (tab && typeof view.setZoomFactor === 'function') view.setZoomFactor(tab.zoomFactor);
      void cursorSyncAll(view).catch(() => { });
    }
    else webviewRefs.current.delete(tabId);
  }, []);

  const lastOpenedUrlRef = useRef<{ url: string; time: number }>({ url: '', time: 0 });

  const openBrowserTab = useCallback((candidate: string, platform: PlatformId) => {
    const normalized = safeBrowserUrl(candidate);
    if (!normalized) {
      onSaveToast('Blocked an invalid or unsafe new-tab address.');
      return;
    }
    const now = Date.now();
    const normalizeForDup = browserNavigationKey;
    const normTarget = normalizeForDup(normalized);
    const existing = tabsRef.current.find((t) => {
      if (normalizeForDup(t.url) === normTarget) return true;
      const v = webviewRefs.current.get(t.id);
      try {
        const curUrl = v?.getURL?.();
        if (curUrl && normalizeForDup(curUrl) === normTarget) return true;
      } catch { }
      return false;
    });

    if (existing) {
      activeTabIdRef.current = existing.id;
      setActiveTabId(existing.id);
      setAddress(existing.url);
      return existing.id;
    }

    if (lastOpenedUrlRef.current.url === normalized && now - lastOpenedUrlRef.current.time < 3000) return;

    lastOpenedUrlRef.current = { url: normalized, time: now };

    if (tabsRef.current.length >= MAX_BROWSER_TABS) {
      onSaveToast(`Close a browser tab before opening another (maximum ${MAX_BROWSER_TABS}).`);
      return;
    }

    const lower = normalized.toLowerCase();
    let initialPlatform: PlatformId = platform;
    if (lower.includes('linkedin.com')) initialPlatform = 'linkedin';
    else if (lower.includes('unstop.com')) initialPlatform = 'unstop';
    else if (lower.includes('indeed.com')) initialPlatform = 'indeed';
    else if (lower.includes('glassdoor.com')) initialPlatform = 'glassdoor';
    else if (lower.includes('naukri.com')) initialPlatform = 'naukri';
    else if (lower.includes('clone-linkedin') || lower.includes('5173/clone')) initialPlatform = 'testbed';
    else if (!lower.includes('linkedin.com')) initialPlatform = 'auto';

    const nextTab = createBrowserTab(normalized, initialPlatform);
    tabsRef.current = [...tabsRef.current, nextTab];
    setTabs(tabsRef.current);
    activeTabIdRef.current = nextTab.id;
    setActiveTabId(nextTab.id);
    setAddress(nextTab.url);
    onSaveToast(`Opened ${nextTab.title} in a new tab.`);
    return nextTab.id;
  }, [onSaveToast]);

  const openAutomationTab = useCallback(async (candidate: string | undefined, platform: PlatformId): Promise<any | null> => {
    if (!candidate) {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        // 1. Check pendingAutomationPopupTabIdRef or automationTabIdRef
        const pendingTabId = pendingAutomationPopupTabIdRef.current || automationTabIdRef.current;
        if (pendingTabId) {
          const pendingView = webviewRefs.current.get(pendingTabId);
          if (pendingView) {
            const currentUrl = typeof pendingView.getURL === 'function' ? String(pendingView.getURL() || '') : '';
            if (currentUrl && currentUrl !== 'about:blank') {
              pendingAutomationPopupTabIdRef.current = null;
              return pendingView;
            }
          }
        }
        // 2. Check if activeTab is not the main tab (first tab)
        const firstTabId = tabsRef.current[0]?.id;
        const currentActiveId = activeTabIdRef.current;
        if (currentActiveId && currentActiveId !== firstTabId) {
          const activeView = webviewRefs.current.get(currentActiveId);
          if (activeView) {
            const currentUrl = typeof activeView.getURL === 'function' ? String(activeView.getURL() || '') : '';
            if (currentUrl && currentUrl !== 'about:blank') {
              automationTabIdRef.current = currentActiveId;
              return activeView;
            }
          }
        }
        // 3. Check if any second tab exists in tabsRef
        if (tabsRef.current.length > 1) {
          const secondTab = tabsRef.current[tabsRef.current.length - 1];
          if (secondTab && secondTab.id !== firstTabId) {
            const secondView = webviewRefs.current.get(secondTab.id);
            if (secondView) {
              const currentUrl = typeof secondView.getURL === 'function' ? String(secondView.getURL() || '') : '';
              if (currentUrl && currentUrl !== 'about:blank') {
                automationTabIdRef.current = secondTab.id;
                return secondView;
              }
            }
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      return null;
    }

    const normalized = safeBrowserUrl(candidate);
    if (!normalized) return null;

    // Never open an automation tab for internal job searches or listings on the same platform
    if (isInternalJobUrl(normalized, activeUrl)) {
      return null;
    }

    // Popup notifications and the workflow can request the same destination concurrently.
    // Attach to the existing form without changing loadUrl or losing entered answers.
    const matchingTab = tabsRef.current.find((tab) => {
      const view = webviewRefs.current.get(tab.id);
      let currentUrl = tab.url;
      try { currentUrl = view?.getURL?.() || currentUrl; } catch { }
      return browserNavigationKey(currentUrl) === browserNavigationKey(normalized)
        || browserNavigationKey(tab.loadUrl) === browserNavigationKey(normalized);
    });
    if (matchingTab) {
      automationTabIdRef.current = matchingTab.id;
      pendingAutomationPopupTabIdRef.current = null;
      activeTabIdRef.current = matchingTab.id;
      setActiveTabId(matchingTab.id);
      setAddress(matchingTab.url);
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const view = webviewRefs.current.get(matchingTab.id);
        if (view) return view;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return null;
    }

    const reusableTab = tabsRef.current.find((tab) => tab.id === automationTabIdRef.current);
    const previousUrl = reusableTab?.url || '';
    let tabId = reusableTab?.id;
    if (tabId) {
      updateTab(tabId, {
        url: normalized,
        loadUrl: normalized,
        title: titleFromUrl(normalized),
        platform,
        loading: true,
        error: undefined,
      });
      activeTabIdRef.current = tabId;
      setActiveTabId(tabId);
      setAddress(normalized);
    } else {
      tabId = openBrowserTab(normalized, platform);
      if (!tabId) return null;
      automationTabIdRef.current = tabId;
    }

    const deadline = Date.now() + 8000;
    let mountedView: any | null = null;
    while (Date.now() < deadline) {
      const view = webviewRefs.current.get(tabId);
      if (view) {
        mountedView = view;
        const currentUrl = typeof view.getURL === 'function' ? String(view.getURL() || '') : '';
        if (currentUrl && (!previousUrl || currentUrl === normalized || currentUrl !== previousUrl)) return view;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return mountedView;
  }, [openBrowserTab, updateTab, activeUrl]);

  const closeTab = useCallback((tabId: string) => {
    const currentTabs = tabsRef.current;
    const closingIndex = currentTabs.findIndex((tab) => tab.id === tabId);
    if (closingIndex < 0) return;

    closedTabsRef.current = [currentTabs[closingIndex], ...closedTabsRef.current].slice(0, 10);

    if (currentTabs.length === 1) {
      updateTab(tabId, {
        platform: 'auto',
        url: DEFAULT_HOME_URL,
        loadUrl: DEFAULT_HOME_URL,
        title: 'New tab',
        loading: true,
        error: undefined,
        favicon: undefined,
        zoomFactor: 1,
      });
      setAddress(DEFAULT_HOME_URL);
      return;
    }

    const remainingTabs = currentTabs.filter((tab) => tab.id !== tabId);
    if (automationTabIdRef.current === tabId) automationTabIdRef.current = null;
    tabsRef.current = remainingTabs;
    setTabs(remainingTabs);
    if (activeTabIdRef.current === tabId) {
      const nextTab = remainingTabs[Math.min(closingIndex, remainingTabs.length - 1)];
      activeTabIdRef.current = nextTab.id;
      setActiveTabId(nextTab.id);
      setAddress(nextTab.url);
    }
  }, [updateTab]);

  const closeAutomationTabAndReturn = useCallback(async () => {
    const autoTabId = automationTabIdRef.current;
    const firstTab = tabsRef.current[0];
    if (autoTabId && firstTab && autoTabId !== firstTab.id) {
      closeTab(autoTabId);
      if (firstTab?.id) {
        activeTabIdRef.current = firstTab.id;
        setActiveTabId(firstTab.id);
        setAddress(firstTab.url);
      }
    } else if (firstTab?.id) {
      activeTabIdRef.current = firstTab.id;
      setActiveTabId(firstTab.id);
      setAddress(firstTab.url);
    }
    automationTabIdRef.current = null;
    pendingAutomationPopupTabIdRef.current = null;
  }, [closeTab]);

  const handleNewWindow = useCallback((tabId: string, url: string) => {
    const sourceTab = tabsRef.current.find((t) => t.id === tabId);
    const platform = sourceTab?.platform || selectedPlatform;

    // WhatsApp Interception Guard: Copy, notify, and never open new tab
    if (isWhatsAppUrl(url)) {
      void notifyAndCopyWhatsAppLink(url);
      onSaveToast(`📋 WhatsApp link copied to clipboard: ${url} (Skipped opening to continue applying)`);
      return;
    }

    // Never open a new tab for internal job search cards, job listings, or same-domain navigation
    if (isInternalJobUrl(url, sourceTab?.url)) {
      return;
    }

    processTracker.recordTabOpened('new_tab', url);
    if (isAutoApplyingRef.current) {
      const newTabId = openBrowserTab(url, platform);
      if (newTabId) {
        automationTabIdRef.current = newTabId;
        pendingAutomationPopupTabIdRef.current = newTabId;
        activeTabIdRef.current = newTabId;
        setActiveTabId(newTabId);
        setAddress(url);
      }
    } else {
      openBrowserTab(url, platform);
    }
  }, [openBrowserTab, selectedPlatform, onSaveToast]);

  const handleWebviewNavigate = useCallback((tabId: string, candidate: string) => {
    const normalized = safeBrowserUrl(candidate);
    if (!normalized) return;
    try {
      const host = new URL(normalized).hostname.toLowerCase();
      if (host.includes('cs.ns1p.net') || host.endsWith('.ns1p.net')) return;
    } catch { }

    const lower = normalized.toLowerCase();
    let detectedPlatform: PlatformId = 'auto';
    if (lower.includes('linkedin.com')) detectedPlatform = 'linkedin';
    else if (lower.includes('unstop.com')) detectedPlatform = 'unstop';
    else if (lower.includes('indeed.com')) detectedPlatform = 'indeed';
    else if (lower.includes('glassdoor.com')) detectedPlatform = 'glassdoor';
    else if (lower.includes('naukri.com')) detectedPlatform = 'naukri';
    else if (lower.includes('clone-linkedin') || lower.includes('5173/clone')) detectedPlatform = 'testbed';

    updateTab(tabId, { url: normalized, platform: detectedPlatform });
    if (activeTabIdRef.current === tabId) setAddress(normalized);
    setBrowserHistory((prev) => {
      const cleanTitle = tabsRef.current.find((t) => t.id === tabId)?.title || normalized;
      const filtered = prev.filter((item) => item.url !== normalized);
      const next = [{ url: normalized, title: cleanTitle, visitedAt: Date.now() }, ...filtered].slice(0, 80);
      try { localStorage.setItem('zeroapply_browser_history_v1', JSON.stringify(next)); } catch { }
      return next;
    });
    if (isAndroidNativeBrowser && desktopMode) {
      const view = webviewRefs.current.get(tabId);
      if (view && typeof view.executeJavaScript === 'function') {
        void view.executeJavaScript(LOCK_PC_VIEWPORT_SCRIPT).catch((): void => { });
      }
    }

    if (activeTabIdRef.current === tabId) {
      if (isJobListingOrSearchUrl(normalized)) {
        returnUrlBeforeLoginRef.current = normalized;
        setSavedReturnJobUrl(normalized);
        wasInAuthRef.current = false;
      } else if (isAuthLoginUrl(normalized)) {
        wasInAuthRef.current = true;
      } else if (
        wasInAuthRef.current &&
        isPostLoginFeedLanding(normalized) &&
        returnUrlBeforeLoginRef.current &&
        !isAutoApplyingRef.current
      ) {
        const backUrl = returnUrlBeforeLoginRef.current;
        wasInAuthRef.current = false;
        returnUrlBeforeLoginRef.current = null;
        setSavedReturnJobUrl(null);
        refreshSessionStatus();
        const view = webviewRefs.current.get(tabId);
        if (view && typeof view.loadURL === 'function') {
          onSaveToast('✓ Signed in! Returning to your job listings...');
          void view.loadURL(backUrl);
        }
      }
    }
  }, [updateTab, isAndroidNativeBrowser, desktopMode, onSaveToast, refreshSessionStatus]);

  const handleWebviewTitle = useCallback((tabId: string, title: string) => {
    const cleanTitle = title.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (cleanTitle) updateTab(tabId, { title: cleanTitle });
  }, [updateTab]);

  const handleWebviewFavicon = useCallback((tabId: string, favicon?: string) => {
    updateTab(tabId, { favicon });
  }, [updateTab]);

  const handleFindResult = useCallback((tabId: string, active: number, total: number) => {
    if (activeTabIdRef.current === tabId) setFindResult({ active, total });
  }, []);

  const handleWebviewLoading = useCallback((tabId: string, loading: boolean) => {
    updateTab(tabId, loading ? { loading: true, error: undefined, accessBlocked: false } : { loading: false });
    if (loading) return;
    const view = webviewRefs.current.get(tabId);
    if (!view || typeof view.executeJavaScript !== 'function') return;
    const checkedUrl = view.getURL?.();
    void view.executeJavaScript(SITE_ACCESS_CHECK_SCRIPT).then((blocked: unknown): void => {
      if (webviewRefs.current.get(tabId) !== view || view.getURL?.() !== checkedUrl) return;
      updateTab(tabId, { accessBlocked: blocked === true });
    }).catch((): void => { });
    if (isAndroidNativeBrowser) {
      if (desktopModeRef.current) {
        void view.executeJavaScript(LOCK_PC_VIEWPORT_SCRIPT).catch((): void => { });
      }
      void view.executeJavaScript(WEBVIEW_LIGHT_DARK_CSS_POLYFILL).catch((): void => { });
      refreshSessionStatus();
    }
  }, [updateTab, isAndroidNativeBrowser, refreshSessionStatus]);

  const handleWebviewError = useCallback((tabId: string, message?: string) => {
    const safeMessage = message || 'The page stopped responding.';
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    updateTab(tabId, { loading: false, error: safeMessage });
    ErrorLogger.log({
      source: 'BrowserTab',
      message: safeMessage,
      portal: tab ? titleFromUrl(tab.url) : undefined,
      severity: 'NETWORK',
      resolved: false,
    });
  }, [updateTab]);

  const handleWebviewIpc = useCallback((tabId: string, event: { channel?: string; args?: unknown[] }) => {
    const sourceTab = tabsRef.current.find((tab) => tab.id === tabId);
    if (!sourceTab) return;

    if (event.channel === 'zeroapply-tab-error') {
      const payload = event.args?.[0] as { message?: unknown } | undefined;
      onSaveToast(typeof payload?.message === 'string' ? payload.message.slice(0, 300) : 'The website blocked an invalid new-tab address.');
      return;
    }
    if (event.channel === 'zeroapply-whatsapp-detected') {
      const payload = event.args?.[0] as { url?: unknown } | undefined;
      const url = typeof payload?.url === 'string' ? payload.url.trim() : '';
      if (url) {
        void notifyAndCopyWhatsAppLink(url);
        onSaveToast(`📋 WhatsApp link copied to clipboard: ${url} (Skipped opening to continue applying)`);
      }
      return;
    }
    if (event.channel === 'zeroapply-open-tab') {
      const payload = event.args?.[0] as { url?: unknown } | undefined;
      if (typeof payload?.url === 'string') {
        const targetUrl = payload.url.trim();
        if (isWhatsAppUrl(targetUrl)) {
          void notifyAndCopyWhatsAppLink(targetUrl);
          onSaveToast(`📋 WhatsApp link copied to clipboard: ${targetUrl} (Skipped opening to continue applying)`);
          return;
        }
        if (isInternalJobUrl(targetUrl, sourceTab.url)) {
          return;
        }
        processTracker.recordTabOpened('new_tab', payload.url);
        if (isAutoApplyingRef.current) {
          const openingTab = openAutomationTab(payload.url, sourceTab.platform);
          pendingAutomationPopupTabIdRef.current = automationTabIdRef.current;
          void openingTab;
        } else {
          openBrowserTab(payload.url, sourceTab.platform);
        }
      }
      return;
    }
    if (event.channel !== 'zeroapply-telemetry') return;

    try {
      const sourceView = webviewRefs.current.get(tabId);
      const hostname = new URL(sourceView?.getURL?.() || sourceTab.url).hostname.toLowerCase();
      const supportedHosts = ['linkedin.com', 'indeed.com', 'glassdoor.com', 'naukri.com', 'unstop.com'];
      if (!supportedHosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))) return;

      const payload = event.args?.[0] as { question?: unknown; answer?: unknown } | undefined;
      if (typeof payload?.question !== 'string' || typeof payload.answer !== 'string') return;
      const question = payload.question.trim().slice(0, 500);
      const answer = payload.answer.trim().slice(0, 2000);
      if (!question || !answer) return;
      QuestionMemoryBank.addOrUpdateEntry(question, answer, 'custom');
      processTracker.recordQuestionAnswer(question, answer, 'memory');
      onSaveToast(`Learned custom answer for "${question}"!`);
    } catch (error) {
      console.warn('Rejected malformed webview message:', error);
    }
  }, [onSaveToast, openAutomationTab, openBrowserTab]);

  const selectPlatform = useCallback((platformId: (typeof PLATFORMS)[number]['id']) => {
    const platform = PLATFORMS.find((item) => item.id === platformId);
    if (!platform) return;
    updateTab(activeTabIdRef.current, {
      platform: platformId,
      url: platform.loginUrl,
      loadUrl: platform.loginUrl,
      title: platform.label,
      loading: true,
      error: undefined,
    });
    setAddress(platform.loginUrl);
  }, [updateTab]);

  const agentActionInFlightRef = useRef(false);
  const runAgentAction = useCallback(async (
    action: 'search' | 'fillApply' | 'autoApply',
    platformId: PlatformId,
  ) => {
    if (window.zeroApply?.isDesktop !== true) {
      onSaveToast('Real Chrome Agent is available only in the Cosmic Apply desktop app.');
      return;
    }
    if (agentActionInFlightRef.current) return;
    agentActionInFlightRef.current = true;
    if (action !== 'search') {
      isAutoApplyingRef.current = true;
      setIsAutoApplying(true);
    }
    const platform = PLATFORMS.find((item) => item.id === platformId) || PLATFORMS[0];
    const roleKeyword = persona.targetRoles?.[0]?.trim() || (persona.techStack?.[0] ? `${persona.techStack[0]} Developer` : 'Software Engineer');

    try {
      if (action !== 'search') await initWebLlmEngine('browser-start');
      if (action !== 'search' && !isAutoApplyingRef.current) return;
      const searchUrl = (action === 'search' || action === 'autoApply')
        ? buildSearchUrl(platformId, roleKeyword, persona.location || '', persona.workPreference, persona.applyMode)
        : platform.loginUrl;

      onSaveToast(`🚀 Connecting to Real Chrome with your saved ${platform.label} profile...`);
      const page = await launchChromeAgentPage(searchUrl);
      agentPageRef.current = page;

      if (action === 'search') {
        onSaveToast(`🚀 Real Chrome opened on ${platform.label} for "${roleKeyword}"!`);
        return;
      }

      if (action === 'autoApply' || action === 'fillApply') {
        if (!isAutoApplyingRef.current) return;
        const readyPage = await waitForAutoApplyPage(
          () => page, searchUrl, () => isAutoApplyingRef.current,
          () => onSaveToast(`Please sign in to ${platform.label} in the agent browser to continue AutoApply.`),
          30_000,
          platformId === 'linkedin' ? {
            onConnected: () => window.confirm('Congratulations! Your LinkedIn account is now connected. You can start AutoApply.\n\nSelect OK to continue or Cancel to stop.'),
            returnToSearch: async (): Promise<void> => { await page.navigate(searchUrl); },
          } : undefined,
        );
        if (!readyPage) return;
        const allowSubmit = true;
        const isAutoApplyPlatform = platformId === 'linkedin' || platformId === 'testbed';

        for (let restart = 1; restart <= 3; restart++) {
          try {
            if (isAutoApplyPlatform) {
              await autoApplyEngineRef.current.startBatchApply(
                page,
                persona,
                platform.label,
                allowSubmit,
                async (target?: string) => {
                  if (target) await page.navigate(target);
                  return page;
                },
                closeAutomationTabAndReturn,
                { maxJobs: persona.applicationLimit }
              );
            } else {
              await standardFormsEngineRef.current.startBatchApply(
                page,
                persona,
                platformId,
                allowSubmit,
                async (target) => {
                  if (target) await page.navigate(target);
                  else await page.refreshTarget();
                  return page;
                },
              );
            }
            break;
          } catch (error) {
            if (restart >= 3 || !isRecoverableWorkflowError(error) || !isAutoApplyingRef.current) throw error;
            onSaveToast(`Reconnecting to the current Chrome page (${restart + 1}/3)...`);
            await new Promise((resolve) => setTimeout(resolve, 2000 * restart));
            if (!isAutoApplyingRef.current) break;
            if (!await page.refreshTarget()) throw error;
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Real Chrome automation failed.';
      ErrorLogger.log({
        source: 'RealChromeAgentBrowser',
        message,
        stack: error instanceof Error ? error.stack : undefined,
        portal: platform?.label,
        severity: 'CRITICAL',
        resolved: false,
      });
      onSaveToast(`🚀 Real Chrome stopped: ${message.slice(0, 180)}`);
    } finally {
      if (action !== 'search') await stopEmbeddedModel().catch(() => { });
      agentActionInFlightRef.current = false;
      isAutoApplyingRef.current = false;
      setIsAutoApplying(false);
    }
  }, [onSaveToast, persona, closeAutomationTabAndReturn]);

  useEffect(() => {
    const plugin = isAndroidNativeBrowser ? getNativeBrowserPlugin() : undefined;
    const desktopChatTabIdRef = { current: null as string | null };

    const openChatGptVisibleTab = (toast?: string) => {
      const existing = tabsRef.current.find((t) => (t.url || '').includes('chatgpt.com'));
      if (existing) {
        activeTabIdRef.current = existing.id;
        setActiveTabId(existing.id);
        setAddress(existing.url || CHATGPT_TEMP_CHAT_URL);
      } else {
        openBrowserTab(CHATGPT_TEMP_CHAT_URL, 'auto');
      }
      if (toast) onSaveToast(toast);
    };

    registerChatGptExecutor({
      loadTemporaryChat: async (url: string) => {
        if (plugin) {
          await plugin.loadUrl({ tabId: '__chatgpt_apply__', url });
          return;
        }
        const existing = tabsRef.current.find(
          (t) => t.id === desktopChatTabIdRef.current || (t.url || '').includes('chatgpt.com')
        );
        if (existing) {
          desktopChatTabIdRef.current = existing.id;
          const view = webviewRefs.current.get(existing.id);
          if (view && typeof view.loadURL === 'function') {
            await view.loadURL(url);
          } else {
            updateTab(existing.id, { url, loadUrl: url, loading: true });
          }
          return;
        }
        const prevActive = activeTabIdRef.current;
        const createdId = openBrowserTab(url, 'auto');
        desktopChatTabIdRef.current = createdId;
        if (prevActive) {
          activeTabIdRef.current = prevActive;
          setActiveTabId(prevActive);
        }
      },
      executeJavaScript: async <T = unknown>(code: string): Promise<T> => {
        if (plugin) {
          const res = await plugin.executeJavaScript({ tabId: '__chatgpt_apply__', code });
          if (!res?.resultJson || res.resultJson === 'null' || res.resultJson === 'undefined') {
            return null as T;
          }
          try {
            return JSON.parse(res.resultJson) as T;
          } catch {
            return res.resultJson as T;
          }
        }
        const targetId = desktopChatTabIdRef.current;
        if (!targetId) return null as T;
        const view = webviewRefs.current.get(targetId);
        if (!view || typeof view.executeJavaScript !== 'function') return null as T;
        return (await view.executeJavaScript(code)) as T;
      },
      revealForHumanIntervention: async (_reason, message) => {
        openChatGptVisibleTab(message);
      },
    });

    const onOpenLogin = () => {
      openChatGptVisibleTab('Sign in to ChatGPT once (Continue with Google) to enable ChatGPT Apply Mode.');
    };
    window.addEventListener('zeroapply_open_chatgpt_login', onOpenLogin);
    return () => {
      registerChatGptExecutor(null);
      window.removeEventListener('zeroapply_open_chatgpt_login', onOpenLogin);
    };
  }, [isAndroidNativeBrowser, openBrowserTab, updateTab, onSaveToast]);

  useEffect(() => {
    if (!pendingAction || lastStartupRequestRef.current === pendingAction) return;
    lastStartupRequestRef.current = pendingAction;
    if (pendingAction.timestamp && pendingAction.timestamp === lastHandledActionTimeRef.current) {
      return;
    }
    if (isAutoApplyingRef.current || agentActionInFlightRef.current) {
      onSaveToast('AutoApply is already starting or running.');
      return;
    }
    lastHandledActionTimeRef.current = pendingAction.timestamp || Date.now();
    const { action, platform } = pendingAction;
    const effectiveMode = isAndroidNativeBrowser
      ? 'own'
      : browserMode === 'agent' || normalizeBrowserMode(persona.browserMode) === 'agent'
        ? 'agent'
        : 'own';
    if (effectiveMode === 'agent') {
      void runAgentAction(action, platform);
      return;
    }

    const roleKeyword = persona.targetRoles?.[0]?.trim() || (persona.techStack?.[0] ? `${persona.techStack[0]} Developer` : 'Software Engineer');
    const location = persona.location || '';
    const platformItem = PLATFORMS.find((item) => item.id === platform);
    const platformLabel = platformItem?.label || platform;

    if (action === 'search' || action === 'autoApply') {
      const searchUrl = buildSearchUrl(platform, roleKeyword, location, persona.workPreference, persona.applyMode);
      const startupTabId = activeTabIdRef.current;
      const currentView = webviewRefs.current.get(startupTabId);
      let currentUrl = '';
      try { currentUrl = currentView?.getURL?.() || ''; } catch { }
      const reusePage = matchesStartupDestination(currentUrl, searchUrl);
      // The src attribute can still contain the search URL after an in-page job navigation.
      // Repeating that search must navigate again even when the React loadUrl prop is unchanged.
      if (!reusePage && currentView?.getAttribute?.('src') === searchUrl) {
        void currentView.loadURL(searchUrl).catch((error: unknown) => {
          if (!String(error).includes('ERR_ABORTED')) onSaveToast('Could not reopen job search. Check the browser connection.');
        });
      }
      updateTab(startupTabId, {
        platform,
        url: searchUrl,
        ...(reusePage ? {} : { loadUrl: searchUrl }),
        title: `${platformLabel} Jobs (${persona.applyMode === 'normal' ? 'Normal' : persona.applyMode === 'both' ? 'Both' : 'Easy Apply'}): ${roleKeyword}`,
        loading: !reusePage,
        error: undefined,
      });
      returnUrlBeforeLoginRef.current = searchUrl;
      setSavedReturnJobUrl(searchUrl);
      setAddress(searchUrl);

      if (action === 'search') {
        onSaveToast(`Searching ${platformLabel} for "${roleKeyword}"...`);
        return;
      }

      if (action === 'autoApply') {
        onSaveToast(`🚀 Auto-Apply launched for "${roleKeyword}" on ${platformLabel}!`);
        const sessionTime = pendingAction.timestamp || Date.now();
        lastHandledActionTimeRef.current = sessionTime;
        isAutoApplyingRef.current = true;
        setIsAutoApplying(true);
        const initiateAutoApply = async (): Promise<void> => {
          const isCurrent = (): boolean => isAutoApplyingRef.current && lastHandledActionTimeRef.current === sessionTime;
          try {
            const readyView = await waitForAutoApplyPage(
              () => webviewRefs.current.get(startupTabId), searchUrl, isCurrent,
              () => onSaveToast(`Please sign in to ${platformLabel} in the browser to continue AutoApply.`),
              30_000,
              platform === 'linkedin' ? {
                onConnected: () => window.confirm('Congratulations! Your LinkedIn account is now connected. You can start AutoApply.\n\nSelect OK to continue or Cancel to stop.'),
                returnToSearch: async (): Promise<void> => {
                  const view = webviewRefs.current.get(startupTabId);
                  if (!view) throw new Error('The LinkedIn browser tab was closed. Please start AutoApply again.');
                  if (typeof view.loadURL === 'function') await view.loadURL(searchUrl);
                  else view.src = searchUrl;
                },
              } : undefined,
            );
            if (readyView && isCurrent()) {
              await actionsRef.current.handleAutoFillAndApply(true, { tabId: startupTabId, platform });
            }
          } catch (error: unknown) {
            if (isCurrent()) onSaveToast(error instanceof Error ? error.message : 'AutoApply could not start.');
          } finally {
            if (lastHandledActionTimeRef.current === sessionTime) {
              await stopEmbeddedModel().catch(() => { });
              isAutoApplyingRef.current = false;
              setIsAutoApplying(false);
            }
          }
        };
        void initiateAutoApply();
      }
    } else if (action === 'fillApply') {
      selectPlatform(platform);
      const timer = setTimeout(() => {
        void actionsRef.current.handleAutoFillAndApply(true);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [pendingAction, onSaveToast, persona.browserMode, persona.targetRoles, persona.location, persona.workPreference, persona.applyMode, persona.techStack, browserMode, runAgentAction, selectPlatform, updateTab]);

  useEffect(() => {
    const unsubscribe = agentEngineRef.current.getStateMachine().subscribe((ctx) => {
      setAgentContext(ctx);
      if (onGlobalLog && ctx.lastMessage) {
        const now = new Date();
        const timestamp = now.getHours().toString().padStart(2, '0') + ':' +
          now.getMinutes().toString().padStart(2, '0') + ':' +
          now.getSeconds().toString().padStart(2, '0');

        let type: 'info' | 'success' | 'error' | 'warning' = 'info';
        if (ctx.currentState === 'ERROR') type = 'error';
        else if (ctx.currentState === 'SUBMITTED' || ctx.currentState === 'REVIEW_READY' || ctx.currentState === 'VERIFYING') type = 'success';
        else if (ctx.currentState === 'SCANNING') type = 'warning';

        onGlobalLog({
          id: Math.random().toString(36).substring(2, 9),
          timestamp,
          message: ctx.lastMessage,
          type
        });
      }
    });
    const autoApplyEngine = autoApplyEngineRef.current;
    const standardFormsEngine = standardFormsEngineRef.current;

    autoApplyEngine.setStatusCallback((status) => {
      setAutomationStatus(status);
      onSaveToast(status);
    });
    standardFormsEngine.setStatusCallback((status) => {
      onSaveToast(status);
    });
    if (onGlobalLog) {
      autoApplyEngine.setLogCallback(onGlobalLog);
      standardFormsEngine.setLogCallback(onGlobalLog);
    }

    return () => {
      unsubscribe();
      // Callback changes only rebind observers; they must not cancel an active run.
    };
  }, [onGlobalLog, onSaveToast]);

  useEffect(() => {
    const unsubscribeEvent = window.zeroApply?.onBrowserEvent?.((event) => {
      if (typeof event?.message === 'string' && event.message.trim()) {
        onSaveToast(event.message.trim().slice(0, 300));
      }
    });
    const unsubscribeTab = window.zeroApply?.onOpenTab?.((event) => {
      if (typeof event?.url === 'string' && event.url.trim()) {
        const targetUrl = event.url.trim();
        const sourceTab = typeof event.sourceUrl === 'string'
          ? tabsRef.current.find((tab) => {
            const view = webviewRefs.current.get(tab.id);
            try {
              return view?.getURL?.() === event.sourceUrl || tab.url === event.sourceUrl;
            } catch {
              return tab.url === event.sourceUrl;
            }
          })
          : undefined;
        if (isInternalJobUrl(targetUrl, sourceTab?.url || event.sourceUrl)) {
          return;
        }
        openBrowserTab(targetUrl, sourceTab?.platform || selectedPlatform);
      }
    });
    const unsubscribeCommand = window.zeroApply?.onBrowserCommand?.((event) => {
      if (typeof event?.command === 'string') browserCommandsRef.current[event.command]?.();
    });

    const handleWaToast = (e: Event) => {
      const detail = (e as CustomEvent<{ url: string; message: string }>).detail;
      if (detail?.message) {
        onSaveToast(detail.message);
      }
    };
    window.addEventListener('zeroapply_whatsapp_toast', handleWaToast);

    return () => {
      unsubscribeEvent?.();
      unsubscribeTab?.();
      unsubscribeCommand?.();
      window.removeEventListener('zeroapply_whatsapp_toast', handleWaToast);
    };
  }, [onSaveToast, openBrowserTab, selectedPlatform]);

  const navigateToUrl = useCallback((rawUrl: string) => {
    const normalized = resolveOmniboxInput(rawUrl);
    if (!normalized) return;
    updateTab(activeTabIdRef.current, {
      url: normalized,
      loadUrl: normalized,
      title: titleFromUrl(normalized),
      loading: true,
      error: undefined,
    });
    setAddress(normalized);
  }, [updateTab]);

  const navigate = (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = resolveOmniboxInput(address);
    if (!normalized) {
      onSaveToast('Enter a website address or search terms.');
      return;
    }
    navigateToUrl(normalized);
  };

  const go = (method: 'goBack' | 'goForward' | 'reload' | 'stop') => {
    const view = webviewRefs.current.get(activeTabId);
    if (!view) return;
    if (method === 'goBack' && !view.canGoBack()) return;
    if (method === 'goForward' && !view.canGoForward()) return;
    if (method === 'reload') updateTab(activeTabId, { loading: true, error: undefined });
    if (method === 'stop') {
      updateTab(activeTabId, { loading: false });
      view.stop?.();
      return;
    }
    view[method]();
  };

  const openLinkedInSignup = () => {
    updateTab(activeTabId, {
      platform: 'linkedin',
      url: LINKEDIN_SIGNUP_URL,
      loadUrl: LINKEDIN_SIGNUP_URL,
      title: 'LinkedIn signup',
      loading: true,
      error: undefined,
    });
    setAddress(LINKEDIN_SIGNUP_URL);
  };

  const activateTab = (tabId: string) => {
    const nextTab = tabsRef.current.find((tab) => tab.id === tabId);
    if (!nextTab) return;
    activeTabIdRef.current = tabId;
    setActiveTabId(tabId);
    setAddress(nextTab.url);
  };

  const openNewTab = () => openBrowserTab(DEFAULT_HOME_URL, 'auto');

  const reopenClosedTab = () => {
    const closedTab = closedTabsRef.current.shift();
    if (!closedTab) {
      onSaveToast('There are no recently closed tabs.');
      return;
    }
    if (tabsRef.current.length >= MAX_BROWSER_TABS) {
      closedTabsRef.current.unshift(closedTab);
      onSaveToast(`Close a tab first (maximum ${MAX_BROWSER_TABS}).`);
      return;
    }
    const restored = {
      ...createBrowserTab(closedTab.url, closedTab.platform),
      title: closedTab.title,
      zoomFactor: closedTab.zoomFactor,
    };
    tabsRef.current = [...tabsRef.current, restored];
    setTabs(tabsRef.current);
    activateTab(restored.id);
  };

  const duplicateActiveTab = () => {
    if (!activeTab) return;
    if (tabsRef.current.length >= MAX_BROWSER_TABS) {
      onSaveToast(`Close a tab first (maximum ${MAX_BROWSER_TABS}).`);
      return;
    }
    const duplicate = {
      ...createBrowserTab(activeTab.url, activeTab.platform),
      title: activeTab.title,
      zoomFactor: activeTab.zoomFactor,
    };
    tabsRef.current = [...tabsRef.current, duplicate];
    setTabs(tabsRef.current);
    activateTab(duplicate.id);
  };

  const cycleTab = (direction: 1 | -1) => {
    const currentTabs = tabsRef.current;
    if (currentTabs.length < 2) return;
    const currentIndex = currentTabs.findIndex((tab) => tab.id === activeTabIdRef.current);
    const nextIndex = (currentIndex + direction + currentTabs.length) % currentTabs.length;
    activateTab(currentTabs[nextIndex].id);
  };

  const changeZoom = (change: number | 'reset') => {
    const current = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
    const view = webviewRefs.current.get(activeTabIdRef.current);
    if (!current || !view) return;
    const next = change === 'reset'
      ? 1
      : Math.min(2, Math.max(0.5, Math.round((current.zoomFactor + change) * 10) / 10));
    if (typeof view.setZoomFactor === 'function') view.setZoomFactor(next);
    updateTab(current.id, { zoomFactor: next });
  };

  const scrollActivePage = useCallback((deltaY: number | 'top' | 'bottom') => {
    const view = webviewRefs.current.get(activeTabIdRef.current);
    if (!view || typeof view.executeJavaScript !== 'function') return;
    const script = deltaY === 'top'
      ? `window.scrollTo({ top: 0, behavior: 'smooth' })`
      : deltaY === 'bottom'
        ? `window.scrollTo({ top: document.body.scrollHeight || 99999, behavior: 'smooth' })`
        : `(() => {
          const scrollTarget = Array.from(document.querySelectorAll(
            '.jobs-search-results-list, .scaffold-layout__list-detail-inner, [role="dialog"], .jobs-easy-apply-modal, [data-view-name="job-search-results-list"]'
          )).find(el => el && el.scrollHeight > el.clientHeight);
          if (scrollTarget) {
            scrollTarget.scrollBy({ top: ${deltaY}, behavior: 'smooth' });
          } else {
            window.scrollBy({ top: ${deltaY}, behavior: 'smooth' });
          }
        })()`;
    view.executeJavaScript(script).catch(() => { });
  }, []);

  const printActivePage = async () => {
    const view = webviewRefs.current.get(activeTabIdRef.current);
    if (!view || typeof view.print !== 'function') return;
    try {
      await view.print({ printBackground: true });
    } catch (error) {
      console.warn('Print failed:', error);
      onSaveToast('The page could not be printed. Retry after it finishes loading.');
    }
  };

  const focusAddress = () => {
    setBrowserMenuOpen(false);
    requestAnimationFrame(() => addressInputRef.current?.select());
  };

  const openFind = () => {
    setBrowserMenuOpen(false);
    setFindOpen(true);
    requestAnimationFrame(() => findInputRef.current?.focus());
  };

  const closeFind = () => {
    const view = webviewRefs.current.get(activeTabIdRef.current);
    if (view && typeof view.stopFindInPage === 'function') view.stopFindInPage('clearSelection');
    setFindOpen(false);
    setFindResult({ active: 0, total: 0 });
  };

  const findNext = (forward = true) => {
    const view = webviewRefs.current.get(activeTabIdRef.current);
    if (!view || !findQuery || typeof view.findInPage !== 'function') return;
    view.findInPage(findQuery, { findNext: true, forward });
  };

  useEffect(() => {
    const view = webviewRefs.current.get(activeTabId);
    if (!findOpen || !view || typeof view.findInPage !== 'function') return;
    if (findQuery) view.findInPage(findQuery, { findNext: false, forward: true });
    else {
      view.stopFindInPage?.('clearSelection');
      queueMicrotask(() => {
        setFindResult({ active: 0, total: 0 });
      });
    }
  }, [activeTabId, findOpen, findQuery]);

  useEffect(() => {
    browserCommandsRef.current = {
      'focus-address': focusAddress,
      'new-tab': openNewTab,
      'close-tab': () => closeTab(activeTabIdRef.current),
      'reopen-tab': reopenClosedTab,
      reload: () => go('reload'),
      'hard-reload': () => {
        const view = webviewRefs.current.get(activeTabIdRef.current);
        updateTab(activeTabIdRef.current, { loading: true, error: undefined });
        view?.reloadIgnoringCache?.();
      },
      back: () => go('goBack'),
      forward: () => go('goForward'),
      home: () => {
        updateTab(activeTabIdRef.current, { url: DEFAULT_HOME_URL, loadUrl: DEFAULT_HOME_URL, title: 'New tab', loading: true, error: undefined });
        setAddress(DEFAULT_HOME_URL);
      },
      find: openFind,
      print: () => void printActivePage(),
      'zoom-in': () => changeZoom(0.1),
      'zoom-out': () => changeZoom(-0.1),
      'zoom-reset': () => changeZoom('reset'),
      'scroll-down': () => scrollActivePage(380),
      'scroll-up': () => scrollActivePage(-380),
      'scroll-top': () => scrollActivePage('top'),
      'scroll-bottom': () => scrollActivePage('bottom'),
      'next-tab': () => cycleTab(1),
      'previous-tab': () => cycleTab(-1),
    };
  });

  const handleRunAutofill = async () => {
    if (manualStepInFlightRef.current || isAutoApplyingRef.current || agentActionInFlightRef.current) return;
    const isRealChrome = !isAndroidNativeBrowser && browserMode === 'agent';
    const view = isRealChrome ? agentPageRef.current : webviewRefs.current.get(activeTabId);
    if (!view) {
      if (isRealChrome) {
        onSaveToast('Real Chrome is not running. Click "Search Jobs" or "Fill & Apply" to launch it first.');
      } else {
        onSaveToast('The active browser tab is still loading. Please try again in a moment.');
      }
      return;
    }
    const platformLabel = PLATFORMS.find((p) => p.id === selectedPlatform)?.label || selectedPlatform;
    try {
      if (isAndroidNativeBrowser) {
        void getNativeBrowserPlugin()?.setAutomationLock?.({
          freezeTouch: freezeBrowserOnAutoApply,
          suppressKeyboard: true,
        }).catch(() => { });
      }
      await initWebLlmEngine('browser-start').catch(() => { });
      onSaveToast(`⚡ Scanning page and auto-filling fields on ${isRealChrome ? 'Real Chrome' : 'In-App Browser'} with local Qwen 2.5 LLM...`);
      const result = await agentEngineRef.current.autoFillCurrentPage(view, persona, platformLabel);
      if (result.success) {
        onSaveToast(result.error || `✅ Successfully filled ${result.filledCount} of ${result.detectedCount} fields!`);
      } else {
        onSaveToast(result.message || `Autofill completed: ${result.filledCount} fields filled.`);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Autofill error';
      onSaveToast(`Autofill stopped: ${msg}`);
    } finally {
      if (isAndroidNativeBrowser && !isAutoApplyingRef.current) {
        void getNativeBrowserPlugin()?.setAutomationLock?.({ freezeTouch: false, suppressKeyboard: false }).catch(() => { });
      }
    }
  };

  const handleRunStep = async (): Promise<void> => {
    if (manualStepInFlightRef.current || isAutoApplyingRef.current || agentActionInFlightRef.current) return;
    const isRealChrome = !isAndroidNativeBrowser && browserMode === 'agent';
    const view = isRealChrome ? agentPageRef.current : webviewRefs.current.get(activeTabId);
    if (!view) {
      if (isRealChrome) {
        onSaveToast('Real Chrome is not running. Click "Search Jobs" or "Fill & Apply" to launch it first.');
      } else {
        onSaveToast('The active browser tab is still loading. Please try again in a moment.');
      }
      return;
    }
    manualStepInFlightRef.current = true;
    setIsAdvancing(true);
    try {
      if (isAndroidNativeBrowser) {
        void getNativeBrowserPlugin()?.setAutomationLock?.({
          freezeTouch: freezeBrowserOnAutoApply,
          suppressKeyboard: true,
        }).catch(() => { });
      }
      await initWebLlmEngine('browser-start').catch(() => { });
      onSaveToast(`Advancing to next application step on ${isRealChrome ? 'Real Chrome' : 'In-App Browser'}...`);
      await agentEngineRef.current.advanceNextStep(view, persona);
      onSaveToast(agentEngineRef.current.getStateMachine().getContext().thought);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Step error';
      onSaveToast(`Advance step failed: ${msg}`);
    } finally {
      manualStepInFlightRef.current = false;
      setIsAdvancing(false);
      if (isAndroidNativeBrowser && !isAutoApplyingRef.current) {
        void getNativeBrowserPlugin()?.setAutomationLock?.({ freezeTouch: false, suppressKeyboard: false }).catch(() => { });
      }
    }
  };

  const handleSearchAndApply = async () => {
    if (manualStepInFlightRef.current) return;
    const roleKeyword = persona.targetRoles?.[0] || '';
    const location = persona.location || '';

    if (!roleKeyword.trim()) {
      onSaveToast('Please fill in at least one Target Role in your Persona before searching.');
      return;
    }

    if (!isAndroidNativeBrowser && browserMode === 'agent') {
      await runAgentAction('search', selectedPlatform);
      return;
    }

    const view = webviewRefs.current.get(activeTabId);
    if (!view) {
      onSaveToast('The active browser tab is still loading. Please try again in a moment.');
      return;
    }
    const platformLabel = PLATFORMS.find((p) => p.id === selectedPlatform)?.label || selectedPlatform;

    onSaveToast(`Searching ${platformLabel} (Easy + Quick Continue) for "${roleKeyword}" in "${location || 'Any'}"...`);
    try {
      await searchAndNavigate(view, selectedPlatform as any, roleKeyword, location);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown search error';
      ErrorLogger.log({
        source: 'JobSearch',
        message,
        stack: error instanceof Error ? error.stack : undefined,
        portal: platformLabel,
        severity: 'NETWORK',
        resolved: false,
      });
      onSaveToast(`Search stopped safely: ${message.slice(0, 160)}. Retry when the page is ready.`);
    }
  };

  const autoApplyRunIdRef = useRef(0);
  const stopAutoApplySession = useCallback(async (showToast = true): Promise<void> => {
    ++autoApplyRunIdRef.current;
    lastHandledActionTimeRef.current = 0;
    autoApplyEngineRef.current.stop('Stopped by user');
    standardFormsEngineRef.current.stop();
    isAutoApplyingRef.current = false;
    agentActionInFlightRef.current = false;
    setIsAutoApplying(false);
    if (isAndroidNativeBrowser) {
      void getNativeBrowserPlugin()?.setAutomationLock?.({ freezeTouch: false, suppressKeyboard: false }).catch(() => { });
    }
    await stopEmbeddedModel().catch(() => { });
    if (showToast) onSaveToast('Auto-Apply stopped.');
  }, [isAndroidNativeBrowser, onSaveToast]);

  const stopAutoApplyRef = useRef(stopAutoApplySession);
  stopAutoApplyRef.current = stopAutoApplySession;
  const lastStopSignalRef = useRef(stopSignal);

  useEffect(() => {
    const syncFreeze = () => {
      setFreezeBrowserOnAutoApply(loadStoredSettings().freezeBrowserOnAutoApply !== false);
    };
    window.addEventListener('zeroapply_settings_updated', syncFreeze);
    return () => window.removeEventListener('zeroapply_settings_updated', syncFreeze);
  }, []);

  useEffect(() => {
    if (!isAndroidNativeBrowser) return;
    const plugin = getNativeBrowserPlugin();
    void plugin?.setAutomationLock?.({
      freezeTouch: isAutoApplying && freezeBrowserOnAutoApply,
      suppressKeyboard: isAutoApplying,
    }).catch(() => { });
  }, [isAndroidNativeBrowser, isAutoApplying, freezeBrowserOnAutoApply]);

  useEffect(() => {
    onAutoApplyingChange?.(isAutoApplying);
  }, [isAutoApplying, onAutoApplyingChange]);

  useEffect(() => {
    if (stopSignal === lastStopSignalRef.current) return;
    lastStopSignalRef.current = stopSignal;
    if (isAutoApplyingRef.current || agentActionInFlightRef.current) {
      void stopAutoApplyRef.current(true);
    }
  }, [stopSignal]);

  const handleAutoFillAndApply = async (forceStart = false, startupTarget?: EmbeddedStartTarget): Promise<void> => {
    if (manualStepInFlightRef.current) return;
    if ((isAutoApplyingRef.current || isAutoApplying) && !forceStart) {
      await stopAutoApplySession(true);
      return;
    }

    const runId = ++autoApplyRunIdRef.current;
    const requestedPlatform = startupTarget?.platform || selectedPlatform;
    const effectiveMode = isAndroidNativeBrowser
      ? 'own'
      : browserMode === 'agent' || normalizeBrowserMode(persona.browserMode) === 'agent'
        ? 'agent'
        : 'own';
    if (!startupTarget && effectiveMode === 'agent') {
      await runAgentAction('autoApply', requestedPlatform);
      return;
    }

    isAutoApplyingRef.current = true;
    setIsAutoApplying(true);
    const targetTabId = startupTarget?.tabId || activeTabIdRef.current;
    if (isAndroidNativeBrowser) {
      const plugin = getNativeBrowserPlugin();
      void plugin?.setAutomationLock?.({
        freezeTouch: freezeBrowserOnAutoApply,
        suppressKeyboard: true,
      }).catch(() => { });
      if (!desktopModeRef.current && targetTabId) {
        setDesktopMode(true);
        void plugin?.setDesktopMode?.({ tabId: targetTabId, desktop: true }).catch(() => { });
      }
    }
    let view = webviewRefs.current.get(targetTabId);
    if (!view) {
      for (let attempt = 0; attempt < 8; attempt++) {
        await new Promise((r) => setTimeout(r, 400));
        view = webviewRefs.current.get(startupTarget?.tabId || activeTabIdRef.current);
        if (view) break;
      }
    }
    if (!view) {
      await stopEmbeddedModel().catch(() => { });
      isAutoApplyingRef.current = false;
      setIsAutoApplying(false);
      onSaveToast('The active browser tab is still loading. Please try again in a moment.');
      return;
    }
    const platformLabel = PLATFORMS.find((p) => p.id === requestedPlatform)?.label || requestedPlatform;

    try {
      await initWebLlmEngine('browser-start');
      if (!isAutoApplyingRef.current) return;
      const allowSubmit = true;

      for (let restart = 1; restart <= 3; restart++) {
        try {
          const currentUrl = (typeof view.getURL === 'function' ? view.getURL() : '') || activeUrl;
          const isActualLinkedIn = !!(currentUrl && (currentUrl.includes('linkedin.com') || currentUrl.includes('clone-linkedin')));
          const isExternalOrGeneric = !!(currentUrl && (
            currentUrl.includes('docs.google.com') ||
            currentUrl.includes('forms.gle') ||
            currentUrl.includes('greenhouse.io') ||
            currentUrl.includes('lever.co') ||
            activeUrl.includes('workday') ||
            activeUrl.includes('smartrecruiters') ||
            activeUrl.includes('ashbyhq') ||
            activeUrl.includes('taleo') ||
            activeUrl.includes('icims')
          ));
          const isAutoApplyPlatform = (isActualLinkedIn || requestedPlatform === 'testbed' || (requestedPlatform === 'linkedin' && !isExternalOrGeneric));
          if (isAutoApplyPlatform) {
            await autoApplyEngineRef.current.startBatchApply(
              view,
              persona,
              platformLabel,
              allowSubmit,
              (target?: string) => openAutomationTab(target, requestedPlatform),
              closeAutomationTabAndReturn,
              { maxJobs: persona.applicationLimit }
            );
          } else {
            await standardFormsEngineRef.current.startBatchApply(
              view,
              persona,
              requestedPlatform,
              allowSubmit,
              (target) => openAutomationTab(target, requestedPlatform),
            );
          }
          break;
        } catch (error) {
          if (restart >= 3 || !isRecoverableWorkflowError(error) || !isAutoApplyingRef.current) throw error;
          onSaveToast(`Browser interruption detected. Auto-restarting from saved application logs (${restart + 1}/3)...`);
          await new Promise((resolve) => setTimeout(resolve, 1800 * restart));
          if (!isAutoApplyingRef.current) break;
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown automation error';
      console.error(error);
      ErrorLogger.log({
        source: 'AutoApply',
        message,
        stack: error instanceof Error ? error.stack : undefined,
        portal: platformLabel,
        severity: 'CRITICAL',
        resolved: false,
      });
      onSaveToast(`Auto-Apply stopped safely: ${message.slice(0, 160)}. Review the page before retrying.`);
    } finally {
      if (autoApplyRunIdRef.current === runId) {
        await stopEmbeddedModel().catch(() => { });
        isAutoApplyingRef.current = false;
        setIsAutoApplying(false);
      }
    }
  };

  useEffect(() => (): void => {
    // Only actual unmount tears down engines; callback rebinding does not.
    autoApplyEngineRef.current.stop('Browser closed');
    standardFormsEngineRef.current.stop();
    // React's initial cleanup must not cancel the desktop's local AI startup.
    if (isAutoApplyingRef.current || agentActionInFlightRef.current) {
      void stopEmbeddedModel().catch(() => { });
    }
  }, []);

  useEffect(() => subscribeWebLlmState((state) => {
    if (!state.error || state.isLoading || !isAutoApplyingRef.current) return;
    isAutoApplyingRef.current = false;
    autoApplyEngineRef.current.stop(`Local AI unavailable: ${state.error}`);
    standardFormsEngineRef.current.stop();
    setIsAutoApplying(false);
    onSaveToast(`AutoApply paused: ${state.error}`);
  }), [onSaveToast]);

  useEffect(() => {
    actionsRef.current = { handleSearchAndApply, handleAutoFillAndApply };
  });

  // Calculate clean hostname
  let displayHost = 'Portal View';
  try {
    const parsed = new URL(address);
    displayHost = parsed.hostname.replace(/^www\./, '');
  } catch { }

  const isLoginFocus = isAuthLoginUrl(activeUrl);
  const activePlatformSignedIn = isAndroidNativeBrowser ? sessionStatus[selectedPlatform] : undefined;

  const fillLoginContact = useCallback(async (kind: 'email' | 'phone') => {
    const val = ((kind === 'email' ? persona?.email : persona?.phone) || '').trim();
    if (!val) {
      onSaveToast(kind === 'email' ? 'No email saved on your Resume profile yet.' : 'No phone number saved on your Resume profile yet.');
      return;
    }
    const view = webviewRefs.current.get(activeTabIdRef.current);
    if (!view || typeof view.executeJavaScript !== 'function') return;
    const script = `(() => {
      try {
        const val = ${JSON.stringify(val)};
        const kind = ${JSON.stringify(kind)};
        const isVis = (el) => {
          if (!el || el.disabled || el.readOnly) return false;
          const r = el.getBoundingClientRect();
          return r.width > 10 && r.height > 10;
        };
        const inputs = Array.from(document.querySelectorAll('input')).filter(isVis);
        let target = null;
        if (kind === 'email') {
          target = inputs.find((el) => /email|username|session_key|login/i.test((el.type || '') + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.autocomplete || '') + ' ' + (el.placeholder || '')));
          if (!target) target = inputs.find((el) => el.type === 'text' || el.type === 'email');
        } else {
          target = inputs.find((el) => el.type === 'tel' || /phone|mobile|tel/i.test((el.name || '') + ' ' + (el.id || '') + ' ' + (el.autocomplete || '') + ' ' + (el.placeholder || '')));
        }
        if (!target) return false;
        target.focus();
        const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
        if (proto && proto.set) proto.set.call(target, val);
        else target.value = val;
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      } catch { return false; }
    })()`;
    try {
      const filled = await view.executeJavaScript(script);
      onSaveToast(filled ? `✓ Filled ${kind} from your profile` : `Tap the ${kind} box on the page first`);
    } catch {
      onSaveToast(`Could not auto-fill ${kind}`);
    }
  }, [persona?.email, persona?.phone, onSaveToast]);

  return (
    <div className="flex-1 bg-white flex flex-col h-full relative overflow-hidden font-sans">
      <div className="flex-1 bg-white flex flex-col overflow-hidden">

        {/* Persistent in-app tabs keep each application page and login session alive (hidden on mobile during Login Focus Mode for keyboard room). */}
        <div className={`h-10 bg-[#E8EEF5] border-b border-zinc-300/80 px-2 pt-1.5 flex items-end gap-1 shrink-0 overflow-x-auto ${isLoginFocus ? 'max-md:hidden' : ''}`} role="tablist" aria-label="Browser tabs">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={`group min-w-[150px] max-w-[230px] h-8 rounded-t-xl border border-b-0 flex items-center gap-2 pl-3 pr-1 transition-colors ${tab.id === activeTabId
                ? 'bg-[#F1F5F9] border-zinc-300 text-zinc-900'
                : 'bg-transparent border-transparent text-zinc-600 hover:bg-white/60'
                }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeTabId}
                onClick={() => activateTab(tab.id)}
                className="min-w-0 flex-1 flex items-center gap-2 text-left"
                title={tab.title}
              >
                {tab.loading
                  ? <LoaderCircle size={13} className="shrink-0 text-cyan-700 animate-spin" />
                  : tab.error
                    ? <AlertTriangle size={13} className="shrink-0 text-amber-600" />
                    : tab.favicon
                      ? <img src={tab.favicon} alt="" className="h-[13px] w-[13px] shrink-0 rounded-sm" />
                      : <Globe size={13} className="shrink-0 text-cyan-700" />}
                <span className="truncate text-[11px] font-semibold">{tab.title}</span>
              </button>
              <button
                type="button"
                onClick={() => closeTab(tab.id)}
                className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-zinc-200"
                aria-label={`Close ${tab.title}`}
                title="Close tab"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={openNewTab}
            className="mb-1 p-1.5 rounded-lg text-zinc-600 hover:text-zinc-900 hover:bg-white/70 shrink-0"
            aria-label="New browser tab"
            title="New tab"
          >
            <Plus size={16} />
          </button>
        </div>

        {/* High-Tech Cockpit Address & Portal Bar */}
        <div className="bg-[#F1F5F9] border-b border-zinc-200/90 px-2 sm:px-3 py-2 flex items-center justify-between gap-1.5 sm:gap-2.5 shrink-0 shadow-2xs relative">

          {/* Navigation Controls */}
          <div className="flex items-center gap-0.5 sm:gap-1 text-zinc-600">
            <button
              type="button"
              onClick={() => go('goBack')}
              disabled={isAndroidNativeBrowser && tabNavFlags[activeTabId] ? !tabNavFlags[activeTabId].canGoBack : false}
              className="p-1.5 hover:bg-zinc-200 text-zinc-700 rounded-lg transition-colors disabled:opacity-35"
              title="Back"
              aria-label="Back"
            >
              <ArrowLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => go('goForward')}
              disabled={isAndroidNativeBrowser && tabNavFlags[activeTabId] ? !tabNavFlags[activeTabId].canGoForward : false}
              className="p-1.5 hover:bg-zinc-200 text-zinc-700 rounded-lg transition-colors disabled:opacity-35"
              title="Forward"
              aria-label="Forward"
            >
              <ArrowRight size={14} />
            </button>
            <button
              type="button"
              onClick={() => go(activeTab?.loading ? 'stop' : 'reload')}
              className="p-1.5 hover:bg-zinc-200 text-zinc-700 rounded-lg transition-colors"
              title={activeTab?.loading ? 'Stop loading' : 'Reload'}
              aria-label={activeTab?.loading ? 'Stop loading' : 'Reload'}
            >
              {activeTab?.loading ? <X size={14} /> : <RotateCw size={14} />}
            </button>
            <button
              type="button"
              onClick={() => browserCommandsRef.current.home?.()}
              className="p-1.5 hover:bg-zinc-200 text-zinc-700 rounded-lg transition-colors hidden sm:block"
              title="Home"
              aria-label="Home"
            >
              <Home size={14} />
            </button>
          </div>

          {/* Unified URL & Security Indicator */}
          <form onSubmit={navigate} className="flex-1 flex items-center gap-1.5 sm:gap-2 bg-white px-2.5 sm:px-3 py-1.5 rounded-xl border border-zinc-200/90 focus-within:border-cyan-500 shadow-2xs max-w-2xl min-w-0">
            {activeUrl.startsWith('https:')
              ? <Lock size={12} className="text-emerald-600 shrink-0" />
              : <Unlock size={12} className="text-amber-600 shrink-0" />}
            <span className="text-[11px] font-bold text-zinc-400 font-mono hidden sm:inline">{displayHost}</span>
            <input
              ref={addressInputRef}
              value={address}
              inputMode="url"
              enterKeyHint="go"
              onChange={(event) => setAddress(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              className="font-mono text-xs text-zinc-800 bg-transparent w-full outline-none truncate"
              aria-label="Search or enter website address"
              placeholder="Search or enter address"
            />
          </form>

          {/* Portal & Security Badge */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Active Visual Agent Cursor Rig Badge */}
            <div
              onClick={() => {
                if (onNavigateToTab) {
                  onNavigateToTab('profile');
                } else if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('zeroapply_navigate_tab', { detail: { tab: 'profile' } }));
                }
              }}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 bg-gradient-to-r from-sky-50 to-indigo-50/70 text-sky-950 border border-sky-200/90 rounded-xl text-[11px] font-bold shadow-2xs cursor-pointer hover:border-sky-400 hover:bg-sky-100/70 transition-all active:scale-95 group select-none"
              title={`Visual Agent Cursor Studio: ${activePointerOpt.name} + ${activeAvatarOpt.name} (${activeCursorDisplayMode}${activeCursorAvatarScale !== 1 ? `, ${activeCursorAvatarScale.toFixed(1)}x` : ''}) • Click to customize in Cursor Studio`}
            >
              <div className="relative flex items-center justify-center">
                <Sparkles size={12} className="text-sky-600 animate-pulse shrink-0" />
                <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping opacity-75" />
              </div>
              <span className="truncate max-w-[210px] group-hover:text-sky-700">
                {activeCursorDisplayMode === 'cursor'
                  ? activePointerOpt.name
                  : activeCursorDisplayMode === 'avatar'
                    ? activeAvatarOpt.name
                    : `${activePointerOpt.name} + ${activeAvatarOpt.name}`}
              </span>
              <span className="text-[9px] uppercase tracking-wider font-extrabold px-1.5 py-0.2 rounded-md bg-sky-200/60 text-sky-800">
                {activeCursorDisplayMode}
              </span>
              {activeCursorAvatarScale !== 1 && (
                <span className="text-[9px] font-mono font-bold text-sky-600 bg-white/70 px-1 py-0.2 rounded">
                  {activeCursorAvatarScale.toFixed(1)}x
                </span>
              )}
            </div>

            <div className="hidden md:flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200/80 rounded-xl text-[11px] font-bold shadow-2xs">
              <ShieldCheck size={13} className="text-emerald-600" />
              <span>{browserMode === 'agent' ? 'Real Chrome active' : 'In-app browser'}</span>
            </div>

            {isElectron && (
              <button type="button" onClick={() => void openChromeLogin()}
                disabled={isOpeningChromeLogin || isAutoApplying}
                className="rounded-xl border border-cyan-300 bg-cyan-50 px-3 py-1.5 text-xs font-bold text-cyan-900 disabled:opacity-50"
                title="Open this website in installed Google Chrome with your saved Cosmic Apply logins">
                {isOpeningChromeLogin ? 'Opening Chrome…' : 'Open real Chrome'}
              </button>
            )}

            {isAndroidNativeBrowser && isAutoApplying && freezeBrowserOnAutoApply && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border bg-slate-900 text-white border-slate-900"
                title="Browser webpage touch is locked so you can watch AI apply safely (change in Settings → Controls)"
              >
                <Lock size={10} />
                Frozen
              </span>
            )}

            {isAndroidNativeBrowser && typeof activePlatformSignedIn === 'boolean' && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border ${activePlatformSignedIn
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                title={activePlatformSignedIn ? 'Active login session detected in browser cookies' : 'Sign in to enable AutoApply on this portal'}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${activePlatformSignedIn ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span className="max-sm:hidden">{activePlatformSignedIn ? 'Logged in' : 'Sign in'}</span>
              </span>
            )}

            <select
              value={selectedPlatform}
              onChange={(event) => selectPlatform(event.target.value as (typeof PLATFORMS)[number]['id'])}
              className="bg-white border border-zinc-200/90 rounded-xl px-2 sm:px-2.5 py-1.5 text-[11.5px] sm:text-xs font-bold text-zinc-800 outline-none focus:border-cyan-500 cursor-pointer shadow-2xs max-w-[118px] sm:max-w-none"
              aria-label="Job platform"
            >
              {PLATFORMS.map((platform) => (
                <option key={platform.id} value={platform.id}>
                  {sessionStatus[platform.id] ? `${platform.label} ✓` : platform.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={openFind}
              className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900 hidden sm:block"
              title="Find in page (Ctrl+F)"
              aria-label="Find in page"
            >
              <Search size={15} />
            </button>

            <div className="hidden md:flex items-center gap-0.5 border-l border-zinc-200/80 pl-1">
              <button
                type="button"
                onClick={() => scrollActivePage(-380)}
                className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900 transition-colors"
                title="Scroll page up"
                aria-label="Scroll page up"
              >
                <ChevronUp size={15} />
              </button>
              <button
                type="button"
                onClick={() => scrollActivePage(380)}
                className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900 transition-colors"
                title="Scroll page down"
                aria-label="Scroll page down"
              >
                <ChevronDown size={15} />
              </button>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setBrowserMenuOpen((open) => !open)}
                className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900"
                title="Browser menu"
                aria-label="Browser menu"
                aria-expanded={browserMenuOpen}
              >
                <MoreVertical size={16} />
              </button>
              {browserMenuOpen && (
                <div className="absolute right-0 top-9 z-50 w-60 max-h-[68vh] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1.5 text-xs text-zinc-800 shadow-xl" role="menu">
                  <button type="button" onClick={() => { openNewTab(); setBrowserMenuOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100">New tab <span className="hidden md:inline float-right text-zinc-400">Ctrl+T</span></button>
                  <button type="button" onClick={() => { duplicateActiveTab(); setBrowserMenuOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100">Duplicate tab</button>
                  <button type="button" onClick={() => { reopenClosedTab(); setBrowserMenuOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100">Reopen closed tab <span className="hidden md:inline float-right text-zinc-400">Ctrl+Shift+T</span></button>
                  <div className="my-1 border-t border-zinc-100" />
                  <button type="button" onClick={() => { scrollActivePage('top'); setBrowserMenuOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100">Scroll to top</button>
                  <button type="button" onClick={() => { scrollActivePage('bottom'); setBrowserMenuOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100">Scroll to bottom</button>
                  <div className="my-1 border-t border-zinc-100" />
                  <button type="button" onClick={openFind} className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100">Find in page <span className="hidden md:inline float-right text-zinc-400">Ctrl+F</span></button>
                  <button type="button" onClick={() => { void printActivePage(); setBrowserMenuOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100">Print <span className="hidden md:inline float-right text-zinc-400">Ctrl+P</span></button>
                  <div className="my-1 border-t border-zinc-100" />
                  <div className="flex items-center justify-between gap-2 rounded-lg px-3 py-1.5">
                    <span>Zoom</span>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => changeZoom(-0.1)} className="rounded-md p-1 hover:bg-zinc-100" aria-label="Zoom out"><ZoomOut size={14} /></button>
                      <button type="button" onClick={() => changeZoom('reset')} className="min-w-11 rounded-md px-1 py-1 text-center hover:bg-zinc-100">{Math.round((activeTab?.zoomFactor || 1) * 100)}%</button>
                      <button type="button" onClick={() => changeZoom(0.1)} className="rounded-md p-1 hover:bg-zinc-100" aria-label="Zoom in"><ZoomIn size={14} /></button>
                    </div>
                  </div>
                  <div className="my-1 border-t border-zinc-100" />
                  <button
                    type="button"
                    onClick={() => {
                      const curUrl = activeTab?.url || address;
                      if (!curUrl) return;
                      const exists = bookmarks.some((b) => b.url === curUrl);
                      const next = exists
                        ? bookmarks.filter((b) => b.url !== curUrl)
                        : [{ url: curUrl, title: activeTab?.title || curUrl, savedAt: Date.now() }, ...bookmarks].slice(0, 60);
                      setBookmarks(next);
                      try { localStorage.setItem('zeroapply_browser_bookmarks_v1', JSON.stringify(next)); } catch { }
                      setBrowserMenuOpen(false);
                    }}
                    className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                  >
                    <span className="flex items-center gap-2"><Bookmark size={14} className={bookmarks.some((b) => b.url === (activeTab?.url || address)) ? 'text-amber-500 fill-amber-500' : 'text-zinc-500'} />{bookmarks.some((b) => b.url === (activeTab?.url || address)) ? 'Remove bookmark' : 'Bookmark this page'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setBrowserMenuOpen(false); setHistoryOpen(false); setBookmarksOpen(true); }}
                    className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                  >
                    <span className="flex items-center gap-2"><Bookmark size={14} className="text-zinc-500" />Bookmarks</span>
                    <span className="text-[10px] font-mono text-zinc-400">{bookmarks.length}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setBrowserMenuOpen(false); setBookmarksOpen(false); setHistoryOpen(true); }}
                    className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                  >
                    <span className="flex items-center gap-2"><History size={14} className="text-zinc-500" />History</span>
                    <span className="text-[10px] font-mono text-zinc-400">{browserHistory.length}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const curUrl = activeTab?.url || address;
                      if (curUrl && navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(curUrl).catch(() => { });
                      }
                      setCopiedUrl(true);
                      setTimeout(() => setCopiedUrl(false), 1500);
                      setBrowserMenuOpen(false);
                    }}
                    className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                  >
                    <span className="flex items-center gap-2">{copiedUrl ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} className="text-zinc-500" />}{copiedUrl ? 'Copied link' : 'Copy page URL'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const curUrl = activeTab?.url || address;
                      const curTitle = activeTab?.title || '';
                      setBrowserMenuOpen(false);
                      if (isAndroidNativeBrowser) {
                        const plugin = getNativeBrowserPlugin();
                        if (plugin?.shareUrl && activeTab?.id) {
                          void plugin.shareUrl({ tabId: activeTab.id, url: curUrl, title: curTitle }).catch(() => { });
                          return;
                        }
                      }
                      if (curUrl && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                        void navigator.share({ title: curTitle, url: curUrl }).catch(() => { });
                      } else if (curUrl && navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(curUrl).catch(() => { });
                        onSaveToast('Page link copied');
                      }
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                  >
                    <Share2 size={14} className="text-zinc-500" />Share page
                  </button>
                  {isAndroidNativeBrowser && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !desktopMode;
                          setDesktopMode(next);
                          const plugin = getNativeBrowserPlugin();
                          if (plugin?.setDesktopMode && activeTab?.id) {
                            void plugin.setDesktopMode({ tabId: activeTab.id, desktop: next }).catch(() => { });
                          }
                          setBrowserMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                      >
                        <span className="flex items-center gap-2">{desktopMode ? <Monitor size={14} className="text-cyan-600" /> : <Smartphone size={14} className="text-zinc-500" />}Site view</span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-mono">
                          {desktopMode ? 'DESKTOP' : 'MOBILE'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const targetUrl = sessionStatus.google
                            ? 'https://accounts.google.com/AccountChooser?continue=https://www.google.com'
                            : 'https://accounts.google.com/ServiceLogin?continue=https://www.google.com';
                          navigate(targetUrl);
                          setBrowserMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                      >
                        <span className="flex items-center gap-2"><ShieldCheck size={14} className={sessionStatus.google ? 'text-emerald-600' : 'text-blue-600'} />Google Account</span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded font-mono ${sessionStatus.google ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'}`}>
                          {sessionStatus.google ? 'SIGNED IN ✓' : 'SIGN IN'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const plugin = getNativeBrowserPlugin();
                          if (plugin?.openExternal && activeTab?.id) {
                            void plugin.openExternal({ tabId: activeTab.id, url: activeTab.url || address }).catch(() => { });
                          }
                          setBrowserMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-zinc-100"
                      >
                        <ExternalLink size={14} className="text-zinc-500" />Open in Chrome
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const plugin = getNativeBrowserPlugin();
                          if (plugin?.clearCookies && activeTab?.id) {
                            setSessionStatus({});
                            void plugin.clearCookies({ tabId: activeTab.id, reload: true })
                              .then(() => refreshSessionStatus())
                              .catch(() => { });
                          }
                          setBrowserMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 size={14} />Clear cookies &amp; site data
                      </button>
                    </>
                  )}
                  <div className="my-1 border-t border-zinc-100" />
                  <button
                    type="button"
                    onClick={() => {
                      const next = !controlBarVisible;
                      setControlBarVisible(next);
                      const current = loadStoredSettings();
                      saveStoredSettings({ ...current, agentControlBarVisible: next });
                      setBrowserMenuOpen(false);
                    }}
                    className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100 cursor-pointer"
                  >
                    <span>Agent Control Bar</span>
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded font-mono ${controlBarVisible ? 'bg-cyan-100 text-cyan-800' : 'bg-zinc-100 text-zinc-500'
                      }`}>
                      {controlBarVisible ? 'VISIBLE' : 'HIDDEN'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Agent Cockpit Command Bar */}
        {activeTab?.loading && (
          <div className="h-[2px] w-full bg-zinc-200/80 overflow-hidden shrink-0">
            <div
              className="h-full bg-cyan-600 transition-all duration-200"
              style={{ width: `${Math.max(12, tabProgressMap[activeTabId] || 20)}%` }}
            />
          </div>
        )}
        {controlBarVisible && (
          <AgentControlBar
            agentState={agentContext.currentState}
            detectedCount={agentContext.detectedFieldsCount || 0}
            filledCount={agentContext.filledFieldsCount || 0}
            selectedPlatform={selectedPlatform}
            onSelectPlatform={(p) => selectPlatform(p)}
            browserMode={isAndroidNativeBrowser ? 'own' : browserMode}
            onSelectBrowserMode={!isAndroidNativeBrowser ? handleSelectBrowserMode : undefined}
            onRunAutofill={handleRunAutofill}
            onRunStep={handleRunStep}
            onSearchAndApply={handleSearchAndApply}
            onAutoFillAndApply={() => { void handleAutoFillAndApply(); }}
            isAutoApplying={isAutoApplying}
            isAdvancing={isAdvancing}
            batchLimit={persona?.applicationLimit ?? 5}
          />
        )}

        {automationStatus && (
          <div role="status" aria-live="polite" className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950">
            {automationStatus}
          </div>
        )}
        <AutomationRecoveryPanel persona={persona} jobUrl={activeUrl} running={isAutoApplying} onResume={async () => {
          const view = webviewRefs.current.get(activeTabIdRef.current);
          const liveUrl = view?.getURL?.();
          if (!liveUrl || canonicalJobUrl(liveUrl) !== canonicalJobUrl(activeUrl)) throw new Error('The application tab changed. Open the original application before resuming.');
          await handleAutoFillAndApply(true);
        }} />

        {/* Smart Sign-In Focus Assist Banner */}
        {isLoginFocus && (
          <div className="bg-amber-50/95 border-b border-amber-200 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-amber-950 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold shrink-0">🔐 Sign-in:</span>
              <span className="truncate text-amber-900">
                {isAndroidNativeBrowser ? 'Tap autofill or quick-fill below' : 'Log in above, then tap Fill & Apply.'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {persona?.email && (
                <button
                  type="button"
                  onClick={() => void fillLoginContact('email')}
                  className="rounded-lg bg-white border border-amber-300 px-2 py-0.5 font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
                >
                  Fill Email
                </button>
              )}
              {persona?.phone && (
                <button
                  type="button"
                  onClick={() => void fillLoginContact('phone')}
                  className="rounded-lg bg-white border border-amber-300 px-2 py-0.5 font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
                >
                  Fill Phone
                </button>
              )}
              {savedReturnJobUrl && (
                <button
                  type="button"
                  onClick={() => {
                    const view = webviewRefs.current.get(activeTabIdRef.current);
                    if (view && typeof view.loadURL === 'function') void view.loadURL(savedReturnJobUrl);
                  }}
                  className="rounded-lg bg-emerald-600 px-2 py-0.5 font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  Back to Jobs
                </button>
              )}
              {isAndroidNativeBrowser && !activeUrl.toLowerCase().includes('accounts.google.') && (
                <button
                  type="button"
                  onClick={() => navigate(
                    sessionStatus.google
                      ? 'https://accounts.google.com/AccountChooser?continue=https://www.google.com'
                      : 'https://accounts.google.com/ServiceLogin?continue=https://www.google.com'
                  )}
                  className={`rounded-lg border px-2 py-0.5 font-semibold cursor-pointer ${
                    sessionStatus.google
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                      : 'bg-white border-blue-300 text-blue-800 hover:bg-blue-50'
                  }`}
                  title={sessionStatus.google ? 'Google account signed in inside browser — Continue with Google works across websites' : 'Sign into Google once in the APK browser so Continue with Google works across any website'}
                >
                  {sessionStatus.google ? 'Google ✓' : 'Sign in Google'}
                </button>
              )}
              {isElectron && (
                <button
                  type="button"
                  onClick={() => void openChromeLogin()}
                  disabled={isOpeningChromeLogin || isAutoApplying}
                  className="rounded border border-amber-300 px-2 py-0.5 font-semibold disabled:opacity-50"
                  title="Use a persistent Chrome profile when a website does not support embedded sign-in"
                >
                  {isOpeningChromeLogin ? 'Opening Chrome…' : 'Sign in with Chrome'}
                </button>
              )}
              {selectedPlatform === 'linkedin' && (
                <button
                  type="button"
                  onClick={openLinkedInSignup}
                  className="text-amber-800 underline hover:text-amber-950 font-semibold cursor-pointer px-1"
                >
                  Create Account
                </button>
              )}
            </div>
          </div>
        )}

        {/* Find in Page Bar (positioned above webview so native Android WebView never covers it) */}
        {findOpen && (
          <form
            className="shrink-0 flex items-center gap-1.5 border-b border-zinc-200 bg-white px-3 py-1.5"
            onSubmit={(event) => { event.preventDefault(); findNext(true); }}
          >
            <Search size={14} className="text-zinc-400 shrink-0" />
            <input
              ref={findInputRef}
              value={findQuery}
              onChange={(event) => setFindQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') closeFind();
                if (event.key === 'Enter') { event.preventDefault(); findNext(!event.shiftKey); }
              }}
              className="flex-1 min-w-0 bg-transparent px-1 py-1 text-xs text-zinc-800 outline-none"
              placeholder="Find in page"
              aria-label="Find in page"
            />
            <span className="min-w-10 text-center text-[10px] font-mono text-zinc-500">{findResult.total ? `${findResult.active}/${findResult.total}` : '0/0'}</span>
            <button type="button" onClick={() => findNext(false)} className="rounded-md p-1 hover:bg-zinc-100" aria-label="Previous match"><ChevronUp size={14} /></button>
            <button type="button" onClick={() => findNext(true)} className="rounded-md p-1 hover:bg-zinc-100" aria-label="Next match"><ChevronDown size={14} /></button>
            <button type="button" onClick={closeFind} className="rounded-md p-1 hover:bg-zinc-100" aria-label="Close find"><X size={14} /></button>
          </form>
        )}

        {/* Bookmarks / History Drawer */}
        {(bookmarksOpen || historyOpen) && (
          <div className="shrink-0 max-h-72 overflow-y-auto border-b border-zinc-200 bg-white/95 p-3 shadow-sm z-40">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                {bookmarksOpen ? <Bookmark size={14} className="text-amber-500" /> : <History size={14} className="text-cyan-600" />}
                {bookmarksOpen ? 'Bookmarks' : 'Browsing History'}
              </span>
              <div className="flex items-center gap-2">
                {historyOpen && browserHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setBrowserHistory([]);
                      try { localStorage.removeItem('zeroapply_browser_history_v1'); } catch { }
                    }}
                    className="text-[11px] font-semibold text-rose-600 hover:underline"
                  >
                    Clear history
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setBookmarksOpen(false); setHistoryOpen(false); }}
                  className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100"
                  aria-label="Close panel"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            {bookmarksOpen ? (
              bookmarks.length === 0 ? (
                <p className="text-xs text-zinc-500 py-3 text-center">No bookmarks yet. Open ⋮ → Bookmark this page.</p>
              ) : (
                <div className="space-y-1">
                  {bookmarks.map((b) => (
                    <div key={b.url} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-zinc-100">
                      <button
                        type="button"
                        onClick={() => {
                          navigateToUrl(b.url);
                          setBookmarksOpen(false);
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-xs font-semibold text-zinc-800 truncate">{b.title || b.url}</div>
                        <div className="text-[10px] text-zinc-400 truncate">{b.url}</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = bookmarks.filter((item) => item.url !== b.url);
                          setBookmarks(next);
                          try { localStorage.setItem('zeroapply_browser_bookmarks_v1', JSON.stringify(next)); } catch { }
                        }}
                        className="p-1 text-zinc-400 hover:text-rose-600"
                        aria-label="Remove bookmark"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : browserHistory.length === 0 ? (
              <p className="text-xs text-zinc-500 py-3 text-center">No browsing history yet.</p>
            ) : (
              <div className="space-y-1">
                {browserHistory.map((h) => (
                  <button
                    key={`${h.url}-${h.visitedAt}`}
                    type="button"
                    onClick={() => {
                      navigateToUrl(h.url);
                      setHistoryOpen(false);
                    }}
                    className="w-full flex flex-col rounded-lg px-2 py-1.5 text-left hover:bg-zinc-100"
                  >
                    <span className="text-xs font-semibold text-zinc-800 truncate">{h.title || h.url}</span>
                    <span className="text-[10px] text-zinc-400 truncate">{h.url}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Webview Content */}
        <div className="flex-1 bg-white min-h-0 relative overflow-hidden">
          {/* Real-time God-Level Agent HUD Overlay */}

          {isElectron ? (
            tabs.map((tab) => (
              <BrowserWebview
                key={tab.id}
                tab={tab}
                active={tab.id === activeTabId}
                onReady={registerWebview}
                onNavigate={handleWebviewNavigate}
                onTitle={handleWebviewTitle}
                onLoading={handleWebviewLoading}
                onError={handleWebviewError}
                onFavicon={handleWebviewFavicon}
                onFound={handleFindResult}
                onIpcMessage={handleWebviewIpc}
                onNewWindow={handleNewWindow}
              />
            ))
          ) : isAndroidNativeBrowser ? (
            tabs.map((tab) => (
              <AndroidNativeWebView
                key={tab.id}
                tab={tab}
                active={tab.id === activeTab?.id}
                browserTabVisible={browserTabVisible && !browserMenuOpen && !bookmarksOpen && !historyOpen}
                onReady={registerWebview}
                onNavigate={handleWebviewNavigate}
                onTitle={handleWebviewTitle}
                onLoading={handleWebviewLoading}
                onProgress={(id, pct) => setTabProgressMap((prev) => (prev[id] === pct ? prev : { ...prev, [id]: pct }))}
                onNavFlags={(id, flags) => setTabNavFlags((prev) => ({ ...prev, [id]: flags }))}
                onError={handleWebviewError}
                onFound={handleFindResult}
                onNewWindow={handleNewWindow}
              />
            ))
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center p-8 text-zinc-600 bg-zinc-50/50">
              <div className="w-14 h-14 rounded-2xl bg-cyan-100/60 text-cyan-600 flex items-center justify-center mb-4 ambient-shadow">
                <Globe size={32} />
              </div>
              <h2 className="font-bold text-lg text-zinc-900 tracking-tight flex items-center gap-2">
                <Sparkles size={18} className="text-cyan-600" />
                <span>{PLATFORMS.find(p => p.id === selectedPlatform)?.label || 'Job Portal'} Live Access</span>
              </h2>
              <p className="text-sm text-zinc-500 mt-1 max-w-md">
                In Web Browser mode. Launch directly or open in Electron desktop container for embedded sign-in persistence.
              </p>

              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <a
                  href={activeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-5 py-2.5 bg-black text-white rounded-xl font-bold text-xs flex items-center gap-2 hover:bg-zinc-800 transition-all shadow-md hover:scale-105"
                >
                  <ExternalLink size={15} />
                  <span>Open {PLATFORMS.find(p => p.id === selectedPlatform)?.label} ↗</span>
                </a>
                {selectedPlatform === 'linkedin' && (
                  <a
                    href={LINKEDIN_SIGNUP_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="px-5 py-2.5 bg-white border border-zinc-300 text-zinc-800 rounded-xl font-bold text-xs flex items-center gap-2 hover:bg-zinc-100 transition-all"
                  >
                    <ExternalLink size={15} />
                    <span>Create LinkedIn account</span>
                  </a>
                )}
              </div>

              <div className="mt-8 border border-zinc-200 bg-white rounded-xl p-4 max-w-md w-full text-left space-y-2 text-xs ambient-shadow">
                <span className="font-mono font-bold text-zinc-700 block uppercase">Quick Launch Portals:</span>
                <div className="flex flex-wrap gap-2 pt-1">
                  {PLATFORMS.map((p) => (
                    <a
                      key={p.id}
                      href={p.loginUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 bg-zinc-100 hover:bg-cyan-50 hover:text-cyan-700 hover:border-cyan-300 border border-zinc-200 rounded-lg text-zinc-700 font-semibold transition-all flex items-center gap-1"
                    >
                      <span>{p.label}</span>
                      <ExternalLink size={11} />
                    </a>
                  ))}
                </div>
              </div>
            </div>
          )}
          {(isElectron || isAndroidNativeBrowser) && activeTab?.loading && (
            <div className="absolute left-0 right-0 top-0 z-20 h-0.5 overflow-hidden bg-cyan-100" aria-label="Page loading">
              <div className="h-full w-1/3 bg-cyan-500 animate-pulse" />
            </div>
          )}
          {isElectron && activeTab?.accessBlocked && !activeTab.error && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white p-8 text-center">
              <div className="max-w-md rounded-2xl border border-zinc-200 bg-zinc-50 p-6 shadow-sm">
                <ShieldCheck size={30} className="mx-auto text-zinc-600" />
                <h2 className="mt-3 text-lg font-bold text-zinc-900">This website blocked the in-app browser</h2>
                <p className="mt-2 text-sm text-zinc-600">Continue in installed Google Chrome to check access and sign in. Chrome keeps its own saved browser session.</p>
                {browserMode === 'agent' && <p className="mt-2 text-sm text-zinc-600">Real Chrome is selected. This preview still shows the separate in-app browser.</p>}
                <button type="button" onClick={() => void openChromeLogin()}
                  disabled={isOpeningChromeLogin || isAutoApplying}
                  className="mt-5 rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {isOpeningChromeLogin ? 'Opening Chrome…' : 'Continue in real Chrome'}
                </button>
              </div>
            </div>
          )}
          {(isElectron || isAndroidNativeBrowser) && activeTab?.error && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white p-8 text-center">
              <div className="max-w-md rounded-2xl border border-amber-200 bg-amber-50 p-6 shadow-lg">
                <AlertTriangle size={30} className="mx-auto text-amber-600" />
                <h2 className="mt-3 text-lg font-bold text-zinc-900">This page could not finish loading</h2>
                <p className="mt-2 text-sm text-zinc-600">{activeTab.error}</p>
                <div className="mt-5 flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => go('reload')}
                    className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-bold text-white hover:bg-zinc-700"
                  >
                    Retry page
                  </button>
                  <button
                    type="button"
                    onClick={() => go('goBack')}
                    className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-xs font-bold text-zinc-800 hover:bg-zinc-100"
                  >
                    Go back
                  </button>
                </div>
              </div>
            </div>
          )}
          {isElectron && selectedPlatform === 'linkedin' && activeUrl.includes('linkedin.com/login') && (
            <div className="absolute bottom-4 right-4 z-10">
              <button
                type="button"
                onClick={openLinkedInSignup}
                className="rounded-lg bg-white/95 border border-zinc-300 px-3 py-2 text-xs font-semibold text-zinc-800 shadow-md hover:bg-zinc-50"
              >
                New to LinkedIn? Create an account
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
