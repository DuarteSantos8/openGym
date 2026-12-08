package devices

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/datasync"
	"app/platform"
	"app/sharelog"
	"app/tokens"
)

// tokenRefusal translates a *tokens.ScopeError into its {error, code} answer, as the token routes
// do; nil for any other error (which is a real 500).
func tokenRefusal(err error) *web.Response {
	var se *tokens.ScopeError
	if errors.As(err, &se) {
		return core.JSON(se.Status, core.Obj{"error": se.Message, "code": se.Code})
	}
	return nil
}

func tokenActor(row core.Obj) core.Obj {
	return core.Obj{"kind": "token", "id": core.Str(row, "id"), "name": core.Str(row, "name")}
}

// tokenList is the profile's tokens as Settings shows them: never the secret, plus what a new one
// may be.
func tokenList(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	return core.JSON(200, core.Obj{
		"tokens":      tokens.ListTokens(core.DB, user, core.NowMs()),
		"categories":  tokens.TokenCategories,
		"days":        tokens.TokenDays,
		"defaultDays": float64(tokens.DefaultDays),
		"mcp":         core.MCPOn,
	})
}

// tokenCreate makes a token, shown once. A token never reaches these routes: they are session
// routes, and readSession does not know a token.
func tokenCreate(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	made, row, err := tokens.CreateToken(core.DB, user, tokens.CreateOptions{
		Name:   core.Text(body["name"]),
		Scopes: core.Sub(body, "scopes"),
		Days:   body["days"],
	}, core.NowMs())
	if err != nil {
		if res := tokenRefusal(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	_ = core.SaveDB()
	platform.Audit(r, "auth.token.create", core.Obj{"user": user, "msg": core.Str(row, "name")})
	platform.LogToken(core.Str(user, "id"), "token.create", row)
	return core.JSON(200, core.Obj{
		"token":  made,
		"tokens": tokens.ListTokens(core.DB, user, core.NowMs()),
		"id":     core.Str(row, "id"),
	})
}

func tokenRevoke(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	gone := tokens.RevokeTokens(core.DB, uid, core.Text(body["id"]))
	if len(gone) > 0 {
		_ = core.SaveDB()
		msg := fmt.Sprintf("%d tokens", len(gone))
		if len(gone) == 1 {
			msg = core.Str(gone[0], "name")
		}
		platform.Audit(r, "auth.token.revoke", core.Obj{"user": user, "msg": msg})
		for _, row := range gone {
			platform.LogToken(uid, "token.end", row)
		}
	}
	return core.JSON(200, core.Obj{
		"ok":      true,
		"revoked": len(gone),
		"tokens":  tokens.ListTokens(core.DB, user, core.NowMs()),
	})
}

// tokenMe is the token's side: whose profile, and what it may do.
func tokenMe(r *web.Request) *web.Response {
	t, res := platform.TokenAuth(r)
	if res != nil {
		return res
	}
	row := t.Row
	tok := core.Obj{"id": core.Str(row, "id"), "scopes": core.Sub(row, "scopes"), "exp": nil}
	if v, ok := row["name"]; ok {
		tok["name"] = v
	}
	if exp := row["exp"]; core.Truthy(exp) {
		tok["exp"] = exp
	}
	return core.JSON(200, core.Obj{
		"user":  core.Obj{"id": core.Str(t.User, "id"), "name": core.Str(t.User, "name")},
		"token": tok,
	})
}

// tokenData is the part of the document the token may read, with the revision to write back over.
func tokenData(r *web.Request) *web.Response {
	t, res := platform.TokenAuth(r)
	if res != nil {
		return res
	}
	uid := core.Str(t.User, "id")
	state, err := core.ReadStateStrict(uid)
	if errors.Is(err, core.ErrUnreadable) {
		core.LogError("state file unreadable for "+uid, err)
		return core.Err(503, "state unreadable")
	}
	if err != nil {
		return core.Fail(err)
	}
	platform.NoteTokenRead(t)
	var out any
	if state != nil {
		out = tokens.ScopedState(state, core.Sub(t.Row, "scopes"))
	}
	body := core.Obj{"state": out, "rev": core.Num(state, "_rev")}
	if w := state["_wid"]; core.Truthy(w) {
		body["wid"] = w
	}
	return core.JSON(200, body)
}

func tokenDataRev(r *web.Request) *web.Response {
	t, res := platform.TokenAuth(r)
	if res != nil {
		return res
	}
	doc := core.ReadStateCached(core.Str(t.User, "id"))
	body := core.Obj{"rev": core.Num(doc, "_rev")}
	if w := doc["_wid"]; core.Truthy(w) {
		body["wid"] = w
	}
	return core.JSON(200, body)
}

// tokenDataPut writes the keys the token may change, over the exact revision it read (no blind
// writes, a 409 carries the current scoped document). Everything else in the profile stays as
// stored, and the write is stamped like any other writer's that does not stamp.
func tokenDataPut(r *web.Request) *web.Response {
	t, res := platform.TokenAuth(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	sent, isObj := body["state"].(core.Obj)
	if !core.Truthy(body["state"]) || !isObj {
		return core.Err(400, "state required")
	}
	base, isNum := body["baseRev"].(float64)
	if !isNum || base != math.Trunc(base) {
		return core.JSON(400, core.Obj{
			"error": "baseRev required: write over the revision you read", "code": "base-rev",
		})
	}
	uid := core.Str(t.User, "id")
	scopes := core.Sub(t.Row, "scopes")
	cur, err := core.ReadStateStrict(uid)
	if errors.Is(err, core.ErrUnreadable) {
		core.LogError("state file unreadable for "+uid, err)
		return core.Err(503, "state unreadable")
	}
	if err != nil {
		return core.Fail(err)
	}
	if cur == nil {
		return core.JSON(409, core.Obj{"error": "this profile has not synced from a device yet", "code": "not-synced"})
	}
	curRev := core.Num(cur, "_rev")
	baseWid, hasWid := body["baseWid"].(string)
	conflict := base != curRev
	if hasWid && core.Truthy(cur["_wid"]) && baseWid != core.Str(cur, "_wid") {
		conflict = true
	}
	if conflict {
		out := core.Obj{"error": "conflict", "rev": curRev, "state": tokens.ScopedState(cur, scopes)}
		if w := cur["_wid"]; core.Truthy(w) {
			out["wid"] = w
		}
		return core.JSON(409, out)
	}
	next, touched, err := tokens.MergeScoped(cur, sent, scopes)
	if err != nil {
		if res := tokenRefusal(err); res != nil {
			platform.AuditFail(r, "token.denied", core.Obj{"ok": false, "user": t.User, "msg": core.Str(t.Row, "name")})
			return res
		}
		return core.Fail(err)
	}
	if len(touched) == 0 {
		out := core.Obj{"ok": true, "unchanged": true, "rev": curRev}
		if w := cur["_wid"]; core.Truthy(w) {
			out["wid"] = w
		}
		return core.JSON(200, out)
	}
	for _, k := range []string{"workouts", "routines"} {
		if v := next[k]; v != nil && !isArr(v) {
			return core.Err(400, "invalid state")
		}
	}
	for _, k := range []string{"workouts", "routines"} {
		if isArr(next[k]) {
			next[k] = core.Records(next[k])
		}
	}
	if platform.TOKEN_WRITES != nil {
		if wait := platform.TOKEN_WRITES.Take(core.Str(t.Row, "id")); wait != 0 {
			return platform.TooMany(wait)
		}
	}
	done, err := datasync.Commit(uid, cur, next, datasync.CommitOptions{OverRead: true})
	if err != nil {
		return core.Fail(err)
	}
	if done.Status == 200 {
		platform.Audit(r, "token.write", core.Obj{
			"user": t.User, "msg": core.Str(t.Row, "name") + ": " + strings.Join(touched, ", "),
		})
		if platform.ShareLog != nil {
			for _, cat := range touched {
				platform.ShareLog.Append(uid, sharelog.Event{
					Ev: "token.write", Actor: tokenActor(t.Row), Cat: cat,
				})
			}
		}
	}
	return core.JSON(done.Status, done.Body)
}

func isArr(v any) bool {
	_, ok := v.(core.Arr)
	return ok
}
