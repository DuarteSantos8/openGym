package ch.duartesantos.opengym;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.Intent;
import android.widget.RemoteViews;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.View;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Alarm for the rest between sets. The WebView timer does not run with the screen locked.
 * This posts a notification for the countdown and, when the rest ends, the end alert and tone.
 * The shade shows it when notifications are allowed. The lock screen shows it only when
 * the user also allows notifications there.
 */
public final class RestAlert {
    static final String ACTION = "ch.duartesantos.opengym.action.REST_OVER";
    static final String ACTION_PAUSE = "ch.duartesantos.opengym.rest.PAUSE";
    static final String ACTION_MINUS = "ch.duartesantos.opengym.rest.MINUS";
    static final String ACTION_PLUS = "ch.duartesantos.opengym.rest.PLUS";
    static final String ACTION_SKIP = "ch.duartesantos.opengym.rest.SKIP";
    static final String ACTION_ACCENT = "ch.duartesantos.opengym.rest.ACCENT";
    static final String ACTION_HOLD = "ch.duartesantos.opengym.rest.HOLD";
    // The workout card changed (WorkoutNotification): the countdown draws its next-set line again.
    static final String ACTION_REFRESH = "ch.duartesantos.opengym.rest.REFRESH";
    private static final String LAST_PREFS = "opengym_rest_last";
    static final String EXTRA_COUNTDOWN_TOKEN = "countdownToken";
    static final String CHANNEL_ID = "rest-over";
    /**
     * Settings → Vibrate off. Android keeps a channel's vibration as it was when the channel was
     * created (after that it is the user's, in the system settings), so "rest-over" buzzes for
     * good and an end that must not buzz goes out on this channel, which never vibrates.
     */
    static final String QUIET_CHANNEL_ID = "rest-over-quiet";
    private static String lastAlertTitle = "Rest over";
    private static boolean lastSound = true;
    private static String lastTone = "chime";
    private static boolean lastVibrate = true;
    private static boolean lastAlarmBuzz = false;
    private static String lastChannel = CHANNEL_ID;
    // Whether the last* fields above hold the page's settings in this process. A process that was
    // started by a notification button or the countdown (the page asleep or gone) has only the
    // defaults, which ring the chime even with Sound off (#1709): loadLast reads them from disk.
    private static boolean haveLast = false;
    private static String labPause = "Pause";
    private static String labResume = "Resume";
    private static String labMinus = "\u2212 15s";
    private static String labPlus = "+ 15s";
    private static String labSkip = "Skip";
    // Timed holds that run themselves (lib/auto-holds.js): the alerts after this one, as JSON
    // [{ dt, title }], each dt in ms after this alert's own time. Empty: a plain rest.
    private static String lastCues = "";
    // Optional rest-over spoken line / clip JSON for screen-off playback (empty for none).
    private static volatile String lastLine = "";
    private static int lastAccent = 0xFFA3E635;
    private static int lastInk = 0xFF0C0E12;
    static final int COUNTDOWN_ID = 41;
    static final int NOTIFICATION_ID = 42;
    static final String COUNTDOWN_CHANNEL_ID = "rest-countdown";
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    private static final int RATE = RestTone.RATE;
    private static final long[] VIBRATE = new long[] {0, 200, 100, 200, 100, 400};

    private static AudioTrack current;
    // The end that rang last, and whether the page played it (RestAlertPlugin.tone with its `at`).
    private static final RestCountdownPlan.EndLedger ledger = new RestCountdownPlan.EndLedger();
    // The end of the rest booked last (schedule, updateAlarm, chainNext): an alarm for another
    // end is a left-over one (#995). 0 after cancel, and after the process restarted.
    private static volatile long bookedAt;
    // Ownership token for the active countdown service: an older alert finishing speech after a
    // newer rest starts must not stop the newer rest's countdown.
    private static final Object COUNTDOWN_LOCK = new Object();
    private static long countdownSeq = Math.max(1L, System.currentTimeMillis() << 10);
    private static long activeCountdownToken;

    private RestAlert() {}

    /**
     * `alarmBuzz` is Settings → "Vibrate when the phone is on silent" (#375): the end buzzes as an
     * alarm, which silent mode lets through, and the notification goes out on the quiet channel so
     * a phone with its ringer on does not buzz twice.
     */
    public static void schedule(Context ctx, long at, int id, String title, boolean sound, String tone, boolean vibrate,
                                boolean alarmBuzz, String channelId, String visibility, String importance,
                                boolean localOnly, String countdownTitle, long totalMs) {
        schedule(ctx, at, id, title, sound, tone, vibrate, alarmBuzz, channelId, visibility, importance, localOnly,
                countdownTitle, totalMs, "", true);
    }

    /**
     * `cues` (JSON [{ dt, title }], may be empty): the alerts that follow this one by themselves, for
     * timed holds that run themselves (lib/auto-holds.js): the count-in, the go and the end of each
     * hold. Each is booked when the one before it rang (chainNext), at its time after that one, so a
     * paused or lengthened rest moves them all. `countdown` false: no countdown card (a count-in or
     * a hold has none, the card's buttons are the rest's), and a rest card still up goes.
     */
    public static void schedule(Context ctx, long at, int id, String title, boolean sound, String tone, boolean vibrate,
                                boolean alarmBuzz, String channelId, String visibility, String importance,
                                boolean localOnly, String countdownTitle, long totalMs, String cues, boolean countdown) {
        schedule(ctx, at, id, title, sound, tone, vibrate, alarmBuzz, channelId, visibility, importance,
                localOnly, countdownTitle, totalMs, cues, countdown, "");
    }

    public static void schedule(Context ctx, long at, int id, String title, boolean sound, String tone, boolean vibrate,
                                boolean alarmBuzz, String channelId, String visibility, String importance,
                                boolean localOnly, String countdownTitle, long totalMs, String cues, boolean countdown, String lineJson) {
        alarmBuzz = vibrate && alarmBuzz;
        channelId = channelFor(channelId, vibrate);
        String safeLine = sanitizeLockedLine(lineJson);
        Intent intent = alarmIntent(ctx);
        intent.putExtra("id", id);
        intent.putExtra("title", title == null ? "" : title);
        intent.putExtra("sound", sound);
        intent.putExtra("tone", tone == null ? "chime" : tone);
        intent.putExtra("vibrate", vibrate);
        intent.putExtra("alarmBuzz", alarmBuzz);
        intent.putExtra("channelId", channelId);
        intent.putExtra("visibility", visibility == null ? "public" : visibility);
        intent.putExtra("importance", importance == null ? "high" : importance);
        intent.putExtra("localOnly", localOnly);
        intent.putExtra("at", at);
        intent.putExtra("cues", cues == null ? "" : cues);
        if (!safeLine.isEmpty()) intent.putExtra("line", safeLine);
        long countdownToken = countdown ? claimCountdownToken() : 0L;
        if (countdownToken > 0) intent.putExtra(EXTRA_COUNTDOWN_TOKEN, countdownToken);
        bookedAt = at;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, id, intent, FLAGS);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        boolean exact = canExact(am);
        try {
            if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            exact = false;
        }
        if (!exact) Log.w("openGym", "exact alarms not allowed; the rest countdown sounds the end itself");
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            String posted = alarmBuzz ? QUIET_CHANNEL_ID : channelId;
            ensureChannel(ctx, nm, posted, importanceOf(importance), visibilityOf(visibility), !alarmBuzz && vibrate);
        }
        lastAlertTitle = title == null ? "Rest over" : title;
        lastSound = sound;
        lastTone = tone == null ? "chime" : tone;
        lastVibrate = vibrate;
        lastAlarmBuzz = alarmBuzz;
        lastChannel = channelId;
        lastCues = cues == null ? "" : cues;
        haveLast = true;
        lastLine = safeLine;
        remember(ctx, title, sound, tone, vibrate, alarmBuzz, channelId, visibility, importance, localOnly, countdownTitle);
        if (countdown) startCountdown(ctx, at, totalMs, countdownTitle, countdownToken);
        else stopCountdown(ctx);
    }

    /**
     * The page's last rest settings, kept on disk: Log set on the workout card starts the rest after
     * the set with the page asleep or the process gone, and it should sound like the page's own.
     */
    private static void remember(Context ctx, String title, boolean sound, String tone, boolean vibrate, boolean alarmBuzz,
                                 String channelId, String visibility, String importance, boolean localOnly, String countdownTitle) {
        try {
            JSONObject o = new JSONObject();
            o.put("title", title == null ? "" : title);
            o.put("sound", sound);
            o.put("tone", tone == null ? "chime" : tone);
            o.put("vibrate", vibrate);
            o.put("alarmBuzz", alarmBuzz);
            o.put("channelId", channelId);
            o.put("visibility", visibility == null ? "public" : visibility);
            o.put("importance", importance == null ? "high" : importance);
            o.put("localOnly", localOnly);
            o.put("countdownTitle", countdownTitle == null ? "" : countdownTitle);
            o.put("pause", labPause);
            o.put("resume", labResume);
            o.put("minus", labMinus);
            o.put("plus", labPlus);
            o.put("skip", labSkip);
            o.put("accent", lastAccent);
            o.put("ink", lastInk);
            ctx.getApplicationContext().getSharedPreferences(LAST_PREFS, Context.MODE_PRIVATE).edit().putString("last", o.toString()).apply();
        } catch (Exception ignored) { /* the defaults then */ }
    }

    /** The settings remember() kept, into the last* fields, when this process never got them. */
    private static void loadLast(Context ctx) {
        if (haveLast) return;
        try {
            String s = ctx.getApplicationContext().getSharedPreferences(LAST_PREFS, Context.MODE_PRIVATE).getString("last", null);
            if (s == null) return;
            JSONObject o = new JSONObject(s);
            String title = o.optString("title", "");
            if (!title.isEmpty()) lastAlertTitle = title;
            lastSound = o.optBoolean("sound", lastSound);
            lastTone = o.optString("tone", lastTone);
            lastVibrate = o.optBoolean("vibrate", lastVibrate);
            lastAlarmBuzz = o.optBoolean("alarmBuzz", lastAlarmBuzz);
            lastChannel = o.optString("channelId", lastChannel);
            haveLast = true;
        } catch (Exception ignored) { /* the defaults stay */ }
    }

    /**
     * A rest from the workout card's Log set: like the page's last one, ending at `at`. The page
     * books it again when it applies the tap, from the tap's own time, so the two agree.
     */
    static void scheduleLikeLast(Context ctx, long at, long totalMs, String fallbackTitle) {
        JSONObject o = null;
        try {
            String s = ctx.getApplicationContext().getSharedPreferences(LAST_PREFS, Context.MODE_PRIVATE).getString("last", null);
            if (s != null) o = new JSONObject(s);
        } catch (Exception ignored) { o = null; }
        if (o == null) o = new JSONObject();
        setLabels(o.optString("pause"), o.optString("resume"), o.optString("minus"), o.optString("plus"), o.optString("skip"));
        if (o.has("accent")) setAccentColor(o.optInt("accent", lastAccent), o.optInt("ink", lastInk));
        String title = o.optString("title", "");
        schedule(ctx, at, NOTIFICATION_ID, title.isEmpty() ? fallbackTitle : title, o.optBoolean("sound", true),
                o.optString("tone", "chime"), o.optBoolean("vibrate", true), o.optBoolean("alarmBuzz", false),
                o.optString("channelId", CHANNEL_ID), o.optString("visibility", "public"), o.optString("importance", "high"),
                o.optBoolean("localOnly", false), o.optString("countdownTitle", "Rest"), totalMs, "", true);
    }

    /** Whether the alert booked now has more after it (a chain of holds that run themselves). */
    static boolean hasCues() {
        return lastCues != null && lastCues.length() > 2;
    }

    /**
     * The next alert of a chain (see schedule), booked as this one rings: at its time after this
     * one's, with the ones after it carried along. Alarm only, no countdown card. Nothing when the
     * chain is over or the page called it off.
     */
    static void chainNext(Context ctx, Intent fired) {
        String cues = fired.getStringExtra("cues");
        if (cues == null || cues.length() <= 2) return;
        try {
            JSONArray list = new JSONArray(cues);
            if (list.length() == 0) return;
            long base = fired.getLongExtra("at", System.currentTimeMillis());
            JSONObject first = list.getJSONObject(0);
            long dt = Math.max(0, first.optLong("dt", 0));
            long at = Math.max(base + dt, System.currentTimeMillis() + 250);
            JSONArray rest = new JSONArray();
            for (int i = 1; i < list.length(); i++) {
                JSONObject c = list.getJSONObject(i);
                JSONObject r = new JSONObject();
                r.put("dt", Math.max(0, c.optLong("dt", 0) - dt));
                r.put("title", c.optString("title", ""));
                rest.put(r);
            }
            String title = first.optString("title", "");
            Intent next = alarmIntent(ctx);
            next.putExtra("id", NOTIFICATION_ID);
            next.putExtra("title", title);
            next.putExtra("sound", fired.getBooleanExtra("sound", lastSound));
            next.putExtra("tone", fired.getStringExtra("tone") == null ? lastTone : fired.getStringExtra("tone"));
            next.putExtra("vibrate", fired.getBooleanExtra("vibrate", lastVibrate));
            next.putExtra("alarmBuzz", fired.getBooleanExtra("alarmBuzz", lastAlarmBuzz));
            next.putExtra("channelId", fired.getStringExtra("channelId") == null ? lastChannel : fired.getStringExtra("channelId"));
            next.putExtra("visibility", "public");
            next.putExtra("importance", "high");
            next.putExtra("localOnly", false);
            next.putExtra("at", at);
            next.putExtra("cues", rest.toString());
            lastAlertTitle = title;
            lastCues = rest.toString();
            bookedAt = at;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, NOTIFICATION_ID, next, FLAGS);
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            try {
                if (canExact(am)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } catch (SecurityException e) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (Exception e) {
            Log.w("openGym", "hold chain: next alert not booked", e);
        }
    }

    /**
     * Settings → Light up the screen at rest end (#1475). On disk, not in the alarm's intent: the
     * end can ring from the countdown, a moved alarm or a rest the workout card started, with the
     * page asleep or the process gone. On unless the page said off.
     */
    static void setLightScreen(Context ctx, boolean on) {
        ctx.getSharedPreferences(LAST_PREFS, Context.MODE_PRIVATE).edit().putBoolean("lightScreen", on).apply();
    }

    private static boolean lightScreen(Context ctx) {
        return ctx.getSharedPreferences(LAST_PREFS, Context.MODE_PRIVATE).getBoolean("lightScreen", true);
    }

    public static void setAccentColor(int accent, int ink) {
        lastAccent = accent;
        lastInk = ink;
    }

    public static void setLabels(String pause, String resume, String minus, String plus, String skip) {
        if (pause != null && !pause.isEmpty()) labPause = pause;
        if (resume != null && !resume.isEmpty()) labResume = resume;
        if (minus != null && !minus.isEmpty()) labMinus = minus;
        if (plus != null && !plus.isEmpty()) labPlus = plus;
        if (skip != null && !skip.isEmpty()) labSkip = skip;
    }

    static void clearLockedLine() {
        lastLine = "";
    }

    public static void cancel(Context ctx, int id) {
        lastCues = "";
        lastLine = "";
        bookedAt = 0;
        stopCountdown(ctx);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, id, alarmIntent(ctx), FLAGS);
        am.cancel(pi);
        pi.cancel();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.cancel(id);
    }

    /**
     * The countdown reached the end itself. Without the exact-alarm permission, which Android 14
     * no longer grants at install, the alarm may be batched up to three quarters of the rest late
     * (on an emulator it came 50 seconds after a 90-second rest), so the countdown sounds the end
     * and the alarm is only the fallback for a countdown that was not running.
     */
    static void fireFromCountdown(Context ctx, long at, long countdownToken) {
        loadLast(ctx);
        cancelAlarmOnly(ctx, NOTIFICATION_ID);
        Intent intent = alarmIntent(ctx);
        intent.putExtra("id", NOTIFICATION_ID);
        intent.putExtra("title", lastAlertTitle);
        intent.putExtra("sound", lastSound);
        intent.putExtra("tone", lastTone);
        intent.putExtra("vibrate", lastVibrate);
        intent.putExtra("alarmBuzz", lastAlarmBuzz);
        intent.putExtra("channelId", lastChannel);
        intent.putExtra("at", at);
        intent.putExtra("cues", lastCues);
        if (lastLine != null && !lastLine.isEmpty()) intent.putExtra("line", lastLine);
        if (countdownToken > 0) intent.putExtra(EXTRA_COUNTDOWN_TOKEN, countdownToken);
        intent.putExtra("fromCountdown", true);
        new Thread(() -> fire(ctx, intent), "opengym-rest").start();
    }

    /**
     * One alert per end: the countdown and an exact alarm reach the same end in the same instant,
     * and the page may have played it on screen already (#1007: a WebView that thawed late chimed
     * a second time after the alarm). Near enough counts when the page is one of the two. With
     * the app on screen nothing is claimed here: the page plays that end (see EndLedger).
     */
    private static synchronized boolean claim(long at, boolean appInFront) {
        return ledger.claimNative(at, appInFront);
    }

    /** The page is about to play the end of `at` itself: false when this end already rang. */
    static synchronized boolean claimForPage(long at) {
        return ledger.claimPage(at);
    }

    private static synchronized boolean pageRang(long at) {
        return ledger.pageRang(at);
    }

    /** Runs off the main thread. Holds the CPU until the tone has finished. */
    public static void fire(Context ctx, Intent intent) {
        long at = intent.getLongExtra("at", 0);
        int verdict = RestCountdownPlan.alarmVerdict(at, System.currentTimeMillis(), bookedAt,
                intent.getBooleanExtra("fromCountdown", false));
        if (verdict == RestCountdownPlan.STALE) {
            Log.w("openGym", "rest alarm for an end no longer booked, ignored");
            return;
        }
        if (verdict == RestCountdownPlan.REBOOK) {
            Log.w("openGym", "rest alarm came " + (at - System.currentTimeMillis()) + " ms early, booked again");
            rebook(ctx, intent, at);
            return;
        }
        long countdownToken = intent.getLongExtra(EXTRA_COUNTDOWN_TOKEN, 0);
        String lineJson = intent.getStringExtra("line");
        boolean hasLine = lineJson != null && !lineJson.isEmpty();
        PowerManager.WakeLock cpu = null;
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            cpu = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "opengym:rest");
            cpu.acquire((hasLine ? 22_000 : 10_000) + RestCountdownPlan.WAIT_MAX_MS);
        } catch (Exception ignored) { /* tone still attempts without the lock */ }
        try {
            // A few seconds early: wait for the end here rather than book an alarm that close.
            if (verdict == RestCountdownPlan.WAIT) {
                long booked = bookedAt;
                try {
                    Thread.sleep(Math.max(0, at - System.currentTimeMillis()));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                // Called off or replaced while it waited (skip, a new rest).
                if (booked > 0 && bookedAt != booked) return;
            }
            // The app is on screen: the page chimes, buzzes and flashes the end itself, and its
            // bar says Ready. A tone and a banner on top would say it twice. Asking the page to
            // hush this alarm instead raced it: the page's last tick and this alarm land in the
            // same few milliseconds, and whichever came first decided. So this end is not
            // claimed here, and the page's tone (RestAlertPlugin.tone) still gets to ring it.
            boolean inFront = RestAlertPlugin.appInFront();
            if (!claim(at, inFront)) {
                // In front, or the page rang this end on screen: the card is all that is left.
                // Otherwise the countdown and the alarm both reached it and the other one rings.
                if (inFront || pageRang(at)) stopCountdownIf(ctx, countdownToken);
                return;
            }
            if (lightScreen(ctx)) pokeScreen(ctx);
            boolean vibrate = intent.getBooleanExtra("vibrate", true);
            boolean alarmBuzz = vibrate && intent.getBooleanExtra("alarmBuzz", false);
            boolean shown = showNotification(ctx, intent, alarmBuzz);
            // On silent the channel's buzz is muted; an alarm's is not (#375). The notification
            // went out on the quiet channel, so this is the one buzz with the ringer on too.
            if (alarmBuzz) buzz(ctx, VIBRATE);
            // Settings → Vibrate off is off here too: without notifications this buzz is the alert.
            else if (!shown && vibrate) vibrateFallback(ctx);
            // Locked or in the background, the page does not play its chime, so this is the one:
            // the same sound as Settings → Sound picks for the page (RestTone.render).
            boolean play = intent.getBooleanExtra("sound", true);
            if (play) playSound(ctx, toneOf(intent));
            if (hasLine) playLockedLine(ctx, lineJson, play);
            // A chain of holds that run themselves goes on with the page asleep: its next alert.
            chainNext(ctx, intent);
            // The countdown card is the foreground-service notification. Drop it once the
            // "rest over" alert is up and the tone has played, including when the WebView is
            // frozen. Not before the tone: the service is what keeps this process in the
            // foreground, and a process that has just dropped out of it can be frozen or cut
            // off mid-tone with the screen off.
            stopCountdownIf(ctx, countdownToken);
        } finally {
            if (cpu != null && cpu.isHeld()) cpu.release();
        }
    }

    /**
     * The same alert again for its own end, after it came early. As an alarm clock where exact
     * alarms are allowed: phones that move exact alarms forward leave those alone.
     */
    private static void rebook(Context ctx, Intent fired, long at) {
        Intent again = alarmIntent(ctx);
        if (fired.getExtras() != null) again.putExtras(fired.getExtras());
        int id = fired.getIntExtra("id", NOTIFICATION_ID);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, id, again, FLAGS);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        try {
            if (canExact(am)) am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, openApp(ctx)), pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    private static Intent alarmIntent(Context ctx) {
        Intent intent = new Intent(ctx, RestAlertReceiver.class);
        intent.setAction(ACTION);
        return intent;
    }

    /** Whether the rest-over alarm is exact (and wakes the phone on time, also in Doze). */
    static boolean exactAllowed(Context ctx) {
        try {
            return canExact((AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE));
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean canExact(AlarmManager am) {
        if (Build.VERSION.SDK_INT < 31) return true;
        return am.canScheduleExactAlarms();
    }

    @SuppressWarnings("deprecation")
    private static void pokeScreen(Context ctx) {
        // Best effort so the notification is already lit. Newer Android builds ignore
        // ACQUIRE_CAUSES_WAKEUP; the posted notification is what the shade still shows.
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            PowerManager.WakeLock screen = pm.newWakeLock(
                    PowerManager.SCREEN_DIM_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                    "opengym:rest-screen");
            screen.acquire(3000);
        } catch (Exception ignored) { /* */ }
    }

    @SuppressWarnings("deprecation")
    private static boolean showNotification(Context ctx, Intent intent, boolean alarmBuzz) {
        String title = intent.getStringExtra("title");
        if (title == null || title.isEmpty()) title = "Rest’s over. Next set!";
        // With the alarm buzz on, the notification itself stays still: the buzz comes from buzz().
        boolean vibrate = intent.getBooleanExtra("vibrate", true) && !alarmBuzz;
        String channelId = channelFor(intent.getStringExtra("channelId"), vibrate);
        int id = intent.getIntExtra("id", NOTIFICATION_ID);
        boolean localOnly = intent.getBooleanExtra("localOnly", false);
        int visibility = visibilityOf(intent.getStringExtra("visibility"));
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return false;
        ensureChannel(ctx, nm, channelId, importanceOf(intent.getStringExtra("importance")), visibility, vibrate);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, channelId)
                : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_stat_dumbbell)
                .setContentTitle(title)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(visibility)
                .setColor(lastAccent)
                .setContentIntent(openApp(ctx));
        // Android 8+ takes the vibration from the channel; before that, from the notification.
        if (vibrate) b.setVibrate(VIBRATE);
        if (Build.VERSION.SDK_INT >= 26) b.setOnlyAlertOnce(false);
        else b.setPriority(Notification.PRIORITY_HIGH);
        if (localOnly) b.setLocalOnly(true);
        try {
            nm.notify(id, b.build());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** The quiet channel when Vibrate is off, whatever channel the page named. */
    static String channelFor(String channelId, boolean vibrate) {
        if (!vibrate) return QUIET_CHANNEL_ID;
        if (channelId == null || channelId.isEmpty() || QUIET_CHANNEL_ID.equals(channelId)) return CHANNEL_ID;
        return channelId;
    }

    private static void ensureChannel(Context ctx, NotificationManager nm, String channelId, int importance, int visibility, boolean vibrate) {
        if (Build.VERSION.SDK_INT < 26) return;
        if (nm.getNotificationChannel(channelId) != null) return;
        NotificationChannel channel = new NotificationChannel(
                channelId, ctx.getString(vibrate ? R.string.rest_channel_name : R.string.rest_quiet_channel_name), importance);
        channel.setDescription(ctx.getString(R.string.rest_channel_desc));
        channel.setLockscreenVisibility(visibility);
        if (vibrate) {
            channel.enableVibration(true);
            channel.setVibrationPattern(VIBRATE);
        } else {
            channel.enableVibration(false);
            channel.setVibrationPattern(null);
        }
        // Silent on purpose. The beep is the in-app tone or playSound(), not a second ding
        // from this channel.
        channel.setSound(null, null);
        nm.createNotificationChannel(channel);
    }

    private static PendingIntent openApp(Context ctx) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(ctx, NOTIFICATION_ID + 1, open, FLAGS);
    }

    private static int importanceOf(String name) {
        if ("max".equals(name)) return NotificationManager.IMPORTANCE_MAX;
        if ("low".equals(name)) return NotificationManager.IMPORTANCE_LOW;
        if ("min".equals(name)) return NotificationManager.IMPORTANCE_MIN;
        if ("default".equals(name)) return NotificationManager.IMPORTANCE_DEFAULT;
        return NotificationManager.IMPORTANCE_HIGH;
    }

    private static int visibilityOf(String name) {
        if ("secret".equals(name)) return Notification.VISIBILITY_SECRET;
        if ("private".equals(name)) return Notification.VISIBILITY_PRIVATE;
        return Notification.VISIBILITY_PUBLIC;
    }

    @SuppressWarnings("deprecation")
    private static void vibrateFallback(Context ctx) {
        try {
            Vibrator vibrator = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null) return;
            if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(VIBRATE, -1));
            else vibrator.vibrate(VIBRATE, -1);
        } catch (Exception ignored) { /* */ }
    }

    /**
     * A buzz silent mode lets through (#375): vibration with the alarm usage, which the system
     * plays in silent and vibrate-only modes like the clock app's alarm. `pattern` is Android's
     * waveform (off, on, off, on…). Do Not Disturb still decides, as it does for alarms.
     */
    @SuppressWarnings("deprecation")
    static void buzz(Context ctx, long[] pattern) {
        try {
            Vibrator vibrator;
            if (Build.VERSION.SDK_INT >= 31) {
                VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm == null ? null : vm.getDefaultVibrator();
            } else {
                vibrator = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator == null || !vibrator.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 33) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1),
                        VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM));
                return;
            }
            AudioAttributes alarm = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1), alarm);
            else vibrator.vibrate(pattern, -1, alarm);
        } catch (Exception ignored) { /* nothing else to fall back on here */ }
    }

    static void updateAlarm(Context ctx, long at, long countdownToken) {
        if (at <= System.currentTimeMillis()) {
            cancelAlarmOnly(ctx, NOTIFICATION_ID);
            return;
        }
        loadLast(ctx);
        Intent intent = alarmIntent(ctx);
        intent.putExtra("id", NOTIFICATION_ID);
        intent.putExtra("title", lastAlertTitle);
        intent.putExtra("sound", lastSound);
        intent.putExtra("tone", lastTone);
        intent.putExtra("vibrate", lastVibrate);
        intent.putExtra("alarmBuzz", lastAlarmBuzz);
        intent.putExtra("channelId", lastChannel);
        intent.putExtra("visibility", "public");
        intent.putExtra("importance", "high");
        intent.putExtra("localOnly", false);
        intent.putExtra("at", at);
        // The chain's alerts are relative to this end, so a rest paused or lengthened on the card
        // moves them with it.
        intent.putExtra("cues", lastCues);
        if (countdownToken > 0) intent.putExtra(EXTRA_COUNTDOWN_TOKEN, countdownToken);
        bookedAt = at;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, NOTIFICATION_ID, intent, FLAGS);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        try {
            if (canExact(am)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    static void cancelAlarmOnly(Context ctx, int id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, id, alarmIntent(ctx), FLAGS);
        am.cancel(pi);
    }

    static long claimCountdownToken() {
        synchronized (COUNTDOWN_LOCK) {
            activeCountdownToken = ++countdownSeq;
            return activeCountdownToken;
        }
    }

    static boolean releaseCountdownToken(long token) {
        if (token <= 0) return false;
        synchronized (COUNTDOWN_LOCK) {
            if (activeCountdownToken != token) return false;
            activeCountdownToken = 0;
            return true;
        }
    }

    static void clearCountdownToken() {
        synchronized (COUNTDOWN_LOCK) {
            activeCountdownToken = 0;
        }
    }

    static void startCountdown(Context ctx, long endsAt, long totalMs, String title, long countdownToken) {
        synchronized (COUNTDOWN_LOCK) {
            if (countdownToken <= 0 || activeCountdownToken != countdownToken) return;
            Intent i = new Intent(ctx, RestTimerService.class);
            i.putExtra("endsAt", endsAt);
            i.putExtra("totalMs", totalMs);
            i.putExtra("title", title == null || title.isEmpty() ? "Rest" : title);
            i.putExtra("pause", labPause);
            i.putExtra("resume", labResume);
            i.putExtra("minus", labMinus);
            i.putExtra("plus", labPlus);
            i.putExtra("skip", labSkip);
            i.putExtra("accent", lastAccent);
            i.putExtra("ink", lastInk);
            i.putExtra(EXTRA_COUNTDOWN_TOKEN, countdownToken);
            try {
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
                else ctx.startService(i);
            } catch (Exception e) {
                Log.w("openGym", "rest countdown not started", e);
            }
        }
    }

    static void stopCountdown(Context ctx) {
        synchronized (COUNTDOWN_LOCK) {
            clearCountdownToken();
            stopCountdownService(ctx);
        }
    }

    static boolean stopCountdownIf(Context ctx, long countdownToken) {
        synchronized (COUNTDOWN_LOCK) {
            if (!releaseCountdownToken(countdownToken)) return false;
            stopCountdownService(ctx);
            return true;
        }
    }

    private static void stopCountdownService(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, RestTimerService.class));
        } catch (Exception ignored) { /* already gone */ }
    }

    /**
     * One clock and one bar, in both the collapsed and the expanded card. The standard
     * title/text/subtext slots are left empty: Samsung prints each of them, which stacked
     * the same time three times next to the bar.
     */
    static Notification countdownNotification(Context ctx, long leftMs, long totalMs, boolean paused,
                                              String pause, String resume, String minus, String plus, String skip,
                                              int accent, int ink) {
        return countdownNotification(ctx, leftMs, totalMs, paused, pause, resume, minus, plus, skip, accent, ink, null);
    }

    /** `next`: the line about the set after the rest, from the workout card; null for none. */
    @SuppressWarnings("deprecation")
    static Notification countdownNotification(Context ctx, long leftMs, long totalMs, boolean paused,
                                              String pause, String resume, String minus, String plus, String skip,
                                              int accent, int ink, String next) {
        int max = (int) Math.max(1, Math.round(totalMs / 1000.0));
        int left = (int) Math.min(max, (Math.max(0, leftMs) + 999) / 1000);
        String clock = clock(left);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        ensureCountdownChannel(ctx, nm);
        // Running: the system counts the clock down itself (Chronometer), so the card needs no
        // repost per second for the time. Paused: a plain text, which cannot drift when the
        // shade redraws the card later.
        long base = paused ? 0 : RestCountdownPlan.chronometerBase(SystemClock.elapsedRealtime(), leftMs);
        RemoteViews compact = new RemoteViews(ctx.getPackageName(), R.layout.rest_countdown);
        fillClock(compact, clock, max, left, accent, paused, base);
        RemoteViews expanded = new RemoteViews(ctx.getPackageName(), R.layout.rest_countdown_big);
        fillClock(expanded, clock, max, left, accent, paused, base);
        applyAccent(expanded, accent, ink);
        if (next != null && !next.isEmpty()) {
            expanded.setTextViewText(R.id.rest_next, next);
            expanded.setViewVisibility(R.id.rest_next, View.VISIBLE);
        }
        expanded.setTextViewText(R.id.rest_pause, paused ? resume : pause);
        expanded.setTextViewText(R.id.rest_minus, minus);
        expanded.setTextViewText(R.id.rest_plus, plus);
        expanded.setTextViewText(R.id.rest_skip, skip);
        expanded.setOnClickPendingIntent(R.id.rest_pause, control(ctx, ACTION_PAUSE, 51));
        expanded.setOnClickPendingIntent(R.id.rest_minus, control(ctx, ACTION_MINUS, 52));
        expanded.setOnClickPendingIntent(R.id.rest_plus, control(ctx, ACTION_PLUS, 53));
        expanded.setOnClickPendingIntent(R.id.rest_skip, control(ctx, ACTION_SKIP, 54));
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, COUNTDOWN_CHANNEL_ID)
                : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_stat_dumbbell)
                .setShowWhen(false)
                .setOngoing(true)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setColor(accent)
                .setContentIntent(openApp(ctx))
                .setLocalOnly(true);
        if (Build.VERSION.SDK_INT >= 24) {
            b.setCustomContentView(compact);
            b.setCustomBigContentView(expanded);
            b.setStyle(new Notification.DecoratedCustomViewStyle());
        } else {
            b.setContentTitle(clock);
            b.setProgress(max, left, false);
        }
        if (Build.VERSION.SDK_INT >= 26) b.setOnlyAlertOnce(true);
        else b.setPriority(Notification.PRIORITY_DEFAULT);
        // Android 12+ holds the first foreground-service notification for 10 seconds
        // unless the notification asks to be shown immediately. Later rests in the
        // same process skip that hold, which is why only the first one looked late.
        if (Build.VERSION.SDK_INT >= 31) {
            b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return b.build();
    }

    private static void fillClock(RemoteViews views, String clock, int max, int left, int accent,
                                  boolean paused, long base) {
        views.setTextViewText(R.id.rest_clock, clock);
        views.setViewVisibility(R.id.rest_clock, paused ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.rest_chrono, paused ? View.GONE : View.VISIBLE);
        if (!paused) {
            views.setChronometer(R.id.rest_chrono, base, null, true);
            views.setChronometerCountDown(R.id.rest_chrono, true);
        } else {
            views.setChronometer(R.id.rest_chrono, 0, null, false);
        }
        views.setProgressBar(R.id.rest_bar, max, left, false);
        if (Build.VERSION.SDK_INT >= 31) {
            views.setColorStateList(R.id.rest_bar, "setProgressTintList", ColorStateList.valueOf(accent));
        }
    }

    private static void applyAccent(RemoteViews views, int accent, int ink) {
        views.setTextColor(R.id.rest_pause, accent);
        views.setTextColor(R.id.rest_minus, accent);
        views.setTextColor(R.id.rest_plus, accent);
        views.setTextColor(R.id.rest_skip, ink);
        if (Build.VERSION.SDK_INT >= 31) {
            views.setColorStateList(R.id.rest_skip, "setBackgroundTintList", ColorStateList.valueOf(accent));
        }
    }

    static PendingIntent control(Context ctx, String action, int code) {
        Intent i = new Intent(ctx, RestTimerService.class);
        i.setAction(action);
        return PendingIntent.getService(ctx, code, i, FLAGS);
    }

    static String clock(int sec) {
        return (sec / 60) + ":" + (sec % 60 < 10 ? "0" : "") + (sec % 60);
    }

    // The countdown is posted again every second; asking the system for the channel each time was
    // a binder call per tick. Once it is known to exist (the app never deletes it), it is not asked.
    private static volatile boolean countdownChannelReady = false;

    private static void ensureCountdownChannel(Context ctx, NotificationManager nm) {
        if (Build.VERSION.SDK_INT < 26 || countdownChannelReady) return;
        if (nm.getNotificationChannel(COUNTDOWN_CHANNEL_ID) != null) { countdownChannelReady = true; return; }
        NotificationChannel channel = new NotificationChannel(
                COUNTDOWN_CHANNEL_ID,
                ctx.getString(R.string.rest_countdown_channel_name),
                NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(ctx.getString(R.string.rest_channel_desc));
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setSound(null, null);
        channel.enableVibration(false);
        nm.createNotificationChannel(channel);
        countdownChannelReady = true;
    }

    /**
     * The end tone with the app on screen. The page's Web Audio cannot turn other apps down, so
     * over music it was lost (Discord: "the bell doesn't ring while I have music on"); played
     * here it ducks the music like the screen-off alarm does. Off the main thread: playClip
     * waits until the clip has been heard.
     */
    static void playNow(Context ctx, String tone) {
        new Thread(() -> playSound(ctx, tone), "opengym-tone").start();
    }

    private static void playSound(Context ctx, String tone) {
        // A sound of the user's own (RestTone.renderUser), or the chime when its file is gone.
        short[] own = RestTone.userHash(tone) != null ? RestTone.renderUser(ctx.getFilesDir(), tone) : null;
        playClip(ctx, own != null ? own : RestTone.render(tone));
    }

    /**
     * The sound an alarm asks for: its "tone" (#306), or for an alarm armed by the app before it,
     * still pending across the update, its "classic" switch.
     */
    private static String toneOf(Intent intent) {
        String tone = intent.getStringExtra("tone");
        if (tone != null) return tone;
        return intent.getBooleanExtra("classic", false) ? "classic" : "chime";
    }

    /**
     * Plays a whole clip and returns once it has been heard. Over music the clip asks for a
     * short duck, as a navigation prompt does: the music app turns itself down for the tone
     * and back up after it. A web page cannot do that, which is half of why the chime got lost
     * under music (Discord: "Rest Timer Sound Notification too Quiet").
     *
     * The track used to be let go a fixed 60 ms after the clip's length. With the screen off the
     * output wakes from standby and runs through a low-power buffer first, and Bluetooth adds its
     * own delay, so the last, longest note was cut off or the whole tone never reached the
     * speaker. Now the track is held until the mixer has taken every sample (the clip ends in
     * RestTone.TAIL_SEC of silence for what sits behind the mixer), with a cap.
     */
    private static void playClip(Context ctx, short[] samples) {
        AudioTrack track = null;
        AudioManager am = null;
        Object focus = null;
        try {
            int bytes = samples.length * 2;
            int min = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (min > bytes) {
                short[] padded = new short[(min / 2) + 1];
                System.arraycopy(samples, 0, padded, 0, samples.length);
                samples = padded;
                bytes = samples.length * 2;
            }
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            track = buildTrack(attrs, bytes, AudioTrack.MODE_STATIC);
            // A static track holds the whole clip, the surest way to have it all heard. Some audio
            // stacks refuse one (the Android emulator does, and so do some phones in some output
            // modes) and the tone was then silently skipped: stream the same clip instead.
            boolean streaming = false;
            if (track.getState() != AudioTrack.STATE_INITIALIZED) {
                Log.w("openGym", "rest tone: static track refused, streaming it");
                track.release();
                track = buildTrack(attrs, Math.max(min * 2, 8192), AudioTrack.MODE_STREAM);
                streaming = true;
            }
            // Each way out says why in logcat: a rest tone that never plays is otherwise silent twice.
            if (track.getState() != AudioTrack.STATE_INITIALIZED) { Log.w("openGym", "rest tone: track not initialized"); return; }
            int frames = samples.length;
            if (!streaming) {
                frames = track.write(samples, 0, samples.length);
                if (frames <= 0) { Log.w("openGym", "rest tone: write returned " + frames); return; }
            }
            track.setVolume(1f);
            am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            focus = duck(am, attrs);
            stopCurrent();
            current = track;
            track.play();
            // A streaming track is fed after play(); write() blocks until the mixer has room.
            if (streaming) {
                int written = track.write(samples, 0, samples.length);
                if (written <= 0) { Log.w("openGym", "rest tone: stream write returned " + written); return; }
            }
            long clipMs = frames * 1000L / RATE;
            long deadline = System.currentTimeMillis() + clipMs + 3000;
            while (System.currentTimeMillis() < deadline
                    && track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING
                    && track.getPlaybackHeadPosition() < frames) {
                Thread.sleep(25);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            Log.w("openGym", "rest tone failed", e);   // the notification still posted
        }
        finally {
            if (track != null) {
                try { track.stop(); } catch (Exception ignored) { /* */ }
                try { track.release(); } catch (Exception ignored) { /* */ }
                if (current == track) current = null;
            }
            unduck(am, focus);
        }
    }

    private static AudioTrack buildTrack(AudioAttributes attrs, int bytes, int mode) {
        return new AudioTrack.Builder()
                .setAudioAttributes(attrs)
                .setAudioFormat(new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build())
                .setBufferSizeInBytes(bytes)
                .setTransferMode(mode)
                .build();
    }

    /** Asks other apps to turn down for the tone. Returns what unduck needs, or null. */
    @SuppressWarnings("deprecation")
    static Object duck(AudioManager am, AudioAttributes attrs) {
        if (am == null) return null;
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                AudioFocusRequest req = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(attrs)
                        .setOnAudioFocusChangeListener(change -> { /* a tone this short just plays on */ })
                        .build();
                // Refused (a call): nothing to give back, and the sound still plays over the top.
                return am.requestAudioFocus(req) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED ? req : null;
            }
            AudioManager.OnAudioFocusChangeListener listener = change -> { /* */ };
            int got = am.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            return got == AudioManager.AUDIOFOCUS_REQUEST_GRANTED ? listener : null;
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    static void unduck(AudioManager am, Object focus) {
        if (am == null || focus == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 26 && focus instanceof AudioFocusRequest) am.abandonAudioFocusRequest((AudioFocusRequest) focus);
            else if (focus instanceof AudioManager.OnAudioFocusChangeListener) am.abandonAudioFocus((AudioManager.OnAudioFocusChangeListener) focus);
        } catch (Exception ignored) { /* the duck ends with the process anyway */ }
    }

    static final class LockedLine {
        final String text;
        final String lang;
        final float rate;
        final float pitch;
        final String voice;
        final String fallback;
        final String clip;

        LockedLine(String text, String lang, float rate, float pitch, String voice, String fallback, String clip) {
            this.text = text;
            this.lang = lang;
            this.rate = rate;
            this.pitch = pitch;
            this.voice = voice;
            this.fallback = fallback;
            this.clip = clip;
        }
    }

    /** Validates and normalises optional screen-off rest-over line JSON; empty string when invalid. */
    static String sanitizeLockedLine(String rawJson) {
        LockedLine parsed = parseLockedLine(rawJson);
        if (parsed == null) return "";
        try {
            JSONObject o = new JSONObject();
            if (!parsed.text.isEmpty()) o.put("text", parsed.text);
            if (!parsed.lang.isEmpty()) o.put("lang", parsed.lang);
            o.put("rate", parsed.rate);
            o.put("pitch", parsed.pitch);
            if (!parsed.voice.isEmpty()) o.put("voice", parsed.voice);
            if (!parsed.fallback.isEmpty()) o.put("fallback", parsed.fallback);
            if (parsed.clip != null) o.put("clip", parsed.clip);
            return o.toString();
        } catch (Exception e) {
            return "";
        }
    }

    static LockedLine parseLockedLine(String rawJson) {
        if (rawJson == null || rawJson.trim().isEmpty()) return null;
        try {
            JSONObject o = new JSONObject(rawJson);
            String rawText = o.optString("text", "").trim();
            if (rawText.length() > 500) rawText = rawText.substring(0, 500);
            String rawClip = o.optString("clip", "").trim();
            String validClip = RestTone.userHash("u:" + rawClip);
            if (rawText.isEmpty() && validClip == null) return null;

            double rVal = o.optDouble("rate", 1.0);
            float rate = Double.isFinite(rVal) ? (float) Math.max(0.5, Math.min(2.0, rVal)) : 1.0f;
            double pVal = o.optDouble("pitch", 1.0);
            float pitch = Double.isFinite(pVal) ? (float) Math.max(0.5, Math.min(2.0, pVal)) : 1.0f;

            String lang = o.optString("lang", "").trim();
            if (lang.length() > 32) lang = lang.substring(0, 32);
            String voice = o.optString("voice", "").trim();
            if (voice.length() > 120) voice = voice.substring(0, 120);
            String fallback = o.optString("fallback", "").trim();
            if (fallback.length() > 120) fallback = fallback.substring(0, 120);

            return new LockedLine(rawText, lang, rate, pitch, voice, fallback, validClip);
        } catch (Exception e) {
            return null;
        }
    }

    private static void playLockedLine(Context ctx, String lineJson, boolean afterTone) {
        LockedLine parsed = parseLockedLine(lineJson);
        if (parsed == null) return;
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null && am.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) return;
            if (afterTone) Thread.sleep(180L);

            if (parsed.clip != null) {
                short[] own = RestTone.renderUser(ctx.getFilesDir(), "u:" + parsed.clip);
                if (own != null && own.length > 0) {
                    playClip(ctx, own);
                    return;
                }
            }
            if (parsed.text.isEmpty()) return;

            if (parsed.voice.startsWith("natural:") && NaturalVoiceSpeech.isSupported()) {
                String raw = parsed.voice.substring("natural:".length());
                if (NaturalVoiceSpeech.speakBlocking(ctx, parsed.text, raw, parsed.rate, 3500L)) {
                    return;
                }
            }
            String sysVoice = parsed.voice.startsWith("natural:") ? parsed.fallback : parsed.voice;
            if (SpeechCue.speak(ctx, parsed.text, parsed.lang, parsed.rate, parsed.pitch, sysVoice, true)) {
                long cap = System.currentTimeMillis() + Math.min(7000L, CueLines.capMs(parsed.text, parsed.rate) + 500L);
                while (System.currentTimeMillis() < cap && SpeechCue.isBusy()) {
                    Thread.sleep(40L);
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            Log.w("openGym", "locked rest line failed", e);
        }
    }

    private static synchronized void stopCurrent() {
        if (current == null) return;
        try { current.pause(); } catch (Exception ignored) { /* */ }
        try { current.release(); } catch (Exception ignored) { /* */ }
        current = null;
    }
}
