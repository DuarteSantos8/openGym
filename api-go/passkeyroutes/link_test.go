/*
The device-link half of api/test/server-passkeys.test.js, and the recovery cases of
server-recovery.test.js that the link routes decide: a code made with proof, kept only as a hash,
redeemed once by a passkey that signs the device in, and the replacement of a full profile's oldest
passkey when a recovery code is used.
*/

package passkeyroutes_test

import (
	"regexp"
	"strings"
	"testing"

	"app/core"
	"app/devicelink"
	"app/passkeys"
)

var linkCode = regexp.MustCompile(`^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$`)

func TestADeviceLinkIsKeptOnlyAsAHashAndRedeemedOnce(t *testing.T) {
	app := newApp(t, nil)
	key, phone := newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip, client := "198.51.100.40", as(app, "u1", "198.51.100.40")

	is(t, "making one needs a session", app.WithIP(ip).PostJSON("/api/account/device-link", core.Obj{}).Status, 401)
	is(t, "and a proof", status(t, client.PostJSON("/api/account/device-link", core.Obj{}), 403)["code"], "passkey-required")

	made := status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, key, ip)), 200)
	code := core.Str(made, "code")
	if !linkCode.MatchString(code) {
		t.Fatalf("the code: %q", code)
	}
	now := core.NowMs()
	exp := core.Num(made, "expires")
	if !(exp > now+9*60000 && exp <= now+10*60000) {
		t.Fatalf("expires: %v", exp)
	}
	stored := core.Records(core.Table("deviceLinks"))
	if len(stored) != 1 || core.Str(stored[0], "userId") != "u1" || core.Str(stored[0], "h") != devicelink.HashLinkCode(code) {
		t.Fatalf("the stored link: %v", stored)
	}
	if strings.Contains(core.Str(stored[0], "h"), strings.ReplaceAll(code, "-", "")) {
		t.Fatal("the code itself is in db.json")
	}
	if !auditHas(t, "auth.link.create", core.Obj{"uid": "u1", "msg": "passkey"}) {
		t.Fatalf("no auth.link.create row: %v", audit(t))
	}

	// The other device, signed in as nobody.
	opt := status(t, app.WithIP("198.51.100.41").PostJSON("/api/device-link/options", core.Obj{"code": strings.ToLower(code)}), 200)
	is(t, "whose code", opt["name"], "Ana")
	is(t, "told apart by id", opt["id"], "u1")
	is(t, "the excluded passkeys", cellIDs(core.Sub(opt, "options")["excludeCredentials"]), []string{key.id()})
	done := app.WithIP("198.51.100.41").PostJSON("/api/device-link/verify", core.Obj{
		"code": code, "cid": opt["cid"], "name": "Phone",
		"credential": phone.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	})
	body := status(t, done, 200)
	is(t, "signed in as the code's owner", core.Sub(body, "user"), core.Obj{"id": "u1", "name": "Ana", "admin": false})
	if done.Header.Get("Set-Cookie") == "" {
		t.Fatal("redeeming signs the device in")
	}
	row := credByID(phone.id())
	is(t, "the new passkey's owner", core.Str(row, "userId"), "u1")
	is(t, "its name", core.Str(row, "name"), "Phone")
	is(t, "burned", len(core.Table("deviceLinks")), 0)
	if !auditHas(t, "auth.link.ok", core.Obj{"uid": "u1", "msg": "Phone"}) {
		t.Fatalf("no auth.link.ok row: %v", audit(t))
	}

	// Used: gone for good, whichever step tries it.
	again := status(t, app.WithIP("198.51.100.42").PostJSON("/api/device-link/options", core.Obj{"code": code}), 400)
	is(t, "used up", again["code"], "link-invalid")
	is(t, "no second passkey", len(core.Table("creds")), 2)
}

func TestAPasswordOnlyProfileCanMakeALinkWithItsPassword(t *testing.T) {
	app := newApp(t, map[string]string{"PASSWORD_LOGIN": "1"})
	phone := newSoftKey(t)
	withPasswordUser(t, "u1", "Ana")
	saveDB(t)
	ip := "198.51.100.43"

	made := status(t, as(app, "u1", ip).PostJSON("/api/account/device-link", core.Obj{"current": goodPassword}), 200)
	if !auditHas(t, "auth.link.create", core.Obj{"msg": "password"}) {
		t.Fatalf("no auth.link.create with the password proof: %v", audit(t))
	}
	opt := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": made["code"]}), 200)
	status(t, app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": made["code"], "cid": opt["cid"],
		"credential": phone.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	}), 200)
	is(t, "the phone's passkey", core.Str(core.Records(core.Table("creds"))[0], "userId"), "u1")
}

func TestExpiredReplacedAndDisabledLinksAreJustWrong(t *testing.T) {
	app := newApp(t, nil)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", core.Obj{"disabled": true})
	now := core.NowMs()
	expired, locked, good := "ABCD-EFGH-JKLM", "QQQQ-RRRR-SSSS", "ZZZZ-YYYY-XXXX"
	core.Append("deviceLinks", core.Obj{"h": devicelink.HashLinkCode(expired), "userId": "u1", "exp": now - 1000, "created": now - 601000})
	core.Append("deviceLinks", core.Obj{"h": devicelink.HashLinkCode(locked), "userId": "u2", "exp": now + 60000, "created": now})
	core.Append("deviceLinks", core.Obj{"h": devicelink.HashLinkCode(good), "userId": "u1", "exp": now + 60000, "created": now})
	saveDB(t)
	ip := "198.51.100.44"

	for _, code := range []string{expired, locked, "", strings.Repeat("x", 5000), good[:3]} {
		body := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": code}), 400)
		is(t, "wrong, used or expired: "+code[:min(len(code), 12)], body["code"], "link-invalid")
	}
	is(t, "a non-string code", app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": core.Obj{"toString": 1}}).Status, 400)
	if !auditHas(t, "auth.link.fail", core.Obj{"msg": "user-unavailable", "uid": "u2"}) {
		t.Fatalf("no auth.link.fail for the disabled profile: %v", audit(t))
	}
}

func TestANewerLinkReplacesTheOlderOne(t *testing.T) {
	app := newApp(t, nil)
	key := newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip, client := "198.51.100.45", as(app, "u1", "198.51.100.45")

	first := core.Str(status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, key, ip)), 200), "code")
	second := core.Str(status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, key, ip)), 200), "code")
	is(t, "the older one is gone", app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": first}).Status, 400)
	is(t, "the newer one works", app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": second}).Status, 200)
}

func TestRemovingAPasskeyDropsAnUnusedCode(t *testing.T) {
	app := newApp(t, nil)
	key, stolen := newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	addCred(t, stolen, "u1", core.Obj{"name": "Old phone"})
	saveDB(t)
	ip, client := "198.51.100.54", as(app, "u1", "198.51.100.54")

	// Whoever holds the lost phone makes a code with its passkey…
	code := core.Str(status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, stolen, ip)), 200), "code")
	is(t, "one live code", len(core.Table("deviceLinks")), 1)
	// …the owner removes that passkey…
	status(t, client.DeleteJSON("/api/account/passkeys?id="+stolen.id(), stepUp(t, app, key, ip)), 200)
	is(t, "the code goes with it", len(core.Table("deviceLinks")), 0)
	// …and the code no longer adds a new one.
	opt := status(t, app.WithIP("203.0.113.54").PostJSON("/api/device-link/options", core.Obj{"code": code}), 400)
	is(t, "burned with the passkey", opt["code"], "link-invalid")
	is(t, "nothing added", cellIDs(core.Table("creds")), []string{key.id()})

	// A refused removal leaves the owner's own code alone.
	mine := core.Str(status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, key, ip)), 200), "code")
	is(t, "the last passkey stays", client.DeleteJSON("/api/account/passkeys?id="+key.id(), stepUp(t, app, key, ip)).Status, 409)
	is(t, "its code still works", app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": mine}).Status, 200)
}

func TestWrongCodesPauseLinkRedemptionForTheAddress(t *testing.T) {
	app := newApp(t, nil)
	key := newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip, client := "198.51.100.49", as(app, "u1", "198.51.100.50")
	code := core.Str(status(t, client.PostJSON("/api/account/device-link", stepUp(t, app, key, "198.51.100.50")), 200), "code")

	// 20 wrong codes are free; the 21st is still answered, and starts the pause.
	for i := 0; i < 21; i++ {
		if got := app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": "WRONG" + core.JSNumber(float64(i))}).Status; got != 400 {
			t.Fatalf("attempt %d: %d", i, got)
		}
	}
	paused := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": "ZZZZ-ZZZZ-ZZZZ"}), 429)
	is(t, "paused", paused["code"], "locked")
	if core.Num(paused, "retryAfter") <= 0 {
		t.Fatalf("no retryAfter: %v", paused)
	}
	// Even the right code waits at that address…
	is(t, "the right code waits", app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": code}).Status, 429)
	is(t, "and so does redeeming", app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{"code": code}).Status, 429)
	if !auditHas(t, "auth.throttled", core.Obj{"msg": "link"}) {
		t.Fatalf("no auth.throttled row: %v", audit(t))
	}
	// …while another address redeems it.
	is(t, "another address", app.WithIP("198.51.100.51").PostJSON("/api/device-link/options", core.Obj{"code": code}).Status, 200)
}

func TestAChallengeFromOneCeremonyDoesNotFinishTheOther(t *testing.T) {
	app := newApp(t, nil)
	ana, bea, fresh := newSoftKey(t), newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "u2", "Bea", nil)
	addCred(t, ana, "u1", nil)
	addCred(t, bea, "u2", nil)
	saveDB(t)
	ip := "198.51.100.48"
	anaCode := core.Str(status(t, as(app, "u1", ip).PostJSON("/api/account/device-link", stepUp(t, app, ana, ip)), 200), "code")
	beaCode := core.Str(status(t, as(app, "u2", ip).PostJSON("/api/account/device-link", stepUp(t, app, bea, ip)), 200), "code")

	// Bea's options, Ana's code: the challenge belongs to the other link.
	beaOpt := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": beaCode}), 200)
	cross := status(t, app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": anaCode, "cid": beaOpt["cid"], "credential": fresh.attestation(core.Str(core.Sub(beaOpt, "options"), "challenge"), core.Origin),
	}), 400)
	is(t, "the other link's challenge", cross["code"], "challenge-expired")

	// A Settings ceremony's challenge presented as a link's.
	add := status(t, as(app, "u1", ip).PostJSON("/api/account/passkeys/options", stepUp(t, app, ana, ip)), 200)
	mixed := status(t, app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": anaCode, "cid": add["cid"], "credential": fresh.attestation(core.Str(core.Sub(add, "options"), "challenge"), core.Origin),
	}), 400)
	is(t, "an add ceremony's challenge", mixed["code"], "challenge-expired")

	// …and a link's challenge presented to Settings.
	linkOpt := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": anaCode}), 200)
	is(t, "a link's challenge", status(t, as(app, "u1", ip).PostJSON("/api/account/passkeys/verify", core.Obj{
		"cid": linkOpt["cid"], "credential": fresh.attestation(core.Str(core.Sub(linkOpt, "options"), "challenge"), core.Origin),
	}), 400)["code"], "challenge-expired")

	// Nor does a link's challenge finish a sign-up or a sign-in, nor prove a change.
	linkOpt = status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": anaCode}), 200)
	is(t, "a sign-up", app.WithIP(ip).PostJSON("/api/register/verify", core.Obj{
		"cid": linkOpt["cid"], "credential": fresh.attestation(core.Str(core.Sub(linkOpt, "options"), "challenge"), core.Origin),
	}).Status, 400)
	linkOpt = status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": anaCode}), 200)
	is(t, "a sign-in", app.WithIP(ip).PostJSON("/api/login/verify", core.Obj{
		"cid": linkOpt["cid"], "credential": ana.assertion(core.Str(core.Sub(linkOpt, "options"), "challenge")),
	}).Status, 400)
	linkOpt = status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": anaCode}), 200)
	is(t, "or a proof", status(t, as(app, "u1", ip).PostJSON("/api/account/device-link", core.Obj{
		"cid": linkOpt["cid"], "credential": ana.assertion(core.Str(core.Sub(linkOpt, "options"), "challenge")),
	}), 403)["code"], "passkey")
	is(t, "no profile and no passkey was made", len(core.Table("users"))+len(core.Table("creds")), 4)

	// Both codes still work for their own profiles.
	opt := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": beaCode}), 200)
	is(t, "Bea's code", core.Str(core.Sub(status(t, app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": beaCode, "cid": opt["cid"], "credential": fresh.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	}), 200), "user"), "id"), "u2")
}

func TestTwoDevicesRacingWithOneCode(t *testing.T) {
	app := newApp(t, nil)
	key, one, two := newSoftKey(t), newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip := "198.51.100.47"
	code := core.Str(status(t, as(app, "u1", ip).PostJSON("/api/account/device-link", stepUp(t, app, key, ip)), 200), "code")

	o1 := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": code}), 200)
	o2 := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": code}), 200)
	first := app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": code, "cid": o1["cid"], "credential": one.attestation(core.Str(core.Sub(o1, "options"), "challenge"), core.Origin),
	})
	second := app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": code, "cid": o2["cid"], "credential": two.attestation(core.Str(core.Sub(o2, "options"), "challenge"), core.Origin),
	})
	is(t, "one wins", []int{first.Status, second.Status}, []int{200, 400})
	is(t, "and only it has a cookie", first.Header.Get("Set-Cookie") != "" && second.Header.Get("Set-Cookie") == "", true)
	is(t, "one new passkey", len(core.Table("creds")), 2)
}

func TestALinkDroppedMidCeremonyMakesNoPasskey(t *testing.T) {
	app := newApp(t, nil)
	key, thief := newSoftKey(t), newSoftKey(t)
	addUser(t, "u1", "Ana", nil)
	addCred(t, key, "u1", nil)
	saveDB(t)
	ip := "198.51.100.46"
	code := core.Str(status(t, as(app, "u1", ip).PostJSON("/api/account/device-link", stepUp(t, app, key, ip)), 200), "code")
	opt := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": code}), 200)

	// "Sign out everywhere" is another unit's route; dropping the code is what it does to links.
	devicelink.DropDeviceLinks(core.DB, "u1")
	saveDB(t)
	late := app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": code, "cid": opt["cid"], "credential": thief.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	})
	is(t, "the dropped code", status(t, late, 400)["code"], "link-invalid")
	if late.Header.Get("Set-Cookie") != "" {
		t.Fatal("a link that no longer exists signs nobody in")
	}
	is(t, "no passkey", len(core.Table("creds")), 1)
}

func TestARecoveryCodeMakesRoomOnAFullProfile(t *testing.T) {
	app := newApp(t, nil)
	addUser(t, "u1", "Ana", nil)
	addUser(t, "o1", "Olga", core.Obj{"admin": true, "owner": true})
	keys := make([]*softKey, passkeys.MaxPasskeys)
	for i := range keys {
		keys[i] = newSoftKey(t)
		addCred(t, keys[i], "u1", core.Obj{
			"name":     "Key " + core.JSNumber(float64(i)),
			"lastUsed": core.ISO(float64(i) * 86400000),
		})
	}
	// A recovery code, made by the admin (platform.IssueRecovery): a day, marked, hashed.
	code, _ := devicelink.CreateDeviceLink(core.DB, "u1", core.NowMs(), devicelink.RecoveryTTLMs,
		core.Obj{"kind": "recovery", "by": "o1"})
	saveDB(t)
	ip := "198.51.100.55"

	opt := status(t, app.WithIP(ip).PostJSON("/api/device-link/options", core.Obj{"code": code}), 200)
	is(t, "a recovery code", opt["recovery"], true)
	is(t, "whose", opt["name"], "Ana")
	fresh := newSoftKey(t)
	done := status(t, app.WithIP(ip).PostJSON("/api/device-link/verify", core.Obj{
		"code": code, "cid": opt["cid"], "name": "New phone",
		"credential": fresh.attestation(core.Str(core.Sub(opt, "options"), "challenge"), core.Origin),
	}), 200)
	is(t, "signed in", core.Str(core.Sub(done, "user"), "id"), "u1")
	ids := cellIDs(core.Table("creds"))
	is(t, "still a full profile", len(ids), passkeys.MaxPasskeys)
	if credByID(keys[0].id()) != nil {
		t.Fatal("the one used longest ago made room")
	}
	if credByID(fresh.id()) == nil {
		t.Fatal("the new passkey is there")
	}
	if !auditHas(t, "auth.recovery.ok", core.Obj{"uid": "u1", "msg": "New phone, replaced Key 0"}) {
		t.Fatalf("no auth.recovery.ok row: %v", audit(t))
	}
}

func TestAFullProfileNeedsRecoveryForANewLink(t *testing.T) {
	app := newApp(t, nil)
	addUser(t, "u1", "Ana", nil)
	for i := 0; i < passkeys.MaxPasskeys; i++ {
		addCred(t, newSoftKey(t), "u1", nil)
	}
	saveDB(t)
	code, _ := devicelink.CreateDeviceLink(core.DB, "u1", core.NowMs(), devicelink.DeviceLinkTTLMs, nil)
	saveDB(t)
	// A full profile: only a recovery code would be let in, and this is an ordinary one.
	body := status(t, app.WithIP("198.51.100.56").PostJSON("/api/device-link/options", core.Obj{"code": code}), 409)
	is(t, "the limit", body["code"], "passkey-limit")
}
