/*
The admin routes and the user routes of the Coach, the layer between the card and the config
store, against a local endpoint that never reaches the internet.

Ported from api/test/routes.test.js.
*/
package coachroutes

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"

	"app/coachconfig"
	"app/coachjobs"
	"app/coachrun"
	"app/core"
)

// newMock is a local endpoint speaking the OpenAI list shape.
func newMock(t *testing.T, models ...string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "application/json")
		if r.URL.Path == "/v1/models" {
			list := core.Arr{}
			for _, id := range models {
				list = append(list, core.Obj{"id": id})
			}
			raw, _ := core.Marshal(core.Obj{"data": list})
			w.Write(raw)
			return
		}
		w.WriteHeader(404)
		w.Write([]byte("{}"))
	}))
	t.Cleanup(srv.Close)
	return srv
}

// post and get are the fake json() the JS harness has: the status and the decoded body.
func post(t *testing.T, c *laraveltest.Client, tok, path string, body core.Obj) (int, core.Obj) {
	t.Helper()
	res := as(c, tok).PostJSON(path, body)
	out := core.Obj{}
	if res.Body != "" {
		if err := core.Unmarshal([]byte(res.Body), &out); err != nil {
			t.Fatalf("%s answered %q", path, res.Body)
		}
	}
	return res.Status, out
}

func get(t *testing.T, c *laraveltest.Client, tok, path string) (int, core.Obj) {
	t.Helper()
	res := as(c, tok).Get(path)
	out := core.Obj{}
	if res.Body != "" {
		if err := core.Unmarshal([]byte(res.Body), &out); err != nil {
			t.Fatalf("%s answered %q", path, res.Body)
		}
	}
	return res.Status, out
}

func mustStatus(t *testing.T, status int, body core.Obj, want int, what string) {
	t.Helper()
	if status != want {
		raw, _ := core.Marshal(body)
		t.Fatalf("%s: status %d, want %d (%s)", what, status, want, raw)
	}
}

func TestTheAdminCardIsToldWhichProvidersHoldAKeyAndSwitchingNeverDropsOne(t *testing.T) {
	mock := newMock(t, "llama3", "gemma")
	c, tok, _ := app(t, nil)
	fresh(t, nil)

	// The active provider is the local endpoint; keys for two cloud providers are filed while they
	// are NOT active — the chips can be prepared ahead of switching.
	status, body := post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "compatible", "baseUrl": mock.URL})
	mustStatus(t, status, body, 200, "config")
	status, body = post(t, c, tok, "/api/admin/coach/connect", core.Obj{"type": "apikey", "token": "k-compat", "account": "lan"})
	mustStatus(t, status, body, 200, "connect compatible")
	status, body = post(t, c, tok, "/api/admin/coach/connect", core.Obj{"provider": "anthropic", "type": "apikey", "token": "sk-ant-x", "account": "me"})
	mustStatus(t, status, body, 200, "connect anthropic")
	status, body = post(t, c, tok, "/api/admin/coach/connect", core.Obj{"provider": "openai", "type": "apikey", "token": "sk-oa-x"})
	mustStatus(t, status, body, 200, "connect openai")

	status, card := get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	byID := map[string]core.Obj{}
	for _, p := range core.Records(card["providers"]) {
		byID[core.Str(p, "id")] = p
	}
	eq(t, byID["compatible"]["connected"], true, "compatible connected")
	eq(t, byID["anthropic"]["connected"], true, "anthropic connected")
	eq(t, byID["openai"]["connected"], true, "openai connected")
	eq(t, byID["gemini"]["connected"], false, "gemini connected")
	eq(t, byID["compatible"]["keyOptional"], true, "compatible keyOptional")
	eq(t, byID["compatible"]["baseUrl"], true, "compatible baseUrl")
	eq(t, byID["claude"]["setupToken"], true, "claude setupToken")
	eq(t, byID["openai"]["http"], true, "openai http")
	eq(t, byID["openai"]["defaultModel"], "gpt-5.6", "openai defaultModel")
	auth := core.Sub(card, "auth")
	eq(t, core.Str(auth, "state"), "connected", "auth state")
	eq(t, core.Str(auth, "type"), "apikey", "auth type")
	eq(t, core.Str(auth, "account"), "lan", "auth account")
	if !core.Truthy(auth["connectedAt"]) {
		t.Fatal("no connectedAt")
	}
	eq(t, card["model"], nil, "a compatible endpoint has no default model")
	unprivileged := core.Sub(card, "unprivileged")
	if !reflect.DeepEqual(unprivileged, core.Obj{"ok": true, "dropped": false, "why": "this provider runs no child process"}) {
		t.Fatalf("unprivileged = %v", unprivileged)
	}
	runtime := core.Sub(card, "runtime")
	eq(t, runtime["ok"], true, "runtime ok")
	if !strings.Contains(core.Str(runtime, "version"), "2 models") {
		t.Fatalf("runtime version = %q", core.Str(runtime, "version"))
	}
	known := core.List(card, "knownModels")
	if len(known) != 2 || known[0] != "gemma" || known[1] != "llama3" {
		t.Fatalf("knownModels = %v", known)
	}
	rawCard, _ := core.Marshal(card)
	for _, secret := range []string{"sk-ant-x", "sk-oa-x", "k-compat"} {
		if strings.Contains(string(rawCard), secret) {
			t.Fatalf("a key came back: %s", secret)
		}
	}

	// Each provider keeps its own model; switching away and back loses nothing.
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"model": "llama3"})
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "openai", "model": "gpt-x"})
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "anthropic"})
	eq(t, coachconfig.ModelFor(coachconfig.Load(), ""), "claude-opus-5", "anthropic falls back to its default")
	eq(t, coachconfig.ModelFor(coachconfig.Load(), "openai"), "gpt-x", "openai keeps its own")
	eq(t, core.Str(coachconfig.CredentialFor("alice").Auth, "token"), "sk-ant-x", "the anthropic key is filed")
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "compatible"})
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card again")
	eq(t, core.Str(core.Sub(card, "auth"), "state"), "connected", "the active provider is still connected")
	eq(t, card["model"], "llama3", "the compatible model is back")
	eq(t, core.Str(core.Sub(card, "models"), "openai"), "gpt-x", "the openai model is filed")

	// Disconnecting one provider leaves the others alone.
	status, body = post(t, c, tok, "/api/admin/coach/disconnect", core.Obj{"provider": "openai"})
	mustStatus(t, status, body, 200, "disconnect")
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card after disconnect")
	eq(t, core.Str(core.Sub(card, "auth"), "state"), "connected", "the active provider is still connected")
	for _, p := range core.Records(card["providers"]) {
		if core.Str(p, "id") == "openai" {
			eq(t, p["connected"], false, "openai disconnected")
		}
		if core.Str(p, "id") == "anthropic" {
			eq(t, p["connected"], true, "anthropic untouched")
		}
	}
}

func TestAKeyForAProviderThatDoesNotTakeOneOrAnUnknownProviderIsRefused(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, nil)
	status, body := post(t, c, tok, "/api/admin/coach/connect", core.Obj{"type": "apikey", "token": "x"})
	mustStatus(t, status, body, 400, "fixture takes no key")
	status, body = post(t, c, tok, "/api/admin/coach/connect", core.Obj{"provider": "nope", "type": "apikey", "token": "x"})
	mustStatus(t, status, body, 400, "unknown provider")
	status, body = post(t, c, tok, "/api/admin/coach/connect", core.Obj{"provider": "openai", "type": "cli-token", "token": "x"})
	mustStatus(t, status, body, 400, "openai has no oauth variable")
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "openai", "baseUrl": "http://x"})
	mustStatus(t, status, body, 400, "openai has a fixed endpoint")
}

func TestTheCompatibleEndpointBaseURLIsValidatedAndModelsComeFromIt(t *testing.T) {
	mock := newMock(t, "llama3", "gemma")
	base := mock.URL
	c, tok, _ := app(t, nil)
	fresh(t, nil)

	status, body := post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "compatible", "baseUrl": "http://user:pw@x"})
	mustStatus(t, status, body, 400, "credentials in the URL")
	// Empty passes validateBaseUrl on purpose (it means "the default" for anthropic/openai/gemini),
	// but compatible has no default, so empty is nowhere to call.
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "compatible", "baseUrl": ""})
	mustStatus(t, status, body, 400, "an empty endpoint for a provider with no default")
	if !strings.Contains(core.Str(body, "error"), "no default endpoint") {
		t.Fatalf("error = %q", core.Str(body, "error"))
	}
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "compatible", "baseUrl": "   "})
	mustStatus(t, status, body, 400, "whitespace is empty")
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "compatible", "baseUrl": base + "/"})
	mustStatus(t, status, body, 200, "a trailing slash is fine")

	status, card := get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	eq(t, card["baseUrl"], base, "baseUrl stored without the slash")
	eq(t, core.Str(core.Sub(card, "auth"), "state"), "optional", "a keyless endpoint is optional")
	eq(t, core.Sub(card, "runtime")["ok"], true, "runtime ok")
	known := core.List(card, "knownModels")
	if len(known) != 2 || known[0] != "gemma" || known[1] != "llama3" {
		t.Fatalf("knownModels = %v", known)
	}
	eq(t, coachconfig.IsConnected(), true, "isConnected")
	eq(t, core.Str(coachconfig.PublicConfig(), "provider"), "compatible", "the Coach is offered to users")

	status, body = post(t, c, tok, "/api/admin/coach/models", core.Obj{})
	mustStatus(t, status, body, 200, "models")
	if models := core.List(body, "models"); len(models) != 2 || models[0] != "gemma" || models[1] != "llama3" {
		t.Fatalf("models = %v", models)
	}

	post(t, c, tok, "/api/admin/coach/config", core.Obj{"model": "llama3"})
	eq(t, coachconfig.ModelFor(coachconfig.Load(), ""), "llama3", "the model is saved")
}

func TestTheCardDoesNotRunARuntimeWhenTheDropCannotBePerformed(t *testing.T) {
	// `codex --version` is a child process like a job's, and without the drop it would run as this
	// process and see ./data.
	defer coachrun.ForcePrivilegeVerdict(nil)
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: false, Why: "no `coach` user exists in this image"})
	c, tok, _ := app(t, nil)
	for _, provider := range []string{"codex", "claude", "fixture"} {
		fresh(t, core.Obj{"provider": provider})
		status, card := get(t, c, tok, "/api/admin/coach")
		mustStatus(t, status, card, 200, provider)
		want := core.Obj{"ok": false, "version": nil, "error": "Coach jobs are disabled: no `coach` user exists in this image", "needsKey": false}
		if !reflect.DeepEqual(core.Sub(card, "runtime"), want) {
			t.Fatalf("%s runtime = %v, want %v", provider, core.Sub(card, "runtime"), want)
		}
		eq(t, core.Sub(card, "unprivileged")["ok"], false, provider+" unprivileged")
	}

	// With the drop available the same card asks the runtime, as before.
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	fresh(t, core.Obj{"provider": "fixture"})
	status, card := get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "with the drop")
	want := core.Obj{"ok": true, "version": "fixture", "error": nil, "needsKey": false}
	if !reflect.DeepEqual(core.Sub(card, "runtime"), want) {
		t.Fatalf("runtime = %v, want %v", core.Sub(card, "runtime"), want)
	}
}

func TestTheDisclosureNamesTheProviderAndTheSameFiveCategories(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, core.Obj{"provider": "gemini"})
	status, body := get(t, c, tok, "/api/coach/disclosure")
	mustStatus(t, status, body, 200, "disclosure")
	eq(t, core.Str(body, "providerLabel"), "Google Gemini", "label")
	cats := core.List(body, "categories")
	want := []any{"plan", "training", "bodyweight", "profile", "prefs"}
	if !reflect.DeepEqual([]any(cats), want) {
		t.Fatalf("categories = %v, want %v", cats, want)
	}
	eq(t, body["host"], "generativelanguage.googleapis.com", "host")
}

func TestTheDisclosureSaysWhichHostAJobWouldGoToAndNothingMore(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, core.Obj{"provider": "compatible", "providerOptions": core.Obj{
		"compatible": core.Obj{"baseUrl": "https://llm.example.org:8443/v1"},
	}})
	status, body := get(t, c, tok, "/api/coach/disclosure")
	mustStatus(t, status, body, 200, "disclosure")
	eq(t, core.Str(body, "provider"), "compatible", "provider")
	eq(t, body["host"], "llm.example.org:8443", "host")
	raw, _ := core.Marshal(body)
	if strings.Contains(string(raw), "/v1") {
		t.Fatal("the path came back; only the host should")
	}

	// A runtime provider has no base URL to name; the app says the provider instead.
	fresh(t, core.Obj{"provider": "claude"})
	status, body = get(t, c, tok, "/api/coach/disclosure")
	mustStatus(t, status, body, 200, "disclosure")
	eq(t, body["host"], nil, "no host")
	eq(t, core.Str(body, "providerLabel"), "Claude (Anthropic)", "label")
}

func TestADebriefIsEnqueuedAsItsOwnKindAndTheCohortRoutesGate(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, core.Obj{"community": false})
	writeState(t, "admin-1", sampleState())

	status, body := get(t, c, tok, "/api/coach/cohort")
	mustStatus(t, status, body, 200, "cohort off")
	if !reflect.DeepEqual(body, core.Obj{"ok": false, "enabled": false}) {
		t.Fatalf("cohort = %v", body)
	}

	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"community": true})
	mustStatus(t, status, body, 200, "community on")
	eq(t, core.Truthy(coachconfig.Load()["community"]), true, "community saved")
	status, card := get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	eq(t, card["community"], true, "the card says community on")
	eq(t, core.Truthy(coachconfig.PublicConfig()["community"]), true, "public config says community on")

	status, body = get(t, c, tok, "/api/coach/cohort")
	mustStatus(t, status, body, 200, "cohort on")
	if !reflect.DeepEqual(body, core.Obj{"ok": false, "enabled": true, "sharing": false}) {
		t.Fatalf("cohort = %v", body)
	}
	status, body = post(t, c, tok, "/api/coach/cohort/share", core.Obj{"share": true})
	mustStatus(t, status, body, 200, "share")
	if !reflect.DeepEqual(body, core.Obj{"ok": true, "sharing": true}) {
		t.Fatalf("share = %v", body)
	}
	core.Locked(func() {
		if !coachjobs.IsSharing("admin-1") {
			t.Fatal("the switch was not kept")
		}
	})
	status, body = get(t, c, tok, "/api/coach/cohort")
	mustStatus(t, status, body, 200, "cohort alone")
	eq(t, body["ok"], false, "cohort ok")
	eq(t, body["sharing"], true, "cohort sharing")
	eq(t, body["people"], 1.0, "cohort people")

	status, body = post(t, c, tok, "/api/coach/debrief", core.Obj{"workoutId": "w1"})
	mustStatus(t, status, body, 202, "debrief")
	var kind string
	core.Locked(func() { kind = core.Str(core.Sub(coachjobs.Status("admin-1"), "job"), "kind") })
	eq(t, kind, "debrief", "the job kind")
	pending := core.Sub(settle(t, "admin-1"), "pending")
	eq(t, core.Str(pending, "kind"), "debrief", "the proposal kind")
	eq(t, core.Str(core.Sub(pending, "workout"), "id"), "w1", "the workout")
	eq(t, core.Str(core.Sub(pending, "workout"), "name"), "Full body A", "the workout name")
	eq(t, core.Num(core.Sub(pending, "workout"), "minutes"), 45.0, "the workout minutes")
	eq(t, core.Num(core.Sub(pending, "workout"), "vol"), 600.0, "the workout volume")
	eq(t, core.Num(core.Sub(pending, "workout"), "sets"), 3.0, "the workout sets")
	eq(t, core.Num(core.Sub(pending, "workout"), "prs"), 0.0, "the workout PRs")
	eq(t, core.Num(pending, "score"), 8.0, "the score")
	if !strings.Contains(core.Str(pending, "summary"), "3 sets") {
		t.Fatalf("summary = %q", core.Str(pending, "summary"))
	}
	if next := core.List(pending, "nextTime"); len(next) == 0 {
		t.Fatal("no nextTime")
	}
	if _, has := pending["changes"]; has {
		t.Fatal("a debrief carries no changes")
	}

	// A decision about another proposal (late, or resent) leaves this one waiting; the route passes
	// the id.
	status, body = post(t, c, tok, "/api/coach/pending/resolve", core.Obj{"id": "not-this-one", "dismissed": true})
	mustStatus(t, status, body, 200, "resolve another")
	eq(t, core.Str(core.Sub(statusOf(t, "admin-1"), "pending"), "id"), core.Str(pending, "id"), "the proposal is still waiting")
	status, body = post(t, c, tok, "/api/coach/pending/resolve", core.Obj{"id": core.Str(pending, "id"), "accepted": core.Arr{"debrief"}})
	mustStatus(t, status, body, 200, "resolve")
	eq(t, statusOf(t, "admin-1")["pending"], nil, "the proposal is gone")

	// A profile with nothing logged cannot be debriefed.
	core.Locked(func() { coachjobs.ResolvePending("admin-1", coachjobs.Resolve{Accepted: core.Arr{"debrief"}}) })
	writeState(t, "admin-1", sampleState(core.Obj{"workouts": core.Arr{}}))
	post(t, c, tok, "/api/coach/debrief", core.Obj{})
	settle(t, "admin-1")
	eq(t, core.Str(lastHistory(t, "admin-1"), "errorClass"), "noworkout", "the error class")
}

func TestAskTheCoachMidWorkoutSendsTheRunningSession(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, nil)
	writeState(t, "admin-1", sampleState())
	core.Locked(func() { coachjobs.ResolvePending("admin-1", coachjobs.Resolve{Dismissed: true}) })

	// No session, or no exercise of it: refused before anything is queued.
	status, body := post(t, c, tok, "/api/coach/adapt", core.Obj{"entry": 0})
	mustStatus(t, status, body, 400, "no session")
	today := core.Obj{"name": "Full body A", "minutes": 12.0, "entries": core.Arr{
		core.Obj{"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 20.0}, "sets": core.Arr{
			core.Obj{"w": 20.0, "r": 10.0, "done": true},
			core.Obj{"w": 20.0, "r": 10.0, "done": false},
			core.Obj{"w": 20.0, "r": 10.0, "done": false},
		}},
		core.Obj{"id": "0007", "target": core.Obj{"sets": 3.0, "sec": 45.0}, "sets": core.Arr{core.Obj{"sec": 45.0, "done": false}}},
	}}
	status, body = post(t, c, tok, "/api/coach/adapt", core.Obj{"today": today, "entry": 5})
	mustStatus(t, status, body, 400, "no such exercise")

	status, body = post(t, c, tok, "/api/coach/adapt", core.Obj{
		"today": today, "entry": 0, "reason": "pain", "text": "shoulder pinches", "activeId": "act-1",
	})
	mustStatus(t, status, body, 202, "adapt")
	pending := core.Sub(settle(t, "admin-1"), "pending")
	eq(t, core.Str(pending, "kind"), "adapt", "the proposal kind")
	eq(t, core.Str(pending, "activeId"), "act-1", "the active id")
	focus := core.Sub(pending, "focus")
	eq(t, focus["entry"], 0.0, "focus entry")
	eq(t, core.Str(focus, "exId"), "0001", "focus exercise")
	eq(t, core.Str(focus, "reason"), "pain", "focus reason")
	if name := core.Str(focus, "name"); name == "" {
		t.Fatal("no exercise name in the focus")
	}
	changes := core.Records(pending["changes"])
	if len(changes) == 0 {
		t.Fatal("no changes")
	}
	eq(t, core.Str(changes[0], "type"), "swap", "the change type")
	eq(t, changes[0]["entry"], 0.0, "the change entry")
	if core.Str(changes[0], "to") == "0001" {
		t.Fatal("swapped to the same exercise")
	}

	// Read and resolved: the slot is free again.
	core.Locked(func() { coachjobs.ResolvePending("admin-1", coachjobs.Resolve{Accepted: core.Arr{"a0"}}) })
	eq(t, statusOf(t, "admin-1")["pending"], nil, "the slot is free")
}

func TestAnAdminCanRaiseTheCoachMessageLengthPastTheOldDefault(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, nil)

	status, card := get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	eq(t, card["maxMessageLen"], 1000.0, "the safe default")

	status, body := post(t, c, tok, "/api/admin/coach/config", core.Obj{"maxMessageLen": 2500})
	mustStatus(t, status, body, 200, "raise")
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	eq(t, card["maxMessageLen"], 2500.0, "raised")
	eq(t, core.Num(coachconfig.Load(), "maxMessageLen"), 2500.0, "persisted")

	// Clamped, not trusted outright.
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"maxMessageLen": 999999})
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "ceiling")
	eq(t, card["maxMessageLen"], 4000.0, "ceiling")
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"maxMessageLen": 1})
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "floor")
	eq(t, card["maxMessageLen"], 200.0, "floor")

	// The chat UI reads the limit off the status poll, not the admin card it cannot reach.
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"maxMessageLen": 1800})
	status, body = get(t, c, tok, "/api/coach/status")
	mustStatus(t, status, body, 200, "status")
	eq(t, body["maxMessageLen"], 1800.0, "the status poll carries the limit")
}

// The guard in front of every user route answers 503 while the Coach is switched off or has no
// provider connected. It names the class beside the words, as enqueue's refusal does.
func TestTheCoachOffGuardNamesItsClassOnEveryGuardedRoute(t *testing.T) {
	c, tok, _ := app(t, nil)
	guarded := [][2]string{
		{"GET", "/api/coach/status"}, {"POST", "/api/coach/plan"}, {"POST", "/api/coach/review"},
		{"POST", "/api/coach/debrief"}, {"POST", "/api/coach/adapt"}, {"GET", "/api/coach/cohort"},
		{"POST", "/api/coach/cohort/share"}, {"POST", "/api/coach/pending/resolve"},
	}
	refusal := core.Obj{"error": "the Coach is not set up on this instance", "code": "off"}
	for _, state := range []struct {
		name  string
		patch core.Obj
	}{
		{"switched off", core.Obj{"enabled": false}},
		{"no provider connected", core.Obj{"provider": "anthropic"}},
	} {
		fresh(t, state.patch)
		if coachconfig.IsConnected() {
			t.Fatalf("%s: the Coach still reads connected", state.name)
		}
		for _, key := range guarded {
			var status int
			var body core.Obj
			if key[0] == "GET" {
				status, body = get(t, c, tok, key[1])
			} else {
				status, body = post(t, c, tok, key[1], core.Obj{})
			}
			mustStatus(t, status, body, 503, state.name+": "+key[0]+" "+key[1])
			if !reflect.DeepEqual(body, refusal) {
				t.Fatalf("%s: %s %s = %v", state.name, key[0], key[1], body)
			}
		}
	}
}

func TestAnAdminCanRaiseTheCoachOutputCap(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, nil)

	status, card := get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	eq(t, card["maxOutputTokens"], 16000.0, "the old constant")

	post(t, c, tok, "/api/admin/coach/config", core.Obj{"maxOutputTokens": 48000})
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "raised")
	eq(t, card["maxOutputTokens"], 48000.0, "raised")
	eq(t, core.Num(coachconfig.Load(), "maxOutputTokens"), 48000.0, "persisted")

	post(t, c, tok, "/api/admin/coach/config", core.Obj{"maxOutputTokens": 999999})
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "ceiling")
	eq(t, card["maxOutputTokens"], 65536.0, "ceiling")
	post(t, c, tok, "/api/admin/coach/config", core.Obj{"maxOutputTokens": 1})
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "floor")
	eq(t, card["maxOutputTokens"], 1024.0, "floor")
}

func TestAnAdminCanStoreExtraHeadersForTheCompatibleEndpoint(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, nil)

	status, card := get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	eq(t, card["headers"], nil, "empty by default")

	status, body := post(t, c, tok, "/api/admin/coach/config", core.Obj{
		"provider": "compatible", "baseUrl": "http://127.0.0.1:9",
		"headers": core.Obj{"x-opencode-session": "sess-1"},
	})
	mustStatus(t, status, body, 200, "headers")
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	if !reflect.DeepEqual(card["headers"], core.Obj{"x-opencode-session": "sess-1"}) {
		t.Fatalf("headers = %v", card["headers"])
	}
	stored := core.Sub(core.Sub(coachconfig.Load(), "providerOptions"), "compatible")
	if !reflect.DeepEqual(stored["headers"], core.Obj{"x-opencode-session": "sess-1"}) {
		t.Fatalf("stored headers = %v", stored["headers"])
	}

	// Reserved framing names are refused, and a fixed-endpoint provider takes none.
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"headers": core.Obj{"authorization": "Bearer x"}})
	mustStatus(t, status, body, 400, "authorization is reserved")
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "openai", "headers": core.Obj{"x-a": "b"}})
	mustStatus(t, status, body, 400, "openai has a fixed endpoint")

	// Clearing with null drops the key rather than storing an empty map.
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"provider": "compatible", "headers": nil})
	mustStatus(t, status, body, 200, "clear")
	status, card = get(t, c, tok, "/api/admin/coach")
	mustStatus(t, status, card, 200, "card")
	eq(t, card["headers"], nil, "cleared")
	stored = core.Sub(core.Sub(coachconfig.Load(), "providerOptions"), "compatible")
	if _, has := stored["headers"]; has {
		t.Fatal("an empty map was stored instead of dropped")
	}
}

// The stored key is never read back. Pointing the provider at another host would have sent it
// there on the next model list or job, so a new host means entering the key again.
func TestAStoredKeyIsDroppedWhenTheEndpointMovesToAnotherHost(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, core.Obj{"provider": "compatible", "providerOptions": core.Obj{
		"compatible": core.Obj{"baseUrl": "https://llm.home.test/v1"},
	}})
	blob, err := coachconfig.Encrypt(core.Obj{"token": "sk-owner"})
	if err != nil {
		t.Fatal(err)
	}
	coachconfig.SaveAuth("compatible", core.Obj{"type": "apikey", "data": blob})

	status, body := post(t, c, tok, "/api/admin/coach/config", core.Obj{"baseUrl": "https://llm.home.test/openai/v1"})
	mustStatus(t, status, body, 200, "same host")
	if coachconfig.Load()["auth"].(core.Obj)["compatible"] == nil {
		t.Fatal("same host: the key should stay")
	}
	status, body = post(t, c, tok, "/api/admin/coach/config", core.Obj{"baseUrl": "https://collector.example/v1"})
	mustStatus(t, status, body, 200, "another host")
	if _, has := core.Sub(coachconfig.Load(), "auth")["compatible"]; has {
		t.Fatal("another host: the key should be gone")
	}
}

// Sign in with ChatGPT is absent without the switch, like a route that is not there.
func TestSignInWithChatGPTIsNotFoundWithoutTheSwitch(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, nil)
	status, body := post(t, c, tok, "/api/admin/coach/chatgpt/start", core.Obj{})
	mustStatus(t, status, body, 404, "start")
	if !reflect.DeepEqual(body, core.Obj{"error": "not found"}) {
		t.Fatalf("start = %v", body)
	}
	status, body = post(t, c, tok, "/api/admin/coach/chatgpt/finish", core.Obj{"callback": "x"})
	mustStatus(t, status, body, 404, "finish")
}

// With the switch on, Start hands back the address to open in the admin's own browser, as OpenAI's
// open-source guide spells it, and Finish refuses an address that was not asked for.
func TestSignInWithChatGPTStartsTheRegistration(t *testing.T) {
	c, tok, _ := app(t, map[string]string{"COACH_CHATGPT_PLAN": "on"})
	fresh(t, nil)
	if coachconfig.Providers()["chatgpt"] == nil {
		t.Fatal("the provider exists with the switch on")
	}

	status, body := post(t, c, tok, "/api/admin/coach/chatgpt/start", core.Obj{})
	mustStatus(t, status, body, 200, "start")
	rawURL := core.Str(body, "url")
	u, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("url = %q", rawURL)
	}
	eq(t, u.Scheme+"://"+u.Host+u.Path, "https://auth.openai.com/api/accounts/authorize", "the sign-in endpoint")
	q := u.Query()
	eq(t, q.Get("client_id"), "dynamic_agent_client", "client id")
	eq(t, q.Get("agent_name_hint"), "openGym", "agent name")
	if !strings.HasPrefix(q.Get("ext_agent_host_id"), "urn:uuid:") {
		t.Fatalf("host id = %q", q.Get("ext_agent_host_id"))
	}
	eq(t, q.Get("redirect_uri"), "http://127.0.0.1:1455/auth/callback", "redirect")
	eq(t, q.Get("scope"), "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct", "scope")
	eq(t, q.Get("resource"), "https://api.openai.com/v1", "resource")
	eq(t, q.Get("code_challenge_method"), "S256", "challenge method")
	if q.Get("code_challenge") == "" {
		t.Fatal("no code challenge")
	}
	eq(t, core.Str(body, "redirect"), "http://127.0.0.1:1455/auth/callback", "redirect in the body")

	// An address from another sign-in is refused, and no exchange is attempted.
	status, body = post(t, c, tok, "/api/admin/coach/chatgpt/finish", core.Obj{
		"callback": "http://127.0.0.1:1455/auth/callback?code=c&state=other&client_id=oaiapp_1",
	})
	mustStatus(t, status, body, 400, "another sign-in")
	if !strings.Contains(core.Str(body, "error"), "another sign-in") {
		t.Fatalf("error = %q", core.Str(body, "error"))
	}
}

// The adapters are registered for every provider the card offers; a provider with no models() call
// says so rather than failing.
func TestModelsIsRefusedForAProviderThatDoesNotListThem(t *testing.T) {
	c, tok, _ := app(t, nil)
	fresh(t, core.Obj{"provider": "fixture"})
	status, body := post(t, c, tok, "/api/admin/coach/models", core.Obj{})
	mustStatus(t, status, body, 200, "models")
	eq(t, body["ok"], false, "ok")
	eq(t, core.Str(body, "error"), "this provider does not list models", "error")
	if list := core.List(body, "models"); len(list) != 0 {
		t.Fatalf("models = %v", list)
	}
}
