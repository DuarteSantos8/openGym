// Package oauth ports api/oauth.js: the OAuth 2.1 authorization server for the MCP connector
// (coach-146, made to the letter of Claude's and ChatGPT's connector requirements).
//
// Claude and ChatGPT add a custom connector by URL and then sign in with OAuth; neither lets a
// person paste a header on most plans. So openGym is its own small authorization server, and what
// it issues is nothing new: the same scoped `ogt_` token Settings → API tokens makes, created only
// when the signed-in person approves it on a consent screen, listed and revocable with the others.
//
//	discovery   /.well-known/oauth-authorization-server (RFC 8414, also under the OpenID name and
//	            BASE_PATH's path-inserted address) and the protected resource document the mcp
//	            container's 401 points at (RFC 9728)
//	register    Dynamic Client Registration (RFC 7591): a public client, redirect URIs https or
//	            loopback only, a few hundred at most
//	CIMD        or no registration at all: a client_id that is an https URL is the client's own
//	            metadata document (MCP 2025-11-25, Claude and ChatGPT prefer it), fetched once an
//	            hour from the public internet only
//	authorize   checks the client, the redirect URI (exact match, loopback on any port), the PKCE
//	            S256 challenge and the resource, parks the request for ten minutes, and sends the
//	            browser to the app's consent page
//	approve     the session route the consent page calls: makes the token, returns the redirect
//	            (with `iss`, RFC 9207, which ChatGPT checks)
//	token       a one-time code, ten minutes, bound to client, redirect URI and challenge, for the
//	            token. A client that asked for `offline_access` (Claude does when it is listed) or
//	            registered the refresh_token grant gets a refresh token: then the access token
//	            lives a day, and each refresh rotates both (OAuth 2.1 for public clients). A
//	            refresh token used twice ends the connection. The connection itself still ends
//	            when the person chose on the consent screen.
//	revoke      RFC 7009: an assistant that disconnects can end its token.
//
// Pure functions over a db and two in-memory maps; a later unit mounts the routes.
package oauth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"app/core"
	"app/tokens"
)

// ClientsMax is how many registered clients are kept.
const (
	ClientsMax     = 300
	RequestTTLMs   = 10 * 60000
	CodeTTLMs      = 10 * 60000
	AccessTTLMs    = 24 * 3600000
	RefreshGraceMs = 60000
	RedirectsMax   = 10
)

const (
	clientIdleMs  = 90 * 86400000
	refreshPrefix = "ogr_"
)

// Scopes are the scope words for the connector, one per category and level: "workouts:view",
// "plans:apply".
var Scopes = func() []string {
	out := []string{}
	for _, c := range tokens.TokenCategories {
		out = append(out, c.ID+":view")
		if c.Max == "apply" {
			out = append(out, c.ID+":apply")
		}
	}
	return out
}()

// DefaultScope is what the 401 asks for when the assistant asks for nothing: enough to read the
// training and plan it.
const DefaultScope = "workouts:view plans:apply bodyweight:view"

func rnd(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func b64sha(v string) string {
	sum := sha256.Sum256([]byte(v))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// rsha is the stored digest of a refresh token, byte for byte what api/oauth.js writes.
func rsha(v string) string {
	sum := sha256.Sum256([]byte("opengym-refresh:" + v))
	return hex.EncodeToString(sum[:])
}

// ScopesFrom is a scope string as a token scope map (unknown words ignored, the highest level per
// category).
func ScopesFrom(str string) core.Obj {
	out := core.Obj{}
	for _, w := range strings.Fields(str) {
		cat, lv, hasColon := strings.Cut(w, ":")
		if !hasColon || !isCategory(cat) || tokensRank(lv) < 0 {
			continue
		}
		if tokensRank(lv) > tokensRank(core.Str(out, cat)) {
			out[cat] = lv
		}
	}
	return tokens.CleanTokenScopes(out)
}

func isCategory(id string) bool {
	for _, c := range tokens.TokenCategories {
		if c.ID == id {
			return true
		}
	}
	return false
}

// tokensRank is TOKEN_LEVELS.indexOf, -1 when unknown.
func tokensRank(lv string) int {
	for i, l := range tokens.TokenLevels {
		if l == lv {
			return i
		}
	}
	return -1
}

// ScopeString is a scope map as the space separated words the token endpoint answers with.
func ScopeString(scopes core.Obj) string {
	words := []string{}
	for _, id := range tokens.TokenCategoryIDs {
		if v := core.Str(scopes, id); v != "" && v != "off" {
			words = append(words, id+":"+v)
		}
	}
	return strings.Join(words, " ")
}

// AuthServerMetadata is the RFC 8414 discovery document.
func AuthServerMetadata(issuer string) core.Obj {
	return core.Obj{
		"issuer":                                     issuer,
		"authorization_endpoint":                     issuer + "/api/oauth/authorize",
		"token_endpoint":                             issuer + "/api/oauth/token",
		"registration_endpoint":                      issuer + "/api/oauth/register",
		"revocation_endpoint":                        issuer + "/api/oauth/revoke",
		"response_types_supported":                   []string{"code"},
		"grant_types_supported":                      []string{"authorization_code", "refresh_token"},
		"code_challenge_methods_supported":           []string{"S256"},
		"token_endpoint_auth_methods_supported":      []string{"none"},
		"revocation_endpoint_auth_methods_supported": []string{"none"},
		// Listed so Claude adds it and gets a refresh token (its connector docs).
		"scopes_supported":                               append(append([]string{}, Scopes...), "offline_access"),
		"client_id_metadata_document_supported":          true,
		"authorization_response_iss_parameter_supported": true,
		"service_documentation":                          "https://github.com/DuarteSantos8/openGym/blob/main/docs/MCP_REMOTE.md",
	}
}

// ProtectedResourceMetadata is the RFC 9728 document `issuer` serves for the MCP address; mcpPath
// "" is "/mcp".
func ProtectedResourceMetadata(issuer, mcpPath string) core.Obj {
	if mcpPath == "" {
		mcpPath = "/mcp"
	}
	return core.Obj{
		"resource":                 issuer + mcpPath,
		"authorization_servers":    []string{issuer},
		"scopes_supported":         Scopes,
		"bearer_methods_supported": []string{"header"},
		"resource_name":            "openGym",
		"resource_documentation":   "https://github.com/DuarteSantos8/openGym/blob/main/docs/MCP_REMOTE.md",
	}
}

// loopback is a hostname a plain-http redirect may use (Claude Code, RFC 8252).
func loopback(host string) bool {
	switch strings.ToLower(host) {
	case "localhost", "127.0.0.1", "::1":
		return true
	}
	return false
}

// RedirectOk is a redirect URI a client may register: https anywhere, or http on the loopback,
// never with a fragment or credentials.
func RedirectOk(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return false
	}
	if u.Fragment != "" || utf16Len(raw) > 500 {
		return false
	}
	if u.User != nil {
		if _, hasPw := u.User.Password(); hasPw || u.User.Username() != "" {
			return false
		}
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		return true
	case "http":
		return loopback(u.Hostname())
	}
	return false
}

// sameRedirect is RFC 8252 7.3: a loopback redirect matches whatever port it comes back on
// (localhost too since Claude Code declares both); everything else exactly.
func sameRedirect(registered, asked string) bool {
	if registered == asked {
		return true
	}
	a, err1 := url.Parse(registered)
	b, err2 := url.Parse(asked)
	if err1 != nil || err2 != nil {
		return false
	}
	return strings.EqualFold(a.Scheme, "http") && loopback(a.Hostname()) &&
		strings.EqualFold(a.Hostname(), b.Hostname()) && a.EscapedPath() == b.EscapedPath() &&
		a.RawQuery == b.RawQuery && strings.EqualFold(b.Scheme, "http")
}

var (
	claudeRe  = regexp.MustCompile(`(?i)claude`)
	chatgptRe = regexp.MustCompile(`(?i)chatgpt|codex|openai`)
	geminiRe  = regexp.MustCompile(`(?i)gemini`)
)

// AssistantOf is which assistant a client is, from where it sends people back (or its CIMD
// address): the Settings screen says "Connected via Claude".
func AssistantOf(redirect, name string) string {
	host := ""
	if u, err := url.Parse(redirect); err == nil {
		host = strings.ToLower(u.Hostname())
	}
	under := func(d string) bool { return host == d || strings.HasSuffix(host, "."+d) }
	if under("claude.ai") || under("claude.com") || under("anthropic.com") {
		return "claude"
	}
	if under("chatgpt.com") || under("openai.com") {
		return "chatgpt"
	}
	if under("gemini.google.com") || under("google.com") || under("googleusercontent.com") {
		return "gemini"
	}
	// A loopback client says who it is only by name: Claude Code, Codex, Gemini CLI.
	if loopback(host) {
		if claudeRe.MatchString(name) {
			return "claude"
		}
		if chatgptRe.MatchString(name) {
			return "chatgpt"
		}
		if geminiRe.MatchString(name) {
			return "gemini"
		}
	}
	return "other"
}

var grants = []string{"authorization_code", "refresh_token"}

var cleanNameJunk = regexp.MustCompile("[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]")

func cleanName(v, fallback string) string {
	name := clip(strings.TrimSpace(cleanNameJunk.ReplaceAllString(v, "")), 60)
	if name == "" {
		return fallback
	}
	return name
}

func clip(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// utf16Len is the JS String#length, so a 500 limit counts what Node counts.
var utf16Len = core.JSLen

// Result is registerClient's { status, body }.
type Result struct {
	Status int
	Body   core.Obj
}

// RegisterClient is RFC 7591 registration. It changes db in place; the caller saves.
func RegisterClient(db core.Obj, body core.Obj, now float64) Result {
	if now == 0 {
		now = core.NowMs()
	}
	uris := stringList(body["redirect_uris"])
	// Up to 10, as for a client metadata document below: Gemini registers six (#1297).
	allOk := true
	for _, u := range uris {
		if !RedirectOk(u) {
			allOk = false
		}
	}
	if len(uris) == 0 || len(uris) > RedirectsMax || !allOk {
		return Result{Status: 400, Body: core.Obj{"error": "invalid_redirect_uri",
			"error_description": fmt.Sprintf("redirect_uris: 1-%d https addresses (or http on localhost)", RedirectsMax)}}
	}
	name := cleanName(core.Str(body, "client_name"), "MCP client")
	grantList := core.Arr{"authorization_code"}
	if list, ok := body["grant_types"].(core.Arr); ok {
		grantList = filterGrants(list)
	}
	if !contains(strList(grantList), "authorization_code") {
		grantList = append(core.Arr{"authorization_code"}, grantList...)
	}
	var clients core.Arr
	if list, ok := db["oauthClients"].(core.Arr); ok {
		clients = list
	}
	kept := core.Arr{}
	for _, c := range core.Records(clients) {
		if c != nil && now-usedOrCreated(c) < clientIdleMs {
			kept = append(kept, c)
		}
	}
	clients = kept
	if len(clients) >= ClientsMax {
		oldest := 0
		for i, c := range core.Records(clients) {
			if usedOrCreated(c) < usedOrCreated(core.Records(clients)[oldest]) {
				oldest = i
			}
		}
		clients = append(clients[:oldest:oldest], clients[oldest+1:]...)
	}
	uriArr := make(core.Arr, len(uris))
	for i, u := range uris {
		uriArr[i] = u
	}
	client := core.Obj{"id": "ogc_" + rnd(18), "name": name, "redirects": uriArr,
		"grants": grantList, "created": now, "used": nil}
	db["oauthClients"] = append(clients, client)
	// A client that asked for a secret gets told it is public (RFC 7591 3.2.1: the server's answer
	// is what counts). Claude and ChatGPT register as public clients anyway.
	return Result{Status: 201, Body: core.Obj{
		"client_id":                  client["id"],
		"client_id_issued_at":        math.Floor(now / 1000),
		"client_name":                name,
		"redirect_uris":              uriArr,
		"token_endpoint_auth_method": "none",
		"grant_types":                grantList,
		"response_types":             []string{"code"},
	}}
}

// ClientOf is the registered client with this id, or nil.
func ClientOf(db core.Obj, id string) core.Obj {
	for _, c := range core.Records(db["oauthClients"]) {
		if core.Str(c, "id") == id {
			return c
		}
	}
	return nil
}

func stringList(v any) []string {
	out := []string{}
	if list, ok := v.(core.Arr); ok {
		for _, u := range list {
			if s, ok := u.(string); ok {
				out = append(out, s)
			}
		}
	}
	return out
}

func strList(list core.Arr) []string {
	out := make([]string, 0, len(list))
	for _, v := range list {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// filterGrants keeps the grants this server offers, in its own order.
func filterGrants(list core.Arr) core.Arr {
	out := core.Arr{}
	for _, g := range grants {
		for _, v := range list {
			if v == g {
				out = append(out, g)
				break
			}
		}
	}
	return out
}

func contains(list []string, want string) bool {
	for _, v := range list {
		if v == want {
			return true
		}
	}
	return false
}

// usedOrCreated is `(c.used || c.created)`.
func usedOrCreated(c core.Obj) float64 {
	if core.Truthy(c["used"]) {
		return core.Num(c, "used")
	}
	return core.Num(c, "created")
}

/* ---------- Client ID Metadata Documents ---------- */

var (
	ipv4Re      = regexp.MustCompile(`^\d+\.\d+\.\d+\.\d+$`)
	localhostRe = regexp.MustCompile(`(?i)(^|\.)localhost$`)
)

// IsCimdID is whether a client_id is a metadata document address: https, a path, a host name (no
// literal address).
func IsCimdID(id string) bool {
	if id == "" || utf16Len(id) > 500 || !strings.HasPrefix(id, "https://") {
		return false
	}
	u, err := url.Parse(id)
	if err != nil || strings.ToLower(u.Scheme) != "https" {
		return false
	}
	host := u.Hostname()
	userOK := true
	if u.User != nil {
		_, hasPw := u.User.Password()
		userOK = !hasPw && u.User.Username() == ""
	}
	return len(u.Path) > 1 && u.Fragment == "" && userOK &&
		!strings.HasPrefix(host, "[") && !ipv4Re.MatchString(host) && !localhostRe.MatchString(host)
}

// Client is what startAuthorize needs from a registered or a CIMD client.
type Client struct {
	ID        string
	Name      string
	Redirects []string
	Grants    []string
	CIMD      bool
}

func clientFromRow(row core.Obj) *Client {
	c := &Client{ID: core.Str(row, "id"), Name: core.Str(row, "name")}
	c.Redirects = stringList(row["redirects"])
	c.Grants = strList(core.List(row, "grants"))
	return c
}

// CimdResult is a checked metadata document: Ok with a Client, or an Error.
type CimdResult struct {
	Ok     bool
	Error  string
	Client *Client
}

// CimdClient checks a fetched document.
func CimdClient(id string, doc core.Obj) CimdResult {
	if doc == nil || core.Str(doc, "client_id") != id {
		return CimdResult{Error: "the client metadata document does not name itself as its client_id"}
	}
	uris := stringList(doc["redirect_uris"])
	allOk := true
	for _, u := range uris {
		if !RedirectOk(u) {
			allOk = false
		}
	}
	if len(uris) == 0 || len(uris) > RedirectsMax || !allOk {
		return CimdResult{Error: "the client metadata document lists no usable redirect_uris"}
	}
	// A document may name a stronger method as the one it prefers and still list `none` among
	// those it supports: ChatGPT's says private_key_jwt and lists both (#1251). This server offers
	// `none` only (AuthServerMetadata), so such a client signs in as a public one, with PKCE.
	method := core.Str(doc, "token_endpoint_auth_method")
	if method == "" {
		method = "none"
	}
	supported := stringList(doc["token_endpoint_auth_methods_supported"])
	if method != "none" && !contains(supported, "none") {
		return CimdResult{Error: "only public clients (token_endpoint_auth_method none) are supported"}
	}
	grantList := core.Arr{"authorization_code"}
	if list, ok := doc["grant_types"].(core.Arr); ok {
		grantList = filterGrants(list)
	}
	name := cleanName(core.Str(doc, "client_name"), "")
	if name == "" {
		if u, err := url.Parse(id); err == nil {
			name = u.Hostname()
		} else {
			name = "MCP client"
		}
	}
	return CimdResult{Ok: true, Client: &Client{ID: id, Name: name, Redirects: uris,
		Grants: strList(grantList), CIMD: true}}
}

/* The resolved documents live for an hour, keyed by client_id. */

const cimdTTLMs = 3600000

type cimdEntry struct {
	r  CimdResult
	at float64
}

var cimdCache = map[string]cimdEntry{}

// CimdOptions carries what resolveCimd needs. FetchDoc is the test hook (the parsed JSON); Client
// is the outbound client for the default fetch: pass netguard.NewOutboundClient(5s, false), as
// server.js passes outboundLookup(). With neither, the fetch fails rather than going out unguarded.
// Now is Date.now() in milliseconds.
type CimdOptions struct {
	FetchDoc func(url string) (core.Obj, error)
	Client   *http.Client
	Now      float64
}

// ResolveCimd is the client a CIMD client_id stands for. Call it with core.Mu released, like the
// provider methods: the default fetch goes out over https, five seconds, 5 KB, no redirects.
func ResolveCimd(id string, opts CimdOptions) CimdResult {
	if !IsCimdID(id) {
		return CimdResult{Error: "not a client metadata document address"}
	}
	now := opts.Now
	if now == 0 {
		now = core.NowMs()
	}
	var hit cimdEntry
	found := false
	core.Locked(func() { hit, found = cimdCache[id] })
	if found && now-hit.at < cimdTTLMs {
		return hit.r
	}
	var doc core.Obj
	var err error
	if opts.FetchDoc != nil {
		doc, err = opts.FetchDoc(id)
	} else {
		doc, err = getJSON(id, opts.Client)
	}
	if err != nil {
		return CimdResult{Error: "the client metadata document could not be fetched: " + err.Error()}
	}
	r := CimdClient(id, doc)
	core.Locked(func() {
		if len(cimdCache) > 200 {
			dropOldest(cimdCache, func(e cimdEntry) float64 { return e.at })
		}
		cimdCache[id] = cimdEntry{r: r, at: now}
	})
	return r
}

// ClearCimdCache forgets the fetched documents (the tests' _clearCimdCache).
func ClearCimdCache() {
	core.Locked(func() { cimdCache = map[string]cimdEntry{} })
}

// dropOldest removes the entry that was inserted (or stamped) first.
func dropOldest[V any](m map[string]V, at func(V) float64) {
	oldest := ""
	first := true
	for k, v := range m {
		if first || at(v) < at(m[oldest]) {
			oldest, first = k, false
		}
	}
	if !first {
		delete(m, oldest)
	}
}

// errNoClient is the fetch failure when no outbound client was handed in.
var errNoClient = errors.New("no outbound client")

// getJSON is https.get with a 5 s timeout, a 5 KB cap and no redirects.
func getJSON(raw string, client *http.Client) (core.Obj, error) {
	if client == nil {
		return nil, errNoClient
	}
	c := *client
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "openGym")
	res, err := c.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, errors.New("timed out")
		}
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, errors.New("HTTP " + strconv.Itoa(res.StatusCode))
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 5121))
	if err != nil {
		return nil, err
	}
	if len(body) > 5120 {
		return nil, errors.New("larger than 5 KB")
	}
	var v any
	if err := json.Unmarshal(body, &v); err != nil {
		return nil, errors.New("not JSON")
	}
	doc, _ := v.(core.Obj)
	if doc == nil {
		return nil, errors.New("not JSON")
	}
	return doc, nil
}

// ResourceOk is whether a `resource` names this server's MCP endpoint (RFC 8707). Absent is fine.
func ResourceOk(asked, expected string) bool {
	if asked == "" || expected == "" {
		return true
	}
	norm := func(s string) string { return strings.ToLower(strings.TrimRight(s, "/")) }
	return norm(asked) == norm(expected)
}

/* ---------- authorize, consent ---------- */

// Request is a parked sign-in, what the consent page shows and approve turns into a code.
type Request struct {
	ID         string
	ClientId   string
	ClientName string
	Redirect   string
	Challenge  string
	State      string // "" when the query had none
	Scopes     core.Obj
	Resource   string
	Refresh    bool
	Issuer     string
	Assistant  string
	At         float64
}

// Pending is the parked sign-ins by id.
type Pending map[string]*Request

// StartOptions is startAuthorize's opts: a CIMD client already resolved, the issuer that goes back
// as `iss`, and the MCP address a `resource` parameter has to name.
type StartOptions struct {
	Client   *Client
	Issuer   string
	Resource string
}

// Start is startAuthorize's answer: Ok with the parked Request, or an Error (and a Redirect when
// the client may be sent back with an error).
type Start struct {
	Ok       bool
	Error    string
	Redirect string
	Request  *Request
}

var (
	challengeRe = regexp.MustCompile(`^[A-Za-z0-9_-]{43,128}$`)
	verifierRe  = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
	basicAuthRe = regexp.MustCompile(`(?i)^Basic\s+([A-Za-z0-9+/=]+)$`)
)

// StartAuthorize is the authorize request, checked.
func StartAuthorize(db core.Obj, q url.Values, pending Pending, now float64, opts StartOptions) Start {
	if now == 0 {
		now = core.NowMs()
	}
	client := opts.Client
	if client == nil {
		if row := ClientOf(db, q.Get("client_id")); row != nil {
			client = clientFromRow(row)
		}
	}
	redirect := q.Get("redirect_uri")
	if redirect == "" && client != nil && len(client.Redirects) == 1 {
		redirect = client.Redirects[0]
	}
	// Without a known client and a matching redirect nothing may be sent anywhere: the error is
	// shown here.
	if client == nil {
		return Start{Error: "unknown client_id: register the client first"}
	}
	ok := false
	for _, r := range client.Redirects {
		if sameRedirect(r, redirect) {
			ok = true
		}
	}
	if !ok {
		return Start{Error: "redirect_uri is not one this client registered"}
	}
	back := func(code, description string) Start {
		pairs := []param{{"error", code}, {"error_description", description}}
		if s := q.Get("state"); s != "" {
			pairs = append(pairs, param{"state", s})
		}
		if opts.Issuer != "" {
			pairs = append(pairs, param{"iss", opts.Issuer})
		}
		return Start{Error: description, Redirect: withQuery(redirect, pairs...)}
	}
	if q.Get("response_type") != "code" {
		return back("unsupported_response_type", "response_type must be code")
	}
	challenge := q.Get("code_challenge")
	if q.Get("code_challenge_method") != "S256" || !challengeRe.MatchString(challenge) {
		return back("invalid_request", "PKCE with code_challenge_method S256 is required")
	}
	if !ResourceOk(q.Get("resource"), opts.Resource) {
		return back("invalid_target", "resource is not this openGym's MCP address")
	}
	for k, v := range pending {
		if now-v.At > RequestTTLMs {
			delete(pending, k)
		}
	}
	if len(pending) > 1000 {
		dropOldest(pending, func(r *Request) float64 { return r.At })
	}
	id := rnd(18)
	words := strings.Fields(q.Get("scope"))
	refresh := contains(words, "offline_access") || contains(client.Grants, "refresh_token")
	assistant := AssistantOf(redirect, client.Name)
	if client.CIMD {
		assistant = AssistantOf(client.ID, client.Name)
	}
	request := &Request{
		ID: id, ClientId: client.ID, ClientName: client.Name, Redirect: redirect,
		Challenge: challenge, State: q.Get("state"), Scopes: ScopesFrom(q.Get("scope")),
		Resource: q.Get("resource"), Refresh: refresh, Issuer: opts.Issuer,
		Assistant: assistant, At: now,
	}
	pending[id] = request
	return Start{Ok: true, Request: request}
}

// DescribeRequest is what the consent page shows for a parked request, or nil.
func DescribeRequest(pending Pending, id string, now float64) core.Obj {
	if now == 0 {
		now = core.NowMs()
	}
	r := pending[id]
	if r == nil || now-r.At > RequestTTLMs {
		return nil
	}
	host, isLoop := "", false
	if u, err := url.Parse(r.Redirect); err == nil {
		host = strings.ToLower(u.Host)
		isLoop = loopback(u.Hostname())
	}
	return core.Obj{"id": id, "client": r.ClientName, "assistant": r.Assistant,
		"redirectHost": host, "loopback": isLoop, "scopes": r.Scopes,
		"categories": tokens.TokenCategories, "days": tokens.TokenDays}
}

// Token is what makeToken hands back: the ogt_ value, its cleaned scopes, its lifetime (nil when
// the connection has none) and the stored row.
type Token struct {
	Value     string
	Scopes    core.Obj
	ExpiresIn *float64
	Row       core.Obj
}

// MakeToken makes the ogt_ token (tokens.CreateToken in the server).
type MakeToken func(name string, scopes core.Obj, days any) (Token, error)

// ApproveOptions is what the consent page chose.
type ApproveOptions struct {
	Scopes core.Obj
	Days   any
}

// ApproveResult is approve's answer.
type ApproveResult struct {
	Ok       bool
	Status   int
	Error    string
	Redirect string
}

// Approve is the person said yes: the code goes back on the redirect. makeToken changes db in
// place; the caller saves when it returns Ok.
func Approve(pending Pending, codes Codes, id string, opts ApproveOptions, makeToken MakeToken, now float64) (ApproveResult, error) {
	if now == 0 {
		now = core.NowMs()
	}
	r := pending[id]
	if r == nil || now-r.At > RequestTTLMs {
		return ApproveResult{Status: 400, Error: "this sign-in has expired; start it again from the assistant"}, nil
	}
	delete(pending, id)
	connector := core.Obj{"assistant": r.Assistant, "client": r.ClientId, "name": r.ClientName}
	token, err := makeToken(r.ClientName+" (connector)", opts.Scopes, opts.Days)
	if err != nil {
		return ApproveResult{}, err
	}
	refreshToken := ""
	expiresIn := token.ExpiresIn
	if token.Row != nil {
		merged := core.Obj{}
		if old := core.Sub(token.Row, "connector"); old != nil {
			for k, v := range old {
				merged[k] = v
			}
		}
		for k, v := range connector {
			merged[k] = v
		}
		token.Row["connector"] = merged
	}
	if r.Refresh && token.Row != nil {
		refreshToken = refreshPrefix + rnd(32)
		core.Sub(token.Row, "connector")["rh"] = rsha(refreshToken)
		end := math.Inf(1)
		if core.Truthy(token.Row["exp"]) {
			end = core.Num(token.Row, "exp")
		}
		aexp := math.Min(now+AccessTTLMs, end)
		token.Row["aexp"] = aexp
		seconds := jsRound((aexp - now) / 1000)
		expiresIn = &seconds
	}
	for k, v := range codes {
		if now-v.At > CodeTTLMs {
			delete(codes, k)
		}
	}
	code := rnd(32)
	codes[code] = &Code{Token: token.Value, Refresh: refreshToken, Scope: ScopeString(token.Scopes),
		ExpiresIn: expiresIn, ClientId: r.ClientId, Redirect: r.Redirect, Challenge: r.Challenge, At: now}
	pairs := []param{{"code", code}}
	if r.State != "" {
		pairs = append(pairs, param{"state", r.State})
	}
	if r.Issuer != "" {
		pairs = append(pairs, param{"iss", r.Issuer})
	}
	return ApproveResult{Ok: true, Redirect: withQuery(r.Redirect, pairs...)}, nil
}

// Deny is the person said no.
func Deny(pending Pending, id string) ApproveResult {
	r := pending[id]
	if r == nil {
		return ApproveResult{Status: 400, Error: "this sign-in has expired"}
	}
	delete(pending, id)
	pairs := []param{{"error", "access_denied"}}
	if r.State != "" {
		pairs = append(pairs, param{"state", r.State})
	}
	if r.Issuer != "" {
		pairs = append(pairs, param{"iss", r.Issuer})
	}
	return ApproveResult{Ok: true, Redirect: withQuery(r.Redirect, pairs...)}
}

// jsRound is Math.round: halves go up, negatives included.
func jsRound(v float64) float64 { return math.Floor(v + 0.5) }

/* ---------- the token endpoint ---------- */

// Code is a made code waiting for its exchange.
type Code struct {
	Token     string
	Refresh   string // "" when the client did not ask for a refresh token
	Scope     string
	ExpiresIn *float64
	ClientId  string
	Redirect  string
	Challenge string
	At        float64
}

// Codes are the one-time codes by value.
type Codes map[string]*Code

// BasicClientId is the client_id from `Authorization: Basic` when the form has none (a client that
// registered as public but authenticates the way its library does by default).
func BasicClientId(header string) string {
	m := basicAuthRe.FindStringSubmatch(strings.TrimSpace(header))
	if m == nil {
		return ""
	}
	raw, err := base64.StdEncoding.DecodeString(m[1])
	if err != nil {
		raw, err = base64.RawStdEncoding.DecodeString(strings.TrimRight(m[1], "="))
	}
	if err != nil {
		return ""
	}
	s := string(raw)
	id := s
	if i := strings.Index(s, ":"); i >= 0 {
		id = s[:i]
	}
	if decoded, err := url.PathUnescape(id); err == nil {
		id = decoded
	} else {
		return ""
	}
	return id
}

// Exchange is the token endpoint for `grant_type=authorization_code`. It marks the client used in
// db; the caller saves.
func Exchange(codes Codes, form url.Values, db core.Obj, now float64) Result {
	if now == 0 {
		now = core.NowMs()
	}
	bad := func(error, desc string) Result {
		return Result{Status: 400, Body: core.Obj{"error": error, "error_description": desc}}
	}
	if form.Get("grant_type") != "authorization_code" {
		return bad("unsupported_grant_type", "only authorization_code and refresh_token")
	}
	code := form.Get("code")
	c := codes[code]
	// Single use whatever happens next: a code that was tried is gone.
	delete(codes, code)
	if c == nil || now-c.At > CodeTTLMs {
		return bad("invalid_grant", "the code is unknown, used or expired")
	}
	if form.Get("client_id") != "" && form.Get("client_id") != c.ClientId {
		return bad("invalid_grant", "the code was issued to another client")
	}
	if form.Get("redirect_uri") != "" && !sameRedirect(c.Redirect, form.Get("redirect_uri")) {
		return bad("invalid_grant", "redirect_uri does not match")
	}
	verifier := form.Get("code_verifier")
	if !verifierRe.MatchString(verifier) || b64sha(verifier) != c.Challenge {
		return bad("invalid_grant", "code_verifier does not match the challenge")
	}
	if client := ClientOf(db, c.ClientId); client != nil {
		client["used"] = now
	}
	body := core.Obj{"access_token": c.Token, "token_type": "Bearer", "scope": c.Scope}
	if c.ExpiresIn != nil && *c.ExpiresIn != 0 {
		body["expires_in"] = *c.ExpiresIn
	}
	if c.Refresh != "" {
		body["refresh_token"] = c.Refresh
	}
	return Result{Status: 200, Body: body}
}

// RefreshResult is refresh's answer; Changed says db needs saving.
type RefreshResult struct {
	Status  int
	Body    core.Obj
	Changed bool
}

// Refresh is `grant_type=refresh_token`: a new access token and a new refresh token on the same
// token row, the old pair dead. ownerOf(userId) is the account, or nil when it may not sign in.
// It changes db in place; Changed says the caller must save.
func Refresh(db core.Obj, form url.Values, ownerOf func(string) core.Obj, now float64) RefreshResult {
	if now == 0 {
		now = core.NowMs()
	}
	bad := func(desc string, changed bool) RefreshResult {
		return RefreshResult{Status: 400, Changed: changed,
			Body: core.Obj{"error": "invalid_grant", "error_description": desc}}
	}
	value := form.Get("refresh_token")
	if !strings.HasPrefix(value, refreshPrefix) || len(value) != len(refreshPrefix)+43 {
		return bad("the refresh token is unknown", false)
	}
	h := rsha(value)
	var row core.Obj
	rowIdx := -1
	stale := false
	for i, r := range core.Records(db["apiTokens"]) {
		connector := core.Sub(r, "connector")
		if connector == nil {
			continue
		}
		if tokens.SameHash(core.Str(connector, "rh"), h) {
			row, rowIdx, stale = r, i, false
		} else if tokens.SameHash(core.Str(connector, "prh"), h) {
			row, rowIdx, stale = r, i, true
		}
	}
	if row == nil {
		return bad("the refresh token is unknown, used or revoked", false)
	}
	connector := core.Sub(row, "connector")
	if form.Get("client_id") != "" && form.Get("client_id") != core.Str(connector, "client") {
		return bad("the refresh token was issued to another client", false)
	}
	owner := ownerOf(core.Str(row, "userId"))
	sv, svOk := row["sv"].(float64)
	if (core.Truthy(row["exp"]) && core.Num(row, "exp") <= now) || owner == nil ||
		core.Truthy(owner["disabled"]) || !svOk || sv != core.SessionVersion(owner) {
		return bad("the connection has ended; connect the assistant again", false)
	}
	// A refresh token used again after its replacement went out: either the answer got lost (a
	// retry within the grace minute, answered with a fresh pair), or somebody else holds a copy,
	// and then the connection ends for both.
	if stale && now-core.Num(connector, "rotated") > RefreshGraceMs {
		keep := core.Arr{}
		for i, r := range core.Records(db["apiTokens"]) {
			if i != rowIdx {
				keep = append(keep, r)
			}
		}
		db["apiTokens"] = keep
		return bad("this refresh token was already used, so the connection was ended for safety; connect the assistant again", true)
	}
	access := tokens.RotateToken(row)
	next := refreshPrefix + rnd(32)
	updated := core.Obj{}
	for k, v := range connector {
		updated[k] = v
	}
	previous := core.Str(connector, "prh")
	if !stale {
		previous = core.Str(connector, "rh")
	}
	updated["prh"] = previous
	updated["rh"] = rsha(next)
	updated["rotated"] = now
	row["connector"] = updated
	end := math.Inf(1)
	if core.Truthy(row["exp"]) {
		end = core.Num(row, "exp")
	}
	aexp := math.Min(now+AccessTTLMs, end)
	row["aexp"] = aexp
	if client := ClientOf(db, core.Str(connector, "client")); client != nil {
		client["used"] = now
	}
	return RefreshResult{Status: 200, Changed: true, Body: core.Obj{
		"access_token":  access,
		"token_type":    "Bearer",
		"scope":         ScopeString(core.Sub(row, "scopes")),
		"expires_in":    jsRound((aexp - now) / 1000),
		"refresh_token": next,
	}}
}

// Revocable is RFC 7009: the connector's token row a refresh token (or, via findAccess, an access
// token) belongs to.
func Revocable(db core.Obj, value string, findAccess func(string) core.Obj) core.Obj {
	if strings.HasPrefix(value, refreshPrefix) {
		h := rsha(value)
		for _, r := range core.Records(db["apiTokens"]) {
			connector := core.Sub(r, "connector")
			if connector == nil {
				continue
			}
			if tokens.SameHash(core.Str(connector, "rh"), h) || tokens.SameHash(core.Str(connector, "prh"), h) {
				return r
			}
		}
		return nil
	}
	row := findAccess(value)
	if row != nil && core.Truthy(row["connector"]) {
		return row
	}
	return nil
}

// param is one query parameter, kept in the order the JS sets them.
type param struct{ k, v string }

// withQuery is URL + searchParams.set for an ordered list, so `iss` and `error` keep their places
// (the RFC 9207 answer ChatGPT checks) and values encode like URLSearchParams.
// shortcut: a registered redirect that already carries the same parameter name gets it appended
// again rather than replaced, until a client registers such an address.
func withQuery(base string, params ...param) string {
	u, err := url.Parse(base)
	if err != nil {
		return base
	}
	parts := []string{}
	if u.RawQuery != "" {
		parts = append(parts, u.RawQuery)
	}
	for _, p := range params {
		parts = append(parts, url.QueryEscape(p.k)+"="+url.QueryEscape(p.v))
	}
	u.RawQuery = strings.Join(parts, "&")
	return u.String()
}
