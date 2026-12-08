package devices

import (
	"os"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/platform"
	"app/watchrelay"
)

// watchLinkFor is the watch link a request carries (`Authorization: Bearer ogw_...`), or nil.
// Never a session: an account that may not sign in, or whose sessions were all ended since, has
// no live links either.
func watchLinkFor(r *web.Request) core.Obj {
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return nil
	}
	link := watchrelay.FindWatchLink(core.DB, strings.TrimSpace(auth[7:]), func(uid string) (float64, bool) {
		u := core.UserByID(uid)
		if u == nil || core.Truthy(u["disabled"]) {
			return 0, false
		}
		return core.SessionVersion(u), true
	}, core.NowMs())
	if link != nil && watchrelay.TouchWatchLink(link, core.NowMs()) {
		_ = core.SaveDB()
	}
	return link
}

// watchPair: a signed-in device asks for a code; the Zepp app's settings page for openGym
// redeems it for a watch token, and from then on the page and the watch's Side Service meet in
// this profile's mailbox. A watch token opens the two /api/watch/box routes and nothing else, so
// a session is all that minting one asks; "sign out everywhere" and a new password end every
// watch link with the sessions (their version).
func watchPair(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	code, exp := watchrelay.CreateWatchCode(watchCodes, core.Str(user, "id"), core.NowMs())
	platform.Audit(r, "auth.watch.pair", core.Obj{"user": user})
	return core.JSON(200, core.Obj{"code": code, "exp": exp})
}

func watchRedeem(r *web.Request) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if res := platform.AddressPaused(r, "watch"); res != nil {
		return res
	}
	uid, ok := watchrelay.TakeWatchCode(watchCodes, core.Text(body["code"]), core.NowMs())
	var user core.Obj
	if ok {
		user = core.UserByID(uid)
	}
	if user == nil || core.Truthy(user["disabled"]) {
		platform.StrikeAddress(r, "watch")
		platform.AuditFail(r, "auth.watch.fail", core.Obj{"ok": false, "msg": "code-invalid"})
		return core.JSON(400, core.Obj{"error": "invalid or expired code", "code": "pair-invalid"})
	}
	token, link := watchrelay.CreateWatchLink(core.DB, core.Str(user, "id"), core.SessionVersion(user),
		core.Text(body["name"]), core.NowMs())
	_ = core.SaveDB()
	platform.Audit(r, "auth.watch.ok", core.Obj{"user": user, "msg": core.Str(link, "name")})
	return core.JSON(200, core.Obj{
		"token": token,
		"id":    core.Str(link, "id"),
		"name":  core.Str(user, "name"),
	})
}

func watchLinks(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	return core.JSON(200, core.Obj{"links": watchrelay.ListWatchLinks(core.DB, core.Str(user, "id"))})
}

func watchUnlink(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	if watchrelay.DropWatchLinks(core.DB, uid, core.Text(body["id"])) {
		_ = core.SaveDB()
	}
	// The last watch gone: nothing is left to read the mailbox.
	if len(watchrelay.ListWatchLinks(core.DB, uid)) == 0 {
		_ = os.Remove(core.WatchFile(uid)) // already gone is the usual case
	}
	platform.Audit(r, "auth.watch.unlink", core.Obj{"user": user})
	return core.JSON(200, core.Obj{"ok": true, "links": watchrelay.ListWatchLinks(core.DB, uid)})
}

// watchSnapshot is the page's side: its snapshot for the watches.
func watchSnapshot(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	if len(watchrelay.ListWatchLinks(core.DB, uid)) == 0 {
		return core.JSON(409, core.Obj{"error": "no watch paired", "code": "no-watch"})
	}
	box := watchrelay.ReadBox(uid)
	if !watchrelay.PutSnapshot(box, body["json"], core.NowMs()) {
		return core.Err(400, "not a snapshot")
	}
	if err := watchrelay.WriteBox(uid, box); err != nil {
		return core.Fail(err)
	}
	return core.JSON(200, core.Obj{"ok": true})
}

// watchEvents is what the watches sent, for the page.
func watchEvents(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	uid := core.Str(user, "id")
	links := watchrelay.ListWatchLinks(core.DB, uid)
	seen := float64(0)
	for _, l := range links {
		o, _ := l.(core.Obj)
		if n := core.Num(o, "seen"); n > seen {
			seen = n
		}
	}
	events := core.Arr{}
	if len(links) > 0 {
		events = watchrelay.QueuedEvents(watchrelay.ReadBox(uid), core.NowMs())
	}
	return core.JSON(200, core.Obj{"events": events, "paired": len(links), "seen": seen})
}

func watchAck(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	box := watchrelay.ReadBox(uid)
	if watchrelay.AckEvents(box, body["ids"]) {
		if err := watchrelay.WriteBox(uid, box); err != nil {
			return core.Fail(err)
		}
	}
	return core.JSON(200, core.Obj{"ok": true})
}

// watchBoxGet is the watch's side (its Side Service, with the watch token): the snapshot.
func watchBoxGet(r *web.Request) *web.Response {
	link := watchLinkFor(r)
	if link == nil {
		return core.JSON(401, core.Obj{"error": "not paired", "code": "watch-unpaired"})
	}
	box := watchrelay.ReadBox(core.Str(link, "userId"))
	return core.JSON(200, core.Obj{"json": box["snapshot"], "at": box["snapAt"]})
}

func watchBoxPost(r *web.Request) *web.Response {
	link := watchLinkFor(r)
	if link == nil {
		return core.JSON(401, core.Obj{"error": "not paired", "code": "watch-unpaired"})
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	// The account (and with it this link) may be gone, and its mailbox must stay gone.
	if watchLinkFor(r) == nil {
		return core.JSON(401, core.Obj{"error": "not paired", "code": "watch-unpaired"})
	}
	uid := core.Str(link, "userId")
	box := watchrelay.ReadBox(uid)
	accepted := watchrelay.PushEvents(box, body["events"], core.NowMs())
	if len(accepted) > 0 {
		if err := watchrelay.WriteBox(uid, box); err != nil {
			return core.Fail(err)
		}
	}
	return core.JSON(200, core.Obj{"accepted": accepted, "json": box["snapshot"], "at": box["snapAt"]})
}
