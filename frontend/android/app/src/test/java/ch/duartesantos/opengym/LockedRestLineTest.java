package ch.duartesantos.opengym;

import org.junit.Test;

import static org.junit.Assert.*;

public class LockedRestLineTest {
    @Test
    public void parsesValidNaturalVoiceLineAndClampsBounds() {
        String raw = "{\"text\":\"  Next set, bench press.  \",\"lang\":\"en-US\",\"rate\":3.5,\"pitch\":0.1,\"voice\":\"natural:af_heart\",\"fallback\":\"en-us-x-sfg-local\"}";
        RestAlert.LockedLine parsed = RestAlert.parseLockedLine(raw);
        assertNotNull(parsed);
        assertEquals("Next set, bench press.", parsed.text);
        assertEquals("en-US", parsed.lang);
        assertEquals(2.0f, parsed.rate, 1e-5f);
        assertEquals(0.5f, parsed.pitch, 1e-5f);
        assertEquals("natural:af_heart", parsed.voice);
        assertEquals("en-us-x-sfg-local", parsed.fallback);
        assertNull(parsed.clip);
    }

    @Test
    public void validatesSha256ClipAndRejectsPathTraversal() {
        String validHash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        RestAlert.LockedLine ok = RestAlert.parseLockedLine("{\"clip\":\"" + validHash + "\"}");
        assertNotNull(ok);
        assertEquals(validHash, ok.clip);

        assertNull(RestAlert.parseLockedLine("{\"clip\":\"../../etc/passwd\"}"));
        assertNull(RestAlert.parseLockedLine("{\"clip\":\"not-a-hash\",\"text\":\"\"}"));
        assertEquals("", RestAlert.sanitizeLockedLine("{\"clip\":\"bad\"}"));
        assertEquals("", RestAlert.sanitizeLockedLine("not json"));
    }

    @Test
    public void clampsLongTextAt500Chars() {
        String longText = "a".repeat(700);
        String sanitized = RestAlert.sanitizeLockedLine("{\"text\":\"" + longText + "\"}");
        RestAlert.LockedLine parsed = RestAlert.parseLockedLine(sanitized);
        assertNotNull(parsed);
        assertEquals(500, parsed.text.length());
    }

    @Test
    public void countdownTokenPreventsOlderAlertFromClearingNewerCountdown() {
        long tokenA = RestAlert.claimCountdownToken();
        assertTrue(tokenA > 0);

        long tokenB = RestAlert.claimCountdownToken();
        assertTrue(tokenB > tokenA);

        assertFalse(RestAlert.releaseCountdownToken(0));
        assertFalse(RestAlert.releaseCountdownToken(-1));
        assertFalse(RestAlert.releaseCountdownToken(tokenA));

        assertTrue(RestAlert.releaseCountdownToken(tokenB));
        assertFalse(RestAlert.releaseCountdownToken(tokenB));

        long tokenC = RestAlert.claimCountdownToken();
        RestAlert.clearCountdownToken();
        assertFalse(RestAlert.releaseCountdownToken(tokenC));
    }
}
