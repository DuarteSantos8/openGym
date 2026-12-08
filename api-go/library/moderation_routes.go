// The HTTP half of api/library/moderation.js: the admin's list, approve, hide, restore, remove,
// and the sharing ban. Every action needs a short reason and lands in the activity log
// (`shared.*`). Removing is the one place the server reaches into other people's upload folders,
// and only for the files an import of that very item copied there.
package library

import (
	"regexp"
	"sort"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/media"
	"app/sharelog"
)

// uidRe is the dispatcher's /^[A-Za-z0-9_-]{1,64}$/ for the person a ban names.
var uidRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// moderationRoutes are the routes of api/library/moderation.js.
func moderationRoutes(route *routing.Router) {
	// Admins, and a gym's leads for that gym's items (permissions.js library:moderate). The id
	// and uid formats are part of the route, as server.js's dispatcher regexes are.
	itemID := func(v string) bool { return ItemIDRe.MatchString(v) }
	person := func(v string) bool { return uidRe.MatchString(v) }
	core.Handle(route, "GET /api/admin/shared", guard("admin.gyms", modList))
	core.Handle(route, "POST /api/admin/shared/{id}", byPath("id", itemID, guard("admin.gyms", modAction)))
	core.Handle(route, "POST /api/admin/users/{uid}/sharing", byPath("uid", person, sharingBan))
}

// nameOf is nameOf(uid): the person's current name, or "".
func nameOf(uid string) string {
	if uid == "" {
		return ""
	}
	return core.Str(core.UserByID(uid), "name")
}

// modView is modView(it, viewer): the item in full, with the moderation's own fields.
func modView(it core.Obj, viewer core.Obj) core.Obj {
	out := forClient(it, viewer, true)
	owner := core.UserByID(core.Str(it, "owner"))
	banned := false
	if owner != nil {
		banned = core.Bool(core.Sub(owner, "share"), "banned")
	}
	reports := core.Arr{}
	for _, r := range core.Records(it["reports"]) {
		reports = append(reports, core.Obj{
			"by": nameOf(core.Str(r, "by")), "reason": r["reason"], "note": r["note"], "at": r["at"],
		})
	}
	var mod any
	if m := core.Sub(it, "mod"); m != nil {
		mod = core.Obj{"by": nameOf(core.Str(m, "by")), "at": m["at"], "action": m["action"], "reason": m["reason"]}
	}
	var consent any
	if c := core.Sub(it, "consent"); c != nil {
		consent = core.Obj{"v": c["v"], "at": c["at"]}
	}
	out["owner"] = core.Obj{"id": it["owner"], "name": nameOf(core.Str(it, "owner")), "banned": banned}
	out["reports"] = reports
	out["importers"] = len(core.List(it, "importers"))
	out["mod"] = mod
	out["consent"] = consent
	return out
}

// modList is GET /api/admin/shared: what this moderator may act on, most reported first.
func modList(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	q := r.URL.Query()
	status := q.Get("status")
	reported := q.Get("reported") == "1"
	typ := q.Get("type")
	owner := q.Get("owner")
	mine := core.Arr{}
	for _, it := range core.Records(Default().All()) {
		if can(user, "library:moderate", core.Obj{"item": it}).OK {
			mine = append(mine, it)
		}
	}
	if len(mine) == 0 && !core.IsAdmin(user) {
		return core.JSON(403, core.Obj{"error": "forbidden", "code": "forbidden"}), nil
	}
	rows := core.Arr{}
	for _, iv := range mine {
		it := iv.(core.Obj)
		if status != "" && core.Str(it, "status") != status {
			continue
		}
		if reported && len(core.List(it, "reports")) == 0 {
			continue
		}
		if typ != "" && core.Str(it, "type") != typ {
			continue
		}
		if owner != "" && core.Str(it, "owner") != owner {
			continue
		}
		rows = append(rows, it)
	}
	sortByReports(rows)
	if len(rows) > 200 {
		rows = rows[:200]
	}
	items := core.Arr{}
	for _, it := range rows {
		items = append(items, modView(it.(core.Obj), user))
	}
	reportedCount, pending := 0, 0
	for _, iv := range mine {
		it := iv.(core.Obj)
		st := core.Str(it, "status")
		if st != "removed" {
			mod := core.Sub(it, "mod")
			for _, rv := range core.Records(it["reports"]) {
				if mod == nil || core.Num(rv, "at") > core.Num(mod, "at") {
					reportedCount++
					break
				}
			}
		}
		if st == "pending" {
			pending++
		}
	}
	return core.JSON(200, core.Obj{
		"items":  items,
		"counts": core.Obj{"reported": reportedCount, "pending": pending, "all": len(mine)},
		"review": cfg.Review,
	}), nil
}

// sortByReports is (b.reports.length - a.reports.length) || b.updatedAt - a.updatedAt.
func sortByReports(rows core.Arr) {
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i].(core.Obj), rows[j].(core.Obj)
		an, bn := len(core.List(a, "reports")), len(core.List(b, "reports"))
		if an != bn {
			return bn < an
		}
		return core.Num(b, "updatedAt") < core.Num(a, "updatedAt")
	})
}

// modAction is POST /api/admin/shared/{id}: approve, hide, restore or remove.
func modAction(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	id := r.PathValue("id")
	if !ItemIDRe.MatchString(id) {
		return core.NotFound(r), nil
	}
	it := Default().Get(id)
	if it == nil {
		return core.JSON(404, noSuchItem), nil
	}
	if res := can(user, "library:moderate", core.Obj{"item": it}); !res.OK {
		return core.JSON(403, core.Obj{"error": "forbidden", "code": "forbidden"}), nil
	}
	action := ""
	if s, ok := body["action"].(string); ok && hasType(moderationActions, s) {
		action = s
	}
	if action == "" {
		return core.JSON(400, core.Obj{"error": "approve, hide, restore or remove", "code": "bad-action"}), nil
	}
	reason := cleanReason(body["reason"])
	if reason == "" {
		return core.JSON(400, core.Obj{"error": "a short reason, please", "code": "reason-needed"}), nil
	}
	if core.Str(it, "status") == "removed" {
		return core.JSON(409, core.Obj{"error": "that one is gone already", "code": "removed"}), nil
	}
	if core.Str(it, "status") == "withdrawn" && action != "remove" {
		return core.JSON(409, core.Obj{"error": "the owner stopped sharing it", "code": "withdrawn"}), nil
	}
	copies := 0
	Default().Update(id, func(x core.Obj) {
		if action == "remove" {
			copies = removeItem(x, user, reason)
			return
		}
		if action == "approve" || action == "restore" {
			x["status"] = "live"
		}
		if action == "hide" {
			x["status"] = "hidden"
		}
		x["mod"] = core.Obj{"by": core.Str(user, "id"), "at": core.NowMs(), "action": action, "reason": reason}
		x["rev"] = core.Num(x, "rev") + 1
	})
	target := core.UserByID(core.Str(it, "owner"))
	if target == nil {
		target = core.Obj{"id": it["owner"], "name": ""}
	}
	core.Audit(r, "shared."+action, core.Obj{"user": user, "target": target,
		"msg": jsSlice(id+" "+reason, 120)})
	out := core.Obj{"status": it["status"], "item": modView(it, user)}
	if action == "remove" {
		out["copiesRemoved"] = copies
	}
	return core.JSON(200, out), nil
}

// removeItem is removeItem(it, admin, reason): the bytes go from the shared folder, from every
// importer's folder, and the hashes are blocked for good. Answers how many copies went.
func removeItem(it core.Obj, admin core.Obj, reason string) int {
	hashes := stringsOf(core.List(it, "media"))
	Default().BlockHashes(hashes, "removed")
	// A file another live item still names goes too: blocked bytes are never served again.
	for _, h := range hashes {
		Default().Drop(h)
	}
	copies := 0
	// Only what an import copied (it.copies), never a file they had already: that upload is
	// theirs. An importer from before that list keeps the old rule: every file of the item.
	cps, _ := it["copies"].(core.Obj)
	for _, iv := range core.List(it, "importers") {
		uid, _ := iv.(string)
		mine, listed := cps[uid].([]any)
		for _, h := range hashes {
			if listed && !containsAny(core.Arr(mine), h) {
				continue
			}
			if ok, err := media.Default().DropFile(uid, h); err == nil && ok {
				copies++
			}
		}
	}
	it["status"] = "removed"
	it["payload"] = nil
	it["mod"] = core.Obj{"by": core.Str(admin, "id"), "at": core.NowMs(), "action": "remove", "reason": reason}
	logAppend(core.Str(it, "owner"), sharelog.Event{Ev: "library.removed",
		Msg: core.Str(it, "type") + ": " + core.Str(it, "title")})
	return copies
}

// sharingBan is POST /api/admin/users/{uid}/sharing: sharing paused or resumed for one person.
// Their live items step out of sight with it and come back with the unban; what an admin hid for
// another reason stays hidden, and pending ones keep their status.
func sharingBan(r *web.Request) *web.Response {
	cfg := LibraryConfig()
	if !cfg.On {
		return sharingOff()
	}
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	if wait := take("admin.gyms", admin); wait > 0 {
		return rateLimited(wait)
	}
	uid := r.PathValue("uid")
	if !uidRe.MatchString(uid) {
		return core.NotFound(r)
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	u := core.UserByID(uid)
	if u == nil {
		return core.JSON(404, core.Obj{"error": "no such user", "code": "not-found"})
	}
	if core.Str(u, "id") == core.Str(admin, "id") {
		return core.JSON(400, core.Obj{"error": "not on yourself", "code": "self"})
	}
	banned, _ := body["banned"].(bool)
	reason := cleanReason(body["reason"])
	if banned && reason == "" {
		return core.JSON(400, core.Obj{"error": "a short reason, please", "code": "reason-needed"})
	}
	t := core.NowMs()
	if banned {
		u["share"] = core.Obj{"banned": true, "bannedAt": t, "reason": reason}
	} else {
		delete(u, "share")
	}
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	n := 0
	Default().Batch(func(items core.Arr) {
		for _, it := range core.Records(items) {
			if core.Str(it, "owner") != core.Str(u, "id") {
				continue
			}
			st := core.Str(it, "status")
			mod := core.Sub(it, "mod")
			if banned && st == "live" {
				it["status"] = "hidden"
				it["mod"] = core.Obj{"by": core.Str(admin, "id"), "at": t, "action": "ban", "reason": reason}
				n++
			}
			if !banned && st == "hidden" && core.Str(mod, "action") == "ban" {
				it["status"] = "live"
				it["mod"] = core.Obj{"by": core.Str(admin, "id"), "at": t, "action": "unban", "reason": reason}
				n++
			}
		}
	})
	ev := "shared.unban"
	if banned {
		ev = "shared.ban"
	}
	core.Audit(r, ev, core.Obj{"user": admin, "target": u, "msg": reason})
	return core.JSON(200, core.Obj{"banned": banned, "items": n})
}

// cleanReason is String(v || ”).replace(control characters, ' ').trim().slice(0, 200).
func cleanReason(v any) string {
	s := ""
	if core.Truthy(v) {
		s = core.Text(v)
	}
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, s)
	return jsSlice(strings.TrimSpace(s), 200)
}
