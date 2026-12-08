// Fingerprint of the plan a proposal was computed against (FR-32). Takes the output of
// canonicalPlan, so both runtimes hash the same normalised shape; the client mirrors this function
// exactly. A mismatch therefore means the plan genuinely moved, not that two implementations
// disagree about key order or about what "no weight" looks like.
//
// The field list must stay in step with canonicalPlan: when that learned repsMax, bodyweight and
// side, this kept hashing the pre-1.2.4 list, so a plan whose rep ceiling had been raised by hand
// fingerprinted as untouched.
package coachkit

import (
	"fmt"
	"sort"
	"unicode/utf16"

	"app/core"
)

// planFields are the exercise fields in the hashed order.
var planFields = []string{
	"id", "mode", "sets", "reps", "sec", "min", "speed", "weight", "prog", "inc",
	"repsMin", "repsMax", "bodyweight", "side", "sg",
}

// HashPlan is the fingerprint stored beside a proposal. It must equal hashPlan() in
// api/coach/core/plan-hash.js for the same plan, to the byte: the client compares them.
func HashPlan(plan core.Obj) string { return fnvLike(planCanon(plan)) }

// planCanon is the string hashPlan hashes: the fields it says matter, and nothing else.
func planCanon(plan core.Obj) string {
	routines := core.Arr{}
	for _, x := range core.List(plan, "routines") {
		r := asObj(x)
		ex := core.Arr{}
		for _, e := range core.List(r, "ex") {
			exercise := asObj(e)
			parts := make(core.Arr, len(planFields))
			for i, k := range planFields {
				parts[i] = exercise[k]
			}
			ex = append(ex, joinParts(parts, ":"))
		}
		routines = append(routines, core.Arr{r["id"], r["name"], r["prog"], ex})
	}
	week := core.Sub(plan, "week")
	keys := make([]string, 0, len(week))
	for k := range week {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	days := core.Arr{}
	for _, k := range keys {
		days = append(days, k+"="+joinParts(dayParts(week[k]), "+"))
	}
	canon, err := core.Marshal(core.Obj{"routines": routines, "week": days})
	if err != nil {
		return ""
	}
	return string(canon)
}

// dayParts is [].concat(v): one routine id, or the list a combined day holds.
func dayParts(v any) core.Arr {
	if a, ok := v.(core.Arr); ok {
		return a
	}
	return core.Arr{v}
}

// joinParts is Array.prototype.join(sep).
func joinParts(a core.Arr, sep string) string {
	out := ""
	for i, v := range a {
		if i > 0 {
			out += sep
		}
		out += joinPart(v)
	}
	return out
}

// joinPart is one array element as Array.prototype.join prints it: null and undefined are empty.
// The exercise field list is joined with ':', the day list with '+'.
func joinPart(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case float64:
		return core.JSNumber(x)
	case bool:
		if x {
			return "true"
		}
		return "false"
	}
	return fmt.Sprint(v)
}

// fnvLike is the two multiply-xor lanes in plan-hash.js, over the string's UTF-16 code units as
// JavaScript's charCodeAt reads them.
func fnvLike(s string) string {
	h1, h2 := uint32(0x811c9dc5), uint32(0x01000193)
	for i, c := range utf16.Encode([]rune(s)) {
		c32 := uint32(c)
		h1 = uint32(int32(h1)^int32(c32)) * 0x01000193
		h2 = uint32(int32(h2)^int32(uint32(int32(c32)<<3)|uint32(i&7))) * 0x85ebca6b
	}
	return fmt.Sprintf("%08x%08x", h1, h2)
}
