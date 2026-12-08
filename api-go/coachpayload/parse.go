// Getting a JSON object back out of whatever the provider actually said.
//
// This is plumbing, not validation: it answers "is there a JSON object in here, and does it
// claim the contract this build speaks", and nothing at all about whether the contents are safe
// to act on. That judgement — the closed list of change types, the real exercise ids — is the
// validator's, and it is the actual security boundary.
package coachpayload

import (
	"regexp"
	"strings"

	"app/core"
)

// Extraction is extractJSON's answer: Value when a JSON value was found, else Error ("there was
// no JSON in what the provider said").
type Extraction struct {
	Value any
	Error string
}

var (
	thinkBlockRe = regexp.MustCompile(`(?i)<think>[\s\S]*?</think>`)
	// JS \s is Unicode whitespace, not just ASCII, so the fence's gap is spelled out.
	fencedRe = regexp.MustCompile("```(?:json)?[\\s\\x{00A0}\\x{1680}\\x{2000}-\\x{200A}\\x{2028}\\x{2029}\\x{202F}\\x{205F}\\x{3000}\\x{FEFF}]*([\\s\\S]*?)```")
)

// ExtractJSON is extractJSON. Models are told to return bare JSON and mostly do. The two
// fallbacks are for the two ways they don't: a fenced code block, and a sentence of preamble
// before the brace. Anything past that is a provider having a bad day, and a clean failure is a
// better answer than a clever recovery that guesses at half an object.
func ExtractJSON(text string) Extraction {
	// Reasoning models can put their chain of thought in the content between <think> tags. It is
	// not part of the answer and may hold braces of its own.
	body := thinkBlockRe.ReplaceAllString(text, "")
	if i := strings.LastIndex(body, "</think>"); i >= 0 {
		body = body[i+len("</think>"):]
	}
	raw := jsTrim(body)
	if raw == "" {
		return Extraction{Error: "the provider returned nothing"}
	}
	if v, ok := parseJSON(raw); ok {
		return Extraction{Value: v}
	}
	if m := fencedRe.FindStringSubmatch(raw); m != nil {
		if v, ok := parseJSON(m[1]); ok {
			return Extraction{Value: v}
		}
	}
	first, last := strings.Index(raw, "{"), strings.LastIndex(raw, "}")
	if first >= 0 && last > first {
		if v, ok := parseJSON(raw[first : last+1]); ok {
			return Extraction{Value: v}
		}
	}
	return Extraction{Error: "the answer was not JSON"}
}

func parseJSON(s string) (any, bool) {
	var v any
	if err := core.Unmarshal([]byte(s), &v); err != nil {
		return nil, false
	}
	return v, true
}

// ContractOK is contractOK: an answer may omit the contract field; it may not claim a different
// one.
func ContractOK(data any) bool {
	o := obj(data)
	if o == nil {
		return true
	}
	v, ok := o["coach_contract"]
	return !ok || v != nil && coerceNum(v) == Contract && isNumberish(v)
}

// isNumberish keeps a string "1" from claiming the contract: the JS compares with === to the
// number 1.
func isNumberish(v any) bool { _, ok := v.(float64); return ok }
