package ch.duartesantos.opengym;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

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
    public void ownHeartRateRecordsAreSkipped() {
        Metadata samsung = new Metadata(Metadata.RECORDING_METHOD_AUTOMATICALLY_RECORDED, "rec-s",
                new DataOrigin("com.sec.android.app.shealth"), Instant.ofEpochMilli(5), null, 0, null);
        Metadata ownByPkg = new Metadata(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, "rec-o1",
                new DataOrigin("ch.duartesantos.opengym"), Instant.ofEpochMilli(5), null, 1, null);
        Metadata ownDebug = new Metadata(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, "rec-o2",
                new DataOrigin("ch.duartesantos.opengym.debug"), Instant.ofEpochMilli(5), null, 1, null);
        Metadata ownByClientId = new Metadata(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED, "rec-o3",
                new DataOrigin("other.app"), Instant.ofEpochMilli(5), "opengym-w-1-hr", 1, null);
        HeartRateRecord.Sample s1 = new HeartRateRecord.Sample(Instant.ofEpochMilli(10_000), 125);
        HeartRateRecord.Sample s2 = new HeartRateRecord.Sample(Instant.ofEpochMilli(11_000), 199);
        HeartRateRecord rSamsung = new HeartRateRecord(Instant.ofEpochMilli(10_000), ZoneOffset.UTC, Instant.ofEpochMilli(20_000), ZoneOffset.UTC, Collections.singletonList(s1), samsung);
        HeartRateRecord rPkg = new HeartRateRecord(Instant.ofEpochMilli(10_000), ZoneOffset.UTC, Instant.ofEpochMilli(20_000), ZoneOffset.UTC, Collections.singletonList(s2), ownByPkg);
        HeartRateRecord rDbg = new HeartRateRecord(Instant.ofEpochMilli(10_000), ZoneOffset.UTC, Instant.ofEpochMilli(20_000), ZoneOffset.UTC, Collections.singletonList(s2), ownDebug);
        HeartRateRecord rCid = new HeartRateRecord(Instant.ofEpochMilli(10_000), ZoneOffset.UTC, Instant.ofEpochMilli(20_000), ZoneOffset.UTC, Collections.singletonList(s2), ownByClientId);
        List<long[]> out = HealthRead.samples(Arrays.asList(rSamsung, rPkg, rDbg, rCid), 0, 30_000);
        assertEquals(1, out.size());
        assertArrayEquals(new long[] { 10_000, 125 }, out.get(0));
    }

    @Test
    public void permissionNamesMatchTheManifest() {
        assertEquals("android.permission.health.READ_HEART_RATE", HealthRead.readPermission("heartRate"));
        assertEquals("android.permission.health.READ_WEIGHT", HealthRead.readPermission("weight"));
        assertEquals("android.permission.health.READ_HEALTH_DATA_HISTORY", HealthRead.readPermission("history"));
        assertEquals("android.permission.health.WRITE_EXERCISE", HealthRead.writePermission("exercise"));
        assertEquals("android.permission.health.WRITE_ACTIVE_CALORIES_BURNED", HealthRead.writePermission("calories"));
        assertEquals("android.permission.health.WRITE_TOTAL_CALORIES_BURNED", HealthRead.writePermission("totalCalories"));
        assertEquals("android.permission.health.WRITE_HEART_RATE", HealthRead.writePermission("heartRate"));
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
    }
}
