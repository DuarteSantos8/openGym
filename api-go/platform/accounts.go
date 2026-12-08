// Password sign-in's account helpers (#118), the ones every auth route shares (server.js
// 1375-1606), plus issueRecovery, dataWritable and the OIDC-only refusal.
//
// The name someone signs in with is their profile name, compared the way password.NameKey folds
// it. Profile names were never unique, so the rule is narrower: no two profiles *with a password*
// may share a name. An e-mail is a second name to sign in with, unique across every profile.

package platform

import (
	"os"
	"strconv"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/devicelink"
	"app/password"
	"app/ratelimit"
)

// HasPassword is `!!(u && u.pw && typeof u.pw.h === 'string')`.
func HasPassword(u core.Obj) bool {
	pw := core.Sub(u, "pw")
	if pw == nil {
		return false
	}
	_, ok := pw["h"].(string)
	return ok
}

// PasswordWayIn is a password that counts for anything: one the instance still lets people sign
// in with. With PASSWORD_LOGIN off, a password kept from when it was on neither signs in nor
// proves anything.
func PasswordWayIn(u core.Obj) bool { return core.PasswordLogin && HasPassword(u) }

func passwordHolder(k string) core.Obj {
	for _, u := range core.Users() {
		if HasPassword(u) && password.NameKey(core.Str(u, "name")) == k {
			return u
		}
	}
	return nil
}

// HoldsName is a profile a name points at: one with a password, or an unused reset code, which
// holds the name while it waits.
func HoldsName(u core.Obj) bool {
	if HasPassword(u) {
		return true
	}
	reset := core.Sub(u, "pwReset")
	return reset != nil && core.Num(reset, "exp") > core.NowMs()
}

// NameTaken is whether a name is another profile's sign-in name (or its e-mail address).
func NameTaken(name, exceptID string) bool {
	k := password.NameKey(name)
	if k == "" {
		return false
	}
	for _, u := range core.Users() {
		if exceptID != "" && core.Str(u, "id") == exceptID {
			continue
		}
		if (HoldsName(u) && password.NameKey(core.Str(u, "name")) == k) || core.Str(u, "email") == k {
			return true
		}
	}
	return false
}

func emailHolder(e string) core.Obj {
	for _, u := range core.Users() {
		if HasPassword(u) && core.Str(u, "email") == e {
			return u
		}
	}
	return nil
}

// EmailTaken is whether an address is in use, or is another profile's sign-in name.
func EmailTaken(e, exceptID string) bool {
	if e == "" {
		return false
	}
	for _, u := range core.Users() {
		if exceptID != "" && core.Str(u, "id") == exceptID {
			continue
		}
		if core.Str(u, "email") == e || (HoldsName(u) && password.NameKey(core.Str(u, "name")) == e) {
			return true
		}
	}
	return false
}

// EmailErrors are the refusals of POST /api/account/email and its siblings.
var EmailErrors = map[string]core.Obj{
	"invalid": {"error": "that is not an e-mail address", "code": "email-invalid"},
	"taken":   {"error": "another profile already uses this e-mail address", "code": "email-taken"},
}

// AcctKey is what wrong passwords are counted against: the account, not what was typed.
func AcctKey(u core.Obj) string { return "acct:" + core.Str(u, "id") }

// Login is who a sign-in body names (LoginTarget).
type Login struct {
	K     string   // the identifier as folded (NameKey)
	User  core.Obj // the account it resolves to, or nil
	Email bool     // the identifier has an "@"
	Key   string   // what wrong passwords count against

	onlyEmail bool
}

// Resolve is who the identifier resolves to now; a change, reset or removal in between may have
// moved it, so a route asks again after a Yield.
func (l *Login) Resolve() core.Obj {
	if strings.Contains(l.K, "@") {
		if u := emailHolder(l.K); u != nil {
			return u
		}
	}
	if l.onlyEmail {
		return nil
	}
	return passwordHolder(l.K)
}

// LoginTarget is who a sign-in body names: `identifier` (what the app sends), `name` (what it
// sent before, and what older clients still send; an address typed there works too) or `email`
// (only an address). nil when the body names nobody.
func LoginTarget(body core.Obj) *Login {
	onlyEmail := body["identifier"] == nil && body["name"] == nil
	var v any
	switch {
	case body["identifier"] != nil:
		v = body["identifier"]
	case body["name"] != nil:
		v = body["name"]
	default:
		v = body["email"]
	}
	k := password.NameKey(clip(core.Text(v), 300))
	if k == "" {
		return nil
	}
	l := &Login{K: k, Email: strings.Contains(k, "@"), onlyEmail: onlyEmail}
	l.User = l.Resolve()
	if l.User != nil {
		l.Key = AcctKey(l.User)
	} else {
		l.Key = "id:" + k
	}
	return l
}

// PasskeyCount is how many passkeys the profile holds.
func PasskeyCount(u core.Obj) int {
	n := 0
	for _, c := range core.Records(core.Table("creds")) {
		if core.Str(c, "userId") == core.Str(u, "id") {
			n++
		}
	}
	return n
}

// OIDCWayIn is a linked provider identity, a way in while the provider is configured (and the
// same issuer).
func OIDCWayIn(u core.Obj) bool {
	link := core.Sub(u, "oidc")
	return OIDC.Enabled && link != nil &&
		strings.TrimRight(core.Str(link, "iss"), "/") == OIDC.Issuer
}

// OtherWaysIn is the ways in besides passkeys, for "never remove the last one".
func OtherWaysIn(u core.Obj) int {
	n := 0
	if PasswordWayIn(u) {
		n++
	}
	if OIDCWayIn(u) {
		n++
	}
	return n
}

// PublicUser is a profile as the app gets it.
func PublicUser(u core.Obj) core.Obj {
	out := core.Obj{"id": core.Str(u, "id"), "name": core.Str(u, "name"), "admin": core.IsAdmin(u)}
	if core.IsOwner(u) {
		out["owner"] = true
	}
	if OIDCWayIn(u) {
		out["oidc"] = true
	}
	return out
}

// PolicyErrors are the password policy refusals, by `passwordProblem`'s code.
var PolicyErrors = map[string]string{
	"too-short":  "the password needs at least " + strconv.Itoa(password.MinLength) + " characters",
	"too-long":   "the password can have at most " + strconv.Itoa(password.MaxLength) + " characters",
	"too-common": "this password is too easy to guess",
}

// PolicyError answers 400 with the policy sentence and its code.
func PolicyError(problem string) *web.Response {
	return core.JSON(400, core.Obj{"error": PolicyErrors[problem], "code": problem})
}

// Wrong is a refused sign-in.
var Wrong = core.Obj{"error": "wrong name or password", "code": "bad-credentials"}

// SetPassword stores a new password and ends every other session of the account, the way "sign
// out everywhere" does, pending pairing codes and device links included; the caller's own is
// re-issued by the route. Always a new record, never an edit of the old one: a check still
// running against the old one tells the two apart by that (see PasswordCheck in ProveOwner).
// Never saves; the route does.
func SetPassword(user core.Obj, h string) {
	user["pw"] = core.Obj{"h": h, "set": core.ISO(core.NowMs())}
	delete(user, "pwReset")
	user["sv"] = core.SessionVersion(user) + 1
	dropPairings(core.Str(user, "id"))
	devicelink.DropDeviceLinks(core.DB, core.Str(user, "id"))
}

// PasswordCheck is one password check counted against the account and the caller's address
// before it runs, so checks sent side by side cannot all start under one allowance. The caller
// settles it once: Failed for a wrong password, OK for a right one, Void when the answer says
// nothing against the password (the queue was full, the account is disabled, or the password
// changed while it was being checked).
type PasswordCheck struct {
	r      *web.Request
	k      string
	byName *ratelimit.Attempt
	byAddr *ratelimit.Attempt
}

// PasswordAttempt starts a check against the account key k (LoginTarget), or answers 429 itself
// and returns nil when either the account or the address is paused.
func PasswordAttempt(r *web.Request, k string) (*PasswordCheck, *web.Response) {
	addr := "password|" + LimitAddress(r)
	wait := 0
	if ACCOUNT_FAILS != nil {
		wait = ACCOUNT_FAILS.RetryAfter(k)
		if wait == 0 {
			wait = ADDR_FAILS.RetryAfter(addr)
		}
	}
	if wait > 0 {
		return nil, TooMany(wait)
	}
	return &PasswordCheck{r: r, k: k, byName: ACCOUNT_FAILS.Attempt(k), byAddr: ADDR_FAILS.Attempt(addr)}, nil
}

// Verify checks pw against stored, without hashing a megabyte to find out that it is wrong.
func (c *PasswordCheck) Verify(pw, stored string) (bool, error) {
	if password.PasswordLength(pw) > password.MaxLength {
		return false, nil
	}
	var ok bool
	var err error
	core.Yield(func() { ok, err = password.VerifyPassword(pw, stored) })
	if err != nil {
		c.Void()
		return false, err
	}
	return ok, nil
}

// Failed records a wrong password for a sign-in.
func (c *PasswordCheck) Failed(user core.Obj, msg, unknown string) {
	c.FailedFor(user, msg, unknown, "auth.password.fail", "")
}

// FailedFor records a wrong password for something that was not a sign-in at all, under the
// event the caller names (proveOwner logs a failed proof, not a failed sign-in).
func (c *PasswordCheck) FailedFor(user core.Obj, msg, unknown, ev, act string) {
	if user != nil {
		Audit(c.r, ev, core.Obj{"ok": false, "user": user, "msg": msg, "act": act})
	} else {
		Audit(c.r, ev, core.Obj{"ok": false, "msg": unknown, "act": act})
	}
	if c.byName.Lock > 0 {
		if user != nil {
			Audit(c.r, "auth.password.locked", core.Obj{"ok": false, "user": user})
		} else {
			Audit(c.r, "auth.password.locked", core.Obj{"ok": false, "msg": unknown})
		}
	}
	if c.byAddr.Lock > 0 {
		Audit(c.r, "auth.throttled", core.Obj{"ok": false, "msg": "password"})
	}
}

// OK settles a right password: the account starts over, the address keeps what it has run up.
func (c *PasswordCheck) OK() {
	ACCOUNT_FAILS.Clear(c.k)
	c.byAddr.Undo()
}

// Void takes both counted failures back.
func (c *PasswordCheck) Void() {
	c.byName.Undo()
	c.byAddr.Undo()
}

// ProveOwner is proof that whoever holds this session is the account's owner right now, for the
// changes that add or take away a lasting way in. Either a passkey assertion made for this
// request, or the current password while the instance offers password sign-in. It answers the
// refusal itself (res non-nil) or says which proof it was ('passkey', 'password', 'provider').
// act names the change being confirmed ('email', 'password-set', 'passkey-remove', ...).
func ProveOwner(r *web.Request, user, body core.Obj, act string) (string, *web.Response) {
	if provider, _ := body["provider"].(bool); provider && ProviderProof != nil {
		if ProviderProof(r, user) {
			return "provider", nil
		}
		return "", core.JSON(403, core.Obj{"error": "sign in with your provider again first", "code": "reauth-required"})
	}
	if core.Truthy(body["credential"]) {
		if PasskeyStepUp(user, body) {
			return "passkey", nil
		}
		Audit(r, "auth.proof.fail", core.Obj{"ok": false, "user": user, "msg": "step-up-failed", "act": act})
		return "", core.JSON(403, core.Obj{"error": "the passkey could not be verified", "code": "passkey"})
	}
	if !PasswordWayIn(user) {
		return "", core.JSON(403, core.Obj{"error": "confirm with your passkey first", "code": "passkey-required"})
	}
	current, _ := body["current"].(string)
	wrongCurrent := core.JSON(403, core.Obj{"error": "your current password is not right", "code": "current-wrong"})
	if current == "" {
		return "", core.JSON(403, core.Obj{"error": "enter your current password", "code": "current-required"})
	}
	check, res := PasswordAttempt(r, AcctKey(user))
	if res != nil {
		return "", res
	}
	rec := core.Sub(user, "pw")
	ok, err := check.Verify(current, core.Str(rec, "h"))
	if err != nil {
		return "", core.Fail(err)
	}
	if !ok {
		check.FailedFor(user, "bad-current", "", "auth.proof.fail", act)
		return "", wrongCurrent
	}
	// Changed or removed while it was being checked: it is no longer the current password. A
	// replacement is a new record ({h, set}); only a rehash edits the old one in place.
	cur := core.Sub(user, "pw")
	if cur == nil || core.Str(cur, "h") != core.Str(rec, "h") || core.Str(cur, "set") != core.Str(rec, "set") {
		check.Void()
		return "", wrongCurrent
	}
	check.OK()
	return "password", nil
}

// RemoveEmail takes the address away: the profile then signs in by its name only. Asks the same
// proof as setting one; a profile without an address gets 200 with none asked.
func RemoveEmail(r *web.Request, user, body core.Obj) *web.Response {
	if core.Str(user, "email") == "" {
		return core.JSON(200, core.Obj{"ok": true, "email": nil})
	}
	proof, res := ProveOwner(r, user, body, "email-remove")
	if res != nil {
		return res
	}
	if cur := core.ReadSession(r); cur == nil || core.Str(cur, "id") != core.Str(user, "id") {
		return core.Err(401, "not signed in")
	}
	delete(user, "email")
	_ = core.SaveDB()
	Audit(r, "auth.email.remove", core.Obj{"user": user, "msg": proof})
	return core.JSON(200, core.Obj{"ok": true, "email": nil})
}

// IssueRecovery makes a recovery code for target (#584): a device link that lives a day and says
// who made it (by: the admin, or nil for the server's own command). Making it signs the profile
// out everywhere, as a password reset does: it is asked for when the devices are lost, and a lost
// phone should not stay signed in for the day the code is good. Passkeys and the password are
// left alone. Saved and audited here, whoever asked; the returned link carries `exp`.
func IssueRecovery(r *web.Request, target, by core.Obj) (string, core.Obj) {
	target["sv"] = core.SessionVersion(target) + 1
	dropPairings(core.Str(target, "id"))
	devicelink.DropDeviceLinks(core.DB, core.Str(target, "id"))
	DropPresence(core.Str(target, "id"))
	who := "server"
	if by != nil {
		who = core.Str(by, "id")
	}
	code, link := devicelink.CreateDeviceLink(core.DB, core.Str(target, "id"), core.NowMs(), devicelink.RecoveryTTLMs,
		core.Obj{"kind": "recovery", "by": who})
	_ = core.SaveDB()
	if by != nil {
		Audit(r, "admin.recovery.create", core.Obj{"user": by, "target": target})
	} else {
		Audit(r, "server.recovery.create", core.Obj{"target": target, "msg": "recover.js"})
	}
	return code, link
}

// OIDCOnlyRefused answers 403 when the provider is the one way in and the profile is not an
// admin (passkeys and passwords still sign an admin in, so an outage never locks the operator
// out). nil means not refused.
func OIDCOnlyRefused(user core.Obj) *web.Response {
	if !OIDC.Enabled || !OIDC.Only || (user != nil && core.IsAdmin(user)) {
		return nil
	}
	return core.JSON(403, core.Obj{"error": "sign in with " + OIDC.Label + " instead", "code": "oidc-only"})
}

// DataProbeMS is how long one data-directory probe answers for: a poll can be up to five seconds
// stale, and a flood is capped at one write per five seconds.
const DataProbeMS = 5000

var dataProbe = struct {
	at float64
	ok bool
}{}

// DataWritable is the health check's "can we still write to DATA_DIR": cheap next to what it
// proves, and the same directory every real write goes to. One probe per window, not one per
// request: this route is unauthenticated.
func DataWritable() bool {
	now := core.NowMs()
	if dataProbe.at != 0 && now-dataProbe.at < DataProbeMS {
		return dataProbe.ok
	}
	probe := core.Path(".health-" + strconv.Itoa(os.Getpid()))
	var ok bool
	if err := os.WriteFile(probe, nil, 0o644); err != nil {
		core.LogError("health: cannot write to "+core.DataDir, err)
	} else {
		ok = true
	}
	_ = os.Remove(probe) // never got created is fine
	dataProbe.at, dataProbe.ok = now, ok
	return ok
}
