// Package devices ports the three ways a program or a device gets its own way in to a profile:
// pairing a phone (a code minted in the browser, server.js POST /api/pair/create and
// /api/pair/redeem), the watch relay's routes (watch-relay.js, docs/ZEPP_OS.md) and scoped API
// tokens (tokens.js, docs/API_TOKENS.md).
//
// The stores behind them are not here: the phone pairing codes are platform.NewPairing/
// TakePairing, the watch links and the mailbox are package watchrelay, and the scope rules are
// package tokens. This package holds what server.js kept beside its routes: the watch pairing
// code map (in memory, hashed, one per profile, ten minutes) and the routes themselves, with
// their throttles, audits and files.
package devices

import (
	"time"

	"go.laravel.com/routing"

	"app/core"
	"app/platform"
	"app/watchrelay"
)

// watchCodes is server.js's watchCodes: pair -> sha256 of the code, dropped on a restart.
var watchCodes = watchrelay.Codes{}

func init() {
	// A profile that goes takes its pending codes with it, through the account helpers.
	platform.WatchCodesDropper = func(uid string) { watchrelay.DropWatchCodes(watchCodes, uid) }
	core.OnStart(func() error {
		watchCodes = watchrelay.Codes{}
		// The map only holds codes for ten minutes, and taking one already drops expired entries;
		// the sweep is what keeps a flood of requests for codes from growing it for those minutes.
		go func() {
			t := time.NewTicker(time.Minute)
			defer t.Stop()
			for range t.C {
				core.Locked(sweepWatchCodes)
			}
		}()
		return nil
	})
}

func sweepWatchCodes() {
	now := core.NowMs()
	for k, v := range watchCodes {
		if v.Exp <= now {
			delete(watchCodes, k)
		}
	}
}

// Routes registers the device routes: phone pairing, the watch relay, and (unless API_TOKENS is
// off, as server.js builds them conditionally) the scoped token routes.
func Routes(route *routing.Router) {
	core.Handle(route, "POST /api/pair/create", pairCreate)
	core.Handle(route, "POST /api/pair/redeem", pairRedeem)

	core.Handle(route, "POST /api/watch/pair", watchPair)
	core.Handle(route, "POST /api/watch/redeem", watchRedeem)
	core.Handle(route, "GET /api/watch/links", watchLinks)
	core.Handle(route, "POST /api/watch/unlink", watchUnlink)
	core.Handle(route, "PUT /api/watch/snapshot", watchSnapshot)
	core.Handle(route, "GET /api/watch/events", watchEvents)
	core.Handle(route, "POST /api/watch/ack", watchAck)
	core.Handle(route, "GET /api/watch/box", watchBoxGet)
	core.Handle(route, "POST /api/watch/box", watchBoxPost)

	if core.APITokens {
		core.Handle(route, "GET /api/tokens", tokenList)
		core.Handle(route, "POST /api/tokens", tokenCreate)
		core.Handle(route, "POST /api/tokens/revoke", tokenRevoke)
		core.Handle(route, "GET /api/token/me", tokenMe)
		core.Handle(route, "GET /api/token/data", tokenData)
		core.Handle(route, "GET /api/token/data/rev", tokenDataRev)
		core.Handle(route, "PUT /api/token/data", tokenDataPut)
	}
}
