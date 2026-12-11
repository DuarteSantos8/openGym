package ch.duartesantos.opengym.wear.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.scaleIn
import ch.duartesantos.opengym.wear.RestMath
import ch.duartesantos.opengym.wear.Stills
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.draw.alpha
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.Image
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.wear.compose.foundation.pager.PagerDefaults
import androidx.wear.compose.foundation.pager.VerticalPager
import androidx.wear.compose.material3.VerticalPageIndicator
import androidx.wear.compose.material3.VerticalPagerScaffold
import ch.duartesantos.opengym.wear.Metrics
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import android.app.Activity
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import android.view.HapticFeedbackConstants
import androidx.wear.compose.foundation.CurvedDirection
import androidx.wear.compose.foundation.CurvedLayout
import androidx.wear.compose.foundation.curvedComposable
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberTransformingLazyColumnState
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.wear.compose.material3.HorizontalPageIndicator
import androidx.wear.compose.material3.HorizontalPagerScaffold
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TimeText
import androidx.wear.compose.material3.curvedText
import androidx.wear.compose.material3.timeTextCurvedText
import androidx.wear.compose.material3.timeTextSeparator
import ch.duartesantos.opengym.wear.BuildConfig
import ch.duartesantos.opengym.wear.Effort
import ch.duartesantos.opengym.wear.SetMenu
import ch.duartesantos.opengym.wear.Entry
import ch.duartesantos.opengym.wear.Fix
import ch.duartesantos.opengym.wear.Keypad
import ch.duartesantos.opengym.wear.Overview
import ch.duartesantos.opengym.wear.Page
import ch.duartesantos.opengym.wear.MediaControls
import ch.duartesantos.opengym.wear.PhoneLink
import ch.duartesantos.opengym.wear.Plan
import ch.duartesantos.opengym.wear.R
import ch.duartesantos.opengym.wear.ReadySession
import ch.duartesantos.opengym.wear.Rest
import ch.duartesantos.opengym.wear.SessionCore
import ch.duartesantos.opengym.wear.SetNav
import ch.duartesantos.opengym.wear.SetRef
import ch.duartesantos.opengym.wear.SyncState
import ch.duartesantos.opengym.wear.TopLine
import ch.duartesantos.opengym.wear.TouchLock
import ch.duartesantos.opengym.wear.HeldRemoval
import ch.duartesantos.opengym.wear.WearStore
import ch.duartesantos.opengym.wear.WeighIn
import ch.duartesantos.opengym.wear.DailyForm
import ch.duartesantos.opengym.wear.RoundEdge
import ch.duartesantos.opengym.wear.TitleFit
import ch.duartesantos.opengym.wear.WorkoutSummary
import ch.duartesantos.opengym.wear.nextSetNumbers
import ch.duartesantos.opengym.wear.nudge

/* ---------- the app: one screen at a time, fading into each other ---------- */

private enum class Screen { COUNT, CHECKIN, WEIGH, SUMMARY, START, IDLE, SESSION }

/** On a round screen the clock and heart rate curve down the sides: a title at the top keeps this far in. */
private val TitleInset = 20.dp
/** Where a list's first line starts on a round screen: under the curved clock, not beside it. */
private val ListTop = 40.dp

@Composable
fun WearApp(onWorkoutShown: () -> Unit = {}) {
    val s by WearStore.state.collectAsState()
    val summary by WearStore.summary.collectAsState()
    val countIn by WearStore.countIn.collectAsState()
    val weighIn by WearStore.weighInFor.collectAsState()
    val checkin by WearStore.checkinFor.collectAsState()
    val askDone by WearStore.askDone.collectAsState()
    val goAt by WearStore.goAt.collectAsState()
    val ambient = LocalAmbient.current
    val reduce = LocalReduceMotion.current
    val w = s.workout
    LaunchedEffect(w?.id) { if (w != null) onWorkoutShown() }
    // Wrist down on the Overview or the music: the set is what the next glance is for.
    LaunchedEffect(ambient) {
        if (ambient && WearStore.page.value.let { it == Page.OVERVIEW || it == Page.MEDIA }) WearStore.page.value = Page.SET
    }
    val screen = when {
        countIn != null -> Screen.COUNT
        checkin != null -> Screen.CHECKIN
        weighIn != null -> Screen.WEIGH
        summary != null -> Screen.SUMMARY
        w == null -> Screen.START
        askDone -> Screen.IDLE
        else -> Screen.SESSION
    }
    Box(Modifier.fillMaxSize().background(Og.Bg)) {
        AnimatedContent(screen, transitionSpec = { Motion.fade(reduce, ambient) }, label = "screen") { sc ->
            when (sc) {
                Screen.COUNT -> countIn?.let { c ->
                    CountdownView(c.from, stringResource(R.string.start_workout), onTap = { WearStore.startNow() }, onCancel = { WearStore.cancelCountIn() })
                }
                Screen.CHECKIN -> CheckinScreen()
                Screen.WEIGH -> WeighInScreen()
                Screen.SUMMARY -> summary?.let { SummaryScreen(it) }
                Screen.START -> StartScreen(s)
                Screen.IDLE -> IdlePrompt()
                Screen.SESSION -> SessionScreen()
            }
        }
        if (goAt != null) GoView()
    }
}

/** The clock at the top, with what belongs beside it: "Today", "Quick check-in", the sync pill and the heart rate. */
@Composable
fun OgTimeText() {
    val s by WearStore.state.collectAsState()
    val weighIn by WearStore.weighInFor.collectAsState()
    val summary by WearStore.summary.collectAsState()
    val hr by WearStore.heartRate.collectAsState()
    val sync = rememberSync()
    val accent = LocalAccent.current
    val ambient = LocalAmbient.current
    val today = stringResource(R.string.today)
    val checkIn = stringResource(R.string.quick_checkin)
    val saved = stringResource(R.string.saved)
    // "Still training?" has a title of two lines right under the clock: the clock alone there.
    val asking by WearStore.askDone.collectAsState()
    val checkin by WearStore.checkinFor.collectAsState()
    val running = s.workout != null && summary == null && weighIn == null && checkin == null && !asking
    // A 40/41 mm watch at a large text size has no arc left for a word before the clock.
    val tight = LocalConfiguration.current.screenWidthDp < 210 && LocalDensity.current.fontScale > 1.15f
    val lead = when {
        tight -> null
        weighIn != null -> checkIn
        s.workout == null && summary == null && s.ready?.today != null -> today
        // The medal's status, as the Apple Watch has it beside the clock; "Ended on your phone" is too long, the summary says it itself.
        summary?.endedOnPhone == false -> saved
        else -> null
    }?.takeIf { TopLine.leadFits(it, LocalConfiguration.current.screenWidthDp) }
    val showHr = running && hr != null && s.settings.show?.showHr != false
    // The 3-2-1 and Go! fill the round screen with their ring: no clock over it.
    val countIn by WearStore.countIn.collectAsState()
    val holdCount by WearStore.holdCountIn.collectAsState()
    val go by WearStore.goAt.collectAsState()
    val pg by WearStore.page.collectAsState()
    val menuOpen by WearStore.menuOpen.collectAsState()
    // the set menu is full screen: no clock over it
    if (countIn != null || go != null || (holdCount != null && pg == Page.SET) || (menuOpen && pg == Page.SET && WearStore.menuAvailable())) return
    // At the largest text sizes the curved line ran off its arc into the title below: it grows at most 10 %.
    val d = LocalDensity.current
    androidx.compose.runtime.CompositionLocalProvider(LocalDensity provides androidx.compose.ui.unit.Density(d.density, d.fontScale.coerceAtMost(1.1f))) {
    TimeText { time ->
        // A word too long for the arc leaves the check alone.
        if (summary != null) curvedComposable {
            // A workout ended on the phone gets a phone, as on the Apple Watch.
            val badge = if (summary?.endedOnPhone == true) G.PHONE else G.CHECK
            // Always On: a ring and a check, no lit fill.
            if (ambient) Box(Modifier.size(18.dp).border(1.5.dp, accent.accent.copy(alpha = 0.6f), CircleShape), contentAlignment = Alignment.Center) { Glyph(badge, accent.accent.copy(alpha = 0.6f), 10.dp) }
            else Box(Modifier.size(18.dp).clip(CircleShape).background(accent.accent), contentAlignment = Alignment.Center) { Glyph(badge, accent.on, 11.dp) }
        }
        if (lead != null) { curvedText(lead, color = if (summary != null) Og.Text else Og.Label2); timeTextSeparator() }
        timeTextCurvedText(time)
        val pill = running && sync.count > 0
        if (pill) { timeTextSeparator(); curvedComposable { SyncPill(sync) } }
        // Not both: time, pill and heart rate together ran down the arc into a long title ("45° Side
        // Bend" lost its last letter on a 1.4" watch). The pill stays, the Metrics page has the heart rate.
        if (showHr && !pill) {
            timeTextSeparator()
            curvedComposable {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Glyph(G.HEART, Og.Red, 9.dp); Spacer(Modifier.width(2.dp))
                    Text("$hr", color = Og.Red, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, style = Og.Number)
                }
            }
        }
    }
    }
}

@Composable
fun rememberSync(): SyncState {
    val n by PhoneLink.waitingSets.collectAsState()
    val near by WearStore.phoneNear.collectAsState()
    return SyncState.of(n, near)
}

/* ---------- the start screen ---------- */

@Composable
fun StartScreen(s: ch.duartesantos.opengym.wear.SessionState) {
    val list = rememberTransformingLazyColumnState()
    val file by WearStore.routines.collectAsState()
    val ready = Plan.merged(s.ready, s.routinesHash, file)
    val today = ready?.today
    val others = ready?.others.orEmpty()
    val sync = rememberSync()
    // The first snapshot swaps "Not synced yet" for the routines: start at the top, not mid-list.
    val empty = today == null && others.isEmpty()
    LaunchedEffect(empty) { if (!empty) list.scrollToItem(0) }
    val ctx = LocalContext.current
    // Idle, nothing else looks at the link: check it every 30 s while this screen is up (stops when it leaves).
    LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(30_000); PhoneLink.refreshNear(ctx) } }
    val near by WearStore.phoneNear.collectAsState()
    Box(Modifier.fillMaxSize()) {
    OgList(
        state = list, modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 30.dp + 16.dp * (LocalDensity.current.fontScale - 1f).coerceIn(0f, 0.5f), bottom = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (today == null && others.isEmpty()) {
            item { LogoMark() }
            item {
                Text(stringResource(if (!s.synced) R.string.not_synced else R.string.no_workout), fontWeight = FontWeight.SemiBold,
                    fontSize = 16.sp, textAlign = TextAlign.Center)
            }
            item { Quiet(stringResource(if (!s.synced) R.string.open_phone_once else R.string.start_on_phone), 12.sp, lines = 4) }
            // Every routine archived: say where they went.
            if (s.synced) item { Quiet(stringResource(R.string.archived_stay_on_phone), 12.sp, lines = 3) }
            item { VersionLine() }
            return@OgList
        }
        if (today != null) {
            item { TodayCard(today) }
        } else {
            item { Quiet(stringResource(R.string.rest_day), 13.sp) }
            others.firstOrNull()?.let { first ->
                item { PrimaryButton(stringResource(R.string.quick_start), Modifier.fillMaxWidth(), icon = G.PLAY) { WearStore.start(first) } }
            }
        }
        // A header is its own list item: two views in one item are drawn on top of each other here.
        others.forEachIndexed { i, r ->
            Plan.folderHeader(i, others)?.let { h ->
                item { Quiet(h, 12.sp, Modifier.fillMaxWidth().padding(start = 8.dp, top = 6.dp).semantics { heading() }, lines = 1, align = TextAlign.Start) }
            }
            item { RowButton(r.name, Modifier.fillMaxWidth(), center = false, icon = G.PLAY, tint = Og.Text) { WearStore.start(r) } }
        }
        item { Quiet(stringResource(R.string.archived_stay_on_phone), 12.sp, lines = 3) }
        // A workout finished here with the phone away: its sets are still on their way.
        item { SyncLine(sync, showSynced = false) }
        item { VersionLine() }
    }
    PhoneArc(near)
    }
}

/**
 * The phone along the bottom edge of the start screen, always: a green phone and "Phone connected"
 * while it is in reach, an amber crossed-out one and "Phone away" when not (words and shape, never
 * colour alone). Nothing moves. The workout's own sign is the sync pill by the clock, shown only when
 * sets wait. It sits in the list's 40 dp bottom padding.
 */
@Composable
fun PhoneArc(near: Boolean) {
    val color = if (near) Og.Green else Og.Orange // grey would read as off
    val word = stringResource(if (near) R.string.phone_connected else R.string.phone_gone)
    // The rows scroll under it: they fade into the black edge first, so the words never sit on a row.
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        Box(Modifier.fillMaxWidth().height(40.dp).background(Brush.verticalGradient(0f to Color.Transparent, 0.35f to Color.Black, 1f to Color.Black)))
    }
    CurvedLayout(Modifier.fillMaxSize(), anchor = 90f, angularDirection = CurvedDirection.Angular.Reversed) {
        curvedComposable { Glyph(if (near) G.PHONE else G.PHONE_OFF, color, 10.dp) }
        curvedComposable { Spacer(Modifier.width(3.dp)) }
        curvedText(word, maxSweepAngle = 100f, color = color, fontSize = 11.sp)
    }
}

/** Today's routine: its name big, how big it is, and one wide Start. */
@Composable
fun TodayCard(session: ReadySession) {
    val (exercises, sets) = Plan.size(session.entries)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(session.name, fontSize = 19.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, maxLines = 2,
            overflow = TextOverflow.Ellipsis, letterSpacing = (-0.3).sp)
        if (exercises > 0) {
            Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Stat(exercises, stringResource(R.string.exercises))
                Stat(sets, stringResource(R.string.sets))
            }
        }
        PrimaryButton(stringResource(R.string.start_workout), Modifier.fillMaxWidth().padding(top = 6.dp), icon = G.PLAY) { WearStore.start(session) }
    }
}

@Composable
private fun Stat(n: Int, label: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.semantics(mergeDescendants = true) {}) {
        Text("$n", style = Og.Number, fontSize = 19.sp)
        Quiet(label, 12.sp, lines = 1)
    }
}

/** The logo mark (assets/logo/opengym-mark.svg) in brand green, for a screen with nothing else to show. */
@Composable
fun LogoMark() {
    androidx.compose.foundation.Canvas(Modifier.size(60.dp, (60f * 174f / 352f).dp)) {
        val s = size.width / 352f
        val green = androidx.compose.ui.graphics.Color(0xFFA3E635)
        // x, y, width, height on the mark's own 352 x 174 grid: square corners, these exact proportions.
        for (r in arrayOf(floatArrayOf(0f, 73f, 352f, 28f), floatArrayOf(0f, 30f, 36f, 114f), floatArrayOf(51f, 0f, 47f, 174f),
                floatArrayOf(254f, 0f, 47f, 174f), floatArrayOf(316f, 30f, 36f, 114f))) {
            drawRect(green, androidx.compose.ui.geometry.Offset(r[0] * s, r[1] * s), androidx.compose.ui.geometry.Size(r[2] * s, r[3] * s))
        }
    }
}

/** "openGym 1.4.5 (10032)", small at the end of the start screen: which build is on the watch. */
@Composable
fun VersionLine() {
    // Last on the list, where the round screen is narrowest: centred, and two lines rather than past the bezel.
    Text("openGym ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})", color = Og.Label3, fontSize = 12.sp,
        textAlign = TextAlign.Center, maxLines = 2,
        modifier = Modifier.padding(top = 6.dp, start = 16.dp, end = 16.dp).semantics { contentDescription = "" })
}

/* ---------- the daily check-in ---------- */

/**
 * The daily check-in before a workout started here (#1535, the Apple Watch's CheckinView): sleep,
 * energy and soreness, one page each. A tap on 1 to 5 answers and goes on; the crown picks one too,
 * and Continue takes it. "Skip for today" starts the workout as planned, Cancel starts nothing.
 */
@Composable
fun CheckinScreen() {
    val step by WearStore.checkinStep.collectAsState()
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val keys = DailyForm.keys
    val i = step.coerceIn(0, keys.size - 1)
    val words = when (keys[i]) {
        "sleep" -> Triple(R.string.checkin_sleep, R.string.checkin_sleep_lo, R.string.checkin_sleep_hi)
        "energy" -> Triple(R.string.checkin_energy, R.string.checkin_energy_lo, R.string.checkin_energy_hi)
        else -> Triple(R.string.checkin_sore, R.string.checkin_sore_lo, R.string.checkin_sore_hi)
    }
    val label = stringResource(words.first)
    val lo = stringResource(words.second)
    val hi = stringResource(words.third)
    // The next question starts untouched: the crown's first notch goes from the middle.
    var picked by remember(step) { mutableStateOf<Int?>(null) }
    val focus = remember { FocusRequester() }
    val view = LocalView.current
    LaunchedEffect(Unit) { try { focus.requestFocus() } catch (_: Exception) {} }
    val list = rememberTransformingLazyColumnState()
    OgList(
        state = list, modifier = Modifier.fillMaxSize().crown(focus) { d ->
            picked = ((picked ?: 3) + d).coerceIn(1, 5)
            view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        },
        crownScrolls = false,
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 40.dp, bottom = 36.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        item {
            Text(stringResource(R.string.checkin_title), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
                maxLines = 2, modifier = Modifier.semantics { heading() })
        }
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = a.accent, maxLines = 1, modifier = Modifier.weight(1f))
                Text("${i + 1}/${keys.size}", fontSize = 12.sp, color = Og.Label2, style = Og.Number)
            }
        }
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (n in 1..5) {
                    val on = picked == n && !dim
                    val said = when (n) { 1 -> "1, $lo"; 5 -> "5, $hi"; else -> "$n" }
                    Box(
                        Modifier.weight(1f).height(34.dp).clip(CircleShape)
                            .background(if (on) a.accent else Color.Transparent)
                            .border(1.5.dp, a.accent, CircleShape)
                            .combinedClickable(role = Role.Button) { WearStore.answerCheckin(n) }
                            .semantics { contentDescription = said },
                        contentAlignment = Alignment.Center,
                    ) { Text("$n", color = if (on) a.on else Og.Text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, style = Og.Number) }
                }
            }
        }
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp).clearAndSetSemantics {}) {
                Quiet(lo, 11.sp, Modifier.weight(1f), align = TextAlign.Start)
                Spacer(Modifier.width(6.dp))
                Quiet(hi, 11.sp, Modifier.weight(1f), align = TextAlign.End)
            }
        }
        val p = picked
        if (p != null) item { PrimaryButton(stringResource(R.string.checkin_continue), Modifier.fillMaxWidth()) { WearStore.answerCheckin(p) } }
        item { RowButton(stringResource(R.string.checkin_skip), Modifier.fillMaxWidth()) { WearStore.finishCheckin(true) } }
        item {
            Text(stringResource(R.string.cancel), color = Og.Label2, fontSize = 13.sp,
                modifier = Modifier.heightIn(min = 40.dp).padding(top = 10.dp).combinedClickable(role = Role.Button) { WearStore.cancelCheckin() })
        }
    }
}

/* ---------- the weigh-in ---------- */

@Composable
fun WeighInScreen() {
    val bw by WearStore.bodyWeight.collectAsState()
    val s by WearStore.state.collectAsState()
    val dim = LocalAmbient.current
    val unit = s.unit
    var tenthOn by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val view = LocalView.current
    LaunchedEffect(Unit) { try { focus.requestFocus() } catch (_: Exception) {} }
    val (whole, tenth) = WeighIn.parts(bw)
    val list = rememberTransformingLazyColumnState()
    OgList(
        state = list, modifier = Modifier.fillMaxSize().crown(focus) { d ->
            val (wh, te) = WeighIn.parts(WearStore.bodyWeight.value)
            WearStore.bodyWeight.value = if (tenthOn) WeighIn.join(wh, (te + d).coerceIn(0, 9))
            else WeighIn.join((wh + d).coerceIn(WeighIn.minWhole(unit), WeighIn.maxWhole(unit)), te)
            view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        },
        crownScrolls = false,
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 40.dp, bottom = 36.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        item {
            val said = stringResource(R.string.body_weight)
            // A tenth up or down, as on the Apple Watch.
            val adjust = adjustActions { d ->
                WearStore.bodyWeight.value = WeighIn.stepTenths(WearStore.bodyWeight.value, d, unit)   // the crown's range (WeighIn.max)
            }
            Row(
                Modifier.fillMaxWidth().heightIn(min = 60.dp).clip(RoundedCornerShape(Og.Radius))
                    .background(if (dim) Color.Transparent else Og.Surface)
                    .border(if (dim) 1.dp else 0.dp, Og.Surface2, RoundedCornerShape(Og.Radius))
                    .semantics { contentDescription = said; stateDescription = "${"%.1f".format(bw)} $unit"; if (adjust != null) customActions = adjust },
                horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.Bottom,
            ) {
                Digits("$whole", !tenthOn, 36) { tenthOn = false }
                Text(".", style = Og.Number, fontSize = 36.sp, color = Og.Label2)
                Digits("$tenth", tenthOn, 29) { tenthOn = true }
                Text(" $unit", color = Og.Label2, fontSize = 13.sp, modifier = Modifier.padding(bottom = 10.dp))
            }
        }
        item { PrimaryButton(stringResource(R.string.save_and_start), Modifier.fillMaxWidth()) { WearStore.finishWeighIn(true) } }
        item { RowButton(stringResource(R.string.start_without_weighin), Modifier.fillMaxWidth()) { WearStore.finishWeighIn(false) } }
        item {
            Text(stringResource(R.string.cancel), color = Og.Label2, fontSize = 13.sp,
                modifier = Modifier.heightIn(min = 40.dp).padding(top = 10.dp).combinedClickable(role = Role.Button) { WearStore.cancelWeighIn() })
        }
    }
}

@Composable
private fun Digits(text: String, on: Boolean, size: Int, onClick: () -> Unit) {
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    Box(
        Modifier.heightIn(min = Og.Tap).clip(RoundedCornerShape(10.dp))
            .background(if (on && !dim) Og.Surface2 else Color.Transparent)
            .combinedClickable(role = Role.Button, onClick = onClick).padding(horizontal = 4.dp),
        contentAlignment = Alignment.BottomCenter,
    ) { Text(text, style = Og.Number, fontSize = size.sp, color = if (on) a.accent else Og.Text) }
}

/* ---------- the session: Overview ← Set → Metrics → Music ---------- */

@Composable
fun SessionScreen() {
    val page by WearStore.page.collectAsState()
    val ambient = LocalAmbient.current
    val reduce = LocalReduceMotion.current
    val pager = rememberPagerState(initialPage = page.ordinal) { Page.entries.size }
    LaunchedEffect(page) {
        if (pager.currentPage != page.ordinal) {
            if (ambient || reduce) pager.scrollToPage(page.ordinal) else pager.animateScrollToPage(page.ordinal)
        }
    }
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.collect { WearStore.page.value = Page.entries[it]; if (Page.entries[it] != Page.SET) WearStore.menuOpen.value = false }
    }
    // A page reached by code (a tap on the Overview) left the dots on the old page: drawn afresh once it settles.
    val menuOpen by WearStore.menuOpen.collectAsState()
    val menuShown = menuOpen && page == Page.SET && WearStore.menuAvailable()
    HorizontalPagerScaffold(pagerState = pager, pageIndicator = { if (!menuShown) key(pager.settledPage) { HorizontalPageIndicator(pagerState = pager) } }) {
        // A square watch has no curve under the content for the dots: the pages end above them (watch
        // round 1.4.5, 360 px square emulator: Done, the effort chips and the sets row ran under the dots).
        val square = !LocalRound.current
        HorizontalPager(state = pager, userScrollEnabled = !ambient, rotaryScrollableBehavior = null) { i ->
            Box(Modifier.fillMaxSize().padding(bottom = if (square) 16.dp else 0.dp)) {
                when (Page.entries[i]) {
                    Page.OVERVIEW -> OverviewPage(pager.currentPage == i)
                    Page.SET -> LivePage(pager.currentPage == i)
                    Page.METRICS -> MetricsStack(pager.currentPage == i)
                    Page.MEDIA -> MediaPage()
                }
            }
        }
    }
}

/** The set page: the set up next, the rest after it, a hold while it runs; each fades in, never a cut. */
@Composable
fun LivePage(onScreen: Boolean) {
    val s by WearStore.state.collectAsState()
    val rest by WearStore.rest.collectAsState()
    val hold by WearStore.hold.collectAsState()
    val holdCount by WearStore.holdCountIn.collectAsState()
    val fix by WearStore.fix.collectAsState()
    val ambient = LocalAmbient.current
    val reduce = LocalReduceMotion.current
    // reads `s` here (not only inside the panels) so the choice is made again when the state changes: a removal can leave no open set
    val open = s.workout != null && WearStore.shownRef() != null
    val panel = when {
        holdCount != null -> "count"
        hold != null -> "hold"
        fix != null -> "set"
        rest != null -> "rest"
        open -> "set"
        else -> "done"
    }
    val removed by WearStore.removed.collectAsState()
    CapText {
      Box(Modifier.fillMaxSize()) {
        AnimatedContent(panel, transitionSpec = { Motion.fade(reduce, ambient) }, label = "panel") { p ->
            when (p) {
                "count" -> holdCount?.let { from ->
                    CountdownView(from, stringResource(R.string.start_hold), onTap = { WearStore.stopHoldCount(); WearStore.startHold(auto = true) },
                        onCancel = { WearStore.stopHoldCount() })
                }
                "hold" -> hold?.let { HoldView(it.startedAt, it.endsAt) }
                "rest" -> rest?.let { RestView(it, onScreen) }
                "set" -> SetPanel(onScreen)
                else -> DonePanel(s, onScreen)
            }
        }
        // The set panel draws the chip in the Done bar's place; the others (all sets done, the rest) get it along the bottom, where
        // the bar would be, for the Undo window only.
        if (removed != null && panel != "set") Box(Modifier.align(Alignment.BottomCenter).padding(bottom = if (LocalRound.current) 24.dp else 6.dp)) { UndoChip(removed) }
      }
    }
}

/* ---------- the set ---------- */

private enum class Field { W, R, SEC }

@Composable
fun SetPanel(onScreen: Boolean) {
    val s by WearStore.state.collectAsState()
    val draft by WearStore.draft.collectAsState()
    val fix by WearStore.fix.collectAsState()
    val removed by WearStore.removed.collectAsState()
    val rest by WearStore.rest.collectAsState()
    val lastStep by WearStore.lastStep.collectAsState()
    val ambient = LocalAmbient.current
    val reduce = LocalReduceMotion.current
    val view = LocalView.current
    val w = s.workout ?: return
    val ref = fix?.ref ?: WearStore.shownRef() ?: return
    val e = w.entries.getOrNull(ref.entry) ?: return
    val row = e.sets.getOrNull(ref.set) ?: return
    val fixing = fix != null
    val menu = WearStore.menuAvailable()
    val unit = e.weightUnit(w.unit)
    val fields = when {
        e.isCardio -> emptyList()
        e.isTimed -> if ((row.w ?: 0.0) > 0) listOf(Field.SEC, Field.W) else listOf(Field.SEC)
        e.isBodyweight -> listOf(Field.R, Field.W)
        else -> listOf(Field.W, Field.R)
    }
    val first = when {
        e.isCardio -> null
        e.isTimed -> Field.SEC
        s.settings.crown == "weight" && !e.isBodyweight -> Field.W
        else -> Field.R
    }
    var sel by remember(ref, fixing) { mutableStateOf(first) }
    var keypad by remember(ref, fixing) { mutableStateOf<Field?>(null) }
    var confirmSkip by remember(ref) { mutableStateOf(false) }
    fun value(f: Field): Double = when (f) {
        Field.W -> fix?.w ?: draft.w
        Field.R -> fix?.r ?: draft.r
        Field.SEC -> fix?.sec ?: draft.sec
    }
    val hi = if (unit == "lb") 1500.0 else 700.0
    fun set(f: Field, v: Double) {
        val fx = WearStore.fix.value
        if (fx != null) WearStore.editFix(when (f) { Field.W -> fx.copy(w = v); Field.R -> fx.copy(r = v); Field.SEC -> fx.copy(sec = v) })
        else WearStore.draft.value.let { d -> WearStore.setDraft(when (f) { Field.W -> d.copy(w = v); Field.R -> d.copy(r = v); Field.SEC -> d.copy(sec = v) }) }
    }
    fun bump(f: Field, d: Int) {
        val v = value(f)
        set(f, when (f) {
            Field.W -> nudge(v, d, e.stepOr(w.unit), 0.0, hi)
            Field.R -> nudge(v, d, 1.0, 0.0, 200.0)
            Field.SEC -> nudge(v, d, 5.0, 1.0, 3600.0)
        })
        view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    }
    keypad?.let { f ->
        KeypadView(
            decimals = if (f == Field.W) 2 else 0, unit = when (f) { Field.W -> unit; Field.SEC -> "s"; Field.R -> null },
            range = when (f) { Field.W -> 0.0..hi; Field.R -> 0.0..200.0; Field.SEC -> 1.0..3600.0 },
            start = value(f), onSave = { set(f, it); keypad = null }, onClose = { keypad = null },
        )
        return
    }
    val menuOpen by WearStore.menuOpen.collectAsState()
    if (menuOpen && menu) {
        SetMenuView(e, ref.set, SetMenu.offer(e, ref.set), { k, on -> WearStore.markSet(k, on, ref) }, { WearStore.addSet(ref) }, { WearStore.removeSet(ref) },
            onClose = { WearStore.menuOpen.value = false })
        return
    }
    if (confirmSkip) {
        Confirm(stringResource(R.string.skip_set_q), stringResource(R.string.skip_set), danger = false,
            onYes = { confirmSkip = false; WearStore.skipSet() }, onNo = { confirmSkip = false })
        return
    }
    val focus = remember { FocusRequester() }
    // The effort being fixed, armed: its capsule holds the crown (and gives it back when it settles).
    var effortArmed by remember(ref, fixing) { mutableStateOf(false) }
    LaunchedEffect(ref, fixing, onScreen, ambient, effortArmed) { if (onScreen && !ambient && !effortArmed) try { focus.requestFocus() } catch (_: Exception) {} }
    val partners = Overview.partners(w.entries, ref.entry).joinToString(", ").ifEmpty { null }
    val round = LocalRound.current
    // The exercise's animation beside its name, as on the Apple Watch (the phone's "show animations").
    val stills by WearStore.stillsVersion.collectAsState()
    val clipFile = remember(w.id, e.id, stills) { WearStore.stillFile(w.id, e.id, clip = true)?.takeIf { it.isFile } }
        ?.takeIf { s.settings.show?.clip != false }
    // Always On: a frozen lit frame would sit on the dim screen, so the clip goes (#1170 review).
    val clipShown = clipFile != null && !ambient
    BoxWithConstraints(Modifier.fillMaxSize().crown(focus) { d -> sel?.let { bump(it, d) } }) {
        // What fits: on a small watch the name takes one line and the extra lines go; what is left makes the boxes taller.
        // One-line name, the place line, 48 dp boxes and ‹ Done › take 192 dp on a round watch, 172 on a square one,
        // at the normal text size (measured 196/176 with 28 sp numbers, less the boxes' shrink, plus 12 sp tags);
        // ~56 dp of that is text, which grows with the watch's font size (capped at 1.12×): the numbers fit their box instead.
        var spare = maxHeight.value - (if (round) 192 else 172) - (LocalDensity.current.fontScale - 1f) * 56
        // A per-side set being fixed: its L/R switch (26 dp and the gap) always shows.
        val sides = fixing && row.sides != null
        if (sides) spare -= 28
        // The clip beside the name (#1170) makes a one-line name about 8 dp taller: estimated, checked on the
        // 40 mm emulator with a dummy clip (watch round 1.4.5). Not shown in Always On (no lit picture there).
        if (clipShown) spare -= 8
        val effortKind = if (fixing && !row.warmup && !e.isCardio) s.settings.effort else null
        val effortLine = effortKind != null && spare >= 28
        if (effortLine) spare -= 28
        // No room for its own line: the effort takes the place of the "Done" tag, 8 dp taller.
        if (effortKind != null && !effortLine) spare -= 8
        // Still short (a per-side fix on a small watch): the switch takes the tag's place and the name and effort go, so the
        // boxes keep 48 dp; the set was just logged (the exercise is known) and its effort can be set on the rest or the phone.
        val tight = sides && spare < 0
        if (tight) spare += 28 - 8 + 22 + (if (effortKind != null) 8 else 0)
        val partnerLine = partners != null && spare >= 18
        if (partnerLine) spare -= 18
        val hasLast = !fixing && !row.warmup && s.settings.show?.showLast != false && !e.last.isNullOrEmpty()
        val lastLine = hasLast && spare >= 18
        if (lastLine) spare -= 18
        val twoLines = spare >= 20
        // Still short (a fix with its effort on a small watch): the boxes' names go; "kg" and the spoken label stay.
        val boxLabels = spare >= -8
        Column(
            Modifier.fillMaxSize().padding(start = if (round) 22.dp else 8.dp, end = if (round) 22.dp else 8.dp, top = 26.dp, bottom = if (round) 24.dp else 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // The set's lines move with ‹ › (Motion.nudge); the arrows and the button stay still.
            // Known since the redesign: the lines are drawn from the current set, so the outgoing copy of a
            // nudge shows the new set too (cosmetic, ~200 ms). Drawing each from its own target is for 1.4.6.
            @Suppress("UnusedContentLambdaTargetStateParameter")
            AnimatedContent(ref to fixing, transitionSpec = { Motion.nudge(lastStep, reduce, ambient) }, label = "set",
                modifier = Modifier.weight(1f)) { _ ->
                // The pill's 18 dp slot cannot hear taps outside itself: this column takes the 48 dp tap on its behalf
                // (a child that takes the tap, like a box, still wins).
                var pill by remember { mutableStateOf<Rect?>(null) }
                var origin by remember { mutableStateOf(Offset.Zero) }
                val tap = with(LocalDensity.current) { Og.Tap.toPx() }
                Column(Modifier.fillMaxWidth().onGloballyPositioned { origin = it.positionInRoot() }
                    .pointerInput(menu) {
                        if (menu) detectTapGestures { o ->
                            val r = pill ?: return@detectTapGestures
                            val p = o + origin; val grow = ((tap - r.height) / 2).coerceAtLeast(0f)
                            if (p.x in r.left..r.right && p.y in (r.top - grow)..(r.bottom + grow)) WearStore.menuOpen.value = true
                        }
                    },
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    if (!tight) Row(Modifier.padding(horizontal = if (round) TitleInset else 0.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (clipShown) {
                            ClipView(clipFile!!, animating = onScreen && !reduce, modifier = Modifier.size(28.dp))
                            Spacer(Modifier.width(6.dp))
                        }
                        Text(e.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
                            maxLines = if (twoLines) 2 else 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    }
                    PlaceLine(e, ref, fixing, fix?.side ?: row.sideUp, if (partnerLine) null else partners, rest,
                        effortKind.takeIf { !effortLine && !tight }, fix, sideSwitch = tight, menu = menu, onPill = { pill = it },
                        effortArmed = effortArmed, onEffortArmed = { effortArmed = it })
                    if (partnerLine && partners != null) PartnerLine(partners)
                    if (sides && !tight) SideSwitch(fix?.side)
                    if (e.isCardio) { Spacer(Modifier.weight(1f)); Quiet(stringResource(R.string.log_on_phone), 12.sp, lines = 3) }
                    // The boxes take the free height (#1100): taller boxes, bigger numbers.
                    else Row(Modifier.fillMaxWidth().weight(1f, fill = false).heightIn(min = Og.Tap, max = 96.dp),
                        horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        val tint = if (row.warmup) Og.Warmup else LocalAccent.current.accent
                        for (f in fields) {
                            val v = value(f)
                            NumberBox(
                                value = (if (f == Field.W && e.isBodyweight && v > 0) "+" else "") + fmt(v),
                                unit = when (f) { Field.W -> unit; Field.SEC -> "s"; Field.R -> null },
                                label = stringResource(when (f) {
                                    Field.W -> if (e.isBodyweight) R.string.added_weight else R.string.weight
                                    Field.R -> R.string.reps
                                    Field.SEC -> R.string.hold
                                }),
                                selected = sel == f, tint = tint, showLabel = boxLabels, modifier = Modifier.weight(1f).fillMaxHeight(),
                                onAdjust = { d -> bump(f, d) },
                                onLongClick = if (menu) ({ WearStore.menuOpen.value = true }) else null,
                            ) { if (sel == f) keypad = f else sel = f }
                        }
                    }
                    if (effortLine && effortKind != null) FixEffort(effortKind, fix, effortArmed, { effortArmed = it })
                    if (lastLine) Quiet(stringResource(R.string.last_time, e.last ?: ""), 12.sp, lines = 1)
                }
            }
            Spacer(Modifier.height(4.dp))
            if (removed != null) UndoChip(removed)
            else Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                ArrowButton(left = true, enabled = WearStore.canStep(-1)) { WearStore.step(-1) }
                when {
                    fixing -> PrimaryButton(stringResource(R.string.save), Modifier.weight(1f), icon = G.CHECK, iconWhenTight = true, enabled = fix?.changed == true) { WearStore.saveFix() }
                    e.isTimed -> PrimaryButton(stringResource(R.string.start_hold), Modifier.weight(1f), icon = G.PLAY, iconWhenTight = true) { WearStore.startHold() }
                    e.isCardio -> RowButton(stringResource(R.string.skip_set), Modifier.weight(1f), lines = 1) { WearStore.skipSet() }
                    else -> PrimaryButton(stringResource(R.string.done), Modifier.weight(1f), icon = G.CHECK, iconWhenTight = true, onLongClick = { confirmSkip = true }) {
                        WearStore.completeSet()
                    }
                }
                ArrowButton(left = false, enabled = WearStore.canStep(1)) { WearStore.step(1) }
            }
        }
    }
}

/** "Set 2 of 4" with its tags (the pill that opens the set menu), the side up, done (when it is a fix). */
@Composable
private fun PlaceLine(e: Entry, ref: SetRef, fixing: Boolean, side: String?, partner: String?, rest: Rest?,
                      effortInline: String? = null, fix: Fix? = null, sideSwitch: Boolean = false, menu: Boolean = false,
                      onPill: (Rect) -> Unit = {}, effortArmed: Boolean = false, onEffortArmed: (Boolean) -> Unit = {}) {
    val a = LocalAccent.current
    val (n, of) = SetNav.place(e, ref.set)
    val row = e.sets[ref.set]
    // The effort armed on this line takes all of it (as it grows over "Done" on the Apple Watch).
    val grown = fixing && effortArmed && effortInline != null
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        // With the L/R switch or the rest's clock here, the pill shrinks (and loses its "n/of") rather than push them out.
        if (!grown) SetPill(n, of, row, menu, if (sideSwitch || (fixing && rest != null)) Modifier.weight(1f, fill = false) else Modifier, onPill) { WearStore.menuOpen.value = true }
        if (!fixing && side == "L") Tag(stringResource(R.string.left), Og.Teal)
        if (!fixing && side == "R") Tag(stringResource(R.string.right), Og.Teal)
        if (sideSwitch) SideSwitch(fix?.side)
        else if (fixing && effortInline != null) FixEffort(effortInline, fix, effortArmed, onEffortArmed, if (grown) Modifier.weight(1f) else Modifier)
        else if (fixing) Tag(stringResource(R.string.done), a.accent)
        if (partner != null && !fixing) PartnerLine(partner, small = true)
        if (fixing && rest != null && !grown) {
            // The rest runs on while a set is fixed: its time stays in sight.
            val now = rememberNow()
            Text(clock(kotlin.math.ceil(rest.leftMs(now) / 1000.0).toLong()), color = a.accent, fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold, style = Og.Number, maxLines = 1, softWrap = false)
        }
    }
}

/** "Removed | Undo" in the place of the bar for the 4 s a taken-out set can still come back; the line along the bottom runs out. */
@Composable
private fun UndoChip(held: HeldRemoval?) {
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val start = held?.at ?: System.currentTimeMillis()
    val shape = CircleShape
    // a polite live region: TalkBack says "Removed" when the chip appears
    Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }.width(144.dp).heightIn(min = Og.Tap).clip(shape).background(if (dim) Color.Transparent else Og.Surface2)
        .then(if (dim) Modifier.border(1.dp, Og.Surface2, shape) else Modifier)) {
        Row(Modifier.fillMaxWidth().heightIn(min = Og.Tap), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                FitText(stringResource(R.string.removed), Og.Text, 15.sp, FontWeight.SemiBold)
            }
            Box(Modifier.width(62.dp).heightIn(min = Og.Tap).clip(shape).background(if (dim) Color.Transparent else a.accent)
                .then(if (dim) Modifier.border(1.5.dp, a.accent, shape) else Modifier)
                .combinedClickable(role = Role.Button) { WearStore.undoRemove() }, contentAlignment = Alignment.Center) {
                Text(stringResource(R.string.undo), color = if (dim) a.accent else a.on, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
            }
        }
        TimeBar(start, start + (held?.ms ?: 4000L), a.accent, Modifier.align(Alignment.BottomCenter))
    }
}

@Composable
private fun PartnerLine(names: String, small: Boolean = false) {
    val said = stringResource(R.string.superset) + ", " + names
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = said }) {
        Glyph(G.LINK, Og.Purple, 10.dp); Spacer(Modifier.width(3.dp))
        Text(names, color = Og.Purple, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = if (small) Modifier.width(70.dp) else Modifier)
    }
}

/** The two sides of a per-side set being fixed: which one the numbers are. */
@Composable
private fun SideSwitch(side: String?) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for (sd in listOf("L", "R")) {
            val on = side == sd
            Box(
                Modifier.heightIn(min = 26.dp).clip(CircleShape).background(if (on) Og.Teal else Og.Teal.copy(alpha = 0.18f))
                    .combinedClickable(role = Role.Button) { WearStore.setFixSide(sd) }.padding(horizontal = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                // One line at 12 sp (the floor): "ESQUERDA" ends in "…" on a narrow watch rather than break mid-word.
                Text(stringResource(if (sd == "L") R.string.left else R.string.right).uppercase(), color = if (on) Color.Black else Og.Teal,
                    fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** The effort on a set being fixed: a tap arms it like the rest's capsule; one step below the floor clears it to "–". */
@Composable
private fun FixEffort(kind: String, fix: Fix?, armed: Boolean, onArmed: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val a = LocalAccent.current
    val v = fix?.effort
    if (armed) {
        ArmedEffort(kind, v, 30.dp, ticks = false, clear = true, onSettle = { onArmed(false) }, modifier = modifier,
            onStep = { d ->
                // read live: a fast turn steps twice before the screen has the first
                val f = WearStore.fix.value
                val n = Effort.step(kind, f?.effort, d, true)
                (f != null && n != f.effort).also { if (it) WearStore.editFix(f!!.copy(effort = n)) }
            })
        return
    }
    val color = v?.let { Og.effortColor(Effort.band(kind, it), a.accent) } ?: Og.Label2
    Box(
        Modifier.heightIn(min = 26.dp).clip(CircleShape).background(color.copy(alpha = 0.18f))
            .combinedClickable(role = Role.Button) { onArmed(true) }.padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text("${Effort.name(kind)} ${v?.let { Effort.valueLabel(it) } ?: "–"}", color = color, fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold, style = Og.Number)
    }
}

/** Past the last set, or an exercise with nothing left (picked on the Overview after it was done). */
@Composable
fun DonePanel(s: ch.duartesantos.opengym.wear.SessionState, onScreen: Boolean) {
    val a = LocalAccent.current
    val e = WearStore.entry()
    val effortArmed = remember(WearStore.lastLogged.collectAsState().value) { mutableStateOf(false) }
    val atEnd = Overview.atEnd(s)
    val left = e?.sets?.any { !it.done } ?: false
    // The last set of the workout can still be rated here before Finish (#1637).
    val rate = atEnd && WearStore.canRateLast()
    BoxWithConstraints(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().padding(horizontal = 22.dp, vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center) {
        if (!atEnd && e != null) Text(e.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, maxLines = 2)
        Box(Modifier.size(40.dp).clip(CircleShape).background(if (left && !atEnd) Og.Surface2 else a.accent), contentAlignment = Alignment.Center) {
            Glyph(if (left && !atEnd) G.NEXT else G.CHECK, if (left && !atEnd) Og.Label2 else a.on, 20.dp)
        }
        Spacer(Modifier.height(6.dp))
        Text(stringResource(if (left && !atEnd) R.string.skipped_waiting else R.string.all_sets_done), fontSize = 16.sp,
            // White and medium, not 14 sp grey (#1638); Always On dims it like the rest of the screen.
            textAlign = TextAlign.Center, color = Og.Text.copy(alpha = if (LocalAmbient.current) 0.8f else 1f), fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(8.dp))
        if (rate && !LocalAmbient.current) {
            EffortChips(this@BoxWithConstraints.maxHeight.value >= 260, effortArmed, onScreen)
            Spacer(Modifier.height(8.dp))
        }
        if (atEnd) {
            // The thumb that logged the last set is still down: Finish waits for it, as the rest's buttons do.
            PrimaryButton(stringResource(R.string.finish_workout), Modifier.fillMaxWidth(), icon = G.FLAG) { if (WearStore.touchAllowed()) WearStore.page.value = Page.OVERVIEW }
        } else Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            ArrowButton(true, WearStore.canStep(-1)) { WearStore.step(-1) }
            RowButton(stringResource(R.string.overview), Modifier.weight(1f), lines = 1) { WearStore.page.value = Page.OVERVIEW }
            ArrowButton(false, WearStore.canStep(1)) { WearStore.step(1) }
        }
    }
    }
}

/* ---------- the keypad: a value the crown's steps don't land on (62.25 kg) ---------- */

@Composable
fun KeypadView(decimals: Int, unit: String?, range: ClosedFloatingPointRange<Double>, start: Double, onSave: (Double) -> Unit, onClose: () -> Unit) {
    var pad by remember { mutableStateOf(Keypad(decimals)) }
    val a = LocalAccent.current
    val view = LocalView.current
    val typed = pad.text.isNotEmpty()
    val bad = typed && !pad.fits(range)
    val round = LocalRound.current
    val said = stringResource(R.string.save)
    BoxWithConstraints(Modifier.fillMaxSize().background(Og.Bg)) {
        // On a round watch the number row starts under the clock's arc (26 dp, as on the set page). The number row (30 dp)
        // and five 2 dp gaps take 40 dp; the save bar is 34 dp tall, down to 28 so the four rows of keys keep 22 dp each.
        val top = if (round) 26f else 4f
        val bottom = if (round) 10f else 4f
        val barH = (maxHeight.value - top - bottom - 40 - 4 * 22).coerceIn(28f, 34f)
        val keyH = ((maxHeight.value - top - bottom - 40 - barH) / 4).coerceAtLeast(22f).dp
        // The bar's rounded ends inside the circle at its height (2 dp clear): a circle of radius R - h/2 holds their centres.
        val barW = if (!round) androidx.compose.ui.unit.Dp.Unspecified else {
            val r = barH / 2; val big = maxWidth.value / 2 - 2f; val dy = maxHeight.value / 2 - bottom - r
            (2 * (kotlin.math.sqrt(((big - r) * (big - r) - dy * dy).coerceAtLeast(0f)) + r)).dp
        }
        Column(Modifier.fillMaxSize().padding(start = if (round) 26.dp else 6.dp, end = if (round) 26.dp else 6.dp, top = top.dp, bottom = bottom.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(Modifier.height(30.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                EdgeButton(stringResource(R.string.cancel), glyph = G.LEFT, size = 30.dp, onClick = onClose)
                BoxWithConstraints(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    val text = if (typed) pad.text else fmt(start)
                    // 26 sp, smaller when "1500.25 lb" would not fit: digits ~0.62 of the size wide, the unit ~6 dp a letter.
                    val room = maxWidth.value - (unit?.let { (it.length + 1) * 6f } ?: 0f)
                    val size = minOf(26f, room / (text.length.coerceAtLeast(1) * 0.62f) / LocalDensity.current.fontScale).coerceAtLeast(12f)
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text(text, style = Og.Number, fontSize = size.sp, maxLines = 1, softWrap = false,
                            color = if (bad) Og.Red else if (typed) Og.Text else Og.Label3)
                        if (unit != null) Text(" $unit", color = Og.Label2, fontSize = 12.sp, maxLines = 1, modifier = Modifier.padding(bottom = 4.dp))
                    }
                }
            }
            for (keys in listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"), listOf(".", "0", "⌫"))) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    for (k in keys) {
                        val off = k == "." && decimals == 0
                        Box(
                            Modifier.weight(1f).height(keyH).clip(RoundedCornerShape(9.dp)).background(if (off) Color.Transparent else Og.Surface2)
                                .combinedClickable(enabled = !off, role = Role.Button) {
                                    pad = if (k == "⌫") pad.back() else pad.press(k)
                                    view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (k == "⌫") Glyph(G.BACK, Og.Text, 18.dp)
                            else if (!off) Text(k, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = Og.Text)
                        }
                    }
                }
            }
            // Save, a wide bar under the keys: outlined until the number is one it takes, then filled (and only then a tap saves).
            // With nothing typed it closes, keeping the number shown (it was dead there, and read as broken).
            val ok = pad.confirms(range)
            val fill = ok && !LocalAmbient.current
            Box(
                Modifier.widthIn(max = barW).fillMaxWidth().height(barH.dp).clip(CircleShape)
                    .background(if (fill) a.accent else Color.Transparent).border(1.5.dp, a.accent, CircleShape)
                    .combinedClickable(enabled = ok, role = Role.Button) { pad.value?.let(onSave) ?: onClose() }
                    .semantics { contentDescription = said },
                contentAlignment = Alignment.Center,
            ) { Glyph(G.CHECK, if (fill) a.on else a.accent, 17.dp) }
        }
    }
}

/* ---------- the rest ---------- */

@Composable
fun RestView(rest: Rest, onScreen: Boolean = true) {
    val s by WearStore.state.collectAsState()
    val last by WearStore.lastLogged.collectAsState()
    val rated by WearStore.lastRated.collectAsState()
    // Here, not in the chips: a small watch keeps the effort row for an armed capsule, Up next comes back when it settles.
    val effortArmed = remember(last) { mutableStateOf(false) }
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val now = rememberNow()
    // Paused on the phone, the countdown stands (Rest.pausedLeft).
    val left = (rest.leftMs(now) / 1000.0).coerceAtLeast(0.0)
    val round = LocalRound.current
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Round watches lose their corners: the bottom row sits higher, the extra lines go first.
        val roomy = maxHeight.value >= (if (round) 260 else 200)
        // Measured: up next and the effort chips together need 224 dp at the normal text size (~62 dp of it is text, at 12 sp).
        // Without that (a 40/41 mm watch) the question comes first, then what's next.
        val both = roomy || maxHeight.value >= 224 + (LocalDensity.current.fontScale - 1f) * 62
        // Always On: no chips to tap, so Up next takes their place on a watch without room for both
        // (40 mm emulator: the hidden chips left the screen empty where release-1.4.5 showed what's next).
        val rate = WearStore.canRateLast() && (both || ((rated == null || effortArmed.value) && !dim))
        val next = s.settings.show?.showNext != false && (both || !rate)
        // Round: the clock's arc reaches lower at its ends, where ‹ sits: 6 dp more under it.
        Column(Modifier.fillMaxSize().padding(start = if (round) 20.dp else 6.dp, end = if (round) 20.dp else 6.dp, top = if (round) 28.dp else 22.dp, bottom = if (round) 26.dp else 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            // The time left, the screen's one number (#1100): in the accent, as big as the room the rest leaves.
            // Never shorter than ‹, and on a round screen ‹ steps in from the curve (seen on a 40 mm watch: it
            // was cut at its corner under the clock once Up next took the chips' place).
            val inset = if (round) 6.dp else 0.dp
            Row(Modifier.fillMaxWidth().weight(1f).heightIn(min = Og.Tap), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.width(inset))
                if (last != null && !dim) ArrowButton(true, true) { WearStore.fixLast() } else Spacer(Modifier.width(32.dp))
                val text = clock(kotlin.math.ceil(left).toLong())
                BoxWithConstraints(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    val tint = if (RestMath.warn(left)) Og.Orange else a.accent
                    // Digits are ~0.62 of the font size wide: the number fits the box both ways.
                    // A line of text is ~1.1 of its size tall (not just the digits): it never runs into the bar.
                    val px = minOf(maxHeight.value / 1.1f, maxWidth.value / (text.length * 0.62f)).coerceIn(28f, 76f)
                    Text(text, style = Og.Number, fontSize = with(LocalDensity.current) { px.dp.toSp() }, maxLines = 1, fontWeight = FontWeight.SemiBold,
                        // Always On: grey, not a big lit accent (burn-in, battery), as everywhere else (#1174 review)
                        color = if (dim) Og.Text.copy(alpha = 0.75f) else tint,
                        modifier = Modifier.semantics { contentDescription = text })
                }
                // The slot that balances ‹ holds the ±15 circle: right of the digits, taking no room from them.
                Box(Modifier.width(32.dp + inset), contentAlignment = Alignment.CenterStart) { RestShiftCircle(rest.shift) }
            }
            if (s.settings.show?.rest != "plain") {
                val p = rest.pausedLeft
                // Paused: the bar stands where the phone's rest stands.
                if (p != null) TimeBar(now - (rest.total * 1000L - p).coerceAtLeast(0), now + p, a.accent, Modifier.padding(horizontal = 8.dp))
                else TimeBar(rest.startedAt, rest.endsAt, a.accent, Modifier.padding(horizontal = 8.dp))
            }
            // −15, Skip, +15 mid-screen, where a round screen is widest. Always On hides them but keeps their place.
            Row(Modifier.fillMaxWidth().alpha(if (dim) 0f else 1f), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                EdgeButton("−15 s", text = "−15", size = 40.dp, enabled = !dim) { WearStore.minusRest() }
                RowButton(stringResource(R.string.skip), Modifier.weight(1f).height(40.dp), icon = G.NEXT, iconWhenTight = true, enabled = !dim) { WearStore.skipRest() }
                EdgeButton("+15 s", text = "+15", size = 40.dp, enabled = !dim) { WearStore.addRest(15) }
            }
            // A fixed place for the effort, so rating it moves nothing below.
            // Round: the chips sit low, where the circle narrows; at a large font their outer corners met the edge (45 mm emulator).
            // Always On: only a rating already made stays, as a thin outline.
            if (rate) Box(Modifier.fillMaxWidth().padding(horizontal = if (round) 10.dp else 0.dp).height(if (roomy) 46.dp else 30.dp).alpha(if (dim && rated == null) 0f else 1f), contentAlignment = Alignment.Center) {
                if (!dim || rated != null) EffortChips(roomy, effortArmed, onScreen)
            }
            if (next) UpNext(roomy)
        }
    }
}

/** The net change made with −15 and +15 in this rest, in seconds ("+30", "−15"), a circle right of the countdown. */
@Composable
private fun RestShiftCircle(shift: Int) {
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val reduce = LocalReduceMotion.current
    val shown = RestMath.shiftText(shift)
    var last by remember { mutableStateOf("") }
    if (shown != null) last = shown // the circle fades out with its last words, not empty
    val add = shift > 0
    val c = if (add) a.accent else Og.Text
    Box {
        AnimatedVisibility(shown != null,
            enter = if (dim) EnterTransition.None else fadeIn(tween(if (reduce) 150 else 220)) + (if (reduce) EnterTransition.None else scaleIn(tween(220), 0.8f)),
            exit = if (dim) ExitTransition.None else fadeOut(tween(if (reduce) 150 else 200))) {
            Box(Modifier.size(32.dp).clip(CircleShape)
                .background(if (dim) Color.Transparent else if (add) c.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.14f))
                .border(1.5.dp, if (dim) Color.White.copy(alpha = 0.55f) else if (add) c.copy(alpha = 0.85f) else Color.White.copy(alpha = 0.4f), CircleShape)
                .semantics { contentDescription = "$last s" }, contentAlignment = Alignment.Center) {
                AnimatedContent(last, transitionSpec = { fadeIn(tween(if (dim) 0 else 250)) togetherWith fadeOut(tween(if (dim) 0 else 250)) }, label = "shift") { t ->
                    Text(t, color = Color.White.copy(alpha = if (dim) 0.88f else 1f), fontSize = if (t.length > 3) 10.sp else 12.sp, fontWeight = FontWeight.Bold, maxLines = 1, style = Og.Number)
                }
            }
        }
    }
}

/** "Up next: Bench Press, set 3/4 · Left", and under it what to load (#911). */
@Composable
private fun UpNext(roomy: Boolean) {
    val s by WearStore.state.collectAsState()
    val w = s.workout ?: return
    val e = WearStore.entry() ?: return
    val si = WearStore.setIndex() ?: return
    val side = e.sets[si].sideUp
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val (n, of) = SetNav.place(e, si) // the same count as the set pill: "set 2/4"
    // The text after the name (", set 2/4 · Left"): the name is the string's first argument in every language.
    val tail = stringResource(R.string.up_next_set, "", n, of) +
        (side?.let { " · " + stringResource(if (it == "L") R.string.left else R.string.right) } ?: "")
    val set = e.name + tail
    val numbers = nextSetNumbers(e, si, w.unit)
    // The workout's time (#1100), standing still while the phone has the workout paused.
    val time: @Composable () -> Unit = {
        WearStore.workoutStart()?.let { start ->
            val now = rememberNow()
            val at = w.pausedAt?.takeIf { it > 0 }?.toLong() ?: now
            Text(clock(((at - start) / 1000).coerceAtLeast(0)), color = Og.Label2.copy(alpha = if (dim) 0.75f else 1f), fontSize = 12.sp,
                fontWeight = FontWeight.Bold, style = Og.Number, maxLines = 1)
        }
    }
    if (roomy) {
        // "Up next" in the accent with the time at its end, then the set, then what to load.
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.up_next), color = if (dim) Og.Text.copy(alpha = 0.75f) else a.accent, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            time()
        }
        Quiet(set, 12.sp, lines = 2)
        numbers?.let { Text(it, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, style = Og.Number) }
    } else {
        // A 40/41 mm watch has two lines for it (measured on the emulator): "Up next: the set", then what to load and the time.
        // A long name gives way with "…"; the count after it stays in view (seen on a 40 mm watch: "set 1/3" was cut off).
        // Where "Up next: " leaves the name no room, the label goes first: "Bench Press, set 2/3" says it alone.
        val lead = stringResource(R.string.up_next) + ": "
        var tight by remember(lead, e.name, tail) { mutableStateOf(false) }
        Row(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = lead + set }, horizontalArrangement = Arrangement.Center) {
            Text((if (tight) "" else lead) + e.name, color = Og.Label2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                onTextLayout = { if (it.hasVisualOverflow) tight = true }, modifier = Modifier.weight(1f, fill = false))
            Text(tail, color = Og.Label2, fontSize = 12.sp, maxLines = 1)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            numbers?.let { Text(it, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Og.Number, modifier = Modifier.weight(1f, fill = false)); Spacer(Modifier.width(8.dp)) }
            time()
        }
    }
}

/**
 * "RIR · How hard was that set?" and four chips. A chip rates the whole value at once and arms the capsule:
 * - / + (and the rotary, where the watch has one) move it by half a step; a burst of steps goes out once.
 * Five seconds after the last touch it settles to "RIR 1.5 ✓" (one tap arms it again).
 */
@Composable
private fun EffortChips(roomy: Boolean, armedState: MutableState<Boolean>, onScreen: Boolean) {
    val s by WearStore.state.collectAsState()
    val rated by WearStore.lastRated.collectAsState()
    val lastNow by WearStore.lastLogged.collectAsState()
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val kind = s.settings.effort ?: "rir"
    val h = if (roomy) 38.dp else 30.dp
    val last = lastNow      // this set, kept: a burst still going out when the next set is done must not rate that one
    var armed by armedState
    val cur = remember(last) { mutableStateOf(rated) }
    val pending = remember(last) { mutableStateOf<Double?>(null) }
    fun send() { pending.value?.let { pending.value = null; WearStore.rateLast(it, last, tap = false) } }
    LaunchedEffect(pending.value) { if (pending.value != null) { kotlinx.coroutines.delay(Effort.SEND_MS); send() } }
    // Any exit sends at once: the page leaves, the rest ends. A rest ending under a turn also kills the crown for a moment.
    DisposableEffect(last) { onDispose { send(); if (armed) WearStore.lockCrown() } }
    LaunchedEffect(dim, onScreen) { if (dim || !onScreen) { send(); armed = false } }   // wrist down, another page
    val v = cur.value ?: rated
    if (v == null) Column(horizontalAlignment = Alignment.CenterHorizontally) {
        if (roomy) Quiet("${Effort.name(kind)} · " + stringResource(R.string.how_hard), 12.sp, lines = 1)
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (c in Effort.chips(kind)) {
                val color = Og.effortColor(Effort.band(kind, c), a.accent)
                Box(
                    Modifier.weight(1f).height(28.dp).clip(CircleShape).background(color.copy(alpha = 0.18f))
                        .combinedClickable(role = Role.Button) { if (WearStore.rateLast(c, last)) { cur.value = c; armed = true } }
                        .semantics { contentDescription = "${Effort.name(kind)} ${Effort.chipLabel(kind, c)}" },
                    contentAlignment = Alignment.Center,
                ) { Text(Effort.chipLabel(kind, c), color = color, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, style = Og.Number) }
            }
        }
    }
    else if (armed && !dim) ArmedEffort(kind, v, h, ticks = roomy, clear = false, onSettle = { send(); armed = false },
        onStep = { d ->
            val n = Effort.step(kind, cur.value, d, false)
            (n != null && n != cur.value).also { if (it) { cur.value = n; pending.value = n } }
        })
    else {
        val c = Og.effortColor(Effort.band(kind, v), a.accent)
        val big = LocalDensity.current.fontScale > 1.3f
        val said = stringResource(R.string.effort) + ", " + Effort.name(kind) + " " + Effort.valueLabel(v) + ". " + stringResource(R.string.tap_to_change)
        // Full width, like the chips it replaces; the whole row is the target.
        Row(
            Modifier.fillMaxWidth().height(h).clip(CircleShape).background(if (dim) Color.Transparent else c.copy(alpha = 0.18f))
                .border(if (dim) 1.dp else 1.5.dp, c.copy(alpha = if (dim) 1f else 0.6f), CircleShape)
                .combinedClickable(enabled = !dim, role = Role.Button) { armed = true }
                .semantics { contentDescription = said },
            horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
        ) {
            Text((if (big) "" else Effort.name(kind) + " ") + Effort.valueLabel(v), color = c.copy(alpha = if (dim) 0.85f else 1f), fontSize = 16.sp,
                fontWeight = FontWeight.Bold, style = Og.Number, maxLines = 1)
            Spacer(Modifier.width(6.dp)); Glyph(G.CHECK, c, 12.dp)
        }
    }
}

/**
 * An effort being moved: (-) RIR 1.5 (+) in a capsule. The - and + are always here, since many watches have no
 * rotary; where there is one it moves the value too, by half a step, while this is on screen. `onStep` says whether
 * the value moved (at an end it does not: a light buzz). Lets go five seconds after the last touch (`onSettle`).
 * TalkBack gets one adjustable node, not the two buttons.
 */
@Composable
private fun ArmedEffort(kind: String, v: Double?, h: Dp, ticks: Boolean, clear: Boolean, onStep: (Int) -> Boolean, onSettle: () -> Unit,
                        modifier: Modifier = Modifier) {
    val view = LocalView.current
    val c = v?.let { Og.effortColor(Effort.band(kind, it), LocalAccent.current.accent) } ?: Og.Label2
    val shown = v?.let { Effort.valueLabel(it) } ?: "–"
    val big = LocalDensity.current.fontScale > 1.3f
    val effort = stringResource(R.string.effort)
    // The thumb that armed this is still down: the buttons wait a second.
    val lock = remember { TouchLock().also { it.lock(System.currentTimeMillis()) } }
    var touched by remember { mutableIntStateOf(0) }
    LaunchedEffect(touched) { kotlinx.coroutines.delay(Effort.SETTLE_MS); onSettle() }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { try { focus.requestFocus() } catch (_: Exception) {} }
    fun step(d: Int, button: Boolean) {
        touched++
        WearStore.ackRestOver()
        if (!onStep(d) || button) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    }
    val adjust = adjustActions { d -> step(d, false) }
    val disc = h - 2.dp
    Row(
        modifier.fillMaxWidth().height(h).clip(CircleShape).background(c.copy(alpha = 0.18f)).border(2.dp, c, CircleShape)
            .crown(focus) { step(it, false) }
            .semantics(mergeDescendants = true) {
                contentDescription = effort
                stateDescription = Effort.name(kind) + " " + shown
                if (adjust != null) customActions = adjust
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        EffortDisc(false, c, disc, Effort.step(kind, v, -1, clear) == v, lock) { step(-1, true) }
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            // On a small watch the slot between the buttons is 44 dp ("RIR 1.5" is ~64): the text draws over their empty tap area, not wrapped.
            Text((if (big) "" else Effort.name(kind) + " ") + shown, color = c, fontSize = 16.sp, fontWeight = FontWeight.Bold, style = Og.Number, maxLines = 1,
                softWrap = false, modifier = Modifier.wrapContentWidth(unbounded = true))
            // 1 and 1.5 share a colour: the tick says which. Only where there is the height for it.
            if (ticks) {
                val (n, at) = Effort.ticks(kind, v)
                Canvas(Modifier.fillMaxWidth(0.8f).height(5.dp)) {
                    val gap = size.width / (n - 1)
                    for (i in 0 until n) {
                        val tall = i == at
                        drawLine(if (tall) c else c.copy(alpha = 0.4f), Offset(i * gap, if (tall) 0f else size.height * 0.45f), Offset(i * gap, size.height),
                            1.5.dp.toPx(), StrokeCap.Round)
                    }
                }
            }
        }
        EffortDisc(true, c, disc, Effort.step(kind, v, 1, clear) == v, lock) { step(1, true) }
    }
}

/** A circle drawn as a stroke, concentric with the capsule's end, with - or + in it. The tap area is 44 dp wide, reaching inward. */
@Composable
private fun EffortDisc(plus: Boolean, color: Color, size: Dp, atEnd: Boolean, lock: TouchLock, onClick: () -> Unit) {
    val ink = color.copy(alpha = if (atEnd) 0.35f else 1f)
    Box(
        // hidden first in the chain, so the click below is hidden too (TalkBack moves it with More and Less)
        Modifier.clearAndSetSemantics {}.width(44.dp).fillMaxHeight().combinedClickable(role = Role.Button) { if (lock.allows(System.currentTimeMillis())) onClick() },
        contentAlignment = if (plus) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Box(Modifier.padding(horizontal = 1.dp).size(size).border(1.5.dp, ink, CircleShape), contentAlignment = Alignment.Center) {
            Glyph(if (plus) G.PLUS else G.MINUS, ink, size * 0.5f)
        }
    }
}

/* ---------- a hold ---------- */

/** A timed set running: the seconds left big, the bar in teal (orange for the last five), and Stop. */
@Composable
fun HoldView(start: Long, end: Long) {
    val dim = LocalAmbient.current
    val now = rememberNow()
    val left = ((end - now) / 1000.0).coerceAtLeast(0.0)
    val close = end - now <= 5000
    val color = if (close) Og.Orange else Og.Teal
    val e = WearStore.entry()
    val side = WearStore.setIndex()?.let { e?.sets?.getOrNull(it)?.sideUp }
    val round = LocalRound.current
    Column(Modifier.fillMaxSize().padding(start = if (round) 22.dp else 6.dp, end = if (round) 22.dp else 6.dp, top = 28.dp, bottom = if (round) 26.dp else 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(e?.name ?: "", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false).padding(start = if (round) TitleInset else 0.dp))
            if (side == "L") Tag(stringResource(R.string.left), Og.Teal)
            if (side == "R") Tag(stringResource(R.string.right), Og.Teal)
        }
        Spacer(Modifier.weight(1f))
        Text(clock(kotlin.math.ceil(left).toLong()), style = Og.Number, fontSize = 46.sp, maxLines = 1,
            color = (if (close) Og.Orange else Og.Text).copy(alpha = if (dim) 0.75f else 1f))
        TimeBar(start, end, color, Modifier.padding(horizontal = 8.dp))
        Quiet(stringResource(R.string.hold), 12.sp, Modifier.padding(top = 3.dp))
        Spacer(Modifier.weight(1f))
        if (!dim) RowButton(stringResource(R.string.stop), Modifier.fillMaxWidth().padding(horizontal = if (round) 14.dp else 0.dp), icon = G.STOP) { WearStore.endHold(early = true) }
        else Spacer(Modifier.height(Og.Tap))
    }
}

/* ---------- the Overview ---------- */

@Composable
fun OverviewPage(onScreen: Boolean) {
    val s by WearStore.state.collectAsState()
    val hold by WearStore.hold.collectAsState()
    val w = s.workout ?: return
    val sync = rememberSync()
    var confirmDiscard by remember { mutableStateOf(false) }
    if (confirmDiscard) {
        Confirm(stringResource(R.string.discard_workout_q), stringResource(R.string.discard_workout), danger = true,
            onYes = { confirmDiscard = false; WearStore.discard() }, onNo = { confirmDiscard = false })
        return
    }
    val list = rememberTransformingLazyColumnState()
    val (done, total) = SessionCore.progress(s)
    val rows = Overview.rows(w, s.entryIndex)
    val ambient = LocalAmbient.current
    OgList(
        state = list, modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = if (LocalRound.current) ListTop else 30.dp, bottom = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        // The top of a round screen is its narrowest part: a long name ("Upper body: push, pull and core")
        // lost its first and last letters to the bezel there. Inset on a round watch, an ellipsis past two lines.
        item {
            Text(w.name, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, textAlign = TextAlign.Center, maxLines = 2,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = if (LocalRound.current) 22.dp else 0.dp))
        }
        if (total > 0) item { Quiet(stringResource(R.string.sets_of, done, total), 12.sp) }
        items(rows) { row ->
            Column(Modifier.fillMaxWidth()) {
                if (row.supersetStart) Row(Modifier.padding(start = 6.dp, top = 4.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Glyph(G.LINK, Og.Purple, 10.dp); Spacer(Modifier.width(4.dp))
                    Text(stringResource(R.string.superset), color = Og.Purple, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
                OverviewRowView(row, enabled = hold == null, wid = w.id, showClip = s.settings.show?.clip)
            }
        }
        item { SyncLine(sync, heard = s.synced, modifier = Modifier.padding(top = 6.dp)) }
        item { HoldToFinish(Modifier.padding(top = 4.dp)) { WearStore.finish() } }
        if (SessionCore.canNote(s) && !ambient) item { NoteButton(SessionCore.shownNote(s)) }
        item { RowButton(stringResource(R.string.discard_workout), Modifier.fillMaxWidth(), tint = Og.Red) { confirmDiscard = true } }
    }
}

private const val NOTE_KEY = "workout_note"

/**
 * The workout's own note, under Finish: "Add session note" to dictate one, or the note itself (two lines) to
 * say it again. The system's input opens (voice, handwriting or keyboard, no microphone permission here);
 * backing out changes nothing, an emptied text clears the note.
 */
@Composable
private fun NoteButton(shown: String) {
    val a = LocalAccent.current
    val label = stringResource(if (shown.isEmpty()) R.string.add_session_note else R.string.edit_session_note)
    val launch = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        if (r.resultCode != Activity.RESULT_OK) return@rememberLauncherForActivityResult
        val text = r.data?.let { android.app.RemoteInput.getResultsFromIntent(it) }?.getCharSequence(NOTE_KEY)?.toString() ?: return@rememberLauncherForActivityResult
        WearStore.saveNote(text)
    }
    val shape = RoundedCornerShape(Og.Radius)
    Row(
        Modifier.fillMaxWidth().padding(top = 4.dp).heightIn(min = Og.Tap).clip(shape).background(Og.Surface)
            .combinedClickable(role = Role.Button, onClickLabel = label) {
                val input = android.app.RemoteInput.Builder(NOTE_KEY).setLabel(label).build()
                // The watch's own input screen, asked for by hand: wear-input's helper is these two strings, not worth a dependency.
                val intent = Intent("android.support.wearable.input.action.REMOTE_INPUT")
                    .putExtra("android.support.wearable.input.extra.REMOTE_INPUTS", arrayOf(input))
                launch.launch(intent)
            }
            .semantics(mergeDescendants = true) { contentDescription = if (shown.isEmpty()) label else "$label: $shown" }
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(G.NOTE, a.accent, 16.dp)
        Spacer(Modifier.width(8.dp))
        Text(shown.ifEmpty { label }, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
    }
}

/** One exercise on the Overview: its mark (on now, done, still to do), its name and its sets. */
@Composable
private fun OverviewRowView(row: ch.duartesantos.opengym.wear.OverviewRow, enabled: Boolean, wid: String?, showClip: Boolean?) {
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val version by WearStore.stillsVersion.collectAsState()
    // The still the phone sent for this workout (5 KB, decoded once per arrival).
    val still = remember(wid, row.id, version) {
        WearStore.stillFile(wid, row.id)?.takeIf { it.isFile }?.let { f ->
            try { android.graphics.BitmapFactory.decodeFile(f.path)?.asImageBitmap() } catch (_: Exception) { null }
        }
    }
    val shape = RoundedCornerShape(12.dp)
    val said = stringResource(R.string.sets_of, row.done, row.total)
    Row(
        Modifier.fillMaxWidth().heightIn(min = Og.Tap).clip(shape)
            .background(if (dim) Color.Transparent else if (row.current) Og.Surface2 else Og.Surface)
            .border(if (row.current) 1.5.dp else if (dim) 1.dp else 0.dp, if (row.current) a.accent else Og.Surface2, shape)
            .combinedClickable(enabled = enabled, role = Role.Button) { WearStore.jump(row.index) }
            .semantics(mergeDescendants = true) { contentDescription = "${row.name}, $said" }
            .padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val picture = still?.takeIf { Stills.shows(true, showClip, dim) }
        if (picture != null) Box(Modifier.size(30.dp)) {
            // The Apple Watch's mark: the still a little darker (greyed when done), its state on the corner.
            Image(picture, contentDescription = null, contentScale = ContentScale.Fit,
                colorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(if (row.finished) 0f else 1f); timesAssign(ColorMatrix(floatArrayOf(
                    0.85f, 0f, 0f, 0f, 0f, 0f, 0.85f, 0f, 0f, 0f, 0f, 0f, 0.85f, 0f, 0f, 0f, 0f, 0f, 1f, 0f))) }),
                modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(7.dp)).alpha(if (row.finished) 0.6f else 1f))
            if (row.current || row.finished) Box(
                Modifier.align(Alignment.BottomEnd).offset(3.dp, 3.dp).size(14.dp).clip(CircleShape).background(Color.Black),
                contentAlignment = Alignment.Center,
            ) { if (row.current) Glyph(G.PLAY, a.accent, 7.dp) else Glyph(G.CHECK, Og.Label2, 8.dp) }
        } else Box(Modifier.size(30.dp).clip(RoundedCornerShape(7.dp)).background(if (dim) Color.Transparent else Og.Surface2), contentAlignment = Alignment.Center) {
            if (row.current) Glyph(G.PLAY, a.accent, 11.dp) else if (row.finished) Glyph(G.CHECK, Og.Label2, 12.dp)
        }
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Text(row.name, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis,
                color = if (row.finished) Og.Label2 else Og.Text)
            Text("${row.done}/${row.total}", color = Og.Label2, fontSize = 12.sp, style = Og.Number)
        }
    }
}

/** A question with two answers, as a card instead of a system dialog. */
@Composable
private fun Confirm(question: String, yes: String, danger: Boolean, onYes: () -> Unit, onNo: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(horizontal = 22.dp, vertical = 30.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically)) {
        Text(question, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        if (danger) RowButton(yes, Modifier.fillMaxWidth(), tint = Og.Red, onClick = onYes)
        else PrimaryButton(yes, Modifier.fillMaxWidth(), onClick = onYes)
        RowButton(stringResource(R.string.cancel), Modifier.fillMaxWidth(), onClick = onNo)
    }
}

/* ---------- Metrics and the music ---------- */

/**
 * Metrics is a vertical stack, as on the Apple Watch: the numbers, Pulse, Effort, Zones, Muscles. The crown or a
 * swipe up and down moves it; sideways still goes to the next pages. Always On: back to the numbers.
 */
@Composable
fun MetricsStack(onScreen: Boolean) {
    val s by WearStore.state.collectAsState()
    // Only whether there is a heart rate, not each reading: the stack is not drawn again every second.
    // Read only through derivedStateOf: the page recomposes when a heart rate comes or goes, not at every reading.
    val hrNow = WearStore.heartRate.collectAsState()
    val hasHr by remember { androidx.compose.runtime.derivedStateOf { hrNow.value != null } }
    val ambient = LocalAmbient.current
    // No heart rate (no permission, or none yet) or the phone's switch off: nothing to chart.
    val hasPulse = hasHr && s.settings.show?.showHr != false
    val hasZones = hasPulse && s.settings.show?.showZones != false
    val parts = (if (!hasPulse) 2 else if (hasZones) 4 else 3) + 1   // Muscles is always there during a workout
    val pager = rememberPagerState { parts }
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    LaunchedEffect(onScreen, ambient) { if (onScreen && !ambient) try { focus.requestFocus() } catch (_: Exception) {} }
    LaunchedEffect(ambient) { if (ambient) pager.scrollToPage(0) }
    // Pulse comes or goes under you: back to the numbers, as on the Apple Watch, not onto another page.
    LaunchedEffect(hasPulse, hasZones) { if (pager.currentPage != 0) pager.scrollToPage(0) }
    VerticalPagerScaffold(pagerState = pager, pageIndicator = { VerticalPageIndicator(pagerState = pager) }) {
        // A quarter of the screen turns the page, as on the Apple Watch: at the default half, an
        // unhurried swipe on a small watch sprang back to the numbers every time.
        VerticalPager(state = pager, userScrollEnabled = !ambient, rotaryScrollableBehavior = null,
            flingBehavior = PagerDefaults.snapFlingBehavior(state = pager, snapPositionalThreshold = 0.25f),
            modifier = Modifier.crown(focus) { d -> scope.launch { pager.animateScrollToPage((pager.targetPage + d).coerceIn(0, parts - 1)) } },
        ) { i ->
            when {
                i == 0 -> MetricsPage()
                hasPulse && i == 1 -> PulsePage()
                i == parts - 1 -> MusclesPage()
                hasZones && i == 3 -> ZonesPage()
                else -> EffortPage()
            }
        }
    }
}

/** The whole workout's heart rate: its average as the big number, and the line of every reading. */
@Composable
private fun PulsePage() {
    val readings by WearStore.readingCount.collectAsState()   // every reading draws it again, even an equal bpm
    val dim = LocalAmbient.current
    val samples = remember(readings) { WearStore.heartSamples() }
    val round = LocalRound.current
    CapText { BoxWithConstraints(Modifier.fillMaxSize()) {
        val hero = ((maxHeight.value - 30f - (if (round) 26f else 12f)) * 0.3f).coerceIn(40f, 68f)  // below the 30 dp top padding, above the page dots, which a round screen's curve makes 26 dp
        val range = Metrics.range(samples)
        val avail = maxWidth.value - (if (round) maxWidth.value * TopLine.ROUND_INSET else 10f) - 16f  // the column's inner width
        Column(Modifier.fillMaxSize().padding(start = if (round) (maxWidth.value * TopLine.ROUND_INSET).dp else 10.dp, end = 16.dp, top = 30.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            MetricRow(Metrics.average(samples)?.toString() ?: "‒‒‒", stringResource(R.string.avg).uppercase(), G.HEART, hero, Og.Red)
            if (range != null) {
                val hi = "${range.last}"; val lo = "${range.first}"
                val maxL = stringResource(R.string.max).uppercase(); val minL = stringResource(R.string.min).uppercase()
                val meter = rememberRowMeter()
                fun pair(sz: Float) = meter.width(hi, maxL, false, sz) + 8f + meter.width(lo, minL, false, sz)
                // Side by side as on the Apple Watch, down to 3/4 size; past that (a 40 mm watch, "TỐI THIỂU") max over min.
                val full = hero * 0.6f
                val k = minOf(1f, avail / pair(full))
                val sz = full * k * 0.97f
                if (k >= 0.75f && pair(sz) <= avail) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    MetricRow(hi, maxL, null, sz, Og.Text); MetricRow(lo, minL, null, sz, Og.Text)
                } else { MetricRow(hi, maxL, null, full, Og.Text); MetricRow(lo, minL, null, full, Og.Text) }
            }
            Sparkline(Metrics.downsample(samples, 60), Og.Red.copy(alpha = if (dim) 0.75f else 1f), dot = !dim,
                Modifier.fillMaxWidth().weight(1f).padding(bottom = 14.dp))
        }
    } }
}

/** A line through readings in time order, scaled to its own range. Still: nothing animates, no end dot in Always On. */
@Composable
private fun Sparkline(points: List<Pair<Double, Double>>, color: Color, dot: Boolean, modifier: Modifier) {
    Canvas(modifier.clearAndSetSemantics {}) {
        if (points.size < 2) return@Canvas
        val t0 = points.first().first
        val span = maxOf(points.last().first - t0, 1.0)
        val lo = points.minOf { it.second }
        val range = maxOf(points.maxOf { it.second } - lo, 10.0)
        val pad = 4.dp.toPx()
        fun xy(p: Pair<Double, Double>) = Offset(
            (pad + (size.width - 2 * pad) * ((p.first - t0) / span)).toFloat(),
            (pad + (size.height - 2 * pad) * (1 - (p.second - lo) / range)).toFloat(),
        )
        val line = Path().apply { moveTo(xy(points.first()).x, xy(points.first()).y); points.drop(1).forEach { val o = xy(it); lineTo(o.x, o.y) } }
        drawPath(line, color, style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        if (dot) drawCircle(color, radius = 3.5.dp.toPx(), center = xy(points.last()))
    }
}

/** Today's effort: one row per exercise rated here, its mean in the phone's colour for it. */
@Composable
private fun EffortPage() {
    val s by WearStore.state.collectAsState()
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val round = LocalRound.current
    val kind = s.settings.effort?.takeIf { Effort.notches(it) != null }
    val rows = Metrics.effort(s)
    // The latest few: a page that scrolled would fight the crown, which moves the stack.
    // shortcut: 3 rows on a round screen, 2 at a large font, estimated; measure on a 40 mm watch with uiautomator.
    val shown = if (LocalDensity.current.fontScale > 1.3f) 2 else if (round) 3 else 4
    CapText {
        // Round: the first row sits where the circle is still narrow, so lower and further in (45 mm emulator: its ends were cut).
        Column(Modifier.fillMaxSize().padding(start = if (round) 30.dp else 8.dp, end = if (round) 30.dp else 16.dp, top = if (round) 42.dp else 34.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (kind == null || rows.isEmpty()) Text(stringResource(R.string.no_effort_yet), color = Og.Label2, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            else for (r in rows.takeLast(shown)) {
                val c = Og.effortColor(Effort.band(kind, r.value), a.accent)
                val v = "%.1f".format(java.util.Locale.ROOT, r.value)
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(if (dim) Color.Transparent else Og.Surface)
                        .border(if (dim) 1.dp else 0.dp, Og.Surface2, RoundedCornerShape(16.dp))
                        .clearAndSetSemantics { contentDescription = "${r.name}, ${Effort.name(kind)} $v" }
                        .padding(start = 8.dp, end = 3.dp, top = 3.dp, bottom = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(r.name, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Og.Text.copy(alpha = if (dim) 0.75f else 1f),
                        maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(6.dp))
                    Box(Modifier.heightIn(min = 24.dp).widthIn(min = 38.dp).clip(CircleShape).background(if (dim) Color.Transparent else c)
                        .border(if (dim) 1.5.dp else 0.dp, c, CircleShape).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                        Text(v, style = Og.Number, fontSize = 15.sp, fontWeight = FontWeight.Black, color = if (dim) c else Color.Black, maxLines = 1)
                    }
                }
            }
        }
    }
}

private val MUSCLE_SHADES = floatArrayOf(1f, .78f, .6f, .48f, .38f, .3f)
private fun shade(i: Int, dim: Boolean) = MUSCLE_SHADES[minOf(i, 5)] * (if (dim) 0.8f else 1f)

/** Sets done today per muscle: names and numbers on the left, the arc along the rim split by share. */
@Composable
private fun MusclesPage() {
    val s by WearStore.state.collectAsState()
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val round = LocalRound.current
    val locale = LocalConfiguration.current.locales[0]
    val all = Metrics.muscles(s.workout)
    val total = all.sumOf { it.sets }
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val title = stringResource(R.string.muscles)
    CapText { BoxWithConstraints(Modifier.fillMaxSize().semantics { paneTitle = title }) {
        val S = maxWidth.value
        val r = S / 2
        val f = density.fontScale.coerceAtMost(1.12f)   // CapText's cap
        val y0 = 30f * S / 192f
        val y1 = S - 24f
        val capped = androidx.compose.ui.unit.Density(density.density, f)
        val numStyle = Og.Number.merge(TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold))
        // The widest number as drawn (15 sp Bold), never narrower than 2.1 digits' room.
        val numW = maxOf(2.1f * 15f * f, all.take(5).maxOfOrNull {
            measurer.measure(Metrics.setsText(it.sets, locale), numStyle, density = capped, maxLines = 1).size.width / capped.density
        } ?: 0f)
        val lineH = 13f * 1.12f * f
        val nameStyle = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold, lineHeight = 13.sp * 1.12f,
            hyphens = Hyphens.Auto, lineBreak = LineBreak.Paragraph)
        // Left and right edge of a row whose band is [yT, yB]: inside the circle, or the square's fixed margins.
        fun edges(yT: Float, yB: Float): Pair<Float, Float> {
            if (!round) return 24f to S - 22f
            val d = maxOf(kotlin.math.abs(yT - r), kotlin.math.abs(yB - r))
            val h = kotlin.math.sqrt(maxOf(r * r - d * d, 0f))
            return maxOf(r - h + 8f, 30f) to minOf(r + h - 8f, S - 24f)
        }
        // Each row's width comes from an estimated band; its name is measured there for its real height.
        val est = 13f * f * 1.3f + 4f
        var yy = y0 + 2f
        val cand = all.take(5).map { m ->
            val (l, rt) = edges(yy, yy + est)
            val nameW = rt - l - 7f - numW - 7f - 7f
            val lines = with(density) { measurer.measure(m.name, nameStyle, maxLines = 3, density = capped, constraints = Constraints(maxWidth = maxOf(nameW, 1f).dp.roundToPx())).lineCount }
            val h = maxOf(lines * lineH, 18f * f) + 4f
            yy += h + 2f
            Triple(m, l to rt, h)
        }
        val n = Metrics.rowsThatFit(cand.map { it.third }, y1 - y0 - 2f, 2f, 14f * f + 2f, total = all.size)
        val rows = cand.take(n)
        // Right to left the page dots move to the left rim, so the arc takes the right one.
        Canvas(Modifier.fillMaxSize().clearAndSetSemantics {}) { scale(if (layoutDirection == LayoutDirection.Rtl) -1f else 1f, 1f) {
            val track = if (rows.isEmpty()) (if (dim) Color(0xFF222222) else Og.Surface2) else if (dim) Color(0xFF2A2A2A) else Og.Surface2
            val w = (if (dim) 3.dp else 7.dp).toPx()
            val circle = size.width / 2 - 6.dp.toPx()
            // The arc runs 140 degrees up the left rim: 334 (top) down to 194 on the clock, so the top muscle starts at the top.
            fun seg(from: Float, len: Float, c: Color) {
                if (len <= 0f) return
                if (round) drawArc(c, startAngle = 334f - from - len - 90f, sweepAngle = len, useCenter = false,
                    topLeft = Offset(size.width / 2 - circle, size.height / 2 - circle), size = androidx.compose.ui.geometry.Size(circle * 2, circle * 2),
                    style = Stroke(w, cap = StrokeCap.Round))
                else {
                    val bar = (y1 - y0).dp.toPx()
                    val ya = y0.dp.toPx() + bar * from / 140f
                    drawLine(c, Offset(10.dp.toPx(), ya), Offset(10.dp.toPx(), ya + bar * len / 140f), w, StrokeCap.Round)
                }
            }
            if (rows.isEmpty()) seg(0f, 140f, track)
            else {
                var at = 0f
                rows.forEachIndexed { i, (m, _, _) ->
                    val len = 140f * (m.sets / total).toFloat()
                    seg(at, maxOf(len - 3f, 0.5f), a.accent.copy(alpha = shade(i, dim)))
                    at += len
                }
                if (at < 139.9f) seg(at, 140f - at - 3f, track)
            }
        } }
        if (rows.isEmpty()) {
            Text(stringResource(R.string.no_sets_yet), color = Og.Label2, fontSize = 15.sp, fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(start = 34.dp, end = 24.dp, top = (y0 + 8f).dp))
        } else {
            var y = y0 + 2f
            rows.forEachIndexed { i, (m, lr, h) ->
                val c = a.accent.copy(alpha = shade(i, dim))
                val num = Metrics.setsText(m.sets, locale)
                val said = "${m.name}, ${stringResource(R.string.n_sets, num)}"
                val txt = Og.Text.copy(alpha = if (dim) 0.75f else 1f)
                Row(Modifier.offset(lr.first.dp, y.dp).width((lr.second - lr.first).dp).height(h.dp).padding(vertical = 2.dp)
                    .clearAndSetSemantics { contentDescription = said },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(c))
                    Text(num, style = Og.Number, fontSize = 15.sp, fontWeight = FontWeight.Bold,
                        color = if (i == 0 && !dim) a.accent else txt, textAlign = TextAlign.End, maxLines = 1, softWrap = false, modifier = Modifier.width(numW.dp))
                    Text(m.name, style = nameStyle, color = txt, maxLines = 3)   // "Schräge Bauch-muskeln" needs three
                }
                y += h + 2f
            }
            if (rows.size < all.size) Text(stringResource(R.string.n_more, all.size - rows.size), color = Og.Label2, fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold, modifier = Modifier.offset((rows.last().second.first + numW + 14f).dp, y.dp))
        }
    } }
}

/** The numbers of the whole workout, like Apple Workout's: the time as the hero, then heart rate, volume, sets. */
@Composable
fun MetricsPage() {
    val s by WearStore.state.collectAsState()
    val hr by WearStore.heartRate.collectAsState()
    val kcal by WearStore.calories.collectAsState()
    val dim = LocalAmbient.current
    val w = s.workout ?: return
    val now = rememberNow()
    // Only once Health Services measures them (not while another app records the workout), and the phone's switch is on.
    val showKcal = kcal != null && s.settings.show?.showKcal != false
    val start = WearStore.workoutStart() ?: now
    // Paused on the phone (#976): the clock stands at the pause.
    val at = w.pausedAt?.takeIf { it > 0 }?.toLong() ?: now
    val (done, total) = SessionCore.progress(s)
    val sum = SessionCore.summary(w, now.toDouble())
    val locale = LocalConfiguration.current.locales[0]
    val round = LocalRound.current
    CapText { BoxWithConstraints(Modifier.fillMaxSize()) {
        val showHr = s.settings.show?.showHr != false
        val rows = (if (showHr) 1 else 0) + (if (showKcal) 1 else 0) + (if (sum.volume > 0) 1 else 0) + 1
        // The time is the hero (1.7 rows); the rows share what is left of the height, like the Apple Watch's page.
        val unit = (maxHeight.value - 30f - (if (round) 26f else 12f)) / (2.04f + 0.95f * rows)
        val time = clock(((at - start) / 1000).coerceAtLeast(0))
        val fs = LocalDensity.current.fontScale
        // dp sizes, so the font scale is taken back out; the time also has to fit the width.
        val hero = minOf(68f, 1.7f * unit, (maxWidth.value * (if (round) 1 - TopLine.ROUND_INSET else 1f) - (if (round) 10f else 20f)) / (time.length * 0.62f))
        val rowSize = minOf(40f, unit)
        val pageW = maxWidth.value; val pageH = maxHeight.value
        // Left-aligned rows on a round screen: the last one sits where the circle has closed in again,
        // so the inset follows the width ("2/14" lost a corner of its 2 on a 40 mm watch).
        Column(Modifier.fillMaxSize().padding(start = if (round) (maxWidth.value * TopLine.ROUND_INSET).dp else 10.dp, end = 10.dp, top = 30.dp), verticalArrangement = Arrangement.spacedBy(0.dp)) {
            // Always On: grey like the rest's time, not a big lit yellow.
            Text(time, style = Og.Number, fontSize = (hero / fs).sp, maxLines = 1,
                color = if (dim) Og.Text.copy(alpha = 0.75f) else Og.Yellow, modifier = Modifier.semantics { contentDescription = "" })
            // Each row's left edge where the circle is at that row's foot: the last rows sit low, where
            // it has closed in ("3/14" lost its 3 on a 192 dp Wear OS 3 watch, watch round 1.4.5).
            val base = if (round) pageW * TopLine.ROUND_INSET else 0f
            var foot = 30f + hero * RoundEdge.LINE
            // The right side closes in as much: the row's room ends there too, and a row too wide shrinks (MetricRow).
            fun edge(): Modifier {
                foot += rowSize * RoundEdge.LINE
                if (!round) return Modifier
                val inset = RoundEdge.inset(pageW, pageH, foot) + 4f
                return Modifier.padding(start = (inset - base).coerceAtLeast(0f).dp, end = (inset - 10f).coerceAtLeast(0f).dp)
            }
            if (showHr) MetricRow(hr?.toString() ?: "‒‒", null, G.HEART, rowSize, Og.Red, edge())
            if (showKcal) MetricRow(Math.round(kcal ?: 0.0).toString(), "KCAL", null, rowSize, Og.Text, edge())
            if (sum.volume > 0) MetricRow(java.text.NumberFormat.getIntegerInstance(locale).format(Math.round(sum.volume)), w.unit.uppercase(), null, rowSize, Og.Text, edge())
            MetricRow("$done/$total", stringResource(R.string.sets).uppercase(), null, rowSize, Og.Text, edge())
        }
    } }
}

/** Measures metric rows with the screen's own text style. */
private class RowMeter(val m: androidx.compose.ui.text.TextMeasurer, val d: androidx.compose.ui.unit.Density, val base: androidx.compose.ui.text.TextStyle)

@Composable
private fun rememberRowMeter() = RowMeter(androidx.compose.ui.text.rememberTextMeasurer(), LocalDensity.current, androidx.wear.compose.material3.LocalTextStyle.current)

/** A metric row's width in dp at [size]: the number, the 4 dp gap, the glyph, the label (never under 12 sp). */
private fun RowMeter.width(value: String, unit: String?, glyph: Boolean, size: Float): Float {
    fun w(t: String, st: androidx.compose.ui.text.TextStyle) = with(d) { m.measure(t, st, maxLines = 1, softWrap = false).size.width.toDp().value }
    return w(value, base.merge(Og.Number).copy(fontSize = (size / d.fontScale).sp)) + 4f + (if (glyph) size * 0.45f else 0f) +
        (if (unit != null) w(unit, base.copy(fontSize = unitSp(size, d.fontScale).sp, fontWeight = FontWeight.SemiBold)) else 0f)
}

private fun unitSp(size: Float, fontScale: Float) = (size * 0.42f).coerceAtLeast(12f) / fontScale

@Composable
private fun MetricRow(value: String, unit: String?, glyph: G?, size: Float, color: Color, modifier: Modifier = Modifier) {
    val dim = LocalAmbient.current
    val fs = LocalDensity.current.fontScale
    BoxWithConstraints(modifier) {
        // Measured: a row wider than its column (a long time, a long label) shrinks instead of wrapping.
        // Spare room: the measure came out short of what is drawn, more so with a larger font
        // (454 px emulator: "SETS" cut at its S at 1.0, again at the largest font size).
        val need = rememberRowMeter().width(value, unit, glyph != null, size) * 1.12f * fs.coerceAtLeast(1f)
        val s = if (need > maxWidth.value) size * maxWidth.value / need else size
        Row(verticalAlignment = Alignment.Bottom, modifier = Modifier.semantics(mergeDescendants = true) {}) {
            Text(value, style = Og.Number, fontSize = (s / fs).sp, color = color.copy(alpha = if (dim) 0.75f else 1f), maxLines = 1, softWrap = false)
            Spacer(Modifier.width(4.dp))
            if (glyph != null) Glyph(glyph, color, (s * 0.45f).dp, Modifier.padding(bottom = (s * 0.18f).dp))
            if (unit != null) Text(unit, color = color, fontSize = unitSp(s, fs).sp, fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false,
                modifier = Modifier.padding(bottom = (s * 0.12f).dp))
        }
    }
}

/**
 * Now playing: a small remote for music on the watch (previous, play or pause, next, the volume:
 * media keys to the watch's media session, the same as a headset's buttons), and one tap to the
 * system's Media Controls app, which is where music playing on the phone is controlled from the
 * wrist. Reading which song another app plays would take notification access, a lot to ask of a
 * gym app, so the page says where the music is instead: on the watch, or (if nothing plays here)
 * probably on the phone.
 */
@Composable
fun MediaPage() {
    val ctx = LocalContext.current
    val audio = remember { ctx.getSystemService(android.content.Context.AUDIO_SERVICE) as android.media.AudioManager }
    val controls = remember { MediaControls.intent(ctx) }
    var here by remember { mutableStateOf(audio.isMusicActive) }
    // Whether something plays on the watch, looked at again every 2 s while the page is up.
    LaunchedEffect(Unit) { while (true) { here = audio.isMusicActive; kotlinx.coroutines.delay(2_000) } }
    fun key(code: Int) {
        try {
            audio.dispatchMediaKeyEvent(android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN, code))
            audio.dispatchMediaKeyEvent(android.view.KeyEvent(android.view.KeyEvent.ACTION_UP, code))
        } catch (_: Exception) {}
    }
    fun vol(d: Int) {
        try {
            audio.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC,
                if (d > 0) android.media.AudioManager.ADJUST_RAISE else android.media.AudioManager.ADJUST_LOWER, android.media.AudioManager.FLAG_SHOW_UI)
        } catch (_: Exception) {}
    }
    val a = LocalAccent.current
    val dim = LocalAmbient.current
    val list = rememberTransformingLazyColumnState()
    // Nothing on the watch: the phone's music is the likely one, so Media Controls comes first.
    val openFirst = controls != null && !here && !dim
    @Composable fun OpenControls() {
        RowButton(stringResource(R.string.media_open), Modifier.fillMaxWidth()) { try { ctx.startActivity(controls) } catch (_: Exception) {} }
    }
    OgList(
        state = list, modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 30.dp, bottom = 34.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { Text(stringResource(R.string.media_now_playing), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1) }
        item { Quiet(stringResource(if (here) R.string.media_on_watch else R.string.media_phone_hint), 12.sp, lines = 3) }
        if (openFirst) item { OpenControls() }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                EdgeButton(stringResource(R.string.media_prev), glyph = G.PREV) { key(android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS) }
                val said = stringResource(R.string.media_play)
                Box(
                    Modifier.size(56.dp).clip(CircleShape).background(if (dim) Color.Transparent else a.accent).border(if (dim) 1.5.dp else 0.dp, a.accent, CircleShape)
                        .combinedClickable(role = Role.Button) { key(android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) }
                        .semantics { contentDescription = said },
                    contentAlignment = Alignment.Center,
                ) { Glyph(G.PLAY_PAUSE, if (dim) a.accent else a.on, 24.dp) }
                EdgeButton(stringResource(R.string.media_next), glyph = G.NEXT) { key(android.view.KeyEvent.KEYCODE_MEDIA_NEXT) }
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                EdgeButton(stringResource(R.string.media_quieter), glyph = G.MINUS, size = 40.dp) { vol(-1) }
                EdgeButton(stringResource(R.string.media_louder), glyph = G.PLUS, size = 40.dp) { vol(1) }
            }
        }
        if (controls != null && !openFirst && !dim) item { OpenControls() }
    }
}

/* ---------- "Still training?" / "Looks like you left the gym" ---------- */

/**
 * A card instead of a system alert (forgotten workouts, WatchLogic Idle). Finish goes to the
 * Overview's hold, so nothing ends in one tap. Nobody answers: the workout ends by itself at the
 * time it says (with a phone from 1.4.5 on), saved at its last set plus the rest.
 */
@Composable
fun IdlePrompt() {
    val minutes by WearStore.idleMinutes.collectAsState()
    val left by WearStore.idleLeft.collectAsState()
    val endsAt by WearStore.idleEndsAt.collectAsState()
    val clock = endsAt?.let { java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(it)) }
    val list = rememberTransformingLazyColumnState()
    OgList(
        state = list, modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = if (LocalRound.current) ListTop else 34.dp, bottom = 36.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        item {
            // The top of a round screen is its narrowest part: a smaller title with a round-safe inset.
            // "Looks like you left" reached the bezel on a 40 mm watch and lost the corner of its L.
            val title = stringResource(if (left) R.string.left_gym else R.string.still_training)
            val measurer = androidx.compose.ui.text.rememberTextMeasurer()
            val density = LocalDensity.current
            val base = androidx.wear.compose.material3.LocalTextStyle.current.merge(androidx.compose.ui.text.TextStyle(fontWeight = FontWeight.Bold))
            val word = TitleFit.longestWord(title)
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                // Wrapped between words only: a long word makes the title smaller, not broken in two.
                val fit = TitleFit.of(16f, maxWidth.value, if (LocalRound.current) 28f else 14f, 6f) { sp ->
                    with(density) { measurer.measure(word, base.copy(fontSize = sp.sp), maxLines = 1, softWrap = false).size.width.toDp().value }
                }
                Text(title, fontSize = fit.sp.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, maxLines = 4,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = fit.inset.dp))
            }
        }
        when {
            clock != null -> item { Quiet(stringResource(if (left) R.string.left_ends_at else R.string.idle_ends_at, clock), 12.sp, lines = 6) }
            minutes > 0 -> item { Quiet(stringResource(R.string.no_set_for, minutes), 12.sp, lines = 3) }
        }
        if (left) {
            item {
                PrimaryButton(stringResource(R.string.finish_now), Modifier.fillMaxWidth().padding(top = 4.dp)) {
                    WearStore.keepGoing(); WearStore.page.value = Page.OVERVIEW
                }
            }
            item { RowButton(stringResource(R.string.keep_going), Modifier.fillMaxWidth()) { WearStore.keepGoing() } }
        } else {
            item { PrimaryButton(stringResource(R.string.keep_going), Modifier.fillMaxWidth().padding(top = 4.dp)) { WearStore.keepGoing() } }
            item {
                RowButton(stringResource(R.string.finish_workout), Modifier.fillMaxWidth()) {
                    WearStore.keepGoing(); WearStore.page.value = Page.OVERVIEW
                }
            }
        }
    }
}

/* ---------- the summary: SummaryMedal.kt ---------- */

/** "52 min", "1 hr 5 min", in the app's language. */
fun duration(seconds: Double, locale: java.util.Locale): String {
    val mins = kotlin.math.max(1L, Math.round(seconds / 60))
    val f = android.icu.text.MeasureFormat.getInstance(locale, android.icu.text.MeasureFormat.FormatWidth.SHORT)
    return if (mins >= 60) f.formatMeasures(android.icu.util.Measure(mins / 60, android.icu.util.MeasureUnit.HOUR),
        android.icu.util.Measure(mins % 60, android.icu.util.MeasureUnit.MINUTE))
    else f.format(android.icu.util.Measure(mins, android.icu.util.MeasureUnit.MINUTE))
}
