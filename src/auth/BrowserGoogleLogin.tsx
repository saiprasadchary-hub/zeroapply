import { useCallback, useEffect, useState } from 'react';
import {
  browserSessionPersistence,
  getRedirectResult,
  GoogleAuthProvider,
  inMemoryPersistence,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import { auth } from '../services/firebase/firebaseConfig';
import { getFriendlyAuthErrorMessage } from './authPolicy';
import logo from '../assets/logo.png';

interface AuthHandoff {
  state: string;
  callback: string;
  isMobile: boolean;
}

const MOBILE_HANDOFF_KEY = 'zeroapply_mobile_google_handoff';

function parseValidHandoff(state: string, callbackRaw: string, isMobile: boolean): AuthHandoff | null {
  try {
    const callback = new URL(callbackRaw);
    if (
      !/^[a-f0-9]{64}$/.test(state) ||
      callback.protocol !== 'http:' ||
      callback.hostname !== 'localhost' ||
      !callback.port ||
      callback.pathname !== '/complete' ||
      callback.username ||
      callback.password ||
      callback.search ||
      callback.hash
    ) {
      return null;
    }
    return { state, callback: callback.href, isMobile };
  } catch {
    return null;
  }
}

function getHandoff(): AuthHandoff | null {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const state = params.get('state') ?? '';
  const callbackRaw = params.get('callback') ?? '';
  const isMobile = params.get('mobile') === '1';
  const fromHash = parseValidHandoff(state, callbackRaw, isMobile);
  if (fromHash) {
    if (fromHash.isMobile) {
      try {
        sessionStorage.setItem(MOBILE_HANDOFF_KEY, JSON.stringify(fromHash));
      } catch {}
    }
    return fromHash;
  }
  try {
    const saved = sessionStorage.getItem(MOBILE_HANDOFF_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as Partial<AuthHandoff>;
    return parseValidHandoff(parsed.state ?? '', parsed.callback ?? '', Boolean(parsed.isMobile));
  } catch {
    return null;
  }
}

function buildIntentUrl(deepLink: string): string {
  const queryIdx = deepLink.indexOf('?');
  const query = queryIdx >= 0 ? deepLink.slice(queryIdx) : '';
  return `intent://auth${query}#Intent;scheme=zeroapply;package=com.zeroapply.app;end`;
}

export function BrowserGoogleLogin(): React.JSX.Element {
  const [handoff] = useState(getHandoff);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [mobileReturnUrl, setMobileReturnUrl] = useState('zeroapply://auth');
  const [error, setError] = useState('');

  const completeMobileHandoff = useCallback(async (activeHandoff: AuthHandoff, idToken: string): Promise<void> => {
    const deepLink = `zeroapply://auth?state=${encodeURIComponent(activeHandoff.state)}&idToken=${encodeURIComponent(idToken)}`;
    const intentUrl = buildIntentUrl(deepLink);
    setMobileReturnUrl(deepLink);
    try {
      sessionStorage.removeItem(MOBILE_HANDOFF_KEY);
      sessionStorage.removeItem(`zeroapply_redirect_${activeHandoff.state}`);
    } catch {}
    history.replaceState(null, '', window.location.pathname + window.location.search);
    setComplete(true);

    // Send via Chrome foreground intent:// first so Android brings Cosmic Apply directly to front (100% foreground privilege),
    // and also fire localhost callback as silent fallback.
    void fetch(activeHandoff.callback, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: activeHandoff.state, idToken }),
      signal: AbortSignal.timeout(2500),
      credentials: 'omit',
      keepalive: true,
    }).catch(() => {});

    await signOut(auth).catch(() => {});
    window.location.replace(intentUrl);
    window.setTimeout(() => {
      window.location.href = deepLink;
    }, 350);
  }, []);

  useEffect(() => {
    if (!handoff?.isMobile) return;

    // Ensure mobile redirect runs on Firebase's authDomain (zero-apply.firebaseapp.com)
    // so third-party storage partitioning in Android Chrome never breaks signInWithRedirect.
    if (window.location.hostname === 'zero-apply.web.app' && window.location.hash.includes('state=')) {
      window.location.replace(`https://zero-apply.firebaseapp.com/?desktop-google-login=1${window.location.hash}`);
      return;
    }

    let cancelled = false;
    const handleMobileRedirect = async () => {
      setBusy(true);
      try {
        await setPersistence(auth, browserSessionPersistence);
        const redirectRes = await getRedirectResult(auth).catch(() => null);
        if (cancelled) return;
        if (redirectRes) {
          const credential = GoogleAuthProvider.credentialFromResult(redirectRes);
          if (!credential?.idToken) {
            throw new Error('Google did not return a sign-in credential. Please try again.');
          }
          await completeMobileHandoff(handoff, credential.idToken);
          return;
        }

        const redirectFlag = `zeroapply_redirect_${handoff.state}`;
        const alreadyRedirected = sessionStorage.getItem(redirectFlag) === '1';
        if (!alreadyRedirected) {
          sessionStorage.setItem(redirectFlag, '1');
          const provider = new GoogleAuthProvider();
          provider.setCustomParameters({ prompt: 'select_account' });
          await signInWithRedirect(auth, provider);
          return;
        }
      } catch (cause: unknown) {
        if (!cancelled) {
          setError(
            cause && typeof cause === 'object' && 'code' in cause
              ? getFriendlyAuthErrorMessage(cause)
              : cause instanceof Error
                ? cause.message
                : 'Sign-in failed. Please try again.'
          );
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    };

    void handleMobileRedirect();
    return () => {
      cancelled = true;
    };
  }, [handoff, completeMobileHandoff]);

  const signIn = async (): Promise<void> => {
    if (!handoff || busy) return;
    setBusy(true);
    setError('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      if (handoff.isMobile) {
        await setPersistence(auth, browserSessionPersistence);
        try {
          const result = await signInWithPopup(auth, provider);
          const credential = GoogleAuthProvider.credentialFromResult(result);
          if (!credential?.idToken) throw new Error('Google did not return a sign-in credential. Please try again.');
          await completeMobileHandoff(handoff, credential.idToken);
          return;
        } catch {
          await signInWithRedirect(auth, provider);
          return;
        }
      }

      await setPersistence(auth, inMemoryPersistence);
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.idToken) throw new Error('Google did not return a sign-in credential. Please try again.');
      const response = await fetch(handoff.callback, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: handoff.state, idToken: credential.idToken }),
        signal: AbortSignal.timeout(10000),
        credentials: 'omit',
      });
      if (!response.ok) throw new Error('This sign-in request has expired. Start again in Cosmic Apply.');
      history.replaceState(null, '', window.location.pathname + window.location.search);
      setComplete(true);
    } catch (cause: unknown) {
      setError(cause instanceof TypeError
        ? 'Could not reach Cosmic Apply. Keep the app open and try signing in again.'
        : cause && typeof cause === 'object' && 'code' in cause
          ? getFriendlyAuthErrorMessage(cause)
          : cause instanceof Error ? cause.message : 'Sign-in failed. Please try again.');
    } finally {
      await signOut(auth).catch(() => {});
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-zinc-50 p-6">
      <section className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-sm">
        <img src={logo} alt="Cosmic Apply" className="mx-auto mb-5 h-12 w-12 object-contain" />
        <h1 className="text-2xl font-bold text-zinc-900">
          {complete ? 'Return to Cosmic Apply' : handoff?.isMobile && busy ? 'Opening Google Sign-In…' : 'Sign in to Cosmic Apply'}
        </h1>
        <p className="mt-3 text-sm text-zinc-600" aria-live="polite">
          {complete
            ? 'Your Google sign-in succeeded. Returning to Cosmic Apply automatically…'
            : handoff?.isMobile && busy
              ? 'Redirecting straight to your Google account. You will return automatically once signed in.'
              : handoff
                ? 'Continue with your Google account. Cosmic Apply will bring you back automatically.'
                : 'This sign-in link is invalid. Start sign-in from the Cosmic Apply app.'}
        </p>
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
        {complete && handoff?.isMobile && (
          <a href={buildIntentUrl(mobileReturnUrl)}
            className="mt-5 inline-block w-full rounded-xl bg-zinc-900 px-4 py-3 font-semibold text-white">
            Return to Cosmic Apply App
          </a>
        )}
        {!complete && handoff && (
          <button type="button" onClick={() => void signIn()} disabled={busy}
            className="mt-6 w-full rounded-xl bg-zinc-900 px-4 py-3 font-semibold text-white disabled:opacity-60">
            {busy ? 'Completing sign-in…' : 'Continue with Google'}
          </button>
        )}
      </section>
    </main>
  );
}
