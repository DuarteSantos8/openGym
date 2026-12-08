// Package platform is the part of the API every route stands on: the audit log, the sign-in
// throttle, live presence, the in-memory challenge and pairing stores, scoped-token
// authentication, the wall clock reminders are judged by, and the account helpers every auth
// route shares (names, e-mails, passwords, proving ownership).
//
// It is a port of the middle of api/server.js (claimFirstAdmin, DEFAULT_LANG, userNow, the
// challenge and pairing stores, presence, the audit log, the throttle, token auth and the
// password/account helpers). Behaviour is kept where it is visible: the audit file's line
// format, the AUDIT_* retention rules, the throttle numbers, the Retry-After values and every
// error string.
package platform

import (
	"log"
	"os"
	"regexp"
	"strings"
	"time"

	"go.laravel.com/web"

	"app/core"
	"app/devicelink"
	"app/oidc"
	"app/passkeys"
	"app/sharelog"
	"app/tokens"
	"app/watchrelay"
)

// ClaimFirstAdmin hands admin and owner to the first profile made on an instance with no
// profiles at all (#328), when FIRST_USER_ADMIN says so. Call it synchronously right before
// pushing the user, with no Yield in between, so two registrations racing cannot both see an
// empty instance. The users row and the save stay with the registration route.
func ClaimFirstAdmin(r *web.Request, user core.Obj) {
	if !core.FirstUserAdmin || len(core.Table("users")) != 0 {
		return
	}
	user["admin"] = true
	user["owner"] = true
	Audit(r, "admin.first-user", core.Obj{"user": user})
}

// DefaultLang is the language the sign-in screen, and every profile that never picked one,
// starts in (#303). Only a tag's shape is checked; an unknown one is ignored by the app. Unset,
// it is "" and left out of /api/config.
var DefaultLang string

var langTag = regexp.MustCompile(`^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$`)

func readDefaultLang(v string) string {
	v = strings.TrimSpace(v)
	if v == "" {
		return ""
	}
	if langTag.MatchString(v) {
		return v
	}
	if r := []rune(v); len(r) > 40 {
		v = string(r[:40])
	}
	log.Printf("DEFAULT_LANG %q is not a language tag such as pt-BR or de; ignored", v)
	return ""
}

// OIDC is the identity-provider settings (oidc.ReadConfig), read at start. OidcOnlyRefused and
// PublicUser need it; with it off both behave as if the feature did not exist.
var OIDC oidc.Config

// ProviderProof is oidcApi.providerProof: whether the request carries a fresh provider sign-in.
// nil until the OIDC routes land, and the check is then skipped exactly as when OIDC is off.
var ProviderProof func(r *web.Request, user core.Obj) bool

// ShareLog is the sharing log token activity is written to. The coordinator sets it at start;
// nil means no logging (a nil Log is a no-op, as shareLog was optional in the JS).
var ShareLog *sharelog.Log

// WatchCodesDropper is how the watch package drops its in-memory pairing codes when a profile
// goes; nil until that package lands (it registers its own core.OnRemoveUser otherwise).
var WatchCodesDropper func(uid string)

func init() {
	core.OriginHint = passkeys.OriginHint
	core.Audit = Audit
	core.BeforeHandler = append(core.BeforeHandler, Throttle)
	core.OnStart(start)
	core.OnRemoveUser(removeUserData)
}

// start reads the settings read once at boot and builds the shared counters and timers.
func start() error {
	DefaultLang = readDefaultLang(core.Env("DEFAULT_LANG"))
	OIDC = oidc.ReadConfig(core.Env, core.Origin)

	initThrottles()
	initTokenWindows()

	if auditOn() {
		CompactAudit() // prune on boot, seed auditSeq/auditCount
		go hourly(CompactAudit)
	}
	go every(60*time.Second, func() {
		sweepChallenges()
		sweepPairings()
		sweepThrottles()
		sweepTokenWindows()
	})
	go every(30*time.Second, sweepPresence)
	return nil
}

func every(d time.Duration, f func()) {
	t := time.NewTicker(d)
	defer t.Stop()
	for range t.C {
		core.Locked(f)
	}
}

func hourly(f func()) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for range t.C {
		core.Locked(f)
	}
}

// removeUserData is this package's part of server.js removeAccount: presence and the generic
// db.json rows (passkeys, push subscriptions, device links, watch links, tokens), the training
// history file and the watch mailbox. The users row and the save stay with the delete route.
func removeUserData(uid string) {
	core.SetTable("creds", withoutUser(core.Table("creds"), uid))
	core.SetTable("subs", withoutUser(core.Table("subs"), uid))
	devicelink.DropDeviceLinks(core.DB, uid)
	watchrelay.DropWatchLinks(core.DB, uid, "")
	if WatchCodesDropper != nil {
		WatchCodesDropper(uid)
	}
	tokens.RevokeTokens(core.DB, uid, "")
	DropPresence(uid)
	removeFile(core.StateFile(uid))
	core.EvictState(uid)
	removeFile(core.WatchFile(uid))
}

func removeFile(f string) {
	_ = os.Remove(f) // already gone is the usual case: nobody had one
}

func withoutUser(rows core.Arr, uid string) core.Arr {
	out := make(core.Arr, 0, len(rows))
	for _, x := range rows {
		// A row that is not an object has no userId, so it never matches, as in the JS filter.
		if o, ok := x.(core.Obj); ok && core.Str(o, "userId") == uid {
			continue
		}
		out = append(out, x)
	}
	return out
}
