package coachlib

import (
	"regexp"
	"strings"

	"app/core"
	"golang.org/x/text/unicode/norm"
)

// unaccented is the app's accent folding: NFD, then drop the combining diacritics 0300–036F.
func unaccented(s string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(s) {
		if r >= 0x300 && r <= 0x36F {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

var (
	wordRe   = regexp.MustCompile(`[\p{L}\p{N}]+`)
	letterRe = regexp.MustCompile(`\p{L}+`)
)

// words is WORDS (routine-library): letter-and-digit runs, accents dropped, lowercased.
func words(s string) []string { return wordRe.FindAllString(strings.ToLower(unaccented(s)), -1) }

// jsText is String(v) for the JSON values a field can hold.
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
	case int:
		return jsText(float64(x))
	case float64:
		return core.JSNumber(x)
	}
	if b, err := core.Marshal(v); err == nil {
		return string(b)
	}
	return ""
}

func containsStr(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func lowerAll(list []string) []string {
	out := make([]string, len(list))
	for i, x := range list {
		out[i] = strings.ToLower(x)
	}
	return out
}

// hasStr is Array.prototype.includes for a decoded list and a string.
func hasStr(list []any, s string) bool {
	for _, x := range list {
		if v, ok := x.(string); ok && v == s {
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

// jsLen and jsSlice are String.prototype.length and slice(0, n), in UTF-16 units.
var jsLen, jsSlice = core.JSLen, core.JSSlice
