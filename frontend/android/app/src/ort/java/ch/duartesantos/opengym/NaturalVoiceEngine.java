package ch.duartesantos.opengym;

import android.content.ComponentCallbacks2;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.nio.LongBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import ai.onnxruntime.NodeInfo;
import ai.onnxruntime.OnnxJavaType;
import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OnnxValue;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import ai.onnxruntime.TensorInfo;
import ch.duartesantos.opengym.voice.KokoroPhonemizer;
import ch.duartesantos.opengym.voice.NaturalVoiceMath;
import ch.duartesantos.opengym.voice.TextChunker;

/**
 * On-device Kokoro-82M (ONNX Runtime) TTS engine for 64-bit Android builds.
 * Loads quantized ONNX weights + Misaki/gym dictionaries, synthesizes
 * 24 kHz mono PCM sentence-by-sentence for low first-audio latency, and caches
 * rendered lines cleanly.
 */
final class NaturalVoiceEngine {
    static final String CACHE_REV = "s2";
    static final String DEFAULT_VOICE = "af_heart";
    private static final int STYLE_DIM = 256;
    private static final int STYLE_STEP_DIM = 256;
    private static final int LINE_CACHE_KEEP = 300;
    private static final long IDLE_UNLOAD_MS = 300_000L;

    private static final String[] MODEL_CANDIDATES = {
        "model_q8f16.onnx",
        "model_quantized.onnx",
        "model_fp16.onnx",
        "model.onnx"
    };

    interface LoadListener {
        void onLoadStart();
        void onLoadEnd(boolean ok);
    }

    interface SegmentConsumer {
        boolean onSegment(short[] pcm16, int trailingPauseMs, String sentenceText);
    }

    private static final class LoadedState {
        final File rootDir;
        volatile boolean british;
        final OrtEnvironment env;
        final OrtSession session;
        final KokoroPhonemizer phonemizer;
        final Map<String, float[]> voiceTables = new HashMap<>();
        final String tokensInputName;
        final boolean tokensInt32;
        final String styleInputName;
        final String speedInputName;
        final OnnxBartG2P bartG2P;
        int activeLeases = 0;
        boolean retired = false;
        private boolean closed = false;

        LoadedState(
            File rootDir,
            boolean british,
            OrtEnvironment env,
            OrtSession session,
            KokoroPhonemizer phonemizer,
            String tokensInputName,
            boolean tokensInt32,
            String styleInputName,
            String speedInputName,
            OnnxBartG2P bartG2P
        ) {
            this.rootDir = rootDir;
            this.british = british;
            this.env = env;
            this.session = session;
            this.phonemizer = phonemizer;
            this.tokensInputName = tokensInputName;
            this.tokensInt32 = tokensInt32;
            this.styleInputName = styleInputName;
            this.speedInputName = speedInputName;
            this.bartG2P = bartG2P;
        }

        void acquire() {
            activeLeases++;
        }

        void release() {
            boolean shouldClose;
            synchronized (MODEL_LOCK) {
                activeLeases--;
                shouldClose = retired && activeLeases <= 0;
            }
            if (shouldClose) {
                close();
            }
        }

        void retire() {
            retired = true;
            if (activeLeases <= 0) {
                close();
            }
        }

        synchronized void close() {
            if (closed) return;
            closed = true;
            try {
                session.close();
            } catch (Exception ignored) {}
            if (bartG2P != null) {
                bartG2P.close();
            }
        }
    }

    /** Optional neural BART G2P ONNX model for OOV words when bundled alongside Kokoro. */
    private static final class OnnxBartG2P implements KokoroPhonemizer.OovG2P {
        private final OrtEnvironment env;
        private final OrtSession encoder;
        private final OrtSession decoder;
        private final Map<String, Integer> encTokToId;
        private final Map<Integer, String> decIdToTok;
        private final int encBos;
        private final int encEos;
        private final int encUnk;
        private final int decBos;
        private final int decEos;

        private OnnxBartG2P(
            OrtEnvironment env,
            OrtSession encoder,
            OrtSession decoder,
            Map<String, Integer> encTokToId,
            Map<Integer, String> decIdToTok,
            int encBos,
            int encEos,
            int encUnk,
            int decBos,
            int decEos
        ) {
            this.env = env;
            this.encoder = encoder;
            this.decoder = decoder;
            this.encTokToId = encTokToId;
            this.decIdToTok = decIdToTok;
            this.encBos = encBos;
            this.encEos = encEos;
            this.encUnk = encUnk;
            this.decBos = decBos;
            this.decEos = decEos;
        }

        static OnnxBartG2P tryLoad(OrtEnvironment env, File dir) {
            File encFile = new File(dir, "g2p_encoder.onnx");
            File decFile = new File(dir, "g2p_decoder.onnx");
            File vocabFile = new File(dir, "g2p_vocab.json");
            if (!encFile.isFile() || !decFile.isFile() || !vocabFile.isFile()) return null;
            try {
                JSONObject vocab = new JSONObject(readUtf8(vocabFile));
                Map<String, Integer> encMap = new HashMap<>();
                JSONObject encObj = vocab.optJSONObject("enc_tok2id");
                if (encObj == null) encObj = vocab.optJSONObject("encoder_vocab");
                if (encObj != null) {
                    for (Iterator<String> it = encObj.keys(); it.hasNext(); ) {
                        String k = it.next();
                        encMap.put(k, encObj.getInt(k));
                    }
                }
                Map<Integer, String> decMap = new HashMap<>();
                JSONObject decObj = vocab.optJSONObject("dec_id2tok");
                if (decObj != null) {
                    for (Iterator<String> it = decObj.keys(); it.hasNext(); ) {
                        String k = it.next();
                        decMap.put(Integer.parseInt(k), decObj.getString(k));
                    }
                } else {
                    JSONObject decTokObj = vocab.optJSONObject("decoder_vocab");
                    if (decTokObj != null) {
                        for (Iterator<String> it = decTokObj.keys(); it.hasNext(); ) {
                            String k = it.next();
                            decMap.put(decTokObj.getInt(k), k);
                        }
                    }
                }
                if (encMap.isEmpty() || decMap.isEmpty()) return null;

                int encBos = encMap.getOrDefault("<s>", 0);
                int encEos = encMap.getOrDefault("</s>", 2);
                int encUnk = encMap.getOrDefault("<unk>", 3);
                int decBos = vocab.optInt("dec_bos", 2);
                int decEos = vocab.optInt("dec_eos", 2);

                OrtSession enc = null;
                try (OrtSession.SessionOptions opts = new OrtSession.SessionOptions()) {
                    opts.setIntraOpNumThreads(2);
                    enc = env.createSession(encFile.getAbsolutePath(), opts);
                    OrtSession dec = env.createSession(decFile.getAbsolutePath(), opts);
                    return new OnnxBartG2P(env, enc, dec, encMap, decMap, encBos, encEos, encUnk, decBos, decEos);
                } catch (Throwable inner) {
                    if (enc != null) {
                        try { enc.close(); } catch (Exception ignored) {}
                    }
                    return null;
                }
            } catch (Throwable ignored) {
                return null;
            }
        }

        @Override
        public String phonemize(String word) {
            if (word == null || word.isEmpty()) return null;
            String clean = word.toLowerCase(Locale.ROOT);
            int[] encIds = new int[clean.length() + 2];
            encIds[0] = encBos;
            for (int i = 0; i < clean.length(); i++) {
                String ch = String.valueOf(clean.charAt(i));
                encIds[i + 1] = encTokToId.getOrDefault(ch, encUnk);
            }
            encIds[clean.length() + 1] = encEos;

            long[] longEnc = new long[encIds.length];
            for (int i = 0; i < encIds.length; i++) longEnc[i] = encIds[i];

            try (OnnxTensor encTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(longEnc), new long[]{1, longEnc.length});
                 OrtSession.Result encRes = encoder.run(Collections.singletonMap(encoder.getInputNames().iterator().next(), encTensor))) {
                OnnxTensor hiddenTensor = (OnnxTensor) encRes.get(0);
                List<Integer> decIds = new ArrayList<>();
                decIds.add(decBos);
                StringBuilder ipa = new StringBuilder();
                int maxSteps = Math.min(48, clean.length() * 3 + 6);
                for (int step = 0; step < maxSteps; step++) {
                    long[] decArr = new long[decIds.size()];
                    for (int i = 0; i < decIds.size(); i++) decArr[i] = decIds.get(i);
                    try (OnnxTensor decTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(decArr), new long[]{1, decArr.length})) {
                        Map<String, OnnxTensor> inputs = new HashMap<>();
                        for (String name : decoder.getInputNames()) {
                            if (name.contains("encoder") || name.contains("hidden")) {
                                inputs.put(name, hiddenTensor);
                            } else if (name.contains("decoder") || name.contains("input_ids")) {
                                inputs.put(name, decTensor);
                            }
                        }
                        if (inputs.size() < 2) break;
                        try (OrtSession.Result decRes = decoder.run(inputs)) {
                            Object val = decRes.get(0).getValue();
                            float[][][] logits3 = (float[][][]) val;
                            float[] last = logits3[0][logits3[0].length - 1];
                            int bestId = 0;
                            float bestVal = Float.NEGATIVE_INFINITY;
                            for (int k = 0; k < last.length; k++) {
                                if (last[k] > bestVal) {
                                    bestVal = last[k];
                                    bestId = k;
                                }
                            }
                            if (bestId == decEos) break;
                            decIds.add(bestId);
                            String tok = decIdToTok.get(bestId);
                            if (tok != null && !tok.startsWith("<") && !tok.startsWith("[")) {
                                ipa.append(tok);
                            }
                        }
                    }
                }
                return ipa.length() > 0 ? ipa.toString() : null;
            } catch (Throwable ignored) {
                return null;
            }
        }

        void close() {
            try { encoder.close(); } catch (Exception ignored) {}
            try { decoder.close(); } catch (Exception ignored) {}
        }
    }

    private static final Object MODEL_LOCK = new Object();
    private static LoadedState state;
    private static boolean loadingInProgress = false;
    // Which load set the gate; only that load may clear it.
    private static long loadOwner = 0L;
    private static long loadSeq = 0L;
    private static long loadEpoch = 0L;
    private static final ExecutorService PREPARE_EXEC = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "NaturalVoicePrepare");
        t.setPriority(Thread.MIN_PRIORITY + 1);
        return t;
    });
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static final AtomicBoolean MEM_CALLBACK_REGISTERED = new AtomicBoolean(false);
    // Bumped by clearCache so a render that finishes after Remove cannot write its WAV back.
    private static final Object CACHE_LOCK = new Object();
    private static int cacheGen = 0;
    private static final AtomicInteger PREPARE_GEN = new AtomicInteger(0);
    private static volatile boolean speakingActive = false;

    private static final Runnable IDLE_UNLOAD = NaturalVoiceEngine::unload;

    private NaturalVoiceEngine() {}

    static boolean isSupported() {
        String[] abis = Build.SUPPORTED_64_BIT_ABIS;
        return abis != null && abis.length > 0;
    }

    static File downloadedDir(Context ctx) {
        return new File(new File(ctx.getFilesDir(), "NaturalVoice"), "kokoro-onnx");
    }

    static File debugDir(Context ctx) {
        if (!BuildConfig.DEBUG) return null;
        File ext = ctx.getExternalFilesDir(null);
        return ext != null ? new File(ext, "kokoro-onnx") : null;
    }

    static boolean isDebugModel(Context ctx) {
        if (!isSupported() || !BuildConfig.DEBUG) return false;
        File dbg = debugDir(ctx);
        return isValidModelDir(dbg, false);
    }

    static File modelRoot(Context ctx) {
        if (!isSupported()) return null;
        if (BuildConfig.DEBUG) {
            File dbg = debugDir(ctx);
            if (isValidModelDir(dbg, false)) return dbg;
        }
        File dl = downloadedDir(ctx);
        return isValidModelDir(dl, true) ? dl : null;
    }

    static boolean isValidModelDir(File dir, boolean requireCompleteMarker) {
        if (dir == null || !dir.isDirectory()) return false;
        if (requireCompleteMarker && !new File(dir, "complete.json").isFile()) return false;
        if (resolveModelFile(dir) == null) return false;
        return hasTokenizer(dir);
    }

    static File resolveModelFile(File dir) {
        if (dir == null) return null;
        for (String name : MODEL_CANDIDATES) {
            File f = new File(dir, name);
            if (f.isFile() && f.length() > 1024L) return f;
        }
        File onnxSub = new File(dir, "onnx");
        for (String name : MODEL_CANDIDATES) {
            File f = new File(onnxSub, name);
            if (f.isFile() && f.length() > 1024L) return f;
        }
        return null;
    }

    private static boolean hasTokenizer(File dir) {
        return new File(dir, "tokenizer.json").isFile()
            || new File(dir, "vocab_index.json").isFile()
            || new File(dir, "vocab.json").isFile();
    }

    static String resolveVoiceId(String rawVoice) {
        if (rawVoice == null) return DEFAULT_VOICE;
        String v = rawVoice.trim();
        if (v.startsWith("natural:")) v = v.substring("natural:".length()).trim();
        return v.isEmpty() ? DEFAULT_VOICE : v;
    }

    static boolean isBritishVoice(String voiceId) {
        return voiceId != null && voiceId.toLowerCase(Locale.ROOT).startsWith("b");
    }

    static boolean isLoaded() {
        synchronized (MODEL_LOCK) {
            return state != null;
        }
    }

    static void clearCache(Context ctx) {
        synchronized (CACHE_LOCK) {
            cacheGen++;
            File[] files = new File(ctx.getCacheDir(), "NaturalLines").listFiles();
            if (files != null) for (File f : files) f.delete();
            new File(ctx.getCacheDir(), "NaturalLines").delete();
        }
    }

    private static int cacheGen() {
        synchronized (CACHE_LOCK) {
            return cacheGen;
        }
    }

    static void setSpeakingActive(boolean active) {
        speakingActive = active;
        if (active) {
            PREPARE_GEN.incrementAndGet();
        }
    }

    static void unload() {
        MAIN_HANDLER.removeCallbacks(IDLE_UNLOAD);
        synchronized (MODEL_LOCK) {
            loadEpoch++;
            if (state != null) {
                state.retire();
                state = null;
            }
        }
    }

    private static void touchIdleTimer(Context ctx) {
        registerMemoryCallback(ctx);
        MAIN_HANDLER.removeCallbacks(IDLE_UNLOAD);
        MAIN_HANDLER.postDelayed(IDLE_UNLOAD, IDLE_UNLOAD_MS);
    }

    private static void registerMemoryCallback(Context ctx) {
        if (!MEM_CALLBACK_REGISTERED.compareAndSet(false, true)) return;
        Context app = ctx.getApplicationContext();
        app.registerComponentCallbacks(new ComponentCallbacks2() {
            @Override
            public void onTrimMemory(int level) {
                if (level >= TRIM_MEMORY_COMPLETE
                    || (level >= TRIM_MEMORY_RUNNING_LOW && level < TRIM_MEMORY_UI_HIDDEN)) {
                    unload();
                }
            }

            @Override
            public void onConfigurationChanged(Configuration newConfig) {}

            @Override
            public void onLowMemory() {
                unload();
            }
        });
    }

    private static LoadedState ensureLoaded(Context ctx, boolean british, LoadListener listener) throws Exception {
        File root = modelRoot(ctx);
        if (root == null) throw new IOException("Natural voice model files are not installed.");
        boolean startedLoad = false;
        long myEpoch;
        long myToken = 0L;
        try {
            synchronized (MODEL_LOCK) {
                while (loadingInProgress) {
                    if (!startedLoad && listener != null) {
                        startedLoad = true;
                        listener.onLoadStart();
                    }
                    MODEL_LOCK.wait();
                }
                if (state != null && state.rootDir.equals(root)) {
                    if (state.british != british) {
                        state.phonemizer.loadDictionaries(root, british);
                        state.british = british;
                    }
                    state.acquire();
                    touchIdleTimer(ctx);
                    if (startedLoad && listener != null) {
                        listener.onLoadEnd(true);
                    }
                    return state;
                }
                if (state != null) {
                    state.retire();
                    state = null;
                }
                loadingInProgress = true;
                myToken = ++loadSeq;
                loadOwner = myToken;
                myEpoch = loadEpoch;
            }

            if (!startedLoad && listener != null) {
                startedLoad = true;
                listener.onLoadStart();
            }

            LoadedState loaded = null;
            boolean transferred = false;
            try {
                loaded = loadEngine(ctx, root, british);
                synchronized (MODEL_LOCK) {
                    loadingInProgress = false;
                    loadOwner = 0L;
                    if (myEpoch != loadEpoch) {
                        MODEL_LOCK.notifyAll();
                        throw new IOException("Natural voice model was unloaded.");
                    }
                    if (state != null) {
                        state.retire();
                    }
                    state = loaded;
                    loaded.acquire();
                    touchIdleTimer(ctx);
                    transferred = true;
                    MODEL_LOCK.notifyAll();
                }
                if (startedLoad && listener != null) {
                    listener.onLoadEnd(true);
                }
                return loaded;
            } finally {
                if (!transferred) {
                    synchronized (MODEL_LOCK) {
                        if (loadingInProgress && loadOwner == myToken) {
                            loadingInProgress = false;
                            loadOwner = 0L;
                            MODEL_LOCK.notifyAll();
                        }
                    }
                    if (loaded != null) {
                        loaded.close();
                    }
                }
            }
        } catch (Exception e) {
            if (e instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            if (startedLoad && listener != null) {
                listener.onLoadEnd(false);
            }
            throw e;
        }
    }

    private static LoadedState loadEngine(Context ctx, File root, boolean british) throws Exception {
        File modelFile = resolveModelFile(root);
        if (modelFile == null) {
            throw new IOException("Missing ONNX model file in " + root.getPath());
        }
        OrtEnvironment env = OrtEnvironment.getEnvironment();
        OrtSession session = createSession(env, modelFile);
        OnnxBartG2P g2p = null;
        boolean transferred = false;
        try {
            KokoroPhonemizer phonemizer = KokoroPhonemizer.loadVocab(root);
            phonemizer.loadDictionaries(root, british);
            g2p = OnnxBartG2P.tryLoad(env, root);
            if (g2p != null) {
                phonemizer.setOovG2P(g2p);
            }
            phonemizer.setOovCacheFile(new File(ctx.getCacheDir(), "NaturalG2PCache.json"));

            String tokensName = null;
            boolean tokensInt32 = false;
            String styleName = null;
            String speedName = null;
            Map<String, NodeInfo> inputs = session.getInputInfo();
            for (Map.Entry<String, NodeInfo> entry : inputs.entrySet()) {
                String key = entry.getKey();
                String low = key.toLowerCase(Locale.ROOT);
                if (low.contains("input_ids") || low.contains("token")) {
                    tokensName = key;
                    if (entry.getValue().getInfo() instanceof TensorInfo) {
                        TensorInfo ti = (TensorInfo) entry.getValue().getInfo();
                        tokensInt32 = (ti.type == OnnxJavaType.INT32);
                    }
                } else if (low.contains("style") || low.contains("ref_s")) {
                    styleName = key;
                } else if (low.contains("speed")) {
                    speedName = key;
                }
            }
            if (tokensName == null) tokensName = "input_ids";
            if (styleName == null) styleName = "style";
            if (speedName == null) speedName = "speed";

            LoadedState loaded = new LoadedState(
                root,
                british,
                env,
                session,
                phonemizer,
                tokensName,
                tokensInt32,
                styleName,
                speedName,
                g2p
            );
            transferred = true;
            return loaded;
        } finally {
            if (!transferred) {
                if (g2p != null) g2p.close();
                try {
                    session.close();
                } catch (Exception ignored) {}
            }
        }
    }

    private static OrtSession createSession(OrtEnvironment env, File modelFile) throws Exception {
        int threads = Math.min(4, Math.max(2, Runtime.getRuntime().availableProcessors() / 2));
        try (OrtSession.SessionOptions opts = new OrtSession.SessionOptions()) {
            opts.setIntraOpNumThreads(threads);
            opts.setInterOpNumThreads(1);
            opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
            try {
                opts.addXnnpack(Collections.emptyMap());
            } catch (Throwable ignored) {
                // CPU EP fallback if XNNPACK is unavailable for this device or op set.
            }
            return env.createSession(modelFile.getAbsolutePath(), opts);
        } catch (Throwable firstErr) {
            try (OrtSession.SessionOptions fallbackOpts = new OrtSession.SessionOptions()) {
                fallbackOpts.setIntraOpNumThreads(threads);
                fallbackOpts.setInterOpNumThreads(1);
                fallbackOpts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.BASIC_OPT);
                return env.createSession(modelFile.getAbsolutePath(), fallbackOpts);
            }
        }
    }

    private static float[] getOrLoadVoiceTable(LoadedState s, String voiceId) throws IOException {
        synchronized (MODEL_LOCK) {
            float[] existing = s.voiceTables.get(voiceId);
            if (existing != null) return existing;
        }
        String[] candidates = {
            "voices/" + voiceId + ".bin",
            voiceId + ".bin",
            "voices/" + voiceId + ".json",
            voiceId + ".json",
            "voices/" + DEFAULT_VOICE + ".bin",
            DEFAULT_VOICE + ".bin",
            "voices/" + DEFAULT_VOICE + ".json",
            DEFAULT_VOICE + ".json"
        };
        float[] loaded = null;
        for (String rel : candidates) {
            File f = new File(s.rootDir, rel);
            if (f.isFile()) {
                loaded = rel.endsWith(".json") ? loadJsonVoiceTable(f) : loadBinaryVoiceTable(f);
                if (loaded != null && loaded.length >= STYLE_STEP_DIM) break;
            }
        }
        if (loaded == null || loaded.length < STYLE_STEP_DIM) {
            File bundle = new File(s.rootDir, "voices.json");
            if (bundle.isFile()) {
                loaded = loadCombinedJsonVoice(bundle, voiceId);
            }
        }
        if (loaded == null || loaded.length < STYLE_STEP_DIM) {
            throw new IOException("Missing voice embedding for " + voiceId);
        }
        synchronized (MODEL_LOCK) {
            s.voiceTables.put(voiceId, loaded);
        }
        return loaded;
    }

    private static float[] loadBinaryVoiceTable(File f) throws IOException {
        byte[] bytes = readBytes(f);
        int count = bytes.length / 4;
        if (count < STYLE_STEP_DIM) throw new IOException("Truncated voice .bin: " + f.getName());
        FloatBuffer fb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        float[] out = new float[count];
        fb.get(out);
        return out;
    }

    private static float[] loadJsonVoiceTable(File f) throws IOException {
        try {
            String raw = readUtf8(f);
            JSONArray outer = new JSONArray(raw);
            return flattenVoiceJsonArray(outer);
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Invalid voice JSON: " + f.getName(), e);
        }
    }

    private static float[] loadCombinedJsonVoice(File f, String voiceId) throws IOException {
        try {
            JSONObject obj = new JSONObject(readUtf8(f));
            JSONArray arr = obj.optJSONArray(voiceId);
            if (arr == null) arr = obj.optJSONArray(DEFAULT_VOICE);
            if (arr == null) return null;
            return flattenVoiceJsonArray(arr);
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Invalid voices.json", e);
        }
    }

    private static float[] flattenVoiceJsonArray(JSONArray outer) throws Exception {
        List<Float> list = new ArrayList<>();
        for (int i = 0; i < outer.length(); i++) {
            Object item = outer.get(i);
            if (item instanceof JSONArray) {
                JSONArray row = (JSONArray) item;
                if (row.length() > 0 && row.get(0) instanceof JSONArray) {
                    JSONArray inner = row.getJSONArray(0);
                    for (int k = 0; k < inner.length(); k++) {
                        list.add((float) inner.getDouble(k));
                    }
                } else {
                    for (int k = 0; k < row.length(); k++) {
                        list.add((float) row.getDouble(k));
                    }
                }
            } else if (item instanceof Number) {
                list.add(((Number) item).floatValue());
            }
        }
        float[] out = new float[list.size()];
        for (int i = 0; i < list.size(); i++) out[i] = list.get(i);
        return out;
    }

    private static File cacheFileFor(Context ctx, String speakable, String voiceId, float speed) {
        String cacheKey = NaturalVoiceMath.cacheKey(speakable, voiceId, speed, CACHE_REV);
        File cacheDir = new File(ctx.getCacheDir(), "NaturalLines");
        return new File(cacheDir, cacheKey + ".wav");
    }

    static boolean hasCachedLine(Context ctx, String rawText, String rawVoice, float rate) {
        if (ctx == null || rawText == null) return false;
        String voiceId = resolveVoiceId(rawVoice);
        boolean british = isBritishVoice(voiceId);
        float speed = Math.max(0.5f, Math.min(2.0f, rate <= 0 ? 1.0f : rate));
        String speakable = NaturalVoiceMath.speakable(rawText, british);
        if (speakable.isEmpty()) return false;
        return cacheFileFor(ctx, speakable, voiceId, speed).isFile();
    }

    static void renderStreaming(
        Context ctx,
        String rawText,
        String rawVoice,
        float rate,
        AtomicBoolean cancelled,
        LoadListener loadListener,
        SegmentConsumer consumer
    ) throws Exception {
        String voiceId = resolveVoiceId(rawVoice);
        boolean british = isBritishVoice(voiceId);
        float speed = Math.max(0.5f, Math.min(2.0f, rate <= 0 ? 1.0f : rate));
        String speakable = NaturalVoiceMath.speakable(rawText, british);
        if (speakable.isEmpty()) return;

        final int writeGen = cacheGen();
        File cacheDir = new File(ctx.getCacheDir(), "NaturalLines");
        File cacheFile = cacheFileFor(ctx, speakable, voiceId, speed);
        if (cacheFile.isFile()) {
            try {
                short[] cached = NaturalVoiceMath.decodeWav16Mono(cacheFile);
                if (cached.length > 0 && !cancelled.get()) {
                    consumer.onSegment(cached, 0, speakable);
                    return;
                }
            } catch (Exception ignored) {
                // Re-synthesize if cache file was corrupted.
            }
        }

        List<float[]> sentenceAudios = new ArrayList<>();
        List<String> spokenSentences = new ArrayList<>();
        LoadedState s = ensureLoaded(ctx, british, loadListener);
        try {
            float[] voiceTable = getOrLoadVoiceTable(s, voiceId);
            List<String> sentences = TextChunker.splitUnits(speakable, true);
            if (sentences.isEmpty()) sentences = Collections.singletonList(speakable);

            for (int i = 0; i < sentences.size(); i++) {
                if (cancelled.get()) return;
                String sent = sentences.get(i);
                float[] audio = synthesizeSentence(s, voiceTable, sent, speed, cancelled);
                if (cancelled.get()) return;
                if (audio.length == 0) continue;

                sentenceAudios.add(audio);
                spokenSentences.add(sent);

                boolean isLast = (i == sentences.size() - 1);
                int pauseMs = isLast ? 0 : NaturalVoiceMath.pauseMsAfter(sent);
                short[] pcm16 = NaturalVoiceMath.floatToPcm16(audio);
                if (!consumer.onSegment(pcm16, pauseMs, sent)) {
                    return;
                }
            }
        } finally {
            s.release();
        }

        if (!cancelled.get() && !sentenceAudios.isEmpty()) {
            float[] joined = NaturalVoiceMath.joinSentences(sentenceAudios, spokenSentences, NaturalVoiceMath.SAMPLE_RATE);
            writeCacheWav(writeGen, cacheDir, cacheFile, joined);
        }
    }

    static void prepare(Context ctx, List<String> texts, String rawVoice, float rate) {
        if (!isSupported() || texts == null || texts.isEmpty() || modelRoot(ctx) == null) return;
        final int gen = PREPARE_GEN.get();
        final String voiceId = resolveVoiceId(rawVoice);
        final float speed = Math.max(0.5f, Math.min(2.0f, rate <= 0 ? 1.0f : rate));
        final List<String> copy = new ArrayList<>(texts);
        final Context appCtx = ctx.getApplicationContext();

        PREPARE_EXEC.execute(() -> {
            if (gen != PREPARE_GEN.get() || speakingActive) return;
            final int writeGen = cacheGen();
            boolean british = isBritishVoice(voiceId);
            File cacheDir = new File(appCtx.getCacheDir(), "NaturalLines");
            AtomicBoolean cancelled = new AtomicBoolean(false);
            try {
                for (String raw : copy) {
                    if (gen != PREPARE_GEN.get() || speakingActive) return;
                    String speakable = NaturalVoiceMath.speakable(raw, british);
                    if (speakable.isEmpty()) continue;
                    String key = NaturalVoiceMath.cacheKey(speakable, voiceId, speed, CACHE_REV);
                    File cacheFile = new File(cacheDir, key + ".wav");
                    if (cacheFile.isFile()) continue;

                    List<float[]> parts = new ArrayList<>();
                    List<String> kept = new ArrayList<>();
                    LoadedState s = ensureLoaded(appCtx, british, null);
                    try {
                        float[] table = getOrLoadVoiceTable(s, voiceId);
                        if (gen != PREPARE_GEN.get() || speakingActive) return;
                        if (s.british != british) return;

                        List<String> sentences = TextChunker.splitUnits(speakable, true);
                        if (sentences.isEmpty()) sentences = Collections.singletonList(speakable);
                        for (String sent : sentences) {
                            if (gen != PREPARE_GEN.get() || speakingActive) {
                                cancelled.set(true);
                                return;
                            }
                            float[] audio = synthesizeSentence(s, table, sent, speed, cancelled);
                            // A cue in the other accent reloaded the shared dictionaries mid-render.
                            if (s.british != british) {
                                cancelled.set(true);
                                return;
                            }
                            if (audio.length > 0) {
                                parts.add(audio);
                                kept.add(sent);
                            }
                        }
                    } finally {
                        s.release();
                    }
                    if (!parts.isEmpty() && !cancelled.get() && gen == PREPARE_GEN.get() && !speakingActive) {
                        float[] joined = NaturalVoiceMath.joinSentences(parts, kept, NaturalVoiceMath.SAMPLE_RATE);
                        writeCacheWav(writeGen, cacheDir, cacheFile, joined);
                    }
                }
            } catch (Exception ignored) {}
        });
    }

    private static float[] synthesizeSentence(
        LoadedState s,
        float[] voiceTable,
        String sentence,
        float speed,
        AtomicBoolean cancelled
    ) throws Exception {
        List<String> chunks = TextChunker.chunk(
            sentence,
            str -> s.phonemizer.tokenize(str, 510).length,
            220,
            320,
            48
        );
        if (chunks.isEmpty()) return new float[0];
        if (chunks.size() == 1) {
            return runChunk(s, voiceTable, chunks.get(0), speed);
        }
        List<float[]> parts = new ArrayList<>(chunks.size());
        int totalLen = 0;
        int pauseSamples = (int) (0.14 * NaturalVoiceMath.SAMPLE_RATE);
        for (int i = 0; i < chunks.size(); i++) {
            if (cancelled.get()) return new float[0];
            float[] part = runChunk(s, voiceTable, chunks.get(i), speed);
            if (part.length == 0) continue;
            if (!parts.isEmpty()) totalLen += pauseSamples;
            parts.add(part);
            totalLen += part.length;
        }
        if (parts.isEmpty()) return new float[0];
        float[] merged = new float[totalLen];
        int offset = 0;
        for (int i = 0; i < parts.size(); i++) {
            if (i > 0) offset += pauseSamples;
            float[] p = parts.get(i);
            System.arraycopy(p, 0, merged, offset, p.length);
            offset += p.length;
        }
        return merged;
    }

    private static float[] runChunk(
        LoadedState s,
        float[] voiceTable,
        String text,
        float speed
    ) throws Exception {
        int[] tokenIds = s.phonemizer.tokenize(text, 510);
        if (tokenIds.length <= 2) return new float[0];
        int phonemeCount = Math.max(0, tokenIds.length - 2);
        float[] style = NaturalVoiceMath.styleRow(voiceTable, STYLE_DIM, phonemeCount);

        Map<String, OnnxTensor> inputs = new HashMap<>();
        OnnxTensor tokenTensor = null;
        OnnxTensor styleTensor = null;
        OnnxTensor speedTensor = null;
        try {
            if (s.tokensInt32) {
                tokenTensor = OnnxTensor.createTensor(s.env, IntBuffer.wrap(tokenIds), new long[]{1, tokenIds.length});
            } else {
                long[] longIds = new long[tokenIds.length];
                for (int i = 0; i < tokenIds.length; i++) longIds[i] = tokenIds[i];
                tokenTensor = OnnxTensor.createTensor(s.env, LongBuffer.wrap(longIds), new long[]{1, longIds.length});
            }
            inputs.put(s.tokensInputName, tokenTensor);

            styleTensor = OnnxTensor.createTensor(s.env, FloatBuffer.wrap(style), new long[]{1, STYLE_DIM});
            inputs.put(s.styleInputName, styleTensor);

            speedTensor = OnnxTensor.createTensor(s.env, FloatBuffer.wrap(new float[]{speed}), new long[]{1});
            inputs.put(s.speedInputName, speedTensor);

            try (OrtSession.Result res = s.session.run(inputs)) {
                OnnxValue val = res.get(0);
                float[] raw = extractAudio1D(val.getValue());
                if (raw.length == 0) return raw;
                NaturalVoiceMath.fadeIn(raw, NaturalVoiceMath.SAMPLE_RATE * 6 / 1000);
                return NaturalVoiceMath.trimTrailingArtifacts(raw, NaturalVoiceMath.SAMPLE_RATE);
            }
        } finally {
            if (tokenTensor != null) try { tokenTensor.close(); } catch (Exception ignored) {}
            if (styleTensor != null) try { styleTensor.close(); } catch (Exception ignored) {}
            if (speedTensor != null) try { speedTensor.close(); } catch (Exception ignored) {}
        }
    }

    private static float[] extractAudio1D(Object val) {
        if (val instanceof float[]) return (float[]) val;
        if (val instanceof float[][]) {
            float[][] m = (float[][]) val;
            return m.length > 0 ? m[0] : new float[0];
        }
        return new float[0];
    }

    private static void writeCacheWav(int writeGen, File cacheDir, File cacheFile, float[] samples) {
        synchronized (CACHE_LOCK) {
            if (writeGen != cacheGen) return;
            writeCacheWavLocked(cacheDir, cacheFile, samples);
        }
    }

    private static void writeCacheWavLocked(File cacheDir, File cacheFile, float[] samples) {
        try {
            if (!cacheDir.exists() && !cacheDir.mkdirs()) return;
            File tmp = new File(cacheDir, cacheFile.getName() + ".tmp");
            byte[] wav = NaturalVoiceMath.encodeWav16Mono(samples, NaturalVoiceMath.SAMPLE_RATE);
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(tmp)) {
                out.write(wav);
            }
            if (cacheFile.exists()) cacheFile.delete();
            tmp.renameTo(cacheFile);
            File[] files = cacheDir.listFiles((dir, name) -> name.endsWith(".wav"));
            if (files != null && files.length > LINE_CACHE_KEEP) {
                List<NaturalVoiceMath.FileAge> meta = new ArrayList<>(files.length);
                for (File f : files) {
                    meta.add(new NaturalVoiceMath.FileAge(f.getName(), (double) f.lastModified()));
                }
                for (String drop : NaturalVoiceMath.prune(meta, LINE_CACHE_KEEP)) {
                    new File(cacheDir, drop).delete();
                }
            }
        } catch (Exception ignored) {}
    }

    private static byte[] readBytes(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private static String readUtf8(File f) throws IOException {
        return new String(readBytes(f), StandardCharsets.UTF_8);
    }
}
