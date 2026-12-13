package ch.duartesantos.opengym;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.security.KeyChain;
import android.security.KeyChainException;
import android.system.ErrnoException;
import android.system.Os;
import android.webkit.ClientCertRequest;
import android.webkit.WebView;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.PrivateKey;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;
import static ch.duartesantos.opengym.ClientCertificateAliases.Publication;
import static ch.duartesantos.opengym.ClientCertificateAliases.Result;
import static ch.duartesantos.opengym.ClientCertificateState.Filters;
import static ch.duartesantos.opengym.ClientCertificateState.Selection;
import static ch.duartesantos.opengym.ClientCertificateState.Server;

/** Activity state runs on the UI thread, with KeyChain reads and alias writes off-thread. */
final class ClientCertificates {
    private static final String ALIAS_FILE = "opengym-client-certificate.json";
    private static final Executor ALIAS_WRITES = Executors.newSingleThreadExecutor();
    private static ClientCertificateAliases savedAliases;
    private static final long REQUEST_MS = 18_000;
    // The automatic flow can spend five seconds each on WebView and certificate-free health.
    private static final long PROBE_LEASE_MS = 15_000;

    private final MainActivity activity;
    private final Context context;
    private final ClientCertificateAliases aliases;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, new LinkedBlockingQueue<>());
    private final ClientCertificateState<ClientCertRequest> state = new ClientCertificateState<>();
    private Runnable abortPicker;
    private Future<?> pickerRead;
    private Future<?> handshakeRead;
    private Publication maintenance;
    private long authorization;
    private int clearing;
    private boolean cacheUsed;
    private boolean destroyed;

    ClientCertificates(MainActivity activity) {
        this.activity = activity;
        context = activity.getApplicationContext();
        aliases = aliases(context);
    }

    private static synchronized ClientCertificateAliases aliases(Context context) {
        if (savedAliases == null) {
            File directory = context.getNoBackupFilesDir();
            File file = directory == null ? null : new File(directory, ALIAS_FILE);
            savedAliases = new ClientCertificateAliases(readAliases(file),
                    (snapshot, beginPublication) -> saveAliases(file, snapshot, beginPublication));
        }
        return savedAliases;
    }

    private static Map<String, ?> readAliases(File file) {
        if (file == null || !file.exists()) return Collections.emptyMap();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String json = reader.readLine();
            if (json == null) return Collections.emptyMap();
            JSONObject stored = new JSONObject(json);
            Map<String, String> aliases = new HashMap<>();
            stored.keys().forEachRemaining(key -> {
                if (stored.opt(key) instanceof String text) aliases.put(key, text);
            });
            return aliases;
        } catch (IOException | JSONException unreadable) {
            return Collections.emptyMap();
        }
    }

    private static boolean saveAliases(File file, Map<String, String> snapshot, BooleanSupplier beginPublication) {
        if (file == null) return false;
        File temporary = new File(file.getParentFile(), ALIAS_FILE + ".next");
        try {
            try (FileOutputStream stream = new FileOutputStream(temporary)) {
                stream.write(new JSONObject(snapshot).toString().getBytes(StandardCharsets.UTF_8));
                stream.getFD().sync();
            }
            // Until this point even a process death leaves the previous alias authoritative.
            if (!beginPublication.getAsBoolean()) return false;
            Os.rename(temporary.getPath(), file.getPath());
            return true;
        } catch (IOException | ErrnoException unavailable) {
            return false;
        } finally {
            temporary.delete();
        }
    }

    private String alias(Server server) {
        return ClientCertificateState.aliasFor(aliases.snapshot(), server);
    }

    static String savedAlias(Context context, Server server) {
        return ClientCertificateState.aliasFor(aliases(context).snapshot(), server);
    }

    private void updateAliases(Consumer<Map<String, String>> edit, Publication publication, Consumer<Result> done) {
        ALIAS_WRITES.execute(() -> {
            Result saved = aliases.update(edit, publication);
            ui.post(() -> done.accept(saved));
        });
    }

    JSObject status(String url) {
        Server server = Server.from(url);
        JSObject result = new JSObject();
        result.put("configured", alias(server) != null);
        result.put("authorized", !destroyed && state.allows(server));
        if (state.allows(server)) {
            result.put("challenged", state.challenged);
            result.put("pairing", state.pairing);
            result.put("problem", state.problem);
        }
        return result;
    }

    void activate(PluginCall call) {
        String url = call.getString("server", "");
        Server next = Server.from(url);
        if (destroyed) { call.reject("Activity closed", "cancelled"); return; }
        boolean pairing = next != null && Boolean.TRUE.equals(call.getBoolean("pairing"));
        boolean changed = next == null ? state.server != null : !state.allows(next);
        boolean forget = Boolean.TRUE.equals(call.getBoolean("forget"));
        boolean prune = Boolean.TRUE.equals(call.getBoolean("prune"));
        Publication publication = aliases.replaceMaintenance(forget, prune);
        maintenance = publication;
        boolean resetCache = forget || clearing > 0 || (changed && cacheUsed);
        long activation = ++authorization;
        clearing = 0;
        retirePending(state.reset(next, pairing));
        cancelPicker();
        Runnable activated = () -> {
            if (destroyed || activation != authorization) {
                call.reject("Authorization changed", "cancelled");
                return;
            }
            if (forget) {
                updateAliases(Map::clear, publication, result -> {
                    if (result == Result.SAVED && !destroyed && activation == authorization) call.resolve(status(url));
                    else if (result == Result.FAILED) call.reject("Could not save client certificate settings", "save-failed");
                    else call.reject("Authorization changed", "cancelled");
                });
            } else {
                // Authorization is already exact-origin. Removing unused aliases is optional
                // and must not hold up an adopted pairing or commit over a newer selection.
                if (publication != null && !publication.cancelled()) {
                    ALIAS_WRITES.execute(() -> aliases.update(values -> {
                        String retained = ClientCertificateState.aliasFor(values, next);
                        values.clear();
                        if (retained != null) values.put(next.identity(), retained);
                    }, publication));
                }
                call.resolve(status(url));
            }
        };
        // Retire WebView's live decision even when the alias file cannot be updated. The
        // disconnect marker can be cleared only after the flush and the checked write.
        if (resetCache) flush(activated);
        else activated.run();
    }

    void beginSelection(PluginCall call) {
        Selection selection = begin(call);
        if (selection == null) return;
        Runnable ready = () -> {
            if (state.selection != selection) { call.reject("Selection interrupted", "cancelled"); return; }
            selection.probing = true;
            ui.postDelayed(() -> {
                if (state.selection == selection && selection.probing) discardSelection(selection, () -> {});
            }, PROBE_LEASE_MS);
            call.resolve();
        };
        // Clearing WebView's global TLS cache could retire a different pairing's connections.
        // A draft probes alongside that pairing and can fall back if its own handshake is cached.
        if (state.server == null || state.allows(selection.server)) {
            // An outstanding KeyChain read must not repopulate the cache with the old choice.
            retirePending(state.takePending());
            flush(ready);
        } else ready.run();
    }

    private Selection begin(PluginCall call) {
        Server server = Server.from(call.getString("server"));
        String id = call.getString("id");
        if (destroyed) { call.reject("Activity closed", "cancelled"); return null; }
        if (server == null || id == null) { call.reject("HTTPS server required", "https-required"); return null; }
        if (state.selection != null || abortPicker != null) {
            call.reject("Selection in progress", "unavailable");
            return null;
        }
        aliases.cancelPrune();
        Selection selection = new Selection(id, server);
        state.selection = selection;
        return selection;
    }

    void select(PluginCall call) {
        String url = call.getString("server");
        boolean unfiltered = Boolean.TRUE.equals(call.getBoolean("unfiltered"));
        boolean automatic = Boolean.TRUE.equals(call.getBoolean("automatic"));
        Selection selection = unfiltered ? begin(call) : state.selection;
        if (unfiltered && selection == null) return;
        if (selection == null || !selection.matches(call.getString("id"), Server.from(url))
                || (!unfiltered && !selection.probing)) {
            call.reject("Selection interrupted", "cancelled");
            return;
        }
        Filters filters = selection.finishProbe();
        if (automatic && filters == null) {
            state.selection = null;
            call.resolve(status(url));
            return;
        }
        if (!unfiltered && filters == null) {
            state.selection = null;
            boolean reached = Boolean.TRUE.equals(call.getBoolean("reached"));
            call.reject("No client certificate requirements received", reached ? "no-challenge" : "probe-failed");
            return;
        }
        String saved = automatic ? alias(selection.server) : null;
        // Health can be public even when redemption requires a certificate. Only the user's
        // explicit choice allows a certificate-free attempt after a TLS challenge.
        if (automatic && saved == null && Boolean.TRUE.equals(call.getBoolean("healthy"))) {
            if (Boolean.TRUE.equals(call.getBoolean("allowWithoutCertificate"))) {
                state.selection = null;
                call.resolve(status(url));
            } else endSelection(selection, call, "certificate-choice");
            return;
        }
        // A picker commits the alias immediately. A failed re-pair must not attach a
        // different credential to the current account before redemption confirms it.
        if (automatic && saved == null && Boolean.TRUE.equals(call.getBoolean("preserveSelection"))) {
            endSelection(selection, call, "certificate-select");
            return;
        }
        if (saved != null) {
            load(saved, credential -> {
                if (state.selection != selection) { endSelection(selection, call, "cancelled"); return; }
                if (accepts(filters, credential)) {
                    Runnable selected = () -> {
                        if (state.selection != selection) { endSelection(selection, call, "cancelled"); return; }
                        state.selection = null;
                        call.resolve(status(url));
                    };
                    if (state.allows(selection.server)) {
                        // The handshake read may have failed even though this retry succeeded.
                        // Redemption must start on a fresh connection after that probe.
                        retirePending(state.takePending());
                        flush(selected);
                    } else selected.run();
                } else endSelection(selection, call, "certificate-change");
            }, code -> endSelection(selection, call, code));
        } else pickSelection(selection, filters, call);
    }

    private void pickSelection(Selection selection, Filters filters, PluginCall call) {
        String url = call.getString("server");
        pick(selection.server, filters, selected -> {
            if (state.selection != selection) {
                endSelection(selection, call, "cancelled");
                return;
            }
            if (selected == null) {
                // KeyChain also returns null when no installed credential matches the filters.
                endSelection(selection, call, filters == null ? "cancelled" : "no-selection");
                return;
            }
            load(selected, credential -> {
                if (state.selection != selection) { endSelection(selection, call, "cancelled"); return; }
                if (!accepts(filters, credential)) {
                    endSelection(selection, call, "unavailable");
                    return;
                }
                updateAliases(values -> values.put(selection.server.identity(), selected), selection.publication,
                        result -> finishSelectionWrite(selection, call, url, result));
            }, code -> endSelection(selection, call, code));
        }, () -> endSelection(selection, call, "unavailable"));
    }

    private void finishSelectionWrite(Selection selection, PluginCall call, String url, Result result) {
        if (result != Result.SAVED) {
            endSelection(selection, call, result == Result.CANCELLED ? "cancelled" : "save-failed");
            return;
        }
        boolean blockChallenges = state.selection == selection && (state.server == null || state.allows(selection.server));
        if (blockChallenges) {
            retirePending(state.takePending());
            state.challenged = false;
            state.problem = null;
        }
        // A committed selection still flushes the app-wide TLS cache if the Activity closes.
        // A draft's flush must let the live pairing answer new challenges.
        flush(blockChallenges, () -> {
            if (state.selection == selection) state.selection = null;
            call.resolve(status(url));
        });
    }

    private void endSelection(Selection selection, PluginCall call, String code) {
        discardSelection(selection, () -> call.reject("Certificate selection did not complete", code));
    }

    private void discardSelection(Selection selection, Runnable done) {
        if (state.discardSelection(selection)) {
            // A probe that rejected the saved alias may have opened a connection without it.
            // Retire that connection when the picker leaves the paired server's alias unchanged.
            retirePending(state.takePending());
            flush(done);
        } else done.run();
    }

    void cancelSelection(String id) {
        Selection selection = state.selection;
        if (selection == null || !selection.id.equals(id)) return;
        cancelPicker();
        discardSelection(selection, () -> {});
    }

    void clear(PluginCall call) {
        String url = call.getString("server");
        Server server = Server.from(url);
        if (destroyed) { call.reject("Activity closed", "cancelled"); return; }
        if (server == null) { call.resolve(status(url)); return; }
        aliases.cancelPrune();
        long activation = authorization;
        if (state.selection != null && state.selection.server.equals(server)) cancelSelection(state.selection.id);
        // The retiring selection may already have claimed publication on the writer.
        updateAliases(values -> values.remove(server.identity()), new Publication(), result -> {
            boolean persisted = result == Result.SAVED;
            if (destroyed) {
                Runnable closed = () -> call.reject("Activity closed", "cancelled");
                // A replacement Activity can have cached the old alias while the clear was saving.
                if (persisted) flush(closed);
                else closed.run();
                return;
            }
            if (!persisted) { call.reject("Could not clear the client certificate selection", "save-failed"); return; }
            List<ClientCertRequest> retired = activation == authorization ? state.clear(server) : null;
            if (retired != null) {
                retirePending(retired);
                cancelPicker();
            }
            flush(retired != null, () -> call.resolve(status(url)));
        });
    }

    void request(ClientCertRequest request) {
        Server endpoint = Server.endpoint(request.getHost(), request.getPort());
        // ignore() avoids WebView's Java decision cache, but Chromium's network stack can
        // reuse that unauthenticated TLS connection. Discovery before pairing can reach here.
        if (!destroyed) cacheUsed = true;
        if (!destroyed && clearing == 0 && state.selection != null) {
            state.selection.capture(endpoint, () -> filtersFrom(request));
        }
        // The probe can observe a draft's live filters. Only the normal authorization below
        // can supply a credential, including when a paired server is probed during a sync.
        if (destroyed || clearing > 0 || !state.allows(endpoint)) {
            request.ignore();
            return;
        }
        state.challenged = true;
        List<ClientCertRequest> batch = state.pending;
        batch.add(request);
        if (batch.size() != 1) return;
        ui.postDelayed(() -> finish(batch, null), REQUEST_MS);
        String saved = alias(endpoint);
        if (saved == null) finish(batch, null);
        else handshakeRead = read(saved, credential -> {
            if (state.pending != batch) return;
            handshakeRead = null;
            // A clear in the previous Activity may have finished during this read.
            finish(batch, saved.equals(alias(endpoint)) ? credential : null);
        });
    }

    private void finish(List<ClientCertRequest> batch, Credential credential) {
        if (state.pending != batch) return;
        state.takePending();
        cancelRead(handshakeRead);
        handshakeRead = null;
        state.problem = "unavailable";
        for (ClientCertRequest request : batch) {
            // Challenges at the same endpoint can ask for different credentials.
            if (accepts(filtersFrom(request), credential)) {
                state.problem = null;
                // A paired read can finish after a draft's global cache flush started.
                cacheUsed = true;
                request.proceed(credential.key(), credential.chain());
            } else {
                // cancel() is cached by WebView. A refusal here must allow a deliberate retry.
                request.ignore();
            }
        }
    }

    private void pick(Server server, Filters constraints, Consumer<String> result, Runnable unavailable) {
        if (destroyed || abortPicker != null || !activity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
            unavailable.run();
            return;
        }
        Runnable interrupted = () -> result.accept(null);
        abortPicker = interrupted;
        // The system owns this dialog. Wait for its result or explicit cancellation.
        try {
            KeyChain.choosePrivateKeyAlias(activity, chosen -> ui.post(() -> {
                if (abortPicker != interrupted) return;
                abortPicker = null;
                result.accept(chosen);
            }), constraints == null ? null : constraints.keyTypes(), constraints == null ? null : constraints.issuers(),
                    Uri.parse("https://" + server.identity()), null);
        } catch (RuntimeException e) {
            abortPicker = null;
            unavailable.run();
        }
    }

    // Keep an explicit selection cancellable during the worker read as well as during the picker.
    private void load(String alias, Consumer<Credential> result, Consumer<String> failed) {
        Runnable interrupted = () -> failed.accept("cancelled");
        abortPicker = interrupted;
        ui.postDelayed(() -> {
            if (abortPicker != interrupted) return;
            stopPickerWork();
            failed.accept("unavailable");
        }, REQUEST_MS);
        pickerRead = read(alias, credential -> {
            if (abortPicker != interrupted) return;
            abortPicker = null;
            pickerRead = null;
            result.accept(credential);
        });
    }

    private Future<?> read(String alias, Consumer<Credential> result) {
        return worker.submit(() -> {
            Credential credential = null;
            try {
                credential = readKeyChain(context, alias);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            } catch (Exception e) {
                // Removed, expired, or inaccessible. No key or certificate details leave native code.
                credential = null;
            }
            Credential answer = credential;
            ui.post(() -> result.accept(answer));
        });
    }

    static Credential readKeyChain(Context context, String alias)
            throws KeyChainException, InterruptedException, CertificateException {
        try {
            PrivateKey key = KeyChain.getPrivateKey(context, alias);
            X509Certificate[] chain = KeyChain.getCertificateChain(context, alias);
            if (key == null || chain == null || chain.length == 0) return null;
            for (X509Certificate cert : chain) cert.checkValidity();
            return new Credential(key, chain);
        } catch (AssertionError unavailable) {
            // Android can report KeyChain service binding failures as AssertionError.
            return null;
        }
    }

    private void flush(Runnable done) {
        flush(true, done);
    }

    private void flush(boolean blockChallenges, Runnable done) {
        cacheUsed = false;
        long activation = authorization;
        if (blockChallenges) clearing++;
        // Chromium also invalidates cached TLS sessions and retires matching pooled connections.
        // Await the callback before telling the page to retry.
        WebView.clearClientCertPreferences(() -> {
            if (blockChallenges && activation == authorization) clearing--;
            done.run();
        });
    }

    private void cancelPicker() {
        Runnable cancel = abortPicker;
        stopPickerWork();
        if (cancel != null) cancel.run();
    }

    private void stopPickerWork() {
        abortPicker = null;
        cancelRead(pickerRead);
        pickerRead = null;
    }

    private void cancelRead(Future<?> read) {
        if (read == null) return;
        read.cancel(true);
        worker.purge();
    }

    private void retirePending(List<ClientCertRequest> requests) {
        cancelRead(handshakeRead);
        handshakeRead = null;
        for (ClientCertRequest request : requests) request.ignore();
    }

    void destroy() {
        destroyed = true;
        if (maintenance != null) maintenance.cancel();
        retirePending(state.reset(null, false));
        cancelPicker();
        worker.shutdownNow();
        if (cacheUsed) flush(() -> {});
    }

    record Credential(PrivateKey key, X509Certificate[] chain) {}

    private static Filters filtersFrom(ClientCertRequest request) {
        return new Filters(request.getKeyTypes(), request.getPrincipals());
    }

    private static boolean accepts(Filters filters, Credential credential) {
        return credential != null && (filters == null || filters.accepts(credential.key().getAlgorithm(), credential.chain()));
    }
}
