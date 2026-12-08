// Command devserver serves only the datasync routes, so api/test/server-*.test.js can run against
// this package before the coordinator wires it into routes.All.
package main

import (
	"app/datasync"
	"app/serve"
)

func main() { serve.Run(datasync.Routes) }
