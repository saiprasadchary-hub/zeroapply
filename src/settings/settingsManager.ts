import { loadStoredCursorId, saveStoredCursorId, DEFAULT_CURSOR_ID } from '../cursors';

export interface AppSettings {
  theme: 'light' | 'dark' | 'system';
  textSize: 'small' | 'medium' | 'large';
  accentColor: 'cyan' | 'indigo' | 'emerald' | 'violet' | 'amber';
  cursorTheme: string;
  soundEnabled: boolean;
  desktopNotifications: boolean;
  autoScrollJobs: boolean;
  visualCursorVisible: boolean;
  cursorBadgeVisible: boolean; // Controls on-cursor "ZeroApply AI: [Action]" text badge
  liveHudVisible: boolean;
  liveAgentActivityVisible: boolean;  // Controls in-browser "Live Agent Activity"
  agentControlBarVisible: boolean;    // Controls top cockpit toolbar in Agent Browser (Platform, In-App/Chrome, Auto-Fill, Apply buttons)
  submissionCheckPromptVisible: boolean; // Controls showing/hiding "Checking a previous submission" notices
  freezeBrowserOnAutoApply: boolean;  // Prevents accidental touch on webpage while AI Auto-Apply is running (default ON)
  chatgptApplyMode: boolean;          // Uses ChatGPT Temporary Chat (0 API cost) in background for smart batched answers
  reducedMotion: boolean;
  liquidGlassEnabled: boolean;
  cacheAnswersInMemory: boolean;
  autoClearCookiesOnExit: boolean;
}

export const SETTINGS_STORAGE_KEY = 'zeroapply_user_settings_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  textSize: 'medium',
  accentColor: 'cyan',
  cursorTheme: DEFAULT_CURSOR_ID,
  soundEnabled: true,
  desktopNotifications: true,
  autoScrollJobs: true,
  visualCursorVisible: true,
  cursorBadgeVisible: true,
  liveHudVisible: true,
  liveAgentActivityVisible: true,
  agentControlBarVisible: false,
  submissionCheckPromptVisible: false,
  freezeBrowserOnAutoApply: true,
  chatgptApplyMode: false,
  reducedMotion: false,
  liquidGlassEnabled: true,
  cacheAnswersInMemory: true,
  autoClearCookiesOnExit: false,
};

let inMemorySettings: AppSettings | null = null;

export function loadStoredSettings(): AppSettings {
  const initialCursor = loadStoredCursorId();
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const resolved: AppSettings = {
          ...DEFAULT_SETTINGS,
          cursorTheme: initialCursor,
          ...parsed,
          cursorBadgeVisible:
            parsed.cursorBadgeVisible !== undefined
              ? Boolean(parsed.cursorBadgeVisible)
              : true,
          liveAgentActivityVisible:
            parsed.liveAgentActivityVisible !== undefined
              ? Boolean(parsed.liveAgentActivityVisible)
              : parsed.liveHudVisible !== undefined
              ? Boolean(parsed.liveHudVisible)
              : true,
          agentControlBarVisible:
            parsed.agentControlBarVisible !== undefined
              ? Boolean(parsed.agentControlBarVisible)
              : false,
          submissionCheckPromptVisible: Boolean(parsed.submissionCheckPromptVisible),
          freezeBrowserOnAutoApply:
            parsed.freezeBrowserOnAutoApply !== undefined
              ? Boolean(parsed.freezeBrowserOnAutoApply)
              : true,
          chatgptApplyMode: Boolean(parsed.chatgptApplyMode),
          liquidGlassEnabled:
            parsed.liquidGlassEnabled !== undefined
              ? Boolean(parsed.liquidGlassEnabled)
              : true,
        };
        inMemorySettings = resolved;
        return resolved;
      }
    } catch {
      // fallback
    }
  }
  if (inMemorySettings) {
    return { ...DEFAULT_SETTINGS, ...inMemorySettings, cursorTheme: inMemorySettings.cursorTheme ?? initialCursor };
  }
  return { ...DEFAULT_SETTINGS, cursorTheme: initialCursor };
}

export function isDarkThemeEnabled(settings: AppSettings = loadStoredSettings()): boolean {
  if (settings.theme === 'dark') return true;
  if (settings.theme === 'light') return false;
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
}

export function isLiquidGlassEnabled(settings: AppSettings = loadStoredSettings()): boolean {
  return settings.liquidGlassEnabled !== false;
}

/**
 * Applies theme (.dark + color-scheme), liquid glass mode, text size, accent color, and reduced-motion onto <html>.
 */
export function applyDocumentDisplaySettings(settings: AppSettings = loadStoredSettings()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const dark = isDarkThemeEnabled(settings);
  const liquidOn = isLiquidGlassEnabled(settings);
  root.classList.toggle('dark', dark);
  root.classList.toggle('reduce-motion', settings.reducedMotion === true);
  root.classList.toggle('no-liquid-glass', !liquidOn);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.liquidGlass = liquidOn ? 'on' : 'off';
  root.dataset.textSize = settings.textSize || 'medium';
  root.dataset.accentColor = settings.accentColor || 'cyan';
}

export function saveStoredSettings(settings: AppSettings): void {
  inMemorySettings = { ...settings };
  if (settings.cursorTheme) {
    saveStoredCursorId(settings.cursorTheme);
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {}
  }
  applyDocumentDisplaySettings(settings);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('zeroapply_settings_updated', { detail: settings }));
      }, 0);
    } catch {}
  }
}

export function isCursorBadgeEnabled(): boolean {
  return loadStoredSettings().cursorBadgeVisible !== false;
}

export function isVisualCursorEnabled(): boolean {
  return loadStoredSettings().visualCursorVisible !== false;
}

export function isAutoScrollJobsEnabled(): boolean {
  return loadStoredSettings().autoScrollJobs !== false;
}

export function isReducedMotionEnabled(): boolean {
  return loadStoredSettings().reducedMotion === true;
}

export function isLiveAgentActivityEnabled(): boolean {
  return loadStoredSettings().liveAgentActivityVisible !== false;
}

export function isAgentControlBarEnabled(): boolean {
  return loadStoredSettings().agentControlBarVisible === true;
}

export function isLiveAgentInspectorEnabled(): boolean {
  return loadStoredSettings().liveHudVisible !== false;
}

export function isSubmissionCheckPromptVisible(): boolean {
  return loadStoredSettings().submissionCheckPromptVisible === true;
}

export function isChatGptApplyModeEnabled(): boolean {
  return loadStoredSettings().chatgptApplyMode === true;
}
