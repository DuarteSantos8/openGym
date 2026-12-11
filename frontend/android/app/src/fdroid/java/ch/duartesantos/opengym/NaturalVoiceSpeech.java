package ch.duartesantos.opengym;

import android.content.Context;

import java.util.List;

/**
 * Stub implementation of NaturalVoiceSpeech for FOSS / offline builds
 * that do not ship ONNX Runtime.
 */
final class NaturalVoiceSpeech {
    private NaturalVoiceSpeech() {}

    static boolean isSupported() {
        return false;
    }

    static boolean speak(
        Context ctx,
        String text,
        String rawVoice,
        String lang,
        float rate,
        float pitch,
        String fallback,
        boolean flush,
        boolean patient
    ) {
        return false;
    }

    static boolean speakBlocking(Context ctx, String text, String rawVoice, float rate, long maxWaitMs) {
        return false;
    }

    static void prepare(Context ctx, List<String> texts, String rawVoice, float rate) {}

    static void hush() {}
}
