package ch.duartesantos.opengym.wear.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.Text
import ch.duartesantos.opengym.wear.CircuitStep
import ch.duartesantos.opengym.wear.ClockPlan
import ch.duartesantos.opengym.wear.Intervals
import ch.duartesantos.opengym.wear.R
import ch.duartesantos.opengym.wear.WearStore

/** The rest's blue (the system's own, dark) for the interval clock's rests: the theme has none. */
private val RestBlue = Color(0xFF0A84FF)

/**
 * The interval screen: the phone's interval clock (HIIT intervals, EMOM, AMRAP, a circuit) as the set
 * page shows it while it runs, the Apple Watch's IntervalView. The step's word, Get ready (orange), Work
 * (the accent) or Rest (blue), the time left big in its colour with a bar draining under it, the clock's
 * pause, Skip (and Done for an open station, which has no clock), and under them the round, the
 * exercise and what comes next. The phone runs the clock and logs each work: the buttons only tell it
 * (Intervals.act). Always On: the time stays, the buttons go.
 */
@Composable
fun IntervalView(step: CircuitStep) {
    val s by WearStore.state.collectAsState()
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val round = LocalRound.current
    val now = rememberNow()
    val w = s.workout ?: return
    val e = w.entries.getOrNull(step.i)
    val paused = step.paused == true
    val color = when {
        paused -> Og.Label2
        step.k == "prep" -> Og.Orange
        step.k == "rest" -> RestBlue
        else -> a.accent
    }
    // Always On: grey, not a big lit colour (burn-in, battery), as on the rest.
    val ink = if (dim) Og.Text.copy(alpha = 0.75f) else color
    val word = stringResource(when {
        paused -> R.string.paused
        step.k == "prep" -> R.string.get_ready
        step.k == "rest" -> R.string.rest
        else -> R.string.work
    })
    val off = WearStore.clockOff()
    val left = Intervals.leftSec(step, now, off)
    val end = Intervals.endsAt(step, off)
    val roundLine = step.n?.takeIf { it > 0 }?.let { stringResource(R.string.round_of, step.r, it) } ?: stringResource(R.string.round_n, step.r)
    // Done where the phone ends the work with it (Intervals.offersDone); an open station (reps, no
    // clock) shows its reps where the time would be.
    val open = Intervals.offersDone(step)
    // (the target the phone's player has, its +/- included: what Done logs; an older phone's: the set's)
    val reps = (step.reps ?: e?.sets?.getOrNull(WearStore.setIndex(step.i) ?: -1)?.r)?.takeIf { it > 0 }
    val big = when {
        left != null -> clock(kotlin.math.ceil(left).toLong())
        reps != null -> "× " + fmt(reps)
        else -> ""
    }
    val side = step.side?.let { " · " + stringResource(if (it == "L") R.string.left else R.string.right) } ?: ""
    val name = (e?.name ?: "") + side
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Round watches lose their corners: the footer keeps one line below this height (RestView's measure).
        val roomy = maxHeight.value >= (if (round) 260 else 200)
        Column(Modifier.fillMaxSize().padding(start = if (round) 20.dp else 6.dp, end = if (round) 20.dp else 6.dp, top = if (round) 28.dp else 22.dp, bottom = if (round) 26.dp else 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(word, color = ink, fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            // The time left, the screen's one number, as big as the room the rest leaves (RestView's rule).
            BoxWithConstraints(Modifier.fillMaxWidth().weight(1f).heightIn(min = Og.Tap), contentAlignment = Alignment.Center) {
                val px = minOf(maxHeight.value / 1.1f, maxWidth.value / (big.length.coerceAtLeast(4) * 0.62f)).coerceIn(28f, 76f)
                Text(big, style = Og.Number, fontSize = with(LocalDensity.current) { px.dp.toSp() }, maxLines = 1, fontWeight = FontWeight.SemiBold,
                    color = ink, modifier = Modifier.semantics { contentDescription = "$word $big" })
            }
            val totalMs = ((step.total ?: 0.0) * 1000).toLong()
            if (end != null && !paused && totalMs > 0) TimeBar(end - totalMs, end, color, Modifier.padding(horizontal = 8.dp))
            // The clock's pause, then Done (Intervals.offersDone) and Skip. Always On hides them but keeps their place.
            Row(Modifier.fillMaxWidth().alpha(if (dim) 0f else 1f), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                EdgeButton(stringResource(if (paused) R.string.resume else R.string.pause), glyph = if (paused) G.PLAY else G.PAUSE, size = 40.dp, enabled = !dim) {
                    WearStore.intervalAct(if (paused) "resume" else "pause", step)
                }
                if (open) PrimaryButton(stringResource(R.string.done), Modifier.weight(1f).height(40.dp), icon = G.CHECK, iconWhenTight = true, enabled = !dim && !paused) {
                    WearStore.intervalAct("done", step)
                }
                RowButton(stringResource(R.string.skip), Modifier.weight(1f).height(40.dp), icon = G.NEXT, iconWhenTight = true, enabled = !dim && !paused) {
                    WearStore.intervalAct("skip", step)
                }
            }
            if (roomy) {
                // Work: its round, the exercise, the rest after it. Get ready and a rest: up next, its round and length.
                Text(if (step.k == "work") roundLine else stringResource(R.string.up_next), color = ink, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(name, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val detail = if (step.k == "work") step.rest?.takeIf { it > 0 && step.last != true }?.let {
                    stringResource(R.string.then) + ": " + stringResource(R.string.rest) + " " + clock(it.toLong())
                } else roundLine + (step.sec?.takeIf { it > 0 }?.let { " · " + clock(it.toLong()) } ?: "")
                detail?.let { Quiet(it, 12.sp, lines = 1) }
            } else {
                // A 40/41 mm watch: one line, the exercise (on now, or up next) and its round.
                Quiet("$name · $roundLine", 12.sp, lines = 1)
            }
        }
    }
}

/**
 * The ready page: an exercise of the phone's interval clock before it runs, the phone's "Ready when you
 * are" (the Apple Watch's ReadyClockView). The group's name in the accent, the exercise, the plan and
 * how long the clock runs, and Start the clock, which starts the phone's clock (Intervals.start); the
 * interval screen takes over when it runs. It takes the set page's place: such an exercise is never a
 * hold of the watch's own. The phone asleep or away: "Waiting for the phone…" and, in the accent, what
 * to do about it, for as long as the phone would still take the tap (Intervals.WAIT_MS).
 */
@Composable
fun ReadyClockView(plan: ClockPlan, asked: Long?) {
    val near by WearStore.phoneNear.collectAsState()
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val round = LocalRound.current
    val now = rememberNow()
    val waiting = Intervals.waiting(asked, now, near)
    val starting = !waiting && Intervals.starting(asked, now)
    val e = WearStore.entry()
    val accentInk = if (dim) Og.Text.copy(alpha = 0.75f) else a.accent
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val roomy = maxHeight.value >= (if (round) 260 else 200)
        Column(Modifier.fillMaxSize().padding(start = if (round) 22.dp else 8.dp, end = if (round) 22.dp else 8.dp, top = 26.dp, bottom = if (round) 24.dp else 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(plan.title, color = accentInk, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(e?.name ?: "", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
                maxLines = if (roomy) 2 else 1, overflow = TextOverflow.Ellipsis)
            Quiet(plan.plan, 12.sp, lines = 1)
            plan.time?.let { Quiet(it, 12.sp, lines = 1) }
            Spacer(Modifier.weight(1f))
            if (waiting) {
                Box(Modifier.fillMaxWidth().heightIn(min = Og.Tap).border(1.5.dp, Og.Text.copy(alpha = 0.45f), CircleShape), contentAlignment = Alignment.Center) {
                    Quiet(stringResource(R.string.clock_waiting), 13.sp, lines = 1)
                }
                Text(stringResource(R.string.clock_open_phone), color = accentInk, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
            } else if (!dim) {
                // Pressed a moment ago: the phone is starting it, a second tap would only say so again.
                PrimaryButton(stringResource(R.string.start_clock), Modifier.fillMaxWidth(), icon = G.PLAY, iconWhenTight = true, enabled = !starting) {
                    WearStore.startClock()
                }
            } else Spacer(Modifier.height(Og.Tap))
        }
    }
}
