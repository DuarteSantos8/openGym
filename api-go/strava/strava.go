// Package strava ports api/integrations/providers/strava.js (#478): finished workouts go up to
// Strava as activities, cardio as what it was (a run, a ride, a row) and, when the person switches
// it on, strength sessions as Weight Training. Upload only: nothing is read back from Strava.
//
// Strava gives one API application per Strava account and wants every self-hoster to register
// their own (https://www.strava.com/settings/api), so this is off unless the admin sets
// INTEGRATIONS=strava (beside any others) and STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET, with the
// app's "Authorization Callback Domain" set to the host of ORIGIN. docs/INTEGRATIONS.md, Strava.
//
// Two choices follow from that one app being shared with whatever else its owner runs:
//   - no webhook subscription (an app gets one; openGym taking it would take it from the other)
//   - Disconnect forgets the tokens here and never calls /oauth/deauthorize, which would end the
//     app's access for that athlete everywhere
//
// The OAuth exchange (code → tokens) and the refresh go to www.strava.com; the upload is
// POST /api/v3/activities (a manual activity: name, sport type, start, length, distance, a
// description with every exercise and its sets). Tokens are sealed by the hub (crypto.js).
// The network is the *http.Client handed in (the SSRF-guarded one in production), injectable for
// the tests.
package strava

import (
	"context"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"app/core"
)

const (
	AuthorizeURL = "https://www.strava.com/oauth/authorize"
	TokenURL     = "https://www.strava.com/oauth/token"
	ActivityURL  = "https://www.strava.com/api/v3/activities"
	Scope        = "activity:write"
	TimeoutMs    = 15_000
	DescMax      = 3500

	// The provider contract the hub reads (integrations/index.js).
	ID       = "strava"
	Kind     = "oauth"
	Category = "training"
	Max      = 1
)

// Events is what it can receive, EnvNames its env vars.
var Events = []string{"workout.finished"}
var EnvNames = []string{"STRAVA_CLIENT_ID", "STRAVA_CLIENT_SECRET"}

// RateBucket is a token bucket { capacity, refillMs }, read by the outbox unit. Strava's own
// limits are 100 requests per 15 minutes and 1000 a day per application; the instance stays well
// under them, a profile further still.
type RateBucket struct {
	Capacity float64
	RefillMs float64
}

var (
	Rate     = RateBucket{Capacity: 60, RefillMs: 15_000}
	ConnRate = RateBucket{Capacity: 10, RefillMs: 60_000}
)

// Error is a provider refusal with the status and code the hub reads (a JS throw). The callback
// route answers its body text with its status.
type Error struct {
	Status  int
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Message }

// Sport is what a cardio exercise is on Strava.
type Sport struct {
	Sport   string
	Trainer bool
}

type sportRule struct {
	re      *regexp.Regexp
	sport   string
	trainer bool
}

// SPORTS: the first that matches wins, by the exercise's name.
var sports = []sportRule{
	{regexp.MustCompile(`(?i)treadmill`), "Run", true},
	{regexp.MustCompile(`(?i)\b(run|running|jog|jogging|sprint)`), "Run", false},
	{regexp.MustCompile(`(?i)\b(walk|walking)\b`), "Walk", false},
	{regexp.MustCompile(`(?i)\bhike|hiking\b`), "Hike", false},
	{regexp.MustCompile(`(?i)(stationary|spin|assault|air)\s*bike|bike|cycl|ergometer.*bike`), "Ride", true},
	{regexp.MustCompile(`(?i)row`), "Rowing", true},
	{regexp.MustCompile(`(?i)elliptical|cross.?trainer`), "Elliptical", true},
	{regexp.MustCompile(`(?i)stair|step.?mill|stepper|climb`), "StairStepper", true},
	{regexp.MustCompile(`(?i)swim`), "Swim", false},
	{regexp.MustCompile(`(?i)ski.?erg|nordic`), "NordicSki", true},
	{regexp.MustCompile(`(?i)jump.?rope|skipping`), "Workout", false},
}

// SportOf is sportOf(name).
func SportOf(name string) Sport {
	for _, r := range sports {
		if r.re.MatchString(name) {
			return Sport{Sport: r.sport, Trainer: r.trainer}
		}
	}
	return Sport{Sport: "Workout", Trainer: false}
}

// num is JavaScript's Number(v): a number as is, a numeric string parsed, "" and null 0, and
// anything unreadable NaN (a missing field).
func num(v any) float64 {
	switch x := v.(type) {
	case nil:
		return math.NaN()
	case float64:
		return x
	case string:
		n, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		if err != nil {
			if strings.TrimSpace(x) == "" {
				return 0
			}
			return math.NaN()
		}
		return n
	case bool:
		if x {
			return 1
		}
		return 0
	}
	return math.NaN()
}

// jsRound is Math.round: halves go up, not away from zero.
func jsRound(n float64) float64 { return math.Floor(n + 0.5) }

// fmtNum is fmt(n): String(Math.round(n * 100) / 100).
func fmtNum(n float64) string { return core.JSNumber(jsRound(n*100) / 100) }

// jsStr is String(v) for the values a form body carries.
func jsStr(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		return core.JSNumber(x)
	case bool:
		if x {
			return "true"
		}
		return "false"
	case nil:
		return ""
	}
	return core.Text(v)
}

// cut is String.slice(0, n) in runes. shortcut: counts runes, not UTF-16 units, equal for
// everything but astral characters, which a workout name does not carry.
func cut(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func isoNow() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

// isCardioSet is s && !s.sides && Number(s.minutes) > 0 && !(Number(s.reps) > 0).
func isCardioSet(v any) bool {
	s, ok := v.(core.Obj)
	if !ok || s == nil {
		return false
	}
	if core.Truthy(s["sides"]) {
		return false
	}
	return num(s["minutes"]) > 0 && !(num(s["reps"]) > 0)
}

// setsOf is (e.sets || []).
func setsOf(e core.Obj) core.Arr {
	a, _ := e["sets"].(core.Arr)
	return a
}

func cardioOf(e core.Obj) []core.Obj {
	var out []core.Obj
	for _, v := range setsOf(e) {
		if s, ok := v.(core.Obj); ok && isCardioSet(s) {
			out = append(out, s)
		}
	}
	return out
}

func cardioMinutes(e core.Obj) float64 {
	var m float64
	for _, s := range cardioOf(e) {
		m += num(s["minutes"])
	}
	return m
}

func setText(s core.Obj, unit string) string {
	if sides := core.Sub(s, "sides"); sides != nil {
		return "L " + setText(core.Sub(sides, "left"), unit) + " / R " + setText(core.Sub(sides, "right"), unit)
	}
	if isCardioSet(s) {
		km := 0.0
		hasKm := false
		if v, ok := s["distanceKm"]; ok && v != nil {
			km, hasKm = num(v), true
		} else if core.Truthy(s["speedKmh"]) {
			km, hasKm = num(s["speedKmh"])*num(s["minutes"])/60, true
		}
		parts := []string{fmtNum(num(s["minutes"])) + " min"}
		if hasKm && km != 0 {
			parts = append(parts, fmtNum(km)+" km")
		}
		if core.Truthy(s["incline"]) {
			parts = append(parts, fmtNum(num(s["incline"]))+"%")
		}
		return strings.Join(parts, " · ")
	}
	weight := ""
	if core.Truthy(s["weight"]) {
		weight = fmtNum(num(s["weight"])) + unit + " × "
	}
	if v, ok := s["seconds"]; ok && v != nil && !(num(s["reps"]) > 0) {
		return weight + fmtNum(num(v)) + " s"
	}
	reps := num(s["reps"])
	if math.IsNaN(reps) {
		reps = 0
	}
	return weight + fmtNum(reps)
}

// ActivityFor is activityFor(w, { strength }): the activity for a workout (events.js
// workoutPayload), or nil when there is nothing to send: a strength-only workout with strength
// uploads off.
func ActivityFor(w core.Obj, strength bool) core.Obj {
	if w == nil {
		return nil
	}
	exercises := core.List(w, "exercises")
	var cardio, lifting []core.Obj
	for _, v := range exercises {
		e, ok := v.(core.Obj)
		if !ok {
			continue
		}
		if len(cardioOf(e)) > 0 {
			cardio = append(cardio, e)
		}
		for _, s := range setsOf(e) {
			if !isCardioSet(s) {
				lifting = append(lifting, e)
				break
			}
		}
	}
	if len(cardio) == 0 && !(strength && len(lifting) > 0) {
		return nil
	}
	var cardioMin, distanceKm float64
	for _, e := range cardio {
		for _, s := range cardioOf(e) {
			cardioMin += num(s["minutes"])
			if v, ok := s["distanceKm"]; ok && v != nil {
				distanceKm += num(v)
			} else if core.Truthy(s["speedKmh"]) {
				distanceKm += num(s["speedKmh"]) * num(s["minutes"]) / 60
			}
		}
	}
	// Strength on: the whole session as Weight Training, its cardio in the description. Off: the
	// cardio as what it was, the longest exercise naming the sport.
	asStrength := strength && len(lifting) > 0
	var main core.Obj
	if len(cardio) > 0 {
		sorted := append([]core.Obj(nil), cardio...)
		sort.SliceStable(sorted, func(i, j int) bool { return cardioMinutes(sorted[j]) < cardioMinutes(sorted[i]) })
		main = sorted[0]
	}
	sport := Sport{Sport: "Workout"}
	if asStrength {
		sport = Sport{Sport: "WeightTraining", Trainer: true}
	} else {
		sport = SportOf(core.Str(main, "name"))
	}
	var elapsed float64
	if asStrength || cardioMin == 0 {
		if d := num(w["durationMin"]); d > 0 {
			elapsed = d * 60
		} else {
			elapsed = math.Max(60, jsRound(cardioMin*60))
		}
	} else {
		elapsed = jsRound(cardioMin * 60)
	}
	unit := " kg"
	if core.Str(w, "unit") == "lb" {
		unit = " lb"
	}
	var lines []string
	source := cardio
	if asStrength {
		source = nil
		for _, v := range exercises {
			if e, ok := v.(core.Obj); ok {
				source = append(source, e)
			}
		}
	}
	for _, e := range source {
		var texts []string
		for _, v := range setsOf(e) {
			s, ok := v.(core.Obj)
			if !ok {
				continue
			}
			if core.Truthy(s["warmup"]) || (!asStrength && !isCardioSet(s)) {
				continue
			}
			texts = append(texts, setText(s, unit))
		}
		if len(texts) > 0 {
			lines = append(lines, core.Str(e, "name")+": "+strings.Join(texts, ", "))
		}
	}
	if asStrength {
		if t := core.Sub(w, "totals"); core.Truthy(t["volume"]) {
			lines = append(lines, "", "Volume "+fmtNum(num(t["volume"]))+unit+", "+core.JSNumber(num(t["sets"]))+" sets")
		}
	}
	if recs := core.List(w, "records"); len(recs) > 0 {
		var names []string
		for _, v := range recs {
			if r, ok := v.(core.Obj); ok {
				names = append(names, core.Str(r, "name"))
			}
		}
		lines = append(lines, "PRs: "+strings.Join(names, ", "))
	}
	if note := core.Str(w, "note"); note != "" {
		lines = append(lines, "", note)
	}
	lines = append(lines, "", "Logged with openGym")
	name := core.Str(w, "name")
	if name == "" {
		if asStrength {
			name = "Strength training"
		} else {
			name = core.Str(main, "name")
		}
		if name == "" {
			name = "Workout"
		}
	}
	started := core.Str(w, "startedAt")
	if started == "" {
		if d := core.Str(w, "date"); d != "" {
			started = d + "T12:00:00Z"
		} else {
			started = isoNow()
		}
	}
	act := core.Obj{
		"name":             cut(name, 120),
		"sport_type":       sport.Sport,
		"start_date_local": started,
		"elapsed_time":     math.Max(1, jsRound(elapsed)),
		"description":      cut(strings.Join(lines, "\n"), DescMax),
	}
	if sport.Trainer {
		act["trainer"] = float64(1)
	}
	if !asStrength && distanceKm > 0 {
		act["distance"] = jsRound(distanceKm * 1000)
	}
	return act
}

// esc is encodeURIComponent: QueryEscape with its '+' turned back into %20.
func esc(s string) string { return strings.ReplaceAll(url.QueryEscape(s), "+", "%20") }

// form is the JS form(o): encodeURIComponent(k)+'='+encodeURIComponent(String(v)) joined by '&'.
func form(pairs [][2]string) string {
	parts := make([]string, 0, len(pairs))
	for _, p := range pairs {
		parts = append(parts, esc(p[0])+"="+esc(p[1]))
	}
	return strings.Join(parts, "&")
}

// activityPairs is form(act) in the order activityFor writes its keys.
func activityPairs(act core.Obj) [][2]string {
	out := [][2]string{
		{"name", jsStr(act["name"])},
		{"sport_type", jsStr(act["sport_type"])},
		{"start_date_local", jsStr(act["start_date_local"])},
		{"elapsed_time", jsStr(act["elapsed_time"])},
		{"description", jsStr(act["description"])},
	}
	if _, ok := act["trainer"]; ok {
		out = append(out, [2]string{"trainer", jsStr(act["trainer"])})
	}
	if v, ok := act["distance"]; ok {
		out = append(out, [2]string{"distance", jsStr(v)})
	}
	return out
}

// answer is what call()/authed() give back: { status, data, ms }.
type answer struct {
	status int
	data   core.Obj
	ms     int64
}

// Provider is stravaProvider(): the app's credentials read once, and the network and clock in.
type Provider struct {
	ClientID     string
	ClientSecret string
	HTTP         *http.Client
	Now          func() int64
	// Wait runs the network wait: core.Yield when called holding core.Mu (the hub sets it), so a
	// slow Strava does not hold the server; nil runs it in place (tests, callers without the lock).
	Wait func(func())
}

// NewProvider builds the provider. A nil HTTP client is http.DefaultClient, a nil Now core.NowMs.
func NewProvider(env func(string) string, hc *http.Client, now func() int64) *Provider {
	if env == nil {
		env = core.Env
	}
	if hc == nil {
		hc = http.DefaultClient
	}
	if now == nil {
		now = func() int64 { return int64(core.NowMs()) }
	}
	return &Provider{
		ClientID:     strings.TrimSpace(env("STRAVA_CLIENT_ID")),
		ClientSecret: strings.TrimSpace(env("STRAVA_CLIENT_SECRET")),
		HTTP:         hc,
		Now:          now,
	}
}

// Configured is configured(env): both credentials there.
func (p *Provider) Configured() bool { return p.ClientID != "" && p.ClientSecret != "" }

// call is the POST with the form body, JSON back (or nil), a 15 s timeout, and how long it took.
func (p *Provider) call(endpoint string, pairs [][2]string, token string) (answer, error) {
	ctx, cancel := context.WithTimeout(context.Background(), TimeoutMs*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form(pairs)))
	if err != nil {
		return answer{}, err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	t0 := p.Now()
	var res *http.Response
	var body []byte
	wait := p.Wait
	if wait == nil {
		wait = func(f func()) { f() }
	}
	wait(func() {
		if res, err = p.HTTP.Do(req); err == nil {
			body, _ = io.ReadAll(res.Body)
			res.Body.Close()
		}
	})
	if err != nil {
		return answer{}, err
	}
	var v any
	var data core.Obj
	if core.Unmarshal(body, &v) == nil {
		data, _ = v.(core.Obj)
	}
	return answer{status: res.StatusCode, data: data, ms: p.Now() - t0}, nil
}

type tokens struct {
	access    string
	refresh   string
	expiresAt float64
	athlete   core.Obj
}

// tokensFrom is tokensFrom(r): Strava's answer as tokens, or nil for a refusal.
func (p *Provider) tokensFrom(r answer, refreshToken string) *tokens {
	if r.status != 200 || r.data == nil || !core.Truthy(r.data["access_token"]) {
		return nil
	}
	exp := num(r.data["expires_at"]) * 1000
	if math.IsNaN(exp) || exp == 0 {
		exp = float64(p.Now()) + 3600_000
	}
	t := &tokens{access: jsStr(r.data["access_token"]), refresh: refreshToken, expiresAt: exp, athlete: core.Sub(r.data, "athlete")}
	if rt := core.Str(r.data, "refresh_token"); rt != "" {
		t.refresh = rt
	}
	return t
}

// refresh re-opens the refresh token, renews it, reseals the new pair. → { access } or { error }.
func (p *Provider) refresh(reveal func(string) string, reseal func(core.Obj)) core.Obj {
	rt := reveal("refresh")
	if rt == "" {
		return core.Obj{"error": core.Obj{"ok": false, "retry": false, "gone": true, "code": "reconnect", "msg": "Reconnect Strava: its sign-in is gone."}}
	}
	r, err := p.call(TokenURL, [][2]string{
		{"client_id", p.ClientID}, {"client_secret", p.ClientSecret},
		{"grant_type", "refresh_token"}, {"refresh_token", rt},
	}, "")
	if err != nil {
		return core.Obj{"error": core.Obj{"ok": false, "retry": true, "code": "network", "msg": "Could not reach Strava."}}
	}
	tok := p.tokensFrom(r, rt)
	if tok == nil {
		// 400/401: Strava no longer honours it (revoked, or replaced by another service of the same app).
		if r.status == 400 || r.status == 401 {
			return core.Obj{"error": core.Obj{"ok": false, "retry": false, "gone": true, "status": float64(r.status), "code": "reconnect", "msg": "Reconnect Strava: it no longer accepts this sign-in."}}
		}
		return core.Obj{"error": core.Obj{"ok": false, "retry": true, "status": float64(r.status), "code": "http", "msg": "Strava answered " + strconv.Itoa(r.status) + " to the sign-in refresh."}}
	}
	if reseal != nil {
		reseal(core.Obj{"access": tok.access, "refresh": tok.refresh, "expires": core.JSNumber(tok.expiresAt)})
	}
	return core.Obj{"access": tok.access}
}

// AuthorizeURL is authorizeUrl({ state, redirectUri }): Strava's page with our state.
func (p *Provider) AuthorizeURL(state, redirectURI string) string {
	q := url.Values{}
	q.Set("client_id", p.ClientID)
	q.Set("response_type", "code")
	q.Set("redirect_uri", redirectURI)
	q.Set("approval_prompt", "auto")
	q.Set("scope", Scope)
	q.Set("state", state)
	return AuthorizeURL + "?" + q.Encode()
}

// Callback is callback(query): the callback's code for tokens. → { label, info, secrets, events }
// or an *Error with its status and code.
func (p *Provider) Callback(query core.Obj) (core.Obj, error) {
	fail := func(status int, code, message string) (core.Obj, error) {
		return nil, &Error{Status: status, Code: code, Message: message}
	}
	if core.Truthy(query["error"]) {
		return fail(400, "denied", "Strava was not given access.")
	}
	granted := regexp.MustCompile(`[\s,]+`).Split(core.Str(query, "scope"), -1)
	hasScope := false
	for _, g := range granted {
		if g == Scope {
			hasScope = true
		}
	}
	if !hasScope {
		return fail(400, "scope", "Strava has to be allowed to upload activities. Connect again and leave that box ticked.")
	}
	code := core.Str(query, "code")
	if code == "" {
		return fail(400, "code", "Strava sent no code back.")
	}
	r, err := p.call(TokenURL, [][2]string{
		{"client_id", p.ClientID}, {"client_secret", p.ClientSecret},
		{"code", cut(code, 200)}, {"grant_type", "authorization_code"},
	}, "")
	if err != nil {
		return fail(502, "network", "Could not reach Strava.")
	}
	tok := p.tokensFrom(r, "")
	if tok == nil {
		return fail(502, "exchange", "Strava did not hand over the sign-in ("+strconv.Itoa(r.status)+").")
	}
	a := tok.athlete
	var parts []string
	if fn := core.Str(a, "firstname"); fn != "" {
		parts = append(parts, fn)
	}
	if ln := core.Str(a, "lastname"); ln != "" {
		parts = append(parts, ln)
	}
	who := strings.TrimSpace(strings.Join(parts, " "))
	if who == "" {
		if core.Truthy(a["id"]) {
			who = "Athlete " + jsStr(a["id"])
		} else {
			who = "Strava"
		}
	}
	info := core.Obj{"athlete": cut(who, 80), "strength": "off"}
	if core.Truthy(a["id"]) {
		info["athleteId"] = cut(jsStr(a["id"]), 20)
	}
	return core.Obj{
		"label":   cut(who, 60),
		"events":  core.Arr{"workout.finished"},
		"info":    info,
		"secrets": core.Obj{"access": tok.access, "refresh": tok.refresh, "expires": core.JSNumber(tok.expiresAt)},
	}, nil
}

// Connect is connect(): the hub does this through the sign-in, so it refuses.
func (p *Provider) Connect(input core.Obj) (core.Obj, error) {
	return nil, &Error{Status: 400, Code: "oauth", Message: "connect Strava through its sign-in"}
}

// Update is update(input, rec): the one setting, strength workouts too as Weight Training, and pause.
func (p *Provider) Update(input, rec core.Obj) core.Obj {
	patch := core.Obj{}
	if b, ok := input["strength"].(bool); ok {
		info := core.Obj{}
		if r := core.Sub(rec, "info"); r != nil {
			info = core.Clone(r)
		}
		if b {
			info["strength"] = "on"
		} else {
			info["strength"] = "off"
		}
		patch["info"] = info
	}
	if b, ok := input["paused"].(bool); ok {
		patch["paused"] = b
	}
	return patch
}

func networkFailed() core.Obj {
	return core.Obj{"ok": false, "retry": true, "code": "network", "msg": "Could not reach Strava."}
}

// Deliver is deliver(job, reveal, { reseal, info }): one upload. reveal opens a sealed secret,
// reseal stores refreshed ones.
func (p *Provider) Deliver(job core.Obj, reveal func(string) string, reseal func(core.Obj), info core.Obj) core.Obj {
	w := core.Sub(core.Sub(core.Sub(job, "payload"), "data"), "workout")
	if core.Str(job, "ev") == "test" {
		// "Send test" checks the sign-in without posting an activity nobody did.
		r := p.refresh(reveal, reseal)
		if e := core.Sub(r, "error"); e != nil {
			return e
		}
		return core.Obj{"ok": true, "status": float64(200)}
	}
	act := ActivityFor(w, core.Str(info, "strength") == "on")
	if act == nil {
		return core.Obj{"ok": true, "status": float64(0), "msg": "Nothing to upload: strength workouts are off."}
	}
	token := reveal("access")
	exp := 0.0
	if s := reveal("expires"); s != "" {
		if n, err := strconv.ParseFloat(s, 64); err == nil && !math.IsNaN(n) {
			exp = n
		}
	}
	if token == "" || exp-float64(p.Now()) < 120_000 {
		r := p.refresh(reveal, reseal)
		if e := core.Sub(r, "error"); e != nil {
			return e
		}
		token = core.Str(r, "access")
	}
	res, err := p.call(ActivityURL, activityPairs(act), token)
	if err != nil {
		return networkFailed()
	}
	if res.status == 401 {
		r := p.refresh(reveal, reseal)
		if e := core.Sub(r, "error"); e != nil {
			return e
		}
		res, err = p.call(ActivityURL, activityPairs(act), core.Str(r, "access"))
		if err != nil {
			return networkFailed()
		}
	}
	if res.status == 201 || res.status == 200 {
		return core.Obj{"ok": true, "status": float64(res.status), "ms": float64(res.ms)}
	}
	if res.status == 429 {
		return core.Obj{"ok": false, "retry": true, "retryAfterMs": float64(15 * 60_000), "status": float64(429), "code": "rate", "msg": "Strava says slow down, trying again in 15 minutes."}
	}
	if res.status >= 500 {
		return core.Obj{"ok": false, "retry": true, "status": float64(res.status), "code": "http", "msg": "Strava answered " + strconv.Itoa(res.status) + "."}
	}
	if res.status == 403 || res.status == 401 {
		return core.Obj{"ok": false, "retry": false, "gone": true, "status": float64(res.status), "code": "reconnect", "msg": "Reconnect Strava: it no longer lets openGym upload."}
	}
	return core.Obj{"ok": false, "retry": false, "status": float64(res.status), "code": "http", "msg": "Strava refused the activity (" + strconv.Itoa(res.status) + ")."}
}
