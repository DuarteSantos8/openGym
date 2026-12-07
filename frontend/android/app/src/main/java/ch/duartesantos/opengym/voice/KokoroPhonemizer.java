package ch.duartesantos.opengym.voice;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * English Kokoro phonemizer and tokenizer:
 *  - Supports HuggingFace tokenizer.json ($ -> 0 framing: [0, ...ids, 0]) and vocab_index.json (bos=1, eos=2).
 *  - Loads us_gold / us_silver / gb_gold / gb_silver Misaki dictionaries + GymLexicon.
 *  - Normalizes curly apostrophes and contractions, handles 's/s' possessives, affricate -es stemming,
 *    lightweight POS disambiguation for heteronyms, optional neural OovG2P with memoization, and a safe
 *    grapheme-to-IPA rule fallback.
 */
public final class KokoroPhonemizer {
    public interface OovG2P {
        String phonemize(String word);
    }

    private static final class DictEntry {
        final String simple;
        final Map<String, String> heteronym;

        DictEntry(String simple) {
            this.simple = simple;
            this.heteronym = null;
        }

        DictEntry(Map<String, String> heteronym) {
            this.simple = null;
            this.heteronym = heteronym;
        }
    }

    private static final List<String[]> CONTRACTIONS = Arrays.asList(
            new String[]{"can't", "can not"}, new String[]{"won't", "will not"},
            new String[]{"don't", "do not"}, new String[]{"doesn't", "does not"},
            new String[]{"didn't", "did not"}, new String[]{"isn't", "is not"},
            new String[]{"aren't", "are not"}, new String[]{"wasn't", "was not"},
            new String[]{"weren't", "were not"}, new String[]{"couldn't", "could not"},
            new String[]{"wouldn't", "would not"}, new String[]{"shouldn't", "should not"},
            new String[]{"haven't", "have not"}, new String[]{"hasn't", "has not"},
            new String[]{"hadn't", "had not"}, new String[]{"i'm", "i am"},
            new String[]{"i've", "i have"}, new String[]{"i'll", "i will"},
            new String[]{"i'd", "i would"}, new String[]{"you're", "you are"},
            new String[]{"you've", "you have"}, new String[]{"you'll", "you will"},
            new String[]{"you'd", "you would"}, new String[]{"he's", "he is"},
            new String[]{"she's", "she is"}, new String[]{"it's", "it is"},
            new String[]{"we're", "we are"}, new String[]{"we've", "we have"},
            new String[]{"we'll", "we will"}, new String[]{"we'd", "we would"},
            new String[]{"they're", "they are"}, new String[]{"they've", "they have"},
            new String[]{"they'll", "they will"}, new String[]{"they'd", "they would"},
            new String[]{"that's", "that is"}, new String[]{"there's", "there is"},
            new String[]{"here's", "here is"}, new String[]{"what's", "what is"},
            new String[]{"who's", "who is"}, new String[]{"how's", "how is"},
            new String[]{"let's", "let us"}
    );

    private static final Set<String> NOUN_PREV = new HashSet<>(Arrays.asList(
            "a", "an", "the", "my", "your", "his", "her", "our", "their", "this", "that", "new", "personal", "best", "first", "last", "next", "one"
    ));
    private static final Set<String> VERB_PREV = new HashSet<>(Arrays.asList(
            "to", "will", "would", "can", "could", "should", "must", "may", "might", "let", "let's", "please", "don't", "did", "we", "you", "they", "i"
    ));

    private final Map<String, Integer> vocab;
    public final int padId;
    public final int bosId;
    public final int eosId;

    private final Map<String, DictEntry> goldDict = new HashMap<>();
    private final Map<String, DictEntry> silverDict = new HashMap<>();
    private final Map<String, String> oovCache = new ConcurrentHashMap<>();
    private volatile OovG2P oovG2P;
    private volatile File oovCacheFile;

    public KokoroPhonemizer(Map<String, Integer> vocab) {
        this.vocab = new HashMap<>(vocab);
        Integer dollar = vocab.get("$");
        if (dollar != null && dollar == 0) {
            // Standard Kokoro-82M-v1.0-ONNX tokenizer.json framing: [0, ...ids, 0]
            this.padId = 0;
            this.bosId = 0;
            this.eosId = 0;
        } else {
            this.padId = 0;
            this.bosId = 1;
            this.eosId = 2;
        }
    }

    public static KokoroPhonemizer loadVocab(File dir) throws IOException {
        File tok = new File(dir, "tokenizer.json");
        if (tok.isFile()) return fromJsonString(readUtf8(tok));
        File idx = new File(dir, "vocab_index.json");
        if (idx.isFile()) return fromJsonString(readUtf8(idx));
        File voc = new File(dir, "vocab.json");
        if (voc.isFile()) return fromJsonString(readUtf8(voc));
        throw new IOException("No tokenizer.json or vocab_index.json in " + dir.getPath());
    }

    public static KokoroPhonemizer fromJsonString(String raw) throws IOException {
        try {
            JSONObject json = new JSONObject(raw);
            JSONObject vObj = null;
            if (json.has("model") && json.optJSONObject("model") != null && json.getJSONObject("model").has("vocab")) {
                vObj = json.getJSONObject("model").getJSONObject("vocab");
            } else if (json.has("vocab") && json.optJSONObject("vocab") != null) {
                vObj = json.getJSONObject("vocab");
            } else {
                vObj = json;
            }
            Map<String, Integer> map = new HashMap<>();
            for (Iterator<String> it = vObj.keys(); it.hasNext(); ) {
                String k = it.next();
                Object val = vObj.opt(k);
                if (val instanceof Number) {
                    map.put(k, ((Number) val).intValue());
                }
            }
            if (map.isEmpty()) throw new IOException("Empty Kokoro vocabulary");
            return new KokoroPhonemizer(map);
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("Invalid Kokoro vocabulary JSON", e);
        }
    }

    public void loadDictionaries(File dir, boolean british) throws IOException {
        goldDict.clear();
        silverDict.clear();
        String prefix = british ? "gb" : "us";
        File gold = new File(dir, prefix + "_gold.json");
        File silver = new File(dir, prefix + "_silver.json");
        if (gold.isFile()) parseDictionary(readUtf8(gold), goldDict);
        if (silver.isFile()) parseDictionary(readUtf8(silver), silverDict);
        addPronunciations(british ? GymLexicon.GB : GymLexicon.US);
    }

    public void addPronunciations(Map<String, String> entries) {
        if (entries == null) return;
        for (Map.Entry<String, String> e : entries.entrySet()) {
            if (e.getKey() != null && e.getValue() != null) {
                goldDict.put(e.getKey().toLowerCase(Locale.ROOT), new DictEntry(e.getValue()));
            }
        }
    }

    public void setOovG2P(OovG2P g2p) {
        this.oovG2P = g2p;
    }

    public void setOovCacheFile(File file) {
        this.oovCacheFile = file;
        if (file != null && file.isFile()) {
            try {
                JSONObject json = new JSONObject(readUtf8(file));
                for (Iterator<String> it = json.keys(); it.hasNext(); ) {
                    String k = it.next();
                    String v = json.optString(k, "");
                    if (!v.isEmpty()) oovCache.putIfAbsent(k, v);
                }
            } catch (Exception ignored) { /* corrupt cache is ignored */ }
        }
    }

    public int[] tokenize(String text, int maxLength) {
        String phonemes = textToPhonemes(text);
        List<Integer> ids = new ArrayList<>();
        ids.add(bosId);
        for (int i = 0; i < phonemes.length(); ) {
            int cp = phonemes.codePointAt(i);
            String sym = new String(Character.toChars(cp));
            i += Character.charCount(cp);
            Integer id = vocab.get(sym);
            if (id != null) ids.add(id);
        }
        ids.add(eosId);
        if (ids.size() > maxLength && maxLength >= 2) {
            ids = new ArrayList<>(ids.subList(0, maxLength - 1));
            ids.add(eosId);
        }
        int[] out = new int[ids.size()];
        for (int i = 0; i < ids.size(); i++) out[i] = ids.get(i);
        return out;
    }

    public String textToPhonemes(String text) {
        if (text == null || text.isEmpty()) return "";
        String normalized = normalizeText(text);
        List<String> tokens = splitWords(normalized);
        StringBuilder sb = new StringBuilder();
        String prevWord = null;
        for (String tok : tokens) {
            if (isAllWhitespace(tok)) {
                sb.append(' ');
                continue;
            }
            if (isAllPunctOrSymbol(tok)) {
                String p = punctuationToPhoneme(tok);
                if (p != null) sb.append(p);
                continue;
            }
            String pos = inferPos(prevWord);
            String ph = resolveWord(tok, pos);
            if (ph != null) sb.append(ph);
            prevWord = tok.toLowerCase(Locale.ROOT);
        }
        return sb.toString();
    }

    private String inferPos(String prevWord) {
        if (prevWord == null) return null;
        if (NOUN_PREV.contains(prevWord)) return "NOUN";
        if (VERB_PREV.contains(prevWord)) return "VERB";
        return null;
    }

    private String resolveWord(String word, String pos) {
        String lower = word.toLowerCase(Locale.ROOT);
        String spec = specialCase(lower, pos);
        if (spec != null) return spec;

        if (lower.endsWith("'s") && lower.length() > 2) {
            String base = resolveWord(lower.substring(0, lower.length() - 2), null);
            if (base != null) return base + possessiveSuffix(base);
        }
        if (lower.endsWith("s'") && lower.length() > 2) {
            return resolveWord(lower.substring(0, lower.length() - 1), null);
        }

        String dict = lookupDict(lower, pos);
        if (dict != null) return dict;

        String stemmed = stemAndLookup(lower);
        if (stemmed != null) return stemmed;

        String cached = oovCache.get(lower);
        if (cached != null) return cached;

        OovG2P neural = oovG2P;
        if (neural != null) {
            String res = neural.phonemize(lower);
            if (res != null && !res.isEmpty()) {
                oovCache.put(lower, res);
                persistOovCache();
                return res;
            }
        }
        return fallbackRuleG2P(lower);
    }

    private void persistOovCache() {
        File f = oovCacheFile;
        if (f == null || oovCache.size() > 2000) return;
        try {
            File parent = f.getParentFile();
            if (parent != null) parent.mkdirs();
            JSONObject obj = new JSONObject();
            for (Map.Entry<String, String> e : oovCache.entrySet()) obj.put(e.getKey(), e.getValue());
            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(obj.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) { /* best-effort cache */ }
    }

    private String lookupDict(String word, String pos) {
        DictEntry e = goldDict.get(word);
        if (e != null) return resolveEntry(e, pos);
        e = silverDict.get(word);
        if (e != null) return resolveEntry(e, pos);
        return null;
    }

    private String resolveEntry(DictEntry entry, String pos) {
        if (entry.simple != null) return entry.simple;
        if (entry.heteronym == null || entry.heteronym.isEmpty()) return "";
        if (pos != null) {
            String direct = entry.heteronym.get(pos);
            if (direct != null) return direct;
            if ("NOUN".equals(pos) && entry.heteronym.containsKey("Noun")) return entry.heteronym.get("Noun");
            if ("VERB".equals(pos) && entry.heteronym.containsKey("Verb")) return entry.heteronym.get("Verb");
        }
        String def = entry.heteronym.get("DEFAULT");
        if (def != null) return def;
        return entry.heteronym.values().iterator().next();
    }

    private String specialCase(String word, String pos) {
        switch (word) {
            case "the": return "ðə";
            case "a": return "NOUN".equals(pos) ? "eɪ" : "ɐ";
            case "an": return "ən";
            case "to": return "tʊ";
            case "of": return "ʌv";
            case "i": return "aɪ";
            default: return null;
        }
    }

    private String stemAndLookup(String word) {
        String s = stemS(word);
        if (s != null) return s;
        String ed = stemEd(word);
        if (ed != null) return ed;
        return stemIng(word);
    }

    private String stemS(String word) {
        if (!word.endsWith("s") || word.length() <= 2) return null;
        if (word.endsWith("ies") && word.length() > 3) {
            String ph = lookupDict(word.substring(0, word.length() - 3) + "y", null);
            if (ph != null) return ph + "z";
        }
        if (word.endsWith("es") && word.length() > 3) {
            String ph = lookupDict(word.substring(0, word.length() - 2), null);
            if (ph != null) {
                if (isSibilant(ph)) return ph + "ɪz";
                return ph + "z";
            }
        }
        String ph = lookupDict(word.substring(0, word.length() - 1), null);
        if (ph != null) return ph + (isVoicelessStopOrFric(ph) ? "s" : "z");
        return null;
    }

    private String stemEd(String word) {
        if (!word.endsWith("ed") || word.length() <= 3) return null;
        if (word.endsWith("ied") && word.length() > 3) {
            String ph = lookupDict(word.substring(0, word.length() - 3) + "y", null);
            if (ph != null) return ph + "d";
        }
        String stem = word.substring(0, word.length() - 2);
        if (stem.length() >= 2 && stem.charAt(stem.length() - 1) == stem.charAt(stem.length() - 2)) {
            String ph = lookupDict(stem.substring(0, stem.length() - 1), null);
            if (ph != null) return ph + edSuffix(ph);
        }
        String ph = lookupDict(stem, null);
        if (ph != null) return ph + edSuffix(ph);
        return null;
    }

    private String edSuffix(String ph) {
        if (ph.isEmpty()) return "d";
        char last = ph.charAt(ph.length() - 1);
        if (last == 't' || last == 'd') return "ɪd";
        if (last == 'p' || last == 'k' || last == 'f' || last == 'θ' || last == 's' || last == 'ʃ') return "t";
        return "d";
    }

    private String stemIng(String word) {
        if (!word.endsWith("ing") || word.length() <= 4) return null;
        String stem = word.substring(0, word.length() - 3);
        if (stem.length() >= 2 && stem.charAt(stem.length() - 1) == stem.charAt(stem.length() - 2)) {
            String ph = lookupDict(stem.substring(0, stem.length() - 1), null);
            if (ph != null) return ph + "ɪŋ";
        }
        String ph = lookupDict(stem, null);
        if (ph != null) return ph + "ɪŋ";
        ph = lookupDict(stem + "e", null);
        if (ph != null) return ph + "ɪŋ";
        return null;
    }

    private static String possessiveSuffix(String ph) {
        if (isSibilant(ph)) return "ɪz";
        return isVoicelessStopOrFric(ph) ? "s" : "z";
    }

    private static boolean isSibilant(String ph) {
        if (ph.isEmpty()) return false;
        if (ph.endsWith("tʃ") || ph.endsWith("dʒ")) return true;
        char last = ph.charAt(ph.length() - 1);
        return last == 's' || last == 'z' || last == 'ʃ' || last == 'ʒ';
    }

    private static boolean isVoicelessStopOrFric(String ph) {
        if (ph.isEmpty()) return false;
        char last = ph.charAt(ph.length() - 1);
        return last == 'p' || last == 't' || last == 'k' || last == 'f' || last == 'θ';
    }

    static String fallbackRuleG2P(String word) {
        StringBuilder out = new StringBuilder();
        int len = word.length();
        for (int i = 0; i < len; ) {
            char c = word.charAt(i);
            char next = i + 1 < len ? word.charAt(i + 1) : 0;
            if (c == 'c' && next == 'h') { out.append("tʃ"); i += 2; continue; }
            if (c == 's' && next == 'h') { out.append("ʃ"); i += 2; continue; }
            if (c == 't' && next == 'h') { out.append("θ"); i += 2; continue; }
            if (c == 'p' && next == 'h') { out.append("f"); i += 2; continue; }
            if (c == 'q' && next == 'u') { out.append("kw"); i += 2; continue; }
            if (c == 'c' && next == 'k') { out.append("k"); i += 2; continue; }
            if (c == 'n' && next == 'g') { out.append("ŋ"); i += 2; continue; }
            switch (c) {
                case 'a': out.append('æ'); break;
                case 'e': out.append('ɛ'); break;
                case 'i': out.append('ɪ'); break;
                case 'o': out.append('ɑ'); break;
                case 'u': out.append('ʌ'); break;
                case 'c': out.append((next == 'e' || next == 'i' || next == 'y') ? 's' : 'k'); break;
                case 'x': out.append("ks"); break;
                case 'j': out.append("dʒ"); break;
                case 'y': out.append(i == 0 ? 'j' : 'i'); break;
                case 'q': out.append('k'); break;
                case '\'': case '-': break;
                default: out.append(c); break;
            }
            i++;
        }
        return out.toString();
    }

    static String normalizeText(String text) {
        String result = text
                .replace('\u2019', '\'')
                .replace('\u2018', '\'')
                .replace('\u201B', '\'')
                .replace('\u02BC', '\'');
        for (String[] pair : CONTRACTIONS) {
            Pattern p = Pattern.compile("(?i)\\b" + Pattern.quote(pair[0]) + "(?!\\w)");
            Matcher m = p.matcher(result);
            if (m.find()) result = m.replaceAll(pair[1]);
        }
        return result.replaceAll(" {2,}", " ").trim();
    }

    static List<String> splitWords(String text) {
        List<String> words = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        int len = text.length();
        for (int i = 0; i < len; i++) {
            char ch = text.charAt(i);
            if (ch == '\'' && current.length() > 0) {
                boolean nextLetter = i + 1 < len && Character.isLetter(text.charAt(i + 1));
                char last = current.charAt(current.length() - 1);
                boolean pluralPoss = (last == 's' || last == 'S') && (i + 1 == len || !Character.isLetter(text.charAt(i + 1)));
                if (nextLetter || pluralPoss) {
                    current.append(ch);
                    continue;
                }
            }
            if (Character.isWhitespace(ch)) {
                if (current.length() > 0) { words.add(current.toString()); current.setLength(0); }
                words.add(" ");
            } else if (isPunctOrSymbol(ch)) {
                if (current.length() > 0) { words.add(current.toString()); current.setLength(0); }
                words.add(String.valueOf(ch));
            } else {
                current.append(ch);
            }
        }
        if (current.length() > 0) words.add(current.toString());
        return words;
    }

    private static String punctuationToPhoneme(String s) {
        switch (s) {
            case ",": return ",";
            case ".": return ".";
            case "!": return "!";
            case "?": return "?";
            case ";": return ";";
            case ":": return ":";
            case "-": return "-";
            case "'": return "'";
            case "\u2026": return "...";
            default: return null;
        }
    }

    private static boolean isAllWhitespace(String s) {
        for (int i = 0; i < s.length(); i++) if (!Character.isWhitespace(s.charAt(i))) return false;
        return true;
    }

    private static boolean isAllPunctOrSymbol(String s) {
        for (int i = 0; i < s.length(); i++) if (!isPunctOrSymbol(s.charAt(i))) return false;
        return true;
    }

    private static boolean isPunctOrSymbol(char c) {
        int t = Character.getType(c);
        return t == Character.CONNECTOR_PUNCTUATION || t == Character.DASH_PUNCTUATION
                || t == Character.START_PUNCTUATION || t == Character.END_PUNCTUATION
                || t == Character.INITIAL_QUOTE_PUNCTUATION || t == Character.FINAL_QUOTE_PUNCTUATION
                || t == Character.OTHER_PUNCTUATION || t == Character.MATH_SYMBOL
                || t == Character.CURRENCY_SYMBOL || t == Character.MODIFIER_SYMBOL
                || t == Character.OTHER_SYMBOL;
    }

    private static void parseDictionary(String raw, Map<String, DictEntry> out) throws IOException {
        try {
            JSONObject json = new JSONObject(raw);
            for (Iterator<String> it = json.keys(); it.hasNext(); ) {
                String k = it.next();
                Object val = json.opt(k);
                DictEntry entry = null;
                if (val instanceof String) {
                    entry = new DictEntry((String) val);
                } else if (val instanceof JSONObject) {
                    JSONObject posObj = (JSONObject) val;
                    Map<String, String> map = new HashMap<>();
                    for (Iterator<String> pit = posObj.keys(); pit.hasNext(); ) {
                        String p = pit.next();
                        String pv = posObj.optString(p, "");
                        if (!pv.isEmpty()) map.put(p, pv);
                    }
                    if (!map.isEmpty()) entry = new DictEntry(map);
                }
                if (entry != null) {
                    out.put(k, entry);
                    String lower = k.toLowerCase(Locale.ROOT);
                    out.putIfAbsent(lower, entry);
                }
            }
        } catch (Exception e) {
            throw new IOException("Invalid dictionary JSON", e);
        }
    }

    private static String readUtf8(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) f.length()];
            int off = 0;
            while (off < buf.length) {
                int r = in.read(buf, off, buf.length - off);
                if (r < 0) break;
                off += r;
            }
            return new String(buf, 0, off, StandardCharsets.UTF_8);
        }
    }
}
