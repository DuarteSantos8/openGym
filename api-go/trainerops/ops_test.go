package trainerops

// Ported from api/test/trainer-ops.test.js (the ops cases) and api/test/trainers-core.test.js
// (the origin case).

import (
	"strings"
	"testing"

	"app/core"
	"app/origin"
	"app/syncstamps"
)

func obj(t *testing.T, s string) core.Obj {
	t.Helper()
	var o core.Obj
	if err := core.Unmarshal([]byte(s), &o); err != nil {
		t.Fatalf("bad test JSON %s: %v", s, err)
	}
	return o
}

func arr(t *testing.T, s string) core.Arr {
	t.Helper()
	var a core.Arr
	if err := core.Unmarshal([]byte(s), &a); err != nil {
		t.Fatalf("bad test JSON %s: %v", s, err)
	}
	return a
}

func eqJ(t *testing.T, label string, got, want any) {
	t.Helper()
	g, err := core.Marshal(got)
	if err != nil {
		t.Fatalf("%s: %v", label, err)
	}
	w, err := core.Marshal(want)
	if err != nil {
		t.Fatalf("%s: %v", label, err)
	}
	if string(g) != string(w) {
		t.Errorf("%s: got %s, want %s", label, g, w)
	}
}

func wantErr(t *testing.T, err error, contains string) {
	t.Helper()
	if err == nil {
		t.Errorf("want error containing %q, got nil", contains)
		return
	}
	if !strings.Contains(err.Error(), contains) {
		t.Errorf("want error containing %q, got %q", contains, err.Error())
	}
}

func opErrCode(t *testing.T, err error, code string) {
	t.Helper()
	e, ok := err.(*OpError)
	if !ok {
		t.Errorf("want OpError %q, got %v", code, err)
		return
	}
	if e.Code != code {
		t.Errorf("want code %q, got %q", code, e.Code)
	}
}

// at walks a decoded document: string keys index objects, int keys index arrays.
func at(v any, keys ...any) any {
	for _, k := range keys {
		switch key := k.(type) {
		case string:
			m, _ := v.(core.Obj)
			v = m[key]
		case int:
			a, _ := v.(core.Arr)
			if key < 0 || key >= len(a) {
				return nil
			}
			v = a[key]
		}
	}
	return v
}

func base(t *testing.T) core.Obj {
	return obj(t, `{
		"unit": "kg",
		"routines": [{"id": "r1", "name": "Push A", "ex": [{"id": "bench"}], "_ts": 10}],
		"week": {"1": ["r1"]},
		"bodyweight": [{"d": "2026-11-01", "w": 70, "t": 5}],
		"measurements": [],
		"workouts": [],
		"edited": {"week.1": 3}
	}`)
}

var marco = &Trainer{ID: "u_marco", Name: "Marco"}

func clean(t *testing.T, raw ...string) []core.Obj {
	t.Helper()
	ops := make(core.Arr, 0, len(raw))
	for _, s := range raw {
		ops = append(ops, obj(t, s))
	}
	out, err := CleanOps(ops)
	if err != nil {
		t.Fatalf("CleanOps: %v", err)
	}
	return out
}

func routineNamed(S core.Obj, name string) core.Obj {
	for _, r := range core.Records(S["routines"]) {
		if core.Str(r, "name") == name {
			return r
		}
	}
	return nil
}

func objs(a core.Arr) []core.Obj {
	out := make([]core.Obj, 0, len(a))
	for _, x := range a {
		out = append(out, x.(core.Obj))
	}
	return out
}

func TestCleanOpsWhitelist(t *testing.T) {
	if _, err := CleanOps(core.Arr{}); err == nil {
		t.Error("empty ops must be refused")
	} else {
		wantErr(t, err, "ops must be a non-empty list")
	}
	_, err := CleanOps(core.Arr{obj(t, `{"op": "state.replace"}`)})
	wantErr(t, err, "unknown op")
	_, err = CleanOps(core.Arr{obj(t, `{"op": "custom.put", "exercise": {"id": "x"}}`)}) // server-only
	wantErr(t, err, "unknown op")
	_, err = CleanOps(core.Arr{obj(t, `{"op": "bodyweight.put", "d": "2026-13-40", "w": 70}`)})
	wantErr(t, err, "weigh-in")
	_, err = CleanOps(core.Arr{obj(t, `{"op": "measurement.put", "d": "2026-11-02", "values": {"soul": 3}}`)})
	wantErr(t, err, "unknown measurement")
	tooMany := make(core.Arr, 0, 21)
	for i := 0; i < 21; i++ {
		tooMany = append(tooMany, obj(t, `{"op": "routine.remove", "id": "r1"}`))
	}
	_, err = CleanOps(tooMany)
	wantErr(t, err, "at most 20")

	ops := clean(t, `{"op": "routine.put", "routine": {"name": " Legs ", "ex": [{"id": "squat", "video": "x"}],
		"photo": "y", "_by": {"kind": "trainer", "id": "fake"}}}`)
	r := ops[0]["routine"].(core.Obj)
	eqJ(t, "routine.name", r["name"], "Legs")
	if _, has := r["photo"]; has {
		t.Error("a routine photo must not travel")
	}
	if _, has := r["_by"]; has {
		t.Error("nobody signs in someone else's name")
	}
	if _, has := at(r, "ex", 0).(core.Obj)["video"]; has {
		t.Error("an exercise video must not travel")
	}
}

func TestApplyOpsStampsAndUndo(t *testing.T) {
	S := base(t)
	cur := core.Clone(S)
	const when = 1000
	recs, err := ApplyOps(S, clean(t,
		`{"op": "routine.put", "routine": {"name": "Legs", "ex": [{"id": "squat"}]}}`,
		`{"op": "week.set", "day": 1, "ids": []}`,
		`{"op": "bodyweight.put", "d": "2026-11-01", "w": 69.5}`,
	), ApplyOptions{By: marco, T: when})
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	legs := routineNamed(S, "Legs")
	if legs == nil {
		t.Fatal("no Legs routine")
	}
	eqJ(t, "legs._by.name", at(legs, "_by", "name"), "Marco")
	eqJ(t, "legs._ts", legs["_ts"], when)
	if week := core.Sub(S, "week"); week["1"] != nil {
		t.Errorf("weekday 1 should be empty, got %v", week["1"])
	}
	eqJ(t, "edited[week.1]", at(S, "edited", "week.1"), when)
	eqJ(t, "bodyweight.w", at(S, "bodyweight", 0, "w"), 69.5)
	eqJ(t, "bodyweight.t", at(S, "bodyweight", 0, "t"), when)
	eqJ(t, "bodyweight._by.id", at(S, "bodyweight", 0, "_by", "id"), "u_marco")

	// Through stampPut as server.js writes it: the records only grow, nothing is set back.
	if _, err := syncstamps.StampPut(cur, S, syncstamps.Options{Stamped: true, Now: when}); err != nil {
		t.Fatalf("StampPut: %v", err)
	}
	if n := len(core.Records(S["routines"])); n != 2 {
		t.Errorf("routines after stampPut: got %d, want 2", n)
	}

	var touched, inverse []core.Obj
	for _, r := range recs {
		touched = append(touched, objs(r["touched"].(core.Arr))...)
		inverse = append(inverse, objs(r["inverse"].(core.Arr))...)
	}
	fp := FingerprintOf(S, touched)
	eqJ(t, "fingerprint is stable", FingerprintOf(S, touched), fp)
	ApplyRestores(S, inverse, 2000)
	if routineNamed(S, "Legs") != nil {
		t.Error("undo must remove the routine")
	}
	eqJ(t, "deleted.routines", at(S, "deleted", "routines", core.Str(legs, "id")), 2000)
	eqJ(t, "week[1] back", at(S, "week", "1"), arr(t, `["r1"]`))
	eqJ(t, "edited[week.1] after undo", at(S, "edited", "week.1"), 2000)
	eqJ(t, "bodyweight.w after undo", at(S, "bodyweight", 0, "w"), 70)
	if b, has := at(S, "bodyweight", 0).(core.Obj)["_by"]; has && b != nil {
		t.Errorf("the trainer label must go on undo, got %v", b)
	}
	after, _ := core.Marshal(FingerprintOf(S, touched))
	beforeFP, _ := core.Marshal(fp)
	if string(after) == string(beforeFP) {
		t.Error("the fingerprint must move when the entry changes")
	}
}

func TestRoutineRemoveTakesItOffTheWeek(t *testing.T) {
	S := base(t)
	recs, err := ApplyOps(S, clean(t, `{"op": "routine.remove", "id": "r1"}`), ApplyOptions{By: marco, T: 50})
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	if n := len(core.Records(S["routines"])); n != 0 {
		t.Errorf("routines: got %d, want 0", n)
	}
	if week := core.Sub(S, "week"); week["1"] != nil {
		t.Errorf("weekday 1: got %v, want empty", week["1"])
	}
	eqJ(t, "deleted.routines.r1", at(S, "deleted", "routines", "r1"), 50)
	ApplyRestores(S, objs(recs[0]["inverse"].(core.Arr)), 60)
	eqJ(t, "routine back", at(S, "routines", 0, "name"), "Push A")
	eqJ(t, "week back", at(S, "week", "1"), arr(t, `["r1"]`))

	_, err = ApplyOps(base(t), clean(t, `{"op": "routine.remove", "id": "nope"}`), ApplyOptions{By: marco, T: 1})
	wantErr(t, err, "no such routine")
	_, err = ApplyOps(base(t), clean(t, `{"op": "week.set", "day": 2, "ids": ["nope"]}`), ApplyOptions{By: marco, T: 1})
	wantErr(t, err, "no such routine")
}

func TestRoutineOriginOnlyNamesTheSender(t *testing.T) {
	routine := `{"name": "Push", "ex": [{"id": "bench"}]}`
	// A library origin never comes from a trainer.
	lib := clean(t, `{"op": "routine.put", "routine": `+routine+`,
		"origin": {"kind": "library", "id": "s_aaaaaaaaaaaaaaaa", "by": "openGym team"}}`)[0]
	if _, has := lib["origin"]; has {
		t.Error("a library origin must be dropped")
	}
	// A trainer origin keeps only the known fields, and a non-web server is dropped.
	tr := clean(t, `{"op": "routine.put", "routine": `+routine+`,
		"origin": {"kind": "trainer", "id": "u_marco", "sourceId": "m1", "server": "javascript:x", "junk": {"deep": "x"}}}`)[0]
	eqJ(t, "trainer origin", tr["origin"],
		obj(t, `{"kind": "trainer", "id": "u_marco", "by": "", "at": 0, "sourceId": "m1"}`))

	// Another trainer's id and name are replaced with the sender's, so their copy is left alone.
	S := base(t)
	S["routines"] = arr(t, `[{"id": "tr_other", "name": "Theirs", "ex": [],
		"origin": {"kind": "trainer", "id": "u_other", "sourceId": "r1", "by": "Other"}}]`)
	ops := clean(t, `{"op": "routine.put", "routine": `+routine+`,
		"origin": {"kind": "trainer", "id": "u_other", "sourceId": "r1", "by": "Other"}}`)
	recs, err := ApplyOps(S, ops, ApplyOptions{By: marco, T: 10})
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	eqJ(t, "isNew", at(recs[0], "summary", "isNew"), true)
	eqJ(t, "theirs is left alone", at(S, "routines", 0, "name"), "Theirs")
	mine := routineNamed(S, "Push")
	if mine == nil {
		t.Fatal("no copy of Push")
	}
	eqJ(t, "mine.origin.id", at(mine, "origin", "id"), "u_marco")
	eqJ(t, "mine.origin.by", at(mine, "origin", "by"), "Marco")
}

func TestAssigningTheSameRoutineReplacesTheCopy(t *testing.T) {
	S := base(t)
	origin := `{"kind": "trainer", "id": "u_marco", "sourceId": "m1"}`
	ops := arr(t, `[
		{"op": "custom.put", "exercise": {"id": "c_x", "name": "Landmine", "photo": "p"}},
		{"op": "routine.put", "routine": {"name": "Full", "ex": [{"id": "c_x"}]}, "origin": `+origin+`},
		{"op": "week.add", "day": 3}]`)
	asObjs := make([]core.Obj, 0, len(ops))
	for _, o := range ops {
		asObjs = append(asObjs, o.(core.Obj))
	}
	if _, err := ApplyOps(S, asObjs, ApplyOptions{By: marco, T: 10}); err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	v2 := []core.Obj{obj(t, `{"op": "routine.put", "routine": {"name": "Full v2", "ex": [{"id": "c_x"}]}, "origin": `+origin+`}`)}
	if _, err := ApplyOps(S, v2, ApplyOptions{By: marco, T: 20}); err != nil {
		t.Fatalf("ApplyOps v2: %v", err)
	}
	copies := make([]core.Obj, 0)
	for _, r := range core.Records(S["routines"]) {
		if at(r, "origin", "sourceId") == "m1" {
			copies = append(copies, r)
		}
	}
	if len(copies) != 1 {
		t.Fatalf("copies: got %d, want 1", len(copies))
	}
	eqJ(t, "copy name", copies[0]["name"], "Full v2")
	eqJ(t, "copy _f.name", at(copies[0], "_f", "name"), 20)
	eqJ(t, "week 3", at(S, "week", "3"), core.Arr{copies[0]["id"]})
	if _, has := at(S, "customEx", 0).(core.Obj)["photo"]; has {
		t.Error("a custom exercise's photo must not travel")
	}

	// One of theirs with the same id stays theirs.
	T := base(t)
	T["customEx"] = arr(t, `[{"id": "c_x", "name": "Mine"}]`)
	if _, err := ApplyOps(T, asObjs, ApplyOptions{By: marco, T: 10}); err != nil {
		t.Fatalf("ApplyOps T: %v", err)
	}
	eqJ(t, "their custom exercise", at(T, "customEx", 0, "name"), "Mine")
}

func TestWorkoutEditInPlace(t *testing.T) {
	S := base(t)
	S["workouts"] = arr(t, `[{"id": "w1", "d": "2026-11-03", "name": "Push", "start": 1, "end": 2,
		"_ts": 5, "prs": ["bench"],
		"entries": [
			{"id": "bench", "sets": [{"w": 60, "r": 5, "done": true, "rpe": 8, "media": [{"hash": "a"}]},
			                        {"w": 60, "r": 3, "done": true}]},
			null,
			{"id": "curl", "sets": [{"sides": {"L": {"w": 10, "r": 8, "done": true},
			                                  "R": {"w": 10, "r": 6, "done": true}}}]}]}]`)

	_, err := CleanOps(core.Arr{obj(t, `{"op": "workout.edit", "id": "w1"}`)})
	wantErr(t, err, "nothing to correct")
	_, err = CleanOps(core.Arr{obj(t, `{"op": "workout.edit", "id": "w1", "sets": [{"e": 0, "s": 0, "ex": "bench"}]}`)})
	wantErr(t, err, "changes something")
	_, err = CleanOps(core.Arr{obj(t, `{"op": "workout.edit", "id": "w1", "sets": [{"e": 0, "s": 0, "ex": "bench", "w": 9999}]}`)})
	wantErr(t, err, "weight")

	ops := clean(t, `{"op": "workout.edit", "id": "w1", "name": " Push heavy ", "sets": [
		{"e": 0, "s": 1, "ex": "bench", "r": 5},
		{"e": 1, "s": 0, "ex": "curl", "side": "R", "r": 8, "sneaky": 1}]}`)
	if _, has := at(ops[0], "sets", 1).(core.Obj)["sneaky"]; has {
		t.Error("an unknown field must not get through")
	}
	before := core.Clone(at(S, "workouts", 0).(core.Obj))
	recs, err := ApplyOps(S, ops, ApplyOptions{By: marco, T: 100})
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	w := at(S, "workouts", 0).(core.Obj)
	eqJ(t, "name", w["name"], "Push heavy")
	eqJ(t, "set reps", at(w, "entries", 0, "sets", 1, "r"), 5)
	eqJ(t, "the first set is untouched", at(w, "entries", 0, "sets", 0), at(before, "entries", 0, "sets", 0))
	eqJ(t, "the null entry is skipped", at(w, "entries", 2, "sets", 0, "sides", "R", "r"), 8)
	eqJ(t, "_edit.name", at(w, "_edit", "name"), "Marco")
	if _, has := w["_by"]; has {
		t.Error("it is still the member's own workout")
	}
	eqJ(t, "_ts", w["_ts"], 100)
	eqJ(t, "_f.entries", at(w, "_f", "entries"), 100)
	eqJ(t, "summary", recs[0]["summary"],
		obj(t, `{"kind": "workout.edit", "d": "2026-11-03", "name": "Push heavy", "n": 2}`))
	proj := Project(S, obj(t, `{"workouts": "view"}`), ProjectOptions{Today: "2026-11-05"})
	eqJ(t, "the projection shows who edited it", at(proj, "workouts", "list", 0, "_edit", "name"), "Marco")

	// A workout that changed shape since the trainer looked is refused, not guessed at.
	_, err = ApplyOps(S, clean(t, `{"op": "workout.edit", "id": "w1", "sets": [{"e": 0, "s": 0, "ex": "curl", "w": 1}]}`),
		ApplyOptions{By: marco, T: 110})
	opErrCode(t, err, "changed-since")
	_, err = ApplyOps(S, clean(t, `{"op": "workout.edit", "id": "w1", "sets": [{"e": 1, "s": 0, "ex": "curl", "w": 1}]}`),
		ApplyOptions{By: marco, T: 110})
	opErrCode(t, err, "changed-since") // sides need a side
	_, err = ApplyOps(S, clean(t, `{"op": "workout.edit", "id": "nope", "name": "x"}`), ApplyOptions{By: marco, T: 110})
	opErrCode(t, err, "no-workout")

	// One from before workouts had ids goes by date|start.
	S["workouts"] = append(S["workouts"].(core.Arr), obj(t, `{"d": "2026-10-01", "start": 77, "name": "Old",
		"entries": [{"id": "row", "sets": [{"w": 40, "r": 10, "done": true}]}]}`))
	if _, err := ApplyOps(S, clean(t, `{"op": "workout.edit", "id": "2026-10-01|77",
		"sets": [{"e": 0, "s": 0, "ex": "row", "w": 45}]}`), ApplyOptions{By: marco, T: 120}); err != nil {
		t.Fatalf("ApplyOps old: %v", err)
	}
	eqJ(t, "old workout corrected", at(S, "workouts", 1, "entries", 0, "sets", 0, "w"), 45)
	_, err = CleanOps(core.Arr{obj(t, `{"op": "workout.edit", "id": "x|y", "name": "a"}`)})
	wantErr(t, err, "bad workout id")

	ApplyRestores(S, objs(recs[0]["inverse"].(core.Arr)), 200)
	back := at(S, "workouts", 0).(core.Obj)
	eqJ(t, "name back", back["name"], "Push")
	eqJ(t, "reps back", at(back, "entries", 0, "sets", 1, "r"), 3)
	if _, has := back["_edit"]; has {
		t.Error("the edit label must go on undo")
	}
}

// From api/test/trainers-core.test.js: origin, one shape for trainer and library copies, cleaned.
func TestOriginCleaned(t *testing.T) {
	if o := origin.CleanOrigin(obj(t, `{"kind": "sideload", "id": "x"}`)); o != nil {
		t.Errorf("a sideload origin is nothing, got %v", o)
	}
	if o := origin.CleanOrigin(obj(t, `{"kind": "library"}`)); o != nil {
		t.Errorf("a library origin needs an id, got %v", o)
	}
	o := origin.CleanOrigin(obj(t, `{"kind": "library", "id": "s_abc", "sourceId": "r1", "version": 3,
		"by": "Anna\u202e", "at": 5, "server": "https://gym.example", "extra": 1}`))
	eqJ(t, "clean origin", o, obj(t, `{"kind": "library", "id": "s_abc", "by": "Anna", "at": 5,
		"sourceId": "r1", "version": 3, "server": "https://gym.example"}`))
	if o := origin.CleanOrigin(obj(t, `{"kind": "trainer", "id": "u1", "server": "javascript:alert(1)"}`)); o["server"] != nil {
		t.Errorf("a javascript server must be dropped, got %v", o["server"])
	}
	eqJ(t, "originFor.at", origin.OriginFor(origin.OriginInput{Kind: "trainer", ID: "u1", By: "Marco", Now: 9})["at"], 9)
}
