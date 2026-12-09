import React, { useEffect, useState } from 'react';
import { RefreshCw, Cpu, ShieldCheck, LogOut, Palette, MousePointer2 } from 'lucide-react';
import type { PersonaData, ApplyMode } from '../types';
import { useAuth } from '../auth/AuthContext';
import { FirebaseCloudSync } from '../services/firebase/cloudSyncService';
import { loadStoredSettings, saveStoredSettings, type AppSettings } from '../settings/settingsManager';
import { checkOllamaHealth, ollamaClient } from '../agent/localLlm/ollamaClient';
import { getWebLlmState } from '../agent/llm/webLlmEngine';
import { ApplicationLogger } from '../agent/tracker/applicationLogger';
import {
  CURSOR_THEMES,
  CURSOR_POINTER_OPTIONS,
  CURSOR_AVATAR_OPTIONS,
  loadStoredCursorId,
  saveStoredCursorId,
  loadStoredPointerId,
  saveStoredPointerId,
  loadStoredAvatarId,
  saveStoredAvatarId,
  type CursorPointerId,
  type CursorAvatarId,
} from '../cursors';

interface MobileSettingsViewProps {
  persona: PersonaData;
  setPersona: React.Dispatch<React.SetStateAction<PersonaData>>;
  onSaveToast: (msg: string) => void;
}

const SETTING_TOGGLES: Array<{ key: keyof AppSettings; label: string }> = [
  { key: 'submissionCheckPromptVisible', label: 'Show submission check prompt' },
  { key: 'visualCursorVisible', label: 'Visual AI cursor' },
  { key: 'cursorBadgeVisible', label: 'On-cursor action badge' },
  { key: 'liveHudVisible', label: 'Live HUD overlay' },
  { key: 'liveAgentActivityVisible', label: 'Live Agent Activity card' },
  { key: 'agentControlBarVisible', label: 'Agent Control Bar' },
  { key: 'autoScrollJobs', label: 'Auto-scroll job cards' },
  { key: 'cacheAnswersInMemory', label: 'Cache answers in memory' },
  { key: 'autoClearCookiesOnExit', label: 'Auto-clear cookies on exit' },
  { key: 'soundEnabled', label: 'Sound effects' },
  { key: 'desktopNotifications', label: 'Desktop/push notifications' },
  { key: 'reducedMotion', label: 'Reduced motion' },
];

export const MobileSettingsView: React.FC<MobileSettingsViewProps> = ({
  persona,
  setPersona,
  onSaveToast,
}) => {
  const { user, isGuest, logout } = useAuth();
  const [settings, setSettings] = useState<AppSettings>(() => loadStoredSettings());
  const [cursorId, setCursorId] = useState<string>(() => loadStoredCursorId());
  const [pointerId, setPointerId] = useState<CursorPointerId>(() => loadStoredPointerId());
  const [avatarId, setAvatarId] = useState<CursorAvatarId>(() => loadStoredAvatarId());
  const [selectedModel, setSelectedModel] = useState<'qwen-0.5b' | 'qwen-1.5b'>('qwen-0.5b');
  const [installedOllamaModels, setInstalledOllamaModels] = useState<string[]>([]);
  const [activeOllamaModel, setActiveOllamaModel] = useState<string>(() => ollamaClient.getActiveModelName());
  const [healthText, setHealthText] = useState<string>('Ready • On-device rules + Local LLM');
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    void ollamaClient
      .fetchInstalledModels()
      .then((models) => {
        if (Array.isArray(models) && models.length > 0) {
          setInstalledOllamaModels(models);
        }
      })
      .catch(() => {});
  }, []);

  const updateSettings = (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveStoredSettings(next);
    onSaveToast('Settings updated');
  };

  const handleSyncNow = async () => {
    if (!user?.uid) {
      onSaveToast('Sign in with Google/Email to sync to Firebase');
      return;
    }
    setSyncing(true);
    const ok = await FirebaseCloudSync.savePersona(persona, user.uid);
    setSyncing(false);
    onSaveToast(ok ? 'Synced to Firebase Cloud' : 'Cloud sync failed');
  };

  const handleTestInference = async () => {
    setHealthText('Checking local inference...');
    const ollamaOk = await checkOllamaHealth(2000).catch(() => false);
    const webState = getWebLlmState();
    if (ollamaOk) {
      setHealthText(`Ollama Online (${activeOllamaModel})`);
    } else if (webState.isReady) {
      setHealthText('WebLLM On-Device Engine: Ready');
    } else {
      setHealthText('Tier 1–2 Rules Active (0 ms) • Local LLM standby');
    }
  };

  const handleClearLogs = () => {
    ApplicationLogger.clearLogs();
    onSaveToast('Application logs cleared');
  };

  return (
    <div className="mobile-liquid-stage min-h-full w-full overflow-y-auto pb-24">
      <header className="px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <div>
          <h1 className="text-base font-bold text-[#09090B]">Settings &amp; Local AI</h1>
          <p className="font-mono text-[11px] text-slate-600">Zero Cloud LLM • 100% On-Device</p>
        </div>
        <div data-glass className="liquid-crystal-card px-3 py-1 rounded-full">
          <span className="font-mono text-[11px] font-bold text-slate-900">v1.0.0</span>
        </div>
      </header>

      <div className="px-4 max-w-md mx-auto flex flex-col gap-3.5">
        {/* Account & Firebase Sync */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[#09090B]">Account &amp; Firebase Sync</h2>
            <p className="text-[11px] text-slate-600 truncate">
              {user?.email || (isGuest ? 'Guest Mode (Local Storage)' : 'Not signed in')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={syncing}
              onClick={handleSyncNow}
              className="px-3 py-1.5 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-900 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
              <span>Sync</span>
            </button>
            {user && (
              <button
                type="button"
                aria-label="Sign out"
                onClick={() => logout()}
                className="p-1.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 cursor-pointer"
              >
                <LogOut size={13} />
              </button>
            )}
          </div>
        </section>

        {/* Local Model Manager */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#09090B] flex items-center gap-1.5">
              <Cpu size={15} />
              <span>Local Model Manager</span>
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[#0F172A] text-white text-[10px] font-bold">
              Ready
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <label
              className={`rounded-xl p-3 flex items-center justify-between border cursor-pointer ${
                selectedModel === 'qwen-0.5b'
                  ? 'bg-white border-[#0F172A]'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div>
                <p className="text-xs font-bold text-slate-900">Qwen 2.5 0.5B Q4_K_M</p>
                <p className="text-[11px] text-slate-600">Default • 4 GB RAM phones • ~400 MB</p>
              </div>
              <input
                type="radio"
                name="mobile-local-model"
                checked={selectedModel === 'qwen-0.5b'}
                onChange={() => setSelectedModel('qwen-0.5b')}
              />
            </label>

            <label
              className={`rounded-xl p-3 flex items-center justify-between border cursor-pointer ${
                selectedModel === 'qwen-1.5b'
                  ? 'bg-white border-[#0F172A]'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div>
                <p className="text-xs font-bold text-slate-900">Qwen 2.5 1.5B Q4_K_M</p>
                <p className="text-[11px] text-slate-600">Optional • 6+ GB RAM / Desktop • ~1.0 GB</p>
              </div>
              <input
                type="radio"
                name="mobile-local-model"
                checked={selectedModel === 'qwen-1.5b'}
                onChange={() => setSelectedModel('qwen-1.5b')}
              />
            </label>
          </div>

          {installedOllamaModels.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600">Desktop Ollama Model</span>
              <select
                value={activeOllamaModel}
                onChange={(e) => {
                  setActiveOllamaModel(e.target.value);
                  ollamaClient.setActiveModelName(e.target.value);
                  onSaveToast(`Active model set to ${e.target.value}`);
                }}
                className="liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs"
              >
                {installedOllamaModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            onClick={handleTestInference}
            className="obsidian-cta w-full py-2.5 rounded-full text-xs font-bold cursor-pointer"
          >
            Run Live Inference Check
          </button>
          <p className="font-mono text-[11px] text-slate-700">{healthText}</p>
        </section>

        {/* Appearance & Cursor Studio */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
          <h2 className="text-sm font-bold text-[#09090B] flex items-center gap-1.5">
            <Palette size={15} />
            <span>Appearance &amp; Cursor Studio</span>
          </h2>
          <div className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold text-slate-600">Theme</span>
              <select
                value={settings.theme}
                onChange={(e) => updateSettings({ theme: e.target.value as AppSettings['theme'] })}
                className="liquid-glass-input rounded-xl px-2 py-1.5 text-xs"
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="system">System</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold text-slate-600">Text Size</span>
              <select
                value={settings.textSize}
                onChange={(e) => updateSettings({ textSize: e.target.value as AppSettings['textSize'] })}
                className="liquid-glass-input rounded-xl px-2 py-1.5 text-xs"
              >
                <option value="small">Small</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold text-slate-600">Accent</span>
              <select
                value={settings.accentColor}
                onChange={(e) => updateSettings({ accentColor: e.target.value as AppSettings['accentColor'] })}
                className="liquid-glass-input rounded-xl px-2 py-1.5 text-xs"
              >
                <option value="cyan">Cyan</option>
                <option value="indigo">Indigo</option>
                <option value="emerald">Emerald</option>
                <option value="violet">Violet</option>
                <option value="amber">Amber</option>
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
              <MousePointer2 size={11} /> Cursor Theme
            </span>
            <select
              value={cursorId}
              onChange={(e) => {
                setCursorId(e.target.value);
                saveStoredCursorId(e.target.value);
                updateSettings({ cursorTheme: e.target.value });
              }}
              className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs"
            >
              {CURSOR_THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600">Pointer</span>
              <select
                value={pointerId}
                onChange={(e) => {
                  const val = e.target.value as CursorPointerId;
                  setPointerId(val);
                  saveStoredPointerId(val);
                  onSaveToast('Pointer style updated');
                }}
                className="liquid-glass-input w-full rounded-xl px-2.5 py-2 text-xs"
              >
                {CURSOR_POINTER_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600">Avatar</span>
              <select
                value={avatarId}
                onChange={(e) => {
                  const val = e.target.value as CursorAvatarId;
                  setAvatarId(val);
                  saveStoredAvatarId(val);
                  onSaveToast('Avatar style updated');
                }}
                className="liquid-glass-input w-full rounded-xl px-2.5 py-2 text-xs"
              >
                {CURSOR_AVATAR_OPTIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {/* Automation & Stealth */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
          <h2 className="text-sm font-bold text-[#09090B]">Automation, Controls &amp; Stealth</h2>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600">Batch Limit</span>
              <input
                type="number"
                min={1}
                max={35}
                value={persona.applicationLimit ?? 15}
                onChange={(e) =>
                  setPersona((prev) => ({
                    ...prev,
                    applicationLimit: Math.max(1, Math.min(35, Number(e.target.value) || 1)),
                  }))
                }
                className="liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600">Apply Mode</span>
              <select
                value={persona.applyMode}
                onChange={(e) =>
                  setPersona((prev) => ({
                    ...prev,
                    applyMode: e.target.value as ApplyMode,
                  }))
                }
                className="liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs"
              >
                <option value="easy">Easy Apply</option>
                <option value="normal">Normal Apply</option>
              </select>
            </label>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            {SETTING_TOGGLES.map((item) => (
              <label key={item.key} className="flex items-center justify-between cursor-pointer">
                <span className="text-xs text-slate-800">{item.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[item.key])}
                  onChange={(e) => updateSettings({ [item.key]: e.target.checked })}
                />
              </label>
            ))}
          </div>
        </section>

        {/* Diagnostics & Storage Guard */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#09090B] flex items-center gap-1.5">
              <ShieldCheck size={15} className="text-emerald-700" />
              <span>Diagnostics &amp; Storage</span>
            </h2>
            <span className="font-mono text-[11px] font-semibold text-emerald-700">Healthy</span>
          </div>
          <p className="text-[11px] text-slate-600">
            Bridge: WebView / Electron • Local Storage &amp; Firebase Sync active
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                const json = ApplicationLogger.exportToJson();
                const blob = new Blob([json], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'zeroapply-logs.json';
                a.click();
                URL.revokeObjectURL(url);
                onSaveToast('Logs exported');
              }}
              className="py-2 rounded-full bg-slate-100 border border-slate-300 text-xs font-bold text-slate-900 cursor-pointer"
            >
              Export Logs
            </button>
            <button
              type="button"
              onClick={handleClearLogs}
              className="py-2 rounded-full bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 cursor-pointer"
            >
              Clear Logs
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
