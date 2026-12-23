package ch.duartesantos.opengym;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The Wear OS watches as Settings → Wear OS watch lists them (WatchBridgePlugin.status), from what
 * the Data Layer says: the nodes connected now, the nodes that have the watch app (connected or
 * not), and those of them in reach. Pure, so it is tested on the JVM (WatchNodesTest).
 *
 *   [{ id, name, connected, installed, reachable }]   connected ones first, then by name
 *
 * A watch with the app from another source (a Play watch app next to the sideloaded phone APK, or
 * the other way round) shows as installed only when both carry the same signing key: the Data Layer
 * links nothing else.
 *
 * The Data Layer's list of who has the app (the capability) stays empty on some phones although the
 * watch is connected and has it (#1870, a OnePlus watch paired through its own app). So a connected
 * watch that is not on that list is asked directly, and an answer, or an event of ours from it, is
 * the proof (withProven, toProbe). Only our own app, with our key, can give either.
 */
public final class WatchNodes {
    private WatchNodes() {}

    /** A proof counts this long without a new one (the watch checks in at least every six hours it is used). */
    public static final long PROOF_MS = 24 * 3600_000L;
    /** A watch without a proof is asked this often at most, one with an old proof every ten minutes. */
    public static final long PROBE_MS = 60_000L, RENEW_MS = 10 * 60_000L;

    /** The nodes with the app: the ones listed, and each connected one with a proof (`seen`: node id → when). */
    public static List<String[]> withProven(List<String[]> listed, List<String[]> connected, Map<String, Long> seen, long now) {
        List<String[]> out = new java.util.ArrayList<>(listed);
        for (String[] n : connected) if (!has(listed, n[0]) && fresh(seen.get(n[0]), now, PROOF_MS)) out.add(n);
        return out;
    }

    /** The connected nodes to ask now: not listed, no recent proof, and not asked a moment ago (`asked`). */
    public static List<String> toProbe(List<String[]> listed, List<String[]> connected, Map<String, Long> seen, Map<String, Long> asked, long now) {
        List<String> out = new java.util.ArrayList<>();
        for (String[] n : connected) {
            if (n[0] == null || has(listed, n[0]) || fresh(seen.get(n[0]), now, RENEW_MS) || fresh(asked.get(n[0]), now, PROBE_MS)) continue;
            out.add(n[0]);
        }
        return out;
    }

    /**
     * Whether some watch has the app: listed, or proven lately, also while it is out of reach. The page
     * sends nothing without one, and the Data Layer keeps what is sent now until the watch is back.
     */
    public static boolean anyInstalled(List<String[]> withApp, Map<String, Long> seen, long now) {
        if (!withApp.isEmpty()) return true;
        for (Long at : seen.values()) if (fresh(at, now, PROOF_MS)) return true;
        return false;
    }

    /**
     * Whether a proof tells the page something (it then asks status and sends the snapshot again): not
     * for a watch the Data Layer lists, or every set logged there would send the snapshot once more.
     */
    public static boolean isNews(String node, java.util.Collection<String> listed, Long was, long now) {
        return !listed.contains(node) && !fresh(was, now, PROOF_MS);
    }

    private static boolean has(List<String[]> nodes, String id) {
        for (String[] n : nodes) if (id != null && id.equals(n[0])) return true;
        return false;
    }

    // A time ahead of the clock (it was set back) is not fresh: it would never run out.
    private static boolean fresh(Long at, long now, long ms) { return at != null && now >= at && now - at < ms; }

    /** Each list holds { id, displayName } pairs. */
    public static JSArray list(List<String[]> connected, List<String[]> withApp, List<String[]> reachable) {
        Map<String, JSObject> byId = new LinkedHashMap<>();
        for (String[] n : connected) row(byId, n).put("connected", true);
        for (String[] n : withApp) row(byId, n).put("installed", true);
        for (String[] n : reachable) { JSObject r = row(byId, n); r.put("installed", true); r.put("reachable", true); }
        java.util.ArrayList<JSObject> rows = new java.util.ArrayList<>(byId.values());
        rows.sort((a, b) -> {
            int c = Boolean.compare(b.optBoolean("connected"), a.optBoolean("connected"));
            return c != 0 ? c : a.optString("name").compareToIgnoreCase(b.optString("name"));
        });
        JSArray out = new JSArray();
        for (JSObject r : rows) out.put(r);
        return out;
    }

    private static JSObject row(Map<String, JSObject> byId, String[] n) {
        String id = n == null || n.length == 0 || n[0] == null ? "" : n[0];
        JSObject r = byId.get(id);
        if (r == null) {
            r = new JSObject();
            r.put("id", id);
            r.put("name", n != null && n.length > 1 && n[1] != null ? n[1] : "");
            r.put("connected", false);
            r.put("installed", false);
            r.put("reachable", false);
            byId.put(id, r);
        } else if (r.optString("name").isEmpty() && n.length > 1 && n[1] != null) r.put("name", n[1]);
        return r;
    }
}
