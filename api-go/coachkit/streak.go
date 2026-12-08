// The week streak, the one walk: the app (frontend/src/lib/streak.js) and the server
// (trainers/projections.js, the trainer's member list) both count with this file, so a trainer
// never sees a number the member's own phone does not.
//
// The rules: a trained week adds one, every 4th trained week of a run earns a freeze up to what
// the rule keeps, a missed week spends a freeze or starts the run over, and this week, still
// empty, is open. S.streakRule = { rule, since, history } is not retroactive: each week is judged
// by the rule in force that week.
//
// SICK AND TRAVEL WEEKS (1.4.5). A missed week with a day note tagged sick, travel or injured
// (frontend lib/day-notes.js, S.dayNotes) is excused: the streak carries on, no freeze is spent,
// and the week adds nothing to the count. At most S.streakExcuse such weeks a calendar year (the
// year the week starts in), ExcuseDefault when never set, 0 turns it off. Past the cap the week
// falls back to the freezes. A note says the week was out of your hands, so it is read for every
// week, including the ones before this version.
package coachkit

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"time"

	"app/core"
)

const (
	FreezeEvery    = 4
	FreezeMax      = 2
	HistoryMax     = 24
	LegacyRule     = "generous"
	NewProfileRule = "gentle"
	ExcuseDefault  = 4
	ExcuseMax      = 12
)

// maxWeeks is far enough back for any real history, short enough that a typo'd year cannot spin
// the loop.
const maxWeeks = 1500

var (
	StreakBadges  = []int{4, 12, 26, 52, 104}
	RuleIDs       = []string{"off", "gentle", "generous"}
	ExcuseTags    = []string{"sick", "travel", "injured"}
	ExcuseChoices = []int{0, 2, 4, 6}
)

// RuleConfig is how many freezes a rule earns and keeps.
type RuleConfig struct {
	Every int
	Max   int
}

var StreakRules = map[string]RuleConfig{
	"off":      {Every: 4, Max: 0},
	"gentle":   {Every: 4, Max: 1},
	"generous": {Every: 4, Max: 2},
}

// RuleEntry is one rule and the week it starts (Since nil = always).
type RuleEntry struct {
	Rule  string
	Since *string
}

// StreakRule is S.streakRule cleaned.
type StreakRule struct {
	Rule    string
	Since   *string
	History []RuleEntry
}

var isoDateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func isISODate(d string) bool { return isoDateRe.MatchString(d) }

func isRule(r string) bool {
	for _, id := range RuleIDs {
		if id == r {
			return true
		}
	}
	return false
}

func ruleEntry(e any) *RuleEntry {
	o, ok := e.(core.Obj)
	if !ok {
		return nil
	}
	rule := core.Str(o, "rule")
	if !isRule(rule) {
		return nil
	}
	ent := &RuleEntry{Rule: rule}
	if since := core.Str(o, "since"); isISODate(since) {
		ent.Since = &since
	}
	return ent
}

// ExcuseCapOf is how many weeks a year a sick or travel note may excuse, for this profile.
func ExcuseCapOf(S core.Obj) int {
	n, ok := S["streakExcuse"].(float64)
	if !ok || n != math.Trunc(n) || n < 0 || n > ExcuseMax {
		return ExcuseDefault
	}
	return int(n)
}

// WeekStartOf is the profile's first day of the week: 0 Sunday, 6 Saturday (#1216), anything
// else Monday (lib/format.js weekStartOf).
func WeekStartOf(S core.Obj) int {
	if v, ok := S["weekStart"].(float64); ok && (v == 0 || v == 6) {
		return int(v)
	}
	return 1
}

// WeekKeyOf is the first day of the week `iso` falls in, for a week starting on ws.
func WeekKeyOf(iso string, ws int) string {
	t := isoMs(iso)
	if math.IsNaN(t) {
		return ""
	}
	day := weekdayOf(t)
	return isoAt(t - float64((day-ws+7)%7)*dayMs)
}

// StreakRuleOf is S.streakRule cleaned, or nil when the profile never picked one (it counts as
// generous).
func StreakRuleOf(S core.Obj) *StreakRule {
	stored := core.Sub(S, "streakRule")
	cur := ruleEntry(stored)
	if cur == nil {
		return nil
	}
	var hist []RuleEntry
	if cur.Since != nil {
		for _, h := range core.List(stored, "history") {
			e := ruleEntry(h)
			// Only what came before the rule in force, in order.
			if e == nil || (e.Since != nil && *e.Since >= *cur.Since) {
				continue
			}
			hist = append(hist, *e)
		}
	}
	sort.SliceStable(hist, func(i, j int) bool { return sinceOf(hist[i]) < sinceOf(hist[j]) })
	// One entry per start, the later one, in the order the first appeared.
	var order []string
	byStart := map[string]RuleEntry{}
	for _, h := range hist {
		k := sinceOf(h)
		if _, seen := byStart[k]; !seen {
			order = append(order, k)
		}
		byStart[k] = h
	}
	kept := make([]RuleEntry, 0, len(order))
	for _, k := range order {
		kept = append(kept, byStart[k])
	}
	if len(kept) > HistoryMax {
		kept = kept[len(kept)-HistoryMax:]
	}
	return &StreakRule{Rule: cur.Rule, Since: cur.Since, History: kept}
}

// RuleTimeline is every rule with the week it starts, oldest first.
func RuleTimeline(S core.Obj) []RuleEntry {
	r := StreakRuleOf(S)
	if r == nil {
		return []RuleEntry{{Rule: LegacyRule}}
	}
	list := append(append([]RuleEntry{}, r.History...), RuleEntry{Rule: r.Rule, Since: r.Since})
	// Before the first known start, the rule a profile had before it ever picked one.
	if list[0].Since == nil {
		return list
	}
	return append([]RuleEntry{{Rule: LegacyRule}}, list...)
}

// RuleAt is the rule that judges the week wk (a week key), from a timeline with week-key starts.
func RuleAt(timeline []RuleEntry, wk string) string {
	rule := LegacyRule
	for _, e := range timeline {
		if e.Since == nil || *e.Since <= wk {
			rule = e.Rule
		}
	}
	return rule
}

// StreakInfo is lib/streak.js streakInfo's shape.
type StreakInfo struct {
	Current      int
	Best         int
	Freezes      int
	Frozen       []string
	Excused      []string
	ExcuseCap    int
	ExcuseLeft   int
	ThisWeekDone bool
	Badges       []int
	Next         *int
	ToNextFreeze int
	WeekKey      string
	Rule         string
	Max          int
}

// StreakLog is what the walk decided per week, in walk order (the JS Map).
type StreakLog struct {
	keys []string
	m    map[string]core.Obj
}

func (l *StreakLog) Set(k string, v core.Obj) {
	if l.m == nil {
		l.m = map[string]core.Obj{}
	}
	if _, seen := l.m[k]; !seen {
		l.keys = append(l.keys, k)
	}
	l.m[k] = v
}

func (l *StreakLog) Get(k string) core.Obj { return l.m[k] }

// Keys is the weeks in walk order.
func (l *StreakLog) Keys() []string { return append([]string{}, l.keys...) }

func (l *StreakLog) Len() int { return len(l.keys) }

// StreakOptions carries the walk's optional log and a memoised weekKey with the same answers
// (the app asks for every workout on every render).
type StreakOptions struct {
	Log     *StreakLog
	WeekKey func(iso string, ws int) string
}

// StreakWalk is the streak as of today (an ISO date).
func StreakWalk(S core.Obj, today string, opts *StreakOptions) StreakInfo {
	weekKey := WeekKeyOf
	var log *StreakLog
	if opts != nil {
		if opts.WeekKey != nil {
			weekKey = opts.WeekKey
		}
		log = opts.Log
	}
	ws := WeekStartOf(S)
	cur := weekKey(today, ws)
	trained := map[string]bool{}
	for _, w := range core.Records(S["workouts"]) {
		d := core.Str(w, "d")
		if !isISODate(d) {
			continue
		}
		if k := weekKey(d, ws); k <= cur {
			trained[k] = true
		}
	}
	// Recovery sessions count only when the profile opted in: a sauna week is a week you showed
	// up for yourself, but not everyone wants it to keep a streak.
	if S["recoveryStreak"] == true {
		for _, r := range objectValues(S["recoverySessions"]) {
			o := asObj(r)
			if !isISODate(core.Str(o, "d")) || core.Num(o, "min") < 1 {
				continue
			}
			if k := weekKey(core.Str(o, "d"), ws); k <= cur {
				trained[k] = true
			}
		}
	}
	// Activities (a run, a football match) count the same way, only when opted in.
	if S["activityStreak"] == true {
		for _, a := range objectValues(S["activities"]) {
			o := asObj(a)
			if !isISODate(core.Str(o, "d")) || core.Num(o, "min") < 1 {
				continue
			}
			if k := weekKey(core.Str(o, "d"), ws); k <= cur {
				trained[k] = true
			}
		}
	}
	// The weeks a sick, travel or injured note sits in (a cleared note is `{ _ts }`, no tag).
	excusable := map[string]string{}
	if notes := core.Sub(S, "dayNotes"); notes != nil {
		keys := make([]string, 0, len(notes))
		for k := range notes {
			keys = append(keys, k)
		}
		sort.Strings(keys) // Go map order is random; the note itself is what matters, not which
		for _, iso := range keys {
			n := asObj(notes[iso])
			tag := core.Str(n, "tag")
			if !isISODate(iso) || !contains(ExcuseTags, tag) {
				continue
			}
			k := weekKey(iso, ws)
			if _, seen := excusable[k]; k <= cur && !seen {
				excusable[k] = tag
			}
		}
	}
	excuseCap := ExcuseCapOf(S)
	usedIn := map[string]int{}
	// The rules and the weeks they start, in this profile's weeks.
	timeline := []RuleEntry{}
	for _, e := range RuleTimeline(S) {
		te := RuleEntry{Rule: e.Rule}
		if e.Since != nil {
			s := weekKey(*e.Since, ws)
			te.Since = &s
		}
		timeline = append(timeline, te)
	}
	nowRule := RuleAt(timeline, cur)
	maxFreeze := StreakRules[nowRule].Max
	toNextFreeze := 0
	if maxFreeze != 0 {
		toNextFreeze = FreezeEvery
	}
	next := StreakBadges[0]
	empty := StreakInfo{
		Frozen: []string{}, Excused: []string{}, Badges: []int{},
		ExcuseCap: excuseCap, ExcuseLeft: excuseCap,
		Next: &next, ToNextFreeze: toNextFreeze,
		WeekKey: cur, Rule: nowRule, Max: maxFreeze,
	}
	if len(trained) == 0 {
		return empty
	}
	weeks := make([]string, 0, len(trained))
	for k := range trained {
		weeks = append(weeks, k)
	}
	sort.Strings(weeks)
	wk := weeks[0]
	if floor := plusWeek(cur, -maxWeeks); wk < floor {
		wk = floor
	}
	run, best, freezes, earned := 0, 0, 0, 0
	var frozen, excused []string
	for i := 0; i <= maxWeeks && wk <= cur; i, wk = i+1, plusWeek(wk, 1) {
		state, tag := "open", ""
		got := false
		rule := RuleAt(timeline, wk)
		cap := StreakRules[rule].Max
		// A rule that keeps fewer: the bank shrinks to it, the streak stays as counted.
		if freezes > cap {
			freezes = cap
		}
		if trained[wk] {
			run++
			earned++
			if earned%FreezeEvery == 0 && freezes < cap {
				freezes++
				got = true
			}
			state = "on"
		} else if wk != cur {
			year := yearOf(wk)
			used := usedIn[year]
			if excuse, ok := excusable[wk]; ok && run > 0 && used < excuseCap {
				// Out of your hands: carried, nothing spent, nothing added.
				usedIn[year] = used + 1
				excused = append(excused, wk)
				state, tag = "excused", excuse
			} else if freezes > 0 {
				freezes--
				frozen = append(frozen, wk)
				state = "frozen"
			} else {
				state = "missed"
				if run > 0 {
					state = "broke"
				}
				run, earned, freezes = 0, 0, 0
				frozen, excused = nil, nil
			}
		}
		if run > best {
			best = run
		}
		if log != nil {
			entry := core.Obj{"s": state, "run": float64(run), "bank": float64(freezes), "earned": got, "rule": rule}
			if tag != "" {
				entry["tag"] = tag
			}
			log.Set(wk, entry)
		}
	}
	info := StreakInfo{
		Current: run, Best: best, Freezes: freezes,
		Frozen: nonNil(frozen), Excused: nonNil(excused),
		ExcuseCap:    excuseCap,
		ExcuseLeft:   max(0, excuseCap-usedIn[yearOf(cur)]),
		ThisWeekDone: trained[cur],
		Badges:       []int{},
		WeekKey:      cur, Rule: nowRule, Max: maxFreeze,
	}
	for _, b := range StreakBadges {
		if best >= b {
			info.Badges = append(info.Badges, b)
		}
	}
	for _, b := range StreakBadges {
		if best < b {
			n := b
			info.Next = &n
			break
		}
	}
	if freezes >= maxFreeze {
		info.ToNextFreeze = 0
	} else {
		info.ToNextFreeze = FreezeEvery - earned%FreezeEvery
	}
	return info
}

// isoMs is Date.parse(iso + "T12:00:00Z"): calendar maths at UTC noon, so no zone or DST edge
// moves a day.
func isoMs(iso string) float64 {
	m := dateRe.FindStringSubmatch(iso)
	if m == nil {
		return math.NaN()
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	d, _ := strconv.Atoi(m[3])
	if mo < 1 || mo > 12 || d < 1 || d > 31 {
		return math.NaN()
	}
	return float64(time.Date(y, time.Month(mo), d, 12, 0, 0, 0, time.UTC).UnixMilli())
}

// isoAt is new Date(t).toISOString().slice(0, 10); "" when t is not a time.
func isoAt(t float64) string {
	if math.IsNaN(t) || math.IsInf(t, 0) {
		return ""
	}
	return time.UnixMilli(int64(t)).UTC().Format("2006-01-02")
}

func weekdayOf(t float64) int { return int(time.UnixMilli(int64(t)).UTC().Weekday()) }

func plusWeek(iso string, n int) string {
	return isoAt(isoMs(iso) + 7*float64(n)*dayMs)
}

func sinceOf(e RuleEntry) string {
	if e.Since == nil {
		return ""
	}
	return *e.Since
}

func yearOf(wk string) string {
	if len(wk) < 4 {
		return wk
	}
	return wk[:4]
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func nonNil(a []string) []string {
	if a == nil {
		return []string{}
	}
	return a
}

// objectValues is Object.values for decoded JSON (an object, or an array as JS sees it too).
func objectValues(v any) []any {
	switch x := v.(type) {
	case core.Obj:
		out := make([]any, 0, len(x))
		for _, e := range x {
			out = append(out, e)
		}
		return out
	case core.Arr:
		return x
	}
	return nil
}
