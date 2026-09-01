import React, { useEffect, useState } from 'react';
import { User, Globe, ClipboardCheck, FileText, Cpu, CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import type { NavTab } from './MobileBottomNav';
import { UserProfileMenu } from '../auth/UserProfileMenu';
import { checkOllamaStatus, type OllamaStatus } from '../agent/llm/ollamaClient';
import { getWebLlmState, initWebLlmEngine, subscribeWebLlmState, type WebLlmEngineState } from '../agent/llm/webLlmEngine';
import logoImg from '../assets/logo.png';

interface HeaderProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
}

export const Header: React.FC<HeaderProps> = ({ activeTab, setActiveTab }) => {
  const [status, setStatus] = useState<OllamaStatus>({
    online: false,
    modelAvailable: false,
    modelName: 'qwen2.5:1.5b',
  });
  const [webState, setWebState] = useState<WebLlmEngineState>(getWebLlmState());

  const isReady = webState.isReady || (status.online && status.modelAvailable);
  const isLoading = webState.isLoading;

  useEffect(() => {
    initWebLlmEngine().catch(() => {});

    const unsubscribe = subscribeWebLlmState((state) => {
      setWebState(state);
    });

    let mounted = true;
    const verifyStatus = async () => {
      const res = await checkOllamaStatus();
      if (mounted) {
        setStatus(res);
      }
    };

    verifyStatus();
    const interval = setInterval(verifyStatus, 6000);

    return () => {
      mounted = false;
      unsubscribe();
      clearInterval(interval);
    };
  }, []);

  return (
    <header className="bg-white border-b border-zinc-200/90 flex justify-between items-center w-full px-4 sm:px-6 md:px-8 h-14 md:h-16 z-40 shrink-0 shadow-2xs">
      <div className="flex items-center gap-4 md:gap-6 min-w-0 flex-1">
        {/* Brand Logo & Name */}
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src={logoImg}
            alt="ZeroApply Logo"
            className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0"
          />
          <span className="font-black text-base sm:text-lg md:text-xl tracking-tight text-zinc-900 font-sans">
            ZeroApply
          </span>
        </div>

        {/* Desktop View Switcher Tabs (Segmented Control) */}
        <div className="hidden md:flex items-center gap-2.5">
          <nav aria-label="Desktop Navigation" className="flex items-center bg-zinc-100/90 p-1 rounded-xl border border-zinc-200/70 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'dashboard'
                  ? 'bg-white text-zinc-900 shadow-2xs font-bold border border-zinc-200/60'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              <User size={13} className={activeTab === 'dashboard' ? 'text-zinc-900 shrink-0' : 'text-zinc-400 shrink-0'} />
              <span>Persona &amp; Dashboard</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('browser')}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'browser'
                  ? 'bg-white text-zinc-900 shadow-2xs font-bold border border-zinc-200/60'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              <Globe size={13} className={activeTab === 'browser' ? 'text-zinc-900 shrink-0' : 'text-zinc-400 shrink-0'} />
              <span>Agent Browser</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('qa')}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'qa'
                  ? 'bg-white text-zinc-900 shadow-2xs font-bold border border-zinc-200/60'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              <ClipboardCheck size={13} className={activeTab === 'qa' ? 'text-zinc-900 shrink-0' : 'text-zinc-400 shrink-0'} />
              <span>Submission Check</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('resume')}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'resume'
                  ? 'bg-zinc-900 text-white shadow-2xs font-bold'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              <FileText size={13} className={activeTab === 'resume' ? 'text-white shrink-0' : 'text-zinc-400 shrink-0'} />
              <span>Resume Studio</span>
            </button>
          </nav>

          {/* LLM Status Indicator Beside Resume Studio */}
          <button
            type="button"
            onClick={() => {
              if (!isReady && !isLoading) {
                initWebLlmEngine().catch(() => {});
              }
            }}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-mono font-bold border transition-all shrink-0 shadow-2xs cursor-pointer ${
              isReady
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300/80'
                : isLoading
                ? 'bg-amber-50 text-amber-700 border-amber-300/80 animate-pulse'
                : 'bg-rose-50 text-rose-700 border-rose-200/80 hover:bg-rose-100'
            }`}
            title={
              isReady
                ? 'Qwen 2.5 1.5B (Embedded Engine / Ollama) is active and ready to solve screening questions'
                : isLoading
                ? `Loading local model weights (${webState.progressPercent}%)...`
                : 'LLM engine standby. Click to initialize, or smart heuristics will answer automatically.'
            }
          >
            {isLoading ? (
              <Loader2 size={12} className="text-amber-600 animate-spin shrink-0" />
            ) : isReady ? (
              <CheckCircle2 size={12} className="text-emerald-600 shrink-0" />
            ) : (
              <XCircle size={12} className="text-rose-600 shrink-0" />
            )}
            <span className="tracking-tight">
              {isLoading
                ? `Loading LLM (${webState.progressPercent}%)`
                : isReady
                ? 'LLM is active'
                : 'LLM is not active'}
            </span>
          </button>
        </div>
      </div>

      {/* Right-Side User Profile */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <UserProfileMenu />
      </div>
    </header>
  );
};
