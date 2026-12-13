package ch.duartesantos.opengym;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Predicate;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The background check before a missed-day nudge or a workout-day reminder the app scheduled on
 * the phone (frontend lib/nudge-check.js; NudgeCheckPlugin hands it over, NudgeCheckJob runs it).
 * What it keeps: the paired server, the headers a request to it carries (the pairing token among
 * them) and the days something is scheduled for. That goes into the app's private preferences
 * encrypted with a key of the Android Keystore, so the token is no easier to read than in the
 * pairing file it comes from.
 */
final class NudgeCheck {
    static final int JOB_ID = 46_201;
    private static final String PREFS = "opengym_nudge_check";
    private static final String KEY_ALIAS = "opengym-nudge-check";
    static final long MINUTE = 60_000L;
    static final long RETRY_DELAY_MS = 10 * MINUTE;

    private NudgeCheck() {}

    // ---------------------------------------------------------------- what is kept

    static boolean save(Context ctx, JSONObject config) {
        String[] sealed = seal(config.toString());
        if (sealed == null) return false;
        prefs(ctx).edit().putString("iv", sealed[0]).putString("config", sealed[1]).apply();
        return true;
    }

    record StoredPlan(String iv, String encrypted) {
        boolean exists() { return iv != null || encrypted != null; }

        JSONObject read() {
            String plain = open(iv, encrypted);
            try {
                return plain == null ? null : new JSONObject(plain);
            } catch (org.json.JSONException unreadable) {
                return null;
            }
        }
    }

    static synchronized StoredPlan load(Context ctx) {
        SharedPreferences p = prefs(ctx);
        return new StoredPlan(p.getString("iv", null), p.getString("config", null));
    }

    /**
     * `plain` encrypted with this app's Keystore key, as { iv, sealed } in Base64, or null. Also
     * keeps the gym reminder's copy of the server and its headers (GymReminder.saveServer).
     */
    static String[] seal(String plain) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] sealed = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            return new String[] { Base64.encodeToString(c.getIV(), Base64.NO_WRAP), Base64.encodeToString(sealed, Base64.NO_WRAP) };
        } catch (Exception e) {
            return null;
        }
    }

    /** The other way round; null when either part is missing or does not open. */
    static String open(String iv, String sealed) {
        if (iv == null || sealed == null) return null;
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(sealed, Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    static synchronized void clear(Context ctx) {
        prefs(ctx).edit().clear().apply();
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js != null) js.cancel(JOB_ID);
    }

    static synchronized void finish(Context ctx, StoredPlan stored, JSONObject started, JSONArray left, List<Integer> ids) {
        PairingFilePlugin.runIfCurrent(ctx, started, () -> {
            // Compare the exact encrypted record we read at the start. A transient Keystore
            // failure here must not look like the foreground replacing or clearing the plan.
            if (!stored.equals(load(ctx)) || Thread.currentThread().isInterrupted()) return;
            try {
                JSONObject next = settleResult(started, left, () -> {
                    if (!ids.isEmpty()) cancelScheduled(ctx, ids);
                }, plan -> save(ctx, plan));
                schedule(ctx, next);
            } catch (org.json.JSONException ignored) { /* Keep the plan for the next check. */ }
        });
    }

    static JSONObject settleResult(JSONObject started, JSONArray left, Runnable cancelConfirmed, Predicate<JSONObject> save)
            throws org.json.JSONException {
        cancelConfirmed.run();
        JSONObject reduced = new JSONObject(started.toString()).put("entries", left);
        // Keep retrying the saved plan after a transient Keystore error.
        if (save.test(reduced)) return reduced;
        // A confirmed day is still in the saved plan. Back off just as on a network failure.
        long now = System.currentTimeMillis();
        for (JSONObject entry : upcoming(started, now)) recordCheck(entry, false, now);
        return started;
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return gen.generateKey();
    }

    // ---------------------------------------------------------------- the days

    /** The days still ahead, soonest first. */
    static List<JSONObject> upcoming(JSONObject config, long now) {
        List<JSONObject> out = new ArrayList<>();
        JSONArray entries = config == null ? null : config.optJSONArray("entries");
        if (entries == null) return out;
        for (int i = 0; i < entries.length(); i++) {
            JSONObject e = entries.optJSONObject(i);
            if (e != null && e.optLong("at") > now) out.add(e);
        }
        Collections.sort(out, (a, b) -> Long.compare(a.optLong("at"), b.optLong("at")));
        return out;
    }

    /** Whether this entry was already answered inside the 30-minute window before its reminder. */
    static boolean checkedInWindow(JSONObject entry) {
        if (entry == null) return false;
        long checkedAt = entry.optLong("checkedAt", 0L);
        return checkedAt > 0 && checkedAt >= entry.optLong("at") - 30 * MINUTE;
    }

    /** Records a server check on an unsettled entry: skip the window on answer, back off on error. */
    static void recordCheck(JSONObject entry, boolean answered, long now) {
        if (entry == null) return;
        try {
            if (answered) {
                entry.put("checkedAt", now);
                entry.remove("retryAt");
            } else {
                entry.put("retryAt", now + RETRY_DELAY_MS);
            }
        } catch (JSONException ignored) {}
    }

    /**
     * Latency bounds `{ fromMs, untilMs }` for the next background check, or null when nothing
     * upcoming needs one yet.
     */
    static long[] nextWindow(JSONObject config, long now) {
        for (JSONObject e : upcoming(config, now)) {
            if (checkedInWindow(e)) continue;
            long at = e.optLong("at");
            long retryAt = e.optLong("retryAt", 0L);
            if (retryAt > 0 && retryAt >= at - 2 * MINUTE) continue;
            long earliest = Math.max(at - 30 * MINUTE, retryAt);
            long from = Math.max(0, earliest - now);
            long until = Math.max(from + MINUTE, at - 2 * MINUTE - now);
            return new long[] { from, until };
        }
        return null;
    }

    /**
     * Runs the check in the half hour before the next day's first notification, with a network
     * if there is one; at the end of that window it runs anyway (and, offline, changes nothing).
     */
    static void schedule(Context ctx, JSONObject config) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        js.cancel(JOB_ID);
        long[] win = nextWindow(config, System.currentTimeMillis());
        if (win == null) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, NudgeCheckJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(win[0])
                .setOverrideDeadline(win[1])
                .setPersisted(true)
                .build();
        js.schedule(job);
    }

    /**
     * The rule lib/nudge-check.js idsToCancel spells out: a day trained or excused takes its
     * reminder and its nudge, a day the server would not nudge takes the nudge, anything else
     * (another day's answer included) takes nothing.
     */
    static List<Integer> idsToCancel(JSONObject entry, JSONObject answer) {
        List<Integer> out = new ArrayList<>();
        if (entry == null || answer == null) return out;
        String date = entry.optString("date", "");
        if (date.isEmpty() || !date.equals(answer.optString("date", null))) return out;
        boolean done = answer.optBoolean("done", false) && answer.opt("done") instanceof Boolean;
        boolean noNudge = answer.opt("nudge") instanceof Boolean && !answer.optBoolean("nudge", true);
        if (done) addAll(out, entry.optJSONArray("reminder"));
        if (done || noNudge) addAll(out, entry.optJSONArray("nudge"));
        return out;
    }

    private static void addAll(List<Integer> out, JSONArray ids) {
        if (ids == null) return;
        for (int i = 0; i < ids.length(); i++) if (ids.opt(i) instanceof Number) out.add(ids.optInt(i));
    }

    /**
     * Takes back notifications @capacitor/local-notifications scheduled: its alarm (the same
     * PendingIntent it set, LocalNotificationManager.cancelTimerForNotification) and its stored
     * record, which a reboot would otherwise schedule again.
     */
    static void cancelScheduled(Context ctx, List<Integer> ids) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        NotificationStorage storage = new NotificationStorage(ctx);
        for (int id : ids) {
            int flags = PendingIntent.FLAG_NO_CREATE;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, id, new Intent(ctx, TimedNotificationPublisher.class), flags);
            if (pi != null) {
                if (am != null) am.cancel(pi);
                pi.cancel();
            }
            storage.deleteNotification(String.valueOf(id));
        }
    }
}
