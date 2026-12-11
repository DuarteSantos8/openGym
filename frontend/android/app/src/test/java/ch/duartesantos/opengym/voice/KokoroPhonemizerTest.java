package ch.duartesantos.opengym.voice;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.*;

public class KokoroPhonemizerTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KokoroPhonemizer createTestPhonemizer() {
        Map<String, Integer> vocab = new HashMap<>();
        vocab.put("$", 0);
        String symbols = " abcdefghijklmnopqrstuvwxyzˈˌːæɑɛɪʊʌəɔɜɹɾʃʒθðŋʔ.";
        int id = 1;
        for (int i = 0; i < symbols.length(); i++) {
            String key = String.valueOf(symbols.charAt(i));
            if (!vocab.containsKey(key)) {
                vocab.put(key, id++);
            }
        }
        vocab.put(",", id++);
        vocab.put("!", id++);
        vocab.put("?", id++);
        vocab.put("dʒ", id++);
        vocab.put("tʃ", id++);
        return new KokoroPhonemizer(vocab);
    }

    @Test
    public void framesTokensWithDollarBosAndEos() {
        KokoroPhonemizer p = createTestPhonemizer();
        p.addPronunciations(GymLexicon.US);
        int[] ids = p.tokenize("amrap", 128);
        assertTrue(ids.length > 2);
        assertEquals(0, ids[0]);
        assertEquals(0, ids[ids.length - 1]);
    }

    @Test
    public void loadsHuggingFaceTokenizerJson() throws Exception {
        File dir = tmp.newFolder("tok");
        File tok = new File(dir, "tokenizer.json");
        String json = "{\"model\":{\"vocab\":{\"$\":0,\" \":1,\"a\":2,\"p\":3,\"ɹ\":4}}}";
        try (FileOutputStream out = new FileOutputStream(tok)) {
            out.write(json.getBytes(StandardCharsets.UTF_8));
        }
        KokoroPhonemizer p = KokoroPhonemizer.loadVocab(dir);
        assertEquals(0, p.bosId);
        assertEquals(0, p.eosId);
    }

    @Test
    public void memoizesNeuralOovG2PAndPersistsCache() throws Exception {
        KokoroPhonemizer p = createTestPhonemizer();
        File cacheFile = tmp.newFile("oov.json");
        AtomicInteger calls = new AtomicInteger(0);
        p.setOovCacheFile(cacheFile);
        p.setOovG2P(word -> {
            calls.incrementAndGet();
            return "zˈɪɡzæɡ";
        });

        int[] first = p.tokenize("zyxfoo", 64);
        int[] second = p.tokenize("zyxfoo", 64);

        assertEquals("OOV G2P should only be called once for repeated token", 1, calls.get());
        assertArrayEquals(first, second);
    }

    @Test
    public void handlesCurlyApostrophesAndGymTerms() {
        KokoroPhonemizer p = createTestPhonemizer();
        p.addPronunciations(GymLexicon.US);
        int[] straight = p.tokenize("don't drop rdl", 128);
        int[] curly = p.tokenize("don\u2019t drop rdl", 128);
        assertArrayEquals(straight, curly);
    }
}
