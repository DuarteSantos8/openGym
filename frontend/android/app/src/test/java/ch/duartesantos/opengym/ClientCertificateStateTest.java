package ch.duartesantos.opengym;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.security.Principal;
import java.security.cert.X509Certificate;
import javax.security.auth.x500.X500Principal;
import org.junit.Test;
import static ch.duartesantos.opengym.ClientCertificateState.Filters;
import static ch.duartesantos.opengym.ClientCertificateState.Selection;
import static ch.duartesantos.opengym.ClientCertificateState.Server;
import static org.junit.Assert.*;

public class ClientCertificateStateTest {
    private final Server gym = Server.from("https://gym.example.com");
    private final Server alternate = Server.from("https://gym.example.com:8443");

    @Test
    public void normalizesHttpsEndpointAndRequiresAnExactMatch() {
        assertEquals(gym, Server.from("HTTPS://GYM.EXAMPLE.COM:443/gym"));
        assertEquals(gym, Server.endpoint("Gym.Example.Com", 443));
        assertEquals(Server.from("https://[::1]:443/gym"), Server.endpoint("::1", 443));
        assertNotEquals(gym, alternate);
        assertNotEquals(gym, Server.from("https://gym.example.com.evil.example"));
        assertNotEquals(gym, Server.from("https://sub.gym.example.com"));
        assertNull(Server.from("http://gym.example.com:443"));
        assertNull(Server.from("https://gym.example.com:0"));
        assertNull(Server.from("https://gym.example.com:65536"));
        assertNull(Server.from("https://gym.example.com@evil.example"));
        assertNull(Server.from("https://*.example.com"));
        assertEquals(Server.endpoint("my_gym.example", 443), Server.from("https://MY_GYM.example/path"));
        assertEquals(Server.endpoint("my_gym.example", 8443), Server.from("https://my_gym.example:8443/path"));
        assertNull(Server.from("https://my_gym.example@another_host.example"));
        assertNull(Server.from("https://my_gym.example:65536"));
    }

    @Test
    public void looksUpPersistedAliasesOnlyForTheirOwnEndpoint() {
        Map<String, String> saved = new HashMap<>();
        saved.put(gym.identity(), "installed");
        saved.put(alternate.identity(), "different-port");
        assertEquals("installed", ClientCertificateState.aliasFor(saved, Server.from("https://GYM.EXAMPLE.COM:443")));
        assertEquals("different-port", ClientCertificateState.aliasFor(saved, alternate));
        assertNull(ClientCertificateState.aliasFor(saved, Server.from("https://other.example.com")));
        saved.put(gym.identity(), "replacement");
        assertEquals("replacement", ClientCertificateState.aliasFor(saved, gym));
        saved.remove(gym.identity());
        assertNull(ClientCertificateState.aliasFor(saved, gym));
        saved.put(gym.identity(), " ");
        assertNull(ClientCertificateState.aliasFor(saved, gym));
    }

    @Test
    public void backgroundChecksMatchTheExactCommittedPairingEvenOnTheSameEndpoint() {
        String base = "https://gym.example.com/workouts";
        assertTrue(ClientCertificateState.pairingMatches(base, "new", "renewed-token", base, "new", "Bearer old-token"));
        assertFalse(ClientCertificateState.pairingMatches(base, "new", "token", base, "old", "Bearer token"));
        assertFalse(ClientCertificateState.pairingMatches(base, "new", "token", "https://gym.example.com", "new", "Bearer token"));
        assertFalse(ClientCertificateState.pairingMatches(base, "new", "token", base, "", "Bearer token"));
        assertTrue(ClientCertificateState.pairingMatches(base, "", "legacy-token", base, "", "Bearer legacy-token"));
        assertFalse(ClientCertificateState.pairingMatches(base, "", "legacy-token", base, "", "Bearer previous-token"));
    }

    @Test
    public void deletedPairingJournalDoesNotBlockALaterPairingToTheSameAccount() {
        String base = "https://gym.example.com";
        assertTrue(ClientCertificateState.deletionMatches("old", base, "user", "old", base, "user"));
        assertFalse(ClientCertificateState.deletionMatches("new", base, "user", "old", base, "user"));
        assertFalse(ClientCertificateState.deletionMatches("", base, "user", "", base, "other"));
    }

    @Test
    public void coalescesPendingRequestsWithoutEndingPairing() {
        ClientCertificateState<String> state = new ClientCertificateState<>();
        assertFalse(state.allows(gym));
        state.reset(gym, true);
        assertTrue(state.allows(gym));
        assertFalse(state.allows(alternate));
        assertTrue(state.pairing);
        List<String> batch = state.pending;
        batch.add("first");
        state.pending.add("second");
        assertEquals(List.of("first", "second"), state.takePending());
        assertNotSame(batch, state.pending);
        assertTrue(state.pending.isEmpty());
        assertTrue(state.pairing);
        state.reset(gym, false);
        assertFalse(state.pairing);
    }

    @Test
    public void clearingDraftLeavesActiveBatchAndSelectionInPlace() {
        ClientCertificateState<String> state = new ClientCertificateState<>();
        state.reset(gym, true);
        List<String> batch = state.pending;
        batch.add("waiting-for-keychain");
        Selection selection = new Selection("1", gym);
        state.selection = selection;

        assertNull(state.clear(alternate));
        assertSame(batch, state.pending);
        assertSame(selection, state.selection);
        assertTrue(state.pairing);

        assertSame(batch, state.clear(gym));
        assertNull(state.selection);
        assertFalse(state.pairing);
    }

    @Test
    public void switchingAndDisconnectingInvalidateAsyncBatchesEvenWhenSwitchingBack() {
        ClientCertificateState<String> state = new ClientCertificateState<>();
        state.reset(gym, true);
        List<String> stale = state.pending;
        stale.add("waiting-for-keychain");
        assertSame(stale, state.reset(alternate, false));
        assertFalse(state.allows(gym));
        assertTrue(state.allows(alternate));
        state.reset(gym, false);
        assertNotSame(stale, state.pending);
        assertTrue(state.reset(null, false).isEmpty());
        assertFalse(state.allows(gym));
        assertFalse(state.allows(alternate));
        assertFalse(state.pairing);
    }

    @Test
    public void capturesOnlyTheFirstLiveChallengeForThisExactEndpoint() {
        Selection selection = new Selection("1", gym);
        selection.capture(gym, () -> { throw new AssertionError("cache invalidation is still pending"); });
        selection.probing = true;
        selection.capture(alternate, () -> { throw new AssertionError("different port"); });
        selection.capture(Server.from("https://other.example.com"), () -> { throw new AssertionError("different host"); });
        Principal issuer = new X500Principal("CN=Current CA");
        selection.capture(gym, () -> new Filters(new String[]{"EC"}, new Principal[]{issuer}));
        selection.capture(gym, () -> { throw new AssertionError("coalesced challenge"); });
        Filters result = selection.finishProbe();
        assertArrayEquals(new String[]{"EC"}, result.keyTypes());
        assertArrayEquals(new Principal[]{issuer}, result.issuers());
        selection.capture(gym, () -> { throw new AssertionError("picker already opened"); });
    }

    @Test
    public void replacementUsesNewIssuersAndEmptyIssuerListKeepsKeyTypeFilter() {
        Selection old = new Selection("1", gym);
        old.probing = true;
        old.capture(gym, () -> new Filters(new String[]{"RSA"}, new Principal[]{new X500Principal("CN=Old CA")}));
        old.finishProbe();

        Selection replacement = new Selection("2", gym);
        replacement.probing = true;
        Principal current = new X500Principal("CN=New CA");
        replacement.capture(gym, () -> new Filters(new String[]{"EC"}, new Principal[]{current}));
        assertArrayEquals(new Principal[]{current}, replacement.finishProbe().issuers());
        assertFalse(replacement.matches("1", gym));
        assertFalse(replacement.matches("2", alternate));

        Filters noIssuerFilter = new Filters(new String[]{"RSA"}, new Principal[0]);
        assertNull(noIssuerFilter.issuers());
        assertTrue(noIssuerFilter.accepts("RSA", new X509Certificate[0]));
        assertFalse(noIssuerFilter.accepts("EC", new X509Certificate[0]));
    }

    @Test
    public void changingServerInvalidatesTheProbeEvenBeforeAChallengeArrives() {
        ClientCertificateState<String> state = new ClientCertificateState<>();
        state.reset(gym, false);
        Selection prior = new Selection("1", gym);
        state.selection = prior;
        prior.probing = true;
        state.reset(alternate, false);
        assertNull(state.selection);
        assertTrue(state.allows(alternate));
        assertNull(prior.finishProbe());
    }

    @Test
    public void cancellationRetiresAChallengedPairingConnectionAndLeavesDraftConnectionsAlone() {
        ClientCertificateState<String> state = new ClientCertificateState<>();
        state.reset(gym, false);
        Selection draft = new Selection("1", alternate);
        state.selection = draft;
        draft.probing = true;
        draft.capture(alternate, () -> new Filters(null, null));
        assertFalse(state.discardSelection(draft));

        Selection paired = new Selection("2", gym);
        state.selection = paired;
        paired.probing = true;
        paired.capture(gym, () -> new Filters(null, null));
        assertFalse(state.discardSelection(draft));
        assertSame(paired, state.selection);
        assertTrue(state.discardSelection(paired));
        assertNull(state.selection);
        assertTrue(state.allows(gym));
    }
}
