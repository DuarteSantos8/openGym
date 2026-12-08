// Package oauthroutes is the MCP connector's OAuth server over HTTP (server.js 2428-2566) and the
// calendar feed (server.js 1362-1373, 3033-3093): the two places where a person, or a calendar app,
// signs in with something other than a session.
//
// The OAuth rules themselves are package oauth; this package parks the pending sign-ins, keeps the
// anonymous budget, reads the forms the token endpoint takes, and answers with the exact redirects,
// OAuth error codes and cache headers the Node server does. The feeds are ordinary scoped tokens of
// kind `calendar`, sealed in their row so Settings can show the address again.
package oauthroutes

import (
	"net/http"
	"strings"
	"time"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/integrations"
	"app/netguard"
	"app/oauth"
	"app/ratelimit"
)

// The parked sign-ins and the one-time codes live for the life of the process, as in server.js.
var (
	oauthPending = oauth.Pending{}
	oauthCodes   = oauth.Codes{}
)

// oauthAnon is the per-address budget on the two routes anyone may call without a session.
// cimdClient is the outbound client a client metadata document is fetched with: public internet
// only, five seconds, no redirects (oauth.ResolveCimd).
var (
	oauthAnon  *ratelimit.Window
	cimdClient *http.Client
)

// calKey seals the calendar feed's token in its row; nil when the server secret is unusable.
var calKey []byte

func init() { core.OnStart(start) }

func start() error {
	oauthPending = oauth.Pending{}
	oauthCodes = oauth.Codes{}
	max := int(core.EnvNum("OAUTH_ANON_PER_MIN", 30))
	if max < 1 {
		max = 1
	}
	oauthAnon = ratelimit.NewWindow(ratelimit.WindowOptions{Max: max, WindowMs: 60000})
	cimdClient = netguard.NewOutboundClient(5*time.Second, false)
	if key, err := integrations.DeriveKey(core.Secret); err == nil {
		calKey = key
	} else {
		calKey = nil
	}
	go every(60*time.Second, func() {
		if oauthAnon != nil {
			oauthAnon.Sweep()
		}
	})
	return nil
}

// every runs f on its own goroutine, holding core.Mu when it does: a setInterval().unref().
func every(d time.Duration, f func()) {
	t := time.NewTicker(d)
	defer t.Stop()
	for range t.C {
		core.Locked(f)
	}
}

// appBase is server.js APP_BASE: BASE_PATH without its trailing slashes.
func appBase() string { return strings.TrimRight(core.Env("BASE_PATH"), "/") }

// oauthOrigin is ORIGIN plus BASE_PATH: the issuer every document names.
func oauthOrigin() string { return strings.TrimRight(core.Origin, "/") + appBase() }

// mcpResource is the address people paste into Claude or ChatGPT; a `resource` has to name it.
func mcpResource() string { return oauthOrigin() + "/mcp" }

// Routes registers the calendar feed and, with MCP=on, the connector's OAuth routes.
func Routes(route *routing.Router) {
	// The calendar feed (Settings → Integrations → Calendar feed). Session routes, like the token
	// list, plus the one address a calendar app reads with the token in its path.
	core.Handle(route, "GET /api/calendar", calGet)
	core.Handle(route, "POST /api/calendar", calPost)
	core.Handle(route, "POST /api/calendar/revoke", calRevoke)
	core.Handle(route, "GET /api/calendar/{file}", calFeed)

	// MCP connector sign-in for Claude, ChatGPT and other assistants: only with the mcp container on.
	if !core.MCPOn {
		return
	}
	docs := []struct {
		path string
		h    func(*web.Request) *web.Response
	}{
		{"/.well-known/oauth-authorization-server", meta},
		// The OpenID name for the same document: the MCP spec's clients try it after RFC 8414, and
		// under BASE_PATH it is the one address they look for below the prefix.
		{"/.well-known/openid-configuration", meta},
		{"/.well-known/oauth-protected-resource", resource},
	}
	for _, d := range docs {
		core.Handle(route, "GET "+d.path, d.h)
	}
	core.Handle(route, "GET /.well-known/oauth-protected-resource/mcp", resource)
	// Discovery under BASE_PATH (RFC 8414 / 9728 path insertion): the server rewrites
	// /.well-known/<doc>/gym onto the root documents, so both spellings answer the same.
	if base := appBase(); base != "" {
		for _, d := range docs {
			core.Handle(route, "GET "+d.path+base, d.h)
		}
		core.Handle(route, "GET /.well-known/oauth-protected-resource"+base+"/mcp", resource)
	}

	core.Handle(route, "POST /api/oauth/register", register)
	// The assistant sends the browser here; it goes on to the app's consent page (views/Connect.jsx).
	core.Handle(route, "GET /api/oauth/authorize", authorize)
	core.Handle(route, "GET /api/oauth/request", request)
	core.Handle(route, "POST /api/oauth/approve", approve)
	core.Handle(route, "POST /api/oauth/deny", deny)
	core.Handle(route, "POST /api/oauth/token", tokenEndpoint)
	// RFC 7009. Always 200, known token or not, so it says nothing about which ones exist.
	core.Handle(route, "POST /api/oauth/revoke", revoke)
}
