/*
The push routes, ported from api/test/server-push-status.test.js, server-push-size.test.js,
server-push-filter.test.js, server-push-allowed-private.test.js and the throttle and validation
cases of the same files. Sessions come from core.MakeSession, because the routes that would sign a
browser in belong to another unit.
*/
package push_test

import (
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/core"
	"app/push"
	"app/tests"
)

type harness struct {
	t   *testing.T
	app *laraveltest.Client
	dir string
}

// boot builds the app on a data directory of its own, with db.json seeded when db is not nil, and
// the reminder tick parked (a clock-driven tick could fire in the middle of a route test).
func boot(t *testing.T, env map[string]string, db core.Obj) *harness {
	t.Helper()
	return bootIn(t, t.TempDir(), env, db)
}

func bootIn(t *testing.T, dir string, env map[string]string, db core.Obj) *harness {
	t.Helper()
	e := map[string]string{"DATA_DIR": dir, "REMINDER_TICK_MS": "600000"}
	for k, v := range env {
		e[k] = v
	}
	if db != nil {
		text, err := core.Marshal(db)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "db.json"), text, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return &harness{t, tests.NewWith(t, e, push.Routes), dir}
}

// as is a client signed in as uid, adding the account to db.json the first time.
func (h *harness) as(uid string) *laraveltest.Client {
	h.t.Helper()
	if core.UserByID(uid) == nil {
		core.Append("users", core.Obj{"id": uid, "name": uid, "created": core.ISO(core.NowMs())})
	}
	return h.app.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
}

func json(t *testing.T, res *webtest.Response, status int) map[string]any {
	t.Helper()
	if res.Status != status {
		t.Fatalf("status %d, want %d: %s", res.Status, status, res.Body)
	}
	return res.JSON[map[string]any]()
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: got %#v, want %#v", what, got, want)
	}
}

// onDisk is db.json as a later process reads it, not the copy held in memory.
func onDisk(t *testing.T, dir string) core.Obj {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, "db.json"))
	if err != nil {
		t.Fatal(err)
	}
	var db core.Obj
	if err := core.Unmarshal(raw, &db); err != nil {
		t.Fatalf("db.json: %v", err)
	}
	return db
}

func subsOnDisk(t *testing.T, dir string) []core.Obj { return core.Records(onDisk(t, dir)["subs"]) }

func subscribe(c *laraveltest.Client, endpoint string, keys core.Obj, device any) *webtest.Response {
	sub := core.Obj{"endpoint": endpoint, "keys": keys}
	body := core.Obj{"subscription": sub}
	if device != nil {
		body["deviceId"] = device
	}
	return c.PostJSON("/api/push/subscribe", body)
}

func keys(p, a string) core.Obj { return core.Obj{"p256dh": p, "auth": a} }

func TestPublicKeyReadsAnExistingVapidFile(t *testing.T) {
	// A pair a web-push instance wrote: base64url, publicKey/privateKey, no padding. An existing
	// ./data keeps its pair, so subscriptions made against it keep working.
	pub := "BOrEUlpRk7I1dOgO0q2wS8GxFHmHYGaWl0CZrGkC0MxDk7kQ7b8xGx7Zf3bKv1V1uJv0g9m6r1mH9oQ6lY0n2Q"
	priv := "kJ3n3Gm3Q0oR8f1T2uV4wX5yZ6aB7cD8eF9gH0iJ1kL"
	dir := t.TempDir()
	text, _ := core.Marshal(core.Obj{"publicKey": pub, "privateKey": priv})
	if err := os.WriteFile(filepath.Join(dir, "vapid.json"), text, 0o600); err != nil {
		t.Fatal(err)
	}
	h := bootIn(t, dir, nil, nil)
	is(t, "public key", json(t, h.app.Get("/api/push/public-key"), 200)["key"], pub)
}

func TestVapidFileIsCreated(t *testing.T) {
	h := boot(t, nil, nil)
	got := json(t, h.app.Get("/api/push/public-key"), 200)
	key, _ := got["key"].(string)
	if len(key) < 80 {
		t.Fatalf("public key %q: not a P-256 point in base64url", key)
	}
	raw, err := os.ReadFile(filepath.Join(h.dir, "vapid.json"))
	if err != nil {
		t.Fatalf("vapid.json: %v", err)
	}
	var v core.Obj
	if err := core.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	is(t, "file's public key", v["publicKey"], key)
	if p, _ := v["privateKey"].(string); len(p) != 43 {
		t.Fatalf("private key %q: want 43 base64url characters", p)
	}
}

func TestSubscribeIsAnUpsert(t *testing.T) {
	h := boot(t, nil, nil)
	c := h.as("u_test_1")
	ep := "https://push.example/one"

	is(t, "before", json(t, c.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": false})
	is(t, "subscribe", json(t, subscribe(c, ep, keys("p", "a"), "dev_aaaaaaaa"), 200), map[string]any{"ok": true})
	is(t, "status", json(t, c.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": true, "deviceId": "dev_aaaaaaaa"})
	is(t, "another account", json(t, h.as("u_test_2").Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": false})
	first := subsOnDisk(t, h.dir)[0]
	is(t, "device id stored", first["deviceId"], "dev_aaaaaaaa")

	is(t, "re-send", json(t, subscribe(c, ep, keys("p2", "a2"), "dev_bbbbbbbb"), 200), map[string]any{"ok": true})
	subs := subsOnDisk(t, h.dir)
	is(t, "one row", len(subs), 1)
	is(t, "created survives", subs[0]["created"], first["created"])
	is(t, "device id replaced", subs[0]["deviceId"], "dev_bbbbbbbb")
	is(t, "keys replaced", subs[0]["keys"], map[string]any{"p256dh": "p2", "auth": "a2"})

	// a device id that is not a short token is dropped, not stored
	is(t, "other endpoint", json(t, subscribe(c, "https://push.example/two", keys("p", "a"), map[string]any{"evil": true}), 200),
		map[string]any{"ok": true})
	for _, s := range subsOnDisk(t, h.dir) {
		if strings.HasSuffix(core.Str(s, "endpoint"), "/two") {
			if _, has := s["deviceId"]; has {
				t.Fatal("an unusable device id was stored")
			}
		}
	}

	if res := h.app.Get("/api/push/status?endpoint=x"); res.Status != 401 {
		t.Fatalf("signed out status: %d", res.Status)
	}
}

func TestLegacyRowWithoutDeviceID(t *testing.T) {
	ep := "https://push.example/legacy"
	browserKeys := keys("p-legacy", "a-legacy")
	created := "2025-01-01T00:00:00.000Z"
	h := boot(t, nil, core.Obj{
		"users":   core.Arr{},
		"creds":   core.Arr{},
		"invites": core.Arr{},
		"subs":    core.Arr{core.Obj{"userId": "u_test_1", "endpoint": ep, "keys": browserKeys, "created": created}},
	})
	c := h.as("u_test_1")
	is(t, "status", json(t, c.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": true, "deviceId": nil})
	is(t, "another account", json(t, h.as("u_test_2").Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": false})

	is(t, "re-send", json(t, subscribe(c, ep, browserKeys, "dev_phone000"), 200), map[string]any{"ok": true})
	is(t, "status after", json(t, c.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": true, "deviceId": "dev_phone000"})
	is(t, "one row", subsOnDisk(t, h.dir), []core.Obj{{
		"userId": "u_test_1", "endpoint": ep, "keys": browserKeys, "deviceId": "dev_phone000", "created": created,
	}})
}

func TestResendWithoutUsableDeviceIDKeepsIt(t *testing.T) {
	ep := "https://push.example/kept"
	browserKeys := keys("p-kept", "a-kept")
	created := "2025-03-03T00:00:00.000Z"
	row := core.Obj{"userId": "u_test_1", "endpoint": ep, "keys": browserKeys, "deviceId": "dev_phone000", "created": created}
	h := boot(t, nil, core.Obj{"users": core.Arr{}, "creds": core.Arr{}, "invites": core.Arr{}, "subs": core.Arr{row}})
	c := h.as("u_test_1")

	for _, device := range []any{"bad!", map[string]any{"evil": true}, nil} {
		is(t, "answer", json(t, subscribe(c, ep, browserKeys, device), 200), map[string]any{"ok": true})
		is(t, "row unchanged", subsOnDisk(t, h.dir), []core.Obj{row})
	}
	// a usable one still replaces it
	is(t, "usable id", json(t, subscribe(c, ep, browserKeys, "dev_phone001"), 200), map[string]any{"ok": true})
	is(t, "status", json(t, c.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": true, "deviceId": "dev_phone001"})
}

func TestAnotherAccountNeedsTheKeys(t *testing.T) {
	h := boot(t, nil, nil)
	one, two := h.as("u_test_1"), h.as("u_test_2")
	ep := "https://push.example/victim"
	browserKeys := keys("p-victim", "a-victim")
	is(t, "owner", json(t, subscribe(one, ep, browserKeys, nil), 200), map[string]any{"ok": true})

	// u_test_2 has learned the endpoint URL, not the keys only the browser (and this server) hold.
	res := subscribe(two, ep, keys("p-mine", "a-mine"), nil)
	is(t, "refused", json(t, res, 409), map[string]any{"error": "this subscription belongs to another account"})
	is(t, "owner's status", json(t, one.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": true, "deviceId": nil})
	is(t, "one row, the owner's", len(subsOnDisk(t, h.dir)), 1)

	// A shared browser: u_test_1 signed out, u_test_2 signed in, boot re-registers the same
	// subscription. That browser holds the keys, so the row moves.
	is(t, "same browser", json(t, subscribe(two, ep, browserKeys, nil), 200), map[string]any{"ok": true})
	is(t, "owner now", json(t, one.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": false})
	is(t, "theirs", json(t, two.Get("/api/push/status?endpoint="+url.QueryEscape(ep)), 200),
		map[string]any{"subscribed": true, "deviceId": nil})
	is(t, "one row", len(subsOnDisk(t, h.dir)), 1)
}

func TestSubscriptionSizeLimits(t *testing.T) {
	h := boot(t, nil, core.Obj{"users": core.Arr{}, "creds": core.Arr{}, "invites": core.Arr{}, "subs": core.Arr{}})
	c := h.as("u_test_1")
	long := "https://push.example/" + strings.Repeat("a", 5000)
	cases := []struct {
		what   string
		body   core.Obj
		status int
		err    string
	}{
		{"no subscription", core.Obj{}, 400, "invalid subscription"},
		{"no endpoint", core.Obj{"subscription": core.Obj{"keys": keys("p", "a")}}, 400, "invalid subscription"},
		{"no keys", core.Obj{"subscription": core.Obj{"endpoint": "https://push.example/k"}}, 400, "invalid subscription"},
		{"long endpoint", core.Obj{"subscription": core.Obj{"endpoint": long, "keys": keys("p", "a")}}, 400, "endpoint is too long"},
		{"long key", core.Obj{"subscription": core.Obj{"endpoint": "https://push.example/k", "keys": keys(strings.Repeat("A", 300), "a")}}, 400, "invalid subscription keys"},
		{"junk key", core.Obj{"subscription": core.Obj{"endpoint": "https://push.example/k", "keys": keys("p", "x y <script>")}}, 400, "invalid subscription keys"},
		{"non-string key", core.Obj{"subscription": core.Obj{"endpoint": "https://push.example/k", "keys": core.Obj{"p256dh": map[string]any{"a": 1}, "auth": "a"}}}, 400, "invalid subscription keys"},
	}
	for _, c := range cases {
		got := json(t, h.as("u_test_1").PostJSON("/api/push/subscribe", c.body), c.status)
		is(t, c.what, got["error"], c.err)
	}
	is(t, "nothing stored", len(subsOnDisk(t, h.dir)), 0)

	// a real-sized subscription still works
	real := keys("B"+strings.Repeat("x", 86), strings.Repeat("y", 22))
	ep := "https://fcm.googleapis.com/fcm/send/" + strings.Repeat("z", 150)
	is(t, "real size", json(t, subscribe(c, ep, real, nil), 200), map[string]any{"ok": true})
	is(t, "stored", len(subsOnDisk(t, h.dir)), 1)
}

func TestOversizedRowFromAnOlderDbIsDroppedAtBoot(t *testing.T) {
	ok := core.Obj{"userId": "u_test_1", "endpoint": "https://push.example/ok", "keys": keys("p", "a"), "created": "2025-01-01T00:00:00.000Z"}
	big := core.Obj{"userId": "u_test_1", "endpoint": "https://push.example/" + strings.Repeat("b", 10000), "keys": keys("p", "a"), "created": "2025-01-01T00:00:00.000Z"}
	h := boot(t, nil, core.Obj{"users": core.Arr{}, "creds": core.Arr{}, "invites": core.Arr{}, "subs": core.Arr{ok, big}})
	subs := subsOnDisk(t, h.dir)
	is(t, "one row left", len(subs), 1)
	is(t, "the small one", subs[0]["endpoint"], "https://push.example/ok")
}

func TestSubscribeRefusesPrivateEndpoints(t *testing.T) {
	h := boot(t, nil, nil)
	c := h.as("u_test_1")
	privateForms := []string{
		"https://[::ffff:127.0.0.1]/x",       // mapped loopback, dotted
		"https://[::ffff:7f00:1]/x",          // mapped loopback, hex
		"https://[0:0:0:0:0:ffff:7f00:1]/x",  // mapped loopback, fully expanded
		"https://[::ffff:169.254.169.254]/x", // mapped link-local (cloud metadata)
		"https://[::FFFF:C0A8:0101]/x",       // mapped 192.168.1.1, upper-case
		"https://[::ffff:10.0.0.1]/x",        // mapped private
		"https://[0:0:0:0:0:0:0:1]/x",        // loopback, expanded
		"https://[::1]/x",                    // loopback, compressed
		"https://[fe80::1]/x",                // link-local
		"https://[fd00::1]/x",                // unique local
		"https://127.0.0.1/x",                // plain IPv4
		"https://[::127.0.0.1]/x",            // IPv4-compatible loopback
		"https://[64:ff9b::a9fe:a9fe]/x",     // NAT64 of 169.254.169.254
		"https://[64:ff9b:1::1]/x",           // local-use NAT64
		"https://[2002:a00:1::1]/x",          // 6to4 of 10.0.0.1
		"https://[fec0::1]/x",                // site-local
		"https://[ff02::1]/x",                // multicast
		"https://198.18.0.1/x",               // benchmarking range
	}
	for _, ep := range privateForms {
		got := json(t, subscribe(c, ep, keys("p", "a"), nil), 400)
		is(t, ep, got["error"], "endpoint must not point at a private address")
	}
	public := []string{
		"https://[64:ff9b::808:808]/x", "https://[2002:808:808::1]/x", "https://[::ffff:8.8.8.8]/x",
		"https://[::ffff:808:808]/x", "https://[2606:4700::1111]/x", "https://8.8.8.8/x", "https://push.example/x",
	}
	for _, ep := range public {
		is(t, ep, json(t, subscribe(c, ep, keys("p", "a"), nil), 200), map[string]any{"ok": true})
	}
}

func TestAllowedPrivateIPs(t *testing.T) {
	env := map[string]string{"ALLOWED_PRIVATE_IPS": "10.0.0.0/8, 100.64.0.1-100.64.0.9 192.168.1.50,fd00::/8"}
	h := boot(t, env, nil)
	c := h.as("u_test_1")
	allowed := []string{"10.1.2.3", "10.255.255.255", "100.64.0.1", "100.64.0.5", "100.64.0.9", "192.168.1.50", "[fd12::1]", "[::ffff:10.1.2.3]"}
	blocked := []string{"100.64.0.10", "100.64.0.0", "192.168.1.51", "192.168.1.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "[fc00::1]", "[fe80::1]", "[::1]", "[::ffff:127.0.0.1]"}
	for _, ip := range allowed {
		is(t, "allowed "+ip, json(t, subscribe(c, "https://"+ip+"/x", keys("p", "a"), nil), 200), map[string]any{"ok": true})
	}
	for _, ip := range blocked {
		is(t, "blocked "+ip, json(t, subscribe(c, "https://"+ip+"/x", keys("p", "a"), nil), 400)["error"],
			"endpoint must not point at a private address")
	}
}

func TestRestTimerValidation(t *testing.T) {
	h := boot(t, nil, nil)
	c := h.as("u_test_1")
	for _, body := range []core.Obj{{}, {"seconds": 0}, {"seconds": -3}, {"seconds": "abc"}, {"seconds": map[string]any{"a": 1}}, {"seconds": true}} {
		is(t, "seconds required", json(t, c.PostJSON("/api/push/rest-timer", body), 400)["error"], "seconds required")
	}
	// a real one is accepted (and cancelled again, so no timer outlives the test)
	is(t, "ok", json(t, c.PostJSON("/api/push/rest-timer", core.Obj{"seconds": 3600}), 200), map[string]any{"ok": true})
	is(t, "cancel", json(t, c.PostJSON("/api/push/rest-timer/cancel", core.Obj{}), 200), map[string]any{"ok": true})
}

func TestPushRoutesAreThrottledPerAccount(t *testing.T) {
	h := boot(t, nil, nil)
	c, other := h.as("u_throttle_1"), h.as("u_throttle_2")
	var last *webtest.Response
	for i := 0; i < 61; i++ {
		last = c.PostJSON("/api/push/rest-timer", core.Obj{"seconds": 3600})
	}
	is(t, "61st rest timer", last.Status, 429)
	if w := last.Header.Get("Retry-After"); w == "" || w == "0" {
		t.Fatalf("Retry-After = %q", w)
	}
	got := last.JSON[map[string]any]()
	is(t, "code", got["code"], "locked")
	is(t, "error", got["error"], "too many requests, try again later")
	if got["retryAfter"].(float64) < 1 {
		t.Fatalf("retryAfter = %#v", got["retryAfter"])
	}
	is(t, "another account has its own budget", other.PostJSON("/api/push/rest-timer", core.Obj{"seconds": 3600}).Status, 200)
	other.PostJSON("/api/push/rest-timer/cancel", core.Obj{})

	for i := 0; i < 10; i++ {
		is(t, "test push", c.PostJSON("/api/push/test", core.Obj{}).Status, 200)
	}
	is(t, "11th test push", c.PostJSON("/api/push/test", core.Obj{}).Status, 429)
}

func TestUnsubscribeRemovesOnlyTheCallersRow(t *testing.T) {
	created := "2025-01-01T00:00:00.000Z"
	h := boot(t, nil, core.Obj{
		"users": core.Arr{}, "creds": core.Arr{}, "invites": core.Arr{},
		"subs": core.Arr{
			core.Obj{"userId": "u_test_1", "endpoint": "https://push.example/mine", "keys": keys("p", "a"), "created": created},
			core.Obj{"userId": "u_test_2", "endpoint": "https://push.example/theirs", "keys": keys("p", "a"), "created": created},
		},
	})
	c := h.as("u_test_1")
	is(t, "unsubscribe", json(t, c.PostJSON("/api/push/unsubscribe", core.Obj{"endpoint": "https://push.example/mine"}), 200),
		map[string]any{"ok": true})
	is(t, "only the caller's row goes", len(subsOnDisk(t, h.dir)), 1)
	is(t, "theirs stays", subsOnDisk(t, h.dir)[0]["endpoint"], "https://push.example/theirs")
	is(t, "signed out", h.app.PostJSON("/api/push/unsubscribe", core.Obj{"endpoint": "https://push.example/theirs"}).Status, 401)
}

func TestRemoveAccountDropsItsSubscriptions(t *testing.T) {
	created := "2025-01-01T00:00:00.000Z"
	h := boot(t, nil, core.Obj{
		"users": core.Arr{}, "creds": core.Arr{}, "invites": core.Arr{},
		"subs": core.Arr{
			core.Obj{"userId": "u_test_1", "endpoint": "https://push.example/mine", "keys": keys("p", "a"), "created": created},
			core.Obj{"userId": "u_test_2", "endpoint": "https://push.example/theirs", "keys": keys("p", "a"), "created": created},
		},
	})
	h.as("u_test_1")
	h.as("u_test_2")
	core.Locked(func() {
		if err := core.RemoveAccount("u_test_1"); err != nil {
			t.Fatal(err)
		}
	})
	subs := subsOnDisk(t, h.dir)
	is(t, "only the other account's row is left", len(subs), 1)
	is(t, "theirs", subs[0]["endpoint"], "https://push.example/theirs")
}

func TestStatusPathIsNotNormalizedIntoAnotherRoute(t *testing.T) {
	// The URL parser makes `\` a slash and resolves `..`, nginx does not: a path the proxy matched
	// as one route must not reach another one here. The Go server answers the request the client
	// sent, and the status route reads a query string, so nothing normalizes into a route.
	h := boot(t, nil, nil)
	c := h.as("u_test_1")
	for _, p := range []string{"/api/media/..\\data", "/api/media/../data", "/api/x/./../data"} {
		if res := c.Get(p); res.Status != 404 && res.Status != 400 {
			t.Fatalf("%s: %d", p, res.Status)
		}
	}
	is(t, "status query", c.Get("/api/push/status?endpoint=a/../b").Status, 200)
}
