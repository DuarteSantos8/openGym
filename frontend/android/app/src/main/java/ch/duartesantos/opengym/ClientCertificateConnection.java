package ch.duartesantos.opengym;

import android.content.Context;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URL;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.function.BooleanSupplier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.X509KeyManager;
import static ch.duartesantos.opengym.ClientCertificateState.Filters;
import static ch.duartesantos.opengym.ClientCertificateState.Server;
import static ch.duartesantos.opengym.ClientCertificates.Credential;

/** A connection for background checks, which have no WebView or certificate picker. */
final class ClientCertificateConnection {
    private ClientCertificateConnection() {}

    static HttpURLConnection open(Context context, String base, URL url) throws Exception {
        Server server = Server.from(base);
        String alias = ClientCertificates.savedAlias(context, server);
        if (alias == null) return (HttpURLConnection) url.openConnection();

        BooleanSupplier authorized = () -> alias.equals(ClientCertificates.pairedAlias(context, server));
        if (!server.equals(Server.from(url.toExternalForm())) || !authorized.getAsBoolean()) {
            throw new IOException("Client certificate is not authorized for this server");
        }
        Credential credential = ClientCertificates.readKeyChain(context, alias);
        if (credential == null) throw new IOException("Client certificate is unavailable");

        // Keep the TLS session and client identity scoped to this request. A null trust manager
        // uses Android's default trust configuration, and the connection still checks the hostname.
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(new KeyManager[]{new ClientKeyManager(alias, credential, authorized)}, null, null);
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setSSLSocketFactory(ssl.getSocketFactory());
        connection.setInstanceFollowRedirects(false);
        return connection;
    }

    static final class ClientKeyManager implements X509KeyManager {
        private final String alias;
        private final Credential credential;
        private final BooleanSupplier authorized;

        ClientKeyManager(String alias, Credential credential, BooleanSupplier authorized) {
            this.alias = alias;
            this.credential = credential;
            this.authorized = authorized;
        }

        @Override public String chooseClientAlias(String[] keyTypes, Principal[] issuers, Socket socket) {
            return authorized.getAsBoolean() && new Filters(keyTypes, issuers)
                    .accepts(credential.key().getAlgorithm(), credential.chain()) ? alias : null;
        }

        @Override public String[] getClientAliases(String keyType, Principal[] issuers) {
            return keyType != null && chooseClientAlias(new String[]{keyType}, issuers, null) != null ? new String[]{alias} : null;
        }

        @Override public PrivateKey getPrivateKey(String requestedAlias) {
            return alias.equals(requestedAlias) && authorized.getAsBoolean() ? credential.key() : null;
        }

        @Override public X509Certificate[] getCertificateChain(String requestedAlias) {
            return alias.equals(requestedAlias) && authorized.getAsBoolean() ? credential.chain().clone() : null;
        }

        @Override public String[] getServerAliases(String keyType, Principal[] issuers) { return null; }
        @Override public String chooseServerAlias(String keyType, Principal[] issuers, Socket socket) { return null; }
    }
}
