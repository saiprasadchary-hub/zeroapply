import { refreshSalaryRate } from '../localLlm/salaryExchange';
import { assertSecureStorageHealthy } from '../../services/secureStorage';
import { beginInference, finishInference } from '../telemetry/agentHealth';
import { buildAnswerGbnfGrammar } from '../localLlm/structuredAnswer';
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
interface AndroidLocalLlmPlugin {
  initModel: () => Promise<{ ready: boolean; modelPath?: string }>;
  isReady: () => Promise<{ ready: boolean }>;
  abort?: () => Promise<void>;
  generate: (opts: { prompt: string; maxTokens?: number; grammar?: string; stopOnJsonComplete?: boolean }) => Promise<{
    text: string;
    tokensPerSec?: number;
    ttftMs?: number;
    tokenCount?: number;
  }>;
  generateStream?: (opts: { prompt: string; maxTokens?: number; requestId?: string }) => Promise<{
    text: string;
    tokensPerSec?: number;
    ttftMs?: number;
    tokenCount?: number;
  }>;
  addListener?: (
    eventName: 'modelDownloadProgress',
    cb: (ev: {
      stage?: string;
      progress?: number;
      downloadedBytes?: number;
      totalBytes?: number;
    }) => void
  ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

function getNativeAndroidLlmPlugin(): AndroidLocalLlmPlugin | undefined {
  if (typeof window === 'undefined') return undefined;
  const cap = (window as unknown as { Capacitor?: { Plugins?: { LocalLlm?: unknown } } }).Capacitor;
  return cap?.Plugins?.LocalLlm as AndroidLocalLlmPlugin | undefined;
}

export function formatQwenChatMlPrompt(prompt: string, systemPrompt = ''): string {
  if (prompt.includes('<|im_start|>')) return prompt;
  const sys = systemPrompt.trim();
  const prefix = sys ? `<|im_start|>system\n${sys}<|im_end|>\n` : '';
  return `${prefix}<|im_start|>user\n${prompt}<|im_end|>\n<|im_start|>assistant\n`;
}

export async function abortEmbeddedLlm(): Promise<void> {
  const androidLlm = getNativeAndroidLlmPlugin();
  if (androidLlm?.abort) {
    await androidLlm.abort().catch(() => {});
  }
}

function formatModelProgressSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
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
      androidLlm.addListener?.('modelDownloadProgress', (ev) => {
        if (ev?.stage === 'downloading') {
          const dl = typeof ev.downloadedBytes === 'number' && ev.downloadedBytes > 0
            ? formatModelProgressSize(ev.downloadedBytes)
            : '';
          const tot = typeof ev.totalBytes === 'number' && ev.totalBytes > 0
            ? ` / ${formatModelProgressSize(ev.totalBytes)}`
            : '';
          updateState({
            isReady: false,
            isLoading: true,
            progressPercent: ev.progress ?? 0,
            progressText: dl
              ? `Downloading Qwen 2.5 1.5B (${dl}${tot})…`
              : 'Downloading Qwen 2.5 1.5B AI brain…',
            modelName: 'Qwen2.5 1.5B (Android On-Device)',
          });
        } else if (ev?.stage === 'loading') {
          updateState({
            isReady: false,
            isLoading: true,
            progressPercent: 100,
            progressText: 'Loading Qwen 2.5 1.5B into memory…',
            modelName: 'Qwen2.5 1.5B (Android On-Device)',
          });
        } else if (ev?.stage === 'ready') {
          updateState({
            isReady: true,
            isLoading: false,
            progressPercent: 100,
            progressText: 'Qwen 2.5 1.5B ready',
            modelName: 'Qwen2.5 1.5B (Android On-Device)',
          });
        } else if (ev?.stage === 'error') {
          updateState({
            isReady: false,
            isLoading: false,
            progressPercent: 0,
            error: 'AI model download paused — tap Download LLM to resume',
            progressText: 'AI model download paused',
            modelName: 'Qwen2.5 1.5B (Android On-Device)',
          });
        }
      });
      void androidLlm
        .isReady()
        .then((res) => {
          if (res?.ready) {
            updateState({
              isReady: true,
              isLoading: false,
              progressPercent: 100,
              progressText: 'Qwen 2.5 1.5B ready',
              modelName: 'Qwen2.5 1.5B (Android On-Device)',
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
    return Promise.reject(new Error('Built-in AI is available in the Cosmic Apply app.'));
  }
  const version = ++sessionVersion;
  updateState({ ...currentState, isLoading: true, error: undefined, progressText: 'Loading built-in AI…' });
  const loading = androidLlm && !bridge?.startEmbeddedLlm
    ? Promise.all([androidLlm.initModel(), refreshSalaryRate().catch(() => undefined)]).then(([res]) => {
        if (version !== sessionVersion) throw new Error('AutoApply startup cancelled.');
        if (!res?.ready) throw new Error('Failed to load Android Qwen 2.5 1.5B model.');
        updateState({
          isReady: true,
          isLoading: false,
          progressPercent: 100,
          progressText: 'Qwen 2.5 1.5B ready',
          modelName: 'Qwen2.5 1.5B (Android On-Device)',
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
  if (!generate && !androidLlm) throw new Error('Built-in AI requires the Cosmic Apply app.');
  const version = sessionVersion;
  const acceptedImages = currentState.supportsVision === true ? images : undefined;
  const id = beginInference(currentState.modelName || 'Local AI', Boolean(acceptedImages?.length));
  try {
    if (androidLlm && !generate) {
      const chatMlPrompt = formatQwenChatMlPrompt(prompt, systemPrompt);
      const grammar = responseSchema ? buildAnswerGbnfGrammar(responseSchema) : '';
      const res = await androidLlm.generate({
        prompt: chatMlPrompt,
        maxTokens,
        ...(grammar ? { grammar, stopOnJsonComplete: true } : responseSchema ? { stopOnJsonComplete: true } : {}),
      });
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
