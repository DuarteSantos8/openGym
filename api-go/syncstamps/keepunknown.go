package syncstamps

import "app/core"

// Step 0, for a writer that does not stamp: what it left out because it does not know it comes
// back from the stored copy. An app from before a field existed rebuilds what it edits from the
// fields it knows: v1.3.9's exercise sheet saved a routine's exercise as sets, reps and weight, and
// the pyramid built on an updated phone (pyramid, pyramidRest) was gone on every device.
//
// What such a writer can drop on purpose is what it knows: v139Drops lists, per place, every key
// v1.3.9 (the last app that does not stamp) removes or rebuilds itself. A missing key there is a
// removal and goes through; any other missing key is one it never knew and is put back. A key put
// back that it had in fact cleared is one tap to clear again; a dropped one was lost. API planners
// send back what they read, so for them this changes nothing.
var v139Drops = map[string]map[string]bool{
	"state":                 {"showRir": true},
	"routines":              {"excludeFromProgression": true},
	"routines.ex":           {"id": true, "sg": true, "sets": true, "min": true, "speed": true, "mode": true, "sec": true, "weight": true, "bodyweight": true, "prog": true, "inc": true, "deloadFactor": true, "note": true, "warmupSets": true, "restSec": true, "reps": true, "side": true, "repsMin": true, "repsMax": true, "intensifier": true},
	"customEx":              {"media": true, "url": true},
	"equipProfiles":         {},
	"gymCards":              {},
	"workouts":              {"media": true, "note": true, "name": true, "bw": true, "prs": true, "vol": true, "routineIds": true},
	"workouts.entries":      {"sg": true, "note": true, "notePin": true, "noProg": true, "topW": true},
	"workouts.entries.sets": {"w": true, "r": true, "sec": true, "min": true, "km": true, "dist": true, "speed": true, "rir": true, "rpe": true, "planSec": true, "note": true, "done": true, "weightOrigin": true, "at": true, "sides": true, "type": true, "drops": true, "clusters": true, "warmup": true},
}

// nested are the lists inside an entry that are walked too.
var nested = map[string][]string{
	"routines":         {"ex"},
	"workouts":         {"entries"},
	"workouts.entries": {"sets"},
}

// notKept is server bookkeeping and the records merged on their own: never put back.
var notKept = map[string]bool{"_rev": true, "_wid": true, "_wids": true, "_unstamped": true, "_prior": true, "active": true, "resetAt": true, "resetIds": true, "deleted": true, "edited": true}

// KeepUnknown puts back into next every key of cur it lacks and the writer cannot have dropped on
// purpose. Mutates and returns next.
func KeepUnknown(cur, next core.Obj) core.Obj {
	if !isMap(cur) || !isMap(next) {
		return next
	}
	keepKeys(cur, next, "state")
	for _, f := range entryLists {
		ca, na := cur[f], next[f]
		if !isArr(ca) || !isArr(na) {
			continue
		}
		before := map[string]core.Obj{}
		for _, x := range list(ca) {
			if m, ok := x.(core.Obj); ok {
				if id := m["id"]; id != nil {
					before[idKey(id)] = m
				}
			}
		}
		for _, x := range list(na) {
			m, ok := x.(core.Obj)
			if !ok {
				continue
			}
			if id := m["id"]; id != nil {
				if old, ok := before[idKey(id)]; ok {
					keepKeys(old, m, f)
				}
			}
		}
	}
	return next
}

// keepKeys is x with every key of old it lacks and the writer cannot have dropped on purpose.
func keepKeys(old, x core.Obj, place string) {
	if !isMap(old) || !isMap(x) {
		return
	}
	drops := v139Drops[place]
	for k := range old {
		if _, inX := x[k]; inX || drops[k] || entryMeta[k] || (place == "state" && notKept[k]) {
			continue
		}
		x[k] = cloneVal(old[k])
	}
	for _, f := range nested[place] {
		a, b := old[f], x[f]
		if !isArr(a) || !isArr(b) {
			continue
		}
		for _, pair := range pairItems(list(a), list(b)) {
			keepKeys(asMap(pair[0]), asMap(pair[1]), place+"."+f)
		}
	}
}

// pairItems says which item of a each item of b is: by id when every id is there and once per
// list; with ids that repeat, along the longest run of ids both lists share in order; without ids
// (the sets of an exercise), by position only when the lists are as long as each other.
func pairItems(a, b core.Arr) [][2]any {
	ia := make([]any, len(a))
	ib := make([]any, len(b))
	for i, x := range a {
		if isMap(x) {
			ia[i] = field(x, "id")
		} else {
			ia[i] = undef
		}
	}
	for i, x := range b {
		if isMap(x) {
			ib[i] = field(x, "id")
		} else {
			ib[i] = undef
		}
	}
	unique := func(xs []any) bool {
		seen := map[string]bool{}
		for _, k := range xs {
			if isUndef(k) || k == nil {
				return false
			}
			seen[idKey(k)] = true
		}
		return len(seen) == len(xs)
	}
	if unique(ia) && unique(ib) {
		by := map[string]any{}
		for i, x := range a {
			by[idKey(ia[i])] = x
		}
		out := [][2]any{}
		for i, x := range b {
			if v, ok := by[idKey(ib[i])]; ok {
				out = append(out, [2]any{v, x})
			}
		}
		return out
	}
	allIDs := func(xs []any) bool {
		for _, k := range xs {
			if isUndef(k) || k == nil {
				return false
			}
		}
		return true
	}
	if allIDs(ia) && allIDs(ib) && len(a)*len(b) <= 40000 {
		L := make([][]int, len(a)+1)
		for i := range L {
			L[i] = make([]int, len(b)+1)
		}
		for i := len(a) - 1; i >= 0; i-- {
			for j := len(b) - 1; j >= 0; j-- {
				if sameJSON(ia[i], ib[j]) {
					L[i][j] = L[i+1][j+1] + 1
				} else if L[i+1][j] >= L[i][j+1] {
					L[i][j] = L[i+1][j]
				} else {
					L[i][j] = L[i][j+1]
				}
			}
		}
		out := [][2]any{}
		for i, j := 0, 0; i < len(a) && j < len(b); {
			if sameJSON(ia[i], ib[j]) {
				out = append(out, [2]any{a[i], b[j]})
				i++
				j++
			} else if L[i+1][j] >= L[i][j+1] {
				i++
			} else {
				j++
			}
		}
		return out
	}
	if len(a) != len(b) {
		return nil
	}
	for i := range ia {
		if !strictEq(ia[i], ib[i]) {
			return nil
		}
	}
	out := make([][2]any, len(b))
	for i := range b {
		out[i] = [2]any{a[i], b[i]}
	}
	return out
}
