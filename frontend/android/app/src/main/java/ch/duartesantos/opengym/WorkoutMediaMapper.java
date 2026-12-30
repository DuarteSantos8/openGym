package ch.duartesantos.opengym;

import java.util.Collection;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Pure JVM helper for WorkoutMediaBridgePlugin: clamps MediaMetadata fields, validates
 * MediaSession transport actions, and keeps queued wrist media button presses in a deduped
 * WatchEventQueue so actions taken while the WebView is asleep are never dropped.
 */
public final class WorkoutMediaMapper {
    public static final int TITLE_MAX = 80;
    public static final int ARTIST_MAX = 80;

    private WorkoutMediaMapper() {}

    public static String normalizeAction(String raw) {
        if (raw == null) return null;
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        switch (clean) {
            case "play":
            case "pause":
            case "next":
            case "previous":
                return clean;
            default:
                return null;
        }
    }

    public static String clamp(String text, int maxChars) {
        if (text == null || maxChars <= 0) return "";
        return text.length() <= maxChars ? text : text.substring(0, maxChars);
    }

    public static JSONObject actionEvent(String id, String rawAction, long at) {
        String action = normalizeAction(rawAction);
        if (id == null || id.isEmpty() || action == null) return null;
        JSONObject ev = new JSONObject();
        try {
            ev.put("id", id);
            ev.put("type", "mediaAction");
            ev.put("action", action);
            ev.put("at", at);
            return ev;
        } catch (JSONException e) {
            return null;
        }
    }

    public static JSONArray parse(String json) {
        return WatchEventQueue.parse(json);
    }

    public static JSONArray enqueue(JSONArray queue, JSONObject event, long seq) {
        if (event == null) return queue;
        JSONArray next = WatchEventQueue.add(queue, event.toString(), seq);
        return next != null ? next : queue;
    }

    public static JSONArray actions(JSONArray queue) {
        return WatchEventQueue.events(queue);
    }

    public static JSONArray ack(JSONArray queue, Collection<String> ids) {
        return WatchEventQueue.ack(queue, ids);
    }
}
