package ch.duartesantos.opengym;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Stub Capacitor plugin for FOSS / offline builds where Kokoro ONNX Runtime
 * is excluded. Keeps JS calls resolving cleanly without native voice weights.
 */
@CapacitorPlugin(name = "NaturalVoice")
public class NaturalVoicePlugin extends Plugin {
    @PluginMethod
    public void available(PluginCall call) {
        JSObject out = new JSObject();
        out.put("available", false);
        out.put("debugModel", false);
        call.resolve(out);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("state", "none");
        call.resolve(out);
    }

    @PluginMethod
    public void info(PluginCall call) {
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void download(PluginCall call) {
        call.reject("Natural voice is not included in this build.", "unavailable");
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void remove(PluginCall call) {
        call.resolve(new JSObject());
    }
}
