// Command devserver serves the password routes together with the packages their acceptance tests
// talk to (the shared auth layer, the session routes, passkeys, the admin dashboard, devices and
// sync), for api/test/server-password, server-email, server-first-user-admin, server-db-unreadable
// and server-anon-flood.
package main

import (
	"app/admin"
	"app/datasync"
	"app/devices"
	"app/passkeyroutes"
	"app/passwordroutes"
	"app/platform"
	"app/serve"
	"app/session"
)

func main() {
	serve.Run(platform.Routes, session.Routes, passkeyroutes.Routes, admin.Routes, devices.Routes,
		datasync.Routes, passwordroutes.Routes)
}
