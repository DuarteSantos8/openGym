/* /api/integrations: the app's Settings → Integrations page talks to these. Every route needs a
 * signed-in profile and only ever sees that profile's connections; ids are looked up in the
 * caller's own file, so another profile's id is simply "no such connection".
 * Documented in api/openapi.yaml (tag Integrations). */

package integrations

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/platform"
)

// Routes registers this package's routes.
func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/integrations", guard(describe))
	core.Handle(route, "POST /api/integrations/connect", guard(connect))
	core.Handle(route, "POST /api/integrations/update", guard(update))
	core.Handle(route, "POST /api/integrations/disconnect", guard(disconnect))
	core.Handle(route, "POST /api/integrations/test", guard(test))
	core.Handle(route, "POST /api/integrations/retry", guard(retry))
	core.Handle(route, "GET /api/integrations/oauth/start", oauthStart)
	core.Handle(route, "GET /api/integrations/oauth/callback", oauthCallback)
	core.Handle(route, "GET /api/integrations/log", guard(logRoute))
}

// guarded is a route body that already has its signed-in profile.
type guarded func(r *web.Request, user core.Obj) (*web.Response, error)

// guard is integrationRoutes' guard: a signed-in profile, then the hub; a refusal the hub throws
// ({ status, code, message }) is the caller's to read, never a 500.
func guard(fn guarded) web.Handler {
	return func(r *web.Request) *web.Response {
		user := core.ReadSession(r)
		if user == nil {
			return core.Err(401, "not signed in")
		}
		res, err := fn(r, user)
		if err != nil {
			var he *Error
			if errors.As(err, &he) {
				return refusal(he)
			}
			return core.Fail(err)
		}
		return res
	}
}

func refusal(e *Error) *web.Response {
	body := core.Obj{"error": e.Message}
	headers := map[string]string{}
	if e.Code != "" {
		body["code"] = e.Code
	}
	if e.RetryAfter > 0 {
		body["retryAfter"] = float64(e.RetryAfter)
		headers["Retry-After"] = strconv.Itoa(e.RetryAfter)
	}
	return core.JSON(e.Status, body, headers)
}

// idOf is `typeof body?.id === 'string' ? body.id.slice(0, 40) : null`.
func idOf(body core.Obj) string {
	if s, ok := body["id"].(string); ok {
		return core.JSSlice(s, 40)
	}
	return ""
}

// base is ORIGIN without its trailing slash, as the OAuth redirects write it.
func base() string { return strings.TrimSuffix(core.Origin, "/") }

// back is the redirect to Settings → Integrations with how the sign-in went in the query, in the
// order given (URLSearchParams keeps it).
func back(q ...[2]string) *web.Response {
	var b strings.Builder
	b.WriteString(base())
	b.WriteString("/#/settings/integrations?")
	for i, kv := range q {
		if i > 0 {
			b.WriteByte('&')
		}
		b.WriteString(formEncode(kv[0]))
		b.WriteByte('=')
		b.WriteString(formEncode(kv[1]))
	}
	return &web.Response{Status: http.StatusFound, Header: http.Header{
		"Location": []string{b.String()}, "Cache-Control": []string{"no-store"},
	}}
}

func describe(r *web.Request, user core.Obj) (*web.Response, error) {
	return core.JSON(200, Default().Describe(core.Str(user, "id"))), nil
}

func connect(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	provider := ""
	if s, ok := body["provider"].(string); ok {
		provider = core.JSSlice(s, 40)
	}
	out, err := Default().Connect(core.Str(user, "id"), provider, body)
	if err != nil {
		return nil, err
	}
	platform.Audit(r, "integration.connect", core.Obj{
		"user": user, "msg": provider + ": " + core.Str(core.Sub(out, "connection"), "label"),
	})
	return core.JSON(200, out), nil
}

func update(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	out, err := Default().Update(core.Str(user, "id"), idOf(body), body)
	if err != nil {
		return nil, err
	}
	return core.JSON(200, out), nil
}

func disconnect(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	gone, err := Default().Disconnect(core.Str(user, "id"), idOf(body))
	if err != nil {
		return nil, err
	}
	platform.Audit(r, "integration.disconnect", core.Obj{
		"user": user, "msg": core.Str(gone, "provider") + ": " + core.Str(gone, "label"),
	})
	return core.JSON(200, core.Obj{"ok": true}), nil
}

func test(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	typ := ""
	if s, ok := body["type"].(string); ok {
		typ = s
	}
	out, err := Default().Test(core.Str(user, "id"), idOf(body), typ)
	if err != nil {
		return nil, err
	}
	return core.JSON(200, out), nil
}

func retry(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	out, err := Default().Retry(core.Str(user, "id"), idOf(body))
	if err != nil {
		return nil, err
	}
	return core.JSON(200, out), nil
}

// oauthStart is where the browser goes to sign in at the provider; both answers are redirects.
func oauthStart(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	provider := ""
	if s := r.URL.Query().Get("provider"); s != "" {
		provider = core.JSSlice(s, 40)
	}
	if user == nil {
		return back([2]string{"intg", provider}, [2]string{"error", "signin"})
	}
	to, err := Default().OAuthStart(core.Str(user, "id"), provider, base()+"/api/integrations/oauth/callback")
	if err != nil {
		var he *Error
		if errors.As(err, &he) {
			code := he.Code
			if code == "" {
				code = "error"
			}
			return back([2]string{"intg", provider}, [2]string{"error", code})
		}
		return core.Fail(err)
	}
	return &web.Response{Status: http.StatusFound, Header: http.Header{
		"Location": []string{to}, "Cache-Control": []string{"no-store"}, "Referrer-Policy": []string{"no-referrer"},
	}}
}

// oauthCallback: the provider sends the person back with ?state&code&scope (or ?error). The state
// names the profile; a browser that sent its cookie has to be signed in as that one.
func oauthCallback(r *web.Request) *web.Response {
	q := core.Obj{}
	for k, v := range r.URL.Query() {
		if len(v) > 0 {
			q[k] = v[len(v)-1]
		}
	}
	user := core.ReadSession(r)
	sessionUID := ""
	if user != nil {
		sessionUID = core.Str(user, "id")
	}
	out, err := Default().OAuthFinish(q, sessionUID)
	if err != nil {
		var he *Error
		if errors.As(err, &he) {
			code := he.Code
			if code == "" {
				code = "error"
			}
			return back([2]string{"intg", "strava"}, [2]string{"error", code})
		}
		panic(err)
	}
	conn := core.Sub(out, "connection")
	actor := user
	if actor == nil {
		actor = core.Obj{"id": out["uid"]}
	}
	platform.Audit(r, "integration.connect", core.Obj{
		"user": actor, "msg": core.Str(conn, "provider") + ": " + core.Str(conn, "label"),
	})
	return back([2]string{"intg", core.Str(conn, "provider")}, [2]string{"connected", "1"})
}

func logRoute(r *web.Request, user core.Obj) (*web.Response, error) {
	id := ""
	if s := r.URL.Query().Get("id"); s != "" {
		id = core.JSSlice(s, 40)
	}
	out, err := Default().Log(core.Str(user, "id"), id)
	if err != nil {
		return nil, err
	}
	return core.JSON(200, out), nil
}

// formEncode is URLSearchParams' serializer: space as '+', only *-._ and the alphanumerics left
// alone, everything else as %XX of its UTF-8 bytes.
func formEncode(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c == ' ':
			b.WriteByte('+')
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '*', c == '-', c == '.', c == '_':
			b.WriteByte(c)
		default:
			b.WriteString(fmt.Sprintf("%%%02X", c))
		}
	}
	return b.String()
}
