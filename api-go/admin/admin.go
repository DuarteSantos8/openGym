// Package admin is the admin dashboard's half of server.js (~3388-3640): who exists and how much
// they have, the drill-down into one profile, recovery codes, disabling and deleting accounts,
// the admin and owner roles, invite codes, and the activity log.
//
// It is the security-critical surface: what an admin may read of another profile is settled by
// permissions (ADMIN_DATA_VIEW) and nothing else, the owner is the only one who changes admins
// and can never be demoted or deleted from here, and every look and every change is audited.
package admin

import (
	"crypto/rand"
	"encoding/hex"
	"math"
	"os"
	"strconv"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/datasync"
	"app/devicelink"
	"app/platform"
	"app/services"
	"app/sharelog"
)

// Routes registers the admin dashboard's routes.
func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/admin/users", adminUsers)
	core.Handle(route, "GET /api/admin/user", adminUser)
	core.Handle(route, "POST /api/admin/user/recovery", userRecovery)
	core.Handle(route, "POST /api/admin/user/disable", userDisable)
	core.Handle(route, "POST /api/admin/user/delete", userDelete)
	core.Handle(route, "POST /api/admin/user/role", userRole)
	core.Handle(route, "POST /api/admin/owner", ownerHandover)
	core.Handle(route, "GET /api/admin/invites", inviteList)
	core.Handle(route, "POST /api/admin/invites/new", inviteNew)
	core.Handle(route, "POST /api/admin/invites/revoke", inviteRevoke)
	core.Handle(route, "GET /api/admin/audit", auditList)
	core.Handle(route, "POST /api/admin/audit/clear", auditClear)
}

/* ---------- admin dashboard ---------- */

// adminUsers is one row per user, cheap enough for a personal instance (StateSummary reads a file
// only when it changed). Operational numbers only: how much is there, when it last synced,
// whether pushes work. With ADMIN_DATA_VIEW on it also says when each person last trained and
// what they are training right now, as it did before 1.4.5, and that look is in the activity log.
func adminUsers(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	view := core.AdminDataView
	rows := make(core.Arr, 0, len(core.Users()))
	for _, u := range core.Users() {
		uid := core.Str(u, "id")
		S := core.ReadState(uid)
		if S == nil {
			S = core.Obj{}
		}
		workouts := core.Records(S["workouts"])
		var last core.Obj
		if len(workouts) > 0 {
			last = workouts[len(workouts)-1]
		}
		live := platform.LivePresence(uid)
		row := core.Obj{}
		pick(row, u, "id", "name")
		row["created"] = orNull(u["created"])
		row["disabled"] = core.Truthy(u["disabled"])
		row["admin"] = core.IsAdmin(u)
		row["owner"] = core.IsOwner(u)
		row["invitedBy"] = orNull(u["invitedBy"])
		row["workouts"] = float64(len(workouts))
		if view {
			if last == nil {
				row["lastWorkout"] = nil
			} else if d, has := last["d"]; has {
				row["lastWorkout"] = d
			}
		}
		row["lastSync"] = datasync.LastSyncOf(u, S)
		row["hasPush"] = hasPush(uid)
		// Training right now is a fact about the server's load; which routine and how far along
		// is theirs.
		switch {
		case live == nil:
			row["live"] = nil
		case view:
			row["live"] = live
		default:
			row["live"] = core.Obj{"startedAt": live["startedAt"]}
		}
		// The sign-in e-mail is an admin's to see (to hand out a reset code, to tell two profiles
		// apart), and only while the instance takes passwords at all.
		if core.PasswordLogin {
			row["password"] = platform.HasPassword(u)
			row["email"] = orNull(u["email"])
		}
		rows = append(rows, row)
	}
	if view {
		platform.Audit(r, "admin.data-view", core.Obj{"user": admin, "msg": "user list"})
	}
	body := core.Obj{
		"users":       rows,
		"invite_only": core.InviteOnly,
		"data_view":   view,
		"now":         core.NowMs(),
	}
	if core.Trainers {
		body["trainers"] = true
	}
	if core.PasswordLogin {
		body["password_login"] = true
	}
	return core.JSON(200, body)
}

// adminUser is the drill-down for one user. Without ADMIN_DATA_VIEW: counts, storage and roles,
// never a workout or a weigh-in. With it: the full workout history and body-weight log as before
// 1.4.5, and the look is written to the activity log and to the member's own sharing log.
func adminUser(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	u := core.UserByID(r.URL.Query().Get("id"))
	if u == nil {
		return core.Err(404, "no such user")
	}
	uid := core.Str(u, "id")
	S := core.ReadState(uid)
	if S == nil {
		S = core.Obj{}
	}
	var bytes float64
	if st, err := os.Stat(core.StateFile(uid)); err == nil {
		bytes = float64(st.Size())
	}
	user := core.Obj{}
	pick(user, u, "id", "name")
	user["created"] = orNull(u["created"])
	user["disabled"] = core.Truthy(u["disabled"])
	user["admin"] = core.IsAdmin(u)
	user["owner"] = core.IsOwner(u)
	user["invitedBy"] = orNull(u["invitedBy"])
	// Only on an instance with password sign-in: whether they have one, and until when an unused
	// reset code is good.
	if core.PasswordLogin {
		user["password"] = platform.HasPassword(u)
		user["email"] = orNull(u["email"])
		var resetUntil any
		if pwReset := core.Sub(u, "pwReset"); core.Num(pwReset, "exp") > core.NowMs() {
			resetUntil = pwReset["exp"]
		}
		user["resetUntil"] = resetUntil
	}
	// Until when an unused recovery code is good (#584), on every instance.
	var recoveryUntil any
	if link := devicelink.RecoveryLinkOf(core.DB, uid, core.NowMs()); link != nil {
		recoveryUntil = orNull(link["exp"])
	}
	user["recoveryUntil"] = recoveryUntil

	unit := any("kg")
	if core.Truthy(S["unit"]) {
		unit = S["unit"]
	}
	base := core.Obj{
		"user":     user,
		"unit":     unit,
		"lastSync": datasync.LastSyncOf(u, S),
		"hasPush":  hasPush(uid),
		"bytes":    bytes,
		"counts": core.Obj{
			"workouts":     float64(len(core.Records(S["workouts"]))),
			"bodyweight":   float64(len(core.Records(S["bodyweight"]))),
			"measurements": float64(len(core.Records(S["measurements"]))),
			"routines":     float64(len(core.Records(S["routines"]))),
		},
		"data_view": false,
	}
	if core.Trainers {
		base["roles"] = services.Org.RolesOf(uid)
		base["grants"] = float64(activeGrants(uid))
	}
	may := services.Perms.Can(admin, "admin:data-view", core.Obj{"memberId": uid}, "")
	if !may.OK {
		return core.JSON(200, base)
	}
	wait := services.Budgets.Take("data.admin", core.Str(admin, "id"))
	if wait != 0 {
		return core.JSON(429,
			core.Obj{"error": "slow down a little", "code": "rate-limited", "retryAfter": wait},
			map[string]string{"Retry-After": strconv.Itoa(wait)})
	}
	platform.Audit(r, "admin.data-view", core.Obj{"user": admin, "target": u})
	if uid != core.Str(admin, "id") {
		services.ShareLog.Append(uid, sharelog.Event{
			Ev:    "data.admin-view",
			Actor: core.Obj{"kind": "admin", "id": core.Str(admin, "id"), "name": admin["name"]},
		})
	}
	routines := make(core.Arr, 0)
	for _, routine := range core.Records(S["routines"]) {
		row := core.Obj{}
		pick(row, routine, "id", "name", "emoji")
		row["count"] = float64(len(core.Records(routine["ex"])))
		routines = append(routines, row)
	}
	// records() already copied, so this reverse is ours: newest first for display. A workout's
	// photos and videos are the owner's own: the admin view gets no refs to them.
	workouts := core.Records(S["workouts"])
	out := make(core.Arr, 0, len(workouts))
	for i := len(workouts) - 1; i >= 0; i-- {
		w := core.Clone(workouts[i])
		delete(w, "media")
		out = append(out, w)
	}
	full := core.Obj{}
	for k, v := range base {
		full[k] = v
	}
	full["data_view"] = true
	full["routines"] = routines
	full["bodyweight"] = core.Records(S["bodyweight"])
	full["workouts"] = out
	return core.JSON(200, full)
}

// userRecovery makes a recovery code (#584): for someone who lost every way in, on any instance,
// password sign-in or not. The person enters it on the sign-in screen, and the device they use
// gets a new passkey for the profile. Who may make one for whom: any admin for a profile that is
// not an admin; the owner for an admin; nobody here for the owner, who uses the server's own
// command (recover.js), since no one else may take over the owner's login.
func userRecovery(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	u := core.UserByID(core.Str(body, "id"))
	if u == nil {
		return core.Err(404, "no such user")
	}
	if core.Str(u, "id") == core.Str(admin, "id") {
		return core.JSON(400, core.Obj{"error": "you are signed in: add a passkey in Settings instead", "code": "self"})
	}
	if core.IsOwner(u) {
		return core.JSON(403, core.Obj{"error": "the owner recovers with the server command (recover.js)", "code": "owner"})
	}
	if core.IsAdmin(u) && !core.IsOwner(admin) {
		platform.Audit(r, "admin.denied", core.Obj{"ok": false, "user": admin, "target": u, "msg": "recovery"})
		return core.Err(403, "only the owner can make a recovery code for an admin")
	}
	if core.Truthy(u["disabled"]) {
		return core.JSON(400, core.Obj{"error": "enable the account first", "code": "disabled"})
	}
	code, link := platform.IssueRecovery(r, u, admin)
	out := core.Obj{"ok": true}
	pick(out, u, "name")
	out["code"] = code
	out["expires"] = link["exp"]
	return core.JSON(200, out)
}

// userDisable locks an account out, or lifts the lock. A device link made before the lock would
// otherwise still be waiting when it is lifted.
func userDisable(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	u := core.UserByID(core.Str(body, "id"))
	if u == nil {
		return core.Err(404, "no such user")
	}
	if core.IsAdmin(u) {
		return core.Err(400, "cannot disable an admin")
	}
	uid := core.Str(u, "id")
	u["disabled"] = core.Truthy(body["disabled"])
	if core.Bool(u, "disabled") {
		platform.DropPresence(uid) // drop them off "training now" at once
		devicelink.DropDeviceLinks(core.DB, uid)
	}
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	ev := "admin.user.enable"
	if core.Bool(u, "disabled") {
		ev = "admin.user.disable"
	}
	platform.Audit(r, ev, core.Obj{"user": admin, "target": u})
	return core.JSON(200, core.Obj{"ok": true, "id": uid, "disabled": core.Bool(u, "disabled")})
}

// userDelete removes an account. The one destructive action in the app, so the client asks twice
// and this end refuses the two cases that cannot be undone from the UI afterwards: an admin
// deleting themselves, and the last admin standing (issue #107).
//
// The invite code that let them in stays burned: it was used, and freeing it would quietly widen
// an invite-only instance. GET /api/admin/user is the export: the dashboard offers it before the
// confirm, so the training history can be kept if anyone wants it.
func userDelete(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	u := core.UserByID(core.Str(body, "id"))
	if u == nil {
		return core.Err(404, "no such user")
	}
	uid := core.Str(u, "id")
	if uid == core.Str(admin, "id") {
		return core.Err(400, "you cannot delete your own account")
	}
	if core.IsAdmin(u) && adminCount() <= 1 {
		return core.Err(400, "cannot delete the last admin")
	}
	if core.IsOwner(u) {
		return core.Err(400, "the owner cannot be deleted; hand the role to another admin first")
	}
	if core.IsAdmin(u) && !core.IsOwner(admin) {
		platform.Audit(r, "admin.denied", core.Obj{"ok": false, "user": admin, "target": u})
		return core.Err(403, "only the owner can delete an admin")
	}
	name := u["name"]
	if err := core.RemoveAccount(uid); err != nil {
		return core.Fail(err)
	}
	// Logged with the name, because the id is about to mean nothing to anyone reading this back.
	platform.Audit(r, "admin.user.delete", core.Obj{"user": admin, "msg": name})
	return core.JSON(200, core.Obj{"ok": true, "id": uid})
}

// userRole appoints or removes an admin. Owner only, never on themselves, and not for an admin
// named in ADMIN_UIDS: that one comes back on the next restart whatever db.json says, so the
// switch would lie. A disabled account is enabled first, so nobody is promoted while locked out.
func userRole(r *web.Request) *web.Response {
	owner, res := core.RequireOwner(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	u := core.UserByID(core.Str(body, "id"))
	if u == nil {
		return core.Err(404, "no such user")
	}
	uid := core.Str(u, "id")
	if uid == core.Str(owner, "id") {
		return core.Err(400, "the owner stays an admin")
	}
	makeAdmin, isBool := body["admin"].(bool)
	if !isBool {
		return core.Err(400, "admin must be true or false")
	}
	for _, a := range core.AdminUIDs {
		if a == uid {
			return core.Err(400, "this admin is set in ADMIN_UIDS on the server")
		}
	}
	if makeAdmin && core.Truthy(u["disabled"]) {
		return core.Err(400, "enable the account first")
	}
	if makeAdmin {
		u["admin"] = true
	} else {
		delete(u, "admin")
		delete(u, "owner")
	}
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	ev := "admin.role.revoke"
	if makeAdmin {
		ev = "admin.role.grant"
	}
	platform.Audit(r, ev, core.Obj{"user": owner, "target": u})
	return core.JSON(200, core.Obj{"ok": true, "id": uid, "admin": core.IsAdmin(u)})
}

// ownerHandover hands the owner role to another admin. The old owner stays an admin.
func ownerHandover(r *web.Request) *web.Response {
	owner, res := core.RequireOwner(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	u := core.UserByID(core.Str(body, "id"))
	if u == nil {
		return core.Err(404, "no such user")
	}
	uid := core.Str(u, "id")
	if uid == core.Str(owner, "id") {
		return core.Err(400, "you already are the owner")
	}
	if !core.IsAdmin(u) || core.Truthy(u["disabled"]) {
		return core.Err(400, "make them an admin first")
	}
	for _, x := range core.Users() {
		delete(x, "owner")
	}
	u["owner"] = true
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "admin.owner.transfer", core.Obj{"user": owner, "target": u})
	return core.JSON(200, core.Obj{"ok": true, "id": uid})
}

func inviteList(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	// resolve usedBy uid -> name for display
	invites := make(core.Arr, 0)
	for _, i := range core.Records(core.Table("invites")) {
		row := core.Clone(i)
		var usedByName any
		if core.Truthy(i["usedBy"]) {
			if u := core.UserByID(core.Str(i, "usedBy")); u != nil {
				usedByName = orNull(u["name"])
			}
		}
		row["usedByName"] = usedByName
		invites = append(invites, row)
	}
	return core.JSON(200, core.Obj{"invites": invites, "invite_only": core.InviteOnly})
}

func inviteNew(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	// 16 hex chars = 64 bits, up from 8 chars / 32 bits. Passkey signup has no rate limiting by
	// design (that's the reverse proxy's job) and /api/register/options tells a caller whether a
	// code is good, so the code itself has to be the thing that isn't worth guessing. Codes
	// already in db.json keep working: validation is an exact string compare, never a length or
	// format check.
	var code string
	for {
		b := make([]byte, 8)
		if _, err := rand.Read(b); err != nil {
			return core.Fail(err)
		}
		code = strings.ToUpper(hex.EncodeToString(b))
		if !hasInvite(code) {
			break
		}
	}
	invite := core.Obj{
		"code": code, "note": clip(core.Text(body["note"]), 60),
		"createdBy": core.Str(admin, "id"), "created": core.ISO(core.NowMs()),
	}
	core.Append("invites", invite)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "admin.invite.create", core.Obj{"user": admin, "msg": code})
	return core.JSON(200, core.Obj{"invite": invite})
}

func inviteRevoke(r *web.Request) *web.Response {
	admin, res := core.RequireAdmin(r)
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	typ := strings.ToUpper(core.Text(body["code"]))
	var inv core.Obj
	for _, i := range core.Records(core.Table("invites")) {
		if core.Str(i, "code") == typ {
			inv = i
			break
		}
	}
	if inv == nil {
		return core.Err(404, "no such code")
	}
	if core.Truthy(inv["usedBy"]) {
		return core.Err(400, "already used, cannot revoke")
	}
	kept := make(core.Arr, 0)
	for _, i := range core.List(core.DB, "invites") {
		if o, ok := i.(core.Obj); ok && core.Str(o, "code") == core.Str(inv, "code") {
			continue
		}
		kept = append(kept, i)
	}
	core.SetTable("invites", kept)
	if err := core.SaveDB(); err != nil {
		return core.Fail(err)
	}
	platform.Audit(r, "admin.invite.revoke", core.Obj{"user": admin, "msg": core.Str(inv, "code")})
	return core.JSON(200, core.Obj{"ok": true})
}

/* ---------- activity log ---------- */

// auditList is the activity log, newest first, paged by id. Not by offset: the log grows at the
// front of this view, so an offset cursor would repeat a row whenever an event lands between two
// pages; and not by timestamp, because two events can share a millisecond. AuditKeep runs on read
// as well as on the hourly compaction, so nothing past its retention is ever served.
func auditList(r *web.Request) *web.Response {
	if _, res := core.RequireAdmin(r); res != nil {
		return res
	}
	q := r.URL.Query()
	limit := queryNum(q.Get("limit"), 100)
	limit = math.Max(1, math.Min(200, limit))
	before := queryNum(q.Get("before"), math.Inf(1))
	cat := q.Get("cat")

	kept := platform.AuditKeep(platform.AuditLines())
	rows := make([]core.Obj, 0, len(kept))
	for i := len(kept) - 1; i >= 0; i-- {
		row := kept[i]
		switch {
		case cat == "fail":
			if eventOK(row) {
				continue
			}
		case cat != "":
			if !strings.HasPrefix(core.Str(row, "ev"), cat+".") {
				continue
			}
		}
		rows = append(rows, row)
	}
	page := make(core.Arr, 0, len(rows))
	var lastID any
	for _, row := range rows {
		if len(page) >= int(limit) {
			break
		}
		if core.Num(row, "id") < before {
			page = append(page, row)
			lastID = row["id"]
		}
	}
	var nextBefore any
	if float64(len(page)) == limit {
		nextBefore = lastID
	}
	auditMax, auditDays := platform.AuditRetention()
	return core.JSON(200, core.Obj{
		"events":     page,
		"total":      len(rows),
		"nextBefore": nextBefore,
		"enabled":    core.EnvNotOff("AUDIT_LOG"),
		"ip_mode":    platform.AuditIPMode(),
		"retention":  core.Obj{"max": auditMax, "days": auditDays},
		"now":        core.NowMs(),
	})
}

// auditClear deletes the log, and is itself logged. auditSeq is not reset, so a clear always
// leaves a visible gap in the ids and can't be used to quietly erase a trace. Owner only: an
// admin who could clear it could erase the trace of what they did.
func auditClear(r *web.Request) *web.Response {
	admin, res := core.RequireOwner(r)
	if res != nil {
		return res
	}
	platform.ClearAudit()
	platform.Audit(r, "admin.audit.clear", core.Obj{"user": admin})
	return core.JSON(200, core.Obj{"ok": true})
}

/* ---------- small helpers ---------- */

// pick copies the keys the record has, leaving out the ones it does not: JSON.stringify drops an
// undefined value, and the app compares these objects as they arrive.
func pick(dst, src core.Obj, keys ...string) {
	for _, k := range keys {
		if v, has := src[k]; has {
			dst[k] = v
		}
	}
}

// orNull is `v || null`.
func orNull(v any) any {
	if core.Truthy(v) {
		return v
	}
	return nil
}

// clip is String(v).slice(0, n).
func clip(s string, n int) string { return core.JSSlice(s, n) }

// hasPush is `db.subs.some(s => s.userId === uid)`.
func hasPush(uid string) bool {
	for _, s := range core.Records(core.Table("subs")) {
		if core.Str(s, "userId") == uid {
			return true
		}
	}
	return false
}

// activeGrants is org.get().grants, the live ones of one member. TRAINERS only.
func activeGrants(uid string) int {
	n := 0
	for _, g := range core.Records(services.Org.Get()["grants"]) {
		if core.Str(g, "memberId") == uid && core.Str(g, "status") == "active" {
			n++
		}
	}
	return n
}

func adminCount() int {
	n := 0
	for _, u := range core.Users() {
		if core.IsAdmin(u) {
			n++
		}
	}
	return n
}

func hasInvite(code string) bool {
	for _, i := range core.Records(core.Table("invites")) {
		if core.Str(i, "code") == code {
			return true
		}
	}
	return false
}

// eventOK is `r.ok`, which the audit log writes as true or false.
func eventOK(row core.Obj) bool {
	b, isBool := row["ok"].(bool)
	return !isBool || b
}

// queryNum is `+q.get(name) || def`: a number the query carries, else the default (an empty,
// zero or unparseable one).
func queryNum(raw string, def float64) float64 {
	if raw == "" {
		return def
	}
	n, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || n == 0 || math.IsNaN(n) {
		return def
	}
	return n
}
