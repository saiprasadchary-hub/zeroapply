import React, { useEffect, useState } from "react";
import { checkOllamaStatus, type OllamaStatus } from "../llm/ollamaClient";
import { getWebLlmState, initWebLlmEngine, subscribeWebLlmState, type WebLlmEngineState } from "../llm/webLlmEngine";
import { Cpu, CheckCircle2, Sparkles, Loader2 } from "lucide-react";

export const OllamaStatusIndicator: React.FC = () => {
  const [status, setStatus] = useState<OllamaStatus>({
    online: false,
    modelAvailable: false,
    modelName: "qwen2.5:1.5b",
  });
  const [webState, setWebState] = useState<WebLlmEngineState>(getWebLlmState());

  const isReady = webState.isReady || (status.online && status.modelAvailable);
  const isLoading = webState.isLoading;

  useEffect(() => {
    // Auto initialize in-app embedded Qwen 2.5 engine in background
    initWebLlmEngine().catch((err) => console.warn("[OllamaStatusIndicator] Auto-init notice:", err));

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
    const interval = setInterval(verifyStatus, 8000);

    return () => {
      mounted = false;
      unsubscribe();
      clearInterval(interval);
    };
  }, []);

  return (
    <div
      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold border transition-all ${
        isReady
          ? "bg-emerald-50 text-emerald-700 border-emerald-300 shadow-xs"
          : isLoading
          ? "bg-amber-50 text-amber-700 border-amber-300"
          : "bg-zinc-100 text-zinc-600 border-zinc-300"
      }`}
      title={
        isReady
          ? "Qwen 2.5 1.5B (Embedded In-App Engine) is ready for auto-apply"
          : isLoading
          ? `${webState.progressText} (${webState.progressPercent}%)`
          : "Qwen 2.5 1.5B standby; instantaneous smart heuristic solver active"
      }
    >
      {isLoading ? (
        <Loader2 size={12} className="text-amber-600 animate-spin" />
      ) : (
        <Cpu size={12} className={isReady ? "text-emerald-600 animate-pulse" : "text-zinc-500"} />
      )}
      <span>
        {isLoading
          ? `Loading Qwen: ${webState.progressPercent}%`
          : isReady
          ? "Qwen 1.5B: Active"
          : "Qwen 1.5B: Ready"}
      </span>
      {isReady ? (
        <CheckCircle2 size={11} className="text-emerald-600" />
      ) : (
        <Sparkles size={11} className="text-zinc-400" />
      )}
    </div>
  );
};
