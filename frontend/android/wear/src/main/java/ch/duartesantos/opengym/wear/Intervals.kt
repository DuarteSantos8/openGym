package ch.duartesantos.opengym.wear

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/**
 * The phone's interval clock (HIIT intervals, EMOM, AMRAP, a circuit: lib/watch-sync.js,
 * docs/WATCH_SYNC.md "A circuit's clock") as this watch reads it, the Apple Watch's rules
 * (WatchCore Model.swift CircuitStep and ClockPlan, SessionStore.interval and readyClock):
 *
 *   - while the clock runs, the set page is its interval screen: the step on now (`active.circuit`),
 *     its time on this watch's clock, Skip (and Done where the phone ends the work with it) and the clock's pause, each
 *     a `circuit` event naming the step, so a late one does nothing on the phone;
 *   - before it runs, an exercise of one of its groups (`active.clocks`) is the phone's "Ready when
 *     you are", never the set page: Start the clock sends `circuitStart`, and such an exercise never
 *     starts a hold of the watch's own. With the phone asleep the page says so after a few seconds,
 *     for as long as the phone would still take the tap.
 *
 * Pure, so the JVM tests run it (IntervalsTest).
 */
object Intervals {
    /** How long the ready page waits for the phone's clock after Start the clock; the phone ignores an older tap too. */
    const val WAIT_MS = 300_000L
    /** With no clock after this long (or the phone away), the ready page says what to do about it. */
    const val ASK_MS = 3_000L

    private val KINDS = setOf("prep", "work", "rest")

    /** The step on now, when the phone's clock runs for this workout and it is one this watch can show. */
    fun step(w: ActiveWorkout?): CircuitStep? {
        val c = w?.circuit ?: return null
        return c.takeIf { it.k in KINDS && it.i in w.entries.indices }
    }

    /** When the step ends on this watch's clock (`off`: this watch's clock minus the phone's); null for an open station. */
    fun endsAt(c: CircuitStep, off: Long): Long? = c.endsAt?.takeIf { it > 0 }?.let { it.toLong() + off }

    /** The seconds left at `now`: what it holds at while the phone has it paused; null for an open station. */
    fun leftSec(c: CircuitStep, now: Long, off: Long): Double? {
        // (paused without a time: an open station, which stays without one)
        if (c.paused == true) return c.left?.coerceAtLeast(0.0)
        val end = endsAt(c, off) ?: return null
        return ((end - now) / 1000.0).coerceAtLeast(0.0)
    }

    /**
     * Whether the phone's clock surely still runs step `c` at `now` (this watch's clock): a timed step
     * until its end. One paused, open (no end), or over by its time with no snapshot since (the phone
     * away) may have stopped, so it keeps no workout going by itself: the idle rules decide then.
     */
    fun running(c: CircuitStep, now: Long, off: Long): Boolean {
        if (c.paused == true) return false
        val end = endsAt(c, off) ?: return false
        return now < end
    }

    /** The ready page's group for exercise `ei`: the phone's clock would run it, none runs, and it has a set to do (`open`). */
    fun ready(w: ActiveWorkout?, ei: Int, open: Boolean, warmup: Boolean = false): ClockPlan? {
        // (a warm-up still to do stays a set: the phone's clock leaves warm-ups out)
        if (w == null || w.circuit != null || !open || warmup) return null
        return w.clocks?.firstOrNull { ei in it.at }
    }

    /** Whether exercise `ei` is the phone's clock's (it runs, or it would): never a hold of the watch's own. */
    fun onClock(w: ActiveWorkout?, ei: Int): Boolean = w?.clocks?.any { ei in it.at } == true

    /**
     * Whether a hold of the watch's own may start for set `si` of exercise `ei`: not while the phone's
     * clock runs, nor for an exercise it would run (its ready page), a warm-up's excepted (the clock
     * leaves warm-ups out). A workout without the phone's groups (started here, an older phone) holds as ever.
     */
    fun holdAllowed(w: ActiveWorkout?, ei: Int, si: Int): Boolean {
        if (w?.circuit != null) return false
        return !onClock(w, ei) || w?.entries?.getOrNull(ei)?.sets?.getOrNull(si)?.warmup == true
    }

    /**
     * A work just ended, for the wrist to hear: the clock moved on from it within the same run (to
     * its rest, or straight to the next work), an EMOM minute finished early turned to rest on the
     * same step, or the clock ended with it as its time ran out (the last interval). Not a stop
     * part-way, another workout's clock, or the same step again. `at` and `off`: this watch's now
     * and its clock minus the phone's; `phoneNow`: the snapshot's own time (the phone's clock),
     * which says when the clock ended there, so a stop that arrives late does not pass for a time up.
     */
    fun workEnded(was: CircuitStep?, now: CircuitStep?, at: Long = 0, off: Long = 0, phoneNow: Double? = null): Boolean {
        if (was?.k != "work") return false
        if (now != null && (was.run == null || now.run == null || was.run == now.run)) {
            return if (now.s == was.s) now.k == "rest" else now.s > was.s
        }
        if (was.paused == true) return false
        if (phoneNow != null && phoneNow > 0) return was.endsAt?.let { phoneNow >= it - 1_500 } ?: false
        val end = endsAt(was, off) ?: return false
        return at >= end - 1_500
    }

    /**
     * The phone's clock stopped during its rest, in the same workout, and no rest runs now: the
     * watch looks again for a hold to count in (the rest's end looked while the clock still ran,
     * when there is none). Never for a workout that replaced another (same, non-null id only).
     */
    fun holdAgain(before: ActiveWorkout?, after: ActiveWorkout?, restBefore: Boolean, restNow: Boolean): Boolean =
        restBefore && !restNow && before?.id != null && before.id == after?.id && before.circuit != null && after?.circuit == null

    /** Done on the interval screen: work the phone ends with Done, logged as done (an open station, an AMRAP's or EMOM's work under its clock). */
    fun offersDone(c: CircuitStep): Boolean = c.k == "work" && (c.endsAt == null || c.mode == "amrap" || c.mode == "emom")

    /** Skip, Done, Pause or Resume on the interval screen, for step `c.s` of run `c.run`. */
    fun act(wid: String, act: String, c: CircuitStep, at: Long, id: String): Event = buildJsonObject {
        put("id", JsonPrimitive(id)); put("type", JsonPrimitive("circuit")); put("wid", JsonPrimitive(wid))
        put("act", JsonPrimitive(act)); put("s", JsonPrimitive(c.s)); put("at", JsonPrimitive(at))
        // the run too: a stopped and restarted clock counts its steps from 0 again
        c.run?.let { put("run", JsonPrimitive(it)) }
    }

    /** Start the clock on the ready page, for exercise `ei` (the phone starts the group it is in). */
    fun start(wid: String, ei: Int, at: Long, id: String): Event = buildJsonObject {
        put("id", JsonPrimitive(id)); put("type", JsonPrimitive("circuitStart")); put("wid", JsonPrimitive(wid))
        put("entryIdx", JsonPrimitive(ei)); put("at", JsonPrimitive(at))
    }

    /** Start the clock was pressed at `asked` and the phone may still take it: no second tap. */
    fun starting(asked: Long?, now: Long): Boolean = asked != null && now - asked in 0 until WAIT_MS

    /** The ready page waits for the phone: pressed, the phone away or ASK_MS gone by with no clock. */
    fun waiting(asked: Long?, now: Long, near: Boolean): Boolean =
        starting(asked, now) && (!near || now - asked!! >= ASK_MS)
}
