package coachpayload

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"app/core"
)

// payload.js's duplicated reading rules are pinned against the frontend's originals in JS. The
// frontend is not importable from Go, so the expectations those runs produce are pinned here.

func TestNoteMaxIsTheAppsNoteMax(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	src, err := os.ReadFile(filepath.Join(filepath.Dir(file), "..", "..", "frontend", "src", "lib", "history.js"))
	if err != nil {
		t.Skip("the frontend is not here")
	}
	m := regexpMust(`NOTE_MAX\s*=\s*(\d+)`).FindStringSubmatch(string(src))
	if m == nil {
		t.Fatal("NOTE_MAX not found in history.js")
	}
	eq(t, NoteMax, atoi(m[1]))
}

func TestIsWarmupSetAgreesWithTheFrontend(t *testing.T) {
	cases := []struct {
		set  any
		want bool
	}{
		{nil, false},
		{core.Obj{}, false},
		{core.Obj{"warmup": true}, true},
		{core.Obj{"warmup": false}, false},
		{core.Obj{"warmup": "true"}, false},
		{core.Obj{"phase": "warmup"}, true},
		{core.Obj{"phase": "warm-up"}, true},
		{core.Obj{"phase": "warm_up"}, true},
		{core.Obj{"phase": "WARMUP"}, true},
		{core.Obj{"phase": "work"}, false},
		{core.Obj{"phase": ""}, false},
		{core.Obj{"phase": "bogus"}, false},
		{core.Obj{"phase": "warmup", "warmup": false}, true},
		{core.Obj{"phase": "work", "warmup": true}, false},
	}
	for i, c := range cases {
		if got := IsWarmupSet(c.set); got != c.want {
			t.Fatalf("case %d (%#v): got %v", i, c.set, got)
		}
	}
}

// readSession decides whether a logged session counts as a hit, feeding stallCount and every
// progression signal the aggregates carry. It is not exported, so it is read through Build's
// aggregates, on an exercise with three sessions (the inclusion floor).
const parityEx = "0001"

var parityPlan = core.Obj{"id": parityEx, "sets": 3.0, "reps": 10.0, "mode": "reps", "weight": 20.0, "prog": "linear"}

func paritySet(r float64) core.Obj { return core.Obj{"w": 0.0, "r": r, "done": true} }

func parityEntry(sets ...core.Obj) core.Obj {
	return core.Obj{"id": parityEx, "target": core.Obj{"sets": 3.0, "reps": 10.0}, "sets": func() core.Arr {
		out := core.Arr{}
		for _, s := range sets {
			out = append(out, s)
		}
		return out
	}()}
}

func reviewFor(t *testing.T, entries ...core.Obj) core.Obj {
	workouts := core.Arr{}
	for i, en := range entries {
		workouts = append(workouts, core.Obj{
			"id": "w" + itoa(i), "d": "2026-08-" + pad2(i+1), "name": "Full body A",
			"start": 1000.0, "end": 2000.0, "entries": core.Arr{en},
		})
	}
	S := sampleState(core.Obj{
		"routines": core.Arr{core.Obj{"id": "r1", "name": "Full body A", "ex": core.Arr{parityPlan}}},
		"workouts": workouts,
	})
	return buildOK(t, S, Options{Kind: "review"})
}

func pad2(n int) string {
	if n < 10 {
		return "0" + itoa(n)
	}
	return itoa(n)
}

func exOfAgg(t *testing.T, p core.Obj) core.Obj {
	t.Helper()
	for _, x := range core.List(obj(p["aggregates"]), "exercises") {
		if core.Str(obj(x), "id") == parityEx {
			return obj(x)
		}
	}
	t.Fatal("the exercise is not in the aggregates")
	return nil
}

func TestReadSessionOnAnOrdinarySession(t *testing.T) {
	passing := parityEntry(paritySet(10), paritySet(10), paritySet(10))
	p := reviewFor(t, passing, passing, passing)
	eq(t, exOfAgg(t, p)["lastOk"], true)
}

func TestReadSessionOnABonusSetLoggedBeyondThePlan(t *testing.T) {
	passing := parityEntry(paritySet(10), paritySet(10), paritySet(10))
	bonus := parityEntry(paritySet(10), paritySet(10), paritySet(10), paritySet(5))
	p := reviewFor(t, passing, passing, bonus)
	eq(t, exOfAgg(t, p)["lastOk"], true)
	eq(t, exOfAgg(t, p)["stalls"], 0)

	// A short set INSIDE the plan is still a miss on both sides.
	short := parityEntry(paritySet(10), paritySet(10), paritySet(5))
	eq(t, exOfAgg(t, reviewFor(t, passing, passing, short))["lastOk"], false)
	eq(t, exOfAgg(t, reviewFor(t, passing, passing, short))["stalls"], 1)

	// Fewer sets than planned is short whichever way it is read.
	tooFew := parityEntry(paritySet(10), paritySet(10))
	eq(t, exOfAgg(t, reviewFor(t, passing, passing, tooFew))["lastOk"], false)
}

func TestReadSessionOnAnImportedSessionWithNoPlanOfItsOwn(t *testing.T) {
	passing := parityEntry(paritySet(10), paritySet(10), paritySet(10))
	imported := core.Obj{"id": parityEx, "sets": core.Arr{paritySet(10), paritySet(10), paritySet(10), paritySet(5)}}
	eq(t, exOfAgg(t, reviewFor(t, passing, passing, imported))["lastOk"], false)
	eq(t, exOfAgg(t, reviewFor(t, passing, passing, imported))["stalls"], 1)
}

func TestReadSessionOnPerSetAimsUnderTripleProgression(t *testing.T) {
	passing := parityEntry(paritySet(10), paritySet(10), paritySet(10))
	triple := func(sets ...core.Obj) core.Obj {
		return core.Obj{"id": parityEx, "target": core.Obj{"sets": 4.0, "reps": 12.0, "rowReps": core.Arr{12.0, 12.0, 12.0, 8.0}}, "sets": func() core.Arr {
			out := core.Arr{}
			for _, s := range sets {
				out = append(out, s)
			}
			return out
		}()}
	}
	hit := triple(paritySet(12), paritySet(12), paritySet(12), paritySet(8))
	miss := triple(paritySet(12), paritySet(12), paritySet(12), paritySet(7))
	eq(t, exOfAgg(t, reviewFor(t, passing, passing, hit))["lastOk"], true)
	eq(t, exOfAgg(t, reviewFor(t, passing, passing, miss))["lastOk"], false)
}
