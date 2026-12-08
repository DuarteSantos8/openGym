package platform

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/tests"
)

// appWithData builds the app over a data directory holding one profile, so a real session cookie
// can be minted the way a device's would be.
func appWithData(t *testing.T, routes ...func(*routing.Router)) (*laraveltest.Client, string) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	db := `{"users":[{"id":"u1","name":"One","created":"2026-01-01T00:00:00.000Z"}],"creds":[],"subs":[],"invites":[]}`
	if err := os.WriteFile(filepath.Join(dir, "db.json"), []byte(db), 0o600); err != nil {
		t.Fatal(err)
	}
	c := tests.NewWith(t, map[string]string{"DATA_DIR": dir, "AUDIT_LOG": "0"}, routes...)
	presence = map[string]core.Obj{}
	t.Cleanup(func() { presence = map[string]core.Obj{} })
	return c, core.MakeSession(core.UserByID("u1"), "c", 0)
}

func TestActivityNeedsASession(t *testing.T) {
	c, _ := appWithData(t, Routes)
	c.PostJSON("/api/activity", core.Obj{"active": true}).AssertStatus(401).AssertJSON(map[string]any{"error": "not signed in"})
}

func TestActivityHeartbeatHiddenAndClosed(t *testing.T) {
	c, token := appWithData(t, Routes)
	c = c.WithHeader("Cookie", core.CookieName()+"="+token)

	beat := core.Obj{"active": true, "name": "Push Day", "exIdx": 2, "exTotal": 5, "setsDone": 7, "setsTotal": 16, "startedAt": 1000}
	c.PostJSON("/api/activity", beat).AssertStatus(200).AssertJSON(map[string]any{"ok": true})
	live := LivePresence("u1")
	if live == nil || live["name"] != "Push Day" || live["exIdx"] != 2.0 || live["setsDone"] != 7.0 || live["startedAt"] != 1000.0 {
		t.Fatalf("live row %v", live)
	}

	// hidden keeps the row, marked away; the dashboard does not get the mark.
	c.PostJSON("/api/activity", core.Obj{"active": false, "reason": "hidden"}).AssertStatus(200)
	if LivePresence("u1") == nil {
		t.Fatal("hidden keeps the athlete listed")
	}
	if p, has := presence["u1"]["hiddenAt"]; !has || p == nil {
		t.Fatal("hidden marks the row")
	}

	// A heartbeat clears the mark.
	c.PostJSON("/api/activity", beat).AssertStatus(200)
	if _, has := presence["u1"]["hiddenAt"]; has {
		t.Fatal("a heartbeat clears the mark")
	}

	// closed and no reason at all drop the row at once.
	c.PostJSON("/api/activity", core.Obj{"active": false, "reason": "closed"}).AssertStatus(200)
	if LivePresence("u1") != nil {
		t.Fatal("closed drops the row")
	}
	c.PostJSON("/api/activity", beat).AssertStatus(200)
	c.PostJSON("/api/activity", core.Obj{"active": false}).AssertStatus(200)
	if LivePresence("u1") != nil {
		t.Fatal("no reason drops the row, as older clients expect")
	}
}

// countedApp adds a tiny route under a key the throttle counts, so the BeforeHandler can be
// checked without the sign-in routes another package owns.
func countedApp(t *testing.T) *laraveltest.Client {
	return tests.NewWith(t, nil, func(route *routing.Router) {
		Routes(route)
		core.Handle(route, "POST /api/login/password", func(*web.Request) *web.Response {
			return core.JSON(200, core.Obj{"ok": true})
		})
	})
}

func TestThrottleBurstsACountedRoute(t *testing.T) {
	c := countedApp(t)
	for i := 0; i < 60; i++ {
		c.PostJSON("/api/login/password", core.Obj{}).AssertStatus(200)
	}
	res := c.PostJSON("/api/login/password", core.Obj{})
	res.AssertStatus(429).
		AssertHeaderPresent("Retry-After").
		AssertJSON(map[string]any{"error": "too many attempts, try again later", "code": "locked"})
	if !strings.Contains(res.Body, `"retryAfter":`) {
		t.Fatalf("body %s", res.Body)
	}
}

func TestThrottleLeavesOtherRoutesAlone(t *testing.T) {
	c := countedApp(t)
	for i := 0; i < 65; i++ {
		// /api/activity is not counted: a signed-out call is a 401 every time, never a 429.
		c.PostJSON("/api/activity", core.Obj{}).AssertStatus(401)
	}
}
