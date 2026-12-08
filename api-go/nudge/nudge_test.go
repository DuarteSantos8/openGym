package nudge

// Ported from the nudge.js cases of api/test/nudge.test.js (push-messages.js and nudge-copy.js
// belong to other units).

import (
	"strconv"
	"testing"
	"time"

	"app/core"
)

func testRoutines() core.Arr {
	return core.Arr{core.Obj{"id": "push", "name": "Push Day"}, core.Obj{"id": "pull", "name": "Pull Day"}}
}

// state is the JS test's S(over): Push on Mon/Wed/Fri, nothing else. 2026-09-07 is a Monday.
func state(over core.Obj) core.Obj {
	S := core.Obj{
		"routines": testRoutines(),
		"week":     core.Obj{"1": "push", "3": "push", "5": "push"},
		"dayPlan":  core.Obj{},
		"workouts": core.Arr{},
		"reminder": core.Obj{"on": true, "nudge": true, "time": "08:00"},
	}
	for k, v := range over {
		S[k] = v
	}
	return S
}

func w(d string) core.Obj { return core.Obj{"id": "w" + d, "d": d, "routineId": "push"} }

func eq(t *testing.T, got, want string) {
	t.Helper()
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestWhen(t *testing.T) {
	minute := func(reminder string, want int, wantOK bool) {
		t.Helper()
		got, ok := NudgeMinute(reminder)
		if got != want || ok != wantOK {
			t.Errorf("nudgeMinute(%q) = %d,%v want %d,%v", reminder, got, ok, want, wantOK)
		}
	}
	minute("08:00", 20*60, true)
	minute("19:00", 21*60, true)
	minute("19:30", 21*60+30, true)
	minute("19:31", 0, false) // a reminder this late leaves no evening for a nudge
	minute("", 20*60, true)

	window := func(reminder, hhmm string, want bool) {
		t.Helper()
		if got := NudgeWindowOpen(reminder, hhmm); got != want {
			t.Errorf("nudgeWindowOpen(%q, %q) = %v want %v", reminder, hhmm, got, want)
		}
	}
	window("08:00", "19:59", false)
	window("08:00", "20:00", true)
	window("08:00", "21:30", true)
	window("08:00", "21:31", false)
	window("19:00", "20:30", false)
	window("21:00", "21:15", false)
}

func TestWhichDayIsMissed(t *testing.T) {
	eq(t, NudgeFor(state(core.Obj{"workouts": core.Arr{w("2026-09-04")}}), "2026-09-07"), "push")
	eq(t, NudgeFor(state(nil), "2026-09-08"), "") // Tuesday, rest
	eq(t, NudgeFor(state(core.Obj{"workouts": core.Arr{w("2026-09-07")}}), "2026-09-07"), "")
	eq(t, NudgeFor(state(core.Obj{
		"dayPlan":  core.Obj{"2026-09-07": "rest"},
		"workouts": core.Arr{w("2026-09-04")},
	}), "2026-09-07"), "") // moved to rest
	eq(t, NudgeFor(state(core.Obj{
		"dayPlan":  core.Obj{"2026-09-08": "pull"},
		"workouts": core.Arr{w("2026-09-07")},
	}), "2026-09-08"), "pull") // moved onto Tuesday
}

func TestBackOff(t *testing.T) {
	// last workout Fri 09-04; missed Mon 07, Wed 09, Fri 11 -> nudged on each of those three
	s := state(core.Obj{"workouts": core.Arr{w("2026-09-04")}})
	eq(t, NudgeFor(s, "2026-09-07"), "push")
	eq(t, NudgeFor(s, "2026-09-09"), "push")
	eq(t, NudgeFor(s, "2026-09-11"), "push")
	// the fourth missed day in a row: silent, and so is every one after it
	eq(t, NudgeFor(s, "2026-09-14"), "")
	eq(t, NudgeFor(s, "2026-09-16"), "")
	// a workout resets the count
	back := state(core.Obj{"workouts": core.Arr{w("2026-09-04"), w("2026-09-15")}})
	eq(t, NudgeFor(back, "2026-09-16"), "push")
	// rest days in between are not misses
	eq(t, NudgeFor(state(core.Obj{"week": core.Obj{"1": "push"}, "workouts": core.Arr{w("2026-08-31")}}), "2026-09-14"), "push")
}

func TestBackOffNoWorkoutsAtAll(t *testing.T) {
	every := state(core.Obj{"week": core.Obj{
		"0": "push", "1": "push", "2": "push", "3": "push", "4": "push", "5": "push", "6": "push",
	}})
	eq(t, NudgeFor(every, "2026-09-07"), "") // the 14 days looked back on are all misses
}

func TestCoachWeekDayAfterWorkoutIsRest(t *testing.T) {
	queue := core.Obj{"ids": core.Arr{"push", "pull"}, "since": 1.0, "startsOn": "2026-09-07"}
	s := state(core.Obj{
		"week":     core.Obj{},
		"queue":    queue,
		"workouts": core.Arr{core.Obj{"id": "a", "d": "2026-09-07", "routineId": "push", "start": 1.0}},
	})
	eq(t, NudgeFor(s, "2026-09-08"), "")     // the day after a session
	eq(t, NudgeFor(s, "2026-09-09"), "pull") // two days off in a row
}

func TestNotedDayIsExcused(t *testing.T) {
	notes := core.Obj{"2026-09-07": core.Obj{"tag": "sick", "_ts": 1.0}}
	eq(t, NudgeFor(state(core.Obj{"workouts": core.Arr{w("2026-09-04")}, "dayNotes": notes}), "2026-09-07"), "")
	eq(t, NudgeFor(state(core.Obj{
		"workouts": core.Arr{w("2026-09-04")},
		"dayNotes": core.Obj{"2026-09-07": core.Obj{"text": "Flight to Lisbon", "_ts": 1.0}},
	}), "2026-09-07"), "")
	eq(t, NudgeFor(state(core.Obj{
		"workouts": core.Arr{w("2026-09-04")},
		"dayNotes": core.Obj{"2026-09-07": core.Obj{"_ts": 2.0}},
	}), "2026-09-07"), "push") // a cleared note is no excuse
	s := state(core.Obj{"workouts": core.Arr{w("2026-09-04")}, "dayNotes": notes})
	got := []bool{}
	for _, d := range []string{"2026-09-09", "2026-09-11", "2026-09-14", "2026-09-16"} {
		got = append(got, NudgeFor(s, d) != "")
	}
	want := []bool{true, true, true, false}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("day %d: got %v want %v", i, got[i], want[i])
		}
	}
	if ExcusedOn(state(core.Obj{"dayNotes": core.Obj{"2026-09-07": core.Obj{"tag": "nope", "text": "  "}}}), "2026-09-07") {
		t.Error("a blank note with an unknown tag is no excuse")
	}
	if ExcusedOn(core.Obj{"dayNotes": "x"}, "2026-09-07") {
		t.Error("a malformed dayNotes is no excuse")
	}
}

func TestMalformedState(t *testing.T) {
	eq(t, NudgeFor(core.Obj{}, "2026-09-07"), "")
	eq(t, NudgeFor(core.Obj{"workouts": "x", "routines": nil, "week": core.Obj{"1": "push"}}, "2026-09-07"), "")
	eq(t, NudgeFor(state(core.Obj{"workouts": core.Arr{nil, w("2026-09-04")}}), "2026-09-07"), "push")

	if got := ToneOf(core.Obj{"tone": "mean"}); got != "friendly" {
		t.Errorf("toneOf(mean) = %q", got)
	}
	if got := ToneOf(nil); got != "friendly" {
		t.Errorf("toneOf(nil) = %q", got)
	}
	if got := ToneOf(core.Obj{"tone": "drill"}); got != "drill" {
		t.Errorf("toneOf(drill) = %q", got)
	}
}

func TestLineIndexRotatesByDay(t *testing.T) {
	a, b := LineIndex("2026-09-07", 4), LineIndex("2026-09-08", 4)
	if a != LineIndex("2026-09-07", 4) || (a+1)%4 != b {
		t.Errorf("lineIndex did not rotate: %d then %d", a, b)
	}
}

func TestCraftedStateCostsOnePass(t *testing.T) {
	const day = "2026-10-23"
	long := make(core.Arr, 0, 400001)
	for i := 0; i < 400000; i++ {
		long = append(long, "x"+strconv.Itoa(i))
	}
	long = append(long, "push")
	within := func(S core.Obj) time.Duration {
		start := time.Now()
		NudgeFor(S, day)
		return time.Since(start)
	}
	// a long queue of ids that name no routine, its one real session due from today and never done
	if d := within(state(core.Obj{"week": core.Obj{}, "queue": core.Obj{"ids": long, "since": 1.0, "startsOn": day}})); d > time.Second {
		t.Errorf("long queue took %v", d)
	}
	// the same, with that session pinned to a later day, so every day falls to the weekday list
	every := core.Obj{"0": "pull", "1": "pull", "2": "pull", "3": "pull", "4": "pull", "5": "pull", "6": "pull"}
	if d := within(state(core.Obj{
		"queue":   core.Obj{"ids": long, "since": 1.0, "startsOn": "2026-10-01"},
		"dayPlan": core.Obj{"2026-11-01": "push"},
		"week":    every,
	})); d > time.Second {
		t.Errorf("long pinned queue took %v", d)
	}
}
