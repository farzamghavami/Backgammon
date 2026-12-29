package ir.takhtenard.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.AssetManager;
import android.net.Uri;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Ephemeral loopback-only (127.0.0.1 & ::1) HTTP bridge for Firebase Google Sign-In on Android APKs
 * without requiring google-services.json, SHA-1 registration, or an external Published server URL.
 *
 * Firebase Auth authorizes `localhost` on every project by default. Opening
 * `http://localhost:<ephemeralPort>/?native_auth=1` in the full Android system browser (Chrome)
 * ensures `signInWithPopup` works reliably with `window.opener` intact, then delivers AES-256-GCM
 * encrypted credentials directly back to the APK.
 */
@CapacitorPlugin(name = "LocalAuthBridge")
public class LocalAuthBridgePlugin extends Plugin {

    private static final String TAG = "LocalAuthBridge";
    private static final int MAX_POST_BODY_BYTES = 16 * 1024;
    private static final long IDLE_SHUTDOWN_MINUTES = 10;

    private final Object lock = new Object();
    private ServerSocket ipv4Socket;
    private ServerSocket ipv6Socket;
    private int boundPort = -1;
    private ExecutorService requestExecutor;
    private ScheduledExecutorService idleScheduler;
    private ScheduledFuture<?> idleShutdownTask;

    @PluginMethod
    public void hasNativeGoogleConfig(PluginCall call) {
        boolean configured = false;
        try {
            int resId = getContext()
                .getResources()
                .getIdentifier("has_google_services_json", "bool", getContext().getPackageName());
            if (resId != 0) {
                configured = getContext().getResources().getBoolean(resId);
            }
        } catch (Exception ignored) {
            configured = false;
        }
        JSObject ret = new JSObject();
        ret.put("configured", configured);
        call.resolve(ret);
    }

    @PluginMethod
    public void startServer(PluginCall call) {
        synchronized (lock) {
            try {
                if (ipv4Socket == null || ipv4Socket.isClosed()) {
                    InetAddress loopbackV4 = InetAddress.getByName("127.0.0.1");
                    ipv4Socket = new ServerSocket(0, 32, loopbackV4);
                    boundPort = ipv4Socket.getLocalPort();
                    requestExecutor = Executors.newCachedThreadPool();

                    final ServerSocket activeV4 = ipv4Socket;
                    Thread v4Thread = new Thread(
                        () -> acceptLoop(activeV4),
                        "LocalAuthBridge-Accept-IPv4"
                    );
                    v4Thread.setDaemon(true);
                    v4Thread.start();

                    // Also bind IPv6 loopback (::1) on the same port because modern Android Chrome
                    // often resolves `localhost` to `::1` before falling back to `127.0.0.1`.
                    try {
                        InetAddress loopbackV6 = InetAddress.getByName("::1");
                        ipv6Socket = new ServerSocket(boundPort, 32, loopbackV6);
                        final ServerSocket activeV6 = ipv6Socket;
                        Thread v6Thread = new Thread(
                            () -> acceptLoop(activeV6),
                            "LocalAuthBridge-Accept-IPv6"
                        );
                        v6Thread.setDaemon(true);
                        v6Thread.start();
                    } catch (Exception v6Ex) {
                        Log.d(TAG, "IPv6 loopback bind skipped: " + v6Ex.getMessage());
                        ipv6Socket = null;
                    }
                }

                scheduleIdleShutdownLocked();

                JSObject ret = new JSObject();
                ret.put("port", boundPort);
                ret.put("url", "http://localhost:" + boundPort);
                call.resolve(ret);
            } catch (Exception ex) {
                Log.e(TAG, "Failed to start local auth bridge server", ex);
                call.reject("Failed to start local auth bridge server: " + ex.getMessage());
            }
        }
    }

    @PluginMethod
    public void openSystemBrowser(PluginCall call) {
        String urlString = call.getString("url");
        if (urlString == null || urlString.trim().isEmpty()) {
            call.reject("URL is required");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        Uri uri = Uri.parse(urlString);
        activity.runOnUiThread(() -> {
            try {
                // Prefer full Chrome so `signInWithPopup` keeps `window.opener` intact
                // (Chrome Custom Tabs frequently breaks multi-window OAuth popups on Android).
                Intent chromeIntent = new Intent(Intent.ACTION_VIEW, uri);
                chromeIntent.setPackage("com.android.chrome");
                chromeIntent.addCategory(Intent.CATEGORY_BROWSABLE);
                chromeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(chromeIntent);
                call.resolve();
            } catch (ActivityNotFoundException noChrome) {
                try {
                    Intent fallbackIntent = new Intent(Intent.ACTION_VIEW, uri);
                    fallbackIntent.addCategory(Intent.CATEGORY_BROWSABLE);
                    fallbackIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(fallbackIntent);
                    call.resolve();
                } catch (Exception ex) {
                    call.reject("No browser available: " + ex.getMessage());
                }
            } catch (Exception ex) {
                call.reject("Failed to open system browser: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        shutdownServer();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        shutdownServer();
        super.handleOnDestroy();
    }

    private void scheduleIdleShutdownLocked() {
        if (idleScheduler == null || idleScheduler.isShutdown()) {
            idleScheduler = Executors.newSingleThreadScheduledExecutor();
        }
        if (idleShutdownTask != null) {
            idleShutdownTask.cancel(false);
        }
        idleShutdownTask = idleScheduler.schedule(
            this::shutdownServer,
            IDLE_SHUTDOWN_MINUTES,
            TimeUnit.MINUTES
        );
    }

    private void shutdownServer() {
        synchronized (lock) {
            if (idleShutdownTask != null) {
                idleShutdownTask.cancel(false);
                idleShutdownTask = null;
            }
            if (ipv4Socket != null) {
                try {
                    ipv4Socket.close();
                } catch (IOException ignored) {
                }
                ipv4Socket = null;
            }
            if (ipv6Socket != null) {
                try {
                    ipv6Socket.close();
                } catch (IOException ignored) {
                }
                ipv6Socket = null;
            }
            boundPort = -1;
            if (requestExecutor != null) {
                requestExecutor.shutdownNow();
                requestExecutor = null;
            }
            if (idleScheduler != null) {
                idleScheduler.shutdownNow();
                idleScheduler = null;
            }
        }
    }

    private void acceptLoop(ServerSocket socket) {
        while (!socket.isClosed()) {
            try {
                final Socket client = socket.accept();
                ExecutorService exec;
                synchronized (lock) {
                    exec = requestExecutor;
                }
                if (exec != null && !exec.isShutdown()) {
                    exec.execute(() -> handleClient(client));
                } else {
                    client.close();
                }
            } catch (IOException ex) {
                if (!socket.isClosed()) {
                    Log.w(TAG, "Accept error on local auth bridge", ex);
                }
                break;
            }
        }
    }

    private void handleClient(Socket client) {
        try {
            client.setSoTimeout(15_000);
            BufferedInputStream in = new BufferedInputStream(client.getInputStream());
            OutputStream out = client.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                sendText(out, 400, "Bad Request", "text/plain; charset=utf-8", "Bad Request");
                return;
            }

            String method = parts[0].toUpperCase(Locale.US);
            String rawTarget = parts[1];

            int contentLength = 0;
            String headerLine;
            while ((headerLine = readLine(in)) != null && !headerLine.isEmpty()) {
                int colon = headerLine.indexOf(':');
                if (colon > 0) {
                    String name = headerLine.substring(0, colon).trim().toLowerCase(Locale.US);
                    String val = headerLine.substring(colon + 1).trim();
                    if ("content-length".equals(name)) {
                        try {
                            contentLength = Integer.parseInt(val);
                        } catch (NumberFormatException ignored) {
                            contentLength = 0;
                        }
                    }
                }
            }

            String pathOnly = rawTarget;
            int qIdx = pathOnly.indexOf('?');
            if (qIdx >= 0) {
                pathOnly = pathOnly.substring(0, qIdx);
            }

            if ("POST".equals(method) && "/__auth_complete".equals(pathOnly)) {
                handleAuthCompletePost(in, out, contentLength);
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendText(out, 405, "Method Not Allowed", "text/plain; charset=utf-8", "Method Not Allowed");
                return;
            }

            servePublicAsset(out, pathOnly, "HEAD".equals(method));
        } catch (Exception ex) {
            Log.d(TAG, "Local auth bridge client connection ended: " + ex.getMessage());
        } finally {
            try {
                client.shutdownOutput();
            } catch (Exception ignored) {
            }
            try {
                client.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void handleAuthCompletePost(BufferedInputStream in, OutputStream out, int contentLength)
        throws IOException {
        if (contentLength <= 0 || contentLength > MAX_POST_BODY_BYTES) {
            sendText(out, 400, "Bad Request", "application/json; charset=utf-8", "{\"ok\":false}");
            return;
        }

        byte[] bodyBytes = new byte[contentLength];
        int totalRead = 0;
        while (totalRead < contentLength) {
            int n = in.read(bodyBytes, totalRead, contentLength - totalRead);
            if (n < 0) break;
            totalRead += n;
        }

        String bodyStr = new String(bodyBytes, 0, totalRead, StandardCharsets.UTF_8);
        String code = null;
        try {
            JSONObject obj = new JSONObject(bodyStr);
            String candidate = obj.optString("code", "").trim();
            if (candidate.startsWith("v1.") && candidate.length() <= 8192) {
                code = candidate;
            }
        } catch (Exception ignored) {
            code = null;
        }

        if (code == null) {
            sendText(out, 400, "Bad Request", "application/json; charset=utf-8", "{\"ok\":false}");
            return;
        }

        sendText(out, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}");

        JSObject payload = new JSObject();
        payload.put("code", code);
        notifyListeners("authCodeReceived", payload, true);

        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                try {
                    Intent bringToFront = new Intent(activity, MainActivity.class);
                    bringToFront.addFlags(
                        Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    );
                    activity.startActivity(bringToFront);
                } catch (Exception ignored) {
                }
            });
        }
    }

    private void servePublicAsset(OutputStream out, String rawPath, boolean headOnly) throws IOException {
        String decoded;
        try {
            decoded = URLDecoder.decode(rawPath, "UTF-8");
        } catch (Exception ex) {
            sendText(out, 400, "Bad Request", "text/plain; charset=utf-8", "Bad Request");
            return;
        }

        if (decoded.contains("..") || decoded.contains("\\") || decoded.indexOf('\0') >= 0) {
            sendText(out, 403, "Forbidden", "text/plain; charset=utf-8", "Forbidden");
            return;
        }

        String relPath = decoded.startsWith("/") ? decoded.substring(1) : decoded;
        if (relPath.isEmpty()) {
            relPath = "index.html";
        }

        String mime = guessMimeType(relPath);
        if (mime == null) {
            sendText(out, 403, "Forbidden", "text/plain; charset=utf-8", "Forbidden");
            return;
        }

        byte[] content = readAssetBytes("public/" + relPath);
        if (content == null && !relPath.contains(".")) {
            content = readAssetBytes("public/index.html");
            mime = "text/html; charset=utf-8";
        }

        if (content == null) {
            sendText(out, 404, "Not Found", "text/plain; charset=utf-8", "Not Found");
            return;
        }

        StringBuilder headers = new StringBuilder();
        headers.append("HTTP/1.1 200 OK\r\n");
        headers.append("Content-Type: ").append(mime).append("\r\n");
        headers.append("Content-Length: ").append(content.length).append("\r\n");
        headers.append("Cache-Control: no-store\r\n");
        headers.append("Connection: close\r\n\r\n");

        out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));
        if (!headOnly) {
            out.write(content);
        }
        out.flush();
    }

    private byte[] readAssetBytes(String assetPath) {
        AssetManager assets = getContext().getAssets();
        try (InputStream is = assets.open(assetPath); ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            return baos.toByteArray();
        } catch (IOException ex) {
            return null;
        }
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (!lower.contains(".")) return "text/html; charset=utf-8";
        return null;
    }

    private static void sendText(OutputStream out, int code, String reason, String mime, String body)
        throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String header =
            "HTTP/1.1 " + code + " " + reason + "\r\n" +
            "Content-Type: " + mime + "\r\n" +
            "Content-Length: " + bytes.length + "\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    private static String readLine(BufferedInputStream in) throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        int prev = -1;
        int cur;
        while ((cur = in.read()) != -1) {
            if (cur == '\n') {
                byte[] arr = line.toByteArray();
                int len = arr.length;
                if (prev == '\r' && len > 0) {
                    len--;
                }
                return new String(arr, 0, len, StandardCharsets.US_ASCII);
            }
            line.write(cur);
            if (line.size() > 8192) {
                throw new IOException("Header line too long");
            }
            prev = cur;
        }
        if (line.size() == 0) {
            return null;
        }
        return new String(line.toByteArray(), StandardCharsets.US_ASCII);
    }
}
