package coachpayload

import (
	"testing"

	"app/core"
)

// Older sessions in a review window are compacted; the recent ones keep full sets.

func TestOlderSessionsInAReviewWindowAreCompacted(t *testing.T) {
	workout := func(d string) core.Obj {
		return core.Obj{
			"d": d, "start": 1.0, "end": 60001.0, "name": "A",
			"entries": core.Arr{core.Obj{"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 8.0, "weight": 60.0},
				"sets": core.Arr{core.Obj{"done": true, "w": 60.0, "r": 8.0, "rir": 2.0}}}},
		}
	}
	many := core.Arr{}
	for i := 0; i < FullDetailSessions+4; i++ {
		many = append(many, workout(D("2026-07-"+pad2(i+1))))
	}
	S := core.Obj{
		"lang": "en", "unit": "kg",
		"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{core.Obj{"id": "0001", "sets": 3.0, "reps": 8.0}}}},
		"week":     core.Obj{"1": "r1"}, "workouts": many, "bodyweight": core.Arr{},
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": "x", "version": 1.0},
			"profile": core.Obj{"goal": "muscle", "equipment": core.Arr{}}, "log": core.Arr{},
		},
	}
	p := buildOK(t, S, Options{Kind: "review"})
	w := core.List(obj(p["window"]), "workouts")
	eq(t, len(w), len(many))
	first := obj(w[0])
	eq(t, first["compact"], true)
	eq(t, at(t, first, "entries", 0, "done"), "1/1")
	eq(t, at(t, first, "entries", 0, "top"), "60x8@RIR2")
	absent(t, obj(core.List(first, "entries")[0]), "sets")
	recent := obj(w[len(w)-1])
	absent(t, recent, "compact")
	if len(core.List(obj(core.List(recent, "entries")[0]), "sets")) == 0 {
		t.Fatal("the recent session keeps its sets")
	}
}
