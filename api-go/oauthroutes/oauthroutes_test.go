/*
The calendar feed and the MCP connector's OAuth routes, feature-tested against this package alone
(api/test/server-calendar.test.js and server-oauth.test.js, minus the routes other units own).
Sessions are minted with core.MakeSession, because the sign-in routes belong to another unit.
*/
package oauthroutes_test

import (
	"crypto/sha256"
	"encoding/base64"
	"net/url"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"

	"app/core"
	"app/devices"
	"app/oauthroutes"
	"app/tests"
	"app/tokens"
)

// newApp builds the app over one profile and hands back a sign-in helper for it.
func newApp(t *testing.T, env map[string]string, uid string) (*laraveltest.Client, func() *laraveltest.Client) {
	t.Helper()
	if env == nil {
		env = map[string]string{}
	}
	env["AUDIT_LOG"] = "0"
	c := tests.NewWith(t, env, devices.Routes, oauthroutes.Routes)
	core.Append("users", core.Obj{"id": uid, "name": "One", "created": core.ISO(core.NowMs())})
	if err := core.SaveDB(); err != nil {
		t.Fatal(err)
	}
	return c, func() *laraveltest.Client {
		return c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
	}
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: got %#v, want %#v", what, got, want)
	}
}

// feedURL is the token's address and the token itself, from a calendar response.
func feedURL(t *testing.T, body map[string]any) (string, string) {
	t.Helper()
	raw, _ := body["url"].(string)
	m := regexp.MustCompile(`^(http://localhost:8080)/api/calendar/(ogt_[A-Za-z0-9_-]{43})\.ics$`).FindStringSubmatch(raw)
	if m == nil {
		t.Fatalf("feed url %q", raw)
	}
	return raw, m[2]
}

func TestCalendarFeedOnOffAndRenew(t *testing.T) {
	c, as := newApp(t, nil, "u_t_1")
	if err := core.WriteState("u_t_1", core.Obj{
		"_rev": float64(3), "unit": "kg", "weekStart": float64(1),
		"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-11-01", "name": "u_t_1", "start": float64(1), "end": float64(2), "entries": core.Arr{}}},
		"routines": core.Arr{core.Obj{"id": "r1", "name": "Push", "ex": core.Arr{core.Obj{"id": "0025", "sets": float64(3), "reps": float64(8)}}}},
		"week":     core.Obj{"1": core.Arr{"r1"}},
	}); err != nil {
		t.Fatal(err)
	}

	c.PostJSON("/api/calendar", core.Obj{}).AssertStatus(401)
	as().Get("/api/calendar").AssertStatus(200).AssertJSON(map[string]any{"on": false})

	on := as().PostJSON("/api/calendar", core.Obj{"done": false}).AssertStatus(200)
	created := on.JSON[map[string]any]()
	is(t, "on", created["on"], true)
	url1, tok := feedURL(t, created)
	// The address is shown again later, sealed in db.json and never in the clear.
	is(t, "shown again", as().Get("/api/calendar").JSON[map[string]any]()["url"], url1)
	raw, err := core.Marshal(core.DB)
	if err != nil || strings.Contains(string(raw), tok[4:]) {
		t.Fatalf("db.json holds the token itself: %v", err)
	}

	// The feed: the plan as iCalendar, the token good for the feed only.
	feed := c.Get("/api/calendar/" + tok + ".ics").AssertStatus(200)
	if ct := feed.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/calendar") {
		t.Fatalf("content type %q", ct)
	}
	if cc := feed.Header.Get("Cache-Control"); cc != "private, max-age=900" {
		t.Fatalf("cache control %q", cc)
	}
	if !strings.HasPrefix(feed.Body, "BEGIN:VCALENDAR\r\n") || !strings.Contains(feed.Body, "SUMMARY:Push\r\n") {
		t.Fatalf("feed body %q", feed.Body)
	}
	if strings.Contains(feed.Body, "SUMMARY:✓") {
		t.Fatal("no finished workouts unless asked")
	}
	c.WithHeader("Authorization", "Bearer "+tok).Get("/api/token/data").AssertStatus(401)

	// done changes what it shows and keeps the address.
	done := as().PostJSON("/api/calendar", core.Obj{"done": true}).AssertStatus(200).JSON[map[string]any]()
	is(t, "same address", done["url"], url1)
	is(t, "done", done["done"], true)

	// renew makes a new address and ends the old.
	url2, tok2 := feedURL(t, as().PostJSON("/api/calendar", core.Obj{"renew": true}).JSON[map[string]any]())
	if url2 == url1 {
		t.Fatal("renew reuses the address")
	}
	c.Get("/api/calendar/" + tok + ".ics").AssertStatus(404)
	c.Get("/api/calendar/" + tok2 + ".ics").AssertStatus(200)

	// Turn off ends it, and the view says off even for a fresh session.
	as().PostJSON("/api/calendar/revoke", core.Obj{}).AssertStatus(200).AssertJSON(map[string]any{"on": false})
	c.Get("/api/calendar/" + tok2 + ".ics").AssertStatus(404)
	as().Get("/api/calendar").AssertStatus(200).AssertJSON(map[string]any{"on": false})

	// A made-up token, and a token in the wrong shape, are plain JSON 404s.
	c.Get("/api/calendar/ogt_" + strings.Repeat("A", 43) + ".ics").AssertStatus(404).AssertJSON(map[string]any{"error": "not found"})
	c.Get("/api/calendar/ogt_short.ics").AssertStatus(404).AssertJSON(map[string]any{"error": "not found"})
}

func TestCalendarFeedEndsOnSignOutEverywhere(t *testing.T) {
	c, as := newApp(t, nil, "u_t_2")
	_, tok := feedURL(t, as().PostJSON("/api/calendar", core.Obj{}).JSON[map[string]any]())
	c.Get("/api/calendar/" + tok + ".ics").AssertStatus(200)

	// "sign out everywhere": the session version moves and the feed goes with it.
	core.Locked(func() {
		u := core.UserByID("u_t_2")
		u["sv"] = core.SessionVersion(u) + 1
		if err := core.SaveDB(); err != nil {
			t.Fatal(err)
		}
	})
	c.Get("/api/calendar/" + tok + ".ics").AssertStatus(404)
	c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID("u_t_2"), "c", 0)).
		Get("/api/calendar").AssertStatus(200).AssertJSON(map[string]any{"on": false})
}

func TestCalendarRenewLeavesAnAPITokenAlone(t *testing.T) {
	_, as := newApp(t, nil, "u_t_1")
	user := core.UserByID("u_t_1")
	value, _, err := tokens.CreateToken(core.DB, user, tokens.CreateOptions{
		Name: "Script", Scopes: core.Obj{"plans": "view"}, Days: float64(30),
	}, core.NowMs())
	if err != nil {
		t.Fatal(err)
	}
	if err := core.SaveDB(); err != nil {
		t.Fatal(err)
	}
	_, tok1 := feedURL(t, as().PostJSON("/api/calendar", core.Obj{}).JSON[map[string]any]())
	_, tok2 := feedURL(t, as().PostJSON("/api/calendar", core.Obj{"renew": true}).JSON[map[string]any]())
	if tok1 == tok2 {
		t.Fatal("renew did not make a new address")
	}
	if row := tokens.FindToken(core.DB, value, core.UserByID); row == nil {
		t.Fatal("a renew ended the profile's API token")
	}
}

func TestOAuthRoutesAreGoneWithoutMCP(t *testing.T) {
	c, _ := newApp(t, nil, "u1")
	c.Get("/.well-known/oauth-authorization-server").AssertStatus(404)
	c.PostJSON("/api/oauth/register", core.Obj{}).AssertStatus(404)
	c.Post("/api/oauth/token", url.Values{"grant_type": {"authorization_code"}}).AssertStatus(404)
}

func TestOAuthRegisterAuthorizeApproveExchange(t *testing.T) {
	c, as := newApp(t, map[string]string{"MCP": "on"}, "u1")
	full := c.WithHeader("Sec-Fetch-Site", "same-origin")
	page := as().WithHeader("Sec-Fetch-Site", "same-origin")

	meta := full.Get("/.well-known/oauth-authorization-server").AssertStatus(200).JSON[map[string]any]()
	is(t, "issuer", meta["issuer"], "http://localhost:8080")
	is(t, "token_endpoint", meta["token_endpoint"], "http://localhost:8080/api/oauth/token")

	reg := full.PostJSON("/api/oauth/register", core.Obj{
		"client_name": "Claude", "redirect_uris": core.Arr{"https://claude.ai/api/mcp/auth_callback"},
	}).AssertStatus(201).JSON[map[string]any]()
	clientID, _ := reg["client_id"].(string)
	if !strings.HasPrefix(clientID, "ogc_") {
		t.Fatalf("client_id %q", clientID)
	}

	verifier := strings.Repeat("v", 43)
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])
	az := full.Get("/api/oauth/authorize?" + url.Values{
		"client_id": {clientID}, "redirect_uri": {"https://claude.ai/api/mcp/auth_callback"},
		"response_type": {"code"}, "code_challenge": {challenge}, "code_challenge_method": {"S256"},
		"state": {"abc"}, "scope": {"workouts:view plans:view"},
	}.Encode()).AssertStatus(302)
	loc := az.Header.Get("Location")
	i := strings.Index(loc, "/#/connect/")
	if i < 0 || loc[:i] != "http://localhost:8080" {
		t.Fatalf("consent redirect %q", loc)
	}
	id := loc[i+len("/#/connect/"):]

	// The consent page needs a session; nobody else can read or approve the request.
	full.Get("/api/oauth/request?id=" + id).AssertStatus(401)
	shown := page.Get("/api/oauth/request?id=" + id).AssertStatus(200).JSON[map[string]any]()
	is(t, "client", shown["client"], "Claude")
	// A cross-site approve is refused like any other state change.
	as().WithHeader("Sec-Fetch-Site", "cross-site").
		PostJSON("/api/oauth/approve", core.Obj{"id": id, "scopes": shown["scopes"], "days": 30}).
		AssertStatus(403)

	back := page.PostJSON("/api/oauth/approve", core.Obj{"id": id, "scopes": shown["scopes"], "days": 30}).
		AssertStatus(200).JSON[map[string]any]()
	redirect, _ := back["redirect"].(string)
	u, err := url.Parse(redirect)
	if err != nil || u.Query().Get("state") != "abc" || u.Query().Get("code") == "" {
		t.Fatalf("approve redirect %q (%v)", redirect, err)
	}
	tok := c.Post("/api/oauth/token", url.Values{
		"grant_type": {"authorization_code"}, "code": {u.Query().Get("code")},
		"code_verifier": {verifier}, "client_id": {clientID},
		"redirect_uri": {"https://claude.ai/api/mcp/auth_callback"},
	}).AssertStatus(200)
	if ct := tok.Header.Get("Content-Type"); ct != "application/json" || tok.Header.Get("Pragma") != "no-cache" {
		t.Fatalf("token headers %v", tok.Header)
	}
	body := tok.JSON[map[string]any]()
	access, _ := body["access_token"].(string)
	if !strings.HasPrefix(access, "ogt_") || body["scope"] != "workouts:view plans:view" {
		t.Fatalf("token body %#v", body)
	}
	// It is an ordinary scoped token, named for the connector.
	listed := tokens.ListTokens(core.DB, core.UserByID("u1"), core.NowMs())
	found := false
	for _, row := range listed {
		if core.Str(row, "name") == "Claude (connector)" {
			found = true
		}
	}
	if !found {
		t.Fatalf("connector token not listed: %v", listed)
	}
}

func TestOAuthBasicClientIdRefreshAndRevoke(t *testing.T) {
	c, as := newApp(t, map[string]string{"MCP": "on"}, "u1")
	full := c.WithHeader("Sec-Fetch-Site", "same-origin")
	page := as().WithHeader("Sec-Fetch-Site", "same-origin")

	redirect := "https://claude.ai/api/mcp/auth_callback"
	reg := full.PostJSON("/api/oauth/register", core.Obj{
		"client_name": "Claude", "redirect_uris": core.Arr{redirect},
		"grant_types": core.Arr{"authorization_code", "refresh_token"},
	}).AssertStatus(201).JSON[map[string]any]()
	clientID, _ := reg["client_id"].(string)
	verifier := strings.Repeat("v", 43)
	sum := sha256.Sum256([]byte(verifier))
	az := full.Get("/api/oauth/authorize?" + url.Values{
		"client_id": {clientID}, "redirect_uri": {redirect}, "response_type": {"code"},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(sum[:])}, "code_challenge_method": {"S256"},
		"state": {"abc"}, "scope": {"workouts:view plans:view offline_access"},
	}.Encode()).AssertStatus(302)
	loc := az.Header.Get("Location")
	id := loc[strings.Index(loc, "/#/connect/")+len("/#/connect/"):]
	back := page.PostJSON("/api/oauth/approve", core.Obj{"id": id, "scopes": core.Obj{"workouts": "view", "plans": "view"}, "days": 0}).
		AssertStatus(200).JSON[map[string]any]()
	u, _ := url.Parse(back["redirect"].(string))
	if u.Query().Get("iss") != "http://localhost:8080" {
		t.Fatalf("iss missing: %q", back["redirect"])
	}

	// Basic client authentication instead of client_id in the form: what some OAuth libraries send.
	tok := c.WithHeader("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(clientID+":"))).
		Post("/api/oauth/token", url.Values{
			"grant_type": {"authorization_code"}, "code": {u.Query().Get("code")},
			"code_verifier": {verifier}, "redirect_uri": {redirect},
		}).AssertStatus(200).JSON[map[string]any]()
	refresh, _ := tok["refresh_token"].(string)
	access, _ := tok["access_token"].(string)
	if !strings.HasPrefix(refresh, "ogr_") || tok["expires_in"] != float64(86400) {
		t.Fatalf("token body %#v", tok)
	}

	// refresh rotates both; the old access token dies.
	fresh := c.Post("/api/oauth/token", url.Values{
		"grant_type": {"refresh_token"}, "refresh_token": {refresh}, "client_id": {clientID},
	}).AssertStatus(200).JSON[map[string]any]()
	if tokens.FindToken(core.DB, access, core.UserByID) != nil {
		t.Fatal("the old access token survived the refresh")
	}
	newAccess, _ := fresh["access_token"].(string)
	if tokens.FindToken(core.DB, newAccess, core.UserByID) == nil {
		t.Fatal("the fresh access token does not work")
	}

	// RFC 7009: always 200, and the connection ends with its refresh token.
	c.Post("/api/oauth/revoke", url.Values{"token": {fresh["refresh_token"].(string)}}).AssertStatus(200)
	if tokens.FindToken(core.DB, newAccess, core.UserByID) != nil {
		t.Fatal("revoked with its refresh token and still alive")
	}
	c.Post("/api/oauth/revoke", url.Values{"token": {"ogr_unknown"}}).AssertStatus(200)
}

func TestOAuthResourceAndDiscoveryUnderBasePath(t *testing.T) {
	c, _ := newApp(t, map[string]string{"MCP": "on", "BASE_PATH": "/gym"}, "u1")
	full := c.WithHeader("Sec-Fetch-Site", "same-origin")

	for _, p := range []string{
		"/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/gym",
		"/.well-known/openid-configuration", "/.well-known/openid-configuration/gym",
	} {
		m := full.Get(p).AssertStatus(200).JSON[map[string]any]()
		is(t, p+" issuer", m["issuer"], "http://localhost:8080/gym")
		is(t, p+" token_endpoint", m["token_endpoint"], "http://localhost:8080/gym/api/oauth/token")
	}
	for _, p := range []string{
		"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp",
		"/.well-known/oauth-protected-resource/gym/mcp",
	} {
		r := full.Get(p).AssertStatus(200).JSON[map[string]any]()
		is(t, p+" resource", r["resource"], "http://localhost:8080/gym/mcp")
		is(t, p+" servers", r["authorization_servers"], core.Arr{"http://localhost:8080/gym"})
	}

	// A resource naming another server is sent back as invalid_target; ours goes to consent.
	redirect := "https://chatgpt.com/connector_platform_oauth_redirect"
	reg := full.PostJSON("/api/oauth/register", core.Obj{"redirect_uris": core.Arr{redirect}}).AssertStatus(201).JSON[map[string]any]()
	clientID, _ := reg["client_id"].(string)
	q := func(resource string) string {
		return url.Values{
			"client_id": {clientID}, "redirect_uri": {redirect}, "response_type": {"code"},
			"code_challenge": {strings.Repeat("x", 43)}, "code_challenge_method": {"S256"},
			"resource": {resource},
		}.Encode()
	}
	bad := full.Get("/api/oauth/authorize?" + q("https://elsewhere.example/mcp")).AssertStatus(302)
	if !strings.Contains(bad.Header.Get("Location"), "error=invalid_target") {
		t.Fatalf("wrong resource: %q", bad.Header.Get("Location"))
	}
	ok := full.Get("/api/oauth/authorize?" + q("http://localhost:8080/gym/mcp")).AssertStatus(302)
	if !strings.Contains(ok.Header.Get("Location"), "/#/connect/") {
		t.Fatalf("right resource: %q", ok.Header.Get("Location"))
	}
}

func TestOAuthRegisterBudgetPerAddress(t *testing.T) {
	c, _ := newApp(t, map[string]string{"MCP": "on", "OAUTH_ANON_PER_MIN": "3"}, "u1")
	for i := 0; i < 3; i++ {
		c.PostJSON("/api/oauth/register", core.Obj{"redirect_uris": core.Arr{"https://claude.ai/api/mcp/auth_callback"}}).AssertStatus(201)
	}
	over := c.PostJSON("/api/oauth/register", core.Obj{"redirect_uris": core.Arr{"https://claude.ai/api/mcp/auth_callback"}}).AssertStatus(429)
	if over.Header.Get("Retry-After") == "" {
		t.Fatal("no Retry-After")
	}
	c.Get("/api/oauth/authorize?client_id=ogc_x").AssertStatus(429)
}

func TestOAuthApproveExpiredAndDeny(t *testing.T) {
	c, as := newApp(t, map[string]string{"MCP": "on"}, "u1")
	full := c.WithHeader("Sec-Fetch-Site", "same-origin")
	page := as().WithHeader("Sec-Fetch-Site", "same-origin")

	page.PostJSON("/api/oauth/approve", core.Obj{"id": "nope"}).AssertStatus(400).
		AssertJSON(map[string]any{"error": "this sign-in has expired; start it again from the assistant", "code": "expired"})
	page.PostJSON("/api/oauth/deny", core.Obj{"id": "nope"}).AssertStatus(400).
		AssertJSON(map[string]any{"error": "this sign-in has expired", "code": "expired"})

	redirect := "https://claude.ai/api/mcp/auth_callback"
	reg := full.PostJSON("/api/oauth/register", core.Obj{"redirect_uris": core.Arr{redirect}}).AssertStatus(201).JSON[map[string]any]()
	az := full.Get("/api/oauth/authorize?" + url.Values{
		"client_id": {reg["client_id"].(string)}, "redirect_uri": {redirect}, "response_type": {"code"},
		"code_challenge": {strings.Repeat("x", 43)}, "code_challenge_method": {"S256"}, "state": {"s1"},
	}.Encode()).AssertStatus(302)
	loc := az.Header.Get("Location")
	id := loc[strings.Index(loc, "/#/connect/")+len("/#/connect/"):]
	denied := page.PostJSON("/api/oauth/deny", core.Obj{"id": id}).AssertStatus(200).JSON[map[string]any]()
	u, _ := url.Parse(denied["redirect"].(string))
	is(t, "denied error", u.Query().Get("error"), "access_denied")
	is(t, "denied state", u.Query().Get("state"), "s1")
	// The request is used up.
	page.Get("/api/oauth/request?id=" + id).AssertStatus(404)
}
