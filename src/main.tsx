import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { BrowserGoogleLogin } from './auth/BrowserGoogleLogin'
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx'
import { GlobalErrorMonitor } from './components/GlobalErrorMonitor.tsx'

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        if (reg.active) {
          window.dispatchEvent(new CustomEvent('zeroapply_offline_ready', { detail: { ready: true } }));
        }
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'activated') {
              window.dispatchEvent(new CustomEvent('zeroapply_offline_ready', { detail: { ready: true } }));
            }
          });
        });
      })
      .catch(() => {
        // Ignore service worker registration errors in unsupported contexts
      });

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'ZEROAPPLY_OFFLINE_READY') {
        window.dispatchEvent(new CustomEvent('zeroapply_offline_ready', { detail: { ready: true } }));
      }
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <GlobalErrorMonitor />
      {new URLSearchParams(window.location.search).get('desktop-google-login') === '1'
        ? <BrowserGoogleLogin /> : <App />}
    </AppErrorBoundary>
  </StrictMode>,
)
