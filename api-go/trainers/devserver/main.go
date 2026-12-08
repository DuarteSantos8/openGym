// The dev server: this package's routes, plus the /api/config and /api/admin/user* routes the
// acceptance test reads, for running api/test/server-trainers.test.js against the Go port
// (OPENGYM_SERVER_BIN). The dashboard's routes belong to another unit.
package main

import (
	"app/admin"
	"app/datasync"
	"app/platform"
	"app/serve"
	"app/session"
	"app/trainers"
)

func main() {
	serve.Run(trainers.Routes, session.Routes, admin.Routes, datasync.Routes, platform.Routes)
}
