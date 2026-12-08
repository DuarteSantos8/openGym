/* ChatGPT plan usage through Sign in with ChatGPT, for open-source apps (preview, behind
 * COACH_CHATGPT_PLAN=on).
 *
 * OpenAI documents this for open-source and locally hosted apps: the app registers a
 * "user-defined agent" during the sign-in (client_id=dynamic_agent_client, no secret, no partner
 * key), the person approves plan usage, and the access token then pays for Responses API requests
 * from their ChatGPT Plus or Pro plan. A paid or remotely hosted app needs OpenAI's approval
 * first, which is why this is off by default.
 *
 * The callback is a loopback address on the computer running the browser, never the server. So
 * the admin signs in in their own browser, lands on a page that does not load
 * (http://127.0.0.1:1455/auth/callback?code=…), and pastes that address back into openGym, which
 * finishes the exchange on the server. The PKCE verifier stays on the server.
 *
 * Pure functions plus an injected Fetch; the admin routes and the adapter use them.
 * Ported from api/coach/chatgpt-plan.js.
 */

package coachrun

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"app/core"
)

const (
	Issuer         = "https://auth.openai.com"
	AuthorizeURL   = "https://auth.openai.com/api/accounts/authorize"
	TokenURL       = "https://auth.openai.com/api/accounts/oauth/token"
	JWKSURL        = "https://auth.openai.com/.well-known/jwks.json"
	OIDCConfigURL  = "https://auth.openai.com/.well-known/openid-configuration"
	Resource       = "https://api.openai.com/v1"
	RedirectURI    = "http://127.0.0.1:1455/auth/callback"
	Scope          = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
	PlanScope      = "chatgpt.tokens.use.direct"
	AgentName      = "openGym"
	UsageURL       = "https://chatgpt.com/settings/usage"
	PendingTTLMs   = 15 * 60000
	RefreshEarlyMs = 5 * 60000
)

// On is the COACH_CHATGPT_PLAN switch.
func On() bool { return core.EnvOn("COACH_CHATGPT_PLAN") }

func b64(buf []byte) string { return base64.RawURLEncoding.EncodeToString(buf) }

// NewHostID is a host id the docs accept: urn:uuid:<v4>, made once per instance and kept.
func NewHostID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("urn:uuid:%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func randomB64(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b64(b)
}

// StartSignIn is startSignIn: the browser address for a sign-in, and the pending record that has
// to be kept to finish it. A saved `clientId` (an earlier registration of this instance)
// reauthorizes instead of registering again.
func StartSignIn(opts core.Obj) (string, core.Obj, error) {
	hostID := core.Str(opts, "hostId")
	if hostID == "" {
		return "", nil, errors.New("a host id is needed")
	}
	clientID := core.Str(opts, "clientId")
	idTokenHint := core.Str(opts, "idTokenHint")
	state := randomB64(24)
	nonce := randomB64(24)
	verifier := randomB64(48)
	sum := sha256.Sum256([]byte(verifier))
	q := url.Values{}
	if clientID == "" {
		q.Set("client_id", "dynamic_agent_client")
		q.Set("agent_name_hint", AgentName)
	} else {
		q.Set("client_id", clientID)
	}
	q.Set("ext_agent_host_id", hostID)
	if idTokenHint != "" {
		q.Set("id_token_hint", idTokenHint)
	}
	q.Set("response_type", "code")
	q.Set("redirect_uri", RedirectURI)
	q.Set("scope", Scope)
	q.Set("resource", Resource)
	q.Set("state", state)
	q.Set("nonce", nonce)
	q.Set("code_challenge_method", "S256")
	q.Set("code_challenge", b64(sum[:]))
	pending := core.Obj{
		"state": state, "nonce": nonce, "verifier": verifier,
		"clientId": nil, "hostId": hostID, "at": core.NowMs(),
	}
	if clientID != "" {
		pending["clientId"] = clientID
	}
	return AuthorizeURL + "?" + q.Encode(), pending, nil
}

// ParseCallback takes the address the browser ended on, pasted back: {ok, code, clientId} or
// {ok:false, error}. Takes the whole URL or just its query.
func ParseCallback(raw string, pending core.Obj, nowMs float64) core.Obj {
	if pending == nil || nowMs-core.Num(pending, "at") > PendingTTLMs {
		return core.Obj{"ok": false, "error": "this sign-in has expired; start it again"}
	}
	s := strings.TrimSpace(raw)
	var q url.Values
	if u, err := url.Parse(s); err == nil && u.Scheme != "" {
		q = u.Query()
	} else {
		if i := strings.Index(s, "?"); i >= 0 {
			s = s[i+1:]
		}
		q, _ = url.ParseQuery(s)
	}
	if q.Get("state") != core.Str(pending, "state") {
		return core.Obj{"ok": false, "error": "that address belongs to another sign-in; start again and paste the newest one"}
	}
	if e := q.Get("error"); e != "" {
		if e == "access_denied" {
			return core.Obj{"ok": false, "error": "ChatGPT plan use was not allowed"}
		}
		return core.Obj{"ok": false, "error": "ChatGPT said: " + firstRunes(e, 80)}
	}
	code := q.Get("code")
	if code == "" {
		return core.Obj{"ok": false, "error": "no code in that address"}
	}
	issued := q.Get("client_id")
	// A new registration hands back its client id; a reauthorization keeps the one it was
	// started with.
	started := core.Str(pending, "clientId")
	if started != "" && issued != "" && issued != started {
		return core.Obj{"ok": false, "error": "the sign-in came back for another registration"}
	}
	clientID := started
	if clientID == "" {
		clientID = issued
	}
	if clientID == "" || clientID == "dynamic_agent_client" {
		return core.Obj{"ok": false, "error": "the registration did not finish (no client id came back)"}
	}
	return core.Obj{"ok": true, "code": code, "clientId": clientID}
}

// postForm posts an x-www-form-urlencoded form the way fetch(url, init) would; data is nil when
// the answer was not JSON. A transport error is returned, as the JS rejects on one.
func postForm(fetch Fetch, dest string, fields [][2]string) (int, core.Obj, error) {
	form := url.Values{}
	for _, f := range fields {
		form.Set(f[0], f[1])
	}
	req, err := http.NewRequest("POST", dest, strings.NewReader(form.Encode()))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("content-type", "application/x-www-form-urlencoded")
	req.Header.Set("accept", "application/json")
	res, err := fetch(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	var data core.Obj
	if json.Unmarshal(body, &data) != nil {
		data = nil
	}
	return res.StatusCode, data, nil
}

// ExchangeCode is the code for tokens. {ok, tokens} or {ok:false, error}.
func ExchangeCode(fetch Fetch, pending core.Obj, code, clientID string) (core.Obj, error) {
	status, data, err := postForm(fetch, TokenURL, [][2]string{
		{"grant_type", "authorization_code"},
		{"client_id", clientID},
		{"code", code},
		{"code_verifier", core.Str(pending, "verifier")},
		{"redirect_uri", RedirectURI},
		{"resource", Resource},
	})
	if err != nil {
		return nil, err
	}
	if status != 200 || core.Str(data, "access_token") == "" {
		detail := ""
		if e := core.Str(data, "error"); e != "" {
			detail = " " + e
		}
		return core.Obj{"ok": false, "error": fmt.Sprintf("the token exchange failed (%d%s)", status, detail)}, nil
	}
	return core.Obj{"ok": true, "tokens": data}, nil
}

/* ---------- the ID token (RS256 against OpenAI's JWKS) ---------- */

// b64decode is Buffer.from(s, 'base64url'): padded or not.
func b64decode(s string) ([]byte, error) {
	if b, err := base64.RawURLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return base64.URLEncoding.DecodeString(s)
}

func tokenPart(s string) (core.Obj, bool) {
	raw, err := b64decode(s)
	if err != nil {
		return nil, false
	}
	var o core.Obj
	if json.Unmarshal(raw, &o) != nil || o == nil {
		return nil, false
	}
	return o, true
}

// VerifyIDToken checks the ID token against the key set: signature, issuer, audience, nonce,
// expiry. opts is {audience, nonce, now}; jwks is the parsed key set (nil when it could not be
// fetched). Returns {ok, claims} or {ok:false, error}.
func VerifyIDToken(idToken string, jwks core.Obj, opts core.Obj) core.Obj {
	bits := strings.Split(idToken, ".")
	if len(bits) != 3 {
		return core.Obj{"ok": false, "error": "the ID token is malformed"}
	}
	header, ok := tokenPart(bits[0])
	if !ok {
		return core.Obj{"ok": false, "error": "the ID token is malformed"}
	}
	claims, ok := tokenPart(bits[1])
	if !ok {
		return core.Obj{"ok": false, "error": "the ID token is malformed"}
	}
	if core.Str(header, "alg") != "RS256" {
		return core.Obj{"ok": false, "error": "unexpected ID token algorithm"}
	}
	var jwk core.Obj
	for _, k := range core.Records(jwks["keys"]) {
		if core.Str(k, "kid") == core.Str(header, "kid") && core.Str(k, "kty") == "RSA" {
			jwk = k
			break
		}
	}
	if jwk == nil {
		return core.Obj{"ok": false, "error": "the ID token was signed with an unknown key"}
	}
	good := false
	if key, err := jwkKey(jwk); err == nil {
		sig, err := b64decode(bits[2])
		if err == nil {
			sum := sha256.Sum256([]byte(bits[0] + "." + bits[1]))
			good = rsa.VerifyPKCS1v15(key, crypto.SHA256, sum[:], sig) == nil
		}
	}
	if !good {
		return core.Obj{"ok": false, "error": "the ID token signature does not verify"}
	}
	if core.Str(claims, "iss") != Issuer {
		return core.Obj{"ok": false, "error": "the ID token comes from another issuer"}
	}
	audience := core.Str(opts, "audience")
	found := false
	for _, a := range audienceOf(claims) {
		if a == audience {
			found = true
			break
		}
	}
	if !found {
		return core.Obj{"ok": false, "error": "the ID token is for another client"}
	}
	nowMs := optNow(opts)
	if exp := core.Num(claims, "exp"); exp == 0 || exp*1000 < nowMs-60000 {
		return core.Obj{"ok": false, "error": "the ID token has expired"}
	}
	if nonce := core.Str(opts, "nonce"); nonce != "" && core.Str(claims, "nonce") != nonce {
		return core.Obj{"ok": false, "error": "the ID token does not belong to this sign-in"}
	}
	return core.Obj{"ok": true, "claims": claims}
}

// jwkKey is crypto.createPublicKey({key: jwk, format: 'jwk'}) for an RSA key.
func jwkKey(jwk core.Obj) (*rsa.PublicKey, error) {
	n, err := b64decode(core.Str(jwk, "n"))
	if err != nil || len(n) == 0 {
		return nil, errors.New("bad jwk n")
	}
	e, err := b64decode(core.Str(jwk, "e"))
	if err != nil || len(e) == 0 {
		return nil, errors.New("bad jwk e")
	}
	exp := new(big.Int).SetBytes(e)
	if !exp.IsInt64() || exp.Int64() < 2 {
		return nil, errors.New("bad jwk e")
	}
	return &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(exp.Int64())}, nil
}

func audienceOf(claims core.Obj) []string {
	switch a := claims["aud"].(type) {
	case string:
		return []string{a}
	case core.Arr:
		out := make([]string, 0, len(a))
		for _, x := range a {
			if s, ok := x.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}

// PlanGranted says whether a token response granted plan usage (a valid ID token alone does not).
func PlanGranted(scope string) bool {
	for _, s := range strings.Fields(scope) {
		if s == PlanScope {
			return true
		}
	}
	return false
}

// CredentialOf is the credential openGym files, encrypted, as the Coach's instance credential.
func CredentialOf(tokens, opts core.Obj) core.Obj {
	claims := core.Sub(opts, "claims")
	cred := core.Obj{
		"token":    core.Str(tokens, "access_token"),
		"refresh":  jsOr(tokens["refresh_token"], nil),
		"idToken":  jsOr(tokens["id_token"], nil),
		"exp":      nil,
		"scope":    core.Str(tokens, "scope"),
		"clientId": jsOr(opts["clientId"], nil),
		"hostId":   jsOr(opts["hostId"], nil),
		"sub":      jsOr(claims["sub"], nil),
		"email":    jsOr(claims["email"], nil),
	}
	if secs := core.Num(tokens, "expires_in"); secs != 0 {
		cred["exp"] = optNow(opts) + secs*1000
	}
	return cred
}

// NeedsRefresh: the access token runs out within REFRESH_EARLY_MS.
func NeedsRefresh(cred core.Obj, nowMs float64) bool {
	if cred == nil {
		return false
	}
	if !core.Truthy(cred["refresh"]) || !core.Truthy(cred["exp"]) {
		return false
	}
	return core.Num(cred, "exp")-RefreshEarlyMs <= nowMs
}

// RefreshCredential renews the sign-in (rotating refresh token): {ok:true, cred} with the refreshed
// credential, or {ok:false, error, gone} when OpenAI refused. err is only a failed request.
func RefreshCredential(fetch Fetch, cred core.Obj, nowMs float64) (core.Obj, error) {
	status, data, err := postForm(fetch, TokenURL, [][2]string{
		{"grant_type", "refresh_token"},
		{"client_id", core.Str(cred, "clientId")},
		{"refresh_token", core.Str(cred, "refresh")},
		{"resource", Resource},
	})
	if err != nil {
		return nil, err
	}
	if status != 200 || core.Str(data, "access_token") == "" {
		code := core.Str(data, "error")
		gone := code == "invalid_grant"
		detail := ""
		if code != "" {
			detail = " " + code
		}
		if gone {
			detail += "; sign in again on the admin card"
		}
		return core.Obj{
			"ok":    false,
			"gone":  gone,
			"error": fmt.Sprintf("ChatGPT refused to renew the sign-in (%d%s)", status, detail),
		}, nil
	}
	fresh := core.Clone(cred)
	fresh["token"] = core.Str(data, "access_token")
	fresh["refresh"] = jsOr(data["refresh_token"], cred["refresh"])
	fresh["idToken"] = jsOr(data["id_token"], cred["idToken"])
	if secs := core.Num(data, "expires_in"); secs != 0 {
		fresh["exp"] = nowMs + secs*1000
	} else {
		fresh["exp"] = cred["exp"]
	}
	fresh["scope"] = jsOr(core.Str(data, "scope"), cred["scope"])
	return core.Obj{"ok": true, "cred": fresh}, nil
}

// RevokeCredential signs out: end the renewable session (RFC 7009 at OpenAI). True when OpenAI
// confirmed it.
func RevokeCredential(fetch Fetch, cred core.Obj) bool {
	if !core.Truthy(cred["refresh"]) {
		return false
	}
	status, _, err := postForm(fetch, Issuer+"/api/accounts/oauth/revoke", [][2]string{
		{"token", core.Str(cred, "refresh")},
		{"token_type_hint", "refresh_token"},
		{"client_id", core.Str(cred, "clientId")},
	})
	return err == nil && status == 200
}

/* ---------- the Responses API request (preview rules) ---------- */

// ResponsesBody is the request body plan usage takes: store false, stream true, the whole context
// in `input`, the rules in `instructions`, and none of the fields the preview refuses
// (max_output_tokens, temperature, metadata, ...).
func ResponsesBody(opts core.Obj) core.Obj {
	var text core.Obj
	if schema, ok := opts["schema"]; ok && core.Truthy(schema) {
		text = core.Obj{"format": core.Obj{
			"type": "json_schema", "name": "coach_answer", "schema": schema, "strict": false,
		}}
	} else {
		text = core.Obj{"format": core.Obj{"type": "json_object"}}
	}
	return core.Obj{
		"model":        core.Str(opts, "model"),
		"instructions": core.Str(opts, "instructions"),
		"store":        false,
		"stream":       true,
		"input":        core.Arr{core.Obj{"role": "user", "content": core.Str(opts, "prompt")}},
		"text":         text,
	}
}

var usageLimit = regexp.MustCompile(`subscription_sharing_usage_(limit_exceeded|unavailable)`)

// FoldResponses is the answer text of a Responses stream, or why there is none. `events` are
// {event, data}.
func FoldResponses(events core.Arr) core.Obj {
	text := ""
	done := false
	var failure any
	for _, e := range core.Records(events) {
		data := core.Sub(e, "data")
		typ := core.Str(data, "type")
		if typ == "" {
			typ = core.Str(e, "event")
		}
		switch typ {
		case "response.output_text.delta":
			if d, ok := data["delta"].(string); ok {
				text += d
			}
		case "response.completed":
			done = true
		case "response.failed", "error":
			response := core.Sub(data, "response")
			failure = jsOr(
				jsOr(core.Sub(response, "error")["code"], core.Sub(data, "error")["code"]),
				jsOr(data["code"], "failed"))
		case "response.incomplete":
			reason := jsOr(core.Sub(core.Sub(data, "response"), "incomplete_details")["reason"], "cut off")
			failure = "incomplete: " + core.Text(reason)
		}
	}
	if failure != nil {
		f := core.Text(failure)
		limit := usageLimit.MatchString(f)
		msg := "ChatGPT said: " + firstRunes(f, 120)
		if limit {
			msg = "your ChatGPT plan's usage limit was reached; see " + UsageURL
		}
		return core.Obj{"ok": false, "error": msg, "limit": limit}
	}
	if !done {
		return core.Obj{"ok": false, "error": "the answer stopped before ChatGPT finished it"}
	}
	return core.Obj{"ok": true, "text": text}
}

// jsOr is `a || b` for decoded JSON values.
func jsOr(a, b any) any {
	if core.Truthy(a) {
		return a
	}
	return b
}

// optNow is the options object's `now`, defaulting to this moment.
func optNow(opts core.Obj) float64 {
	if n, ok := opts["now"].(float64); ok {
		return n
	}
	return core.NowMs()
}

// firstRunes is `String(s).slice(0, n)`, on runes so a cut never lands inside one.
func firstRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
