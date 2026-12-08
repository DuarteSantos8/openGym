package trainerops

// Ported from api/test/trainer-ops.test.js (the projection and summary cases).

import (
	"sort"
	"strings"
	"testing"

	"app/core"
)

func TestProjectionsShowOnlySharedCategories(t *testing.T) {
	hash := strings.Repeat("a", 64)
	S := obj(t, `{
		"unit": "kg", "weekStart": 1,
		"workouts": [{"id": "w1", "d": "2026-11-03", "name": "Push", "start": 1000, "end": 3601000,
			"note": "private", "prs": ["bench"],
			"entries": [{"id": "bench", "note": "shoulder", "photo": "abc",
				"sets": [{"w": 100, "r": 5, "done": true}, {"w": 50, "r": 5, "done": true, "phase": "warmup"},
				         {"w": 90, "r": 5, "done": false}]}]}],
		"bodyweight": [{"d": "2026-10-20", "w": 80}, {"d": "2026-11-03", "w": 78.5}],
		"routines": [{"id": "r1", "name": "Push", "ex": [{"id": "bench", "video": "v"}]}], "week": {"1": "r1"},
		"dayNotes": {"2026-11-02": {"text": "sick"}},
		"measurements": [{"d": "2026-11-01", "waist": 80, "t": 1}]
	}`)
	S["dayPhotos"] = core.Obj{
		hash: core.Obj{"d": "2026-11-01", "_ts": float64(1),
			"m": core.Obj{"kind": "image", "hash": hash, "mime": "image/jpeg"}},
		strings.Repeat("b", 64): core.Obj{"_ts": float64(2)},
	}
	lv := obj(t, `{"metrics": "view", "workouts": "view", "plans": "off", "bodyweight": "off",
		"measurements": "off", "photos": "off", "notes": "off", "nutrition": "off"}`)
	p := Project(S, lv, ProjectOptions{Today: "2026-11-05"})
	eqJ(t, "shared", p["shared"], arr(t, `["metrics", "workouts"]`))
	if _, has := p["plans"]; has {
		t.Error("plans are off")
	}
	if _, has := p["bodyweight"]; has {
		t.Error("bodyweight is off")
	}
	if _, has := p["notes"]; has {
		t.Error("notes are off")
	}
	w := at(p, "workouts", "list", 0).(core.Obj)
	if _, has := w["note"]; has {
		t.Error("a workout note needs notes shared")
	}
	if _, has := at(w, "entries", 0).(core.Obj)["note"]; has {
		t.Error("an exercise note needs notes shared")
	}
	if _, has := at(w, "entries", 0).(core.Obj)["photo"]; has {
		t.Error("an exercise photo never travels")
	}
	eqJ(t, "volume", w["volume"], 500)
	eqJ(t, "sets", w["sets"], 1)
	eqJ(t, "mins", w["mins"], 60)
	eqJ(t, "best lift", at(p, "metrics", "stats", "lifts", 0, "id"), "bench")

	// With notes and photos shared, the notes come along and photos as a count.
	lv2 := core.Clone(lv)
	lv2["notes"], lv2["photos"], lv2["plans"] = "view", "view", "view"
	p2 := Project(S, lv2, ProjectOptions{Today: "2026-11-05"})
	eqJ(t, "workout note", at(p2, "workouts", "list", 0, "note"), "private")
	eqJ(t, "day note", at(p2, "notes", "days", "2026-11-02", "text"), "sick")
	eqJ(t, "photo count", at(p2, "photos", "count"), 1)
	if _, has := at(p2, "plans", "routines", 0, "ex", 0).(core.Obj)["video"]; has {
		t.Error("a routine exercise video never travels")
	}

	// Nothing shared, nothing there.
	keys := make([]string, 0)
	for k := range Project(S, core.Obj{}, ProjectOptions{Today: "2026-11-05"}) {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	eqJ(t, "nothing shared", keys, []string{"customEx", "shared", "unit"})
}

func TestCheckInNoteNeedsNotesShared(t *testing.T) {
	S := obj(t, `{"unit": "kg", "measurements": [{"d": "2026-11-01",
		"bp": {"sys": 120, "dia": 80}, "note": "cuff on the left", "t": 1}]}`)
	lv := obj(t, `{"measurements": "view", "notes": "off"}`)
	e := at(Project(S, lv, ProjectOptions{Today: "2026-11-05"}), "measurements", "entries", 0).(core.Obj)
	eqJ(t, "the measurement", e["bp"], obj(t, `{"sys": 120, "dia": 80}`))
	if _, has := e["note"]; has {
		t.Error("a check-in note needs notes shared")
	}
	lv["notes"] = "view"
	eqJ(t, "the note", at(Project(S, lv, ProjectOptions{Today: "2026-11-05"}),
		"measurements", "entries", 0, "note"), "cuff on the left")
}

func TestSummaryStreakWeekAndFlags(t *testing.T) {
	S := obj(t, `{
		"unit": "kg", "week": {"1": "r1", "3": "r1"}, "routines": [{"id": "r1", "name": "Push", "ex": []}],
		"workouts": [{"d": "2026-10-20", "prs": []}, {"d": "2026-10-27", "prs": ["bench"]},
		             {"d": "2026-11-03", "prs": ["squat"]}],
		"bodyweight": [{"d": "2026-10-22", "w": 80}, {"d": "2026-11-04", "w": 78.8}]
	}`)
	all := obj(t, `{"metrics": "view", "workouts": "view", "bodyweight": "view"}`)
	s := Summarize(S, all, SummaryOptions{Today: "2026-11-05"}) // a Thursday
	eqJ(t, "lastWorkout", s["lastWorkout"], "2026-11-03")
	eqJ(t, "streak", s["streak"], 3)
	eqJ(t, "week", s["week"], obj(t, `{"done": 1, "planned": 2}`))
	eqJ(t, "pr flag ex", at(flagOf(s, "pr"), "ex"), arr(t, `["squat"]`))
	eqJ(t, "weight delta", at(flagOf(s, "weight"), "delta"), -1.2)
	if flagOf(s, "inactive") != nil {
		t.Error("a workout three days ago is not inactive")
	}

	later := Summarize(S, all, SummaryOptions{Today: "2026-11-14", InactiveDays: 7})
	eqJ(t, "inactive days", at(flagOf(later, "inactive"), "days"), 11)
	if at(flagOf(later, "missed"), "n") == nil {
		t.Error("missed days must be flagged")
	}

	// Body weight only: no streak, no PRs, no missed days.
	bw := Summarize(S, obj(t, `{"bodyweight": "view"}`), SummaryOptions{Today: "2026-11-05"})
	if _, has := bw["streak"]; has {
		t.Error("body weight only shares no streak")
	}
	eqJ(t, "only the weight flag", at(bw, "flags", 0, "kind"), "weight")
	eqJ(t, "no second flag", len(bw["flags"].(core.Arr)), 1)
	// Key numbers without workouts: no PR names.
	metricsOnly := Summarize(S, obj(t, `{"metrics": "view"}`), SummaryOptions{Today: "2026-11-05"})
	if _, has := flagOf(metricsOnly, "pr")["ex"]; has {
		t.Error("PR names need workouts shared")
	}
}

func flagOf(s core.Obj, kind string) core.Obj {
	for _, f := range core.Records(s["flags"]) {
		if f["kind"] == kind {
			return f
		}
	}
	return nil
}

func TestStreakWeeksAndMissedDays(t *testing.T) {
	S := obj(t, `{"workouts": [{"d": "2026-09-28"}, {"d": "2026-10-05"}, {"d": "2026-10-12"},
		{"d": "2026-10-19"}, {"d": "2026-11-02"}]}`)
	eqJ(t, "weekOf", WeekOf("2026-11-05", S), "2026-11-02")
	eqJ(t, "weekOf Sunday", WeekOf("2026-11-05", obj(t, `{"weekStart": 0}`)), "2026-11-01")
	eqJ(t, "the missed week used a freeze", StreakWeeks(S, "2026-11-05"), 5)
	off := core.Clone(S)
	off["streakRule"] = obj(t, `{"rule": "off"}`)
	eqJ(t, "rule off", StreakWeeks(off, "2026-11-05"), 1)
	// Not retroactive: the missed week was judged by `generous`, in force then, so it stays
	// covered.
	hist := core.Clone(S)
	hist["streakRule"] = obj(t, `{"rule": "off", "since": "2026-11-02",
		"history": [{"rule": "generous", "since": null}]}`)
	eqJ(t, "history", StreakWeeks(hist, "2026-11-05"), 5)

	P := obj(t, `{"routines": [{"id": "r", "name": "x", "ex": []}], "week": {"2": "r", "3": "r"},
		"workouts": [], "dayNotes": {"2026-11-03": {"tag": "sick"}}}`)
	eqJ(t, "Tuesday has a sick note", MissedDays(P, "2026-11-05"), []string{"2026-11-04"})
	eqJ(t, "nine days", MissedDays(P, "2026-11-05", 9),
		[]string{"2026-11-04", "2026-10-28", "2026-10-27"})
}

func TestHelpers(t *testing.T) {
	eqJ(t, "addDays", AddDays("2026-11-05", -1), "2026-11-04")
	eqJ(t, "daysBetween", DaysBetween("2026-11-03", "2026-11-14"), 11)
	eqJ(t, "workoutVolume", WorkoutVolume(obj(t, `{"entries": [{"id": "b", "sets": [
		{"w": 100, "r": 5, "done": true}, {"w": 50, "r": 5, "done": true, "warmup": true},
		{"w": 90, "r": 5, "done": false}]}]}`)), 500)
	eqJ(t, "workoutSets", WorkoutSets(obj(t, `{"entries": [{"id": "b", "sets": [
		{"w": 100, "r": 5, "done": true}, {"w": 50, "r": 5, "done": true, "phase": "warmup"}]}]}`)), 1)
	eqJ(t, "cleanWorkout keeps the id shape", at(CleanWorkout(obj(t, `{"d": "2026-10-01", "start": 77,
		"entries": [{"id": "row", "sets": [{"w": 40, "r": 10, "done": true}]}]}`), false), "id"),
		"2026-10-01|77")
}
