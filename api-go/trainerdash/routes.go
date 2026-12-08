// Package trainerdash is the trainer dashboard, the gym lead's view, a trainer's writes and the
// member's inbox and Undo (docs/TRAINERS.md). Ported from api/trainers/dashboard-routes.js and
// handed the same things server.js gives it (~3653-3660).
//
//	trainer   GET  /api/trainer/members      the list: last workout, streak, this week, flags
//	          GET  /api/trainer/member       one member, only the categories they shared
//	          GET  /api/trainer/member/photo one progress photo, only with photos shared
//	          POST /api/trainer/ops          a change: applied where "Change directly", suggested where "Suggest"
//	          POST /api/trainer/assign       one of the trainer's routines to one or many members
//	          POST /api/trainer/comment      a note on a workout, into the member's inbox
//	          POST /api/trainer/leave-gym    stop working at a gym (members get the private offer)
//	lead      GET  /api/gym                  the gym: its trainers, its members, who shares what
//	          POST /api/gym/code             a join code for the gym (GY-â€¦)
//	          POST /api/gym/staff            add or remove a trainer of the gym
//	member    GET  /api/sharing/inbox        suggestions, comments, notices, offers, and what changed
//	          POST /api/sharing/inbox/answer take or leave a suggestion or an offer, dismiss a notice
//	          POST /api/sharing/inbox/seen   mark as seen
//	          POST /api/sharing/undo         undo one change a trainer made
//	          GET  /api/sharing/preview      exactly what one connection sees of me
//
// Reads are projections (trainerops), writes are whitelisted ops written through the server's own
// sync path (datasync.WriteAs, the stamps of PUT /api/data). Every check is permissions, read fresh
// on each request, and a member nobody may see answers 404, never 403.
package trainerdash

import (
	"errors"
	"math"
	"net/http"
	"net/url"
	"os"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"time"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/datasync"
	"app/media"
	"app/orgstore"
	"app/origin"
	"app/permissions"
	"app/platform"
	"app/scopes"
	"app/services"
	"app/sharelog"
	"app/trainerops"
	"app/trainers"
)

const (
	dayMs      = 86400000
	undoDays   = 30
	hashLength = 64
)

var isoRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
var hashRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Routes mounts every route this package owns.
func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/trainer/members", handle("trainer.list", trainerMembers))
	core.Handle(route, "GET /api/trainer/member", handle("trainer.detail", trainerMember))
	core.Handle(route, "GET /api/trainer/member/photo", handle("trainer.photo", trainerPhoto))
	core.Handle(route, "POST /api/trainer/ops", handle("trainer.ops", trainerOps))
	core.Handle(route, "POST /api/trainer/assign", handle("trainer.list", trainerAssign))
	core.Handle(route, "POST /api/trainer/comment", handle("trainer.comment", trainerComment))
	core.Handle(route, "POST /api/trainer/leave-gym", handle("trainer.answer", trainerLeaveGym))

	core.Handle(route, "GET /api/gym", handle("trainer.list", gymView))
	core.Handle(route, "POST /api/gym/code", handle("trainer.code", gymCode))
	core.Handle(route, "POST /api/gym/staff", handle("trainer.answer", gymStaff))

	core.Handle(route, "GET /api/sharing/inbox", handle("sharing.read", sharingInbox))
	core.Handle(route, "POST /api/sharing/inbox/seen", handle("sharing.write", sharingSeen))
	core.Handle(route, "POST /api/sharing/inbox/answer", handle("sharing.write", sharingAnswer))
	core.Handle(route, "POST /api/sharing/undo", handle("sharing.write", sharingUndo))
	core.Handle(route, "GET /api/sharing/preview", handle("sharing.read", sharingPreview))
}

// handle is trainers.Guard around a body that answers itself: the dashboard's routes share the
// trainer routes' guard, budgets and org errors.
func handle(budget string, fn func(r *web.Request, user core.Obj) *web.Response) web.Handler {
	return trainers.Guard(budget, func(r *web.Request, user core.Obj) (*web.Response, error) {
		return fn(r, user), nil
	})
}

/* ---------------------------------------------------------------- shared reads */

// todayOf is the day the dashboard is looking at: the client's own date (its time zone), if it is
// within a day of the server's; otherwise the server's.
func todayOf(r *web.Request) string {
	server := time.Now().UTC().Format("2006-01-02")
	q := r.URL.Query().Get("today")
	if !isISO(q) {
		return server
	}
	a, err := time.Parse("2006-01-02", q)
	if err != nil {
		return server
	}
	b, _ := time.Parse("2006-01-02", server)
	if math.Abs(float64(a.Sub(b))/float64(time.Millisecond)) <= 1.5*dayMs {
		return q
	}
	return server
}

func isISO(d string) bool {
	if !isoRe.MatchString(d) {
		return false
	}
	// `!Number.isNaN(Date.parse(d + 'T00:00:00Z'))`: the shape is not enough (2023-02-30).
	_, err := time.Parse("2006-01-02", d)
	return err == nil
}

// access is what actor may see of a member per category, and through which grant: read fresh.
func access(actor core.Obj, memberID string) (levels, via core.Obj, any bool) {
	levels, via = core.Obj{}, core.Obj{}
	for _, c := range scopes.CategoryIDs {
		r := services.Perms.Can(actor, "view", core.Obj{"memberId": memberID}, c)
		if r.OK {
			levels[c] = r.Level
			via[c] = r.Via
			any = true
		} else {
			levels[c] = "off"
		}
	}
	return levels, via, any
}

func pendingFrom(memberID, trainerID string) int {
	n := 0
	for _, i := range core.Records(services.ShareLog.Inbox(memberID)) {
		if core.Str(i, "kind") == "suggest" && core.Str(i, "status") == "open" &&
			core.Str(core.Sub(i, "from"), "id") == trainerID {
			n++
		}
	}
	return n
}

func lookedAt(memberID string, actor core.Obj, cats ...string) {
	for _, c := range cats {
		services.ShareLog.NoteAccess(memberID, actor, c)
	}
}

func prNames(S core.Obj, sum core.Obj) core.Arr {
	var ids []string
	for _, f := range core.Records(sum["flags"]) {
		if core.Str(f, "kind") == "pr" {
			for _, x := range core.List(f, "ex") {
				if s, ok := x.(string); ok {
					ids = append(ids, s)
				}
			}
			break
		}
	}
	if len(ids) == 0 {
		return core.Arr{}
	}
	return trainerops.CustomNames(S, ids)
}

// actorOf is the look's label: a gym lead when the grant that let it through is a lead row.
func actorOf(user core.Obj, via any) core.Obj {
	kind := "trainer"
	if g := services.Org.Grant(strOr(via)); g != nil && core.Str(g, "kind") == "lead" {
		kind = "lead"
	}
	return core.Obj{"kind": kind, "id": core.Str(user, "id"), "name": core.Str(user, "name")}
}

func strOr(v any) string {
	s, _ := v.(string)
	return s
}

func label(user core.Obj) core.Obj {
	return core.Obj{"kind": "trainer", "id": core.Str(user, "id"), "name": core.Str(user, "name")}
}

// summaryLine is a short English line for the log export; the app renders its own from `summary`.
func summaryLine(sums core.Arr) string {
	parts := make([]string, 0, len(sums))
	for _, s := range core.Records(sums) {
		line := core.Str(s, "kind")
		if name := core.Str(s, "name"); name != "" {
			line += " " + name
		}
		if d := core.Str(s, "d"); d != "" {
			line += " " + d
		}
		parts = append(parts, line)
	}
	return strings.TrimSpace(core.JSSlice(strings.Join(parts, ", "), 200))
}

// opFail answers a refused op or org change (a code the caller can act on).
func opFail(err error) *web.Response {
	var oe *trainerops.OpError
	if errors.As(err, &oe) {
		return core.JSON(oe.Status, core.Obj{"error": oe.Message, "code": oe.Code})
	}
	var ge *orgstore.OrgError
	if errors.As(err, &ge) {
		return core.JSON(ge.Status, ge.APIError().Body)
	}
	return nil
}

// platformAudit is server.js audit(req, ev, { user, msg }).
func platformAudit(r *web.Request, ev string, user core.Obj, msg string) {
	f := core.Obj{"user": user}
	if msg != "" {
		f["msg"] = msg
	}
	platform.Audit(r, ev, f)
}

func platformAuditTarget(r *web.Request, ev string, user, target core.Obj, msg string) {
	f := core.Obj{"user": user, "target": target}
	if msg != "" {
		f["msg"] = msg
	}
	platform.Audit(r, ev, f)
}

// jsNumber is JavaScript's Number(v) on a decoded JSON value; NaN where the JS gives NaN.
func jsNumber(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case string:
		s := strings.TrimSpace(x)
		if s == "" {
			return 0
		}
		n, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return math.NaN()
		}
		return n
	case bool:
		if x {
			return 1
		}
		return 0
	}
	return 0
}

// numOr0 is `Number(v)` with NaN read as 0: the callers apply their own default (`|| 7`).
func numOr0(v any) float64 {
	if n := jsNumber(v); !math.IsNaN(n) {
		return n
	}
	return 0
}

// jsString is JavaScript's String(v) for the values decoded JSON holds.
func jsString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		return core.JSNumber(x)
	case bool:
		if x {
			return "true"
		}
		return "false"
	case nil:
		// A key the JS never had, which String() prints as "undefined" (never an id).
		return "undefined"
	}
	return "undefined"
}

// isFinite is Number.isFinite(v).
func isFinite(v any) bool {
	n, ok := v.(float64)
	return ok && !math.IsInf(n, 0) && !math.IsNaN(n)
}

// absent is `v == null || v === â€`.
func absent(v any) bool {
	if v == nil {
		return true
	}
	s, ok := v.(string)
	return ok && s == ""
}

func opCode(err error) (string, bool) {
	var oe *trainerops.OpError
	if errors.As(err, &oe) {
		return oe.Code, true
	}
	var ge *orgstore.OrgError
	if errors.As(err, &ge) {
		return ge.Code, true
	}
	return "", false
}

func objsToArr(rows []core.Obj) core.Arr {
	out := make(core.Arr, len(rows))
	for i, r := range rows {
		out[i] = r
	}
	return out
}

func uniqueStrings(in []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(in))
	for _, s := range in {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

/* ---------------------------------------------------------------- writes and suggestions */

// applyFor applies ops to a member's profile (the sync path) and keeps the Undo material.
func applyFor(member core.Obj, ops []core.Obj, by core.Obj, accepted bool, grantID any) (core.Obj, []core.Obj, error) {
	memberID := core.Str(member, "id")
	var applyErr error
	res, err := datasync.WriteAs(memberID, func(S core.Obj, t float64) any {
		recs, e := trainerops.ApplyOps(S, ops, trainerops.ApplyOptions{
			By: &trainerops.Trainer{ID: core.Str(by, "id"), Name: core.Str(by, "name")}, T: t,
		})
		if e != nil {
			applyErr = e
			return true // skipped: nothing is written
		}
		touched := []core.Obj{}
		for _, r := range recs {
			touched = append(touched, core.Records(r["touched"])...)
		}
		return core.Obj{"recs": objsToArr(recs), "fp": trainerops.FingerprintOf(S, touched)}
	}, datasync.WriteAsOptions{SkipIf: func(v any) bool {
		b, _ := v.(bool)
		return b
	}})
	if err != nil {
		return nil, nil, err
	}
	if applyErr != nil {
		return nil, nil, applyErr
	}
	out, _ := res.(core.Obj)
	recs := core.Records(out["recs"])
	fp := core.Sub(out, "fp")

	cats := []string{}
	sums := make(core.Arr, 0, len(recs))
	inverses := core.Arr{}
	touched := core.Arr{}
	for _, r := range recs {
		cat := core.Str(r, "cat")
		if !contains(cats, cat) {
			cats = append(cats, cat)
		}
		sums = append(sums, r["summary"])
		inverses = append(inverses, core.List(r, "inverse")...)
		touched = append(touched, core.List(r, "touched")...)
	}
	catsArr := make(core.Arr, len(cats))
	for i, c := range cats {
		catsArr[i] = c
	}
	undo := services.ShareLog.AddUndo(memberID, core.Obj{
		"by": by, "grantId": grantID, "accepted": accepted, "cats": catsArr,
		"summary": sums, "inverse": inverses, "touched": touched, "fp": fp,
	})
	ev := "trainer.change"
	actor := by
	var peer core.Obj
	cat := ""
	if len(cats) > 0 {
		cat = cats[0]
	}
	if accepted {
		ev = "suggest.accept"
		actor = core.Obj{"kind": "self", "id": memberID, "name": core.Str(member, "name")}
		peer = by
	}
	services.ShareLog.Append(memberID, sharelog.Event{Ev: ev, Actor: actor, Peer: peer, Cat: cat,
		Msg: summaryLine(sums)})
	return undo, recs, nil
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// suggest is a suggestion: what it would do, worked out on a copy (so it is checked now, not at
// accept).
func suggest(member core.Obj, ops []core.Obj, by core.Obj, grantID any, message string) (core.Obj, error) {
	memberID := core.Str(member, "id")
	S := core.ReadStateCached(memberID)
	if S == nil {
		S = core.Obj{}
	}
	recs, err := trainerops.ApplyOps(core.Clone(S), ops, trainerops.ApplyOptions{
		By: &trainerops.Trainer{ID: core.Str(by, "id"), Name: core.Str(by, "name")}, T: core.NowMs(),
	})
	if err != nil {
		return nil, err
	}
	preview := make(core.Arr, len(recs))
	for i, r := range recs {
		preview[i] = r["summary"]
	}
	cats := core.Arr{}
	for _, o := range ops {
		cat := trainerops.OpCategory[core.Str(o, "op")]
		if !contains(stringsToSlice(cats), cat) {
			cats = append(cats, cat)
		}
	}
	item := core.Obj{"kind": "suggest", "from": by, "grantId": grantID, "ops": objsToArr(ops),
		"summary": preview, "cats": cats}
	if message != "" {
		item["message"] = message
	}
	row := services.ShareLog.AddInbox(memberID, item)
	cat := ""
	if len(cats) > 0 {
		cat = core.Text(cats[0])
	}
	services.ShareLog.Append(memberID, sharelog.Event{Ev: "suggest.new", Actor: by, Cat: cat,
		Msg: summaryLine(preview)})
	services.Notify.Push(memberID, "suggest", []string{core.Str(by, "name")}, nil)
	return row, nil
}

func stringsToSlice(a core.Arr) []string {
	out := make([]string, 0, len(a))
	for _, v := range a {
		out = append(out, core.Text(v))
	}
	return out
}

// triaged is the ops split by what the actor may do with each one's category.
type triaged struct {
	apply, sugg, refused []core.Obj
	via                  any
	status               int
}

func triage(user core.Obj, memberID string, ops []core.Obj) triaged {
	t := triaged{status: 404}
	for _, o := range ops {
		cat := trainerops.OpCategory[core.Str(o, "op")]
		a := services.Perms.Can(user, "apply", core.Obj{"memberId": memberID}, cat)
		if a.OK {
			t.apply = append(t.apply, o)
			if t.via == nil {
				t.via = a.Via
			}
			continue
		}
		s := services.Perms.Can(user, "suggest", core.Obj{"memberId": memberID}, cat)
		if s.OK {
			t.sugg = append(t.sugg, o)
			if t.via == nil {
				t.via = s.Via
			}
			continue
		}
		t.refused = append(t.refused, o)
		if a.Status == http.StatusForbidden {
			t.status = http.StatusForbidden
		}
	}
	return t
}

// refuse: 404 to a stranger (a trainer cannot probe who is on the server), but 403 to someone who
// was connected and is not any more, who knows the member exists and should hear that it ended.
func refuse(user core.Obj, memberID string) *web.Response {
	was := false
	if memberID != "" {
		for _, g := range core.Records(services.Org.Get()["grants"]) {
			if core.Str(g, "memberId") != memberID {
				continue
			}
			if core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == core.Str(user, "id") {
				was = true
			}
			if core.Str(g, "kind") == "lead" && services.Org.StaffOf(core.Str(g, "granteeId"),
				core.Str(user, "id"), "lead") != nil {
				was = true
			}
		}
	}
	if was {
		return core.JSON(403, core.Obj{"error": "they do not share that with you any more", "code": "not-shared"})
	}
	return core.JSON(404, core.Obj{"error": "no such member", "code": "not-found"})
}

func notFoundMember() *web.Response {
	return core.JSON(404, core.Obj{"error": "no such member", "code": "not-found"})
}

/* ---------------------------------------------------------------- the trainer */

// GET /api/trainer/members: the list, one row per member this trainer has an active grant with.
func trainerMembers(r *web.Request, user core.Obj) *web.Response {
	q := r.URL.Query()
	today := todayOf(r)
	inactiveDays := 7
	if v := q.Get("inactive"); v != "" {
		if n := numOr0(v); n != 0 {
			inactiveDays = int(n)
		}
	}
	if inactiveDays < 2 {
		inactiveDays = 2
	}
	if inactiveDays > 60 {
		inactiveDays = 60
	}
	members := core.Arr{}
	for _, g := range core.Records(services.Org.Get()["grants"]) {
		if core.Str(g, "kind") != "trainer" || core.Str(g, "granteeId") != core.Str(user, "id") ||
			core.Str(g, "status") != "active" {
			continue
		}
		memberID := core.Str(g, "memberId")
		m := core.UserByID(memberID)
		if m == nil || core.Bool(m, "disabled") {
			continue
		}
		paused := trainers.PausedWhy(g)
		levels := core.Obj{}
		for _, c := range scopes.CategoryIDs {
			res := services.Perms.Can(user, "view", core.Obj{"memberId": memberID}, c)
			if res.OK && strOr(res.Via) == core.Str(g, "id") {
				levels[c] = res.Level
			} else {
				levels[c] = "off"
			}
		}
		var S core.Obj
		if paused == nil {
			S = core.ReadStateCached(memberID)
		}
		sum := trainerops.Summarize(S, levels, trainerops.SummaryOptions{
			Today: today, InactiveDays: inactiveDays, Pending: pendingFrom(memberID, core.Str(user, "id")),
		})
		if paused == nil && core.Text(levels["metrics"]) != "off" {
			lookedAt(memberID, core.Obj{"kind": "trainer", "id": core.Str(user, "id"),
				"name": core.Str(user, "name")}, "metrics")
		}
		var gym any
		if gid := core.Str(g, "gymId"); gid != "" {
			gym = core.Obj{"id": gid, "name": core.Str(services.Org.Gym(gid), "name")}
		}
		var exNames any = core.Arr{}
		if S != nil {
			exNames = prNames(S, sum)
		}
		members = append(members, core.Obj{
			"grantId": core.Str(g, "id"), "member": trainers.Person(memberID), "gym": gym, "levels": levels,
			"paused": paused, "since": g["created"], "summary": sum, "exNames": exNames,
		})
	}
	requests := 0
	for _, g := range core.Records(services.Org.Get()["grants"]) {
		m := core.UserByID(core.Str(g, "memberId"))
		if core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == core.Str(user, "id") &&
			core.Str(g, "status") == "pending" && m != nil && !core.Bool(m, "disabled") {
			requests++
		}
	}
	leads := core.Arr{}
	for _, s := range core.Records(services.Org.RolesOf(core.Str(user, "id"))["staff"]) {
		if core.Str(s, "role") == "lead" {
			gid := core.Str(s, "gymId")
			leads = append(leads, core.Obj{"id": gid, "name": core.Str(services.Org.Gym(gid), "name")})
		}
	}
	return core.JSON(200, core.Obj{"today": today, "members": members, "requests": float64(requests),
		"leads": leads})
}

// GET /api/trainer/member: one member, only the categories they shared.
func trainerMember(r *web.Request, user core.Obj) *web.Response {
	q := r.URL.Query()
	member := core.UserByID(trainers.IdOf(q.Get("id")))
	if member == nil || core.Bool(member, "disabled") {
		return notFoundMember()
	}
	memberID := core.Str(member, "id")
	levels, via, anyShared := access(user, memberID)
	if !anyShared {
		return refuse(user, memberID)
	}
	today := todayOf(r)
	before := ""
	if b := q.Get("before"); isISO(b) {
		before = b
	}
	limit := 20
	if n := numOr0(q.Get("limit")); n != 0 {
		limit = int(n)
	}
	S := core.ReadStateCached(memberID)

	var nut any
	if core.Text(levels["nutrition"]) != "off" && services.Nutrition != nil {
		status := services.Nutrition.Status(memberID)
		built := core.Obj{"status": status}
		if status == "ok" {
			var summary core.Obj
			core.Yield(func() { summary = services.Nutrition.GetSummary(memberID, "", "") })
			built["summary"] = summary
		}
		nut = built
	}
	proj := trainerops.Project(S, levels, trainerops.ProjectOptions{
		Today: today, Before: before, Limit: limit, Nutrition: nut,
	})
	inbox := core.Records(services.ShareLog.Inbox(memberID))
	comments := core.Arr{}
	if core.Text(levels["workouts"]) != "off" {
		for _, i := range inbox {
			if core.Str(i, "kind") != "comment" || core.Str(core.Sub(i, "from"), "id") != core.Str(user, "id") {
				continue
			}
			comments = append(comments, core.Obj{"id": core.Str(i, "id"), "workoutId": i["workoutId"],
				"text": i["text"], "at": i["at"], "seen": core.Truthy(i["seen"])})
		}
	}
	suggestions := core.Arr{}
	mySuggestions := []core.Obj{}
	for _, i := range inbox {
		if core.Str(i, "kind") == "suggest" && core.Str(core.Sub(i, "from"), "id") == core.Str(user, "id") {
			mySuggestions = append(mySuggestions, i)
		}
	}
	for _, i := range lastN(mySuggestions, 20) {
		suggestions = append(suggestions, core.Obj{"id": core.Str(i, "id"), "at": i["at"],
			"status": i["status"], "summary": i["summary"], "cats": i["cats"]})
	}
	changes := core.Arr{}
	myChanges := []core.Obj{}
	for _, u := range core.Records(services.ShareLog.Undos(memberID)) {
		if core.Str(core.Sub(u, "by"), "id") == core.Str(user, "id") && !core.Truthy(u["accepted"]) {
			myChanges = append(myChanges, u)
		}
	}
	for _, u := range lastN(myChanges, 20) {
		changes = append(changes, core.Obj{"id": core.Str(u, "id"), "at": u["at"], "summary": u["summary"],
			"undoneAt": orNil(u["undoneAt"])})
	}
	grants := core.Arr{}
	for _, g := range core.Records(services.Org.Get()["grants"]) {
		if core.Str(g, "memberId") != memberID || core.Str(g, "status") != "active" {
			continue
		}
		mine := core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == core.Str(user, "id")
		lead := core.Str(g, "kind") == "lead" &&
			services.Org.StaffOf(core.Str(g, "granteeId"), core.Str(user, "id"), "lead") != nil
		if !mine && !lead {
			continue
		}
		var gym any
		if gid := core.Str(g, "gymId"); gid != "" {
			gym = core.Obj{"id": gid, "name": core.Str(services.Org.Gym(gid), "name")}
		}
		grants = append(grants, core.Obj{"id": core.Str(g, "id"), "kind": core.Str(g, "kind"),
			"gym": gym, "since": g["created"], "paused": trainers.PausedWhy(g)})
	}
	// Each category shown once in the member's log for today, by whoever's grant let it through.
	shown := core.List(proj, "shared")
	for _, c := range shown {
		cat := core.Text(c)
		if cat == "nutrition" && nut == nil {
			continue
		}
		lookedAt(memberID, actorOf(user, via[cat]), cat)
	}
	may := core.Obj{}
	for _, c := range scopes.CategoryIDs {
		may[c] = levels[c]
	}
	out := core.Obj{"member": trainers.Person(memberID), "today": today, "levels": may, "grants": grants,
		"comments": comments, "suggestions": suggestions, "changes": changes,
		"pending": float64(pendingFrom(memberID, core.Str(user, "id")))}
	for k, v := range proj {
		out[k] = v
	}
	return core.JSON(200, out)
}

// lastN is arr.slice(-n): the newest n, in order.
func lastN(rows []core.Obj, n int) []core.Obj {
	if len(rows) <= n {
		return rows
	}
	return rows[len(rows)-n:]
}

func orNil(v any) any {
	if core.Truthy(v) {
		return v
	}
	return nil
}

// GET /api/trainer/member/photo: one progress photo of a member. The grant is read again for this
// very file, and the file has to be one the photos category covers.
func trainerPhoto(r *web.Request, user core.Obj) *web.Response {
	q := r.URL.Query()
	member := core.UserByID(trainers.IdOf(q.Get("id")))
	if member == nil || core.Bool(member, "disabled") {
		return notFoundMember()
	}
	memberID := core.Str(member, "id")
	levels, via, anyShared := access(user, memberID)
	if !anyShared {
		return refuse(user, memberID)
	}
	if core.Text(levels["photos"]) == "off" {
		return core.JSON(403, core.Obj{"error": "they do not share their photos with you", "code": "level"})
	}
	hash := q.Get("hash")
	if !hashRe.MatchString(hash) {
		return core.JSON(400, core.Obj{"error": "hash must be a lowercase sha256", "code": "bad-request"})
	}
	var f *media.File
	if media.Enabled() && media.Default() != nil {
		for _, p := range core.Records(trainerops.ProgressPhotos(core.ReadStateCached(memberID))) {
			if core.Str(p, "hash") == hash {
				f = media.Default().File(memberID, hash)
				break
			}
		}
	}
	if f == nil {
		return core.JSON(404, core.Obj{"error": "no such photo", "code": "media-missing"})
	}
	lookedAt(memberID, actorOf(user, via["photos"]), "photos")
	return sendMediaFile(f, hash)
}

// sendMediaFile streams a stored file. The headers are the point: the bytes were chosen by a user,
// so the answer must never be something a browser would run.
func sendMediaFile(f *media.File, hash string) *web.Response {
	body, err := os.ReadFile(f.Path)
	if err != nil {
		// swept between the lookup and here
		return core.Fail(media.NewError(404, "media-missing", nil, nil))
	}
	res := &web.Response{Status: 200, Header: http.Header{}, Body: body}
	res.Header.Set("Content-Type", f.Mime)
	res.Header.Set("Content-Length", strconv.Itoa(len(body)))
	res.Header.Set("Cache-Control", "private, no-store")
	res.Header.Set("X-Content-Type-Options", "nosniff")
	res.Header.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	res.Header.Set("Cross-Origin-Resource-Policy", "same-origin")
	res.Header.Set("Content-Disposition", `inline; filename="`+hash+"."+f.Ext+`"`)
	res.Header.Set("X-Robots-Tag", "noindex")
	res.Header.Set("Access-Control-Expose-Headers", "Content-Length")
	return res
}

func itoa(n int) string {
	return core.JSNumber(float64(n))
}

// POST /api/trainer/ops: a change, applied where "Change directly", a suggestion where "Suggest".
func trainerOps(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	member := core.UserByID(trainers.IdOf(body["memberId"]))
	if member == nil || core.Bool(member, "disabled") {
		return notFoundMember()
	}
	memberID := core.Str(member, "id")
	ops, err := trainerops.CleanOps(body["ops"])
	if err != nil {
		if res := opFail(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	t := triage(user, memberID, ops)
	if len(t.refused) == len(ops) {
		if t.status == http.StatusForbidden {
			return core.JSON(403, core.Obj{"error": "they did not let you change that", "code": "level"})
		}
		return refuse(user, memberID)
	}
	by := label(user)
	message := trainers.Text(body["message"], 300)
	var undo, item core.Obj
	if len(t.apply) > 0 {
		undo, _, err = applyFor(member, t.apply, by, false, t.via)
		if err != nil {
			if res := opFail(err); res != nil {
				return res
			}
			return core.Fail(err)
		}
		services.Notify.Push(memberID, "change", []string{core.Str(user, "name")}, nil)
	}
	if len(t.sugg) > 0 {
		item, err = suggest(member, t.sugg, by, t.via, message)
		if err != nil {
			if res := opFail(err); res != nil {
				return res
			}
			return core.Fail(err)
		}
	}
	var undoID, suggestionID any
	if undo != nil {
		undoID = undo["id"]
	}
	if item != nil {
		suggestionID = item["id"]
	}
	return core.JSON(200, core.Obj{"ok": true, "applied": float64(len(t.apply)),
		"suggested": float64(len(t.sugg)), "refused": float64(len(t.refused)),
		"undoId": undoID, "suggestionId": suggestionID})
}

// POST /api/trainer/assign: one of the trainer's own routines, copied into each member's plans.
func trainerAssign(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	ids := []string{}
	if raw, ok := body["memberIds"].(core.Arr); ok {
		for _, v := range raw {
			if id := trainers.IdOf(v); id != "" {
				ids = append(ids, id)
			}
		}
	}
	if len(ids) == 0 || len(ids) > 50 {
		return core.JSON(400, core.Obj{"error": "one to 50 members", "code": "members"})
	}
	own := core.ReadStateCached(core.Str(user, "id"))
	if own == nil {
		own = core.Obj{}
	}
	want := jsString(body["routineId"])
	var src core.Obj
	for _, r := range core.Records(own["routines"]) {
		if jsString(r["id"]) == want {
			src = r
			break
		}
	}
	if src == nil {
		return core.JSON(404, core.Obj{"error": "no such routine of yours", "code": "no-routine"})
	}
	var day any
	hasDay := false
	if v, ok := body["day"]; ok && !absent(v) {
		n := jsNumber(v)
		if math.IsNaN(n) || n != math.Trunc(n) || n < 0 || n > 6 {
			return core.JSON(400, core.Obj{"error": "day is 0 (Sunday) to 6", "code": "day"})
		}
		day = n
		hasDay = true
	}
	routine, err := trainerops.RoutineCopy(src)
	if err != nil {
		if res := opFail(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	need := map[string]bool{}
	for _, e := range core.Records(routine["ex"]) {
		need[jsString(e["id"])] = true
	}
	customs := []core.Obj{}
	for _, c := range core.Records(own["customEx"]) {
		if need[jsString(c["id"])] {
			customs = append(customs, trainerops.CustomCopy(c))
		}
	}
	version := float64(0)
	if isFinite(src["_ts"]) {
		version = 1
	}
	originCard := origin.OriginFor(origin.OriginInput{
		Kind: "trainer", ID: core.Str(user, "id"), SourceID: jsString(src["id"]),
		Version: version, By: core.Str(user, "name"), Server: core.Origin, Now: core.NowMs(),
	})
	ops := []core.Obj{}
	for _, exercise := range customs {
		ops = append(ops, core.Obj{"op": "custom.put", "exercise": exercise})
	}
	ops = append(ops, core.Obj{"op": "routine.put", "routine": routine, "origin": originCard})
	if hasDay {
		ops = append(ops, core.Obj{"op": "week.add", "day": day})
	}
	message := trainers.Text(body["message"], 300)
	by := label(user)
	results := core.Arr{}
	applied, suggested, skipped := 0, 0, 0
	for _, mid := range uniqueStrings(ids) {
		member := core.UserByID(mid)
		// A name only for someone this trainer may see: an id list must not turn into a phone book.
		name := ""
		if member != nil {
			if _, _, anyShared := access(user, mid); anyShared {
				name = core.Str(member, "name")
			}
		}
		if member == nil || core.Bool(member, "disabled") {
			results = append(results, skippedRow(mid, "", "not-shared"))
			skipped++
			continue
		}
		if services.Budgets.Take("trainer.ops", core.Str(user, "id")) != 0 {
			results = append(results, skippedRow(mid, name, "rate-limited"))
			skipped++
			continue
		}
		a := services.Perms.Can(user, "apply", core.Obj{"memberId": mid}, "plans")
		s := a
		if !a.OK {
			s = services.Perms.Can(user, "suggest", core.Obj{"memberId": mid}, "plans")
		}
		if !s.OK {
			reason := "not-shared"
			if s.Status == http.StatusForbidden {
				reason = "level"
			}
			results = append(results, skippedRow(mid, name, reason))
			skipped++
			continue
		}
		if a.OK {
			if _, _, err := applyFor(member, ops, by, false, a.Via); err != nil {
				code, ok := opCode(err)
				if !ok {
					return core.Fail(err)
				}
				results = append(results, skippedRow(mid, name, code))
				skipped++
				continue
			}
			if message != "" {
				services.ShareLog.AddInbox(mid, core.Obj{"kind": "comment", "from": by,
					"grantId": a.Via, "text": message, "about": core.Str(routine, "name")})
			}
			services.Notify.Push(mid, "change", []string{core.Str(user, "name")}, nil)
			results = append(results, core.Obj{"memberId": mid, "name": name, "outcome": "applied"})
			applied++
			continue
		}
		if _, err := suggest(member, ops, by, s.Via, message); err != nil {
			code, ok := opCode(err)
			if !ok {
				return core.Fail(err)
			}
			results = append(results, skippedRow(mid, name, code))
			skipped++
			continue
		}
		results = append(results, core.Obj{"memberId": mid, "name": name, "outcome": "suggested"})
		suggested++
	}
	platformAudit(r, "trainer.assign", user, core.Str(routine, "name")+" â†’ "+itoa(applied+suggested))
	return core.JSON(200, core.Obj{"ok": true, "results": results, "applied": float64(applied),
		"suggested": float64(suggested), "skipped": float64(skipped)})
}

func skippedRow(memberID, name, reason string) core.Obj {
	return core.Obj{"memberId": memberID, "name": name, "outcome": "skipped", "reason": reason}
}

// POST /api/trainer/comment: a note on a workout, into the member's inbox.
func trainerComment(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	member := core.UserByID(trainers.IdOf(body["memberId"]))
	if member == nil || core.Bool(member, "disabled") {
		return notFoundMember()
	}
	memberID := core.Str(member, "id")
	may := services.Perms.Can(user, "comment", core.Obj{"memberId": memberID}, "workouts")
	if !may.OK {
		if may.Status == http.StatusForbidden {
			return core.JSON(403, core.Obj{"error": "they do not share workouts with you", "code": may.Reason})
		}
		return refuse(user, memberID)
	}
	msg := trainers.Text(body["text"], 1000)
	if msg == "" {
		return core.JSON(400, core.Obj{"error": "say something first", "code": "empty"})
	}
	S := core.ReadStateCached(memberID)
	if S == nil {
		S = core.Obj{}
	}
	want := jsString(body["workoutId"])
	var w core.Obj
	for _, x := range core.Records(S["workouts"]) {
		id := jsString(x["id"])
		if _, has := x["id"]; !has || x["id"] == nil {
			id = jsString(x["d"]) + "|" + jsString(x["start"])
		}
		if id == want {
			w = x
			break
		}
	}
	if w == nil {
		return core.JSON(404, core.Obj{"error": "no such workout", "code": "no-workout"})
	}
	by := actorOf(user, may.Via)
	item := services.ShareLog.AddInbox(memberID, core.Obj{"kind": "comment", "from": by,
		"grantId": may.Via, "workoutId": want,
		"workout": core.Obj{"d": w["d"], "name": core.JSSlice(core.Text(w["name"]), 80)}, "text": msg})
	services.ShareLog.Append(memberID, sharelog.Event{Ev: "trainer.comment", Actor: by, Cat: "workouts"})
	services.Notify.Push(memberID, "comment", []string{core.Str(user, "name")}, msg)
	return core.JSON(200, core.Obj{"ok": true, "id": core.Str(item, "id")})
}

// POST /api/trainer/leave-gym: stop working at a gym (members get the private offer).
func trainerLeaveGym(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	gid := trainers.IdOf(body["gymId"])
	if gid == "" || services.Org.StaffOf(gid, core.Str(user, "id"), "trainer") == nil {
		return core.JSON(404, core.Obj{"error": "you do not train there", "code": "not-trainer"})
	}
	if _, err := services.Org.SetStaff(gid, core.Str(user, "id"), "trainer", false, ""); err != nil {
		if res := opFail(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	n, err := trainers.TrainerLeaves(gid, core.Str(user, "id"))
	if err != nil {
		if res := opFail(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	msg := core.Str(services.Org.Gym(gid), "name")
	if msg == "" {
		msg = gid
	}
	platformAudit(r, "trainer.leave-gym", user, msg)
	return core.JSON(200, core.Obj{"ok": true, "members": float64(n)})
}

/* ---------------------------------------------------------------- the gym lead */

// GET /api/gym: the gym's trainers and members, and of each member only what their own lead row
// lets through (never more than view).
func gymView(r *web.Request, user core.Obj) *web.Response {
	gid := trainers.IdOf(r.URL.Query().Get("id"))
	may := permissions.Result{Status: 404}
	if gid != "" {
		may = services.Perms.Can(user, "gym:members", core.Obj{"gymId": gid}, "")
	}
	if !may.OK {
		return core.JSON(404, core.Obj{"error": "no such gym", "code": "not-found"})
	}
	today := todayOf(r)
	o := services.Org.Get()
	live := func(r core.Obj) bool { return !core.Truthy(r["until"]) }
	trainerIDs := []string{}
	for _, s := range core.Records(o["staff"]) {
		if core.Str(s, "gymId") == gid && core.Str(s, "role") == "trainer" && live(s) {
			trainerIDs = append(trainerIDs, core.Str(s, "userId"))
		}
	}
	gymGrants := []core.Obj{}
	for _, g := range core.Records(o["grants"]) {
		if core.Str(g, "gymId") == gid && core.Str(g, "status") == "active" {
			gymGrants = append(gymGrants, g)
		}
	}
	trainerRows := core.Arr{}
	for _, id := range trainerIDs {
		p := trainers.Person(id)
		count := 0
		for _, g := range gymGrants {
			if core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == id {
				count++
			}
		}
		p["members"] = float64(count)
		trainerRows = append(trainerRows, p)
	}
	members := core.Arr{}
	for _, m := range core.Records(o["memberships"]) {
		if core.Str(m, "gymId") != gid || !live(m) {
			continue
		}
		u := core.UserByID(core.Str(m, "userId"))
		if u == nil || core.Bool(u, "disabled") {
			continue
		}
		uid := core.Str(u, "id")
		var lead core.Obj
		for _, g := range gymGrants {
			if core.Str(g, "kind") == "lead" && core.Str(g, "memberId") == uid {
				lead = g
				break
			}
		}
		var levels core.Obj
		if lead != nil {
			levels = scopes.CleanScopes(lead["scopes"], "view")
		} else {
			levels = scopes.CleanScopes(core.Obj{}, "view")
		}
		shares := []string{}
		for _, c := range scopes.CategoryIDs {
			if scopes.Rank(core.Text(levels[c])) > 0 {
				shares = append(shares, c)
			}
		}
		var S core.Obj
		if len(shares) > 0 {
			S = core.ReadStateCached(uid)
		}
		sum := trainerops.Summarize(S, levels, trainerops.SummaryOptions{Today: today})
		if core.Text(levels["metrics"]) != "off" {
			lookedAt(uid, core.Obj{"kind": "lead", "id": core.Str(user, "id"), "name": core.Str(user, "name")},
				"metrics")
		}
		sees := core.Arr{}
		for _, g := range gymGrants {
			if core.Str(g, "kind") == "trainer" && core.Str(g, "memberId") == uid &&
				contains(trainerIDs, core.Str(g, "granteeId")) {
				sees = append(sees, trainers.Person(core.Str(g, "granteeId")))
			}
		}
		members = append(members, core.Obj{"member": trainers.Person(uid), "since": m["since"],
			"sharesWithLead": len(shares) > 0, "levels": levels, "trainers": sees, "summary": sum})
	}
	codes := core.Arr{}
	for _, c := range core.Records(services.Org.CodesOf(core.Str(user, "id"))) {
		if core.Str(c, "kind") == "gym" && core.Str(c, "gymId") == gid {
			codes = append(codes, core.Obj{"id": c["id"], "uses": c["uses"], "maxUses": c["maxUses"],
				"expires": c["expires"]})
		}
	}
	return core.JSON(200, core.Obj{"gym": trainers.GymCard(gid), "leadMode": services.Org.LeadMode(),
		"today": today, "trainers": trainerRows, "members": members, "codes": codes,
		"iAmTrainer": services.Org.StaffOf(gid, core.Str(user, "id"), "trainer") != nil})
}

// POST /api/gym/code: a join code for the gym (GY-â€¦), shown once.
func gymCode(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	gid := trainers.IdOf(body["gymId"])
	may := services.Perms.Can(user, "gym:invite", core.Obj{"gymId": gid}, "")
	if !may.OK {
		status := http.StatusForbidden
		if may.Status == http.StatusNotFound {
			status = http.StatusNotFound
		}
		return core.JSON(status, core.Obj{"error": "only the gym lead hands out its code", "code": may.Reason})
	}
	maxUses, days := 50, 30
	if n := numOr0(body["maxUses"]); n != 0 {
		maxUses = int(n)
	}
	if n := numOr0(body["days"]); n != 0 {
		days = int(n)
	}
	code, err := services.Org.CreateCode(orgstore.CodeInput{OwnerID: core.Str(user, "id"), GymID: gid,
		Kind: "gym", MaxUses: maxUses, Days: days})
	if err != nil {
		if res := opFail(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	platformAudit(r, "gym.code", user, core.Str(services.Org.Gym(gid), "name"))
	return core.JSON(200, core.Obj{"id": code.Row["id"], "code": code.Code,
		"link":    core.Origin + "/#/settings/trainer?code=" + url.QueryEscape(code.Code),
		"expires": code.Row["expires"], "maxUses": code.Row["maxUses"], "gymId": gid})
}

// POST /api/gym/staff: add or remove a trainer of the gym, by account id.
func gymStaff(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	gid := trainers.IdOf(body["gymId"])
	may := services.Perms.Can(user, "gym:staff", core.Obj{"gymId": gid, "role": "trainer"}, "")
	if !may.OK {
		return core.JSON(404, core.Obj{"error": "no such gym", "code": "not-found"})
	}
	raw := trainers.Text(body["user"], 80)
	target := core.UserByID(trainers.IdOf(raw))
	off := false
	if on, ok := body["on"]; ok && on == false {
		off = true
	}
	if target == nil && raw != "" && !off {
		return core.JSON(404, core.Obj{"error": "no account with that id", "code": "no-user"})
	}
	if target == nil || core.Bool(target, "disabled") {
		return core.JSON(404, core.Obj{"error": "no such account", "code": "no-user"})
	}
	on := !off
	was := services.Org.StaffOf(gid, core.Str(target, "id"), "trainer") != nil
	if _, err := services.Org.SetStaff(gid, core.Str(target, "id"), "trainer", on, ""); err != nil {
		if res := opFail(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	if was && !on {
		if _, err := trainers.TrainerLeaves(gid, core.Str(target, "id")); err != nil {
			if res := opFail(err); res != nil {
				return res
			}
			return core.Fail(err)
		}
	}
	if !was && on {
		if err := trainers.TrainerReturns(gid, core.Str(target, "id")); err != nil {
			if res := opFail(err); res != nil {
				return res
			}
			return core.Fail(err)
		}
	}
	ev := "gym.staff.remove"
	if on {
		ev = "gym.staff.add"
	}
	msg := core.Str(services.Org.Gym(gid), "name")
	if msg == "" {
		msg = gid
	}
	platformAuditTarget(r, ev, user, target, msg)
	return core.JSON(200, core.Obj{"ok": true, "trainer": trainers.Person(core.Str(target, "id")), "on": on})
}

/* ---------------------------------------------------------------- the member */

// GET /api/sharing/inbox: suggestions, comments, notices, offers, and what trainers changed.
func sharingInbox(r *web.Request, user core.Obj) *web.Response {
	uid := core.Str(user, "id")
	// Offers nobody answered in time end here as anywhere: whichever request comes first.
	if _, err := services.Org.ExpireOffers(); err != nil {
		return core.Fail(err)
	}
	now := core.NowMs()
	services.ShareLog.UpdateInbox(uid, func(i core.Obj) bool {
		return core.Str(i, "status") == "open" && core.Truthy(i["expires"]) && core.Num(i, "expires") <= now
	}, core.Obj{"status": "expired", "answeredAt": now})
	all := core.Records(services.ShareLog.Inbox(uid))
	items := core.Arr{}
	for i := len(all) - 1; i >= 0 && len(items) < 100; i-- {
		rest := core.Obj{}
		for k, v := range all[i] {
			if k != "ops" {
				rest[k] = v
			}
		}
		items = append(items, rest)
	}
	undo := core.Arr{}
	undos := core.Records(services.ShareLog.Undos(uid))
	for i := len(undos) - 1; i >= 0 && len(undo) < 50; i-- {
		u := undos[i]
		canUndo := !core.Truthy(u["undoneAt"]) && core.Num(u, "at") > now-undoDays*dayMs
		undo = append(undo, core.Obj{"id": core.Str(u, "id"), "at": u["at"], "by": u["by"],
			"accepted": core.Truthy(u["accepted"]), "cats": u["cats"], "summary": u["summary"],
			"undoneAt": orNil(u["undoneAt"]), "canUndo": canUndo})
	}
	unseen := 0
	for _, i := range core.Records(items) {
		if !core.Truthy(i["seen"]) && core.Str(i, "status") == "open" {
			unseen++
		}
	}
	return core.JSON(200, core.Obj{"items": items, "undo": undo, "unseen": float64(unseen)})
}

// POST /api/sharing/inbox/seen: mark as seen.
func sharingSeen(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	var ids map[string]bool
	if raw, ok := body["ids"].(core.Arr); ok {
		ids = map[string]bool{}
		for _, v := range raw {
			ids[core.Text(v)] = true
		}
	}
	hit := services.ShareLog.UpdateInbox(uid, func(i core.Obj) bool {
		if core.Truthy(i["seen"]) {
			return false
		}
		return ids == nil || ids[core.Str(i, "id")]
	}, core.Obj{"seen": true})
	return core.JSON(200, core.Obj{"ok": true, "seen": float64(len(hit))})
}

// POST /api/sharing/inbox/answer: take or leave a suggestion or an offer, dismiss a notice.
func sharingAnswer(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	want := jsOrEmpty(body["id"])
	var item core.Obj
	for _, i := range core.Records(services.ShareLog.Inbox(uid)) {
		if core.Str(i, "id") == want {
			item = i
			break
		}
	}
	if item == nil {
		return core.JSON(404, core.Obj{"error": "nothing like that in your inbox", "code": "no-item"})
	}
	yes := body["accept"] == true
	id := core.Str(item, "id")
	done := func(status string) {
		services.ShareLog.UpdateInbox(uid, func(i core.Obj) bool { return core.Str(i, "id") == id },
			core.Obj{"status": status, "seen": true, "answeredAt": core.NowMs()})
	}
	kind := core.Str(item, "kind")
	if kind == "notice" || kind == "comment" {
		done("read")
		return core.JSON(200, core.Obj{"ok": true, "status": "read"})
	}
	if core.Str(item, "status") != "open" {
		return core.JSON(410, core.Obj{"error": "that one is not open any more", "code": "not-open",
			"status": item["status"]})
	}
	if kind == "suggest" {
		grantID := strOr(item["grantId"])
		g := services.Org.Grant(grantID)
		if g == nil || core.Str(g, "status") != "active" || trainers.PausedWhy(g) != nil {
			done("expired")
			return core.JSON(410, core.Obj{"error": "that connection ended, so the suggestion did too",
				"code": "expired"})
		}
		if !yes {
			done("declined")
			services.ShareLog.Append(uid, sharelog.Event{Ev: "suggest.decline", Actor: trainers.Self(user),
				Peer: core.Sub(item, "from")})
			return core.JSON(200, core.Obj{"ok": true, "status": "declined"})
		}
		ops := core.Records(item["ops"])
		by := core.Sub(item, "from")
		undo, _, err := applyFor(user, ops, by, true, item["grantId"])
		if err != nil {
			if res := opFail(err); res != nil {
				return res
			}
			return core.Fail(err)
		}
		done("accepted")
		return core.JSON(200, core.Obj{"ok": true, "status": "accepted", "undoId": undo["id"]})
	}
	if kind == "offer" {
		grantID := strOr(item["grantId"])
		g := services.Org.Grant(grantID)
		if !yes {
			if g != nil && core.Str(g, "status") != "ended" {
				if _, err := services.Org.EndGrant(core.Str(g, "id"), "member"); err != nil {
					if res := opFail(err); res != nil {
						return res
					}
					return core.Fail(err)
				}
				trainers.LapseSuggestions(uid, []string{core.Str(g, "id")})
			}
			done("declined")
			services.ShareLog.Append(uid, sharelog.Event{Ev: "grant.end", Actor: trainers.Self(user),
				Peer: core.Sub(item, "from"), GrantID: grantID})
			return core.JSON(200, core.Obj{"ok": true, "status": "declined"})
		}
		// The trainer lost the right to train freely since the offer: nothing to stay connected to.
		if g != nil && !core.Truthy(services.Org.RolesOf(core.Str(g, "granteeId"))["freeTrainer"]) {
			done("lapsed")
			return core.JSON(409, core.Obj{"error": "they cannot train people privately on this server",
				"code": "not-free"})
		}
		if res := trainers.ConsentBody(body["consent"], "trainer"); res != nil {
			return res
		}
		p, err := services.Org.StayPrivate(orgstore.PrivateInput{MemberID: uid, GrantID: grantID,
			Lang: core.Text(body["lang"])})
		if err != nil {
			if res := opFail(err); res != nil {
				return res
			}
			return core.Fail(err)
		}
		done("accepted")
		services.ShareLog.Append(uid, sharelog.Event{Ev: "grant.private", Actor: trainers.Self(user),
			Peer: core.Sub(item, "from"), GrantID: core.Str(p, "id")})
		return core.JSON(200, core.Obj{"ok": true, "status": "accepted", "grantId": core.Str(p, "id"),
			"paused": trainers.PausedWhy(p)})
	}
	return core.JSON(400, core.Obj{"error": "cannot answer that", "code": "kind"})
}

// jsOrEmpty is `String(v || ”)`: an id from a request body, "" when it is not one.
func jsOrEmpty(v any) string {
	if !core.Truthy(v) {
		return ""
	}
	return jsString(v)
}

// POST /api/sharing/undo: undo one change a trainer made, as the member's own newest edit.
func sharingUndo(r *web.Request, user core.Obj) *web.Response {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	uid := core.Str(user, "id")
	want := jsOrEmpty(body["id"])
	var u core.Obj
	for _, x := range core.Records(services.ShareLog.Undos(uid)) {
		if core.Str(x, "id") == want {
			u = x
			break
		}
	}
	if u == nil {
		return core.JSON(404, core.Obj{"error": "nothing to undo there", "code": "no-undo"})
	}
	if core.Truthy(u["undoneAt"]) {
		return core.JSON(409, core.Obj{"error": "already undone", "code": "already-undone"})
	}
	if core.Num(u, "at") < core.NowMs()-undoDays*dayMs {
		return core.JSON(410, core.Obj{"error": "too old to undo", "code": "too-old"})
	}
	fp := core.Sub(u, "fp")
	touched := core.Records(u["touched"])
	inverse := core.Records(u["inverse"])
	force := body["force"] == true
	res, err := datasync.WriteAs(uid, func(S core.Obj, t float64) any {
		now := trainerops.FingerprintOf(S, touched)
		moved := false
		for k, v := range fp {
			if !reflect.DeepEqual(now[k], v) {
				moved = true
			}
		}
		if moved && !force {
			return true
		}
		trainerops.ApplyRestores(S, inverse, t)
		return false
	}, datasync.WriteAsOptions{SkipIf: func(v any) bool {
		b, _ := v.(bool)
		return b
	}})
	if err != nil {
		if res := opFail(err); res != nil {
			return res
		}
		return core.Fail(err)
	}
	if b, _ := res.(bool); b {
		return core.JSON(409, core.Obj{"error": "you changed it since; undo anyway?", "code": "changed-since"})
	}
	services.ShareLog.MarkUndone(uid, core.Str(u, "id"))
	services.ShareLog.Append(uid, sharelog.Event{Ev: "trainer.undo", Actor: trainers.Self(user),
		Peer: core.Sub(u, "by"), Msg: summaryLine(core.List(u, "summary"))})
	return core.JSON(200, core.Obj{"ok": true})
}

// GET /api/sharing/preview: "See what Marco sees", the very projection that connection gets.
func sharingPreview(r *web.Request, user core.Obj) *web.Response {
	uid := core.Str(user, "id")
	g := services.Org.Grant(trainers.IdOf(r.URL.Query().Get("grant")))
	if g == nil || core.Str(g, "memberId") != uid || core.Str(g, "status") == "ended" {
		return core.JSON(404, core.Obj{"error": "no such connection", "code": "no-grant"})
	}
	capLevel := "apply"
	if core.Str(g, "kind") == "lead" {
		capLevel = "view"
	}
	levels := scopes.CleanScopes(g["scopes"], capLevel)
	for _, c := range scopes.CategoryIDs {
		if core.Text(levels[c]) != "off" {
			levels[c] = "view"
		}
	}
	today := todayOf(r)
	var nut any
	if core.Text(levels["nutrition"]) != "off" {
		status := "not-linked"
		if services.Nutrition != nil {
			status = services.Nutrition.Status(uid)
		}
		nut = core.Obj{"status": status}
	}
	out := core.Obj{"member": trainers.Person(uid), "today": today, "levels": scopes.CleanScopes(g["scopes"], capLevel),
		"comments": core.Arr{}, "suggestions": core.Arr{}, "changes": core.Arr{}}
	proj := trainerops.Project(core.ReadStateCached(uid), levels, trainerops.ProjectOptions{
		Today: today, Nutrition: nut,
	})
	for k, v := range proj {
		out[k] = v
	}
	return core.JSON(200, out)
}
