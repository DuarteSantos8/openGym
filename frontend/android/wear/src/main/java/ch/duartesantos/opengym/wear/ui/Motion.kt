package ch.duartesantos.opengym.wear.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.Text
import ch.duartesantos.opengym.wear.Countdown
import ch.duartesantos.opengym.wear.R
import ch.duartesantos.opengym.wear.RestMath
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/*
 * Motion on the wrist, calm and with a reason (a glance mid-set is a second long), as on the Apple
 * Watch (ios/App/Watch/Motion.swift):
 *
 *   screens   whole screens and the set page's set, rest and hold fade into each other, ease-out
 *             0.2 s, instead of cutting
 *   ‹ ›       the set's lines come in 12 dp from the side you went to while they fade in; the
 *             arrows and the button stay still under the thumb
 *   3-2-1     a ring that drains smoothly, each number springs in and the last one swells away,
 *             then Go! in the full ring for a moment while the workout starts under it
 *
 * Remove animations (Android's reduce motion): no slides, no springs, no scaling, only short
 * fades. Always On: nothing moves.
 */
object Motion {
    fun fade(reduce: Boolean, ambient: Boolean): ContentTransform {
        if (ambient) return EnterTransition.None togetherWith ExitTransition.None
        val ms = if (reduce) 150 else 200
        return fadeIn(tween(ms, easing = FastOutSlowInEasing)) togetherWith fadeOut(tween(ms))
    }

    /** The set's lines after ‹ (-1) or › (+1): in from that side, or just a fade. */
    fun nudge(direction: Int, reduce: Boolean, ambient: Boolean): ContentTransform {
        if (ambient) return EnterTransition.None togetherWith ExitTransition.None
        if (reduce) return fadeIn(tween(150)) togetherWith fadeOut(tween(100))
        return (slideInHorizontally(tween(200)) { full -> (full * 0.06f * direction).toInt() } + fadeIn(tween(200))) togetherWith ExitTransition.None
    }
}

/**
 * The 3-2-1 before a workout started here (or before a hold that starts by itself). A tap starts
 * at once; the small button cancels (nothing starts, nothing is logged).
 */
@Composable
fun CountdownView(from: Long, label: String, onTap: () -> Unit, onCancel: () -> Unit) {
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val reduce = LocalReduceMotion.current
    val end = from + Countdown.SECONDS * 1000L
    // Drain the ring purely in the draw phase (0 recompositions per frame), paused in Always On.
    val progress = remember(from) { Animatable(RestMath.left(from, end, System.currentTimeMillis())) }
    LaunchedEffect(from, dim) {
        val leftMs = (end - System.currentTimeMillis()).coerceAtLeast(0L)
        progress.snapTo(RestMath.left(from, end, System.currentTimeMillis()))
        if (!dim && leftMs > 0L) {
            withContext(RealTimeScale) {
                progress.animateTo(0f, tween(leftMs.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(), easing = LinearEasing))
            }
        }
    }
    val n by produceState(maxOf(1, Countdown.number(System.currentTimeMillis() - from)), from, dim) {
        if (dim) return@produceState
        value = maxOf(1, Countdown.number(System.currentTimeMillis() - from))
        while (value > 1) {
            val elapsed = (System.currentTimeMillis() - from).coerceAtLeast(0L)
            delay(1000L - (elapsed % 1000L))
            value = maxOf(1, Countdown.number(System.currentTimeMillis() - from))
        }
    }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Box(
            Modifier.fillMaxSize().padding(6.dp).combinedClickable(role = Role.Button, onClick = onTap)
                .semantics { contentDescription = "$label, $n" },
            contentAlignment = Alignment.Center,
        ) {
            Ring({ progress.value }, a.accent.copy(alpha = if (dim) 0.6f else 1f), Modifier.fillMaxSize())
            AnimatedContent(n, transitionSpec = {
                if (dim) EnterTransition.None togetherWith ExitTransition.None
                else if (reduce) fadeIn(tween(150)) togetherWith fadeOut(tween(150))
                else (scaleIn(spring(dampingRatio = 0.75f, stiffness = Spring.StiffnessMediumLow), initialScale = 0.6f) + fadeIn()) togetherWith
                    (scaleOut(tween(250), targetScale = 1.35f) + fadeOut(tween(250)))
            }, label = "count") { k ->
                Text("$k", style = Og.Number, fontSize = 64.sp, fontWeight = FontWeight.Bold, color = a.accent)
            }
        }
        Box(Modifier.fillMaxSize().padding(bottom = 14.dp), contentAlignment = Alignment.BottomCenter) {
            EdgeButton(stringResource(R.string.cancel), glyph = G.CLOSE, size = 36.dp, onClick = onCancel)
        }
    }
}

/** Go! in the full ring, for a moment as the workout (or a hold) starts under it. */
@Composable
fun GoView() {
    val a = LocalAccent.current
    val reduce = LocalReduceMotion.current
    val dim = LocalAmbient.current
    val grow = remember { Animatable(if (reduce || dim) 1f else 0.7f) }
    LaunchedEffect(Unit) { if (!reduce && !dim) grow.animateTo(1f, spring(dampingRatio = 0.65f, stiffness = Spring.StiffnessMedium)) }
    Box(Modifier.fillMaxSize().background(Og.Bg).semantics { contentDescription = "" }, contentAlignment = Alignment.Center) {
        Ring(1f, a.accent, Modifier.fillMaxSize().padding(10.dp))
        // One line that shrinks to the ring (watch-wear verification: "Пошёл!" ran over itself on a 192 dp watch).
        Box(Modifier.padding(horizontal = 26.dp).scale(grow.value), contentAlignment = Alignment.Center) {
            FitText(stringResource(R.string.go), a.accent, 50.sp, FontWeight.Black)
        }
    }
}
