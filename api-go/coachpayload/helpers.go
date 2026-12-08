// Package coachpayload is what the Coach is told about a person's training, and what it is never
// told (api/coach/core/payload.js, context.js, parse.js).
//
// The payload is built as an allowlist: every field is copied in by name, nothing is spread and
// nothing is passed through, so a field added to the state blob next year cannot ride along by
// accident. Excluded on purpose and permanently: the profile's display name and user id (an
// opaque handle stands in), passkey material, push subscriptions, invite data, theme settings and
// every other profile's everything.
package coachpayload

import (
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"app/core"
)

// jsSlice is String.prototype.slice(0, n) in UTF-16 code units. A character that would be cut in
// half is dropped whole instead of becoming a lone surrogate.

// jsText is String(v) for the JSON values a field can hold: an object reads "[object Object]",
// an array its elements joined by commas, as JavaScript prints them.
func jsText(v any) string {
	switch x := v.(type) {
	case nil:
		return "undefined"
	case string:
		return x
	case bool:
		if x {
			return "true"
		}
		return "false"
	case float64:
		return core.JSNumber(x)
	case core.Obj:
		return "[object Object]"
	case core.Arr:
		parts := make([]string, len(x))
		for i, e := range x {
			if e != nil {
				parts[i] = jsText(e)
			}
		}
		return strings.Join(parts, ",")
	}
	return "[object Object]"
}

// jsTrim is String.prototype.trim: Unicode whitespace, and the BOM, which unicode.IsSpace does
// not include.
func jsTrim(s string) string {
	return strings.TrimFunc(s, func(r rune) bool { return unicode.IsSpace(r) || r == 0xFEFF })
}

// jsRound is Math.round: half up, toward +Infinity, so -0.5 rounds to -0.
func jsRound(v float64) float64 { return math.Floor(v + 0.5) }

// coerceNum is the numeric coercion JavaScript applies in a comparison or subtraction.
func coerceNum(v any) float64 {
	if n, ok := jsNumber(v); ok {
		return n
	}
	return 0
}

// jsNumber is Number(v) for the values a field can hold, and whether it is finite.
func jsNumber(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, !math.IsNaN(x) && !math.IsInf(x, 0)
	case string:
		s := jsTrim(x)
		if s == "" {
			return 0, true // Number('') is 0
		}
		n, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return 0, false
		}
		return n, !math.IsNaN(n) && !math.IsInf(n, 0)
	}
	return 0, false
}

var (
	langTagRe  = regexp.MustCompile(`^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$`)
	numericRe  = regexp.MustCompile(`^-?\d{1,9}(\.\d{1,6})?$`)
	dayRe      = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)
	oneDigitRe = regexp.MustCompile(`^\d$`)
)

// text is the module's `text`: a string cut to n, anything else empty.
func text(v any, n int) string {
	if s, ok := v.(string); ok {
		return jsSlice(s, n)
	}
	return ""
}

// word is the module's `word`: a non-empty string cut to n, else null.
func word(v any, n int) any {
	if s, ok := v.(string); ok && s != "" {
		return jsSlice(s, n)
	}
	return nil
}

// LangTag is langTag: a language tag's shape ('de', 'pt-BR', 'zh_Hant'), or "" where the JS
// answers null. For a language that arrives with a request rather than from the state (#303).
func LangTag(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = jsTrim(s)
	if !langTagRe.MatchString(s) {
		return ""
	}
	return s
}

// count reads a number, clamped into [lo, hi]; zero and anything unreadable read as absent (null).
func count(v any, lo, hi float64) any {
	n, ok := jsNumber(v)
	if !ok || n == 0 {
		return nil
	}
	return math.Min(hi, math.Max(lo, jsRound(n)))
}

// ident bounds an id: a string cut to IDMax, a finite number as given, else null.
func ident(v any) any {
	switch x := v.(type) {
	case string:
		return jsSlice(x, IDMax)
	case float64:
		if !math.IsNaN(x) && !math.IsInf(x, 0) {
			return x
		}
	}
	return nil
}

var policies = []string{"off", "linear", "greyskull", "double", "steady", "triple", "undulating", "density", "ladder", "time"}

// policy is a progression policy the engine knows, or nil.
func policy(v any) any {
	if s, ok := v.(string); ok {
		for _, p := range policies {
			if p == s {
				return s
			}
		}
	}
	return nil
}

// num is a finite number, or a number written as a short string (a hand-made import may hold
// one). The value is kept as given rather than converted, so a Coach change's `before` still
// equals what the plan holds.
func num(v any) (any, bool) {
	switch x := v.(type) {
	case float64:
		if !math.IsNaN(x) && !math.IsInf(x, 0) {
			return x, true
		}
	case string:
		if numericRe.MatchString(x) {
			return x, true
		}
	}
	return nil, false
}

// day is the ISO day every screen writes, or null.
func day(v any) any {
	if s, ok := v.(string); ok && dayRe.MatchString(s) {
		return jsSlice(s, 10)
	}
	return nil
}

// list is an array field, else empty.
func list(v any) core.Arr {
	a, _ := v.(core.Arr)
	return a
}

// obj is an object field, else nil.
func obj(v any) core.Obj {
	o, _ := v.(core.Obj)
	return o
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// mapKey is a Map key as a comparable Go value. Hand-rolled ids are strings in any real state;
// the type prefix keeps 5 and "5" apart, as a JS Map does.
func mapKey(v any) string {
	switch x := v.(type) {
	case nil:
		return "u"
	case string:
		return "s" + x
	case float64:
		return "n" + core.JSNumber(x)
	case bool:
		if x {
			return "b1"
		}
		return "b0"
	}
	if b, err := core.Marshal(v); err == nil {
		return "j" + string(b)
	}
	return "?"
}

// SizeChars is JSON.stringify(payload).length: the payload's size in the characters the budget
// counts (UTF-16 code units), not bytes.
func SizeChars(v any) int {
	b, err := core.Marshal(v)
	if err != nil {
		return 0
	}
	return jsLen(string(b))
}

// jsLen and jsSlice are String.prototype.length and slice(0, n), in UTF-16 units.
var jsLen, jsSlice = core.JSLen, core.JSSlice
