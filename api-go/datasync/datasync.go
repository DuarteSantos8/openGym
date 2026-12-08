// Package datasync is the sync half of api/server.js: every device's workout history reaches the
// server through these routes, so the answers (status, ok/ts/rev/wid, a 409 with the current
// document) are the ones server.js gives, and a mistake here loses workouts.
//
//	GET /api/data          the stored document as a client gets it, and its revision
//	GET /api/data/rev      just the revision and the write id
//	GET /api/nudge-check   whether a day was trained or is excused elsewhere
//	PUT /api/data          the write every device syncs with (conditional, stamped)
//
// Commit is the tail of PUT /api/data and of a scoped token's PUT /api/token/data. WriteAs is a
// server-side write into a member's document (trainer ops).
package datasync

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"math"
	"os"
	"strconv"
	"time"

	"app/checkin"
	"app/core"
	"app/syncstamps"
	"app/wrapped"
)

// WIDKeep is how many earlier write ids a document keeps (`_wids`, see PUT /api/data): a device
// that last synced more writes ago than this merges on its next pull instead of taking the
// server's copy.
const WIDKeep = 50

// PullNoteMs is how often a profile's last pull is written to db.json: every foreground return
// pulls, so at most once per ten minutes.
const PullNoteMs = 10 * 60 * 1000

// NotePull records when a profile last fetched its document (GET /api/data). The document's own
// `_ts` moves only on a push, so a device that only ever read showed "last sync never" in the
// admin dashboard (QA 1.3.9). Kept on the user record, written at most every PullNoteMs.
func NotePull(user core.Obj, now float64) {
	if lp := core.Num(user, "lastPull"); lp != 0 && now-lp < PullNoteMs {
		return
	}
	user["lastPull"] = now
	if err := core.SaveDB(); err != nil {
		core.LogError("db save failed", err)
	}
}

// LastSyncOf is the later of the last push and the last pull, or nil.
func LastSyncOf(u, S core.Obj) any {
	if m := math.Max(core.Num(S, "_ts"), core.Num(u, "lastPull")); m != 0 {
		return m
	}
	return nil
}

// revOf is S?._rev || 0.
func revOf(S core.Obj) any {
	if v := S["_rev"]; core.Truthy(v) {
		return v
	}
	return float64(0)
}

// tsOf is state._ts || null.
func tsOf(state core.Obj) any {
	if v := state["_ts"]; core.Truthy(v) {
		return v
	}
	return nil
}

func isArr(v any) bool { _, ok := v.(core.Arr); return ok }

// widsOf is the document's ancestry for the next write: its `_wids` and its `_wid`, only strings,
// at most WIDKeep.
func widsOf(cur core.Obj) core.Arr {
	all := core.Arr{}
	if cur != nil {
		if a, ok := cur["_wids"].(core.Arr); ok {
			all = append(all, a...)
		}
		if w, ok := cur["_wid"].(string); ok && w != "" {
			all = append(all, w)
		}
	}
	kept := make(core.Arr, 0, len(all))
	for _, x := range all {
		if _, ok := x.(string); ok {
			kept = append(kept, x)
		}
	}
	if len(kept) > WIDKeep {
		kept = kept[len(kept)-WIDKeep:]
	}
	return kept
}

// newWid is crypto.randomBytes(8).toString('hex').
func newWid() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// records is every entry of a stored list a reader can dereference (server.js `records`).
func records(v any) core.Arr {
	out := core.Arr{}
	if a, ok := v.(core.Arr); ok {
		for _, x := range a {
			if _, ok := x.(core.Obj); ok {
				out = append(out, x)
			}
		}
	}
	return out
}

// CommitOptions are commitState's arguments: overRead is true when the writer sent the revision it
// read and it is the current one; stamped is true for a writer that stamps its own changes.
type CommitOptions struct {
	OverRead bool
	Stamped  bool
}

// Result is commitState's answer: the status and body of the route's response.
type Result struct {
	Status int
	Body   core.Obj
}

// Commit is the write every route that replaces a profile's document ends in: PUT /api/data, and a
// scoped token's PUT /api/token/data. cur is the stored document, state the one to store (mutated).
func Commit(uid string, cur, state core.Obj, o CommitOptions) (Result, error) {
	curRev := core.Num(cur, "_rev")
	// The workout running on the device is never stored, but its start is news to a webhook that
	// asked for workout.started (#1152): kept aside for the integrations below.
	var running core.Obj
	if a, ok := state["active"].(core.Obj); ok {
		running = a
	}
	delete(state, "active") // in-progress workouts stay device-local
	// "Reset everything" stamps the profile (`resetAt`, with `resetIds`: what it wiped). The stamp
	// only moves forward: a write without it, or with an older one, keeps the stored stamp, so the
	// devices that saw the reset do not take a restored copy for one from before it and wipe it
	// again on their next merge (frontend/src/lib/sync-merge.js).
	storedReset := core.Num(cur, "resetAt")
	if storedReset > core.Num(state, "resetAt") {
		state["resetAt"] = cur["resetAt"]
		if ids := cur["resetIds"]; core.Truthy(ids) && (core.IsRecord(ids) || isArr(ids)) {
			state["resetIds"] = ids
		} else {
			delete(state, "resetIds")
		}
	}
	// The records of removals and edits only grow, and what a writer that does not stamp its own
	// changes (an older app, an API script) changed is stamped here (sync-stamps.js).
	report := syncstamps.Report{}
	if _, err := syncstamps.StampPut(cur, state, syncstamps.Options{OverRead: o.OverRead, Stamped: o.Stamped, Report: &report}); err != nil {
		if errors.Is(err, syncstamps.ErrTooDeep) {
			return Result{400, core.Obj{"error": "invalid state"}}, nil
		}
		return Result{}, err
	}
	state["_rev"] = curRev + 1 // server-owned; whatever the client sent is ignored
	// When the server put back something the writer left out or set back, the document stored is
	// not the one it sent: it goes in one revision further, so that writer's next revision check
	// finds it moved and reads it, and its next push over the one it was told is a conflict.
	if report.Changed {
		state["_rev"] = curRev + 2
	}
	state["_wids"] = widsOf(cur)
	state["_wid"] = newWid()
	text, err := core.Marshal(state)
	if err != nil {
		// JSON.stringify recurses and runs out of stack on a document nested some thousands deep:
		// no client builds one, so it is a bad request, not a server error.
		return Result{400, core.Obj{"error": "invalid state"}}, nil
	}
	if err := core.AtomicWrite(core.StateFile(uid), text, 0); err != nil {
		return Result{}, err
	}
	// The stat cache cannot see this write on its own (mtime granularity, same-size revisions), so
	// the writer evicts: GET /api/data/rev must answer the revision this write returned.
	core.EvictState(uid)
	// Bookkeeping only: the state is already saved, so nothing here may turn a successful write
	// into an error (media's grace clock, the integrations' outbox).
	core.RunStateWriteHooks(uid, cur, state, running)
	return Result{200, core.Obj{"ok": true, "ts": tsOf(state), "rev": curRev + 1, "wid": state["_wid"]}}, nil
}

// WriteAsOptions are writeStateAs's options. SkipIf true leaves the file alone.
type WriteAsOptions struct {
	SkipIf func(result any) bool
}

// WriteAs is a write the server makes into a profile on someone's behalf: a trainer's change, a
// suggestion the member took, the member's Undo of a trainer change (trainers/ops.js). fn changes
// a copy of the stored document and stamps what it changed at t (a time later than every stamp in
// it, so the change wins the member's devices' merge like one from a second device).
func WriteAs(uid string, fn func(next core.Obj, t float64) any, o WriteAsOptions) (any, error) {
	cur, err := core.ReadStateStrict(uid)
	if errors.Is(err, core.ErrUnreadable) {
		return nil, &core.APIError{Status: 503, Body: core.Obj{
			"error": "that profile cannot be read right now", "code": "state-unreadable"}}
	}
	if err != nil {
		return nil, err
	}
	if cur == nil {
		return nil, &core.APIError{Status: 409, Body: core.Obj{
			"error": "they have not synced this profile with the server yet", "code": "not-synced"}}
	}
	next := core.Clone(cur)
	t := math.Max(core.NowMs(), syncstamps.HighestStamp(cur)+1)
	result := fn(next, t)
	if o.SkipIf != nil && o.SkipIf(result) {
		return result, nil
	}
	if _, err := syncstamps.StampPut(cur, next, syncstamps.Options{Stamped: true, Now: t}); err != nil {
		return nil, err
	}
	next["_rev"] = core.Num(cur, "_rev") + 1
	next["_ts"] = t
	next["_wids"] = widsOf(cur)
	next["_wid"] = newWid()
	delete(next, "active")
	text, err := core.Marshal(next)
	if err != nil {
		return nil, err
	}
	if err := core.AtomicWrite(core.StateFile(uid), text, 0); err != nil {
		return nil, err
	}
	core.EvictState(uid)
	core.RunStateWriteHooks(uid, cur, next, nil)
	return result, nil
}

// summary is stateSummaries's entry: the stat key plus the few bytes the ticks need.
type summary struct {
	mtime time.Time
	size  int64
	sum   core.Obj
}

var summaries = map[string]*summary{}

// StateSummary is what the reminder ticks need before reading a whole state: the reminder
// settings, whether the Coach was agreed to, and the December push's facts, kept per user against
// the state file's mtime and size. A summary is a few bytes, so there is one for every user, and a
// full read happens only when the file changed. The returned object is the cached one: a tick that
// sets its `settled`/`chkSettled` keeps that for this file.
func StateSummary(uid string) core.Obj {
	st, err := os.Stat(core.StateFile(uid))
	if err != nil {
		delete(summaries, uid)
		return nil
	}
	if had := summaries[uid]; had != nil && had.mtime.Equal(st.ModTime()) && had.size == st.Size() {
		return had.sum
	}
	S := core.ReadStateCached(uid)
	r := core.Sub(S, "reminder")
	rem := core.Obj{"on": false}
	if r != nil {
		rem = core.Obj{"on": core.Bool(r, "on"), "nudge": core.Bool(r, "nudge")}
		for _, k := range []string{"tz", "time"} {
			if v, ok := r[k]; ok && v != nil {
				rem[k] = v
			}
		}
	}
	c := checkin.ReminderOf(S)
	chk := core.Obj{"on": core.Bool(c, "on") && len(core.Sub(c, "items")) > 0, "time": c["time"]}
	if tz := c["tz"]; core.Truthy(tz) {
		chk["tz"] = tz
	} else if r != nil {
		if v, ok := r["tz"]; ok && v != nil {
			chk["tz"] = v
		}
	}
	sum := core.Obj{
		"mtimeMs":    float64(st.ModTime().UnixNano()) / 1e6,
		"size":       float64(st.Size()),
		"rem":        rem,
		"consent":    core.Truthy(core.Sub(core.Sub(S, "coach"), "consent")["agreedAt"]),
		"settled":    "", // a local date the reminder was found to owe nothing on, for this file
		"wrapped":    wrapped.WrappedSummary(S),
		"chk":        chk,
		"chkSettled": "", // a local date the check-in reminder was found to owe nothing on
	}
	summaries[uid] = &summary{st.ModTime(), st.Size(), sum}
	return sum
}

// validDate is the route's `/^\d{4}-\d{2}-\d{2}$/` and `!Number.isNaN(Date.parse(d+'T00:00:00Z'))`:
// V8 accepts a day past the month's end (Feb 30 is March 2) but not a month outside 1-12.
func validDate(s string) bool {
	if len(s) != 10 || s[4] != '-' || s[7] != '-' {
		return false
	}
	for i := 0; i < len(s); i++ {
		if i == 4 || i == 7 {
			continue
		}
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	m, _ := strconv.Atoi(s[5:7])
	d, _ := strconv.Atoi(s[8:10])
	return m >= 1 && m <= 12 && d >= 1 && d <= 31
}
