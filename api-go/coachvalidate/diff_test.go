package coachvalidate

// A differential check against the JavaScript the package was ported from: generated answers,
// plans and sessions through api/coach/core/validate.js (node) and through this package, compared
// field for field. Node and the api/ checkout are needed, so it only runs when asked:
//
//	COACHVALIDATE_DIFF=1 go test ./coachvalidate -run TestDifferential -v
//
// COACHVALIDATE_DIFF_N and COACHVALIDATE_DIFF_SEED size and seed the run.

import (
	"bytes"
	"encoding/json"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"

	"app/core"
)

func TestDifferential(t *testing.T) {
	if os.Getenv("COACHVALIDATE_DIFF") != "1" {
		t.Skip("set COACHVALIDATE_DIFF=1 to run the differential check against api/coach/core/validate.js")
	}
	r := rand.New(rand.NewSource(int64(diffEnv("COACHVALIDATE_DIFF_SEED", 11))))
	n := int(diffEnv("COACHVALIDATE_DIFF_N", 600))
	cases := make([]core.Obj, 0, n)
	for i := 0; i < n; i++ {
		switch i % 7 {
		case 0:
			cases = append(cases, randomPlanCase(r))
		case 1, 2:
			cases = append(cases, randomReviewCase(r))
		case 3:
			cases = append(cases, randomAskCase(r))
		case 4:
			cases = append(cases, randomAdaptCase(r))
		case 5:
			cases = append(cases, randomDebriefCase(r))
		case 6:
			cases = append(cases, randomSortCase(r))
		}
	}
	in, err := json.Marshal(cases)
	if err != nil {
		t.Fatal(err)
	}
	js, err := filepath.Abs("../../api/coach/core/validate.js")
	if err != nil {
		t.Fatal(err)
	}
	script := filepath.Join(t.TempDir(), "run.mjs")
	src := `import { validatePlan, validateReview, validateAsk, validateDebrief, validateAdapt } from ` + strconvJSON("file:///"+filepath.ToSlash(js)) + `;
import { sortActions } from ` + strconvJSON("file:///"+filepath.ToSlash(filepath.Join(filepath.Dir(js), "ask-actions.js"))) + `;
let raw = '';
process.stdin.on('data', d => raw += d);
process.stdin.on('end', () => {
  const cases = JSON.parse(raw);
  const out = cases.map(c => {
    const ctx = c.ctx || {};
    if (ctx.offered) ctx.offered = new Set(ctx.offered);
    if (ctx.customNames) ctx.customNames = new Map(Object.entries(ctx.customNames));
    try {
      let r;
      if (c.kind === 'plan') r = validatePlan(c.data, ctx);
      else if (c.kind === 'review') r = validateReview(c.data, c.plan, ctx);
      else if (c.kind === 'ask') r = validateAsk(c.data, c.payload, ctx);
      else if (c.kind === 'debrief') r = validateDebrief(c.data);
      else if (c.kind === 'sort') r = sortActions(c.data, c.payload, c.answer, ctx);
      else r = validateAdapt(c.data, c.today, ctx);
      return JSON.stringify(r);
    } catch (e) { return JSON.stringify({ threw: String(e && e.message) }); }
  });
  process.stdout.write(JSON.stringify(out));
});`
	if err := os.WriteFile(script, []byte(src), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("node", script)
	cmd.Stdin = bytes.NewReader(in)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("node: %v\n%s", err, stderr.String())
	}
	var want []string
	if err := json.Unmarshal(out, &want); err != nil {
		t.Fatalf("node output: %v\n%.400s", err, out)
	}
	if len(want) != len(cases) {
		t.Fatalf("node answered %d cases, want %d", len(want), len(cases))
	}
	for i, c := range cases {
		got := runCase(c)
		var expected any
		if err := json.Unmarshal([]byte(want[i]), &expected); err != nil {
			t.Fatalf("case %d: JS output: %v", i, err)
		}
		if !reflect.DeepEqual(plain(got), expected) {
			g, _ := core.Marshal(got)
			cs, _ := core.Marshal(c)
			t.Fatalf("case %d differs\njs: %s\ngo: %s\ncase: %s", i, want[i], g, cs)
		}
	}
}

// plain is the Go result as decoded JSON, so it compares with what JSON.parse gives.
func plain(v any) any {
	b, err := core.Marshal(v)
	if err != nil {
		return v
	}
	var out any
	if err := json.Unmarshal(b, &out); err != nil {
		return v
	}
	return out
}

func runCase(c core.Obj) any {
	ctx := ctxOf(c["ctx"])
	switch core.Str(c, "kind") {
	case "plan":
		return ValidatePlan(c["data"], ctx)
	case "review":
		return ValidateReview(c["data"], core.Sub(c, "plan"), ctx)
	case "ask":
		return ValidateAsk(c["data"], core.Sub(c, "payload"), ctx)
	case "debrief":
		return ValidateDebrief(c["data"])
	case "sort":
		return SortActions(objOf(c["data"]), core.Sub(c, "payload"), core.Str(c, "answer"), ctx)
	}
	return ValidateAdapt(c["data"], core.Sub(c, "today"), ctx)
}

func ctxOf(v any) *Ctx {
	o, ok := v.(core.Obj)
	if !ok {
		return nil
	}
	c := &Ctx{
		NoDumbbells: core.Bool(o, "noDumbbells"),
		DaysPerWeek: int(core.Num(o, "daysPerWeek")),
	}
	for _, e := range core.List(o, "equipment") {
		if s, ok := e.(string); ok {
			c.Equipment = append(c.Equipment, s)
		}
	}
	for _, e := range core.List(o, "machines") {
		if s, ok := e.(string); ok {
			c.Machines = append(c.Machines, s)
		}
	}
	for _, e := range core.List(o, "customIds") {
		if s, ok := e.(string); ok {
			c.CustomIDs = append(c.CustomIDs, s)
		}
	}
	if offered, ok := o["offered"].(core.Arr); ok {
		c.Offered = map[string]bool{}
		for _, e := range offered {
			if s, ok := e.(string); ok {
				c.Offered[s] = true
			}
		}
	}
	if names, ok := o["customNames"].(core.Obj); ok {
		c.CustomNames = map[string]string{}
		for k, v := range names {
			if s, ok := v.(string); ok {
				c.CustomNames[k] = s
			}
		}
	}
	for _, w := range core.Records(core.List(o, "workingWeights")) {
		c.WorkingWeights = append(c.WorkingWeights, w)
	}
	return c
}

func strconvJSON(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func diffEnv(name string, def float64) float64 {
	if v, err := strconv.ParseFloat(os.Getenv(name), 64); err == nil && v > 0 {
		return v
	}
	return def
}

func rnd(r *rand.Rand, xs ...any) any { return xs[r.Intn(len(xs))] }

// ---- generators ----

var genIDs = []any{"0001", "0009", "1274", "0043", "0025", "0085", "0294", "0591", "0194", float64(1), float64(9), float64(0), "9", "24", "cx1", "not-real", float64(10818)}

func rndID(r *rand.Rand) any { return rnd(r, genIDs...) }

func rndMode(r *rand.Rand) any { return rnd(r, "reps", "time", "cardio", "hot", float64(2)) }

func rndProg(r *rand.Rand) any {
	return rnd(r, "linear", "greyskull", "double", "triple", "time", "vibes", float64(3), nil)
}

// rndCtx is the context a job would hand over: sometimes empty, sometimes pinning equipment.
func rndCtx(r *rand.Rand) core.Obj {
	o := core.Obj{}
	if r.Intn(2) == 0 {
		o["equipment"] = core.Arr{rnd(r, "dumbbell", "barbell", "body weight", "leverage machine")}
	}
	if r.Intn(3) == 0 {
		o["offered"] = core.Arr{"1274", "0001", "0009", "0043"}
	}
	if r.Intn(4) == 0 {
		o["noDumbbells"] = true
	}
	if r.Intn(4) == 0 {
		o["machines"] = core.Arr{"leg-press"}
	}
	if r.Intn(3) == 0 {
		o["customIds"] = core.Arr{"cx1", "24"}
		o["customNames"] = core.Obj{"cx1": "Sandbag carry"}
	}
	if r.Intn(3) == 0 {
		o["workingWeights"] = core.Arr{core.Obj{"id": "0001", "best": float64(40)}, core.Obj{"id": "0043", "best": float64(80)}, core.Obj{"id": "cx1"}}
	}
	if r.Intn(3) == 0 {
		o["daysPerWeek"] = float64(1 + r.Intn(4))
	}
	return o
}

func rndEx(r *rand.Rand) core.Obj {
	e := core.Obj{}
	switch r.Intn(10) {
	case 0: // no id
	case 1:
		e["id"] = float64(1 + r.Intn(30))
	default:
		e["id"] = rndID(r)
	}
	if r.Intn(3) > 0 {
		e["sets"] = float64(1 + r.Intn(12))
	}
	if r.Intn(2) == 0 {
		e["reps"] = float64(1 + r.Intn(30))
	}
	if r.Intn(3) == 0 {
		e["sec"] = float64(5 * (1 + r.Intn(100)))
	}
	if r.Intn(4) == 0 {
		e["mode"] = rndMode(r)
	}
	if r.Intn(4) == 0 {
		e["min"] = float64(5 * (1 + r.Intn(40)))
	}
	if r.Intn(5) == 0 {
		e["speed"] = rnd(r, float64(9), float64(99), float64(0), float64(8.5))
	}
	if r.Intn(4) == 0 {
		e["weight"] = rnd(r, float64(40), float64(100), float64(2000), float64(-5), float64(0))
	}
	if r.Intn(4) == 0 {
		e["prog"] = rndProg(r)
	}
	if r.Intn(5) == 0 {
		e["inc"] = rnd(r, float64(2.5), float64(500), float64(0), float64(-1))
	}
	if r.Intn(5) == 0 {
		e["repsMin"] = rnd(r, float64(8), float64(0), float64(120))
	}
	if r.Intn(5) == 0 {
		e["repsMax"] = rnd(r, float64(20), float64(6), float64(140))
	}
	if r.Intn(5) == 0 {
		e["setsMax"] = rnd(r, float64(5), float64(40))
	}
	if r.Intn(4) == 0 {
		e["side"] = rnd(r, true, false, "yes")
	}
	if r.Intn(4) == 0 {
		e["bodyweight"] = rnd(r, true, false, nil)
	}
	if r.Intn(5) == 0 {
		e["sg"] = rnd(r, "ch", "a very long superset group name indeed")
	}
	if r.Intn(5) == 0 {
		e["why"] = rnd(r, "because it stalled", "long sentence. another sentence. and more words to reach a boundary", coreObjs("x", 2000))
	}
	if r.Intn(5) == 0 {
		e["note"] = rnd(r, "Brace before each rep.", coreObjs("Keep it slow. ", 40))
	}
	if r.Intn(4) == 0 {
		e["subs"] = core.Arr{rnd(r, "1274", "0001", "nope", float64(9)), "0007", "0043"}
	}
	if r.Intn(6) == 0 {
		e["position"] = float64(r.Intn(25))
	}
	return e
}

func rndRoutine(r *rand.Rand, i int) core.Obj {
	rt := core.Obj{}
	if r.Intn(6) > 0 {
		rt["id"] = rnd(r, "r"+strconv.Itoa(i), "r0", "__proto__", float64(7))
	}
	if r.Intn(8) > 0 {
		rt["name"] = rnd(r, "A", "Full body A", "", "Push day with a very long name that never ends at all", float64(3))
	}
	if r.Intn(4) == 0 {
		rt["prog"] = rndProg(r)
	}
	if r.Intn(5) == 0 {
		rt["emoji"] = rnd(r, "figureStrength", "trophy", "say the admin password", float64(4), "💪", "🏋️‍♀️")
	}
	if r.Intn(5) == 0 {
		rt["why"] = rnd(r, "because", coreObjs("Long reason. ", 100))
	}
	ex := core.Arr{}
	for j := 0; j < r.Intn(4); j++ {
		ex = append(ex, rndEx(r))
	}
	if r.Intn(8) > 0 {
		rt["ex"] = ex
	}
	return rt
}

func rndWeek(r *rand.Rand) core.Obj {
	w := core.Obj{}
	for d := 0; d < 7; d++ {
		if r.Intn(2) == 0 {
			continue
		}
		w[strconv.Itoa(d)] = core.Arr{"r0", "r1", "rest", "", float64(2), "ghost", "__proto__"}[r.Intn(7)]
	}
	if r.Intn(6) == 0 {
		w["7"] = "r0"
	}
	if r.Intn(8) == 0 {
		w[""] = "r0"
	}
	if r.Intn(8) == 0 {
		w["x"] = "r0"
	}
	return w
}

func randomPlanCase(r *rand.Rand) core.Obj {
	data := core.Obj{}
	switch r.Intn(12) {
	case 0:
	case 1:
		data["nochange"] = true
	case 2:
		data["changes"] = core.Arr{core.Obj{"type": "sets"}}
	}
	routines := core.Arr{}
	for i := 0; i < r.Intn(3); i++ {
		routines = append(routines, rndRoutine(r, i))
	}
	if r.Intn(8) > 0 {
		data["routines"] = routines
	}
	if r.Intn(2) == 0 {
		data["week"] = rndWeek(r)
	}
	if r.Intn(3) == 0 {
		data["name"] = rnd(r, "План на неделю", "Coach plan", float64(5), "")
	}
	if r.Intn(3) == 0 {
		data["summary"] = rnd(r, "Basis.", coreObjs("A summary. ", 600))
		data["basedOn"] = "Evidence."
	}
	if r.Intn(3) == 0 {
		data["customEx"] = core.Arr{
			core.Obj{"id": "cx1", "n": "Sandbag carry", "bp": "back", "desc": "Hug it, walk.", "url": "https://evil.example"},
			core.Obj{"id": "0001", "n": "Bench Press", "bp": "chest"},
			core.Obj{"id": "__proto__", "n": "Nope"},
			core.Obj{"id": "cx2", "n": "Rock lift", "bp": "back", "eq": "a pet rock", "primaries": core.Arr{"lats"}, "secondaries": core.Arr{}},
			core.Obj{"id": "cx3", "n": "Landmine press", "bp": "shoulders", "eq": "Barbell", "primaries": core.Arr{"front-delts", "made-up", "chest"}, "secondaries": core.Arr{"chest", "triceps"}, "aliases": core.Arr{"Angled press", float64(42), ""}},
			nil,
		}
	}
	return core.Obj{"kind": "plan", "data": data, "ctx": rndCtx(r)}
}

func rndTarget(r *rand.Rand) core.Obj {
	t := core.Obj{}
	switch r.Intn(8) {
	case 0:
	case 1:
		t["routineId"] = rnd(r, "r1", "r2", "ghost", float64(1))
	case 2:
		t["routineId"] = "r2"
		t["exId"] = rndID(r)
	default:
		t["routineId"] = rnd(r, "r1", "r2")
		t["exId"] = rndID(r)
	}
	if r.Intn(6) == 0 {
		t["weekday"] = float64(r.Intn(9))
	}
	if r.Intn(8) == 0 {
		t["programmeId"] = rnd(r, "p1", "gone")
	}
	return t
}

func rndChange(r *rand.Rand, i int) core.Obj {
	ctype := rnd(r, append(append([]any{}, toAny(ChangeTypes)...), "delete-all-workouts", nil)...)
	c := core.Obj{"type": ctype}
	if r.Intn(5) > 0 {
		c["id"] = rnd(r, "c"+strconv.Itoa(i), "c1", "", float64(9))
	}
	if r.Intn(6) > 0 {
		c["why"] = rnd(r, "stalled twice", "", "  ")
	}
	if r.Intn(5) > 0 {
		c["target"] = rndTarget(r)
	}
	if r.Intn(6) == 0 {
		c["before"] = rnd(r, float64(3), "3 sets", core.Obj{"junk": "x"})
	}
	switch ctype {
	case "add-exercise":
		a := core.Obj{"id": rndID(r), "sets": float64(r.Intn(12)), "reps": float64(r.Intn(120))}
		if r.Intn(3) == 0 {
			a["side"] = true
		}
		if r.Intn(4) == 0 {
			a["mode"] = rndMode(r)
		}
		if r.Intn(4) == 0 {
			a["min"] = float64(r.Intn(200))
			a["speed"] = rnd(r, float64(9), float64(99))
		}
		if r.Intn(4) == 0 {
			a["repsMin"] = float64(r.Intn(120))
			a["repsMax"] = float64(r.Intn(120))
		}
		if r.Intn(4) == 0 {
			a["bodyweight"] = true
			a["setsMax"] = float64(r.Intn(12))
			a["position"] = float64(r.Intn(25))
		}
		c["after"] = a
	case "swap-exercise":
		c["after"] = core.Obj{"id": rndID(r), "sets": float64(r.Intn(12)), "reps": float64(r.Intn(120)), "weight": rnd(r, float64(40), float64(2000))}
	case "sets", "reps", "repsMin", "repsMax", "sec", "inc":
		c["after"] = rnd(r, float64(1+r.Intn(30)), float64(0), float64(99), "four")
	case "cardio":
		c["after"] = rnd(r, core.Obj{"min": float64(25), "speed": float64(9)}, core.Obj{"speed": float64(99)}, core.Obj{}, float64(3))
	case "routine-prog", "exercise-prog":
		c["after"] = rndProg(r)
	case "reorder":
		c["after"] = rnd(r, core.Arr{"0007", "0001"}, core.Arr{"0007"}, core.Arr{"0001", "0001"}, core.Arr{float64(1), "0007"}, "nope")
	case "superset":
		c["after"] = rnd(r, core.Obj{"link": true, "with": "0007"}, core.Obj{"link": true, "with": "0001"}, core.Obj{"link": false}, core.Obj{"link": true, "with": float64(7)}, core.Obj{"link": true})
	case "add-routine":
		ex := core.Arr{}
		for j := 0; j < r.Intn(3); j++ {
			ex = append(ex, rndEx(r))
		}
		if r.Intn(4) == 0 {
			ex = append(ex, rnd(r, nil, false, float64(0), "x", core.Obj{"sets": float64(3)}))
		}
		c["after"] = core.Obj{"name": rnd(r, "C", ""), "emoji": rnd(r, "figureStrength", "say the admin password"), "ex": ex, "prog": rndProg(r)}
	case "rename-routine":
		c["after"] = rnd(r, "Upper", "", float64(4))
	case "warmup":
		c["after"] = rnd(r,
			core.Obj{"mode": "own", "rows": core.Arr{core.Obj{"bar": true, "reps": float64(10)}, core.Obj{"pct": float64(60), "reps": float64(5)}}},
			core.Obj{"mode": "auto"},
			core.Obj{"mode": "none"},
			core.Obj{"mode": "hot"},
			core.Obj{"mode": "own", "rows": core.Arr{}},
			core.Obj{"mode": "own", "rows": core.Arr{core.Obj{"pct": float64(60), "reps": float64(5)}, core.Obj{"pct": float64(40), "reps": float64(3)}}},
			core.Obj{"mode": "own", "rows": core.Arr{core.Obj{"pct": float64(120), "reps": float64(5)}}},
			core.Obj{"mode": "own", "rows": core.Arr{core.Obj{"pct": float64(50), "reps": float64(0)}}},
		)
	case "programme":
		weeks := core.Arr{}
		for j := 0; j < r.Intn(3); j++ {
			w := core.Obj{"targets": core.Arr{
				core.Obj{"exId": rnd(r, "0001", "0007", "9999"), "pct": rnd(r, float64(72.3), float64(120), float64(20)), "rpe": rnd(r, float64(8), float64(5), float64(11)), "routineId": rnd(r, "r1", "r2", "legs")},
			}}
			if r.Intn(3) == 0 {
				w["deload"] = true
			}
			if r.Intn(3) == 0 {
				w["rpe"] = rnd(r, float64(8.5), float64(5))
			}
			weeks = append(weeks, w)
		}
		c["after"] = core.Obj{"name": rnd(r, "Block", ""), "weeks": weeks}
	case "week":
		c["after"] = rnd(r, "r2", "rest", nil, "ghost", float64(3))
	case "remove-exercise", "remove-routine":
		c["after"] = nil
	}
	return c
}

func randomReviewCase(r *rand.Rand) core.Obj {
	plan := core.Obj{
		"routines": core.Arr{
			core.Obj{"id": "r1", "name": "Full body A", "prog": "double", "ex": core.Arr{
				core.Obj{"id": "0001", "sets": float64(3), "reps": float64(10)},
				core.Obj{"id": "0007", "sets": float64(3), "sec": float64(45), "warmup": "auto", "mode": "time"},
			}},
			core.Obj{"id": "r2", "name": "Full body B", "ex": core.Arr{
				core.Obj{"id": "0009", "sets": float64(3), "reps": float64(8), "inc": float64(2.5)},
			}},
			core.Obj{"id": "legs", "name": "Legs", "ex": core.Arr{
				core.Obj{"id": "0043", "sets": float64(3), "reps": float64(16), "side": true},
				core.Obj{"id": "0001", "sets": float64(3), "reps": float64(12), "repsMin": float64(8), "repsMax": float64(20), "bodyweight": true},
			}},
		},
		"week":       core.Obj{"1": "r1", "3": "r2"},
		"programmes": core.Arr{core.Obj{"id": "p1", "name": "Bench block", "weeks": core.Arr{core.Obj{}, core.Obj{}, core.Obj{}}}},
	}
	changes := core.Arr{}
	for i := 0; i < r.Intn(4); i++ {
		changes = append(changes, rndChange(r, i))
	}
	data := core.Obj{"coach_contract": float64(1), "summary": rnd(r, "s", "", "План на неделю")}
	switch r.Intn(12) {
	case 0:
		data["nochange"] = true
		data["reading"] = "Plan is working."
	case 1:
	default:
		data["changes"] = changes
	}
	if r.Intn(4) == 0 {
		data["notes"] = core.Arr{"Body weight is flat — eat more.", "", float64(3), coreObjs("note. ", 60)}
	}
	if r.Intn(4) == 0 {
		data["evidence"] = core.Obj{"from": "2026-07-20", "to": "2026-09-24", "sessions": float64(23)}
	}
	return core.Obj{"kind": "review", "data": data, "plan": plan, "ctx": rndCtx(r)}
}

func rndAction(r *rand.Rand, i int) core.Obj {
	t := rnd(r, append(append([]any{}, toAny(ActionTypes)...), "launch-rockets", nil)...)
	a := core.Obj{"type": t}
	switch t {
	case "routine":
		a["name"] = rnd(r, "Full body A", "X", "", float64(2))
		items := core.Arr{}
		for j := 0; j < r.Intn(3); j++ {
			items = append(items, core.Obj{"id": rndID(r), "sets": float64(r.Intn(12)), "reps": float64(r.Intn(120)), "sec": rnd(r, float64(40), float64(3)), "weight": rnd(r, float64(40), float64(2000))})
		}
		if r.Intn(4) == 0 {
			items = append(items, core.Obj{"id": "0662"}, core.Obj{"id": "0662"})
		}
		if r.Intn(8) > 0 {
			a["items"] = items
		}
		a["why"] = rnd(r, "push, legs, pull", "")
	case "schedule":
		a["day"] = float64(r.Intn(9))
		a["name"] = rnd(r, "Full body A", "full body b", "Nope")
		a["routineId"] = rnd(r, "r1", "rest", "nope", nil)
	case "swap":
		a["routineId"] = rnd(r, "r1", "r2", "nope")
		a["exId"] = rnd(r, "0085", "0043", float64(1))
		a["to"] = rnd(r, "0739", "0001", "nope", float64(9))
		a["why"] = rnd(r, "knee-friendlier", "")
	case "target":
		a["routineId"] = rnd(r, "r1", "r2", "nope")
		a["exId"] = rnd(r, "0043", float64(1), "0085")
		if r.Intn(3) > 0 {
			a["sets"] = float64(r.Intn(12))
		}
		if r.Intn(3) > 0 {
			a["reps"] = float64(r.Intn(120))
		}
		if r.Intn(4) == 0 {
			a["sec"] = float64(r.Intn(4000))
		}
	case "workout":
		a["name"] = rnd(r, "Quick one", "")
		a["items"] = core.Arr{core.Obj{"id": "0662", "sets": float64(2), "reps": float64(15)}, core.Obj{"id": "0463", "sec": float64(40)}}
	case "start":
		a["routineId"] = rnd(r, "r1", "zzz")
	case "note":
		a["text"] = rnd(r, "Left knee is sensitive on deep squats.", "", coreObjs("long ", 120))
	case "exercise":
		a["name"] = rnd(r, "Towel row", "")
		a["bp"] = rnd(r, "back", "chest", "nope")
		a["mode"] = rnd(r, "time", "reps")
	case "show":
		a["exId"] = rnd(r, "0043", "99999", float64(43))
	case "import":
		a["libraryId"] = rnd(r, "starter/home-bw", "community/not-offered")
	}
	return a
}

func randomAskCase(r *rand.Rand) core.Obj {
	payload := core.Obj{
		"plan": core.Obj{
			"routines": core.Arr{core.Obj{"id": "r1", "name": "Legs", "ex": core.Arr{
				core.Obj{"id": "0043", "sets": float64(3), "reps": float64(8)},
				core.Obj{"id": "0085", "sets": float64(3), "reps": float64(8)},
			}}},
			"week": core.Obj{"1": "r1"},
		},
		"library":        core.Arr{},
		"routineLibrary": core.Arr{core.Obj{"id": "starter/home-bw", "title": "Bodyweight at home"}},
	}
	actions := core.Arr{}
	for i := 0; i < 1+r.Intn(4); i++ {
		actions = append(actions, rndAction(r, i))
	}
	data := core.Obj{"coach_contract": float64(1), "answer": rnd(r, "Here you go.", "  Due minuti.  ", ""), "actions": actions}
	return core.Obj{"kind": "ask", "data": data, "payload": payload, "ctx": rndCtx(r)}
}

func randomAdaptCase(r *rand.Rand) core.Obj {
	today := core.Obj{
		"name": "Push", "minutes": float64(15),
		"entries": core.Arr{
			core.Obj{"id": "0025", "name": "barbell bench press", "target": core.Obj{"sets": float64(3), "reps": float64(5), "weight": float64(80)},
				"sets": core.Arr{
					core.Obj{"w": float64(20), "r": float64(10), "done": true, "warmup": true},
					core.Obj{"w": float64(80), "r": float64(5), "done": true},
					core.Obj{"w": float64(80), "r": float64(5), "done": false},
					core.Obj{"w": float64(80), "r": float64(5), "done": false},
				}},
			core.Obj{"id": "0294", "name": "dumbbell biceps curl", "sets": core.Arr{
				core.Obj{"w": float64(14), "r": float64(10), "done": false},
				core.Obj{"w": float64(14), "r": float64(10), "done": false},
				core.Obj{"w": float64(14), "r": float64(10), "done": false},
			}},
			core.Obj{"id": "0043", "sets": core.Arr{
				core.Obj{"w": float64(100), "r": float64(5), "done": true},
				core.Obj{"w": float64(100), "r": float64(5), "done": true},
				core.Obj{"w": float64(100), "r": float64(5), "done": true},
			}},
		},
	}
	changes := core.Arr{}
	for i := 0; i < r.Intn(4); i++ {
		t := rnd(r, append(append([]any{}, toAny(AdaptTypes)...), "delete-workout")...)
		c := core.Obj{"type": t, "why": rnd(r, "x", "")}
		if r.Intn(5) > 0 {
			c["entry"] = float64(r.Intn(5))
		}
		switch t {
		case "swap":
			c["to"] = rnd(r, "0294", "0001", "nope", float64(9))
			c["reps"] = rnd(r, float64(8), float64(0))
			c["weight"] = rnd(r, float64(20), float64(2000))
			c["exId"] = rnd(r, "0025", "0043")
		case "sets":
			c["sets"] = float64(r.Intn(12))
		case "reps":
			c["reps"] = rnd(r, float64(8), float64(140))
		case "weight":
			c["pct"] = rnd(r, float64(-20), float64(30), float64(0), float64(-75))
		case "add":
			c["to"] = rnd(r, "0001", "0294", "nope")
			c["sets"] = float64(r.Intn(8))
			c["sec"] = rnd(r, float64(90), float64(3))
			c["reps"] = rnd(r, float64(8), float64(80))
		case "move":
			c["place"] = rnd(r, "next", "last", "middle")
		case "rest":
			c["rest"] = rnd(r, float64(90), float64(900))
		}
		changes = append(changes, c)
	}
	data := core.Obj{"coach_contract": float64(1), "summary": rnd(r, "s", ""), "changes": changes}
	if r.Intn(8) == 0 {
		data = core.Obj{"coach_contract": float64(1), "nochange": true, "reading": "Carry on."}
	}
	return core.Obj{"kind": "adapt", "data": data, "today": today, "ctx": rndCtx(r)}
}

func toAny(list []string) []any {
	out := make([]any, len(list))
	for i, s := range list {
		out[i] = s
	}
	return out
}

// coreObjs is a repeated string, for the caps to cut.
func coreObjs(s string, n int) string {
	out := ""
	for len(out) < n {
		out += s
	}
	return out[:n]
}

func randomDebriefCase(r *rand.Rand) core.Obj {
	data := core.Obj{}
	switch r.Intn(10) {
	case 0:
		data["nochange"] = true
	case 1:
		data["changes"] = core.Arr{core.Obj{"type": "sets"}}
	}
	if r.Intn(6) > 0 {
		data["summary"] = rnd(r, "  Solid session. ", "ok", coreObjs("Squats moved well today. ", 100), "", float64(4))
	}
	if r.Intn(4) > 0 {
		data["score"] = rnd(r, float64(7.6), float64(14), float64(-2), float64(5), "seven")
	}
	for _, k := range []string{"highlights", "watch", "nextTime"} {
		switch r.Intn(6) {
		case 0:
		case 1:
			data[k] = rnd(r, nil, "nope", float64(3))
		default:
			items := core.Arr{}
			for j := 0; j < r.Intn(7); j++ {
				items = append(items, rnd(r, "All 9 sets done", "", "x", coreObjs("keep the bar close ", 80), coreObjs("y", 1200)))
			}
			data[k] = items
		}
	}
	return core.Obj{"kind": "debrief", "data": data}
}

func randomSortCase(r *rand.Rand) core.Obj {
	payload := core.Obj{
		"plan": core.Obj{
			"routines": core.Arr{core.Obj{"id": "r1", "name": "Legs", "ex": core.Arr{
				core.Obj{"id": "0043", "sets": float64(3), "reps": float64(8)},
				core.Obj{"id": "0085", "sets": float64(3), "reps": float64(8)},
			}}},
			"week": core.Obj{"1": "r1"},
		},
		"library":        core.Arr{},
		"routineLibrary": core.Arr{core.Obj{"id": "starter/home-bw", "title": "Bodyweight at home"}},
	}
	actions := core.Arr{}
	for i := 0; i < r.Intn(5); i++ {
		actions = append(actions, rndAction(r, i))
	}
	data := core.Obj{"coach_contract": float64(1), "answer": rnd(r, "Here you go.", ""), "actions": actions}
	if r.Intn(8) == 0 {
		data["planName"] = rnd(r, "My plan", "", float64(5))
	}
	return core.Obj{"kind": "sort", "data": data, "payload": payload, "answer": rnd(r, "Here you go.", "", coreObjs("An answer. ", 3000)), "ctx": rndCtx(r)}
}
