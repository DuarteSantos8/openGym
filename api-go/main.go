package main

import (
	"os"
	_ "time/tzdata" // profiles name IANA zones; images without zoneinfo still resolve them

	laravel "go.laravel.com"

	"app/adminsocket"
	"app/bootstrap"
	"app/routes"
	"app/serve"
)

func main() {
	// recover.js: a recovery code for a locked-out owner, asked of the running server.
	if len(os.Args) > 1 && os.Args[1] == "recover" {
		os.Exit(adminsocket.Run(os.Args[2:], os.Stdout, os.Stderr))
	}
	// Other console commands (route:list, ...) go through Laravel as usual.
	if len(os.Args) > 1 {
		opts := bootstrap.Options()
		opts.Routes = laravel.Routes{Bare: routes.All}
		laravel.Run(opts)
		return
	}
	serve.Run()
}
