package main

import (
	"app/admin"
	"app/datasync"
	"app/devices"
	"app/integrations"
	"app/library"
	"app/mediaroutes"
	"app/oauthroutes"
	"app/passkeyroutes"
	"app/passwordroutes"
	"app/platform"
	"app/push"
	"app/serve"
	"app/session"
	"app/trainerdash"
	"app/trainers"
)

// passkeyroutes is under test; the rest are the routes its acceptance tests reach for (signing in
// and out, the account delete, pairing a phone).
func main() {
	serve.Run(passkeyroutes.Routes, platform.Routes, session.Routes, passwordroutes.Routes, datasync.Routes,
		devices.Routes, admin.Routes, oauthroutes.Routes, push.Routes, integrations.Routes, library.Routes,
		mediaroutes.Routes, trainers.Routes, trainerdash.Routes)
}
