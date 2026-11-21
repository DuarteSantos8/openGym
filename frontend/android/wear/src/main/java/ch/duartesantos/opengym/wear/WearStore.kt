package ch.duartesantos.opengym.wear

import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.provider.Settings
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.UUID
import kotlin.math.roundToInt

/**
 * A rest running on the watch: until `endsAt` (ms), out of `total` seconds, started at `startedAt`.
 * `pausedLeft` (ms): paused on the phone (protocol 2), the countdown stands there, no alarm.
 */
data class Rest(val endsAt: Long, val total: Int, val startedAt: Long = endsAt - total * 1000L, val pausedLeft: Long? = null,
    /** The net seconds −15 and +15 moved this rest by (the chip after "Rest"); a rest from the phone starts at 0. */
    val shift: Int = 0) {
    /** What is left at `now` (ms), the pause's own while paused. */
    fun leftMs(now: Long): Long = pausedLeft ?: (endsAt - now)
}

/** A timed set running: from `startedAt` until `endsAt` (ms). */
data class Hold(val startedAt: Long, val endsAt: Long)

/** The 3-2-1 before a workout started here: when it began, and what starts after it. */
data class CountIn(val from: Long, val session: ReadySession? = null, val bw: Double? = null)

/** A done set open on the set page to be fixed: its numbers, the side, and what was logged. */
data class Fix(val ref: SetRef, val side: String?, val w: Double, val r: Double, val sec: Double,
               val from: SetFix.Numbers, val effort: Double? = null, val loggedEffort: Double? = null) {
    val changed get() = w != (from.w ?: 0.0) || r != (from.r ?: 0.0) || sec != (from.sec ?: 0.0) ||
        SetFix.changedEffort(effort, loggedEffort) != null
}

/** The session screen's pages, side by side like Apple Workout: Overview ← Set → Metrics → Media. */
enum class Page { OVERVIEW, SET, METRICS, MEDIA }

/**
 * The watch app's one copy of the session (the Apple Watch's SessionStore): the state, saved after
 * every change so a relaunch mid-workout loses nothing; the rest, the hold and the 3-2-1; ‹ › and
 * the set being fixed; the effort chips; the weigh-in; "All done?"; the summary at the end. The
 * rules are SessionCore's and WatchLogic's; the events they return go to the phone (PhoneLink).
 */
object WearStore {
    private lateinit var app: Context
    private lateinit var prefs: SharedPreferences
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _state = MutableStateFlow(SessionState())
    val state: StateFlow<SessionState> = _state
    private val _rest = MutableStateFlow<Rest?>(null)
    val rest: StateFlow<Rest?> = _rest
    private val _hold = MutableStateFlow<Hold?>(null)
    val hold: StateFlow<Hold?> = _hold
    private val _countIn = MutableStateFlow<CountIn?>(null)
    val countIn: StateFlow<CountIn?> = _countIn
    /** The hold's 3-2-1 (the phone's "timed holds start by themselves"): when it began. */
    private val _holdCountIn = MutableStateFlow<Long?>(null)
    val holdCountIn: StateFlow<Long?> = _holdCountIn
    /** "Go!" in the full ring, for a moment as a workout or a hold starts. */
    val goAt = MutableStateFlow<Long?>(null)
    private val _summary = MutableStateFlow<WorkoutSummary?>(null)
    val summary: StateFlow<WorkoutSummary?> = _summary
    private val _heartRate = MutableStateFlow<Int?>(null)
    val heartRate: StateFlow<Int?> = _heartRate
    // heartRate skips equal values; this counts every reading so the Pulse page redraws on each
    private val _readingCount = MutableStateFlow(0)
    val readingCount: StateFlow<Int> = _readingCount
    /** Whether the phone is connected right now. */
    val phoneNear = MutableStateFlow(true)

    val page = MutableStateFlow(Page.SET)
    val draft = MutableStateFlow(Draft())
    val fix = MutableStateFlow<Fix?>(null)
    /** The set logged last here (its side), and what the rest's chips rated it. */
    val lastLogged = MutableStateFlow<SetRef?>(null)
    private var lastSide: String? = null
    val lastRated = MutableStateFlow<Double?>(null)
    /** Which way the set page last moved (‹ -1, › and Done +1): the set's lines come in from there. */
    val lastStep = MutableStateFlow(1)
    /** The daily check-in before a workout started here (#1535): the question up (DailyForm.keys) and the answers so far. */
    val checkinFor = MutableStateFlow<ReadySession?>(null)
    val checkinStep = MutableStateFlow(0)
    private val checkinAnswers = mutableMapOf<String, Int>()
    /** The weigh-in before a workout started here, and the body weight on its crown. */
    val weighInFor = MutableStateFlow<ReadySession?>(null)
    /** Every routine the phone sent as a file (kept in filesDir/routines.json across launches). */
    val routines = MutableStateFlow<RoutinesFile?>(null)
    val bodyWeight = MutableStateFlow(70.0)
    /** "Still training?": no set for a while (forgotten workouts, WatchLogic Idle). */
    val askDone = MutableStateFlow(false)
    val idleMinutes = MutableStateFlow(0)
    /** The question is "Looks like you left the gym" (the phone walked out of the gym). */
    val idleLeft = MutableStateFlow(false)
    /** When the workout ends by itself if nobody answers (ms), null when it never does (an older phone). */
    val idleEndsAt = MutableStateFlow<Long?>(null)
    /** Always On (wrist down): outlines, nothing moves (MainActivity's AmbientLifecycleObserver). */
    val ambient = MutableStateFlow(false)

    // Heart-rate readings since the workout started, for a set's avg/max and the summary's.
    private val readings = ArrayDeque<Pair<Long, Int>>()
    private var setFrom = 0L
    private var seenAt = 0L
    /** The last change to the running workout, made here or from the phone (the Apple Watch's activityAt). */
    private var activityAt = 0L
    /** Three hours with nothing happening in the workout: the heart-rate sensor rests (SensorPlan, WorkoutService.sync). */
    @Volatile var sensorsResting = false
        private set
    private var idleSnooze = 0L
    /** The screenshot rig put a screen up (debug builds): the idle clock leaves it alone. */
    private var demoOn = false
    // Snapshot state, so the set page sees a set picked in the same exercise (a skipped one leaves no other trace).
    private val picked = androidx.compose.runtime.mutableStateMapOf<Int, Int>()
    private var phoneRestEnd: Double? = null
    /** The id of the last set ticked here until a snapshot names it applied (the phone's rest for it is ours). */
    private var echoOf: String? = null
    private var lastTickAt = 0L
    /** The rest's newest change this watch made or followed, on the phone's clock (protocol 2), and its workout. */
    private var restAt = 0.0
    private var restAtWid: String? = null
    /** How far this clock is off the phone's (ClockOffset), and the newest snapshot stamp per phone (SnapshotOrder). */
    private var clock = ClockSamples()
    private var snapAt: Map<String, Long> = emptyMap()
    private val touchLock = TouchLock()
    private val homeLock = TouchLock()
    private var restJob: Job? = null
    private var holdJob: Job? = null
    /** The set the running hold (or its 3-2-1) logs: if the phone logged it first, that is over (HoldSet). */
    private var holdFor: HoldSet? = null
    private var countJob: Job? = null
    private var idleJob: Job? = null
    private var refreshJob: Job? = null

    @Synchronized fun init(ctx: Context) {
        if (::app.isInitialized) return
        app = ctx.applicationContext
        prefs = app.getSharedPreferences("opengym-wear", Context.MODE_PRIVATE)
        prefs.getString("state", null)?.let { json ->
            try { _state.value = WireJson.decodeFromString(SessionState.serializer(), json) } catch (_: Exception) {}
        }
        routinesFile().takeIf { it.exists() }?.let { f -> try { routines.value = WireJson.decodeFromString(RoutinesFile.serializer(), f.readText()) } catch (_: Exception) {} }
        kcal.lose(_state.value.workout?.id)
        // Events still waiting from the last run (sent then, never applied on the phone): out again.
        PhoneLink.flush(app)
        restAt = prefs.getString("restAt", null)?.toDoubleOrNull() ?: 0.0
        restAtWid = prefs.getString("restAtWid", null)
        clock = prefs.getString("clockSamples", null)?.let { try { WireJson.decodeFromString(ClockSamples.serializer(), it) } catch (_: Exception) { null } } ?: ClockSamples()
        snapAt = prefs.getString("snapAt", null)?.let { j ->
            try { WireJson.decodeFromString(SnapStamps.serializer(), j).at } catch (_: Exception) { null }
        } ?: emptyMap()
        // A removal whose Undo time the app did not live through: it goes out now (after `clock`, for its `off`).
        val held = SetMenu.held(_state.value)
        for (id in held) {
            val (next, ev) = SetMenu.release(_state.value, id)
            _state.value = next
            ev?.let { PhoneLink.send(app, it) }
        }
        if (held.isNotEmpty()) prefs.edit().putString("state", WireJson.encodeToString(SessionState.serializer(), _state.value)).apply()
        val endsAt = prefs.getLong("restEndsAt", 0)
        val pausedLeft = prefs.getLong("restPausedLeft", 0)
        if (pausedLeft > 0) armRest(Rest(now() + pausedLeft, prefs.getInt("restTotal", 90), pausedLeft = pausedLeft))
        else if (endsAt > now()) armRest(Rest(endsAt, prefs.getInt("restTotal", 90)))
        phoneRestEnd = prefs.getString("phoneRestEnd", null)?.toDoubleOrNull()
        setFrom = now()
        seenAt = now()
        // A workout restored from yesterday, never finished: the sensor waits for something to happen in it.
        sensorsResting = SensorPlan.idle(_state.value.workout, null, now().toDouble(), busy = _rest.value != null)
        loadTargets()
        watchIdle()
    }

    val lang: String? get() = _state.value.settings.lang

    /**
     * The watch says it is there (CheckIn): the phone's Settings then show when it last heard from
     * the watch, the one sign that the two really talk. From the app coming to the front.
     */
    fun checkIn(version: String) {
        if (!::app.isInitialized || demoOn) return
        val at = now()
        if (!CheckIn.due(prefs.getLong("checkInAt", 0), prefs.getString("checkInVersion", null), version, at)) return
        prefs.edit().putLong("checkInAt", at).putString("checkInVersion", version).apply()
        PhoneLink.send(app, CheckIn.event(version, at, UUID.randomUUID().toString(), routinesReport()))
        reportedRoutines = routinesReport()
    }

    private var reportedRoutines: Pair<String, Int>? = null
    private fun routinesReport() = Plan.routinesReport(_state.value.ready, _state.value.routinesHash, routines.value)

    /** A new routines file, or a snapshot that makes the file count: the phone's settings are told now, not at the next launch. */
    fun reportRoutines() {
        if (!::app.isInitialized || demoOn || routinesReport() == reportedRoutines) return
        reportedRoutines = routinesReport()
        PhoneLink.send(app, CheckIn.event(prefs.getString("checkInVersion", "") ?: "", now(), UUID.randomUUID().toString(), reportedRoutines))
    }

    /** Android's "Remove animations": only short fades then (ui/Motion.kt). */
    fun reduceMotion(ctx: Context): Boolean = try {
        Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    } catch (_: Exception) { false }

    /* ---------- what the screens read ---------- */

    val entryIndex get() = _state.value.entryIndex
    fun entry(): Entry? = _state.value.workout?.entries?.getOrNull(entryIndex)
    fun setIndex(ei: Int = entryIndex): Int? = SessionCore.setIndex(_state.value, ei, picked[ei])
    /** The set on the set page: the one being fixed, else the one up next. */
    fun shownRef(): SetRef? = fix.value?.ref ?: setIndex()?.let { SetRef(entryIndex, it) }
    fun touchAllowed() = touchLock.allows(now())

    /** The crown is dead for a moment after a rest ends under an armed effort: the leftover turn moves nothing. */
    private val crownLock = TouchLock()
    fun lockCrown() = crownLock.lock(now(), Effort.CROWN_LOCK_MS)
    fun crownAllowed() = crownLock.allows(now())
    fun canStep(d: Int) = target(d) != null

    /** When the workout started (the phone's start, else when this watch first had it). */
    fun workoutStart(): Long? = _state.value.workout?.let { w -> w.start?.takeIf { it > 0 }?.toLong() ?: seenAt }

    /** The rest's chips: the profile rates effort and the set just done is a work set. */
    fun canRateLast() = Effort.canRate(_state.value, lastLogged.value)

    private fun settleEndPage() { Overview.endPage(_state.value, lastLogged.value)?.let { page.value = it } }

    /* ---------- from the phone ---------- */

    /**
     * The phone's snapshot (the Apple Watch's JSON), over what the watch has. `source` and `at`: the
     * phone's node and its stamp (an older one than the newest applied is skipped, SnapshotOrder);
     * `viaMessage`: it came as a message, so it is on time and tells how far the clocks are apart.
     */
    fun applySnapshotJson(json: String, source: String? = null, at: Long? = null, viaMessage: Boolean = false) {
        val snap = Snapshot.parse(json) ?: return
        val step = SnapshotIn.take(snapAt, clock, source, at, viaMessage, now(), snap.now)
        if (step.clock != clock) {
            clock = step.clock
            prefs.edit().putString("clockSamples", WireJson.encodeToString(ClockSamples.serializer(), clock)).apply()
        }
        if (!step.apply) return
        if (step.stamps != snapAt) {
            snapAt = step.stamps
            prefs.edit().putString("snapAt", WireJson.encodeToString(SnapStamps.serializer(), SnapStamps(snapAt))).apply()
        }
        val off = clockOff()
        val before = _state.value
        val after = SessionCore.applySnapshot(before, snap, off)
        val gone = before.workout
        // Another workout, or none: a removal held for Undo was the old one's (its Undo would point into this one).
        if (gone?.id != after.workout?.id) { undo.flush(); clearRemoval() }
        // The phone ended the workout the watch had (finished or discarded there).
        if (gone != null && after.workout == null) {
            closeRest(now())
            val discarded = snap.discarded?.contains(gone.id) == true
            _summary.value = if (discarded) null else SessionCore.summary(gone, now().toDouble(), endedOnPhone = true, hr = hrOf(0), kcal = _calories.value)
            stopHold(); stopHoldCount(); stopRest(); closeFix()
            readings.clear()
        }
        if (gone?.id != after.workout?.id && after.workout != null) {
            // Another workout: the last one's rest ends here, and its stamp with it (protocol 2, rule 2).
            if (gone != null) { closeRest(now()); stopRest() }
            noteRestAt(0.0, after.workout.id)
            readings.clear(); setFrom = now(); seenAt = now(); _summary.value = null; restAfter = null
            kcal.switchTo(after.workout.id); _calories.value = null
            picked.clear(); closeFix(); page.value = Page.SET; lastLogged.value = null; lastSide = null
        }
        // Sets ticked on the phone while this watch runs the workout: their heart rate is the watch's (setHr).
        val ticks = SessionCore.phoneTicks(before.workout, after.workout)
        after.workout?.id?.let { wid -> ticks.forEach { phoneTicked(it, wid, snap.active?.rest != null, off) } }
        val active = snap.active
        val phoneRest = active?.rest?.endsAt
        // The first snapshot that applied our latest tick carries the rest the phone started for
        // it: an echo of the watch's own rest, which must not undo a ±15 or Skip pressed since.
        val echo = echoOf != null && snap.acked?.contains(echoOf) == true
        if (echo) echoOf = null
        val ownWorkout = active != null && after.workout?.id == active.id
        // Protocol 2: one rest, followed when the phone's change is newer than this watch's (RestFollow).
        val follow = if (ownWorkout) RestFollow.of(active!!, restAtFor(after.workout?.id), off,
            _rest.value?.takeIf { it.pausedLeft == null }?.endsAt, _rest.value?.pausedLeft) else RestFollow.Legacy
        when (follow) {
            is RestFollow.Run -> {
                noteRestAt(follow.restAt, after.workout?.id)
                if (follow.endsAt <= now() + 500) { if (_rest.value != null) endRestFromPhone() }
                else if (follow.restart) {
                    val total = follow.total ?: _rest.value?.total ?: ((follow.endsAt - now()) / 1000).toInt().coerceAtLeast(1)
                    // The same rest moved or resumed on the phone keeps its ±15; one after a set logged there starts at 0 (Apple Watch alike).
                    armRest(Rest(follow.endsAt, total, shift = if (ticks.isEmpty()) _rest.value?.shift ?: 0 else 0))
                }
            }
            is RestFollow.Pause -> { noteRestAt(follow.restAt, after.workout?.id); pauseRest(follow.leftMs) }
            is RestFollow.End -> { noteRestAt(follow.restAt, after.workout?.id); if (_rest.value != null) endRestFromPhone() }
            RestFollow.Ignore -> {}
            RestFollow.Legacy -> legacyRest(snap, after, phoneRest, echo)
        }
        commit(after)
        // The phone logged the set a hold (or its 3-2-1) here runs for: this one ends with it, unlogged.
        // Then the next timed set may be due its own 3-2-1, which the rest's end could not start before this.
        if (holdFor?.openIn(after) == false) { stopHold(); stopHoldCount(); autoHoldIfDue() }
        reportRoutines()
        // A set being fixed that is no longer done (unticked on the phone): nothing left to fix.
        fix.value?.let { f -> if (fixRow(f.ref) == null) closeFix() }
        // A set logged on the phone ends a removal's Undo too (after commit: the release is on this state).
        if (ticks.isNotEmpty()) flushRemoval()
        ticks.lastOrNull()?.let { followPhoneTick(it) }
        if (after.workout != null && after.workout != before.workout) noteActivity()
        loadTargets()
        // What the phone has applied leaves the outbox; what it lacks goes out again.
        PhoneLink.acked(app, snap.acked)
    }

    /**
     * Protocol 1 (a phone without `restAt`): a rest end in a snapshot is followed once (RestMath.follows),
     * the echo of the watch's own tick is remembered, not followed, and a phone Skip ends the rest (#1165).
     */
    private fun legacyRest(snap: Snapshot, after: SessionState, phoneRest: Double?, echo: Boolean) {
        val active = snap.active
        if (phoneRest != null && after.workout?.id == active?.id) {
            if (echo && RestMath.follows(phoneRest, phoneRestEnd)) {
                phoneRestEnd = phoneRest
                prefs.edit().putString("phoneRestEnd", phoneRest.toString()).apply()
            } else if (RestMath.follows(phoneRest, phoneRestEnd)) {
                phoneRestEnd = phoneRest
                prefs.edit().putString("phoneRestEnd", phoneRest.toString()).apply()
                val end = phoneRest.toLong()
                if (end > now() && _rest.value?.endsAt != end) startRest(((end - now()) / 1000).toInt().coerceAtLeast(1), end)
            }
        } else if (phoneRestEnd != null) {
            // Skipped on the phone: the watch's rest ends too, as the rest's own end would (#1149).
            if (active != null && after.workout?.id == active.id && _rest.value != null &&
                RestMath.phoneSkipped(phoneRestEnd, phoneRest, active.restPaused == true, now())) {
                closeRest(now()); stopRest(); setFrom = now(); autoHoldIfDue()
            }
            // Paused is not over: keep the end so a Skip pressed while paused is still seen.
            if (active?.restPaused != true) { phoneRestEnd = null; prefs.edit().remove("phoneRestEnd").apply() }
        }
    }

    /** The phone ended the rest (its Skip, or its rest ran out): as this watch's own Skip ends it, with no event back. */
    private fun endRestFromPhone() {
        closeRest(now()); stopRest(); setFrom = now(); autoHoldIfDue()
    }

    /** This watch's clock minus the phone's (ms), as it works it out (ClockOffset); 0 before it knows. */
    fun clockOff(): Long = if (::app.isInitialized) ClockOffset.off(clock, now()) else 0L

    /** The newest rest change for this workout (phone clock), 0 for another workout. */
    private fun restAtFor(wid: String?): Double = if (wid != null && wid == restAtWid) restAt else 0.0

    private fun noteRestAt(at: Double, wid: String?) {
        restAt = at; restAtWid = wid
        prefs.edit().putString("restAt", at.toString()).putString("restAtWid", wid).apply()
    }

    /** A rest change made here by the lifter at `t`: its stamp, and the `rest` event for the phone (protocol 2). */
    private fun sendRestChange(endsAt: Long?, t: Long = now()) {
        val wid = _state.value.workout?.id ?: return
        val off = clockOff()
        noteRestAt(RestEvents.stamp(t, off), wid)
        PhoneLink.send(app, RestEvents.rest(wid, endsAt, t, UUID.randomUUID().toString()))
    }

    /* ---------- the set up next ---------- */

    /** The numbers the crown starts from: the set's own target, kept while the same set is up. */
    fun loadTargets(force: Boolean = false) {
        val s = _state.value
        val e = entry() ?: return
        val si = setIndex()
        val row = si?.let { e.sets[it] } ?: e.sets.lastOrNull() ?: return
        val side = row.sideUp
        val key = Drafts.key(s.workout?.id, e.id, entryIndex, si, side)
        val one = side?.let { row.sides?.get(it) }
        // The same set keeps what the crown made of it; a plan changed on the phone under numbers
        // nobody touched here comes through (Drafts.next).
        draft.value = Drafts.next(draft.value, key, one?.w ?: row.w ?: 0.0, one?.r ?: row.r ?: 0.0, row.sec?.takeIf { it > 0 } ?: 30.0, force)
    }

    fun setDraft(d: Draft) { ackRestOver(); draft.value = d }

    /** Another exercise on the set page, picked by hand (an Overview row). */
    fun jump(ei: Int) {
        ackRestOver()
        if (_hold.value != null) return            // its seconds belong to the exercise on the set page
        closeFix()
        val s = _state.value
        val count = s.workout?.entries?.size ?: return
        commit(s.copy(entryIndex = ei.coerceIn(0, count)))
        touchLock.unlock()                         // picked by hand: the page is the lifter's own choice
        loadTargets(force = true)
        page.value = Page.SET
    }

    /** Where ‹ (-1) or › (+1) goes from the set on the page; from an exercise with nothing left, ‹ is its last set. */
    private fun target(d: Int): SetRef? {
        val w = _state.value.workout ?: return null
        val ref = shownRef()
        if (ref != null) {
            return SetNav.cross(w.entries, ref, d)
        }
        val e = entry() ?: return null
        return if (d < 0 && e.sets.isNotEmpty()) SetRef(entryIndex, e.sets.lastIndex) else null
    }

    fun step(d: Int) {
        ackRestOver()
        val to = target(d) ?: return
        lastStep.value = if (d < 0) -1 else 1
        open(to)
    }

    /** A set on the set page: a done one opens to be fixed, one still to do becomes the set up next. */
    fun open(ref: SetRef) {
        menuOpen.value = false
        ackRestOver()
        val row = fixRow(ref)
        if (row != null) {
            loadFix(ref, if (row.sides != null) "L" else null)
        } else {
            closeFix()
            if (ref.entry != entryIndex) commit(_state.value.copy(entryIndex = ref.entry))
            picked[ref.entry] = ref.set
            loadTargets(force = true)
        }
    }

    private fun fixRow(ref: SetRef): SetRow? =
        _state.value.workout?.entries?.getOrNull(ref.entry)?.sets?.getOrNull(ref.set)?.takeIf { it.done }

    private fun loadFix(ref: SetRef, side: String?) {
        val row = fixRow(ref)
        val n = row?.let { SetFix.logged(it, side) }
        if (n == null) { closeFix(); return }
        val logged = SetFix.loggedEffort(row, side, _state.value.settings.effort)
        fix.value = Fix(ref, side, n.w ?: 0.0, n.r ?: 0.0, n.sec ?: 0.0, n, logged, logged)
    }

    fun setFixSide(side: String) { fix.value?.let { loadFix(it.ref, side) } }
    fun editFix(f: Fix) { ackRestOver(); fix.value = f }
    fun closeFix() { fix.value = null; menuOpen.value = false }

    /** Save on a set being fixed: the phone gets it as the set done again (SetFix.correct). */
    fun saveFix() {
        val f = fix.value ?: return
        if (!f.changed) return
        val kind = _state.value.settings.effort
        val sent = SetFix.changedEffort(f.effort, f.loggedEffort)
        val rated = if (kind != null && sent != null) EffortRating(kind, sent) else null
        val (next, event) = SetFix.correct(_state.value, f.ref.entry, f.ref.set, f.side, SetFix.Numbers(f.w, f.r, f.sec), rated,
            now().toDouble(), UUID.randomUUID().toString(), clockOff())
        event ?: return
        PhoneLink.send(app, event)
        commit(next)
        if (f.ref == lastLogged.value && sent != null) lastRated.value = sent
        closeFix()
        noteActivity()
        Haptics.tick(app)
        loadTargets(force = true)
    }

    /** ‹ on the rest: the set just done, open to be fixed while the rest runs on. */
    fun fixLast() {
        ackRestOver()
        val ref = lastLogged.value ?: return
        lastStep.value = -1
        open(ref)
        val side = lastSide
        if (side != null && fix.value != null) setFixSide(side)
    }

    /**
     * The set just done gets this effort (its setDone again, as logged): a chip, or a burst of half steps sent once.
     * `ref` is the set the screen meant; a set done since is not rated by an old value. `tap` false is the burst's
     * own send: no buzz, and it does not silence the rest-over reminder. False if nothing was sent.
     */
    fun rateLast(v: Double, ref: SetRef? = lastLogged.value, tap: Boolean = true): Boolean {
        if (tap) ackRestOver()
        if (tap && !touchAllowed()) return false      // a burst going out as the rest ends (the page locks touches then) still lands
        val kind = _state.value.settings.effort ?: return false
        if (ref == null || ref != lastLogged.value) return false
        val row = _state.value.workout?.entries?.getOrNull(ref.entry)?.sets?.getOrNull(ref.set) ?: return false
        val n = SetFix.logged(row, lastSide) ?: return false
        val (next, event) = SetFix.correct(_state.value, ref.entry, ref.set, lastSide, n, EffortRating(kind, v),
            now().toDouble(), UUID.randomUUID().toString(), clockOff())
        event ?: return false
        PhoneLink.send(app, event)
        commit(next)
        lastRated.value = v
        if (tap) Haptics.tick(app)
        return true
    }

    /** The set up next, done: the numbers on the screen (a hold's seconds as it lasted). */
    fun completeSet(heldFor: Double? = null, held: Pair<Int, Int>? = null, heldW: Double? = null) {
        // A set logged ends a removal's Undo: Undo would put back the pointers from before this set.
        flushRemoval()
        val s0 = _state.value
        val w = s0.workout ?: return
        // A hold logs the set it started for, where it is now (the phone may have removed an earlier one).
        val ei = held?.first ?: entryIndex
        val e = w.entries.getOrNull(ei) ?: return
        val si = held?.second ?: setIndex(ei) ?: return
        val at = now()
        // A double tap on Done (a sweaty finger) is one set, not this one and the next; in a
        // superset the page flips to the partner, so a slower second tap waits too.
        if (heldFor == null && (at - lastTickAt < 700 || !touchAllowed())) return
        lastTickAt = at
        val from = setFrom
        closeRest(at)
        val d = draft.value
        val side = e.sets[si].sideUp
        var tw: Double? = null; var tr: Double? = null; var tsec: Double? = null
        if (e.isTimed) {
            tsec = heldFor ?: d.sec
            if ((e.sets[si].w ?: 0.0) > 0) tw = heldW ?: d.w        // a weighted hold keeps its weight
        } else if (!e.isCardio) { tw = d.w; tr = d.r }
        val (s1, event0) = SessionCore.tick(s0, ei, si, side, tw, tr, tsec, at.toDouble(), UUID.randomUUID().toString(), hrOf(from))
        event0 ?: return
        val (nextEi, rest) = SessionCore.next(s1, ei, si)
        // The rest this tick starts here, if any: its end goes with the tick (restEnd, 0 for none), so
        // the phone's rest ends when the wrist's does (protocol 2).
        val restSec = if (rest && nextEi < w.entries.size) (e.sets.getOrNull(si)?.rest ?: e.restSec ?: w.restSec.takeIf { it > 0 } ?: s1.restSec).roundToInt() else 0
        val restEnd = if (restSec > 0) at + restSec * 1000L else 0L
        val event = kotlinx.serialization.json.JsonObject(event0 + ("restEnd" to kotlinx.serialization.json.JsonPrimitive(restEnd)))
        PhoneLink.send(app, event)
        noteRestAt(RestEvents.stamp(at, clockOff()), w.id)
        echoOf = (event["id"] as? kotlinx.serialization.json.JsonPrimitive)?.content
        ackRestOver()
        picked.remove(ei)
        if (side != null && !rest) Haptics.side(app) else Haptics.tick(app)
        commit(s1.copy(entryIndex = nextEi))
        setFrom = at
        noteActivity()
        var rested = false
        if (restSec > 0) {
            startRest(restSec, restEnd)
            restAfter = RestAfter(e.id, ei, si, w.id ?: "", at, e.sets[si].sid)
            rested = true
            // The thumb that hit Done is still there: the rest's buttons wait a second for it.
            touchLock.lock(at)
        } else if (_rest.value != null) stopRest()      // restEnd 0: the phone ends its rest, so does this watch
        lastLogged.value = SetRef(ei, si)
        lastSide = side
        lastRated.value = null
        lastStep.value = 1
        loadTargets(force = true)
        // No rest runs on the workout's last set, so arm the same 1 s guard before the end panel's chips and Finish button.
        if (!rested && Overview.endPage(_state.value, lastLogged.value) == Page.SET) touchLock.lock(at)
        // Every set done or passed over: SET while the last set can be rated, else Overview (#1637).
        settleEndPage()
        if (heldFor != null && !rested) autoHoldIfDue()
    }

    /** A set passed over (a long press on Done): not done, the next one comes up. */
    fun skipSet() {
        if (!touchAllowed()) return
        val si = setIndex() ?: return
        val ei = entryIndex
        lastLogged.value = null   // the skipped set was not done: nothing to rate on the end panel
        lastSide = null
        var s1 = SessionCore.skip(_state.value, ei, si)
        picked.remove(ei)
        if (SessionCore.setIndex(s1, ei) == null) s1 = s1.copy(entryIndex = SessionCore.next(s1, ei, si).first)
        ackRestOver()
        commit(s1)
        Haptics.skip(app)
        noteActivity()
        loadTargets(force = true)
        settleEndPage()
    }

    /* ---------- the set menu: marks, add, remove (the phone's set menu, from the watch) ---------- */

    /** The set menu, open for the set on the page (shownRef). */
    val menuOpen = MutableStateFlow(false)
    private val _removed = MutableStateFlow<HeldRemoval?>(null)
    /** A set taken out, held for Undo for 4 s; the page already shows it gone. */
    val removed: StateFlow<HeldRemoval?> = _removed
    private val undo = UndoWindow()
    private var undoJob: Job? = null
    /** The store's pointers at sets before the removal, put back by Undo. */
    private data class Refs(val lastLogged: SetRef?, val lastRated: Double?, val restAfter: RestAfter?, val picked: Map<Int, Int>, val fix: Fix?)
    private var heldRefs: Refs? = null

    private fun shownRow(): SetRow? = shownRef()?.let { _state.value.workout?.entries?.getOrNull(it.entry)?.sets?.getOrNull(it.set) }

    /** The page's set has a menu: the phone understands the set events, a set or a fix is on show, no hold, not cardio. */
    fun menuAvailable(): Boolean {
        if (!SetMenu.available(_state.value) || _hold.value != null || _holdCountIn.value != null) return false
        val ref = shownRef() ?: return false
        return _state.value.workout?.entries?.getOrNull(ref.entry)?.isCardio == false
    }

    /** A warm-up, failure or drop mark on the page's set. True when it went through (a refused tap does nothing). */
    fun markSet(kind: MarkKind, on: Boolean, openedFor: SetRef? = null): Boolean {
        if (!touchAllowed() || !menuAvailable()) return false
        val ref = shownRef()?.takeIf { openedFor == null || it == openedFor } ?: return false
        return applyEdit(SetMenu.mark(_state.value, ref.entry, ref.set, kind, on, now().toDouble(), UUID.randomUUID().toString()), ref.entry)
    }

    /** A copy of the last set at the end of the page's exercise. True when it went through. */
    fun addSet(openedFor: SetRef? = null): Boolean {
        if (!touchAllowed() || !menuAvailable()) return false
        val ei = shownRef()?.takeIf { openedFor == null || it == openedFor }?.entry ?: return false
        return applyEdit(SetMenu.addSet(_state.value, ei, now().toDouble(), UUID.randomUUID().toString()), ei)
    }

    /**
     * A menu change goes out and shows at once; a refused one (the menu would not offer it) does nothing.
     * It names its set by the set's id, so a removal still held for Undo needs no flush first.
     */
    private fun applyEdit(r: Pair<SessionState, Event?>, ei: Int): Boolean {
        val event = r.second ?: return false
        PhoneLink.send(app, event)
        val old = _state.value
        commit(r.first)
        follow(old, ei)
        menuOpen.value = false
        noteActivity()
        loadTargets()
        Haptics.mark(app)
        return true
    }

    /**
     * Takes the page's set out at once and holds its event for 4 s, so Undo can still cancel it. The
     * held removal is an edit like any other (replayed over snapshots, kept across a relaunch).
     */
    fun removeSet(openedFor: SetRef? = null) {
        if (!touchAllowed() || !menuAvailable()) return
        val ref = shownRef()?.takeIf { openedFor == null || it == openedFor } ?: return
        val w = _state.value.workout ?: return
        val e = w.entries.getOrNull(ref.entry) ?: return
        val row = e.sets.getOrNull(ref.set) ?: return
        val id = UUID.randomUUID().toString()
        // One at a time: an earlier removal still held goes out first.
        flushRemoval()
        val s0 = _state.value
        val next = SetMenu.removeSet(s0, ref.entry, ref.set, now().toDouble(), id) ?: return
        // the number the page's pill showed, counted before the row is gone
        val h = HeldRemoval(id, SetNav.place(e, ref.set).first, row.w, row.r, e.weightUnit(w.unit), System.currentTimeMillis(), undoMs())
        heldRefs = Refs(lastLogged.value, lastRated.value, restAfter, picked.toMap(), fix.value)
        undo.begin(h)
        _removed.value = h
        commit(next)
        follow(s0, ref.entry)
        menuOpen.value = false
        undoJob?.cancel()
        undoJob = scope.launch {
            delay(h.ms)
            flushRemoval() // the job is cancelled whenever the removal clears, so when it wakes the window is over
        }
        noteActivity()
        // forced: the next set takes the removed one's place and key, not its crown numbers
        loadTargets(force = true)
        Haptics.remove(app)
    }

    /** 4 s, or what the watch's accessibility timeout asks for (TalkBack reads the chip and needs longer to act). */
    private fun undoMs(): Long =
        (app.getSystemService(Context.ACCESSIBILITY_SERVICE) as android.view.accessibility.AccessibilityManager)
            .getRecommendedTimeoutMillis(4000, android.view.accessibility.AccessibilityManager.FLAG_CONTENT_CONTROLS).toLong()

    /** Undo: the set back in its place and the pointers as they were before the removal; nothing is sent. */
    fun undoRemove() {
        val h = undo.edit ?: return
        val refs = heldRefs
        undo.undo()
        commit(SetMenu.undo(_state.value, h.id))
        clearRemoval()
        refs?.let {
            lastLogged.value = it.lastLogged; lastRated.value = it.lastRated; restAfter = it.restAfter
            picked.clear(); picked.putAll(it.picked); fix.value = it.fix
        }
        loadTargets()
        Haptics.mark(app)
    }

    /** The Undo time is over, or the app left the screen: the removal goes to the phone now. */
    fun flushRemoval() {
        val h = undo.flush() ?: return
        clearRemoval()
        val (next, event) = SetMenu.release(_state.value, h.id)
        // Queued before the held mark is cleared: the outbox is saved at once, the state a moment later, and
        // a relaunch in between releases it again under the same id (the outbox keeps one).
        event?.let { PhoneLink.send(app, it) }
        commit(next)
    }

    private fun clearRemoval() {
        undoJob?.cancel(); undoJob = null
        _removed.value = null
        heldRefs = null
    }

    /**
     * After a menu edit on entry [ei] (the last of state.edits): the set the rest, the effort chips,
     * the fix and the page point at is the same set, at its new row; a removed one is let go.
     */
    private fun follow(old: SessionState, ei: Int) {
        val pe = _state.value.edits.lastOrNull() ?: return
        val moved = old.workout?.let { SetMenu.apply(pe, it) }?.second ?: return
        val ll = lastLogged.value
        lastLogged.value = SetMenu.follow(ll, ei, moved)
        if (ll != null && lastLogged.value == null) lastRated.value = null
        restAfter?.let { r -> if (r.entryIdx == ei) restAfter = SetMenu.remapSet(r.setIdx, moved)?.let { r.copy(setIdx = it) } }
        // the page's own set removed: nothing picked, the next open set comes up (SessionCore.setIndex)
        picked[ei]?.let { p -> val to = SetMenu.remapSet(p, moved); if (to == null) picked.remove(ei) else picked[ei] = to }
        fix.value?.let { f -> val to = SetMenu.follow(f.ref, ei, moved); if (to == null) closeFix() else fix.value = f.copy(ref = to) }
    }

    /* ---------- starting: the weigh-in, the 3-2-1, Go! ---------- */

    /** A routine started here: first the daily check-in and the weigh-in, as on the phone, unless they are off there. */
    fun start(session: ReadySession) {
        if (!homeLock.allows(now())) return
        val st = _state.value.settings
        if (DailyForm.due(st.checkin, st.checkinDay, prefs.getString("checkinAsked", null), DailyForm.day(now()))) {
            checkinAnswers.clear()
            checkinStep.value = 0
            checkinFor.value = session
            return
        }
        weighInOrCountIn(session)
    }

    /** One question answered (1 to 5) or passed over (null): the next one, and after the last the weigh-in or the 3-2-1. */
    fun answerCheckin(value: Int?) {
        if (checkinFor.value == null) return
        val keys = DailyForm.keys
        val i = checkinStep.value
        if (i < keys.size && value != null) checkinAnswers[keys[i]] = value
        if (i + 1 < keys.size) checkinStep.value = i + 1 else finishCheckin(false)
    }

    /** The check-in done (its answers go to the phone) or skipped for today; the workout starts either way. */
    fun finishCheckin(skip: Boolean) {
        val session = checkinFor.value ?: return
        checkinFor.value = null
        prefs.edit().putString("checkinAsked", DailyForm.day(now())).apply()
        if (!skip) DailyForm.event(checkinAnswers.toMap(), now().toDouble(), UUID.randomUUID().toString())?.let { PhoneLink.send(app, it) }
        checkinAnswers.clear()
        weighInOrCountIn(session)
    }

    /** Cancel: nothing starts, and the check-in is asked again next time. */
    fun cancelCheckin() { checkinFor.value = null; checkinAnswers.clear() }

    private fun weighInOrCountIn(session: ReadySession) {
        val st = _state.value.settings
        if (st.weighIn != false) {
            bodyWeight.value = st.lastBw ?: if (_state.value.unit == "lb") 160.0 else 70.0
            weighInFor.value = session
            return
        }
        countIn(session, null)
    }

    /** The weigh-in answered: saved (a weigh-in event and the session's body weight) or skipped. */
    fun finishWeighIn(save: Boolean) {
        val session = weighInFor.value ?: return
        weighInFor.value = null
        var bw: Double? = null
        if (save) WeighIn.event(bodyWeight.value, now().toDouble(), UUID.randomUUID().toString())?.let {
            PhoneLink.send(app, it); bw = bodyWeight.value
        }
        countIn(session, bw)
    }

    fun cancelWeighIn() { weighInFor.value = null }

    /** 3-2-1 before the workout: the heart rate sensor warms up meanwhile, a tick each second. */
    private fun countIn(session: ReadySession, bw: Double?) {
        val from = now()
        _countIn.value = CountIn(from, session, bw)
        Haptics.count(app)
        countJob?.cancel()
        countJob = scope.launch {
            while (isActive) {
                delay(1000 - (now() - from) % 1000)
                if (_countIn.value?.from != from) return@launch
                if (Countdown.number(now() - from + 50) == 0) { startNow(); return@launch } else Haptics.count(app)
            }
        }
    }

    /** The countdown ran out, or a tap on it: the workout starts. */
    fun startNow() {
        val c = _countIn.value ?: return
        countJob?.cancel()
        _countIn.value = null
        // A workout came from the phone meanwhile: that one runs.
        if (_state.value.workout != null) return
        startSession(c.session ?: return, c.bw)
        showGo()
    }

    fun cancelCountIn() { if (_countIn.value != null) countJob?.cancel(); _countIn.value = null }

    private fun showGo() {
        val at = now()
        goAt.value = at
        scope.launch { delay(700); if (goAt.value == at) goAt.value = null }
    }

    private fun startSession(session: ReadySession, bw: Double?) {
        val at = now()
        val (s1, event) = SessionCore.start(_state.value, session, "watch-" + UUID.randomUUID(), at.toDouble(), UUID.randomUUID().toString(), bw)
        PhoneLink.send(app, event)
        readings.clear()
        setFrom = at; seenAt = at; idleSnooze = 0
        picked.clear()
        _summary.value = null
        lastLogged.value = null
        page.value = Page.SET
        commit(s1)
        noteRestAt(0.0, s1.workout?.id)
        kcal.switchTo(s1.workout?.id); _calories.value = null
        loadTargets(force = true)
        Haptics.start(app)
    }

    /* ---------- finishing ---------- */

    /** Finish (a 1 s hold on the Overview): saved on the phone, as its Finish and save. */
    fun finish(at: Long = now(), idle: Boolean = false, left: Boolean = false) {
        // Finished mid-hold: the seconds held so far are that set, not lost.
        if (!idle && _hold.value != null) endHold(early = true)
        val before = _state.value
        val w = before.workout ?: return
        closeRest(minOf(at, now()))
        // An idle end is saved at the last set plus rest, but the count runs to now: none sent, the phone estimates.
        val kcal = if (idle) null else _calories.value
        val (s1, event) = SessionCore.finish(before, at.toDouble(), UUID.randomUUID().toString(), idle = idle, left = left, kcal = kcal)
        event?.let { PhoneLink.send(app, it) }
        _summary.value = SessionCore.summary(w, at.toDouble(), hr = hrOf(0), kcal = kcal)
        endAll()
        commit(s1)
        // No finish taps here: the summary's medal plays its own when it is seen (Medal.beats).
    }

    fun discard() {
        val before = _state.value
        if (before.workout == null) return
        closeRest(now())
        val (s1, event) = SessionCore.finish(before, now().toDouble(), UUID.randomUUID().toString(), discard = true)
        event?.let { PhoneLink.send(app, it) }
        _summary.value = null
        endAll()
        commit(s1)
        Haptics.discarded(app)
    }

    private fun endAll() {
        stopHoldCount(); stopHold(); stopRest(); closeFix()
        readings.clear()
        lowerIdle()
        lastLogged.value = null
        page.value = Page.SET
    }

    /** Done on the summary; Start waits a second after it (the thumb is still on the glass). */
    fun dismissSummary() { _summary.value = null; homeLock.lock(now()) }

    /* ---------- the rest ---------- */

    fun startRest(seconds: Int, endsAt: Long = now() + seconds * 1000L) = armRest(Rest(endsAt, seconds, now()))

    fun addRest(seconds: Int) {
        if (!touchAllowed()) return
        val r = _rest.value?.takeIf { it.pausedLeft == null } ?: return
        val to = r.copy(endsAt = (r.endsAt + seconds * 1000L).coerceAtLeast(now() + 1000), total = (r.total + seconds).coerceAtLeast(1))
        armRest(to.copy(shift = r.shift + Math.round((to.endsAt - r.endsAt) / 1000.0).toInt()))
        sendRestChange(to.endsAt)
    }

    /** −15 s; with 15 s or less left, a Skip (as on the phone). */
    fun minusRest() {
        if (!touchAllowed()) return
        val r = _rest.value?.takeIf { it.pausedLeft == null } ?: return
        val to = RestMath.minus(r.endsAt, now())
        if (to == null) { skipRest(); return }
        armRest(r.copy(endsAt = to, shift = r.shift + Math.round((to - r.endsAt) / 1000.0).toInt()))
        sendRestChange(to)
    }

    /** Skip: the rest ends, and a hold that starts by itself counts in. */
    fun skipRest() {
        if (!touchAllowed()) return
        val had = _rest.value != null
        closeRest(now())
        stopRest()
        if (had) sendRestChange(null)
        touchLock.lock(now())       // the set page comes back under the finger that hit Skip
        autoHoldIfDue()
    }

    fun stopRest() {
        restJob?.cancel()
        _rest.value = null
        Awake.release(REST)
        prefs.edit().remove("restEndsAt").remove("restPausedLeft").apply()
        ackRestOver()
    }

    /** Paused on the phone: the countdown stands at `leftMs`, no buzz, no wake lock; a later change from the phone moves it on. */
    private fun pauseRest(leftMs: Long) {
        restJob?.cancel()
        ackRestOver()
        Awake.release(REST)
        val total = _rest.value?.total ?: (leftMs / 1000).toInt().coerceAtLeast(1)
        val r = Rest(now() + leftMs, total, startedAt = _rest.value?.startedAt ?: (now() + leftMs - total * 1000L), pausedLeft = leftMs, shift = _rest.value?.shift ?: 0)
        _rest.value = r
        prefs.edit().remove("restEndsAt").putLong("restPausedLeft", leftMs.coerceAtLeast(1)).putInt("restTotal", total).apply()
    }

    private fun armRest(r: Rest) {
        if (r.pausedLeft != null) { _rest.value = r; pauseRest(r.pausedLeft); return }
        restJob?.cancel()
        ackRestOver()                              // a new rest (from the phone too) ends the last one's second buzz
        _rest.value = r
        prefs.edit().putLong("restEndsAt", r.endsAt).putInt("restTotal", r.total).remove("restPausedLeft").apply()
        // Awake until the buzz: with the screen off the watch sleeps, and the rest's end came late (AwakePlan).
        Awake.until(app, REST, r.endsAt)
        restJob = scope.launch {
            val soon = r.endsAt - 10_000 - now()
            if (soon > 0 && r.total >= 30) { delay(soon); if (buzz()) Haptics.restSoon(app) }
            // The last three seconds, one tap each, as a timed hold's: the wrist knows without a look.
            for (left in listOf(3, 2, 1)) {
                val at = r.endsAt - left * 1000L
                if (r.total > left + 1 && at > now()) { delay(at - now()); if (buzz()) Haptics.restCount(app) }
            }
            delay((r.endsAt - now()).coerceAtLeast(0))
            if (buzz()) {
                Haptics.restOver(app)
                // Once more after a few seconds if nobody reacts (a set, a skip, a hold), as on the Apple Watch.
                restOverRepeat?.cancel()
                Awake.until(app, REST_AGAIN, now() + 5_000)
                restOverRepeat = scope.launch {
                    try { delay(5_000); if (buzz()) Haptics.restOver(app) } finally { Awake.release(REST_AGAIN) }
                }
            }
            _rest.value = null
            Awake.release(REST)
            prefs.edit().remove("restEndsAt").apply()
            // The rest is part of no set: its heart rate goes to the set before it, the next set's counts from here.
            closeRest(now())
            setFrom = now()
            touchLock.lock(now())
            autoHoldIfDue()
        }
    }

    private fun buzz() = _state.value.settings.restHaptics != false

    private var restOverRepeat: Job? = null

    /** Someone reacted to the rest being over (any touch, the crown, a set): no second buzz. */
    fun ackRestOver() { restOverRepeat?.cancel(); restOverRepeat = null; Awake.release(REST_AGAIN) }

    /* ---------- holds ---------- */

    /** The hold starts: a countdown from the seconds on the screen; at zero it is done by itself. */
    fun startHold(auto: Boolean = false) {
        ackRestOver()
        if (!auto && !touchAllowed()) return
        val e = entry() ?: return
        val seconds = draft.value.sec
        val si = setIndex()
        if (!e.isTimed || si == null || seconds <= 0) return
        stopHoldCount()
        stopRest()
        noteActivity()
        val start = now()
        val end = start + (seconds * 1000).toLong()
        _hold.value = Hold(start, end)
        holdFor = HoldSet(entryIndex, si, e.sets[si].sideUp, e.sets[si].sid, draft.value.w)
        Awake.until(app, HOLD, end)
        Haptics.start(app)
        holdJob?.cancel()
        holdJob = scope.launch {
            // The last three seconds, one click each, so the wrist knows without a look.
            for (left in listOf(3, 2, 1)) {
                val at = end - left * 1000L
                if (seconds > left + 1 && at > now()) { delay(at - now()); Haptics.count(app) }
            }
            delay((end - now()).coerceAtLeast(0))
            // Time's up gets the rest end's strong buzz, not a light tick: a plank ends with the
            // arm on the floor and the screen out of sight (Discord, 12-2026).
            if (buzz()) Haptics.restOver(app)
            endHold(early = false)
        }
    }

    /** Stopped by hand: done with the seconds it lasted (a hold under a second is not one). */
    fun endHold(early: Boolean) {
        val h = _hold.value ?: return
        val lasted = Math.round(((if (early) now() else h.endsAt) - h.startedAt) / 1000.0).toDouble()
        val held = holdFor?.placeIn(_state.value)
        val gone = holdFor != null && held == null
        val heldW = holdFor?.w
        stopHold()
        if (lasted >= 1 && !gone) completeSet(heldFor = lasted, held = held, heldW = heldW)
    }

    fun stopHold() { holdJob?.cancel(); _hold.value = null; holdFor = null; if (::app.isInitialized) Awake.release(HOLD) }

    private const val REST = "rest"
    private const val REST_AGAIN = "restAgain"
    private const val HOLD = "hold"

    /** With the phone's "timed holds start by themselves" on and a hold up next: 3-2-1, then the hold. */
    fun autoHoldIfDue() {
        val s = _state.value
        val si = setIndex()
        if (s.settings.autoHolds != true || s.workout == null || entry()?.isTimed != true || si == null) return
        if (_hold.value != null || _rest.value != null || _holdCountIn.value != null || draft.value.sec <= 0) return
        val from = now()
        _holdCountIn.value = from
        holdFor = HoldSet(entryIndex, si, entry()?.sets?.get(si)?.sideUp, entry()?.sets?.get(si)?.sid)
        Haptics.count(app)
        countJob?.cancel()
        countJob = scope.launch {
            while (isActive) {
                delay(1000 - (now() - from) % 1000)
                if (_holdCountIn.value != from) return@launch
                if (Countdown.number(now() - from + 50) == 0) {
                    _holdCountIn.value = null
                    startHold(auto = true)
                    if (_hold.value != null) showGo()
                    return@launch
                } else Haptics.count(app)
            }
        }
    }

    fun stopHoldCount() {
        if (_holdCountIn.value != null) { countJob?.cancel(); holdFor = null }
        _holdCountIn.value = null
    }

    /* ---------- a workout left running ---------- */

    private fun noteActivity() {
        if (askDone.value) askDone.value = false
    }

    /** Checked every 30 s: "All done?" after 20 minutes without a set (asked, never ended here). */
    private fun watchIdle() {
        idleJob?.cancel()
        idleJob = scope.launch {
            while (isActive) {
                checkIdle()
                // The link looked after while it matters: whether the phone is in reach (it walked
                // off, it came back), and what is due goes out again (OutboxCore.due).
                if (Reach.upkeep(_state.value.workout != null, PhoneLink.waiting.value)) PhoneLink.upkeep(app)
                delay(30_000)
            }
        }
    }

    private fun checkIdle() {
        val w = _state.value.workout
        if (w == null) { lowerIdle(); return }
        val busy = _hold.value != null || _rest.value != null
        if (!sensorsResting && SensorPlan.idle(w, maxOf(seenAt, activityAt).toDouble(), now().toDouble(), busy)) {
            sensorsResting = true
            WorkoutService.sync(app)
        }
        // A rest or a hold running is a workout going on, however long it takes.
        if (busy) return
        // Paused on the phone: not forgotten.
        if ((w.pausedAt ?: 0.0) > 0) { lowerIdle(); return }
        if (demoOn) return
        val t = now().toDouble()
        val since = Idle.since(Idle.lastSet(w) ?: seenAt.toDouble(), seenAt.toDouble(), activityAt.toDouble(), idleSnooze.toDouble())
        idleMinutes.value = Idle.minutes(since, t)
        val rules = Idle.Rules.from(_state.value.settings.forgotten)
        when (Idle.state(since, t, rules, w.leftGymAt)) {
            Idle.State.ACTIVE -> lowerIdle()
            Idle.State.ASK -> raiseIdle(false, Idle.endsAt(since, rules, w.leftGymAt))
            Idle.State.LEFT -> raiseIdle(true, Idle.endsAt(since, rules, w.leftGymAt))
            Idle.State.END -> {
                // Nobody answered: saved on the phone, ending at the last set plus its rest. The
                // phone keeps it running instead if it was used there (staleWatchFinish).
                val left = rules.leaveGym && (w.leftGymAt ?: 0.0) > since
                lowerIdle()
                finish(at = Idle.endAt(w, t).toLong(), idle = true, left = left)
            }
        }
    }

    private fun raiseIdle(left: Boolean, endsAt: Double?) {
        idleEndsAt.value = endsAt?.toLong()
        if (!askDone.value || idleLeft.value != left) {
            idleLeft.value = left
            Haptics.ask(app)
            // With the screen off or another app in front, the card alone is not seen: a notification too.
            IdleNotice.post(app, left, endsAt?.toLong())
        }
        askDone.value = true
    }

    private fun lowerIdle() {
        if (askDone.value) IdleNotice.cancel(app)
        askDone.value = false
        idleLeft.value = false
    }

    /** The note typed or dictated on the Overview (empty clears it). Nothing changed sends nothing. */
    fun saveNote(text: String) {
        val (next, event) = SessionCore.workoutNote(_state.value, text, now().toDouble(), UUID.randomUUID().toString()) ?: return
        PhoneLink.send(app, event)
        commit(next)
        Haptics.tick(app)
    }

    /** "Keep going" on "Still training?": idle counts from now, here and on the phone. */
    fun keepGoing() {
        val at = now()
        idleSnooze = at
        lowerIdle()
        SessionCore.stillHere(_state.value, at.toDouble(), UUID.randomUUID().toString())?.let { PhoneLink.send(app, it) }
    }

    /* ---------- heart rate (WorkoutService) ---------- */

    fun onHeartRate(bpm: Int, at: Long = now()) {
        if (bpm !in 25..250) return
        _heartRate.value = bpm
        readings.addLast(at to bpm)
        while (readings.size > 20_000) readings.removeFirst()
        _readingCount.value++
    }

    // The calories stay with the workout: an exercise restarted mid-workout adds to them (KcalCount).
    fun clearHeartRate() { _heartRate.value = null }

    /** The workout's heart-rate readings so far (time, bpm), for the Pulse page. */
    fun heartSamples(): List<Pair<Long, Int>> = readings.toList()

    private val kcal = KcalCount()
    private val _calories = MutableStateFlow<Double?>(null)
    /** The workout's calories so far, from Health Services (none while another app records it, or without the permission). */
    val calories: StateFlow<Double?> = _calories

    fun onCalories(total: Double) { kcal.total(total); _calories.value = kcal.value }

    /** A new Health Services exercise starts (counting from zero) for the running workout. */
    fun startCalories() { kcal.start(_state.value.workout?.id); _calories.value = kcal.value }

    /**
     * A set ticked on the phone: measured here like a tick on the wrist, from when the set started
     * up to the phone's tick, and sent as a setHr (the Apple Watch's phoneTicked). The next set
     * starts at that tick.
     */
    private fun phoneTicked(t: PhoneTick, wid: String, resting: Boolean, off: Long) {
        // From before this set started (made while the watch was away), or from a clock ahead of this one: no window.
        val at = SessionCore.phoneTickAt(t.at, off, setFrom, now()) ?: return
        val from = setFrom
        closeRest(at)
        hrOf(from, at)?.let { PhoneLink.send(app, SessionCore.setHrEvent(wid, t.exId, t.entryIdx, t.setIdx, UUID.randomUUID().toString(), hr = it, sid = t.sid)) }
        setFrom = at
        // The phone started a rest after it: that rest's heart rate is this set's.
        if (resting) restAfter = RestAfter(t.exId, t.entryIdx, t.setIdx, wid, at, t.sid)
    }

    /**
     * The phone ticked a set: the watch moves on as its own Done would (the next set, the superset
     * partner, the next exercise, the Overview at the end), on whichever exercise it was (#1149), and
     * the rest's effort chips rate that set.
     */
    private fun followPhoneTick(t: PhoneTick) {
        lastLogged.value = SetRef(t.entryIdx, t.setIdx)
        lastSide = t.side
        lastRated.value = null
        if (fix.value != null || _hold.value != null || _holdCountIn.value != null) return
        val s = _state.value
        SessionCore.followTick(s, t.entryIdx, t.setIdx)?.let { nextEi -> picked.remove(entryIndex); picked.remove(nextEi); commit(s.copy(entryIndex = nextEi)); loadTargets(force = true) }
        settleEndPage()
    }

    /** The set a running rest follows, and since when (ms): the rest's heart rate goes to it (the Apple Watch's restAfter). */
    private data class RestAfter(val exId: String, val entryIdx: Int, val setIdx: Int, val wid: String, val from: Long, val sid: String? = null)
    private var restAfter: RestAfter? = null

    /**
     * The rest after a set is over (it ran out, was skipped, the next set was logged, the workout
     * ended): its heart rate goes to that set as a setHr's restHr, and the next set counts from here.
     */
    private fun closeRest(end: Long) {
        val r = restAfter ?: return
        restAfter = null
        setFrom = end
        hrOf(r.from, end)?.let { PhoneLink.send(app, SessionCore.setHrEvent(r.wid, r.exId, r.entryIdx, r.setIdx, UUID.randomUUID().toString(), restHr = it, sid = r.sid)) }
    }

    /** avg and max of the readings from `from` up to `to` (ms), or null without any (the phone's sanitizeHr shape). */
    private fun hrOf(from: Long, to: Long = Long.MAX_VALUE): Pair<Int, Int>? {
        val xs = readings.filter { it.first in from..to }.map { it.second }
        if (xs.isEmpty()) return null
        return xs.average().roundToInt() to xs.max()
    }

    /* ---------- saving and telling the rest of the watch ---------- */

    private fun commit(s: SessionState) {
        val had = _state.value.workout != null
        val wasId = _state.value.workout?.id
        // Any change to the running workout, a tap here or an edit on the phone, is the workout going on.
        // The phone walking out of the gym is not: it would hide "Looks like you left the gym".
        if (s.workout != null && s.workout.copy(leftGymAt = null) != _state.value.workout?.copy(leftGymAt = null)) {
            activityAt = now(); sensorsResting = false
        }
        val shown = if (menuOpen.value) shownRow() else null
        _state.value = s
        // The menu's set is gone or another one is in its place (changed on the phone, another
        // workout): it closes, so a tap cannot hit the wrong set.
        if (menuOpen.value && (wasId != s.workout?.id || shownRow().let { it == null || it != shown })) menuOpen.value = false
        if (wasId != s.workout?.id) dropStaleStills(s.workout?.id)
        prefs.edit().putString("state", WireJson.encodeToString(SessionState.serializer(), s)).apply()
        if (had != (s.workout != null) || s.workout != null) WorkoutService.sync(app)
        refreshSurfacesSoon()
    }

    /* ---------- the exercises' stills (Stills in WatchLogic.kt) ---------- */

    /** Up by one when a still arrives or goes: the Overview loads its pictures again. */
    val stillsVersion = MutableStateFlow(0)

    private fun stillsDir() = java.io.File(app.filesDir, "stills")

    /** Where this workout's still (or animation) of that exercise is or would be; none for a name that is not plain. */
    fun stillFile(wid: String?, exId: String?, clip: Boolean = false): java.io.File? =
        if (::app.isInitialized && Stills.safe(wid) && Stills.safe(exId)) java.io.File(stillsDir(), "$wid/$exId${if (clip) ".clip" else ""}.webp") else null

    /** A still or an animation from the phone, kept for its workout (written to a temp file, then renamed). */
    fun saveStill(wid: String?, exId: String?, bytes: ByteArray, clip: Boolean = false) {
        if (bytes.isEmpty() || bytes.size > (if (clip) Stills.CLIP_MAX_BYTES else Stills.MAX_BYTES)) return
        val f = stillFile(wid, exId, clip) ?: return
        try {
            f.parentFile?.mkdirs()
            val tmp = java.io.File(f.path + ".tmp")
            tmp.writeBytes(bytes)
            if (tmp.renameTo(f)) stillsVersion.value++
        } catch (_: Exception) {}
    }

    private fun routinesFile() = java.io.File(app.filesDir, "routines.json")

    // The listener (its own thread) and PhoneLink.pull (main) both save: one at a time, as they share the .tmp file.
    private val routinesLock = Any()
    private var routinesSaves = 0
    /** How many routines files were kept so far: a pull hands it back, so a newer file that landed meanwhile stays. */
    fun routinesSaved() = synchronized(routinesLock) { routinesSaves }

    /** The phone's routines file, kept in place of the one before (one file, so nothing piles up). One that cannot be read leaves the old. */
    fun saveRoutines(bytes: ByteArray, ifSaved: Int? = null) {
        if (!::app.isInitialized) return
        synchronized(routinesLock) {
            if (ifSaved != null && ifSaved != routinesSaves) return
            try {
                val text = bytes.toString(Charsets.UTF_8)
                val f = WireJson.decodeFromString(RoutinesFile.serializer(), text)
                val tmp = java.io.File(routinesFile().path + ".tmp")
                tmp.writeText(text)
                if (tmp.renameTo(routinesFile())) { routinesSaves++; routines.value = f; reportRoutines() }
            } catch (_: Exception) {}
        }
    }

    /** Another workout runs, or none: the stills of every other go. */
    private fun dropStaleStills(running: String?) {
        if (!::app.isInitialized) return
        val dirs = stillsDir().list()?.toList() ?: return
        Stills.stale(dirs, running).forEach { java.io.File(stillsDir(), it).deleteRecursively() }
        stillsVersion.value++
    }

    /** The Tile and the complication, at most twice a second. */
    fun refreshSurfacesSoon() {
        if (!::app.isInitialized) return
        refreshJob?.cancel()
        refreshJob = scope.launch {
            delay(500)
            try { TileService.getUpdater(app).requestUpdate(OpenGymTileService::class.java) } catch (_: Exception) {}
            try {
                ComplicationDataSourceUpdateRequester.create(app, ComponentName(app, ProgressComplicationService::class.java)).requestUpdateAll()
            } catch (_: Exception) {}
        }
    }

    private fun now() = System.currentTimeMillis()

    /** For the Tile and the complication, which may run before the app did. */
    fun peek(ctx: Context): SessionState { init(ctx); return _state.value }

    /* ---------- the screenshot rig (debug builds only: adb ... --es demo <screen>) ---------- */

    /** Puts the store on one of the screens the docs and the store listing show. Debug builds only. */
    /** The demo screen on show (debug builds): the summary opens at its back or its end for the shots. */
    var demoScreen: String? = null

    fun demo(screen: String, snapshot: String) {
        if (!BuildConfig.DEBUG) return
        demoOn = true
        demoScreen = screen
        _summary.value = null; stopRest(); stopHold(); closeFix(); weighInFor.value = null; checkinFor.value = null; cancelCountIn()
        askDone.value = false; idleLeft.value = false; touchLock.unlock(); lastTickAt = 0; goAt.value = null; stopHoldCount()
        applySnapshotJson(snapshot)
        when (screen) {
            // Pinned, so the start screen's 30 s link check keeps the chosen state on an unpaired emulator.
            "start" -> { commit(_state.value.copy(workout = null)); PhoneLink.nearForTest = true; phoneNear.value = true }
            "start-away" -> { commit(_state.value.copy(workout = null)); PhoneLink.nearForTest = false; phoneNear.value = false }
            "rest" -> { completeSet(); if (_rest.value == null) startRest(75) }
            "overview" -> { commit(_state.value.copy(settings = _state.value.settings.copy(workoutNote = true))); page.value = Page.OVERVIEW }
            "overview-note" -> {
                val st = _state.value
                commit(st.copy(settings = st.settings.copy(workoutNote = true), workout = st.workout?.copy(note = "Left shoulder felt tight, grip slipped on the last rep")))
                page.value = Page.OVERVIEW
            }
            "metrics" -> {
                page.value = Page.METRICS
                // The emulator has no heart rate: fake readings (min 96, max 171, average about 138) so the Pulse page has numbers.
                val bpm = intArrayOf(96, 110, 125, 138, 150, 171, 160, 145, 130, 120, 135, 148, 155, 140, 128, 136, 142, 150, 138, 132)
                bpm.forEachIndexed { i, b -> onHeartRate(b, now() - (bpm.size - i) * 60_000L) }
            }
            "muscles" -> {
                page.value = Page.METRICS
                // Every working set done, so the Muscles page has a full tally for the shots.
                _state.value.workout?.let { w ->
                    commit(_state.value.copy(workout = w.copy(entries = w.entries.map { e -> e.copy(sets = e.sets.map { if (it.warmup) it else it.copy(done = true) }) })))
                }
            }
            // done: an exercise with nothing left, its panel (#1638).
            "done" -> _state.value.workout?.let { w ->
                commit(_state.value.copy(workout = w.copy(entries = w.entries.mapIndexed { i, e -> if (i == 0) e.copy(sets = e.sets.map { it.copy(done = true) }) else e }), entryIndex = 0))
                page.value = Page.SET
            }
            // last-set: the workout's last set logged, so the end panel asks how hard it was (#1637).
            "last-set" -> {
                val st = _state.value
                st.workout?.let { w ->
                    val es = w.entries.filter { it.id != "d5" }.map { e -> e.copy(sets = e.sets.map { r -> if (e.id == "d4" && r === e.sets.last()) r else r.copy(done = true) }) }
                    commit(st.copy(workout = w.copy(entries = es), entryIndex = 3))
                }
                completeSet(); stopRest(); touchLock.unlock()
            }
            "media" -> page.value = Page.MEDIA
            "fix" -> { completeSet(); stopRest(); fixLast() }
            "menu" -> menuOpen.value = true
            "hold" -> { _state.value.workout?.entries?.indexOfFirst { it.isTimed }?.takeIf { it >= 0 }?.let { jump(it) }; startHold(auto = true) }
            // summary: a records day (gold); summary-steel: none; -back, -records and -end open it at the back, at the first records and at Done.
            "summary", "summary-steel", "summary-back", "summary-records", "summary-end" -> {
                val w = _state.value.workout
                if (w != null) {
                    // Every working set done, and bests just under the loads, so the records show: bench, incline press, pushdown.
                    val bests = if (screen == "summary-steel") emptyMap() else mapOf("d1" to BestSet(60.0, 8.0), "d2" to BestSet(20.0, 10.0), "d4" to BestSet(27.5, 12.0))
                    val done = w.copy(entries = w.entries.map { e -> e.copy(best = bests[e.id], sets = e.sets.map { if (it.warmup) it else it.copy(done = true) }) })
                    _summary.value = SessionCore.summary(done, (w.start ?: now().toDouble()) + 52 * 60_000, hr = 128 to 164, kcal = 312.0)
                    commit(_state.value.copy(workout = null))
                }
            }
            "weighin" -> _state.value.ready?.today?.let { commit(_state.value.copy(workout = null)); weighInFor.value = it; bodyWeight.value = 78.4 }
            "checkin" -> _state.value.ready?.today?.let { commit(_state.value.copy(workout = null)); checkinStep.value = 0; checkinFor.value = it }
            "countdown" -> _state.value.ready?.today?.let { commit(_state.value.copy(workout = null)); _countIn.value = CountIn(now() - 1200, it) }
            "go" -> goAt.value = now() + 600_000
            "idle" -> { askDone.value = true; idleMinutes.value = 47; idleEndsAt.value = now() + 180_000 }
            "left" -> { askDone.value = true; idleLeft.value = true; idleEndsAt.value = now() + 240_000 }
        }
    }
}
