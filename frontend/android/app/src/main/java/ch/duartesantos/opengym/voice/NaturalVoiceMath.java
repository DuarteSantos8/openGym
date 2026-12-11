package ch.duartesantos.opengym.voice;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure-Java rules for Natural Voice (mirrors CueAudioCore/NaturalVoiceMath.swift):
 * cache keys, gym shorthand & number expansion, Hann fades, RMS polish, length-matched
 * style row slicing, loudness curves for VoiceOrb, WAV I/O, and cover fallback state.
 */
public final class NaturalVoiceMath {
    public static final int SAMPLE_RATE = 24000;
    public static final int GAP_MS = 80;
    public static final int SENTENCE_PAUSE_MS = 300;
    public static final double FALL_BACK_SEC = 2.0;
    public static final double PATIENT_FALL_BACK_SEC = 15.0;
    public static final double FIRST_LOAD_CAP_SEC = 90.0;

    private static final Pattern P_RM = Pattern.compile("(?i)\\b(\\d+)\\s*rm\\b");
    private static final Pattern P_BY = Pattern.compile("(?i)\\b(\\d+(?:\\.\\d+)?)\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)\\b");
    private static final Pattern P_RANGE = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*[-–]\\s*(\\d+(?:\\.\\d+)?)\\b");
    private static final Pattern P_PCT = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*%");
    private static final Pattern P_KG = Pattern.compile("(?i)\\b(\\d+(?:\\.\\d+)?)\\s*kg\\b");
    private static final Pattern P_LB = Pattern.compile("(?i)\\b(\\d+(?:\\.\\d+)?)\\s*lbs?\\b");
    private static final Pattern P_SEC = Pattern.compile("(?i)\\b(\\d+)\\s*secs?\\b");
    private static final Pattern P_MIN = Pattern.compile("(?i)\\b(\\d+)\\s*mins?\\b");
    private static final Pattern P_PLUS = Pattern.compile("\\+(\\d+(?:\\.\\d+)?)\\b");
    private static final Pattern P_MINUS = Pattern.compile("(?:^|(?<=[\\s(]))[-−](\\d+(?:\\.\\d+)?)\\b");
    private static final Pattern P_ORD = Pattern.compile("(?i)\\b(\\d+)(?:st|nd|rd|th)\\b");
    private static final Pattern P_NUM = Pattern.compile("\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?");

    private static final String[] ONES = {
        "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
        "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"
    };
    private static final String[] TENS = {
        "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"
    };
    private static final String[] ORD_ONES = {
        "", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth",
        "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth"
    };
    private static final String[] ORD_TENS = {
        "", "", "twentieth", "thirtieth", "fortieth", "fiftieth", "sixtieth", "seventieth", "eightieth", "ninetieth"
    };

    public enum CoverAction { NONE, COVER, WAIT }

    public static final class CoverStep {
        public final CoverAction action;
        public final double waitSeconds;

        public CoverStep(CoverAction action, double waitSeconds) {
            this.action = action;
            this.waitSeconds = waitSeconds;
        }
    }

    public static final class FileAge {
        public final String name;
        public final double modified;

        public FileAge(String name, double modified) {
            this.name = name;
            this.modified = modified;
        }
    }

    private NaturalVoiceMath() { }

    public static String cacheKey(String text, String voice, double speed, String revision) {
        String raw = String.join("\u001F",
                text == null ? "" : text,
                voice == null ? "" : voice,
                String.format(Locale.US, "%.2f", speed),
                revision == null ? "" : revision);
        return sha256Hex(raw.getBytes(StandardCharsets.UTF_8));
    }

    public static String speakable(String text, boolean british) {
        if (text == null || text.isEmpty()) return "";
        String out = text
                .replace('\u2019', '\'')
                .replace('\u2018', '\'')
                .replace('\u201B', '\'')
                .replace('\u02BC', '\'');

        out = replaceRegex(out, P_RM, m -> m.group(1) + " rep max");
        out = replaceRegex(out, P_BY, m -> m.group(1) + " by " + m.group(2));
        out = replaceRegex(out, P_RANGE, m -> m.group(1) + " to " + m.group(2));
        out = replaceRegex(out, P_PCT, m -> m.group(1) + " percent");
        out = replaceRegex(out, P_KG, m -> {
            double v = safeDouble(m.group(1), 0);
            return m.group(1) + (v == 1.0 ? " kilo" : " kilos");
        });
        out = replaceRegex(out, P_LB, m -> {
            double v = safeDouble(m.group(1), 0);
            return m.group(1) + (v == 1.0 ? " pound" : " pounds");
        });
        out = replaceRegex(out, P_SEC, m -> {
            long v = safeLong(m.group(1), 0);
            return m.group(1) + (v == 1L ? " second" : " seconds");
        });
        out = replaceRegex(out, P_MIN, m -> {
            long v = safeLong(m.group(1), 0);
            return m.group(1) + (v == 1L ? " minute" : " minutes");
        });
        out = replaceRegex(out, P_PLUS, m -> "plus " + m.group(1));
        out = replaceRegex(out, P_MINUS, m -> "minus " + m.group(1));
        out = replaceRegex(out, P_ORD, m -> {
            long n = safeLong(m.group(1), -1);
            return n >= 0 ? englishOrdinal(n, british) : null;
        });
        out = replaceRegex(out, P_NUM, m -> spellOutRawNumber(m.group(0), british));
        return out;
    }

    static String spellOutRawNumber(String raw, boolean british) {
        if (raw == null || raw.isEmpty()) return null;
        String clean = raw.replace(",", "");
        int dot = clean.indexOf('.');
        String intPartStr = dot >= 0 ? clean.substring(0, dot) : clean;
        String fracPartStr = dot >= 0 ? clean.substring(dot + 1) : null;
        long intVal = safeLong(intPartStr, -1);
        if (intVal < 0) return null;
        StringBuilder sb = new StringBuilder(spellOutInteger(intVal, british));
        if (fracPartStr != null && !fracPartStr.isEmpty()) {
            sb.append(" point");
            for (int i = 0; i < fracPartStr.length(); i++) {
                char ch = fracPartStr.charAt(i);
                if (ch >= '0' && ch <= '9') {
                    sb.append(' ').append(ONES[ch - '0']);
                }
            }
        }
        return sb.toString();
    }

    static String spellOutInteger(long n, boolean british) {
        if (n < 0) return "minus " + spellOutInteger(-n, british);
        if (n < 20) return ONES[(int) n];
        if (n < 100) {
            int t = (int) (n / 10);
            int u = (int) (n % 10);
            return u == 0 ? TENS[t] : TENS[t] + " " + ONES[u];
        }
        if (n < 1000) {
            int h = (int) (n / 100);
            long rem = n % 100;
            if (rem == 0) return ONES[h] + " hundred";
            return ONES[h] + (british ? " hundred and " : " hundred ") + spellOutInteger(rem, british);
        }
        String[] scales = {"", "thousand", "million", "billion"};
        long[] divs = {1L, 1_000L, 1_000_000L, 1_000_000_000L};
        for (int s = scales.length - 1; s >= 1; s--) {
            if (n >= divs[s]) {
                long q = n / divs[s];
                long rem = n % divs[s];
                String head = spellOutInteger(q, british) + " " + scales[s];
                if (rem == 0) return head;
                if (british && rem < 100) return head + " and " + spellOutInteger(rem, true);
                return head + " " + spellOutInteger(rem, british);
            }
        }
        return Long.toString(n);
    }

    static String englishOrdinal(long n, boolean british) {
        if (n >= 1 && n < 20) return ORD_ONES[(int) n];
        if (n >= 20 && n < 100) {
            int t = (int) (n / 10);
            int u = (int) (n % 10);
            if (u == 0) return ORD_TENS[t];
            return TENS[t] + " " + ORD_ONES[u];
        }
        return spellOutInteger(n, british);
    }

    private static String replaceRegex(String input, Pattern pattern, Function<Matcher, String> fn) {
        Matcher m = pattern.matcher(input);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String rep = fn.apply(m);
            if (rep != null) {
                m.appendReplacement(sb, Matcher.quoteReplacement(rep));
            }
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static double safeDouble(String s, double def) {
        try { return Double.parseDouble(s); } catch (Exception e) { return def; }
    }

    private static long safeLong(String s, long def) {
        try { return Long.parseLong(s); } catch (Exception e) { return def; }
    }

    public static void fadeIn(float[] samples, int count) {
        if (samples == null) return;
        int n = Math.min(samples.length, count);
        if (n < 2) return;
        double denom = n - 1;
        for (int i = 0; i < n; i++) {
            float gain = (float) (0.5 * (1.0 - Math.cos(Math.PI * i / denom)));
            samples[i] *= gain;
        }
    }

    public static void fadeOut(float[] samples, int count) {
        if (samples == null) return;
        int n = Math.min(samples.length, count);
        if (n < 2) return;
        int start = samples.length - n;
        double denom = n - 1;
        for (int i = 0; i < n; i++) {
            float gain = (float) (0.5 * (1.0 + Math.cos(Math.PI * i / denom)));
            samples[start + i] *= gain;
        }
    }

    public static float[] trimTrailingArtifacts(float[] audio, int rate) {
        if (audio == null || audio.length == 0) return new float[0];
        int win = Math.max(1, (int) (0.050 * rate));
        float silenceRms = 0.015f;
        int speechEnd = audio.length;
        int i = audio.length - win;
        int hop = Math.max(1, win / 2);
        while (i > 0) {
            double sumSq = 0;
            for (int j = 0; j < win; j++) {
                float v = audio[i + j];
                sumSq += v * v;
            }
            float rms = (float) Math.sqrt(sumSq / win);
            if (rms > silenceRms) {
                speechEnd = i + win;
                break;
            }
            i -= hop;
        }
        float[] trimmed = new float[speechEnd];
        System.arraycopy(audio, 0, trimmed, 0, speechEnd);
        fadeOut(trimmed, rate * 12 / 1000);
        return polishAudio(trimmed, rate, 0.125f, 2.4f);
    }

    public static float[] polishAudio(float[] samples, int rate, float targetRms, float maxGain) {
        if (samples == null || samples.length == 0) return new float[0];
        int win = Math.max(1, rate / 20);
        double activeSqSum = 0;
        int activeCount = 0;
        double totalSqSum = 0;
        for (int i = 0; i < samples.length; i += win) {
            int end = Math.min(i + win, samples.length);
            double sq = 0;
            for (int j = i; j < end; j++) {
                double v = samples[j];
                sq += v * v;
            }
            totalSqSum += sq;
            double wRms = Math.sqrt(sq / (end - i));
            if (wRms > 0.015) {
                activeSqSum += sq;
                activeCount += (end - i);
            }
        }
        float rms = activeCount > 0
                ? (float) Math.sqrt(activeSqSum / activeCount)
                : (float) Math.sqrt(totalSqSum / samples.length);
        float gain = rms > 1e-4f ? Math.min(maxGain, Math.max(0.5f, targetRms / rms)) : 1.0f;
        float knee = 0.92f;
        float headroom = 0.075f;
        float[] out = new float[samples.length];
        for (int i = 0; i < samples.length; i++) {
            float v = samples[i] * gain;
            float a = Math.abs(v);
            if (a <= knee) {
                out[i] = v;
            } else {
                float shaped = (float) (knee + headroom * Math.tanh((a - knee) / headroom));
                out[i] = v >= 0 ? shaped : -shaped;
            }
        }
        return out;
    }

    public static float[] styleRow(float[] table, int styleDim, int phonemeTokens) {
        if (table == null || styleDim <= 0 || table.length < styleDim) return table == null ? new float[0] : table;
        int rows = table.length / styleDim;
        int idx = Math.min(rows - 1, Math.max(0, phonemeTokens - 1));
        float[] row = new float[styleDim];
        System.arraycopy(table, idx * styleDim, row, 0, styleDim);
        return row;
    }

    public static int gapSamples(int rate) {
        return rate * GAP_MS / 1000;
    }

    public static int pauseMsAfter(String sentence) {
        if (sentence == null) return SENTENCE_PAUSE_MS;
        String trimmed = sentence.trim();
        while (!trimmed.isEmpty()) {
            char c = trimmed.charAt(trimmed.length() - 1);
            if (c == '"' || c == '\'' || c == '\u201D' || c == '\u2019' || c == ')' || Character.isWhitespace(c)) {
                trimmed = trimmed.substring(0, trimmed.length() - 1);
            } else {
                break;
            }
        }
        if (trimmed.endsWith("!")) return 220;
        if (trimmed.endsWith("?")) return 270;
        if (trimmed.endsWith("\u2026") || trimmed.endsWith("...") || trimmed.endsWith(":") || trimmed.endsWith(";")) return 360;
        return SENTENCE_PAUSE_MS;
    }

    public static float[] joinSentences(List<float[]> parts, List<String> sentences, int rate) {
        if (parts == null || parts.isEmpty()) return new float[0];
        List<float[]> chunks = new ArrayList<>();
        int totalLen = 0;
        String prevSentence = null;
        for (int i = 0; i < parts.size(); i++) {
            float[] part = parts.get(i);
            if (part == null || part.length == 0) continue;
            if (prevSentence != null) {
                int pauseSamples = Math.max(0, rate * pauseMsAfter(prevSentence) / 1000);
                if (pauseSamples > 0) {
                    chunks.add(new float[pauseSamples]);
                    totalLen += pauseSamples;
                }
            }
            chunks.add(part);
            totalLen += part.length;
            prevSentence = (sentences != null && i < sentences.size()) ? sentences.get(i) : "";
        }
        float[] out = new float[totalLen];
        int at = 0;
        for (float[] c : chunks) {
            System.arraycopy(c, 0, out, at, c.length);
            at += c.length;
        }
        return out;
    }

    public static List<String> prune(List<FileAge> files, int keep) {
        if (files == null || files.size() <= keep) return Collections.emptyList();
        List<FileAge> sorted = new ArrayList<>(files);
        sorted.sort(Comparator.comparingDouble(f -> f.modified));
        int drop = Math.max(0, sorted.size() - keep);
        List<String> out = new ArrayList<>(drop);
        for (int i = 0; i < drop; i++) out.add(sorted.get(i).name);
        return out;
    }

    public static boolean shouldFallBack(double waited, boolean hasAudio, boolean failed) {
        return !hasAudio && (failed || waited >= FALL_BACK_SEC);
    }

    public static boolean windowPassed(double age, boolean patient) {
        return age > (patient ? PATIENT_FALL_BACK_SEC : FALL_BACK_SEC);
    }

    public static CoverStep coverStep(boolean loading, double sinceAsked, Double sinceLoadEnded, boolean hasAudio, boolean patient) {
        if (hasAudio) return new CoverStep(CoverAction.NONE, 0);
        if (loading) {
            return sinceAsked >= FIRST_LOAD_CAP_SEC
                    ? new CoverStep(CoverAction.COVER, 0)
                    : new CoverStep(CoverAction.WAIT, 1.0);
        }
        double elapsed = sinceLoadEnded != null ? sinceLoadEnded : sinceAsked;
        double left = (patient ? PATIENT_FALL_BACK_SEC : FALL_BACK_SEC) - elapsed;
        return left <= 0 ? new CoverStep(CoverAction.COVER, 0) : new CoverStep(CoverAction.WAIT, left);
    }

    public static boolean isCompleteCopy(Map<String, Long> expected, Map<String, Long> found) {
        if (expected == null || found == null) return false;
        for (Map.Entry<String, Long> e : expected.entrySet()) {
            Long got = found.get(e.getKey());
            if (got == null || !got.equals(e.getValue())) return false;
        }
        return true;
    }

    public static double[] loudness(short[] samples, int rate, int windowMs) {
        if (samples == null || samples.length == 0) return new double[0];
        int n = Math.max(1, rate * windowMs / 1000);
        int count = (samples.length + n - 1) / n;
        double[] rms = new double[count];
        double peak = 0;
        for (int w = 0; w < count; w++) {
            int start = w * n;
            int end = Math.min(start + n, samples.length);
            double sumSq = 0;
            for (int i = start; i < end; i++) {
                double f = samples[i] / 32768.0;
                sumSq += f * f;
            }
            double val = Math.sqrt(sumSq / (end - start));
            rms[w] = val;
            if (val > peak) peak = val;
        }
        double gain = peak > 0 ? Math.min(0.9 / peak, 8.0) : 0.0;
        double[] out = new double[count];
        for (int i = 0; i < count; i++) {
            out[i] = Math.round(Math.min(1.0, rms[i] * gain) * 100.0) / 100.0;
        }
        return out;
    }

    public static short[] floatToPcm16(float[] samples) {
        if (samples == null) return new short[0];
        short[] pcm = new short[samples.length];
        for (int i = 0; i < samples.length; i++) {
            float c = Math.max(-1f, Math.min(1f, samples[i]));
            pcm[i] = (short) Math.round(c * 32767f);
        }
        return pcm;
    }

    public static byte[] encodeWav16Mono(float[] samples, int rate) {
        short[] pcm = floatToPcm16(samples);
        int dataBytes = pcm.length * 2;
        byte[] out = new byte[44 + dataBytes];
        writeAscii(out, 0, "RIFF");
        writeLe32(out, 4, 36 + dataBytes);
        writeAscii(out, 8, "WAVEfmt ");
        writeLe32(out, 16, 16);
        writeLe16(out, 20, 1);
        writeLe16(out, 22, 1);
        writeLe32(out, 24, rate);
        writeLe32(out, 28, rate * 2);
        writeLe16(out, 32, 2);
        writeLe16(out, 34, 16);
        writeAscii(out, 36, "data");
        writeLe32(out, 40, dataBytes);
        int pos = 44;
        for (short s : pcm) {
            out[pos++] = (byte) (s & 0xff);
            out[pos++] = (byte) ((s >>> 8) & 0xff);
        }
        return out;
    }

    public static short[] decodeWav16Mono(File wavFile) {
        if (wavFile == null || !wavFile.isFile()) return new short[0];
        try (FileInputStream in = new FileInputStream(wavFile)) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] tmp = new byte[8192];
            int r;
            while ((r = in.read(tmp)) > 0) buf.write(tmp, 0, r);
            byte[] b = buf.toByteArray();
            if (b.length < 12 || !isAscii(b, 0, "RIFF") || !isAscii(b, 8, "WAVE")) return new short[0];
            int at = 12;
            while (at + 8 <= b.length) {
                int size = readLe32(b, at + 4);
                if (size < 0) break;
                if (isAscii(b, at, "data")) {
                    int start = at + 8;
                    int end = Math.min(start + size, b.length);
                    int count = Math.max(0, (end - start) / 2);
                    short[] out = new short[count];
                    for (int i = 0; i < count; i++) {
                        int lo = b[start + i * 2] & 0xff;
                        int hi = b[start + i * 2 + 1];
                        out[i] = (short) ((hi << 8) | lo);
                    }
                    return out;
                }
                at += 8 + size + (size & 1);
            }
        } catch (IOException ignored) {
            return new short[0];
        }
        return new short[0];
    }

    public static String sha256Hex(File file) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (FileInputStream in = new FileInputStream(file)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            }
            return toHex(md.digest());
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(e);
        }
    }

    public static String sha256Hex(byte[] bytes) {
        try {
            return toHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static String toHex(byte[] digest) {
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) sb.append(String.format(Locale.US, "%02x", b & 0xff));
        return sb.toString();
    }

    private static void writeAscii(byte[] dst, int at, String s) {
        for (int i = 0; i < s.length(); i++) dst[at + i] = (byte) s.charAt(i);
    }

    private static boolean isAscii(byte[] b, int at, String s) {
        if (at + s.length() > b.length) return false;
        for (int i = 0; i < s.length(); i++) if (b[at + i] != (byte) s.charAt(i)) return false;
        return true;
    }

    private static void writeLe32(byte[] dst, int at, int v) {
        dst[at] = (byte) (v & 0xff);
        dst[at + 1] = (byte) ((v >>> 8) & 0xff);
        dst[at + 2] = (byte) ((v >>> 16) & 0xff);
        dst[at + 3] = (byte) ((v >>> 24) & 0xff);
    }

    private static void writeLe16(byte[] dst, int at, int v) {
        dst[at] = (byte) (v & 0xff);
        dst[at + 1] = (byte) ((v >>> 8) & 0xff);
    }

    private static int readLe32(byte[] b, int at) {
        return (b[at] & 0xff)
                | ((b[at + 1] & 0xff) << 8)
                | ((b[at + 2] & 0xff) << 16)
                | ((b[at + 3] & 0xff) << 24);
    }
}
