package coachpayload

import (
	"strings"
	"testing"
	"time"

	"app/core"
)

// The Coach doing more (v1.4.5): changes to the workout in progress (`adapt`), warm-ups and
// programmes in a review, and the newer picture the payload carries. The validator half of this
// file's JS original lives in validate; only the payload and context halves are ported here.

var adaptNow = int64(1793793600000) // 2026-11-04T12:00:00Z, a fixed clock

func adaptDay(n int) string {
	return time.UnixMilli(adaptNow).UTC().AddDate(0, 0, -n).Format("2006-01-02")
}

func adaptSet(w, r float64, done bool, extra core.Obj) core.Obj {
	s := core.Obj{"w": w, "r": r, "done": done}
	for k, v := range extra {
		s[k] = v
	}
	return s
}

func adaptState() core.Obj {
	return core.Obj{
		"unit": "kg", "lang": "en", "warmupAuto": "compounds", "bwDaily": "avg",
		"equipFilterOn": true, "activeEquipId": "g1",
		"equipProfiles": core.Arr{core.Obj{"id": "g1", "name": "Home garage", "equipment": core.Arr{"barbell", "dumbbell", "body weight", "bench"}}},
		"plates":        core.Obj{"kg": core.Obj{"20": 1.0, "10": 2.0, "5": 2.0, "2.5": 1.0, "_ts": 1.0}},
		"dumbbells":     core.Obj{"kg": core.Obj{"weights": core.Arr{5.0, 10.0, 15.0, 20.0}, "_ts": 1.0}},
		"routines": core.Arr{
			core.Obj{"id": "push", "name": "Push", "ex": core.Arr{
				core.Obj{"id": "0025", "sets": 3.0, "reps": 5.0, "weight": 80.0, "warmup": "own",
					"warmupRows": core.Arr{core.Obj{"wb": true, "r": 10.0}, core.Obj{"wp": 60.0, "r": 5.0}}},
				core.Obj{"id": "0294", "sets": 3.0, "reps": 10.0, "weight": 14.0, "warmupSets": 2.0},
			}},
			core.Obj{"id": "legs", "name": "Legs", "ex": core.Arr{
				core.Obj{"id": "0043", "sets": 5.0, "reps": 5.0, "weight": 100.0, "warmup": "auto"},
			}},
		},
		"week": core.Obj{"1": core.Arr{"push"}, "4": core.Arr{"legs"}},
		"programmes": core.Obj{"p1": core.Obj{"id": "p1", "name": "Bench block", "at": 5.0, "weeks": core.Arr{
			core.Obj{"t": core.Obj{"0025": core.Obj{"pct": 75.0}}},
			core.Obj{"t": core.Obj{"push:0025": core.Obj{"pct": 80.0, "rpe": 8.0}}},
			core.Obj{"deload": true},
		}}},
		"programme": core.Obj{"id": "p1", "startedOn": adaptDay(9), "cycle": 1.0, "bump": 0.0},
		"challenges": core.Obj{challengeMonth(): core.Obj{
			"picked": core.Arr{
				core.Obj{"id": "workouts", "n": 12.0},
				core.Obj{"id": "volume", "n": 50000.0, "u": "kg"},
				core.Obj{"id": "evil<script>", "n": 3.0},
			},
			"done": core.Arr{"workouts"}, "at": 1.0,
		}},
		"bodyweight": core.Arr{
			core.Obj{"d": adaptDay(3), "w": 80.4, "t": 1.0, "ins": core.Arr{core.Obj{"id": "a", "w": 80.0}, core.Obj{"id": "b", "w": 80.8}}},
			core.Obj{"d": adaptDay(1), "w": 80.1, "t": 1.0},
		},
		"workouts": core.Arr{
			core.Obj{"id": "w1", "d": adaptDay(20), "name": "Push", "entries": core.Arr{
				core.Obj{"id": "0025", "sets": core.Arr{adaptSet(50, 5, true, core.Obj{"warmup": true}), adaptSet(80, 5, true, nil), adaptSet(80, 5, true, nil)}},
			}},
			core.Obj{"id": "w2", "d": adaptDay(5), "name": "Legs", "entries": core.Arr{
				core.Obj{"id": "0043", "sets": core.Arr{adaptSet(100, 5, true, nil), adaptSet(100, 5, true, nil), adaptSet(100, 5, true, nil)}},
			}},
			core.Obj{"id": "w3", "d": adaptDay(1), "name": "Push", "entries": core.Arr{
				core.Obj{"id": "0025", "sets": core.Arr{adaptSet(80, 5, true, nil), adaptSet(80, 5, true, nil), adaptSet(80, 4, true, nil)}},
				core.Obj{"id": "0294", "sets": core.Arr{adaptSet(14, 10, true, nil), adaptSet(14, 9, true, nil)}},
			}},
		},
		"coach": core.Obj{"consent": core.Obj{"agreedAt": 1.0}},
	}
}

func challengeMonth() string {
	return time.UnixMilli(adaptNow).UTC().Format("2006-01")
}

func adaptToday() core.Obj {
	return core.Obj{
		"name": "Push", "minutes": 15.0, "entries": core.Arr{
			core.Obj{"id": "0025", "target": core.Obj{"sets": 3.0, "reps": 5.0, "weight": 80.0},
				"sets": core.Arr{adaptSet(20, 10, true, core.Obj{"warmup": true}), adaptSet(80, 5, true, nil), adaptSet(80, 5, false, nil), adaptSet(80, 5, false, nil)}},
			core.Obj{"id": "0294", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 14.0},
				"sets": core.Arr{adaptSet(14, 10, false, nil), adaptSet(14, 10, false, nil), adaptSet(14, 10, false, nil)}},
			core.Obj{"id": "0043", "target": core.Obj{"sets": 3.0, "reps": 5.0, "weight": 100.0},
				"sets": core.Arr{adaptSet(100, 5, true, nil), adaptSet(100, 5, true, nil), adaptSet(100, 5, true, nil)}},
		},
	}
}

func TestContextWeeklySetsAndDaysSincePerMuscle(t *testing.T) {
	m := MuscleLoad(adaptState(), float64(adaptNow))
	var pecs core.Obj
	for _, x := range m {
		if core.Str(obj(x), "muscle") == "pectorals" {
			pecs = obj(x)
		}
	}
	if pecs == nil {
		t.Fatalf("no pectorals in %#v", m)
	}
	eq(t, pecs["sets7d"], 3)
	eq(t, pecs["sets72h"], 3)
	eq(t, pecs["daysSince"], 1)
	eq(t, pecs["weeklyAvg"], 1.3)
	for _, x := range m {
		o := obj(x)
		if core.Str(o, "muscle") == "glutes" || core.Str(o, "muscle") == "quads" {
			eq(t, o["daysSince"], 5)
		}
	}
}

func TestContextTheActiveGymAndChallenges(t *testing.T) {
	g := GymOf(adaptState())
	eq(t, g, core.Obj{
		"unit": "kg", "equipment": []string{"barbell", "dumbbell", "body weight", "bench"},
		"plates": core.Arr{2.5, 5.0, 10.0, 20.0}, "dumbbells": core.Arr{5.0, 10.0, 15.0, 20.0},
	})
	b, _ := core.Marshal(g)
	if strings.Contains(string(b), "garage") {
		t.Fatal("the gym's name stays home")
	}
	if got := GymOf(core.Obj{"unit": "kg"}); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
	eq(t, ChallengesOf(adaptState(), float64(adaptNow)), core.Obj{"month": challengeMonth(), "goals": core.Arr{
		core.Obj{"id": "workouts", "n": 12.0, "done": true},
		core.Obj{"id": "volume", "n": 50000.0, "u": "kg"},
	}})
	off := adaptState()
	off["monthlyChallenges"] = false
	if got := ChallengesOf(off, float64(adaptNow)); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
}

func TestReviewPayloadCarriesWarmupsProgrammesMusclesGymChallenges(t *testing.T) {
	p := buildOK(t, adaptState(), Options{Kind: "review", Now: float64(adaptNow)})
	eq(t, at(t, p, "meta", "warmups"), "compounds")
	exs := core.List(obj(at(t, p, "plan", "routines", 0)), "ex")
	bench := obj(exs[0])
	eq(t, bench["warmup"], "own")
	eq(t, bench["warmupRows"], core.Arr{core.Obj{"bar": true, "reps": 10}, core.Obj{"pct": 60, "reps": 5}})
	eq(t, obj(exs[1])["warmupSets"], 2)
	eq(t, at(t, p, "plan", "routines", 1, "ex", 0, "warmup"), "auto")
	prog := obj(core.List(obj(p["plan"]), "programmes")[0])
	eq(t, prog["id"], "p1")
	eq(t, at(t, prog, "weeks", 1, "targets"), core.Arr{core.Obj{"exId": "0025", "routineId": "push", "pct": 80, "rpe": 8}})
	eq(t, prog["running"], core.Obj{"startedOn": adaptDay(9), "week": 2})
	if len(core.List(p, "muscles")) == 0 || obj(p["gym"]) == nil || obj(p["challenges"]) == nil {
		t.Fatal("muscles, the gym and the challenges all travel")
	}
	eq(t, at(t, p, "bodyweight", "daily"), "avg")
	S := adaptState()
	delete(S, "bwDaily")
	isNil(t, at(t, buildOK(t, S, Options{Kind: "review", Now: float64(adaptNow)}), "bodyweight", "daily"))
	var withN core.Obj
	for _, b := range core.List(obj(p["bodyweight"]), "series") {
		if obj(b)["n"] != nil {
			withN = obj(b)
		}
	}
	eq(t, withN, core.Obj{"d": adaptDay(3), "w": 80.4, "n": 2})
}

func TestTheFingerprintOfAPlanDoesNotMoveBecauseItGainedWarmupChoices(t *testing.T) {
	S := adaptState()
	plain := core.Obj{}
	for k, v := range S {
		plain[k] = v
	}
	delete(plain, "programmes")
	routines := core.Arr{}
	for _, r := range core.List(S, "routines") {
		ro := core.Obj{}
		for k, v := range obj(r) {
			ro[k] = v
		}
		ex := core.Arr{}
		for _, e := range core.List(obj(r), "ex") {
			eo := core.Obj{}
			for k, v := range obj(e) {
				if k != "warmup" && k != "warmupRows" {
					eo[k] = v
				}
			}
			ex = append(ex, eo)
		}
		ro["ex"] = ex
		routines = append(routines, ro)
	}
	plain["routines"] = routines
	eq(t, CanonicalPlan(plain), CanonicalPlan(S))
}

func TestAdaptPayloadTheRunningSessionIndexedLikeForLikeCandidates(t *testing.T) {
	p := buildOK(t, adaptState(), Options{Kind: "adapt", Now: float64(adaptNow), Today: adaptToday(),
		Focus: &Focus{Entry: intp(0), Reason: "pain"}, Note: "shoulder pinches at the bottom"})
	eq(t, p["task"], "adapt")
	indexed := core.List(obj(p["today"]), "entries")
	eq(t, []any{obj(indexed[0])["i"], obj(indexed[1])["i"], obj(indexed[2])["i"]}, []any{0.0, 1.0, 2.0})
	eq(t, p["focus"], core.Obj{"entry": 0.0, "exId": "0025", "name": "barbell bench press", "reason": "pain"})
	eq(t, p["userNote"], "shoulder pinches at the bottom")
	absent(t, p, "conversation")
	lib := objsOf(p["library"])
	if len(lib) > 36+10 {
		t.Fatalf("library %d", len(lib))
	}
	chest := 0
	for _, e := range lib {
		if core.Str(e, "bp") == "chest" {
			chest++
		}
	}
	if chest <= len(lib)/2 {
		t.Fatalf("mostly chest work: %d of %d", chest, len(lib))
	}
	found := false
	for _, e := range lib {
		if core.Str(e, "id") == "0294" {
			found = true
		}
	}
	if !found {
		t.Fatal("the session's own exercises travel")
	}
	if n := SizeChars(p); n >= 30000 {
		t.Fatalf("an adapt answers mid-set: the payload stays small (%d)", n)
	}
	// A reason nobody knows reads as other; an index past the session focuses nothing.
	eq(t, at(t, buildOK(t, adaptState(), Options{Kind: "adapt", Today: adaptToday(), Focus: &Focus{Entry: intp(0), Reason: "x"}}), "focus", "reason"), "other")
	isNil(t, buildOK(t, adaptState(), Options{Kind: "adapt", Today: adaptToday(), Focus: &Focus{Entry: intp(9)}})["focus"])
}

func intp(n int) *int { return &n }
