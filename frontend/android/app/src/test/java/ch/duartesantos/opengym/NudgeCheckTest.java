package ch.duartesantos.opengym;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Scheduling and window tracking for the Android background check (NudgeCheck / NudgeCheckJob). */
public class NudgeCheckTest {
    private static final long M = NudgeCheck.MINUTE;
    private static final long H = 60 * M;
    private static final long T0 = 1_760_000_000_000L;

    private static JSONObject entry(String date, long at) throws Exception {
        return new JSONObject()
                .put("date", date)
                .put("at", at)
                .put("reminder", new JSONArray("[1000]"))
                .put("nudge", new JSONArray("[2000]"));
    }

    private static JSONObject config(JSONObject... entries) throws Exception {
        JSONArray arr = new JSONArray();
        for (JSONObject e : entries) arr.put(e);
        return new JSONObject().put("server", "https://gym.example.com").put("entries", arr);
    }

    @Test
    public void schedulesThirtyToTwoMinutesBeforeNextEntry() throws Exception {
        long at = T0 + 8 * H;
        JSONObject cfg = config(entry("2026-10-13", at));
        assertArrayEquals(new long[] { 7 * H + 30 * M, 7 * H + 58 * M }, NudgeCheck.nextWindow(cfg, T0));

        // Freshly armed inside the 30-minute window starts right away, deadline 2 min before.
        long inside = at - 15 * M;
        assertArrayEquals(new long[] { 0, 13 * M }, NudgeCheck.nextWindow(cfg, inside));
    }

    @Test
    public void skipsEntryAlreadyCheckedInItsThirtyMinuteWindow() throws Exception {
        long at = T0 + 8 * H;
        long checkTime = at - 30 * M;
        JSONObject today = entry("2026-10-13", at);
        NudgeCheck.recordCheck(today, true, checkTime);

        assertTrue(NudgeCheck.checkedInWindow(today));
        JSONObject onlyToday = config(today);
        assertEquals(1, NudgeCheck.upcoming(onlyToday, checkTime).size());
        assertNull(NudgeCheck.nextWindow(onlyToday, checkTime));

        long tomorrowAt = at + 12 * H;
        JSONObject withTomorrow = config(today, entry("2026-10-14", tomorrowAt));
        long[] win = NudgeCheck.nextWindow(withTomorrow, checkTime);
        assertNotNull(win);
        assertArrayEquals(new long[] { 12 * H, 12 * H + 28 * M }, win);
    }

    @Test
    public void reschedulesEntryCheckedEarlierThanItsThirtyMinuteWindow() throws Exception {
        long todayAt = T0 + 8 * H;
        long tomorrowAt = todayAt + 10 * H;
        long checkTime = todayAt - 30 * M;
        JSONObject today = entry("2026-10-13", todayAt);
        JSONObject tomorrow = entry("2026-10-14", tomorrowAt);
        NudgeCheck.recordCheck(today, true, checkTime);
        NudgeCheck.recordCheck(tomorrow, true, checkTime);

        assertTrue(NudgeCheck.checkedInWindow(today));
        assertFalse(NudgeCheck.checkedInWindow(tomorrow));
        assertArrayEquals(
                new long[] { 10 * H, 10 * H + 28 * M },
                NudgeCheck.nextWindow(config(today, tomorrow), checkTime));
    }

    @Test
    public void backsOffOnFailedCheckAndStopsAfterWindowEnds() throws Exception {
        long at = T0 + 8 * H;
        long checkTime = at - 30 * M;
        JSONObject today = entry("2026-10-13", at);
        NudgeCheck.recordCheck(today, false, checkTime);

        assertFalse(NudgeCheck.checkedInWindow(today));
        assertArrayEquals(
                new long[] { NudgeCheck.RETRY_DELAY_MS, 28 * M },
                NudgeCheck.nextWindow(config(today), checkTime));

        // Succeeding on retry clears retryAt and skips the rest of the window.
        NudgeCheck.recordCheck(today, true, checkTime + 10 * M);
        assertTrue(NudgeCheck.checkedInWindow(today));
        assertFalse(today.has("retryAt"));
        assertNull(NudgeCheck.nextWindow(config(today), checkTime + 10 * M));

        // A failure whose backoff reaches past (at - 2 min) does not schedule again.
        JSONObject late = entry("2026-10-13", at);
        NudgeCheck.recordCheck(late, false, at - 10 * M);
        assertNull(NudgeCheck.nextWindow(config(late), at - 10 * M));
    }

    @Test
    public void idsToCancelMatchesJsRule() throws Exception {
        JSONObject e = entry("2026-10-13", T0 + 8 * H);
        assertEquals(Arrays.asList(1000, 2000), NudgeCheck.idsToCancel(e, new JSONObject("{\"date\":\"2026-10-13\",\"done\":true,\"nudge\":false}")));
        assertEquals(Arrays.asList(2000), NudgeCheck.idsToCancel(e, new JSONObject("{\"date\":\"2026-10-13\",\"done\":false,\"nudge\":false}")));
        assertEquals(Arrays.asList(), NudgeCheck.idsToCancel(e, new JSONObject("{\"date\":\"2026-10-13\",\"done\":false,\"nudge\":true}")));
        assertEquals(Arrays.asList(), NudgeCheck.idsToCancel(e, null));
    }
}
