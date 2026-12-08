// The in-repo fake provider: the same answer for every FIXTURE_MODE the JS CLI has, and a plan
// that the real pipeline accepts. Ported from api/coach/fixture-cli.mjs's branches; the modes are
// driven by jobs.test.js and server tests in the units that own the job runner.
package coachadapters

import (
	"encoding/json"
	"strings"
	"testing"

	"app/coachpayload"
	"app/coachpipeline"
	"app/core"
)

// flatPrompt is what the pipeline hands a spawning adapter: the rules, the separator, the payload
// in a fence.
func flatPrompt(payload core.Obj) string {
	body, _ := core.Marshal(payload)
	return "RULES\n\n---\n\n## Payload\n\n```json\n" + string(body) + "\n```\n"
}

func fixtureText(t *testing.T, r Result) core.Obj {
	t.Helper()
	var out core.Obj
	if err := json.Unmarshal([]byte(r.Text), &out); err != nil {
		t.Fatalf("%v in %q", err, r.Text)
	}
	return out
}

func TestTheFixtureAnswersEveryModeTheJSCliHas(t *testing.T) {
	create := core.Obj{"task": "create", "library": core.Arr{
		core.Obj{"id": "0001"}, core.Obj{"id": "0002"}, core.Obj{"id": "0003"},
		core.Obj{"id": "0004"}, core.Obj{"id": "0005"}, core.Obj{"id": "0006"},
	}}
	review := core.Obj{"task": "review", "plan": core.Obj{"routines": core.Arr{
		core.Obj{"id": "r1", "name": "Push", "ex": core.Arr{core.Obj{"id": "0001", "sets": float64(3), "reps": float64(8)}}},
	}}, "window": core.Obj{"from": "2026-01-01", "to": "2026-01-28", "workouts": core.Arr{core.Obj{"id": "w1"}}}}

	// create: a plan naming six real library ids.
	t.Setenv("FIXTURE_MODE", "")
	r := Fixture{}.Invoke(InvokeOpts{Prompt: flatPrompt(create)})
	if r.Code != 0 || r.SpawnError || r.TimedOut {
		t.Fatalf("got %+v", r)
	}
	plan := fixtureText(t, r)
	if plan["opengym_plan"] != float64(1) || len(core.Records(core.List(plan, "routines"))) != 2 {
		t.Fatalf("got %v", plan)
	}
	first := core.Records(core.List(core.Records(core.List(plan, "routines"))[0], "ex"))
	if len(first) != 3 || core.Str(first[0], "id") != "0001" {
		t.Fatalf("got %v", first)
	}

	// review with a workout in the window: the two changes jobs.test.js expects.
	reviewAnswer := fixtureText(t, Fixture{}.Invoke(InvokeOpts{Prompt: flatPrompt(review)}))
	changes := core.Records(core.List(reviewAnswer, "changes"))
	if len(changes) != 2 || core.Str(changes[0], "type") != "sets" || core.Str(core.Sub(changes[0], "target"), "exId") != "0001" {
		t.Fatalf("got %v", changes)
	}

	// A review with nothing new to read is "nothing to change".
	empty := fixtureText(t, Fixture{}.Invoke(InvokeOpts{Prompt: flatPrompt(core.Obj{"task": "review", "plan": review["plan"], "window": core.Obj{"workouts": core.Arr{}}})}))
	if !core.Truthy(empty["nochange"]) {
		t.Fatalf("got %v", empty)
	}

	// debrief echoes the session it was given.
	session := core.Obj{
		"task": "debrief",
		"session": core.Obj{
			"name": "Push", "d": "2026-10-06", "minutes": float64(52),
			"entries": core.Arr{core.Obj{"sets": core.Arr{core.Obj{"done": true}, core.Obj{"done": true}}}},
		},
	}
	debrief := fixtureText(t, Fixture{}.Invoke(InvokeOpts{Prompt: flatPrompt(session)}))
	if !strings.Contains(core.Str(debrief, "summary"), "Push on 2026-10-06: 2 sets done in 52 minutes.") {
		t.Fatalf("got %v", debrief)
	}

	// adapt: one set less on the open exercise, and never a change to logged work.
	adapt := fixtureText(t, Fixture{}.Invoke(InvokeOpts{Prompt: flatPrompt(core.Obj{
		"task":  "adapt",
		"focus": core.Obj{"entry": float64(0), "reason": "busy"},
		"today": core.Obj{"entries": core.Arr{core.Obj{"id": "0001", "name": "Squat", "sets": core.Arr{
			core.Obj{"done": true}, core.Obj{"done": false}, core.Obj{"done": false},
		}}}},
		"library": core.Arr{core.Obj{"id": "0009"}},
	})}))
	ac := core.Records(core.List(adapt, "changes"))
	if len(ac) != 1 || core.Str(ac[0], "type") != "sets" || core.Num(ac[0], "sets") != 1 {
		t.Fatalf("got %v", adapt)
	}

	// unknown-exercise: well-formed, and names an id nobody has.
	t.Setenv("FIXTURE_MODE", "unknown-exercise")
	u := fixtureText(t, Fixture{}.Invoke(InvokeOpts{Prompt: flatPrompt(review)}))
	if got := core.Str(core.Sub(core.Records(core.List(u, "changes"))[0], "after"), "id"); got != "not-a-real-exercise" {
		t.Fatalf("got %q", got)
	}

	// invalid-then-valid: garbage first, a valid answer once the repair marker arrives.
	t.Setenv("FIXTURE_MODE", "invalid-then-valid")
	garbage := Fixture{}.Invoke(InvokeOpts{Prompt: flatPrompt(review)})
	if garbage.Text != `{"changes": "not an array"}` {
		t.Fatalf("got %q", garbage.Text)
	}
	repaired := Fixture{}.Invoke(InvokeOpts{Prompt: "REPAIR REQUEST\n" + flatPrompt(review)})
	if !strings.Contains(repaired.Text, `"changes"`) {
		t.Fatalf("got %q", repaired.Text)
	}
}

func TestTheFixtureFailsTheWaysItsModesName(t *testing.T) {
	t.Setenv("FIXTURE_MODE", "timeout")
	if r := (Fixture{}).Invoke(InvokeOpts{Prompt: "x"}); !r.TimedOut {
		t.Fatalf("got %+v", r)
	}
	t.Setenv("FIXTURE_MODE", "crash")
	if r := (Fixture{}).Invoke(InvokeOpts{Prompt: "x"}); r.Code != 3 || !strings.Contains(r.Stderr, "simulated crash") {
		t.Fatalf("got %+v", r)
	}
	t.Setenv("FIXTURE_MODE", "invalid")
	if r := (Fixture{}).Invoke(InvokeOpts{Prompt: "x"}); r.Code != 0 || r.Text != "I am afraid I cannot do that." {
		t.Fatalf("got %+v", r)
	}
}

func TestTheFixturesPlanPassesTheRealPipeline(t *testing.T) {
	t.Setenv("FIXTURE_MODE", "")
	S := core.Obj{
		"routines": core.Arr{}, "week": core.Obj{}, "workouts": core.Arr{}, "bodyweight": core.Arr{},
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": "2026-01-01T00:00:00.000Z", "version": float64(1)},
			"profile": core.Obj{"goal": "muscle", "daysPerWeek": float64(3), "equipment": core.Arr{"barbell", "dumbbell"}},
		},
	}
	p, err := coachpayload.Build(S, coachpayload.Options{Handle: "hhhhhhhhhhhhhhhh", Kind: "create"})
	if err != nil {
		t.Fatal(err)
	}
	a := coachpipeline.Adapter{Spawns: true, Invoke: func(req coachpipeline.Request) coachpipeline.Result {
		r := Fixture{}.Invoke(InvokeOpts{Prompt: req.Prompt, Model: req.Model, TimeoutMs: req.TimeoutMs})
		return coachpipeline.Result{Code: r.Code, Text: r.Text, Stderr: r.Stderr, TimedOut: r.TimedOut, SpawnError: r.SpawnError}
	}}
	got := coachpipeline.Run(coachpipeline.Options{Adapter: a, Kind: "create", Payload: p})
	if !got.OK {
		t.Fatalf("%v", got.Errors)
	}
	bundle := core.Sub(got.Result, "bundle")
	if len(core.Records(core.List(bundle, "routines"))) != 2 {
		t.Fatalf("got %v", got.Result)
	}
}
