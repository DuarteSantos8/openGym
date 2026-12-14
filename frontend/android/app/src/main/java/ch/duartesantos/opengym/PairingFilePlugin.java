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

/** Replaces the Android pairing atomically with respect to background certificate use. */
@CapacitorPlugin(name = "PairingFile")
public class PairingFilePlugin extends Plugin {
    private static final String PAIRING_FILE = "opengym-remote.json";
    private static final Object WRITE_LOCK = new Object();
    private static final String CERTIFICATE_REVOCATION = "certificateRevocationPending";
    private static final String REVOCATION_ID = "certificateRevocationId";
    private static final Executor REVOCATION_WRITER = Executors.newSingleThreadExecutor();

    static boolean isCurrent(Context context, JSONObject auth) {
        if (auth == null) return false;
        try {
            JSONObject remote = new JSONObject(read(context.getFileStreamPath(PAIRING_FILE)));
            JSONObject headers = auth.optJSONObject("headers");
            return "remote".equals(remote.optString("mode")) && ClientCertificateState.pairingMatches(
                    remote.optString("base"), remote.optString("pairingId"), remote.optString("token"),
                    auth.optString("server"), auth.optString("pairingId"), headers == null ? "" : headers.optString("Authorization"));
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
    public void retireCertificateRevocation(PluginCall call) {
        String id = call.getString("revocationId", "");
        Context context = getContext().getApplicationContext();
        REVOCATION_WRITER.execute(() -> {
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
        });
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

    @PluginMethod
    public void replace(PluginCall call) {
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
        File temporary = new File(stagingDirectory, PAIRING_FILE + ".next");
        File destination = getContext().getFileStreamPath(PAIRING_FILE);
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
