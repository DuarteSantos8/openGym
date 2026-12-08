package coachvalidate

// Shared helpers for the port of api/coach/core/validate.js and ask-actions.js: the JavaScript
// type checks the validators lean on, and the id rules catalogue ids pass through.

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode"

	"app/coachlib"
	"app/core"
)

// undef stands in for JavaScript's undefined: a field that is not there at all. A decoded JSON
// null is a separate value and prints as "null", as a template literal does.
type undefT struct{}

var undef = undefT{}

// get is o[k] with the "absent" and "null" cases kept apart.
func get(o core.Obj, k string) any {
	if v, ok := o[k]; ok {
		return v
	}
	return undef
}

// jsStr is `String(v == null ? ” : v)`, which is what clampStr and cut build on.
func jsStr(v any) string {
	switch x := v.(type) {
	case nil, undefT:
		return ""
	case string:
		return x
	case bool:
		if x {
			return "true"
		}
		return "false"
	case float64:
		return core.JSNumber(x)
	}
	return "[object Object]"
}

// jsText is a template literal's `${v}`.
func jsText(v any) string {
	switch x := v.(type) {
	case undefT:
		return "undefined"
	case nil:
		return "null"
	case string:
		return x
	case bool:
		if x {
			return "true"
		}
		return "false"
	case float64:
		return core.JSNumber(x)
	case core.Arr:
		parts := make([]string, len(x))
		for i, e := range x {
			if _, gone := e.(undefT); gone || e == nil {
				continue
			}
			parts[i] = jsText(e)
		}
		return strings.Join(parts, ",")
	}
	return "[object Object]"
}

// jsJSON is JSON.stringify(v): undefined stays the word undefined, which is then what a template
// literal prints.
func jsJSON(v any) string {
	if _, gone := v.(undefT); gone {
		return "undefined"
	}
	b, err := core.Marshal(v)
	if err != nil {
		return "undefined"
	}
	return string(b)
}

// trimJS is String.prototype.trim / trimEnd's whitespace: WhiteSpace and LineTerminators.
func trimJS(s string, end bool) string {
	cut := func(r rune) bool { return unicode.IsSpace(r) || r == 0xFEFF }
	if end {
		return strings.TrimRightFunc(s, cut)
	}
	return strings.TrimFunc(s, cut)
}

// isStr is isStr: a string with something in it.
func isStr(v any) bool {
	s, ok := v.(string)
	return ok && trimJS(s, false) != ""
}

// isNum is isNum: a finite number.
func isNum(v any) bool {
	n, ok := v.(float64)
	return ok && !math.IsInf(n, 0) && !math.IsNaN(n)
}

// isInt is isInt: a whole number inside a range.
func isInt(v any, lo, hi float64) bool {
	n, ok := v.(float64)
	return ok && n == math.Trunc(n) && n >= lo && n <= hi
}

// clampStr is clampStr: the plain cut ids and names keep.
func clampStr(v any, n int) string { return jsSlice(jsStr(v), n) }

// clampText is clampText: cut at the last sentence (failing that, word) boundary and marked with
// an ellipsis, so nobody reads a coach's text that stops mid-word.
//
// shortcut: the boundary search counts runes, so it is exact for BMP text (every language the app
// ships); prose built from astral characters could cut one code unit differently.
func clampText(v any, n int) string {
	s := jsStr(v)
	if jsLen(s) <= n {
		return s
	}
	rs := []rune(jsSlice(s, n-1))
	sentence := -1
	for i, r := range rs {
		if r == '\n' {
			sentence = i
			continue
		}
		if (r == '.' || r == '!' || r == '?') && i+1 < len(rs) && rs[i+1] == ' ' {
			sentence = i
		}
	}
	if float64(sentence) > float64(n)*0.6 {
		return trimJS(string(rs[:sentence+1]), true)
	}
	space := -1
	for i, r := range rs {
		if r == ' ' {
			space = i
		}
	}
	if float64(space) > float64(n)*0.6 {
		rs = rs[:space]
	}
	return trimJS(string(rs), true) + "…"
}

// cut is ask-actions.js's cut: trimmed first, then capped.
func cut(v any, n int) string { return jsSlice(trimJS(jsStr(v), false), n) }

// firstTruthy is `a || b || c`: the first truthy value, or the last one when none is.
func firstTruthy(vs ...any) any {
	for _, v := range vs {
		if jsTruthy(v) {
			return v
		}
	}
	if len(vs) > 0 {
		return vs[len(vs)-1]
	}
	return undef
}

// objOf is `x || {}` where only an object counts, and a missing key reads as an empty object.
func objOf(v any) core.Obj {
	if o, ok := v.(core.Obj); ok {
		return o
	}
	return core.Obj{}
}

// asObject is `!!x && typeof x === 'object'`. An array passes in JS, so it passes here too and
// reads as an object with no keys.
func asObject(v any) (core.Obj, bool) {
	switch x := v.(type) {
	case core.Obj:
		return x, true
	case core.Arr:
		return core.Obj{}, true
	}
	return nil, false
}

// arrOf is `Array.isArray(v) ? v : []`.
func arrOf(v any) core.Arr {
	if a, ok := v.(core.Arr); ok {
		return a
	}
	return nil
}

// eqVal is `a === b` for the values a change or a plan carries.
func eqVal(a, b any) bool {
	_, aGone := a.(undefT)
	_, bGone := b.(undefT)
	if aGone || bGone {
		return aGone && bGone
	}
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	switch x := a.(type) {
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

// intOf is a whole number as an int, for the values already checked with isInt.
func intOf(v any) int { n, _ := v.(float64); return int(n) }

var numericID = regexp.MustCompile(`^\d{1,5}$`)

func isWholeNumber(v any) bool {
	n, ok := v.(float64)
	return ok && n == math.Trunc(n)
}

// asLibraryID is asLibraryId: catalogue ids are zero-padded strings, and a model that met "0024"
// routinely sends 24 or "24". Those read as the padded id they mean; anything else is judged
// exactly as it arrived.
func asLibraryID(v any) any {
	if isWholeNumber(v) && v.(float64) >= 0 {
		v = core.JSNumber(v.(float64))
	}
	if s, ok := v.(string); ok && numericID.MatchString(s) && len(s) < 4 {
		return strings.Repeat("0", 4-len(s)) + s
	}
	return v
}

// resolveExID is resolveExId: an id that already resolves as sent keeps its identity, so a custom
// exercise someone really did call "24" is never rewritten to "0024".
func resolveExID(id any, has func(string) bool) any {
	if s, ok := id.(string); ok && has(s) {
		return s
	}
	return asLibraryID(id)
}

// libHasAny is libraryHas for a value that may not be a string.
func libHasAny(v any) bool {
	s, ok := v.(string)
	return ok && coachlib.LibraryHas(s)
}

// libNameOf is nameOf: the catalogue's name, else the custom exercise's own name from the slice
// the model was shown, else null.
func libNameOf(id string, ctx *Ctx) any {
	if n := coachlib.LibraryName(id); n != "" {
		return n
	}
	if ctx != nil {
		if n := ctx.CustomNames[id]; n != "" {
			return n
		}
	}
	return nil
}

// jsTruthy is JavaScript truthiness for a value that may be the undefined marker, which
// core.Truthy does not know about.
func jsTruthy(v any) bool {
	if _, gone := v.(undefT); gone {
		return false
	}
	return core.Truthy(v)
}

// isNil is `v == null`: absent or null.
func isNil(v any) bool {
	if _, gone := v.(undefT); gone {
		return true
	}
	return v == nil
}

// setOf turns a list into the Set membership the JS uses.
func setOf(list []string) map[string]bool {
	m := make(map[string]bool, len(list))
	for _, s := range list {
		m[s] = true
	}
	return m
}

func containsStr(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// jsNumberKey is the property key a number becomes: `plan.week[2]` is week["2"].
func jsNumberKey(v any) string {
	switch x := v.(type) {
	case float64:
		return core.JSNumber(x)
	case string:
		return x
	}
	return jsText(v)
}

var (
	equipmentOnce sync.Once
	equipmentSet  map[string]bool
)

// CustomEquipment is customEquipment: every kind of equipment the catalogue names, plus the few
// the app's own add-exercise form offers.
func CustomEquipment() map[string]bool {
	equipmentOnce.Do(func() {
		m := map[string]bool{}
		for i := range coachlib.Library {
			if eq := coachlib.Library[i].EQ; eq != "" {
				m[eq] = true
			}
		}
		for _, eq := range []string{"clubbell", "macebell", "bench", "adjustable bench", "pull-up bar"} {
			m[eq] = true
		}
		equipmentSet = m
	})
	return equipmentSet
}

// atoi is strconv.Itoa for the index arithmetic the messages print.
func atoi(n int) string { return strconv.Itoa(n) }

// orderedKeys is the order Object.entries walks a decoder's object: array-index keys first, in
// numeric order, then the rest. The insertion order of the non-numeric keys is lost by the decoder,
// so they come out sorted, which is deterministic and matches for the weekday-keyed maps here.
func orderedKeys(o core.Obj) []string {
	keys := make([]string, 0, len(o))
	for k := range o {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		ai, aOK := arrayIndex(keys[i])
		bi, bOK := arrayIndex(keys[j])
		if aOK != bOK {
			return aOK
		}
		if aOK {
			return ai < bi
		}
		return keys[i] < keys[j]
	})
	return keys
}

// arrayIndex is the property name JavaScript orders numerically: "0" or a decimal with no leading
// zero, below 2^32-1.
func arrayIndex(k string) (float64, bool) {
	if k == "" || (len(k) > 1 && k[0] == '0') {
		return 0, false
	}
	for i := 0; i < len(k); i++ {
		if k[i] < '0' || k[i] > '9' {
			return 0, false
		}
	}
	n, err := strconv.ParseFloat(k, 64)
	if err != nil || n > 4294967294 {
		return 0, false
	}
	return n, true
}

// jsNumber is the unary plus (`+d`) the week keys go through.
func jsNumber(s string) float64 {
	t := trimJS(s, false)
	if t == "" {
		return 0
	}
	if len(t) > 2 && t[0] == '0' {
		var base int
		switch t[1] {
		case 'x', 'X':
			base = 16
		case 'o', 'O':
			base = 8
		case 'b', 'B':
			base = 2
		}
		if base != 0 {
			if n, err := strconv.ParseInt(t[2:], base, 64); err == nil {
				return float64(n)
			}
			return math.NaN()
		}
	}
	n, err := strconv.ParseFloat(t, 64)
	if err != nil {
		return math.NaN()
	}
	return n
}

// jsLen and jsSlice are String.prototype.length and slice(0, n), in UTF-16 units.
var jsLen, jsSlice = core.JSLen, core.JSSlice
