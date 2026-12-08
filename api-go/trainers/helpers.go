// Package trainers is the roles-and-consent foundation of the trainer feature (docs/TRAINERS.md):
// /api/sharing for the member, /api/trainer for the trainer, /api/admin/gyms for the admin
// (api/trainers/routes.js). Every decision about another profile goes through permissions, and
// every route spends an account budget.
//
// With TRAINERS off every route answers 404 { code: 'trainers-off' }, so an app can tell "off here"
// from "old server". The helpers below are the ones the dashboard (dashboard-routes.js) shares;
// they read the instance's objects from package services.
package trainers

import (
	"math"
	"regexp"
	"strconv"
	"strings"

	"go.laravel.com/web"

	"app/consent"
	"app/core"
	"app/orgstore"
	"app/platform"
	"app/services"
	"app/sharelog"
)

// Handler is one route body: the signed-in profile (or admin) is already there, the budget is
// taken, and the profile wants a member's data.
type Handler func(r *web.Request, user core.Obj) (*web.Response, error)

// Guard is trainerRoutes' guard: with the feature off a 404 the app can read, a signed-in user
// (401 otherwise), the account's budget (429 with Retry-After), then fn. A refusal the store throws
// (an OrgError) is the caller's to read, by core.Fail.
func Guard(budget string, fn Handler) web.Handler {
	return func(r *web.Request) *web.Response {
		if !core.Trainers {
			return off()
		}
		user := core.ReadSession(r)
		if user == nil {
			return core.Err(401, "not signed in")
		}
		if wait := services.Budgets.Take(budget, core.Str(user, "id")); wait > 0 {
			return busy(wait)
		}
		res, err := fn(r, user)
		if err != nil {
			return core.Fail(err)
		}
		return res
	}
}

// AdminGuard is guard for /api/admin/gyms: an admin (401/403), else the same.
func AdminGuard(budget string, fn Handler) web.Handler {
	return func(r *web.Request) *web.Response {
		if !core.Trainers {
			return off()
		}
		admin, res := core.RequireAdmin(r)
		if res != nil {
			return res
		}
		if wait := services.Budgets.Take(budget, core.Str(admin, "id")); wait > 0 {
			return busy(wait)
		}
		out, err := fn(r, admin)
		if err != nil {
			return core.Fail(err)
		}
		return out
	}
}

func off() *web.Response {
	return core.JSON(404, core.Obj{"error": "trainers are off on this server", "code": "trainers-off"})
}

func busy(wait int) *web.Response {
	return core.JSON(429, core.Obj{"error": "slow down a little", "code": "rate-limited", "retryAfter": float64(wait)},
		map[string]string{"Retry-After": strconv.Itoa(wait)})
}

// RolesOf is server.js's trainerRolesOf: a trainer in a gym that is not disabled, or a free
// trainer; a lead in a live gym.
func RolesOf(uid string) core.Obj {
	r := services.Org.RolesOf(uid)
	trainer, lead := core.Truthy(r["freeTrainer"]), false
	for _, x := range core.Records(r["staff"]) {
		if services.Org.ActiveGym(core.Str(x, "gymId")) == nil {
			continue
		}
		switch core.Str(x, "role") {
		case "trainer":
			trainer = true
		case "lead":
			lead = true
		}
	}
	return core.Obj{"trainer": trainer, "lead": lead}
}

// NameOf is a profile's name, "" for a profile that is gone.
func NameOf(uid string) string { return core.Str(core.UserByID(uid), "name") }

// Person is { id, name }, the other side of a grant.
func Person(uid string) core.Obj { return core.Obj{"id": uid, "name": NameOf(uid)} }

// Self is the member acting on their own sharing.
func Self(u core.Obj) core.Obj {
	return core.Obj{"kind": "self", "id": u["id"], "name": u["name"]}
}

// GymCard is a gym as the member sees it: names and counts, never its members' data.
func GymCard(gid string) core.Obj {
	g := services.Org.Gym(gid)
	if g == nil {
		return nil
	}
	leads := core.Arr{}
	for _, s := range core.Records(services.Org.Get()["staff"]) {
		if core.Str(s, "gymId") != gid || core.Str(s, "role") != "lead" || core.Truthy(s["until"]) {
			continue
		}
		if n := NameOf(core.Str(s, "userId")); n != "" {
			leads = append(leads, n)
		}
	}
	return core.Obj{
		"id": g["id"], "name": g["name"], "contact": core.Str(g, "contact"),
		"disabled": core.Truthy(g["disabled"]), "leads": leads,
	}
}

// PausedWhy is whether a grant does anything right now, and if not why: 'gym-off', 'left-gym',
// 'not-trainer', or nil (the member sees "paused").
func PausedWhy(g core.Obj) any {
	if core.Str(g, "status") != "active" {
		return nil
	}
	if gid := core.Str(g, "gymId"); gid != "" {
		gy := services.Org.Gym(gid)
		if gy == nil || core.Bool(gy, "disabled") {
			return "gym-off"
		}
		if core.Str(g, "kind") == "trainer" && services.Org.StaffOf(gid, core.Str(g, "granteeId"), "trainer") == nil {
			return "left-gym"
		}
	} else if core.Str(g, "kind") == "trainer" && !services.Org.IsFreeTrainer(core.Str(g, "granteeId")) {
		return "not-trainer"
	}
	return nil
}

// ConsentBody is nil when the member agreed to the consent text still current, else the 409 that
// carries the current one to read again.
func ConsentBody(given any, kind string) *web.Response {
	if consent.ConsentCurrent(kind, given) {
		return nil
	}
	return core.JSON(409, core.Obj{
		"error": "the consent text changed, please read it again", "code": "consent-outdated",
		"consent": consent.CurrentConsent(kind),
	})
}

// LookupCode is the code a member typed, or the answer: the 429 while guessing is paused, the 404
// for a code that is wrong, used up, expired or whose owner may no longer invite. A right code
// clears the account's wrong ones.
func LookupCode(r *web.Request, user core.Obj, typed any) (core.Obj, *web.Response) {
	uid := core.Str(user, "id")
	addr := services.CodeGuard.Addr.RetryAfter(platformAddress(r))
	acct := services.CodeGuard.Acct.RetryAfter(uid)
	wait := int(math.Max(float64(addr), float64(acct)))
	if wait > 0 {
		return nil, core.JSON(429, core.Obj{
			"error": "too many wrong codes, try again later", "code": "code-paused", "retryAfter": float64(wait),
		}, map[string]string{"Retry-After": strconv.Itoa(wait)})
	}
	var c core.Obj
	if s, ok := typed.(string); ok && orgstore.NormalizeCode(s) != "" {
		c = services.Org.FindCode(s)
	}
	// An owner who is gone, disabled or no longer allowed to invite makes the code as dead as an
	// expired one.
	var owner core.Obj
	may := false
	if c != nil {
		owner = core.UserByID(core.Str(c, "ownerId"))
	}
	if owner != nil {
		action := "trainer:invite"
		if core.Str(c, "kind") == "gym" {
			action = "gym:invite"
		}
		may = services.Perms.Can(owner, action, core.Obj{"gymId": core.Str(c, "gymId")}, "").OK
	}
	if c == nil || owner == nil || core.Bool(owner, "disabled") || !may {
		services.CodeGuard.Addr.Fail(platformAddress(r))
		services.CodeGuard.Acct.Fail(uid)
		return nil, core.JSON(404, core.Obj{"error": "that code is wrong, used up or expired", "code": "code-invalid"})
	}
	services.CodeGuard.Acct.Clear(uid)
	return c, nil
}

// LapseSuggestions: the open suggestions of a connection that ended lapse (design 3.3): what was
// taken stays the member's.
func LapseSuggestions(memberID string, grantIDs []string) {
	services.ShareLog.UpdateInbox(memberID, func(i core.Obj) bool {
		return core.Str(i, "status") == "open" && core.Str(i, "kind") == "suggest" && inStrings(grantIDs, core.Str(i, "grantId"))
	}, core.Obj{"status": "expired", "answeredAt": core.NowMs()})
}

// OfferPrivate is "Keep training with Marco privately?" for every studio trainer grant a gym
// change cut (design 3.5, 3.6), but only where Marco may train people outside a gym: a private
// connection to a trainer who may not would sit paused for nothing.
func OfferPrivate(grants []core.Obj, gymName string) {
	for _, g := range grants {
		if core.Str(g, "kind") != "trainer" || core.Str(g, "gymId") == "" {
			continue
		}
		trainer := core.Str(g, "granteeId")
		if !core.Truthy(services.Org.RolesOf(trainer)["freeTrainer"]) {
			continue
		}
		tName := NameOf(trainer)
		expires := core.Num(g, "offerUntil")
		if !core.Truthy(g["offerUntil"]) {
			expires = core.NowMs() + orgstore.OfferDays*86400000
		}
		services.ShareLog.AddInbox(core.Str(g, "memberId"), core.Obj{
			"kind": "offer", "grantId": g["id"], "gymId": g["gymId"],
			"from":    core.Obj{"kind": "trainer", "id": trainer, "name": tName},
			"names":   core.Arr{tName, gymName},
			"expires": expires,
		})
		services.Notify.Push(core.Str(g, "memberId"), "offer", []string{tName, gymName}, nil)
	}
}

// TrainerLeaves: a trainer leaves a gym (an admin or lead took the role, or they left): pause,
// offer, tell. Returns how many grants were cut.
func TrainerLeaves(gid, uid string) (int, error) {
	cut, err := services.Org.TrainerLeft(gid, uid)
	if err != nil {
		return 0, err
	}
	OfferPrivate(cut, gymName(gid))
	peer := core.Obj{"kind": "gym", "id": gid, "name": gymName(gid)}
	for _, g := range cut {
		services.ShareLog.Append(core.Str(g, "memberId"), shareEvent("trainer.left-gym", core.Obj{"kind": "trainer", "id": uid, "name": NameOf(uid)}, peer, core.Str(g, "id")))
	}
	return len(cut), nil
}

// TrainerReturns: a trainer is back in the gym: their offer to stay private lapses.
func TrainerReturns(gid, uid string) error {
	if err := services.Org.TrainerBack(gid, uid); err != nil {
		return err
	}
	for _, g := range core.Records(services.Org.Get()["grants"]) {
		if core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == uid &&
			core.Str(g, "gymId") == gid && core.Str(g, "status") != "ended" {
			services.ShareLog.UpdateInbox(core.Str(g, "memberId"), func(i core.Obj) bool {
				return core.Str(i, "kind") == "offer" && core.Str(i, "status") == "open" && core.Str(i, "grantId") == core.Str(g, "id")
			}, core.Obj{"status": "lapsed", "answeredAt": core.NowMs()})
		}
	}
	return nil
}

func gymName(gid string) string { return core.Str(services.Org.Gym(gid), "name") }

func inStrings(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// platformAddress is addressOf(req) in server.js: limitAddress(req).
func platformAddress(r *web.Request) string { return platform.LimitAddress(r) }

// text is routes.js's text: control characters stripped, trimmed, at most n characters.
func Text(v any, n int) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) {
			return -1
		}
		return r
	}, s)
	return core.JSSlice(strings.TrimSpace(s), n)
}

var idShape = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// IdOf is an id a caller sent, or "" for anything that is not one.
func IdOf(v any) string {
	if s, ok := v.(string); ok && idShape.MatchString(s) {
		return s
	}
	return ""
}

// shareEvent is sharelog.Append's argument without the fuss at each call site.
func shareEvent(ev string, actor, peer core.Obj, grantID string) sharelog.Event {
	return sharelog.Event{Ev: ev, Actor: actor, Peer: peer, GrantID: grantID}
}
