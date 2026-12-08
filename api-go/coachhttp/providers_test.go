/*
The provider catalogue and its validators. Ported from the providers.js cases of

	api/test/adapters-http.test.js.
*/
package coachhttp

import (
	"reflect"
	"regexp"
	"strings"
	"testing"
)

func TestCatalogue(t *testing.T) {
	if got := len(HTTPProviderIDs); got != 6 {
		t.Fatalf("provider ids: %d", got)
	}
	want := []string{"anthropic", "openai", "gemini", "minimax", "openrouter", "compatible"}
	if !reflect.DeepEqual(HTTPProviderIDs, want) {
		t.Fatalf("provider ids = %v", HTTPProviderIDs)
	}
	for _, id := range HTTPProviderIDs {
		p := HTTPProviders[id]
		if p == nil {
			t.Fatalf("%s: no row", id)
		}
		if p.Runtime != "HTTPS" || !p.HTTP {
			t.Errorf("%s: runtime = %q http = %v", id, p.Runtime, p.HTTP)
		}
	}
	// compatible has no default at all: an OpenAI-compatible endpoint is whatever the owner
	// pointed it at.
	if c := HTTPProviders["compatible"]; c.DefaultBase != "" || c.DefaultModel != "" || !c.KeyOptional || !c.BaseURL {
		t.Errorf("compatible row = %+v", c)
	}
	if p := HTTPProviders["openai"]; p.APIKeyEnv != "OPENAI_API_KEY" {
		t.Errorf("openai key env = %q", p.APIKeyEnv)
	}
	if HTTPProviders["minimax"].KeyPattern != nil {
		t.Error("minimax has no key shape")
	}
	if MaxHeaders != 8 || MaxHeaderValue != 500 {
		t.Errorf("caps = %d, %d", MaxHeaders, MaxHeaderValue)
	}
}

func TestGeminiDefaultIsCurrent(t *testing.T) {
	// #758: the 1.x and 2.x names are refused for keys made after Google retired them.
	old := regexp.MustCompile(`^gemini-(1|2)\.`)
	if m := HTTPProviders["gemini"].DefaultModel; old.MatchString(m) {
		t.Errorf("gemini default %q is a retired name", m)
	}
}

func TestValidateBaseURL(t *testing.T) {
	cases := []struct {
		in    string
		ok    bool
		value string
	}{
		{"http://ollama.lan:11434/", true, "http://ollama.lan:11434"},
		{"  ", true, ""},
		{"ftp://x", false, ""},
		{"http://user:pw@x", false, ""},
		{"http://x/?key=1", false, ""},
		{"not a url", false, ""},
	}
	for _, c := range cases {
		r := ValidateBaseURL(c.in)
		if r.OK != c.ok {
			t.Errorf("%q: ok = %v (%s)", c.in, r.OK, r.Error)
			continue
		}
		if r.Value != c.value {
			t.Errorf("%q: value = %q", c.in, r.Value)
		}
	}
}

func TestValidateBaseURLAzure(t *testing.T) {
	r := ValidateBaseURL("https://res.openai.azure.com/openai/responses?api-version=2025-04-01-preview")
	if r.OK {
		t.Error("a Responses URL was accepted")
	}
	if !strings.Contains(r.Error, "https://res.openai.azure.com/openai/v1") {
		t.Errorf("error does not name the v1 base: %q", r.Error)
	}
	for _, bad := range []string{
		"https://res.openai.azure.com/openai/deployments/gpt/chat/completions?api-version=2024-10-21",
		"https://res.openai.azure.com",
	} {
		if ValidateBaseURL(bad).OK {
			t.Errorf("%q was accepted", bad)
		}
	}
	if r := ValidateBaseURL("https://res.openai.azure.com/openai/v1/"); !r.OK || r.Value != "https://res.openai.azure.com/openai/v1" {
		t.Errorf("azure v1 base = %+v", r)
	}
	// Anyone else's full endpoint path: the base only, please.
	if r := ValidateBaseURL("https://gw.example/v1/chat/completions"); !strings.Contains(r.Error, "base URL only") {
		t.Errorf("full path error = %q", r.Error)
	}
}

func TestPrivateHostAndPhoneMayCall(t *testing.T) {
	for _, u := range []string{
		"http://192.168.0.10:8080", "http://10.1.2.3", "http://172.20.0.1", "http://100.88.1.2",
		"http://nas.local", "http://localhost:11434", "http://[fd00::5]", "http://[fe80::1]",
		"http://ollama:11434",
	} {
		if !PhoneMayCall(u) {
			t.Errorf("%q: refused, should be allowed", u)
		}
	}
	for _, u := range []string{
		"http://example.com", "http://1.1.1.1", "http://172.40.0.1", "http://100.200.0.1",
		"http://[2606:4700::1111]", "http://ollama.example.com",
	} {
		if PhoneMayCall(u) {
			t.Errorf("%q: allowed, should be refused", u)
		}
	}
	if !PhoneMayCall("https://example.com") {
		t.Error("https anywhere is allowed")
	}
	if !IsPrivateHost("[fd12:3456::1]") {
		t.Error("fd12::/8 is unique-local")
	}
}

func TestProviderOfKeyAndPriceTier(t *testing.T) {
	cases := map[string]string{
		"sk-ant-api03-" + strings.Repeat("a", 40): "anthropic",
		"sk-proj-" + strings.Repeat("b", 40):      "openai",
		"sk-or-v1-" + strings.Repeat("c", 40):     "openrouter",
		"AIza" + strings.Repeat("d", 35):          "gemini",
		"hello":                                   "",
	}
	for key, want := range cases {
		if got := ProviderOfKey(key); got != want {
			t.Errorf("ProviderOfKey(%q…) = %q, want %q", key[:8], got, want)
		}
	}
	tiers := []struct {
		model string
		price map[string]any
		want  string
	}{
		{"claude-haiku-5-5", nil, "low"},
		{"claude-opus-5", nil, "high"},
		{"claude-sonnet-5-5", nil, "mid"},
		{"x", map[string]any{"prompt": 0.0, "completion": 0.0}, "free"},
		{"x", map[string]any{"prompt": 0.00001, "completion": 0.00003}, "high"},
	}
	for _, c := range tiers {
		if got := PriceTier(c.model, c.price); got != c.want {
			t.Errorf("PriceTier(%q, %v) = %q, want %q", c.model, c.price, got, c.want)
		}
	}
}

func TestBaseURLFor(t *testing.T) {
	cfg := map[string]any{"providerOptions": map[string]any{"compatible": map[string]any{"baseUrl": " http://ollama.lan:11434/ "}}}
	if got := BaseURLFor("compatible", cfg); got != "http://ollama.lan:11434" {
		t.Errorf("configured base = %q", got)
	}
	if got := BaseURLFor("anthropic", nil); got != "https://api.anthropic.com" {
		t.Errorf("default base = %q", got)
	}
	if got := BaseURLFor("compatible", nil); got != "" {
		t.Errorf("compatible default base = %q", got)
	}
}

func TestValidateHeaders(t *testing.T) {
	if r := ValidateHeaders(nil); !r.OK || r.Value != nil {
		t.Errorf("null = %+v", r)
	}
	if r := ValidateHeaders(map[string]any{}); !r.OK || r.Value != nil {
		t.Errorf("{} = %+v", r)
	}
	if r := ValidateHeaders(map[string]any{"X-Opencode-Session": " abc "}); !r.OK || r.Value["x-opencode-session"] != "abc" {
		t.Errorf("extra header = %+v", r)
	}
	for _, bad := range []string{"authorization", "Content-Type", "content-length", "Host", "cookie"} {
		if ValidateHeaders(map[string]any{bad: "x"}).OK {
			t.Errorf("%s was accepted", bad)
		}
	}
	if ValidateHeaders(map[string]any{"not a name!": "x"}).OK {
		t.Error("a junk name was accepted")
	}
	if ValidateHeaders(map[string]any{"a": ""}).OK {
		t.Error("an empty value was accepted")
	}
	if ValidateHeaders("x-opencode-session: abc").OK {
		t.Error("a string was accepted as a header map")
	}
	if ValidateHeaders([]any{[]any{"a", "b"}}).OK {
		t.Error("an array was accepted as a header map")
	}
	many := map[string]any{}
	for i := 0; i < 9; i++ {
		many["x-h-"+string(rune('0'+i))] = "v"
	}
	if ValidateHeaders(many).OK {
		t.Error("nine headers were accepted")
	}
}

func TestExtraHeadersFor(t *testing.T) {
	cfg := map[string]any{"providerOptions": map[string]any{"compatible": map[string]any{
		"headers": map[string]any{
			"X-Opencode-Session": "sess-1",
			"authorization":      "Bearer evil",
			"content-type":       "text/plain",
			"x-number":           float64(1),
		},
	}}}
	got := ExtraHeadersFor("compatible", cfg)
	want := map[string]string{"x-opencode-session": "sess-1"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("extra headers = %v", got)
	}
}
