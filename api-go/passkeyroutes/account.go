// Settings → Passkeys (#95): the list, adding one with a fresh ceremony, renaming and removing.
// A profile never loses its last way in, and adding or removing takes the proof a first password
// does (platform.ProveOwner) — a stolen cookie must not choose which of the owner's passkeys is
// left.

package passkeyroutes

import (
	"reflect"

	"go.laravel.com/web"

	"app/core"
	"app/devicelink"
	"app/passkeys"
	"app/platform"
)

// passkeysList is the caller's own passkeys, without key material, and whether removing any one
// would be refused (`lastWayIn`) or could not even be asked (`deleteBlocked`, the last admin).
func passkeysList(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	out := passkeyState(user)
	if lastAdminLeaving(user) {
		out["deleteBlocked"] = "last-admin"
	}
	return core.JSON(200, out)
}

// passkeysOptions is adding one from Settings, step one: the proof, then the options. The proof is
// spent here; the challenge that comes back is good for five minutes, for this profile, under this
// session version — "sign out everywhere" in between ends the ceremony with everything else.
func passkeysOptions(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if platform.PasskeyCount(user) >= passkeys.MaxPasskeys {
		return passkeyLimit()
	}
	proof, res := platform.ProveOwner(r, user, body, "passkey-add")
	if res != nil {
		return res
	}
	// A sign-out everywhere, a disable or an admin reset may have ended this session.
	if !sameSession(r, user) {
		return notSignedIn()
	}
	if proof == "passkey" {
		// the confirming passkey's counter and last use
		if err := core.SaveDB(); err != nil {
			return core.Fail(err)
		}
	}
	options := creationOptions(core.Str(user, "id"), core.Str(user, "name"), userCreds(user))
	cid := platform.PutChallenge(core.Obj{
		"challenge": options["challenge"], "uid": core.Str(user, "id"), "kind": "add",
		"sv": core.SessionVersion(user), "proof": proof,
	})
	return core.JSON(200, core.Obj{"cid": cid, "options": options})
}

// passkeysVerify is step two: the new passkey is stored against this profile, once.
func passkeysVerify(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	c := platform.TakeChallenge(core.Text(body["cid"]))
	if c == nil || core.Str(c, "kind") != "add" || core.Str(c, "uid") != core.Str(user, "id") {
		platform.Audit(r, "auth.passkey.fail", core.Obj{"ok": false, "user": user, "msg": "challenge-expired"})
		return challengeExpired()
	}
	cred, res := platform.NewPasskey(r, c, body, "auth.passkey.fail", user)
	if res != nil {
		return res
	}
	if !sameSession(r, user) || core.SessionVersion(user) != core.Num(c, "sv") {
		return notSignedIn()
	}
	added := passkeys.AddPasskeyRecord(core.DB, core.Str(user, "id"), cred)
	if msg, failed := added["error"].(string); failed {
		platform.Audit(r, "auth.passkey.fail", core.Obj{"ok": false, "user": user, "msg": added["code"]})
		return core.JSON(409, core.Obj{"error": msg, "code": added["code"]})
	}
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "auth.passkey.add", core.Obj{"user": user, "msg": c["proof"]})
	return core.JSON(200, with(passkeyState(user), "ok", true))
}

// passkeysRename names one of the caller's own passkeys; an empty name clears it.
func passkeysRename(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	renamed := passkeys.RenamePasskeyRecord(core.DB, core.Str(user, "id"), core.Text(body["id"]), body["name"])
	if msg, failed := renamed["error"].(string); failed {
		return core.JSON(404, core.Obj{"error": msg, "code": renamed["code"]})
	}
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	return core.JSON(200, with(passkeyState(user), "ok", true))
}

// passkeysDelete removes `?id=`, never the last way in, with the proof adding one takes. A refusal
// the list already decides is answered before any proof is asked, so it spends no prompt and no
// password check; it is asked again after the proof, since a request running alongside may have
// removed another passkey or the password meanwhile. An unused device code goes with it: a code
// made with the passkey just before would otherwise add a fresh one right after.
func passkeysDelete(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	id := r.URL.Query().Get("id")
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	refuse := func(x core.Obj) *web.Response {
		status := 404
		if core.Str(x, "code") == "last-way-in" {
			status = 409
		}
		return core.JSON(status, core.Obj{"error": x["error"], "code": x["code"]})
	}
	uid := core.Str(user, "id")
	if refused := passkeys.PasskeyRemovalRefused(core.DB, uid, id, platform.OtherWaysIn(user)); refused != nil {
		return refuse(refused)
	}
	proof, res := platform.ProveOwner(r, user, body, "passkey-remove")
	if res != nil {
		return res
	}
	if !sameSession(r, user) {
		return notSignedIn()
	}
	if proof == "passkey" {
		// the confirming passkey's counter and last use
		if err := core.SaveDB(); err != nil {
			return core.Fail(err)
		}
	}
	removed := passkeys.RemovePasskeyRecord(core.DB, uid, id, platform.OtherWaysIn(user))
	if msg, failed := removed["error"].(string); failed {
		return refuse(core.Obj{"error": msg, "code": removed["code"]})
	}
	devicelink.DropDeviceLinks(core.DB, uid)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "auth.passkey.remove", core.Obj{"user": user, "msg": core.Sub(removed, "row")["name"]})
	return core.JSON(200, with(passkeyState(user), "ok", true))
}

// passkeyState is what the app shows of a profile's passkeys: the list, whether the password can
// confirm a change (`password`, only while password sign-in is on), and whether removing any one
// passkey would be refused (`lastWayIn`).
func passkeyState(user core.Obj) core.Obj {
	list := passkeys.ListPasskeys(core.DB, core.Str(user, "id"))
	return core.Obj{
		"passkeys":  list,
		"password":  platform.PasswordWayIn(user),
		"lastWayIn": len(list)+platform.OtherWaysIn(user) <= 1,
	}
}

// lastAdminLeaving is the profile's own delete being refused before any proof is looked at: the
// last admin may not go while anyone else is on the instance.
func lastAdminLeaving(user core.Obj) bool {
	users := core.Users()
	if !core.IsAdmin(user) || len(users) <= 1 {
		return false
	}
	admins := 0
	for _, u := range users {
		if core.IsAdmin(u) {
			admins++
		}
	}
	return admins <= 1
}

// userCreds is the profile's db.creds rows, the credentials a new ceremony excludes so an
// authenticator that already holds one says so instead of making a second.
func userCreds(user core.Obj) []core.Obj {
	out := []core.Obj{}
	for _, c := range core.Records(core.Table("creds")) {
		if core.Str(c, "userId") == core.Str(user, "id") {
			out = append(out, c)
		}
	}
	return out
}

// sameSession is `readSession(req) !== user`: the session that proved ownership is still the same
// row that began the ceremony.
func sameSession(r *web.Request, user core.Obj) bool {
	cur := core.ReadSession(r)
	return cur != nil && reflect.ValueOf(cur).Pointer() == reflect.ValueOf(user).Pointer()
}

// passkeyLimit is the 409 for a profile that already holds passkeys.MaxPasskeys.
func passkeyLimit() *web.Response {
	return core.JSON(409, core.Obj{
		"error": "a profile can have at most " + core.JSNumber(passkeys.MaxPasskeys) + " passkeys",
		"code":  "passkey-limit",
	})
}

// with adds one field to a fresh copy of obj (the JS `{ ok: true, ...passkeyState(user) }`).
func with(obj core.Obj, key string, value any) core.Obj {
	out := make(core.Obj, len(obj)+1)
	for k, v := range obj {
		out[k] = v
	}
	out[key] = value
	return out
}
