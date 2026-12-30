package ch.duartesantos.opengym;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.util.ArrayList;
import org.json.JSONObject;

/**
 * Hands-free workout voice commands around Android's built-in SpeechRecognizer.
 *
 * On Android 12+ (API 31) an on-device recognizer is preferred whenever the phone reports one;
 * older phones and devices without it use the standard recognizer only after JS has recorded the
 * user's consent and passes {@code allowOnline: true}. On-device failures never silently fall
 * back online. A restart loop keeps listening across commands: ordinary silence restarts at the
 * base delay, while exponential backoff is used only for abnormally fast attempts (hot-loop guard)
 * and busy retries, with a 5-second ready timeout and a fresh recognizer per attempt. The plugin
 * stores and logs nothing: transcript alternatives are only emitted in the finalized result event.
 *
 * Usage from JS (lib/voice-control.js):
 *   status()                              -> { available, onDeviceAvailable, sdkInt }
 *   start({ allowOnline, forceOnline })  -> { mode: 'on-device' | 'online' }
 *   stop()                                -> { ok: true }
 *   listeners: state { listening, starting, restarting, mode, code }
 *              result { transcript, alternatives }
 */
@CapacitorPlugin(
        name = "VoiceCommands",
        permissions = {
                @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone")
        }
)
public class VoiceCommandsPlugin extends Plugin {
    private static final int MAX_RESULTS = 5;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final VoiceBackoff backoff = new VoiceBackoff();
    private final VoiceStartGate startGate = new VoiceStartGate();

    // A start that arrives while our own microphone-permission dialog has paused the activity is
    // held until onResume (bounded) instead of opening the microphone behind the dialog. Every
    // held call is settled exactly once (started on resume or rejected "cancelled").
    private HeldStart heldStart = null;

    private static final class HeldStart {
        final PluginCall call;
        final long epoch;
        final boolean allowOnline;
        final boolean forceOnline;
        Runnable timeout;
        boolean settled = false;

        HeldStart(PluginCall call, long epoch, boolean allowOnline, boolean forceOnline) {
            this.call = call;
            this.epoch = epoch;
            this.allowOnline = allowOnline;
            this.forceOnline = forceOnline;
        }
    }

    // Cross-thread fields: JS bridge calls arrive on Capacitor's plugin thread; epoch changes
    // there and on pause/stop/destroy, and every hop to the UI thread re-checks it.
    private volatile long epoch = 0;
    private long activeEpoch = 0;
    private volatile boolean sessionActive = false;

    private SpeechRecognizer recognizer;
    private RecognitionListener listener;
    private int generation = 0;
    private String mode = null;          // "on-device" or "online" for the active session
    private boolean starting = false;
    private boolean listening = false;
    private boolean restarting = false;
    private boolean resultEmittedForAttempt = false;
    private long attemptStartedAtMs = 0L;

    private Runnable timeoutRunnable;
    private Runnable restartRunnable;

    @Override
    public void load() {
        super.load();
    }

    private Context ctx() {
        return getContext();
    }

    private boolean hasMicPermission() {
        Context c = ctx();
        return c != null && ContextCompat.checkSelfPermission(c, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    /** Runs on the Activity UI thread when possible; the main looper otherwise. */
    private void runOnMain(Runnable r) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(r);
        } else {
            main.post(r);
        }
    }

    private static JSObject stateObject(boolean listening, boolean starting, boolean restarting, String mode, String code) {
        JSObject d = new JSObject();
        d.put("listening", listening);
        d.put("starting", starting);
        d.put("restarting", restarting);
        d.put("mode", mode == null ? JSONObject.NULL : mode);
        d.put("code", code == null ? JSONObject.NULL : code);
        return d;
    }

    private void emitState(boolean listening, boolean starting, boolean restarting, String mode, String code) {
        notifyListeners("state", stateObject(listening, starting, restarting, mode, code));
    }

    private void emitResult(ArrayList<String> alternatives) {
        if (alternatives == null || alternatives.isEmpty()) return;
        JSObject d = new JSObject();
        d.put("transcript", alternatives.get(0));
        d.put("alternatives", new JSArray(alternatives));
        notifyListeners("result", d);
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = ctx();
        boolean available = false;
        boolean onDevice = false;
        if (c != null) {
            available = SpeechRecognizer.isRecognitionAvailable(c);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && Build.VERSION.SDK_INT >= 31) {
                onDevice = SpeechRecognizer.isOnDeviceRecognitionAvailable(c);
            }
        }
        JSObject r = new JSObject();
        r.put("available", available);
        r.put("onDeviceAvailable", onDevice);
        r.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(r);
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        // Keep Capacitor's base behaviour for the alias result, denial and already-granted cases;
        // only record that an un-granted request of ours may be the cause of the next pause.
        startGate.onPermissionRequested(hasMicPermission());
        super.requestPermissions(call);
    }

    @PluginMethod
    public void start(PluginCall call) {
        boolean allowOnline = Boolean.TRUE.equals(call.getBoolean("allowOnline", Boolean.FALSE));
        boolean forceOnline = Boolean.TRUE.equals(call.getBoolean("forceOnline", Boolean.FALSE));
        if (!hasMicPermission()) {
            call.reject("microphone permission not granted", "permission-denied");
            return;
        }
        if (sessionActive || recognizer != null) {
            call.reject("speech recognition already active", "busy");
            return;
        }
        final long myEpoch = ++epoch;
        runOnMain(() -> {
            cancelHeldStart();
            startOnUi(call, myEpoch, allowOnline, forceOnline);
        });
    }

    private void startOnUi(PluginCall call, long myEpoch, boolean allowOnline, boolean forceOnline) {
        if (myEpoch != epoch) {
            call.reject("speech recognition start cancelled", "cancelled");
            return;
        }
        VoiceStartGate.Decision decision = startGate.decideStart();
        if (decision == VoiceStartGate.Decision.REJECT) {
            call.reject("speech recognition start cancelled", "cancelled");
            return;
        }
        if (decision == VoiceStartGate.Decision.HOLD) {
            holdStart(call, myEpoch, allowOnline, forceOnline);
            return;
        }
        if (!hasMicPermission()) {
            call.reject("microphone permission not granted", "permission-denied");
            return;
        }
        Context c = ctx();
        if (c == null) {
            call.reject("no context", "failed");
            return;
        }
        // Default starts prefer on-device whenever it is reported available. Only an explicit
        // post-consent online request (forceOnline && allowOnline) skips it; there is still no
        // silent on-device-to-online fallback.
        if (!forceOnline) {
            boolean onDeviceAvailable = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && Build.VERSION.SDK_INT >= 31) {
                onDeviceAvailable = SpeechRecognizer.isOnDeviceRecognitionAvailable(c);
            }
            if (onDeviceAvailable) {
                SpeechRecognizer r;
                try {
                    r = SpeechRecognizer.createOnDeviceSpeechRecognizer(c);
                } catch (RuntimeException e) {
                    call.reject("on-device recognition unavailable", "on-device-unavailable");
                    return;
                }
                beginSession(call, r, "on-device", myEpoch, allowOnline);
                return;
            }
        }
        if (!allowOnline) {
            call.reject("online recognition requires consent", "consent-required");
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(c)) {
            call.reject("no speech recognizer available", "unavailable");
            return;
        }
        SpeechRecognizer r;
        try {
            r = SpeechRecognizer.createSpeechRecognizer(c);
        } catch (RuntimeException e) {
            call.reject("failed to create speech recognizer", "failed");
            return;
        }
        beginSession(call, r, "online", myEpoch, allowOnline);
    }

    private void holdStart(PluginCall call, long myEpoch, boolean allowOnline, boolean forceOnline) {
        cancelHeldStart();
        final HeldStart held = new HeldStart(call, myEpoch, allowOnline, forceOnline);
        heldStart = held;
        held.timeout = () -> {
            if (heldStart != held) return;
            heldStart = null;
            if (held.settled) return;
            held.settled = true;
            held.call.reject("speech recognition start cancelled", "cancelled");
        };
        main.postDelayed(held.timeout, VoiceStartGate.PERMISSION_HOLD_TIMEOUT_MS);
    }

    private void cancelHeldStart() {
        HeldStart held = heldStart;
        if (held == null) return;
        heldStart = null;
        if (held.timeout != null) main.removeCallbacks(held.timeout);
        if (held.settled) return;
        held.settled = true;
        held.call.reject("speech recognition start cancelled", "cancelled");
    }

    private void resumeHeldStart() {
        HeldStart held = heldStart;
        if (held == null) return;
        heldStart = null;
        if (held.timeout != null) main.removeCallbacks(held.timeout);
        if (held.settled) return;
        held.settled = true;
        if (held.epoch != epoch) {
            held.call.reject("speech recognition start cancelled", "cancelled");
            return;
        }
        startOnUi(held.call, held.epoch, held.allowOnline, held.forceOnline);
    }

    private Intent recognitionIntent() {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        // Real-phone finding: FREE_FORM with no hints lost short commands such as "done" (empty
        // final result -> no-match). In a short trial, "done" arrived with WEB_SEARCH
        // and with API-33 biasing strings, partial results enabled in both. Partials remain ignored: never
        // emitted, logged or acted on.
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US");
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        if (Build.VERSION.SDK_INT >= 33) {
            ArrayList<String> bias = new ArrayList<>();
            bias.add("start");
            bias.add("done");
            bias.add("cancel");
            bias.add("skip");
            intent.putExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, bias);
        }
        return intent;
    }

    private void beginSession(PluginCall call, SpeechRecognizer r, String sessionMode, long myEpoch, boolean allowOnline) {
        if (myEpoch != epoch) {
            safeDestroy(r);
            call.reject("speech recognition start cancelled", "cancelled");
            return;
        }
        activeEpoch = myEpoch;
        sessionActive = true;
        mode = sessionMode;
        backoff.reset();
        boolean started;
        try {
            started = attachAndStart(r, sessionMode, allowOnline);
        } catch (RuntimeException e) {
            releaseRecognizer();
            sessionActive = false;
            activeEpoch = 0;
            mode = null;
            starting = false;
            listening = false;
            restarting = false;
            String code = "on-device".equals(sessionMode) ? "on-device-unavailable" : "failed";
            emitState(false, false, false, sessionMode, code);
            call.reject("speech recognition failed to start", code);
            return;
        }
        if (!started) {
            sessionActive = false;
            activeEpoch = 0;
            mode = null;
            starting = false;
            listening = false;
            restarting = false;
            call.reject("speech recognition start cancelled", "cancelled");
            return;
        }
        JSObject res = new JSObject();
        res.put("mode", sessionMode);
        call.resolve(res);
    }

    private boolean attachAndStart(SpeechRecognizer r, String sessionMode, boolean allowOnline) {
        if (startGate.decideStart() != VoiceStartGate.Decision.START) {
            safeDestroy(r);
            return false;
        }
        final int gen = ++generation;
        final long sessEpoch = activeEpoch;
        final boolean onDevice = "on-device".equals(sessionMode);
        resultEmittedForAttempt = false;
        recognizer = r;
        listener = new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle params) {
                if (!isCurrent(gen, sessEpoch)) return;
                cancelTimeout();
                starting = false;
                restarting = false;
                listening = true;
                emitState(true, false, false, sessionMode, null);
            }

            @Override public void onBeginningOfSpeech() {
                // No state change: listening is already true once ready.
            }

            @Override public void onRmsChanged(float rmsdB) {}
            @Override public void onBufferReceived(byte[] buffer) {}
            @Override public void onEndOfSpeech() {}

            @Override public void onError(int error) {
                if (!isCurrent(gen, sessEpoch)) return;
                handleRecognizerError(error, sessionMode, allowOnline);
            }

            @Override public void onResults(Bundle results) {
                if (!isCurrent(gen, sessEpoch)) return;
                if (resultEmittedForAttempt) return;
                resultEmittedForAttempt = true;
                cancelTimeout();
                ArrayList<String> alternatives = new ArrayList<>();
                if (results != null) {
                    ArrayList<String> raw = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (raw != null) {
                        for (String s : raw) {
                            if (s == null || s.isEmpty()) continue;
                            alternatives.add(s);
                            if (alternatives.size() >= MAX_RESULTS) break;
                        }
                    }
                }
                long delayMs;
                if (!alternatives.isEmpty()) {
                    emitResult(alternatives);
                    delayMs = backoff.nextResultDelay();
                } else {
                    // No usable text: treat like silence with the attempt length so fast empty
                    // results escalate the hot-loop guard instead of restarting immediately.
                    long elapsedMs = attemptStartedAtMs == 0L
                            ? Long.MAX_VALUE
                            : Math.max(0L, SystemClock.elapsedRealtime() - attemptStartedAtMs);
                    delayMs = backoff.nextEmptyResultDelay(elapsedMs);
                }
                restarting = true;
                listening = false;
                starting = false;
                // Fresh recognizer per attempt; usable results reset to the base delay.
                releaseRecognizerOnly();
                scheduleRestart(sessionMode, allowOnline, delayMs);
                emitState(false, false, true, sessionMode, null);
            }

            @Override public void onPartialResults(Bundle partialResults) {
                // Partial results are never emitted or acted on.
            }

            @Override public void onEvent(int eventType, Bundle params) {}
        };
        r.setRecognitionListener(listener);
        starting = true;
        listening = false;
        restarting = false;
        attemptStartedAtMs = SystemClock.elapsedRealtime();
        r.startListening(recognitionIntent());
        armTimeout(gen, sessEpoch, sessionMode);
        emitState(false, true, false, sessionMode, null);
        return true;
    }

    private void armTimeout(int gen, long sessEpoch, String sessionMode) {
        cancelTimeout();
        timeoutRunnable = () -> {
            timeoutRunnable = null;
            if (!isCurrent(gen, sessEpoch)) return;
            fatalStop(sessionMode, "timeout");
        };
        main.postDelayed(timeoutRunnable, VoiceBackoff.READY_TIMEOUT_MS);
    }

    private void cancelTimeout() {
        if (timeoutRunnable != null) {
            main.removeCallbacks(timeoutRunnable);
            timeoutRunnable = null;
        }
    }

    private void cancelRestart() {
        if (restartRunnable != null) {
            main.removeCallbacks(restartRunnable);
            restartRunnable = null;
        }
    }

    private void cancelCallbacks() {
        cancelTimeout();
        cancelRestart();
    }

    private boolean isCurrent(int gen, long sessEpoch) {
        return sessionActive && gen == generation && sessEpoch == epoch && sessEpoch == activeEpoch;
    }

    private void handleRecognizerError(int error, String sessionMode, boolean allowOnline) {
        cancelTimeout();
        starting = false;
        listening = false;
        boolean onDevice = "on-device".equals(sessionMode);

        if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
            long elapsedMs = attemptStartedAtMs == 0L
                    ? Long.MAX_VALUE
                    : Math.max(0L, SystemClock.elapsedRealtime() - attemptStartedAtMs);
            releaseRecognizerOnly();
            scheduleRestart(sessionMode, allowOnline, backoff.nextSilenceDelay(elapsedMs));
            emitState(false, false, true, sessionMode, null);
            return;
        }
        if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
            if (backoff.canRetryBusy()) {
                long delay = backoff.nextBusyDelay();
                releaseRecognizerOnly();
                scheduleRestart(sessionMode, allowOnline, delay);
                emitState(false, false, true, sessionMode, null);
            } else {
                fatalStop(sessionMode, "busy");
            }
            return;
        }

        String code = mapErrorCode(error, onDevice);
        fatalStop(sessionMode, code);
    }

    private static String mapErrorCode(int error, boolean onDevice) {
        switch (error) {
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "permission-denied";
            case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
            case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
                return onDevice ? "on-device-unavailable" : "unavailable";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case SpeechRecognizer.ERROR_SERVER_DISCONNECTED:
                return "network";
            case SpeechRecognizer.ERROR_CLIENT:
            case SpeechRecognizer.ERROR_AUDIO:
            case SpeechRecognizer.ERROR_SERVER:
            case SpeechRecognizer.ERROR_TOO_MANY_REQUESTS:
                return "failed";
            default:
                return "failed";
        }
    }

    private void scheduleRestart(String sessionMode, boolean allowOnline, long delayMs) {
        cancelRestart();
        final long sessEpoch = activeEpoch;
        restartRunnable = () -> {
            restartRunnable = null;
            if (!sessionActive || sessEpoch != epoch || sessEpoch != activeEpoch) return;
            startAttemptOnMain(sessionMode, allowOnline, sessEpoch);
        };
        main.postDelayed(restartRunnable, Math.max(0L, delayMs));
    }

    private void startAttemptOnMain(String sessionMode, boolean allowOnline, long sessEpoch) {
        if (!sessionActive || sessEpoch != epoch || sessEpoch != activeEpoch) return;
        if (startGate.decideStart() != VoiceStartGate.Decision.START) {
            fatalStop(sessionMode, null);
            return;
        }
        Context c = ctx();
        if (c == null) {
            fatalStop(sessionMode, "failed");
            return;
        }
        boolean onDevice = "on-device".equals(sessionMode);
        SpeechRecognizer r;
        try {
            if (onDevice) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(c)) {
                    fatalStop(sessionMode, "on-device-unavailable");
                    return;
                }
                r = SpeechRecognizer.createOnDeviceSpeechRecognizer(c);
            } else {
                if (!SpeechRecognizer.isRecognitionAvailable(c)) {
                    fatalStop(sessionMode, "unavailable");
                    return;
                }
                r = SpeechRecognizer.createSpeechRecognizer(c);
            }
        } catch (RuntimeException e) {
            fatalStop(sessionMode, onDevice ? "on-device-unavailable" : "failed");
            return;
        }
        try {
            if (!attachAndStart(r, sessionMode, allowOnline)) {
                fatalStop(sessionMode, null);
                return;
            }
            starting = true;
            restarting = false;
            listening = false;
        } catch (RuntimeException e) {
            releaseRecognizer();
            fatalStop(sessionMode, onDevice ? "on-device-unavailable" : "failed");
        }
    }

    private void fatalStop(String sessionMode, String code) {
        cancelCallbacks();
        releaseRecognizerOnly();
        boolean wasActive = sessionActive || recognizer != null;
        sessionActive = false;
        activeEpoch = 0;
        starting = false;
        listening = false;
        restarting = false;
        mode = null;
        if (wasActive || code != null) {
            emitState(false, false, false, sessionMode, code);
        }
    }

    private void releaseRecognizerOnly() {
        cancelTimeout();
        generation++;
        if (recognizer != null) {
            final SpeechRecognizer old = recognizer;
            recognizer = null;
            listener = null;
            safeDestroy(old);
        }
    }

    private void releaseRecognizer() {
        cancelCallbacks();
        generation++;
        if (recognizer != null) {
            final SpeechRecognizer old = recognizer;
            recognizer = null;
            listener = null;
            safeDestroy(old);
        }
    }

    private static void safeDestroy(SpeechRecognizer r) {
        if (r == null) return;
        try { r.setRecognitionListener(null); } catch (Exception ignored) { /* already gone */ }
        try { r.cancel(); } catch (Exception ignored) { /* already gone */ }
        try { r.destroy(); } catch (Exception ignored) { /* already gone */ }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        epoch++;
        runOnMain(() -> {
            cancelHeldStart();
            boolean had = sessionActive || recognizer != null || starting || listening || restarting;
            cancelCallbacks();
            releaseRecognizer();
            sessionActive = false;
            activeEpoch = 0;
            starting = false;
            listening = false;
            restarting = false;
            mode = null;
            if (had) emitState(false, false, false, null, null);
            JSObject r = new JSObject();
            r.put("ok", true);
            call.resolve(r);
        });
    }

    @Override
    protected void handleOnPause() {
        // Always remember the pause before the no-session early return: a start whose UI-thread
        // part runs while paused must not open the microphone. With no active session/recognizer
        // this still emits no false state and does not bump the epoch.
        startGate.onPause();
        if (!sessionActive && recognizer == null) return;
        epoch++;
        runOnMain(() -> {
            if (!sessionActive && recognizer == null) return;
            long stoppedEpoch = activeEpoch;
            cancelCallbacks();
            releaseRecognizer();
            sessionActive = false;
            activeEpoch = 0;
            starting = false;
            listening = false;
            restarting = false;
            String oldMode = mode;
            mode = null;
            if (stoppedEpoch != 0) emitState(false, false, false, oldMode, null);
        });
    }

    @Override
    protected void handleOnResume() {
        startGate.onResume();
        runOnMain(this::resumeHeldStart);
    }

    @Override
    protected void handleOnStop() {
        epoch++;
        runOnMain(this::releaseActiveForLifecycle);
    }

    @Override
    protected void handleOnDestroy() {
        epoch++;
        runOnMain(() -> {
            releaseActiveForLifecycle();
            main.removeCallbacksAndMessages(null);
        });
    }

    private void releaseActiveForLifecycle() {
        cancelHeldStart();
        boolean had = sessionActive || recognizer != null || starting || listening || restarting;
        cancelCallbacks();
        releaseRecognizer();
        sessionActive = false;
        activeEpoch = 0;
        starting = false;
        listening = false;
        restarting = false;
        String oldMode = mode;
        mode = null;
        if (had) emitState(false, false, false, oldMode, null);
    }
}
