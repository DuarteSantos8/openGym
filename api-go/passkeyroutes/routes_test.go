/*
The passkey routes, ported from api/test/server-passkeys.test.js (the sign-up/sign-in half and the
Settings → Passkeys half runs in link_test.go), server-login-csrf.test.js, server-origin-hint.test.js,
server-first-user-admin.test.js and server-anon-flood.test.js's passkey cases.

The authenticator is software: a P-256 key that makes "none" attestations and assertions the way a
browser's would. Sessions come from core.MakeSession where a sign-in route is not what is under test.
*/

package passkeyroutes_test

import (
	"strings"
	"testing"

	"go.laravel.com/webtest"

	"app/core"
	"app/passkeys"
	"app/password"
)

const goodPassword = "correct horse battery staple"

func TestAPasskeyListIsTheCallersOwn(t *testing.T) {
	app := newApp(t, nil)
	a, b, c := newSoftKey(t), newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", nil)
	addCred(t, a, "u1", core.Obj{"name": "Laptop", "created": "2026-09-01T00:00:00.000Z"})
	addCred(t, b, "u2", nil)
	addCred(t, c, "u1", nil)
	saveDB(t)

	status(t, app.WithIP("198.51.100.1").Get("/api/account/passkeys"), 401)

	body := status(t, as(app, "u1", "198.51.100.1").Get("/api/account/passkeys"), 200)
	list := core.Records(body["passkeys"])
	if len(list) != 2 || core.Str(list[0], "id") != a.id() || core.Str(list[1], "id") != c.id() {
		t.Fatalf("own passkeys, in order: %v", body["passkeys"])
	}
	is(t, "the first row", list[0], core.Obj{
		"id": a.id(), "name": "Laptop", "created": "2026-09-01T00:00:00.000Z",
		"lastUsed": nil, "transports": []any{"internal"},
	})
	for _, p := range list {
		for _, secret := range []string{"publicKey", "userId", "counter"} {
			if _, has := p[secret]; has {
				t.Fatalf("the list carries %s", secret)
			}
		}
	}
	is(t, "lastWayIn", body["lastWayIn"], false)
	is(t, "password", body["password"], false)
	is(t, "Bea's only way in", status(t, as(app, "u2", "198.51.100.1").Get("/api/account/passkeys"), 200)["lastWayIn"], true)
}

func TestAddingAPasskeyNeedsProofAndSignsIn(t *testing.T) {
	app := newApp(t, nil)
	key, fresh := newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip, client := "198.51.100.20", as(app, "u1", "198.51.100.20")

	// A session on its own is not enough.
	bare := status(t, client.PostJSON("/api/account/passkeys/options", core.Obj{}), 403)
	is(t, "the refusal", bare["code"], "passkey-required")

	opt := status(t, client.PostJSON("/api/account/passkeys/options", stepUp(t, app, key, ip)), 200)
	options := core.Sub(opt, "options")
	is(t, "excluded credentials", core.Records(options["excludeCredentials"]), core.Records(core.Arr{
		core.Obj{"id": key.id(), "type": "public-key", "transports": core.Arr{"internal"}},
	}))
	is(t, "the user handle", core.Str(core.Sub(options, "user"), "id"), b64([]byte("u1")))

	ver := status(t, client.PostJSON("/api/account/passkeys/verify", core.Obj{
		"cid": opt["cid"], "credential": fresh.attestation(core.Str(options, "challenge"), core.Origin), "name": " Phone\n",
	}), 200)
	ids := cellIDs(ver["passkeys"])
	is(t, "both passkeys", ids, []string{key.id(), fresh.id()})
	row := credByID(fresh.id())
	is(t, "the row's owner", core.Str(row, "userId"), "u1")
	is(t, "the name, cleaned", core.Str(row, "name"), "Phone")
	if core.Str(row, "created") == "" {
		t.Fatal("the row has no created stamp")
	}
	if core.Str(credByID(key.id()), "lastUsed") == "" {
		t.Fatal("the confirming passkey was used just now")
	}
	if !auditHas(t, "auth.passkey.add", core.Obj{"uid": "u1", "msg": "passkey"}) {
		t.Fatalf("no auth.passkey.add row: %v", audit(t))
	}

	// The new passkey is a way in of its own.
	lo := status(t, app.WithIP(ip).PostJSON("/api/login/options", core.Obj{}), 200)
	signedIn := status(t, app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{
		"cid": lo["cid"], "credential": fresh.assertion(core.Str(core.Sub(lo, "options"), "challenge")),
	}), 200)
	is(t, "who signed in", core.Str(core.Sub(signedIn, "user"), "id"), "u1")
	if core.Str(credByID(fresh.id()), "lastUsed") == "" {
		t.Fatal("a passkey sign-in records its last use")
	}

	// The same authenticator again is refused, not stored twice.
	again := status(t, client.PostJSON("/api/account/passkeys/options", stepUp(t, app, key, ip)), 200)
	dup := status(t, client.PostJSON("/api/account/passkeys/verify", core.Obj{
		"cid": again["cid"], "credential": fresh.attestation(core.Str(core.Sub(again, "options"), "challenge"), core.Origin),
	}), 409)
	is(t, "duplicate", dup["code"], "credential-exists")
	is(t, "still two", len(core.Table("creds")), 2)
}

func TestAnotherProfilesPasskeyOrCeremonyAddsNothing(t *testing.T) {
	app := newApp(t, nil)
	ana, bea, fresh := newSoftKey(t), newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", nil)
	addCred(t, ana, "u1", nil)
	addCred(t, bea, "u2", nil)
	saveDB(t)
	ip := "198.51.100.21"

	// Bea's session confirmed with Ana's passkey.
	wrong := status(t, as(app, "u2", ip).PostJSON("/api/account/passkeys/options", stepUp(t, app, ana, ip)), 403)
	is(t, "the wrong proof", wrong["code"], "passkey")
	if !auditHas(t, "auth.proof.fail", core.Obj{"act": "passkey-add", "uid": "u2", "msg": "step-up-failed"}) {
		t.Fatalf("no auth.proof.fail row: %v", audit(t))
	}

	// Ana's ceremony finished under Bea's session.
	opt := status(t, as(app, "u1", ip).PostJSON("/api/account/passkeys/options", stepUp(t, app, ana, ip)), 200)
	hijack := status(t, as(app, "u2", ip).PostJSON("/api/account/passkeys/verify", core.Obj{
		"cid": opt["cid"], "credential": fresh.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	}), 400)
	is(t, "another profile's challenge", hijack["code"], "challenge-expired")
	is(t, "nothing added", len(core.Table("creds")), 2)

	// A registration made for another origin does not verify.
	opt2 := status(t, as(app, "u1", ip).PostJSON("/api/account/passkeys/options", stepUp(t, app, ana, ip)), 200)
	phish := status(t, as(app, "u1", ip).PostJSON("/api/account/passkeys/verify", core.Obj{
		"cid": opt2["cid"], "credential": fresh.attestation(core.Str(core.Sub(opt2, "options"), "challenge"), "https://evil.example"),
	}), 400)
	is(t, "a passkey made at another address", phish["code"], "origin-mismatch")
	is(t, "nothing added", len(core.Table("creds")), 2)
}

func TestSigningOutEverywhereEndsTheCeremony(t *testing.T) {
	app := newApp(t, nil)
	key, fresh := newSoftKey(t), newSoftKey(t)
	user := addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip, client := "198.51.100.22", as(app, "u1", "198.51.100.22")

	opt := status(t, client.PostJSON("/api/account/passkeys/options", stepUp(t, app, key, ip)), 200)
	// "Sign out everywhere" is another unit's route; the session version it bumps is the contract.
	user["sv"] = float64(core.SessionVersion(user) + 1)
	saveDB(t)
	late := status(t, client.PostJSON("/api/account/passkeys/verify", core.Obj{
		"cid": opt["cid"], "credential": fresh.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	}), 401)
	if late["error"] != "not signed in" {
		t.Fatalf("a ceremony begun under the old version ends: %v", late)
	}
	is(t, "nothing added", len(core.Table("creds")), 1)
}

func withPasswordUser(t *testing.T, id, name string) core.Obj {
	t.Helper()
	hash, err := password.HashPassword(goodPassword)
	if err != nil {
		t.Fatal(err)
	}
	return addUser(t, id, name, core.Obj{"pw": core.Obj{"h": hash, "set": core.ISO(core.NowMs())}})
}

func TestTheCurrentPasswordProvesAnAddition(t *testing.T) {
	app := newApp(t, map[string]string{"PASSWORD_LOGIN": "1"})
	fresh := newSoftKey(t)
	withPasswordUser(t, "u1", "Ana")
	saveDB(t)
	client := as(app, "u1", "198.51.100.23")

	is(t, "the list offers the password", status(t, client.Get("/api/account/passkeys"), 200)["password"], true)
	missing := status(t, client.PostJSON("/api/account/passkeys/options", core.Obj{}), 403)
	is(t, "no current password", missing["code"], "current-required")
	wrong := status(t, client.PostJSON("/api/account/passkeys/options", core.Obj{"current": "not it at all"}), 403)
	is(t, "the wrong one", wrong["code"], "current-wrong")
	// Logged as the change it guarded, not as a failed sign-in.
	if !auditHas(t, "auth.proof.fail", core.Obj{"act": "passkey-add", "msg": "bad-current"}) {
		t.Fatalf("no auth.proof.fail row: %v", audit(t))
	}
	if auditHas(t, "auth.password.fail", core.Obj{}) {
		t.Fatal("a proof failure is not a failed sign-in")
	}

	opt := status(t, client.PostJSON("/api/account/passkeys/options", core.Obj{"current": goodPassword}), 200)
	is(t, "nothing to exclude", len(core.Records(core.Sub(opt, "options")["excludeCredentials"])), 0)
	status(t, client.PostJSON("/api/account/passkeys/verify", core.Obj{
		"cid": opt["cid"], "credential": fresh.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	}), 200)
	if !auditHas(t, "auth.passkey.add", core.Obj{"msg": "password"}) {
		t.Fatalf("no auth.passkey.add with the password proof: %v", audit(t))
	}
}

func TestWithPasswordLoginOffOnlyAPasskeyProvesAnything(t *testing.T) {
	app := newApp(t, map[string]string{"PASSWORD_LOGIN": ""})
	key, other := newSoftKey(t), newSoftKey(t)
	withPasswordUser(t, "u1", "Ana")
	withPasswordUser(t, "u2", "Bea")
	addCred(t, key, "u1", nil)
	addCred(t, other, "u1", nil)
	saveDB(t)
	ip, client := "198.51.100.24", as(app, "u1", "198.51.100.24")

	is(t, "the list does not offer the password", status(t, client.Get("/api/account/passkeys"), 200)["password"], false)
	removeURL := "/api/account/passkeys?id=" + other.id()
	for i := 0; i < 3; i++ {
		for _, current := range []string{goodPassword, "not it at all"} {
			for path, body := range map[string]core.Obj{
				"/api/account/passkeys/options": {"current": current},
				"/api/account/device-link":      {"current": current},
			} {
				if got := status(t, client.PostJSON(path, body), 403); got["code"] != "passkey-required" {
					t.Fatalf("%s: %v", path, got)
				}
			}
			if got := status(t, client.DeleteJSON(removeURL, core.Obj{"current": current}), 403); got["code"] != "passkey-required" {
				t.Fatalf("DELETE: %v", got)
			}
		}
	}
	for _, ev := range []string{"auth.password.fail", "auth.proof.fail", "auth.password.locked"} {
		if auditHas(t, ev, core.Obj{}) {
			t.Fatalf("a stored password proves or counts nothing with the flag off: %s", ev)
		}
	}
	is(t, "both passkeys kept", len(core.Table("creds")), 2)

	// The passkey does, for all three.
	status(t, client.PostJSON("/api/account/passkeys/options", stepUp(t, app, key, ip)), 200)
	status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, key, ip)), 200)
	removed := status(t, client.DeleteJSON(removeURL, stepUp(t, app, key, ip)), 200)
	is(t, "the removed one is gone", cellIDs(removed["passkeys"]), []string{key.id()})
}

func TestWrongCurrentPasswordsCountTowardTheSignInPause(t *testing.T) {
	app := newApp(t, map[string]string{"PASSWORD_LOGIN": "1"})
	withPasswordUser(t, "u1", "Ana")
	saveDB(t)
	client := as(app, "u1", "198.51.100.25")

	var got []int
	for i := 0; i < 7; i++ {
		got = append(got, client.PostJSON("/api/account/passkeys/options", core.Obj{"current": "wrong password " + core.JSNumber(float64(i))}).Status)
	}
	is(t, "six answered, the seventh paused", got, []int{403, 403, 403, 403, 403, 403, 429})
	// The account is paused, so the right password waits too, from any address.
	is(t, "paused from elsewhere", app.WithIP("198.51.100.26").WithHeader("Cookie", cookie("u1")).
		PostJSON("/api/account/passkeys/options", core.Obj{"current": goodPassword}).Status, 429)
}

func TestAProfileHasAtMostMaxPasskeys(t *testing.T) {
	app := newApp(t, nil)
	addUser(t, "u1", "Ana", nil)
	keys := make([]*softKey, passkeys.MaxPasskeys)
	for i := range keys {
		keys[i] = newSoftKey(t)
		addCred(t, keys[i], "u1", nil)
	}
	saveDB(t)
	ip, client := "198.51.100.27", as(app, "u1", "198.51.100.27")

	limit := status(t, client.PostJSON("/api/account/passkeys/options", stepUp(t, app, keys[0], ip)), 409)
	is(t, "the limit", limit["code"], "passkey-limit")
	is(t, "a device link too", status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, keys[0], ip)), 409)["code"], "passkey-limit")
}

func TestRenamingTouchesOnlyTheCallersOwnPasskey(t *testing.T) {
	app := newApp(t, nil)
	a, b := newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", nil)
	addCred(t, a, "u1", nil)
	addCred(t, b, "u2", nil)
	saveDB(t)
	client := as(app, "u1", "198.51.100.28")

	renamed := status(t, client.PostJSON("/api/account/passkeys/rename", core.Obj{"id": a.id(), "name": "  Work\tlaptop  "}), 200)
	is(t, "the cleaned name", core.Str(core.Records(renamed["passkeys"])[0], "name"), "Work laptop")
	is(t, "someone else's", client.PostJSON("/api/account/passkeys/rename", core.Obj{"id": b.id(), "name": "mine"}).Status, 404)
	if _, has := credByID(b.id())["name"]; has {
		t.Fatal("Bea's passkey was named")
	}
	is(t, "signed out", app.WithIP("198.51.100.28").PostJSON("/api/account/passkeys/rename", core.Obj{"id": a.id(), "name": "x"}).Status, 401)
}

func TestRemovingNeverTheLastWayInAndStopsSigningIn(t *testing.T) {
	app := newApp(t, nil)
	a, b, bea := newSoftKey(t), newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", nil)
	addCred(t, a, "u1", core.Obj{"name": "Old phone"})
	addCred(t, b, "u1", nil)
	addCred(t, bea, "u2", nil)
	saveDB(t)
	ip, client := "198.51.100.29", as(app, "u1", "198.51.100.29")

	del := func(id string, proof *softKey) *webtest.Response {
		return client.DeleteJSON("/api/account/passkeys?id="+id, stepUp(t, app, proof, ip))
	}
	is(t, "someone else's passkey", del(bea.id(), a).Status, 404)
	// A passkey may confirm its own removal: whoever uses it holds it.
	first := status(t, del(a.id(), a), 200)
	is(t, "the one left", cellIDs(first["passkeys"]), []string{b.id()})
	is(t, "the last way in", first["lastWayIn"], true)
	if !auditHas(t, "auth.passkey.remove", core.Obj{"uid": "u1", "msg": "Old phone"}) {
		t.Fatalf("no auth.passkey.remove row: %v", audit(t))
	}
	last := status(t, del(b.id(), b), 409)
	is(t, "never the last one", last["code"], "last-way-in")

	// The removed passkey is unknown from now on.
	lo := status(t, app.WithIP(ip).PostJSON("/api/login/options", core.Obj{}), 200)
	is(t, "the removed passkey", status(t, app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{
		"cid": lo["cid"], "credential": a.assertion(core.Str(core.Sub(lo, "options"), "challenge")),
	}), 404)["code"], "unknown-credential")
}

func TestRemovingAPasskeyNeedsProofMadeForIt(t *testing.T) {
	app := newApp(t, nil)
	a, b, bea := newSoftKey(t), newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", nil)
	addCred(t, a, "u1", nil)
	addCred(t, b, "u1", nil)
	addCred(t, bea, "u2", nil)
	saveDB(t)
	ip, client := "198.51.100.30", as(app, "u1", "198.51.100.30")
	url := "/api/account/passkeys?id=" + a.id()

	refused := func(res *webtest.Response, code string) {
		t.Helper()
		body := status(t, res, 403)
		is(t, "the refusal", body["code"], code)
		got := []string{}
		for _, c := range core.Records(core.Table("creds")) {
			if core.Str(c, "userId") == "u1" {
				got = append(got, core.Str(c, "id"))
			}
		}
		is(t, "nothing removed", got, []string{a.id(), b.id()})
	}

	// A session on its own, with no body at all, or an empty one.
	refused(client.Delete(url), "passkey-required")
	refused(client.DeleteJSON(url, core.Obj{}), "passkey-required")
	// A password where the profile has none.
	refused(client.DeleteJSON(url, core.Obj{"current": goodPassword}), "passkey-required")
	// Bea's passkey says nothing about Ana.
	refused(client.DeleteJSON(url, stepUp(t, app, bea, ip)), "passkey")
	if !auditHas(t, "auth.proof.fail", core.Obj{"act": "passkey-remove", "uid": "u1", "msg": "step-up-failed"}) {
		t.Fatalf("no auth.proof.fail row: %v", audit(t))
	}
	// A challenge handed out for another ceremony, signed as if it were a sign-in's.
	add := status(t, client.PostJSON("/api/account/passkeys/options", stepUp(t, app, b, ip)), 200)
	refused(client.DeleteJSON(url, core.Obj{"cid": add["cid"], "credential": b.assertion(core.Str(core.Sub(add, "options"), "challenge"))}), "passkey")
	reg := status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Mallory"}), 200)
	refused(client.DeleteJSON(url, core.Obj{"cid": reg["cid"], "credential": b.assertion(core.Str(core.Sub(reg, "options"), "challenge"))}), "passkey")

	// A proof works once: the one that removed a passkey removes nothing else afterwards.
	proof := stepUp(t, app, b, ip)
	status(t, client.DeleteJSON(url, proof), 200)
	again := status(t, client.DeleteJSON("/api/account/passkeys?id="+b.id(), proof), 409)
	is(t, "b is the last way in now", again["code"], "last-way-in")
}

func TestTheCurrentPasswordProvesARemovalToo(t *testing.T) {
	app := newApp(t, map[string]string{"PASSWORD_LOGIN": "1"})
	key, other := newSoftKey(t), newSoftKey(t)
	withPasswordUser(t, "u1", "Ana")
	addCred(t, key, "u1", nil)
	addCred(t, other, "u1", core.Obj{"name": "Tablet"})
	saveDB(t)
	client := as(app, "u1", "198.51.100.31")
	url := "/api/account/passkeys?id=" + other.id()

	is(t, "no proof", status(t, client.DeleteJSON(url, core.Obj{}), 403)["code"], "current-required")
	var got []int
	for i := 0; i < 7; i++ {
		got = append(got, client.DeleteJSON(url, core.Obj{"current": "wrong password " + core.JSNumber(float64(i))}).Status)
	}
	is(t, "wrong ones pause", got, []int{403, 403, 403, 403, 403, 403, 429})
	is(t, "the right one now waits", client.DeleteJSON(url, core.Obj{"current": goodPassword}).Status, 429)

	// A passkey is never paused by it.
	removed := status(t, client.DeleteJSON(url, stepUp(t, app, key, "198.51.100.32")), 200)
	is(t, "the one left", cellIDs(removed["passkeys"]), []string{key.id()})
}

func TestAPasswordIsAWayInOnlyWhileTheFlagIsOn(t *testing.T) {
	for _, tc := range []struct {
		flag   string
		status int
	}{{"1", 200}, {"", 409}} {
		app := newApp(t, map[string]string{"PASSWORD_LOGIN": tc.flag})
		key := newSoftKey(t)
		withPasswordUser(t, "u1", "Ana")
		addCred(t, key, "u1", nil)
		saveDB(t)
		ip, client := "198.51.100.36", as(app, "u1", "198.51.100.36")

		list := status(t, client.Get("/api/account/passkeys"), 200)
		is(t, "lastWayIn with PASSWORD_LOGIN="+tc.flag, list["lastWayIn"], tc.flag == "")
		is(t, "password with PASSWORD_LOGIN="+tc.flag, list["password"], tc.flag != "")
		res := client.DeleteJSON("/api/account/passkeys?id="+key.id(), stepUp(t, app, key, ip))
		is(t, "the removal with PASSWORD_LOGIN="+tc.flag, res.Status, tc.status)
	}
}

func TestTheLastAdminGetsDeleteBlocked(t *testing.T) {
	app := newApp(t, map[string]string{"ADMIN_UIDS": "u1"})
	addUser(t, "u1", "Ada", nil)
	addUser(t, "u2", "Bea", nil)
	saveDB(t)
	body := status(t, as(app, "u1", "198.51.100.33").Get("/api/account/passkeys"), 200)
	is(t, "the delete sheet says so up front", body["deleteBlocked"], "last-admin")
	if _, has := status(t, as(app, "u2", "198.51.100.33").Get("/api/account/passkeys"), 200)["deleteBlocked"]; has {
		t.Fatal("not an admin, nothing blocked")
	}
}

/* ---------- sign-up ---------- */

func TestRegisterRefusesANamelessProfile(t *testing.T) {
	app := newApp(t, nil)
	is(t, "name required", status(t, app.WithIP("198.51.100.60").PostJSON("/api/register/options", core.Obj{"name": "   "}), 400)["error"], "name required")
}

func TestRegisterOptionsCarryTheCeremony(t *testing.T) {
	app := newApp(t, nil)
	body := status(t, app.WithIP("198.51.100.61").PostJSON("/api/register/options", core.Obj{"name": "Ana"}), 200)
	options := core.Sub(body, "options")
	if core.Str(body, "cid") == "" || core.Str(options, "challenge") == "" {
		t.Fatalf("options: %v", body)
	}
	is(t, "the rp", core.Sub(options, "rp"), core.Obj{"name": "openGym", "id": "localhost"})
	user := core.Sub(options, "user")
	is(t, "the display name", core.Str(user, "displayName"), "Ana")
	if decoded := len(core.Str(user, "id")); decoded < 16 {
		t.Fatalf("the user handle is 12 random bytes: %v", user["id"])
	}
	is(t, "an empty exclude list", len(core.Records(options["excludeCredentials"])), 0)
	is(t, "attestation none", core.Str(options, "attestation"), "none")
}

func TestRegisterVerifyMakesTheProfileAndSignsIn(t *testing.T) {
	app := newApp(t, nil)
	key := newSoftKey(t)
	ip := "198.51.100.62"
	body := status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Ana"}), 200)
	made := app.WithIP(ip).PostJSON("/api/register/verify", core.Obj{
		"cid": body["cid"], "credential": key.attestation(core.Str(core.Sub(body, "options"), "challenge"), core.Origin),
	})
	user := core.Sub(status(t, made, 200), "user")
	is(t, "the new profile", user, core.Obj{"id": core.Str(user, "id"), "name": "Ana", "admin": false})
	if made.Header.Get("Set-Cookie") == "" {
		t.Fatal("a sign-up signs the browser in")
	}
	stored := core.UserByID(core.Str(user, "id"))
	if stored["created"] == nil || stored["name"] != "Ana" {
		t.Fatalf("the users row: %v", stored)
	}
	row := credByID(key.id())
	is(t, "the first passkey's owner", core.Str(row, "userId"), core.Str(user, "id"))
	is(t, "its transports", core.Records(row["transports"]), core.Records(core.Arr{"internal", "hybrid"}))
	if core.Str(row, "lastUsed") == "" {
		t.Fatal("the first passkey was used just now")
	}
	if !auditHas(t, "auth.register.ok", core.Obj{"uid": core.Str(user, "id")}) {
		t.Fatalf("no auth.register.ok row: %v", audit(t))
	}

	// The same credential again is refused, not stored twice.
	second := status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Bea"}), 200)
	is(t, "a known credential", app.WithIP(ip).PostJSON("/api/register/verify", core.Obj{
		"cid": second["cid"], "credential": key.attestation(core.Str(core.Sub(second, "options"), "challenge"), core.Origin),
	}).Status, 409)
	is(t, "one profile only", len(core.Table("users")), 1)
}

func TestRegisterRefusalsCarryACode(t *testing.T) {
	app := newApp(t, map[string]string{"INVITE_ONLY": "1"})
	ip := "198.51.100.63"
	reg := status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Bo", "code": "NOPE"}), 403)
	is(t, "an invite is required", reg["code"], "invite")
	if !auditHas(t, "auth.register.denied", core.Obj{"name": "Bo", "msg": "invite-rejected"}) {
		t.Fatalf("no audit row for a rejected invite: %v", audit(t))
	}
	is(t, "an expired challenge", status(t, app.WithIP(ip).PostJSON("/api/register/verify", core.Obj{"cid": "gone"}), 400)["code"], "challenge-expired")
}

func TestInviteCodesAreCheckedAndBurned(t *testing.T) {
	app := newApp(t, map[string]string{"INVITE_ONLY": "1"})
	invite := core.Obj{"code": "FRIEND", "created": core.ISO(core.NowMs())}
	core.Append("invites", invite)
	saveDB(t)
	key := newSoftKey(t)
	ip := "198.51.100.64"

	body := status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Ana", "code": " friend "}), 200)
	user := core.Sub(status(t, app.WithIP(ip).PostJSON("/api/register/verify", core.Obj{
		"cid": body["cid"], "credential": key.attestation(core.Str(core.Sub(body, "options"), "challenge"), core.Origin),
	}), 200), "user")
	is(t, "who invited them", core.UserByID(core.Str(user, "id"))["invitedBy"], "FRIEND")
	is(t, "the invite is burned", core.Str(core.Records(core.Table("invites"))[0], "usedBy"), core.Str(user, "id"))
	if !auditHas(t, "auth.register.ok", core.Obj{"msg": "FRIEND"}) {
		t.Fatalf("the audit names the invite: %v", audit(t))
	}
	// Used up: the next sign-up is refused at options, and at verify if it got that far.
	is(t, "used up", status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Bo", "code": "FRIEND"}), 403)["code"], "invite")
}

func TestTheFirstPasskeyRegistrationIsTheAdmin(t *testing.T) {
	app := newApp(t, map[string]string{"FIRST_USER_ADMIN": "1"})
	ip := "198.51.100.65"
	key := newSoftKey(t)
	body := status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Ana"}), 200)
	first := core.Sub(status(t, app.WithIP(ip).PostJSON("/api/register/verify", core.Obj{
		"cid": body["cid"], "credential": key.attestation(core.Str(core.Sub(body, "options"), "challenge"), core.Origin),
	}), 200), "user")
	is(t, "the first profile on an empty instance", first["admin"], true)
	is(t, "stored", core.UserByID(core.Str(first, "id"))["admin"], true)
	if !auditHas(t, "admin.first-user", core.Obj{"uid": core.Str(first, "id")}) {
		t.Fatalf("no admin.first-user row: %v", audit(t))
	}

	second := status(t, app.WithIP(ip).PostJSON("/api/register/options", core.Obj{"name": "Bea"}), 200)
	bea := core.Sub(status(t, app.WithIP(ip).PostJSON("/api/register/verify", core.Obj{
		"cid": second["cid"], "credential": newSoftKey(t).attestation(core.Str(core.Sub(second, "options"), "challenge"), core.Origin),
	}), 200), "user")
	is(t, "the second is nobody", bea["admin"], false)
	if _, has := core.UserByID(core.Str(bea, "id"))["admin"]; has {
		t.Fatal("admin: false is left out, as the JS drops undefined")
	}
}

/* ---------- sign-in ---------- */

func TestSignInRefusalsCarryACode(t *testing.T) {
	app := newApp(t, nil)
	known, stranger := newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", core.Obj{"disabled": true})
	addCred(t, known, "u1", nil)
	saveDB(t)
	ip := "198.51.100.66"

	is(t, "an expired challenge", status(t, app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{"cid": "gone"}), 400)["code"], "challenge-expired")

	lo := status(t, app.WithIP(ip).PostJSON("/api/login/options", core.Obj{}), 200)
	unknown := status(t, app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{
		"cid": lo["cid"], "credential": stranger.assertion(core.Str(core.Sub(lo, "options"), "challenge")),
	}), 404)
	is(t, "an unknown passkey", unknown["code"], "unknown-credential")

	lo = status(t, app.WithIP(ip).PostJSON("/api/login/options", core.Obj{}), 200)
	off := status(t, app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{
		"cid": lo["cid"], "credential": known.assertion(core.Str(core.Sub(lo, "options"), "challenge")),
	}), 403)
	is(t, "a disabled profile", off["code"], "disabled")
}

func TestAPasskeyMadeAtAnotherAddressIsRefusedWithTheCode(t *testing.T) {
	app := newApp(t, nil)
	key := newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip := "198.51.100.67"

	lo := status(t, app.WithIP(ip).PostJSON("/api/login/options", core.Obj{}), 200)
	body := status(t, app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{
		"cid": lo["cid"], "credential": key.assertionAt(core.Str(core.Sub(lo, "options"), "challenge"), "http://10.11.0.4:3030"),
	}), 400)
	is(t, "the same code the origin check uses", body["code"], "origin-mismatch")
	is(t, "where this server is", body["expected"], core.Origin)
	if !strings.Contains(core.Str(body, "error"), "ORIGIN="+core.Origin) {
		t.Fatalf("the refusal names ORIGIN: %v", body["error"])
	}
}

func TestASignInRecordsTheCounterAndLastUse(t *testing.T) {
	app := newApp(t, nil)
	key := newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip := "198.51.100.68"

	lo := status(t, app.WithIP(ip).PostJSON("/api/login/options", core.Obj{}), 200)
	res := app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{
		"cid": lo["cid"], "credential": key.assertion(core.Str(core.Sub(lo, "options"), "challenge")),
	})
	body := status(t, res, 200)
	is(t, "who signed in", core.Sub(body, "user"), core.Obj{"id": "u1", "name": "Ana", "admin": false})
	if res.Header.Get("Set-Cookie") == "" {
		t.Fatal("a passkey sign-in sets the session cookie")
	}
	row := credByID(key.id())
	if core.Num(row, "counter") != 1 || core.Str(row, "lastUsed") == "" {
		t.Fatalf("the credential's use was not recorded: %v", row)
	}
	if !auditHas(t, "auth.login.ok", core.Obj{"uid": "u1"}) {
		t.Fatalf("no auth.login.ok row: %v", audit(t))
	}
}
