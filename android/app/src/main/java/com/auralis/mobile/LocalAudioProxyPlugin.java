package com.auralis.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "LocalAudioProxy")
public class LocalAudioProxyPlugin extends Plugin {

    private static class StreamEntry {
        final String url;
        final String userAgent;
        final String mimeType;
        final long contentLength;

        StreamEntry(String url, String userAgent, String mimeType, long contentLength) {
            this.url = url;
            this.userAgent = userAgent;
            this.mimeType = mimeType;
            this.contentLength = contentLength;
        }
    }

    private static class Profile {
        final String name;
        final String clientName;
        final String clientVersion;
        final String clientId;
        final String userAgent;
        final String extraJson;

        Profile(String name, String clientName, String clientVersion, String clientId, String userAgent, String extraJson) {
            this.name = name;
            this.clientName = clientName;
            this.clientVersion = clientVersion;
            this.clientId = clientId;
            this.userAgent = userAgent;
            this.extraJson = extraJson;
        }
    }

    private static final Profile[] PROFILES = new Profile[]{
        new Profile(
            "IOS",
            "IOS",
            "20.10.4",
            "5",
            "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
            "\"osName\":\"iPhone\",\"osVersion\":\"18.3.2.22D82\",\"deviceMake\":\"Apple\",\"deviceModel\":\"iPhone16,2\""
        ),
        new Profile(
            "ANDROID_VR",
            "ANDROID_VR",
            "1.65.10",
            "28",
            "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
            "\"osName\":\"Android\",\"osVersion\":\"12L\",\"deviceMake\":\"Oculus\",\"deviceModel\":\"Quest 3\",\"androidSdkVersion\":32"
        ),
        new Profile(
            "VISIONOS",
            "VISIONOS",
            "1.02",
            "101",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
            "\"osName\":\"visionOS\",\"osVersion\":\"26.5.23O471\",\"deviceMake\":\"Apple\",\"deviceModel\":\"RealityDevice17,1\""
        )
    };

    private static final int[] PREFERRED_ITAGS = new int[]{140, 139, 251, 250, 249};

    private final Map<String, StreamEntry> streams = new ConcurrentHashMap<>();
    private final ExecutorService resolvePool = Executors.newCachedThreadPool();
    private final ExecutorService proxyPool = Executors.newCachedThreadPool();
    private volatile ServerSocket serverSocket;
    private volatile int port = -1;

    @Override
    public void load() {
        startProxyServer();
    }

    private synchronized void startProxyServer() {
        if (serverSocket != null && !serverSocket.isClosed()) return;
        try {
            serverSocket = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
            port = serverSocket.getLocalPort();
            Thread acceptThread = new Thread(() -> {
                while (serverSocket != null && !serverSocket.isClosed()) {
                    try {
                        Socket client = serverSocket.accept();
                        proxyPool.execute(() -> handleProxyClient(client));
                    } catch (IOException ignored) {
                        break;
                    }
                }
            }, "AuralisAudioProxy");
            acceptThread.setDaemon(true);
            acceptThread.start();
        } catch (IOException e) {
            e.printStackTrace();
        }
    }

    private void handleProxyClient(Socket client) {
        try (Socket sock = client) {
            sock.setSoTimeout(20000);
            BufferedReader reader = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.US_ASCII));
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) return;

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String path = parts[1];

            String rangeHeader = null;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                if (line.regionMatches(true, 0, "Range:", 0, 6)) {
                    rangeHeader = line.substring(6).trim();
                }
            }

            OutputStream out = sock.getOutputStream();

            if ("OPTIONS".equalsIgnoreCase(method)) {
                String corsResp = "HTTP/1.1 204 No Content\r\n" +
                    "Access-Control-Allow-Origin: *\r\n" +
                    "Access-Control-Allow-Headers: Range\r\n" +
                    "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\r\n";
                out.write(corsResp.getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return;
            }

            String token = null;
            int idx = path.indexOf("t=");
            if (idx >= 0) {
                token = path.substring(idx + 2);
                int amp = token.indexOf('&');
                if (amp >= 0) token = token.substring(0, amp);
            }

            StreamEntry entry = token != null ? streams.get(token) : null;
            if (entry == null) {
                out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return;
            }

            HttpURLConnection conn = (HttpURLConnection) new URL(entry.url).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(25000);
            conn.setRequestMethod("HEAD".equalsIgnoreCase(method) ? "HEAD" : "GET");
            conn.setRequestProperty("User-Agent", entry.userAgent);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Encoding", "identity");
            if (rangeHeader != null && !rangeHeader.isEmpty()) {
                conn.setRequestProperty("Range", rangeHeader);
            }

            int status = conn.getResponseCode();
            String statusText = status == 206 ? "Partial Content" : (status == 200 ? "OK" : "Error");
            String contentType = conn.getContentType();
            if (contentType == null || contentType.isEmpty()) contentType = entry.mimeType;
            String contentRange = conn.getHeaderField("Content-Range");
            long contentLen = conn.getContentLengthLong();

            StringBuilder headers = new StringBuilder();
            headers.append("HTTP/1.1 ").append(status).append(" ").append(statusText).append("\r\n");
            headers.append("Access-Control-Allow-Origin: *\r\n");
            headers.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
            headers.append("Accept-Ranges: bytes\r\n");
            headers.append("Content-Type: ").append(contentType).append("\r\n");
            if (contentRange != null) {
                headers.append("Content-Range: ").append(contentRange).append("\r\n");
            }
            if (contentLen >= 0) {
                headers.append("Content-Length: ").append(contentLen).append("\r\n");
            }
            headers.append("Connection: close\r\n\r\n");
            out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();

            if (!"HEAD".equalsIgnoreCase(method) && status >= 200 && status < 300) {
                try (InputStream in = new BufferedInputStream(conn.getInputStream(), 65536)) {
                    byte[] buf = new byte[65536];
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        out.write(buf, 0, read);
                    }
                    out.flush();
                }
            }
            conn.disconnect();
        } catch (Exception ignored) {
            // Client aborted seek / closed socket
        }
    }

    private String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        return baos.toString("UTF-8");
    }

    private boolean probeStream(String url, String userAgent) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", userAgent);
            conn.setRequestProperty("Range", "bytes=0-1024");
            int code = conn.getResponseCode();
            return code == 200 || code == 206;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @PluginMethod
    public void resolveAudio(PluginCall call) {
        String videoId = call.getString("videoId");
        if (videoId == null || videoId.isEmpty()) {
            call.reject("Missing videoId");
            return;
        }
        startProxyServer();

        resolvePool.execute(() -> {
            StringBuilder errors = new StringBuilder();
            for (Profile p : PROFILES) {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(12000);
                    conn.setRequestMethod("POST");
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setRequestProperty("User-Agent", p.userAgent);
                    conn.setRequestProperty("X-YouTube-Client-Name", p.clientId);
                    conn.setRequestProperty("X-YouTube-Client-Version", p.clientVersion);
                    conn.setRequestProperty("Origin", "https://www.youtube.com");

                    String body = "{\"videoId\":\"" + videoId + "\",\"contentCheckOk\":true,\"racyCheckOk\":true," +
                        "\"context\":{\"client\":{\"clientName\":\"" + p.clientName + "\",\"clientVersion\":\"" + p.clientVersion +
                        "\",\"hl\":\"en\",\"gl\":\"TH\",\"userAgent\":\"" + p.userAgent + "\"," + p.extraJson + "}}}";
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body.getBytes(StandardCharsets.UTF_8));
                    }

                    int code = conn.getResponseCode();
                    if (code != 200) {
                        errors.append(p.name).append(":HTTP").append(code).append("; ");
                        continue;
                    }

                    String respText = readAll(conn.getInputStream());
                    JSONObject json = new JSONObject(respText);
                    JSONObject playability = json.optJSONObject("playabilityStatus");
                    String status = playability != null ? playability.optString("status", "") : "";
                    if (!"OK".equals(status)) {
                        errors.append(p.name).append(":").append(status).append("; ");
                        continue;
                    }

                    JSONObject streamingData = json.optJSONObject("streamingData");
                    JSONArray adaptive = streamingData != null ? streamingData.optJSONArray("adaptiveFormats") : null;
                    if (adaptive == null) {
                        errors.append(p.name).append(":no_formats; ");
                        continue;
                    }

                    JSONObject chosen = null;
                    for (int wantedItag : PREFERRED_ITAGS) {
                        for (int i = 0; i < adaptive.length(); i++) {
                            JSONObject f = adaptive.optJSONObject(i);
                            if (f == null) continue;
                            String mime = f.optString("mimeType", "");
                            String fUrl = f.optString("url", "");
                            if (mime.startsWith("audio/") && !fUrl.isEmpty() && f.optInt("itag", -1) == wantedItag) {
                                chosen = f;
                                break;
                            }
                        }
                        if (chosen != null) break;
                    }

                    if (chosen == null) {
                        int bestBitrate = -1;
                        for (int i = 0; i < adaptive.length(); i++) {
                            JSONObject f = adaptive.optJSONObject(i);
                            if (f == null) continue;
                            String mime = f.optString("mimeType", "");
                            String fUrl = f.optString("url", "");
                            int br = f.optInt("bitrate", 0);
                            if (mime.startsWith("audio/") && !fUrl.isEmpty() && br > bestBitrate) {
                                bestBitrate = br;
                                chosen = f;
                            }
                        }
                    }

                    if (chosen == null) {
                        errors.append(p.name).append(":no_direct_audio; ");
                        continue;
                    }

                    String streamUrl = chosen.optString("url", "");
                    if (!probeStream(streamUrl, p.userAgent)) {
                        errors.append(p.name).append(":probe_refused; ");
                        continue;
                    }

                    String fullMime = chosen.optString("mimeType", "audio/mp4");
                    String mimeType = fullMime.split(";")[0].trim();
                    long contentLength = chosen.optLong("contentLength", -1);
                    int bitrate = chosen.optInt("bitrate", 128000);
                    int itag = chosen.optInt("itag", 140);

                    if (streams.size() > 64) {
                        streams.clear();
                    }
                    String token = UUID.randomUUID().toString().replace("-", "");
                    streams.put(token, new StreamEntry(streamUrl, p.userAgent, mimeType, contentLength));

                    JSObject result = new JSObject();
                    result.put("url", "http://127.0.0.1:" + port + "/stream?t=" + token);
                    result.put("mimeType", mimeType);
                    result.put("codec", mimeType.contains("webm") ? "opus" : "aac");
                    result.put("bitrate", bitrate);
                    result.put("itag", itag);
                    result.put("contentLength", contentLength > 0 ? contentLength : null);
                    result.put("clientName", p.name);
                    call.resolve(result);
                    return;
                } catch (Exception e) {
                    errors.append(p.name).append(":").append(e.getMessage()).append("; ");
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
            call.reject("Native audio resolve failed: " + errors);
        });
    }

    @PluginMethod
    public void proxyUrl(PluginCall call) {
        String rawUrl = call.getString("url");
        String userAgent = call.getString("userAgent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36");
        String mimeType = call.getString("mimeType", "audio/mpeg");
        if (rawUrl == null || rawUrl.isEmpty()) {
            call.reject("Missing url");
            return;
        }
        startProxyServer();
        if (streams.size() > 64) {
            streams.clear();
        }
        String token = UUID.randomUUID().toString().replace("-", "");
        streams.put(token, new StreamEntry(rawUrl, userAgent, mimeType, -1));
        JSObject result = new JSObject();
        result.put("url", "http://127.0.0.1:" + port + "/stream?t=" + token);
        call.resolve(result);
    }
}
