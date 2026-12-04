package ch.duartesantos.opengym;

import java.security.KeyPairGenerator;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.security.auth.x500.X500Principal;
import org.junit.Test;
import static ch.duartesantos.opengym.ClientCertificateConnection.ClientKeyManager;
import static ch.duartesantos.opengym.ClientCertificates.Credential;
import static org.junit.Assert.*;

public class ClientCertificateConnectionTest {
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
        AtomicBoolean authorized = new AtomicBoolean(true);
        ClientKeyManager manager = new ClientKeyManager("selected", new Credential(key, new X509Certificate[0]), authorized::get);
        String selection = manager.chooseClientAlias(new String[]{"RSA"}, null, null);
        assertEquals("selected", selection);

        authorized.set(false);
        assertNull(manager.getPrivateKey(selection));
        assertNull(manager.getCertificateChain(selection));
        assertNull(manager.chooseClientAlias(new String[]{"RSA"}, null, null));
    }
}
