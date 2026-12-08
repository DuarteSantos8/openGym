/*
	Google Gemini (Generative Language API). The key travels as a header, never as `?key=` —
	a query string ends up in proxy logs, error messages and browser history.

Ported from api/coach/core/adapters/gemini.js.
*/
package coachhttp

import (
	"errors"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"app/core"
)

var (
	geminiVersion = regexp.MustCompile(`^gemini-(\d+)(?:\.(\d+))?`)
	geminiName    = regexp.MustCompile(`^gemini-`)
	geminiPreview = regexp.MustCompile(`preview|exp`)
	geminiFlash   = regexp.MustCompile(`^gemini-[\d.]+-flash$`)
)

func geminiVersionOf(m string) int {
	v := geminiVersion.FindStringSubmatch(m)
	if v == nil {
		return 0
	}
	major, _ := strconv.Atoi(v[1])
	minor := 0
	if v[2] != "" {
		minor, _ = strconv.Atoi(v[2])
	}
	return major*100 + minor
}

/*
 * Keywords Gemini's `responseSchema` does not define.
 *
 * responseSchema is an OpenAPI 3.0 subset, not JSON Schema: a keyword outside it is not ignored,
 * it is a 400 — `Unknown name "maxItems" at 'generation_config.response_schema.properties.
 * routines'` — and the job fails, because unlike the OpenAI shape this adapter has no
 * json_object fallback to retreat to. The schemas in schemas.js are plain JSON Schema and carry
 * maxItems on purpose (they cap a small model's repetition under grammar sampling), so the copy
 * sent to Gemini drops what its subset cannot parse. Everything it does understand — type,
 * properties, required, items, enum, description — stays, so the answer is still constrained while
 * it is decoded.
 */
var geminiUnsupported = map[string]bool{
	"$schema": true, "$id": true, "$ref": true, "additionalProperties": true, "maxItems": true,
	"minItems": true, "uniqueItems": true, "pattern": true, "minProperties": true,
	"maxProperties": true, "const": true, "default": true, "examples": true, "deprecated": true,
}

// geminiWalk answers (node, true), or ok false for "this subtree cannot be expressed in Gemini's
// subset", as opposed to a JSON null.
func geminiWalk(node any) (any, bool) {
	switch n := node.(type) {
	case core.Arr:
		out := make(core.Arr, 0, len(n))
		for _, item := range n {
			clean, ok := geminiWalk(item)
			if !ok {
				return nil, false
			}
			out = append(out, clean)
		}
		return out, true
	case core.Obj:
		// anyOf/oneOf and $ref have no responseSchema equivalent, and neither does a union type:
		// dropping them would change what the schema means, so the schema is declined instead.
		for _, key := range []string{"anyOf", "oneOf", "$ref"} {
			if _, has := n[key]; has {
				return nil, false
			}
		}
		out := make(core.Obj, len(n))
		for key, value := range n {
			if geminiUnsupported[key] {
				continue
			}
			if key == "type" {
				if _, ok := value.(string); !ok {
					return nil, false
				}
			}
			clean, ok := geminiWalk(value)
			if !ok {
				return nil, false
			}
			out[key] = clean
		}
		return out, true
	}
	return node, true
}

// GeminiSchema is geminiSchema: the copy of `node` Gemini can enforce, or nil when it cannot
// enforce it at all — a union type (`before`/`after` in REVIEW_SCHEMA), anyOf/oneOf or $ref. Nil
// means "send no responseSchema", which is the json-mime-plus-validator path this adapter used
// before.
func GeminiSchema(node any) any {
	out, ok := geminiWalk(node)
	if !ok {
		return nil
	}
	return out
}

func geminiPath(model string) string {
	return "/v1beta/models/" + url.PathEscape(model) + ":generateContent"
}

// GeminiSpec is geminiSpec.
var GeminiSpec = &Spec{
	ID:         "gemini",
	ModelsPath: "/v1beta/models?pageSize=200",
	Path:       geminiPath,
	Headers:    func(key string) map[string]string { return map[string]string{"x-goog-api-key": key} },
	// A schema is sent only when it survives GeminiSchema(): the create/ask/debrief shapes do,
	// the review shape does not (its before/after are type unions), and that one keeps the JSON
	// mime type and the validator instead of a guaranteed 400.
	// Web research is Grounding with Google Search. Older models refuse a JSON mime type next to a
	// tool, so a grounded request asks for JSON in the prompt alone and the parser and validator
	// judge it.
	Body: func(b BodyArgs) core.Obj {
		var responseSchema any
		if b.Schema != nil && !b.Web {
			responseSchema = GeminiSchema(b.Schema)
		}
		generationConfig := core.Obj{"maxOutputTokens": float64(b.MaxTokens)}
		if !b.Web {
			generationConfig["responseMimeType"] = "application/json"
		}
		if responseSchema != nil {
			generationConfig["responseSchema"] = responseSchema
		}
		body := core.Obj{
			"systemInstruction": core.Obj{"parts": core.Arr{core.Obj{"text": systemText(b.System)}}},
			"contents":          core.Arr{core.Obj{"role": "user", "parts": core.Arr{core.Obj{"text": b.Prompt}}}},
			"generationConfig":  generationConfig,
		}
		if b.Web {
			body["tools"] = core.Arr{core.Obj{"google_search": core.Obj{}}}
		}
		return body
	},
	ErrorMessage: func(data any) string { return core.Str(core.Sub(mustObj(data), "error"), "message") },
	ReadText:     geminiReadText,
	// Streamed (#1035): streamGenerateContent over SSE, each event one partial response.
	Stream: &Stream{
		Path: func(model string) string {
			return "/v1beta/models/" + url.PathEscape(model) + ":streamGenerateContent?alt=sse"
		},
		Body: func(b core.Obj) core.Obj { return b },
		Fold: FoldGenerateStream,
	},
	// After a refused model (#758): the newest plain Flash the key lists, since that is the one a
	// free key can call; then the newest non-preview Gemini; then whatever text model is there.
	PreferModel: geminiPreferModel,
	ReadModels: func(data any) ([]string, error) {
		o, ok := data.(core.Obj)
		if !ok {
			return nil, errors.New("the model list is not an object")
		}
		out := make([]string, 0, len(core.List(o, "models")))
		for _, m := range core.List(o, "models") {
			mo, _ := m.(core.Obj)
			methods := core.List(mo, "supportedGenerationMethods")
			if methods != nil {
				usable := false
				for _, method := range methods {
					if s, ok := method.(string); ok && s == "generateContent" {
						usable = true
					}
				}
				if !usable {
					continue
				}
			}
			out = append(out, strings.TrimPrefix(core.Str(mo, "name"), "models/"))
		}
		return out, nil
	},
}

func geminiPreferModel(models []string) string {
	newest := func(list []string) string {
		if len(list) == 0 {
			return ""
		}
		sorted := append([]string(nil), list...)
		sort.SliceStable(sorted, func(i, j int) bool {
			return geminiVersionOf(sorted[j]) < geminiVersionOf(sorted[i])
		})
		return sorted[0]
	}
	filter := func(keep func(string) bool) []string {
		var out []string
		for _, m := range models {
			if keep(m) {
				out = append(out, m)
			}
		}
		return out
	}
	if m := newest(filter(func(m string) bool { return geminiFlash.MatchString(m) })); m != "" {
		return m
	}
	if m := newest(filter(func(m string) bool {
		return geminiName.MatchString(m) && !geminiPreview.MatchString(m)
	})); m != "" {
		return m
	}
	if len(models) > 0 {
		return models[0]
	}
	return ""
}

func geminiReadText(data any) (Text, error) {
	o, ok := data.(core.Obj)
	if !ok {
		return Text{}, errors.New("the answer is not an object")
	}
	candidates := core.List(o, "candidates")
	if len(candidates) == 0 {
		if block := core.Str(core.Sub(o, "promptFeedback"), "blockReason"); block != "" {
			return Text{Error: "the request was blocked: " + block}, nil
		}
		return Text{Error: "the answer had no candidates"}, nil
	}
	cand, _ := candidates[0].(core.Obj)
	switch finish := core.Str(cand, "finishReason"); {
	case finish == "MAX_TOKENS":
		return Text{Text: "", Truncated: true}, nil
	case finish != "" && finish != "STOP":
		return Text{Error: "the model stopped early: " + finish}, nil
	}
	var text strings.Builder
	for _, p := range core.List(core.Sub(cand, "content"), "parts") {
		po, ok := p.(core.Obj)
		if !ok || core.Truthy(po["thought"]) {
			continue
		}
		text.WriteString(core.Str(po, "text"))
	}
	// Grounding with Google Search: the pages the answer was grounded on.
	sources := []Source{}
	for _, c := range core.List(core.Sub(cand, "groundingMetadata"), "groundingChunks") {
		co, ok := c.(core.Obj)
		if !ok {
			continue
		}
		web := core.Sub(co, "web")
		sources = AddSource(sources, web["uri"], web["title"])
	}
	return Text{Text: text.String(), Sources: sources}, nil
}

// FoldGenerateStream is foldGenerateStream: streamGenerateContent events as one generateContent
// answer: the parts' text joined, the last finish reason, grounding and prompt feedback from
// whichever event carried them.
func FoldGenerateStream(events []Event) any {
	var text strings.Builder
	var finishReason any
	var grounding any
	var feedback any
	anyCandidate := false
	for _, e := range events {
		ev, ok := e.Data.(core.Obj)
		if !ok {
			continue
		}
		if f := ev["promptFeedback"]; core.Truthy(f) {
			feedback = f
		}
		candidates := core.List(ev, "candidates")
		if len(candidates) == 0 {
			continue
		}
		cand, ok := candidates[0].(core.Obj)
		if !ok {
			continue
		}
		anyCandidate = true
		for _, p := range core.List(core.Sub(cand, "content"), "parts") {
			po, ok := p.(core.Obj)
			if !ok || core.Truthy(po["thought"]) {
				continue
			}
			if s, ok := po["text"].(string); ok {
				text.WriteString(s)
			}
		}
		if f := cand["finishReason"]; core.Truthy(f) {
			finishReason = f
		}
		if g := cand["groundingMetadata"]; core.Truthy(g) {
			grounding = g
		}
	}
	if !anyCandidate {
		if feedback != nil {
			return core.Obj{"promptFeedback": feedback}
		}
		return nil
	}
	candidate := core.Obj{"content": core.Obj{"parts": core.Arr{core.Obj{"text": text.String()}}}}
	if finishReason != nil {
		candidate["finishReason"] = finishReason
	}
	if grounding != nil {
		candidate["groundingMetadata"] = grounding
	}
	return core.Obj{"candidates": core.Arr{candidate}}
}

// GeminiAdapter is gemini.js's default export.
var GeminiAdapter = New(GeminiSpec)
