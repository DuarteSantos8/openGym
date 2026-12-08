// A trainer's writes into a member's profile: a small whitelist of patch operations, applied on
// the server to a copy of the member's document, never a whole document sent by the trainer
// (docs/TRAINERS.md, "Changes and undo"). Ported from api/trainers/ops.js.
//
//	CleanOps(raw)                    the ops a request may carry, validated, or an OpError
//	ApplyOps(S, ops, {by, t, rand})  applies them to S (mutated) and returns, per op, what it did
//	                                 and its inverse
//	ApplyRestores(S, restores, {t})  puts entries back the way an inverse says (the member's Undo)
//
// Every change is stamped here the way the app stamps its own (sync-stamps.js stampEntry, the
// `deleted` and `edited` records), so the member's devices merge it like a change made on a second
// device: the newer stamp per field wins and a deletion stays deleted. server.js then writes the
// document through stampPut, the same path as PUT /api/data. Every entry a trainer writes carries
// `_by: { kind: 'trainer', id, name, at }`, which syncs as an ordinary field.
//
// An inverse is a list of restores: { list, key, value } where `value` is the entry as it was
// (null: it did not exist), or for the week plan the weekday's value.
package trainerops

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"io"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"app/core"
	"app/origin"
	"app/syncstamps"
)

// OpError is a refused op: a status, a code and the line a person reads.
type OpError struct {
	Status  int
	Code    string
	Message string
}

func (e *OpError) Error() string { return e.Message }

func bad(msg string) error { return &OpError{400, "bad-op", msg} }

// OpCategory is OP_CATEGORY: the category each op needs (scopes.js), checked by the caller for
// every op on its own.
var OpCategory = map[string]string{
	"routine.put": "plans", "routine.remove": "plans", "week.set": "plans",
	"bodyweight.put": "bodyweight", "measurement.put": "measurements",
	"workout.add": "workouts", "workout.edit": "workouts",
	// Only the server makes these two, as part of assigning a routine (never from a request body):
	// the trainer's custom exercises the routine needs, and the routine put on a weekday.
	"custom.put": "plans", "week.add": "plans",
}

var internalOps = map[string]bool{"custom.put": true, "week.add": true}

// MaxOps is how many ops one request may carry.
const MaxOps = 20

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,80}$`)
var workoutKeyPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}\|\d{1,16}$`)
var mediaKey = regexp.MustCompile(`(?i)photo|video|media|img|image|gif|sound|audio|avatar`)

// MeasurementKeys are the built-in measurement fields (frontend lib/measurements.js
// MEASUREMENT_KEYS), in cm or %.
var MeasurementKeys = []string{"neck", "shoulders", "chest", "waist", "hips", "abdomen",
	"upperArmLeft", "upperArmRight", "forearmLeft", "forearmRight", "wristLeft", "wristRight",
	"thighLeft", "thighRight", "calfLeft", "calfRight", "ankleLeft", "ankleRight", "bodyFat"}

func idOK(v any) bool {
	switch x := v.(type) {
	case string:
		return idPattern.MatchString(x)
	case float64:
		return x >= 0 && x == math.Trunc(x) && !math.IsInf(x, 0)
	}
	return false
}

// finite is finite(v, lo, hi): +v is finite and inside the range.
func finite(v any, lo, hi float64) bool {
	n := toNumber(v)
	return !math.IsNaN(n) && !math.IsInf(n, 0) && n >= lo && n <= hi
}

func isInt(v any) bool {
	n, ok := v.(float64)
	return ok && !math.IsInf(n, 0) && n == math.Trunc(n)
}

// isISODay is ops.js's isISO: a date the calendar accepts, not just the shape.
func isISODay(d string) bool {
	if !isISO(d) {
		return false
	}
	_, err := time.Parse("2006-01-02", d)
	return err == nil
}

// text is ops.js's text: control characters stripped, trimmed, at most n characters.
func text(v any, n int) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) {
			return -1
		}
		return r
	}, s)
	return truncate(strings.TrimSpace(s), n)
}

// noMedia is a routine or custom exercise without the fields that point at media, which never
// travel to another profile.
func noMedia(o core.Obj) core.Obj {
	out := core.Obj{}
	for k, v := range o {
		if mediaKey.MatchString(k) || k == "_f" || k == "_u" || k == "_ts" {
			continue
		}
		out[k] = v
	}
	return out
}

func jsonLen(v any) int {
	b, err := core.Marshal(v)
	if err != nil {
		return 0
	}
	return len(b)
}

// cleanRoutine is ops.js's cleanRoutine: a routine as another profile may receive it.
func cleanRoutine(r any) (core.Obj, error) {
	m, ok := r.(core.Obj)
	if !ok {
		return nil, bad("routine must be an object")
	}
	name := text(m["name"], 80)
	if name == "" {
		return nil, bad("a routine needs a name")
	}
	rawEx, ok := m["ex"].(core.Arr)
	if !ok || len(rawEx) > 80 {
		return nil, bad("routine.ex must be a list of at most 80")
	}
	ex := make(core.Arr, 0, len(rawEx))
	for _, e := range rawEx {
		em, ok := e.(core.Obj)
		if !ok || !idOK(em["id"]) {
			return nil, bad("every exercise needs an id")
		}
		x := noMedia(em)
		if jsonLen(x) > 4000 {
			return nil, bad("an exercise is too big")
		}
		ex = append(ex, x)
	}
	out := noMedia(m)
	out["name"] = name
	out["ex"] = ex
	delete(out, "id")
	delete(out, "_by")
	delete(out, "origin")
	if jsonLen(out) > 60000 {
		return nil, bad("that routine is too big")
	}
	return out, nil
}

// cleanWorkout is ops.js's cleanWorkout: a workout a trainer logged for the member.
func cleanWorkout(w any) (core.Obj, error) {
	m, ok := w.(core.Obj)
	if !ok || !isISODay(core.Str(m, "d")) {
		return nil, bad("a workout needs a date")
	}
	rawEntries, ok := m["entries"].(core.Arr)
	if !ok || len(rawEntries) == 0 || len(rawEntries) > 40 {
		return nil, bad("a workout needs 1 to 40 exercises")
	}
	entries := make(core.Arr, 0, len(rawEntries))
	for _, e := range rawEntries {
		em, ok := e.(core.Obj)
		rawSets, setsOK := em["sets"].(core.Arr)
		if !ok || !idOK(em["id"]) || !setsOK || len(rawSets) > 30 {
			return nil, bad("every exercise needs an id and its sets")
		}
		sets := make(core.Arr, 0, len(rawSets))
		for _, s := range rawSets {
			sm, ok := s.(core.Obj)
			if !ok {
				return nil, bad("a set is a weight and reps")
			}
			wv, wOK := sm["w"]
			if !wOK || wv == nil {
				wv = float64(0)
			}
			rv, rOK := sm["r"]
			if !rOK || rv == nil {
				rv = float64(0)
			}
			if !finite(wv, 0, 2000) || !finite(rv, 0, 1000) {
				return nil, bad("a set is a weight and reps")
			}
			sets = append(sets, core.Obj{"w": toNumber(wv), "r": jsRound(toNumber(rv)), "done": sm["done"] != false})
		}
		entries = append(entries, core.Obj{"id": em["id"], "sets": sets})
	}
	var start float64
	if finite(m["start"], 1, 9e15) {
		start = math.Floor(toNumber(m["start"]))
	} else {
		start = msOf(core.Str(m, "d"))
	}
	end := start
	if finite(m["end"], start, 9e15) {
		end = math.Floor(toNumber(m["end"]))
	}
	name := text(m["name"], 80)
	if name == "" {
		name = "Workout"
	}
	return core.Obj{"d": m["d"], "name": name, "start": start, "end": end, "entries": entries,
		"prs": core.Arr{}, "routineIds": core.Arr{}, "routineId": nil}, nil
}

// trainerOrigin is a trainer origin, or nothing: a trainer may only say a routine came from a
// trainer (ApplyOps makes it this trainer).
func trainerOrigin(raw any) core.Obj {
	m, ok := raw.(core.Obj)
	if !ok {
		return nil
	}
	og := origin.CleanOrigin(m)
	if og != nil && core.Str(og, "kind") == "trainer" {
		return og
	}
	return nil
}

// CleanOps is cleanOps: the ops of one request, checked and cleaned. Unknown ops and fields never
// get through.
func CleanOps(raw any) ([]core.Obj, error) {
	list, ok := raw.(core.Arr)
	if !ok || len(list) == 0 {
		return nil, bad("ops must be a non-empty list")
	}
	if len(list) > MaxOps {
		return nil, bad("at most " + strconv.Itoa(MaxOps) + " ops at a time")
	}
	out := make([]core.Obj, 0, len(list))
	for _, x := range list {
		o, ok := x.(core.Obj)
		if !ok {
			return nil, bad("unknown op")
		}
		op := core.Str(o, "op")
		if _, known := OpCategory[op]; !known || internalOps[op] {
			return nil, bad("unknown op")
		}
		switch op {
		case "routine.put":
			routine, err := cleanRoutine(o["routine"])
			if err != nil {
				return nil, err
			}
			clean := core.Obj{"op": op, "routine": routine}
			if v, ok := o["id"]; ok && v != nil {
				if !idOK(v) {
					return nil, bad("bad routine id")
				}
				clean["id"] = v
			}
			if og := trainerOrigin(o["origin"]); og != nil {
				clean["origin"] = og
			}
			out = append(out, clean)
		case "routine.remove":
			if !idOK(o["id"]) {
				return nil, bad("bad routine id")
			}
			out = append(out, core.Obj{"op": op, "id": o["id"]})
		case "week.set":
			day := toNumber(o["day"])
			if !isInt(day) || day < 0 || day > 6 {
				return nil, bad("day is 0 (Sunday) to 6")
			}
			ids := idsOf(o["ids"])
			if len(ids) > 4 {
				return nil, bad("ids are up to 4 routine ids")
			}
			for _, id := range ids {
				if !idOK(id) {
					return nil, bad("ids are up to 4 routine ids")
				}
			}
			out = append(out, core.Obj{"op": op, "day": day, "ids": ids})
		case "bodyweight.put":
			if !isISODay(core.Text(o["d"])) || !finite(o["w"], 1, 1000) {
				return nil, bad("a weigh-in is a date and a weight")
			}
			out = append(out, core.Obj{"op": op, "d": o["d"], "w": jsRound(toNumber(o["w"])*100) / 100})
		case "measurement.put":
			values, ok := o["values"].(core.Obj)
			if !isISODay(core.Text(o["d"])) || !ok {
				return nil, bad("a check-in is a date and values")
			}
			keys := make([]string, 0, len(values))
			for k := range values {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			valuesOut := core.Obj{}
			for _, k := range keys {
				if !containsString(MeasurementKeys, k) {
					return nil, bad("unknown measurement " + k)
				}
				if !finite(values[k], 0, 1000) {
					return nil, bad("a measurement is a number")
				}
				valuesOut[k] = jsRound(toNumber(values[k])*100) / 100
			}
			if len(valuesOut) == 0 {
				return nil, bad("nothing measured")
			}
			out = append(out, core.Obj{"op": op, "d": o["d"], "values": valuesOut})
		case "workout.add":
			workout, err := cleanWorkout(o["workout"])
			if err != nil {
				return nil, err
			}
			out = append(out, core.Obj{"op": op, "workout": workout})
		case "workout.edit":
			// A correction of a logged workout: its name and the weight, reps or tick of sets it
			// has. Sets are addressed by position (e, s) as the projection lists them, with the
			// exercise id to make sure the workout still looks that way; nothing is added, removed
			// or reordered. A workout without an id of its own goes by date|start, the way the
			// projection names it.
			id := core.Str(o, "id")
			if !idOK(o["id"]) && !workoutKeyPattern.MatchString(id) {
				return nil, bad("bad workout id")
			}
			rawSets := core.Arr{}
			if v, ok := o["sets"]; ok && v != nil {
				rawSets, ok = v.(core.Arr)
				if !ok || len(rawSets) > 200 {
					return nil, bad("sets are at most 200 changes")
				}
			}
			sets := make(core.Arr, 0, len(rawSets))
			for _, x := range rawSets {
				m, ok := x.(core.Obj)
				if !ok || !isInt(m["e"]) || !isInt(m["s"]) || toNumber(m["e"]) < 0 || toNumber(m["s"]) < 0 || !idOK(m["ex"]) {
					return nil, bad("a set change names its exercise and position")
				}
				if side, ok := m["side"]; ok && side != nil && side != "L" && side != "R" {
					return nil, bad("side is L or R")
				}
				if w, ok := m["w"]; ok && w != nil && !finite(w, 0, 2000) {
					return nil, bad("a weight is 0 to 2000")
				}
				if r, ok := m["r"]; ok && r != nil && !finite(r, 0, 1000) {
					return nil, bad("reps are 0 to 1000")
				}
				if (m["w"] == nil) && (m["r"] == nil) && (m["done"] == nil) {
					return nil, bad("a set change changes something")
				}
				change := core.Obj{"e": m["e"], "s": m["s"], "ex": m["ex"]}
				if core.Truthy(m["side"]) {
					change["side"] = m["side"]
				}
				if w, ok := m["w"]; ok && w != nil {
					change["w"] = jsRound(toNumber(w)*1000) / 1000
				}
				if r, ok := m["r"]; ok && r != nil {
					change["r"] = jsRound(toNumber(r))
				}
				if done, ok := m["done"]; ok && done != nil {
					change["done"] = core.Truthy(done)
				}
				sets = append(sets, change)
			}
			name := ""
			if v, ok := o["name"]; ok && v != nil {
				name = text(v, 80)
			}
			if len(sets) == 0 && name == "" {
				return nil, bad("nothing to correct")
			}
			edit := core.Obj{"op": op, "id": o["id"], "sets": sets}
			if name != "" {
				edit["name"] = name
			}
			out = append(out, edit)
		default:
			return nil, bad("unknown op")
		}
	}
	return out, nil
}

func containsString(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// idsOf is [].concat(v || []): a weekday holds one id or a list of them.
func idsOf(v any) core.Arr {
	if v == nil {
		return core.Arr{}
	}
	if a, ok := v.(core.Arr); ok {
		return a
	}
	return core.Arr{v}
}

/* ---------- applying ---------- */

// entryKey is LIST_KEY[l](x) as a comparable string.
func entryKey(l string, x core.Obj) string {
	switch l {
	case "customEx", "routines":
		return keyString(x["id"])
	case "bodyweight", "measurements":
		return keyString(x["d"])
	case "workouts":
		if id := x["id"]; id != nil {
			return keyString(id)
		}
		return keyString(x["d"]) + "|" + keyString(x["start"])
	}
	return ""
}

// keyString is JavaScript's String() for a key, ids included.
func keyString(v any) string {
	switch x := v.(type) {
	case nil:
		return "undefined"
	case string:
		return x
	case float64:
		return core.JSNumber(x)
	case bool:
		return strconv.FormatBool(x)
	}
	return "[object Object]"
}

// same is JavaScript's === for the id values a document carries.
func same(a, b any) bool {
	switch x := a.(type) {
	case nil:
		return b == nil
	case string:
		y, ok := b.(string)
		return ok && x == y
	case float64:
		y, ok := b.(float64)
		return ok && x == y
	case bool:
		y, ok := b.(bool)
		return ok && x == y
	}
	return false
}

func listOf(S core.Obj, l string) core.Arr {
	if a, ok := S[l].(core.Arr); ok {
		return a
	}
	a := core.Arr{}
	S[l] = a
	return a
}

func findIn(S core.Obj, l string, key any) int {
	want := keyString(key)
	for i, x := range listOf(S, l) {
		o, ok := x.(core.Obj)
		if !ok {
			continue
		}
		if entryKey(l, o) == want {
			return i
		}
	}
	return -1
}

// ensureObj is `if (!isMap(m[k])) m[k] = {}`: the object under k, created when missing.
func ensureObj(m core.Obj, k string) core.Obj {
	if o, ok := m[k].(core.Obj); ok && o != nil {
		return o
	}
	o := core.Obj{}
	m[k] = o
	return o
}

func noteDeleted(S core.Obj, l string, key any, t float64) {
	deleted := ensureObj(S, "deleted")
	ensureObj(deleted, l)[keyString(key)] = t
}

func noteEdited(S core.Obj, k string, t float64) {
	ensureObj(S, "edited")[k] = t
}

// stampT are the lists whose entries carry their edit time as `t` (sync-stamps.js DEL_TIME); the
// rest use `_ts`/`_f`.
var stampT = map[string]bool{"bodyweight": true, "measurements": true}

// isNil is `== null` for a value that may be a typed nil map or slice: a JSON null keeps its type
// through a core.Obj literal.
func isNil(v any) bool {
	switch x := v.(type) {
	case nil:
		return true
	case core.Obj:
		return x == nil
	case core.Arr:
		return x == nil
	}
	return false
}

// putEntry puts `value` in place of the entry `key` of list `l` (null takes it out), stamped at
// `t`.
func putEntry(S core.Obj, l string, key any, value any, t float64) {
	i := findIn(S, l, key)
	var old core.Obj
	if i >= 0 {
		old = asObj(listOf(S, l)[i])
	}
	if isNil(value) {
		if i < 0 {
			return
		}
		arr := listOf(S, l)
		arr = append(arr[:i], arr[i+1:]...)
		S[l] = arr
		noteDeleted(S, l, key, t)
		return
	}
	x := core.Clone(asObj(value))
	if stampT[l] {
		x["t"] = t
	} else if old != nil {
		x = asObj(syncstamps.StampEntry(old, x, t))
	} else {
		x["_ts"] = t
	}
	arr := listOf(S, l)
	if i >= 0 {
		arr[i] = x
	} else {
		arr = append(arr, x)
	}
	S[l] = arr
	if l == "bodyweight" || l == "measurements" {
		sort.SliceStable(arr, func(a, b int) bool {
			return core.Text(asObj(arr[a])["d"]) < core.Text(asObj(arr[b])["d"])
		})
	}
}

func setWeek(S core.Obj, day string, value any, t float64) {
	week := ensureObj(S, "week")
	if isNil(value) {
		delete(week, day)
	} else if a, ok := value.(core.Arr); ok && len(a) == 0 {
		delete(week, day)
	} else {
		week[day] = value
	}
	noteEdited(S, "week."+day, t)
}

func snapshot(S core.Obj, l string, key any) core.Obj {
	i := findIn(S, l, key)
	if i < 0 {
		return nil
	}
	return core.Clone(asObj(listOf(S, l)[i]))
}

func newID(prefix string, read func(int) []byte) string {
	b := read(6)
	return prefix + hex.EncodeToString(b)
}

func defaultRand() func(int) []byte {
	return func(n int) []byte {
		b := make([]byte, n)
		_, _ = io.ReadFull(rand.Reader, b)
		return b
	}
}

// Trainer is who a change is labelled with.
type Trainer struct {
	ID   string
	Name string
}

// ApplyOptions are ApplyOps's third argument: who is writing, when, and the random source for new
// ids (crypto.randomBytes when nil).
type ApplyOptions struct {
	By   *Trainer
	T    float64
	Rand func(n int) []byte
}

func appendTo(o core.Obj, key string, v any) {
	o[key] = append(o[key].(core.Arr), v)
}

// ApplyOps is applyOps: applies `ops` (from CleanOps) to `S`, labelled `by`. Returns one record per
// op: { op, cat, summary: { kind, name?, d?, isNew? }, inverse: [restores], touched: [{list, key}] }.
func ApplyOps(S core.Obj, ops []core.Obj, o ApplyOptions) ([]core.Obj, error) {
	read := o.Rand
	if read == nil {
		read = defaultRand()
	}
	t := o.T
	var label core.Obj
	if o.By != nil {
		label = core.Obj{"kind": "trainer", "id": o.By.ID, "name": truncate(o.By.Name, 60), "at": t}
	}
	out := make([]core.Obj, 0, len(ops))
	var lastRoutine any
	haveRoutine := false
	for _, op := range ops {
		name := core.Str(op, "op")
		rec := core.Obj{"op": name, "cat": OpCategory[name], "inverse": core.Arr{}, "touched": core.Arr{}}
		switch name {
		case "routine.put":
			// The same trainer's routine again (a new version of an assigned one) replaces the
			// copy.
			var id any
			hasID := false
			if v, ok := op["id"]; ok && v != nil {
				id = v
				hasID = true
			}
			var og core.Obj
			if raw := asObjOrNil(op["origin"]); raw != nil {
				og = raw
				if o.By != nil {
					og = core.Clone(og)
					og["id"] = o.By.ID
					og["by"] = label["name"]
				}
			}
			if !hasID && og != nil && core.Truthy(og["sourceId"]) {
				for _, r := range listOf(S, "routines") {
					routine := asObj(r)
					ro := core.Sub(routine, "origin")
					if ro == nil || core.Str(ro, "kind") != "trainer" {
						continue
					}
					if same(ro["id"], og["id"]) && same(ro["sourceId"], og["sourceId"]) {
						id = routine["id"]
						hasID = true
						break
					}
				}
			}
			if hasID && findIn(S, "routines", id) < 0 {
				return out, &OpError{404, "no-routine", "no such routine"}
			}
			if !hasID {
				id = newID("tr_", read)
			}
			before := snapshot(S, "routines", id)
			value := core.Obj{}
			for k, v := range before {
				value[k] = v
			}
			for k, v := range asObj(op["routine"]) {
				value[k] = v
			}
			value["id"] = id
			if og != nil {
				value["origin"] = og
			}
			if label != nil {
				value["_by"] = label
			}
			delete(value, "_ts")
			delete(value, "_f")
			delete(value, "_u")
			appendTo(rec, "inverse", core.Obj{"list": "routines", "key": id, "value": before})
			putEntry(S, "routines", id, value, t)
			rec["summary"] = core.Obj{"kind": name, "name": value["name"], "isNew": before == nil, "id": id}
			appendTo(rec, "touched", core.Obj{"list": "routines", "key": id})
			lastRoutine, haveRoutine = id, true
		case "routine.remove":
			before := snapshot(S, "routines", op["id"])
			if before == nil {
				return out, &OpError{404, "no-routine", "no such routine"}
			}
			appendTo(rec, "inverse", core.Obj{"list": "routines", "key": op["id"], "value": before})
			// Take it off the week plan as well, so no weekday points at nothing.
			days := make([]string, 0)
			for day := range asObj(S["week"]) {
				days = append(days, day)
			}
			sort.Strings(days)
			for _, day := range days {
				v := asObj(S["week"])[day]
				ids := idsOf(v)
				if !containsAny(ids, op["id"]) {
					continue
				}
				appendTo(rec, "inverse", core.Obj{"list": "week", "key": day, "value": core.Clone(v)})
				kept := core.Arr{}
				for _, x := range ids {
					if !same(x, op["id"]) {
						kept = append(kept, x)
					}
				}
				setWeek(S, day, kept, t)
			}
			putEntry(S, "routines", op["id"], nil, t)
			rec["summary"] = core.Obj{"kind": name, "name": before["name"], "id": op["id"]}
			appendTo(rec, "touched", core.Obj{"list": "routines", "key": op["id"]})
		case "week.set":
			ids := idsOf(op["ids"])
			for _, x := range ids {
				found := false
				for _, r := range listOf(S, "routines") {
					if same(asObj(r)["id"], x) {
						found = true
						break
					}
				}
				if !found {
					return out, &OpError{404, "no-routine", "no such routine"}
				}
			}
			day := keyString(op["day"])
			var before any
			if week := core.Sub(S, "week"); week != nil && week[day] != nil {
				before = core.Clone(week[day])
			}
			appendTo(rec, "inverse", core.Obj{"list": "week", "key": day, "value": before})
			if len(ids) > 0 {
				setWeek(S, day, ids, t)
			} else {
				setWeek(S, day, nil, t)
			}
			names := make([]string, 0, len(ids))
			for _, x := range ids {
				for _, r := range listOf(S, "routines") {
					routine := asObj(r)
					if same(routine["id"], x) {
						if n := core.Text(routine["name"]); n != "" {
							names = append(names, n)
						}
						break
					}
				}
			}
			rec["summary"] = core.Obj{"kind": name, "day": op["day"], "name": strings.Join(names, ", ")}
			appendTo(rec, "touched", core.Obj{"list": "week", "key": day})
		case "week.add":
			if !haveRoutine {
				return out, bad("week.add follows a routine.put")
			}
			day := keyString(op["day"])
			var before any
			if week := core.Sub(S, "week"); week != nil && week[day] != nil {
				before = core.Clone(week[day])
			}
			appendTo(rec, "inverse", core.Obj{"list": "week", "key": day, "value": before})
			ids := core.Arr{}
			for _, x := range idsOf(before) {
				if !same(x, lastRoutine) {
					ids = append(ids, x)
				}
			}
			ids = append(ids, lastRoutine)
			if len(ids) > 4 {
				ids = ids[len(ids)-4:]
			}
			setWeek(S, day, ids, t)
			summaryName := ""
			for _, r := range listOf(S, "routines") {
				routine := asObj(r)
				if same(routine["id"], lastRoutine) {
					summaryName = core.Text(routine["name"])
					break
				}
			}
			rec["summary"] = core.Obj{"kind": name, "day": op["day"], "name": summaryName}
			appendTo(rec, "touched", core.Obj{"list": "week", "key": day})
		case "custom.put":
			// A custom exercise the member does not have yet; one they have keeps theirs.
			exercise, ok := op["exercise"].(core.Obj)
			if !ok {
				return out, bad("unknown op")
			}
			if findIn(S, "customEx", exercise["id"]) >= 0 {
				rec["summary"] = core.Obj{"kind": name, "name": exercise["name"], "kept": true}
				break
			}
			appendTo(rec, "inverse", core.Obj{"list": "customEx", "key": exercise["id"], "value": nil})
			value := noMedia(exercise)
			if label != nil {
				value["_by"] = label
			}
			putEntry(S, "customEx", exercise["id"], value, t)
			rec["summary"] = core.Obj{"kind": name, "name": exercise["name"]}
			appendTo(rec, "touched", core.Obj{"list": "customEx", "key": exercise["id"]})
		case "bodyweight.put":
			before := snapshot(S, "bodyweight", op["d"])
			appendTo(rec, "inverse", core.Obj{"list": "bodyweight", "key": op["d"], "value": before})
			value := core.Obj{}
			for k, v := range before {
				value[k] = v
			}
			value["d"] = op["d"]
			value["w"] = op["w"]
			if label != nil {
				value["_by"] = label
			}
			putEntry(S, "bodyweight", op["d"], value, t)
			rec["summary"] = core.Obj{"kind": name, "d": op["d"], "w": op["w"]}
			appendTo(rec, "touched", core.Obj{"list": "bodyweight", "key": op["d"]})
		case "measurement.put":
			before := snapshot(S, "measurements", op["d"])
			appendTo(rec, "inverse", core.Obj{"list": "measurements", "key": op["d"], "value": before})
			value := core.Obj{}
			for k, v := range before {
				value[k] = v
			}
			value["d"] = op["d"]
			for k, v := range asObj(op["values"]) {
				value[k] = v
			}
			if label != nil {
				value["_by"] = label
			}
			putEntry(S, "measurements", op["d"], value, t)
			rec["summary"] = core.Obj{"kind": name, "d": op["d"], "n": float64(len(asObj(op["values"])))}
			appendTo(rec, "touched", core.Obj{"list": "measurements", "key": op["d"]})
		case "workout.edit":
			before := snapshot(S, "workouts", op["id"])
			if before == nil {
				return out, &OpError{404, "no-workout", "no such workout"}
			}
			w := core.Clone(before)
			// The same positions the projection showed: entries and sets that are objects, in
			// order.
			entries := make([]core.Obj, 0)
			if arr, ok := w["entries"].(core.Arr); ok {
				for _, e := range arr {
					if m, ok := e.(core.Obj); ok {
						entries = append(entries, m)
					}
				}
			}
			changes := idsOf(op["sets"])
			for _, x := range changes {
				change := asObj(x)
				var e core.Obj
				if i := int(num(change["e"])); i < len(entries) {
					e = entries[i]
				}
				var st core.Obj
				if e != nil {
					if arr, ok := e["sets"].(core.Arr); ok {
						sets := make([]core.Obj, 0)
						for _, s := range arr {
							if m, ok := s.(core.Obj); ok {
								sets = append(sets, m)
							}
						}
						if i := int(num(change["s"])); i < len(sets) {
							st = sets[i]
						}
					}
				}
				if e == nil || keyString(e["id"]) != keyString(change["ex"]) || st == nil {
					return out, &OpError{409, "changed-since", "that workout changed since you looked"}
				}
				side := core.Str(change, "side")
				var target core.Obj
				if sides := core.Sub(st, "sides"); sides != nil {
					if side != "" {
						target = core.Sub(sides, side)
					}
				} else if side == "" {
					target = st
				}
				if target == nil {
					return out, &OpError{409, "changed-since", "that workout changed since you looked"}
				}
				if v, ok := change["w"]; ok && v != nil {
					target["w"] = v
				}
				if v, ok := change["r"]; ok && v != nil {
					target["r"] = v
				}
				if v, ok := change["done"]; ok && v != nil {
					target["done"] = v
				}
			}
			if core.Truthy(op["name"]) {
				w["name"] = op["name"]
			}
			if label != nil {
				w["_edit"] = label
			}
			appendTo(rec, "inverse", core.Obj{"list": "workouts", "key": op["id"], "value": before})
			putEntry(S, "workouts", op["id"], w, t)
			rec["summary"] = core.Obj{"kind": name, "d": w["d"], "name": w["name"], "n": float64(len(changes))}
			appendTo(rec, "touched", core.Obj{"list": "workouts", "key": op["id"]})
		case "workout.add":
			id := newID("tw_", read)
			w := core.Obj{}
			for k, v := range asObj(op["workout"]) {
				w[k] = v
			}
			w["id"] = id
			if label != nil {
				w["_by"] = label
			}
			appendTo(rec, "inverse", core.Obj{"list": "workouts", "key": id, "value": nil})
			putEntry(S, "workouts", id, w, t)
			rec["summary"] = core.Obj{"kind": name, "d": w["d"], "name": w["name"]}
			appendTo(rec, "touched", core.Obj{"list": "workouts", "key": id})
		}
		out = append(out, rec)
	}
	return out, nil
}

func containsAny(list core.Arr, v any) bool {
	for _, x := range list {
		if same(x, v) {
			return true
		}
	}
	return false
}

// FingerprintOf is fingerprintOf: the entries an op left behind, as a fingerprint per touched key,
// so Undo can tell whether the member changed them since. Stamps and labels do not count.
func FingerprintOf(S core.Obj, touched []core.Obj) core.Obj {
	out := core.Obj{}
	for _, x := range touched {
		l := core.Str(x, "list")
		key := keyString(x["key"])
		var v any
		if l == "week" {
			if week := core.Sub(S, "week"); week != nil {
				v = week[key]
			}
		} else if snap := snapshot(S, l, key); snap != nil {
			v = snap
		}
		plain := v
		if o, ok := v.(core.Obj); ok {
			stripped := core.Obj{}
			for k, val := range o {
				switch k {
				case "_ts", "_f", "_u", "t":
				default:
					stripped[k] = val
				}
			}
			plain = stripped
		}
		b, _ := core.Marshal(plain)
		sum := sha256.Sum256(b)
		out[l+"|"+key] = base64.RawURLEncoding.EncodeToString(sum[:])[:16]
	}
	return out
}

// ApplyRestores is applyRestores: the member's Undo, every restore of an inverse, newest first,
// stamped at `t` so it wins.
func ApplyRestores(S core.Obj, restores []core.Obj, t float64) {
	for i := len(restores) - 1; i >= 0; i-- {
		r := restores[i]
		l := core.Str(r, "list")
		if l == "week" {
			setWeek(S, keyString(r["key"]), r["value"], t)
			continue
		}
		switch l {
		case "customEx", "routines", "bodyweight", "measurements", "workouts":
			putEntry(S, l, r["key"], r["value"], t)
		}
	}
}

// CustomCopy is a trainer's own custom exercise as it travels with an assigned routine: no media,
// no stamps.
func CustomCopy(c core.Obj) core.Obj { return noMedia(c) }

// RoutineCopy is a trainer's own routine as it travels to a member: the same cleaning a
// routine.put gets.
func RoutineCopy(r any) (core.Obj, error) { return cleanRoutine(r) }
