// The adapter registry: every provider config offers has an adapter and vice versa, and each one
// says whether it spawns. Ported from the registry cases of api/test/adapters.test.js and
// adapters-http.test.js.
package coachadapters

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"app/coachconfig"
	"app/core"
)

func TestEveryProviderTheConfigOffersHasAnAdapterAndViceVersa(t *testing.T) {
	t.Setenv("COACH_CHATGPT_PLAN", "on")
	for _, id := range coachconfig.ProviderIDs() {
		if AdapterFor(id) == nil {
			t.Fatalf("no adapter for %q", id)
		}
	}
	for id := range Adapters() {
		if coachconfig.Providers()[id] == nil {
			t.Fatalf("adapter %q has no config row", id)
		}
	}
	if AdapterFor("not-a-provider") != nil {
		t.Fatal("an unknown provider answered an adapter")
	}

	// chatgpt exactly when the preview switch is on, as index.js spreads it conditionally.
	t.Setenv("COACH_CHATGPT_PLAN", "")
	if AdapterFor("chatgpt") != nil {
		t.Fatal("the ChatGPT-plan provider is registered with the switch off")
	}
	if coachconfig.Providers()["chatgpt"] != nil {
		t.Fatal("the config offers a provider no adapter answers")
	}
}

func TestEveryAdapterStatesWhetherItSpawnsAndTheHTTPSOnesDoNot(t *testing.T) {
	t.Setenv("COACH_CHATGPT_PLAN", "on")
	for id, a := range Adapters() {
		switch id {
		case "fixture", "claude", "codex":
			if !a.Spawns() {
				t.Fatalf("%s must spawn: the privilege gate reads this", id)
			}
		default:
			if a.Spawns() {
				t.Fatalf("%s is a fetch and must not require a privilege drop", id)
			}
			if p := coachconfig.Providers()[id]; p == nil || p.Runtime != "HTTPS" {
				t.Fatalf("%s is not described as an HTTPS provider", id)
			}
		}
	}
}

func TestTheFixtureNeedsNoCredentialAndIsAlwaysReady(t *testing.T) {
	r := Fixture{}.Check(nil, nil)
	if !r.OK || r.Version != "fixture" {
		t.Fatalf("got %+v", r)
	}
	if p := coachconfig.Providers()["fixture"]; p.APIKeyEnv != "" || p.OAuthEnv != "" {
		t.Fatalf("the fixture asks for a credential: %+v", p)
	}
}

// TestTheHTTPSAdaptersReachTheWireThroughTheRegistry drives the wrapper once: the system half and
// the schema the pipeline sets land in the request coachhttp sends.
func TestTheHTTPSAdaptersReachTheWireThroughTheRegistry(t *testing.T) {
	var sent core.Obj
	was := outboundClient
	outboundClient = func(int) *http.Client {
		return &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &sent)
			return &http.Response{
				StatusCode: 200, Status: "OK", Header: http.Header{},
				Body: io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"{\"coach_contract\":1,\"nochange\":true,\"reading\":\"fine\"}"},"finish_reason":"stop"}]}`)),
			}, nil
		})}
	}
	t.Cleanup(func() { outboundClient = was })

	a := AdapterFor("openai")
	if a == nil {
		t.Fatal("no openai adapter")
	}
	r := a.Invoke(InvokeOpts{
		Prompt: "P", System: "RULES", Model: "gpt-x", TimeoutMs: 60000,
		Env: core.Obj{"OPENAI_API_KEY": "sk-oa-1"},
	})
	if r.Code != 0 || !strings.Contains(r.Text, "nochange") {
		t.Fatalf("got %+v", r)
	}
	if sent["model"] != "gpt-x" {
		t.Fatalf("got %v", sent["model"])
	}
	msgs := core.Records(core.List(sent, "messages"))
	if len(msgs) != 2 || !strings.HasSuffix(core.Str(msgs[0], "content"), "\n\nRULES") || core.Str(msgs[1], "content") != "P" {
		t.Fatalf("the system half did not reach the wire: %v", msgs)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
