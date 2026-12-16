import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, LogOut, Palette, MousePointer2, Bot, ChevronDown, Check, MessageSquare, Send, Square, Trash2, Mic, Volume2, ArrowLeft, Copy } from 'lucide-react';
import { ChatMessageContent, copyTextSafely } from './ChatMessageContent';
import type { PersonaData, ApplyMode } from '../types';
import { useAuth } from '../auth/AuthContext';
import { FirebaseCloudSync } from '../services/firebase/cloudSyncService';
import {
  loadStoredSettings,
  saveStoredSettings,
  type AppSettings,
} from '../settings/settingsManager';
import { checkOllamaHealth, ollamaClient } from '../agent/localLlm/ollamaClient';
import {
  abortEmbeddedLlm,
  generateWebLlmResponse,
  getWebLlmState,
  initWebLlmEngine,
  subscribeWebLlmState,
  type WebLlmEngineState,
} from '../agent/llm/webLlmEngine';
import {
  CURSOR_POINTER_OPTIONS,
  CURSOR_AVATAR_OPTIONS,
  MIN_AVATAR_SCALE,
  MAX_AVATAR_SCALE,
  loadStoredPointerId,
  saveStoredPointerId,
  loadStoredAvatarId,
  saveStoredAvatarId,
  loadStoredDisplayMode,
  saveStoredDisplayMode,
  loadStoredAvatarScale,
  saveStoredAvatarScale,
  getPointerOption,
  getAvatarOption,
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

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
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
      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
        {icon}
        <span>{label}</span>
      </span>
      <button
        type="button"
        onClick={onToggle}
        className="liquid-glass-input w-full rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
      >
        <div className="min-w-0">
          <span className="text-xs font-bold text-slate-900 dark:text-white block truncate">{selectedName}</span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">{selectedSub}</span>
        </div>
        <ChevronDown size={15} className={`text-slate-500 dark:text-slate-300 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && (
        <div className="rounded-xl border border-slate-200 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10 shadow-md">
          {options.map((item) => {
            const selected = item.id === selectedId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item)}
                className={`w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer ${
                  selected ? 'bg-slate-900/5 dark:bg-white/10' : 'hover:bg-slate-50 dark:hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 p-1 rounded-lg bg-[#121417] border border-slate-700/80 flex items-center justify-center shrink-0 overflow-hidden">
                    <div className="w-full h-full pointer-events-none" dangerouslySetInnerHTML={{ __html: item.svg }} />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-white block truncate">{item.name}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">{item.subtitle}</span>
                  </div>
                </div>
                {selected && <Check size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />}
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

const ACCENT_SWATCHES: Array<{ id: AppSettings['accentColor']; label: string; hex: string }> = [
  { id: 'cyan', label: 'Cyan', hex: '#0891b2' },
  { id: 'indigo', label: 'Indigo', hex: '#4f46e5' },
  { id: 'emerald', label: 'Emerald', hex: '#059669' },
  { id: 'violet', label: 'Violet', hex: '#7c3aed' },
  { id: 'amber', label: 'Amber', hex: '#d97706' },
];

export const MobileSettingsView: React.FC<MobileSettingsViewProps> = ({
  persona,
  setPersona,
  onSaveToast,
}) => {
  const { user, isGuest, logout } = useAuth();
  const [settings, setSettings] = useState<AppSettings>(() => loadStoredSettings());
  const [pointerId, setPointerId] = useState<CursorPointerId>(() => loadStoredPointerId());
  const [avatarId, setAvatarId] = useState<CursorAvatarId>(() => loadStoredAvatarId());
  const [displayMode, setDisplayMode] = useState<CursorDisplayMode>(() => loadStoredDisplayMode());
  const [avatarScale, setAvatarScale] = useState<number>(() => loadStoredAvatarScale());
  const [openStudioPicker, setOpenStudioPicker] = useState<'pointer' | 'avatar' | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [customModelName, setCustomModelName] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<
    Array<{ id: string; role: 'user' | 'assistant'; text: string }>
  >([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Hi! I am your on-device Local AI. Ask me anything about your resume, cover letters, or job questions.',
    },
  ]);
  const chatAbortedRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [llmState, setLlmState] = useState<WebLlmEngineState>(() => getWebLlmState());

  const activePointerOpt = useMemo(() => getPointerOption(pointerId), [pointerId]);
  const activeAvatarOpt = useMemo(() => getAvatarOption(avatarId), [avatarId]);
  const liveCombinedStudioSvg = useMemo(
    () =>
      formatStudioThumbSvg(
        getCustomCombinedCursorMarkup(pointerId, avatarId, 'settings-live-combo', displayMode, avatarScale),
        '4 2 58 58'
      ),
    [pointerId, avatarId, displayMode, avatarScale]
  );

  useEffect(() => {
    const unsubLlm = subscribeWebLlmState(setLlmState);
    return () => {
      unsubLlm();
    };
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
              addListener?: (
                eventName: 'ttsState',
                cb: (ev: { utteranceId?: string; state?: string }) => void
              ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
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
    let ttsHandle: { remove: () => Promise<void> | void } | null = null;
    if (androidLlm?.addListener) {
      const sub = androidLlm.addListener('ttsState', (ev) => {
        if (ev?.state === 'done' || ev?.state === 'error') {
          setSpeakingMsgId(null);
        }
      });
      if (typeof (sub as Promise<{ remove: () => Promise<void> }>).then === 'function') {
        void (sub as Promise<{ remove: () => Promise<void> }>).then((h) => {
          ttsHandle = h;
        });
      } else {
        ttsHandle = sub as { remove: () => void };
      }
    }
    return () => {
      if (ttsHandle) void ttsHandle.remove();
    };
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

  // Resume context stays always enabled with a deterministic system prefix focused strictly on work & skills.
  const resumeSystemPrompt = useMemo(() => {
    const skills = (persona.techStack || []).slice(0, 12).join(', ');
    const roles = (persona.targetRoles || []).slice(0, 4).join(', ');
    const summary = (persona.summary || '').trim().slice(0, 220);
    const workSnippet =
      ` Candidate: ${persona.fullName || 'Applicant'}` +
      (roles ? `; Target Roles: ${roles}` : '') +
      (skills ? `; Skills: ${skills}` : '') +
      (summary ? `; Work Summary: ${summary}` : '') +
      '.';

    return (
      `You are Cosmic Apply AI, an on-device career assistant.${workSnippet} ` +
      'Focus strictly on skills, projects, and work experience. Never mention or guess age, birth year, or personal demographics. ' +
      'For intros or summaries, write in confident first-person ("I") when appropriate, or crisp bullet points, and use fenced code blocks (```lang) for code.'
    );
  }, [
    persona.fullName,
    persona.techStack,
    persona.targetRoles,
    persona.summary,
  ]);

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

  const handleStopSpeaking = async () => {
    setSpeakingMsgId(null);
    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: { stopSpeaking?: () => Promise<void> };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalLlm;
    if (androidLlm?.stopSpeaking) {
      await androidLlm.stopSpeaking().catch(() => {});
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  };

  const handleSpeakText = async (msgId: string, text: string) => {
    if (speakingMsgId === msgId) {
      await handleStopSpeaking();
      return;
    }
    const cleanSpeech = stripMarkdownForSpeech(text);
    if (!cleanSpeech) return;

    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: { speak?: (opts: { text: string; utteranceId?: string }) => Promise<void> };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalLlm;

    if (androidLlm?.speak) {
      setSpeakingMsgId(msgId);
      try {
        await androidLlm.speak({ text: cleanSpeech, utteranceId: msgId });
        return;
      } catch {
        setSpeakingMsgId(null);
      }
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onSaveToast('Read aloud is not supported on this device');
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleanSpeech);
    utter.rate = 1.02;
    utter.onend = () => setSpeakingMsgId(null);
    utter.onerror = () => setSpeakingMsgId(null);
    setSpeakingMsgId(msgId);
    window.speechSynthesis.speak(utter);
  };

  const handleStopChat = async () => {
    chatAbortedRef.current = true;
    await abortEmbeddedLlm().catch(() => {});
  };

  const handleSendChat = async (event?: React.FormEvent, overridePrompt?: string) => {
    event?.preventDefault();
    const prompt = (overridePrompt ?? chatInput).trim();
    if (!prompt || chatSending) return;
    chatAbortedRef.current = false;
    const nowTs = Date.now();
    const userMsg = { id: `u-${nowTs}`, role: 'user' as const, text: prompt };
    const replyId = `a-${nowTs + 1}`;
    const recentHistory = chatMessages
      .filter((m) => m.id !== 'welcome' && m.text && !m.text.startsWith('Error:'))
      .slice(-3);
    setChatMessages((prev) => [...prev, userMsg]);
    if (!overridePrompt) setChatInput('');
    setChatSending(true);

    const androidLlm = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalLlm?: {
              generateStream?: (opts: { prompt: string; maxTokens?: number; requestId?: string }) => Promise<{
                text: string;
                tokensPerSec?: number;
                ttftMs?: number;
                tokenCount?: number;
              }>;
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
      const targetMaxTokens = coding ? 720 : isLong ? 380 : 160;

      if (androidLlm?.generateStream && androidLlm.addListener) {
        const requestId = `chat_${nowTs}`;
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

        const historyTurns = recentHistory
          .map((m) => `<|im_start|>${m.role}\n${m.text}<|im_end|>\n`)
          .join('');
        const fullPrompt = `<|im_start|>system\n${resumeSystemPrompt}<|im_end|>\n${historyTurns}<|im_start|>user\n${prompt}<|im_end|>\n<|im_start|>assistant\n`;
        const res = await androidLlm.generateStream({ prompt: fullPrompt, maxTokens: targetMaxTokens, requestId });
        if (flushRaf) {
          window.cancelAnimationFrame(flushRaf);
          flushRaf = 0;
        }
        streamBuffer = '';
        const finalClean =
          (res?.text || '').trim() ||
          (chatAbortedRef.current ? 'Generation stopped.' : 'I could not generate a response.');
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
          resumeSystemPrompt,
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

  const initials = (user?.displayName || persona?.fullName || 'ZA')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="mobile-liquid-stage min-h-full w-full overflow-y-auto pb-24">
      <header className="px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Settings</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Account, Cosmic AI, appearance, and automation</p>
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

        {/* Chat with AI */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#09090B] dark:text-white flex items-center gap-1.5">
                <MessageSquare size={15} />
                <span>Cosmic Apply AI</span>
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Private on-device chat for resumes, cover letters, and interview prep
              </p>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-[10px] font-bold shrink-0">
              {llmState.isLoading ? `${llmState.progressPercent || 0}%` : llmState.isReady ? 'Ready' : 'Offline AI'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setChatOpen(true)}
            className="obsidian-cta w-full min-h-[44px] py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
          >
            <MessageSquare size={15} />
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
                    onClick={() => {
                      void handleStopSpeaking();
                      setChatOpen(false);
                    }}
                    className="h-9 w-9 shrink-0 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                    title="Back to Settings"
                    aria-label="Back to Settings"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div className="min-w-0">
                    <span className="text-sm font-bold text-slate-900 block truncate">Cosmic Apply AI</span>
                    <p className="text-[10px] font-mono text-slate-500 truncate">
                      {customModelName || 'Qwen 2.5 1.5B • On-Device'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      void handleStopSpeaking();
                      setChatMessages([
                        {
                          id: 'welcome',
                          role: 'assistant',
                          text: 'Chat cleared. Ask me anything about your resume, cover letters, or job questions!',
                        },
                      ]);
                    }}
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
                            <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center gap-4 text-[11px] font-semibold text-slate-500">
                              <button
                                type="button"
                                onClick={() => {
                                  void copyTextSafely(m.text).then((ok) => {
                                    if (ok) {
                                      setCopiedMsgId(m.id);
                                      window.setTimeout(() => {
                                        setCopiedMsgId((cur) => (cur === m.id ? null : cur));
                                      }, 1500);
                                      onSaveToast('Reply copied');
                                    }
                                  });
                                }}
                                className="inline-flex items-center gap-1 hover:text-cyan-700 cursor-pointer"
                                aria-label="Copy reply"
                              >
                                {copiedMsgId === m.id ? (
                                  <>
                                    <Check size={12} className="text-emerald-600" />
                                    <span className="text-emerald-700">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSpeakText(m.id, m.text)}
                                className={`inline-flex items-center gap-1 cursor-pointer ${
                                  speakingMsgId === m.id ? 'text-cyan-700' : 'hover:text-cyan-700'
                                }`}
                                aria-label={speakingMsgId === m.id ? 'Stop reading' : 'Read aloud'}
                              >
                                {speakingMsgId === m.id ? (
                                  <>
                                    <Square size={11} fill="currentColor" />
                                    <span>Stop</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 size={12} />
                                    <span>Listen</span>
                                  </>
                                )}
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
                  {chatSending ? (
                    <button
                      type="button"
                      onClick={() => void handleStopChat()}
                      className="h-10 w-10 shrink-0 rounded-full bg-rose-600 text-white hover:bg-rose-700 flex items-center justify-center shadow-2xs cursor-pointer"
                      aria-label="Stop generating"
                      title="Stop generating"
                    >
                      <Square size={14} fill="currentColor" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!chatInput.trim()}
                      className="obsidian-cta h-10 w-10 shrink-0 rounded-full flex items-center justify-center disabled:opacity-40 cursor-pointer"
                      aria-label="Send message"
                    >
                      <Send size={15} />
                    </button>
                  )}
                </form>
              </div>
            </div>,
              document.body
            )}
        </section>

        {/* Appearance & Cursor Studio */}
        <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3.5">
          <h2 className="text-sm font-bold text-[#09090B] dark:text-white flex items-center gap-1.5">
            <Palette size={15} />
            <span>Appearance &amp; Cursor Studio</span>
          </h2>

          {/* Theme Pill Buttons */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Theme</span>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-white/10 p-1 rounded-xl">
              {(['light', 'dark', 'system'] as const).map((t) => {
                const active = settings.theme === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => updateSettings({ theme: t })}
                    className={`min-h-[34px] rounded-lg text-xs font-semibold capitalize transition cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Text Size Pill Buttons */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Text Size</span>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-white/10 p-1 rounded-xl">
              {(['small', 'medium', 'large'] as const).map((sz) => {
                const active = settings.textSize === sz;
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => updateSettings({ textSize: sz })}
                    className={`min-h-[34px] rounded-lg text-xs font-semibold capitalize transition cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {sz}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Accent Color Swatches */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Accent Color</span>
            <div className="flex flex-wrap gap-1.5">
              {ACCENT_SWATCHES.map((swatch) => {
                const active = settings.accentColor === swatch.id;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => updateSettings({ accentColor: swatch.id })}
                    className={`min-h-[34px] px-3 rounded-full border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white shadow-2xs'
                        : 'bg-white/85 dark:bg-white/10 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/15'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: swatch.hex }} />
                    <span>{swatch.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Liquid Glass Mode Toggle */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="min-w-0">
              <span className="text-xs font-semibold text-slate-800 dark:text-white block">Liquid Glass Mode</span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block">
                Refractive glass cards (turn off for solid UI)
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
              onSaveToast(`Pointer: ${item.name}`);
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
              onSaveToast(`Avatar: ${item.name}`);
              setOpenStudioPicker(null);
            }}
          />

          {/* Display Mode Buttons */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Display Mode</span>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-white/10 p-1 rounded-xl">
              {(
                [
                  { id: 'combined', label: 'Both' },
                  { id: 'cursor', label: 'Pointer' },
                  { id: 'avatar', label: 'Avatar' },
                ] as const
              ).map((m) => {
                const active = displayMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setDisplayMode(m.id);
                      saveStoredDisplayMode(m.id);
                      onSaveToast(`Display mode: ${m.label}`);
                    }}
                    className={`min-h-[34px] rounded-lg text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Avatar Scale */}
          <label className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Avatar Scale</span>
              <span className="font-mono text-[11px] font-bold text-slate-800 dark:text-white">{avatarScale.toFixed(1)}×</span>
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
              className="w-full accent-[#0F172A] dark:accent-white mt-0.5"
            />
          </label>

          {/* Live Combined Preview (Pointer + Companion Avatar together just like live AutoApply) */}
          <div className="rounded-2xl bg-[#0B1220] border border-slate-700/80 p-3 flex items-center gap-3.5">
            <div className="w-16 h-16 rounded-xl bg-slate-950/90 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden p-1.5">
              <div
                className="w-full h-full pointer-events-none"
                dangerouslySetInnerHTML={{ __html: liveCombinedStudioSvg }}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Live Applying Duo
              </div>
              <div className="text-xs font-bold text-white truncate mt-0.5">
                {displayMode === 'avatar'
                  ? activeAvatarOpt.name
                  : displayMode === 'cursor'
                  ? activePointerOpt.name
                  : `${activePointerOpt.name} + ${activeAvatarOpt.name}`}
              </div>
              <div className="text-[10.5px] text-slate-400 truncate mt-0.5">
                {displayMode === 'combined'
                  ? 'Both cursor pointer & avatar active while applying'
                  : displayMode === 'cursor'
                  ? 'Showing pointer only while applying'
                  : 'Showing companion avatar only while applying'}
              </div>
            </div>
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
      </div>
    </div>
  );
};
