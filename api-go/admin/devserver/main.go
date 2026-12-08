// Command devserver serves the admin routes with the packages they stand on (platform for
// sessions and presence, datasync for the last-sync number and GET /api/data), so
// api/test/server-*.test.js can run against this package before the coordinator wires it into
// routes.All.
package main

import (
	"app/admin"
	"app/datasync"
	"app/platform"
	"app/serve"
)

func main() { serve.Run(admin.Routes, platform.Routes, datasync.Routes) }
