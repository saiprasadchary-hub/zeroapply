package com.zeroapply.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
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

    private static final String ASSET_MODEL_PATH = "models/qwen2.5-1.5b-instruct-q4_k_m.gguf";
    private static final String LOCAL_MODEL_NAME = "qwen2.5-1.5b-instruct-q4_k_m.gguf";
    private static final String LEGACY_05B_MODEL_NAME = "qwen2.5-0.5b-instruct-q4_k_m.gguf";
    private static final String CUSTOM_MODEL_NAME = "custom_model.gguf";
    private static final String PREFS_NAME = "zeroapply_llm_prefs";
    private static final String KEY_CUSTOM_MODEL_LABEL = "custom_model_label";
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
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String customLabel = prefs.getString(KEY_CUSTOM_MODEL_LABEL, null);
        File customFile = new File(modelsDir, CUSTOM_MODEL_NAME);
        if (customLabel != null && !customLabel.isEmpty() && customFile.exists() && customFile.length() > 1024 * 1024) {
            return customFile;
        }
        File legacy05b = new File(modelsDir, LEGACY_05B_MODEL_NAME);
        if (legacy05b.exists()) {
            //noinspection ResultOfMethodCallIgnored
            legacy05b.delete();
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
    public void getModelInfo(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String customLabel = prefs.getString(KEY_CUSTOM_MODEL_LABEL, "");
        File customFile = new File(new File(getContext().getFilesDir(), "models"), CUSTOM_MODEL_NAME);
        boolean isCustom = customLabel != null && !customLabel.isEmpty() && customFile.exists() && customFile.length() > 1024 * 1024;
        JSObject ret = new JSObject();
        ret.put("isCustom", isCustom);
        ret.put("modelName", isCustom ? customLabel : LOCAL_MODEL_NAME);
        ret.put("ready", nativeIsReady());
        call.resolve(ret);
    }

    @PluginMethod
    public void importCustomModel(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        startActivityForResult(call, intent, "onCustomModelPicked");
    }

    @ActivityCallback
    private void onCustomModelPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("Model import cancelled");
            return;
        }
        Uri uri = result.getData().getData();
        String fileName = "custom.gguf";
        try (Cursor cursor = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.isEmpty()) fileName = name;
                }
            }
        } catch (Exception ignored) {}

        final String finalName = fileName;
        if (!finalName.toLowerCase().endsWith(".gguf")) {
            call.reject("Please select a valid .gguf model file");
            return;
        }

        executor.execute(() -> {
            try {
                File modelsDir = new File(getContext().getFilesDir(), "models");
                if (!modelsDir.exists()) modelsDir.mkdirs();
                File customFile = new File(modelsDir, CUSTOM_MODEL_NAME);
                try (InputStream in = getContext().getContentResolver().openInputStream(uri);
                     FileOutputStream out = new FileOutputStream(customFile)) {
                    if (in == null) throw new IllegalStateException("Cannot read selected file");
                    byte[] buf = new byte[1024 * 1024];
                    int len;
                    while ((len = in.read(buf)) > 0) {
                        out.write(buf, 0, len);
                    }
                    out.flush();
                }
                boolean ok = nativeInitModel(customFile.getAbsolutePath());
                if (!ok) {
                    //noinspection ResultOfMethodCallIgnored
                    customFile.delete();
                    call.reject("Failed to load selected .gguf model");
                    return;
                }
                getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_CUSTOM_MODEL_LABEL, finalName)
                    .apply();
                JSObject ret = new JSObject();
                ret.put("ready", true);
                ret.put("modelName", finalName);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Import error: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void resetToDefaultModel(PluginCall call) {
        executor.execute(() -> {
            try {
                getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .remove(KEY_CUSTOM_MODEL_LABEL)
                    .apply();
                File customFile = new File(new File(getContext().getFilesDir(), "models"), CUSTOM_MODEL_NAME);
                if (customFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    customFile.delete();
                }
                File modelFile = ensureModelFile(getContext());
                boolean ok = nativeInitModel(modelFile.getAbsolutePath());
                JSObject ret = new JSObject();
                ret.put("ready", ok);
                ret.put("modelName", LOCAL_MODEL_NAME);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Reset error: " + e.getMessage(), e);
            }
        });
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
