package ch.duartesantos.opengym;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.security.GeneralSecurityException;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.X509KeyManager;

/** Read CertificateRequest hints without sending HTTP, a client identity or pairing data. */
final class CertificateProbe implements X509KeyManager {
    boolean requested;
    String[] keyTypes;
    Principal[] issuers;

    // DNS can outlive cancellation. Never queue more work behind stuck lookups.
    private static final ThreadPoolExecutor probes = new ThreadPoolExecutor(
        0, 2, 30, TimeUnit.SECONDS, new SynchronousQueue<>());

    static CertificateProbe inspect(URL url) {
        ServerIdentity.origin(url);
        try (Socket socket = new Socket()) {
            Future<CertificateProbe> result = probes.submit(() -> handshake(url, socket));
            try {
                return result.get(3, TimeUnit.SECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (TimeoutException | ExecutionException ignored) {
                // Hints are optional. Never expose a partially populated probe.
            } finally {
                result.cancel(true);
            }
        } catch (IOException | RejectedExecutionException ignored) {
            // The picker also works offline or when all resolver threads are busy.
        }
        return new CertificateProbe();
    }

    private static CertificateProbe handshake(URL url, Socket socket) {
        CertificateProbe probe = new CertificateProbe();
        int port = url.getPort() < 0 ? 443 : url.getPort();
        try {
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(new KeyManager[]{probe}, null, null);
            InetSocketAddress address = new InetSocketAddress(url.getHost(), port);
            if (socket.isClosed() || Thread.currentThread().isInterrupted()) return probe;
            socket.connect(address, 3000);
            try (SSLSocket tls = (SSLSocket) context.getSocketFactory().createSocket(socket, url.getHost(), port, true)) {
                tls.setSoTimeout(3000);
                tls.setSSLParameters(ServerIdentity.clientParameters(tls.getSSLParameters()));
                tls.startHandshake();
            }
        } catch (IOException | GeneralSecurityException ignored) {
            // A mandatory mTLS handshake can fail after chooseClientAlias returns null.
            // Offline selection still works without hints.
        }
        return probe;
    }

    @Override public String chooseClientAlias(String[] types, Principal[] accepted, Socket socket) {
        requested = true;
        keyTypes = types == null || types.length == 0 ? null : types.clone();
        issuers = accepted == null || accepted.length == 0 ? null : accepted.clone();
        return null;
    }

    @Override public String[] getClientAliases(String type, Principal[] issuers) { return null; }
    @Override public PrivateKey getPrivateKey(String alias) { return null; }
    @Override public X509Certificate[] getCertificateChain(String alias) { return null; }
    @Override public String[] getServerAliases(String type, Principal[] issuers) { return null; }
    @Override public String chooseServerAlias(String type, Principal[] issuers, Socket socket) { return null; }
}
