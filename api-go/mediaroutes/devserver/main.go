// A dev server for the media and community-library routes, for the acceptance tests in api/test/
// (OPENGYM_SERVER_BIN). It mounts the finished packages those tests reach beyond this unit's routes
// (the session and /api/config, the sync push, the admin delete and the activity log), so a
// failure means a route this unit owns, not a missing mount.
//
//	go build -o devserver/devserver.exe ./mediaroutes/devserver
//	cd api && OPENGYM_SERVER_BIN=<abs path> node --test test/server-media.test.js
package main

import (
	"app/admin"
	"app/datasync"
	"app/library"
	"app/mediaroutes"
	"app/platform"
	"app/serve"
	"app/session"
)

func main() {
	serve.Run(mediaroutes.Routes, library.Routes, datasync.Routes, platform.Routes, admin.Routes, session.Routes)
}
