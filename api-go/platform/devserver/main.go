// The dev server: this package's routes only, for running api/test/server-*.test.js against the
// Go port (OPENGYM_SERVER_BIN).
package main

import (
	"app/platform"
	"app/serve"
)

func main() { serve.Run(platform.Routes) }
