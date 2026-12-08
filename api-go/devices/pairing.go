package devices

import (
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/platform"
)

// pairCreate is called from an already signed-in browser tab (Settings -> "Pair the mobile app")
// to mint a short code the phone redeems below. The code turns into a phone's token, which
// /api/me renews for as long as it is used and which ends with the account's delete, so it asks
// the same owner proof a device link asks: a session alone may be a cookie someone walked off
// with, and minting a phone token is how that cookie would stop having to expire.
func pairCreate(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	proof, res := platform.ProveOwner(r, user, body, "pair")
	if res != nil {
		return res
	}
	// A sign-out everywhere, a disable or an admin reset may have ended this session while the
	// proof was checked.
	if u := core.ReadSession(r); u == nil || core.Str(u, "id") != core.Str(user, "id") {
		return core.Err(401, "not signed in")
	}
	if proof == "passkey" {
		_ = core.SaveDB() // the confirming passkey's counter and last use
	}
	code := platform.NewPairing(core.Str(user, "id"))
	platform.Audit(r, "auth.pair.create", core.Obj{"user": user, "msg": proof})
	return core.JSON(200, core.Obj{"code": code})
}

// pairRedeem is called from the mobile app itself with the code shown in the browser. No session
// required: the code IS the credential, one-shot and five-minute-lived like a WebAuthn challenge.
func pairRedeem(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	code := strings.ToUpper(strings.TrimSpace(core.Text(body["code"])))
	p := platform.TakePairing(code)
	if p == nil {
		platform.AuditFail(r, "auth.pair.fail", core.Obj{"ok": false, "msg": "code-invalid"})
		return core.JSON(400, core.Obj{"error": "invalid or expired code", "code": "pair-invalid"})
	}
	uid := core.Str(p, "uid")
	user := core.UserByID(uid)
	if user == nil || core.Truthy(user["disabled"]) {
		platform.Audit(r, "auth.pair.fail", core.Obj{"ok": false, "uid": uid, "msg": "user-unavailable"})
		return core.JSON(400, core.Obj{"error": "invalid or expired code", "code": "pair-invalid"})
	}
	platform.Audit(r, "auth.pair.ok", core.Obj{"user": user})
	return core.JSON(200, core.Obj{
		"token": core.MakeSession(user, "b", 0),
		"user":  platform.PublicUser(user),
	})
}
