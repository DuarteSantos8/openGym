package core

import (
	"bytes"
	"encoding/json"
	"math"
	"strconv"
	"strings"
)

// Obj and Arr are decoded JSON, as Node holds it. Numbers are float64.
type (
	Obj = map[string]any
	Arr = []any
)

// Marshal encodes like JSON.stringify: no HTML escaping, no trailing newline.
func Marshal(v any) ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(b.Bytes(), []byte("\n")), nil
}

// MarshalIndent is JSON.stringify(v, null, 2).
func MarshalIndent(v any) ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(b.Bytes(), []byte("\n")), nil
}

// Unmarshal decodes into v (any → Obj/Arr/float64/string/bool/nil).
func Unmarshal(data []byte, v any) error { return json.Unmarshal(data, v) }

// Clone is JSON.parse(JSON.stringify(v)).
func Clone[T any](v T) T {
	var out T
	b, err := json.Marshal(v)
	if err != nil {
		return out
	}
	_ = json.Unmarshal(b, &out)
	return out
}

// IsRecord is `!!x && typeof x === 'object' && !Array.isArray(x)`.
func IsRecord(x any) bool { _, ok := x.(Obj); return ok }

// Records is every object entry of a stored list (server.js `records`).
func Records(v any) []Obj {
	a, _ := v.(Arr)
	out := make([]Obj, 0, len(a))
	for _, x := range a {
		if o, ok := x.(Obj); ok {
			out = append(out, o)
		}
	}
	return out
}

// Str is o[k] when it is a string, else "".
func Str(o Obj, k string) string { s, _ := o[k].(string); return s }

// Num is o[k] when it is a number, else 0.
func Num(o Obj, k string) float64 { n, _ := o[k].(float64); return n }

// Bool is o[k] === true.
func Bool(o Obj, k string) bool { b, _ := o[k].(bool); return b }

// Sub is o[k] when it is an object, else nil.
func Sub(o Obj, k string) Obj { s, _ := o[k].(Obj); return s }

// List is o[k] when it is an array, else nil.
func List(o Obj, k string) Arr { a, _ := o[k].(Arr); return a }

// Truthy is JavaScript truthiness of a decoded JSON value.
func Truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case float64:
		return x != 0 && !math.IsNaN(x)
	case string:
		return x != ""
	case Obj:
		return x != nil // a missing object (Sub, Records) is undefined; an empty one is truthy, as in JS
	case Arr:
		return x != nil
	default:
		return true
	}
}

// Text is server.js `text`: a caller-supplied field meant to be text. A string as is, a number as
// JavaScript prints it, anything else "".
func Text(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		return JSNumber(x)
	}
	return ""
}

// JSNumber prints a number the way JavaScript's String(n) does for the values JSON carries.
func JSNumber(n float64) string {
	if n == 0 {
		return "0" // String(-0) is "0" too
	}
	if a := math.Abs(n); a >= 1e-6 && a < 1e21 {
		return strconv.FormatFloat(n, 'f', -1, 64)
	}
	mant, exp, _ := strings.Cut(strconv.FormatFloat(n, 'e', -1, 64), "e") // Go writes e-07, JS e-7
	return mant + "e" + exp[:1] + strings.TrimLeft(exp[1:], "0")
}

// JSLen is String.prototype.length: UTF-16 code units, which is what the JS caps count.
func JSLen(s string) int {
	n := 0
	for _, r := range s {
		if n++; r > 0xFFFF {
			n++
		}
	}
	return n
}

// JSSlice is String.prototype.slice(0, n): n UTF-16 code units. An astral character that would be
// cut in half is dropped whole instead of becoming a lone surrogate.
func JSSlice(s string, n int) string {
	units := 0
	for i, r := range s {
		if units++; r > 0xFFFF {
			units++
		}
		if units > n {
			return s[:i]
		}
	}
	return s
}
