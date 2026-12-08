package core

import (
	"fmt"
	"log"
	"net/http"
	"runtime/debug"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"
)

func logError(where string, err any) { log.Printf("%s: %v", where, err) }

// LogError logs a server error with its context, like console.error(key, e).
func LogError(where string, err any) { logError(where, err) }

// CSRFExempt, PasskeyRoutes and SignInRoutes are server.js's sets, by route key ("POST /api/...").
// A feature package adds its own exempt keys in init() (CSRFExempt["POST /api/x"] = true).
var (
	CSRFExempt = map[string]bool{
		"POST /api/oauth/register": true, "POST /api/oauth/token": true, "POST /api/oauth/revoke": true,
		"POST /api/pair/redeem": true, "POST /api/watch/redeem": true, "POST /api/watch/box": true,
		"POST /api/oidc/app/redeem": true, "PUT /api/token/data": true,
	}
	PasskeyRoutes = map[string]bool{
		"POST /api/register/options": true, "POST /api/register/verify": true,
		"POST /api/login/options": true, "POST /api/login/verify": true,
	}
	SignInRoutes = map[string]bool{
		"POST /api/login/password": true, "POST /api/register/password": true, "POST /api/login/password-reset": true,
		"POST /api/device-link/options": true, "POST /api/device-link/verify": true,
	}
)

func originsMatch(a, b string) bool { return strings.TrimRight(a, "/") == strings.TrimRight(b, "/") }

// BearerAuthenticates: a Bearer that verifies on its own, with no session cookie beside it.
func BearerAuthenticates(r *web.Request) bool {
	tok := BearerToken(r)
	if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") || CookieToken(r) != "" {
		return false
	}
	return SessionUser(tok) != nil
}

// CsrfOK is server.js csrfOk: a state-changing browser request has to come from ORIGIN.
func CsrfOK(r *web.Request, key string) bool {
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	if CSRFExempt[key] {
		return true
	}
	if !PasskeyRoutes[key] && !SignInRoutes[key] && BearerAuthenticates(r) {
		return true
	}
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" {
		return site == "same-origin" || site == "none"
	}
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	return originsMatch(origin, Origin)
}

// BeforeOrigin runs before the origin check, as server.js checks OIDC_ONLY_SIGNUPS ahead of csrfOk.
var BeforeOrigin []func(r *web.Request, key string) *web.Response

// BeforeHandler runs after the origin check and before the handler; a non-nil answer is sent
// instead (the sign-in throttle, OIDC-only sign-ups). Feature packages append in init().
var BeforeHandler []func(r *web.Request, key string) *web.Response

// OriginHint is the log line for a refused cross-origin request. Replaced by the package that
// ports origin.js; this default says the essentials.
var OriginHint = func(key, origin, expected, site string) string {
	return fmt.Sprintf("%s refused: Origin %q is not ORIGIN %q (Sec-Fetch-Site %q)", key, origin, expected, site)
}

// Handle registers a route the way server.js's table does: key is "METHOD /path" with Laravel's
// {param} syntax for path values (r.PathValue("param")). The handler runs holding Mu, after the
// origin check and BeforeHandler; a panic is a logged 500 (an *HttpError or *APIError panic is
// its own answer). Every route takes its body itself (core.ReadBody): Laravel's limit is off.
func Handle(route *routing.Router, key string, h web.Handler) *routing.Route {
	method, path, ok := strings.Cut(key, " ")
	if !ok {
		panic("core.Handle: key must be \"METHOD /path\": " + key)
	}
	wrapped := func(r *web.Request) (res *web.Response) {
		defer func() {
			if p := recover(); p != nil {
				if err, ok := p.(error); ok {
					res = Fail(err)
					var he *HttpError
					var ae *APIError
					if !asErr(err, &he) && !asErr(err, &ae) {
						log.Printf("%s: %v\n%s", key, p, debug.Stack())
					}
					return
				}
				log.Printf("%s: %v\n%s", key, p, debug.Stack())
				res = Err(http.StatusInternalServerError, "server error")
			}
		}()
		for _, b := range BeforeOrigin {
			if res := b(r, key); res != nil {
				return res
			}
		}
		if !CsrfOK(r, key) {
			if strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") && CookieToken(r) == "" && !BearerAuthenticates(r) {
				return Err(401, "not signed in")
			}
			log.Print(OriginHint(key, r.Header.Get("Origin"), Origin, r.Header.Get("Sec-Fetch-Site")))
			return JSON(403, Obj{"error": "cross-origin request refused", "code": "origin-mismatch", "expected": Origin})
		}
		for _, b := range BeforeHandler {
			if res := b(r, key); res != nil {
				return res
			}
		}
		return h(r)
	}
	var rt *routing.Route
	lh := locked(func(r *web.Request) *web.Response {
		res := wrapped(r)
		if res == goneRes {
			log.Printf("%s client went away mid-body", key)
		}
		return res
	})
	switch method {
	case http.MethodGet:
		rt = route.Get(path, lh)
	case http.MethodPost:
		rt = route.Post(path, lh)
	case http.MethodPut:
		rt = route.Put(path, lh)
	case http.MethodPatch:
		rt = route.Patch(path, lh)
	case http.MethodDelete:
		rt = route.Delete(path, lh)
	default:
		panic("core.Handle: method " + method)
	}
	return rt.Limits(web.Limits{Body: web.NoLimit, Uploads: web.NoLimit}).Timeout(0).Middleware(ownBody{})
}

// ownBody marks a route as reading its own body, before the framework would parse it: server.js's
// routes read their body themselves (ReadBody: gzip, `invalid json`, the 413), where the framework
// would answer its own 400 for malformed JSON and could not read a gzipped body at all.
type ownBody struct{}

func (ownBody) Handle(r *web.Request, next web.Next) *web.Response {
	info := r.Route()
	info.Standard = true
	r.SetRoute(info)
	return next(r)
}

// Global is the part of server.js's request handler that runs before routing: CORS for the
// paired apps, the preflight answer, and the refusal of a path that is not the path sent.
type Global struct{}

var appOrigins = map[string]bool{"https://localhost": true, "capacitor://localhost": true, "http://localhost": true}

func (Global) Handle(r *web.Request, next web.Next) *web.Response {
	origin := r.Header.Get("Origin")
	if r.Method == http.MethodOptions {
		res := &web.Response{Status: 204, Header: http.Header{}}
		if origin != "" {
			res.Header.Set("Access-Control-Allow-Origin", origin)
			res.Header.Set("Vary", "Origin")
		}
		res.Header.Set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS")
		res.Header.Set("Access-Control-Allow-Headers", "Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret, X-OpenGym-Account, If-Match, Content-Encoding")
		res.Header.Set("Access-Control-Max-Age", "86400")
		if strings.EqualFold(r.Header.Get("Access-Control-Request-Private-Network"), "true") && appOrigins[origin] {
			res.Header.Set("Access-Control-Allow-Private-Network", "true")
		}
		return res
	}
	// The path routed on has to be the path that was sent (server.js: new URL's pathname === sent).
	// An empty segment is refused too: ServeMux would redirect it where Node answers 404.
	sent := r.RequestURI
	if sent == "" {
		sent = r.URL.EscapedPath()
	}
	if i := strings.IndexByte(sent, '?'); i >= 0 {
		sent = sent[:i]
	}
	if strings.HasPrefix(sent, "/") && (rewritten(sent) || strings.Contains(sent, "//")) {
		return withCORS(Err(400, "bad request"), origin)
	}
	res := next(r)
	if res != nil && res.Status == http.StatusMethodNotAllowed {
		res = NotFound(r) // server.js has no 405: a path with no route for this method is its JSON 404
	}
	return withCORS(res, origin)
}

func withCORS(res *web.Response, origin string) *web.Response {
	if origin != "" && res != nil {
		if res.Header == nil {
			res.Header = http.Header{}
		}
		res.Header.Set("Access-Control-Allow-Origin", origin)
		res.Header.Set("Vary", "Origin")
	}
	return res
}

// NotFound is the answer for a route that does not exist.
func NotFound(*web.Request) *web.Response { return Err(404, "not found") }

// Fallback answers every unrouted request with the JSON 404, without the framework parsing its
// body first (a malformed body to an unknown path is still a 404, as in server.js).
func Fallback(route *routing.Router) { route.Fallback(NotFound).Middleware(ownBody{}) }

// rewritten is whether WHATWG URL parsing would change the sent path: a backslash, a byte it
// percent-encodes, or a dot segment (also written %2e). An encoded slash is left alone, as there.
func rewritten(p string) bool {
	for i := 0; i < len(p); i++ {
		if c := p[i]; c <= 0x20 || c >= 0x7f || strings.IndexByte("\\\"#<>?^`{}", c) >= 0 {
			return true
		}
	}
	for _, seg := range strings.Split(p, "/") {
		switch strings.ToLower(seg) {
		case ".", "..", "%2e", ".%2e", "%2e.", "%2e%2e":
			return true
		}
	}
	return false
}
