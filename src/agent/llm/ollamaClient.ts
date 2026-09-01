import type { PersonaData } from "../../types";
import { buildQuestionPrompt } from "./promptBuilder";
import { parseLlmAnswer } from "./answerParser";
import { HierarchicalMemory } from "../memory/hierarchicalMemory";
import { liveTelemetry } from "../telemetry/liveTelemetry";
import { ErrorLogger } from "../tracker/errorLogger";
import { getWebLlmState, initWebLlmEngine, queryWebLlm } from "./webLlmEngine";

export interface OllamaStatus {
  online: boolean;
  modelAvailable: boolean;
  modelName: string;
  latencyMs?: number;
  error?: string;
  availableModels?: string[];
  engineType?: "webllm" | "ollama" | "heuristic";
}

export interface ModelDownloadProgress {
  status: string;
  digest?: string;
  total?: number;
  completed?: number;
  percent: number;
  speedMBps?: number;
  downloadedMB: string;
  totalMB: string;
}

export interface QuestionSolveResult {
  answer: string;
  confidence: number;
  source: "ollama" | "heuristic";
  rawResponse?: string;
}

export interface SolveOptions {
  availableOptions?: string[];
  errorMessage?: string;
  timeoutMs?: number;
}

const OLLAMA_ENDPOINTS = ["http://127.0.0.1:11434", "http://localhost:11434"];
export const ONLY_LLM_MODEL = "qwen2.5:1.5b";
let cachedBaseUrl = "http://127.0.0.1:11434";

const isAbortError = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";

export function getActiveModelName(): string {
  return ONLY_LLM_MODEL;
}

/**
 * Checks if embedded WebLLM engine or local Ollama server is running and accessible
 */
export async function checkOllamaStatus(): Promise<OllamaStatus> {
  const webState = getWebLlmState();
  if (webState.isReady) {
    return {
      online: true,
      modelAvailable: true,
      modelName: ONLY_LLM_MODEL,
      engineType: "webllm",
      latencyMs: 12,
    };
  }

  const startTime = Date.now();
  for (const baseUrl of OLLAMA_ENDPOINTS) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1200);
    try {
      const response = await fetch(`${baseUrl}/api/tags`, {
        method: "GET",
        signal: controller.signal,
      });
      if (response.ok) {
        cachedBaseUrl = baseUrl;
        const data = await response.json();
        const models: Array<{ name: string }> = data.models || [];
        const detected = models.find((model) => model.name.toLowerCase() === ONLY_LLM_MODEL);
        return {
          online: true,
          modelAvailable: Boolean(detected),
          modelName: ONLY_LLM_MODEL,
          engineType: "ollama",
          availableModels: models.map(m => m.name),
          latencyMs: Date.now() - startTime,
        };
      }
    } catch {
      // Continue to next endpoint or fallback
    } finally {
      clearTimeout(timeoutId);
    }
  }

  if (webState.isSupported || webState.isLoading) {
    return {
      online: true,
      modelAvailable: webState.isReady,
      modelName: ONLY_LLM_MODEL,
      engineType: "webllm",
      latencyMs: 0,
    };
  }

  return {
    online: false,
    modelAvailable: false,
    modelName: ONLY_LLM_MODEL,
    engineType: "heuristic",
    error: "Ollama server unreachable at http://127.0.0.1:11434; embedded heuristic AI active",
  };
}

/**
 * Solves complex screening questions using embedded WebLLM Qwen 2.5 1.5B,
 * local Ollama instance if available, or deterministic heuristic fallback.
 */
export async function solveScreeningQuestion(
  questionText: string,
  persona: PersonaData,
  optionsOrChoices?: SolveOptions | string[],
  explicitErrorMessage?: string,
  explicitTimeoutMs = 15000
): Promise<QuestionSolveResult> {
  let availableOptions: string[] | undefined;
  let errorMessage: string | undefined;
  let timeoutMs = explicitTimeoutMs;

  if (Array.isArray(optionsOrChoices)) {
    availableOptions = optionsOrChoices;
    errorMessage = explicitErrorMessage;
  } else if (optionsOrChoices && typeof optionsOrChoices === "object") {
    availableOptions = optionsOrChoices.availableOptions;
    errorMessage = optionsOrChoices.errorMessage || explicitErrorMessage;
    timeoutMs = optionsOrChoices.timeoutMs || explicitTimeoutMs;
  } else {
    errorMessage = explicitErrorMessage;
  }

  const model = ONLY_LLM_MODEL;

  // 1. Check Hierarchical Memory for cached/instant answer
  const memoryContext = await HierarchicalMemory.retrieveMemoryForQuestion(questionText, persona);
  if (memoryContext.exactUserAnswer) {
    return {
      answer: memoryContext.exactUserAnswer,
      confidence: 1.0,
      source: "ollama",
    };
  }

  const thinkingAction = liveTelemetry.startAction({
    type: "think",
    title: `Solving: "${questionText.slice(0, 48)}${questionText.length > 48 ? "..." : ""}"`,
    detail: `Prompting local model: ${model}${errorMessage ? ` [Constraint: ${errorMessage}]` : ""}${availableOptions && availableOptions.length > 0 ? ` (${availableOptions.length} choices)` : ""}`,
    model,
    source: "ollama",
  });

  const prompt = await buildQuestionPrompt(questionText, persona, availableOptions, errorMessage);
  const heuristicAnswer = parseLlmAnswer("", questionText, persona, availableOptions, errorMessage);

  // 2. Primary: Try In-App Embedded WebLLM Engine
  try {
    const webLlmRes = await queryWebLlm(prompt, {
      systemPrompt: "You are an expert AI career assistant. Give direct, precise answers according to candidate profile constraints.",
      temperature: 0.1,
      maxTokens: 120,
    });

    if (webLlmRes) {
      const parsed = parseLlmAnswer(webLlmRes, questionText, persona, availableOptions, errorMessage);
      if (parsed) {
        HierarchicalMemory.recordStepAnswer(questionText, parsed.answer);
        thinkingAction.complete({
          title: `Qwen 2.5 1.5B Solved: "${parsed.answer}"`,
          detail: `Confidence: ${Math.round(parsed.confidence * 100)}% | Question: ${questionText}`,
          value: parsed.answer,
          confidence: parsed.confidence,
        });

        return {
          answer: parsed.answer,
          confidence: parsed.confidence,
          source: "ollama",
          rawResponse: webLlmRes,
        };
      }
    }
  } catch (webErr) {
    console.warn("[solveScreeningQuestion] WebLLM query error, checking fallback:", webErr);
  }

  // 3. Secondary: Try Local Ollama server if running
  const endpointsToTry = [cachedBaseUrl, ...OLLAMA_ENDPOINTS.filter(e => e !== cachedBaseUrl)];
  for (const endpoint of endpointsToTry) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${endpoint}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          prompt,
          stream: false,
          keep_alive: "5m",
          options: {
            temperature: 0.1,
            num_predict: 120,
          },
        }),
      });

      if (response.ok) {
        cachedBaseUrl = endpoint;
        const data = await response.json();
        const rawResponse = data.response || "";
        const parsed = parseLlmAnswer(rawResponse, questionText, persona, availableOptions, errorMessage);

        if (parsed) {
          HierarchicalMemory.recordStepAnswer(questionText, parsed.answer);
          thinkingAction.complete({
            title: `Qwen 2.5 1.5B Solved: "${parsed.answer}"`,
            detail: `Confidence: ${Math.round(parsed.confidence * 100)}% | Question: ${questionText}`,
            value: parsed.answer,
            confidence: parsed.confidence,
          });

          return {
            answer: parsed.answer,
            confidence: parsed.confidence,
            source: "ollama",
            rawResponse,
          };
        }
      }
    } catch (err) {
      const timedOut = isAbortError(err);
      if (timedOut) break;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // 4. Instant Heuristic Fallback
  const fallbackAnswer = heuristicAnswer;
  const resultAnswer = fallbackAnswer ? fallbackAnswer.answer : "";
  const resultConf = fallbackAnswer ? fallbackAnswer.confidence : 0.5;

  ErrorLogger.log({
    source: "Ollama LLM Client",
    message: `LLM query completed with heuristic solver: "${resultAnswer}" for question "${questionText}"`,
    severity: "INFO",
  });

  thinkingAction.complete({
    title: `Heuristic: Solved "${resultAnswer}"`,
    detail: `Rule-based fallback matched (${Math.round(resultConf * 100)}% confidence)`,
    source: "heuristic",
    value: resultAnswer,
    confidence: resultConf,
  });

  return {
    answer: resultAnswer,
    confidence: resultConf,
    source: "heuristic",
  };
}

/**
 * Direct raw text prompt querying against local embedded WebLLM or Ollama models.
 */
export async function queryOllama(prompt: string, timeoutMs = 30000): Promise<string> {
  // 1. Try In-App WebLLM Engine first
  try {
    const webRes = await queryWebLlm(prompt, {
      temperature: 0.2,
      maxTokens: 256,
    });
    if (webRes) {
      return webRes.trim();
    }
  } catch (err) {
    console.warn("[queryOllama] In-app WebLLM query notice:", err);
  }

  // 2. Try Ollama HTTP endpoints
  const endpointsToTry = [cachedBaseUrl, ...OLLAMA_ENDPOINTS.filter(e => e !== cachedBaseUrl)];
  for (const endpoint of endpointsToTry) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${endpoint}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: ONLY_LLM_MODEL,
          prompt,
          stream: false,
          keep_alive: "5m",
          options: {
            temperature: 0.2,
            num_predict: 200,
          },
        }),
      });

      if (response.ok) {
        cachedBaseUrl = endpoint;
        const data = await response.json();
        return (data.response || "").trim();
      }
    } catch (error) {
      if (isAbortError(error)) break;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return "";
}

/**
 * Downloads and registers the single supported local LLM (Qwen 2.5 1.5B)
 * with real-time streaming progress, bytes transferred, speed, and status.
 */
export async function pullOllamaModelWithProgress(
  modelName: string,
  onProgress: (progress: ModelDownloadProgress) => void,
  abortSignal?: AbortSignal
): Promise<boolean> {
  if (modelName !== ONLY_LLM_MODEL) {
    throw new Error(`Unsupported model. ZeroApply only permits ${ONLY_LLM_MODEL}.`);
  }

  // 1. Try initializing in-app WebLLM engine with progress
  try {
    const webGpuReady = await initWebLlmEngine((report) => {
      const percent = Math.round((report.progress || 0) * 100);
      const totalMB = "986.0";
      const downloadedMB = ((986 * percent) / 100).toFixed(1);

      onProgress({
        status: report.text || "Loading Qwen 2.5 weights...",
        percent,
        downloadedMB,
        totalMB,
        total: 986_000_000,
        completed: Math.round((986_000_000 * percent) / 100),
      });
    });

    if (webGpuReady) {
      onProgress({
        status: "Qwen 2.5 1.5B Engine Ready",
        percent: 100,
        downloadedMB: "986.0",
        totalMB: "986.0",
      });
      return true;
    }
  } catch (err: any) {
    if (abortSignal?.aborted) {
      throw new Error("Download cancelled by user");
    }
    console.warn("[pullOllamaModelWithProgress] WebLLM init notice:", err);
  }

  // 2. Try Ollama pull endpoint
  const endpointsToTry = [cachedBaseUrl, ...OLLAMA_ENDPOINTS.filter(e => e !== cachedBaseUrl)];
  const ESTIMATED_SIZES: Record<string, number> = {
    [ONLY_LLM_MODEL]: 986_000_000,
  };
  const estimatedTotal = ESTIMATED_SIZES[modelName];
  let knownTotal = 0;

  for (const endpoint of endpointsToTry) {
    try {
      const response = await fetch(`${endpoint}/api/pull`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortSignal,
        body: JSON.stringify({
          name: modelName,
          stream: true,
        }),
      });

      if (!response.ok || !response.body) {
        continue;
      }

      cachedBaseUrl = endpoint;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let lastCompleted = 0;
      let lastTime = Date.now();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          try {
            const data = JSON.parse(trimmed);
            const rawTotal = data.total || 0;
            const completed = data.completed || 0;

            if (rawTotal > knownTotal) {
              knownTotal = rawTotal;
            }

            const displayTotal = knownTotal > 0 ? knownTotal : estimatedTotal;
            const percent = displayTotal > 0 ? Math.min(100, Math.round((completed / displayTotal) * 100)) : 0;
            const now = Date.now();
            const timeDiff = (now - lastTime) / 1000;
            let speedMBps: number | undefined;

            if (timeDiff > 0.5 && completed > lastCompleted) {
              speedMBps = Number((((completed - lastCompleted) / (1024 * 1024)) / timeDiff).toFixed(1));
              lastCompleted = completed;
              lastTime = now;
            }

            let status = data.status || "Processing model...";
            if (status === "pulling manifest") {
              status = "Connecting to model repository...";
            } else if (status.startsWith("pulling") && data.digest) {
              status = "Downloading model weights...";
            } else if (status === "verifying sha256 digest") {
              status = "Verifying download integrity...";
            } else if (status === "writing manifest") {
              status = "Finalizing installation...";
            }

            onProgress({
              status,
              digest: data.digest,
              total: displayTotal,
              completed,
              percent,
              speedMBps,
              downloadedMB: (completed / (1024 * 1024)).toFixed(1),
              totalMB: (displayTotal / (1024 * 1024)).toFixed(1),
            });

            if (data.status === "success") {
              return true;
            }
          } catch {
            // Partial JSON chunk
          }
        }
      }

      return true;
    } catch (e: any) {
      if (abortSignal?.aborted) {
        throw new Error("Download cancelled by user");
      }
      console.warn(`[pullOllamaModelWithProgress] Pull failed on ${endpoint}:`, e);
    }
  }

  throw new Error("Could not connect to model engine. Please check your internet connection.");
}
