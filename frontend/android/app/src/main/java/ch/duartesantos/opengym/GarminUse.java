package ch.duartesantos.opengym;

import java.util.HashMap;
import java.util.Map;

/**
 * What opening Settings → Garmin (it asks every 3 s) does to the Garmin link's state (GarminLink,
 * src/ciq). Plain Java so the JVM tests reach it from every build.
 */
final class GarminUse {
    private GarminUse() {}

    /**
     * The state after an ask. Only "off" and "no-gcm" move, and only while the SDK is not up:
     * to "starting" when Garmin Connect is on the phone (the SDK starts), else "no-gcm" at once.
     * Setting "starting" without Garmin Connect, as before, made every ask answer "starting" and
     * left the page on "Checking…" for good (QA66).
     */
    static String stateOnUse(String state, boolean sdkUp, boolean gcmInstalled) {
        if (sdkUp || !("off".equals(state) || "no-gcm".equals(state))) return state;
        return gcmInstalled ? "starting" : "no-gcm";
    }

    /** How long a start may take before it is tried again, and how soon after Garmin Connect went away. */
    static final long START_WAIT_MS = 15000;
    static final long REVIVE_MS = 3000;
    static final int MAX_TRIES = 3;

    /**
     * A start that has not come up after START_WAIT_MS (Garmin Connect's service did not answer:
     * it is being updated, or the system would not bind it): "retry" up to MAX_TRIES in a row,
     * then "error", which says so in Settings → Garmin instead of "Checking…" for good.
     */
    static String onStartTimeout(int tries) {
        return tries < MAX_TRIES ? "retry" : "error";
    }

    /**
     * Whether "Look again" starts the link over: from the states that do not end by themselves.
     * "gcm-upgrade" stays until Garmin Connect was updated, and nobody tells us when; "error" is
     * the end of the retries; "starting" has its own retries, "ready" only asks for the watches.
     */
    static boolean restartsOnLookAgain(String state) {
        return "error".equals(state) || "gcm-upgrade".equals(state);
    }

    /**
     * Whether Garmin Connect's "not installed" counts. It answers that for a watch it cannot ask
     * (out of reach) as well, and taking it would say "openGym isn’t on it yet" about a watch that
     * has it, and stop the snapshots until it said hello again. Nor from a watch whose openGym has
     * talked to this phone since the app started (`spoke`): the watch itself knows better (#2144).
     */
    static boolean trustsNotInstalled(boolean connected, boolean spoke) {
        return connected && !spoke;
    }

    /**
     * Whether a snapshot goes to this watch. Garmin Connect says "not installed" about some watches
     * that have openGym (a fenix 9, #2144), and taking its word blocked them for good. So one it says
     * that about gets a try once per workout and once without one (`wid`, null for none; `tried`:
     * tryKey of the last try), and all that follow once a message got through (`took`).
     */
    static boolean sendsTo(boolean connected, Boolean installed, boolean took, String wid, String tried) {
        if (!connected) return false;
        return !Boolean.FALSE.equals(installed) || took || !tryKey(wid).equals(tried);
    }

    static String tryKey(String wid) { return wid == null ? "" : wid; }

    /**
     * What waits for one watch: one snapshot on its way at a time, and behind it only the newest.
     * A snapshot is the whole state, so an older one is of no use once there is a newer; handed to
     * Garmin Connect one after the other they queued up there on a slow link, and the watch played
     * through them all before it showed what the phone did last (#2167). Used on one thread.
     */
    static final class Lane {
        /** A send Garmin Connect never answered is given up on after this (the watch gives up on its own after 45 s). */
        static final long WAIT_MS = 20000;
        /** So soon after the same content, the page's copy of it is left out. */
        static final long SAME_MS = 5000;

        private Map<String, Object> next;
        private Map<String, Object> sent;
        private boolean busy = false;
        private boolean lost = false;
        private long at = 0;
        private int no = 0;

        /**
         * A snapshot for the watch. `again`: it is meant to go even if it went a moment ago (the
         * watch app just started, or connected). Without it the same content is left out: a hello
         * is answered here at once and by the page as well.
         */
        void put(Map<String, Object> snap, boolean again, long now) {
            if (!again && !lost && sent != null && next == null && now - at < SAME_MS && same(snap, sent)) return;
            next = snap;
        }

        /** What goes now, or null (nothing waits, or one is on its way): number() is this send's. */
        Map<String, Object> take(long now) {
            if (next == null || (busy && now - at < WAIT_MS)) return null;
            sent = next;
            next = null;
            busy = true;
            lost = false;
            at = now;
            no += 1;
            return sent;
        }

        int number() { return no; }

        /** Garmin Connect's answer to send `n`. False for one given up on before: it counts for nothing. */
        boolean done(int n, boolean ok) {
            if (n != no || !busy) return false;
            busy = false;
            lost = !ok;
            return true;
        }

        /** Something newer waits. */
        boolean waiting() { return next != null; }

        /**
         * Whether send `n`, lost on the way, is still what this watch should have: nothing went or
         * waits since, and the page's latest says the same. By content: the page's own copy of it,
         * left out by put while this one was on its way, is another object.
         */
        boolean stillLatest(int n, Map<String, Object> latest) {
            return n == no && !busy && next == null && sent != null && latest != null && same(sent, latest);
        }

        private static boolean same(Map<String, Object> a, Map<String, Object> b) {
            if (a == b) return true;
            Map<String, Object> x = new HashMap<>(a), y = new HashMap<>(b);
            x.remove("now");
            y.remove("now");
            return x.equals(y);
        }
    }

    static final long RESEND_MS = 2000;

    /**
     * Whether a snapshot that did not get through goes once more by itself: when it was lost on
     * the way (the watch is still connected), and only the first time. A watch that is not
     * connected gets the latest when it connects; a message Garmin Connect will never take (too
     * large, a type it cannot carry) is not sent again.
     */
    static boolean sendsAgain(String status, boolean first) {
        return first && ("FAILURE_DURING_TRANSFER".equals(status) || "FAILURE_UNKNOWN".equals(status));
    }
}
