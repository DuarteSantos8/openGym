package oauth

// The cases of api/test/oauth.test.js: registration, authorize, consent, the one-time code, the
// connector's refresh rotation and CIMD.

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"app/core"
	"app/tokens"
)

const claude = "https://claude.ai/api/mcp/auth_callback"

func q(m map[string]string) url.Values {
	v := url.Values{}
	for k, s := range m {
		v.Set(k, s)
	}
	return v
}

func pkce() (verifier, challenge string) {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	verifier = base64.RawURLEncoding.EncodeToString(b)
	sum := sha256.Sum256([]byte(verifier))
	return verifier, base64.RawURLEncoding.EncodeToString(sum[:])
}

func ptr(v float64) *float64 { return &v }

func sameJSON(a, b any) bool {
	x, err1 := core.Marshal(a)
	y, err2 := core.Marshal(b)
	return err1 == nil && err2 == nil && string(x) == string(y)
}

func owner() core.Obj { return core.Obj{"id": "u1", "sv": 0.0} }

func ownerOf(string) core.Obj { return owner() }

func TestMetadata(t *testing.T) {
	m := AuthServerMetadata("https://gym.example")
	if core.Str(m, "token_endpoint") != "https://gym.example/api/oauth/token" {
		t.Errorf("token endpoint %v", m["token_endpoint"])
	}
	if !sameJSON(m["code_challenge_methods_supported"], []string{"S256"}) {
		t.Errorf("PKCE: %v", m["code_challenge_methods_supported"])
	}
	if !sameJSON(m["token_endpoint_auth_methods_supported"], []string{"none"}) {
		t.Errorf("auth methods: %v", m["token_endpoint_auth_methods_supported"])
	}
	if !sameJSON(m["grant_types_supported"], []string{"authorization_code", "refresh_token"}) ||
		!contains(m["scopes_supported"].([]string), "offline_access") {
		t.Errorf("grants/scopes: %v", m)
	}
	if m["client_id_metadata_document_supported"] != true || m["authorization_response_iss_parameter_supported"] != true {
		t.Error("CIMD and iss are not advertised")
	}
	if core.Str(m, "revocation_endpoint") != "https://gym.example/api/oauth/revoke" {
		t.Errorf("revocation endpoint %v", m["revocation_endpoint"])
	}
	r := ProtectedResourceMetadata("https://gym.example", "")
	if !sameJSON(r["authorization_servers"], []string{"https://gym.example"}) || core.Str(r, "resource") != "https://gym.example/mcp" {
		t.Errorf("resource document: %v", r)
	}
	sub := AuthServerMetadata("https://gym.example/gym")
	if core.Str(sub, "revocation_endpoint") != "https://gym.example/gym/api/oauth/revoke" {
		t.Errorf("subpath revocation: %v", sub["revocation_endpoint"])
	}
	if got := ProtectedResourceMetadata("https://gym.example/gym", ""); core.Str(got, "resource") != "https://gym.example/gym/mcp" {
		t.Errorf("subpath resource: %v", got)
	}
}

func TestRegisterClient(t *testing.T) {
	db := core.Obj{}
	if r := RegisterClient(db, core.Obj{"redirect_uris": core.Arr{"http://evil.example/cb"}}, 0); r.Status != 400 {
		t.Errorf("plain http off loopback: %d", r.Status)
	}
	if r := RegisterClient(db, core.Obj{"redirect_uris": core.Arr{"https://x.example/cb#frag"}}, 0); r.Status != 400 {
		t.Errorf("fragment: %d", r.Status)
	}
	if r := RegisterClient(db, core.Obj{"redirect_uris": core.Arr{}}, 0); r.Status != 400 {
		t.Errorf("no redirects: %d", r.Status)
	}
	// Gemini registers six redirect addresses (#1297); more than ten is still refused.
	six := core.Arr{}
	for i := 0; i < 6; i++ {
		six = append(six, "https://gemini.example/cb"+string(rune('0'+i)))
	}
	if r := RegisterClient(db, core.Obj{"client_name": "Gemini", "redirect_uris": six}, 0); r.Status != 201 {
		t.Errorf("six redirects: %d", r.Status)
	}
	eleven := core.Arr{}
	for i := 0; i < 11; i++ {
		eleven = append(eleven, "https://x.example/cb"+string(rune('0'+i)))
	}
	if r := RegisterClient(db, core.Obj{"redirect_uris": eleven}, 0); r.Status != 400 {
		t.Errorf("eleven redirects: %d", r.Status)
	}
	ok := RegisterClient(db, core.Obj{"client_name": "Claude", "redirect_uris": core.Arr{claude, "http://localhost/callback"}}, 0)
	if ok.Status != 201 || !strings.HasPrefix(core.Str(ok.Body, "client_id"), "ogc_") {
		t.Errorf("registration: %+v", ok)
	}
	now := core.NowMs()
	for i := 0; i < ClientsMax+5; i++ {
		RegisterClient(db, core.Obj{"redirect_uris": core.Arr{claude}}, now+float64(i))
	}
	if n := len(core.List(db, "oauthClients")); n != ClientsMax {
		t.Errorf("%d clients, want %d", n, ClientsMax)
	}
}

func TestAuthorizeRefusals(t *testing.T) {
	db := core.Obj{}
	id := core.Str(RegisterClient(db, core.Obj{"client_name": "Claude", "redirect_uris": core.Arr{claude}}, 0).Body, "client_id")
	pending := Pending{}
	if s := StartAuthorize(db, q(map[string]string{"client_id": "nope", "redirect_uri": claude}), pending, 0, StartOptions{}); s.Redirect != "" {
		t.Error("an unknown client got a redirect")
	}
	if s := StartAuthorize(db, q(map[string]string{"client_id": id, "redirect_uri": "https://elsewhere.example/cb"}), pending, 0, StartOptions{}); s.Redirect != "" {
		t.Error("a foreign redirect got a redirect")
	}
	plain := StartAuthorize(db, q(map[string]string{"client_id": id, "redirect_uri": claude,
		"response_type": "code", "code_challenge": strings.Repeat("x", 43),
		"code_challenge_method": "plain", "state": "s"}), pending, 0, StartOptions{})
	if plain.Ok || !strings.Contains(plain.Redirect, "error=invalid_request") || !strings.Contains(plain.Redirect, "state=s") {
		t.Errorf("plain PKCE: %+v", plain)
	}
	if len(pending) != 0 {
		t.Error("a refused request was parked")
	}
}

func TestWholeFlow(t *testing.T) {
	db := core.Obj{}
	id := core.Str(RegisterClient(db, core.Obj{"client_name": "Claude", "redirect_uris": core.Arr{claude}}, 0).Body, "client_id")
	pending, codes := Pending{}, Codes{}
	v, c := pkce()
	a := StartAuthorize(db, q(map[string]string{"client_id": id, "redirect_uri": claude,
		"response_type": "code", "code_challenge": c, "code_challenge_method": "S256",
		"state": "st8", "scope": "workouts:view plans:apply junk"}), pending, 0, StartOptions{})
	if !a.Ok {
		t.Fatalf("authorize: %+v", a)
	}
	shown := DescribeRequest(pending, a.Request.ID, 0)
	if core.Str(shown, "client") != "Claude" || core.Str(shown, "redirectHost") != "claude.ai" {
		t.Errorf("consent page: %v", shown)
	}
	if !sameJSON(shown["scopes"], core.Obj{"workouts": "view", "plans": "apply", "bodyweight": "off", "measurements": "off", "notes": "off"}) {
		t.Errorf("scopes shown: %v", shown["scopes"])
	}
	made := ""
	ok, err := Approve(pending, codes, a.Request.ID, ApproveOptions{Scopes: core.Obj{"workouts": "view"}, Days: 90.0},
		func(name string, scopes core.Obj, days any) (Token, error) {
			made = name
			return Token{Value: "ogt_" + strings.Repeat("a", 43), Scopes: core.Obj{"workouts": "view"}, ExpiresIn: ptr(7776000)}, nil
		}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if made != "Claude (connector)" {
		t.Errorf("token name %q", made)
	}
	back, err := url.Parse(ok.Redirect)
	if err != nil {
		t.Fatal(err)
	}
	if back.Scheme+"://"+back.Host+back.Path != claude || back.Query().Get("state") != "st8" {
		t.Errorf("redirect %q", ok.Redirect)
	}
	code := back.Query().Get("code")
	again, _ := Approve(pending, codes, a.Request.ID, ApproveOptions{}, func(string, core.Obj, any) (Token, error) {
		t.Error("approved twice")
		return Token{}, nil
	}, 0)
	if again.Ok {
		t.Error("a request is approved once")
	}
	wrong := Exchange(codes, q(map[string]string{"grant_type": "authorization_code", "code": code,
		"code_verifier": pkceVerifier(), "client_id": id, "redirect_uri": claude}), db, 0)
	if wrong.Status != 400 || core.Str(wrong.Body, "error") != "invalid_grant" {
		t.Errorf("wrong verifier: %+v", wrong)
	}
	second := Exchange(codes, q(map[string]string{"grant_type": "authorization_code", "code": code,
		"code_verifier": v, "client_id": id, "redirect_uri": claude}), db, 0)
	if second.Status != 400 {
		t.Error("a code that was tried is gone, even after a wrong verifier")
	}
}

// pkceVerifier is a well-formed but wrong verifier.
func pkceVerifier() string { v, _ := pkce(); return v }

func TestExchangeGivesTheToken(t *testing.T) {
	db := core.Obj{}
	id := core.Str(RegisterClient(db, core.Obj{"redirect_uris": core.Arr{"http://127.0.0.1/callback"}}, 0).Body, "client_id")
	pending, codes := Pending{}, Codes{}
	v, c := pkce()
	a := StartAuthorize(db, q(map[string]string{"client_id": id, "redirect_uri": "http://127.0.0.1:54321/callback",
		"response_type": "code", "code_challenge": c, "code_challenge_method": "S256"}), pending, 0, StartOptions{})
	if !a.Ok {
		t.Fatal("a loopback redirect should match on any port")
	}
	ok, err := Approve(pending, codes, a.Request.ID, ApproveOptions{}, func(string, core.Obj, any) (Token, error) {
		return Token{Value: "ogt_tok", Scopes: core.Obj{"workouts": "view", "plans": "apply"}}, nil
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	back, _ := url.Parse(ok.Redirect)
	got := Exchange(codes, q(map[string]string{"grant_type": "authorization_code", "code": back.Query().Get("code"),
		"code_verifier": v, "redirect_uri": "http://127.0.0.1:54321/callback"}), db, 0)
	if !sameJSON(got.Body, core.Obj{"access_token": "ogt_tok", "token_type": "Bearer", "scope": "workouts:view plans:apply"}) || got.Status != 200 {
		t.Errorf("exchange: %+v", got)
	}
	if !core.Truthy(ClientOf(db, id)["used"]) {
		t.Error("the client's use was not recorded")
	}
	if e := Exchange(codes, q(map[string]string{"grant_type": "client_credentials"}), db, 0); core.Str(e.Body, "error") != "unsupported_grant_type" {
		t.Errorf("client_credentials: %+v", e)
	}
}

func TestDenyAndExpiry(t *testing.T) {
	db := core.Obj{}
	id := core.Str(RegisterClient(db, core.Obj{"redirect_uris": core.Arr{claude}}, 0).Body, "client_id")
	pending := Pending{}
	_, c := pkce()
	a := StartAuthorize(db, q(map[string]string{"client_id": id, "redirect_uri": claude, "response_type": "code",
		"code_challenge": c, "code_challenge_method": "S256", "state": "z"}), pending, 1000, StartOptions{})
	if d := Deny(pending, a.Request.ID); !strings.Contains(d.Redirect, "error=access_denied&state=z") {
		t.Errorf("deny: %+v", d)
	}
	b := StartAuthorize(db, q(map[string]string{"client_id": id, "redirect_uri": claude, "response_type": "code",
		"code_challenge": c, "code_challenge_method": "S256"}), pending, 1000, StartOptions{})
	late, _ := Approve(pending, Codes{}, b.Request.ID, ApproveOptions{}, func(string, core.Obj, any) (Token, error) {
		return Token{}, nil
	}, 1000+RequestTTLMs+1)
	if late.Ok {
		t.Error("an expired request was approved")
	}
}

/* ---------- sub-connect-146: what Claude's and ChatGPT's connector clients need ---------- */

func row() core.Obj {
	return core.Obj{"id": "t_1", "userId": "u1", "sv": 0.0, "h": strings.Repeat("x", 64), "hint": "abc",
		"name": "Claude (connector)", "scopes": core.Obj{"workouts": "view", "plans": "apply",
			"bodyweight": "off", "measurements": "off", "notes": "off"},
		"created": 1.0, "exp": nil, "used": nil}
}

type connection struct {
	db      core.Obj
	id      string
	back    *url.URL
	t       Result
	row     core.Obj
	request *Request
}

func connect(t *testing.T, scope string, now float64, days float64, grants core.Arr) connection {
	t.Helper()
	db := core.Obj{"apiTokens": core.Arr{}}
	body := core.Obj{"client_name": "Claude", "redirect_uris": core.Arr{claude}}
	if grants != nil {
		body["grant_types"] = grants
	}
	id := core.Str(RegisterClient(db, body, 0).Body, "client_id")
	pending, codes := Pending{}, Codes{}
	v, c := pkce()
	a := StartAuthorize(db, q(map[string]string{"client_id": id, "redirect_uri": claude, "response_type": "code",
		"code_challenge": c, "code_challenge_method": "S256", "state": "s", "scope": scope}),
		pending, now, StartOptions{Issuer: "https://gym.example", Resource: "https://gym.example/mcp"})
	r := row()
	if days != 0 {
		r["exp"] = now + days*86400000
	}
	var expiresIn *float64
	if days != 0 {
		expiresIn = ptr(days * 86400)
	}
	ok, err := Approve(pending, codes, a.Request.ID, ApproveOptions{}, func(name string, scopes core.Obj, _ any) (Token, error) {
		list, _ := db["apiTokens"].(core.Arr)
		db["apiTokens"] = append(list, r)
		return Token{Value: "ogt_" + strings.Repeat("a", 43), Scopes: core.Sub(r, "scopes"),
			ExpiresIn: expiresIn, Row: r}, nil
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	back, err := url.Parse(ok.Redirect)
	if err != nil {
		t.Fatal(err)
	}
	tok := Exchange(codes, q(map[string]string{"grant_type": "authorization_code",
		"code": back.Query().Get("code"), "code_verifier": v, "client_id": id, "redirect_uri": claude}), db, now)
	return connection{db: db, id: id, back: back, t: tok, row: r, request: a.Request}
}

func TestConnectorIdentifiesTheAssistant(t *testing.T) {
	c := connect(t, "workouts:view offline_access", 1000000, 0, nil)
	if c.back.Query().Get("iss") != "https://gym.example" {
		t.Errorf("iss: %v", c.back.Query().Get("iss"))
	}
	if c.request.Assistant != "claude" || core.Str(core.Sub(c.row, "connector"), "assistant") != "claude" ||
		core.Str(core.Sub(c.row, "connector"), "name") != "Claude" {
		t.Errorf("connector: %v", c.row["connector"])
	}
}

func TestRefreshTokenShapes(t *testing.T) {
	now := float64(1000000)
	a := connect(t, "workouts:view offline_access", now, 0, nil)
	if !strings.HasPrefix(core.Str(a.t.Body, "refresh_token"), "ogr_") {
		t.Errorf("no refresh token: %+v", a.t)
	}
	if a.t.Body["expires_in"] != float64(AccessTTLMs/1000) || a.row["aexp"] != now+AccessTTLMs {
		t.Errorf("access lifetime: %v %v", a.t.Body["expires_in"], a.row["aexp"])
	}
	b := connect(t, "workouts:view", now, 0, nil)
	if _, has := b.t.Body["refresh_token"]; has {
		t.Error("a refresh token was given without offline_access")
	}
	if _, has := b.row["aexp"]; has {
		t.Error("a day-long access token without a refresh token")
	}
	cc := connect(t, "workouts:view", now, 0, core.Arr{"authorization_code", "refresh_token"})
	if !strings.HasPrefix(core.Str(cc.t.Body, "refresh_token"), "ogr_") {
		t.Error("a client that registered the refresh grant gets one too")
	}
	// A connection that ends in a week never gets an access token past that week.
	d := connect(t, "workouts:view offline_access", now, 7, nil)
	if d.row["aexp"] != now+AccessTTLMs {
		t.Errorf("weekly connection aexp: %v", d.row["aexp"])
	}
}

func TestRefreshRotation(t *testing.T) {
	now := float64(1000000)
	c := connect(t, "workouts:view offline_access", now, 0, nil)
	oldHash := c.row["h"]
	first := c.t.Body["refresh_token"]
	r1 := Refresh(c.db, q(map[string]string{"grant_type": "refresh_token",
		"refresh_token": first.(string), "client_id": c.id}), ownerOf, now+1000)
	if r1.Status != 200 {
		t.Fatalf("refresh: %+v", r1)
	}
	if !strings.HasPrefix(core.Str(r1.Body, "access_token"), "ogt_") || c.row["h"] == oldHash {
		t.Error("the old access token still works")
	}
	if core.Str(r1.Body, "refresh_token") == first {
		t.Error("the refresh token did not rotate")
	}
	if core.Str(r1.Body, "scope") != "workouts:view plans:apply" {
		t.Errorf("scope %q", core.Str(r1.Body, "scope"))
	}
	// Another client cannot use it.
	if e := Refresh(c.db, q(map[string]string{"grant_type": "refresh_token",
		"refresh_token": core.Str(r1.Body, "refresh_token"), "client_id": "ogc_other"}), ownerOf, now+2000); core.Str(e.Body, "error") != "invalid_grant" {
		t.Errorf("another client: %+v", e)
	}
	// The old one again within the grace minute (a lost answer): a fresh pair, still one row.
	retry := Refresh(c.db, q(map[string]string{"grant_type": "refresh_token", "refresh_token": first.(string)}), ownerOf, now+5000)
	if retry.Status != 200 || len(core.List(c.db, "apiTokens")) != 1 {
		t.Errorf("grace retry: %+v (%d rows)", retry, len(core.List(c.db, "apiTokens")))
	}
	// The old one long after: somebody holds a copy, the connection ends.
	replay := Refresh(c.db, q(map[string]string{"grant_type": "refresh_token", "refresh_token": first.(string)}), ownerOf, now+RefreshGraceMs+10000)
	if replay.Status != 400 || !replay.Changed || len(core.List(c.db, "apiTokens")) != 0 {
		t.Errorf("replay: %+v (%d rows)", replay, len(core.List(c.db, "apiTokens")))
	}
}

func TestRefreshRefusals(t *testing.T) {
	now := float64(1000000)
	a := connect(t, "workouts:view offline_access", now, 7, nil)
	if e := Refresh(a.db, q(map[string]string{"grant_type": "refresh_token",
		"refresh_token": core.Str(a.t.Body, "refresh_token")}), ownerOf, now+8*86400000); core.Str(e.Body, "error") != "invalid_grant" {
		t.Errorf("ended connection: %+v", e)
	}
	b := connect(t, "workouts:view offline_access", now, 0, nil)
	if e := Refresh(b.db, q(map[string]string{"grant_type": "refresh_token",
		"refresh_token": core.Str(b.t.Body, "refresh_token")}), func(string) core.Obj {
		return core.Obj{"id": "u1", "sv": 1.0}
	}, now+1); e.Status != 400 {
		t.Errorf("signed out everywhere: %+v", e)
	}
	if e := Refresh(b.db, q(map[string]string{"grant_type": "refresh_token", "refresh_token": "ogr_nope"}), ownerOf, now); e.Status != 400 {
		t.Errorf("unknown refresh token: %+v", e)
	}
}

func TestResource(t *testing.T) {
	db := core.Obj{}
	id := core.Str(RegisterClient(db, core.Obj{"redirect_uris": core.Arr{claude}}, 0).Body, "client_id")
	_, c := pkce()
	base := map[string]string{"client_id": id, "redirect_uri": claude, "response_type": "code",
		"code_challenge": c, "code_challenge_method": "S256"}
	opts := StartOptions{Resource: "https://gym.example/mcp", Issuer: "https://gym.example"}
	withSlash := map[string]string{"resource": "https://gym.example/mcp/"}
	for k, v := range base {
		withSlash[k] = v
	}
	if s := StartAuthorize(db, q(withSlash), Pending{}, core.NowMs(), opts); !s.Ok {
		t.Errorf("a trailing slash on the resource was refused: %+v", s)
	}
	bad := map[string]string{"resource": "https://evil.example/mcp"}
	for k, v := range base {
		bad[k] = v
	}
	s := StartAuthorize(db, q(bad), Pending{}, core.NowMs(), opts)
	if !strings.Contains(s.Redirect, "error=invalid_target") || !strings.Contains(s.Redirect, "iss=https") {
		t.Errorf("invalid_target: %+v", s)
	}
}

func TestCimd(t *testing.T) {
	ClearCimdCache()
	urlID := "https://claude.ai/oauth/claude-code-client-metadata"
	if !IsCimdID(urlID) || IsCimdID("https://127.0.0.1/x") || IsCimdID("https://example.com") || IsCimdID("ogc_abc") {
		t.Error("isCimdId")
	}
	docs := map[string]core.Obj{
		urlID: {"client_id": urlID, "client_name": "Claude Code",
			"redirect_uris":              core.Arr{"http://localhost/callback", "http://127.0.0.1/callback"},
			"grant_types":                core.Arr{"authorization_code", "refresh_token"},
			"token_endpoint_auth_method": "none"},
		"https://bad.example/meta":    {"client_id": "https://other.example/meta", "redirect_uris": core.Arr{claude}},
		"https://secret.example/meta": {"client_id": "https://secret.example/meta", "redirect_uris": core.Arr{claude}, "token_endpoint_auth_method": "client_secret_basic"},
	}
	fetchDoc := func(u string) (core.Obj, error) {
		if d, ok := docs[u]; ok {
			return d, nil
		}
		return nil, errHTTP404
	}
	r := ResolveCimd(urlID, CimdOptions{FetchDoc: fetchDoc})
	if !r.Ok {
		t.Fatalf("CIMD: %+v", r)
	}
	for _, u := range []string{"https://bad.example/meta", "https://secret.example/meta", "https://gone.example/meta"} {
		if got := ResolveCimd(u, CimdOptions{FetchDoc: fetchDoc}); got.Ok {
			t.Errorf("%s was accepted", u)
		}
	}
	_, c := pkce()
	a := StartAuthorize(core.Obj{}, q(map[string]string{"client_id": urlID, "redirect_uri": "http://localhost:4567/callback",
		"response_type": "code", "code_challenge": c, "code_challenge_method": "S256"}), Pending{}, core.NowMs(),
		StartOptions{Client: r.Client})
	if !a.Ok || !a.Request.Refresh || a.Request.Assistant != "claude" {
		t.Errorf("authorize with CIMD: %+v", a)
	}
	shown := DescribeRequest(Pending{a.Request.ID: a.Request}, a.Request.ID, core.NowMs())
	if shown == nil || shown["loopback"] != true {
		t.Errorf("describe: %v", shown)
	}
}

var errHTTP404 = errors.New("HTTP 404")

func TestCimdPrefersAKeyButSupportsNone(t *testing.T) {
	ClearCimdCache()
	// ChatGPT's document, as served at this address in 2026-11.
	const chatgpt = "https://chatgpt.com/oauth/client.json"
	const redirect = "https://chatgpt.com/connector_platform_oauth_redirect"
	docs := map[string]core.Obj{
		chatgpt: {"client_id": chatgpt, "redirect_uris": core.Arr{redirect},
			"token_endpoint_auth_method":            "private_key_jwt",
			"token_endpoint_auth_methods_supported": core.Arr{"none", "private_key_jwt"},
			"grant_types":                           core.Arr{"authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"},
			"token_endpoint_auth_signing_alg":       "RS256",
			"jwks_uri":                              "https://chatgpt.com/oauth/jwks.json"},
		// Key only: still refused, there is nothing here that could check its assertion.
		"https://keyonly.example/meta": {"client_id": "https://keyonly.example/meta", "redirect_uris": core.Arr{redirect},
			"token_endpoint_auth_method": "private_key_jwt", "token_endpoint_auth_methods_supported": core.Arr{"private_key_jwt"}},
		"https://notalist.example/meta": {"client_id": "https://notalist.example/meta", "redirect_uris": core.Arr{redirect},
			"token_endpoint_auth_method": "private_key_jwt", "token_endpoint_auth_methods_supported": "none"},
	}
	fetchDoc := func(u string) (core.Obj, error) {
		if d, ok := docs[u]; ok {
			return d, nil
		}
		return nil, errHTTP404
	}
	r := ResolveCimd(chatgpt, CimdOptions{FetchDoc: fetchDoc})
	if !r.Ok {
		t.Fatalf("ChatGPT CIMD: %+v", r)
	}
	if !sameJSON(r.Client.Grants, []string{"authorization_code", "refresh_token"}) {
		t.Errorf("grants: %v", r.Client.Grants)
	}
	if ResolveCimd("https://keyonly.example/meta", CimdOptions{FetchDoc: fetchDoc}).Ok ||
		ResolveCimd("https://notalist.example/meta", CimdOptions{FetchDoc: fetchDoc}).Ok {
		t.Error("a key-only client was accepted")
	}
	_, c := pkce()
	a := StartAuthorize(core.Obj{}, q(map[string]string{"client_id": chatgpt, "redirect_uri": redirect,
		"response_type": "code", "code_challenge": c, "code_challenge_method": "S256"}), Pending{}, core.NowMs(),
		StartOptions{Client: r.Client})
	if !a.Ok || a.Request.Assistant != "chatgpt" {
		t.Errorf("authorize with ChatGPT: %+v", a)
	}
}

func TestAssistantOf(t *testing.T) {
	cases := []struct{ redirect, name, want string }{
		{"https://claude.com/api/mcp/auth_callback", "", "claude"},
		{"https://chatgpt.com/connector_platform_oauth_redirect", "", "chatgpt"},
		{"https://gemini.google.com/oauth/cb", "", "gemini"},
		{"http://127.0.0.1:3000/cb", "Claude Code", "claude"},
		{"https://notclaude.ai/cb", "", "other"},
	}
	for _, c := range cases {
		if got := AssistantOf(c.redirect, c.name); got != c.want {
			t.Errorf("%s: %q", c.redirect, got)
		}
	}
}

func TestBasicClientAndRegistrationGrants(t *testing.T) {
	if got := BasicClientId("Basic " + base64.StdEncoding.EncodeToString([]byte("ogc_abc:"))); got != "ogc_abc" {
		t.Errorf("basic: %q", got)
	}
	if got := BasicClientId("Bearer x"); got != "" {
		t.Errorf("not basic: %q", got)
	}
	r := RegisterClient(core.Obj{}, core.Obj{"redirect_uris": core.Arr{claude},
		"grant_types": core.Arr{"refresh_token", "implicit"}, "token_endpoint_auth_method": "client_secret_post"}, 0)
	if !sameJSON(r.Body["grant_types"], []string{"authorization_code", "refresh_token"}) {
		t.Errorf("grants: %v", r.Body["grant_types"])
	}
	if core.Str(r.Body, "token_endpoint_auth_method") != "none" {
		t.Error("a public client was told otherwise")
	}
}

func TestRevocable(t *testing.T) {
	c := connect(t, "workouts:view offline_access", 1000000, 0, nil)
	found := Revocable(c.db, core.Str(c.t.Body, "refresh_token"), nil)
	if found == nil || core.Str(found, "id") != "t_1" {
		t.Errorf("refresh token lookup: %v", found)
	}
	if Revocable(c.db, "ogt_x", func(string) core.Obj { return core.Obj{"id": "plain"} }) != nil {
		t.Error("a plain API token was revocable through the connector")
	}
	if Revocable(c.db, "ogt_x", func(string) core.Obj { return c.row }) == nil {
		t.Error("an access token's connector row was not found")
	}
}

// TestNodeFixture is the byte-compatibility proof: the db.json a Node-made connector sign-in
// wrote (testdata/make-fixture.mjs) opens here, its stored hashes match Go's, and its refresh
// token rotates. Connected MCP clients keep working after the swap.
func TestNodeFixture(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "node-connector.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture core.Obj
	if err := core.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	db := core.Sub(fixture, "db")
	now := core.Num(fixture, "now")
	refresh := core.Str(fixture, "refresh_token")
	access := core.Str(fixture, "access_token")
	clientID := core.Str(fixture, "client_id")
	if rsha(refresh) != core.Str(core.Sub(core.Records(db["apiTokens"])[0], "connector"), "rh") {
		t.Fatal("the refresh-token hash does not match api/oauth.js")
	}
	if row := Revocable(db, refresh, nil); row == nil {
		t.Fatal("the Node refresh token is not revocable")
	}
	if row := Revocable(db, access, func(v string) core.Obj { return tokens.FindToken(db, v, ownerOf, now) }); row == nil {
		t.Fatal("the Node access token is not found by tokens.FindToken")
	}
	// The registered client row works as it was stored.
	client := ClientOf(db, clientID)
	if client == nil || !sameJSON(client["redirects"], []string{claude}) || !sameJSON(client["grants"], []string{"authorization_code", "refresh_token"}) {
		t.Fatalf("the Node client row: %v", client)
	}
	_, challenge := pkce()
	start := StartAuthorize(db, q(map[string]string{"client_id": clientID, "redirect_uri": claude,
		"response_type": "code", "code_challenge": challenge, "code_challenge_method": "S256"}),
		Pending{}, now, StartOptions{Issuer: "https://gym.example", Resource: "https://gym.example/mcp"})
	if !start.Ok || !start.Request.Refresh {
		t.Fatalf("authorize with the Node client: %+v", start)
	}
	got := Refresh(db, q(map[string]string{"grant_type": "refresh_token", "refresh_token": refresh,
		"client_id": clientID}), ownerOf, now+1000)
	if got.Status != 200 || !strings.HasPrefix(core.Str(got.Body, "refresh_token"), "ogr_") {
		t.Fatalf("refresh of the Node connection: %+v", got)
	}
	// And the new pair works the same way.
	if again := Refresh(db, q(map[string]string{"grant_type": "refresh_token",
		"refresh_token": core.Str(got.Body, "refresh_token")}), ownerOf, now+2000); again.Status != 200 {
		t.Fatalf("second refresh: %+v", again)
	}
}

func TestScopesFrom(t *testing.T) {
	got := ScopesFrom("workouts:apply workouts:view plans:view junk notes:apply")
	want := core.Obj{"workouts": "apply", "plans": "view", "bodyweight": "off", "measurements": "off", "notes": "view"}
	if !sameJSON(got, want) {
		t.Errorf("scopes: %v", got)
	}
	if s := ScopeString(got); s != "workouts:apply plans:view notes:view" {
		t.Errorf("scope string: %q", s)
	}
	if !RedirectOk("https://x.example/cb") || !RedirectOk("http://[::1]:8080/cb") || RedirectOk("http://[::1]/cb#x") {
		t.Error("redirectOk")
	}
}
