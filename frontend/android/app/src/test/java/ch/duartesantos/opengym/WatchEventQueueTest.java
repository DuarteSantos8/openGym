package ch.duartesantos.opengym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;

import java.util.Arrays;
import org.json.JSONArray;
import org.junit.Test;

/** The Wear OS watch's events, waiting for the page: once each, in the watch's order, until acked. */
public class WatchEventQueueTest {
    private static String ev(String id) {
        return "{\"id\":\"" + id + "\",\"type\":\"setDone\",\"wid\":\"w-1\",\"exId\":\"0025\",\"entryIdx\":0,\"setIdx\":1,\"w\":62.5,\"r\":7,\"at\":1761743100000,\"hr\":{\"avg\":128,\"max\":141}}";
    }

    @Test
    public void keepsTheWatchesOrderNotTheDeliveryOrder() {
        JSONArray q = new JSONArray();
        q = WatchEventQueue.add(q, ev("b"), 2);
        q = WatchEventQueue.add(q, ev("a"), 1);
        q = WatchEventQueue.add(q, ev("c"), 3);
        JSONArray events = WatchEventQueue.events(q);
        assertEquals(3, events.length());
        assertEquals("a", events.optJSONObject(0).optString("id"));
        assertEquals("b", events.optJSONObject(1).optString("id"));
        assertEquals("c", events.optJSONObject(2).optString("id"));
    }

    @Test
    public void passesTheEventThroughUntouched() {
        JSONArray q = WatchEventQueue.add(new JSONArray(), ev("a"), 1);
        org.json.JSONObject e = WatchEventQueue.events(q).optJSONObject(0);
        assertEquals(62.5, e.optDouble("w"), 0);
        assertEquals(141, e.optJSONObject("hr").optInt("max"));
        assertEquals(1761743100000L, e.optLong("at"));
    }

    @Test
    public void storesAnEventOnce() {
        JSONArray q = WatchEventQueue.add(new JSONArray(), ev("a"), 1);
        assertSame(q, WatchEventQueue.add(q, ev("a"), 1));
        assertEquals(1, WatchEventQueue.events(q).length());
    }

    @Test
    public void refusesWhatIsNoEvent() {
        assertNull(WatchEventQueue.add(new JSONArray(), "{\"type\":\"setDone\"}", 1));
        assertNull(WatchEventQueue.add(new JSONArray(), "{\"id\":\"x\"}", 1));
        assertNull(WatchEventQueue.add(new JSONArray(), "nope", 1));
        assertNull(WatchEventQueue.add(new JSONArray(), null, 1));
    }

    @Test
    public void ackTakesOutOnlyWhatIsDone() {
        JSONArray q = new JSONArray();
        for (int i = 1; i <= 3; i++) q = WatchEventQueue.add(q, ev("e" + i), i);
        q = WatchEventQueue.ack(q, Arrays.asList("e1", "e3", "unknown"));
        JSONArray events = WatchEventQueue.events(q);
        assertEquals(1, events.length());
        assertEquals("e2", events.optJSONObject(0).optString("id"));
    }

    @Test
    public void capsAQueueNobodyDrained() {
        JSONArray q = new JSONArray();
        for (int i = 0; i < WatchEventQueue.MAX + 20; i++) q = WatchEventQueue.add(q, ev("e" + i), i);
        JSONArray events = WatchEventQueue.events(q);
        assertEquals(WatchEventQueue.MAX, events.length());
        assertEquals("e20", events.optJSONObject(0).optString("id"));
    }

    @Test
    public void workoutHrEventsNeverDisplaceOrdinaryActions() {
        JSONArray q = new JSONArray();
        for (int i = 0; i < WatchEventQueue.MAX; i++) q = WatchEventQueue.add(q, ev("e" + i), i);
        for (int i = 0; i < WatchEventQueue.MAX_WORKOUT_HR + 5; i++) {
            String hr = "{\"id\":\"hr-" + i + "\",\"type\":\"workoutHr\",\"wid\":\"w-" + i + "\",\"at\":1761743100000}";
            q = WatchEventQueue.add(q, hr, WatchEventQueue.MAX + i);
        }
        JSONArray events = WatchEventQueue.events(q);
        assertEquals(WatchEventQueue.MAX + WatchEventQueue.MAX_WORKOUT_HR, events.length());
        assertEquals("e0", events.optJSONObject(0).optString("id"));
        assertEquals("e" + (WatchEventQueue.MAX - 1), events.optJSONObject(WatchEventQueue.MAX - 1).optString("id"));
        assertEquals("hr-5", events.optJSONObject(WatchEventQueue.MAX).optString("id"));
        assertEquals("hr-" + (WatchEventQueue.MAX_WORKOUT_HR + 4), events.optJSONObject(events.length() - 1).optString("id"));
    }

    @Test
    public void aBrokenFileIsAnEmptyQueue() {
        assertEquals(0, WatchEventQueue.parse("{oops").length());
        assertEquals(0, WatchEventQueue.parse(null).length());
    }

    /** Two watches on one phone (a Wear OS watch and a Garmin): each numbers its own events from 1. */
    @Test
    public void twoWatchesWithTheSameNumbersBothStay_eachInItsOwnOrder() {
        JSONArray q = new JSONArray();
        q = WatchEventQueue.add(q, ev("wear-2"), 2);
        q = WatchEventQueue.add(q, ev("garmin-1"), 1);
        q = WatchEventQueue.add(q, ev("wear-1"), 1);
        q = WatchEventQueue.add(q, ev("garmin-2"), 2);
        JSONArray events = WatchEventQueue.events(q);
        assertEquals(4, events.length());
        java.util.List<String> ids = new java.util.ArrayList<>();
        for (int i = 0; i < events.length(); i++) ids.add(events.optJSONObject(i).optString("id"));
        assertEquals(true, ids.indexOf("wear-1") < ids.indexOf("wear-2"));
        assertEquals(true, ids.indexOf("garmin-1") < ids.indexOf("garmin-2"));
    }

    /** The app killed between the page's drain and its ack: the next drain hands the same events over again. */
    @Test
    public void whatWasDrainedButNeverAckedIsStillThere() {
        JSONArray q = new JSONArray();
        q = WatchEventQueue.add(q, ev("a"), 1);
        q = WatchEventQueue.add(q, ev("b"), 2);
        String onDisk = q.toString();
        assertEquals(2, WatchEventQueue.events(WatchEventQueue.parse(onDisk)).length());
        // the watch sends "a" again meanwhile (it has not heard): still once
        JSONArray again = WatchEventQueue.add(WatchEventQueue.parse(onDisk), ev("a"), 1);
        assertEquals(2, WatchEventQueue.events(again).length());
        // acked, then resent by the watch once more: it is back in the queue (the page knows its id and skips it)
        JSONArray acked = WatchEventQueue.ack(again, Arrays.asList("a", "b"));
        assertEquals(0, acked.length());
        assertEquals(1, WatchEventQueue.add(acked, ev("a"), 1).length());
    }

    /** The phone's clock set back an hour: the next snapshot's stamp is still newer than the last one's. */
    @Test
    public void theSnapshotStampNeverGoesBack() {
        assertEquals(2000L, WatchEventQueue.nextStamp(1000L, 2000L));
        assertEquals(1001L, WatchEventQueue.nextStamp(1000L, 1000L));
        assertEquals(3_600_001L, WatchEventQueue.nextStamp(3_600_000L, 5L));
        assertEquals(5L, WatchEventQueue.nextStamp(0L, 5L));
    }

    // Protocol 2: the snapshot also goes as a message, stamp first, so the watch can order it
    // against the data item and take the clock offset from it (wear SnapshotMessage.decode)
    @Test public void snapshotMessageCarriesTheStampAndTheJson() {
        byte[] m = WatchEventQueue.snapshotMessage(1234L, "{\"v\":2,\"now\":5}");
        assertEquals("1234\n{\"v\":2,\"now\":5}", new String(m, java.nio.charset.StandardCharsets.UTF_8));
        StringBuilder big = new StringBuilder("{\"x\":\"");
        while (big.length() < WatchEventQueue.MESSAGE_MAX) big.append("0123456789");
        big.append("\"}");
        assertNull("too big for a message: the item alone", WatchEventQueue.snapshotMessage(1L, big.toString()));
        assertNull(WatchEventQueue.snapshotMessage(1L, null));
    }

    // watch-wear verification: a snapshot message that waited behind the stills' uploads (one
    // shared thread) reached the watch seconds late, and the watch took the delay for its clock
    // being off, so the phone's rest ended seconds after the wrist's. Now the messages have their
    // own thread and only the newest waits.
    @Test public void onlyTheNewestSnapshotMessageWaits() {
        java.util.List<Runnable> queued = new java.util.ArrayList<>();
        java.util.List<String> ran = new java.util.ArrayList<>();
        WatchEventQueue.LatestOnly q = new WatchEventQueue.LatestOnly(queued::add);
        q.submit(() -> ran.add("a"));
        q.submit(() -> ran.add("b"));
        assertEquals("one run scheduled, not one per message", 1, queued.size());
        queued.remove(0).run();
        assertEquals("a waiting message is replaced by a newer one", java.util.Arrays.asList("b"), ran);
        // while one is being sent, two more come: the newer of them goes next, the other never
        q.submit(() -> { ran.add("c"); q.submit(() -> ran.add("d")); q.submit(() -> ran.add("e")); });
        queued.remove(0).run();
        assertEquals(java.util.Arrays.asList("b", "c", "e"), ran);
        assertEquals(0, queued.size());
        // a job that throws does not stop the ones after it
        q.submit(() -> { throw new IllegalStateException("watch gone"); });
        queued.remove(0).run();
        q.submit(() -> ran.add("f"));
        queued.remove(0).run();
        assertEquals("f", ran.get(ran.size() - 1));
    }

    @Test
    public void enforcesVerifiedSourceProvenance() {
        String hrSpoof = "{\"id\":\"hr-g\",\"type\":\"workoutHr\",\"wid\":\"w-1\",\"_src\":\"wear\",\"at\":1000}";
        assertNull(WatchEventQueue.add(new JSONArray(), hrSpoof, 1, "garmin"));
        assertNull(WatchEventQueue.add(new JSONArray(), hrSpoof, 1, "notification"));

        JSONArray q = WatchEventQueue.add(new JSONArray(), hrSpoof, 1, "wear");
        assertEquals("wear", q.optJSONObject(0).optString("source"));
        assertEquals(false, q.optJSONObject(0).optJSONObject("event").has("_src"));
        assertEquals("wear", WatchEventQueue.events(q).optJSONObject(0).optString("_src"));

        String setEvent = "{\"id\":\"s-g\",\"type\":\"setDone\",\"wid\":\"w-1\",\"at\":2000}";
        q = WatchEventQueue.add(q, setEvent, 2, "garmin");
        assertEquals(false, q.optJSONObject(1).has("source"));
        assertEquals(false, WatchEventQueue.events(q).optJSONObject(1).has("_src"));

        q = WatchEventQueue.add(new JSONArray(), hrSpoof, 1);
        assertEquals(false, q.optJSONObject(0).has("source"));
        assertEquals(false, q.optJSONObject(0).optJSONObject("event").has("_src"));
        assertEquals(false, WatchEventQueue.events(q).optJSONObject(0).has("_src"));
    }

    @Test
    public void repairsLegacyWorkoutHrOnVerifiedWearResend() {
        String legacyHr = "{\"id\":\"hr-legacy\",\"type\":\"workoutHr\",\"wid\":\"w-1\",\"at\":1000,\"samples\":[[1000,140]]}";
        JSONArray q = WatchEventQueue.add(new JSONArray(), legacyHr, 5);
        assertEquals(1, q.length());
        assertEquals(false, q.optJSONObject(0).has("source"));
        assertEquals(false, WatchEventQueue.events(q).optJSONObject(0).has("_src"));

        // Non-wear resend cannot overwrite or satisfy provenance.
        assertNull(WatchEventQueue.add(q, legacyHr, 9, "garmin"));
        assertEquals(false, WatchEventQueue.events(q).optJSONObject(0).has("_src"));

        // Verified Wear OS resend repairs the queued row in place while keeping its original seq.
        JSONArray repaired = WatchEventQueue.add(q, legacyHr, 9, "wear");
        assertEquals(1, repaired.length());
        assertEquals(5L, repaired.optJSONObject(0).optLong("seq"));
        assertEquals("wear", repaired.optJSONObject(0).optString("source"));
        assertEquals(false, repaired.optJSONObject(0).optJSONObject("event").has("_src"));
        assertEquals("wear", WatchEventQueue.events(repaired).optJSONObject(0).optString("_src"));
    }

    @Test
    public void treatsPreUpgradeSenderSpoofedSourceAsUnverifiedUntilVerifiedWearResend() {
        String rawLegacyQueue = "[{\"seq\":5,\"event\":{\"id\":\"hr-spoof\",\"type\":\"workoutHr\",\"wid\":\"w-1\",\"_src\":\"wear\",\"at\":1000,\"samples\":[[1000,140]]}}]";
        JSONArray legacy = WatchEventQueue.parse(rawLegacyQueue);
        assertEquals(1, legacy.length());
        assertEquals(false, WatchEventQueue.events(legacy).optJSONObject(0).has("_src"));

        String resend = "{\"id\":\"hr-spoof\",\"type\":\"workoutHr\",\"wid\":\"w-1\",\"_src\":\"wear\",\"at\":1000,\"samples\":[[1000,140]]}";
        assertNull(WatchEventQueue.add(legacy, resend, 9, "garmin"));
        assertEquals(false, WatchEventQueue.events(legacy).optJSONObject(0).has("_src"));

        JSONArray repaired = WatchEventQueue.add(legacy, resend, 9, "wear");
        assertEquals(1, repaired.length());
        assertEquals(5L, repaired.optJSONObject(0).optLong("seq"));
        assertEquals("wear", repaired.optJSONObject(0).optString("source"));
        assertEquals(false, repaired.optJSONObject(0).optJSONObject("event").has("_src"));
        assertEquals("wear", WatchEventQueue.events(repaired).optJSONObject(0).optString("_src"));
    }
}
