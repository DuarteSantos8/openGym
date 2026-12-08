/* Strava (integrations/providers/strava.js, #478): off without its app's credentials, the OAuth
 * round trip, the activity a workout becomes, the token refresh, and what a refusal does. Ported
 * from api/test/strava.test.js: the provider cases only (the hub's state, outbox and store are
 * another unit). All against a pretend Strava, routed there by the transport.
 */
package strava

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"app/core"
)

type call struct {
	url    string
	method string
	form   url.Values
	auth   string
}

// recorder sends every request to the pretend Strava and keeps what was asked.
type recorder struct {
	host  string
	calls []call
}

func (rec *recorder) RoundTrip(req *http.Request) (*http.Response, error) {
	body, _ := io.ReadAll(req.Body)
	form, _ := url.ParseQuery(string(body))
	rec.calls = append(rec.calls, call{url: req.URL.String(), method: req.Method, form: form, auth: req.Header.Get("Authorization")})
	next := req.Clone(req.Context())
	next.URL = &url.URL{Scheme: "http", Host: rec.host, Path: req.URL.Path, RawQuery: req.URL.RawQuery}
	next.Host = rec.host
	next.Body = io.NopCloser(bytes.NewReader(body))
	next.ContentLength = int64(len(body))
	return http.DefaultTransport.RoundTrip(next)
}

// pretendStrava is the JS test's strava(): the token endpoint and the activity endpoint, with
// switches for refusals.
type pretendStrava struct {
	codes          map[string]string
	refresh        map[string]bool
	access         map[string]bool
	n              int
	activityStatus int
	activities     []url.Values
}

func newFake() *pretendStrava {
	return &pretendStrava{
		codes:          map[string]string{"good": "r1"},
		refresh:        map[string]bool{"r1": true},
		access:         map[string]bool{},
		activityStatus: 201,
	}
}

func (s *pretendStrava) handle(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	form, _ := url.ParseQuery(string(body))
	write := func(status int, data any) {
		b, _ := json.Marshal(data)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write(b)
	}
	fresh := func() float64 { return float64(time.Now().Unix() + 21600) }
	switch r.URL.Path {
	case "/oauth/token":
		if form.Get("client_id") != "4242" || form.Get("client_secret") != "shh" {
			write(401, core.Obj{"message": "Bad client"})
			return
		}
		switch form.Get("grant_type") {
		case "authorization_code":
			rt, ok := s.codes[form.Get("code")]
			if !ok {
				write(400, core.Obj{"message": "Bad code"})
				return
			}
			s.n++
			a := "a" + strconv.Itoa(s.n)
			s.access[a] = true
			write(200, core.Obj{"access_token": a, "refresh_token": rt, "expires_at": fresh(), "athlete": core.Obj{"id": float64(7), "firstname": "Ana", "lastname": "Lift"}})
			return
		case "refresh_token":
			if !s.refresh[form.Get("refresh_token")] {
				write(400, core.Obj{"message": "Bad refresh"})
				return
			}
			s.n++
			a := "a" + strconv.Itoa(s.n)
			s.access[a] = true
			write(200, core.Obj{"access_token": a, "refresh_token": form.Get("refresh_token"), "expires_at": fresh()})
			return
		}
	case "/api/v3/activities":
		tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !s.access[tok] {
			write(401, core.Obj{"message": "Authorization Error"})
			return
		}
		if s.activityStatus != 201 {
			write(s.activityStatus, core.Obj{})
			return
		}
		s.activities = append(s.activities, form)
		write(201, core.Obj{"id": float64(len(s.activities))})
		return
	}
	write(404, core.Obj{})
}

func testProvider(t *testing.T) (*Provider, *pretendStrava, *recorder) {
	t.Helper()
	fake := newFake()
	srv := httptest.NewServer(http.HandlerFunc(fake.handle))
	t.Cleanup(srv.Close)
	rec := &recorder{host: strings.TrimPrefix(srv.URL, "http://")}
	env := func(k string) string {
		switch k {
		case "STRAVA_CLIENT_ID":
			return "4242"
		case "STRAVA_CLIENT_SECRET":
			return " shh "
		}
		return ""
	}
	p := NewProvider(env, &http.Client{Transport: rec}, nil)
	return p, fake, rec
}

func TestConfiguredAndConnect(t *testing.T) {
	if NewProvider(func(string) string { return "" }, nil, nil).Configured() {
		t.Fatal("configured with no credentials")
	}
	if NewProvider(func(k string) string {
		if k == "STRAVA_CLIENT_ID" {
			return "1"
		}
		return ""
	}, nil, nil).Configured() {
		t.Fatal("configured without a secret")
	}
	p, _, _ := testProvider(t)
	if !p.Configured() {
		t.Fatal("not configured with both credentials")
	}
	if ID != "strava" || Kind != "oauth" || Category != "training" || Max != 1 {
		t.Fatal("provider contract changed")
	}
	_, err := p.Connect(core.Obj{})
	e, ok := err.(*Error)
	if !ok || e.Code != "oauth" || e.Status != 400 {
		t.Fatalf("connect: %v", err)
	}
}

func TestAuthorizeAndCallback(t *testing.T) {
	p, _, rec := testProvider(t)
	u, err := url.Parse(p.AuthorizeURL("st", "https://gym.example.com/api/integrations/oauth/callback"))
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme+"://"+u.Host+u.Path != AuthorizeURL {
		t.Fatalf("authorize url: %s", u)
	}
	if u.Query().Get("client_id") != "4242" || u.Query().Get("scope") != "activity:write" ||
		u.Query().Get("redirect_uri") != "https://gym.example.com/api/integrations/oauth/callback" ||
		u.Query().Get("state") != "st" {
		t.Fatalf("authorize params: %s", u.RawQuery)
	}
	out, err := p.Callback(core.Obj{"code": "good", "scope": "read,activity:write"})
	if err != nil {
		t.Fatal(err)
	}
	if core.Str(out, "label") != "Ana Lift" {
		t.Fatalf("label: %v", out["label"])
	}
	info := core.Sub(out, "info")
	if core.Str(info, "strength") != "off" || core.Str(info, "athlete") != "Ana Lift" || core.Str(info, "athleteId") != "7" {
		t.Fatalf("info: %v", info)
	}
	secrets := core.Sub(out, "secrets")
	if core.Str(secrets, "access") != "a1" || core.Str(secrets, "refresh") != "r1" {
		t.Fatalf("secrets: %v", secrets)
	}
	if core.Str(secrets, "expires") == "" {
		t.Fatal("no expiry stored")
	}
	if n := len(rec.calls); n != 1 || rec.calls[0].url != TokenURL {
		t.Fatalf("calls: %v", rec.calls)
	}
	if rec.calls[0].form.Get("grant_type") != "authorization_code" || rec.calls[0].form.Get("code") != "good" {
		t.Fatalf("token form: %v", rec.calls[0].form)
	}
}

func TestCallbackRefusals(t *testing.T) {
	p, _, _ := testProvider(t)
	cases := []struct {
		query  core.Obj
		status int
		code   string
	}{
		{core.Obj{"error": "access_denied"}, 400, "denied"},
		{core.Obj{"code": "good", "scope": "read"}, 400, "scope"},
		{core.Obj{"scope": "activity:write"}, 400, "code"},
		{core.Obj{"code": "bad", "scope": "activity:write"}, 502, "exchange"},
	}
	for _, c := range cases {
		_, err := p.Callback(c.query)
		e, ok := err.(*Error)
		if !ok || e.Status != c.status || e.Code != c.code {
			t.Fatalf("%v: got %v", c.query, err)
		}
	}
}

func TestSportOf(t *testing.T) {
	cases := []struct {
		name string
		want Sport
	}{
		{"Rowing machine", Sport{"Rowing", true}},
		{"Outdoor running", Sport{"Run", false}},
		{"Stationary bike", Sport{"Ride", true}},
		{"Treadmill run", Sport{"Run", true}},
		{"Morning walk", Sport{"Walk", false}},
		{"Mystery", Sport{"Workout", false}},
	}
	for _, c := range cases {
		if got := SportOf(c.name); got != c.want {
			t.Fatalf("%q: got %v", c.name, got)
		}
	}
}

const testDay = "2026-12-01"

func cardioWorkout() core.Obj {
	return core.Obj{
		"id": "w1", "name": "Morning run", "date": testDay, "startedAt": "2026-12-01T07:00:00Z",
		"durationMin": float64(35), "unit": "kg",
		"totals": core.Obj{"exercises": float64(1), "sets": float64(2), "reps": float64(0), "volume": float64(0)},
		"exercises": core.Arr{core.Obj{"id": "treadmill-run", "name": "Treadmill run", "sets": core.Arr{
			core.Obj{"minutes": float64(30), "speedKmh": float64(10), "incline": float64(1)},
			core.Obj{"minutes": float64(5), "speedKmh": float64(6)},
		}}},
		"records": core.Arr{},
	}
}

func liftingWorkout() core.Obj {
	return core.Obj{
		"id": "w2", "name": "Push", "date": testDay, "startedAt": "2026-12-01T09:00:00Z",
		"durationMin": float64(60), "unit": "kg",
		"totals": core.Obj{"exercises": float64(1), "sets": float64(2), "reps": float64(15), "volume": float64(900)},
		"exercises": core.Arr{core.Obj{"id": "0025", "name": "barbell bench press", "sets": core.Arr{
			core.Obj{"weight": float64(20), "reps": float64(10), "warmup": true},
			core.Obj{"weight": float64(60), "reps": float64(8)},
			core.Obj{"weight": float64(60), "reps": float64(7)},
		}}},
		"records": core.Arr{core.Obj{"id": "0025", "name": "barbell bench press"}},
	}
}

func TestActivityFor(t *testing.T) {
	run := ActivityFor(cardioWorkout(), false)
	if run == nil {
		t.Fatal("no activity for the run")
	}
	if run["sport_type"] != "Run" || run["trainer"] != float64(1) || run["elapsed_time"] != float64(35*60) ||
		run["distance"] != float64(5500) || run["name"] != "Morning run" {
		t.Fatalf("run: %v", run)
	}
	if got := core.Str(run, "description"); got != "Treadmill run: 30 min · 5 km · 1%, 5 min · 0.5 km\n\nLogged with openGym" {
		t.Fatalf("description: %q", got)
	}
	if ActivityFor(liftingWorkout(), false) != nil {
		t.Fatal("strength is off by default")
	}
	lift := ActivityFor(liftingWorkout(), true)
	if lift["sport_type"] != "WeightTraining" || lift["elapsed_time"] != float64(60*60) {
		t.Fatalf("lift: %v", lift)
	}
	wantLift := "barbell bench press: 60 kg × 8, 60 kg × 7\n\nVolume 900 kg, 2 sets\nPRs: barbell bench press\n\nLogged with openGym"
	if got := core.Str(lift, "description"); got != wantLift {
		t.Fatalf("lift description: %q", got)
	}
	if _, ok := lift["distance"]; ok {
		t.Fatal("a strength activity carries no distance")
	}
	if run["start_date_local"] != "2026-12-01T07:00:00Z" {
		t.Fatalf("start: %v", run["start_date_local"])
	}
}

func TestUpdate(t *testing.T) {
	p, _, _ := testProvider(t)
	patch := p.Update(core.Obj{"strength": true, "paused": true}, core.Obj{"info": core.Obj{"athlete": "Ana"}})
	info := core.Sub(patch, "info")
	if core.Str(info, "strength") != "on" || core.Str(info, "athlete") != "Ana" || patch["paused"] != true {
		t.Fatalf("patch: %v", patch)
	}
	if patch := p.Update(core.Obj{"strength": "yes"}, nil); len(patch) != 0 {
		t.Fatalf("only booleans count: %v", patch)
	}
}

// connected is a stored connection's secrets after the OAuth exchange.
func connected(t *testing.T, p *Provider, rec *recorder) (core.Obj, func(string) string, func(core.Obj)) {
	t.Helper()
	out, err := p.Callback(core.Obj{"code": "good", "scope": "activity:write"})
	if err != nil {
		t.Fatal(err)
	}
	secrets := core.Sub(out, "secrets")
	reveal := func(k string) string { return core.Str(secrets, k) }
	reseal := func(m core.Obj) {
		for k, v := range m {
			secrets[k] = v
		}
	}
	return secrets, reveal, reseal
}

func TestDeliverPostsTheActivity(t *testing.T) {
	p, fake, rec := testProvider(t)
	_, reveal, reseal := connected(t, p, rec)
	job := core.Obj{"ev": "workout.finished", "payload": core.Obj{"data": core.Obj{"workout": cardioWorkout()}}}
	res := p.Deliver(job, reveal, reseal, core.Obj{})
	if res["ok"] != true || res["status"] != float64(201) {
		t.Fatalf("deliver: %v", res)
	}
	if len(fake.activities) != 1 {
		t.Fatalf("activities: %v", fake.activities)
	}
	act := fake.activities[0]
	if act.Get("sport_type") != "Run" || act.Get("elapsed_time") != "2100" || act.Get("distance") != "5500" || act.Get("trainer") != "1" {
		t.Fatalf("activity form: %v", act)
	}
	if rec.calls[1].auth != "Bearer a1" {
		t.Fatalf("auth: %q", rec.calls[1].auth)
	}
	if rec.calls[1].method != http.MethodPost {
		t.Fatalf("method: %q", rec.calls[1].method)
	}
	// Strength off: nothing to upload, and no activity.
	job = core.Obj{"ev": "workout.finished", "payload": core.Obj{"data": core.Obj{"workout": liftingWorkout()}}}
	res = p.Deliver(job, reveal, reseal, core.Obj{})
	if res["ok"] != true || res["status"] != float64(0) || len(fake.activities) != 1 {
		t.Fatalf("strength off: %v", res)
	}
	// Strength on: Weight Training.
	res = p.Deliver(job, reveal, reseal, core.Obj{"strength": "on"})
	if res["ok"] != true || len(fake.activities) != 2 || fake.activities[1].Get("sport_type") != "WeightTraining" {
		t.Fatalf("strength on: %v", res)
	}
}

func TestDeliverRenewsAnExpiredOrRefusedToken(t *testing.T) {
	// Expired: the refresh happens before the upload.
	p, fake, rec := testProvider(t)
	secrets, reveal, reseal := connected(t, p, rec)
	secrets["expires"] = "1"
	job := core.Obj{"ev": "workout.finished", "payload": core.Obj{"data": core.Obj{"workout": cardioWorkout()}}}
	if res := p.Deliver(job, reveal, reseal, core.Obj{}); res["ok"] != true {
		t.Fatalf("expired: %v", res)
	}
	if len(fake.activities) != 1 {
		t.Fatalf("activities: %d", len(fake.activities))
	}
	refreshed := false
	for _, c := range rec.calls {
		if c.url == TokenURL && c.form.Get("grant_type") == "refresh_token" {
			refreshed = true
		}
	}
	if !refreshed || core.Str(secrets, "access") == "a1" {
		t.Fatal("the token was not renewed")
	}
	// Refused once (401): the refresh is used and the upload goes again.
	secrets["expires"] = "9999999999999"
	fake.access = map[string]bool{}
	if res := p.Deliver(job, reveal, reseal, core.Obj{}); res["ok"] != true {
		t.Fatalf("401 retry: %v", res)
	}
	if len(fake.activities) != 2 {
		t.Fatalf("activities after the retry: %d", len(fake.activities))
	}
}

func TestDeliverRefusals(t *testing.T) {
	job := core.Obj{"ev": "workout.finished", "payload": core.Obj{"data": core.Obj{"workout": cardioWorkout()}}}

	// A refresh Strava no longer takes asks for a reconnect.
	p, fake, rec := testProvider(t)
	secrets, reveal, reseal := connected(t, p, rec)
	secrets["expires"] = "1"
	fake.refresh["r1"] = false
	res := p.Deliver(job, reveal, reseal, core.Obj{})
	if res["gone"] != true || res["code"] != "reconnect" || !strings.Contains(core.Str(res, "msg"), "Reconnect Strava") || len(fake.activities) != 0 {
		t.Fatalf("refused refresh: %v", res)
	}

	// Rate limited: retry in 15 minutes.
	p, fake, rec = testProvider(t)
	_, reveal, reseal = connected(t, p, rec)
	fake.activityStatus = 429
	res = p.Deliver(job, reveal, reseal, core.Obj{})
	if res["retry"] != true || res["retryAfterMs"] != float64(15*60_000) || res["code"] != "rate" {
		t.Fatalf("429: %v", res)
	}

	// Forbidden: gone, reconnect.
	p, fake, rec = testProvider(t)
	_, reveal, reseal = connected(t, p, rec)
	fake.activityStatus = 403
	res = p.Deliver(job, reveal, reseal, core.Obj{})
	if res["gone"] != true || res["retry"] != false || res["code"] != "reconnect" {
		t.Fatalf("403: %v", res)
	}

	// Server error: retried.
	p, fake, rec = testProvider(t)
	_, reveal, reseal = connected(t, p, rec)
	fake.activityStatus = 500
	res = p.Deliver(job, reveal, reseal, core.Obj{})
	if res["retry"] != true || res["code"] != "http" || res["status"] != float64(500) {
		t.Fatalf("500: %v", res)
	}
}

func TestDeliverTestEventChecksTheSignIn(t *testing.T) {
	p, fake, rec := testProvider(t)
	_, reveal, reseal := connected(t, p, rec)
	res := p.Deliver(core.Obj{"ev": "test"}, reveal, reseal, core.Obj{})
	if res["ok"] != true || res["status"] != float64(200) || len(fake.activities) != 0 {
		t.Fatalf("test: %v", res)
	}
}
