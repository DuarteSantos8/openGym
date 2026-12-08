package trainers

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/core"
	"app/platform"
	"app/tests"
)

// start builds the app over a data directory holding the five profiles the JS test uses, so a
// real session cookie can be minted the way a device's is (sign-in routes belong to another unit).
func start(t *testing.T, extra map[string]string) (*laraveltest.Client, func(string) *laraveltest.Client) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	db := `{"users":[
		{"id":"u_admin","name":"Adam","admin":true,"owner":true,"created":"2026-01-01T00:00:00.000Z"},
		{"id":"u_marco","name":"Marco","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u_lena","name":"Lena","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u_lea","name":"Lea","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u_tim","name":"Tim","created":"2026-01-01T00:00:00.000Z"}],
		"creds":[],"subs":[],"invites":[]}`
	if err := os.WriteFile(filepath.Join(dir, "db.json"), []byte(db), 0o600); err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"DATA_DIR": dir, "TRAINERS": "on"}
	for k, v := range extra {
		env[k] = v
	}
	c := tests.NewWith(t, env, Routes)
	return c, func(uid string) *laraveltest.Client {
		return c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
	}
}

func obj(t *testing.T, res *webtest.Response) map[string]any {
	t.Helper()
	return res.JSON[map[string]any]()
}

func TestTrainersOffAnswers404Everywhere(t *testing.T) {
	_, as := start(t, map[string]string{"TRAINERS": ""})
	lea, admin := as("u_lea"), as("u_admin")
	for _, p := range []string{"/api/sharing", "/api/trainer", "/api/admin/gyms"} {
		lea.Get(p).AssertStatus(404).AssertJSON(map[string]any{"error": "trainers are off on this server", "code": "trainers-off"})
	}
	for _, p := range []string{"/api/sharing/code", "/api/trainer/codes"} {
		admin.PostJSON(p, core.Obj{}).AssertStatus(404).AssertJSON(map[string]any{"code": "trainers-off"})
	}
	// Off beats signed out: an anonymous caller gets the same 404.
	admin.WithHeader("Cookie", "").Get("/api/sharing").AssertStatus(404).AssertJSON(map[string]any{"code": "trainers-off"})
}

func TestSignedOutIs401(t *testing.T) {
	c, _ := start(t, nil)
	anon := c.WithHeader("Cookie", "")
	for _, p := range []string{"/api/sharing", "/api/sharing/log", "/api/sharing/export", "/api/trainer"} {
		anon.Get(p).AssertStatus(401).AssertJSON(map[string]any{"error": "not signed in"})
	}
	for _, p := range []string{"/api/sharing/connect", "/api/trainer/codes"} {
		anon.PostJSON(p, core.Obj{}).AssertStatus(401)
	}
	anon.Get("/api/admin/gyms").AssertStatus(401)
	anon.PostJSON("/api/admin/gyms/new", core.Obj{"name": "x"}).AssertStatus(401)
	// Not an admin, not a gym.
	c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID("u_tim"), "c", 0)).
		Get("/api/admin/gyms").AssertStatus(403)
}

func TestTheWholeRoad(t *testing.T) {
	_, as := start(t, nil)
	admin, marco, lea, tim := as("u_admin"), as("u_marco"), as("u_lea"), as("u_tim")

	// The admin makes a gym; nobody else can.
	marco.PostJSON("/api/admin/gyms/new", core.Obj{"name": "Nope"}).AssertStatus(403)
	gymRes := obj(t, admin.PostJSON("/api/admin/gyms/new", core.Obj{"name": "  FitBox Bülach  ", "contact": "privacy@fitbox.test"}).AssertOK())
	gym := gymRes["gym"].(map[string]any)
	if gym["name"] != "FitBox Bülach" || gym["contact"] != "privacy@fitbox.test" {
		t.Fatalf("gym %v", gym)
	}
	gid := gym["id"].(string)
	admin.PostJSON("/api/admin/gyms/staff", core.Obj{"gymId": gid, "userId": "u_marco", "role": "trainer"}).AssertOK()
	admin.PostJSON("/api/admin/gyms/staff", core.Obj{"gymId": gid, "userId": "u_lena", "role": "lead"}).AssertOK()
	admin.PostJSON("/api/admin/gyms/staff", core.Obj{"gymId": gid, "userId": "u_lena", "role": "boss"}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "role is lead or trainer", "code": "role"})
	list := obj(t, admin.Get("/api/admin/gyms").AssertOK())
	gyms := list["gyms"].([]any)
	staff := gyms[0].(map[string]any)["staff"].([]any)
	if gyms[0].(map[string]any)["counts"].(map[string]any)["trainers"] != 1.0 || len(staff) != 2 {
		t.Fatalf("gyms %v", list)
	}

	// Roles: Tim is no trainer, so no code for him.
	tim.PostJSON("/api/trainer/codes", core.Obj{}).AssertStatus(403).
		AssertJSON(map[string]any{"error": "you cannot invite members here", "code": "not-trainer"})
	if r := RolesOf("u_marco"); r["trainer"] != true || r["lead"] != false {
		t.Fatalf("marco roles %v", r)
	}
	if r := RolesOf("u_lena"); r["trainer"] != false || r["lead"] != true {
		t.Fatalf("lena roles %v", r)
	}
	if r := RolesOf("u_lea"); r["trainer"] != false || r["lead"] != false {
		t.Fatalf("lea roles %v", r)
	}
	made := obj(t, marco.PostJSON("/api/trainer/codes", core.Obj{"gymId": gid, "maxUses": 5}).AssertOK())
	code := made["code"].(string)
	if !strings.HasPrefix(code, "TR-") || !strings.Contains(made["link"].(string), "#/settings/trainer?code=TR-") {
		t.Fatalf("code %v", made)
	}
	if made["gymId"] != gid || made["maxUses"] != 5.0 {
		t.Fatalf("code %v", made)
	}

	// Lea reads the code: who, which gym, what the screen starts with, the consent text.
	preview := obj(t, lea.PostJSON("/api/sharing/code", core.Obj{"code": strings.ToLower(code)}).AssertOK())
	if preview["trainer"].(map[string]any)["name"] != "Marco" || preview["gym"].(map[string]any)["name"] != "FitBox Bülach" {
		t.Fatalf("preview %v", preview)
	}
	if leads := preview["gym"].(map[string]any)["leads"].([]any); len(leads) != 1 || leads[0] != "Lena" {
		t.Fatalf("leads %v", leads)
	}
	if preview["gym"].(map[string]any)["contact"] != "privacy@fitbox.test" {
		t.Fatalf("contact %v", preview["gym"])
	}
	if preview["leadDefaults"].(map[string]any)["plans"] != "view" {
		t.Fatalf("leadDefaults %v", preview["leadDefaults"])
	}
	consent := preview["consent"].(map[string]any)
	given := core.Obj{"v": consent["v"], "hash": consent["hash"]}

	// An outdated consent is refused with the current one.
	stale := lea.PostJSON("/api/sharing/connect", core.Obj{"code": code, "scopes": preview["defaults"], "consent": core.Obj{"v": 0.0, "hash": "x"}})
	stale.AssertStatus(409)
	staleBody := obj(t, stale)
	if staleBody["code"] != "consent-outdated" || staleBody["consent"].(map[string]any)["hash"] != consent["hash"] {
		t.Fatalf("stale %v", staleBody)
	}
	scopes := core.Obj{}
	for k, v := range preview["defaults"].(map[string]any) {
		scopes[k] = v
	}
	scopes["bodyweight"] = "apply"
	leadScopes := core.Obj{}
	for k, v := range preview["leadDefaults"].(map[string]any) {
		leadScopes[k] = v
	}
	leadScopes["bodyweight"] = "off"
	conn := obj(t, lea.PostJSON("/api/sharing/connect", core.Obj{
		"code": code, "scopes": scopes, "leadScopes": leadScopes, "consent": given, "lang": "de",
	}).AssertOK())
	if conn["status"] != "pending" {
		t.Fatalf("connect %v", conn)
	}
	connID := conn["id"].(string)

	// Marco sees the request, not her data; he confirms.
	tr := obj(t, marco.Get("/api/trainer").AssertOK())
	requests := tr["requests"].([]any)
	if len(requests) != 1 || requests[0].(map[string]any)["member"].(map[string]any)["name"] != "Lea" {
		t.Fatalf("requests %v", tr)
	}
	if len(tr["members"].([]any)) != 0 {
		t.Fatalf("no member before the answer: %v", tr)
	}
	tim.PostJSON("/api/trainer/requests/answer", core.Obj{"id": connID, "accept": true}).AssertStatus(404).
		AssertJSON(map[string]any{"code": "no-request"})
	if st := obj(t, marco.PostJSON("/api/trainer/requests/answer", core.Obj{"id": connID, "accept": true}).AssertOK()); st["status"] != "active" {
		t.Fatalf("answer %v", st)
	}
	tr = obj(t, marco.Get("/api/trainer").AssertOK())
	member := tr["members"].([]any)[0].(map[string]any)
	if member["levels"].(map[string]any)["bodyweight"] != "apply" || member["levels"].(map[string]any)["photos"] != "off" {
		t.Fatalf("levels %v", member["levels"])
	}

	// Lea's page: one connection, the lead row narrowed as she picked.
	mine := obj(t, lea.Get("/api/sharing").AssertOK())
	connection := mine["connections"].([]any)[0].(map[string]any)
	if connection["lead"].(map[string]any)["scopes"].(map[string]any)["bodyweight"] != "off" ||
		connection["lead"].(map[string]any)["scopes"].(map[string]any)["workouts"] != "view" {
		t.Fatalf("lead row %v", connection)
	}
	if mine["gyms"].([]any)[0].(map[string]any)["name"] != "FitBox Bülach" {
		t.Fatalf("gyms %v", mine["gyms"])
	}

	// She turns workouts off; the lead row follows. Tim cannot touch her grant.
	upd := obj(t, lea.PostJSON("/api/sharing/update", core.Obj{
		"id": connID, "scopes": core.Obj{"metrics": "view", "workouts": "off", "plans": "suggest"}, "consent": given,
	}).AssertOK())
	if upd["scopes"].(map[string]any)["workouts"] != "off" || upd["pairScopes"].(map[string]any)["workouts"] != "off" {
		t.Fatalf("update %v", upd)
	}
	tim.PostJSON("/api/sharing/update", core.Obj{"id": connID, "scopes": core.Obj{}, "consent": given}).AssertStatus(404)
	tim.PostJSON("/api/sharing/disconnect", core.Obj{"id": connID}).AssertStatus(404)

	// Marco removed from the gym: Lea's connection shows as paused, Marco's member list too.
	admin.PostJSON("/api/admin/gyms/staff", core.Obj{"gymId": gid, "userId": "u_marco", "role": "trainer", "on": false}).AssertOK()
	mine = obj(t, lea.Get("/api/sharing").AssertOK())
	if p := mine["connections"].([]any)[0].(map[string]any)["paused"]; p != "left-gym" {
		t.Fatalf("paused %v", p)
	}
	if lvl := obj(t, marco.Get("/api/trainer"))["members"].([]any)[0].(map[string]any)["levels"].(map[string]any)["metrics"]; lvl != "off" {
		t.Fatalf("levels after leaving %v", lvl)
	}
	admin.PostJSON("/api/admin/gyms/staff", core.Obj{"gymId": gid, "userId": "u_marco", "role": "trainer", "on": true}).AssertOK()

	// She disconnects. Gone for Marco on the next request.
	lea.PostJSON("/api/sharing/disconnect", core.Obj{"id": connID}).AssertOK()
	if n := len(obj(t, marco.Get("/api/trainer"))["members"].([]any)); n != 0 {
		t.Fatalf("members after disconnect: %d", n)
	}
	if n := len(obj(t, lea.Get("/api/sharing"))["connections"].([]any)); n != 0 {
		t.Fatalf("connections after disconnect: %d", n)
	}

	// Her log says what happened, in order; only she reads it.
	lg := obj(t, lea.Get("/api/sharing/log").AssertOK())["log"].([]any)
	evs := make([]string, len(lg))
	for i, e := range lg {
		evs[i] = e.(map[string]any)["ev"].(string)
	}
	want := []string{"grant.end", "trainer.left-gym", "grant.update", "grant.accept", "gym.lead", "grant.create"}
	if strings.Join(evs, ",") != strings.Join(want, ",") {
		t.Fatalf("log %v", evs)
	}
	if n := len(obj(t, marco.Get("/api/sharing/log").AssertOK())["log"].([]any)); n != 0 {
		t.Fatalf("marco's log has %d lines", n)
	}
	// A before that is not a number is no bound (Number(x) || Infinity), never an empty page.
	if n := len(obj(t, lea.Get("/api/sharing/log?before=NaN&limit=abc").AssertOK())["log"].([]any)); n != 6 {
		t.Fatalf("before=NaN returned %d lines", n)
	}

	// The export has the grants, the consents with version and hash, and the log.
	ex := lea.Get("/api/sharing/export").AssertOK()
	if !strings.Contains(ex.Header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("content-disposition %q", ex.Header.Get("Content-Disposition"))
	}
	exBody := obj(t, ex)
	consents := exBody["consents"].([]any)
	if len(consents) == 0 || consents[0].(map[string]any)["hash"] == nil || consents[0].(map[string]any)["v"] == nil {
		t.Fatalf("consents %v", consents)
	}
	if consents[0].(map[string]any)["lang"] != "de" {
		t.Fatalf("consent lang %v", consents[0])
	}
	if n := len(exBody["log"].([]any)); n != 6 {
		t.Fatalf("export log %d", n)
	}
	notices := []string{}
	for _, i := range exBody["inbox"].([]any) {
		row := i.(map[string]any)
		if row["kind"] == "notice" {
			notices = append(notices, row["notice"].(string))
		}
	}
	if len(notices) != 2 || notices[0] != "connected" || notices[1] != "scopes" {
		t.Fatalf("notices %v", notices)
	}
	if n := len(exBody["grants"].([]any)); n != 2 {
		t.Fatalf("export grants %d", n)
	}

	// She leaves the gym, then again: not a member any more.
	lea.PostJSON("/api/sharing/leave", core.Obj{"gymId": gid}).AssertOK()
	lea.PostJSON("/api/sharing/leave", core.Obj{"gymId": gid}).AssertStatus(404).AssertJSON(map[string]any{"code": "not-member"})

	// The audit log has the admin's and the trainer's events.
	seen := map[string]bool{}
	for _, row := range platform.AuditLines() {
		seen[core.Str(row, "ev")] = true
	}
	for _, ev := range []string{"admin.gym.create", "admin.gym.staff.add", "admin.gym.staff.remove", "trainer.code"} {
		if !seen[ev] {
			t.Fatalf("audit has no %s", ev)
		}
	}
}

func TestFreeTrainerAndACodeOfTheirOwn(t *testing.T) {
	_, as := start(t, nil)
	admin, marco, tim := as("u_admin"), as("u_marco"), as("u_tim")
	admin.PostJSON("/api/admin/user/trainer", core.Obj{"id": "u_marco", "free": true}).AssertOK()
	code := obj(t, marco.PostJSON("/api/trainer/codes", core.Obj{}).AssertOK())["code"].(string)
	// A free code: no gym, no lead defaults.
	p := obj(t, tim.PostJSON("/api/sharing/code", core.Obj{"code": code}).AssertOK())
	if p["gym"] != nil || p["leadDefaults"] != nil {
		t.Fatalf("free preview %v", p)
	}
	// Your own code is refused before anything is created.
	marco.PostJSON("/api/sharing/connect", core.Obj{"code": code, "scopes": p["defaults"], "consent": p["consent"]}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "that is your own code", "code": "self"})
	// The trainer can turn down a request, and the member's log says so.
	c := obj(t, tim.PostJSON("/api/sharing/connect", core.Obj{"code": code, "scopes": p["defaults"], "consent": p["consent"]}).AssertOK())
	if st := obj(t, marco.PostJSON("/api/trainer/requests/answer", core.Obj{"id": c["id"], "accept": false}).AssertOK()); st["status"] != "ended" {
		t.Fatalf("declined status %v", st)
	}
	lg := obj(t, tim.Get("/api/sharing/log").AssertOK())["log"].([]any)
	if lg[0].(map[string]any)["ev"] != "grant.decline" {
		t.Fatalf("log %v", lg)
	}
	// And revoke their code.
	made := obj(t, marco.PostJSON("/api/trainer/codes", core.Obj{}).AssertOK())
	marco.PostJSON("/api/trainer/codes/revoke", core.Obj{"id": made["id"]}).AssertOK()
	if n := len(obj(t, marco.Get("/api/trainer"))["codes"].([]any)); n != 0 {
		t.Fatalf("codes after revoke: %d", n)
	}
}

func TestBudgetsAndCodeGuessing(t *testing.T) {
	_, as := start(t, nil)
	admin, marco, lena, lea, tim := as("u_admin"), as("u_marco"), as("u_lena"), as("u_lea"), as("u_tim")
	admin.PostJSON("/api/admin/user/trainer", core.Obj{"id": "u_marco", "free": true}).AssertOK()
	for i := 0; i < 20; i++ {
		marco.PostJSON("/api/trainer/codes", core.Obj{}).AssertOK()
	}
	over := marco.PostJSON("/api/trainer/codes", core.Obj{}).AssertStatus(429)
	over.AssertJSON(map[string]any{"error": "slow down a little", "code": "rate-limited"})
	if over.Header.Get("Retry-After") == "" {
		t.Fatal("no Retry-After")
	}
	admin.PostJSON("/api/admin/user/trainer", core.Obj{"id": "u_lena", "free": true}).AssertOK()
	good := obj(t, lena.PostJSON("/api/trainer/codes", core.Obj{}).AssertOK())["code"].(string)
	// A code whose trainer lost the role is as dead as an expired one, and comes back with the role.
	admin.PostJSON("/api/admin/user/trainer", core.Obj{"id": "u_lena", "free": false}).AssertOK()
	lea.PostJSON("/api/sharing/code", core.Obj{"code": good}).AssertStatus(404).
		AssertJSON(map[string]any{"error": "that code is wrong, used up or expired", "code": "code-invalid"})
	admin.PostJSON("/api/admin/user/trainer", core.Obj{"id": "u_lena", "free": true}).AssertOK()
	lea.PostJSON("/api/sharing/code", core.Obj{"code": good}).AssertOK()
	// Ten wrong codes are free, then the caller waits, even for a right one. The address already
	// has one wrong code (the dead one above): ten more and it is paused.
	for i := 0; i < 10; i++ {
		tim.PostJSON("/api/sharing/code", core.Obj{"code": "TR-AAAAA-AAAA" + "BCDEFGHJKLM"[i:i+1]}).AssertStatus(404)
	}
	tim.PostJSON("/api/sharing/code", core.Obj{"code": good}).AssertStatus(429).
		AssertJSON(map[string]any{"error": "too many wrong codes, try again later", "code": "code-paused"})
	// The address is paused too (both test accounts call from one address), so a second account is
	// no way around it.
	lea.PostJSON("/api/sharing/code", core.Obj{"code": good}).AssertStatus(429).
		AssertJSON(map[string]any{"code": "code-paused"})
}

func TestADisabledTrainersAccountCannotBeJoined(t *testing.T) {
	_, as := start(t, nil)
	admin, marco, lea := as("u_admin"), as("u_marco"), as("u_lea")
	admin.PostJSON("/api/admin/user/trainer", core.Obj{"id": "u_marco", "free": true}).AssertOK()
	code := obj(t, marco.PostJSON("/api/trainer/codes", core.Obj{}).AssertOK())["code"].(string)
	// Disabling the owner makes the code dead: a disabled profile's session is gone too, so reach
	// the store the way the server is told to.
	user := core.UserByID("u_marco")
	user["disabled"] = true
	lea.PostJSON("/api/sharing/code", core.Obj{"code": code}).AssertStatus(404).
		AssertJSON(map[string]any{"code": "code-invalid"})
	user["disabled"] = false
	lea.PostJSON("/api/sharing/code", core.Obj{"code": code}).AssertOK()
}

func TestPausedWhyAndTheLittleHelpers(t *testing.T) {
	if got := Text("  ab\x00c\u202ad  ", 3); got != "abc" {
		t.Fatalf("Text %q", got)
	}
	if IdOf("bad id") != "" || IdOf("gr_1") != "gr_1" || IdOf(1.0) != "" {
		t.Fatal("IdOf")
	}
	if got := Text("abcd", 2); got != "ab" {
		t.Fatalf("Text cuts at n %q", got)
	}
}
