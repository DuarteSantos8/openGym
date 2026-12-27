package ch.duartesantos.opengym.wear

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The 1.4.5 watch redesign's rules on Wear OS (WatchLogic.kt): the Apple Watch's PlanTests,
 * OverviewTests, SetNavTests, RestMathTests and the waitingSets / SyncState cases of OutboxTests,
 * case for case, so both watches behave alike.
 */
class WatchLogicTest {
    private fun row(w: Double = 50.0, r: Double = 8.0, done: Boolean = false, warmup: Boolean = false, at: Double? = null, sides: Sides? = null) =
        SetRow(w = w, r = r, done = done, warmup = warmup, at = at, sides = sides)

    private fun entry(id: String, sets: List<SetRow>, group: String? = null, mode: String = "reps") =
        Entry(id, id.replaceFirstChar { it.uppercase() }, mode = mode, sets = sets, group = group)

    private fun workout(vararg e: Entry) = ActiveWorkout(id = "w1", name = "Push", unit = "kg", restSec = 90.0, entries = e.toList())
    private fun state(vararg e: Entry) = SessionState(workout = workout(*e))
    private fun num(ev: Event?, k: String) = ev?.get(k)?.jsonPrimitive?.double

    /* ---------- Plan ---------- */

    @Test fun countsWorkSetsNotWarmupsAndAPerSideSetOnce() {
        val sides = Sides(SideRow(20.0, 8.0), SideRow(20.0, 8.0))
        val (exercises, sets) = Plan.size(listOf(
            entry("bench", listOf(row(warmup = true), row(), row(), row())),
            entry("split", listOf(row(sides = sides), row(sides = sides))),
            entry("empty", emptyList()),
        ))
        assertEquals("an exercise without sets is not one to do", 2, exercises)
        assertEquals(5, sets)
        assertEquals(0 to 0, Plan.size(emptyList()))
    }

    @Test fun readsTheAccentAndRefusesAnythingElse() {
        assertEquals(0xFF30D158L, Hex.argb("#30d158"))
        assertNull(Hex.argb(null))
        assertNull(Hex.argb("green"))
        assertNull(Hex.argb("#30d15"))
        assertNull(Hex.argb("#zzzzzz"))
    }

    @Test fun theSnapshotCarriesTheAccentAndThePause() {
        val snap = Snapshot.parse("""{"v":1,"active":{"id":"w","pausedAt":1234,"entries":[]},"settings":{"accent":"#0a84ff","onAccent":"#ffffff"}}""")!!
        assertEquals("#0a84ff", snap.settings!!.accent)
        assertEquals("#ffffff", snap.settings!!.onAccent)
        assertEquals(1234.0, snap.active!!.pausedAt!!, 0.0)
    }

    /* ---------- Overview ---------- */

    @Test fun overviewCountsWorkSetsAndMarksTheCurrentAndFinished() {
        val w = workout(
            entry("bench", listOf(row(done = true, warmup = true), row(done = true), row(done = true))),
            entry("press", listOf(row(done = true), row(), row())),
            entry("warm", listOf(row(warmup = true))),
        )
        val rows = Overview.rows(w, 1)
        assertEquals(listOf(2, 1, 0), rows.map { it.done })
        assertEquals("an exercise of warm-ups only counts them", listOf(2, 3, 1), rows.map { it.total })
        assertEquals(listOf(false, true, false), rows.map { it.current })
        assertEquals(listOf(true, false, false), rows.map { it.finished })
    }

    @Test fun aSupersetIsTwoOrMoreNeighboursAndNamesItsPartners() {
        val entries = listOf(
            entry("curl", listOf(row()), "a"), entry("pushdown", listOf(row()), "a"), entry("raise", listOf(row()), "a"),
            entry("alone", listOf(row()), "b"),
            entry("squat", listOf(row())),
        )
        val rows = Overview.rows(workout(*entries.toTypedArray()), 0)
        assertEquals(listOf(true, false, false, false, false), rows.map { it.supersetStart })
        assertEquals("a group of one is no superset", listOf(true, true, true, false, false), rows.map { it.inSuperset })
        assertEquals(listOf("Curl", "Raise"), Overview.partners(entries, 1))
        assertEquals(emptyList<String>(), Overview.partners(entries, 3))
        assertEquals(emptyList<String>(), Overview.partners(entries, 4))
    }

    @Test fun atTheEndPastTheLastExercise() {
        assertFalse("no workout, no end", Overview.atEnd(SessionState()))
        val s = state(entry("bench", listOf(row(done = true))))
        assertFalse(Overview.atEnd(s.copy(entryIndex = 0)))
        assertTrue(Overview.atEnd(s.copy(entryIndex = 1)))
    }

    @Test fun theLastSetIsRatedBeforeTheOverview() {
        val rated = state(entry("bench", listOf(row(done = true)))).let { it.copy(entryIndex = 1, settings = it.settings.copy(effort = "rir")) }
        val last = SetRef(0, 0)
        assertTrue("a rated profile and a work set: stay on the done panel", Effort.canRate(rated, last))
        assertFalse(Overview.goesToOverview(rated, last))
        assertEquals(Page.SET, Overview.endPage(rated, last))
        assertTrue("nothing logged to rate (a skipped last set): the Overview as before", Overview.goesToOverview(rated, null))
        assertEquals(Page.OVERVIEW, Overview.endPage(rated, null))
        assertTrue("effort off", Overview.goesToOverview(rated.copy(settings = rated.settings.copy(effort = null)), last))
        assertEquals(Page.OVERVIEW, Overview.endPage(rated.copy(settings = rated.settings.copy(effort = null)), last))
        val warm = rated.copy(workout = rated.workout!!.copy(entries = listOf(entry("bench", listOf(row(done = true, warmup = true))))))
        assertTrue("a warm-up is not rated", Overview.goesToOverview(warm, last))
        assertEquals(Page.OVERVIEW, Overview.endPage(warm, last))
        assertFalse("mid-workout is never the Overview", Overview.goesToOverview(rated.copy(entryIndex = 0), last))
        assertNull(Overview.endPage(rated.copy(entryIndex = 0), last))
    }

    @Test fun sectionsGroupSupersetsAndSeparateAdjacentOnes() {
        assertEquals(emptyList<OverviewSection>(), Overview.sections(workout(), 0))

        val entries = arrayOf(
            entry("fly", listOf(row()), "a"),
            entry("raise", listOf(row()), "a"),
            entry("curl", listOf(row()), "b"),
            entry("press", listOf(row()), "b"),
            entry("alone", listOf(row()), "c"),
            entry("squat", listOf(row())),
        )
        val sections = Overview.sections(workout(*entries), 0)
        assertEquals(4, sections.size)

        assertTrue(sections[0].isSuperset)
        assertEquals(0, sections[0].id)
        assertEquals(listOf(0, 1), sections[0].rows.map { it.index })

        assertTrue(sections[1].isSuperset)
        assertEquals(2, sections[1].id)
        assertEquals(listOf(2, 3), sections[1].rows.map { it.index })

        assertFalse("a group of one stays standalone", sections[2].isSuperset)
        assertEquals(4, sections[2].id)
        assertEquals(listOf(4), sections[2].rows.map { it.index })

        assertFalse(sections[3].isSuperset)
        assertEquals(5, sections[3].id)
        assertEquals(listOf(5), sections[3].rows.map { it.index })
    }

    /* ---------- SetNav, SetFix, Keypad ---------- */

    @Test fun inASupersetTheArrowsCrossToThePartner() {
        fun ex(id: String, done: Boolean, group: String?) = entry(id, List(3) { row(done = done, at = 1.0) }, group = group)
        val a = ex("a", true, "g"); val b = ex("b", false, "g"); val solo = ex("s", false, null)
        assertEquals(SetRef(0, 2), SetNav.cross(listOf(a, b), SetRef(1, 0), -1))
        assertEquals(SetRef(1, 0), SetNav.cross(listOf(a, b), SetRef(0, 2), 1))
        assertNull(SetNav.cross(listOf(a, b), SetRef(0, 0), -1))
        assertNull(SetNav.cross(listOf(a, b), SetRef(1, 2), 1))
        assertNull(SetNav.cross(listOf(a, solo), SetRef(1, 0), -1))
        assertEquals(SetRef(0, 1), SetNav.cross(listOf(a, b), SetRef(0, 0), 1))
    }

    @Test fun aRatingOnTheRestGoesToEverySideDone() {
        val sides = Sides(SideRow(20.0, 8.0, done = true), SideRow(20.0, 7.0, done = true))
        val w = ActiveWorkout(id = "w", name = "Legs", unit = "kg",
            entries = listOf(Entry("lunge", "Lunge", sets = listOf(SetRow(w = 20.0, r = 15.0, done = true, at = 10.0, sides = sides)))))
        var n = 0
        val (s, events) = SetFix.rate(SessionState(workout = w), 0, 0, "R", EffortRating("rir", 2.0), 50.0, { "e${n++}" })
        assertEquals(2, events.size)
        assertEquals(2, n)
        val now = s.workout!!.entries[0].sets[0].sides!!
        assertEquals(2.0, now.L.rir!!, 0.0); assertEquals(2.0, now.R.rir!!, 0.0)
        assertEquals(8.0, now.L.r!!, 0.0); assertEquals(7.0, now.R.r!!, 0.0)
        // one side done: that one only
        val half = w.copy(entries = listOf(Entry("lunge", "Lunge", sets = listOf(SetRow(w = 20.0, r = 8.0, at = 10.0, sides = Sides(SideRow(20.0, 8.0, done = true)))))))
        assertEquals(1, SetFix.rate(SessionState(workout = half), 0, 0, "L", EffortRating("rir", 2.0), 50.0, { "x" }).second.size)
        // a set not done: nothing
        assertTrue(SetFix.rate(SessionState(workout = w.copy(entries = listOf(Entry("sq", "Squat", sets = listOf(SetRow(w = 1.0, r = 1.0)))))), 0, 0, null, EffortRating("rir", 2.0), 50.0, { "y" }).second.isEmpty())
    }

    @Test fun placeCountsWorkSetsAndWarmupsApart() {
        val e = entry("b", listOf(row(40.0, 10.0, warmup = true), row(60.0, 8.0), row(62.5, 8.0), row(62.5, 8.0)))
        assertEquals(1 to 1, SetNav.place(e, 0))
        assertEquals(2 to 3, SetNav.place(e, 2))
        assertEquals(0 to 0, SetNav.place(e, 9))
        assertNull(SetNav.step(e, 0, -1))
        assertEquals(1, SetNav.step(e, 0, 1))
        assertNull(SetNav.step(e, 3, 1))
    }

    @Test fun aFixIsTheSameSetDoneAgainLaterWithoutHeartRate() {
        val e = entry("b", listOf(row(60.0, 8.0, done = true, at = 5000.0), row(60.0, 8.0)))
        val (s, ev) = SetFix.correct(state(e), 0, 0, null, SetFix.Numbers(62.5, 7.0), now = 1000.0, id = "fix1")
        assertNotNull(ev)
        assertEquals("setDone", ev!!["type"]!!.jsonPrimitive.content)
        assertEquals(62.5, num(ev, "w")!!, 0.0)
        assertEquals(7.0, num(ev, "r")!!, 0.0)
        assertEquals("later than the set's own tick, also with a clock behind", 5001.0, num(ev, "at")!!, 0.0)
        assertNull("the phone keeps the set's heart rate", ev["hr"])
        assertNull(ev["sec"])
        // only the keys a setDone already has: the phone needs nothing new for a fix
        val known = setOf("id", "type", "wid", "exId", "entryIdx", "setIdx", "at", "w", "r", "sec", "side", "hr", "rpe", "rir")
        assertTrue(known.containsAll(ev.keys))
        assertEquals(62.5, s.workout!!.entries[0].sets[0].w!!, 0.0)
        assertTrue(s.workout!!.entries[0].sets[0].done)
        assertEquals("kept until the phone has it", "fix1", s.pending[SessionCore.placeKey("b", 0, 0)]?.id)
    }

    @Test fun onlyALoggedSetCanBeFixedAndNeverCardio() {
        assertNull(SetFix.correct(state(entry("b", listOf(row(60.0, 8.0)))), 0, 0, null, SetFix.Numbers(1.0, 1.0), now = 1.0, id = "x").second)
        val bike = entry("bike", listOf(row(0.0, 0.0, done = true, at = 1.0)), mode = "cardio")
        assertNull(SetFix.correct(state(bike), 0, 0, null, SetFix.Numbers(1.0, 1.0), now = 9.0, id = "x").second)
        assertNull("a row that is gone", SetFix.correct(state(bike), 0, 5, null, SetFix.Numbers(1.0, 1.0), now = 9.0, id = "x").second)
    }

    @Test fun aHoldKeepsItsSecondsAndGetsNoWeightItNeverHad() {
        val plank = Entry("p", "Plank", mode = "time", sets = listOf(SetRow(sec = 45.0, done = true, at = 10.0)))
        val ev = SetFix.correct(state(plank), 0, 0, null, SetFix.Numbers(0.0, 0.0, 60.0), now = 100.0, id = "h").second!!
        assertEquals(60.0, num(ev, "sec")!!, 0.0)
        assertNull(ev["w"])
        assertNull(ev["r"])
    }

    @Test fun oneSideOfAPerSideSet() {
        val r0 = row(20.0, 16.0, at = 10.0, sides = Sides(SideRow(20.0, 8.0, true), SideRow(20.0, 8.0, false)))
        val e = entry("s", listOf(r0))
        val (s, ev) = SetFix.correct(state(e), 0, 0, "L", SetFix.Numbers(22.5, 7.0), now = 50.0, id = "l")
        assertEquals("L", ev!!["side"]!!.jsonPrimitive.content)
        assertEquals(22.5, s.workout!!.entries[0].sets[0].sides!!.L.w!!, 0.0)
        assertEquals("the row's reps follow its sides", 15.0, s.workout!!.entries[0].sets[0].r!!, 0.0)
        assertNull("the right side is not logged yet", SetFix.correct(state(e), 0, 0, "R", SetFix.Numbers(1.0, 1.0), now = 50.0, id = "r").second)
    }

    @Test fun anEffortGoesOutAsTheProfilesScale() {
        val e = entry("b", listOf(row(60.0, 8.0, done = true, at = 10.0)))
        val rir = SetFix.correct(state(e), 0, 0, null, SetFix.Numbers(60.0, 8.0), EffortRating("rir", 2.0), now = 20.0, id = "e").second!!
        assertEquals(2.0, num(rir, "rir")!!, 0.0)
        assertNull("never both", rir["rpe"])
        val rpe = SetFix.correct(state(e), 0, 0, null, SetFix.Numbers(60.0, 8.0), EffortRating("rpe", 8.5), now = 20.0, id = "e").second!!
        assertEquals(8.5, num(rpe, "rpe")!!, 0.0)
        val odd = SetFix.correct(state(e), 0, 0, null, SetFix.Numbers(60.0, 8.0), EffortRating("feel", 3.0), now = 20.0, id = "e").second!!
        assertNull("a scale the phone does not know sends nothing", odd["feel"])
    }

    @Test fun keypadTypesNumbersAndKeepsThemSane() {
        var k = Keypad(2)
        for (key in listOf("0", "6", "2", ".", "2", "5", "9")) k = k.press(key)
        assertEquals("no leading zero, two decimals at most", "62.25", k.text)
        assertEquals(62.25, k.value!!, 0.0)
        assertEquals("one point", "62.25", k.press(".").text)
        k = k.back().back().back()
        assertEquals("62", k.text)
        k = k.press(".")
        assertEquals("a trailing point is the whole number", 62.0, k.value!!, 0.0)
        assertTrue(k.fits(0.0..700.0))
        assertFalse(k.fits(0.0..50.0))
        var reps = Keypad(0).press(".")
        assertEquals("no point for reps", "", reps.text)
        for (key in listOf("1", "2", "3", "4", "5")) reps = reps.press(key)
        assertEquals("four digits at most", "1234", reps.text)
        assertEquals("1234", reps.press("x").text)
        assertNull(Keypad(1).value)
        assertFalse("nothing typed is nothing to save", Keypad(1).fits(0.0..10.0))
        assertTrue("✓ with nothing typed keeps the number shown", Keypad(1).confirms(0.0..10.0))
        assertTrue(k.confirms(0.0..700.0))
        assertFalse("out of range: ✓ waits for a number that fits", k.confirms(0.0..50.0))
        assertEquals("0.5", Keypad(1).press(".").press("5").text)
    }

    /* ---------- the rest ---------- */

    private val now = 1_000_000L

    @Test fun minusFifteenOrASkipNearTheEnd() {
        assertEquals(now + 45_000, RestMath.minus(now + 60_000, now))
        assertNull("15 s left: that is a skip", RestMath.minus(now + 15_000, now))
        assertNull(RestMath.minus(now + 10_000, now))
        assertNotNull(RestMath.minus(now + 16_000, now))
    }

    // #1149: Skip on the phone ends the watch's rest; a pause, a rest that ran out or a new one does not.
    @Test fun aRestSkippedOnThePhoneEndsHere() {
        assertTrue(RestMath.phoneSkipped((now + 30_000).toDouble(), null, paused = false, now = now))
        assertFalse("paused on the phone", RestMath.phoneSkipped((now + 30_000).toDouble(), null, paused = true, now = now))
        assertFalse("ran out", RestMath.phoneSkipped((now + 500).toDouble(), null, paused = false, now = now))
        assertFalse("still running", RestMath.phoneSkipped((now + 30_000).toDouble(), (now + 30_000).toDouble(), paused = false, now = now))
        assertFalse("none sent before", RestMath.phoneSkipped(null, null, paused = false, now = now))
    }

    @Test fun followsOnlyARestEndThePhoneHasNotSentBefore() {
        assertTrue(RestMath.follows(5000.0, null))
        assertFalse("the same end again leaves a ±15 or a Skip alone", RestMath.follows(5000.0, 5000.0))
        assertTrue("a new rest on the phone is followed", RestMath.follows(9000.0, 5000.0))
    }

    @Test fun whatIsLeftOfTheRest() {
        val start = now; val end = now + 100_000
        assertEquals(1f, RestMath.left(start, end, now), 0f)
        assertEquals(0.75f, RestMath.left(start, end, now + 25_000), 0.0001f)
        assertEquals(0f, RestMath.left(start, end, now + 200_000), 0f)
        assertEquals("a backwards rest is over", 0f, RestMath.left(end, start, now), 0f)
    }

    @Test fun restShiftChipText() {
        assertEquals("+30", RestMath.shiftText(30))
        assertEquals("−15", RestMath.shiftText(-15))
        assertEquals("seconds all the way: a circle has no room for a clock", "+105", RestMath.shiftText(105))
        assertEquals("−60", RestMath.shiftText(-60))
        assertNull("back to zero: no chip", RestMath.shiftText(0))
    }

    @Test fun restWarnsInTheLastThreeSeconds() {
        assertTrue(RestMath.warn(3.0))
        assertTrue(RestMath.warn(0.6))
        assertFalse(RestMath.warn(3.4))
        assertFalse(RestMath.warn(0.0))
    }

    // #1603: a tap goes round the scale from the rating the set was logged with, and back to it.
    @Test fun aTapOnTheEffortOfASetBeingFixedGoesRoundFromTheOneLogged() {
        fun walk(kind: String, logged: Double?): List<Double?> {
            val out = mutableListOf<Double?>()
            var v: Double? = null
            do { v = Effort.next(kind, v, logged); out.add(v) } while (v != null && out.size < 9)
            return out
        }
        assertEquals(listOf(0.0, 1.0, 2.0, 3.0, 4.0, null), walk("rir", null))
        assertEquals("back at the one logged: nothing changed", listOf(3.0, 4.0, 0.0, 1.0, null), walk("rir", 2.0))
        assertEquals("a half point the chips do not have", listOf(10.0, 9.0, 8.0, 7.0, 6.0, null), walk("rpe", 8.5))
    }

    // #1582: "how many reps were left" makes no sense after a hold; RPE does.
    @Test fun aHoldIsNotAskedForRepsInReserve() {
        val plank = Entry("plank", "Plank", mode = "time", sets = listOf(SetRow(sec = 45.0, done = true)))
        val s = state(entry("bench", listOf(row(done = true))), plank)
        fun canRate(kind: String?, ei: Int) = Effort.canRate(s.copy(settings = s.settings.copy(effort = kind)), SetRef(ei, 0))
        assertTrue(canRate("rir", 0))
        assertFalse(canRate("rir", 1))
        assertTrue(canRate("rpe", 1))
        assertFalse(canRate(null, 1))
        // the workout's last set is a hold: straight to the Overview, nothing to rate first
        val end = s.copy(entryIndex = 2, settings = s.settings.copy(effort = "rir"))
        assertTrue(Overview.goesToOverview(end, SetRef(1, 0)))
    }

    @Test fun chipsAreRatingsThePhoneLogs() {
        assertEquals(listOf(0.0, 1.0, 2.0, 3.0, 4.0), Effort.chips("rir"))
        assertEquals(listOf(10.0, 9.0, 8.0, 7.0, 6.0), Effort.chips("rpe"))
        for (kind in listOf("rir", "rpe")) for (v in Effort.chips(kind)) assertTrue("$kind $v", Effort.notches(kind)!!.contains(v))
        // #1864: a 3 is a plain 3, the open end starts at 4 as on the phone
        assertEquals("3", Effort.chipLabel("rir", 3.0))
        assertEquals("4+", Effort.chipLabel("rir", 4.0))
        assertEquals("4+", Effort.chipLabel("rir", 5.0))
        assertEquals("1", Effort.chipLabel("rir", 1.0))
        assertEquals("7", Effort.chipLabel("rpe", 7.0))
        assertEquals("≤6", Effort.chipLabel("rpe", 6.0))
        assertEquals("9", Effort.chipLabel("rpe", 9.0))
        assertEquals("8.5", Effort.chipLabel("rpe", 8.5))
        // the phone's colour bands: failure, then easier
        assertEquals(0, Effort.band("rir", 0.0))
        assertEquals(0, Effort.band("rpe", 10.0))
        assertEquals(5, Effort.band("rir", 5.0))
    }

    /* ---------- the sync status ---------- */

    @Test fun countsOnlySetsThePhoneHasNotStored() {
        fun ev(id: String, type: String) = buildJsonObject { put("id", id); put("type", type) }
        var o = Outbox()
        for ((id, type) in listOf("a" to "setDone", "b" to "watchStatus", "c" to "setDone", "d" to "setHr")) o = OutboxCore.add(o, ev(id, type))!!.first
        assertEquals("the watch's status and a heart rate are not sets", 2, OutboxCore.waitingSets(o))
        assertEquals(4, OutboxCore.waiting(o))
        o = OutboxCore.delivered(o, listOf("a"))
        assertEquals("on the phone now", 1, OutboxCore.waitingSets(o))
        o = OutboxCore.ack(o, listOf("c"))
        assertEquals(0, OutboxCore.waitingSets(o))
        assertNull(OutboxCore.eventType(OutItem("x", 1, "not json")))
    }

    @Test fun syncStateSaysWhatTheLifterNeedsToKnow() {
        assertEquals("nothing waits: all there, phone or not", SyncState.Synced, SyncState.of(0, false))
        assertEquals(SyncState.Waiting(3), SyncState.of(3, true))
        assertEquals(SyncState.Away(3), SyncState.of(3, false))
        assertEquals(3, SyncState.Away(3).count)
        assertEquals(0, SyncState.Synced.count)
    }

    /* ---------- the 3-2-1, the touch lock, the weigh-in, "All done?" ---------- */

    @Test fun countdownGoesThreeTwoOneGo() {
        assertEquals(3, Countdown.number(0))
        assertEquals(3, Countdown.number(999))
        assertEquals(2, Countdown.number(1000))
        assertEquals(1, Countdown.number(2500))
        assertEquals(0, Countdown.number(3000))
        assertEquals(3, Countdown.number(-500))
    }

    @Test fun theTouchLockHoldsASecond() {
        val lock = TouchLock()
        assertTrue(lock.allows(now))
        lock.lock(now)
        assertFalse("the thumb that hit Done is still there", lock.allows(now + 999))
        assertTrue(lock.allows(now + 1000))
        lock.lock(now); lock.unlock()
        assertTrue("picked by hand: at once", lock.allows(now))
    }

    @Test fun weighInPartsAndItsEvent() {
        assertEquals(79 to 4, WeighIn.parts(79.4))
        assertEquals("never (79, 10)", 80 to 0, WeighIn.parts(79.95))
        assertEquals(79.4, WeighIn.join(79, 4), 1e-9)
        assertEquals(79.9, WeighIn.join(79, 12), 1e-9)
        val ev = WeighIn.event(78.44, 1000.0, "wi")!!
        assertEquals("weighIn", ev["type"]!!.jsonPrimitive.content)
        assertEquals(78.4, num(ev, "w")!!, 1e-9)
        assertNull(WeighIn.event(0.0, 1.0, "x"))
        assertNull(WeighIn.event(800.0, 1.0, "x"))
    }
    // #1169: the crown reached 700.x lb, which WeighIn.event refuses, so that weigh-in was never sent
    @Test fun testTheTopWeighInOnTheScreenIsStillSent() {
        assertEquals(699.9, WeighIn.top("lb"), 1e-9)
        assertEquals(320.9, WeighIn.top("kg"), 1e-9)
        assertNotNull(WeighIn.event(WeighIn.top("lb"), 1.0, "lb"))
        assertNotNull(WeighIn.event(WeighIn.top("kg"), 1.0, "kg"))
        // TalkBack's More stops at the top, Less at the bottom, always on the tenth's grid
        assertEquals(699.9, WeighIn.stepTenths(699.9, 1, "lb"), 1e-9)
        assertEquals(699.9, WeighIn.stepTenths(699.85, 1, "lb"), 1e-9)
        assertEquals(320.9, WeighIn.stepTenths(320.9, 5, "kg"), 1e-9)
        assertEquals(20.0, WeighIn.stepTenths(20.0, -1, "kg"), 1e-9)
        assertEquals(80.1, WeighIn.stepTenths(80.0, 1, "kg"), 1e-9)
        assertNotNull(WeighIn.event(WeighIn.stepTenths(699.9, 1, "lb"), 1.0, "x"))
    }


    @Test fun aStartCarriesTheBodyWeightJustWeighedIn() {
        val session = ReadySession(listOf("r"), "Legs", listOf(entry("sq", listOf(row()))))
        val (_, ev) = SessionCore.start(SessionState(), session, "watch-1", 10.0, "st", bw = 78.44)
        assertEquals(78.4, num(ev, "bw")!!, 1e-9)
        val (_, plain) = SessionCore.start(SessionState(), session, "watch-1", 10.0, "st")
        assertNull("no weigh-in, no bw: the shape the phone had", plain["bw"])
    }

    @Test fun allDoneAsksAfterTwentyMinutesWithoutASet() {
        val w = workout(entry("b", listOf(row(done = true, at = 1_000.0), row(done = true, at = 5_000.0), row())))
        assertEquals(5_000.0, Idle.lastSet(w)!!, 0.0)
        assertEquals("the phone used it later", 9_000.0, Idle.lastSet(w.copy(activeAt = 9_000.0))!!, 0.0)
        assertEquals("nothing done: its start", 7.0, Idle.lastSet(workout(entry("b", listOf(row()))).copy(start = 7.0))!!, 0.0)
        val since = Idle.since(5_000.0, seen = 2_000.0, activity = null, snooze = null)
        assertFalse(Idle.asks(since, since + 19 * 60_000))
        assertTrue(Idle.asks(since, since + 20 * 60_000))
        assertEquals(23, Idle.minutes(since, since + 23 * 60_000 + 5_000))
        assertEquals("keep going counts from then", 99_000.0, Idle.since(5_000.0, null, null, 99_000.0), 0.0)
    }

    /* ---------- forgotten workouts (1.4.5): the phone's choices ---------- */

    private val min = 60_000.0

    @Test fun thePhonesChoicesSetTheQuestionAndTheGrace() {
        val rules = Idle.Rules.from(ForgottenSettings(askMin = 45.0, graceMin = 5.0, leaveGym = false))
        assertEquals(Idle.State.ACTIVE, Idle.state(0.0, 44 * min, rules))
        assertEquals(Idle.State.ASK, Idle.state(0.0, 45 * min, rules))
        assertEquals(Idle.State.ASK, Idle.state(0.0, 49 * min, rules))
        assertEquals(Idle.State.END, Idle.state(0.0, 50 * min, rules))
        assertEquals(50 * min, Idle.endsAt(0.0, rules)!!, 0.0)
        val off = Idle.Rules.from(ForgottenSettings(askMin = 0.0))
        assertEquals(Idle.State.ACTIVE, Idle.state(0.0, 600 * min, off))
        assertNull(Idle.endsAt(0.0, off))
    }

    @Test fun anOlderPhoneOnlyAsksAndNeverEnds() {
        assertEquals(Idle.Rules.OLDER, Idle.Rules.from(null))
        assertEquals(Idle.State.ASK, Idle.state(0.0, 20 * min))
        assertEquals("hours later still only asks", Idle.State.ASK, Idle.state(0.0, 600 * min))
        assertNull(Idle.endsAt(0.0, Idle.Rules.OLDER))
    }

    @Test fun leavingTheGymAsksAtOnceThenEnds() {
        val rules = Idle.Rules.from(ForgottenSettings(askMin = 45.0, graceMin = 5.0, leaveGym = true))
        assertEquals(Idle.State.LEFT, Idle.state(10 * min, 13 * min, rules, leftAt = 12 * min))
        assertEquals(Idle.State.END, Idle.state(10 * min, 17 * min, rules, leftAt = 12 * min))
        assertEquals(17 * min, Idle.endsAt(10 * min, rules, 12 * min)!!, 0.0)
        assertEquals("out to the car and back: old news", Idle.State.ACTIVE, Idle.state(10 * min, 13 * min, rules, leftAt = 9 * min))
        val quiet = rules.copy(leaveGym = false)
        assertEquals(Idle.State.ACTIVE, Idle.state(10 * min, 13 * min, quiet, leftAt = 12 * min))
    }

    @Test fun itEndsAtTheLastSetPlusItsRest() {
        val w = workout(entry("b", listOf(row(done = true, at = 3 * min), row(done = true, at = 11 * min), row())).copy(restSec = 120.0))
        assertEquals(11 * min + 120_000, Idle.endAt(w, 300 * min), 0.0)
        assertEquals("never later than now", 11 * min + 30_000, Idle.endAt(w, 11 * min + 30_000), 0.0)
        assertEquals("nothing logged: where it began", 1_000.0, Idle.endAt(workout(entry("b", listOf(row()))).copy(start = 1_000.0), 300 * min), 0.0)
    }

    @Test fun keepGoingTellsThePhoneAndAnIdleFinishSaysSo() {
        val s = SessionState(workout = workout(entry("b", listOf(row(done = true, at = 3 * min)))).copy(id = "w1"))
        val ev = SessionCore.stillHere(s, 50 * min, "k1")!!
        assertEquals("stillHere", ev["type"]!!.jsonPrimitive.content)
        assertEquals("w1", ev["wid"]!!.jsonPrimitive.content)
        assertNull(SessionCore.stillHere(SessionState(), 1.0, "k2"))
        val (_, idle) = SessionCore.finish(s, 5 * min, "e1", idle = true, left = true)
        assertEquals("true", idle!!["idle"]!!.jsonPrimitive.content)
        assertEquals("true", idle["left"]!!.jsonPrimitive.content)
        val (_, tapped) = SessionCore.finish(s, 5 * min, "e2")
        assertNull("a hold on Finish is no idle finish", tapped!!["idle"])
        val (_, dropped) = SessionCore.finish(s, 5 * min, "e3", discard = true, idle = true)
        assertNull(dropped!!["idle"])
    }

    @Test fun theNewFieldsAreOptional() {
        val snap = WireJson.decodeFromString(ActiveWorkout.serializer(), """{"id":"w1","leftGymAt":4321}""")
        assertEquals(4321.0, snap.leftGymAt!!, 0.0)
        val st = WireJson.decodeFromString(WatchSettings.serializer(), """{"forgotten":{"askMin":30,"graceMin":2,"leaveGym":true}}""")
        assertEquals(ForgottenSettings(30.0, 2.0, true), st.forgotten)
        assertNull(WireJson.decodeFromString(WatchSettings.serializer(), "{}").forgotten)
    }

    // #1182: the long-text slot shows the whole line, no title; the watch face must be told it may ask
    @Test fun testTheLongTextComplicationSaysTheWholeLine() {
        val setsOf = { d: Int, t: Int -> "$d of $t sets" }
        assertEquals("3 of 12 sets", ComplicationWords.line(true, 3, 12, 4, 0, setsOf, "Week streak", "Waiting to sync"))
        assertEquals("3 of 12 sets, Waiting to sync 2", ComplicationWords.line(true, 3, 12, 4, 2, setsOf, "Week streak", "Waiting to sync"))
        assertEquals("Week streak: 4", ComplicationWords.line(false, 0, 0, 4, 0, setsOf, "Week streak", "Waiting to sync"))
        val manifest = java.io.File("src/main/AndroidManifest.xml").readText()
        val types = manifest.substringAfter("complications.SUPPORTED_TYPES").substringAfter("android:value=\"").substringBefore("\"")
        assertTrue(types, types.split(",").contains("LONG_TEXT"))
        val src = java.io.File("src/main/java/ch/duartesantos/opengym/wear/ProgressComplicationService.kt").readText()
        assertTrue("LONG_TEXT is built", src.contains("ComplicationType.LONG_TEXT ->"))
    }

    // #1171 review: someone who allowed heart rate before is asked for physical activity once, not every launch
    @Test fun testPhysicalActivityIsAskedForOnceNotEveryLaunch() {
        assertTrue(PermissionAsk.due(hrOk = false, activityOk = false, askedThisLaunch = false, activityAskedBefore = false))
        assertTrue("no heart rate: asked each launch", PermissionAsk.due(false, true, false, true))
        assertFalse("never twice in one launch", PermissionAsk.due(false, false, true, false))
        assertTrue("heart rate ok, activity never asked", PermissionAsk.due(true, false, false, false))
        assertFalse("heart rate ok, activity asked before", PermissionAsk.due(true, false, false, true))
        assertFalse("both allowed", PermissionAsk.due(true, true, false, false))
    }

    /** #2047: "allow" on the Metrics page ends somewhere useful, also after two refusals. */
    @Test fun allowLeadsToTheSettingsOnlyWhenNoDialogCame() {
        assertTrue("refused for good: no dialog came", PermissionAsk.openSettings(granted = false, couldBefore = false, canAfter = false))
        assertFalse("allowed", PermissionAsk.openSettings(true, false, false))
        assertFalse("refused the first time just now", PermissionAsk.openSettings(false, false, true))
        assertFalse("refused the second time just now", PermissionAsk.openSettings(false, true, false))
    }

    /** #2122: the service that keeps the rest's buzz alive does not hang on the heart rate alone. */
    @Test fun theServiceRunsWithEitherPermission() {
        assertTrue("Wear OS 4 and older ask for none", ServicePlan.mayRun(33, heartRate = false, activity = false))
        assertTrue(ServicePlan.mayRun(34, heartRate = true, activity = false))
        assertTrue(ServicePlan.mayRun(34, heartRate = false, activity = true))
        assertFalse(ServicePlan.mayRun(34, heartRate = false, activity = false))
    }

    // Watch round 1.4.5: the Metrics page's last row lost its first digit on a 192 dp round watch
    @Test fun testTheRoundEdgeClosesInTowardTheBottom() {
        assertEquals("the middle: the full width", 0f, RoundEdge.inset(192f, 192f, 96f), 0.01f)
        assertEquals("the very bottom: the centre", 96f, RoundEdge.inset(192f, 192f, 192f), 0.01f)
        // where "3/14 SETS" stands (its foot ~177 dp): about 45 dp in, far more than the 18 % (35 dp) the column had
        val low = RoundEdge.inset(192f, 192f, 177f)
        assertTrue("$low", low > 0.18f * 192f && low < 50f)
        assertTrue(RoundEdge.inset(227f, 227f, 150f) < RoundEdge.inset(227f, 227f, 200f))
    }

    @Test fun aTitleWrapsBetweenWordsAndALongWordMakesItSmaller() {
        assertEquals("тренируешься?", TitleFit.longestWord("Ещё тренируешься?"))
        val wordAt = { sp: Float -> 13 * 0.7f * sp * 1.3f }       // a 13-letter word, bold, at font scale 1.3
        // 192 dp wide, 28 dp in each side for the round top: 136 dp, the word needs 189 at 16 sp
        val fit = TitleFit.of(16f, 164f, 28f, 6f, wordAt)
        assertTrue("${fit.sp}", fit.sp < 16f && fit.sp >= 12f)
        assertTrue("the word fits on its line: ${wordAt(fit.sp)} in ${164f - 2 * fit.inset}", wordAt(fit.sp) <= 164f - 2 * fit.inset)
        // a short title keeps its size and the inset
        assertEquals(TitleFit.Fit(16f, 28f), TitleFit.of(16f, 164f, 28f, 6f) { it * 4f })
        // a word too long even at 12 sp: the inset gives way, never below its floor
        val huge = TitleFit.of(16f, 164f, 28f, 6f) { it * 14f }
        assertEquals(12f, huge.sp, 0f)
        assertTrue(huge.inset >= 6f && huge.inset < 28f)
    }

    @Test fun everyMediaControlsAppIsVisibleThroughTheManifest() {
        val manifest = java.io.File("src/main/AndroidManifest.xml").readText()
        for (p in MediaControls.PACKAGES) assertTrue("$p in <queries>", manifest.contains("<package android:name=\"$p\""))
    }

    @Test fun theCrownMovesOnTheFieldsGrid() {
        assertEquals(62.5, nudge(60.0, 1, 2.5, 0.0, 700.0), 0.0)
        assertEquals("an off-grid weight lands on the grid first", 62.5, nudge(61.0, 1, 2.5, 0.0, 700.0), 0.0)
        assertEquals(60.0, nudge(61.0, -1, 2.5, 0.0, 700.0), 0.0)
        assertEquals("never below the range", 0.0, nudge(1.0, -3, 2.5, 0.0, 700.0), 0.0)
        assertEquals("seconds start at 1", 1.0, nudge(5.0, -1, 5.0, 1.0, 3600.0), 0.0)
        assertEquals("62.25", formatNumber(62.25))
        assertEquals("62.5", formatNumber(62.5))
        assertEquals("60", formatNumber(60.0))
    }

    @Test fun numbersWearTheDecimalSignOfTheAppsLanguage() {
        assertEquals(",", NumberText.mark("de", null, '.'))
        assertEquals("an English app on a German watch", ".", NumberText.mark("en", null, ','))
        assertEquals("as the phone: Latin digits and a point", ".", NumberText.mark("ar", null, '٫'))
        assertEquals("Swiss German", ".", NumberText.mark("de", ".", ','))
        assertEquals("junk is no sign", ",", NumberText.mark("de", "x", '.'))
        assertEquals("no phone yet: the watch's own", ",", NumberText.mark(null, null, ','))
        assertEquals("62,5", formatNumber(62.5, ","))
        assertEquals("62,25", formatNumber(62.25, ","))
        assertEquals("60", formatNumber(60.0, ","))
        assertEquals("1200", formatNumber(1200.0, ","))
        assertEquals("81,0", NumberText.tenths(81.0, ","))
        assertEquals("8,5", Effort.chipLabel("rpe", 8.5, ","))
    }

    @Test fun theKeypadShowsACommaAndReadsAPoint() {
        var k = Keypad(2)
        for (key in listOf("6", "2", ".", "2", "5")) k = k.press(key)
        assertEquals("62,25", NumberText.shown(k.text, ","))
        assertEquals("62.25", k.text)
        assertEquals(62.25, k.value!!, 0.0)
        assertEquals("the key", ",", NumberText.shown(".", ","))
        assertEquals("62,", NumberText.shown(k.back().back().text, ","))
    }

    /** What goes to the phone is JSON numbers with a point, whatever sign the screen wears. */
    @Test fun aSwissSignIsReadAndAGermanSetGoesOutAsANumber() {
        assertEquals(".", Snapshot.parse("""{"v":1,"settings":{"lang":"de","dec":"."}}""")!!.settings!!.dec)
        val e = entry("b", listOf(row(60.0, 8.0)))
        val event = SessionCore.tick(state(e), 0, 0, null, 62.5, 8.0, null, 5.0, "x").second!!
        assertTrue(event.toString(), event.toString().contains("62.5"))
    }

    @Test fun aStillIsSavedOnlyUnderPlainNames() {
        assertTrue(Stills.safe("0025"))
        assertTrue(Stills.safe("w-1730987_ab"))
        assertFalse(Stills.safe(null))
        assertFalse(Stills.safe(""))
        assertFalse("no way out of the folder", Stills.safe("../prefs"))
        assertFalse(Stills.safe("a/b"))
        assertFalse(Stills.safe("x".repeat(65)))
    }

    @Test fun onlyTheRunningWorkoutsStillsAreKept() {
        assertEquals(listOf("w-1", "w-3"), Stills.stale(listOf("w-1", "w-2", "w-3"), running = "w-2"))
        assertEquals("no workout: all go", listOf("w-1", "w-2"), Stills.stale(listOf("w-1", "w-2"), running = null))
        assertEquals("stills that came before the workout's snapshot stay", emptyList<String>(), Stills.stale(listOf("w-9"), running = "w-9"))
    }

    @Test fun aRowShowsItsStillLikeTheAppleWatch() {
        assertTrue(Stills.shows(have = true, showClip = null, ambient = false))
        assertTrue(Stills.shows(have = true, showClip = true, ambient = false))
        assertFalse("the phone's 'show the animation' off", Stills.shows(have = true, showClip = false, ambient = false))
        assertFalse("Always On: no pictures", Stills.shows(have = true, showClip = true, ambient = true))
        assertFalse("not here yet: the plain mark", Stills.shows(have = false, showClip = true, ambient = false))
    }

    /* ---------- EffortTests / IdleTests (the cases the Kotlin has the functions for) ---------- */

    @Test fun testTheRatingGoesOutOnTheTickAndOnlyWhenThereIsOne() {
        val s = state(entry("bench", listOf(row(60.0, 8.0), row(60.0, 8.0))))
        val (_, rated) = SessionCore.tick(s, 0, 0, null, 60.0, 8.0, null, 1.0, "e1", effort = EffortRating("rpe", 8.5))
        assertEquals(8.5, num(rated, "rpe")!!, 0.0)
        assertNull(rated!!["rir"])
        val (_, plain) = SessionCore.tick(s, 0, 1, null, 60.0, 8.0, null, 2.0, "e2")
        assertNull(plain!!["rpe"])
        assertNull(plain["rir"])
        val (_, odd) = SessionCore.tick(s, 0, 1, null, 60.0, 8.0, null, 2.0, "e3", effort = EffortRating("x", 3.0))
        assertNull("a scale the phone does not know is not sent", odd!!["x"])
    }

    @Test fun testColoursFollowThePhonesBandsInEitherScale() {
        assertEquals(0, Effort.band("rir", 0.0))
        assertEquals("RPE 10 is RIR 0", 0, Effort.band("rpe", 10.0))
        assertEquals(Effort.band("rir", 2.0), Effort.band("rpe", 8.0))
        assertEquals(5, Effort.band("rir", 5.0))
    }

    @Test fun testTheProfilesScaleArrivesInTheSettings() {
        assertEquals("rir", Snapshot.parse("""{"v":1,"settings":{"effort":"rir"}}""")!!.settings?.effort)
        assertNull(Snapshot.parse("""{"v":1,"settings":{}}""")!!.settings?.effort)
    }

    private fun idleWorkout(start: Double?, ats: List<Double?>) =
        workout(entry("bench", ats.map { row(60.0, 8.0, done = it != null, at = it) })).copy(start = start)

    @Test fun testTheLastSetIsTheNewestTickWhereverItIs() {
        val w = idleWorkout(1000.0, listOf(5 * min, 30 * min, null, 12 * min))
        assertEquals("the newest tick, not the last row", 30 * min, Idle.lastSet(w)!!, 0.0)
    }

    @Test fun testOneSideOfAPerSideSetCounts() {
        val w = idleWorkout(1000.0, listOf(null))
        val sides = Sides(SideRow(20.0, 8.0, done = true), SideRow(20.0, 8.0, done = false))
        val e = w.entries[0]
        val w2 = w.copy(entries = listOf(e.copy(sets = listOf(e.sets[0].copy(sides = sides, at = 7 * min)))))
        assertEquals(7 * min, Idle.lastSet(w2)!!, 0.0)
    }

    @Test fun testNothingLoggedFallsBackToTheStart() {
        assertEquals(1000.0, Idle.lastSet(idleWorkout(1000.0, listOf(null, null)))!!, 0.0)
        assertNull("a phone that sent no start: the watch's own time then", Idle.lastSet(idleWorkout(0.0, listOf(null))))
    }

    @Test fun testAChangeFromThePhoneCountsAsTheWorkoutGoingOn() {
        // Last set at 0, the phone edited the workout at 30 min: asked at 50, not at 20.
        val since = Idle.since(0.0, seen = null, activity = 30 * min, snooze = null)
        assertEquals(30 * min, since, 0.0)
        assertFalse(Idle.asks(since, 25 * min))
        assertTrue(Idle.asks(since, 50 * min))
        assertEquals("keep going", 40 * min, Idle.since(10 * min, seen = 2 * min, activity = null, snooze = 40 * min), 0.0)
        assertEquals(10 * min, Idle.since(10 * min, seen = null, activity = null, snooze = null), 0.0)
    }

    @Test fun testThePhoneUsedInTheWorkoutCountsLikeASetLoggedHere() {
        val w = idleWorkout(0.0, listOf(3 * min))
        assertEquals("an edit or the app opened on the phone, after the last set", 40 * min, Idle.lastSet(w.copy(activeAt = 40 * min))!!, 0.0)
        assertEquals("an older one changes nothing", 3 * min, Idle.lastSet(w.copy(activeAt = 1 * min))!!, 0.0)
        assertEquals(3 * min, Idle.lastSet(w.copy(activeAt = null))!!, 0.0)
    }

    @Test fun testActiveAtFromAnOlderPhoneIsOptional() {
        val json = """{"id":"w1","name":"Push","unit":"kg","cur":0,"restSec":90,"entries":[]}"""
        assertNull(WireJson.decodeFromString(ActiveWorkout.serializer(), json).activeAt)
        val newer = """{"id":"w1","name":"Push","unit":"kg","cur":0,"restSec":90,"entries":[],"activeAt":1234}"""
        assertEquals(1234.0, WireJson.decodeFromString(ActiveWorkout.serializer(), newer).activeAt!!, 0.0)
    }

    @Test fun alwaysOnMovesTheScreenRoundAGridAMinuteAtATime() {
        assertEquals("starts where it was", 0 to 0, BurnIn.offset(0))
        val nine = (0 until 9).map { BurnIn.offset(it) }
        assertEquals("nine different places", 9, nine.toSet().size)
        assertTrue("never more than 3 dp", nine.all { (x, y) -> kotlin.math.abs(x) <= 3 && kotlin.math.abs(y) <= 3 })
        assertEquals("then round again", BurnIn.offset(2), BurnIn.offset(11))
    }

    /* ---------- SensorPlanTests.swift: the heart-rate sensor rests in a workout nobody finishes ---------- */

    private val h = 3600.0 * 1000
    private fun sp(start: Double?, sets: List<SetRow>, rest: Double? = null) = ActiveWorkout(
        id = "w1", name = "Push", unit = "kg", cur = 0, restSec = 90.0, rest = rest?.let { RestInfo(endsAt = it) }, start = start,
        entries = listOf(Entry("0025", "Bench Press", sets = sets), Entry("0426", "Overhead Press", sets = listOf(row()))))

    @Test fun testTheLastTickedSetIsTheLastActivity() {
        val w = sp(1000.0, listOf(row(done = true, at = 5000.0), row(done = true, at = 9000.0), row()))
        assertEquals(9000.0, SensorPlan.lastActivity(w, seen = null)!!, 0.0)
        assertEquals(20000.0, SensorPlan.lastActivity(w, seen = 20000.0)!!, 0.0)
        assertEquals(7000.0, SensorPlan.lastActivity(sp(1000.0, listOf(row()), rest = 7000.0), seen = null)!!, 0.0)
    }

    @Test fun testAWorkoutLeftOpenTurnsIdleAfterTheLimitNotBefore() {
        val last = 10.0 * 60 * 1000
        val w = sp(0.0, listOf(row(done = true, at = last), row()))
        assertFalse(SensorPlan.idle(w, seen = null, now = last + 2 * h, busy = false))
        assertFalse(SensorPlan.idle(w, seen = null, now = last + 3 * h - 1, busy = false))
        assertTrue(SensorPlan.idle(w, seen = null, now = last + 3 * h, busy = false))
    }

    @Test fun testARunningRestOrHoldIsNeverIdle() {
        val w = sp(0.0, listOf(row()))
        assertTrue(SensorPlan.idle(w, seen = null, now = 10 * h, busy = false))
        assertFalse(SensorPlan.idle(w, seen = null, now = 10 * h, busy = true))
    }

    @Test fun testANewTickOrAPhoneChangeMakesItActiveAgain() {
        val w = sp(0.0, listOf(row(), row()))
        assertTrue(SensorPlan.idle(w, seen = null, now = 4 * h, busy = false))
        assertFalse("a change from the phone just now", SensorPlan.idle(w, seen = 4 * h, now = 4 * h + 1, busy = false))
        val ticked = w.copy(entries = listOf(w.entries[0].copy(sets = listOf(row(done = true, at = 4 * h), row()))) + w.entries.drop(1))
        assertFalse("a set ticked just now", SensorPlan.idle(ticked, seen = null, now = 4 * h + 1, busy = false))
    }

    @Test fun testNoWorkoutOrNoTimeIsNotIdle() {
        assertFalse(SensorPlan.idle(null, seen = null, now = 100 * h, busy = false))
        val w = sp(null, listOf(row()))
        assertNull(SensorPlan.lastActivity(w, seen = null))
        assertFalse(SensorPlan.idle(w, seen = null, now = 100 * h, busy = false))
    }

    @Test fun testARestoredWorkoutFromYesterdayStartsIdle() {
        val yesterday = 1_700_000_000_000.0
        val w = sp(yesterday, listOf(row(done = true, at = yesterday + 600_000), row()))
        assertTrue(SensorPlan.idle(w, seen = null, now = yesterday + 20 * h, busy = false))
    }

    /* ---------- KcalCount ---------- */

    @Test fun kcalSendsNoneForAWorkoutRestoredAfterARestart() {
        val k = KcalCount()
        k.lose("a"); k.start("a"); k.total(100.0); assertNull(k.value)
        k.start("b"); k.total(40.0); assertEquals(40.0, k.value!!, 0.0)
    }

    @Test fun kcalAddsAnExerciseRestartedMidWorkout() {
        val k = KcalCount()
        k.start("a"); k.total(120.0)
        k.start("a"); assertEquals(120.0, k.value!!, 0.0)
        k.total(30.0); assertEquals(150.0, k.value!!, 0.0)
    }

    @Test fun kcalStartsAgainForANewWorkout() {
        val k = KcalCount()
        k.start("a"); k.total(120.0)
        k.start("b"); assertNull(k.value)
        k.total(40.0); assertEquals(40.0, k.value!!, 0.0)
    }

    @Test fun kcalSwitchUnderARunningExerciseCountsFromThen() {
        val k = KcalCount()
        k.start("a"); k.total(200.0)
        k.switchTo("b"); assertNull(k.value)
        k.total(260.0); assertEquals(60.0, k.value!!, 0.0)
        // The sensor rests and comes back in B: B's count goes on.
        k.start("b"); k.total(10.0); assertEquals(70.0, k.value!!, 0.0)
    }

    /* ---------- a hold the phone logged first (Discord Mircuz, Garmin #1403) ---------- */

    @Test fun aHoldIsOverOnceThePhoneLoggedItsSet() {
        val hold = HoldSet(0, 0, null, null)
        assertTrue(hold.openIn(state(entry("plank", listOf(row(), row()), mode = "time"))))
        val phoneLogged = state(entry("plank", listOf(row(done = true, at = 1.0), row()), mode = "time"))
        assertFalse("a hold ending now would log set 2", hold.openIn(phoneLogged))
        assertFalse("no workout, nothing to log", hold.openIn(SessionState()))
    }

    @Test fun aHoldOnOneSideIsOverWhenThePhoneLoggedThatSide() {
        val both = Sides(SideRow(20.0, 10.0), SideRow(20.0, 10.0))
        val hold = HoldSet(0, 0, "L", null)
        assertTrue(hold.openIn(state(entry("sp", listOf(row(sides = both)), mode = "time"))))
        val lDone = both.with("L", SideRow(20.0, 10.0, done = true))
        val s = state(entry("sp", listOf(row(sides = lDone)), mode = "time"))
        assertFalse(hold.openIn(s))
        assertTrue("the other side's hold is a new one", HoldSet(0, 0, "R", null).openIn(s))
    }

    @Test fun aHoldFindsItsSetByIdAfterTheOnesBeforeItMove() {
        val a = row().copy(sid = "a")
        val b = row().copy(sid = "b")
        val hold = HoldSet(0, 1, null, "b")
        assertTrue(hold.openIn(state(entry("plank", listOf(a, b), mode = "time"))))
        assertTrue("still open, now at place 0", hold.openIn(state(entry("plank", listOf(b), mode = "time"))))
        assertFalse(hold.openIn(state(entry("plank", listOf(b.copy(done = true, at = 3.0)), mode = "time"))))
        assertFalse("its set was removed", hold.openIn(state(entry("plank", listOf(a), mode = "time"))))
    }

    @Test fun anEmptySetIdFindsTheSetByPlace() {
        val hold = HoldSet(0, 1, null, "")
        val s = state(entry("plank", listOf(row(done = true, at = 1.0).copy(sid = ""), row().copy(sid = "")), mode = "time"))
        assertEquals(0 to 1, hold.placeIn(s))
    }

    // The 3-2-1 before a hold remembers its set as the hold does: if the phone logs it meanwhile, the set up
    // next is another one, and a count-in running out must not start a hold for that one.
    @Test fun aCountInForASetThePhoneLoggedMeanwhileIsOver() {
        val a = row().copy(sid = "a")
        val b = row().copy(sid = "b")
        val s = state(entry("plank", listOf(a, b), mode = "time"))
        val counted = SessionCore.setIndex(s, 0)!!
        val hold = HoldSet(0, counted, null, a.sid)
        assertTrue(hold.openIn(s))
        val phoneLogged = state(entry("plank", listOf(a.copy(done = true, at = 1.0), b), mode = "time"))
        assertEquals("what a count-in ending now would hold for", 1, SessionCore.setIndex(phoneLogged, 0))
        assertFalse(hold.openIn(phoneLogged))
    }

    // A hold ending logs the set it began on, found again: the phone removing an earlier set moves the selection, not the hold.
    @Test fun aHoldLogsItsOwnSetNotTheOneNowSelected() {
        val a = row().copy(sid = "a")
        val b = row().copy(sid = "b")
        val c = row().copy(sid = "c")
        val hold = HoldSet(0, 1, null, "b")
        assertEquals(0 to 1, hold.placeIn(state(entry("plank", listOf(a, b, c), mode = "time"))))
        val removed = state(entry("plank", listOf(b, c), mode = "time"))
        assertEquals("b is now first, not the c a plain pick would give", 0 to 0, hold.placeIn(removed))
        assertEquals("the pick the hold began on (place 1) is c now", 1, SessionCore.setIndex(removed, 0, picked = 1))
        val (ei, si) = hold.placeIn(removed)!!
        val logged = SessionCore.tick(removed, ei, si, null, null, null, 30.0, 1_000.0, "t1").first.workout!!.entries[0].sets
        assertTrue("b is logged", logged.first { it.sid == "b" }.done)
        assertFalse("c is still to do", logged.first { it.sid == "c" }.done)
        assertNull(hold.placeIn(state(entry("plank", listOf(a, c), mode = "time"))))
        assertEquals("no id: by place", 0 to 1, HoldSet(0, 1, null, null).placeIn(state(entry("plank", listOf(a, b), mode = "time"))))
    }

    // A weighted hold keeps the weight it began with: the screen's numbers may have moved on to the set now picked.
    @Test fun aWeightedHoldLogsTheWeightItBeganWith() {
        val b = row(w = 10.0).copy(sid = "b")
        val c = row(w = 30.0).copy(sid = "c")
        val hold = HoldSet(0, 1, null, "b", w = 10.0)
        val removed = state(entry("plank", listOf(b, c), mode = "time"))
        val (ei, si) = hold.placeIn(removed)!!
        val logged = SessionCore.tick(removed, ei, si, null, hold.w, null, 30.0, 1_000.0, "t1").first.workout!!.entries[0].sets
        assertEquals(10.0, logged.first { it.sid == "b" }.w!!, 0.0)
    }

    private fun routine(folder: String?) = ReadySession(routineIds = listOf("r"), name = "R", folder = folder)

    @Test fun aHeaderWhereTheFolderChanges() {
        val o = listOf(routine(null), routine("Legs"), routine("Legs"), routine("Push"))
        assertEquals(listOf(null, "Legs", null, "Push"), o.indices.map { Plan.folderHeader(it, o) })
    }

    @Test fun noFoldersMeansNoHeaders() {
        val o = listOf(routine(null), routine(null))
        assertEquals(listOf(null, null), o.indices.map { Plan.folderHeader(it, o) })
    }

    @Test fun aBlankFolderIsNoHeaderAndAFirstFolderGetsOne() {
        assertNull(Plan.folderHeader(0, listOf(routine("  "))))
        assertEquals("Legs", Plan.folderHeader(0, listOf(routine("Legs"))))
        assertNull(Plan.folderHeader(5, listOf(routine("Legs"))))
    }
}
