// Package syncstamps is the server's half of the sync stamps (api/sync-stamps.js): PUT /api/data
// decides what survives a push from another device.
//
// The app stamps every change itself: `deleted` records what was removed and when, `edited` when
// each setting and plan day was last changed, and every routine, custom exercise, profile, card
// and edited workout carries its own `_ts` (and `_f`, per field). Two kinds of writer do not: an
// older app (v1.3.9 and before), and an API client that GETs, changes something and PUTs. So
// StampPut:
//
//  0. for a writer that does not stamp: puts back every field it left out that it cannot have
//     removed on purpose (KeepUnknown);
//  1. never lets the records shrink: `deleted` and `edited` are joined with the stored ones (but
//     a reset, which starts the profile over, keeps its own);
//  2. for a writer that does not stamp, over the revision it read: stamps what it changed against
//     the stored copy at the server's time, and keeps the stored value of a field that changed
//     after the copy it worked on when what it sends is a value the field held before;
//     2b. joins the Coach's chat, log and Undo snapshots (MergeCoach);
//  3. keeps an entry the document holds while a removal on record says it was deleted after its
//     last edit, and marks it as added back.
package syncstamps

import (
	"errors"
	"math"
	"sort"
	"strconv"

	"app/core"
)

// ErrTooDeep is the RangeError the JS throws on a document nested too deep to compare: it is a
// bad request (400 {"error":"invalid state"}), not a server error.
var ErrTooDeep = errors.New("state nested too deeply")

// maxNesting is past anything a client builds and short of what these walks would overflow on.
const maxNesting = 10000

// TooDeep reports whether v nests deeper than any document this server stores.
func TooDeep(v any) bool {
	type item struct {
		v any
		d int
	}
	stack := []item{{v, 0}}
	for len(stack) > 0 {
		it := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if it.d > maxNesting {
			return true
		}
		switch x := it.v.(type) {
		case core.Obj:
			for _, e := range x {
				stack = append(stack, item{e, it.d + 1})
			}
		case core.Arr:
			for _, e := range x {
				stack = append(stack, item{e, it.d + 1})
			}
		}
	}
	return false
}

// workoutKey is a workout's id, or its day and start when it has none yet.
func workoutKey(w any) any {
	if id := field(w, "id"); !isUndef(id) && id != nil {
		return id
	}
	return jsStr(field(w, "d")) + "|" + jsStr(field(w, "start"))
}

func workoutTime(w any) float64 {
	if n := numOr0(field(w, "_ts")); n != 0 {
		return n
	}
	if n := numOr0(field(w, "end")); n != 0 {
		return n
	}
	return numOr0(field(w, "start"))
}

// entryTS is `Number(x?._ts) || 0`.
func entryTS(x any) float64 { return numOr0(field(x, "_ts")) }

// DEL_LISTS is how an entry is named in `deleted`.
var DEL_LISTS = map[string]func(any) any{
	"workouts":      workoutKey,
	"routines":      func(x any) any { return field(x, "id") },
	"customEx":      func(x any) any { return field(x, "id") },
	"bodyweight":    func(e any) any { return field(e, "d") },
	"measurements":  func(e any) any { return field(e, "d") },
	"gymCards":      func(x any) any { return field(x, "id") },
	"equipProfiles": func(x any) any { return field(x, "id") },
	"favEx":         func(x any) any { return x },
}

// DEL_TIME is when an entry was last edited, to hold against a removal. Entries with no time of
// their own (favourites) count as older than any removal, as do cards and profiles saved before
// they were stamped.
var delTime = map[string]func(any) float64{
	"workouts":      workoutTime,
	"routines":      entryTS,
	"customEx":      entryTS,
	"bodyweight":    func(e any) float64 { return numOr0(field(e, "t")) },
	"measurements":  func(e any) float64 { return numOr0(field(e, "t")) },
	"gymCards":      entryTS,
	"equipProfiles": entryTS,
}

// DELETED_MAX is the most stamps kept per field of `deleted`.
var DELETED_MAX = 5000

// STAMPED_MAPS are the maps whose every entry carries its own edit time: merged per key by the
// app, so never stamped here as a whole setting.
var STAMPED_MAPS = []string{"balanceOverrides", "loadKind", "plates", "dbLoad", "dumbbells", "stackWeights", "exUnit", "dayNotes", "dayPhotos", "exMerged", "exGym", "sessionTargets", "exMedia", "recoverySessions", "gymNotes", "journalFolders", "dayForm", "activities"}

var ownMerge = map[string]bool{
	"_ts": true, "_rev": true, "_wid": true, "_wids": true, "_unstamped": true, "_prior": true, "active": true, "unit": true, "unitSet": true, "resetAt": true, "resetIds": true, "deleted": true, "edited": true, "undone": true, "routineOrder": true,
	"workouts": true, "routines": true, "customEx": true, "equipProfiles": true, "gymCards": true, "bodyweight": true, "measurements": true, "favEx": true,
	"exWeights": true, "balanceOverrides": true, "loadKind": true, "plates": true, "dbLoad": true, "dumbbells": true, "stackWeights": true, "exUnit": true, "dayNotes": true, "dayPhotos": true, "exMerged": true, "exGym": true, "sessionTargets": true, "exMedia": true, "recoverySessions": true, "gymNotes": true, "journalFolders": true, "dayForm": true, "activities": true,
}

// perKey are the settings stamped per key instead of whole (one plan day, one exercise's notes).
var perKey = map[string]bool{"week": true, "dayPlan": true, "exNotes": true, "barWeights": true, "exAliases": true, "exShownName": true, "programmes": true, "modules": true}

var entryMeta = map[string]bool{"id": true, "_ts": true, "_f": true, "_u": true}

var entryLists = []string{"routines", "customEx", "equipProfiles", "gymCards", "workouts"}

// ORDER_KEY is the order of the routines, a choice of its own.
const ORDER_KEY = "routineOrder"

// capStamps keeps the DELETED_MAX most recent stamps of one field; the oldest go first.
func capStamps(m core.Obj) core.Obj {
	if len(m) <= DELETED_MAX {
		return m
	}
	ks := make([]string, 0, len(m))
	for k := range m {
		ks = append(ks, k)
	}
	sort.SliceStable(ks, func(i, j int) bool {
		a, b := math.Abs(num(m[ks[i]])), math.Abs(num(m[ks[j]]))
		if math.IsNaN(a) || math.IsNaN(b) {
			return false
		}
		return a < b
	})
	for _, k := range ks[:len(ks)-DELETED_MAX] {
		delete(m, k)
	}
	return m
}

// laterDel is whether removal record v replaces cur: the later stamp, and on a tie the add-back.
func laterDel(v, curv any) bool {
	x, y := numOr0(v), numOr0(curv)
	return math.Abs(x) > math.Abs(y) || (math.Abs(x) == math.Abs(y) && x < y)
}

// MergeDeletions joins both records of removals: per entry, the later stamp. Null when neither
// has one.
func MergeDeletions(a, b any) core.Obj {
	out := core.Obj{}
	for f := range DEL_LISTS {
		x, y := asMap(field(a, f)), asMap(field(b, f))
		m := core.Obj{}
		for k, v := range x {
			m[k] = v
		}
		// On equal stamps the add-back (negative) wins, whichever copy is first.
		for k, v := range y {
			if cur, ok := m[k]; !ok || laterDel(v, cur) {
				m[k] = v
			}
		}
		if len(m) > 0 {
			out[f] = capStamps(m)
		}
	}
	if len(out) > 0 {
		return out
	}
	return nil
}

// MergeEdits joins both records of edits: per key, the later stamp.
func MergeEdits(a, b any) core.Obj {
	x, y := asMap(a), asMap(b)
	out := core.Obj{}
	for k, v := range x {
		out[k] = v
	}
	for k, v := range y {
		if !(numOr0(out[k]) >= numOr0(v)) {
			out[k] = v
		}
	}
	if len(out) > 0 {
		return out
	}
	return nil
}

// HighestStamp is the latest stamp a copy carries.
func HighestStamp(S any) float64 {
	m := 0.0
	see := func(v any) {
		if n := math.Abs(numOr0(v)); n > m {
			m = n
		}
	}
	if !isMap(S) {
		return 0
	}
	s := S.(core.Obj)
	see(s["_ts"])
	see(field(field(s, "unitSet"), "at"))
	see(s["resetAt"])
	if ed, ok := s["edited"].(core.Obj); ok {
		for _, v := range ed {
			see(v)
		}
	}
	if del, ok := s["deleted"].(core.Obj); ok {
		for _, f := range del {
			if fm, ok := f.(core.Obj); ok {
				for _, v := range fm {
					see(v)
				}
			}
		}
	}
	for _, f := range entryLists {
		for _, x := range list(s[f]) {
			xm, ok := x.(core.Obj)
			if !ok {
				continue
			}
			see(xm["_ts"])
			if fm, ok := xm["_f"].(core.Obj); ok {
				for _, v := range fm {
					see(v)
				}
			}
		}
	}
	for _, f := range STAMPED_MAPS {
		if fm, ok := s[f].(core.Obj); ok {
			for _, v := range fm {
				if vm, ok := v.(core.Obj); ok {
					see(vm["_ts"])
				}
			}
		}
	}
	return m
}

// StampEntry stamps x, the new version of an entry whose previous version is old, as edited at
// now: its `_ts`, and in `_f` every field that differs from old. A new entry gets its `_ts` only.
// Mutates and returns x.
func StampEntry(old, x any, now float64) any {
	if !isMap(x) {
		return x
	}
	xm := x.(core.Obj)
	xm["_ts"] = now
	if !isMap(old) {
		return x
	}
	om := old.(core.Obj)
	f := core.Obj{}
	if of, ok := om["_f"].(core.Obj); ok {
		for k, v := range of {
			f[k] = v
		}
	}
	for _, k := range unionKeys(om, xm) {
		if entryMeta[k] {
			continue
		}
		_, inOld := om[k]
		_, inX := xm[k]
		if inOld != inX || !sameJSON(field(om, k), field(xm, k)) {
			f[k] = now
		}
	}
	if len(f) > 0 {
		xm["_f"] = f
	} else {
		delete(xm, "_f")
	}
	if u := settleMarks(xm["_u"], f, now); u != nil {
		xm["_u"] = u
	} else {
		delete(xm, "_u")
	}
	return x
}

// settleMarks is an Undo's markers: completed with this edit's stamp, or dropped once their field
// moved on.
func settleMarks(marks any, stamps core.Obj, now float64) core.Obj {
	mm, ok := marks.(core.Obj)
	if !ok {
		return nil
	}
	out := core.Obj{}
	for k, m := range mm {
		arr, ok := m.(core.Arr)
		if !ok {
			continue
		}
		at := numOr0(stamps[k])
		if len(arr) == 2 && at == now {
			out[k] = core.Arr{numOr0(arr[0]), numOr0(arr[1]), now}
		} else if len(arr) == 3 && at > 0 && num(arr[2]) == at {
			out[k] = arr
		}
	}
	if len(out) > 0 {
		return out
	}
	return nil
}

// withStampsZero is `{ ...a, _ts: 0, _f: 0, _u: 0 }`.
func withStampsZero(a core.Obj) core.Obj {
	out := core.Obj{}
	for k, v := range a {
		out[k] = v
	}
	out["_ts"] = float64(0)
	out["_f"] = float64(0)
	out["_u"] = float64(0)
	return out
}

func sameEntry(a, b any) bool {
	return sameJSON(withStampsZero(asMap(a)), withStampsZero(asMap(b)))
}

// valueHash is a short hash of a field's value, as `_prior` keeps it.
func valueHash(v any) string {
	str := "u"
	if !isUndef(v) {
		str = jsJSON(v)
	}
	return shortHash(str)
}

// fingerprint is the writer's record of edits as sent, short enough for `_unstamped`.
func fingerprint(sent any) string {
	if !isMap(sent) {
		return "none"
	}
	m := sent.(core.Obj)
	ks := make([]string, 0, len(m))
	for k := range m {
		ks = append(ks, k)
	}
	sort.Strings(ks)
	pairs := make(core.Arr, 0, len(ks))
	for _, k := range ks {
		pairs = append(pairs, core.Arr{k, m[k]})
	}
	str := jsJSON(pairs)
	a, b := uint32(0x811c9dc5), uint32(5381)
	for _, c := range utf16Units(str) {
		a = (a ^ c) * 0x01000193
		b = b*33 + c
	}
	return strconv.Itoa(utf16Len(str)) + "." + base36(a) + "." + base36(b)
}

// ownStamp is whether m[k] is a stamp the server gave this same writer's previous push.
func ownStamp(m any, k string, v any) bool {
	mm, ok := m.(core.Obj)
	if !ok {
		return false
	}
	return numOr0(mm[k]) > 0 && num(mm[k]) == num(v)
}

// ownRecord is what the server stamped for the last push of a writer that does not stamp (the
// `_unstamped` note on the stored document). An older app takes the revision it is told for its
// own push and reads the profile again only once that moves, so the stamps given to its change
// never reach it and its next push still carries the record from before.
func ownRecord(next core.Obj, now float64, own any, fp any) core.Obj {
	ed := core.Obj{}
	f := core.Obj{}
	if nextEd, ok := next["edited"].(core.Obj); ok {
		for k, v := range nextEd {
			if num(v) == now || ownStamp(field(own, "ed"), k, v) {
				ed[k] = num(v)
			}
		}
	}
	for _, l := range entryLists {
		for _, xv := range list(next[l]) {
			x, ok := xv.(core.Obj)
			if !ok {
				continue
			}
			id, has := x["id"]
			if !has || id == nil {
				continue
			}
			xf, ok := x["_f"].(core.Obj)
			if !ok {
				continue
			}
			key := l + "|" + jsStr(id)
			m := core.Obj{}
			for k, v := range xf {
				if num(v) == now || ownStamp(field(field(own, "f"), key), k, v) {
					m[k] = num(v)
				}
			}
			if len(m) > 0 {
				f[key] = m
			}
		}
	}
	if len(ed) == 0 && len(f) == 0 {
		return nil
	}
	out := core.Obj{}
	if !isUndef(fp) {
		out["fp"] = fp
	}
	if len(ed) > 0 {
		out["ed"] = ed
	}
	if len(f) > 0 {
		out["f"] = f
	}
	return out
}

// OrderMoved is whether two lists hold the routines both have in a different order (added or
// removed ones aside).
func OrderMoved(a, b any) bool {
	ida, idb := routineIDs(a), routineIDs(b)
	inA, inB := map[string]bool{}, map[string]bool{}
	for _, id := range ida {
		inA[idKey(id)] = true
	}
	for _, id := range idb {
		inB[idKey(id)] = true
	}
	var fa, fb core.Arr
	for _, id := range ida {
		if inB[idKey(id)] {
			fa = append(fa, id)
		}
	}
	for _, id := range idb {
		if inA[idKey(id)] {
			fb = append(fb, id)
		}
	}
	return jsJSON(fa) != jsJSON(fb)
}

func routineIDs(v any) []any {
	var out []any
	for _, r := range list(v) {
		if id := field(r, "id"); !isUndef(id) && id != nil {
			out = append(out, id)
		}
	}
	return out
}

// inOrderOf is xs with the routines order also has in its order, each other one after its
// nearest earlier neighbour in xs.
func inOrderOf(order, xs any) core.Arr {
	by := map[string]any{}
	for _, x := range list(xs) {
		if id := field(x, "id"); !isUndef(id) && id != nil {
			by[idKey(id)] = x
		}
	}
	out := core.Arr{}
	at := map[string]bool{}
	for _, x := range list(order) {
		id := field(x, "id")
		if isUndef(id) || id == nil {
			continue
		}
		if v, ok := by[idKey(id)]; ok {
			out = append(out, v)
			at[idKey(id)] = true
		}
	}
	var prev any = nil
	for _, x := range list(xs) {
		id := field(x, "id")
		if isUndef(id) || id == nil {
			out = append(out, x)
			continue
		}
		if !at[idKey(id)] {
			i := -1
			if prev != nil {
				for j, y := range out {
					if strictEq(field(y, "id"), prev) {
						i = j
						break
					}
				}
			}
			out = append(out[:i+1], append(core.Arr{x}, out[i+1:]...)...)
			at[idKey(id)] = true
		}
		prev = id
	}
	return out
}

// shortHash is valueHash's `length.hash`, over a value's JSON.
func shortHash(s string) string {
	return strconv.Itoa(utf16Len(s)) + "." + base36(hashFNV(s))
}
