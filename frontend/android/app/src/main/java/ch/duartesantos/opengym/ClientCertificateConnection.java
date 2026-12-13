package ch.duartesantos.opengym;

import android.content.Context;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Socket;
import java.net.URL;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.X509KeyManager;
import org.json.JSONObject;
import static ch.duartesantos.opengym.ClientCertificateState.Filters;
import static ch.duartesantos.opengym.ClientCertificateState.Server;
import static ch.duartesantos.opengym.ClientCertificates.Credential;

/** A connection for background checks, which have no WebView or certificate picker. */
final class ClientCertificateConnection {
    private static final long KEYCHAIN_TIMEOUT_MS = 5_000;
    private static final ThreadPoolExecutor KEYCHAIN_READS = new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(1), work -> {
                Thread thread = new Thread(work, "reminder-keychain");
                thread.setDaemon(true);
                return thread;
            });
    private ClientCertificateConnection() {}

    static HttpURLConnection open(Context context, JSONObject auth, URL url) throws Exception {
        if (!PairingFilePlugin.isCurrent(context, auth)) throw new IOException("Pairing changed");
        Server server = Server.from(auth.optString("server"));
        String alias = ClientCertificates.savedAlias(context, server);
        if (alias == null) return openDirect(url);

        BooleanSupplier authorized = () -> PairingFilePlugin.isCurrent(context, auth)
                && alias.equals(ClientCertificates.savedAlias(context, server));
        if (!server.equals(Server.from(url.toExternalForm())) || !authorized.getAsBoolean()) {
            throw new IOException("Client certificate is not authorized for this server");
        }
        Credential credential = readCredential(() -> ClientCertificates.readKeyChain(context, alias), KEYCHAIN_TIMEOUT_MS);
        if (credential == null || !authorized.getAsBoolean()) throw new IOException("Client certificate is unavailable");

        // Keep the TLS session and client identity scoped to this request. A null trust manager
        // uses Android's default trust configuration, and the connection still checks the hostname.
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(new KeyManager[]{new ClientKeyManager(alias, credential, authorized)}, null, null);
        HttpsURLConnection connection = (HttpsURLConnection) openDirect(url);
        connection.setSSLSocketFactory(new ModernTlsSocketFactory(ssl.getSocketFactory()));
        return connection;
    }

    static Credential readCredential(Callable<Credential> read, long timeoutMs) throws Exception {
        // KeyChain can block in another process before an HTTP timeout even starts. Keep at
        // most one read running if that process does not respond to cancellation.
        FutureTask<Credential> pending = new FutureTask<>(read);
        KEYCHAIN_READS.execute(pending);
        try {
            return pending.get(timeoutMs, TimeUnit.MILLISECONDS);
        } finally {
            if (pending.cancel(true)) KEYCHAIN_READS.remove(pending);
        }
    }

    static Socket requireModernTls(Socket socket) throws IOException {
        if (!(socket instanceof SSLSocket tls)) {
            socket.close();
            throw new IOException("Expected a TLS socket");
        }
        String[] protocols = Arrays.stream(tls.getSupportedProtocols())
                .filter(p -> "TLSv1.2".equals(p) || "TLSv1.3".equals(p)).toArray(String[]::new);
        if (protocols.length == 0) {
            tls.close();
            throw new IOException("TLS 1.2 or higher is required");
        }
        SSLParameters parameters = tls.getSSLParameters();
        parameters.setProtocols(protocols);
        // Verify the peer before sending the client certificate during the handshake.
        parameters.setEndpointIdentificationAlgorithm("HTTPS");
        tls.setSSLParameters(parameters);
        return socket;
    }

    /** Android's default TLS context can enable TLS 1.0 and 1.1 on older phones. */
    private static final class ModernTlsSocketFactory extends SSLSocketFactory {
        private final SSLSocketFactory delegate;

        ModernTlsSocketFactory(SSLSocketFactory delegate) { this.delegate = delegate; }

        @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
        @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }

        @Override public Socket createSocket() throws IOException {
            return requireModernTls(delegate.createSocket());
        }

        @Override public Socket createSocket(Socket socket, String host, int port, boolean autoClose) throws IOException {
            return requireModernTls(delegate.createSocket(socket, host, port, autoClose));
        }

        @Override public Socket createSocket(String host, int port) throws IOException {
            return requireModernTls(delegate.createSocket(host, port));
        }

        @Override public Socket createSocket(String host, int port, InetAddress localAddress, int localPort) throws IOException {
            return requireModernTls(delegate.createSocket(host, port, localAddress, localPort));
        }

        @Override public Socket createSocket(InetAddress host, int port) throws IOException {
            return requireModernTls(delegate.createSocket(host, port));
        }

        @Override public Socket createSocket(InetAddress host, int port, InetAddress localAddress, int localPort) throws IOException {
            return requireModernTls(delegate.createSocket(host, port, localAddress, localPort));
        }
    }

    static HttpURLConnection openDirect(URL url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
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
