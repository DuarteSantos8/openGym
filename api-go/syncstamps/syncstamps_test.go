package syncstamps

// Ported from api/test/sync-stamps.test.js (the unit cases; the three cases that boot the real
// server belong to the route package). NOW is the JS's fixed clock.

import (
	"errors"
	"testing"

	"app/core"
)

const NOW = 1_800_000_000_000.0

func jobj(s string) core.Obj {
	var v any
	if err := core.Unmarshal([]byte(s), &v); err != nil {
		panic(err)
	}
	o, ok := v.(core.Obj)
	if !ok {
		panic("not an object: " + s)
	}
	return o
}

func jarr(s string) core.Arr {
	var v any
	if err := core.Unmarshal([]byte(s), &v); err != nil {
		panic(err)
	}
	a, ok := v.(core.Arr)
	if !ok {
		panic("not an array: " + s)
	}
	return a
}
func cp(o core.Obj) core.Obj { return core.Clone(o) }

func isObj(t *testing.T, v any) core.Obj {
	if t != nil {
		t.Helper()
	}
	m, ok := v.(core.Obj)
	if !ok {
		if t == nil {
			panic("want object")
		}
		t.Fatalf("want object, got %T (%v)", v, v)
	}
	return m
}

func asArr(t *testing.T, v any) core.Arr {
	if t != nil {
		t.Helper()
	}
	a, ok := v.(core.Arr)
	if !ok {
		if t == nil {
			panic("want array")
		}
		t.Fatalf("want array, got %T (%v)", v, v)
	}
	return a
}

// get walks a document: string steps index objects, int steps index arrays.
func get(t *testing.T, v any, path ...any) any {
	t.Helper()
	for _, p := range path {
		switch k := p.(type) {
		case string:
			v = isObj(t, v)[k]
		case int:
			v = asArr(t, v)[k]
		}
	}
	return v
}

func eqJSON(t *testing.T, got any, want string) {
	t.Helper()
	var w any
	if err := core.Unmarshal([]byte(want), &w); err != nil {
		t.Fatalf("bad expected JSON: %v\n%s", err, want)
	}
	if !sameJSON(got, w) {
		g, _ := core.Marshal(got)
		t.Fatalf("got %s, want %s", g, want)
	}
}

func hasKey(o any, k string) bool {
	m, ok := o.(core.Obj)
	if !ok {
		return false
	}
	_, has := m[k]
	return has
}

func mustPut(t *testing.T, cur, next core.Obj, o Options) core.Obj {
	t.Helper()
	if o.Now == 0 {
		o.Now = NOW
	}
	out, err := StampPut(cur, next, o)
	if err != nil {
		t.Fatalf("StampPut: %v", err)
	}
	return out
}

func stored() core.Obj {
	return jobj(`{
		"_ts": 1799999999500, "_rev": 3, "restSec": 90, "queue": {"ids": ["a"]}, "week": {"1": "r1"},
		"workouts": [{"id": "w1", "d": "2026-10-01", "start": 1, "end": 2}, {"id": "w2", "d": "2026-10-02", "start": 3, "end": 4}],
		"routines": [{"id": "r1", "name": "Push", "ex": [], "_ts": 1799999991000}, {"id": "r2", "name": "Pull", "ex": [], "_ts": 1799999991000}],
		"favEx": ["bench"],
		"deleted": {"workouts": {"w9": 1799999996000}}, "edited": {"restSec": 1799999996000}
	}`)
}

func TestOlderAppPushKeepsRecordsAndGetsItsChangesStamped(t *testing.T) {
	cur := stored()
	next := cp(cur)
	delete(next, "deleted")
	delete(next, "edited")
	delete(next, "_rev")
	next["workouts"] = core.Arr{next["workouts"].(core.Arr)[0]} // its delete of w2
	next["restSec"] = 120.0                                     // its setting
	isObj(t, asArr(t, next["routines"])[0])["name"] = "Push A"  // its routine edit, no stamp of its own

	mustPut(t, cur, next, Options{OverRead: true})

	if n := numOr0(get(t, next, "deleted", "workouts", "w9")); n != NOW-4000 {
		t.Fatalf("kept removal: %v", n)
	}
	if n := numOr0(get(t, next, "deleted", "workouts", "w2")); n < NOW {
		t.Fatalf("stamped removal: %v", n)
	}
	if n := numOr0(get(t, next, "edited", "restSec")); n < NOW {
		t.Fatalf("stamped setting: %v", n)
	}
	if n := numOr0(get(t, next, "routines", 0, "_ts")); n < NOW {
		t.Fatalf("stamped routine: %v", n)
	}
	if n := numOr0(get(t, next, "routines", 0, "_f", "name")); n < NOW {
		t.Fatalf("stamped routine field: %v", n)
	}
	if n := numOr0(get(t, next, "routines", 1, "_ts")); n != NOW-9000 {
		t.Fatalf("untouched routine: %v", n)
	}
}

func TestPlannerQueueAndRemovedRoutineAreStamped(t *testing.T) {
	cur := stored()
	cur["hints"] = jobj(`{"swipeSets": true}`)
	next := cp(cur)
	delete(next, "hints")
	next["queue"] = jobj(`{"ids": ["b"]}`)
	next["routines"] = core.Arr{asArr(t, next["routines"])[0]}

	mustPut(t, cur, next, Options{OverRead: true})
	if n := numOr0(get(t, next, "edited", "queue")); n < NOW {
		t.Fatalf("queue stamp: %v", n)
	}
	if n := numOr0(get(t, next, "deleted", "routines", "r2")); n < NOW {
		t.Fatalf("removed routine: %v", n)
	}
	if hasKey(next["edited"], "hints") {
		t.Fatal("a field it does not send was stamped")
	}
}

func TestAppStampsItsOwnChangesOnlyRecordsJoined(t *testing.T) {
	cur := stored()
	next := cp(cur)
	next["edited"] = jobj(`{"restSec": 1799999999900}`)
	next["restSec"] = 60.0
	next["workouts"] = core.Arr{asArr(t, next["workouts"])[0]}
	next["deleted"] = jobj(`{"workouts": {"w2": 1799999999900}}`)

	mustPut(t, cur, next, Options{OverRead: true, Stamped: true})
	eqJSON(t, get(t, next, "deleted", "workouts"), `{"w9": 1799999996000, "w2": 1799999999900}`)
	if n := numOr0(get(t, next, "edited", "restSec")); n != 1799999999900 {
		t.Fatalf("its own stamp: %v", n)
	}
}

func TestEntryHeldAgainstRemovalIsKeptAndMarkedAddedBack(t *testing.T) {
	cur := stored()
	cur["deleted"] = jobj(`{"workouts": {"w9": 1799999996000, "w1": 1799999996000}, "favEx": {"squat": 1799999996000}}`)
	next := cp(cur)
	next["favEx"] = core.Arr{"bench", "squat"}

	mustPut(t, cur, next, Options{OverRead: true})
	if n := numOr0(get(t, next, "deleted", "favEx", "squat")); n >= 0 {
		t.Fatalf("favourite add-back: %v", n)
	}
	if n := numOr0(get(t, next, "deleted", "workouts", "w1")); n >= 0 {
		t.Fatalf("workout add-back: %v", n)
	}
	ids := core.Arr{}
	for _, w := range asArr(t, next["workouts"]) {
		ids = append(ids, isObj(t, w)["id"])
	}
	eqJSON(t, ids, `["w1", "w2"]`)
}

func TestResetKeepsOwnRecordsReplaceKeepsStoredOnes(t *testing.T) {
	cur := stored()
	reset := jobj(`{"_ts": 1800000000000, "resetAt": 1800000000000, "workouts": [], "routines": []}`)
	mustPut(t, cur, reset, Options{Stamped: true})
	if hasKey(reset, "deleted") {
		t.Fatal("a reset kept the stored removals")
	}
	replace := jobj(`{"_ts": 1800000000000, "workouts": [{"id": "w9", "d": "2026-09-01", "start": 1, "end": 2}], "routines": []}`)
	mustPut(t, cur, replace, Options{})
	if n := numOr0(get(t, replace, "deleted", "workouts", "w9")); n >= 0 {
		t.Fatalf("restored workout kept and marked: %v", n)
	}
	if n := numOr0(get(t, replace, "edited", "restSec")); n != NOW-4000 {
		t.Fatalf("stored record kept: %v", n)
	}
}

// RC review 2026-10-07: a v1.3.9 phone saving a routine rebuilt each exercise from the fields it
// knows, and the pyramid made on an updated phone was deleted on every device.
func TestOlderAppSavingRoutineKeepsThePyramidItDoesNotKnow(t *testing.T) {
	cur := stored()
	cur["routines"] = jarr(`[{"id": "r1", "name": "Push", "ex": [
		{"id": "0025", "sets": 4, "mode": "reps", "reps": 12, "weight": 40, "pyramid": [12, 10, 8, "max"], "pyramidRest": [60, 90, 120, 0]},
		{"id": "0032", "sets": 3, "mode": "reps", "reps": 8, "weight": 100, "sg": "g1"}
	], "_ts": 1799999991000}]`)
	next := cp(cur)
	delete(next, "edited")
	delete(next, "deleted")
	isObj(t, asArr(t, next["routines"])[0])["ex"] = jarr(`[
		{"id": "0025", "sets": 4, "mode": "reps", "reps": 12, "weight": 45},
		{"id": "0032", "sets": 3, "mode": "reps", "reps": 8, "weight": 100}
	]`)
	mustPut(t, cur, next, Options{OverRead: true})
	eqJSON(t, get(t, next, "routines", 0, "ex", 0), `{"id": "0025", "sets": 4, "mode": "reps", "reps": 12, "weight": 45, "pyramid": [12, 10, 8, "max"], "pyramidRest": [60, 90, 120, 0]}`)
	if hasKey(get(t, next, "routines", 0, "ex", 1), "sg") {
		t.Fatal("the superset it took apart came back")
	}
	if n := numOr0(get(t, next, "routines", 0, "_f", "ex")); n < NOW {
		t.Fatalf("its weight change is still an edit of its own: %v", n)
	}
}

func TestOlderAppKeepsUnknownFieldsEverywhere(t *testing.T) {
	cur := stored()
	cur["accentCustom"] = "#ff00aa"
	cur["showRir"] = true
	cur["customEx"] = jarr(`[{"id": "c1", "n": "Curl", "media": {"hash": "h"}, "future": 1}]`)
	cur["workouts"] = jarr(`[
		{"id": "w1", "d": "2026-10-01", "start": 1, "end": 2, "newer": "x",
		 "entries": [{"id": "bench", "sets": [{"w": 100, "r": 5, "done": true, "max": true}, {"w": 90, "r": 8, "done": true}]}]},
		{"id": "w2", "d": "2026-10-02", "start": 3, "end": 4}]`)
	next := cp(cur)
	delete(next, "accentCustom")
	delete(next, "showRir")
	custom := isObj(t, asArr(t, next["customEx"])[0])
	delete(custom, "media")
	delete(custom, "future")
	w0 := isObj(t, asArr(t, next["workouts"])[0])
	isObj(t, asArr(t, w0["entries"])[0])["sets"] = jarr(`[{"w": 100, "r": 6, "done": true}, {"w": 90, "r": 8}]`)
	delete(w0, "newer")

	mustPut(t, cur, next, Options{OverRead: true})
	if v := next["accentCustom"]; v != "#ff00aa" {
		t.Fatalf("setting put back: %v", v)
	}
	if hasKey(next, "showRir") {
		t.Fatal("a setting v1.3.9 removes itself came back")
	}
	ts := get(t, next, "customEx", 0, "_ts")
	f := get(t, next, "customEx", 0, "_f")
	eqJSON(t, isObj(t, asArr(t, next["customEx"])[0]), `{"id": "c1", "n": "Curl", "future": 1, "_ts": `+jsStr(ts)+`, "_f": `+jsJSON(f)+`}`)
	eqJSON(t, get(t, next, "workouts", 0, "entries", 0, "sets"), `[{"w": 100, "r": 6, "done": true, "max": true}, {"w": 90, "r": 8}]`)
	if v := get(t, next, "workouts", 0, "newer"); v != "x" {
		t.Fatalf("unknown workout field: %v", v)
	}
}

func TestSetTakenOutOfTheMiddleNotGuessedAndAppPushLeftAsSent(t *testing.T) {
	cur := stored()
	cur["workouts"] = jarr(`[{"id": "w1", "d": "2026-10-01", "start": 1, "end": 2,
		"entries": [{"id": "bench", "sets": [{"w": 1, "max": true}, {"w": 2}, {"w": 3, "max": true}]}]}]`)
	old := cp(cur)
	isObj(t, asArr(t, isObj(t, asArr(t, old["workouts"])[0])["entries"])[0])["sets"] = jarr(`[{"w": 1}, {"w": 3}]`)
	mustPut(t, cur, old, Options{OverRead: true})
	eqJSON(t, get(t, old, "workouts", 0, "entries", 0, "sets"), `[{"w": 1}, {"w": 3}]`)

	app := cp(cur)
	delete(isObj(t, asArr(t, app["routines"])[0]), "name")
	delete(app, "queue")
	mustPut(t, cur, app, Options{OverRead: true, Stamped: true})
	if hasKey(get(t, app, "routines", 0), "name") {
		t.Fatal("a stamped writer's removal was put back")
	}
	if hasKey(app, "queue") {
		t.Fatal("a stamped writer's removal of a setting was put back")
	}
}

func TestResetFromOlderAppNotRefilled(t *testing.T) {
	cur := stored()
	cur["accentCustom"] = "#ff00aa"
	next := jobj(`{"_ts": 1800000000000, "resetAt": 1800000000000, "workouts": [], "routines": []}`)
	mustPut(t, cur, next, Options{OverRead: true})
	if hasKey(next, "accentCustom") {
		t.Fatal("a reset was refilled from the profile it wiped")
	}
}

// RC review 2026-10-07: an older app back from a dead spot does not set back settings, plan days
// or entry fields changed after its copy.
func TestOlderAppBackFromOfflineDoesNotSetBackNewerChanges(t *testing.T) {
	cur := stored()
	cur["restSec"] = 60.0
	cur["week"] = jobj(`{"1": "r2"}`)
	cur["edited"] = jobj(`{"restSec": 1799999999000, "week.1": 1799999999000, "theme": 1799999991000}`)
	cur["theme"] = "dark"
	cur["routines"] = jarr(`[{"id": "r1", "name": "Push", "ex": [{"id": "bench", "sets": 5}], "_ts": 1799999999000, "_f": {"ex": 1799999999000}}]`)
	old := cp(cur)
	old["edited"] = jobj(`{"restSec": 1799999992000, "theme": 1799999991000}`) // the record it read before going offline
	old["restSec"] = 90.0
	old["week"] = jobj(`{"1": "r1"}`)
	old["theme"] = "light" // its own change, of a setting nobody changed since
	old["routines"] = jarr(`[{"id": "r1", "name": "Push A", "ex": [{"id": "bench", "sets": 3}], "_ts": 1799999999500}]`)
	old["_ts"] = 1799999999500

	mustPut(t, cur, old, Options{OverRead: true})
	if v := old["restSec"]; num(v) != 60 {
		t.Fatalf("setting set back: %v", v)
	}
	eqJSON(t, old["week"], `{"1": "r2"}`)
	if v := old["theme"]; v != "light" {
		t.Fatalf("its own setting change: %v", v)
	}
	if n := numOr0(get(t, old, "edited", "theme")); n < NOW {
		t.Fatalf("its own change stamped: %v", n)
	}
	if v := get(t, old, "routines", 0, "name"); v != "Push A" {
		t.Fatalf("its rename: %v", v)
	}
	eqJSON(t, get(t, old, "routines", 0, "ex"), `[{"id": "bench", "sets": 5}]`)
	if n := numOr0(get(t, old, "routines", 0, "_f", "name")); n < NOW {
		t.Fatalf("its rename stamped: %v", n)
	}
	if n := numOr0(get(t, old, "routines", 0, "_f", "ex")); n != 1799999999000 {
		t.Fatalf("the sets it did not change keep the stored stamp: %v", n)
	}
}

func TestOlderAppThatReadTheLatestChangeStillChangesIt(t *testing.T) {
	cur := stored()
	cur["edited"] = jobj(`{"restSec": 1799999999000}`)
	seen := cp(cur)
	seen["restSec"] = 45.0
	mustPut(t, cur, seen, Options{OverRead: true})
	if num(seen["restSec"]) != 45 {
		t.Fatalf("a change over the latest revision: %v", seen["restSec"])
	}
	if n := numOr0(get(t, seen, "edited", "restSec")); n < NOW {
		t.Fatalf("stamped: %v", n)
	}
	blind := cp(cur)
	delete(blind, "edited")
	blind["restSec"] = 30.0
	mustPut(t, cur, blind, Options{OverRead: true})
	if num(blind["restSec"]) != 30 {
		t.Fatalf("a writer with no record goes through: %v", blind["restSec"])
	}
	replace := cp(cur)
	replace["edited"] = core.Obj{}
	replace["restSec"] = 120.0
	mustPut(t, cur, replace, Options{})
	if num(replace["restSec"]) != 120 {
		t.Fatalf("a replace is not held against the record: %v", replace["restSec"])
	}
}

func TestWriteIDsNeverStampedAsSettings(t *testing.T) {
	cur := stored()
	cur["_wid"] = "new"
	cur["_wids"] = core.Arr{"a", "b"}
	cur["edited"] = jobj(`{"restSec": 1799999996000, "_wid": 1799999993000}`)
	old := cp(cur)
	old["_wid"] = "older"
	old["_wids"] = core.Arr{"a"}
	delete(old, "edited")
	old["edited"] = jobj(`{"restSec": 1799999996000}`)

	mustPut(t, cur, old, Options{OverRead: true})
	if hasKey(old["edited"], "_wid") || hasKey(old["edited"], "_wids") {
		t.Fatal("write ids stamped as settings")
	}
}

func TestOlderAppAddingExerciseToRoutineWithOneTwice(t *testing.T) {
	cur := stored()
	cur["routines"] = jarr(`[{"id": "r1", "name": "Push", "_ts": 1799999991000, "ex": [
		{"id": "sq", "sets": 4, "pyramid": [12, 10, 8, 6]}, {"id": "bench", "sets": 3}, {"id": "sq", "sets": 3, "pyramid": [5, 5, 3]}]}]`)
	next := cp(cur)
	delete(next, "edited")
	isObj(t, asArr(t, next["routines"])[0])["ex"] = jarr(`[
		{"id": "sq", "sets": 4}, {"id": "row", "sets": 3}, {"id": "bench", "sets": 3}, {"id": "sq", "sets": 3}, {"id": "curl", "sets": 2}]`)
	mustPut(t, cur, next, Options{OverRead: true})
	got := core.Arr{}
	for _, e := range asArr(t, get(t, next, "routines", 0, "ex")) {
		if p, ok := isObj(t, e)["pyramid"]; ok {
			got = append(got, p)
		} else {
			got = append(got, nil)
		}
	}
	eqJSON(t, got, `[[12, 10, 8, 6], null, null, [5, 5, 3], null]`)
}

// RC verify 2026-10-07: an older app that changed the same setting, plan day or routine field
// twice in a row had its second change set back to its first.
func TestOlderAppChangingSameFieldTwiceKeepsSecondChange(t *testing.T) {
	cur := stored()
	cur["edited"] = jobj(`{"restSec": 1799999996000, "week.1": 1799999996000}`)
	cur["routines"] = jarr(`[{"id": "r1", "name": "Legs", "ex": [{"id": "a", "sets": 3}], "_ts": 1799999996000, "_f": {"name": 1799999996000, "ex": 1799999996000}},
		{"id": "r2", "name": "Pull", "ex": [], "_ts": 1799999991000}]`)
	old := cp(cur) // what v1.3.9 read, record and all
	put := func(doc core.Obj, now float64, stamped bool) core.Obj {
		next := cp(doc)
		mustPut(t, cp(cur), next, Options{OverRead: true, Stamped: stamped, Now: now})
		cur = next
		return next
	}
	// 1st change
	old["restSec"] = 120.0
	old["week"] = jobj(`{"1": ["r1"]}`)
	r0 := isObj(t, asArr(t, old["routines"])[0])
	r0["name"] = "Legs B"
	r0["ex"] = append(asArr(t, r0["ex"]), jobj(`{"id": "b", "sets": 3}`))
	r0["_ts"] = NOW - 100
	old["routines"] = core.Arr{asArr(t, old["routines"])[1], asArr(t, old["routines"])[0]}
	old["_ts"] = NOW - 100
	put(old, NOW, false)
	if num(cur["restSec"]) != 120 {
		t.Fatalf("1st change: %v", cur["restSec"])
	}
	// 2nd change of the same fields, on the same copy (it never read the one it wrote)
	old["restSec"] = 150.0
	old["week"] = jobj(`{"1": ["r1", "r2"]}`)
	r1 := routineByID(t, old, "r1")
	r1["name"] = "Legs C"
	r1["ex"] = append(asArr(t, r1["ex"]), jobj(`{"id": "c", "sets": 3}`))
	r1["_ts"] = NOW + 900
	old["routines"] = core.Arr{asArr(t, old["routines"])[1], asArr(t, old["routines"])[0]}
	old["_ts"] = NOW + 900
	put(old, NOW+1000, false)
	if num(cur["restSec"]) != 150 {
		t.Fatalf("2nd change: %v", cur["restSec"])
	}
	eqJSON(t, cur["week"], `{"1": ["r1", "r2"]}`)
	if v := routineByID(t, cur, "r1")["name"]; v != "Legs C" {
		t.Fatalf("routine name: %v", v)
	}
	ids := core.Arr{}
	for _, e := range asArr(t, routineByID(t, cur, "r1")["ex"]) {
		ids = append(ids, isObj(t, e)["id"])
	}
	eqJSON(t, ids, `["a", "b", "c"]`)
	order := core.Arr{}
	for _, r := range asArr(t, cur["routines"]) {
		order = append(order, isObj(t, r)["id"])
	}
	eqJSON(t, order, `["r1", "r2"]`)
	if n := numOr0(get(t, cur, "edited", "restSec")); n < NOW+1000 {
		t.Fatalf("stamped: %v", n)
	}
	// a 3rd write of something else, then a 4th of the first field again: still its own
	old["theme"] = "dark"
	put(old, NOW+2000, false)
	old["restSec"] = 75.0
	put(old, NOW+3000, false)
	if num(cur["restSec"]) != 75 {
		t.Fatalf("4th write: %v", cur["restSec"])
	}
	if cur["theme"] != "dark" {
		t.Fatalf("3rd write: %v", cur["theme"])
	}
	if v := routineByID(t, cur, "r1")["name"]; v != "Legs C" {
		t.Fatalf("routine name after other writes: %v", v)
	}
}

func routineByID(t *testing.T, doc core.Obj, id string) core.Obj {
	t.Helper()
	for _, r := range asArr(t, doc["routines"]) {
		m := isObj(t, r)
		if m["id"] == id {
			return m
		}
	}
	t.Fatalf("no routine %s", id)
	return nil
}

func TestServerStampHoldsAgainstAnotherOlderCopy(t *testing.T) {
	cur := stored()
	cur["edited"] = jobj(`{"restSec": 1799999996000}`)
	before := cp(cur)
	before["edited"] = jobj(`{"restSec": 1799999992000}`) // the other phone read an earlier copy
	one := cp(cur)
	one["restSec"] = 120.0
	mustPut(t, cp(cur), one, Options{OverRead: true})
	cur = one
	other := cp(before) // back from a dead spot: its merge kept its own
	other["restSec"] = 90.0
	mustPut(t, cp(cur), other, Options{OverRead: true, Now: NOW + 1000})
	if num(other["restSec"]) != 120 {
		t.Fatalf("the stamped change: %v", other["restSec"])
	}
	// and an updated app's write in between keeps the record of the stamp still stored
	app := cp(one)
	app["theme"] = "x"
	mustPut(t, cp(one), app, Options{OverRead: true, Stamped: true, Now: NOW + 2000})
	if got, want := get(t, app, "_unstamped", "ed", "restSec"), get(t, one, "edited", "restSec"); num(got) != num(want) {
		t.Fatalf("_unstamped.ed.restSec = %v, want %v", got, want)
	}
}

func TestOwnNextChangeGoesThroughOldCopyComingBackDoesNot(t *testing.T) {
	cur := stored()
	put := func(doc core.Obj, now float64, stamped bool) core.Obj {
		next := cp(doc)
		mustPut(t, cp(cur), next, Options{OverRead: true, Stamped: stamped, Now: now})
		cur = next
		return next
	}
	old := cp(cur) // what v1.3.9 read, record and all
	old["restSec"] = 180.0
	old["workouts"] = append(asArr(t, old["workouts"]), jobj(`{"id": "w3", "d": "2026-10-03", "start": 5, "end": 6,
		"entries": [{"id": "bench", "sets": [{"w": 60, "r": 5}]}], "_ts": 1799999999950}`))
	put(old, NOW, false)
	setList := get(t, old, "workouts", 2, "entries", 0, "sets").(core.Arr)
	isObj(t, asArr(t, get(t, old, "workouts", 2, "entries"))[0])["sets"] = append(setList, jobj(`{"w": 70, "r": 5}`))
	put(old, NOW+1000, false)
	if n := len(asArr(t, get(t, cur, "workouts", 2, "entries", 0, "sets"))); n != 2 {
		t.Fatalf("sets: %d", n)
	}
	// an updated app changes the queue (and reads the server's copy, so it sends the stamps)
	app := cp(cur)
	delete(app, "_unstamped")
	delete(app, "_prior")
	app["queue"] = jobj(`{"ids": ["b"]}`)
	app["edited"] = MergeEdits(app["edited"], jobj(`{"queue": 1800000002000}`))
	put(app, NOW+2000, true)
	if hasKey(app, "_prior") {
		t.Fatal("a stamped write left _prior")
	}
	// the older app, on its own copy: a 3rd logged set and a second change of the rest time are
	// its own and land, the queue it still holds is the one from before and stays set back
	old["restSec"] = 270.0
	isObj(t, asArr(t, get(t, old, "workouts", 2, "entries"))[0])["sets"] = append(asArr(t, get(t, old, "workouts", 2, "entries", 0, "sets")), jobj(`{"w": 80, "r": 3}`))
	put(old, NOW+3000, false)
	if num(cur["restSec"]) != 270 {
		t.Fatalf("rest time: %v", cur["restSec"])
	}
	ws := core.Arr{}
	for _, x := range asArr(t, get(t, cur, "workouts", 2, "entries", 0, "sets")) {
		ws = append(ws, isObj(t, x)["w"])
	}
	eqJSON(t, ws, `[60, 70, 80]`)
	eqJSON(t, cur["queue"], `{"ids": ["b"]}`)
	// a new pick of the queue it makes before it reads the profile again is its own choice
	old["queue"] = jobj(`{"ids": ["c"]}`)
	put(old, NOW+4000, false)
	eqJSON(t, cur["queue"], `{"ids": ["c"]}`)
	if n := numOr0(get(t, cur, "edited", "queue")); n < NOW+4000 {
		t.Fatalf("queue stamp: %v", n)
	}
	// a workout that is removed takes its history with it
	found := false
	for k := range isObj(t, cur["_prior"]) {
		if len(k) >= 12 && k[:12] == "workouts|w3|" {
			found = true
		}
	}
	if !found {
		t.Fatal("no _prior for the new workout")
	}
	old["workouts"] = core.Arr{asArr(t, old["workouts"])[0], asArr(t, old["workouts"])[1]}
	put(old, NOW+5000, false)
	for k := range asMap(cur["_prior"]) {
		if len(k) >= 12 && k[:12] == "workouts|w3|" {
			t.Fatalf("_prior kept for the removed workout: %s", k)
		}
	}
	if n := numOr0(get(t, cur, "deleted", "workouts", "w3")); n <= 0 {
		t.Fatalf("removal not recorded: %v", n)
	}
}

func TestFieldWithNoHistoryPutBackAsBefore(t *testing.T) {
	cur := stored()
	cur["edited"] = jobj(`{"restSec": 1799999999000}`) // changed on an updated app since the old copy
	old := cp(cur)
	old["edited"] = jobj(`{"restSec": 1799999992000}`)
	old["restSec"] = 45.0 // a value it never held: without _prior, still put back
	mustPut(t, cp(cur), old, Options{OverRead: true})
	if num(old["restSec"]) != 90 {
		t.Fatalf("put back: %v", old["restSec"])
	}
}

// #779: an older app keeps `coach` as one value read earlier, so its push dropped every Coach line,
// log entry and Undo snapshot another device had added since. They are joined with the stored ones.
func TestUnstampedPushKeepsCoachLinesAnotherDeviceAdded(t *testing.T) {
	cur := cp(stored())
	cur["coach"] = jobj(`{"cadence": "off",
		"chat": [{"id": "c1", "at": 1799999999100}, {"id": "c2", "at": 1799999999200}],
		"log": [{"id": "l1", "at": 1799999999200, "kind": "review"}],
		"snapshots": [{"at": 1799999999150, "proposalId": "p1", "routines": []}, {"at": 1799999999300, "proposalId": "p2", "routines": []}]}`)
	next := cp(stored())
	next["coach"] = jobj(`{"cadence": "off",
		"chat": [{"id": "c1", "at": 1799999999100}, {"id": "a1", "at": 1799999999900}],
		"log": [{"id": "r1", "at": 1799999999900, "kind": "revert", "proposalId": "p2"}],
		"snapshots": [{"at": 1799999999150, "proposalId": "p1", "routines": []}]}`)
	mustPut(t, cur, next, Options{OverRead: true})
	ids := func(path ...any) core.Arr {
		out := core.Arr{}
		for _, x := range asArr(t, get(t, next, path...)) {
			out = append(out, isObj(t, x)["id"])
		}
		return out
	}
	eqJSON(t, ids("coach", "chat"), `["c1", "c2", "a1"]`)
	eqJSON(t, ids("coach", "log"), `["l1", "r1"]`)
	props := core.Arr{}
	for _, x := range asArr(t, get(t, next, "coach", "snapshots")) {
		props = append(props, isObj(t, x)["proposalId"])
	}
	eqJSON(t, props, `["p1"]`) // p2 was undone
}

// A document nested too deep to compare is the bad request the JS throws a RangeError for.
func TestTooDeepIsADistinguishableError(t *testing.T) {
	doc := jobj(`{"workouts": [], "routines": []}`)
	var v any = "leaf"
	for i := 0; i < maxNesting+2; i++ {
		v = core.Arr{v}
	}
	doc["x"] = v
	if _, err := StampPut(nil, doc, Options{Now: NOW}); !errors.Is(err, ErrTooDeep) {
		t.Fatalf("want ErrTooDeep, got %v", err)
	}
	if _, err := StampPut(nil, jobj(`{"workouts": [], "routines": []}`), Options{Now: NOW}); err != nil {
		t.Fatalf("a normal document: %v", err)
	}
}
