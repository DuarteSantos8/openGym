package ch.duartesantos.opengym;

import java.net.URI;
import java.security.Principal;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.Supplier;

/** UI-thread state. A batch identity also invalidates callbacks from a previous authorization. */
final class ClientCertificateState<T> {
    static final String PAIRED_SERVER = "paired_server";

    record Server(String host, int port) {
        static Server from(String url) {
            if (url == null) return null;
            try {
                URI uri = URI.create(url);
                if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null) return null;
                if (uri.getHost() != null) return endpoint(uri.getHost(), uri.getPort() == -1 ? 443 : uri.getPort());
                // URI uses stricter DNS labels than the WebView, which accepts underscores.
                String authority = uri.getRawAuthority();
                if (authority == null || !authority.matches("[A-Za-z0-9._-]+(?::[0-9]+)?")) return null;
                int port = authority.indexOf(':');
                return port < 0 ? endpoint(authority, 443)
                        : endpoint(authority.substring(0, port), Integer.parseInt(authority.substring(port + 1)));
            } catch (IllegalArgumentException e) {
                return null;
            }
        }

        static Server endpoint(String host, int port) {
            if (host == null || host.isEmpty() || port < 1 || port > 65535) return null;
            if (host.startsWith("[") && host.endsWith("]")) host = host.substring(1, host.length() - 1);
            return new Server(host.toLowerCase(Locale.ROOT), port);
        }

        String identity() {
            return (host.contains(":") ? "[" + host + "]" : host) + ":" + port;
        }
    }

    static String aliasFor(Map<String, ?> aliases, Server server) {
        Object value = server == null ? null : aliases.get(server.identity());
        return value instanceof String alias && !alias.trim().isEmpty() ? alias : null;
    }

    static boolean pairingMatches(String base, String pairingId, String token,
            String checkBase, String checkPairingId, String authorization) {
        if (base.isEmpty() || !base.equals(checkBase)) return false;
        if (!pairingId.isEmpty() || !checkPairingId.isEmpty()) return pairingId.equals(checkPairingId);
        // Jobs already scheduled by an older build have no ID. Only accept their exact bearer.
        return !token.isEmpty() && ("Bearer " + token).equals(authorization);
    }

    static boolean deletionMatches(String pairingId, String base, String uid,
            String deletedPairingId, String deletedBase, String deletedUid) {
        return pairingId.equals(deletedPairingId) && base.equals(deletedBase) && uid.equals(deletedUid);
    }

    record Filters(String[] keyTypes, Principal[] issuers) {
        Filters {
            keyTypes = keyTypes == null || keyTypes.length == 0 ? null : keyTypes.clone();
            issuers = issuers == null || issuers.length == 0 ? null : issuers.clone();
        }

        boolean accepts(String algorithm, X509Certificate[] chain) {
            if (keyTypes != null) {
                boolean matches = false;
                for (String type : keyTypes) {
                    if (type.equalsIgnoreCase(algorithm)) matches = true;
                }
                if (!matches) return false;
            }
            if (issuers == null) return true;
            for (X509Certificate certificate : chain) {
                for (Principal accepted : issuers) {
                    if (certificate.getIssuerX500Principal().equals(accepted)) return true;
                }
            }
            return false;
        }
    }

    static final class Selection {
        final String id;
        final Server server;
        final ClientCertificateAliases.Publication publication = new ClientCertificateAliases.Publication();
        boolean probing;
        private Filters filters;

        Selection(String id, Server server) {
            this.id = id;
            this.server = server;
        }

        boolean matches(String id, Server server) {
            return this.id.equals(id) && this.server.equals(server);
        }

        void capture(Server endpoint, Supplier<Filters> challenge) {
            if (probing && filters == null && server.equals(endpoint)) filters = challenge.get();
        }

        Filters finishProbe() {
            probing = false;
            return filters;
        }
    }

    Server server;
    boolean pairing;
    boolean challenged;
    String problem;
    List<T> pending = new ArrayList<>();
    Selection selection;

    boolean allows(Server endpoint) {
        return endpoint != null && Objects.equals(server, endpoint);
    }

    List<T> clear(Server endpoint) {
        return allows(endpoint) ? reset(server, false) : null;
    }

    boolean discardSelection(Selection candidate) {
        if (selection != candidate) return false;
        selection = null;
        candidate.publication.cancel();
        return candidate.finishProbe() != null && allows(candidate.server);
    }

    List<T> reset(Server next, boolean pairing) {
        List<T> previous = takePending();
        server = next;
        this.pairing = pairing;
        challenged = false;
        problem = null;
        if (selection != null) selection.publication.cancel();
        selection = null;
        return previous;
    }

    List<T> takePending() {
        List<T> previous = pending;
        pending = new ArrayList<>();
        return previous;
    }
}
