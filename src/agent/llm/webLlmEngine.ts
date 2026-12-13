import { refreshSalaryRate } from '../localLlm/salaryExchange';
import { assertSecureStorageHealthy } from '../../services/secureStorage';
import { beginInference, finishInference } from '../telemetry/agentHealth';
export interface WebLlmEngineState {
  isReady: boolean;
  isLoading: boolean;
  progressText?: string;
  progressPercent?: number;
  modelName?: string;
  error?: string;
  supportsVision?: boolean;
  supportsStructuredOutput?: boolean;
}

let currentState: WebLlmEngineState = {
  isReady: false, isLoading: false, progressText: 'AI standby', progressPercent: 0,
  modelName: 'Qwen2.5 1.5B (built-in)',
};
const subscribers = new Set<(state: WebLlmEngineState) => void>();
let startup: Promise<void> | null = null;
let sessionVersion = 0;
let bridgeSubscribed = false;

export function getWebLlmState(): WebLlmEngineState { return { ...currentState }; }
function updateState(state: WebLlmEngineState): void {
  currentState = { ...state };
  for (const subscriber of subscribers) subscriber(getWebLlmState());
}
function getNativeAndroidLlmPlugin():
  | {
      initModel: () => Promise<{ ready: boolean; modelPath?: string }>;
      isReady: () => Promise<{ ready: boolean }>;
      generate: (opts: { prompt: string; maxTokens?: number }) => Promise<{ text: string }>;
    }
  | undefined {
  if (typeof window === 'undefined') return undefined;
  const cap = (window as unknown as { Capacitor?: { Plugins?: { LocalLlm?: unknown } } }).Capacitor;
  return cap?.Plugins?.LocalLlm as
    | {
        initModel: () => Promise<{ ready: boolean; modelPath?: string }>;
        isReady: () => Promise<{ ready: boolean }>;
        generate: (opts: { prompt: string; maxTokens?: number }) => Promise<{ text: string }>;
      }
    | undefined;
}

export function subscribeWebLlmState(callback: (state: WebLlmEngineState) => void): () => void {
  if (!bridgeSubscribed && typeof window !== 'undefined' && window.zeroApply?.onEmbeddedLlmState) {
    bridgeSubscribed = true;
    window.zeroApply.onEmbeddedLlmState(updateState);
    void window.zeroApply.getEmbeddedLlmStatus?.().then(updateState).catch(() => {});
  } else if (!bridgeSubscribed) {
    const androidLlm = getNativeAndroidLlmPlugin();
    if (androidLlm) {
      bridgeSubscribed = true;
      void androidLlm
        .isReady()
        .then((res) => {
          if (res?.ready) {
            updateState({
              isReady: true,
              isLoading: false,
              progressPercent: 100,
              progressText: 'Bundled Qwen2.5 0.5B ready',
              modelName: 'Qwen2.5 0.5B (Android On-Device)',
            });
          }
        })
        .catch(() => {});
    }
  }
  subscribers.add(callback);
  callback(getWebLlmState());
  return () => { subscribers.delete(callback); };
}

// Only explicit application start controls grant a session. Observation and generation cannot wake it.
export function initWebLlmEngine(trigger: 'review-start' | 'browser-start'): Promise<void> {
  assertSecureStorageHealthy();
  if (trigger !== 'review-start' && trigger !== 'browser-start') return Promise.reject(new Error('Click Review & start AutoApply to load built-in AI.'));
  if (startup) return startup;
  if (currentState.isReady) return refreshSalaryRate().catch(() => undefined);
  const bridge = typeof window === 'undefined' ? undefined : window.zeroApply;
  const androidLlm = getNativeAndroidLlmPlugin();
  if (!bridge?.startEmbeddedLlm && !androidLlm) {
    return Promise.reject(new Error('Built-in AI is available in the ZeroApply app.'));
  }
  const version = ++sessionVersion;
  updateState({ ...currentState, isLoading: true, error: undefined, progressText: 'Loading built-in AI…' });
  const loading = androidLlm && !bridge?.startEmbeddedLlm
    ? Promise.all([androidLlm.initModel(), refreshSalaryRate().catch(() => undefined)]).then(([res]) => {
        if (version !== sessionVersion) throw new Error('AutoApply startup cancelled.');
        if (!res?.ready) throw new Error('Failed to load bundled Android GGUF model.');
        updateState({
          isReady: true,
          isLoading: false,
          progressPercent: 100,
          progressText: 'Bundled Qwen2.5 0.5B ready',
          modelName: 'Qwen2.5 0.5B (Android On-Device)',
        });
      })
    : Promise.all([bridge!.startEmbeddedLlm!(), refreshSalaryRate().catch(() => undefined)]).then(([state]) => {
        if (version !== sessionVersion) throw new Error('AutoApply startup cancelled.');
        updateState(state);
      });
  const tracked = loading.catch((error: unknown) => {
    if (version === sessionVersion) updateState({ ...currentState, isLoading: false, isReady: false, error: error instanceof Error ? error.message : 'Built-in AI failed to start.' });
    throw error;
  }).finally(() => { if (startup === tracked) startup = null; });
  startup = tracked;
  return tracked;
}

export async function ensureEmbeddedModelReady(): Promise<void> {
  assertSecureStorageHealthy();
  if (startup) await startup;
  if (!currentState.isReady && getNativeAndroidLlmPlugin() && !window.zeroApply?.startEmbeddedLlm) {
    await initWebLlmEngine('browser-start');
  }
  if (!currentState.isReady) throw new Error(currentState.error || 'Click Review & start AutoApply on your persona to load built-in AI.');
}

export async function stopEmbeddedModel(): Promise<void> {
  const androidLlm = getNativeAndroidLlmPlugin();
  if (androidLlm && (typeof window === 'undefined' || !window.zeroApply?.stopEmbeddedLlm)) {
    // Keep the bundled Android GGUF model warm across AutoFill / AutoApply runs on device.
    return;
  }
  ++sessionVersion;
  startup = null;
  updateState({ ...currentState, isReady: false, isLoading: false, progressPercent: 0, progressText: 'AI standby', error: undefined });
  if (typeof window !== 'undefined') await window.zeroApply?.stopEmbeddedLlm?.();
}

export async function generateWebLlmResponse(prompt: string, systemPrompt = '', temperature = 0, maxTokens = 256, images?: string[], responseSchema?: Record<string, unknown>): Promise<string> {
  await ensureEmbeddedModelReady();
  const generate = typeof window === 'undefined' ? undefined : window.zeroApply?.generateEmbeddedLlm;
  const androidLlm = getNativeAndroidLlmPlugin();
  if (!generate && !androidLlm) throw new Error('Built-in AI requires the ZeroApply app.');
  const version = sessionVersion;
  const acceptedImages = currentState.supportsVision === true ? images : undefined;
  const id = beginInference(currentState.modelName || 'Local AI', Boolean(acceptedImages?.length));
  try {
    if (androidLlm && !generate) {
      const fullPrompt = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
      const res = await androidLlm.generate({ prompt: fullPrompt, maxTokens });
      finishInference(id);
      return res?.text || '';
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      if (version !== sessionVersion || !currentState.isReady) throw new Error('Local AI session cancelled.');
      try {
        const answer = await generate!({ prompt, systemPrompt, temperature, maxTokens, images: acceptedImages, responseSchema });
        if (version !== sessionVersion || !currentState.isReady) throw new Error('Local AI session cancelled.');
        finishInference(id);
        return answer;
      } catch (error: unknown) {
        if (attempt === 3 || !(error instanceof Error) || !/answering another question/i.test(error.message)) throw error;
        await new Promise<void>(resolve => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    throw new Error('Local AI did not return an answer.');
  } catch (error: unknown) {
    finishInference(id, error instanceof Error ? error.message : 'Local AI request failed.');
    throw error;
  }
}
