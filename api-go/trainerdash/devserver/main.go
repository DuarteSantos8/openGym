// Command devserver serves the dashboard's routes with the packages they stand on (trainers for
// the /api/sharing and /api/trainer ones, admin for the gyms, datasync for PUT /api/data, media
// for progress photos, platform and session for the rest), so
// api/test/server-trainer-dashboard.test.js can run against this package before the coordinator
// wires it into routes.All.
package main

import (
	"app/admin"
	"app/datasync"
	"app/mediaroutes"
	"app/platform"
	"app/serve"
	"app/session"
	"app/trainerdash"
	"app/trainers"
)

func main() {
	serve.Run(trainerdash.Routes, trainers.Routes, admin.Routes, datasync.Routes,
		mediaroutes.Routes, session.Routes, platform.Routes)
}
