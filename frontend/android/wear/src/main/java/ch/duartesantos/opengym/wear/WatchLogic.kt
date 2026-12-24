package ch.duartesantos.opengym.wear

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/*
 * The 1.4.5 watch redesign's rules, as plain functions: the Kotlin twins of the Apple Watch's
 * WatchCore Plan.swift, Overview.swift, SetNav.swift, RestMath.swift, Outbox.swift (waitingSets,
 * SyncState) and the Effort / WeighIn / Countdown / Idle / TouchLock parts of SessionCore.swift.
 * The screens (ui/) only call these, so both watches behave alike. Tested in WatchLogicTest.kt.
 */

/** What the start screen says about a routine: "5 exercises, 17 sets" (warm-ups don't count). */
object Plan {
    fun size(entries: List<Entry>): Pair<Int, Int> {
        val real = entries.filter { it.sets.isNotEmpty() }
        return real.size to real.sumOf { e -> e.sets.count { !it.warmup } }
    }

    /** What is ready, with every routine when the file on the watch is the one the snapshot names; else the snapshot's own list (an older phone, a first launch before the file arrives, an out-of-date file). */
    fun merged(ready: Ready?, hash: String?, file: RoutinesFile?): Ready? =
        if (ready == null || hash == null || file == null || file.h != hash) ready else ready.copy(others = file.others)

    /** What the watch tells the phone about its routines: the hash of the file it shows ("" for the snapshot's own list) and how many it lists, today's included. */
    fun routinesReport(ready: Ready?, hash: String?, file: RoutinesFile?): Pair<String, Int> {
        val shown = merged(ready, hash, file)
        val used = hash != null && file?.h == hash && ready != null
        return (if (used) hash!! else "") to ((shown?.today?.routineIds?.size ?: 0) + (shown?.others?.size ?: 0))
    }

    /** The folder name to draw above the routine at `index`: where it differs from the one before (the phone sends them grouped), else null. */
    fun folderHeader(index: Int, others: List<ReadySession>): String? {
        val f = others.getOrNull(index)?.folder?.trim()
        if (f.isNullOrEmpty()) return null
        return if (index > 0 && others[index - 1].folder == others[index].folder) null else f
    }
}

/** "#30d158" as an ARGB int, or null for anything that is not a #rrggbb colour. */
object Hex {
    fun argb(hex: String?): Long? {
        if (hex == null || hex.length != 7 || !hex.startsWith("#")) return null
        val n = hex.substring(1).toLongOrNull(16) ?: return null
        return 0xFF000000L or n
    }
}

/* ---------- the Overview ---------- */

data class OverviewRow(
    val index: Int,
    val id: String,
    val name: String,
    /** Work sets done and in all (warm-ups not counted, unless the exercise has nothing else). */
    val done: Int,
    val total: Int,
    val current: Boolean,
    val finished: Boolean,
    /** The first exercise of a superset: the heading goes above it. */
    val supersetStart: Boolean,
    val inSuperset: Boolean,
)

/** A visual block on the Overview: either one standalone exercise or one contiguous superset group. */
data class OverviewSection(
    val id: Int,
    val isSuperset: Boolean,
    val rows: List<OverviewRow>,
)

object Overview {
    fun rows(w: ActiveWorkout, current: Int): List<OverviewRow> {
        val entries = w.entries
        return entries.mapIndexed { i, e ->
            val work = e.sets.filter { !it.warmup }
            val counted = if (work.isEmpty()) e.sets else work
            val grouped = inSuperset(entries, i)
            val first = grouped && (i == 0 || entries[i - 1].group != e.group)
            OverviewRow(i, e.id, e.name, counted.count { it.done }, counted.size, i == current,
                e.sets.isNotEmpty() && e.sets.all { it.done }, first, grouped)
        }
    }

    fun sections(w: ActiveWorkout, current: Int): List<OverviewSection> {
        val out = mutableListOf<OverviewSection>()
        for (row in rows(w, current)) {
            if (!row.inSuperset) {
                out.add(OverviewSection(row.index, isSuperset = false, rows = listOf(row)))
            } else if (row.supersetStart || out.lastOrNull()?.isSuperset != true) {
                out.add(OverviewSection(row.index, isSuperset = true, rows = listOf(row)))
            } else {
                val last = out.last()
                out[out.lastIndex] = last.copy(rows = last.rows + row)
            }
        }
        return out
    }

    /** A group shared with a neighbour (a group of one is not a superset). */
    fun inSuperset(entries: List<Entry>, i: Int): Boolean {
        val g = entries.getOrNull(i)?.group ?: return false
        return (i > 0 && entries[i - 1].group == g) || (i + 1 < entries.size && entries[i + 1].group == g)
    }

    /** The other exercises of `i`'s superset, in order: the set page names them. */
    fun partners(entries: List<Entry>, i: Int): List<String> {
        if (!inSuperset(entries, i)) return emptyList()
        val g = entries[i].group
        var lo = i; var hi = i
        while (lo > 0 && entries[lo - 1].group == g) lo--
        while (hi + 1 < entries.size && entries[hi + 1].group == g) hi++
        return (lo..hi).filter { it != i }.map { entries[it].name }
    }

    /** Past the last exercise: every set done or passed over, the Overview's Finish is next. */
    fun atEnd(s: SessionState): Boolean {
        val w = s.workout ?: return false
        return s.entryIndex >= w.entries.size
    }

    /** The page the end of the workout opens on: SET while the set just logged can be rated, OVERVIEW otherwise; null mid-workout (#1637). */
    fun endPage(s: SessionState, last: SetRef?): Page? =
        if (!atEnd(s)) null else if (Effort.canRate(s, last)) Page.SET else Page.OVERVIEW

    /** The end of the workout goes to the Overview at once, unless the set just logged can still be rated (#1637). */
    fun goesToOverview(s: SessionState, last: SetRef?) = endPage(s, last) == Page.OVERVIEW
}

/* ---------- ‹ › and fixing a logged set ---------- */

data class SetRef(val entry: Int, val set: Int)

object SetNav {
    /** "Set 2 of 4": a work set among the work sets, a warm-up among the warm-ups. */
    fun place(e: Entry, si: Int): Pair<Int, Int> {
        if (si !in e.sets.indices) return 0 to 0
        val warm = e.sets[si].warmup
        val same = e.sets.indices.filter { e.sets[it].warmup == warm }
        return (same.indexOf(si) + 1) to same.size
    }

    /** The set `by` rows away from `si` in the exercise, or null past either end. */
    fun step(e: Entry, from: Int, by: Int): Int? = (from + by).takeIf { it in e.sets.indices }

    /** ‹ or › from `ref`: inside the exercise, else in a superset the partner's last (‹) or first (›) set; null at the ends of the group and outside a superset. */
    fun cross(entries: List<Entry>, ref: SetRef, d: Int): SetRef? {
        val e = entries.getOrNull(ref.entry) ?: return null
        step(e, ref.set, d)?.let { return SetRef(ref.entry, it) }
        val n = ref.entry + if (d < 0) -1 else 1
        val p = entries.getOrNull(n) ?: return null
        if (!Overview.inSuperset(entries, ref.entry) || p.group != e.group || p.sets.isEmpty()) return null
        return SetRef(n, if (d < 0) p.sets.lastIndex else 0)
    }
}

/** RPE or RIR on a set, in the scale the phone's profile logs (lib/history.js EFFORT). */
data class EffortRating(val kind: String, val value: Double)

object SetFix {
    data class Numbers(val w: Double? = null, val r: Double? = null, val sec: Double? = null)

    /** What was logged on a done set (one side's numbers on a per-side set), or null. */
    fun logged(row: SetRow, side: String?): Numbers? {
        val sides = row.sides
        if (side != null && sides != null) {
            val one = sides[side]
            return if (one.done) Numbers(one.w, one.r, null) else null
        }
        return if (row.done) Numbers(row.w, row.r, row.sec) else null
    }

    /**
     * The effort the rest's chips give the set just done (`side` the one ticked last), as fixes of it:
     * the state and the events for the phone, one per side, each with its own id. On a per-side set
     * every side done so far takes it: the first goes straight to the second with no rest between
     * them, so the rest after the second is the only moment to rate it from the wrist (#1929, as
     * SetNav.swift rate). No events when nothing done can take it.
     */
    fun rate(s0: SessionState, ei: Int, si: Int, side: String?, effort: EffortRating, now: Double, id: () -> String, off: Long = 0): Pair<SessionState, List<Event>> {
        val both = s0.workout?.entries?.getOrNull(ei)?.sets?.getOrNull(si)?.sides
        val sides = if (side != null && both != null) listOf("L", "R").filter { both[it].done || it == side } else listOf(side)
        var s = s0
        val events = mutableListOf<Event>()
        for (one in sides) {
            val row = s.workout?.entries?.getOrNull(ei)?.sets?.getOrNull(si) ?: continue
            val n = logged(row, one) ?: continue
            val (next, event) = correct(s, ei, si, one, n, effort, now, id(), off)
            if (event == null) continue
            s = next
            events += event
        }
        return s to events
    }

    /**
     * A done set with new numbers: the setDone the phone already knows, a moment later than the
     * set's own tick so it wins there (Workout.jsx setDone: the later tick wins), and without `hr`,
     * so the phone keeps the set's own heart rate. Null for a set not done, cardio, or a row gone.
     */
    fun correct(s: SessionState, ei: Int, si: Int, side: String?, to: Numbers, effort: EffortRating? = null,
                now: Double, id: String, off: Long = 0): Pair<SessionState, Event?> {
        val w = s.workout ?: return s to null
        val e = w.entries.getOrNull(ei) ?: return s to null
        val row = e.sets.getOrNull(si) ?: return s to null
        val oneSide = side?.takeIf { row.sides != null }
        if (e.isCardio || logged(row, oneSide) == null) return s to null
        // Later than the set's own stamp on this watch's clock (the phone's `at` plus `off`), so it wins there;
        // no restEnd: a correction starts no rest (protocol 2).
        val at = max(now, (row.at ?: 0.0) + off + 1)
        var weight = to.w; var reps = to.r; var sec = to.sec
        if (e.isTimed) {
            reps = null
            if ((row.w ?: 0.0) <= 0) weight = null       // a hold without weight stays without
        } else sec = null
        return SessionCore.tick(s, ei, si, oneSide, weight, reps, sec, at, id, effort = effort)
    }
}

/**
 * The numbers on the set page for the set up next (what Done logs). `key` names the set they belong
 * to, `from` what the phone's plan said when they were loaded: while the lifter has not changed
 * them here, a change of the plan on the phone (another weight for this set) comes through; once
 * the crown or the keypad has touched them, they are the lifter's and stay.
 */
data class Draft(val key: String = "", val w: Double = 0.0, val r: Double = 0.0, val sec: Double = 30.0,
                 val from: SetFix.Numbers? = null) {
    val touched: Boolean get() = from != null && (w != (from.w ?: 0.0) || r != (from.r ?: 0.0) || sec != (from.sec ?: 0.0))
}

object Drafts {
    /** Which set a draft belongs to: the workout, the exercise (not only its row: the phone may move it), the set, the side. */
    fun key(wid: String?, exId: String?, ei: Int, si: Int?, side: String?) = "$wid#$exId#$ei#$si#$side"

    /**
     * The draft after the state changed: another set (or `force`) loads the plan's numbers; the
     * same set keeps what is on the screen, unless the plan's numbers changed on the phone and
     * nobody touched them here.
     */
    fun next(cur: Draft, key: String, w: Double, r: Double, sec: Double, force: Boolean = false): Draft {
        val plan = SetFix.Numbers(w, r, sec)
        val fresh = Draft(key, w, r, sec, plan)
        if (force || cur.key != key) return fresh
        if (cur.from == null || cur.touched || cur.from == plan) return cur
        return fresh
    }
}

/** A number typed on the watch's keypad: whole digits, a point, `decimals` after it. */
data class Keypad(val decimals: Int, val text: String = "") {
    fun press(key: String): Keypad {
        if (key == ".") {
            if (decimals <= 0 || text.contains('.')) return this
            return copy(text = (if (text.isEmpty()) "0" else text) + ".")
        }
        if (key.length != 1 || key[0] !in '0'..'9') return this
        val dot = text.indexOf('.')
        return when {
            dot >= 0 -> if (text.length - dot - 1 < decimals) copy(text = text + key) else this
            text == "0" -> copy(text = key)                       // no leading zeros
            text.length < MAX_WHOLE -> copy(text = text + key)
            else -> this
        }
    }

    fun back(): Keypad = if (text.isEmpty()) this else copy(text = text.dropLast(1))

    /** The number typed, null while nothing is ("62." is 62). */
    val value: Double? get() = if (text.isEmpty()) null else text.removeSuffix(".").toDoubleOrNull()

    fun fits(range: ClosedFloatingPointRange<Double>) = value?.let { it in range } ?: false

    /** Whether ✓ answers: nothing typed (it keeps the number shown and closes) or a number that fits. */
    fun confirms(range: ClosedFloatingPointRange<Double>) = text.isEmpty() || fits(range)

    companion object { const val MAX_WHOLE = 4 }
}

/* ---------- the rest ---------- */

object RestMath {
    const val STEP_MS = 15_000L

    /** The rest's end after −15 s, or null when that is the end of it (a Skip, as on the phone). */
    fun minus(end: Long, now: Long, by: Long = STEP_MS): Long? = (end - by).takeIf { it - now >= 1000 }

    /**
     * A rest end from the phone's snapshot is followed only when it is a new one: the same end sent
     * again (with an unrelated change) no longer undoes a ±15 or brings a skipped rest back.
     */
    fun follows(phoneEnd: Double, last: Double?): Boolean = phoneEnd != last

    /**
     * The phone ended its rest early (Skip there, #1149): the end it had sent is gone before it came,
     * and not for a pause. The watch ends its own rest too, or it counts on after the phone moved on.
     */
    fun phoneSkipped(lastPhoneEnd: Double?, phoneEnd: Double?, paused: Boolean, now: Long): Boolean =
        lastPhoneEnd != null && phoneEnd == null && !paused && lastPhoneEnd - now > SKIP_MARGIN_MS

    /**
     * A phone end at most this far ahead when its rest went is a rest that ran out, not a Skip: a
     * watch clock a few seconds behind the phone's would otherwise cut its rest short, with no buzz
     * (#1165 review). Protocol 1 only: with `restAt` the phone says what happened.
     */
    const val SKIP_MARGIN_MS = 3_000L

    /** How much of the rest is left: 1 at its start, 0 at its end. */
    fun left(start: Long, end: Long, now: Long): Float {
        val total = end - start
        if (total <= 0) return 0f
        return ((end - now).toFloat() / total).coerceIn(0f, 1f)
    }

    /** The rest's net change made with −15 and +15, as the circle reads it: signed seconds, "+30", "−15", "+105"; null at 0 (no circle). */
    fun shiftText(net: Int): String? {
        if (net == 0) return null
        return (if (net > 0) "+" else "−") + kotlin.math.abs(net)
    }

    /** The last three seconds, as shown (the clock rounds up). */
    fun warn(leftSec: Double): Boolean = kotlin.math.ceil(leftSec) in 1.0..3.0
}

object Effort {
    /** The scale's values from easy to hard, null for a scale the watch does not know. */
    fun notches(kind: String?): List<Double>? = when (kind) {
        "rpe" -> (0..8).map { 6.0 + it * 0.5 }
        "rir" -> listOf(5.0, 4.0, 3.0, 2.0, 1.0, 0.0)
        else -> null
    }

    /**
     * Whether this set takes a rating on that scale: a work set, not cardio (the phone's), and on a hold
     * no RIR, since seconds leave no reps in reserve (#1582). RPE rates a hold, as on the phone.
     */
    fun rates(kind: String?, e: Entry, row: SetRow): Boolean =
        notches(kind) != null && !e.isCardio && !row.warmup && !(e.isTimed && kind == "rir")

    /** The profile rates effort and `ref` is a set its scale applies to. */
    fun canRate(s: SessionState, ref: SetRef?): Boolean {
        if (ref == null) return false
        val e = s.workout?.entries?.getOrNull(ref.entry) ?: return false
        val row = e.sets.getOrNull(ref.set) ?: return false
        return rates(s.settings.effort, e, row)
    }

    fun name(kind: String) = if (kind == "rpe") "RPE" else "RIR"

    /** The quick ratings during the rest, hardest first: the phone's own steps, its last one open too (#1864). */
    fun chips(kind: String): List<Double> = if (kind == "rpe") listOf(10.0, 9.0, 8.0, 7.0, 6.0) else listOf(0.0, 1.0, 2.0, 3.0, 4.0)

    /**
     * A tap on the effort of a set being fixed: the next quick rating. From the one logged it goes on
     * round the scale and back to that (null: left as it was); from none, or one the chips do not have
     * (RPE 8.5), through all of them first.
     */
    fun next(kind: String, picked: Double?, logged: Double?): Double? {
        val all = chips(kind)
        val have = logged?.let { all.indexOf(it) } ?: -1
        val at = picked?.let { all.indexOf(it) } ?: -1
        if (have < 0) return if (at < 0) all.first() else all.getOrNull(at + 1)
        val i = ((if (at < 0) have else at) + 1) % all.size
        return if (i == have) null else all[i]
    }

    /** "4+" and "≤6" for the open ends, the number itself otherwise. */
    fun chipLabel(kind: String, v: Double, mark: String = "."): String {
        if (kind == "rpe" && v <= 6) return "≤6"
        if (kind == "rir" && v >= 4) return "4+"
        return formatNumber(v, mark)
    }

    /** The phone's colour band (lib/effort.js EFFORT_BANDS), by RIR: 0 nothing left … 5 easy. */
    fun band(kind: String, value: Double): Int {
        val rir = if (kind == "rpe") 10 - value else value
        val tops = listOf(0.25, 0.75, 1.5, 2.5, 3.5)
        return tops.indexOfFirst { rir <= it }.let { if (it < 0) tops.size else it }
    }
}

/** The Pulse and Effort pages' arithmetic (WatchCore Metrics.swift). Volume and sets are SessionCore's. */
object Metrics {
    /** The mean of the readings (time, bpm) in whole bpm; none without any (zeros are no reading). */
    fun average(samples: List<Pair<Long, Int>>): Int? {
        val v = samples.map { it.second }.filter { it > 0 }
        return if (v.isEmpty()) null else Math.round(v.sum().toDouble() / v.size).toInt()
    }

    /** The lowest and highest reading in whole bpm; none without any (zeros are no reading). */
    fun range(samples: List<Pair<Long, Int>>): IntRange? {
        val v = samples.map { it.second }.filter { it > 0 }
        return if (v.isEmpty()) null else v.min()..v.max()
    }

    /** At most `n` points for drawing: buckets of consecutive samples, each averaged in time and value. */
    fun downsample(samples: List<Pair<Long, Int>>, n: Int): List<Pair<Double, Double>> {
        if (n <= 0) return emptyList()
        if (samples.size <= n) return samples.map { it.first.toDouble() to it.second.toDouble() }
        return (0 until n).map { i ->
            val chunk = samples.subList(i * samples.size / n, (i + 1) * samples.size / n)
            chunk.map { it.first.toDouble() }.average() to chunk.map { it.second.toDouble() }.average()
        }
    }

    /** The age in whole years, only from 10 to 100; none from a missing or implausible year of birth. */
    fun age(birthYear: Int?, year: Int): Int? = birthYear?.let { year - it }?.takeIf { it in 10..100 }

    /** Tanaka's estimate of the highest heart rate, 208 - 0.7 x age (the Apple Watch's WatchCore Metrics). */
    fun maxHeartRate(age: Int): Double = 208 - 0.7 * age

    /** The zone 1 to 5 of a reading by tenths of the max (the Apple Watch's WatchCore Metrics); zone 1 has no floor; none for no reading. */
    fun zone(bpm: Double, max: Double): Int? {
        if (bpm <= 0 || max <= 0) return null
        return (Math.floor(bpm * 10 / max + 1e-9).toInt() - 4).coerceIn(1, 5)
    }

    /** A zone's whole-bpm range; `lo` is null for zone 1 and `hi` for zone 5. */
    data class Band(val lo: Int?, val hi: Int?)

    /** The five zones' bpm ranges, Z1 first, edges that agree with `zone`. */
    fun zoneBands(max: Double): List<Band> {
        val floors = (2..5).map { Math.ceil(max * (it + 4) / 10 - 1e-9).toInt() }
        return (0..4).map { Band(floors.getOrNull(it - 1), floors.getOrNull(it)?.minus(1)) }
    }

    /** Seconds in each zone, Z1 first: a reading's zone gets the gap to the next, at most 30 s; the last counts nothing. */
    fun timeInZones(samples: List<Pair<Long, Int>>, max: Double): List<Double> {
        val t = DoubleArray(5)
        samples.zipWithNext().forEach { (a, b) ->
            zone(a.second.toDouble(), max)?.let { t[it - 1] += ((b.first - a.first) / 1000.0).coerceIn(0.0, 30.0) }
        }
        return t.toList()
    }

    data class ExerciseEffort(val id: String, val name: String, val value: Double)

    /** Today's effort: one row per exercise rated here, the mean of its rated sets, in workout order. */
    fun effort(s: SessionState): List<ExerciseEffort> {
        val w = s.workout ?: return emptyList()
        val efforts = s.efforts ?: return emptyList()
        return w.entries.mapIndexedNotNull { ei, e ->
            val v = e.sets.indices.mapNotNull { efforts[SessionCore.effortKey(w.entries, ei, it)] }
            if (v.isEmpty()) null else ExerciseEffort(e.id, e.name, v.average())
        }
    }

    data class MuscleSets(val name: String, val sets: Double)

    /** Sets done today per muscle, as the phone's live map counts them: each working set done adds the exercise's weight. Most first; the name the phone sent, else its key. */
    fun muscles(w: ActiveWorkout?): List<MuscleSets> {
        if (w == null) return emptyList()
        val tally = HashMap<String, Double>()
        for (e in w.entries) {
            val done = e.sets.count { it.done && !it.warmup }
            if (done == 0) continue
            for ((slug, weight) in e.muscles.orEmpty()) if (weight > 0) tally[slug] = (tally[slug] ?: 0.0) + weight * done
        }
        return tally.map { MuscleSets(w.muscleNames?.get(it.key) ?: it.key, it.value) }
            .sortedWith(compareByDescending<MuscleSets> { it.sets }.thenBy { it.name })
    }

    /** How many muscle rows fit in [room] dp: the "+N more" line (height [more]) is reserved unless every one of [total] muscles shows; the top muscle always does. */
    fun rowsThatFit(heights: List<Float>, room: Float, gap: Float, more: Float, max: Int = 5, total: Int = heights.size): Int {
        if (heights.isEmpty()) return 0
        for (n in minOf(max, heights.size) downTo 2) {
            val used = heights.take(n).sum() + gap * (n - 1) + (if (n < total) gap + more else 0f)
            if (used <= room) return n
        }
        return 1
    }

    /** A set count with at most one decimal and the language's decimal sign (NumberText). */
    fun setsText(v: Double, mark: String): String = formatNumber(Math.round(v * 10) / 10.0, mark)
}

/* ---------- the sync status ---------- */

/** What the watch says about its sets and the phone (the Apple Watch's SyncState). */
sealed class SyncState {
    object Synced : SyncState()
    data class Waiting(val n: Int) : SyncState()
    data class Away(val n: Int) : SyncState()

    val count: Int get() = when (this) { Synced -> 0; is Waiting -> n; is Away -> n }

    companion object {
        fun of(waiting: Int, reachable: Boolean): SyncState =
            if (waiting <= 0) Synced else if (reachable) Waiting(waiting) else Away(waiting)
    }
}

/**
 * Sets logged here that have not reached the phone yet: setDone events not delivered. A watch
 * status or a set's heart rate is not a set the lifter would miss (Outbox.swift waitingSets).
 */
fun OutboxCore.waitingSets(o: Outbox): Int = o.items.count { !it.delivered && eventType(it) == "setDone" }

fun OutboxCore.eventType(item: OutItem): String? = try {
    WireJson.parseToJsonElement(item.json).jsonObject["type"]?.jsonPrimitive?.content
} catch (_: Exception) { null }

/**
 * The set a running hold will log when it ends (the Apple Watch's holdFor). With "Timed holds start by
 * themselves" the phone runs the hold too and logs it first; this one is then over, unlogged, or it
 * would log the set after it. The set is found by its id when it has one (a set added or removed on the
 * phone moves the places), else by place. `w` is the weight on the screen when the hold began: a weighted
 * hold logs that, not the numbers of whatever set is picked by the time it ends.
 */
data class HoldSet(val entry: Int, val set: Int, val side: String?, val sid: String?, val w: Double? = null) {
    /** Where that set (and side, on a per-side set) is now in `s` as (entry, place), if it is still there and still to log. */
    fun placeIn(s: SessionState): Pair<Int, Int>? {
        val w = s.workout ?: return null
        val at = (if (!sid.isNullOrEmpty()) w.entries.indices.firstNotNullOfOrNull { ei ->
            w.entries[ei].sets.indexOfFirst { it.sid == sid }.takeIf { it >= 0 }?.let { ei to it }
        } else entry to set) ?: return null
        val row = w.entries.getOrNull(at.first)?.sets?.getOrNull(at.second) ?: return null
        return at.takeIf { !row.done && row.sideUp == side }
    }

    fun openIn(s: SessionState): Boolean = placeIn(s) != null
}

/* ---------- the 3-2-1, the touch lock, the weigh-in, a workout left running ---------- */

object Countdown {
    const val SECONDS = 3

    /** The number up `elapsedMs` after the countdown began: 3, 2, 1, then 0 (go). */
    fun number(elapsedMs: Long): Int = max(SECONDS - (max(elapsedMs, 0L) / 1000).toInt(), 0)
}

/** After the watch turns the page by itself, taps wait a second (the thumb that hit Done is still there). */
class TouchLock {
    private var until = 0L
    fun lock(at: Long) { until = at + 1000 }
    fun unlock() { until = 0 }
    fun allows(at: Long) = at >= until
}

/** When a workout shows: whether to ask for the heart rate and physical activity (calories) now. */
object PermissionAsk {
    /**
     * The lifter tapped "allow" and the heart rate is still not there: whether Android showed no dialog
     * at all (refused for good), so the app's own page in the watch's settings is the way. `couldBefore`
     * and `canAfter`: shouldShowRequestPermissionRationale before and after. A "no" just given is a no.
     */
    fun openSettings(granted: Boolean, couldBefore: Boolean, canAfter: Boolean): Boolean = !granted && !couldBefore && !canAfter

    fun due(hrOk: Boolean, activityOk: Boolean, askedThisLaunch: Boolean, activityAskedBefore: Boolean): Boolean =
        !askedThisLaunch && (!hrOk || (!activityOk && !activityAskedBefore))
}

object WeighIn {
    /** 79.4 → (79, 4); rounded to the tenth first, so 79.95 is (80, 0), never (79, 10). */
    fun parts(v: Double): Pair<Int, Int> {
        val tenths = Math.round(max(0.0, v) * 10)
        return (tenths / 10).toInt() to (tenths % 10).toInt()
    }

    /** The crown's and TalkBack's range, whole kg/lb: under the event's 700 so the top value is still sent. */
    fun minWhole(unit: String?) = 20
    fun maxWhole(unit: String?) = if (unit == "lb") 699 else 320

    /** The highest weigh-in the screen offers (699.9 lb, 320.9 kg). */
    fun top(unit: String?): Double = join(maxWhole(unit), 9)

    /** A weigh-in moved by `d` tenths, kept in the screen's range and on the tenth's grid. */
    fun stepTenths(v: Double, d: Int, unit: String?): Double =
        parts((v + d * 0.1).coerceIn(minWhole(unit).toDouble(), top(unit))).let { (wh, te) -> join(wh, te) }

    /** (79, 4) → 79.4, on the tenth's grid. */
    fun join(whole: Int, tenth: Int): Double = (whole * 10 + tenth.coerceIn(0, 9)) / 10.0

    /** The weigh-in event for the phone's body weight list (SessionCore.swift weighIn). */
    fun event(w: Double, at: Double, id: String): Event? {
        if (w <= 0 || w >= 700) return null
        return buildJsonObject {
            put("id", id); put("type", "weighIn"); put("w", Math.round(w * 10) / 10.0); put("at", at.toLong())
        }
    }
}

/**
 * The daily check-in before a workout started here (#1535, WatchCore DailyForm.swift), the phone's
 * lib/daily-form.js in short: sleep, energy and soreness, each 1 to 5. Asked once a day: not when the
 * phone says today is answered, not when this watch asked today (answered or skipped).
 */
object DailyForm {
    val keys = listOf("sleep", "energy", "sore")

    /** The day as the phone writes it, YYYY-MM-DD in the watch's own time zone (ISO calendar). */
    fun day(epochMs: Long, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String =
        java.time.Instant.ofEpochMilli(epochMs).atZone(zone).toLocalDate().toString()

    fun due(on: Boolean?, answeredDay: String?, askedDay: String?, today: String): Boolean =
        on == true && answeredDay != today && askedDay != today

    /** The event with the answers given (each 1 to 5, the rest left out), null with none. */
    fun event(answers: Map<String, Int>, at: Double, id: String): Event? {
        val given = keys.mapNotNull { k -> answers[k]?.takeIf { it in 1..5 }?.let { k to it } }
        if (given.isEmpty()) return null
        return buildJsonObject {
            put("id", id); put("type", "dailyForm"); put("at", at.toLong())
            for ((k, v) in given) put(k, v)
        }
    }
}

/**
 * A workout left running (forgotten workouts, the phone's lib/forgotten-workout.js and WatchCore's
 * Idle): "Still training?" after the phone's quiet spell (45 minutes unless changed), "Looks like
 * you left the gym" at once when the phone walked out of the gym, and the workout ends by itself
 * once the question has waited its grace (5 minutes), at its last set plus that set's rest. The
 * phone checks such a finish against its own log before saving it (staleWatchFinish, #904) and
 * keeps the workout running when it was used there.
 *
 * An older phone sends no choices: the watch then only asks after 20 minutes and never ends one,
 * as before 1.4.5 (there is no phone round trip on Wear OS to confirm it).
 */
object Idle {
    const val ASK_AFTER_MS = 20 * 60 * 1000L
    private const val MIN = 60_000.0

    enum class State { ACTIVE, ASK, LEFT, END }

    /** `askAfter` 0: never asks. `ends` false: asks only (an older phone). Times in ms. */
    data class Rules(val askAfter: Double, val grace: Double, val leaveGym: Boolean, val ends: Boolean) {
        companion object {
            val OLDER = Rules(ASK_AFTER_MS.toDouble(), 0.0, leaveGym = false, ends = false)
            fun from(f: ForgottenSettings?): Rules {
                if (f == null) return OLDER
                val ask = f.askMin ?: 45.0
                return Rules(if (ask > 0) ask * MIN else 0.0, max(1.0, f.graceMin ?: 5.0) * MIN, f.leaveGym == true, ends = true)
            }
        }
    }

    /** The last set logged (either side), or the phone's last use of the workout, else its start. */
    fun lastSet(w: ActiveWorkout): Double? {
        val ticks = w.entries.flatMap { it.sets }.mapNotNull { it.at }.filter { it > 0 }.maxOrNull()
        val phone = w.activeAt?.takeIf { it > 0 }
        return listOfNotNull(ticks, phone).maxOrNull() ?: w.start?.takeIf { it > 0 }
    }

    /**
     * What idle time counts from: the newest of the last set, when this watch picked the workout up,
     * the last change to it from either side (`activity`) and a "keep going" answered.
     */
    fun since(lastSet: Double, seen: Double?, activity: Double?, snooze: Double?) =
        maxOf(lastSet, seen ?: 0.0, activity ?: 0.0, snooze ?: 0.0)

    fun asks(since: Double, now: Double) = now - since >= ASK_AFTER_MS

    /** `since`: the last thing that counts. `leftAt`: the phone left the gym then. */
    fun state(since: Double, now: Double, rules: Rules = Rules.OLDER, leftAt: Double? = null): State {
        if (rules.leaveGym && leftAt != null && leftAt > since) {
            return if (rules.ends && now >= leftAt + rules.grace) State.END else State.LEFT
        }
        if (rules.askAfter <= 0) return State.ACTIVE
        val idle = now - since
        if (idle < rules.askAfter) return State.ACTIVE
        return if (rules.ends && idle >= rules.askAfter + rules.grace) State.END else State.ASK
    }

    /** When it ends by itself if nobody answers (for the card's words), or null if it never does. */
    fun endsAt(since: Double, rules: Rules, leftAt: Double? = null): Double? {
        if (!rules.ends) return null
        if (rules.leaveGym && leftAt != null && leftAt > since) return leftAt + rules.grace
        return if (rules.askAfter > 0) since + rules.askAfter + rules.grace else null
    }

    /** Its last set plus the rest after it, never later than now; nothing logged: its start. */
    fun endAt(w: ActiveWorkout, now: Double): Double {
        var bestAt = 0.0
        var rest = 0.0
        for (e in w.entries) for (s in e.sets) {
            val at = s.at ?: continue
            val done = s.done || s.sides?.let { it.L.done || it.R.done } == true
            if (at > 0 && done && at > bestAt) { bestAt = at; rest = e.restSec ?: w.restSec }
        }
        if (bestAt <= 0) return min(now, w.start?.takeIf { it > 0 } ?: now)
        return min(now, bestAt + max(0.0, rest) * 1000)
    }

    fun minutes(since: Double, now: Double) = max(0, ((now - since) / 60_000).toInt())
}

/**
 * When the heart-rate sensor (WorkoutService's Health Services exercise) may rest: a workout never
 * finished (left open on the phone, the watch on its charger) kept it running for good. Idle = no
 * set ticked, no rest or hold running, no change from the phone and no start for three hours; the
 * next set or phone change wakes it (the Apple Watch's SensorPlan, its tests case for case).
 */
object SensorPlan {
    const val IDLE_LIMIT_MS = 3 * 3600 * 1000.0

    /** The latest moment anything happened in the workout: its start, `seen` (picked up or changed here), each tick, the rest's end. */
    fun lastActivity(w: ActiveWorkout, seen: Double?): Double? =
        (listOf(w.start, seen, w.rest?.endsAt) + w.entries.flatMap { e -> e.sets.map { it.at } }).filterNotNull().maxOrNull()

    /** Whether the sensor should rest now. `busy`: a rest or hold runs on the watch. No known time: not idle. */
    fun idle(w: ActiveWorkout?, seen: Double?, now: Double, busy: Boolean): Boolean {
        if (w == null || busy) return false
        val last = lastActivity(w, seen) ?: return false
        return now - last >= IDLE_LIMIT_MS
    }
}

/**
 * One workout's calories across Health Services exercises (each counts from zero): an exercise
 * restarted mid-workout (sensor rest, service restart) adds on, a new workout starts again.
 */
class KcalCount {
    private var wid: String? = null
    var value: Double? = null; private set
    private var base = 0.0   // this workout's calories from exercises already ended
    private var from = 0.0   // the running exercise's total when this workout's count began
    private var raw = 0.0    // the running exercise's last total
    private var lost = false // a workout from before this process: its earlier calories are gone

    /** The workout `id` was restored after the process restarted: it sends no calories, the phone estimates them. */
    fun lose(id: String?) { wid = id; value = null; lost = true }

    /** A new exercise starts for the workout `id`. */
    fun start(id: String?) {
        if (id != wid) { wid = id; value = null; lost = false }
        base = value ?: 0.0; from = 0.0; raw = 0.0
    }

    /** The workout changed under a running exercise: the count starts again from its total now. */
    fun switchTo(id: String?) { wid = id; value = null; base = 0.0; from = raw; lost = false }

    /** The running exercise's total so far. */
    // raw is still tracked while lost, so a later switchTo counts from the right point.
    fun total(kcal: Double) { if (kcal >= 0) { raw = kcal; if (!lost) value = base + kcal - from } }
}

/**
 * The exercises' stills on the Overview (Paths.STILL_PREFIX): the phone sends the running
 * workout's, the watch keeps them under stills/<workout id>/<exercise id>.webp. The Apple Watch's
 * Overview mark: the still when there is one and the phone shows animations, never in Always On.
 */
object Stills {
    private val PLAIN = Regex("[A-Za-z0-9_-]{1,64}")
    /** A still is ~5 KB; anything past this is not one. */
    const val MAX_BYTES = 64 * 1024
    /** The set page's animated WebP: the phone sends none bigger (WatchBridgePlugin.CLIP_MAX). */
    const val CLIP_MAX_BYTES = 512 * 1024

    /** A name from the phone that may become a file or folder name here. */
    fun safe(id: String?) = id != null && PLAIN.matches(id)

    /** The workouts' folders to delete: all but the running one's. */
    fun stale(folders: List<String>, running: String?) = folders.filter { it != running }

    fun shows(have: Boolean, showClip: Boolean?, ambient: Boolean) = have && showClip != false && !ambient
}

/**
 * Always On on a screen that can burn in (AmbientDetails.burnInProtectionRequired): the whole
 * screen moves a few dp each minute (onUpdateAmbient), round a 3 × 3 grid, so no pixel stays lit.
 */
object BurnIn {
    const val DP = 3

    /** The offset in dp for the n-th minute in Always On: (0, 0) first, then the grid's other eight. */
    fun offset(n: Int): Pair<Int, Int> {
        val i = Math.floorMod(n + 4, 9)
        return ((i % 3) - 1) * DP to ((i / 3) - 1) * DP
    }
}

/**
 * The rest's buzz with the screen off: the watch's processor sleeps between heart-rate batches, and
 * a timer that only counts while it is awake comes late. So the app holds it awake for the rest (or
 * a hold), a little past its end, and never for longer than a rest can sensibly be.
 */
object AwakePlan {
    const val MAX_MS = 15 * 60_000L
    const val PAST_MS = 3_000L

    /** How long to stay awake for a countdown ending at `endsAt`; 0 for one that is over. */
    fun holdMs(endsAt: Long, now: Long): Long = if (endsAt <= now) 0 else min(endsAt - now + PAST_MS, MAX_MS)
}

/**
 * The watch telling the phone it is there (the Apple Watch's watchStatus): its version and the
 * time, so Settings on the phone can say "Last heard from the watch". Not more often than every
 * few hours, and again after an update.
 */
object CheckIn {
    const val EVERY_MS = 6 * 3600_000L

    fun due(lastAt: Long, lastVersion: String?, version: String, now: Long) =
        lastVersion != version || now - lastAt >= EVERY_MS || now < lastAt

    /** `routines`: the report of Plan.routinesReport; an older watch app sends none. */
    fun event(version: String, at: Long, id: String, routines: Pair<String, Int>? = null): Event = buildJsonObject {
        put("id", id); put("type", "watchStatus"); put("version", version); put("platform", "wear"); put("at", at)
        routines?.let { put("routinesHash", it.first); put("routinesCount", it.second) }
    }
}

/**
 * Whether the workout's foreground service (type health) may run. Before Android 14 always. From then
 * on it needs one of its permissions, and physical activity is one as good as the heart rate. Until
 * 1.4.8 only the heart rate counted: without it there was no service, and with the screen off the
 * rest ended without a buzz (#2122).
 */
object ServicePlan {
    fun mayRun(sdk: Int, heartRate: Boolean, activity: Boolean): Boolean = sdk < 34 || heartRate || activity
}

/**
 * Where the heart rate comes from: our own exercise (the sensor at workout rate, kept alive in the
 * background), unless another app is recording one already. Health Services ends that app's
 * exercise when a second one starts, so then the watch only measures.
 */
object HrPlan {
    /** `tracked`: Health Services' ExerciseTrackedStatus now (null: it would not say). */
    fun measureOnly(tracked: Int?, otherAppInProgress: Int) = tracked != null && tracked == otherAppInProgress

    /** An exercise of ours is running that no service owns (the process died, a start was cancelled): it must end. */
    fun stray(tracked: Int?, ownedInProgress: Int, serviceUp: Boolean) = tracked != null && tracked == ownedInProgress && !serviceUp
}

/**
 * Whether the phone is in reach for the sync line: any node the Data Layer is connected to, near
 * (Bluetooth) or not (over Wi-Fi), carries the sets across. `nearby` alone called a phone on Wi-Fi
 * out of reach while it synced.
 */
object Reach {
    fun phone(connected: Int) = connected > 0
    /** Whether the link is looked after now (every 30 s): a workout runs, or something still waits. */
    fun upkeep(workout: Boolean, waiting: Int) = workout || waiting > 0
}

/**
 * The curved line at the top of a round screen: the clock, and a word before it when there is arc
 * for one. "Quick check-in · 8:23" ran down the side of a 40 mm watch with the clock on its ear.
 */
/**
 * A title that may wrap, but only between words (watch-wear verification: "Ещё тренируешься?" broke
 * as "тренируешьс / я?" on a 192 dp watch at the largest font). The size its longest word fits at
 * (never under 12 sp); if that word is too long even then, the round-screen inset gives way for it
 * (never under `minInset`). `wordAt`: the longest word's width in dp at a size in sp.
 */
object TitleFit {
    data class Fit(val sp: Float, val inset: Float)

    fun of(sp: Float, width: Float, inset: Float, minInset: Float, wordAt: (Float) -> Float): Fit {
        val room = width - 2 * inset
        val w = wordAt(sp)
        if (w <= room || w <= 0f) return Fit(sp, inset)
        val s = (sp * room / w * 0.95f).coerceIn(12f, sp)
        val ws = wordAt(s)
        if (ws <= room) return Fit(s, inset)
        return Fit(s, ((width - ws * 1.04f) / 2f).coerceIn(minInset, inset))
    }

    /** The longest word of a title (by letters; the measure decides the rest). */
    fun longestWord(text: String): String = text.split(Regex("\\s+")).maxByOrNull { it.length } ?: text
}

/** Where a round screen's edge is: the left inset (dp) a line needs at height `y` (dp from the top) not to be cut by the circle. */
object RoundEdge {
    /** A line of text is about this many times its font size tall. */
    const val LINE = 1.17f

    fun inset(width: Float, height: Float, y: Float): Float {
        val r = minOf(width, height) / 2f
        val dy = (y - height / 2f).coerceIn(-r, r)
        return width / 2f - kotlin.math.sqrt(r * r - dy * dy)
    }
}

object TopLine {
    /** The left inset of left-aligned rows on a round screen, as a share of its width. */
    const val ROUND_INSET = 0.18f

    /** Whether `lead` fits before the clock: a short word on a small watch (under 210 dp), a few on a larger one. */
    fun leadFits(lead: String, widthDp: Int) = lead.length <= (if (widthDp < 210) 6 else 16)
}

/**
 * The decimal sign the phone prints in the app's language (lib/format.ts dateLocale, lib/number-input.js),
 * not the watch's: "62,5" in German, Latin digits and a point in Arabic. For the screen only: what is
 * stored or sent stays a number, and the keypad types and reads a point.
 */
object NumberText {
    /** The app's languages with a comma. frontend/src/lib/watch-numbers.test.js holds the list against the phone's Intl locales. */
    val COMMA_LANGS = setOf(
        "de", "es", "fr", "it", "pt", "pt-BR", "ca", "pl", "tr", "ru", "uk", "hu", "sv", "cs", "lt", "id", "vi", "da", "fi",
    )

    /** `sent`: the phone's own word on it (Swiss German is "de" here, but writes a point); `system`: the watch's sign, until a phone has said its language. */
    fun mark(lang: String?, sent: String?, system: Char): String = when {
        sent == "," || sent == "." -> sent
        lang.isNullOrEmpty() -> if (system == ',') "," else "."
        else -> if (lang in COMMA_LANGS) "," else "."
    }

    /** A number written with a point (the keypad's text, "62.") with the language's sign in it. */
    fun shown(text: String, mark: String): String = text.replace(".", mark)

    /** Always one decimal: "81,0" (the weigh-in, the mean effort). */
    fun tenths(v: Double, mark: String): String = shown("%.1f".format(java.util.Locale.ROOT, v), mark)
}

/** 62.25 → "62.25", 62.5 → "62.5", 60.0 → "60", with `mark` as the decimal sign ("62,5"). */
fun formatNumber(v: Double, mark: String = "."): String {
    val r = Math.round(v * 100) / 100.0
    if (r == floor(r)) return r.toLong().toString()
    return NumberText.shown(r.toString().let { if (it.contains('.')) it.trimEnd('0').trimEnd('.') else it }, mark)
}

/** A weight or rep count moved by the crown, on the field's grid and inside its range. */
fun nudge(v: Double, steps: Int, step: Double, lo: Double, hi: Double): Double {
    if (step <= 0) return v
    val k = v / step
    val idx = if (steps > 0) floor(k + 1e-9) + steps else kotlin.math.ceil(k - 1e-9) + steps
    return min(hi, max(lo, Math.round(idx * step * 100) / 100.0))
}
