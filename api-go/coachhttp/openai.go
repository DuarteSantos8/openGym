/*
	OpenAI — and, through compatible.go, everything that speaks its Chat Completions shape.

Chat Completions rather than the newer Responses API on purpose: it is the one request shape
Ollama, LM Studio, vLLM, OpenRouter and OpenAI itself all serve, so one implementation covers
two providers. `compatible` reuses this spec with a different base URL and an optional key.

Ported from api/coach/core/adapters/openai.js.
*/
package coachhttp

import (
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"strings"

	"app/coachkit"
	"app/core"
)

// systemText is `system ? SYSTEM_PROMPT + '\n\n' + system : SYSTEM_PROMPT`.
func systemText(system string) string {
	if system == "" {
		return coachkit.SystemPrompt
	}
	return coachkit.SystemPrompt + "\n\n" + system
}

// copyObj is { ...body }: a shallow copy, so a step never edits the request it was given.
func copyObj(o core.Obj) core.Obj {
	out := make(core.Obj, len(o)+1)
	for k, v := range o {
		out[k] = v
	}
	return out
}

// clip keeps at most n characters, like String#slice for the ASCII these carry.
func clip(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

// ChatSpecOptions is chatCompletionsSpec's second argument. A nil field is the JS default.
type ChatSpecOptions struct {
	// MaxTokensField is `maxTokensField`: a function of { model, base }, because a compatible
	// endpoint learns from the model and host which request shape it is likely to want (#869).
	// nil is 'max_completion_tokens'.
	MaxTokensField func(BodyArgs) string
	// Temperature is `temperature`: a function of { model, base } answering the value to send,
	// or nil to send none. nil here sends no temperature at all.
	Temperature         func(BodyArgs) any
	VersionlessFallback bool
	CompatLadder        bool
}

func fixedTokensField(name string) func(BodyArgs) string {
	return func(BodyArgs) string { return name }
}

// ChatCompletionsSpec is chatCompletionsSpec.
func ChatCompletionsSpec(id string, opts *ChatSpecOptions) *Spec {
	if opts == nil {
		opts = &ChatSpecOptions{}
	}
	maxTokensField := opts.MaxTokensField
	if maxTokensField == nil {
		maxTokensField = fixedTokensField("max_completion_tokens")
	}
	spec := &Spec{
		ID:                  id,
		ModelsPath:          "/v1/models",
		VersionlessFallback: opts.VersionlessFallback,
		CompatLadder:        opts.CompatLadder,
		Path:                func(string) string { return "/v1/chat/completions" },
		Headers: func(key string) map[string]string {
			if key == "" {
				return map[string]string{}
			}
			return map[string]string{"authorization": "Bearer " + key}
		},
		// The rules ride in the system message, byte-identical for every job of a task, so a
		// llama.cpp/Ollama endpoint can reuse its KV prefix cache and only ever re-processes the
		// payload. A schema, when given, turns JSON mode into grammar-constrained decoding —
		// the answer cannot leave the shape, which is most of what the repair round used to fix.
		Body: func(b BodyArgs) core.Obj {
			body := core.Obj{
				"model": b.Model,
				"messages": core.Arr{
					core.Obj{"role": "system", "content": systemText(b.System)},
					core.Obj{"role": "user", "content": b.Prompt},
				},
			}
			if opts.Temperature != nil {
				if t := opts.Temperature(b); t != nil {
					body["temperature"] = t
				}
			}
			if b.Schema != nil {
				body["response_format"] = core.Obj{
					"type":        "json_schema",
					"json_schema": core.Obj{"name": "coach_answer", "schema": b.Schema},
				}
			} else {
				body["response_format"] = core.Obj{"type": "json_object"}
			}
			body[maxTokensField(b)] = float64(b.MaxTokens)
			return body
		},
		ErrorMessage: openAIChatErrorMessage,
		ReadText:     openAIChatReadText,
		// Streamed (#1035): the deltas folded back into one Chat Completions answer. Citations a
		// search-enabled model attaches (url_citation annotations) come along for the sources line.
		Stream: &Stream{
			Body: func(b core.Obj) core.Obj {
				out := copyObj(b)
				out["stream"] = true
				return out
			},
			Fold: FoldChatStream,
		},
		ReadModels: openAIChatReadModels(id),
		// The rungs of the compatibility ladder in http.go (#804), each one change to the request.
		// Every one is a no-op on a request that does not carry what it changes; http.go skips those.
		Compat: map[string]func(core.Obj) core.Obj{
			"strict":        WithStrictSchema,
			"non_reasoning": func(b core.Obj) core.Obj { out := copyObj(b); out["enable_thinking"] = false; return out },
			"json_object": func(b core.Obj) core.Obj {
				if rf := core.Sub(b, "response_format"); rf != nil && core.Str(rf, "type") == "json_schema" {
					out := copyObj(b)
					out["response_format"] = core.Obj{"type": "json_object"}
					return out
				}
				return b
			},
			"tokens": func(b core.Obj) core.Obj {
				from := ""
				if _, has := b["max_tokens"]; has {
					from = "max_tokens"
				} else if _, has := b["max_completion_tokens"]; has {
					from = "max_completion_tokens"
				}
				if from == "" {
					return b
				}
				out := copyObj(b)
				n := out[from]
				delete(out, from)
				if from == "max_tokens" {
					out["max_completion_tokens"] = n
				} else {
					out["max_tokens"] = n
				}
				return out
			},
			"temperature": func(b core.Obj) core.Obj { out := copyObj(b); delete(out, "temperature"); return out },
			"plain":       WithoutJSONMode,
		},
	}
	return spec
}

// WithStrictSchema is withStrictSchema: the 400 that says the schema is not strict enough gets a
// strict-schema copy of the same request once. A server that rejects even that, or rejects
// schema/JSON mode outright, still gets the plain-JSON fallbacks.
func WithStrictSchema(body core.Obj) core.Obj {
	rf := core.Sub(body, "response_format")
	if rf == nil || core.Str(rf, "type") != "json_schema" {
		return body
	}
	out := copyObj(body)
	next := copyObj(rf)
	js := core.Sub(rf, "json_schema")
	strict := core.Obj{}
	if js != nil {
		strict = copyObj(js)
	}
	strict["schema"] = StrictSchema(js["schema"])
	next["json_schema"] = strict
	out["response_format"] = next
	return out
}

// WithoutJSONMode is withoutJsonMode: a server that rejects schema/JSON mode gets the same
// request once more with plain JSON mode, then without any; the parser copes with a fenced
// answer and the validator is the gate either way.
func WithoutJSONMode(body core.Obj) core.Obj {
	out := copyObj(body)
	if rf := core.Sub(body, "response_format"); rf != nil && core.Str(rf, "type") == "json_schema" {
		out["response_format"] = core.Obj{"type": "json_object"}
		return out
	}
	delete(out, "response_format")
	return out
}

func openAIChatErrorMessage(data any) string {
	o, ok := data.(core.Obj)
	if !ok {
		return ""
	}
	switch e := o["error"].(type) {
	case nil:
		return ""
	case string:
		return e
	case core.Obj:
		// OpenRouter wraps the upstream provider's own error: its message is a generic "Provider
		// returned error" and the provider's words are in metadata.raw, usually as JSON. Those
		// words are what an owner needs to see, and what the JSON-mode fallback matches on.
		var raw string
		if md := core.Sub(e, "metadata"); md != nil {
			raw, _ = md["raw"].(string)
		}
		inner := ""
		if raw != "" {
			var j any
			if json.Unmarshal([]byte(raw), &j) != nil {
				inner = raw
			} else if jo, ok := j.(core.Obj); ok {
				switch ie := jo["error"].(type) {
				case string:
					inner = ie
				case core.Obj:
					inner = core.Str(ie, "message")
				}
			}
		}
		msg := core.Str(e, "message")
		if inner != "" && inner != msg {
			return msg + ": " + inner
		}
		return msg
	}
	return ""
}

func openAIChatReadText(data any) (Text, error) {
	o, ok := data.(core.Obj)
	if !ok {
		return Text{}, errors.New("the answer is not an object")
	}
	choices := core.List(o, "choices")
	if len(choices) == 0 {
		return Text{Error: "the answer had no choices"}, nil
	}
	choice, _ := choices[0].(core.Obj)
	msg := core.Sub(choice, "message")
	text := ""
	switch c := msg["content"].(type) {
	case string:
		text = c
	case core.Arr:
		var b strings.Builder
		for _, p := range c {
			if po, ok := p.(core.Obj); ok {
				b.WriteString(core.Str(po, "text"))
			}
		}
		text = b.String()
	}
	return Text{
		Text:      text,
		Truncated: core.Str(choice, "finish_reason") == "length",
		Sources:   CitationsOf(msg["annotations"]),
	}, nil
}

func openAIChatReadModels(id string) func(any) ([]string, error) {
	return func(data any) ([]string, error) {
		o, ok := data.(core.Obj)
		if !ok {
			return nil, errors.New("the model list is not an object")
		}
		list := core.List(o, "data")
		if list == nil {
			list = core.List(o, "models")
		}
		ids := make([]string, 0, len(list))
		for _, m := range list {
			switch v := m.(type) {
			case string:
				if v != "" {
					ids = append(ids, v)
				}
			case core.Obj:
				name := core.Str(v, "id")
				if name == "" {
					name = core.Str(v, "name")
				}
				if name != "" {
					ids = append(ids, name)
				}
			}
		}
		// OpenAI's own list is everything the account can call — speech, embeddings, image
		// models, realtime and Responses-only variants — and a person picking "the first one that
		// looks right" out of eighty names lands on one Chat Completions refuses. Keep what this
		// request shape can use. A compatible endpoint serves what it serves, unfiltered.
		if id != "openai" {
			return ids, nil
		}
		chat := make([]string, 0, len(ids))
		for _, m := range ids {
			if IsChatModel(m) {
				chat = append(chat, m)
			}
		}
		if len(chat) > 0 {
			return chat, nil
		}
		return ids, nil
	}
}

// FoldChatStream is foldChatStream: Chat Completions stream events (`data: {choices:[{delta}]}`)
// as one non-streamed answer.
func FoldChatStream(events []Event) any {
	content := ""
	finish := any(nil)
	anyChoice := false
	annotations := core.Arr{}
	for _, e := range events {
		ev, ok := e.Data.(core.Obj)
		if !ok {
			continue
		}
		choices := core.List(ev, "choices")
		if len(choices) == 0 {
			continue
		}
		choice, ok := choices[0].(core.Obj)
		if !ok {
			continue
		}
		anyChoice = true
		d := core.Sub(choice, "delta")
		if d == nil {
			d = core.Sub(choice, "message")
		}
		if s, ok := d["content"].(string); ok {
			content += s
		}
		if list, ok := d["annotations"].(core.Arr); ok {
			annotations = append(annotations, list...)
		}
		if f := choice["finish_reason"]; core.Truthy(f) {
			finish = f
		}
	}
	if !anyChoice {
		return nil
	}
	message := core.Obj{"content": content}
	if len(annotations) > 0 {
		message["annotations"] = annotations
	}
	return core.Obj{"choices": core.Arr{core.Obj{"message": message, "finish_reason": finish}}}
}

// CitationsOf is citationsOf: the web pages an answer cites, from url_citation annotations
// (OpenAI, OpenRouter): at most 8, http(s) only, deduplicated.
func CitationsOf(list any) []Source {
	out := []Source{}
	arr, ok := list.(core.Arr)
	if !ok {
		return out
	}
	for _, a := range arr {
		ao, ok := a.(core.Obj)
		if !ok {
			continue
		}
		c := core.Sub(ao, "url_citation")
		if c == nil && core.Str(ao, "type") == "url_citation" {
			c = ao
		}
		if c == nil {
			continue
		}
		out = AddSource(out, c["url"], c["title"])
	}
	return out
}

var httpURL = regexp.MustCompile(`(?i)^https?://`)

// AddSource is addSource.
func AddSource(out []Source, url, title any) []Source {
	u, ok := url.(string)
	if !ok || !httpURL.MatchString(u) || len(out) >= 8 {
		return out
	}
	for _, s := range out {
		if s.URL == u {
			return out
		}
	}
	name := ""
	if t, ok := title.(string); ok {
		if trimmed := strings.TrimSpace(t); trimmed != "" {
			name = clip(trimmed, 120)
		}
	}
	return append(out, Source{URL: clip(u, 500), Title: name})
}

// StrictSchema is strictSchema: a strict-schema copy of the flat schemas: every node that can be
// an object gains `additionalProperties: false`. That is exactly what a hosted validator that
// enforces strict JSON Schema asks for — OpenRouter maps chat-completions response_format to its
// internal output_config.format.schema and answers the flat shape with
//
//	400 "output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false"
//
// — and exactly what schemas.js leaves out on purpose, because llama.cpp's grammar converter has a
// history of choking on additionalProperties (ollama#8444, #8063). So the strict copy is made only
// for the wire, only when an endpoint has already proven it wants one; nothing else moves.
// Only added when the node has none, so strictSchema(strictSchema(x)) is strictSchema(x).
func StrictSchema(node any) any {
	switch n := node.(type) {
	case core.Arr:
		out := make(core.Arr, len(n))
		for i, v := range n {
			out[i] = StrictSchema(v)
		}
		return out
	case core.Obj:
		out := make(core.Obj, len(n)+1)
		for k, v := range n {
			out[k] = StrictSchema(v)
		}
		isObject := false
		switch t := out["type"].(type) {
		case string:
			isObject = t == "object"
		case core.Arr:
			for _, v := range t {
				if s, ok := v.(string); ok && s == "object" {
					isObject = true
				}
			}
		}
		if isObject {
			if _, has := out["additionalProperties"]; !has {
				out["additionalProperties"] = false
			}
		}
		return out
	}
	return node
}

/*
 * OpenAI's reasoning models (o1, o3, o4-mini, the gpt-5 family) refuse `max_tokens` with
 *   400 "Unsupported parameter: 'max_tokens' is not supported with this model. Use
 *   'max_completion_tokens' instead." (#869)
 * and take no temperature but their default. OpenAI's own API and Azure OpenAI serve them under
 * any name, so those hosts get the newer field for every model; anywhere else a bare OpenAI
 * reasoning model name does. A name with a vendor prefix (OpenRouter's openai/gpt-5) is a
 * gateway's, which takes max_tokens and translates it.
 */
var (
	openAIHost = regexp.MustCompile(`(?i)(^|\.)(api\.openai\.com|openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$`)
	reasoning  = regexp.MustCompile(`(?i)^(o\d|gpt-5)`)
	chatModel  = regexp.MustCompile(`^(gpt-|o\d|chatgpt-)`)
	notChat    = regexp.MustCompile(`(?i)realtime|audio|tts|transcri|whisper|embedding|image|dall-e|moderation|search|instruct|codex|computer-use|deep-research|-pro(?:-|$)|davinci|babbage|curie|ada`)
)

// IsReasoningModel is isReasoningModel.
func IsReasoningModel(model string) bool { return reasoning.MatchString(model) }

// hostnameOf is `new URL(base).hostname`, or "" when the base does not parse.
func hostnameOf(base string) string {
	u, err := url.Parse(base)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// WantsCompletionTokens is wantsCompletionTokens.
func WantsCompletionTokens(model, base string) bool {
	return openAIHost.MatchString(hostnameOf(base)) || IsReasoningModel(model)
}

// IsChatModel is isChatModel.
func IsChatModel(id string) bool { return chatModel.MatchString(id) && !notChat.MatchString(id) }

// OpenAISpec is openaiSpec.
var OpenAISpec = ChatCompletionsSpec("openai", nil)

/*
 * Web research on OpenAI goes through the Responses API: Chat Completions only searches with the
 * dedicated search models, the Responses API gives any model its web_search tool. Asked for JSON
 * in the prompt rather than through text.format, so no model refuses the combination; the parser
 * and validator judge the answer as always.
 */
// OpenAIWebSpec is openaiWebSpec.
var OpenAIWebSpec = func() *Spec {
	spec := *OpenAISpec
	spec.Compat = nil
	spec.Path = func(string) string { return "/v1/responses" }
	spec.Body = func(b BodyArgs) core.Obj {
		return core.Obj{
			"model":             b.Model,
			"instructions":      systemText(b.System),
			"input":             b.Prompt,
			"tools":             core.Arr{core.Obj{"type": "web_search"}},
			"max_output_tokens": float64(b.MaxTokens),
		}
	}
	spec.ReadText = func(data any) (Text, error) {
		o, ok := data.(core.Obj)
		if !ok {
			return Text{}, errors.New("the answer is not an object")
		}
		if core.Str(o, "status") == "failed" {
			msg := core.Str(core.Sub(o, "error"), "message")
			if msg == "" {
				msg = "the answer failed"
			}
			return Text{Error: msg}, nil
		}
		var text strings.Builder
		var annotations core.Arr
		for _, out := range core.List(o, "output") {
			oo, ok := out.(core.Obj)
			if !ok || core.Str(oo, "type") != "message" {
				continue
			}
			for _, c := range core.List(oo, "content") {
				co, ok := c.(core.Obj)
				if !ok || core.Str(co, "type") != "output_text" {
					continue
				}
				text.WriteString(core.Str(co, "text"))
				annotations = append(annotations, core.List(co, "annotations")...)
			}
		}
		truncated := core.Str(o, "status") == "incomplete" &&
			core.Str(core.Sub(o, "incomplete_details"), "reason") == "max_output_tokens"
		return Text{Text: text.String(), Truncated: truncated, Sources: CitationsOf(annotations)}, nil
	}
	spec.Stream = &Stream{
		Body: func(b core.Obj) core.Obj { out := copyObj(b); out["stream"] = true; return out },
		Fold: FoldResponsesStream,
	}
	return &spec
}()

var responsesFinal = regexp.MustCompile(`^response\.(completed|incomplete|failed)$`)

// FoldResponsesStream is foldResponsesStream: Responses API stream events as the final response
// object: the response.completed (or .incomplete / .failed) event carries it whole; text deltas
// are the fallback.
func FoldResponsesStream(events []Event) any {
	text := ""
	var last core.Obj
	for _, e := range events {
		ev, ok := e.Data.(core.Obj)
		if !ok {
			continue
		}
		switch {
		case core.Str(ev, "type") == "response.output_text.delta":
			if d, ok := ev["delta"].(string); ok {
				text += d
			}
		case responsesFinal.MatchString(core.Str(ev, "type")):
			if r := core.Sub(ev, "response"); r != nil {
				last = r
			}
		case core.Str(ev, "type") == "error":
			msg := core.Str(ev, "message")
			if msg == "" {
				msg = "stream error"
			}
			return core.Obj{"error": core.Obj{"message": msg, "code": ev["code"]}}
		}
	}
	if last != nil {
		return last
	}
	if text != "" {
		return core.Obj{"status": "completed", "output": core.Arr{core.Obj{
			"type":    "message",
			"content": core.Arr{core.Obj{"type": "output_text", "text": text}},
		}}}
	}
	return nil
}

// OpenAIAdapter is the Chat Completions half of openai.js's default export.
var OpenAIAdapter = New(OpenAISpec)

// OpenAIWebAdapter is the Responses-API half, used when web research is asked for.
var OpenAIWebAdapter = New(OpenAIWebSpec)

// OpenAIInvoke is openai.js's default export: the Chat Completions adapter, or the Responses one
// when web research is asked for.
func OpenAIInvoke(opts InvokeOpts) Result {
	if opts.Web {
		return OpenAIWebAdapter.Invoke(opts)
	}
	return OpenAIAdapter.Invoke(opts)
}
