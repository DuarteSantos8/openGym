/*
The password routes, ported from api/test/server-password.test.js and the cases of
api/test/server-email.test.js, server-first-user-admin.test.js and server-db-unreadable.test.js
that belong to them. Passkey ceremonies (and /api/me, /api/config) belong to other units, so a
step-up is not exercised here: ProveOwner itself is tested in app/platform, and these tests stand in
for it with a session cookie and the current password.
*/
package passwordroutes_test

import (
	"crypto/rand"
	"encoding/base64"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"
	"golang.org/x/crypto/scrypt"

	"app/core"
	"app/password"
	"app/passwordroutes"
	"app/platform"
	"app/tests"
)

const (
	good = "correct horse battery staple"
	next = "a much better passphrase"

	// the alphabet a reset code is drawn from (password.js ALPHABET: no 0/O/1/I)
	resetCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
)

var (
	hashOnce sync.Once
	goodHash string
)

// hash is one real hash of good, made once: every seeded profile that "has a password" shares it.
func hash(t *testing.T) string {
	t.Helper()
	hashOnce.Do(func() {
		h, err := password.HashPassword(good)
		if err != nil {
			t.Errorf("hashing the fixture: %v", err)
			return
		}
		goodHash = h
	})
	if goodHash == "" {
		t.Fatal("no hash")
	}
	return goodHash
}

// app builds the API with only these routes (PASSWORD_LOGIN on) and seeds db.json.
func app(t *testing.T, env map[string]string, db core.Obj) *laraveltest.Client {
	t.Helper()
	vars := map[string]string{"PASSWORD_LOGIN": "1", "TRUST_PROXY": "1"}
	for k, v := range env {
		vars[k] = v
	}
	a := tests.NewWith(t, vars, passwordroutes.Routes)
	for name, rows := range db {
		for _, r := range rows.(core.Arr) {
			core.Append(name, r.(core.Obj))
		}
	}
	if err := core.SaveDB(); err != nil {
		t.Fatal(err)
	}
	return a
}

func withPassword(t *testing.T, id, name string, extra core.Obj) core.Obj {
	t.Helper()
	u := core.Obj{"id": id, "name": name, "created": core.ISO(core.NowMs()),
		"pw": core.Obj{"h": hash(t), "set": core.ISO(core.NowMs())}}
	for k, v := range extra {
		u[k] = v
	}
	return u
}

func user(id, name string, extra core.Obj) core.Obj {
	u := core.Obj{"id": id, "name": name, "created": core.ISO(core.NowMs())}
	for k, v := range extra {
		u[k] = v
	}
	return u
}

// browser is a request from ip with a cookie jar of its own and, when c is not "", a session.
// The address is the socket peer: Laravel strips X-Forwarded-For from a peer it doesn't trust as a
// proxy, so a feature test cannot present one (see NEEDS: the bootstrap's proxy list).
func browser(a *laraveltest.Client, ip, c string) *laraveltest.Client {
	b := a.NewBrowser().WithIP(ip)
	if c != "" {
		b = b.WithHeader("Cookie", c)
	}
	return b
}

func cookieOf(u core.Obj) string {
	return core.CookieName() + "=" + core.MakeSession(u, "c", 0)
}

// minted is the session token a sign-in answered with, or "".
func minted(t *testing.T, res *webtest.Response) string {
	t.Helper()
	for _, line := range res.Header.Values("Set-Cookie") {
		if rest, ok := strings.CutPrefix(line, core.CookieName()+"="); ok {
			if tok, _, _ := strings.Cut(rest, ";"); tok != "" {
				return tok
			}
		}
	}
	return ""
}

func body(t *testing.T, res *webtest.Response, status int) map[string]any {
	t.Helper()
	if res.Status != status {
		t.Fatalf("status %d, want %d: %s", res.Status, status, res.Body)
	}
	return res.JSON[map[string]any]()
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %#v, want %#v", what, got, want)
	}
}

// login is one sign-in from the given address.
func login(a *laraveltest.Client, name, pw, ip string) *webtest.Response {
	return browser(a, ip, "").PostJSON("/api/login/password", core.Obj{"name": name, "password": pw})
}

func TestEveryRouteIs404WithPasswordLoginOff(t *testing.T) {
	a := app(t, map[string]string{"PASSWORD_LOGIN": ""}, core.Obj{
		"users": core.Arr{user("u1", "Ana", nil)},
	})
	c := cookieOf(core.UserByID("u1"))
	routes := [][2]string{
		{"POST", "/api/login/password"}, {"POST", "/api/register/password"}, {"POST", "/api/login/password-reset"},
		{"GET", "/api/account/password"}, {"POST", "/api/account/password"}, {"DELETE", "/api/account/password"},
		{"POST", "/api/account/email"}, {"DELETE", "/api/account/email"}, {"POST", "/api/admin/user/password-reset"},
	}
	payload := core.Obj{"name": "Ana", "password": good}
	for _, r := range routes {
		b := browser(a, "198.51.100.1", c)
		var res *webtest.Response
		switch r[0] {
		case "GET":
			res = b.Get(r[1])
		case "DELETE":
			res = b.DeleteJSON(r[1], payload)
		default:
			res = b.PostJSON(r[1], payload)
		}
		is(t, r[0]+" "+r[1], res.Status, 404)
	}
	// Nothing is counted against the burst budget either: past sixty of them is still a 404.
	for i := 0; i < 70; i++ {
		is(t, "a flood is 404s", browser(a, "198.51.100.2", "").PostJSON("/api/login/password", core.Obj{}).Status, 404)
	}
}

func TestSignInAnswersAndTheWrongPasswordLooksTheSame(t *testing.T) {
	a := app(t, nil, core.Obj{
		"users": core.Arr{withPassword(t, "u1", "Ana Lu", nil), user("u2", "Bea", nil)},
	})
	res := login(a, "  ANA lu ", good, "198.51.100.2")
	b := body(t, res, 200)
	signedIn := b["user"].(map[string]any)
	is(t, "user", signedIn["id"], "u1")
	is(t, "the display name, not the typed one", signedIn["name"], "Ana Lu")
	is(t, "not an admin", signedIn["admin"], false)
	raw := res.Header.Get("Set-Cookie")
	if !strings.Contains(raw, "HttpOnly") || !strings.Contains(raw, "SameSite=Lax") || strings.Contains(raw, "Secure") {
		t.Fatalf("cookie shape %q", raw)
	}
	is(t, "the cookie signs a request in", browser(a, "198.51.100.2", cookieOf(core.UserByID("u1"))).Get("/api/account/password").Status, 200)

	for _, c := range []struct{ name, pw, ip string }{
		{"Ana Lu", "not the password at all", "198.51.100.3"},
		{"Nobody", "not the password at all", "198.51.100.4"},
		{"Bea", "not the password at all", "198.51.100.5"}, // exists, never set a password
	} {
		r := login(a, c.name, c.pw, c.ip)
		b := body(t, r, 401)
		is(t, "the same answer for every miss", b["error"], "wrong name or password")
		is(t, "and the same code", b["code"], "bad-credentials")
		is(t, "no cookie", minted(t, r), "")
	}
	is(t, "no name", body(t, login(a, "", good, "198.51.100.6"), 400)["code"], "missing")
	is(t, "no password", body(t, browser(a, "198.51.100.6", "").PostJSON("/api/login/password", core.Obj{"name": "Ana Lu"}), 400)["code"], "missing")

	// The log names the account behind a wrong password, and never what was typed as a name.
	fails := 0
	ok := false
	for _, e := range platform.AuditLines() {
		switch e["ev"] {
		case "auth.password.ok":
			ok = e["uid"] == "u1"
		case "auth.password.fail":
			fails++
			if e["msg"] == "bad-password" {
				is(t, "the wrong password names the account", e["uid"], "u1")
			}
			if name, isString := e["name"].(string); isString && strings.HasPrefix(name, "Nobody") {
				t.Fatalf("the typed name reached the log: %v", e)
			}
		}
	}
	is(t, "the sign-in was logged", ok, true)
	is(t, "three failures logged", fails, 3)
}

func TestUnknownNameCostsTheSameWork(t *testing.T) {
	a := app(t, nil, core.Obj{"users": core.Arr{withPassword(t, "u1", "Ana", nil)}})
	measure := func(name, ip string) time.Duration {
		start := time.Now()
		if res := login(a, name, "not the password at all", ip); res.Status != 401 {
			t.Fatalf("%s: %s", name, res.Body)
		}
		return time.Since(start)
	}
	for i := 0; i < 3; i++ {
		known := measure("Ana", "198.51.100.10")
		unknown := measure("Nobody"+strings.Repeat("x", i), "198.51.100.11")
		// Both run scrypt (a missing hash runs the dummy), so neither is a quick answer.
		if known < 5*time.Millisecond || unknown < 5*time.Millisecond {
			t.Fatalf("too quick to have hashed: %v known, %v unknown", known, unknown)
		}
		if unknown < known/4 {
			t.Fatalf("an unknown name answered in %v against %v", unknown, known)
		}
	}
}

func TestThrottlePausesTheNameAndTheAddress(t *testing.T) {
	a := app(t, nil, core.Obj{
		"users": core.Arr{withPassword(t, "u1", "Ana", nil), withPassword(t, "u2", "Other", nil)},
	})
	for i := 0; i < 5; i++ {
		is(t, "free guesses", login(a, "ana", "wrong password "+strconv.Itoa(i), "198.51.100."+strconv.Itoa(20+i)).Status, 401)
	}
	// The sixth still gets its answer and starts the pause; after that even the right password,
	// from another address, waits.
	is(t, "the sixth starts the pause", login(a, "ana", "wrong password 6", "198.51.100.30").Status, 401)
	r := login(a, "Ana", good, "198.51.100.31")
	b := body(t, r, 429)
	is(t, "locked", b["code"], "locked")
	if _, numeric := b["retryAfter"].(float64); !numeric {
		t.Fatalf("retryAfter %v", b["retryAfter"])
	}
	if after, _ := strconv.Atoi(r.Header.Get("Retry-After")); after <= 0 || after > 3600 {
		t.Fatalf("Retry-After %q", r.Header.Get("Retry-After"))
	}
	// A name nobody has pauses exactly the same way, so a 429 does not reveal that a name exists.
	for i := 0; i < 6; i++ {
		login(a, "ghost", "wrong password", "198.51.100."+strconv.Itoa(40+i))
	}
	is(t, "an unknown name locks too", login(a, "ghost", good, "198.51.100.50").Status, 429)

	// Twenty failures from one address pause that address for every name.
	for i := 0; i < 21; i++ {
		if r := login(a, "name"+strconv.Itoa(i), "wrong password", "203.0.113.7"); r.Status != 401 {
			t.Fatalf("address guess %d: %s", i, r.Body)
		}
	}
	is(t, "the address is paused", login(a, "Other", good, "203.0.113.7").Status, 429)
	is(t, "another address is not", login(a, "Other", good, "203.0.113.8").Status, 200)

	throttled := false
	for _, e := range platform.AuditLines() {
		if e["ev"] == "auth.throttled" && e["msg"] == "password" {
			throttled = true
		}
	}
	if !throttled {
		t.Fatal("no auth.throttled line")
	}
}

func TestRegistrationPolicyInviteAndNames(t *testing.T) {
	a := app(t, map[string]string{"INVITE_ONLY": "1"}, core.Obj{
		"users":   core.Arr{withPassword(t, "u1", "Ana", nil), user("u2", "Bea", nil)},
		"invites": core.Arr{core.Obj{"code": "INVITE1", "created": core.ISO(core.NowMs())}},
	})
	reg := func(b core.Obj, ip string) *webtest.Response {
		return browser(a, ip, "").PostJSON("/api/register/password", b)
	}
	is(t, "no invite", body(t, reg(core.Obj{"name": "Cleo", "password": good}, "198.51.100.80"), 403)["code"], "invite")
	is(t, "a wrong invite", reg(core.Obj{"name": "Cleo", "password": good, "code": "WRONG"}, "198.51.100.80").Status, 403)
	is(t, "too short", body(t, reg(core.Obj{"name": "Cleo", "password": "short", "code": "invite1"}, "198.51.100.80"), 400)["code"], "too-short")
	is(t, "too common", body(t, reg(core.Obj{"name": "Cleo", "password": "Password123!", "code": "invite1"}, "198.51.100.80"), 400)["code"], "too-common")
	is(t, "the name as a password", body(t, reg(core.Obj{"name": "Cleo", "password": "cleo.2024.2024", "code": "invite1"}, "198.51.100.80"), 400)["code"], "too-common")
	is(t, "a name another password holder has", reg(core.Obj{"name": "ANA", "password": good, "code": "invite1"}, "198.51.100.80").Status, 409)

	res := reg(core.Obj{"name": "Cleo", "password": good, "code": "invite1"}, "198.51.100.80")
	created := body(t, res, 200)["user"].(map[string]any)
	cleo := core.UserByID(created["id"].(string))
	if cleo == nil {
		t.Fatal("the profile was not stored")
	}
	if h := core.Str(core.Sub(cleo, "pw"), "h"); !strings.HasPrefix(h, "$scrypt$v=1$ln=15,r=8,p=1$") {
		t.Fatalf("stored hash %q", h)
	}
	if raw, _ := core.Marshal(core.DB); strings.Contains(string(raw), good) {
		t.Fatal("the password itself is stored")
	}
	is(t, "the invite was burned", core.Str(core.Table("invites")[0].(core.Obj), "usedBy"), core.Str(cleo, "id"))
	is(t, "the invite code was recorded", core.Str(cleo, "invitedBy"), "INVITE1")
	is(t, "a cookie", minted(t, res) != "", true)
	is(t, "the code is spent", reg(core.Obj{"name": "Dora", "password": good, "code": "INVITE1"}, "198.51.100.81").Status, 403)

	// A name that only a passkey profile has is free to take; the two never meet at sign-in.
	a2 := app(t, map[string]string{"INVITE_ONLY": ""}, core.Obj{"users": core.Arr{user("u2", "Bea", nil)}})
	is(t, "a free name", browser(a2, "198.51.100.82", "").PostJSON("/api/register/password", core.Obj{"name": "bea", "password": good}).Status, 200)
}

func TestRegistrationEmailAndFirstUserAdmin(t *testing.T) {
	a := app(t, map[string]string{"FIRST_USER_ADMIN": "1"}, core.Obj{
		"users": core.Arr{withPassword(t, "u1", "Ana", core.Obj{"email": "ana@example.com"})},
	})
	reg := func(b core.Obj, ip string) *webtest.Response {
		return browser(a, ip, "").PostJSON("/api/register/password", b)
	}
	is(t, "an address in use", body(t, reg(core.Obj{"name": "Dee", "password": good, "email": "Ana@Example.com"}, "198.51.100.150"), 409)["code"], "email-taken")
	is(t, "a name that is one", body(t, reg(core.Obj{"name": "ana@example.com", "password": good}, "198.51.100.151"), 409)["code"], "name-taken")
	is(t, "not an address", body(t, reg(core.Obj{"name": "Dee", "password": good, "email": "nope"}, "198.51.100.152"), 400)["code"], "email-invalid")
	is(t, "nothing was created", len(core.Users()), 1)

	res := reg(core.Obj{"name": "Dee", "password": good, "email": " Dee@Example.com "}, "198.51.100.153")
	created := body(t, res, 200)["user"].(map[string]any)
	dee := core.UserByID(created["id"].(string))
	is(t, "the address is stored folded", core.Str(dee, "email"), "dee@example.com")
	is(t, "the instance already had a profile, so no admin", created["admin"], false)
	is(t, "the new address signs in", login(a, "dee@example.com", good, "198.51.100.154").Status, 200)

	// The first profile on an instance with none is its admin.
	a2 := app(t, map[string]string{"FIRST_USER_ADMIN": "1"}, core.Obj{})
	firstName := body(t, browser(a2, "198.51.100.155", "").PostJSON("/api/register/password", core.Obj{"name": "Ana", "password": good}), 200)
	is(t, "the first profile is the admin", firstName["user"].(map[string]any)["admin"], true)
	second := body(t, browser(a2, "198.51.100.156", "").PostJSON("/api/register/password", core.Obj{"name": "Bea", "password": good}), 200)
	is(t, "the second is not", second["user"].(map[string]any)["admin"], false)
	if _, has := core.UserByID(second["user"].(map[string]any)["id"].(string))["admin"]; has {
		t.Fatal("a plain profile carries no admin field")
	}
	found := false
	for _, e := range platform.AuditLines() {
		if e["ev"] == "admin.first-user" {
			found = true
		}
	}
	if !found {
		t.Fatal("no admin.first-user line")
	}
}

func TestAccountPasswordStatusChangeAndRemoval(t *testing.T) {
	ana := withPassword(t, "u1", "Ana", core.Obj{"email": "ana@example.com"})
	a := app(t, nil, core.Obj{
		"users": core.Arr{ana, user("u2", "Bea", nil)},
		"creds": core.Arr{core.Obj{"id": "c2", "userId": "u2", "publicKey": "x", "counter": 0.0}},
	})
	c := cookieOf(ana)

	b := body(t, browser(a, "198.51.100.90", c).Get("/api/account/password"), 200)
	is(t, "set", b["set"], true)
	is(t, "no passkeys", b["passkeys"], float64(0))
	is(t, "name", b["name"], "Ana")
	is(t, "not taken", b["nameTaken"], false)
	is(t, "the owner's own address", b["email"], "ana@example.com")
	if b["setAt"] == nil || b["setAt"] == "" {
		t.Fatalf("setAt is %v", b["setAt"])
	}

	// A profile with no password and no passkey keeps its password, and is told to use a passkey.
	bea := cookieOf(core.UserByID("u2"))
	b = body(t, browser(a, "198.51.100.90", bea).Get("/api/account/password"), 200)
	is(t, "no password yet", b["set"], false)
	is(t, "no setAt", b["setAt"], nil)
	is(t, "no address", b["email"], nil)
	is(t, "one passkey", b["passkeys"], float64(1))
	is(t, "set needs a proof", body(t, browser(a, "198.51.100.90", bea).PostJSON("/api/account/password", core.Obj{"next": good}), 403)["code"], "passkey-required")

	// Changing it takes the current password and ends every other session.
	is(t, "current-required", body(t, browser(a, "198.51.100.100", c).PostJSON("/api/account/password", core.Obj{"next": next}), 403)["code"], "current-required")
	is(t, "current-wrong", body(t, browser(a, "198.51.100.100", c).PostJSON("/api/account/password", core.Obj{"next": next, "current": "not it at all"}), 403)["code"], "current-wrong")
	res := browser(a, "198.51.100.100", c).PostJSON("/api/account/password", core.Obj{"next": next, "current": good})
	is(t, "changed", body(t, res, 200)["ok"], true)
	is(t, "the session version moved", core.Num(core.UserByID("u1"), "sv"), float64(1))
	fresh := core.CookieName() + "=" + minted(t, res)
	is(t, "the old session ended", browser(a, "198.51.100.100", c).Get("/api/account/password").Status, 401)
	is(t, "this one carries on", browser(a, "198.51.100.100", fresh).Get("/api/account/password").Status, 200)
	is(t, "the old password is gone", login(a, "Ana", good, "198.51.100.100").Status, 401)
	is(t, "the new one works", login(a, "Ana", next, "198.51.100.100").Status, 200)

	// The last way in is never removed, and only then is the proof asked for.
	only := cookieOf(core.UserByID("u1"))
	is(t, "last-way-in", body(t, browser(a, "198.51.100.130", only).DeleteJSON("/api/account/password", core.Obj{"current": next}), 409)["code"], "last-way-in")
	is(t, "nothing to remove on a profile without a password", body(t, browser(a, "198.51.100.130", bea).DeleteJSON("/api/account/password", core.Obj{}), 200)["ok"], true)

	// With a passkey standing by, the password can go after the password proof.
	core.Append("creds", core.Obj{"id": "c1", "userId": "u1", "publicKey": "x", "counter": 0.0})
	is(t, "a stolen cookie alone is not enough", body(t, browser(a, "198.51.100.131", only).DeleteJSON("/api/account/password", core.Obj{}), 403)["code"], "current-required")
	is(t, "removed", body(t, browser(a, "198.51.100.131", only).DeleteJSON("/api/account/password", core.Obj{"current": next}), 200)["ok"], true)
	if _, has := core.UserByID("u1")["pw"]; has {
		t.Fatal("pw is still set")
	}
	is(t, "it no longer signs in", login(a, "Ana", next, "198.51.100.131").Status, 401)
	is(t, "existing sessions are left alone", browser(a, "198.51.100.131", only).Get("/api/account/password").Status, 200)
	found := false
	for _, e := range platform.AuditLines() {
		if e["ev"] == "auth.password.remove" && e["uid"] == "u1" {
			found = true
		}
	}
	if !found {
		t.Fatal("no auth.password.remove line")
	}
}

func TestAccountEmailIsUniqueAndNeedsTheProof(t *testing.T) {
	ana := withPassword(t, "u1", "Ana", nil)
	a := app(t, nil, core.Obj{
		"users": core.Arr{ana, withPassword(t, "u2", "Bea", nil), withPassword(t, "u3", "dj@home.club", nil),
			user("u4", "Cy", core.Obj{"email": "cy@example.com"})},
	})
	anaCookie := cookieOf(ana)
	beaCookie := cookieOf(core.UserByID("u2"))
	set := func(c, ip string, b core.Obj) *webtest.Response {
		return browser(a, ip, c).PostJSON("/api/account/email", b)
	}
	is(t, "signed out", browser(a, "198.51.100.119", "").PostJSON("/api/account/email", core.Obj{"email": "ana@example.com"}).Status, 401)
	is(t, "current-required", body(t, set(anaCookie, "198.51.100.120", core.Obj{"email": "ana@example.com"}), 403)["code"], "current-required")
	is(t, "current-wrong", body(t, set(anaCookie, "198.51.100.121", core.Obj{"email": "ana@example.com", "current": "not it at all"}), 403)["code"], "current-wrong")
	if _, has := core.UserByID("u1")["email"]; has {
		t.Fatal("a refused address was stored")
	}
	b := body(t, set(anaCookie, "198.51.100.122", core.Obj{"email": " Ana@Example.com ", "current": good}), 200)
	is(t, "stored folded", b["email"], "ana@example.com")
	is(t, "in db.json too", core.Str(ana, "email"), "ana@example.com")
	// The same address again is no change and asks for nothing; changing it asks again.
	is(t, "no proof for no change", set(anaCookie, "198.51.100.123", core.Obj{"email": "ANA@example.com"}).Status, 200)
	is(t, "a change asks again", set(anaCookie, "198.51.100.124", core.Obj{"email": "ana2@example.com"}).Status, 403)
	is(t, "changed", body(t, set(anaCookie, "198.51.100.125", core.Obj{"email": "ana2@example.com", "current": good}), 200)["email"], "ana2@example.com")
	is(t, "not an address", body(t, set(anaCookie, "198.51.100.126", core.Obj{"email": "not an address", "current": good}), 400)["code"], "email-invalid")

	// An address is unique across profiles, and never another password holder's name.
	for _, e := range []string{"DJ@home.club", "cy@example.com"} {
		is(t, "taken: "+e, body(t, set(beaCookie, "198.51.100.140", core.Obj{"email": e, "current": good}), 409)["code"], "email-taken")
	}
	is(t, "still unset", core.Str(core.UserByID("u2"), "email"), "")

	// Removing needs the proof as well, by DELETE and by an empty address alike.
	is(t, "DELETE alone", browser(a, "198.51.100.127", anaCookie).DeleteJSON("/api/account/email", core.Obj{}).Status, 403)
	is(t, "an empty address alone", set(anaCookie, "198.51.100.128", core.Obj{"email": ""}).Status, 403)
	is(t, "still there", core.Str(ana, "email"), "ana2@example.com")
	is(t, "removed", body(t, browser(a, "198.51.100.129", anaCookie).DeleteJSON("/api/account/email", core.Obj{"current": good}), 200)["email"], nil)
	if _, has := ana["email"]; has {
		t.Fatal("the address is still on the profile")
	}
	is(t, "nothing to remove asks nothing", body(t, browser(a, "198.51.100.129", anaCookie).DeleteJSON("/api/account/email", core.Obj{}), 200)["email"], nil)

	// A profile name with an "@" in it still signs in by name.
	is(t, "an @ name", login(a, "DJ@home.club", good, "198.51.100.40").Status, 200)
	// `email` means an address and nothing else: the name typed there is not looked up.
	is(t, "an address-only field", browser(a, "198.51.100.41", "").PostJSON("/api/login/password", core.Obj{"email": "Ana", "password": good}).Status, 401)

	evs := []string{}
	for _, e := range platform.AuditLines() {
		if ev, _ := e["ev"].(string); strings.HasPrefix(ev, "auth.email.") && e["ok"] == true {
			evs = append(evs, ev+" "+core.Text(e["uid"])+" "+core.Text(e["msg"]))
		}
	}
	want := []string{
		"auth.email.set u1 password · a…@e…",
		"auth.email.change u1 password · a…@e…",
		"auth.email.remove u1 password",
	}
	if strings.Join(evs, "|") != strings.Join(want, "|") {
		t.Fatalf("the log says %v", evs)
	}
	// Nothing logged the address itself.
	if raw, _ := core.Marshal(platform.AuditLines()); strings.Contains(string(raw), "example.com") {
		t.Fatalf("the address reached the log: %s", raw)
	}
}

func TestAdminResetIssuesAOneTimeCode(t *testing.T) {
	adm := user("adm", "Root", nil)
	a := app(t, map[string]string{"ADMIN_UIDS": "adm"}, core.Obj{
		"users": core.Arr{adm, withPassword(t, "u1", "Ana", nil), user("u2", "Bea", core.Obj{"disabled": true}),
			withPassword(t, "adm2", "Other", core.Obj{"admin": true}), user("u3", "Cleo", nil)},
	})
	adminCookie := cookieOf(adm)
	anaCookie := cookieOf(core.UserByID("u1"))
	reset := func(c, ip, id string) *webtest.Response {
		return browser(a, ip, c).PostJSON("/api/admin/user/password-reset", core.Obj{"id": id})
	}
	is(t, "a non-admin", reset(anaCookie, "198.51.100.140", "u1").Status, 403)
	is(t, "an admin is refused", body(t, reset(adminCookie, "198.51.100.140", "adm2"), 400)["error"], "an admin sets their own password in Settings")
	is(t, "no such user", reset(adminCookie, "198.51.100.140", "nope").Status, 404)

	issued := body(t, reset(adminCookie, "198.51.100.140", "u1"), 200)
	code, _ := issued["code"].(string)
	if !resetCodeShape(code) {
		t.Fatalf("code %q", code)
	}
	if issued["expires"].(float64) <= core.NowMs()+23*3600000 || issued["expires"].(float64) > core.NowMs()+25*3600000 {
		t.Fatalf("expires %v", issued["expires"])
	}
	is(t, "the name comes back", issued["name"], "Ana")
	stored := core.UserByID("u1")
	if raw, _ := core.Marshal(stored); strings.Contains(string(raw), code) {
		t.Fatal("only a hash of the code is kept")
	}
	if _, has := stored["pw"]; has {
		t.Fatal("the old password survives the reset")
	}
	is(t, "every session ended", core.Num(stored, "sv"), float64(1))
	is(t, "the old password is gone", login(a, "Ana", good, "198.51.100.140").Status, 401)
	is(t, "the old session too", browser(a, "198.51.100.140", anaCookie).Get("/api/account/password").Status, 401)

	redeem := func(b core.Obj, ip string) *webtest.Response {
		return browser(a, ip, "").PostJSON("/api/login/password-reset", b)
	}
	is(t, "a wrong code", body(t, redeem(core.Obj{"name": "Ana", "code": "ZZZZ-ZZZZ-ZZZZ", "next": next}, "198.51.100.141"), 400)["code"], "reset-invalid")
	is(t, "a weak password does not use the code", body(t, redeem(core.Obj{"name": "Ana", "code": code, "next": "short"}, "198.51.100.141"), 400)["code"], "too-short")
	res := redeem(core.Obj{"name": "ana", "code": strings.ReplaceAll(strings.ToLower(code), "-", " "), "next": next}, "198.51.100.141")
	is(t, "redeemed", body(t, res, 200)["user"].(map[string]any)["id"], "u1")
	if minted(t, res) == "" {
		t.Fatal("no cookie")
	}
	is(t, "single use", body(t, redeem(core.Obj{"name": "Ana", "code": code, "next": next}, "198.51.100.141"), 400)["code"], "reset-invalid")
	is(t, "the new password signs in", login(a, "Ana", next, "198.51.100.141").Status, 200)

	// A disabled account is refused even with a good code; an expired one is just invalid.
	beaCode := body(t, reset(adminCookie, "198.51.100.140", "u2"), 200)["code"].(string)
	is(t, "disabled", redeem(core.Obj{"name": "Bea", "code": beaCode, "next": next}, "198.51.100.142").Status, 403)
	core.UserByID("u3")["pwReset"] = core.Obj{"h": password.HashResetCode("AAAA-BBBB-CCCC"), "exp": core.NowMs() - 1000, "by": "adm"}
	is(t, "expired", body(t, redeem(core.Obj{"name": "Cleo", "code": "AAAA-BBBB-CCCC", "next": next}, "198.51.100.143"), 400)["code"], "reset-invalid")

	evs := map[string]bool{}
	for _, e := range platform.AuditLines() {
		ev, _ := e["ev"].(string)
		evs[ev] = true
		if ev == "auth.password.reset" && e["ok"] == false && e["msg"] == "reset-invalid" {
			evs["reset-fail"] = true
		}
	}
	for _, ev := range []string{"admin.password.reset", "auth.password.reset", "reset-fail"} {
		if !evs[ev] {
			t.Fatalf("no %s line: %v", ev, evs)
		}
	}
}

// A pending reset keeps the name: the reset removed the password at once, so for the day the code
// is valid the profile counts as a name holder — otherwise anyone could take the name and leave the
// code unredeemable (there is no rename).
func TestAPendingResetHoldsTheName(t *testing.T) {
	adm := user("adm", "Root", nil)
	a := app(t, map[string]string{"ADMIN_UIDS": "adm"}, core.Obj{
		"users": core.Arr{adm, withPassword(t, "u1", "Ana", nil), user("u2", "ANA ", nil),
			user("u3", "Cleo", core.Obj{"pwReset": core.Obj{"h": password.HashResetCode("AAAA-BBBB-CCCC"), "exp": core.NowMs() - 1000, "by": "adm"}})},
	})
	issued := body(t, browser(a, "198.51.100.240", cookieOf(adm)).PostJSON("/api/admin/user/password-reset", core.Obj{"id": "u1"}), 200)
	code := issued["code"].(string)

	squat := browser(a, "198.51.100.240", "").PostJSON("/api/register/password", core.Obj{"name": "ana", "password": good})
	is(t, "the squatter is refused", body(t, squat, 409)["code"], "name-taken")
	is(t, "the other profile sees the name taken", body(t, browser(a, "198.51.100.240", cookieOf(core.UserByID("u2"))).Get("/api/account/password"), 200)["nameTaken"], true)
	// Nor can a second reset hand the name to the other profile.
	is(t, "a reset for the other profile", browser(a, "198.51.100.240", cookieOf(adm)).PostJSON("/api/admin/user/password-reset", core.Obj{"id": "u2"}).Status, 409)

	is(t, "the code still works", browser(a, "198.51.100.241", "").PostJSON("/api/login/password-reset", core.Obj{"name": "Ana", "code": code, "next": next}).Status, 200)
	holders := 0
	for _, u := range core.Users() {
		if platform.HasPassword(u) && strings.EqualFold(strings.TrimSpace(core.Str(u, "name")), "ana") {
			holders++
		}
	}
	is(t, "one password holder named Ana", holders, 1)
	// An expired code holds nothing: that name is free again.
	is(t, "a free name", browser(a, "198.51.100.242", "").PostJSON("/api/register/password", core.Obj{"name": "cleo", "password": good}).Status, 200)
}

func resetCodeShape(code string) bool {
	parts := strings.Split(code, "-")
	if len(parts) != 3 {
		return false
	}
	for _, p := range parts {
		if len(p) != 4 {
			return false
		}
		for _, c := range p {
			if !strings.ContainsRune(resetCodeAlphabet, c) {
				return false
			}
		}
	}
	return true
}

// A sign-in takes the name, the address, or the `identifier` field the app sends, and the reset code
// takes them too (api/test/server-email.test.js).
func TestSignInAndResetTakeTheAddressOrTheIdentifier(t *testing.T) {
	a := app(t, nil, core.Obj{
		"users": core.Arr{withPassword(t, "u1", "Ana", core.Obj{"email": "ana@example.com"})},
	})
	for i, b := range []core.Obj{
		{"identifier": "  ANA@Example.com ", "password": good},
		{"name": "Ana@EXAMPLE.com", "password": good}, // what the app sent before `identifier`
		{"email": "ana@example.com", "password": good},
		{"identifier": "ana", "password": good},
		{"name": "ANA", "password": good},
	} {
		r := browser(a, "198.51.100."+strconv.Itoa(10+i), "").PostJSON("/api/login/password", b)
		is(t, "signed in by "+core.Text(b["identifier"])+core.Text(b["name"])+core.Text(b["email"]),
			body(t, r, 200)["user"].(map[string]any)["id"], "u1")
	}
	// `email` means an address and nothing else: the name typed there is not looked up.
	is(t, "an address-only field",
		browser(a, "198.51.100.20", "").PostJSON("/api/login/password", core.Obj{"email": "Ana", "password": good}).Status, 401)

	// The same fields reach the reset code, the name and the address alike.
	code := "K7WQ-2MZP-4HXA"
	reset := func() core.Obj {
		return core.Obj{"h": password.HashResetCode(code), "exp": core.NowMs() + 3600000, "by": "adm"}
	}
	a2 := app(t, nil, core.Obj{
		"users": core.Arr{user("u1", "Ana", core.Obj{"email": "ana@example.com", "pwReset": reset()})},
	})
	r := browser(a2, "198.51.100.30", "").PostJSON("/api/login/password-reset",
		core.Obj{"identifier": "ANA@example.com", "code": strings.ToLower(code), "next": next})
	is(t, "redeemed by address", body(t, r, 200)["user"].(map[string]any)["id"], "u1")
	is(t, "and the address signs in", login(a2, "ana@example.com", next, "198.51.100.31").Status, 200)

	a3 := app(t, nil, core.Obj{
		"users": core.Arr{user("u1", "Ana", core.Obj{"email": "ana@example.com", "pwReset": reset()})},
	})
	is(t, "redeemed by name", browser(a3, "198.51.100.32", "").PostJSON("/api/login/password-reset",
		core.Obj{"name": "ana", "code": code, "next": next}).Status, 200)
}

// A hash made with older parameters is replaced on the next sign-in, while the password is at hand.
func TestAnOlderHashIsReplacedOnSignIn(t *testing.T) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		t.Fatal(err)
	}
	key, err := scrypt.Key([]byte(good), salt, 1<<14, 8, 1, 32) // ln=14, as an older instance stored it
	if err != nil {
		t.Fatal(err)
	}
	old := "$scrypt$v=1$ln=14,r=8,p=1$" +
		base64.StdEncoding.EncodeToString(salt) + "$" + base64.StdEncoding.EncodeToString(key)
	a := app(t, nil, core.Obj{
		"users": core.Arr{user("u1", "Ana", core.Obj{"pw": core.Obj{"h": old, "set": core.ISO(core.NowMs())}})},
	})
	is(t, "signed in", login(a, "Ana", good, "198.51.100.50").Status, 200)
	h := core.Str(core.Sub(core.UserByID("u1"), "pw"), "h")
	if h == old || !strings.HasPrefix(h, "$scrypt$v=1$ln=15,r=8,p=1$") {
		t.Fatalf("the stored hash was not replaced: %q", h)
	}
	is(t, "the new hash signs in", login(a, "Ana", good, "198.51.100.51").Status, 200)
	is(t, "a wrong password still does not", login(a, "Ana", "not it at all", "198.51.100.52").Status, 401)
}

// On an invite-only instance signup says nothing about addresses without a valid invite, and a
// refusal keeps the invite.
func TestInviteOnlySignUpSaysNothingAboutAddresses(t *testing.T) {
	now := core.ISO(core.NowMs())
	a := app(t, map[string]string{"INVITE_ONLY": "1"}, core.Obj{
		"users": core.Arr{withPassword(t, "u1", "Ana", core.Obj{"email": "ana@example.com"})},
		"invites": core.Arr{
			core.Obj{"code": "GOODCODE", "created": now},
			core.Obj{"code": "USEDCODE", "created": now, "usedBy": "u1"},
			core.Obj{"code": "GONECODE", "created": now, "revoked": true},
		},
	})
	reg := func(code, email, ip string) *webtest.Response {
		return browser(a, ip, "").PostJSON("/api/register/password",
			core.Obj{"name": "Dee", "password": good, "email": email, "code": code})
	}
	for i, code := range []string{"", "NOPE", "USEDCODE", "GONECODE"} {
		for _, email := range []string{"ana@example.com", "free@example.com"} {
			ip := "198.51.100." + strconv.Itoa(170+i)
			is(t, "the answer is about the invite, not the address",
				body(t, reg(code, email, ip), 403)["code"], "invite")
		}
	}
	for _, e := range platform.AuditLines() {
		if e["msg"] == "email-taken" {
			t.Fatalf("an address was answered without a valid code: %v", e)
		}
	}
	// With a valid code the address in use is refused, and the code is still there to use.
	is(t, "in use with a code", body(t, reg("goodcode", "ANA@example.com", "198.51.100.180"), 409)["code"], "email-taken")
	if core.Truthy(core.Table("invites")[0].(core.Obj)["usedBy"]) {
		t.Fatal("the refused sign-up burned the invite")
	}
	res := reg("GOODCODE", "dee@example.com", "198.51.100.181")
	dee := core.UserByID(body(t, res, 200)["user"].(map[string]any)["id"].(string))
	is(t, "the invite is burned by the sign-up that went through",
		core.Str(core.Table("invites")[0].(core.Obj), "usedBy"), core.Str(dee, "id"))
}

// Asking over and over whether an address is in use runs out: 20 free answers, then a pause for the
// address and the account behind it.
func TestInUseAddressAnswersRunOut(t *testing.T) {
	ana := withPassword(t, "u1", "Ana", core.Obj{"email": "ana@example.com"})
	bea := withPassword(t, "u2", "Bea", nil)
	a := app(t, nil, core.Obj{"users": core.Arr{ana, bea}})
	beaCookie := cookieOf(bea)
	set := func(ip string, b core.Obj) *webtest.Response {
		return browser(a, ip, beaCookie).PostJSON("/api/account/email", b)
	}
	ask := core.Obj{"email": "ana@example.com", "current": good}
	for i := 0; i < 21; i++ {
		is(t, "an answer, not a pause", body(t, set("203.0.113.60", ask), 409)["code"], "email-taken")
	}
	is(t, "paused", body(t, set("203.0.113.60", ask), 429)["code"], "locked")
	// Another address of the same account meets the account's pause, before any proof is checked.
	is(t, "the account is paused too", set("203.0.113.61", core.Obj{"email": "ana@example.com"}).Status, 429)
	// Sign-in is not what was paused.
	is(t, "sign-in still answers", login(a, "Bea", good, "203.0.113.60").Status, 200)
}

// A name is matched against sign-in addresses too, so signing up with an address as the name asks
// "is this address in use" — and that costs the same pause as the e-mail field does.
func TestSigningUpWithAnAddressAsTheNameCountsAgainstIt(t *testing.T) {
	a := app(t, nil, core.Obj{
		"users": core.Arr{withPassword(t, "u1", "Ana", core.Obj{"email": "ana@example.com"})},
	})
	ip := "203.0.113.70"
	reg := func() *webtest.Response {
		return browser(a, ip, "").PostJSON("/api/register/password", core.Obj{"name": "ana@example.com", "password": good})
	}
	for i := 0; i < 21; i++ {
		is(t, "in use", body(t, reg(), 409)["code"], "name-taken")
	}
	is(t, "paused", body(t, reg(), 429)["code"], "locked")
}
