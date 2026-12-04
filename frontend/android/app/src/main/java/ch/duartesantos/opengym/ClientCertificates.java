package ch.duartesantos.opengym;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.security.KeyChain;
import android.security.KeyChainException;
import android.webkit.ClientCertRequest;
import android.webkit.WebView;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.security.PrivateKey;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import static ch.duartesantos.opengym.ClientCertificateState.PAIRED_SERVER;
import static ch.duartesantos.opengym.ClientCertificateState.Filters;
import static ch.duartesantos.opengym.ClientCertificateState.Selection;
import static ch.duartesantos.opengym.ClientCertificateState.Server;

/** Everything except KeyChain reads runs on the Activity's UI thread. */
final class ClientCertificates {
    private static final String PREFS = "opengym_client_certificate";
    private static final long REQUEST_MS = 18_000;
    private static final long PICKER_MS = 120_000;
    private static final long PROBE_LEASE_MS = 10_000;

    private final MainActivity activity;
    private final Context context;
    private final SharedPreferences preferences;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ClientCertificateState<ClientCertRequest> state = new ClientCertificateState<>();
    private Runnable abortPicker;
    private int clearing;
    private boolean cacheUsed;
    private boolean destroyed;

    ClientCertificates(MainActivity activity) {
        this.activity = activity;
        context = activity.getApplicationContext();
        preferences = preferences(context);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String alias(SharedPreferences preferences, Server server) {
        return ClientCertificateState.aliasFor(preferences.getAll(), server);
    }

    static String savedAlias(Context context, Server server) {
        return alias(preferences(context), server);
    }

    static String pairedAlias(Context context, Server server) {
        return ClientCertificateState.pairedAliasFor(preferences(context).getAll(), server);
    }

    private void save(Server server, String alias) {
        preferences.edit().putString(server.identity(), alias).apply();
    }

    JSObject status(String url) {
        Server server = Server.from(url);
        JSObject result = new JSObject();
        result.put("configured", alias(preferences, server) != null);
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
        boolean restored = Boolean.TRUE.equals(call.getBoolean("restored"));
        Map<String, ?> saved = preferences.getAll();
        String keep = forget ? null : ClientCertificateState.aliasFor(saved, next);
        int aliasCount = saved.size() - (saved.containsKey(PAIRED_SERVER) ? 1 : 0);
        boolean remove = (forget || prune) && aliasCount > (keep == null ? 0 : 1);
        boolean resetCache = (changed && cacheUsed) || remove;
        List<ClientCertRequest> pending = state.reset(next, pairing);
        ignore(pending);
        cancelPicker();
        // Draft probes can change WebView authorization temporarily. Background jobs must use
        // the committed pairing, which changes only after success, restoration, or disconnect.
        if (forget || prune || restored) {
            SharedPreferences.Editor edit = preferences.edit();
            if (remove) {
                edit.clear();
                if (keep != null) edit.putString(next.identity(), keep);
            }
            if (forget || next == null) edit.remove(PAIRED_SERVER);
            else edit.putString(PAIRED_SERVER, next.identity());
            edit.apply();
        }
        if (resetCache) flush(() -> call.resolve(status(url)));
        else call.resolve(status(url));
    }

    void beginSelection(PluginCall call) {
        Selection selection = begin(call);
        if (selection == null) return;
        Runnable ready = () -> {
            if (state.selection != selection) { call.reject("Selection interrupted", "cancelled"); return; }
            selection.probing = true;
            call.resolve();
        };
        ui.postDelayed(() -> {
            if (state.selection == selection && selection.probing) discardSelection(selection, () -> {});
        }, PROBE_LEASE_MS);
        // Clearing WebView's global TLS cache could retire a different pairing's connections.
        // A draft probes alongside that pairing and can fall back if its own handshake is cached.
        if (state.server == null || state.allows(selection.server)) {
            // An outstanding KeyChain read must not repopulate the cache with the old choice.
            ignore(state.takePending());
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
        if (!unfiltered && filters == null) {
            state.selection = null;
            if (automatic) { call.resolve(status(url)); return; }
            boolean reached = Boolean.TRUE.equals(call.getBoolean("reached"));
            call.reject("No client certificate requirements received", reached ? "no-challenge" : "probe-failed");
            return;
        }
        String saved = automatic ? alias(preferences, selection.server) : null;
        if (saved != null) {
            load(saved, credential -> {
                if (state.selection != selection) { endSelection(selection, call, "cancelled"); return; }
                if (accepts(filters, credential)) {
                    state.selection = null;
                    call.resolve(status(url));
                } else pickSelection(selection, filters, call);
            }, () -> endSelection(selection, call, "unavailable"));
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
                state.selection = null;
                save(selection.server, selected);
                if (state.server == null || state.allows(selection.server)) {
                    ignore(state.reset(state.server, state.pairing));
                    flush(() -> call.resolve(status(url)));
                } else call.resolve(status(url));
            }, () -> endSelection(selection, call, "cancelled"));
        }, () -> endSelection(selection, call, "unavailable"));
    }

    private void endSelection(Selection selection, PluginCall call, String code) {
        discardSelection(selection, () -> call.reject("Certificate selection did not complete", code));
    }

    private void discardSelection(Selection selection, Runnable done) {
        if (state.discardSelection(selection)) {
            // A probe that rejected the saved alias may have opened a connection without it.
            // Retire that connection when the picker leaves the paired server's alias unchanged.
            ignore(state.takePending());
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
        if (state.selection != null && state.selection.server.equals(server)) cancelSelection(state.selection.id);
        if (alias(preferences, server) == null) { call.resolve(status(url)); return; }
        ignore(state.reset(state.server, false));
        cancelPicker();
        preferences.edit().remove(server.identity()).apply();
        flush(() -> call.resolve(status(url)));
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
        ui.postDelayed(() -> finish(batch, null, "unavailable"), REQUEST_MS);
        String saved = alias(preferences, endpoint);
        if (saved == null) finish(batch, null, "unavailable");
        else {
            read(saved, credential -> {
                if (state.pending != batch) return;
                if (accepts(filtersFrom(request), credential)) finish(batch, credential, null);
                else finish(batch, null, "unavailable");
            });
        }
    }

    private void finish(List<ClientCertRequest> batch, Credential credential, String problem) {
        if (state.pending != batch) return;
        state.takePending();
        state.problem = problem;
        for (ClientCertRequest request : batch) {
            if (accepts(filtersFrom(request), credential)) {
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
            return;
        }
        ui.postDelayed(() -> { if (abortPicker == interrupted) cancelPicker(); }, PICKER_MS);
    }

    // Keep an explicit selection cancellable during the worker read as well as during the picker.
    private void load(String alias, Consumer<Credential> result, Runnable interrupted) {
        abortPicker = interrupted;
        ui.postDelayed(() -> { if (abortPicker == interrupted) cancelPicker(); }, REQUEST_MS);
        read(alias, credential -> {
            if (abortPicker != interrupted) return;
            abortPicker = null;
            result.accept(credential);
        });
    }

    private void read(String alias, Consumer<Credential> result) {
        worker.execute(() -> {
            Credential credential = null;
            try {
                credential = readKeyChain(context, alias);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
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
        cacheUsed = false;
        clearing++;
        // Chromium also invalidates cached TLS sessions and retires matching pooled connections.
        // Await the callback before telling the page to retry.
        WebView.clearClientCertPreferences(() -> {
            clearing--;
            done.run();
        });
    }

    private void cancelPicker() {
        Runnable cancel = abortPicker;
        abortPicker = null;
        if (cancel != null) cancel.run();
    }

    private static void ignore(List<ClientCertRequest> requests) {
        for (ClientCertRequest request : requests) request.ignore();
    }

    void destroy() {
        destroyed = true;
        ignore(state.reset(null, false));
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
