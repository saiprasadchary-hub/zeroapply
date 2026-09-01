import {
  CreateMLCEngine,
  CreateWebWorkerMLCEngine,
  type MLCEngineInterface,
  type InitProgressReport,
  prebuiltAppConfig,
  type AppConfig,
} from "@mlc-ai/web-llm";
import WebLlmWorker from "./webLlmWorker?worker";

export const EMBEDDED_MODEL_ID = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
export const DISPLAY_MODEL_NAME = "qwen2.5:1.5b";

const getBaseModelUrl = () => {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/models/qwen2.5-1.5b/`;
  }
  return "http://localhost:5173/models/qwen2.5-1.5b/";
};

export const getLocalAppConfig = (): AppConfig => {
  const prebuilt = prebuiltAppConfig.model_list.find((m) => m.model_id === EMBEDDED_MODEL_ID);
  const modelLib = prebuilt?.model_lib || "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_48/Qwen2-1.5B-Instruct-q4f32_1_cs1k-webgpu.wasm";
  return {
    model_list: [
      {
        model: getBaseModelUrl(),
        model_id: EMBEDDED_MODEL_ID,
        model_lib: modelLib,
        vram_required_MB: 1200,
        low_resource_required: true,
      },
      ...prebuiltAppConfig.model_list,
    ],
  };
};

export interface WebLlmEngineState {
  isReady: boolean;
  isLoading: boolean;
  isSupported: boolean;
  progressText: string;
  progressPercent: number;
  error?: string;
  tokensPerSec?: number;
}

let engineInstance: MLCEngineInterface | null = null;
let initPromise: Promise<boolean> | null = null;
const stateListeners = new Set<(state: WebLlmEngineState) => void>();

let currentState: WebLlmEngineState = {
  isReady: false,
  isLoading: false,
  isSupported: typeof navigator !== "undefined" && Boolean((navigator as any).gpu),
  progressText: "Engine Standby",
  progressPercent: 0,
};

function updateState(partial: Partial<WebLlmEngineState>) {
  currentState = { ...currentState, ...partial };
  for (const listener of stateListeners) {
    try {
      listener(currentState);
    } catch (e) {
      console.warn("[WebLLM] Listener error:", e);
    }
  }
}

export function getWebLlmState(): WebLlmEngineState {
  return currentState;
}

export function subscribeWebLlmState(listener: (state: WebLlmEngineState) => void): () => void {
  stateListeners.add(listener);
  listener(currentState);
  return () => {
    stateListeners.delete(listener);
  };
}

export async function isWebGpuAvailable(): Promise<boolean> {
  if (typeof navigator === "undefined" || !(navigator as any).gpu) {
    return false;
  }
  try {
    const adapter = await (navigator as any).gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

export async function initWebLlmEngine(onProgress?: (report: InitProgressReport) => void): Promise<boolean> {
  if (engineInstance && currentState.isReady) {
    return true;
  }
  if (initPromise) {
    return initPromise;
  }

  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return false;
  }

  initPromise = (async () => {
    try {
      const hasGpu = await isWebGpuAvailable();
      if (!hasGpu) {
        updateState({
          isSupported: false,
          isLoading: false,
          progressText: "WebGPU acceleration unavailable on current device",
        });
        return false;
      }

      updateState({
        isLoading: true,
        isSupported: true,
        progressText: "Loading Qwen 2.5 from local folder...",
        progressPercent: 10,
        error: undefined,
      });

      const progressCallback = (report: InitProgressReport) => {
        const percent = Math.round((report.progress || 0) * 100);
        let text = report.text || "Loading local model weights...";
        if (text.includes("Loading model")) {
          text = "Loading Qwen 2.5 from project folder...";
        }
        updateState({
          isLoading: true,
          progressText: text,
          progressPercent: percent,
        });
        if (onProgress) {
          onProgress(report);
        }
      };

      try {
        const worker = new WebLlmWorker();
        engineInstance = await CreateWebWorkerMLCEngine(worker, EMBEDDED_MODEL_ID, {
          appConfig: getLocalAppConfig(),
          initProgressCallback: progressCallback,
          logLevel: "WARN",
        });
      } catch (workerErr) {
        console.warn("[WebLLM] WebWorker initialization failed, trying direct CreateMLCEngine:", workerErr);
        try {
          engineInstance = await CreateMLCEngine(EMBEDDED_MODEL_ID, {
            appConfig: getLocalAppConfig(),
            initProgressCallback: progressCallback,
            logLevel: "WARN",
          });
        } catch (localErr) {
          console.warn("[WebLLM] Local model weights load failed, falling back to prebuilt CDN config:", localErr);
          engineInstance = await CreateMLCEngine(EMBEDDED_MODEL_ID, {
            appConfig: prebuiltAppConfig,
            initProgressCallback: progressCallback,
            logLevel: "WARN",
          });
        }
      }

      updateState({
        isReady: true,
        isLoading: false,
        progressText: "Qwen 2.5 1.5B: Active",
        progressPercent: 100,
      });

      return true;
    } catch (err: any) {
      console.warn("[WebLLM] Engine initialization notice:", err);
      updateState({
        isReady: false,
        isLoading: false,
        error: err?.message || "Failed to initialize WebLLM engine",
        progressText: "Engine Standby",
      });
      engineInstance = null;
      return false;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export async function queryWebLlm(
  prompt: string,
  options?: {
    systemPrompt?: string;
    temperature?: number;
    maxTokens?: number;
    stop?: string[];
  }
): Promise<string | null> {
  try {
    if (!engineInstance || !currentState.isReady) {
      const ok = await initWebLlmEngine();
      if (!ok || !engineInstance) {
        return null;
      }
    }

    const messages: Array<{ role: "system" | "user"; content: string }> = [];
    if (options?.systemPrompt) {
      messages.push({ role: "system", content: options.systemPrompt });
    }
    messages.push({ role: "user", content: prompt });

    const completion = await engineInstance.chat.completions.create({
      messages,
      temperature: options?.temperature ?? 0.2,
      max_tokens: options?.maxTokens ?? 512,
      stop: options?.stop,
    });

    const choice = completion.choices[0];
    const answer = choice?.message?.content || "";
    return answer.trim();
  } catch (err) {
    console.warn("[WebLLM] Inference error:", err);
    return null;
  }
}
