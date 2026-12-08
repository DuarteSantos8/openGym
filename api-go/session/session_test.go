/*
The routes every app start calls, ported from api/test/server-config-session.test.js,
server-health-writable.test.js, server-account-delete.test.js, server-url.test.js,
server-db-unreadable.test.js and server-data-rev-endpoint.test.js (the parts that are these
routes; the sync, sign-in and device halves belong to other units). Sessions are minted with
core.MakeSession/core.Sign, because the routes that sign a browser in belong to another unit.
*/
package session_test

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/coachconfig"
	"app/core"
	"app/password"
	"app/platform"
	"app/session"
	"app/tests"
)

const (
	UID    = "u_cfg_1"
	SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
)

// userRow is the one profile most fixtures start with, as server.js writes it.
const userRow = `{"id":"u_cfg_1","name":"C","created":"2026-01-01T00:00:00.000Z"}`

// coachFixture is a connected provider: all coachConfig.publicConfig() needs to make a block.
const coachFixture = `{"enabled":true,"provider":"fixture"}`

// dbDoc is db.json with the tables plus whatever a test adds to them (`,"subs":[...]`).
func dbDoc(users, extras string) string {
	if extras == "" {
		return `{"users":[` + users + `],"creds":[],"subs":[],"invites":[]}`
	}
	return `{"users":[` + users + `]` + extras + `}`
}

// start writes the files server.js would find in DATA_DIR before it starts, then builds the app
// with only this package's routes.
func start(t *testing.T, env map[string]string, db, coach string) (*laraveltest.Client, string) {
	t.Helper()
	dir := t.TempDir()
	write(t, filepath.Join(dir, "secret"), SECRET)
	write(t, filepath.Join(dir, "db.json"), db)
	if coach != "" {
		write(t, filepath.Join(dir, "coach.json"), coach)
	}
	// coachconfig keeps its file in a cache; every test has its own DATA_DIR.
	coachconfig.Reset()
	t.Cleanup(coachconfig.Reset)
	vars := map[string]string{"DATA_DIR": dir}
	for k, v := range env {
		vars[k] = v
	}
	return tests.NewWith(t, vars, session.Routes), dir
}

func write(t *testing.T, file, content string) {
	t.Helper()
	if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

// cookie is what the server sets on a browser sign-in.
func cookie(c *laraveltest.Client, uid string) *laraveltest.Client {
	return c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
}

// bearer is what a paired phone sends: `<uid>:<exp>:<version>`, no kind, like an old pairing.
func bearer(c *laraveltest.Client, uid string, daysLeft float64) *laraveltest.Client {
	return c.WithHeader("Authorization", "Bearer "+core.Sign(sessionPayload(uid, daysLeft)))
}

func sessionPayload(uid string, daysLeft float64) string {
	return fmt.Sprintf("%s:%d:0", uid, int64(core.NowMs()+daysLeft*86400000))
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s:\n got %#v\nwant %#v", what, got, want)
	}
}

func readJSON(t *testing.T, file string) core.Obj {
	t.Helper()
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("%s: %v", file, err)
	}
	var v any
	if err := core.Unmarshal(raw, &v); err != nil {
		t.Fatalf("%s: %v", file, err)
	}
	m, _ := v.(core.Obj)
	if m == nil {
		t.Fatalf("%s is not an object", file)
	}
	return m
}

func auditRows(t *testing.T, dir string) []core.Obj {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, "audit.log"))
	if err != nil {
		return nil
	}
	rows := []core.Obj{}
	for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		if line == "" {
			continue
		}
		var v any
		if core.Unmarshal([]byte(line), &v) != nil {
			continue
		}
		if row, ok := v.(core.Obj); ok {
			rows = append(rows, row)
		}
	}
	return rows
}

func findAudit(rows []core.Obj, ev string) core.Obj {
	for _, r := range rows {
		if core.Str(r, "ev") == ev {
			return r
		}
	}
	return nil
}

func assertCleared(t *testing.T, cookies []string) {
	t.Helper()
	joined := strings.Join(cookies, "\n")
	if !strings.Contains(joined, core.LegacyCookie+"=;") || !strings.Contains(joined, "Max-Age=0") {
		t.Fatalf("the session cookie is not cleared: %v", cookies)
	}
}

func ids(list []core.Obj, key string) []string {
	out := []string{}
	for _, r := range list {
		out = append(out, core.Str(r, key))
	}
	return out
}

/* ---------- GET /api/health ---------- */

func TestHealthSaysWritableAndCountsProfiles(t *testing.T) {
	c, _ := start(t, nil, dbDoc(`{"id":"u_h_1","name":"H","created":"2026-01-01T00:00:00.000Z"}`, ""), "")
	res := c.Get("/api/health").AssertStatus(200)
	is(t, "health", res.JSON[map[string]any](), map[string]any{"ok": true, "users": 1.0, "writable": true})
}

/* ---------- GET /api/config ---------- */

// TestConfigMatchesNode compares the whole answer to what api/server.js answers for the same
// environment. The fixtures in testdata/node-config.json were captured from the Node server
// (`node server.js` with PORT=0 and a DATA_DIR holding one profile and a connected `fixture`
// Coach provider), so a difference here is a difference a real app would see.
func TestConfigMatchesNode(t *testing.T) {
	captured := readJSON(t, filepath.Join("testdata", "node-config.json"))
	base := map[string]string{"INVITE_ONLY": "1", "ALLOW_GUEST": "0", "COACH_DISABLED": "", "MEDIA_UPLOADS": "0"}
	cases := []struct {
		name string
		env  map[string]string
	}{
		{"base", base},
		{"coachoff", map[string]string{"COACH_DISABLED": "1"}},
		{"full", map[string]string{"PASSWORD_LOGIN": "1", "MCP": "on", "DEFAULT_LANG": "pt-BR", "LIBRARY": "on", "TRAINERS": "1", "INTEGRATIONS": "webhook", "COACH_DISABLED": "1", "MEDIA_UPLOADS": "1"}},
		{"langfull", map[string]string{"PASSWORD_LOGIN": "1", "DEFAULT_LANG": "pt-BR", "MEDIA_UPLOADS": "1", "LIBRARY": "on", "TRAINERS": "1", "INTEGRATIONS": "webhook"}},
		{"langbad", map[string]string{"DEFAULT_LANG": "<script>"}},
		{"oidc", map[string]string{"OIDC_ISSUER": "https://idp.example.com", "OIDC_CLIENT_ID": "opengym", "OIDC_ONLY": "1"}},
		{"guest", map[string]string{"INVITE_ONLY": "0", "ALLOW_GUEST": "1"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			answers, _ := captured[tc.name].(core.Obj)
			if answers == nil {
				t.Fatalf("no captured answer for %s", tc.name)
			}
			env := map[string]string{}
			for k, v := range base {
				env[k] = v
			}
			for k, v := range tc.env {
				env[k] = v
			}
			c, _ := start(t, env, dbDoc(userRow, ""), coachFixture)
			anon := c.Get("/api/config").AssertStatus(200).JSON[map[string]any]()
			is(t, "nobody signed in", anon, answers["anon"])
			signed := cookie(c, UID).Get("/api/config").AssertStatus(200).JSON[map[string]any]()
			is(t, "a session cookie", signed, answers["signed"])
			paired := bearer(c, UID, 30).Get("/api/config").AssertStatus(200).JSON[map[string]any]()
			is(t, "a paired phone", paired, answers["paired"])
		})
	}
}

// TestConfigSignedInSaysWhatMeWould: `signed_in` has to say exactly what GET /api/me answers, and
// /api/me keeps its 401 for paired phones, older apps and scripts.
func TestConfigSignedInSaysWhatMeWould(t *testing.T) {
	c, _ := start(t, nil, dbDoc(userRow, ""), "")
	expired := fmt.Sprintf("%s:%d:0", UID, int64(core.NowMs())-1000)
	cases := []struct {
		who string
		c   *laraveltest.Client
		yes bool
	}{
		{"nobody", c, false},
		{"a cookie", cookie(c, UID), true},
		{"a paired phone", bearer(c, UID, 30), true},
		{"a forged cookie", c.WithHeader("Cookie", "gymsid=u_cfg_1:99999999999999:0.notarealmac"), false},
		{"an expired cookie", c.WithHeader("Cookie", "gymsid="+core.Sign(expired)), false},
		{"a profile that does not exist", c.WithHeader("Cookie", "gymsid="+core.Sign(sessionPayload("u_nobody", 1))), false},
	}
	for _, tc := range cases {
		cfg := tc.c.Get("/api/config").AssertStatus(200).JSON[map[string]any]()
		is(t, tc.who+": signed_in", cfg["signed_in"], tc.yes)
		me := tc.c.Get("/api/me")
		if tc.yes {
			me.AssertStatus(200)
			user, _ := me.JSON[map[string]any]()["user"].(map[string]any)
			if got := user["id"]; got != UID {
				t.Fatalf("%s: /api/me user %v", tc.who, got)
			}
		} else {
			me.AssertStatus(401)
			is(t, tc.who+": /api/me", me.JSON[map[string]any](), map[string]any{"error": "not signed in"})
		}
	}
}

/* ---------- GET /api/me ---------- */

// TestMeRenewsAPairedToken: a paired phone's token was minted once, at pairing, so once it is past
// half its life the answer carries a new one (`token`). A browser's cookie is left alone.
func TestMeRenewsAPairedToken(t *testing.T) {
	c, _ := start(t, nil, dbDoc(userRow, ""), "")

	fresh := bearer(c, UID, 60).Get("/api/me").AssertStatus(200).JSON[map[string]any]()
	if _, has := fresh["token"]; has {
		t.Fatal("a token with most of its life left is not renewed")
	}
	stale := bearer(c, UID, 9).Get("/api/me").AssertStatus(200).JSON[map[string]any]()
	tok, _ := stale["token"].(string)
	if tok == "" {
		t.Fatal("a token past half its life is renewed")
	}
	wantSuffix := ":" + core.JSNumber(core.SessionVersion(core.UserByID(UID))) + ":b"
	if p, ok := core.VerifySig(tok); !ok || !strings.HasSuffix(p, wantSuffix) {
		t.Fatalf("renewed token payload %q, want suffix %q", p, wantSuffix)
	}
	// The renewed token works on its own.
	c.WithHeader("Authorization", "Bearer "+tok).Get("/api/me").AssertStatus(200)

	// A browser's cookie is left alone: signing in renews it, as before.
	if _, has := cookie(c, UID).Get("/api/me").AssertStatus(200).JSON[map[string]any]()["token"]; has {
		t.Fatal("a browser's cookie is not renewed here")
	}
}

/* ---------- POST /api/logout ---------- */

func TestLogoutClearsTheCookieAndRecordsOnlyARealSession(t *testing.T) {
	c, dir := start(t, map[string]string{"AUDIT_LOG": "1"}, dbDoc(userRow, ""), "")

	res := cookie(c, UID).PostJSON("/api/logout", core.Obj{}).AssertStatus(200)
	is(t, "body", res.JSON[map[string]any](), map[string]any{"ok": true})
	assertCleared(t, res.Header.Values("Set-Cookie"))
	if findAudit(auditRows(t, dir), "auth.logout") == nil {
		t.Fatal("a real sign-out is recorded")
	}

	// A logout with no valid cookie is a no-op and isn't worth an entry.
	before := len(auditRows(t, dir))
	c.PostJSON("/api/logout", core.Obj{}).AssertStatus(200)
	if after := len(auditRows(t, dir)); after != before {
		t.Fatalf("an anonymous logout wrote %d audit rows", after-before)
	}
}

/* ---------- POST /api/logout/all ---------- */

func TestLogoutAllEndsEverySessionAndToken(t *testing.T) {
	users := `{"id":"u1","name":"One","created":"2026-01-01T00:00:00.000Z"},{"id":"u2","name":"Two","created":"2026-01-01T00:00:00.000Z"}`
	db := dbDoc(users, `,"creds":[],"invites":[],`+
		`"subs":[{"endpoint":"https://push/u1","userId":"u1"},{"endpoint":"https://push/u2","userId":"u2"}],`+
		`"apiTokens":[{"id":"t1","userId":"u1","h":"x"},{"id":"t2","userId":"u2","h":"y"}]`)
	c, dir := start(t, map[string]string{"AUDIT_LOG": "1"}, db, "")

	c.PostJSON("/api/logout/all", core.Obj{}).AssertStatus(401).
		AssertJSON(map[string]any{"error": "not signed in"})

	// An unredeemed pairing code is a session-in-waiting for this account.
	pairing := platform.NewPairing("u1")
	old := core.MakeSession(core.UserByID("u1"), "c", 0)
	res := c.WithHeader("Cookie", core.CookieName()+"="+old).PostJSON("/api/logout/all", core.Obj{}).AssertStatus(200)
	is(t, "body", res.JSON[map[string]any](), map[string]any{"ok": true})
	assertCleared(t, res.Header.Values("Set-Cookie"))

	// The session version moved, so the cookie it was called with is worthless now.
	if got := core.SessionVersion(core.UserByID("u1")); got != 1 {
		t.Fatalf("session version %v", got)
	}
	c.WithHeader("Cookie", core.CookieName()+"="+old).Get("/api/me").AssertStatus(401)

	onDisk := readJSON(t, filepath.Join(dir, "db.json"))
	if got := core.SessionVersion(core.Records(onDisk["users"])[0]); got != 1 {
		t.Fatalf("saved session version %v", got)
	}
	is(t, "tokens after sign out everywhere", ids(core.Records(onDisk["apiTokens"]), "userId"), []string{"u2"})
	is(t, "subscriptions after sign out everywhere", ids(core.Records(onDisk["subs"]), "userId"), []string{"u2"})
	if platform.TakePairing(pairing) != nil {
		t.Fatal("an unredeemed pairing code goes with the session")
	}
	if findAudit(auditRows(t, dir), "auth.logout.all") == nil {
		t.Fatal("sign out everywhere is recorded")
	}
}

/* ---------- POST /api/account/delete ---------- */

const GOOD = "correct horse battery staple"

var (
	pwOnce sync.Once
	pwHash string
)

func goodHash(t *testing.T) string {
	t.Helper()
	pwOnce.Do(func() { pwHash, _ = password.HashPassword(GOOD) })
	if pwHash == "" {
		t.Fatal("could not hash the fixture password")
	}
	return pwHash
}

// usersOf is the JS fixture: an admin, a second admin, a plain profile and a passkey-only one.
func usersOf(t *testing.T, names ...string) string {
	t.Helper()
	all := map[string]string{
		"admin":  `{"id":"u_adm_1","name":"Adminna","created":"2026-01-01T00:00:00.000Z","admin":true,"pw":{"h":"%s","set":"2026-01-01T00:00:00.000Z"}}`,
		"admin2": `{"id":"u_adm_2","name":"Second","created":"2026-01-01T00:00:00.000Z","admin":true,"pw":{"h":"%s","set":"2026-01-01T00:00:00.000Z"}}`,
		"user":   `{"id":"u_usr_1","name":"Mallory","created":"2026-01-01T00:00:00.000Z","invitedBy":"CODE1","pw":{"h":"%s","set":"2026-01-01T00:00:00.000Z"}}`,
		"nopw":   `{"id":"u_nopw","name":"Keyonly","created":"2026-01-01T00:00:00.000Z"}`,
	}
	rows := []string{}
	for _, n := range names {
		row := all[n]
		if strings.Contains(row, "%s") {
			row = fmt.Sprintf(row, goodHash(t))
		}
		rows = append(rows, row)
	}
	return strings.Join(rows, ",")
}

func deleteEnv(env map[string]string) map[string]string {
	out := map[string]string{"PASSWORD_LOGIN": "1", "AUDIT_LOG": "1"}
	for k, v := range env {
		out[k] = v
	}
	return out
}

// deleteApp seeds the JS fixture and returns the app, its data directory and the delete call.
func deleteApp(t *testing.T, names ...string) (*laraveltest.Client, string, func(*laraveltest.Client, string, core.Obj) *webtest.Response) {
	c, dir := start(t, deleteEnv(nil), dbDoc(usersOf(t, names...),
		`,"creds":[{"id":"c-user","userId":"u_usr_1","publicKey":"x"},{"id":"c-admin","userId":"u_adm_1","publicKey":"y"}],`+
			`"subs":[{"endpoint":"https://push/user","userId":"u_usr_1"},{"endpoint":"https://push/admin","userId":"u_adm_1"}],`+
			`"invites":[{"code":"CODE1","usedBy":"u_usr_1"}]`), "")
	write(t, filepath.Join(dir, "state-u_usr_1.json"), `{"unit":"kg","workouts":[],"_rev":3}`)
	write(t, filepath.Join(dir, "state-u_adm_1.json"), `{"unit":"kg","workouts":[],"_rev":3}`)
	del := func(c *laraveltest.Client, uid string, body core.Obj) *webtest.Response {
		return cookie(c, uid).WithHeader("Origin", "http://localhost:8080").PostJSON("/api/account/delete", body)
	}
	return c, dir, del
}

func TestAccountDeleteRemovesEverything(t *testing.T) {
	c, dir, del := deleteApp(t, "admin", "user")
	res := del(c, "u_usr_1", core.Obj{"name": "Mallory", "current": GOOD})
	res.AssertStatus(200)
	is(t, "body", res.JSON[map[string]any](), map[string]any{"ok": true})
	assertCleared(t, res.Header.Values("Set-Cookie"))

	db := readJSON(t, filepath.Join(dir, "db.json"))
	is(t, "the user is gone", ids(core.Records(db["users"]), "id"), []string{"u_adm_1"})
	is(t, "their passkeys are gone", ids(core.Records(db["creds"]), "userId"), []string{"u_adm_1"})
	is(t, "their push subscriptions are gone", ids(core.Records(db["subs"]), "userId"), []string{"u_adm_1"})
	if _, err := os.Stat(filepath.Join(dir, "state-u_usr_1.json")); !os.IsNotExist(err) {
		t.Fatal("their history is gone")
	}
	if _, err := os.Stat(filepath.Join(dir, "state-u_adm_1.json")); err != nil {
		t.Fatal("nobody else's is touched")
	}
	is(t, "the code they joined with stays burned", core.Str(core.Records(db["invites"])[0], "usedBy"), "u_usr_1")

	c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.Obj{"id": "u_usr_1", "name": "Mallory"}, "c", 0)).
		Get("/api/me").AssertStatus(401)
	ev := findAudit(auditRows(t, dir), "auth.account.delete")
	if ev == nil {
		t.Fatal("audited")
	}
	is(t, "audit uid", core.Str(ev, "uid"), "u_usr_1")
	is(t, "audit name, since the id stops meaning anything", core.Str(ev, "name"), "Mallory")
}

func TestAccountDeleteNeedsTheNameTypedBack(t *testing.T) {
	c, _, del := deleteApp(t, "admin", "user")
	// Checked before the proof: a wrong name costs no password check, even with the right one.
	for _, body := range []core.Obj{{}, {"name": ""}, {"name": "mallory", "current": GOOD}, {"name": "Adminna", "current": GOOD}, {"name": 42.0}} {
		res := del(c, "u_usr_1", body)
		res.AssertStatus(400)
		is(t, fmt.Sprintf("code for %v", body), res.JSON[map[string]any]()["code"], "confirm-name")
	}
	if got := len(core.Users()); got != 2 {
		t.Fatalf("nothing was removed: %d users", got)
	}
	// Spaces around it are a keyboard's, not a different name.
	del(c, "u_usr_1", core.Obj{"name": " Mallory ", "current": GOOD}).AssertStatus(200)
}

func TestAccountDeleteNeedsASessionAndRefusesAnotherOrigin(t *testing.T) {
	c, _, _ := deleteApp(t, "admin", "user")
	c.WithHeader("Origin", "http://localhost:8080").
		PostJSON("/api/account/delete", core.Obj{"name": "Mallory"}).AssertStatus(401)
	cookie(c, "u_usr_1").WithHeader("Origin", "https://evil.example").
		PostJSON("/api/account/delete", core.Obj{"name": "Mallory"}).AssertStatus(403)
	if got := len(core.Users()); got != 2 {
		t.Fatalf("nothing was removed: %d users", got)
	}
}

func TestTheLastAdminCannotLeaveWhileOthersRemain(t *testing.T) {
	c, _, del := deleteApp(t, "admin", "user")
	// Refused before any proof is asked.
	is(t, "no proof", del(c, "u_adm_1", core.Obj{"name": "Adminna"}).JSON[map[string]any]()["code"], "last-admin")
	res := del(c, "u_adm_1", core.Obj{"name": "Adminna", "current": GOOD})
	res.AssertStatus(409)
	is(t, "code", res.JSON[map[string]any]()["code"], "last-admin")
	if got := len(core.Users()); got != 2 {
		t.Fatalf("nothing was removed: %d users", got)
	}
}

func TestAnAdminCanLeaveWhileAnotherAdminRemains(t *testing.T) {
	c, _, del := deleteApp(t, "admin", "admin2", "user")
	del(c, "u_adm_1", core.Obj{"name": "Adminna", "current": GOOD}).AssertStatus(200)
	is(t, "users left", ids(core.Users(), "id"), []string{"u_adm_2", "u_usr_1"})
}

func TestTheOnlyProfileCanDeleteItself(t *testing.T) {
	c, dir, del := deleteApp(t, "admin")
	del(c, "u_adm_1", core.Obj{"name": "Adminna", "current": GOOD}).AssertStatus(200)
	if got := len(core.Users()); got != 0 {
		t.Fatalf("users left: %d", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "state-u_adm_1.json")); !os.IsNotExist(err) {
		t.Fatal("their history is gone")
	}
}

func TestPairedPhoneProof(t *testing.T) {
	c, dir, _ := deleteApp(t, "admin", "user", "nopw")
	phone := func(uid string, body core.Obj) *webtest.Response {
		return bearer(c, uid, 30).PostJSON("/api/account/delete", body)
	}

	// A profile with a password sends it from the phone like from anywhere else.
	without := phone("u_usr_1", core.Obj{"name": "Mallory"})
	without.AssertStatus(403)
	is(t, "code", without.JSON[map[string]any]()["code"], "current-required")
	is(t, "wrong", phone("u_usr_1", core.Obj{"name": "Mallory", "current": "not the password at all"}).JSON[map[string]any]()["code"], "current-wrong")
	if got := len(core.Users()); got != 3 {
		t.Fatalf("nothing was removed: %d users", got)
	}
	// The name still comes first.
	is(t, "name", phone("u_nopw", core.Obj{"name": "keyonly"}).JSON[map[string]any]()["code"], "confirm-name")

	// Passkey-only: the phone cannot hold a passkey for the server, so the pairing proves it.
	phone("u_nopw", core.Obj{"name": "Keyonly"}).AssertStatus(200)
	is(t, "audit", core.Str(findAudit(auditRows(t, dir), "auth.account.delete"), "msg"), "device")
	phone("u_usr_1", core.Obj{"name": "Mallory", "current": GOOD}).AssertStatus(200)
}

func TestABrowserNeverGetsThePhonesPass(t *testing.T) {
	c, _, del := deleteApp(t, "admin", "nopw")
	res := del(c, "u_nopw", core.Obj{"name": "Keyonly"})
	res.AssertStatus(403)
	is(t, "code", res.JSON[map[string]any]()["code"], "passkey-required")
	if got := len(core.Users()); got != 2 {
		t.Fatalf("nothing was removed: %d users", got)
	}

	// A cookie replayed as a Bearer is still a cookie: the fourth field says `c`.
	asCookie := c.WithHeader("Authorization", "Bearer "+
		core.Sign(fmt.Sprintf("u_nopw:%d:0:c", int64(core.NowMs())+86400000))).
		PostJSON("/api/account/delete", core.Obj{"name": "Keyonly"})
	asCookie.AssertStatus(403)
	is(t, "cookie as bearer", asCookie.JSON[map[string]any]()["code"], "passkey-required")
	// A token the pairing made (`b`) still carries the device pass.
	c.WithHeader("Authorization", "Bearer "+
		core.Sign(fmt.Sprintf("u_nopw:%d:0:b", int64(core.NowMs())+86400000))).
		PostJSON("/api/account/delete", core.Obj{"name": "Keyonly"}).AssertStatus(200)
}

func TestAccountDeleteNeedsProofThatTheOwnerIsHere(t *testing.T) {
	c, dir, del := deleteApp(t, "admin", "user", "nopw")
	is(t, "missing", del(c, "u_usr_1", core.Obj{"name": "Mallory"}).JSON[map[string]any]()["code"], "current-required")
	is(t, "wrong", del(c, "u_usr_1", core.Obj{"name": "Mallory", "current": "not the password at all"}).JSON[map[string]any]()["code"], "current-wrong")
	// No password, so only a passkey can say it is them.
	is(t, "passkey-required", del(c, "u_nopw", core.Obj{"name": "Keyonly", "current": GOOD}).JSON[map[string]any]()["code"], "passkey-required")
	bogus := del(c, "u_nopw", core.Obj{"name": "Keyonly", "cid": "nope", "credential": core.Obj{"id": "x", "response": core.Obj{}}})
	bogus.AssertStatus(403)
	is(t, "passkey", bogus.JSON[map[string]any]()["code"], "passkey")

	if got := len(core.Users()); got != 3 {
		t.Fatalf("nothing was removed: %d users", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "state-u_usr_1.json")); err != nil {
		t.Fatal("their history is still there")
	}
	fails := 0
	for _, r := range auditRows(t, dir) {
		if core.Str(r, "ev") == "auth.proof.fail" {
			if core.Str(r, "act") != "account-delete" {
				t.Fatalf("a refused proof for something else: %v", r)
			}
			fails++
		}
	}
	if fails < 2 {
		t.Fatalf("refused proofs logged: %d", fails)
	}
	if findAudit(auditRows(t, dir), "auth.account.delete") != nil {
		t.Fatal("nothing was deleted")
	}
}

func TestWithPasswordSignInOffAPasswordProvesNothing(t *testing.T) {
	c, _ := start(t, map[string]string{"PASSWORD_LOGIN": "", "AUDIT_LOG": "1"}, dbDoc(usersOf(t, "admin", "user"), ""), "")
	res := cookie(c, "u_usr_1").PostJSON("/api/account/delete", core.Obj{"name": "Mallory", "current": GOOD})
	res.AssertStatus(403)
	is(t, "code", res.JSON[map[string]any]()["code"], "passkey-required")
	if got := len(core.Users()); got != 2 {
		t.Fatalf("nothing was removed: %d users", got)
	}
}
