// Package session is the routes every start of the app calls before it shows anything: is the
// server alive and can it write (GET /api/health), which features does this instance offer
// (GET /api/config), who is signed in (GET /api/me), and the ways out (POST /api/logout,
// POST /api/logout/all, POST /api/account/delete). Port of api/server.js 2568-2860.
//
// GET /api/config is the one that decides what the app shows: it assembles every feature's public
// settings from the packages that own them, so a feature switched off leaves no trace of itself.
package session

import (
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/coachconfig"
	"app/consent"
	"app/core"
	"app/devicelink"
	"app/integrations"
	"app/library"
	"app/media"
	oidcroutes "app/oidc/routes"
	"app/platform"
	"app/services"
	"app/tokens"
	"app/trainers"
)

func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/health", health)
	core.Handle(route, "GET /api/config", config)
	core.Handle(route, "GET /api/me", me)
	core.Handle(route, "POST /api/logout", logout)
	core.Handle(route, "POST /api/logout/all", logoutAll)
	core.Handle(route, "POST /api/account/delete", accountDelete)
}

// health is 503 rather than a flag in a 200: the container healthcheck is `wget --spider`, which
// reads the status and nothing else, and an instance that cannot write its data directory is
// exactly what "unhealthy" is for. The 200 keeps the shape it had, plus the flag it asserts.
func health(*web.Request) *web.Response {
	if !platform.DataWritable() {
		return core.JSON(503, core.Obj{"ok": false, "writable": false})
	}
	return core.JSON(200, core.Obj{"ok": true, "users": float64(len(core.Users())), "writable": true})
}

// config is the public config the login screen needs before anyone is signed in. `coach` is
// absent unless the instance has both switched the Coach on and connected a provider — the single
// flag every piece of Coach UI hangs off, so an unconfigured instance is byte-for-byte the app it
// was before the feature existed. A signed-in caller always gets the key, null included, so the
// client can tell "no Coach here" from "you were not signed in when you asked".
func config(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	out := core.Obj{
		"invite_only": core.InviteOnly,
		"allow_guest": core.AllowGuest,
		// Whether this request came with a session GET /api/me would accept (the same check): the
		// cookie is HttpOnly, so the app cannot look for itself, and every guest start asked
		// /api/me only to be told 401, which browsers print as a console error.
		"signed_in": user != nil,
	}
	// Only when on, so an instance without passwords answers exactly as it did before (#118).
	if core.PasswordLogin {
		out["password_login"] = true
	}
	// PUT /api/data takes a gzipped body (readBody, #1489). For a session only, which is who
	// pushes; an older server leaves it out and the app sends the body plain, as it always did.
	if user != nil {
		out["gzip_body"] = true
	}
	// Scoped tokens (Settings → API tokens), and whether /mcp is served beside the app: for a
	// signed-in profile only, which is who can make one.
	if core.APITokens && user != nil {
		out["api_tokens"] = true
		if core.MCPOn {
			out["mcp"] = true
		}
	}
	// Public like the flags above: the sign-in screen draws its provider button from it.
	if platform.OIDC.Enabled {
		block := core.Obj{"label": platform.OIDC.Label}
		if platform.OIDC.Only {
			block["only"] = true
		}
		out["oidc"] = block
	}
	// Public: the sign-in screen is the first thing that reads it.
	if platform.DefaultLang != "" {
		out["default_lang"] = platform.DefaultLang
	}
	// Public like the two flags above: the caps are not a secret, and the absence of the block is
	// how the app knows this server does not take photos and videos at all.
	if media.Enabled() {
		out["media"] = media.MediaConfig(media.MediaLimits(core.Env))
	}
	if user != nil {
		out["coach"] = coachconfig.PublicConfig()
	}
	// The community library: only to a session and only with LIBRARY=on.
	if lib := library.LibraryConfig(); lib.On && user != nil {
		out["shared"] = library.PublicLibraryConfig(lib, consent.CurrentConsent("library"))
	}
	// Which integrations this server offers (only to a session, like the Coach block). Absent
	// with INTEGRATIONS unset, which is how the app knows to show the server cards as off.
	if user != nil {
		if hub := integrations.Default(); hub != nil {
			if pc := hub.PublicConfig(); pc != nil {
				out["integrations"] = pc
			}
		}
	}
	// Trainers and studios (docs/TRAINERS.md): only to a session and only when on, so the app
	// shows no trace of the feature anywhere else.
	if core.Trainers && user != nil {
		out["trainers"] = core.Obj{"on": true, "leadAccess": services.Org.LeadMode(), "roles": trainers.RolesOf(core.Str(user, "id"))}
	}
	return core.JSON(200, out)
}

// me is who is signed in. A paired phone's token was minted once, at pairing, and nothing ever
// renewed it: the phone asks this on every start, so once its token is past half its life the
// answer carries a new one (`token`), which the phone saves in place of the old. A browser's
// cookie is left alone: signing in renews it, as before.
func me(r *web.Request) *web.Response {
	s := core.SessionOf(r)
	if s == nil {
		return core.Err(401, "not signed in")
	}
	out := core.Obj{"user": platform.PublicUser(s.User)}
	renew := s.Bearer && s.Kind != "c" && s.Exp-core.NowMs() < core.SessionDays*86400000/2
	if renew {
		out["token"] = core.MakeSession(s.User, "b", 0)
	}
	return core.JSON(200, out)
}

// logout reads the session purely so the sign-out can be recorded; the cookie is cleared either
// way. A logout with no valid cookie is a no-op and isn't worth an entry.
func logout(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user != nil {
		platform.Audit(r, "auth.logout", core.Obj{"user": user})
	}
	out := core.Obj{"ok": true}
	var provider string
	if user != nil {
		provider = oidcroutes.LogoutURL(user)
	}
	// OIDC_LOGOUT: where the browser goes next to end the provider's session too.
	if provider != "" {
		out["provider_logout"] = provider
	}
	return core.WithCookies(core.JSON(200, out), core.ClearCookie())
}

// logoutAll is "sign out everywhere": it bumps this user's session version, which invalidates
// every cookie ever issued for the account, on every device, including a copy someone else walked
// off with. The caller's own cookie is cleared here too. Passkeys are untouched: signing back in
// works immediately.
func logoutAll(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	uid := core.Str(user, "id")
	user["sv"] = core.SessionVersion(user) + 1
	// An unredeemed pairing code is a session-in-waiting for this account; it goes too, and so
	// does an unused device link.
	platform.DropPairings(uid)
	devicelink.DropDeviceLinks(core.DB, uid)
	oidcroutes.Forget(uid)
	// Every scoped token ends with the sessions (its version would stop matching anyway); gone
	// from the list too, so Settings shows what still works.
	for _, row := range tokens.RevokeTokens(core.DB, uid, "") {
		platform.LogToken(uid, "token.end", row)
	}
	// A lost or shared device stops getting this account's reminders and rest alerts too.
	kept := core.Arr{}
	for _, v := range core.Table("subs") {
		if row, ok := v.(core.Obj); !ok || core.Str(row, "userId") != uid {
			kept = append(kept, v)
		}
	}
	core.SetTable("subs", kept)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "auth.logout.all", core.Obj{"user": user})
	return core.WithCookies(core.JSON(200, core.Obj{"ok": true}), core.ClearCookie())
}

// accountDelete is the account's own delete (App Store rule 5.1.1(v)): everything goes, exactly
// as when an admin deletes it. Two things stand in front of it: the account's name, typed back by
// its owner, so a stray request does nothing; and the same proof the other changes to a way in
// ask (proveOwner), since a session on its own may be a cookie someone walked off with. One
// exception: a paired phone (a Bearer token) cannot hold a passkey for this server, so for a
// profile with no password the pairing itself is the proof ('device'). The last admin is refused
// while anyone else is left; alone on it, they may go.
func accountDelete(r *web.Request) *web.Response {
	s := core.SessionOf(r)
	if s == nil {
		return core.Err(401, "not signed in")
	}
	user := s.User
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if !sameUser(core.SessionOf(r), user) {
		return core.Err(401, "not signed in")
	}
	name, isString := body["name"].(string)
	if !isString || strings.TrimSpace(name) != core.Str(user, "name") {
		return core.JSON(400, core.Obj{"error": "type the account name to confirm", "code": "confirm-name"})
	}
	if lastAdminLeaving(user) {
		return lastAdminRefusal()
	}
	// The pairing is the proof only for a token the pairing made: a browser's cookie value
	// replayed in an Authorization header is a Bearer too, and is told apart by its kind (`c`).
	paired := s.Bearer && s.Kind != "c"
	proof := "device"
	if !paired || platform.PasswordWayIn(user) {
		var res *web.Response
		proof, res = platform.ProveOwner(r, user, body, "account-delete")
		if res != nil {
			return res
		}
	}
	// Everything above awaited: the session may have ended, and another admin may have left.
	if !sameUser(core.SessionOf(r), user) {
		return core.Err(401, "not signed in")
	}
	if lastAdminLeaving(user) {
		return lastAdminRefusal()
	}
	if err := core.RemoveAccount(core.Str(user, "id")); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "auth.account.delete", core.Obj{"user": user, "msg": proof})
	return core.WithCookies(core.JSON(200, core.Obj{"ok": true}), core.ClearCookie())
}

// sameUser is the JS `readSession(req) !== user`: the same profile is still the one signed in.
func sameUser(s *core.Session, user core.Obj) bool {
	return s != nil && core.Str(s.User, "id") == core.Str(user, "id")
}

// lastAdminLeaving: the last admin may not delete their own profile while anyone else is on the
// instance, since nobody could run it from the app afterwards.
func lastAdminLeaving(u core.Obj) bool {
	if !core.IsAdmin(u) || len(core.Users()) <= 1 {
		return false
	}
	admins := 0
	for _, x := range core.Users() {
		if core.IsAdmin(x) {
			admins++
		}
	}
	return admins <= 1
}

func lastAdminRefusal() *web.Response {
	return core.JSON(409, core.Obj{"error": "the last admin cannot leave while other profiles remain", "code": "last-admin"})
}
