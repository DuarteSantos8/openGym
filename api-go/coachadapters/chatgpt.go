/*
The Coach on a ChatGPT plan (preview, COACH_CHATGPT_PLAN=on; coachrun.On says what this is and
when OpenAI allows it).

A plain HTTPS provider like the API-key ones (it spawns nothing), with two differences: the
credential is a Sign in with ChatGPT session that renews itself (the access token lives about an
hour), and the request follows the plan-usage preview rules: Responses API, store false, stream
true, no output-token cap or temperature. The session is read from and written back to the
Coach's instance credential (coachconfig), encrypted like every other one.

Locking: SessionFor, DisconnectSession, Models, Check and Invoke wait on the network, so call
them with core.Mu released (core.Yield), like every outbound call. The config reads and writes
inside them take core.Mu for as long as they touch it.

Ported from api/coach/adapters/chatgpt.js.
*/
package coachadapters

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"sync"
	"time"

	"app/coachconfig"
	"app/coachhttp"
	"app/coachkit"
	"app/coachrun"
	"app/core"
	"app/netguard"
)

// ChatGPTProvider is PROVIDER: the id config.js gives this provider.
const ChatGPTProvider = "chatgpt"

// chatGPTHostLine is what the admin card's Runtime line says for this provider.
const chatGPTHostLine = "HTTPS · api.openai.com · your ChatGPT plan"

// Session is sessionFor's answer: { ok, cred } or { ok:false, error }.
type Session struct {
	OK    bool
	Cred  core.Obj
	Error string
}

// ModelsResult is models()'s answer. The JS returns { ok, models } or { ok:false, error, models:[] }.
type ModelsResult struct {
	OK     bool
	Error  string
	Models []string
	Prices core.Obj // per-model prices, when the provider lists them (OpenRouter); nil otherwise
}

// ChatOpts is the options object models() takes: an injected fetch and its deadline, so a test
// (and the phone's own fetch) can script the transport.
type ChatOpts struct {
	Fetch     coachrun.Fetch
	TimeoutMs int
	Ctx       context.Context
}

// renewal is the in-flight refresh shared between calls on the same saved session. An account
// replacement (a different saved blob) starts its own.
type renewal struct {
	saved     string
	refreshed core.Obj
	done      chan struct{}
	result    Session
}

var (
	renewMu  sync.Mutex
	renewing *renewal
)

// outbound is the transport every real ChatGPT call goes out on: api.openai.com over https, never
// a private address, with the caller's deadline.
func outbound(timeoutMs int) coachrun.Fetch {
	return netguard.NewOutboundClient(time.Duration(timeoutMs)*time.Millisecond, false).Do
}

// SessionFor is sessionFor(fetchImpl, now): the stored session, renewed first when it is about to
// run out.
func SessionFor(fetch coachrun.Fetch, nowMs float64) Session {
	if fetch == nil {
		fetch = outbound(20000)
	}
	var rec core.Obj
	core.Locked(func() { rec = coachconfig.AuthFor(coachconfig.Load(), ChatGPTProvider) })
	saved := core.Str(rec, "data")

	// Share a renewal only between calls using the same saved session. The node call waits for
	// the one already on the wire instead of spending a second refresh token.
	renewMu.Lock()
	if r := renewing; r != nil && r.saved == saved {
		renewMu.Unlock()
		<-r.done
		return r.result
	}
	renewMu.Unlock()

	var cred core.Obj
	if saved != "" {
		cred = coachconfig.Decrypt(saved)
	}
	if cred == nil || core.Str(cred, "token") == "" {
		return Session{Error: "not signed in with ChatGPT yet"}
	}
	if !coachrun.NeedsRefresh(cred, nowMs) {
		return Session{OK: true, Cred: cred}
	}

	r := &renewal{saved: saved, done: make(chan struct{})}
	renewMu.Lock()
	renewing = r
	renewMu.Unlock()

	refreshed, err := coachrun.RefreshCredential(fetch, cred, nowMs)
	result := Session{}
	if err != nil {
		result = Session{Error: err.Error()}
	} else if !core.Truthy(refreshed["ok"]) {
		// The session ended: {ok:false, error, gone}, with the sentence the admin card shows.
		result = Session{Error: core.Str(refreshed, "error")}
	} else {
		refreshed = core.Sub(refreshed, "cred")
		r.refreshed = refreshed
		var refused string
		core.Locked(func() {
			fresh := coachconfig.Load()
			if core.Str(coachconfig.AuthFor(fresh, ChatGPTProvider), "data") != saved {
				refused = "the ChatGPT sign-in changed during renewal"
				return
			}
			blob, encErr := coachconfig.Encrypt(refreshed)
			if encErr != nil {
				refused = "the renewed ChatGPT sign-in could not be saved"
				return
			}
			record := core.Obj{}
			for k, v := range rec {
				record[k] = v
			}
			record["data"] = blob
			auth := core.Obj{}
			for k, v := range core.Sub(fresh, "auth") {
				auth[k] = v
			}
			auth[ChatGPTProvider] = record
			// saveAuth would also reset who the credential is bound to; a renewal is the same
			// account.
			coachconfig.Save(core.Obj{"auth": auth})
		})
		if refused != "" {
			result = Session{Error: refused}
		} else {
			result = Session{OK: true, Cred: refreshed}
		}
	}

	r.result = result
	renewMu.Lock()
	if renewing == r {
		renewing = nil
	}
	renewMu.Unlock()
	close(r.done)
	return result
}

// DisconnectSession is disconnectSession(fetchImpl): remove the local sign-in, then end the
// renewable session at OpenAI. A renewal already on the wire is awaited first: OpenAI may have
// rotated the old token while the local sign-in was being removed.
func DisconnectSession(fetch coachrun.Fetch) {
	if fetch == nil {
		fetch = outbound(20000)
	}
	var rec core.Obj
	core.Locked(func() { rec = coachconfig.AuthFor(coachconfig.Load(), ChatGPTProvider) })
	saved := core.Str(rec, "data")

	renewMu.Lock()
	r := renewing
	renewMu.Unlock()
	if r != nil && r.saved != saved {
		r = nil
	}

	core.Locked(func() { coachconfig.SaveAuth(ChatGPTProvider, nil) })

	var refreshed core.Obj
	if r != nil {
		<-r.done
		refreshed = r.refreshed
	}
	cred := refreshed
	if cred == nil && saved != "" {
		cred = coachconfig.Decrypt(saved)
	}
	if cred != nil {
		coachrun.RevokeCredential(fetch, cred)
	}
}

// callResult is one fetch, deadlines and all: the JS's { res, text } or { error, timedOut }.
type callResult struct {
	Status   int
	Text     string
	Error    string
	TimedOut bool
}

// call is call(fetchImpl, url, init, timeoutMs, signal). The deadline covers the body read too,
// which is where a stream sits for minutes.
func call(fetch coachrun.Fetch, parent context.Context, timeoutMs int, method, url string, headers map[string]string, body []byte) callResult {
	ctx := context.Background()
	if parent != nil {
		ctx = parent
	}
	if timeoutMs <= 0 {
		timeoutMs = 20000
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()

	var src io.Reader
	if body != nil {
		src = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, src)
	if err != nil {
		return callResult{Error: "could not reach api.openai.com"}
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := fetch(req)
	if err != nil {
		return callFailure(ctx, parent)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return callFailure(ctx, parent)
	}
	// Fetch resolves at the headers; the deadline has to survive the body read too.
	if ctx.Err() == context.DeadlineExceeded {
		return callResult{Error: "timed out", TimedOut: true}
	}
	if parent != nil && parent.Err() != nil {
		return callResult{Error: "cancelled"}
	}
	return callResult{Status: res.StatusCode, Text: string(raw)}
}

// callFailure tells a timeout from a caller's cancellation from an unreachable host, in the JS's
// order: its own deadline first, then the signal it was given.
func callFailure(ctx, parent context.Context) callResult {
	if ctx.Err() == context.DeadlineExceeded {
		return callResult{Error: "timed out", TimedOut: true}
	}
	if parent != nil && parent.Err() != nil {
		return callResult{Error: "cancelled"}
	}
	return callResult{Error: "could not reach api.openai.com"}
}

// ChatGPT is the adapter chatgpt.js default-exports.
type ChatGPT struct{}

// Spawns is false: the request is a fetch, so there is no process to drop privileges on.
func (ChatGPT) Spawns() bool { return false }

// chatgptFetch is the transport Check uses: the job path takes one through InvokeOpts, but Check
// has no options object, so a test pins this instead of reaching the network.
var chatgptFetch coachrun.Fetch

// Check is check(): the model list is the check, because a plan credential that cannot list is a
// sign-in the job would fail on.
func (c ChatGPT) Check(cfg, env core.Obj) CheckResult {
	r := c.Models(cfg, env, ChatOpts{Fetch: chatgptFetch})
	if r.OK {
		return CheckResult{OK: true, Version: fmt.Sprintf("%s · %d models", chatGPTHostLine, len(r.Models)), Models: r.Models}
	}
	return CheckResult{Error: r.Error}
}

// Models is models(): the models this ChatGPT account may use (`visibility: list`), in the
// server's order.
func (c ChatGPT) Models(cfg, env core.Obj, opts ChatOpts) ModelsResult {
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return ModelsResult{Error: "cancelled"}
	}
	fetch := opts.Fetch
	if fetch == nil {
		fetch = outbound(20000)
	}
	s := SessionFor(fetch, core.NowMs())
	if !s.OK {
		return ModelsResult{Error: s.Error}
	}
	timeout := opts.TimeoutMs
	if timeout <= 0 {
		timeout = 20000
	}
	out := call(fetch, opts.Ctx, timeout, http.MethodGet, coachrun.Resource+"/models",
		map[string]string{"authorization": "Bearer " + core.Str(s.Cred, "token")}, nil)
	if out.Error != "" {
		return ModelsResult{Error: out.Error}
	}
	var data core.Obj
	_ = json.Unmarshal([]byte(out.Text), &data)
	if out.Status < 200 || out.Status > 299 {
		msg := "the model list was refused"
		if m := core.Str(core.Sub(data, "error"), "message"); m != "" {
			msg = m
		}
		return ModelsResult{Error: truncate(fmt.Sprintf("%d %s", out.Status, msg), 200)}
	}
	list := []string{}
	if raw := core.List(data, "models"); raw != nil {
		for _, m := range core.Records(raw) {
			if core.Str(m, "visibility") == "list" {
				if slug := core.Str(m, "slug"); slug != "" {
					list = append(list, slug)
				}
			}
		}
	} else if raw := core.List(data, "data"); raw != nil {
		for _, m := range core.Records(raw) {
			if id := core.Str(m, "id"); id != "" {
				list = append(list, id)
			}
		}
	}
	return ModelsResult{OK: true, Models: list}
}

// Invoke is invoke(): the Responses API, folded back into one answer.
//
// Waits on the network: call it with core.Mu released.
func (c ChatGPT) Invoke(opts InvokeOpts) Result {
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return Result{Code: 1, Stderr: "cancelled"}
	}
	fetch := opts.Fetch
	if fetch == nil {
		fetch = outbound(300000)
	}
	s := SessionFor(fetch, core.NowMs())
	if !s.OK {
		return Result{Code: 1, Stderr: "401 " + s.Error}
	}
	chosen := opts.Model
	if chosen == "" {
		budget := 20000
		if opts.TimeoutMs > 0 && opts.TimeoutMs < 20000 {
			budget = int(math.Round(opts.TimeoutMs))
		}
		m := c.Models(nil, nil, ChatOpts{Fetch: fetch, TimeoutMs: budget, Ctx: opts.Ctx})
		if m.OK && len(m.Models) > 0 {
			chosen = m.Models[0]
		} else {
			msg := m.Error
			if msg == "" {
				msg = "no model available on this ChatGPT plan"
			}
			return Result{Code: 1, Stderr: msg, TimedOut: m.Error == "timed out"}
		}
	}
	instructions := coachkit.SystemPrompt
	if opts.System != "" {
		instructions += "\n\n" + opts.System
	}
	payload := coachrun.ResponsesBody(core.Obj{
		"model": chosen, "prompt": opts.Prompt, "instructions": instructions, "schema": opts.Schema,
	})
	body, _ := core.Marshal(payload)
	timeout := 5 * 60000
	if opts.TimeoutMs > 0 {
		timeout = int(math.Round(opts.TimeoutMs))
	}
	out := call(fetch, opts.Ctx, timeout, http.MethodPost, coachrun.Resource+"/responses", map[string]string{
		"authorization": "Bearer " + core.Str(s.Cred, "token"),
		"content-type":  "application/json",
		"accept":        "text/event-stream",
	}, body)
	if out.Error != "" {
		return Result{Code: 1, Stderr: out.Error, TimedOut: out.TimedOut}
	}
	if out.Status < 200 || out.Status > 299 {
		msg := ""
		var data core.Obj
		if json.Unmarshal([]byte(out.Text), &data) == nil {
			msg = core.Str(core.Sub(data, "error"), "message")
		}
		if msg == "" {
			msg = "ChatGPT refused the request"
		}
		return Result{Code: 1, Stderr: truncate(fmt.Sprintf("%d %s", out.Status, msg), 300)}
	}
	events := coachhttp.SSEEvents(out.Text)
	asRecords := make(core.Arr, 0, len(events))
	for _, e := range events {
		asRecords = append(asRecords, core.Obj{"event": e.Name, "data": e.Data})
	}
	folded := coachrun.FoldResponses(asRecords)
	if core.Truthy(folded["ok"]) {
		return Result{Code: 0, Text: core.Str(folded, "text")}
	}
	return Result{Code: 1, Stderr: core.Str(folded, "error")}
}
