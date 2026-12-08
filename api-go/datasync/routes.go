package datasync

import (
	"errors"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/nudge"
)

// Routes registers the sync routes: GET /api/data, GET /api/data/rev, GET /api/nudge-check and
// PUT /api/data.
func Routes(route *routing.Router) {
	core.Handle(route, "GET /api/data", getData)
	core.Handle(route, "GET /api/data/rev", getRev)
	core.Handle(route, "GET /api/nudge-check", nudgeCheck)
	core.Handle(route, "PUT /api/data", putData)
}

func getData(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	state, err := core.ReadStateStrict(core.Str(user, "id"))
	if errors.Is(err, core.ErrUnreadable) {
		// A file that cannot be read is a 503, not an empty profile a device would adopt.
		core.LogError("state file unreadable for "+core.Str(user, "id"), err)
		return core.Err(503, "state unreadable")
	}
	if err != nil {
		return core.Fail(err)
	}
	NotePull(user, core.NowMs())
	return core.JSON(200, core.Obj{"state": core.ForClient(state), "rev": revOf(state)})
}

// getRev is just the revision: the client asks this every half minute while it is open and on
// every return to the foreground, and fetches the document only when the number moved. It reads
// through the stat cache, so a megabytes-long document is parsed only when it changed.
func getRev(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	doc := core.ReadStateCached(core.Str(user, "id"))
	body := core.Obj{"rev": revOf(doc)}
	if w := doc["_wid"]; core.Truthy(w) {
		body["wid"] = w
	}
	return core.JSON(200, body)
}

// nudgeCheck is the phone app's background check before a missed-day nudge or a workout-day
// reminder it scheduled on itself: whether the day was trained or excused somewhere else since
// the phone last synced, a few bytes instead of a megabytes-long document.
func nudgeCheck(r *web.Request) *web.Response {
	user, res := core.RequireUser(r)
	if res != nil {
		return res
	}
	date := r.URL.Query().Get("date")
	if !validDate(date) {
		return core.JSON(400, core.Obj{"error": "date must be YYYY-MM-DD", "code": "date-invalid"})
	}
	doc := core.ReadStateCached(core.Str(user, "id"))
	if doc == nil {
		doc = core.Obj{}
	}
	done := false
	for _, w := range core.List(doc, "workouts") {
		if o, ok := w.(core.Obj); ok && core.Str(o, "d") == date {
			done = true
			break
		}
	}
	if !done {
		done = nudge.ExcusedOn(doc, date)
	}
	nudged := false
	func() {
		defer func() {
			if recover() != nil {
				nudged = true // unreadable: keep what the phone planned
			}
		}()
		nudged = !done && nudge.NudgeFor(doc, date) != ""
	}()
	return core.JSON(200, core.Obj{"date": date, "done": done, "nudge": nudged, "rev": revOf(doc)})
}

func putData(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, true)
	if err != nil {
		return core.Fail(err)
	}
	// The upload awaited: the account may have been deleted meanwhile (removeAccount), and a write
	// now would put its whole history back on disk with no profile left to remove it.
	if u := core.ReadSession(r); u == nil || core.Str(u, "id") != core.Str(user, "id") {
		return core.Err(401, "not signed in")
	}
	sv, ok := body["state"]
	if !ok || !core.Truthy(sv) {
		return core.Err(400, "state required")
	}
	st, isObj := sv.(core.Obj)
	if !isObj && !isArr(sv) {
		return core.Err(400, "state required") // a string, a number, a boolean
	}
	if isArr(sv) {
		// `_rev` cannot live on an array, so the file would read back as rev 0 while the response
		// claimed the next revision.
		return core.Err(400, "invalid state")
	}
	// An object with nothing of the profile in it empties the document with the counter intact:
	// `{}` and `{"_rev":5}` are the same push and get the same refusal. `_rev` and `_ts` are this
	// route's own bookkeeping and do not count towards "something of the profile".
	empty := true
	for k := range st {
		if k != "_rev" && k != "_ts" {
			empty = false
			break
		}
	}
	if empty {
		return core.Err(400, "state required")
	}
	// The reminder tick and the admin routes iterate these two on the server's side, so a truthy
	// non-array would throw there on every pass for as long as it sat on disk.
	for _, k := range []string{"workouts", "routines"} {
		if v, ok := st[k]; ok && v != nil && !isArr(v) {
			return core.Err(400, "invalid state")
		}
	}
	// The same readers walk every entry (`w.d`, `w.name`). Dropped, not refused: such an entry
	// carries nothing worth keeping, whereas a 400 would strand a client whose own copy is already
	// malformed — it keeps re-sending the same document and never syncs again.
	for _, k := range []string{"workouts", "routines"} {
		if isArr(st[k]) {
			st[k] = records(st[k])
		}
	}
	uid := core.Str(user, "id")
	cur, err := core.ReadStateStrict(uid)
	if errors.Is(err, core.ErrUnreadable) {
		core.LogError("state file unreadable for "+uid, err)
		return core.Err(503, "state unreadable")
	}
	if err != nil {
		return core.Fail(err)
	}
	curRev := core.Num(cur, "_rev")
	// Conditional write: a `baseRev` that is not the current revision means this client read an
	// older document, and the copy it is about to push would drop another device's write. No
	// `baseRev` (a client from before revisions, a backup import) overwrites, as before.
	baseRev, hasBase := body["baseRev"]
	hasBase = hasBase && baseRev != nil
	conflict := false
	if hasBase {
		if n, ok := baseRev.(float64); !ok || n != curRev {
			conflict = true
		}
		// `_rev` is a counter, so after the data directory went back in time the same number names
		// a different document. A client quoting the write id it last saw is refused when the
		// stored document is not that one, whatever the numbers say.
		if bw, ok := body["baseWid"].(string); ok {
			if cw := cur["_wid"]; core.Truthy(cw) {
				if s, ok := cw.(string); !ok || s != bw {
					conflict = true
				}
			}
		}
	}
	if conflict {
		return core.JSON(409, core.Obj{"error": "conflict", "rev": revOf(cur), "state": core.ForClient(cur)})
	}
	stamped, _ := body["stamped"].(bool)
	done, err := Commit(uid, cur, st, CommitOptions{OverRead: hasBase && baseRev == curRev, Stamped: stamped})
	if err != nil {
		return core.Fail(err)
	}
	return core.JSON(done.Status, done.Body)
}
