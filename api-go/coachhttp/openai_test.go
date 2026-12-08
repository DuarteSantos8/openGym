/* The OpenAI Chat Completions adapter (and the Responses-API half used for web research), the
   strict-schema copy, and the helpers compatible.go builds on. Ported from the openai cases of
   api/test/adapters-http.test.js, the chatCompletionsSpec case of api/test/prompt-split.test.js
   and the strictSchema cases of api/test/coach-schemas.test.js. */

package coachhttp

import (
	"reflect"
	"strings"
	"testing"

	"app/coachkit"
	"app/core"
)

func TestOpenAIChatCompletionsBody(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, answerBody()
	})
	env := core.Obj{"OPENAI_API_KEY": "sk-oa-1"}
	r := OpenAIAdapter.Invoke(InvokeOpts{Cfg: cfgFor("openai", fs.URL), Prompt: "P", Model: "gpt-x", Env: env})
	if r.Code != 0 || r.Text != testAnswer {
		t.Fatalf("code %d, text %q: %s", r.Code, r.Text, r.Stderr)
	}
	c := fs.call(0)
	if c.path != "/v1/chat/completions" {
		t.Errorf("path = %q", c.path)
	}
	if got := c.headers.Get("Authorization"); got != "Bearer sk-oa-1" {
		t.Errorf("authorization = %q", got)
	}
	if got := core.Str(c.body, "model"); got != "gpt-x" {
		t.Errorf("model = %q", got)
	}
	if got := c.body["response_format"]; !reflect.DeepEqual(got, core.Obj{"type": "json_object"}) {
		t.Errorf("response_format = %v", got)
	}
	messages := core.List(c.body, "messages")
	if len(messages) != 2 {
		t.Fatalf("messages = %v", messages)
	}
	first, _ := messages[0].(core.Obj)
	if core.Str(first, "role") != "system" || core.Str(first, "content") != coachkit.SystemPrompt {
		t.Errorf("system message = %v", first)
	}
	second, _ := messages[1].(core.Obj)
	if core.Str(second, "content") != "P" {
		t.Errorf("user message = %v", second)
	}
	if _, has := c.body["max_completion_tokens"]; !has {
		t.Errorf("no max_completion_tokens: %v", c.body)
	}
	if _, has := c.body["max_tokens"]; has {
		t.Errorf("max_tokens was sent: %v", c.body)
	}
}

func TestOpenAIRequestSendsSchemaAsIs(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, answerBody()
	})
	OpenAIAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("openai", fs.URL), Prompt: "P", Model: "gpt-x",
		Env: core.Obj{"OPENAI_API_KEY": "k"}, Schema: coachkit.CreateSchema,
	})
	sent := core.Sub(core.Sub(core.Sub(fs.call(0).body, "response_format"), "json_schema"), "schema")
	if got := core.Sub(core.Sub(sent, "properties"), "routines")["maxItems"]; got != float64(7) {
		t.Errorf("routines.maxItems = %v", got)
	}
	week := core.Sub(core.Sub(sent, "properties"), "week")
	if week["additionalProperties"] != false {
		t.Errorf("week.additionalProperties = %v", week["additionalProperties"])
	}
	if got := len(core.List(week, "required")); got != 7 {
		t.Errorf("week.required = %d", got)
	}
}

func TestChatCompletionsSpecSchemaSplit(t *testing.T) {
	spec := ChatCompletionsSpec("compatible", &ChatSpecOptions{
		MaxTokensField: fixedTokensField("max_tokens"),
		Temperature:    func(BodyArgs) any { return float64(0) },
	})
	body := spec.Body(BodyArgs{
		Model: "m", Prompt: "p", System: "RULES", Schema: coachkit.ReviewSchema, MaxTokens: 100,
	})
	if got := core.Str(core.Sub(body, "response_format"), "type"); got != "json_schema" {
		t.Errorf("response_format = %v", body["response_format"])
	}
	if got := core.Num(body, "temperature"); got != 0 {
		t.Errorf("temperature = %v", got)
	}
	messages := core.List(body, "messages")
	first, _ := messages[0].(core.Obj)
	if !strings.Contains(core.Str(first, "content"), "RULES") {
		t.Errorf("system message = %v", first)
	}
	step1 := WithoutJSONMode(body)
	if got := core.Str(core.Sub(step1, "response_format"), "type"); got != "json_object" {
		t.Errorf("step1 = %v", step1["response_format"])
	}
	step2 := WithoutJSONMode(step1)
	if _, has := step2["response_format"]; has {
		t.Errorf("step2 = %v", step2["response_format"])
	}
	// Cloud OpenAI gets no temperature override: some models refuse it.
	cloud := ChatCompletionsSpec("openai", nil)
	if got, has := cloud.Body(BodyArgs{Model: "m", Prompt: "p", MaxTokens: 9})["temperature"]; has {
		t.Errorf("cloud temperature = %v", got)
	}
}

func TestStrictSchema(t *testing.T) {
	week := core.Sub(core.Sub(StrictSchema(coachkit.CreateSchema).(core.Obj), "properties"), "week")
	if got := len(core.Sub(week, "properties")); got != 7 {
		t.Errorf("week properties = %d", got)
	}
	if got := len(core.List(week, "required")); got != 7 {
		t.Errorf("week required = %v", week["required"])
	}
	if week["additionalProperties"] != false {
		t.Errorf("week.additionalProperties = %v", week["additionalProperties"])
	}
	if reflect.DeepEqual(week, core.Obj{"type": "object", "additionalProperties": false}) {
		t.Error("the week object collapsed to an empty one")
	}

	// Only added where absent, and a second pass changes nothing.
	once := StrictSchema(coachkit.CreateSchema).(core.Obj)
	routines := core.Sub(core.Sub(once, "properties"), "routines")
	if items := core.Sub(routines, "items"); items["additionalProperties"] != false {
		t.Errorf("added where the schema had none: %v", items)
	}
	if !reflect.DeepEqual(StrictSchema(once), once) {
		t.Error("strictSchema is not idempotent")
	}
	explicit := StrictSchema(core.Obj{"type": "object", "properties": core.Obj{}, "additionalProperties": true}).(core.Obj)
	if explicit["additionalProperties"] != true {
		t.Errorf("an explicit true was overruled: %v", explicit)
	}
	if obj, ok := StrictSchema(core.Obj{"type": "string"}).(core.Obj); !ok || obj["additionalProperties"] != nil {
		t.Error("additionalProperties was added to a non-object")
	}
}

func TestOpenAIReasoningAndChatModelHelpers(t *testing.T) {
	for model, want := range map[string]bool{
		"o3": true, "o4-mini": true, "gpt-5.6": true, "GPT-5.4-mini": true,
		"gpt-4o": false, "openai/gpt-5": false, "llama3.1:8b": false, "": false,
	} {
		if got := IsReasoningModel(model); got != want {
			t.Errorf("IsReasoningModel(%q) = %v", model, got)
		}
	}
	if !WantsCompletionTokens("my-deployment", "https://res.openai.azure.com/openai/v1") {
		t.Error("Azure wants max_completion_tokens")
	}
	if !WantsCompletionTokens("o4-mini", "https://gw.test/v1") {
		t.Error("a reasoning model name wants max_completion_tokens")
	}
	if WantsCompletionTokens("llama3", "http://ollama.lan:11434") {
		t.Error("a local llama wants max_tokens")
	}

	all := []string{"gpt-5.6", "gpt-5.6-mini", "gpt-4o", "o3", "o4-mini", "chatgpt-4o-latest",
		"gpt-4o-realtime-preview", "gpt-4o-audio-preview", "gpt-4o-mini-tts", "gpt-4o-transcribe", "whisper-1",
		"text-embedding-3-small", "gpt-image-1", "dall-e-3", "omni-moderation-latest", "gpt-4o-search-preview",
		"gpt-3.5-turbo-instruct", "codex-mini-latest", "computer-use-preview", "o3-deep-research", "o1-pro", "gpt-5.6-pro", "davinci-002"}
	var chat []string
	for _, m := range all {
		if IsChatModel(m) {
			chat = append(chat, m)
		}
	}
	want := []string{"gpt-5.6", "gpt-5.6-mini", "gpt-4o", "o3", "o4-mini", "chatgpt-4o-latest"}
	if !reflect.DeepEqual(chat, want) {
		t.Errorf("chat models = %v", chat)
	}
}

func TestOpenAIModelsFiltered(t *testing.T) {
	list := `{"data":[{"id":"gpt-5.6"},{"id":"gpt-4o-realtime-preview"},{"id":"o3"},{"id":"whisper-1"}]}`
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, list })
	m := OpenAIAdapter.Models(cfgFor("openai", fs.URL), core.Obj{"OPENAI_API_KEY": "k"}, HTTPOpts{})
	if !m.OK || !reflect.DeepEqual(m.Models, []string{"gpt-5.6", "o3"}) {
		t.Fatalf("models = %+v", m)
	}

	// A list with no recognisable chat model is served whole.
	stub := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"data":[{"id":"model-b"},{"id":"model-a"}]}`
	})
	m = OpenAIAdapter.Models(cfgFor("openai", stub.URL), core.Obj{"OPENAI_API_KEY": "k"}, HTTPOpts{})
	if !reflect.DeepEqual(m.Models, []string{"model-a", "model-b"}) {
		t.Errorf("stub models = %+v", m)
	}

	// A compatible endpoint is not filtered: it serves what it serves.
	co := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"data":[{"id":"qwen2.5:3b"},{"id":"llama3.2"}]}`
	})
	m = CompatibleAdapter.Models(cfgFor("compatible", co.URL), nil, HTTPOpts{})
	if !reflect.DeepEqual(m.Models, []string{"llama3.2", "qwen2.5:3b"}) {
		t.Errorf("compatible models = %+v", m)
	}
}

func TestOpenAIStreamFolded(t *testing.T) {
	sse := `data: {"choices":[{"delta":{"content":"{\"coach_contract\":1,"}}]}` + "\n\n" +
		`data: {"choices":[{"delta":{"content":"\"nochange\":true,\"reading\":\"fine\"}"},"finish_reason":"stop"}]}` + "\n\n" +
		"data: [DONE]\n\n"
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, sse })
	r := OpenAIAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("openai", fs.URL), Prompt: "P", Model: "gpt-x", Env: core.Obj{"OPENAI_API_KEY": "k"},
	})
	if r.Code != 0 || r.Text != testAnswer {
		t.Fatalf("code %d, text %q: %s", r.Code, r.Text, r.Stderr)
	}
	c := fs.call(0)
	if c.accept != "text/event-stream" || !core.Truthy(c.body["stream"]) {
		t.Errorf("accept = %q, stream = %v", c.accept, c.body["stream"])
	}
}

func TestOpenAIWrappedProviderError(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 400, openRouterWrapped("Request contains an invalid argument: temperature out of range.")
	})
	r := OpenAIAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("openai", fs.URL), Prompt: "P", Env: core.Obj{"OPENAI_API_KEY": "k"},
	})
	if r.Code != 1 || fs.count() != 1 {
		t.Fatalf("code %d, calls %d", r.Code, fs.count())
	}
	if !strings.Contains(r.Stderr, "Provider returned error") || !strings.Contains(r.Stderr, "temperature out of range") {
		t.Errorf("stderr = %q", r.Stderr)
	}

	// A raw that is not JSON is passed through as it is.
	plain := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 400, `{"error":{"message":"Provider returned error","metadata":{"raw":"upstream said no"}}}`
	})
	r = OpenAIAdapter.Invoke(InvokeOpts{Cfg: cfgFor("openai", plain.URL), Prompt: "P", Env: core.Obj{"OPENAI_API_KEY": "k"}})
	if !strings.Contains(r.Stderr, "upstream said no") {
		t.Errorf("stderr = %q", r.Stderr)
	}
}

func TestOpenAIModelGoneMessage(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.method == "GET" {
			return 404, `{"error":{"message":"model list is unavailable"}}`
		}
		return 404, `{"error":{"message":"The model ` + "`x`" + ` does not exist"}}`
	})
	r := OpenAIAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("openai", fs.URL), Prompt: "P", Model: "x", Env: core.Obj{"OPENAI_API_KEY": "k"},
	})
	for i := 0; i < fs.count(); i++ {
		if c := fs.call(i); !strings.HasPrefix(c.path, "/v1/") {
			t.Errorf("a bare form was tried: %s", c.path)
		}
	}
	if r.Code != 1 || !strings.HasPrefix(r.Stderr, `404 the model "x" is not available to this key (and neither is "gpt-`) {
		t.Errorf("stderr = %q", r.Stderr)
	}
	if !strings.Contains(r.Stderr, "The model") {
		t.Errorf("the provider's own words are missing: %q", r.Stderr)
	}
}

func TestOpenAIWebResearch(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"status":"completed","output":[{"type":"web_search_call"},{"type":"message","content":` +
			`[{"type":"output_text","text":` + mustJSON(testAnswer) + `,"annotations":[{"type":"url_citation","url":"https://e.org/2","title":"Two"}]}]}]}`
	})
	r := OpenAIInvoke(InvokeOpts{
		Cfg: cfgFor("openai", fs.URL), Prompt: "P", Model: "gpt-5.6",
		Env: core.Obj{"OPENAI_API_KEY": "k"}, Web: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	c := fs.call(0)
	if c.path != "/v1/responses" {
		t.Errorf("path = %q", c.path)
	}
	if want := (core.Arr{core.Obj{"type": "web_search"}}); !reflect.DeepEqual(c.body["tools"], want) {
		t.Errorf("tools = %v", c.body["tools"])
	}
	if !core.Truthy(c.body["stream"]) {
		t.Errorf("stream = %v", c.body["stream"])
	}
	if want := ([]Source{{URL: "https://e.org/2", Title: "Two"}}); !reflect.DeepEqual(r.Sources, want) {
		t.Errorf("sources = %v", r.Sources)
	}

	// A failed response is its own words, not an empty answer.
	out, err := OpenAIWebSpec.ReadText(core.Obj{"status": "failed", "error": core.Obj{"message": "upstream exploded"}})
	if err != nil || out.Error != "upstream exploded" {
		t.Errorf("failed readText = %+v, %v", out, err)
	}

	// Without web, the Chat Completions path is the one called.
	chat := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, answerBody() })
	OpenAIInvoke(InvokeOpts{Cfg: cfgFor("openai", chat.URL), Prompt: "P", Model: "gpt-x", Env: core.Obj{"OPENAI_API_KEY": "k"}})
	if got := chat.call(0).path; got != "/v1/chat/completions" {
		t.Errorf("non-web path = %q", got)
	}
}

func TestMaxTokensOverridePerWireShape(t *testing.T) {
	// No override: every caller that configures nothing still gets the default.
	d := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, answerBody() })
	CompatibleAdapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", d.URL), Prompt: "P", Model: "m", NoStream: true})
	if got := core.Num(d.call(0).body, "max_tokens"); got != MaxOutputTokens {
		t.Errorf("default max_tokens = %v", got)
	}

	// An override, on each wire shape that carries the ceiling.
	o := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, answerBody() })
	OpenAIAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("openai", o.URL), Prompt: "P", Model: "gpt-x", Env: core.Obj{"OPENAI_API_KEY": "k"}, MaxTokens: 48000,
	})
	if got := core.Num(o.call(0).body, "max_completion_tokens"); got != 48000 {
		t.Errorf("max_completion_tokens = %v", got)
	}

	a := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"content":[{"type":"text","text":` + mustJSON(testAnswer) + `}],"stop_reason":"end_turn"}`
	})
	AnthropicAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("anthropic", a.URL), Prompt: "P", Env: core.Obj{"ANTHROPIC_API_KEY": "k"}, MaxTokens: 48000,
	})
	if got := core.Num(a.call(0).body, "max_tokens"); got != 48000 {
		t.Errorf("anthropic max_tokens = %v", got)
	}

	g := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, geminiAnswerBody() })
	GeminiAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("gemini", g.URL), Prompt: "P", Model: "gemini-z", Env: core.Obj{"GEMINI_API_KEY": "k"}, MaxTokens: 48000,
	})
	if got := core.Num(core.Sub(g.call(0).body, "generationConfig"), "maxOutputTokens"); got != 48000 {
		t.Errorf("maxOutputTokens = %v", got)
	}
}

// openRouterWrapped is a 400 as OpenRouter relays Gemini's own refusal: the words are in
// metadata.raw (JSON in a string), the outer message generic.
func openRouterWrapped(providerMessage string) string {
	raw := mustJSON(core.Obj{"error": core.Obj{
		"code": float64(400), "message": providerMessage, "status": "INVALID_ARGUMENT",
	}})
	return mustJSON(core.Obj{"error": core.Obj{
		"message": "Provider returned error", "code": float64(400),
		"metadata": core.Obj{"raw": raw, "provider_name": "Google AI Studio"},
	}})
}
