package coachpayload

import (
	"testing"

	"app/coachkit"
	"app/core"
)

// The plan fingerprint moves when the plan does, and only then (jobs.test.js, the payload half).
// The hash itself is coachkit's; the normalised shape it hashes is canonicalPlan's.

func canonOf(ex core.Obj) core.Obj {
	return CanonicalPlan(core.Obj{
		"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{ex}}},
		"week":     core.Obj{"1": "r1"},
	})
}

func TestThePlanFingerprintMovesWhenThePlanDoes(t *testing.T) {
	plan := CanonicalPlan(core.Obj{
		"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0}}}},
		"week":     core.Obj{"1": "r1"},
	})
	same := CanonicalPlan(core.Obj{
		"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "weight": 0.0}}}},
		"week":     core.Obj{"1": "r1"},
	})
	moved := CanonicalPlan(core.Obj{
		"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{core.Obj{"id": "0001", "sets": 4.0, "reps": 10.0}}}},
		"week":     core.Obj{"1": "r1"},
	})
	eq(t, coachkit.HashPlan(plan), coachkit.HashPlan(same))
	if coachkit.HashPlan(plan) == coachkit.HashPlan(moved) {
		t.Fatal("a set count that moved did not move the fingerprint")
	}
}

func TestTheFingerprintCoversEveryFieldCanonicalPlanReports(t *testing.T) {
	// canonicalPlan learned repsMax, bodyweight and side when the payload did; hashPlan kept
	// hashing the pre-1.2.4 list, so all three were computed and then thrown away.
	base := core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "repsMin": 8.0, "repsMax": 20.0, "bodyweight": true}
	if coachkit.HashPlan(canonOf(base)) != coachkit.HashPlan(canonOf(core.Clone(base))) {
		t.Fatal("the same plan hashes the same")
	}
	for field, value := range map[string]any{"repsMax": 25.0, "bodyweight": false, "side": true} {
		changed := core.Clone(base)
		changed[field] = value
		if coachkit.HashPlan(canonOf(base)) == coachkit.HashPlan(canonOf(changed)) {
			t.Fatalf("%s must move the fingerprint", field)
		}
	}
}
