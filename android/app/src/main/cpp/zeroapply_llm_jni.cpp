#include <jni.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>
#include <unistd.h>
#include "llama.h"
#include "ggml-cpu.h"

namespace {
std::mutex g_llm_mutex;
llama_model* g_model = nullptr;
llama_context* g_ctx = nullptr;
ggml_threadpool_t g_pool = nullptr;
bool g_backend_inited = false;
std::vector<llama_token> g_last_prompt_tokens;

std::atomic<bool> g_abort_requested{false};
std::atomic<int> g_last_ttft_ms{0};
std::atomic<int> g_last_tok_per_sec_x10{0};
std::atomic<int> g_last_gen_tokens{0};

constexpr int kContextSize = 3072;
constexpr int kBatchSize = 512;
constexpr int kMaxPromptTokens = 2200;
constexpr int kStreamCoalesceTokens = 4;
constexpr int kStreamCoalesceMs = 28;

bool llmAbortCallback(void* /* user_data */) {
    return g_abort_requested.load(std::memory_order_relaxed);
}

void destroyThreadpoolsLocked() {
    if (g_ctx) {
        llama_detach_threadpool(g_ctx);
    }
    if (g_pool) {
        ggml_threadpool_free(g_pool);
        g_pool = nullptr;
    }
}

void resetKvCacheLocked() {
    g_last_prompt_tokens.clear();
    if (g_ctx) {
        llama_memory_clear(llama_get_memory(g_ctx), true);
    }
}

size_t completeUtf8PrefixLen(const std::string& s) {
    const size_t n = s.size();
    if (n == 0) return 0;
    // Check up to 3 trailing bytes for an incomplete multi-byte UTF-8 sequence.
    size_t i = n;
    while (i > 0 && i + 4 > n && (static_cast<unsigned char>(s[i - 1]) & 0xC0) == 0x80) {
        --i;
    }
    if (i == 0) return n;
    unsigned char lead = static_cast<unsigned char>(s[i - 1]);
    size_t expected = 1;
    if ((lead & 0x80) == 0x00) expected = 1;
    else if ((lead & 0xE0) == 0xC0) expected = 2;
    else if ((lead & 0xF0) == 0xE0) expected = 3;
    else if ((lead & 0xF8) == 0xF0) expected = 4;
    else return n;

    size_t avail = n - (i - 1);
    return (avail < expected) ? (i - 1) : n;
}

jbyteArray toJavaBytes(JNIEnv* env, const char* data, size_t len) {
    jsize jlen = static_cast<jsize>(len);
    jbyteArray arr = env->NewByteArray(jlen);
    if (!arr) return nullptr;
    if (jlen > 0) {
        env->SetByteArrayRegion(arr, 0, jlen, reinterpret_cast<const jbyte*>(data));
    }
    return arr;
}

struct CpuTopologyPlan {
    int nGen = 4;
    int nBatch = 6;
    bool useAffinity = false;
    bool genCpumask[GGML_MAX_N_THREADS]{};
};

CpuTopologyPlan detectOptimalCpuPlan() {
    CpuTopologyPlan plan;
    int hw = static_cast<int>(std::thread::hardware_concurrency());
    if (hw <= 0) hw = static_cast<int>(sysconf(_SC_NPROCESSORS_ONLN));
    if (hw <= 0) hw = 4;

    struct CoreFreq {
        int cpuId;
        long maxKhz;
    };
    std::vector<CoreFreq> cores;
    int maxCheck = std::min(hw, 32);
    for (int cpu = 0; cpu < maxCheck; ++cpu) {
        char path[128];
        std::snprintf(path, sizeof(path), "/sys/devices/system/cpu/cpu%d/cpufreq/cpuinfo_max_freq", cpu);
        FILE* f = std::fopen(path, "r");
        if (!f) continue;
        long khz = 0;
        if (std::fscanf(f, "%ld", &khz) == 1 && khz > 0) {
            cores.push_back({cpu, khz});
        }
        std::fclose(f);
    }

    plan.nBatch = std::clamp(hw, 4, 8);

    if (cores.size() >= 4) {
        long peakKhz = 0;
        long floorKhz = cores[0].maxKhz;
        for (const auto& c : cores) {
            peakKhz = std::max(peakKhz, c.maxKhz);
            floorKhz = std::min(floorKhz, c.maxKhz);
        }

        // Heterogeneous big.LITTLE / DynamIQ SoC: exclude slow efficiency cores that stall decode barriers.
        if (peakKhz > static_cast<long>(floorKhz * 1.15)) {
            std::vector<int> fastCpus;
            const long perfThreshold = static_cast<long>(floorKhz * 1.12);
            for (const auto& c : cores) {
                if (c.maxKhz >= perfThreshold) {
                    fastCpus.push_back(c.cpuId);
                }
            }
            if (static_cast<int>(fastCpus.size()) >= 4) {
                plan.nGen = std::clamp(static_cast<int>(fastCpus.size()), 4, 6);
                plan.useAffinity = true;
                for (int i = 0; i < plan.nGen && i < static_cast<int>(fastCpus.size()); ++i) {
                    int id = fastCpus[i];
                    if (id >= 0 && id < GGML_MAX_N_THREADS) {
                        plan.genCpumask[id] = true;
                    }
                }
                return plan;
            }
        }
    }

    plan.nGen = (hw >= 8) ? 6 : std::clamp(hw, 2, 6);
    return plan;
}

void setupThreadpoolsLocked(const CpuTopologyPlan& plan) {
    destroyThreadpoolsLocked();

    // Only attach a single pinned threadpool on heterogeneous SoCs so worker threads avoid slow LITTLE cores
    // while using zero-overhead OS wake (poll = 0) so threads never spin-starve each other or the UI.
    if (plan.useAffinity && g_ctx) {
        struct ggml_threadpool_params params = ggml_threadpool_params_default(plan.nGen);
        params.prio = GGML_SCHED_PRIO_MEDIUM;
        params.poll = 0;
        params.paused = true;
        std::copy(std::begin(plan.genCpumask), std::end(plan.genCpumask), std::begin(params.cpumask));
        params.strict_cpu = true;
        g_pool = ggml_threadpool_new(&params);
        if (g_pool) {
            llama_attach_threadpool(g_ctx, g_pool, g_pool);
        }
    }
}

void resumePoolsLocked() {
    if (g_pool) ggml_threadpool_resume(g_pool);
}

void pausePoolsLocked() {
    if (g_pool) ggml_threadpool_pause(g_pool);
}

void warmupContextLocked() {
    if (!g_model || !g_ctx) return;
    const llama_vocab* vocab = llama_model_get_vocab(g_model);
    if (!vocab) return;

    llama_token bos = llama_vocab_bos(vocab);
    if (bos == LLAMA_TOKEN_NULL) {
        std::vector<llama_token> probe(8);
        int n = llama_tokenize(vocab, "Hi", 2, probe.data(), static_cast<int>(probe.size()), true, false);
        if (n <= 0) return;
        bos = probe[0];
    }

    resumePoolsLocked();
    g_abort_requested.store(false, std::memory_order_relaxed);
    llama_batch b = llama_batch_get_one(&bos, 1);
    llama_decode(g_ctx, b);
    pausePoolsLocked();
    resetKvCacheLocked();
}

bool prepareAndDecodePrompt(
    JNIEnv* env,
    jstring jPrompt,
    const llama_vocab*& outVocab,
    int& outPromptLen
) {
    if (!g_model || !g_ctx) return false;
    if (g_abort_requested.load(std::memory_order_relaxed)) return false;

    const char* rawPrompt = env->GetStringUTFChars(jPrompt, nullptr);
    if (!rawPrompt) return false;
    std::string raw(rawPrompt);
    env->ReleaseStringUTFChars(jPrompt, rawPrompt);

    std::string prompt = raw.find("<|im_start|>") != std::string::npos
        ? std::move(raw)
        : "<|im_start|>user\n" + raw + "<|im_end|>\n<|im_start|>assistant\n";

    outVocab = llama_model_get_vocab(g_model);
    std::vector<llama_token> tokens(kMaxPromptTokens);
    int n_prompt = llama_tokenize(
        outVocab,
        prompt.c_str(),
        static_cast<int>(prompt.size()),
        tokens.data(),
        static_cast<int>(tokens.size()),
        true,
        true
    );
    if (n_prompt < 0) {
        tokens.resize(-n_prompt);
        n_prompt = llama_tokenize(
            outVocab,
            prompt.c_str(),
            static_cast<int>(prompt.size()),
            tokens.data(),
            static_cast<int>(tokens.size()),
            true,
            true
        );
    }
    if (n_prompt <= 0) return false;
    tokens.resize(n_prompt);

    if (static_cast<int>(tokens.size()) > kMaxPromptTokens) {
        // Preserve the leading ChatML system turn (rules + persona identity) while keeping the latest tail (question + options).
        int preservePrefix = 0;
        const std::string turnBoundary = "<|im_end|>\n<|im_start|>user\n";
        size_t boundaryPos = prompt.find(turnBoundary);
        if (boundaryPos != std::string::npos && prompt.rfind("<|im_start|>system", 0) == 0) {
            std::string sysBlock = prompt.substr(0, boundaryPos + turnBoundary.size());
            std::vector<llama_token> sysTokens(1024);
            int nSys = llama_tokenize(outVocab, sysBlock.c_str(), static_cast<int>(sysBlock.size()), sysTokens.data(), static_cast<int>(sysTokens.size()), true, true);
            if (nSys > 0 && nSys < kMaxPromptTokens - 256) {
                preservePrefix = nSys;
            }
        }
        int tailBudget = kMaxPromptTokens - preservePrefix;
        tokens.erase(tokens.begin() + preservePrefix, tokens.end() - tailBudget);
    }

    // Reuse KV cache for any shared system/conversation prefix so turns skip re-evaluating shared tokens
    int maxCommon = std::min(static_cast<int>(g_last_prompt_tokens.size()), static_cast<int>(tokens.size())) - 1;
    int commonPrefix = 0;
    while (commonPrefix < maxCommon && g_last_prompt_tokens[commonPrefix] == tokens[commonPrefix]) {
        commonPrefix++;
    }

    llama_memory_t mem = llama_get_memory(g_ctx);
    if (commonPrefix > 0) {
        if (!llama_memory_seq_rm(mem, 0, commonPrefix, -1)) {
            commonPrefix = 0;
            llama_memory_clear(mem, true);
        }
    } else {
        llama_memory_clear(mem, true);
    }

    for (int offset = commonPrefix; offset < static_cast<int>(tokens.size()); offset += kBatchSize) {
        if (g_abort_requested.load(std::memory_order_relaxed)) {
            resetKvCacheLocked();
            return false;
        }
        int chunkLen = std::min(kBatchSize, static_cast<int>(tokens.size()) - offset);
        llama_batch batch = llama_batch_get_one(tokens.data() + offset, chunkLen);
        if (llama_decode(g_ctx, batch) != 0) {
            resetKvCacheLocked();
            return false;
        }
    }

    g_last_prompt_tokens = std::move(tokens);
    outPromptLen = static_cast<int>(g_last_prompt_tokens.size());
    return true;
}

std::string runTokenGeneration(
    JNIEnv* env,
    const llama_vocab* vocab,
    int promptLen,
    jint maxTokens,
    jobject jCallback,
    std::chrono::steady_clock::time_point requestStart,
    const char* grammarStr,
    bool stopOnJsonComplete
) {
    jclass cbClass = jCallback ? env->GetObjectClass(jCallback) : nullptr;
    jmethodID onTokenBytesMethod = cbClass ? env->GetMethodID(cbClass, "onTokenBytes", "([B)V") : nullptr;

    llama_sampler* smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
    if (grammarStr && grammarStr[0] != '\0') {
        llama_sampler* grammarSmpl = llama_sampler_init_grammar(vocab, grammarStr, "root");
        if (grammarSmpl) {
            llama_sampler_chain_add(smpl, grammarSmpl);
        }
    } else {
        // Gentle repetition penalty after top_k narrowing keeps free-form essays & chat fluent without slowing vocab scan.
        llama_sampler_chain_add(smpl, llama_sampler_init_top_k(24));
        llama_sampler_chain_add(smpl, llama_sampler_init_penalties(llama_vocab_n_tokens(vocab), 64, 1.08f, 0.0f, 0.0f));
    }
    llama_sampler_chain_add(smpl, llama_sampler_init_greedy());

    bool jsonStarted = false;
    bool jsonInString = false;
    bool jsonEscape = false;
    int jsonDepth = 0;

    std::string output;
    std::string pendingUtf8;
    int bufferedCount = 0;
    bool firstTokenEmitted = false;
    auto lastFlush = std::chrono::steady_clock::now();
    auto decodeStart = lastFlush;

    auto flushPending = [&](bool force) {
        if (!jCallback || !onTokenBytesMethod || pendingUtf8.empty()) return;
        size_t readyLen = completeUtf8PrefixLen(pendingUtf8);
        if (readyLen == 0) {
            if (force) readyLen = pendingUtf8.size();
            else return;
        }
        jbyteArray jBytes = toJavaBytes(env, pendingUtf8.data(), readyLen);
        if (jBytes) {
            env->CallVoidMethod(jCallback, onTokenBytesMethod, jBytes);
            env->DeleteLocalRef(jBytes);
        }
        pendingUtf8.erase(0, readyLen);
        bufferedCount = 0;
        lastFlush = std::chrono::steady_clock::now();
    };

    const int availCtx = std::max(1, kContextSize - promptLen - 8);
    const int limit = std::min(availCtx, std::max(1, std::min(static_cast<int>(maxTokens), 1536)));
    int generatedCount = 0;

    for (int i = 0; i < limit; ++i) {
        if (g_abort_requested.load(std::memory_order_relaxed)) break;

        llama_token new_token = llama_sampler_sample(smpl, g_ctx, -1);
        if (llama_vocab_is_eog(vocab, new_token)) break;

        char buf[256];
        int n = llama_token_to_piece(vocab, new_token, buf, sizeof(buf), 0, true);
        if (n > 0) {
            generatedCount++;
            if (!firstTokenEmitted) {
                auto now = std::chrono::steady_clock::now();
                int ttftMs = static_cast<int>(
                    std::chrono::duration_cast<std::chrono::milliseconds>(now - requestStart).count()
                );
                g_last_ttft_ms.store(std::max(1, ttftMs), std::memory_order_relaxed);
                decodeStart = now;
            }

            output.append(buf, n);

            bool completedJson = false;
            if (stopOnJsonComplete) {
                size_t scanStart = output.size() - static_cast<size_t>(n);
                for (size_t idx = scanStart; idx < output.size(); ++idx) {
                    char ch = output[idx];
                    if (jsonInString) {
                        if (jsonEscape) {
                            jsonEscape = false;
                        } else if (ch == '\\') {
                            jsonEscape = true;
                        } else if (ch == '"') {
                            jsonInString = false;
                        }
                        continue;
                    }
                    if (ch == '"') {
                        if (jsonStarted) jsonInString = true;
                    } else if (ch == '{') {
                        jsonStarted = true;
                        jsonDepth++;
                    } else if (ch == '}' && jsonStarted) {
                        jsonDepth--;
                        if (jsonDepth == 0) {
                            output.resize(idx + 1);
                            completedJson = true;
                            break;
                        }
                    }
                }
            }

            // Prevent leaked ChatML turn markers if a custom GGUF ignores EOG.
            if (output.size() >= 12 && output.compare(output.size() - 12, 12, "<|im_start|>") == 0) {
                output.erase(output.size() - 12);
                break;
            }

            if (jCallback && onTokenBytesMethod) {
                pendingUtf8.append(buf, n);
                bufferedCount++;
                auto now = std::chrono::steady_clock::now();
                auto sinceFlushMs = std::chrono::duration_cast<std::chrono::milliseconds>(now - lastFlush).count();
                if (!firstTokenEmitted || bufferedCount >= kStreamCoalesceTokens || sinceFlushMs >= kStreamCoalesceMs) {
                    size_t before = pendingUtf8.size();
                    flushPending(false);
                    if (pendingUtf8.size() < before) {
                        firstTokenEmitted = true;
                    }
                }
            } else {
                firstTokenEmitted = true;
            }

            if (completedJson) break;
        }

        if (i + 1 >= limit || g_abort_requested.load(std::memory_order_relaxed)) break;
        llama_batch next = llama_batch_get_one(&new_token, 1);
        if (llama_decode(g_ctx, next) != 0) break;
    }

    flushPending(true);

    auto endTime = std::chrono::steady_clock::now();
    double genSecs = std::max(
        0.001,
        std::chrono::duration<double>(endTime - decodeStart).count()
    );
    int tokPerSecX10 = generatedCount > 1
        ? static_cast<int>((static_cast<double>(generatedCount - 1) / genSecs) * 10.0)
        : 0;
    g_last_gen_tokens.store(generatedCount, std::memory_order_relaxed);
    g_last_tok_per_sec_x10.store(tokPerSecX10, std::memory_order_relaxed);

    llama_sampler_free(smpl);
    return output;
}
} // namespace

extern "C" {

JNIEXPORT jboolean JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeInitModel(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jModelPath
) {
    std::lock_guard<std::mutex> lock(g_llm_mutex);
    const char* modelPath = env->GetStringUTFChars(jModelPath, nullptr);
    if (!modelPath) return JNI_FALSE;

    g_last_prompt_tokens.clear();
    destroyThreadpoolsLocked();
    if (g_ctx) {
        llama_free(g_ctx);
        g_ctx = nullptr;
    }
    if (g_model) {
        llama_model_free(g_model);
        g_model = nullptr;
    }

    if (!g_backend_inited) {
        llama_backend_init();
        g_backend_inited = true;
    }

    llama_model_params mparams = llama_model_default_params();
    mparams.load_mode = LLAMA_LOAD_MODE_MMAP;
    mparams.lazy_mode = LLAMA_LAZY_MODE_OFF;
    // Zero-copy mmap weights avoid duplicating ~1.1 GB into private RssAnon (preventing ZRAM thrashing & 60s startup repack).
    mparams.use_extra_bufts = false;
    g_model = llama_model_load_from_file(modelPath, mparams);
    env->ReleaseStringUTFChars(jModelPath, modelPath);

    if (!g_model) return JNI_FALSE;

    const CpuTopologyPlan plan = detectOptimalCpuPlan();
    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = kContextSize;
    cparams.n_batch = kBatchSize;
    cparams.n_ubatch = kBatchSize;
    cparams.n_threads = plan.nGen;
    cparams.n_threads_batch = plan.nBatch;
    cparams.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_AUTO;
    cparams.type_k = GGML_TYPE_Q8_0;
    cparams.type_v = GGML_TYPE_Q8_0;
    cparams.no_perf = true;
    cparams.kv_unified = true;
    cparams.abort_callback = llmAbortCallback;
    cparams.abort_callback_data = nullptr;

    g_ctx = llama_init_from_model(g_model, cparams);
    if (!g_ctx) {
        llama_model_free(g_model);
        g_model = nullptr;
        return JNI_FALSE;
    }

    setupThreadpoolsLocked(plan);
    warmupContextLocked();
    return JNI_TRUE;
}

JNIEXPORT jboolean JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeIsReady(
    JNIEnv* /* env */,
    jobject /* thiz */
) {
    std::lock_guard<std::mutex> lock(g_llm_mutex);
    return (g_model != nullptr && g_ctx != nullptr) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeAbort(
    JNIEnv* /* env */,
    jobject /* thiz */
) {
    g_abort_requested.store(true, std::memory_order_release);
}

JNIEXPORT jintArray JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeGetLastStats(
    JNIEnv* env,
    jobject /* thiz */
) {
    jint stats[3] = {
        g_last_ttft_ms.load(std::memory_order_relaxed),
        g_last_tok_per_sec_x10.load(std::memory_order_relaxed),
        g_last_gen_tokens.load(std::memory_order_relaxed)
    };
    jintArray out = env->NewIntArray(3);
    if (out) {
        env->SetIntArrayRegion(out, 0, 3, stats);
    }
    return out;
}

JNIEXPORT jbyteArray JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeGenerate(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jPrompt,
    jint maxTokens,
    jstring jGrammar,
    jboolean jStopOnJsonComplete
) {
    std::lock_guard<std::mutex> lock(g_llm_mutex);
    g_abort_requested.store(false, std::memory_order_release);
    resumePoolsLocked();

    const char* grammarChars = jGrammar ? env->GetStringUTFChars(jGrammar, nullptr) : nullptr;
    std::string grammarCopy = grammarChars ? std::string(grammarChars) : std::string();
    if (grammarChars) {
        env->ReleaseStringUTFChars(jGrammar, grammarChars);
    }

    const auto start = std::chrono::steady_clock::now();
    const llama_vocab* vocab = nullptr;
    int promptLen = 0;
    std::string output;
    if (prepareAndDecodePrompt(env, jPrompt, vocab, promptLen)) {
        output = runTokenGeneration(
            env,
            vocab,
            promptLen,
            maxTokens,
            nullptr,
            start,
            grammarCopy.empty() ? nullptr : grammarCopy.c_str(),
            jStopOnJsonComplete == JNI_TRUE
        );
    }

    pausePoolsLocked();
    return toJavaBytes(env, output.data(), output.size());
}

JNIEXPORT jbyteArray JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeGenerateStream(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jPrompt,
    jint maxTokens,
    jobject jCallback
) {
    std::lock_guard<std::mutex> lock(g_llm_mutex);
    g_abort_requested.store(false, std::memory_order_release);
    resumePoolsLocked();

    const auto start = std::chrono::steady_clock::now();
    const llama_vocab* vocab = nullptr;
    int promptLen = 0;
    std::string output;
    if (prepareAndDecodePrompt(env, jPrompt, vocab, promptLen)) {
        output = runTokenGeneration(env, vocab, promptLen, maxTokens, jCallback, start, nullptr, false);
    }

    pausePoolsLocked();
    return toJavaBytes(env, output.data(), output.size());
}

} // extern "C"
