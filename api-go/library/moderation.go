// Moderation of the community library (docs/dev/SHARED-LIBRARY-API.md, library design 6): reports
// that hide an item by themselves, and the admin's approve, hide, restore, remove and ban. Every
// admin action needs a short reason and lands in the activity log (`shared.*`). Removing is the one
// place the server reaches into other people's upload folders, and only for the files an import of
// that very item copied there (the item's own importer list, never a search, and never a file they
// had already).
package library

import (
	"math"

	"app/core"
)

// ReportReasons is REPORT_REASONS: why a person may report a shared item.
var ReportReasons = []string{"spam", "offensive", "not-theirs", "licensed", "personal", "other"}

// moderationActions is ACTIONS: what an admin may do to an item (the routes file in this package
// validates a body's action against it).
var moderationActions = []string{"approve", "hide", "restore", "remove"}

// AutoHide answers, after a report: should the item step out of sight until an admin looks? Reports
// from different people since the last review count; one "licensed material" report is enough.
// Mutates it and returns whether it went pending.
func AutoHide(it core.Obj, cfg Config) bool {
	if core.Str(it, "status") != "live" {
		return false
	}
	mod := core.Sub(it, "mod")
	since := 0.0
	switch core.Str(mod, "action") {
	case "approve", "restore", "unban":
		if at, ok := mod["at"].(float64); ok {
			since = at
		} else {
			since = math.Inf(1) // mod.at undefined in the JS: no report is after it
		}
	}
	people := map[string]struct{}{}
	licensed := false
	for _, r := range core.Records(it["reports"]) {
		if core.Num(r, "at") <= since {
			continue
		}
		people[core.Str(r, "by")] = struct{}{}
		if core.Str(r, "reason") == "licensed" {
			licensed = true
		}
	}
	if len(people) >= cfg.Autohide || licensed {
		reason := "reports"
		if licensed {
			reason = "licensed"
		}
		it["status"] = "pending"
		it["mod"] = core.Obj{"by": nil, "at": core.NowMs(), "action": "auto-hide", "reason": reason}
		return true
	}
	return false
}

// Not ported here: moderationRoutes (HTTP), which the later routes unit of this package owns. Its
// three routes and what each needs, from api/library/moderation.js:
//
//	GET  /api/admin/shared?status=&reported=1&type=&owner=
//	     store.all(), perms.can(user, 'library:moderate', {item}), isAdmin, forClient(full), the
//	     counts and the 200-row cap; 403 'forbidden' when nothing is moderatable.
//	POST /api/admin/shared/{id}   { action, reason }
//	     store.get/update, perms.can, removeItem (store.blockHashes, store.drop, media.dropFile per
//	     importer and it.copies, log.append), audit('shared.<action>').
//	POST /api/admin/users/{uid}/sharing   { banned, reason }
//	     requireAdmin, userById, saveDb, store.batch, audit('shared.ban'|'shared.unban').
//
// All three sit behind modGuard: cfg.On else 404 'sharing-off', readSession else 401, then the
// 'admin.gyms' budget (429 'rate-limited' with Retry-After).
