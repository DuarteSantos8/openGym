// The calendar feed (v1.4.5): a private ICS address of a profile's planned sessions, and, if the
// person wants, the workouts they finished, for Apple Calendar, Google Calendar, Outlook or
// anything else that subscribes to an iCalendar URL. Settings → Integrations → Calendar feed.
//
// What a day holds is the reminder's own rule (queue.EffectiveRoutineID): a per-date override,
// then a coach week or rotation's next session, then the weekday plan with its combined routines.
// A floating coach-week or rotation session has no day of its own past today, so after today
// only pins, overrides and weekdays show. Planned days are all-day events (they have no time);
// finished workouts are timed events in UTC.
//
// Pure, so the tests can feed it documents. docs/CALENDAR.md is the reference.

package integrations

import (
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"app/coachlib"
	"app/core"
	"app/queue"
)

const (
	PAST_DAYS  = 7
	AHEAD_DAYS = 56
	DONE_DAYS  = 90
)

const (
	maxEvents  = 400
	icsNameMax = 80
	// A routine's icon is a key or an old emoji, a few characters; whatever else is there is cut
	// to this.
	iconMax = 32
)

// DayIn is the calendar date of an instant in tz (UTC when unset or unknown).
func DayIn(ms float64, tz string) string {
	if tz == "" {
		tz = "UTC"
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return cutRunes(core.ISO(ms), 10)
	}
	return time.UnixMilli(int64(ms)).In(loc).Format("2006-01-02")
}

func addDays(iso string, n int) string {
	t, err := time.Parse("2006-01-02T15:04:05Z", iso+"T12:00:00Z")
	if err != nil {
		return iso
	}
	return t.AddDate(0, 0, n).Format("2006-01-02")
}

// weekdayOf is new Date(iso + 'T12:00:00').getDay(): 0 is Sunday.
func weekdayOf(iso string) int {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil {
		return 0
	}
	return int(t.Weekday())
}

var icsControls = regexp.MustCompile("[\x00-\x08\x0b-\x1f\x7f]")

// ICSText is RFC 5545 text: backslash, semicolon, comma and line breaks escaped, controls dropped.
func ICSText(v any) string {
	s := icsControls.ReplaceAllString(jsText(v), "")
	s = strings.ReplaceAll(s, "\\", "\\\\")
	s = strings.ReplaceAll(s, ";", "\\;")
	s = strings.ReplaceAll(s, ",", "\\,")
	return strings.ReplaceAll(s, "\n", "\\n")
}

// Fold is a content line folded at 75 octets, continuation lines starting with a space.
func Fold(line string) string {
	out := []string{}
	var b strings.Builder
	n := 0
	for _, ch := range line {
		size := utf8.RuneLen(ch)
		limit := 75
		if len(out) > 0 {
			limit = 74
		}
		if n+size > limit {
			out = append(out, b.String())
			b.Reset()
			n = 0
		}
		b.WriteRune(ch)
		n += size
	}
	out = append(out, b.String())
	return strings.Join(out, "\r\n ")
}

func stamp(ms float64) string {
	return time.UnixMilli(int64(ms)).UTC().Format("20060102T150405Z")
}

func dateValue(iso string) string { return strings.ReplaceAll(iso, "-", "") }

// sameID is `a === b` for routine ids, which are strings (a number compares by value the way
// JavaScript prints it).
func sameID(a any, id string) bool {
	switch x := a.(type) {
	case string:
		return x == id
	case float64:
		return core.JSNumber(x) == id
	}
	return false
}

func idIn(list core.Arr, id string) bool {
	for _, x := range list {
		if sameID(x, id) {
			return true
		}
	}
	return false
}

// weekOf is `[].concat(S.week?.[wd] || [])`.
func weekOf(S core.Obj, wd int) core.Arr {
	v := core.Sub(S, "week")[strconv.Itoa(wd)]
	if v == nil {
		return core.Arr{}
	}
	if a, ok := v.(core.Arr); ok {
		return a
	}
	return core.Arr{v}
}

// routineIDs is the routines a document knows, to compare ids the way a JavaScript Set does.
func routineIDs(S core.Obj) core.Arr {
	ids := core.Arr{}
	for _, r := range core.Records(S["routines"]) {
		if r["id"] != nil {
			ids = append(ids, r["id"])
		}
	}
	return ids
}

// DayRoutines is the routine ids a day holds, in the reminder's order of precedence.
func DayRoutines(S core.Obj, iso, today string) core.Arr {
	known := routineIDs(S)
	ov := core.Sub(S, "dayPlan")[iso]
	if ov == "rest" {
		return core.Arr{}
	}
	// A floating session is "today's" on every future day; it has no day of its own there.
	if iso > today && queue.QueueLiveOn(S, iso) && !core.Truthy(ov) {
		var queued core.Arr
		if q := core.Sub(S, "queue"); q != nil {
			queued, _ = q["ids"].(core.Arr)
		}
		out := core.Arr{}
		for _, id := range weekOf(S, weekdayOf(iso)) {
			if idIn(known, jsText(id)) && !idIn(queued, jsText(id)) {
				out = append(out, id)
			}
		}
		return out
	}
	first := queue.EffectiveRoutineID(S, iso, today)
	if first == "" {
		return core.Arr{}
	}
	// A plain weekday can combine routines; an override or a queue session is one.
	week := core.Arr{}
	for _, id := range weekOf(S, weekdayOf(iso)) {
		if idIn(known, jsText(id)) {
			week = append(week, id)
		}
	}
	if !core.Truthy(ov) && idIn(week, first) && !queue.QueueLiveOn(S, iso) {
		return week
	}
	return core.Arr{first}
}

// exerciseNames is the name of an exercise: the person's own one with that id, then the
// catalogue's, then the id. The feed asks for a name per exercise of every routine and workout it
// lists, so the person's own exercises are read once into a map (the first with an id is the one),
// never searched again for each name.
func exerciseNames(doc core.Obj) func(string) string {
	own := map[string]core.Obj{}
	for _, c := range core.Records(doc["customEx"]) {
		k := jsText(c["id"])
		if _, seen := own[k]; !seen {
			own[k] = c
		}
	}
	return func(id string) string {
		c := own[id]
		var v any
		if core.Truthy(c["n"]) {
			v = c["n"]
		} else if core.Truthy(c["name"]) {
			v = c["name"]
		} else if n := coachlib.LibraryName(id); n != "" {
			v = n
		} else {
			v = id
		}
		return cutRunes(jsText(v), icsNameMax)
	}
}

// ICSOptions is buildIcs' options: uid, now, tz, done (with finished workouts) and name (the
// profile's).
type ICSOptions struct {
	UID  string
	Now  float64
	TZ   string
	Done bool
	Name string
}

// BuildICS is the feed's text. Every event has a stable UID, so a calendar updates an event in
// place instead of doubling it.
func BuildICS(S core.Obj, o ICSOptions) string {
	if o.UID == "" {
		o.UID = "u"
	}
	if o.Now == 0 {
		o.Now = core.NowMs()
	}
	tz := o.TZ
	if tz == "" {
		tz = core.Str(core.Sub(S, "reminder"), "tz")
	}
	today := DayIn(o.Now, tz)
	calName := "openGym"
	if o.Name != "" {
		calName = "openGym · " + o.Name
	}
	lines := []string{
		"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//openGym//Calendar feed//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
		"X-WR-CALNAME:" + ICSText(calName),
		"X-PUBLISHED-TTL:PT1H", "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
	}
	n := 0
	event := func(props ...string) {
		if n >= maxEvents {
			return
		}
		n++
		lines = append(lines, "BEGIN:VEVENT")
		lines = append(lines, props...)
		lines = append(lines, "END:VEVENT")
	}
	exerciseName := exerciseNames(S)
	doneDays := map[string]bool{}
	if o.Done {
		since := o.Now - DONE_DAYS*86400000.0
		for _, w := range core.Records(S["workouts"]) {
			at := WorkoutTime(w)
			if at == 0 || at < since || at > o.Now+86400000.0 {
				continue
			}
			// A full feed takes no more events, plan or workout, so the rest is not read.
			if n >= maxEvents {
				break
			}
			start := core.Num(w, "start")
			if start == 0 {
				start = at
			}
			end := core.Num(w, "end")
			if end <= start {
				end = start + 3600000
			}
			entries := core.Records(w["entries"])
			if len(entries) > 40 {
				entries = entries[:40]
			}
			names := []string{}
			sets := 0
			for _, e := range entries {
				names = append(names, exerciseName(jsText(e["id"])))
				for _, v := range core.Records(e["sets"]) {
					s := asObj(v)
					if s["done"] == true || asObj(core.Sub(s, "sides")["L"])["done"] == true || asObj(core.Sub(s, "sides")["R"])["done"] == true {
						sets++
					}
				}
			}
			if d, ok := w["d"].(string); ok {
				doneDays[cutRunes(d, 10)] = true
			}
			name := jsText(w["name"])
			if name != "" {
				name = cutRunes(name, icsNameMax)
			} else {
				name = "Workout"
			}
			setsWord := "sets"
			if sets == 1 {
				setsWord = "set"
			}
			props := []string{
				"UID:" + ICSText("done-"+cutRunes(jsText(w["id"]), 60)+"-"+o.UID+"@opengym"),
				"DTSTAMP:" + stamp(o.Now),
				"DTSTART:" + stamp(start), "DTEND:" + stamp(end),
				"SUMMARY:" + ICSText("✓ "+name),
				"DESCRIPTION:" + ICSText(strconv.Itoa(sets)+" "+setsWord+"\n"+strings.Join(names, "\n")),
				"CATEGORIES:openGym,Workout", "TRANSP:TRANSPARENT",
			}
			event(props...)
		}
	}
	// A routine's exercises are read once: a weekday can name a routine any number of times, and
	// each naming read them again.
	routines := core.Records(S["routines"])
	// new Map(list(S.routines).map(r => [r.id, r])): the last one with an id wins.
	routineIdx := map[string]int{}
	for j, r := range routines {
		routineIdx[jsText(r["id"])] = j
	}
	planNames := map[int]string{}
	for i := -PAST_DAYS; i <= AHEAD_DAYS && n < maxEvents; i++ {
		iso := addDays(today, i)
		// A past day that has its workout already shows that one, not the plan as well.
		if o.Done && iso <= today && doneDays[iso] {
			continue
		}
		for _, rawID := range DayRoutines(S, iso, today) {
			if n >= maxEvents {
				break
			}
			id := jsText(rawID)
			idx, known := routineIdx[id]
			if !known {
				continue
			}
			r := routines[idx]
			desc, seen := planNames[idx]
			if !seen {
				ex := core.Records(r["ex"])
				if len(ex) > 40 {
					ex = ex[:40]
				}
				parts := []string{}
				for _, e := range ex {
					parts = append(parts, exerciseName(jsText(e["id"])))
				}
				desc = strings.Join(parts, "\n")
				planNames[idx] = desc
			}
			summary := []string{}
			if core.Truthy(r["emoji"]) {
				summary = append(summary, cutRunes(jsText(r["emoji"]), iconMax))
			}
			rname := jsText(r["name"])
			if rname == "" {
				rname = "Workout"
			}
			summary = append(summary, cutRunes(rname, icsNameMax))
			props := []string{
				"UID:" + ICSText("plan-"+iso+"-"+cutRunes(id, 60)+"-"+o.UID+"@opengym"),
				"DTSTAMP:" + stamp(o.Now),
				"DTSTART;VALUE=DATE:" + dateValue(iso), "DTEND;VALUE=DATE:" + dateValue(addDays(iso, 1)),
				"SUMMARY:" + ICSText(strings.Join(summary, " ")),
			}
			if desc != "" {
				props = append(props, "DESCRIPTION:"+ICSText(desc))
			}
			props = append(props, "CATEGORIES:openGym,Plan", "TRANSP:TRANSPARENT")
			event(props...)
		}
	}
	lines = append(lines, "END:VCALENDAR")
	folded := make([]string, len(lines))
	for i, l := range lines {
		folded[i] = Fold(l)
	}
	return strings.Join(folded, "\r\n") + "\r\n"
}
