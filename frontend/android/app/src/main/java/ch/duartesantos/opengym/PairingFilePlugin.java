package ch.duartesantos.opengym;

import android.content.Context;
import android.system.ErrnoException;
import android.system.Os;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** Publishes complete pairing and recovery records in the app's private files. */
@CapacitorPlugin(name = "PairingFile")
public class PairingFilePlugin extends Plugin {
    private static final String PAIRING_FILE = "opengym-remote.json";
    private static final String DELETION_JOURNAL = "opengym-remote-deleted.json";
    private static final String STASH_FILE = "opengym-stash.json";
    private static final Object WRITE_LOCK = new Object();
    private static final String CERTIFICATE_REVOCATION = "certificateRevocationPending";
    private static final String REVOCATION_ID = "certificateRevocationId";
    private static final RevocationRetirements REVOCATION_WRITER =
            new RevocationRetirements(Executors.newSingleThreadExecutor());

    static boolean isCurrent(Context context, JSONObject auth) {
        if (auth == null) return false;
        try {
            JSONObject remote = new JSONObject(read(context.getFileStreamPath(PAIRING_FILE)));
            JSONObject headers = auth.optJSONObject("headers");
            if (!"remote".equals(remote.optString("mode")) || !ClientCertificateState.pairingMatches(
                    remote.optString("base"), remote.optString("pairingId"), remote.optString("token"),
                    auth.optString("server"), auth.optString("pairingId"), headers == null ? "" : headers.optString("Authorization"))) {
                return false;
            }
            File journal = context.getFileStreamPath(DELETION_JOURNAL);
            if (!journal.exists()) return true;
            String saved = read(journal);
            if ("false".equals(saved)) return true;
            String id = remote.optString("pairingId");
            if ("true".equals(saved)) return !id.isEmpty();
            JSONObject marker = new JSONObject(saved);
            return !ClientCertificateState.deletionMatches(id, remote.getString("base"), remote.getJSONObject("user").getString("id"),
                    marker.optString("pairingId"), marker.getString("server"), marker.getString("uid"));
        } catch (Exception unreadable) { return false; }
    }

    static boolean runIfCurrent(Context context, JSONObject auth, Runnable run) {
        // Publishing a pairing and applying the final reminder changes are exclusive.
        synchronized (WRITE_LOCK) {
            if (!isCurrent(context, auth)) return false;
            run.run();
            return true;
        }
    }

    private static String read(File file) throws IOException {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            return reader.readLine();
        }
    }

    @PluginMethod
    public void replace(PluginCall call) {
        replaceFile(call, Boolean.TRUE.equals(call.getBoolean("deletionJournal")) ? DELETION_JOURNAL : PAIRING_FILE);
    }

    @PluginMethod
    public void replaceStash(PluginCall call) {
        replaceFile(call, STASH_FILE);
    }

    @PluginMethod
    public void replaceWatchDeletionCutoff(PluginCall call) {
        replaceFile(call, "watch-deletion-cutoff.json");
    }

    @PluginMethod
    public void retireCertificateRevocation(PluginCall call) {
        String id = call.getString("revocationId", "");
        Context context = getContext().getApplicationContext();
        REVOCATION_WRITER.submit(() -> {
            File temporary = null;
            try {
                File destination = context.getFileStreamPath(PAIRING_FILE);
                String before = read(destination);
                String after = retiredPairingRecord(before, id);
                if (after != null) {
                    File directory = context.getNoBackupFilesDir();
                    if (directory == null) throw new IOException("Private storage unavailable");
                    temporary = File.createTempFile("opengym-revocation-", ".next", directory);
                    // Staging is optional cleanup and must not hold up pairing writes.
                    stage(temporary, after);
                    publishIfUnchanged(temporary, destination, before);
                }
                call.resolve();
            } catch (Exception unavailable) {
                call.reject("Could not save file");
            } finally {
                if (temporary != null) temporary.delete();
            }
        }, call::resolve);
    }

    static final class RevocationRetirements {
        private final Executor writer;
        private Ticket latest;
        private boolean running;

        private record Ticket(Runnable retire, Runnable superseded) {}

        RevocationRetirements(Executor writer) {
            this.writer = writer;
        }

        void submit(Runnable retire, Runnable superseded) {
            Ticket replaced;
            boolean start;
            synchronized (this) {
                replaced = latest;
                latest = new Ticket(retire, superseded);
                start = !running;
                running = true;
            }
            if (start) writer.execute(this::drain);
            if (replaced != null) replaced.superseded().run();
        }

        private void drain() {
            while (true) {
                Ticket ticket;
                synchronized (this) {
                    ticket = latest;
                    if (ticket == null) {
                        running = false;
                        return;
                    }
                    latest = null;
                }
                // A new disconnect can finish while this one stages. Keep the latest request
                // queued, with each publication still guarded by the exact record on disk.
                ticket.retire().run();
            }
        }
    }

    static String retiredPairingRecord(String data, String id) throws JSONException {
        if (data == null) return null;
        JSONObject record = new JSONObject(data);
        if (!"local".equals(record.optString("mode")) || !record.optBoolean(CERTIFICATE_REVOCATION) ||
                !id.equals(record.optString(REVOCATION_ID))) return null;
        record.remove(CERTIFICATE_REVOCATION);
        record.remove(REVOCATION_ID);
        return record.toString();
    }

    static void publishIfUnchanged(File temporary, File destination, String before)
            throws IOException, ErrnoException {
        synchronized (WRITE_LOCK) {
            if (before.equals(read(destination))) Os.rename(temporary.getPath(), destination.getPath());
        }
    }

    private static void stage(File temporary, String data) throws IOException {
        try (FileOutputStream stream = new FileOutputStream(temporary)) {
            stream.write(data.getBytes(StandardCharsets.UTF_8));
            stream.getFD().sync();
        }
    }

    private void replaceFile(PluginCall call, String filename) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("Missing file contents");
            return;
        }
        // Pairing credentials and staging files must stay out of backups even if the app stops before the rename.
        File stagingDirectory = getContext().getNoBackupFilesDir();
        if (stagingDirectory == null) {
            call.reject("Could not save file");
            return;
        }
        File temporary = new File(stagingDirectory, filename + ".next");
        File destination = getContext().getFileStreamPath(filename);
        synchronized (WRITE_LOCK) {
            try {
                stage(temporary, data);
                // Both paths are internal to this app. Unlike Filesystem.rename(), the
                // platform rename replaces the destination in one operation.
                Os.rename(temporary.getPath(), destination.getPath());
            } catch (IOException | ErrnoException e) {
                temporary.delete();
                call.reject("Could not save file");
                return;
            }
        }
        call.resolve();
    }
}
