package syncstamps

// Ported from api/test/challenges-merge.test.js, equipment-per-gym.test.js,
// exercise-aliases.test.js, rest-off-data-safety.test.js, sync-hr.test.js and the sync-stamps
// parts of small-fixes-data-safety.test.js.

import (
	"strings"
	"testing"

	"app/core"
)

func TestPushFromBeforeABadgeKeepsTheBadge(t *testing.T) {
	cur := jobj(`{"_ts": 1, "challenges": {"2026-11": {"picked": [{"id": "workouts", "n": 12}, {"id": "newex", "n": 3}, {"id": "muscles", "n": 6}], "done": ["workouts", "muscles"], "at": 10}}}`)
	next := jobj(`{"_ts": 2, "challenges": {"2026-11": {"picked": [{"id": "workouts", "n": 12}, {"id": "newex", "n": 3}, {"id": "muscles", "n": 6}], "done": ["newex"], "at": 10}}}`)
	for _, stamped := range []bool{true, false} {
		out := mustPut(t, cp(cur), cp(next), Options{Stamped: stamped, OverRead: true, Now: 100})
		eqJSON(t, get(t, out, "challenges", "2026-11", "done"), `["muscles", "newex", "workouts"]`)
	}
}

func TestOlderAppThatNeverKnewChallengesKeepsThem(t *testing.T) {
	cur := jobj(`{"_ts": 1, "challenges": {"2026-11": {"picked": [{"id": "workouts", "n": 12}], "done": ["workouts"], "at": 10}}}`)
	out := mustPut(t, cp(cur), jobj(`{"_ts": 2, "unit": "kg"}`), Options{OverRead: true, Now: 100})
	eqJSON(t, out["challenges"], `{"2026-11": {"picked": [{"id": "workouts", "n": 12}], "done": ["workouts"], "at": 10}}`)
}

func TestChallengeResetStartsOver(t *testing.T) {
	cur := jobj(`{"_ts": 1, "challenges": {"2026-11": {"picked": [{"id": "workouts", "n": 12}], "done": ["workouts"], "at": 10}}}`)
	out := mustPut(t, cp(cur), jobj(`{"_ts": 2, "resetAt": 50}`), Options{Stamped: true, Now: 100})
	if hasKey(out, "challenges") {
		t.Fatalf("reset kept challenges: %v", out["challenges"])
	}
}

func TestChallengeFirstPicksWinAndValueStaysSmall(t *testing.T) {
	a := jobj(`{"2026-11": {"picked": [{"id": "workouts", "n": 12}, {"id": "newex", "n": 3}, {"id": "muscles", "n": 6}], "done": [], "at": 5}}`)
	b := jobj(`{"2026-11": {"picked": [{"id": "weeks", "n": 4}], "done": ["weeks"], "at": 9}}`)
	eqJSON(t, get(t, MergeChallenges(a, b), "2026-11", "picked"), `[{"id": "workouts", "n": 12}, {"id": "newex", "n": 3}, {"id": "muscles", "n": 6}]`)
	big := core.Obj{}
	for i := 0; i < 40; i++ {
		month := jsStr(float64(2020+i/12)) + "-"
		if m := (i % 12) + 1; m < 10 {
			month += "0"
		}
		month += jsStr(float64((i % 12) + 1))
		big[month] = jobj(`{"picked": [{"id": "workouts", "n": 12}], "done": ["workouts"], "at": 1}`)
	}
	big["junk"] = jobj(`{"picked": []}`)
	if n := len(CleanChallenges(big)); n != 24 {
		t.Fatalf("kept %d months, want 24", n)
	}
}

// Equipment per gym (#808): an older app rebuilds a profile without its gym's lists; the server
// puts them back.
func TestOlderAppRebuildsProfileWithoutGymLists(t *testing.T) {
	cur := jobj(`{
		"_ts": 1799999999500, "_rev": 7, "unit": "kg",
		"plates": {"kg": {"20": 1, "_ts": 5}}, "dumbbells": {"kg": {"weights": [5, 10], "_ts": 5}},
		"barDefaults": {"kg": {"barbell": 15}}, "stackWeights": {},
		"invGym": "home", "activeEquipId": "home",
		"equipProfiles": [
			{"id": "home", "name": "Home", "equipment": ["barbell"], "plates": {"kg": {"20": 1, "_ts": 5}},
			 "dumbbells": {"kg": {"weights": [5, 10], "_ts": 5}}, "barDefaults": {"kg": {"barbell": 15}}, "stackWeights": {}, "_ts": 1799999991000},
			{"id": "big", "name": "Big gym", "equipment": ["barbell"], "plates": {"kg": {"_ts": 6}},
			 "dumbbells": {"kg": {"weights": [2, 4, 6], "_ts": 6}}, "barDefaults": {}, "stackWeights": {}, "_ts": 1799999991000}],
		"workouts": [{"id": "w1", "d": "2026-10-01", "start": 1, "end": 2, "gym": {"id": "big", "name": "Big gym"}, "entries": []}],
		"edited": {}, "deleted": {}}`)
	next := cp(cur)
	delete(next, "deleted")
	delete(next, "edited")
	delete(next, "_rev")
	delete(next, "invGym")
	profiles := core.Arr{}
	for _, p := range asArr(t, next["equipProfiles"]) {
		id := isObj(t, p)["id"]
		name := isObj(t, p)["name"]
		if id == "big" {
			name = "Fitness park"
		}
		profiles = append(profiles, core.Obj{"id": id, "name": name, "equipment": isObj(t, p)["equipment"], "_ts": isObj(t, p)["_ts"]})
	}
	next["equipProfiles"] = profiles
	w := isObj(t, asArr(t, next["workouts"])[0])
	delete(w, "gym")

	mustPut(t, cur, next, Options{OverRead: true})
	big := profileByID(t, next, "big")
	if big["name"] != "Fitness park" {
		t.Fatalf("its rename: %v", big["name"])
	}
	eqJSON(t, big["dumbbells"], `{"kg": {"weights": [2, 4, 6], "_ts": 6}}`)
	eqJSON(t, profileByID(t, next, "home")["barDefaults"], `{"kg": {"barbell": 15}}`)
	eqJSON(t, get(t, next, "workouts", 0, "gym"), `{"id": "big", "name": "Big gym"}`)
	if next["invGym"] != "home" {
		t.Fatalf("invGym: %v", next["invGym"])
	}
}

func profileByID(t *testing.T, doc core.Obj, id string) core.Obj {
	t.Helper()
	for _, p := range asArr(t, doc["equipProfiles"]) {
		if isObj(t, p)["id"] == id {
			return isObj(t, p)
		}
	}
	t.Fatalf("no equip profile %s", id)
	return nil
}

func TestOlderAppEditingPlatesWritesTopLevelOnly(t *testing.T) {
	cur := jobj(`{"_ts": 1799999999500, "unit": "kg",
		"plates": {"kg": {"20": 1, "_ts": 5}}, "dumbbells": {"kg": {"weights": [5, 10], "_ts": 5}},
		"barDefaults": {"kg": {"barbell": 15}}, "stackWeights": {},
		"equipProfiles": [
			{"id": "home", "name": "Home", "plates": {"kg": {"20": 1, "_ts": 5}}, "dumbbells": {"kg": {"weights": [5, 10], "_ts": 5}}, "barDefaults": {"kg": {"barbell": 15}}, "stackWeights": {}, "_ts": 1799999991000},
			{"id": "big", "name": "Big gym", "plates": {"kg": {"_ts": 6}}, "dumbbells": {"kg": {"weights": [2, 4, 6], "_ts": 6}}, "barDefaults": {}, "stackWeights": {}, "_ts": 1799999991000}],
		"workouts": [], "edited": {}, "deleted": {}}`)
	next := cp(cur)
	next["plates"] = jobj(`{"kg": {"20": 2, "10": 1, "_ts": 1799999999900}}`)
	mustPut(t, cur, next, Options{OverRead: true, Stamped: true})
	eqJSON(t, get(t, next, "plates", "kg"), `{"20": 2, "10": 1, "_ts": 1799999999900}`)
	eqJSON(t, get(t, next, "equipProfiles", 1, "plates"), `{"kg": {"_ts": 6}}`)
	eqJSON(t, get(t, next, "equipProfiles", 0, "plates"), `{"kg": {"20": 1, "_ts": 5}}`)
}

func TestAPIBuiltInAliasesStampedPerExercise(t *testing.T) {
	before := jobj(`{"_ts": 10, "exAliases": {"a": ["Old"], "b": ["Row"]}, "edited": {"exAliases.a": 10, "exAliases.b": 10}}`)
	after := cp(before)
	isObj(t, after["exAliases"])["a"] = core.Arr{}
	mustPut(t, before, after, Options{OverRead: true, Now: 100})
	if n := numOr0(get(t, after, "edited", "exAliases.a")); n != 100 {
		t.Fatalf("stamp: %v", n)
	}
	if n := numOr0(get(t, after, "edited", "exAliases.b")); n != 10 {
		t.Fatalf("other exercise stamp: %v", n)
	}
	eqJSON(t, after["exAliases"], `{"a": [], "b": ["Row"]}`)
}

func TestAPIModulesStampedOnItsOwn(t *testing.T) {
	before := jobj(`{"_ts": 10, "modules": {"body": true, "coach": true}, "edited": {"modules.body": 10, "modules.coach": 10}}`)
	after := cp(before)
	isObj(t, after["modules"])["body"] = false
	mustPut(t, before, after, Options{OverRead: true, Now: 100})
	if n := numOr0(get(t, after, "edited", "modules.body")); n != 100 {
		t.Fatalf("stamp: %v", n)
	}
	if n := numOr0(get(t, after, "edited", "modules.coach")); n != 10 {
		t.Fatalf("other module stamp: %v", n)
	}
}

func restDoc() core.Obj {
	return jobj(`{"_ts": 100, "unit": "kg",
		"routines": [{"id": "r1", "name": "Upper", "_ts": 7, "ex": [{"id": "0025", "sets": 3, "reps": 8, "weight": 60}]}]}`)
}

func withRestOff(t *testing.T) core.Obj {
	t.Helper()
	s := restDoc()
	ex := isObj(t, asArr(t, get(t, s, "routines", 0, "ex"))[0])
	ex["restOff"] = true
	return s
}

func TestStampedWriteKeepsRestOff(t *testing.T) {
	next := withRestOff(t)
	next["_ts"] = 200.0
	out := mustPut(t, restDoc(), next, Options{Stamped: true, Now: 300})
	if v := get(t, out, "routines", 0, "ex", 0, "restOff"); v != true {
		t.Fatalf("restOff: %v", v)
	}
}

func TestOlderAppWritingRoutineDoesNotTakeRestOffAway(t *testing.T) {
	cur := withRestOff(t)
	next := restDoc() // it rebuilt the exercise from the fields it knows
	next["_ts"] = 200.0
	out := mustPut(t, cur, next, Options{Stamped: false, OverRead: true, Now: 300})
	if v := get(t, out, "routines", 0, "ex", 0, "restOff"); v != true {
		t.Fatalf("restOff: %v", v)
	}
}

const hrSetsJSON = `[{"w": 60, "r": 8, "done": true, "hr": {"avg": 128, "max": 149}, "restHr": {"avg": 110, "max": 131}}]`

func hrDoc(setsJSON string) core.Obj {
	return jobj(`{"_ts": 10, "unit": "kg", "workouts": [{"id": "w1", "d": "2026-10-10", "_ts": 5,
		"entries": [{"id": "0025", "sets": ` + setsJSON + `}]}], "routines": []}`)
}

func TestHeartRateFieldsStayThroughEveryWriter(t *testing.T) {
	cur := hrDoc(hrSetsJSON)
	for _, stamped := range []bool{true, false} {
		out := mustPut(t, cp(cur), cp(cur), Options{Stamped: stamped, Now: 20})
		eqJSON(t, get(t, out, "workouts", 0, "entries", 0, "sets"), hrSetsJSON)
	}
}

func TestDocumentWithoutHeartRateComesOutWithoutIt(t *testing.T) {
	const plain = `[{"w": 60, "r": 8, "done": true}]`
	cur := hrDoc(plain)
	for _, stamped := range []bool{true, false} {
		out := mustPut(t, cp(cur), cp(cur), Options{Stamped: stamped, Now: 20})
		eqJSON(t, get(t, out, "workouts", 0, "entries", 0, "sets"), plain)
		s := jsJSON(out)
		if strings.Contains(s, `"hr"`) || strings.Contains(s, "restHr") {
			t.Fatalf("heart rate came from nowhere: %s", s)
		}
	}
}

func TestOlderAppEditingAnotherWorkoutLeavesHeartRateAlone(t *testing.T) {
	cur := hrDoc(hrSetsJSON)
	next := cp(cur)
	next["workouts"] = append(asArr(t, next["workouts"]), jobj(`{"id": "w2", "d": "2026-10-11", "entries": [{"id": "0001", "sets": [{"w": 60, "r": 8, "done": true}]}]}`))
	out := mustPut(t, cur, next, Options{Stamped: false, Now: 20})
	eqJSON(t, get(t, out, "workouts", 0, "entries", 0, "sets"), hrSetsJSON)
}

func hubDoc() core.Obj {
	return jobj(`{"_ts": 10, "unit": "kg",
		"workouts": [{"id": "w1", "d": "2026-10-15", "_ts": 5, "hr": {"avg": 131, "max": 162, "src": "hc", "n": 601}, "entries": [{"id": "0025", "sets": ` + hrSetsJSON + `}]}],
		"bodyweight": [{"d": "2026-10-14", "w": 81, "t": 3}, {"d": "2026-10-15", "w": 80.4, "t": 4, "src": "hc"}], "routines": []}`)
}

func TestSessionHeartRateAndWeighInMarkStay(t *testing.T) {
	cur := hubDoc()
	for _, stamped := range []bool{true, false} {
		out := mustPut(t, cp(cur), cp(cur), Options{Stamped: stamped, Now: 20})
		eqJSON(t, get(t, out, "workouts", 0, "hr"), `{"avg": 131, "max": 162, "src": "hc", "n": 601}`)
		eqJSON(t, out["bodyweight"], `[{"d": "2026-10-14", "w": 81, "t": 3}, {"d": "2026-10-15", "w": 80.4, "t": 4, "src": "hc"}]`)
	}
}

func TestOlderAppDroppingSessionHeartRateGetsItBack(t *testing.T) {
	cur := hubDoc()
	next := cp(cur)
	w := isObj(t, asArr(t, next["workouts"])[0])
	delete(w, "hr")
	w["name"] = "Push"
	out := mustPut(t, cur, next, Options{Stamped: false, Now: 20})
	eqJSON(t, get(t, out, "workouts", 0, "hr"), `{"avg": 131, "max": 162, "src": "hc", "n": 601}`)
}

// The v1.4.2 small fixes: the new optional data survives PUT /api/data's stamping, also when an
// app from before it writes over it without knowing it.
func TestDayPhotosIsAStampedMap(t *testing.T) {
	found := false
	for _, f := range STAMPED_MAPS {
		if f == "dayPhotos" {
			found = true
		}
	}
	if !found {
		t.Fatal("dayPhotos is not a stamped map")
	}
}

func smallFixDoc() core.Obj {
	return jobj(`{"_ts": 100, "unit": "kg",
		"routines": [{"id": "r1", "name": "Upper", "_ts": 7, "ex": [{"id": "0025", "sets": 3, "reps": 8, "weight": 60, "warmupRestSec": 45}, {"id": "0098", "sets": 3, "reps": 10, "side": true}]}],
		"workouts": [{"id": "w1", "d": "2026-10-01", "start": 1, "entries": [], "media": [{"kind": "image", "hash": "h1"}], "_ts": 8}],
		"dayNotes": {"2026-10-02": {"tag": "sick", "_ts": 10}}}`)
}

func smallFixWithNew(t *testing.T) core.Obj {
	s := smallFixDoc()
	t.Helper()
	ex := asArr(t, get(t, s, "routines", 0, "ex"))
	isObj(t, ex[0])["warmupRestOff"] = true
	isObj(t, ex[0])["subs"] = core.Arr{"0047"}
	isObj(t, ex[1])["sideRestSec"] = 20.0
	s["dayPhotos"] = jobj(`{"h2": {"d": "2026-10-03", "m": {"kind": "image", "hash": "h2"}, "_ts": 11}}`)
	return s
}

func TestDocumentFromBeforeNewFieldsStoredAsSent(t *testing.T) {
	cur, next := smallFixDoc(), smallFixDoc()
	next["_ts"] = 200.0
	out := mustPut(t, cur, next, Options{Stamped: true, Now: 300})
	eqJSON(t, withoutBookkeeping(out), jsJSON(withoutBookkeeping(smallFixDoc())))
	s := jsJSON(out)
	for _, bad := range []string{"dayPhotos", `"subs"`, "warmupRestOff", "sideRestSec"} {
		if strings.Contains(s, bad) {
			t.Fatalf("%s appeared: %s", bad, s)
		}
	}
}

func TestOlderAppDoesNotTakeNewFieldsAway(t *testing.T) {
	cur := smallFixWithNew(t)
	next := smallFixDoc()                  // an older app's copy: it never knew dayPhotos
	next["routines"] = cp(cur)["routines"] // its routines as it read them, fields and all
	next["_ts"] = 200.0
	out := mustPut(t, cur, next, Options{Stamped: false, OverRead: true, Now: 300})
	eqJSON(t, out["dayPhotos"], `{"h2": {"d": "2026-10-03", "m": {"kind": "image", "hash": "h2"}, "_ts": 11}}`)
	if !sameJSON(get(t, out, "routines", 0, "ex"), get(t, cur, "routines", 0, "ex")) {
		t.Fatalf("routine exercises changed: %s", jsJSON(get(t, out, "routines", 0, "ex")))
	}
}
