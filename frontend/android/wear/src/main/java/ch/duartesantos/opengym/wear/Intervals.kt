package ch.duartesantos.opengym.wear

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/**
 * The phone's interval clock (HIIT intervals, EMOM, AMRAP, a circuit: lib/watch-sync.js,
 * docs/WATCH_SYNC.md "A circuit's clock") as this watch reads it, the Apple Watch's rules
 * (WatchCore Model.swift CircuitStep and ClockPlan, SessionStore.interval and readyClock):
 *
 *   - while the clock runs, the set page is its interval screen: the step on now (`active.circuit`),
 *     its time on this watch's clock, Skip (and Done for an open station) and the clock's pause, each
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
        if (c.paused == true) return (c.left ?: 0.0).coerceAtLeast(0.0)
        val end = endsAt(c, off) ?: return null
        return ((end - now) / 1000.0).coerceAtLeast(0.0)
    }

    /** The ready page's group for exercise `ei`: the phone's clock would run it, none runs, and it has a set to do (`open`). */
    fun ready(w: ActiveWorkout?, ei: Int, open: Boolean): ClockPlan? {
        if (w == null || w.circuit != null || !open) return null
        return w.clocks?.firstOrNull { ei in it.at }
    }

    /** Whether exercise `ei` is the phone's clock's (it runs, or it would): never a hold of the watch's own. */
    fun onClock(w: ActiveWorkout?, ei: Int): Boolean = w?.clocks?.any { ei in it.at } == true

    /** The work just ended and its rest began (a step on, from work to rest): the wrist hears it. */
    fun workEnded(was: CircuitStep?, now: CircuitStep?): Boolean =
        was != null && now != null && was.s != now.s && was.k == "work" && now.k == "rest"

    /** Skip, Done, Pause or Resume on the interval screen, for step `c.s` of the clock. */
    fun act(wid: String, act: String, c: CircuitStep, at: Long, id: String): Event = buildJsonObject {
        put("id", JsonPrimitive(id)); put("type", JsonPrimitive("circuit")); put("wid", JsonPrimitive(wid))
        put("act", JsonPrimitive(act)); put("s", JsonPrimitive(c.s)); put("at", JsonPrimitive(at))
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
