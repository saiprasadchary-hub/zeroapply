import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Cpu, ShieldCheck, LogOut, Palette, MousePointer2, Bot, ChevronDown, Check, RotateCcw, Download, Smartphone, Sparkles, MessageSquare, Send, Trash2, Mic, Volume2, FolderOpen, ArrowLeft, Copy } from 'lucide-react';
import { ChatMessageContent, copyTextSafely } from './ChatMessageContent';
import type { PersonaData, ApplyMode } from '../types';
import { useAuth } from '../auth/AuthContext';
import { FirebaseCloudSync } from '../services/firebase/cloudSyncService';
import {
  DEFAULT_SETTINGS,
  loadStoredSettings,
  saveStoredSettings,
  type AppSettings,
} from '../settings/settingsManager';
import { checkOllamaHealth, ollamaClient } from '../agent/localLlm/ollamaClient';
import {
  generateWebLlmResponse,
  getWebLlmState,
  initWebLlmEngine,
  subscribeWebLlmState,
  type WebLlmEngineState,
} from '../agent/llm/webLlmEngine';
import { ApplicationLogger } from '../agent/tracker/applicationLogger';
import {
  CURSOR_THEMES,
  CURSOR_POINTER_OPTIONS,
  CURSOR_AVATAR_OPTIONS,
  DEFAULT_CURSOR_ID,
  MIN_AVATAR_SCALE,
  MAX_AVATAR_SCALE,
  loadStoredCursorId,
  saveStoredCursorId,
  loadStoredPointerId,
  saveStoredPointerId,
  loadStoredAvatarId,
  saveStoredAvatarId,
  loadStoredDisplayMode,
  saveStoredDisplayMode,
  loadStoredAvatarScale,
  saveStoredAvatarScale,
  getCursorTheme,
  getPointerOption,
  getAvatarOption,
  getCursorSvgMarkup,
  getCustomCombinedCursorMarkup,
  type CursorPointerId,
  type CursorAvatarId,
  type CursorDisplayMode,
} from '../cursors';

interface StudioOptionItem<T extends string> {
  id: T;
  name: string;
  subtitle: string;
  svg: string;
}

/**
 * Normalizes SVG dimensions and crops the viewBox around only the cursor pointer,
 * companion avatar, or combined duo so thumbnails stay centered and large in mobile cards.
 */
function formatStudioThumbSvg(svg: string, viewBox: string): string {
  return svg
    .replace(/width="58"\s+height="58"\s+viewBox="0 0 64 64"/, `width="100%" height="100%" viewBox="${viewBox}"`);
}

interface StudioVisualPickerProps<T extends string> {
  label: string;
  icon: React.ReactNode;
  selectedId: T;
  selectedName: string;
  selectedSub: string;
  isOpen: boolean;
  onToggle: () => void;
  getOptions: () => StudioOptionItem<T>[];
  onSelect: (item: StudioOptionItem<T>) => void;
}

function StudioVisualPicker<T extends string>({
  label,
  icon,
  selectedId,
  selectedName,
  selectedSub,
  isOpen,
  onToggle,
  getOptions,
  onSelect,
}: StudioVisualPickerProps<T>) {
  const options = isOpen ? getOptions() : [];
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
        {icon}
        <span>{label}</span>
      </span>
      <button
        type="button"
        onClick={onToggle}
        className="liquid-glass-input w-full rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
      >
        <div className="min-w-0">
          <span className="text-xs font-bold text-slate-900 block truncate">{selectedName}</span>
          <span className="text-[10px] text-slate-500 block truncate">{selectedSub}</span>
        </div>
        <ChevronDown size={15} className={`text-slate-500 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && (
        <div className="rounded-xl border border-slate-200 bg-white/95 max-h-56 overflow-y-auto divide-y divide-slate-100 shadow-md">
          {options.map((item) => {
            const selected = item.id === selectedId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item)}
                className={`w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer ${
                  selected ? 'bg-slate-900/5' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 p-1 rounded-lg bg-[#121417] border border-slate-700/80 flex items-center justify-center shrink-0 overflow-hidden">
                    <div className="w-full h-full pointer-events-none" dangerouslySetInnerHTML={{ __html: item.svg }} />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-slate-900 block truncate">{item.name}</span>
                    <span className="text-[10px] text-slate-500 block truncate">{item.subtitle}</span>
                  </div>
                </div>
                {selected && <Check size={14} className="text-emerald-600 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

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

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const MODEL_DOWNLOAD_URLS: Record<'qwen-0.5b' | 'qwen-1.5b', { label: string; url: string }> = {
  'qwen-0.5b': {
    label: 'qwen2.5-0.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf?download=true',
  },
  'qwen-1.5b': {
    label: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf?download=true',
  },
};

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
  const [displayMode, setDisplayMode] = useState<CursorDisplayMode>(() => loadStoredDisplayMode());
  const [avatarScale, setAvatarScale] = useState<number>(() => loadStoredAvatarScale());
  const [openStudioPicker, setOpenStudioPicker] = useState<'theme' | 'pointer' | 'avatar' | null>(null);
  const [selectedModel, setSelectedModel] = useState<'qwen-0.5b' | 'qwen-1.5b'>('qwen-1.5b');
  const [installedOllamaModels, setInstalledOllamaModels] = useState<string[]>([]);
  const [activeOllamaModel, setActiveOllamaModel] = useState<string>(() => ollamaClient.getActiveModelName());
  const [healthText, setHealthText] = useState<string>('Ready • On-device rules + Local LLM');
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [useResumeContext, setUseResumeContext] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [customModelName, setCustomModelName] = useState<string | null>(null);
  const [importingModel, setImportingModel] = useState(false);
  const [chatMessages, setChatMessages] = useState<Array<{ id: string; role: 'user' | 'assistant'; text: string }>>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Hi! I am your on-device Local AI. Ask me anything about your resume, cover letters, or job questions.',
    },
  ]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [llmState, setLlmState] = useState<WebLlmEngineState>(() => getWebLlmState());
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches
  );

  const activeTheme = useMemo(() => getCursorTheme(cursorId), [cursorId]);
  const activePointerOpt = useMemo(() => getPointerOption(pointerId), [pointerId]);
  const activeAvatarOpt = useMemo(() => getAvatarOption(avatarId), [avatarId]);
  const [offlineReady, setOfflineReady] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller)
  );

  useEffect(() => {
    const unsubLlm = subscribeWebLlmState(setLlmState);
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      onSaveToast('Cosmic Apply Web App installed');
    };
    const handleOfflineReady = () => setOfflineReady(true);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('zeroapply_offline_ready', handleOfflineReady);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready.then(() => setOfflineReady(true)).catch(() => {});
    }
    void ollamaClient
      .fetchInstalledModels()
      .then((models) => {
        if (Array.isArray(models) && models.length > 0) {
          setInstalledOllamaModels(models);
        }
      })
      .catch(() => {});
    return () => {
      unsubLlm();
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('zeroapply_offline_ready', handleOfflineReady);
    };
  }, [onSaveToast]);

  const handleInstallWebApp = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      setInstallPrompt(null);
      return;
    }
    onSaveToast('Tap Browser Menu (⋮ / Share) → Add to Home Screen to install');
  };

  const handleDownloadLocalLlm = async () => {
    const hasNativeBridge =
      typeof window !== 'undefined' &&
      (Boolean(window.zeroApply?.startEmbeddedLlm) ||
        Boolean((window as unknown as { Capacitor?: { Plugins?: { LocalLlm?: unknown } } }).Capacitor?.Plugins?.LocalLlm));
    if (hasNativeBridge) {
      try {
        await initWebLlmEngine('review-start');
        onSaveToast('Built-in Local LLM loaded & ready');
      } catch (err: unknown) {
        onSaveToast(err instanceof Error ? err.message : 'Failed to load Local LLM');
      }
      return;
    }
    const target = MODEL_DOWNLOAD_URLS[selectedModel];
    window.open(target.url, '_blank', 'noopener,noreferrer');
    onSaveToast(`Downloading ${target.label}...`);
  };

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
    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: {
              initModel: () => Promise<{ ready: boolean }>;
              isReady: () => Promise<{ ready: boolean }>;
              generate: (opts: { prompt: string; maxTokens?: number }) => Promise<{ text: string }>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalLlm;
    if (androidLlm) {
      try {
        const status = await androidLlm.isReady();
        if (!status?.ready) {
          setHealthText('Loading bundled Qwen2.5 0.5B GGUF...');
          await initWebLlmEngine('review-start');
        }
        const reply = await androidLlm.generate({ prompt: 'Reply with only the word OK.', maxTokens: 8 });
        const sample = (reply?.text || '').trim() || 'ready';
        setHealthText(`Android On-Device Qwen2.5 0.5B: Running ("${sample}")`);
        return;
      } catch (err: unknown) {
        setHealthText(err instanceof Error ? `Local LLM error: ${err.message}` : 'Local LLM failed to initialize');
        return;
      }
    }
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

  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: chatSending ? 'auto' : 'smooth' });
    }
  }, [chatMessages, chatOpen, chatSending]);

  // Pre-warm the on-device LLM while the user types their first chat message
  useEffect(() => {
    if (!chatOpen || llmState.isReady || llmState.isLoading) return;
    void initWebLlmEngine('review-start').catch(() => {});
  }, [chatOpen, llmState.isReady, llmState.isLoading]);

  useEffect(() => {
    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: {
              getModelInfo?: () => Promise<{ isCustom?: boolean; modelName?: string }>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalLlm;
    if (androidLlm?.getModelInfo) {
      void androidLlm.getModelInfo().then((info) => {
        if (info?.isCustom && info.modelName) setCustomModelName(info.modelName);
      }).catch(() => {});
    }
  }, []);

  const isCodingPrompt = (promptText: string): boolean =>
    /\b(code|html|css|js|javascript|typescript|ts|jsx|tsx|python|java|c\+\+|cpp|sql|react|node|website|webpage|app|calculator|script|function|component|snippet|program|fix\s+bug|debug|algorithm|api)\b/i.test(
      promptText
    );

  const wantsLongReply = (promptText: string): boolean =>
    isCodingPrompt(promptText) ||
    /\b(write|create|build|generate|draft|cover\s*letter|essay|email|resume|summary|explain|steps|guide|detailed|full|long|list|compare|interview)\b/i.test(
      promptText
    ) ||
    promptText.length > 90;

  const buildResumeSystemPrompt = (longReply: boolean, codingRequest: boolean): string => {
    const styleRule = codingRequest
      ? 'Put complete working code inside a fenced markdown block with the language tag (e.g. ```html or ```python). Keep explanation ultra-brief and clean.'
      : longReply
      ? 'Answer with clear headings or concise bullet points, bold key takeaways, and be thorough yet fast to read.'
      : 'Answer directly, smartly, and concisely using bullet points or bold key facts when helpful.';

    const resumeSnippet = useResumeContext
      ? (() => {
          const skills = (persona.techStack || []).slice(0, 14).join(', ');
          const roles = (persona.targetRoles || []).slice(0, 5).join(', ');
          const exp = persona.experienceYears ? `${persona.experienceYears} years` : 'Fresher (0 years)';
          const workPref = persona.workPreference || 'Flexible';
          const summary = (persona.summary || '').trim().slice(0, 260);
          return (
            ` Candidate profile: Name=${persona.fullName || 'Applicant'}, Exp=${exp}, Location=${persona.location || 'India'}, Work=${workPref}` +
            (skills ? `, Skills=${skills}` : '') +
            (roles ? `, TargetRoles=${roles}` : '') +
            (summary ? `, Summary=${summary}` : '') +
            '.'
          );
        })()
      : '';

    // Keep system prefix deterministic across turns so native llama.cpp reuses the KV cache!
    return `You are Cosmic Apply Local AI, a fast and smart assistant.${resumeSnippet} ${styleRule}`;
  };

  const handleVoiceInput = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      onSaveToast('Voice input is not supported on this device');
      return;
    }
    const recognition = new Rec();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    setIsListening(true);
    recognition.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript || '';
      if (spoken) setChatInput((prev) => (prev ? `${prev} ${spoken}` : spoken));
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    try {
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  const handleSpeakText = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onSaveToast('Read aloud is not supported on this device');
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  };

  const handleImportCustomModel = async () => {
    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: {
              importCustomModel?: () => Promise<{ ready: boolean; modelName: string }>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalLlm;
    if (!androidLlm?.importCustomModel) {
      onSaveToast('Custom .gguf import is available in the Android APK');
      return;
    }
    setImportingModel(true);
    try {
      const res = await androidLlm.importCustomModel();
      if (res?.modelName) {
        setCustomModelName(res.modelName);
        setHealthText(`Custom GGUF Loaded: ${res.modelName}`);
        onSaveToast(`Loaded ${res.modelName}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Model import failed';
      if (!/cancelled/i.test(msg)) onSaveToast(msg);
    } finally {
      setImportingModel(false);
    }
  };

  const handleResetDefaultModel = async () => {
    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: {
              resetToDefaultModel?: () => Promise<{ ready: boolean; modelName: string }>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalLlm;
    if (!androidLlm?.resetToDefaultModel) return;
    setImportingModel(true);
    try {
      await androidLlm.resetToDefaultModel();
      setCustomModelName(null);
      setHealthText('Restored default Qwen 2.5 1.5B GGUF');
      onSaveToast('Restored default Qwen 2.5 1.5B');
    } catch (err) {
      onSaveToast(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setImportingModel(false);
    }
  };

  const handleSendChat = async (event?: React.FormEvent, overridePrompt?: string) => {
    event?.preventDefault();
    const prompt = (overridePrompt ?? chatInput).trim();
    if (!prompt || chatSending) return;
    const userMsg = { id: `u-${Date.now()}`, role: 'user' as const, text: prompt };
    const replyId = `a-${Date.now() + 1}`;
    const recentHistory = chatMessages
      .filter((m) => m.id !== 'welcome' && m.text && !m.text.startsWith('Error:'))
      .slice(-4);
    setChatMessages((prev) => [...prev, userMsg]);
    if (!overridePrompt) setChatInput('');
    setChatSending(true);

    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: {
              generateStream?: (opts: { prompt: string; maxTokens?: number; requestId?: string }) => Promise<{ text: string }>;
              addListener?: (
                eventName: 'llmToken',
                cb: (data: { requestId?: string; token?: string }) => void
              ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
            };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalLlm;

    let streamHandle: { remove: () => Promise<void> | void } | null = null;
    let streamBuffer = '';
    let flushRaf = 0;
    const flushStreamedTokens = () => {
      flushRaf = 0;
      if (!streamBuffer) return;
      const chunk = streamBuffer;
      streamBuffer = '';
      setChatMessages((prev) =>
        prev.map((m) => (m.id === replyId ? { ...m, text: m.text + chunk } : m))
      );
    };

    try {
      const coding = isCodingPrompt(prompt);
      const isLong = wantsLongReply(prompt);
      const targetMaxTokens = coding ? 960 : isLong ? 560 : 200;

      if (androidLlm?.generateStream && androidLlm.addListener) {
        const requestId = `chat_${Date.now()}`;
        setChatMessages((prev) => [...prev, { id: replyId, role: 'assistant', text: '' }]);
        const listener = androidLlm.addListener('llmToken', (ev) => {
          if (ev?.requestId !== requestId || !ev.token) return;
          streamBuffer += ev.token;
          if (!flushRaf) {
            flushRaf = window.requestAnimationFrame(flushStreamedTokens);
          }
        });
        streamHandle =
          typeof (listener as Promise<{ remove: () => Promise<void> }>).then === 'function'
            ? await (listener as Promise<{ remove: () => Promise<void> }>)
            : (listener as { remove: () => void });

        const sys = buildResumeSystemPrompt(isLong, coding);
        const historyTurns = recentHistory
          .map((m) => `<|im_start|>${m.role}\n${m.text}<|im_end|>\n`)
          .join('');
        const fullPrompt = `<|im_start|>system\n${sys}<|im_end|>\n${historyTurns}<|im_start|>user\n${prompt}<|im_end|>\n<|im_start|>assistant\n`;
        const res = await androidLlm.generateStream({ prompt: fullPrompt, maxTokens: targetMaxTokens, requestId });
        if (flushRaf) {
          window.cancelAnimationFrame(flushRaf);
          flushRaf = 0;
        }
        streamBuffer = '';
        const finalClean = (res?.text || '').trim() || 'I could not generate a response.';
        setChatMessages((prev) =>
          prev.map((m) => (m.id === replyId ? { ...m, text: finalClean } : m))
        );
        return;
      }

      let reply = '';
      try {
        const historyText = recentHistory
          .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`)
          .join('\n');
        const contextualPrompt = historyText ? `${historyText}\nUser: ${prompt}` : prompt;
        reply = await generateWebLlmResponse(
          contextualPrompt,
          buildResumeSystemPrompt(isLong, coding),
          0.3,
          targetMaxTokens
        );
      } catch (err) {
        const ollamaOnline = await checkOllamaHealth(1500).catch(() => false);
        if (ollamaOnline) {
          reply = await ollamaClient.generate(prompt);
        } else {
          throw err;
        }
      }
      const clean = (reply || '').trim() || 'I could not generate a response. Try loading the local model first.';
      setChatMessages((prev) => [...prev, { id: replyId, role: 'assistant', text: clean }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach local AI.';
      setChatMessages((prev) => {
        const hasPlaceholder = prev.some((m) => m.id === replyId);
        if (hasPlaceholder) {
          return prev.map((m) => (m.id === replyId ? { ...m, text: `Error: ${msg}` } : m));
        }
        return [...prev, { id: `e-${Date.now()}`, role: 'assistant', text: `Error: ${msg}` }];
      });
    } finally {
      if (flushRaf) window.cancelAnimationFrame(flushRaf);
      if (streamHandle) void streamHandle.remove();
      setChatSending(false);
    }
  };

  const handleResetDefaults = () => {
    saveStoredCursorId(DEFAULT_CURSOR_ID);
    saveStoredSettings(DEFAULT_SETTINGS);
    setCursorId(DEFAULT_CURSOR_ID);
    setSettings(DEFAULT_SETTINGS);
    onSaveToast('Preferences reset to defaults');
  };

  const initials = (user?.displayName || persona?.fullName || 'ZA')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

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
          <div className="flex items-center gap-2.5 min-w-0">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'User'}
                className="w-10 h-10 rounded-xl object-cover shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-[#0F172A] text-white text-xs font-bold flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-bold text-[#09090B] truncate">
                  {user?.displayName || persona?.fullName || 'Cosmic Apply User'}
                </h2>
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-bold shrink-0">
                  {user?.emailVerified ? 'Verified' : isGuest ? 'Guest' : 'Signed In'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 truncate">
                {user?.email || persona?.email || 'Stored on this device'}
              </p>
            </div>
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
            <button
              type="button"
              aria-label="Sign out"
              onClick={() => logout()}
              className="p-1.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 cursor-pointer"
            >
              <LogOut size={13} />
            </button>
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

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleDownloadLocalLlm}
              disabled={llmState.isLoading}
              className="obsidian-cta py-2.5 px-3 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download size={13} />
              <span>{llmState.isLoading ? `${llmState.progressPercent || 0}%` : llmState.isReady ? 'LLM Loaded' : 'Download LLM'}</span>
            </button>
            <button
              type="button"
              onClick={handleTestInference}
              className="py-2.5 px-3 rounded-full bg-slate-100 border border-slate-300 text-xs font-bold text-slate-900 cursor-pointer"
            >
              Check Status
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleImportCustomModel()}
              disabled={importingModel}
              className="flex-1 py-2 px-3 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-200/70 disabled:opacity-50"
            >
              <FolderOpen size={13} />
              <span>{importingModel ? 'Importing...' : customModelName ? `Custom: ${customModelName}` : 'Import Custom .gguf'}</span>
            </button>
            {customModelName && (
              <button
                type="button"
                onClick={() => void handleResetDefaultModel()}
                disabled={importingModel}
                className="py-2 px-3 rounded-full bg-rose-50 border border-rose-200 text-[11px] font-bold text-rose-700 cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setChatOpen(true)}
            className="w-full py-2.5 px-3 rounded-full bg-cyan-50 border border-cyan-300/80 text-xs font-bold text-cyan-950 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-cyan-100/70 transition-colors"
          >
            <MessageSquare size={14} className="text-cyan-700" />
            <span>Chat with AI</span>
          </button>

          {chatOpen &&
            typeof document !== 'undefined' &&
            createPortal(
              <div className="fixed inset-0 z-[9999] flex flex-col bg-[#f6f9fe] text-slate-900">
              {/* Top ChatGPT-style Header with Back button on top left */}
              <header className="shrink-0 flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 backdrop-blur-md px-3 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setChatOpen(false)}
                    className="h-9 w-9 shrink-0 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                    title="Back to Settings"
                    aria-label="Back to Settings"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Sparkles size={14} className="text-cyan-600 shrink-0" />
                      <span className="text-sm font-bold text-slate-900 truncate">Cosmic Apply AI</span>
                    </div>
                    <p className="text-[10px] font-mono text-slate-500 truncate">
                      {customModelName || (selectedModel === 'qwen-0.5b' ? 'Qwen 2.5 0.5B • On-Device' : 'Qwen 2.5 1.5B • On-Device')}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setUseResumeContext((v) => !v)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                      useResumeContext
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}
                    title="Include your resume & persona in AI replies"
                  >
                    {useResumeContext ? 'Resume ON' : 'Resume OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setChatMessages([
                        {
                          id: 'welcome',
                          role: 'assistant',
                          text: 'Chat cleared. Ask me anything about your resume, cover letters, or job questions!',
                        },
                      ])
                    }
                    className="h-8 w-8 rounded-full text-slate-500 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                    title="Clear chat"
                    aria-label="Clear chat"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </header>

              {/* Full-Height Scrollable Conversation */}
              <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-4 flex flex-col gap-3">
                {chatMessages.map((m, idx) => {
                  const isLastAssistant =
                    m.role === 'assistant' && idx === chatMessages.length - 1;
                  const isWaitingFirstToken = isLastAssistant && chatSending && !m.text;
                  const isActivelyStreaming = isLastAssistant && chatSending && Boolean(m.text);

                  if (m.role === 'user') {
                    return (
                      <div
                        key={m.id}
                        className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-[#0F172A] px-3.5 py-2.5 text-[13px] leading-relaxed text-white whitespace-pre-wrap shadow-2xs select-text"
                      >
                        {m.text}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={m.id}
                      className="max-w-[94%] self-start rounded-2xl rounded-bl-sm bg-white border border-slate-200/90 px-3.5 py-2.5 shadow-2xs"
                    >
                      {isWaitingFirstToken ? (
                        <div className="flex items-center gap-2 py-0.5 text-xs font-medium text-slate-600">
                          <span className="inline-flex gap-1">
                            <span className="h-1.5 w-1.5 rounded-full bg-cyan-600 animate-bounce [animation-delay:-0.2s]" />
                            <span className="h-1.5 w-1.5 rounded-full bg-cyan-600 animate-bounce [animation-delay:-0.1s]" />
                            <span className="h-1.5 w-1.5 rounded-full bg-cyan-600 animate-bounce" />
                          </span>
                          <span>Thinking locally...</span>
                        </div>
                      ) : (
                        <>
                          <ChatMessageContent
                            text={m.text}
                            isStreaming={isActivelyStreaming}
                            onCopyToast={onSaveToast}
                          />
                          {!isActivelyStreaming && m.text && (
                            <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center gap-3 text-[11px] font-semibold text-slate-500">
                              <button
                                type="button"
                                onClick={() => {
                                  void copyTextSafely(m.text).then((ok) => {
                                    if (ok) onSaveToast('Reply copied');
                                  });
                                }}
                                className="inline-flex items-center gap-1 hover:text-cyan-700 cursor-pointer"
                                aria-label="Copy reply"
                              >
                                <Copy size={12} />
                                <span>Copy</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSpeakText(m.text)}
                                className="inline-flex items-center gap-1 hover:text-cyan-700 cursor-pointer"
                                aria-label="Read aloud"
                              >
                                <Volume2 size={12} />
                                <span>Listen</span>
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>

              {/* Bottom Quick Prompts + Pinned Composer */}
              <div className="shrink-0 border-t border-slate-200/80 bg-white/95 backdrop-blur-md px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {['Summarize my skills', 'Draft a short intro', 'Why hire me?'].map((quick) => (
                    <button
                      key={quick}
                      type="button"
                      disabled={chatSending}
                      onClick={() => void handleSendChat(undefined, quick)}
                      className="rounded-full bg-slate-100 hover:bg-cyan-50 border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-700 disabled:opacity-50 cursor-pointer"
                    >
                      {quick}
                    </button>
                  ))}
                </div>

                <form onSubmit={(e) => void handleSendChat(e)} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleVoiceInput}
                    disabled={chatSending}
                    className={`h-10 w-10 shrink-0 rounded-full border flex items-center justify-center cursor-pointer transition-colors ${
                      isListening
                        ? 'bg-rose-500 border-rose-600 text-white animate-pulse'
                        : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                    }`}
                    title="Voice input"
                    aria-label="Voice input"
                  >
                    <Mic size={16} />
                  </button>
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Message Cosmic Apply AI..."
                    className="flex-1 min-w-0 rounded-full border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-cyan-500 focus:bg-white"
                    disabled={chatSending}
                  />
                  <button
                    type="submit"
                    disabled={chatSending || !chatInput.trim()}
                    className="obsidian-cta h-10 w-10 shrink-0 rounded-full flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    aria-label="Send message"
                  >
                    <Send size={15} />
                  </button>
                </form>
              </div>
            </div>,
              document.body
            )}
          {llmState.isLoading && (
            <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-[#0F172A] transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(5, llmState.progressPercent || 10))}%` }}
              />
            </div>
          )}
          <p className="font-mono text-[11px] text-slate-700">
            {llmState.isLoading ? llmState.progressText || 'Loading local model...' : healthText}
          </p>
        </section>

        {/* Install Web App (PWA) & Desktop/Mobile Installer */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#09090B] flex items-center gap-1.5">
              <Smartphone size={15} />
              <span>Download &amp; Install App</span>
            </h2>
            <div className="flex items-center gap-1.5">
              {offlineReady && (
                <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold">
                  Offline Ready
                </span>
              )}
              {isInstalled && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  Installed
                </span>
              )}
            </div>
          </div>
          <p className="text-[11px] text-slate-600">
            Install the full app for offline access (Resume Studio, ATS Check, Profile, Alerts &amp; Settings). Internet is only needed when applying to jobs.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleInstallWebApp}
              className="obsidian-cta py-2.5 px-3 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Smartphone size={13} />
              <span>{isInstalled ? 'Installed' : 'Install Web App'}</span>
            </button>
            <a
              href="https://zero-apply.web.app"
              target="_blank"
              rel="noreferrer"
              className="py-2.5 px-3 rounded-full bg-slate-100 border border-slate-300 text-xs font-bold text-slate-900 flex items-center justify-center gap-1.5"
            >
              <Download size={13} />
              <span>Desktop / APK</span>
            </a>
          </div>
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

          {/* Liquid Glass Mode Toggle (Default Always ON) */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="min-w-0">
              <span className="text-xs font-semibold text-slate-800 block">Liquid Glass Mode</span>
              <span className="text-[10px] text-slate-500 block">
                Refractive water &amp; glass effect (turn off for solid UI)
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.liquidGlassEnabled !== false}
              aria-label="Liquid Glass Mode"
              onClick={() => {
                const nextVal = settings.liquidGlassEnabled === false;
                updateSettings({ liquidGlassEnabled: nextVal });
                onSaveToast(nextVal ? 'Liquid Glass Mode enabled' : 'Liquid Glass Mode turned off');
              }}
              className={`relative w-11 h-6 rounded-full transition-colors duration-150 shrink-0 cursor-pointer ${
                settings.liquidGlassEnabled !== false ? 'bg-[#0F172A]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                  settings.liquidGlassEnabled !== false ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <StudioVisualPicker
            label="Cursor Theme"
            icon={<Sparkles size={11} />}
            selectedId={cursorId}
            selectedName={activeTheme.name}
            selectedSub={activeTheme.tag}
            isOpen={openStudioPicker === 'theme'}
            onToggle={() => setOpenStudioPicker((prev) => (prev === 'theme' ? null : 'theme'))}
            getOptions={() =>
              CURSOR_THEMES.map((t) => ({
                id: t.id,
                name: t.name,
                subtitle: t.description,
                svg: formatStudioThumbSvg(
                  getCursorSvgMarkup(t, `mob-theme-${t.id}`, 'combined', pointerId, avatarId, 1),
                  '10 4 50 52'
                ),
              }))
            }
            onSelect={(item) => {
              setCursorId(item.id);
              saveStoredCursorId(item.id);
              updateSettings({ cursorTheme: item.id });
              setOpenStudioPicker(null);
            }}
          />

          <StudioVisualPicker
            label="Cursor Pointer"
            icon={<MousePointer2 size={11} />}
            selectedId={pointerId}
            selectedName={activePointerOpt.name}
            selectedSub={`${activePointerOpt.badge} • ${activePointerOpt.tag}`}
            isOpen={openStudioPicker === 'pointer'}
            onToggle={() => setOpenStudioPicker((prev) => (prev === 'pointer' ? null : 'pointer'))}
            getOptions={() =>
              CURSOR_POINTER_OPTIONS.map((p) => ({
                id: p.id,
                name: p.name,
                subtitle: p.description,
                svg: formatStudioThumbSvg(
                  getCustomCombinedCursorMarkup(p.id, avatarId, `mob-ptr-${p.id}`, 'cursor'),
                  '12 5 24 26'
                ),
              }))
            }
            onSelect={(item) => {
              setPointerId(item.id);
              saveStoredPointerId(item.id);
              onSaveToast(`Pointer updated: ${item.name}`);
              setOpenStudioPicker(null);
            }}
          />

          <StudioVisualPicker
            label="Companion Avatar"
            icon={<Bot size={11} />}
            selectedId={avatarId}
            selectedName={activeAvatarOpt.name}
            selectedSub={`${activeAvatarOpt.badge} • ${activeAvatarOpt.tag}`}
            isOpen={openStudioPicker === 'avatar'}
            onToggle={() => setOpenStudioPicker((prev) => (prev === 'avatar' ? null : 'avatar'))}
            getOptions={() =>
              CURSOR_AVATAR_OPTIONS.map((a) => ({
                id: a.id,
                name: a.name,
                subtitle: a.description,
                svg: formatStudioThumbSvg(
                  getCustomCombinedCursorMarkup(pointerId, a.id, `mob-avt-${a.id}`, 'avatar'),
                  '26 22 38 36'
                ),
              }))
            }
            onSelect={(item) => {
              setAvatarId(item.id);
              saveStoredAvatarId(item.id);
              onSaveToast(`Avatar updated: ${item.name}`);
              setOpenStudioPicker(null);
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600">Display Mode</span>
              <select
                value={displayMode}
                onChange={(e) => {
                  const val = e.target.value as CursorDisplayMode;
                  setDisplayMode(val);
                  saveStoredDisplayMode(val);
                  onSaveToast('Cursor display mode updated');
                }}
                className="liquid-glass-input w-full rounded-xl px-2.5 py-2 text-xs"
              >
                <option value="combined">Pointer + Avatar</option>
                <option value="cursor">Pointer Only</option>
                <option value="avatar">Avatar Only</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-600">Avatar Scale</span>
                <span className="font-mono text-[10px] font-bold text-slate-800">{avatarScale.toFixed(1)}×</span>
              </div>
              <input
                type="range"
                min={MIN_AVATAR_SCALE}
                max={MAX_AVATAR_SCALE}
                step={0.1}
                value={avatarScale}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setAvatarScale(val);
                  saveStoredAvatarScale(val);
                }}
                className="w-full accent-[#0F172A] mt-1.5"
              />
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

          <div className="flex flex-col gap-2.5 pt-1">
            {SETTING_TOGGLES.map((item) => {
              const enabled = Boolean(settings[item.key]);
              return (
                <div key={item.key} className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-800">{item.label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={item.label}
                    onClick={() => updateSettings({ [item.key]: !enabled })}
                    className={`relative w-11 h-6 rounded-full transition-colors duration-150 shrink-0 cursor-pointer ${
                      enabled ? 'bg-[#0F172A]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                        enabled ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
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
          <button
            type="button"
            onClick={handleResetDefaults}
            className="w-full py-2 rounded-full bg-slate-100 border border-slate-300 text-xs font-bold text-slate-900 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw size={13} />
            <span>Reset Preferences to Defaults</span>
          </button>
        </section>
      </div>
    </div>
  );
};
