package ch.duartesantos.opengym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Calendar;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** The no-nag rule, case for case the same as frontend src/lib/gym-reminder.test.js. */
public class GymReminderRulesTest {
    private static Calendar at(int h, int m) {
        Calendar c = Calendar.getInstance();
        c.clear();
        c.set(2026, Calendar.OCTOBER, 15, h, m, 0);
        return c;
    }

    private static String reason(boolean on, int gyms, String from, String to, String trained, String quiet, long active, String fired, Calendar now) {
        return GymReminderRules.skipReason(on, gyms, from, to, trained, quiet, active, fired, now);
    }

    @Test
    public void goesOffOnANormalDay() {
        assertNull(reason(true, 1, null, null, "2026-10-14", "", 0, "", at(18, 0)));
    }

    @Test
    public void offOrNoGym() {
        assertEquals("off", reason(false, 1, null, null, "", "", 0, "", at(18, 0)));
        assertEquals("off", reason(true, 0, null, null, "", "", 0, "", at(18, 0)));
    }

    @Test
    public void onceADay() {
        assertEquals("fired", reason(true, 1, null, null, "", "", 0, "2026-10-15", at(18, 0)));
        assertNull(reason(true, 1, null, null, "", "", 0, "2026-10-14", at(18, 0)));
    }

    @Test
    public void notAfterTrainingNorOnAnExcusedDay() {
        assertEquals("trained", reason(true, 1, null, null, "2026-10-15", "", 0, "", at(18, 0)));
        assertEquals("quiet", reason(true, 1, null, null, "", "2026-10-15", 0, "", at(18, 0)));
    }

    @Test
    public void notWhileAWorkoutRuns() {
        Calendar now = at(18, 0);
        assertEquals("active", reason(true, 1, null, null, "", "", now.getTimeInMillis() - 3_600_000L, "", now));
        assertNull(reason(true, 1, null, null, "", "", now.getTimeInMillis() - 13 * 3_600_000L, "", now));
    }

    @Test
    public void timeWindowAlsoOvernight() {
        assertEquals("window", reason(true, 1, "06:00", "12:00", "", "", 0, "", at(18, 0)));
        assertNull(reason(true, 1, "06:00", "12:00", "", "", 0, "", at(7, 0)));
        assertTrue(GymReminderRules.inWindow("22:00", "02:00", 23 * 60 + 30));
        assertTrue(GymReminderRules.inWindow("22:00", "02:00", 90));
        assertFalse(GymReminderRules.inWindow("22:00", "02:00", 12 * 60));
        assertTrue(GymReminderRules.inWindow("06:00", "06:00", 3 * 60));
        assertTrue(GymReminderRules.inWindow("6:00", "22:00", 3 * 60));
        assertFalse(GymReminderRules.inWindow("06:00", "22:00", 22 * 60));
    }

    @Test
    public void isoDate() {
        assertEquals("2026-10-15", GymReminderRules.isoOf(at(0, 0)));
        assertEquals(-1, GymReminderRules.minuteOf("24:00"));
        assertEquals(6 * 60 + 5, GymReminderRules.minuteOf("06:05"));
    }

    @Test
    public void approachZoneIsAtLeast800Metres() {
        assertEquals(800, GymReminderRules.approachOf(100), 0.01);
        assertEquals(2500, GymReminderRules.approachOf(500), 0.01);
    }

    @Test
    public void insideNeedsTheRadiusAndAGoodEnoughFix() {
        double[] r = { 100, 100 };
        assertEquals(-1, GymReminderRules.insideOf(new double[] { 400, 900 }, r, 10));
        assertEquals(0, GymReminderRules.insideOf(new double[] { 80, 900 }, r, 10));
        assertEquals(1, GymReminderRules.insideOf(new double[] { 90, 30 }, r, 10));   // the nearer one
        assertEquals(-1, GymReminderRules.insideOf(new double[] { 80, 900 }, r, 350)); // a vague network fix
    }

    @Test
    public void theCheckStopsOnceEveryGymIsBehind() {
        double[] r = { 100, 100 };
        assertFalse(GymReminderRules.awayFromAll(new double[] { 1000, 5000 }, r));
        assertTrue(GymReminderRules.awayFromAll(new double[] { 1100, 5000 }, r));
    }

    @Test
    public void atMostThreeChecksADay() {
        assertTrue(GymReminderRules.mayScan("", 0, "2026-10-15"));
        assertTrue(GymReminderRules.mayScan("2026-10-15", 2, "2026-10-15"));
        assertFalse(GymReminderRules.mayScan("2026-10-15", 3, "2026-10-15"));
        assertTrue(GymReminderRules.mayScan("2026-10-14", 3, "2026-10-15"));
    }

    @Test
    public void leavingAsksOnlyWithAWorkoutRunningAndTheSwitchOn() {
        long now = at(19, 0).getTimeInMillis();
        long started = now - 50 * 60_000L;
        assertTrue(GymReminderRules.asksOnLeave(true, true, started, now));
        assertFalse(GymReminderRules.asksOnLeave(false, true, started, now));
        assertFalse(GymReminderRules.asksOnLeave(true, false, started, now));
        assertFalse(GymReminderRules.asksOnLeave(true, true, 0, now));
        // A session left running since yesterday is not one this leave is about.
        assertFalse(GymReminderRules.asksOnLeave(true, true, now - 13 * 3600_000L, now));
        assertFalse(GymReminderRules.asksOnLeave(true, true, now + 60_000L, now));
    }

    @Test
    public void theWorkoutStartArrivesWhateverItsNumberType() {
        // A millisecond timestamp is past the int range: the page's start time reaches the
        // plugin as a Long, which getDouble dropped, so a leave never asked (#1332).
        assertEquals(1794903630123L, GymReminderRules.millis(1794903630123L));
        assertEquals(1794903630123L, GymReminderRules.millis(1794903630123.0));
        assertEquals(42L, GymReminderRules.millis(42));
        assertEquals(0L, GymReminderRules.millis(null));
        assertEquals(0L, GymReminderRules.millis("1794903630123"));
    }

    @Test
    public void onlyPlacesOnEarthAreWatched() {
        // LocationManager throws IllegalArgumentException for any other (v1.4.5).
        assertTrue(GymReminderRules.validPlace(47.37, 8.54));
        assertTrue(GymReminderRules.validPlace(-90, 180));
        assertFalse(GymReminderRules.validPlace(91, 8));
        assertFalse(GymReminderRules.validPlace(47, -181));
        assertFalse(GymReminderRules.validPlace(Double.NaN, 8));
        assertFalse(GymReminderRules.validPlace(47, Double.POSITIVE_INFINITY));
    }

    // ---------------------------------------------------------------- battery (#1477)

    @Test
    public void cheapFixesWhileFarAndGpsOnlyCloseIn() {
        assertTrue(GymReminderRules.far(new double[] { 700, 900 }, true));
        assertFalse(GymReminderRules.far(new double[] { 390, 900 }, true));
        // once close, cheap again only past 500 m: no flipping at 400 m
        assertFalse(GymReminderRules.far(new double[] { 450 }, false));
        assertTrue(GymReminderRules.far(new double[] { 520 }, false));
        assertEquals(30_000L, GymReminderRules.intervalFor(true));
        assertEquals(15_000L, GymReminderRules.intervalFor(false));
    }

    @Test
    public void belowAndroid12FarNeverStartsWithTheGpsChip() {
        assertEquals("network", GymReminderRules.providersFor(true, 30)[0]);
        assertEquals("gps", GymReminderRules.providersFor(false, 30)[0]);
        assertEquals("fused", GymReminderRules.providersFor(true, 34)[0]);
    }

    @Test
    public void aPhoneThatGetsNoCloserEndsTheCheckAfterFiveMinutes() {
        GymReminderRules.Progress p = new GymReminderRules.Progress();
        long t = 0;
        assertFalse(p.stalled(600, t));
        // sitting at home 600 m out, a little GPS jitter
        assertFalse(p.stalled(620, t += 120_000));
        assertFalse(p.stalled(580, t += 120_000));
        assertTrue(p.stalled(610, t += 61_000));   // 5 min 1 s without coming 75 m closer
    }

    @Test
    public void walkingInKeepsTheCheckGoing() {
        GymReminderRules.Progress p = new GymReminderRules.Progress();
        long t = 0;
        for (double d = 700; d > 250; d -= 80) assertFalse(p.stalled(d, t += 60_000));
        assertFalse(p.stalled(250, t += 4 * 60_000));
    }

    @Test
    public void waitingInTheCarParkDoesNotEndIt() {
        GymReminderRules.Progress p = new GymReminderRules.Progress();
        assertFalse(p.stalled(150, 0));
        assertFalse(p.stalled(150, 10 * 60_000));
    }

    @Test
    public void nearestEdgeIsDistanceMinusRadius() {
        assertEquals(0, GymReminderRules.nearestEdge(new double[] { 80 }, new double[] { 100 }), 0.001);
        assertEquals(300, GymReminderRules.nearestEdge(new double[] { 400, 900 }, new double[] { 100, 100 }), 0.001);
    }

    @Test
    public void scanIgnoresSwitchedOffAndInvalidGyms() throws Exception {
        JSONArray gyms = new JSONArray()
                .put(new JSONObject().put("id", "off-gym").put("lat", 47.37).put("lng", 8.54).put("radius", 100).put("off", true))
                .put(new JSONObject().put("id", "bad-gym").put("lat", 91.0).put("lng", 8.54).put("radius", 100))
                .put(new JSONObject().put("id", "missing-coords").put("radius", 100))
                .put(new JSONObject().put("id", "active-gym").put("lat", 47.38).put("lng", 8.55).put("radius", 100));
        // Pretend the user stands right on the switched-off and invalid coordinates, 600 m from active-gym.
        GymReminderRules.Scan scan = GymReminderRules.scanGyms(gyms, 20, (lat, lng) -> lat < 47.375 || lat > 90 ? 10 : 600);
        assertEquals(-1, GymReminderRules.insideOf(scan.dist, scan.radius, 10));
        assertFalse(GymReminderRules.awayFromAll(scan.dist, scan.radius));
        assertEquals(500, GymReminderRules.nearestEdge(scan.dist, scan.radius), 0.001);
        assertTrue(GymReminderRules.far(scan.dist, true));
        // Once away from the active gym, nearby switched-off gyms do not keep the scan alive.
        GymReminderRules.Scan left = GymReminderRules.scanGyms(gyms, 20, (lat, lng) -> lat < 47.375 ? 10 : 1200);
        assertEquals(-1, GymReminderRules.insideOf(left.dist, left.radius, 10));
        assertTrue(GymReminderRules.awayFromAll(left.dist, left.radius));
        // Inside the active gym matches the active gym's id, never an earlier disabled entry.
        GymReminderRules.Scan inside = GymReminderRules.scanGyms(gyms, 20, (lat, lng) -> 30);
        assertEquals(3, GymReminderRules.insideOf(inside.dist, inside.radius, 10));
        assertEquals("active-gym", inside.ids[3]);
    }
}
