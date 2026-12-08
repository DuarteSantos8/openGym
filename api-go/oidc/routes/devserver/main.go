// Command devserver serves the OIDC routes with the packages api/test/server-oidc.test.js reaches
// for: the sign-in and sign-up routes (the OIDC_ONLY check), sessions (/api/me, /api/config,
// /api/logout), devices (the provider proof) and datasync (PUT /api/data).
package main

import (
	"app/datasync"
	"app/devices"
	"app/oidc/routes"
	"app/passkeyroutes"
	"app/passwordroutes"
	"app/platform"
	"app/serve"
	"app/session"
)

func main() {
	serve.Run(oidcroutes.Routes, platform.Routes, session.Routes, passkeyroutes.Routes,
		passwordroutes.Routes, devices.Routes, datasync.Routes)
}
