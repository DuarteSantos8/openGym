package ch.duartesantos.opengym;

import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.JSObject;

import org.json.JSONArray;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import ch.duartesantos.opengym.voice.NaturalVoiceMath;

/**
 * Coordinates queued on-device Kokoro-82M speech synthesis, smooth AudioTrack
 * playback with ducked audio focus, loading HUD updates, and graceful fallback
 * to Android's system TTS when cold model load exceeds the patience budget.
 */
final class NaturalVoiceSpeech {
    private static final int SAMPLE_RATE = NaturalVoiceMath.SAMPLE_RATE;
    private static final int LOUDNESS_WINDOW_MS = 50;
    private static final int BT_TAIL_PAD_SAMPLES = (int) (0.45 * SAMPLE_RATE);
    private static final int STATIC_BUFFER_MAX_SAMPLES = 256 * 1024;

    private static final class Request {
        final Context ctx;
        final String text;
        final String rawVoice;
        final String lang;
        final float rate;
        final float pitch;
        final String fallbackVoice;
        final boolean patient;
        final int generation;

        Request(
            Context ctx,
            String text,
            String rawVoice,
            String lang,
            float rate,
            float pitch,
            String fallbackVoice,
            boolean patient,
            int generation
        ) {
            this.ctx = ctx.getApplicationContext();
            this.text = text;
            this.rawVoice = rawVoice;
            this.lang = lang;
            this.rate = rate;
            this.pitch = pitch;
            this.fallbackVoice = fallbackVoice;
            this.patient = patient;
            this.generation = generation;
        }
    }

    private static final Object LOCK = new Object();
    private static final Deque<Request> QUEUE = new ArrayDeque<>();
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "NaturalVoiceSpeech");
        t.setPriority(Thread.NORM_PRIORITY);
        return t;
    });
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final AtomicInteger GENERATION = new AtomicInteger(0);

    private static boolean draining = false;
    private static AtomicBoolean activeCancelled;
    private static AudioTrack activeTrack;
    private static Object activeAudioFocus;
    private static AudioManager activeAudioManager;

    private NaturalVoiceSpeech() {}

    static boolean isSupported() {
        return NaturalVoiceEngine.isSupported();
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
        if (ctx == null || text == null || text.trim().isEmpty()) return false;
        if (!isSupported() || NaturalVoiceEngine.modelRoot(ctx) == null) {
            return false;
        }

        if (flush) {
            boolean workerBusyUnloaded;
            synchronized (LOCK) {
                workerBusyUnloaded = draining && !NaturalVoiceEngine.isLoaded();
            }
            cancelActiveAndClearQueue(true);
            if (!patient && (workerBusyUnloaded || !NaturalVoiceEngine.hasCachedLine(ctx, text, rawVoice, rate))) {
                return false;
            }
        }

        int gen = GENERATION.get();
        Request req = new Request(ctx, text, rawVoice, lang, rate, pitch, fallback, patient, gen);
        synchronized (LOCK) {
            QUEUE.addLast(req);
            if (!draining) {
                draining = true;
                WORKER.execute(NaturalVoiceSpeech::drainLoop);
            }
        }
        return true;
    }

    static void prepare(Context ctx, List<String> texts, String rawVoice, float rate) {
        if (ctx == null || !isSupported()) return;
        NaturalVoiceEngine.prepare(ctx, texts, rawVoice, rate);
    }

    /**
     * Speaks a cue on the caller's thread (the screen-off rest alert, which holds a WakeLock) and
     * returns when it has played. False if the first audio does not arrive within {@code maxWaitMs},
     * so the caller falls back to Android's system speech.
     */
    static boolean speakBlocking(Context ctx, String text, String rawVoice, float rate, long maxWaitMs) {
        if (ctx == null || text == null || text.trim().isEmpty()) return false;
        if (!isSupported() || NaturalVoiceEngine.modelRoot(ctx) == null) return false;

        final Context appCtx = ctx.getApplicationContext();
        final int gen = GENERATION.get();
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        // A null PCM entry marks the end of the render.
        final BlockingQueue<Object[]> queue = new LinkedBlockingQueue<>();

        Thread producer = new Thread(() -> {
            try {
                NaturalVoiceEngine.renderStreaming(appCtx, text, rawVoice, rate, cancelled, null,
                    (pcm16, pauseMs, sentenceText) -> {
                        if (cancelled.get() || gen != GENERATION.get()) return false;
                        queue.offer(new Object[] { pcm16, pauseMs });
                        return true;
                    });
            } catch (Exception ignored) {
            } finally {
                queue.offer(new Object[] { null, 0 });
            }
        }, "NaturalVoiceLocked");
        producer.setDaemon(true);
        producer.start();

        NaturalVoiceEngine.setSpeakingActive(true);
        acquireFocus(appCtx);
        boolean spoke = false;
        try {
            long wait = Math.max(200L, maxWaitMs);
            while (true) {
                Object[] seg = queue.poll(spoke ? Math.max(4000L, maxWaitMs) : wait, TimeUnit.MILLISECONDS);
                if (seg == null || seg[0] == null) break;
                if (gen != GENERATION.get()) break;
                if (playSegment((short[]) seg[0], (Integer) seg[1], cancelled, gen, null)) spoke = true;
                else if (!spoke) break;
            }
            return spoke;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return spoke;
        } finally {
            cancelled.set(true);
            boolean idle;
            synchronized (LOCK) {
                idle = !draining && QUEUE.isEmpty();
            }
            if (idle) {
                releaseFocus();
                NaturalVoiceEngine.setSpeakingActive(false);
            }
        }
    }

    static void hush() {
        cancelActiveAndClearQueue(true);
        RestAlertPlugin.emitVoiceLoading(false, false);
    }

    private static void cancelActiveAndClearQueue(boolean hushSystem) {
        AtomicBoolean cancelRef;
        AudioTrack trackRef;
        synchronized (LOCK) {
            GENERATION.incrementAndGet();
            QUEUE.clear();
            cancelRef = activeCancelled;
            trackRef = activeTrack;
            if (cancelRef != null) cancelRef.set(true);
            if (hushSystem) {
                SpeechCue.hush();
            }
        }
        stopTrackQuietly(trackRef);
        releaseFocus();
    }

    private static void drainLoop() {
        while (true) {
            Request req;
            synchronized (LOCK) {
                req = QUEUE.pollFirst();
                if (req == null) {
                    draining = false;
                    releaseFocus();
                    NaturalVoiceEngine.setSpeakingActive(false);
                    return;
                }
            }
            if (req.generation != GENERATION.get()) continue;

            NaturalVoiceEngine.setSpeakingActive(true);
            acquireFocus(req.ctx);
            processRequest(req);
        }
    }

    private static void processRequest(Request req) {
        AtomicBoolean cancelled = new AtomicBoolean(false);
        AtomicBoolean hasAudio = new AtomicBoolean(false);
        AtomicBoolean fellBack = new AtomicBoolean(false);
        AtomicBoolean loading = new AtomicBoolean(false);
        final long askedAtMs = System.currentTimeMillis();
        final long[] loadEndedMs = new long[] { 0L };

        synchronized (LOCK) {
            activeCancelled = cancelled;
        }

        Runnable coverTick = new Runnable() {
            @Override
            public void run() {
                if (cancelled.get() || req.generation != GENERATION.get() || fellBack.get()) {
                    RestAlertPlugin.emitVoiceLoading(false, false);
                    return;
                }
                double sinceAsked = (System.currentTimeMillis() - askedAtMs) / 1000.0;
                Double sinceLoadEnd = loadEndedMs[0] > 0 ? (System.currentTimeMillis() - loadEndedMs[0]) / 1000.0 : null;
                NaturalVoiceMath.CoverStep step = NaturalVoiceMath.coverStep(
                    loading.get(),
                    sinceAsked,
                    sinceLoadEnd,
                    hasAudio.get(),
                    req.patient
                );
                boolean show = loading.get() && step.action != NaturalVoiceMath.CoverAction.NONE;
                RestAlertPlugin.emitVoiceLoading(show, !hasAudio.get() && loading.get());
                if (step.action == NaturalVoiceMath.CoverAction.COVER) {
                    submitFallback(req, cancelled, fellBack, hasAudio, true);
                    return;
                }
                if (!hasAudio.get() || loading.get()) {
                    MAIN.postDelayed(this, 200L);
                }
            }
        };
        MAIN.postDelayed(coverTick, 200L);

        try {
            NaturalVoiceEngine.renderStreaming(
                req.ctx,
                req.text,
                req.rawVoice,
                req.rate,
                cancelled,
                new NaturalVoiceEngine.LoadListener() {
                    @Override
                    public void onLoadStart() {
                        loading.set(true);
                        RestAlertPlugin.emitVoiceLoading(true, !hasAudio.get());
                    }

                    @Override
                    public void onLoadEnd(boolean ok) {
                        loading.set(false);
                        loadEndedMs[0] = System.currentTimeMillis();
                        RestAlertPlugin.emitVoiceLoading(false, false);
                    }
                },
                (pcm16, trailingPauseMs, sentenceText) -> {
                    if (cancelled.get() || req.generation != GENERATION.get() || fellBack.get()) {
                        return false;
                    }
                    boolean started = playSegment(pcm16, trailingPauseMs, cancelled, req.generation, () -> {
                        hasAudio.set(true);
                        RestAlertPlugin.emitVoiceLoading(false, false);
                        emitSegmentLine(pcm16, req.text, trailingPauseMs > 0);
                    });
                    if (!started && !hasAudio.get()) {
                        return false;
                    }
                    return !cancelled.get() && req.generation == GENERATION.get();
                }
            );

            if (!hasAudio.get() && req.generation == GENERATION.get() && !cancelled.get()) {
                submitFallback(req, cancelled, fellBack, hasAudio, false);
            }
        } catch (Exception e) {
            if (!hasAudio.get() && req.generation == GENERATION.get() && !cancelled.get()) {
                submitFallback(req, cancelled, fellBack, hasAudio, false);
            }
        } finally {
            MAIN.removeCallbacks(coverTick);
            RestAlertPlugin.emitVoiceLoading(false, false);
            synchronized (LOCK) {
                if (activeCancelled == cancelled) {
                    activeCancelled = null;
                }
            }
        }

        // Gentle inter-line beat if another line is waiting right behind this one.
        boolean hasMore;
        synchronized (LOCK) {
            hasMore = !QUEUE.isEmpty();
        }
        if (hasMore && !cancelled.get() && req.generation == GENERATION.get()) {
            try {
                Thread.sleep(NaturalVoiceMath.SENTENCE_PAUSE_MS);
            } catch (InterruptedException ignored) {}
        }
    }

    private static void submitFallback(
        Request req,
        AtomicBoolean cancelled,
        AtomicBoolean fellBack,
        AtomicBoolean hasAudio,
        boolean fromTimeout
    ) {
        synchronized (LOCK) {
            if (req.generation != GENERATION.get() || hasAudio.get()) return;
            if (!fromTimeout && cancelled.get()) return;
            if (!fellBack.compareAndSet(false, true)) return;
            cancelled.set(true);
            RestAlertPlugin.emitVoiceLoading(false, false);
            emitCoverLine(req.text);
            SpeechCue.speak(req.ctx, req.text, req.lang, req.rate, req.pitch, req.fallbackVoice, false);
        }
    }

    private static boolean playSegment(
        short[] pcm16,
        int trailingPauseMs,
        AtomicBoolean cancelled,
        int generation,
        Runnable onStarted
    ) {
        if (pcm16 == null || pcm16.length == 0) return false;

        int pauseSamples = trailingPauseMs > 0 ? (trailingPauseMs * SAMPLE_RATE) / 1000 : 0;
        int totalSamples = pcm16.length + Math.max(pauseSamples, BT_TAIL_PAD_SAMPLES);
        short[] padded = new short[totalSamples];
        System.arraycopy(pcm16, 0, padded, 0, pcm16.length);

        boolean useStatic = totalSamples <= STATIC_BUFFER_MAX_SAMPLES;
        int minBytes = AudioTrack.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        );
        int byteLen = totalSamples * 2;
        int bufBytes = useStatic ? byteLen : Math.max(minBytes * 2, 8192);

        AudioFormat format = new AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build();

        AudioTrack track = null;
        boolean started = false;
        try {
            track = new AudioTrack.Builder()
                .setAudioAttributes(SpeechCue.ATTRS)
                .setAudioFormat(format)
                .setBufferSizeInBytes(bufBytes)
                .setTransferMode(useStatic ? AudioTrack.MODE_STATIC : AudioTrack.MODE_STREAM)
                .build();

            synchronized (LOCK) {
                if (cancelled.get() || generation != GENERATION.get()) {
                    track.release();
                    track = null;
                    return false;
                }
                activeTrack = track;
            }

            // Take the first samples before play(), so a dead track falls back to system speech.
            int offset = 0;
            int chunkSize = Math.max(1024, bufBytes / 4);
            int firstCount = useStatic ? padded.length : Math.min(chunkSize, padded.length);
            int first = track.write(padded, 0, firstCount);
            if (first <= 0) return false;
            offset = first;

            synchronized (LOCK) {
                if (cancelled.get() || generation != GENERATION.get()) {
                    if (activeTrack == track) activeTrack = null;
                    track.release();
                    track = null;
                    return false;
                }
                track.play();
                started = true;
                if (onStarted != null) onStarted.run();
            }

            if (useStatic) {
                long playMs = (totalSamples * 1000L) / SAMPLE_RATE;
                long deadline = System.currentTimeMillis() + playMs + 40L;
                while (System.currentTimeMillis() < deadline) {
                    if (cancelled.get() || generation != GENERATION.get()) break;
                    Thread.sleep(25L);
                }
            } else {
                while (offset < padded.length) {
                    if (cancelled.get() || generation != GENERATION.get()) break;
                    int count = Math.min(chunkSize, padded.length - offset);
                    int written = track.write(padded, offset, count);
                    if (written <= 0) break;
                    offset += written;
                }
                if (!cancelled.get() && generation == GENERATION.get()) {
                    long tailWaitMs = (pauseSamples * 1000L) / SAMPLE_RATE + 80L;
                    Thread.sleep(Math.min(1200L, tailWaitMs));
                }
            }
            return started;
        } catch (Throwable ignored) {
            return started;
        } finally {
            synchronized (LOCK) {
                if (activeTrack == track) {
                    activeTrack = null;
                }
            }
            stopTrackQuietly(track);
        }
    }

    private static void emitSegmentLine(short[] pcm16, String lineText, boolean moreComing) {
        try {
            double[] levels = NaturalVoiceMath.loudness(pcm16, SAMPLE_RATE, LOUDNESS_WINDOW_MS);
            JSONArray arr = new JSONArray();
            for (double v : levels) {
                arr.put(v);
            }
            long durationMs = (pcm16.length * 1000L) / SAMPLE_RATE;
            JSObject payload = new JSObject();
            payload.put("text", lineText != null ? lineText : "");
            payload.put("levels", arr);
            payload.put("ms", durationMs + (moreComing ? 1200L : 0L));
            RestAlertPlugin.emitVoiceLine(payload);
        } catch (Exception ignored) {}
    }

    private static void emitCoverLine(String lineText) {
        JSObject payload = new JSObject();
        payload.put("text", lineText != null ? lineText : "");
        payload.put("levels", new JSONArray());
        payload.put("ms", 0L);
        payload.put("cover", true);
        RestAlertPlugin.emitVoiceLine(payload);
    }

    private static void stopTrackQuietly(AudioTrack track) {
        if (track == null) return;
        try {
            if (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) {
                track.pause();
                track.flush();
            }
            track.stop();
        } catch (Exception ignored) {}
        try {
            track.release();
        } catch (Exception ignored) {}
    }

    private static void acquireFocus(Context ctx) {
        synchronized (LOCK) {
            if (activeAudioFocus != null) return;
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            activeAudioManager = am;
            activeAudioFocus = RestAlert.duck(am, SpeechCue.ATTRS);
        }
    }

    private static void releaseFocus() {
        synchronized (LOCK) {
            if (activeAudioManager != null && activeAudioFocus != null) {
                RestAlert.unduck(activeAudioManager, activeAudioFocus);
            }
            activeAudioFocus = null;
            activeAudioManager = null;
        }
    }
}
