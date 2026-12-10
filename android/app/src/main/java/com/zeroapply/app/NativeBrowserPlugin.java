package com.zeroapply.app;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

@CapacitorPlugin(name = "NativeBrowser")
public class NativeBrowserPlugin extends Plugin {
    private WebView browserView;
    private volatile String currentUrl = "https://www.linkedin.com/jobs";
    private volatile String currentTitle = "";
    private volatile boolean isLoading = false;
    private final Map<String, PluginCall> pendingJsCalls = new ConcurrentHashMap<>();
    private final AtomicInteger jsCallSeq = new AtomicInteger(1);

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
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView ensureWebView() {
        if (browserView != null) return browserView;

        WebView wv = new WebView(getContext());
        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(false);
        wv.addJavascriptInterface(new AsyncJsBridge(), "__zaNativeBridge");

        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv", ""));
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(wv, true);

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    return false;
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                isLoading = true;
                if (url != null) currentUrl = url;
                emitState(view, true, null);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                isLoading = false;
                if (url != null) currentUrl = url;
                if (view.getTitle() != null) currentTitle = view.getTitle();
                CookieManager.getInstance().flush();
                emitState(view, false, null);
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (url != null) currentUrl = url;
                emitState(view, isLoading, null);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    isLoading = false;
                    String desc = error != null && error.getDescription() != null
                        ? error.getDescription().toString()
                        : "Failed to load page";
                    emitState(view, false, desc);
                }
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (title != null) currentTitle = title;
                emitState(view, isLoading, null);
            }
        });

        wv.setVisibility(View.GONE);
        ViewParentAttach: {
            ViewGroup parent = (ViewGroup) getBridge().getWebView().getParent();
            if (parent != null) {
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
                parent.addView(wv, lp);
            }
        }
        browserView = wv;
        return wv;
    }

    private void emitState(WebView view, boolean loading, String error) {
        JSObject data = new JSObject();
        data.put("url", currentUrl);
        data.put("title", currentTitle);
        data.put("loading", loading);
        data.put("canGoBack", view != null && view.canGoBack());
        data.put("canGoForward", view != null && view.canGoForward());
        if (error != null) data.put("error", error);
        notifyListeners("state", data);
    }

    @PluginMethod
    public void setBounds(PluginCall call) {
        float x = call.getFloat("x", 0f);
        float y = call.getFloat("y", 0f);
        float w = call.getFloat("width", 0f);
        float h = call.getFloat("height", 0f);
        boolean visible = call.getBoolean("visible", false);

        getActivity().runOnUiThread(() -> {
            WebView wv = ensureWebView();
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

            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) wv.getLayoutParams();
            if (lp != null) {
                lp.leftMargin = px;
                lp.topMargin = py;
                lp.width = pw;
                lp.height = ph;
                wv.setLayoutParams(lp);
            }
            wv.setVisibility(View.VISIBLE);
            wv.bringToFront();
            call.resolve();
        });
    }

    @PluginMethod
    public void loadUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.resolve();
            return;
        }
        getActivity().runOnUiThread(() -> {
            WebView wv = ensureWebView();
            currentUrl = url;
            wv.loadUrl(url);
            call.resolve();
        });
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (browserView != null && browserView.canGoBack()) {
                browserView.goBack();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void goForward(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (browserView != null && browserView.canGoForward()) {
                browserView.goForward();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void reload(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (browserView != null) {
                browserView.reload();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (browserView != null) {
                browserView.stopLoading();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getState(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject ret = new JSObject();
            ret.put("url", currentUrl);
            ret.put("title", currentTitle);
            ret.put("loading", isLoading);
            ret.put("canGoBack", browserView != null && browserView.canGoBack());
            ret.put("canGoForward", browserView != null && browserView.canGoForward());
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void executeJavaScript(PluginCall call) {
        String code = call.getString("code", "");
        if (code == null || code.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("resultJson", "null");
            call.resolve(ret);
            return;
        }
        String callId = "js_" + jsCallSeq.getAndIncrement();
        pendingJsCalls.put(callId, call);
        String quotedCode = org.json.JSONObject.quote(code);
        String quotedId = org.json.JSONObject.quote(callId);
        String runner = "(function(){ var __id = " + quotedId + "; "
            + "try { "
            + "var __res = (0, eval)(" + quotedCode + "); "
            + "Promise.resolve(__res).then(function(val){ "
            + "  try { window.__zaNativeBridge.onResult(__id, JSON.stringify(val === undefined ? null : val)); } "
            + "  catch(e) { window.__zaNativeBridge.onResult(__id, 'null'); } "
            + "}).catch(function(err){ "
            + "  window.__zaNativeBridge.onError(__id, String(err && err.message ? err.message : err)); "
            + "}); "
            + "} catch(e) { window.__zaNativeBridge.onError(__id, String(e && e.message ? e.message : e)); } "
            + "})();";
        getActivity().runOnUiThread(() -> {
            WebView wv = ensureWebView();
            wv.evaluateJavascript(runner, null);
        });
    }
}
