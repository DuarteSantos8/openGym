package ch.duartesantos.opengym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSArray;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

/** The watches Settings → Wear OS watch lists: every state a watch can be in tells the user something. */
public class WatchNodesTest {
    private static String[] n(String id, String name) { return new String[] { id, name }; }
    private static final List<String[]> NONE = Collections.emptyList();
    /** A list of nodes (Arrays.asList would take one String[] for the elements). */
    private static List<String[]> of(String[]... nodes) { return Arrays.asList(nodes); }

    @Test
    public void noWatchIsAnEmptyList() throws Exception {
        assertEquals(0, WatchNodes.list(NONE, NONE, NONE).length());
    }

    @Test
    public void aWatchWithoutTheAppIsConnectedButNotInstalled() throws Exception {
        JSONObject w = WatchNodes.list(of(n("a", "Galaxy Watch4 (R2D2)")), NONE, NONE).getJSONObject(0);
        assertEquals("Galaxy Watch4 (R2D2)", w.getString("name"));
        assertTrue(w.getBoolean("connected"));
        assertFalse(w.getBoolean("installed"));
        assertFalse(w.getBoolean("reachable"));
    }

    @Test
    public void aWatchWithTheAppInReach() throws Exception {
        List<String[]> a = of(n("a", "Pixel Watch"));
        JSONObject w = WatchNodes.list(a, a, a).getJSONObject(0);
        assertTrue(w.getBoolean("connected") && w.getBoolean("installed") && w.getBoolean("reachable"));
    }

    @Test
    public void aWatchWithTheAppOutOfReachIsStillListed() throws Exception {
        JSONObject w = WatchNodes.list(NONE, of(n("a", "Galaxy Watch4")), NONE).getJSONObject(0);
        assertFalse(w.getBoolean("connected"));
        assertTrue(w.getBoolean("installed"));
        assertFalse(w.getBoolean("reachable"));
    }

    @Test
    public void twoWatchesEachOnce_connectedFirst() throws Exception {
        List<String[]> connected = of(n("b", "Pixel Watch"));
        List<String[]> withApp = of(n("a", "Galaxy Watch4"), n("b", "Pixel Watch"));
        JSArray out = WatchNodes.list(connected, withApp, connected);
        assertEquals(2, out.length());
        assertEquals("b", out.getJSONObject(0).getString("id"));
        assertEquals("a", out.getJSONObject(1).getString("id"));
        assertFalse(out.getJSONObject(1).getBoolean("connected"));
    }

    @Test
    public void aNodeWithoutANameOrIdDoesNotBreakIt() throws Exception {
        JSArray out = WatchNodes.list(of(new String[] { "x", null }, new String[] { null, null }), NONE, NONE);
        assertEquals(2, out.length());
        assertEquals("", out.getJSONObject(0).getString("name"));
    }

    /* ---------- a watch the capability does not list (#1870) ---------- */

    private static final long NOW = 1_000_000_000L;
    private static java.util.Map<String, Long> at(String id, long t) { return Collections.singletonMap(id, t); }
    private static final java.util.Map<String, Long> NEVER = Collections.emptyMap();

    @Test
    public void aConnectedWatchThatAnsweredHasTheApp() throws Exception {
        List<String[]> on = of(n("a", "OnePlus Watch 2"));
        List<String[]> app = WatchNodes.withProven(NONE, on, at("a", NOW - 60_000), NOW);
        JSONObject w = WatchNodes.list(on, app, app).getJSONObject(0);
        assertTrue(w.getBoolean("installed") && w.getBoolean("reachable"));
        // No proof, an old one, or one from the future: as before, not installed.
        assertEquals(0, WatchNodes.withProven(NONE, on, NEVER, NOW).size());
        assertEquals(0, WatchNodes.withProven(NONE, on, at("a", NOW - WatchNodes.PROOF_MS), NOW).size());
        assertEquals(0, WatchNodes.withProven(NONE, on, at("a", NOW + 5000), NOW).size());
        // Not connected: nothing can be sent there, so nothing is claimed.
        assertEquals(0, WatchNodes.withProven(NONE, NONE, at("a", NOW), NOW).size());
        // Listed as well: once.
        assertEquals(1, WatchNodes.withProven(on, on, at("a", NOW), NOW).size());
    }

    @Test
    public void aProvenWatchOutOfReachStillCounts() {
        // Out of Bluetooth range mid-workout: the page goes on sending, the Data Layer delivers later.
        assertTrue(WatchNodes.anyInstalled(NONE, at("a", NOW - 60_000), NOW));
        assertFalse(WatchNodes.anyInstalled(NONE, at("a", NOW - WatchNodes.PROOF_MS), NOW));
        assertFalse(WatchNodes.anyInstalled(NONE, NEVER, NOW));
        assertTrue(WatchNodes.anyInstalled(of(n("a", "Pixel Watch")), NEVER, NOW));
    }

    @Test
    public void anEventIsNewsOnlyFromAnUnlistedWatchWithoutAProof() {
        assertTrue(WatchNodes.isNews("a", Collections.emptySet(), null, NOW));
        assertTrue(WatchNodes.isNews("a", Collections.emptySet(), NOW - WatchNodes.PROOF_MS, NOW));
        assertFalse(WatchNodes.isNews("a", Collections.emptySet(), NOW - 60_000, NOW));
        // Listed: status drops its proof each time, so without this every set would be news.
        assertFalse(WatchNodes.isNews("a", Collections.singleton("a"), null, NOW));
    }

    @Test
    public void onlyAnUnlistedWatchIsAsked_andNotAllTheTime() {
        List<String[]> on = of(n("a", "OnePlus Watch 2"));
        assertEquals(Collections.singletonList("a"), WatchNodes.toProbe(NONE, on, NEVER, NEVER, NOW));
        assertEquals(0, WatchNodes.toProbe(on, on, NEVER, NEVER, NOW).size());
        assertEquals(0, WatchNodes.toProbe(NONE, on, NEVER, at("a", NOW - 3000), NOW).size());
        assertEquals(1, WatchNodes.toProbe(NONE, on, NEVER, at("a", NOW - WatchNodes.PROBE_MS), NOW).size());
        assertEquals(0, WatchNodes.toProbe(NONE, on, at("a", NOW - 60_000), NEVER, NOW).size());
        assertEquals(1, WatchNodes.toProbe(NONE, on, at("a", NOW - WatchNodes.RENEW_MS), NEVER, NOW).size());
    }
}
