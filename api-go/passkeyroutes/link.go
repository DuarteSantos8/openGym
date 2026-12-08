// One-time device links (#95): the signed-in device shows a code, and the other device redeems it
// by creating a passkey of its own, which is what then signs it in. The code never opens a session
// by itself: whoever redeems it leaves a passkey on the profile, listed in Settings where the
// owner sees it and can remove it.
//
// Redeeming does not use the code up — a passkey prompt dismissed by mistake can be tried again —
// and wrong codes pause the address (platform's throttle).

package passkeyroutes

import (
	"sort"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/devicelink"
	"app/passkeys"
	"app/platform"
)

// linkInvalid is every wrong, used, expired or disabled answer: a code says nothing about anyone.
var linkInvalid = core.Obj{"error": "that code is wrong, used or expired", "code": "link-invalid"}

// accountDeviceLink makes the code another device redeems, with the proof adding a passkey takes:
// the code is how a passkey gets added there.
func accountDeviceLink(r *web.Request) *web.Response {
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
	proof, res := platform.ProveOwner(r, user, body, "device-link")
	if res != nil {
		return res
	}
	if !sameSession(r, user) {
		return notSignedIn()
	}
	code, link := devicelink.CreateDeviceLink(core.DB, core.Str(user, "id"), core.NowMs(), devicelink.DeviceLinkTTLMs, nil)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "auth.link.create", core.Obj{"user": user, "msg": proof})
	return core.JSON(200, core.Obj{"code": code, "expires": link["exp"]})
}

// deviceLinkOptions is redeeming, step one, from the other device, which has no session: the code
// is the credential. It hands back creation options for the profile the code belongs to, and that
// profile's name and id, so the screen can say where this device is being added — and tell it
// apart from the profile this browser is signed in as by the id, since names are not unique.
func deviceLinkOptions(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if res := platform.AddressPaused(r, "link"); res != nil {
		return res
	}
	link := devicelink.FindDeviceLink(core.DB, core.Text(body["code"]), core.NowMs())
	if link == nil {
		platform.StrikeAddress(r, "link")
		platform.Audit(r, "auth.link.fail", core.Obj{"ok": false, "msg": "link-invalid"})
		return core.JSON(400, linkInvalid)
	}
	user := core.UserByID(core.Str(link, "userId"))
	if user == nil || core.Bool(user, "disabled") {
		platform.Audit(r, "auth.link.fail", core.Obj{"ok": false, "uid": core.Str(link, "userId"), "msg": "user-unavailable"})
		return core.JSON(400, linkInvalid)
	}
	// A recovery code still works on a profile full of passkeys: the oldest unused one makes room
	// (verify below). The lost devices' passkeys are what fill it.
	recovery := core.Str(link, "kind") == "recovery"
	if !recovery && platform.PasskeyCount(user) >= passkeys.MaxPasskeys {
		return passkeyLimit()
	}
	options := creationOptions(core.Str(user, "id"), core.Str(user, "name"), userCreds(user))
	cid := platform.PutChallenge(core.Obj{
		"challenge": options["challenge"], "uid": core.Str(user, "id"), "kind": "link", "lh": link["h"],
	})
	out := core.Obj{"cid": cid, "options": options, "id": core.Str(user, "id"), "name": core.Str(user, "name")}
	if recovery {
		out["recovery"] = true
	}
	return core.JSON(200, out)
}

// deviceLinkVerify is step two: the new passkey is stored, the code is burned, and this device is
// signed in by the passkey it just made — the same cookie a passkey sign-in sets. Of two requests
// racing with one code, the first to finish wins and the other finds it gone.
func deviceLinkVerify(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if res := platform.AddressPaused(r, "link"); res != nil {
		return res
	}
	code := core.Text(body["code"])
	c := platform.TakeChallenge(core.Text(body["cid"]))
	link := devicelink.FindDeviceLink(core.DB, code, core.NowMs())
	if link == nil {
		platform.StrikeAddress(r, "link")
		platform.Audit(r, "auth.link.fail", core.Obj{"ok": false, "msg": "link-invalid"})
		return core.JSON(400, linkInvalid)
	}
	uid := core.Str(link, "userId")
	if c == nil || core.Str(c, "kind") != "link" || core.Str(c, "lh") != core.Str(link, "h") || core.Str(c, "uid") != uid {
		platform.Audit(r, "auth.link.fail", core.Obj{"ok": false, "uid": uid, "msg": "challenge-expired"})
		return challengeExpired()
	}
	owner := core.UserByID(uid)
	if res := platform.OIDCOnlyRefused(owner); res != nil {
		return res
	}
	who := owner
	if who == nil {
		who = core.Obj{"id": uid}
	}
	cred, res := platform.NewPasskey(r, c, body, "auth.link.fail", who)
	if res != nil {
		return res
	}
	// Everything above may have changed meanwhile: the code may have been used, replaced or dropped
	// (a sign-out everywhere, a new password, a disable), and the profile may be gone or locked.
	user := core.UserByID(uid)
	if !devicelink.SameLink(devicelink.FindDeviceLink(core.DB, code, core.NowMs()), link) || user == nil || core.Bool(user, "disabled") {
		platform.Audit(r, "auth.link.fail", core.Obj{"ok": false, "uid": uid, "msg": "link-invalid"})
		return core.JSON(400, linkInvalid)
	}
	recovery := core.Str(link, "kind") == "recovery"
	// Recovery on a full profile: the passkey used longest ago goes, to make room for this one.
	var dropped core.Obj
	if recovery && platform.PasskeyCount(user) >= passkeys.MaxPasskeys {
		oldest := oldestPasskey(user)
		if oldest != nil && core.Truthy(passkeys.RemovePasskeyRecord(core.DB, uid, core.Str(oldest, "id"), 1)["ok"]) {
			dropped = oldest
		}
	}
	added := passkeys.AddPasskeyRecord(core.DB, uid, cred)
	if msg, failed := added["error"].(string); failed {
		platform.Audit(r, "auth.link.fail", core.Obj{"ok": false, "user": user, "msg": added["code"]})
		return core.JSON(409, core.Obj{"error": msg, "code": added["code"]})
	}
	row := core.Sub(added, "row")
	row["lastUsed"] = row["created"]
	devicelink.BurnDeviceLink(core.DB, link)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	ev := "auth.link.ok"
	if recovery {
		ev = "auth.recovery.ok"
	}
	platform.Audit(r, ev, core.Obj{"user": user, "msg": linkMsg(row, dropped)})
	return core.WithCookies(core.JSON(200, core.Obj{"user": platform.PublicUser(user)}), core.SessionCookie(user, 0))
}

// oldestPasskey is the passkey used longest ago (`String(a.lastUsed || a.created || ”)`, sorted):
// the one a recovery code replaces when the profile is full.
func oldestPasskey(user core.Obj) core.Obj {
	list := passkeys.ListPasskeys(core.DB, core.Str(user, "id"))
	if len(list) == 0 {
		return nil
	}
	sort.SliceStable(list, func(i, j int) bool { return usedAt(list[i]) < usedAt(list[j]) })
	return list[0]
}

func usedAt(c core.Obj) string {
	if v := core.Text(c["lastUsed"]); v != "" {
		return v
	}
	return core.Text(c["created"])
}

// linkMsg is `[name, dropped && 'replaced ' + (dropped.name || 'a passkey')].filter(Boolean).join(', ')`:
// what the log says about the passkey just added, and the one it replaced.
func linkMsg(row, dropped core.Obj) string {
	var parts []string
	if name := core.Str(row, "name"); name != "" {
		parts = append(parts, name)
	}
	if dropped != nil {
		name := core.Str(dropped, "name")
		if name == "" {
			name = "a passkey"
		}
		parts = append(parts, "replaced "+name)
	}
	return strings.Join(parts, ", ")
}
