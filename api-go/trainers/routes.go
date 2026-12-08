package trainers

import (
	"math"
	"net/url"
	"strconv"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/consent"
	"app/core"
	"app/orgstore"
	"app/platform"
	"app/scopes"
	"app/services"
	"app/sharelog"
	"app/trainernotify"
)

// Routes registers the member's sharing page, the trainer's overview and the admin's gyms.
func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/sharing", Guard("sharing.read", sharing))
	core.Handle(route, "POST /api/sharing/code", Guard("sharing.write", sharingCode))
	core.Handle(route, "POST /api/sharing/connect", Guard("sharing.write", sharingConnect))
	core.Handle(route, "POST /api/sharing/decline", Guard("sharing.write", sharingDecline))
	core.Handle(route, "POST /api/sharing/update", Guard("sharing.write", sharingUpdate))
	core.Handle(route, "POST /api/sharing/disconnect", Guard("sharing.write", sharingDisconnect))
	core.Handle(route, "POST /api/sharing/leave", Guard("sharing.write", sharingLeave))
	core.Handle(route, "GET /api/sharing/log", Guard("sharing.read", sharingLog))
	core.Handle(route, "GET /api/sharing/export", Guard("sharing.read", sharingExport))

	core.Handle(route, "GET /api/trainer", Guard("trainer.list", trainerHome))
	core.Handle(route, "POST /api/trainer/codes", Guard("trainer.code", trainerCodes))
	core.Handle(route, "POST /api/trainer/codes/revoke", Guard("trainer.answer", trainerRevokeCode))
	core.Handle(route, "POST /api/trainer/requests/answer", Guard("trainer.answer", trainerAnswer))
	core.Handle(route, "POST /api/trainer/disconnect", Guard("trainer.answer", trainerDisconnect))

	core.Handle(route, "GET /api/admin/gyms", AdminGuard("admin.gyms", adminGyms))
	core.Handle(route, "POST /api/admin/gyms/new", AdminGuard("admin.gyms", adminGymNew))
	core.Handle(route, "POST /api/admin/gyms/update", AdminGuard("admin.gyms", adminGymUpdate))
	core.Handle(route, "POST /api/admin/gyms/staff", AdminGuard("admin.gyms", adminGymStaff))
	core.Handle(route, "POST /api/admin/user/trainer", AdminGuard("admin.gyms", adminUserTrainer))
}

func read(r *web.Request) (core.Obj, error) { return core.ReadBody(r, false) }

/* ---------- the member ---------- */

func sharing(r *web.Request, user core.Obj) (*web.Response, error) {
	rec := services.Org.MemberRecord(core.Str(user, "id"))
	grants := []core.Obj{}
	for _, g := range core.Records(rec["grants"]) {
		if core.Str(g, "status") != "ended" {
			grants = append(grants, g)
		}
	}
	connections := core.Arr{}
	for _, g := range grants {
		if core.Str(g, "kind") != "trainer" {
			continue
		}
		var lead core.Obj
		if pid := core.Str(g, "pairId"); pid != "" {
			for _, x := range grants {
				if core.Str(x, "id") == pid {
					lead = x
					break
				}
			}
		}
		var gym, leadRow any
		if gid := core.Str(g, "gymId"); gid != "" {
			gym = GymCard(gid)
		}
		if lead != nil {
			leadRow = core.Obj{
				"id": lead["id"], "status": lead["status"], "scopes": lead["scopes"], "paused": PausedWhy(lead),
			}
		}
		connections = append(connections, core.Obj{
			"id": g["id"], "status": g["status"], "paused": PausedWhy(g), "scopes": g["scopes"],
			"since": g["created"], "updated": g["updated"],
			"trainer": Person(core.Str(g, "granteeId")), "gym": gym, "lead": leadRow,
		})
	}
	// A gym lead row without a trainer (joined a gym directly, later).
	leadOnly := core.Arr{}
	for _, g := range grants {
		if core.Str(g, "kind") != "lead" {
			continue
		}
		paired := false
		for _, t := range grants {
			if core.Str(t, "pairId") == core.Str(g, "id") {
				paired = true
				break
			}
		}
		if paired {
			continue
		}
		leadOnly = append(leadOnly, core.Obj{
			"id": g["id"], "status": g["status"], "scopes": g["scopes"],
			"gym": GymCard(core.Str(g, "gymId")), "paused": PausedWhy(g),
		})
	}
	gyms := core.Arr{}
	for _, m := range core.Records(rec["memberships"]) {
		if core.Truthy(m["until"]) {
			continue
		}
		card := GymCard(core.Str(m, "gymId"))
		if card == nil {
			card = core.Obj{}
		}
		card["since"] = m["since"]
		gyms = append(gyms, card)
	}
	return core.JSON(200, core.Obj{
		"leadMode": services.Org.LeadMode(), "consent": consent.CurrentConsent("trainer"),
		"leadConsent": consent.CurrentConsent("lead"), "defaults": scopes.TrainerDefaults,
		"connections": connections, "leadOnly": leadOnly, "gyms": gyms,
		"nutrition": services.Nutrition.Status(core.Str(user, "id")),
	}), nil
}

func sharingCode(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	c, res := LookupCode(r, user, body["code"])
	if c == nil {
		return res, nil
	}
	if core.Str(c, "kind") == "gym" {
		var leadDefaults any
		if mode := services.Org.LeadMode(); mode != "none" {
			leadDefaults = scopes.LeadScopes(mode, nil, scopes.TrainerDefaults)
		}
		return core.JSON(200, core.Obj{
			"kind": "gym", "gym": GymCard(core.Str(c, "gymId")), "leadMode": services.Org.LeadMode(),
			"member":       services.Org.Membership(core.Str(c, "gymId"), core.Str(user, "id")) != nil,
			"leadDefaults": leadDefaults, "consent": consent.CurrentConsent("lead"), "expires": c["expires"],
		}), nil
	}
	if core.Str(c, "ownerId") == core.Str(user, "id") {
		return core.JSON(400, core.Obj{"error": "that is your own code", "code": "self"}), nil
	}
	var gym, leadDefaults any
	if gid := core.Str(c, "gymId"); gid != "" {
		gym = GymCard(gid)
		if mode := services.Org.LeadMode(); mode != "none" {
			leadDefaults = scopes.LeadScopes(mode, scopes.TrainerDefaults, nil)
		}
	}
	return core.JSON(200, core.Obj{
		"kind": "trainer", "trainer": Person(core.Str(c, "ownerId")), "gym": gym,
		"leadMode": services.Org.LeadMode(), "defaults": scopes.TrainerDefaults, "leadDefaults": leadDefaults,
		"consent": consent.CurrentConsent("trainer"), "expires": c["expires"],
	}), nil
}

func sharingConnect(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	uid := core.Str(user, "id")
	var pre core.Obj
	if s, ok := body["code"].(string); ok && orgstore.NormalizeCode(s) != "" {
		pre = services.Org.FindCode(s)
	}
	// A gym's join code: a membership and the lead row, agreed to under the lead text.
	if pre != nil && core.Str(pre, "kind") == "gym" {
		if res := ConsentBody(body["consent"], "lead"); res != nil {
			return res, nil
		}
		c, res := LookupCode(r, user, body["code"])
		if c == nil {
			return res, nil
		}
		out, err := services.Org.JoinGym(orgstore.JoinInput{
			MemberID: uid, Code: c, LeadPicked: core.Sub(body, "leadScopes"), Lang: core.Str(body, "lang"),
		})
		if err != nil {
			return nil, err
		}
		gid := core.Str(c, "gymId")
		gName := gymName(gid)
		lead := core.Sub(out, "lead")
		services.ShareLog.Append(uid, sharelog.Event{Ev: "gym.join", Actor: Self(user), GrantID: core.Str(lead, "id"),
			Peer: core.Obj{"kind": "gym", "id": gid, "name": gName}})
		services.Notify.Notice(uid, "joined", trainernotify.NoticeOpts{
			From: core.Obj{"kind": "gym", "id": gid, "name": gName}, Names: []string{gName},
		})
		var leadID any
		if lead != nil {
			leadID = lead["id"]
		}
		return core.JSON(200, core.Obj{"ok": true, "gymId": gid, "leadId": leadID, "status": "active"}), nil
	}
	if res := ConsentBody(body["consent"], "trainer"); res != nil {
		return res, nil
	}
	c, res := LookupCode(r, user, body["code"])
	if c == nil {
		return res, nil
	}
	out, err := services.Org.Connect(orgstore.ConnectInput{
		MemberID: uid, Code: c, Scopes: core.Sub(body, "scopes"),
		LeadPicked: core.Sub(body, "leadScopes"), Lang: core.Str(body, "lang"),
	})
	if err != nil {
		return nil, err
	}
	grant, lead := core.Sub(out, "grant"), core.Sub(out, "lead")
	services.ShareLog.Append(uid, sharelog.Event{Ev: "grant.create", Actor: Self(user), GrantID: core.Str(grant, "id"),
		Peer: core.Obj{"kind": "trainer", "id": core.Str(c, "ownerId"), "name": NameOf(core.Str(c, "ownerId"))}})
	if lead != nil {
		services.ShareLog.Append(uid, sharelog.Event{Ev: "gym.lead", Actor: Self(user), GrantID: core.Str(lead, "id"),
			Peer: core.Obj{"kind": "gym", "id": core.Str(c, "gymId"), "name": gymName(core.Str(c, "gymId"))}})
	}
	var leadID any
	if lead != nil {
		leadID = lead["id"]
	}
	return core.JSON(200, core.Obj{"ok": true, "id": grant["id"], "status": grant["status"], "leadId": leadID}), nil
}

// sharingDecline is "Not now" on the consent screen. Nothing is created and the code stays usable;
// the member's own log says they said no, which is all anyone ever learns of it.
func sharingDecline(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	uid := core.Str(user, "id")
	var c core.Obj
	if s, ok := body["code"].(string); ok && orgstore.NormalizeCode(s) != "" {
		c = services.Org.FindCode(s)
	}
	if c != nil {
		services.ShareLog.Append(uid, sharelog.Event{Ev: "invite.decline", Actor: Self(user),
			Peer: core.Obj{"kind": "trainer", "id": core.Str(c, "ownerId"), "name": NameOf(core.Str(c, "ownerId"))}})
	}
	return core.JSON(200, core.Obj{"ok": true}), nil
}

func sharingUpdate(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	if res := ConsentBody(body["consent"], "trainer"); res != nil {
		return res, nil
	}
	uid := core.Str(user, "id")
	out, err := services.Org.UpdateScopes(uid, IdOf(body["id"]), core.Sub(body, "scopes"), core.Str(body, "lang"))
	if err != nil {
		return nil, err
	}
	grant := core.Sub(out, "grant")
	services.ShareLog.Append(uid, sharelog.Event{Ev: "grant.update", Actor: Self(user), GrantID: core.Str(grant, "id")})
	who := NameOf(core.Str(grant, "granteeId"))
	if core.Str(grant, "kind") == "lead" {
		who = gymName(core.Str(grant, "granteeId"))
	}
	services.Notify.Notice(uid, "scopes", trainernotify.NoticeOpts{Names: []string{who}, GrantID: core.Str(grant, "id")})
	var pairScopes any
	if pair := core.Sub(out, "pair"); pair != nil {
		pairScopes = pair["scopes"]
	}
	return core.JSON(200, core.Obj{"ok": true, "scopes": grant["scopes"], "pairScopes": pairScopes}), nil
}

func sharingDisconnect(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	uid := core.Str(user, "id")
	g := services.Org.Grant(IdOf(body["id"]))
	if g == nil || core.Str(g, "memberId") != uid || core.Str(g, "status") == "ended" {
		return core.JSON(404, core.Obj{"error": "no such connection", "code": "no-grant"}), nil
	}
	gid := core.Str(g, "id")
	if _, err := services.Org.EndGrant(gid, "member"); err != nil {
		return nil, err
	}
	LapseSuggestions(uid, []string{gid})
	services.ShareLog.UpdateInbox(uid, func(i core.Obj) bool {
		return core.Str(i, "kind") == "offer" && core.Str(i, "status") == "open" && core.Str(i, "grantId") == gid
	}, core.Obj{"status": "declined", "answeredAt": core.NowMs()})
	peer := core.Obj{"kind": "trainer", "id": core.Str(g, "granteeId"), "name": NameOf(core.Str(g, "granteeId"))}
	if core.Str(g, "kind") == "lead" {
		peer = core.Obj{"kind": "gym", "id": core.Str(g, "gymId"), "name": gymName(core.Str(g, "gymId"))}
	}
	services.ShareLog.Append(uid, sharelog.Event{Ev: "grant.end", Actor: Self(user), GrantID: gid, Peer: peer})
	return core.JSON(200, core.Obj{"ok": true}), nil
}

func sharingLeave(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	uid := core.Str(user, "id")
	gid := IdOf(body["gymId"])
	ended, err := services.Org.LeaveGym(uid, gid)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(ended))
	for _, g := range ended {
		ids = append(ids, core.Str(g, "id"))
	}
	LapseSuggestions(uid, ids)
	services.ShareLog.Append(uid, sharelog.Event{Ev: "gym.leave", Actor: Self(user),
		Peer: core.Obj{"kind": "gym", "id": gid, "name": gymName(gid)}})
	// Only the trainers who are still around get the offer; one who left the gym already has theirs.
	still := make([]core.Obj, 0, len(ended))
	for _, g := range ended {
		if core.Str(g, "kind") == "trainer" && services.Org.StaffOf(gid, core.Str(g, "granteeId"), "trainer") != nil {
			still = append(still, g)
		}
	}
	OfferPrivate(still, gymName(gid))
	return core.JSON(200, core.Obj{"ok": true, "ended": float64(len(ended))}), nil
}

func sharingLog(r *web.Request, user core.Obj) (*web.Response, error) {
	q := r.URL.Query()
	before := math.Inf(1)
	if n, err := strconv.ParseFloat(q.Get("before"), 64); err == nil && n != 0 && !math.IsNaN(n) {
		before = n
	}
	limit := 100.0
	if n, err := strconv.ParseFloat(q.Get("limit"), 64); err == nil && n != 0 && !math.IsNaN(n) {
		limit = math.Max(1, math.Min(200, n))
	}
	return core.JSON(200, services.ShareLog.List(core.Str(user, "id"), sharelog.ListOptions{
		Before: before, Limit: int(limit),
	})), nil
}

// sharingExport is Art. 15/20: everything the server keeps about this member's sharing, in one file.
func sharingExport(r *web.Request, user core.Obj) (*web.Response, error) {
	uid := core.Str(user, "id")
	body := core.Obj{"exported": core.NowMs(), "server": core.Origin}
	for k, v := range services.Org.MemberRecord(uid) {
		body[k] = v
	}
	body["log"] = services.ShareLog.All(uid)
	body["inbox"] = services.ShareLog.Inbox(uid)
	body["undo"] = services.ShareLog.Undos(uid)
	return core.JSON(200, body, map[string]string{"Content-Disposition": `attachment; filename="opengym-sharing.json"`}), nil
}

/* ---------- the trainer ---------- */

// trainerHome is the trainer's own overview: roles, live codes, requests waiting, connected
// members and what each one shares. Never any member data: that is the dashboard's projection.
func trainerHome(r *web.Request, user core.Obj) (*web.Response, error) {
	uid := core.Str(user, "id")
	roles := services.Org.RolesOf(uid)
	mine := []core.Obj{}
	for _, g := range core.Records(services.Org.Get()["grants"]) {
		if core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == uid && core.Str(g, "status") != "ended" {
			mine = append(mine, g)
		}
	}
	requests := core.Arr{}
	for _, g := range mine {
		if core.Str(g, "status") != "pending" {
			continue
		}
		m := core.UserByID(core.Str(g, "memberId"))
		if m == nil || core.Bool(m, "disabled") {
			continue
		}
		var gym any
		if gid := core.Str(g, "gymId"); gid != "" {
			gym = core.Obj{"id": gid, "name": gymName(gid)}
		}
		requests = append(requests, core.Obj{
			"id": g["id"], "member": Person(core.Str(g, "memberId")), "gym": gym,
			"scopes": g["scopes"], "created": g["created"],
		})
	}
	members := core.Arr{}
	for _, g := range mine {
		if core.Str(g, "status") != "active" {
			continue
		}
		levels := core.Obj{}
		for _, cat := range scopes.CategoryIDs {
			out := services.Perms.Can(user, "view", core.Obj{"memberId": core.Str(g, "memberId")}, cat)
			via, _ := out.Via.(string)
			level := "off"
			if out.OK && via == core.Str(g, "id") {
				level = out.Level
			}
			levels[cat] = level
		}
		var gym any
		if gid := core.Str(g, "gymId"); gid != "" {
			gym = core.Obj{"id": gid, "name": gymName(gid)}
		}
		members = append(members, core.Obj{
			"grantId": g["id"], "member": Person(core.Str(g, "memberId")), "gym": gym,
			"scopes": g["scopes"], "levels": levels, "paused": PausedWhy(g), "since": g["created"],
		})
	}
	gyms := core.Arr{}
	for _, s := range core.Records(roles["staff"]) {
		if core.Str(s, "role") != "trainer" {
			continue
		}
		gid := core.Str(s, "gymId")
		gyms = append(gyms, core.Obj{"id": gid, "name": gymName(gid), "disabled": core.Bool(services.Org.Gym(gid), "disabled")})
	}
	codes := core.Arr{}
	for _, c := range core.Records(services.Org.CodesOf(uid)) {
		codes = append(codes, core.Obj{
			"id": c["id"], "gymId": c["gymId"], "uses": c["uses"], "maxUses": c["maxUses"], "expires": c["expires"],
		})
	}
	return core.JSON(200, core.Obj{
		"canInviteFree": core.Truthy(roles["freeTrainer"]), "gyms": gyms, "codes": codes,
		"requests": requests, "members": members,
	}), nil
}

// trainerCodes: the code is shown once, here. `link` opens the member's sharing page with it
// filled in (the QR).
func trainerCodes(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	gymID := ""
	if core.Truthy(body["gymId"]) {
		gymID = IdOf(body["gymId"])
	}
	var subjectGym any
	if gymID != "" {
		subjectGym = gymID
	}
	may := services.Perms.Can(user, "trainer:invite", core.Obj{"gymId": subjectGym}, "")
	if !may.OK {
		return core.JSON(403, core.Obj{"error": "you cannot invite members here", "code": may.Reason}), nil
	}
	maxUses := unaryPlus(body["maxUses"])
	if maxUses == 0 {
		maxUses = 1
	}
	days := unaryPlus(body["days"])
	if days == 0 {
		days = 7
	}
	made, err := services.Org.CreateCode(orgstore.CodeInput{
		OwnerID: core.Str(user, "id"), GymID: gymID, MaxUses: int(maxUses), Days: int(days),
	})
	if err != nil {
		return nil, err
	}
	msg := any("free")
	if gymID != "" {
		msg = any(gymName(gymID))
	}
	platform.Audit(r, "trainer.code", core.Obj{"user": user, "msg": msg})
	var gymIDOut any
	if gymID != "" {
		gymIDOut = gymID
	}
	return core.JSON(200, core.Obj{
		"id": made.Row["id"], "code": made.Code,
		// encodeURIComponent; a code is TR-/GY- letters and dashes, which it leaves as they are.
		"link":    core.Origin + "/#/settings/trainer?code=" + url.QueryEscape(made.Code),
		"expires": made.Row["expires"], "maxUses": made.Row["maxUses"], "gymId": gymIDOut,
	}), nil
}

func trainerRevokeCode(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	if _, err := services.Org.RevokeCode(core.Str(user, "id"), IdOf(body["id"])); err != nil {
		return nil, err
	}
	return core.JSON(200, core.Obj{"ok": true}), nil
}

func trainerAnswer(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	accept := body["accept"] == true
	g, err := services.Org.Answer(core.Str(user, "id"), IdOf(body["id"]), accept)
	if err != nil {
		return nil, err
	}
	actor := core.Obj{"kind": "trainer", "id": user["id"], "name": user["name"]}
	member := core.Str(g, "memberId")
	ev := "grant.decline"
	if accept {
		ev = "grant.accept"
	}
	services.ShareLog.Append(member, sharelog.Event{Ev: ev, Actor: actor, GrantID: core.Str(g, "id")})
	if accept {
		services.Notify.Notice(member, "connected", trainernotify.NoticeOpts{
			From: actor, Names: []string{core.Str(user, "name")}, GrantID: core.Str(g, "id"),
		})
	}
	return core.JSON(200, core.Obj{"ok": true, "status": g["status"]}), nil
}

func trainerDisconnect(r *web.Request, user core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	g := services.Org.Grant(IdOf(body["id"]))
	if g == nil || core.Str(g, "kind") != "trainer" || core.Str(g, "granteeId") != core.Str(user, "id") ||
		core.Str(g, "status") == "ended" {
		return core.JSON(404, core.Obj{"error": "no such member", "code": "no-grant"}), nil
	}
	gid := core.Str(g, "id")
	if _, err := services.Org.EndGrant(gid, "trainer"); err != nil {
		return nil, err
	}
	member := core.Str(g, "memberId")
	LapseSuggestions(member, []string{gid})
	services.ShareLog.Append(member, sharelog.Event{Ev: "grant.end",
		Actor: core.Obj{"kind": "trainer", "id": user["id"], "name": user["name"]}, GrantID: gid})
	return core.JSON(200, core.Obj{"ok": true}), nil
}

/* ---------- the admin: gyms and roles ---------- */

// adminGyms is counts and names, never content: an admin runs the place, they do not read its
// members.
func adminGyms(r *web.Request, admin core.Obj) (*web.Response, error) {
	o := services.Org.Get()
	gyms := core.Arr{}
	for _, g := range core.Records(o["gyms"]) {
		staff := core.Arr{}
		for _, s := range core.Records(o["staff"]) {
			if core.Str(s, "gymId") != core.Str(g, "id") || core.Truthy(s["until"]) {
				continue
			}
			row := core.Obj{
				"userId": s["userId"], "name": NameOf(core.Str(s, "userId")), "role": s["role"], "since": s["since"],
			}
			if core.Truthy(s["source"]) {
				row["source"] = s["source"]
			}
			staff = append(staff, row)
		}
		row := core.Clone(g)
		row["counts"] = services.Org.GymCounts(core.Str(g, "id"))
		row["staff"] = staff
		gyms = append(gyms, row)
	}
	free := core.Arr{}
	for _, t := range core.Records(o["trainers"]) {
		if core.Truthy(t["until"]) {
			continue
		}
		row := Person(core.Str(t, "userId"))
		row["since"] = t["since"]
		free = append(free, row)
	}
	active := 0
	for _, g := range core.Records(o["grants"]) {
		if core.Str(g, "status") == "active" {
			active++
		}
	}
	return core.JSON(200, core.Obj{
		"leadMode": services.Org.LeadMode(), "gyms": gyms, "freeTrainers": free, "grants": float64(active),
	}), nil
}

func adminGymNew(r *web.Request, admin core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	name := Text(body["name"], 60)
	if name == "" {
		return core.JSON(400, core.Obj{"error": "a gym needs a name", "code": "name"}), nil
	}
	if len(core.Records(services.Org.Get()["gyms"])) >= 200 {
		return core.JSON(400, core.Obj{"error": "that is a lot of gyms already", "code": "gym-limit"}), nil
	}
	g, err := services.Org.CreateGym(name, Text(body["contact"], 200))
	if err != nil {
		return nil, err
	}
	platform.Audit(r, "admin.gym.create", core.Obj{"user": admin, "msg": name})
	return core.JSON(200, core.Obj{"ok": true, "gym": g}), nil
}

func adminGymUpdate(r *web.Request, admin core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	patch := core.Obj{}
	if s, ok := body["name"].(string); ok {
		patch["name"] = Text(s, 60)
		if patch["name"] == "" {
			return core.JSON(400, core.Obj{"error": "a gym needs a name", "code": "name"}), nil
		}
	}
	if s, ok := body["contact"].(string); ok {
		patch["contact"] = Text(s, 200)
	}
	disabled, hasDisabled := body["disabled"].(bool)
	if hasDisabled {
		patch["disabled"] = disabled
	}
	g, err := services.Org.UpdateGym(IdOf(body["id"]), patch)
	if err != nil {
		return nil, err
	}
	msg := core.Str(g, "name")
	if hasDisabled {
		if disabled {
			msg += " (off)"
		} else {
			msg += " (on)"
		}
	}
	platform.Audit(r, "admin.gym.update", core.Obj{"user": admin, "msg": msg})
	return core.JSON(200, core.Obj{"ok": true, "gym": g}), nil
}

func adminGymStaff(r *web.Request, admin core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	role := ""
	if s := core.Str(body, "role"); s == "lead" || s == "trainer" {
		role = s
	}
	if role == "" {
		return core.JSON(400, core.Obj{"error": "role is lead or trainer", "code": "role"}), nil
	}
	target := core.UserByID(IdOf(body["userId"]))
	if target == nil {
		return core.JSON(404, core.Obj{"error": "no such user"}), nil
	}
	gid := IdOf(body["gymId"])
	may := services.Perms.Can(admin, "gym:staff", core.Obj{"gymId": gid, "role": role}, "")
	if !may.OK {
		return core.JSON(may.Status, core.Obj{"error": "forbidden", "code": may.Reason}), nil
	}
	on := true
	if b, ok := body["on"].(bool); ok && !b {
		on = false
	}
	was := services.Org.StaffOf(gid, core.Str(target, "id"), role) != nil
	if _, err := services.Org.SetStaff(gid, core.Str(target, "id"), role, on, ""); err != nil {
		return nil, err
	}
	if role == "trainer" && was && !on {
		if _, err := TrainerLeaves(gid, core.Str(target, "id")); err != nil {
			return nil, err
		}
	}
	if role == "trainer" && !was && on {
		if err := TrainerReturns(gid, core.Str(target, "id")); err != nil {
			return nil, err
		}
	}
	name := gymName(gid)
	if name == "" {
		name = gid
	}
	ev := "admin.gym.staff.remove"
	if on {
		ev = "admin.gym.staff.add"
	}
	platform.Audit(r, ev, core.Obj{"user": admin, "target": target, "msg": role + " @ " + name})
	return core.JSON(200, core.Obj{"ok": true}), nil
}

// adminUserTrainer is a trainer without a gym (a personal trainer). Taking it away pauses their
// private members at once.
func adminUserTrainer(r *web.Request, admin core.Obj) (*web.Response, error) {
	body, err := read(r)
	if err != nil {
		return nil, err
	}
	target := core.UserByID(IdOf(body["id"]))
	if target == nil {
		return core.JSON(404, core.Obj{"error": "no such user"}), nil
	}
	free := body["free"] == true
	if _, err := services.Org.SetFreeTrainer(core.Str(target, "id"), free, ""); err != nil {
		return nil, err
	}
	ev := "admin.trainer.remove"
	if free {
		ev = "admin.trainer.add"
	}
	platform.Audit(r, ev, core.Obj{"user": admin, "target": target})
	return core.JSON(200, core.Obj{"ok": true, "free": free}), nil
}

// unaryPlus is JavaScript's +v: a number, a numeric string parsed, a bool 1 or 0, else 0.
func unaryPlus(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case string:
		n, err := strconv.ParseFloat(x, 64)
		if err != nil {
			return 0
		}
		return n
	case bool:
		if x {
			return 1
		}
	}
	return 0
}
