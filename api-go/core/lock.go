package core

import (
	"sync"

	"go.laravel.com/web"
)

// Mu is the event loop. Node runs one handler at a time between awaits, and server.js leans on
// that everywhere: db.json, the state files and every in-memory map are read and changed without
// locks. The Go port keeps the same model: each route runs holding Mu (Router wraps every handler),
// background timers take it too, and a handler that waits on the network or the disk for long
// (an outbound HTTP call, a big upload, a child process) releases it around that wait with Yield,
// exactly where the Node code has an `await`.
var Mu sync.Mutex

// Yield runs f without Mu, then takes Mu back: the port of an `await` inside a handler. Anything
// read from DB or a state file before Yield may be stale after it; read again, as Node code
// after an await must.
func Yield(f func()) {
	Mu.Unlock()
	defer Mu.Lock()
	f()
}

// Locked runs f holding Mu: for timers and goroutines that start outside a request. A panic is
// logged rather than killing the process, as a request's panic becomes a 500.
func Locked(f func()) {
	Mu.Lock()
	defer Mu.Unlock()
	defer func() {
		if p := recover(); p != nil {
			LogError("background", p)
		}
	}()
	f()
}

func locked(h web.Handler) web.Handler {
	return func(r *web.Request) *web.Response {
		Mu.Lock()
		defer Mu.Unlock()
		return h(r)
	}
}
