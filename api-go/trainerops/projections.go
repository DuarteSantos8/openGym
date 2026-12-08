// What a trainer or gym lead gets to read of a member: one projection per category, built from the
// member's state document on the server and never the document itself (docs/TRAINERS.md, "What a
// trainer sees"). Ported from api/trainers/projections.js. Pure: no server, no file.
//
//	Summarize(S, levels, opts)   one row of the member list: last workout, streak, this week, flags
//	Project(S, levels, opts)     the member detail: only the categories `levels` lets through
//
// `levels` is permissions.js levelsFor(): { metrics: 'view', workouts: 'off', ... }. A category at
// 'off' is simply absent from the answer, so nothing here can leak what was not granted. Media
// references, photo hashes and notes are stripped from workouts unless their own category is on.
package trainerops

import (
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"app/coachkit"
	"app/core"
	"app/nudge"
	"app/queue"
	"app/scopes"
)

const dayMs = 86400000

// isISO is projections.js's isISO: a YYYY-MM-DD shape, no calendar check.
func isISO(d string) bool {
	if len(d) != 10 || d[4] != '-' || d[7] != '-' {
		return false
	}
	for i := 0; i < 10; i++ {
		if i == 4 || i == 7 {
			continue
		}
		if d[i] < '0' || d[i] > '9' {
			return false
		}
	}
	return true
}

// toNumber is JavaScript's +v: NaN when the value is not numeric.
func toNumber(v any) float64 {
	switch x := v.(type) {
	case nil:
		return 0
	case float64:
		return x
	case string:
		s := strings.TrimSpace(x)
		if s == "" {
			return 0
		}
		n, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return math.NaN()
		}
		return n
	case bool:
		if x {
			return 1
		}
		return 0
	}
	return math.NaN()
}

// num is projections.js's num: +v when finite, else 0.
func num(v any) float64 {
	n := toNumber(v)
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return 0
	}
	return n
}

// jsRound is JavaScript's Math.round (half up, also for negatives).
func jsRound(n float64) float64 { return math.Floor(n + 0.5) }

// truncate is String.prototype.slice(0, n) for the strings a document carries.
func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

// on is `!!levels && levels[cat] && levels[cat] !== 'off'`.
func on(levels core.Obj, cat string) bool {
	v := levels[cat]
	return core.Truthy(v) && v != "off"
}

// sharedOf is Object.keys(levels).filter(c => on(levels, c)), in the shared category order with
// any unknown key last: a Go map has no insertion order, the app's levels always do.
func sharedOf(levels core.Obj) core.Arr {
	out := core.Arr{}
	seen := map[string]bool{}
	for _, c := range scopes.CategoryIDs {
		if on(levels, c) {
			out = append(out, c)
			seen[c] = true
		}
	}
	extra := make([]string, 0, len(levels))
	for c := range levels {
		if !seen[c] && on(levels, c) {
			extra = append(extra, c)
		}
	}
	sort.Strings(extra)
	for _, c := range extra {
		out = append(out, c)
	}
	return out
}

// Calendar maths on ISO dates at UTC noon, like nudge.js: no zone or DST edge moves a day.
func msOf(iso string) float64 {
	t, err := time.Parse("2006-01-02T15:04:05Z07:00", iso+"T12:00:00Z")
	if err != nil {
		return math.NaN()
	}
	return float64(t.UnixMilli())
}

func isoAt(t float64) string {
	return time.UnixMilli(int64(t)).UTC().Format("2006-01-02")
}

// AddDays is addDays(d, n).
func AddDays(d string, n int) string {
	t := msOf(d)
	if math.IsNaN(t) {
		return ""
	}
	return isoAt(t + float64(n)*dayMs)
}

// DaysBetween is daysBetween(a, b): b minus a, in days.
func DaysBetween(a, b string) int {
	return int(jsRound((msOf(b) - msOf(a)) / dayMs))
}

// WeekOf is weekOf: the first day of the week `d` falls in, Monday, or Sunday/Saturday for a
// profile that starts weeks then.
func WeekOf(d string, S core.Obj) string {
	start := coachkit.WeekStartOf(S)
	t := msOf(d)
	if math.IsNaN(t) {
		return ""
	}
	wd := int(time.UnixMilli(int64(t)).UTC().Weekday())
	return AddDays(d, -((wd - start + 7) % 7))
}

/* ---------- workouts, the numbers ---------- */

func isWarm(s core.Obj) bool {
	if phase := core.Text(s["phase"]); phase == "warmup" {
		return true
	}
	if s["phase"] == nil {
		b, _ := s["warmup"].(bool)
		return b
	}
	return false
}

func sideVol(x core.Obj) float64 {
	if core.Truthy(x["done"]) {
		return num(x["w"]) * num(x["r"])
	}
	return 0
}

func setVolume(s core.Obj) float64 {
	if isWarm(s) {
		return 0
	}
	if sides := core.Sub(s, "sides"); sides != nil {
		return sideVol(core.Sub(sides, "L")) + sideVol(core.Sub(sides, "R"))
	}
	if core.Truthy(s["done"]) {
		return num(s["w"]) * num(s["r"])
	}
	return 0
}

func setDone(s core.Obj) float64 {
	if isWarm(s) {
		return 0
	}
	if sides := core.Sub(s, "sides"); sides != nil {
		var n float64
		if core.Truthy(core.Sub(sides, "L")["done"]) {
			n++
		}
		if core.Truthy(core.Sub(sides, "R")["done"]) {
			n++
		}
		return n
	}
	if core.Truthy(s["done"]) {
		return 1
	}
	return 0
}

// asObj is `x && typeof x === 'object' && !Array.isArray(x) ? x : {}`.
func asObj(v any) core.Obj {
	if o, ok := v.(core.Obj); ok {
		return o
	}
	return core.Obj{}
}

func entriesOf(w core.Obj) []core.Obj { return core.Records(w["entries"]) }

// WorkoutVolume is workoutVolume: the kilos moved, warm-ups left out.
func WorkoutVolume(w core.Obj) float64 {
	var v float64
	for _, e := range entriesOf(w) {
		for _, s := range core.Records(e["sets"]) {
			v += setVolume(s)
		}
	}
	return jsRound(v)
}

// WorkoutSets is workoutSets: the working sets ticked off.
func WorkoutSets(w core.Obj) float64 {
	var n float64
	for _, e := range entriesOf(w) {
		for _, s := range core.Records(e["sets"]) {
			n += setDone(s)
		}
	}
	return n
}

// minutesOf is minutes(w).
func minutesOf(w core.Obj) any {
	end, start := num(w["end"]), num(w["start"])
	if end > start && start > 0 {
		return jsRound((end - start) / 60000)
	}
	return nil
}

// e1rm is Epley, the same estimate everywhere a single number is wanted.
func e1rm(w, r float64) float64 {
	if r > 0 && w > 0 {
		if r == 1 {
			return w
		}
		return w * (1 + r/30)
	}
	return 0
}

func dated(S core.Obj) []core.Obj {
	ws := make([]core.Obj, 0)
	for _, w := range core.Records(S["workouts"]) {
		if isISO(core.Text(w["d"])) {
			ws = append(ws, w)
		}
	}
	sort.SliceStable(ws, func(i, j int) bool {
		a, b := core.Text(ws[i]["d"]), core.Text(ws[j]["d"])
		if a != b {
			return a > b
		}
		return num(ws[j]["start"]) > num(ws[i]["start"])
	})
	return ws
}

/* ---------- the streak ---------- */

// StreakWeeks is streakWeeks: the app's own walk (coach/core/streak.js), so the trainer's number
// matches the member's phone week for week.
func StreakWeeks(S core.Obj, today string) int {
	return coachkit.StreakWalk(S, today, nil).Current
}

// MissedDays is missedDays: planned days in the last `days` (today left out: it is not over)
// without a workout or a note.
func MissedDays(S core.Obj, today string, days ...int) []string {
	n := 7
	if len(days) > 0 {
		n = days[0]
	}
	doc := shadow(S)
	out := make([]string, 0)
	for i := 1; i <= n; i++ {
		d := AddDays(today, -i)
		if hasWorkoutOn(doc, d) || nudge.ExcusedOn(doc, d) {
			continue
		}
		if queue.EffectiveRoutineID(doc, d) != "" {
			out = append(out, d)
		}
	}
	return out
}

// shadow is `{ ...S, workouts: records(...), routines: records(...) }`: a shallow copy the queue
// and nudge helpers can read without the lists being re-filtered by them.
func shadow(S core.Obj) core.Obj {
	doc := make(core.Obj, len(S)+2)
	for k, v := range S {
		doc[k] = v
	}
	doc["workouts"] = objsToArr(core.Records(S["workouts"]))
	doc["routines"] = objsToArr(core.Records(S["routines"]))
	return doc
}

func objsToArr(list []core.Obj) core.Arr {
	out := make(core.Arr, len(list))
	for i, o := range list {
		out[i] = o
	}
	return out
}

func hasWorkoutOn(S core.Obj, d string) bool {
	for _, w := range core.Records(S["workouts"]) {
		if core.Text(w["d"]) == d {
			return true
		}
	}
	return false
}

// weekCount is how many sessions this week, against how many days the plan has in it.
func weekCount(S core.Obj, today string) core.Obj {
	start := WeekOf(today, S)
	var done float64
	end := AddDays(start, 6)
	for _, w := range core.Records(S["workouts"]) {
		if d := core.Text(w["d"]); isISO(d) && d >= start && d <= end {
			done++
		}
	}
	doc := shadow(S)
	var planned float64
	for i := 0; i < 7; i++ {
		// An unreadable plan is not counted, as the JS try/catch does.
		if queue.EffectiveRoutineID(doc, AddDays(start, i)) != "" {
			planned++
		}
	}
	return core.Obj{"done": done, "planned": planned}
}

func weightTrend(S core.Obj, today string, days int) core.Obj {
	bw := make([]core.Obj, 0)
	for _, e := range core.Records(S["bodyweight"]) {
		if isISO(core.Text(e["d"])) && num(e["w"]) > 0 {
			bw = append(bw, e)
		}
	}
	if len(bw) == 0 {
		return nil
	}
	sort.SliceStable(bw, func(i, j int) bool { return core.Text(bw[i]["d"]) < core.Text(bw[j]["d"]) })
	last := bw[len(bw)-1]
	from := make([]core.Obj, 0)
	since := AddDays(today, -days)
	for _, e := range bw {
		if d := core.Text(e["d"]); d >= since && d < core.Text(last["d"]) {
			from = append(from, e)
		}
	}
	out := core.Obj{"last": num(last["w"]), "d": last["d"], "delta": nil, "days": float64(days)}
	if len(from) > 0 {
		out["delta"] = jsRound((num(last["w"])-num(from[0]["w"]))*10) / 10
	}
	return out
}

/* ---------- one row of the member list ---------- */

// SummaryOptions are summarize's third argument.
type SummaryOptions struct {
	Today string
	// InactiveDays is the idle days that raise the flag; 0 is the JS default, 7.
	InactiveDays int
	// Pending is how many suggestions the member has not answered yet.
	Pending int
}

// Summarize is summarize: last workout, streak, this week and the flags, each only where its
// category is shared.
func Summarize(S core.Obj, levels core.Obj, o SummaryOptions) core.Obj {
	out := core.Obj{"shares": sharedOf(levels), "flags": core.Arr{}}
	if S == nil {
		return out
	}
	inactiveDays := o.InactiveDays
	if inactiveDays == 0 {
		inactiveDays = 7
	}
	if on(levels, "metrics") {
		ws := dated(S)
		var last core.Obj
		if len(ws) > 0 {
			last = ws[0]
			out["lastWorkout"] = last["d"]
		} else {
			out["lastWorkout"] = nil
		}
		out["streak"] = float64(StreakWeeks(S, o.Today))
		out["week"] = weekCount(S, o.Today)
		since4 := AddDays(o.Today, -27)
		var recent float64
		for _, w := range ws {
			if d := core.Text(w["d"]); d >= since4 && d <= o.Today {
				recent++
			}
		}
		out["perWeek"] = jsRound(recent/4*10) / 10
		if missed := MissedDays(S, o.Today); len(missed) > 0 {
			out["flags"] = append(out["flags"].(core.Arr), core.Obj{"kind": "missed", "n": float64(len(missed)), "days": stringsOf(missed)})
		}
		prs := prNames(ws, AddDays(o.Today, -6))
		if len(prs) > 0 {
			flag := core.Obj{"kind": "pr", "n": float64(len(prs))}
			if on(levels, "workouts") {
				ex := prs
				if len(ex) > 5 {
					ex = ex[:5]
				}
				flag["ex"] = stringsOf(ex)
			}
			out["flags"] = append(out["flags"].(core.Arr), flag)
		}
		idle := -1
		if last != nil {
			idle = DaysBetween(core.Text(last["d"]), o.Today)
			if idle >= inactiveDays {
				out["flags"] = append(out["flags"].(core.Arr), core.Obj{"kind": "inactive", "days": float64(idle)})
			}
			out["idleDays"] = float64(idle)
		} else {
			out["idleDays"] = nil
		}
	}
	if on(levels, "bodyweight") {
		if tr := weightTrend(S, o.Today, 14); tr != nil {
			out["weight"] = tr
			if delta, ok := tr["delta"].(float64); ok && math.Abs(delta) >= 1 {
				out["flags"] = append(out["flags"].(core.Arr), core.Obj{"kind": "weight", "delta": delta, "days": tr["days"]})
			}
		}
	}
	if o.Pending > 0 {
		out["flags"] = append(out["flags"].(core.Arr), core.Obj{"kind": "pending", "n": float64(o.Pending)})
	}
	if S["unit"] == "lb" {
		out["unit"] = "lb"
	} else {
		out["unit"] = "kg"
	}
	return out
}

// prNames is the distinct PR names in workouts on or after `since`, first-seen order.
func prNames(ws []core.Obj, since string) []string {
	out := make([]string, 0)
	seen := map[string]bool{}
	for _, w := range ws {
		if core.Text(w["d"]) < since {
			continue
		}
		prs, ok := w["prs"].(core.Arr)
		if !ok {
			continue
		}
		for _, x := range prs {
			var name string
			switch v := x.(type) {
			case string:
				name = v
			case float64:
				if math.IsNaN(v) || math.IsInf(v, 0) {
					continue
				}
				name = core.JSNumber(v)
			default:
				continue
			}
			if !seen[name] {
				seen[name] = true
				out = append(out, name)
			}
		}
	}
	return out
}

func stringsOf(list []string) core.Arr {
	out := make(core.Arr, len(list))
	for i, s := range list {
		out[i] = s
	}
	return out
}

/* ---------- the detail ---------- */

var setKeys = []string{"w", "r", "done", "phase", "warmup", "rpe", "rir", "t", "dist", "kind"}

func cleanSet(s core.Obj) core.Obj {
	o := core.Obj{}
	for _, k := range setKeys {
		v, ok := s[k]
		if !ok {
			continue
		}
		switch v.(type) {
		case core.Obj, core.Arr:
			// an object (null excepted) never travels
		default:
			o[k] = v
		}
	}
	if sides, ok := s["sides"].(core.Obj); ok {
		out := core.Obj{}
		for _, side := range []string{"L", "R"} {
			x, ok := sides[side].(core.Obj)
			if !ok {
				continue
			}
			y := core.Obj{"done": core.Truthy(x["done"])}
			if v, ok := x["w"]; ok {
				y["w"] = v
			}
			if v, ok := x["r"]; ok {
				y["r"] = v
			}
			out[side] = y
		}
		o["sides"] = out
	}
	return o
}

func byOf(b core.Obj) core.Obj {
	if b != nil && core.Str(b, "kind") == "trainer" {
		return core.Obj{"kind": "trainer", "id": truncate(core.Str(b, "id"), 64),
			"name": truncate(core.Str(b, "name"), 60), "at": num(b["at"])}
	}
	return nil
}

// CleanWorkout is cleanWorkout: a workout without media, photos and (unless notes are shared)
// notes.
func CleanWorkout(w core.Obj, notes bool) core.Obj {
	entries := make(core.Arr, 0)
	for _, e := range entriesOf(w) {
		sets := make(core.Arr, 0)
		for _, s := range core.Records(e["sets"]) {
			sets = append(sets, cleanSet(s))
		}
		x := core.Obj{"id": e["id"], "sets": sets}
		if core.Truthy(e["topW"]) {
			x["topW"] = e["topW"]
		}
		if core.Truthy(e["sg"]) {
			x["sg"] = e["sg"]
		}
		if note := core.Text(e["note"]); notes && note != "" {
			x["note"] = truncate(note, 500)
		}
		entries = append(entries, x)
	}
	out := core.Obj{
		"id":     workoutId(w),
		"d":      w["d"],
		"start":  nullZero(w["start"]),
		"end":    nullZero(w["end"]),
		"name":   truncate(core.Str(w, "name"), 80),
		"prs":    core.Arr{},
		"volume": WorkoutVolume(w),
		"sets":   WorkoutSets(w),
		"mins":   minutesOf(w),
	}
	if id, ok := w["routineId"]; ok && id != nil {
		out["routineId"] = id
	} else {
		out["routineId"] = nil
	}
	out["entries"] = entries
	if prs, ok := w["prs"].(core.Arr); ok {
		names := make(core.Arr, 0, len(prs))
		for _, x := range prs {
			names = append(names, valueString(x))
			if len(names) == 40 {
				break
			}
		}
		out["prs"] = names
	}
	if note := core.Text(w["note"]); notes && note != "" {
		out["note"] = truncate(note, 1000)
	}
	if by := byOf(asObjOrNil(w["_by"])); by != nil {
		out["_by"] = by
	}
	if ed := byOf(asObjOrNil(w["_edit"])); ed != nil {
		out["_edit"] = ed
	}
	return out
}

// workoutId is `w.id ?? `${w.d}|${w.start}“.
func workoutId(w core.Obj) any {
	if id, ok := w["id"]; ok && id != nil {
		return id
	}
	return valueString(w["d"]) + "|" + valueString(w["start"])
}

// nullZero is `num(v) || null`.
func nullZero(v any) any {
	if n := num(v); n != 0 {
		return n
	}
	return nil
}

func asObjOrNil(v any) core.Obj {
	o, _ := v.(core.Obj)
	return o
}

var routineDrop = map[string]bool{"photo": true, "photos": true, "media": true, "video": true,
	"img": true, "sound": true, "sounds": true, "_f": true, "_u": true}

// projectRoutine is projections.js's cleanRoutine: a routine without its media.
func projectRoutine(r core.Obj) core.Obj {
	o := core.Obj{}
	for k, v := range r {
		if !routineDrop[k] {
			o[k] = v
		}
	}
	ex := make(core.Arr, 0)
	for _, e := range core.Records(r["ex"]) {
		x := core.Obj{}
		for k, v := range e {
			if !routineDrop[k] {
				x[k] = v
			}
		}
		ex = append(ex, x)
	}
	o["ex"] = ex
	return o
}

// cleanCustom is a custom exercise's name and muscles, never its photo or video.
func cleanCustom(c core.Obj) core.Obj {
	o := core.Obj{"id": c["id"], "name": truncate(core.Str(c, "name"), 80)}
	if m, ok := c["muscles"].(core.Arr); ok {
		if len(m) > 12 {
			m = m[:12]
		}
		o["muscles"] = m
	}
	if core.Truthy(c["equip"]) {
		o["equip"] = c["equip"]
	}
	return o
}

// CustomNames is customNames: names for the custom exercises a projection mentions, so the
// trainer sees words, not ids.
func CustomNames(S core.Obj, ids []string) core.Arr {
	want := make(map[string]bool, len(ids))
	for _, id := range ids {
		want[id] = true
	}
	out := make(core.Arr, 0)
	for _, c := range core.Records(S["customEx"]) {
		if want[valueString(c["id"])] {
			out = append(out, cleanCustom(c))
		}
	}
	return out
}

// stats is weekly numbers for the overview: sessions (metrics) and, with workouts, volume and the
// best e1RM lifts.
func stats(S core.Obj, levels core.Obj, today string, weeks int) core.Obj {
	ws := dated(S)
	first := WeekOf(AddDays(today, -7*(weeks-1)), S)
	withVolume := on(levels, "workouts")
	rows := make(core.Arr, weeks)
	for i := 0; i < weeks; i++ {
		row := core.Obj{"week": AddDays(first, 7*i), "sessions": float64(0)}
		if withVolume {
			row["volume"] = float64(0)
		}
		rows[i] = row
	}
	for _, w := range ws {
		d := core.Text(w["d"])
		if d < first || d > today {
			continue
		}
		i := int(math.Floor(float64(DaysBetween(first, WeekOf(d, S))) / 7))
		if i < 0 || i >= weeks {
			continue
		}
		row := rows[i].(core.Obj)
		row["sessions"] = row["sessions"].(float64) + 1
		if withVolume {
			row["volume"] = row["volume"].(float64) + WorkoutVolume(w)
		}
	}
	out := core.Obj{"weeks": rows}
	if withVolume {
		// Best estimated 1RM per exercise in the last 120 days against the 120 before.
		best := map[string]core.Obj{}
		order := make([]string, 0)
		cut, cut2 := AddDays(today, -120), AddDays(today, -240)
		for _, w := range ws {
			d := core.Text(w["d"])
			if d < cut2 {
				continue
			}
			for _, e := range entriesOf(w) {
				id := valueString(e["id"])
				for _, s := range core.Records(e["sets"]) {
					if isWarm(s) || !core.Truthy(s["done"]) {
						continue
					}
					v := e1rm(num(s["w"]), num(s["r"]))
					if v == 0 {
						continue
					}
					b, ok := best[id]
					if !ok {
						b = core.Obj{"id": e["id"], "now": float64(0), "before": float64(0), "n": float64(0)}
						best[id] = b
						order = append(order, id)
					}
					if d >= cut {
						b["now"] = math.Max(b["now"].(float64), v)
						b["n"] = b["n"].(float64) + 1
					} else {
						b["before"] = math.Max(b["before"].(float64), v)
					}
				}
			}
		}
		kept := make([]core.Obj, 0, len(order))
		for _, id := range order {
			if b := best[id]; b["now"].(float64) > 0 {
				kept = append(kept, b)
			}
		}
		sort.SliceStable(kept, func(i, j int) bool { return kept[i]["n"].(float64) > kept[j]["n"].(float64) })
		if len(kept) > 6 {
			kept = kept[:6]
		}
		lifts := make(core.Arr, 0, len(kept))
		for _, b := range kept {
			l := core.Obj{"e1rm": jsRound(b["now"].(float64)*10) / 10}
			if id, ok := b["id"]; ok && id != nil {
				l["id"] = id
			}
			if before := b["before"].(float64); before != 0 {
				l["before"] = jsRound(before*10) / 10
			} else {
				l["before"] = nil
			}
			lifts = append(lifts, l)
		}
		out["lifts"] = lifts
	}
	return out
}

/* ---------- progress photos ---------- */

func isHash(s string) bool {
	if len(s) != 64 {
		return false
	}
	for i := 0; i < 64; i++ {
		c := s[i]
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

var stillMimes = map[string]bool{"image/jpeg": true, "image/png": true, "image/webp": true}

func stillRef(m core.Obj) bool {
	return m != nil && isHash(core.Str(m, "hash")) && stillMimes[core.Str(m, "mime")]
}

func dims(m core.Obj) core.Obj {
	o := core.Obj{}
	if w := num(m["width"]); w > 0 {
		o["width"] = w
	}
	if h := num(m["height"]); h > 0 {
		o["height"] = h
	}
	return o
}

// ProgressPhotos is progressPhotos: what the `photos` category covers, oldest first. Stills filed
// under a day (dayPhotos, keyed by hash) and stills on a workout. Never a form video, a custom
// exercise's picture, a sound or the profile picture: those are not progress photos and stay the
// member's own.
func ProgressPhotos(S core.Obj) core.Arr {
	out := make(core.Arr, 0)
	seen := map[string]bool{}
	add := func(m core.Obj, d string, extra core.Obj) {
		h := core.Str(m, "hash")
		if seen[h] {
			return
		}
		seen[h] = true
		item := core.Obj{"hash": h, "d": d}
		for k, v := range dims(m) {
			item[k] = v
		}
		for k, v := range extra {
			item[k] = v
		}
		out = append(out, item)
	}
	var dayPhotos core.Obj
	if m, ok := S["dayPhotos"].(core.Obj); ok {
		dayPhotos = m
	}
	keys := make([]string, 0, len(dayPhotos))
	for h := range dayPhotos {
		keys = append(keys, h)
	}
	sort.Strings(keys)
	for _, h := range keys {
		e, ok := dayPhotos[h].(core.Obj)
		if !ok {
			continue
		}
		m, ok := e["m"].(core.Obj)
		if !ok || !isISO(core.Str(e, "d")) || !stillRef(m) || core.Str(m, "hash") != h {
			continue
		}
		add(m, core.Str(e, "d"), nil)
	}
	for _, w := range core.Records(S["workouts"]) {
		d := core.Str(w, "d")
		if !isISO(d) {
			continue
		}
		for _, m := range core.Records(w["media"]) {
			if stillRef(m) {
				add(m, d, core.Obj{"workoutId": valueString(workoutId(w))})
			}
		}
	}
	sorted := out
	sort.SliceStable(sorted, func(i, j int) bool {
		return core.Text(sorted[i].(core.Obj)["d"]) < core.Text(sorted[j].(core.Obj)["d"])
	})
	return sorted
}

/* ---------- the member detail ---------- */

// ProjectOptions are project's third argument.
type ProjectOptions struct {
	Today string
	// Before pages the workouts (an ISO date, exclusive); "" is the JS null.
	Before string
	// Limit caps the workouts; 0 is the JS default, 20.
	Limit int
	// Nutrition is the member's nutrition summary, when the caller could read one.
	Nutrition any
}

// Project is project: the member detail. Every key in the answer is one category; `shared` lists
// them.
func Project(S core.Obj, levels core.Obj, o ProjectOptions) core.Obj {
	out := core.Obj{"shared": sharedOf(levels), "unit": "kg"}
	if S["unit"] == "lb" {
		out["unit"] = "lb"
	}
	if S == nil {
		return out
	}
	limit := o.Limit
	if limit == 0 {
		limit = 20
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 100 {
		limit = 100
	}
	exIds := map[string]bool{}
	exOrder := make([]string, 0)
	note := func(id any) {
		k := valueString(id)
		if !exIds[k] {
			exIds[k] = true
			exOrder = append(exOrder, k)
		}
	}
	if on(levels, "metrics") {
		metrics := Summarize(S, levels, SummaryOptions{Today: o.Today})
		metrics["stats"] = stats(S, levels, o.Today, 8)
		out["metrics"] = metrics
	}
	if on(levels, "workouts") {
		all := make([]core.Obj, 0)
		for _, w := range dated(S) {
			if o.Before == "" || core.Text(w["d"]) < o.Before {
				all = append(all, w)
			}
		}
		page := all
		if len(page) > limit {
			page = page[:limit]
		}
		notes := on(levels, "notes")
		list := make(core.Arr, 0, len(page))
		for _, w := range page {
			list = append(list, CleanWorkout(w, notes))
			for _, e := range core.Records(w["entries"]) {
				note(e["id"])
			}
		}
		if metrics, ok := out["metrics"].(core.Obj); ok {
			if st, ok := metrics["stats"].(core.Obj); ok {
				if lifts, ok := st["lifts"].(core.Arr); ok {
					for _, l := range lifts {
						note(asObj(l)["id"])
					}
				}
			}
		}
		var next any
		if len(all) > len(page) && len(page) > 0 {
			next = page[len(page)-1]["d"]
		}
		out["workouts"] = core.Obj{"list": list, "next": next}
	}
	if on(levels, "plans") {
		routines := make(core.Arr, 0)
		for _, r := range core.Records(S["routines"]) {
			if id := r["id"]; id == nil {
				continue
			}
			clean := projectRoutine(r)
			routines = append(routines, clean)
			for _, e := range core.Records(clean["ex"]) {
				note(e["id"])
			}
		}
		horizon := AddDays(o.Today, 28)
		from := AddDays(o.Today, -7)
		dayPlan := core.Obj{}
		for d, v := range asObj(S["dayPlan"]) {
			if isISO(d) && d >= from && d <= horizon {
				dayPlan[d] = v
			}
		}
		plans := core.Obj{
			"routines":  routines,
			"week":      asObj(S["week"]),
			"dayPlan":   dayPlan,
			"weekStart": float64(coachkit.WeekStartOf(S)),
		}
		if core.Truthy(S["queue"]) {
			plans["queue"] = S["queue"]
		}
		if core.Truthy(S["rotation"]) {
			plans["rotation"] = S["rotation"]
		}
		if core.Truthy(S["schedule"]) {
			plans["schedule"] = S["schedule"]
		}
		out["plans"] = plans
	}
	if on(levels, "bodyweight") {
		entries := make([]core.Obj, 0)
		for _, e := range core.Records(S["bodyweight"]) {
			if isISO(core.Str(e, "d")) {
				entries = append(entries, e)
			}
		}
		sort.SliceStable(entries, func(i, j int) bool { return core.Text(entries[i]["d"]) < core.Text(entries[j]["d"]) })
		if len(entries) > 400 {
			entries = entries[len(entries)-400:]
		}
		list := make(core.Arr, 0, len(entries))
		for _, e := range entries {
			x := core.Obj{"d": e["d"], "w": num(e["w"])}
			if by := byOf(asObjOrNil(e["_by"])); by != nil {
				x["_by"] = by
			}
			list = append(list, x)
		}
		bw := core.Obj{"entries": list}
		if target := num(S["targetW"]); target != 0 {
			bw["targetW"] = target
		}
		if rate, ok := S["rateGoal"].(core.Obj); ok {
			bw["rateGoal"] = rate
		}
		out["bodyweight"] = bw
	}
	if on(levels, "measurements") {
		entries := make([]core.Obj, 0)
		for _, e := range core.Records(S["measurements"]) {
			if isISO(core.Str(e, "d")) {
				entries = append(entries, e)
			}
		}
		sort.SliceStable(entries, func(i, j int) bool { return core.Text(entries[i]["d"]) < core.Text(entries[j]["d"]) })
		if len(entries) > 200 {
			entries = entries[len(entries)-200:]
		}
		notes := on(levels, "notes")
		list := make(core.Arr, 0, len(entries))
		for _, e := range entries {
			// A check-in's own note (v1.4.5) is a note: it goes along only when notes are shared.
			rest := core.Obj{}
			for k, v := range e {
				switch k {
				case "t", "_ts", "_f", "_u", "note":
				default:
					rest[k] = v
				}
			}
			if n := core.Text(e["note"]); notes && n != "" {
				rest["note"] = truncate(n, 500)
			}
			list = append(list, rest)
		}
		custom := make(core.Arr, 0)
		for _, c := range core.Records(S["customMeasurements"]) {
			x := core.Obj{"id": c["id"], "name": truncate(core.Str(c, "name"), 60)}
			if core.Truthy(c["unit"]) {
				x["unit"] = c["unit"]
			}
			custom = append(custom, x)
		}
		out["measurements"] = core.Obj{"entries": list, "custom": custom}
	}
	if on(levels, "notes") {
		days := core.Obj{}
		from := AddDays(o.Today, -90)
		for d, v := range asObj(S["dayNotes"]) {
			n, ok := v.(core.Obj)
			if !isISO(d) || !ok || d < from {
				continue
			}
			x := core.Obj{}
			if tag := core.Truthy(n["tag"]); tag {
				x["tag"] = truncate(core.Text(n["tag"]), 20)
			}
			if text := core.Truthy(n["text"]); text {
				x["text"] = truncate(core.Text(n["text"]), 500)
			}
			days[d] = x
		}
		out["notes"] = core.Obj{"days": days}
	}
	if on(levels, "photos") {
		// The newest 60, as references only: the bytes come through GET /api/trainer/member/photo,
		// which checks the same grant again for every single file.
		ph := ProgressPhotos(S)
		items := make(core.Arr, 0)
		last := any(nil)
		if len(ph) > 0 {
			last = asObj(ph[len(ph)-1])["d"]
			from := len(ph) - 60
			if from < 0 {
				from = 0
			}
			for i := len(ph) - 1; i >= from; i-- {
				items = append(items, ph[i])
			}
		}
		out["photos"] = core.Obj{"count": float64(len(ph)), "last": last, "items": items}
	}
	if on(levels, "nutrition") {
		if o.Nutrition != nil {
			out["nutrition"] = o.Nutrition
		} else {
			out["nutrition"] = core.Obj{"status": "not-linked"}
		}
	}
	out["customEx"] = CustomNames(S, exOrder)
	return out
}

// valueString is JavaScript's String() for the values a document holds.
func valueString(v any) string {
	switch x := v.(type) {
	case nil:
		return "undefined"
	case string:
		return x
	case float64:
		return core.JSNumber(x)
	case bool:
		return strconv.FormatBool(x)
	}
	return "[object Object]"
}
