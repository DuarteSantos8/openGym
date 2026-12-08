// The one route this package owns: the live-workout heartbeat (server.js POST /api/activity).

package platform

import (
	"strconv"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
)

// Routes registers this package's routes.
func Routes(route *routing.Router) {
	core.Handle(route, "POST /api/activity", activity)
}

// activity is the live-workout heartbeat: the client pings while a workout is on screen;
// { active: false } drops it, except with reason `hidden`, which marks it away (see
// PresenceHiddenGrace). `navigated`, `closed`, and no reason at all (older clients) drop it at
// once.
func activity(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	now := core.NowMs()
	switch {
	case core.Truthy(body["active"]):
		// A fresh row, which also clears any hidden mark.
		presence[uid] = core.Obj{
			"name":      clip(core.Text(body["name"]), 60),
			"exIdx":     numOrZero(body["exIdx"]),
			"exTotal":   numOrZero(body["exTotal"]),
			"setsDone":  numOrZero(body["setsDone"]),
			"setsTotal": numOrZero(body["setsTotal"]),
			"startedAt": numOrTime(body["startedAt"], now),
			"updatedAt": now,
		}
	case core.Str(body, "reason") == "hidden":
		// The first mark stands: a repeat without a heartbeat between cannot stretch the grace.
		if p := presence[uid]; p != nil {
			if _, has := p["hiddenAt"]; !has {
				p["hiddenAt"] = now
			}
		}
	default:
		delete(presence, uid)
	}
	return core.JSON(200, core.Obj{"ok": true})
}

// numOrZero is `+v || 0`: a number, a numeric string or a bool as JavaScript's unary plus gives
// it, else 0 (NaN and zero both fall back).
func numOrZero(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case string:
		if n, err := strconv.ParseFloat(strings.TrimSpace(x), 64); err == nil {
			return n
		}
	case bool:
		if x {
			return 1
		}
	}
	return 0
}

// numOrTime is `+v || now`: what the client says the workout started, else the server's clock.
func numOrTime(v any, now float64) float64 {
	if n := numOrZero(v); n != 0 {
		return n
	}
	return now
}
