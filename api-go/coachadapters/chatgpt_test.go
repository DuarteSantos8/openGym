// The ChatGPT-plan adapter: the session it reads and renews, the Responses request it puts on the
// wire, and the deadline that survives the body read. Ported from the chatgpt cases of
// api/test/chatgpt-stream-timeout.test.js and chatgpt-plan.test.js, with no network anywhere.
package coachadapters

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"app/coachconfig"
	"app/coachkit"
	"app/coachrun"
	"app/core"
)

// tempData is helpers.mjs's tempData(): a data directory holding the instance secret, and the
// config caches forgotten so the next Load reads it.
func tempData(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DATA_DIR", dir)
	t.Setenv("COACH_CHATGPT_PLAN", "on")
	t.Setenv("COACH_DISABLED", "")
	coachconfig.Reset()
	t.Cleanup(coachconfig.Reset)
	return dir
}

// signIn files a ChatGPT session the way the admin card does.
func signIn(t *testing.T, cred core.Obj) {
	t.Helper()
	blob, err := coachconfig.Encrypt(cred)
	if err != nil {
		t.Fatal(err)
	}
	coachconfig.SaveAuth(ChatGPTProvider, core.Obj{
		"type": "oauth", "account": "a@b.c", "connectedAt": "2026-01-01T00:00:00.000Z", "data": blob,
	})
}

// script is a fake fetch: each call recorded, answered from a script that repeats its last reply.
type script struct {
	calls  []*http.Request
	bodies []string
	reply  func(n int, req *http.Request) (*http.Response, error)
}

func (s *script) fetch(req *http.Request) (*http.Response, error) {
	s.calls = append(s.calls, req)
	body := ""
	if req.Body != nil {
		b, _ := io.ReadAll(req.Body)
		body = string(b)
	}
	s.bodies = append(s.bodies, body)
	return s.reply(len(s.calls), req)
}

func answer(status int, body string) func(int, *http.Request) (*http.Response, error) {
	return func(int, *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: status,
			Status:     http.StatusText(status),
			Header:     http.Header{},
			Body:       io.NopCloser(strings.NewReader(body)),
		}, nil
	}
}

func TestWithoutASignInThereIsNoSessionAndNoEmptyRequest(t *testing.T) {
	tempData(t)
	f := &script{reply: answer(500, "never called")}
	r := ChatGPT{}.Models(nil, nil, ChatOpts{Fetch: f.fetch})
	if r.OK || r.Error != "not signed in with ChatGPT yet" {
		t.Fatalf("got %+v", r)
	}
	if len(f.calls) != 0 {
		t.Fatalf("%d requests went out with no credential", len(f.calls))
	}
	inv := ChatGPT{}.Invoke(InvokeOpts{Prompt: "hi", Fetch: f.fetch})
	if inv.Code != 1 || inv.Stderr != "401 not signed in with ChatGPT yet" || inv.TimedOut {
		t.Fatalf("got %+v", inv)
	}
}

func TestTheModelListIsTheOneThePlanVisibilityAllows(t *testing.T) {
	tempData(t)
	signIn(t, core.Obj{"token": "access", "exp": core.NowMs() + 3600000})
	f := &script{reply: answer(200, `{"models":[{"slug":"gpt-5","visibility":"list"},{"slug":"hidden","visibility":"hide"},{"slug":"gpt-5-mini","visibility":"list"}]}`)}
	r := ChatGPT{}.Models(nil, nil, ChatOpts{Fetch: f.fetch})
	if !r.OK || len(r.Models) != 2 || r.Models[0] != "gpt-5" || r.Models[1] != "gpt-5-mini" {
		t.Fatalf("got %+v", r)
	}
	c := f.calls[0]
	if c.URL.String() != coachrun.Resource+"/models" {
		t.Fatalf("got %s", c.URL)
	}
	if got := c.Header.Get("authorization"); got != "Bearer access" {
		t.Fatalf("got %q", got)
	}

	// The check is the list: a plan credential that cannot list is a sign-in the job would fail on.
	was := chatgptFetch
	chatgptFetch = f.fetch
	t.Cleanup(func() { chatgptFetch = was })
	check := ChatGPT{}.Check(nil, nil)
	if !check.OK || check.Version != chatGPTHostLine+" · 2 models" || len(check.Models) != 2 {
		t.Fatalf("got %+v", check)
	}
}

func TestTheRequestFollowsThePlanPreviewRules(t *testing.T) {
	tempData(t)
	signIn(t, core.Obj{"token": "access", "exp": core.NowMs() + 3600000})
	sse := "data: {\"type\":\"response.output_text.delta\",\"delta\":\"{\\\"coach_contract\\\":1}\"}\n\n" +
		"data: {\"type\":\"response.completed\"}\n\n"
	f := &script{reply: answer(200, sse)}
	r := ChatGPT{}.Invoke(InvokeOpts{Prompt: "P", System: "RULES", Model: "gpt-x", TimeoutMs: 60000, Fetch: f.fetch})
	if r.Code != 0 || r.Text != `{"coach_contract":1}` || r.TimedOut || r.SpawnError {
		t.Fatalf("got %+v", r)
	}
	if len(f.calls) != 1 {
		t.Fatalf("%d requests, want one: a chosen model never lists first", len(f.calls))
	}
	c := f.calls[0]
	if c.URL.String() != coachrun.Resource+"/responses" || c.Method != http.MethodPost {
		t.Fatalf("got %s %s", c.Method, c.URL)
	}
	if c.Header.Get("accept") != "text/event-stream" {
		t.Fatalf("got %q", c.Header.Get("accept"))
	}
	var body core.Obj
	if err := json.Unmarshal([]byte(f.bodies[0]), &body); err != nil {
		t.Fatal(err)
	}
	if body["stream"] != true || body["store"] != false {
		t.Fatalf("the preview rules were not followed: %s", f.bodies[0])
	}
	if body["instructions"] != coachkit.SystemPrompt+"\n\nRULES" {
		t.Fatalf("the rules are not the shared prompt plus the task's: %q", body["instructions"])
	}
	if _, ok := body["max_output_tokens"]; ok {
		t.Fatal("the preview refuses an output-token cap")
	}
}

func TestAnExpiredSessionIsRenewedAndSaved(t *testing.T) {
	tempData(t)
	signIn(t, core.Obj{"token": "old", "refresh": "r1", "clientId": "cid", "exp": core.NowMs() - 1000})
	f := &script{reply: func(n int, req *http.Request) (*http.Response, error) {
		if strings.HasSuffix(req.URL.Path, "/token") {
			return answer(200, `{"access_token":"new","refresh_token":"r2","expires_in":3600}`)(n, req)
		}
		return answer(200, `{"data":[{"id":"gpt-x"}]}`)(n, req)
	}}
	r := ChatGPT{}.Models(nil, nil, ChatOpts{Fetch: f.fetch})
	if !r.OK || len(r.Models) != 1 {
		t.Fatalf("got %+v", r)
	}
	if len(f.calls) != 2 || !strings.HasSuffix(f.calls[0].URL.Path, "/token") {
		t.Fatalf("want one renewal then one list, got %d", len(f.calls))
	}
	// The renewed token was saved: the next call spends it without asking OpenAI again.
	saved := coachconfig.Decrypt(core.Str(coachconfig.AuthFor(coachconfig.Load(), ChatGPTProvider), "data"))
	if core.Str(saved, "token") != "new" || core.Str(saved, "refresh") != "r2" {
		t.Fatalf("got %v", saved)
	}
	f.calls = nil
	if again := (ChatGPT{}).Models(nil, nil, ChatOpts{Fetch: f.fetch}); !again.OK || len(f.calls) != 1 {
		t.Fatalf("got %+v after %d calls", again, len(f.calls))
	}
}

func TestDisconnectingRemovesTheSignInAndRevokesTheSession(t *testing.T) {
	tempData(t)
	signIn(t, core.Obj{"token": "access", "refresh": "r1", "clientId": "cid", "exp": core.NowMs() + 3600000})
	f := &script{reply: answer(200, `{}`)}
	DisconnectSession(f.fetch)
	if coachconfig.AuthFor(coachconfig.Load(), ChatGPTProvider) != nil {
		t.Fatal("the local sign-in is still there")
	}
	if len(f.calls) != 1 || !strings.HasSuffix(f.calls[0].URL.Path, "/revoke") {
		t.Fatalf("%d calls, want the revoke", len(f.calls))
	}
}

/* ---------- the deadline while reading the body ---------- */

// slowBody sends its bytes only after `delay`, unless the request is cancelled first: what a
// provider that has accepted the request and then thinks for a long time looks like.
type slowBody struct {
	ctx   context.Context
	body  []byte
	delay time.Duration
	done  bool
}

func (b *slowBody) Read(p []byte) (int, error) {
	select {
	case <-time.After(b.delay):
		if b.done {
			return 0, io.EOF
		}
		b.done = true
		return copy(p, b.body), nil
	case <-b.ctx.Done():
		return 0, b.ctx.Err()
	}
}

func (b *slowBody) Close() error { return nil }

func slowFetch(body string, delay time.Duration, onStart func()) coachrun.Fetch {
	return func(req *http.Request) (*http.Response, error) {
		if onStart != nil {
			onStart()
		}
		return &http.Response{StatusCode: 200, Status: "OK", Header: http.Header{}, Body: &slowBody{ctx: req.Context(), body: []byte(body), delay: delay}}, nil
	}
}

func TestChatGPTRequestsKeepTheirDeadlineAndCallerCancellationWhileReadingTheBody(t *testing.T) {
	tempData(t)
	signIn(t, core.Obj{"token": "access", "exp": core.NowMs() + 3600000})
	const sse = "data: {\"type\":\"response.completed\"}\n\n"

	timedOut := ChatGPT{}.Invoke(InvokeOpts{Prompt: "hi", Model: "gpt-x", TimeoutMs: 10, Fetch: slowFetch(sse, 80*time.Millisecond, nil)})
	if !timedOut.TimedOut {
		t.Fatalf("got %+v", timedOut)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancelled := ChatGPT{}.Invoke(InvokeOpts{Prompt: "hi", Model: "gpt-x", Ctx: ctx,
		Fetch: slowFetch(sse, 80*time.Millisecond, func() { go func() { time.Sleep(time.Millisecond); cancel() }() })})
	if cancelled.Code != 1 || cancelled.TimedOut || !strings.Contains(cancelled.Stderr, "cancelled") {
		t.Fatalf("got %+v", cancelled)
	}

	models := ChatGPT{}.Models(nil, nil, ChatOpts{TimeoutMs: 10, Fetch: slowFetch(`{"data":[{"id":"gpt-x"}]}`, 80*time.Millisecond, nil)})
	if models.OK || models.Error != "timed out" || len(models.Models) != 0 {
		t.Fatalf("got %+v", models)
	}

	fetched := false
	pre, preCancel := context.WithCancel(context.Background())
	preCancel()
	preCancelled := ChatGPT{}.Invoke(InvokeOpts{Prompt: "hi", Model: "gpt-x", Ctx: pre, Fetch: func(*http.Request) (*http.Response, error) {
		fetched = true
		return nil, http.ErrHandlerTimeout
	}})
	if fetched {
		t.Fatal("a cancelled job put a request on the wire")
	}
	if preCancelled.Code != 1 || !strings.Contains(preCancelled.Stderr, "cancelled") {
		t.Fatalf("got %+v", preCancelled)
	}
}

func TestAModelIsChosenFromTheListWhenTheCallerNamesNone(t *testing.T) {
	tempData(t)
	signIn(t, core.Obj{"token": "access", "exp": core.NowMs() + 3600000})
	sse := "data: {\"type\":\"response.completed\"}\n\n"
	f := &script{reply: func(n int, req *http.Request) (*http.Response, error) {
		if strings.HasSuffix(req.URL.Path, "/models") {
			return answer(200, `{"data":[{"id":"first-model"},{"id":"second-model"}]}`)(n, req)
		}
		return answer(200, sse)(n, req)
	}}
	r := ChatGPT{}.Invoke(InvokeOpts{Prompt: "hi", TimeoutMs: 60000, Fetch: f.fetch})
	if r.Code != 0 {
		t.Fatalf("got %+v", r)
	}
	if len(f.calls) != 2 || !strings.HasSuffix(f.calls[0].URL.Path, "/models") {
		t.Fatalf("%d calls", len(f.calls))
	}
	var body core.Obj
	if err := json.Unmarshal([]byte(f.bodies[1]), &body); err != nil {
		t.Fatal(err)
	}
	if core.Str(body, "model") != "first-model" {
		t.Fatalf("got %q", core.Str(body, "model"))
	}
}

func TestAFoldedFailureIsTheProvidersOwnSentence(t *testing.T) {
	tempData(t)
	signIn(t, core.Obj{"token": "access", "exp": core.NowMs() + 3600000})
	f := &script{reply: answer(200, "data: {\"type\":\"response.failed\",\"response\":{\"error\":{\"code\":\"subscription_sharing_usage_limit_exceeded\"}}}\n\n")}
	r := ChatGPT{}.Invoke(InvokeOpts{Prompt: "hi", Model: "gpt-x", TimeoutMs: 60000, Fetch: f.fetch})
	if r.Code != 1 || !strings.Contains(r.Stderr, "usage limit") {
		t.Fatalf("got %+v", r)
	}

	// A non-2xx keeps its status, which is what the pipeline's auth/quota regexes key on.
	g := &script{reply: answer(401, `{"error":{"message":"bad token"}}`)}
	bad := ChatGPT{}.Invoke(InvokeOpts{Prompt: "hi", Model: "gpt-x", TimeoutMs: 60000, Fetch: g.fetch})
	if bad.Code != 1 || bad.Stderr != "401 bad token" {
		t.Fatalf("got %+v", bad)
	}
}
