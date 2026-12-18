package com.zeroapply.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Message;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.util.Log;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import android.util.LruCache;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.HttpAuthHandler;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.result.ActivityResult;
import androidx.webkit.UserAgentMetadata;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URLDecoder;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;
import org.brotli.dec.BrotliInputStream;

@CapacitorPlugin(name = "NativeBrowser")
public class NativeBrowserPlugin extends Plugin {
    private static final String FALLBACK_DESKTOP_UA =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
    private static final String FALLBACK_MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36";
    private static final Pattern CHROME_VERSION_PATTERN = Pattern.compile("Chrome/(\\d+\\.\\d+\\.\\d+\\.\\d+)");

    private String cachedChromeFullVersion;
    private String cachedChromeMajorVersion;
    private String cachedMobileChromeUa;
    private String cachedDesktopChromeUa;
    private volatile boolean automationFreezeTouch = false;
    private volatile boolean automationSuppressKeyboard = false;

    /**
     * WebView subclass supporting zero-interference AutoApply watching:
     * - freezeTouch consumes user finger events so accidental taps cannot interrupt AI.
     * - suppressKeyboard blocks Android IME popups when AI programmatically focuses fields.
     */
    private static final class ControlledBrowserWebView extends WebView {
        volatile boolean freezeTouch = false;
        volatile boolean suppressKeyboard = false;

        ControlledBrowserWebView(Context context) {
            super(context);
        }

        @Override
        public boolean onCheckIsTextEditor() {
            return !suppressKeyboard && super.onCheckIsTextEditor();
        }

        @Override
        public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
            if (suppressKeyboard) return null;
            return super.onCreateInputConnection(outAttrs);
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            if (freezeTouch) return true;
            return super.onTouchEvent(event);
        }

        @Override
        public boolean onInterceptTouchEvent(MotionEvent ev) {
            if (freezeTouch) return true;
            return super.onInterceptTouchEvent(ev);
        }
    }

    private static class TabState {
        WebView webView;
        String url = "https://www.linkedin.com/jobs";
        String title = "";
        boolean loading = false;
        int progress = 0;
        boolean desktopMode = true;
    }

    private ValueCallback<Uri[]> pendingFileCallback;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;

    private final Map<String, TabState> tabs = new ConcurrentHashMap<>();
    private final Map<String, PluginCall> pendingJsCalls = new ConcurrentHashMap<>();
    private final AtomicInteger jsCallSeq = new AtomicInteger(1);
    private final LruCache<String, byte[]> cssCompatCache = new LruCache<String, byte[]>(8 * 1024 * 1024) {
        @Override
        protected int sizeOf(String key, byte[] value) {
            return value.length;
        }
    };

    private class AsyncJsBridge {
        @JavascriptInterface
        public void onResult(String id, String resultJson) {
            PluginCall call = pendingJsCalls.remove(id);
            if (call == null) return;
            JSObject ret = new JSObject();
            ret.put("resultJson", resultJson != null ? resultJson : "null");
            call.resolve(ret);
        }

        @JavascriptInterface
        public void onError(String id, String message) {
            PluginCall call = pendingJsCalls.remove(id);
            if (call == null) return;
            call.reject(message != null ? message : "JavaScript execution failed");
        }

        @JavascriptInterface
        public void saveDownload(String dataUrlOrBase64, String fileName, String mimeType) {
            if (getActivity() == null) return;
            getActivity().runOnUiThread(() -> saveBase64ToDownloads(dataUrlOrBase64, fileName, mimeType));
        }
    }

    private void saveBase64ToDownloads(String dataUrlOrBase64, String rawName, String rawMime) {
        if (dataUrlOrBase64 == null || dataUrlOrBase64.isEmpty()) return;
        try {
            String cleanB64 = dataUrlOrBase64;
            String detectedMime = (rawMime != null && !rawMime.isEmpty()) ? rawMime : "application/octet-stream";
            if (cleanB64.startsWith("data:")) {
                int comma = cleanB64.indexOf(',');
                if (comma > 5) {
                    String header = cleanB64.substring(5, comma);
                    int semi = header.indexOf(';');
                    if (semi > 0) detectedMime = header.substring(0, semi);
                    cleanB64 = cleanB64.substring(comma + 1);
                }
            }
            byte[] bytes = Base64.decode(cleanB64, Base64.DEFAULT);
            String fileName = (rawName != null && !rawName.isEmpty())
                ? rawName.replaceAll("[^a-zA-Z0-9._-]", "_")
                : ("download_" + System.currentTimeMillis());

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                cv.put(MediaStore.Downloads.MIME_TYPE, detectedMime);
                cv.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri != null) {
                    try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) {
                        if (os != null) {
                            os.write(bytes);
                            os.flush();
                        }
                    }
                    cv.clear();
                    cv.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContext().getContentResolver().update(uri, cv, null, null);
                }
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!dir.exists()) dir.mkdirs();
                File out = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(bytes);
                    fos.flush();
                }
            }
            Toast.makeText(getContext(), "Saved " + fileName + " to Downloads", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Log.w("NativeBrowser", "Blob download failed: " + e.getMessage());
            Toast.makeText(getContext(), "Could not save download", Toast.LENGTH_SHORT).show();
        }
    }

    private static String tabIdFrom(PluginCall call) {
        String id = call.getString("tabId", "default");
        return (id == null || id.isEmpty()) ? "default" : id;
    }

    private void ensureChromeIdentityResolved() {
        if (cachedMobileChromeUa != null && cachedDesktopChromeUa != null) return;
        String defaultUa = "";
        try {
            if (getContext() != null) {
                defaultUa = WebSettings.getDefaultUserAgent(getContext());
            }
        } catch (Exception ignored) {}

        String fullVer = "134.0.0.0";
        String majorVer = "134";
        Matcher m = CHROME_VERSION_PATTERN.matcher(defaultUa);
        if (m.find()) {
            fullVer = m.group(1);
            int dot = fullVer.indexOf('.');
            majorVer = dot > 0 ? fullVer.substring(0, dot) : fullVer;
        }
        cachedChromeFullVersion = fullVer;
        cachedChromeMajorVersion = majorVer;

        // Strip Android WebView markers ("; wv" and "Version/x.y ") while keeping exact Chromium version
        if (!defaultUa.isEmpty()) {
            String cleaned = defaultUa
                .replaceAll(";\\s*wv\\)", ")")
                .replaceAll(";\\s*wv;", ";")
                .replaceFirst("Version/\\d+(?:\\.\\d+)*\\s+", "");
            cachedMobileChromeUa = cleaned;
        } else {
            cachedMobileChromeUa = FALLBACK_MOBILE_UA;
        }
        cachedDesktopChromeUa =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/"
                + majorVer + ".0.0.0 Safari/537.36";
    }

    /**
     * Configures HTTP User-Agent, Client Hints (Sec-CH-UA / navigator.userAgentData), and suppresses
     * the X-Requested-With app package header so Google/Apple/Microsoft OAuth pages recognize WebView
     * as standard Chrome rather than blocking with "This browser or app may not be secure".
     */
    private void applyBrowserIdentity(WebView wv, boolean useDesktop) {
        ensureChromeIdentityResolved();
        WebSettings settings = wv.getSettings();
        String targetUa = useDesktop ? cachedDesktopChromeUa : cachedMobileChromeUa;
        if (!targetUa.equals(settings.getUserAgentString())) {
            settings.setUserAgentString(targetUa);
        }
        wv.setInitialScale(0);

        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            WebSettingsCompat.setRequestedWithHeaderOriginAllowList(settings, Collections.emptySet());
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) {
            String fullVer = cachedChromeFullVersion != null ? cachedChromeFullVersion : "134.0.0.0";
            String majorVer = cachedChromeMajorVersion != null ? cachedChromeMajorVersion : "134";
            List<UserAgentMetadata.BrandVersion> brands = Arrays.asList(
                new UserAgentMetadata.BrandVersion.Builder()
                    .setBrand("Google Chrome")
                    .setMajorVersion(majorVer)
                    .setFullVersion(fullVer)
                    .build(),
                new UserAgentMetadata.BrandVersion.Builder()
                    .setBrand("Chromium")
                    .setMajorVersion(majorVer)
                    .setFullVersion(fullVer)
                    .build(),
                new UserAgentMetadata.BrandVersion.Builder()
                    .setBrand("Not-A.Brand")
                    .setMajorVersion("99")
                    .setFullVersion("99.0.0.0")
                    .build()
            );
            String androidRel = Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "14";
            UserAgentMetadata metadata = new UserAgentMetadata.Builder()
                .setBrandVersionList(brands)
                .setFullVersion(fullVer)
                .setPlatform(useDesktop ? "macOS" : "Android")
                .setPlatformVersion(useDesktop ? "14.5.0" : androidRel)
                .setArchitecture(useDesktop ? "arm" : "")
                .setModel(useDesktop ? "" : (Build.MODEL != null ? Build.MODEL : ""))
                .setMobile(!useDesktop)
                .build();
            WebSettingsCompat.setUserAgentMetadata(settings, metadata);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebViewSettings(WebView wv, boolean isPopup, boolean desktopMode) {
        wv.setFocusable(true);
        wv.setFocusableInTouchMode(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            wv.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_YES);
        }
        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSaveFormData(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(true);

        boolean useDesktop = !isPopup && desktopMode;
        applyBrowserIdentity(wv, useDesktop);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(wv, true);
    }

    private void attachRealBrowserHandlers(WebView wv, String tabId) {
        wv.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url == null || url.isEmpty()) return;
            String filename = URLUtil.guessFileName(url, contentDisposition, mimetype);
            if (url.startsWith("data:")) {
                saveBase64ToDownloads(url, filename, mimetype);
                return;
            }
            if (url.startsWith("blob:")) {
                String quotedUrl = org.json.JSONObject.quote(url);
                String quotedName = org.json.JSONObject.quote(filename);
                String quotedMime = org.json.JSONObject.quote(mimetype != null ? mimetype : "application/octet-stream");
                String js = "(function(){fetch(" + quotedUrl + ").then(function(r){return r.blob();}).then(function(b){"
                    + "var fr=new FileReader();fr.onloadend=function(){if(window.__zaNativeBridge&&fr.result){"
                    + "window.__zaNativeBridge.saveDownload(String(fr.result)," + quotedName + ",b.type||" + quotedMime + ");}};"
                    + "fr.readAsDataURL(b);}).catch(function(){});})();";
                wv.evaluateJavascript(js, null);
                return;
            }
            if (!(url.startsWith("http://") || url.startsWith("https://"))) return;
            try {
                DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) return;
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                if (mimetype != null && !mimetype.isEmpty()) req.setMimeType(mimetype);
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null && !cookies.isEmpty()) req.addRequestHeader("Cookie", cookies);
                if (userAgent != null && !userAgent.isEmpty()) req.addRequestHeader("User-Agent", userAgent);
                if (wv.getUrl() != null && !wv.getUrl().isEmpty()) req.addRequestHeader("Referer", wv.getUrl());
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
                dm.enqueue(req);
                getActivity().runOnUiThread(() ->
                    Toast.makeText(getContext(), "Downloading " + filename, Toast.LENGTH_SHORT).show()
                );
            } catch (Exception e) {
                Log.w("NativeBrowser", "Download fallback: " + e.getMessage());
            }
        });
        wv.setFindListener((activeMatchOrdinal, numberOfMatches, isDoneCounting) -> {
            if (!isDoneCounting || tabId == null) return;
            JSObject data = new JSObject();
            data.put("tabId", tabId);
            data.put("activeMatch", numberOfMatches > 0 ? activeMatchOrdinal + 1 : 0);
            data.put("matches", numberOfMatches);
            notifyListeners("findResult", data);
        });
        if (tabId != null) {
            wv.setOnLongClickListener(v -> {
                WebView.HitTestResult hit = wv.getHitTestResult();
                if (hit == null) return false;
                int type = hit.getType();
                String extra = hit.getExtra();
                if (extra == null || !(extra.startsWith("http://") || extra.startsWith("https://"))) {
                    return false;
                }
                boolean isLink = type == WebView.HitTestResult.SRC_ANCHOR_TYPE
                    || type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE;
                boolean isImage = type == WebView.HitTestResult.IMAGE_TYPE
                    || type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE;
                if (!isLink && !isImage) return false;
                showLinkContextMenu(tabId, extra, isLink, isImage);
                return true;
            });
        }
    }

    private void showLinkContextMenu(String tabId, String url, boolean isLink, boolean isImage) {
        if (getActivity() == null || getActivity().isFinishing()) return;
        java.util.List<String> labels = new java.util.ArrayList<>();
        java.util.List<Runnable> actions = new java.util.ArrayList<>();
        if (isLink) {
            labels.add("Open in new tab");
            actions.add(() -> emitNewWindow(tabId, url));
        }
        labels.add("Copy link address");
        actions.add(() -> {
            ClipboardManager cb = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (cb != null) {
                cb.setPrimaryClip(ClipData.newPlainText("URL", url));
                Toast.makeText(getContext(), "Link copied", Toast.LENGTH_SHORT).show();
            }
        });
        labels.add("Share link");
        actions.add(() -> launchShareSheet(url, ""));
        labels.add("Open in Chrome");
        actions.add(() -> {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception ignored) {}
        });
        if (isImage) {
            labels.add("Download image");
            actions.add(() -> {
                try {
                    DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                    if (dm != null) {
                        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                        req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, URLUtil.guessFileName(url, null, "image/*"));
                        dm.enqueue(req);
                        Toast.makeText(getContext(), "Downloading image", Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception ignored) {}
            });
        }
        new AlertDialog.Builder(getActivity())
            .setTitle(url.length() > 54 ? url.substring(0, 54) + "..." : url)
            .setItems(labels.toArray(new String[0]), (d, idx) -> {
                if (idx >= 0 && idx < actions.size()) actions.get(idx).run();
            })
            .show();
    }

    private void launchShareSheet(String url, String title) {
        if (getActivity() == null || url == null || url.isEmpty()) return;
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            if (title != null && !title.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title);
            send.putExtra(Intent.EXTRA_TEXT, url);
            getActivity().startActivity(Intent.createChooser(send, "Share link"));
        } catch (Exception ignored) {}
    }

    public boolean handleHardwareBack() {
        if (fullscreenView != null) {
            getActivity().runOnUiThread(this::exitFullscreenView);
            return true;
        }
        for (TabState state : tabs.values()) {
            if (state != null && state.webView != null
                    && state.webView.getVisibility() == View.VISIBLE
                    && state.webView.canGoBack()) {
                getActivity().runOnUiThread(() -> state.webView.goBack());
                return true;
            }
        }
        return false;
    }

    private void exitFullscreenView() {
        if (fullscreenView != null && getActivity() != null) {
            ViewGroup root = (ViewGroup) getActivity().findViewById(android.R.id.content);
            if (root != null) root.removeView(fullscreenView);
            fullscreenView = null;
        }
        if (fullscreenCallback != null) {
            try { fullscreenCallback.onCustomViewHidden(); } catch (Exception ignored) {}
            fullscreenCallback = null;
        }
    }

    private boolean handleSpecialSchemeUrl(WebView view, String url) {
        if (url == null || url.isEmpty()) return false;
        if (url.startsWith("http://") || url.startsWith("https://")) return false;
        if (url.startsWith("intent://")) {
            try {
                int idx = url.indexOf("S.browser_fallback_url=");
                if (idx >= 0) {
                    int start = idx + "S.browser_fallback_url=".length();
                    int end = url.indexOf(';', start);
                    String encoded = end > start ? url.substring(start, end) : url.substring(start);
                    String fallback = URLDecoder.decode(encoded, "UTF-8");
                    if (fallback.startsWith("http://") || fallback.startsWith("https://")) {
                        view.loadUrl(fallback);
                        return true;
                    }
                }
                Intent parsed = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                if (parsed != null) {
                    String fallback = parsed.getStringExtra("browser_fallback_url");
                    if (fallback != null && (fallback.startsWith("http://") || fallback.startsWith("https://"))) {
                        view.loadUrl(fallback);
                        return true;
                    }
                    String dataStr = parsed.getDataString();
                    if (dataStr != null && (dataStr.startsWith("http://") || dataStr.startsWith("https://"))) {
                        view.loadUrl(dataStr);
                        return true;
                    }
                }
            } catch (Exception ignored) {}
            return true;
        }
        if (url.startsWith("mailto:") || url.startsWith("tel:")) {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                getActivity().startActivity(i);
            } catch (Exception ignored) {}
            return true;
        }
        return true;
    }

    private boolean isAutomationDialogAutoAcceptActive() {
        return automationSuppressKeyboard || automationFreezeTouch;
    }

    private static boolean isDestructiveAccountConfirm(String message) {
        if (message == null) return false;
        String lower = message.toLowerCase(java.util.Locale.ROOT);
        return lower.contains("delete account")
            || lower.contains("remove account")
            || lower.contains("close account")
            || lower.contains("deactivate")
            || lower.contains("sign out")
            || lower.contains("log out")
            || lower.contains("logout")
            || lower.contains("cancel subscription")
            || lower.contains("reset password");
    }

    private static boolean isAutofillOrAllowPrompt(String message) {
        if (message == null) return false;
        String lower = message.toLowerCase(java.util.Locale.ROOT);
        return lower.contains("overwrite")
            || lower.contains("extracted from")
            || lower.contains("uploaded resume")
            || lower.contains("existing data")
            || lower.contains("auto-fill")
            || lower.contains("autofill")
            || lower.contains("populate")
            || lower.contains("parse")
            || lower.contains("resume")
            || lower.contains("allow")
            || lower.contains("permission")
            || lower.contains("notification")
            || lower.contains("cookie")
            || lower.contains("consent")
            || lower.contains("location");
    }

    private void handleGeolocationPermissionPrompt(String origin, GeolocationPermissions.Callback callback) {
        if (isAutomationDialogAutoAcceptActive()) {
            Log.i("NativeBrowser", "Auto-allowed geolocation permission for: " + origin);
            callback.invoke(origin, true, false);
            return;
        }
        if (getActivity() == null || getActivity().isFinishing()) {
            callback.invoke(origin, false, false);
            return;
        }
        new AlertDialog.Builder(getActivity())
            .setTitle("Location Access")
            .setMessage("Allow " + (origin != null ? origin : "this website") + " to know your location?")
            .setPositiveButton("Allow", (d, w) -> callback.invoke(origin, true, false))
            .setNegativeButton("Block", (d, w) -> callback.invoke(origin, false, false))
            .setOnCancelListener(d -> callback.invoke(origin, false, false))
            .show();
    }

    private void showJsAlert(String message, JsResult result) {
        if (isAutomationDialogAutoAcceptActive() || isAutofillOrAllowPrompt(message)) {
            Log.i("NativeBrowser", "Auto-accepted JS alert: " + (message != null ? message : ""));
            result.confirm();
            return;
        }
        if (getActivity() == null || getActivity().isFinishing()) {
            result.cancel();
            return;
        }
        new AlertDialog.Builder(getActivity())
            .setMessage(message != null ? message : "")
            .setPositiveButton("OK", (d, w) -> result.confirm())
            .setOnCancelListener(d -> result.cancel())
            .show();
    }

    private void showJsConfirm(String message, JsResult result) {
        if (!isDestructiveAccountConfirm(message)
            && (isAutomationDialogAutoAcceptActive() || isAutofillOrAllowPrompt(message))) {
            Log.i("NativeBrowser", "Auto-confirmed JS dialog (OK/Allow): " + (message != null ? message : ""));
            result.confirm();
            return;
        }
        if (getActivity() == null || getActivity().isFinishing()) {
            result.cancel();
            return;
        }
        new AlertDialog.Builder(getActivity())
            .setMessage(message != null ? message : "")
            .setPositiveButton("OK", (d, w) -> result.confirm())
            .setNegativeButton("Cancel", (d, w) -> result.cancel())
            .setOnCancelListener(d -> result.cancel())
            .show();
    }

    private void showJsPrompt(String message, String defaultValue, JsPromptResult result) {
        if (getActivity() == null || getActivity().isFinishing()) {
            result.cancel();
            return;
        }
        EditText input = new EditText(getActivity());
        input.setText(defaultValue != null ? defaultValue : "");
        new AlertDialog.Builder(getActivity())
            .setMessage(message != null ? message : "")
            .setView(input)
            .setPositiveButton("OK", (d, w) -> result.confirm(input.getText().toString()))
            .setNegativeButton("Cancel", (d, w) -> result.cancel())
            .setOnCancelListener(d -> result.cancel())
            .show();
    }

    private void showHttpAuthDialog(HttpAuthHandler handler, String host, String realm) {
        if (getActivity() == null || getActivity().isFinishing()) {
            handler.cancel();
            return;
        }
        LinearLayout layout = new LinearLayout(getActivity());
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(16 * getContext().getResources().getDisplayMetrics().density);
        layout.setPadding(pad, pad / 2, pad, 0);
        EditText userField = new EditText(getActivity());
        userField.setHint("Username");
        EditText passField = new EditText(getActivity());
        passField.setHint("Password");
        passField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        layout.addView(userField);
        layout.addView(passField);
        new AlertDialog.Builder(getActivity())
            .setTitle("Sign in to " + (host != null ? host : "website"))
            .setMessage(realm != null && !realm.isEmpty() ? realm : "Authentication required")
            .setView(layout)
            .setPositiveButton("Sign in", (d, w) -> handler.proceed(userField.getText().toString(), passField.getText().toString()))
            .setNegativeButton("Cancel", (d, w) -> handler.cancel())
            .setOnCancelListener(d -> handler.cancel())
            .show();
    }

    private static final String RESUME_PREFS = "zeroapply_resume_prefs";
    private static final String KEY_RESUME_NAME = "saved_resume_name";

    private File getSavedResumeFile() {
        String name = getContext().getSharedPreferences(RESUME_PREFS, Context.MODE_PRIVATE)
            .getString(KEY_RESUME_NAME, "");
        if (name == null || name.isEmpty()) return null;
        File dir = new File(getContext().getCacheDir(), "resumes");
        String safeName = name.replaceAll("[^a-zA-Z0-9._-]", "_");
        File f = new File(dir, safeName.isEmpty() ? "resume.pdf" : safeName);
        return (f.exists() && f.length() > 32) ? f : null;
    }

    private static boolean acceptsResumeFile(WebChromeClient.FileChooserParams params) {
        if (params == null) return true;
        String[] types = params.getAcceptTypes();
        if (types == null || types.length == 0) return true;
        for (String raw : types) {
            if (raw == null || raw.trim().isEmpty()) return true;
            String lower = raw.toLowerCase(Locale.US);
            if (lower.contains("*/*") || lower.contains("pdf") || lower.contains("doc") || lower.contains("application/")) {
                return true;
            }
        }
        return false;
    }

    private void openSystemFilePicker(WebChromeClient.FileChooserParams params) {
        try {
            Intent intent = params != null ? params.createIntent() : new Intent(Intent.ACTION_GET_CONTENT);
            if (params == null) {
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
            }
            startActivityForResult((PluginCall) null, intent, "onFilePickerResult");
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                fallback.addCategory(Intent.CATEGORY_OPENABLE);
                fallback.setType("*/*");
                startActivityForResult((PluginCall) null, Intent.createChooser(fallback, "Select file"), "onFilePickerResult");
            } catch (Exception ignored) {
                if (pendingFileCallback != null) {
                    pendingFileCallback.onReceiveValue(null);
                    pendingFileCallback = null;
                }
            }
        }
    }

    private boolean launchFileChooser(ValueCallback<Uri[]> filePathCallback, WebChromeClient.FileChooserParams params) {
        if (pendingFileCallback != null) {
            try { pendingFileCallback.onReceiveValue(null); } catch (Exception ignored) {}
            pendingFileCallback = null;
        }
        pendingFileCallback = filePathCallback;

        File savedResume = acceptsResumeFile(params) ? getSavedResumeFile() : null;
        if (savedResume != null && getActivity() != null && !getActivity().isFinishing()) {
            String displayName = savedResume.getName();
            getActivity().runOnUiThread(() -> new AlertDialog.Builder(getActivity())
                .setTitle("Attach Saved Resume?")
                .setMessage("Ready to attach: " + displayName)
                .setPositiveButton("Attach Resume", (d, w) -> {
                    if (pendingFileCallback == null) return;
                    try {
                        Uri uri = FileProvider.getUriForFile(
                            getContext(),
                            getContext().getPackageName() + ".fileprovider",
                            savedResume
                        );
                        pendingFileCallback.onReceiveValue(new Uri[]{ uri });
                    } catch (Exception err) {
                        openSystemFilePicker(params);
                        return;
                    }
                    pendingFileCallback = null;
                })
                .setNegativeButton("Browse Phone Files", (d, w) -> openSystemFilePicker(params))
                .setOnCancelListener(d -> {
                    if (pendingFileCallback != null) {
                        pendingFileCallback.onReceiveValue(null);
                        pendingFileCallback = null;
                    }
                })
                .show());
            return true;
        }

        openSystemFilePicker(params);
        return true;
    }

    @ActivityCallback
    private void onFilePickerResult(PluginCall call, ActivityResult result) {
        if (pendingFileCallback == null) return;
        Uri[] uris = null;
        if (result != null && result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            Intent data = result.getData();
            if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                int count = data.getClipData().getItemCount();
                uris = new Uri[count];
                for (int i = 0; i < count; i++) {
                    uris[i] = data.getClipData().getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                uris = new Uri[]{ data.getData() };
            }
        }
        try {
            pendingFileCallback.onReceiveValue(uris);
        } finally {
            pendingFileCallback = null;
        }
    }

    private static final String EXTERNAL_PAGE_POLYFILLS =
        "(function(){try{var g=globalThis;"
        + "if(typeof g.Iterator==='undefined'){var I=function(){};I.prototype=Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))||{};I.from=function(x){return x&&x[Symbol.iterator]?x[Symbol.iterator]():x;};g.Iterator=I;}"
        + "if(typeof Promise.withResolvers!=='function'){Promise.withResolvers=function(){var r,j,p=new Promise(function(a,b){r=a;j=b;});return{promise:p,resolve:r,reject:j};};}"
        + "if(typeof Promise.try!=='function'){Promise.try=function(f){var a=Array.prototype.slice.call(arguments,1);return new Promise(function(r){r(f.apply(void 0,a));});};}"
        + "if(typeof URL!=='undefined'&&typeof URL.canParse!=='function'){URL.canParse=function(u,b){try{new URL(u,b);return true;}catch(e){return false;}};}"
        + "if(typeof Map.prototype.getOrInsert!=='function'){Map.prototype.getOrInsert=function(k,v){if(this.has(k))return this.get(k);this.set(k,v);return v;};}"
        + "if(typeof Map.prototype.getOrInsertComputed!=='function'){Map.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);var v=f(k);this.set(k,v);return v;};}"
        + "}catch(e){}})();";

    private static final String PC_VIEWPORT_LOCK_JS =
        "(function(){try{var h=(location.hostname||'').toLowerCase();"
        + "var isAuth=h.includes('accounts.google.')||h.includes('accounts.youtube.')||h.includes('myaccount.google.')||h.includes('apis.google.com')||h.includes('gds.google.com')||h.includes('appleid.')||h.includes('login.microsoftonline.')||h.includes('login.live.')||h.includes('challenges.cloudflare.com')||h.includes('recaptcha.net')||h.includes('hcaptcha.com');"
        + "var c=isAuth?'width=device-width, initial-scale=1.0, maximum-scale=3.0':'width=1180, minimum-scale=0.25, maximum-scale=3.0';"
        + "var apply=function(){if(!document.head)return;var vp=document.querySelector('meta[name=\"viewport\"]');"
        + "if(vp){if(vp.getAttribute('content')!==c)vp.setAttribute('content',c);}"
        + "else{var m=document.createElement('meta');m.name='viewport';m.content=c;document.head.appendChild(m);}};"
        + "apply();"
        + "if(!window.__zaVpObs&&typeof MutationObserver!=='undefined'&&document.head){window.__zaVpObs=new MutationObserver(apply);"
        + "window.__zaVpObs.observe(document.head,{childList:true,subtree:false});}"
        + "}catch(e){}})();";

    private static boolean isThirdPartyAuthProviderUrl(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase(Locale.US);
        return lower.contains("accounts.google.")
            || lower.contains("accounts.youtube.com")
            || lower.contains("myaccount.google.com")
            || lower.contains("gds.google.com")
            || lower.contains("oauth2.googleapis.com")
            || lower.contains("apis.google.com")
            || lower.contains("consent.youtube.com")
            || lower.contains("appleid.apple.com")
            || lower.contains("login.microsoftonline.com")
            || lower.contains("login.live.com")
            || lower.contains("github.com/login")
            || lower.contains("github.com/sessions");
    }

    private static boolean isOAuthFlowUrl(String url) {
        if (url == null) return false;
        if (isThirdPartyAuthProviderUrl(url)) return true;
        String lower = url.toLowerCase(Locale.US);
        return lower.contains("oauth")
            || lower.contains("/auth")
            || lower.contains("__/auth/")
            || lower.contains("/gsi/")
            || lower.contains("/sso")
            || lower.contains("/saml")
            || lower.contains("/authorize")
            || lower.contains("/callback")
            || lower.contains("/login")
            || lower.contains("/signin")
            || lower.contains("/sign-in")
            || lower.contains("/connect/google")
            || lower.contains("/accounts/google")
            || lower.contains("auth0.com")
            || lower.contains("okta.com")
            || lower.contains(".clerk.")
            || lower.contains("supabase.co/auth")
            || lower.contains("amazoncognito.com")
            || lower.contains("redirect_uri=")
            || lower.contains("response_type=")
            || lower.contains("id_token=")
            || lower.contains("access_token=")
            || lower.contains("?code=")
            || lower.contains("&code=");
    }

    private static boolean isOAuthUrl(String url) {
        return isOAuthFlowUrl(url);
    }

    private boolean handleNavigationRequest(WebView view, WebResourceRequest request, boolean defaultDesktop) {
        String url = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
        if (handleSpecialSchemeUrl(view, url)) return true;
        if (request != null && request.isForMainFrame()) {
            boolean isAuthProvider = isThirdPartyAuthProviderUrl(url);
            boolean isOAuthRedirectOrCallback = !isAuthProvider && isOAuthFlowUrl(url);
            if (isOAuthRedirectOrCallback) {
                // Never cancel/reload an in-flight OAuth callback (?code=, #id_token=, SameSite redirect chain).
                // Desktop UA will be restored silently in onPageFinished if defaultDesktop is true.
                return false;
            }
            boolean wantDesktop = defaultDesktop && !isAuthProvider;
            ensureChromeIdentityResolved();
            String desiredUa = wantDesktop ? cachedDesktopChromeUa : cachedMobileChromeUa;
            if (!desiredUa.equals(view.getSettings().getUserAgentString())) {
                applyBrowserIdentity(view, wantDesktop);
                if ("GET".equalsIgnoreCase(request.getMethod()) && !url.contains("#")) {
                    view.loadUrl(url);
                    return true;
                }
            }
        }
        return false;
    }

    private static String extractHost(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return "";
        try {
            String host = Uri.parse(rawUrl).getHost();
            return host != null ? host.toLowerCase(Locale.US) : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void openPopupDialog(String parentTabId, Message resultMsg) {
        if (getActivity() == null || getActivity().isFinishing()) return;
        TabState parentState = parentTabId != null ? tabs.get(parentTabId) : null;
        final String openerHost = parentState != null ? extractHost(parentState.url) : "";
        final boolean[] visitedAuthProvider = { false };
        final boolean[] closedByPageJs = { false };
        final String[] lastPopupHost = { "" };

        Dialog dialog = new Dialog(getActivity(), android.R.style.Theme_DeviceDefault_Light_NoActionBar);
        if (dialog.getWindow() != null) {
            dialog.getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        LinearLayout root = new LinearLayout(getContext());
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);

        float density = getContext().getResources().getDisplayMetrics().density;
        LinearLayout header = new LinearLayout(getContext());
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(Color.parseColor("#0F172A"));
        int hPad = Math.round(10 * density);
        int vPad = Math.round(8 * density);
        header.setPadding(hPad, vPad, hPad, vPad);

        TextView titleView = new TextView(getContext());
        titleView.setText("Secure Sign-In");
        titleView.setTextSize(13.5f);
        titleView.setTextColor(Color.parseColor("#F8FAFC"));
        titleView.setSingleLine(true);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tp.setMargins(Math.round(8 * density), 0, Math.round(8 * density), 0);
        header.addView(titleView, tp);

        WebView popupWv = new WebView(getContext());
        configureWebViewSettings(popupWv, true, false);
        attachRealBrowserHandlers(popupWv, null);

        Button backBtn = new Button(getContext());
        backBtn.setText("‹");
        backBtn.setTextSize(16f);
        backBtn.setTextColor(Color.WHITE);
        backBtn.setBackgroundColor(Color.TRANSPARENT);
        backBtn.setMinWidth(Math.round(36 * density));
        backBtn.setMinimumWidth(Math.round(36 * density));
        backBtn.setOnClickListener(v -> {
            if (popupWv.canGoBack()) popupWv.goBack();
        });
        header.addView(backBtn, 0);

        Button reloadBtn = new Button(getContext());
        reloadBtn.setText("↻");
        reloadBtn.setTextSize(14f);
        reloadBtn.setTextColor(Color.parseColor("#CBD5E1"));
        reloadBtn.setBackgroundColor(Color.TRANSPARENT);
        reloadBtn.setMinWidth(Math.round(36 * density));
        reloadBtn.setMinimumWidth(Math.round(36 * density));
        reloadBtn.setOnClickListener(v -> popupWv.reload());
        header.addView(reloadBtn);

        Button closeBtn = new Button(getContext());
        closeBtn.setText("Done");
        closeBtn.setAllCaps(false);
        closeBtn.setTextSize(12.5f);
        closeBtn.setTextColor(Color.parseColor("#0F172A"));
        closeBtn.setBackgroundColor(Color.parseColor("#E2E8F0"));
        closeBtn.setPadding(Math.round(12 * density), Math.round(4 * density), Math.round(12 * density), Math.round(4 * density));
        closeBtn.setOnClickListener(v -> {
            CookieManager.getInstance().flush();
            popupWv.destroy();
            dialog.dismiss();
        });
        header.addView(closeBtn);

        root.addView(header, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        root.addView(popupWv, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        popupWv.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return interceptCompressedAsset(request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigationRequest(view, request, false);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                view.evaluateJavascript(EXTERNAL_PAGE_POLYFILLS, null);
                if (url != null && !url.isEmpty()) {
                    titleView.setText(url);
                    if (isThirdPartyAuthProviderUrl(url)) {
                        visitedAuthProvider[0] = true;
                    }
                    String host = extractHost(url);
                    if (!host.isEmpty()) lastPopupHost[0] = host;
                }
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                view.evaluateJavascript(EXTERNAL_PAGE_POLYFILLS, null);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                CookieManager.getInstance().flush();
                if (url != null && isThirdPartyAuthProviderUrl(url)) {
                    visitedAuthProvider[0] = true;
                }
                String host = extractHost(url);
                if (!host.isEmpty()) lastPopupHost[0] = host;
                if (view.getTitle() != null && !view.getTitle().isEmpty()) {
                    titleView.setText(view.getTitle());
                }
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                showHttpAuthDialog(handler, host, realm);
            }
        });

        popupWv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                showJsAlert(message, result);
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                showJsConfirm(message, result);
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                showJsPrompt(message, defaultValue, result);
                return true;
            }

            @Override
            public boolean onJsBeforeUnload(WebView view, String url, String message, JsResult result) {
                if (isAutomationDialogAutoAcceptActive()) {
                    result.confirm();
                    return true;
                }
                return super.onJsBeforeUnload(view, url, message, result);
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                handleGeolocationPermissionPrompt(origin, callback);
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (request != null) {
                    getActivity().runOnUiThread(() -> request.grant(request.getResources()));
                }
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                return launchFileChooser(filePathCallback, fileChooserParams);
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                openPopupDialog(parentTabId, resultMsg);
                return true;
            }

            @Override
            public void onCloseWindow(WebView window) {
                closedByPageJs[0] = true;
                CookieManager.getInstance().flush();
                try { dialog.dismiss(); } catch (Exception ignored) {}
                try { window.destroy(); } catch (Exception ignored) {}
            }
        });

        dialog.setContentView(root);
        dialog.setOnDismissListener(d -> {
            CookieManager.getInstance().flush();
            try { popupWv.destroy(); } catch (Exception ignored) {}
            if (visitedAuthProvider[0]
                && !closedByPageJs[0]
                && parentState != null
                && parentState.webView != null
                && !openerHost.isEmpty()
                && !lastPopupHost[0].isEmpty()
                && (lastPopupHost[0].equals(openerHost) || lastPopupHost[0].endsWith("." + openerHost) || openerHost.endsWith("." + lastPopupHost[0]))) {
                // COOP or popup callback returned to opener host without calling window.close(): sync parent tab.
                try { parentState.webView.reload(); } catch (Exception ignored) {}
            }
        });
        dialog.show();

        if (resultMsg != null && resultMsg.obj instanceof WebView.WebViewTransport) {
            ((WebView.WebViewTransport) resultMsg.obj).setWebView(popupWv);
            resultMsg.sendToTarget();
        }
    }

    /**
     * Decodes Brotli/Gzip/Deflate CDN assets across major job portals (LinkedIn, Indeed, Naukri,
     * Glassdoor, Unstop, Greenhouse, Lever, Workday, Ashby) so older Android System WebViews
     * receive decoded, CSS-polyfilled stylesheets and scripts without ERR_CONTENT_DECODING_FAILED.
     */
    private static boolean shouldInterceptPortalAsset(String lowerHost, String lowerPath) {
        if (lowerPath == null || lowerPath.isEmpty()) return false;
        if (lowerPath.contains("/api/") || lowerPath.contains("/graphql") || lowerPath.contains("/voyager/")) {
            return false;
        }
        boolean isKnownPortalHost = "static.licdn.com".equals(lowerHost)
            || (lowerHost.startsWith("static") && lowerHost.endsWith(".licdn.com"))
            || lowerHost.endsWith("naukricdn.com")
            || lowerHost.endsWith("indeed.com")
            || lowerHost.endsWith("indeed.net")
            || lowerHost.endsWith("glassdoor.com")
            || lowerHost.endsWith("d8it.com")
            || lowerHost.endsWith("greenhouse.io")
            || lowerHost.endsWith("lever.co")
            || lowerHost.endsWith("myworkdayjobs.com")
            || lowerHost.endsWith("ashbyhq.com")
            || lowerHost.endsWith("smartrecruiters.com");
        if (!isKnownPortalHost) return false;
        if ("static.licdn.com".equals(lowerHost) || (lowerHost.startsWith("static") && lowerHost.endsWith(".licdn.com"))) {
            return true;
        }
        return lowerPath.endsWith(".css")
            || lowerPath.endsWith(".js")
            || lowerPath.endsWith(".mjs")
            || lowerPath.endsWith(".woff2")
            || lowerPath.endsWith(".woff");
    }

    private WebResourceResponse interceptCompressedAsset(WebResourceRequest request) {
        if (request == null || request.getUrl() == null) return null;
        if (!"GET".equalsIgnoreCase(request.getMethod())) return null;

        String scheme = request.getUrl().getScheme();
        String host = request.getUrl().getHost();
        if (!"https".equalsIgnoreCase(scheme) || host == null) return null;
        String lowerHost = host.toLowerCase(Locale.US);
        String path = request.getUrl().getPath();
        String lowerPath = path != null ? path.toLowerCase(Locale.US) : "";
        if (!shouldInterceptPortalAsset(lowerHost, lowerPath)) return null;

        String urlStr = request.getUrl().toString();
        byte[] cachedCss = cssCompatCache.get(urlStr);
        if (cachedCss != null) {
            Map<String, String> hitHeaders = new HashMap<>();
            hitHeaders.put("Access-Control-Allow-Origin", "*");
            hitHeaders.put("Cache-Control", "max-age=604800, immutable");
            return new WebResourceResponse("text/css", "UTF-8", 200, "OK", hitHeaders, new ByteArrayInputStream(cachedCss));
        }

        HttpURLConnection conn = null;
        try {
            URL url = new URL(request.getUrl().toString());
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);

            Map<String, String> reqHeaders = request.getRequestHeaders();
            String originHeader = null;
            boolean hasCookieHeader = false;
            if (reqHeaders != null) {
                for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                    String key = entry.getKey();
                    if (key == null || entry.getValue() == null) continue;
                    String lk = key.toLowerCase(Locale.US);
                    if (lk.equals("accept-encoding") || lk.equals("if-none-match") || lk.equals("if-modified-since")) {
                        continue;
                    }
                    if (lk.equals("origin")) originHeader = entry.getValue();
                    if (lk.equals("cookie")) hasCookieHeader = true;
                    conn.setRequestProperty(key, entry.getValue());
                }
            }
            if (!hasCookieHeader) {
                String cookies = CookieManager.getInstance().getCookie(urlStr);
                if (cookies != null && !cookies.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookies);
                }
            }
            conn.setRequestProperty("Accept-Encoding", "gzip, deflate, br");

            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                conn.disconnect();
                return null;
            }

            String contentType = conn.getContentType();
            String mimeType = "application/octet-stream";
            String charset = null;
            if (contentType != null && !contentType.isEmpty()) {
                String[] parts = contentType.split(";");
                mimeType = parts[0].trim();
                for (int i = 1; i < parts.length; i++) {
                    String p = parts[i].trim();
                    if (p.toLowerCase(Locale.US).startsWith("charset=")) {
                        charset = p.substring(8).trim().replace("\"", "");
                    }
                }
            }

            Map<String, String> respHeaders = new HashMap<>();
            for (Map.Entry<String, List<String>> h : conn.getHeaderFields().entrySet()) {
                String key = h.getKey();
                if (key == null || h.getValue() == null || h.getValue().isEmpty()) continue;
                String lk = key.toLowerCase(Locale.US);
                if (lk.equals("content-encoding") || lk.equals("content-length") || lk.equals("transfer-encoding")) {
                    continue;
                }
                respHeaders.put(key, h.getValue().get(0));
            }
            if (!respHeaders.containsKey("Access-Control-Allow-Origin") && !respHeaders.containsKey("access-control-allow-origin")) {
                if (originHeader != null && !originHeader.isEmpty()) {
                    respHeaders.put("Access-Control-Allow-Origin", originHeader);
                    respHeaders.put("Access-Control-Allow-Credentials", "true");
                } else {
                    respHeaders.put("Access-Control-Allow-Origin", "*");
                }
            }

            String encoding = conn.getContentEncoding();
            InputStream raw = conn.getInputStream();
            InputStream decoded;
            if (encoding != null && encoding.toLowerCase(Locale.US).contains("br")) {
                decoded = new BrotliInputStream(raw);
            } else if (encoding != null && encoding.toLowerCase(Locale.US).contains("gzip")) {
                decoded = new GZIPInputStream(raw);
            } else if (encoding != null && encoding.toLowerCase(Locale.US).contains("deflate")) {
                decoded = new InflaterInputStream(raw);
            } else {
                decoded = raw;
            }

            if ("text/css".equalsIgnoreCase(mimeType)) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = decoded.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                try { decoded.close(); } catch (Exception ignored) {}
                conn.disconnect();
                String cssCharset = (charset != null && !charset.isEmpty()) ? charset : "UTF-8";
                String rawCss = baos.toString(cssCharset);
                String compatCss = rewriteCssForWebView113(rawCss);
                byte[] outBytes = compatCss.getBytes(StandardCharsets.UTF_8);
                if (outBytes.length <= 2 * 1024 * 1024) {
                    cssCompatCache.put(urlStr, outBytes);
                }
                String reason = conn.getResponseMessage();
                if (reason == null || reason.isEmpty()) reason = "OK";
                return new WebResourceResponse(mimeType, "UTF-8", status, reason, respHeaders, new ByteArrayInputStream(outBytes));
            }

            final HttpURLConnection connRef = conn;
            InputStream managedStream = new FilterInputStream(decoded) {
                @Override
                public void close() throws IOException {
                    try {
                        super.close();
                    } finally {
                        connRef.disconnect();
                    }
                }
            };

            String reason = conn.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = "OK";
            return new WebResourceResponse(mimeType, charset, status, reason, respHeaders, managedStream);
        } catch (Exception e) {
            Log.w("NativeBrowser", "Asset intercept fallback for " + request.getUrl() + ": " + e.getMessage());
            if (conn != null) conn.disconnect();
            return null;
        }
    }

    /**
     * Android System WebView 113 predates CSS light-dark() (Chrome 123) and CSS relative colors
     * (Chrome 119). Rewriting light-dark(a, b) -> a resolves Light-mode UI surfaces, dialog cards,
     * and input borders instead of dropping them to transparent rgba(0, 0, 0, 0).
     */
    private static String rewriteCssForWebView113(String css) {
        if (css == null || css.isEmpty()) return css;
        String out = css;
        if (out.contains("light-dark(")) {
            out = unwrapLightDark(out, 0);
        }
        if (out.contains("rgb(from ")) {
            out = out.replaceAll(
                "rgb\\(\\s*from\\s+(var\\([^)]+\\)|#[0-9a-fA-F]{3,8})\\s+r\\s+g\\s+b\\s*/\\s*calc\\(alpha\\s*\\*\\s*0\\.?0*\\)\\s*\\)",
                "transparent"
            );
            out = out.replaceAll(
                "rgb\\(\\s*from\\s+(var\\([^)]+\\)|#[0-9a-fA-F]{3,8})\\s+r\\s+g\\s+b\\s*/\\s*[^)]+\\)",
                "$1"
            );
        }
        return out;
    }

    private static String unwrapLightDark(String s, int depthGuard) {
        if (depthGuard > 8) return s;
        StringBuilder sb = new StringBuilder(s.length());
        int i = 0;
        int len = s.length();
        final String needle = "light-dark(";
        while (i < len) {
            int idx = s.indexOf(needle, i);
            if (idx < 0) {
                sb.append(s, i, len);
                break;
            }
            sb.append(s, i, idx);
            int j = idx + needle.length();
            int parenDepth = 1;
            int commaIdx = -1;
            while (j < len && parenDepth > 0) {
                char c = s.charAt(j);
                if (c == '(') parenDepth++;
                else if (c == ')') parenDepth--;
                else if (c == ',' && parenDepth == 1 && commaIdx < 0) commaIdx = j;
                j++;
            }
            if (parenDepth == 0 && commaIdx > 0) {
                String lightArg = s.substring(idx + needle.length(), commaIdx).trim();
                sb.append(lightArg.contains(needle) ? unwrapLightDark(lightArg, depthGuard + 1) : lightArg);
                i = j;
            } else {
                sb.append(needle);
                i = idx + needle.length();
            }
        }
        return sb.toString();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private TabState ensureTab(String tabId) {
        TabState existing = tabs.get(tabId);
        if (existing != null && existing.webView != null) return existing;

        TabState state = existing != null ? existing : new TabState();
        ControlledBrowserWebView wv = new ControlledBrowserWebView(getContext());
        wv.freezeTouch = automationFreezeTouch;
        wv.suppressKeyboard = automationSuppressKeyboard;
        configureWebViewSettings(wv, false, state.desktopMode);
        attachRealBrowserHandlers(wv, tabId);
        wv.addJavascriptInterface(new AsyncJsBridge(), "__zaNativeBridge");

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return interceptCompressedAsset(request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigationRequest(view, request, state.desktopMode);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                state.loading = true;
                if (url != null) state.url = url;
                view.evaluateJavascript(
                    state.desktopMode ? (EXTERNAL_PAGE_POLYFILLS + PC_VIEWPORT_LOCK_JS) : EXTERNAL_PAGE_POLYFILLS,
                    null
                );
                emitState(tabId, state, null);
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                view.evaluateJavascript(
                    state.desktopMode ? (EXTERNAL_PAGE_POLYFILLS + PC_VIEWPORT_LOCK_JS) : EXTERNAL_PAGE_POLYFILLS,
                    null
                );
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                state.loading = false;
                if (url != null) state.url = url;
                if (view.getTitle() != null) state.title = view.getTitle();
                if (state.desktopMode && !isOAuthFlowUrl(url)) {
                    ensureChromeIdentityResolved();
                    if (!cachedDesktopChromeUa.equals(view.getSettings().getUserAgentString())) {
                        applyBrowserIdentity(view, true);
                    }
                }
                if (state.desktopMode) {
                    view.evaluateJavascript(PC_VIEWPORT_LOCK_JS, null);
                }
                CookieManager.getInstance().flush();
                emitState(tabId, state, null);
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (url != null) state.url = url;
                if (state.desktopMode) {
                    view.evaluateJavascript(PC_VIEWPORT_LOCK_JS, null);
                }
                emitState(tabId, state, null);
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                showHttpAuthDialog(handler, host, realm);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    state.loading = false;
                    String desc = error != null && error.getDescription() != null
                        ? error.getDescription().toString()
                        : "Failed to load page";
                    emitState(tabId, state, desc);
                }
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                if (consoleMessage != null && consoleMessage.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.e("NativeBrowserJS", consoleMessage.message() + " (" + consoleMessage.sourceId() + ":" + consoleMessage.lineNumber() + ")");
                }
                return false;
            }

            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                state.progress = newProgress;
                emitState(tabId, state, null);
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (title != null) state.title = title;
                emitState(tabId, state, null);
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                handleGeolocationPermissionPrompt(origin, callback);
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (view == null || getActivity() == null) return;
                exitFullscreenView();
                fullscreenView = view;
                fullscreenCallback = callback;
                ViewGroup root = (ViewGroup) getActivity().findViewById(android.R.id.content);
                if (root != null) {
                    view.setBackgroundColor(Color.BLACK);
                    root.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    ));
                }
            }

            @Override
            public void onHideCustomView() {
                exitFullscreenView();
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                showJsAlert(message, result);
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                showJsConfirm(message, result);
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                showJsPrompt(message, defaultValue, result);
                return true;
            }

            @Override
            public boolean onJsBeforeUnload(WebView view, String url, String message, JsResult result) {
                if (isAutomationDialogAutoAcceptActive()) {
                    result.confirm();
                    return true;
                }
                return super.onJsBeforeUnload(view, url, message, result);
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (request != null) {
                    getActivity().runOnUiThread(() -> request.grant(request.getResources()));
                }
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                return launchFileChooser(filePathCallback, fileChooserParams);
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult hit = view.getHitTestResult();
                String extra = hit != null ? hit.getExtra() : null;
                int type = hit != null ? hit.getType() : WebView.HitTestResult.UNKNOWN_TYPE;
                // Open ordinary non-OAuth anchor links as a clean new Browser tab; keep OAuth popups (window.opener) in Dialog!
                if ((type == WebView.HitTestResult.SRC_ANCHOR_TYPE || type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE)
                    && extra != null
                    && (extra.startsWith("http://") || extra.startsWith("https://"))
                    && !isOAuthUrl(extra)) {
                    emitNewWindow(tabId, extra);
                    return false;
                }
                openPopupDialog(tabId, resultMsg);
                return true;
            }
        });

        wv.setVisibility(View.GONE);
        ViewGroup parent = (ViewGroup) getBridge().getWebView().getParent();
        if (parent != null) {
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            );
            parent.addView(wv, lp);
        }
        state.webView = wv;
        tabs.put(tabId, state);
        return state;
    }

    private void emitState(String tabId, TabState state, String error) {
        JSObject data = new JSObject();
        data.put("tabId", tabId);
        data.put("url", state.url);
        data.put("title", state.title);
        data.put("loading", state.loading);
        data.put("progress", state.progress);
        data.put("canGoBack", state.webView != null && state.webView.canGoBack());
        data.put("canGoForward", state.webView != null && state.webView.canGoForward());
        if (error != null) data.put("error", error);
        notifyListeners("state", data);
    }

    private void emitNewWindow(String tabId, String url) {
        JSObject data = new JSObject();
        data.put("tabId", tabId);
        data.put("url", url);
        notifyListeners("newWindow", data);
    }

    @PluginMethod
    public void setBounds(PluginCall call) {
        String tabId = tabIdFrom(call);
        float x = call.getFloat("x", 0f);
        float y = call.getFloat("y", 0f);
        float w = call.getFloat("width", 0f);
        float h = call.getFloat("height", 0f);
        boolean visible = call.getBoolean("visible", false);

        getActivity().runOnUiThread(() -> {
            TabState state = ensureTab(tabId);
            WebView wv = state.webView;
            if (!visible || w <= 4 || h <= 4) {
                wv.setVisibility(View.GONE);
                call.resolve();
                return;
            }
            float density = getContext().getResources().getDisplayMetrics().density;
            int px = Math.max(0, Math.round(x * density));
            int py = Math.max(0, Math.round(y * density));
            int pw = Math.max(1, Math.round(w * density));
            int ph = Math.max(1, Math.round(h * density));

            boolean wasVisible = wv.getVisibility() == View.VISIBLE;
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) wv.getLayoutParams();
            if (lp != null && (lp.leftMargin != px || lp.topMargin != py || lp.width != pw || lp.height != ph)) {
                lp.leftMargin = px;
                lp.topMargin = py;
                lp.width = pw;
                lp.height = ph;
                wv.setLayoutParams(lp);
            }
            for (Map.Entry<String, TabState> entry : tabs.entrySet()) {
                if (!entry.getKey().equals(tabId) && entry.getValue().webView != null) {
                    entry.getValue().webView.setVisibility(View.GONE);
                }
            }
            if (!wasVisible) {
                wv.setVisibility(View.VISIBLE);
                wv.bringToFront();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void loadUrl(PluginCall call) {
        String tabId = tabIdFrom(call);
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.resolve();
            return;
        }
        getActivity().runOnUiThread(() -> {
            TabState state = ensureTab(tabId);
            state.url = url;
            applyBrowserIdentity(state.webView, state.desktopMode && !isThirdPartyAuthProviderUrl(url));
            state.webView.loadUrl(url);
            call.resolve();
        });
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            if (state != null && state.webView != null && state.webView.canGoBack()) {
                state.webView.goBack();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void goForward(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            if (state != null && state.webView != null && state.webView.canGoForward()) {
                state.webView.goForward();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void reload(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            if (state != null && state.webView != null) {
                state.webView.reload();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            if (state != null && state.webView != null) {
                state.webView.stopLoading();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void destroyTab(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState removed = tabs.remove(tabId);
            if (removed != null && removed.webView != null) {
                ViewGroup parent = (ViewGroup) removed.webView.getParent();
                if (parent != null) parent.removeView(removed.webView);
                removed.webView.destroy();
                removed.webView = null;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getState(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            JSObject ret = new JSObject();
            ret.put("url", state != null ? state.url : "");
            ret.put("title", state != null ? state.title : "");
            ret.put("loading", state != null && state.loading);
            ret.put("progress", state != null ? state.progress : 0);
            ret.put("canGoBack", state != null && state.webView != null && state.webView.canGoBack());
            ret.put("canGoForward", state != null && state.webView != null && state.webView.canGoForward());
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void executeJavaScript(PluginCall call) {
        String tabId = tabIdFrom(call);
        String code = call.getString("code", "");
        if (code == null || code.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("resultJson", "null");
            call.resolve(ret);
            return;
        }
        String trimmed = code.trim();
        while (trimmed.endsWith(";")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1).trim();
        }
        boolean isExpr = trimmed.startsWith("(") || trimmed.startsWith("[") || trimmed.startsWith("{");
        String evalExpr = isExpr
            ? "(" + trimmed + ")"
            : "(function(){\n" + code + "\n})()";

        String callId = "js_" + jsCallSeq.getAndIncrement();
        pendingJsCalls.put(callId, call);
        String quotedId = org.json.JSONObject.quote(callId);

        // Execute directly without eval() so page Content-Security-Policy (no unsafe-eval) never blocks AutoApply!
        String runner = "(function(){ var __id = " + quotedId + "; "
            + "try { "
            + "var __res = " + evalExpr + "; "
            + "Promise.resolve(__res).then(function(val){ "
            + "  try { window.__zaNativeBridge.onResult(__id, JSON.stringify(val === undefined ? null : val)); } "
            + "  catch(e) { window.__zaNativeBridge.onResult(__id, 'null'); } "
            + "}).catch(function(err){ "
            + "  window.__zaNativeBridge.onError(__id, String(err && err.message ? err.message : err)); "
            + "}); "
            + "} catch(e) { window.__zaNativeBridge.onError(__id, String(e && e.message ? e.message : e)); } "
            + "})();";

        getActivity().runOnUiThread(() -> {
            TabState state = ensureTab(tabId);
            state.webView.evaluateJavascript(runner, null);
        });
    }

    @PluginMethod
    public void setAutomationLock(PluginCall call) {
        boolean freeze = Boolean.TRUE.equals(call.getBoolean("freezeTouch", false));
        boolean suppressKb = Boolean.TRUE.equals(call.getBoolean("suppressKeyboard", false));
        automationFreezeTouch = freeze;
        automationSuppressKeyboard = suppressKb;
        getActivity().runOnUiThread(() -> {
            for (TabState state : tabs.values()) {
                if (state != null && state.webView instanceof ControlledBrowserWebView) {
                    ControlledBrowserWebView cbwv = (ControlledBrowserWebView) state.webView;
                    cbwv.freezeTouch = freeze;
                    cbwv.suppressKeyboard = suppressKb;
                }
            }
            if (suppressKb && getActivity() != null) {
                try {
                    InputMethodManager imm = (InputMethodManager) getActivity().getSystemService(Context.INPUT_METHOD_SERVICE);
                    View decor = getActivity().getWindow() != null ? getActivity().getWindow().getDecorView() : null;
                    if (imm != null && decor != null) {
                        imm.hideSoftInputFromWindow(decor.getWindowToken(), 0);
                    }
                } catch (Exception ignored) {}
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setDesktopMode(PluginCall call) {
        String tabId = tabIdFrom(call);
        boolean desktop = call.getBoolean("desktop", true);
        getActivity().runOnUiThread(() -> {
            TabState state = ensureTab(tabId);
            state.desktopMode = desktop;
            configureWebViewSettings(state.webView, false, desktop);
            state.webView.reload();
            call.resolve();
        });
    }

    @PluginMethod
    public void clearCookies(PluginCall call) {
        String tabId = tabIdFrom(call);
        boolean shouldReload = call.getBoolean("reload", true);
        getActivity().runOnUiThread(() -> {
            try { WebStorage.getInstance().deleteAllData(); } catch (Exception ignored) {}
            TabState activeTabState = tabs.get(tabId);
            if (activeTabState != null && activeTabState.webView != null) {
                activeTabState.webView.clearCache(true);
                activeTabState.webView.clearFormData();
                activeTabState.webView.clearHistory();
            }
            CookieManager cm = CookieManager.getInstance();
            cm.removeAllCookies(ignored -> {
                cm.flush();
                if (shouldReload) {
                    TabState state = tabs.get(tabId);
                    if (state != null && state.webView != null) {
                        state.webView.reload();
                    }
                }
                call.resolve();
            });
        });
    }

    @PluginMethod
    public void shareUrl(PluginCall call) {
        String tabId = tabIdFrom(call);
        String explicitUrl = call.getString("url", "");
        String explicitTitle = call.getString("title", "");
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            String target = (explicitUrl != null && !explicitUrl.isEmpty())
                ? explicitUrl
                : (state != null ? state.url : "");
            String title = (explicitTitle != null && !explicitTitle.isEmpty())
                ? explicitTitle
                : (state != null ? state.title : "");
            launchShareSheet(target, title);
            call.resolve();
        });
    }

    @PluginMethod
    public void printPage(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            if (state == null || state.webView == null || getActivity() == null) {
                call.reject("No active page to print");
                return;
            }
            try {
                PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                if (pm == null) {
                    call.reject("Print service unavailable");
                    return;
                }
                String docName = (state.title != null && !state.title.isEmpty())
                    ? state.title
                    : "Cosmic Apply Page";
                PrintDocumentAdapter adapter = state.webView.createPrintDocumentAdapter(docName);
                pm.print(docName, adapter, new PrintAttributes.Builder().build());
                call.resolve();
            } catch (Exception e) {
                call.reject("Print failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String tabId = tabIdFrom(call);
        String explicitUrl = call.getString("url", "");
        getActivity().runOnUiThread(() -> {
            String target = explicitUrl;
            if (target == null || target.isEmpty()) {
                TabState state = tabs.get(tabId);
                target = state != null ? state.url : "";
            }
            if (target != null && (target.startsWith("http://") || target.startsWith("https://"))) {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(target));
                    getActivity().startActivity(i);
                } catch (Exception ignored) {}
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void findInPage(PluginCall call) {
        String tabId = tabIdFrom(call);
        String query = call.getString("query", "");
        boolean forward = call.getBoolean("forward", true);
        boolean isStep = call.getBoolean("step", false);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            if (state != null && state.webView != null) {
                if (query == null || query.isEmpty()) {
                    state.webView.clearMatches();
                } else if (isStep) {
                    state.webView.findNext(forward);
                } else {
                    state.webView.findAllAsync(query);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stopFindInPage(PluginCall call) {
        String tabId = tabIdFrom(call);
        getActivity().runOnUiThread(() -> {
            TabState state = tabs.get(tabId);
            if (state != null && state.webView != null) {
                state.webView.clearMatches();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void saveResumeFile(PluginCall call) {
        String fileName = call.getString("fileName", "resume.pdf");
        String base64Data = call.getString("base64Data", "");
        if (base64Data == null || base64Data.isEmpty()) {
            call.resolve();
            return;
        }
        int commaIdx = base64Data.indexOf(',');
        if (commaIdx >= 0) base64Data = base64Data.substring(commaIdx + 1);
        final String cleanB64 = base64Data;
        final String safeName = (fileName != null ? fileName : "resume.pdf").replaceAll("[^a-zA-Z0-9._-]", "_");
        try {
            byte[] decoded = Base64.decode(cleanB64, Base64.DEFAULT);
            File dir = new File(getContext().getCacheDir(), "resumes");
            if (!dir.exists()) dir.mkdirs();
            File[] oldFiles = dir.listFiles();
            if (oldFiles != null) {
                for (File old : oldFiles) {
                    //noinspection ResultOfMethodCallIgnored
                    old.delete();
                }
            }
            File outFile = new File(dir, safeName.isEmpty() ? "resume.pdf" : safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(decoded);
                fos.flush();
            }
            getContext().getSharedPreferences(RESUME_PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_RESUME_NAME, outFile.getName())
                .apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to cache resume file: " + e.getMessage());
        }
    }

    @PluginMethod
    public void clearResumeFile(PluginCall call) {
        getContext().getSharedPreferences(RESUME_PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_RESUME_NAME)
            .apply();
        File dir = new File(getContext().getCacheDir(), "resumes");
        File[] oldFiles = dir.listFiles();
        if (oldFiles != null) {
            for (File old : oldFiles) {
                //noinspection ResultOfMethodCallIgnored
                old.delete();
            }
        }
        call.resolve();
    }

    private static boolean hasAnyCookie(CookieManager cm, String url, String... names) {
        try {
            String raw = cm.getCookie(url);
            if (raw == null || raw.isEmpty()) return false;
            for (String name : names) {
                if (raw.contains(name + "=")) return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    @PluginMethod
    public void getSessionStatus(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            CookieManager cm = CookieManager.getInstance();
            JSObject ret = new JSObject();
            ret.put("linkedin", hasAnyCookie(cm, "https://www.linkedin.com", "li_at"));
            ret.put("indeed", hasAnyCookie(cm, "https://secure.indeed.com", "PPID", "SOCK", "SHOE")
                || hasAnyCookie(cm, "https://www.indeed.com", "PPID", "SOCK", "SHOE"));
            ret.put("naukri", hasAnyCookie(cm, "https://www.naukri.com", "nauk_at", "MYNAUKRI", "NKPARAM"));
            ret.put("glassdoor", hasAnyCookie(cm, "https://www.glassdoor.com", "gdId", "GDSESSION"));
            ret.put("unstop", hasAnyCookie(cm, "https://unstop.com", "unstop_session", "d2c_token", "token"));
            ret.put("google", hasAnyCookie(cm, "https://accounts.google.com", "SID", "HSID", "SSID", "SAPISID", "APISID", "__Secure-1PSID", "__Secure-3PSID")
                || hasAnyCookie(cm, "https://www.google.com", "SID", "SAPISID", "__Secure-1PSID"));
            call.resolve(ret);
        });
    }
}
