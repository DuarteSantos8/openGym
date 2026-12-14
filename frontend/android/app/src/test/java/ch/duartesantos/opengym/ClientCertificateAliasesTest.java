package ch.duartesantos.opengym;

import static ch.duartesantos.opengym.ClientCertificateAliases.Result.CANCELLED;
import static ch.duartesantos.opengym.ClientCertificateAliases.Result.SAVED;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;

public class ClientCertificateAliasesTest {
    private static final String PAIRED = "gym.example:443";
    private static final String DRAFT = "gym.example:8443";

    @Test
    public void failedReplacementStaysUnpublishedAndCannotLeakIntoAnUnrelatedWrite() {
        Map<String, String> disk = new HashMap<>(Map.of(PAIRED, "phone-a"));
        Map<String, String> memory = new HashMap<>(disk);
        AtomicBoolean writable = new AtomicBoolean(false);
        ClientCertificateAliases aliases = new ClientCertificateAliases(disk, (next, beginPublication) -> {
            memory.clear();
            memory.putAll(next);
            if (!writable.get() || !beginPublication.getAsBoolean()) return false;
            disk.clear();
            disk.putAll(next);
            return true;
        });

        assertFalse(aliases.update(next -> next.put(PAIRED, "phone-b")));
        assertEquals("phone-b", memory.get(PAIRED));
        assertEquals("phone-a", aliases.snapshot().get(PAIRED));

        writable.set(true);
        assertTrue(aliases.update(next -> next.put(DRAFT, "phone-c")));
        assertEquals(Map.of(PAIRED, "phone-a", DRAFT, "phone-c"), disk);
        assertTrue(aliases.update(next -> next.put(PAIRED, "phone-b")));
        assertEquals("phone-b", aliases.snapshot().get(PAIRED));
    }

    @Test
    public void failedClearKeepsTheOldSelectionAndCanBeRetried() {
        Map<String, String> disk = new HashMap<>(Map.of(PAIRED, "phone-a", DRAFT, "phone-b"));
        AtomicBoolean writable = new AtomicBoolean(false);
        ClientCertificateAliases aliases = new ClientCertificateAliases(disk, (next, beginPublication) -> {
            if (!writable.get() || !beginPublication.getAsBoolean()) return false;
            disk.clear();
            disk.putAll(next);
            return true;
        });

        assertFalse(aliases.update(next -> next.remove(PAIRED)));
        assertEquals("phone-a", aliases.snapshot().get(PAIRED));
        writable.set(true);
        assertTrue(aliases.update(next -> next.remove(PAIRED)));
        assertEquals(Map.of(DRAFT, "phone-b"), aliases.snapshot());
        assertEquals(aliases.snapshot(), disk);
    }

    @Test
    public void forgetMustClearDiskEvenWhenTheInitialReadReturnedNoAliases() {
        Map<String, String> disk = new HashMap<>(Map.of(PAIRED, "phone-a"));
        AtomicBoolean writable = new AtomicBoolean(false);
        ClientCertificateAliases aliases = new ClientCertificateAliases(Map.of(), (next, beginPublication) -> {
            if (!writable.get() || !beginPublication.getAsBoolean()) return false;
            disk.clear();
            disk.putAll(next);
            return true;
        });

        assertEquals(ClientCertificateAliases.Result.FAILED, aliases.update(Map::clear, aliases.replaceMaintenance(true, false)));
        assertEquals("phone-a", disk.get(PAIRED));
        writable.set(true);
        assertEquals(SAVED, aliases.update(Map::clear, aliases.replaceMaintenance(true, false)));
        assertTrue(disk.isEmpty());
    }

    @Test
    public void newAuthorizationCancelsAnOptionalPruneEvenAfterItStartsStaging() {
        Map<String, String> original = Map.of(PAIRED, "phone-a", DRAFT, "phone-b");
        AtomicReference<Map<String, String>> disk = new AtomicReference<>(original);
        AtomicReference<ClientCertificateAliases> settings = new AtomicReference<>();
        ClientCertificateAliases aliases = new ClientCertificateAliases(original, (next, beginPublication) -> {
            settings.get().replaceMaintenance(false, false);
            if (!beginPublication.getAsBoolean()) return false;
            disk.set(Map.copyOf(next));
            return true;
        });
        settings.set(aliases);

        ClientCertificateAliases.Publication prune = aliases.replaceMaintenance(false, true);
        assertEquals(CANCELLED, aliases.update(next -> next.remove(DRAFT), prune));
        assertEquals(original, aliases.snapshot());
        assertEquals(original, disk.get());
    }

    @Test
    public void aDeferredForgetCannotDeleteAReplacementPairingsAlias() {
        Map<String, String> original = Map.of(PAIRED, "phone-a");
        AtomicReference<Map<String, String>> disk = new AtomicReference<>(original);
        ClientCertificateAliases aliases = new ClientCertificateAliases(original, (next, beginPublication) -> {
            if (!beginPublication.getAsBoolean()) return false;
            disk.set(Map.copyOf(next));
            return true;
        });

        ClientCertificateAliases.Publication lateForget = aliases.replaceMaintenance(true, false);
        ClientCertificateAliases.Publication retry = aliases.replaceMaintenance(true, false);
        aliases.cancelPrune();
        assertEquals(SAVED, aliases.update(Map::clear, retry));
        aliases.replaceMaintenance(false, false);
        assertTrue(aliases.update(next -> next.put(DRAFT, "phone-b")));

        assertEquals(CANCELLED, aliases.update(Map::clear, lateForget));
        assertEquals(Map.of(DRAFT, "phone-b"), disk.get());
    }

    @Test
    public void activityClosedDuringTheWriteKeepsTheConfirmedAlias() throws Exception {
        closeActivityDuringWrite(false);
    }

    @Test
    public void activityClosedAfterPublicationBeginsDoesNotReportCancellation() throws Exception {
        closeActivityDuringWrite(true);
    }

    private void closeActivityDuringWrite(boolean publishing) throws Exception {
        ClientCertificateState<Void> activity = new ClientCertificateState<>();
        ClientCertificateState.Server server = ClientCertificateState.Server.from("https://gym.example");
        ClientCertificateState.Selection selection = new ClientCertificateState.Selection("replace", server);
        activity.selection = selection;
        AtomicReference<Map<String, String>> disk = new AtomicReference<>(Map.of(PAIRED, "phone-a"));
        CountDownLatch writing = new CountDownLatch(1);
        CountDownLatch resume = new CountDownLatch(1);
        ClientCertificateAliases aliases = new ClientCertificateAliases(disk.get(), (next, beginPublication) -> {
            if (publishing && !beginPublication.getAsBoolean()) throw new AssertionError("Could not begin publication");
            writing.countDown();
            try {
                if (!resume.await(5, TimeUnit.SECONDS)) throw new AssertionError("Write never resumed");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new AssertionError(interrupted);
            }
            if (!publishing && !beginPublication.getAsBoolean()) return false;
            disk.set(Map.copyOf(next));
            return true;
        });
        FutureTask<ClientCertificateAliases.Result> saving = new FutureTask<>(
                () -> aliases.update(next -> next.put(PAIRED, "phone-b"), selection.publication));
        new Thread(saving).start();
        try {
            assertTrue(writing.await(5, TimeUnit.SECONDS));
            activity.reset(null);
        } finally {
            resume.countDown();
        }
        assertEquals(publishing ? SAVED : CANCELLED, saving.get(5, TimeUnit.SECONDS));
        assertEquals(Map.of(PAIRED, publishing ? "phone-b" : "phone-a"), disk.get());
        assertEquals(disk.get(), aliases.snapshot());
    }
}
