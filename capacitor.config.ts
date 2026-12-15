import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.zeroapply.app',
  appName: 'Cosmic Apply',
  webDir: 'dist',
  server: {
    // Load directly from the live hosted server so updates ship automatically without rebuilding the APK.
    // Once loaded, sw.js caches the full app shell for offline use (only applying to jobs requires internet).
    url: 'https://zero-apply.web.app',
    allowNavigation: [
      'zero-apply.web.app',
      'zero-apply-app.web.app',
      'accounts.google.com',
      '*.firebaseapp.com',
      '*.googleapis.com',
    ],
    androidScheme: 'https',
    errorPath: 'offline.html',
  },
  android: {
    allowMixedContent: true,
    webContentsDebuggingEnabled: true,
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'disable',
    },
  },
};

export default config;
