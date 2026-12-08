/*
	"Compare with others here": how one profile sits against everyone else on this instance.

Two gates, both required. The admin switches the feature on for the instance (`community` in
coach.json), and each person opts in for themselves (`share` in their coach record). A profile that
does not share sees nothing — the trade is symmetric on purpose.

What is computed is deliberately coarse: a median across at least MIN_PEOPLE participants per
number, never a single person's value, never a body weight, never a date. With three people the
median is still one person's number, so the floor is a floor on *plausibility* of guessing whose,
not a cryptographic guarantee; the docs say so.

Everything is read from the state files on disk — the same ones the Coach reads for a review — and
cached for a few minutes, because a box with forty profiles should not parse forty JSON blobs on
every open of the sheet.

Ported from api/coach/cohort.js.
*/
package coachjobs

import (
	"math"
	"sort"
	"strings"
	"time"

	"app/coachconfig"
	"app/coachlib"
	"app/core"
)

const (
	// MinPeople is the floor on a headcount before any number is shown.
	MinPeople = 3
	// MaxExercises bounds the list a sheet (and a prompt) carries.
	MaxExercises = 12

	weeksStrength  = 12
	weeksFrequency = 8
	cacheMs        = 5 * 60000
	lbToKg         = 0.45359237
	repCap         = 12 // mirrors frontend/src/lib/onerm.js: past twelve reps the estimate stops meaning much
)

// participant is one person, reduced to what the cohort reads: kg throughout.
//
// Catalogue exercises only. An entry's id is whatever that person's client wrote, and the ids that
// enough people share are put, as they are, into every other sharing person's review and debrief
// prompt — so three accounts that log the same made-up id could write into a stranger's prompt. A
// custom exercise's id is minted per person and never means the same lift on two accounts anyway,
// so nothing a real comparison needs is lost.
type participant struct {
	sessionsPerWeek float64
	best            map[string]float64
}

// isWarmup mirrors frontend/src/lib/workout-model.js isWarmupRow: an explicit phase wins over the
// legacy boolean.
func isWarmup(s core.Obj) bool {
	phase := ""
	if v, ok := s["phase"].(string); ok {
		phase = strings.ToLower(strings.TrimSpace(v))
	}
	if phase != "" {
		return phase == "warmup" || phase == "warm-up" || phase == "warm_up"
	}
	return s["warmup"] == true
}

func epley(w, r float64) float64 { return w * (1 + math.Min(r, repCap)/30) }

func round1(n float64) float64 { return math.Round(n*10) / 10 }

// median is the upper median of the finite values, or nil.
func median(list []float64) any {
	a := make([]float64, 0, len(list))
	for _, n := range list {
		if !math.IsNaN(n) && !math.IsInf(n, 0) {
			a = append(a, n)
		}
	}
	if len(a) == 0 {
		return nil
	}
	sort.Float64s(a)
	return a[len(a)/2]
}

func isoDaysAgo(days int) string {
	return time.Now().AddDate(0, 0, -days).UTC().Format("2006-01-02")
}

func participantOf(S core.Obj) *participant {
	since := isoDaysAgo(weeksStrength * 7)
	sinceFreq := isoDaysAgo(weeksFrequency * 7)
	toKg := 1.0
	if core.Str(S, "unit") == "lb" {
		toKg = lbToKg
	}
	workouts := make([]core.Obj, 0)
	for _, w := range core.Records(S["workouts"]) {
		if d := core.Str(w, "d"); d != "" && d >= since {
			workouts = append(workouts, w)
		}
	}
	if len(workouts) == 0 {
		return nil
	}
	best := map[string]float64{}
	for _, w := range workouts {
		for _, en := range core.Records(w["entries"]) {
			id := core.Str(en, "id")
			if !coachlib.LibraryHas(id) {
				continue
			}
			for _, s := range core.Records(en["sets"]) {
				if !core.Truthy(s["done"]) || isWarmup(s) || !(core.Num(s, "w") > 0) || !(core.Num(s, "r") > 0) {
					continue
				}
				est := epley(core.Num(s, "w")*toKg, core.Num(s, "r"))
				if est > best[id] {
					best[id] = est
				}
			}
		}
	}
	recent := 0
	for _, w := range workouts {
		if core.Str(w, "d") >= sinceFreq {
			recent++
		}
	}
	return &participant{sessionsPerWeek: round1(float64(recent) / weeksFrequency), best: best}
}

var cache struct {
	at   float64
	rows map[string]*participant
}

// Invalidate is invalidate: the next read recomputes. Called by every opt-in change and forget.
func Invalidate() { cache.rows = nil; cache.at = 0 }

// rows is the sharing population, cached for a few minutes.
func rows() map[string]*participant {
	if cache.rows != nil && core.NowMs()-cache.at < cacheMs {
		return cache.rows
	}
	out := map[string]*participant{}
	for _, uid := range ListUserIds() {
		if !IsSharing(uid) {
			continue
		}
		S := ReadState(uid)
		if S == nil {
			continue
		}
		if p := participantOf(S); p != nil {
			out[uid] = p
		}
	}
	cache.at = core.NowMs()
	cache.rows = out
	return out
}

type exerciseRow struct {
	id     string
	name   string
	list   []float64
	median any
	you    any
}

func byExercise(all map[string]*participant) []exerciseRow {
	byID := map[string][]float64{}
	for _, uid := range sortedKeys(all) {
		for id, v := range all[uid].best {
			byID[id] = append(byID[id], v)
		}
	}
	ids := make([]string, 0, len(byID))
	for id := range byID {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	out := make([]exerciseRow, 0, len(ids))
	for _, id := range ids {
		list := byID[id]
		if len(list) < MinPeople {
			continue
		}
		out = append(out, exerciseRow{id: id, name: coachlib.LibraryName(id), list: list})
	}
	return out
}

func sortedKeys(m map[string]*participant) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// ComputeCohort is everything the sheet shows, in the requester's unit.
func ComputeCohort(uid string) core.Obj {
	if !IsSharing(uid) {
		return core.Obj{"ok": false, "enabled": true, "sharing": false}
	}
	all := rows()
	people := len(all)
	if people < MinPeople {
		return core.Obj{"ok": false, "enabled": true, "sharing": true, "people": float64(people), "minPeople": float64(MinPeople)}
	}

	me := all[uid]
	S := ReadState(uid)
	unit := "kg"
	if core.Str(S, "unit") == "lb" {
		unit = "lb"
	}
	out := func(v any) any {
		if v == nil {
			return nil
		}
		n, _ := v.(float64)
		if unit == "lb" {
			return round1(n / lbToKg)
		}
		return round1(n)
	}

	exercises := byExercise(all)
	for i := range exercises {
		x := &exercises[i]
		x.median = median(x.list)
		if me != nil {
			if v, ok := me.best[x.id]; ok {
				x.you = v
			}
		}
	}
	sort.SliceStable(exercises, func(i, j int) bool {
		a, b := exercises[i], exercises[j]
		if len(a.list) != len(b.list) {
			return len(a.list) > len(b.list)
		}
		return strings.Compare(a.name, b.name) < 0
	})
	if len(exercises) > MaxExercises {
		exercises = exercises[:MaxExercises]
	}

	// Where the requester stands: for each listed exercise they trained, the share of the *other*
	// participants whose best is at or below theirs, averaged.
	ranks := make([]float64, 0, len(exercises))
	for _, x := range exercises {
		you, ok := x.you.(float64)
		if !ok {
			continue
		}
		others := len(x.list) - 1
		if others <= 0 {
			continue
		}
		below := 0
		for _, v := range x.list {
			if v <= you {
				below++
			}
		}
		ranks = append(ranks, float64(below-1)/float64(others))
	}
	var rankPct any
	if len(ranks) > 0 {
		sum := 0.0
		for _, r := range ranks {
			sum += r
		}
		rankPct = math.Round(sum / float64(len(ranks)) * 100)
	}

	listed := make(core.Arr, 0, len(exercises))
	for _, x := range exercises {
		listed = append(listed, core.Obj{
			"id": x.id, "name": x.name, "people": float64(len(x.list)),
			"median": out(x.median), "you": out(x.you),
		})
	}
	you := 0.0
	if me != nil {
		you = me.sessionsPerWeek
	}
	return core.Obj{
		"ok": true, "enabled": true, "sharing": true, "people": float64(people),
		"minPeople": float64(MinPeople), "unit": unit,
		"sessionsPerWeek": core.Obj{"median": median(sessions(all)), "you": you},
		"exercises":       listed,
		"rankPct":         rankPct,
	}
}

func sessions(all map[string]*participant) []float64 {
	list := make([]float64, 0, len(all))
	for _, uid := range sortedKeys(all) {
		list = append(list, all[uid].sessionsPerWeek)
	}
	return list
}

// CohortForPayload is the compact form a prompt gets — kg regardless of the requester's unit, or
// nil.
func CohortForPayload(uid string) (out core.Obj) {
	// The JS wraps this in try/catch: a broken state file must cost a cohort, not a job.
	defer func() {
		if recover() != nil {
			out = nil
		}
	}()
	if !core.Truthy(coachconfig.Load()["community"]) || !IsSharing(uid) {
		return nil
	}
	all := rows()
	if len(all) < MinPeople {
		return nil
	}
	me := all[uid]
	exercises := byExercise(all)
	for i := range exercises {
		x := &exercises[i]
		x.median = median(x.list)
		if me != nil {
			if v, ok := me.best[x.id]; ok {
				x.you = v
			}
		}
	}
	sort.SliceStable(exercises, func(i, j int) bool {
		a, b := exercises[i], exercises[j]
		aYou, bYou := a.you != nil, b.you != nil
		if aYou != bYou {
			return bYou
		}
		return strings.Compare(a.name, b.name) < 0
	})
	if len(exercises) > MaxExercises {
		exercises = exercises[:MaxExercises]
	}
	listed := make(core.Arr, 0, len(exercises))
	for _, x := range exercises {
		var you any
		if v, ok := x.you.(float64); ok {
			you = round1(v)
		}
		m, _ := x.median.(float64)
		listed = append(listed, core.Obj{"id": x.id, "name": x.name, "median": round1(m), "you": you})
	}
	you := 0.0
	if me != nil {
		you = me.sessionsPerWeek
	}
	return core.Obj{
		"unit": "kg", "people": float64(len(all)),
		"sessionsPerWeek": core.Obj{"median": median(sessions(all)), "you": you},
		"exercises":       listed,
	}
}
