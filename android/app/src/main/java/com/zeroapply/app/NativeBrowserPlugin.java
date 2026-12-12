package com.zeroapply.app;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.os.Message;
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
    private static class TabState {
        WebView webView;
        String url = "https://www.linkedin.com/jobs";
        String title = "";
        boolean loading = false;
    }

    private final Map<String, TabState> tabs = new ConcurrentHashMap<>();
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

    private static String tabIdFrom(PluginCall call) {
        String id = call.getString("tabId", "default");
        return (id == null || id.isEmpty()) ? "default" : id;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private TabState ensureTab(String tabId) {
        TabState existing = tabs.get(tabId);
        if (existing != null && existing.webView != null) return existing;

        TabState state = existing != null ? existing : new TabState();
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
        settings.setSupportMultipleWindows(true);

        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv", ""));
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(wv, true);

        wv.addJavascriptInterface(new AsyncJsBridge(), "__zaNativeBridge");

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
                return !(url.startsWith("http://") || url.startsWith("https://"));
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                state.loading = true;
                if (url != null) state.url = url;
                emitState(tabId, state, null);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                state.loading = false;
                if (url != null) state.url = url;
                if (view.getTitle() != null) state.title = view.getTitle();
                CookieManager.getInstance().flush();
                emitState(tabId, state, null);
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (url != null) state.url = url;
                emitState(tabId, state, null);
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
            public void onReceivedTitle(WebView view, String title) {
                if (title != null) state.title = title;
                emitState(tabId, state, null);
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult hit = view.getHitTestResult();
                String extra = hit != null ? hit.getExtra() : null;
                if (extra != null && (extra.startsWith("http://") || extra.startsWith("https://"))) {
                    emitNewWindow(tabId, extra);
                    return false;
                }
                // Resolve JS-triggered window.open URL via temporary headless WebView
                WebView temp = new WebView(getContext());
                temp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                        String u = req != null && req.getUrl() != null ? req.getUrl().toString() : "";
                        if (u.startsWith("http://") || u.startsWith("https://")) {
                            emitNewWindow(tabId, u);
                        }
                        v.destroy();
                        return true;
                    }
                });
                if (resultMsg != null && resultMsg.obj instanceof WebView.WebViewTransport) {
                    ((WebView.WebViewTransport) resultMsg.obj).setWebView(temp);
                    resultMsg.sendToTarget();
                    return true;
                }
                temp.destroy();
                return false;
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

            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) wv.getLayoutParams();
            if (lp != null) {
                lp.leftMargin = px;
                lp.topMargin = py;
                lp.width = pw;
                lp.height = ph;
                wv.setLayoutParams(lp);
            }
            // Hide other tabs cleanly when activating this one
            for (Map.Entry<String, TabState> entry : tabs.entrySet()) {
                if (!entry.getKey().equals(tabId) && entry.getValue().webView != null) {
                    entry.getValue().webView.setVisibility(View.GONE);
                }
            }
            wv.setVisibility(View.VISIBLE);
            wv.bringToFront();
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
            ret.put("canGoBack", state != null && state.webView != null && state.webView.canGoBack());
            ret.put("canGoForward", state != null && state.webView != null && state.webView.canGoForward());
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void executeJavaScript(PluginCall call) {
        String tabId = tabIdFrom(call);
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
            TabState state = ensureTab(tabId);
            state.webView.evaluateJavascript(runner, null);
        });
    }
}
