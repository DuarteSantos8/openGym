// Scoped tokens as routes see them (server.js 1310-1360): the token a request carries, the
// per-token budgets, and what a token's use writes into the profile's sharing log.

package platform

import (
	"strconv"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/ratelimit"
	"app/sharelog"
	"app/tokens"
)

// API_TOKENS=off takes the routes away; the routes unit reads core.APITokens for that. These are
// the per-token budgets: reads a minute and writes an hour.
var (
	TOKEN_READS  *ratelimit.Window
	TOKEN_WRITES *ratelimit.Window
)

func initTokenWindows() {
	TOKEN_READS = ratelimit.NewWindow(ratelimit.WindowOptions{
		Max: envMinInt("TOKEN_READS_PER_MIN", 120, 1), WindowMs: 60000,
	})
	TOKEN_WRITES = ratelimit.NewWindow(ratelimit.WindowOptions{
		Max: envMinInt("TOKEN_WRITES_PER_HOUR", 60, 1), WindowMs: 3600000,
	})
}

func sweepTokenWindows() {
	if TOKEN_READS == nil {
		return
	}
	TOKEN_READS.Sweep()
	TOKEN_WRITES.Sweep()
}

// Token is a request's scoped token and the profile it acts for.
type Token struct {
	Row  core.Obj
	User core.Obj
}

// tokenActor is how a token appears as the other side of a sharing-log event.
func tokenActor(row core.Obj) core.Obj {
	return core.Obj{"kind": "token", "id": core.Str(row, "id"), "name": core.Str(row, "name")}
}

// LogToken appends a token's creation or end to the profile's sharing log. Never throws: a log
// that cannot be written must not fail the route.
func LogToken(uid, ev string, row core.Obj) {
	if ShareLog == nil {
		return
	}
	var msg []string
	scopes := core.Sub(row, "scopes")
	for _, k := range tokens.TokenCategoryIDs {
		if v := core.Str(scopes, k); v != "" && v != "off" {
			msg = append(msg, k+":"+v)
		}
	}
	ShareLog.Append(uid, sharelog.Event{
		Ev:    ev,
		Actor: core.Obj{"kind": "self", "id": uid, "name": ""},
		Peer:  tokenActor(row),
		Msg:   strings.Join(msg, " "),
	})
}

// tokenLooks is what a look is noted once a day per token and category: the log folds them per
// day anyway, and a client reads before every tool call.
var tokenLooks = map[string]bool{}

// NoteTokenRead notes in the sharing log that a token read a category, once a day per token.
func NoteTokenRead(t *Token) {
	if ShareLog == nil || t == nil || t.Row == nil {
		return
	}
	day := core.ISO(core.NowMs())[:10]
	for _, cat := range tokens.ReadCategories(core.Sub(t.Row, "scopes")) {
		k := core.Str(t.Row, "id") + "|" + cat + "|" + day
		if tokenLooks[k] {
			continue
		}
		if len(tokenLooks) > 20000 {
			tokenLooks = map[string]bool{}
		}
		tokenLooks[k] = true
		ShareLog.NoteAccess(core.Str(t.User, "id"), tokenActor(t.Row), cat)
	}
}

// TokenAuth is the token a request carries, and its profile, or nil after answering 401 (or 429).
// Only the token routes ask this: a token is never a session.
func TokenAuth(r *web.Request) (*Token, *web.Response) {
	tok := core.BearerToken(r)
	var found core.Obj
	if strings.HasPrefix(tok, tokens.TokenPrefix) {
		found = tokens.FindToken(core.DB, tok, func(uid string) core.Obj { return core.UserByID(uid) })
	}
	// A calendar feed's token reads its feed and nothing else.
	var row core.Obj
	if found != nil && !core.Truthy(found["kind"]) {
		row = found
	}
	if row == nil {
		msg := "no-token"
		if tok != "" {
			msg = "token-invalid"
		}
		AuditFail(r, "auth.token.fail", core.Obj{"ok": false, "msg": msg})
		return nil, core.JSON(401, core.Obj{"error": "token not accepted", "code": "token-invalid"},
			map[string]string{"WWW-Authenticate": `Bearer error="invalid_token"`})
	}
	// Every request spends the per-minute budget, a write too (its own hourly one comes on top,
	// once it would change something).
	if TOKEN_READS != nil {
		if wait := TOKEN_READS.Take(core.Str(row, "id")); wait != 0 {
			return nil, TooMany(wait)
		}
	}
	if tokens.TouchToken(row) {
		_ = core.SaveDB()
	}
	return &Token{Row: row, User: core.UserByID(core.Str(row, "userId"))}, nil
}

// envMinInt is `Math.max(min, +(process.env.X || def) || def)`.
func envMinInt(name string, def, min int) int {
	v := strings.TrimSpace(core.Env(name))
	if v == "" {
		return def
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil || n == 0 {
		return def
	}
	if n < float64(min) {
		return min
	}
	return int(n)
}
