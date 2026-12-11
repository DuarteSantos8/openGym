package ch.duartesantos.opengym;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class PairingFilePluginTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    @Test
    public void retirementPreservesTheCurrentLocalCleanup() throws Exception {
        String pending = """
                {"mode":"local","sessionCleanup":{"kind":"disconnect","at":100},"certificateRevocationPending":true,"certificateRevocationId":"old"}
                """;
        assertNull(PairingFilePlugin.retiredPairingRecord(pending, "other"));
        JSONObject retired = new JSONObject(PairingFilePlugin.retiredPairingRecord(pending, "old"));
        assertEquals("local", retired.getString("mode"));
        assertEquals(100, retired.getJSONObject("sessionCleanup").getInt("at"));
        assertFalse(retired.has("certificateRevocationPending"));
        assertFalse(retired.has("certificateRevocationId"));
    }

    @Test
    public void retiresLegacyMarkersWithoutMatchingNewerRevocations() throws Exception {
        String legacy = """
                {"mode":"local","signedOut":true,"certificateRevocationPending":true}
                """;
        JSONObject retired = new JSONObject(PairingFilePlugin.retiredPairingRecord(legacy, ""));
        assertEquals("local", retired.getString("mode"));
        assertTrue(retired.getBoolean("signedOut"));
        assertFalse(retired.has("certificateRevocationPending"));
        assertNull(PairingFilePlugin.retiredPairingRecord(legacy, "new"));
        assertNull(PairingFilePlugin.retiredPairingRecord("{\"mode\":\"remote\"}", ""));
    }

    @Test
    public void aPreparedRetirementCannotReplaceANewerPairing() throws Exception {
        File destination = folder.newFile();
        File staging = folder.newFile();
        String pending = "{\"mode\":\"local\",\"certificateRevocationPending\":true,\"certificateRevocationId\":\"old\"}";
        String newer = "{\"mode\":\"remote\",\"pairingId\":\"newer\"}";
        Files.write(destination.toPath(), pending.getBytes(UTF_8));
        Files.write(staging.toPath(), PairingFilePlugin.retiredPairingRecord(pending, "old").getBytes(UTF_8));
        Files.write(destination.toPath(), newer.getBytes(UTF_8));

        PairingFilePlugin.publishIfUnchanged(staging, destination, pending);

        assertEquals(newer, new String(Files.readAllBytes(destination.toPath()), UTF_8));
    }

    @Test
    public void retirementStillRunsForTheLatestDisconnectAfterAnotherWasStaged() {
        ArrayDeque<Runnable> worker = new ArrayDeque<>();
        PairingFilePlugin.RevocationRetirements retirements = new PairingFilePlugin.RevocationRetirements(worker::add);
        List<String> completed = new ArrayList<>();

        retirements.submit(() -> {
            retirements.submit(() -> completed.add("second retired"), () -> completed.add("second superseded"));
            retirements.submit(() -> completed.add("third retired"), () -> completed.add("third superseded"));
            completed.add("first finished");
        }, () -> completed.add("first superseded"));

        worker.remove().run();
        assertEquals(List.of("second superseded", "first finished", "third retired"), completed);
        assertTrue(worker.isEmpty());

        retirements.submit(() -> completed.add("next retired"), () -> completed.add("next superseded"));
        worker.remove().run();
        assertEquals("next retired", completed.getLast());
    }
}
