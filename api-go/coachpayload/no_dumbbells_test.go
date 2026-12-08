package coachpayload

import (
	"testing"

	"app/coachlib"
	"app/core"
)

// "I own no dumbbells" (Discord, deamondo): the app's switch, stored in the synced dumbbell map as
// `none`, keeps dumbbell lifts out of what the Coach is offered and what it is told the person has,
// whatever the Coach's own equipment answer says. The validator half lives in validate.

func TestTheLibrarySliceLeavesDumbbellLiftsOutWhenThePersonOwnsNone(t *testing.T) {
	none := core.Obj{"none": core.Obj{"on": true, "_ts": 1.0}}
	hasDumbbell := func(S core.Obj) bool {
		for _, e := range coachlib.LibrarySlice(S, nil, coachlib.SliceOptions{}) {
			if eqOfLib(core.Str(e, "id")) == "dumbbell" {
				return true
			}
		}
		return false
	}
	if !hasDumbbell(core.Obj{}) {
		t.Fatal("the plain slice has some")
	}
	if hasDumbbell(core.Obj{"dumbbells": none}) {
		t.Fatal("a dumbbell lift survived the switch")
	}
	for _, e := range coachlib.LibrarySlice(core.Obj{"dumbbells": none}, []string{"dumbbell", "barbell"}, coachlib.SliceOptions{}) {
		if eqOfLib(core.Str(e, "id")) == "dumbbell" {
			t.Fatal("a dumbbell lift survived the switch with an equipment filter")
		}
	}
	// Switched back off (a stamped false), they return.
	if !hasDumbbell(core.Obj{"dumbbells": core.Obj{"none": core.Obj{"on": false, "_ts": 2.0}}}) {
		t.Fatal("they did not come back")
	}
	// One they already train still travels: a review has to be able to name it.
	var lift string
	for i := range coachlib.Library {
		if e := &coachlib.Library[i]; e.EQ == "dumbbell" {
			lift = e.ID
			break
		}
	}
	found := false
	for _, e := range coachlib.LibrarySlice(core.Obj{"dumbbells": none}, nil, coachlib.SliceOptions{Keep: []string{lift}}) {
		if core.Str(e, "id") == lift {
			found = true
		}
	}
	if !found {
		t.Fatal("an exercise they train was dropped")
	}
}

func TestTheCoachIsToldNoDumbbellsEvenWhenItsOwnAnswerListedThem(t *testing.T) {
	S := sampleState(nil)
	obj(S["coach"])["profile"] = core.Obj{"goal": "muscle", "daysPerWeek": 3.0, "equipment": core.Arr{"dumbbell", "barbell"}}
	S["dumbbells"] = core.Obj{"none": core.Obj{"on": true, "_ts": 1.0}}
	p := buildOK(t, S, Options{Kind: "create"})
	eq(t, at(t, p, "coachProfile", "equipment"), []string{"barbell"})
	eq(t, p["noDumbbells"], true)
	trained := map[string]bool{}
	for _, w := range core.List(S, "workouts") {
		for _, en := range core.List(obj(w), "entries") {
			trained[core.Str(obj(en), "id")] = true
		}
	}
	for _, e := range objsOf(p["library"]) {
		if id := core.Str(e, "id"); eqOfLib(id) == "dumbbell" && !trained[id] {
			t.Fatalf("a dumbbell lift offered: %s", id)
		}
	}
	// Without the switch nothing changes.
	delete(S, "dumbbells")
	plain := buildOK(t, S, Options{Kind: "create"})
	eq(t, at(t, plain, "coachProfile", "equipment"), []string{"dumbbell", "barbell"})
	absent(t, plain, "noDumbbells")
}
