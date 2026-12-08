package coachpayload

import (
	"testing"
	"time"

	"app/coachlib"
	"app/core"
)

// What the Coach reads since coach-146: strength records, body measurements, health and the loop,
// each behind its switch under "What the Coach sees".

const ctxNow = int64(1794153600000) // 2026-11-08T12:00:00Z

func ctxDay(n int) string {
	return time.UnixMilli(ctxNow).UTC().AddDate(0, 0, -n).Format("2006-01-02")
}

func ctxSet(w, r float64) core.Obj { return core.Obj{"w": w, "r": r, "done": true} }

func ctxWorkout(n int, id string, sets core.Arr) core.Obj {
	return core.Obj{"id": "w" + itoa(n) + id, "d": ctxDay(n), "entries": core.Arr{core.Obj{"id": id, "sets": sets}}}
}

func TestRecordsBestE1RMRecentAgainstTheWeeksBefore(t *testing.T) {
	S := core.Obj{"workouts": core.Arr{
		ctxWorkout(70, "0025", core.Arr{ctxSet(100, 5)}),
		ctxWorkout(40, "0025", core.Arr{ctxSet(100, 5), core.Obj{"w": 200.0, "r": 1.0, "warmup": true, "done": true}}),
		ctxWorkout(10, "0025", core.Arr{ctxSet(110, 5), ctxSet(60, 20)}),
		ctxWorkout(5, "0032", core.Arr{ctxSet(50, 8)}),
	}}
	r := RecordsOf(S, float64(ctxNow))
	var bench core.Obj
	for _, x := range r {
		if core.Str(obj(x), "id") == "0025" {
			bench = obj(x)
		}
	}
	eq(t, bench["best"], 128.3)
	eq(t, bench["bestOn"], ctxDay(10))
	eq(t, bench["recent"], 128.3)
	eq(t, bench["before"], 116.7)
	eq(t, bench["trendPct"], 10)
	found := false
	for _, x := range r {
		if core.Str(obj(x), "id") == "0032" {
			found = true
		}
	}
	if !found {
		t.Fatal("0032 missing")
	}
	eq(t, core.Str(obj(r[0]), "id"), "0025")
}

func TestMeasurementsLatestAndAboutEightWeeksBefore(t *testing.T) {
	S := core.Obj{"measurements": core.Arr{
		core.Obj{"d": ctxDay(70), "t": 1.0, "waist": 90.0, "bpSys": 130.0, "bpDia": 85.0, "other": core.Arr{}},
		core.Obj{"d": ctxDay(3), "t": 2.0, "waist": 86.25, "chest": 101.0, "note": "after holiday", "bpSys": 120.0, "bpDia": 80.0, "pulse": 60.0},
		core.Obj{"d": ctxDay(1), "t": 3.0, "chest": "x"},
	}}
	m := MeasurementsOf(S, float64(ctxNow))
	var waist, chest core.Obj
	for _, x := range m {
		switch core.Str(obj(x), "key") {
		case "waist":
			waist = obj(x)
		case "chest":
			chest = obj(x)
		}
	}
	eq(t, waist, core.Obj{"key": "waist", "last": 86.3, "on": ctxDay(3), "was": 90.0, "wasOn": ctxDay(70)})
	eq(t, chest, core.Obj{"key": "chest", "last": 101.0, "on": ctxDay(3)})
	for _, x := range m {
		switch core.Str(obj(x), "key") {
		case "bpSys", "bpDia", "pulse", "t", "note":
			t.Fatalf("%s should be left out", core.Str(obj(x), "key"))
		}
	}
}

func TestHealthCheckinsBoundedVitalsAndTheLatestBloodPressure(t *testing.T) {
	S := core.Obj{
		"dayForm": core.Obj{
			ctxDay(1):  core.Obj{"sleep": 2.0, "energy": 3.0, "sore": 9.0, "stress": 4.0},
			ctxDay(30): core.Obj{"sleep": 5.0},
			"bogus":    core.Obj{"sleep": 1.0},
		},
		"measurements": core.Arr{core.Obj{"d": ctxDay(3), "bpSys": 120.0, "bpDia": 80.0, "pulse": 60.0}},
	}
	h := HealthOf(S, float64(ctxNow), core.Obj{
		"sleep": core.Obj{"v": 380.0, "d": ctxDay(1), "usual": 450.0},
		"steps": core.Obj{"v": -5.0},
		"hrv":   core.Obj{"v": 9999.0},
		"evil":  core.Obj{"v": 1.0},
	})
	eq(t, h["checkins"], core.Arr{core.Obj{"d": ctxDay(1), "sleep": 2.0, "energy": 3.0, "stress": 4.0}})
	eq(t, h["vitals"], core.Obj{"sleep": core.Obj{"v": 380.0, "d": ctxDay(1), "usual": 450.0}})
	eq(t, h["bloodPressure"], core.Obj{"d": ctxDay(3), "sys": 120.0, "dia": 80.0, "pulse": 60.0})
	if got := HealthOf(core.Obj{}, float64(ctxNow), nil); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
	if got := CleanVitals(nil); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
}

func TestRotationTheLoopAndWhatIsNext(t *testing.T) {
	eq(t, RotationOf(core.Obj{"scheduleMode": "rotation", "rotation": core.Obj{
		"sequence": core.Arr{"a", "b", nil}, "at": 4.0,
	}}), core.Obj{"sequence": core.Arr{"a", "b", "rest"}, "next": "b"})
	if got := RotationOf(core.Obj{"scheduleMode": "week", "rotation": core.Obj{"sequence": core.Arr{"a"}}}); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
}

func TestTheSwitches(t *testing.T) {
	got := core.Arr{}
	for _, c := range coachlib.OptionalCategories {
		got = append(got, core.Arr{c.ID, c.On})
	}
	eq(t, got, core.Arr{
		core.Arr{"records", true}, core.Arr{"measurements", true}, core.Arr{"health", false},
	})
	eq(t, coachlib.ShareOf(core.Obj{}), core.Obj{"records": true, "measurements": true, "health": false})
	eq(t, coachlib.ShareOf(core.Obj{"coach": core.Obj{"share": core.Obj{
		"records": false, "health": true, "junk": 1.0,
	}}}), core.Obj{"records": false, "measurements": true, "health": true})
}

func TestThePayloadCarriesEachBlockOnlyWhenItsSwitchIsOn(t *testing.T) {
	S := core.Obj{
		"workouts": core.Arr{
			ctxWorkout(5, "0025", core.Arr{ctxSet(100, 5)}),
			ctxWorkout(3, "0025", core.Arr{ctxSet(100, 5)}),
			ctxWorkout(1, "0025", core.Arr{ctxSet(102.5, 5)}),
		},
		"measurements": core.Arr{core.Obj{"d": ctxDay(2), "waist": 85.0}},
		"dayForm":      core.Obj{ctxDay(1): core.Obj{"sleep": 2.0}},
	}
	on := buildOK(t, S, Options{Kind: "ask", Note: "how am I doing?", Now: float64(ctxNow)})
	if len(core.List(on, "records")) == 0 {
		t.Fatal("no records")
	}
	if len(core.List(on, "measurements")) == 0 {
		t.Fatal("no measurements")
	}
	absent(t, on, "health")

	allS := core.Obj{}
	for k, v := range S {
		allS[k] = v
	}
	allS["coach"] = core.Obj{"share": core.Obj{"health": true, "records": false, "measurements": false}}
	all := buildOK(t, allS, Options{Kind: "review", Now: float64(ctxNow), Vitals: core.Obj{"steps": core.Obj{"v": 8000.0}}})
	absent(t, all, "records")
	absent(t, all, "measurements")
	eq(t, at(t, all, "health", "vitals"), core.Obj{"steps": core.Obj{"v": 8000.0}})

	createS := core.Obj{}
	for k, v := range S {
		createS[k] = v
	}
	createS["coach"] = core.Obj{"share": core.Obj{"health": true}}
	absent(t, buildOK(t, createS, Options{Kind: "create", Now: float64(ctxNow)}), "health")
}
