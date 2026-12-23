package ch.duartesantos.opengym;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    // How much of the status bar (or the camera cutout) and of the navigation bar lies over the
    // page, in CSS pixels, as last passed to it; and the bars themselves in window pixels,
    // negative until the window has said.
    private float barTop = -1;
    private float barBottom = -1;
    private int barTopPx = -1;
    private int barBottomPx = -1;
    // How much of the page the soft keyboard covers, in CSS pixels; 0 while it is down.
    private float keyboard = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HealthConnectPlugin.class);
        registerPlugin(ChannelPlugin.class);
        FlavorPlugins.register(this);
        registerPlugin(PrintPlugin.class);
        registerPlugin(SaveImagePlugin.class);
        registerPlugin(RestAlertPlugin.class);
        registerPlugin(LiveActivityPlugin.class);
        registerPlugin(BackupFolderPlugin.class);
        registerPlugin(BarIconsPlugin.class);
        registerPlugin(DeviceAuthPlugin.class);
        registerPlugin(OidcBrowserPlugin.class);
        registerPlugin(AnimationPacksPlugin.class);
        registerPlugin(NudgeCheckPlugin.class);
        registerPlugin(GymReminderPlugin.class);
        registerPlugin(AppIconPlugin.class);
        registerPlugin(NfcTagsPlugin.class);
        registerPlugin(WidgetBridgePlugin.class);
        registerPlugin(WatchBridgePlugin.class);
        registerPlugin(OrientationPlugin.class);
        registerPlugin(ReminderSoundPlugin.class);
        // Text size "Like the phone": the system font scale goes to the page, not to the WebView's zoom.
        registerPlugin(TextScalePlugin.class);
        // Settings → Screen orientation (#821), before the first frame: no turn on the way in.
        OrientationPlugin.applySaved(this);
        super.onCreate(savedInstanceState);
        if (getPackageName().contains(".offline")) requestCatalogueStorage();
        // After super: BridgeActivity swaps the splash theme for the app's own there, and the
        // overlay has to go on top of that one (AccentTheme.java, #980).
        AccentTheme.apply(this);
        passSystemBarsToPage();
        stopOverscrollStretch();
        hideScrollbars();
    }

    /**
     * From Android 12 the WebView answers a pull past the top or the bottom of the page by
     * stretching itself, all of it, as one picture. The tab bar is fixed to the bottom of that
     * picture, so it stretched and bounced with the page instead of staying put like a native
     * bar. The page asks for no overscroll effect already (index.css overscroll-behavior: none),
     * but that stretch is the WebView's own and does not hear it. Off here, the page stops at its
     * edges.
     */
    private void requestCatalogueStorage() {
        if (Build.VERSION.SDK_INT >= 30 && !android.os.Environment.isExternalStorageManager()) {
            new android.app.AlertDialog.Builder(this)
                .setTitle("Local exercise catalogue")
                .setMessage("Allow all files access to load exercise images and animations from local storage.")
                .setPositiveButton("Open settings", (dialog, which) -> {
                    try {
                        startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                            Uri.parse("package:" + getPackageName())));
                    } catch (android.content.ActivityNotFoundException e) {
                        startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                    }
                })
                .setNegativeButton("Not now", null)
                .show();
        } else if (Build.VERSION.SDK_INT >= 23 && Build.VERSION.SDK_INT < 30 &&
            checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.READ_EXTERNAL_STORAGE}, 901);
        }
    }

    private void stopOverscrollStretch() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
    }

    /**
     * The bar that slides in at the edge while the page scrolls is the WebView's own as well, not
     * the page's, so index.css cannot hide it (it already does for the strips that scroll inside
     * the page). A phone app does not show one; neither does this.
     */
    private void hideScrollbars() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        getBridge().getWebView().setVerticalScrollBarEnabled(false);
        getBridge().getWebView().setHorizontalScrollBarEnabled(false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        showHealthPrivacy(intent);
    }

    // Health Connect's "why does this app ask?" link (the two activity-aliases in the manifest)
    // must show the privacy policy, the same one the Play listing names: opened in the browser.
    static final String PRIVACY_URL = "https://opengym.ch/privacy";
    static boolean isHealthRationale(String action) {
        return "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE".equals(action)
                || "android.intent.action.VIEW_PERMISSION_USAGE".equals(action);
    }

    private void showHealthPrivacy(Intent intent) {
        if (intent == null || !isHealthRationale(intent.getAction())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(PRIVACY_URL)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            // No browser: the app itself opens, as before.
        }
    }

    /** For FlavorPlugins: registerPlugin is protected in BridgeActivity. */
    void registerFlavorPlugin(Class<? extends com.getcapacitor.Plugin> plugin) {
        registerPlugin(plugin);
    }

    /**
     * Android 15 draws an app that targets it edge to edge: the page runs under the status bar and
     * under the navigation bar. The WebView reports only the camera cutout as
     * env(safe-area-inset-*), and on some cold starts not even that, so the tab bar sat under the
     * navigation bar (with three buttons, a tap on a tab hit Home or Recents) and now and then the
     * header sat under the status bar. The window's own insets go to the page as --native-sat and
     * --native-sab, which index.css takes over env() wherever they are larger.
     *
     * Only the part of a bar that actually lies over the WebView is passed (#573): some systems
     * (a Fairphone on Murena OS) draw the app under the status bar before Android 15 too, and on
     * a system that stops the window at the bars nothing overlaps and 0 goes to the page. Worked
     * out from where the WebView sits, after every layout, so an inset that arrives before the
     * first layout is not taken for an overlap.
     */
    private void passSystemBarsToPage() {
        if (bridge == null) return;
        WebView web = bridge.getWebView();
        if (web == null || !(web.getParent() instanceof View)) return;
        // Read on the WebView's parent, which hands them on to the WebView untouched. A listener on
        // the WebView itself would replace the one the WebView installs for its own insets, and
        // env(safe-area-inset-top) went to 0 on every start.
        View holder = (View) web.getParent();
        ViewCompat.setOnApplyWindowInsetsListener(holder, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            barTopPx = bars.top;
            barBottomPx = bars.bottom;
            float density = v.getResources().getDisplayMetrics().density;
            // The keyboard still only from Android 15 on: older versions resize the window themselves.
            float kb = Build.VERSION.SDK_INT < 35 ? 0 : coveredByKeyboard(v, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom) / density;
            boolean kbChanged = kb != keyboard;
            keyboard = kb;
            applyBars(web);
            if (kbChanged) web.evaluateJavascript(keyboardScript(keyboard), null);
            return ViewCompat.onApplyWindowInsets(v, insets);
        });
        holder.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> applyBars(web));
        // A page that loads (the first one, or a reload) starts without them.
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView view) {
                // A new document starts without the variables, even when the bars themselves
                // have not moved since the last page. Forget what applyBars last passed so it
                // writes them again (it skips an unchanged top/bottom).
                barTop = -1;
                barBottom = -1;
                applyBars(view);
                view.evaluateJavascript(keyboardScript(keyboard), null);
            }
        });
        ViewCompat.requestApplyInsets(holder);
    }

    /** How much of a top bar `barPx` tall lies over a view whose top is `viewTop` (window px). */
    static int overlapTop(int barPx, int viewTop) {
        return Math.max(0, barPx - Math.max(0, viewTop));
    }

    /** The same for a bottom bar, with the window `windowHeight` tall and the view ending at `viewBottom`. */
    static int overlapBottom(int barPx, int viewBottom, int windowHeight) {
        return Math.max(0, barPx - Math.max(0, windowHeight - viewBottom));
    }

    /**
     * Edge to edge, adjustResize no longer shrinks the window for the soft keyboard: the WebView
     * keeps its full height, innerHeight and visualViewport do not move, and a bottom sheet stays
     * under the keys. The IME inset is the keyboard's top measured from the foot of the window;
     * whatever the system did shrink the view by (should a device still resize it) is taken off,
     * so the page is never lifted twice.
     */
    static int coveredByKeyboard(View v, int imeBottom) {
        if (imeBottom <= 0) return 0;
        View root = v.getRootView();
        int[] at = new int[2];
        v.getLocationInWindow(at);
        int below = root.getHeight() - (at[1] + v.getHeight());
        return Math.max(0, imeBottom - Math.max(0, below));
    }

    private void applyBars(WebView web) {
        if (barTopPx < 0 || barBottomPx < 0 || web == null) return;
        int[] at = new int[2];
        web.getLocationInWindow(at);
        int windowHeight = web.getRootView().getHeight();
        float density = web.getResources().getDisplayMetrics().density;
        float top = overlapTop(barTopPx, at[1]) / density;
        float bottom = windowHeight > 0 ? overlapBottom(barBottomPx, at[1] + web.getHeight(), windowHeight) / density : 0;
        if (top == barTop && bottom == barBottom) return;
        barTop = top;
        barBottom = bottom;
        web.evaluateJavascript(barsScript(barTop, barBottom), null);
    }

    /** Float.toString: a decimal point in every locale, where String.format could write a comma. */
    static String barsScript(float top, float bottom) {
        return "(function(e){if(!e)return;"
                + "e.style.setProperty('--native-sat','" + Float.toString(top) + "px');"
                + "e.style.setProperty('--native-sab','" + Float.toString(bottom) + "px')"
                + "})(document.documentElement)";
    }

    /** --native-kb on the page, and an event its sheets listen for (lib/native-keyboard.js). */
    static String keyboardScript(float height) {
        String px = Float.toString(height);
        return "(function(e){if(!e)return;"
                + "e.style.setProperty('--native-kb','" + px + "px');"
                + "if(" + px + ">0)e.setAttribute('data-native-kb','');else e.removeAttribute('data-native-kb');"
                + "window.dispatchEvent(new CustomEvent('opengym:native-keyboard',{detail:{height:" + px + "}}))"
                + "})(document.documentElement)";
    }
}
