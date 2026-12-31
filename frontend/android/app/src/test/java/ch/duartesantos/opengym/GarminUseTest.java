package ch.duartesantos.opengym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class GarminUseTest {
    @Test public void withoutGarminConnectItSaysSoAndKeepsSaying() {
        assertEquals("no-gcm", GarminUse.stateOnUse("off", false, false));
        // the page asks again 3 s later: still no-gcm, never "starting" (QA66: "Checking…" for good)
        assertEquals("no-gcm", GarminUse.stateOnUse("no-gcm", false, false));
    }

    @Test public void garminConnectInstalledLaterStartsTheSdk() {
        assertEquals("starting", GarminUse.stateOnUse("no-gcm", false, true));
        assertEquals("starting", GarminUse.stateOnUse("off", false, true));
    }

    @Test public void aRunningOrStartingLinkIsLeftAlone() {
        assertEquals("ready", GarminUse.stateOnUse("ready", true, true));
        assertEquals("starting", GarminUse.stateOnUse("starting", false, false));
        assertEquals("error", GarminUse.stateOnUse("error", false, true));
        assertEquals("no-gcm", GarminUse.stateOnUse("no-gcm", true, false));
    }

    @Test public void aStartThatNeverComesUpIsTriedAgainThenSaysSo() {
        // Garmin Connect's service did not answer: "Checking…" must end (retry, retry, error)
        assertEquals("retry", GarminUse.onStartTimeout(1));
        assertEquals("retry", GarminUse.onStartTimeout(2));
        assertEquals("error", GarminUse.onStartTimeout(GarminUse.MAX_TRIES));
        assertEquals("error", GarminUse.onStartTimeout(GarminUse.MAX_TRIES + 1));
    }

    @Test public void lookAgainStartsOverOnlyFromADeadEnd() {
        assertTrue(GarminUse.restartsOnLookAgain("error"));
        // Garmin Connect was too old and has been updated since: nobody tells the SDK
        assertTrue(GarminUse.restartsOnLookAgain("gcm-upgrade"));
        assertFalse(GarminUse.restartsOnLookAgain("ready"));
        assertFalse(GarminUse.restartsOnLookAgain("starting"));
        assertFalse(GarminUse.restartsOnLookAgain("no-gcm"));
        assertFalse(GarminUse.restartsOnLookAgain("off"));
    }

    @Test public void notInstalledOnlyCountsFromAWatchThatIsThere() {
        assertTrue(GarminUse.trustsNotInstalled(true, false));
        // out of reach: Garmin Connect cannot ask the watch, what was known before stands
        assertFalse(GarminUse.trustsNotInstalled(false, false));
        // its openGym has just talked to us: Garmin Connect is wrong (#2144)
        assertFalse(GarminUse.trustsNotInstalled(true, true));
    }

    @Test public void aWrongNotInstalledDoesNotBlockSendingForGood() {
        // installed, or not known yet: every snapshot
        assertTrue(GarminUse.sendsTo(true, true, false, null, null));
        assertTrue(GarminUse.sendsTo(true, null, false, null, null));
        // "not installed" (#2144): one try per workout, and one without a workout
        assertTrue(GarminUse.sendsTo(true, false, false, "w1", null));
        assertFalse(GarminUse.sendsTo(true, false, false, "w1", "w1"));
        assertTrue(GarminUse.sendsTo(true, false, false, "w2", "w1"));
        assertTrue(GarminUse.sendsTo(true, false, false, null, null));
        assertFalse(GarminUse.sendsTo(true, false, false, null, GarminUse.tryKey(null)));
        assertTrue(GarminUse.sendsTo(true, false, false, "w1", GarminUse.tryKey(null)));
        // one got through: the rest follow
        assertTrue(GarminUse.sendsTo(true, false, true, "w1", "w1"));
        assertTrue(GarminUse.sendsTo(true, false, true, null, "w1"));
        // out of reach: nothing
        assertFalse(GarminUse.sendsTo(false, true, true, "w1", null));
    }

    private static Map<String, Object> snap(String name, long now) {
        Map<String, Object> m = new HashMap<>();
        m.put("name", name);
        m.put("now", now);
        return m;
    }

    @Test public void onlyTheNewestWaitsBehindTheOneOnItsWay() {
        GarminUse.Lane l = new GarminUse.Lane();
        l.put(snap("a", 1), false, 1000);
        assertEquals("a", l.take(1000).get("name"));
        int a = l.number();
        l.put(snap("b", 2), false, 1400);
        assertNull(l.take(1400));
        l.put(snap("c", 3), false, 1800);
        assertNull(l.take(1800));
        assertTrue(l.done(a, true));
        assertTrue(l.waiting());
        // b is never sent: c has all it said
        assertEquals("c", l.take(5000).get("name"));
        assertTrue(l.done(l.number(), true));
        assertNull(l.take(5001));
    }

    @Test public void aSendNeverAnsweredDoesNotHoldTheRestForGood() {
        GarminUse.Lane l = new GarminUse.Lane();
        l.put(snap("a", 1), false, 0);
        l.take(0);
        int a = l.number();
        l.put(snap("b", 2), false, 100);
        assertNull(l.take(GarminUse.Lane.WAIT_MS - 1));
        assertEquals("b", l.take(GarminUse.Lane.WAIT_MS).get("name"));
        // the late answer to a says nothing about b, which is still on its way
        assertFalse(l.done(a, true));
        l.put(snap("c", 3), false, GarminUse.Lane.WAIT_MS + 1);
        assertNull(l.take(GarminUse.Lane.WAIT_MS + 1));
    }

    @Test public void theSameAnswerToAHelloGoesOnce() {
        GarminUse.Lane l = new GarminUse.Lane();
        l.put(snap("a", 1), true, 0);
        assertNotNull(l.take(0));
        // the page's copy, half a second later (only its clock differs)
        l.put(snap("a", 500), false, 500);
        assertFalse(l.waiting());
        assertTrue(l.done(l.number(), true));
        // the watch app started once more: it has nothing, so it goes again
        l.put(snap("a", 1), true, 900);
        assertNotNull(l.take(900));
        assertTrue(l.done(l.number(), false));
        // that one was lost: the page's copy goes
        l.put(snap("a", 1), false, 1000);
        assertNotNull(l.take(1000));
    }

    @Test public void aLostAnswerToAHelloGoesAgainThoughThePageSentItsCopy() {
        GarminUse.Lane l = new GarminUse.Lane();
        l.put(snap("a", 1), true, 0);
        l.take(0);
        int n = l.number();
        // the page's copy is left out while the answer is on its way ...
        Map<String, Object> copy = snap("a", 500);
        l.put(copy, false, 500);
        assertFalse(l.waiting());
        assertFalse(l.stillLatest(n, copy));
        // ... and the answer is lost: the copy is the latest now, and says the same
        assertTrue(l.done(n, false));
        assertTrue(l.stillLatest(n, copy));
        // not once the phone has something newer, or another send went
        assertFalse(l.stillLatest(n, snap("b", 600)));
        l.put(copy, true, 2500);
        assertFalse(l.stillLatest(n, copy));
        l.take(2500);
        assertTrue(l.done(l.number(), false));
        assertFalse(l.stillLatest(n, copy));
    }

    @Test public void aSnapshotLostOnTheWayGoesOnceMore() {
        assertTrue(GarminUse.sendsAgain("FAILURE_DURING_TRANSFER", true));
        assertTrue(GarminUse.sendsAgain("FAILURE_UNKNOWN", true));
        // only once, and not what will never get through or a watch that is away
        assertFalse(GarminUse.sendsAgain("FAILURE_DURING_TRANSFER", false));
        assertFalse(GarminUse.sendsAgain("FAILURE_MESSAGE_TOO_LARGE", true));
        assertFalse(GarminUse.sendsAgain("FAILURE_DEVICE_NOT_CONNECTED", true));
        assertFalse(GarminUse.sendsAgain("SUCCESS", true));
        assertFalse(GarminUse.sendsAgain(null, true));
    }
}
