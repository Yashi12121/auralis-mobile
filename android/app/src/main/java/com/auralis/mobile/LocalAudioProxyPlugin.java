package com.auralis.mobile;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import androidx.core.content.ContextCompat;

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
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

@CapacitorPlugin(name = "LocalAudioProxy")
public class LocalAudioProxyPlugin extends Plugin {

    private static final long CHUNK_SIZE = 1024L * 1024L; // 1 MB chunks to bypass googlevideo throttling

    private static class StreamEntry {
        final String url;
        final String userAgent;
        final String mimeType;
        final long contentLength;
        final File bufferFile;
        final AtomicLong bufferedBytes = new AtomicLong(0);
        final AtomicBoolean downloadDone = new AtomicBoolean(false);
        final AtomicBoolean downloadFailed = new AtomicBoolean(false);
        final AtomicBoolean cancelled = new AtomicBoolean(false);

        StreamEntry(String url, String userAgent, String mimeType, long contentLength, File bufferFile) {
            this.url = url;
            this.userAgent = userAgent;
            this.mimeType = mimeType;
            this.contentLength = contentLength;
            this.bufferFile = bufferFile;
        }
    }

    private static class ProbeResult {
        final boolean ok;
        final long totalLength;

        ProbeResult(boolean ok, long totalLength) {
            this.ok = ok;
            this.totalLength = totalLength;
        }
    }

    private static class Profile {
        final String name;
        final String clientName;
        final String clientVersion;
        final String clientId;
        final String userAgent;
        final String extraClientJson;
        final String extraRootJson;

        Profile(String name, String clientName, String clientVersion, String clientId, String userAgent, String extraClientJson, String extraRootJson) {
            this.name = name;
            this.clientName = clientName;
            this.clientVersion = clientVersion;
            this.clientId = clientId;
            this.userAgent = userAgent;
            this.extraClientJson = extraClientJson;
            this.extraRootJson = extraRootJson;
        }
    }

    private static final Profile[] PROFILES = new Profile[]{
        new Profile(
            "IOS",
            "IOS",
            "20.10.4",
            "5",
            "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
            "\"osName\":\"iPhone\",\"osVersion\":\"18.3.2.22D82\",\"deviceMake\":\"Apple\",\"deviceModel\":\"iPhone16,2\"",
            ""
        ),
        new Profile(
            "ANDROID_VR",
            "ANDROID_VR",
            "1.65.10",
            "28",
            "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
            "\"osName\":\"Android\",\"osVersion\":\"12L\",\"deviceMake\":\"Oculus\",\"deviceModel\":\"Quest 3\",\"androidSdkVersion\":32",
            ""
        ),
        new Profile(
            "VISIONOS",
            "VISIONOS",
            "1.02",
            "101",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
            "\"osName\":\"visionOS\",\"osVersion\":\"26.5.23O471\",\"deviceMake\":\"Apple\",\"deviceModel\":\"RealityDevice17,1\"",
            ""
        ),
        new Profile(
            "TV_EMBED",
            "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
            "2.0",
            "85",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "\"platform\":\"TV\"",
            ",\"thirdParty\":{\"embedUrl\":\"https://www.youtube.com/\"}"
        )
    };

    private static final int[] PREFERRED_ITAGS = new int[]{140, 139, 251, 250, 249, 18};

    private final Map<String, StreamEntry> streams = new ConcurrentHashMap<>();
    private final Deque<String> tokenOrder = new ArrayDeque<>();
    private final ExecutorService resolvePool = Executors.newCachedThreadPool();
    private final ExecutorService proxyPool = Executors.newCachedThreadPool();
    private final ExecutorService bufferPool = Executors.newFixedThreadPool(2);
    private volatile ServerSocket serverSocket;
    private volatile int port = -1;
    private volatile String cachedVisitorData = null;
    private volatile long visitorFetchedAt = 0;

    @Override
    public void load() {
        ContextCompat.registerReceiver(getContext(), controls,
            new IntentFilter(AudioForegroundService.CONTROL), ContextCompat.RECEIVER_NOT_EXPORTED);
        startProxyServer();
        cleanupOldCacheFiles();
    }

    private void cleanupOldCacheFiles() {
        try {
            Context ctx = getContext();
            if (ctx == null) return;
            File[] files = ctx.getCacheDir().listFiles();
            if (files == null) return;
            for (File f : files) {
                if (f.getName().startsWith("auralis_buf_")) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        } catch (Exception ignored) {
        }
    }

    private synchronized void registerStream(String token, StreamEntry entry) {
        streams.put(token, entry);
        tokenOrder.addLast(token);
        while (tokenOrder.size() > 4) {
            String oldest = tokenOrder.pollFirst();
            if (oldest != null) {
                StreamEntry removed = streams.remove(oldest);
                if (removed != null) {
                    removed.cancelled.set(true);
                    if (removed.bufferFile != null && removed.bufferFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        removed.bufferFile.delete();
                    }
                }
            }
        }
    }

    private void startBackgroundPrebuffer(StreamEntry entry) {
        if (entry.bufferFile == null || entry.contentLength <= 0 || entry.contentLength > 45L * 1024L * 1024L) {
            entry.downloadFailed.set(true);
            return;
        }
        bufferPool.execute(() -> {
            long pos = 0;
            byte[] buf = new byte[65536];
            try (FileOutputStream fos = new FileOutputStream(entry.bufferFile)) {
                while (pos < entry.contentLength && !entry.cancelled.get()) {
                    long chunkEnd = Math.min(entry.contentLength - 1, pos + CHUNK_SIZE - 1);
                    HttpURLConnection conn = null;
                    try {
                        conn = (HttpURLConnection) new URL(entry.url).openConnection();
                        conn.setInstanceFollowRedirects(true);
                        conn.setConnectTimeout(12000);
                        conn.setReadTimeout(20000);
                        conn.setRequestMethod("GET");
                        conn.setRequestProperty("User-Agent", entry.userAgent);
                        conn.setRequestProperty("Accept", "*/*");
                        conn.setRequestProperty("Accept-Encoding", "identity");
                        conn.setRequestProperty("Range", "bytes=" + pos + "-" + chunkEnd);
                        int code = conn.getResponseCode();
                        if (code != 200 && code != 206) {
                            entry.downloadFailed.set(true);
                            return;
                        }
                        try (InputStream in = new BufferedInputStream(conn.getInputStream(), 65536)) {
                            int n;
                            while (!entry.cancelled.get() && (n = in.read(buf)) != -1) {
                                fos.write(buf, 0, n);
                                pos += n;
                                entry.bufferedBytes.set(pos);
                            }
                            fos.flush();
                        }
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                    if (pos <= chunkEnd) {
                        break;
                    }
                }
                entry.downloadDone.set(true);
            } catch (Exception e) {
                entry.downloadFailed.set(true);
            }
        });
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

    private String getVisitorData() {
        long now = System.currentTimeMillis();
        if (cachedVisitorData != null && now - visitorFetchedAt < 30 * 60 * 1000L) {
            return cachedVisitorData;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false");
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(6000);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("User-Agent", PROFILES[0].userAgent);
            String body = "{\"context\":{\"client\":{\"clientName\":\"IOS\",\"clientVersion\":\"20.10.4\",\"hl\":\"en\",\"gl\":\"TH\"}}}";
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }
            if (conn.getResponseCode() == 200) {
                JSONObject json = new JSONObject(readAll(conn.getInputStream()));
                JSONObject rc = json.optJSONObject("responseContext");
                String vd = rc != null ? rc.optString("visitorData", "") : "";
                if (!vd.isEmpty()) {
                    cachedVisitorData = vd;
                    visitorFetchedAt = now;
                    return vd;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return cachedVisitorData;
    }

    private void handleProxyClient(Socket client) {
        try (Socket sock = client) {
            sock.setSoTimeout(30000);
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

            if (entry.contentLength > 0) {
                long totalLen = entry.contentLength;
                long start = 0;
                long end = totalLen - 1;
                boolean isPartial = false;

                if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                    isPartial = true;
                    String spec = rangeHeader.substring(6).trim();
                    int dash = spec.indexOf('-');
                    if (dash >= 0) {
                        String sStart = spec.substring(0, dash).trim();
                        String sEnd = spec.substring(dash + 1).trim();
                        if (!sStart.isEmpty()) start = Long.parseLong(sStart);
                        if (!sEnd.isEmpty()) end = Long.parseLong(sEnd);
                    }
                    if (end >= totalLen) end = totalLen - 1;
                    if (start < 0 || start > end) {
                        out.write(("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + totalLen + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                        out.flush();
                        return;
                    }
                }

                long respLen = end - start + 1;
                StringBuilder headers = new StringBuilder();
                headers.append(isPartial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
                headers.append("Access-Control-Allow-Origin: *\r\n");
                headers.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
                headers.append("Accept-Ranges: bytes\r\n");
                headers.append("Content-Type: ").append(entry.mimeType).append("\r\n");
                if (isPartial) {
                    headers.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(totalLen).append("\r\n");
                }
                headers.append("Content-Length: ").append(respLen).append("\r\n");
                headers.append("Connection: close\r\n\r\n");
                out.write(headers.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();

                if ("HEAD".equalsIgnoreCase(method)) return;

                // Fast path: serve from local pre-buffer file (zero stutter when screen off / seeking!)
                if (entry.bufferFile != null && !entry.downloadFailed.get()) {
                    long pos = start;
                    byte[] buf = new byte[65536];
                    // Wait briefly for bufferFile creation
                    int waitInit = 0;
                    while (!entry.bufferFile.exists() && !entry.downloadFailed.get() && waitInit < 50) {
                        Thread.sleep(20);
                        waitInit++;
                    }
                    if (entry.bufferFile.exists()) {
                        try (RandomAccessFile raf = new RandomAccessFile(entry.bufferFile, "r")) {
                            while (pos <= end) {
                                long avail = entry.bufferedBytes.get();
                                if (pos < avail) {
                                    long toRead = Math.min(buf.length, Math.min(avail - pos, end - pos + 1));
                                    raf.seek(pos);
                                    int n = raf.read(buf, 0, (int) toRead);
                                    if (n > 0) {
                                        out.write(buf, 0, n);
                                        pos += n;
                                    }
                                } else if (entry.downloadDone.get() || entry.downloadFailed.get() || entry.cancelled.get()) {
                                    break;
                                } else {
                                    Thread.sleep(20);
                                }
                            }
                            out.flush();
                        }
                        if (pos > end) return;
                    }
                    // If pre-buffer didn't finish the tail, fall through for remaining bytes
                    start = pos;
                }

                // Fallback direct 1MB Range chunks
                long pos = start;
                byte[] buf = new byte[65536];
                while (pos <= end) {
                    long chunkEnd = Math.min(end, pos + CHUNK_SIZE - 1);
                    HttpURLConnection conn = (HttpURLConnection) new URL(entry.url).openConnection();
                    conn.setInstanceFollowRedirects(true);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(20000);
                    conn.setRequestMethod("GET");
                    conn.setRequestProperty("User-Agent", entry.userAgent);
                    conn.setRequestProperty("Accept", "*/*");
                    conn.setRequestProperty("Accept-Encoding", "identity");
                    conn.setRequestProperty("Range", "bytes=" + pos + "-" + chunkEnd);
                    int code = conn.getResponseCode();
                    if (code != 200 && code != 206) {
                        conn.disconnect();
                        break;
                    }
                    try (InputStream in = new BufferedInputStream(conn.getInputStream(), 65536)) {
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                            pos += n;
                        }
                        out.flush();
                    } finally {
                        conn.disconnect();
                    }
                    if (pos <= chunkEnd) break;
                }
                return;
            }

            // Passthrough for unknown contentLength (e.g. SoundCloud)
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

    private ProbeResult probeStream(String url, String userAgent) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", userAgent);
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.setRequestProperty("Range", "bytes=0-1024");
            int code = conn.getResponseCode();
            if (code == 200 || code == 206) {
                long total = -1;
                String cr = conn.getHeaderField("Content-Range");
                if (cr != null && cr.contains("/")) {
                    try {
                        total = Long.parseLong(cr.substring(cr.lastIndexOf('/') + 1).trim());
                    } catch (Exception ignored) {}
                }
                if (total <= 0 && code == 200) {
                    total = conn.getContentLengthLong();
                }
                return new ProbeResult(true, total);
            }
            return new ProbeResult(false, -1);
        } catch (Exception e) {
            return new ProbeResult(false, -1);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private JSONObject pickBestFormat(JSONObject streamingData) {
        JSONArray adaptive = streamingData.optJSONArray("adaptiveFormats");
        JSONArray progressive = streamingData.optJSONArray("formats");

        for (int wantedItag : PREFERRED_ITAGS) {
            JSONArray[] pools = new JSONArray[]{adaptive, progressive};
            for (JSONArray pool : pools) {
                if (pool == null) continue;
                for (int i = 0; i < pool.length(); i++) {
                    JSONObject f = pool.optJSONObject(i);
                    if (f == null) continue;
                    String fUrl = f.optString("url", "");
                    if (!fUrl.isEmpty() && f.optInt("itag", -1) == wantedItag) {
                        return f;
                    }
                }
            }
        }

        JSONObject best = null;
        int bestBitrate = -1;
        if (adaptive != null) {
            for (int i = 0; i < adaptive.length(); i++) {
                JSONObject f = adaptive.optJSONObject(i);
                if (f == null) continue;
                String mime = f.optString("mimeType", "");
                String fUrl = f.optString("url", "");
                int br = f.optInt("bitrate", 0);
                if (mime.startsWith("audio/") && !fUrl.isEmpty() && br > bestBitrate) {
                    bestBitrate = br;
                    best = f;
                }
            }
        }
        if (best != null) return best;

        if (progressive != null) {
            for (int i = 0; i < progressive.length(); i++) {
                JSONObject f = progressive.optJSONObject(i);
                if (f == null) continue;
                String fUrl = f.optString("url", "");
                if (!fUrl.isEmpty()) return f;
            }
        }
        return null;
    }

    private final BroadcastReceiver controls = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            JSObject data = new JSObject();
            data.put("command", intent.getStringExtra("command"));
            notifyListeners("mediaControl", data);
        }
    };

    @Override protected void handleOnDestroy() {
        getContext().unregisterReceiver(controls);
        getContext().stopService(new Intent(getContext(), AudioForegroundService.class));
        super.handleOnDestroy();
    }

    @PluginMethod
    public void setPlaybackState(PluginCall call) {
        Context context = getContext().getApplicationContext();
        String status = call.getString("status", "idle");
        String title = call.getString("title", "Auralis");
        String artist = call.getString("artist", "");
        getActivity().runOnUiThread(() -> {
            try {
                AudioForegroundService.sync(context, status, title, artist);
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Playback service unavailable", error);
            }
        });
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
            String visitorData = getVisitorData();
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
                    if (visitorData != null && !visitorData.isEmpty()) {
                        conn.setRequestProperty("X-Goog-Visitor-Id", visitorData);
                    }

                    String vdJson = (visitorData != null && !visitorData.isEmpty())
                        ? ",\"visitorData\":\"" + visitorData + "\""
                        : "";
                    String body = "{\"videoId\":\"" + videoId + "\",\"contentCheckOk\":true,\"racyCheckOk\":true," +
                        "\"context\":{\"client\":{\"clientName\":\"" + p.clientName + "\",\"clientVersion\":\"" + p.clientVersion +
                        "\",\"hl\":\"en\",\"gl\":\"TH\",\"userAgent\":\"" + p.userAgent + "\"," + p.extraClientJson + vdJson + "}" +
                        p.extraRootJson + "}}";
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
                    if (streamingData == null) {
                        errors.append(p.name).append(":no_streamingData; ");
                        continue;
                    }

                    JSONObject chosen = pickBestFormat(streamingData);
                    if (chosen == null) {
                        errors.append(p.name).append(":no_direct_audio; ");
                        continue;
                    }

                    String streamUrl = chosen.optString("url", "");
                    ProbeResult probe = probeStream(streamUrl, p.userAgent);
                    if (!probe.ok) {
                        errors.append(p.name).append(":probe_refused; ");
                        continue;
                    }

                    String fullMime = chosen.optString("mimeType", "audio/mp4");
                    String mimeType = fullMime.split(";")[0].trim();
                    long contentLength = probe.totalLength > 0 ? probe.totalLength : chosen.optLong("contentLength", -1);
                    int bitrate = chosen.optInt("bitrate", 128000);
                    int itag = chosen.optInt("itag", 140);

                    String token = UUID.randomUUID().toString().replace("-", "");
                    File bufFile = getContext() != null
                        ? new File(getContext().getCacheDir(), "auralis_buf_" + token + ".bin")
                        : null;
                    StreamEntry entry = new StreamEntry(streamUrl, p.userAgent, mimeType, contentLength, bufFile);
                    registerStream(token, entry);
                    startBackgroundPrebuffer(entry);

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
        String token = UUID.randomUUID().toString().replace("-", "");
        registerStream(token, new StreamEntry(rawUrl, userAgent, mimeType, -1, null));
        JSObject result = new JSObject();
        result.put("url", "http://127.0.0.1:" + port + "/stream?t=" + token);
        call.resolve(result);
    }
}
