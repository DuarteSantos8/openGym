package ch.duartesantos.opengym;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import androidx.health.connect.client.records.ExerciseSessionRecord;
import androidx.health.connect.client.records.HeartRateRecord;
import androidx.health.connect.client.records.WeightRecord;
import androidx.health.connect.client.records.metadata.DataOrigin;
import androidx.health.connect.client.records.metadata.Metadata;
import androidx.health.connect.client.units.Mass;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.Test;

// v1.4.3: what HealthConnectPlugin hands to JS when it reads heart rate and weigh-ins back.
public class HealthReadTest {

    private static HeartRateRecord hr(long start, long end, long[][] samples) {
        HeartRateRecord.Sample[] s = new HeartRateRecord.Sample[samples.length];
        for (int i = 0; i < samples.length; i++) s[i] = new HeartRateRecord.Sample(Instant.ofEpochMilli(samples[i][0]), samples[i][1]);
        return new HeartRateRecord(Instant.ofEpochMilli(start), ZoneOffset.UTC, Instant.ofEpochMilli(end), ZoneOffset.UTC,
                Arrays.asList(s), Metadata.unknownRecordingMethod());
    }

    @Test
    public void samplesInsideTheWindowOldestFirst() {
        HeartRateRecord a = hr(10_000, 20_000, new long[][] { { 10_000, 120 }, { 15_000, 130 }, { 20_000, 140 } });
        HeartRateRecord b = hr(0, 9_000, new long[][] { { 0, 90 }, { 9_000, 100 } });
        List<long[]> out = HealthRead.samples(Arrays.asList(a, b), 5_000, 15_000);
        assertEquals(3, out.size());
        assertArrayEquals(new long[] { 9_000, 100 }, out.get(0));
        assertArrayEquals(new long[] { 10_000, 120 }, out.get(1));
        assertArrayEquals(new long[] { 15_000, 130 }, out.get(2));
    }

    // #1370: the averages openGym wrote are not read back as a watch's.
    @Test
    public void openGymsOwnHeartRateIsNotReadBack() {
        HeartRateRecord watch = hr(0, 3_000, new long[][] { { 1_000, 120 } });
        for (Metadata m : new Metadata[] { Metadata.manualEntry("opengym-w-1-hr", 1),
                new Metadata(Metadata.RECORDING_METHOD_MANUAL_ENTRY, "r", new DataOrigin("ch.duartesantos.opengym"), Instant.ofEpochMilli(5), null, 0, null) }) {
            HeartRateRecord own = new HeartRateRecord(Instant.ofEpochMilli(0), ZoneOffset.UTC, Instant.ofEpochMilli(3_000), ZoneOffset.UTC,
                    Collections.singletonList(new HeartRateRecord.Sample(Instant.ofEpochMilli(2_000), 99)), m);
            List<long[]> out = HealthRead.samples(Arrays.asList(own, watch), 0, 3_000);
            assertEquals(1, out.size());
            assertEquals(120, out.get(0)[1]);
        }
    }

    @Test
    public void implausibleBeatsAreLeftOut() {
        HeartRateRecord a = hr(0, 3_000, new long[][] { { 0, 10 }, { 1_000, 300 }, { 2_000, 25 }, { 3_000, 250 } });
        List<long[]> out = HealthRead.samples(Collections.singletonList(a), 0, 3_000);
        assertEquals(2, out.size());
        assertEquals(25, out.get(0)[1]);
        assertEquals(250, out.get(1)[1]);
    }

    @Test
    public void weighInsCarryTheirOriginAndClientId() {
        Metadata scale = new Metadata(Metadata.RECORDING_METHOD_AUTOMATICALLY_RECORDED, "rec-1", new DataOrigin("com.withings.wiscale2"),
                Instant.ofEpochMilli(5), null, 0, null);
        Metadata ours = new Metadata(Metadata.RECORDING_METHOD_MANUAL_ENTRY, "rec-2", new DataOrigin("ch.duartesantos.opengym"),
                Instant.ofEpochMilli(5), "opengym-bw-2026-10-15", 1, null);
        List<HealthRead.Weight> out = HealthRead.weights(Arrays.asList(
                new WeightRecord(Instant.ofEpochMilli(1_000), ZoneOffset.UTC, Mass.kilograms(81.25), scale),
                new WeightRecord(Instant.ofEpochMilli(2_000), ZoneOffset.UTC, Mass.pounds(176), ours)));
        assertEquals(2, out.size());
        assertEquals(1_000, out.get(0).t);
        assertEquals(81.25, out.get(0).kg, 1e-9);
        assertEquals("com.withings.wiscale2", out.get(0).origin);
        assertNull(out.get(0).clientId);
        assertEquals("opengym-bw-2026-10-15", out.get(1).clientId);
        assertEquals(79.83, out.get(1).kg, 0.01);
    }

    @Test
    public void permissionNamesMatchTheManifest() {
        assertEquals("android.permission.health.READ_HEART_RATE", HealthRead.readPermission("heartRate"));
        assertEquals("android.permission.health.READ_WEIGHT", HealthRead.readPermission("weight"));
        assertEquals("android.permission.health.READ_HEALTH_DATA_HISTORY", HealthRead.readPermission("history"));
        assertEquals("android.permission.health.WRITE_EXERCISE", HealthRead.writePermission("exercise"));
        // Vitals (v1.4.5): each one declared in AndroidManifest.xml.
        assertEquals("android.permission.health.READ_SLEEP", HealthRead.readPermission("sleep"));
        assertEquals("android.permission.health.READ_RESTING_HEART_RATE", HealthRead.readPermission("restingHeartRate"));
        assertEquals("android.permission.health.READ_HEART_RATE_VARIABILITY", HealthRead.readPermission("hrv"));
        assertEquals("android.permission.health.READ_STEPS", HealthRead.readPermission("steps"));
        assertNull(HealthRead.readPermission("menstruation"));
    }

    // v1.4.7: the Google Play build declares only these health permissions (src/play/AndroidManifest.xml).
    private static final List<String> PLAY = Arrays.asList(
            "android.permission.health.WRITE_EXERCISE", "android.permission.health.WRITE_WEIGHT",
            "android.permission.health.WRITE_ACTIVE_CALORIES_BURNED", "android.permission.health.READ_WEIGHT",
            "android.permission.health.READ_HEART_RATE", "android.permission.health.READ_EXERCISE",
            "android.permission.health.READ_BODY_FAT", "android.permission.health.READ_LEAN_BODY_MASS",
            "android.permission.CAMERA");

    @Test
    public void declaredReadsFollowThePackagesPermissions() {
        assertEquals(Arrays.asList("heartRate", "weight", "bodyFat", "leanMass", "exercise"), HealthRead.declaredReads(PLAY));
        // Every name is a known permission, and a build that declares them all offers them all.
        List<String> all = new java.util.ArrayList<>();
        for (String n : HealthRead.READ_NAMES) {
            assertNotNull(n, HealthRead.readPermission(n));
            all.add(HealthRead.readPermission(n));
        }
        assertEquals(Arrays.asList(HealthRead.READ_NAMES), HealthRead.declaredReads(all));
        assertEquals(Collections.emptyList(), HealthRead.declaredReads(null));
    }

    @Test
    public void undeclaredPermissionsAreNeverAskedFor() {
        Set<String> asked = new HashSet<>(Arrays.asList(
                "android.permission.health.READ_SLEEP", "android.permission.health.READ_STEPS",
                "android.permission.health.READ_BODY_FAT", "android.permission.health.READ_BONE_MASS"));
        assertEquals(Collections.singleton("android.permission.health.READ_BODY_FAT"), HealthRead.onlyDeclared(asked, PLAY));
        // The original set is left alone.
        assertEquals(4, asked.size());
        // v1.4.8: the Play build is not asked for the two optional writes either.
        assertEquals(Collections.emptySet(), HealthRead.onlyDeclared(new HashSet<>(Arrays.asList(
                HealthRead.writePermission("heartRate"), HealthRead.writePermission("totalCalories"))), PLAY));
    }

    @Test
    public void aHeartRateIsLeftOnlyWhereThePermissionCanComeBack() {
        String hr = HealthRead.writePermission("heartRate");
        List<String> all = Arrays.asList(hr, "android.permission.health.WRITE_EXERCISE");
        assertEquals(true, HealthRead.heartRateLeft(Collections.emptySet(), all));
        assertEquals(true, HealthRead.heartRateLeft(Collections.emptySet(), null));
        assertEquals(false, HealthRead.heartRateLeft(Collections.singleton(hr), all));
        assertEquals(false, HealthRead.heartRateLeft(Collections.emptySet(), PLAY));
    }

    @Test
    public void aTreadmillRunIsARunAndASpinBikeARide() {
        // #1846: as Apple Health has it. The machines a gym workout logs itself stay 'gym'.
        assertEquals("run", HealthRead.sportName(ExerciseSessionRecord.EXERCISE_TYPE_RUNNING));
        assertEquals("run", HealthRead.sportName(ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL));
        assertEquals("ride", HealthRead.sportName(ExerciseSessionRecord.EXERCISE_TYPE_BIKING));
        assertEquals("ride", HealthRead.sportName(ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY));
        assertEquals("gym", HealthRead.sportName(ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL));
        assertEquals("gym", HealthRead.sportName(ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE));
        assertEquals("strength", HealthRead.sportName(ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING));
        assertEquals("other", HealthRead.sportName(-1));
    }
}
