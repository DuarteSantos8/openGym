// Integrations (v1.4.4): the hub that ties providers, the connection store and the outbox
// together. core.OnStart creates one (Default), the state-write hook hands it every saved profile,
// and removeAccount tells it which profile went.
//
// Off unless the admin names providers: INTEGRATIONS=webhook (comma-separated, more to come).
// With it unset nothing here runs, nothing is written, and /api/config says nothing, so the app
// looks exactly as it did.
//
// A provider (providers/webhook.go is the first) says what it is, what it needs, how to validate
// a form and how to deliver one job. The OAuth kind (Strava) adds AuthorizeURL and Callback; the
// store, the sealing, the outbox and the log are the ones it uses.
//
// Everything here runs holding core.Mu, like a route.

package integrations

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"math"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"app/core"
	"app/netguard"
	"app/strava"
)

// Error is a hub refusal with the status and code the routes answer (a JS throw with { status,
// code, retryAfter }).
type Error struct {
	Status     int
	Code       string
	Message    string
	RetryAfter int
}

func (e *Error) Error() string { return e.Message }

var notOn = regexp.MustCompile(`(?i)^(1|true|yes|on)$`)

// OAUTH_STATE_MS is how long a sign-in link stays good.
const OAUTH_STATE_MS = 10 * 60_000.0

// Provider is what the hub needs from one integration.
type Provider interface {
	ID() string
	Kind() string
	Category() string
	Events() []string
	Env() []string
	Configured() bool
	Max() int
	Rate() Rate
	ConnRate() *Rate
	Connect(input core.Obj) (core.Obj, error)
	Update(input, rec core.Obj) core.Obj
	Deliver(job core.Obj, reveal func(string) string, reseal func(core.Obj), info core.Obj) core.Obj
}

// OAuthProvider is a Provider of the OAuth kind.
type OAuthProvider interface {
	Provider
	AuthorizeURL(state, redirectURI string) string
	Callback(query core.Obj) (core.Obj, error)
}

// Options are createIntegrations' options.
type Options struct {
	DataDir string
	Secret  string
	Env     func(string) string // nil is core.Env
	Now     func() float64      // nil is core.NowMs
	// Transport is the webhook's network, nil is netguard's outbound client.
	Transport Transport
	// Strava is the Strava provider, nil is one built from env with netguard's client.
	Strava  *strava.Provider
	Version string
}

// Hub is createIntegrations(): the providers this server has, the store, the outbox and the log.
type Hub struct {
	active    bool
	allowLan  bool
	ids       []string
	providers map[string]Provider

	now   func() float64
	store *Store
	box   *Outbox

	stateKey   []byte
	usedNonces map[string]float64
	userActs   *Buckets
}

type stravaAdapter struct{ p *strava.Provider }

func (a stravaAdapter) ID() string       { return "strava" }
func (a stravaAdapter) Kind() string     { return "oauth" }
func (a stravaAdapter) Category() string { return "training" }
func (a stravaAdapter) Events() []string { return strava.Events }
func (a stravaAdapter) Env() []string    { return strava.EnvNames }
func (a stravaAdapter) Configured() bool { return a.p.Configured() }
func (a stravaAdapter) Max() int         { return strava.Max }
func (a stravaAdapter) Rate() Rate {
	return Rate{Capacity: strava.Rate.Capacity, RefillMs: strava.Rate.RefillMs}
}
func (a stravaAdapter) ConnRate() *Rate {
	return &Rate{Capacity: strava.ConnRate.Capacity, RefillMs: strava.ConnRate.RefillMs}
}
func (a stravaAdapter) Connect(input core.Obj) (core.Obj, error) { return a.p.Connect(input) }
func (a stravaAdapter) Update(input, rec core.Obj) core.Obj      { return a.p.Update(input, rec) }
func (a stravaAdapter) Deliver(job core.Obj, reveal func(string) string, reseal func(core.Obj), info core.Obj) core.Obj {
	return a.p.Deliver(job, reveal, reseal, info)
}
func (a stravaAdapter) AuthorizeURL(state, redirectURI string) string {
	return a.p.AuthorizeURL(state, redirectURI)
}
func (a stravaAdapter) Callback(query core.Obj) (core.Obj, error) { return a.p.Callback(query) }

// EnableIDs is enabledIds(env, known): the provider ids an admin switched on, known ones only.
func EnableIDs(env func(string) string, known []string) []string {
	ids := splitIDs(env("INTEGRATIONS"))
	out := []string{}
	for _, id := range ids {
		if !inStrings(known, id) {
			log.Printf("INTEGRATIONS: %q is not an integration this server has, ignored", cutRunes(id, 30))
			continue
		}
		if !inStrings(out, id) {
			out = append(out, id)
		}
	}
	return out
}

var idSep = regexp.MustCompile(`[\s,]+`)

func splitIDs(raw string) []string {
	out := []string{}
	for _, s := range idSep.Split(raw, -1) {
		s = strings.ToLower(strings.TrimSpace(s))
		if s != "" {
			out = append(out, s)
		}
	}
	return out
}

// Create is createIntegrations(options).
func Create(o Options) (*Hub, error) {
	env := o.Env
	if env == nil {
		env = core.Env
	}
	now := o.Now
	if now == nil {
		now = core.NowMs
	}
	version := o.Version
	if version == "" {
		version = "dev"
	}
	allowLan := notOn.MatchString(env("INTEGRATIONS_ALLOW_LAN"))

	h := &Hub{
		allowLan:   allowLan,
		providers:  map[string]Provider{},
		now:        now,
		usedNonces: map[string]float64{},
		userActs:   CreateBuckets(now),
	}
	webhook := NewWebhookProvider(WebhookOptions{AllowLan: allowLan, Transport: o.Transport, Version: version, Now: now})
	sp := o.Strava
	if sp == nil {
		sp = strava.NewProvider(env, netguard.NewOutboundClient(strava.TimeoutMs*time.Millisecond, allowLan), func() int64 { return int64(now()) })
		sp.Wait = core.Yield // the outbox delivers holding core.Mu
	}
	all := map[string]Provider{"webhook": webhook, "strava": stravaAdapter{p: sp}}
	known := []string{"webhook", "strava"}
	h.ids = []string{}
	for _, id := range EnableIDs(env, known) {
		if !all[id].Configured() {
			log.Printf("INTEGRATIONS: %s needs %s; left off", id, strings.Join(all[id].Env(), ", "))
			continue
		}
		h.ids = append(h.ids, id)
		h.providers[id] = all[id]
	}
	h.active = len(h.ids) > 0
	// The OAuth `state`: who asked, for which provider, until when, signed with a key of its own.
	if o.Secret != "" && len(o.Secret) >= 16 {
		mac := hmac.New(sha256.New, []byte(o.Secret))
		mac.Write([]byte("opengym-oauth-state v1"))
		h.stateKey = mac.Sum(nil)
	}
	// Nothing is created on disk for an instance that never turned this on.
	if h.active {
		key, err := DeriveKey(o.Secret)
		if err != nil {
			return nil, err
		}
		dir := filepath.Join(o.DataDir, "integrations")
		h.store = CreateStore(dir, key, now)
		h.box = CreateOutbox(OutboxOptions{
			File:      filepath.Join(dir, "outbox.json"),
			Now:       now,
			Deliver:   h.deliver,
			RateOf:    h.rateOf,
			OnSettled: h.onSettled,
		})
	}
	return h, nil
}

// Active is whether any provider is on.
func (h *Hub) Active() bool { return h.active }

// AllowLan is INTEGRATIONS_ALLOW_LAN.
func (h *Hub) AllowLan() bool { return h.allowLan }

// IDs are the provider ids this server offers.
func (h *Hub) IDs() []string { return h.ids }

// Store is the connection store (nil while off), for the routes and the tests.
func (h *Hub) Store() *Store { return h.store }

// Outbox is the delivery queue (nil while off), for the routes and the tests.
func (h *Hub) Outbox() *Outbox { return h.box }

// PublicConfig is for /api/config: which integrations this server offers, or nil for none.
func (h *Hub) PublicConfig() core.Obj {
	if !h.active {
		return nil
	}
	out := core.Obj{"providers": toArr(h.ids)}
	if h.allowLan {
		out["lan"] = true
	}
	return out
}

// Describe is what the Settings page gets: the providers and the profile's connections.
func (h *Hub) Describe(uid string) core.Obj {
	if !h.active {
		return core.Obj{"providers": core.Arr{}, "connections": core.Arr{}}
	}
	providers := core.Arr{}
	for _, id := range h.ids {
		p := h.providers[id]
		o := core.Obj{
			"id": id, "kind": p.Kind(), "category": p.Category(),
			"events": toArr(p.Events()), "max": float64(p.Max()),
		}
		if id == "webhook" && h.allowLan {
			o["lan"] = true
		}
		providers = append(providers, o)
	}
	connections := core.Arr{}
	for _, r := range h.store.List(uid) {
		if h.providers[core.Str(r, "provider")] == nil {
			continue
		}
		connections = append(connections, h.view(uid, r))
	}
	return core.Obj{"providers": providers, "connections": connections}
}

// Connect validates a provider's form, seals its secrets and stores the connection.
func (h *Hub) Connect(uid, providerID string, input core.Obj) (core.Obj, error) {
	if !h.active {
		return nil, h.off()
	}
	p := h.providers[providerID]
	if p == nil {
		return nil, fail(404, "no such integration", "missing")
	}
	if err := h.userLimit(uid, "act"); err != nil {
		return nil, err
	}
	n := 0
	for _, r := range h.store.List(uid) {
		if core.Str(r, "provider") == p.ID() {
			n++
		}
	}
	if n >= p.Max() {
		return nil, fail(409, "at most "+strconv.Itoa(p.Max())+" of these per profile", "too-many")
	}
	if p.Kind() == "oauth" {
		return nil, fail(400, "connect it through its sign-in", "oauth")
	}
	made, err := p.Connect(objOr(input))
	if err != nil {
		return nil, providerError(err)
	}
	id := NewID("c")
	rec, err := h.addRecord(uid, id, p.ID(), made)
	if err != nil {
		return nil, err
	}
	out := core.Obj{"connection": h.view(uid, rec)}
	if reveal := core.Sub(made, "reveal"); reveal != nil {
		out["reveal"] = reveal
	}
	return out, nil
}

// addRecord seals what a provider said to store and adds the connection.
func (h *Hub) addRecord(uid, id, providerID string, made core.Obj) (core.Obj, error) {
	secrets := core.Obj{}
	for k, v := range core.Sub(made, "secrets") {
		secrets[k] = h.store.Seal(uid, id, k, jsText(v))
	}
	rec, err := h.store.Add(uid, core.Obj{
		"id": id, "provider": providerID, "label": made["label"], "events": made["events"],
		"info": made["info"], "secrets": secrets,
		"log": core.Arr{core.Obj{"at": h.now(), "ev": "connected", "ok": true}},
	})
	if err != nil {
		return nil, fail(409, "too many connections", "too-many")
	}
	return rec, nil
}

// Update changes a connection: a provider's own settings, and pause.
func (h *Hub) Update(uid, id string, input core.Obj) (core.Obj, error) {
	if !h.active {
		return nil, h.off()
	}
	rec, err := h.own(uid, id)
	if err != nil {
		return nil, err
	}
	if err := h.userLimit(uid, "act"); err != nil {
		return nil, err
	}
	patch := core.Obj{}
	if p := h.providers[core.Str(rec, "provider")]; p != nil {
		patch = p.Update(objOr(input), rec)
	}
	next := h.store.Update(uid, id, func(r core.Obj) {
		for k, v := range patch {
			r[k] = v
		}
		// Switching a paused one back on is also the user saying "I fixed it".
		if v, ok := patch["paused"]; ok && v == false {
			r["status"] = "ok"
			r["failures"] = 0.0
		}
	})
	return core.Obj{"connection": h.view(uid, next)}, nil
}

// Disconnect forgets a connection and its queue.
func (h *Hub) Disconnect(uid, id string) (core.Obj, error) {
	if !h.active {
		return nil, h.off()
	}
	rec, err := h.own(uid, id)
	if err != nil {
		return nil, err
	}
	h.store.Remove(uid, id)
	h.box.DropConnection(uid, id)
	return core.Obj{"ok": true, "provider": rec["provider"], "label": rec["label"]}, nil
}

// Test is "Send test event": straight to the receiver, not through the outbox, answered at once.
func (h *Hub) Test(uid, id, typ string) (core.Obj, error) {
	if !h.active {
		return nil, h.off()
	}
	rec, err := h.own(uid, id)
	if err != nil {
		return nil, err
	}
	if err := h.userLimit(uid, "test"); err != nil {
		return nil, err
	}
	typ = h.eventFor(rec, typ)
	job := core.Obj{
		"id": NewID("evt"), "uid": uid, "conn": id, "provider": rec["provider"], "ev": "test",
		"payload": Envelope(EnvelopeOptions{ID: NewID("evt"), Type: typ, Data: TestData(typ, h.now()), At: h.now(), Test: true}),
	}
	res := h.providers[core.Str(rec, "provider")].Deliver(job, h.reveal(uid, rec), h.reseal(uid, rec), h.infoOf(rec))
	ok := core.Truthy(res["ok"])
	h.settle(uid, id, "test", res, !ok && !core.Truthy(res["retry"]))
	out := core.Obj{"ok": ok, "status": nil, "ms": nil, "msg": nil}
	if v, ok := res["status"]; ok && v != nil {
		out["status"] = v
	}
	if v, ok := res["ms"]; ok && v != nil {
		out["ms"] = v
	}
	if !ok {
		out["msg"] = res["msg"]
	}
	if conn := h.store.Get(uid, id); conn != nil {
		out["connection"] = h.view(uid, conn)
	}
	return out, nil
}

// eventFor is `EVENTS.includes(type) ? type : rec.events[0] || 'workout.finished'`.
func (h *Hub) eventFor(rec core.Obj, typ string) string {
	if inStrings(EVENTS, typ) {
		return typ
	}
	if events := core.List(rec, "events"); len(events) > 0 {
		if s, ok := events[0].(string); ok && s != "" {
			return s
		}
	}
	return "workout.finished"
}

// OAuthStart is where to send the person to sign in, with a state bound to them.
func (h *Hub) OAuthStart(uid, providerID, redirectURI string) (string, error) {
	if !h.active {
		return "", h.off()
	}
	p, _ := h.providers[providerID].(OAuthProvider)
	if p == nil {
		return "", fail(404, "no such integration", "missing")
	}
	if h.stateKey == nil {
		return "", fail(503, "the server secret is missing", "secret")
	}
	if err := h.userLimit(uid, "act"); err != nil {
		return "", err
	}
	state := h.signState(core.Obj{
		"u": uid, "p": p.ID(), "n": b64.EncodeToString(randomBytes(9)), "e": h.now() + OAUTH_STATE_MS,
	})
	return p.AuthorizeURL(state, redirectURI), nil
}

// OAuthFinish is the callback: the state checked (its profile, its time, once), the code for
// tokens, the connection stored (a second sign-in replaces the first). sessionUID is the signed-in
// profile if the browser sent its cookie, which then has to be the state's. → { uid, connection }
func (h *Hub) OAuthFinish(query core.Obj, sessionUID string) (core.Obj, error) {
	if !h.active {
		return nil, h.off()
	}
	query = objOr(query)
	st := h.readState(jsText(query["state"]))
	if st == nil || !isString(st["u"]) || !(core.Num(st, "e") > h.now()) {
		return nil, fail(400, "that sign-in link is old or not ours, start again", "state")
	}
	uid := core.Str(st, "u")
	if sessionUID != "" && sessionUID != uid {
		return nil, fail(403, "signed in as someone else", "state")
	}
	n := jsText(st["n"])
	if _, used := h.usedNonces[n]; used {
		return nil, fail(400, "that sign-in link was used already", "state")
	}
	for k, e := range h.usedNonces {
		if e <= h.now() {
			delete(h.usedNonces, k)
		}
	}
	h.usedNonces[n] = core.Num(st, "e")
	p, _ := h.providers[core.Str(st, "p")].(OAuthProvider)
	if p == nil {
		return nil, fail(404, "no such integration", "missing")
	}
	made, err := p.Callback(query)
	if err != nil {
		return nil, providerError(err)
	}
	for _, old := range h.store.List(uid) {
		if core.Str(old, "provider") == p.ID() {
			h.store.Remove(uid, core.Str(old, "id"))
			h.box.DropConnection(uid, core.Str(old, "id"))
		}
	}
	rec, err := h.addRecord(uid, NewID("c"), p.ID(), made)
	if err != nil {
		return nil, err
	}
	return core.Obj{"uid": uid, "connection": h.view(uid, rec)}, nil
}

// Retry is the Retry button: failed deliveries go back into the queue and are sent now.
func (h *Hub) Retry(uid, id string) (core.Obj, error) {
	if !h.active {
		return nil, h.off()
	}
	if _, err := h.own(uid, id); err != nil {
		return nil, err
	}
	if err := h.userLimit(uid, "act"); err != nil {
		return nil, err
	}
	n := h.box.Retry(uid, id)
	h.store.Update(uid, id, func(r core.Obj) {
		if core.Str(r, "status") == "attention" {
			r["status"] = "ok"
			r["failures"] = 0.0
		}
	})
	h.box.Run()
	out := core.Obj{"requeued": float64(n)}
	if conn := h.store.Get(uid, id); conn != nil {
		out["connection"] = h.view(uid, conn)
	}
	return out, nil
}

// Log is the connection's activity log, newest first, and what is waiting.
func (h *Hub) Log(uid, id string) (core.Obj, error) {
	if !h.active {
		return nil, h.off()
	}
	rec, err := h.own(uid, id)
	if err != nil {
		return nil, err
	}
	log := core.List(rec, "log")
	reversed := core.Arr{}
	for i := len(log) - 1; i >= 0; i-- {
		reversed = append(reversed, log[i])
	}
	queued, failed := h.box.Counts(uid, id)
	return core.Obj{"log": reversed, "queued": float64(queued), "failed": float64(failed)}, nil
}

// OnStateWrite is after a stored PUT /api/data: queue what the profile's connections asked to
// hear about. running is the workout in progress on the device that pushed (never stored), for
// workout.started.
func (h *Hub) OnStateWrite(uid string, prev, next, running core.Obj) int {
	if !h.active || !h.store.Has(uid) {
		return 0
	}
	// Settings → Modules: Integrations off pauses every connection (nothing is queued meanwhile,
	// nothing is disconnected). Switched back on, the next new event goes out as usual.
	if v, ok := core.Sub(next, "modules")["integrations"]; ok && v == false {
		return 0
	}
	conns := []core.Obj{}
	for _, r := range h.store.List(uid) {
		if h.providers[core.Str(r, "provider")] != nil && !core.Truthy(r["paused"]) {
			conns = append(conns, r)
		}
	}
	if len(conns) == 0 {
		return 0
	}
	events := DetectEvents(prev, next, DetectOptions{Now: h.now(), Active: running})
	n := 0
	for _, ev := range events {
		for _, c := range conns {
			if !idIn(core.List(c, "events"), ev.Type) || ev.At < core.Num(c, "createdAt") {
				continue
			}
			eid := NewID("evt")
			r, err := h.box.Enqueue(core.Obj{
				"id": eid, "key": core.Str(c, "provider") + ":" + uid + ":" + core.Str(c, "id") + ":" + ev.Type + ":" + ev.Entity,
				"uid": uid, "conn": c["id"], "provider": c["provider"], "ev": ev.Type,
				"payload": Envelope(EnvelopeOptions{ID: eid, Type: ev.Type, Data: EventData(ev, next), At: ev.At}),
			})
			if err != nil {
				continue
			}
			if r == "queued" {
				n++
			} else if r == "full" {
				h.settle(uid, core.Str(c, "id"), ev.Type, core.Obj{"ok": false, "msg": "Too much waiting to be sent, this one was skipped."}, false)
			}
		}
	}
	return n
}

// RemoveUser deletes the profile's connections and its queue.
func (h *Hub) RemoveUser(uid string) {
	if h.store == nil {
		return
	}
	h.store.RemoveUser(uid)
	h.box.DropUser(uid)
}

// Start runs the outbox every everyMs (5 s when omitted).
func (h *Hub) Start(everyMs ...float64) {
	if h.active {
		h.box.Start(everyMs...)
	}
}

// Stop ends the outbox's timer.
func (h *Hub) Stop() {
	if h.box != nil {
		h.box.Stop()
	}
}

/* ---------- the pieces the outbox and the routes call ---------- */

// deliver is the outbox's Deliver: one job, with the connection's secrets opened for it.
func (h *Hub) deliver(job core.Obj) (core.Obj, error) {
	p := h.providers[core.Str(job, "provider")]
	rec := h.store.Get(core.Str(job, "uid"), core.Str(job, "conn"))
	if p == nil || rec == nil {
		return core.Obj{"ok": false, "retry": false, "code": "gone", "msg": "Disconnected."}, nil
	}
	if core.Truthy(rec["paused"]) {
		return core.Obj{"defer": 3600_000.0}, nil
	}
	return p.Deliver(job, h.reveal(core.Str(job, "uid"), rec), h.reseal(core.Str(job, "uid"), rec), h.infoOf(rec)), nil
}

func (h *Hub) rateOf(job core.Obj) []Rate {
	p := h.providers[core.Str(job, "provider")]
	if p == nil {
		return nil
	}
	r := p.Rate()
	r.Key = "p:" + p.ID()
	out := []Rate{r}
	if cr := p.ConnRate(); cr != nil {
		c := *cr
		c.Key = "c:" + core.Str(job, "conn")
		out = append(out, c)
	}
	return out
}

func (h *Hub) onSettled(job, res core.Obj, final bool) {
	h.settle(core.Str(job, "uid"), core.Str(job, "conn"), core.Str(job, "ev"), res, final)
}

// reveal opens one of a connection's sealed secrets for a provider.
func (h *Hub) reveal(uid string, rec core.Obj) func(string) string {
	return func(name string) string {
		s, _ := h.store.Reveal(uid, rec, name)
		return s
	}
}

// reseal stores the secrets an OAuth provider renewed.
func (h *Hub) reseal(uid string, rec core.Obj) func(core.Obj) {
	id := core.Str(rec, "id")
	return func(m core.Obj) {
		h.store.Update(uid, id, func(r core.Obj) {
			secrets := core.Sub(r, "secrets")
			if secrets == nil {
				secrets = core.Obj{}
			}
			for k, v := range m {
				secrets[k] = h.store.Seal(uid, id, k, jsText(v))
			}
			r["secrets"] = secrets
		})
	}
}

// infoOf is the connection's own settings, a copy a provider may read.
func (h *Hub) infoOf(rec core.Obj) core.Obj {
	return copyRecord(core.Sub(rec, "info"))
}

// settle records one delivery in the connection's log.
func (h *Hub) settle(uid, id, ev string, res core.Obj, final bool) {
	h.store.Update(uid, id, func(r core.Obj) {
		entry := core.Obj{"at": h.now(), "ev": ev, "ok": core.Truthy(res["ok"])}
		if v, ok := res["status"]; ok && v != nil {
			entry["status"] = v
		}
		if v, ok := res["ms"]; ok && v != nil {
			entry["ms"] = v
		}
		if !core.Truthy(res["ok"]) {
			entry["msg"] = res["msg"]
		}
		log := append(core.Arr{}, core.List(r, "log")...)
		log = append(log, LogEntry(entry, h.now()))
		if len(log) > LOG_MAX {
			log = log[len(log)-LOG_MAX:]
		}
		r["log"] = log
		if core.Truthy(res["ok"]) {
			r["status"] = "ok"
			r["failures"] = 0.0
			r["lastOk"] = h.now()
			r["lastError"] = nil
			return
		}
		r["failures"] = core.Num(r, "failures") + 1
		msg := core.Str(res, "msg")
		if msg == "" {
			msg = "Delivery failed."
		}
		last := core.Obj{"at": h.now(), "msg": clip(msg, MSG_MAX)}
		if c := core.Str(res, "code"); c != "" {
			last["code"] = c
		}
		r["lastError"] = last
		if final || core.Truthy(res["gone"]) {
			r["status"] = "attention"
		}
		if core.Truthy(res["gone"]) {
			r["paused"] = true
		}
	})
}

// view is a connection as the app gets it: never a secret, never the full URL.
func (h *Hub) view(uid string, rec core.Obj) core.Obj {
	sealed := false
	secrets := core.Sub(rec, "secrets")
	if len(secrets) > 0 {
		for k := range secrets {
			if _, ok := h.store.Reveal(uid, rec, k); !ok {
				sealed = true
				break
			}
		}
	}
	queued, failed := h.box.Counts(uid, core.Str(rec, "id"))
	status := "connected"
	if sealed || core.Str(rec, "status") == "attention" {
		status = "attention"
	} else if core.Truthy(rec["paused"]) {
		status = "paused"
	}
	var lastError any
	if sealed {
		lastError = core.Obj{"at": rec["updatedAt"], "msg": "Its settings cannot be read any more. Add it again.", "code": "sealed"}
	} else {
		lastError = rec["lastError"]
	}
	return core.Obj{
		"id": rec["id"], "provider": rec["provider"], "label": rec["label"], "events": rec["events"],
		"paused": rec["paused"] == true, "status": status, "info": rec["info"],
		"createdAt": rec["createdAt"], "lastOk": rec["lastOk"], "lastError": lastError,
		"failures": rec["failures"], "queued": float64(queued), "failed": float64(failed),
	}
}

func (h *Hub) off() error { return fail(404, "integrations are off on this server", "off") }

// own looks a connection up in the caller's own file.
func (h *Hub) own(uid, id string) (core.Obj, error) {
	var rec core.Obj
	if id != "" {
		rec = h.store.Get(uid, id)
	}
	if rec == nil || h.providers[core.Str(rec, "provider")] == nil {
		return nil, fail(404, "no such connection", "missing")
	}
	return rec, nil
}

// userLimit is what a person may do per minute: connect, change and test.
func (h *Hub) userLimit(uid, what string) error {
	capacity, refillMs := 20.0, 3000.0
	if what == "test" {
		capacity, refillMs = 6, 10_000
	}
	if wait := h.userActs.Take(what+":"+uid, capacity, refillMs); wait > 0 {
		e := fail(429, "slow down a little", "rate").(*Error)
		e.RetryAfter = int(math.Ceil(wait / 1000))
		return e
	}
	return nil
}

func fail(status int, message, code string) error {
	return &Error{Status: status, Code: code, Message: message}
}

// providerError is a provider's refusal in the hub's words (the JS reads e.status and e.code off
// whatever the provider threw).
func providerError(err error) error {
	if err == nil {
		return nil
	}
	var se *strava.Error
	if errors.As(err, &se) {
		return &Error{Status: se.Status, Code: se.Code, Message: se.Message}
	}
	return err
}

func (h *Hub) signState(o core.Obj) string {
	raw, _ := core.Marshal(o)
	b := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, h.stateKey)
	mac.Write([]byte(b))
	return b + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (h *Hub) readState(st string) core.Obj {
	if h.stateKey == nil || len(st) > 600 {
		return nil
	}
	parts := strings.SplitN(st, ".", 3)
	if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
		return nil
	}
	want := hmac.New(sha256.New, h.stateKey)
	want.Write([]byte(parts[0]))
	got, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || !hmac.Equal(got, want.Sum(nil)) {
		return nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil
	}
	var v any
	if json.Unmarshal(raw, &v) != nil {
		return nil
	}
	o, _ := v.(core.Obj)
	return o
}

func objOr(o core.Obj) core.Obj {
	if o == nil {
		return core.Obj{}
	}
	return o
}

func isString(v any) bool { _, ok := v.(string); return ok }

/* ---------- the instance server.js creates at boot ---------- */

var instance = &Hub{providers: map[string]Provider{}}

// Default is the instance's hub, created at start (an off hub before core.Register has run).
func Default() *Hub { return instance }

func init() {
	core.OnRemoveUser(func(uid string) { instance.RemoveUser(uid) })
	core.OnStart(func() error {
		h, err := Create(Options{DataDir: core.DataDir, Secret: core.Secret, Env: core.Env, Version: "1"})
		if err != nil {
			core.LogError("integrations: left off", err)
			return nil
		}
		instance = h
		if !h.Active() {
			return nil
		}
		core.StateWriteHooks = append(core.StateWriteHooks, func(uid string, cur, next, active core.Obj) error {
			h.OnStateWrite(uid, cur, next, active)
			return nil
		})
		h.Start()
		return nil
	})
}
