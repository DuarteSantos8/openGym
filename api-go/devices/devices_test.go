/*
The device routes against this package only: api/test/server-watch-relay.test.js,
server-tokens.test.js and the parts of server-pairing.test.js that need no passkey ceremony.
Sessions come from core.MakeSession and the owner proof from a password, because the routes that
would sign a browser in and the passkey routes belong to other units.
*/
package devices_test

import (
	"os"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/core"
	"app/datasync"
	"app/devices"
	"app/password"
	"app/platform"
	"app/tests"
)

type harness struct {
	app *laraveltest.Client
	as  map[string]*laraveltest.Client
}

func newHarness(t *testing.T, env map[string]string, uids ...string) *harness {
	t.Helper()
	app := tests.NewWith(t, env, devices.Routes, datasync.Routes, platform.Routes)
	h := &harness{app: app, as: map[string]*laraveltest.Client{}}
	for _, uid := range uids {
		core.Append("users", core.Obj{"id": uid, "name": uid, "created": core.ISO(core.NowMs())})
		h.as[uid] = h.session(uid)
	}
	if err := core.SaveDB(); err != nil {
		t.Fatal(err)
	}
	return h
}

// session is a client signed in as uid, from the account's current session version.
func (h *harness) session(uid string) *laraveltest.Client {
	return h.app.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
}

func bearer(app *laraveltest.Client, tok string) *laraveltest.Client {
	return app.WithHeader("Authorization", "Bearer "+tok)
}

func call(t *testing.T, res *webtest.Response, status int) map[string]any {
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

func read(t *testing.T, f string) string {
	t.Helper()
	b, err := os.ReadFile(f)
	if err != nil {
		t.Fatalf("%s: %v", f, err)
	}
	return string(b)
}

// passwordWayIn gives the profile a real password so proveOwner can confirm with it, the way a
// deployed instance with PASSWORD_LOGIN does.
func (h *harness) passwordWayIn(t *testing.T, uid, pw string) {
	t.Helper()
	hash, err := password.HashPassword(pw)
	if err != nil {
		t.Fatal(err)
	}
	platform.SetPassword(core.UserByID(uid), hash) // also bumps sv: the cookie below carries it
	if err := core.SaveDB(); err != nil {
		t.Fatal(err)
	}
}

/* ---------- pairing a phone ---------- */

func TestPairCreateAsksOwnerProofAndTheCodeRedeemsOnce(t *testing.T) {
	h := newHarness(t, map[string]string{"PASSWORD_LOGIN": "1"}, "u1")
	page := h.session("u1")

	call(t, h.app.PostJSON("/api/pair/create", core.Obj{}), 401)
	// A session alone gets no code: it may be a cookie someone walked off with.
	b := call(t, page.PostJSON("/api/pair/create", core.Obj{}), 403)
	is(t, "code", b["code"], "passkey-required")

	h.passwordWayIn(t, "u1", "secret")
	page = h.session("u1")
	b = call(t, page.PostJSON("/api/pair/create", core.Obj{"current": "wrong"}), 403)
	is(t, "code", b["code"], "current-wrong")

	b = call(t, page.PostJSON("/api/pair/create", core.Obj{"current": "secret"}), 200)
	code := core.Str(b, "code")
	if !regexp.MustCompile(`^[A-HJ-NP-Z2-9]{8}$`).MatchString(code) {
		t.Fatalf("code %q is not eight readable characters", code)
	}
	// One live code per profile: the newest is the one on screen.
	second := core.Str(call(t, page.PostJSON("/api/pair/create", core.Obj{"current": "secret"}), 200), "code")
	call(t, h.app.PostJSON("/api/pair/redeem", core.Obj{"code": code}), 400)

	// The phone: no cookie, no browser headers. The code is lower-cased and padded by the keyboard
	// sometimes; that still redeems.
	b = call(t, h.app.PostJSON("/api/pair/redeem", core.Obj{"code": " " + strings.ToLower(second) + " "}), 200)
	tok := core.Str(b, "token")
	if !regexp.MustCompile(`^u1:\d+:1:b\.`).MatchString(tok) {
		t.Fatalf("token %q is not a paired phone's bearer of the new session version", tok)
	}
	is(t, "user", core.Sub(b, "user")["id"], "u1")
	// One shot.
	call(t, h.app.PostJSON("/api/pair/redeem", core.Obj{"code": second}), 400)
	b = call(t, h.app.PostJSON("/api/pair/redeem", core.Obj{"code": "AAAA-BBBB"}), 400)
	is(t, "error", b["error"], "invalid or expired code")
	is(t, "code", b["code"], "pair-invalid")

	// The token it hands out is a session.
	is(t, "the pairing token signs in", core.Num(call(t, bearer(h.app, tok).Get("/api/data"), 200), "rev"), float64(0))
}

func TestPairRedeemRefusesADisabledProfile(t *testing.T) {
	h := newHarness(t, map[string]string{"PASSWORD_LOGIN": "1"}, "u1")
	h.passwordWayIn(t, "u1", "secret")
	code := core.Str(call(t, h.session("u1").PostJSON("/api/pair/create", core.Obj{"current": "secret"}), 200), "code")
	core.UserByID("u1")["disabled"] = true
	b := call(t, h.app.PostJSON("/api/pair/redeem", core.Obj{"code": code}), 400)
	is(t, "error", b["error"], "invalid or expired code")
}

/* ---------- the watch relay ---------- */

func TestWatchRelayEndToEnd(t *testing.T) {
	h := newHarness(t, nil, "u1", "u2")
	page := h.session("u1")

	call(t, h.app.PostJSON("/api/watch/pair", nil), 401)
	b := call(t, page.PutJSON("/api/watch/snapshot", core.Obj{"json": `{"v":1}`}), 409)
	is(t, "no watch", b["code"], "no-watch")

	b = call(t, page.PostJSON("/api/watch/pair", nil), 200)
	code := core.Str(b, "code")
	if !regexp.MustCompile(`^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$`).MatchString(code) {
		t.Fatalf("code %q", code)
	}
	if exp := core.Num(b, "exp"); exp <= core.NowMs() {
		t.Fatalf("exp %v is not in the future", exp)
	}

	call(t, h.app.PostJSON("/api/watch/redeem", core.Obj{"code": "AAAA-BBBB-CCCC"}), 400)
	b = call(t, h.app.PostJSON("/api/watch/redeem", core.Obj{"code": code, "name": "Amazfit Balance"}), 200)
	tok := core.Str(b, "token")
	id := core.Str(b, "id")
	is(t, "name is the profile's", b["name"], "u1")
	if !strings.HasPrefix(tok, "ogw_") {
		t.Fatalf("token %q", tok)
	}
	call(t, h.app.PostJSON("/api/watch/redeem", core.Obj{"code": code}), 400) // one shot
	if strings.Contains(read(t, core.Path("db.json")), tok) {
		t.Fatal("only a hash is on disk")
	}

	watch := bearer(h.app, tok)
	// The watch token is no session.
	call(t, watch.Get("/api/data"), 401)
	call(t, watch.Get("/api/watch/events"), 401)
	call(t, bearer(h.app, "ogw_nope").Get("/api/watch/box"), 401)

	is(t, "an empty mailbox", call(t, watch.Get("/api/watch/box"), 200),
		map[string]any{"json": nil, "at": float64(0)})
	snap := `{"v":1,"unit":"kg","active":{"id":"w-1","name":"Push","entries":[]},"ready":null}`
	call(t, page.PutJSON("/api/watch/snapshot", core.Obj{"json": snap}), 200)
	b = call(t, page.PutJSON("/api/watch/snapshot", core.Obj{"json": "nope"}), 400)
	is(t, "not a snapshot", b["error"], "not a snapshot")
	is(t, "the snapshot rides to the watch", core.Str(call(t, watch.Get("/api/watch/box"), 200), "json"), snap)

	events := core.Arr{
		core.Obj{"id": "z-1", "type": "setDone", "wid": "w-1", "w": 60, "r": 8},
		core.Obj{"id": "z-2", "type": "finish", "wid": "w-1"},
	}
	b = call(t, watch.PostJSON("/api/watch/box", core.Obj{"events": events}), 200)
	is(t, "accepted", b["accepted"], []any{"z-1", "z-2"})
	is(t, "the snapshot rides along", b["json"], snap)

	b = call(t, page.Get("/api/watch/events"), 200)
	is(t, "events", b["events"], []any{
		map[string]any{"id": "z-1", "type": "setDone", "wid": "w-1", "w": float64(60), "r": float64(8)},
		map[string]any{"id": "z-2", "type": "finish", "wid": "w-1"},
	})
	is(t, "paired", b["paired"], float64(1))
	if core.Num(b, "seen") <= 0 {
		t.Fatal("the page learns when a watch last called")
	}
	is(t, "another profile sees none of it", call(t, h.session("u2").Get("/api/watch/events"), 200)["events"], []any{})

	call(t, page.PostJSON("/api/watch/ack", core.Obj{"ids": core.Arr{"z-1"}}), 200)
	b = call(t, page.Get("/api/watch/events"), 200)
	is(t, "left", b["events"], []any{map[string]any{"id": "z-2", "type": "finish", "wid": "w-1"}})

	b = call(t, page.Get("/api/watch/links"), 200)
	links := b["links"].([]any)
	is(t, "one link", len(links), 1)
	is(t, "the link's name", links[0].(map[string]any)["name"], "Amazfit Balance")
	if strings.Contains(read(t, core.Path("db.json")), tok) {
		t.Fatal("the list never carries the token")
	}

	// Unpairing the last watch empties the mailbox.
	b = call(t, page.PostJSON("/api/watch/unlink", core.Obj{"id": id}), 200)
	is(t, "links gone", b["links"], []any{})
	if _, err := os.Stat(core.WatchFile("u1")); !os.IsNotExist(err) {
		t.Fatal("the mailbox file is gone")
	}
	call(t, watch.Get("/api/watch/box"), 401)
}

func TestWatchLinkEndsWithTheSessionVersion(t *testing.T) {
	h := newHarness(t, nil, "u1")
	page := h.session("u1")
	code := core.Str(call(t, page.PostJSON("/api/watch/pair", nil), 200), "code")
	tok := core.Str(call(t, h.app.PostJSON("/api/watch/redeem", core.Obj{"code": code}), 200), "token")
	watch := bearer(h.app, tok)
	call(t, watch.Get("/api/watch/box"), 200)

	// "Sign out everywhere" bumps the account's session version; the link carries the old one.
	core.UserByID("u1")["sv"] = float64(1)
	call(t, watch.Get("/api/watch/box"), 401)

	// A disabled account has no live links either.
	code = core.Str(call(t, h.session("u1").PostJSON("/api/watch/pair", nil), 200), "code")
	core.UserByID("u1")["sv"] = float64(0)
	tok = core.Str(call(t, h.app.PostJSON("/api/watch/redeem", core.Obj{"code": code}), 200), "token")
	core.UserByID("u1")["disabled"] = true
	call(t, bearer(h.app, tok).Get("/api/watch/box"), 401)
}

func TestWatchCodesDropWithTheAccount(t *testing.T) {
	h := newHarness(t, nil, "u1", "u2")
	gone := core.Str(call(t, h.session("u1").PostJSON("/api/watch/pair", nil), 200), "code")
	kept := core.Str(call(t, h.session("u2").PostJSON("/api/watch/pair", nil), 200), "code")

	core.RemoveUserData("u1")
	call(t, h.app.PostJSON("/api/watch/redeem", core.Obj{"code": gone}), 400)
	is(t, "nobody else's code was touched", call(t, h.app.PostJSON("/api/watch/redeem", core.Obj{"code": kept}), 200)["name"], "u2")
}

/* ---------- scoped tokens ---------- */

// seeded gives a profile the document the JS tests use, revision and all.
func seeded(t *testing.T, uid string) {
	t.Helper()
	S := core.Obj{
		"_rev": float64(3), "unit": "kg", "weekStart": float64(1),
		"workouts":   core.Arr{core.Obj{"id": "w1", "d": "2026-11-01", "name": uid, "start": float64(1), "end": float64(2), "entries": core.Arr{}}},
		"routines":   core.Arr{core.Obj{"id": "r1", "name": "Push", "ex": core.Arr{core.Obj{"id": "0025", "sets": float64(3), "reps": float64(8)}}}},
		"week":       core.Obj{"1": core.Arr{"r1"}},
		"bodyweight": core.Arr{core.Obj{"d": "2026-11-01", "w": float64(80)}},
		"coach":      core.Obj{"chat": core.Arr{core.Obj{"role": "user", "text": "private"}}},
	}
	text, err := core.Marshal(S)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(core.StateFile(uid), text, 0o600); err != nil {
		t.Fatal(err)
	}
	core.EvictState(uid)
}

func TestTokensAreMadeWithASessionAndListedWithoutTheSecret(t *testing.T) {
	h := newHarness(t, nil, "u1", "u2")
	page, other := h.session("u1"), h.session("u2")

	call(t, h.app.PostJSON("/api/tokens", core.Obj{"scopes": core.Obj{"workouts": "view"}}), 401)
	b := call(t, page.PostJSON("/api/tokens", core.Obj{"scopes": core.Obj{}}), 400)
	is(t, "code", b["code"], "nothing-granted")

	b = call(t, page.PostJSON("/api/tokens", core.Obj{
		"name": "Claude", "scopes": core.Obj{"workouts": "view", "plans": "apply"}, "days": float64(30),
	}), 200)
	tok := core.Str(b, "token")
	if !strings.HasPrefix(tok, "ogt_") {
		t.Fatalf("token %q", tok)
	}
	b = call(t, page.Get("/api/tokens"), 200)
	tokens := b["tokens"].([]any)
	is(t, "one token", len(tokens), 1)
	is(t, "name", tokens[0].(map[string]any)["name"], "Claude")
	is(t, "categories", len(b["categories"].([]any)), 5)
	is(t, "days", b["days"], []any{float64(7), float64(30), float64(90), float64(365), float64(0)})
	is(t, "defaultDays", b["defaultDays"], float64(90))
	is(t, "mcp", b["mcp"], false)
	if strings.Contains(read(t, core.Path("db.json")), strings.TrimPrefix(tok, "ogt_")) {
		t.Fatal("db.json holds only its hash")
	}
	is(t, "another profile's list is its own", call(t, other.Get("/api/tokens"), 200)["tokens"], []any{})
	// A token cannot make or list tokens: those are session routes.
	call(t, bearer(h.app, tok).Get("/api/tokens"), 401)
	call(t, bearer(h.app, tok).PostJSON("/api/tokens", core.Obj{"scopes": core.Obj{"workouts": "apply"}}), 401)
	// Every other route refuses it too.
	call(t, bearer(h.app, tok).Get("/api/data"), 401)
	call(t, bearer(h.app, tok).Get("/api/data/rev"), 401)
	call(t, bearer(h.app, tok).PostJSON("/api/watch/pair", nil), 401)

	// The activity log says so, never with the token.
	audit := read(t, core.Path("audit.log"))
	if !strings.Contains(audit, "auth.token.create") || strings.Contains(audit, strings.TrimPrefix(tok, "ogt_")) {
		t.Fatal("the audit log records the creation without the secret")
	}
}

func TestTokenReadsItsCategoriesOnly(t *testing.T) {
	h := newHarness(t, nil, "u1", "u2")
	seeded(t, "u1")
	seeded(t, "u2")
	mk := func(uid string, scopes core.Obj) string {
		return core.Str(call(t, h.session(uid).PostJSON("/api/tokens",
			core.Obj{"scopes": scopes, "days": float64(0)}), 200), "token")
	}
	ro := mk("u1", core.Obj{"workouts": "view"})
	plans := mk("u1", core.Obj{"plans": "apply", "workouts": "view"})
	other := mk("u2", core.Obj{"workouts": "apply"})

	b := call(t, bearer(h.app, plans).Get("/api/token/me"), 200)
	is(t, "user", core.Sub(b, "user")["id"], "u1")
	tk := core.Sub(b, "token")
	is(t, "scopes", tk["scopes"], map[string]any{
		"workouts": "view", "plans": "apply", "bodyweight": "off", "measurements": "off", "notes": "off",
	})
	is(t, "no expiry means until revoked", tk["exp"], nil)

	b = call(t, bearer(h.app, ro).Get("/api/token/data"), 200)
	is(t, "rev", b["rev"], float64(3))
	state := core.Sub(b, "state")
	is(t, "workouts", state["workouts"].([]any)[0].(map[string]any)["name"], "u1")
	is(t, "a read-only setting rides along", state["unit"], "kg")
	for _, k := range []string{"routines", "bodyweight", "coach"} {
		if _, present := state[k]; present {
			t.Fatalf("%s is outside this token's scopes", k)
		}
	}
	// A uid anywhere in the request changes nothing: the token names the profile.
	sneaky := bearer(h.app, ro).WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID("u2"), "c", 0))
	is(t, "the token's profile", core.Sub(call(t, sneaky.Get("/api/token/data"), 200), "state")["workouts"].([]any)[0].(map[string]any)["name"], "u1")
	is(t, "the other token's profile", core.Sub(call(t, bearer(h.app, other).Get("/api/token/data"), 200), "state")["workouts"].([]any)[0].(map[string]any)["name"], "u2")
	is(t, "rev", call(t, bearer(h.app, ro).Get("/api/token/data/rev"), 200)["rev"], float64(3))

	// A read-only token writes nothing.
	b = call(t, bearer(h.app, ro).PutJSON("/api/token/data", core.Obj{"state": core.Obj{"workouts": core.Arr{}}, "baseRev": float64(3)}), 403)
	is(t, "code", b["code"], "scope")
	// No blind writes.
	b = call(t, bearer(h.app, plans).PutJSON("/api/token/data", core.Obj{"state": core.Obj{"routines": core.Arr{}}}), 400)
	is(t, "code", b["code"], "base-rev")
	// Nor an array where the document goes.
	b = call(t, bearer(h.app, plans).PutJSON("/api/token/data", core.Obj{"state": core.Arr{}, "baseRev": float64(3)}), 400)
	is(t, "error", b["error"], "state required")
}

func TestTokenWritesOnlyItsKeysOverTheExactRevision(t *testing.T) {
	h := newHarness(t, nil, "u1", "u2")
	seeded(t, "u1")
	seeded(t, "u2")
	tok := core.Str(call(t, h.session("u1").PostJSON("/api/tokens",
		core.Obj{"scopes": core.Obj{"plans": "apply", "workouts": "view"}}), 200), "token")
	w := bearer(h.app, tok)

	b := call(t, w.Get("/api/token/data"), 200)
	state := core.Sub(b, "state")
	state["routines"] = append(state["routines"].([]any), map[string]any{"id": "r2", "name": "Pull", "ex": []any{}})
	state["week"] = map[string]any{"1": []any{"r1"}, "3": []any{"r2"}}

	// A key outside the scope, changed: refused, nothing saved.
	bad := core.Clone(state)
	bad["workouts"] = []any{}
	b = call(t, w.PutJSON("/api/token/data", core.Obj{"state": bad, "baseRev": b["rev"]}), 403)
	is(t, "code", b["code"], "scope")
	disk := core.Obj{}
	if err := core.Unmarshal([]byte(read(t, core.StateFile("u1"))), &disk); err != nil {
		t.Fatal(err)
	}
	is(t, "a refused write changes nothing", core.Num(disk, "_rev"), float64(3))

	// A write with nothing changed is not a write.
	b = call(t, w.PutJSON("/api/token/data", core.Obj{"state": state, "baseRev": float64(3)}), 200)
	is(t, "rev", b["rev"], float64(4))
	if _, ok := b["unchanged"]; ok {
		t.Fatal("the routines changed")
	}
	disk = core.Obj{}
	if err := core.Unmarshal([]byte(read(t, core.StateFile("u1"))), &disk); err != nil {
		t.Fatal(err)
	}
	is(t, "routines", len(core.List(disk, "routines")), 2)
	is(t, "coach chat", core.List(core.Sub(disk, "coach"), "chat")[0].(map[string]any)["text"], "private")
	is(t, "the other profile is untouched", len(core.List(func() core.Obj {
		o := core.Obj{}
		_ = core.Unmarshal([]byte(read(t, core.StateFile("u2"))), &o)
		return o
	}(), "routines")), 1)

	// The same document again: unchanged.
	same := core.Clone(state)
	b = call(t, w.PutJSON("/api/token/data", core.Obj{"state": same, "baseRev": float64(4)}), 200)
	is(t, "unchanged", b["unchanged"], true)
	is(t, "rev", b["rev"], float64(4))

	// An old revision: 409 with the current scoped document, nothing written.
	b = call(t, w.PutJSON("/api/token/data", core.Obj{"state": core.Obj{"routines": core.Arr{}}, "baseRev": float64(3)}), 409)
	is(t, "rev", b["rev"], float64(4))
	if _, present := core.Sub(b, "state")["coach"]; present {
		t.Fatal("a conflict carries only what the token may read")
	}
	// A write id that no longer names this document is a conflict too.
	cur := call(t, w.Get("/api/token/data"), 200)
	call(t, w.PutJSON("/api/token/data", core.Obj{"state": core.Obj{"routines": core.Arr{}},
		"baseRev": cur["rev"], "baseWid": "0123456789abcdef"}), 409)
}

func TestTokenWriteNeedsASyncedProfile(t *testing.T) {
	h := newHarness(t, nil, "u1")
	tok := core.Str(call(t, h.session("u1").PostJSON("/api/tokens",
		core.Obj{"scopes": core.Obj{"workouts": "apply"}}), 200), "token")
	b := call(t, bearer(h.app, tok).PutJSON("/api/token/data",
		core.Obj{"state": core.Obj{"workouts": core.Arr{}}, "baseRev": float64(0)}), 409)
	is(t, "code", b["code"], "not-synced")
}

func TestTokensEndWithRevokeAndTheAccount(t *testing.T) {
	h := newHarness(t, nil, "u1", "u2")
	mk := func(uid string) map[string]any {
		return call(t, h.session(uid).PostJSON("/api/tokens", core.Obj{"scopes": core.Obj{"workouts": "view"}}), 200)
	}
	a, b := mk("u1"), mk("u1")
	at := core.Str(a, "token")
	ok := func(tok string) int { return bearer(h.app, tok).Get("/api/token/me").Status }
	is(t, "live", ok(at), 200)

	// Revoke one: it stops at once; the other keeps working. Another profile cannot revoke it.
	is(t, "someone else's revoke", call(t, h.session("u2").PostJSON("/api/tokens/revoke", core.Obj{"id": b["id"]}), 200)["revoked"], float64(0))
	is(t, "revoked", call(t, h.session("u1").PostJSON("/api/tokens/revoke", core.Obj{"id": a["id"]}), 200)["revoked"], float64(1))
	res := bearer(h.app, at).Get("/api/token/me")
	is(t, "gone", res.Status, 401)
	if !strings.Contains(res.Header.Get("WWW-Authenticate"), "invalid_token") {
		t.Fatal("the refusal names the token")
	}
	is(t, "the other one is live", ok(core.Str(b, "token")), 200)

	// "Sign out everywhere" ends the rest; the list shows none of them.
	core.UserByID("u1")["sv"] = float64(1)
	is(t, "gone with the sessions", ok(core.Str(b, "token")), 401)
	is(t, "listed", call(t, h.session("u1").Get("/api/tokens"), 200)["tokens"], []any{})

	// Disabled by an admin: refused; enabled again: back.
	c := mk("u2")
	core.UserByID("u2")["disabled"] = true
	is(t, "disabled", ok(core.Str(c, "token")), 401)
	core.UserByID("u2")["disabled"] = false
	is(t, "enabled", ok(core.Str(c, "token")), 200)

	// Deleted: gone with the account.
	if err := core.RemoveAccount("u2"); err != nil {
		t.Fatal(err)
	}
	is(t, "deleted", ok(core.Str(c, "token")), 401)
	if strings.Contains(read(t, core.Path("db.json")), `"userId": "u2"`) {
		t.Fatal("no token row of the deleted account is left")
	}
}

func TestTokenBudgets(t *testing.T) {
	h := newHarness(t, map[string]string{"TOKEN_READS_PER_MIN": "3", "TOKEN_WRITES_PER_HOUR": "1"}, "u1")
	seeded(t, "u1")
	tok := core.Str(call(t, h.session("u1").PostJSON("/api/tokens",
		core.Obj{"scopes": core.Obj{"bodyweight": "apply"}}), 200), "token")
	w := bearer(h.app, tok)
	for i := 0; i < 3; i++ {
		call(t, w.Get("/api/token/data/rev"), 200)
	}
	res := w.Get("/api/token/data")
	is(t, "spent", res.Status, 429)
	if res.Header.Get("Retry-After") == "" {
		t.Fatal("a 429 says how long")
	}

	// Writes have their own budget (a fresh token: every request spends the minute's too).
	write := core.Str(call(t, h.session("u1").PostJSON("/api/tokens",
		core.Obj{"scopes": core.Obj{"bodyweight": "apply"}}), 200), "token")
	body := func(n int) core.Obj {
		return core.Obj{"bodyweight": core.Arr{core.Obj{"d": "2026-11-0" + string(rune('0'+n)), "w": float64(79)}}}
	}
	is(t, "first write", bearer(h.app, write).PutJSON("/api/token/data",
		core.Obj{"state": body(2), "baseRev": float64(3)}).Status, 200)
	is(t, "second write", bearer(h.app, write).PutJSON("/api/token/data",
		core.Obj{"state": body(3), "baseRev": float64(4)}).Status, 429)
}

func TestApiTokensOffTakesTheRoutesAway(t *testing.T) {
	h := newHarness(t, map[string]string{"API_TOKENS": "off"}, "u1")
	call(t, h.session("u1").Get("/api/tokens"), 404)
	call(t, bearer(h.app, "ogt_x").Get("/api/token/me"), 404)
	// Pairing is not part of the switch.
	call(t, h.session("u1").PostJSON("/api/watch/pair", nil), 200)
}
