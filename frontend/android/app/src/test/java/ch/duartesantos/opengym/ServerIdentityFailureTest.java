package ch.duartesantos.opengym;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import java.security.cert.CertPathValidatorException;
import java.security.cert.CertificateException;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLProtocolException;
import org.junit.Test;

public class ServerIdentityFailureTest {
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
