package ch.duartesantos.opengym;

import android.content.Context;
import android.content.res.AssetManager;

import com.google.android.play.core.assetpacks.AssetPackLocation;
import com.google.android.play.core.assetpacks.AssetPackManager;
import com.google.android.play.core.assetpacks.AssetPackManagerFactory;
import com.google.android.play.core.assetpacks.AssetPackState;
import com.google.android.play.core.assetpacks.AssetPackStateUpdateListener;
import com.google.android.play.core.assetpacks.model.AssetPackStatus;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Iterator;
import java.util.concurrent.atomic.AtomicBoolean;

import ch.duartesantos.opengym.voice.NaturalVoiceMath;

/**
 * Play Asset Delivery loader for {@code voice_natural_en}.
 * Falls back transparently to HTTPS release download when the Play AAB was
 * built without bundled voice asset packs (no {@code assets/voice-packs.json}).
 */
final class VoiceAssetDelivery {
    private static final String MANIFEST_ASSET = "voice-packs.json";
    private static final String PACK_NAME = "voice_natural_en";

    interface Callback {
        void onProgress(double fraction);
        void onSuccess();
        void onError(String code, String message);
    }

    private static final Object STATE_LOCK = new Object();
    private static AssetPackManager activeManager;
    private static AssetPackStateUpdateListener activeListener;
    private static Callback activeCallback;
    private static AtomicBoolean activeSettled;
    private static AtomicBoolean activeFetchDone;
    private static final AtomicBoolean cancelled = new AtomicBoolean(false);

    private VoiceAssetDelivery() {}

    static boolean hasPlayPack(Context ctx) {
        JSONObject pack = readPackMeta(ctx);
        return pack != null;
    }

    static long packDownloadSize(Context ctx) {
        JSONObject pack = readPackMeta(ctx);
        if (pack == null) return -1L;
        long bytes = pack.optLong("bytes", -1L);
        return bytes > 0 ? bytes : -1L;
    }

    static void download(Context ctx, boolean wifiOnly, File destDir, Callback callback) {
        JSONObject packMeta = readPackMeta(ctx);
        if (packMeta == null) {
            callback.onError("unavailable", "No Play voice asset pack manifest bundled.");
            return;
        }
        cancelled.set(false);
        Context appCtx = ctx.getApplicationContext();
        AssetPackManager manager = AssetPackManagerFactory.getInstance(appCtx);
        final AtomicBoolean settled = new AtomicBoolean(false);
        final AtomicBoolean fetchDone = new AtomicBoolean(false);
        synchronized (STATE_LOCK) {
            activeManager = manager;
            activeCallback = callback;
            activeSettled = settled;
            activeFetchDone = fetchDone;
        }

        AssetPackLocation existing = manager.getPackLocation(PACK_NAME);
        if (existing != null && existing.assetsPath() != null) {
            fetchDone.set(true);
            copyVerifiedInBackground(manager, existing.assetsPath(), destDir, settled, callback);
            return;
        }

        if (wifiOnly && !NaturalVoicePlugin.isUnmeteredWifi(appCtx)) {
            if (settled.compareAndSet(false, true)) {
                clearActive(settled);
                callback.onError("needs-wifi", "Connect to Wi-Fi to download the natural voice.");
            }
            return;
        }

        AssetPackStateUpdateListener listener = state -> {
            if (!PACK_NAME.equals(state.name()) || settled.get()) return;
            int st = state.status();
            if (st == AssetPackStatus.DOWNLOADING || st == AssetPackStatus.TRANSFERRING) {
                long total = state.totalBytesToDownload();
                double frac = total > 0 ? Math.min(0.95, (double) state.bytesDownloaded() / (double) total * 0.95) : 0.0;
                callback.onProgress(frac);
            } else if (st == AssetPackStatus.WAITING_FOR_WIFI) {
                if (wifiOnly) {
                    if (fetchDone.compareAndSet(false, true)) {
                        cleanupListener(manager);
                        manager.cancel(Collections.singletonList(PACK_NAME));
                        if (settled.compareAndSet(false, true)) {
                            clearActive(settled);
                            callback.onError("needs-wifi", "Connect to Wi-Fi to download the natural voice.");
                        }
                    }
                } else {
                    // Proceed once cellular confirmation isn't required or notify user if Play blocks cellular.
                    callback.onProgress(0.0);
                }
            } else if (st == AssetPackStatus.REQUIRES_USER_CONFIRMATION) {
                // No Activity here to show Play's consent dialog, so end the attempt with a clear error.
                if (fetchDone.compareAndSet(false, true)) {
                    cleanupListener(manager);
                    manager.cancel(Collections.singletonList(PACK_NAME));
                    if (settled.compareAndSet(false, true)) {
                        clearActive(settled);
                        callback.onError("failed", "Google Play needs your OK to download this. Open the Play Store, accept, and try again.");
                    }
                }
            } else if (st == AssetPackStatus.COMPLETED) {
                if (fetchDone.compareAndSet(false, true)) {
                    cleanupListener(manager);
                    AssetPackLocation loc = manager.getPackLocation(PACK_NAME);
                    if (loc == null || loc.assetsPath() == null) {
                        if (settled.compareAndSet(false, true)) {
                            clearActive(settled);
                            callback.onError("failed", "Voice pack completed without an assets path.");
                        }
                    } else if (!settled.get()) {
                        copyVerifiedInBackground(manager, loc.assetsPath(), destDir, settled, callback);
                    }
                }
            } else if (st == AssetPackStatus.CANCELED) {
                if (fetchDone.compareAndSet(false, true)) {
                    cleanupListener(manager);
                    if (settled.compareAndSet(false, true)) {
                        clearActive(settled);
                        callback.onError("cancelled", "Cancelled");
                    }
                }
            } else if (st == AssetPackStatus.FAILED) {
                if (fetchDone.compareAndSet(false, true)) {
                    cleanupListener(manager);
                    if (settled.compareAndSet(false, true)) {
                        clearActive(settled);
                        callback.onError("failed", "Play Asset Delivery failed (" + state.errorCode() + ").");
                    }
                }
            }
        };

        synchronized (STATE_LOCK) {
            if (settled.get()) return;
            activeListener = listener;
            manager.registerListener(listener);
        }
        manager.fetch(Collections.singletonList(PACK_NAME)).addOnFailureListener(err -> {
            if (fetchDone.compareAndSet(false, true)) {
                cleanupListener(manager);
                if (settled.compareAndSet(false, true)) {
                    clearActive(settled);
                    callback.onError("failed", err.getMessage() != null ? err.getMessage() : "Play fetch failed.");
                }
            }
        });
    }

    static void cancel(Context ctx) {
        AssetPackManager manager;
        Callback cb;
        AtomicBoolean settled;
        AtomicBoolean fetchDone;
        synchronized (STATE_LOCK) {
            cancelled.set(true);
            manager = activeManager;
            cb = activeCallback;
            settled = activeSettled;
            fetchDone = activeFetchDone;
            if (fetchDone != null) fetchDone.set(true);
            clearActive(settled);
        }
        if (manager != null) {
            cleanupListener(manager);
            manager.cancel(Collections.singletonList(PACK_NAME));
        }
        if (settled != null && settled.compareAndSet(false, true) && cb != null) {
            cb.onError("cancelled", "Cancelled");
        }
    }

    private static void clearActive(AtomicBoolean expectedSettled) {
        synchronized (STATE_LOCK) {
            if (expectedSettled == null || activeSettled == expectedSettled) {
                activeManager = null;
                activeCallback = null;
                activeSettled = null;
                activeFetchDone = null;
            }
        }
    }

    private static void cleanupListener(AssetPackManager manager) {
        AssetPackStateUpdateListener l;
        synchronized (STATE_LOCK) {
            l = activeListener;
            activeListener = null;
        }
        if (l != null) {
            try {
                manager.unregisterListener(l);
            } catch (Exception ignored) {}
        }
    }

    private static void copyVerifiedInBackground(
        AssetPackManager manager,
        String assetsPath,
        File destDir,
        AtomicBoolean settled,
        Callback callback
    ) {
        new Thread(() -> {
            try {
                File srcRoot = new File(assetsPath, PACK_NAME);
                if (!srcRoot.isDirectory()) {
                    srcRoot = new File(assetsPath);
                }
                if (!destDir.exists() && !destDir.mkdirs()) {
                    throw new IOException("Cannot create natural voice folder.");
                }
                File filesManifest = new File(srcRoot, "files.json");
                if (!filesManifest.isFile()) {
                    throw new IOException("Missing files.json in voice asset pack.");
                }
                String jsonStr = readUtf8(new FileInputStream(filesManifest));
                JSONObject manifest = new JSONObject(jsonStr);
                JSONArray files = manifest.optJSONArray("files");
                if (files == null || files.length() == 0) {
                    throw new IOException("Empty voice pack manifest.");
                }

                for (int i = 0; i < files.length(); i++) {
                    if (cancelled.get() || settled.get()) {
                        if (settled.compareAndSet(false, true)) {
                            clearActive(settled);
                            callback.onError("cancelled", "Cancelled");
                        }
                        return;
                    }
                    JSONObject entry = files.getJSONObject(i);
                    String rel = entry.getString("path");
                    long expectedSize = entry.optLong("size", -1L);
                    String expectedSha = entry.optString("sha256", "");

                    File src = new File(srcRoot, rel);
                    File dst = new File(destDir, rel);
                    File parent = dst.getParentFile();
                    if (parent != null && !parent.exists() && !parent.mkdirs()) {
                        throw new IOException("Failed creating parent folder for " + rel);
                    }
                    copyFile(src, dst);
                    if (expectedSize > 0 && dst.length() != expectedSize) {
                        throw new IOException("Size mismatch copying " + rel);
                    }
                    if (!expectedSha.isEmpty()) {
                        String actualSha = NaturalVoiceMath.sha256Hex(dst);
                        if (!expectedSha.equalsIgnoreCase(actualSha)) {
                            throw new IOException("Checksum mismatch copying " + rel);
                        }
                    }
                    if (!settled.get()) {
                        callback.onProgress(0.95 + 0.05 * ((double) (i + 1) / (double) files.length()));
                    }
                }

                // Write files.json + complete.json atomically last. Cancel takes the same lock,
                // so a cancelled attempt never commits or removes the source pack.
                synchronized (STATE_LOCK) {
                    if (cancelled.get() || settled.get()) return;
                    copyFile(filesManifest, new File(destDir, "files.json"));
                    File tmpComplete = new File(destDir, "complete.json.tmp");
                    File complete = new File(destDir, "complete.json");
                    try (FileOutputStream out = new FileOutputStream(tmpComplete)) {
                        JSONObject marker = new JSONObject();
                        marker.put("source", "play");
                        marker.put("pack", PACK_NAME);
                        out.write(marker.toString().getBytes(StandardCharsets.UTF_8));
                    }
                    if (!tmpComplete.renameTo(complete)) {
                        throw new IOException("Failed writing complete.json");
                    }
                    try {
                        manager.removePack(PACK_NAME);
                    } catch (Exception ignored) {}
                }
                if (settled.compareAndSet(false, true)) {
                    clearActive(settled);
                    callback.onSuccess();
                }
            } catch (Exception e) {
                if (settled.compareAndSet(false, true)) {
                    clearActive(settled);
                    callback.onError("failed", e.getMessage() != null ? e.getMessage() : "Copy failed");
                }
            }
        }, "VoiceAssetCopy").start();
    }

    private static JSONObject readPackMeta(Context ctx) {
        AssetManager am = ctx.getAssets();
        try (InputStream in = am.open(MANIFEST_ASSET)) {
            JSONObject root = new JSONObject(readUtf8(in));
            if (PACK_NAME.equals(root.optString("pack"))) return root;
            JSONObject packs = root.optJSONObject("packs");
            if (packs != null && packs.has(PACK_NAME)) {
                return packs.optJSONObject(PACK_NAME);
            }
            JSONArray arr = root.optJSONArray("packs");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item != null && PACK_NAME.equals(item.optString("module"))) {
                        return item;
                    }
                }
            }
            Iterator<String> keys = root.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                if (PACK_NAME.equals(k)) {
                    return root.optJSONObject(k);
                }
            }
            return null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String readUtf8(InputStream in) throws IOException {
        try (InputStream src = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = src.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static void copyFile(File src, File dst) throws IOException {
        File tmp = new File(dst.getParentFile(), dst.getName() + ".tmp");
        try (InputStream in = new FileInputStream(src); FileOutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
        }
        if (dst.exists() && !dst.delete()) {
            throw new IOException("Cannot replace " + dst.getName());
        }
        if (!tmp.renameTo(dst)) {
            throw new IOException("Cannot rename " + tmp.getName());
        }
    }
}
