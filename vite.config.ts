import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const SW_EXCLUDED_FILES = new Set([
  'sw.js',
  'logo.icns',
  'logo.ico',
  'KSPChary_Google_APM_2027.pdf',
]);

const SKIP_DIST_PUBLIC_FILES = new Set([
  'models',
  'logo.icns',
  'logo.ico',
  'KSPChary_Google_APM_2027.pdf',
]);

function isCoreAppShellAsset(relPath: string): boolean {
  if (!relPath.startsWith('./assets/')) return true;
  return /^(\.\/assets\/)(index|react|rolldown-runtime|icons|firebase-core|firebase-auth|MobileNotificationsView|MobileSettingsView|ats|cursor-assets)-/.test(relPath);
}

function collectDistAssets(dir: string, rootDir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'models') continue;
      results.push(...collectDistAssets(fullPath, rootDir));
      continue;
    }
    if (SW_EXCLUDED_FILES.has(entry.name) || entry.name.endsWith('.map')) continue;
    const rel = `./${path.relative(rootDir, fullPath).split(path.sep).join('/')}`;
    if (isCoreAppShellAsset(rel)) {
      results.push(rel);
    }
  }
  return results;
}

function buildServiceWorkerSource(precacheUrls: string[], cacheVersion: string): string {
  return `/* Auto-generated ZeroApply Offline Service Worker */
const CACHE_NAME = 'zeroapply-offline-${cacheVersion}';
const FONT_CACHE = 'zeroapply-fonts-v1';
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' })))
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('zeroapply-offline-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(async () => {
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        client.postMessage({ type: 'ZEROAPPLY_OFFLINE_READY', cacheName: CACHE_NAME });
      }
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Navigation requests: serve cached app shell offline, update online
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match('./index.html')) || (await cache.match('./'));
        })
    );
    return;
  }

  // Same-origin static assets (JS chunks, CSS, icons, manifest, WASM)
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // Cache Google Fonts stylesheets & font files for offline typography
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});
`;
}

// Native model files are installer resources, not renderer assets. Avoid duplicating
// gigabytes into dist or publishing them with the website.
const copyPublicAssets = {
  name: 'zeroapply-public-assets',
  closeBundle(): void {
    if (!fs.existsSync('dist')) return;
    for (const entry of fs.readdirSync('public')) {
      if (SKIP_DIST_PUBLIC_FILES.has(entry)) continue;
      fs.cpSync(path.join('public', entry), path.join('dist', entry), { recursive: true });
    }
    // Prepend polyfills into PDF Web Worker bundle so pdfjs works on Android WebView < 122
    const polyfillPath = path.join('public', 'polyfills.js');
    const assetsDir = path.join('dist', 'assets');
    if (fs.existsSync(polyfillPath) && fs.existsSync(assetsDir)) {
      const polyfillCode = fs.readFileSync(polyfillPath, 'utf-8') + '\n';
      for (const file of fs.readdirSync(assetsDir)) {
        if (file.startsWith('pdf.worker') && file.endsWith('.mjs')) {
          const full = path.join(assetsDir, file);
          fs.writeFileSync(full, polyfillCode + fs.readFileSync(full, 'utf-8'), 'utf-8');
        }
      }
    }
    const assets = ['./', ...collectDistAssets('dist', 'dist')];
    const uniqueAssets = Array.from(new Set(assets));
    const versionHash = crypto
      .createHash('sha1')
      .update(uniqueAssets.join('|'))
      .digest('hex')
      .slice(0, 10);
    fs.writeFileSync(
      path.join('dist', 'sw.js'),
      buildServiceWorkerSource(uniqueAssets, versionHash),
      'utf-8'
    );
  },
};

// https://vite.dev/config/
export default defineConfig({
  // Electron loads the production UI from file://. Relative asset URLs keep
  // the JS and CSS resolvable instead of pointing at file:///assets/.
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    copyPublicAssets,
  ],
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/dist/**', '**/release*/**', '**/output/**', '**/tmp/**'],
    },
  },
  build: {
    copyPublicDir: false,
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/react')) return 'react';
          if (id.includes('/node_modules/lucide-react')) return 'icons';
          if (id.includes('/node_modules/pdfjs-dist')) return 'pdf';
          if (id.includes('/node_modules/jszip')) return 'documents';
          if (id.includes('/node_modules/@firebase/auth') || id.includes('/node_modules/firebase/auth')) return 'firebase-auth';
          if (id.includes('/node_modules/@firebase/firestore') || id.includes('/node_modules/firebase/firestore')) return 'firebase-firestore';
          if (id.includes('/node_modules/firebase') || id.includes('/node_modules/@firebase')) return 'firebase-core';
          if (id.includes('/node_modules/@langchain') || id.includes('/node_modules/langchain')) return 'langchain';
          if (id.includes('/src/resume/') || id.includes('/src/resume-autofill/')) return 'resume';
          if (id.includes('/src/cursors/') || id.includes('/src/assets/')) return 'cursor-assets';
          if (id.includes('/src/ats/')) return 'ats';
          if (id.includes('/AgentBrowser/')) return 'agent-browser';
        },
      },
    },
  },
})
