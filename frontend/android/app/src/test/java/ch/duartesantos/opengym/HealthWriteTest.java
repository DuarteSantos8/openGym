package ch.duartesantos.opengym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord;
import androidx.health.connect.client.records.ExerciseSessionRecord;
import androidx.health.connect.client.records.HeartRateRecord;
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord;
import androidx.health.connect.client.records.WeightRecord;
import androidx.health.connect.client.records.metadata.Device;
import androidx.health.connect.client.records.metadata.Metadata;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

// v1.4.5 (after TestFlight 59): every record Health Connect would throw for is left out on its own,
// and the rest of the write still goes through.
public class HealthWriteTest {
    private static final long NOW = 1_793_000_000_000L;
    private static final long HOUR = 3_600_000L;

    private static JSONObject session(Object id, Object start, Object end) throws Exception {
        JSONObject s = new JSONObject();
        if (id != null) s.put("id", id);
        if (start != null) s.put("start", start);
        if (end != null) s.put("end", end);
        s.put("type", "strength_training");
        s.put("title", "Push");
        return s;
    }

    private static JSONObject weighIn(Object id, Object time, Object kg) throws Exception {
        JSONObject w = new JSONObject();
        if (id != null) w.put("id", id);
        if (time != null) w.put("time", time);
        if (kg != null) w.put("kg", kg);
        return w;
    }

    private static HealthWrite.Batch build(boolean kcal, JSONObject... sessions) {
        return HealthWrite.build(new JSONArray(Arrays.asList(sessions)), new JSONArray(), kcal, 1, NOW);
    }

    private static HealthWrite.Batch build(boolean kcal, boolean hr, JSONObject... sessions) {
        return HealthWrite.build(new JSONArray(Arrays.asList(sessions)), new JSONArray(), kcal, hr, 1, NOW);
    }

    private static HealthWrite.Batch build(boolean kcal, boolean totalKcal, boolean hr, JSONObject... sessions) {
        return HealthWrite.build(new JSONArray(Arrays.asList(sessions)), new JSONArray(), kcal, totalKcal, hr, 1, NOW);
    }

    @Test
    public void anOrdinaryWorkoutWithItsCalories() throws Exception {
        JSONObject s = session("opengym-w-1", NOW - 2 * HOUR, NOW - HOUR).put("kcal", 320);
        HealthWrite.Batch b = build(true, s);
        assertEquals(2, b.records.size());
        ExerciseSessionRecord rec = (ExerciseSessionRecord) b.records.get(0);
        assertEquals(ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING, rec.getExerciseType());
        assertEquals(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, rec.getMetadata().getRecordingMethod());
        assertEquals(Device.TYPE_PHONE, rec.getMetadata().getDevice().getType());
        ActiveCaloriesBurnedRecord activeRec = (ActiveCaloriesBurnedRecord) b.records.get(1);
        assertEquals(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, activeRec.getMetadata().getRecordingMethod());
        assertEquals(Device.TYPE_PHONE, activeRec.getMetadata().getDevice().getType());
        assertEquals(320, activeRec.getEnergy().getKilocalories(), 1e-9);
        assertEquals(Arrays.asList("opengym-w-1", "opengym-w-1"), b.owners);
        assertTrue(b.skipped.isEmpty());
    }

    @Test
    public void totalCaloriesBurnedRecordMatchesSessionAndPermission() throws Exception {
        long s0 = NOW - 2 * HOUR, s1 = NOW - HOUR;
        JSONObject s = session("opengym-w-1", s0, s1).put("kcal", 320).put("totalKcal", 400);
        HealthWrite.Batch withoutTotal = build(true, false, false, s);
        assertEquals(2, withoutTotal.records.size());

        HealthWrite.Batch withTotal = build(true, true, false, s);
        assertEquals(3, withTotal.records.size());
        ExerciseSessionRecord ex = (ExerciseSessionRecord) withTotal.records.get(0);
        ActiveCaloriesBurnedRecord active = (ActiveCaloriesBurnedRecord) withTotal.records.get(1);
        TotalCaloriesBurnedRecord total = (TotalCaloriesBurnedRecord) withTotal.records.get(2);
        assertEquals(ex.getStartTime(), total.getStartTime());
        assertEquals(ex.getEndTime(), total.getEndTime());
        assertEquals("opengym-w-1-kcal", active.getMetadata().getClientRecordId());
        assertEquals(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, active.getMetadata().getRecordingMethod());
        assertEquals(Device.TYPE_PHONE, active.getMetadata().getDevice().getType());
        assertEquals("opengym-w-1-total-kcal", total.getMetadata().getClientRecordId());
        assertEquals(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, total.getMetadata().getRecordingMethod());
        assertEquals(Device.TYPE_PHONE, total.getMetadata().getDevice().getType());
        assertEquals(400, total.getEnergy().getKilocalories(), 1e-9);
        assertEquals(Arrays.asList("opengym-w-1", "opengym-w-1", "opengym-w-1"), withTotal.owners);
        assertTrue(withTotal.skipped.isEmpty());

        // Total calories alone without active calories permission: still written.
        HealthWrite.Batch onlyTotal = build(false, true, false, s);
        assertEquals(2, onlyTotal.records.size());
        assertTrue(onlyTotal.records.get(1) instanceof TotalCaloriesBurnedRecord);
    }

    @Test
    public void totalCaloriesRespects24HourLimitAndValidation() throws Exception {
        // Over 24 h: session goes in without total calories.
        JSONObject forgotten = session("long", NOW - 30 * HOUR, NOW).put("totalKcal", 900);
        assertEquals(1, build(false, true, false, forgotten).records.size());
        // Exactly 24 h: still includes total calories.
        JSONObject day = session("day", NOW - 24 * HOUR, NOW).put("totalKcal", 900);
        assertEquals(2, build(false, true, false, day).records.size());

        for (Object k : new Object[] { 0, -5, 20_001, 1e12, "lots", true }) {
            HealthWrite.Batch b = build(false, true, false, session("a", NOW - 2 * HOUR, NOW - HOUR).put("totalKcal", k));
            assertEquals("totalKcal " + k, 1, b.records.size());
            assertTrue(b.skipped.isEmpty());
        }
        assertEquals(2, build(false, true, false, session("a", NOW - 2 * HOUR, NOW - HOUR).put("totalKcal", 20_000)).records.size());
    }

    @Test
    public void sessionWithoutSegmentsCarriesTotalCaloriesAndHeartRate() throws Exception {
        long s0 = NOW - 2 * HOUR, s1 = NOW - HOUR;
        JSONArray hr = new JSONArray().put(new JSONArray().put(s0 + 60_000).put(130));
        JSONObject s = session("opengym-w-1", s0, s1).put("kcal", 250).put("totalKcal", 330).put("hr", hr);
        HealthWrite.Batch b = build(true, true, true, s);
        assertEquals(4, b.records.size());
        ExerciseSessionRecord ex = (ExerciseSessionRecord) b.records.get(0);
        assertTrue(ex.getSegments().isEmpty());
        assertTrue(b.records.get(1) instanceof ActiveCaloriesBurnedRecord);
        assertTrue(b.records.get(2) instanceof TotalCaloriesBurnedRecord);
        assertTrue(b.records.get(3) instanceof HeartRateRecord);
        assertTrue(b.skipped.isEmpty());
    }

    @Test
    public void heartRateRecordMatchesSessionTimestampsAndMetadata() throws Exception {
        long s0 = NOW - 2 * HOUR, s1 = NOW - HOUR;
        JSONArray hr = new JSONArray()
                .put(new JSONArray().put(s0 + 120_000).put(148))
                .put(new JSONArray().put(s0).put(112))
                .put(new JSONArray().put(s0 + 60_000).put(130))
                .put(new JSONArray().put(s0 + 60_000).put(135))  // duplicate timestamp: deduped
                .put(new JSONArray().put(s1).put(122));
        JSONObject s = session("opengym-w-1", s0, s1).put("kcal", 320).put("hr", hr).put("hrSrc", "watch");
        HealthWrite.Batch b = build(true, true, s);
        assertEquals(3, b.records.size());
        ExerciseSessionRecord ex = (ExerciseSessionRecord) b.records.get(0);
        HeartRateRecord rec = (HeartRateRecord) b.records.get(2);
        assertEquals(ex.getStartTime(), rec.getStartTime());
        assertEquals(ex.getEndTime(), rec.getEndTime());
        assertEquals("opengym-w-1-hr", rec.getMetadata().getClientRecordId());
        assertEquals(1L, rec.getMetadata().getClientRecordVersion());
        assertEquals(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, rec.getMetadata().getRecordingMethod());
        assertEquals(Device.TYPE_WATCH, rec.getMetadata().getDevice().getType());
        assertEquals(4, rec.getSamples().size());
        assertEquals(s0, rec.getSamples().get(0).getTime().toEpochMilli());
        assertEquals(112, rec.getSamples().get(0).getBeatsPerMinute());
        assertEquals(s0 + 60_000, rec.getSamples().get(1).getTime().toEpochMilli());
        assertEquals(s0 + 120_000, rec.getSamples().get(2).getTime().toEpochMilli());
        assertEquals(s1, rec.getSamples().get(3).getTime().toEpochMilli());
        assertEquals(Arrays.asList("opengym-w-1", "opengym-w-1", "opengym-w-1"), b.owners);
        assertTrue(b.skipped.isEmpty());

        HeartRateRecord derived = (HeartRateRecord) build(false, true, session("opengym-w-2", s0, s1).put("hr", hr)).records.get(1);
        assertEquals("opengym-w-2-hr", derived.getMetadata().getClientRecordId());
        assertEquals(1L, derived.getMetadata().getClientRecordVersion());
        assertEquals(Metadata.RECORDING_METHOD_UNKNOWN, derived.getMetadata().getRecordingMethod());
        assertNull(derived.getMetadata().getDevice());

        HeartRateRecord nonWatch = (HeartRateRecord) build(false, true, session("opengym-w-3", s0, s1).put("hr", hr).put("hrSrc", "hc")).records.get(1);
        assertEquals("opengym-w-3-hr", nonWatch.getMetadata().getClientRecordId());
        assertEquals(1L, nonWatch.getMetadata().getClientRecordVersion());
        assertEquals(Metadata.RECORDING_METHOD_UNKNOWN, nonWatch.getMetadata().getRecordingMethod());
        assertNull(nonWatch.getMetadata().getDevice());
    }

    @Test
    public void heartRateOnlyWithThePermissionAndUnder24Hours() throws Exception {
        long s0 = NOW - 2 * HOUR, s1 = NOW - HOUR;
        JSONArray hr = new JSONArray().put(new JSONArray().put(s0 + 60_000).put(130));
        assertEquals(1, build(false, false, session("a", s0, s1).put("hr", hr)).records.size());
        assertEquals(2, build(false, true, session("a", s0, s1).put("hr", hr)).records.size());
        // Over 24 h: session goes in without HR.
        JSONArray longHr = new JSONArray().put(new JSONArray().put(NOW - 20 * HOUR).put(120));
        assertEquals(1, build(false, true, session("long", NOW - 30 * HOUR, NOW).put("hr", longHr)).records.size());
        // Exactly 24 h: still includes HR.
        assertEquals(2, build(false, true, session("day", NOW - 24 * HOUR, NOW).put("hr", longHr)).records.size());
    }

    @Test
    public void badHeartRateSamplesAreFilteredAndNeverDropTheSession() throws Exception {
        long s0 = NOW - 2 * HOUR, s1 = NOW - HOUR;
        JSONArray mixed = new JSONArray()
                .put(new JSONArray().put(s0 - 1).put(120))      // before start
                .put(new JSONArray().put(s1 + 1).put(120))      // after end
                .put(new JSONArray().put(s0 + 1000).put(20))    // too low
                .put(new JSONArray().put(s0 + 2000).put(260))   // too high
                .put(new JSONArray().put("bad").put(120))
                .put("not-a-pair")
                .put(new JSONArray().put(s0 + 60_000).put(132)); // valid
        HealthWrite.Batch b = build(false, true, session("a", s0, s1).put("hr", mixed));
        assertEquals(2, b.records.size());
        assertEquals(1, ((HeartRateRecord) b.records.get(1)).getSamples().size());
        assertEquals(132, ((HeartRateRecord) b.records.get(1)).getSamples().get(0).getBeatsPerMinute());

        // Only invalid samples or wrong type: session still written, no HeartRateRecord.
        HealthWrite.Batch none = build(false, true, session("b", s0, s1).put("hr", "oops"),
                session("c", s0, s1).put("hr", new JSONArray().put(new JSONArray().put(s0 - 1000).put(120))));
        assertEquals(2, none.records.size());
        assertTrue(none.records.get(0) instanceof ExerciseSessionRecord);
        assertTrue(none.records.get(1) instanceof ExerciseSessionRecord);
        assertTrue(none.skipped.isEmpty());
    }

    @Test
    public void denseHeartRateRecordsAllowUpTo4000SamplesAndChunkBySampleBudget() throws Exception {
        long s0 = NOW - 6 * HOUR, s1 = NOW - HOUR;
        JSONArray hr = new JSONArray();
        for (int i = 0; i < 4500; i++) hr.put(new JSONArray().put(s0 + i * 4_000L).put(120 + (i % 40)));
        HealthWrite.Batch one = build(false, true, session("w1", s0, s1).put("hr", hr));
        assertEquals(2, one.records.size());
        assertEquals(HealthWrite.MAX_HR_SAMPLES, ((HeartRateRecord) one.records.get(1)).getSamples().size());

        // Three sessions with 2000 samples each (6000 total) split across chunks under a 4000-sample budget,
        // keeping each session together with its companion HeartRateRecord.
        JSONArray hr2k = new JSONArray();
        for (int i = 0; i < 2000; i++) hr2k.put(new JSONArray().put(s0 + i * 5_000L).put(130));
        HealthWrite.Batch three = build(false, true,
                session("a", s0, s1).put("hr", hr2k),
                session("b", s0, s1).put("hr", hr2k),
                session("c", s0, s1).put("hr", hr2k));
        java.util.List<int[]> ranges = HealthWrite.chunks(three.records, 500, HealthWrite.CHUNK_HR_SAMPLES);
        assertEquals(2, ranges.size());
        assertEquals(0, ranges.get(0)[0]);
        assertEquals(4, ranges.get(0)[1]); // a(ex+hr=2000), b(ex+hr=4000)
        assertEquals(4, ranges.get(1)[0]);
        assertEquals(6, ranges.get(1)[1]); // c(ex+hr=2000)

        // maxRecords boundary also keeps each session with all of its companions (kcal, totalKcal, hr).
        JSONArray hr1 = new JSONArray().put(new JSONArray().put(s0 + 5_000L).put(130));
        HealthWrite.Batch withCompanions = build(true, true, true,
                session("x", s0, s1).put("kcal", 250).put("totalKcal", 320).put("hr", hr1),
                session("y", s0, s1).put("kcal", 250).put("totalKcal", 320).put("hr", hr1));
        java.util.List<int[]> capped = HealthWrite.chunks(withCompanions.records, 5, HealthWrite.CHUNK_HR_SAMPLES);
        assertEquals(2, capped.size());
        assertEquals(0, capped.get(0)[0]);
        assertEquals(4, capped.get(0)[1]);
        assertEquals(4, capped.get(1)[0]);
        assertEquals(8, capped.get(1)[1]);
    }

    @Test
    public void hrRemovalDeletesWithPermissionAndPreservesPendingWithoutPermission() {
        HealthWrite.HrRemoval granted = HealthWrite.planHrRemoval(
                Arrays.asList("opengym-w-1", "opengym-w-2"),
                Arrays.asList("opengym-w-1", "opengym-w-3"),
                true);
        assertEquals(Arrays.asList("opengym-w-1-hr", "opengym-w-2-hr", "opengym-w-3-hr"), granted.delete);
        assertTrue(granted.left.isEmpty());

        // Permission revoked after export: HR deletion cannot run and stays pending in `left`.
        HealthWrite.HrRemoval revoked = HealthWrite.planHrRemoval(
                Arrays.asList("opengym-w-1", "opengym-w-2"),
                Arrays.asList("opengym-w-1"),
                false);
        assertTrue(revoked.delete.isEmpty());
        assertEquals(Arrays.asList("opengym-w-1"), revoked.left);

        // Sessions that never exported HR are not marked left when permission is absent.
        HealthWrite.HrRemoval noneExported = HealthWrite.planHrRemoval(
                Arrays.asList("opengym-w-2"),
                java.util.Collections.emptyList(),
                false);
        assertTrue(noneExported.delete.isEmpty());
        assertTrue(noneExported.left.isEmpty());
    }

    @Test
    public void caloriesOnlyWithThePermission() throws Exception {
        assertEquals(1, build(false, session("a", NOW - 2 * HOUR, NOW - HOUR).put("kcal", 320)).records.size());
    }

    @Test
    public void aForgottenWorkoutGoesInWithoutCaloriesOrSegments() throws Exception {
        // The owner's case on the iPhone: a workout left open for more than a day.
        JSONObject seg = new JSONObject().put("start", NOW - 30 * HOUR + 60_000).put("end", NOW - 30 * HOUR + 90_000).put("type", "bench_press").put("reps", 8);
        JSONObject s = session("a", NOW - 30 * HOUR, NOW).put("kcal", 900).put("segments", new JSONArray().put(seg));
        HealthWrite.Batch b = build(true, s);
        assertEquals(1, b.records.size());
        ExerciseSessionRecord r = (ExerciseSessionRecord) b.records.get(0);
        assertEquals(NOW - 30 * HOUR, r.getStartTime().toEpochMilli());
        assertEquals(NOW, r.getEndTime().toEpochMilli());
        assertTrue(r.getSegments().isEmpty());
    }

    @Test
    public void exactlyADayStillHasItsCalories() throws Exception {
        assertEquals(2, build(true, session("a", NOW - 24 * HOUR, NOW).put("kcal", 900)).records.size());
    }

    @Test
    public void overAWeekIsNotWritten() throws Exception {
        HealthWrite.Batch b = build(true, session("a", NOW - 7 * 24 * HOUR - 1, NOW));
        assertTrue(b.records.isEmpty());
        assertEquals(Arrays.asList("a"), b.skipped);
    }

    @Test
    public void endNotAfterStartAndMissingTimes() throws Exception {
        HealthWrite.Batch b = build(true, session("same", NOW, NOW), session("back", NOW, NOW - 1),
                session("nostart", null, NOW), session("noend", NOW - HOUR, null));
        assertTrue(b.records.isEmpty());
        assertEquals(Arrays.asList("same", "back", "nostart", "noend"), b.skipped);
    }

    @Test
    public void timesOutOfRange() throws Exception {
        long y2000 = HealthWrite.EPOCH_MS - 24 * HOUR;
        HealthWrite.Batch b = build(true, session("zero", 0, HOUR), session("neg", -5 * HOUR, -HOUR),
                session("y2000", y2000, y2000 + HOUR), session("future", NOW + 48 * HOUR, NOW + 49 * HOUR),
                session("huge", NOW - HOUR, 1e300), session("max", NOW - HOUR, Long.MAX_VALUE),
                session("text", "yesterday", NOW), session("bool", NOW - HOUR, true));
        assertTrue(b.records.isEmpty());
        assertEquals(8, b.skipped.size());
    }

    @Test
    public void aClockAFewMinutesAheadIsFine() throws Exception {
        assertEquals(1, build(false, session("a", NOW, NOW + 10 * 60_000)).records.size());
        assertEquals(1, build(false, session("b", HealthWrite.EPOCH_MS, HealthWrite.EPOCH_MS + HOUR)).records.size());
    }

    @Test
    public void noIdNoRecord() throws Exception {
        HealthWrite.Batch b = build(true, session(null, NOW - HOUR, NOW), session("", NOW - HOUR, NOW), session(42, NOW - HOUR, NOW));
        assertTrue(b.records.isEmpty());
        assertEquals(3, b.skipped.size());
    }

    @Test
    public void caloriesThatAreNotCaloriesAreLeftOut() throws Exception {
        for (Object k : new Object[] { 0, -5, 20_001, 1e12, "lots", true }) {
            HealthWrite.Batch b = build(true, session("a", NOW - 2 * HOUR, NOW - HOUR).put("kcal", k));
            assertEquals("kcal " + k, 1, b.records.size());
            assertTrue(b.skipped.isEmpty());
        }
        assertEquals(2, build(true, session("a", NOW - 2 * HOUR, NOW - HOUR).put("kcal", 20_000)).records.size());
    }

    @Test
    public void oneBadWorkoutDoesNotStopTheOthers() throws Exception {
        HealthWrite.Batch b = build(false, session("good1", NOW - 5 * HOUR, NOW - 4 * HOUR), session("bad", NOW, NOW - HOUR),
                session("good2", NOW - 3 * HOUR, NOW - 2 * HOUR));
        assertEquals(Arrays.asList("good1", "good2"), b.owners);
        assertEquals(Arrays.asList("bad"), b.skipped);
    }

    @Test
    public void segmentsOutsideOverlappingOrBackwardsAreDropped() throws Exception {
        long s0 = NOW - 2 * HOUR, s1 = NOW - HOUR;
        JSONArray segs = new JSONArray()
                .put(new JSONObject().put("start", s0 - 60_000).put("end", s0 + 30_000).put("type", "squat").put("reps", 5))     // before the start
                .put(new JSONObject().put("start", s0 + 60_000).put("end", s0 + 90_000).put("type", "squat").put("reps", 5))     // kept
                .put(new JSONObject().put("start", s0 + 80_000).put("end", s0 + 120_000).put("type", "squat").put("reps", 5))    // overlaps
                .put(new JSONObject().put("start", s0 + 200_000).put("end", s0 + 150_000).put("type", "squat").put("reps", 5))   // backwards
                .put(new JSONObject().put("start", s1 - 30_000).put("end", s1 + 30_000).put("type", "squat").put("reps", 5))     // after the end
                .put(new JSONObject().put("start", "x").put("end", s0 + 400_000).put("type", "squat"))                          // not a time
                .put(new JSONObject().put("start", s0 + 500_000).put("end", s0 + 530_000).put("type", "bench_press").put("reps", 1e12)); // reps capped
        HealthWrite.Batch b = build(false, session("a", s0, s1).put("segments", segs));
        ExerciseSessionRecord r = (ExerciseSessionRecord) b.records.get(0);
        assertEquals(2, r.getSegments().size());
        assertEquals(s0 + 60_000, r.getSegments().get(0).getStartTime().toEpochMilli());
        assertEquals(HealthWrite.MAX_REPS, r.getSegments().get(1).getRepetitions());
    }

    @Test
    public void segmentsTheSessionTypeDoesNotTakeLeaveTheWorkout() throws Exception {
        long s0 = NOW - 2 * HOUR;
        JSONArray segs = new JSONArray().put(new JSONObject().put("start", s0 + 60_000).put("end", s0 + 90_000).put("type", "bench_press").put("reps", 8));
        JSONObject s = session("a", s0, NOW - HOUR).put("type", "running").put("segments", segs);
        HealthWrite.Batch b = build(false, s);
        assertEquals(1, b.records.size());
        assertTrue(b.skipped.isEmpty());
    }

    @Test
    public void longTitlesAndNotesAreCut() throws Exception {
        StringBuilder t = new StringBuilder();
        for (int i = 0; i < 1500; i++) t.append('a');
        JSONObject s = session("a", NOW - 2 * HOUR, NOW - HOUR).put("title", t.toString()).put("notes", t.toString());
        ExerciseSessionRecord r = (ExerciseSessionRecord) build(false, s).records.get(0);
        assertEquals(HealthWrite.TEXT_MAX, r.getTitle().length());
        assertEquals(HealthWrite.TEXT_MAX, r.getNotes().length());
        assertNull(((ExerciseSessionRecord) build(false, session("b", NOW - 2 * HOUR, NOW - HOUR).put("title", "")).records.get(0)).getTitle());
    }

    @Test
    public void weighIns() throws Exception {
        JSONArray ws = new JSONArray()
                .put(weighIn("ok", NOW, 81.4))
                .put(weighIn("zero", NOW, 0)).put(weighIn("neg", NOW, -1)).put(weighIn("ton", NOW, 1000)).put(weighIn("more", NOW, 1500))
                .put(weighIn("text", NOW, "heavy")).put(weighIn(null, NOW, 80)).put(weighIn("", NOW, 80))
                .put(weighIn("old", 0, 80)).put(weighIn("y2000", HealthWrite.EPOCH_MS - HOUR, 80)).put(weighIn("ahead", NOW + 48 * HOUR, 80))
                .put(weighIn("notime", null, 80)).put(weighIn("nokg", NOW, null))
                .put(weighIn("almost", NOW, 999.9));
        HealthWrite.Batch b = HealthWrite.build(new JSONArray(), ws, false, 1, NOW);
        assertEquals(Arrays.asList("ok", "almost"), b.owners);
        assertEquals(81.4, ((WeightRecord) b.records.get(0)).getWeight().getKilograms(), 1e-9);
        assertEquals(12, b.skipped.size());
    }

    @Test
    public void notAnObjectIsSkippedNotACrash() {
        JSONArray odd = new JSONArray().put("text").put(5).put(JSONObject.NULL);
        HealthWrite.Batch b = HealthWrite.build(odd, odd, true, 1, NOW);
        assertTrue(b.records.isEmpty());
        assertEquals(6, b.skipped.size());
        assertNotNull(HealthWrite.build(null, null, true, 1, NOW));
    }

    @Test
    public void invalidOrOverlongHeartRateMarksHrSkippedWithoutDroppingSession() throws Exception {
        long s0 = NOW - 3 * HOUR, s1 = NOW - 2 * HOUR;
        JSONArray outOfWindowHr = new JSONArray()
                .put(new JSONArray().put(s0 - 60_000).put(130))
                .put(new JSONArray().put(s1 + 60_000).put(135));
        JSONObject a = session("a", s0, s1).put("hr", outOfWindowHr);

        JSONArray validHr = new JSONArray().put(new JSONArray().put(NOW - 25 * HOUR).put(130));
        JSONObject tooLong = session("b", NOW - 26 * HOUR, NOW - HOUR).put("hr", validHr);

        HealthWrite.Batch b = build(false, true, a, tooLong);
        assertEquals(2, b.records.size());
        assertEquals(Arrays.asList("a", "b"), b.owners);
        assertTrue(b.skipped.isEmpty());
        assertEquals(Arrays.asList("a", "b"), b.hrSkipped);
    }

    @Test
    public void totalKcalRemovalAndInvalidPayloadSkipping() throws Exception {
        HealthWrite.CompanionRemoval granted = HealthWrite.planTotalKcalRemoval(
                Arrays.asList("opengym-w-1", "opengym-w-2"),
                Arrays.asList("opengym-w-1", "opengym-w-3"),
                true);
        assertEquals(Arrays.asList("opengym-w-1-total-kcal", "opengym-w-2-total-kcal", "opengym-w-3-total-kcal"), granted.delete);
        assertTrue(granted.left.isEmpty());

        HealthWrite.CompanionRemoval revoked = HealthWrite.planTotalKcalRemoval(
                Arrays.asList("opengym-w-1", "opengym-w-2"),
                Arrays.asList("opengym-w-1"),
                false);
        assertTrue(revoked.delete.isEmpty());
        assertEquals(Arrays.asList("opengym-w-1"), revoked.left);

        HealthWrite.Batch badTotal = build(false, true, false, session("bad-tk", NOW - 2 * HOUR, NOW - HOUR).put("totalKcal", 0));
        assertEquals(1, badTotal.records.size());
        assertTrue(badTotal.skipped.isEmpty());
        assertEquals(Arrays.asList("bad-tk"), badTotal.totalKcalSkipped);
    }
}
