import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('NativeBrowserPlugin supports universal Continue with Google OAuth flows in APK browser', () => {
  const java = fs.readFileSync('android/app/src/main/java/com/zeroapply/app/NativeBrowserPlugin.java', 'utf8');
  const mainActivity = fs.readFileSync('android/app/src/main/java/com/zeroapply/app/MainActivity.java', 'utf8');
  const browserTsx = fs.readFileSync('AgentBrowser/AgentBrowser.tsx', 'utf8');

  // Shared cookies enabled at startup and third-party cookies allowed on tabs & popups
  assert.match(mainActivity, /CookieManager\.getInstance\(\)\.setAcceptCookie\(true\)/);
  assert.match(java, /cookieManager\.setAcceptThirdPartyCookies\(wv,\s*true\)/);

  // WebView identity strips "; wv" and X-Requested-With
  assert.match(java, /setRequestedWithHeaderOriginAllowList\(settings,\s*Collections\.emptySet\(\)\)/);
  assert.match(java, /replaceAll\(";\\\\s\*wv\\\\\)"/);

  // OAuth callbacks are never canceled/restarted via view.loadUrl
  assert.match(java, /isOAuthRedirectOrCallback/);
  assert.match(java, /if\s*\(isOAuthRedirectOrCallback\)\s*\{\s*[\s\S]*?return false;/);

  // Common OAuth endpoints stay in popup dialog with window.opener + keyboard resize + COOP parent reload fallback
  for (const token of ['accounts.google.', 'auth0.com', 'supabase.co/auth', 'connect/google', '__/auth/']) {
    assert.ok(java.includes(token), `isOAuthFlowUrl must cover ${token}`);
  }
  assert.match(java, /SOFT_INPUT_ADJUST_RESIZE/);
  assert.match(java, /visitedAuthProvider\[0\]\s*&&\s*!closedByPageJs\[0\]/);

  // Google session cookie check exposed to UI
  assert.match(java, /ret\.put\("google",\s*hasAnyCookie/);
  assert.match(browserTsx, /sessionStatus\.google/);
});
