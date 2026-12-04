package ch.duartesantos.opengym;

import android.webkit.ClientCertRequest;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

// Keep Capacitor's navigation, asset interception and page lifecycle. Play extends this for packs.
class ClientCertificateWebViewClient extends BridgeWebViewClient {
    private final ClientCertificates certificates;

    ClientCertificateWebViewClient(Bridge bridge) {
        super(bridge);
        certificates = ((MainActivity) bridge.getActivity()).clientCertificates();
    }

    @Override
    public void onReceivedClientCertRequest(WebView view, ClientCertRequest request) {
        certificates.request(request);
    }
}
