package ch.duartesantos.opengym;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ClientCertificate")
public class ClientCertificatePlugin extends Plugin {
    private ClientCertificates certificates() {
        return ((MainActivity) getActivity()).clientCertificates();
    }

    @PluginMethod
    public void status(PluginCall call) {
        getActivity().runOnUiThread(() -> call.resolve(certificates().status(call.getString("server"))));
    }

    @PluginMethod
    public void activate(PluginCall call) {
        getActivity().runOnUiThread(() -> certificates().activate(call));
    }

    @PluginMethod
    public void select(PluginCall call) {
        getActivity().runOnUiThread(() -> certificates().select(call));
    }

    @PluginMethod
    public void beginSelection(PluginCall call) {
        getActivity().runOnUiThread(() -> certificates().beginSelection(call));
    }

    @PluginMethod
    public void cancelSelection(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            certificates().cancelSelection(call.getString("id"));
            call.resolve();
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        getActivity().runOnUiThread(() -> certificates().clear(call));
    }
}
