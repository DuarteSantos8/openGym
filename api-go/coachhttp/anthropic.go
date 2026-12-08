/*
	Anthropic Messages API.

A raw-HTTP Spec, not the official SDK: the SDK's own request bodies and retries differ from the
JS server's, and the phone's copy of this adapter must stay byte-for-byte the same request.

Ported from api/coach/core/adapters/anthropic.js.
*/
package coachhttp

import (
	"errors"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"app/core"
)

// AnthropicVersion is ANTHROPIC_VERSION.
const AnthropicVersion = "2023-06-01"

var (
	claudeName = regexp.MustCompile(`claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d+))?`)
	haiku4     = regexp.MustCompile(`haiku-4`)
)

// WebSearchToolFor is webSearchToolFor: the web search tool version a model takes: the
// dynamic-filtering one on the 4.6 generation and newer, the basic one before it.
func WebSearchToolFor(model string) string {
	m := claudeName.FindStringSubmatch(model)
	v := 0.0
	if m != nil {
		major, _ := strconv.Atoi(m[1])
		v = float64(major)
		if m[2] != "" && len(m[2]) <= 2 {
			minor, _ := strconv.Atoi(m[2])
			v += float64(minor) / 10
		}
	}
	if v >= 4.6 && !haiku4.MatchString(model) {
		return "web_search_20260209"
	}
	return "web_search_20250305"
}

// AnthropicSpec is anthropicSpec.
var AnthropicSpec = &Spec{
	ID:         "anthropic",
	ModelsPath: "/v1/models",
	Path:       func(string) string { return "/v1/messages" },
	Headers: func(key string) map[string]string {
		return map[string]string{
			"x-api-key":         key,
			"anthropic-version": AnthropicVersion,
			// Required for a call made from a browser context. Harmless from a server, and the
			// phone's native HTTP path does not need it either — it is here so a plain-browser
			// dev run works.
			"anthropic-dangerous-direct-browser-access": "true",
		}
	},
	// The rules block is marked cacheable: identical for every job of a task, so subsequent
	// jobs read it from Anthropic's prompt cache at a tenth of the input price.
	Body: func(b BodyArgs) core.Obj {
		rules := systemText(b.System)
		var system any = rules
		if b.System != "" {
			system = core.Arr{core.Obj{
				"type":          "text",
				"text":          rules,
				"cache_control": core.Obj{"type": "ephemeral"},
			}}
		}
		body := core.Obj{
			"model":      b.Model,
			"max_tokens": float64(b.MaxTokens),
			"system":     system,
			"messages":   core.Arr{core.Obj{"role": "user", "content": b.Prompt}},
		}
		// Web research: Anthropic's web search server tool, a few searches at most per answer.
		if b.Web {
			body["tools"] = core.Arr{core.Obj{
				"type": WebSearchToolFor(b.Model), "name": "web_search", "max_uses": float64(3),
			}}
		}
		return body
	},
	ErrorMessage: func(data any) string { return core.Str(core.Sub(mustObj(data), "error"), "message") },
	ReadText:     anthropicReadText,
	// Streamed (#1035): Messages API events folded back into one message.
	Stream: &Stream{
		Body: func(b core.Obj) core.Obj { out := copyObj(b); out["stream"] = true; return out },
		Fold: FoldMessageStream,
	},
	ReadModels: func(data any) ([]string, error) {
		o, ok := data.(core.Obj)
		if !ok {
			return nil, errors.New("the model list is not an object")
		}
		var out []string
		for _, m := range core.List(o, "data") {
			if mo, ok := m.(core.Obj); ok {
				out = append(out, core.Str(mo, "id"))
			}
		}
		return out, nil
	},
}

// mustObj is `data` when it is an object, else nil: reading a key off nil is the JS null-safe
// `data && data.error`.
func mustObj(data any) core.Obj {
	o, _ := data.(core.Obj)
	return o
}

func anthropicReadText(data any) (Text, error) {
	o, ok := data.(core.Obj)
	if !ok {
		return Text{}, errors.New("the answer is not an object")
	}
	switch core.Str(o, "stop_reason") {
	case "pause_turn":
		return Text{Error: "the web search took too long to finish; ask again"}, nil
	case "refusal":
		msg := "the model declined this request"
		if explanation := core.Str(core.Sub(o, "stop_details"), "explanation"); explanation != "" {
			msg += ": " + explanation
		}
		return Text{Error: msg}, nil
	}
	var text strings.Builder
	sources := []Source{}
	for _, b := range core.List(o, "content") {
		bo, ok := b.(core.Obj)
		if !ok {
			continue
		}
		if core.Str(bo, "type") == "text" {
			text.WriteString(core.Str(bo, "text"))
		}
		// Web research (the web_search server tool): the pages the text cites, then the results
		// it read.
		if c, ok := bo["citations"].(core.Arr); ok {
			for _, e := range c {
				co, _ := e.(core.Obj)
				sources = AddSource(sources, co["url"], co["title"])
			}
		}
		if core.Str(bo, "type") == "web_search_tool_result" {
			if results, ok := bo["content"].(core.Arr); ok {
				for _, r := range results {
					ro, _ := r.(core.Obj)
					sources = AddSource(sources, ro["url"], ro["title"])
				}
			}
		}
	}
	return Text{
		Text:      text.String(),
		Truncated: core.Str(o, "stop_reason") == "max_tokens",
		Sources:   sources,
	}, nil
}

// FoldMessageStream is foldMessageStream: Messages API stream events (message_start,
// content_block_start/delta, message_delta) as the message a non-streamed call returns: text
// blocks with their citations, tool result blocks whole.
func FoldMessageStream(events []Event) any {
	var msg core.Obj
	blocks := map[int]core.Obj{}
	for _, e := range events {
		ev, ok := e.Data.(core.Obj)
		if !ok {
			continue
		}
		switch core.Str(ev, "type") {
		case "message_start":
			started := core.Obj{}
			if m := core.Sub(ev, "message"); m != nil {
				started = copyObj(m)
			}
			started["content"] = core.Arr{}
			msg = started
		case "content_block_start":
			index, ok := integerIndex(ev["index"])
			if !ok {
				continue
			}
			block := core.Obj{}
			if cb := core.Sub(ev, "content_block"); cb != nil {
				block = copyObj(cb)
			}
			blocks[index] = block
		case "content_block_delta":
			index, ok := integerIndex(ev["index"])
			if !ok {
				continue
			}
			b := blocks[index]
			if b == nil {
				b = core.Obj{"type": "text", "text": ""}
				blocks[index] = b
			}
			d := core.Sub(ev, "delta")
			switch {
			case core.Str(d, "type") == "text_delta":
				if s, ok := d["text"].(string); ok {
					prev, _ := b["text"].(string)
					b["text"] = prev + s
				}
			case core.Str(d, "type") == "citations_delta" && core.Truthy(d["citation"]):
				list, _ := b["citations"].(core.Arr)
				b["citations"] = append(list, d["citation"])
			}
		case "message_delta":
			if msg == nil {
				msg = core.Obj{"content": core.Arr{}}
			}
			d := core.Sub(ev, "delta")
			if core.Truthy(d["stop_reason"]) {
				msg["stop_reason"] = d["stop_reason"]
			}
			if core.Truthy(d["stop_details"]) {
				msg["stop_details"] = d["stop_details"]
			}
		}
	}
	content := core.Arr{}
	indexes := make([]int, 0, len(blocks))
	for i := range blocks {
		indexes = append(indexes, i)
	}
	sort.Ints(indexes)
	for _, i := range indexes {
		content = append(content, blocks[i])
	}
	if msg == nil && len(content) == 0 {
		return nil
	}
	if msg == nil {
		msg = core.Obj{}
	}
	msg["content"] = content
	return msg
}

// integerIndex is Number.isInteger, as a block index.
func integerIndex(v any) (int, bool) {
	n, ok := v.(float64)
	if !ok || n != math.Trunc(n) || n < 0 || n > math.MaxInt32 {
		return 0, false
	}
	return int(n), true
}

// AnthropicAdapter is anthropic.js's default export.
var AnthropicAdapter = New(AnthropicSpec)
