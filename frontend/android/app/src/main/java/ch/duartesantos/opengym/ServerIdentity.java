package ch.duartesantos.opengym;

import android.content.Context;
import android.security.KeyChain;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.WeakHashMap;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.X509KeyManager;
import org.json.JSONObject;

/** Only the alias is stored. Android KeyChain performs all private key operations. */
final class ServerIdentity implements X509KeyManager {
    private final PrivateKey key;
    final X509Certificate[] chain;

    // Conscrypt surfaces both OpenSSL alert names and nested certificate exceptions.
    // Only return a stable code to the WebView, never a provider's diagnostic text.
    // Android 11 omits ALERT in TLSV1_CERTIFICATE_REQUIRED.
    private static final Pattern REQUIRED = Pattern.compile("(?:alert[:_ ]+|\\btlsv1_)certificate[_ ]required\\b");
    private static final Pattern REJECTED = Pattern.compile(
        "alert[:_ ]+(bad_certificate|certificate_(unknown|revoked|expired)|unsupported_certificate|unknown_ca)\\b");

    static String tlsError(SSLException error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof java.security.cert.CertPathValidatorException) return "trust";
            String reason = String.valueOf(cause.getMessage()).toLowerCase(Locale.ROOT);
            if (reason.contains("no subjectaltnames on the certificate match") ||
                    (reason.contains("hostname ") && reason.contains(" not verified"))) return "hostname";
            if (REQUIRED.matcher(reason).find()) return "required";
            if (REJECTED.matcher(reason).find()) return "rejected";
        }
        return "tls";
    }

    static String origin(URL url) {
        if (!"https".equalsIgnoreCase(url.getProtocol()) || url.getHost().isEmpty() || url.getUserInfo() != null)
            throw new IllegalArgumentException("Expected an HTTPS origin");
        return url.getHost().toLowerCase(Locale.ROOT) + ":" + (url.getPort() < 0 ? 443 : url.getPort());
    }

    private static AtomicFile file(Context context) throws IOException {
        File directory = context.getNoBackupFilesDir();
        if (directory == null || !directory.isDirectory() || !directory.canRead() || !directory.canExecute())
            throw new IOException("Client certificate storage unavailable");
        return new AtomicFile(new File(directory, "client-certificates.json"));
    }

    private static JSONObject bindings(AtomicFile file) throws Exception {
        // Let AtomicFile restore an interrupted write before deciding the origin is unbound.
        try {
            return new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8));
        } catch (FileNotFoundException e) {
            File base = file.getBaseFile();
            if (base.exists() || new File(base + ".bak").exists()) throw e;
            return new JSONObject();
        }
    }

    // Staged uploads have no Exchange yet. Invalidate their status snapshots
    // under the same lock as active requests, including same-alias replacements.
    private static final Map<String, String> revisions = new HashMap<>();

    static synchronized String revision(URL url) {
        return revisions.getOrDefault(origin(url), "initial");
    }

    static synchronized String alias(Context context, URL url) throws Exception {
        return bindings(file(context)).optString(origin(url), null);
    }

    // Register before waiting for KeyChain. Never wait for the service or disconnect
    // sockets under the binding lock: both operations can block a callback.
    private static final Set<Exchange> active = new HashSet<>();
    private static final Map<Object, String> pickers = new WeakHashMap<>();
    private Exchange exchange;

    private static final class Exchange {
        final String origin;
        final Future<ServerIdentity> lookup;
        volatile boolean revoked;
        volatile Socket socket;
        HttpsURLConnection connection;

        Exchange(String origin, Future<ServerIdentity> lookup) {
            this.origin = origin;
            this.lookup = lookup;
        }

        void check() {
            if (revoked) throw new CancellationException();
        }

        void stop() {
            lookup.cancel(true);
            Socket current = socket;
            if (current != null) {
                try { current.close(); } catch (IOException ignored) { /* already closed */ }
            }
            if (connection != null) connection.disconnect();
        }
    }

    static synchronized Object beginSelection(URL url) {
        Object token = new Object();
        String origin = origin(url);
        pickers.values().remove(origin);
        pickers.put(token, origin);
        return token;
    }

    static synchronized boolean choosing(Object picker) {
        return pickers.containsKey(picker);
    }

    static void bind(Context context, URL url, String alias) throws Exception {
        bind(context, url, alias, null);
    }

    static void bind(Context context, URL url, String alias, Object picker) throws Exception {
        String origin = origin(url);
        ArrayList<Exchange> cancelled = new ArrayList<>();
        synchronized (ServerIdentity.class) {
            if (picker != null && !origin.equals(pickers.get(picker))) throw new CancellationException();
            save(context, origin, alias);
            revisions.put(origin, UUID.randomUUID().toString());
            pickers.values().remove(origin);
            for (Exchange exchange : active) {
                if (!exchange.origin.equals(origin)) continue;
                exchange.revoked = true;
                cancelled.add(exchange);
            }
            active.removeAll(cancelled);
        }
        for (Exchange exchange : cancelled) exchange.stop();
    }

    private static void save(Context context, String origin, String alias) throws Exception {
        AtomicFile file = file(context);
        JSONObject values = bindings(file);
        if (alias == null) values.remove(origin);
        else values.put(origin, alias);
        byte[] bytes = values.toString().getBytes(StandardCharsets.UTF_8);
        FileOutputStream out = file.startWrite();
        try {
            out.write(bytes);
            file.finishWrite(out);
        } catch (IOException e) {
            file.failWrite(out);
            throw e;
        }
        // finishWrite only logs some rename failures. Do not report a selection that was lost.
        if (!Arrays.equals(bytes, file.readFully())) throw new IOException("Could not save selection");
    }

    // KeyChain can block before the HTTP timeouts start. Bound both the wait
    // and the number of readers if the system service stops responding.
    private static final ExecutorService readers = Executors.newFixedThreadPool(2, task -> {
        Thread thread = new Thread(task, "opengym-keychain");
        thread.setDaemon(true);
        return thread;
    });

    private static Future<ServerIdentity> lookup(Context context, String alias) {
        Context app = context.getApplicationContext();
        return readers.submit(() -> new ServerIdentity(app, alias));
    }

    static ServerIdentity load(Context context, String alias) throws Exception {
        return await(lookup(context, alias));
    }

    private static ServerIdentity await(Future<ServerIdentity> read) throws Exception {
        try {
            return read.get(10, TimeUnit.SECONDS);
        } finally {
            read.cancel(true);
        }
    }

    private ServerIdentity(Context context, String alias) throws Exception {
        key = KeyChain.getPrivateKey(context, alias);
        chain = KeyChain.getCertificateChain(context, alias);
        if (key == null || chain == null || chain.length == 0) throw new IllegalStateException("Missing identity");
    }

    static HttpURLConnection open(Context context, URL url, boolean required) throws Exception {
        return open(context, url, required, null);
    }

    static HttpURLConnection open(Context context, URL url, boolean required, String revision) throws Exception {
        Exchange exchange;
        synchronized (ServerIdentity.class) {
            if (revision != null && !revision.equals(revision(url))) throw new CancellationException();
            String alias = "https".equalsIgnoreCase(url.getProtocol()) ? alias(context, url) : null;
            if (alias == null) {
                if (required) throw new IllegalStateException("Missing identity");
                return (HttpURLConnection) url.openConnection();
            }
            exchange = new Exchange(origin(url), lookup(context, alias));
            active.add(exchange);
        }
        try {
            ServerIdentity identity = await(exchange.lookup);
            exchange.check();
            identity.chain[0].checkValidity();
            identity.exchange = exchange;
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(new KeyManager[]{identity}, null, null);
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setSSLSocketFactory(new VerifiedSockets(tls.getSocketFactory(), exchange));
            synchronized (ServerIdentity.class) {
                exchange.check();
                exchange.connection = connection;
            }
            return connection;
        } finally {
            synchronized (ServerIdentity.class) {
                if (exchange.connection == null) active.remove(exchange);
            }
        }
    }

    static void close(HttpURLConnection connection) {
        if (connection instanceof HttpsURLConnection) {
            SSLSocketFactory factory = ((HttpsURLConnection) connection).getSSLSocketFactory();
            if (factory instanceof VerifiedSockets) {
                Exchange exchange = ((VerifiedSockets) factory).exchange;
                synchronized (ServerIdentity.class) {
                    if (!active.remove(exchange)) return;
                    exchange.revoked = true;
                }
                exchange.stop();
                return;
            }
        }
        connection.disconnect();
    }

    static SSLParameters clientParameters(SSLParameters options) {
        // Check the hostname during the handshake, before the client signs anything.
        options.setEndpointIdentificationAlgorithm("HTTPS");
        // Android 7 can still enable TLS 1.0 and 1.1 by default.
        options.setProtocols(Arrays.stream(options.getProtocols())
            .filter(p -> p.equals("TLSv1.2") || p.equals("TLSv1.3")).toArray(String[]::new));
        return options;
    }

    private static final class VerifiedSockets extends SSLSocketFactory {
        private final SSLSocketFactory factory;
        private final Exchange exchange;
        VerifiedSockets(SSLSocketFactory factory, Exchange exchange) {
            this.factory = factory;
            this.exchange = exchange;
        }

        private Socket configure(Socket socket) throws IOException {
            exchange.socket = socket;
            if (exchange.revoked) {
                socket.close();
                throw new IOException("Client certificate selection changed");
            }
            SSLSocket tls = (SSLSocket) socket;
            tls.setSSLParameters(clientParameters(tls.getSSLParameters()));
            return tls;
        }

        @Override public String[] getDefaultCipherSuites() { return factory.getDefaultCipherSuites(); }
        @Override public String[] getSupportedCipherSuites() { return factory.getSupportedCipherSuites(); }
        @Override public Socket createSocket() throws IOException { return configure(factory.createSocket()); }
        @Override public Socket createSocket(Socket s, String host, int port, boolean close) throws IOException {
            return configure(factory.createSocket(s, host, port, close));
        }
        @Override public Socket createSocket(String host, int port) throws IOException {
            return configure(factory.createSocket(host, port));
        }
        @Override public Socket createSocket(InetAddress host, int port) throws IOException {
            return configure(factory.createSocket(host, port));
        }
        @Override public Socket createSocket(String host, int port, InetAddress local, int localPort) throws IOException {
            return configure(factory.createSocket(host, port, local, localPort));
        }
        @Override public Socket createSocket(InetAddress host, int port, InetAddress local, int localPort) throws IOException {
            return configure(factory.createSocket(host, port, local, localPort));
        }
    }

    @Override public String[] getClientAliases(String type, Principal[] issuers) {
        exchange.check();
        if (!key.getAlgorithm().equalsIgnoreCase(type)) return null;
        if (issuers != null && issuers.length > 0 && Arrays.stream(chain)
                .noneMatch(cert -> Arrays.asList(issuers).contains(cert.getIssuerX500Principal()))) return null;
        return new String[]{"client"};
    }

    @Override public String chooseClientAlias(String[] types, Principal[] issuers, Socket socket) {
        for (String type : types) if (getClientAliases(type, issuers) != null) return "client";
        return null;
    }

    @Override public PrivateKey getPrivateKey(String alias) { exchange.check(); return "client".equals(alias) ? key : null; }
    @Override public X509Certificate[] getCertificateChain(String alias) { exchange.check(); return "client".equals(alias) ? chain.clone() : null; }
    @Override public String[] getServerAliases(String type, Principal[] issuers) { return null; }
    @Override public String chooseServerAlias(String type, Principal[] issuers, Socket socket) { return null; }
}
