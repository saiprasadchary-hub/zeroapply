#include <jni.h>
#include <string>
#include <vector>
#include <mutex>
#include <algorithm>
#include <thread>
#include "llama.h"

namespace {
std::mutex g_llm_mutex;
llama_model* g_model = nullptr;
llama_context* g_ctx = nullptr;
bool g_backend_inited = false;
constexpr int kContextSize = 2048;
constexpr int kBatchSize = 512;
constexpr int kMaxPromptTokens = 1200;
}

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
    g_model = llama_model_load_from_file(modelPath, mparams);
    env->ReleaseStringUTFChars(jModelPath, modelPath);

    if (!g_model) return JNI_FALSE;

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = kContextSize;
    cparams.n_batch = kBatchSize;
    int hw = (int)std::thread::hardware_concurrency();
    cparams.n_threads = 4;
    cparams.n_threads_batch = std::min(8, std::max(4, hw));
    cparams.type_k = GGML_TYPE_Q8_0;
    cparams.type_v = GGML_TYPE_Q8_0;
    g_ctx = llama_init_from_model(g_model, cparams);
    if (!g_ctx) {
        llama_model_free(g_model);
        g_model = nullptr;
        return JNI_FALSE;
    }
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

JNIEXPORT jstring JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeGenerate(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jPrompt,
    jint maxTokens
) {
    std::lock_guard<std::mutex> lock(g_llm_mutex);
    if (!g_model || !g_ctx) {
        return env->NewStringUTF("");
    }

    const char* rawPrompt = env->GetStringUTFChars(jPrompt, nullptr);
    if (!rawPrompt) return env->NewStringUTF("");
    std::string raw(rawPrompt);
    env->ReleaseStringUTFChars(jPrompt, rawPrompt);

    std::string prompt = raw.find("<|im_start|>") != std::string::npos
        ? raw
        : "<|im_start|>user\n" + raw + "<|im_end|>\n<|im_start|>assistant\n";

    const llama_vocab* vocab = llama_model_get_vocab(g_model);
    std::vector<llama_token> tokens(kMaxPromptTokens);
    int n_prompt = llama_tokenize(vocab, prompt.c_str(), (int)prompt.size(), tokens.data(), (int)tokens.size(), true, true);
    if (n_prompt < 0) {
        tokens.resize(-n_prompt);
        n_prompt = llama_tokenize(vocab, prompt.c_str(), (int)prompt.size(), tokens.data(), (int)tokens.size(), true, true);
    }
    if (n_prompt <= 0) return env->NewStringUTF("");
    tokens.resize(n_prompt);

    if ((int)tokens.size() > kMaxPromptTokens) {
        // Keep the latest tail of long prompts so screening question & options stay intact
        tokens.erase(tokens.begin(), tokens.end() - kMaxPromptTokens);
    }

    llama_memory_clear(llama_get_memory(g_ctx), true);

    for (int offset = 0; offset < (int)tokens.size(); offset += kBatchSize) {
        int chunkLen = std::min(kBatchSize, (int)tokens.size() - offset);
        llama_batch batch = llama_batch_get_one(tokens.data() + offset, chunkLen);
        if (llama_decode(g_ctx, batch) != 0) {
            return env->NewStringUTF("");
        }
    }

    llama_sampler* smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(smpl, llama_sampler_init_greedy());

    std::string output;
    const int availCtx = std::max(1, kContextSize - (int)tokens.size() - 8);
    const int limit = std::min(availCtx, std::max(1, std::min((int)maxTokens, 1024)));
    for (int i = 0; i < limit; ++i) {
        llama_token new_token = llama_sampler_sample(smpl, g_ctx, -1);
        if (llama_vocab_is_eog(vocab, new_token)) break;

        char buf[256];
        int n = llama_token_to_piece(vocab, new_token, buf, sizeof(buf), 0, true);
        if (n > 0) {
            output.append(buf, n);
        }

        llama_batch next = llama_batch_get_one(&new_token, 1);
        if (llama_decode(g_ctx, next) != 0) break;
    }

    llama_sampler_free(smpl);
    return env->NewStringUTF(output.c_str());
}

JNIEXPORT jstring JNICALL
Java_com_zeroapply_app_LocalLlmPlugin_nativeGenerateStream(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jPrompt,
    jint maxTokens,
    jobject jCallback
) {
    std::lock_guard<std::mutex> lock(g_llm_mutex);
    if (!g_model || !g_ctx) {
        return env->NewStringUTF("");
    }

    const char* rawPrompt = env->GetStringUTFChars(jPrompt, nullptr);
    if (!rawPrompt) return env->NewStringUTF("");
    std::string raw(rawPrompt);
    env->ReleaseStringUTFChars(jPrompt, rawPrompt);

    std::string prompt = raw.find("<|im_start|>") != std::string::npos
        ? raw
        : "<|im_start|>user\n" + raw + "<|im_end|>\n<|im_start|>assistant\n";

    const llama_vocab* vocab = llama_model_get_vocab(g_model);
    std::vector<llama_token> tokens(kMaxPromptTokens);
    int n_prompt = llama_tokenize(vocab, prompt.c_str(), (int)prompt.size(), tokens.data(), (int)tokens.size(), true, true);
    if (n_prompt < 0) {
        tokens.resize(-n_prompt);
        n_prompt = llama_tokenize(vocab, prompt.c_str(), (int)prompt.size(), tokens.data(), (int)tokens.size(), true, true);
    }
    if (n_prompt <= 0) return env->NewStringUTF("");
    tokens.resize(n_prompt);

    if ((int)tokens.size() > kMaxPromptTokens) {
        tokens.erase(tokens.begin(), tokens.end() - kMaxPromptTokens);
    }

    llama_memory_clear(llama_get_memory(g_ctx), true);

    for (int offset = 0; offset < (int)tokens.size(); offset += kBatchSize) {
        int chunkLen = std::min(kBatchSize, (int)tokens.size() - offset);
        llama_batch batch = llama_batch_get_one(tokens.data() + offset, chunkLen);
        if (llama_decode(g_ctx, batch) != 0) {
            return env->NewStringUTF("");
        }
    }

    jclass cbClass = jCallback ? env->GetObjectClass(jCallback) : nullptr;
    jmethodID onTokenMethod = cbClass ? env->GetMethodID(cbClass, "onToken", "(Ljava/lang/String;)V") : nullptr;

    llama_sampler* smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(smpl, llama_sampler_init_greedy());

    std::string output;
    const int availCtx = std::max(1, kContextSize - (int)tokens.size() - 8);
    const int limit = std::min(availCtx, std::max(1, std::min((int)maxTokens, 1024)));
    for (int i = 0; i < limit; ++i) {
        llama_token new_token = llama_sampler_sample(smpl, g_ctx, -1);
        if (llama_vocab_is_eog(vocab, new_token)) break;

        char buf[256];
        int n = llama_token_to_piece(vocab, new_token, buf, sizeof(buf), 0, true);
        if (n > 0) {
            output.append(buf, n);
            if (jCallback && onTokenMethod) {
                std::string piece(buf, n);
                jstring jPiece = env->NewStringUTF(piece.c_str());
                if (jPiece) {
                    env->CallVoidMethod(jCallback, onTokenMethod, jPiece);
                    env->DeleteLocalRef(jPiece);
                }
            }
        }

        llama_batch next = llama_batch_get_one(&new_token, 1);
        if (llama_decode(g_ctx, next) != 0) break;
    }

    llama_sampler_free(smpl);
    return env->NewStringUTF(output.c_str());
}

} // extern "C"
