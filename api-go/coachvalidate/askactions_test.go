package coachvalidate

// What the Coach may do from the chat (core/ask-actions.js), ported from api/test/ask-actions.test.js
// and the validateAsk cases of api/test/coach-ask.test.js: each action checked, and the plan-shaped
// ones turned into the proposal they are, through the plan and review validators.

import (
	"testing"

	"app/coachlib"
	"app/core"
)

func askPayload(t *testing.T) core.Obj {
	plan := j(t, `{"routines":[{"id":"r1","name":"Legs","ex":[{"id":"0043","sets":3,"reps":8},{"id":"0085","sets":3,"reps":8}]}],"week":{"1":"r1"}}`)
	return core.Obj{
		"plan":           plan,
		"library":        core.Arr{},
		"routineLibrary": core.Arr{coachlib.CompactEntry(coachlib.BuiltinIndex()[4])},
	}
}

func ask(t *testing.T, actions core.Arr, ctx *Ctx) core.Obj {
	return ValidateAsk(core.Obj{"coach_contract": float64(1), "answer": "Here you go.", "actions": actions}, askPayload(t), ctx)
}

func act(fields core.Obj) core.Obj { return fields }

func TestThreeBodyweightRoutinesBecomeOneCreatedPlan(t *testing.T) {
	items := func(ids ...string) core.Arr {
		out := core.Arr{}
		for _, id := range ids {
			out = append(out, core.Obj{"id": id, "sets": float64(3), "reps": float64(10)})
		}
		return out
	}
	r := ask(t, core.Arr{
		act(core.Obj{"type": "routine", "name": "Full body A", "items": items("0662", "1197", "3381"), "why": "push, legs, pull"}),
		act(core.Obj{"type": "routine", "name": "Full body B", "items": items("2921", "0781", "0815")}),
		act(core.Obj{"type": "routine", "name": "Full body C", "items": core.Arr{
			core.Obj{"id": "0463", "sets": float64(3), "sec": float64(40)},
			core.Obj{"id": float64(662), "sets": float64(3), "reps": float64(12)},
		}}),
		act(core.Obj{"type": "schedule", "day": float64(1), "name": "Full body A"}),
		act(core.Obj{"type": "schedule", "day": float64(3), "name": "full body b"}),
		act(core.Obj{"type": "schedule", "day": float64(5), "name": "Full body C"}),
	}, nil)
	if !okOf(r) || core.Str(r, "kind") != "create" {
		t.Fatalf("got %v", r)
	}
	bundle := core.Sub(core.Sub(r, "proposal"), "bundle")
	names := []string{}
	for _, rt := range core.Records(core.List(bundle, "routines")) {
		names = append(names, core.Str(rt, "name"))
	}
	if jsonOf(names) != jsonOf([]string{"Full body A", "Full body B", "Full body C"}) {
		t.Fatalf("names: %v", names)
	}
	if jsonOf(bundle["week"]) != jsonOf(core.Obj{"1": "r0", "3": "r1", "5": "r2"}) {
		t.Fatalf("week: %v", bundle["week"])
	}
	routines := core.Records(core.List(bundle, "routines"))
	third := core.Records(core.List(routines[2], "ex"))
	if third[0]["mode"] != "time" {
		t.Fatalf("a timed item lost its mode: %v", third[0])
	}
	if third[1]["id"] != "0662" {
		t.Fatalf("a numeric id is not read as the padded one: %v", third[1])
	}
	if core.Str(core.Sub(r, "proposal"), "summary") != "Here you go." {
		t.Fatalf("summary: %v", core.Sub(r, "proposal"))
	}
}

func TestRoutineNamingABadExerciseGoesBackForRepair(t *testing.T) {
	bad := ask(t, core.Arr{act(core.Obj{"type": "routine", "name": "X", "items": core.Arr{core.Obj{"id": "abcd", "sets": float64(3), "reps": float64(10)}}})}, nil)
	if okOf(bad) || !hasErr(bad, "not in the exercise library") {
		t.Fatalf("got %v", bad)
	}
	barbell := ask(t, core.Arr{act(core.Obj{"type": "routine", "name": "X", "items": core.Arr{core.Obj{"id": "0043", "sets": float64(3), "reps": float64(5)}}})},
		&Ctx{Equipment: []string{"body weight"}})
	if okOf(barbell) || !hasErr(barbell, "equipment") {
		t.Fatalf("got %v", barbell)
	}
	if okOf(ask(t, core.Arr{act(core.Obj{"type": "routine", "name": "X", "items": core.Arr{}})}, nil)) {
		t.Fatal("a routine with no items passed")
	}
	if okOf(ask(t, core.Arr{act(core.Obj{"type": "launch-rockets"})}, nil)) {
		t.Fatal("an invented action type passed")
	}
	if okOf(ask(t, core.Arr{
		act(core.Obj{"type": "schedule", "day": float64(2), "name": "Nope"}),
		act(core.Obj{"type": "routine", "name": "A", "items": core.Arr{core.Obj{"id": "0662"}}}),
	}, nil)) {
		t.Fatal("a schedule naming no routine action passed")
	}
}

func TestSwapTargetScheduleBecomeAReview(t *testing.T) {
	r := ask(t, core.Arr{
		act(core.Obj{"type": "swap", "routineId": "r1", "exId": "0085", "to": "0739", "why": "knee-friendlier"}),
		act(core.Obj{"type": "target", "routineId": "r1", "exId": "0043", "sets": float64(4), "reps": float64(6)}),
		act(core.Obj{"type": "schedule", "day": float64(4), "routineId": "r1"}),
	}, nil)
	if !okOf(r) || core.Str(r, "kind") != "review" {
		t.Fatalf("got %v", r)
	}
	changes := core.Records(core.List(core.Sub(r, "proposal"), "changes"))
	types := []string{}
	for _, c := range changes {
		types = append(types, core.Str(c, "type"))
	}
	if jsonOf(types) != jsonOf([]string{"swap-exercise", "sets", "reps", "week"}) {
		t.Fatalf("types: %v", types)
	}
	if changes[0]["before"] != nil {
		t.Fatalf("a swap has no scalar before: %v", changes[0]["before"])
	}
	if changes[1]["before"] != float64(3) {
		t.Fatalf("before must be read off the plan: %v", changes[1]["before"])
	}
	if okOf(ask(t, core.Arr{act(core.Obj{"type": "swap", "routineId": "nope", "exId": "0085", "to": "0739"})}, nil)) {
		t.Fatal("a swap in an unknown routine passed")
	}
	if okOf(ask(t, core.Arr{act(core.Obj{"type": "target", "routineId": "r1", "exId": "0043"})}, nil)) {
		t.Fatal("a target with no values passed")
	}
	// Asking for what the plan already says is an answer, not a proposal.
	same := ask(t, core.Arr{act(core.Obj{"type": "target", "routineId": "r1", "exId": "0043", "sets": float64(3)})}, nil)
	if !okOf(same) {
		t.Fatalf("got %v", same)
	}
	if _, has := same["kind"]; has {
		t.Fatalf("a no-op must not be a proposal: %v", same)
	}
}

func TestTheCards(t *testing.T) {
	r := ask(t, core.Arr{
		act(core.Obj{"type": "workout", "name": "Quick one", "items": core.Arr{core.Obj{"id": "0662", "sets": float64(2), "reps": float64(15)}}}),
		act(core.Obj{"type": "start", "routineId": "r1"}),
		act(core.Obj{"type": "note", "text": "Left knee is sensitive on deep squats."}),
		act(core.Obj{"type": "exercise", "name": "Towel row", "bp": "back"}),
		act(core.Obj{"type": "show", "exId": "0043"}),
		act(core.Obj{"type": "show", "exId": "0043"}),
		act(core.Obj{"type": "import", "libraryId": "starter/home-bw"}),
	}, nil)
	if !okOf(r) {
		t.Fatalf("got %v", r)
	}
	if _, has := r["kind"]; has {
		t.Fatalf("a card answer is still kind ask: %v", r)
	}
	actions := core.Records(core.List(core.Sub(r, "proposal"), "actions"))
	types := []string{}
	for _, a := range actions {
		types = append(types, core.Str(a, "type"))
	}
	if jsonOf(types) != jsonOf([]string{"workout", "start", "note", "exercise", "show", "import"}) {
		t.Fatalf("types: %v", types)
	}
	if core.Str(actions[4], "name") == "" {
		t.Fatal("the exercise card carries no name")
	}
	if core.Str(actions[5], "title") != "Bodyweight at home" {
		t.Fatalf("import title: %v", actions[5])
	}
	if okOf(ask(t, core.Arr{act(core.Obj{"type": "start", "routineId": "zzz"})}, nil)) {
		t.Fatal("start on an unknown routine passed")
	}
	if okOf(ask(t, core.Arr{act(core.Obj{"type": "import", "libraryId": "community/not-offered"})}, nil)) {
		t.Fatal("an import not in the payload passed")
	}
	if okOf(ask(t, core.Arr{act(core.Obj{"type": "show", "exId": "99999"})}, nil)) {
		t.Fatal("a show for an unknown exercise passed")
	}
}

// coach-ask.test.js: one answer, no changes.
func TestValidateAskOneAnswerNoChanges(t *testing.T) {
	r := ValidateAsk(core.Obj{"coach_contract": float64(1), "answer": "  Due minuti.  "}, nil, nil)
	if !okOf(r) || jsonOf(r) != jsonOf(core.Obj{"ok": true, "proposal": core.Obj{"answer": "Due minuti."}}) {
		t.Fatalf("got %v", r)
	}
	if okOf(ValidateAsk(core.Obj{"coach_contract": float64(1), "answer": ""}, nil, nil)) {
		t.Fatal("an empty answer passed")
	}
	if okOf(ValidateAsk(core.Obj{"coach_contract": float64(1), "answer": "ok", "changes": core.Arr{core.Obj{"type": "sets"}}}, nil, nil)) {
		t.Fatal("an answer carrying changes passed")
	}
}
