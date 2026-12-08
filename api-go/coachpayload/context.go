package coachpayload

import (
	"math"
	"regexp"
	"sort"
	"time"

	"app/coachlib"
	"app/core"
)

// What the Coach knows beyond the plan and the log: the newer things the app keeps track of.
// Each block is built here, from the synced state, field by field like the rest of the payload
// (an allowlist: nothing is spread, every number is bounded), and each one is small on purpose.
// No clock is read: `now` is handed in (epoch ms), so the server, the phone and the tests agree.

const dayMs = 86400000

// isWarm is context.js's isWarm, the mirror of the frontend's isWarmupRow.
func isWarm(s any) bool { return IsWarmupSet(s) }

// doneWork is a done set, a warm-up never counting, with the per-side rows the app writes.
func doneWork(s any) bool {
	o := obj(s)
	if o == nil || isWarm(s) {
		return false
	}
	if b, ok := o["done"].(bool); ok && b {
		return true
	}
	if sides := core.Sub(o, "sides"); sides != nil {
		return core.Bool(core.Sub(sides, "L"), "done") || core.Bool(core.Sub(sides, "R"), "done")
	}
	return false
}

// MaxMuscles is MAX_MUSCLES.
const MaxMuscles = 24

// MuscleLoad is muscleLoad: work sets per target muscle (the catalogue's `tg`), over the last
// four weeks from `now`. `{muscle, sets7d, weeklyAvg, sets72h, daysSince}`, the most trained
// first; muscles not trained in four weeks are left out (absence is the signal).
func MuscleLoad(S core.Obj, now float64) core.Arr {
	end := now
	if end == 0 || math.IsNaN(end) || math.IsInf(end, 0) {
		end = core.NowMs()
	}
	from28, from7, from3, today := iso(end-28*dayMs), iso(end-7*dayMs), iso(end-3*dayMs), iso(end)
	custom := map[string]core.Obj{}
	for _, c := range core.Records(list(S["customEx"])) {
		if id, ok := c["id"].(string); ok {
			custom[id] = c
		}
	}
	type load struct {
		muscle                   string
		sets7d, sets28d, sets72h int
		last                     string
	}
	by := map[string]*load{}
	order := []string{}
	for _, x := range list(S["workouts"]) {
		w := obj(x)
		if w == nil {
			continue
		}
		d := ""
		if s, ok := w["d"].(string); ok {
			d = jsSlice(s, 10)
		}
		if d == "" || d < from28 || d > today {
			continue
		}
		for _, y := range list(w["entries"]) {
			en := obj(y)
			if en == nil {
				continue
			}
			var lib *coachlib.Exercise
			if id, ok := en["id"].(string); ok {
				lib = coachlib.LibByID[id]
			}
			muscle := ""
			if lib != nil {
				muscle = lib.TG
			}
			if muscle == "" {
				if c, ok := custom[core.Str(en, "id")]; ok {
					if bp, ok := c["bp"].(string); ok {
						muscle = jsSlice(bp, 40)
					}
				}
			}
			if muscle == "" || (lib != nil && lib.BP == "cardio") {
				continue
			}
			n := 0
			for _, s := range list(en["sets"]) {
				if doneWork(s) {
					n++
				}
			}
			if n == 0 {
				continue
			}
			m := by[muscle]
			if m == nil {
				m = &load{muscle: muscle}
				by[muscle] = m
				order = append(order, muscle)
			}
			m.sets28d += n
			if d >= from7 {
				m.sets7d += n
			}
			if d >= from3 {
				m.sets72h += n
			}
			if d > m.last {
				m.last = d
			}
		}
	}
	rows := make([]*load, 0, len(order))
	for _, k := range order {
		rows = append(rows, by[k])
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].sets28d != rows[j].sets28d {
			return rows[i].sets28d > rows[j].sets28d
		}
		return rows[i].muscle < rows[j].muscle
	})
	if len(rows) > MaxMuscles {
		rows = rows[:MaxMuscles]
	}
	out := core.Arr{}
	for _, m := range rows {
		out = append(out, core.Obj{
			"muscle":    m.muscle,
			"sets7d":    float64(m.sets7d),
			"weeklyAvg": jsRound((float64(m.sets28d)/4)*10) / 10,
			"sets72h":   float64(m.sets72h),
			"daysSince": math.Max(0, jsRound(daysBetween(today, m.last))),
		})
	}
	return out
}

// daysBetween is the whole days between two ISO days read at UTC noon, as context.js parses them.
func daysBetween(a, b string) float64 {
	ta, errA := time.Parse("2006-01-02T15:04:05Z", a+"T12:00:00Z")
	tb, errB := time.Parse("2006-01-02T15:04:05Z", b+"T12:00:00Z")
	if errA != nil || errB != nil {
		return 0
	}
	return float64(ta.UnixMilli()-tb.UnixMilli()) / dayMs
}

const (
	maxSizes = 16
	maxBells = 40
)

// cleanSizes is cleanSizes: positive sizes under 1000, each once, ascending, cut at max.
func cleanSizes(v any, limit int) core.Arr {
	seen := map[float64]bool{}
	sizes := []float64{}
	for _, x := range list(v) {
		if n, ok := jsNumber(x); ok && n > 0 && n < 1000 && !seen[n] {
			seen[n] = true
			sizes = append(sizes, n)
		}
	}
	sort.Float64s(sizes)
	if len(sizes) > limit {
		sizes = sizes[:limit]
	}
	out := core.Arr{}
	for _, n := range sizes {
		out = append(out, n)
	}
	return out
}

// GymOf is gymOf: the active gym, as far as loading goes: its equipment, the plate sizes it has
// and the dumbbells it owns, in the profile's unit. The gym's name is the person's own text and
// stays home. Null when there is nothing to say.
func GymOf(S core.Obj) core.Obj {
	unit := "kg"
	if S["unit"] == "lb" {
		unit = "lb"
	}
	var prof core.Obj
	if core.Truthy(S["equipFilterOn"]) {
		for _, p := range core.Records(list(S["equipProfiles"])) {
			if sameValue(p["id"], S["activeEquipId"]) {
				prof = p
				break
			}
		}
	}
	equipment := []string{}
	if prof != nil {
		for _, e := range list(prof["equipment"]) {
			if s, ok := e.(string); ok && s != "" {
				equipment = append(equipment, jsSlice(s, 40))
				if len(equipment) == 40 {
					break
				}
			}
		}
	}
	plates := core.Arr{}
	if plateMap := plateMapOf(S, unit); plateMap != nil {
		keys := core.Arr{}
		for _, k := range sortedKeys(plateMap) {
			kn, ok := jsNumber(k)
			if !ok || !(kn > 0) {
				continue
			}
			if v, ok := jsNumber(plateMap[k]); ok && v > 0 {
				keys = append(keys, k)
			}
		}
		plates = cleanSizes(keys, maxSizes)
	}
	bells := core.Arr{}
	if d := core.Sub(core.Sub(S, "dumbbells"), unit); d != nil {
		bells = cleanSizes(d["weights"], maxBells)
	}
	noDumbbells := core.Bool(core.Sub(core.Sub(S, "dumbbells"), "none"), "on")
	if len(equipment) == 0 && len(plates) == 0 && len(bells) == 0 && !noDumbbells {
		return nil
	}
	out := core.Obj{"unit": unit}
	if len(equipment) > 0 {
		out["equipment"] = equipment
	}
	// No list of its own means a standard set (six pairs of each usual size), which is not news.
	if len(plates) > 0 {
		out["plates"] = plates
	}
	if len(bells) > 0 {
		out["dumbbells"] = bells
	}
	if noDumbbells {
		out["noDumbbells"] = true
	}
	return out
}

func plateMapOf(S core.Obj, unit string) core.Obj {
	plates := core.Sub(S, "plates")
	if plates == nil {
		return nil
	}
	return core.Sub(plates, unit)
}

var challengeIDRe = regexp.MustCompile(`^[a-z]{2,20}$`)

// ChallengesOf is challengesOf: this month's goals and which are done, or nil.
func ChallengesOf(S core.Obj, now float64) core.Obj {
	if v, ok := S["monthlyChallenges"].(bool); ok && !v {
		return nil
	}
	challenges := core.Sub(S, "challenges")
	if challenges == nil {
		return nil
	}
	if now == 0 || math.IsNaN(now) || math.IsInf(now, 0) {
		now = core.NowMs()
	}
	month := iso(now)
	if len(month) > 7 {
		month = month[:7]
	}
	m := core.Sub(challenges, month)
	if m == nil {
		return nil
	}
	done := map[string]bool{}
	for _, x := range list(m["done"]) {
		if s, ok := x.(string); ok {
			done[s] = true
		}
	}
	goals := core.Arr{}
	for _, x := range list(m["picked"]) {
		p := obj(x)
		if p == nil {
			continue
		}
		id, ok := p["id"].(string)
		if !ok || !challengeIDRe.MatchString(id) {
			continue
		}
		n, nok := jsNumber(p["n"])
		if !nok || !(n > 0 && n < 1e7) {
			continue
		}
		goal := core.Obj{"id": id, "n": n}
		if u, ok := p["u"].(string); ok && (u == "kg" || u == "lb") {
			goal["u"] = u
		}
		if done[id] {
			goal["done"] = true
		}
		goals = append(goals, goal)
		if len(goals) == 3 {
			break
		}
	}
	if len(goals) == 0 {
		return nil
	}
	return core.Obj{"month": month, "goals": goals}
}

// ---------- v1.4.5: records, measurements, health, rotation (coach-146) ----------

// MaxRecords is MAX_RECORDS.
const MaxRecords = 10

// e1rm is Epley, the formula the Stats screen uses; only sets of 1 to 12 reps.
func e1rm(w, r float64) float64 {
	if w > 0 && r >= 1 && r <= 12 {
		if r == 1 {
			return w
		}
		return w * (1 + r/30)
	}
	return 0
}

func r1(v float64) float64 { return jsRound(v*10) / 10 }

// RecordsOf is recordsOf: estimated one-rep maxes of the most trained loaded lifts over the last
// 12 weeks: the best ever logged, the best of the last 4 weeks and of the 8 weeks before, so "am
// I getting stronger?" has numbers.
func RecordsOf(S core.Obj, now float64) core.Arr {
	t := now
	if t == 0 || math.IsNaN(t) || math.IsInf(t, 0) {
		t = core.NowMs()
	}
	recentFrom, windowFrom := iso(t-28*dayMs), iso(t-84*dayMs)
	type rec struct {
		best, recent, before float64
		bestOn               string
		n                    int
	}
	by := map[string]*rec{}
	order := []string{}
	for _, x := range list(S["workouts"]) {
		w := obj(x)
		if w == nil {
			continue
		}
		d := ""
		if s, ok := w["d"].(string); ok {
			d = jsSlice(s, 10)
		}
		if d == "" {
			continue
		}
		for _, y := range list(w["entries"]) {
			en := obj(y)
			id, ok := en["id"].(string)
			if !ok {
				continue
			}
			top := 0.0
			for _, z := range list(en["sets"]) {
				s := obj(z)
				if !doneWork(s) {
					continue
				}
				r := s["r"]
				if r == nil {
					r = s["reps"]
				}
				if v := e1rm(coerceNum(s["w"]), coerceNum(r)); v > top {
					top = v
				}
			}
			if !(top > 0) {
				continue
			}
			r := by[id]
			if r == nil {
				r = &rec{}
				by[id] = r
				order = append(order, id)
			}
			if top > r.best {
				r.best = top
				r.bestOn = d
			}
			if d >= recentFrom {
				r.recent = math.Max(r.recent, top)
			} else if d >= windowFrom {
				r.before = math.Max(r.before, top)
			}
			if d >= windowFrom {
				r.n++
			}
		}
	}
	rows := make([]string, 0, len(order))
	for _, k := range order {
		if by[k].n > 0 {
			rows = append(rows, k)
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return by[rows[i]].n > by[rows[j]].n })
	if len(rows) > MaxRecords {
		rows = rows[:MaxRecords]
	}
	out := core.Arr{}
	for _, id := range rows {
		r := by[id]
		o := core.Obj{
			"id": jsSlice(id, 64), "name": nil, "best": r1(r.best), "bestOn": r.bestOn,
		}
		if e := coachlib.LibByID[id]; e != nil && e.N != "" {
			o["name"] = e.N
		}
		if r.recent != 0 {
			o["recent"] = r1(r.recent)
		}
		if r.before != 0 {
			o["before"] = r1(r.before)
		}
		if r.recent != 0 && r.before != 0 {
			o["trendPct"] = jsRound((r.recent/r.before-1)*1000) / 10
		}
		out = append(out, o)
	}
	return out
}

// MaxMeasures is MAX_MEASURES.
const MaxMeasures = 14

var (
	healthKeys = map[string]bool{"bpSys": true, "bpDia": true, "pulse": true}
	measureRe  = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_:-]{0,39}$`)
)

// MeasurementsOf is measurementsOf: per field, the latest value and the one about eight weeks
// before it, in the stored unit. Blood pressure and pulse belong to `health`, not here.
func MeasurementsOf(S core.Obj, now float64) core.Arr {
	t := now
	if t == 0 || math.IsNaN(t) || math.IsInf(t, 0) {
		t = core.NowMs()
	}
	rows := []core.Obj{}
	for _, x := range list(S["measurements"]) {
		m := obj(x)
		if m != nil {
			if _, ok := m["d"].(string); ok {
				rows = append(rows, m)
			}
		}
	}
	sort.SliceStable(rows, func(i, j int) bool {
		return core.Str(rows[i], "d") < core.Str(rows[j], "d")
	})
	type point struct {
		d string
		v float64
	}
	series := map[string][]point{}
	order := []string{}
	for _, m := range rows {
		vals := obj(m["v"])
		if vals == nil {
			vals = m
		}
		for _, k := range sortedKeys(vals) {
			if k == "d" || k == "t" || k == "_ts" || k == "id" || k == "note" || healthKeys[k] || !measureRe.MatchString(k) {
				continue
			}
			n, ok := jsNumber(vals[k])
			if !ok || !(n > 0 && n < 1000) {
				continue
			}
			if _, ok := series[k]; !ok {
				order = append(order, k)
			}
			series[k] = append(series[k], point{jsSlice(core.Str(m, "d"), 10), n})
		}
	}
	before := iso(t - 56*dayMs)
	out := core.Arr{}
	for _, key := range order {
		pts := series[key]
		last := pts[len(pts)-1]
		var then *point
		for i := len(pts) - 1; i >= 0; i-- {
			if pts[i].d <= before {
				then = &pts[i]
				break
			}
		}
		if then == nil && len(pts) > 1 {
			then = &pts[0]
		}
		o := core.Obj{"key": key, "last": r1(last.v), "on": last.d}
		if then != nil && then.d != last.d {
			o["was"] = r1(then.v)
			o["wasOn"] = then.d
		}
		out = append(out, o)
	}
	// The JS comparator `(a.on < b.on ? 1 : -1)` is not consistent on equal days: V8 reverses an
	// equal run, so the tie order is the reverse of the order the series were first seen. Same here.
	sort.SliceStable(out, func(i, j int) bool {
		return core.Str(obj(out[i]), "on") > core.Str(obj(out[j]), "on")
	})
	for i := 0; i < len(out); {
		j := i + 1
		for j < len(out) && core.Str(obj(out[j]), "on") == core.Str(obj(out[i]), "on") {
			j++
		}
		for l, r := i, j-1; l < r; l, r = l+1, r-1 {
			out[l], out[r] = out[r], out[l]
		}
		i = j
	}
	if len(out) > MaxMeasures {
		out = out[:MaxMeasures]
	}
	return out
}

var formKeys = []string{"sleep", "energy", "sore", "stress"}

// HealthOf is healthOf: only when the person switched `health` on — the daily-form check-ins of
// the last 14 days, the phone's own vitals summary and the latest blood pressure.
func HealthOf(S core.Obj, now float64, vitals core.Obj) core.Obj {
	t := now
	if t == 0 || math.IsNaN(t) || math.IsInf(t, 0) {
		t = core.NowMs()
	}
	from := iso(t - 14*dayMs)
	form := []core.Obj{}
	if dayForm := core.Sub(S, "dayForm"); dayForm != nil {
		dates := []string{}
		for k := range dayForm {
			if _, err := time.Parse("2006-01-02", k); err == nil && len(k) == 10 && k >= from {
				if core.Sub(dayForm, k) != nil {
					dates = append(dates, k)
				}
			}
		}
		sort.Strings(dates)
		for _, d := range dates {
			f := core.Sub(dayForm, d)
			o := core.Obj{"d": d}
			for _, k := range formKeys {
				n, ok := jsNumber(f[k])
				if ok && n == math.Trunc(n) && n >= 1 && n <= 5 {
					o[k] = n
				}
			}
			if len(o) > 1 {
				form = append(form, o)
			}
		}
	}
	if len(form) > 14 {
		form = form[len(form)-14:]
	}
	out := core.Obj{}
	if len(form) > 0 {
		out["checkins"] = form
	}
	if v := CleanVitals(vitals); v != nil {
		out["vitals"] = v
	}
	var bp core.Obj
	bps := []core.Obj{}
	for _, x := range list(S["measurements"]) {
		m := obj(x)
		if m == nil || core.Str(m, "d") == "" {
			continue
		}
		v := obj(m["v"])
		if v == nil {
			v = m
		}
		if coerceNum(v["bpSys"]) > 0 && coerceNum(v["bpDia"]) > 0 {
			bps = append(bps, core.Obj{"d": jsSlice(core.Str(m, "d"), 10), "v": v})
		}
	}
	sort.SliceStable(bps, func(i, j int) bool { return core.Str(bps[i], "d") < core.Str(bps[j], "d") })
	if len(bps) > 0 {
		bp = bps[len(bps)-1]
	}
	if bp != nil {
		v := obj(bp["v"])
		o := core.Obj{"d": bp["d"], "sys": jsRound(coerceNum(v["bpSys"])), "dia": jsRound(coerceNum(v["bpDia"]))}
		if coerceNum(v["pulse"]) > 0 {
			o["pulse"] = jsRound(coerceNum(v["pulse"]))
		}
		out["bloodPressure"] = o
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// CleanVitals is cleanVitals: the phone's vitals summary, bounded field by field.
func CleanVitals(v core.Obj) core.Obj {
	if v == nil {
		return nil
	}
	lim := []struct {
		k   string
		max float64
	}{{"sleep", 24 * 60}, {"rhr", 250}, {"hrv", 400}, {"steps", 200000}}
	out := core.Obj{}
	for _, l := range lim {
		e := obj(v[l.k])
		if e == nil {
			continue
		}
		val := coerceNum(e["v"])
		if !(val > 0 && val <= l.max) {
			continue
		}
		o := core.Obj{"v": jsRound(val)}
		if d, ok := e["d"].(string); ok && len(d) == 10 {
			if _, err := time.Parse("2006-01-02", d); err == nil {
				o["d"] = d
			}
		}
		if usual := coerceNum(e["usual"]); usual > 0 && usual <= l.max {
			o["usual"] = jsRound(usual)
		}
		out[l.k] = o
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// RotationOf is rotationOf: the routine loop when the plan runs as a rotation: its order and
// what is next.
func RotationOf(S core.Obj) core.Obj {
	r := core.Sub(S, "rotation")
	if r == nil {
		return nil
	}
	seqIn, ok := r["sequence"].(core.Arr)
	if !ok || len(seqIn) == 0 {
		return nil
	}
	// A live pass (S.queue) wins over the flag, as rotation.js scheduleModeOf has it.
	scheduleMode, _ := S["scheduleMode"].(string)
	if scheduleMode != "rotation" && core.Sub(S, "queue") == nil {
		return nil
	}
	seq := core.Arr{}
	for _, x := range seqIn {
		if len(seq) == 14 {
			break
		}
		switch v := x.(type) {
		case nil:
			seq = append(seq, "rest")
		case string:
			seq = append(seq, jsSlice(v, 64))
		}
	}
	at := 0
	if n, ok := r["at"].(float64); ok && n == math.Trunc(n) && n >= 0 {
		if len(seq) > 0 {
			at = int(n) % len(seq)
		}
	}
	out := core.Obj{"sequence": seq}
	if len(seq) > 0 {
		out["next"] = seq[at]
	}
	return out
}
