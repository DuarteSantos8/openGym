// When a scheduled review is due: the one rule, shared by the server's tick (../cadence.js) and
// the phone that brings its own API key, which has no server to run the tick for it. Pure: the
// caller hands in the clock, the run marker and the zone.
package coachkit

import (
	"math"
	"regexp"
	"strconv"
	"time"
	_ "time/tzdata" // LoadLocation without a zoneinfo database: the images may carry none

	"app/core"
)

// clockMs is Date.now(), swapped in the tests that pin the clock.
var clockMs = core.NowMs

// WallClock is the user's own wall clock, from their reminder timezone (server.js userNow).
type WallClock struct {
	Date    string
	Hhmm    string
	Weekday int
}

// IsDue reports whether a scheduled review is due. now may be nil (a profile with no readable
// zone); reviewedAt is when the server last finished a review for this person.
//
// Weekly cadence fires within the minute; everyWorkouts fires as soon as the count is met.
// reviewedAt matters because the client stamps lastReview only once someone acts on a proposal,
// and a review nobody has opened yet still read those workouts.
func IsDue(coach, S core.Obj, now *WallClock, reviewedAt float64, tz string) bool {
	cadenceRaw := coach["cadence"]
	if !core.Truthy(cadenceRaw) {
		return false
	}
	if s, isString := cadenceRaw.(string); isString && s == "off" {
		return false
	}
	cadence, _ := cadenceRaw.(core.Obj)
	// Settings → Modules: the AI Coach switched off pauses the reviews, on a server and on a phone.
	modules := core.Sub(S, "modules")
	if b, ok := modules["coach"].(bool); ok && !b {
		return false
	}
	lastAt := math.Max(core.Num(core.Sub(coach, "lastReview"), "at"), reviewedAt)

	// Nothing new to read is the most common reason not to run, and it applies to both modes.
	// A workout's `end` is on the same clock as the review's timestamp; its `d` is the phone's
	// local day, which can run ahead of the server's UTC day, so the date only stands in for a
	// workout that has no end.
	since := 0
	for _, w := range core.Records(S["workouts"]) {
		if lastAt == 0 {
			since++
			continue
		}
		if core.Truthy(w["end"]) {
			if core.Num(w, "end") > lastAt {
				since++
			}
		} else if core.Str(w, "d") > utcDayOf(lastAt) {
			since++
		}
	}
	if since == 0 {
		return false
	}

	if every := core.Num(cadence, "everyWorkouts"); core.Truthy(cadence["everyWorkouts"]) {
		need := math.Min(20, every)
		if need < 1 {
			need = 1
		}
		return float64(since) >= need
	}
	if weekly := core.Sub(cadence, "weekly"); weekly != nil {
		if now == nil {
			return false
		}
		// Due once the week's slot has passed and this week's review has not run, not on the one
		// minute it falls: the tick is every 60 s and unaligned, and the exact-minute test lost
		// the whole week to a restart, a redeploy or a busy event loop across that minute.
		day := 0.0
		if v, ok := weekly["day"].(float64); ok {
			day = v
		}
		at, ok := weeklySlotAt(now, day, core.Str(weekly, "time"), tz)
		return ok && lastAt < at
	}
	return false
}

var dateRe = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})$`)
var hhmmRe = regexp.MustCompile(`^(\d{1,2}):(\d{2})$`)

// weeklySlotAt is when this week's slot fell, as an epoch timestamp, the clock lastAt is on, or
// ok=false when the shapes do not parse.
//
// now is the user's wall clock and the marker is epoch milliseconds, so a wall clock reading has
// to be turned into an instant. The offset that matters is the one AT the slot, not the one here
// now: the slot can be six days old, and twice a year the zone moved in between. So the slot is
// resolved at its own instant: instant = wall - offset(instant), settled in two passes.
//
// "This week's" is the slot's most recent occurrence at or before now, so on the slot's own day
// but before its time it is last week's.
func weeklySlotAt(now *WallClock, wantDay float64, wantTime, tz string) (float64, bool) {
	d := dateRe.FindStringSubmatch(now.Date)
	nowMin, nowOK := hhmmToMin(now.Hhmm)
	wantMin, wantOK := hhmmToMin(wantTime)
	if d == nil || !nowOK || !wantOK {
		return 0, false
	}
	y, _ := strconv.Atoi(d[1])
	mo, _ := strconv.Atoi(d[2])
	day, _ := strconv.Atoi(d[3])
	midnight := float64(time.Date(y, time.Month(mo), day, 0, 0, 0, 0, time.UTC).UnixMilli())
	back := math.Mod(float64(now.Weekday)-wantDay+7, 7)
	if back < 0 {
		back += 7
	}
	if back == 0 && nowMin < wantMin {
		back = 7
	}
	wall := midnight - back*dayMs + wantMin*minuteMs
	here := midnight + nowMin*minuteMs
	at := wall - offsetAt(tz, wall-offsetAt(tz, clockMs(), here), here)
	if math.IsNaN(at) || math.IsInf(at, 0) {
		return 0, false
	}
	return at, true
}

const (
	dayMs    = 86400000.0
	minuteMs = 60000.0
)

// offsetAt is the zone's offset from UTC at one instant, in ms: what a wall clock reading there is
// ahead of the instant it names. Without a usable zone (no tz, or a name Go refuses) it falls back
// to the offset where the caller is right now, which is all this ever had to go on.
func offsetAt(tz string, ms, hereWall float64) float64 {
	if math.IsNaN(ms) || math.IsInf(ms, 0) {
		return hereWall - clockMs()
	}
	if loc, err := time.LoadLocation(tz); err == nil {
		t := time.UnixMilli(int64(ms)).In(loc)
		wall := time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), 0, time.UTC)
		return float64(wall.UnixMilli()) - ms
	}
	return hereWall - clockMs()
}

func hhmmToMin(v string) (float64, bool) {
	m := hhmmRe.FindStringSubmatch(v)
	if m == nil {
		return 0, false
	}
	h, err1 := strconv.Atoi(m[1])
	min, err2 := strconv.Atoi(m[2])
	if err1 != nil || err2 != nil {
		return 0, false
	}
	return float64(h*60 + min), true
}

func utcDayOf(ms float64) string {
	return time.UnixMilli(int64(ms)).UTC().Format("2006-01-02")
}

// FinalFailures are the failure classes another try cannot fix (a refused key, no runtime, the
// provider saying no, a payload too big for it, a schema it cannot take). Such a failure counts as
// this round's review: tried again every minute, it was queued, failed and spent the day's cap
// before the real slot, and nothing ever reached the provider (B9, idea from #983).
var FinalFailures = map[string]bool{
	"auth": true, "quota": true, "missing": true, "provider": true,
	"unprivileged": true, "schema": true, "toolarge": true, "unusable": true,
}

// RetryAfterMS is how long a passing failure waits before it is tried again.
const RetryAfterMS = 15 * minuteMs

// ReviewedAtOf is when the last review that settles this round ran: answered, or failed for good.
func ReviewedAtOf(history core.Arr) float64 {
	at := 0.0
	for _, x := range history {
		h := asObj(x)
		if core.Str(h, "kind") != "review" {
			continue
		}
		outcome := core.Str(h, "outcome")
		settled := outcome == "ready" || outcome == "nochange" ||
			(outcome == "failed" && FinalFailures[core.Str(h, "errorClass")])
		if settled {
			at = math.Max(at, core.Num(h, "at"))
		}
	}
	return at
}

// RetryWaiting reports whether a scheduled review that just failed for a passing reason is still
// waiting its turn. now 0 means Date.now().
func RetryWaiting(history core.Arr, now float64) bool {
	if now == 0 {
		now = clockMs()
	}
	for i := len(history) - 1; i >= 0; i-- {
		h := asObj(history[i])
		if core.Str(h, "kind") != "review" || core.Str(h, "trigger") != "scheduled" {
			continue
		}
		return core.Str(h, "outcome") == "failed" && !FinalFailures[core.Str(h, "errorClass")] &&
			now-core.Num(h, "at") < RetryAfterMS
	}
	return false
}
