// Package bootstrap wires openGym's API into Laravel for Go.
//
// Every route is a Bare route: no Laravel session, cookie encryption or CSRF token. openGym keeps
// its own signed session cookie, bearer tokens and origin check (package core), so the wire
// contract the web app, the phones and the watches depend on stays exactly the Node API's.
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/middleware"

	"app/core"
)

// Options is the app without its routes: serve and main add routes.All, a test its own (importing
// routes here would make every route package's tests import themselves).
func Options() laravel.Options {
	return laravel.Options{
		Middleware: func(m *laravel.Middleware, cfg *config.Config) {
			// CORS, the path check and input handling are openGym's own (core.Global).
			m.Remove(middleware.HandleCORS{})
			m.Remove(middleware.TrimStrings{})
			m.Remove(middleware.ConvertEmptyStrings{})
			m.Remove(middleware.SpoofMethods{})
			m.Remove(middleware.TrustHosts{})
			m.Global.Prepend(core.Global{})
			// Laravel deletes X-Forwarded-* from untrusted peers; with TRUST_PROXY, platform reads them itself.
			if core.EnvOn("TRUST_PROXY") {
				m.Proxies = []string{"*"}
			}
		},
		Register: core.Register,
	}
}
