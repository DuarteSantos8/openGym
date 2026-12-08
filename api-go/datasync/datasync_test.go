/*
PUT /api/data and what surrounds it, ported from api/test/server-data-*.test.js,
server-db-unreadable.test.js, server-state-cache-bounds.test.js,
server-state-read-cost.test.js, server-nudge-check.test.js, server-bad-input.test.js and
sync-stamps.test.js's HTTP cases. Sessions come from core.MakeSession, because the routes that
would sign a browser in belong to another unit.
*/
package datasync_test

import (
	"bytes"
	"compress/gzip"
	"errors"
	"net/http/httptest"
	"os"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/core"
	"app/datasync"
	"app/syncstamps"
	"app/tests"
)

type harness struct {
	app *laraveltest.Client // no session
	as  map[string]*laraveltest.Client
}

// newHarness builds the app with only datasync's routes and a client signed in as each uid.
func newHarness(t *testing.T, env map[string]string, uids ...string) *harness {
	t.Helper()
	app := tests.NewWith(t, env, datasync.Routes)
	h := &harness{app: app, as: map[string]*laraveltest.Client{}}
	for _, uid := range uids {
		core.Append("users", core.Obj{"id": uid, "name": uid, "created": core.ISO(core.NowMs())})
		h.as[uid] = app.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
	}
	if err := core.SaveDB(); err != nil {
		t.Fatal(err)
	}
	return h
}

func call(t *testing.T, res *webtest.Response, status int) map[string]any {
	t.Helper()
	if res.Status != status {
		t.Fatalf("status %d, want %d: %s", res.Status, status, res.Body)
	}
	return res.JSON[map[string]any]()
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: got %#v, want %#v", what, got, want)
	}
}

func disk(t *testing.T, uid string) core.Obj {
	t.Helper()
	S, err := core.ReadStateStrict(uid)
	if err != nil || S == nil {
		t.Fatalf("state of %s: %v %v", uid, S, err)
	}
	return S
}

func ids(v any) []any {
	out := []any{}
	for _, x := range core.Records(v) {
		out = append(out, x["id"])
	}
	return out
}

func widRe(s string) bool { return regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(s) }

func TestDataRevisionsAndConditionalWrites(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) *webtest.Response { return c.PutJSON("/api/data", b) }

	// nothing synced yet
	is(t, "no state", call(t, c.Get("/api/data"), 200), map[string]any{"state": nil, "rev": float64(0)})

	// first write against rev 0
	b := call(t, put(core.Obj{"state": core.Obj{"_ts": 100, "workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-09-01"}}, "routines": core.Arr{}, "active": core.Obj{"id": "running"}}, "baseRev": 0}), 200)
	is(t, "ok", b["ok"], true)
	is(t, "rev", b["rev"], float64(1))
	is(t, "ts", b["ts"], float64(100))
	is(t, "disk rev", disk(t, "u1")["_rev"], float64(1))
	if _, ok := disk(t, "u1")["active"]; ok {
		t.Fatal("active is stripped")
	}

	b = call(t, c.Get("/api/data"), 200)
	is(t, "rev", b["rev"], float64(1))
	is(t, "state rev", b["state"].(map[string]any)["_rev"], float64(1))
	is(t, "workouts", ids(b["state"].(map[string]any)["workouts"]), []any{"w1"})

	// the same baseRev again is a conflict, and the current document comes back with it
	b = call(t, put(core.Obj{"state": core.Obj{"_ts": 200, "workouts": core.Arr{}, "routines": core.Arr{}}, "baseRev": 0}), 409)
	is(t, "conflict", b["error"], "conflict")
	is(t, "conflict rev", b["rev"], float64(1))
	is(t, "conflict workouts", ids(b["state"].(map[string]any)["workouts"]), []any{"w1"})
	is(t, "a refused write changes nothing", ids(disk(t, "u1")["workouts"]), []any{"w1"})

	// a client from before revisions sends no baseRev and overwrites, as it always did
	b = call(t, put(core.Obj{"state": core.Obj{"_ts": 300, "workouts": core.Arr{core.Obj{"id": "w2", "d": "2026-09-02"}}, "routines": core.Arr{}}}), 200)
	is(t, "rev", b["rev"], float64(2))
	is(t, "overwrite", ids(disk(t, "u1")["workouts"]), []any{"w2"})

	// a matching baseRev goes through; a client-supplied _rev is ignored
	b = call(t, put(core.Obj{"state": core.Obj{"_ts": 400, "_rev": 99, "workouts": core.Arr{core.Obj{"id": "w3", "d": "2026-09-03"}}, "routines": core.Arr{}}, "baseRev": 2}), 200)
	is(t, "rev", b["rev"], float64(3))
	is(t, "server-owned rev", disk(t, "u1")["_rev"], float64(3))

	// an explicit null is "no baseRev", not "rev null"
	b = call(t, put(core.Obj{"state": core.Obj{"_ts": 500, "workouts": core.Arr{}, "routines": core.Arr{}}, "baseRev": nil}), 200)
	is(t, "null baseRev", b["rev"], float64(4))

	// a baseRev that is a string never matches (no coercion)
	call(t, put(core.Obj{"state": core.Obj{"_ts": 600, "workouts": core.Arr{}, "routines": core.Arr{}}, "baseRev": "4"}), 409)

	// the shape check still comes first
	b = call(t, put(core.Obj{"state": core.Obj{"workouts": "nope"}, "baseRev": 4}), 400)
	is(t, "shape error", b["error"], "invalid state")
	is(t, "still rev 4", disk(t, "u1")["_rev"], float64(4))
}

func TestPutDataRefusesAnEmptyObject(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) *webtest.Response { return c.PutJSON("/api/data", b) }
	rev := func() float64 {
		return call(t, c.Get("/api/data/rev"), 200)["rev"].(float64)
	}

	call(t, put(core.Obj{"state": core.Obj{"_ts": 100, "workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-09-01"}}, "routines": core.Arr{}}}), 200)
	is(t, "rev", rev(), float64(1))

	// `_rev` and `_ts` are this route's own bookkeeping, so a document carrying nothing but those
	// is the same empty push wearing a hat.
	for _, st := range []core.Obj{{}, {"_rev": 5}, {"_ts": core.NowMs()}, {"_rev": 5, "_ts": core.NowMs()}} {
		b := call(t, put(core.Obj{"state": st, "baseRev": 1}), 400)
		is(t, "state required", b["error"], "state required")
	}
	is(t, "nothing was written", rev(), float64(1))
	is(t, "the profile is still there", ids(disk(t, "u1")["workouts"]), []any{"w1"})

	// a document that carries one real key alongside them is a profile, and goes through
	call(t, put(core.Obj{"state": core.Obj{"_rev": 99, "_ts": 1, "routines": core.Arr{}}, "baseRev": 1, "stamped": true}), 200)
	is(t, "rev", rev(), float64(2))
}

func TestRevEndpoint(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	call(t, h.app.Get("/api/data/rev"), 401)
	is(t, "rev 0", call(t, c.Get("/api/data/rev"), 200), map[string]any{"rev": float64(0)})
	call(t, c.PutJSON("/api/data", core.Obj{"state": core.Obj{"workouts": core.Arr{}, "routines": core.Arr{}}, "baseRev": 0}), 200)
	b := call(t, c.Get("/api/data/rev"), 200)
	is(t, "rev", b["rev"], float64(1))
	wid, _ := b["wid"].(string)
	if !widRe(wid) {
		t.Fatalf("wid %q is not 16 hex chars", wid)
	}
}

func TestWriteIDsAndTheirAncestry(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) map[string]any { return call(t, c.PutJSON("/api/data", b), 200) }

	a := put(core.Obj{"state": core.Obj{"_ts": 1, "workouts": core.Arr{}, "routines": core.Arr{}}, "baseRev": 0})
	backup, err := os.ReadFile(core.StateFile("u1")) // the nightly backup, at rev 1
	if err != nil {
		t.Fatal(err)
	}
	b := put(core.Obj{"state": core.Obj{"_ts": 2, "workouts": core.Arr{core.Obj{"id": "LegDay", "d": "2026-10-01"}}, "routines": core.Arr{}}, "baseRev": 1, "baseWid": a["wid"]})
	if b["wid"] == a["wid"] {
		t.Fatal("every write gets a new write id")
	}
	is(t, "ancestry", disk(t, "u1")["_wids"], core.Arr{a["wid"]})

	// restored, and another device writes rev 2 again
	if err := os.WriteFile(core.StateFile("u1"), backup, 0o600); err != nil {
		t.Fatal(err)
	}
	other := put(core.Obj{"state": core.Obj{"_ts": 3, "workouts": core.Arr{core.Obj{"id": "B", "d": "2026-10-02"}}, "routines": core.Arr{}}, "baseRev": 1, "baseWid": a["wid"]})
	is(t, "rev", other["rev"], float64(2))

	// the first device, at "rev 2" of the lost document, is refused with the current one
	stale := call(t, c.PutJSON("/api/data", core.Obj{"state": core.Obj{"_ts": 4, "workouts": core.Arr{}, "routines": core.Arr{}}, "baseRev": 2, "baseWid": b["wid"]}), 409)
	is(t, "stale refused", ids(stale["state"].(map[string]any)["workouts"]), []any{"B"})

	// its rev check sees the other write id
	is(t, "rev and wid", call(t, c.Get("/api/data/rev"), 200), map[string]any{"rev": float64(2), "wid": other["wid"]})
}

func TestResetStampOnlyMovesForward(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) *webtest.Response { return c.PutJSON("/api/data", b) }
	resetIDs := core.Obj{"workouts": core.Arr{"w-old"}}

	call(t, put(core.Obj{"state": core.Obj{"_ts": 100, "workouts": core.Arr{}, "routines": core.Arr{}, "resetAt": 5000, "resetIds": resetIDs}}), 200)
	is(t, "resetAt", disk(t, "u1")["resetAt"], float64(5000))

	// a backup restored over it, with no stamp: its workouts land, the stamp stays
	call(t, put(core.Obj{"state": core.Obj{"_ts": 50, "workouts": core.Arr{core.Obj{"id": "w-old", "d": "2026-01-01"}}, "routines": core.Arr{}}}), 200)
	is(t, "workouts", ids(disk(t, "u1")["workouts"]), []any{"w-old"})
	is(t, "resetAt kept", disk(t, "u1")["resetAt"], float64(5000))
	is(t, "resetIds kept", disk(t, "u1")["resetIds"], resetIDs)

	// an older stamp does not take it back either
	call(t, put(core.Obj{"state": core.Obj{"_ts": 60, "workouts": core.Arr{}, "routines": core.Arr{}, "resetAt": 10, "resetIds": core.Obj{"workouts": core.Arr{"x"}}}, "baseRev": 2}), 200)
	is(t, "resetAt", disk(t, "u1")["resetAt"], float64(5000))
	is(t, "resetIds", disk(t, "u1")["resetIds"], resetIDs)

	// a later reset moves it forward
	call(t, put(core.Obj{"state": core.Obj{"_ts": 70, "workouts": core.Arr{}, "routines": core.Arr{}, "resetAt": 9000, "resetIds": core.Obj{"workouts": core.Arr{"w-new"}}}}), 200)
	is(t, "resetAt", disk(t, "u1")["resetAt"], float64(9000))
	is(t, "resetIds", disk(t, "u1")["resetIds"], core.Obj{"workouts": core.Arr{"w-new"}})
}

func TestResetStampIsNotInvented(t *testing.T) {
	h := newHarness(t, nil, "u1")
	call(t, h.as["u1"].PutJSON("/api/data", core.Obj{"state": core.Obj{"_ts": 1, "workouts": core.Arr{}, "routines": core.Arr{}}}), 200)
	S := disk(t, "u1")
	if _, ok := S["resetAt"]; ok {
		t.Fatal("a profile never reset gets no stamp")
	}
	if _, ok := S["resetIds"]; ok {
		t.Fatal("a profile never reset gets no resetIds")
	}
}

func gz(t *testing.T, v any) []byte {
	t.Helper()
	raw, err := core.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var b bytes.Buffer
	w := gzip.NewWriter(&b)
	if _, err := w.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func send(t *testing.T, c *laraveltest.Client, body []byte, contentType, encoding string) *webtest.Response {
	t.Helper()
	req := httptest.NewRequest("PUT", "/api/data", bytes.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if encoding != "" {
		req.Header.Set("Content-Encoding", encoding)
	}
	return c.Do(req)
}

func TestGzippedBodies(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	doc := func(rev int, wids []string) core.Obj {
		workouts := core.Arr{}
		for _, id := range wids {
			workouts = append(workouts, core.Obj{"id": id, "d": "2026-11-01"})
		}
		return core.Obj{"state": core.Obj{"_ts": 1, "workouts": workouts, "routines": core.Arr{}}, "baseRev": rev}
	}

	// an old client: a plain body syncs exactly as before
	b := call(t, c.PutJSON("/api/data", doc(0, []string{"w1"})), 200)
	is(t, "rev", b["rev"], float64(1))
	// `Content-Encoding: identity` is the same as no header at all.
	plain, err := core.Marshal(doc(1, []string{"w1", "w2"}))
	if err != nil {
		t.Fatal(err)
	}
	call(t, send(t, c, plain, "application/json", "identity"), 200)
	is(t, "workouts", ids(disk(t, "u1")["workouts"]), []any{"w1", "w2"})

	// a gzipped push lands, and the 409 merge path works the same gzipped
	call(t, send(t, c, gz(t, doc(2, []string{"w1", "w2", "w3"})), "application/json", "gzip"), 200)
	b = call(t, send(t, c, gz(t, doc(2, []string{"stale"})), "application/json", "gzip"), 409)
	is(t, "conflict rev", b["rev"], float64(3))
	is(t, "current", ids(b["state"].(map[string]any)["workouts"]), []any{"w1", "w2", "w3"})
	call(t, send(t, c, gz(t, doc(3, []string{"w1"})), "application/json", "gzip"), 200)
	is(t, "landed", ids(disk(t, "u1")["workouts"]), []any{"w1"})

	// cap exceeded: a gzip bomb that unzips past 5 MiB is a 413 and nothing is written
	bomb := gz(t, core.Obj{"state": core.Obj{"workouts": core.Arr{}, "routines": core.Arr{}, "pad": strings.Repeat("x", 6*1024*1024)}, "baseRev": 4})
	b = call(t, send(t, c, bomb, "application/json", "gzip"), 413)
	is(t, "too large", b["error"], "body too large")
	is(t, "nothing written", disk(t, "u1")["_rev"], float64(4))
	big := gz(t, core.Obj{"state": core.Obj{"workouts": core.Arr{}, "routines": core.Arr{}, "pad": strings.Repeat("y", 4*1024*1024)}, "baseRev": 4})
	call(t, send(t, c, big, "application/json", "gzip"), 200)

	// bad gzip: a body that says gzip and is not, or is cut short, is a 400
	before := disk(t, "u1")["_rev"]
	b = call(t, send(t, c, []byte(`{"state":{"workouts":[],"routines":[]}}`), "application/json", "gzip"), 400)
	is(t, "invalid gzip", b["error"], "invalid gzip")
	full := gz(t, doc(0, []string{"x"}))
	call(t, send(t, c, full[:20], "application/json", "gzip"), 400)
	// valid gzip around something that is not JSON is the ordinary JSON refusal
	b = call(t, send(t, c, gzRaw(t, "not json"), "application/json", "gzip"), 400)
	is(t, "invalid json", b["error"], "invalid json")
	// an encoding this server does not speak is refused, not parsed
	call(t, send(t, c, []byte(`{"state":{"workouts":[],"routines":[]}}`), "application/json", "br"), 415)
	is(t, "none of them was written", disk(t, "u1")["_rev"], before)

	// only for a session: an anonymous gzip is a 401, never unzipped
	call(t, send(t, h.app, gz(t, core.Obj{"cid": "nope"}), "application/json", "gzip"), 401)
}

func gzRaw(t *testing.T, s string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := gzip.NewWriter(&b)
	_, _ = w.Write([]byte(s))
	_ = w.Close()
	return b.Bytes()
}

func TestUnreadableStateIs503(t *testing.T) {
	h := newHarness(t, nil, "u1")
	raw := `{"_rev":7,"workouts":[{"id":"w1"`
	if err := os.WriteFile(core.StateFile("u1"), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	call(t, h.as["u1"].Get("/api/data"), 503)
	call(t, h.as["u1"].PutJSON("/api/data", core.Obj{"state": core.Obj{"workouts": core.Arr{}, "routines": core.Arr{}}}), 503)
	got, err := os.ReadFile(core.StateFile("u1"))
	if err != nil || string(got) != raw {
		t.Fatalf("the unreadable file was replaced: %q %v", got, err)
	}
}

func TestNudgeCheck(t *testing.T) {
	h := newHarness(t, nil, "u_ana", "u_bea")
	everyDay := core.Obj{"0": "push", "1": "push", "2": "push", "3": "push", "4": "push", "5": "push", "6": "push"}
	state := core.Obj{
		"_rev": 7, "unit": "kg", "routines": core.Arr{core.Obj{"id": "push", "name": "Push Day"}},
		"week": everyDay, "dayPlan": core.Obj{},
		"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-09-14", "routineId": "push", "start": 1,
			"name": "Secret session", "entries": core.Arr{core.Obj{"id": "bench", "sets": core.Arr{core.Obj{"w": 100, "r": 5}}}}}},
		"dayNotes": core.Obj{"2026-09-15": core.Obj{"tag": "sick", "_ts": 1}, "2026-09-16": core.Obj{"_ts": 2}},
		"reminder": core.Obj{"on": true, "nudge": true, "time": "08:00"},
	}
	raw, err := core.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(core.StateFile("u_ana"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	ask := func(uid, date string) *webtest.Response {
		return h.as[uid].Get("/api/nudge-check?date=" + date)
	}

	// needs a session: a paired phone's token or a cookie
	call(t, h.app.Get("/api/nudge-check?date=2026-09-14"), 401)
	call(t, h.app.WithToken("nonsense").Get("/api/nudge-check?date=2026-09-14"), 401)

	// a day trained or noted is done; a planned day with nothing is still nudged
	is(t, "a workout", call(t, ask("u_ana", "2026-09-14"), 200), map[string]any{"date": "2026-09-14", "done": true, "nudge": false, "rev": float64(7)})
	is(t, "a day note", call(t, ask("u_ana", "2026-09-15"), 200), map[string]any{"date": "2026-09-15", "done": true, "nudge": false, "rev": float64(7)})
	// a cleared note (only a stamp) excuses nothing
	is(t, "cleared note", call(t, ask("u_ana", "2026-09-16"), 200), map[string]any{"date": "2026-09-16", "done": false, "nudge": true, "rev": float64(7)})
	is(t, "a planned day", call(t, ask("u_ana", "2026-09-17"), 200), map[string]any{"date": "2026-09-17", "done": false, "nudge": true, "rev": float64(7)})

	// Bea has no state at all: nothing done, nothing planned, revision 0
	is(t, "no state", call(t, ask("u_bea", "2026-09-14"), 200), map[string]any{"date": "2026-09-14", "done": false, "nudge": false, "rev": float64(0)})

	// a date that is not one is refused
	for _, d := range []string{"", "today", "2026-9-14", "2026-13-45", "2026-09-14T00:00"} {
		b := call(t, h.as["u_ana"].Get("/api/nudge-check?date="+d), 400)
		is(t, "code", b["code"], "date-invalid")
	}
}

func TestBadJSONBodies(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	for _, body := range []string{"not json", "{bad", "null", `"str"`, "42", "[]"} {
		b := call(t, send(t, c, []byte(body), "application/json", ""), 400)
		is(t, "body "+body, b["error"], "invalid json")
	}
}

func TestPutDataDropsWhatIsNotAnEntry(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) map[string]any { return call(t, c.PutJSON("/api/data", b), 200) }

	put(core.Obj{"state": core.Obj{"_ts": 100, "workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-09-01"}}, "routines": core.Arr{}, "unit": "kg"}, "baseRev": 0})

	// an array passes `typeof === 'object'`; it is not a document
	b := call(t, c.PutJSON("/api/data", core.Obj{"state": core.Arr{}, "baseRev": 1}), 400)
	is(t, "array is invalid", b["error"], "invalid state")
	is(t, "disk rev", disk(t, "u1")["_rev"], float64(1))

	// null and other non-object entries are dropped, not refused
	b = put(core.Obj{"state": core.Obj{"workouts": core.Arr{nil, core.Obj{"id": "w2", "d": "2026-09-02"}, 7, "x", core.Arr{}, core.Obj{"id": "w3", "d": "2026-09-03"}}, "routines": core.Arr{nil, core.Obj{"id": "r1", "name": "A", "ex": core.Arr{}}}, "unit": "kg"}, "baseRev": 1})
	is(t, "rev", b["rev"], float64(2))
	is(t, "workouts", ids(disk(t, "u1")["workouts"]), []any{"w2", "w3"})
	is(t, "routines", ids(disk(t, "u1")["routines"]), []any{"r1"})

	// absent lists stay for a client that does not stamp its changes: a list it left out is one
	// it never knew, and the server put it back, one revision further than it was told.
	b = put(core.Obj{"state": core.Obj{"unit": "kg"}, "baseRev": 2})
	is(t, "kept", ids(disk(t, "u1")["workouts"]), []any{"w2", "w3"})
	is(t, "told rev", b["rev"], float64(3))
	is(t, "stored rev", disk(t, "u1")["_rev"], float64(4))
	call(t, c.PutJSON("/api/data", core.Obj{"state": core.Obj{"unit": "kg"}, "baseRev": 3, "stamped": true}), 409)
	call(t, c.PutJSON("/api/data", core.Obj{"state": core.Obj{"unit": "kg"}, "baseRev": 4, "stamped": true}), 200)
	if _, ok := disk(t, "u1")["workouts"]; ok {
		t.Fatal("a stamped writer's absent list is removed")
	}
}

func TestCommitRefusesADocumentNestedTooDeep(t *testing.T) {
	newHarness(t, nil, "u1")
	var v any = "leaf"
	for i := 0; i < 10002; i++ {
		v = core.Arr{v}
	}
	res, err := datasync.Commit("u1", nil, core.Obj{"workouts": core.Arr{}, "routines": core.Arr{}, "x": v}, datasync.CommitOptions{})
	if err != nil {
		t.Fatal(err)
	}
	is(t, "status", res.Status, 400)
	is(t, "body", res.Body, core.Obj{"error": "invalid state"})
}

func TestOldAppPushKeepsTheRecordsThroughTheRoute(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) *webtest.Response { return c.PutJSON("/api/data", b) }

	// the RC app pushes a delete it stamped itself
	call(t, put(core.Obj{"state": core.Obj{"_ts": 1, "workouts": core.Arr{core.Obj{"id": "w2", "d": "2026-10-02", "start": 3, "end": 4}},
		"routines": core.Arr{}, "deleted": core.Obj{"workouts": core.Obj{"w1": 1000}}}, "stamped": true}), 200)
	// an older app, which read rev 1, pushes its copy without the records and with w2 deleted
	call(t, put(core.Obj{"state": core.Obj{"_ts": 2, "workouts": core.Arr{}, "routines": core.Arr{}}, "baseRev": 1}), 200)
	S := disk(t, "u1")
	deleted := S["deleted"].(map[string]any)["workouts"].(map[string]any)
	is(t, "kept record", deleted["w1"], float64(1000))
	if n, _ := deleted["w2"].(float64); n <= 1000 {
		t.Fatalf("the older app's delete was not stamped: %v", deleted)
	}
}

func TestServerCorrectedDocumentIsOneRevisionFurther(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) map[string]any { return call(t, c.PutJSON("/api/data", b), 200) }
	rev := func() float64 { return call(t, c.Get("/api/data/rev"), 200)["rev"].(float64) }

	pyr := core.Obj{"id": "r1", "name": "P", "ex": core.Arr{core.Obj{"id": "sq", "sets": 4, "pyramid": core.Arr{12, 10, 8, 6}}}, "_ts": 5}
	b := put(core.Obj{"state": core.Obj{"_ts": 1, "workouts": core.Arr{}, "routines": core.Arr{pyr}}, "stamped": true})
	is(t, "rev", b["rev"], float64(1))
	// an older app saves the routine without the pyramid it does not know
	b = put(core.Obj{"state": core.Obj{"_ts": 2, "workouts": core.Arr{}, "routines": core.Arr{core.Obj{"id": "r1", "name": "P", "ex": core.Arr{core.Obj{"id": "sq", "sets": 4}}, "_ts": 6}}}, "baseRev": 1})
	is(t, "told rev", b["rev"], float64(2))
	is(t, "stored rev", rev(), float64(3))
	// the same old app with nothing to put back: one revision, as always
	b = put(core.Obj{"state": core.Obj{"_ts": 3, "workouts": core.Arr{}, "routines": core.Arr{core.Obj{"id": "r1", "name": "P2", "ex": core.Arr{core.Obj{"id": "sq", "sets": 4, "pyramid": core.Arr{12, 10, 8, 6}}}, "_ts": 7}}}, "baseRev": 3})
	is(t, "rev", b["rev"], float64(4))
	is(t, "stored rev", rev(), float64(4))
}

func TestTwoChangesOfOneSettingBothLand(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	put := func(b core.Obj) map[string]any { return call(t, c.PutJSON("/api/data", b), 200) }

	// an updated app wrote last: the copy carries a record of edits
	b := put(core.Obj{"state": core.Obj{"_ts": 1, "restSec": 100, "edited": core.Obj{"restSec": 1}, "workouts": core.Arr{}, "routines": core.Arr{}}, "stamped": true})
	old := call(t, c.Get("/api/data"), 200)["state"].(map[string]any)
	old["restSec"] = 120
	b = put(core.Obj{"state": old, "baseRev": b["rev"]})
	old["restSec"] = 150 // and changes it again, on the copy it has
	b = put(core.Obj{"state": old, "baseRev": b["rev"]})
	got := call(t, c.Get("/api/data"), 200)
	is(t, "second change", got["state"].(map[string]any)["restSec"], float64(150))
	is(t, "nothing set back", got["rev"], b["rev"])
	S := disk(t, "u1")
	if _, ok := S["_unstamped"]; !ok {
		t.Fatal("the note of the server's stamps is kept")
	}
	if n := len(S["_prior"].(map[string]any)["restSec"].(core.Arr)); n != 2 {
		t.Fatalf("_prior.restSec has %d entries, want 2", n)
	}
}

func TestWriteAs(t *testing.T) {
	newHarness(t, nil, "u1")

	// a profile with no document on the server yet is refused
	_, err := datasync.WriteAs("u1", func(next core.Obj, t float64) any { return "x" }, datasync.WriteAsOptions{})
	var apiErr *core.APIError
	if !errors.As(err, &apiErr) {
		t.Fatalf("want *core.APIError, got %v", err)
	}
	is(t, "status", apiErr.Status, 409)
	is(t, "body", apiErr.Body, core.Obj{"error": "they have not synced this profile with the server yet", "code": "not-synced"})

	// unreadable
	if err := os.WriteFile(core.StateFile("u1"), []byte("{oops"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err = datasync.WriteAs("u1", func(next core.Obj, t float64) any { return "x" }, datasync.WriteAsOptions{})
	if !errors.As(err, &apiErr) {
		t.Fatalf("want *core.APIError, got %v", err)
	}
	is(t, "status", apiErr.Status, 503)
	is(t, "body", apiErr.Body, core.Obj{"error": "that profile cannot be read right now", "code": "state-unreadable"})

	// a normal write: a copy is changed at t, one revision further, active never stored
	cur := core.Obj{"_ts": 100, "_rev": 3, "restSec": 90, "workouts": core.Arr{}, "routines": core.Arr{}, "active": core.Obj{"id": "r"}}
	raw, _ := core.Marshal(cur)
	if err := os.WriteFile(core.StateFile("u1"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	before := core.NowMs()
	var stampedAt float64
	result, err := datasync.WriteAs("u1", func(next core.Obj, t float64) any {
		stampedAt = t
		next["restSec"] = 120
		next["edited"] = core.Obj{"restSec": t}
		return "done"
	}, datasync.WriteAsOptions{})
	if err != nil {
		t.Fatal(err)
	}
	is(t, "result", result, "done")
	is(t, "t is after every stamp", stampedAt >= before, true)
	is(t, "no active", func() bool { _, ok := disk(t, "u1")["active"]; return ok }(), false)
	is(t, "rev", disk(t, "u1")["_rev"], float64(4))
	is(t, "ts", disk(t, "u1")["_ts"], stampedAt)
	is(t, "change", disk(t, "u1")["restSec"], float64(120))
	if !widRe(core.Str(disk(t, "u1"), "_wid")) {
		t.Fatal("a new write id")
	}
	is(t, "ancestry", disk(t, "u1")["_wids"], core.Arr{})

	// skipIf true leaves the file alone
	frozen, _ := os.ReadFile(core.StateFile("u1"))
	_, err = datasync.WriteAs("u1", func(next core.Obj, t float64) any { next["restSec"] = 1; return "skip" },
		datasync.WriteAsOptions{SkipIf: func(r any) bool { return r == "skip" }})
	if err != nil {
		t.Fatal(err)
	}
	again, _ := os.ReadFile(core.StateFile("u1"))
	if !bytes.Equal(frozen, again) {
		t.Fatal("skipIf left the file alone")
	}

	// a trainer change takes a time later than the document's newest stamp
	cur = core.Obj{"_ts": 100, "_rev": 1, "workouts": core.Arr{core.Obj{"_ts": core.NowMs() + 60000}}}
	raw, _ = core.Marshal(cur)
	if err := os.WriteFile(core.StateFile("u1"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	var t2 float64
	_, err = datasync.WriteAs("u1", func(next core.Obj, t float64) any { t2 = t; return nil }, datasync.WriteAsOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if t2 < syncstamps.HighestStamp(cur)+1 {
		t.Fatalf("t %v is not past the newest stamp", t2)
	}
}

func TestNotePullAndLastSyncOf(t *testing.T) {
	h := newHarness(t, nil, "u1")
	c := h.as["u1"]
	call(t, c.Get("/api/data"), 200)
	u := core.UserByID("u1")
	pulled := core.Num(u, "lastPull")
	if pulled == 0 {
		t.Fatal("a pull is noted on the user record")
	}
	// written at most every ten minutes per profile
	datasync.NotePull(u, pulled+1000)
	is(t, "not rewritten", core.Num(u, "lastPull"), pulled)
	datasync.NotePull(u, pulled+datasync.PullNoteMs)
	is(t, "rewritten later", core.Num(u, "lastPull"), pulled+datasync.PullNoteMs)

	is(t, "nothing yet", datasync.LastSyncOf(nil, nil), nil)
	is(t, "push", datasync.LastSyncOf(core.Obj{}, core.Obj{"_ts": float64(50)}), float64(50))
	is(t, "the later of the two", datasync.LastSyncOf(core.Obj{"lastPull": float64(80)}, core.Obj{"_ts": float64(50)}), float64(80))
}

func TestStateSummary(t *testing.T) {
	newHarness(t, nil, "u1")
	if datasync.StateSummary("u1") != nil {
		t.Fatal("no file, no summary")
	}

	S := core.Obj{
		"reminder": core.Obj{"on": true, "tz": "Europe/Lisbon", "time": "07:30", "nudge": true},
		"coach":    core.Obj{"consent": core.Obj{"agreedAt": "2026-01-01T00:00:00Z"}},
		"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-12-01"}},
		"checkinReminder": core.Obj{"on": true, "time": "09:00", "tz": "Europe/Lisbon",
			"items": core.Obj{"weight": core.Obj{"every": 7}}},
	}
	raw, _ := core.Marshal(S)
	if err := os.WriteFile(core.StateFile("u1"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	sum := datasync.StateSummary("u1")
	rem := sum["rem"].(core.Obj)
	is(t, "rem on", rem["on"], true)
	is(t, "tz", rem["tz"], "Europe/Lisbon")
	is(t, "time", rem["time"], "07:30")
	is(t, "nudge", rem["nudge"], true)
	is(t, "consent", sum["consent"], true)
	chk := sum["chk"].(core.Obj)
	is(t, "chk on", chk["on"], true)
	is(t, "chk time", chk["time"], "09:00")
	if sum["wrapped"] == nil {
		t.Fatal("the December push's facts")
	}

	// the cached summary is the one the ticks settle on
	sum["settled"] = "2026-12-07"
	is(t, "cached", datasync.StateSummary("u1")["settled"], "2026-12-07")

	// a changed file makes a new summary
	S["reminder"] = core.Obj{"on": false, "tz": "UTC", "time": "08:00", "nudge": false}
	raw, _ = core.Marshal(S)
	if err := os.WriteFile(core.StateFile("u1"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	sum = datasync.StateSummary("u1")
	is(t, "new summary", sum["chkSettled"], "")
	is(t, "rem off", sum["rem"].(core.Obj)["on"], false)

	// a document with no reminder is `{ on: false }`
	raw, _ = core.Marshal(core.Obj{"workouts": core.Arr{}})
	if err := os.WriteFile(core.StateFile("u1"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	is(t, "no reminder", datasync.StateSummary("u1")["rem"], core.Obj{"on": false})
}

// TestStateSummaryCheap is the point of the summary: a file is parsed once per mtime and size.
func TestStateSummaryUnchangedFileIsCached(t *testing.T) {
	newHarness(t, nil, "u1")
	raw, _ := core.Marshal(core.Obj{"reminder": core.Obj{"on": true, "time": "08:00"}})
	if err := os.WriteFile(core.StateFile("u1"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	first := datasync.StateSummary("u1")
	first["settled"] = "kept"
	if second := datasync.StateSummary("u1"); second["settled"] != "kept" {
		t.Fatal("an unchanged file is not read again")
	}
}
