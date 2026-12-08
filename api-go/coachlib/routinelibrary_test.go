package coachlib

import (
	"sort"
	"strings"
	"testing"

	"app/core"
)

// Port of api/test/routine-library.test.js. The assertions that run the imported plan through
// validate.js belong to that package's port and are not here.

func indexIDs(idx []core.Obj) []string { return idsOf(idx) }

func findEntry(t *testing.T, idx []core.Obj, id string) core.Obj {
	t.Helper()
	for _, e := range idx {
		if core.Str(e, "id") == id {
			return e
		}
	}
	t.Fatalf("the index holds no %s", id)
	return nil
}

func TestBuiltinIndexIsTheStarterPlans(t *testing.T) {
	idx := BuiltinIndex()
	want := `["starter/ppl","starter/upper-lower","starter/full-body","starter/5x5","starter/home-bw","starter/dumbbells","starter/bands","starter/hotel"]`
	if got := mustMarshal(t, indexIDs(idx)); got != want {
		t.Fatalf("ids = %s", got)
	}
	home := findEntry(t, idx, "starter/home-bw")
	if got := mustMarshal(t, home["equipment"]); got != "[]" {
		t.Errorf("equipment = %s, want none", got)
	}
	if got := core.Num(home, "days"); got != 3 {
		t.Errorf("days = %v, want 3", got)
	}
	if got := mustMarshal(t, home["schedule"]); got != "[[1,0],[3,1],[5,0]]" {
		t.Errorf("schedule = %s", got)
	}
	sessions := core.List(home, "sessions")
	if len(sessions) == 0 {
		t.Fatal("no sessions")
	}
	timedHold := false
	for _, x := range core.List(sessions[0].(core.Obj), "exercises") {
		if core.Num(x.(core.Obj), "sec") != 0 {
			timedHold = true
		}
	}
	if !timedHold {
		t.Error("a plank stays a timed hold")
	}
}

func TestIndexIsRefusedUnlessItSaysWhatItIs(t *testing.T) {
	if got := NormalizeIndex(core.Obj{"routines": core.Arr{}}).Error; got != "not an openGym routines index" {
		t.Errorf("error = %q", got)
	}
	if got := NormalizeIndex(core.Obj{"format": Format, "version": 2.0}).Error; !strings.Contains(got, "version") {
		t.Errorf("error = %q", got)
	}
	good := core.Obj{"id": "community/a", "title": "A", "sessions": core.Arr{
		core.Obj{"name": "Day", "exercises": core.Arr{core.Obj{"id": "0025", "sets": 3.0, "reps": 8.0}}},
	}}
	r := NormalizeIndex(core.Obj{"format": Format, "version": 1.0, "routines": core.Arr{
		good, good,
		core.Obj{"id": "community/b", "title": "B", "sessions": core.Arr{
			core.Obj{"exercises": core.Arr{core.Obj{"id": "nope", "sets": 3.0}}},
		}},
		core.Obj{"id": "BAD ID", "title": "C", "sessions": good["sessions"]},
		core.Obj{"id": "community/d", "sessions": good["sessions"]},
	}})
	if got := mustMarshal(t, indexIDs(r.Entries)); got != `["community/a"]` {
		t.Errorf("entries = %s", got)
	}
}

func TestEntryIsBoundedFieldByField(t *testing.T) {
	e := CleanEntry(core.Obj{
		"id": "x/y", "title": strings.Repeat("T", 200), "goal": "world-domination",
		"level": "advanced", "days": 9.0, "url": "javascript:alert(1)",
		"sessions": core.Arr{core.Obj{"name": "S", "exercises": core.Arr{
			core.Obj{"id": "0025", "sets": 99.0, "reps": 1000.0, "rest": 90.0},
		}}},
		"schedule": core.Arr{core.Arr{1.0, 0.0}, core.Arr{8.0, 0.0}, core.Arr{2.0, 5.0}},
	})
	if e == nil {
		t.Fatal("a clean enough entry was refused")
	}
	if got := jsLen(core.Str(e, "title")); got != 80 {
		t.Errorf("title is %d long", got)
	}
	if e["goal"] != nil {
		t.Errorf("goal = %v, want null", e["goal"])
	}
	if got := core.Str(e, "level"); got != "advanced" {
		t.Errorf("level = %q", got)
	}
	if _, ok := e["url"]; ok {
		t.Error("a javascript url survived")
	}
	ex := core.List(core.List(e, "sessions")[0].(core.Obj), "exercises")[0]
	if got, want := mustMarshal(t, ex), `{"id":"0025","reps":10,"rest":90,"sets":3}`; got != want {
		t.Errorf("exercise = %s, want %s", got, want)
	}
	if got := mustMarshal(t, e["schedule"]); got != "[[1,0]]" {
		t.Errorf("schedule = %s", got)
	}
	if got := core.Num(e, "days"); got != 1 {
		t.Errorf("days = %v, want 1", got)
	}
}

func TestSearchRoutines(t *testing.T) {
	idx := BuiltinIndex()
	if !AsksForBodyweight("3 full body routines only with bodyweight, a pull-up bar") {
		t.Error("a bodyweight question went unnoticed")
	}
	bw := SearchRoutines(idx, SearchOptions{Text: "3 full body routines only with bodyweight, pull-up bar"})
	if len(bw) < 2 {
		t.Fatalf("%d bodyweight entries", len(bw))
	}
	for _, e := range bw {
		if len(core.List(e, "equipment")) != 0 {
			t.Errorf("%s needs equipment", core.Str(e, "id"))
		}
	}
	ppl := SearchRoutines(idx, SearchOptions{Text: "a push pull legs split"})
	if len(ppl) == 0 || core.Str(ppl[0], "id") != "starter/ppl" {
		t.Errorf("push pull legs ranked %v", indexIDs(ppl))
	}
	for _, e := range SearchRoutines(idx, SearchOptions{Text: "xyzzy", Equipment: []string{"barbell"}}) {
		if core.Str(e, "id") == "starter/dumbbells" {
			t.Error("dumbbells only came up for someone with a barbell")
		}
	}
}

func TestCompactEntryAndBundle(t *testing.T) {
	e := findEntry(t, BuiltinIndex(), "starter/full-body")
	c := CompactEntry(e)
	keys := make([]string, 0, len(c))
	for k := range c {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	want := []string{"author", "days", "duration", "equipment", "goal", "id", "level", "sessions", "split", "title"}
	if got := mustMarshal(t, keys); got != mustMarshal(t, want) {
		t.Errorf("keys = %s", got)
	}
	for _, x := range core.List(core.List(c, "sessions")[0].(core.Obj), "ex") {
		if _, ok := x.(string); !ok {
			t.Errorf("%v is not an id", x)
		}
	}

	b := EntryToBundle(e)
	if got := mustMarshal(t, b["week"]); got != `{"1":"r0","3":"r1","5":"r2"}` {
		t.Errorf("week = %s", got)
	}
	if got := core.Str(b, "name"); got != "Full body" {
		t.Errorf("name = %q", got)
	}
	routines := core.List(b, "routines")
	first := routines[0].(core.Obj)
	if got := core.Str(first, "id"); got != "r0" {
		t.Errorf("first routine id = %q", got)
	}
	if got := core.Str(first, "emoji"); got != "figureStrength" {
		t.Errorf("emoji = %q", got)
	}
	ex := core.List(first, "ex")[0].(core.Obj)
	if got, want := mustMarshal(t, ex), `{"id":"0043","mode":"reps","reps":8,"sets":3}`; got != want {
		t.Errorf("first exercise = %s, want %s", got, want)
	}
	// A timed hold imports as time, not reps.
	home := findEntry(t, BuiltinIndex(), "starter/home-bw")
	timed := false
	for _, rv := range core.List(EntryToBundle(home), "routines") {
		for _, xv := range core.List(rv.(core.Obj), "ex") {
			x := xv.(core.Obj)
			if core.Str(x, "mode") == "time" && core.Num(x, "sec") > 0 {
				timed = true
			}
			if core.Str(x, "mode") == "reps" && core.Num(x, "reps") == 0 {
				t.Errorf("%v has no reps", x)
			}
		}
	}
	if !timed {
		t.Error("the plank lost its seconds")
	}
}

// Entries the app sent along with a question are checked again: catalogue ids only, at most 8.
func TestCleanHits(t *testing.T) {
	hits := core.Arr{}
	for i := 0; i < 10; i++ {
		hits = append(hits, core.Obj{
			"id": "community/x" + jsText(float64(i)), "title": "X",
			"sessions": core.Arr{core.Obj{"name": "Day", "ex": core.Arr{"0025", "nope"}}},
		})
	}
	hits = append(hits, core.Obj{"id": "BAD ID", "title": "B", "sessions": core.Arr{
		core.Obj{"name": "Day", "ex": core.Arr{"0025"}},
	}})
	out := CleanHits(hits)
	if len(out) != 8 {
		t.Fatalf("%d hits kept, want 8", len(out))
	}
	sessions := core.List(out[0], "sessions")
	if got := mustMarshal(t, core.List(sessions[0].(core.Obj), "ex")); got != `["0025"]` {
		t.Errorf("hits = %s, want only the catalogue id", got)
	}
	if got := core.Num(out[0], "days"); got != 1 {
		t.Errorf("days = %v, want the session count", got)
	}
}
