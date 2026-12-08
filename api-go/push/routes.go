package push

import (
	"math"
	"strconv"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/pushmessages"
	"app/ratelimit"
)

// Routes registers the push routes of server.js (~3264-3367).
func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/push/public-key", publicKey)
	core.Handle(route, "POST /api/push/subscribe", subscribe)
	core.Handle(route, "GET /api/push/status", status)
	core.Handle(route, "POST /api/push/unsubscribe", unsubscribe)
	core.Handle(route, "POST /api/push/test", testPush)
	core.Handle(route, "POST /api/push/rest-timer", restTimerRoute)
	core.Handle(route, "POST /api/push/rest-timer/cancel", cancelRestTimerRoute)
}

func publicKey(r *web.Request) *web.Response {
	return core.JSON(200, core.Obj{"key": vapidPublic})
}

// subscribe is an upsert: the client re-sends its subscription on every boot (lib/push.js) so a row
// this instance lost comes back without anyone touching Settings, and the same endpoint sent again
// keeps its original `created`.
func subscribe(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	sub := core.Sub(body, "subscription")
	keys := core.Sub(sub, "keys")
	if !core.Truthy(sub["endpoint"]) || !core.Truthy(keys["p256dh"]) || !core.Truthy(keys["auth"]) {
		return core.Err(400, "invalid subscription")
	}
	if bad := endpointError(sub["endpoint"]); bad != "" {
		return core.Err(400, bad)
	}
	if bad := pushKeyError(keys["p256dh"]); bad != "" {
		return core.Err(400, bad)
	}
	if bad := pushKeyError(keys["auth"]); bad != "" {
		return core.Err(400, bad)
	}
	// Only the two keys the push protocol needs are kept: `sub` is caller-supplied and would
	// otherwise put arbitrary fields into db.json, which every admin route reads back out.
	stored := core.Obj{"p256dh": keys["p256dh"], "auth": keys["auth"]}
	endpoint := core.Str(sub, "endpoint")
	uid := core.Str(user, "id")
	deviceId := deviceIDOf(body["deviceId"])
	// A row filed under another account moves only for a caller that sends its keys: the endpoint
	// alone is a URL, and whoever learned it could otherwise take a device's alerts over.
	for _, s := range core.Records(core.Table("subs")) {
		if core.Str(s, "endpoint") == endpoint && core.Str(s, "userId") != uid && !sameKeys(core.Sub(s, "keys"), stored) {
			return core.Err(409, "this subscription belongs to another account")
		}
	}
	var prev core.Obj
	for _, s := range core.Records(core.Table("subs")) {
		if core.Str(s, "endpoint") == endpoint {
			prev = s
			break
		}
	}
	// No usable id in the request leaves the id the row already has: the request is a re-send, not
	// a request to forget which device the row is.
	storedDevice := deviceId
	if storedDevice == "" {
		storedDevice = core.Str(prev, "deviceId")
	}
	kept := core.Arr{}
	for _, s := range core.Records(core.Table("subs")) {
		if core.Str(s, "endpoint") != endpoint {
			kept = append(kept, s)
		}
	}
	// A browser holds one subscription per device, so this cap is far above real use. Without it a
	// single account could pile up endpoints without limit, each one a target sendPush would contact.
	mine := 0
	for _, s := range kept {
		if core.Str(s.(core.Obj), "userId") == uid {
			mine++
		}
	}
	if mine >= MAX_SUBS_PER_USER {
		drop := map[string]bool{}
		for _, s := range kept {
			m := s.(core.Obj)
			if core.Str(m, "userId") != uid || len(drop) >= mine-MAX_SUBS_PER_USER+1 {
				continue
			}
			drop[core.Str(m, "endpoint")] = true
		}
		rest := core.Arr{}
		for _, s := range kept {
			if !drop[core.Str(s.(core.Obj), "endpoint")] {
				rest = append(rest, s)
			}
		}
		kept = rest
	}
	created := prev["created"]
	if !core.Truthy(created) {
		created = core.ISO(core.NowMs())
	}
	row := core.Obj{"userId": uid, "endpoint": endpoint, "keys": stored, "created": created}
	if storedDevice != "" {
		row["deviceId"] = storedDevice
	}
	core.SetTable("subs", append(kept, row))
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	return core.JSON(200, core.Obj{"ok": true})
}

// status tells whether this instance still holds the caller's subscription for `endpoint`. The
// browser's side (PushManager.getSubscription) says nothing about ours, so Settings asks here
// before it shows "on".
func status(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	endpoint := r.URL.Query().Get("endpoint")
	for _, s := range core.Records(core.Table("subs")) {
		if core.Str(s, "userId") == core.Str(user, "id") && core.Str(s, "endpoint") == endpoint {
			var device any
			if d := core.Str(s, "deviceId"); d != "" {
				device = d
			}
			return core.JSON(200, core.Obj{"subscribed": true, "deviceId": device})
		}
	}
	return core.JSON(200, core.Obj{"subscribed": false})
}

func unsubscribe(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	endpoint, ok := body["endpoint"].(string)
	kept := core.Arr{}
	for _, s := range core.Table("subs") {
		m, isRecord := s.(core.Obj)
		if ok && isRecord && core.Str(m, "userId") == core.Str(user, "id") && core.Str(m, "endpoint") == endpoint {
			continue
		}
		kept = append(kept, s)
	}
	core.SetTable("subs", kept)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	return core.JSON(200, core.Obj{"ok": true})
}

func testPush(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	if res := pushThrottled(PUSH_TESTS, user); res != nil {
		return res
	}
	uid := core.Str(user, "id")
	sendPush(uid, pushmessages.TestPush(core.Str(core.ReadStateCached(uid), "lang")), "")
	return core.JSON(200, core.Obj{"ok": true})
}

func restTimerRoute(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	if res := pushThrottled(REST_TIMER_SETS, user); res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	// Validated before it is clamped: the clamp used to run first, which turned a missing or
	// unusable value into a 1-second push and made the 400 unreachable. Only a number or a string
	// is a number here, `Number()` on an object can throw.
	n := math.NaN()
	switch v := body["seconds"].(type) {
	case float64:
		n = v
	case string:
		// shortcut: JS Number() also reads "0x10"; no client sends that.
		n, _ = strconv.ParseFloat(strings.TrimSpace(v), 64)
	}
	if !(n >= 1) {
		return core.Err(400, "seconds required")
	}
	sec := int(math.Min(3600, math.Round(n)))
	var next any
	if s, ok := body["next"].(string); ok {
		next = s
	}
	uid := core.Str(user, "id")
	scheduleRestTimer(uid, deviceIDOf(body["deviceId"]), sec, core.Str(core.ReadStateCached(uid), "lang"), next)
	return core.JSON(200, core.Obj{"ok": true})
}

func cancelRestTimerRoute(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	cancelRestTimer(core.Str(user, "id"), deviceIDOf(body["deviceId"]))
	return core.JSON(200, core.Obj{"ok": true})
}

// pushThrottled is the per-account budget of a push route, or nil when this request may go on.
func pushThrottled(w *ratelimit.Window, user core.Obj) *web.Response {
	wait := w.Take(core.Str(user, "id"))
	if wait == 0 {
		return nil
	}
	return core.JSON(429,
		core.Obj{"error": "too many requests, try again later", "code": "locked", "retryAfter": wait},
		map[string]string{"Retry-After": strconv.Itoa(wait)})
}
