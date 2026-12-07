package ch.duartesantos.opengym.voice;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;

public class NaturalVoiceMathTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void cacheKeyVariesWithVoiceSpeedAndRevision() {
        String k1 = NaturalVoiceMath.cacheKey("Three sets", "af_heart", 1.0, "s2");
        String k2 = NaturalVoiceMath.cacheKey("Three sets", "af_heart", 1.15, "s2");
        String k3 = NaturalVoiceMath.cacheKey("Three sets", "bm_george", 1.0, "s2");
        String k4 = NaturalVoiceMath.cacheKey("Three sets", "af_heart", 1.0, "s1");

        assertEquals(64, k1.length());
        assertNotEquals(k1, k2);
        assertNotEquals(k1, k3);
        assertNotEquals(k1, k4);
    }

    @Test
    public void speakableExpandsGymShorthandAndBritishHundreds() {
        String us = NaturalVoiceMath.speakable("Don\u2019t skip 1RM at 85%: 3x8 at +2.5kg, 1st set", false);
        assertTrue(us.contains("Don't"));
        assertTrue(us.contains("one rep max"));
        assertTrue(us.contains("eighty five percent"));
        assertTrue(us.contains("three by eight"));
        assertTrue(us.contains("plus two point five kilos"));
        assertTrue(us.contains("first set"));

        String gb = NaturalVoiceMath.speakable("Hit 120kg on 8-10 reps", true);
        assertTrue(gb.contains("one hundred and twenty kilos"));
        assertTrue(gb.contains("eight to ten reps"));
    }

    @Test
    public void styleRowSlicesLengthMatchedEmbedding() {
        float[] table = new float[510 * 256];
        for (int row = 0; row < 510; row++) {
            for (int c = 0; c < 256; c++) {
                table[row * 256 + c] = row + (c * 0.001f);
            }
        }

        float[] first = NaturalVoiceMath.styleRow(table, 256, 0);
        float[] tenth = NaturalVoiceMath.styleRow(table, 256, 10);
        float[] clamped = NaturalVoiceMath.styleRow(table, 256, 999);

        assertEquals(256, first.length);
        assertEquals(0f, first[0], 1e-6f);
        assertEquals(9f, tenth[0], 1e-6f);
        assertEquals(509f, clamped[0], 1e-6f);
    }

    @Test
    public void hannFadesTaperEndsWithoutMutatingLength() {
        float[] wave = new float[200];
        Arrays.fill(wave, 1.0f);
        NaturalVoiceMath.fadeIn(wave, 40);
        NaturalVoiceMath.fadeOut(wave, 40);

        assertEquals(0.0f, wave[0], 1e-5f);
        assertTrue(wave[20] > 0.3f && wave[20] < 0.7f);
        assertEquals(1.0f, wave[100], 1e-5f);
        assertEquals(0.0f, wave[199], 1e-5f);
    }

    @Test
    public void trimAndPolishNormalizeQuietSpeechAndSoftLimitPeaks() {
        int rate = NaturalVoiceMath.SAMPLE_RATE;
        float[] samples = new float[rate]; // 1 second
        int speechSamples = rate / 2;
        for (int i = 0; i < speechSamples; i++) {
            samples[i] = (float) (0.04 * Math.sin(2.0 * Math.PI * 220.0 * i / rate));
        }
        float[] out = NaturalVoiceMath.trimTrailingArtifacts(samples, rate);
        assertTrue("Expected trailing silence trimmed", out.length < samples.length);
        for (float v : out) {
            assertTrue("Expected samples within [-1, 1]", Math.abs(v) <= 1.0f);
        }
    }

    @Test
    public void wavEncodeDecodeRoundTrips() throws Exception {
        float[] samples = new float[] { 0.0f, 0.5f, -0.5f, 0.25f, -0.25f };
        byte[] wav = NaturalVoiceMath.encodeWav16Mono(samples, NaturalVoiceMath.SAMPLE_RATE);
        File file = tmp.newFile("sample.wav");
        try (java.io.FileOutputStream out = new java.io.FileOutputStream(file)) {
            out.write(wav);
        }
        short[] decoded = NaturalVoiceMath.decodeWav16Mono(file);
        assertEquals(samples.length, decoded.length);
        assertTrue(decoded[1] > 16000);
        assertTrue(decoded[2] < -16000);
    }

    @Test
    public void pauseMsAndJoinSentencesMatchCadenceRules() {
        assertEquals(220, NaturalVoiceMath.pauseMsAfter("Nice lift!"));
        assertEquals(270, NaturalVoiceMath.pauseMsAfter("Ready?"));
        assertEquals(360, NaturalVoiceMath.pauseMsAfter("Wait..."));
        assertEquals(300, NaturalVoiceMath.pauseMsAfter("Next set."));

        float[] a = new float[100];
        float[] b = new float[100];
        Arrays.fill(a, 0.2f);
        Arrays.fill(b, -0.2f);
        float[] joined = NaturalVoiceMath.joinSentences(
            Arrays.asList(a, b),
            Arrays.asList("Nice lift!", "Go."),
            1000
        );
        assertEquals(100 + 220 + 100, joined.length);
    }

    @Test
    public void pruneDeletesOldestEntriesOverKeepCount() {
        List<NaturalVoiceMath.FileAge> files = Arrays.asList(
            new NaturalVoiceMath.FileAge("c.wav", 30),
            new NaturalVoiceMath.FileAge("a.wav", 10),
            new NaturalVoiceMath.FileAge("b.wav", 20)
        );
        List<String> dropped = NaturalVoiceMath.prune(files, 1);
        assertEquals(Arrays.asList("a.wav", "b.wav"), dropped);
    }

    @Test
    public void coverStepRespectsColdLoadAndPatienceWindows() {
        NaturalVoiceMath.CoverStep loadingWait = NaturalVoiceMath.coverStep(true, 3.0, null, false, false);
        assertEquals(NaturalVoiceMath.CoverAction.WAIT, loadingWait.action);

        NaturalVoiceMath.CoverStep loadingCap = NaturalVoiceMath.coverStep(true, 95.0, null, false, true);
        assertEquals(NaturalVoiceMath.CoverAction.COVER, loadingCap.action);

        NaturalVoiceMath.CoverStep ready = NaturalVoiceMath.coverStep(false, 1.0, null, true, false);
        assertEquals(NaturalVoiceMath.CoverAction.NONE, ready.action);

        NaturalVoiceMath.CoverStep expired = NaturalVoiceMath.coverStep(false, 3.0, null, false, false);
        assertEquals(NaturalVoiceMath.CoverAction.COVER, expired.action);

        NaturalVoiceMath.CoverStep patient = NaturalVoiceMath.coverStep(false, 3.0, null, false, true);
        assertEquals(NaturalVoiceMath.CoverAction.WAIT, patient.action);
    }

    @Test
    public void loudnessAndCompleteCopyValidateCorrectly() {
        short[] tone = new short[2400];
        for (int i = 0; i < tone.length; i++) {
            tone[i] = (short) (Math.sin(i * 0.2) * 12000);
        }
        double[] curve = NaturalVoiceMath.loudness(tone, 24000, 40);
        assertTrue(curve.length > 0);
        for (double v : curve) {
            assertTrue(v >= 0.0 && v <= 1.0);
        }

        Map<String, Long> exp = new HashMap<>();
        exp.put("a.bin", 10L);
        Map<String, Long> ok = Collections.singletonMap("a.bin", 10L);
        Map<String, Long> bad = Collections.singletonMap("a.bin", 9L);
        assertTrue(NaturalVoiceMath.isCompleteCopy(exp, ok));
        assertFalse(NaturalVoiceMath.isCompleteCopy(exp, bad));
    }
}
