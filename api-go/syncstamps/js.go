package syncstamps

// The JavaScript the source leans on: JSON.stringify equality, Number(), String(),
// Number.isFinite, typeof checks and Map/Set keys. Documents are decoded JSON, so values are
// core.Obj, core.Arr, float64, string, bool and nil; `undef` stands for a key that is not there
// (JavaScript's undefined), which is not the same as a null.

import (
	"encoding/json"
	"math"
	"strconv"
	"strings"

	"app/core"
)

type undefT struct{}

var undef = undefT{}

func isUndef(v any) bool { _, ok := v.(undefT); return ok }

// field is `x?.k` for decoded JSON: undefined when x is not an object or lacks k.
func field(x any, k string) any {
	m, ok := x.(core.Obj)
	if !ok {
		return undef
	}
	if v, ok := m[k]; ok {
		return v
	}
	return undef
}

// isMap is `!!v && typeof v === 'object' && !Array.isArray(v)`.
func isMap(v any) bool { _, ok := v.(core.Obj); return ok }

// asMap is `isMap(v) ? v : {}` (a fresh object only when v is not one).
func asMap(v any) core.Obj {
	if m, ok := v.(core.Obj); ok {
		return m
	}
	return core.Obj{}
}

// jsonNum is a value JavaScript holds as a number. Decoded JSON is always float64; Go-built
// documents may hold an int, which counts as the same number.
func jsonNum(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case int:
		return float64(x), true
	case int64:
		return float64(x), true
	case json.Number:
		f, err := x.Float64()
		return f, err == nil
	}
	return 0, false
}

// sameJSON is `JSON.stringify(a) === JSON.stringify(b)` for decoded JSON. Object key order is not
// significant (the app never depends on it); array order is.
func sameJSON(a, b any) bool {
	if isUndef(a) || isUndef(b) {
		return isUndef(a) && isUndef(b)
	}
	if fa, ok := jsonNum(a); ok {
		fb, ok := jsonNum(b)
		return ok && fa == fb
	}
	switch x := a.(type) {
	case nil:
		return b == nil
	case bool:
		y, ok := b.(bool)
		return ok && x == y
	case string:
		y, ok := b.(string)
		return ok && x == y
	case core.Arr:
		y, ok := b.(core.Arr)
		if !ok || len(x) != len(y) {
			return false
		}
		for i := range x {
			if !sameJSON(x[i], y[i]) {
				return false
			}
		}
		return true
	case core.Obj:
		y, ok := b.(core.Obj)
		if !ok || len(x) != len(y) {
			return false
		}
		for k, v := range x {
			w, ok := y[k]
			if !ok || !sameJSON(v, w) {
				return false
			}
		}
		return true
	}
	return false
}

// strictEq is JavaScript's `===` for decoded JSON: objects and arrays compare by reference, which
// two separately decoded values never share.
func strictEq(a, b any) bool {
	if isUndef(a) || isUndef(b) {
		return isUndef(a) && isUndef(b)
	}
	if fa, ok := jsonNum(a); ok {
		fb, ok := jsonNum(b)
		return ok && fa == fb
	}
	switch x := a.(type) {
	case nil:
		return b == nil
	case bool:
		y, ok := b.(bool)
		return ok && x == y
	case string:
		y, ok := b.(string)
		return ok && x == y
	}
	return false
}

// cloneVal is JSON.parse(JSON.stringify(v)), with undefined staying undefined.
func cloneVal(v any) any {
	switch x := v.(type) {
	case core.Obj:
		return core.Clone(x)
	case core.Arr:
		return core.Clone(x)
	}
	return v
}

// jsStr is String(v) for decoded JSON.
func jsStr(v any) string {
	if isUndef(v) {
		return "undefined"
	}
	if f, ok := jsonNum(v); ok {
		return core.JSNumber(f)
	}
	switch x := v.(type) {
	case nil:
		return "null"
	case string:
		return x
	case bool:
		if x {
			return "true"
		}
		return "false"
	case core.Arr:
		parts := make([]string, len(x))
		for i, e := range x {
			if e == nil || isUndef(e) {
				continue
			}
			parts[i] = jsStr(e)
		}
		return strings.Join(parts, ",")
	}
	return "[object Object]"
}

// num is Number(v). NaN where JavaScript has NaN.
func num(v any) float64 {
	if f, ok := jsonNum(v); ok {
		return f
	}
	if isUndef(v) {
		return math.NaN()
	}
	switch x := v.(type) {
	case nil:
		return 0
	case bool:
		if x {
			return 1
		}
		return 0
	case string:
		return numStr(x)
	case core.Arr:
		switch len(x) {
		case 0:
			return 0
		case 1:
			return num(x[0])
		}
	}
	return math.NaN()
}

// numStr is Number(string).
func numStr(s string) float64 {
	t := strings.TrimSpace(s)
	if t == "" {
		return 0
	}
	body, neg := t, false
	if body[0] == '+' || body[0] == '-' {
		neg = body[0] == '-'
		body = body[1:]
	}
	if len(body) > 2 && body[0] == '0' && (body[1] == 'x' || body[1] == 'X') {
		if n, err := strconv.ParseUint(body[2:], 16, 64); err == nil {
			f := float64(n)
			if neg {
				f = -f
			}
			return f
		}
		return math.NaN()
	}
	if strings.Contains(t, "_") {
		return math.NaN()
	}
	if f, err := strconv.ParseFloat(t, 64); err == nil {
		return f
	}
	return math.NaN()
}

// numOr0 is `Number(v) || 0`.
func numOr0(v any) float64 {
	f := num(v)
	if f == 0 || math.IsNaN(f) {
		return 0
	}
	return f
}

// idKey is a Map/Set key: SameValueZero, so 1 and "1" differ and -0 is 0.
func idKey(v any) string {
	if isUndef(v) {
		return "\x00u"
	}
	if f, ok := jsonNum(v); ok {
		if f == 0 {
			f = 0
		}
		return "n" + core.JSNumber(f)
	}
	switch x := v.(type) {
	case nil:
		return "\x00z"
	case string:
		return "s" + x
	case bool:
		if x {
			return "\x00t"
		}
		return "\x00f"
	}
	return "j" + jsJSON(v)
}

// list is `Array.isArray(v) ? v : []`.
func list(v any) core.Arr {
	if a, ok := v.(core.Arr); ok {
		return a
	}
	return nil
}

// isArr is Array.isArray.
func isArr(v any) bool { _, ok := v.(core.Arr); return ok }

// unionKeys is `new Set([...Object.keys(a), ...Object.keys(b)])`.
func unionKeys(maps ...core.Obj) []string {
	seen := make(map[string]bool, len(maps)*8)
	out := make([]string, 0, 16)
	for _, m := range maps {
		for k := range m {
			if !seen[k] {
				seen[k] = true
				out = append(out, k)
			}
		}
	}
	return out
}

// jsJSON is JSON.stringify(v) with a stable key order (Go sorts map keys).
func jsJSON(v any) string {
	b, err := core.Marshal(v)
	if err != nil {
		return ""
	}
	return string(b)
}

// utf16Units is JavaScript's string.length unit: V8 indexes strings by UTF-16 code unit.
func utf16Units(s string) []uint32 {
	out := make([]uint32, 0, len(s))
	for _, r := range s {
		if r > 0xFFFF {
			r -= 0x10000
			out = append(out, uint32(0xD800+(r>>10)), uint32(0xDC00+(r&0x3FF)))
			continue
		}
		out = append(out, uint32(r))
	}
	return out
}

func utf16Len(s string) int { return len(utf16Units(s)) }

// hashFNV is the FNV-1a in fingerprint and valueHash (Math.imul, then >>> 0).
func hashFNV(s string) uint32 {
	a := uint32(0x811c9dc5)
	for _, c := range utf16Units(s) {
		a = (a ^ c) * 0x01000193
	}
	return a
}

func base36(n uint32) string { return strconv.FormatUint(uint64(n), 36) }
