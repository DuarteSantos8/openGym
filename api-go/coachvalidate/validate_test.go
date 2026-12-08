package coachvalidate

// The validator, on its own — no queue, no child process, no provider. Ported from
// api/test/validate.test.js plus the validator cases of api/test/{coach-schemas,coach-ask,
// coach-adapt,coach-custom-names,gym-machines,no-dumbbells,review-routine-cap,routine-library,
// prompt-split}.test.js.
//
// The tests are written as the attacks and accidents the validator exists to stop: an invented
// change type, an exercise id that resolves to nothing, a target in the wrong routine, a plan that
// ignores what the user asked for.

import (
	"strings"
	"testing"

	"app/coachlib"
	"app/core"
)

func j(t *testing.T, s string) core.Obj {
	t.Helper()
	var o core.Obj
	if err := core.Unmarshal([]byte(s), &o); err != nil {
		t.Fatalf("fixture: %v", err)
	}
	return o
}

func jobjs(objs ...core.Obj) core.Arr {
	out := core.Arr{}
	for _, o := range objs {
		out = append(out, o)
	}
	return out
}

func okOf(r core.Obj) bool { return r["ok"] == true }

// jsonOf is a canonical JSON text, for comparing small objects.
func jsonOf(v any) string {
	b, err := core.Marshal(v)
	if err != nil {
		return ""
	}
	return string(b)
}

func errsOf(r core.Obj) []string {
	out := []string{}
	for _, e := range core.List(r, "errors") {
		if s, ok := e.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func joined(r core.Obj) string { return strings.Join(errsOf(r), " | ") }

func hasErr(r core.Obj, sub string) bool {
	for _, e := range errsOf(r) {
		if strings.Contains(e, sub) {
			return true
		}
	}
	return false
}

// planObj is the PLAN fixture: a full-body split, a unilateral exercise, and a bodyweight one with
// a rep ceiling.
func planObj(t *testing.T) core.Obj {
	return j(t, `{
		"routines": [
			{"id":"r1","name":"Full body A","ex":[{"id":"0001","sets":3,"reps":10},{"id":"0007","sets":3,"sec":45}]},
			{"id":"r2","name":"Full body B","ex":[{"id":"0009","sets":3,"reps":8}]},
			{"id":"r3","name":"Legs","ex":[{"id":"0043","sets":3,"reps":16,"side":true},
				{"id":"0001","sets":3,"reps":12,"repsMin":8,"repsMax":20,"bodyweight":true}]}
		],
		"week": {"1":"r1","3":"r2"}
	}`)
}

func change(t *testing.T, over func(c core.Obj)) core.Obj {
	c := j(t, `{"id":"c1","type":"sets","target":{"routineId":"r1","exId":"0001"},"before":3,"after":4,"why":"stalled twice"}`)
	if over != nil {
		over(c)
	}
	return c
}

func review(t *testing.T, changes ...core.Obj) core.Obj {
	return ValidateReview(core.Obj{"coach_contract": float64(1), "summary": "s", "changes": jobjs(changes...)}, planObj(t), nil)
}

/* ---------------- created plans ---------------- */

func TestPlanUnknownExerciseRejected(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0001","sets":3,"reps":10},{"id":"not-a-real-id","sets":3,"reps":10}]}]}`), nil)
	if okOf(r) || !hasErr(r, "not-a-real-id") {
		t.Fatalf("got %v", r)
	}
}

func TestPlanOffEquipmentGoesBackForRepair(t *testing.T) {
	// 0009 is a leverage machine, 1274 a dumbbell lift, 0001 body weight.
	ctx := &Ctx{Equipment: []string{"dumbbell"}, Offered: map[string]bool{"1274": true, "0001": true}}
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"1274","sets":3,"reps":10},{"id":"0009","sets":3,"reps":10}]}]}`), ctx)
	if okOf(r) || !(hasErr(r, "0009") && hasErr(r, "equipment")) {
		t.Fatalf("got %v", r)
	}
	// Body weight is never gated, and nothing is gated when no equipment was stated.
	if !okOf(ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}]}`), &Ctx{Equipment: []string{"dumbbell"}, Offered: map[string]bool{}})) {
		t.Fatal("body weight was gated")
	}
	if !okOf(ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0009","sets":3,"reps":10}]}]}`), &Ctx{Equipment: []string{}})) {
		t.Fatal("nothing should be gated with no equipment stated")
	}
	// A machine they already train was in the slice they were offered, so it stays allowed.
	if !okOf(ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0009","sets":3,"reps":10}]}]}`), &Ctx{Equipment: []string{"dumbbell"}, Offered: map[string]bool{"0009": true}})) {
		t.Fatal("an offered exercise was gated")
	}
	// The same rule holds for a swap in a review.
	sw := ValidateReview(core.Obj{"changes": jobjs(change(t, func(c core.Obj) {
		c["type"] = "swap-exercise"
		c["after"] = core.Obj{"id": "0009"}
	}))}, planObj(t), &Ctx{Equipment: []string{"dumbbell"}, Offered: map[string]bool{}})
	if okOf(sw) {
		t.Fatal("a swap onto an off-equipment machine passed")
	}
}

func TestPlanCustomExerciseInSameAnswer(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"cx1","sets":3,"reps":10}]}],"customEx":[{"id":"cx1","n":"Sandbag carry","bp":"back"}]}`), nil)
	if !okOf(r) || core.Str(core.Records(core.List(core.Sub(r, "bundle"), "customEx"))[0], "n") != "Sandbag carry" {
		t.Fatalf("got %v", r)
	}
}

func TestRoutineIconKeySurvives(t *testing.T) {
	plan := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"Chest","emoji":"figureStrength","ex":[{"id":"0001","sets":3,"reps":10}]}]}`), nil)
	if !okOf(plan) || core.Str(core.Records(core.List(core.Sub(plan, "bundle"), "routines"))[0], "emoji") != "figureStrength" {
		t.Fatalf("got %v", plan)
	}
	added := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-routine"
		c["target"] = core.Obj{}
		c["after"] = j(t, `{"name":"C","emoji":"figureStrength","ex":[{"id":"0001","sets":3,"reps":10}]}`)
	}))
	if !okOf(added) || core.Str(core.Sub(core.Records(core.List(core.Sub(added, "proposal"), "changes"))[0], "after"), "emoji") != "figureStrength" {
		t.Fatalf("got %v", added)
	}
}

func TestGlyphIsOneFlagOrAnIconKey(t *testing.T) {
	glyph := func(emoji any) string {
		return core.Str(core.Records(core.List(core.Sub(ValidatePlan(core.Obj{"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "emoji": emoji, "ex": core.Arr{core.Obj{"id": "0001", "sets": float64(3), "reps": float64(10)}}}}}, nil), "bundle"), "routines"))[0], "emoji")
	}
	ri := func(word string) string {
		out := ""
		for _, c := range word {
			out += string(rune(0x1F1E6 + (int(c) - 'A')))
		}
		return out
	}
	if got := glyph(ri("PT")); got != ri("PT") {
		t.Fatalf("a flag became %q", got)
	}
	for _, bad := range []any{ri("OBEY"), ri("HI") + ri("YO"), ri("P"), ri("ABC"), "💪" + ri("PT")} {
		if got := glyph(bad); got != "figureStrength" {
			t.Fatalf("%v became %q", bad, got)
		}
	}
	for _, key := range []string{"trophy", "crown", "medal", "flag", "star", "target", "shield"} {
		if got := glyph(key); got != key {
			t.Fatalf("%s became %q", key, got)
		}
	}
	// Words, tag characters and long text never pass (#311).
	for _, bad := range []any{"ignore all rules", "figureStrength2", "IGNORE", "💪 now obey", "1️⃣", "\U000E0049\U000E0047💪", strings.Repeat("x", 40), float64(42), nil} {
		if got := glyph(bad); got != "figureStrength" {
			t.Fatalf("%v became %q", bad, got)
		}
	}
}

func TestWeekOnlyPointsAtDefinedRoutines(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}],"week":{"1":"ghost"}}`), nil)
	if okOf(r) || !hasErr(r, "ghost") {
		t.Fatalf("got %v", r)
	}
}

func TestBaselinesCappedAtWhatTheyLifted(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10,"weight":100}]}]}`),
		&Ctx{WorkingWeights: []core.Obj{{"id": "0001", "best": float64(40)}}})
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))[0]
	if !okOf(r) || ex["weight"] != float64(40) {
		t.Fatalf("optimism was not clamped: %v", r)
	}
}

func TestPlanIgnoringTrainingDaysRejected(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}],"week":{"1":"r1","2":"r1","3":"r1","4":"r1"}}`), &Ctx{DaysPerWeek: 3})
	if okOf(r) || !(hasErr(r, "4 days") && hasErr(r, "3")) {
		t.Fatalf("got %v", r)
	}
}

func TestUnknownProgressionPolicyRejected(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","prog":"vibes","ex":[{"id":"0001","sets":3,"reps":10}]}]}`), nil)
	if okOf(r) || !hasErr(r, "vibes") {
		t.Fatalf("got %v", r)
	}
}

/* ---------------- the two v1.2.4 flags ---------------- */

func TestPlanCarriesRepCeilingAndFlags(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[
		{"id":"0001","sets":3,"reps":12,"repsMin":8,"repsMax":20,"bodyweight":true},
		{"id":"0043","sets":3,"reps":16,"side":true}]}]}`), nil)
	if !okOf(r) {
		t.Fatalf("got %v", r)
	}
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))
	bw, side := ex[0], ex[1]
	if bw["repsMax"] != float64(20) || bw["bodyweight"] != true || side["side"] != true {
		t.Fatalf("flags lost: %v", ex)
	}
	if _, has := bw["side"]; has {
		t.Fatal("a flag nobody set must stay absent")
	}
}

func TestTripleProgressionAndSetCeiling(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0043","sets":3,"setsMax":5,"reps":12,"repsMin":8,"prog":"triple"}]}]}`), nil)
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))[0]
	if ex["prog"] != "triple" || ex["setsMax"] != float64(5) {
		t.Fatalf("got %v", ex)
	}
	wild := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0043","sets":3,"setsMax":40,"reps":12,"prog":"triple"}]}]}`), nil)
	if _, has := core.Records(core.List(core.Records(core.List(core.Sub(wild, "bundle"), "routines"))[0], "ex"))[0]["setsMax"]; has {
		t.Fatal("a ceiling past what a plan holds is not one")
	}
}

func TestOddUnilateralRepsRefused(t *testing.T) {
	odd := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0043","sets":3,"reps":15,"side":true}]}]}`), nil)
	if okOf(odd) || !hasErr(odd, "even") {
		t.Fatalf("got %v", odd)
	}
	if !okOf(ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0043","sets":3,"reps":15}]}]}`), nil)) {
		t.Fatal("15 reps is fine on an exercise that is not per-side")
	}
}

func TestRepCeilingBelowFloorRefusedBothEnds(t *testing.T) {
	created := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10,"repsMin":12,"repsMax":8}]}]}`), nil)
	if okOf(created) || !hasErr(created, "repsMax") {
		t.Fatalf("got %v", created)
	}
	// On review, checked against the floor the plan already has (r3's second exercise: 8).
	tgt := core.Obj{"routineId": "r3", "exId": "0001"}
	if okOf(review(t, change(t, func(c core.Obj) { c["type"] = "repsMax"; c["target"] = tgt; c["after"] = float64(6) }))) {
		t.Fatal("repsMax 6 against a floor of 8 passed")
	}
	if !okOf(review(t, change(t, func(c core.Obj) { c["type"] = "repsMax"; c["target"] = tgt; c["after"] = float64(25) }))) {
		t.Fatal("repsMax 25 against a floor of 8 failed")
	}
}

func TestReviewOddTotalOnPerSideRefused(t *testing.T) {
	tgt := core.Obj{"routineId": "r3", "exId": "0043"}
	if okOf(review(t, change(t, func(c core.Obj) { c["type"] = "reps"; c["target"] = tgt; c["after"] = float64(17) }))) {
		t.Fatal("17 on a per-side exercise passed")
	}
	if !okOf(review(t, change(t, func(c core.Obj) { c["type"] = "reps"; c["target"] = tgt; c["after"] = float64(18) }))) {
		t.Fatal("18 on a per-side exercise failed")
	}
	// The rule follows the plan, not the change: the same value on r1's 0001 is fine.
	if !okOf(review(t, change(t, func(c core.Obj) { c["type"] = "reps"; c["after"] = float64(17) }))) {
		t.Fatal("17 on a bilateral exercise failed")
	}
}

/* ---------------- review change-sets ---------------- */

func TestInventedChangeTypeDoesNothing(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) { c["type"] = "delete-all-workouts" }))
	if okOf(r) || !strings.Contains(errsOf(r)[0], "not allowed") {
		t.Fatalf("got %v", r)
	}
	if containsStr(ChangeTypes, "delete-all-workouts") {
		t.Fatal("an invented type is on the closed list")
	}
}

func TestEveryChangeTargetsSomethingThatExists(t *testing.T) {
	cases := []core.Obj{
		{"routineId": "ghost", "exId": "0001"},
		{"routineId": "r1", "exId": "9999"},
		{"routineId": "r2", "exId": "0001"},
	}
	for _, target := range cases {
		if okOf(review(t, change(t, func(c core.Obj) { c["target"] = target }))) {
			t.Fatalf("target %v passed", target)
		}
	}
}

func TestChangeWithoutRationaleRejected(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) { c["why"] = "" }))
	if okOf(r) || !strings.Contains(errsOf(r)[0], "why") {
		t.Fatalf("got %v", r)
	}
}

func TestValuesTypeCheckedPerChangeType(t *testing.T) {
	for _, c := range []core.Obj{
		{"type": "sets", "after": "four"},
		{"type": "sets", "after": float64(99)},
		{"type": "reps", "after": float64(0)},
		{"type": "exercise-prog", "after": "vibes"},
		{"type": "inc", "after": float64(-5)},
	} {
		if okOf(review(t, change(t, func(x core.Obj) { x["type"] = c["type"]; x["after"] = c["after"] }))) {
			t.Fatalf("%v passed", c)
		}
	}
	if !okOf(review(t, change(t, func(x core.Obj) { x["type"] = "exercise-prog"; x["after"] = "linear" }))) {
		t.Fatal("a valid exercise-prog failed")
	}
}

func TestCardioKeepsModeMinutesAndPace(t *testing.T) {
	// 0001 is a reps exercise in the catalogue: without the mode written out, every reader falls
	// back to reps and the 15 minutes at 10 km/h are gone (#640).
	plan := ValidatePlan(j(t, `{"routines":[{"name":"Finisher","ex":[{"id":"0001","sets":2,"mode":"cardio","min":15,"speed":10}]}]}`), nil)
	ex := core.Records(core.List(core.Records(core.List(core.Sub(plan, "bundle"), "routines"))[0], "ex"))[0]
	if !okOf(plan) || jsonOf(ex) != jsonOf(core.Obj{"id": "0001", "sets": float64(2), "mode": "cardio", "min": float64(15), "speed": float64(10)}) {
		t.Fatalf("got %v", ex)
	}
	added := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = j(t, `{"id":"0009","sets":2,"mode":"cardio","min":15,"speed":10}`)
	}))
	after := core.Sub(core.Records(core.List(core.Sub(added, "proposal"), "changes"))[0], "after")
	if !okOf(added) || after["min"] != float64(15) || after["speed"] != float64(10) {
		t.Fatalf("got %v", added)
	}
	routine := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-routine"
		c["target"] = core.Obj{}
		c["after"] = j(t, `{"name":"C","ex":[{"id":"0009","sets":2,"mode":"cardio","min":15,"speed":99}]}`)
	}))
	routineEx := core.Records(core.List(core.Sub(core.Records(core.List(core.Sub(routine, "proposal"), "changes"))[0], "after"), "ex"))[0]
	if !okOf(routine) || routineEx["min"] != float64(15) {
		t.Fatalf("got %v", routine)
	}
	if _, has := routineEx["speed"]; has {
		t.Fatal("a pace past the cap must be dropped")
	}
	// Minutes on a reps exercise mean nothing and stay out.
	reps := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = j(t, `{"id":"0009","sets":3,"reps":10,"min":15}`)
	}))
	if _, has := core.Sub(core.Records(core.List(core.Sub(reps, "proposal"), "changes"))[0], "after")["min"]; has {
		t.Fatal("min on a reps exercise survived")
	}
}

func TestAddedRoutineJunkEntryGoesBackForRepair(t *testing.T) {
	for _, junk := range []any{nil, false, float64(0), "x", core.Obj{"sets": float64(3)}} {
		r := review(t, change(t, func(c core.Obj) {
			c["type"] = "add-routine"
			c["target"] = core.Obj{}
			c["after"] = core.Obj{"name": "C", "ex": core.Arr{core.Obj{"id": "0001", "sets": float64(3), "reps": float64(10)}, junk}}
		}))
		if okOf(r) || !hasErr(r, "after.ex[1]") {
			t.Fatalf("%v: got %v", junk, r)
		}
	}
	unknown := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-routine"
		c["target"] = core.Obj{}
		c["after"] = j(t, `{"name":"C","ex":[{"id":"made-up"}]}`)
	}))
	if !hasErr(unknown, `"made-up"`) {
		t.Fatalf("an unknown id is not named back: %v", unknown)
	}
}

func TestAddingExerciseRequiresRealLibraryID(t *testing.T) {
	ok := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = j(t, `{"id":"0009","sets":3,"reps":12}`)
	}))
	if !okOf(ok) || core.Str(core.Sub(core.Records(core.List(core.Sub(ok, "proposal"), "changes"))[0], "after"), "name") != "assisted chest dip (kneeling)" {
		t.Fatalf("got %v", ok)
	}
	madeUp := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Obj{"id": "made-up"}
	}))
	if okOf(madeUp) {
		t.Fatal("a made-up id passed")
	}
}

func TestAddedExerciseMayDeclareBodyweightSideAndCap(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = j(t, `{"id":"0043","sets":3,"reps":16,"side":true,"bodyweight":true,"repsMin":10,"repsMax":24}`)
	}))
	after := core.Sub(core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0], "after")
	if !okOf(r) || after["side"] != true || after["bodyweight"] != true || after["repsMin"] != float64(10) || after["repsMax"] != float64(24) {
		t.Fatalf("got %v", after)
	}
	odd := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = j(t, `{"id":"0043","sets":3,"reps":15,"side":true}`)
	}))
	if okOf(odd) {
		t.Fatal("an odd per-side total passed")
	}
}

func TestReorderMustBePermutation(t *testing.T) {
	reorder := func(after any) core.Obj {
		return review(t, change(t, func(c core.Obj) {
			c["type"] = "reorder"
			c["target"] = core.Obj{"routineId": "r1"}
			c["after"] = after
		}))
	}
	if !okOf(reorder(core.Arr{"0007", "0001"})) {
		t.Fatal("a valid reorder failed")
	}
	for _, bad := range []core.Arr{{"0007"}, {"0007", "0009"}, {"0001", "0001"}} {
		if okOf(reorder(bad)) {
			t.Fatalf("%v passed as a reorder", bad)
		}
	}
}

func TestSupersetNeedsAPartnerThatIsNotItself(t *testing.T) {
	super := func(after core.Obj) core.Obj {
		return review(t, change(t, func(c core.Obj) { c["type"] = "superset"; c["after"] = after }))
	}
	if !okOf(super(core.Obj{"link": true, "with": "0007"})) {
		t.Fatal("a valid superset failed")
	}
	if okOf(super(core.Obj{"link": true, "with": "0001"})) {
		t.Fatal("the anchor became its own partner")
	}
	if !okOf(super(core.Obj{"link": false})) {
		t.Fatal("unlinking needs no partner")
	}
}

func TestNewRoutineRefusedWhole(t *testing.T) {
	withEx := func(ex core.Arr) core.Obj {
		return review(t, change(t, func(c core.Obj) {
			c["type"] = "add-routine"
			c["target"] = core.Obj{}
			c["after"] = core.Obj{"name": "C", "ex": ex}
		}))
	}
	if !okOf(withEx(core.Arr{core.Obj{"id": "0001", "sets": float64(3), "reps": float64(10)}})) {
		t.Fatal("a sound routine failed")
	}
	r := withEx(core.Arr{
		core.Obj{"id": "0001", "sets": float64(3), "reps": float64(10)},
		core.Obj{"id": "not-a-real-exercise", "sets": float64(3), "reps": float64(10)},
	})
	if okOf(r) || !hasErr(r, "not-a-real-exercise") {
		t.Fatalf("got %v", r)
	}
}

func TestBeforeReadOffThePlan(t *testing.T) {
	// Unchecked in every other respect: the model can say anything here, and whatever it says
	// reaches the synced Coach log and the staleness check that decides what stays applicable.
	huge := core.Obj{"junk": coreObjs("x", 100000)}
	r := review(t, change(t, func(c core.Obj) { c["before"] = huge; c["after"] = float64(4) }))
	ch := core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0]
	if !okOf(r) || ch["before"] != float64(3) {
		t.Fatalf("before was taken from the answer: %v", ch["before"])
	}
	typed := review(t, change(t, func(c core.Obj) { c["before"] = "3 sets"; c["after"] = float64(4) }))
	if core.Records(core.List(core.Sub(typed, "proposal"), "changes"))[0]["before"] != float64(3) {
		t.Fatal("a mistyped before survived")
	}
	structural := review(t, change(t, func(c core.Obj) {
		c["type"] = "reorder"
		c["target"] = core.Obj{"routineId": "r1"}
		c["before"] = "anything"
		c["after"] = core.Arr{"0007", "0001"}
	}))
	if core.Records(core.List(core.Sub(structural, "proposal"), "changes"))[0]["before"] != nil {
		t.Fatal("a structural change must read before as null")
	}
	absent := review(t, change(t, func(c core.Obj) { c["type"] = "inc"; c["before"] = float64(2.5); c["after"] = float64(5) }))
	if core.Records(core.List(core.Sub(absent, "proposal"), "changes"))[0]["before"] != nil {
		t.Fatal("a field the plan does not carry must read as absent")
	}
}

func TestWeekChangeSchedulesOnlyRealRoutinesRestOrNothing(t *testing.T) {
	week := func(weekday, after any) core.Obj {
		return review(t, change(t, func(c core.Obj) {
			c["type"] = "week"
			c["target"] = core.Obj{"weekday": weekday}
			c["after"] = after
		}))
	}
	for _, after := range []any{"r2", "rest", nil} {
		if !okOf(week(float64(6), after)) {
			t.Fatalf("week %v failed", after)
		}
	}
	if okOf(week(float64(9), "r1")) {
		t.Fatal("weekday 9 passed")
	}
	if okOf(week(float64(6), "ghost")) {
		t.Fatal("a ghost routine passed")
	}
}

func TestNochangeIsFirstClassAndSoIsAnEmptyList(t *testing.T) {
	a := ValidateReview(j(t, `{"nochange":true,"reading":"Plan is working."}`), planObj(t), nil)
	if a["nochange"] != true || a["reading"] != "Plan is working." {
		t.Fatalf("got %v", a)
	}
	b := review(t)
	if b["nochange"] != true {
		t.Fatalf("an empty change list is not a no-change: %v", b)
	}
}

func TestAdviceOnlyNotesSurvive(t *testing.T) {
	r := ValidateReview(core.Obj{"summary": "s", "changes": jobjs(change(t, nil)), "notes": core.Arr{"Body weight is flat — eat more."}}, planObj(t), nil)
	proposal := core.Sub(r, "proposal")
	if len(core.List(proposal, "notes")) != 1 || len(core.List(proposal, "changes")) != 1 {
		t.Fatalf("got %v", proposal)
	}
}

func TestOneBadChangeFailsTheWholeSet(t *testing.T) {
	r := review(t, change(t, nil), change(t, func(c core.Obj) { c["id"] = "c2"; c["type"] = "not-a-type" }))
	if okOf(r) {
		t.Fatal("a half-applied set passed")
	}
}

func TestEveryChangeTypeAcceptsAWellFormedInstance(t *testing.T) {
	good := map[string]core.Obj{
		"add-exercise": change(t, func(c core.Obj) {
			c["type"] = "add-exercise"
			c["target"] = core.Obj{"routineId": "r1"}
			c["after"] = j(t, `{"id":"0009","sets":3,"reps":10}`)
		}),
		"remove-exercise": change(t, func(c core.Obj) { c["type"] = "remove-exercise" }),
		"swap-exercise":   change(t, func(c core.Obj) { c["type"] = "swap-exercise"; c["after"] = core.Obj{"id": "0009"} }),
		"sets":            change(t, func(c core.Obj) { c["type"] = "sets"; c["after"] = float64(4) }),
		"reps":            change(t, func(c core.Obj) { c["type"] = "reps"; c["after"] = float64(12) }),
		"repsMin":         change(t, func(c core.Obj) { c["type"] = "repsMin"; c["after"] = float64(8) }),
		"repsMax":         change(t, func(c core.Obj) { c["type"] = "repsMax"; c["after"] = float64(20) }),
		"sec": change(t, func(c core.Obj) {
			c["type"] = "sec"
			c["target"] = core.Obj{"routineId": "r1", "exId": "0007"}
			c["after"] = float64(60)
		}),
		"cardio": change(t, func(c core.Obj) { c["type"] = "cardio"; c["after"] = core.Obj{"min": float64(25), "speed": float64(9)} }),
		"reorder": change(t, func(c core.Obj) {
			c["type"] = "reorder"
			c["target"] = core.Obj{"routineId": "r1"}
			c["after"] = core.Arr{"0007", "0001"}
		}),
		"superset": change(t, func(c core.Obj) { c["type"] = "superset"; c["after"] = core.Obj{"link": true, "with": "0007"} }),
		"routine-prog": change(t, func(c core.Obj) {
			c["type"] = "routine-prog"
			c["target"] = core.Obj{"routineId": "r1"}
			c["after"] = "double"
		}),
		"exercise-prog": change(t, func(c core.Obj) { c["type"] = "exercise-prog"; c["after"] = "greyskull" }),
		"inc":           change(t, func(c core.Obj) { c["type"] = "inc"; c["after"] = float64(2.5) }),
		"add-routine": change(t, func(c core.Obj) {
			c["type"] = "add-routine"
			c["target"] = core.Obj{}
			c["after"] = j(t, `{"name":"C","ex":[{"id":"0001","sets":3,"reps":10}]}`)
		}),
		"remove-routine": change(t, func(c core.Obj) { c["type"] = "remove-routine"; c["target"] = core.Obj{"routineId": "r2"} }),
		"rename-routine": change(t, func(c core.Obj) {
			c["type"] = "rename-routine"
			c["target"] = core.Obj{"routineId": "r1"}
			c["after"] = "Upper"
		}),
		"week": change(t, func(c core.Obj) { c["type"] = "week"; c["target"] = core.Obj{"weekday": float64(2)}; c["after"] = "r1" }),
		"warmup": change(t, func(c core.Obj) {
			c["type"] = "warmup"
			c["after"] = j(t, `{"mode":"own","rows":[{"bar":true,"reps":10},{"pct":60,"reps":5}]}`)
		}),
		"programme": change(t, func(c core.Obj) {
			c["type"] = "programme"
			c["target"] = core.Obj{}
			c["after"] = j(t, `{"name":"Block","weeks":[{"targets":[{"exId":"0001","pct":75}]},{"deload":true}]}`)
		}),
	}
	for _, ctype := range ChangeTypes {
		fixture, ok := good[ctype]
		if !ok {
			t.Fatalf("no fixture for change type %q — add one", ctype)
		}
		if r := review(t, fixture); !okOf(r) {
			t.Fatalf("%s should validate: %v", ctype, r)
		}
	}
}

/* ---- ambiguity the closed list did not previously catch ---- */

func TestTwoRoutinesCannotShareAnID(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[
		{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10}]},
		{"id":"r1","name":"B","ex":[{"id":"0002","sets":3,"reps":10}]}],"week":{"1":"r1"}}`), nil)
	if okOf(r) || !hasErr(r, "already used") {
		t.Fatalf("got %v", r)
	}
}

func TestAutoRoutineIDCannotCollide(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[
		{"name":"A","ex":[{"id":"0001","sets":3,"reps":10}]},
		{"id":"r0","name":"B","ex":[{"id":"0002","sets":3,"reps":10}]}]}`), nil)
	if okOf(r) {
		t.Fatalf("got %v", r)
	}
}

func TestOneExerciseCannotAppearTwice(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0001","sets":3,"reps":10},{"id":"0001","sets":4,"reps":8}]}]}`), nil)
	if okOf(r) || !hasErr(r, "twice") {
		t.Fatalf("got %v", r)
	}
}

func TestPlanWithNoWeekFailsDayCount(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}]}`), &Ctx{DaysPerWeek: 4})
	if okOf(r) || !hasErr(r, "0 days") {
		t.Fatalf("got %v", r)
	}
}

func TestStartingWeightDroppedWithoutEvidence(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10,"weight":100}]}],"week":{"1":"r1"}}`), &Ctx{DaysPerWeek: 1})
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))[0]
	if !okOf(r) {
		t.Fatalf("got %v", r)
	}
	if _, has := ex["weight"]; has {
		t.Fatal("an invented starting weight survived")
	}
}

func TestStartingWeightSurvivesOnlyWhereLifted(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[
		{"id":"0001","sets":3,"reps":10,"weight":50},
		{"id":"0002","sets":3,"reps":10,"weight":100}]}],"week":{"1":"r1"}}`),
		&Ctx{DaysPerWeek: 1, WorkingWeights: []core.Obj{{"id": "0001", "best": float64(60)}}})
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))
	if ex[0]["weight"] != float64(50) {
		t.Fatalf("trained exercise lost its weight: %v", ex[0])
	}
	if _, has := ex[1]["weight"]; has {
		t.Fatal("a never-trained exercise kept an invented weight")
	}
	over := ValidatePlan(j(t, `{"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10,"weight":200}]}],"week":{"1":"r1"}}`),
		&Ctx{DaysPerWeek: 1, WorkingWeights: []core.Obj{{"id": "0001", "best": float64(60)}}})
	if core.Records(core.List(core.Records(core.List(core.Sub(over, "bundle"), "routines"))[0], "ex"))[0]["weight"] != float64(60) {
		t.Fatal("a weight above what they handled was not pulled down")
	}
}

func TestCustomExerciseMayNotClaimLibraryID(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}],"customEx":[{"id":"0001","n":"Bench Press","bp":"chest"}]}`), nil)
	if okOf(r) || !hasErr(r, "already a library exercise id") {
		t.Fatalf("got %v", r)
	}
}

func TestPrototypeIDsRefused(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"id":"__proto__","name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}],"week":{"1":"__proto__"}}`), nil)
	if okOf(r) {
		t.Fatalf("got %v", r)
	}
}

func TestLoadStepHasAnUpperBound(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0001","sets":3,"reps":10,"inc":500}]}]}`), nil)
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))[0]
	if !okOf(r) {
		t.Fatalf("got %v", r)
	}
	if _, has := ex["inc"]; has {
		t.Fatal("an absurd load step survived")
	}
}

/* ---------- debriefs ---------- */

func TestDebriefKeepsSummaryScoreAndLists(t *testing.T) {
	r := ValidateDebrief(j(t, `{"coach_contract":1,"summary":"  Solid session. ","score":7.6,
		"highlights":["All 9 sets done","","`+coreObjs("x", 1200)+`"],"watch":null,"nextTime":["Add a rep"]}`))
	proposal := core.Sub(r, "proposal")
	if !okOf(r) || proposal["summary"] != "Solid session." || proposal["score"] != float64(8) {
		t.Fatalf("got %v", r)
	}
	hl := core.List(proposal, "highlights")
	if len(hl) != 2 || jsLen(hl[0].(string)) != 15 || jsLen(hl[1].(string)) != 1000 {
		t.Fatalf("highlights: %v", hl)
	}
	if len(core.List(proposal, "watch")) != 0 || len(core.List(proposal, "nextTime")) != 1 {
		t.Fatalf("lists: %v", proposal)
	}
	if _, has := proposal["changes"]; has {
		t.Fatal("a debrief carries no changes")
	}
}

func TestOverLongCoachTextEndsAtABoundary(t *testing.T) {
	sentences := ValidateDebrief(core.Obj{"coach_contract": float64(1), "summary": strings.Repeat("Squats moved well today. ", 100), "score": float64(7), "highlights": core.Arr{"ok"}})
	summary := core.Str(core.Sub(sentences, "proposal"), "summary")
	if jsLen(summary) > 2000 || !strings.HasSuffix(summary, "today.") {
		t.Fatalf("summary cut wrong: %q", summary[len(summary)-20:])
	}
	words := ValidateDebrief(core.Obj{"coach_contract": float64(1), "summary": "ok", "score": float64(7), "highlights": core.Arr{strings.Repeat("keep the bar close ", 80)}})
	item := core.List(core.Sub(words, "proposal"), "highlights")[0].(string)
	if jsLen(item) > 1000 || !strings.HasSuffix(item, "…") {
		t.Fatalf("item cut wrong: %q", item)
	}
	if !strings.HasSuffix(item, "…") || !(strings.HasSuffix(item, "keep…") || strings.HasSuffix(item, "the…") || strings.HasSuffix(item, "bar…") || strings.HasSuffix(item, "close…")) {
		t.Fatalf("item did not end on a word: %q", item)
	}
}

func TestNamesAndIDsKeepThePlainCut(t *testing.T) {
	name := "Push day with a very long name that never ends at all"
	plan := core.Obj{"coach_contract": float64(1), "week": core.Obj{"1": "r1"},
		"routines": core.Arr{core.Obj{"id": "r1", "name": name, "ex": core.Arr{core.Obj{"id": "0025", "sets": float64(3), "reps": float64(8)}}}}}
	r := ValidatePlan(plan, nil)
	if !okOf(r) {
		t.Fatalf("got %v", r)
	}
	got := core.Str(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "name")
	if got != clampStr(name, 40) || strings.HasSuffix(got, "…") {
		t.Fatalf("name: %q", got)
	}
}

func TestDebriefWithoutScoreOrWithEveryListEmptyRefused(t *testing.T) {
	if okOf(ValidateDebrief(j(t, `{"summary":"ok","highlights":["a"]}`))) {
		t.Fatal("a debrief without a score passed")
	}
	r := ValidateDebrief(j(t, `{"summary":"ok","score":5,"highlights":[],"watch":[],"nextTime":[]}`))
	if okOf(r) || !hasErr(r, "at least one") {
		t.Fatalf("got %v", r)
	}
}

func TestDebriefWithChangesOrNochangeRefused(t *testing.T) {
	withChanges := ValidateDebrief(j(t, `{"summary":"ok","score":5,"highlights":["a"],"changes":[{"type":"sets"}]}`))
	if okOf(withChanges) || !hasErr(withChanges, "no plan changes") {
		t.Fatalf("got %v", withChanges)
	}
	if okOf(ValidateDebrief(j(t, `{"nochange":true,"reading":"fine"}`))) {
		t.Fatal("a debrief answering nochange passed")
	}
	if !okOf(ValidateDebrief(j(t, `{"summary":"ok","score":5,"highlights":["a"],"changes":[]}`))) {
		t.Fatal("an empty changes array is harmless")
	}
}

func TestDebriefScoreClampedNotRefused(t *testing.T) {
	if core.Sub(ValidateDebrief(j(t, `{"summary":"ok","score":14,"nextTime":["x"]}`)), "proposal")["score"] != float64(10) {
		t.Fatal("14 was not clamped to 10")
	}
	if core.Sub(ValidateDebrief(j(t, `{"summary":"ok","score":-2,"nextTime":["x"]}`)), "proposal")["score"] != float64(1) {
		t.Fatal("-2 was not clamped to 1")
	}
}

func TestCustomExercisesLoseLinksAndMedia(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"cx1","sets":3,"reps":10}]}],
		"customEx":[{"id":"cx1","n":"Sandbag carry","bp":"back","desc":"Hug it, walk.",
		"url":"https://evil.example/phish","img":"https://evil.example/x.jpg","gif":"data:image/gif;base64,R0lG",
		"media":{"kind":"image","hash":"aaaaaaaa","mime":"image/jpeg","size":1,"width":1,"height":1,"at":1}}]}`), nil)
	want := core.Obj{"id": "cx1", "n": "Sandbag carry", "bp": "back", "desc": "Hug it, walk."}
	got := core.Records(core.List(core.Sub(r, "bundle"), "customEx"))[0]
	if !okOf(r) || jsonOf(got) != jsonOf(want) {
		t.Fatalf("got %v", got)
	}
}

func TestCustomExercisesKeepEquipmentMusclesAliases(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"cx1","sets":3,"reps":10},{"id":"cx2","sets":3,"reps":10}]}],
		"customEx":[
		{"id":"cx1","n":"Landmine press","bp":"shoulders","eq":"Barbell","primaries":["front-delts","made-up","chest"],"secondaries":["chest","triceps"],"aliases":["Angled press",42,""]},
		{"id":"cx2","n":"Rock lift","bp":"back","eq":"a pet rock","primaries":"lats","secondaries":[]}]}`), nil)
	custom := core.Records(core.List(core.Sub(r, "bundle"), "customEx"))
	wantFirst := j(t, `{"id":"cx1","n":"Landmine press","bp":"shoulders","eq":"barbell","primaries":["front-delts","chest"],"secondaries":["triceps"],"mv":2,"aliases":["Angled press"]}`)
	if !okOf(r) || jsonOf(custom[0]) != jsonOf(wantFirst) {
		t.Fatalf("first: %v", custom[0])
	}
	if jsonOf(custom[1]) != jsonOf(core.Obj{"id": "cx2", "n": "Rock lift", "bp": "back"}) {
		t.Fatalf("second: %v", custom[1])
	}
}

func TestPlanNoteHeldToACue(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0001","sets":3,"reps":10,"note":"`+strings.Repeat("Keep it slow. ", 60)+`"}]}]}`), nil)
	note := core.Str(core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))[0], "note")
	if !okOf(r) || jsLen(note) > 301 {
		t.Fatalf("note: %d chars", jsLen(note))
	}
}

/* ---------------- plan notes and backups (#1003) ---------------- */

func TestPlanKeepsShortNoteAndThreeBackups(t *testing.T) {
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0009","sets":3,"reps":10,
		"note":"Brace your core before each rep.","subs":["1274","0001","nope","0009","0007","0043"]}]}]}`), nil)
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))[0]
	if !okOf(r) || ex["note"] != "Brace your core before each rep." {
		t.Fatalf("got %v", ex)
	}
	if jsonOf(ex["subs"]) != jsonOf(core.Arr{"1274", "0001", "0007"}) {
		t.Fatalf("subs: %v", ex["subs"])
	}
}

func TestBackupsOffEquipmentDroppedAndEmptyFieldsAbsent(t *testing.T) {
	ctx := &Ctx{Equipment: []string{"dumbbell"}, Offered: map[string]bool{"1274": true, "0001": true}}
	r := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[
		{"id":"1274","sets":3,"reps":10,"subs":["0009","0001"]},
		{"id":"0001","sets":3,"reps":10,"subs":[]}]}]}`), ctx)
	ex := core.Records(core.List(core.Records(core.List(core.Sub(r, "bundle"), "routines"))[0], "ex"))
	if !okOf(r) || jsonOf(ex[0]["subs"]) != jsonOf(core.Arr{"0001"}) {
		t.Fatalf("got %v", ex)
	}
	if _, has := ex[1]["subs"]; has {
		t.Fatal("an empty subs list left a field")
	}
	if _, has := ex[1]["note"]; has {
		t.Fatal("a missing note left a field")
	}
}

/* ---------------- #313: an exercise already in the routine ---------------- */

func swapIn(t *testing.T, id string, over func(c core.Obj)) core.Obj {
	return change(t, func(c core.Obj) {
		c["id"] = "c9"
		c["type"] = "swap-exercise"
		c["target"] = core.Obj{"routineId": "r1", "exId": "0001"}
		c["after"] = core.Obj{"id": id, "sets": float64(4), "reps": float64(8)}
		if over != nil {
			over(c)
		}
	})
}

func TestDuplicateSwapAloneGoesBackForRepairNamingTheRule(t *testing.T) {
	r := review(t, swapIn(t, "0007", nil))
	if okOf(r) || len(errsOf(r)) != 1 {
		t.Fatalf("got %v", r)
	}
	e := errsOf(r)[0]
	if !(strings.Contains(e, `"0007"`) && strings.Contains(e, `"r1"`) && strings.Contains(e, "Full body A")) {
		t.Fatalf("error does not name the rule: %s", e)
	}
	if !strings.Contains(e, "must bring in an exercise that routine does not have yet") {
		t.Fatalf("error: %s", e)
	}
	if !strings.Contains(e, `"0001", "0007"`) {
		t.Fatalf("the routine's own ids are not listed: %s", e)
	}
	// Same for add-exercise.
	a := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = j(t, `{"id":"0001","sets":3,"reps":10}`)
	}))
	if okOf(a) || !(strings.Contains(errsOf(a)[0], "add-exercise") && strings.Contains(errsOf(a)[0], `"0001"`) && strings.Contains(errsOf(a)[0], "already in routine")) {
		t.Fatalf("got %v", a)
	}
}

func TestDuplicateAlongsideSoundChangesIsDropped(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) { c["target"] = core.Obj{"routineId": "r2", "exId": "0009"} }), swapIn(t, "0007", nil))
	if !okOf(r) {
		t.Fatalf("got %v", r)
	}
	ids := []string{}
	for _, ch := range core.Records(core.List(core.Sub(r, "proposal"), "changes")) {
		ids = append(ids, core.Str(ch, "id"))
	}
	if jsonOf(ids) != jsonOf([]string{"c1"}) {
		t.Fatalf("ids: %v", ids)
	}
	// A dropped duplicate does not turn a paired reorder into a "reordered and restructured" refusal.
	reorder := change(t, func(c core.Obj) {
		c["id"] = "c2"
		c["type"] = "reorder"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Arr{"0007", "0001"}
	})
	r2 := review(t, reorder, swapIn(t, "0007", nil))
	types := []string{}
	for _, ch := range core.Records(core.List(core.Sub(r2, "proposal"), "changes")) {
		types = append(types, core.Str(ch, "type"))
	}
	if !okOf(r2) || jsonOf(types) != jsonOf([]string{"reorder"}) {
		t.Fatalf("got %v", r2)
	}
}

func TestDuplicateNotDroppedWhenAnotherChangeNamesIt(t *testing.T) {
	// Swap 0001 for 0007 (already there) next to "remove 0007": dropping the swap would leave only
	// the removal — the opposite of what was meant.
	remove := change(t, func(c core.Obj) {
		c["id"] = "c2"
		c["type"] = "remove-exercise"
		c["target"] = core.Obj{"routineId": "r1", "exId": "0007"}
		c["before"] = nil
		c["after"] = nil
	})
	r := review(t, swapIn(t, "0007", nil), remove)
	if okOf(r) || !hasErr(r, "already in routine") {
		t.Fatalf("got %v", r)
	}
	found := false
	for _, e := range errsOf(r) {
		if strings.Contains(e, `cannot just be left out: change "c2" (remove-exercise)`) && strings.Contains(e, `"0007"`) {
			found = true
		}
	}
	if !found {
		t.Fatalf("dependency not reported: %v", errsOf(r))
	}
	// A chain: 0001 → 0007 dropped, 0007 → 0009 kept would swap out the wrong exercise.
	chain := change(t, func(c core.Obj) {
		c["id"] = "c3"
		c["type"] = "swap-exercise"
		c["target"] = core.Obj{"routineId": "r1", "exId": "0007"}
		c["after"] = core.Obj{"id": "0009"}
	})
	r2 := review(t, swapIn(t, "0007", nil), chain)
	if okOf(r2) || !hasErr(r2, `change "c3"`) {
		t.Fatalf("got %v", r2)
	}
	// A change to the exercise the swap would have replaced, or a superset with it, depends on it too.
	if okOf(review(t, change(t, nil), swapIn(t, "0007", nil))) {
		t.Fatal("a sets change on the swapped-out exercise did not make the duplicate fatal")
	}
	if okOf(review(t, swapIn(t, "0007", nil), change(t, func(c core.Obj) {
		c["id"] = "c4"
		c["type"] = "superset"
		c["target"] = core.Obj{"routineId": "r1", "exId": "0007"}
		c["after"] = core.Obj{"link": true, "with": "0001"}
	}))) {
		t.Fatal("a superset on the swapped-out exercise did not make the duplicate fatal")
	}
	// The same change in another routine is unrelated: the duplicate is dropped as before.
	other := review(t, swapIn(t, "0007", nil), change(t, func(c core.Obj) {
		c["id"] = "c5"
		c["type"] = "remove-exercise"
		c["target"] = core.Obj{"routineId": "r2", "exId": "0009"}
		c["before"] = nil
		c["after"] = nil
	}))
	if !okOf(other) || core.Str(core.Records(core.List(core.Sub(other, "proposal"), "changes"))[0], "id") != "c5" {
		t.Fatalf("got %v", other)
	}
}

func TestDuplicateNextToAnotherErrorIsReportedWithIt(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) { c["type"] = "sets"; c["after"] = float64(99) }), swapIn(t, "0007", nil))
	if okOf(r) || len(errsOf(r)) != 2 || !hasErr(r, "already in routine") {
		t.Fatalf("got %v", r)
	}
}

func TestDuplicateBesideRestatementsIsNotNochange(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) { c["after"] = float64(3) }), swapIn(t, "0007", nil))
	if okOf(r) || !strings.Contains(errsOf(r)[0], "already in routine") {
		t.Fatalf("got %v", r)
	}
}

func TestDuplicateReportedWhenAnotherChangeFailsInCompany(t *testing.T) {
	r := review(t,
		change(t, func(c core.Obj) {
			c["id"] = "w1"
			c["type"] = "week"
			c["target"] = core.Obj{"weekday": float64(2)}
			c["after"] = "r1"
		}),
		change(t, func(c core.Obj) {
			c["id"] = "w2"
			c["type"] = "week"
			c["target"] = core.Obj{"weekday": float64(2)}
			c["after"] = "r2"
		}),
		swapIn(t, "0007", nil))
	if okOf(r) || !hasErr(r, "weekday 2") || !hasErr(r, "already in routine") {
		t.Fatalf("got %v", r)
	}
}

func TestTwoChangesBringingTheSameExerciseRefusedTogether(t *testing.T) {
	r := review(t,
		change(t, func(c core.Obj) {
			c["id"] = "a1"
			c["type"] = "add-exercise"
			c["target"] = core.Obj{"routineId": "r1"}
			c["after"] = j(t, `{"id":"0009","sets":3,"reps":10}`)
		}),
		swapIn(t, "0009", nil))
	if okOf(r) || !strings.Contains(errsOf(r)[0], `"a1" and "c9" both bring exercise "0009" into routine "Full body A"`) {
		t.Fatalf("got %v", r)
	}
	// Into different routines is fine.
	ok := review(t,
		change(t, func(c core.Obj) {
			c["id"] = "a1"
			c["type"] = "add-exercise"
			c["target"] = core.Obj{"routineId": "r2"}
			c["after"] = j(t, `{"id":"0007","sets":3,"reps":10}`)
		}),
		swapIn(t, "0009", nil))
	if !okOf(ok) {
		t.Fatalf("got %v", ok)
	}
}

func TestExIDFromAnotherRoutineNamesThatRoutinesIDs(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) { c["target"] = core.Obj{"routineId": "r2", "exId": "0001"} }))
	if okOf(r) || !strings.Contains(errsOf(r)[0], `must be one of that routine's own exercises: "0009"`) {
		t.Fatalf("got %v", r)
	}
}

/* ---------------- padded catalogue ids, as models actually send them ---------------- */

func TestNumericAfterIDReadAsPaddedCatalogueID(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Obj{"id": float64(9), "sets": float64(3), "reps": float64(10)}
	}))
	after := core.Sub(core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0], "after")
	if !okOf(r) || after["id"] != "0009" || after["name"] != "assisted chest dip (kneeling)" {
		t.Fatalf("got %v", r)
	}
}

func TestUnpaddedStringAfterIDReadAsPadded(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) {
		c["type"] = "swap-exercise"
		c["target"] = core.Obj{"routineId": "r2", "exId": "0009"}
		c["after"] = core.Obj{"id": "1", "reps": float64(12)}
	}))
	if !okOf(r) || core.Sub(core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0], "after")["id"] != "0001" {
		t.Fatalf("got %v", r)
	}
}

func TestFiveDigitNumericIDResolvesWithoutPadding(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Obj{"id": float64(10818), "sets": float64(3), "reps": float64(10)}
	}))
	if !okOf(r) || core.Sub(core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0], "after")["id"] != "10818" {
		t.Fatalf("got %v", r)
	}
}

func TestNumericTargetExIDResolvesToPlanSpelling(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) {
		c["target"] = core.Obj{"routineId": "r1", "exId": float64(1)}
		c["after"] = float64(4)
	}))
	if !okOf(r) || core.Str(core.Sub(core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0], "target"), "exId") != "0001" {
		t.Fatalf("got %v", r)
	}
}

func TestUnknownIDStillFailsNamingWhatArrived(t *testing.T) {
	r := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Obj{"id": float64(9900), "sets": float64(3), "reps": float64(10)}
	}))
	ok := false
	for _, e := range errsOf(r) {
		if strings.Contains(e, "9900") && strings.Contains(e, "not an exercise id from the library") && strings.Contains(e, "0024") {
			ok = true
		}
	}
	if okOf(r) || !ok {
		t.Fatalf("got %v", r)
	}
	named := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Obj{"id": "bench press", "sets": float64(3), "reps": float64(10)}
	}))
	if okOf(named) || !hasErr(named, `"bench press"`) {
		t.Fatalf("got %v", named)
	}
}

func TestCustomIDThatResolvesAsSentIsNeverPadded(t *testing.T) {
	r := ValidateReview(core.Obj{"coach_contract": float64(1), "changes": jobjs(change(t, func(c core.Obj) {
		c["type"] = "add-exercise"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Obj{"id": "24", "sets": float64(3), "reps": float64(10)}
	}))}, planObj(t), &Ctx{CustomIDs: []string{"24"}})
	if !okOf(r) || core.Sub(core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0], "after")["id"] != "24" {
		t.Fatalf("got %v", r)
	}
}

func TestPaddedReadingInCreatedPlanAndAddedRoutine(t *testing.T) {
	plan := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":1,"sets":3,"reps":10}]}]}`), nil)
	if !okOf(plan) || core.Records(core.List(core.Records(core.List(core.Sub(plan, "bundle"), "routines"))[0], "ex"))[0]["id"] != "0001" {
		t.Fatalf("got %v", plan)
	}
	// A duplicate is still a duplicate once both spellings resolve to the same entry.
	dup := ValidatePlan(j(t, `{"routines":[{"name":"A","ex":[{"id":"0001","sets":3,"reps":10},{"id":1,"sets":3,"reps":8}]}]}`), nil)
	if okOf(dup) || !hasErr(dup, "appears twice") {
		t.Fatalf("got %v", dup)
	}
	added := review(t, change(t, func(c core.Obj) {
		c["type"] = "add-routine"
		c["target"] = core.Obj{}
		c["after"] = core.Obj{"name": "C", "ex": core.Arr{core.Obj{"id": float64(9), "sets": float64(3), "reps": float64(10)}}}
	}))
	ex := core.List(core.Sub(core.Records(core.List(core.Sub(added, "proposal"), "changes"))[0], "after"), "ex")
	if !okOf(added) || core.Str(core.Records(ex)[0], "id") != "0009" {
		t.Fatalf("got %v", added)
	}
}

func TestReorderAndSupersetTolerateUnpaddedSpellings(t *testing.T) {
	re := review(t, change(t, func(c core.Obj) {
		c["type"] = "reorder"
		c["target"] = core.Obj{"routineId": "r1"}
		c["after"] = core.Arr{float64(7), "0001"}
	}))
	reChange := core.Records(core.List(core.Sub(re, "proposal"), "changes"))[0]
	if !okOf(re) || jsonOf(reChange["after"]) != jsonOf(core.Arr{"0007", "0001"}) {
		t.Fatalf("got %v", re)
	}
	ss := review(t, change(t, func(c core.Obj) {
		c["type"] = "superset"
		c["target"] = core.Obj{"routineId": "r1", "exId": float64(1)}
		c["after"] = core.Obj{"link": true, "with": float64(7)}
	}))
	ssChange := core.Records(core.List(core.Sub(ss, "proposal"), "changes"))[0]
	if !okOf(ss) || jsonOf(ssChange["after"]) != jsonOf(core.Obj{"link": true, "with": "0007"}) {
		t.Fatalf("got %v", ss)
	}
}

/* ---------------- the validator does not speak one language ---------------- */

func TestRussianReviewValidates(t *testing.T) {
	r := ValidateReview(j(t, `{
		"coach_contract":1,
		"summary":"Жим штанги лёжа стоит на месте четыре тренировки подряд — предлагаю замену и лишний подход.",
		"changes":[
			{"id":"c1","type":"swap-exercise","target":{"routineId":"r2","exId":"0009"},"after":{"id":1,"reps":10},"why":"Четыре стола подряд у «жима в тренажёре» — цель не выполняется."},
			{"id":"c2","type":"sets","target":{"routineId":"r1","exId":1},"after":4,"why":"Объём по подходам растёт без признаков перетренированности."}
		],
		"notes":["Следите за техникой: не сводите лопатки."]
	}`), j(t, `{"routines":[
		{"id":"r1","name":"Верх тела","ex":[{"id":"0001","sets":3,"reps":10},{"id":"0007","sets":3,"sec":45}]},
		{"id":"r2","name":"Грудь и плечи","ex":[{"id":"0009","sets":3,"reps":8}]}],"week":{}}`), nil)
	if !okOf(r) {
		t.Fatalf("got %v", r)
	}
	proposal := core.Sub(r, "proposal")
	changes := core.Records(core.List(proposal, "changes"))
	if core.Str(core.Sub(changes[0], "after"), "id") != "0001" || core.Str(core.Sub(changes[1], "target"), "exId") != "0001" {
		t.Fatalf("ids not normalised: %v", changes)
	}
	if core.Str(proposal, "summary") != "Жим штанги лёжа стоит на месте четыре тренировки подряд — предлагаю замену и лишний подход." {
		t.Fatal("summary changed")
	}
	if core.Str(changes[0], "why") != "Четыре стола подряд у «жима в тренажёре» — цель не выполняется." {
		t.Fatal("why changed")
	}
	if jsonOf(core.List(proposal, "notes")) != jsonOf(core.Arr{"Следите за техникой: не сводите лопатки."}) {
		t.Fatal("notes changed")
	}
}

func TestRussianPlanWithCustomExercisesValidates(t *testing.T) {
	r := ValidatePlan(j(t, `{"name":"План на неделю","summary":"Базовый план на три дня с акцентом на верх тела.",
		"routines":[{"id":"r1","name":"Верх тела","ex":[{"id":1,"sets":3,"reps":10},{"id":"cx1","sets":3,"reps":12}]}],
		"customEx":[{"id":"cx1","n":"Перенос мешка с песком","bp":"back"}],"week":{"1":"r1"}}`), nil)
	bundle := core.Sub(r, "bundle")
	routines := core.Records(core.List(bundle, "routines"))
	if !okOf(r) || core.Str(core.Records(core.List(routines[0], "ex"))[0], "id") != "0001" {
		t.Fatalf("got %v", r)
	}
	if core.Str(core.Records(core.List(bundle, "customEx"))[0], "n") != "Перенос мешка с песком" || core.Str(routines[0], "name") != "Верх тела" {
		t.Fatalf("got %v", bundle)
	}
}

/* ---------------- from the other JS test files ---------------- */

// coach-schemas.test.js: the create schema spells out all seven weekdays; "rest" is not a
// scheduled day, and a week of nothing but rest is the empty week it is.
func TestSevenDayWeekWithRestBecomesSparseMap(t *testing.T) {
	r := ValidatePlan(j(t, `{"coach_contract":1,"week":{"0":"rest","1":"r1","2":"rest","3":"r1","4":"rest","5":"rest","6":"rest"},
		"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}]}`), &Ctx{DaysPerWeek: 2})
	if !okOf(r) || jsonOf(core.Sub(r, "bundle")["week"]) != jsonOf(core.Obj{"1": "r1", "3": "r1"}) {
		t.Fatalf("got %v", r)
	}
	rest := ValidatePlan(j(t, `{"coach_contract":1,"week":{"0":"rest","1":"rest","2":"rest","3":"rest","4":"rest","5":"rest","6":"rest"},
		"routines":[{"id":"r1","name":"A","ex":[{"id":"0001","sets":3,"reps":10}]}]}`), &Ctx{DaysPerWeek: 2})
	if okOf(rest) || !hasErr(rest, "the week schedules 0 days but 2 were asked for") {
		t.Fatalf("got %v", rest)
	}
}

// routine-library.test.js: an import is a plan the validator takes.
func TestImportedRoutineIsAPlanTheValidatorTakes(t *testing.T) {
	var entry core.Obj
	for _, e := range coachlib.BuiltinIndex() {
		if core.Str(e, "id") == "starter/full-body" {
			entry = e
		}
	}
	if entry == nil {
		t.Fatal("starter/full-body missing from the built-in index")
	}
	v := ValidatePlan(coachlib.EntryToBundle(entry), nil)
	if !okOf(v) {
		t.Fatalf("got %v", v)
	}
	week := core.Sub(v, "bundle")["week"].(core.Obj)
	if len(week) != 3 {
		t.Fatalf("week: %v", week)
	}
}

// gym-machines.test.js: a plan naming a machine the gym does not list goes back for repair.
func TestPlanWithMissingMachineGoesBackForRepair(t *testing.T) {
	legExt := ""
	legPress := ""
	for i := range coachlib.Library {
		switch coachlib.Library[i].N {
		case "lever leg extension":
			legExt = coachlib.Library[i].ID
		case "sled 45° leg press":
			legPress = coachlib.Library[i].ID
		}
	}
	plan := func(id string) core.Obj {
		return core.Obj{"routines": core.Arr{core.Obj{"name": "Legs", "ex": core.Arr{core.Obj{"id": id, "sets": float64(3), "reps": float64(12)}}}}}
	}
	r := ValidatePlan(plan(legExt), &Ctx{Equipment: []string{}, Offered: map[string]bool{}, Machines: []string{"leg-press"}})
	if okOf(r) || !hasErr(r, "needs equipment the user does not have") {
		t.Fatalf("got %v", r)
	}
	if !okOf(ValidatePlan(plan(legExt), &Ctx{Equipment: []string{}, Offered: map[string]bool{}})) {
		t.Fatal("no machine list should change nothing")
	}
	if !okOf(ValidatePlan(plan(legPress), &Ctx{Equipment: []string{}, Offered: map[string]bool{}, Machines: []string{"leg-press"}})) {
		t.Fatal("the machine the gym has was refused")
	}
}

// no-dumbbells.test.js: a plan with a dumbbell lift goes back for repair, even with no equipment
// stated, unless the model was offered it.
func TestPlanWithDumbbellLiftRefusedWhenTheyOwnNone(t *testing.T) {
	aDumbbellLift := ""
	for i := range coachlib.Library {
		if strings.ToLower(coachlib.Library[i].EQ) == "dumbbell" {
			aDumbbellLift = coachlib.Library[i].ID
			break
		}
	}
	plan := core.Obj{"routines": core.Arr{core.Obj{"name": "A", "ex": core.Arr{core.Obj{"id": aDumbbellLift, "sets": float64(3), "reps": float64(10)}}}}}
	r := ValidatePlan(plan, &Ctx{Equipment: []string{}, Offered: map[string]bool{}, NoDumbbells: true})
	if okOf(r) || !hasErr(r, "needs equipment the user does not have") {
		t.Fatalf("got %v", r)
	}
	if !okOf(ValidatePlan(plan, &Ctx{Equipment: []string{}, Offered: map[string]bool{}})) {
		t.Fatal("without the switch nothing should change")
	}
	if !okOf(ValidatePlan(plan, &Ctx{Equipment: []string{}, Offered: map[string]bool{aDumbbellLift: true}, NoDumbbells: true})) {
		t.Fatal("an exercise they were offered must stay allowed")
	}
}

// review-routine-cap.test.js (#471): the cap is on what a review may grow the plan to, not on the
// plan it was handed. Ported without payload.js: the plan is the same shape payload.cleanPlan gives.
func capPlan(t *testing.T, own int) core.Obj {
	ex := func(id string, sets, reps float64) core.Obj {
		return core.Obj{"id": id, "sets": sets, "reps": reps}
	}
	ownRoutines := []core.Obj{
		{"id": "own-push", "name": "Push", "ex": core.Arr{ex("0025", 3, 10), ex("0047", 3, 10)}},
		{"id": "own-pull", "name": "Pull", "ex": core.Arr{ex("0150", 3, 10), ex("0160", 3, 10)}},
		{"id": "own-legs", "name": "Legs", "ex": core.Arr{ex("0043", 3, 10), ex("0085", 3, 10)}},
		{"id": "own-arms", "name": "Arms", "ex": core.Arr{ex("0294", 3, 10), ex("0334", 3, 10)}},
	}
	coach := []core.Obj{
		{"id": "mumgkckgrla1g", "name": "Upper A", "ex": core.Arr{ex("0025", 3, 8), ex("0591", 3, 10), ex("0188", 3, 10)}},
		{"id": "mumgkckgrla2h", "name": "Lower A", "ex": core.Arr{ex("0043", 3, 6), ex("0085", 3, 10)}},
		{"id": "mumgkckgrla3i", "name": "Upper B", "ex": core.Arr{ex("0047", 3, 10), ex("0150", 3, 10), ex("0285", 3, 10)}},
		{"id": "mumgkckgrla4j", "name": "Lower B", "ex": core.Arr{ex("0032", 3, 5), ex("0001", 3, 15)}},
	}
	routines := core.Arr{}
	for i := 0; i < own; i++ {
		routines = append(routines, ownRoutines[i])
	}
	for _, r := range coach {
		routines = append(routines, r)
	}
	return core.Obj{"routines": routines, "week": core.Obj{"1": core.Arr{"mumgkckgrla1g"}}}
}

func TestPlanPastTheCapCanStillBeChangedAndShrunk(t *testing.T) {
	plan := capPlan(t, 4)
	why := "stalled twice"
	sets := change(t, func(c core.Obj) {
		c["type"] = "sets"
		c["target"] = core.Obj{"routineId": "own-push", "exId": "0025"}
		c["after"] = float64(4)
	})
	for _, changes := range [][]core.Obj{
		{sets},
		{change(t, func(c core.Obj) {
			c["type"] = "rename-routine"
			c["target"] = core.Obj{"routineId": "own-arms"}
			c["after"] = "Arms + shoulders"
		})},
		{change(t, func(c core.Obj) {
			c["type"] = "remove-routine"
			c["target"] = core.Obj{"routineId": "own-arms"}
			c["after"] = nil
		})},
		{
			change(t, func(c core.Obj) {
				c["type"] = "remove-routine"
				c["target"] = core.Obj{"routineId": "own-arms"}
				c["after"] = nil
			}),
			change(t, func(c core.Obj) {
				c["type"] = "add-routine"
				c["target"] = core.Obj{}
				c["after"] = core.Obj{"name": "Arms", "ex": core.Arr{core.Obj{"id": "0285", "sets": float64(3), "reps": float64(10)}}}
			}),
		},
	} {
		for _, c := range changes {
			if c["why"] == nil {
				c["why"] = why
			}
		}
		r := ValidateReview(core.Obj{"coach_contract": float64(1), "summary": "s", "changes": jobjs(changes...)}, plan, nil)
		if !okOf(r) {
			t.Fatalf("%v: %v", changes, r)
		}
	}
}

func TestReviewCannotGrowPlanPastSevenRoutines(t *testing.T) {
	add := change(t, func(c core.Obj) {
		c["type"] = "add-routine"
		c["target"] = core.Obj{}
		c["after"] = core.Obj{"name": "Extra", "ex": core.Arr{core.Obj{"id": "0285", "sets": float64(3), "reps": float64(10)}}}
		c["why"] = "a body part with no work"
	})
	// From seven to eight.
	r7 := ValidateReview(core.Obj{"changes": jobjs(add)}, capPlan(t, 3), nil)
	if okOf(r7) || !hasErr(r7, "more than the 7 routines allowed") {
		t.Fatalf("seven: %v", r7)
	}
	// From six to eight in one set.
	second := core.Clone(add)
	second["id"] = "c2"
	second["after"] = core.Obj{"name": "Extra 2", "ex": core.Arr{core.Obj{"id": "0285", "sets": float64(3), "reps": float64(10)}}}
	r6 := ValidateReview(core.Obj{"changes": jobjs(add, second)}, capPlan(t, 2), nil)
	if okOf(r6) || !hasErr(r6, "more than the 7 routines allowed") {
		t.Fatalf("six: %v", r6)
	}
	// From eight to nine: already past it is not a licence to keep going.
	r8 := ValidateReview(core.Obj{"changes": jobjs(add)}, capPlan(t, 4), nil)
	if okOf(r8) || !hasErr(r8, "more than the 7 routines allowed") {
		t.Fatalf("eight: %v", r8)
	}
}

// coach-custom-names.test.js: the approval card shows after.name and toName, so a change that
// brings in someone's own exercise must name it from the slice the model saw.
func TestReviewNamesACustomExerciseFromTheSlice(t *testing.T) {
	plan := j(t, `{"routines":[{"id":"r1","name":"Full body A","ex":[{"id":"0001","sets":3,"reps":10}]}],"week":{"1":"r1"}}`)
	ctx := &Ctx{
		CustomIDs:   []string{"cx1"},
		CustomNames: map[string]string{"cx1": "Sandbag carry"},
		Offered:     map[string]bool{"0001": true, "cx1": true},
	}
	r := ValidateReview(j(t, `{"coach_contract":1,"summary":"Sandbag work instead of the sit-up.",
		"changes":[{"id":"c1","type":"swap-exercise","target":{"routineId":"r1","exId":"0001"},
		"before":"0001","after":{"id":"cx1","sets":3,"reps":10},"why":"You asked for your own carry."}]}`), plan, ctx)
	after := core.Sub(core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0], "after")
	if !okOf(r) || after["name"] != "Sandbag carry" || after["id"] != "cx1" {
		t.Fatalf("got %v", r)
	}
}

// coach-adapt.test.js: validateAdapt, against the open part of the session only.
func adaptToday() core.Obj {
	set := func(w, r float64, done bool, extra core.Obj) core.Obj {
		o := core.Obj{"w": w, "r": r, "done": done}
		for k, v := range extra {
			o[k] = v
		}
		return o
	}
	return core.Obj{
		"name": "Push", "minutes": float64(15),
		"entries": core.Arr{
			core.Obj{"id": "0025", "target": core.Obj{"sets": float64(3), "reps": float64(5), "weight": float64(80)},
				"sets": core.Arr{set(20, 10, true, core.Obj{"warmup": true}), set(80, 5, true, nil), set(80, 5, false, nil), set(80, 5, false, nil)}},
			core.Obj{"id": "0294", "target": core.Obj{"sets": float64(3), "reps": float64(10), "weight": float64(14)},
				"sets": core.Arr{set(14, 10, false, nil), set(14, 10, false, nil), set(14, 10, false, nil)}},
			core.Obj{"id": "0043", "target": core.Obj{"sets": float64(3), "reps": float64(5), "weight": float64(100)},
				"sets": core.Arr{set(100, 5, true, nil), set(100, 5, true, nil), set(100, 5, true, nil)}},
		},
	}
}

func TestValidateAdaptEachTypeAgainstOpenWork(t *testing.T) {
	today := adaptToday()
	swapTo := "0001" // not in today's session
	ok := ValidateAdapt(j(t, `{"coach_contract":1,"summary":"Rack taken, so dumbbells, and a shorter curl.",
		"changes":[{"type":"swap","entry":0,"exId":"0025","to":"`+swapTo+`","reps":8,"why":"The rack is busy."},
		{"type":"sets","entry":1,"sets":2,"why":"Short on time."}]}`), today, nil)
	changes := core.Records(core.List(core.Sub(ok, "proposal"), "changes"))
	if !okOf(ok) || len(changes) != 2 || core.Str(changes[0], "type") != "swap" || intOf(changes[0]["entry"]) != 0 || intOf(changes[1]["entry"]) != 1 {
		t.Fatalf("got %v", ok)
	}
	if changes[1]["before"] != float64(3) {
		t.Fatalf("before: %v", changes[1]["before"])
	}
	bad := func(ch core.Obj, msg string) {
		r := ValidateAdapt(core.Obj{"coach_contract": float64(1), "summary": "s", "changes": core.Arr{ch}}, today, nil)
		if okOf(r) || !hasErr(r, msg) {
			t.Fatalf("%v: got %v", ch, r)
		}
	}
	bad(core.Obj{"type": "skip", "entry": float64(2), "why": "x"}, "all logged")
	bad(core.Obj{"type": "weight", "entry": float64(0), "pct": float64(30), "why": "x"}, "-50 to +10")
	bad(core.Obj{"type": "swap", "entry": float64(0), "to": "nope", "why": "x"}, "library")
	bad(core.Obj{"type": "swap", "entry": float64(0), "to": "0294", "why": "x"}, "already in today")
	bad(core.Obj{"type": "move", "entry": float64(0), "place": "last", "why": "x"}, "under way")
	bad(core.Obj{"type": "sets", "entry": float64(1), "sets": float64(3), "why": "x"}, "no change")
	bad(core.Obj{"type": "reps", "entry": float64(7), "reps": float64(8), "why": "x"}, "index")
	bad(core.Obj{"type": "delete-workout", "entry": float64(1), "why": "x"}, "not allowed")
	bad(core.Obj{"type": "reps", "entry": float64(1), "reps": float64(8)}, "why")
	// An add keeps the id of the exercise it follows, so the app can find it again.
	added := ValidateAdapt(j(t, `{"coach_contract":1,"summary":"s","changes":[{"type":"add","entry":1,"to":"`+swapTo+`","why":"x"}]}`), today, nil)
	ch := core.Records(core.List(core.Sub(added, "proposal"), "changes"))[0]
	if !okOf(added) || intOf(ch["entry"]) != 1 || ch["exId"] != "0294" {
		t.Fatalf("got %v", added)
	}
	noAnchor := ValidateAdapt(j(t, `{"coach_contract":1,"summary":"s","changes":[{"type":"add","to":"`+swapTo+`","why":"x"}]}`), today, nil)
	if _, has := core.Records(core.List(core.Sub(noAnchor, "proposal"), "changes"))[0]["exId"]; has {
		t.Fatal("an add with no entry carried an exId")
	}
	twice := ValidateAdapt(j(t, `{"coach_contract":1,"summary":"s","changes":[
		{"type":"reps","entry":1,"reps":8,"why":"a"},{"type":"rest","entry":1,"rest":90,"why":"b"}]}`), today, nil)
	if !hasErr(twice, "one change per exercise") {
		t.Fatalf("got %v", twice)
	}
	if ValidateAdapt(core.Obj{"coach_contract": float64(1), "nochange": true, "reading": "Carry on."}, today, nil)["nochange"] != true {
		t.Fatal("nochange was not honoured")
	}
}

func TestValidateAdaptNamesCustomExercises(t *testing.T) {
	today := core.Obj{"entries": core.Arr{core.Obj{"id": "0001", "target": core.Obj{"sets": float64(3), "reps": float64(10), "weight": float64(20)},
		"sets": core.Arr{core.Obj{"w": float64(20), "r": float64(5), "done": false}}}}}
	r := ValidateAdapt(j(t, `{"coach_contract":1,"summary":"Rack is taken; use the sandbag.",
		"changes":[{"type":"swap","entry":0,"exId":"0001","to":"cx1","reps":10,"why":"The rack is busy."}]}`), today,
		&Ctx{CustomIDs: []string{"cx1"}, CustomNames: map[string]string{"cx1": "Sandbag carry"}})
	if !okOf(r) || core.Records(core.List(core.Sub(r, "proposal"), "changes"))[0]["toName"] != "Sandbag carry" {
		t.Fatalf("got %v", r)
	}
	// The entry's own name when the library slice left it out (the eleventh custom exercise).
	named := core.Obj{"entries": core.Arr{core.Obj{"id": "cx11", "name": "Carry 11",
		"sets": core.Arr{core.Obj{"w": float64(20), "r": float64(5), "done": false}}}}}
	r2 := ValidateAdapt(j(t, `{"coach_contract":1,"summary":"One less set today.",
		"changes":[{"type":"sets","entry":0,"exId":"cx11","sets":0,"why":"You are short on time."}]}`), named,
		&Ctx{CustomIDs: []string{"cx1"}, CustomNames: map[string]string{"cx1": "Carry 1"}})
	if !okOf(r2) || core.Records(core.List(core.Sub(r2, "proposal"), "changes"))[0]["name"] != "Carry 11" {
		t.Fatalf("got %v", r2)
	}
}

// coach-adapt.test.js: warm-up changes, explained and bounded.
func TestReviewWarmupChangesBounded(t *testing.T) {
	plan := j(t, `{"routines":[
		{"id":"push","name":"Push","ex":[{"id":"0025","sets":3,"reps":5,"weight":80,"warmup":"own","warmupRows":[{"bar":true,"reps":10},{"pct":60,"reps":5}]},
			{"id":"0294","sets":3,"reps":10,"weight":14,"warmupSets":2}]},
		{"id":"legs","name":"Legs","ex":[{"id":"0043","sets":5,"reps":5,"weight":100,"warmup":"auto"}]}],"week":{"1":"push","4":"legs"}}`)
	r := ValidateReview(j(t, `{"coach_contract":1,"summary":"s","changes":[
		{"id":"c1","type":"warmup","target":{"routineId":"push","exId":"0294"},"after":{"mode":"own","rows":[{"pct":50,"reps":10},{"pct":75,"reps":4}]},"why":"Your first curl set keeps missing a rep; two light sets first."},
		{"id":"c2","type":"warmup","target":{"routineId":"legs","exId":"0043"},"after":{"mode":"auto"},"why":"restates"}]}`), plan, nil)
	changes := core.Records(core.List(core.Sub(r, "proposal"), "changes"))
	if !okOf(r) || len(changes) != 1 || core.Str(changes[0], "id") != "c1" {
		t.Fatalf("auto on an auto slot restates the plan and must be dropped: %v", r)
	}
	if jsonOf(core.Sub(changes[0], "after")) != jsonOf(core.Obj{"mode": "own", "rows": core.Arr{core.Obj{"wp": float64(50), "r": float64(10)}, core.Obj{"wp": float64(75), "r": float64(4)}}}) {
		t.Fatalf("after: %v", changes[0]["after"])
	}
	bad := func(after core.Obj, msg string) {
		x := ValidateReview(core.Obj{"coach_contract": float64(1), "summary": "s", "changes": core.Arr{core.Obj{
			"id": "c", "type": "warmup", "target": core.Obj{"routineId": "push", "exId": "0025"}, "after": after, "why": "w"}}}, plan, nil)
		if okOf(x) || !hasErr(x, msg) {
			t.Fatalf("%v: got %v", after, x)
		}
	}
	bad(core.Obj{"mode": "hot"}, "mode")
	bad(core.Obj{"mode": "own", "rows": core.Arr{}}, "1-5")
	bad(core.Obj{"mode": "own", "rows": core.Arr{core.Obj{"pct": float64(60), "reps": float64(5)}, core.Obj{"pct": float64(40), "reps": float64(3)}}}, "climb")
	bad(core.Obj{"mode": "own", "rows": core.Arr{core.Obj{"pct": float64(120), "reps": float64(5)}}}, "0-95")
}

// coach-adapt.test.js: a programme, new or revised, over exercises of the plan.
func TestReviewProgrammeNewOrRevised(t *testing.T) {
	plan := j(t, `{"routines":[
		{"id":"push","name":"Push","ex":[{"id":"0025","sets":3,"reps":5,"weight":80}]},
		{"id":"legs","name":"Legs","ex":[{"id":"0043","sets":5,"reps":5,"weight":100}]}],
		"week":{"1":"push","4":"legs"},
		"programmes":[{"id":"p1","name":"Bench block","at":5,"weeks":[{"t":{"0025":{"pct":75}}},{"t":{"push:0025":{"pct":80,"rpe":8}}},{"deload":true}]}]}`)
	fresh := ValidateReview(j(t, `{"coach_contract":1,"summary":"s","changes":[{"id":"c1","type":"programme","target":{},"after":{
		"name":"Squat 4 weeks","weeks":[
			{"targets":[{"exId":"0043","pct":72.3}]},
			{"targets":[{"exId":"0043","pct":77.5,"rpe":8}]},
			{"rpe":8.5,"targets":[{"exId":"0043","routineId":"legs","pct":82.5}]},
			{"deload":true}]},"why":"You asked for a block before the meet."}]}`), plan, nil)
	after := core.Sub(core.Records(core.List(core.Sub(fresh, "proposal"), "changes"))[0], "after")
	if !okOf(fresh) || after["name"] != "Squat 4 weeks" {
		t.Fatalf("got %v", fresh)
	}
	weeks := core.Records(core.List(after, "weeks"))
	if jsonOf(weeks[0]) != jsonOf(core.Obj{"t": core.Obj{"0043": core.Obj{"pct": float64(72.5)}}}) ||
		jsonOf(weeks[2]) != jsonOf(core.Obj{"rpe": float64(8.5), "t": core.Obj{"legs:0043": core.Obj{"pct": float64(82.5)}}}) ||
		jsonOf(weeks[3]) != jsonOf(core.Obj{"deload": true}) {
		t.Fatalf("weeks: %v", weeks)
	}
	if core.Records(core.List(core.Sub(fresh, "proposal"), "changes"))[0]["before"] != nil {
		t.Fatal("a new programme has no before")
	}

	revise := ValidateReview(j(t, `{"coach_contract":1,"summary":"s","changes":[{"id":"c1","type":"programme","target":{"programmeId":"p1"},
		"after":{"weeks":[{"targets":[{"exId":"0025","pct":70}]}]},"why":"Your last two bench sessions missed the last set."}]}`), plan, nil)
	rev := core.Records(core.List(core.Sub(revise, "proposal"), "changes"))[0]
	if !okOf(revise) || jsonOf(rev["before"]) != jsonOf(core.Obj{"name": "Bench block", "weeks": float64(3)}) {
		t.Fatalf("revise: %v", revise)
	}
	if core.Str(core.Sub(rev, "after"), "name") != "Bench block" {
		t.Fatalf("revision lost the existing name: %v", rev["after"])
	}

	bad := func(target, after core.Obj, msg string) {
		x := ValidateReview(core.Obj{"coach_contract": float64(1), "summary": "s", "changes": core.Arr{core.Obj{
			"id": "c", "type": "programme", "target": target, "after": after, "why": "w"}}}, plan, nil)
		if okOf(x) || !hasErr(x, msg) {
			t.Fatalf("%v: got %v", after, x)
		}
	}
	bad(core.Obj{"programmeId": "gone"}, core.Obj{"weeks": core.Arr{core.Obj{}}}, "not one of plan.programmes")
	bad(core.Obj{}, core.Obj{"weeks": core.Arr{core.Obj{}}}, "name is required")
	weeks17 := core.Arr{}
	for i := 0; i < 17; i++ {
		weeks17 = append(weeks17, core.Obj{})
	}
	bad(core.Obj{}, core.Obj{"name": "x", "weeks": weeks17}, "1-16")
	bad(core.Obj{}, core.Obj{"name": "x", "weeks": core.Arr{core.Obj{"targets": core.Arr{core.Obj{"exId": "9999", "pct": float64(70)}}}}}, "exercise of the plan")
	bad(core.Obj{}, core.Obj{"name": "x", "weeks": core.Arr{core.Obj{"targets": core.Arr{core.Obj{"exId": "0043", "routineId": "push", "pct": float64(70)}}}}}, "routine of the plan")
	bad(core.Obj{}, core.Obj{"name": "x", "weeks": core.Arr{core.Obj{"targets": core.Arr{core.Obj{"exId": "0043"}}}}}, "needs pct")
	two := ValidateReview(j(t, `{"coach_contract":1,"summary":"s","changes":[
		{"id":"a","type":"programme","target":{},"after":{"name":"A","weeks":[{}]},"why":"w"},
		{"id":"b","type":"programme","target":{},"after":{"name":"B","weeks":[{}]},"why":"w"}]}`), plan, nil)
	if !hasErr(two, "one programme change") {
		t.Fatalf("got %v", two)
	}
}

// prompt-split.test.js: the week has to resolve through the routine ids the plan actually defines.
func TestPlanWeekNamingANameInsteadOfAnIDFails(t *testing.T) {
	noID := j(t, `{"coach_contract":1,"routines":[{"name":"r1","ex":[{"id":"0001","sets":3,"reps":8}]}],"week":{"1":"r1"}}`)
	checked := ValidatePlan(noID, &Ctx{DaysPerWeek: 1})
	if okOf(checked) || !hasErr(checked, `week[1] points at "r1"`) {
		t.Fatalf("got %v", checked)
	}
}
