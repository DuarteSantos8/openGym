// The week streak: the run, the freezes, the badges, the week boundaries, the sick and travel
// weeks (1.4.5) and the freeze rule a profile picked. Ported from frontend/src/lib/streak.test.js,
// streak-excuse.test.js and streak-rule.test.js, which run the same shared module
// (api/coach/core/streak.js) the server does.
package coachkit

import (
	"testing"
	"time"

	"app/core"
)

// 2026-10-28 is a Wednesday. Its Monday week starts 2026-10-26, its Sunday week 2026-10-25.
const today = "2026-10-28"

func day(iso string, n int) string {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil {
		panic(err)
	}
	return t.AddDate(0, 0, n).Format("2006-01-02")
}

// weeksAgo is one workout on the Wednesday `n` weeks back, for each n.
func weeksAgo(ns ...int) core.Arr {
	out := core.Arr{}
	for _, n := range ns {
		out = append(out, core.Obj{"id": "w" + core.JSNumber(float64(n)), "d": day(today, -7*n)})
	}
	return out
}

func state(workouts core.Arr, extra core.Obj) core.Obj {
	S := core.Obj{"workouts": workouts, "weekStart": 1.0}
	for k, v := range extra {
		S[k] = v
	}
	return S
}

func checkNext(t *testing.T, info StreakInfo, want int, has bool) {
	t.Helper()
	if !has {
		if info.Next != nil {
			t.Fatalf("next: got %d, want none", *info.Next)
		}
		return
	}
	if info.Next == nil || *info.Next != want {
		t.Fatalf("next: got %v, want %d", info.Next, want)
	}
}

func TestTheRun(t *testing.T) {
	zero := StreakWalk(state(core.Arr{}, nil), today, nil)
	eq(t, zero.Current, 0, "current")
	eq(t, zero.Best, 0, "best")
	eq(t, zero.Freezes, 0, "freezes")
	eq(t, zero.ThisWeekDone, false, "this week")
	eq(t, zero.Badges, []int{}, "badges")
	checkNext(t, zero, 4, true)

	eq(t, StreakWalk(state(weeksAgo(0, 1, 2), nil), today, nil).Current, 3, "this week counted once trained")
	trained := StreakWalk(state(weeksAgo(0, 1, 2), nil), today, nil)
	eq(t, trained.ThisWeekDone, true, "trained this week")
	// Nothing yet this week: still three from the weeks before, not broken.
	open := StreakWalk(state(weeksAgo(1, 2, 3), nil), today, nil)
	eq(t, open.Current, 3, "an open week leaves the run alone")
	eq(t, open.ThisWeekDone, false, "not trained this week")

	// 3 weeks, a gap, then 2 weeks: no freeze was earned (needs 4).
	broke := StreakWalk(state(weeksAgo(0, 1, 3, 4, 5), nil), today, nil)
	eq(t, broke.Current, 2, "current")
	eq(t, broke.Best, 3, "best")
	eq(t, broke.Freezes, 0, "freezes")
	eq(t, broke.Frozen, []string{}, "nothing frozen")

	// Workouts in the future and ones without a usable date are ignored.
	odd := weeksAgo(0, 1)
	odd = append(odd, core.Obj{"d": day(today, 30)}, core.Obj{"d": "garbage"}, core.Obj{"d": nil}, nil)
	eq(t, StreakWalk(state(odd, nil), today, nil).Current, 2, "only the two real ones")
}

func TestFreezes(t *testing.T) {
	eq(t, StreakWalk(state(weeksAgo(0, 1, 2), nil), today, nil).Freezes, 0, "three weeks earn none")
	four := StreakWalk(state(weeksAgo(0, 1, 2, 3), nil), today, nil)
	eq(t, four.Freezes, 1, "four weeks earn one")
	eq(t, four.ToNextFreeze, 4, "four more to the next")
	six := StreakWalk(state(weeksAgo(0, 1, 2, 3, 4, 5), nil), today, nil)
	eq(t, six.Freezes, 1, "still one")
	eq(t, six.ToNextFreeze, 2, "two more to the next")
	twelve := weeksAgo(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11)
	capped := StreakWalk(state(twelve, nil), today, nil)
	eq(t, capped.Freezes, FreezeMax, "two banked at most")
	eq(t, capped.ToNextFreeze, 0, "nothing more to earn")

	// A missed week spends a freeze: the streak carries on, the week shows frozen.
	frozen := StreakWalk(state(weeksAgo(0, 1, 3, 4, 5, 6), nil), today, nil)
	eq(t, frozen.Current, 6, "the run carries on")
	eq(t, frozen.Freezes, 0, "the freeze was spent")
	eq(t, frozen.Frozen, []string{day("2026-10-26", -14)}, "the missed week")

	// Two missed weeks with two freezes; the third breaks.
	nine := StreakWalk(state(weeksAgo(0, 3, 4, 5, 6, 7, 8, 9, 10), nil), today, nil)
	eq(t, nine.Current, 9, "two gaps covered")
	eq(t, nine.Freezes, 0, "both spent")
	far := StreakWalk(state(weeksAgo(0, 4, 5, 6, 7, 8, 9, 10, 11), nil), today, nil)
	eq(t, far.Current, 1, "the third gap breaks it")
	eq(t, far.Best, 8, "best")
	eq(t, far.Freezes, 0, "freezes")
	eq(t, far.Frozen, []string{}, "no frozen weeks in the new run")

	// The week that is still open does not spend a freeze.
	open := StreakWalk(state(weeksAgo(1, 2, 3, 4), nil), today, nil)
	eq(t, open.Current, 4, "current")
	eq(t, open.Freezes, 1, "the freeze stays")
	eq(t, open.Frozen, []string{}, "nothing frozen")
	eq(t, open.ThisWeekDone, false, "open")
}

func TestBadges(t *testing.T) {
	eq(t, StreakBadges, []int{4, 12, 26, 52, 104}, "the badges")
	run := func(n int) core.Arr {
		ns := make([]int, n)
		for i := range ns {
			ns[i] = i
		}
		return weeksAgo(ns...)
	}
	three := StreakWalk(state(run(3), nil), today, nil)
	eq(t, three.Badges, []int{}, "none yet")
	checkNext(t, three, 4, true)

	twelve := StreakWalk(state(run(12), nil), today, nil)
	eq(t, twelve.Badges, []int{4, 12}, "4 and 12")
	checkNext(t, twelve, 26, true)

	all := StreakWalk(state(run(104), nil), today, nil)
	eq(t, all.Badges, []int{4, 12, 26, 52, 104}, "all of them")
	checkNext(t, all, 0, false)

	// A badge is kept after the run broke.
	old := []int{10, 11, 12, 13, 14}
	broke := StreakWalk(state(weeksAgo(append([]int{0}, old...)...), nil), today, nil)
	eq(t, broke.Current, 1, "current")
	eq(t, broke.Best, 5, "best")
	eq(t, broke.Badges, []int{4}, "the badge stays")
}

func TestWeekBoundaries(t *testing.T) {
	sun, mon := "2026-10-25", "2026-10-26"
	monday := StreakWalk(state(core.Arr{core.Obj{"d": sun}, core.Obj{"d": mon}}, nil), today, nil)
	eq(t, monday.Current, 2, "a Monday profile sees two weeks")
	eq(t, monday.WeekKey, "2026-10-26", "the week key")
	sunday := StreakWalk(state(core.Arr{core.Obj{"d": sun}, core.Obj{"d": mon}}, core.Obj{"weekStart": 0.0}), today, nil)
	eq(t, sunday.Current, 1, "a Sunday profile sees one")
	eq(t, sunday.WeekKey, "2026-10-25", "the week key")

	sat := "2026-10-31"
	eq(t, StreakWalk(state(core.Arr{core.Obj{"d": day(sat, -7)}}, nil), sat, nil).ThisWeekDone, false, "last Saturday is last week")
	eq(t, StreakWalk(state(core.Arr{core.Obj{"d": "2026-10-24"}}, core.Obj{"weekStart": 0.0}), "2026-10-25", nil).ThisWeekDone, false, "Sunday-first")
	eq(t, StreakWalk(state(core.Arr{core.Obj{"d": "2026-10-24"}}, nil), "2026-10-25", nil).ThisWeekDone, true, "Monday-first")
}

func TestTheLogRecordsWhatTheWalkDecided(t *testing.T) {
	log := &StreakLog{}
	StreakWalk(state(weeksAgo(0, 1, 3), nil), today, &StreakOptions{Log: log})
	eq(t, log.Get("2026-10-26")["s"], "on", "this week")
	eq(t, log.Get("2026-10-19")["s"], "on", "trained again after the gap")
	eq(t, log.Get("2026-10-12")["s"], "broke", "the gap")
	eq(t, log.Len(), 4, "every week of the walk")
	eq(t, log.Keys(), []string{"2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"}, "in walk order")
}

// Sick and travel weeks: a missed week with a sick, travel or injured day note keeps the streak
// without spending a freeze, up to a cap a year.
func mondays(ds ...string) core.Arr {
	out := core.Arr{}
	for _, d := range ds {
		out = append(out, core.Obj{"d": d})
	}
	return out
}

func TestSickAndTravelWeeks(t *testing.T) {
	base := func() core.Obj {
		return core.Obj{
			"weekStart":  1.0,
			"streakRule": core.Obj{"rule": "off", "since": nil, "history": core.Arr{}},
			"workouts":   mondays("2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28", "2026-10-19", "2026-10-26"),
		}
	}
	// Without a note, a missed week on the no-freeze rule breaks the streak.
	eq(t, StreakWalk(base(), "2026-10-28", nil).Current, 2, "no note")

	// A sick note on any day of the missed week carries the streak and spends nothing.
	S := base()
	S["dayNotes"] = core.Obj{
		"2026-10-07": core.Obj{"tag": "sick", "_ts": 1.0},
		"2026-10-15": core.Obj{"tag": "travel", "text": "Lisbon", "_ts": 2.0},
	}
	info := StreakWalk(S, "2026-10-28", nil)
	eq(t, info.Current, 6, "both gaps excused")
	eq(t, info.Excused, []string{"2026-10-05", "2026-10-12"}, "the weeks")
	eq(t, info.ExcuseLeft, ExcuseDefault-2, "two used this year")

	// A rest-day note or a cleared note does not excuse.
	rest := base()
	rest["dayNotes"] = core.Obj{"2026-10-07": core.Obj{"tag": "rest", "_ts": 1.0}, "2026-10-14": core.Obj{"_ts": 2.0}}
	eq(t, StreakWalk(rest, "2026-10-28", nil).Current, 2, "a rest day is a choice")

	// The freezes stay in the bank when a note covers the week.
	bank := base()
	bank["streakRule"] = core.Obj{"rule": "generous", "since": nil, "history": core.Arr{}}
	bank["workouts"] = mondays("2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28", "2026-10-12", "2026-10-19")
	bank["dayNotes"] = core.Obj{"2026-10-06": core.Obj{"tag": "injured", "_ts": 1.0}}
	kept := StreakWalk(bank, "2026-10-21", nil)
	eq(t, kept.Current, 6, "carried")
	eq(t, kept.Freezes, 1, "nothing spent")
	eq(t, kept.Frozen, []string{}, "nothing frozen")

	// Past the yearly cap it falls back to the freezes, and a new year starts fresh.
	cap := base()
	cap["streakExcuse"] = 2.0
	cap["workouts"] = mondays("2026-09-07", "2026-09-21", "2026-10-05", "2026-10-19", "2027-01-04", "2027-01-18")
	cap["dayNotes"] = core.Obj{
		"2026-09-15": core.Obj{"tag": "sick"},
		"2026-09-29": core.Obj{"tag": "sick"},
		"2026-10-13": core.Obj{"tag": "sick"},
	}
	// The third sick week in 2026 is past the cap of 2: the no-freeze rule breaks the run there.
	eq(t, StreakWalk(cap, "2026-10-21", nil).Current, 1, "the third one breaks the run")
	log := &StreakLog{}
	StreakWalk(cap, "2026-10-21", &StreakOptions{Log: log})
	eq(t, log.Get("2026-09-14")["s"], "excused", "the first sick week")
	eq(t, log.Get("2026-09-14")["tag"], "sick", "with its tag")
	eq(t, log.Get("2026-10-12")["s"], "broke", "the one past the cap")

	// A cap of 0 turns it off.
	off := base()
	off["dayNotes"] = core.Obj{"2026-10-07": core.Obj{"tag": "sick"}, "2026-10-14": core.Obj{"tag": "sick"}}
	off["streakExcuse"] = 0.0
	eq(t, StreakWalk(off, "2026-10-28", nil).Current, 2, "turned off")
}

func TestTheExcuseCap(t *testing.T) {
	eq(t, ExcuseCapOf(core.Obj{}), ExcuseDefault, "never set")
	eq(t, ExcuseCapOf(core.Obj{"streakExcuse": 0.0}), 0, "zero")
	eq(t, ExcuseCapOf(core.Obj{"streakExcuse": 6.0}), 6, "six")
	eq(t, ExcuseCapOf(core.Obj{"streakExcuse": 99.0}), ExcuseDefault, "past the maximum counts as unset")
	eq(t, ExcuseCapOf(core.Obj{"streakExcuse": 2.5}), ExcuseDefault, "not a whole number")
	eq(t, ExcuseChoices, []int{0, 2, 4, 6}, "the choices offered")
}

// The freeze rule you pick: each rule, the week it starts, and that a switch never rewrites what
// was already counted.
const mondayMON = "2026-06-01" // a Monday; week k starts at day(MON, 7k)

func wk(k int) string { return day(mondayMON, 7*k) }

func at(k int) string { return day(wk(k), 2) } // a Wednesday of week k

// prof is trained in the listed weeks (a Tuesday each), with Monday weeks.
func prof(weeks []int, extra core.Obj) core.Obj {
	workouts := core.Arr{}
	for _, k := range weeks {
		workouts = append(workouts, core.Obj{"d": day(wk(k), 1)})
	}
	S := core.Obj{"weekStart": 1.0, "workouts": workouts}
	for key, v := range extra {
		S[key] = v
	}
	return S
}

func withRule(r string, since *string, history core.Arr) core.Obj {
	rule := core.Obj{"rule": r, "history": history}
	if since != nil {
		rule["since"] = *since
	}
	return core.Obj{"streakRule": rule}
}

func sptr(s string) *string { return &s }

// 8 trained weeks (two freezes earned under generous), then weeks 8 and 9 missed, 10 trained.
var twoGaps = []int{0, 1, 2, 3, 4, 5, 6, 7, 10}

func TestEachRule(t *testing.T) {
	// generous (no pick): two missed weeks in a row are covered, as before 1.4.5.
	got := StreakWalk(prof(twoGaps, nil), at(10), nil)
	eq(t, got.Current, 9, "generous current")
	eq(t, got.Frozen, []string{wk(8), wk(9)}, "both covered")
	eq(t, got.Rule, "generous", "rule")
	eq(t, got.Max, 2, "max")

	// gentle: one freeze at most, so two missed weeks in a row end the streak.
	gentle := StreakWalk(prof(twoGaps, withRule("gentle", nil, core.Arr{})), at(10), nil)
	eq(t, gentle.Current, 1, "gentle current")
	eq(t, gentle.Max, 1, "max")
	one := StreakWalk(prof([]int{0, 1, 2, 3, 5}, withRule("gentle", nil, core.Arr{})), at(5), nil)
	eq(t, one.Current, 5, "one missed week is covered")
	eq(t, one.Frozen, []string{wk(4)}, "the missed week")

	// off: no freezes, any missed week starts over, nothing to earn.
	off := prof([]int{0, 1, 2, 3, 5}, withRule("off", nil, core.Arr{}))
	strict := StreakWalk(off, at(5), nil)
	eq(t, strict.Current, 1, "off current")
	eq(t, strict.Freezes, 0, "no freezes")
	eq(t, strict.Max, 0, "max")
	eq(t, strict.ToNextFreeze, 0, "nothing to earn")
	log := &StreakLog{}
	StreakWalk(off, at(5), &StreakOptions{Log: log})
	eq(t, log.Get(wk(4))["s"], "broke", "the week it broke")
	eq(t, log.Get(wk(4))["rule"], "off", "under the rule in force")

	// The current week stays open under every rule.
	for _, r := range RuleIDs {
		open := StreakWalk(prof([]int{0, 1, 2}, withRule(r, nil, core.Arr{})), at(3), nil)
		eq(t, open.Current, 3, r)
		eq(t, open.ThisWeekDone, false, r+" this week")
	}
}

func TestASwitchCountsFromItsWeekOnNeverBack(t *testing.T) {
	S := prof(append(append([]int{}, twoGaps...), 11), withRule("off", sptr(wk(11)), core.Arr{core.Obj{"rule": "generous"}}))
	got := StreakWalk(S, at(11), nil)
	eq(t, got.Current, 10, "current")
	eq(t, got.Frozen, []string{wk(8), wk(9)}, "the frozen weeks stay frozen")
	eq(t, got.Rule, "off", "the rule now")
	eq(t, StreakWalk(S, at(13), nil).Current, 0, "the next missed week ends it")

	// A rule that keeps fewer only trims the bank at the switch.
	gentle := prof([]int{0, 1, 2, 3, 4, 5, 6, 7, 8}, withRule("gentle", sptr(wk(8)), core.Arr{core.Obj{"rule": "generous"}}))
	before := StreakWalk(prof([]int{0, 1, 2, 3, 4, 5, 6, 7, 8}, nil), at(8), nil)
	after := StreakWalk(gentle, at(8), nil)
	eq(t, before.Freezes, 2, "two under generous")
	eq(t, after.Freezes, 1, "one under gentle")
	eq(t, after.Current, before.Current, "the streak stays as counted")

	// A since on a Wednesday is that week.
	wed := prof(twoGaps, withRule("off", sptr(day(wk(11), 2)), core.Arr{core.Obj{"rule": "generous"}}))
	eq(t, StreakWalk(wed, at(11), nil).Current, 9, "the week of the switch")
}

func TestAStoredRuleCleaned(t *testing.T) {
	for _, bad := range []any{nil, "gentle", core.Obj{"rule": "strict"}, core.Obj{"rule": 1.0}, core.Arr{}} {
		rule := StreakRuleOf(core.Obj{"streakRule": bad})
		if rule != nil {
			t.Fatalf("%v should not be a rule, got %+v", bad, rule)
		}
	}
	cleaned := StreakRuleOf(obj(t, `{"streakRule":{"rule":"off","since":"soon"}}`))
	eq(t, cleaned.Rule, "off", "the rule")
	eq(t, cleaned.Since, (*string)(nil), "a since that is not a date is always")
	eq(t, cleaned.History, []RuleEntry{}, "no history")

	// Only earlier history, in order, once per start, capped.
	history := core.Arr{
		core.Obj{"rule": "off", "since": wk(5)},
		core.Obj{"rule": "nope", "since": wk(1)},
		core.Obj{"rule": "gentle", "since": wk(2)},
		core.Obj{"rule": "generous", "since": wk(9)},
		core.Obj{"rule": "generous", "since": wk(2)},
	}
	kept := StreakRuleOf(core.Obj{"streakRule": core.Obj{"rule": "gentle", "since": wk(8), "history": history}})
	eq(t, len(kept.History), 2, "two earlier rules")
	eq(t, kept.History[0].Rule, "generous", "the later entry for the same start wins")
	eq(t, *kept.History[0].Since, wk(2), "at the first start")
	eq(t, kept.History[1].Rule, "off", "then the next")
	eq(t, *kept.History[1].Since, wk(5), "in order")

	long := core.Arr{}
	for i := 0; i < 40; i++ {
		long = append(long, core.Obj{"rule": "off", "since": wk(i)})
	}
	trimmed := StreakRuleOf(core.Obj{"streakRule": core.Obj{"rule": "gentle", "since": wk(50), "history": long}})
	eq(t, len(trimmed.History), HistoryMax, "capped")
	eq(t, *trimmed.History[len(trimmed.History)-1].Since, wk(39), "the most recent kept")
}

func TestTheRuleTimeline(t *testing.T) {
	// No pick: generous, always.
	eq(t, RuleTimeline(core.Obj{}), []RuleEntry{{Rule: LegacyRule}}, "never picked")
	timeline := RuleTimeline(core.Obj{"streakRule": core.Obj{
		"rule": "off", "since": wk(8),
		"history": core.Arr{core.Obj{"rule": "gentle", "since": wk(3)}},
	}})
	eq(t, len(timeline), 3, "the legacy rule, then the history, then the current")
	eq(t, timeline[0].Rule, LegacyRule, "before the first known start")
	eq(t, RuleAt(timeline, wk(2)), "generous", "before any pick")
	eq(t, RuleAt(timeline, wk(3)), "gentle", "from its week")
	eq(t, RuleAt(timeline, wk(8)), "off", "from its week")

	// A history entry that starts at the beginning already covers the legacy rule.
	always := RuleTimeline(core.Obj{"streakRule": core.Obj{
		"rule": "off", "since": wk(8), "history": core.Arr{core.Obj{"rule": "generous"}},
	}})
	eq(t, len(always), 2, "no third entry")
	eq(t, RuleAt(always, wk(1)), "generous", "generous from the start")
}

func TestRecoverySessionsAndActivitiesCountOnlyWhenOptedIn(t *testing.T) {
	// A sauna week is a week you showed up for yourself, but not everyone wants it to keep a
	// streak; the same for a run read from the health store.
	recovery := core.Obj{
		"workouts":         weeksAgo(1),
		"weekStart":        1.0,
		"recoveryStreak":   true,
		"recoverySessions": core.Obj{"a": core.Obj{"d": today, "min": 20.0}},
	}
	eq(t, StreakWalk(recovery, today, nil).Current, 2, "the recovery session counts")
	delete(recovery, "recoveryStreak")
	eq(t, StreakWalk(recovery, today, nil).Current, 1, "and not without the opt-in")

	activity := core.Obj{
		"workouts":       weeksAgo(1),
		"weekStart":      1.0,
		"activityStreak": true,
		"activities":     core.Obj{"a": core.Obj{"d": today, "min": 45.0}, "b": core.Obj{"d": today, "min": 0.0}},
	}
	eq(t, StreakWalk(activity, today, nil).Current, 2, "a run with minutes counts; one with none does not")
}

func TestTheWeekKey(t *testing.T) {
	eq(t, WeekKeyOf("2026-10-28", 1), "2026-10-26", "a Wednesday in a Monday week")
	eq(t, WeekKeyOf("2026-10-28", 0), "2026-10-25", "a Wednesday in a Sunday week")
	eq(t, WeekKeyOf("2026-10-26", 1), "2026-10-26", "the first day of its own week")
	eq(t, WeekKeyOf("garbage", 1), "", "no date, no week")
	eq(t, WeekStartOf(core.Obj{}), 1, "Monday by default")
	eq(t, WeekStartOf(core.Obj{"weekStart": 0.0}), 0, "Sunday")
	eq(t, WeekStartOf(core.Obj{"weekStart": 6.0}), 6, "Saturday")
	eq(t, WeekStartOf(core.Obj{"weekStart": 3.0}), 1, "anything else is Monday")
}
