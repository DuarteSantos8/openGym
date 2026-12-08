/* The Gemini adapter: the wire shape, the responseSchema copy its subset can parse, stream
   folding, model preference and the #758 model swap. Ported from the gemini cases of
   api/test/adapters-http.test.js and the geminiSchema/geminiSpec cases of
   api/test/coach-schemas.test.js. */

package coachhttp

import (
	"reflect"
	"strings"
	"testing"

	"app/coachkit"
	"app/core"
)

func geminiAnswerBody() string {
	return `{"candidates":[{"content":{"parts":[{"text":` + mustJSON(testAnswer) + `}]},"finishReason":"STOP"}]}`
}

func TestGeminiRequest(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, geminiAnswerBody() })
	r := GeminiAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("gemini", fs.URL), Prompt: "P", Model: "gemini-z",
		Env: core.Obj{"GEMINI_API_KEY": "AIza-1"},
	})
	if r.Code != 0 || r.Text != testAnswer {
		t.Fatalf("code %d, text %q: %s", r.Code, r.Text, r.Stderr)
	}
	c := fs.call(0)
	if c.path != "/v1beta/models/gemini-z:streamGenerateContent" || c.query != "alt=sse" {
		t.Errorf("url = %s?%s", c.path, c.query)
	}
	if got := c.headers.Get("x-goog-api-key"); got != "AIza-1" {
		t.Errorf("x-goog-api-key = %q", got)
	}
	if strings.Contains(c.query, "key=") {
		t.Error("the key is a query parameter")
	}
	gen := core.Sub(c.body, "generationConfig")
	if got := core.Str(gen, "responseMimeType"); got != "application/json" {
		t.Errorf("responseMimeType = %q", got)
	}
	system := core.List(core.Sub(c.body, "systemInstruction"), "parts")
	firstSystem, _ := system[0].(core.Obj)
	if got := core.Str(firstSystem, "text"); got != coachkit.SystemPrompt {
		t.Errorf("systemInstruction = %v", firstSystem)
	}
	contents := core.List(c.body, "contents")
	firstContent, _ := contents[0].(core.Obj)
	parts := core.List(firstContent, "parts")
	firstPart, _ := parts[0].(core.Obj)
	if got := core.Str(firstPart, "text"); got != "P" {
		t.Errorf("contents = %v", firstContent)
	}
}

func TestGeminiSchemaAndBody(t *testing.T) {
	// The create shape is expressible in Gemini's subset, minus the keywords it 400s on.
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, geminiAnswerBody() })
	r := GeminiAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("gemini", fs.URL), Prompt: "P", Model: "gemini-z",
		Env: core.Obj{"GEMINI_API_KEY": "k"}, Schema: coachkit.CreateSchema,
	})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	gen := core.Sub(fs.call(0).body, "generationConfig")
	schema := core.Sub(gen, "responseSchema")
	if schema == nil {
		t.Fatalf("no responseSchema: %v", gen)
	}
	week := core.Sub(core.Sub(schema, "properties"), "week")
	if got := len(core.List(week, "required")); got != 7 {
		t.Errorf("week.required = %d", got)
	}
	body := mustJSON(fs.call(0).body)
	if strings.Contains(body, "maxItems") || strings.Contains(body, "additionalProperties") {
		t.Errorf("Gemini got a keyword its subset rejects: %s", body)
	}

	// The review shape has union types: no responseSchema, JSON mime path kept.
	reviewServer := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, geminiAnswerBody() })
	GeminiAdapter.Invoke(InvokeOpts{
		Cfg: cfgFor("gemini", reviewServer.URL), Prompt: "P", Model: "gemini-z",
		Env: core.Obj{"GEMINI_API_KEY": "k"}, Schema: coachkit.ReviewSchema,
	})
	gen = core.Sub(reviewServer.call(0).body, "generationConfig")
	if _, has := gen["responseSchema"]; has {
		t.Errorf("review schema was sent: %v", gen)
	}
	if got := core.Str(gen, "responseMimeType"); got != "application/json" {
		t.Errorf("responseMimeType = %q", got)
	}
}

func TestGeminiSchema(t *testing.T) {
	g, ok := GeminiSchema(coachkit.CreateSchema).(core.Obj)
	if !ok {
		t.Fatal("the create shape is not expressible")
	}
	week := core.Sub(core.Sub(g, "properties"), "week")
	if got := len(core.Sub(week, "properties")); got != 7 {
		t.Errorf("week properties = %d", got)
	}
	if _, has := week["additionalProperties"]; has {
		t.Error("additionalProperties survived")
	}
	// Everything Gemini does understand is still there.
	routines := core.Sub(core.Sub(g, "properties"), "routines")
	if _, has := routines["maxItems"]; has {
		t.Error("maxItems survived")
	}
	if strings.Contains(mustJSON(g), "maxItems") {
		t.Error("a nested maxItems survived")
	}
	ex := core.Sub(core.Sub(routines, "items"), "properties")
	setsType := core.Str(core.Sub(core.Sub(core.Sub(core.Sub(ex, "ex"), "items"), "properties"), "sets"), "type")
	if setsType != "integer" {
		t.Errorf("sets.type = %q", setsType)
	}
	if got := len(core.List(week, "required")); got != 7 {
		t.Errorf("week.required = %d", got)
	}
	// …and the source keeps what the local grammars need.
	if got := core.Sub(core.Sub(coachkit.CreateSchema, "properties"), "routines")["maxItems"]; got != float64(7) {
		t.Errorf("source maxItems = %v", got)
	}

	// A schema Gemini cannot express is declined rather than sent.
	if GeminiSchema(coachkit.ReviewSchema) != nil {
		t.Error("review was expressible")
	}
	if GeminiSchema(core.Obj{"type": "object", "properties": core.Obj{"x": core.Obj{"anyOf": core.Arr{core.Obj{"type": "string"}}}}}) != nil {
		t.Error("anyOf was expressible")
	}
	if GeminiSchema(core.Obj{"type": "object", "properties": core.Obj{"x": core.Obj{"type": core.Arr{"string", "null"}}}}) != nil {
		t.Error("a union type was expressible")
	}

	// geminiSpec.body: responseSchema only when the schema fits its subset.
	createGen := core.Sub(GeminiSpec.Body(BodyArgs{Prompt: "P", Schema: coachkit.CreateSchema, MaxTokens: 100}), "generationConfig")
	if createGen["responseSchema"] == nil {
		t.Error("the create shape was not sent")
	}
	reviewGen := core.Sub(GeminiSpec.Body(BodyArgs{Prompt: "P", Schema: coachkit.ReviewSchema, MaxTokens: 100}), "generationConfig")
	if _, has := reviewGen["responseSchema"]; has {
		t.Error("review got a responseSchema")
	}
	noneGen := core.Sub(GeminiSpec.Body(BodyArgs{Prompt: "P", MaxTokens: 100}), "generationConfig")
	if _, has := noneGen["responseSchema"]; has {
		t.Error("no schema got a responseSchema")
	}
}

func TestGeminiStopReasons(t *testing.T) {
	safety := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"candidates":[{"content":{"parts":[]},"finishReason":"SAFETY"}]}`
	})
	r := GeminiAdapter.Invoke(InvokeOpts{Cfg: cfgFor("gemini", safety.URL), Prompt: "P", Model: "m", Env: core.Obj{"GEMINI_API_KEY": "k"}})
	if r.Code != 1 || !strings.Contains(r.Stderr, "SAFETY") {
		t.Errorf("safety = %+v", r)
	}
	blocked := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"promptFeedback":{"blockReason":"OTHER"}}`
	})
	r = GeminiAdapter.Invoke(InvokeOpts{Cfg: cfgFor("gemini", blocked.URL), Prompt: "P", Model: "m", Env: core.Obj{"GEMINI_API_KEY": "k"}})
	if r.Code != 1 || !strings.Contains(r.Stderr, "blocked: OTHER") {
		t.Errorf("blocked = %+v", r)
	}
	cut := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"candidates":[{"content":{"parts":[{"text":"{\"coach_contract\":1,"}]},"finishReason":"MAX_TOKENS"}]}`
	})
	r = GeminiAdapter.Invoke(InvokeOpts{Cfg: cfgFor("gemini", cut.URL), Prompt: "P", Model: "m", Env: core.Obj{"GEMINI_API_KEY": "k"}})
	if r.Code != 1 || !strings.Contains(r.Stderr, "cut off at the output limit") {
		t.Errorf("cut = %+v", r)
	}
}

func TestGeminiStreamFolded(t *testing.T) {
	d := func(body string) string { return "data: " + body + "\r\n\r\n" }
	sse := d(`{"candidates":[{"content":{"parts":[{"text":"thinking about it","thought":true}]}}]}`) +
		d(`{"candidates":[{"content":{"parts":[{"text":"{\"coach_contract\":1,"}]}}]}`) +
		d(`{"candidates":[{"content":{"parts":[{"text":"\"nochange\":true,\"reading\":\"fine\"}"}]},"finishReason":"STOP","groundingMetadata":{"groundingChunks":[{"web":{"uri":"https://example.org/g","title":"G"}}]}}]}`)
	srv := sseServer(t, sse)
	defer srv.Close()
	r := GeminiAdapter.Invoke(InvokeOpts{Cfg: cfgFor("gemini", srv.URL), Prompt: "P", Model: "gemini-z", Env: core.Obj{"GEMINI_API_KEY": "k"}})
	if r.Code != 0 || r.Text != testAnswer {
		t.Fatalf("code %d, text %q: %s", r.Code, r.Text, r.Stderr)
	}
	if want := ([]Source{{URL: "https://example.org/g", Title: "G"}}); !reflect.DeepEqual(r.Sources, want) {
		t.Errorf("sources = %v", r.Sources)
	}
}

func TestGeminiModelsFiltered(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"models":[
			{"name":"models/gemini-b","supportedGenerationMethods":["generateContent"]},
			{"name":"models/embedding-1","supportedGenerationMethods":["embedContent"]},
			{"name":"models/gemini-a","supportedGenerationMethods":["generateContent"]}]}`
	})
	m := GeminiAdapter.Models(cfgFor("gemini", fs.URL), core.Obj{"GEMINI_API_KEY": "k"}, HTTPOpts{})
	if !m.OK || !reflect.DeepEqual(m.Models, []string{"gemini-a", "gemini-b"}) {
		t.Fatalf("models = %+v", m)
	}
	c := fs.call(0)
	if c.path != "/v1beta/models" || !strings.Contains(c.query, "pageSize=200") {
		t.Errorf("models url = %s?%s", c.path, c.query)
	}
}

func TestGeminiPreferModel(t *testing.T) {
	cases := []struct {
		models []string
		want   string
	}{
		{[]string{"gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.1-pro-preview", "gemini-3.6-flash",
			"gemini-3.8-flash-tts", "gemini-3.5-flash-lite"}, "gemini-3.6-flash"},
		{[]string{"gemini-3.1-pro-preview", "gemini-2.5-pro"}, "gemini-2.5-pro"},
		{[]string{"mistral-large"}, "mistral-large"},
		{nil, ""},
	}
	for _, c := range cases {
		if got := GeminiSpec.PreferModel(c.models); got != c.want {
			t.Errorf("preferModel(%v) = %q, want %q", c.models, got, c.want)
		}
	}
}

func TestGeminiModelSwap(t *testing.T) {
	gone := `{"error":{"code":404,"status":"NOT_FOUND","message":"This model models/gemini-2.5-pro is no longer available to new users. Please update your code to use models/gemini-3.1-pro-preview for the latest features and improvements."}}`
	answer := `{"candidates":[{"content":{"parts":[{"text":` + mustJSON(testAnswer) + `}]},"finishReason":"STOP"}]}`
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		switch {
		case c.path == "/v1beta/models":
			return 200, `{"models":[{"name":"models/gemini-2.5-pro","supportedGenerationMethods":["generateContent"]},` +
				`{"name":"models/gemini-embedding-001","supportedGenerationMethods":["embedContent"]},` +
				`{"name":"models/` + HTTPProviders["gemini"].DefaultModel + `","supportedGenerationMethods":["generateContent"]}]}`
		case strings.Contains(c.path, "gemini-2.5-pro"):
			return 404, gone
		}
		return 200, answer
	})
	cfg := cfgFor("gemini", fs.URL)
	env := core.Obj{"GEMINI_API_KEY": "k"}
	r := GeminiAdapter.Invoke(InvokeOpts{Cfg: cfg, Prompt: "P", Model: "gemini-2.5-pro", Env: env})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if r.Model != HTTPProviders["gemini"].DefaultModel {
		t.Errorf("model = %q", r.Model)
	}
	if fs.count() != 3 {
		t.Errorf("calls = %d", fs.count())
	}
	if last := fs.call(2); last.path != "/v1beta/models/"+HTTPProviders["gemini"].DefaultModel+":streamGenerateContent" {
		t.Errorf("last path = %q", last.path)
	}
	if got := ModelSubstitute("gemini", cfg, "gemini-2.5-pro"); got != HTTPProviders["gemini"].DefaultModel {
		t.Errorf("remembered substitute = %q", got)
	}
	// The repair round and the next job go straight to the model that answered.
	before := fs.count()
	again := GeminiAdapter.Invoke(InvokeOpts{Cfg: cfg, Prompt: "P", Model: "gemini-2.5-pro", Env: env})
	if again.Code != 0 || fs.count()-before != 1 {
		t.Fatalf("remembered: code %d, calls %d, %s", again.Code, fs.count()-before, again.Stderr)
	}
	if last := fs.call(fs.count() - 1); !strings.Contains(last.path, HTTPProviders["gemini"].DefaultModel) {
		t.Errorf("remembered path = %q", last.path)
	}

	// When no other model works either, the error names the model and says where to change it.
	none := newFakeServer(t, func(n int, c wireCall) (int, string) {
		if c.path == "/v1beta/models" {
			return 200, `{"models":[{"name":"models/gemini-2.5-pro","supportedGenerationMethods":["generateContent"]},` +
				`{"name":"models/gemini-embedding-001","supportedGenerationMethods":["embedContent"]}]}`
		}
		return 404, gone
	})
	r = GeminiAdapter.Invoke(InvokeOpts{Cfg: cfgFor("gemini", none.URL), Prompt: "P", Model: "gemini-2.5-pro", Env: env})
	if r.Code != 1 || none.count() != 2 {
		t.Fatalf("none: code %d, calls %d, %s", r.Code, none.count(), r.Stderr)
	}
	if !strings.HasPrefix(r.Stderr, `404 the model "gemini-2.5-pro" is not available to this key: This model`) || !strings.Contains(r.Stderr, "Coach settings") {
		t.Errorf("stderr = %q", r.Stderr)
	}
}
