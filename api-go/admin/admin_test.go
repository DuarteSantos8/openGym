package admin

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/core"
	"app/datasync"
	"app/platform"
	"app/tests"
)

// The world these tests run over: one instance with two admins (the first is the owner) and an
// ordinary member, as api/test/server-admin-delete.test.js and server-admin-state.test.js build it.
const (
	admin1 = "u_adm_1"
	admin2 = "u_adm_2"
	victim = "u_vic_1"
)

const fixtureDB = `{
  "users": [
    {"id": "u_adm_1", "name": "Adminna", "created": "2026-01-01T00:00:00.000Z", "admin": true},
    {"id": "u_adm_2", "name": "Second", "created": "2026-01-02T00:00:00.000Z", "admin": true},
    {"id": "u_vic_1", "name": "Mallory", "created": "2026-01-03T00:00:00.000Z", "invitedBy": "CODE1"}
  ],
  "creds": [{"id": "c-victim", "userId": "u_vic_1", "publicKey": "x"}, {"id": "c-admin", "userId": "u_adm_1", "publicKey": "y"}],
  "subs": [{"endpoint": "https://push/victim", "userId": "u_vic_1"}, {"endpoint": "https://push/admin", "userId": "u_adm_1"}],
  "invites": [{"code": "CODE1", "usedBy": "u_vic_1"}]
}`

type world struct {
	t   *testing.T
	dir string
	c   *laraveltest.Client
}

func start(t *testing.T, env map[string]string, dbJSON string) *world {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	if dbJSON == "" {
		dbJSON = fixtureDB
	}
	if err := os.WriteFile(filepath.Join(dir, "db.json"), []byte(dbJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	vars := map[string]string{"DATA_DIR": dir, "AUDIT_LOG": "1", "ORIGIN": "http://localhost:8080"}
	for k, v := range env {
		vars[k] = v
	}
	c := tests.NewWith(t, vars, Routes, platform.Routes, datasync.Routes)
	return &world{t: t, dir: dir, c: c}
}

// as is a client holding a real session cookie for one profile, minted the way server.js does.
func (w *world) as(uid string) *laraveltest.Client {
	w.t.Helper()
	u := core.UserByID(uid)
	if u == nil {
		w.t.Fatalf("no profile %s", uid)
	}
	return w.c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(u, "c", 0))
}

func (w *world) db() map[string]any {
	w.t.Helper()
	raw, err := os.ReadFile(filepath.Join(w.dir, "db.json"))
	if err != nil {
		w.t.Fatal(err)
	}
	var db map[string]any
	if err := json.Unmarshal(raw, &db); err != nil {
		w.t.Fatal(err)
	}
	return db
}

func (w *world) user(uid string) map[string]any {
	w.t.Helper()
	for _, x := range w.db()["users"].([]any) {
		if u := x.(map[string]any); u["id"] == uid {
			return u
		}
	}
	w.t.Fatalf("no profile %s in db.json", uid)
	return nil
}

func (w *world) plant(uid string, S core.Obj) {
	w.t.Helper()
	b, err := json.Marshal(S)
	if err != nil {
		w.t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(w.dir, "state-"+core.SafeID(uid)+".json"), b, 0o600); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) audit() []map[string]any {
	w.t.Helper()
	raw, err := os.ReadFile(filepath.Join(w.dir, "audit.log"))
	if err != nil {
		return nil
	}
	var out []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		if line == "" {
			continue
		}
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err == nil {
			out = append(out, row)
		}
	}
	return out
}

// list finds one user's row in GET /api/admin/users.
func rowOf(t *testing.T, body map[string]any, uid string) map[string]any {
	t.Helper()
	for _, x := range body["users"].([]any) {
		if row := x.(map[string]any); row["id"] == uid {
			return row
		}
	}
	t.Fatalf("no row for %s in %v", uid, body["users"])
	return nil
}

// ---------- GET /api/admin/users ----------

func TestUserListNeedsAnAdmin(t *testing.T) {
	w := start(t, nil, "")
	w.c.GetJSON("/api/admin/users").AssertStatus(401).AssertJSON(map[string]any{"error": "not signed in"})
	w.as(victim).GetJSON("/api/admin/users").AssertStatus(403).AssertJSON(map[string]any{"error": "forbidden"})
	if !hasAudit(w.audit(), "admin.denied", "") {
		t.Error("a 403 is logged")
	}
}

func TestUserListGivesOperationalNumbersOnly(t *testing.T) {
	w := start(t, nil, "")
	w.plant(victim, core.Obj{
		"unit":     "kg",
		"workouts": core.Arr{core.Obj{"id": "w1", "name": "Push A", "d": "2026-11-01"}, nil, "x"},
		"routines": core.Arr{core.Obj{"id": "r1", "name": "Full body"}},
	})
	body := w.as(admin1).GetJSON("/api/admin/users").AssertOK().JSON[map[string]any]()

	if body["data_view"] != false {
		t.Errorf("data_view %v", body["data_view"])
	}
	if body["invite_only"] != false {
		t.Errorf("invite_only %v", body["invite_only"])
	}
	if _, has := body["now"]; !has {
		t.Error("now is missing")
	}
	row := rowOf(t, body, victim)
	if row["workouts"] != 1.0 {
		t.Errorf("workouts %v, want the one entry that is a record", row["workouts"])
	}
	if _, has := row["lastWorkout"]; has {
		t.Error("ADMIN_DATA_VIEW off: no lastWorkout")
	}
	if row["live"] != nil {
		t.Errorf("live %v, want null", row["live"])
	}
	if row["hasPush"] != true {
		t.Error("hasPush")
	}
	if row["created"] != "2026-01-03T00:00:00.000Z" || row["invitedBy"] != "CODE1" {
		t.Errorf("row %v", row)
	}
	// PASSWORD_LOGIN off: no address, no password flag.
	if _, has := row["email"]; has {
		t.Error("no email without PASSWORD_LOGIN")
	}
	if _, has := body["password_login"]; has {
		t.Error("no password_login without PASSWORD_LOGIN")
	}
	// ADMIN_DATA_VIEW off: reading the list is not a look at anybody.
	if hasAudit(w.audit(), "admin.data-view", "") {
		t.Error("no data-view event with the flag off")
	}
}

func TestUserListWithDataViewSaysWhenTheyLastTrained(t *testing.T) {
	w := start(t, map[string]string{"ADMIN_DATA_VIEW": "1"}, "")
	w.plant(victim, core.Obj{"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-11-01"}}})
	body := w.as(admin1).GetJSON("/api/admin/users").AssertOK().JSON[map[string]any]()
	if body["data_view"] != true {
		t.Fatal("data_view")
	}
	if got := rowOf(t, body, victim)["lastWorkout"]; got != "2026-11-01" {
		t.Errorf("lastWorkout %v", got)
	}
	if !hasAudit(w.audit(), "admin.data-view", "") {
		t.Error("the look is logged")
	}
}

func TestUserListAnswersAnOldDocumentWithoutThrowing(t *testing.T) {
	w := start(t, nil, "")
	// The shapes v1.3.7 accepted through PUT /api/data: one per line (server-admin-state.test.js).
	docs := map[string]core.Obj{
		"a null routine entry":               {"workouts": core.Arr{core.Obj{"id": "w1"}}, "routines": core.Arr{nil}, "unit": "kg"},
		"shapeless routine entries":          {"workouts": core.Arr{core.Obj{"id": "w1"}}, "routines": core.Arr{7.0, "x", core.Arr{}}},
		"a null workout entry":               {"workouts": core.Arr{nil, core.Obj{"id": "w1"}}},
		"shapeless workout entries":          {"workouts": core.Arr{"x", core.Arr{}}},
		"lists that are objects, not arrays": {"workouts": core.Obj{"a": 1.0}, "routines": core.Obj{"a": 1.0}},
		"lists that are null":                {"workouts": nil, "routines": nil},
		"no lists at all":                    {"unit": "kg"},
	}
	for what, doc := range docs {
		w.plant(victim, doc)
		body := w.as(admin1).GetJSON("/api/admin/users").AssertOK().JSON[map[string]any]()
		row := rowOf(t, body, victim)
		n, ok := row["workouts"].(float64)
		if !ok {
			t.Errorf("%s: workouts is not a number: %v", what, row["workouts"])
			continue
		}
		if want := float64(len(core.Records(doc["workouts"]))); n != want {
			t.Errorf("%s: workouts %v, want %v", what, n, want)
		}
	}
}

// ---------- GET /api/admin/user ----------

func TestDrillDownWithoutDataViewIsCountsAndBytesOnly(t *testing.T) {
	w := start(t, nil, "")
	w.plant(victim, core.Obj{
		"unit":       "kg",
		"workouts":   core.Arr{core.Obj{"id": "w1", "name": "Push A", "d": "2026-11-01"}},
		"routines":   core.Arr{core.Obj{"id": "r1", "name": "Full body"}},
		"bodyweight": core.Arr{core.Obj{"d": "2026-09-01", "w": 68.4}},
	})
	res := w.as(admin1).GetJSON("/api/admin/user?id=" + victim).AssertOK()
	body := res.JSON[map[string]any]()
	if body["data_view"] != false {
		t.Errorf("data_view %v", body["data_view"])
	}
	counts := body["counts"].(map[string]any)
	want := map[string]float64{"workouts": 1, "bodyweight": 1, "measurements": 0, "routines": 1}
	for k, n := range want {
		if counts[k] != n {
			t.Errorf("counts.%s = %v, want %v", k, counts[k], n)
		}
	}
	if b, _ := body["bytes"].(float64); b <= 0 {
		t.Errorf("bytes %v", body["bytes"])
	}
	for _, k := range []string{"workouts", "bodyweight", "routines"} {
		if _, has := body[k]; has {
			t.Errorf("%s must not be served without ADMIN_DATA_VIEW", k)
		}
	}
	if strings.Contains(res.Body, "Push A") || strings.Contains(res.Body, "68.4") {
		t.Error("the drill-down carries training data with the flag off")
	}
	if hasAudit(w.audit(), "admin.data-view", "") {
		t.Error("no data-view event with the flag off")
	}
	// The member's own sharing log learns nothing either.
	if _, err := os.Stat(filepath.Join(w.dir, "share", victim+".json")); err == nil {
		t.Error("the member's sharing log was written without a look")
	}
}

func TestDrillDownOpensAProfileWhoseStoredStatePredatesTheEntryFilter(t *testing.T) {
	w := start(t, map[string]string{"ADMIN_DATA_VIEW": "1"}, "")
	okW := core.Obj{"id": "w1", "name": "Fine", "d": "2026-09-18"}
	okR := core.Obj{"id": "r1", "name": "Full body", "emoji": "🏋️", "ex": core.Arr{core.Obj{"id": "0001"}}}
	okB := core.Obj{"d": "2026-09-01", "w": 80.0}
	docs := map[string]core.Obj{
		"a null routine entry":        {"workouts": core.Arr{okW}, "routines": core.Arr{nil, okR}, "bodyweight": core.Arr{okB}, "unit": "kg"},
		"shapeless routine entries":   {"workouts": core.Arr{okW}, "routines": core.Arr{7.0, "x", core.Arr{}, okR}, "bodyweight": core.Arr{okB}},
		"a null workout entry":        {"workouts": core.Arr{nil, okW}, "routines": core.Arr{okR}, "bodyweight": core.Arr{okB}},
		"shapeless workout entries":   {"workouts": core.Arr{"x", core.Arr{}, okW}, "routines": core.Arr{okR}},
		"a null body-weight entry":    {"workouts": core.Arr{okW}, "routines": core.Arr{okR}, "bodyweight": core.Arr{nil, okB}},
		"shapeless body-weight entry": {"workouts": core.Arr{okW}, "bodyweight": core.Arr{"x", 7.0, core.Arr{}, okB}},
		"a null customEx entry":       {"workouts": core.Arr{okW}, "routines": core.Arr{okR}, "customEx": core.Arr{nil}},
		"lists that are objects":      {"workouts": core.Obj{"a": 1.0}, "routines": core.Obj{"a": 1.0}, "bodyweight": core.Obj{"a": 1.0}},
		"lists that are null":         {"workouts": nil, "routines": nil, "bodyweight": nil},
		"no lists at all":             {"unit": "kg"},
	}
	for what, doc := range docs {
		w.plant(victim, doc)
		body := w.as(admin1).GetJSON("/api/admin/user?id=" + victim).AssertOK().JSON[map[string]any]()
		for _, k := range []string{"routines", "bodyweight", "workouts"} {
			list, ok := body[k].([]any)
			if !ok {
				t.Fatalf("%s: %s is not a list: %v", what, k, body[k])
			}
			for _, x := range list {
				if _, ok := x.(map[string]any); !ok {
					t.Fatalf("%s: %s holds a non-entry: %v", what, k, x)
				}
			}
		}
	}
	// The good entries are still there, and a routine's exercise count is a number in every case.
	w.plant(victim, docs["a null routine entry"])
	body := w.as(admin1).GetJSON("/api/admin/user?id=" + victim).AssertOK().JSON[map[string]any]()
	routines := body["routines"].([]any)
	if len(routines) != 1 {
		t.Fatalf("routines %v", routines)
	}
	r := routines[0].(map[string]any)
	if len(r) != 4 || r["id"] != "r1" || r["name"] != "Full body" || r["emoji"] != "🏋️" || r["count"] != 1.0 {
		t.Errorf("routine row %v", r)
	}
	if ws := body["workouts"].([]any); len(ws) != 1 || ws[0].(map[string]any)["id"] != "w1" {
		t.Errorf("workouts %v", body["workouts"])
	}
	if bw := body["bodyweight"].([]any); len(bw) != 1 || bw[0].(map[string]any)["w"] != 80.0 {
		t.Errorf("bodyweight %v", body["bodyweight"])
	}
	// An `ex` that is not a list counts as no exercises.
	w.plant(victim, core.Obj{"routines": core.Arr{core.Obj{"id": "r2", "name": "Broken", "ex": "nope"}}})
	body = w.as(admin1).GetJSON("/api/admin/user?id=" + victim).AssertOK().JSON[map[string]any]()
	r = body["routines"].([]any)[0].(map[string]any)
	if len(r) != 3 || r["count"] != 0.0 {
		t.Errorf("broken routine %v", r)
	}
}

func TestDrillDownLeavesAWorkoutsPhotosAndVideosOut(t *testing.T) {
	w := start(t, map[string]string{"ADMIN_DATA_VIEW": "1"}, "")
	hash := strings.Repeat("a", 64)
	w.plant(victim, core.Obj{"workouts": core.Arr{core.Obj{
		"id": "w1", "name": "Fine", "media": core.Arr{core.Obj{"kind": "image", "hash": hash}},
	}}})
	res := w.as(admin1).GetJSON("/api/admin/user?id=" + victim).AssertOK()
	body := res.JSON[map[string]any]()
	ws := body["workouts"].([]any)
	if len(ws) != 1 {
		t.Fatalf("workouts %v", ws)
	}
	if _, has := ws[0].(map[string]any)["media"]; has {
		t.Error("the admin view gets no media refs")
	}
	if strings.Contains(res.Body, hash) {
		t.Error("the hash of a photo is in the body")
	}
}

func TestDrillDownWithDataViewIsAuditedAndInTheMembersSharingLog(t *testing.T) {
	w := start(t, map[string]string{"ADMIN_DATA_VIEW": "1"}, "")
	w.plant(victim, core.Obj{
		"workouts":   core.Arr{core.Obj{"id": "w1", "name": "Push A", "d": "2026-11-01"}},
		"bodyweight": core.Arr{core.Obj{"d": "2026-09-01", "w": 68.4}},
	})
	body := w.as(admin1).GetJSON("/api/admin/user?id=" + victim).AssertOK().JSON[map[string]any]()
	if body["data_view"] != true || body["workouts"].([]any)[0].(map[string]any)["name"] != "Push A" {
		t.Errorf("drill-down %v", body)
	}
	if !hasAudit(w.audit(), "admin.data-view", victim) {
		t.Error("the look is in the activity log, with its target")
	}
	raw, err := os.ReadFile(filepath.Join(w.dir, "share", victim+".json"))
	if err != nil {
		t.Fatal("the member's sharing log was not written")
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	logged := doc["log"].([]any)
	first := logged[len(logged)-1].(map[string]any)
	if first["ev"] != "data.admin-view" {
		t.Errorf("share log %v", logged)
	}
	if actor := first["actor"].(map[string]any); actor["name"] != "Adminna" || actor["kind"] != "admin" {
		t.Errorf("actor %v", actor)
	}
}

func TestDrillDownSaysSoPlainlyWhenTheProfileIsNotThere(t *testing.T) {
	w := start(t, nil, "")
	w.as(admin1).GetJSON("/api/admin/user?id=nobody").AssertStatus(404).
		AssertJSON(map[string]any{"error": "no such user"})
	w.as(victim).GetJSON("/api/admin/user?id=" + admin1).AssertStatus(403)
}

// ---------- POST /api/admin/user/disable ----------

func TestDisableLocksTheAccountAndIsAudited(t *testing.T) {
	w := start(t, nil, "")
	w.as(admin1).PostJSON("/api/admin/user/disable", core.Obj{"id": victim, "disabled": true}).
		AssertOK().AssertJSON(map[string]any{"ok": true, "id": victim, "disabled": true})
	if w.user(victim)["disabled"] != true {
		t.Error("db.json does not hold the lock")
	}
	if !hasAudit(w.audit(), "admin.user.disable", victim) {
		t.Error("the lock is logged")
	}
	// A disabled profile's session stops answering at once.
	w.as(victim).GetJSON("/api/admin/users").AssertStatus(401)

	w.as(admin1).PostJSON("/api/admin/user/disable", core.Obj{"id": victim, "disabled": false}).
		AssertOK().AssertJSON(map[string]any{"ok": true, "disabled": false})
	if _, has := w.user(victim)["disabled"]; has && w.user(victim)["disabled"] != false {
		t.Error("db.json still holds the lock")
	}
	if !hasAudit(w.audit(), "admin.user.enable", victim) {
		t.Error("the unlock is logged")
	}
}

func TestDisableRefusesAnAdminAndAnUnknownProfile(t *testing.T) {
	w := start(t, nil, "")
	w.as(admin1).PostJSON("/api/admin/user/disable", core.Obj{"id": admin2, "disabled": true}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "cannot disable an admin"})
	w.as(admin1).PostJSON("/api/admin/user/disable", core.Obj{"id": "nobody"}).
		AssertStatus(404).AssertJSON(map[string]any{"error": "no such user"})
	w.as(victim).PostJSON("/api/admin/user/disable", core.Obj{"id": admin1, "disabled": true}).AssertStatus(403)
}

// ---------- POST /api/admin/user/delete ----------

func TestDeleteRemovesTheAccountAndEverythingAttachedToIt(t *testing.T) {
	w := start(t, nil, "")
	w.plant(victim, core.Obj{"unit": "kg", "workouts": core.Arr{}, "_rev": 3.0})
	// A cookie for the profile, minted before it is gone: it must stop working with them.
	stale := w.as(victim)
	w.as(admin1).PostJSON("/api/admin/user/delete", core.Obj{"id": victim}).
		AssertOK().AssertJSON(map[string]any{"ok": true, "id": victim})

	db := w.db()
	ids := make([]string, 0)
	for _, x := range db["users"].([]any) {
		ids = append(ids, x.(map[string]any)["id"].(string))
	}
	if len(ids) != 2 || ids[0] != admin1 || ids[1] != admin2 {
		t.Errorf("users %v", ids)
	}
	for _, table := range []string{"creds", "subs"} {
		for _, x := range db[table].([]any) {
			if x.(map[string]any)["userId"] == victim {
				t.Errorf("%s still holds a row of the deleted profile", table)
			}
		}
	}
	if _, err := os.Stat(filepath.Join(w.dir, "state-"+victim+".json")); !os.IsNotExist(err) {
		t.Error("their history is still on disk")
	}
	// The code they joined with stays burned: freeing it would widen an invite-only instance.
	if inv := db["invites"].([]any)[0].(map[string]any); inv["usedBy"] != victim {
		t.Errorf("invite %v", inv)
	}
	// Logged with the name: the id is about to mean nothing.
	var name string
	for _, e := range w.audit() {
		if e["ev"] == "admin.user.delete" {
			name, _ = e["msg"].(string)
		}
	}
	if name != "Mallory" {
		t.Errorf("audit msg %q", name)
	}
	// A cookie for a deleted account is worthless.
	stale.GetJSON("/api/admin/users").AssertStatus(401)
}

func TestDeleteRefusesTheTwoCasesNothingCouldUndo(t *testing.T) {
	w := start(t, nil, "")
	w.as(admin1).PostJSON("/api/admin/user/delete", core.Obj{"id": admin1}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "you cannot delete your own account"})
	if len(w.db()["users"].([]any)) != 3 {
		t.Error("nothing was removed")
	}
	w.as(admin1).PostJSON("/api/admin/user/delete", core.Obj{"id": "nobody"}).
		AssertStatus(404).AssertJSON(map[string]any{"error": "no such user"})
	w.as(victim).PostJSON("/api/admin/user/delete", core.Obj{"id": admin1}).AssertStatus(403)
}

func TestDeleteAnAdminIsTheOwners(t *testing.T) {
	w := start(t, nil, "")
	// The owner may remove another admin.
	w.as(admin1).PostJSON("/api/admin/user/delete", core.Obj{"id": admin2}).AssertOK()
	if len(w.db()["users"].([]any)) != 2 {
		t.Error("the row is gone from db.json")
	}

	// An admin who is not the owner cannot remove the owner, nor the last admin standing.
	w2 := start(t, nil, "")
	w2.as(admin2).PostJSON("/api/admin/user/delete", core.Obj{"id": admin1}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "the owner cannot be deleted; hand the role to another admin first"})
	// An ordinary profile still goes, by any admin.
	w2.as(admin2).PostJSON("/api/admin/user/delete", core.Obj{"id": victim}).AssertOK()
}

func TestTheOnlyAdminCannotDeleteItselfFromTheDashboard(t *testing.T) {
	db := `{"users":[{"id":"u_only","name":"Solo","admin":true}],"creds":[],"subs":[],"invites":[]}`
	w := start(t, nil, db)
	w.as("u_only").PostJSON("/api/admin/user/delete", core.Obj{"id": "u_only"}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "you cannot delete your own account"})
	if len(w.db()["users"].([]any)) != 1 {
		t.Error("nothing was removed")
	}
}

// ---------- POST /api/admin/user/role and /api/admin/owner ----------

func TestRoleIsTheOwnersAndNeverDemotesTheOwner(t *testing.T) {
	w := start(t, nil, "")
	w.as(admin2).PostJSON("/api/admin/user/role", core.Obj{"id": victim, "admin": true}).
		AssertStatus(403).AssertJSON(map[string]any{"error": "only the owner can do this"})
	w.as(admin1).PostJSON("/api/admin/user/role", core.Obj{"id": admin1, "admin": false}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "the owner stays an admin"})
	w.as(admin1).PostJSON("/api/admin/user/role", core.Obj{"id": victim, "admin": "yes"}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "admin must be true or false"})
	w.as(admin1).PostJSON("/api/admin/user/role", core.Obj{"id": "nobody", "admin": true}).
		AssertStatus(404).AssertJSON(map[string]any{"error": "no such user"})

	w.as(admin1).PostJSON("/api/admin/user/role", core.Obj{"id": victim, "admin": true}).
		AssertOK().AssertJSON(map[string]any{"ok": true, "id": victim, "admin": true})
	if w.user(victim)["admin"] != true {
		t.Error("db.json does not hold the appointment")
	}
	if !hasAudit(w.audit(), "admin.role.grant", victim) {
		t.Error("the appointment is logged")
	}
	w.as(admin1).PostJSON("/api/admin/user/role", core.Obj{"id": victim, "admin": false}).
		AssertOK().AssertJSON(map[string]any{"ok": true, "admin": false})
	if _, has := w.user(victim)["admin"]; has {
		t.Error("db.json still holds admin")
	}
	if !hasAudit(w.audit(), "admin.role.revoke", victim) {
		t.Error("the demotion is logged")
	}
}

func TestRoleLeavesAnAdminUidsAdminAndADisabledAccountLocked(t *testing.T) {
	db := `{"users":[{"id":"u_own","name":"Olga","admin":true,"owner":true},{"id":"u_env","name":"Env","admin":true},{"id":"u_off","name":"Off","disabled":true}],"creds":[],"subs":[],"invites":[]}`
	w := start(t, map[string]string{"ADMIN_UIDS": "u_env"}, db)
	w.as("u_own").PostJSON("/api/admin/user/role", core.Obj{"id": "u_env", "admin": false}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "this admin is set in ADMIN_UIDS on the server"})
	w.as("u_own").PostJSON("/api/admin/user/role", core.Obj{"id": "u_off", "admin": true}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "enable the account first"})
}

func TestOwnerHandsTheRoleOnAndStaysAnAdmin(t *testing.T) {
	w := start(t, nil, "")
	w.as(admin1).PostJSON("/api/admin/owner", core.Obj{"id": admin1}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "you already are the owner"})
	w.as(admin1).PostJSON("/api/admin/owner", core.Obj{"id": victim}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "make them an admin first"})
	w.as(admin2).PostJSON("/api/admin/owner", core.Obj{"id": admin2}).AssertStatus(403)

	w.as(admin1).PostJSON("/api/admin/owner", core.Obj{"id": admin2}).
		AssertOK().AssertJSON(map[string]any{"ok": true, "id": admin2})
	if !hasAudit(w.audit(), "admin.owner.transfer", admin2) {
		t.Error("the handover is logged")
	}
	body := w.as(admin1).GetJSON("/api/admin/users").AssertOK().JSON[map[string]any]()
	for _, x := range body["users"].([]any) {
		row := x.(map[string]any)
		if want := row["id"] == admin2; row["owner"] != want {
			t.Errorf("%v owner=%v", row["id"], row["owner"])
		}
	}
	// The old owner is an admin like any other now.
	w.as(admin1).PostJSON("/api/admin/audit/clear", core.Obj{}).AssertStatus(403)
	w.as(admin2).PostJSON("/api/admin/audit/clear", core.Obj{}).AssertOK()
}

// ---------- invites ----------

func TestInvitesListNewAndRevoke(t *testing.T) {
	w := start(t, nil, "")
	body := w.as(admin1).GetJSON("/api/admin/invites").AssertOK().JSON[map[string]any]()
	if body["invite_only"] != false {
		t.Errorf("invite_only %v", body["invite_only"])
	}
	inv := body["invites"].([]any)[0].(map[string]any)
	if inv["code"] != "CODE1" || inv["usedByName"] != "Mallory" {
		t.Errorf("invite %v", inv)
	}

	created := w.as(admin1).PostJSON("/api/admin/invites/new", core.Obj{"note": strings.Repeat("n", 80)}).
		AssertOK().JSON[map[string]any]()
	invite := created["invite"].(map[string]any)
	code := invite["code"].(string)
	if len(code) != 16 || strings.ToUpper(code) != code || strings.ContainsAny(code, "ghijklmnopqrstuvwxyz") {
		t.Errorf("code %q is not 16 upper-case hex characters", code)
	}
	if note := invite["note"].(string); len(note) != 60 {
		t.Errorf("note is %d characters, want the first 60", len(note))
	}
	if invite["createdBy"] != admin1 || invite["created"] == "" {
		t.Errorf("invite %v", invite)
	}
	listed := w.as(admin1).GetJSON("/api/admin/invites").AssertOK().JSON[map[string]any]()["invites"].([]any)
	if len(listed) != 2 {
		t.Errorf("invites %v", listed)
	}
	if !hasAudit(w.audit(), "admin.invite.create", "") {
		t.Error("creating a code is logged")
	}

	// A used code cannot be revoked: it was used, and freeing it would widen the instance.
	w.as(admin1).PostJSON("/api/admin/invites/revoke", core.Obj{"code": "code1"}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "already used, cannot revoke"})
	w.as(admin1).PostJSON("/api/admin/invites/revoke", core.Obj{"code": "NOPE"}).
		AssertStatus(404).AssertJSON(map[string]any{"error": "no such code"})
	w.as(admin1).PostJSON("/api/admin/invites/revoke", core.Obj{"code": strings.ToLower(code)}).
		AssertOK().AssertJSON(map[string]any{"ok": true})
	if n := len(w.db()["invites"].([]any)); n != 1 {
		t.Errorf("%d invites left, want the used one", n)
	}
	w.as(victim).GetJSON("/api/admin/invites").AssertStatus(403)
}

// ---------- the activity log ----------

func TestAuditPagingFiltersAndRetention(t *testing.T) {
	w := start(t, nil, "")
	now := int64(core.NowMs())
	rows := func() string {
		return `{"id":1,"ts":` + core.JSNumber(float64(now-2000)) + `,"ev":"auth.login","ok":true}` + "\n" +
			`{"id":2,"ts":` + core.JSNumber(float64(now-1000)) + `,"ev":"admin.role.grant","ok":true}` + "\n" +
			`{"id":3,"ts":` + core.JSNumber(float64(now)) + `,"ev":"auth.proof.fail","ok":false}` + "\n" +
			"torn line\n"
	}
	if err := os.WriteFile(filepath.Join(w.dir, "audit.log"), []byte(rows()), 0o600); err != nil {
		t.Fatal(err)
	}
	body := w.as(admin1).GetJSON("/api/admin/audit").AssertOK().JSON[map[string]any]()
	events := body["events"].([]any)
	if len(events) != 3 || events[0].(map[string]any)["id"] != 3.0 || events[2].(map[string]any)["id"] != 1.0 {
		t.Errorf("newest first, a torn line dropped: %v", events)
	}
	if body["total"] != 3.0 {
		t.Errorf("total %v", body["total"])
	}
	if body["nextBefore"] != nil {
		t.Errorf("nextBefore %v, want null on the last page", body["nextBefore"])
	}
	if body["enabled"] != true || body["ip_mode"] != "off" {
		t.Errorf("enabled %v ip_mode %v", body["enabled"], body["ip_mode"])
	}
	ret := body["retention"].(map[string]any)
	if ret["max"] != 5000.0 || ret["days"] != 90.0 {
		t.Errorf("retention %v", ret)
	}

	// A page of one: the cursor is the last id served.
	page := w.as(admin1).GetJSON("/api/admin/audit?limit=1").AssertOK().JSON[map[string]any]()
	if next := page["nextBefore"]; next != 3.0 {
		t.Errorf("nextBefore %v", next)
	}
	rest := w.as(admin1).GetJSON("/api/admin/audit?limit=1&before=3").AssertOK().JSON[map[string]any]()
	if evs := rest["events"].([]any); len(evs) != 1 || evs[0].(map[string]any)["id"] != 2.0 {
		t.Errorf("second page %v", evs)
	}
	// Filters: the failures only, or one event family. The total counts what the filter kept.
	fail := w.as(admin1).GetJSON("/api/admin/audit?cat=fail").AssertOK().JSON[map[string]any]()
	if evs := fail["events"].([]any); len(evs) != 1 || evs[0].(map[string]any)["ev"] != "auth.proof.fail" {
		t.Errorf("cat=fail %v", evs)
	}
	if fail["total"] != 1.0 {
		t.Errorf("total after the filter %v", fail["total"])
	}
	admin := w.as(admin1).GetJSON("/api/admin/audit?cat=admin").AssertOK().JSON[map[string]any]()
	if evs := admin["events"].([]any); len(evs) != 1 || evs[0].(map[string]any)["ev"] != "admin.role.grant" {
		t.Errorf("cat=admin %v", evs)
	}
	// The retention the settings name is honoured on read too.
	w2 := start(t, map[string]string{"AUDIT_MAX": "1", "AUDIT_DAYS": "0", "AUDIT_IP": "net"}, "")
	if err := os.WriteFile(filepath.Join(w2.dir, "audit.log"), []byte(
		`{"id":1,"ts":1000,"ev":"auth.login","ok":true}`+"\n"+
			`{"id":2,"ts":2000,"ev":"auth.login","ok":true}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	kept := w2.as(admin1).GetJSON("/api/admin/audit").AssertOK().JSON[map[string]any]()
	if evs := kept["events"].([]any); len(evs) != 1 || evs[0].(map[string]any)["id"] != 2.0 {
		t.Errorf("AUDIT_MAX keeps the newest %v", evs)
	}
	if kept["ip_mode"] != "net" {
		t.Errorf("ip_mode %v", kept["ip_mode"])
	}

	w.as(victim).GetJSON("/api/admin/audit").AssertStatus(403)
}

func TestAuditClearIsTheOwnersAndLeavesAnIdGap(t *testing.T) {
	w := start(t, nil, "")
	w.as(admin2).PostJSON("/api/admin/audit/clear", core.Obj{}).
		AssertStatus(403).AssertJSON(map[string]any{"error": "only the owner can do this"})
	// Something is in the log first, so the clear has something to erase.
	first := w.audit()
	if len(first) == 0 {
		t.Fatal("the 403 itself is logged")
	}
	lastID := first[len(first)-1]["id"].(float64)

	w.as(admin1).PostJSON("/api/admin/audit/clear", core.Obj{}).AssertOK().
		AssertJSON(map[string]any{"ok": true})
	after := w.audit()
	if len(after) != 1 {
		t.Fatalf("the log holds the clear and nothing else: %v", after)
	}
	if after[0]["ev"] != "admin.audit.clear" {
		t.Errorf("the clear is logged, %v", after[0])
	}
	if after[0]["id"].(float64) <= lastID {
		t.Error("ids keep counting: a clear leaves a visible gap")
	}
}

// ---------- recovery codes ----------

func TestRecoveryCodeForSomeoneWhoLostEveryWayIn(t *testing.T) {
	w := start(t, nil, "")
	// A session the profile holds right now: making the code ends it.
	stale := w.as(victim)
	made := w.as(admin1).PostJSON("/api/admin/user/recovery", core.Obj{"id": victim}).
		AssertOK().JSON[map[string]any]()
	if made["name"] != "Mallory" {
		t.Errorf("name %v", made["name"])
	}
	code := made["code"].(string)
	if len(code) != 14 || strings.Count(code, "-") != 2 {
		t.Errorf("code %q is not XXXX-XXXX-XXXX", code)
	}
	exp := made["expires"].(float64)
	now := core.NowMs()
	if exp < now+23*3600000 || exp > now+24*3600000 {
		t.Errorf("expires %v, want a day", exp)
	}
	// Kept only as a hash, marked as a recovery code and by whom; the raw code is nowhere.
	raw, err := os.ReadFile(filepath.Join(w.dir, "db.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), strings.ReplaceAll(code, "-", "")) {
		t.Error("the code is stored as it was made")
	}
	var db map[string]any
	_ = json.Unmarshal(raw, &db)
	links := db["deviceLinks"].([]any)
	if len(links) != 1 {
		t.Fatalf("deviceLinks %v", links)
	}
	link := links[0].(map[string]any)
	if link["userId"] != victim || link["kind"] != "recovery" || link["by"] != admin1 {
		t.Errorf("link %v", link)
	}
	if !hasAudit(w.audit(), "admin.recovery.create", victim) {
		t.Error("the code is logged")
	}
	// Every session of the profile ends: it is asked for when the devices are lost.
	stale.PostJSON("/api/activity", core.Obj{"active": true}).AssertStatus(401)
	// The dashboard says until when it is good.
	drill := w.as(admin1).GetJSON("/api/admin/user?id=" + victim).AssertOK().JSON[map[string]any]()
	if got := drill["user"].(map[string]any)["recoveryUntil"]; got != exp {
		t.Errorf("recoveryUntil %v, want %v", got, exp)
	}
}

func TestRecoveryCodeWhoMayMakeOneForWhom(t *testing.T) {
	db := `{"users":[{"id":"u_own","name":"Olga","admin":true,"owner":true},{"id":"u_adm","name":"Arne","admin":true},{"id":"u_adm2","name":"Ada","admin":true},{"id":"u_ana","name":"Ana"},{"id":"u_cy","name":"Cy","disabled":true}],"creds":[],"subs":[],"invites":[]}`
	w := start(t, nil, db)
	ask := func(by, id string) *webtest.Response {
		return w.as(by).PostJSON("/api/admin/user/recovery", core.Obj{"id": id})
	}
	ask("u_ana", "u_cy").AssertStatus(403)
	ask("u_adm", "u_adm2").AssertStatus(403).
		AssertJSON(map[string]any{"error": "only the owner can make a recovery code for an admin"})
	if !hasAudit(w.audit(), "admin.denied", "u_adm2") {
		t.Error("the refusal is logged")
	}
	ask("u_adm", "u_own").AssertStatus(403).AssertJSON(map[string]any{"code": "owner"})
	ask("u_own", "u_own").AssertStatus(400).AssertJSON(map[string]any{"code": "self"})
	ask("u_adm", "u_adm").AssertStatus(400).AssertJSON(map[string]any{"code": "self"})
	ask("u_adm", "u_cy").AssertStatus(400).AssertJSON(map[string]any{"error": "enable the account first", "code": "disabled"})
	ask("u_adm", "nope").AssertStatus(404)
	ask("u_own", "u_adm2").AssertOK()
	ask("u_adm", "u_ana").AssertOK()
}

// hasAudit reports an event with that name, and with that target when one is named.
func hasAudit(rows []map[string]any, ev, target string) bool {
	for _, row := range rows {
		if row["ev"] != ev {
			continue
		}
		if target != "" && row["tgt"] != target {
			continue
		}
		return true
	}
	return false
}
