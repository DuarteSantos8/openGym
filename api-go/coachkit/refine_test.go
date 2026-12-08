// #471: a revision that came back as a review-style change list.
//
// With a plan proposal pending, the chat sends every message as a refine, and the plan validator
// only knows complete plans. A model that does not enforce the JSON schema answered "swap the
// leverage machine" with one swap-exercise against the plan the person trains today, and the job
// failed as "the Coach answered with something the app couldn't use". Ported from
// api/test/refine-change-list.test.js; the three cases that drive pipeline.js and validatePlan
// belong to those units.
package coachkit

import (
	"strings"
	"testing"

	"app/core"
)

// The answer from the issue, verbatim.
const issueAnswer = `{
  "coach_contract": 1,
  "nochange": false,
  "summary": "Your note says you do not have a leverage machine, and the Monday routine in your weekly schedule includes a lever triceps dip, so I propose swapping it for a cable exercise you have available.",
  "evidence": { "from": "2026-07-20", "to": "2026-09-24", "sessions": 23 },
  "changes": [{
    "id": "c1", "type": "swap-exercise",
    "target": { "routineId": "mumgkckgrla1g", "exId": "0591" },
    "before": "0591", "after": { "id": "0194" },
    "why": "You said you do not have a leverage machine, and the Monday routine assigned in your week includes a lever overhand triceps dip."
  }],
  "notes": []
}`

// The proposal they are questioning, which still has the lever dip in it.
const previousPlan = `{
  "opengym_plan": 1, "name": "Upper / lower", "summary": "Two days.", "basedOn": "your last 12 weeks",
  "week": { "1": "r1", "4": "r2" },
  "routines": [
    { "id": "r1", "name": "Upper", "emoji": "arm", "ex": [
      { "id": "0025", "sets": 4, "mode": "reps", "reps": 6 },
      { "id": "0591", "sets": 3, "mode": "reps", "reps": 12, "why": "triceps" }
    ] },
    { "id": "r2", "name": "Lower", "emoji": "legs", "ex": [{ "id": "0043", "sets": 4, "mode": "reps", "reps": 8 }] }
  ],
  "customEx": []
}`

func TestTheChangeListRevisesThePendingPlan(t *testing.T) {
	plan := obj(t, previousPlan)
	out := ChangesOntoPlan(plan, obj(t, issueAnswer))
	if out == nil {
		t.Fatal("the change list should have been placed onto the plan")
	}
	routines := core.List(out, "routines")
	eq(t, len(routines), 2, "both routines")
	ex := core.List(routines[0].(core.Obj), "ex")
	eq(t, len(ex), 2, "two exercises")
	// Swapped in place, the old prescription kept, the model's reason on it.
	eq(t, core.Str(ex[1].(core.Obj), "id"), "0194", "the new exercise")
	eq(t, core.Num(ex[1].(core.Obj), "sets"), 3.0, "the old set count kept")
	eq(t, core.Num(ex[1].(core.Obj), "reps"), 12.0, "the old rep target kept")
	truth(t, strings.Contains(core.Str(ex[1].(core.Obj), "why"), "leverage machine"), "the model's reason")
	// Everything they did not question stays as it was.
	eq(t, core.Sub(out, "week"), core.Obj{"1": "r1", "4": "r2"}, "the week")
	eq(t, core.List(routines[1].(core.Obj), "ex")[0].(core.Obj)["id"], "0043", "the other routine")
	truth(t, strings.Contains(core.Str(out, "summary"), "leverage machine"), "the summary")
}

func TestOnlyExerciseLevelChangesArePlaced(t *testing.T) {
	plan := obj(t, previousPlan)
	truth(t, IsChangeList(obj(t, issueAnswer)), "a change list")
	truth(t, !IsChangeList(obj(t, `{"routines":[{}],"changes":[{}]}`)), "a plan with an empty routine is not one")
	truth(t, !IsChangeList(obj(t, `{"changes":[]}`)), "no changes, no list")

	week := `{"coach_contract":1,"changes":[{"id":"c1","type":"week","target":{"weekday":2},"after":"r1","why":"x"}]}`
	if out := ChangesOntoPlan(plan, obj(t, week)); out != nil {
		t.Fatalf("a week move is not placed, got %v", out)
	}

	badSets := `{"coach_contract":1,"changes":[{"id":"c1","type":"sets","target":{"routineId":"r1","exId":"0025"},"after":"5 sets","why":"x"}]}`
	if out := ChangesOntoPlan(plan, obj(t, badSets)); out != nil {
		t.Fatalf("a wrong value kind is refused, got %v", out)
	}

	sets := `{"coach_contract":1,"changes":[{"id":"c1","type":"sets","target":{"routineId":"r1","exId":"0025"},"after":5,"why":"x"}]}`
	placed := ChangesOntoPlan(plan, obj(t, sets))
	first := core.List(core.List(placed, "routines")[0].(core.Obj), "ex")[0].(core.Obj)
	eq(t, core.Num(first, "sets"), 5.0, "the set count")
	// The plan being revised is copied, never edited.
	untouched := core.List(core.List(plan, "routines")[0].(core.Obj), "ex")[0].(core.Obj)
	eq(t, core.Num(untouched, "sets"), 4.0, "the previous plan is untouched")
}

func TestAddRemoveAndTheRoutineFoundByItsExercise(t *testing.T) {
	plan := obj(t, previousPlan)
	// The model read the routine id off the plan they train today; the proposed routine is the one
	// that holds the exercise being changed.
	changes := `{"coach_contract":1,"changes":[
    {"id":"c1","type":"sets","target":{"routineId":"mumgkckgrla1g","exId":"0591"},"after":5,"why":"x"},
    {"id":"c2","type":"add-exercise","target":{"routineId":"r1"},"after":{"id":"0194","position":1,"reps":10},"why":"added"},
    {"id":"c3","type":"remove-exercise","target":{"routineId":"r1","exId":"0025"},"after":null,"why":"x"}
  ]}`
	out := ChangesOntoPlan(plan, obj(t, changes))
	if out == nil {
		t.Fatal("all three changes can be placed")
	}
	ex := core.List(core.List(out, "routines")[0].(core.Obj), "ex")
	eq(t, len(ex), 2, "one added, one removed")
	eq(t, core.Str(ex[0].(core.Obj), "id"), "0194", "inserted where it said, the first one removed")
	eq(t, core.Num(ex[0].(core.Obj), "sets"), 3.0, "the default set count")
	eq(t, core.Str(ex[0].(core.Obj), "why"), "added", "the change's reason")
	eq(t, core.Str(ex[1].(core.Obj), "id"), "0591", "the one left")
}

func TestTheRefineRulesCarryThePlanFormatAndSayAChangeListIsNotAnAnswer(t *testing.T) {
	parts := BuildPromptParts("create", obj(t, `{"coach_contract":1,"refine":{"text":"swap the dip"}}`), nil)
	eq(t, parts.Task, "refine", "the refine task")
	for _, want := range []string{`"opengym_plan": 1`, "Never answer with a list of `changes`", "`plan` is what they train today"} {
		truth(t, strings.Contains(parts.System, want), want)
	}
}
