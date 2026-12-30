package ch.duartesantos.opengym;

import android.app.Activity;
import android.security.KeyChain;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateExpiredException;
import java.security.cert.X509Certificate;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.SSLException;

@CapacitorPlugin(name = "ClientCertificate")
public class ClientCertificatePlugin extends Plugin {
    private static final int LIMIT = 200 * 1024 * 1024; // media-refs.js MAX_SIZE
    private final ExecutorService io = Executors.newFixedThreadPool(4);
    private final Map<String, Transfer> transfers = new ConcurrentHashMap<>();

    private final class Transfer {
        final TransferBody body = new TransferBody(getContext().getCacheDir());
        private final TransferProgress progress = new TransferProgress();
        volatile HttpURLConnection connection;
        volatile boolean cancelled;
        private Thread opening;

        HttpURLConnection open(URL url, String revision) throws Exception {
            synchronized (this) {
                if (cancelled) throw new InterruptedException();
                opening = Thread.currentThread();
            }
            try {
                connection = ServerIdentity.open(getContext(), url, true, revision);
                return connection;
            } finally {
                // Never interrupt the pool thread after it has moved to another request.
                synchronized (this) { opening = null; }
            }
        }

        void cancel() {
            synchronized (this) {
                cancelled = true;
                // KeyChain lookup happens before there is a connection to disconnect.
                if (opening != null) opening.interrupt();
            }
            try { body.close(); } catch (IOException ignored) { /* already cancelled */ }
            HttpURLConnection current = connection;
            if (current != null) ServerIdentity.close(current);
        }

        void report(String id, int bytes, boolean finished) {
            if (!progress.due(bytes, finished, System.nanoTime())) return;
            JSObject event = new JSObject();
            event.put("id", id);
            event.put("bytes", bytes);
            notifyListeners("transfer", event);
        }

        void reply(PluginCall call, JSObject result) throws IOException {
            byte[] chunk = body.take();
            result.put("body", chunk == null ? "" : Base64.encodeToString(chunk, Base64.NO_WRAP));
            result.put("more", body.size() > 0);
            call.resolve(result);
        }
    }

    @Override protected void handleOnDestroy() {
        transfers.values().forEach(Transfer::cancel);
        io.shutdownNow();
    }

    @PluginMethod public void install(PluginCall call) {
        try {
            startActivityForResult(call, KeyChain.createInstallIntent(), "installed");
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("Installer unavailable", "unavailable");
        }
    }

    @ActivityCallback private void installed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) call.resolve();
        else call.reject("Cancelled", "cancelled");
    }

    @PluginMethod public void probe(PluginCall call) {
        io.execute(() -> {
            try {
                URL url = new URL(call.getString("server"));
                JSObject result = new JSObject();
                result.put("requested", ServerIdentity.alias(getContext(), url) == null && CertificateProbe.inspect(url).requested);
                call.resolve(result);
            } catch (Exception e) { fail(call, e); }
        });
    }

    @PluginMethod public void select(PluginCall call) {
        URL url;
        Object picker;
        try {
            url = new URL(call.getString("server"));
            picker = ServerIdentity.beginSelection(url);
        } catch (Exception e) { fail(call, e); return; }
        io.execute(() -> {
            try {
                CertificateProbe hints = CertificateProbe.inspect(url);
                getActivity().runOnUiThread(() -> choose(call, url, picker, hints));
            } catch (Exception e) { fail(call, e); }
        });
    }

    private void choose(PluginCall call, URL url, Object picker, CertificateProbe hints) {
        if (io.isShutdown() || !ServerIdentity.choosing(picker)) {
            call.reject("Cancelled", "cancelled");
            return;
        }
        try {
            KeyChain.choosePrivateKeyAlias(getActivity(), alias -> {
                if (alias == null) { call.reject("Cancelled", "cancelled"); return; }
                io.execute(() -> {
                    try {
                        ServerIdentity.load(getContext(), alias).chain[0].checkValidity();
                        try { ServerIdentity.bind(getContext(), url, alias, picker); }
                        catch (CancellationException e) { call.reject("Cancelled", "cancelled"); return; }
                        catch (IOException e) { call.reject("Could not save", "save"); return; }
                        call.resolve();
                    } catch (Exception | AssertionError e) { fail(call, e); }
                });
            }, hints.keyTypes, hints.issuers, url.getHost(), url.getPort() < 0 ? 443 : url.getPort(), null);
        } catch (Exception e) { fail(call, e); }
    }

    @PluginMethod public void clear(PluginCall call) {
        try {
            ServerIdentity.bind(getContext(), new URL(call.getString("server")), null);
            call.resolve();
        } catch (Exception e) { call.reject("Could not save", "save"); }
    }

    @PluginMethod public void status(PluginCall call) {
        try {
            JSObject result = new JSObject();
            URL url = new URL(call.getString("server"));
            synchronized (ServerIdentity.class) {
                result.put("configured", ServerIdentity.alias(getContext(), url) != null);
                result.put("revision", ServerIdentity.revision(url));
            }
            call.resolve(result);
        } catch (Exception e) { fail(call, e); }
    }

    @PluginMethod public void details(PluginCall call) {
        io.execute(() -> {
            try {
                String alias = ServerIdentity.alias(getContext(), new URL(call.getString("server")));
                X509Certificate leaf = ServerIdentity.load(getContext(), alias).chain[0];
                JSObject info = new JSObject();
                info.put("subject", leaf.getSubjectX500Principal().getName());
                info.put("issuer", leaf.getIssuerX500Principal().getName());
                info.put("expires", leaf.getNotAfter().getTime());
                call.resolve(info);
            } catch (Exception | AssertionError e) { fail(call, e); }
        });
    }

    private static void fail(PluginCall call, Throwable error) {
        String code = "unavailable";
        if (error instanceof CertificateExpiredException) code = "expired";
        else if (error instanceof SSLException) code = ServerIdentity.tlsError((SSLException) error);
        else if (error instanceof IOException) code = "network";
        call.reject("Client certificate request failed", code);
    }

    @PluginMethod public void append(PluginCall call) {
        Transfer t = transfers.computeIfAbsent(call.getString("id"), id -> new Transfer());
        byte[] part = Base64.decode(call.getString("data"), Base64.DEFAULT);
        if (t.body.size() + part.length > LIMIT) { call.reject("Upload", "too-large"); return; }
        try {
            t.body.add(part);
            call.resolve();
        } catch (IOException e) { call.reject("Upload", "save"); }
    }

    @PluginMethod public void read(PluginCall call) {
        Transfer t = transfers.get(call.getString("id"));
        if (t == null || t.body.size() == 0) { call.reject("Cancelled", "cancelled"); return; }
        try { t.reply(call, new JSObject()); }
        catch (IOException e) { call.reject("Download", "save"); }
    }

    @PluginMethod public void cancel(PluginCall call) {
        Transfer t = transfers.remove(call.getString("id"));
        if (t != null) t.cancel();
        call.resolve();
    }

    @PluginMethod public void request(PluginCall call) {
        String id = call.getString("id");
        Transfer t = transfers.computeIfAbsent(id, ignored -> new Transfer());
        io.execute(() -> {
            try {
                HttpURLConnection c = t.open(new URL(call.getString("url")), call.getString("revision", ""));
                if (t.cancelled) { call.reject("Cancelled", "cancelled"); return; }
                c.setUseCaches(false);
                c.setConnectTimeout(20000);
                c.setReadTimeout(60000);
                c.setRequestMethod(call.getString("method", "GET"));
                JSObject headers = call.getObject("headers", new JSObject());
                for (Iterator<String> it = headers.keys(); it.hasNext();) {
                    String name = it.next();
                    c.setRequestProperty(name, headers.getString(name));
                }
                String text = call.getString("body");
                String binary = call.getString("binary");
                if (binary != null) t.body.add(Base64.decode(binary, Base64.DEFAULT));
                else if (text != null) t.body.add(text.getBytes(StandardCharsets.UTF_8));
                int length = t.body.size();
                boolean upload = length > 0;
                if (upload) {
                    c.setDoOutput(true);
                    c.setFixedLengthStreamingMode(length);
                    int sent = 0;
                    try (OutputStream out = c.getOutputStream()) {
                        byte[] part;
                        while ((part = t.body.take()) != null) {
                            for (int i = 0; i < part.length; i += 65536) {
                                int count = Math.min(65536, part.length - i);
                                out.write(part, i, count);
                                sent += count;
                                t.report(id, sent, sent == length);
                            }
                        }
                    }
                }
                int status = c.getResponseCode();
                JSObject result = new JSObject();
                result.put("status", status);
                JSObject received = new JSObject();
                for (String name : c.getHeaderFields().keySet()) if (name != null) received.put(name, c.getHeaderField(name));
                result.put("headers", received);
                int max = Math.min(LIMIT, call.getInt("max", LIMIT));
                if (c.getContentLengthLong() > max) { call.reject("Download", "too-large"); return; }
                try (InputStream input = status >= 400 ? c.getErrorStream() : c.getInputStream()) {
                    int count = 0;
                    while (input != null && count != -1) {
                        int size = t.body.size();
                        byte[] block = new byte[Math.min(size == 0 ? 65536 : TransferBody.CHUNK, max - size + 1)];
                        int used = 0;
                        while (used < block.length && (count = input.read(block, used, block.length - used)) != -1) {
                            used += count;
                            if (size + used > max) { call.reject("Download", "too-large"); return; }
                            if (!upload) t.report(id, size + used, false);
                        }
                        if (used > 0) t.body.add(used == block.length ? block : java.util.Arrays.copyOf(block, used));
                    }
                }
                if (!upload) t.report(id, t.body.size(), true);
                t.reply(call, result);
            } catch (Exception | AssertionError e) {
                if (t.cancelled) call.reject("Cancelled", "cancelled");
                else fail(call, e);
            } finally { if (t.connection != null) ServerIdentity.close(t.connection); }
        });
    }
}
