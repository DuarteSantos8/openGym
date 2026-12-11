package ch.duartesantos.opengym.voice;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.*;

public class TextChunkerTest {
    @Test
    public void splitsSentencesIncludingEllipsisAndQuotes() {
        List<String> units = TextChunker.splitUnits(
            "Nice lift! \u201CReady?\u201D Wait\u2026 Go now.",
            true
        );
        assertEquals(4, units.size());
        assertEquals("Nice lift!", units.get(0));
        assertEquals("\u201CReady?\u201D", units.get(1));
        assertEquals("Wait\u2026", units.get(2));
        assertEquals("Go now.", units.get(3));
    }

    @Test
    public void chunksStayUnderHardCapAndMergeTinyTails() {
        String longText = "Set one complete, catch your breath, load ten more kilos on the bar, check your grip, brace your core, and pull cleanly.";
        List<String> chunks = TextChunker.chunk(longText, s -> s.length() * 2, 70, 100, 18);
        assertTrue(chunks.size() >= 2);
        for (String c : chunks) {
            assertTrue("Chunk exceeds cap: " + c, c.length() * 2 <= 100);
        }
        assertFalse(chunks.get(chunks.size() - 1).trim().isEmpty());
    }
}
