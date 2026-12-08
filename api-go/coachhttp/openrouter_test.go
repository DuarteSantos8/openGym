/* The OpenRouter adapter: its own base, attribution headers, the web plugin only when asked, and
   prices from the listing. Ported from the OpenRouter case of api/test/adapters-http.test.js. */

package coachhttp

import (
	"reflect"
	"testing"

	"app/core"
)

func TestOpenRouter(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"choices":[{"message":{"content":` + mustJSON(testAnswer) +
			`,"annotations":[{"type":"url_citation","url_citation":{"url":"https://example.org/p","title":"P"}}]},"finish_reason":"stop"}]}`
	})
	env := core.Obj{"OPENROUTER_API_KEY": "sk-or-v1-x"}
	r := OpenRouterAdapter.Invoke(InvokeOpts{Cfg: cfgFor("openrouter", fs.URL), Prompt: "P", Env: env, Web: true})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	if want := ([]Source{{URL: "https://example.org/p", Title: "P"}}); !reflect.DeepEqual(r.Sources, want) {
		t.Errorf("sources = %v", r.Sources)
	}
	c := fs.call(0)
	if c.path != "/v1/chat/completions" {
		t.Errorf("path = %q", c.path)
	}
	if got := c.headers.Get("Authorization"); got != "Bearer sk-or-v1-x" {
		t.Errorf("authorization = %q", got)
	}
	if got := c.headers.Get("X-Title"); got != "openGym" {
		t.Errorf("x-title = %q", got)
	}
	if got := c.headers.Get("Http-Referer"); got != "https://opengym.ch" {
		t.Errorf("http-referer = %q", got)
	}
	if got := core.Str(c.body, "model"); got != HTTPProviders["openrouter"].DefaultModel {
		t.Errorf("model = %q", got)
	}
	if want := (core.Arr{core.Obj{"id": "web", "max_results": float64(5)}}); !reflect.DeepEqual(c.body["plugins"], want) {
		t.Errorf("plugins = %v", c.body["plugins"])
	}
	// Its own base already names /v1.
	if got := EndpointURL(BaseURLFor("openrouter", nil), OpenRouterSpec.Path("m")); got != "https://openrouter.ai/api/v1/chat/completions" {
		t.Errorf("endpoint = %q", got)
	}

	// No web plugin unless research is on.
	OpenRouterAdapter.Invoke(InvokeOpts{Cfg: cfgFor("openrouter", fs.URL), Prompt: "P", Env: core.Obj{"OPENROUTER_API_KEY": "k"}})
	if _, has := fs.call(1).body["plugins"]; has {
		t.Errorf("plugins without web: %v", fs.call(1).body["plugins"])
	}

	// The listing carries USD prices per token.
	listing := newFakeServer(t, func(n int, c wireCall) (int, string) {
		return 200, `{"data":[{"id":"a/b","pricing":{"prompt":"0.000001","completion":"0.000002"}}]}`
	})
	m := OpenRouterAdapter.Models(cfgFor("openrouter", listing.URL), core.Obj{"OPENROUTER_API_KEY": "k"}, HTTPOpts{})
	if !m.OK {
		t.Fatalf("models = %+v", m)
	}
	want := core.Obj{"a/b": core.Obj{"prompt": 0.000001, "completion": 0.000002}}
	if !reflect.DeepEqual(m.Prices, want) {
		t.Errorf("prices = %#v", m.Prices)
	}
}
