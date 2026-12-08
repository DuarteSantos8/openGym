package syncstamps

// A differential check against the JavaScript it was ported from: random documents through
// api/sync-stamps.js (node) and through StampPut, compared. It needs node and the api/ checkout,
// so it only runs when asked: SYNCSTAMPS_DIFF=1 go test ./syncstamps -run TestDifferential.

import (
	"bytes"
	"encoding/json"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"

	"app/core"
)

func TestDifferential(t *testing.T) {
	if os.Getenv("SYNCSTAMPS_DIFF") != "1" {
		t.Skip("set SYNCSTAMPS_DIFF=1 to run the differential check against api/sync-stamps.js")
	}
	r := rand.New(rand.NewSource(int64(diffEnv("SYNCSTAMPS_DIFF_SEED", 7))))
	n := int(diffEnv("SYNCSTAMPS_DIFF_N", 400))
	cases := make([]core.Obj, 0, n)
	for i := 0; i < n; i++ {
		cases = append(cases, randomCase(r, i))
	}
	in, err := json.Marshal(cases)
	if err != nil {
		t.Fatal(err)
	}
	script := filepath.Join(t.TempDir(), "run.mjs")
	js, err := filepath.Abs("../../api/sync-stamps.js")
	if err != nil {
		t.Fatal(err)
	}
	src := `import { stampPut } from ` + strconvJSON("file:///"+filepath.ToSlash(js)) + `;
let raw = '';
process.stdin.on('data', d => raw += d);
process.stdin.on('end', () => {
  const cases = JSON.parse(raw);
  const out = cases.map(c => {
    try { const o = stampPut(c.cur, c.next, { overRead: c.overRead, stamped: c.stamped, now: c.now }); return { ok: JSON.stringify(o) }; }
    catch (e) { return { err: String(e) }; }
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
	var want []struct {
		OK  string `json:"ok"`
		Err string `json:"err"`
	}
	if err := json.Unmarshal(out, &want); err != nil {
		t.Fatalf("node output: %v\n%.400s", err, out)
	}
	if len(want) != len(cases) {
		t.Fatalf("node answered %d cases, want %d", len(want), len(cases))
	}
	for i, c := range cases {
		cur, _ := c["cur"].(core.Obj)
		next := core.Clone(c["next"].(core.Obj))
		got, gerr := StampPut(cur, next, Options{
			OverRead: c["overRead"].(bool),
			Stamped:  c["stamped"].(bool),
			Now:      c["now"].(float64),
		})
		if want[i].Err != "" {
			if gerr == nil {
				t.Fatalf("case %d: JS threw (%s), Go did not", i, want[i].Err)
			}
			continue
		}
		if gerr != nil {
			t.Fatalf("case %d: Go threw %v, JS did not", i, gerr)
		}
		var expected any
		if err := json.Unmarshal([]byte(want[i].OK), &expected); err != nil {
			t.Fatalf("case %d: JS output: %v", i, err)
		}
		if !sameDoc(got, expected) {
			g, _ := json.Marshal(got)
			t.Fatalf("case %d differs\njs: %s\ngo: %s\ncase: %s", i, want[i].OK, g, jsJSON(c))
		}
	}
}

// sameDoc compares two stamped documents. An entry whose content is the same may carry a different
// `_ts`: the JS compares entries by their JSON text, so a key keepUnknown put back (at the end)
// counts as a change there and bumps the entry's `_ts`, while this port compares key order
// insensitively (as ported). `_prior` and `_unstamped` are the server's own notes, never sent to a
// client, and their hashes are over JSON text, so their exact content is not comparable.
func sameDoc(a, b any) bool {
	x, ok := a.(core.Obj)
	y, ok2 := b.(core.Obj)
	if !ok || !ok2 {
		return false
	}
	for k, v := range x {
		if k == "_prior" || k == "_unstamped" {
			continue
		}
		w, has := y[k]
		if !has {
			return false
		}
		if isEntryList(k) {
			av, aok := v.(core.Arr)
			bv, bok := w.(core.Arr)
			if !aok || !bok || len(av) != len(bv) {
				return false
			}
			for i := range av {
				if !sameEntryAnyway(av[i], bv[i]) {
					return false
				}
			}
			continue
		}
		if !sameJSON(v, w) {
			return false
		}
	}
	for k := range y {
		if k == "_prior" || k == "_unstamped" {
			continue
		}
		if _, has := x[k]; !has {
			return false
		}
	}
	return true
}

func isEntryList(k string) bool {
	for _, f := range entryLists {
		if f == k {
			return true
		}
	}
	return false
}

func sameEntryAnyway(a, b any) bool {
	if sameJSON(a, b) {
		return true
	}
	am, aok := a.(core.Obj)
	bm, bok := b.(core.Obj)
	if !aok || !bok {
		return false
	}
	if _, ok := am["_ts"]; !ok {
		return false
	}
	if _, ok := bm["_ts"]; !ok {
		return false
	}
	return sameJSON(dropTS(am), dropTS(bm))
}

func dropTS(m core.Obj) core.Obj {
	out := core.Obj{}
	for k, v := range m {
		if k == "_ts" {
			continue
		}
		out[k] = v
	}
	return out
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

// randomCase builds a stored document and a writer's copy of it, like an older app, the app, or an
// API client would send. Documents are odd on purpose: a key dropped, a field changed, an entry
// added or removed, records present or not.
func randomCase(r *rand.Rand, seed int) core.Obj {
	cur := randomDoc(r)
	next := core.Clone(cur)
	for i := 0; i < 1+r.Intn(4); i++ {
		mutate(r, next)
	}
	stamped := r.Intn(3) == 0
	if stamped {
		addOwnStamps(r, next)
	}
	if r.Intn(6) == 0 {
		next["resetAt"] = float64(1_800_000_000_000 + r.Intn(1000))
	}
	now := float64(1_800_000_000_000 + r.Intn(10000))
	var curv any = cur
	if r.Intn(10) == 0 {
		curv = nil
	}
	return core.Obj{
		"cur":      curv,
		"next":     next,
		"overRead": r.Intn(3) != 0,
		"stamped":  stamped,
		"now":      now,
		"_seed":    float64(seed),
	}
}

func randomDoc(r *rand.Rand) core.Obj {
	base := float64(1_800_000_000_000 - r.Intn(50000))
	doc := core.Obj{"_ts": base}
	if r.Intn(2) == 0 {
		doc["restSec"] = float64(30 * (1 + r.Intn(6)))
	}
	if r.Intn(2) == 0 {
		doc["theme"] = rndChoice(r, "dark", "light")
	}
	if r.Intn(2) == 0 {
		doc["queue"] = core.Obj{"ids": core.Arr{rndChoice(r, "a", "b", "c")}}
	}
	if r.Intn(2) == 0 {
		week := core.Obj{}
		for d := 1; d <= 3; d++ {
			if r.Intn(2) == 0 {
				week[jsStr(float64(d))] = rndChoice(r, "r1", "r2")
			}
		}
		doc["week"] = week
	}
	if r.Intn(3) == 0 {
		doc["exAliases"] = core.Obj{"a": rndArr(r, 2)}
		doc["modules"] = core.Obj{"body": r.Intn(2) == 0, "coach": true}
	}
	doc["routines"] = randomEntries(r, base, 2)
	doc["workouts"] = randomEntries(r, base, 2)
	doc["customEx"] = randomEntries(r, base, 1)
	doc["equipProfiles"] = randomEntries(r, base, 1)
	doc["gymCards"] = randomEntries(r, base, 1)
	if r.Intn(2) == 0 {
		doc["favEx"] = core.Arr{rndChoice(r, "bench", "squat")}
	}
	if r.Intn(2) == 0 {
		doc["bodyweight"] = core.Arr{core.Obj{"d": "2026-10-01", "w": 80.0, "t": base - float64(r.Intn(1000))}}
	}
	if r.Intn(3) == 0 {
		doc["deleted"] = core.Obj{
			"workouts": core.Obj{"w9": base - float64(r.Intn(1000))},
			"favEx":    core.Obj{"squat": base - float64(r.Intn(1000))},
		}
	}
	if r.Intn(2) == 0 {
		doc["edited"] = core.Obj{"restSec": base - float64(r.Intn(1000)), "week.1": base - float64(r.Intn(1000))}
	}
	if r.Intn(4) == 0 {
		doc["plates"] = core.Obj{"kg": core.Obj{"20": float64(1 + r.Intn(4)), "_ts": base - 5}}
	}
	if r.Intn(4) == 0 {
		doc["dayNotes"] = core.Obj{"2026-10-02": core.Obj{"tag": "sick", "_ts": base - 7}}
	}
	if r.Intn(4) == 0 {
		doc["coach"] = core.Obj{
			"cadence": "off",
			"chat":    core.Arr{core.Obj{"id": "c1", "at": base - 500}, core.Obj{"id": "c2", "at": base - 400}},
			"log":     core.Arr{core.Obj{"id": "l1", "at": base - 400, "kind": "review"}},
			"snapshots": core.Arr{
				core.Obj{"at": base - 450, "proposalId": "p1"},
				core.Obj{"at": base - 300, "proposalId": "p2"},
			},
		}
	}
	if r.Intn(4) == 0 {
		doc["challenges"] = core.Obj{"2026-11": core.Obj{
			"picked": core.Arr{core.Obj{"id": "workouts", "n": 12.0}},
			"done":   core.Arr{"workouts"},
			"at":     10.0,
		}}
	}
	return doc
}

func randomEntries(r *rand.Rand, base float64, n int) core.Arr {
	out := core.Arr{}
	for i := 0; i < r.Intn(n+1)+1; i++ {
		id := "e" + jsStr(float64(i))
		e := core.Obj{"id": id, "_ts": base - float64(r.Intn(2000))}
		if r.Intn(2) == 0 {
			e["name"] = "Name " + id
		}
		if r.Intn(2) == 0 {
			e["note"] = rndChoice(r, "", "a note")
		}
		e["ex"] = core.Arr{core.Obj{"id": "0025", "sets": float64(1 + r.Intn(5)), "weight": float64(40 + 5*r.Intn(10))}}
		e["entries"] = core.Arr{core.Obj{"id": "bench", "sets": core.Arr{
			core.Obj{"w": 60.0, "r": 5.0, "done": true},
			core.Obj{"w": 70.0, "r": 3.0},
		}}}
		if r.Intn(3) == 0 {
			e["_f"] = core.Obj{"name": base - float64(r.Intn(1000))}
		}
		out = append(out, e)
	}
	return out
}

func rndArr(r *rand.Rand, n int) core.Arr {
	out := core.Arr{}
	for i := 0; i < r.Intn(n+1); i++ {
		out = append(out, rndChoice(r, "x", "y", 1.0))
	}
	return out
}

func rndChoice(r *rand.Rand, xs ...any) any { return xs[r.Intn(len(xs))] }

// arrOf is Array.isArray(v) ? v : [] for the generator.
func arrOf(v any) core.Arr {
	if a, ok := v.(core.Arr); ok {
		return a
	}
	return core.Arr{}
}

// mutate is one change an older app or an API client makes, or one the app makes.
func mutate(r *rand.Rand, doc core.Obj) {
	switch r.Intn(12) {
	case 9: // the Coach's history grows on the writer's copy
		c, ok := doc["coach"].(core.Obj)
		if !ok {
			c = core.Obj{"cadence": "off"}
		}
		c["chat"] = append(arrOf(c["chat"]), core.Obj{"id": "a" + jsStr(float64(r.Intn(3))), "at": float64(1_799_999_990_000 + r.Intn(1000))})
		if r.Intn(2) == 0 {
			c["log"] = append(arrOf(c["log"]), core.Obj{"id": "l2", "at": float64(1_799_999_990_000), "kind": "revert", "proposalId": "p2"})
		}
		doc["coach"] = c
	case 10: // a challenge ticked off on the writer's copy
		doc["challenges"] = core.Obj{"2026-11": core.Obj{
			"picked": core.Arr{core.Obj{"id": "workouts", "n": 12.0}},
			"done":   core.Arr{"workouts", "weeks"},
			"at":     9.0,
		}}
	case 11: // the plan reordered
		if rs := arrOf(doc["routines"]); len(rs) > 1 {
			rev := core.Arr{}
			for i := len(rs) - 1; i >= 0; i-- {
				rev = append(rev, rs[i])
			}
			doc["routines"] = rev
		}
	case 0: // a setting changed
		doc[rndChoice(r, "restSec", "theme").(string)] = rndChoice(r, 45.0, 60.0, "dark", "light")
	case 1: // a key it never knew dropped
		for _, k := range []string{"plates", "dayNotes", "queue", "week", "exAliases", "favEx", "coach", "challenges"} {
			if r.Intn(2) == 0 {
				delete(doc, k)
			}
		}
	case 2: // a plan day changed
		doc["week"] = core.Obj{"1": rndChoice(r, "r1", "r2")}
	case 3, 4: // an entry edited, removed or added
		f := []string{"routines", "workouts", "customEx", "equipProfiles", "gymCards"}[r.Intn(5)]
		list := arrOf(doc[f])
		switch r.Intn(3) {
		case 0:
			if len(list) > 0 {
				e := isObj(t0, list[0])
				e["name"] = "Changed " + jsStr(float64(r.Intn(100)))
				e["_ts"] = float64(1_800_000_000_000 + r.Intn(1000))
			}
		case 1:
			if len(list) > 0 {
				doc[f] = list[1:]
			}
		case 2:
			doc[f] = append(list, jobj(`{"id": "new`+jsStr(float64(r.Intn(5)))+`", "name": "New", "ex": [], "entries": []}`))
		}
	case 5: // records dropped or changed
		if r.Intn(2) == 0 {
			delete(doc, "deleted")
		}
		if r.Intn(2) == 0 {
			delete(doc, "edited")
		}
	case 6: // a favourite starred again
		doc["favEx"] = append(arrOf(doc["favEx"]), "squat")
	case 7: // an entry's field taken away
		if rs := arrOf(doc["routines"]); len(rs) > 0 {
			delete(isObj(t0, rs[0]), "name")
		}
		if ws := arrOf(doc["workouts"]); len(ws) > 0 {
			delete(isObj(t0, ws[0]), "note")
		}
	case 8: // a stamped map entry cleared
		doc["plates"] = core.Obj{"kg": core.Obj{"20": 3.0, "_ts": float64(1_800_000_001_000)}}
	}
}

func addOwnStamps(r *rand.Rand, doc core.Obj) {
	now := float64(1_800_000_000_000 + r.Intn(1000))
	if r.Intn(2) == 0 {
		doc["edited"] = MergeEdits(doc["edited"], core.Obj{"restSec": now})
	}
	for _, f := range []string{"routines", "workouts"} {
		for _, x := range arrOf(doc[f]) {
			if e, ok := x.(core.Obj); ok && r.Intn(2) == 0 {
				e["_ts"] = now
				e["_f"] = core.Obj{"name": now}
			}
		}
	}
}

// t0 is a stand-in for the *testing.T the helpers want, for generator code.
var t0 = (*testing.T)(nil)
