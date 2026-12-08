package integrations

import (
	"crypto/sha256"
	"encoding/hex"
	"reflect"
	"strings"
	"testing"
	"time"

	"app/core"
)

// calendarNow is the calendar tests' NOW: 2026-11-04T10:00:00Z, a Wednesday.
func calendarNow(t *testing.T) float64 { return msOf(t, "2026-11-04T10:00:00Z") }

func calendarDoc(t *testing.T) core.Obj {
	now := calendarNow(t)
	return core.Obj{
		"routines": core.Arr{
			core.Obj{"id": "a", "name": "Push, heavy", "emoji": "💪", "ex": core.Arr{core.Obj{"id": "0025"}}},
			core.Obj{"id": "b", "name": "Core", "ex": core.Arr{}},
			core.Obj{"id": "c", "name": "Legs", "ex": core.Arr{}},
		},
		"week":    core.Obj{"3": core.Arr{"a", "b"}, "5": core.Arr{"c"}},
		"dayPlan": core.Obj{"2026-11-06": "rest", "2026-11-07": "a"},
		"workouts": core.Arr{core.Obj{
			"id": "w1", "d": "2026-11-02", "name": "Monday thing",
			"start":   msOf(t, "2026-11-02T17:00:00Z"),
			"end":     msOf(t, "2026-11-02T18:05:00Z"),
			"entries": core.Arr{core.Obj{"id": "0025", "sets": core.Arr{core.Obj{"w": 60.0, "r": 8.0, "done": true}, core.Obj{"w": 60.0, "r": 8.0, "done": false}}}},
		}},
		"_now": now,
	}
}

func idsOf(a core.Arr) []string {
	out := []string{}
	for _, v := range a {
		out = append(out, jsText(v))
	}
	return out
}

type icsEvent map[string]string

// icsEvents is the JS test's parser: one map of property → value per VEVENT.
func icsEvents(ics string) []icsEvent {
	out := []icsEvent{}
	for _, part := range strings.Split(ics, "BEGIN:VEVENT")[1:] {
		m := icsEvent{}
		for _, line := range strings.Split(part, "\r\n") {
			if i := strings.Index(line, ":"); i >= 0 {
				m[line[:i]] = line[i+1:]
			}
		}
		out = append(out, m)
	}
	return out
}

func findEvent(evs []icsEvent, prop, value string) icsEvent {
	for _, e := range evs {
		if e[prop] == value {
			return e
		}
	}
	return nil
}

func TestADayHoldsACombinedWeekdayAnOverrideOrNothingOnRest(t *testing.T) {
	S := calendarDoc(t)
	for _, c := range []struct {
		iso, today string
		want       []string
	}{
		{"2026-11-04", "2026-11-04", []string{"a", "b"}},
		{"2026-11-06", "2026-11-04", []string{}},
		{"2026-11-07", "2026-11-04", []string{"a"}},
		{"2026-11-05", "2026-11-04", []string{}},
	} {
		if got := idsOf(DayRoutines(S, c.iso, c.today)); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: %v, want %v", c.iso, got, c.want)
		}
	}
}

func TestAPastDayPinnedToASessionDoneInAnEarlierWeekIsNotThatSessionAnyMore(t *testing.T) {
	S := calendarDoc(t)
	// a trained 10-28; pinned for Tuesday 11-03 (the next week); the feed is built on 11-04.
	Q := core.Obj{
		"routines": S["routines"],
		"week":     core.Obj{},
		"dayPlan":  core.Obj{"2026-11-03": "a"},
		"queue":    core.Obj{"ids": core.Arr{"a", "b"}, "startsOn": "2026-10-26", "since": 1.0},
		"workouts": core.Arr{core.Obj{"id": "wa", "d": "2026-10-28", "start": 2.0, "routineIds": core.Arr{"a"}, "name": "Push, heavy"}},
	}
	if ids := idsOf(DayRoutines(Q, "2026-11-03", "2026-11-04")); idIn(toArr(ids), "a") {
		t.Errorf("the past pin is stale: %v", ids)
	}
	if got := idsOf(DayRoutines(Q, "2026-11-03", "2026-11-03")); !reflect.DeepEqual(got, []string{"a"}) {
		t.Errorf("on its own day: %v", got)
	}
}

func TestTheFeedAllDayPlanEventsWithStableIDsEscapedFolded(t *testing.T) {
	S := calendarDoc(t)
	now := calendarNow(t)
	ics := BuildICS(S, ICSOptions{UID: "u1", Now: now, TZ: "UTC", Name: "Duarte"})
	if !strings.HasPrefix(ics, "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") {
		t.Errorf("header: %q", ics[:60])
	}
	if !strings.Contains(ics, "X-WR-CALNAME:openGym · Duarte\r\n") {
		t.Error("calname")
	}
	if !strings.HasSuffix(ics, "END:VCALENDAR\r\n") {
		t.Error("tail")
	}
	for _, line := range strings.Split(ics, "\r\n") {
		if len(line) > 75 {
			t.Errorf("folded: %q (%d bytes)", line, len(line))
		}
	}
	ev := icsEvents(ics)
	wed := []icsEvent{}
	for _, e := range ev {
		if e["DTSTART;VALUE=DATE"] == "20261104" {
			wed = append(wed, e)
		}
	}
	summaries := []string{}
	for _, e := range wed {
		summaries = append(summaries, e["SUMMARY"])
	}
	if !reflect.DeepEqual(summaries, []string{"💪 Push\\, heavy", "Core"}) {
		t.Errorf("wednesday: %v", summaries)
	}
	if wed[0]["DTEND;VALUE=DATE"] != "20261105" {
		t.Errorf("dtend: %v", wed[0]["DTEND;VALUE=DATE"])
	}
	if wed[0]["UID"] != "plan-2026-11-04-a-u1@opengym" {
		t.Errorf("uid: %v", wed[0]["UID"])
	}
	if findEvent(ev, "DTSTART;VALUE=DATE", "20261106") != nil {
		t.Error("rest override")
	}
	if e := findEvent(ev, "DTSTART;VALUE=DATE", "20261107"); e == nil || !strings.HasSuffix(e["SUMMARY"], "Push\\, heavy") {
		t.Error("the override day")
	}
	if strings.Contains(ics, "✓") {
		t.Error("no workouts unless asked")
	}
	if findEvent(ev, "DTSTART;VALUE=DATE", "20261230") == nil {
		t.Error("eight weeks ahead")
	}
	if findEvent(ev, "DTSTART;VALUE=DATE", "20270107") != nil {
		t.Error("more than eight weeks ahead")
	}
}

func TestWithDoneTheFinishedWorkoutsAsTimedEvents(t *testing.T) {
	S := calendarDoc(t)
	S["week"] = core.Obj{"3": core.Arr{"a", "b"}, "5": core.Arr{"c"}, "1": core.Arr{"c"}}
	ev := icsEvents(BuildICS(S, ICSOptions{UID: "u1", Now: calendarNow(t), TZ: "UTC", Done: true}))
	w := findEvent(ev, "UID", "done-w1-u1@opengym")
	if w == nil {
		t.Fatal("the workout")
	}
	if w["DTSTART"] != "20261102T170000Z" || w["DTEND"] != "20261102T180500Z" {
		t.Errorf("times: %v %v", w["DTSTART"], w["DTEND"])
	}
	if w["SUMMARY"] != "✓ Monday thing" {
		t.Errorf("summary: %q", w["SUMMARY"])
	}
	if !strings.HasPrefix(w["DESCRIPTION"], "1 set\\n") {
		t.Errorf("description: %q", w["DESCRIPTION"])
	}
	if findEvent(ev, "DTSTART;VALUE=DATE", "20261102") != nil {
		t.Error("the plan of a day with its workout is left out")
	}
}

func TestACoachWeekTodayHasItsNextSessionLaterDaysOnlyWhatHasADay(t *testing.T) {
	S := calendarDoc(t)
	Q := core.Obj{
		"routines": S["routines"],
		"week":     core.Obj{"4": core.Arr{"c"}},
		"dayPlan":  core.Obj{},
		"queue":    core.Obj{"ids": core.Arr{"a", "b"}, "startsOn": "2026-11-01", "since": 1.0},
		"workouts": core.Arr{},
	}
	for _, c := range []struct {
		iso  string
		want []string
	}{
		{"2026-11-04", []string{"a"}},
		{"2026-11-05", []string{"c"}},
		{"2026-11-09", []string{}},
	} {
		if got := idsOf(DayRoutines(Q, c.iso, "2026-11-04")); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: %v, want %v", c.iso, got, c.want)
		}
	}
}

func TestTextAndFoldingByTheRules(t *testing.T) {
	if got := ICSText("a,b;c\\d\ne\x07"); got != "a\\,b\\;c\\\\d\\ne" {
		t.Errorf("icsText: %q", got)
	}
	long := "DESCRIPTION:" + strings.Repeat("ü", 60)
	f := strings.Split(Fold(long), "\r\n")
	if len(f) < 2 {
		t.Fatalf("not folded: %v", f)
	}
	for _, l := range f[1:] {
		if !strings.HasPrefix(l, " ") {
			t.Errorf("continuation: %q", l)
		}
	}
	for _, l := range f {
		if len(l) > 75 {
			t.Errorf("too long: %q", l)
		}
	}
	var back strings.Builder
	for i, l := range f {
		if i > 0 {
			back.WriteString(l[1:])
		} else {
			back.WriteString(l)
		}
	}
	if back.String() != long {
		t.Error("folding loses nothing")
	}
}

func TestAnExerciseIsNamedByThePersonsOwnOneWithItsID(t *testing.T) {
	now := calendarNow(t)
	own := core.Obj{
		"customEx": core.Arr{
			core.Obj{"id": 7.0, "n": "My press"},
			core.Obj{"id": "7", "n": "A later one"},
			core.Obj{"id": "c2", "name": "Old style"},
			core.Obj{"id": "0025"},
			core.Obj{"id": "0025", "n": "Too late"},
			core.Obj{"id": "9", "n": "Nine", "name": "Other"},
			nil,
		},
		"routines": core.Arr{core.Obj{"id": "a", "name": "Push", "ex": core.Arr{
			core.Obj{"id": "7"}, core.Obj{"id": "c2"}, core.Obj{"id": "0025"},
			core.Obj{"id": "nobody"}, core.Obj{"id": 9.0},
		}}},
		"week": core.Obj{"3": core.Arr{"a"}},
	}
	ev := icsEvents(BuildICS(own, ICSOptions{UID: "u1", Now: now, TZ: "UTC"}))
	plain := core.Clone(own)
	plain["customEx"] = core.Arr{}
	plainEv := icsEvents(BuildICS(plain, ICSOptions{UID: "u1", Now: now, TZ: "UTC"}))
	catalogue := strings.Split(plainEv[0]["DESCRIPTION"], "\\n")[2]
	if catalogue == "0025" {
		t.Fatal("the catalogue has a name for 0025")
	}
	want := strings.Join([]string{"My press", "Old style", catalogue, "nobody", "Nine"}, "\\n")
	if ev[0]["DESCRIPTION"] != want {
		t.Errorf("description:\n got %q\nwant %q", ev[0]["DESCRIPTION"], want)
	}
}

// The JavaScript is the specification: the same document through api/integrations/calendar.js
// answers these exact bytes (CRLF, folding and escaping included). Regenerate with node if the
// feed ever changes on purpose.
func TestTheFeedIsByteIdenticalToTheJavaScript(t *testing.T) {
	S := calendarDoc(t)
	S["week"] = core.Obj{"3": core.Arr{"a", "b"}, "5": core.Arr{"c"}, "1": core.Arr{"c"}}
	ics := BuildICS(S, ICSOptions{UID: "u1", Now: calendarNow(t), TZ: "UTC", Done: true, Name: "Duarte"})
	sum := sha256.Sum256([]byte(ics))
	if got := hex.EncodeToString(sum[:]); got != "491146545f0ca8c9b2098a5ffae01915972817ca7f5331b50ab8104abb9b2dd5" {
		t.Errorf("the feed drifted from the JavaScript: %s", got)
	}
}

// A calendar app fetches the feed on its own, every hour, and anyone with the address can fetch it
// as often as the token's limit lets them; it is built in the one thread that answers every
// request. These are under the 5 MB limit; each took seconds or more before.
func TestTheFeedReadsLongListsOnce(t *testing.T) {
	now := calendarNow(t)
	within := func(S core.Obj) time.Duration {
		start := time.Now()
		BuildICS(S, ICSOptions{UID: "u1", Now: now, TZ: "UTC", Done: true})
		return time.Since(start)
	}
	const N = 10000
	customEx := core.Arr{}
	for i := 0; i < N; i++ {
		customEx = append(customEx, core.Obj{"id": "c" + core.JSNumber(float64(i)), "n": "Mine " + core.JSNumber(float64(i))})
	}
	at := func(i int) float64 { return now - float64(i%80)*86400000 }
	// as many workouts as exercises of their own, every entry one of them
	big := core.Arr{}
	for i := 0; i < N; i++ {
		entries := core.Arr{}
		for j := 0; j < 4; j++ {
			entries = append(entries, core.Obj{"id": "c" + core.JSNumber(float64((i*4+j)%N))})
		}
		big = append(big, core.Obj{"id": "w" + core.JSNumber(float64(i)), "end": at(i), "entries": entries})
	}
	if d := within(core.Obj{"customEx": customEx, "workouts": big}); d > time.Second {
		t.Errorf("many workouts: %v", d)
	}
	// few enough workouts to all be listed, each naming the last of the person's own forty times
	forty := core.Arr{}
	for i := 0; i < 400; i++ {
		entries := core.Arr{}
		for j := 0; j < 40; j++ {
			entries = append(entries, core.Obj{"id": "c" + core.JSNumber(float64(N-1))})
		}
		forty = append(forty, core.Obj{"id": "w" + core.JSNumber(float64(i)), "end": at(i), "entries": entries})
	}
	if d := within(core.Obj{"customEx": customEx, "workouts": forty}); d > time.Second {
		t.Errorf("400 workouts: %v", d)
	}
	// one workout with tens of thousands of entries
	huge := core.Arr{}
	for i := 0; i < 4*N; i++ {
		huge = append(huge, core.Obj{"id": "c" + core.JSNumber(float64(i%N))})
	}
	if d := within(core.Obj{"customEx": customEx, "workouts": core.Arr{core.Obj{"id": "w", "end": at(1), "entries": huge}}}); d > time.Second {
		t.Errorf("one huge workout: %v", d)
	}
	// every weekday naming one long routine thousands of times
	longEx := core.Arr{}
	for i := 0; i < 2*N; i++ {
		longEx = append(longEx, core.Obj{"id": "x" + core.JSNumber(float64(i))})
	}
	daily := func(r core.Obj, times int) core.Obj {
		week := core.Obj{}
		list := core.Arr{}
		for i := 0; i < times; i++ {
			list = append(list, "r")
		}
		for d := 0; d < 7; d++ {
			week[core.JSNumber(float64(d))] = list
		}
		return core.Obj{"routines": core.Arr{r}, "week": week}
	}
	if d := within(daily(core.Obj{"id": "r", "name": "R", "ex": longEx}, 2000)); d > time.Second {
		t.Errorf("a routine named often: %v", d)
	}
	// a routine of hundreds of thousands of exercises, named often enough to fill the feed
	moreEx := core.Arr{}
	for i := 0; i < 50*N; i++ {
		moreEx = append(moreEx, core.Obj{"id": "x" + core.JSNumber(float64(i))})
	}
	if d := within(daily(core.Obj{"id": "r", "name": "R", "ex": moreEx}, 60)); d > time.Second {
		t.Errorf("a huge routine: %v", d)
	}
	// an icon of a megabyte on a routine named as often
	icon := BuildICS(daily(core.Obj{"id": "r", "name": "R", "emoji": strings.Repeat(";", 1<<20)}, 60), ICSOptions{UID: "u1", Now: now, TZ: "UTC"})
	if len(icon) >= 200000 {
		t.Errorf("the icon is cut like every other text: %d", len(icon))
	}
}
