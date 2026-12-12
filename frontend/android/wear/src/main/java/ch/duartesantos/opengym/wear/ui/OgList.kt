package ch.duartesantos.opengym.wear.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.wear.compose.foundation.lazy.TransformingLazyColumn
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnState
import androidx.wear.compose.foundation.rotary.RotaryScrollableDefaults
import androidx.wear.compose.material3.ScreenScaffold
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection

/**
 * Every scrolling list on the watch (Google Play's Wear App Quality review, 2026-12-05 and 2026-12-11):
 * - a scroll indicator at the edge while it scrolls (ScreenScaffold draws the Material one);
 * - on a round screen every row is measured against the circle where it stands (RoundFit) and drawn
 *   smaller until its corners are inside it, so no button corner runs into the bezel at any font size
 *   or screen size. The Material spec alone shrank rows only inside its transition band: a full-width
 *   "Discard workout" at rest above the bottom padding kept its full width, corners cut (review 12-11);
 * - a row reaching the clock fades out before it gets there, and a black band sits under the clock
 *   while the list is scrolled: nothing is ever drawn under the time ("All synced" was, review 12-11).
 * The bottom padding is a share of the screen (RoundFit.bottomPad), so the last row rests where the
 * circle is wide enough for it, above the page dots.
 */
@Composable
fun OgList(
    state: TransformingLazyColumnState,
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues,
    horizontalAlignment: Alignment.Horizontal = Alignment.CenterHorizontally,
    verticalArrangement: Arrangement.Vertical,
    // The check-in's crown picks an answer: the list does not take it.
    crownScrolls: Boolean = true,
    content: OgListScope.() -> Unit,
) {
    val round = LocalRound.current
    val density = LocalDensity.current
    // The clock's height grows with the text size (OgTimeText caps it at 1.1x).
    val clockBand = with(density) { (ClockBand * density.fontScale.coerceIn(1f, 1.1f)).toPx() }
    val fit = remember(round, clockBand, density.density) {
        FitSpec(round = round, clockBand = clockBand, fade = with(density) { ClockFade.toPx() },
            margin = with(density) { EdgeMargin.toPx() }, corner = with(density) { RowCorner.toPx() }, dotsBand = with(density) { DotsBand.toPx() },
            slice = with(density) { Og.Tap.toPx() })
    }
    // The first row starts below the clock, the last rests where the circle is wide enough for it.
    val ld = LocalLayoutDirection.current
    val screenH = LocalConfiguration.current.screenHeightDp.toFloat()
    val padding = PaddingValues(
        start = contentPadding.calculateStartPadding(ld), end = contentPadding.calculateEndPadding(ld),
        top = maxOf(contentPadding.calculateTopPadding(), with(density) { clockBand.toDp() } + 4.dp),
        bottom = RoundFit.bottomPad(screenH, round, contentPadding.calculateBottomPadding().value).dp
            .coerceAtLeast(contentPadding.calculateBottomPadding()),
    )
    ScreenScaffold(scrollState = state) { _ ->
        TransformingLazyColumn(
            state = state, modifier = modifier,
            contentPadding = padding,
            rotaryScrollableBehavior = if (crownScrolls) RotaryScrollableDefaults.behavior(state) else null,
            horizontalAlignment = horizontalAlignment, verticalArrangement = verticalArrangement,
        ) { OgListScope(this, fit).content() }
        // Scrolled: black under the clock, then a short fade, so no row is ever drawn under the time.
        // Scrolled means the first row has left its place under the top padding (canScrollBackward was
        // already true at rest on the start screen, and the band darkened "Push day").
        val scrolled by remember {
            derivedStateOf {
                val info = state.layoutInfo
                info.visibleItems.firstOrNull()?.let { it.index > 0 || it.offset < info.beforeContentPadding - 2 } ?: false
            }
        }
        if (scrolled) Box(
            Modifier.fillMaxWidth().height(with(density) { clockBand.toDp() } + ClockFade)
                .background(Brush.verticalGradient(0.7f to Color.Black, 1f to Color.Transparent)),
        )
    }
}

/** How far down the clock reaches at the normal text size: rows fade out above this line. */
private val ClockBand = 32.dp
/** The page dots along the bottom edge. */
private val DotsBand = 20.dp
/** A row fades over this distance as its top reaches the clock. */
private val ClockFade = 14.dp
/** Room left between a row's corner and the screen edge. */
internal val EdgeMargin = 4.dp
/** The rows' corner radius (Og.Radius and the 12 dp cards): the corner's curve may come closer to the edge. */
internal val RowCorner = 12.dp

class FitSpec(val round: Boolean, val clockBand: Float, val fade: Float, val margin: Float, val corner: Float, val dotsBand: Float, val slice: Float)

/** item and items as TransformingLazyColumn has them, each row fitted to the round edge. */
class OgListScope(private val scope: TransformingLazyColumnScope, private val fit: FitSpec) {
    fun item(key: Any? = null, content: @Composable TransformingLazyColumnItemScope.() -> Unit) =
        scope.item(key) { Fit(fit) { content() } }

    fun <T> items(list: List<T>, key: ((T) -> Any)? = null, content: @Composable TransformingLazyColumnItemScope.(T) -> Unit) =
        scope.items(list.size, if (key == null) null else { i -> key(list[i]) }) { i -> Fit(fit) { content(list[i]) } }
}

@Composable
private fun TransformingLazyColumnItemScope.Fit(fit: FitSpec, content: @Composable () -> Unit) {
    val conf = LocalConfiguration.current
    val density = LocalDensity.current
    val screenW = with(density) { conf.screenWidthDp.dp.toPx() }
    val screenH = with(density) { conf.screenHeightDp.dp.toPx() }
    Box(
        Modifier.graphicsLayer {
            val p = scrollProgress
            if (p.isUnspecified) return@graphicsLayer
            val top = p.topOffsetFraction * screenH
            val bottom = p.bottomOffsetFraction * screenH
            // A tall row (a paragraph, a card) fades by its nearest 48 dp, not its far edge: a six-line text
            // reaching past the bottom stayed invisible while most of it was in view. What of it runs
            // under the clock is behind the black band there.
            alpha = minOf(
                RoundFit.alpha(maxOf(top, bottom - fit.slice), fit.clockBand, fit.fade),
                RoundFit.alphaBottom(minOf(bottom, top + fit.slice), screenH, fit.dotsBand, fit.fade * 2),
            )
            if (fit.round) {
                val s = RoundFit.scale(screenW, screenH, top, bottom, size.width, fit.corner, fit.margin)
                scaleX = s; scaleY = s
            }
        },
        contentAlignment = Alignment.Center,
    ) { content() }
}

/**
 * Where a row may stand on a round screen. Pure geometry, unit-tested (RoundFitTest): pixels in, a
 * scale and an alpha out.
 */
object RoundFit {
    /** The bottom padding of a list: its last row rests where the circle is wide enough for it, above the page dots. */
    fun bottomPad(screenHeightDp: Float, round: Boolean, square: Float): Float = if (round) screenHeightDp * 0.25f else square

    /**
     * The largest scale (0.6 to 1, around the row's centre) at which a row of the given width, standing
     * from [top] to [bottom] on a round screen of [w] x [h], has its corners at least [margin] inside
     * the circle. A row partly off the screen (scrolling in or out) is not shrunk further than 0.6.
     */
    fun scale(w: Float, h: Float, top: Float, bottom: Float, width: Float, corner: Float, margin: Float): Float =
        scale(w, h, (w - width) / 2f, top, (w + width) / 2f, bottom, corner, margin)

    /** The same for a box anywhere on the screen, [left] to [right]: scaled around its own centre. */
    fun scale(w: Float, h: Float, left: Float, top: Float, right: Float, bottom: Float, corner: Float, margin: Float): Float {
        if (right <= left || bottom <= top) return 1f
        val r = minOf(w, h) / 2f - margin
        val dx = kotlin.math.abs((left + right) / 2f - w / 2f)
        val dy = kotlin.math.abs((top + bottom) / 2f - h / 2f)
        val hw = (right - left) / 2f
        val hh = (bottom - top) / 2f
        val rc = minOf(corner, hw, hh)
        fun fits(s: Float): Boolean {
            val x = dx + s * (hw - rc)
            val y = dy + s * (hh - rc)
            return kotlin.math.sqrt(x * x + y * y) + s * rc <= r
        }
        if (fits(1f)) return 1f
        if (!fits(MIN_SCALE)) return MIN_SCALE
        var lo = MIN_SCALE; var hi = 1f
        repeat(12) { val mid = (lo + hi) / 2f; if (fits(mid)) lo = mid else hi = mid }
        return lo
    }

    /**
     * A row coming in at the bottom fades in over [fade] past the page dots' band, so a row half in view
     * never sits on the dots ("Open Media Controls" did on a small watch at a large font).
     */
    fun alphaBottom(bottom: Float, h: Float, band: Float, fade: Float): Float =
        (((h - band) - bottom) / fade + 1f).coerceIn(0f, 1f)

    /** A row is fully drawn while its top is below the clock, gone once it is [fade] into it. */
    fun alpha(top: Float, clockBand: Float, fade: Float): Float =
        ((top - (clockBand - fade)) / fade).coerceIn(0f, 1f)

    const val MIN_SCALE = 0.6f
}

/**
 * A fixed (not scrolling) element on a round screen, drawn smaller around its centre until its
 * corners are inside the circle: the set page's ‹ Done › row, Stop, the rest's buttons, a question's
 * answers. Measured where it stands, so it holds at every screen size and font size (Google Play's
 * "Watch shapes" review 2026-12-11: the bottom row's outer corners ran into the bezel on a small
 * watch at a large font). A square screen, or an element that already fits, is drawn as it is.
 */
@Composable
fun Modifier.insideCircle(corner: androidx.compose.ui.unit.Dp = RowCorner): Modifier {
    if (!LocalRound.current) return this
    val conf = LocalConfiguration.current
    val density = LocalDensity.current
    val w = with(density) { conf.screenWidthDp.dp.toPx() }
    val h = with(density) { conf.screenHeightDp.dp.toPx() }
    val rc = with(density) { corner.toPx() }
    val margin = with(density) { EdgeMargin.toPx() }
    val box = remember { androidx.compose.runtime.mutableStateOf<androidx.compose.ui.geometry.Rect?>(null) }
    return this
        .onGloballyPositioned { box.value = it.boundsInWindow() }
        .graphicsLayer {
            val b = box.value ?: return@graphicsLayer
            val s = RoundFit.scale(w, h, b.left, b.top, b.right, b.bottom, rc, margin)
            scaleX = s; scaleY = s
        }
}

/**
 * Where the first line of a fixed screen starts on a round watch: under the clock, which reaches
 * lower at its ends on a small watch and at a large font (the set page's "Bench Press" ran into the
 * time's arc on a 192 dp watch at the largest font, review 2026-12-11). 26 dp on a 1.4" watch at the
 * normal size, as before.
 */
@Composable
fun clockTop(): androidx.compose.ui.unit.Dp {
    val small = LocalConfiguration.current.screenWidthDp < 210
    val fs = LocalDensity.current.fontScale.coerceIn(1f, 1.3f)
    return 26.dp + (if (small) 4.dp else 0.dp) + 30.dp * (fs - 1f)
}
