package com.zeroapply.app;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "LocalLlm")
public class LocalLlmPlugin extends Plugin {
    static {
        System.loadLibrary("zeroapply_llm");
    }

    private static final String ASSET_MODEL_PATH = "models/qwen2.5-0.5b-instruct-q4_k_m.gguf";
    private static final String LOCAL_MODEL_NAME = "qwen2.5-0.5b-instruct-q4_k_m.gguf";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        // Pre-copy and pre-load the bundled GGUF model in the background on app launch
        // so first chat / AutoApply inference has 0s model startup delay.
        executor.execute(() -> {
            try {
                if (!nativeIsReady()) {
                    File modelFile = ensureModelFile(getContext());
                    nativeInitModel(modelFile.getAbsolutePath());
                }
            } catch (Exception ignored) {
                // Lazy init on first generate() will retry if needed
            }
        });
    }

    private native boolean nativeInitModel(String modelPath);
    private native boolean nativeIsReady();
    private native String nativeGenerate(String prompt, int maxTokens);
    private native String nativeGenerateStream(String prompt, int maxTokens, TokenCallback callback);

    public interface TokenCallback {
        void onToken(String piece);
    }

    private File ensureModelFile(Context context) throws Exception {
        File modelsDir = new File(context.getFilesDir(), "models");
        if (!modelsDir.exists()) {
            modelsDir.mkdirs();
        }
        File outFile = new File(modelsDir, LOCAL_MODEL_NAME);
        if (outFile.exists() && outFile.length() > 1024 * 1024) {
            return outFile;
        }
        try (InputStream in = context.getAssets().open(ASSET_MODEL_PATH);
             FileOutputStream out = new FileOutputStream(outFile)) {
            byte[] buf = new byte[1024 * 1024];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
            out.flush();
        }
        return outFile;
    }

    @PluginMethod
    public void initModel(PluginCall call) {
        executor.execute(() -> {
            try {
                File modelFile = ensureModelFile(getContext());
                boolean ok = nativeInitModel(modelFile.getAbsolutePath());
                JSObject ret = new JSObject();
                ret.put("ready", ok);
                ret.put("modelPath", modelFile.getAbsolutePath());
                if (ok) {
                    call.resolve(ret);
                } else {
                    call.reject("Failed to load bundled GGUF model");
                }
            } catch (Exception e) {
                call.reject("LocalLlm init error: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void isReady(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ready", nativeIsReady());
        call.resolve(ret);
    }

    @PluginMethod
    public void generate(PluginCall call) {
        String prompt = call.getString("prompt", "");
        int maxTokens = call.getInt("maxTokens", 96);
        if (prompt == null || prompt.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("text", "");
            call.resolve(ret);
            return;
        }
        executor.execute(() -> {
            try {
                if (!nativeIsReady()) {
                    File modelFile = ensureModelFile(getContext());
                    nativeInitModel(modelFile.getAbsolutePath());
                }
                String result = nativeGenerate(prompt, maxTokens);
                JSObject ret = new JSObject();
                ret.put("text", result != null ? result : "");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("LocalLlm generate error: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void generateStream(PluginCall call) {
        String prompt = call.getString("prompt", "");
        int maxTokens = call.getInt("maxTokens", 80);
        String requestId = call.getString("requestId", "");
        if (prompt == null || prompt.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("text", "");
            call.resolve(ret);
            return;
        }
        executor.execute(() -> {
            try {
                if (!nativeIsReady()) {
                    File modelFile = ensureModelFile(getContext());
                    nativeInitModel(modelFile.getAbsolutePath());
                }
                String result = nativeGenerateStream(prompt, maxTokens, piece -> {
                    if (piece == null || piece.isEmpty()) return;
                    JSObject ev = new JSObject();
                    ev.put("requestId", requestId);
                    ev.put("token", piece);
                    notifyListeners("llmToken", ev);
                });
                JSObject ret = new JSObject();
                ret.put("text", result != null ? result : "");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("LocalLlm generateStream error: " + e.getMessage(), e);
            }
        });
    }
}
