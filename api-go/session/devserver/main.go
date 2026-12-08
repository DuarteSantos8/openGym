// The dev server: this package's routes plus the finished packages the api/test/server-*.test.js
// files this unit owns also reach (sessions, sync, sign-in, devices, admin, calendar, push), so
// the Go port can be run against them with OPENGYM_SERVER_BIN.
package main

import (
	"app/admin"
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
	"app/serve"
	"app/session"
	"app/trainerdash"
	"app/trainers"
)

func main() {
	serve.Run(session.Routes, platform.Routes, datasync.Routes, passwordroutes.Routes,
		passkeyroutes.Routes, devices.Routes, admin.Routes, oauthroutes.Routes, push.Routes,
		oidcroutes.Routes, integrations.Routes, library.Routes, mediaroutes.Routes,
		trainers.Routes, trainerdash.Routes)
}
