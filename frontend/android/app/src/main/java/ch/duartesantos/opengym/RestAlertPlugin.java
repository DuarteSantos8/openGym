package ch.duartesantos.opengym;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.view.HapticFeedbackConstants;
import java.util.ArrayList;
import java.util.List;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Schedules the rest-over alarm from the WebView. The receiver fires it later, so the
 * WebView being frozen does not matter.
 *
 * Usage from JS:
 *   import { registerPlugin } from '@capacitor/core';
 *   const RestAlert = registerPlugin('RestAlert');
 *   await RestAlert.schedule({ id, at, title, sound, tone, classic, vibrate, lightScreen, channelId, visibility, importance, localOnly });
 *   await RestAlert.cancel({ id });
 *   await RestAlert.buzz({ pattern: [200, 100, 200] });   // navigator.vibrate's shape, as an alarm
 *   await RestAlert.speak({ text, lang, rate, pitch, voice, flush });   // a spoken cue, music ducks (SpeechCue)
 *   await RestAlert.voices();                            // { voices: [{ id, name, lang, online }] }
 *   await RestAlert.hush();
 */
@CapacitorPlugin(name = "RestAlert")
public class RestAlertPlugin extends Plugin {
    private static RestAlertPlugin instance;
    // Started to stopped is when the page is visible (document.hidden flips with it), so it is
    // when the page's own countdown plays the end of a rest.
    private static volatile boolean inFront;

    @Override
    public void load() {
        instance = this;
        super.load();
    }

    @Override
    protected void handleOnStart() {
        inFront = true;
    }

    @Override
    protected void handleOnStop() {
        inFront = false;
    }

    static boolean appInFront() {
        return inFront;
    }

    static void emit(String type, long endsAt, long totalMs, long leftMs, boolean paused) {
        if (instance == null) return;
        JSObject data = new JSObject();
        data.put("type", type);
        data.put("endsAt", endsAt);
        data.put("totalMs", totalMs);
        data.put("leftMs", leftMs);
        data.put("paused", paused);
        instance.notifyListeners("rest", data);
    }

    static void emitVoiceLine(JSObject data) {
        if (instance == null || data == null) return;
        instance.notifyListeners("voiceLine", data);
    }

    static void emitVoiceLoading(boolean on, boolean waiting) {
        if (instance == null) return;
        JSObject data = new JSObject();
        data.put("on", on);
        data.put("waiting", waiting);
        instance.notifyListeners("voiceLoading", data);
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("no context");
            return;
        }
        long at = number(call, "at", -1);
        if (at <= System.currentTimeMillis()) {
            call.reject("at must be in the future");
            return;
        }
        RestAlert.setAccentColor((int) number(call, "accent", 0xFFA3E635L), (int) number(call, "ink", 0xFF0C0E12L));
        // Settings → Light up the screen at rest end (#1475): on for a page that does not send it.
        RestAlert.setLightScreen(ctx.getApplicationContext(), !Boolean.FALSE.equals(call.getBoolean("lightScreen", Boolean.TRUE)));
        RestAlert.setLabels(
                call.getString("pause", "Pause"),
                call.getString("resume", "Resume"),
                call.getString("minus", "\u2212 15s"),
                call.getString("plus", "+ 15s"),
                call.getString("skip", "Skip")
        );
        String cues = cuesOf(call);
        JSObject lineObj = (cues == null || cues.length() <= 2) ? call.getObject("line") : null;
        String lineJson = RestAlert.sanitizeLockedLine(lineObj != null ? lineObj.toString() : "");
        RestAlert.schedule(
                ctx.getApplicationContext(),
                at,
                (int) number(call, "id", RestAlert.NOTIFICATION_ID),
                call.getString("title", "Rest over"),
                !Boolean.FALSE.equals(call.getBoolean("sound", Boolean.TRUE)),
                // Settings → Sound (#306): the sound by name; a page from before it sends only `classic`.
                call.getString("tone", Boolean.TRUE.equals(call.getBoolean("classic", Boolean.FALSE)) ? "classic" : "chime"),
                !Boolean.FALSE.equals(call.getBoolean("vibrate", Boolean.TRUE)),
                Boolean.TRUE.equals(call.getBoolean("alarmBuzz", Boolean.FALSE)),
                call.getString("channelId", RestAlert.CHANNEL_ID),
                call.getString("visibility", "public"),
                call.getString("importance", "high"),
                Boolean.TRUE.equals(call.getBoolean("localOnly", Boolean.FALSE)),
                call.getString("countdownTitle", "Rest"),
                number(call, "totalMs", 0),
                // Timed holds that run themselves: the alerts after this one, and whether this one
                // shows the rest's countdown card (a count-in or a hold does not).
                cues,
                !Boolean.FALSE.equals(call.getBoolean("countdown", Boolean.TRUE)),
                lineJson
        );
        call.resolve();
        if (!lineJson.isEmpty() && lineObj != null && NaturalVoiceSpeech.isSupported()) {
            String lVoice = lineObj.optString("voice", "");
            String lText = lineObj.optString("text", "").trim();
            if (lVoice.startsWith("natural:") && !lText.isEmpty()) {
                double rObj = lineObj.optDouble("rate", 1.0);
                float lRate = Double.isFinite(rObj) ? (float) Math.max(0.5, Math.min(2.0, rObj)) : 1.0f;
                NaturalVoiceSpeech.prepare(
                    ctx.getApplicationContext(),
                    java.util.Collections.singletonList(lText),
                    lVoice.substring("natural:".length()),
                    lRate
                );
            }
        }
    }

    /**
     * The page's end-of-rest or end-of-hold buzz with Settings → "Vibrate when the phone is on
     * silent" on (#375). `pattern` is navigator.vibrate's (on, off, on…); Android's waveform starts
     * with an off, so a 0 goes in front.
     */
    @PluginMethod
    public void buzz(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("no context");
            return;
        }
        long[] pattern = new long[] {0, 200, 100, 200};
        JSArray given = call.getArray("pattern");
        if (given != null && given.length() > 0 && given.length() <= 20) {
            long[] p = new long[given.length() + 1];
            boolean ok = true;
            for (int i = 0; i < given.length(); i++) {
                long v = given.optLong(i, -1);
                if (v < 0 || v > 10_000) { ok = false; break; }
                p[i + 1] = v;
            }
            if (ok) pattern = p;
        }
        RestAlert.buzz(ctx.getApplicationContext(), pattern);
        call.resolve();
    }

    /** The end tone now, over whatever plays, which ducks for it (see RestAlert.playNow). */
    @PluginMethod
    public void tone(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("no context");
            return;
        }
        // `at`: the end of the rest or hold this tone is for. When the alarm already rang it (the
        // page thawed after a lock or an app switch and caught up), once is enough (#1007).
        long at = number(call, "at", 0);
        if (at > 0 && !RestAlert.claimForPage(at)) {
            JSObject res = new JSObject();
            res.put("skipped", true);
            call.resolve(res);
            return;
        }
        RestAlert.playNow(ctx.getApplicationContext(), call.getString("kind", "chime"));
        call.resolve();
    }

    /**
     * A spoken cue in the phone's voice (lib/spoken-cues.js): { text, lang, rate, pitch, voice,
     * fallback, flush, patient }. Music ducks for it and comes back up. Routes `natural:` picks
     * to NaturalVoiceSpeech when supported, falling back to SpeechCue on timeout/failure.
     */
    @PluginMethod
    public void speak(PluginCall call) {
        Context ctx = getContext();
        String text = call.getString("text", "");
        if (ctx == null || text == null || text.isEmpty()) {
            call.reject("nothing to say");
            return;
        }
        Double rateObj = call.getDouble("rate");
        Double pitchObj = call.getDouble("pitch");
        float rate = rateObj == null ? 1f : rateObj.floatValue();
        float pitch = pitchObj == null ? 1f : pitchObj.floatValue();
        String lang = call.getString("lang", "");
        String voice = call.getString("voice", "");
        String fallback = call.getString("fallback", "");
        boolean flush = Boolean.TRUE.equals(call.getBoolean("flush", false));
        boolean patient = Boolean.TRUE.equals(call.getBoolean("patient", false));

        android.media.AudioManager am = (android.media.AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        boolean muted = am != null && am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) == 0;

        if (voice != null && voice.startsWith("natural:") && NaturalVoiceSpeech.isSupported()) {
            String raw = voice.substring("natural:".length());
            if (NaturalVoiceSpeech.speak(ctx.getApplicationContext(), text, raw, lang, rate, pitch, fallback, flush, patient)) {
                JSObject res = new JSObject();
                res.put("muted", muted);
                call.resolve(res);
                return;
            }
        }
        if (flush) {
            NaturalVoiceSpeech.hush();
        }
        String systemVoice = voice != null && voice.startsWith("natural:") ? fallback : voice;
        boolean ok = SpeechCue.speak(ctx, text, lang, rate, pitch, systemVoice, flush);
        if (ok) {
            JSObject res = new JSObject();
            res.put("muted", muted);
            call.resolve(res);
        } else call.reject("no voice");
    }

    /** Pre-renders fixed lines ahead in the Natural voice, resolving immediately. */
    @PluginMethod
    public void prepare(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.resolve();
            return;
        }
        JSArray arr = call.getArray("texts");
        List<String> texts = new ArrayList<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String s = arr.optString(i, "");
                if (!s.isEmpty()) texts.add(s);
            }
        }
        String voice = call.getString("voice", "");
        String raw = voice != null && voice.startsWith("natural:") ? voice.substring("natural:".length()) : voice;
        Double rateObj = call.getDouble("rate");
        float rate = rateObj == null ? 1f : Math.max(0.5f, Math.min(2f, rateObj.floatValue()));
        call.resolve();
        if (!texts.isEmpty() && raw != null && !raw.isEmpty() && NaturalVoiceSpeech.isSupported()) {
            NaturalVoiceSpeech.prepare(ctx.getApplicationContext(), texts, raw, rate);
        }
    }

    /**
     * The phone's voices for Settings → Timer alerts → Voice:
     * { voices: [{ id, name, lang, online, quality? }] }.
     */
    @PluginMethod
    public void voices(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("no context");
            return;
        }
        SpeechCue.voices(ctx, list -> {
            JSArray out = new JSArray();
            for (Voice v : list) {
                try {
                    if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                    JSObject o = new JSObject();
                    o.put("id", v.getName());
                    o.put("name", v.getName());
                    o.put("lang", v.getLocale() == null ? "" : v.getLocale().toLanguageTag());
                    o.put("online", v.isNetworkConnectionRequired());
                    int q = v.getQuality();
                    if (q >= Voice.QUALITY_VERY_HIGH) o.put("quality", "premium");
                    else if (q >= Voice.QUALITY_HIGH) o.put("quality", "enhanced");
                    out.put(o);
                } catch (Exception ignored) { /* a voice that cannot describe itself */ }
            }
            JSObject res = new JSObject();
            res.put("voices", out);
            call.resolve(res);
        });
    }

    /** Opens the phone's speech voice download screen, falling back to TTS or system settings. */
    @PluginMethod
    public void installVoices(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("no context");
            return;
        }
        Intent[] intents = new Intent[] {
            new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            new Intent("com.android.settings.TTS_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        };
        boolean opened = false;
        for (Intent intent : intents) {
            try {
                ctx.startActivity(intent);
                opened = true;
                break;
            } catch (ActivityNotFoundException ignored) {
                // try next settings screen
            } catch (Exception ignored) {
                // try next settings screen
            }
        }
        JSObject res = new JSObject();
        res.put("opened", opened);
        call.resolve(res);
    }

    @PluginMethod
    public void hush(PluginCall call) {
        SpeechCue.hush();
        NaturalVoiceSpeech.hush();
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("no context");
            return;
        }
        RestAlert.cancel(ctx.getApplicationContext(), (int) number(call, "id", RestAlert.NOTIFICATION_ID));
        call.resolve();
    }

    /**
     * The rest was paused in the app. The alarm for the old end is called off here, whether or
     * not a countdown is on screen, and the countdown holds at the time the app shows. Resuming
     * in the app schedules the new end, which restarts the clock.
     */
    @PluginMethod
    public void hold(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("no context");
            return;
        }
        Context app = ctx.getApplicationContext();
        RestAlert.clearLockedLine();
        RestAlert.cancelAlarmOnly(app, (int) number(call, "id", RestAlert.NOTIFICATION_ID));
        Intent i = new Intent(app, RestTimerService.class);
        i.setAction(RestAlert.ACTION_HOLD);
        i.putExtra("leftMs", number(call, "leftMs", 0));
        i.putExtra("totalMs", number(call, "totalMs", 0));
        try { app.startService(i); } catch (Exception ignored) { /* no countdown on screen to hold */ }
        call.resolve();
    }

    /** A light tap for the long press on the orb. */
    @PluginMethod
    public void tick(PluginCall call) {
        getActivity().runOnUiThread(() -> bridge.getWebView().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK));
        call.resolve();
    }

    @PluginMethod
    public void setAccent(PluginCall call) {
        int color = (int) number(call, "accent", 0xFFA3E635L);
        int ink = (int) number(call, "ink", 0xFF0C0E12L);
        RestAlert.setAccentColor(color, ink);
        Context ctx = getContext();
        if (ctx != null) {
            Intent i = new Intent(ctx, RestTimerService.class);
            i.setAction(RestAlert.ACTION_ACCENT);
            i.putExtra("accent", color);
            i.putExtra("ink", ink);
            try { ctx.startService(i); } catch (Exception ignored) { /* no rest running */ }
        }
        call.resolve();
    }

    /** The `cues` array ({ dt, title }) as JSON for the alarm's intent, or "" for none. */
    private static String cuesOf(PluginCall call) {
        JSArray cues = call.getArray("cues");
        if (cues == null || cues.length() == 0) return "";
        return cues.toString();
    }

    // PluginCall.getLong only accepts a Long, and a JS timestamp often arrives as a Double
    // (or a Long when it no longer fits in an int). Number covers all three.
    private static long number(PluginCall call, String name, long fallback) {
        JSObject data = call.getData();
        if (data == null) return fallback;
        Object value = data.opt(name);
        if (value instanceof Number) return ((Number) value).longValue();
        return fallback;
    }
}
