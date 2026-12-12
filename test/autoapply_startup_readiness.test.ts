import assert from 'node:assert/strict';
import vm from 'node:vm';
import { AUTO_APPLY_STARTUP_SCRIPT, matchesStartupDestination, waitForAutoApplyPage } from '../src/agent/navigation/autoApplyStartup';
import type { WebviewTarget } from '../src/agent/domScanner/injectedScanner';

const target = 'https://www.linkedin.com/jobs/search/?keywords=python';
assert.equal(matchesStartupDestination(target + '&currentJobId=42', target), true);
assert.equal(matchesStartupDestination(target.replace('python', 'java'), target), false);
assert.equal(matchesStartupDestination('https://www.linkedin.com.attacker.example/jobs/search/?keywords=python', target), false);
assert.equal(matchesStartupDestination('https://www.linkedin.com/login', target), false);
assert.equal(matchesStartupDestination('https://www.linkedin.com/jobs/view/4459475901/', target), false);
assert.equal(matchesStartupDestination('https://www.linkedin.com/jobs/search-results/?keywords=python&currentJobId=42', target), true);
assert.equal(matchesStartupDestination('https://www.linkedin.com/jobs/search-results/', target), false);
const docState = vm.runInNewContext(AUTO_APPLY_STARTUP_SCRIPT, {
  location: { href: target, pathname: '/jobs/search/' },
  document: { readyState: 'interactive', title: 'Jobs', querySelector: () => null },
});
assert.equal(docState.ready, true);
let probes = 0;
const readyView: WebviewTarget = { executeJavaScript: async <T>(): Promise<T> => { probes++; return docState as T; } };
assert.equal(await waitForAutoApplyPage(() => readyView, target, () => true, () => {}), readyView);
assert.equal(probes, 1, 'A ready page must start from the first probe');
let active = true;
let loginMessages = 0;
const loginView: WebviewTarget = { executeJavaScript: async <T>(): Promise<T> => ({ ...docState, url: 'https://www.linkedin.com/login', loginRequired: true }) as T };
assert.equal(await waitForAutoApplyPage(() => loginView, target, () => active, () => { loginMessages++; active = false; }), null);
assert.equal(loginMessages, 1);
let release: ((value: unknown) => void) | undefined;
active = true;
const delayedView: WebviewTarget = { executeJavaScript: <T>(): Promise<T> => new Promise<T>((resolve) => { release = resolve as (value: unknown) => void; }) };
const pending = waitForAutoApplyPage(() => delayedView, target, () => active, () => {});
active = false;
release?.(docState);
assert.equal(await pending, null, 'Stopping during readiness must never start an engine');
await assert.rejects(waitForAutoApplyPage(() => undefined, target, () => true, () => {}, 1), /not ready/);
const blockedView: WebviewTarget = { executeJavaScript: async <T>(): Promise<T> => ({ ...docState, blocked: true }) as T };
await assert.rejects(waitForAutoApplyPage(() => blockedView, target, () => true, () => {}), /denied access/);
console.log('Immediate readiness, correct destination, login, stop, block and timeout checks passed.');

for (const accept of [true, false]) {
  let step = 0;
  let confirmations = 0;
  let navigations = 0;
  const connectionView: WebviewTarget = {
    executeJavaScript: async <T>(): Promise<T> => {
      step++;
      return (step === 1
        ? { ...docState, url: 'https://www.linkedin.com/login', loginRequired: true }
        : { ...docState, url: navigations ? target : 'https://www.linkedin.com/feed/', linkedInAuthenticated: true }) as T;
    },
  };
  const result = await waitForAutoApplyPage(() => connectionView, target, () => true, () => {}, 1000, {
    onConnected: (): boolean => { confirmations++; return accept; },
    returnToSearch: async (): Promise<void> => { navigations++; },
  });
  assert.equal(result, accept ? connectionView : null);
  assert.equal(confirmations, 1);
  assert.equal(navigations, accept ? 1 : 0);
}
let unexpectedPrompt = false;
await waitForAutoApplyPage(() => readyView, target, () => true, () => {}, 1000, {
  onConnected: (): boolean => { unexpectedPrompt = true; return true; },
  returnToSearch: async (): Promise<void> => { throw new Error('Unexpected navigation'); },
});
assert.equal(unexpectedPrompt, false, 'Already signed-in users must not see a connection popup');

const sduiFeedState = vm.runInNewContext(AUTO_APPLY_STARTUP_SCRIPT, {
  location: { href: 'https://www.linkedin.com/feed/', hostname: 'www.linkedin.com', pathname: '/feed/' },
  document: { readyState: 'complete', title: 'Feed | LinkedIn', cookie: 'liap=true', querySelector: () => null },
});
assert.equal(sduiFeedState.linkedInAuthenticated, true, 'LinkedIn 2026 SDUI /feed/ + liap=true must register as authenticated');

const sduiNavState = vm.runInNewContext(AUTO_APPLY_STARTUP_SCRIPT, {
  location: { href: target, hostname: 'www.linkedin.com', pathname: '/jobs/search/' },
  document: {
    readyState: 'complete',
    title: 'Jobs',
    cookie: '',
    querySelector: (sel: string) => (sel.includes('/mynetwork') ? {} : null),
  },
});
assert.equal(sduiNavState.linkedInAuthenticated, true, 'LinkedIn 2026 SDUI nav links must register as authenticated');

const loggedOutLoginState = vm.runInNewContext(AUTO_APPLY_STARTUP_SCRIPT, {
  location: { href: 'https://www.linkedin.com/login', hostname: 'www.linkedin.com', pathname: '/login' },
  document: { readyState: 'complete', title: 'Login', cookie: 'liap=true', querySelector: () => null },
});
assert.equal(loggedOutLoginState.loginRequired, true);
assert.equal(loggedOutLoginState.linkedInAuthenticated, false, 'Login routes must never report linkedInAuthenticated');
