// When a scheduled review is due, and what a failed one means for the next (B9, idea from #983:
// a failure another try cannot fix used to be queued again every minute, spending the day's cap).
// Ported from api/test/coach-due-retry.test.js and api/test/cadence-weekly.test.js (the weekly
// slot moved out of cadence.js into core/due.js; the clock is the only thing isDue reads).
package coachkit

import (
	"testing"
	"time"

	"app/core"
)

// clock fixes clockMs for one test, restoring it after.
func clock(t *testing.T, ms float64) {
	t.Helper()
	old := clockMs
	clockMs = func() float64 { return ms }
	t.Cleanup(func() { clockMs = old })
}

func TestAFailureNoRetryFixesCountsAsTheLastReview(t *testing.T) {
	rev := func(outcome string, at float64, errorClass string) core.Obj {
		h := core.Obj{"kind": "review", "trigger": "scheduled", "outcome": outcome, "at": at}
		if errorClass != "" {
			h["errorClass"] = errorClass
		}
		return h
	}
	eq(t, ReviewedAtOf(core.Arr{rev("ready", 100, ""), rev("failed", 200, "auth")}), 200.0, "ready then a refused key")
	eq(t, ReviewedAtOf(core.Arr{rev("failed", 300, "missing")}), 300.0, "missing")
	eq(t, ReviewedAtOf(core.Arr{rev("failed", 300, "unusable")}), 300.0, "unusable")

	// A passing failure does not, and other kinds never do.
	eq(t, ReviewedAtOf(core.Arr{rev("nochange", 100, ""), rev("failed", 200, "timeout")}), 100.0, "a timeout")
	eq(t, ReviewedAtOf(core.Arr{core.Obj{"kind": "debrief", "outcome": "ready", "at": 500.0}}), 0.0, "not a review")
}

func TestAfterAPassingFailureTheScheduleWaitsBeforeItTriesAgain(t *testing.T) {
	now := 10000000.0
	h := core.Arr{core.Obj{"kind": "review", "trigger": "scheduled", "outcome": "failed", "at": now - 60000, "errorClass": "unreachable"}}
	eq(t, RetryWaiting(h, now), true, "a minute later")
	eq(t, RetryWaiting(h, now+RetryAfterMS), false, "a quarter of an hour later")
	eq(t, RetryWaiting(core.Arr{core.Obj{"kind": "review", "trigger": "scheduled", "outcome": "failed", "at": now - 60000, "errorClass": "auth"}}, now), false, "a final failure does not wait")
	eq(t, RetryWaiting(core.Arr{core.Obj{"kind": "review", "trigger": "manual", "outcome": "failed", "at": now - 60000, "errorClass": "timeout"}}, now), false, "a manual try is not the tick's")
}

const (
	daySpan = 86400000.0
	minSpan = 60000.0
)

// Sunday 20 September 2026, 18:00 UTC: the default slot (day 0, 18:00).
var slot = float64(time.Date(2026, 9, 20, 18, 0, 0, 0, time.UTC).UnixMilli())

func wallClock(ms float64) *WallClock {
	t := time.UnixMilli(int64(ms)).UTC()
	return &WallClock{Date: t.Format("2006-01-02"), Hhmm: t.Format("15:04"), Weekday: int(t.Weekday())}
}

func wallClockIn(tz string, ms float64) *WallClock {
	loc, err := time.LoadLocation(tz)
	if err != nil {
		panic(err)
	}
	t := time.UnixMilli(int64(ms)).In(loc)
	date := t.Format("2006-01-02")
	midday, _ := time.Parse("2006-01-02", date)
	return &WallClock{Date: date, Hhmm: t.Format("15:04"), Weekday: int(midday.Weekday())}
}

func weeklyCoach(lastReviewAt float64) core.Obj {
	return core.Obj{"cadence": core.Obj{"weekly": core.Obj{"day": 0.0, "time": "18:00"}}, "lastReview": core.Obj{"at": lastReviewAt}}
}

// One workout, logged right after the last review: "nothing new to read" is never the reason here.
func weeklyState(lastReviewAt float64) core.Obj {
	return core.Obj{"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-09-18", "end": lastReviewAt + minSpan}}}
}

func dueAt(t *testing.T, at, lastReviewAt float64) bool {
	t.Helper()
	clock(t, at)
	return IsDue(weeklyCoach(lastReviewAt), weeklyState(lastReviewAt), wallClock(at), 0, "")
}

func TestAReviewTheTickMissedByAMinuteIsStillDue(t *testing.T) {
	last := slot - 7*daySpan
	eq(t, dueAt(t, slot+90*1000, last), true, "the tick landed ninety seconds late")
	eq(t, dueAt(t, slot+30*minSpan, last), true, "a restart took half an hour")
	eq(t, dueAt(t, slot+15*60*minSpan, last), true, "the next morning is still this week's review")
}

func TestTheMinuteItselfIsUnchangedAndSoIsTheWeekAfterItRan(t *testing.T) {
	eq(t, dueAt(t, slot, slot-7*daySpan), true, "on the slot")
	eq(t, dueAt(t, slot+minSpan, slot+30*1000), false, "it ran half a minute ago")
	eq(t, dueAt(t, slot+6*daySpan, slot+30*1000), false, "and still not again this week")
}

func TestBeforeTheSlotIsNotDueHoweverLongAgoTheLastOneWas(t *testing.T) {
	eq(t, dueAt(t, slot-2*daySpan, slot-7*daySpan), false, "Friday")
	eq(t, dueAt(t, slot-minSpan, slot-7*daySpan), false, "a minute early is early")
}

func TestABoxThatWasOffOverTheSlotRunsTheReviewWhenItComesBack(t *testing.T) {
	eq(t, dueAt(t, slot+3*daySpan, slot-8*daySpan), true, "three days late is late, a week with none is not")
}

func TestTheGatesThatAlreadyExistedStillHold(t *testing.T) {
	at := slot + 30*minSpan
	clock(t, at)
	lastAt := slot - 7*daySpan
	eq(t, IsDue(weeklyCoach(lastAt), core.Obj{"workouts": core.Arr{}}, wallClock(at), 0, ""), false, "nothing logged since")
	eq(t, IsDue(core.Obj{"cadence": "off", "lastReview": core.Obj{"at": lastAt}}, weeklyState(lastAt), wallClock(at), 0, ""), false, "cadence off")
	eq(t, IsDue(weeklyCoach(lastAt), weeklyState(lastAt), nil, 0, ""), false, "an unreadable timezone is skipped, not guessed")
	off := weeklyState(lastAt)
	off["modules"] = core.Obj{"coach": false}
	eq(t, IsDue(weeklyCoach(lastAt), off, wallClock(at), 0, ""), false, "the AI Coach module is off")
	on := weeklyState(lastAt)
	on["modules"] = core.Obj{"coach": true}
	eq(t, IsDue(weeklyCoach(lastAt), on, wallClock(at), 0, ""), true, "and back on")
	// A review the server finished counts even when the client never stamped lastReview.
	eq(t, IsDue(core.Obj{"cadence": core.Obj{"weekly": core.Obj{"day": 0.0, "time": "18:00"}}}, weeklyState(lastAt), wallClock(at), slot+60*1000, ""), false, "already reviewed")
}

func TestEveryWorkoutsFiresAsSoonAsTheCountIsMet(t *testing.T) {
	coach := core.Obj{"cadence": core.Obj{"everyWorkouts": 2.0}}
	state := core.Obj{"workouts": core.Arr{core.Obj{"end": 10.0}, core.Obj{"end": 20.0}, core.Obj{"end": 30.0}}}
	eq(t, IsDue(coach, state, nil, 15, ""), true, "two since the last review")
	eq(t, IsDue(coach, state, nil, 30, ""), false, "none since")
	twenty := core.Obj{"cadence": core.Obj{"everyWorkouts": 99.0}}
	eq(t, IsDue(twenty, state, nil, 0, ""), false, "capped at 20 workouts")
}

func TestTheSlotIsReadOnTheUsersClockNotTheServers(t *testing.T) {
	// Sunday 18:00 in Tokyo is Sunday 09:00 UTC. At 09:01 UTC the Tokyo profile's slot passed a
	// minute ago and the UTC profile's is nine hours away.
	at := float64(time.Date(2026, 9, 20, 9, 1, 0, 0, time.UTC).UnixMilli())
	clock(t, at)
	lastAt := float64(time.Date(2026, 9, 13, 19, 0, 0, 0, time.UTC).UnixMilli())
	tokyo := &WallClock{Date: "2026-09-20", Hhmm: "18:01", Weekday: 0}
	eq(t, IsDue(weeklyCoach(lastAt), weeklyState(lastAt), tokyo, 0, ""), true, "Tokyo is a minute past its slot")
	eq(t, IsDue(weeklyCoach(lastAt), weeklyState(lastAt), wallClock(at), 0, ""), false, "UTC has not reached 18:00")
}

func dueIn(t *testing.T, tz string, at, lastReviewAt float64) bool {
	t.Helper()
	clock(t, at)
	return IsDue(weeklyCoach(lastReviewAt), weeklyState(lastReviewAt), wallClockIn(tz, at), 0, tz)
}

func TestTheClocksGoingBackDoNotMakeTheWeeksReviewDueEarly(t *testing.T) {
	const tz = "America/New_York"                                                      // EDT (-4) until Sun 1 Nov 2026 02:00
	ranLastWeek := float64(time.Date(2026, 10, 25, 22, 0, 0, 0, time.UTC).UnixMilli()) // Sun 18:00 EDT
	utc := func(mo, d, h, mi int) float64 {
		return float64(time.Date(2026, time.Month(mo), d, h, mi, 0, 0, time.UTC).UnixMilli())
	}

	eq(t, dueIn(t, tz, utc(11, 1, 15, 0), ranLastWeek), false, "10:00 EST on the fall-back Sunday: the slot is eight hours away")
	eq(t, dueIn(t, tz, utc(11, 1, 22, 59), ranLastWeek), false, "17:59 EST, a minute early")
	eq(t, dueIn(t, tz, utc(11, 1, 23, 1), ranLastWeek), true, "18:01 EST: this week's slot has passed")
	// And the hour is not lost on the way back either.
	eq(t, dueIn(t, tz, utc(11, 1, 23, 1), utc(11, 1, 23, 0)+1000), false, "it already ran this week")
}

func TestTheClocksGoingForwardAreUnchanged(t *testing.T) {
	const tz = "America/New_York" // EST (-5) until Sun 8 Mar 2026 02:00
	ranLastWeek := float64(time.Date(2026, 3, 1, 23, 0, 0, 0, time.UTC).UnixMilli())
	utc := func(mo, d, h, mi int) float64 {
		return float64(time.Date(2026, time.Month(mo), d, h, mi, 0, 0, time.UTC).UnixMilli())
	}
	eq(t, dueIn(t, tz, utc(3, 8, 21, 59), ranLastWeek), false, "17:59 EDT, a minute early")
	eq(t, dueIn(t, tz, utc(3, 8, 22, 1), ranLastWeek), true, "18:01 EDT")
	eq(t, dueIn(t, tz, utc(3, 8, 22, 30), ranLastWeek), true, "and still due half an hour later")
}

func TestAZoneThatNeverMovesIsUnaffected(t *testing.T) {
	const tz = "Asia/Tokyo"
	ranLastWeek := float64(time.Date(2026, 9, 13, 9, 0, 0, 0, time.UTC).UnixMilli())
	at := func(mo, d, h, mi int) float64 {
		return float64(time.Date(2026, time.Month(mo), d, h, mi, 0, 0, time.UTC).UnixMilli())
	}
	eq(t, dueIn(t, tz, at(9, 20, 8, 59), ranLastWeek), false, "17:59 JST")
	eq(t, dueIn(t, tz, at(9, 20, 9, 1), ranLastWeek), true, "18:01 JST")
	// A caller with no zone falls back to the offset at the wall clock it gave; in a zone that
	// never moves the two agree.
	now := at(9, 20, 9, 1)
	clock(t, now)
	eq(t, IsDue(weeklyCoach(ranLastWeek), weeklyState(ranLastWeek), wallClockIn(tz, now), 0, ""), true, "no zone given")
}

func TestAnUnreadableWallClockIsNotDue(t *testing.T) {
	eq(t, IsDue(weeklyCoach(0), weeklyState(0), &WallClock{Date: "garbage", Hhmm: "18:00", Weekday: 0}, 0, ""), false, "a date that does not parse")
	eq(t, IsDue(weeklyCoach(0), weeklyState(0), &WallClock{Date: "2026-09-20", Hhmm: "six", Weekday: 0}, 0, ""), false, "a time that does not parse")
}
