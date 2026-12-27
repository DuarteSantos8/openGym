package ch.duartesantos.opengym;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.security.cert.CertPathValidatorException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.security.cert.CertificateException;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLProtocolException;
import javax.security.auth.x500.X500Principal;
import org.junit.Test;

public class ServerIdentityFailureTest {
    @Test public void slowHandshakeCannotKeepThePickerWaitingForHints() throws Exception {
        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            server.setSoTimeout(5000);
            URL url = new URL("https://127.0.0.1:" + server.getLocalPort());
            CompletableFuture<CertificateProbe> result = CompletableFuture.supplyAsync(() -> CertificateProbe.inspect(url));
            try (Socket peer = server.accept()) {
                // Trickle a TLS record header so no individual read hits the socket timeout.
                for (int b : new int[]{22, 3, 3, 0}) {
                    peer.getOutputStream().write(b);
                    try {
                        result.get(1100, TimeUnit.MILLISECONDS);
                        break;
                    } catch (TimeoutException waiting) {
                        // Send the next byte.
                    }
                }
                CertificateProbe hints = result.get(100, TimeUnit.MILLISECONDS);
                assertNull(hints.keyTypes);
                assertNull(hints.issuers);
            }
        }
    }

    @Test public void capturesPickerHintsWithoutOfferingAnIdentity() {
        CertificateProbe probe = new CertificateProbe();
        X500Principal issuer = new X500Principal("CN=Gym CA");
        String[] types = {"RSA", "EC"};
        X500Principal[] issuers = {issuer};
        assertNull(probe.chooseClientAlias(types, issuers, null));
        types[0] = "changed";
        issuers[0] = null;
        assertArrayEquals(new String[]{"RSA", "EC"}, probe.keyTypes);
        assertArrayEquals(new X500Principal[]{issuer}, probe.issuers);
        assertNull(probe.getPrivateKey("client"));
    }

    @Test public void anEmptyCertificateRequestStillOffersTheUnfilteredPicker() {
        CertificateProbe probe = new CertificateProbe();
        assertNull(probe.chooseClientAlias(new String[0], new X500Principal[0], null));
        assertTrue(probe.requested);
        assertNull(probe.keyTypes);
        assertNull(probe.issuers);
    }

    @Test public void restrictsClientAuthenticationToModernProtocolsAlreadyEnabledByTheProvider() {
        SSLParameters older = new SSLParameters();
        older.setProtocols(new String[]{"TLSv1", "TLSv1.1", "TLSv1.2"});
        SSLParameters client = ServerIdentity.clientParameters(older);
        assertEquals("HTTPS", client.getEndpointIdentificationAlgorithm());
        assertArrayEquals(new String[]{"TLSv1.2"}, client.getProtocols());
        SSLParameters newer = new SSLParameters();
        newer.setProtocols(new String[]{"TLSv1.3", "TLSv1.2"});
        assertArrayEquals(newer.getProtocols(), ServerIdentity.clientParameters(newer).getProtocols());
        SSLParameters disabled = new SSLParameters();
        disabled.setProtocols(new String[]{"TLSv1.1"});
        assertArrayEquals(new String[0], ServerIdentity.clientParameters(disabled).getProtocols());
    }

    @Test public void onlyIdentifiesHostnameFailuresWhenThePlatformSaysSo() {
        assertEquals("tls", ServerIdentity.tlsError(new SSLPeerUnverifiedException("Peer not authenticated")));
        assertEquals("hostname", ServerIdentity.tlsError(new SSLPeerUnverifiedException("Hostname gym.test not verified")));
        SSLException failure = new SSLHandshakeException("Handshake failed");
        failure.initCause(new CertificateException("No subjectAltNames on the certificate match"));
        assertEquals("hostname", ServerIdentity.tlsError(failure));
    }

    @Test public void distinguishesServerTrustFromExplicitClientCertificateAlerts() {
        SSLException failure = new SSLHandshakeException("Handshake failed");
        failure.initCause(new CertPathValidatorException("Trust anchor not found"));
        assertEquals("trust", ServerIdentity.tlsError(failure));
        assertEquals("required", ServerIdentity.tlsError(new SSLException("TLSV13_ALERT_CERTIFICATE_REQUIRED")));
        assertEquals("required", ServerIdentity.tlsError(new SSLProtocolException("Read error: OPENSSL_internal:TLSV1_CERTIFICATE_REQUIRED")));
        assertEquals("rejected", ServerIdentity.tlsError(new SSLException("Received fatal alert: bad_certificate")));
        assertEquals("rejected", ServerIdentity.tlsError(new SSLException("SSLV3_ALERT_CERTIFICATE_UNKNOWN")));
        assertEquals("tls", ServerIdentity.tlsError(new SSLException("SSLV3_ALERT_HANDSHAKE_FAILURE")));
    }
}
