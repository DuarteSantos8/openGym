package queue

// Ported from api/test/queue.test.js.

import (
	"strconv"
	"testing"
	"time"

	"app/core"
)

func routines() core.Arr {
	return core.Arr{
		core.Obj{"id": "r1", "name": "Push"},
		core.Obj{"id": "r2", "name": "Pull"},
		core.Obj{"id": "r3", "name": "Legs"},
	}
}

func ownRoutine() core.Obj { return core.Obj{"id": "own", "name": "Core"} }

func ownRoutines() core.Arr {
	return append(routines(), ownRoutine())
}

// base is the JS test's `base`: routines, no plan, no workouts; `over` wins.
func base(over core.Obj) core.Obj {
	S := core.Obj{"routines": routines(), "dayPlan": core.Obj{}, "week": core.Obj{}, "workouts": core.Arr{}}
	for k, v := range over {
		S[k] = v
	}
	return S
}

func wkt(d string, start float64, name string, ids ...string) core.Obj {
	arr := make(core.Arr, len(ids))
	for i, id := range ids {
		arr[i] = id
	}
	return core.Obj{"d": d, "start": start, "routineIds": arr, "name": name}
}

func eq(t *testing.T, got, want string) {
	t.Helper()
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestNoQueueUnchangedWeekdayAndOverride(t *testing.T) {
	S := base(core.Obj{
		"week":    core.Obj{"1": "r1"},
		"dayPlan": core.Obj{"2026-09-09": "rest", "2026-09-10": "r2"},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-07"), "r1") // Monday -> week[1]
	eq(t, EffectiveRoutineID(S, "2026-09-09"), "")   // rest override
	eq(t, EffectiveRoutineID(S, "2026-09-10"), "r2") // routine override
	eq(t, EffectiveRoutineID(S, "2026-09-08"), "")   // Tuesday, nothing planned
}

func TestQueueFirstNotDoneOnceStartsOn(t *testing.T) {
	S := base(core.Obj{"queue": core.Obj{
		"ids": core.Arr{"r1", "r2", "r3"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1",
	}})
	eq(t, EffectiveRoutineID(S, "2026-09-07"), "r1")
	eq(t, EffectiveRoutineID(S, "2026-09-08"), "r1") // still first undone, any later day
}

func TestQueueWaitingForStartsOnFallsBackToWeekday(t *testing.T) {
	S := base(core.Obj{
		"week": core.Obj{"6": "r3"}, // Saturday
		"queue": core.Obj{
			"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-14", "label": "W2",
		},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-12"), "r3")
	eq(t, EffectiveRoutineID(S, "2026-09-11"), "")
}

func TestQueueDoneAtOrAfterSince(t *testing.T) {
	S := base(core.Obj{
		"queue": core.Obj{
			"ids": core.Arr{"r1", "r2", "r3"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1",
		},
		"workouts": core.Arr{wkt("2026-09-07", 2000, "Push", "r1")},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-08"), "r2")
}

func TestQueueNameClause(t *testing.T) {
	q := core.Obj{"ids": core.Arr{"r1", "r2"}, "since": 5000.0, "startsOn": "2026-09-07", "label": "W1"}
	S := base(core.Obj{
		"queue":    q,
		"workouts": core.Arr{core.Obj{"d": "2026-09-07", "start": 1000.0, "routineId": "r1", "name": "Push"}},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-07"), "r2") // early clock, dated in the week, name matches

	S0 := base(core.Obj{
		"queue":    q,
		"workouts": core.Arr{core.Obj{"d": "2026-09-02", "start": 1000.0, "routineId": "r1", "name": "Push"}},
	})
	eq(t, EffectiveRoutineID(S0, "2026-09-07"), "r1") // a past week's session with the same name

	S2 := base(core.Obj{
		"queue":    q,
		"workouts": core.Arr{core.Obj{"d": "2026-09-06", "start": 1000.0, "routineId": "r1", "name": "Old Push Name"}},
	})
	eq(t, EffectiveRoutineID(S2, "2026-09-07"), "r1") // before since, name stale
}

func TestQueueWorkoutDatedAfterTheDayAsked(t *testing.T) {
	q := core.Obj{"ids": core.Arr{"r1", "r2"}, "since": 5000.0, "startsOn": "2026-09-07", "label": "W1"}
	ahead := wkt("2026-09-10", 1000, "Push", "r1")
	S := base(core.Obj{"queue": q, "workouts": core.Arr{ahead}})
	eq(t, EffectiveRoutineID(S, "2026-09-09"), "r1")
	eq(t, EffectiveRoutineID(S, "2026-09-10"), "r2") // on its own date it has happened
	eq(t, PinState(S, "r1", "2026-09-09", ""), "open")
	eq(t, PinState(S, "r1", "2026-09-10", ""), "done")
	// a one-session week it completes is complete on that date, so the weekday plan shows through
	one := base(core.Obj{
		"queue":    core.Obj{"ids": core.Arr{"r1"}, "since": 5000.0, "startsOn": "2026-09-07", "label": "W1"},
		"workouts": core.Arr{ahead},
		"week":     core.Obj{"4": "r1"}, // Thursday
	})
	eq(t, EffectiveRoutineID(one, "2026-09-10"), "r1")
	// without a `today`, pinState takes the user's date in the reminder's zone: 2099 is still ahead
	far := base(core.Obj{
		"queue":    q,
		"reminder": core.Obj{"tz": "UTC"},
		"workouts": core.Arr{wkt("2099-01-01", 1000, "Push", "r1")},
	})
	eq(t, PinState(far, "r1", "", ""), "open")
}

func TestQueueRoutineNameContainingPlus(t *testing.T) {
	rs := core.Arr{core.Obj{"id": "pp", "name": "Push + Pull"}, core.Obj{"id": "r2", "name": "Pull"}}
	q := core.Obj{"ids": core.Arr{"pp", "r2"}, "since": 5000.0, "startsOn": "2026-09-07", "label": "W1"}
	S := func(name string) core.Obj {
		return base(core.Obj{
			"routines": rs,
			"queue":    q,
			"workouts": core.Arr{wkt("2026-09-07", 1000, name, "pp")},
		})
	}
	eq(t, EffectiveRoutineID(S("Push + Pull"), "2026-09-08"), "r2")
	eq(t, EffectiveRoutineID(S("Push + Pull + Core"), "2026-09-08"), "r2")
	eq(t, EffectiveRoutineID(S("Core + Push + Pull"), "2026-09-08"), "r2")
	eq(t, EffectiveRoutineID(S("Legs"), "2026-09-08"), "pp")
	eq(t, EffectiveRoutineID(S("Push + Pulling"), "2026-09-08"), "pp")
}

func TestQueueNullWorkoutSkipped(t *testing.T) {
	S := base(core.Obj{
		"queue": core.Obj{
			"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1",
		},
		"workouts": core.Arr{nil, wkt("2026-09-07", 2000, "Push", "r1")},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-08"), "r2")
	eq(t, PinState(S, "r1", "", ""), "done")
}

func TestQueueKeepsSlotOrder(t *testing.T) {
	S := base(core.Obj{
		"queue": core.Obj{
			"ids": core.Arr{"r1", "r2", "r3"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1",
		},
		"workouts": core.Arr{wkt("2026-09-07", 2000, "Pull", "r2")},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-08"), "r1") // r2 done out of order, r1 is still first undone
}

func TestQueueCompleteWeekFallsBackToWeekday(t *testing.T) {
	S := base(core.Obj{
		"week": core.Obj{"1": "r3"},
		"queue": core.Obj{
			"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1",
		},
		"workouts": core.Arr{
			wkt("2026-09-07", 2000, "Push", "r1"),
			wkt("2026-09-08", 3000, "Pull", "r2"),
		},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-14"), "r3")
}

func TestQueuePerDateOverridesWin(t *testing.T) {
	S := base(core.Obj{
		"dayPlan": core.Obj{"2026-09-07": "rest"},
		"queue": core.Obj{
			"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1",
		},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-07"), "")
}

func TestQueueDeletedRoutineAndMissingStartsOn(t *testing.T) {
	S := base(core.Obj{"queue": core.Obj{
		"ids": core.Arr{"gone", "r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1",
	}})
	eq(t, EffectiveRoutineID(S, "2026-09-08"), "r1")

	noStart := base(core.Obj{"queue": core.Obj{"ids": core.Arr{"r2"}, "since": 1000.0, "label": "W1"}})
	eq(t, EffectiveRoutineID(noStart, "2026-09-08"), "r2")

	bad := base(core.Obj{"week": core.Obj{"2": "r3"}, "queue": core.Obj{"ids": "r1"}})
	eq(t, EffectiveRoutineID(bad, "2026-09-08"), "r3") // Tuesday: a malformed queue reads as none
}

// ---- pins ----

const (
	today = "2026-09-09" // Wednesday
	fri   = "2026-09-11"
)

func w1() core.Obj {
	return core.Obj{"ids": core.Arr{"r1", "r2", "r3"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1"}
}

func pins(over core.Obj) core.Obj {
	S := base(core.Obj{"routines": ownRoutines(), "queue": w1()})
	for k, v := range over {
		S[k] = v
	}
	return S
}

func doneW(id string, d ...string) core.Obj {
	day := "2026-09-08"
	if len(d) > 0 {
		day = d[0]
	}
	name := map[string]string{"r1": "Push", "r2": "Pull", "r3": "Legs"}[id]
	return wkt(day, 2000, name, id)
}

func TestPinsSessionPinnedToAnotherDay(t *testing.T) {
	S := pins(core.Obj{"dayPlan": core.Obj{fri: "r1"}})
	eq(t, EffectiveRoutineID(S, today), "r2") // r1 is Friday's, today floats past it
	eq(t, EffectiveRoutineID(S, fri), "r1")   // on its day, ahead of the floating order
	eq(t, PinState(S, "r1", "", ""), "open")
}

func TestPinsOnTheDayAskedAbout(t *testing.T) {
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": core.Obj{today: "r3"}}), today), "r3")
	// A pin on a day the weekday model also fills: the pin still answers first.
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": core.Obj{today: "r3"}, "week": core.Obj{"3": "own"}}), today), "r3")
}

func TestPinsPastDayIsStale(t *testing.T) {
	S := pins(core.Obj{"dayPlan": core.Obj{"2026-09-08": "r1"}})
	eq(t, EffectiveRoutineID(S, today), "r1")
}

func TestPinsFulfilledReadsAsNoOverride(t *testing.T) {
	S := pins(core.Obj{"dayPlan": core.Obj{fri: "r1"}, "workouts": core.Arr{doneW("r1")}, "week": core.Obj{"5": "own"}})
	eq(t, PinState(S, "r1", "", ""), "done")
	eq(t, EffectiveRoutineID(S, fri), "r2")
	eq(t, EffectiveRoutineID(S, today), "r2")
	// Done early on the pinned day itself: today's answer is the next floating session.
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": core.Obj{today: "r1"}, "workouts": core.Arr{doneW("r1")}}), today), "r2")
	// Week complete with a fulfilled pin on the day: the weekday plan shows through.
	complete := pins(core.Obj{
		"queue":    core.Obj{"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1"},
		"dayPlan":  core.Obj{fri: "r1"},
		"workouts": core.Arr{doneW("r1"), doneW("r2")},
		"week":     core.Obj{"5": "own"},
	})
	eq(t, EffectiveRoutineID(complete, fri), "own")
	eq(t, EffectiveRoutineID(pins(core.Obj{
		"queue":    core.Obj{"ids": core.Arr{"r1"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "W1"},
		"dayPlan":  core.Obj{fri: "r1"},
		"workouts": core.Arr{doneW("r1")},
	}), fri), "")
}

func TestPinsDoneSessionPlannedAgainLaterWeek(t *testing.T) {
	S := pins(core.Obj{"workouts": core.Arr{doneW("r1")}})
	eq(t, PinState(S, "r1", today, fri), "done")          // the same week: fulfilled
	eq(t, PinState(S, "r1", today, "2026-09-15"), "open") // next week: the day trains it
	eq(t, PinState(S, "r1", today, "2026-09-08"), "done") // before today: the old rule
	eq(t, PinState(S, "r1", today, "2026-09-13"), "done") // Sunday, in a Monday-start week
	eq(t, PinState(pins(core.Obj{"workouts": core.Arr{doneW("r1")}, "weekStart": 0.0}), "r1", today, "2026-09-13"), "open")
	eq(t, PinState(S, "r1", today, "2026-09-12"), "done") // Saturday, in a Monday-start week
	eq(t, PinState(pins(core.Obj{"workouts": core.Arr{doneW("r1")}, "weekStart": 6.0}), "r1", today, "2026-09-12"), "open")
	eq(t, PinState(pins(core.Obj{"workouts": core.Arr{doneW("r1", "2026-09-10")}}), "r1", today, today), "open") // trained after the day
	eq(t, PinState(S, "r2", today, "2026-09-15"), "open")
	eq(t, PinState(S, "own", today, "2026-09-15"), "")
	// The reminder asks each date as today: next Tuesday trains r1, today's week already did it.
	again := pins(core.Obj{
		"workouts": core.Arr{doneW("r1")},
		"dayPlan":  core.Obj{"2026-09-15": "r1", fri: "r1"},
	})
	eq(t, EffectiveRoutineID(again, "2026-09-15", "2026-09-15"), "r1")
	eq(t, EffectiveRoutineID(again, fri, fri), "r2")
	eq(t, EffectiveRoutineID(again, today, today), "r2")
	eq(t, EffectiveRoutineID(pins(core.Obj{
		"workouts":  core.Arr{doneW("r1")},
		"dayPlan":   core.Obj{"2026-09-13": "r1"},
		"weekStart": 0.0,
	}), "2026-09-13", "2026-09-13"), "r1")
}

func TestPinsPastDayJudgedAsOfTheRealToday(t *testing.T) {
	S := pins(core.Obj{"workouts": core.Arr{doneW("r1")}, "dayPlan": core.Obj{"2026-09-15": "r1"}})
	eq(t, EffectiveRoutineID(S, "2026-09-15", "2026-09-20"), "r2")
	eq(t, EffectiveRoutineID(S, "2026-09-15", "2026-09-15"), "r1")
}

func TestPinsEveryRemainingSessionPinned(t *testing.T) {
	pinsMap := core.Obj{fri: "r1", "2026-09-12": "r2", "2026-09-13": "r3"}
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": pinsMap}), today), "")
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": pinsMap, "week": core.Obj{"3": "own"}}), today), "own")
	// Each pinned day still answers with its own session.
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": pinsMap}), "2026-09-12"), "r2")
}

func TestPinsRestAndRoutineOverride(t *testing.T) {
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": core.Obj{today: "rest", fri: "r1"}}), today), "")
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": core.Obj{today: "own"}}), today), "own")
}

func TestPinsBeforeFutureStartsOn(t *testing.T) {
	S := pins(core.Obj{
		"queue":   core.Obj{"ids": core.Arr{"r1", "r2", "r3"}, "since": 1000.0, "startsOn": "2026-09-14", "label": "W1"},
		"dayPlan": core.Obj{"2026-09-12": "r1"},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-12"), "r1")
	eq(t, EffectiveRoutineID(S, today), "") // before startsOn, the queue has nothing to say
	eq(t, EffectiveRoutineID(S, "2026-09-14"), "r1")
}

func TestPinStateCases(t *testing.T) {
	eq(t, PinState(pins(nil), "r2", "", ""), "open")
	eq(t, PinState(pins(core.Obj{"workouts": core.Arr{doneW("r2")}}), "r2", "", ""), "done")
	eq(t, PinState(pins(nil), "own", "", ""), "") // a routine override, not a queue session
	eq(t, PinState(pins(nil), "rest", "", ""), "")
	eq(t, PinState(pins(nil), "", "", ""), "")
	eq(t, PinState(pins(core.Obj{"queue": nil}), "r1", "", ""), "")
	eq(t, PinState(pins(core.Obj{"queue": core.Obj{"ids": "r1"}}), "r1", "", ""), "") // malformed
	// A pinned session whose routine was deleted is not a pin any more; the override falls through.
	gone := pins(core.Obj{
		"routines": core.Arr{routines()[1], routines()[2], ownRoutine()},
		"dayPlan":  core.Obj{today: "r1"},
	})
	eq(t, PinState(gone, "r1", "", ""), "")
	eq(t, EffectiveRoutineID(gone, today), "r2")
}

func TestNoQueuePlainOverride(t *testing.T) {
	S := base(core.Obj{
		"routines": ownRoutines(),
		"week":     core.Obj{"3": "own"},
		"dayPlan":  core.Obj{today: "r1", fri: "rest"},
	})
	eq(t, PinState(S, "r1", "", ""), "")
	eq(t, EffectiveRoutineID(S, today), "r1")
	eq(t, EffectiveRoutineID(S, fri), "")
	eq(t, EffectiveRoutineID(S, "2026-09-16"), "own")
}

func TestPinsCoachPointerStaysHidden(t *testing.T) {
	pinsMap := core.Obj{fri: "r1", "2026-09-12": "r2", "2026-09-13": "r3"}
	S := pins(core.Obj{"dayPlan": pinsMap, "week": core.Obj{"3": core.Arr{"r2", "own"}}})
	eq(t, EffectiveRoutineID(S, today), "own")
	eq(t, EffectiveRoutineID(pins(core.Obj{"dayPlan": pinsMap, "week": core.Obj{"3": "r1"}}), today), "")
	complete := pins(core.Obj{
		"workouts": core.Arr{doneW("r1"), doneW("r2"), doneW("r3")},
		"week":     core.Obj{"3": core.Arr{"r2", "own"}},
	})
	eq(t, EffectiveRoutineID(complete, today), "r2")
}

func TestQueueStartsOnFromApplyTimeZone(t *testing.T) {
	since := float64(time.Date(2026, 9, 9, 2, 0, 0, 0, time.UTC).UnixMilli())
	q := core.Obj{"ids": core.Arr{"r1"}, "since": since, "label": "W1"}
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": q, "reminder": core.Obj{"tz": "America/New_York"}}), "2026-09-08"), "r1")
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": q, "reminder": core.Obj{"tz": "UTC"}}), "2026-09-08"), "")
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": q, "reminder": core.Obj{"tz": "UTC"}}), "2026-09-09"), "r1")
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": q}), "2026-09-08"), "")                                             // no reminder settings: UTC
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": q, "reminder": core.Obj{"tz": "Mars/Olympus"}}), "2026-09-08"), "") // unknown zone: UTC
	// East of Greenwich the other way round: 23:00Z on the 8th is already the 9th in Tokyo.
	late := core.Obj{"ids": core.Arr{"r1"}, "since": float64(time.Date(2026, 9, 8, 23, 0, 0, 0, time.UTC).UnixMilli()), "label": "W1"}
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": late, "reminder": core.Obj{"tz": "Asia/Tokyo"}}), "2026-09-08"), "")
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": late, "reminder": core.Obj{"tz": "Asia/Tokyo"}}), "2026-09-09"), "r1")
	// An explicit startsOn is never second-guessed.
	explicit := core.Obj{"ids": core.Arr{"r1"}, "since": since, "startsOn": "2026-09-10", "label": "W1"}
	eq(t, EffectiveRoutineID(base(core.Obj{"queue": explicit, "reminder": core.Obj{"tz": "America/New_York"}}), "2026-09-09"), "")
}

func TestQueueSinceZeroIsNoClock(t *testing.T) {
	week := core.Obj{"1": "r3"}
	ancient := core.Obj{
		"d":          "2020-01-02",
		"start":      float64(time.Date(2020, 1, 2, 8, 0, 0, 0, time.UTC).UnixMilli()),
		"routineIds": core.Arr{"r1", "r2"},
		"name":       "Full body",
	}
	for _, since := range []any{0.0, nil} {
		S := base(core.Obj{
			"week":     week,
			"workouts": core.Arr{ancient},
			"queue":    core.Obj{"ids": core.Arr{"r1", "r2"}, "since": since, "startsOn": "2026-09-07", "label": "W1"},
		})
		eq(t, EffectiveRoutineID(S, "2026-09-14"), "r1") // the week's first session, not Monday's r3
		eq(t, PinState(S, "r1", "", ""), "open")
		// the name clause still credits a workout dated inside the week
		named := base(core.Obj{
			"week":     week,
			"workouts": core.Arr{ancient, wkt("2026-09-08", 1, "Push", "r1")},
			"queue":    S["queue"],
		})
		eq(t, EffectiveRoutineID(named, "2026-09-14"), "r2")
	}
	// a strict pass counts by its clock alone: with none it is no queue, not one stuck on r1
	strict := base(core.Obj{
		"week":  week,
		"queue": core.Obj{"ids": core.Arr{"r1", "r2"}, "since": 0.0, "startsOn": "2026-09-07", "label": "R", "strict": true},
	})
	eq(t, EffectiveRoutineID(strict, "2026-09-14"), "r3")
}

func TestQueueNoStartsOnNoApplyTime(t *testing.T) {
	week := core.Obj{"1": "r3"}
	old := core.Obj{
		"d":          "2020-01-06",
		"start":      float64(time.Date(2020, 1, 6, 8, 0, 0, 0, time.UTC).UnixMilli()),
		"routineIds": core.Arr{"r1"},
		"name":       "Push",
	}
	S := base(core.Obj{
		"week":     week,
		"workouts": core.Arr{old},
		"queue":    core.Obj{"ids": core.Arr{"r1", "r2"}, "label": "W1"},
	})
	eq(t, PinState(S, "r1", "", ""), "")
	eq(t, EffectiveRoutineID(S, "2026-09-14"), "r3")
	for _, q := range []core.Obj{
		{"ids": core.Arr{"r1"}, "since": 0.0},
		{"ids": core.Arr{"r1"}, "since": "monday"},
	} {
		eq(t, EffectiveRoutineID(base(core.Obj{"week": week, "workouts": core.Arr{old}, "queue": q}), "2026-09-14"), "r3")
	}
	// either bound on its own still dates the week
	eq(t, EffectiveRoutineID(base(core.Obj{"week": week, "workouts": core.Arr{old},
		"queue": core.Obj{"ids": core.Arr{"r1", "r2"}, "startsOn": "2026-09-07"}}), "2026-09-14"), "r1")
	eq(t, EffectiveRoutineID(base(core.Obj{"week": week, "workouts": core.Arr{old},
		"queue": core.Obj{"ids": core.Arr{"r1", "r2"}, "since": float64(time.Date(2026, 9, 7, 8, 0, 0, 0, time.UTC).UnixMilli())}}), "2026-09-14"), "r1")
}

func TestQueueMalformedFallsBackToWeekday(t *testing.T) {
	S := base(core.Obj{"week": core.Obj{"1": "r1"}, "queue": core.Obj{"ids": core.Arr{"gone"}, "since": 1000.0}})
	eq(t, EffectiveRoutineID(S, "2026-09-14"), "r1")
}

func TestQueueRotationHidesOnlyCoveredWeekdays(t *testing.T) {
	S := base(core.Obj{
		"week": core.Obj{"1": core.Arr{"r1", "r3"}},
		"queue": core.Obj{
			"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "My split", "rotationId": "x",
		},
	})
	eq(t, EffectiveRoutineID(S, "2026-09-14"), "r1")
}

func TestQueueStrictPass(t *testing.T) {
	early := wkt("2026-09-07", 500, "Push", "r1")
	loose := base(core.Obj{
		"workouts": core.Arr{early},
		"queue":    core.Obj{"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "R"},
	})
	eq(t, EffectiveRoutineID(loose, "2026-09-07"), "r2") // dated name clause credits it
	strict := base(core.Obj{
		"workouts": core.Arr{early},
		"queue":    core.Obj{"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "R", "strict": true},
	})
	eq(t, EffectiveRoutineID(strict, "2026-09-07"), "r1")
	after := base(core.Obj{
		"workouts": core.Arr{early, wkt("2026-09-07", 2000, "Push", "r1")},
		"queue":    core.Obj{"ids": core.Arr{"r1", "r2"}, "since": 1000.0, "startsOn": "2026-09-07", "label": "R", "strict": true},
	})
	eq(t, EffectiveRoutineID(after, "2026-09-07"), "r2")
}

func TestQueueCraftedStateIsLinear(t *testing.T) {
	ids := func(n int) core.Arr {
		a := make(core.Arr, n)
		for i := range a {
			a[i] = "r" + strconv.Itoa(i)
		}
		return a
	}
	within := func(S core.Obj, iso string) time.Duration {
		start := time.Now()
		EffectiveRoutineID(S, iso)
		return time.Since(start)
	}
	// tens of thousands of distinct queue ids, one of them a routine
	if d := within(base(core.Obj{"routines": core.Arr{core.Obj{"id": "r0"}},
		"queue": core.Obj{"ids": ids(40000), "since": 1.0, "startsOn": "2026-10-01"}}), "2026-10-12"); d > time.Second {
		t.Errorf("40000 queue ids took %v", d)
	}
	// every queue id a routine, and as many workouts, none of them crediting a session
	const r = 12000
	rs := make(core.Arr, r)
	ws := make(core.Arr, r)
	for i := range rs {
		rs[i] = core.Obj{"id": "r" + strconv.Itoa(i)}
		ws[i] = core.Obj{"d": "2026-01-01", "routineId": "x"}
	}
	if d := within(base(core.Obj{"routines": rs, "workouts": ws,
		"queue": core.Obj{"ids": ids(r), "since": 9e15, "startsOn": "2099-01-01"}}), "2099-01-02"); d > time.Second {
		t.Errorf("12000 ids and workouts took %v", d)
	}
	// a long weekday list against many routines
	long := make(core.Arr, r)
	for i := range long {
		long[i] = "r" + strconv.Itoa(i) + "x"
	}
	if d := within(base(core.Obj{"routines": rs, "week": core.Obj{"1": long}}), "2026-10-12"); d > time.Second {
		t.Errorf("12000 weekday ids took %v", d)
	}
}
