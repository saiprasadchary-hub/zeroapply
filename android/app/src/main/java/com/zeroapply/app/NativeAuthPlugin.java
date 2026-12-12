package com.zeroapply.app;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativeAuth")
public class NativeAuthPlugin extends Plugin {
    private static final String LOGIN_PAGE_URL = "https://zero-apply.web.app/?desktop-google-login=1";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile ServerSocket activeServer;
    private static volatile PluginCall pendingAuthCall;
    private static volatile String pendingState;

    private static String randomHex64() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        StringBuilder sb = new StringBuilder(64);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    public static void handleDeepLinkIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null || !"zeroapply".equals(data.getScheme()) || !"auth".equals(data.getHost())) {
            return;
        }
        String state = data.getQueryParameter("state");
        String idToken = data.getQueryParameter("idToken");
        PluginCall call = pendingAuthCall;
        String expectedState = pendingState;
        if (call != null && idToken != null && !idToken.isEmpty() && expectedState != null && expectedState.equals(state)) {
            pendingAuthCall = null;
            pendingState = null;
            JSObject ret = new JSObject();
            ret.put("idToken", idToken);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void cancelGoogleLogin(PluginCall call) {
        pendingAuthCall = null;
        pendingState = null;
        closeActiveServer();
        call.resolve();
    }

    private void closeActiveServer() {
        ServerSocket s = activeServer;
        activeServer = null;
        if (s != null) {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    @PluginMethod
    public void loginWithGoogle(PluginCall call) {
        closeActiveServer();
        String state = randomHex64();
        pendingAuthCall = call;
        pendingState = state;

        executor.execute(() -> {
            ServerSocket server = null;
            try {
                server = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"));
                server.setSoTimeout(180_000);
                activeServer = server;
                int port = server.getLocalPort();

                String callbackUrl = "http://localhost:" + port + "/complete";
                String authUrl = LOGIN_PAGE_URL
                    + "#state=" + Uri.encode(state)
                    + "&callback=" + Uri.encode(callbackUrl)
                    + "&mobile=1";

                getActivity().runOnUiThread(() -> {
                    Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(authUrl));
                    browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getActivity().startActivity(browserIntent);
                });

                while (activeServer == server && !server.isClosed() && pendingAuthCall == call) {
                    try (Socket client = server.accept()) {
                        client.setSoTimeout(10_000);
                        BufferedReader reader = new BufferedReader(
                            new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8)
                        );
                        String requestLine = reader.readLine();
                        if (requestLine == null) continue;

                        int contentLength = 0;
                        String line;
                        while ((line = reader.readLine()) != null && !line.isEmpty()) {
                            String lower = line.toLowerCase();
                            if (lower.startsWith("content-length:")) {
                                try {
                                    contentLength = Integer.parseInt(line.substring(15).trim());
                                } catch (NumberFormatException ignored) {}
                            }
                        }

                        if (requestLine.startsWith("OPTIONS ")) {
                            writeHttpResponse(client, 204, "");
                            continue;
                        }

                        if (requestLine.startsWith("POST /complete")) {
                            char[] bodyChars = new char[Math.min(contentLength, 65536)];
                            int readTotal = 0;
                            while (readTotal < bodyChars.length) {
                                int n = reader.read(bodyChars, readTotal, bodyChars.length - readTotal);
                                if (n <= 0) break;
                                readTotal += n;
                            }
                            String body = new String(bodyChars, 0, readTotal);
                            JSONObject json = new JSONObject(body);
                            String respState = json.optString("state", "");
                            String idToken = json.optString("idToken", "");

                            if (!state.equals(respState) || idToken.isEmpty()) {
                                writeHttpResponse(client, 400, "{\"ok\":false}");
                                continue;
                            }

                            writeHttpResponse(client, 200, "{\"ok\":true}");
                            closeActiveServer();

                            if (pendingAuthCall == call) {
                                pendingAuthCall = null;
                                pendingState = null;
                                getActivity().runOnUiThread(() -> {
                                    Intent bringBack = new Intent(getContext(), MainActivity.class);
                                    bringBack.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                                    getActivity().startActivity(bringBack);
                                });
                                JSObject ret = new JSObject();
                                ret.put("idToken", idToken);
                                call.resolve(ret);
                            }
                            return;
                        } else {
                            writeHttpResponse(client, 404, "{\"ok\":false}");
                        }
                    }
                }
            } catch (Exception e) {
                closeActiveServer();
                if (pendingAuthCall == call) {
                    pendingAuthCall = null;
                    pendingState = null;
                    call.reject("Google sign-in failed: " + e.getMessage(), e);
                }
            }
        });
    }

    private static void writeHttpResponse(Socket client, int status, String jsonBody) throws Exception {
        byte[] bytes = jsonBody.getBytes(StandardCharsets.UTF_8);
        String statusText = status == 200 ? "OK" : status == 204 ? "No Content" : "Bad Request";
        String headers =
            "HTTP/1.1 " + status + " " + statusText + "\r\n" +
            "Access-Control-Allow-Origin: https://zero-apply.web.app\r\n" +
            "Access-Control-Allow-Methods: POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type\r\n" +
            "Access-Control-Allow-Private-Network: true\r\n" +
            "Content-Type: application/json\r\n" +
            "Content-Length: " + bytes.length + "\r\n" +
            "Connection: close\r\n\r\n";
        OutputStream out = client.getOutputStream();
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        if (bytes.length > 0) out.write(bytes);
        out.flush();
    }
}
