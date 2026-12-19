package com.zeroapply.app;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int ZEROAPPLY_PERMISSIONS_REQ = 1001;
    private static final int STUDIO_CRYSTAL_BG = Color.parseColor("#F5FAFF");
    private AlertDialog exitConfirmDialog;

    private final Object appHostBridge = new Object() {
        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(() -> {
                if (exitConfirmDialog != null && exitConfirmDialog.isShowing()) {
                    try { exitConfirmDialog.dismiss(); } catch (Exception ignored) {}
                }
                finish();
            });
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalLlmPlugin.class);
        registerPlugin(NativeAuthPlugin.class);
        registerPlugin(NativeBrowserPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(BackgroundKeepAlivePlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView bridgeWebView = getBridge().getWebView();
            bridgeWebView.addJavascriptInterface(appHostBridge, "__zaAppHost");
            // Suppress Chromium floating Copy / Select-All action bar on non-editable app UI on long press
            bridgeWebView.setOnLongClickListener(v -> {
                WebView.HitTestResult hit = bridgeWebView.getHitTestResult();
                return hit == null || hit.getType() != WebView.HitTestResult.EDIT_TEXT_TYPE;
            });
            bridgeWebView.setHapticFeedbackEnabled(false);
        }
        DownloadNotificationHelper.ensureChannels(this);
        DownloadNotificationHelper.flushPendingAlerts(this);
        UpdateCheckJobService.schedule(this);
        AppUpdaterPlugin.cleanupInstalledUpdateArtifacts(this, false);
        try { CookieManager.getInstance().setAcceptCookie(true); } catch (Exception ignored) {}
        configureSystemBarsAndInsets();
        NativeAuthPlugin.handleDeepLinkIntent(this, getIntent());
        handleNotificationTapIntent(getIntent());
        handleScheduledAutoApplyIntent(getIntent());
        requestAllAppPermissions();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                PluginHandle browserHandle = getBridge() != null ? getBridge().getPlugin("NativeBrowser") : null;
                if (browserHandle != null && browserHandle.getInstance() instanceof NativeBrowserPlugin) {
                    if (((NativeBrowserPlugin) browserHandle.getInstance()).handleHardwareBack()) {
                        return;
                    }
                }
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().evaluateJavascript(
                        "(function(){ try { return typeof window.__zaHandleAndroidBack === 'function' ? window.__zaHandleAndroidBack() : 'exit_native'; } catch(e) { return 'exit_native'; } })()",
                        value -> runOnUiThread(() -> {
                            if ("\"handled\"".equals(value)) {
                                return;
                            }
                            if ("\"exit_now\"".equals(value)) {
                                finish();
                                return;
                            }
                            showNativeExitConfirmDialog();
                        })
                    );
                    return;
                }
                showNativeExitConfirmDialog();
            }
        });
    }

    private void showNativeExitConfirmDialog() {
        if (isFinishing() || isDestroyed()) return;
        if (exitConfirmDialog != null && exitConfirmDialog.isShowing()) {
            try { exitConfirmDialog.dismiss(); } catch (Exception ignored) {}
            finish();
            return;
        }
        exitConfirmDialog = new AlertDialog.Builder(this)
            .setTitle("Exit Cosmic Apply?")
            .setMessage("Are you sure you want to leave the app? Press Back again or tap Exit.")
            .setNegativeButton("Stay", (d, w) -> d.dismiss())
            .setPositiveButton("Exit", (d, w) -> {
                d.dismiss();
                finish();
            })
            .setOnKeyListener((dialog, keyCode, event) -> {
                if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                    dialog.dismiss();
                    finish();
                    return true;
                }
                return false;
            })
            .create();
        exitConfirmDialog.show();
    }

    private void configureSystemBarsAndInsets() {
        Window window = getWindow();
        if (window == null) return;

        // Disable OS & Capacitor DecorView auto-fitting so ONE listener on contentRoot
        // handles systemBars + IME identically across Android 7-16 (no API 35+ double padding).
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        View decorView = window.getDecorView();
        decorView.setBackgroundColor(STUDIO_CRYSTAL_BG);
        ViewCompat.setOnApplyWindowInsetsListener(decorView, null);
        decorView.setPadding(0, 0, 0, 0);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            window.setStatusBarColor(STUDIO_CRYSTAL_BG);
            window.setNavigationBarColor(STUDIO_CRYSTAL_BG);
        }

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            // Ensure time, battery, Wi-Fi, and nav buttons stay dark and legible against light Studio Crystal UI
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }

        View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            contentRoot.setBackgroundColor(STUDIO_CRYSTAL_BG);
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (view, windowInsets) -> {
                if (decorView.getPaddingLeft() != 0 || decorView.getPaddingTop() != 0
                        || decorView.getPaddingRight() != 0 || decorView.getPaddingBottom() != 0) {
                    decorView.setPadding(0, 0, 0, 0);
                }
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                boolean imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());
                int bottomInset = imeVisible ? Math.max(bars.bottom, ime.bottom) : bars.bottom;
                view.setPadding(
                    bars.left,
                    bars.top,
                    bars.right,
                    bottomInset
                );

                // Clear systemBars, cutout, and IME insets before passing downstream so
                // Chromium WebView >= 139 never shrinks visualViewport again above the keyboard.
                return new WindowInsetsCompat.Builder(windowInsets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.NONE
                    )
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .setVisible(WindowInsetsCompat.Type.ime(), false)
                    .build();
            });
            ViewCompat.requestApplyInsets(decorView);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        NativeAuthPlugin.handleDeepLinkIntent(this, intent);
        handleNotificationTapIntent(intent);
        handleScheduledAutoApplyIntent(intent);
    }

    private void handleScheduledAutoApplyIntent(Intent intent) {
        if (intent == null || !intent.getBooleanExtra("zeroapply_scheduled_autostart", false)) return;
        intent.removeExtra("zeroapply_scheduled_autostart");
        String platform = intent.getStringExtra("zeroapply_scheduled_platform");
        String role = intent.getStringExtra("zeroapply_scheduled_role");
        String triggerId = intent.getStringExtra("zeroapply_scheduled_trigger_id");
        intent.removeExtra("zeroapply_scheduled_platform");
        intent.removeExtra("zeroapply_scheduled_role");
        intent.removeExtra("zeroapply_scheduled_trigger_id");

        String safePlatform = org.json.JSONObject.quote(platform != null ? platform : "linkedin");
        String safeRole = org.json.JSONObject.quote(role != null ? role : "");
        String safeId = org.json.JSONObject.quote(
            triggerId != null && !triggerId.isEmpty() ? triggerId : ("alarm_" + System.currentTimeMillis())
        );
        String jsPayload = "{platform:" + safePlatform + ",role:" + safeRole + ",triggerId:" + safeId + ",timestamp:" + System.currentTimeMillis() + "}";
        String script = "window.__zaPendingScheduledAutoApply=" + jsPayload + ";window.dispatchEvent(new CustomEvent('zeroapply_scheduled_auto_apply',{detail:" + jsPayload + "}));";

        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().postDelayed(() -> {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().evaluateJavascript(script, null);
                }
            }, 300);
            bridge.getWebView().postDelayed(() -> {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().evaluateJavascript(script, null);
                }
            }, 1400);
        }
    }

    private void handleNotificationTapIntent(Intent intent) {
        if (intent == null) return;
        String tapTab = intent.getStringExtra("zeroapply_open_tab");
        if (tapTab == null || tapTab.isEmpty()) return;
        intent.removeExtra("zeroapply_open_tab");
        final String quotedTab = org.json.JSONObject.quote(tapTab);
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().postDelayed(() -> {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('zeroapply_navigate_tab',{detail:{tab:" + quotedTab + "}}));",
                        null
                    );
                }
            }, 250);
        }
    }

    private void requestAllAppPermissions() {
        List<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_IMAGES);
            }
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_EXTERNAL_STORAGE);
            }
            if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                            != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                this,
                needed.toArray(new String[0]),
                ZEROAPPLY_PERMISSIONS_REQ
            );
            return;
        }
        maybePromptBatteryOptimization();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == ZEROAPPLY_PERMISSIONS_REQ || requestCode == 1002) {
            DownloadNotificationHelper.flushPendingAlerts(this);
            if (requestCode == ZEROAPPLY_PERMISSIONS_REQ) {
                maybePromptBatteryOptimization();
            }
        }
    }

    private void maybePromptBatteryOptimization() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            android.content.SharedPreferences prefs = getSharedPreferences("zeroapply_app_prefs", MODE_PRIVATE);
            boolean alreadyPrompted = prefs.getBoolean("prompted_battery_opt", false);
            if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName()) && !alreadyPrompted) {
                prefs.edit().putBoolean("prompted_battery_opt", true).apply();
                try {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                } catch (Exception ignored) {}
            }
        }
    }
}
