package coachpayload

import (
	"strings"
	"testing"

	"app/core"
)

// The person's own exercises are not in the catalogue, so every name the Coach reads — the plan it
// is asked to change, the sets that were logged, the stall list, the working weights — has to fall
// back to the profile's own entries, or a real exercise arrives at the provider as `name: null`.

var customEx = core.Obj{"id": "cx1", "n": "Sandbag carry", "bp": "back", "custom": true}

func withCustom() core.Obj {
	S := sampleState(core.Obj{"customEx": core.Arr{customEx}})
	routine := obj(core.List(S, "routines")[0])
	routine["ex"] = append(core.List(routine, "ex"), core.Obj{"id": "cx1", "sets": 3.0, "reps": 10.0, "mode": "reps"})
	workout := obj(core.List(S, "workouts")[0])
	workout["entries"] = append(core.List(workout, "entries"), core.Obj{
		"id": "cx1", "n": "Sandbag carry", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 30.0},
		"sets": core.Arr{
			core.Obj{"w": 30.0, "r": 8.0, "done": true},
			core.Obj{"w": 30.0, "r": 7.0, "done": true},
		},
	})
	return S
}

func TestACustomExerciseIsNamedInThePlanWindowStallsAndWorkingWeights(t *testing.T) {
	S := withCustom()
	review := buildOK(t, S, Options{Kind: "review"})
	var planName any
	for _, e := range core.List(obj(core.List(obj(review["plan"]), "routines")[0]), "ex") {
		if core.Str(obj(e), "id") == "cx1" {
			planName = obj(e)["name"]
		}
	}
	eq(t, planName, "Sandbag carry")
	var windowName any
	for _, e := range core.List(obj(core.List(obj(review["window"]), "workouts")[0]), "entries") {
		if core.Str(obj(e), "id") == "cx1" {
			windowName = obj(e)["name"]
		}
	}
	eq(t, windowName, "Sandbag carry")
	eq(t, findEx(t, review, "cx1")["name"], "Sandbag carry")
	eq(t, at(t, review, "aggregates", "setsByBodyPart", "back"), 2)

	create := buildOK(t, S, Options{Kind: "create"})
	var bestName any
	for _, w := range core.List(obj(create["history"]), "workingWeights") {
		if core.Str(obj(w), "id") == "cx1" {
			bestName = obj(w)["name"]
		}
	}
	eq(t, bestName, "Sandbag carry")
}

func TestACustomBodyPartIsBoundedBeforeItBecomesAnAggregateKey(t *testing.T) {
	long := withCustom()
	obj(core.List(long, "customEx")[0])["bp"] = strings.Repeat("x", 5000)
	bp := obj(at(t, buildOK(t, long, Options{Kind: "review"}), "aggregates", "setsByBodyPart"))
	for k := range bp {
		if len(k) > 40 {
			t.Fatalf("body-part key too long: %d", len(k))
		}
	}
	eq(t, bp[strings.Repeat("x", 40)], 2)

	odd := withCustom()
	obj(core.List(odd, "customEx")[0])["bp"] = core.Obj{"not": "a string"}
	q := obj(at(t, buildOK(t, odd, Options{Kind: "review"}), "aggregates", "setsByBodyPart"))
	if _, ok := q["[object Object]"]; ok {
		t.Fatal("a non-string body part is not a key")
	}
	// A body part is free text, so it can collide with an inherited key. It has to count the sets
	// the person did, not read Object.prototype.
	for _, key := range []string{"constructor", "__proto__"} {
		proto := withCustom()
		obj(core.List(proto, "customEx")[0])["bp"] = key
		counts := obj(at(t, buildOK(t, proto, Options{Kind: "review"}), "aggregates", "setsByBodyPart"))
		eq(t, counts[key], 2)
	}
}

func TestAnExerciseTheCatalogueKnowsIsStillNamedFromTheCatalogue(t *testing.T) {
	S := withCustom()
	routine := obj(core.List(S, "routines")[0])
	routine["ex"] = append(core.List(routine, "ex"), core.Obj{"id": "no-such-exercise", "sets": 3.0, "reps": 10.0, "mode": "reps"})
	p := buildOK(t, S, Options{Kind: "review"})
	eq(t, at(t, p, "plan", "routines", 0, "ex", 0, "name"), "3/4 sit-up")
	for _, e := range core.List(obj(core.List(obj(p["plan"]), "routines")[0]), "ex") {
		if core.Str(obj(e), "id") == "no-such-exercise" {
			isNil(t, obj(e)["name"])
		}
	}
}
