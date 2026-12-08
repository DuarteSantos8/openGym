package oidcroutes_test

// Go feature tests for the OIDC routes, with a fake identity provider (api/test/mock-oidc.mjs's
// one): discovery, a local key set, an authorize endpoint that signs whoever `next` says straight
// in, a token endpoint that checks PKCE and the client, and userinfo. `tamper` bends the next ID
// token so each check in jwt.go can be watched refusing it.

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/routing"
	"go.laravel.com/web"
	"go.laravel.com/webtest"

	"app/core"
	"app/oidc/routes"
	"app/password"
	"app/tests"
)

const origin = "http://localhost:8080"

/* ---------------------------------------------------------------- the fake provider */

type fakeIdP struct {
	t    *testing.T
	srv  *httptest.Server
	key  *rsa.PrivateKey
	dead *rsa.PrivateKey // a key the provider does not publish

	mu             sync.Mutex
	codes          map[string]core.Obj
	tokens         map[string]core.Obj
	next           core.Obj
	tamper         core.Obj
	userinfoGroups bool
	rogue          bool
	lastAuthorize  core.Obj
	lastToken      core.Obj
}

func newFakeIdP(t *testing.T) *fakeIdP {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	dead, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	p := &fakeIdP{
		t: t, key: key, dead: dead, codes: map[string]core.Obj{}, tokens: map[string]core.Obj{},
		next: core.Obj{"sub": "user-1", "name": "Ana", "email": "ana@example.com",
			"email_verified": true, "groups": core.Arr{"opengym"}},
	}
	p.srv = httptest.NewServer(http.HandlerFunc(p.serve))
	t.Cleanup(p.srv.Close)
	return p
}

func (p *fakeIdP) issuer() string { return p.srv.URL }

func (p *fakeIdP) jwk() core.Obj {
	pub := p.key.PublicKey
	return core.Obj{
		"kty": "RSA", "kid": "k1", "use": "sig", "alg": "RS256",
		"n": b64(pub.N.Bytes()), "e": b64(big.NewInt(int64(pub.E)).Bytes()),
	}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

// s256 is the PKCE challenge of one verifier.
func s256(v string) string {
	sum := sha256.Sum256([]byte(v))
	return b64(sum[:])
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (p *fakeIdP) sign(claims core.Obj) string {
	head, _ := json.Marshal(map[string]any{"alg": "RS256", "kid": "k1", "typ": "JWT"})
	body, _ := json.Marshal(claims)
	data := b64(head) + "." + b64(body)
	sum := sha256.Sum256([]byte(data))
	key := p.key
	if p.rogue {
		key = p.dead
	}
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, sum[:])
	if err != nil {
		p.t.Fatal(err)
	}
	return data + "." + b64(sig)
}

func (p *fakeIdP) serve(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/.well-known/openid-configuration":
		writeJSON(w, 200, core.Obj{
			"issuer":                                p.issuer(),
			"authorization_endpoint":                p.issuer() + "/authorize",
			"token_endpoint":                        p.issuer() + "/token",
			"jwks_uri":                              p.issuer() + "/jwks",
			"userinfo_endpoint":                     p.issuer() + "/userinfo",
			"end_session_endpoint":                  p.issuer() + "/logout",
			"id_token_signing_alg_values_supported": core.Arr{"RS256"},
			"code_challenge_methods_supported":      core.Arr{"S256"},
		})
	case "/jwks":
		writeJSON(w, 200, core.Obj{"keys": core.Arr{p.jwk()}})
	case "/authorize":
		q := r.URL.Query()
		p.mu.Lock()
		p.lastAuthorize = core.Obj{"response_type": q.Get("response_type"), "client_id": q.Get("client_id"),
			"redirect_uri": q.Get("redirect_uri"), "scope": q.Get("scope"), "state": q.Get("state"),
			"nonce": q.Get("nonce"), "code_challenge": q.Get("code_challenge"),
			"code_challenge_method": q.Get("code_challenge_method"), "prompt": q.Get("prompt")}
		code := b64(random(16))
		p.codes[code] = core.Obj{"redirect_uri": q.Get("redirect_uri"), "nonce": q.Get("nonce"),
			"challenge": q.Get("code_challenge"), "who": core.Clone(p.next), "tamper": core.Clone(p.tamper)}
		p.mu.Unlock()
		back, _ := url.Parse(q.Get("redirect_uri"))
		bq := back.Query()
		bq.Set("code", code)
		bq.Set("state", q.Get("state"))
		back.RawQuery = bq.Encode()
		w.Header().Set("Location", back.String())
		w.WriteHeader(http.StatusFound)
	case "/token":
		_ = r.ParseForm()
		p.mu.Lock()
		p.lastToken = core.Obj{"form": core.Obj{"code_verifier": r.PostForm.Get("code_verifier")},
			"auth": r.Header.Get("Authorization")}
		p.mu.Unlock()
		id, secret, basicOK := r.BasicAuth()
		if basicOK {
			id, _ = url.QueryUnescape(id)
			secret, _ = url.QueryUnescape(secret)
		}
		if !basicOK || id != "opengym" || secret != "s3cret" {
			writeJSON(w, 401, core.Obj{"error": "invalid_client"})
			return
		}
		p.mu.Lock()
		c, ok := p.codes[r.PostForm.Get("code")]
		delete(p.codes, r.PostForm.Get("code"))
		p.mu.Unlock()
		if !ok || r.PostForm.Get("redirect_uri") != core.Str(c, "redirect_uri") {
			writeJSON(w, 400, core.Obj{"error": "invalid_grant"})
			return
		}
		sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
		if b64(sum[:]) != core.Str(c, "challenge") {
			writeJSON(w, 400, core.Obj{"error": "invalid_grant", "error_description": "pkce"})
			return
		}
		now := core.NowMs() / 1000
		who := core.Sub(c, "who")
		groups := who["groups"]
		claims := core.Obj{"iss": p.issuer(), "aud": "opengym", "iat": now, "exp": now + 300,
			"nonce": core.Str(c, "nonce"), "auth_time": now}
		for k, v := range who {
			if k == "groups" && p.userinfoGroups {
				continue
			}
			claims[k] = v
		}
		for k, v := range core.Sub(c, "tamper") {
			claims[k] = v
		}
		at := b64(random(16))
		ui := core.Obj{"sub": core.Str(who, "sub")}
		if p.userinfoGroups {
			ui["groups"] = groups
		}
		p.mu.Lock()
		p.tokens[at] = ui
		p.mu.Unlock()
		writeJSON(w, 200, core.Obj{"access_token": at, "token_type": "Bearer",
			"id_token": p.sign(claims), "expires_in": 300})
	case "/userinfo":
		at := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		p.mu.Lock()
		tok, ok := p.tokens[at]
		p.mu.Unlock()
		if !ok {
			writeJSON(w, 401, core.Obj{"error": "invalid_token"})
			return
		}
		writeJSON(w, 200, tok)
	default:
		writeJSON(w, 404, core.Obj{"error": "nope"})
	}
}

func random(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b
}

/* ---------------------------------------------------------------- the app under test */

type app struct {
	c    *laraveltest.Client
	dir  string
	idp  *fakeIdP
	stop func()
}

func newApp(t *testing.T, idp *fakeIdP, env map[string]string, extra ...func(*routing.Router)) *app {
	t.Helper()
	return newAppAt(t, idp, t.TempDir(), env, extra...)
}

func writeDB(t *testing.T, dir string, users core.Arr) {
	t.Helper()
	if users == nil {
		users = core.Arr{}
	}
	raw, err := json.Marshal(core.Obj{"users": users, "creds": core.Arr{}, "subs": core.Arr{}, "invites": core.Arr{}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "db.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func (a *app) db(t *testing.T) core.Obj {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(a.dir, "db.json"))
	if os.IsNotExist(err) {
		// Nothing was ever saved: the server only writes db.json on a change.
		return core.Obj{"users": core.Arr{}}
	}
	if err != nil {
		t.Fatalf("db.json: %v", err)
	}
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("db.json: %v", err)
	}
	return v.(core.Obj)
}

// as is a browser signed in as one profile (the sign-in routes belong to another unit).
func as(a *app, uid string) *laraveltest.Client {
	return a.c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
}

func (a *app) audit(t *testing.T) []core.Obj {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(a.dir, "audit.log"))
	if err != nil {
		return nil
	}
	out := []core.Obj{}
	for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		if line == "" {
			continue
		}
		var v any
		if json.Unmarshal([]byte(line), &v) == nil {
			if o, ok := v.(core.Obj); ok {
				out = append(out, o)
			}
		}
	}
	return out
}

var noRedirect = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// roundTrip is one provider round trip the way a browser makes it: start, the provider's authorize,
// back to our callback with the flow cookie. edit may change what comes back to the callback.
func (a *app) roundTrip(t *testing.T, query string, edit func(url.Values)) *webtest.Response {
	t.Helper()
	return a.roundTripAs(t, a.c, query, edit)
}

// roundTripAs is roundTrip in one particular browser (its own cookies).
func (a *app) roundTripAs(t *testing.T, c *laraveltest.Client, query string, edit func(url.Values)) *webtest.Response {
	t.Helper()
	start := c.WithoutRedirects().Get("/api/oidc/start" + query)
	if start.Status != http.StatusFound {
		return nil
	}
	atProvider, err := noRedirect.Get(start.Header.Get("Location"))
	if err != nil {
		t.Fatalf("provider: %v", err)
	}
	atProvider.Body.Close()
	back, err := url.Parse(atProvider.Header.Get("Location"))
	if err != nil {
		t.Fatalf("provider redirect: %v", err)
	}
	q := back.Query()
	if edit != nil {
		edit(q)
	}
	return c.WithoutRedirects().Get("/api/oidc/callback?" + q.Encode())
}

func landed(t *testing.T, res *webtest.Response) url.Values {
	t.Helper()
	if res == nil {
		t.Fatal("the start did not redirect")
	}
	u, err := url.Parse(res.Header.Get("Location"))
	if err != nil {
		t.Fatalf("Location %q: %v", res.Header.Get("Location"), err)
	}
	return u.Query()
}

func sessionCookie(res *webtest.Response) string {
	for _, c := range res.Header.Values("Set-Cookie") {
		if strings.HasPrefix(c, "gymsid=") && !strings.HasPrefix(c, "gymsid=;") {
			return strings.SplitN(c, ";", 2)[0]
		}
	}
	return ""
}

/* ---------------------------------------------------------------- the tests */

func TestStartSendsPkceStateNonceAndAFlowCookie(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, nil)
	r := a.c.WithoutRedirects().Get("/api/oidc/start")
	if r.Status != 302 {
		t.Fatalf("status %d: %s", r.Status, r.Body)
	}
	u, err := url.Parse(r.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme+"://"+u.Host+u.Path != idp.issuer()+"/authorize" {
		t.Errorf("went to %q", r.Header.Get("Location"))
	}
	q := u.Query()
	want := map[string]string{
		"response_type": "code", "client_id": "opengym", "redirect_uri": origin + "/api/oidc/callback",
		"code_challenge_method": "S256", "scope": "openid profile email",
	}
	for k, v := range want {
		if q.Get(k) != v {
			t.Errorf("%s = %q, want %q", k, q.Get(k), v)
		}
	}
	if len(q.Get("code_challenge")) != 43 {
		t.Errorf("code_challenge = %q", q.Get("code_challenge"))
	}
	if len(q.Get("state")) < 40 || len(q.Get("nonce")) < 40 {
		t.Errorf("state/nonce too short: %q %q", q.Get("state"), q.Get("nonce"))
	}
	var flow string
	for _, c := range r.Header.Values("Set-Cookie") {
		if strings.HasPrefix(c, "gymoidc=") {
			flow = c
		}
	}
	for _, part := range []string{"HttpOnly", "SameSite=Lax", "Max-Age=600"} {
		if !strings.Contains(flow, part) {
			t.Errorf("flow cookie %q is missing %q", flow, part)
		}
	}
	if r.Header.Get("Cache-Control") != "no-store" || r.Header.Get("Referrer-Policy") != "no-referrer" {
		t.Errorf("leaky headers: %v", r.Header)
	}
}

func TestFirstSignInMakesTheProfileAndFIRSTUSERADMINMakesItAdmin(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, map[string]string{"FIRST_USER_ADMIN": "1", "OIDC_ALLOWED_GROUPS": "opengym"})
	r := a.roundTrip(t, "", nil)
	if got := landed(t, r).Get("oidc"); got != "signed-in" {
		t.Fatalf("landed as %q: %s", got, r.Header.Get("Location"))
	}
	if sessionCookie(r) == "" {
		t.Fatal("no session cookie")
	}
	users := core.Records(a.db(t)["users"])
	if len(users) != 1 {
		t.Fatalf("%d users", len(users))
	}
	u := users[0]
	if u["name"] != "Ana" || u["admin"] != true || u["owner"] != true {
		t.Errorf("profile %v", u)
	}
	o := core.Sub(u, "oidc")
	if core.Str(o, "iss") != idp.issuer() || core.Str(o, "sub") != "user-1" ||
		core.Str(o, "email") != "ana@example.com" {
		t.Errorf("oidc identity %v", o)
	}
	if tok := core.Str(idp.lastToken, "auth"); !strings.HasPrefix(tok, "Basic ") {
		t.Errorf("token call auth = %q", tok)
	}
	// The same person again finds the same profile.
	again := a.roundTrip(t, "", nil)
	if got := landed(t, again).Get("oidc"); got != "signed-in" {
		t.Errorf("second sign-in landed as %q", got)
	}
	if n := len(core.Records(a.db(t)["users"])); n != 1 {
		t.Errorf("%d users after signing in twice", n)
	}
	found := false
	for _, e := range a.audit(t) {
		if core.Str(e, "ev") == "admin.first-user" {
			found = true
		}
	}
	if !found {
		t.Error("no admin.first-user in the audit log")
	}
}

func TestABadIDTokenIsRefusedAndAudited(t *testing.T) {
	now := core.NowMs() / 1000
	cases := []struct {
		name   string
		tamper core.Obj
		rogue  bool
		want   string
	}{
		{"a wrong nonce", core.Obj{"nonce": "not-ours"}, false, "nonce"},
		{"an expired token", core.Obj{"exp": now - 3600, "iat": now - 4000}, false, "expired"},
		{"a wrong audience", core.Obj{"aud": "someone-else"}, false, "audience"},
		{"another issuer", core.Obj{"iss": "https://evil.example"}, false, "issuer"},
		{"a key not in the set", nil, true, "signature"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			idp := newFakeIdP(t)
			a := newApp(t, idp, nil)
			idp.tamper = tc.tamper
			idp.rogue = tc.rogue
			r := a.roundTrip(t, "", nil)
			if got := landed(t, r).Get("oidc-error"); got != "token" {
				t.Fatalf("landed with oidc-error=%q", got)
			}
			if sessionCookie(r) != "" {
				t.Error("a session cookie was set")
			}
			if n := len(core.Records(a.db(t)["users"])); n != 0 {
				t.Errorf("%d profiles made", n)
			}
			found := false
			for _, e := range a.audit(t) {
				if core.Str(e, "ev") == "auth.oidc.fail" && core.Str(e, "msg") == tc.want {
					found = true
				}
			}
			if !found {
				t.Errorf("no auth.oidc.fail msg=%s in %v", tc.want, a.audit(t))
			}
		})
	}
}

func TestStateIsCheckedAgainstTheBrowserThatStartedIt(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, nil)
	unknown := a.roundTrip(t, "", func(q url.Values) { q.Set("state", "not-the-state") })
	if got := landed(t, unknown).Get("oidc-error"); got != "state" {
		t.Errorf("unknown state landed with %q", got)
	}
	// Another browser: the provider's answer pasted into a browser without the flow cookie.
	other := a.c.NewBrowser()
	start := other.WithoutRedirects().Get("/api/oidc/start")
	if start.Status != 302 {
		t.Fatalf("start: %d", start.Status)
	}
	resp, err := noRedirect.Get(start.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	back, _ := url.Parse(resp.Header.Get("Location"))
	stolen := a.c.WithoutRedirects().Get("/api/oidc/callback?" + back.RawQuery)
	if got := landed(t, stolen).Get("oidc-error"); got != "state" {
		t.Errorf("a callback without the flow cookie landed with %q", got)
	}
	// Replay: the same callback a second time.
	ok := a.roundTrip(t, "", nil)
	if sessionCookie(ok) == "" {
		t.Fatal("the good sign-in did not set a session")
	}
	again := a.roundTrip(t, "", nil)
	if got := landed(t, again).Get("oidc"); got != "signed-in" {
		t.Errorf("the second good sign-in landed with %q", got)
	}
}

func TestNotInTheGroupIsRefusedAndEndsOldSessions(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, map[string]string{"OIDC_ALLOWED_GROUPS": "opengym"})
	idp.next = core.Obj{"sub": "stranger", "name": "Eve", "groups": core.Arr{"other"}}
	r := a.roundTrip(t, "", nil)
	if got := landed(t, r).Get("oidc-error"); got != "group" {
		t.Fatalf("landed with %q", got)
	}
	if n := len(core.Records(a.db(t)["users"])); n != 0 {
		t.Errorf("%d profiles made", n)
	}

	idp.next = core.Obj{"sub": "user-1", "name": "Ana", "groups": core.Arr{"opengym"}}
	ok := a.roundTrip(t, "", nil)
	if sessionCookie(ok) == "" {
		t.Fatal("no session for the allowed person")
	}
	// Taken out of the group at the provider: the sessions this profile still holds end too.
	idp.next = core.Obj{"sub": "user-1", "name": "Ana", "groups": core.Arr{}}
	out := a.roundTrip(t, "", nil)
	if got := landed(t, out).Get("oidc-error"); got != "group" {
		t.Errorf("landed with %q", got)
	}
	u := core.Records(a.db(t)["users"])[0]
	if core.Num(u, "sv") != 1 {
		t.Errorf("sv = %v, want 1 (the old session must end)", u["sv"])
	}
	denied := false
	for _, e := range a.audit(t) {
		if core.Str(e, "ev") == "auth.oidc.denied" && core.Str(e, "msg") == "group" {
			denied = true
		}
	}
	if !denied {
		t.Error("no auth.oidc.denied group in the audit log")
	}
}

func TestGroupsFromUserinfoCount(t *testing.T) {
	idp := newFakeIdP(t)
	idp.userinfoGroups = true
	a := newApp(t, idp, map[string]string{"OIDC_ALLOWED_GROUPS": "opengym"})
	if got := landed(t, a.roundTrip(t, "", nil)).Get("oidc"); got != "signed-in" {
		t.Fatalf("landed with %q", got)
	}
}

func TestTheRoleMapGivesAndTakesAdminAway(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, map[string]string{"OIDC_ROLE_MAP": "access=opengym, admin=ops"})
	idp.next = core.Obj{"sub": "boss", "name": "Boss", "groups": core.Arr{"opengym", "ops"}}
	a.roundTrip(t, "", nil)
	u := core.Records(a.db(t)["users"])[0]
	if u["admin"] != true || core.Str(u, "adminFrom") != "oidc" {
		t.Fatalf("not an admin from the claim: %v", u)
	}
	idp.next = core.Obj{"sub": "boss", "name": "Boss", "groups": core.Arr{"opengym"}}
	a.roundTrip(t, "", nil)
	u = core.Records(a.db(t)["users"])[0]
	if u["admin"] != nil || u["adminFrom"] != nil {
		t.Errorf("the claim gave it, the claim should take it: %v", u)
	}
}

func TestEmailLinkingIsNeverUnverifiedAndOffByDefault(t *testing.T) {
	existing := func() core.Arr {
		return core.Arr{core.Obj{"id": "u_ana", "name": "Ana", "email": "ana@example.com"}}
	}
	idp := newFakeIdP(t)
	dir := t.TempDir()
	writeDB(t, dir, existing())
	b := newAppAt(t, idp, dir, map[string]string{"OIDC_EMAIL_LINKING": "1"})
	idp.next = core.Obj{"sub": "evil", "name": "Ana", "email": "ana@example.com", "email_verified": false}
	if got := landed(t, b.roundTrip(t, "", nil)).Get("oidc-error"); got != "link-needed" {
		t.Errorf("unverified e-mail landed with %q", got)
	}
	if core.Truthy(core.Records(b.db(t)["users"])[0]["oidc"]) {
		t.Error("an unverified e-mail linked")
	}
	idp.next = core.Obj{"sub": "evil", "name": "Ana", "email": "ana@example.com", "email_verified": "true"}
	if got := landed(t, b.roundTrip(t, "", nil)).Get("oidc-error"); got != "link-needed" {
		t.Errorf("a string is not a verification, landed with %q", got)
	}
	idp.next = core.Obj{"sub": "good", "name": "Ana", "email": "Ana@Example.com", "email_verified": true}
	if got := landed(t, b.roundTrip(t, "", nil)).Get("oidc"); got != "signed-in" {
		t.Fatalf("verified e-mail landed with %q", got)
	}
	users := core.Records(b.db(t)["users"])
	if len(users) != 1 || core.Str(users[0], "id") != "u_ana" ||
		core.Str(core.Sub(users[0], "oidc"), "sub") != "good" {
		t.Errorf("linked to %v", users)
	}

	// Without OIDC_EMAIL_LINKING, even a verified address is not linked.
	idp3 := newFakeIdP(t)
	dir3 := t.TempDir()
	writeDB(t, dir3, existing())
	c := newAppAt(t, idp3, dir3, map[string]string{"OIDC_EMAIL_LINKING": ""})
	if got := landed(t, c.roundTrip(t, "", nil)).Get("oidc-error"); got != "link-needed" {
		t.Errorf("landed with %q", got)
	}
}

func TestInviteOnlyTurnsStrangersAwayUnlessTheGroupIsTheInvite(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, map[string]string{"INVITE_ONLY": "1"})
	if got := landed(t, a.roundTrip(t, "", nil)).Get("oidc-error"); got != "invite" {
		t.Errorf("landed with %q", got)
	}
	idp2 := newFakeIdP(t)
	b := newApp(t, idp2, map[string]string{"INVITE_ONLY": "1", "OIDC_ALLOWED_GROUPS": "opengym"})
	if got := landed(t, b.roundTrip(t, "", nil)).Get("oidc"); got != "signed-in" {
		t.Errorf("the group should be the invite, landed with %q", got)
	}
}

func TestPhoneAppGetsAOneTimeCodeThatNeedsItsVerifier(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, nil)
	verifier := b64(random(40))
	astate := b64(random(16))
	challenge := func() string { s := sha256.Sum256([]byte(verifier)); return b64(s[:]) }
	q := "?mode=app&return=" + url.QueryEscape("opengym://oidc") +
		"&challenge=" + challenge() + "&astate=" + url.QueryEscape(astate)

	for _, bad := range []string{"opengym://oidc/../x", "https://evil.example/cb", "opengym://oidcx", "evil://oidc"} {
		r := a.c.WithoutRedirects().Get("/api/oidc/start?mode=app&return=" + url.QueryEscape(bad) +
			"&challenge=" + challenge() + "&astate=" + url.QueryEscape(astate))
		if r.Status != 400 || r.Header.Get("Location") != "" {
			t.Errorf("%s answered %d %q", bad, r.Status, r.Header.Get("Location"))
		}
	}
	badApp := a.c.WithoutRedirects().Get("/api/oidc/start?mode=app&return=" + url.QueryEscape("opengym://oidc") + "&challenge=short&astate=x")
	if badApp.Status != 400 || !strings.Contains(badApp.Body, "bad app parameters") {
		t.Errorf("bad app parameters answered %d %s", badApp.Status, badApp.Body)
	}

	r := a.roundTrip(t, q, nil)
	if r == nil || r.Status != 302 {
		t.Fatalf("the app round trip answered %v", r)
	}
	if sessionCookie(r) != "" {
		t.Error("a browser cookie was set for the app")
	}
	back, err := url.Parse(r.Header.Get("Location"))
	if err != nil || back.Scheme+"://"+back.Host != "opengym://oidc" {
		t.Fatalf("went back to %q", r.Header.Get("Location"))
	}
	if back.Query().Get("astate") != astate {
		t.Errorf("astate = %q", back.Query().Get("astate"))
	}
	code := back.Query().Get("code")

	wrong := a.c.PostJSON("/api/oidc/app/redeem", core.Obj{"code": code, "verifier": b64(random(40))})
	if wrong.Status != 400 || !strings.Contains(wrong.Body, `"oidc-invalid"`) {
		t.Errorf("a wrong verifier answered %d %s", wrong.Status, wrong.Body)
	}
	// The wrong try burned the code: one go, like a pairing code.
	late := a.c.PostJSON("/api/oidc/app/redeem", core.Obj{"code": code, "verifier": verifier})
	if late.Status != 400 {
		t.Errorf("the burned code answered %d %s", late.Status, late.Body)
	}

	r2 := a.roundTrip(t, q, nil)
	back2, _ := url.Parse(r2.Header.Get("Location"))
	ok := a.c.PostJSON("/api/oidc/app/redeem", core.Obj{"code": back2.Query().Get("code"), "verifier": verifier})
	if ok.Status != 200 {
		t.Fatalf("redeem answered %d %s", ok.Status, ok.Body)
	}
	var body core.Obj
	if err := json.Unmarshal([]byte(ok.Body), &body); err != nil {
		t.Fatal(err)
	}
	if core.Str(body, "token") == "" || core.Str(core.Sub(body, "user"), "name") != "Ana" {
		t.Errorf("redeem body %v", body)
	}
	if s := core.SessionUser(core.Str(body, "token")); s == nil || s.Kind != "b" {
		t.Errorf("the redeemed token is not a phone session")
	}
}

func TestUnlinkIsNeverTheLastWayIn(t *testing.T) {
	idp := newFakeIdP(t)
	dir := t.TempDir()
	writeDB(t, dir, core.Arr{core.Obj{"id": "u_bo", "name": "Bo",
		"oidc": core.Obj{"iss": idp.issuer(), "sub": "bo-at-idp"}}})
	a := newAppAt(t, idp, dir, nil)
	res := as(a, "u_bo").PostJSON("/api/oidc/unlink", core.Obj{})
	if res.Status != 409 || !strings.Contains(res.Body, "last-way-in") {
		t.Fatalf("answered %d %s", res.Status, res.Body)
	}

	// With a password, it may go, with the same proof removing a passkey asks for.
	h, err := password.HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	dir2 := t.TempDir()
	writeDB(t, dir2, core.Arr{core.Obj{"id": "u_bo", "name": "Bo",
		"pw":   core.Obj{"h": h, "set": core.ISO(core.NowMs())},
		"oidc": core.Obj{"iss": idp.issuer(), "sub": "bo-at-idp"}}})
	b := newAppAt(t, idp, dir2, map[string]string{"PASSWORD_LOGIN": "1"})
	client := as(b, "u_bo")
	if r := client.PostJSON("/api/oidc/unlink", core.Obj{}); r.Status != 403 {
		t.Fatalf("no proof answered %d %s", r.Status, r.Body)
	}
	r := client.PostJSON("/api/oidc/unlink", core.Obj{"current": "correct horse battery"})
	if r.Status != 200 || !strings.Contains(r.Body, `"ok":true`) {
		t.Fatalf("with the password answered %d %s", r.Status, r.Body)
	}
	if core.Truthy(core.Records(b.db(t)["users"])[0]["oidc"]) {
		t.Error("oidc was not removed")
	}
}

// TestLinkFromSettingsTakesAOneTimeTicket is /api/oidc/link and start?mode=link&ticket=..., the
// route the Node test drives with a passkey (another unit): here the proof is the password.
func TestLinkFromSettingsTakesAOneTimeTicket(t *testing.T) {
	idp := newFakeIdP(t)
	a := newAppWithPassword(t, idp, "u_bo")
	bo := as(a, "u_bo")

	if r := bo.PostJSON("/api/oidc/link", core.Obj{}); r.Status != 403 {
		t.Fatalf("no proof answered %d %s", r.Status, r.Body)
	}
	ticket := linkTicket(t, bo)
	// The ticket in a browser signed in as somebody else (or nobody) is no good, and it is spent.
	stolen := a.c.NewBrowser().WithoutRedirects().Get("/api/oidc/start" + ticket)
	if got := landed(t, stolen).Get("oidc-error"); got != "link-expired" {
		t.Fatalf("a stolen ticket landed with %q", got)
	}
	ticket = linkTicket(t, bo)
	idp.next = core.Obj{"sub": "bo-at-idp", "name": "Bo"}
	r := a.roundTripAs(t, bo, ticket, nil)
	if got := landed(t, r).Get("oidc"); got != "linked" {
		t.Fatalf("the link landed with %q: %s", got, r.Header.Get("Location"))
	}
	if !strings.HasSuffix(r.Header.Get("Location"), "#/settings/account") {
		t.Errorf("the link went back to %q", r.Header.Get("Location"))
	}
	u := core.Records(a.db(t)["users"])[0]
	if core.Str(core.Sub(u, "oidc"), "sub") != "bo-at-idp" {
		t.Errorf("identity %v", u["oidc"])
	}
	// Signing in with the provider now finds Bo.
	again := a.roundTrip(t, "", nil)
	if s := core.SessionUser(strings.TrimPrefix(sessionCookie(again), "gymsid=")); s == nil || core.Str(s.User, "id") != "u_bo" {
		t.Errorf("the provider did not find Bo again (%q): %v", landed(t, again), s)
	}

	// Linked once, it cannot be linked again, and a signed-out browser is turned away.
	if r := bo.PostJSON("/api/oidc/link", core.Obj{"current": passwordFor}); r.Status != 409 ||
		!strings.Contains(r.Body, "already-linked") {
		t.Errorf("a second link answered %d %s", r.Status, r.Body)
	}
	if r := a.c.NewBrowser().PostJSON("/api/oidc/link", core.Obj{}); r.Status != 401 {
		t.Errorf("signed out answered %d", r.Status)
	}
}

const passwordFor = "correct horse battery"

// linkTicket asks for a link URL and returns its query string ("?mode=link&ticket=...").
func linkTicket(t *testing.T, c *laraveltest.Client) string {
	t.Helper()
	r := c.PostJSON("/api/oidc/link", core.Obj{"current": passwordFor})
	if r.Status != 200 {
		t.Fatalf("link answered %d %s", r.Status, r.Body)
	}
	u := core.Str(decodeBody(t, r.Body), "url")
	if !strings.HasPrefix(u, "/api/oidc/start?mode=link&ticket=") {
		t.Fatalf("link url %q", u)
	}
	return strings.TrimPrefix(u, "/api/oidc/start")
}

// newAppWithPassword builds the app on a profile that has a password, so proveOwner has a way in
// that is not a passkey (another unit).
func newAppWithPassword(t *testing.T, idp *fakeIdP, uid string) *app {
	t.Helper()
	h, err := password.HashPassword(passwordFor)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	writeDB(t, dir, core.Arr{core.Obj{"id": uid, "name": "Bo",
		"pw": core.Obj{"h": h, "set": core.ISO(core.NowMs())}}})
	return newAppAt(t, idp, dir, map[string]string{"PASSWORD_LOGIN": "1"})
}

func decodeBody(t *testing.T, raw string) core.Obj {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		t.Fatalf("body %q: %v", raw, err)
	}
	o, ok := v.(core.Obj)
	if !ok {
		t.Fatalf("body is not an object: %q", raw)
	}
	return o
}

// TestReauthConfirmsTheSamePerson: confirming it is you happens only for a linked profile, and the
// provider has to sign in the same person.
func TestReauthConfirmsTheSamePerson(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, nil)
	first := a.roundTrip(t, "", nil)
	if sessionCookie(first) == "" {
		t.Fatal("the first sign-in set no session")
	}
	re := a.roundTrip(t, "?mode=reauth", nil)
	if got := landed(t, re).Get("oidc"); got != "confirmed" {
		t.Fatalf("reauth landed with %q: %s", got, re.Header.Get("Location"))
	}
	if core.Str(idp.lastAuthorize, "prompt") != "login" {
		t.Errorf("the authorize prompt = %q, want login", core.Str(idp.lastAuthorize, "prompt"))
	}
	idp.next = core.Obj{"sub": "someone-else", "name": "Zed"}
	other := a.roundTrip(t, "?mode=reauth", nil)
	if got := landed(t, other).Get("oidc-error"); got != "wrong-account" {
		t.Errorf("another account landed with %q", got)
	}
}

// TestForgetDropsAPhoneCodeStillOnItsWay and the provider's "sign out there too" address are what
// the session unit calls: Forget after "sign out everywhere", LogoutURL for POST /api/logout.
func TestForgetAndTheProviderLogoutAddress(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, map[string]string{"OIDC_LOGOUT": "1"})
	verifier := b64(random(40))
	q := "?mode=app&return=" + url.QueryEscape("opengym://oidc") +
		"&challenge=" + s256(verifier) + "&astate=abcdefghijklmnop"
	r := a.roundTrip(t, q, nil)
	back, err := url.Parse(r.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	code := back.Query().Get("code")
	u := core.Records(a.db(t)["users"])[0]

	out := oidcroutes.LogoutURL(u)
	if out == "" {
		t.Fatal("no provider logout address with OIDC_LOGOUT on")
	}
	lu, err := url.Parse(out)
	if err != nil || lu.Scheme+"://"+lu.Host+lu.Path != idp.issuer()+"/logout" {
		t.Errorf("logout address %q", out)
	}
	if lu.Query().Get("client_id") != "opengym" || lu.Query().Get("post_logout_redirect_uri") != origin+"/" {
		t.Errorf("logout query %v", lu.Query())
	}

	// A code still on its way must not outlive "sign out everywhere".
	oidcroutes.Forget(core.Str(u, "id"))
	late := a.c.PostJSON("/api/oidc/app/redeem", core.Obj{"code": code, "verifier": verifier})
	if late.Status != 400 || !strings.Contains(late.Body, "oidc-invalid") {
		t.Errorf("a forgotten code answered %d %s", late.Status, late.Body)
	}
}

func TestLogoutAddressIsEmptyWithoutTheProvider(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, map[string]string{"OIDC_ISSUER": "", "OIDC_CLIENT_ID": ""})
	if out := oidcroutes.LogoutURL(core.Obj{"id": "u1", "oidc": core.Obj{"iss": "x", "sub": "y"}}); out != "" {
		t.Errorf("logout address %q with OIDC off", out)
	}
	oidcroutes.Forget("u1") // a no-op, and no panic
	_ = a
}

func TestOIDCOnlyRefusesSignUpsBeforeAnythingElse(t *testing.T) {
	idp := newFakeIdP(t)
	ran := false
	dummy := func(route *routing.Router) {
		core.Handle(route, "POST /api/register/options", func(*web.Request) *web.Response {
			ran = true
			return core.JSON(200, core.Obj{"ok": true})
		})
	}
	a := newApp(t, idp, map[string]string{"OIDC_ONLY": "1"}, dummy)
	r := a.c.PostJSON("/api/register/options", core.Obj{"name": "New"})
	if r.Status != 403 || !strings.Contains(r.Body, `"oidc-only"`) {
		t.Fatalf("answered %d %s", r.Status, r.Body)
	}
	if ran {
		t.Error("the sign-up handler ran")
	}
}

func TestAdminStatusAndCheck(t *testing.T) {
	idp := newFakeIdP(t)
	dir := t.TempDir()
	writeDB(t, dir, core.Arr{
		core.Obj{"id": "u_admin", "name": "Adam", "admin": true, "owner": true},
		core.Obj{"id": "u_marco", "name": "Marco"},
	})
	a := newAppAt(t, idp, dir, nil)
	admin := as(a, "u_admin")
	member := as(a, "u_marco")

	if r := member.Get("/api/admin/oidc"); r.Status != 403 {
		t.Errorf("a member answered %d", r.Status)
	}
	if r := a.c.Get("/api/admin/oidc"); r.Status != 401 {
		t.Errorf("signed out answered %d", r.Status)
	}
	check := admin.PostJSON("/api/admin/oidc/check", core.Obj{})
	if check.Status != 200 || !strings.Contains(check.Body, `"reachable":true`) {
		t.Fatalf("check answered %d %s", check.Status, check.Body)
	}
	body := check.Body
	if strings.Contains(body, "s3cret") || strings.Contains(body, "clientSecret") {
		t.Errorf("the client secret leaks: %s", body)
	}
	for _, want := range []string{`"enabled":true`, `"keys":1`, `"label":"VoidAuth"`, `"plainHttp":true`} {
		if !strings.Contains(body, want) {
			t.Errorf("status is missing %s: %s", want, body)
		}
	}
	found := false
	for _, e := range a.audit(t) {
		if core.Str(e, "ev") == "admin.oidc.check" && e["ok"] == true {
			found = true
		}
	}
	if !found {
		t.Error("no admin.oidc.check in the audit log")
	}
}

func TestTheCallbackIsRateLimitedPerAddress(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, nil)
	var last *webtest.Response
	for i := 0; i < 31; i++ {
		last = a.c.WithIP("203.0.113.9").WithoutRedirects().Get("/api/oidc/callback?state=x&code=y")
	}
	if got := landed(t, last).Get("oidc-error"); got != "throttled" {
		t.Errorf("the 31st callback landed with %q", got)
	}
	other := a.c.WithIP("203.0.113.10").WithoutRedirects().Get("/api/oidc/callback?state=x&code=y")
	if got := landed(t, other).Get("oidc-error"); got != "state" {
		t.Errorf("another address landed with %q", got)
	}
}

func TestWithoutOIDCEveryRouteIsA404(t *testing.T) {
	idp := newFakeIdP(t)
	a := newApp(t, idp, map[string]string{"OIDC_ISSUER": "", "OIDC_CLIENT_ID": ""})
	for _, p := range []string{"/api/oidc/start", "/api/oidc/callback"} {
		r := a.c.Get(p)
		if r.Status != 404 || !strings.Contains(r.Body, "not found") {
			t.Errorf("%s answered %d %s", p, r.Status, r.Body)
		}
	}
}

// newAppAt builds the app on a data directory the test already filled (db.json before boot).
func newAppAt(t *testing.T, idp *fakeIdP, dir string, env map[string]string, extra ...func(*routing.Router)) *app {
	t.Helper()
	base := map[string]string{
		"DATA_DIR":               dir,
		"ORIGIN":                 origin,
		"OIDC_ISSUER":            idp.issuer(),
		"OIDC_CLIENT_ID":         "opengym",
		"OIDC_CLIENT_SECRET":     "s3cret",
		"OIDC_LABEL":             "VoidAuth",
		"ALLOWED_PRIVATE_IPS":    "127.0.0.1",
		"INTEGRATIONS_ALLOW_LAN": "1",
	}
	for k, v := range env {
		base[k] = v
	}
	routes := append([]func(*routing.Router){oidcroutes.Routes}, extra...)
	c := tests.NewWith(t, base, routes...)
	return &app{c: c, dir: dir, idp: idp}
}
