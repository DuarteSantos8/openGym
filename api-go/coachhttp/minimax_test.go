/* The MiniMax adapter: the default model, endpoint and max_tokens field.
   Ported from the invoke case of api/test/adapters-minimax.test.js. */

package coachhttp

import (
	"testing"

	"app/core"
)

func TestMinimaxDefaultModelAndEndpoint(t *testing.T) {
	fs := newFakeServer(t, func(n int, c wireCall) (int, string) { return 200, answerBody() })
	env := core.Obj{"MINIMAX_API_KEY": "test-key"}
	r := MinimaxAdapter.Invoke(InvokeOpts{Cfg: cfgFor("minimax", fs.URL), Prompt: "P", Env: env})
	if r.Code != 0 {
		t.Fatalf("code %d: %s", r.Code, r.Stderr)
	}
	c := fs.call(0)
	if got := c.headers.Get("Authorization"); got != "Bearer test-key" {
		t.Errorf("authorization = %q", got)
	}
	if got := core.Str(c.body, "model"); got != HTTPProviders["minimax"].DefaultModel {
		t.Errorf("model = %q", got)
	}
	if _, has := c.body["max_tokens"]; !has {
		t.Errorf("no max_tokens: %v", c.body)
	}
	if _, has := c.body["max_completion_tokens"]; has {
		t.Errorf("max_completion_tokens was sent: %v", c.body)
	}
	// The default base already names /v1, so the path is not doubled.
	if got := EndpointURL(BaseURLFor("minimax", nil), MinimaxSpec.Path("m")); got != "https://api.minimax.io/v1/chat/completions" {
		t.Errorf("endpoint = %q", got)
	}
}
