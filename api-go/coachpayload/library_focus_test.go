package coachpayload

import (
	"testing"

	"app/coachlib"
	"app/core"
)

// #829: a review asked for "more core work" could only pick from the same four ab exercises, and
// a plan that pinned most of the review's 60 candidates left nothing new to swap in.

const focusH = "hhhhhhhhhhhhhhhh"

func waistOf(lib []core.Obj) []core.Obj {
	out := []core.Obj{}
	for _, e := range lib {
		if core.Str(e, "bp") == "waist" {
			out = append(out, e)
		}
	}
	return out
}

func TestAReviewNoteAskingForCoreWorkGetsARealChoice(t *testing.T) {
	S := sampleState(nil)
	plain := objsOf(buildOK(t, S, Options{Kind: "review"})["library"])
	coreLib := objsOf(buildOK(t, S, Options{Kind: "review", Note: "Add more core work please"})["library"])
	if n := len(waistOf(coreLib)); n < 10 {
		t.Fatalf("only %d core exercises", n)
	}
	if len(waistOf(coreLib)) <= len(waistOf(plain))*2 {
		t.Fatalf("%d vs %d", len(waistOf(coreLib)), len(waistOf(plain)))
	}
	if len(coreLib) > 60+ReviewFresh {
		t.Fatalf("the size budget holds: %d", len(coreLib))
	}
	// Deterministic: the same note gives the same slice.
	again := objsOf(buildOK(t, S, Options{Kind: "review", Note: "Add more core work please"})["library"])
	ids, ids2 := []string{}, []string{}
	for _, e := range coreLib {
		ids = append(ids, core.Str(e, "id"))
	}
	for _, e := range again {
		ids2 = append(ids2, core.Str(e, "id"))
	}
	eq(t, ids, ids2)
}

func TestTheProfileGoalCountsAsAFocusToo(t *testing.T) {
	S := sampleState(nil)
	obj(S["coach"])["profile"] = core.Obj{"goal": "abs", "equipment": core.Arr{}}
	lib := objsOf(buildOK(t, S, Options{Kind: "review"})["library"])
	if n := len(waistOf(lib)); n < 10 {
		t.Fatalf("only %d core exercises", n)
	}
}

func TestALaneIsSpreadOverItsExercises(t *testing.T) {
	ids := []string{}
	for _, e := range coachlib.LibrarySlice(core.Obj{}, nil, coachlib.SliceOptions{Max: 60, Focus: []string{"core"}}) {
		if core.Str(e, "bp") == "waist" {
			ids = append(ids, core.Str(e, "id"))
		}
	}
	prefix := []string{}
	for i := range coachlib.Library {
		e := &coachlib.Library[i]
		if e.BP == "waist" && len(prefix) < len(ids) {
			prefix = append(prefix, e.ID)
		}
	}
	if len(ids) == 0 {
		t.Fatal("no waist exercises")
	}
	if len(ids) == len(prefix) {
		same := true
		for i := range ids {
			if ids[i] != prefix[i] {
				same = false
				break
			}
		}
		if same {
			t.Fatal("the lane is its first few exercises, not spread over them")
		}
	}
	// ...and still from the well-known exercises first, not yoga or mobility.
	for _, id := range ids {
		if len(id) != 4 || !allDigits(id) {
			t.Fatalf("not a catalogue id: %s", id)
		}
	}
}

func TestAPlanThatPinsTheWholeBudgetStillLeavesRoomForAlternatives(t *testing.T) {
	S := sampleState(nil)
	lifts := core.Arr{}
	for i := range coachlib.Library {
		e := &coachlib.Library[i]
		if e.BP == "chest" && len(lifts) < 70 {
			lifts = append(lifts, core.Obj{"id": e.ID})
		}
	}
	S["routines"] = core.Arr{core.Obj{"id": "big", "name": "Everything", "ex": lifts}}
	lib := objsOf(buildOK(t, S, Options{Kind: "review", Note: "more core"})["library"])
	pinned := map[string]bool{}
	for _, e := range lifts {
		pinned[core.Str(obj(e), "id")] = true
	}
	fresh := []core.Obj{}
	for _, e := range lib {
		if !pinned[core.Str(e, "id")] {
			fresh = append(fresh, e)
		}
	}
	for _, e := range lifts {
		found := false
		for _, x := range lib {
			if core.Str(x, "id") == core.Str(obj(e), "id") {
				found = true
			}
		}
		if !found {
			t.Fatal("the plan is all there")
		}
	}
	if len(fresh) < ReviewFresh {
		t.Fatalf("%d alternatives", len(fresh))
	}
	if n := len(waistOf(fresh)); n < 6 {
		t.Fatalf("%d core alternatives", n)
	}
}
