package ch.duartesantos.opengym;

import android.content.Context;

import java.io.File;

/**
 * Sideload builds have no Play Asset Delivery; downloads come straight from
 * the pinned Apache-2.0 release asset over HTTPS.
 */
final class VoiceAssetDelivery {
    interface Callback {
        void onProgress(double fraction);
        void onSuccess();
        void onError(String code, String message);
    }

    private VoiceAssetDelivery() {}

    static boolean hasPlayPack(Context ctx) {
        return false;
    }

    static long packDownloadSize(Context ctx) {
        return -1L;
    }

    static void download(Context ctx, boolean wifiOnly, File destDir, Callback callback) {
        callback.onError("unavailable", "Play Asset Delivery is not available in sideload builds.");
    }

    static void cancel(Context ctx) {}
}
