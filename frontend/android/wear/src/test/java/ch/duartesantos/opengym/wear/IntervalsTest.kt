package ch.duartesantos.opengym.wear

import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone's interval clock on the wrist (Intervals): the Apple Watch's CircuitStepTests. */
class IntervalsTest {
    private val bike = Entry(id = "3893", name = "Assault Bike Run", mode = "time", sets = listOf(SetRow(sec = 15.0), SetRow(sec = 15.0)))
    private val squat = Entry(id = "0042", name = "Squat", sets = listOf(SetRow(w = 50.0, r = 6.0)))
    private val plan = ClockPlan(at = listOf(1), mode = "intervals", title = "Intervals", plan = "0:15 on, 1:10 off × 5", time = "6:05 on the clock")
    private fun workout(circuit: CircuitStep? = null, clocks: List<ClockPlan>? = listOf(plan)) =
        ActiveWorkout(id = "w1", name = "Day C", entries = listOf(squat, bike), circuit = circuit, clocks = clocks)

    private fun str(e: kotlinx.serialization.json.JsonObject, k: String) = e[k]?.jsonPrimitive?.content

    @Test fun theStepOnNowWhenItIsOneThisWatchShows() {
        val work = CircuitStep(s = 3, k = "work", mode = "intervals", i = 1, r = 2, n = 5, sec = 15.0, rest = 70.0, endsAt = 110_000.0, total = 15.0)
        assertEquals(work, Intervals.step(workout(work)))
        assertNull(Intervals.step(workout()))
        assertNull("a kind of step this watch does not know", Intervals.step(workout(work.copy(k = "cooldown"))))
        assertNull("an exercise the watch does not have", Intervals.step(workout(work.copy(i = 7))))
        assertNull(Intervals.step(null))
    }

    @Test fun itsTimeOnThisWatchsClockHeldWhilePausedNoneForAnOpenStation() {
        val work = CircuitStep(s = 3, k = "work", i = 1, r = 2, n = 5, sec = 15.0, endsAt = 110_000.0, total = 15.0)
        // this watch 2 s ahead of the phone
        assertEquals(112_000L, Intervals.endsAt(work, 2_000))
        assertEquals(9.5, Intervals.leftSec(work, 102_500, 2_000)!!, 0.001)
        assertEquals(0.0, Intervals.leftSec(work, 200_000, 2_000)!!, 0.001)
        assertEquals(42.0, Intervals.leftSec(work.copy(paused = true, left = 42.0), 200_000, 2_000)!!, 0.001)
        assertNull(Intervals.leftSec(work.copy(endsAt = null), 102_500, 0))
        assertNull("an open station paused keeps no time", Intervals.leftSec(work.copy(endsAt = null, paused = true), 102_500, 0))
        assertNull(Intervals.endsAt(work.copy(endsAt = null), 0))
    }

    @Test fun theReadyPageForAnExerciseOfAGroupNotRunningYetNeverAHoldOfItsOwn() {
        val w = workout()
        assertEquals(plan, Intervals.ready(w, 1, open = true))
        assertNull("the squat is a set as ever", Intervals.ready(w, 0, open = true))
        assertNull("all its sets done", Intervals.ready(w, 1, open = false))
        assertNull("a warm-up to do stays a set: the clock leaves warm-ups out", Intervals.ready(w, 1, open = true, warmup = true))
        assertTrue(Intervals.onClock(w, 1))
        assertFalse(Intervals.onClock(w, 0))
        // the clock runs: the interval screen, and still no hold of the watch's own
        val running = workout(CircuitStep(s = 0, k = "prep", i = 1, r = 1))
        assertNull(Intervals.ready(running, 1, open = true))
        assertTrue(Intervals.onClock(running, 1))
        // an older phone: none, and the exercise is a hold as before
        assertNull(Intervals.ready(workout(clocks = null), 1, open = true))
        assertFalse(Intervals.onClock(workout(clocks = null), 1))
    }

    @Test fun theButtonsEventsNameTheStepAndTheExercise() {
        val c = CircuitStep(s = 4, k = "rest", i = 1, r = 3)
        val skip = Intervals.act("w1", "skip", c, 5L, "e1")
        assertEquals("circuit", str(skip, "type")); assertEquals("w1", str(skip, "wid"))
        assertEquals("skip", str(skip, "act")); assertEquals("4", str(skip, "s")); assertEquals("5", str(skip, "at")); assertEquals("e1", str(skip, "id"))
        assertNull("no run from an older phone", str(skip, "run"))
        assertEquals("123456", str(Intervals.act("w1", "skip", c.copy(run = 123456L), 5L, "e3"), "run"))
        val start = Intervals.start("w1", 1, 7L, "e2")
        assertEquals("circuitStart", str(start, "type")); assertEquals("1", str(start, "entryIdx")); assertEquals("7", str(start, "at"))
    }

    @Test fun theReadyPageWaitsForThePhoneAFewSecondsAfterTheTapThenSaysSoUntilItLapses() {
        assertFalse(Intervals.starting(null, 1_000))
        assertTrue(Intervals.starting(1_000, 2_000))
        assertFalse("a moment for the phone to answer", Intervals.waiting(1_000, 2_000, near = true))
        assertTrue("the phone away: at once", Intervals.waiting(1_000, 2_000, near = false))
        assertTrue(Intervals.waiting(1_000, 1_000 + Intervals.ASK_MS, near = true))
        assertFalse("lapsed: Start the clock again", Intervals.waiting(1_000, 1_000 + Intervals.WAIT_MS, near = true))
        assertFalse(Intervals.starting(1_000, 1_000 + Intervals.WAIT_MS))
    }

    @Test fun aWorkOverIsHeardOnceWhenItsRestBegins() {
        val work = CircuitStep(s = 3, k = "work", i = 1, r = 2)
        val rest = CircuitStep(s = 4, k = "rest", i = 1, r = 3)
        assertTrue(Intervals.workEnded(work, rest))
        assertFalse(Intervals.workEnded(rest, rest.copy(s = 5, k = "work")))
        assertFalse("the same step again", Intervals.workEnded(work, work))
        assertTrue("an EMOM minute finished early: rest on the same step", Intervals.workEnded(work, work.copy(k = "rest")))
        assertTrue("straight on to the next work", Intervals.workEnded(work, work.copy(s = 4, r = 3)))
        assertFalse("a step back is no end", Intervals.workEnded(work, work.copy(s = 2)))
        val timed = work.copy(run = 7L, endsAt = 100_000.0)
        assertTrue("the last interval: the clock ends as its time runs out", Intervals.workEnded(timed, null, at = 100_200, off = 0))
        assertFalse("stopped part-way", Intervals.workEnded(timed, null, at = 60_000, off = 0))
        assertFalse("stopped part-way, the snapshot saying so arriving late", Intervals.workEnded(timed, null, at = 100_200, off = 0, phoneNow = 60_000.0))
        assertTrue("its time up, said late", Intervals.workEnded(timed, null, at = 130_000, off = 0, phoneNow = 100_100.0))
        assertFalse("paused, then stopped", Intervals.workEnded(timed.copy(paused = true, left = 30.0), null, at = 100_200, off = 0))
        assertFalse("another run on the same step number, stopped part-way", Intervals.workEnded(timed, timed.copy(run = 8L, k = "rest"), at = 60_000, off = 0))
        assertFalse(Intervals.workEnded(null, rest))
        assertFalse(Intervals.workEnded(work, null))
    }

    @Test fun doneWhereThePhoneEndsTheWorkWithIt() {
        assertTrue("an AMRAP's work under its cap", Intervals.offersDone(CircuitStep(s = 1, k = "work", mode = "amrap", i = 1, endsAt = 1_000.0)))
        assertTrue("an EMOM's work", Intervals.offersDone(CircuitStep(s = 1, k = "work", mode = "emom", i = 1, endsAt = 1_000.0)))
        assertTrue("a station without a clock", Intervals.offersDone(CircuitStep(s = 1, k = "work", mode = "circuit", i = 1)))
        assertFalse("a fixed interval: Skip", Intervals.offersDone(CircuitStep(s = 1, k = "work", mode = "intervals", i = 1, endsAt = 1_000.0)))
        assertFalse("a rest: Skip", Intervals.offersDone(CircuitStep(s = 2, k = "rest", mode = "amrap", i = 1, endsAt = 1_000.0)))
    }

    @Test fun aClockStoppedInItsRestLooksAgainForAHoldOnlyInTheSameWorkout() {
        val running = workout(CircuitStep(s = 2, run = 7L, k = "rest", i = 1, r = 1))
        val stopped = workout()
        assertTrue("stopped in the same workout", Intervals.holdAgain(running, stopped, restBefore = true, restNow = false))
        assertFalse("a workout that replaced it", Intervals.holdAgain(running, stopped.copy(id = "w2"), restBefore = true, restNow = false))
        assertFalse("no id to tell them apart", Intervals.holdAgain(running.copy(id = null), stopped.copy(id = null), restBefore = true, restNow = false))
        assertFalse("still running", Intervals.holdAgain(running, running, restBefore = true, restNow = false))
        assertFalse("no rest ran", Intervals.holdAgain(running, stopped, restBefore = false, restNow = false))
        assertFalse("a rest runs still", Intervals.holdAgain(running, stopped, restBefore = true, restNow = true))
    }

    @Test fun aStepKeepsTheWorkoutGoingOnlyWhileItSurelyRuns() {
        val work = CircuitStep(s = 3, k = "work", i = 1, r = 2, n = 5, sec = 15.0, endsAt = 110_000.0, total = 15.0)
        // this watch 2 s ahead of the phone: the step ends at 112 000 here
        assertTrue(Intervals.running(work, 111_999, 2_000))
        assertFalse("over by its time, no snapshot since (the phone away)", Intervals.running(work, 112_000, 2_000))
        assertFalse("paused: the clock may not come back", Intervals.running(work.copy(paused = true, left = 9.0), 100_000, 2_000))
        assertFalse("an open station has no time to go by", Intervals.running(work.copy(endsAt = null), 100_000, 0))
    }

    @Test fun noHoldOfTheWatchsOwnForASetThePhonesClockHasTaken() {
        assertFalse("the clock's exercise", Intervals.holdAllowed(workout(), 1, 0))
        assertTrue("the squat holds as ever", Intervals.holdAllowed(workout(), 0, 0))
        val warm = workout().copy(entries = listOf(squat, bike.copy(sets = listOf(SetRow(sec = 10.0, warmup = true), SetRow(sec = 15.0)))))
        assertTrue("a warm-up stays a hold", Intervals.holdAllowed(warm, 1, 0))
        assertFalse(Intervals.holdAllowed(warm, 1, 1))
        assertFalse("the clock runs", Intervals.holdAllowed(workout(CircuitStep(s = 0, k = "prep", i = 1, r = 1)), 0, 0))
        assertTrue("a workout without the phone's groups (started here)", Intervals.holdAllowed(workout(clocks = null), 1, 0))
        assertTrue(Intervals.holdAllowed(null, 0, 0))
    }
}
