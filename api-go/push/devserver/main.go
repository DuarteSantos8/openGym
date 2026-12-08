// Command devserver serves only the push routes (plus the platform and datasync routes the api
// tests they run need), so api/test/server-*.test.js can run against this package before the
// coordinator wires it into routes.All.
package main

import (
	"app/datasync"
	"app/platform"
	"app/push"
	"app/serve"
	"app/session"
)

func main() { serve.Run(push.Routes, platform.Routes, datasync.Routes, session.Routes) }
