package ch.duartesantos.opengym.wear

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/*
 * What the phone sends the watch (frontend/src/lib/watch-sync.js buildSnapshot), as the watch reads
 * it: the very JSON the Apple Watch gets (ios/App/WatchCore Model.swift). Plain data, no media.
 * Every field the phone may leave out is optional and unknown fields are ignored, so an older or a
 * newer phone never makes the watch fail to read a snapshot.
 */

/** The one JSON setup for the snapshot, the saved state and the events. */
val WireJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
    coerceInputValues = true
    isLenient = true
}

@Serializable
data class Snapshot(
    val v: Int = 1,
    val unit: String? = null,
    val restSec: Double? = null,
    val active: ActiveWorkout? = null,
    val ready: Ready? = null,
    val settings: WatchSettings? = null,
    /** Workouts discarded on the phone lately: one of these that leaves was not finished (#776). */
    val discarded: List<String>? = null,
    /** The week streak (lib/streak.js), for the Tile and the complication. Wear OS only so far. */
    val streak: Streak? = null,
    /** The ids of the watch's events the phone has applied lately: the outbox lets go of them. */
    val acked: List<String>? = null,
    /** The phone's clock when it made this (ms, protocol 2): the watch's clock offset (ClockOffset). */
    val now: Double? = null,
    /** The routines file this snapshot goes with (lib/watch-routines-file.js); none from an older phone. */
    val routinesHash: String? = null,
) {
    companion object {
        fun parse(json: String): Snapshot? = try { WireJson.decodeFromString(serializer(), json) } catch (_: Exception) { null }
    }
}

@Serializable
data class Streak(val weeks: Int = 0, val thisWeekDone: Boolean = false)

/** What the watch can start by itself: today's planned session and a few other routines. */
@Serializable
data class Ready(val today: ReadySession? = null, val others: List<ReadySession> = emptyList())

/** The file the phone sends with every routine the watch can start: `ready.others` is only what fitted the snapshot. */
@Serializable
data class RoutinesFile(val h: String, val others: List<ReadySession> = emptyList())

@Serializable
data class ReadySession(
    val routineIds: List<String> = emptyList(),
    val name: String = "",
    val entries: List<Entry> = emptyList(),
    val healthType: String? = null,
    /** Each muscle's name in the app's language, carried into the workout it starts. Older phones never send it. */
    val muscleNames: Map<String, String>? = null,
    /** The phone's folder for it; none from an older phone or for a routine in no folder. */
    val folder: String? = null,
)

@Serializable
data class ActiveWorkout(
    val id: String? = null,
    val name: String = "",
    val unit: String = "kg",
    val cur: Int = 0,
    val restSec: Double = 0.0,
    val rest: RestInfo? = null,
    /** The phone's rest is paused (`rest` is null then), not skipped: the watch keeps its own (#1149). */
    val restPaused: Boolean? = null,
    /** The seconds a paused rest holds at (protocol 2). */
    val restLeft: Double? = null,
    /** When the rest was last changed on purpose, phone clock (ms, protocol 2): followed only when newer (RestFollow). */
    val restAt: Double? = null,
    val entries: List<Entry> = emptyList(),
    /** When it started (ms since 1970), for the summary's duration. */
    val start: Double? = null,
    val healthType: String? = null,
    /** When it was last worked on on the phone (ms, #904). */
    val activeAt: Double? = null,
    /** Paused on the phone at this moment (ms, #976): the workout clock stands still until it resumes. */
    val pausedAt: Double? = null,
    /** The phone walked out of the gym at this moment (ms, forgotten workouts, 1.4.5): asked at once. */
    val leftGymAt: Double? = null,
    /** Each muscle's name in the app's language, for the Muscles page. Older phones never send it. */
    val muscleNames: Map<String, String>? = null,
    /** The workout's own note (the phone's session note, cut at 280), for the Overview's "Add session note". */
    val note: String? = null,
    /** The phone's circuit clock while it runs for this workout (HIIT intervals, EMOM, AMRAP, a circuit): the step
     *  on now, which the set page shows as the interval screen (Intervals). Older phones never send it. */
    val circuit: CircuitStep? = null,
    /** The groups that clock runs: an exercise in one shows the phone's "Ready when you are" and Start the clock
     *  instead of the set, never a hold of the watch's own. Older phones never send it. */
    val clocks: List<ClockPlan>? = null,
)

@Serializable
data class RestInfo(val endsAt: Double, val total: Double? = null)

/** One step of the phone's circuit clock (lib/watch-sync.js watchCircuit, docs/WATCH_SYNC.md "A circuit's clock"). */
@Serializable
data class CircuitStep(
    /** The step's number in the run: Skip, Done and Pause here name it, so a late one does nothing. */
    val s: Int = 0,
    /** The run's id (its step numbers start again with each run): named with `s`. */
    val run: Long? = null,
    /** "prep" (get ready), "work" or "rest". */
    val k: String = "",
    /** "intervals", "emom", "amrap" or "circuit". */
    val mode: String? = null,
    /** The exercise (its index in the workout): the one on now for work, up next for get ready and a rest. */
    val i: Int = -1,
    /** Its round, from 1, and how many there are (none for AMRAP, which runs to its cap). */
    val r: Int = 1,
    val n: Int? = null,
    /** The work's length in seconds; 0 for an open station (reps, ended with Done). */
    val sec: Double? = null,
    /** Work only: the rest after it (s), or `last`: the run ends with this work. */
    val rest: Double? = null,
    val last: Boolean? = null,
    /** When the step ends (ms, the phone's clock) and its length (s); none for an open station. */
    val endsAt: Double? = null,
    val total: Double? = null,
    /** The phone paused its clock, `left` seconds standing. */
    val paused: Boolean? = null,
    val left: Double? = null,
    /** A reps station's target as the phone's player has it now: what Done logs. */
    val reps: Double? = null,
    /** "L" or "R": a per-side hold's side. */
    val side: String? = null,
)

/** A group the phone's circuit clock runs (lib/watch-sync.js watchClocks), in the app's language. */
@Serializable
data class ClockPlan(
    /** The exercises of the group (their index in the workout). */
    val at: List<Int> = emptyList(),
    /** "intervals", "emom", "amrap" or "circuit". */
    val mode: String? = null,
    /** Its name ("Intervals"), its plan ("0:15 on, 1:10 off × 5") and how long the clock runs, get ready
     *  included ("6:05 on the clock"; none when a station has no clock). */
    val title: String = "",
    val plan: String = "",
    val time: String? = null,
)

@Serializable
data class Entry(
    val id: String,
    val name: String = "",
    /** "reps", "time" (a hold, `sec` per set) or "cardio" (logged on the phone). */
    val mode: String = "reps",
    val restSec: Double? = null,
    val last: String? = null,
    val sets: List<SetRow> = emptyList(),
    val bodyweight: Boolean? = null,
    val perSide: Boolean? = null,
    val group: String? = null,
    val best: BestSet? = null,
    val assisted: Boolean? = null,
    val step: Double? = null,
    /** Its own weight unit when it is not the workout's (#657). */
    val unit: String? = null,
    /** What it trains, with the phone's weights (1 main, 0.4 helper). Older phones never send it. */
    val muscles: Map<String, Double>? = null,
) {
    val isTimed get() = mode == "time"
    val isCardio get() = mode == "cardio"
    val isBodyweight get() = bodyweight == true
    fun weightUnit(workoutUnit: String) = unit ?: workoutUnit
    /** What one of its kilos or pounds is in `workoutUnit`, for a total that mixes exercises. */
    fun factor(workoutUnit: String): Double {
        val own = weightUnit(workoutUnit)
        if (own == workoutUnit) return 1.0
        return if (own == "lb") 0.45359237 else 1 / 0.45359237
    }
    /** The step the weight moves in: the phone's, else 2.5 kg / 5 lb. */
    fun stepOr(workoutUnit: String) = step?.takeIf { it > 0 } ?: if (weightUnit(workoutUnit) == "lb") 5.0 else 2.5
}

@Serializable
data class BestSet(val w: Double? = null, val r: Double? = null, val sec: Double? = null)

@Serializable
data class SideRow(val w: Double? = null, val r: Double? = null, val done: Boolean = false)

@Serializable
data class Sides(val L: SideRow = SideRow(), val R: SideRow = SideRow()) {
    operator fun get(side: String) = if (side == "R") R else L
    fun with(side: String, row: SideRow) = if (side == "R") copy(R = row) else copy(L = row)
}

@Serializable
data class SetRow(
    val w: Double? = null,
    val r: Double? = null,
    val sec: Double? = null,
    val done: Boolean = false,
    val warmup: Boolean = false,
    val at: Double? = null,
    val sides: Sides? = null,
    /** The set's id (protocol 2, #1162): events name it, pending ticks are kept by it. */
    val sid: String? = null,
    /** The rest after this set when it is not the exercise's (a warm-up's, a pyramid step's, #1839). */
    val rest: Double? = null,
) {
    /** The side up next on a per-side set ("L", then "R"), or null. */
    val sideUp: String? get() = sides?.let { if (!it.L.done) "L" else if (!it.R.done) "R" else null }
}

/** The phone's watch settings (lib/watch-settings.js + watchExtras). */
@Serializable
data class WatchSettings(
    val health: Boolean? = null,
    val restHaptics: Boolean? = null,
    val crown: String? = null,
    val lang: String? = null,
    val weighIn: Boolean? = null,
    val lastBw: Double? = null,
    val show: WatchShow? = null,
    val effort: String? = null,
    val autoHolds: Boolean? = null,
    /** The app's accent colour ("#rrggbb", the dark theme's) and the ink that reads on it (1.4.5). */
    val accent: String? = null,
    val onAccent: String? = null,
    /** The phone's Settings → Workout → Forgotten workouts (1.4.5); null from an older phone. */
    val forgotten: ForgottenSettings? = null,
    /** The Overview may offer "Add session note" (the phone applies workoutNote); null from an older phone. */
    val workoutNote: Boolean? = null,
    /** The year of birth, sent only for ages 10 to 100 and only while the Zones page is on. */
    val birthYear: Int? = null,
    /** A workout started here asks the daily check-in first (#1535); null from an older phone, which never asks. */
    val checkin: Boolean? = null,
    /** The newest day answered on the phone (YYYY-MM-DD): today's answered, nothing to ask. */
    val checkinDay: String? = null,
)

/** When "Still training?" comes and how long it waits (lib/forgotten-workout.js). Minutes; askMin 0 = never. */
@Serializable
data class ForgottenSettings(
    val askMin: Double? = null,
    val graceMin: Double? = null,
    val leaveGym: Boolean? = null,
)

@Serializable
data class WatchShow(
    val clip: Boolean? = null,
    val hr: Boolean? = null,
    val last: Boolean? = null,
    val elapsed: Boolean? = null,
    val kcal: Boolean? = null,
    val next: Boolean? = null,
    val rest: String? = null,
    val zones: Boolean? = null,
) {
    val showHr get() = hr ?: true
    val showKcal get() = kcal ?: true
    val showLast get() = last ?: true
    val showNext get() = next ?: true
    val showZones get() = zones ?: true
}

/**
 * The weight and reps of set `si` of `e`, for the rest screen's "Next" (#911): "60 kg × 8",
 * "+10 kg × 8", "× 12" or "45 s", the side's own numbers on a per-side set. Null for cardio or a
 * set with nothing to say. The same line the Apple Watch shows (SessionStore.nextSetNumbers).
 */
fun nextSetNumbers(e: Entry, si: Int, workoutUnit: String): String? {
    val s = e.sets.getOrNull(si) ?: return null
    if (e.isCardio) return null
    if (e.isTimed) return s.sec?.takeIf { it > 0 }?.let { "${fmtNum(it)} s" }
    val side = s.sideUp
    val weight = (if (side != null) s.sides?.get(side)?.w else null) ?: s.w
    val reps = (if (side != null) s.sides?.get(side)?.r else null) ?: s.r
    val times = reps?.takeIf { it > 0 }?.let { "× ${fmtNum(it)}" }
    val load = weight ?: 0.0
    if (load > 0) {
        val kg = (if (e.isBodyweight) "+" else "") + fmtNum(load) + " " + e.weightUnit(workoutUnit)
        return if (times != null) "$kg $times" else kg
    }
    return times
}

private fun fmtNum(v: Double): String {
    val r = Math.round(v * 100) / 100.0
    return if (r == Math.floor(r)) r.toLong().toString() else r.toString().trimEnd('0').trimEnd('.')
}
