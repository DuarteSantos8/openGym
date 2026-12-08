// Missed-workout nudge — the server half, ported from api/nudge.js. Hand-copied (not imported)
// from frontend/src/lib/nudge.js, as queue is from lib/queue.js: WHEN (20:00, or 2 h after the
// reminder, until 21:30), WHICH day counts as missed, and the back-off after 3 missed days in a
// row. The tick in server.go adds what only it knows (the push subscription, a session on screen
// right now, the once-a-day mark in db.json).
package nudge

import (
	"math"
	"strings"
	"time"

	"app/core"
	"app/queue"
)

// NudgeTones is the tones a reminder config may ask for.
var NudgeTones = []string{"friendly", "guilt", "drill"}

const (
	NudgeMaxMisses    = 3
	NudgeLookbackDays = 14
)

const (
	evening       = 20 * 60
	latest        = 21*60 + 30
	afterReminder = 120
)

// ToneOf is the tone to write in: one of NudgeTones, or "friendly".
func ToneOf(r core.Obj) string {
	t := core.Str(r, "tone")
	for _, x := range NudgeTones {
		if x == t {
			return t
		}
	}
	return "friendly"
}

// NudgeMinute is the minutes after midnight the nudge is owed from; ok is false when that would
// be after 21:30.
func NudgeMinute(reminderTime string) (at int, ok bool) {
	at = evening
	if r, has := hhmmToMin(reminderTime); has && r+afterReminder > at {
		at = r + afterReminder
	}
	if at > latest {
		return 0, false
	}
	return at, true
}

// NudgeWindowOpen: is `hhmm` inside today's nudge window for a reminder set at `reminderTime`?
func NudgeWindowOpen(reminderTime, hhmm string) bool {
	at, ok := NudgeMinute(reminderTime)
	if !ok {
		return false
	}
	now, ok := hhmmToMin(hhmm)
	return ok && now >= at && now <= latest
}

// ExcusedOn: a day with a note on it (frontend lib/day-notes.js: a quick pick or a line of text)
// is excused — never a missed day, never nudged or reminded about.
func ExcusedOn(S core.Obj, iso string) bool {
	notes := core.Sub(S, "dayNotes")
	if notes == nil {
		return false
	}
	e, ok := notes[iso].(core.Obj)
	if !ok {
		return false
	}
	for _, tag := range dayNoteTags {
		if core.Str(e, "tag") == tag {
			return true
		}
	}
	text, ok := e["text"].(string)
	return ok && strings.TrimSpace(text) != ""
}

// NudgeFor is the routine id to nudge about on `iso`, or "" — not a missed day, or 3 missed days
// in a row already since the last workout (back-off). Workouts dated after `iso` are not looked
// at.
func NudgeFor(state core.Obj, iso string) string {
	S := core.Obj{}
	for k, v := range state {
		S[k] = v
	}
	// A null workout in a file written before PUT /api/data dropped null entries would throw the
	// tick's scan; a malformed list is nothing to nudge about.
	S["workouts"] = recordsArr(state["workouts"])
	S["routines"] = recordsArr(state["routines"])
	w := queue.Derive(S)
	rid := missed(S, w, iso)
	if rid == "" {
		return ""
	}
	last := ""
	for _, x := range core.Records(S["workouts"]) {
		d, ok := x["d"].(string)
		if ok && d < iso && d > last {
			last = d
		}
	}
	misses := 0
	for d, i := dayBefore(iso), 0; i < NudgeLookbackDays && d > last; d, i = dayBefore(d), i+1 {
		if missed(S, w, d) != "" {
			misses++
			if misses >= NudgeMaxMisses {
				return ""
			}
		}
	}
	return rid
}

// LineIndex is the day's line index: by date, so a day keeps its line and consecutive days
// rotate.
func LineIndex(iso string, n int) int {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil || n == 0 {
		return 0
	}
	return int(math.Floor(float64(t.UnixMilli())/86400000)) % n
}

var dayNoteTags = []string{"sick", "travel", "rest", "injured"}

func missed(S core.Obj, w *queue.Week, iso string) string {
	if logged(S, iso) || ExcusedOn(S, iso) {
		return ""
	}
	// Today defaults to the user's real date, as nudge.js calls effectiveRoutineId(S, iso).
	rid := w.EffectiveRoutineID(iso, "")
	if rid == "" {
		return ""
	}
	if w.LiveOn(iso) && logged(S, dayBefore(iso)) {
		return ""
	}
	return rid
}

// logged: S.workouts.some(w => w.d === iso).
func logged(S core.Obj, iso string) bool {
	for _, w := range core.Records(S["workouts"]) {
		if core.Str(w, "d") == iso {
			return true
		}
	}
	return false
}

// dayBefore is calendar arithmetic on ISO dates at UTC noon: no zone or DST edge can move the day.
func dayBefore(iso string) string {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil {
		return ""
	}
	return t.Add(-24 * time.Hour).Format("2006-01-02")
}

// hhmmToMin is /^(\d{2}):(\d{2})$/ to minutes, ok false where that yields NaN.
func hhmmToMin(v string) (int, bool) {
	if len(v) != 5 || v[2] != ':' {
		return 0, false
	}
	for _, i := range [4]int{0, 1, 3, 4} {
		if v[i] < '0' || v[i] > '9' {
			return 0, false
		}
	}
	return int(v[0]-'0')*600 + int(v[1]-'0')*60 + int(v[3]-'0')*10 + int(v[4]-'0'), true
}

// recordsArr is records(): every object entry, as an array the queue rules read.
func recordsArr(v any) core.Arr {
	a := core.Records(v)
	out := make(core.Arr, len(a))
	for i, o := range a {
		out[i] = o
	}
	return out
}
