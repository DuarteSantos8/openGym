// Package tests builds the app for feature tests: a fresh DATA_DIR per test.
package tests

import (
	"testing"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/laraveltest"
	"go.laravel.com/routing"

	"app/bootstrap"
	"app/core"
)

func setEnv(t testing.TB, env map[string]string) map[string]string {
	vars := map[string]string{
		"APP_ENV":           "testing",
		"APP_DEBUG":         "true",
		"OTEL_SDK_DISABLED": "true",
		"DATA_DIR":          t.TempDir(),
		"ORIGIN":            "http://localhost:8080",
	}
	for k, v := range env {
		vars[k] = v
	}
	for k, v := range vars {
		t.Setenv(k, v)
	}
	return vars
}

// New builds the application on an empty data directory of its own, with all the routes the given
// Bare function registers (routes.All for the whole API). env sets more variables.
func New(t testing.TB, env map[string]string, all func(*routing.Router, *config.Config)) *laraveltest.Client {
	vars := setEnv(t, env)
	opts := bootstrap.Options()
	opts.Routes = laravel.Routes{Bare: all}
	return laraveltest.New(t, opts, laraveltest.Env(vars))
}

// NewWith builds the application with only the given route functions (a feature package's
// Routes), for testing one package before it is wired into routes.All.
func NewWith(t testing.TB, env map[string]string, routes ...func(*routing.Router)) *laraveltest.Client {
	vars := setEnv(t, env)
	opts := bootstrap.Options()
	opts.Routes = laravel.Routes{Bare: func(route *routing.Router, cfg *config.Config) {
		for _, r := range routes {
			r(route)
		}
		core.Fallback(route)
	}}
	return laraveltest.New(t, opts, laraveltest.Env(vars))
}
