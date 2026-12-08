/*
permissions: every role, and the abuse cases from the trainer design (8.4). The store runs in

	memory (fakeOrg below is trainers/org-store.js for the calls these tests make), and the users
	are a fixed list, so every case reads like the story it tells.
*/
package permissions

import (
	"fmt"
	"testing"
	"time"

	"app/core"
	"app/scopes"
)

// fakeOrg is createOrgStore({file: null, leadMode}) for the calls these tests make: the same
// rows, the same shapes, nothing on disk.
type fakeOrg struct {
	doc      core.Obj
	leadMode string
	seq      int
}

func newFakeOrg(leadMode string) *fakeOrg {
	o := &fakeOrg{doc: core.Obj{"v": float64(1)}, leadMode: leadMode}
	for _, k := range []string{"gyms", "staff", "trainers", "memberships", "grants", "consents", "codes"} {
		o.doc[k] = core.Arr{}
	}
	return o
}

func (o *fakeOrg) Get() core.Obj { return o.doc }

func (o *fakeOrg) push(k string, v core.Obj) { o.doc[k] = append(core.List(o.doc, k), v) }

func (o *fakeOrg) next(prefix string) string {
	o.seq++
	return fmt.Sprintf("%s%d", prefix, o.seq)
}

func now() float64 { return float64(time.Now().UnixMilli()) }

func (o *fakeOrg) createGym(name string) core.Obj {
	g := core.Obj{"id": o.next("g_"), "name": name, "contact": "", "created": now(), "disabled": false}
	o.push("gyms", g)
	return g
}

func (o *fakeOrg) updateGym(gid string, disabled bool) {
	for _, g := range core.Records(o.doc["gyms"]) {
		if core.Str(g, "id") == gid {
			g["disabled"] = disabled
		}
	}
}

func (o *fakeOrg) setStaff(gid, uid, role string, on bool) {
	for _, s := range core.Records(o.doc["staff"]) {
		if core.Str(s, "gymId") != gid || core.Str(s, "userId") != uid || core.Str(s, "role") != role || !live(s) {
			continue
		}
		if !on {
			s["until"] = now()
		}
		return
	}
	if on {
		o.push("staff", core.Obj{"gymId": gid, "userId": uid, "role": role, "since": now(), "until": nil})
	}
}

func (o *fakeOrg) setFreeTrainer(uid string, on bool) {
	for _, t := range core.Records(o.doc["trainers"]) {
		if core.Str(t, "userId") == uid && live(t) {
			if !on {
				t["until"] = now()
			}
			return
		}
	}
	if on {
		o.push("trainers", core.Obj{"userId": uid, "since": now(), "until": nil})
	}
}

func (o *fakeOrg) isMember(gid, uid string) bool {
	for _, m := range core.Records(o.doc["memberships"]) {
		if core.Str(m, "gymId") == gid && core.Str(m, "userId") == uid && live(m) {
			return true
		}
	}
	return false
}

func (o *fakeOrg) createCode(ownerId, gymId string) core.Obj {
	row := core.Obj{"id": o.next("k_"), "ownerId": ownerId, "gymId": nil, "uses": float64(0), "maxUses": float64(1)}
	if gymId != "" {
		row["gymId"] = gymId
	}
	o.push("codes", row)
	return row
}

func (o *fakeOrg) connect(memberId string, code core.Obj, s core.Obj, leadPicked core.Obj) (core.Obj, core.Obj) {
	gid := core.Str(code, "gymId")
	t := core.Obj{"id": o.next("gr_"), "memberId": memberId, "kind": "trainer",
		"granteeId": core.Str(code, "ownerId"), "gymId": nil, "scopes": scopes.CleanScopes(s), "status": "pending"}
	if gid != "" {
		t["gymId"] = gid
	}
	o.push("grants", t)
	var lead core.Obj
	if gid != "" {
		if !o.isMember(gid, memberId) {
			o.push("memberships", core.Obj{"gymId": gid, "userId": memberId, "since": now(), "until": nil})
		}
		if o.leadMode != "none" {
			lead = core.Obj{"id": o.next("gr_"), "memberId": memberId, "kind": "lead", "granteeId": gid,
				"gymId": gid, "scopes": scopes.LeadScopes(o.leadMode, t["scopes"], leadPicked), "status": "pending"}
			t["pairId"] = lead["id"]
			lead["pairId"] = t["id"]
			o.push("grants", lead)
		}
	}
	return t, lead
}

func (o *fakeOrg) answer(trainerId, grantID string) core.Obj {
	g := o.grantByID(grantID)
	if g == nil {
		return nil
	}
	g["status"] = "active"
	if pair := o.grantByID(core.Str(g, "pairId")); pair != nil && core.Str(pair, "status") == "pending" {
		pair["status"] = "active"
	}
	return g
}

func (o *fakeOrg) grantByID(grantID string) core.Obj {
	for _, g := range core.Records(o.doc["grants"]) {
		if core.Str(g, "id") == grantID {
			return g
		}
	}
	return nil
}

func (o *fakeOrg) end(g core.Obj, by string) {
	if g == nil || core.Str(g, "status") == "ended" {
		return
	}
	g["status"] = "ended"
	g["endedAt"] = now()
	g["endedBy"] = by
}

// endGrant: either side ends a connection. The member's trainer grant takes its lead row with it.
func (o *fakeOrg) endGrant(grantID, by string) {
	g := o.grantByID(grantID)
	o.end(g, by)
	if core.Str(g, "kind") == "trainer" {
		o.end(o.grantByID(core.Str(g, "pairId")), by)
	}
}

func (o *fakeOrg) leaveGym(memberId, gymId string) {
	for _, m := range core.Records(o.doc["memberships"]) {
		if core.Str(m, "gymId") == gymId && core.Str(m, "userId") == memberId && live(m) {
			m["until"] = now()
		}
	}
	for _, g := range core.Records(o.doc["grants"]) {
		if core.Str(g, "memberId") == memberId && core.Str(g, "gymId") == gymId {
			o.end(g, "member")
		}
	}
}

type world struct {
	users []core.Obj
	flags core.Obj
	org   *fakeOrg
	perms *Permissions
	fit   core.Obj
	iron  core.Obj
}

func newWorld(trainers, adminDataView bool, leadMode string) *world {
	w := &world{
		users: []core.Obj{
			{"id": "owner", "name": "Olga", "admin": true, "owner": true},
			{"id": "admin", "name": "Adam", "admin": true},
			{"id": "lead", "name": "Lena"},
			{"id": "lead2", "name": "Lars"},
			{"id": "marco", "name": "Marco"},
			{"id": "sara", "name": "Sara"},
			{"id": "free", "name": "Fritz"},
			{"id": "lea", "name": "Lea"},
			{"id": "tim", "name": "Tim"},
			{"id": "off", "name": "Otto", "disabled": true},
		},
		flags: core.Obj{"trainers": trainers, "adminDataView": adminDataView, "sharing": true},
		org:   newFakeOrg(leadMode),
	}
	w.perms = CreatePermissions(Config{
		Org:      w.org,
		UserByID: w.u,
		IsAdmin:  func(u core.Obj) bool { return core.Bool(u, "admin") },
		IsOwner:  func(u core.Obj) bool { return core.Bool(u, "owner") },
		Flags:    func() core.Obj { return w.flags },
	})
	w.fit = w.org.createGym("FitBox")
	w.iron = w.org.createGym("Iron Den")
	fitID, ironID := core.Str(w.fit, "id"), core.Str(w.iron, "id")
	w.org.setStaff(fitID, "lead", "lead", true)
	w.org.setStaff(fitID, "marco", "trainer", true)
	w.org.setStaff(ironID, "lead2", "lead", true)
	w.org.setStaff(ironID, "sara", "trainer", true)
	w.org.setFreeTrainer("free", true)
	return w
}

// u is byId: a user record, or nil.
func (w *world) u(id string) core.Obj {
	for _, x := range w.users {
		if core.Str(x, "id") == id {
			return x
		}
	}
	return nil
}

func (w *world) can(actor core.Obj, action string, subject core.Obj, category string) Result {
	return w.perms.Can(actor, action, subject, category)
}

// link: a member says yes to a trainer's code, the trainer confirms.
func (w *world) link(memberId, trainerId, gymId string, s core.Obj, leadPicked core.Obj) (core.Obj, core.Obj) {
	code := w.org.createCode(trainerId, gymId)
	grant, lead := w.org.connect(memberId, code, s, leadPicked)
	w.org.answer(trainerId, core.Str(grant, "id"))
	return grant, lead
}

func (w *world) fitID() string  { return core.Str(w.fit, "id") }
func (w *world) ironID() string { return core.Str(w.iron, "id") }

var allScopes = core.Obj{
	"metrics": "view", "workouts": "apply", "plans": "apply", "bodyweight": "suggest",
	"measurements": "view", "photos": "view", "notes": "view", "nutrition": "view",
}

func member(id string) core.Obj { return core.Obj{"memberId": id} }

func allow(t *testing.T, r Result) {
	t.Helper()
	if !r.OK {
		t.Fatalf("want allowed, got %+v", r)
	}
}

func refuse(t *testing.T, r Result, status int) {
	t.Helper()
	if r.OK || r.Status != status {
		t.Fatalf("want %d refusal, got %+v", status, r)
	}
}

func TestMemberAlwaysMayOnTheirOwnData(t *testing.T) {
	w := newWorld(true, false, "row")
	for _, cat := range scopes.CategoryIDs {
		for _, a := range []string{"view", "suggest", "apply"} {
			allow(t, w.can(w.u("lea"), a, member("lea"), cat))
		}
	}
}

func TestStudioTrainerGetsExactlyTheLevelsPicked(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), core.Obj{"metrics": "view", "workouts": "view", "plans": "suggest", "bodyweight": "apply"}, nil)
	m := w.u("marco")
	allow(t, w.can(m, "view", member("lea"), "workouts"))
	refuse(t, w.can(m, "suggest", member("lea"), "workouts"), 403)
	allow(t, w.can(m, "suggest", member("lea"), "plans"))
	refuse(t, w.can(m, "apply", member("lea"), "plans"), 403)
	allow(t, w.can(m, "apply", member("lea"), "bodyweight"))
	// Off is "no such member", not "forbidden".
	refuse(t, w.can(m, "view", member("lea"), "photos"), 404)
	// Comments ride on workouts: view.
	allow(t, w.can(m, "comment", member("lea"), "workouts"))
	refuse(t, w.can(m, "comment", member("lea"), "plans"), 403)
}

func TestPendingConnectionGivesNothingUntilConfirmed(t *testing.T) {
	w := newWorld(true, false, "row")
	code := w.org.createCode("marco", w.fitID())
	grant, _ := w.org.connect("lea", code, allScopes, nil)
	refuse(t, w.can(w.u("marco"), "view", member("lea"), "workouts"), 404)
	w.org.answer("marco", core.Str(grant, "id"))
	allow(t, w.can(w.u("marco"), "view", member("lea"), "workouts"))
}

func TestExTrainerAfterDisconnect(t *testing.T) {
	w := newWorld(true, false, "row")
	grant, _ := w.link("lea", "marco", w.fitID(), allScopes, nil)
	allow(t, w.can(w.u("marco"), "view", member("lea"), "workouts"))
	w.org.endGrant(core.Str(grant, "id"), "member")
	refuse(t, w.can(w.u("marco"), "view", member("lea"), "workouts"), 404)
	// And the trainer side: Tim disconnects from the trainer's end.
	timGrant, _ := w.link("tim", "free", "", allScopes, nil)
	w.org.endGrant(core.Str(timGrant, "id"), "trainer")
	refuse(t, w.can(w.u("free"), "view", member("tim"), "workouts"), 404)
	// The lead row went with Lea's trainer grant.
	refuse(t, w.can(w.u("lead"), "view", member("lea"), "workouts"), 404)
}

func TestTrainerWhoLeftTheGymIsPaused(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), allScopes, nil)
	w.org.setStaff(w.fitID(), "marco", "trainer", false)
	refuse(t, w.can(w.u("marco"), "view", member("lea"), "workouts"), 404)
	w.org.setStaff(w.fitID(), "marco", "trainer", true)
	allow(t, w.can(w.u("marco"), "view", member("lea"), "workouts"))
	// A disabled gym pauses its trainers and its lead alike.
	w.org.updateGym(w.fitID(), true)
	refuse(t, w.can(w.u("marco"), "view", member("lea"), "workouts"), 404)
	refuse(t, w.can(w.u("lead"), "view", member("lea"), "workouts"), 404)
}

func TestFreeTrainerStatusTakenAway(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("tim", "free", "", allScopes, nil)
	allow(t, w.can(w.u("free"), "view", member("tim"), "metrics"))
	w.org.setFreeTrainer("free", false)
	refuse(t, w.can(w.u("free"), "view", member("tim"), "metrics"), 404)
}

func TestMemberWithSeveralTrainers(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), core.Obj{"metrics": "view", "workouts": "view"}, nil)
	w.link("lea", "free", "", core.Obj{"metrics": "view", "plans": "apply", "bodyweight": "view"}, nil)
	m, f := w.u("marco"), w.u("free")
	allow(t, w.can(m, "view", member("lea"), "workouts"))
	refuse(t, w.can(m, "view", member("lea"), "plans"), 404)
	refuse(t, w.can(m, "view", member("lea"), "bodyweight"), 404)
	allow(t, w.can(f, "apply", member("lea"), "plans"))
	refuse(t, w.can(f, "view", member("lea"), "workouts"), 404)
	// Ending one leaves the other alone.
	var fg core.Obj
	for _, g := range core.Records(w.org.Get()["grants"]) {
		if core.Str(g, "granteeId") == "free" && core.Str(g, "memberId") == "lea" {
			fg = g
		}
	}
	w.org.endGrant(core.Str(fg, "id"), "member")
	refuse(t, w.can(f, "view", member("lea"), "metrics"), 404)
	allow(t, w.can(m, "view", member("lea"), "metrics"))
}

func TestGymLeadSeesThroughTheirOwnRow(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), allScopes, core.Obj{"metrics": "view", "workouts": "view", "plans": "view", "bodyweight": "off"})
	l := w.u("lead")
	allow(t, w.can(l, "view", member("lea"), "workouts"))
	refuse(t, w.can(l, "suggest", member("lea"), "plans"), 403)   // the lead row never writes
	refuse(t, w.can(l, "view", member("lea"), "bodyweight"), 404) // untick one category
	// A lead in another studio sees nothing of Lea, and cannot tell she exists.
	refuse(t, w.can(w.u("lead2"), "view", member("lea"), "workouts"), 404)
	// Nor can a trainer of the other studio.
	refuse(t, w.can(w.u("sara"), "view", member("lea"), "metrics"), 404)
	// The lead manages trainers in their own gym only, and never other leads.
	allow(t, w.can(l, "gym:staff", core.Obj{"gymId": w.fitID(), "role": "trainer"}, ""))
	refuse(t, w.can(l, "gym:staff", core.Obj{"gymId": w.fitID(), "role": "lead"}, ""), 403)
	refuse(t, w.can(l, "gym:staff", core.Obj{"gymId": w.ironID(), "role": "trainer"}, ""), 403)
	allow(t, w.can(l, "gym:members", core.Obj{"gymId": w.fitID()}, ""))
	refuse(t, w.can(l, "gym:members", core.Obj{"gymId": w.ironID()}, ""), 404)
}

func TestMemberWhoLeavesTheGym(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), allScopes, nil)
	w.link("lea", "free", "", allScopes, nil)
	w.org.leaveGym("lea", w.fitID())
	refuse(t, w.can(w.u("lead"), "view", member("lea"), "metrics"), 404)
	refuse(t, w.can(w.u("marco"), "view", member("lea"), "metrics"), 404)
	allow(t, w.can(w.u("free"), "view", member("lea"), "metrics"))
}

func TestLeadModes(t *testing.T) {
	m := newWorld(true, false, "mirror")
	m.link("lea", "marco", m.fitID(), core.Obj{"metrics": "view", "plans": "apply"}, core.Obj{"metrics": "off"})
	allow(t, m.can(m.u("lead"), "view", member("lea"), "metrics")) // mirror ignores a pick
	allow(t, m.can(m.u("lead"), "view", member("lea"), "plans"))
	refuse(t, m.can(m.u("lead"), "suggest", member("lea"), "plans"), 403)
	n := newWorld(true, false, "none")
	n.link("lea", "marco", n.fitID(), allScopes, nil)
	refuse(t, n.can(n.u("lead"), "view", member("lea"), "metrics"), 404)
}

func TestAdminDataView(t *testing.T) {
	w := newWorld(true, false, "row")
	a := w.u("admin")
	r := w.can(a, "admin:data-view", member("lea"), "")
	refuse(t, r, 403)
	if r.Reason != "data-view-off" {
		t.Fatalf("want data-view-off, got %+v", r)
	}
	// Being admin is never a way into the trainer routes either.
	refuse(t, w.can(a, "view", member("lea"), "workouts"), 404)
	refuse(t, w.can(w.u("owner"), "view", member("lea"), "workouts"), 404)
	w.flags["adminDataView"] = true
	allow(t, w.can(a, "admin:data-view", member("lea"), ""))
	refuse(t, w.can(a, "admin:data-view", member("nobody"), ""), 404)
	refuse(t, w.can(w.u("marco"), "admin:data-view", member("lea"), ""), 403)
	// Admins create and run gyms; nobody else does.
	allow(t, w.can(a, "gym:create", nil, ""))
	refuse(t, w.can(w.u("lead"), "gym:create", nil, ""), 403)
	refuse(t, w.can(w.u("marco"), "gym:manage", core.Obj{"gymId": w.fitID()}, ""), 403)
}

func TestWhoMayInvite(t *testing.T) {
	w := newWorld(true, false, "row")
	allow(t, w.can(w.u("marco"), "trainer:invite", core.Obj{"gymId": w.fitID()}, ""))
	refuse(t, w.can(w.u("marco"), "trainer:invite", core.Obj{"gymId": w.ironID()}, ""), 403)
	refuse(t, w.can(w.u("marco"), "trainer:invite", core.Obj{}, ""), 403) // not a free trainer
	allow(t, w.can(w.u("free"), "trainer:invite", core.Obj{}, ""))
	refuse(t, w.can(w.u("lead"), "trainer:invite", core.Obj{"gymId": w.fitID()}, ""), 403) // a lead trains only with a trainer role
	refuse(t, w.can(w.u("lea"), "trainer:invite", core.Obj{}, ""), 403)
	refuse(t, w.can(w.u("admin"), "trainer:invite", core.Obj{}, ""), 403)
}

func TestDisabledSignedOutAndTheTrainersSwitch(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), allScopes, nil)
	refuse(t, w.can(nil, "view", member("lea"), "metrics"), 401)
	refuse(t, w.can(w.u("off"), "view", member("lea"), "metrics"), 401)
	// A disabled member is not there for a trainer.
	w.u("lea")["disabled"] = true
	refuse(t, w.can(w.u("marco"), "view", member("lea"), "metrics"), 404)
	w.u("lea")["disabled"] = false
	w.flags["trainers"] = false
	r := w.can(w.u("marco"), "view", member("lea"), "metrics")
	refuse(t, r, 404)
	if r.Reason != "off" {
		t.Fatalf("want off, got %+v", r)
	}
	refuse(t, w.can(w.u("marco"), "trainer:invite", core.Obj{"gymId": w.fitID()}, ""), 404)
	refuse(t, w.can(w.u("marco"), "view", member("lea"), "bogus"), 404)
}

func TestStoredLeadGrantWithWriteLevelsIsStillView(t *testing.T) {
	w := newWorld(true, false, "row")
	_, lead := w.link("lea", "marco", w.fitID(), allScopes, nil)
	core.Sub(lead, "scopes")["plans"] = "apply" // a hand-edited org.json
	refuse(t, w.can(w.u("lead"), "apply", member("lea"), "plans"), 403)
	allow(t, w.can(w.u("lead"), "view", member("lea"), "plans"))
}

func TestLibrary(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), allScopes, nil) // Lea is now a FitBox member
	open := core.Obj{"id": "s_1", "owner": "lea", "status": "live", "gymId": nil}
	studio := core.Obj{"id": "s_2", "owner": "lea", "status": "live", "gymId": w.fitID()}
	hidden := core.Obj{"id": "s_3", "owner": "lea", "status": "hidden", "gymId": nil}
	allow(t, w.can(w.u("tim"), "library:read", core.Obj{"item": open}, ""))
	refuse(t, w.can(w.u("tim"), "library:read", core.Obj{"item": studio}, ""), 404)
	allow(t, w.can(w.u("marco"), "library:read", core.Obj{"item": studio}, ""))
	refuse(t, w.can(w.u("lead2"), "library:import", core.Obj{"item": studio}, ""), 404)
	refuse(t, w.can(w.u("tim"), "library:read", core.Obj{"item": hidden}, ""), 404)
	allow(t, w.can(w.u("lea"), "library:read", core.Obj{"item": hidden}, "")) // the owner sees their own
	refuse(t, w.can(w.u("tim"), "library:import", core.Obj{"item": hidden}, ""), 404)
	refuse(t, w.can(w.u("tim"), "library:edit", core.Obj{"item": open}, ""), 403)
	allow(t, w.can(w.u("lea"), "library:edit", core.Obj{"item": open}, ""))
	refuse(t, w.can(w.u("tim"), "library:publish", core.Obj{"gymId": w.fitID()}, ""), 403)
	allow(t, w.can(w.u("lea"), "library:publish", core.Obj{"gymId": w.fitID()}, ""))
	allow(t, w.can(w.u("admin"), "library:moderate", core.Obj{"item": open}, ""))
	allow(t, w.can(w.u("lead"), "library:moderate", core.Obj{"item": studio}, ""))
	refuse(t, w.can(w.u("lead"), "library:moderate", core.Obj{"item": open}, ""), 403)
	w.u("tim")["share"] = core.Obj{"banned": true}
	r := w.can(w.u("tim"), "library:publish", core.Obj{}, "")
	refuse(t, r, 403)
	if r.Reason != "banned" {
		t.Fatalf("want banned, got %+v", r)
	}
	w.flags["sharing"] = false
	refuse(t, w.can(w.u("lea"), "library:read", core.Obj{"item": open}, ""), 404)
}

func TestLevelsFor(t *testing.T) {
	w := newWorld(true, false, "row")
	w.link("lea", "marco", w.fitID(), core.Obj{"workouts": "view"}, nil)
	lv := w.perms.LevelsFor(w.u("marco"), "lea")
	if len(lv) != len(scopes.CategoryIDs) {
		t.Fatalf("want every category, got %v", lv)
	}
	if core.Str(lv, "workouts") != "view" || core.Str(lv, "plans") != "off" {
		t.Fatalf("want workouts view and plans off, got %v", lv)
	}
}
