package ch.duartesantos.opengym;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.StatFs;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

import ch.duartesantos.opengym.voice.NaturalVoiceMath;

/**
 * Capacitor plugin managing on-device Kokoro-82M voice weights for play & sideload builds.
 * Supports Play Asset Delivery when bundled via {@link VoiceAssetDelivery}, and falls back
 * to verified HTTPS downloads of Apache-2.0 Kokoro ONNX weights + Misaki lexicons.
 */
@CapacitorPlugin(name = "NaturalVoice")
public class NaturalVoicePlugin extends Plugin {
    private static final String RELEASE_MANIFEST_URL =
        "https://github.com/DuarteSantos8/openGym/releases/download/natural-voice-android-v1/files.json";
    private static final long MIN_FREE_DISK_BYTES = 260L * 1024L * 1024L;
    private static final long FALLBACK_ESTIMATED_BYTES = 96L * 1024L * 1024L;

    private static final class RemoteFile {
        final String relPath;
        final String url;
        final long expectedSize;
        final String expectedSha256;
        final boolean required;

        RemoteFile(String relPath, String url, long expectedSize, String expectedSha256, boolean required) {
            this.relPath = relPath;
            this.url = url;
            this.expectedSize = expectedSize;
            this.expectedSha256 = expectedSha256;
            this.required = required;
        }
    }

    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    private final AtomicLong downloadedBytes = new AtomicLong(0L);
    private volatile Thread downloadThread;

    @PluginMethod
    public void available(PluginCall call) {
        JSObject out = new JSObject();
        out.put("available", NaturalVoiceEngine.isSupported());
        out.put("debugModel", NaturalVoiceEngine.isDebugModel(getContext()));
        call.resolve(out);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        if (downloading.get()) {
            out.put("state", "downloading");
            out.put("bytes", downloadedBytes.get());
            call.resolve(out);
            return;
        }
        File root = NaturalVoiceEngine.modelRoot(getContext());
        if (root != null) {
            out.put("state", "ready");
            out.put("bytes", folderSize(root));
        } else {
            out.put("state", "none");
        }
        call.resolve(out);
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject out = new JSObject();
        long playBytes = VoiceAssetDelivery.packDownloadSize(getContext());
        out.put("downloadSize", playBytes > 0 ? playBytes : FALLBACK_ESTIMATED_BYTES);
        call.resolve(out);
    }

    @PluginMethod
    public void download(PluginCall call) {
        Context ctx = getContext();
        if (!NaturalVoiceEngine.isSupported()) {
            call.reject("64-bit Android device required.", "unavailable");
            return;
        }
        if (NaturalVoiceEngine.modelRoot(ctx) != null) {
            call.resolve(new JSObject());
            return;
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("Download already in progress.", "failed");
            return;
        }

        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", true));
        cancelRequested.set(false);
        downloadedBytes.set(0L);

        if (VoiceAssetDelivery.hasPlayPack(ctx)) {
            File dest = NaturalVoiceEngine.downloadedDir(ctx);
            VoiceAssetDelivery.download(ctx, wifiOnly, dest, new VoiceAssetDelivery.Callback() {
                @Override
                public void onProgress(double fraction) {
                    emitProgress(fraction);
                }

                @Override
                public void onSuccess() {
                    downloading.set(false);
                    call.resolve(new JSObject());
                }

                @Override
                public void onError(String code, String message) {
                    downloading.set(false);
                    call.reject(message, code);
                }
            });
            return;
        }

        if (wifiOnly && !isUnmeteredWifi(ctx)) {
            downloading.set(false);
            call.reject("Connect to Wi-Fi to download the natural voice.", "needs-wifi");
            return;
        }

        File destDir = NaturalVoiceEngine.downloadedDir(ctx);
        if (!hasEnoughDiskSpace(ctx.getFilesDir(), MIN_FREE_DISK_BYTES)) {
            downloading.set(false);
            call.reject("Not enough storage space free.", "failed");
            return;
        }

        Thread t = new Thread(() -> runHttpsDownload(destDir, call), "NaturalVoiceDownload");
        downloadThread = t;
        t.start();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelRequested.set(true);
        VoiceAssetDelivery.cancel(getContext());
        Thread t = downloadThread;
        if (t != null) {
            t.interrupt();
        }
        downloading.set(false);
        cleanupTempFiles(NaturalVoiceEngine.downloadedDir(getContext()));
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void remove(PluginCall call) {
        cancelRequested.set(true);
        VoiceAssetDelivery.cancel(getContext());
        NaturalVoiceSpeech.hush();
        NaturalVoiceEngine.unload();
        deleteRecursively(NaturalVoiceEngine.downloadedDir(getContext()));
        deleteRecursively(new File(getContext().getCacheDir(), "NaturalLines"));
        File g2pCache = new File(getContext().getCacheDir(), "NaturalG2PCache.json");
        if (g2pCache.exists()) g2pCache.delete();
        downloading.set(false);
        call.resolve(new JSObject());
    }

    private void runHttpsDownload(File destDir, PluginCall call) {
        try {
            if (!destDir.exists() && !destDir.mkdirs()) {
                throw new IOException("Cannot create destination folder.");
            }
            List<RemoteFile> files = resolveRemoteFiles();
            long totalExpected = 0L;
            for (RemoteFile rf : files) {
                if (rf.expectedSize > 0) totalExpected += rf.expectedSize;
            }
            if (totalExpected <= 0) totalExpected = FALLBACK_ESTIMATED_BYTES;

            long overallDone = 0L;
            for (int i = 0; i < files.size(); i++) {
                if (cancelRequested.get()) {
                    throw new CancelledException();
                }
                RemoteFile rf = files.get(i);
                File target = new File(destDir, rf.relPath);
                if (target.isFile() && rf.expectedSize > 0 && target.length() == rf.expectedSize) {
                    overallDone += target.length();
                    downloadedBytes.set(overallDone);
                    emitProgress(Math.min(0.99, (double) overallDone / (double) totalExpected));
                    continue;
                }
                long baseDone = overallDone;
                final long finalTotal = totalExpected;
                try {
                    long size = downloadSingleFile(rf, target, written -> {
                        long cur = baseDone + written;
                        downloadedBytes.set(cur);
                        emitProgress(Math.min(0.99, (double) cur / (double) finalTotal));
                    });
                    overallDone += size;
                } catch (CancelledException ce) {
                    throw ce;
                } catch (IOException ioe) {
                    if (rf.required) throw ioe;
                }
            }

            if (!NaturalVoiceEngine.isValidModelDir(destDir, false)) {
                throw new IOException("Downloaded voice files failed verification.");
            }

            File tmpMarker = new File(destDir, "complete.json.tmp");
            File marker = new File(destDir, "complete.json");
            JSONObject obj = new JSONObject();
            obj.put("source", "https");
            obj.put("completedAt", System.currentTimeMillis());
            try (FileOutputStream out = new FileOutputStream(tmpMarker)) {
                out.write(obj.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (marker.exists()) marker.delete();
            if (!tmpMarker.renameTo(marker)) {
                throw new IOException("Failed finalizing voice installation.");
            }

            emitProgress(1.0);
            downloading.set(false);
            downloadThread = null;
            call.resolve(new JSObject());
        } catch (CancelledException ce) {
            cleanupTempFiles(destDir);
            downloading.set(false);
            downloadThread = null;
            call.reject("Cancelled", "cancelled");
        } catch (Exception e) {
            cleanupTempFiles(destDir);
            downloading.set(false);
            downloadThread = null;
            call.reject(e.getMessage() != null ? e.getMessage() : "Download failed.", "failed");
        }
    }

    private List<RemoteFile> resolveRemoteFiles() {
        List<RemoteFile> fromManifest = tryFetchManifest();
        if (fromManifest != null && !fromManifest.isEmpty()) return fromManifest;

        List<RemoteFile> list = new ArrayList<>();
        String hf = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main";
        list.add(new RemoteFile("model_q8f16.onnx", hf + "/onnx/model_q8f16.onnx", -1L, "", true));
        list.add(new RemoteFile("tokenizer.json", hf + "/tokenizer.json", -1L, "", true));

        String[] voices = { "af_heart", "am_michael", "bf_emma" };
        for (String v : voices) {
            list.add(new RemoteFile("voices/" + v + ".bin", hf + "/voices/" + v + ".bin", -1L, "", true));
        }

        String misaki = "https://raw.githubusercontent.com/hexgrad/misaki/main/misaki/data";
        list.add(new RemoteFile("us_gold.json", misaki + "/us_gold.json", -1L, "", false));
        list.add(new RemoteFile("us_silver.json", misaki + "/us_silver.json", -1L, "", false));
        list.add(new RemoteFile("gb_gold.json", misaki + "/gb_gold.json", -1L, "", false));
        list.add(new RemoteFile("gb_silver.json", misaki + "/gb_silver.json", -1L, "", false));
        return list;
    }

    private List<RemoteFile> tryFetchManifest() {
        HttpURLConnection conn = null;
        try {
            conn = openFollowingRedirects(RELEASE_MANIFEST_URL, 8000);
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            String raw;
            try (InputStream in = conn.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
                raw = out.toString(StandardCharsets.UTF_8.name());
            }
            JSONObject json = new JSONObject(raw);
            JSONArray files = json.optJSONArray("files");
            if (files == null || files.length() == 0) return null;
            String baseUrl = RELEASE_MANIFEST_URL.substring(0, RELEASE_MANIFEST_URL.lastIndexOf('/'));
            List<RemoteFile> out = new ArrayList<>(files.length());
            for (int i = 0; i < files.length(); i++) {
                JSONObject item = files.getJSONObject(i);
                String rel = item.getString("path");
                String url = item.optString("url", baseUrl + "/" + rel);
                long size = item.optLong("size", -1L);
                String sha = item.optString("sha256", "");
                boolean req = item.optBoolean("required", true);
                out.add(new RemoteFile(rel, url, size, sha, req));
            }
            return out;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private interface BytesListener {
        void onBytes(long written);
    }

    private long downloadSingleFile(RemoteFile rf, File target, BytesListener listener)
        throws IOException, CancelledException {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Cannot create folder for " + rf.relPath);
        }
        File tmp = new File(parent, target.getName() + ".tmp");
        HttpURLConnection conn = null;
        long total = 0L;
        try {
            conn = openFollowingRedirects(rf.url, 15000);
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("HTTP " + code + " downloading " + rf.relPath);
            }
            long headerLen = conn.getContentLengthLong();
            try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[32768];
                int n;
                long lastEmit = 0L;
                while ((n = in.read(buf)) >= 0) {
                    if (cancelRequested.get() || Thread.currentThread().isInterrupted()) {
                        throw new CancelledException();
                    }
                    out.write(buf, 0, n);
                    total += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit >= 120L) {
                        lastEmit = now;
                        listener.onBytes(total);
                    }
                }
            }
            listener.onBytes(total);

            if (headerLen > 0 && total != headerLen) {
                throw new IOException("Incomplete download for " + rf.relPath);
            }
            if (rf.expectedSize > 0 && total != rf.expectedSize) {
                throw new IOException("Size mismatch for " + rf.relPath);
            }
            if (!rf.expectedSha256.isEmpty()) {
                String sha = NaturalVoiceMath.sha256Hex(tmp);
                if (!rf.expectedSha256.equalsIgnoreCase(sha)) {
                    throw new IOException("Checksum mismatch for " + rf.relPath);
                }
            }
            if (target.exists() && !target.delete()) {
                throw new IOException("Cannot replace " + rf.relPath);
            }
            if (!tmp.renameTo(target)) {
                throw new IOException("Cannot finalize " + rf.relPath);
            }
            return total;
        } catch (IOException | CancelledException e) {
            if (tmp.exists()) tmp.delete();
            throw e;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static HttpURLConnection openFollowingRedirects(String rawUrl, int timeoutMs) throws IOException {
        String current = rawUrl;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "openGym-Android");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IOException("Redirect without Location header");
                }
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects");
    }

    private void emitProgress(double fraction) {
        double clamped = Math.max(0.0, Math.min(1.0, fraction));
        JSObject data = new JSObject();
        data.put("fraction", clamped);
        notifyListeners("progress", data);
    }

    private static boolean isUnmeteredWifi(Context ctx) {
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        Network net = cm.getActiveNetwork();
        if (net == null) return false;
        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
        if (caps == null) return false;
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
    }

    private static boolean hasEnoughDiskSpace(File dir, long needed) {
        try {
            StatFs sf = new StatFs(dir.getAbsolutePath());
            return sf.getAvailableBytes() >= needed;
        } catch (Exception ignored) {
            return true;
        }
    }

    private static long folderSize(File dir) {
        if (dir == null || !dir.exists()) return 0L;
        if (dir.isFile()) return dir.length();
        long sum = 0L;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File c : children) sum += folderSize(c);
        }
        return sum;
    }

    private static void cleanupTempFiles(File dir) {
        if (dir == null || !dir.isDirectory()) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) {
                cleanupTempFiles(f);
            } else if (f.getName().endsWith(".tmp")) {
                f.delete();
            }
        }
    }

    private static void deleteRecursively(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursively(c);
            }
        }
        f.delete();
    }

    private static final class CancelledException extends Exception {}
}
