package integrations

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/core"
	"app/tests"
)

// start builds the app over a data directory holding two profiles, so a real session cookie can be
// minted the way a device's is (the sign-in routes belong to another unit).
func start(t *testing.T, env map[string]string) (*laraveltest.Client, func(string) *laraveltest.Client, string) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("b", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	db := `{"users":[{"id":"u_a","name":"A","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u_b","name":"B","created":"2026-01-01T00:00:00.000Z"}],"creds":[],"subs":[],"invites":[]}`
	if err := os.WriteFile(filepath.Join(dir, "db.json"), []byte(db), 0o600); err != nil {
		t.Fatal(err)
	}
	vars := map[string]string{"DATA_DIR": dir}
	for k, v := range env {
		vars[k] = v
	}
	c := tests.NewWith(t, vars, Routes)
	return c, func(uid string) *laraveltest.Client {
		return c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
	}, dir
}

func obj(t *testing.T, res *webtest.Response) map[string]any {
	t.Helper()
	return res.JSON[map[string]any]()
}

// httptestServer is the receiver a webhook is pointed at: it keeps each body it gets.
func httptestServer(t *testing.T, got chan string) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got <- string(b)
		w.WriteHeader(200)
	}))
	t.Cleanup(srv.Close)
	return srv.URL + "/hook"
}

func TestOffByDefault(t *testing.T) {
	_, as, dir := start(t, nil)
	as("u_a").WithHeader("Cookie", "").Get("/api/integrations").AssertStatus(401).AssertJSON(map[string]any{"error": "not signed in"})
	list := obj(t, as("u_a").Get("/api/integrations").AssertOK())
	if len(list["providers"].([]any)) != 0 || len(list["connections"].([]any)) != 0 {
		t.Fatalf("list %v", list)
	}
	as("u_a").PostJSON("/api/integrations/connect", core.Obj{"provider": "webhook", "url": "https://hooks.example.com/x"}).
		AssertStatus(404).AssertJSON(map[string]any{"error": "integrations are off on this server", "code": "off"})
	if _, err := os.Stat(filepath.Join(dir, "integrations")); !os.IsNotExist(err) {
		t.Fatal("an instance that never turned integrations on wrote a file")
	}
}

func TestAWebhookThroughItsRoutes(t *testing.T) {
	got := make(chan string, 8)
	rx := httptestServer(t, got)
	_, as, _ := start(t, map[string]string{
		"INTEGRATIONS": "webhook", "INTEGRATIONS_ALLOW_LAN": "1", "ALLOWED_PRIVATE_IPS": "127.0.0.1",
	})
	a, b := as("u_a"), as("u_b")

	// Refused targets are the caller's to read.
	for _, url := range []string{"https://169.254.169.254/latest/meta-data", "http://[::1]/x", "http://8.8.8.8/x", "file:///etc/passwd"} {
		a.PostJSON("/api/integrations/connect", core.Obj{"provider": "webhook", "url": url}).AssertStatus(400)
	}

	made := obj(t, a.PostJSON("/api/integrations/connect", core.Obj{
		"provider": "webhook", "url": rx, "label": "Home Assistant", "events": []any{"workout.finished", "workout.pr"},
	}).AssertOK())
	conn := made["connection"].(map[string]any)
	id := conn["id"].(string)
	secret := made["reveal"].(map[string]any)["secret"].(string)
	if conn["label"] != "Home Assistant" {
		t.Fatalf("connection %v", conn)
	}
	list := a.Get("/api/integrations").AssertOK()
	if len(obj(t, list)["connections"].([]any)) != 1 || strings.Contains(list.Body, secret) {
		t.Fatalf("the secret is shown once, at connect: %s", list.Body)
	}
	if n := len(obj(t, b.Get("/api/integrations"))["connections"].([]any)); n != 0 {
		t.Fatalf("per profile: b has %d", n)
	}

	// "Send test event" goes straight to the receiver and is answered at once.
	tst := obj(t, a.PostJSON("/api/integrations/test", core.Obj{"id": id}).AssertOK())
	if tst["ok"] != true {
		t.Fatalf("test %v", tst)
	}
	if body := <-got; !strings.Contains(body, `"test":true`) {
		t.Fatalf("receiver got %s", body)
	}

	upd := obj(t, a.PostJSON("/api/integrations/update", core.Obj{"id": id, "events": []any{"weighin.logged"}, "label": "HA"}).AssertOK())
	if upd["connection"].(map[string]any)["label"] != "HA" ||
		len(upd["connection"].(map[string]any)["events"].([]any)) != 1 {
		t.Fatalf("update %v", upd)
	}
	lg := obj(t, a.Get("/api/integrations/log?id="+id).AssertOK())
	if lg["log"].([]any)[0].(map[string]any)["ev"] != "test" {
		t.Fatalf("log %v", lg)
	}

	b.PostJSON("/api/integrations/disconnect", core.Obj{"id": id}).AssertStatus(404).
		AssertJSON(map[string]any{"error": "no such connection", "code": "missing"})
	a.PostJSON("/api/integrations/disconnect", core.Obj{"id": id}).AssertOK()
	if n := len(obj(t, a.Get("/api/integrations"))["connections"].([]any)); n != 0 {
		t.Fatalf("connections after disconnect: %d", n)
	}
}

func TestEveryRouteNeedsAProfile(t *testing.T) {
	_, as, _ := start(t, map[string]string{"INTEGRATIONS": "webhook"})
	anon := as("u_a").WithHeader("Cookie", "")
	for _, p := range []string{"/api/integrations/update", "/api/integrations/disconnect", "/api/integrations/test", "/api/integrations/retry"} {
		anon.PostJSON(p, core.Obj{"id": "c_1"}).AssertStatus(401).AssertJSON(map[string]any{"error": "not signed in"})
	}
	anon.Get("/api/integrations/log?id=c_1").AssertStatus(401)
	// No the provider list yet either.
	d := obj(t, anon.Get("/api/integrations").AssertStatus(401))
	if d["error"] != "not signed in" {
		t.Fatalf("describe %v", d)
	}
}

// TestFormEncodeIsURLSearchParams keeps the OAuth redirects' query as the browser writes it.
func TestFormEncodeIsURLSearchParams(t *testing.T) {
	cases := map[string]string{
		"strava": "strava", "a b": "a+b", "TR-1_x.y*": "TR-1_x.y*",
		"é": "%C3%A9", "\n": "%0A", "!()'~": "%21%28%29%27%7E",
	}
	for in, want := range cases {
		if got := formEncode(in); got != want {
			t.Fatalf("formEncode(%q) = %q, want %q", in, got, want)
		}
	}
}

// TestARefusalIsTheCallersToRead is the guard the hub's errors answer through: the body has the
// code and the wait, and a wait is also the Retry-After header.
func TestARefusalIsTheCallersToRead(t *testing.T) {
	res := refusal(&Error{Status: 429, Code: "slow", Message: "slow down", RetryAfter: 30})
	if res.Status != 429 || res.Header.Get("Retry-After") != "30" {
		t.Fatalf("a wait: %d %v %s", res.Status, res.Header, res.Body)
	}
	var body map[string]any
	if err := json.Unmarshal(res.Body, &body); err != nil {
		t.Fatal(err)
	}
	if body["error"] != "slow down" || body["code"] != "slow" || body["retryAfter"] != 30.0 {
		t.Fatalf("body %v", body)
	}
	// A refusal without a code or a wait carries neither: no empty strings, no Retry-After: 0.
	res = refusal(&Error{Status: 400, Message: "no"})
	if _, ok := res.Header["Retry-After"]; ok || res.Header.Get("Retry-After") != "" {
		t.Fatalf("no wait, no header: %v", res.Header)
	}
	body = map[string]any{}
	if err := json.Unmarshal(res.Body, &body); err != nil {
		t.Fatal(err)
	}
	if _, ok := body["code"]; ok {
		t.Fatalf("no code, no key: %v", body)
	}
	if _, ok := body["retryAfter"]; ok {
		t.Fatalf("no wait, no key: %v", body)
	}
}
