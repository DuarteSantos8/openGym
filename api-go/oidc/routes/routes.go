// Package oidcroutes is sign in with an identity provider (OIDC, #130): the routes
// (api/oidc/routes.js) and server.js's wiring of them (~2400-2425). The routes are mounted only when
// OIDC is configured, every other server keeps answering their old 404.
//
// The flow is the authorization code flow with PKCE (S256), a fresh `state` and `nonce` per
// sign-in, and a short-lived cookie that ties the callback to the browser that started it, so
// nobody can finish their own sign-in in someone else's browser (login CSRF). The ID token is
// checked in jwt.go; who it lets in is decided in accounts.go.
//
// The phone app goes through the system browser and comes back on opengym://oidc with a one-time
// code. The code alone is worth nothing: it is bound to a verifier only the app holds (the same
// idea as PKCE), so another app grabbing the custom scheme gets nothing it can redeem.
package oidcroutes

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/oidc"
	"app/password"
	"app/platform"
	"app/ratelimit"
	"app/services"
)

const (
	flowTTLMs    = 10 * 60000
	handoffTTLMs = 2 * 60000
	ticketTTLMs  = 2 * 60000
	// ProofWindowMs is how long after a provider sign-in it counts as "you just proved it is you"
	// (platform.ProveOwner).
	ProofWindowMs = 5 * 60000
	maxPending    = 5000
)

// The settings and the provider client, built at start (a fresh app per test builds them again).
var (
	cfg      oidc.Config
	provider *oidc.Provider
	enabled  bool
	burst    *ratelimit.Window
)

// The three one-time stores: sign-ins in flight, phone handoff codes and linking tickets.
var (
	flows    = newPending()
	handoffs = newPending()
	tickets  = newPending()
)

func init() {
	// OIDC_ONLY: sign-ups are refused before the origin check and the sign-in throttle, the way
	// server.js checks it at the top of its request handler.
	core.BeforeOrigin = append(core.BeforeOrigin, oidcOnlySignUp)
	core.OnStart(start)
}

// oidcOnlySignups is server.js's OIDC_ONLY_SIGNUPS.
var oidcOnlySignups = map[string]bool{
	"POST /api/register/options":  true,
	"POST /api/register/verify":   true,
	"POST /api/register/password": true,
}

func oidcOnlySignUp(_ *web.Request, key string) *web.Response {
	if oidcOnlySignups[key] {
		return platform.OIDCOnlyRefused(nil)
	}
	return nil
}

func start() error {
	cfg = platform.OIDC
	enabled = cfg.Enabled
	// Its own burst budget per address (server.js OIDC_BURST), swept every minute.
	burst = ratelimit.NewWindow(ratelimit.WindowOptions{Max: 30, WindowMs: 60000})
	go func() {
		for range time.Tick(time.Minute) {
			core.Locked(func() { burst.Sweep() })
		}
	}()
	if !enabled {
		provider = nil
		// Turning the feature off in a test build must turn proveOwner's provider branch off too.
		// (session reads LogoutURL and Forget straight from here, and both answer "nothing" while
		// off: server.js's oidcApi stays null.)
		platform.ProviderProof = nil
		return nil
	}
	provider = oidc.CreateProvider(oidc.ProviderConfig{
		Issuer: cfg.Issuer, ClientId: cfg.ClientId, ClientSecret: cfg.ClientSecret,
		TokenAuth: cfg.TokenAuth, RedirectUri: cfg.RedirectUri,
	}, oidc.ProviderOptions{
		// Unguarded, as provider.js uses plain fetch: the issuer is the operator's own setting, and a
		// self-hosted provider is often plain http on the same LAN (http://keycloak:8080).
		Client: &http.Client{Timeout: 10 * time.Second},
	})
	platform.ProviderProof = ProviderProof
	return nil
}

// Routes mounts the provider's routes, only with OIDC configured, as server.js spreads them only
// when OIDC.enabled.
func Routes(route *routing.Router) {
	if !enabled {
		return
	}
	core.Handle(route, "GET /api/oidc/start", startFlow)
	core.Handle(route, "GET /api/oidc/callback", callback)
	core.Handle(route, "POST /api/oidc/app/redeem", redeem)
	core.Handle(route, "POST /api/oidc/link", link)
	core.Handle(route, "POST /api/oidc/unlink", unlink)
	core.Handle(route, "GET /api/admin/oidc", adminStatus)
	core.Handle(route, "POST /api/admin/oidc/check", adminCheck)
}

/* ---------------------------------------------------------------- one-time stores */

// pending is a Map that forgets: entries expire, and it never holds more than maxPending (oldest
// go first).
type pending struct {
	m     map[string]core.Obj
	order []string
}

func newPending() *pending { return &pending{m: map[string]core.Obj{}} }

func (p *pending) put(k string, v core.Obj, ttl, now float64) {
	for key, e := range p.m {
		if core.Num(e, "exp") < now {
			delete(p.m, key)
		}
	}
	for len(p.m) >= maxPending && len(p.order) > 0 {
		k0 := p.order[0]
		p.order = p.order[1:]
		delete(p.m, k0)
	}
	v["exp"] = now + ttl
	p.m[k] = v
	p.order = append(p.order, k)
}

func (p *pending) take(k string, now float64) core.Obj {
	if k == "" {
		return nil
	}
	e, ok := p.m[k]
	if !ok {
		return nil
	}
	delete(p.m, k)
	if core.Num(e, "exp") < now {
		return nil
	}
	return e
}

func (p *pending) dropFor(uid string) {
	for k, e := range p.m {
		if core.Str(e, "uid") == uid {
			delete(p.m, k)
		}
	}
}

/* ---------------------------------------------------------------- small helpers */

var (
	challengeRe = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	astateRe    = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)
	verifierRe  = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
)

// tokenCodes is what a refusal is called on the way back to the app (lib/oidc.js words each one).
var tokenCodes = map[string]bool{
	"nonce": true, "expired": true, "audience": true, "issuer": true, "signature": true,
	"alg": true, "no-key": true, "malformed": true, "stale": true,
}

func rnd(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err) // the OS entropy source is gone: nothing safe can be issued any more
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func s256(v string) string {
	sum := sha256.Sum256([]byte(v))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func sameText(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// sameUser is the JS `a === b` on two rows of db.users.
func sameUser(a, b core.Obj) bool {
	return a != nil && b != nil && core.Str(a, "id") != "" && core.Str(a, "id") == core.Str(b, "id")
}

// strOr is `typeof v === 'string' ? v : ”`.
func strOr(v any) string {
	s, _ := v.(string)
	return s
}

// throttled is d.throttle: too many starts, callbacks or redeems from one address.
func throttled(r *web.Request) int {
	if burst == nil {
		return 0
	}
	a := platform.LimitAddress(r)
	if wait := burst.Take(a); wait != 0 {
		return wait
	}
	if platform.ADDR_FAILS != nil {
		return platform.ADDR_FAILS.RetryAfter("oidc|" + a)
	}
	return 0
}

func flowCookieName() string {
	if core.Secure {
		return "__Host-gymoidc"
	}
	return "gymoidc"
}

func flowCookie(v string) string {
	return flowCookieName() + "=" + v + "; Path=/; Max-Age=600; HttpOnly;" + core.SecureAttr + " SameSite=Lax"
}

func clearFlowCookie() string {
	return flowCookieName() + "=; Path=/; Max-Age=0; HttpOnly;" + core.SecureAttr + " SameSite=Lax"
}

// redirect is server.js's redirect in the OIDC module: a redirect that carries a code or a state
// must not leak it onward, nor be cached.
func redirect(location string, cookies []string) *web.Response {
	res := &web.Response{Status: http.StatusFound, Header: http.Header{}}
	res.Header.Set("Location", location)
	res.Header.Set("Cache-Control", "no-store")
	res.Header.Set("Pragma", "no-cache")
	res.Header.Set("Referrer-Policy", "no-referrer")
	for _, c := range cookies {
		res.Header.Add("Set-Cookie", c)
	}
	return res
}

// webLanding is where a browser lands: the app, with what happened in the query (lib/oidc.js reads
// it and tidies the address bar). Settings → Account for the two flows that started there.
func webLanding(flow core.Obj, q string) string {
	frag := ""
	if flow != nil {
		if mode := core.Str(flow, "mode"); mode == "link" || mode == "reauth" {
			frag = "settings/account"
		}
	}
	return cfg.AppBase + "/?" + q + "#/" + frag
}

func finishError(flow core.Obj, code string) *web.Response {
	if flow != nil && core.Str(flow, "mode") == "app" {
		app := core.Sub(flow, "app")
		return redirect(core.Str(app, "ret")+"?error="+url.QueryEscape(code)+
			"&astate="+url.QueryEscape(core.Str(app, "astate")), []string{clearFlowCookie()})
	}
	return redirect(webLanding(flow, "oidc-error="+url.QueryEscape(code)), []string{clearFlowCookie()})
}

// identity is what a profile remembers of a provider sign-in: (iss, sub), never just an e-mail.
func identity(claims core.Obj, now float64) core.Obj {
	out := core.Obj{"iss": claims["iss"], "sub": claims["sub"], "linked": core.ISO(now)}
	if email, ok := claims["email"].(string); ok && claims["email_verified"] == true {
		// Only `true` counts, and only an address the server's own rules accept.
		if norm := password.NormalizeEmail(email); norm != "" {
			out["email"] = norm
		}
	}
	return out
}

// applyRoles gives the roles the provider's groups give: admin onto the profile, studio roles onto
// org.json. A role given by hand is never taken away here, and the owner always stays admin.
func applyRoles(user, roles core.Obj) {
	if len(cfg.RoleRules) == 0 {
		return
	}
	admin := core.Bool(roles, "admin")
	if admin && !core.IsAdmin(user) {
		user["admin"] = true
		user["adminFrom"] = "oidc"
	} else if !admin && core.Str(user, "adminFrom") == "oidc" && !core.Bool(user, "owner") {
		delete(user, "admin")
		delete(user, "adminFrom")
	}
	if core.Trainers && services.Org != nil {
		if _, err := services.Org.SyncClaimRoles(core.Str(user, "id"), roles, "oidc"); err != nil {
			log.Printf("oidc roles %v", err)
		}
	}
}

// verifiedClaims trades the code for tokens and checks the ID token. Groups and the e-mail often
// live only in userinfo (Authelia, Keycloak without a mapper); its answer is used only when it is
// about the same person (OIDC Core 5.3.2).
//
// Network: the caller runs this inside core.Yield.
func verifiedClaims(flow core.Obj, code string, meta core.Obj) (core.Obj, error) {
	tok, err := provider.Exchange(code, core.Str(flow, "verifier"))
	if err != nil {
		return nil, err
	}
	jwks, err := provider.Jwks(false)
	if err != nil {
		return nil, err
	}
	var maxAge *float64
	if core.Str(flow, "mode") == "reauth" {
		secs := float64(ProofWindowMs) / 1000
		maxAge = &secs
	}
	claims, err := oidc.VerifyIdToken(core.Str(tok, "id_token"), oidc.VerifyOptions{
		Jwks:      jwks,
		Refetch:   func() (core.Obj, error) { return provider.Jwks(true) },
		Issuer:    core.Str(meta, "issuer"),
		ClientId:  cfg.ClientId,
		Nonce:     core.Str(flow, "nonce"),
		Now:       core.NowMs(),
		Algs:      oidc.AllowedAlgs(meta["id_token_signing_alg_values_supported"]),
		MaxAgeSec: maxAge,
	})
	if err != nil {
		return nil, err
	}
	if oidc.ClaimAt(claims, cfg.GroupsClaim) == nil || claims["email"] == nil {
		if at := core.Str(tok, "access_token"); at != "" {
			ui, _ := provider.Userinfo(at)
			if ui != nil && core.Str(ui, "sub") == core.Str(claims, "sub") {
				merged := core.Obj{}
				for k, v := range ui {
					switch k {
					case "iss", "aud", "exp", "iat", "nonce", "azp":
					default:
						merged[k] = v
					}
				}
				for k, v := range claims {
					merged[k] = v
				}
				return merged, nil
			}
		}
	}
	return claims, nil
}

/* ---------------------------------------------------------------- the routes */

// GET /api/oidc/start: the PKCE, state and nonce a sign-in begins with.
func startFlow(r *web.Request) *web.Response {
	q := r.URL.Query()
	mode := q.Get("mode")
	if mode == "" {
		mode = "web"
	}
	if mode != "web" && mode != "app" && mode != "link" && mode != "reauth" {
		return core.JSON(400, core.Obj{"error": "unknown mode"})
	}
	var app core.Obj
	if mode == "app" {
		// Checked before anything else and answered here, never by redirecting: an address that is
		// not on the list is exactly where a code must not be sent.
		ret, challenge, astate := q.Get("return"), q.Get("challenge"), q.Get("astate")
		if !appReturn(ret) {
			return core.JSON(400, core.Obj{"error": "that return address is not allowed", "code": "oidc-return"})
		}
		if !challengeRe.MatchString(challenge) || !astateRe.MatchString(astate) {
			return core.JSON(400, core.Obj{"error": "bad app parameters", "code": "oidc-app"})
		}
		app = core.Obj{"ret": ret, "challenge": challenge, "astate": astate}
	}
	flow0 := core.Obj{"mode": mode, "app": app}
	now := core.NowMs()
	if throttled(r) != 0 {
		return finishError(flow0, "throttled")
	}
	var uid any
	if mode == "link" {
		tk := tickets.take(q.Get("ticket"), now)
		user := core.ReadSession(r)
		if tk == nil || user == nil || core.Str(tk, "uid") != core.Str(user, "id") {
			return finishError(flow0, "link-expired")
		}
		uid = core.Str(user, "id")
	} else if mode == "reauth" {
		user := core.ReadSession(r)
		if user == nil || !core.Truthy(user["oidc"]) {
			return finishError(flow0, "link-expired")
		}
		uid = core.Str(user, "id")
	}
	var meta core.Obj
	var err error
	core.Yield(func() { meta, err = provider.Discover(false) })
	if err != nil {
		platform.AuditFail(r, "auth.oidc.fail", core.Obj{"ok": false, "msg": "provider-down"})
		return finishError(flow0, "provider")
	}
	state, nonce, verifier, binding := rnd(32), rnd(32), rnd(48), rnd(32)
	flows.put(state, core.Obj{"mode": mode, "app": app, "uid": uid, "nonce": nonce,
		"verifier": verifier, "bind": s256(binding)}, flowTTLMs, now)
	u, err := url.Parse(core.Str(meta, "authorization_endpoint"))
	if err != nil {
		return finishError(flow0, "provider")
	}
	p := u.Query()
	p.Set("response_type", "code")
	p.Set("client_id", cfg.ClientId)
	p.Set("redirect_uri", cfg.RedirectUri)
	p.Set("scope", strings.Join(cfg.Scopes, " "))
	p.Set("state", state)
	p.Set("nonce", nonce)
	p.Set("code_challenge", s256(verifier))
	p.Set("code_challenge_method", "S256")
	if mode == "reauth" {
		p.Set("prompt", "login")
	}
	u.RawQuery = p.Encode()
	return redirect(u.String(), []string{flowCookie(binding)})
}

func appReturn(ret string) bool {
	for _, v := range oidc.AppReturns {
		if v == ret {
			return true
		}
	}
	return false
}

// GET /api/oidc/callback: the provider's answer, checked against the flow that started it.
func callback(r *web.Request) *web.Response {
	q := r.URL.Query()
	now := core.NowMs()
	if throttled(r) != 0 {
		return finishError(nil, "throttled")
	}
	flow := flows.take(q.Get("state"), now)
	// Unknown, used or expired state, or a callback in another browser than the one that left.
	bound := false
	if flow != nil {
		for _, v := range core.CookieValues(r, flowCookieName()) {
			if sameText(s256(v), core.Str(flow, "bind")) {
				bound = true
				break
			}
		}
	}
	if flow == nil || !bound {
		platform.StrikeAddress(r, "oidc")
		platform.AuditFail(r, "auth.oidc.fail", core.Obj{"ok": false, "msg": "state"})
		var f core.Obj
		if flow != nil && bound {
			f = flow
		}
		return finishError(f, "state")
	}
	if e := q.Get("error"); e != "" {
		why := "provider"
		if e == "access_denied" {
			why = "cancelled"
		}
		platform.AuditFail(r, "auth.oidc.fail",
			core.Obj{"ok": false, "msg": "provider:" + core.JSSlice(e, 40)})
		return finishError(flow, why)
	}
	code := q.Get("code")
	if code == "" || len(code) > 4096 {
		return finishError(flow, "provider")
	}
	var claims core.Obj
	var err error
	core.Yield(func() {
		var meta core.Obj
		meta, err = provider.Discover(false)
		if err != nil {
			return
		}
		claims, err = verifiedClaims(flow, code, meta)
	})
	if err != nil {
		why := "provider"
		var oe *oidc.OidcError
		if errors.As(err, &oe) && tokenCodes[oe.Code] {
			why = oe.Code
		}
		if why != "provider" {
			platform.StrikeAddress(r, "oidc")
		}
		platform.AuditFail(r, "auth.oidc.fail", core.Obj{"ok": false, "msg": why})
		out := "provider"
		if why != "provider" {
			out = "token"
		}
		return finishError(flow, out)
	}
	db := core.DB
	at := core.NowMs()
	iss, sub := core.Str(claims, "iss"), core.Str(claims, "sub")
	mode := core.Str(flow, "mode")

	// Linking from Settings, or confirming it is you: the browser that started it must still be
	// signed in as the profile it started for.
	if mode == "link" || mode == "reauth" {
		user := core.ReadSession(r)
		if user == nil || core.Str(user, "id") != core.Str(flow, "uid") {
			return finishError(flow, "link-expired")
		}
		other := oidc.LinkedTo(db, iss, sub)
		if mode == "reauth" {
			if !sameUser(other, user) {
				platform.Audit(r, "auth.oidc.fail",
					core.Obj{"ok": false, "user": user, "msg": "wrong-account"})
				return finishError(flow, "wrong-account")
			}
		} else {
			if other != nil && !sameUser(other, user) {
				platform.Audit(r, "auth.oidc.fail", core.Obj{"ok": false, "user": user, "msg": "taken"})
				return finishError(flow, "taken")
			}
			if core.Truthy(user["oidc"]) && !sameUser(other, user) {
				return finishError(flow, "already-linked")
			}
		}
		access := oidc.AccessOf(claims, cfg)
		if !access.Allowed {
			platform.Audit(r, "auth.oidc.denied", core.Obj{"ok": false, "user": user, "msg": "group"})
			return finishError(flow, "group")
		}
		word := "confirmed"
		if mode == "link" {
			user["oidc"] = identity(claims, at)
			platform.Audit(r, "auth.oidc.link", core.Obj{"user": user})
			word = "linked"
		} else {
			platform.Audit(r, "auth.oidc.reauth", core.Obj{"user": user})
		}
		applyRoles(user, access.Roles)
		if err := core.SaveDB(); err != nil {
			return core.Fail(err)
		}
		cookies := append([]string{clearFlowCookie()}, core.SessionCookie(user, at)...)
		return redirect(webLanding(flow, "oidc="+word), cookies)
	}

	verdict := oidc.Decide(db, claims, cfg, oidc.DecideOptions{
		InviteOnly: core.InviteOnly,
		NormalizeEmail: func(e string) string {
			return password.NormalizeEmail(e)
		},
	})
	if verdict.Kind == "refuse" {
		// Taken out of the group at the provider: the sessions this profile still holds end too.
		if verdict.Code == "group" && verdict.User != nil && oidc.Gated(cfg) {
			verdict.User["sv"] = core.SessionVersion(verdict.User) + 1
			if err := core.SaveDB(); err != nil {
				return core.Fail(err)
			}
		}
		f := core.Obj{"ok": false, "msg": verdict.Code}
		if verdict.User != nil {
			f["user"] = verdict.User
		}
		platform.Audit(r, "auth.oidc.denied", f)
		return finishError(flow, verdict.Code)
	}
	user := verdict.User
	switch verdict.Kind {
	case "link":
		user["oidc"] = identity(claims, at)
		platform.Audit(r, "auth.oidc.link", core.Obj{"user": user, "msg": "email"})
	case "create":
		user = core.Obj{
			"id":      rnd(12),
			"name":    oidc.NameFor(claims, func(n string) bool { return platform.NameTaken(n, "") }),
			"created": core.ISO(at),
			"oidc":    identity(claims, at),
		}
		// Synchronous from here to the save, like a passkey sign-up: two first sign-ins racing on an
		// empty instance cannot both become its admin.
		platform.ClaimFirstAdmin(r, user)
		core.Append("users", user)
		platform.Audit(r, "auth.oidc.create", core.Obj{"user": user})
	}
	applyRoles(user, oidc.AccessOf(claims, cfg).Roles)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "auth.oidc.ok", core.Obj{"user": user, "msg": mode})
	if mode == "app" {
		app := core.Sub(flow, "app")
		hcode := rnd(32)
		handoffs.put(hcode, core.Obj{"uid": core.Str(user, "id"), "challenge": core.Str(app, "challenge"),
			"at": at}, handoffTTLMs, core.NowMs())
		return redirect(core.Str(app, "ret")+"?code="+hcode+
			"&astate="+url.QueryEscape(core.Str(app, "astate")), []string{clearFlowCookie()})
	}
	return redirect(webLanding(flow, "oidc=signed-in"),
		append([]string{clearFlowCookie()}, core.SessionCookie(user, at)...))
}

// POST /api/oidc/app/redeem: the phone trades its one-time code and its verifier for the same token
// a pairing gives.
func redeem(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if throttled(r) != 0 {
		return core.JSON(429, core.Obj{"error": "too many attempts, try again later", "code": "locked"})
	}
	now := core.NowMs()
	h := handoffs.take(strOr(body["code"]), now)
	verifier := strOr(body["verifier"])
	var user core.Obj
	if h != nil {
		user = core.UserByID(core.Str(h, "uid"))
	}
	if h == nil || !verifierRe.MatchString(verifier) || !sameText(s256(verifier), core.Str(h, "challenge")) ||
		user == nil || core.Bool(user, "disabled") {
		platform.StrikeAddress(r, "oidc")
		platform.AuditFail(r, "auth.oidc.fail", core.Obj{"ok": false, "msg": "app-redeem"})
		return core.JSON(400, core.Obj{"error": "that sign-in has expired, try again", "code": "oidc-invalid"})
	}
	platform.Audit(r, "auth.oidc.app", core.Obj{"user": user})
	return core.JSON(200, core.Obj{
		"token": core.MakeSession(user, "b", core.Num(h, "at")),
		"user":  platform.PublicUser(user),
	})
}

// POST /api/oidc/link: Settings → "Link {provider}". The same proof as every other new way in,
// then a ticket the browser takes to /api/oidc/start. The ticket is one-time and only for this
// session.
func link(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if core.Truthy(user["oidc"]) {
		return core.JSON(409, core.Obj{"error": "already linked", "code": "already-linked"})
	}
	proof, res := platform.ProveOwner(r, user, body, "oidc-link")
	if res != nil {
		return res
	}
	if !sameUser(core.ReadSession(r), user) {
		return core.Err(401, "not signed in")
	}
	if proof == "passkey" {
		if err := core.SaveDB(); err != nil {
			return core.Fail(err)
		}
	}
	tickets.dropFor(core.Str(user, "id"))
	ticket := rnd(32)
	tickets.put(ticket, core.Obj{"uid": core.Str(user, "id")}, ticketTTLMs, core.NowMs())
	return core.JSON(200, core.Obj{"url": "/api/oidc/start?mode=link&ticket=" + ticket})
}

// POST /api/oidc/unlink: never the last way in, and the same proof as removing a passkey.
func unlink(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if !core.Truthy(user["oidc"]) {
		return core.JSON(200, core.Obj{"ok": true})
	}
	last := func() *web.Response {
		return core.JSON(409, core.Obj{"error": "the provider is the only way into this profile", "code": "last-way-in"})
	}
	// Passkeys and a password, not the provider itself: that is what is being taken away.
	waysIn := func() int {
		n := platform.PasskeyCount(user)
		if platform.PasswordWayIn(user) {
			n++
		}
		return n
	}
	if waysIn() < 1 {
		return last()
	}
	if _, res := platform.ProveOwner(r, user, body, "oidc-unlink"); res != nil {
		return res
	}
	if !sameUser(core.ReadSession(r), user) {
		return core.Err(401, "not signed in")
	}
	if waysIn() < 1 {
		return last()
	}
	delete(user, "oidc")
	applyRoles(user, core.Obj{"access": false, "admin": false, "freeTrainer": false,
		"staff": core.Arr{}, "memberOf": core.Arr{}})
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "auth.oidc.unlink", core.Obj{"user": user})
	return core.JSON(200, core.Obj{"ok": true})
}

// GET /api/admin/oidc: the admin page's view of the provider.
func adminStatus(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	return core.JSON(200, status())
}

// POST /api/admin/oidc/check: "Check now", discovery and keys fetched fresh, so a fixed provider
// shows up without a restart.
func adminCheck(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	ok := true
	core.Yield(func() {
		if _, err := provider.Discover(true); err != nil {
			ok = false
			return
		}
		if _, err := provider.Jwks(true); err != nil {
			ok = false
		}
	})
	platform.Audit(r, "admin.oidc.check", core.Obj{"user": admin, "ok": ok})
	return core.JSON(200, status())
}

// status is what the admin page shows.
func status() core.Obj {
	m := provider.Meta()
	out := core.Obj{
		"enabled":       true,
		"issuer":        cfg.Issuer,
		"clientId":      cfg.ClientId,
		"confidential":  cfg.ClientSecret != "",
		"scopes":        strArr(cfg.Scopes),
		"label":         cfg.Label,
		"only":          cfg.Only,
		"redirectUri":   cfg.RedirectUri,
		"groupsClaim":   cfg.GroupsClaim,
		"allowedGroups": strArr(cfg.AllowedGroups),
		"roleRules":     float64(len(cfg.RoleRules)),
		"linkByEmail":   cfg.LinkByEmail,
		"logout":        cfg.Logout && m != nil && core.Str(m, "end_session_endpoint") != "",
		"logoutAsked":   cfg.Logout,
		"reachable":     m != nil,
		"keys":          float64(provider.KeyCount()),
		"lastOk":        ptrValue(provider.Status.LastOk),
		"lastError":     ptrValue(provider.Status.LastError),
		"lastErrorAt":   ptrValue(provider.Status.LastErrorAt),
		"linked":        float64(linked()),
		"plainHttp":     strings.HasPrefix(cfg.Issuer, "http:"),
	}
	if m != nil {
		out["algs"] = strArr(oidc.AllowedAlgs(m["id_token_signing_alg_values_supported"]))
	} else {
		out["algs"] = core.Arr{}
	}
	return out
}

func linked() int {
	n := 0
	for _, u := range core.Users() {
		if core.Truthy(u["oidc"]) {
			n++
		}
	}
	return n
}

func ptrValue[T any](p *T) any {
	if p == nil {
		return nil
	}
	return *p
}

func strArr(list []string) core.Arr {
	out := make(core.Arr, len(list))
	for i, s := range list {
		out[i] = s
	}
	return out
}

/* ---------------------------------------------------------------- helpers other units use */

// ProviderProof is oidcApi.providerProof: the proof proveOwner takes from a provider, a sign-in
// there in the last few minutes.
func ProviderProof(r *web.Request, user core.Obj) bool {
	if user == nil || !core.Truthy(user["oidc"]) {
		return false
	}
	s := core.SessionOf(r)
	return s != nil && sameUser(s.User, user) && s.At != 0 && core.NowMs()-s.At <= ProofWindowMs
}

// LogoutURL is the provider's "sign out there too" address for POST /api/logout, or "" for none
// (the JS null).
func LogoutURL(user core.Obj) string {
	if provider == nil {
		return ""
	}
	end := core.Str(provider.Meta(), "end_session_endpoint")
	if !cfg.Logout || user == nil || !core.Truthy(user["oidc"]) || end == "" {
		return ""
	}
	u, err := url.Parse(end)
	if err != nil {
		return ""
	}
	q := u.Query()
	q.Set("client_id", cfg.ClientId)
	q.Set("post_logout_redirect_uri", cfg.AppBase+"/")
	u.RawQuery = q.Encode()
	return u.String()
}

// Forget is "sign out everywhere": a code or a ticket still on its way must not outlive it.
func Forget(uid string) {
	handoffs.dropFor(uid)
	tickets.dropFor(uid)
}
