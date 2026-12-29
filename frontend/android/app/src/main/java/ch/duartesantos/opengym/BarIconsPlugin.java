package ch.duartesantos.opengym;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Android 15 draws the page under the status bar and the navigation bar, so the clock, the battery
 * and the three buttons sit on the page's own background. The system draws them white unless told
 * otherwise, and on the light theme (#f2f2f7) they all but vanished. The page tells this plugin
 * which theme it resolved to (lib/system-bars.js), at start and on every change, and the bars
 * follow with dark icons on light and light icons on dark. Before Android 15 the bars keep their
 * own background and there is nothing to change.
 *
 * With three buttons Android also lays its own strip behind them, coloured after the activity's
 * window background, not the page's theme: it can be pale, with dark buttons, under a dark app.
 * A navigation bar colour of our own replaces both: the page's, which differs from style to style.
 *
 * Capacitor's own SystemBars plugin sets the icons back to the phone's theme on every configuration
 * change (a rotation, say), and the page, whose theme has not changed, does not send its own again:
 * the whole status bar went black on black. So the last style is kept here and set once more after that.
 *
 * Usage from JS:
 *   registerPlugin('BarIcons').setStyle({ light: true, color: '#f2f2f7' })
 *   registerPlugin('BarIcons').setAccent({ accent: 'sky' })   // or '#rrggbb' (AccentTheme.java)
 */
@CapacitorPlugin(name = "BarIcons")
public class BarIconsPlugin extends Plugin {

    /** What the page last asked for; null until it has. Main thread only. */
    private Boolean light;
    private int barColor;

    @PluginMethod
    public void setStyle(PluginCall call) {
        final boolean wanted = Boolean.TRUE.equals(call.getBoolean("light", false));
        final int color = parseColor(call.getString("color"), wanted ? 0xFFF2F2F7 : 0xFF000000);
        final Activity activity = getActivity();
        if (Build.VERSION.SDK_INT < 35 || activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            light = wanted;
            barColor = color;
            applyStyle();
            call.resolve();
        });
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        // Posted: the plugins hear of the change in no fixed order, and this has to come after SystemBars.
        if (light != null && getActivity() != null) getActivity().getWindow().getDecorView().post(this::applyStyle);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        applyStyle();
    }

    @SuppressWarnings("deprecation") // setNavigationBarColor: still what colours the three-button strip
    private void applyStyle() {
        Activity activity = getActivity();
        if (light == null || activity == null) return;
        Window window = activity.getWindow();
        // First: it also clears the dark buttons that Android forces on a light window background.
        window.setNavigationBarColor(barColor);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(light);
        bars.setAppearanceLightNavigationBars(light);
    }

    private static int parseColor(String color, int fallback) {
        try {
            return color == null ? fallback : Color.parseColor(color);
        } catch (IllegalArgumentException e) {
            return fallback;
        }
    }

    /** The accent for the native selection handles and caret (#980): kept for the next start, laid over the theme now. */
    @PluginMethod
    public void setAccent(PluginCall call) {
        final String accent = call.getString("accent", null);
        final Activity activity = getActivity();
        if (accent == null || AccentTheme.presetFor(accent) < 0 || activity == null) {
            call.resolve();
            return;
        }
        AccentTheme.save(activity, accent);
        activity.runOnUiThread(() -> {
            AccentTheme.apply(activity);
            call.resolve();
        });
    }
}
