package ch.duartesantos.opengym;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONObject;

/**
 * What a widget shows, picked as it is placed (and later from its long press menu, Android 12 and
 * on): the widget itself on top, in the shape it has, with the picks made so far, a switch between
 * its two halves, and the things a half can show. The words are the app's, from the snapshot
 * (lib/widgets.js labels), as are the accent and its ink; light or dark with the phone. Backing
 * out leaves the widget unplaced, as Android expects.
 */
public class OpenGymWidgetConfigure extends Activity {
    private static final String FIRST = "first", SECOND = "second", BESIDE = "beside";

    private int widgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private JSONObject snap;
    private String first, second;
    /** Which half the list picks for: the one beside, or the main one. */
    private boolean beside;
    private int accent;
    private FrameLayout preview;
    private TextView tabFirst, tabSecond, wideOnly;
    private OpenGymWidgetProvider.Shape shape;
    private LinearLayout list;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);
        Bundle extras = getIntent() == null ? null : getIntent().getExtras();
        if (extras != null) widgetId = extras.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return; }

        snap = OpenGymWidgetProvider.snapshot(this);
        JSONObject labels = snap == null ? null : snap.optJSONObject("labels");
        accent = OpenGymWidgetProvider.accentOf(snap);

        first = WidgetContent.validKind(OpenGymWidgetProvider.prefs(this).getString(OpenGymWidgetProvider.kindKey(widgetId), null));
        second = WidgetContent.validKind(OpenGymWidgetProvider.prefs(this).getString(OpenGymWidgetProvider.secondKey(widgetId), WidgetContent.defaultSecond(first)));
        if (savedInstanceState != null) {
            first = WidgetContent.validKind(savedInstanceState.getString(FIRST, first));
            second = WidgetContent.validKind(savedInstanceState.getString(SECOND, second));
            beside = savedInstanceState.getBoolean(BESIDE);
        }

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(16), dp(16), dp(16), 0);

        shape = placedShape();
        preview = new FrameLayout(this);
        col.addView(preview, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(136)));

        LinearLayout tabs = new LinearLayout(this);
        tabs.setPadding(dp(3), dp(3), dp(3), dp(3));
        tabs.setBackground(round(getColor(R.color.widget_track), 12));
        tabFirst = tab(word(labels, "whatToShow", R.string.widget_what), false);
        tabSecond = tab(word(labels, "secondThing", R.string.widget_beside), true);
        tabs.addView(tabFirst, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
        tabs.addView(tabSecond, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
        col.addView(tabs, below(16));

        // A widget that is not wide shows no second thing: said under the switch, its room kept so
        // the list does not jump between the halves.
        wideOnly = new TextView(this);
        wideOnly.setText(word(labels, "wideOnly", R.string.widget_wide_only));
        wideOnly.setTextColor(getColor(R.color.widget_text_2));
        wideOnly.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        wideOnly.setGravity(Gravity.CENTER);
        wideOnly.setVisibility(shape == OpenGymWidgetProvider.Shape.WIDE ? View.GONE : View.INVISIBLE);
        col.addView(wideOnly, below(8));

        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setBackground(round(getColor(R.color.widget_bg), 18));
        list.setClipToOutline(true);
        JSONObject kinds = labels == null ? null : labels.optJSONObject("kinds");
        for (int i = 0; i < WidgetContent.KINDS.length; i++) {
            if (i > 0) {
                View line = new View(this);
                line.setBackgroundColor(getColor(R.color.widget_line));
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1);
                lp.setMarginStart(dp(52));
                list.addView(line, lp);
            }
            list.addView(row(WidgetContent.KINDS[i], word(kinds, WidgetContent.KINDS[i], KIND_WORDS[i])));
        }
        col.addView(list, below(12));

        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(col);

        Button done = new Button(this, null, 0);
        done.setText(word(labels, "done", R.string.widget_done));
        done.setGravity(Gravity.CENTER);
        done.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        done.setTypeface(Typeface.DEFAULT_BOLD);
        done.setTextColor(ink());
        done.setMinHeight(dp(50));
        done.setBackground(pressable(round(accent, 25), ink()));
        done.setFocusable(true);   // no button style to do it, and before Android 8 a click listener does not
        done.setOnClickListener(v -> save());

        // The button stays in reach under the list where a small or turned screen has to scroll it.
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(dp(16), dp(16), dp(16), dp(16));
        page.addView(done, lp);
        setContentView(page);
        show();

        // The dialog theme wraps its content, and short words made a narrow column with the labels
        // cut short (#981): most of the screen, up to a comfortable width.
        int screen = getResources().getDisplayMetrics().widthPixels;
        getWindow().setLayout(Math.min(Math.round(screen * 0.92f), dp(440)), ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString(FIRST, first);
        out.putString(SECOND, second);
        out.putBoolean(BESIDE, beside);
    }

    /** The preview, the switch and the ticks as the picks stand. */
    private void show() {
        int onCard = OpenGymWidgetProvider.readableOn(accent, getColor(R.color.widget_bg));
        preview.removeAllViews();
        // The shape it has now; wide while the second thing is picked, which shows nowhere else.
        OpenGymWidgetProvider.Shape as = beside ? OpenGymWidgetProvider.Shape.WIDE : shape;
        View drawn = OpenGymWidgetProvider.blocks(this, widgetId, as, first, second, snap, onCard).apply(this, preview);
        still(drawn);
        preview.addView(drawn, new FrameLayout.LayoutParams(
                as == OpenGymWidgetProvider.Shape.WIDE ? ViewGroup.LayoutParams.MATCH_PARENT : dp(170),
                as == OpenGymWidgetProvider.Shape.ROW ? dp(64) : ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        if (shape != OpenGymWidgetProvider.Shape.WIDE) wideOnly.setVisibility(beside ? View.VISIBLE : View.INVISIBLE);
        mark(tabFirst, !beside);
        mark(tabSecond, beside);
        String picked = beside ? second : first;
        for (int i = 0; i < list.getChildCount(); i++) {
            View r = list.getChildAt(i);
            if (!(r.getTag() instanceof String)) continue;
            boolean on = picked.equals(r.getTag());
            r.setSelected(on);
            ((LinearLayout) r).getChildAt(2).setVisibility(on ? View.VISIBLE : View.INVISIBLE);
        }
    }

    /** The placed widget's shape. Upright, a launcher gives it its least width and its most height. */
    private OpenGymWidgetProvider.Shape placedShape() {
        Bundle o = AppWidgetManager.getInstance(this).getAppWidgetOptions(widgetId);
        int w = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int h = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        return OpenGymWidgetProvider.shapeFor(w, h);
    }

    /** A picture of the widget: a tap on it, TalkBack's too, does not open the app as the widget's own does. */
    private static void still(View v) {
        v.setOnClickListener(null);
        v.setClickable(false);
        if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) still(((ViewGroup) v).getChildAt(i));
    }

    private void mark(TextView tab, boolean on) {
        tab.setSelected(on);
        tab.setBackground(ringed(on ? getColor(R.color.widget_raised) : Color.TRANSPARENT, 9));
        tab.setTextColor(getColor(on ? R.color.widget_text : R.color.widget_text_2));
    }

    private void save() {
        OpenGymWidgetProvider.prefs(this).edit()
                .putString(OpenGymWidgetProvider.kindKey(widgetId), first)
                .putString(OpenGymWidgetProvider.secondKey(widgetId), second)
                .apply();
        OpenGymWidgetProvider.draw(this, AppWidgetManager.getInstance(this), widgetId);
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId));
        finish();
    }

    private static String word(JSONObject words, String key) {
        String s = words == null ? null : words.optString(key, null);
        return s == null || s.isEmpty() ? null : s;
    }

    private String word(JSONObject words, String key, int fallback) {
        String s = word(words, key);
        return s == null ? getString(fallback) : s;
    }

    private static final int[] KIND_WORDS = {
        R.string.widget_kind_streak, R.string.widget_kind_weight, R.string.widget_kind_week,
        R.string.widget_kind_next, R.string.widget_kind_records, R.string.widget_kind_volume,
        R.string.widget_kind_challenges,
    };

    private TextView tab(String text, boolean forBeside) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setGravity(Gravity.CENTER);
        t.setMaxLines(2);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setMinHeight(dp(42));
        t.setPadding(dp(8), dp(4), dp(8), dp(4));
        t.setFocusable(true);
        t.setOnClickListener(v -> { beside = forBeside; show(); });
        return t;
    }

    /** One thing to show: its icon as the widget draws it, its name, and a tick when picked. */
    private View row(String kind, String text) {
        LinearLayout r = new LinearLayout(this);
        r.setTag(kind);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setMinimumHeight(dp(50));
        r.setPadding(dp(16), dp(6), dp(16), dp(6));
        r.setBackground(pressable(null, getColor(R.color.widget_text)));
        WidgetContent.Icon icon = WidgetContent.of(kind, new JSONObject(), "", "").icon;
        int onCard = OpenGymWidgetProvider.readableOn(accent, getColor(R.color.widget_bg));
        r.addView(icon(OpenGymWidgetProvider.iconRes(icon), icon == WidgetContent.Icon.FLAME ? getColor(R.color.widget_flame) : onCard));
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(getColor(R.color.widget_text));
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        lp.setMarginStart(dp(16));
        lp.setMarginEnd(dp(12));
        r.addView(t, lp);
        r.addView(icon(R.drawable.ic_widget_check, onCard));
        r.setContentDescription(text);
        r.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override
            public void onInitializeAccessibilityNodeInfo(View host, AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.setClassName(RadioButton.class.getName());
                info.setCheckable(true);
                info.setChecked(host.isSelected());
            }
        });
        r.setFocusable(true);
        r.setOnClickListener(v -> {
            if (beside) second = kind; else first = kind;
            show();
        });
        return r;
    }

    private ImageView icon(int res, int tint) {
        ImageView v = new ImageView(this);
        v.setImageResource(res);
        v.setColorFilter(tint);
        v.setLayoutParams(new LinearLayout.LayoutParams(dp(20), dp(20)));
        return v;
    }

    /** What reads on the accent: the app's own ink for it, or black or white by its brightness. */
    private int ink() {
        String hex = word(snap, "ink");
        if (hex != null && hex.matches("#[0-9a-fA-F]{6}")) return Color.parseColor(hex);
        return OpenGymWidgetProvider.contrast(accent, Color.BLACK) >= OpenGymWidgetProvider.contrast(accent, Color.WHITE) ? Color.BLACK : Color.WHITE;
    }

    private GradientDrawable round(int color, int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        return d;
    }

    /** A fill that takes a ring while the keyboard or a D-pad is on it, in the text colour: an accent can be as dark as the fill. */
    private Drawable ringed(int color, int radius) {
        GradientDrawable focused = round(color, radius);
        focused.setStroke(dp(2), getColor(R.color.widget_text));
        StateListDrawable d = new StateListDrawable();
        d.addState(new int[]{android.R.attr.state_focused}, focused);
        d.addState(new int[0], round(color, radius));
        return d;
    }

    private static Drawable pressable(Drawable content, int over) {
        return new RippleDrawable(ColorStateList.valueOf((over & 0xFFFFFF) | 0x24000000), content, content == null ? new ColorDrawable(Color.WHITE) : null);
    }

    private LinearLayout.LayoutParams below(int gap) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(gap);
        return lp;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
