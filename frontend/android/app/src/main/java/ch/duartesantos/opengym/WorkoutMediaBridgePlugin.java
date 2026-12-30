package ch.duartesantos.opengym;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.SystemClock;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Android Zero-BLE watch bridge (docs/MEDIA_WATCH_BRIDGE.md, lib/media-watch-bridge.ts).
 * Publishes an opt-in Android MediaSession while a workout runs so any smartwatch with media
 * controls (CMF Watch 3 Pro via Nothing X, Xiaomi, Huawei, Fitbit, Bluetooth headsets) displays
 * the active set or rest timer and sends Play/Next/Previous actions back to openGym.
 *
 * Uses only platform android.media.session APIs: zero extra dependencies and works identically on
 * Google Play, sideload APK, F-Droid, and openGym Offline builds.
 */
@CapacitorPlugin(name = "WorkoutMediaBridge")
public class WorkoutMediaBridgePlugin extends Plugin {
    private static final String PREFS = "opengym_media_watch";
    private static final String K_QUEUE = "queue";
    private static final Object LOCK = new Object();
    private static final long SUPPORTED_ACTIONS =
            PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS;

    private MediaSession session;
    private long seq = 0;

    private SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void ensureSession() {
        if (session != null) return;
        Context ctx = getContext();
        if (ctx == null) return;
        session = new MediaSession(ctx.getApplicationContext(), "openGymWorkout");
        session.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() { recordAction("play"); }

            @Override
            public void onPause() { recordAction("pause"); }

            @Override
            public void onSkipToNext() { recordAction("next"); }

            @Override
            public void onSkipToPrevious() { recordAction("previous"); }
        });
    }

    private void recordAction(String action) {
        Context ctx = getContext();
        if (ctx == null) return;
        long now = System.currentTimeMillis();
        String id = "media-" + now + "-" + UUID.randomUUID().toString().substring(0, 6);
        JSONObject ev = WorkoutMediaMapper.actionEvent(id, action, now);
        if (ev == null) return;
        synchronized (LOCK) {
            SharedPreferences p = prefs(ctx);
            JSONArray q = WorkoutMediaMapper.parse(p.getString(K_QUEUE, null));
            q = WorkoutMediaMapper.enqueue(q, ev, ++seq);
            p.edit().putString(K_QUEUE, q.toString()).apply();
        }
        JSObject note = new JSObject();
        note.put("id", id);
        note.put("action", action);
        note.put("at", now);
        notifyListeners("mediaAction", note);
    }

    @Override
    protected void handleOnDestroy() {
        releaseSession();
        super.handleOnDestroy();
    }

    private void releaseSession() {
        if (session != null) {
            try {
                session.setActive(false);
                session.release();
            } catch (Exception ignored) { /* already released */ }
            session = null;
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("supported", true);
        call.resolve(out);
    }

    @PluginMethod
    public void update(PluginCall call) {
        String title = WorkoutMediaMapper.clamp(call.getString("title", "openGym"), WorkoutMediaMapper.TITLE_MAX);
        String artist = WorkoutMediaMapper.clamp(call.getString("artist", ""), WorkoutMediaMapper.ARTIST_MAX);
        String album = WorkoutMediaMapper.clamp(call.getString("album", "openGym"), WorkoutMediaMapper.TITLE_MAX);
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", true));
        long durationMs = call.getLong("durationMs", 0L);
        long positionMs = call.getLong("positionMs", 0L);

        getActivity().runOnUiThread(() -> {
            ensureSession();
            if (session == null) {
                call.resolve(new JSObject().put("ok", false));
                return;
            }
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, album);
            if (durationMs > 0) meta.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
            session.setMetadata(meta.build());

            PlaybackState state = new PlaybackState.Builder()
                    .setActions(SUPPORTED_ACTIONS)
                    .setState(
                            playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                            positionMs,
                            playing ? 1.0f : 0.0f,
                            SystemClock.elapsedRealtime()
                    )
                    .build();
            session.setPlaybackState(state);
            session.setActive(true);
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                releaseSession();
                call.resolve(new JSObject().put("ok", true));
            });
        } else {
            releaseSession();
            call.resolve(new JSObject().put("ok", true));
        }
    }

    @PluginMethod
    public void drain(PluginCall call) {
        Context ctx = getContext();
        JSArray out = new JSArray();
        if (ctx != null) {
            synchronized (LOCK) {
                JSONArray items = WorkoutMediaMapper.actions(WorkoutMediaMapper.parse(prefs(ctx).getString(K_QUEUE, null)));
                for (int i = 0; i < items.length(); i++) {
                    JSONObject o = items.optJSONObject(i);
                    if (o != null) {
                        JSObject item = new JSObject();
                        item.put("id", o.optString("id"));
                        item.put("action", o.optString("action"));
                        item.put("at", o.optLong("at"));
                        out.put(item);
                    }
                }
            }
        }
        call.resolve(new JSObject().put("actions", out));
    }

    @PluginMethod
    public void ack(PluginCall call) {
        Context ctx = getContext();
        JSArray ids = call.getArray("ids");
        if (ctx != null && ids != null) {
            Set<String> drop = new HashSet<>();
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.optString(i, "");
                if (!id.isEmpty()) drop.add(id);
            }
            synchronized (LOCK) {
                SharedPreferences p = prefs(ctx);
                JSONArray next = WorkoutMediaMapper.ack(WorkoutMediaMapper.parse(p.getString(K_QUEUE, null)), drop);
                p.edit().putString(K_QUEUE, next.toString()).apply();
            }
        }
        call.resolve();
    }
}
