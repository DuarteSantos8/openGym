package ch.duartesantos.opengym.voice;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.ToIntFunction;

/**
 * Splits text into sentence and token-budgeted chunks, matching KokoroCoreML/TextChunker.swift.
 */
public final class TextChunker {
    private TextChunker() { }

    public static boolean isSentenceEnd(char c) {
        return c == '.' || c == '!' || c == '?' || c == '\u2026';
    }

    public static boolean isClauseEnd(char c) {
        return c == ',' || c == ';' || c == ':';
    }

    private static boolean isQuote(char c) {
        return c == '"' || c == '\'' || c == '\u201C' || c == '\u201D' || c == '\u2018' || c == '\u2019';
    }

    private static boolean isNewline(char c) {
        return c == '\n' || c == '\r';
    }

    public static List<String> splitUnits(String text, boolean sentenceLevel) {
        if (text == null || text.isEmpty()) return Collections.emptyList();
        List<String> units = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        int len = text.length();
        for (int i = 0; i < len; i++) {
            char c = text.charAt(i);
            if (isNewline(c)) {
                flush(current, units);
                continue;
            }
            current.append(c);
            boolean end = sentenceLevel ? isSentenceEnd(c) : isClauseEnd(c);
            if (end) {
                while (i + 1 < len) {
                    char next = text.charAt(i + 1);
                    boolean nextEnd = sentenceLevel ? isSentenceEnd(next) : isClauseEnd(next);
                    if (nextEnd || isQuote(next)) {
                        i++;
                        current.append(next);
                    } else {
                        break;
                    }
                }
                if (i + 1 == len || Character.isWhitespace(text.charAt(i + 1))) {
                    flush(current, units);
                }
            }
        }
        flush(current, units);
        return units;
    }

    private static void flush(StringBuilder current, List<String> units) {
        String s = current.toString().trim();
        if (!s.isEmpty()) units.add(s);
        current.setLength(0);
    }

    public static List<String> splitWords(String text) {
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == ' ' || c == '\t') {
                if (cur.length() > 0) {
                    out.add(cur.toString());
                    cur.setLength(0);
                }
            } else {
                cur.append(c);
            }
        }
        if (cur.length() > 0) out.add(cur.toString());
        return out;
    }

    public static List<String> chunk(String text, ToIntFunction<String> countTokens, int maxTokens, int hardCapTokens, int minTailTokens) {
        if (text == null || text.isEmpty() || maxTokens <= 0) return Collections.emptyList();
        List<String> chunks = new ArrayList<>();
        pack(splitUnits(text, true), countTokens, maxTokens, 0, chunks);
        if (chunks.size() >= 2 && countTokens.applyAsInt(chunks.get(chunks.size() - 1)) < minTailTokens) {
            String merged = chunks.get(chunks.size() - 2) + " " + chunks.get(chunks.size() - 1);
            if (countTokens.applyAsInt(merged) <= hardCapTokens) {
                chunks.remove(chunks.size() - 1);
                chunks.set(chunks.size() - 1, merged);
            }
        }
        return chunks;
    }

    private static void pack(List<String> units, ToIntFunction<String> countTokens, int maxTokens, int level, List<String> out) {
        String acc = "";
        for (String unit : units) {
            String candidate = acc.isEmpty() ? unit : acc + " " + unit;
            if (countTokens.applyAsInt(candidate) <= maxTokens) {
                acc = candidate;
                continue;
            }
            if (!acc.isEmpty()) {
                out.add(acc);
                acc = "";
            }
            if (countTokens.applyAsInt(unit) <= maxTokens) {
                acc = unit;
                continue;
            }
            List<String> finer = Collections.emptyList();
            if (level == 0) {
                finer = splitUnits(unit, false);
                if (finer.size() <= 1) finer = splitWords(unit);
            } else if (level == 1) {
                finer = splitWords(unit);
            }
            if (level >= 2 || finer.size() <= 1) {
                out.addAll(splitCharacters(unit, countTokens, maxTokens));
            } else {
                pack(finer, countTokens, maxTokens, level + 1, out);
            }
        }
        if (!acc.isEmpty()) out.add(acc);
    }

    private static List<String> splitCharacters(String word, ToIntFunction<String> countTokens, int maxTokens) {
        List<String> parts = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        for (int i = 0; i < word.length(); ) {
            int cp = word.codePointAt(i);
            String ch = new String(Character.toChars(cp));
            i += Character.charCount(cp);
            String candidate = current.toString() + ch;
            if (current.length() > 0 && countTokens.applyAsInt(candidate) > maxTokens) {
                parts.add(current.toString());
                current.setLength(0);
                current.append(ch);
            } else {
                current.append(ch);
            }
        }
        if (current.length() > 0) parts.add(current.toString());
        return parts;
    }
}
