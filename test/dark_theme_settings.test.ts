import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  applyDocumentDisplaySettings,
  isDarkThemeEnabled,
  isLiquidGlassEnabled,
  saveStoredSettings,
} from '../src/settings/settingsManager';

const classSet = new Set<string>();
const fakeRoot = {
  classList: {
    toggle: (token: string, force?: boolean) => {
      if (force === undefined) {
        if (classSet.has(token)) classSet.delete(token);
        else classSet.add(token);
      } else if (force) {
        classSet.add(token);
      } else {
        classSet.delete(token);
      }
      return classSet.has(token);
    },
    contains: (token: string) => classSet.has(token),
  },
  style: { colorScheme: '' },
  dataset: {} as Record<string, string>,
};

(globalThis as unknown as { document: { documentElement: typeof fakeRoot } }).document = {
  documentElement: fakeRoot,
};

assert.equal(isDarkThemeEnabled({ ...DEFAULT_SETTINGS, theme: 'light' }), false);
assert.equal(isDarkThemeEnabled({ ...DEFAULT_SETTINGS, theme: 'dark' }), true);
assert.equal(DEFAULT_SETTINGS.liquidGlassEnabled, true);
assert.equal(isLiquidGlassEnabled(DEFAULT_SETTINGS), true);

saveStoredSettings({ ...DEFAULT_SETTINGS, theme: 'dark', liquidGlassEnabled: false, textSize: 'large', reducedMotion: true });
assert.equal(fakeRoot.classList.contains('dark'), true);
assert.equal(fakeRoot.classList.contains('no-liquid-glass'), true);
assert.equal(fakeRoot.dataset.liquidGlass, 'off');
assert.equal(fakeRoot.classList.contains('reduce-motion'), true);
assert.equal(fakeRoot.style.colorScheme, 'dark');
assert.equal(fakeRoot.dataset.textSize, 'large');

applyDocumentDisplaySettings({ ...DEFAULT_SETTINGS, theme: 'light', liquidGlassEnabled: true, textSize: 'small', reducedMotion: false });
assert.equal(fakeRoot.classList.contains('dark'), false);
assert.equal(fakeRoot.classList.contains('no-liquid-glass'), false);
assert.equal(fakeRoot.dataset.liquidGlass, 'on');
assert.equal(fakeRoot.classList.contains('reduce-motion'), false);
assert.equal(fakeRoot.style.colorScheme, 'light');
assert.equal(fakeRoot.dataset.textSize, 'small');

console.log('Dark theme & document display settings test passed');
