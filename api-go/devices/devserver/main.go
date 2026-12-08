// Command devserver serves the device routes (pairing, the watch relay, scoped tokens) beside the
// packages they stand on, so api/test/server-*.test.js can run against this package before the
// coordinator wires it into routes.All.
package main

import (
	"app/datasync"
	"app/devices"
	"app/platform"
	"app/serve"
	_ "app/services" // the coordinator's job in api.go: one sharing log, handed to platform
)

func main() {
	serve.Run(devices.Routes, platform.Routes, datasync.Routes)
}
