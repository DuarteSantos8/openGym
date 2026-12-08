/* The one place that decides who may do what to whom (docs/TRAINERS.md, "Permissions").
 *
 *   perms := permissions.CreatePermissions(permissions.Config{Org: org, UserByID: ..., IsAdmin: ..., IsOwner: ..., Flags: ...})
 *   perms.Can(actor, action, subject, category) -> Result{OK, Level, Reason, Status, Via}
 *
 * Every trainer, gym and library route asks this, and nothing else. It reads org.json's
 * in-memory copy and db.users on every call and caches nothing, so a disconnect, a removed role
 * or a disabled account counts from the very next request. Status is what the route answers
 * when OK is false: 404 wherever a 403 would tell a stranger that a profile exists.
 *
 * Actions
 *   view | suggest | apply   a member's data in `category` (scopes package); a member always may on their own
 *   comment                  on a member's workouts (needs workouts at view)
 *   admin:data-view          an admin reading a member's training data (ADMIN_DATA_VIEW only)
 *   gym:create               an admin
 *   gym:manage               an admin (name, contact, disable)
 *   gym:staff                an admin; a gym lead too, for the trainer role in their own gym
 *   gym:view                 an admin, or anyone with a role or membership in that gym (counts, names)
 *   gym:members              the gym's leads (the names of members who joined)
 *   gym:invite               the gym's leads (a join code, GY-...)
 *   trainer:invite           a free trainer (no gymId), or a trainer of subject.gymId
 *   library:read             any account; a studio item only for that studio's people
 *   library:import           as read, and the item must be live
 *   library:publish          any account not banned from sharing; into a studio only its people
 *   library:edit             the item's owner
 *   library:moderate         an admin; a studio item also that studio's leads */
package permissions

import (
	"strings"

	"app/core"
	"app/scopes"
)

// Org is the org.json store as this package needs it: its in-memory copy, read fresh on every
// call (trainers/org-store.js Get).
type Org interface {
	Get() core.Obj
}

// Result is what Can answers. Reason is null in JS for a yes, so "" here; Via is the grant id
// the level came through, or nil.
type Result struct {
	OK     bool
	Level  string
	Reason string
	Status int
	Via    any
}

// Config is createPermissions' arguments. IsOwner defaults to none true, Flags to an empty map.
type Config struct {
	Org      Org
	UserByID func(id string) core.Obj
	IsAdmin  func(u core.Obj) bool
	IsOwner  func(u core.Obj) bool
	Flags    func() core.Obj
}

// Permissions is createPermissions' result: can, levelsFor and isOwner.
type Permissions struct {
	cfg Config
}

var dataActions = map[string]int{"view": 1, "suggest": 2, "apply": 3, "comment": 1}

func no(reason string, status int) Result {
	return Result{Level: "off", Reason: reason, Status: status}
}

func yes(level string, via any) Result {
	return Result{OK: true, Level: level, Status: 200, Via: via}
}

// CreatePermissions builds the checker.
func CreatePermissions(c Config) *Permissions { return &Permissions{cfg: c} }

func (p *Permissions) org() core.Obj { return p.cfg.Org.Get() }

func (p *Permissions) flags() core.Obj {
	if p.cfg.Flags == nil {
		return core.Obj{}
	}
	return p.cfg.Flags()
}

func (p *Permissions) isAdmin(u core.Obj) bool {
	if p.cfg.IsAdmin == nil {
		return false
	}
	return p.cfg.IsAdmin(u)
}

func (p *Permissions) userByID(id string) core.Obj {
	if p.cfg.UserByID == nil {
		return nil
	}
	return p.cfg.UserByID(id)
}

// IsOwner is the isOwner the server was built with.
func (p *Permissions) IsOwner(u core.Obj) bool {
	if p.cfg.IsOwner == nil {
		return false
	}
	return p.cfg.IsOwner(u)
}

func usable(u core.Obj) bool { return u != nil && !core.Bool(u, "disabled") }

func live(r core.Obj) bool { return !core.Truthy(r["until"]) }

func (p *Permissions) activeGym(gid string) core.Obj {
	for _, g := range core.Records(p.org()["gyms"]) {
		if core.Str(g, "id") == gid {
			if core.Bool(g, "disabled") {
				return nil
			}
			return g
		}
	}
	return nil
}

func (p *Permissions) hasStaff(gid, uid, role string) bool {
	if p.activeGym(gid) == nil {
		return false
	}
	for _, s := range core.Records(p.org()["staff"]) {
		if core.Str(s, "gymId") == gid && core.Str(s, "userId") == uid && core.Str(s, "role") == role && live(s) {
			return true
		}
	}
	return false
}

func (p *Permissions) isMember(gid, uid string) bool {
	for _, m := range core.Records(p.org()["memberships"]) {
		if core.Str(m, "gymId") == gid && core.Str(m, "userId") == uid && live(m) {
			return true
		}
	}
	return false
}

func (p *Permissions) inGym(gid, uid string) bool {
	if p.activeGym(gid) == nil {
		return false
	}
	if p.isMember(gid, uid) {
		return true
	}
	for _, s := range core.Records(p.org()["staff"]) {
		if core.Str(s, "gymId") == gid && core.Str(s, "userId") == uid && live(s) {
			return true
		}
	}
	return false
}

func (p *Permissions) freeTrainer(uid string) bool {
	for _, t := range core.Records(p.org()["trainers"]) {
		if core.Str(t, "userId") == uid && live(t) {
			return true
		}
	}
	return false
}

// grantLevel is the highest level actor holds on memberId's category, through which grant, read
// fresh.
func (p *Permissions) grantLevel(actor core.Obj, memberId, category string) (int, any) {
	best, via := 0, any(nil)
	uid := core.Str(actor, "id")
	for _, g := range core.Records(p.org()["grants"]) {
		if core.Str(g, "memberId") != memberId || core.Str(g, "status") != "active" {
			continue
		}
		kind := core.Str(g, "kind")
		holds := false
		if kind == "trainer" && core.Str(g, "granteeId") == uid {
			// A studio grant lives as long as the trainer works there and the gym is on; a private
			// one as long as an admin allows them to train freely.
			if gid := core.Str(g, "gymId"); gid != "" {
				holds = p.hasStaff(gid, uid, "trainer")
			} else {
				holds = p.freeTrainer(uid)
			}
		} else if kind == "lead" {
			gid := core.Str(g, "granteeId")
			holds = p.hasStaff(gid, uid, "lead") && p.isMember(gid, memberId)
		}
		if !holds {
			continue
		}
		// The lead row is never more than view, whatever ended up stored.
		capped := 3
		if kind == "lead" {
			capped = 1
		}
		r := min(scopes.Rank(core.Str(core.Sub(g, "scopes"), category)), capped)
		if r > best {
			best, via = r, g["id"]
		}
	}
	return best, via
}

func (p *Permissions) memberData(actor core.Obj, action string, subject core.Obj, category string) Result {
	f := p.flags()
	if !core.Bool(f, "trainers") {
		return no("off", 404)
	}
	if !knownCategory(category) {
		return no("bad-category", 400)
	}
	member := p.userByID(core.Str(subject, "memberId"))
	if !usable(member) {
		return no("not-found", 404)
	}
	if core.Str(member, "id") == core.Str(actor, "id") {
		return yes("apply", "self")
	}
	need := dataActions[action]
	if action == "comment" {
		need = 99
		if category == "workouts" {
			need = 1
		}
	}
	best, via := p.grantLevel(actor, core.Str(member, "id"), category)
	// No grant at all reads as "no such member": a trainer cannot probe who exists on the server.
	if best == 0 {
		return no("not-found", 404)
	}
	if best < need {
		return Result{Level: scopes.Levels[best], Reason: "level", Status: 403, Via: via}
	}
	return yes(scopes.Levels[best], via)
}

func knownCategory(category string) bool {
	for _, c := range scopes.CategoryIDs {
		if c == category {
			return true
		}
	}
	return false
}

func banned(actor core.Obj) bool {
	share := core.Sub(actor, "share")
	return share != nil && core.Bool(share, "banned")
}

func (p *Permissions) library(actor core.Obj, action string, subject core.Obj) Result {
	f := p.flags()
	if v, ok := f["sharing"].(bool); ok && !v {
		return no("off", 404)
	}
	item := core.Sub(subject, "item")
	gid := core.Str(subject, "gymId")
	if item != nil {
		gid = core.Str(item, "gymId")
	}
	if gid != "" && p.activeGym(gid) == nil {
		return no("not-found", 404)
	}
	uid := core.Str(actor, "id")
	ownsIt := item != nil && core.Str(item, "owner") == uid
	seesGym := gid == "" || p.inGym(gid, uid) || p.isAdmin(actor)
	switch action {
	case "library:read":
		if !seesGym {
			return no("not-found", 404)
		}
		if item != nil && core.Str(item, "status") != "live" && !ownsIt && !p.isAdmin(actor) {
			return no("not-found", 404)
		}
		return yes("view", nil)
	case "library:import":
		if !seesGym || item == nil || core.Str(item, "status") != "live" {
			return no("not-found", 404)
		}
		return yes("view", nil)
	case "library:publish":
		if banned(actor) {
			return no("banned", 403)
		}
		if gid != "" && !p.inGym(gid, uid) {
			return no("not-in-gym", 403)
		}
		return yes("apply", nil)
	case "library:edit":
		if item == nil {
			return no("not-found", 404)
		}
		if !ownsIt {
			if seesGym && core.Str(item, "status") == "live" {
				return no("not-owner", 403)
			}
			return no("not-found", 404)
		}
		if banned(actor) {
			return no("banned", 403)
		}
		return yes("apply", nil)
	case "library:moderate":
		if p.isAdmin(actor) {
			return yes("apply", "admin")
		}
		if itemGym := core.Str(item, "gymId"); itemGym != "" && p.hasStaff(itemGym, uid, "lead") {
			return yes("apply", "lead")
		}
		return no("forbidden", 403)
	}
	return no("unknown-action", 400)
}

// Can is the check every trainer, gym and library route asks. actor is a db.users record.
func (p *Permissions) Can(actor core.Obj, action string, subject core.Obj, category string) Result {
	if actor == nil {
		return no("signed-out", 401)
	}
	if core.Bool(actor, "disabled") {
		return no("disabled", 401)
	}
	if _, ok := dataActions[action]; ok {
		return p.memberData(actor, action, subject, category)
	}
	if strings.HasPrefix(action, "library:") {
		return p.library(actor, action, subject)
	}
	f := p.flags()
	uid := core.Str(actor, "id")
	switch action {
	case "admin:data-view":
		if !p.isAdmin(actor) {
			return no("forbidden", 403)
		}
		if !core.Bool(f, "adminDataView") {
			return no("data-view-off", 403)
		}
		// A disabled profile too: disabling one is exactly when an operator may need to look.
		if p.userByID(core.Str(subject, "memberId")) != nil {
			return yes("view", "admin")
		}
		return no("not-found", 404)
	case "gym:create", "gym:manage":
		if !core.Bool(f, "trainers") {
			return no("off", 404)
		}
		if p.isAdmin(actor) {
			return yes("apply", "admin")
		}
		return no("forbidden", 403)
	case "gym:staff":
		if !core.Bool(f, "trainers") {
			return no("off", 404)
		}
		if p.isAdmin(actor) {
			return yes("apply", "admin")
		}
		// Leads add and remove trainers in their own gym, never other leads.
		if core.Str(subject, "role") == "trainer" && p.hasStaff(core.Str(subject, "gymId"), uid, "lead") {
			return yes("apply", "lead")
		}
		return no("forbidden", 403)
	case "gym:view":
		if !core.Bool(f, "trainers") {
			return no("off", 404)
		}
		if p.isAdmin(actor) {
			return yes("view", "admin")
		}
		if p.inGym(core.Str(subject, "gymId"), uid) {
			return yes("view", nil)
		}
		return no("not-found", 404)
	case "gym:members":
		if !core.Bool(f, "trainers") {
			return no("off", 404)
		}
		if p.hasStaff(core.Str(subject, "gymId"), uid, "lead") {
			return yes("view", "lead")
		}
		return no("not-found", 404)
	case "gym:invite":
		// A gym's join code (GY-...) comes from its leads: joining is between the member and the gym.
		if !core.Bool(f, "trainers") {
			return no("off", 404)
		}
		if p.hasStaff(core.Str(subject, "gymId"), uid, "lead") {
			return yes("apply", "lead")
		}
		return no("not-lead", 403)
	case "trainer:invite":
		if !core.Bool(f, "trainers") {
			return no("off", 404)
		}
		if gid := core.Str(subject, "gymId"); gid != "" {
			if p.hasStaff(gid, uid, "trainer") {
				return yes("apply", "staff")
			}
			return no("not-trainer", 403)
		}
		if p.freeTrainer(uid) {
			return yes("apply", "free")
		}
		return no("not-trainer", 403)
	}
	return no("unknown-action", 400)
}

// LevelsFor is what one actor may see of one member, per category: the trainer dashboard's
// column header.
func (p *Permissions) LevelsFor(actor core.Obj, memberId string) core.Obj {
	out := core.Obj{}
	for _, c := range scopes.CategoryIDs {
		r := p.Can(actor, "view", core.Obj{"memberId": memberId}, c)
		if r.OK {
			out[c] = r.Level
		} else {
			out[c] = "off"
		}
	}
	return out
}
