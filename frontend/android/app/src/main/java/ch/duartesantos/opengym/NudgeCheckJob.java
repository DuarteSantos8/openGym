package ch.duartesantos.opengym;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The background check itself (NudgeCheck): asks GET /api/nudge-check about each day whose
 * notifications fire within the next twelve hours and takes back what a workout or a day note on
 * another device made pointless. Offline, an error, an answer it cannot read: nothing changes.
 * Then it asks for the next run.
 */
public class NudgeCheckJob extends JobService {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Thread worker;

    @Override
    public boolean onStartJob(JobParameters params) {
        final Context ctx = getApplicationContext();
        worker = new Thread(() -> {
            boolean unreadable;
            try { unreadable = check(ctx); } catch (Exception ignored) { unreadable = false; }
            boolean retry = unreadable;
            Thread completed = Thread.currentThread();
            ui.post(() -> {
                if (worker != completed) return;
                worker = null;
                jobFinished(params, retry);
            });
        }, "nudge-check");
        worker.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        Thread t = worker;
        worker = null;
        if (t != null) t.interrupt();
        // Let JobScheduler retry with the latest saved config. Explicit cancellation ignores this result.
        return true;
    }

    private static boolean check(Context ctx) {
        NudgeCheck.StoredPlan stored = NudgeCheck.load(ctx);
        JSONObject config = stored.read();
        // JobScheduler backs off and reloads an unreadable plan. A cleared plan has no work.
        if (config == null) return stored.exists();
        if (!PairingFilePlugin.isCurrent(ctx, config)) return false;
        String server = config.optString("server", "");
        JSONObject headers = config.optJSONObject("headers");
        long now = System.currentTimeMillis();
        Set<String> settled = new HashSet<>();
        List<Integer> cancelled = new ArrayList<>();
        if (!server.isEmpty()) {
            for (JSONObject entry : NudgeCheck.upcoming(config, now)) {
                if (entry.optLong("at") - now > 12 * 3_600_000L) break;
                if (NudgeCheck.checkedInWindow(entry)) continue;
                String date = entry.optString("date", "");
                if (!PairingFilePlugin.isCurrent(ctx, config)) return false;
                JSONObject answer = ask(ctx, server, date, headers, config);
                if (Thread.currentThread().isInterrupted()) return false;
                cancelled.addAll(NudgeCheck.idsToCancel(entry, answer));
                if (answer != null && Boolean.TRUE.equals(answer.opt("done"))) settled.add(date);
                else NudgeCheck.recordCheck(entry, answer != null, System.currentTimeMillis());
            }
        }
        // A day settled is not checked again; the rest is asked about again closer to its time.
        JSONArray left = new JSONArray();
        for (JSONObject e : NudgeCheck.upcoming(config, System.currentTimeMillis())) {
            if (!settled.contains(e.optString("date", ""))) left.put(e);
        }
        if (!Thread.currentThread().isInterrupted()) NudgeCheck.finish(ctx, stored, config, left, cancelled);
        return false;
    }

    /** The server's answer, or null for anything that is not a 200 with JSON. */
    private static JSONObject ask(Context context, String server, String date, JSONObject headers, JSONObject config) {
        HttpURLConnection c = null;
        try {
            URL url = new URL(server + "/api/nudge-check?date=" + URLEncoder.encode(date, "UTF-8"));
            c = ClientCertificateConnection.open(context, config, url);
            c.setConnectTimeout(15_000);
            c.setReadTimeout(15_000);
            if (headers != null) {
                for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                    String k = it.next();
                    c.setRequestProperty(k, headers.optString(k));
                }
            }
            if (!PairingFilePlugin.isCurrent(context, config) || c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[1024];
                for (int n; (n = in.read(buf)) > 0 && out.size() < 4096; ) out.write(buf, 0, n);
                return new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
