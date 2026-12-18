package com.zeroapply.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Process;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "LocalLlm")
public class LocalLlmPlugin extends Plugin {
    static {
        System.loadLibrary("zeroapply_llm");
    }

    private static final String ASSET_MODEL_PATH = "models/qwen2.5-1.5b-instruct-q4_k_m.gguf";
    private static final String LOCAL_MODEL_NAME = "qwen2.5-1.5b-instruct-q4_k_m.gguf";
    private static final String DEFAULT_MODEL_URL =
        "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf";
    private static final String LEGACY_05B_MODEL_NAME = "qwen2.5-0.5b-instruct-q4_k_m.gguf";
    private static final String CUSTOM_MODEL_NAME = "custom_model.gguf";
    private static final String PREFS_NAME = "zeroapply_llm_prefs";
    private static final String KEY_CUSTOM_MODEL_LABEL = "custom_model_label";
    private static final long MIN_VALID_MODEL_BYTES = 50L * 1024L * 1024L;
    private static final int MODEL_PROGRESS_NOTIFICATION_ID = 4044;
    private static final int MODEL_READY_NOTIFICATION_ID = 4045;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Object modelFileLock = new Object();
    private TextToSpeech ttsEngine;
    private volatile boolean ttsReady = false;
    private volatile String pendingSpeakText = null;
    private volatile String pendingSpeakId = null;

    @Override
    public void load() {
        // Pre-prepare (or one-time download) & warm-load Qwen 2.5 1.5B in the background on launch
        // so upgrading users keep their saved model instantly and fresh installs download it once.
        executor.execute(() -> {
            try {
                if (!nativeIsReady()) {
                    File modelFile = ensureModelFile(getContext());
                    emitModelStage("loading", 100, modelFile.length(), modelFile.length(), 0);
                    boolean ok = nativeInitModel(modelFile.getAbsolutePath());
                    if (ok) {
                        emitModelStage("ready", 100, modelFile.length(), modelFile.length(), 0);
                    }
                }
            } catch (Exception e) {
                emitModelStage("error", 0, 0, 0, 0);
            }
        });
    }

    private native boolean nativeInitModel(String modelPath);
    private native boolean nativeIsReady();
    private native void nativeAbort();
    private native int[] nativeGetLastStats();
    private native byte[] nativeGenerate(String prompt, int maxTokens, String grammar, boolean stopOnJsonComplete);
    private native byte[] nativeGenerateStream(String prompt, int maxTokens, TokenCallback callback);

    public interface TokenCallback {
        void onTokenBytes(byte[] utf8Bytes);
    }

    private void emitModelStage(String stage, int pct, long downloaded, long total, long speed) {
        JSObject prog = new JSObject();
        prog.put("stage", stage);
        prog.put("progress", pct);
        prog.put("downloadedBytes", downloaded);
        prog.put("totalBytes", total);
        prog.put("speedBytesPerSec", speed);
        notifyListeners("modelDownloadProgress", prog);
    }

    private File ensureModelFile(Context context) throws Exception {
        synchronized (modelFileLock) {
            File modelsDir = new File(context.getFilesDir(), "models");
            if (!modelsDir.exists()) {
                modelsDir.mkdirs();
            }
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String customLabel = prefs.getString(KEY_CUSTOM_MODEL_LABEL, null);
            File customFile = new File(modelsDir, CUSTOM_MODEL_NAME);
            if (customLabel != null && !customLabel.isEmpty() && customFile.exists() && customFile.length() > MIN_VALID_MODEL_BYTES) {
                return customFile;
            }
            File legacy05b = new File(modelsDir, LEGACY_05B_MODEL_NAME);
            if (legacy05b.exists()) {
                //noinspection ResultOfMethodCallIgnored
                legacy05b.delete();
            }

            // 1. Existing downloaded/extracted 1.5B model stays preserved across lightweight APK updates!
            File outFile = new File(modelsDir, LOCAL_MODEL_NAME);
            if (outFile.exists() && outFile.length() > MIN_VALID_MODEL_BYTES) {
                return outFile;
            }

            File partFile = new File(modelsDir, LOCAL_MODEL_NAME + ".part");

            // 2. Fallback: extract from bundled APK assets if built with local asset bundle
            try (InputStream assetIn = context.getAssets().open(ASSET_MODEL_PATH);
                 FileOutputStream out = new FileOutputStream(partFile)) {
                byte[] buf = new byte[1024 * 1024];
                int len;
                while ((len = assetIn.read(buf)) > 0) {
                    out.write(buf, 0, len);
                }
                out.flush();
                if (!partFile.renameTo(outFile)) {
                    throw new IllegalStateException("Failed to finalize bundled model file");
                }
                return outFile;
            } catch (java.io.FileNotFoundException ignored) {
                // Lightweight ~14 MB APK build has no bundled GGUF asset: download once with resume + live notification
            }

            downloadModelWithNotification(context.getApplicationContext(), outFile, partFile);
            return outFile;
        }
    }

    private void downloadModelWithNotification(Context appContext, File outFile, File partFile) throws Exception {
        DownloadNotificationHelper.ensureChannels(appContext);
        Bitmap largeIcon = DownloadNotificationHelper.decodeAppBitmap(appContext);
        String title = "Downloading Offline AI";
        boolean startedKeeper = DownloadNotificationHelper.startForegroundKeepAlive(
            appContext,
            MODEL_PROGRESS_NOTIFICATION_ID,
            title,
            "Downloading offline AI model (~1.04 GB)..."
        );

        DownloadNotificationHelper.cancel(appContext, MODEL_READY_NOTIFICATION_ID);
        DownloadNotificationHelper.showProgress(
            appContext,
            MODEL_PROGRESS_NOTIFICATION_ID,
            largeIcon,
            title,
            "Downloading offline AI model (~1.04 GB)...",
            "AI Setup",
            0,
            true
        );
        emitModelStage("downloading", 0, partFile.exists() ? partFile.length() : 0, 0, 0);

        HttpURLConnection conn = null;
        try {
            long existingBytes = partFile.exists() ? partFile.length() : 0L;
            String currentUrl = DEFAULT_MODEL_URL;

            for (int redirects = 0; redirects < 6; redirects++) {
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                if (existingBytes > 0) {
                    conn.setRequestProperty("Range", "bytes=" + existingBytes + "-");
                }
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) break;
                    currentUrl = loc;
                    continue;
                }
                break;
            }

            if (conn == null) {
                throw new IllegalStateException("Could not connect to AI model server");
            }

            int responseCode = conn.getResponseCode();
            boolean appendMode = responseCode == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0;
            if (responseCode >= 400) {
                if (responseCode == 416 && partFile.exists() && partFile.length() > MIN_VALID_MODEL_BYTES) {
                    if (partFile.renameTo(outFile)) {
                        DownloadNotificationHelper.stopForegroundKeepAlive(appContext, startedKeeper);
                        DownloadNotificationHelper.cancel(appContext, MODEL_PROGRESS_NOTIFICATION_ID);
                        return;
                    }
                }
                throw new IllegalStateException("AI model download failed (HTTP " + responseCode + ")");
            }

            long contentLen = conn.getContentLengthLong();
            long downloaded = appendMode ? existingBytes : 0L;
            long totalBytes = contentLen > 0 ? (appendMode ? existingBytes + contentLen : contentLen) : -1L;

            long sessionStartDownloaded = downloaded;
            long startMs = SystemClock.elapsedRealtime();
            long lastNotifyMs = 0L;
            int lastPercent = -1;

            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream out = new FileOutputStream(partFile, appendMode)) {
                byte[] buf = new byte[65536];
                int read;
                while ((read = in.read(buf)) != -1) {
                    out.write(buf, 0, read);
                    downloaded += read;

                    long nowMs = SystemClock.elapsedRealtime();
                    int pct = totalBytes > 0
                        ? (int) Math.min(100, (downloaded * 100L) / totalBytes)
                        : -1;

                    boolean pctChanged = pct >= 0 && pct != lastPercent;
                    boolean timeElapsed = (nowMs - lastNotifyMs) >= DownloadNotificationHelper.THROTTLE_MS;

                    if (pctChanged || timeElapsed) {
                        long elapsedMs = Math.max(250L, nowMs - startMs);
                        long sessionBytes = Math.max(0L, downloaded - sessionStartDownloaded);
                        double bytesPerSec = (sessionBytes * 1000.0) / elapsedMs;

                        if (pctChanged) {
                            lastPercent = pct;
                            emitModelStage("downloading", pct, downloaded, totalBytes, Math.round(bytesPerSec));
                        }
                        if (timeElapsed || pct == 100) {
                            lastNotifyMs = nowMs;
                            DownloadNotificationHelper.showProgress(
                                appContext,
                                MODEL_PROGRESS_NOTIFICATION_ID,
                                largeIcon,
                                title,
                                DownloadNotificationHelper.formatStatus(downloaded, totalBytes, pct, bytesPerSec),
                                DownloadNotificationHelper.formatSpeedSubText(bytesPerSec, pct),
                                Math.max(0, pct),
                                totalBytes <= 0
                            );
                        }
                    }
                }
                out.flush();
            }

            if (partFile.length() < MIN_VALID_MODEL_BYTES || (totalBytes > 0 && partFile.length() < totalBytes)) {
                throw new IllegalStateException("Incomplete AI model download — tap to resume");
            }
            if (outFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outFile.delete();
            }
            if (!partFile.renameTo(outFile)) {
                throw new IllegalStateException("Could not save downloaded AI model");
            }

            DownloadNotificationHelper.stopForegroundKeepAlive(appContext, startedKeeper);
            DownloadNotificationHelper.cancel(appContext, MODEL_PROGRESS_NOTIFICATION_ID);
            DownloadNotificationHelper.showCompleted(
                appContext,
                MODEL_READY_NOTIFICATION_ID,
                largeIcon,
                "Offline AI is ready",
                "Downloaded (" + DownloadNotificationHelper.formatBytes(outFile.length()) + "). Saved across future app updates.",
                "Cosmic Apply",
                null
            );
        } catch (Exception e) {
            DownloadNotificationHelper.stopForegroundKeepAlive(appContext, startedKeeper);
            DownloadNotificationHelper.cancel(appContext, MODEL_PROGRESS_NOTIFICATION_ID);
            DownloadNotificationHelper.showFailed(
                appContext,
                MODEL_READY_NOTIFICATION_ID,
                largeIcon,
                "AI download paused",
                e.getMessage()
            );
            throw e;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @PluginMethod
    public void getModelInfo(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String customLabel = prefs.getString(KEY_CUSTOM_MODEL_LABEL, "");
        File modelsDir = new File(getContext().getFilesDir(), "models");
        File customFile = new File(modelsDir, CUSTOM_MODEL_NAME);
        File defaultFile = new File(modelsDir, LOCAL_MODEL_NAME);
        boolean isCustom = customLabel != null && !customLabel.isEmpty() && customFile.exists() && customFile.length() > MIN_VALID_MODEL_BYTES;
        boolean hasDefault = defaultFile.exists() && defaultFile.length() > MIN_VALID_MODEL_BYTES;
        JSObject ret = new JSObject();
        ret.put("isCustom", isCustom);
        ret.put("downloaded", isCustom || hasDefault);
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
        if (nativeIsReady()) {
            JSObject ret = new JSObject();
            ret.put("ready", true);
            emitModelStage("ready", 100, 1, 1, 0);
            call.resolve(ret);
            return;
        }
        executor.execute(() -> {
            try {
                if (nativeIsReady()) {
                    JSObject ret = new JSObject();
                    ret.put("ready", true);
                    emitModelStage("ready", 100, 1, 1, 0);
                    call.resolve(ret);
                    return;
                }
                File modelFile = ensureModelFile(getContext());
                emitModelStage("loading", 100, modelFile.length(), modelFile.length(), 0);
                boolean ok = nativeInitModel(modelFile.getAbsolutePath());
                if (ok) {
                    emitModelStage("ready", 100, modelFile.length(), modelFile.length(), 0);
                }
                JSObject ret = new JSObject();
                ret.put("ready", ok);
                ret.put("modelPath", modelFile.getAbsolutePath());
                if (ok) {
                    call.resolve(ret);
                } else {
                    call.reject("Failed to load Qwen 2.5 1.5B GGUF model");
                }
            } catch (Exception e) {
                emitModelStage("error", 0, 0, 0, 0);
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
    public void abort(PluginCall call) {
        nativeAbort();
        call.resolve();
    }

    private void attachStats(JSObject ret) {
        try {
            int[] stats = nativeGetLastStats();
            if (stats != null && stats.length >= 3) {
                ret.put("ttftMs", stats[0]);
                ret.put("tokensPerSec", stats[1] / 10.0);
                ret.put("tokenCount", stats[2]);
            }
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void generate(PluginCall call) {
        String prompt = call.getString("prompt", "");
        int maxTokens = call.getInt("maxTokens", 128);
        String grammar = call.getString("grammar", "");
        boolean stopOnJsonComplete = Boolean.TRUE.equals(call.getBoolean("stopOnJsonComplete", false));
        if (prompt == null || prompt.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("text", "");
            call.resolve(ret);
            return;
        }
        final String safeGrammar = grammar != null ? grammar : "";
        executor.execute(() -> {
            int prevPrio = Process.getThreadPriority(Process.myTid());
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_DISPLAY);
                if (!nativeIsReady()) {
                    File modelFile = ensureModelFile(getContext());
                    nativeInitModel(modelFile.getAbsolutePath());
                }
                byte[] outBytes = nativeGenerate(prompt, maxTokens, safeGrammar, stopOnJsonComplete);
                String result = outBytes != null ? new String(outBytes, StandardCharsets.UTF_8) : "";
                JSObject ret = new JSObject();
                ret.put("text", result);
                attachStats(ret);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("LocalLlm generate error: " + e.getMessage(), e);
            } finally {
                try { Process.setThreadPriority(prevPrio); } catch (Exception ignored) {}
            }
        });
    }

    private void emitTtsState(String utteranceId, String state) {
        JSObject ev = new JSObject();
        ev.put("utteranceId", utteranceId != null ? utteranceId : "");
        ev.put("state", state);
        notifyListeners("ttsState", ev);
    }

    private void ensureTtsInitialized(Runnable onReady) {
        if (ttsEngine != null && ttsReady) {
            onReady.run();
            return;
        }
        Context appCtx = getContext().getApplicationContext();
        if (ttsEngine == null) {
            ttsEngine = new TextToSpeech(appCtx, status -> {
                if (status == TextToSpeech.SUCCESS) {
                    try {
                        int res = ttsEngine.setLanguage(Locale.getDefault());
                        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                            ttsEngine.setLanguage(Locale.US);
                        }
                        ttsEngine.setSpeechRate(1.02f);
                        ttsEngine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                            @Override
                            public void onStart(String utteranceId) {
                                emitTtsState(utteranceId, "start");
                            }

                            @Override
                            public void onDone(String utteranceId) {
                                emitTtsState(utteranceId, "done");
                            }

                            @Override
                            public void onError(String utteranceId) {
                                emitTtsState(utteranceId, "error");
                            }
                        });
                    } catch (Exception ignored) {}
                    ttsReady = true;
                    onReady.run();
                } else {
                    ttsReady = false;
                    emitTtsState(pendingSpeakId, "error");
                }
            });
        }
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        String utteranceId = call.getString("utteranceId", "tts_" + System.currentTimeMillis());
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }
        String trimmed = text.trim();
        if (trimmed.length() > 3800) {
            trimmed = trimmed.substring(0, 3800);
        }
        final String finalText = trimmed;
        pendingSpeakText = finalText;
        pendingSpeakId = utteranceId;

        getActivity().runOnUiThread(() -> {
            ensureTtsInitialized(() -> {
                String toSpeak = pendingSpeakText;
                String uid = pendingSpeakId;
                pendingSpeakText = null;
                if (ttsEngine != null && ttsReady && toSpeak != null) {
                    ttsEngine.speak(toSpeak, TextToSpeech.QUEUE_FLUSH, null, uid);
                }
            });
            call.resolve();
        });
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        pendingSpeakText = null;
        if (ttsEngine != null && ttsReady) {
            try {
                ttsEngine.stop();
            } catch (Exception ignored) {}
        }
        emitTtsState(pendingSpeakId, "done");
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (ttsEngine != null) {
            try {
                ttsEngine.stop();
                ttsEngine.shutdown();
            } catch (Exception ignored) {}
            ttsEngine = null;
            ttsReady = false;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void generateStream(PluginCall call) {
        String prompt = call.getString("prompt", "");
        int maxTokens = call.getInt("maxTokens", 128);
        String requestId = call.getString("requestId", "");
        if (prompt == null || prompt.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("text", "");
            call.resolve(ret);
            return;
        }
        // Cancel any lingering stale generation before enqueueing the active request.
        nativeAbort();
        executor.execute(() -> {
            int prevPrio = Process.getThreadPriority(Process.myTid());
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_DISPLAY);
                if (!nativeIsReady()) {
                    File modelFile = ensureModelFile(getContext());
                    nativeInitModel(modelFile.getAbsolutePath());
                }
                byte[] outBytes = nativeGenerateStream(prompt, maxTokens, utf8Bytes -> {
                    if (utf8Bytes == null || utf8Bytes.length == 0) return;
                    String piece = new String(utf8Bytes, StandardCharsets.UTF_8);
                    if (piece.isEmpty()) return;
                    JSObject ev = new JSObject();
                    ev.put("requestId", requestId);
                    ev.put("token", piece);
                    notifyListeners("llmToken", ev);
                });
                String result = outBytes != null ? new String(outBytes, StandardCharsets.UTF_8) : "";
                JSObject ret = new JSObject();
                ret.put("text", result);
                attachStats(ret);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("LocalLlm generateStream error: " + e.getMessage(), e);
            } finally {
                try { Process.setThreadPriority(prevPrio); } catch (Exception ignored) {}
            }
        });
    }
}
