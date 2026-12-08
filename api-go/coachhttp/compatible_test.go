/* The OpenAI-compatible endpoint against gateways that say no without saying why (#804), plus
   the request/answer cases the compatible adapter owns in api/test/adapters-http.test.js.

   What is asserted: the adapter finds a request shape the gateway accepts within a bounded number
   of tries, remembers it per endpoint and model, and when nothing works hands back the gateway's
   own words. */

package coachhttp

import (
	"net/http"
	"reflect"
	"strings"
	"testing"

	"app/coachkit"
	"app/core"
)

const genericRefusal = "The request could not be processed. Please check the request parameters."

const reasoningRefusal = "JSON schema decoding does not yet support an active reasoning envelope; select the model's native non-reasoning mode explicitly"

// The words each rule answers with when the gateway is told to say them.
var gatewayWords = map[string]string{
	"closedSchema":     "For 'object' type, 'additionalProperties' must be explicitly set to false",
	"portableSchema":   "Invalid schema for response_format: array schema missing items",
	"noSchema":         "response_format type 'json_schema' is not supported",
	"noJsonMode":       "response_format is not supported by this model",
	"completionTokens": "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
	"legacyTokens":     "Unrecognized request argument supplied: max_completion_tokens",
	"noStream":         "Unknown field: stream",
	"noTemperature":    "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.",
}

// Each rule: true when the gateway refuses the body.
var gatewayRules = map[string]func(core.Obj) bool{
	"closedSchema": func(b core.Obj) bool {
		s := schemaOf(b)
		if s == nil {
			return false
		}
		for _, p := range strictProblems(s) {
			if strings.Contains(p, "additionalProperties") {
				return true
			}
		}
		return false
	},
	"portableSchema": func(b core.Obj) bool {
		s := schemaOf(b)
		return s != nil && len(strictProblems(s)) > 0
	},
	"noSchema":         func(b core.Obj) bool { return schemaOf(b) != nil },
	"noJsonMode":       func(b core.Obj) bool { _, has := b["response_format"]; return has },
	"completionTokens": func(b core.Obj) bool { _, has := b["max_tokens"]; return has },
	"legacyTokens":     func(b core.Obj) bool { _, has := b["max_completion_tokens"]; return has },
	"noStream":         func(b core.Obj) bool { _, has := b["stream"]; return has },
	"noTemperature":    func(b core.Obj) bool { _, has := b["temperature"]; return has },
}

// newGateway is a gateway that enforces `rules` and answers a broken one generically unless
// `say` is set.
func newGateway(t *testing.T, rules []string, say bool) *fakeServer {
	t.Helper()
	return newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.method == "GET" {
			return 200, `{"data":[{"id":"gpt-6.1-sol"}]}`
		}
		for _, name := range rules {
			if gatewayRules[name](c.body) {
				msg := genericRefusal
				if say {
					msg = gatewayWords[name]
				}
				return 400, mustJSON(core.Obj{"error": core.Obj{
					"message": msg, "type": "invalid_request_error", "code": nil,
				}})
			}
		}
		return 200, answerBody()
	})
}

// schemaOf is the json_schema a request carries, if any.
func schemaOf(b core.Obj) core.Obj {
	rf := core.Sub(b, "response_format")
	if core.Str(rf, "type") != "json_schema" {
		return nil
	}
	return core.Sub(core.Sub(rf, "json_schema"), "schema")
}

func typeIncludes(o core.Obj, want string) bool {
	for _, v := range core.List(o, "type") {
		if s, ok := v.(string); ok && s == want {
			return true
		}
	}
	return false
}

// strictProblems walks a JSON schema the way a strict validator does: every object closed, every
// array typed, one type per node.
func strictProblems(node any) []string {
	return strictProblemsAt(node, "$")
}

func strictProblemsAt(node any, at string) []string {
	o, ok := node.(core.Obj)
	if !ok {
		return nil
	}
	var out []string
	if _, isUnion := o["type"].(core.Arr); isUnion {
		out = append(out, at+": type unions are not supported")
	}
	if (core.Str(o, "type") == "object" || typeIncludes(o, "object")) && o["additionalProperties"] != false {
		out = append(out, at+": additionalProperties must be false")
	}
	if (core.Str(o, "type") == "array" || typeIncludes(o, "array")) && o["items"] == nil {
		out = append(out, at+": array schema missing items")
	}
	for k, v := range core.Sub(o, "properties") {
		out = append(out, strictProblemsAt(v, at+"."+k)...)
	}
	if items := o["items"]; items != nil {
		out = append(out, strictProblemsAt(items, at+"[]")...)
	}
	return out
}

// compatAsk is the request the phone sends a compatible endpoint: unstreamed, so the ladder runs
// on the request shape alone.
func compatAsk(base, model string) InvokeOpts {
	return InvokeOpts{
		Cfg: cfgFor("compatible", base), Prompt: "P", System: "S",
		Schema: coachkit.ReviewSchema, Model: model, NoStream: true,
	}
}

func zeroDelay() *int { n := 0; return &n }

func TestCompatibleRequestAsAStrictGatewaySeesIt(t *testing.T) {
	f := newGateway(t, nil, false)
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	c := f.call(0)
	// The /v1 in the base is not doubled.
	if c.path != "/v1/chat/completions" {
		t.Errorf("path = %q", c.path)
	}
	if got := core.Num(c.body, "max_tokens"); got != 16000 {
		t.Errorf("max_tokens = %v", got)
	}
	if got := core.Num(c.body, "temperature"); got != 0 {
		t.Errorf("temperature = %v", got)
	}
	if got := core.Str(core.Sub(c.body, "response_format"), "type"); got != "json_schema" {
		t.Errorf("response_format = %v", c.body["response_format"])
	}
	// The flat schema is what a strict gateway trips on: open objects, a union with an untyped
	// array.
	if len(strictProblems(schemaOf(c.body))) == 0 {
		t.Error("the review schema has no strict problems")
	}
	for _, k := range []string{"stream", "n", "tools", "seed"} {
		if _, has := c.body[k]; has {
			t.Errorf("%s was sent", k)
		}
	}
}

func TestCompatibleStrictSchemaFallback(t *testing.T) {
	f := newGateway(t, []string{"closedSchema"}, false)
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 {
		t.Fatalf("calls = %d", f.count())
	}
	if got := schemaOf(f.call(1).body)["additionalProperties"]; got != false {
		t.Errorf("strict copy = %v", schemaOf(f.call(1).body))
	}
}

func TestCompatibleNonReasoningAfterExplicitRefusal(t *testing.T) {
	for _, status := range []int{400, 502} {
		f := newFakeServer(t, func(n int, c wireCall) (int, string) {
			b := c.body
			if s := schemaOf(b); s == nil || s["additionalProperties"] != false {
				return 400, `{"error":{"message":"named properties require additionalProperties:false"}}`
			}
			if b["enable_thinking"] != false {
				return status, mustJSON(core.Obj{"error": core.Obj{"message": reasoningRefusal}})
			}
			return 200, answerBody()
		})
		opts := compatAsk(f.URL+"/v1", "gpt-6.1-sol")
		opts.RetryDelayMs = zeroDelay()
		r := CompatibleAdapter.Invoke(opts)
		if r.Code != 0 {
			t.Fatalf("%d: code %d: %s", status, r.Code, r.Stderr)
		}
		if f.count() != 3 {
			t.Fatalf("%d: calls = %d (original, strict schema, then non-reasoning; no identical retries)", status, f.count())
		}
		if _, has := f.call(0).body["enable_thinking"]; has {
			t.Error("the first request already carried enable_thinking")
		}
		if f.call(2).body["enable_thinking"] != false {
			t.Errorf("third call = %v", f.call(2).body)
		}
		if got := core.Str(core.Sub(f.call(2).body, "response_format"), "type"); got != "json_schema" {
			t.Errorf("third call response_format = %v", f.call(2).body["response_format"])
		}
		if got := CompatProfile("compatible", opts.Cfg, "gpt-6.1-sol"); !reflect.DeepEqual(got, []string{"strict", "non_reasoning"}) {
			t.Errorf("profile = %v", got)
		}
		// The working mode is remembered.
		before := f.count()
		if r := CompatibleAdapter.Invoke(opts); r.Code != 0 || f.count()-before != 1 {
			t.Errorf("remembered: code %d, calls %d", r.Code, f.count()-before)
		}
	}
}

func TestCompatibleInBandReasoningRefusal(t *testing.T) {
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.body["enable_thinking"] != false {
			return 200, "data: " + mustJSON(core.Obj{"error": core.Obj{"message": reasoningRefusal}}) + "\n\ndata: [DONE]\n\n"
		}
		return 200, answerBody()
	})
	opts := compatAsk(f.URL+"/v1", "gpt-6.1-sol")
	opts.NoStream = false
	opts.RetryDelayMs = zeroDelay()
	r := CompatibleAdapter.Invoke(opts)
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 {
		t.Fatalf("calls = %d", f.count())
	}
	if f.call(1).body["enable_thinking"] != false || !core.Truthy(f.call(1).body["stream"]) {
		t.Errorf("second call = %v", f.call(1).body)
	}
}

func TestCompatibleReasoningRefusalStopsAfterOneFallback(t *testing.T) {
	for _, message := range []string{reasoningRefusal, "upstream unavailable"} {
		f := newFakeServer(t, func(n int, c wireCall) (int, string) {
			return 502, mustJSON(core.Obj{"error": core.Obj{"message": message}})
		})
		opts := compatAsk(f.URL+"/v1", "gpt-6.1-sol")
		opts.RetryDelayMs = zeroDelay()
		r := CompatibleAdapter.Invoke(opts)
		if r.Code != 1 {
			t.Fatalf("%q: code %d", message, r.Code)
		}
		want := 3
		if message == reasoningRefusal {
			want = 2
		}
		if f.count() != want {
			t.Errorf("%q: calls = %d, want %d", message, f.count(), want)
		}
		if message != reasoningRefusal {
			for i := 0; i < f.count(); i++ {
				if _, has := f.call(i).body["enable_thinking"]; has {
					t.Error("a generic 502 changed the native reasoning mode")
				}
			}
		}
	}
}

func TestCompatibleSchemaFallsBackToPlainJSONMode(t *testing.T) {
	f := newGateway(t, []string{"portableSchema"}, false)
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	last := f.call(f.count() - 1).body
	if want := (core.Obj{"type": "json_object"}); !reflect.DeepEqual(last["response_format"], want) {
		t.Errorf("response_format = %v", last["response_format"])
	}
	if got := core.Num(last, "temperature"); got != 0 {
		t.Errorf("nothing else was given up on the way: temperature = %v", got)
	}
	if got := core.Num(last, "max_tokens"); got != 16000 {
		t.Errorf("max_tokens = %v", got)
	}
}

func TestCompatibleCompletionTokensField(t *testing.T) {
	for _, say := range []bool{false, true} {
		f := newGateway(t, []string{"completionTokens"}, say)
		r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
		if r.Code != 0 {
			t.Fatalf("say=%v: code %d: %s", say, r.Code, r.Stderr)
		}
		last := f.call(f.count() - 1).body
		if got := core.Num(last, "max_completion_tokens"); got != 16000 {
			t.Errorf("say=%v: max_completion_tokens = %v", say, got)
		}
		if _, has := last["max_tokens"]; has {
			t.Errorf("say=%v: max_tokens was sent", say)
		}
		if say {
			if f.count() != 2 {
				t.Errorf("told in words: calls = %d", f.count())
			}
			if got := core.Str(core.Sub(last, "response_format"), "type"); got != "json_schema" {
				t.Errorf("the schema was given up: %v", last["response_format"])
			}
		}
	}
}

func TestCompatibleTemperatureRemoved(t *testing.T) {
	for _, say := range []bool{false, true} {
		f := newGateway(t, []string{"noTemperature"}, say)
		r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
		if r.Code != 0 {
			t.Fatalf("say=%v: code %d: %s", say, r.Code, r.Stderr)
		}
		if _, has := f.call(f.count() - 1).body["temperature"]; has {
			t.Errorf("say=%v: temperature survived", say)
		}
		if say && f.count() != 2 {
			t.Errorf("told in words: calls = %d", f.count())
		}
	}
}

func TestCompatibleNoJSONMode(t *testing.T) {
	f := newGateway(t, []string{"noJsonMode"}, false)
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	last := f.call(f.count() - 1).body
	if _, has := last["response_format"]; has {
		t.Errorf("response_format survived: %v", last["response_format"])
	}
	messages := core.List(last, "messages")
	first, _ := messages[0].(core.Obj)
	if !strings.Contains(core.Str(first, "content"), "JSON") {
		t.Errorf("JSON is not asked for in the prompt: %v", first)
	}
}

func TestCompatibleSeveralRefusalsBounded(t *testing.T) {
	f := newGateway(t, []string{"portableSchema", "completionTokens", "noTemperature"}, false)
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() > 6 {
		t.Errorf("calls = %d", f.count())
	}
	for i := 0; i < f.count(); i++ {
		if _, has := f.call(i).body["enable_thinking"]; has {
			t.Error("generic errors never change native reasoning mode")
		}
	}
}

func TestCompatibleProfileRemembered(t *testing.T) {
	f := newGateway(t, []string{"portableSchema", "noTemperature"}, false)
	opts := compatAsk(f.URL+"/v1", "gpt-6.1-sol")
	if r := CompatibleAdapter.Invoke(opts); r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if learnt := CompatProfile("compatible", opts.Cfg, "gpt-6.1-sol"); len(learnt) == 0 {
		t.Fatal("no profile was kept")
	}
	// The next job goes straight to the shape that worked.
	before := f.count()
	if r := CompatibleAdapter.Invoke(opts); r.Code != 0 || f.count()-before != 1 {
		t.Errorf("the shape that worked was not remembered: code %d, calls %d", r.Code, f.count()-before)
	}
	// Another model on the same endpoint starts from the full request again.
	other := opts
	other.Model = "other-model"
	other.Schema = coachkit.AskSchema
	before = f.count()
	if r := CompatibleAdapter.Invoke(other); r.Code != 0 {
		t.Fatalf("other model: %s", r.Stderr)
	}
	first := f.call(before).body
	if got := core.Num(first, "temperature"); got != 0 {
		t.Errorf("other model temperature = %v", got)
	}
	if got := core.Str(core.Sub(first, "response_format"), "type"); got != "json_schema" {
		t.Errorf("other model response_format = %v", first["response_format"])
	}
}

func TestCompatibleProfileHandedIn(t *testing.T) {
	f := newGateway(t, []string{"portableSchema", "noTemperature"}, false)
	cfg := cfgFor("compatible", f.URL+"/v1")
	RememberCompatProfile("compatible", cfg, "gpt-6.1-sol", []string{"json_object", "temperature"})
	opts := compatAsk(f.URL+"/v1", "gpt-6.1-sol")
	if r := CompatibleAdapter.Invoke(opts); r.Code != 0 || f.count() != 1 {
		t.Errorf("code %d, calls %d", r.Code, f.count())
	}
	// Junk in the file is ignored, not sent.
	RememberCompatProfile("compatible", cfg, "gpt-6.1-sol", []string{"nope"})
	if got := CompatProfile("compatible", cfg, "gpt-6.1-sol"); got != nil {
		t.Errorf("profile = %v", got)
	}
}

func TestCompatibleNothingWorks(t *testing.T) {
	f := newGateway(t, []string{"noTemperature", "noJsonMode", "legacyTokens", "completionTokens"}, false)
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-6.1-sol"))
	if r.Code != 1 || !strings.HasPrefix(r.Stderr, "400 ") || !strings.Contains(r.Stderr, genericRefusal) {
		t.Errorf("stderr = %q", r.Stderr)
	}
	if f.count() > 6 {
		t.Errorf("calls = %d", f.count())
	}
}

func TestOpenAINoBlindRetryForAbsentParameter(t *testing.T) {
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 400, `{"error":{"message":"temperature must be between 0 and 2"}}`
	})
	r := OpenAIAdapter.Invoke(InvokeOpts{Cfg: cfgFor("openai", f.URL), Prompt: "P", Env: core.Obj{"OPENAI_API_KEY": "k"}})
	if r.Code != 1 || f.count() != 1 || !strings.HasPrefix(r.Stderr, "400 temperature") {
		t.Errorf("code %d, calls %d, %q", r.Code, f.count(), r.Stderr)
	}
}

func TestOpenAINeverWalksTheGenericLadder(t *testing.T) {
	calls := 0
	client := clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		return jsonAnswer(400, mustJSON(core.Obj{"error": core.Obj{"message": genericRefusal}})), nil
	}))
	r := OpenAIAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("openai", "https://api.openai.com"), Prompt: "P",
		Env: core.Obj{"OPENAI_API_KEY": "k"}, Schema: coachkit.ReviewSchema, Client: client,
	})
	if r.Code != 1 || calls != 1 {
		t.Errorf("code %d, calls %d", r.Code, calls)
	}
}

func TestCompatibleReasoningModelsAskRightFirst(t *testing.T) {
	// Azure OpenAI and OpenAI reasoning models get max_completion_tokens from the first request.
	for _, model := range []string{"gpt-5.4-mini", "o4-mini"} {
		f := newGateway(t, []string{"completionTokens"}, true)
		r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", model))
		if r.Code != 0 {
			t.Fatalf("%s: code %d: %s", model, r.Code, r.Stderr)
		}
		if f.count() != 1 {
			t.Errorf("%s: asked %d times, should be right the first time", model, f.count())
		}
		if got := core.Num(f.call(0).body, "max_completion_tokens"); got != 16000 {
			t.Errorf("%s: max_completion_tokens = %v", model, got)
		}
		if _, has := f.call(0).body["max_tokens"]; has {
			t.Errorf("%s: max_tokens was sent", model)
		}
	}
	// A reasoning model takes only its default temperature, so none is sent.
	f := newGateway(t, nil, false)
	CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-5.4-mini"))
	if _, has := f.call(0).body["temperature"]; has {
		t.Errorf("a reasoning model got a temperature: %v", f.call(0).body)
	}
	// Ollama, LM Studio and OpenRouter's vendor/model names keep max_tokens and temperature 0.
	for _, model := range []string{"llama3.1:8b", "openai/gpt-5", "qwen2.5:3b"} {
		g := newGateway(t, nil, false)
		CompatibleAdapter.Invoke(compatAsk(g.URL+"/v1", model))
		if got := core.Num(g.call(0).body, "max_tokens"); got != 16000 {
			t.Errorf("%s: max_tokens = %v", model, got)
		}
		if got := core.Num(g.call(0).body, "temperature"); got != 0 {
			t.Errorf("%s: temperature = %v", model, got)
		}
	}
}

func TestCompatibleExactOpenAITokenFieldRefusal(t *testing.T) {
	openAIWords := gatewayWords["completionTokens"]
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if _, has := c.body["max_tokens"]; has {
			return 400, mustJSON(core.Obj{"error": core.Obj{
				"message": openAIWords, "type": "invalid_request_error",
				"param": "max_tokens", "code": "unsupported_parameter",
			}})
		}
		return 200, answerBody()
	})
	cfg := cfgFor("compatible", f.URL+"/v1")
	// A model name the guess does not know, on a host it does not know.
	opts := compatAsk(f.URL+"/v1", "company-gpt")
	r := CompatibleAdapter.Invoke(opts)
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 {
		t.Errorf("calls = %d, want one retry", f.count())
	}
	if got := core.Num(f.call(1).body, "max_completion_tokens"); got != 16000 {
		t.Errorf("second call = %v", f.call(1).body)
	}
	if got := CompatProfile("compatible", cfg, "company-gpt"); !reflect.DeepEqual(got, []string{"tokens"}) {
		t.Errorf("profile = %v", got)
	}
	before := f.count()
	if r := CompatibleAdapter.Invoke(opts); r.Code != 0 || f.count()-before != 1 {
		t.Errorf("the next job asks once: code %d, calls %d", r.Code, f.count()-before)
	}
}

func TestCompatibleWrongTokenGuessUndoneOnce(t *testing.T) {
	// An old server that only knows max_tokens, serving a model named like a reasoning one.
	f := newGateway(t, []string{"legacyTokens"}, true)
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "gpt-5-local"))
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 || core.Num(f.call(1).body, "max_tokens") != 16000 {
		t.Errorf("calls = %d, second = %v", f.count(), f.call(1).body)
	}

	// A profile saved by an earlier build (tokens swapped from max_tokens) now points the wrong
	// way for a model the first guess already sends max_completion_tokens to: one more try, never
	// a loop.
	g := newGateway(t, []string{"completionTokens"}, true)
	cfg := cfgFor("compatible", g.URL+"/v1")
	RememberCompatProfile("compatible", cfg, "gpt-5.4-mini", []string{"tokens"})
	r = CompatibleAdapter.Invoke(compatAsk(g.URL+"/v1", "gpt-5.4-mini"))
	if r.Code != 0 {
		t.Fatalf("undo: code %d: %s", r.Code, r.Stderr)
	}
	if g.count() != 2 || core.Num(g.call(1).body, "max_completion_tokens") != 16000 {
		t.Errorf("undo calls = %d, second = %v", g.count(), g.call(1).body)
	}
	if got := CompatProfile("compatible", cfg, "gpt-5.4-mini"); got != nil {
		t.Errorf("the profile is not clean again: %v", got)
	}

	// A server that refuses both fields: bounded, and its words come back.
	h := newGateway(t, []string{"legacyTokens", "completionTokens"}, true)
	r = CompatibleAdapter.Invoke(compatAsk(h.URL+"/v1", "gpt-5.4-mini"))
	if r.Code != 1 || h.count() > 3 {
		t.Errorf("both refused: code %d, calls %d", r.Code, h.count())
	}
}

func TestCompatibleStreamRefusalRemembered(t *testing.T) {
	f := newGateway(t, []string{"noStream"}, false)
	opts := compatAsk(f.URL+"/v1", "gpt-6.1-sol")
	opts.NoStream = false
	r := CompatibleAdapter.Invoke(opts)
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 || !core.Truthy(f.call(0).body["stream"]) || core.Truthy(f.call(1).body["stream"]) {
		t.Fatalf("calls = %d", f.count())
	}
	if got := core.Str(core.Sub(f.call(1).body, "response_format"), "type"); got != "json_schema" {
		t.Errorf("nothing else was given up for it: %v", f.call(1).body["response_format"])
	}
	before := f.count()
	CompatibleAdapter.Invoke(opts)
	if f.count()-before != 1 || f.call(f.count() - 1).body["stream"] != nil {
		t.Errorf("the next job does not go straight to the unstreamed request")
	}
}

func TestCompatibleJSONModeFallback(t *testing.T) {
	// No schema asked for: the body carries json_object, and a server that refuses it gets the
	// plain request.
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 400, `{"error":{"message":"response_format is not supported"}}`
		}
		return 200, answerBody()
	})
	r := CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", f.URL+"/v1"), Prompt: "P", Model: "llama3", NoStream: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 {
		t.Fatalf("calls = %d", f.count())
	}
	if _, has := f.call(0).body["response_format"]; !has {
		t.Error("the first request carried no response_format")
	}
	if _, has := f.call(1).body["response_format"]; has {
		t.Errorf("the second request still carried one: %v", f.call(1).body["response_format"])
	}
}

func TestCompatibleWrappedSchemaRefusal(t *testing.T) {
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 400, openRouterWrapped("The specified schema produces a constraint that has too many states for serving.")
		}
		return 200, answerBody()
	})
	schema := core.Obj{"type": "object", "properties": core.Obj{"coach_contract": core.Obj{"type": "integer"}}}
	r := CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", f.URL+"/v1"), Prompt: "P", Schema: schema,
		Model: "google/gemini-2.5-flash-lite", NoStream: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 {
		t.Fatalf("calls = %d", f.count())
	}
	if got := core.Str(core.Sub(f.call(0).body, "response_format"), "type"); got != "json_schema" {
		t.Errorf("first response_format = %v", f.call(0).body["response_format"])
	}
	if want := (core.Obj{"type": "json_object"}); !reflect.DeepEqual(f.call(1).body["response_format"], want) {
		t.Errorf("second response_format = %v", f.call(1).body["response_format"])
	}
}

func TestCompatibleMiniMaxUnionTypeRefusal(t *testing.T) {
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 400, `{"error":{"message":"invalid params, Mismatch type string with value array \"at index 19932: mismatched type with value\""}}`
		}
		return 200, answerBody()
	})
	schema := core.Obj{"type": "object", "properties": core.Obj{"after": core.Obj{"type": core.Arr{"number", "string"}}}}
	r := CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", f.URL+"/v1"), Prompt: "P", Schema: schema,
		Model: "MiniMax-M2", NoStream: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 2 {
		t.Fatalf("calls = %d", f.count())
	}
	if want := (core.Obj{"type": "json_object"}); !reflect.DeepEqual(f.call(1).body["response_format"], want) {
		t.Errorf("second response_format = %v", f.call(1).body["response_format"])
	}

	// An "invalid params" 400 that is not a type mismatch keeps the JSON mode, and loses the
	// temperature instead.
	g := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 400, `{"error":{"message":"invalid params, temperature out of range"}}`
		}
		return 200, answerBody()
	})
	simple := core.Obj{"type": "object", "properties": core.Obj{"a": core.Obj{"type": "string"}}}
	r = CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", g.URL+"/v1"), Prompt: "P", Schema: simple,
		Model: "MiniMax-M2-temp", NoStream: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if got := core.Str(core.Sub(g.call(1).body, "response_format"), "type"); got != "json_schema" {
		t.Errorf("response_format = %v", g.call(1).body["response_format"])
	}
	if _, has := g.call(1).body["temperature"]; has {
		t.Errorf("temperature survived: %v", g.call(1).body)
	}
}

func TestCompatibleStrictSchemaThenPlainJSON(t *testing.T) {
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		switch n {
		case 1:
			return 400, `{"error":{"message":"output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false"}}`
		case 2:
			return 400, `{"error":{"message":"response_format is not supported"}}`
		}
		return 200, answerBody()
	})
	r := CompatibleAdapter.Invoke(compatAsk(f.URL+"/v1", "anthropic/claude-haiku"))
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if f.count() != 3 {
		t.Fatalf("calls = %d", f.count())
	}
	if got := core.Str(core.Sub(f.call(0).body, "response_format"), "type"); got != "json_schema" {
		t.Errorf("first = %v", f.call(0).body["response_format"])
	}
	if got := schemaOf(f.call(1).body)["additionalProperties"]; got != false {
		t.Errorf("second = %v", f.call(1).body["response_format"])
	}
	if want := (core.Obj{"type": "json_object"}); !reflect.DeepEqual(f.call(2).body["response_format"], want) {
		t.Errorf("third = %v", f.call(2).body["response_format"])
	}
}

func TestCompatibleAdditionalPropertiesWithoutSchema(t *testing.T) {
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 400, `{"error":{"message":"output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false"}}`
	})
	r := CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", f.URL+"/v1"), Prompt: "P",
		Model: "anthropic/claude-haiku", NoStream: true,
	})
	if r.Code != 1 || !strings.HasPrefix(r.Stderr, "400 ") {
		t.Errorf("stderr = %q", r.Stderr)
	}
	for i := 0; i < f.count(); i++ {
		rf := core.Sub(f.call(i).body, "response_format")
		if core.Str(rf, "type") == "json_schema" {
			t.Error("a json_schema was invented for a request that had none")
		}
	}
	if f.count() > 2 {
		t.Errorf("calls = %d", f.count())
	}
}

func TestCompatibleEmbeddedErrorInA200(t *testing.T) {
	// #973: OpenRouter holds a slow call open and a refusal arrives as "200 OK" with { error }.
	f := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 200, `{"error":{"message":"Schema is too complex.","code":400,"metadata":{"error_type":"invalid_request"}}}`
		}
		return 200, answerBody()
	})
	r := CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", f.URL+"/v1"), Prompt: "P", Schema: coachkit.CreateSchema,
		Model: "anthropic/claude-sonnet-973", NoStream: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if got := core.Str(core.Sub(f.call(0).body, "response_format"), "type"); got != "json_schema" {
		t.Errorf("first response_format = %v", f.call(0).body["response_format"])
	}
	if want := (core.Obj{"type": "json_object"}); !reflect.DeepEqual(f.call(f.count() - 1).body["response_format"], want) {
		t.Errorf("last response_format = %v", f.call(f.count() - 1).body["response_format"])
	}
}

func TestCompatibleBaseURLKeyAndMaxTokens(t *testing.T) {
	f := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, answerBody() })
	// The configured base URL (with a trailing slash), max_tokens, and no Authorization header
	// when there is no key.
	r := CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", f.URL+"/"), Prompt: "P", Model: "llama3", NoStream: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	c := f.call(0)
	if c.path != "/v1/chat/completions" {
		t.Errorf("path = %q", c.path)
	}
	if got := c.headers.Get("Authorization"); got != "" {
		t.Errorf("authorization = %q", got)
	}
	if _, has := c.body["max_tokens"]; !has {
		t.Errorf("no max_tokens: %v", c.body)
	}
	if _, has := c.body["max_completion_tokens"]; has {
		t.Errorf("max_completion_tokens was sent: %v", c.body)
	}

	// …and with a key, it is sent.
	CompatibleAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", f.URL+"/"), Prompt: "P", Model: "llama3", NoStream: true,
		Env: core.Obj{"OPENAI_COMPAT_API_KEY": "compat-1"},
	})
	if got := f.call(1).headers.Get("Authorization"); got != "Bearer compat-1" {
		t.Errorf("authorization = %q", got)
	}
}

func TestHTTPAdaptersSpawnNothing(t *testing.T) {
	// From api/test/adapters.test.js: every provider the config offers has an HTTP adapter, and
	// it spawns no process.
	adapters := map[string]*Adapter{
		"anthropic": AnthropicAdapter, "openai": OpenAIAdapter, "gemini": GeminiAdapter,
		"minimax": MinimaxAdapter, "openrouter": OpenRouterAdapter, "compatible": CompatibleAdapter,
	}
	for _, id := range HTTPProviderIDs {
		a := adapters[id]
		if a == nil {
			t.Fatalf("%s: no adapter", id)
		}
		if a.Spawns || a.NeedsRuntime {
			t.Errorf("%s: spawns = %v, needsRuntime = %v", id, a.Spawns, a.NeedsRuntime)
		}
		if p := HTTPProviders[id]; p == nil || !p.HTTP {
			t.Errorf("%s is not described as an HTTP provider", id)
		}
	}
}
