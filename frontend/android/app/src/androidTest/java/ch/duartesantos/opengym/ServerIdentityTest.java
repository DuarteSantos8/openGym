package ch.duartesantos.opengym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.UserHandle;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ServerIdentityTest {
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    @Rule public TemporaryFolder storage = new TemporaryFolder(app.getCacheDir());
    private final Context isolated = new ContextWrapper(app) {
        @Override public File getNoBackupFilesDir() { return storage.getRoot(); }
    };

    @Test public void stagedUploadCannotUseAReselectedAlias() throws Exception {
        URL url = new URL("https://gym.test");
        ServerIdentity.bind(isolated, url, "phone");
        String revision = ServerIdentity.revision(url);
        ServerIdentity.bind(isolated, url, "phone");
        assertThrows(CancellationException.class, () -> ServerIdentity.open(isolated, url, true, revision));
    }

    @Test public void recoversTheLastSelectionAfterAnInterruptedWrite() throws Exception {
        URL url = new URL("https://gym.example.com/api/health");
        ServerIdentity.bind(isolated, url, "phone");
        // Android 7–10 move the old file aside before starting the replacement.
        File selected = new File(storage.getRoot(), "client-certificates.json");
        assertTrue(selected.renameTo(new File(selected + ".bak")));
        assertEquals("phone", ServerIdentity.alias(isolated, new URL("https://GYM.example.com:443")));
        assertNull(ServerIdentity.alias(isolated, new URL("https://gym.example.com:8443")));
        ServerIdentity.bind(isolated, url, "replacement");
        assertEquals("replacement", ServerIdentity.alias(isolated, url));
        ServerIdentity.bind(isolated, url, null);
        assertNull(ServerIdentity.alias(isolated, url));
    }

    @Test public void latePickerResultsCannotRestoreAClearedOrReplacedBinding() throws Exception {
        URL server = new URL("https://gym.example.com");
        URL draft = new URL("https://gym.example.com:8443");
        ServerIdentity.bind(isolated, server, "phone");
        Object pending = ServerIdentity.beginSelection(server);
        Object other = ServerIdentity.beginSelection(draft);
        ServerIdentity.bind(isolated, server, null);
        assertThrows(CancellationException.class, () -> ServerIdentity.bind(isolated, server, "late", pending));
        assertNull(ServerIdentity.alias(isolated, server));
        ServerIdentity.bind(isolated, draft, "draft", other);
        Object stale = ServerIdentity.beginSelection(draft);
        ServerIdentity.bind(isolated, draft, "new");
        assertThrows(CancellationException.class, () -> ServerIdentity.bind(isolated, draft, "old", stale));
        assertEquals("new", ServerIdentity.alias(isolated, draft));
    }

    @Test public void unavailableStorageDoesNotAuthorizeAnOrdinaryBackgroundRequest() throws Exception {
        Context locked = new ContextWrapper(app) {
            @Override public File getNoBackupFilesDir() { return null; }
        };
        URL url = new URL("https://gym.example.com/api/nudge-check");
        assertThrows(IOException.class, () -> ServerIdentity.open(locked, url, false));
    }

    private Context stalledKeyChain(CountDownLatch binding) {
        return new ContextWrapper(isolated) {
            @Override public Context getApplicationContext() { return this; }
            @Override public boolean bindServiceAsUser(Intent intent, ServiceConnection connection, int flags, UserHandle user) {
                binding.countDown();
                return true; // The service accepts the binding but never connects.
            }
        };
    }

    @Test(timeout = 17_000)
    @SdkSuppress(minSdkVersion = 30) // bindServiceAsUser is public from API 30.
    public void aStalledKeyChainCannotHoldTheReminderJobOrRemoveItsSelection() throws Exception {
        Context stalled = stalledKeyChain(new CountDownLatch(1));
        URL url = new URL("https://gym.example.com/api/nudge-check");
        ServerIdentity.bind(stalled, url, "phone");
        assertThrows(TimeoutException.class, () -> ServerIdentity.open(stalled, url, false));
        assertEquals("phone", ServerIdentity.alias(stalled, url));
    }

    @Test @SdkSuppress(minSdkVersion = 30)
    public void clearingDuringKeyLookupStopsTheReminderBeforeTheKeyTimeout() throws Exception {
        CountDownLatch binding = new CountDownLatch(1);
        Context stalled = stalledKeyChain(binding);
        URL url = new URL("https://gym.example.com/api/nudge-check");
        ServerIdentity.bind(stalled, url, "phone");
        CompletableFuture<Exception> result = CompletableFuture.supplyAsync(() -> {
            try {
                ServerIdentity.open(stalled, url, false).disconnect();
                return null;
            } catch (Exception e) { return e; }
        });
        assertTrue(binding.await(3, TimeUnit.SECONDS));
        ServerIdentity.bind(stalled, url, null);
        assertTrue(result.get(2, TimeUnit.SECONDS) instanceof CancellationException);
        assertNull(ServerIdentity.alias(stalled, url));
    }

    @Test @SdkSuppress(minSdkVersion = 30)
    public void cancellingDuringKeyLookupSettlesTheBridgeCallBeforeTheKeyTimeout() throws Exception {
        CountDownLatch binding = new CountDownLatch(1);
        Context stalled = stalledKeyChain(binding);
        ClientCertificatePlugin plugin = new ClientCertificatePlugin() {
            @Override public Context getContext() { return stalled; }
        };
        URL url = new URL("https://gym.example.com/api/pair/redeem");
        ServerIdentity.bind(stalled, url, "phone");
        JSObject request = new JSObject();
        request.put("id", "pair");
        request.put("url", url.toString());
        request.put("revision", ServerIdentity.revision(url));
        CompletableFuture<String> result = new CompletableFuture<>();
        try {
            plugin.request(new PluginCall(null, "ClientCertificate", "1", "request", request) {
                @Override public void reject(String message, String code) { result.complete(code); }
                @Override public void resolve(JSObject data) { result.complete("unexpected response"); }
            });
            assertTrue(binding.await(3, TimeUnit.SECONDS));
            plugin.cancel(new PluginCall(null, "ClientCertificate", "2", "cancel", request) {
                @Override public void resolve() {}
            });
            assertEquals("cancelled", result.get(2, TimeUnit.SECONDS));
        } finally {
            plugin.handleOnDestroy();
        }
    }
}
