// Floating coach week — the "what's next" rule for web-push reminders, ported from api/queue.js.
// Hand-copied (not imported) from frontend/src/lib/queue.js: the same rules on both sides.
// `S.queue` is written by a planner or by the frontend's rotation feature (marked by
// `rotationId`). Three rules live here:
//
// DONE RULE: a queue session counts as done once a finished workout on its routine exists,
// started at/after the queue was applied (`S.queue.since`) — or a "past workout" logged with an
// early clock but DATED inside the week (on or after `startsOn`) whose merged name ('A + B')
// names the routine under its current title. Only finished workouts (`S.workouts`) count. A
// queue with `strict: true` ("Start new pass") drops the dated name clause. `since` is a clock
// only while it is positive: 0 is no apply time at all. The name clause stops at today.
//
// NEXT RULE: once `startsOn` is reached, the day's session is the first not-done one in slot
// order — unless pins say otherwise.
//
// PINS: `S.dayPlan[iso] = <queue routine id>`. On its day the pinned session is the day's
// session, ahead of the floating order; on every other day from today on the floating rule skips
// it. A pin on a past day is stale, and a pin on a done session is fulfilled (`pinState` returns
// 'done') and reads as no override at all.
package queue

import (
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // Node carries the zone database; without this a scratch image reads every zone as UTC

	"app/core"
)

// Week is one state's queue, routines and zone worked out once, as queue.js's `derived` WeakMap
// caches it: the reminder tick asks about up to fifteen days of one state. A state with no
// readable queue still answers the weekday and override rules, so it is always non-nil.
type Week struct {
	state    core.Obj
	routines []core.Obj
	workouts []core.Obj
	tz       string
	known    map[string]bool
	q        *queueWeek
}

// queueWeek is queueOf's answer: the normalized sessions and what the DONE RULE reads.
type queueWeek struct {
	ids      []string
	startsOn string
	want     map[string]bool
	names    map[string]string
	since    float64
	strict   bool
}

// Derive reads S once. Each function below also derives its own; a caller asking about several
// days (nudge.go) derives once and asks the Week.
func Derive(S core.Obj) *Week {
	w := &Week{
		state:    S,
		routines: core.Records(S["routines"]),
		workouts: core.Records(S["workouts"]),
	}
	if r := core.Sub(S, "reminder"); r != nil {
		w.tz = core.Str(r, "tz")
	}
	w.known = make(map[string]bool, len(w.routines))
	for _, r := range w.routines {
		if id, ok := idOf(r["id"]); ok {
			w.known[id] = true
		}
	}
	w.q = deriveQueue(S, w.known, w.tz)
	if w.q != nil {
		// The session's name is that of the first routine with its id, as the DONE RULE reads it.
		w.q.names = make(map[string]string, len(w.q.ids))
		for _, r := range w.routines {
			if id, ok := idOf(r["id"]); ok && w.q.want[id] {
				if _, has := w.q.names[id]; !has {
					w.q.names[id] = core.Text(r["name"])
				}
			}
		}
	}
	return w
}

// deriveQueue is queueOf: a missing or malformed queue reads as none. A session whose routine was
// deleted is dropped from the week. A missing startsOn means active since the day of the apply
// (in the reminder's zone); one with no apply time either is none.
func deriveQueue(S core.Obj, known map[string]bool, tz string) *queueWeek {
	q := core.Sub(S, "queue")
	if q == nil {
		return nil
	}
	raw, ok := q["ids"].(core.Arr)
	if !ok {
		return nil
	}
	since := core.Num(q, "since")
	strict := core.Bool(q, "strict")
	if strict && !(since > 0) {
		return nil // a strict pass with no clock, as in the frontend
	}
	startsOn := ""
	if s, ok := q["startsOn"].(string); ok {
		startsOn = s
	} else if since > 0 {
		startsOn = dayIn(since, tz)
	}
	// First valid occurrence of each id, in slot order.
	ids := make([]string, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, v := range raw {
		id, ok := idOf(v)
		if !ok || seen[id] || !known[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 || startsOn == "" {
		return nil
	}
	want := make(map[string]bool, len(ids))
	for _, id := range ids {
		want[id] = true
	}
	return &queueWeek{ids: ids, startsOn: startsOn, want: want, since: since, strict: strict}
}

// EffectiveRoutineID is effectiveRoutineId: the routine for `iso` — the day's override or pin,
// else the queue's next session, else the weekday plan. `today` is the date the pin is judged as
// of (the user's date in the reminder's zone when empty).
func (w *Week) EffectiveRoutineID(iso, today string) string {
	if today == "" {
		today = dayIn(core.NowMs(), w.tz)
	}
	dayPlan := core.Sub(w.state, "dayPlan")
	ov, _ := idOf(dayPlan[iso])
	if ov == "rest" {
		return ""
	}
	switch pin := w.PinState(ov, today, iso); {
	case pin == "open":
		return ov
	case pin == "" && ov != "" && w.known[ov]:
		return ov
	}
	if next := w.Next(iso); next != "" {
		return next
	}
	wd := weekdayOf(iso)
	if wd < 0 {
		return ""
	}
	// The planner's weekday pointers stay hidden on a live queue day even when it has no session
	// for it (every remaining one pinned to another day): those sessions have their days.
	live := w.LiveOn(iso)
	list := weekList(core.Sub(w.state, "week"), wd)
	if len(list) == 0 {
		return ""
	}
	for _, id := range list {
		if !w.known[id] {
			continue
		}
		if live && w.q.want[id] {
			continue
		}
		return id
	}
	return ""
}

// PinState is pinState: what a per-date override pointing at `id` on the date `iso` means for the
// queue. "open" — the day trains the session; "done" — a fulfilled pin, read as no override; ""
// — not a queue session, so the plain override rules apply. A pin dated today or later on a done
// session is fulfilled only when that routine was trained in the pin's own calendar week, on or
// before its day.
func (w *Week) PinState(id, today, iso string) string {
	q := w.q
	if q == nil || id == "" || !q.want[id] {
		return ""
	}
	if today == "" {
		today = dayIn(core.NowMs(), w.tz)
	}
	if !w.doneIDs(today)[id] {
		return "open"
	}
	if iso == "" || iso < today {
		return "done"
	}
	from := weekStartOn(iso, w.weekStart())
	for _, x := range w.workouts {
		d := core.Text(x["d"])
		if d >= from && d <= iso && contains(routineIDsOf(x), id) {
			return "done"
		}
	}
	return "open"
}

// Next is queueNext: the session for `iso`, or "". The reminder tick only asks "what's next right
// now", so the DONE RULE reads up to `iso` itself.
func (w *Week) Next(iso string) string {
	q := w.q
	if q == nil || iso < q.startsOn {
		return ""
	}
	done := w.doneIDs(iso)
	remaining := make([]string, 0, len(q.ids))
	open := make(map[string]bool, len(q.ids))
	for _, id := range q.ids {
		if !done[id] {
			remaining = append(remaining, id)
			open[id] = true
		}
	}
	pinned := make(map[string]bool, len(remaining))
	here, hereID := false, ""
	for d, v := range core.Sub(w.state, "dayPlan") {
		id, ok := idOf(v)
		if !ok || d < iso || !open[id] {
			continue
		}
		if d == iso {
			here, hereID = true, id
		}
		pinned[id] = true
	}
	if here {
		return hereID
	}
	for _, id := range remaining {
		if !pinned[id] {
			return id
		}
	}
	return ""
}

// LiveOn is queueLiveOn: is `iso` a day the queue speaks for, with sessions still to do?
func (w *Week) LiveOn(iso string) bool {
	q := w.q
	if q == nil || iso < q.startsOn {
		return false
	}
	done := w.doneIDs(iso)
	for _, id := range q.ids {
		if !done[id] {
			return true
		}
	}
	return false
}

// doneIDs is the DONE RULE as of `today`, in one pass over the workouts, stopping once every
// session is done.
func (w *Week) doneIDs(today string) map[string]bool {
	q := w.q
	done := make(map[string]bool, len(q.want))
	for _, x := range w.workouts {
		if len(done) == len(q.want) {
			break
		}
		byClock := q.since > 0 && numOr(x["start"]) >= q.since
		byName := !q.strict && dateOf(x) >= q.startsOn && dateOf(x) <= today
		if !byClock && !byName {
			continue
		}
		for _, id := range routineIDsOf(x) {
			if !q.want[id] || done[id] {
				continue
			}
			if byClock || namesRoutine(x, q.names[id]) {
				done[id] = true
			}
		}
	}
	return done
}

// weekStart is the profile's week start: 0 Sunday, 1 Monday (the default), 6 Saturday.
func (w *Week) weekStart() int {
	if n, ok := w.state["weekStart"].(float64); ok && (n == 0 || n == 6) {
		return int(n)
	}
	return 1
}

// Free functions, one per queue.js export, each deriving the state it is given.

// EffectiveRoutineID is effectiveRoutineId(S, iso, today = dayIn(now, reminder.tz)).
func EffectiveRoutineID(S core.Obj, iso string, today ...string) string {
	t := ""
	if len(today) > 0 {
		t = today[0]
	}
	return Derive(S).EffectiveRoutineID(iso, t)
}

// PinState is pinState(S, id, today, iso).
func PinState(S core.Obj, id, today, iso string) string { return Derive(S).PinState(id, today, iso) }

// QueueLiveOn is queueLiveOn(S, iso).
func QueueLiveOn(S core.Obj, iso string) bool { return Derive(S).LiveOn(iso) }

// idOf is a routine id (or a queue id) as a comparable string. Ids are strings in the app; a
// number is compared and returned the way JavaScript prints it, anything else is no id.
func idOf(v any) (string, bool) {
	switch x := v.(type) {
	case string:
		return x, true
	case float64:
		return core.JSNumber(x), true
	}
	return "", false
}

func numOr(v any) float64 {
	if n, ok := v.(float64); ok {
		return n
	}
	return 0
}

// dateOf is String(w?.d || ”): ” when absent.
func dateOf(w core.Obj) string { return core.Text(w["d"]) }

// routineIDsOf is a workout's routine ids: `routineIds` when it is a list, else `routineId`.
func routineIDsOf(w core.Obj) []string {
	if a, ok := w["routineIds"].(core.Arr); ok {
		out := make([]string, 0, len(a))
		for _, v := range a {
			if id, ok := idOf(v); ok {
				out = append(out, id)
			}
		}
		return out
	}
	if id, ok := idOf(w["routineId"]); ok && core.Truthy(w["routineId"]) {
		return []string{id}
	}
	return nil
}

// namesRoutine: does this workout's name name this routine? A combined session joins the names
// with ' + ', but a routine can itself be named 'Push + Pull', so the name is looked for at a
// ' + ' boundary, never split out.
func namesRoutine(w core.Obj, name string) bool {
	if name == "" {
		return false
	}
	n := core.Text(w["name"])
	return n == name || strings.HasPrefix(n, name+" + ") || strings.HasSuffix(n, " + "+name) ||
		strings.Contains(n, " + "+name+" + ")
}

// weekList is [].concat(S.week?.[wd] || []): a weekday holds a single routine id or a list.
func weekList(week core.Obj, wd int) []string {
	if week == nil {
		return nil
	}
	switch v := week[strconv.Itoa(wd)].(type) {
	case string:
		if id, ok := idOf(v); ok && v != "" {
			return []string{id}
		}
	case core.Arr:
		list := make([]string, 0, len(v))
		for _, x := range v {
			if id, ok := idOf(x); ok {
				list = append(list, id)
			}
		}
		return list
	}
	return nil
}

// dayIn is the calendar date of an instant where the user is, as the frontend's local date of
// the apply. UTC when the zone is unset or invalid, as Intl throws on an unknown zone.
func dayIn(ms float64, tz string) string {
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.UTC
	}
	return time.UnixMilli(int64(ms)).In(loc).Format("2006-01-02")
}

// weekStartOn is the first day of the calendar week `iso` is in, for a week starting on weekday
// `ws` (0 Sunday, 1 Monday): the frontend's weekKey. Noon, so a DST change cannot move the day.
func weekStartOn(iso string, ws int) string {
	t, ok := noonLocal(iso)
	if !ok {
		return ""
	}
	return t.AddDate(0, 0, -((int(t.Weekday()) - ws + 7) % 7)).Format("2006-01-02")
}

func weekdayOf(iso string) int {
	t, ok := noonLocal(iso)
	if !ok {
		return -1
	}
	return int(t.Weekday())
}

func noonLocal(iso string) (time.Time, bool) {
	t, err := time.ParseInLocation("2006-01-02T15:04:05", iso+"T12:00:00", time.Local)
	return t, err == nil
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
