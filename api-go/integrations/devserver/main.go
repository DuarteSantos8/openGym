// The dev server: this package's routes, plus the sync routes a device pushes a workout through
// (the state-write hook is how a connection hears about it) and /api/config, for running
// api/test/server-*.test.js against the Go port (OPENGYM_SERVER_BIN).
package main

import (
	"app/datasync"
	"app/integrations"
	"app/platform"
	"app/serve"
	"app/session"
)

func main() { serve.Run(integrations.Routes, session.Routes, datasync.Routes, platform.Routes) }
