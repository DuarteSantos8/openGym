/* The Anthropic Messages adapter: request shape, text, sources, stream folding and refusals.
   Ported from the anthropic cases of api/test/adapters-http.test.js. */

package coachhttp

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"app/coachkit"
	"app/core"
)

func TestAnthropicMessagesRequest(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"content":[{"type":"text","text":"{\"a\":"},{"type":"text","text":"1}"}],"stop_reason":"end_turn"}`
	})
	env := core.Obj{"ANTHROPIC_API_KEY": "sk-ant-1"}
	r := AnthropicAdapter.Invoke(InvokeOpts{Cfg: cfgFor("anthropic", fs.URL), Prompt: "P", Env: env})
	if r.Code != 0 || r.Text != `{"a":1}` {
		t.Fatalf("code %d, text %q: %s", r.Code, r.Text, r.Stderr)
	}
	c := fs.call(0)
	if c.path != "/v1/messages" || c.query != "" {
		t.Errorf("url = %s?%s", c.path, c.query)
	}
	if got := c.headers.Get("x-api-key"); got != "sk-ant-1" {
		t.Errorf("x-api-key = %q", got)
	}
	if got := c.headers.Get("anthropic-version"); got != AnthropicVersion || AnthropicVersion != "2023-06-01" {
		t.Errorf("anthropic-version = %q", got)
	}
	if got := c.headers.Get("anthropic-dangerous-direct-browser-access"); got != "true" {
		t.Errorf("browser access header = %q", got)
	}
	if got := core.Str(c.body, "model"); got != HTTPProviders["anthropic"].DefaultModel {
		t.Errorf("model = %q", got)
	}
	if got, _ := c.body["system"].(string); got != coachkit.SystemPrompt {
		t.Errorf("system = %v", c.body["system"])
	}
	wantMessages := core.Arr{core.Obj{"role": "user", "content": "P"}}
	if !reflect.DeepEqual(c.body["messages"], wantMessages) {
		t.Errorf("messages = %v", c.body["messages"])
	}
	if got := core.Num(c.body, "max_tokens"); got < 8000 {
		t.Errorf("max_tokens = %v", got)
	}

	// The rules block is marked cacheable when a job adds its own system half.
	AnthropicAdapter.Invoke(InvokeOpts{Cfg: cfgFor("anthropic", fs.URL), Prompt: "P", System: "S", Env: env})
	wantSystem := core.Arr{core.Obj{
		"type": "text", "text": coachkit.SystemPrompt + "\n\nS",
		"cache_control": core.Obj{"type": "ephemeral"},
	}}
	if got := fs.call(1).body["system"]; !reflect.DeepEqual(got, wantSystem) {
		t.Errorf("system block = %v", got)
	}
}

func TestAnthropicRefusalAndCutOff(t *testing.T) {
	refused := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"content":[],"stop_reason":"refusal","stop_details":{"explanation":"policy"}}`
	})
	r := AnthropicAdapter.Invoke(InvokeOpts{Cfg: cfgFor("anthropic", refused.URL), Prompt: "P", Env: core.Obj{"ANTHROPIC_API_KEY": "k"}})
	if r.Code != 1 || !strings.Contains(r.Stderr, "declined") || !strings.Contains(r.Stderr, "policy") {
		t.Errorf("refusal = %+v", r)
	}
	cut := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"content":[{"type":"text","text":"{\"coach_contract\":1,"}],"stop_reason":"max_tokens"}`
	})
	r = AnthropicAdapter.Invoke(InvokeOpts{Cfg: cfgFor("anthropic", cut.URL), Prompt: "P", Env: core.Obj{"ANTHROPIC_API_KEY": "k"}})
	if r.Code != 1 || !strings.Contains(r.Stderr, "cut off at the output limit") {
		t.Errorf("cut off = %+v", r)
	}
	// A paused web search is an error the person can act on, not an empty answer.
	paused := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"content":[],"stop_reason":"pause_turn"}`
	})
	r = AnthropicAdapter.Invoke(InvokeOpts{Cfg: cfgFor("anthropic", paused.URL), Prompt: "P", Env: core.Obj{"ANTHROPIC_API_KEY": "k"}})
	if r.Code != 1 || !strings.Contains(r.Stderr, "took too long") {
		t.Errorf("pause_turn = %+v", r)
	}
}

func TestAnthropicWebSearch(t *testing.T) {
	cases := map[string]string{
		"claude-haiku-4-5":  "web_search_20250305",
		"claude-opus-4-6":   "web_search_20260209",
		"claude-sonnet-5-5": "web_search_20260209",
		"something-else":    "web_search_20250305",
	}
	for model, want := range cases {
		if got := WebSearchToolFor(model); got != want {
			t.Errorf("WebSearchToolFor(%q) = %q, want %q", model, got, want)
		}
	}

	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"content":[{"type":"text","text":` + mustJSON(testAnswer) + `,"citations":[{"url":"https://e.org/1","title":"One"}]}],"stop_reason":"end_turn"}`
	})
	r := AnthropicAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("anthropic", fs.URL), Prompt: "P", Model: "claude-sonnet-5-5",
		Env: core.Obj{"ANTHROPIC_API_KEY": "k"}, Web: true,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	wantTools := core.Arr{core.Obj{"type": "web_search_20260209", "name": "web_search", "max_uses": float64(3)}}
	if got := fs.call(0).body["tools"]; !reflect.DeepEqual(got, wantTools) {
		t.Errorf("tools = %v", got)
	}
	wantSources := []Source{{URL: "https://e.org/1", Title: "One"}}
	if !reflect.DeepEqual(r.Sources, wantSources) {
		t.Errorf("sources = %v", r.Sources)
	}
}

func TestAnthropicStreamFolded(t *testing.T) {
	ev := func(name string, data string) string { return "event: " + name + "\ndata: " + data + "\n\n" }
	sse := ev("message_start", `{"type":"message_start","message":{"id":"m1","role":"assistant","content":[]}}`) +
		ev("content_block_start", `{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`) +
		ev("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{\"coach_contract\":1,"}}`) +
		ev("ping", `{"type":"ping"}`) +
		ev("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"citations_delta","citation":{"type":"web_search_result_location","url":"https://example.org/a","title":"A"}}}`) +
		ev("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"\"nochange\":true,\"reading\":\"fine\"}"}}`) +
		ev("content_block_stop", `{"type":"content_block_stop","index":0}`) +
		ev("message_delta", `{"type":"message_delta","delta":{"stop_reason":"end_turn"}}`) +
		ev("message_stop", `{"type":"message_stop"}`)

	bodies := make(chan core.Obj, 4)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		bodies <- decodeBody(t, r)
		w.Header().Set("Content-Type", "text/event-stream")
		w.Write([]byte(sse))
	}))
	defer srv.Close()

	r := AnthropicAdapter.Invoke(InvokeOpts{Cfg: cfgFor("anthropic", srv.URL), Prompt: "P", Env: core.Obj{"ANTHROPIC_API_KEY": "k"}})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if r.Text != testAnswer {
		t.Errorf("text = %q", r.Text)
	}
	if got := <-bodies; !core.Truthy(got["stream"]) {
		t.Errorf("stream = %v", got["stream"])
	}
	wantSources := []Source{{URL: "https://example.org/a", Title: "A"}}
	if !reflect.DeepEqual(r.Sources, wantSources) {
		t.Errorf("sources = %v", r.Sources)
	}

	// Cut off at max_tokens is still a cut-off answer.
	cutSrv := sseServer(t, strings.ReplaceAll(sse, "end_turn", "max_tokens"))
	defer cutSrv.Close()
	r = AnthropicAdapter.Invoke(InvokeOpts{Cfg: cfgFor("anthropic", cutSrv.URL), Prompt: "P", Env: core.Obj{"ANTHROPIC_API_KEY": "k"}})
	if r.Code != 1 || !strings.Contains(r.Stderr, "cut off at the output limit") {
		t.Errorf("streamed cut off = %+v", r)
	}

	// An error event after the 200 is the error it names.
	overSrv := sseServer(t, ev("error", `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}`))
	defer overSrv.Close()
	zero := 0
	r = AnthropicAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("anthropic", overSrv.URL), Prompt: "P", Env: core.Obj{"ANTHROPIC_API_KEY": "k"},
		RetryDelayMs: &zero,
	})
	if r.Code != 1 || !strings.Contains(r.Stderr, "Overloaded") {
		t.Errorf("stream error = %+v", r)
	}
}

func TestAnthropicModelsAndCheck(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"data":[{"id":"claude-z"},{"id":"claude-a"}]}`
	})
	env := core.Obj{"ANTHROPIC_API_KEY": "sk-ant-1"}
	m := AnthropicAdapter.Models(cfgFor("anthropic", fs.URL), env, HTTPOpts{})
	if !m.OK || !reflect.DeepEqual(m.Models, []string{"claude-a", "claude-z"}) {
		t.Fatalf("models = %+v", m)
	}
	if got := fs.call(0).headers.Get("anthropic-version"); got != AnthropicVersion {
		t.Errorf("models anthropic-version = %q", got)
	}

	// Without a key the runtime is ready and the key is what is missing.
	none := AnthropicAdapter.Check(cfgFor("anthropic", "https://api.anthropic.com"), nil, HTTPOpts{Client: neverCalled(t)})
	if !none.OK || !none.NeedsKey {
		t.Errorf("check without key = %+v", none)
	}

	// With one it lists models, and the Runtime line names scheme, host and the count.
	client := clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		return jsonAnswer(200, `{"data":[{"id":"claude-a"}]}`), nil
	}))
	some := AnthropicAdapter.Check(cfgFor("anthropic", "https://api.anthropic.com"), env, HTTPOpts{Client: client})
	if !some.OK || some.Version != "HTTPS · api.anthropic.com · 1 models" {
		t.Errorf("check = %+v", some)
	}
}

func TestAnthropicModelSwapIsOneTry(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.method == "GET" {
			return 200, `{"data":[{"id":"claude-old"},{"id":"claude-older"}]}`
		}
		return 404, `{"type":"error","error":{"type":"not_found_error","message":"model: whatever"}}`
	})
	r := AnthropicAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("anthropic", fs.URL), Prompt: "P", Model: "claude-old",
		Env: core.Obj{"ANTHROPIC_API_KEY": "k"},
	})
	if r.Code != 1 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	var posted []string
	for i := 0; i < fs.count(); i++ {
		if c := fs.call(i); c.method == "POST" {
			posted = append(posted, core.Str(c.body, "model"))
		}
	}
	if want := []string{"claude-old", "claude-older"}; !reflect.DeepEqual(posted, want) {
		t.Errorf("posted models = %v", posted)
	}
	if !strings.HasPrefix(r.Stderr, `404 the model "claude-old" is not available to this key (and neither is "claude-older")`) {
		t.Errorf("stderr = %q", r.Stderr)
	}
}

// --- helpers shared by the adapter test files ---

// sseServer answers every POST with a text/event-stream body.
func sseServer(t *testing.T, sse string) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Write([]byte(sse))
	}))
}

// decodeBody is the JSON body a request carried, as Node sees it.
func decodeBody(t *testing.T, r *http.Request) core.Obj {
	t.Helper()
	raw, _ := io.ReadAll(r.Body)
	body := core.Obj{}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Errorf("request body is not JSON: %v", err)
	}
	return body
}
