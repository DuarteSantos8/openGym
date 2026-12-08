/* The shared HTTP adapter machinery. Ported from the providers.js and http.js cases of
   api/test/adapters-http.test.js and api/test/adapters-minimax.test.js that do not need the
   per-provider adapters, failure.js or pipeline.js. */

package coachhttp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"app/core"
)

const testAnswer = `{"coach_contract":1,"nochange":true,"reading":"fine"}`

func answerBody() string {
	return `{"choices":[{"message":{"content":` + mustJSON(testAnswer) + `},"finish_reason":"stop"}]}`
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

// --- a fake spec: the smallest spec that speaks Chat Completions, so the transport in http.go is
// exercised without the per-provider adapter units. ---

type specOpt func(*Spec)

func chatSpec(opts ...specOpt) *Spec {
	s := &Spec{
		ID:         "compatible",
		ModelsPath: "/v1/models",
		Path:       func(string) string { return "/v1/chat/completions" },
		Headers: func(key string) map[string]string {
			if key == "" {
				return nil
			}
			return map[string]string{"authorization": "Bearer " + key}
		},
		Body: func(b BodyArgs) core.Obj {
			body := core.Obj{
				"model":      b.Model,
				"max_tokens": float64(b.MaxTokens),
				"messages":   core.Arr{core.Obj{"role": "system", "content": "S"}, core.Obj{"role": "user", "content": b.Prompt}},
			}
			if b.Schema != nil {
				body["response_format"] = core.Obj{"type": "json_schema", "json_schema": core.Obj{"name": "coach_answer", "schema": b.Schema}}
			} else {
				body["response_format"] = core.Obj{"type": "json_object"}
			}
			return body
		},
		ErrorMessage: chatErrorMessage,
		ReadText:     chatReadText,
		ReadModels:   chatReadModels,
		Stream: &Stream{
			Body: func(b core.Obj) core.Obj { b["stream"] = true; return b },
			Fold: foldChatTest,
		},
	}
	for _, o := range opts {
		o(s)
	}
	return s
}

func chatErrorMessage(data any) string {
	o, ok := data.(core.Obj)
	if !ok {
		return ""
	}
	if e, ok := o["error"].(core.Obj); ok {
		return core.Str(e, "message")
	}
	s, _ := o["error"].(string)
	return s
}

func chatReadText(data any) (Text, error) {
	o, ok := data.(core.Obj)
	if !ok {
		return Text{}, errors.New("unexpected response shape")
	}
	choices := core.List(o, "choices")
	if len(choices) == 0 {
		return Text{Error: "the answer had no choices"}, nil
	}
	choice, _ := choices[0].(core.Obj)
	msg := core.Sub(choice, "message")
	return Text{Text: core.Str(msg, "content"), Truncated: core.Str(choice, "finish_reason") == "length"}, nil
}

func chatReadModels(data any) ([]string, error) {
	o, ok := data.(core.Obj)
	if !ok {
		return nil, errors.New("unexpected model list")
	}
	var out []string
	for _, m := range core.List(o, "data") {
		if mo, ok := m.(core.Obj); ok {
			out = append(out, core.Str(mo, "id"))
		}
	}
	return out, nil
}

func foldChatTest(events []Event) any {
	content := ""
	finish := ""
	any := false
	for _, e := range events {
		ev, ok := e.Data.(core.Obj)
		if !ok {
			continue
		}
		choices := core.List(ev, "choices")
		if len(choices) == 0 {
			continue
		}
		choice, _ := choices[0].(core.Obj)
		any = true
		delta := core.Sub(choice, "delta")
		if delta == nil {
			delta = core.Sub(choice, "message")
		}
		content += core.Str(delta, "content")
		if f := core.Str(choice, "finish_reason"); f != "" {
			finish = f
		}
	}
	if !any {
		return nil
	}
	return core.Obj{"choices": core.Arr{core.Obj{
		"message":       core.Obj{"content": content},
		"finish_reason": finish,
	}}}
}

func cfgFor(id, base string) core.Obj {
	return core.Obj{"providerOptions": core.Obj{id: core.Obj{"baseUrl": base}}}
}

func withID(id string) specOpt { return func(s *Spec) { s.ID = id } }

func noStreamOpt(s *Spec) { s.Stream = nil }

func withPath(p string) specOpt {
	return func(s *Spec) {
		s.Path = func(string) string { return p }
	}
}

// --- a recording httptest server ---

type wireCall struct {
	method  string
	path    string
	query   string
	accept  string
	headers http.Header
	body    core.Obj
}

type fakeServer struct {
	*httptest.Server
	mu    sync.Mutex
	calls []wireCall
}

func newFakeServer(t *testing.T, reply func(n int, c wireCall) (status int, body string)) *fakeServer {
	t.Helper()
	fs := &fakeServer{}
	fs.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		c := wireCall{
			method: r.Method, path: r.URL.Path, query: r.URL.RawQuery,
			accept: r.Header.Get("Accept"), headers: r.Header,
		}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &c.body)
		}
		fs.mu.Lock()
		fs.calls = append(fs.calls, c)
		n := len(fs.calls)
		fs.mu.Unlock()
		status, body := reply(n, c)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		io.WriteString(w, body)
	}))
	t.Cleanup(fs.Close)
	return fs
}

func (f *fakeServer) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.calls)
}

func (f *fakeServer) call(i int) wireCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls[i]
}

func (f *fakeServer) paths() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, len(f.calls))
	for i, c := range f.calls {
		out[i] = c.path
	}
	return out
}

// --- a fake transport ---

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func clientFor(f roundTrip) *http.Client { return &http.Client{Transport: f} }

func jsonAnswer(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(body)),
	}
}

func neverCalled(t *testing.T) *http.Client {
	t.Helper()
	return clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		t.Errorf("a request went out: %s", r.URL)
		return nil, errors.New("no")
	}))
}

// --- cases ---

func TestEndpointURL(t *testing.T) {
	// A base that already names its API version is the whole prefix (#437).
	cases := [][2]string{
		{"https://open.bigmodel.cn/api/coding/paas/v4", "https://open.bigmodel.cn/api/coding/paas/v4"},
		{"https://openrouter.ai/api/v1", "https://openrouter.ai/api/v1"},
		{"https://generativelanguage.googleapis.com/v1beta/openai/", "https://generativelanguage.googleapis.com/v1beta/openai"},
		{"http://ollama.lan:11434", "http://ollama.lan:11434/v1"},
		// A version-looking word that is not a version segment is left alone.
		{"http://gw.lan/v2ray", "http://gw.lan/v2ray/v1"},
	}
	for _, c := range cases {
		base := strings.TrimRight(c[0], "/") // baseUrlFor does this first
		if got := EndpointURL(base, "/v1/chat/completions"); got != c[1]+"/chat/completions" {
			t.Errorf("%s: url = %q", c[0], got)
		}
		if got := EndpointURL(base, "/v1/models"); got != c[1]+"/models" {
			t.Errorf("%s: models url = %q", c[0], got)
		}
	}
}

func TestSSEEvents(t *testing.T) {
	events := SSEEvents(": keep-alive\n\nevent: a\ndata: {\"x\":\ndata: 1}\n\ndata: [DONE]\n\n")
	if len(events) != 1 {
		t.Fatalf("events = %d", len(events))
	}
	if events[0].Name != "a" {
		t.Errorf("event name = %v", events[0].Name)
	}
	if want := (core.Obj{"x": float64(1)}); !reflect.DeepEqual(events[0].Data, want) {
		t.Errorf("event data = %#v", events[0].Data)
	}
	// Servers that skip the blank line between events.
	events = SSEEvents("data: {\"a\":1}\ndata: {\"b\":2}\n")
	if len(events) != 2 {
		t.Fatalf("events = %d", len(events))
	}
	if events[0].Name != nil || events[1].Name != nil {
		t.Error("unnamed events must have a nil name")
	}
	if !reflect.DeepEqual(events[1].Data, core.Obj{"b": float64(2)}) {
		t.Errorf("second event = %#v", events[1].Data)
	}
	if !LooksLikeSSE("data: {}") || LooksLikeSSE(`{"choices":[]}`) {
		t.Error("looksLikeSse")
	}
}

func TestEmbeddedErrorStatus(t *testing.T) {
	cases := []struct {
		status int
		ok     bool
		data   any
		want   int
	}{
		{200, true, core.Obj{"error": core.Obj{"message": "x", "code": float64(400)}}, 400},
		{200, true, core.Obj{"error": core.Obj{"message": "x"}}, 502},
		{200, true, core.Obj{"error": core.Obj{"status": float64(503)}}, 503},
		{200, true, core.Obj{"error": nil, "choices": core.Arr{core.Obj{}}}, 0},
		{200, true, core.Obj{"error": core.Obj{"message": "x"}, "content": core.Arr{}}, 0},
		{502, false, nil, 502},
	}
	for _, c := range cases {
		if got := EmbeddedErrorStatus(c.status, c.ok, c.data); got != c.want {
			t.Errorf("%d %v %v: status = %d, want %d", c.status, c.ok, c.data, got, c.want)
		}
	}
}

func TestTransientStatusRetried(t *testing.T) {
	adapter := New(chatSpec())

	// Overloaded once, then fine: the job succeeds and the caller never hears about it.
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 529, `{"error":{"message":"overloaded"}}`
		}
		return 200, answerBody()
	})
	zero := 0
	r := adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", fs.URL), Prompt: "P", Model: "m", RetryDelayMs: &zero})
	if r.Code != 0 {
		t.Fatalf("code = %d, %s", r.Code, r.Stderr)
	}
	if fs.count() != 2 {
		t.Fatalf("calls = %d", fs.count())
	}
	if !reflect.DeepEqual(fs.call(0).body, fs.call(1).body) {
		t.Error("the retry is not the identical request")
	}

	// Overloaded three times: two retries, then the status is the failure.
	busy := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 503, `{"error":{"message":"busy"}}`
	})
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", busy.URL), Prompt: "P", Model: "m", RetryDelayMs: &zero})
	if r.Code != 1 || !strings.HasPrefix(r.Stderr, "503") {
		t.Errorf("503: code %d, %q", r.Code, r.Stderr)
	}
	if busy.count() != 3 {
		t.Errorf("503 calls = %d", busy.count())
	}

	// A 400 means the request is wrong; asking again would be asking the same wrong thing.
	bad := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 400, `{"error":{"message":"bad model"}}`
	})
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", bad.URL), Prompt: "P", Model: "m", RetryDelayMs: &zero})
	if r.Code != 1 || bad.count() != 1 {
		t.Errorf("400: code %d, calls %d", r.Code, bad.count())
	}
}

func TestAbortDuringRetryPause(t *testing.T) {
	sent := make(chan struct{})
	var once sync.Once
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		once.Do(func() { close(sent) })
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(429)
		io.WriteString(w, `{"error":{"message":"slow down"}}`)
	}))
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	delay := 10000
	results := make(chan Result, 1)
	go func() {
		results <- New(chatSpec()).Invoke(InvokeOpts{
			Cfg: cfgFor("compatible", srv.URL), Prompt: "P", Model: "m",
			Ctx: ctx, RetryDelayMs: &delay,
		})
	}()
	<-sent
	// Let the first 429 reach the client and the retry pause begin (the JS test waits 20 ms).
	time.Sleep(100 * time.Millisecond)
	cancel()
	select {
	case r := <-results:
		if !r.TimedOut {
			t.Errorf("timedOut = false, stderr %q", r.Stderr)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Invoke did not drain after the abort")
	}
}

func TestErrorBodyIsNotEchoed(t *testing.T) {
	html := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 502, "<html>bad gateway</html>"
	})
	zero := 0
	r := New(chatSpec()).Invoke(InvokeOpts{Cfg: cfgFor("compatible", html.URL), Prompt: "P", Model: "m", RetryDelayMs: &zero})
	if r.Code != 1 || r.Stderr != "502 (the endpoint sent no error message)" {
		t.Errorf("stderr = %q", r.Stderr)
	}

	secret := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 403, "router admin: secret-ssid"
	})
	m := New(chatSpec()).Models(cfgFor("compatible", secret.URL), nil, HTTPOpts{})
	if m.OK || strings.Contains(m.Error, "secret") {
		t.Errorf("models error = %q", m.Error)
	}
}

func TestTransportErrors(t *testing.T) {
	adapter := New(chatSpec())
	zero := 0

	// A refused connection is a setup problem: one try, then the host is named.
	refused := clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		return nil, errors.New("dial tcp 127.0.0.1:11434: connect: connection refused")
	}))
	r := adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", "http://ollama.lan:11434"), Prompt: "P", Model: "m", Client: refused})
	if r.Code != 1 || !strings.Contains(r.Stderr, "could not reach ollama.lan:11434") {
		t.Errorf("refused: %q", r.Stderr)
	}

	// A reset before any answer is asked again on a fresh connection: two more tries, then it says so.
	var resets int32
	always := clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		atomic.AddInt32(&resets, 1)
		return nil, errors.New("read tcp 127.0.0.1:11434: read: connection reset by peer")
	}))
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", "http://ollama.lan:11434"), Prompt: "P", Model: "m",
		Client: always, RetryDelayMs: &zero})
	if r.Code != 1 || resets != 3 || !strings.Contains(r.Stderr, "could not reach ollama.lan:11434") {
		t.Errorf("reset: code %d, tries %d, %q", r.Code, resets, r.Stderr)
	}

	// iOS drops a reused connection with "The network connection was lost": asked again, and fine.
	var lost int32
	once := clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		if atomic.AddInt32(&lost, 1) == 1 {
			return nil, errors.New("The network connection was lost.")
		}
		return jsonAnswer(200, answerBody()), nil
	}))
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", "http://lost.test"), Prompt: "P", Model: "m",
		Client: once, RetryDelayMs: &zero})
	if r.Code != 0 || lost != 2 {
		t.Errorf("lost: code %d, tries %d, %q", r.Code, lost, r.Stderr)
	}

	// A fetch that only settles when the signal aborts is a timeout.
	hang := clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		<-r.Context().Done()
		return nil, r.Context().Err()
	}))
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", "http://hang.test"), Prompt: "P", Model: "m",
		Client: hang, TimeoutMs: 20})
	if !r.TimedOut {
		t.Errorf("hang: %+v", r)
	}

	// A connection that dies after a long wait is a dropped connection, not an unreachable host.
	savedNow := nowMs
	clock := int64(1000000)
	nowMs = func() int64 { return clock }
	defer func() { nowMs = savedNow }()
	slow := clientFor(roundTrip(func(r *http.Request) (*http.Response, error) {
		clock += 95000
		return nil, errors.New("Software caused connection abort")
	}))
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", "https://slow.test"), Prompt: "P", Model: "m", Client: slow})
	if !strings.Contains(r.Stderr, "dropped while waiting for the answer (after 95 s)") {
		t.Errorf("slow: %q", r.Stderr)
	}
}

func TestVersionlessFallback(t *testing.T) {
	// An OpenAI-shaped mount (Open WebUI's /openai) that 404s anything with /v1 (#508).
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		switch {
		case c.method == "GET" && c.path == "/openai/models":
			return 200, `{"object":"list","data":[{"id":"a-local-model"}]}`
		case c.method == "POST" && c.path == "/openai/chat/completions":
			return 200, answerBody()
		}
		return 404, `{"detail":"Not Found"}`
	})
	cfg := cfgFor("compatible", fs.URL+"/openai")
	spec := chatSpec(func(s *Spec) { s.VersionlessFallback = true })
	adapter := New(spec)

	m := adapter.Models(cfg, nil, HTTPOpts{})
	if !m.OK || !reflect.DeepEqual(m.Models, []string{"a-local-model"}) {
		t.Fatalf("models = %+v", m)
	}
	r := adapter.Invoke(InvokeOpts{Cfg: cfg, Prompt: "ping", Model: "a-local-model", MaxTokens: 64})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	// The first call of all tried /v1, every later one went straight to the form that answered.
	if want := []string{"/openai/v1/models", "/openai/models", "/openai/chat/completions"}; !reflect.DeepEqual(fs.paths(), want) {
		t.Errorf("hits = %v", fs.paths())
	}

	// #520: a busy versionless endpoint (503) after the /v1 404 is retried, not reported as a 404.
	busy := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.path == "/v1/chat/completions" {
			return 404, "404 page not found"
		}
		if n == 2 {
			return 503, `{"error":{"message":"busy"}}`
		}
		return 200, answerBody()
	})
	zero := 0
	r = New(chatSpec(func(s *Spec) { s.VersionlessFallback = true })).Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", busy.URL), Prompt: "P", Model: "m", RetryDelayMs: &zero,
	})
	if r.Code != 0 {
		t.Errorf("busy: code %d, %s", r.Code, r.Stderr)
	}

	// The 404 fallback keeps the first error when neither form answers (#508).
	none := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.method == "POST" && c.path == "/v1/chat/completions" {
			return 404, `{"error":{"message":"model \"nope\" not found, try pulling it first"}}`
		}
		return 404, "404 page not found"
	})
	r = New(chatSpec(func(s *Spec) { s.VersionlessFallback = true })).Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", none.URL), Prompt: "P", Model: "nope",
	})
	if r.Code != 1 || !strings.HasPrefix(r.Stderr, `404 the model "nope" is not available to this key: model "nope" not found`) {
		t.Errorf("none: %q", r.Stderr)
	}
	if want := []string{"/v1/chat/completions", "/chat/completions"}; !reflect.DeepEqual(none.paths()[:2], want) {
		t.Errorf("fallback hits = %v", none.paths())
	}
	// …and a failed fallback teaches nothing: the next request still starts at /v1.
	again := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, `{"data":[]}` })
	New(chatSpec(func(s *Spec) { s.VersionlessFallback = true })).Models(cfgFor("compatible", again.URL), nil, HTTPOpts{})
	if want := []string{"/v1/models"}; !reflect.DeepEqual(again.paths(), want) {
		t.Errorf("next request hits = %v", again.paths())
	}
}

func TestModelSubstitute(t *testing.T) {
	// A 400 that names an unknown model (OpenRouter) is a model problem too (#758).
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.method == "GET" {
			return 200, `{"data":[{"id":"anthropic/claude-x"},{"id":"google/gemini-3.8-flash"},{"id":"openai/gpt-x"}]}`
		}
		if core.Str(c.body, "model") == "google/gemini-2.5-pro" {
			return 400, `{"error":{"message":"google/gemini-2.5-pro is not a valid model ID"}}`
		}
		return 200, answerBody()
	})
	adapter := New(chatSpec())
	cfg := cfgFor("compatible", fs.URL+"/api/v1")
	r := adapter.Invoke(InvokeOpts{Cfg: cfg, Prompt: "P", Model: "google/gemini-2.5-pro"})
	if r.Code != 0 || r.Model != "google/gemini-3.8-flash" {
		t.Fatalf("code %d model %q: %s", r.Code, r.Model, r.Stderr)
	}
	if got := ModelSubstitute("compatible", cfg, "google/gemini-2.5-pro"); got != "google/gemini-3.8-flash" {
		t.Errorf("remembered substitute = %q", got)
	}

	// Other 400s are not a model problem: one request, the provider's own words.
	temp := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 400, `{"error":{"message":"temperature must be between 0 and 2"}}`
	})
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", temp.URL), Prompt: "P", Model: "gpt-x"})
	if temp.count() != 1 || !strings.HasPrefix(r.Stderr, "400 temperature") {
		t.Errorf("temperature: calls %d, %q", temp.count(), r.Stderr)
	}
}

func TestModelsAndCheck(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"data":[{"id":"b"},{"id":"a"}]}`
	})
	spec := chatSpec(withID("openai"))
	adapter := New(spec)
	cfg := cfgFor("openai", fs.URL)
	env := core.Obj{"OPENAI_API_KEY": "sk-oa-1"}
	m := adapter.Models(cfg, env, HTTPOpts{})
	if !m.OK || !reflect.DeepEqual(m.Models, []string{"a", "b"}) {
		t.Fatalf("models = %+v", m)
	}
	if c := fs.call(0); c.method != "GET" || c.path != "/v1/models" {
		t.Errorf("models request = %s %s", c.method, c.path)
	}
	if got := fs.call(0).headers.Get("Authorization"); got != "Bearer sk-oa-1" {
		t.Errorf("authorization = %q", got)
	}

	// A 401 reaches the card as its status and the provider's message.
	bad := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 401, `{"error":{"message":"bad key"}}`
	})
	m = adapter.Models(cfgFor("openai", bad.URL), env, HTTPOpts{})
	if m.OK || !strings.HasPrefix(m.Error, "401 bad key") {
		t.Errorf("401 models = %+v", m)
	}

	// A web app's HTML under the API path is a wrong base URL, not a model list.
	html := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, "<!doctype html><html><body>app</body></html>"
	})
	m = adapter.Models(cfgFor("openai", html.URL), env, HTTPOpts{})
	if m.OK || !strings.Contains(m.Error, "web page, not a model list") {
		t.Errorf("html models = %+v", m)
	}

	// Without a key the runtime is ready and the key is what is missing; nothing is asked.
	check := New(chatSpec(withID("openai"))).Check(cfgFor("openai", "https://api.test"), nil, HTTPOpts{Client: neverCalled(t)})
	if !check.OK || !check.NeedsKey || check.Version != "HTTPS · api.test" {
		t.Errorf("check without key = %+v", check)
	}
	check = adapter.Check(cfgFor("openai", fs.URL), env, HTTPOpts{})
	if !check.OK || !strings.HasPrefix(check.Version, "HTTP · ") || !strings.HasSuffix(check.Version, " · 2 models") {
		t.Errorf("check = %+v", check)
	}

	// The Runtime line names the scheme the endpoint is really called with.
	lan := New(chatSpec()).Check(cfgFor("compatible", fs.URL), nil, HTTPOpts{})
	if !strings.HasPrefix(lan.Version, "HTTP · ") {
		t.Errorf("lan version = %q", lan.Version)
	}
	if noBase := New(chatSpec()).Check(nil, nil, HTTPOpts{}); noBase.OK {
		t.Error("a compatible endpoint with no base is not ok")
	}
}

func TestMaxTokens(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, answerBody()
	})
	adapter := New(chatSpec())
	if r := adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", fs.URL), Prompt: "P", Model: "m"}); r.Code != 0 {
		t.Fatal(r.Stderr)
	}
	if got := core.Num(fs.call(0).body, "max_tokens"); got != MaxOutputTokens {
		t.Errorf("default max_tokens = %v", got)
	}
	if r := adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", fs.URL), Prompt: "P", Model: "m", MaxTokens: 48000}); r.Code != 0 {
		t.Fatal(r.Stderr)
	}
	if got := core.Num(fs.call(1).body, "max_tokens"); got != 48000 {
		t.Errorf("override max_tokens = %v", got)
	}
}

func TestCleanFailures(t *testing.T) {
	adapter := New(chatSpec())
	client := neverCalled(t)

	// No endpoint configured.
	r := adapter.Invoke(InvokeOpts{Cfg: nil, Prompt: "P", Model: "x", Client: client})
	if !r.SpawnError || r.Code != -1 || !strings.Contains(r.Stderr, "no endpoint configured for compatible") {
		t.Errorf("no base = %+v", r)
	}
	// No model chosen.
	r = adapter.Invoke(InvokeOpts{Cfg: cfgFor("compatible", "http://ollama.lan:11434"), Prompt: "P", Client: client})
	if r.Code != 1 || !strings.Contains(r.Stderr, "no model") {
		t.Errorf("no model = %+v", r)
	}
	// A missing key is "missing", like an absent CLI — no request is made.
	closed := New(chatSpec(withID("openai")))
	r = closed.Invoke(InvokeOpts{Cfg: cfgFor("openai", "https://api.test"), Prompt: "P", Client: client})
	if !r.SpawnError || r.Code != -1 || !strings.Contains(r.Stderr, "no API key configured for openai") {
		t.Errorf("no key = %+v", r)
	}
}

func TestExtraHeadersAndAuthFraming(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.method == "GET" {
			return 200, `{"data":[]}`
		}
		return 200, answerBody()
	})
	cfg := cfgFor("compatible", fs.URL)
	cfg["providerOptions"].(core.Obj)["compatible"].(core.Obj)["headers"] = core.Obj{"x-opencode-session": "sess-1"}
	env := core.Obj{"OPENAI_COMPAT_API_KEY": "compat-1"}
	adapter := New(chatSpec())

	adapter.Models(cfg, env, HTTPOpts{})
	if got := fs.call(0).headers.Get("X-Opencode-Session"); got != "sess-1" {
		t.Errorf("models extra header = %q", got)
	}
	if got := fs.call(0).headers.Get("Authorization"); got != "Bearer compat-1" {
		t.Errorf("models authorization = %q", got)
	}

	adapter.Invoke(InvokeOpts{Cfg: cfg, Prompt: "P", Env: env, Model: "llama3"})
	if got := fs.call(1).headers.Get("X-Opencode-Session"); got != "sess-1" {
		t.Errorf("job extra header = %q", got)
	}

	// A stored map from before a name was reserved must not override auth framing.
	evil := cfgFor("compatible", "http://x.test")
	evil["providerOptions"].(core.Obj)["compatible"].(core.Obj)["headers"] = core.Obj{
		"authorization": "Bearer evil", "content-type": "text/plain",
	}
	evilServer := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, answerBody() })
	evil["providerOptions"].(core.Obj)["compatible"].(core.Obj)["baseUrl"] = evilServer.URL
	adapter.Invoke(InvokeOpts{Cfg: evil, Prompt: "P", Env: env, Model: "llama3"})
	if got := evilServer.call(0).headers.Get("Authorization"); got != "Bearer compat-1" {
		t.Errorf("evil authorization = %q", got)
	}
	if got := evilServer.call(0).headers.Get("Content-Type"); got != "application/json" {
		t.Errorf("evil content-type = %q", got)
	}
}

func TestStreaming(t *testing.T) {
	// Every request asks for a stream and folds the deltas back into one answer (#1035).
	sse := `data: {"choices":[{"delta":{"content":"{\"coach_contract\":1,"}}]}` + "\n\n" +
		`data: {"choices":[{"delta":{"content":"\"nochange\":true,\"reading\":\"fine\"}"},"finish_reason":"stop"}]}` + "\n\n" +
		"data: [DONE]\n\n"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, sse)
	}))
	defer srv.Close()

	r := New(chatSpec(func(s *Spec) { s.Stream.Path = func(string) string { return "/v1/chat/completions" } })).
		Invoke(InvokeOpts{Cfg: cfgFor("compatible", srv.URL), Prompt: "P", Model: "deepseek-v4-pro"})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if r.Text != testAnswer {
		t.Errorf("text = %q", r.Text)
	}

	// A stream read chunk by chunk that breaks halfway says how much of the answer came.
	cut := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(200)
		io.WriteString(w, `data: {"choices":[{"delta":{"content":"{\"coach_contract\":1,"}}]}`+"\n\n")
		w.(http.Flusher).Flush()
		panic(http.ErrAbortHandler)
	}))
	defer cut.Close()
	r = New(chatSpec()).Invoke(InvokeOpts{Cfg: cfgFor("compatible", cut.URL), Prompt: "P", Model: "m"})
	if r.Code != 1 || !strings.Contains(r.Stderr, "dropped after 20 characters of the answer") {
		t.Errorf("cut: %q", r.Stderr)
	}

	// An endpoint that refuses to stream goes back to one answer, remembered (#546).
	nostream := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if core.Truthy(c.body["stream"]) {
			return 400, `{"error":{"message":"stream is not supported"}}`
		}
		return 200, answerBody()
	})
	adapter := New(chatSpec())
	cfg := cfgFor("compatible", nostream.URL)
	if r := adapter.Invoke(InvokeOpts{Cfg: cfg, Prompt: "P", Model: "m"}); r.Code != 0 {
		t.Fatalf("refusal: %s", r.Stderr)
	}
	if nostream.count() != 2 || !core.Truthy(nostream.call(0).body["stream"]) {
		t.Errorf("refusal calls = %d", nostream.count())
	}
	if r := adapter.Invoke(InvokeOpts{Cfg: cfg, Prompt: "P", Model: "m"}); r.Code != 0 {
		t.Fatalf("remembered: %s", r.Stderr)
	}
	if nostream.count() != 3 || nostream.call(2).body["stream"] != nil {
		t.Errorf("remembered call = %v", nostream.call(2).body)
	}
}

func TestCompatibilityLadder(t *testing.T) {
	ladder := func(s *Spec) {
		s.CompatLadder = true
		s.Body = func(b BodyArgs) core.Obj {
			body := core.Obj{
				"model":       b.Model,
				"max_tokens":  float64(b.MaxTokens),
				"temperature": float64(0),
				"messages":    core.Arr{core.Obj{"role": "user", "content": b.Prompt}},
			}
			if b.Schema != nil {
				body["response_format"] = core.Obj{"type": "json_schema", "json_schema": core.Obj{"name": "coach_answer", "schema": b.Schema}}
			} else {
				body["response_format"] = core.Obj{"type": "json_object"}
			}
			return body
		}
		s.Compat = map[string]func(core.Obj) core.Obj{
			"strict": func(b core.Obj) core.Obj {
				if rf := core.Sub(b, "response_format"); rf != nil && core.Str(rf, "type") == "json_schema" {
					js := core.Sub(rf, "json_schema")
					if js != nil {
						js["schema"] = strictTest(js["schema"])
					}
				}
				return b
			},
			"json_object": func(b core.Obj) core.Obj {
				if rf := core.Sub(b, "response_format"); rf != nil && core.Str(rf, "type") == "json_schema" {
					b["response_format"] = core.Obj{"type": "json_object"}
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
				n := b[from]
				delete(b, from)
				if from == "max_tokens" {
					b["max_completion_tokens"] = n
				} else {
					b["max_tokens"] = n
				}
				return b
			},
			"temperature": func(b core.Obj) core.Obj { delete(b, "temperature"); return b },
			"plain":       func(b core.Obj) core.Obj { delete(b, "response_format"); return b },
		}
	}

	// A 400 that names the parameter goes to its rung directly.
	named := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 400, `{"error":{"message":"temperature must be between 0 and 2"}}`
		}
		return 200, answerBody()
	})
	r := New(chatSpec(ladder)).Invoke(InvokeOpts{Cfg: cfgFor("compatible", named.URL), Prompt: "P", Model: "m"})
	if r.Code != 0 {
		t.Fatalf("named: %s", r.Stderr)
	}
	if _, has := named.call(1).body["temperature"]; has {
		t.Errorf("the temperature rung still sent temperature: %v", named.call(1).body)
	}

	// A generic 400 walks the ladder, one change at a time (#804). The stream is dropped first:
	// a strict gateway that refuses with a 400 naming nothing loses streaming before any rung.
	generic := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n <= 2 {
			return 400, `{"error":{"message":"please check the request parameters"}}`
		}
		return 200, answerBody()
	})
	r = New(chatSpec(ladder)).Invoke(InvokeOpts{Cfg: cfgFor("compatible", generic.URL), Prompt: "P", Model: "m"})
	if r.Code != 0 {
		t.Fatalf("generic: %s", r.Stderr)
	}
	if core.Num(generic.call(2).body, "max_completion_tokens") == 0 {
		t.Errorf("the generic ladder did not reach the tokens rung: %v", generic.call(2).body)
	}

	// A validator that rejects the flat schema gets one strict copy of the same request (#701).
	schema := core.Obj{"type": "object", "properties": core.Obj{"a": core.Obj{"type": "object"}}}
	strict := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 400, `{"error":{"message":"output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false"}}`
		}
		return 200, answerBody()
	})
	r = New(chatSpec(ladder)).Invoke(InvokeOpts{Cfg: cfgFor("compatible", strict.URL), Prompt: "P", Model: "m", Schema: schema})
	if r.Code != 0 {
		t.Fatalf("strict: %s", r.Stderr)
	}
	sent := core.Sub(core.Sub(strict.call(1).body, "response_format"), "json_schema")
	if got := core.Sub(sent, "schema")["additionalProperties"]; got != false {
		t.Errorf("strict copy = %v", sent)
	}

	// Every rung refused too: the gateway's own first words are the ones worth reading.
	all := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 400, `{"error":{"message":"please check the request parameters"}}`
	})
	r = New(chatSpec(ladder)).Invoke(InvokeOpts{Cfg: cfgFor("compatible", all.URL), Prompt: "P", Model: "m"})
	if r.Code != 1 || !strings.Contains(r.Stderr, "compatibility fallbacks") {
		t.Errorf("all refused: %q", r.Stderr)
	}
}

func TestTruncatedAnswer(t *testing.T) {
	// An answer cut off at the output limit fails as "provider", not as a half-parsed proposal.
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"choices":[{"message":{"content":"{\"coach_contract\":1,"},"finish_reason":"length"}]}`
	})
	r := New(chatSpec()).Invoke(InvokeOpts{Cfg: cfgFor("compatible", fs.URL), Prompt: "P", Model: "m"})
	if r.Code != 1 || !strings.Contains(r.Stderr, "cut off at the output limit") {
		t.Errorf("truncated = %+v", r)
	}
}

func TestEmbeddedErrorInA200RunsTheFallbacks(t *testing.T) {
	// #973: a refusal that arrives as "200 OK" with { error } is the 400 it names.
	spec := chatSpec(func(s *Spec) {
		s.CompatLadder = true
		s.Compat = map[string]func(core.Obj) core.Obj{
			"json_object": func(b core.Obj) core.Obj {
				if rf := core.Sub(b, "response_format"); rf != nil && core.Str(rf, "type") == "json_schema" {
					b["response_format"] = core.Obj{"type": "json_object"}
				}
				return b
			},
		}
	})
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if n == 1 {
			return 200, `{"error":{"message":"Schema is too complex.","code":400}}`
		}
		return 200, answerBody()
	})
	r := New(spec).Invoke(InvokeOpts{
		Cfg: cfgFor("compatible", fs.URL), Prompt: "P", Model: "m", Schema: core.Obj{"type": "object"},
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if got := core.Sub(fs.call(1).body, "response_format"); core.Str(got, "type") != "json_object" {
		t.Errorf("fallback response_format = %v", got)
	}
}

func strictTest(node any) any {
	switch n := node.(type) {
	case core.Obj:
		out := core.Obj{}
		for k, v := range n {
			out[k] = strictTest(v)
		}
		if t, _ := out["type"].(string); t == "object" {
			if _, has := out["additionalProperties"]; !has {
				out["additionalProperties"] = false
			}
		}
		return out
	case core.Arr:
		out := make(core.Arr, len(n))
		for i, v := range n {
			out[i] = strictTest(v)
		}
		return out
	}
	return node
}

// The Minimax case of api/test/adapters-minimax.test.js that belongs to this unit: the
// catalogue's row and endpoint, which the adapter unit will build on.
func TestMinimaxCatalogue(t *testing.T) {
	p := HTTPProviders["minimax"]
	if p.DefaultModel != "MiniMax-M3.1-Flash" || p.DefaultBase != "https://api.minimax.io/v1" {
		t.Errorf("minimax row = %+v", p)
	}
	if got := BaseURLFor("minimax", nil); got != "https://api.minimax.io/v1" {
		t.Errorf("minimax base = %q", got)
	}
	if got := EndpointURL(BaseURLFor("minimax", nil), "/v1/chat/completions"); got != "https://api.minimax.io/v1/chat/completions" {
		t.Errorf("minimax endpoint = %q", got)
	}
}
