// The dev server for this package's acceptance tests: only the routes this package owns plus the
// finished packages the JS tests around it also touch (sessions come from core.MakeSession in the
// Go feature tests; the Node tests mint their own cookies).
package main

import (
	"app/datasync"
	"app/devices"
	"app/oauthroutes"
	"app/platform"
	"app/serve"
)

func main() {
	serve.Run(platform.Routes, datasync.Routes, devices.Routes, oauthroutes.Routes)
}
