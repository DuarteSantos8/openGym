// Package routes lists every route of the API. Each feature package registers its own routes with
// core.Handle in a Routes(route) function, called from All below.
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/admin"
	_ "app/coachcadence"
	"app/coachroutes"
	"app/core"
	"app/datasync"
	"app/devices"
	"app/integrations"
	"app/library"
	"app/mediaroutes"
	"app/oauthroutes"
	oidcroutes "app/oidc/routes"
	"app/passkeyroutes"
	"app/passwordroutes"
	"app/platform"
	"app/push"
	"app/session"
	"app/trainerdash"
	"app/trainers"
)

// All is server.js's routes table. A key two packages both claim panics at boot.
func All(route *routing.Router, cfg *config.Config) {
	session.Routes(route)        // health, config, me, logout, account delete
	platform.Routes(route)       // activity
	passkeyroutes.Routes(route)  // register, login, account passkeys, device link
	passwordroutes.Routes(route) // only with PASSWORD_LOGIN
	oidcroutes.Routes(route)     // only with OIDC configured
	oauthroutes.Routes(route)    // calendar; OAuth and its discovery only with MCP
	devices.Routes(route)        // pairing, watch, scoped tokens
	datasync.Routes(route)       // /api/data
	push.Routes(route)
	admin.Routes(route)
	integrations.Routes(route)
	trainers.Routes(route)
	trainerdash.Routes(route)
	library.Routes(route)     // the shared library and its moderation
	mediaroutes.Routes(route) // only when MEDIA_UPLOADS is on
	coachroutes.Routes(route) // the Coach: user routes and the admin card
	core.Fallback(route)
}
