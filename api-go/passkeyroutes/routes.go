// Package passkeyroutes is the passkey front door of the API: signing up, signing in, the passkeys
// a profile holds (Settings → Passkeys) and the one-time device links that get a second device in
// (#95). A port of server.js 1921-2195 and 2647-2786.
//
// The WebAuthn options and the two verification halves live in options.go; the account routes in
// account.go and the device links in link.go.
package passkeyroutes

import (
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/platform"
)

// Routes registers this package's routes.
func Routes(route *routing.Router) {
	core.Handle(route, "POST /api/register/options", registerOptions)
	core.Handle(route, "POST /api/register/verify", registerVerify)
	core.Handle(route, "POST /api/login/options", loginOptions)
	core.Handle(route, "POST /api/login/verify", loginVerify)

	core.Handle(route, "GET /api/account/passkeys", passkeysList)
	core.Handle(route, "POST /api/account/passkeys/options", passkeysOptions)
	core.Handle(route, "POST /api/account/passkeys/verify", passkeysVerify)
	core.Handle(route, "POST /api/account/passkeys/rename", passkeysRename)
	core.Handle(route, "DELETE /api/account/passkeys", passkeysDelete)

	core.Handle(route, "POST /api/account/device-link", accountDeviceLink)
	core.Handle(route, "POST /api/device-link/options", deviceLinkOptions)
	core.Handle(route, "POST /api/device-link/verify", deviceLinkVerify)
}

// registerOptions begins a sign-up: the name, the invite code if the instance needs one, and the
// creation options for a profile that does not exist yet.
func registerOptions(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	name := core.JSSlice(strings.TrimSpace(core.Text(body["name"])), 40)
	if name == "" {
		return core.JSON(400, core.Obj{"error": "name required"})
	}
	code := strings.ToUpper(strings.TrimSpace(core.Text(body["code"])))
	if core.InviteOnly && findInvite(code) == nil {
		// The rejected code itself is never recorded — a near-miss guess in the log is a liability.
		platform.Audit(r, "auth.register.denied", core.Obj{"ok": false, "name": name, "msg": "invite-rejected"})
		return core.JSON(403, core.Obj{"error": "a valid invite code is required", "code": "invite"})
	}
	uid := randToken(12)
	options := creationOptions(uid, name, nil)
	cid := platform.PutChallenge(core.Obj{
		"kind": "register", "challenge": options["challenge"], "name": name, "uid": uid, "code": code,
	})
	return core.JSON(200, core.Obj{"cid": cid, "options": options})
}

// registerVerify finishes a sign-up: the credential becomes the profile's first passkey (and the
// invite, if any, is burned), and the browser is signed in.
func registerVerify(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	c := platform.TakeChallenge(core.Text(body["cid"]))
	if c == nil || core.Str(c, "kind") != "register" || core.Str(c, "uid") == "" {
		platform.AuditFail(r, "auth.register.fail", core.Obj{"ok": false, "msg": "challenge-expired"})
		return challengeExpired()
	}
	name, uid := core.Str(c, "name"), core.Str(c, "uid")
	cred, verr := verifyRegistration(uid, core.Str(c, "challenge"), body)
	if verr != nil {
		// The error can echo attacker-supplied response fields, so only the reason is kept.
		platform.AuditFail(r, "auth.register.fail", core.Obj{"ok": false, "name": name, "msg": "verify-error"})
		return core.JSON(400, platform.VerifyAnswer(verr))
	}
	if credentialRecord(core.Str(cred, "id")) != nil {
		platform.Audit(r, "auth.register.fail", core.Obj{"ok": false, "name": name, "msg": "credential-exists"})
		return core.JSON(409, core.Obj{"error": "credential already registered"})
	}
	// Re-check the invite at the last moment (it may have been used or revoked since), then burn it.
	var invite core.Obj
	if core.InviteOnly {
		invite = findInvite(core.Str(c, "code"))
		if invite == nil {
			platform.Audit(r, "auth.register.fail", core.Obj{"ok": false, "name": name, "msg": "invite-invalid"})
			return core.JSON(403, core.Obj{"error": "invite code is no longer valid, ask for a new one", "code": "invite"})
		}
	}
	user := core.Obj{"id": uid, "name": name, "created": core.ISO(core.NowMs())}
	if invite != nil {
		user["invitedBy"] = invite["code"]
		invite["usedBy"] = uid
		invite["usedAt"] = user["created"]
	}
	platform.ClaimFirstAdmin(r, user)
	core.Append("users", user)
	core.Append("creds", core.Obj{
		"id":         cred["id"],
		"userId":     uid,
		"publicKey":  cred["publicKey"],
		"counter":    cred["counter"],
		"transports": cred["transports"],
		// What Settings → Passkeys shows (#95); a passkey from before then has neither.
		"created":  user["created"],
		"lastUsed": user["created"],
	})
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	ok := core.Obj{"user": user}
	if invite != nil {
		ok["msg"] = invite["code"]
	}
	platform.Audit(r, "auth.register.ok", ok)
	return core.WithCookies(core.JSON(200, core.Obj{"user": platform.PublicUser(user)}), core.SessionCookie(user, 0))
}

// loginOptions begins a passkey sign-in. Anyone may ask: the challenge is bound to nothing else,
// and it is the passkey in the response that signs anybody in.
func loginOptions(r *web.Request) *web.Response {
	options := authenticationOptions()
	cid := platform.PutChallenge(core.Obj{"kind": "login", "challenge": options["challenge"]})
	return core.JSON(200, core.Obj{"cid": cid, "options": options})
}

// loginVerify finishes it: the credential id finds the db.creds row, the assertion is verified
// against it, and the profile it belongs to is signed in.
func loginVerify(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	c := platform.TakeChallenge(core.Text(body["cid"]))
	if c == nil || core.Str(c, "kind") != "login" {
		platform.AuditFail(r, "auth.login.fail", core.Obj{"ok": false, "msg": "challenge-expired"})
		return challengeExpired()
	}
	cred := credentialRecord(stringField(core.Sub(body, "credential"), "id"))
	if cred == nil {
		// No credential id goes in the log: it is a stable handle for one passkey, and recording it
		// would let an admin correlate an unknown device across attempts.
		platform.AuditFail(r, "auth.login.fail", core.Obj{"ok": false, "msg": "unknown-credential"})
		return core.JSON(404, core.Obj{"error": "unknown passkey, create a profile first", "code": "unknown-credential"})
	}
	uid := core.Str(cred, "userId")
	updated, verr := verifyAssertion(cred, uid, c, body)
	if verr != nil {
		platform.AuditFail(r, "auth.login.fail", core.Obj{"ok": false, "user": core.UserByID(uid), "uid": uid, "msg": "verify-error"})
		return core.JSON(400, platform.VerifyAnswer(verr))
	}
	cred["counter"] = float64(updated.Authenticator.SignCount)
	cred["lastUsed"] = core.ISO(core.NowMs())
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	user := core.UserByID(uid)
	if user == nil {
		platform.Audit(r, "auth.login.fail", core.Obj{"ok": false, "uid": uid, "msg": "user-missing"})
		return core.JSON(500, core.Obj{"error": "user missing"})
	}
	if core.Bool(user, "disabled") {
		platform.Audit(r, "auth.login.fail", core.Obj{"ok": false, "user": user, "msg": "account-disabled"})
		return core.JSON(403, core.Obj{"error": "this account has been disabled", "code": "disabled"})
	}
	if res := platform.OIDCOnlyRefused(user); res != nil {
		platform.Audit(r, "auth.login.fail", core.Obj{"ok": false, "user": user, "msg": "oidc-only"})
		return res
	}
	platform.Audit(r, "auth.login.ok", core.Obj{"user": user})
	return core.WithCookies(core.JSON(200, core.Obj{"user": platform.PublicUser(user)}), core.SessionCookie(user, 0))
}

// challengeExpired is the answer both ceremonies give a cid that was never theirs, was spent
// already, or expired.
func challengeExpired() *web.Response {
	return core.JSON(400, core.Obj{"error": "challenge expired, try again", "code": "challenge-expired"})
}

func notSignedIn() *web.Response { return core.Err(401, "not signed in") }

// findInvite is db.invites.find(i => i.code === code && !i.usedBy && !i.revoked).
func findInvite(code string) core.Obj {
	for _, i := range core.Records(core.Table("invites")) {
		if core.Str(i, "code") == code && !core.Truthy(i["usedBy"]) && !core.Truthy(i["revoked"]) {
			return i
		}
	}
	return nil
}

// credentialRecord is db.creds.find(c => c.id === id), by credential id, or nil.
func credentialRecord(id string) core.Obj {
	if id == "" {
		return nil
	}
	for _, c := range core.Records(core.Table("creds")) {
		if core.Str(c, "id") == id {
			return c
		}
	}
	return nil
}

// stringField is `field` when it is a string: the JS `x.id === body.credential?.id` never matches a
// number or a missing value.
func stringField(o core.Obj, key string) string {
	s, _ := o[key].(string)
	return s
}
