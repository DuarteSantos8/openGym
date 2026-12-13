package ch.duartesantos.opengym;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

import java.io.File;
import java.nio.file.Files;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class PairingFilePluginTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    @Test
    public void onlyTheMatchingDisconnectCanRetireItsMarker() throws Exception {
        String pending = """
                {"mode":"local","certificateRevocationPending":true,"certificateRevocationId":"old"}
                """;
        assertNull(PairingFilePlugin.retiredPairingRecord(pending, "other"));
        JSONObject retired = new JSONObject(PairingFilePlugin.retiredPairingRecord(pending, "old"));
        assertEquals("local", retired.getString("mode"));
        assertFalse(retired.has("certificateRevocationPending"));
        assertFalse(retired.has("certificateRevocationId"));
    }

    @Test
    public void retiresLegacyMarkersWithoutMatchingNewerRevocations() throws Exception {
        String legacy = """
                {"mode":"local","certificateRevocationPending":true}
                """;
        JSONObject retired = new JSONObject(PairingFilePlugin.retiredPairingRecord(legacy, ""));
        assertEquals("local", retired.getString("mode"));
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
}
