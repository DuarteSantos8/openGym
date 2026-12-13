package ch.duartesantos.opengym;

import java.io.ByteArrayInputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.security.KeyPairGenerator;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Base64;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.security.auth.x500.X500Principal;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.junit.Test;
import static ch.duartesantos.opengym.ClientCertificateConnection.ClientKeyManager;
import static ch.duartesantos.opengym.ClientCertificates.Credential;
import static org.junit.Assert.*;

public class ClientCertificateConnectionTest {
    @Test
    public void aStalledKeyChainReadDoesNotHoldTheReminderCheck() throws Exception {
        CountDownLatch serviceReady = new CountDownLatch(1);
        try {
            assertThrows(TimeoutException.class, () -> ClientCertificateConnection.readCredential(() -> {
                serviceReady.await(1, TimeUnit.SECONDS);
                return null;
            }, 20));
        } finally {
            serviceReady.countDown();
        }
    }

    @Test
    public void aPromptKeyChainReadReturnsTheCredential() throws Exception {
        Credential credential = new Credential(null, new X509Certificate[0]);
        assertSame(credential, ClientCertificateConnection.readCredential(() -> credential, 1_000));
    }

    @Test
    public void backgroundClientAuthenticationDisablesTls10And11() throws Exception {
        try (SSLSocket socket = (SSLSocket) SSLSocketFactory.getDefault().createSocket()) {
            // Model a provider with older protocols enabled by default, as on Android API 24.
            socket.setEnabledProtocols(new String[]{"TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"});
            assertSame(socket, ClientCertificateConnection.requireModernTls(socket));
            assertEquals(Set.of("TLSv1.2", "TLSv1.3"), Set.of(socket.getEnabledProtocols()));
        }
    }

    @Test
    public void backgroundClientAuthenticationChecksHostnameDuringTheHandshake() throws Exception {
        try (SSLSocket socket = (SSLSocket) SSLSocketFactory.getDefault().createSocket()) {
            ClientCertificateConnection.requireModernTls(socket);
            assertEquals("HTTPS", socket.getSSLParameters().getEndpointIdentificationAlgorithm());
        }
    }

    @Test
    public void reminderConnectionsRefuseRedirectsWithoutAClientCertificate() throws Exception {
        HttpURLConnection connection = ClientCertificateConnection.openDirect(
                URI.create("https://gym.example.com/api/nudge-check").toURL());
        assertFalse(connection.getInstanceFollowRedirects());
    }

    @Test
    public void choosesOnlyTheAuthorizedAliasWhenItMatchesTheLiveTlsRequest() throws Exception {
        PrivateKey key = KeyPairGenerator.getInstance("RSA").generateKeyPair().getPrivate();
        ClientKeyManager manager = new ClientKeyManager("selected", new Credential(key, new X509Certificate[0]), () -> true);

        assertEquals("selected", manager.chooseClientAlias(new String[]{"EC", "RSA"}, new Principal[0], null));
        assertNull(manager.chooseClientAlias(new String[]{"EC"}, null, null));
        assertNull(manager.chooseClientAlias(new String[]{"RSA"}, new Principal[]{new X500Principal("CN=Other CA")}, null));
        assertSame(key, manager.getPrivateKey("selected"));
        assertNull(manager.getPrivateKey("other"));
    }

    @Test
    public void aPairingChangeDuringTheHandshakeStopsTheKeyAndChainFromBeingUsed() throws Exception {
        PrivateKey key = KeyPairGenerator.getInstance("RSA").generateKeyPair().getPrivate();
        // Public certificate fixture. This test exercises access to the chain, not a handshake.
        byte[] der = Base64.getDecoder().decode(
                "MIIBbTCCARKgAwIBAgIUDkscGTT350xIaQ0TO4Ssh4pgdXAwCgYIKoZIzj0EAwIwHDEaMBgGA1UEAwwR"
                + "b3Blbkd5bSB1bml0IHRlc3QwHhcNMjYxMjA5MjAwMjM0WhcNMjYxMjEwMjAwMjM0WjAcMRowGAYD"
                + "VQQDDBFvcGVuR3ltIHVuaXQgdGVzdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABKAPJt+cVmtd"
                + "yZl7KTJPF60Q8T/GC+GuTGg7pdnMnbtqeGsowvcdaLtVHMEz2JLvKSrwktxE8yDuc42rC6gKFFGj"
                + "MjAwMB0GA1UdDgQWBBQ/fuMJx9hzUoTRzAYX6Fdegn5PTTAPBgNVHRMBAf8EBTADAQH/MAoGCCqG"
                + "SM49BAMCA0kAMEYCIQCW67cOjrVRG5l98S5wKLLLmtBX8PSLEdriU2Kt0FDDgwIhAJ+4wQqr8sC"
                + "2oWwY5uzWFuTrw4aOrt0GKAtTJGZ8BGmz");
        X509Certificate certificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(der));
        X509Certificate[] chain = {certificate};
        AtomicBoolean authorized = new AtomicBoolean(true);
        ClientKeyManager manager = new ClientKeyManager("selected", new Credential(key, chain), authorized::get);
        String selection = manager.chooseClientAlias(new String[]{"RSA"}, null, null);
        assertEquals("selected", selection);
        assertSame(key, manager.getPrivateKey(selection));
        assertArrayEquals(chain, manager.getCertificateChain(selection));

        authorized.set(false);
        assertNull(manager.getPrivateKey(selection));
        assertNull(manager.getCertificateChain(selection));
        assertNull(manager.chooseClientAlias(new String[]{"RSA"}, null, null));
    }
}
