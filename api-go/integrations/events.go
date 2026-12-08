// What happened in a profile, read off two versions of its document: the one on disk before a
// PUT /api/data and the one it stored. The server has no other moment where it sees a workout
// finish (the app, the watch, the MCP log_workout tool all end in that PUT), so this is the one
// place events come from, whichever device logged them.
//
//	workout.started   the workout running on the device that pushed (`active`, which is never
//	                  stored), while it is not a logged workout yet: every push during a session
//	                  carries it, and the outbox's key (one per workout id) sends it once
//	workout.finished  a workout id the old document did not have
//	workout.pr        the same workout, when it set records (w.prs, the app's own judgement)
//	weighin.logged    a body-weight entry the old document did not have, or whose weight changed
//
// Only what is recent counts (RECENT_MS, by the entry's own time): a backup restored over the
// profile, a first sync of a phone that trained offline for months, or an import from another
// app brings in hundreds of "new" workouts that are not news. The hub also skips anything older
// than the connection itself. Pure, so the tests can feed it documents.

package integrations

import (
	"math"
	"regexp"
	"sort"
	"time"
	"unicode/utf8"

	"app/coachlib"
	"app/core"
)

// EVENTS is what a connection may ask to hear about.
var EVENTS = []string{"workout.started", "workout.finished", "workout.pr", "weighin.logged"}

const (
	RECENT_MS = 7 * 86400_000.0
	// A start is news for a few hours, not a week: a phone that comes back online with a session it
	// started yesterday and never finished is not starting a workout now.
	STARTED_RECENT_MS = 6 * 3600_000.0
	MAX_PER_WRITE     = 10
	PAYLOAD_VERSION   = 1
)

// Event is one thing that happened: what, to which entity, when, and the document entry it came
// from (a workout, a body-weight reading, the running session).
type Event struct {
	Type   string
	Entity string
	At     float64
	Data   core.Obj
}

// DetectOptions are detectEvents' options: the clock, and the workout in progress on the device
// that pushed (nil when none).
type DetectOptions struct {
	Now    float64
	Active any
}

var dayPrefix = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)

// dayMs is the doc day at noon UTC in ms, NaN when it is not a date.
func dayMs(d any) float64 {
	s, ok := d.(string)
	if !ok || !dayPrefix.MatchString(s) {
		return math.NaN()
	}
	t, err := time.Parse("2006-01-02T15:04:05Z", s[:10]+"T12:00:00Z")
	if err != nil {
		return math.NaN()
	}
	return float64(t.UnixMilli())
}

// WorkoutTime is when a workout happened, as best the document says: its end, its start, or its
// day.
func WorkoutTime(w core.Obj) float64 {
	if n := core.Num(w, "end"); n != 0 {
		return n
	}
	if n := core.Num(w, "start"); n != 0 {
		return n
	}
	if n := dayMs(w["d"]); !math.IsNaN(n) && n != 0 {
		return n
	}
	return 0
}

func weighinTime(b core.Obj) float64 {
	if n := core.Num(b, "t"); n != 0 {
		return n
	}
	if n := dayMs(b["d"]); !math.IsNaN(n) && n != 0 {
		return n
	}
	return 0
}

// workoutID is `String(w.id)`.
func workoutID(w core.Obj) string { return jsText(w["id"]) }

func hasWorkoutID(list []core.Obj, id string) bool {
	for _, w := range list {
		if workoutID(w) == id {
			return true
		}
	}
	return false
}

// DetectEvents is detectEvents(prev, next, { now, active }): [{ type, entity, at, data }] for what
// is new in next, newest last, at most MAX_PER_WRITE.
func DetectEvents(prev, next core.Obj, o DetectOptions) []Event {
	if o.Now == 0 {
		o.Now = core.NowMs()
	}
	out := []Event{}
	nextWorkouts := core.Records(next["workouts"])
	before := map[string]bool{}
	for _, w := range core.Records(prev["workouts"]) {
		before[workoutID(w)] = true
	}
	a, _ := o.Active.(core.Obj)
	// Not an old workout opened to edit, nor one typed in after the fact (backfill), nor one that
	// is already in the log (finished on this push, or reopened).
	if a != nil && a["id"] != nil && !core.Truthy(a["editingWorkoutId"]) && !core.Truthy(a["backfill"]) {
		id := workoutID(a)
		if !before[id] && !hasWorkoutID(nextWorkouts, id) {
			at := core.Num(a, "start")
			if at != 0 && o.Now-at <= STARTED_RECENT_MS && at-o.Now <= 86400_000 {
				out = append(out, Event{Type: "workout.started", Entity: cutRunes(id, 80), At: at, Data: a})
			}
		}
	}
	for _, w := range nextWorkouts {
		if w["id"] == nil || before[workoutID(w)] {
			continue
		}
		at := WorkoutTime(w)
		if at == 0 || o.Now-at > RECENT_MS || at-o.Now > 86400_000 {
			continue
		}
		id := cutRunes(workoutID(w), 80)
		out = append(out, Event{Type: "workout.finished", Entity: id, At: at, Data: w})
		if prs, ok := w["prs"].(core.Arr); ok && len(prs) > 0 {
			out = append(out, Event{Type: "workout.pr", Entity: id, At: at, Data: w})
		}
	}
	old := map[string]any{}
	for _, b := range core.Records(prev["bodyweight"]) {
		if n, ok := finiteNum(b["w"]); ok {
			old[jsText(b["d"])] = n
		} else {
			old[jsText(b["d"])] = nil
		}
	}
	for _, b := range core.Records(next["bodyweight"]) {
		w, ok := finiteNum(b["w"])
		if !ok {
			continue
		}
		d, ok := b["d"].(string)
		if !ok {
			continue
		}
		if prevW, present := old[d]; present {
			if n, ok := finiteNum(prevW); ok && n == w {
				continue
			}
		}
		at := weighinTime(b)
		if at == 0 || o.Now-at > RECENT_MS || at-o.Now > 86400_000 {
			continue
		}
		out = append(out, Event{Type: "weighin.logged", Entity: cutRunes(d, 10) + ":" + core.JSNumber(w), At: at, Data: b})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At < out[j].At })
	if len(out) > MAX_PER_WRITE {
		out = out[len(out)-MAX_PER_WRITE:]
	}
	return out
}

/* ---------- payloads (docs/INTEGRATIONS.md is the reference) ---------- */

const (
	maxExercises = 60
	maxSets      = 50
	nameMax      = 80
	noteMax      = 500
)

// textOf is events.js `text(v, max)`: a string cut to max, or not a string at all.
func textOf(v any, max int) (string, bool) {
	s, ok := v.(string)
	if !ok {
		return "", false
	}
	return cutRunes(s, max), true
}

// asObj is a value used as an object: anything else reads as an empty one.
func asObj(v any) core.Obj {
	o, _ := v.(core.Obj)
	return o
}

// cutRunes is store.js's `str` cut (slice(0, max)) without copying a long string to count it: a
// crafted profile may hold a megabyte where a routine's icon belongs, and every event asks again.
func cutRunes(s string, max int) string {
	if len(s) <= max {
		return s
	}
	i, n := 0, 0
	for i < len(s) && n < max {
		_, size := utf8.DecodeRuneInString(s[i:])
		i += size
		n++
	}
	return s[:i]
}

func exerciseName(id any, doc core.Obj) string {
	want := jsText(id)
	var own core.Obj
	for _, c := range core.Records(doc["customEx"]) {
		if jsText(c["id"]) == want {
			own = c
			break
		}
	}
	if s, ok := textOf(own["name"], nameMax); ok && s != "" {
		return s
	}
	if s := coachlib.LibraryName(want); s != "" {
		return cutRunes(s, nameMax)
	}
	return cutRunes(want, nameMax)
}

func isWarmup(s core.Obj) bool {
	if p, ok := s["phase"]; ok && p != nil && p != "" {
		return p == "warmup"
	}
	return s["warmup"] == true
}

func setOut(s core.Obj) core.Obj {
	if sides := core.Sub(s, "sides"); sides != nil && core.Truthy(sides["L"]) && core.Truthy(sides["R"]) {
		return core.Obj{"sides": core.Obj{"left": setOut(asObj(sides["L"])), "right": setOut(asObj(sides["R"]))}}
	}
	o := core.Obj{}
	if n, ok := finiteNum(s["w"]); ok {
		o["weight"] = n
	}
	if n, ok := finiteNum(s["r"]); ok {
		o["reps"] = n
	}
	if n, ok := finiteNum(s["sec"]); ok {
		o["seconds"] = n
	}
	if n, ok := finiteNum(s["min"]); ok {
		o["minutes"] = n
	}
	if n, ok := finiteNum(s["speed"]); ok {
		o["speedKmh"] = n
	}
	// A cardio set logged by distance (#887): that distance, as typed.
	if n, ok := finiteNum(s["km"]); ok && n > 0 {
		o["distanceKm"] = n
	}
	if n, ok := finiteNum(s["incline"]); ok {
		o["incline"] = n
	}
	if n, ok := finiteNum(s["rpe"]); ok {
		o["rpe"] = n
	}
	if n, ok := finiteNum(s["rir"]); ok {
		o["rir"] = n
	}
	if isWarmup(s) {
		o["warmup"] = true
	}
	return o
}

func doneSet(s core.Obj) bool {
	if sides := core.Sub(s, "sides"); sides != nil {
		return asObj(sides["L"])["done"] == true || asObj(sides["R"])["done"] == true
	}
	return s["done"] == true
}

// WorkoutPayload is workoutPayload(w, doc): the `data` a receiver gets for workout.finished.
func WorkoutPayload(w, doc core.Obj) core.Obj {
	type exercise struct {
		id   string
		name string
		sets core.Arr
	}
	exercises := []exercise{}
	entries := core.Records(w["entries"])
	if len(entries) > maxExercises {
		entries = entries[:maxExercises]
	}
	for _, e := range entries {
		setsIn := core.Records(e["sets"])
		sets := core.Arr{}
		for _, s := range setsIn {
			if !doneSet(s) {
				continue
			}
			if len(sets) >= maxSets {
				break
			}
			sets = append(sets, setOut(s))
		}
		exercises = append(exercises, exercise{id: cutRunes(jsText(e["id"]), 40), name: exerciseName(e["id"], doc), sets: sets})
	}
	sets, reps, volume := 0, 0.0, 0.0
	for _, e := range exercises {
		for _, v := range e.sets {
			s := asObj(v)
			if core.Truthy(s["warmup"]) {
				continue
			}
			sets++
			parts := []core.Obj{s}
			if core.Truthy(s["sides"]) {
				sides := asObj(s["sides"])
				parts = []core.Obj{asObj(sides["left"]), asObj(sides["right"])}
			}
			for _, p := range parts {
				r := core.Num(p, "reps")
				reps += r
				volume += core.Num(p, "weight") * r
			}
		}
	}
	outExercises := core.Arr{}
	for _, e := range exercises {
		outExercises = append(outExercises, core.Obj{"id": e.id, "name": e.name, "sets": e.sets})
	}
	records := core.Arr{}
	if prs, ok := w["prs"].(core.Arr); ok {
		if len(prs) > maxExercises {
			prs = prs[:maxExercises]
		}
		for _, id := range prs {
			records = append(records, core.Obj{"id": cutRunes(jsText(id), 40), "name": exerciseName(id, doc)})
		}
	}
	start, end := core.Num(w, "start"), core.Num(w, "end")
	out := core.Obj{
		"id":          cutRunes(jsText(w["id"]), 80),
		"name":        nil,
		"date":        nil,
		"startedAt":   nil,
		"endedAt":     nil,
		"durationMin": nil,
		"unit":        unitOf(doc),
		"bodyweight":  nil,
		"totals": core.Obj{
			"exercises": float64(len(exercises)),
			"sets":      float64(sets),
			"reps":      reps,
			"volume":    math.Round(volume*10) / 10,
		},
		"exercises": outExercises,
		"records":   records,
	}
	if s, ok := textOf(w["name"], nameMax); ok && s != "" {
		out["name"] = s
	}
	if d, ok := w["d"].(string); ok {
		out["date"] = cutRunes(d, 10)
	}
	if start != 0 {
		out["startedAt"] = core.ISO(start)
	}
	if end != 0 {
		out["endedAt"] = core.ISO(end)
	}
	if start != 0 && end != 0 && end > start {
		out["durationMin"] = math.Round((end - start) / 60000)
	}
	if n, ok := finiteNum(w["bw"]); ok {
		out["bodyweight"] = n
	}
	if s, ok := textOf(w["note"], noteMax); ok && s != "" {
		out["note"] = s
	}
	return out
}

func unitOf(doc core.Obj) string {
	if core.Str(doc, "unit") == "lb" {
		return "lb"
	}
	return "kg"
}

func recordsPayload(w, doc core.Obj) core.Obj {
	full := WorkoutPayload(w, doc)
	exercises := core.Records(full["exercises"])
	records := core.Arr{}
	for _, r := range core.Records(full["records"]) {
		var ex core.Obj
		for _, e := range exercises {
			if core.Str(e, "id") == core.Str(r, "id") {
				ex = e
				break
			}
		}
		var best core.Obj
		if ex != nil {
			for _, v := range core.Records(ex["sets"]) {
				s := asObj(v)
				if core.Truthy(s["warmup"]) || s["weight"] == nil {
					continue
				}
				if best == nil {
					best = s
					continue
				}
				bw, aw := core.Num(best, "weight"), core.Num(s, "weight")
				if aw > bw || (aw == bw && core.Num(s, "reps") > core.Num(best, "reps")) {
					best = s
				}
			}
		}
		out := core.Obj{"id": r["id"], "name": r["name"]}
		if best != nil {
			out["weight"] = best["weight"]
			if reps, ok := finiteNum(best["reps"]); ok {
				out["reps"] = reps
			} else {
				out["reps"] = nil
			}
		}
		records = append(records, out)
	}
	return core.Obj{
		"workout": core.Obj{"id": full["id"], "name": full["name"], "date": full["date"]},
		"unit":    full["unit"],
		"records": records,
	}
}

func weighinPayload(b, doc core.Obj) core.Obj {
	return core.Obj{"date": cutRunes(core.Str(b, "d"), 10), "weight": b["w"], "unit": unitOf(doc)}
}

// startedPayload is what a receiver hears when a session starts: what it is and what is planned,
// no sets yet.
func startedPayload(a, doc core.Obj) core.Obj {
	start := core.Num(a, "start")
	var rid any
	if ids, ok := a["routineIds"].(core.Arr); ok {
		for _, x := range ids {
			if x != nil {
				rid = x
				break
			}
		}
	}
	if rid == nil {
		rid = a["routineId"]
	}
	var routine core.Obj
	if rid != nil {
		for _, r := range core.Records(doc["routines"]) {
			if jsText(r["id"]) == jsText(rid) {
				routine = r
				break
			}
		}
	}
	out := core.Obj{
		"id":        cutRunes(jsText(a["id"]), 80),
		"name":      nil,
		"date":      nil,
		"startedAt": nil,
		"routine":   nil,
		"unit":      unitOf(doc),
		"exercises": core.Arr{},
	}
	if s, ok := textOf(a["name"], nameMax); ok && s != "" {
		out["name"] = s
	}
	if d, ok := a["d"].(string); ok && dayPrefix.MatchString(d) {
		out["date"] = cutRunes(d, 10)
	} else if start != 0 {
		out["date"] = cutRunes(core.ISO(start), 10)
	}
	if start != 0 {
		out["startedAt"] = core.ISO(start)
	}
	if routine != nil {
		name, _ := textOf(routine["name"], nameMax)
		out["routine"] = core.Obj{"id": cutRunes(jsText(routine["id"]), 80), "name": nilIfEmpty(name)}
	}
	exercises := core.Arr{}
	entries := core.Records(a["entries"])
	if len(entries) > maxExercises {
		entries = entries[:maxExercises]
	}
	for _, e := range entries {
		exercises = append(exercises, core.Obj{"id": cutRunes(jsText(e["id"]), 40), "name": exerciseName(e["id"], doc)})
	}
	out["exercises"] = exercises
	return out
}

// nilIfEmpty is `text(...) || null`.
func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// EventData is the `data` of an event, as a receiver gets it.
func EventData(ev Event, doc core.Obj) core.Obj {
	switch ev.Type {
	case "workout.started":
		return core.Obj{"workout": startedPayload(ev.Data, doc)}
	case "workout.finished":
		return core.Obj{"workout": WorkoutPayload(ev.Data, doc)}
	case "workout.pr":
		return recordsPayload(ev.Data, doc)
	case "weighin.logged":
		return core.Obj{"weighin": weighinPayload(ev.Data, doc)}
	}
	return core.Obj{}
}

// EnvelopeOptions are envelope's fields.
type EnvelopeOptions struct {
	ID   string
	Type string
	Data core.Obj
	At   float64
	Test bool
}

// Envelope is the envelope every delivery has. `id` is the delivery's own, the same on every
// retry.
func Envelope(o EnvelopeOptions) core.Obj {
	if o.At == 0 {
		o.At = core.NowMs()
	}
	out := core.Obj{
		"version":   float64(PAYLOAD_VERSION),
		"id":        o.ID,
		"type":      o.Type,
		"createdAt": core.ISO(o.At),
	}
	if o.Test {
		out["test"] = true
	}
	out["data"] = o.Data
	return out
}

// TestData is what a "Send test event" delivers: a small made-up workout, marked test: true.
func TestData(typ string, now float64) core.Obj {
	if now == 0 {
		now = core.NowMs()
	}
	day := cutRunes(core.ISO(now), 10)
	if typ == "weighin.logged" {
		return core.Obj{"weighin": core.Obj{"date": day, "weight": 80.0, "unit": "kg"}}
	}
	if typ == "workout.started" {
		return core.Obj{"workout": core.Obj{
			"id": "test", "name": "Test workout", "date": day, "startedAt": core.ISO(now),
			"routine": nil, "unit": "kg",
			"exercises": core.Arr{core.Obj{"id": "0025", "name": "barbell bench press"}},
		}}
	}
	workout := core.Obj{
		"id": "test", "name": "Test workout", "date": day,
		"startedAt": core.ISO(now - 45*60000), "endedAt": core.ISO(now), "durationMin": 45.0,
		"unit": "kg", "bodyweight": nil,
		"totals": core.Obj{"exercises": 1.0, "sets": 3.0, "reps": 24.0, "volume": 1440.0},
		"exercises": core.Arr{core.Obj{"id": "0025", "name": "barbell bench press", "sets": core.Arr{
			core.Obj{"weight": 60.0, "reps": 8.0},
			core.Obj{"weight": 60.0, "reps": 8.0},
			core.Obj{"weight": 60.0, "reps": 8.0},
		}}},
		"records": core.Arr{},
	}
	if typ == "workout.pr" {
		return core.Obj{
			"workout": core.Obj{"id": "test", "name": "Test workout", "date": day},
			"unit":    "kg",
			"records": core.Arr{core.Obj{"id": "0025", "name": "barbell bench press", "weight": 60.0, "reps": 8.0}},
		}
	}
	return core.Obj{"workout": workout}
}
