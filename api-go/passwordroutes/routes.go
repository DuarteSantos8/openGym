// Package passwordroutes is password sign-in next to passkeys (#118), the port of server.js
// 1637-1919: signing in with a name (or a sign-in e-mail) and a password, creating a profile that
// way, setting, changing and removing a password in Settings, the same for the address, and the
// admin's one-time reset code with the route that redeems it.
//
// Optional, per instance (PASSWORD_LOGIN) and per profile: nobody has a password until they set
// one, and with the flag off none of these routes exists (a plain 404) and a password kept from
// when it was on neither signs in nor proves anything. Everything they share lives in
// app/platform (names, addresses, the proof of ownership, the sign-in throttle) and app/password
// (hashing, the policy, reset codes); this package is the routes themselves.
package passwordroutes

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/password"
	"app/platform"
)

// Routes registers the password routes. With PASSWORD_LOGIN off server.js leaves the whole table
// out of its dispatcher, so each of them is a plain 404 and nothing is counted against the burst
// budget; the same here means not registering them at all.
func Routes(route *routing.Router) {
	if !core.PasswordLogin {
		return
	}
	core.Handle(route, "POST /api/login/password", login)
	core.Handle(route, "POST /api/register/password", register)
	core.Handle(route, "GET /api/account/password", accountPassword)
	core.Handle(route, "POST /api/account/password", setPassword)
	core.Handle(route, "DELETE /api/account/password", removePassword)
	core.Handle(route, "POST /api/account/email", setEmail)
	core.Handle(route, "DELETE /api/account/email", removeEmail)
	core.Handle(route, "POST /api/admin/user/password-reset", adminReset)
	core.Handle(route, "POST /api/login/password-reset", redeemReset)
}

// init makes the dummy hash at start, as server.js's `if (PASSWORD_LOGIN) warmUp()` does, so the
// first sign-in as a name nobody has is not the one that pays for it.
func init() {
	core.OnStart(func() error {
		if core.PasswordLogin {
			password.WarmUp()
		}
		return nil
	})
}

// login signs in with the profile name (or the sign-in address) and the password. A name nobody
// has and a wrong password take the same work and get the same answer (password.VerifyPassword
// spends a hash against a dummy), so the time an answer takes does not say which names exist.
func login(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	target := platform.LoginTarget(body)
	pw, _ := body["password"].(string)
	if target == nil || pw == "" {
		return core.JSON(400, core.Obj{"error": "name and password required", "code": "missing"})
	}
	check, res := platform.PasswordAttempt(r, target.Key)
	if res != nil {
		return res
	}
	user := target.User
	rec := core.Sub(user, "pw")
	ok, err := check.Verify(pw, core.Str(rec, "h"))
	if err != nil {
		return core.Fail(err)
	}
	if !ok {
		unknown := "unknown-name"
		if target.Email {
			unknown = "unknown-email"
		}
		check.Failed(user, "bad-password", unknown)
		return core.JSON(401, platform.Wrong)
	}
	// Right for the password read before the hash — which a change, an admin reset or a removal
	// may have replaced since. A session signed now would carry the account's *new* session version
	// and outlive the "signed out everywhere" that came with it, so the old password gets nothing.
	// It is not counted as a wrong one either.
	still := func() bool {
		if !platform.HasPassword(user) {
			return false
		}
		cur := core.Sub(user, "pw")
		if cur == nil || core.Str(cur, "h") != core.Str(rec, "h") || core.Str(cur, "set") != core.Str(rec, "set") {
			return false
		}
		now := target.Resolve()
		return now != nil && core.Str(now, "id") == core.Str(user, "id")
	}
	if !still() {
		check.Void()
		return core.JSON(401, platform.Wrong)
	}
	if core.Truthy(user["disabled"]) {
		check.Void()
		platform.Audit(r, "auth.password.fail", core.Obj{"ok": false, "user": user, "msg": "account-disabled"})
		return core.JSON(403, core.Obj{"error": "this account has been disabled", "code": "disabled"})
	}
	check.OK()
	if res := platform.OIDCOnlyRefused(user); res != nil {
		platform.Audit(r, "auth.password.fail", core.Obj{"ok": false, "user": user, "msg": "oidc-only"})
		return res
	}
	// A hash made with older parameters is replaced now, while the password is at hand.
	if password.NeedsRehash(core.Str(rec, "h")) {
		var h string
		var herr error
		core.Yield(func() { h, herr = password.HashPassword(pw) })
		if herr == nil {
			if still() {
				rec["h"] = h
				_ = core.SaveDB()
			}
		} else if !errors.Is(herr, password.ErrBusy) {
			return core.Fail(herr)
		}
		// The same question again: the password may have changed while the new hash was made.
		if !still() {
			return core.JSON(401, platform.Wrong)
		}
	}
	platform.Audit(r, "auth.password.ok", core.Obj{"user": user})
	return core.WithCookies(core.JSON(200, core.Obj{"user": platform.PublicUser(user)}), core.SessionCookie(user, 0))
}

// register is create-profile with a password, for browsers that cannot make a passkey at all. Same
// invite rules as /api/register/*, checked again and burned after the hash.
func register(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	name := clip(strings.TrimSpace(core.Text(body["name"])), 40)
	if name == "" {
		return core.JSON(400, core.Obj{"error": "name required", "code": "missing"})
	}
	code := strings.ToUpper(strings.TrimSpace(core.Text(body["code"])))
	invite := func() core.Obj {
		for _, inv := range core.Records(core.Table("invites")) {
			c, isStr := inv["code"].(string)
			if isStr && c == code && !core.Truthy(inv["usedBy"]) && !core.Truthy(inv["revoked"]) {
				return inv
			}
		}
		return nil
	}
	if core.InviteOnly {
		if res := platform.AddressPaused(r, "signup"); res != nil {
			return res
		}
		if invite() == nil {
			platform.Audit(r, "auth.register.denied", core.Obj{"ok": false, "name": name, "msg": "invite-rejected"})
			platform.StrikeAddress(r, "signup")
			return core.JSON(403, core.Obj{"error": "a valid invite code is required", "code": "invite"})
		}
	}
	if problem := password.PasswordProblem(body["password"], name); problem != "" {
		return platform.PolicyError(problem)
	}
	taken := func() *web.Response {
		return core.JSON(409, core.Obj{"error": "another profile already signs in with this name", "code": "name-taken"})
	}
	// A name is also matched against every sign-in e-mail (platform.NameTaken), so a name that is an
	// address is the e-mail question asked through the name field: it waits for the hash below and
	// counts against the address like the e-mail field does, or it would answer "in use" for any
	// address at once and without limit.
	nameIsAddress := strings.Contains(name, "@")
	if nameIsAddress {
		if res := platform.AddressPaused(r, "email"); res != nil {
			return res
		}
	} else if platform.NameTaken(name, "") {
		return taken()
	}
	// An e-mail is optional here. One already in use counts against the address, the way it does in
	// Settings: this route needs no session, so it is the cheaper place to ask — but only after the
	// hash and the invite check that follows it.
	rawEmail, given := body["email"].(string)
	hasEmail := given && strings.TrimSpace(rawEmail) != ""
	email := ""
	if hasEmail {
		if email = password.NormalizeEmail(rawEmail); email == "" {
			return core.JSON(400, platform.EmailErrors["invalid"])
		}
		if res := platform.AddressPaused(r, "email"); res != nil {
			return res
		}
	}
	pw, _ := body["password"].(string) // a string here: PasswordProblem refused anything else
	var h string
	var herr error
	core.Yield(func() { h, herr = password.HashPassword(pw) })
	if herr != nil {
		return core.Fail(herr)
	}
	var inv core.Obj
	if core.InviteOnly {
		if inv = invite(); inv == nil {
			platform.Audit(r, "auth.register.fail", core.Obj{"ok": false, "name": name, "msg": "invite-invalid"})
			return core.JSON(403, core.Obj{"error": "invite code is no longer valid, ask for a new one", "code": "invite"})
		}
	}
	if platform.NameTaken(name, "") {
		// No name in the row: it is an address, and the log keeps none (MaskEmail is for owners).
		if nameIsAddress {
			platform.StrikeAddress(r, "email")
			platform.Audit(r, "auth.register.fail", core.Obj{"ok": false, "msg": "email-taken"})
		}
		return taken()
	}
	// No await from here to the push: nothing can take the address between this check and it.
	if email != "" && platform.EmailTaken(email, "") {
		platform.StrikeAddress(r, "email")
		platform.Audit(r, "auth.register.fail", core.Obj{"ok": false, "name": name, "msg": "email-taken"})
		return core.JSON(409, platform.EmailErrors["taken"])
	}
	created := core.ISO(core.NowMs())
	user := core.Obj{"id": newID(), "name": name, "created": created, "pw": core.Obj{"h": h, "set": created}}
	if email != "" {
		user["email"] = email
	}
	msg := "password"
	if inv != nil {
		msg = core.Str(inv, "code") + " · password"
		user["invitedBy"] = core.Str(inv, "code")
		inv["usedBy"] = user["id"]
		inv["usedAt"] = created
	}
	platform.ClaimFirstAdmin(r, user)
	core.Append("users", user)
	_ = core.SaveDB()
	platform.Audit(r, "auth.register.ok", core.Obj{"user": user, "msg": msg})
	return core.WithCookies(core.JSON(200, core.Obj{"user": platform.PublicUser(user)}), core.SessionCookie(user, 0))
}

// accountPassword is what Settings shows: whether a password is set, and whether it could be
// removed.
func accountPassword(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	var setAt any
	if pw := core.Sub(user, "pw"); pw != nil && core.Truthy(pw["set"]) {
		setAt = pw["set"]
	}
	var email any
	if e := core.Str(user, "email"); e != "" {
		email = e // only the owner's own session is ever handed their address
	}
	return core.JSON(200, core.Obj{
		"set":       platform.HasPassword(user),
		"setAt":     setAt,
		"passkeys":  platform.PasskeyCount(user),
		"name":      core.Str(user, "name"),
		"nameTaken": platform.NameTaken(core.Str(user, "name"), core.Str(user, "id")),
		"email":     email,
	})
}

// setPassword sets or changes it. Proof first: the current password when there is one, or a passkey
// assertion made for this request (which is also how a forgotten password is replaced by its owner).
func setPassword(r *web.Request) *web.Response {
	s := core.SessionOf(r)
	if s == nil {
		return core.Err(401, "not signed in")
	}
	user := s.User
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	next, _ := body["next"].(string)
	name, uid := core.Str(user, "name"), core.Str(user, "id")
	if problem := password.PasswordProblem(body["next"], name); problem != "" {
		return platform.PolicyError(problem)
	}
	taken := func() *web.Response {
		return core.JSON(409, core.Obj{"error": "another profile already signs in with this name", "code": "name-taken"})
	}
	if platform.NameTaken(name, uid) {
		return taken()
	}
	proof, res := platform.ProveOwner(r, user, body, "password")
	if res != nil {
		return res
	}
	var h string
	var herr error
	core.Yield(func() { h, herr = password.HashPassword(next) })
	if herr != nil {
		return core.Fail(herr)
	}
	// Everything above awaited: an admin reset, a disable or "sign out everywhere" may have ended
	// this session in the meantime, and a password set now would outlive that.
	if cur := core.SessionOf(r); cur == nil || core.Str(cur.User, "id") != uid {
		return core.Err(401, "not signed in")
	}
	if platform.NameTaken(name, uid) {
		return taken()
	}
	first := !platform.HasPassword(user)
	platform.SetPassword(user, h)
	// Whatever pause wrong guesses put on this account was about a password that no longer exists.
	platform.ACCOUNT_FAILS.Clear(platform.AcctKey(user))
	_ = core.SaveDB()
	ev := "auth.password.change"
	if first {
		ev = "auth.password.set"
	}
	platform.Audit(r, ev, core.Obj{"user": user, "msg": proof})
	// This session carries on under the new version: a new cookie, or a new token for a phone.
	if s.Bearer {
		return core.JSON(200, core.Obj{"ok": true, "token": core.MakeSession(user, "b", 0)})
	}
	return core.WithCookies(core.JSON(200, core.Obj{"ok": true}), core.SessionCookie(user, 0))
}

// removePassword. Never the last way in: a profile with no passkey keeps its password, because
// nothing else could sign it in again. Same proof as setting one, asked only once the removal could
// go ahead, so a refusal the profile's state already decides spends no passkey prompt and no
// password check. Existing sessions are left alone; "sign out everywhere" ends them.
func removePassword(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	lastWayIn := func() *web.Response {
		return core.JSON(409, core.Obj{"error": "the password is the only way into this profile", "code": "last-way-in"})
	}
	if !platform.HasPassword(user) {
		return core.JSON(200, core.Obj{"ok": true})
	}
	if platform.PasskeyCount(user) == 0 && !platform.OIDCWayIn(user) {
		return lastWayIn()
	}
	proof, res := platform.ProveOwner(r, user, body, "password-remove")
	if res != nil {
		return res
	}
	// Everything above awaited: the session may have ended, and the profile's last passkey may have
	// been removed by a request that ran alongside this one.
	uid := core.Str(user, "id")
	if cur := core.ReadSession(r); cur == nil || core.Str(cur, "id") != uid {
		return core.Err(401, "not signed in")
	}
	if proof == "passkey" {
		_ = core.SaveDB() // the confirming passkey's counter and last use
	}
	if !platform.HasPassword(user) {
		return core.JSON(200, core.Obj{"ok": true})
	}
	if platform.PasskeyCount(user) == 0 && !platform.OIDCWayIn(user) {
		return lastWayIn()
	}
	delete(user, "pw")
	_ = core.SaveDB()
	platform.Audit(r, "auth.password.remove", core.Obj{"user": user})
	return core.JSON(200, core.Obj{"ok": true})
}

// setEmail sets, changes or (an empty or null address) removes the address this profile may sign in
// with. An address already in use is refused only after the proof, and counts against the caller's
// address and account, so asking whether an address is in use costs a passkey prompt or a password
// check and runs out after a few tries.
func setEmail(r *web.Request) *web.Response {
	s := core.SessionOf(r)
	if s == nil {
		return core.Err(401, "not signed in")
	}
	user := s.User
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if v, has := body["email"]; !has || v == nil || (isStr(v) && strings.TrimSpace(v.(string)) == "") {
		return platform.RemoveEmail(r, user, body)
	}
	email := password.NormalizeEmail(body["email"])
	if email == "" {
		return core.JSON(400, platform.EmailErrors["invalid"])
	}
	if email == core.Str(user, "email") {
		return core.JSON(200, core.Obj{"ok": true, "email": email})
	}
	acct := "email|" + platform.AcctKey(user)
	if res := emailPause(r, acct); res != nil {
		return res
	}
	proof, res := platform.ProveOwner(r, user, body, "email")
	if res != nil {
		return res
	}
	uid := core.Str(user, "id")
	if cur := core.SessionOf(r); cur == nil || core.Str(cur.User, "id") != uid {
		return core.Err(401, "not signed in")
	}
	if res := emailPause(r, acct); res != nil {
		return res
	}
	if platform.EmailTaken(email, uid) {
		if proof == "passkey" {
			_ = core.SaveDB() // the confirming passkey's counter and last use
		}
		platform.StrikeAddress(r, "email")
		if platform.ADDR_FAILS != nil {
			platform.ADDR_FAILS.Fail(acct)
		}
		platform.Audit(r, "auth.email.fail", core.Obj{"ok": false, "user": user, "msg": "email-taken"})
		return core.JSON(409, platform.EmailErrors["taken"])
	}
	first := core.Str(user, "email") == ""
	user["email"] = email
	_ = core.SaveDB()
	ev := "auth.email.change"
	if first {
		ev = "auth.email.set"
	}
	platform.Audit(r, ev, core.Obj{"user": user, "msg": proof + " · " + password.MaskEmail(email)})
	return core.JSON(200, core.Obj{"ok": true, "email": email})
}

// removeEmail is DELETE /api/account/email: the same removal, with the session as the only name for
// the profile (the body carries the proof, not the address).
func removeEmail(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	return platform.RemoveEmail(r, user, body)
}

// adminReset hands out a one-time code. Issuing it ends the old password and every session of the
// account at once (a password someone else may know should not keep working for the day the code is
// valid); passkeys are left alone, and the code is stored only as a hash. Admin accounts are
// refused, as they are by disable: one admin must not be able to take over another's login.
func adminReset(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	id, _ := body["id"].(string)
	u := core.UserByID(id)
	if u == nil {
		return core.JSON(404, core.Obj{"error": "no such user"})
	}
	if core.IsAdmin(u) {
		return core.JSON(400, core.Obj{"error": "an admin sets their own password in Settings"})
	}
	if platform.NameTaken(core.Str(u, "name"), core.Str(u, "id")) {
		return core.JSON(409, core.Obj{"error": "another profile already signs in with this name", "code": "name-taken"})
	}
	code, cerr := password.MakeResetCode()
	if cerr != nil {
		return core.Fail(cerr)
	}
	exp := core.NowMs() + float64(password.ResetTTLMs)
	// Ending every session, pairing code and device link of the account is exactly what SetPassword
	// does; only the record it stores is replaced right after by the one-time code's.
	platform.SetPassword(u, "")
	delete(u, "pw")
	u["pwReset"] = core.Obj{"h": password.HashResetCode(code), "exp": exp, "by": core.Str(admin, "id")}
	platform.DropPresence(core.Str(u, "id"))
	_ = core.SaveDB()
	platform.Audit(r, "admin.password.reset", core.Obj{"user": admin, "target": u})
	return core.JSON(200, core.Obj{"ok": true, "name": core.Str(u, "name"), "code": code, "expires": exp})
}

// redeemReset is the other end of the admin's code: the name or the e-mail, in the same fields
// sign-in takes them, and a password of the person's choosing.
//
// Wrong codes count against the address only. A per-name pause would add nothing against a 60-bit
// code that lives a day, and would let anyone who knows the name keep the real code refused for
// that whole day — after the reset has already removed the old password.
func redeemReset(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	target := platform.LoginTarget(body)
	code := clip(core.Text(body["code"]), 64)
	if target == nil || code == "" {
		return core.JSON(400, core.Obj{"error": "name and code required", "code": "missing"})
	}
	if res := platform.AddressPaused(r, "password"); res != nil {
		return res
	}
	k := target.K
	find := func() core.Obj {
		for _, u := range core.Users() {
			reset := core.Sub(u, "pwReset")
			if reset == nil {
				continue
			}
			if password.NameKey(core.Str(u, "name")) != k && core.Str(u, "email") != k {
				continue
			}
			if password.ResetCodeMatches(code, reset) {
				return u
			}
		}
		return nil
	}
	invalid := func() *web.Response {
		return core.JSON(400, core.Obj{"error": "that reset code is wrong or has expired", "code": "reset-invalid"})
	}
	taken := func() *web.Response {
		return core.JSON(409, core.Obj{"error": "another profile already signs in with this name", "code": "name-taken"})
	}
	user := find()
	if user == nil {
		platform.StrikeAddress(r, "password")
		platform.Audit(r, "auth.password.reset", core.Obj{"ok": false, "msg": "reset-invalid"})
		return invalid()
	}
	if core.Truthy(user["disabled"]) {
		platform.Audit(r, "auth.password.reset", core.Obj{"ok": false, "user": user, "msg": "account-disabled"})
		return core.JSON(403, core.Obj{"error": "this account has been disabled", "code": "disabled"})
	}
	if res := platform.OIDCOnlyRefused(user); res != nil {
		return res
	}
	// The code is good and stays good until a password is actually set with it.
	next, _ := body["next"].(string)
	name, uid := core.Str(user, "name"), core.Str(user, "id")
	if problem := password.PasswordProblem(body["next"], name); problem != "" {
		return platform.PolicyError(problem)
	}
	if platform.NameTaken(name, uid) {
		return taken()
	}
	var h string
	var herr error
	core.Yield(func() { h, herr = password.HashPassword(next) })
	if herr != nil {
		return core.Fail(herr)
	}
	// Single use: a second request that raced this one through the hash finds the code gone.
	if now := find(); now == nil || core.Str(now, "id") != uid {
		return invalid()
	}
	if platform.NameTaken(name, uid) {
		return taken()
	}
	platform.SetPassword(user, h)
	platform.ACCOUNT_FAILS.Clear(platform.AcctKey(user))
	_ = core.SaveDB()
	platform.Audit(r, "auth.password.reset", core.Obj{"user": user})
	return core.WithCookies(core.JSON(200, core.Obj{"user": platform.PublicUser(user)}), core.SessionCookie(user, 0))
}

// emailPause is the account's and the caller's address pause in front of asking about an address:
// the JS asks ADDR_FAILS for the account's own key first, then the per-address "email" kind.
func emailPause(r *web.Request, acct string) *web.Response {
	if platform.ADDR_FAILS != nil {
		if wait := platform.ADDR_FAILS.RetryAfter(acct); wait > 0 {
			return platform.TooMany(wait)
		}
	}
	return platform.AddressPaused(r, "email")
}

// newID is crypto.randomBytes(12).toString('base64url'): the profile's id.
func newID() string {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand does not fail; a guessed id would be another profile's
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func isStr(v any) bool { _, ok := v.(string); return ok }

// clip is String(v).slice(0, n) for the two places server.js clips what a client sent.
func clip(s string, n int) string { return core.JSSlice(s, n) }
