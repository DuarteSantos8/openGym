package coachpayload

import (
	"math"
	"reflect"
	"regexp"
	"strconv"
	"testing"
	"time"

	"app/coachlib"
	"app/core"
)

// The JS tests' fixture dates follow the calendar: the Coach reads a window that ends today, so
// a literal fixture date walks out of it one day. D() moves a fixture date by whole weeks, the
// same number for every date in a run, so the newest fixture day lands in the last seven days
// before today. Weekdays and the gaps between fixture dates stay as written.
const fixtureAnchor = "2026-07-20"

var shiftWeeks = func() int {
	today, _ := time.Parse("2006-01-02", time.Now().UTC().Format("2006-01-02"))
	anchor, _ := time.Parse("2006-01-02", fixtureAnchor)
	return int(math.Floor(float64(today.Sub(anchor)-24*time.Hour) / float64(7*24*time.Hour)))
}()

// D is test helpers.mjs D(iso).
func D(iso string) string {
	if len(iso) < 10 {
		return iso
	}
	t, err := time.Parse("2006-01-02", iso[:10])
	if err != nil {
		return iso
	}
	return t.AddDate(0, 0, shiftWeeks*7).Format("2006-01-02") + iso[10:]
}

// sampleState is test helpers.mjs sampleState: a profile that has consented and has some history.
func sampleState(over core.Obj) core.Obj {
	S := core.Obj{
		"unit": "kg", "lang": "en", "effort": "rpe", "targetW": 80.0,
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": "2026-07-01T00:00:00.000Z", "version": 1.0},
			"profile": core.Obj{"goal": "muscle", "daysPerWeek": 3.0, "equipment": core.Arr{"dumbbell"}},
		},
		"routines": core.Arr{
			core.Obj{
				"id": "r1", "name": "Full body A", "emoji": "💪", "prog": "linear",
				"ex": core.Arr{
					core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "mode": "reps", "weight": 20.0, "prog": "linear"},
					core.Obj{"id": "0007", "sets": 3.0, "sec": 45.0, "mode": "time"},
				},
			},
		},
		"week":      core.Obj{"1": "r1", "3": "r1", "5": "r1"},
		"dayPlan":   core.Obj{},
		"exWeights": core.Obj{"0001": core.Obj{"w": 20.0}},
		"bodyweight": core.Arr{
			core.Obj{"d": D("2026-07-01"), "w": 78.0},
			core.Obj{"d": D("2026-07-20"), "w": 78.5},
		},
		"customEx": core.Arr{},
		"workouts": core.Arr{
			core.Obj{
				"id": "w1", "d": D("2026-07-20"), "name": "Full body A", "start": 1000.0,
				"end": 1000.0 + 45*60000, "vol": 600.0, "prs": core.Arr{},
				"entries": core.Arr{
					core.Obj{
						"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 20.0},
						"sets": core.Arr{
							core.Obj{"w": 20.0, "r": 10.0, "done": true, "rpe": 9.5},
							core.Obj{"w": 20.0, "r": 9.0, "done": true, "rpe": 10.0},
							core.Obj{"w": 20.0, "r": 8.0, "done": true, "rpe": 10.0},
						},
					},
				},
			},
		},
	}
	for k, v := range over {
		S[k] = v
	}
	return S
}

// at digs into decoded JSON: at(p, "plan", "routines", 0, "name").
func at(t *testing.T, v any, path ...any) any {
	t.Helper()
	for _, k := range path {
		switch key := k.(type) {
		case string:
			o := obj(v)
			if o == nil {
				t.Fatalf("at(%v): %q on a %T", path, key, v)
			}
			v = o[key]
		case int:
			a, ok := v.(core.Arr)
			if !ok || key < 0 || key >= len(a) {
				t.Fatalf("at(%v): index %d on %T", path, key, v)
			}
			v = a[key]
		}
	}
	return v
}

// norm is JSON.parse(JSON.stringify(v)): typed Go slices and decoded JSON then compare alike.
func norm(t *testing.T, v any) any {
	t.Helper()
	b, err := core.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var out any
	if err := core.Unmarshal(b, &out); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	return out
}

// eq fails unless got and want are the same JSON.
func eq(t *testing.T, got, want any) {
	t.Helper()
	g, w := norm(t, got), norm(t, want)
	if !reflect.DeepEqual(g, w) {
		gb, _ := core.Marshal(g)
		wb, _ := core.Marshal(w)
		t.Fatalf("got  %s\nwant %s", gb, wb)
	}
}

// isNil is `assert.equal(x, undefined)` for a decoded payload.
func isNil(t *testing.T, v any) {
	t.Helper()
	if v != nil {
		t.Fatalf("want absent/null, got %#v", v)
	}
}

func itoa(n int) string { return strconv.Itoa(n) }

func atoi(s string) int {
	n, _ := strconv.Atoi(s)
	return n
}

func regexpMust(expr string) *regexp.Regexp { return regexp.MustCompile(expr) }

// objsOf reads an array of objects, typed (the book library slices) or decoded (core.Arr).
func objsOf(v any) []core.Obj {
	switch x := v.(type) {
	case []core.Obj:
		return x
	case core.Arr:
		return core.Records(x)
	}
	return nil
}

// strsOf reads a string list, typed ([])string) or decoded (core.Arr).
func strsOf(v any) []string {
	switch x := v.(type) {
	case []string:
		return x
	case core.Arr:
		out := []string{}
		for _, e := range x {
			if s, ok := e.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}

func eqOfLib(id string) string {
	if e := coachlib.LibByID[id]; e != nil {
		return e.EQ
	}
	return ""
}
