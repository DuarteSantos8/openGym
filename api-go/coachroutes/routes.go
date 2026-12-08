/*
	HTTP surface for the Coach — user routes and admin routes.

Ported from api/coach/routes.js. The JS takes server.js's helpers as a factory; here they are the
core package's own (RequireUser, ReadBody, RequireAdmin), so the routes read the same.

Locking: every handler runs holding core.Mu. The provider calls (a check, a model list, the sign-in
exchange, local discovery) wait on the network and are wrapped in core.Yield, as the JS awaits them.
*/
package coachroutes

import (
	"errors"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/coachadapters"
	"app/coachconfig"
	"app/coachhttp"
	"app/coachjobs"
	"app/coachkit"
	"app/coachlib"
	"app/coachpayload"
	"app/coachrun"
	"app/core"
)

// Job failures the user sees, in the app's own voice. The raw provider detail never reaches them —
// it goes to the admin card, which is where someone can act on it (FR-47).
var userError = map[string]string{
	"off":          "the Coach is not set up on this instance",
	"busy":         "the Coach is already thinking about your training",
	"cap":          "the Coach is taking a rest day, try again tomorrow",
	"consent":      "the Coach needs your go-ahead first",
	"shared":       coachconfig.SharedAccountRefusal,
	"unprivileged": "the Coach is switched off on this instance for safety reasons",
}

var httpFor = map[string]int{"off": 503, "busy": 409, "cap": 429, "consent": 403, "shared": 409, "unprivileged": 503}

// The one Sign in with ChatGPT in flight (admin only, ten-minute window: coachrun's plan module).
var chatgptPending core.Obj

// Routes registers the Coach's user and admin routes.
func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/coach/disclosure", disclosure)
	core.Handle(route, "GET /api/coach/status", coachStatus)
	core.Handle(route, "POST /api/coach/plan", plan)
	core.Handle(route, "POST /api/coach/review", review)
	core.Handle(route, "POST /api/coach/debrief", debrief)
	core.Handle(route, "POST /api/coach/ask", ask)
	core.Handle(route, "POST /api/coach/adapt", adapt)
	core.Handle(route, "GET /api/coach/cohort", cohort)
	core.Handle(route, "POST /api/coach/cohort/share", cohortShare)
	core.Handle(route, "POST /api/coach/pending/resolve", resolvePending)
	core.Handle(route, "POST /api/coach/forget", forget)
	core.Handle(route, "GET /api/coach/account", account)

	core.Handle(route, "GET /api/admin/coach", adminCard)
	core.Handle(route, "POST /api/admin/coach/config", adminConfig)
	core.Handle(route, "POST /api/admin/coach/test", adminTest)
	core.Handle(route, "POST /api/admin/coach/models", adminModels)
	core.Handle(route, "POST /api/admin/coach/discover", adminDiscover)
	core.Handle(route, "POST /api/admin/coach/connect", adminConnect)
	core.Handle(route, "POST /api/admin/coach/chatgpt/start", adminChatGPTStart)
	core.Handle(route, "POST /api/admin/coach/chatgpt/finish", adminChatGPTFinish)
	core.Handle(route, "POST /api/admin/coach/disconnect", adminDisconnect)
}

// guard is every user route's first three lines: signed in, feature on, feature reachable. The
// class goes beside the words, as enqueue's refusal sends it: the app shows its own translated line
// for the class, and these English words only where it has none.
func guard(r *web.Request) (core.Obj, *web.Response) {
	user, res := core.RequireUser(r)
	if res != nil {
		return nil, res
	}
	if !coachconfig.IsEnabled() || !coachconfig.IsConnected() {
		return nil, core.JSON(503, core.Obj{"error": userError["off"], "code": "off"})
	}
	return user, nil
}

// failEnqueue is the routes layer's answer to a *coachjobs.CoachError: the app's own words and the
// class, or the error itself for anything else (a 500, as the JS rethrows).
func failEnqueue(err error) (*web.Response, error) {
	var ce *coachjobs.CoachError
	if errors.As(err, &ce) {
		msg := userError[ce.Code]
		if msg == "" {
			msg = ce.Message
		}
		status := httpFor[ce.Code]
		if status == 0 {
			status = 400
		}
		return core.JSON(status, core.Obj{"error": msg, "code": ce.Code}), nil
	}
	return nil, err
}

/* ------------------------------ user ------------------------------ */

// disclosure is what the consent screen has to disclose, straight from the module that builds
// payloads, so the screen cannot drift from what actually leaves (FR-09). Signed in only.
func disclosure(r *web.Request) *web.Response {
	if _, res := core.RequireUser(r); res != nil {
		return res
	}
	cfg := coachconfig.Load()
	provider := core.Str(cfg, "provider")
	var host any
	if h := hostOnly(coachhttp.BaseURLFor(provider, cfg)); h != "" {
		host = h
	}
	return core.JSON(200, core.Obj{
		"provider":      provider,
		"providerLabel": coachconfig.ProviderMeta(cfg).Label,
		// Host only, never the path, and the base URL cannot carry credentials (validateBaseUrl).
		"host":       host,
		"categories": coachlib.DataCategories,
		"version":    1.0,
	})
}

func coachStatus(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	// The chat composer's maxLength rides on this poll rather than a one-off fetch, so an admin
	// raising or lowering the limit reaches an open chat within one poll cycle.
	body := coachjobs.Status(core.Str(user, "id"))
	body["maxMessageLen"] = core.Num(coachconfig.Load(), "maxMessageLen")
	return core.JSON(200, body)
}

func plan(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	opts := coachjobs.Options{Kind: "create", Lang: core.Str(body, "lang")}
	// The admin's configured length is the real limit; enqueue enforces it. This slice is only a
	// sanity ceiling so an oversized string is not carried further than it has to be.
	if v, ok := body["intake"]; ok && core.Truthy(v) {
		opts.Intake = v
	}
	if v, ok := body["refine"]; ok && core.Truthy(v) {
		opts.Refine = core.JSSlice(core.Text(v), coachconfig.MaxMessageLenCeiling)
	}
	job, err := coachjobs.Enqueue(core.Str(user, "id"), opts)
	if err != nil {
		return answer(failEnqueue(err))
	}
	return core.JSON(202, core.Obj{"job": job})
}

func review(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	opts := coachjobs.Options{Kind: "review", Lang: core.Str(body, "lang")}
	if v, ok := body["note"]; ok && core.Truthy(v) {
		opts.Note = core.JSSlice(core.Text(v), coachconfig.MaxMessageLenCeiling)
	}
	if v := core.Sub(body, "vitals"); v != nil {
		opts.Vitals = v
	}
	job, err := coachjobs.Enqueue(core.Str(user, "id"), opts)
	if err != nil {
		return answer(failEnqueue(err))
	}
	return core.JSON(202, core.Obj{"job": job})
}

// debrief is one workout, read closely. Nothing to apply — the card is kept in the user's log.
func debrief(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	opts := coachjobs.Options{Kind: "debrief", Lang: core.Str(body, "lang")}
	if v, ok := body["workoutId"]; ok && core.Truthy(v) {
		opts.WorkoutID = core.JSSlice(core.Text(v), 40)
	}
	job, err := coachjobs.Enqueue(core.Str(user, "id"), opts)
	if err != nil {
		return answer(failEnqueue(err))
	}
	return core.JSON(202, core.Obj{"job": job})
}

// ask is a question in the chat. Answered in words; nothing to apply. The running session rides
// along when there is one, since the server never holds it.
func ask(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	text := ""
	if s, ok := body["text"].(string); ok {
		text = strings.TrimSpace(s)
	}
	if text == "" {
		return core.JSON(400, core.Obj{"error": "a question is required", "code": "invalid"})
	}
	opts := coachjobs.Options{
		Kind: "ask", Lang: core.Str(body, "lang"),
		Note: core.JSSlice(text, coachconfig.MaxMessageLenCeiling),
	}
	if v := core.Sub(body, "today"); v != nil {
		opts.Today = v
	}
	if v := core.Sub(body, "vitals"); v != nil {
		opts.Vitals = v
	}
	if routines, ok := body["routines"].(core.Arr); ok {
		opts.Routines = routines
	}
	job, err := coachjobs.Enqueue(core.Str(user, "id"), opts)
	if err != nil {
		return answer(failEnqueue(err))
	}
	return core.JSON(202, core.Obj{"job": job})
}

// adapt is "Ask the Coach" on an exercise mid-workout: up to six changes to the unfinished part of
// the session, ticked on the phone and applied there.
func adapt(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	today := core.Sub(body, "today")
	entries, hasEntries := today["entries"].(core.Arr)
	entry := -1
	if f, ok := body["entry"].(float64); ok && !math.IsNaN(f) && !math.IsInf(f, 0) && f == math.Trunc(f) &&
		f >= 0 && f < float64(len(entries)) && hasEntries {
		entry = int(f)
	}
	if !hasEntries || entry < 0 {
		return core.JSON(400, core.Obj{"error": "a running workout and one of its exercises are required", "code": "invalid"})
	}
	opts := coachjobs.Options{
		Kind: "adapt", Lang: core.Str(body, "lang"), Today: any(today),
		Note:     noteText(body["text"]),
		Focus:    &coachpayload.Focus{Entry: &entry, Reason: adaptReason(body["reason"])},
		ActiveID: stringField(body["activeId"], 64),
	}
	job, err := coachjobs.Enqueue(core.Str(user, "id"), opts)
	if err != nil {
		return answer(failEnqueue(err))
	}
	return core.JSON(202, core.Obj{"job": job})
}

// How this profile sits against everyone else on the instance who opted in: medians only, at least
// three people, and nothing for a profile that does not share itself.
func cohort(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	if !core.Truthy(coachconfig.Load()["community"]) {
		return core.JSON(200, core.Obj{"ok": false, "enabled": false})
	}
	return core.JSON(200, coachjobs.ComputeCohort(core.Str(user, "id")))
}

func cohortShare(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	return core.JSON(200, core.Obj{"ok": true, "sharing": coachjobs.SetShare(core.Str(user, "id"), core.Truthy(body["share"]))})
}

func resolvePending(r *web.Request) *web.Response {
	user, res := guard(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	o := coachjobs.Resolve{Dismissed: core.Truthy(body["dismissed"])}
	if s, ok := body["id"].(string); ok {
		o.ID = s
	}
	if a, ok := body["accepted"].(core.Arr); ok {
		o.Accepted = a
	}
	if a, ok := body["rejected"].(core.Arr); ok {
		o.Rejected = a
	}
	return core.JSON(200, coachjobs.ResolvePending(core.Str(user, "id"), o))
}

// forget: consent withdrawn, or the profile turned the Coach off. Drop everything held
// server-side for them at once, without waiting for a sync to carry the news (D5).
func forget(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	if err := coachjobs.ClearUser(core.Str(user, "id")); err != nil {
		return core.Fail(err)
	}
	return core.JSON(200, core.Obj{"ok": true})
}

// account is whose account this profile is about to spend. Its own route because both the Coach
// screen and the admin card must state it.
func account(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	return core.JSON(200, coachconfig.AccountFor(core.Str(user, "id")))
}

/* ------------------------------ admin ------------------------------ */

func adminCard(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	cfg := coachconfig.Load()
	provider := core.Str(cfg, "provider")
	adapter := coachadapters.AdapterFor(provider)
	// For the runtime-backed providers this asks "is the runtime there"; for an HTTPS one it lists
	// the models with the stored key, which is the round trip the card wants anyway. Asking a
	// runtime whether it is there means running it, so the check answers to the same privilege gate
	// as a job and the test run.
	var cred *coachconfig.Credential
	if adapter != nil && !adapter.Spawns() {
		c := coachconfig.CredentialFor(coachconfig.BoundUidFor(cfg, ""))
		if c.OK {
			cred = &c
		}
	}
	refusal := coachrun.PrivilegeRefusal(adapter)
	var check coachadapters.CheckResult
	switch {
	case adapter == nil:
		check = coachadapters.CheckResult{OK: false, Error: "unknown provider"}
	case refusal != "":
		check = coachadapters.CheckResult{OK: false, Error: refusal}
	default:
		env := envObj(coachconfig.JobEnv(core.EnvOr("TMPDIR", "/tmp"), cred))
		core.Yield(func() { check = adapter.Check(cfg, env) })
	}
	today := core.JSSlice(core.ISO(core.NowMs()), 10)
	providers := core.Arr{}
	rows := coachconfig.Providers()
	for _, id := range coachconfig.ProviderIDs() {
		p := rows[id]
		rec := coachconfig.AuthFor(cfg, id)
		providers = append(providers, core.Obj{
			"id": id, "label": p.Label, "runtime": p.Runtime,
			"setupToken": p.SetupToken, "deviceLogin": p.DeviceLogin, "apiKey": p.APIKeyEnv != "",
			"http": p.HTTP, "baseUrl": p.BaseURL, "keyOptional": p.KeyOptional,
			"keyPlaceholder": orNull(p.KeyPlaceholder), "defaultModel": orNull(p.DefaultModel),
			"keyUrl": orNull(p.KeyURL), "signIn": orNull(p.SignIn), "web": p.Web,
			"oauth": p.OAuthEnv != "" && !p.SetupToken,
			// Which providers already hold a key — so switching chips is visibly not a reset.
			"connected": rec != nil && core.Truthy(rec["data"]),
		})
	}
	meta := coachconfig.ProviderMeta(cfg)
	var baseURL, headers any
	if meta.HTTP {
		baseURL = coachhttp.BaseURLFor(provider, cfg)
		// Values, not just names: the admin wrote them and needs to see them to edit them.
		// Plaintext next to baseUrl — routing aids, not credentials (the key stays encrypted).
		if h := coachconfig.OptionsFor(cfg, "")["headers"]; core.Truthy(h) {
			headers = h
		}
	}
	var knownModels any
	if check.Models != nil {
		knownModels = stringsArr(check.Models)
	}
	var unprivileged core.Obj
	if adapter != nil && !adapter.Spawns() {
		unprivileged = core.Obj{"ok": true, "dropped": false, "why": "this provider runs no child process"}
	} else {
		unprivileged = coachrun.CanDropPrivileges().Obj()
	}
	daily := core.Sub(cfg, "daily")
	var jobsToday float64
	if core.Str(daily, "date") == today {
		jobsToday = core.Num(daily, "count")
	}
	recentLog := core.List(cfg, "log")
	recent := core.Arr{}
	for i := len(recentLog) - 1; i >= 0 && i >= len(recentLog)-20; i-- {
		e, _ := recentLog[i].(core.Obj)
		if e == nil {
			continue
		}
		recent = append(recent, core.Obj{
			"at": e["at"], "kind": e["kind"], "trigger": e["trigger"], "outcome": e["outcome"],
			"errorClass": orNullAny(e["errorClass"]), "ms": e["ms"],
		})
	}
	return core.JSON(200, core.Obj{
		"disabledByEnv":   coachconfig.Disabled(),
		"enabled":         core.Truthy(cfg["enabled"]),
		"provider":        provider,
		"providers":       providers,
		"model":           orNull(coachconfig.ModelFor(cfg, "")),
		"models":          core.Sub(cfg, "models"),
		"baseUrl":         baseURL,
		"headers":         headers,
		"knownModels":     knownModels,
		"caps":            core.Sub(cfg, "caps"),
		"maxMessageLen":   core.Num(cfg, "maxMessageLen"),
		"maxOutputTokens": core.Num(cfg, "maxOutputTokens"),
		"community":       core.Truthy(cfg["community"]),
		"web":             core.Truthy(cfg["web"]),
		"routinesUrl":     orNullAny(cfg["routinesUrl"]),
		"runtime":         core.Obj{"ok": check.OK, "version": orNull(check.Version), "error": orNull(check.Error), "needsKey": check.NeedsKey},
		"authMode":        cfg["authMode"],
		"boundUid":        orNull(coachconfig.BoundUidFor(cfg, "")),
		"auth":            authState(cfg),
		// Whether the privilege drop can actually be performed. Surfaced because the control fails
		// closed: if this reads false, no job runs.
		"unprivileged": unprivileged,
		// Counts and outcomes only — never intake answers, payloads or proposals (FR-12/A4).
		"jobsToday":   jobsToday,
		"lastSuccess": coachconfig.LastSuccess(),
		"lastError":   coachconfig.LastError(),
		"recent":      recent,
	})
}

// authState is the card's credential tile: whether a credential is filed, and whose — never the
// credential. `unreadable` is its own state rather than "not connected" because it has a specific
// cause and a specific fix: ./data was restored without its `secret`.
func authState(cfg core.Obj) core.Obj {
	meta := coachconfig.ProviderMeta(cfg)
	rec := coachconfig.AuthFor(cfg, "")
	if meta.OAuthEnv == "" && meta.APIKeyEnv == "" {
		return core.Obj{"state": "not-required"}
	}
	if rec == nil || !core.Truthy(rec["data"]) {
		if meta.KeyOptional {
			return core.Obj{"state": "optional"}
		}
		return core.Obj{"state": "none"}
	}
	if coachconfig.Decrypt(core.Str(rec, "data")) == nil {
		return core.Obj{"state": "unreadable"}
	}
	return core.Obj{
		"state": "connected", "type": orNull(core.Str(rec, "type")),
		"account": orNull(core.Str(rec, "account")), "connectedAt": orNullAny(rec["connectedAt"]),
	}
}

func adminConfig(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	current := coachconfig.Load()
	patch := core.Obj{}
	if v, ok := body["enabled"]; ok {
		patch["enabled"] = core.Truthy(v)
	}
	if v, ok := body["provider"]; ok {
		p := core.Text(v)
		if coachconfig.Providers()[p] == nil {
			return core.JSON(400, core.Obj{"error": "unknown provider"})
		}
		// Credentials, model and endpoint are all keyed by provider, so switching never drops them.
		patch["provider"] = p
	}
	target := core.Str(current, "provider")
	if p := core.Str(patch, "provider"); p != "" {
		target = p
	}
	meta := coachconfig.Providers()[target]
	if v, ok := body["model"]; ok {
		models := core.Obj{}
		for k, m := range core.Sub(current, "models") {
			models[k] = m
		}
		if core.Truthy(v) {
			models[target] = core.JSSlice(core.Text(v), 80)
		} else {
			delete(models, target)
		}
		patch["models"] = models
	}
	if v, ok := body["baseUrl"]; ok {
		if meta == nil || !meta.BaseURL {
			return core.JSON(400, core.Obj{"error": target + " has a fixed endpoint"})
		}
		check := coachhttp.ValidateBaseURL(core.Text(v))
		if !check.OK {
			return core.JSON(400, core.Obj{"error": check.Error})
		}
		// An empty value passes the validator on purpose: for a provider with a default it means
		// "back to the default". A provider with none (compatible) has nowhere to call.
		if check.Value == "" && meta.DefaultBase == "" {
			return core.JSON(400, core.Obj{"error": target + " has no default endpoint, enter one"})
		}
		var baseURL any
		if check.Value != "" {
			baseURL = check.Value
		}
		options := core.Obj{}
		for k, x := range core.Sub(current, "providerOptions") {
			options[k] = x
		}
		sub := core.Obj{}
		for k, x := range core.Sub(options, target) {
			sub[k] = x
		}
		sub["baseUrl"] = baseURL
		options[target] = sub
		patch["providerOptions"] = options
	}
	if v, ok := body["headers"]; ok {
		if meta == nil || !meta.BaseURL {
			return core.JSON(400, core.Obj{"error": target + " has a fixed endpoint"})
		}
		check := coachhttp.ValidateHeaders(v)
		if !check.OK {
			return core.JSON(400, core.Obj{"error": check.Error})
		}
		// Build on the patch, not on current: a body carrying baseUrl AND headers must keep both.
		src := core.Sub(core.Sub(patch, "providerOptions"), target)
		if src == nil {
			src = core.Sub(core.Sub(current, "providerOptions"), target)
		}
		next := core.Obj{}
		for k, x := range src {
			next[k] = x
		}
		if check.Value != nil {
			next["headers"] = stringsObj(check.Value)
		} else {
			delete(next, "headers")
		}
		merged := core.Obj{}
		for k, x := range core.Sub(current, "providerOptions") {
			merged[k] = x
		}
		for k, x := range core.Sub(patch, "providerOptions") {
			merged[k] = x
		}
		merged[target] = next
		patch["providerOptions"] = merged
	}
	if v, ok := body["community"]; ok {
		patch["community"] = core.Truthy(v)
	}
	if v, ok := body["web"]; ok {
		patch["web"] = core.Truthy(v)
	}
	// The routines library's index: an https address, 'off', or '' for the default.
	if v, ok := body["routinesUrl"]; ok {
		raw := ""
		if core.Truthy(v) {
			raw = strings.TrimSpace(core.Text(v))
		}
		if raw != "" && raw != "off" && !routinesURLRe.MatchString(raw) {
			return core.JSON(400, core.Obj{"error": `the routines index needs an https:// address, or "off"`})
		}
		if raw == "" {
			patch["routinesUrl"] = nil
		} else {
			patch["routinesUrl"] = raw
		}
	}
	if v, ok := body["caps"]; ok && core.Truthy(v) {
		caps := core.Sub(body, "caps")
		patch["caps"] = core.Obj{
			"perProfileDaily": math.Max(0, math.Min(200, number(caps["perProfileDaily"]))),
			"instanceDaily":   math.Max(0, math.Min(5000, number(caps["instanceDaily"]))),
		}
	}
	if v, ok := body["maxMessageLen"]; ok {
		n := number(v)
		if n == 0 {
			n = core.Num(current, "maxMessageLen")
		}
		patch["maxMessageLen"] = math.Max(coachconfig.MaxMessageLenFloor, math.Min(coachconfig.MaxMessageLenCeiling, n))
	}
	if v, ok := body["maxOutputTokens"]; ok {
		n := number(v)
		if n == 0 {
			n = core.Num(current, "maxOutputTokens")
		}
		patch["maxOutputTokens"] = math.Max(coachconfig.MaxOutputTokensFloor, math.Min(coachconfig.MaxOutputTokensCeiling, n))
	}
	before := hostOnly(coachhttp.BaseURLFor(target, current))
	saved := coachconfig.Save(patch)
	// The stored key is never read back, and it should not leave by another door either: sent to a
	// new host it is handed to whoever runs that host on the next model list or job. A different
	// host for the same provider means the key is entered again.
	if patch["providerOptions"] != nil && before != "" && hostOnly(coachhttp.BaseURLFor(target, saved)) != before &&
		core.Truthy(core.Sub(saved, "auth")[target]) {
		coachconfig.SaveAuth(target, nil)
		log.Println("coach: stored key for", target, "cleared, endpoint host changed")
	}
	return core.JSON(200, core.Obj{"ok": true})
}

func adminTest(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	return core.JSON(200, coachjobs.TestRun())
}

// The models the configured endpoint serves, so the card can offer a list rather than a text field
// that goes stale with every model release. HTTPS providers only.
func adminModels(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	cfg := coachconfig.Load()
	adapter := coachadapters.AdapterFor(core.Str(cfg, "provider"))
	if adapter == nil {
		return core.JSON(200, core.Obj{"ok": false, "error": "this provider does not list models", "models": core.Arr{}})
	}
	var res coachadapters.ModelsResult
	cred := coachconfig.CredentialFor(coachconfig.BoundUidFor(cfg, ""))
	env := envObj(coachconfig.JobEnv(core.EnvOr("TMPDIR", "/tmp"), &cred))
	switch a := adapter.(type) {
	case modelsProvider:
		core.Yield(func() { res = a.Models(cfg, env) })
	case coachadapters.ChatGPT:
		core.Yield(func() { res = a.Models(cfg, env, coachadapters.ChatOpts{}) })
	default:
		return core.JSON(200, core.Obj{"ok": false, "error": "this provider does not list models", "models": core.Arr{}})
	}
	out := core.Obj{"ok": res.OK}
	if res.OK {
		out["models"] = stringsArr(res.Models)
		if res.Prices != nil {
			out["prices"] = res.Prices
		}
	} else {
		out["error"] = res.Error
		out["models"] = core.Arr{}
	}
	return core.JSON(200, out)
}

// Ollama, LM Studio or llama.cpp next to the api, found by asking a fixed list of addresses for
// their models. Admin only, and the list never comes from the request, so it cannot be aimed
// anywhere else.
func adminDiscover(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	hosts := []string{"ollama", "lmstudio", "llama", "host.docker.internal", "172.17.0.1", "localhost"}
	var found []coachkit.Candidate
	core.Yield(func() { found = coachkit.DiscoverLocal(coachkit.CandidatesFor(hosts, 0), nil) })
	rows := core.Arr{}
	for _, c := range found {
		rows = append(rows, core.Obj{"base": c.Base, "kind": c.Kind, "models": stringsArr(c.Models)})
	}
	return core.JSON(200, core.Obj{"ok": true, "found": rows})
}

// adminConnect files the instance credential. The token is accepted once and never read back: it
// is encrypted here and leaves again only as an environment variable on a job's child process.
func adminConnect(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	cfg := coachconfig.Load()
	// A key may be filed for a provider that is not the active one, so the chips can be prepared
	// ahead of switching; by default it is the active provider's.
	provider := core.Str(cfg, "provider")
	if v, ok := body["provider"]; ok {
		provider = core.Text(v)
	}
	meta := coachconfig.Providers()[provider]
	if meta == nil {
		return core.JSON(400, core.Obj{"error": "unknown provider"})
	}
	typ := core.Text(body["type"])
	var envVar string
	switch typ {
	case "cli-token", "oauth":
		envVar = meta.OAuthEnv
	case "apikey":
		envVar = meta.APIKeyEnv
	}
	if envVar == "" {
		return core.JSON(400, core.Obj{"error": provider + ` does not take a credential of type "` + typ + `"`})
	}
	token := strings.TrimSpace(core.Text(body["token"]))
	if token == "" {
		return core.JSON(400, core.Obj{"error": "no token supplied"})
	}
	blob, err := coachconfig.Encrypt(core.Obj{"token": token})
	if err != nil {
		return core.Fail(err)
	}
	coachconfig.SaveAuth(provider, core.Obj{
		"type": typ, "account": core.JSSlice(core.Text(body["account"]), 120),
		"data": blob, "connectedAt": core.ISO(core.NowMs()),
	})
	return core.JSON(200, core.Obj{"ok": true})
}

// Sign in with ChatGPT for plan usage (preview, COACH_CHATGPT_PLAN=on). Start hands back the address
// to open in the admin's own browser; that browser ends on a loopback page that does not load, and
// Finish takes the address it shows. The verifier never leaves this server. 404 without the switch,
// like a route that is not there.
func adminChatGPTStart(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	if !coachrun.On() || coachconfig.Providers()[coachadapters.ChatGPTProvider] == nil {
		return core.JSON(404, core.Obj{"error": "not found"})
	}
	cfg := coachconfig.Load()
	hostID := core.Str(cfg, "chatgptHost")
	if hostID == "" {
		hostID = coachrun.NewHostID()
		coachconfig.Save(core.Obj{"chatgptHost": hostID})
	}
	prev := core.Obj{}
	if rec := coachconfig.AuthFor(cfg, coachadapters.ChatGPTProvider); rec != nil && core.Truthy(rec["data"]) {
		prev = coachconfig.Decrypt(core.Str(rec, "data"))
	}
	opts := core.Obj{"hostId": hostID}
	clientID := core.Str(cfg, "chatgptClient")
	if clientID == "" {
		clientID = core.Str(prev, "clientId")
	}
	if clientID != "" {
		opts["clientId"] = clientID
	}
	if hint := core.Str(prev, "idToken"); hint != "" {
		opts["idTokenHint"] = hint
	}
	url, pending, err := coachrun.StartSignIn(opts)
	if err != nil {
		return core.Fail(err)
	}
	chatgptPending = pending
	return core.JSON(200, core.Obj{"url": url, "redirect": coachrun.RedirectURI})
}

func adminChatGPTFinish(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	if !coachrun.On() || coachconfig.Providers()[coachadapters.ChatGPTProvider] == nil {
		return core.JSON(404, core.Obj{"error": "not found"})
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	cb := coachrun.ParseCallback(core.Text(body["callback"]), chatgptPending, core.NowMs())
	if !core.Truthy(cb["ok"]) {
		return core.JSON(400, core.Obj{"error": core.Str(cb, "error")})
	}
	pending := chatgptPending
	chatgptPending = nil
	fetch := outbound()
	var ex core.Obj
	var exchangeErr error
	core.Yield(func() {
		ex, exchangeErr = coachrun.ExchangeCode(fetch, pending, core.Str(cb, "code"), core.Str(cb, "clientId"))
	})
	if exchangeErr != nil {
		ex = core.Obj{"ok": false, "error": "could not reach auth.openai.com: " + exchangeErr.Error()}
	}
	if !core.Truthy(ex["ok"]) {
		return core.JSON(502, core.Obj{"error": core.Str(ex, "error")})
	}
	tokens := core.Sub(ex, "tokens")
	jwks := fetchJWKS(fetch)
	idt := coachrun.VerifyIDToken(core.Str(tokens, "id_token"), jwks, core.Obj{"audience": core.Str(cb, "clientId"), "nonce": core.Str(pending, "nonce")})
	if !core.Truthy(idt["ok"]) {
		return core.JSON(502, core.Obj{"error": core.Str(idt, "error")})
	}
	if !coachrun.PlanGranted(core.Str(tokens, "scope")) {
		return core.JSON(400, core.Obj{"error": "signed in, but ChatGPT plan use was not allowed; sign in again and allow it"})
	}
	claims := core.Sub(idt, "claims")
	coachconfig.Save(core.Obj{"chatgptClient": core.Str(cb, "clientId")})
	blob, err := coachconfig.Encrypt(coachrun.CredentialOf(tokens, core.Obj{
		"clientId": core.Str(cb, "clientId"), "hostId": core.Str(pending, "hostId"), "claims": claims,
	}))
	if err != nil {
		return core.Fail(err)
	}
	coachconfig.SaveAuth(coachadapters.ChatGPTProvider, core.Obj{
		"type": "oauth", "account": core.JSSlice(core.Str(claims, "email"), 120),
		"data": blob, "connectedAt": core.ISO(core.NowMs()),
	})
	var account any
	if email := core.Str(claims, "email"); email != "" {
		account = email
	}
	return core.JSON(200, core.Obj{"ok": true, "account": account, "usage": coachrun.UsageURL})
}

func adminDisconnect(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	provider := core.Str(coachconfig.Load(), "provider")
	if v, ok := body["provider"]; ok {
		provider = core.Text(v)
	}
	if coachconfig.Providers()[provider] == nil {
		return core.JSON(400, core.Obj{"error": "unknown provider"})
	}
	// Clear the local ChatGPT session before remote revocation can overlap a new sign-in.
	if provider == coachadapters.ChatGPTProvider {
		core.Yield(func() { coachadapters.DisconnectSession(outbound()) })
	} else {
		coachconfig.SaveAuth(provider, nil)
	}
	return core.JSON(200, core.Obj{"ok": true})
}

/* ------------------------------ helpers ------------------------------ */

var routinesURLRe = regexp.MustCompile(`^https://[^\s]{3,300}$`)

// modelsProvider is an adapter with a models() call (the HTTPS family), which is not part of the
// Adapter interface because the runtime-backed ones have none.
type modelsProvider interface {
	Models(cfg, env core.Obj) coachadapters.ModelsResult
}

// outbound is the client for auth.openai.com. The JS uses the global fetch, which has no deadline;
// this one gives up after 20 s, as every other call to OpenAI does.
func outbound() coachrun.Fetch { return coachrun.FetchFor(20000) }

// fetchJWKS is `await (await fetch(JWKS_URL)).json()`, with the same "no key set" fallback.
func fetchJWKS(fetch coachrun.Fetch) core.Obj {
	var jwks core.Obj
	core.Yield(func() {
		req, err := http.NewRequest(http.MethodGet, coachrun.JWKSURL, nil)
		if err != nil {
			return
		}
		res, err := fetch(req)
		if err != nil {
			return
		}
		defer res.Body.Close()
		raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
		if err != nil {
			return
		}
		var v core.Obj
		if core.Unmarshal(raw, &v) == nil {
			jwks = v
		}
	})
	return jwks
}

// envObj is JobEnv's map as the object the adapters read (they take decoded JSON).
func envObj(env map[string]string) core.Obj {
	out := core.Obj{}
	for k, v := range env {
		out[k] = v
	}
	return out
}

// stringsObj converts validateHeaders' map to a decoded-JSON object.
func stringsObj(m map[string]string) core.Obj {
	out := core.Obj{}
	for k, v := range m {
		out[k] = v
	}
	return out
}

func stringsArr(list []string) core.Arr {
	out := core.Arr{}
	for _, s := range list {
		out = append(out, s)
	}
	return out
}

// orNull is the JS's `x || null` for a string.
func orNull(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func orNullAny(v any) any {
	if !core.Truthy(v) {
		return nil
	}
	return v
}

// hostOnly is `new URL(baseUrlFor(...) || ”).host`, or "" when it does not parse.
func hostOnly(raw string) string {
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return ""
	}
	return strings.ToLower(u.Host)
}

// number is JavaScript's unary plus over a decoded JSON value; a value that is not a number becomes
// 0, which the caller's `|| fallback` turns into the fallback, as the JS does.
func number(v any) float64 {
	switch x := v.(type) {
	case float64:
		if math.IsNaN(x) {
			return 0
		}
		return x
	case string:
		n, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		if err != nil || math.IsNaN(n) {
			return 0
		}
		return n
	case bool:
		if x {
			return 1
		}
	}
	return 0
}

// noteText is `typeof body.text === 'string' && body.text.trim() ? body.text.trim().slice(0, CEILING) : null`.
func noteText(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	return core.JSSlice(s, coachconfig.MaxMessageLenCeiling)
}

// adaptReason is `typeof body.reason === 'string' ? body.reason.slice(0, 16) : 'other'`.
func adaptReason(v any) string {
	if s, ok := v.(string); ok {
		return core.JSSlice(s, 16)
	}
	return "other"
}

// stringField is `typeof v === 'string' ? v.slice(0, n) : null`.
func stringField(v any, n int) string {
	if s, ok := v.(string); ok {
		return core.JSSlice(s, n)
	}
	return ""
}

// answer turns failEnqueue's pair into the handler's one response.
func answer(res *web.Response, err error) *web.Response {
	if err != nil {
		return core.Fail(err)
	}
	return res
}
