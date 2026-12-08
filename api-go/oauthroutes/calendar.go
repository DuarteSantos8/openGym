// The calendar feed (server.js 1362-1373, 3033-3093; integrations/calendar.js, docs/CALENDAR.md).
// One feed address per profile: a `calendar` token in its path, sealed in its row so Settings can
// show the address again. A new address ends the old one; "Turn off" ends it.

package oauthroutes

import (
	"errors"
	"net/http"
	"regexp"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/integrations"
	"app/platform"
	"app/tokens"
)

// calFile is the one shape the path's token may have: a 43-character ogt_ token and `.ics`.
var calFile = regexp.MustCompile(`^ogt_[A-Za-z0-9_-]{43}\.ics$`)

// calRows is every calendar row of a profile, expired ones included.
func calRows(uid string) []core.Obj {
	var out []core.Obj
	for _, r := range core.Records(core.DB["apiTokens"]) {
		if core.Str(r, "userId") == uid && core.Str(r, "kind") == "calendar" {
			out = append(out, r)
		}
	}
	return out
}

// calRow is the feed a profile has, or nil: one row of kind `calendar` that has not expired.
func calRow(uid string) core.Obj {
	for _, r := range calRows(uid) {
		if exp := r["exp"]; core.Truthy(exp) && core.Num(r, "exp") <= core.NowMs() {
			continue
		}
		return r
	}
	return nil
}

// sameSv is `r.sv === (user.sv || 0)`: a row from before "sign out everywhere" is not the feed.
func sameSv(row, user core.Obj) bool {
	n, ok := row["sv"].(float64)
	return ok && n == core.SessionVersion(user)
}

// calUrl is the address a calendar app subscribes to.
func calUrl(token string) string {
	return strings.TrimSuffix(core.Origin, "/") + "/api/calendar/" + token + ".ics"
}

// calView is GET /api/calendar's answer: off, or where the feed stands and its address again.
func calView(user core.Obj) core.Obj {
	r := calRow(core.Str(user, "id"))
	if r == nil || !sameSv(r, user) {
		return core.Obj{"on": false}
	}
	out := core.Obj{"on": true, "id": r["id"], "done": core.Str(core.Sub(r, "scopes"), "workouts") == "view"}
	if created, has := r["created"]; has {
		out["created"] = created
	}
	if core.Truthy(r["used"]) {
		out["used"] = r["used"]
	} else {
		out["used"] = nil
	}
	if calKey != nil {
		if token, ok := integrations.Open(calKey, r["seal"], "calendar:"+core.Str(r, "id")); ok {
			out["url"] = calUrl(token)
		}
	}
	return out
}

func calGet(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	return core.JSON(200, calView(user))
}

// calPost turns the feed on, changes what it shows, or with `renew: true` makes a new address and
// ends the old.
func calPost(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	done, _ := body["done"].(bool)
	scopes := core.Obj{"plans": "view", "workouts": "off"}
	if done {
		scopes["workouts"] = "view"
	}
	uid := core.Str(user, "id")
	renew, _ := body["renew"].(bool)
	if cur := calRow(uid); cur != nil && sameSv(cur, user) && !renew {
		merged := core.Obj{}
		for k, v := range core.Sub(cur, "scopes") {
			merged[k] = v
		}
		for k, v := range scopes {
			merged[k] = v
		}
		cur["scopes"] = merged
		_ = core.SaveDB()
		return core.JSON(200, calView(user))
	}
	if calKey == nil {
		return core.Err(503, "the server secret is missing")
	}
	var gone []core.Obj
	for _, row := range calRows(uid) {
		gone = append(gone, tokens.RevokeTokens(core.DB, uid, core.Str(row, "id"))...)
	}
	token, made, err := tokens.CreateToken(core.DB, user, tokens.CreateOptions{
		Name: "Calendar feed", Scopes: scopes, Days: float64(0), Kind: "calendar",
	}, core.NowMs())
	if err != nil {
		var se *tokens.ScopeError
		if errors.As(err, &se) {
			return core.JSON(se.Status, core.Obj{"error": se.Message, "code": se.Code})
		}
		return core.Fail(err)
	}
	made["seal"] = integrations.Seal(calKey, token, "calendar:"+core.Str(made, "id"))
	_ = core.SaveDB()
	platform.Audit(r, "auth.token.create", core.Obj{"user": user, "msg": core.Str(made, "name")})
	for _, row := range gone {
		platform.LogToken(uid, "token.end", row)
	}
	platform.LogToken(uid, "token.create", made)
	return core.JSON(200, calView(user))
}

func calRevoke(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	var gone []core.Obj
	if row := calRow(core.Str(user, "id")); row != nil {
		gone = tokens.RevokeTokens(core.DB, core.Str(user, "id"), core.Str(row, "id"))
	}
	if len(gone) > 0 {
		_ = core.SaveDB()
		platform.Audit(r, "auth.token.revoke", core.Obj{"user": user, "msg": core.Str(gone[0], "name")})
		platform.LogToken(core.Str(user, "id"), "token.end", gone[0])
	}
	return core.JSON(200, core.Obj{"on": false})
}

// calFeed is the feed itself, for a calendar app: no cookie, no header, the token in the path.
func calFeed(r *web.Request) *web.Response {
	file := r.PathValue("file")
	if !calFile.MatchString(file) {
		return core.NotFound(r)
	}
	row := tokens.FindToken(core.DB, strings.TrimSuffix(file, ".ics"), core.UserByID)
	if row == nil || core.Str(row, "kind") != "calendar" {
		platform.AuditFail(r, "auth.token.fail", core.Obj{"ok": false, "msg": "token-invalid"})
		return core.JSON(404, core.Obj{"error": "not found"})
	}
	if platform.TOKEN_READS != nil {
		if wait := platform.TOKEN_READS.Take(core.Str(row, "id")); wait != 0 {
			return platform.TooMany(wait)
		}
	}
	if tokens.TouchToken(row) {
		_ = core.SaveDB()
	}
	user := core.UserByID(core.Str(row, "userId"))
	state, err := core.ReadStateStrict(core.Str(user, "id"))
	if errors.Is(err, core.ErrUnreadable) {
		return core.Err(503, "state unreadable")
	}
	if err != nil {
		return core.Fail(err)
	}
	var S core.Obj
	if state != nil {
		S = tokens.ScopedState(state, core.Sub(row, "scopes"))
	} else {
		S = core.Obj{}
	}
	ics := integrations.BuildICS(S, integrations.ICSOptions{
		UID:  core.Str(user, "id"),
		Done: core.Str(core.Sub(row, "scopes"), "workouts") == "view",
		TZ:   core.Str(core.Sub(state, "reminder"), "tz"),
		Name: core.Str(user, "name"),
	})
	out := &web.Response{Status: 200, Header: http.Header{}, Body: []byte(ics)}
	out.Header.Set("Content-Type", "text/calendar; charset=utf-8")
	out.Header.Set("Cache-Control", "private, max-age=900")
	out.Header.Set("Content-Disposition", `inline; filename="opengym.ics"`)
	out.Header.Set("X-Content-Type-Options", "nosniff")
	return out
}
