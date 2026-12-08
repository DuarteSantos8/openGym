package integrations

import (
	"reflect"
	"testing"
	"time"

	"app/core"
)

func msOf(t *testing.T, iso string) float64 {
	t.Helper()
	at, err := time.Parse(time.RFC3339, iso)
	if err != nil {
		t.Fatal(err)
	}
	return float64(at.UnixMilli())
}

func merge(base core.Obj, extra ...core.Obj) core.Obj {
	for _, e := range extra {
		for k, v := range e {
			base[k] = v
		}
	}
	return base
}

// A recent workout of the integrations tests: an hour long, one exercise, three sets.
func workout(t *testing.T, now float64, id string, endAgo float64, extra ...core.Obj) core.Obj {
	t.Helper()
	return merge(core.Obj{
		"id": id, "d": "2026-10-20", "name": "Push",
		"start": now - endAgo - 3600_000, "end": now - endAgo,
		"entries": core.Arr{core.Obj{"id": "0025", "sets": core.Arr{
			core.Obj{"w": 60.0, "r": 8.0, "done": true},
			core.Obj{"w": 40.0, "r": 10.0, "done": true, "phase": "warmup"},
			core.Obj{"w": 70.0, "r": 5.0, "done": false},
		}}},
		"prs": core.Arr{},
	}, extra...)
}

func eventNames(evs []Event) []string {
	out := []string{}
	for _, e := range evs {
		out = append(out, e.Type+":"+e.Entity)
	}
	return out
}

func TestANewRecentWorkoutIsAnEventARecordAnotherAndAnOldOneIsNot(t *testing.T) {
	now := msOf(t, "2026-10-20T18:00:00Z")
	prev := core.Obj{
		"workouts":   core.Arr{workout(t, now, "old", 0)},
		"bodyweight": core.Arr{core.Obj{"d": "2026-10-19", "w": 80.0}},
	}
	next := core.Obj{
		"unit": "kg",
		"workouts": core.Arr{
			workout(t, now, "old", 0, core.Obj{"name": "edited"}),
			workout(t, now, "new", 60000, core.Obj{"prs": core.Arr{"0025"}}),
			workout(t, now, "restored", RECENT_MS+86400_000),
		},
		"bodyweight": core.Arr{
			core.Obj{"d": "2026-10-19", "w": 80.0},
			core.Obj{"d": "2026-10-20", "w": 79.6, "t": now - 1000},
			core.Obj{"d": "2026-01-02", "w": 85.0},
		},
	}
	evs := DetectEvents(prev, next, DetectOptions{Now: now})
	want := []string{"workout.finished:new", "workout.pr:new", "weighin.logged:2026-10-20:79.6"}
	if got := eventNames(evs); !reflect.DeepEqual(got, want) {
		t.Fatalf("events: %v", got)
	}
	data := EventData(evs[0], next)
	w := core.Sub(data, "workout")
	if core.Str(w, "name") != "Push" {
		t.Errorf("name: %v", w["name"])
	}
	if name := core.Str(core.Records(w["exercises"])[0], "name"); name != "barbell bench press" {
		t.Errorf("exercise name: %q", name)
	}
	if n := len(core.Records(core.Records(w["exercises"])[0]["sets"])); n != 2 {
		t.Errorf("only done sets: %d", n)
	}
	totals := core.Sub(w, "totals")
	wantTotals := core.Obj{"exercises": 1.0, "sets": 1.0, "reps": 8.0, "volume": 480.0}
	if !reflect.DeepEqual(totals, wantTotals) {
		t.Errorf("totals: %v", totals)
	}
	if d := core.Num(w, "durationMin"); d != 60 {
		t.Errorf("durationMin: %v", d)
	}
	pr := EventData(evs[1], next)
	wantRecords := core.Arr{core.Obj{"id": "0025", "name": "barbell bench press", "weight": 60.0, "reps": 8.0}}
	if !reflect.DeepEqual(pr["records"], wantRecords) {
		t.Errorf("records: %v", pr["records"])
	}
	wantWeighin := core.Obj{"weighin": core.Obj{"date": "2026-10-20", "weight": 79.6, "unit": "kg"}}
	if !reflect.DeepEqual(EventData(evs[2], next), wantWeighin) {
		t.Errorf("weighin: %v", EventData(evs[2], next))
	}
	// A restored backup of hundreds of workouts is not news.
	lots := core.Obj{"workouts": core.Arr{}}
	list := lots["workouts"].(core.Arr)
	for i := 0; i < 300; i++ {
		list = append(list, workout(t, now, "r"+core.JSNumber(float64(i)), RECENT_MS*2))
	}
	lots["workouts"] = list
	if n := len(DetectEvents(core.Obj{}, lots, DetectOptions{Now: now})); n != 0 {
		t.Errorf("a restored backup: %d events", n)
	}
	if n := len(DetectEvents(nil, core.Obj{"workouts": "nope", "bodyweight": core.Arr{nil, 5.0}}, DetectOptions{Now: now})); n != 0 {
		t.Errorf("junk: %d events", n)
	}
}

func TestWorkoutStartedOnceAndOnlyWhileItIsNew(t *testing.T) {
	now := msOf(t, "2026-10-20T18:00:00Z")
	routines := core.Arr{core.Obj{"id": "r1", "name": "Push day"}}
	active := func(extra ...core.Obj) core.Obj {
		return merge(core.Obj{
			"id": "live1", "name": "Push day", "d": "2026-10-20", "start": now - 60000,
			"routineIds": core.Arr{"r1"}, "cur": 0.0,
			"entries": core.Arr{core.Obj{"id": "0025", "sets": core.Arr{}}, core.Obj{"id": "cx1"}},
		}, extra...)
	}
	doc := core.Obj{
		"unit": "kg", "routines": routines,
		"customEx": core.Arr{core.Obj{"id": "cx1", "name": "Band pull-apart"}},
		"workouts": core.Arr{},
	}
	evs := DetectEvents(doc, doc, DetectOptions{Now: now, Active: active()})
	if got := eventNames(evs); !reflect.DeepEqual(got, []string{"workout.started:live1"}) {
		t.Fatalf("events: %v", got)
	}
	want := core.Obj{"workout": core.Obj{
		"id": "live1", "name": "Push day", "date": "2026-10-20", "startedAt": core.ISO(now - 60000),
		"routine": core.Obj{"id": "r1", "name": "Push day"}, "unit": "kg",
		"exercises": core.Arr{
			core.Obj{"id": "0025", "name": "barbell bench press"},
			core.Obj{"id": "cx1", "name": "Band pull-apart"},
		},
	}}
	if got := EventData(evs[0], doc); !reflect.DeepEqual(got, want) {
		t.Errorf("started data:\n got %v\nwant %v", got, want)
	}
	// No session running, or a push from before this field: nothing, as before.
	if n := len(DetectEvents(doc, doc, DetectOptions{Now: now})); n != 0 {
		t.Errorf("no session running: %d", n)
	}
	for _, a := range []core.Obj{
		active(core.Obj{"start": now - 7*3600_000}),
		active(core.Obj{"editingWorkoutId": "w0"}),
		active(core.Obj{"backfill": true}),
		active(core.Obj{"start": nil}),
	} {
		if n := len(DetectEvents(doc, doc, DetectOptions{Now: now, Active: a})); n != 0 {
			t.Errorf("not starting now: %d", n)
		}
	}
	finished := merge(core.Obj{"unit": "kg", "routines": routines, "customEx": doc["customEx"]},
		core.Obj{"workouts": core.Arr{workout(t, now, "live1", 0)}})
	types := []string{}
	for _, e := range DetectEvents(doc, finished, DetectOptions{Now: now, Active: active()}) {
		types = append(types, e.Type)
	}
	if !reflect.DeepEqual(types, []string{"workout.finished"}) {
		t.Errorf("the finishing push: %v", types)
	}
	if n := len(DetectEvents(doc, doc, DetectOptions{Now: now, Active: core.Arr{1.0, 2.0}})); n != 0 {
		t.Errorf("junk active: %d", n)
	}
}
