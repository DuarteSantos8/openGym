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
)

@Serializable
data class RestInfo(val endsAt: Double, val total: Double? = null)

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
data class SideRow(val w: Double? = null, val r: Double? = null, val done: Boolean = false,
                   /** How hard it was, once it is done and rated (1.4.8). */
                   val rpe: Double? = null, val rir: Double? = null)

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
    /**
     * One side of a timed per-side set ("L", "R"), its other side in the row next to it, and the
     * seconds to switch to that one (0: none). Older phones never send them.
     */
    val half: String? = null,
    val turn: Double? = null,
    /** How hard it was, once it is done and rated (1.4.8, #1603): one of the two. Older phones never send them. */
    val rpe: Double? = null,
    val rir: Double? = null,
) {
    /** Its rating in the scale the profile logs ("rpe" / "rir"), one side's own on a per-side set; null without one in that scale. */
    fun rating(kind: String?, side: String? = null): Double? {
        val one = side?.let { sides?.get(it) }
        return when (kind) {
            "rpe" -> if (one != null) one.rpe else rpe
            "rir" -> if (one != null) one.rir else rir
            else -> null
        }
    }

    /** This row (one side of it, on a per-side set) rated: one scale, never both, as on the phone. */
    fun rated(rpe: Double?, rir: Double?, side: String? = null): SetRow {
        if (rpe == null && rir == null) return this
        val s = sides
        return if (side != null && s != null) copy(sides = s.with(side, s[side].copy(rpe = rpe, rir = rir)))
        else copy(rpe = rpe, rir = rir)
    }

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
    /** The decimal sign the phone prints, sent only when `lang` does not tell it (Swiss German). See NumberText. */
    val dec: String? = null,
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
 * "+10 kg × 8", "× 12", "45 s" or "45 s · 24 kg" for a weighted hold (#2195), the side's own numbers on
 * a per-side set. Null for cardio or a set with nothing to say. The same line the Apple Watch shows (SessionStore.nextSetNumbers).
 */
fun nextSetNumbers(e: Entry, si: Int, workoutUnit: String, mark: String = "."): String? {
    val s = e.sets.getOrNull(si) ?: return null
    if (e.isCardio) return null
    val side = s.sideUp
    val weight = (if (side != null) s.sides?.get(side)?.w else null) ?: s.w
    val kg = loadText(e, weight, workoutUnit, mark)
    if (e.isTimed) return s.sec?.takeIf { it > 0 }?.let { listOfNotNull("${formatNumber(it, mark)} s", kg).joinToString(" · ") }
    val reps = (if (side != null) s.sides?.get(side)?.r else null) ?: s.r
    val times = reps?.takeIf { it > 0 }?.let { "× ${formatNumber(it, mark)}" }
    return listOfNotNull(kg, times).joinToString(" ").ifEmpty { null }
}

/** "24 kg", or "+10 kg" on a bodyweight exercise, in the exercise's own unit; null without a load. */
fun loadText(e: Entry, load: Double?, workoutUnit: String, mark: String = "."): String? =
    load?.takeIf { it > 0 }?.let { (if (e.isBodyweight) "+" else "") + formatNumber(it, mark) + " " + e.weightUnit(workoutUnit) }
