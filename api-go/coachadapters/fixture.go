/*
The fake provider: an adapter that speaks the Coach contract without an AI account.

Two jobs, as fixture-cli.mjs has. In CI it is the whole test surface — every job outcome (a valid
plan, a valid change-set, "nothing to change", a malformed answer that the repair round rescues,
one that it cannot, a timeout, a crash) is one FIXTURE_MODE away, deterministically. On a real
instance it is a provider an owner can select to walk the entire loop before connecting a paid
account to it.

It answers from the same function the JS CLI runs, in this process rather than as a child of it:
the fixture reads only its prompt, so a process boundary would buy nothing but a copy of the
binary and a temp file. It still says Spawns() true, exactly as the JS object does, so the job
runner's privilege gate treats it the way the JS job runner does.

Deliberately dumb: it reads the payload the server built, echoes real ids back out of it, and
never tries to be a coach. Tests assert on structure.

Ported from api/coach/fixture-cli.mjs and the fixture row of api/coach/adapters/index.js.
*/
package coachadapters

import (
	"encoding/json"
	"regexp"
	"strings"

	"app/core"
)

// FixtureModeEnv is FIXTURE_MODE: the knob the sanitised job env drops, so it is read from the
// server's own environment the way index.js reads process.env.
const FixtureModeEnv = "FIXTURE_MODE"

// Fixture is the in-repo fake provider.
type Fixture struct{}

// Spawns is true, as the JS fixture says: its absence from a privilege check would be a drift.
func (Fixture) Spawns() bool { return true }

// Check is check(): the fixture is always ready.
func (Fixture) Check(cfg, env core.Obj) CheckResult { return CheckResult{OK: true, Version: "fixture"} }

// Invoke is invoke(): run the fake CLI's answer for this prompt.
func (Fixture) Invoke(opts InvokeOpts) Result {
	mode := core.Env(FixtureModeEnv)
	switch mode {
	case "timeout":
		// Never resolves — the runner kills it, so the result is the runner's timeout.
		return Result{Code: -1, TimedOut: true}
	case "crash":
		return Result{Code: 3, Stderr: "fixture: simulated crash\n"}
	case "invalid":
		return Result{Code: 0, Text: "I am afraid I cannot do that."}
	}
	text := fixtureAnswer(opts.Prompt, mode)
	return Result{Code: 0, Text: strings.TrimSpace(text)}
}

var (
	fixtureFence  = regexp.MustCompile("(?s)```json\\s*(.*?)```")
	fixtureChange = regexp.MustCompile("(?i)change-set")
	fixtureRepair = regexp.MustCompile("(?i)REPAIR REQUEST")
)

// fixtureAnswer is fixture-cli.mjs's body, minus the process: every branch ends in one object.
func fixtureAnswer(prompt, mode string) string {
	if mode == "invalid-then-valid" && !fixtureRepair.MatchString(prompt) {
		return `{"changes": "not an array"}`
	}
	// The admin card's "Test the Coach": a prompt with no payload attached, asking for one small
	// object back. Every genuine job embeds its payload in a fence, so its absence is the marker.
	if !strings.Contains(prompt, "```json") {
		return fixtureJSON(core.Obj{"coach_contract": float64(1), "ok": true})
	}
	P := core.Obj{}
	if m := fixtureFence.FindStringSubmatch(prompt); m != nil {
		if err := json.Unmarshal([]byte(m[1]), &P); err != nil {
			P = core.Obj{}
		}
	}
	kind := core.Str(P, "task")
	if kind == "" {
		kind = "create"
		if fixtureChange.MatchString(prompt) {
			kind = "review"
		}
	}

	// Well-formed JSON naming an exercise nobody has: every check upstream of the validator is
	// happy with it, and it keeps saying it on the repair round too.
	if mode == "unknown-exercise" {
		var routine any
		if routines := core.Records(core.List(core.Sub(P, "plan"), "routines")); len(routines) > 0 {
			routine = routines[0]["id"]
		}
		return fixtureJSON(core.Obj{
			"coach_contract": float64(1),
			"summary":        "One change.",
			"changes": core.Arr{core.Obj{
				"id": "c1", "type": "add-exercise",
				"target": core.Obj{"routineId": routine},
				"after":  core.Obj{"id": "not-a-real-exercise", "sets": float64(3), "reps": float64(10)},
				"why":    "An id that resolves to nothing must never reach a plan.",
			}},
		})
	}

	workouts := core.List(core.Sub(P, "window"), "workouts")
	if mode == "nochange" || (kind == "review" && len(workouts) == 0) {
		return fixtureJSON(core.Obj{
			"coach_contract": float64(1), "nochange": true,
			"reading": "Not enough new training to read anything into yet — keep logging and ask again in a week.",
		})
	}

	if kind == "create" {
		lib := core.Records(core.List(P, "library"))
		if len(lib) > 6 {
			lib = lib[:6]
		}
		ex := func(i int) core.Obj {
			n := len(lib)
			if n < 1 {
				n = 1
			}
			if len(lib) == 0 {
				return core.Obj{"id": "unknown"}
			}
			return lib[i%n]
		}
		basedOn := "No training history yet, so starting conservatively."
		if core.Truthy(core.Sub(core.Sub(P, "refine"), "previous")) {
			basedOn = "Refined from the plan you were shown."
		}
		return fixtureJSON(core.Obj{
			"coach_contract": float64(1),
			"opengym_plan":   float64(1),
			"name":           "Coach plan",
			"summary":        "A three-day full-body plan built around the equipment you listed.",
			"basedOn":        basedOn,
			"week":           core.Obj{"1": "r1", "3": "r2", "5": "r1"},
			"routines": core.Arr{
				core.Obj{
					"id": "r1", "name": "Full body A", "emoji": "💪", "prog": "linear",
					"why": "Compound-first, three sessions a week.",
					"ex": core.Arr{
						core.Obj{"id": ex(0)["id"], "sets": float64(3), "reps": float64(8), "mode": "reps", "prog": "linear", "why": "Main lower-body driver."},
						core.Obj{"id": ex(1)["id"], "sets": float64(3), "reps": float64(10), "mode": "reps", "why": "Upper-body push volume."},
						core.Obj{"id": ex(2)["id"], "sets": float64(3), "reps": float64(12), "mode": "reps", "why": "Pull, to balance the pressing."},
					},
				},
				core.Obj{
					"id": "r2", "name": "Full body B", "emoji": "🏋️", "prog": "linear",
					"why": "The same pattern, different variations.",
					"ex": core.Arr{
						core.Obj{"id": ex(3)["id"], "sets": float64(3), "reps": float64(8), "mode": "reps", "why": "Hinge pattern."},
						core.Obj{"id": ex(4)["id"], "sets": float64(3), "reps": float64(10), "mode": "reps", "why": "Vertical press."},
						core.Obj{"id": ex(5)["id"], "sets": float64(3), "reps": float64(12), "mode": "reps", "why": "Accessory work."},
					},
				},
			},
			"customEx": core.Arr{},
		})
	}

	if kind == "debrief" {
		s := core.Sub(P, "session")
		done := 0
		for _, en := range core.Records(core.List(s, "entries")) {
			for _, x := range core.Records(core.List(en, "sets")) {
				if core.Truthy(x["done"]) {
					done++
				}
			}
		}
		name := core.Str(s, "name")
		if name == "" {
			name = "The session"
		}
		day := core.Str(s, "d")
		if day == "" {
			day = "?"
		}
		minutes := "?"
		if v, ok := s["minutes"]; ok && v != nil {
			minutes = core.Text(v)
		}
		highlights := core.Arr{}
		watch := core.Arr{"First time this routine was logged — nothing to compare against yet."}
		if done > 0 {
			highlights = append(highlights, core.Text(float64(done))+" working sets completed.")
		}
		if len(core.Records(core.List(P, "previous"))) > 0 {
			watch = core.Arr{}
		}
		score := float64(3)
		if done > 0 {
			score = float64(8)
		}
		return fixtureJSON(core.Obj{
			"coach_contract": float64(1),
			"summary":        name + " on " + day + ": " + core.Text(float64(done)) + " sets done in " + minutes + " minutes.",
			"score":          score,
			"highlights":     highlights,
			"watch":          watch,
			"nextTime":       core.Arr{"Keep the same loads and add one rep where the last set had reps in reserve."},
		})
	}

	if kind == "adapt" {
		f := core.Sub(P, "focus")
		entries := core.Records(core.List(core.Sub(P, "today"), "entries"))
		at := -1
		if n, ok := f["entry"].(float64); ok {
			at = int(n)
		}
		en := core.Obj{}
		if at >= 0 && at < len(entries) {
			en = entries[at]
		}
		if len(en) == 0 {
			return fixtureJSON(core.Obj{"coach_contract": float64(1), "nochange": true, "reading": "No exercise to look at."})
		}
		open := 0
		for _, s := range core.Records(core.List(en, "sets")) {
			if !core.Truthy(s["warmup"]) && !core.Truthy(s["done"]) {
				open++
			}
		}
		inSession := map[string]bool{}
		for _, x := range entries {
			inSession[core.Str(x, "id")] = true
		}
		swapTo := ""
		for _, e := range core.Records(core.List(P, "library")) {
			if !inSession[core.Str(e, "id")] {
				swapTo = core.Str(e, "id")
				break
			}
		}
		changes := core.Arr{}
		reason := core.Str(f, "reason")
		if reason == "pain" && swapTo != "" {
			changes = append(changes, core.Obj{"type": "swap", "entry": float64(at), "exId": core.Str(en, "id"), "to": swapTo,
				"why": "It hurts, so the sets left go to a movement that spares it."})
		} else {
			left := open - 1
			if left < 0 {
				left = 0
			}
			changes = append(changes, core.Obj{"type": "sets", "entry": float64(at), "exId": core.Str(en, "id"), "sets": float64(left),
				"why": "One set less keeps the session doable today."})
		}
		if reason == "pain" && open > 0 {
			other := 0
			if at == 0 {
				other = 1
			}
			changes = append(changes, core.Obj{"type": "rest", "entry": float64(other), "rest": float64(120), "why": "A longer break before the next one."})
		}
		// A change on an exercise whose sets are all done is dropped, as the JS filter does.
		kept := core.Arr{}
		for _, c := range core.Records(changes) {
			idx := int(core.Num(c, "entry"))
			if idx < 0 || idx >= len(entries) {
				continue
			}
			hasOpen := false
			for _, s := range core.Records(core.List(entries[idx], "sets")) {
				if !core.Truthy(s["warmup"]) && !core.Truthy(s["done"]) {
					hasOpen = true
				}
			}
			if hasOpen {
				kept = append(kept, c)
			}
		}
		id := core.Str(en, "name")
		if id == "" {
			id = core.Str(en, "id")
		}
		return fixtureJSON(core.Obj{
			"coach_contract": float64(1),
			"summary":        "For " + id + ": " + core.Text(float64(len(changes))) + " change(s).",
			"changes":        kept,
		})
	}

	// review
	routines := core.Records(core.List(core.Sub(P, "plan"), "routines"))
	routine := core.Obj{}
	if len(routines) > 0 {
		routine = routines[0]
	}
	first := core.Obj{}
	if exs := core.Records(core.List(routine, "ex")); len(exs) > 0 {
		first = exs[0]
	}
	changes := core.Arr{}
	if len(routine) > 0 && len(first) > 0 {
		sets := float64(3)
		if n, ok := first["sets"].(float64); ok && n != 0 {
			sets = n
		}
		reps := float64(10)
		if n, ok := first["reps"].(float64); ok {
			reps = n
		}
		firstChange := core.Obj{"id": "c1", "type": "sets", "target": core.Obj{"routineId": routine["id"], "exId": first["id"]},
			"after": sets + 1,
			"why":   "Every set hit its target for three sessions running — one more set is the smallest useful step up."}
		if first["sets"] != nil {
			firstChange["before"] = first["sets"]
		}
		changes = append(changes,
			firstChange,
			core.Obj{"id": "c2", "type": "reps", "target": core.Obj{"routineId": routine["id"], "exId": first["id"]},
				"before": reps, "after": reps,
				"why": "Rep target stays where it is while the extra set beds in."},
		)
	}
	summary := "Plan looks right for now."
	if len(changes) > 0 {
		summary = "One change: a little more volume where you are clearly ready for it."
	}
	return fixtureJSON(core.Obj{
		"coach_contract": float64(1),
		"summary":        summary,
		"evidence": core.Obj{
			"from":     core.Sub(P, "window")["from"],
			"to":       core.Sub(P, "window")["to"],
			"sessions": float64(len(workouts)),
		},
		"changes": changes,
		"notes":   core.Arr{"Body weight has been flat for four weeks — if the goal is to gain, that is the lever, not the plan."},
	})
}

// fixtureJSON is JSON.stringify(obj, null, 2) + '\n'.
func fixtureJSON(v any) string {
	b, err := core.MarshalIndent(v)
	if err != nil {
		return "{}"
	}
	return string(b) + "\n"
}
