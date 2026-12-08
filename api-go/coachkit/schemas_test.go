// The schemas are the contract a schema-constrained decoder is built from, so what they say has
// to be something a decoder can actually produce. `week: { type: 'object' }` with no properties
// was not: under strict JSON Schema (and under the grammar sampling a local endpoint does) the
// only value it admits is `{}`, so a model asked for a three-day plan answered with an empty week
// every time. Ported from api/test/coach-schemas.test.js and prompt-split.test.js; the cases that
// need strictSchema/geminiSchema (adapters) or validatePlan are other units'.
package coachkit

import (
	"regexp"
	"sort"
	"testing"

	"app/core"
)

var days = []string{"0", "1", "2", "3", "4", "5", "6"}

func sortedKeys(o core.Obj) []string {
	out := make([]string, 0, len(o))
	for k := range o {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func sortedStrings(a core.Arr) []string {
	out := make([]string, 0, len(a))
	for _, v := range a {
		out = append(out, core.Text(v))
	}
	sort.Strings(out)
	return out
}

func TestTheCreateSchemaSpellsOutAllSevenWeekdays(t *testing.T) {
	week := core.Sub(core.Sub(CreateSchema, "properties"), "week")
	eq(t, core.Str(week, "type"), "object", "an object")
	eq(t, sortedKeys(core.Sub(week, "properties")), days, "every day declared")
	for _, d := range days {
		eq(t, core.Sub(week, "properties")[d], core.Obj{"type": "string"}, "one routine id per day")
	}
	// All seven required: a strict decoder then cannot answer `{}`.
	eq(t, sortedStrings(core.List(week, "required")), days, "all required")
	eq(t, week["additionalProperties"], false, "the day keys are data, no eighth key")
}

func TestEveryTaskHasAFlatSchema(t *testing.T) {
	flat := regexp.MustCompile(`\$ref|anyOf|oneOf|allOf`)
	for _, task := range []string{"review", "create", "refine", "debrief"} {
		text, err := core.Marshal(Schemas()[task])
		if err != nil {
			t.Fatalf("%s: %v", task, err)
		}
		truth(t, len(text) > 50, task)
		truth(t, !flat.Match(text), task+" has no $ref or a *Of union")
	}
}

func TestTheCreateSchemaRequiresARoutineIDAndAWeek(t *testing.T) {
	// A schema handed to a grammar-constrained decoder is the only thing standing between a small
	// local model and an answer the validator can only reject: routines with no `id` and a week
	// naming what they put in `name` costs a job and a repair round to find out.
	items := core.Sub(core.Sub(core.Sub(CreateSchema, "properties"), "routines"), "items")
	eq(t, sortedStrings(core.List(items, "required")), []string{"ex", "id", "name"}, "id, name and ex")
	eq(t, sortedStrings(core.List(CreateSchema, "required")), []string{"coach_contract", "routines", "week"}, "week and routines")
	eq(t, Schemas()["refine"], CreateSchema, "refine reuses it, same guarantee")
}

func TestTheCreateSchemaCapsTheTwoArraysTheValidatorCaps(t *testing.T) {
	// validate.js slices at MAX_ROUTINES / MAX_EX_PER_ROUTINE; a model that never stops emitting
	// otherwise runs to the output limit first and the answer arrives truncated.
	routines := core.Sub(core.Sub(CreateSchema, "properties"), "routines")
	eq(t, core.Num(routines, "maxItems"), 7.0, "seven routines")
	ex := core.Sub(core.Sub(core.Sub(routines, "items"), "properties"), "ex")
	eq(t, core.Num(ex, "maxItems"), 20.0, "twenty exercises")
}

func TestTheOtherAnswerShapesSayWhatTheyRead(t *testing.T) {
	eq(t, sortedStrings(core.List(DebriefSchema, "required")), []string{"coach_contract", "score", "summary"}, "debrief")
	eq(t, sortedStrings(core.List(AskSchema, "required")), []string{"answer", "coach_contract"}, "ask")
	eq(t, sortedStrings(core.List(AdaptSchema, "required")), []string{"coach_contract"}, "adapt")
	eq(t, core.Num(core.Sub(core.Sub(AskSchema, "properties"), "actions"), "maxItems"), 8.0, "eight actions")
}
