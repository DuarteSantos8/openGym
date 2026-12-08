package integrations

import (
	"bytes"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"app/core"
	"app/strava"
)

type rigCall struct {
	url     string
	body    string
	headers map[string]string
}

type hubTestRig struct {
	t       *testing.T
	hub     *Hub
	dataDir string
	calls   []rigCall
	answer  func() (int, error)
	clock   float64
	env     func(string) string
	strava  *stravaFake
}

// nowOf is the integrations tests' NOW (2026-10-20T18:00:00Z).
func nowOf(t *testing.T) float64 { return msOf(t, "2026-10-20T18:00:00Z") }

func newHubRig(t *testing.T, env map[string]string) *hubTestRig {
	t.Helper()
	r := &hubTestRig{t: t, dataDir: t.TempDir(), clock: nowOf(t), answer: func() (int, error) { return 200, nil }}
	vars := map[string]string{"INTEGRATIONS": "webhook"}
	for k, v := range env {
		vars[k] = v
	}
	r.env = func(k string) string { return vars[k] }
	var err error
	r.hub, err = Create(Options{
		DataDir: r.dataDir, Secret: testSecret, Env: r.env,
		Now: func() float64 { return r.clock }, Transport: r.send,
	})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func (r *hubTestRig) send(rawURL, body string, headers map[string]string) (int, http.Header, error) {
	r.calls = append(r.calls, rigCall{url: rawURL, body: body, headers: headers})
	status, err := r.answer()
	if err != nil {
		return 0, nil, err
	}
	return status, http.Header{}, nil
}

func (r *hubTestRig) setAnswer(f func() (int, error)) { r.answer = f }
func (r *hubTestRig) tick(ms float64)                 { r.clock += ms }

func (r *hubTestRig) connect(uid, provider string, input core.Obj) (core.Obj, error) {
	var out core.Obj
	var err error
	core.Locked(func() { out, err = r.hub.Connect(uid, provider, input) })
	return out, err
}

func (r *hubTestRig) update(uid, id string, input core.Obj) (core.Obj, error) {
	var out core.Obj
	var err error
	core.Locked(func() { out, err = r.hub.Update(uid, id, input) })
	return out, err
}

func (r *hubTestRig) disconnect(uid, id string) (core.Obj, error) {
	var out core.Obj
	var err error
	core.Locked(func() { out, err = r.hub.Disconnect(uid, id) })
	return out, err
}

func (r *hubTestRig) test(uid, id, typ string) (core.Obj, error) {
	var out core.Obj
	var err error
	core.Locked(func() { out, err = r.hub.Test(uid, id, typ) })
	return out, err
}

func (r *hubTestRig) retry(uid, id string) (core.Obj, error) {
	var out core.Obj
	var err error
	core.Locked(func() { out, err = r.hub.Retry(uid, id) })
	return out, err
}

func (r *hubTestRig) logOf(uid, id string) core.Obj {
	var out core.Obj
	core.Locked(func() { out, _ = r.hub.Log(uid, id) })
	return out
}

func (r *hubTestRig) describe(uid string) core.Obj {
	var out core.Obj
	core.Locked(func() { out = r.hub.Describe(uid) })
	return out
}

func (r *hubTestRig) onStateWrite(uid string, prev, next, running core.Obj) int {
	var n int
	core.Locked(func() { n = r.hub.OnStateWrite(uid, prev, next, running) })
	return n
}

func (r *hubTestRig) run() { core.Locked(func() { r.hub.Outbox().Run() }) }

func (r *hubTestRig) removeUser(uid string) { core.Locked(func() { r.hub.RemoveUser(uid) }) }

func (r *hubTestRig) storeGet(uid, id string) core.Obj {
	var out core.Obj
	core.Locked(func() { out = r.hub.Store().Get(uid, id) })
	return out
}

func (r *hubTestRig) first(uid string) core.Obj {
	conns := core.Records(r.describe(uid)["connections"])
	if len(conns) == 0 {
		return nil
	}
	return conns[0]
}

func wantError(t *testing.T, err error, status int, code string) {
	t.Helper()
	e, ok := err.(*Error)
	if !ok {
		t.Fatalf("error %v, want status %d code %s", err, status, code)
	}
	if e.Status != status || (code != "" && e.Code != code) {
		t.Fatalf("error %v (%d/%s), want %d/%s", err, e.Status, e.Code, status, code)
	}
}

func TestIntegrationsEnvDecidesWhatExistsAndUnknownNamesAreIgnored(t *testing.T) {
	vars := map[string]string{"INTEGRATIONS": "webhook, strava ,WEBHOOK"}
	if got := EnableIDs(func(k string) string { return vars[k] }, []string{"webhook"}); !reflect.DeepEqual(got, []string{"webhook"}) {
		t.Fatalf("ids: %v", got)
	}
	dataDir := t.TempDir()
	off, err := Create(Options{DataDir: dataDir, Secret: testSecret, Env: func(string) string { return "" }})
	if err != nil {
		t.Fatal(err)
	}
	if off.PublicConfig() != nil {
		t.Error("off says nothing")
	}
	desc := off.Describe("u1")
	if !reflect.DeepEqual(desc["providers"], core.Arr{}) || !reflect.DeepEqual(desc["connections"], core.Arr{}) {
		t.Errorf("describe while off: %v", desc)
	}
	_, err = off.Connect("u1", "webhook", core.Obj{"url": "https://x.example.com/"})
	wantError(t, err, 404, "")
	if n := off.OnStateWrite("u1", core.Obj{}, core.Obj{"workouts": core.Arr{workout(t, nowOf(t), "a", 0)}}, nil); n != 0 {
		t.Errorf("onStateWrite while off: %d", n)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "integrations")); !os.IsNotExist(err) {
		t.Error("nothing on disk while off")
	}
}

func TestConnectDeliverFailRetryAndDisconnectEndToEnd(t *testing.T) {
	r := newHubRig(t, nil)
	_, err := r.connect("u1", "webhook", core.Obj{"url": "https://192.168.1.4/x"})
	wantError(t, err, 400, "url")
	_, err = r.connect("u1", "webhook", core.Obj{"url": "https://hooks.example.com/a", "events": core.Arr{"nope"}})
	wantError(t, err, 400, "events")
	made, err := r.connect("u1", "webhook", core.Obj{
		"url":    "https://hooks.example.com/api/webhook/opengym-1234567890",
		"events": core.Arr{"workout.finished", "weighin.logged"},
	})
	if err != nil {
		t.Fatal(err)
	}
	secret := core.Str(core.Sub(made, "reveal"), "secret")
	if !strings.HasPrefix(secret, "ogwh_") {
		t.Errorf("secret: %q", secret)
	}
	conn := core.Sub(made, "connection")
	id := core.Str(conn, "id")
	if core.Str(conn, "status") != "connected" {
		t.Errorf("status: %v", conn["status"])
	}
	if got := core.Str(core.Sub(conn, "info"), "url"); got != "https://hooks.example.com/api/webhook/…7890" {
		t.Errorf("masked url: %q", got)
	}
	// Nothing secret on disk in the clear, and the app never gets it back.
	disk, err := os.ReadFile(filepath.Join(r.dataDir, "integrations", "u-u1.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(disk), secret) || strings.Contains(string(disk), "opengym-1234567890") {
		t.Error("a secret is on disk in the clear")
	}
	described, _ := core.Marshal(r.describe("u1"))
	if strings.Contains(string(described), secret) {
		t.Error("describe leaks the secret")
	}

	// A finished workout (after the webhook was added) goes out once, signed.
	r.tick(60000)
	w := workout(t, nowOf(t), "w1", -1000, core.Obj{"end": nowOf(t) + 30000})
	// Settings → Modules: Integrations off pauses the hub, nothing is queued, nothing disconnected.
	if n := r.onStateWrite("u1", core.Obj{"workouts": core.Arr{}}, core.Obj{"workouts": core.Arr{w}, "modules": core.Obj{"integrations": false}}, nil); n != 0 {
		t.Errorf("integrations off: %d", n)
	}
	if n := r.onStateWrite("u1", core.Obj{"workouts": core.Arr{}}, core.Obj{"workouts": core.Arr{w}}, nil); n != 1 {
		t.Fatalf("queued: %d", n)
	}
	if n := r.onStateWrite("u1", core.Obj{"workouts": core.Arr{}}, core.Obj{"workouts": core.Arr{w}}, nil); n != 0 {
		t.Errorf("the same workout again: %d", n)
	}
	r.run()
	if len(r.calls) != 1 {
		t.Fatalf("calls: %d", len(r.calls))
	}
	c := r.calls[0]
	if c.url != "https://hooks.example.com/api/webhook/opengym-1234567890" {
		t.Errorf("url: %s", c.url)
	}
	if c.headers["X-OpenGym-Event"] != "workout.finished" {
		t.Errorf("event: %v", c.headers["X-OpenGym-Event"])
	}
	if !VerifySignature(secret, c.body, c.headers["X-OpenGym-Signature"]) {
		t.Error("signature")
	}
	var body core.Obj
	if err := core.Unmarshal([]byte(c.body), &body); err != nil {
		t.Fatal(err)
	}
	if core.Num(body, "version") != 1 || core.Str(body, "type") != "workout.finished" {
		t.Errorf("body: %v", body)
	}
	if core.Str(body, "id") != c.headers["X-OpenGym-Delivery"] {
		t.Error("the delivery id")
	}
	if got := core.Str(core.Sub(core.Sub(body, "data"), "workout"), "id"); got != "w1" {
		t.Errorf("workout id: %q", got)
	}

	// Not subscribed to records: a PR workout is one delivery, not two.
	r.onStateWrite("u1", core.Obj{"workouts": core.Arr{w}},
		core.Obj{"workouts": core.Arr{w, workout(t, nowOf(t), "w2", -2000, core.Obj{"end": nowOf(t) + 40000, "prs": core.Arr{"0025"}})}}, nil)
	r.run()
	events := []string{}
	for _, x := range r.calls {
		events = append(events, x.headers["X-OpenGym-Event"])
	}
	if !reflect.DeepEqual(events, []string{"workout.finished", "workout.finished"}) {
		t.Errorf("events: %v", events)
	}

	// The receiver goes down: logged, retried, and the card says so once it gives up.
	r.setAnswer(func() (int, error) { return 503, nil })
	r.onStateWrite("u1", core.Obj{}, core.Obj{"bodyweight": core.Arr{core.Obj{"d": "2026-10-20", "w": 80.2, "t": nowOf(t) + 50000}}}, nil)
	for i := 0; i < 8; i++ {
		r.run()
		r.tick(7 * 3600_000)
	}
	v := r.first("u1")
	if core.Str(v, "status") != "attention" {
		t.Errorf("status: %v", v["status"])
	}
	if msg := core.Str(core.Sub(v, "lastError"), "msg"); !strings.Contains(msg, "503") {
		t.Errorf("lastError: %q", msg)
	}
	if core.Num(v, "failed") != 1 {
		t.Errorf("failed: %v", v["failed"])
	}
	log := r.logOf("u1", id)
	logs := core.Records(log["log"])
	if len(logs) == 0 || logs[0]["ok"] != false {
		t.Errorf("newest first: %v", logs)
	}
	if len(logs) < 8 {
		t.Errorf("log lines: %d", len(logs))
	}

	// Fixed: Retry sends the failed one and clears the warning.
	r.setAnswer(func() (int, error) { return 200, nil })
	back, err := r.retry("u1", id)
	if err != nil {
		t.Fatal(err)
	}
	if core.Num(back, "requeued") != 1 {
		t.Errorf("requeued: %v", back["requeued"])
	}
	backConn := core.Sub(back, "connection")
	if core.Str(backConn, "status") != "connected" || core.Num(backConn, "failed") != 0 {
		t.Errorf("after retry: %v", backConn)
	}

	// Test event: straight through, marked as a test.
	tst, err := r.test("u1", id, "weighin.logged")
	if err != nil {
		t.Fatal(err)
	}
	if !core.Truthy(tst["ok"]) {
		t.Errorf("test: %v", tst)
	}
	var lastBody core.Obj
	_ = core.Unmarshal([]byte(r.calls[len(r.calls)-1].body), &lastBody)
	if lastBody["test"] != true {
		t.Errorf("a test is marked: %v", lastBody)
	}

	// Another profile cannot see or touch it.
	if conns := core.Records(r.describe("u2")["connections"]); len(conns) != 0 {
		t.Errorf("u2 sees: %v", conns)
	}
	_, err = r.disconnect("u2", id)
	wantError(t, err, 404, "")

	// 410: the receiver says it is gone, so it is paused and nothing more is queued for it.
	r.setAnswer(func() (int, error) { return 410, nil })
	if _, err := r.test("u1", id, ""); err != nil {
		t.Fatal(err)
	}
	v = r.first("u1")
	if v["paused"] != true {
		t.Errorf("paused: %v", v["paused"])
	}
	if n := r.onStateWrite("u1", core.Obj{}, core.Obj{"workouts": core.Arr{workout(t, nowOf(t), "w9", -5000, core.Obj{"end": nowOf(t) + 99*3600_000})}}, nil); n != 0 {
		t.Errorf("after 410: %d", n)
	}

	if _, err := r.disconnect("u1", id); err != nil {
		t.Fatal(err)
	}
	if conns := core.Records(r.describe("u1")["connections"]); len(conns) != 0 {
		t.Errorf("after disconnect: %v", conns)
	}
	r.hub.Stop()
}

func TestWorkoutStartedGoesOutOncePerSession(t *testing.T) {
	r := newHubRig(t, nil)
	asked, err := r.connect("u1", "webhook", core.Obj{"url": "https://hooks.example.com/started", "events": core.Arr{"workout.started"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.connect("u1", "webhook", core.Obj{"url": "https://hooks.example.com/finished-only", "events": core.Arr{"workout.finished"}}); err != nil {
		t.Fatal(err)
	}
	r.tick(60000)
	running := core.Obj{"id": "live9", "name": "Legs", "start": nowOf(t) + 30000, "entries": core.Arr{}}
	if n := r.onStateWrite("u1", core.Obj{}, core.Obj{"workouts": core.Arr{}}, running); n != 1 {
		t.Fatalf("only the webhook that asked: %d", n)
	}
	if n := r.onStateWrite("u1", core.Obj{}, core.Obj{"workouts": core.Arr{}}, running); n != 0 {
		t.Errorf("the next set's push: %d", n)
	}
	if n := r.onStateWrite("u1", core.Obj{}, core.Obj{"workouts": core.Arr{}}, nil); n != 0 {
		t.Errorf("no session: %d", n)
	}
	r.run()
	if len(r.calls) != 1 {
		t.Fatalf("calls: %d", len(r.calls))
	}
	if r.calls[0].url != "https://hooks.example.com/started" || r.calls[0].headers["X-OpenGym-Event"] != "workout.started" {
		t.Errorf("call: %+v", r.calls[0])
	}
	var body core.Obj
	_ = core.Unmarshal([]byte(r.calls[0].body), &body)
	if got := core.Str(core.Sub(core.Sub(body, "data"), "workout"), "id"); got != "live9" {
		t.Errorf("workout id: %q", got)
	}
	tst, err := r.test("u1", core.Str(core.Sub(asked, "connection"), "id"), "workout.started")
	if err != nil {
		t.Fatal(err)
	}
	if !core.Truthy(tst["ok"]) {
		t.Errorf("test: %v", tst)
	}
	_ = core.Unmarshal([]byte(r.calls[len(r.calls)-1].body), &body)
	if got := core.Str(core.Sub(core.Sub(body, "data"), "workout"), "name"); got != "Test workout" {
		t.Errorf("test workout: %q", got)
	}
	r.hub.Stop()
}

func TestAtMostTenWebhooksAProfileAndQuickTapsAreSlowedDown(t *testing.T) {
	r := newHubRig(t, nil)
	for i := 0; i < 10; i++ {
		if _, err := r.connect("u1", "webhook", core.Obj{"url": "https://h" + strconv.Itoa(i) + ".example.com/x"}); err != nil {
			t.Fatal(err)
		}
	}
	_, err := r.connect("u1", "webhook", core.Obj{"url": "https://h11.example.com/x"})
	wantError(t, err, 409, "")
	for i := 0; i < 9; i++ {
		_, _ = r.connect("u3", "webhook", core.Obj{"url": "https://k" + strconv.Itoa(i) + ".example.com/x"})
	}
	id := core.Str(r.first("u3"), "id")
	limited := false
	for i := 0; i < 30 && !limited; i++ {
		_, err := r.update("u3", id, core.Obj{"label": "n" + strconv.Itoa(i)})
		if e, ok := err.(*Error); ok && e.Status == 429 {
			limited = true
		}
	}
	if !limited {
		t.Error("quick taps are slowed down")
	}
	r.hub.Stop()
}

func TestAConnectionWhoseSecretsNoLongerOpenSaysSo(t *testing.T) {
	r := newHubRig(t, nil)
	made, err := r.connect("u1", "webhook", core.Obj{"url": "https://hooks.example.com/x"})
	if err != nil {
		t.Fatal(err)
	}
	id := core.Str(core.Sub(made, "connection"), "id")
	// The server secret changed (./data/secret replaced): the same files, another key.
	other, err := Create(Options{DataDir: r.dataDir, Secret: strings.Repeat("d", 64), Env: r.env, Transport: r.send})
	if err != nil {
		t.Fatal(err)
	}
	var v core.Obj
	core.Locked(func() {
		for _, c := range core.Records(other.Describe("u1")["connections"]) {
			if core.Str(c, "id") == id {
				v = c
			}
		}
	})
	if core.Str(v, "status") != "attention" {
		t.Errorf("status: %v", v["status"])
	}
	if code := core.Str(core.Sub(v, "lastError"), "code"); code != "sealed" {
		t.Errorf("lastError: %v", v["lastError"])
	}
}

func TestDeletingAProfileTakesItsConnectionsAndItsQueue(t *testing.T) {
	r := newHubRig(t, nil)
	if _, err := r.connect("u1", "webhook", core.Obj{"url": "https://hooks.example.com/x"}); err != nil {
		t.Fatal(err)
	}
	r.tick(1000)
	r.onStateWrite("u1", core.Obj{}, core.Obj{"workouts": core.Arr{workout(t, nowOf(t), "w1", -1000, core.Obj{"end": nowOf(t) + 5000})}}, nil)
	r.removeUser("u1")
	if conns := core.Records(r.describe("u1")["connections"]); len(conns) != 0 {
		t.Errorf("connections: %v", conns)
	}
	var jobs int
	core.Locked(func() { jobs = len(core.Records(r.hub.Outbox().Snapshot()["jobs"])) })
	if jobs != 0 {
		t.Errorf("jobs: %d", jobs)
	}
}

/* ---------- Strava through the hub (api/test/strava.test.js) ---------- */

type stravaCall struct {
	url  string
	form url.Values
	auth string
}

type stravaFake struct {
	calls          []stravaCall
	activities     []url.Values
	codes          map[string]string
	refresh        map[string]bool
	access         map[string]bool
	n              int
	activityStatus int
	now            func() float64
}

func newStravaFake(now func() float64) *stravaFake {
	return &stravaFake{
		codes: map[string]string{"good": "r1"}, refresh: map[string]bool{"r1": true},
		access: map[string]bool{}, activityStatus: 201, now: now,
	}
}

func (s *stravaFake) RoundTrip(req *http.Request) (*http.Response, error) {
	body, _ := io.ReadAll(req.Body)
	form, _ := url.ParseQuery(string(body))
	s.calls = append(s.calls, stravaCall{url: req.URL.String(), form: form, auth: req.Header.Get("Authorization")})
	reply := func(status int, data core.Obj) (*http.Response, error) {
		raw, _ := core.Marshal(data)
		return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(raw))}, nil
	}
	switch req.URL.String() {
	case strava.TokenURL:
		if form.Get("client_id") != "4242" || form.Get("client_secret") != "shh" {
			return reply(401, core.Obj{"message": "Bad client"})
		}
		if form.Get("grant_type") == "authorization_code" {
			if _, ok := s.codes[form.Get("code")]; !ok {
				return reply(400, core.Obj{"message": "Bad code"})
			}
			s.n++
			a := "a" + strconv.Itoa(s.n)
			s.access[a] = true
			return reply(200, core.Obj{
				"access_token": a, "refresh_token": s.codes[form.Get("code")],
				"expires_at": float64(int64(s.now()/1000) + 21600),
				"athlete":    core.Obj{"id": 7.0, "firstname": "Ana", "lastname": "Lift"},
			})
		}
		if form.Get("grant_type") == "refresh_token" {
			if !s.refresh[form.Get("refresh_token")] {
				return reply(400, core.Obj{"message": "Bad refresh"})
			}
			s.n++
			a := "a" + strconv.Itoa(s.n)
			s.access[a] = true
			return reply(200, core.Obj{
				"access_token": a, "refresh_token": form.Get("refresh_token"),
				"expires_at": float64(int64(s.now()/1000) + 21600),
			})
		}
	case strava.ActivityURL:
		tok := strings.TrimPrefix(req.Header.Get("Authorization"), "Bearer ")
		if !s.access[tok] {
			return reply(401, core.Obj{"message": "Authorization Error"})
		}
		if s.activityStatus != 201 {
			return reply(s.activityStatus, core.Obj{})
		}
		s.activities = append(s.activities, form)
		return reply(201, core.Obj{"id": float64(len(s.activities))})
	}
	return reply(404, core.Obj{})
}

func newStravaRig(t *testing.T, env map[string]string) *hubTestRig {
	t.Helper()
	r := &hubTestRig{t: t, dataDir: t.TempDir(), clock: nowOf(t), answer: func() (int, error) { return 200, nil }}
	vars := map[string]string{
		"INTEGRATIONS": "strava", "STRAVA_CLIENT_ID": "4242", "STRAVA_CLIENT_SECRET": "shh",
	}
	for k, v := range env {
		vars[k] = v
	}
	r.env = func(k string) string { return vars[k] }
	r.strava = newStravaFake(func() float64 { return r.clock })
	provider := strava.NewProvider(r.env, &http.Client{Transport: r.strava}, func() int64 { return int64(r.clock) })
	var err error
	r.hub, err = Create(Options{
		DataDir: r.dataDir, Secret: testSecret, Env: r.env,
		Now: func() float64 { return r.clock }, Strava: provider,
	})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func (r *hubTestRig) start(uid, provider string) string {
	var u string
	var err error
	core.Locked(func() {
		u, err = r.hub.OAuthStart(uid, provider, "https://gym.example.com/api/integrations/oauth/callback")
	})
	if err != nil {
		r.t.Fatal(err)
	}
	return u
}

func (r *hubTestRig) finish(query core.Obj, sessionUID string) (core.Obj, error) {
	var out core.Obj
	var err error
	core.Locked(func() { out, err = r.hub.OAuthFinish(query, sessionUID) })
	return out, err
}

func stateOf(t *testing.T, raw string) string {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return u.Query().Get("state")
}

func (r *hubTestRig) stravaConnect(uid string) core.Obj {
	state := stateOf(r.t, r.start(uid, "strava"))
	out, err := r.finish(core.Obj{"state": state, "code": "good", "scope": "read,activity:write"}, uid)
	if err != nil {
		r.t.Fatal(err)
	}
	return out
}

// The cardio and lifting workouts of api/test/strava.test.js, "finished after connecting".
func stravaDocs(t *testing.T, now float64) (core.Obj, core.Obj, core.Obj) {
	t.Helper()
	day := strings.Split(core.ISO(now), "T")[0]
	cardio := core.Obj{
		"id": "w1", "d": day, "name": "Morning run", "start": now + 25*60000, "end": now + 60*60000,
		"entries": core.Arr{core.Obj{"id": "treadmill-run", "sets": core.Arr{
			core.Obj{"min": 30.0, "speed": 10.0, "incline": 1.0, "done": true},
			core.Obj{"min": 5.0, "speed": 6.0, "done": true},
		}}},
	}
	lifting := core.Obj{
		"id": "w2", "d": day, "name": "Push", "start": now + 10*60000, "end": now + 70*60000,
		"entries": core.Arr{core.Obj{"id": "0025", "sets": core.Arr{
			core.Obj{"w": 20.0, "r": 10.0, "phase": "warmup", "done": true},
			core.Obj{"w": 60.0, "r": 8.0, "done": true},
			core.Obj{"w": 60.0, "r": 7.0, "done": true},
		}}},
		"prs": core.Arr{"0025"},
	}
	doc := core.Obj{"unit": "kg", "customEx": core.Arr{core.Obj{"id": "treadmill-run", "name": "Treadmill run"}}, "workouts": core.Arr{}}
	return cardio, lifting, doc
}

func TestStravaIsOffWithoutTheAppsCredentialsOrWithoutStravaInIntegrations(t *testing.T) {
	for _, env := range []map[string]string{
		{"INTEGRATIONS": "strava"},
		{"STRAVA_CLIENT_ID": "1", "STRAVA_CLIENT_SECRET": "2"},
	} {
		vars := env
		h, err := Create(Options{DataDir: t.TempDir(), Secret: testSecret, Env: func(k string) string { return vars[k] }})
		if err != nil {
			t.Fatal(err)
		}
		if h.Active() {
			t.Errorf("%v: active", env)
		}
	}
	r := newStravaRig(t, nil)
	if got := r.hub.PublicConfig(); !reflect.DeepEqual(got, core.Obj{"providers": core.Arr{"strava"}}) {
		t.Errorf("public config: %v", got)
	}
	if kind := core.Str(core.Records(r.describe("u1")["providers"])[0], "kind"); kind != "oauth" {
		t.Errorf("kind: %q", kind)
	}
	_, err := r.connect("u1", "strava", core.Obj{})
	wantError(t, err, 400, "oauth")
}

func TestTheStravaSignIn(t *testing.T) {
	r := newStravaRig(t, nil)
	raw := r.start("u1", "strava")
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme+"://"+u.Host+u.Path != strava.AuthorizeURL {
		t.Errorf("authorize url: %s", raw)
	}
	q := u.Query()
	if q.Get("client_id") != "4242" || q.Get("scope") != "activity:write" ||
		q.Get("redirect_uri") != "https://gym.example.com/api/integrations/oauth/callback" {
		t.Errorf("params: %s", u.RawQuery)
	}
	out, err := r.finish(core.Obj{"state": q.Get("state"), "code": "good", "scope": "read,activity:write"}, "u1")
	if err != nil {
		t.Fatal(err)
	}
	if core.Str(out, "uid") != "u1" {
		t.Errorf("uid: %v", out["uid"])
	}
	conn := core.Sub(out, "connection")
	if core.Str(conn, "label") != "Ana Lift" || core.Str(core.Sub(conn, "info"), "strength") != "off" {
		t.Errorf("connection: %v", conn)
	}
	rec := r.storeGet("u1", core.Str(conn, "id"))
	access := core.Str(core.Sub(rec, "secrets"), "access")
	if !strings.HasPrefix(access, "v1.") {
		t.Errorf("sealed: %q", access)
	}
	tokens := 0
	for _, c := range r.strava.calls {
		if c.url == strava.TokenURL {
			tokens++
		}
	}
	if tokens != 1 {
		t.Errorf("token calls: %d", tokens)
	}
}

func TestTheStateIsBoundToItsProfileItsTenMinutesAndOneUse(t *testing.T) {
	r := newStravaRig(t, nil)
	cb := "https://gym.example.com/api/integrations/oauth/callback"
	state := stateOf(t, r.start("u1", "strava"))
	_, err := r.finish(core.Obj{"state": state, "code": "good", "scope": "activity:write"}, "u2")
	wantError(t, err, 403, "")
	_, err = r.finish(core.Obj{"state": state[:len(state)-2] + "xx", "code": "good", "scope": "activity:write"}, "u1")
	wantError(t, err, 400, "state")
	ok, err := r.finish(core.Obj{"state": state, "code": "good", "scope": "activity:write"}, "") // no cookie: the state names the profile
	if err != nil || core.Str(ok, "uid") != "u1" {
		t.Fatalf("no cookie: %v %v", ok, err)
	}
	_, err = r.finish(core.Obj{"state": state, "code": "good", "scope": "activity:write"}, "u1")
	if e, is := err.(*Error); !is || e.Status != 400 || !strings.Contains(e.Message, "used") {
		t.Fatalf("once: %v", err)
	}
	late := stateOf(t, r.start("u1", "strava"))
	r.clock += OAUTH_STATE_MS + 1
	_, err = r.finish(core.Obj{"state": late, "code": "good", "scope": "activity:write"}, "u1")
	wantError(t, err, 400, "state")
	noScope := stateOf(t, r.start("u1", "strava"))
	_, err = r.finish(core.Obj{"state": noScope, "code": "good", "scope": "read"}, "u1")
	wantError(t, err, 400, "scope")
	denied := stateOf(t, r.start("u1", "strava"))
	_, err = r.finish(core.Obj{"state": denied, "error": "access_denied"}, "u1")
	wantError(t, err, 400, "denied")
	_ = cb
	// A second sign-in replaces the first.
	r.stravaConnect("u1")
	if conns := core.Records(r.describe("u1")["connections"]); len(conns) != 1 {
		t.Errorf("connections: %d", len(conns))
	}
}

func TestAFinishedWorkoutGoesUpOnceAndStrengthFollowsTheSwitch(t *testing.T) {
	r := newStravaRig(t, nil)
	out := r.stravaConnect("u1")
	cardio, lifting, doc := stravaDocs(t, nowOf(t))
	connID := core.Str(core.Sub(out, "connection"), "id")
	prev := core.Obj{"workouts": core.Arr{}}
	next := merge(core.Obj{}, doc, core.Obj{"workouts": core.Arr{cardio, lifting}})
	if n := r.onStateWrite("u1", prev, next, nil); n != 2 {
		t.Fatalf("queued: %d", n)
	}
	r.run()
	if len(r.strava.activities) != 1 {
		t.Fatalf("activities: %d", len(r.strava.activities))
	}
	if got := r.strava.activities[0].Get("sport_type"); got != "Run" {
		t.Errorf("sport: %q", got)
	}
	// The same document again: nothing new.
	if n := r.onStateWrite("u1", next, next, nil); n != 0 {
		t.Errorf("again: %d", n)
	}
	if _, err := r.update("u1", connID, core.Obj{"strength": true}); err != nil {
		t.Fatal(err)
	}
	third := merge(core.Obj{}, lifting, core.Obj{"id": "w3"})
	r.onStateWrite("u1", next, merge(core.Obj{}, doc, core.Obj{"workouts": core.Arr{cardio, lifting, third}}), nil)
	// The access token is refused once: the refresh is used and the upload goes again.
	r.strava.access = map[string]bool{}
	r.run()
	if len(r.strava.activities) != 2 {
		t.Fatalf("activities: %d", len(r.strava.activities))
	}
	if got := r.strava.activities[1].Get("sport_type"); got != "WeightTraining" {
		t.Errorf("sport: %q", got)
	}
	refreshed := false
	for _, c := range r.strava.calls {
		if c.url == strava.TokenURL && c.form.Get("grant_type") == "refresh_token" {
			refreshed = true
		}
	}
	if !refreshed {
		t.Error("the token was refreshed")
	}
}

func TestARefreshStravaNoLongerTakesAsksForAReconnectAndPauses(t *testing.T) {
	r := newStravaRig(t, nil)
	out := r.stravaConnect("u1")
	cardio, _, doc := stravaDocs(t, nowOf(t))
	r.strava.access = map[string]bool{}
	r.strava.refresh["r1"] = false
	r.onStateWrite("u1", core.Obj{"workouts": core.Arr{}}, merge(core.Obj{}, doc, core.Obj{"workouts": core.Arr{cardio}}), nil)
	r.run()
	c := r.first("u1")
	if core.Str(c, "status") != "attention" || c["paused"] != true {
		t.Errorf("connection: %v", c)
	}
	if msg := core.Str(core.Sub(c, "lastError"), "msg"); !strings.Contains(msg, "Reconnect Strava") {
		t.Errorf("lastError: %q", msg)
	}
	if len(r.strava.activities) != 0 {
		t.Errorf("activities: %d", len(r.strava.activities))
	}
	// Disconnect forgets it here and never calls Strava's deauthorize.
	before := len(r.strava.calls)
	if _, err := r.disconnect("u1", core.Str(core.Sub(out, "connection"), "id")); err != nil {
		t.Fatal(err)
	}
	if len(r.strava.calls) != before {
		t.Error("disconnect called Strava")
	}
	if conns := core.Records(r.describe("u1")["connections"]); len(conns) != 0 {
		t.Errorf("connections: %v", conns)
	}
}

func TestSendTestChecksTheSignInWithoutPostingAnActivity(t *testing.T) {
	r := newStravaRig(t, nil)
	out := r.stravaConnect("u1")
	res, err := r.test("u1", core.Str(core.Sub(out, "connection"), "id"), "")
	if err != nil {
		t.Fatal(err)
	}
	if !core.Truthy(res["ok"]) {
		t.Errorf("test: %v", res)
	}
	if len(r.strava.activities) != 0 {
		t.Errorf("activities: %d", len(r.strava.activities))
	}
}
