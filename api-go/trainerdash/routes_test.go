package trainerdash_test

// Go feature tests for the trainer dashboard: a trainer reads only what a member shared, changes
// through the sync stamps, the member takes the suggestion and undoes it, the gym lead sees names
// and nothing more, and a progress photo is served only while its category is shared.
//
// The acceptance counterparts live in api/test/server-trainer-dashboard.test.js, which need the
// trainer routes, the admin gyms routes and PUT /api/data from other units; these create the org
// and the state files themselves and mint their own sessions.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.laravel.com/laraveltest"

	"app/consent"
	"app/core"
	"app/datasync"
	"app/tests"
	"app/trainerdash"
)

const origin = "http://localhost:8080"

func daysAgo(n int) string {
	return time.Now().Add(-time.Duration(n) * 24 * time.Hour).UTC().Format("2006-01-02")
}

type fixture struct {
	users  core.Arr
	org    core.Obj
	states map[string]core.Obj
	// files are stored uploads, by "uid/file name".
	files map[string][]byte
}

type dash struct {
	t   *testing.T
	c   *laraveltest.Client
	dir string
}

// newDash writes the fixture's files and boots the app on them.
func newDash(t *testing.T, env map[string]string, mutate func(f *fixture)) *dash {
	t.Helper()
	dir := t.TempDir()
	scopesMap := func(metrics, workouts, plans, bodyweight, photos string) core.Obj {
		return core.Obj{"metrics": metrics, "workouts": workouts, "plans": plans,
			"bodyweight": bodyweight, "photos": photos}
	}
	f := &fixture{
		users: core.Arr{
			core.Obj{"id": "u_admin", "name": "Adam", "admin": true, "owner": true},
			core.Obj{"id": "u_marco", "name": "Marco"},
			core.Obj{"id": "u_lena", "name": "Lena"},
			core.Obj{"id": "u_lea", "name": "Lea"},
			core.Obj{"id": "u_tim", "name": "Tim"},
		},
		org: core.Obj{
			"gyms": core.Arr{core.Obj{"id": "gym1", "name": "FitBox", "created": 1}},
			"staff": core.Arr{
				core.Obj{"gymId": "gym1", "userId": "u_lena", "role": "lead", "since": 1},
				core.Obj{"gymId": "gym1", "userId": "u_marco", "role": "trainer", "since": 1},
			},
			"trainers": core.Arr{core.Obj{"userId": "u_marco", "since": 1}},
			"memberships": core.Arr{
				core.Obj{"gymId": "gym1", "userId": "u_lea", "since": 1},
			},
			"grants": core.Arr{
				core.Obj{"id": "g1", "memberId": "u_lea", "kind": "trainer", "granteeId": "u_marco",
					"gymId": "gym1", "scopes": scopesMap("view", "view", "apply", "suggest", "view"),
					"status": "active", "consentId": "c1", "created": 1, "updated": 1},
				core.Obj{"id": "g2", "memberId": "u_lea", "kind": "lead", "granteeId": "gym1",
					"gymId": "gym1", "scopes": scopesMap("view", "view", "view", "view", "view"),
					"status": "active", "consentId": "c2", "created": 1, "updated": 1},
			},
			"consents": core.Arr{}, "codes": core.Arr{},
		},
		states: map[string]core.Obj{
			"u_lea": {
				"unit": "kg", "_rev": 3, "lang": "de",
				"workouts": core.Arr{
					core.Obj{"id": "w1", "name": "Push A", "d": daysAgo(1), "start": 1, "end": 2,
						"prs": core.Arr{"bench"}, "note": "felt strong",
						"entries": core.Arr{core.Obj{"id": "bench", "sets": core.Arr{
							core.Obj{"w": 60, "r": 5, "done": true},
							core.Obj{"w": 40, "r": 8, "done": true, "warmup": true},
						}, "photo": "deadbeef"}}},
					core.Obj{"id": "w0", "name": "Legs", "d": daysAgo(9), "start": 1, "end": 2,
						"entries": core.Arr{}},
				},
				"bodyweight":   core.Arr{core.Obj{"d": daysAgo(14), "w": 70}, core.Obj{"d": daysAgo(1), "w": 68.4}},
				"routines":     core.Arr{core.Obj{"id": "r1", "name": "Push A", "ex": core.Arr{core.Obj{"id": "bench"}}}},
				"measurements": core.Arr{core.Obj{"d": daysAgo(3), "waist": 80}},
				"dayNotes":     core.Obj{daysAgo(2): core.Obj{"text": "knee sore"}},
				"week":         core.Obj{},
			},
			"u_marco": {
				"unit": "kg", "_rev": 1,
				"routines": core.Arr{core.Obj{"id": "m1", "name": "Full body",
					"ex":    core.Arr{core.Obj{"id": "squat"}, core.Obj{"id": "c_landmine", "photo": "abc"}},
					"photo": "x", "_ts": float64(5)}},
				"customEx": core.Arr{core.Obj{"id": "c_landmine", "name": "Landmine press",
					"photo": "f00d", "video": "beef", "muscles": core.Arr{"shoulders"}}},
			},
			"u_tim": {"unit": "kg", "_rev": 1, "workouts": core.Arr{}},
		},
		files: map[string][]byte{},
	}
	if mutate != nil {
		mutate(f)
	}
	writeJSONFile(t, filepath.Join(dir, "db.json"), core.Obj{"users": f.users,
		"creds": core.Arr{}, "subs": core.Arr{}, "invites": core.Arr{}})
	writeJSONFile(t, filepath.Join(dir, "org.json"), f.org)
	for uid, S := range f.states {
		writeJSONFile(t, filepath.Join(dir, "state-"+uid+".json"), S)
	}
	for name, body := range f.files {
		p := filepath.Join(dir, "uploads", filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, body, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	base := map[string]string{"DATA_DIR": dir, "ORIGIN": origin, "TRAINERS": "on",
		"RP_ID": "localhost", "AUDIT_LOG": "1"}
	for k, v := range env {
		base[k] = v
	}
	c := tests.NewWith(t, base, trainerdash.Routes, datasync.Routes)
	return &dash{t: t, c: c, dir: dir}
}

func writeJSONFile(t *testing.T, path string, v any) {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func (d *dash) as(uid string) *laraveltest.Client {
	return d.c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
}

func (d *dash) state(uid string) core.Obj {
	d.t.Helper()
	raw, err := os.ReadFile(filepath.Join(d.dir, "state-"+uid+".json"))
	if err != nil {
		d.t.Fatalf("state-%s: %v", uid, err)
	}
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		d.t.Fatal(err)
	}
	return v.(core.Obj)
}

func (d *dash) shareLog(uid string) core.Obj {
	d.t.Helper()
	raw, err := os.ReadFile(filepath.Join(d.dir, "share", uid+".json"))
	if err != nil {
		return core.Obj{}
	}
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		d.t.Fatal(err)
	}
	return v.(core.Obj)
}

// decode is the JSON body of a response as an object.
func decode(t *testing.T, raw string) core.Obj {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		t.Fatalf("body %q: %v", raw, err)
	}
	o, ok := v.(core.Obj)
	if !ok {
		t.Fatalf("body is not an object: %q", raw)
	}
	return o
}

// texts is an array of strings, in order.
func texts(a core.Arr) []string {
	out := make([]string, 0, len(a))
	for _, v := range a {
		out = append(out, core.Text(v))
	}
	return out
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

/* ---------------------------------------------------------------- the tests */

func TestTheListShowsLastWorkoutStreakAndOnlyWhatIsShared(t *testing.T) {
	d := newDash(t, nil, nil)
	res := d.as("u_marco").Get("/api/trainer/members?today=" + daysAgo(0))
	if res.Status != 200 {
		t.Fatalf("status %d: %s", res.Status, res.Body)
	}
	out := decode(t, res.Body)
	members := core.Records(out["members"])
	if len(members) != 1 {
		t.Fatalf("members: %v", out["members"])
	}
	row := members[0]
	if core.Str(core.Sub(row, "member"), "name") != "Lea" {
		t.Errorf("member %v", row["member"])
	}
	levels := core.Sub(row, "levels")
	if core.Str(levels, "metrics") != "view" || core.Str(levels, "workouts") != "view" ||
		core.Str(levels, "measurements") != "off" {
		t.Errorf("levels %v", levels)
	}
	sum := core.Sub(row, "summary")
	if core.Str(sum, "lastWorkout") != daysAgo(1) {
		t.Errorf("lastWorkout %v", sum["lastWorkout"])
	}
	if core.Str(row, "grantId") != "g1" || row["gym"].(core.Obj)["name"] != "FitBox" {
		t.Errorf("row %v", row)
	}
	if out["requests"] != float64(0) {
		t.Errorf("requests %v", out["requests"])
	}

	// The detail: workouts without notes or media, plans, weight. Nothing of measurements or notes.
	res = d.as("u_marco").Get("/api/trainer/member?id=u_lea&today=" + daysAgo(0))
	if res.Status != 200 {
		t.Fatalf("detail status %d: %s", res.Status, res.Body)
	}
	out = decode(t, res.Body)
	shared := strings.Join(texts(core.List(out, "shared")), ",")
	for _, want := range []string{"bodyweight", "metrics", "plans", "workouts"} {
		if !strings.Contains(shared, want) {
			t.Errorf("shared %q is missing %s", shared, want)
		}
	}
	workouts := core.Sub(out, "workouts")
	list := core.Records(workouts["list"])
	if len(list) != 2 || core.Str(list[0], "id") != "w1" {
		t.Fatalf("workouts %v", workouts)
	}
	if _, has := list[0]["note"]; has {
		t.Error("a workout note leaked")
	}
	if strings.Contains(strings.ToLower(mustJSON(t, workouts)), "deadbeef") {
		t.Error("a photo hash leaked")
	}
	if _, has := out["measurements"]; has {
		t.Error("measurements leaked")
	}
	if _, has := out["notes"]; has {
		t.Error("day notes leaked")
	}
	plans := core.Sub(out, "plans")
	if core.Str(core.Records(plans["routines"])[0], "name") != "Push A" {
		t.Errorf("plans %v", plans)
	}
	if out["pending"] != float64(0) {
		t.Errorf("pending %v", out["pending"])
	}
	// ...and it is in her log, once per category and day.
	logged := false
	for _, e := range core.Records(d.shareLog("u_lea")["log"]) {
		if core.Str(e, "ev") == "access" && core.Str(e, "cat") == "workouts" &&
			core.Str(core.Sub(e, "actor"), "name") == "Marco" {
			logged = true
		}
	}
	if !logged {
		t.Error("the look is not in the member's share log")
	}
}

func TestStrangersGet404AndOldConnectionsGet403(t *testing.T) {
	d := newDash(t, nil, nil)
	res := d.as("u_tim").Get("/api/trainer/member?id=u_lea")
	if res.Status != 404 || !strings.Contains(res.Body, `"not-found"`) {
		t.Errorf("a stranger got %d %s", res.Status, res.Body)
	}
	if n := len(core.Records(decode(t, d.as("u_tim").Get("/api/trainer/members").Body)["members"])); n != 0 {
		t.Errorf("a stranger sees %d members", n)
	}

	// She disconnects: Marco knew her, so he hears 403, not "who?".
	ended := newDash(t, nil, func(f *fixture) {
		core.Records(f.org["grants"])[0]["status"] = "ended"
	})
	res = ended.as("u_marco").Get("/api/trainer/member?id=u_lea")
	if res.Status != 403 || !strings.Contains(res.Body, `"not-shared"`) {
		t.Errorf("an ended connection got %d %s", res.Status, res.Body)
	}
	if n := len(core.Records(decode(t, ended.as("u_marco").Get("/api/trainer/members").Body)["members"])); n != 0 {
		t.Errorf("an ended connection still lists %d members", n)
	}

	// A disabled member is nobody's.
	disabled := newDash(t, nil, func(f *fixture) {
		for _, u := range core.Records(f.users) {
			if core.Str(u, "id") == "u_lea" {
				u["disabled"] = true
			}
		}
	})
	if r := disabled.as("u_marco").Get("/api/trainer/member?id=u_lea"); r.Status != 404 {
		t.Errorf("a disabled member got %d", r.Status)
	}

	// With TRAINERS off every route says so.
	off := newDash(t, map[string]string{"TRAINERS": ""}, nil)
	for _, p := range []string{"/api/trainer/members", "/api/sharing/inbox", "/api/gym?id=gym1"} {
		r := off.as("u_marco").Get(p)
		if r.Status != 404 || !strings.Contains(r.Body, "trainers-off") {
			t.Errorf("%s with TRAINERS off got %d %s", p, r.Status, r.Body)
		}
	}
}

func TestOpsSuggestionTakesAndUndo(t *testing.T) {
	d := newDash(t, nil, nil)
	marco, lea := d.as("u_marco"), d.as("u_lea")

	// Measurements are not shared at all: refused (a connection she ended or never had that
	// category on reads as "not shared", not "no such member", because she is still connected).
	if r := marco.PostJSON("/api/trainer/ops", core.Obj{"memberId": "u_lea",
		"ops": core.Arr{core.Obj{"op": "measurement.put", "d": daysAgo(0),
			"values": core.Obj{"waist": 79}}}}); r.Status != 403 || !strings.Contains(r.Body, `"not-shared"`) {
		t.Fatalf("an unshared category got %d %s", r.Status, r.Body)
	}
	// Junk never gets through.
	if r := marco.PostJSON("/api/trainer/ops", core.Obj{"memberId": "u_lea",
		"ops": core.Arr{core.Obj{"op": "custom.put", "exercise": core.Obj{"id": "x"}}}}); r.Status != 400 {
		t.Errorf("junk ops got %d %s", r.Status, r.Body)
	}
	// Bodyweight is shared at "Suggest": it waits in her inbox.
	r := marco.PostJSON("/api/trainer/ops", core.Obj{"memberId": "u_lea", "ops": core.Arr{
		core.Obj{"op": "bodyweight.put", "d": daysAgo(0), "w": 68.1}}})
	if r.Status != 200 {
		t.Fatalf("suggest got %d %s", r.Status, r.Body)
	}
	out := decode(t, r.Body)
	if out["applied"] != float64(0) || out["suggested"] != float64(1) || out["undoId"] != nil {
		t.Errorf("answer %v", out)
	}
	for _, e := range core.Records(d.state("u_lea")["bodyweight"]) {
		if core.Str(e, "d") == daysAgo(0) {
			t.Error("a suggestion wrote the member's document")
		}
	}

	inbox := decode(t, lea.Get("/api/sharing/inbox").Body)
	var sug core.Obj
	for _, i := range core.Records(inbox["items"]) {
		if core.Str(i, "kind") == "suggest" {
			sug = i
		}
	}
	if sug == nil {
		t.Fatalf("no suggestion in %v", inbox["items"])
	}
	if _, has := sug["ops"]; has {
		t.Error("the inbox hands the client the ops")
	}
	summary := core.Records(sug["summary"])
	if core.Str(summary[0], "kind") != "bodyweight.put" {
		t.Errorf("summary %v", sug["summary"])
	}
	if inbox["unseen"] != float64(1) {
		t.Errorf("unseen %v", inbox["unseen"])
	}
	ans := decode(t, lea.PostJSON("/api/sharing/inbox/answer", core.Obj{"id": core.Str(sug, "id"),
		"accept": true}).Body)
	if core.Str(ans, "status") != "accepted" || core.Str(ans, "undoId") == "" {
		t.Fatalf("answer %v", ans)
	}
	found := core.Obj{}
	for _, e := range core.Records(d.state("u_lea")["bodyweight"]) {
		if core.Str(e, "d") == daysAgo(0) {
			found = e
		}
	}
	if core.Str(core.Sub(found, "_by"), "name") != "Marco" {
		t.Errorf("the taken weigh-in %v", found)
	}

	// She undoes it: the weigh-in goes, as her own newest change.
	inbox = decode(t, lea.Get("/api/sharing/inbox").Body)
	undos := core.Records(inbox["undo"])
	if len(undos) != 1 || undos[0]["canUndo"] != true {
		t.Fatalf("undo list %v", inbox["undo"])
	}
	if r := lea.PostJSON("/api/sharing/undo", core.Obj{"id": core.Str(undos[0], "id")}); r.Status != 200 {
		t.Fatalf("undo got %d %s", r.Status, r.Body)
	}
	for _, e := range core.Records(d.state("u_lea")["bodyweight"]) {
		if core.Str(e, "d") == daysAgo(0) {
			t.Error("the undo left the weigh-in behind")
		}
	}
	if r := lea.PostJSON("/api/sharing/undo", core.Obj{"id": core.Str(undos[0], "id")}); r.Status != 409 ||
		!strings.Contains(r.Body, "already-undone") {
		t.Errorf("a second undo got %d %s", r.Status, r.Body)
	}
}

func TestAssignCopiesTheRoutineAndNeverNamesAStranger(t *testing.T) {
	d := newDash(t, nil, nil)
	r := d.as("u_marco").PostJSON("/api/trainer/assign", core.Obj{
		"memberIds": core.Arr{"u_lea", "u_tim", "u_ghost"}, "routineId": "m1", "day": float64(1),
		"message": "Take it easy the first week"})
	if r.Status != 200 {
		t.Fatalf("assign got %d %s", r.Status, r.Body)
	}
	out := decode(t, r.Body)
	results := core.Records(out["results"])
	if len(results) != 3 || core.Str(results[0], "outcome") != "applied" {
		t.Fatalf("results %v", out["results"])
	}
	if core.Str(results[1], "name") != "" || core.Str(results[1], "reason") != "not-shared" {
		t.Errorf("a stranger's row leaked a name: %v", results[1])
	}
	if core.Str(results[2], "reason") != "not-shared" || core.Str(results[2], "outcome") != "skipped" {
		t.Errorf("an unknown id: %v", results[2])
	}
	if out["applied"] != float64(1) || out["skipped"] != float64(2) {
		t.Errorf("counts %v", out)
	}
	S := d.state("u_lea")
	var copy core.Obj
	for _, r := range core.Records(S["routines"]) {
		if core.Str(r, "name") == "Full body" {
			copy = r
		}
	}
	if copy == nil {
		t.Fatalf("the routine did not arrive: %v", S["routines"])
	}
	if core.Str(core.Sub(copy, "_by"), "name") != "Marco" {
		t.Errorf("_by %v", copy["_by"])
	}
	ori := core.Sub(copy, "origin")
	if core.Str(ori, "kind") != "trainer" || core.Str(ori, "sourceId") != "m1" {
		t.Errorf("origin %v", ori)
	}
	if _, has := copy["photo"]; has {
		t.Error("the routine's media travelled with it")
	}
	week := core.Sub(S, "week")
	ids := core.List(week, "1")
	if len(ids) != 1 || core.Text(ids[0]) != core.Str(copy, "id") {
		t.Errorf("week %v", week)
	}
	var custom core.Obj
	for _, c := range core.Records(S["customEx"]) {
		if core.Str(c, "id") == "c_landmine" {
			custom = c
		}
	}
	if custom == nil || core.Str(custom, "name") != "Landmine press" {
		t.Fatalf("the custom exercise %v", S["customEx"])
	}
	if _, has := custom["photo"]; has {
		t.Error("a custom exercise's picture travelled")
	}
	if _, has := custom["video"]; has {
		t.Error("a custom exercise's video travelled")
	}
}

func TestCommentGoesToTheInboxAndRefusesTheUnknown(t *testing.T) {
	d := newDash(t, nil, nil)
	marco, lea := d.as("u_marco"), d.as("u_lea")
	r := marco.PostJSON("/api/trainer/comment", core.Obj{"memberId": "u_lea", "workoutId": "w1",
		"text": "Clean reps! 62.5 next week."})
	if r.Status != 200 {
		t.Fatalf("comment got %d %s", r.Status, r.Body)
	}
	if r := marco.PostJSON("/api/trainer/comment", core.Obj{"memberId": "u_lea",
		"workoutId": "nope", "text": "x"}); r.Status != 404 || !strings.Contains(r.Body, "no-workout") {
		t.Errorf("an unknown workout got %d %s", r.Status, r.Body)
	}
	if r := marco.PostJSON("/api/trainer/comment", core.Obj{"memberId": "u_lea",
		"workoutId": "w1", "text": "  "}); r.Status != 400 || !strings.Contains(r.Body, "empty") {
		t.Errorf("an empty comment got %d %s", r.Status, r.Body)
	}
	// Marco sees his own comment in the detail; Lea has it in her inbox.
	detail := decode(t, marco.Get("/api/trainer/member?id=u_lea&today="+daysAgo(0)).Body)
	found := false
	for _, c := range core.Records(detail["comments"]) {
		if core.Str(c, "workoutId") == "w1" && strings.Contains(core.Str(c, "text"), "Clean reps") {
			found = true
		}
	}
	if !found {
		t.Errorf("comments %v", detail["comments"])
	}
	inbox := decode(t, lea.Get("/api/sharing/inbox").Body)
	var item core.Obj
	for _, i := range core.Records(inbox["items"]) {
		if core.Str(i, "kind") == "comment" {
			item = i
		}
	}
	if item == nil {
		t.Fatalf("no comment in %v", inbox["items"])
	}
	// Dismissing a comment reads it.
	ans := decode(t, lea.PostJSON("/api/sharing/inbox/answer", core.Obj{"id": core.Str(item, "id")}).Body)
	if core.Str(ans, "status") != "read" {
		t.Errorf("answer %v", ans)
	}
	if r := lea.PostJSON("/api/sharing/inbox/seen", core.Obj{}); r.Status != 200 ||
		!strings.Contains(r.Body, `"ok":true`) {
		t.Errorf("seen got %d %s", r.Status, r.Body)
	}
}

func TestTheGymLeadSeesNamesOnlyAndHandsOutTheCode(t *testing.T) {
	d := newDash(t, nil, nil)
	lena := d.as("u_lena")
	r := lena.Get("/api/gym?id=gym1")
	if r.Status != 200 {
		t.Fatalf("gym got %d %s", r.Status, r.Body)
	}
	g := decode(t, r.Body)
	members := core.Records(g["members"])
	if len(members) != 1 || core.Str(core.Sub(members[0], "member"), "name") != "Lea" {
		t.Fatalf("members %v", g["members"])
	}
	if members[0]["sharesWithLead"] != true {
		t.Errorf("sharesWithLead %v", members[0])
	}
	trainers := core.Records(g["trainers"])
	if len(trainers) != 1 || core.Str(trainers[0], "name") != "Marco" || trainers[0]["members"] != float64(1) {
		t.Errorf("trainers %v", g["trainers"])
	}
	if g["iAmTrainer"] != false || core.Str(g, "leadMode") == "" {
		t.Errorf("gym %v", g)
	}
	// A lead's level is never more than view.
	levels := core.Sub(members[0], "levels")
	if core.Str(levels, "plans") != "view" {
		t.Errorf("lead plans %v", levels)
	}
	// ...and a lead cannot change anything.
	if r := lena.PostJSON("/api/trainer/ops", core.Obj{"memberId": "u_lea", "ops": core.Arr{
		core.Obj{"op": "week.set", "day": float64(2), "ids": core.Arr{"r1"}}}}); r.Status != 403 {
		t.Errorf("a lead's write got %d %s", r.Status, r.Body)
	}
	// A stranger to the gym learns nothing.
	if r := d.as("u_tim").Get("/api/gym?id=gym1"); r.Status != 404 {
		t.Errorf("a stranger's gym read got %d", r.Status)
	}

	// The lead hands out the gym's code; a trainer cannot.
	if r := d.as("u_marco").PostJSON("/api/gym/code", core.Obj{"gymId": "gym1"}); r.Status != 403 ||
		!strings.Contains(r.Body, "only the gym lead") {
		t.Errorf("a trainer's code got %d %s", r.Status, r.Body)
	}
	code := decode(t, lena.PostJSON("/api/gym/code", core.Obj{"gymId": "gym1"}).Body)
	if !strings.HasPrefix(core.Str(code, "code"), "GY-") {
		t.Errorf("code %v", code)
	}
	if !strings.Contains(core.Str(code, "link"), "/#/settings/trainer?code=") {
		t.Errorf("link %v", code["link"])
	}
}

func TestRemovingATrainerPausesThemAndOffersTheMemberToStayPrivate(t *testing.T) {
	d := newDash(t, nil, nil)
	lena, lea := d.as("u_lena"), d.as("u_lea")
	if r := lena.PostJSON("/api/gym/staff", core.Obj{"gymId": "gym1", "user": "u_marco", "on": false}); r.Status != 200 {
		t.Fatalf("removing the trainer got %d %s", r.Status, r.Body)
	}
	if r := d.as("u_marco").Get("/api/trainer/member?id=u_lea"); r.Status != 403 {
		t.Errorf("a removed trainer got %d %s", r.Status, r.Body)
	}
	inbox := decode(t, lea.Get("/api/sharing/inbox").Body)
	var offer core.Obj
	for _, i := range core.Records(inbox["items"]) {
		if core.Str(i, "kind") == "offer" {
			offer = i
		}
	}
	if offer == nil {
		t.Fatalf("no offer in %v", inbox["items"])
	}
	names := texts(core.List(offer, "names"))
	if len(names) != 2 || names[0] != "Marco" || names[1] != "FitBox" {
		t.Errorf("offer names %v", names)
	}
	// She keeps him: a private connection, working at once.
	ans := lea.PostJSON("/api/sharing/inbox/answer", core.Obj{"id": core.Str(offer, "id"),
		"accept": true, "consent": consent.CurrentConsent("trainer")})
	if ans.Status != 200 || !strings.Contains(ans.Body, `"status":"accepted"`) {
		t.Fatalf("accepting the offer got %d %s", ans.Status, ans.Body)
	}
	kept := decode(t, ans.Body)
	if kept["paused"] != nil {
		t.Errorf("the kept connection is paused: %v", kept["paused"])
	}
	list := core.Records(decode(t, d.as("u_marco").Get("/api/trainer/members").Body)["members"])
	if len(list) != 1 || list[0]["gym"] != nil {
		t.Errorf("after staying privately: %v", list)
	}

	// Adding him back brings the studio grant back too (it was paused, not ended).
	if r := lena.PostJSON("/api/gym/staff", core.Obj{"gymId": "gym1", "user": "u_marco", "on": true}); r.Status != 200 {
		t.Errorf("adding the trainer back got %d %s", r.Status, r.Body)
	}
	if r := d.as("u_marco").Get("/api/trainer/member?id=u_lea"); r.Status != 200 {
		t.Errorf("after coming back got %d %s", r.Status, r.Body)
	}
}

func TestAPhotoIsServedOnlyWhileItsCategoryIsShared(t *testing.T) {
	jpeg := []byte{0xff, 0xd8, 0xff, 0xe0, 'h', 'i', 0xff, 0xd9}
	sum := sha256.Sum256(jpeg)
	hash := hex.EncodeToString(sum[:])
	workoutHash := strings.Repeat("ab", 32)
	medium := func(h string) core.Obj {
		return core.Obj{"hash": h, "kind": "image", "mime": "image/jpeg", "size": 8,
			"width": 3, "height": 4, "at": 1}
	}
	d := newDash(t, nil, func(f *fixture) {
		lea := f.states["u_lea"]
		lea["dayPhotos"] = core.Obj{hash: core.Obj{"d": daysAgo(4), "m": medium(hash), "_ts": 1}}
		f.files["u_lea/"+hash+".jpg"] = jpeg
		f.files["u_lea/"+workoutHash+".jpg"] = jpeg
	})
	marco := d.as("u_marco")
	r := marco.Get("/api/trainer/member/photo?id=u_lea&hash=" + hash)
	if r.Status != 200 {
		t.Fatalf("photo got %d %s", r.Status, r.Body)
	}
	if r.Header.Get("Content-Type") != "image/jpeg" ||
		r.Header.Get("Cache-Control") != "private, no-store" ||
		!strings.Contains(r.Header.Get("Content-Security-Policy"), "sandbox") {
		t.Errorf("headers %v", r.Header)
	}
	if r.Body != string(jpeg) {
		t.Error("the bytes are not the file's")
	}
	// Her other media stay hers.
	if r := marco.Get("/api/trainer/member/photo?id=u_lea&hash=" + workoutHash); r.Status != 404 ||
		!strings.Contains(r.Body, "media-missing") {
		t.Errorf("a non-progress photo got %d %s", r.Status, r.Body)
	}
	if r := marco.Get("/api/trainer/member/photo?id=u_lea&hash=nope"); r.Status != 400 {
		t.Errorf("a bad hash got %d", r.Status)
	}
	if r := d.as("u_tim").Get("/api/trainer/member/photo?id=u_lea&hash=" + hash); r.Status != 404 {
		t.Errorf("a stranger got %d", r.Status)
	}

	// With photos off, the very next file is refused.
	noPhotos := newDash(t, nil, func(f *fixture) {
		core.Records(f.org["grants"])[0]["scopes"] = core.Obj{"metrics": "view", "workouts": "view"}
		lea := f.states["u_lea"]
		lea["dayPhotos"] = core.Obj{hash: core.Obj{"d": daysAgo(4), "m": medium(hash), "_ts": 1}}
		f.files["u_lea/"+hash+".jpg"] = jpeg
	})
	if r := noPhotos.as("u_marco").Get("/api/trainer/member/photo?id=u_lea&hash=" + hash); r.Status != 403 ||
		!strings.Contains(r.Body, `"level"`) {
		t.Errorf("photos off got %d %s", r.Status, r.Body)
	}
	if r := noPhotos.as("u_marco").Get("/api/trainer/member?id=u_lea"); func() bool {
		_, has := decode(t, r.Body)["photos"]
		return has
	}() {
		t.Error("the detail still has photos")
	}
}

func TestPreviewIsTheConnectionItself(t *testing.T) {
	d := newDash(t, nil, nil)
	lea := d.as("u_lea")
	r := lea.Get("/api/sharing/preview?grant=g1")
	if r.Status != 200 {
		t.Fatalf("preview got %d %s", r.Status, r.Body)
	}
	out := decode(t, r.Body)
	if core.Str(core.Sub(out, "member"), "name") != "Lea" {
		t.Errorf("member %v", out["member"])
	}
	// What she set herself, not the capped-to-view copy the projection is built from.
	levels := core.Sub(out, "levels")
	if core.Str(levels, "plans") != "apply" || core.Str(levels, "bodyweight") != "suggest" {
		t.Errorf("levels %v", levels)
	}
	shared := strings.Join(texts(core.List(out, "shared")), ",")
	if !strings.Contains(shared, "workouts") {
		t.Errorf("shared %q", shared)
	}
	if r := d.as("u_tim").Get("/api/sharing/preview?grant=g1"); r.Status != 404 {
		t.Errorf("someone else's preview got %d", r.Status)
	}
}

func TestATrainerWhoLeftTheGymIsPaused(t *testing.T) {
	d := newDash(t, nil, func(f *fixture) {
		core.Records(f.org["staff"])[1]["until"] = float64(1)
	})
	// The grant is paused, not ended: he was connected, so the detail answers 403, not "who?".
	if r := d.as("u_marco").Get("/api/trainer/member?id=u_lea"); r.Status != 403 {
		t.Errorf("a paused trainer got %d %s", r.Status, r.Body)
	}
	rows := core.Records(decode(t, d.as("u_marco").Get("/api/trainer/members").Body)["members"])
	if len(rows) != 1 || rows[0]["paused"] != "left-gym" {
		t.Errorf("paused rows %v", rows)
	}
}
