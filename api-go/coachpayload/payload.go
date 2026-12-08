package coachpayload

import (
	"errors"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"app/coachlib"
	"app/core"
)

// Contract is CONTRACT: the payload contract this build speaks.
const Contract = 1

// Bounds from FR-22. A review reads a training block, not a training career: more history makes
// the payload bigger and the reading vaguer, not better.
const (
	MaxWeeks    = 12
	MaxSessions = 60
)

// A review reads from the last review on, but never fewer than this many sessions: a review a day
// after the last one still needs enough training to judge a trend.
const MinReviewSessions = 12

// NoteMax is the most a session note can be: the app's own cap (frontend NOTE_MAX, pinned by
// payload-parity.test.js), so a note the athlete wrote arrives whole. It was 300 here, and a
// 500-character note reached the model cut off mid-sentence.
const NoteMax = 2000

// MaxNoteChars is the last-resort ceiling for a free-text note/refine (issue #267). The real limit
// is the admin's maxMessageLen, enforced before a message ever reaches this module. It has to stay
// >= config.js's MAX_MESSAGE_LEN_CEILING, or a raised admin limit would be clipped back down here.
const MaxNoteChars = 4000

// MaxPayloadChars is the ceiling on a whole payload, as JSON characters, which the server checks
// before a job leaves (jobs.js). A deliberately extreme history builds a review of about 240k;
// ordinary ones stay under 50k.
const MaxPayloadChars = 300000

// A routine exercise's plan note as the model reads it: enough for a cue or two.
const ExNoteMax = 300

// ProfileTextMax bounds every free-text intake answer, to the limits the intake screen shows.
var ProfileTextMax = map[string]int{"limitations": 600, "likes": 300, "dislikes": 300, "notes": 600}

// ProfileWordMax bounds goal and experience (enum words today, room left for new ones).
const ProfileWordMax = 40

// ProfileEquipmentMax is the equipment taxonomy's size: 28 values, the longest 20 characters.
const ProfileEquipmentMax = 40

// NameMax bounds routine, workout and custom-exercise names: the Coach writes its own at 40
// (validate.js), and twice that keeps any name a person would really type.
const NameMax = 80

// The app's own ids are uid() (13 characters) or a four-digit catalogue number; 64 is room for any
// id an import or an older build ever wrote, and no room for a paragraph.
const IDMax = 64

// ---------- the profile's own exercises ----------

// customOf is a Map of the profile's own exercises. Built once per payload.
func customOf(S core.Obj) map[string]core.Obj {
	out := map[string]core.Obj{}
	for _, c := range core.Records(list(S["customEx"])) {
		if core.Truthy(c["id"]) {
			out[mapKey(c["id"])] = c
		}
	}
	return out
}

// exerciseInfo is exOf: a catalogue row or the person's own entry, read by the fields the payload
// needs from it.
type exerciseInfo struct {
	name  string
	bp    string
	eq    string
	tg    string
	known bool
}

func exInfoOf(id any, custom map[string]core.Obj) exerciseInfo {
	if s, ok := id.(string); ok {
		if e := coachlib.LibByID[s]; e != nil {
			return exerciseInfo{name: e.N, bp: e.BP, eq: e.EQ, tg: e.TG, known: true}
		}
	}
	if c, ok := custom[mapKey(id)]; ok {
		return exerciseInfo{
			name: core.Str(c, "n"), bp: core.Str(c, "bp"), eq: core.Str(c, "eq"), tg: core.Str(c, "tg"),
		}
	}
	return exerciseInfo{}
}

// nameOf resolves a name from the catalogue, then the person's own exercises, else null.
func nameOf(id any, custom map[string]core.Obj) any {
	if s, ok := id.(string); ok {
		if e := coachlib.LibByID[s]; e != nil && e.N != "" {
			return e.N
		}
	}
	if c, ok := custom[mapKey(id)]; ok {
		return word(c["n"], NameMax)
	}
	return nil
}

// bpOf is a custom exercise's body part, bounded the way context.js already bounds it: it becomes
// an object key in the coverage aggregate.
func bpOf(id any, custom map[string]core.Obj) string {
	bp := exInfoOf(id, custom).bp
	if bp != "" {
		return jsSlice(bp, 40)
	}
	return ""
}

// activeEquipment is the equipment of the profile the app is filtering by, or nothing when
// filtering is off.
func activeEquipment(S core.Obj) []string {
	if !core.Truthy(S["equipFilterOn"]) {
		return nil
	}
	active := S["activeEquipId"]
	for _, p := range core.Records(list(S["equipProfiles"])) {
		if sameValue(p["id"], active) {
			var out []string
			for _, e := range list(p["equipment"]) {
				if s, ok := e.(string); ok {
					out = append(out, s)
				}
			}
			return out
		}
	}
	return nil
}

// sameValue is ===.
func sameValue(a, b any) bool {
	switch x := a.(type) {
	case string:
		y, ok := b.(string)
		return ok && x == y
	case float64:
		y, ok := b.(float64)
		return ok && x == y
	case bool:
		y, ok := b.(bool)
		return ok && x == y
	case nil:
		return b == nil
	}
	return false
}

func cleanProfile(profile core.Obj) core.Obj {
	days := list(profile["preferredDays"])
	equipment := list(profile["equipment"])
	// Weekdays 0-6, each once: seven entries is the whole week, so anything past that is noise.
	prefDays := core.Arr{}
	seen := map[int]bool{}
	for _, d := range days {
		var n float64
		switch x := d.(type) {
		case float64:
			n = x
		case string:
			if oneDigitRe.MatchString(x) {
				n, _ = strconv.ParseFloat(x, 64)
			} else {
				continue
			}
		default:
			continue
		}
		if n == math.Trunc(n) && n >= 0 && n <= 6 && !seen[int(n)] {
			seen[int(n)] = true
			prefDays = append(prefDays, n)
		}
	}
	eq := []string{}
	for _, e := range equipment {
		if s, ok := e.(string); ok && s != "" {
			eq = append(eq, jsSlice(s, ProfileWordMax))
		}
	}
	if len(eq) > ProfileEquipmentMax {
		eq = eq[:ProfileEquipmentMax]
	}
	return core.Obj{
		"goal":          word(profile["goal"], ProfileWordMax),
		"experience":    word(profile["experience"], ProfileWordMax),
		"daysPerWeek":   count(profile["daysPerWeek"], 1, 7),
		"preferredDays": prefDays,
		"sessionMin":    count(profile["sessionMin"], 1, 24*60),
		"equipment":     eq,
		"limitations":   text(profile["limitations"], ProfileTextMax["limitations"]),
		"likes":         text(profile["likes"], ProfileTextMax["likes"]),
		"dislikes":      text(profile["dislikes"], ProfileTextMax["dislikes"]),
		"notes":         text(profile["notes"], ProfileTextMax["notes"]),
	}
}

// ---------- reading a session the way the engine reads it ----------

// ModeOf is modeOf: the mode a config and the catalogue row settle on.
func ModeOf(cfg any, ex *coachlib.Exercise) string {
	return modeOfBp(cfg, exBp(ex))
}

func exBp(ex *coachlib.Exercise) string {
	if ex == nil {
		return ""
	}
	return ex.BP
}

func modeOfBp(cfg any, bp string) string {
	mode := core.Str(obj(cfg), "mode")
	if mode == "reps" || mode == "time" || mode == "cardio" {
		return mode
	}
	if bp == "cardio" {
		return "cardio"
	}
	return "reps"
}

// IsBw is isBw: on a bodyweight exercise `w` is *added* load, so it is 0 on a perfectly good
// session. Absent reads as false on every plan written before the flag existed.
func IsBw(cfg any, ex *coachlib.Exercise) bool {
	return isBwEq(cfg, exEeq(ex))
}

func exEeq(ex *coachlib.Exercise) string {
	if ex == nil {
		return ""
	}
	return ex.EQ
}

func isBwEq(cfg any, eq string) bool {
	o := obj(cfg)
	if v, ok := o["bodyweight"]; ok && v != nil {
		return core.Truthy(v)
	}
	return eq == "body weight"
}

// IsPerSide is isPerSide.
func IsPerSide(cfg any) bool { return core.Truthy(obj(cfg)["side"]) }

// IsWarmupSet is isWarmupSet: an explicit phase wins, else the legacy boolean. A warm-up row is
// prep, not the session: it never counts as a done set or a top set, and where it does travel it
// is flagged so the model reads "0x12 warm-up" as what it is rather than as a failed set.
func IsWarmupSet(s any) bool {
	o := obj(s)
	ph := ""
	if p, ok := o["phase"].(string); ok {
		ph = strings.ToLower(jsTrim(p))
	}
	if ph != "" {
		return ph == "warmup" || ph == "warm-up" || ph == "warm_up"
	}
	return core.Bool(o, "warmup")
}

// SessionRead is one logged session as the engine grades it.
type SessionRead struct {
	Mode  string
	BW    bool
	Goal  float64
	Count int
	OK    bool
}

// readSession is the payload's copy of frontend/src/lib/progression.js readSession, pinned by
// payload-parity.test.go.
func readSession(entry core.Obj, fallback core.Obj) SessionRead {
	target := obj(entry["target"])
	if target == nil {
		target = fallback
	}
	if target == nil {
		target = core.Obj{}
	}
	var ex *coachlib.Exercise
	if id, ok := entry["id"].(string); ok {
		ex = coachlib.LibByID[id]
	}
	mode := modeOfBp(target, exBp(ex))
	bw := isBwEq(target, exEeq(ex))
	logged := core.Arr{}
	for _, s := range list(entry["sets"]) {
		if !IsWarmupSet(s) {
			logged = append(logged, s)
		}
	}
	// Triple progression's per-set aims: only on the session's own target.
	var rowGoals []float64
	if mode == "reps" && obj(entry["target"]) != nil {
		if rr, ok := target["rowReps"].(core.Arr); ok && len(rr) > 0 {
			rowGoals = make([]float64, len(rr))
			for i, r := range rr {
				n := coerceNum(r)
				if math.IsNaN(n) {
					n = 0
				}
				rowGoals[i] = math.Max(0, n)
			}
		}
	}
	planned := float64(len(logged))
	if rowGoals != nil {
		planned = float64(len(rowGoals))
	} else if core.Truthy(target["sets"]) {
		planned = coerceNum(target["sets"])
	}
	enough := float64(len(logged)) >= planned
	// Only the sets the plan asked for decide whether the session was hit, exactly as the
	// frontend has done since issue #233; extra sets are how bodyweight work grows, they just do
	// not decide whether the prescription was met.
	sets := logged
	if obj(entry["target"]) != nil {
		cut := int(math.Max(1, planned))
		if cut < len(sets) {
			sets = sets[:cut]
		}
	}
	if mode == "time" {
		goal := 0.0
		if core.Truthy(target["sec"]) {
			goal = coerceNum(target["sec"])
		}
		ok := goal > 0 && enough && len(sets) > 0
		for _, s := range sets {
			held := 0.0
			if core.Truthy(obj(s)["done"]) && core.Truthy(obj(s)["sec"]) {
				held = coerceNum(obj(s)["sec"])
			}
			if !(held >= goal) {
				ok = false
			}
		}
		return SessionRead{Mode: mode, BW: bw, Goal: goal, OK: ok}
	}
	goal := 0.0
	if rowGoals != nil {
		goal = rowGoals[0]
		for _, g := range rowGoals {
			if g > goal {
				goal = g
			}
		}
	} else if core.Truthy(target["reps"]) {
		goal = coerceNum(target["reps"])
	}
	ok := goal > 0 && enough && len(sets) > 0
	for k, s := range sets {
		r := 0.0
		if core.Truthy(obj(s)["done"]) && core.Truthy(obj(s)["r"]) {
			r = coerceNum(obj(s)["r"])
		}
		need := goal
		if rowGoals != nil && k < len(rowGoals) {
			need = rowGoals[k]
		}
		if !(r >= need) {
			ok = false
		}
	}
	done := 0
	for _, s := range logged {
		if core.Truthy(obj(s)["done"]) {
			done++
		}
	}
	return SessionRead{Mode: mode, BW: bw, Goal: goal, Count: done, OK: ok}
}

// StallCount is consecutive misses counting back from the most recent session.
func StallCount(sessions []SessionRead) int {
	n := 0
	for i := len(sessions) - 1; i >= 0; i-- {
		if sessions[i].OK {
			break
		}
		n++
	}
	return n
}

// ---------- plan cleaning (mirrors plan-share.js cleanEx) ----------

func cleanEx(e core.Obj, custom map[string]core.Obj) core.Obj {
	info := exInfoOf(e["id"], custom)
	o := core.Obj{"id": ident(e["id"]), "name": nameOf(e["id"], custom)}
	if v, ok := num(e["sets"]); ok {
		o["sets"] = v
	}
	mode := modeOfBp(e, info.bp)
	o["mode"] = mode
	put := func(k string) {
		if _, ok := num(e[k]); ok {
			o[k] = e[k]
		}
	}
	weight := func() {
		if core.Truthy(e["weight"]) {
			put("weight")
		}
	}
	switch mode {
	case "cardio":
		put("min")
		put("speed")
	case "time":
		put("sec")
		weight()
	default:
		put("reps")
		weight()
	}
	if policy(e["prog"]) != nil {
		o["prog"] = e["prog"]
	}
	if coerceNum(e["inc"]) > 0 {
		put("inc")
	}
	put("repsMin")
	// repsMax is the ceiling that turns "+1 rep forever" into "add a set and start over".
	put("repsMax")
	// Triple progression's set ceiling: `sets` is where its cycle starts, `setsMax` where it ends.
	put("setsMax")
	// Written out only when they disagree with the catalogue, matching plan-share.js: an absent
	// flag has always meant "whatever the exercise says".
	if v, ok := e["bodyweight"]; ok && v != nil {
		o["bodyweight"] = core.Truthy(v)
	}
	if core.Truthy(e["side"]) {
		o["side"] = true
	}
	if core.Truthy(e["sg"]) {
		o["sg"] = ident(e["sg"])
	}
	if note, ok := e["note"].(string); ok && jsTrim(note) != "" {
		o["note"] = text(jsTrim(note), ExNoteMax)
	}
	if subs, ok := e["subs"].(core.Arr); ok {
		out := core.Arr{}
		for _, x := range subs {
			if s, ok := x.(string); ok && s != "" {
				out = append(out, ident(s))
				if len(out) == 5 {
					break
				}
			}
		}
		if len(out) > 0 {
			o["subs"] = out
		}
	}
	if w, ok := e["warmup"].(string); ok && contains(WarmupModes, w) {
		o["warmup"] = w
	}
	if s, _ := e["warmup"].(string); s == "own" {
		rows := WarmupRowsOut(e["warmupRows"])
		if len(rows) > 0 {
			o["warmupRows"] = rows
		}
	} else if _, has := o["warmup"]; !has && coerceNum(e["warmupSets"]) > 0 {
		o["warmupSets"] = math.Min(5, jsRound(coerceNum(e["warmupSets"])))
	}
	return o
}

// WarmupModes is WARMUP_MODES: how a slot warms up.
var WarmupModes = []string{"auto", "own", "none"}

// WarmupRowsOut is warmupRowsOut: a block of the person's own, `{bar: true, reps}` for the bare
// bar or `{pct, reps}` for a share of the work weight (0 the body alone). Five rows at most.
func WarmupRowsOut(rows any) core.Arr {
	out := core.Arr{}
	for _, r := range list(rows) {
		if len(out) == 5 {
			break
		}
		o := obj(r)
		if o == nil {
			continue
		}
		reps := jsRound(coerceNum(o["r"]))
		if !(reps >= 1 && reps <= 30) {
			continue
		}
		if b, ok := o["wb"].(bool); ok && b {
			out = append(out, core.Obj{"bar": true, "reps": reps})
			continue
		}
		pct := coerceNum(o["wp"])
		if !math.IsNaN(pct) && pct >= 0 && pct <= 95 {
			out = append(out, core.Obj{"pct": jsRound(pct), "reps": reps})
		}
	}
	return out
}

// ---------- programmes ----------

// MaxProgrammes is MAX_PROGRAMMES: the six most recent blocks.
const MaxProgrammes = 6

// MaxProgrammeTargets is MAX_PROGRAMME_TARGETS: a week's targets are cut here.
const MaxProgrammeTargets = 24

func half(v float64) float64 { return jsRound(v*2) / 2 }

func programmeWeekOut(w any) core.Obj {
	out := core.Obj{}
	o := obj(w)
	if o == nil {
		return out
	}
	if b, ok := o["deload"].(bool); ok && b {
		out["deload"] = true
	}
	rpe := coerceNum(o["rpe"])
	if rpe >= 6 && rpe <= 10 {
		out["rpe"] = half(rpe)
	}
	targets := core.Arr{}
	if t, ok := o["t"].(core.Obj); ok {
		// Object.entries order is the JS object's insertion order; a decoded Go map has none, so
		// keys are walked sorted (a difference only past 24 targets).
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		if len(keys) > MaxProgrammeTargets {
			keys = keys[:MaxProgrammeTargets]
		}
		for _, k := range keys {
			v := obj(t[k])
			if v == nil {
				continue
			}
			at := strings.Index(k, ":")
			var exID, routineID any
			if at < 0 {
				exID = ident(k)
				routineID = nil
			} else {
				exID = ident(k[at+1:])
				routineID = ident(k[:at])
			}
			pct, r := coerceNum(v["pct"]), coerceNum(v["rpe"])
			target := core.Obj{"exId": exID}
			if core.Truthy(routineID) {
				target["routineId"] = routineID
			}
			if pct >= 30 && pct <= 110 {
				target["pct"] = half(pct)
			}
			if r >= 6 && r <= 10 {
				target["rpe"] = half(r)
			}
			if target["pct"] != nil || target["rpe"] != nil {
				targets = append(targets, target)
			}
		}
	}
	if len(targets) > 0 {
		out["targets"] = targets
	}
	return out
}

// ProgrammesOut is programmesOut: the newest blocks, and the one running today.
func ProgrammesOut(S core.Obj, now float64) core.Arr {
	progs := core.Sub(S, "programmes")
	run := core.Sub(S, "programme")
	all := []core.Obj{}
	for _, k := range sortedKeys(progs) {
		if p := obj(progs[k]); p != nil && core.Str(p, "id") != "" {
			all = append(all, p)
		}
	}
	sort.SliceStable(all, func(i, j int) bool {
		return coerceNum(all[j]["at"]) < coerceNum(all[i]["at"])
	})
	if len(all) > MaxProgrammes {
		all = all[:MaxProgrammes]
	}
	out := core.Arr{}
	for _, p := range all {
		weeks := list(p["weeks"])
		if len(weeks) > 16 {
			weeks = weeks[:16]
		}
		weekOut := core.Arr{}
		for _, w := range weeks {
			weekOut = append(weekOut, programmeWeekOut(w))
		}
		blockLen := len(weekOut)
		if blockLen == 0 {
			weekOut = core.Arr{core.Obj{}}
		}
		name := ""
		if v, ok := p["name"]; ok && v != nil {
			name = jsText(v)
		}
		o := core.Obj{
			"id": ident(p["id"]), "name": text(name, NameMax), "weeks": weekOut,
		}
		if run != nil && sameValue(run["id"], p["id"]) {
			if _, ok := run["startedOn"].(string); ok {
				running := core.Obj{
					"startedOn": day(run["startedOn"]),
					"week":      runWeek(run, now, maxInt(blockLen, 1)),
				}
				if _, ok := run["pausedOn"].(string); ok {
					running["paused"] = true
				}
				o["running"] = running
			}
		}
		out = append(out, o)
	}
	return out
}

func sortedKeys(o core.Obj) []string {
	keys := make([]string, 0, len(o))
	for k := range o {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// runWeek is the week of the block a running programme is in today, by whole weeks since it
// started (the app counts calendar weeks from the profile's week start; a week either way is
// close enough here).
func runWeek(run core.Obj, now float64, weeks int) float64 {
	s := core.Str(run, "startedOn")
	if len(s) > 10 {
		s = s[:10]
	}
	start, err := time.Parse("2006-01-02T15:04:05Z", s+"T12:00:00Z")
	if err != nil {
		return 1
	}
	if now == 0 || math.IsNaN(now) || math.IsInf(now, 0) {
		now = core.NowMs()
	}
	weeksIn := math.Floor((now-float64(start.UnixMilli()))/(7*86400000)) + 1
	return math.Min(float64(weeks), math.Max(1, weeksIn))
}

// CanonicalPlan is canonicalPlan: the plan reduced to exactly the fields that decide whether it
// has *changed*, mode-aware, with every absent value written out as a zero so "no weight" and
// "0 kg" cannot hash apart. frontend/src/lib/coach.js mirrors this field for field.
func CanonicalPlan(S core.Obj) core.Obj {
	custom := customOf(S)
	routines := core.Arr{}
	for _, x := range list(S["routines"]) {
		r := obj(x)
		if r == nil {
			r = core.Obj{}
		}
		ex := core.Arr{}
		for _, y := range list(r["ex"]) {
			e := obj(y)
			if e == nil {
				e = core.Obj{}
			}
			info := exInfoOf(e["id"], custom)
			mode := modeOfBp(e, info.bp)
			o := core.Obj{"mode": mode, "sets": orZero(e["sets"])}
			if v, ok := e["id"]; ok {
				o["id"] = v
			}
			if mode == "reps" {
				o["reps"] = orZero(e["reps"])
			} else {
				o["reps"] = 0.0
			}
			if mode == "time" {
				o["sec"] = orZero(e["sec"])
			} else {
				o["sec"] = 0.0
			}
			if mode == "cardio" {
				o["min"] = orZero(e["min"])
				o["speed"] = orZero(e["speed"])
				o["weight"] = 0.0
			} else {
				o["min"] = 0.0
				o["speed"] = 0.0
				o["weight"] = orZero(e["weight"])
			}
			o["prog"] = orEmpty(e["prog"])
			o["inc"] = orZero(e["inc"])
			o["repsMin"] = orZero(e["repsMin"])
			o["repsMax"] = orZero(e["repsMax"])
			// Resolved rather than copied: `bodyweight: undefined` and an exercise the dataset
			// already calls bodyweight are the same plan and must hash the same.
			o["bodyweight"] = isBwEq(e, info.eq)
			o["side"] = core.Truthy(e["side"])
			o["sg"] = orEmpty(e["sg"])
			ex = append(ex, o)
		}
		ro := core.Obj{"name": orEmpty(r["name"]), "prog": orEmpty(r["prog"]), "ex": ex}
		if v, ok := r["id"]; ok {
			ro["id"] = v
		}
		routines = append(routines, ro)
	}
	// A weekday holds a routine-id list. A legacy bare string and a one-element list fold to the
	// same shape; a stray empty list stays out; insertion order is never sorted (it is the merge
	// order).
	week := core.Obj{}
	for _, d := range []int{1, 2, 3, 4, 5, 6, 0} {
		v, ok := weekAt(S, d)
		if !ok {
			continue
		}
		week[strconv.Itoa(d)] = concat(v)
	}
	return core.Obj{"routines": routines, "week": week}
}

// weekAt is S.week?.[d], present only when it holds something (a non-empty list or a string).
func weekAt(S core.Obj, d int) (any, bool) {
	w := core.Sub(S, "week")
	if w == nil {
		return nil, false
	}
	v, ok := w[strconv.Itoa(d)]
	if !ok {
		return nil, false
	}
	switch x := v.(type) {
	case core.Arr:
		if len(x) == 0 {
			return nil, false
		}
		return x, true
	case string:
		if jsLen(x) == 0 {
			return nil, false
		}
		return x, true
	}
	return nil, false
}

// concat is [].concat(v): an array copied, anything else wrapped.
func concat(v any) core.Arr {
	if a, ok := v.(core.Arr); ok {
		out := make(core.Arr, len(a))
		copy(out, a)
		return out
	}
	return core.Arr{v}
}

func orZero(v any) any {
	if core.Truthy(v) {
		return v
	}
	return 0.0
}

func orEmpty(v any) any {
	if core.Truthy(v) {
		return v
	}
	return ""
}

// CleanPlan is cleanPlan: the plan as the model reads it, names cut like the profile's text and
// the icon held to an icon key or a legacy emoji.
func CleanPlan(S core.Obj, now float64) core.Obj {
	custom := customOf(S)
	routines := core.Arr{}
	for _, x := range list(S["routines"]) {
		r := obj(x)
		if r == nil {
			continue
		}
		o := core.Obj{"id": ident(r["id"])}
		if v, ok := r["name"]; ok {
			if v == nil {
				o["name"] = nil
			} else {
				o["name"] = text(jsText(v), NameMax)
			}
		}
		if v, ok := r["emoji"]; ok {
			if v == nil {
				o["emoji"] = nil
			} else {
				o["emoji"] = coachlib.GlyphStr(jsText(v))
			}
		}
		if policy(r["prog"]) != nil {
			o["prog"] = r["prog"]
		}
		ex := core.Arr{}
		for _, y := range list(r["ex"]) {
			if e := obj(y); e != nil {
				ex = append(ex, cleanEx(e, custom))
			}
		}
		o["ex"] = ex
		routines = append(routines, o)
	}
	// A weekday holds routine ids, so each entry is bounded like one.
	week := core.Obj{}
	for _, d := range []int{1, 2, 3, 4, 5, 6, 0} {
		v, ok := weekAt(S, d)
		if !ok {
			continue
		}
		ids := core.Arr{}
		for _, x := range concat(v) {
			ids = append(ids, ident(x))
		}
		week[strconv.Itoa(d)] = ids
	}
	out := core.Obj{"routines": routines, "week": week}
	if progs := ProgrammesOut(S, now); len(progs) > 0 {
		out["programmes"] = progs
	}
	return out
}

// ---------- effort scale (mirrors history.js effortOf) ----------

func effortOf(S core.Obj) string {
	switch e := S["effort"].(type) {
	case string:
		if e == "none" || e == "rir" || e == "rpe" {
			return e
		}
	}
	if core.Truthy(S["showRir"]) {
		return "rir"
	}
	return "none"
}

// ---------- window + aggregates ----------

func iso(ms float64) string { return core.ISO(ms)[:10] }

// SinceDay is sinceDay: `at` is the last review's time, epoch ms (how lib/coach.js stores it) or
// an ISO string.
func SinceDay(at any) any {
	if at == nil {
		return nil
	}
	if s, ok := at.(string); ok && s == "" {
		return nil
	}
	var t float64
	switch x := at.(type) {
	case float64:
		t = x
	case string:
		if allDigits(x) {
			n, err := strconv.ParseFloat(x, 64)
			if err != nil {
				return nil
			}
			t = n
		} else {
			n, ok := parseDateString(x)
			if !ok {
				return nil
			}
			t = n
		}
	default:
		return nil
	}
	if math.IsNaN(t) || math.IsInf(t, 0) {
		return nil
	}
	return iso(t)
}

func allDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return s != ""
}

// parseDateString is Date.parse for the ISO shapes the app stores.
func parseDateString(s string) (float64, bool) {
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02T15:04:05", "2006-01-02"} {
		if t, err := time.Parse(layout, s); err == nil {
			return float64(t.UnixMilli()), true
		}
	}
	return 0, false
}

// ReviewWindow is reviewWindow: the last review on, but never fewer than MIN_REVIEW_SESSIONS.
func ReviewWindow(S core.Obj, since any) core.Arr {
	all := core.Arr{}
	for _, x := range list(S["workouts"]) {
		if w := obj(x); w != nil && core.Truthy(w["d"]) {
			all = append(all, w)
		}
	}
	cutoffDate := time.Now().AddDate(0, 0, -MaxWeeks*7)
	cutoff := cutoffDate.UTC().Format("2006-01-02")
	recent := core.Arr{}
	for _, x := range all {
		if d, ok := x.(core.Obj)["d"].(string); ok && d >= cutoff {
			recent = append(recent, x)
		}
	}
	dayVal := SinceDay(since)
	dayStr, _ := dayVal.(string)
	if dayStr == "" || dayStr <= cutoff {
		return tail(recent, MaxSessions)
	}
	fresh := core.Arr{}
	for _, x := range recent {
		if d, ok := x.(core.Obj)["d"].(string); ok && d >= dayStr {
			fresh = append(fresh, x)
		}
	}
	if len(fresh) >= MinReviewSessions {
		return tail(fresh, MaxSessions)
	}
	return tail(tail(recent, MinReviewSessions), MaxSessions)
}

// tail is Array.prototype.slice(-n).
func tail(a core.Arr, n int) core.Arr {
	if len(a) <= n {
		return a
	}
	return a[len(a)-n:]
}

func aggregates(S core.Obj, workouts core.Arr, custom map[string]core.Obj) core.Obj {
	// Per-exercise stall/deload picture, computed over the same sessions the engine would see.
	byEx := map[string][]SessionRead{}
	ids := map[string]any{}
	order := []string{}
	planCfg := map[string]core.Obj{}
	for _, x := range list(S["routines"]) {
		if r := obj(x); r != nil {
			for _, y := range list(r["ex"]) {
				if e := obj(y); e != nil {
					planCfg[mapKey(e["id"])] = e
				}
			}
		}
	}
	for _, x := range list(S["workouts"]) {
		w := obj(x)
		if w == nil {
			continue
		}
		for _, y := range list(w["entries"]) {
			en := obj(y)
			if en == nil {
				continue
			}
			done := false
			for _, s := range list(en["sets"]) {
				if core.Truthy(obj(s)["done"]) {
					done = true
					break
				}
			}
			if !done {
				continue
			}
			k := mapKey(en["id"])
			if _, ok := byEx[k]; !ok {
				order = append(order, k)
				ids[k] = en["id"]
			}
			byEx[k] = append(byEx[k], readSession(en, planCfg[k]))
		}
	}
	exercises := core.Arr{}
	for _, k := range order {
		sessions := byEx[k]
		stalls := StallCount(sessions)
		if stalls > 0 || len(sessions) >= 3 {
			exercises = append(exercises, core.Obj{
				"id": ident(ids[k]), "name": nameOf(ids[k], custom), "sessions": float64(len(sessions)),
				"stalls": float64(stalls), "lastOk": sessions[len(sessions)-1].OK,
			})
		}
	}

	// Adherence: what the week asked for against what actually happened.
	trained := map[string]bool{}
	for _, x := range workouts {
		trained[mapKey(obj(x)["d"])] = true
	}
	// A combined day already counts as 1 — this counts days scheduled, not routines.
	plannedDays := 0
	if week := core.Sub(S, "week"); week != nil {
		for _, v := range week {
			if hasLength(v) {
				plannedDays++
			}
		}
	}
	reschedules := 0
	if dp := core.Sub(S, "dayPlan"); dp != nil {
		firstD := ""
		if len(workouts) > 0 {
			firstD = core.Str(obj(workouts[0]), "d")
		}
		for k := range dp {
			hit := false
			for _, x := range workouts {
				if core.Str(obj(x), "d") == k {
					hit = true
					break
				}
			}
			if hit || k >= firstD {
				reschedules++
			}
		}
	}

	// Muscle coverage in the window, by body part. A map, because a custom body part is free text:
	// "constructor" or "__proto__" would otherwise read through to Object.prototype.
	hit := map[string]float64{}
	hitOrder := []string{}
	for _, x := range workouts {
		w := obj(x)
		if w == nil {
			continue
		}
		for _, y := range list(w["entries"]) {
			en := obj(y)
			if en == nil {
				continue
			}
			work := 0
			for _, s := range list(en["sets"]) {
				if core.Truthy(obj(s)["done"]) && !IsWarmupSet(s) {
					work++
				}
			}
			if work == 0 {
				continue
			}
			bp := bpOf(en["id"], custom)
			if bp == "" {
				continue
			}
			if _, ok := hit[bp]; !ok {
				hitOrder = append(hitOrder, bp)
			}
			hit[bp] += float64(work)
		}
	}
	setsByBodyPart := core.Obj{}
	for _, k := range hitOrder {
		setsByBodyPart[k] = hit[k]
	}

	durations := []float64{}
	for _, x := range workouts {
		w := obj(x)
		if core.Truthy(w["end"]) && core.Truthy(w["start"]) {
			d := jsRound((coerceNum(w["end"]) - coerceNum(w["start"])) / 60000)
			if d != 0 { // filter(Boolean) drops a zero-minute session
				durations = append(durations, d)
			}
		}
	}
	var sessionMinutes any
	if len(durations) > 0 {
		sorted := make([]float64, len(durations))
		copy(sorted, durations)
		sort.Float64s(sorted)
		sessionMinutes = core.Obj{
			"median": sorted[len(sorted)/2], "min": sorted[0], "max": sorted[len(sorted)-1],
		}
	}
	return core.Obj{
		"exercises": exercises,
		"adherence": core.Obj{
			"plannedPerWeek":   float64(plannedDays),
			"sessionsInWindow": float64(len(workouts)),
			"distinctDays":     float64(len(trained)),
			"dayOverrides":     float64(reschedules),
		},
		"setsByBodyPart": setsByBodyPart,
		"sessionMinutes": sessionMinutes,
	}
}

// hasLength is `v?.length` being truthy: a non-empty array or string.
func hasLength(v any) bool {
	switch x := v.(type) {
	case core.Arr:
		return len(x) > 0
	case string:
		return jsLen(x) > 0
	}
	return false
}

// ---------- one workout, reduced ----------

// A set taken to failure (the app's "F", `failure: true`) is RIR 0 when nothing was rated.
func fmtSet(s core.Obj) string {
	eff := ""
	if v, ok := s["rir"]; ok && v != nil {
		eff = "@RIR" + jsText(v)
	} else if v, ok := s["rpe"]; ok && v != nil {
		eff = "@RPE" + jsText(v)
	} else if b, ok := s["failure"].(bool); ok && b && !IsWarmupSet(s) {
		eff = "@failure"
	}
	if v, ok := s["sec"]; ok && v != nil {
		return jsText(v) + "s" + eff
	}
	if v, ok := s["min"]; ok && v != nil {
		sp := ""
		if x, ok := s["speed"]; ok && x != nil {
			sp = "/" + jsText(x)
		}
		return jsText(v) + "min" + sp + eff
	}
	w := ""
	if v, ok := s["w"]; ok && v != nil {
		w = jsText(v) + "x"
	}
	r := "?"
	if v, ok := s["r"]; ok && v != nil {
		r = jsText(v)
	}
	return w + r + eff
}

// cleanSet is one logged set, its numbers only.
func cleanSet(s core.Obj) core.Obj {
	o := core.Obj{"done": core.Truthy(s["done"])}
	if IsWarmupSet(s) {
		o["warmup"] = true
	} else if b, ok := s["failure"].(bool); ok && b {
		o["failure"] = true
	}
	for _, k := range []string{"w", "r", "sec", "min", "speed", "rir", "rpe"} {
		if _, ok := num(s[k]); ok {
			o[k] = s[k]
		}
	}
	return o
}

func entriesOf(w core.Obj) []core.Obj {
	out := []core.Obj{}
	for _, x := range list(w["entries"]) {
		if en := obj(x); en != nil {
			out = append(out, en)
		}
	}
	return out
}

func setsOf(en core.Obj) []core.Obj {
	out := []core.Obj{}
	for _, x := range list(en["sets"]) {
		if s := obj(x); s != nil {
			out = append(out, s)
		}
	}
	return out
}

func targetOf(en core.Obj) core.Obj {
	t := obj(en["target"])
	if t == nil {
		return nil
	}
	o := core.Obj{}
	for _, k := range []string{"sets", "reps", "sec", "weight"} {
		if v, ok := num(t[k]); ok {
			o[k] = v
		}
	}
	return o
}

func minutesOf(w core.Obj) any {
	if !core.Truthy(w["end"]) || !core.Truthy(w["start"]) {
		return nil
	}
	return jsRound((coerceNum(w["end"]) - coerceNum(w["start"])) / 60000)
}

// compactWorkout is one older workout as a summary: what was done, the top set, whether targets
// were hit.
func compactWorkout(w core.Obj, custom map[string]core.Obj) core.Obj {
	entries := core.Arr{}
	for _, en := range entriesOf(w) {
		sets := []core.Obj{}
		for _, s := range setsOf(en) {
			if !IsWarmupSet(s) {
				sets = append(sets, cleanSet(s))
			}
		}
		var top core.Obj
		for _, s := range sets {
			if !core.Truthy(s["done"]) {
				continue
			}
			if top == nil || coerceNum(s["w"])*coerceNum(s["r"])+coerceNum(s["sec"]) >
				coerceNum(top["w"])*coerceNum(top["r"])+coerceNum(top["sec"]) {
				top = s
			}
		}
		done := 0
		for _, s := range sets {
			if core.Truthy(s["done"]) {
				done++
			}
		}
		o := core.Obj{
			"id": ident(en["id"]), "name": nameOf(en["id"], custom),
			"done": strconv.Itoa(done) + "/" + strconv.Itoa(len(sets)),
		}
		if t := targetOf(en); t != nil {
			o["target"] = fmtSet(core.Obj{"w": t["weight"], "r": t["reps"], "sec": t["sec"]})
		}
		if top != nil {
			o["top"] = fmtSet(top)
		}
		entries = append(entries, o)
	}
	return core.Obj{
		"d": day(w["d"]), "name": word(w["name"], NameMax), "minutes": minutesOf(w),
		"prs": float64(len(list(w["prs"]))), "compact": true, "entries": entries,
	}
}

// cleanWorkout is one workout, reduced to what a coach reads.
func cleanWorkout(w core.Obj, custom map[string]core.Obj) core.Obj {
	o := core.Obj{
		"d": day(w["d"]), "name": word(w["name"], NameMax), "minutes": minutesOf(w),
		"prs": float64(len(list(w["prs"]))),
	}
	if core.Truthy(w["rating"]) {
		if n, ok := w["rating"].(float64); ok {
			o["rating"] = n
		} else {
			o["rating"] = text(jsText(w["rating"]), 20)
		}
	}
	if core.Truthy(w["note"]) {
		o["note"] = jsSlice(jsText(w["note"]), NoteMax)
	}
	entries := core.Arr{}
	for _, en := range entriesOf(w) {
		sets := setsOf(en)
		if len(sets) > MaxSetsPerEntry {
			sets = sets[:MaxSetsPerEntry]
		}
		out := core.Arr{}
		for _, s := range sets {
			so := cleanSet(s)
			// A set's own note rides along like the workout's note (the app's set menu → Note).
			if n, ok := s["note"].(string); ok && jsTrim(n) != "" {
				so["note"] = jsSlice(jsTrim(n), SetNoteMax)
			}
			out = append(out, so)
		}
		entries = append(entries, core.Obj{
			"id": ident(en["id"]), "name": nameOf(en["id"], custom), "target": targetOf(en), "sets": out,
		})
	}
	o["entries"] = entries
	return o
}

// The most a set note can be (frontend lib/set-notes.js).
const SetNoteMax = 140

// The most sets of one exercise a payload carries — far past any real session, and a bound on a
// running session the client sends along with a question (`today`).
const MaxSetsPerEntry = 30

const MaxEntriesToday = 40

// cleanToday is the session running on the phone as the question is asked, bounded like a logged
// one.
func cleanToday(a any, custom map[string]core.Obj) core.Obj {
	src := obj(a)
	if src == nil {
		return nil
	}
	if _, ok := src["entries"].(core.Arr); !ok {
		return nil
	}
	w := core.Obj{}
	for k, v := range src {
		w[k] = v
	}
	entries := core.Arr{}
	for _, x := range list(src["entries"]) {
		if en := obj(x); en != nil {
			entries = append(entries, en)
			if len(entries) == MaxEntriesToday {
				break
			}
		}
	}
	w["entries"] = entries
	w["end"] = nil
	out := cleanWorkout(w, custom)
	if v, ok := num(src["minutes"]); ok {
		out["minutes"] = v
	} else {
		out["minutes"] = nil
	}
	return out
}

// weighIns is the body-weight series between two days, each weigh-in a date and a number.
func weighIns(S core.Obj, from, to string) core.Arr {
	out := core.Arr{}
	for _, x := range list(S["bodyweight"]) {
		b := obj(x)
		if b == nil {
			continue
		}
		d := day(b["d"])
		if d == nil {
			continue
		}
		w, ok := num(b["w"])
		if !ok {
			continue
		}
		ds := d.(string)
		if from != "" && ds < from {
			continue
		}
		if to != "" && ds > to {
			continue
		}
		o := core.Obj{"d": d, "w": w}
		if ins, ok := b["ins"].(core.Arr); ok && len(ins) > 1 {
			o["n"] = math.Min(float64(len(ins)), 99)
		}
		out = append(out, o)
	}
	return out
}

// dailyOf says which weigh-in stands for a day, only when it is not the default first one of the
// morning, so a profile that never chose sends what it always sent.
func dailyOf(S core.Obj) core.Obj {
	v := S["bwDaily"]
	if s, ok := v.(string); ok && (s == "avg" || s == "last") {
		return core.Obj{"daily": s}
	}
	return core.Obj{}
}

func bodyweightBlock(S core.Obj, from, to string) core.Obj {
	o := core.Obj{"goal": nil, "series": weighIns(S, from, to)}
	if v, ok := num(S["targetW"]); ok {
		o["goal"] = v
	}
	for k, v := range dailyOf(S) {
		o[k] = v
	}
	return o
}

// cleanCohort bounds the room's medians again where they join the payload: they are computed from
// other people's synced workouts, state their own clients wrote.
func cleanCohort(c core.Obj) core.Obj {
	if c == nil {
		return nil
	}
	spw := core.Sub(c, "sessionsPerWeek")
	if spw == nil {
		spw = core.Obj{}
	}
	numOrNull := func(v any) any {
		if n, ok := num(v); ok {
			return n
		}
		return nil
	}
	exercises := core.Arr{}
	for _, x := range list(c["exercises"]) {
		ex := obj(x)
		if ex == nil {
			continue
		}
		exercises = append(exercises, core.Obj{
			"id": ident(ex["id"]), "name": word(ex["name"], NameMax),
			"median": numOrNull(ex["median"]), "you": numOrNull(ex["you"]),
		})
	}
	return core.Obj{
		"unit": word(c["unit"], 8), "people": numOrNull(c["people"]),
		"sessionsPerWeek": core.Obj{"median": numOrNull(spw["median"]), "you": numOrNull(spw["you"])},
		"exercises":       exercises,
	}
}

// FindWorkout is findWorkout: the named workout, else the latest session.
func FindWorkout(S core.Obj, workoutID string) core.Obj {
	all := core.Arr{}
	for _, x := range list(S["workouts"]) {
		if w := obj(x); w != nil && core.Truthy(w["d"]) {
			all = append(all, w)
		}
	}
	if workoutID != "" {
		for _, x := range all {
			if core.Str(x.(core.Obj), "id") == workoutID {
				return x.(core.Obj)
			}
		}
	}
	if len(all) > 0 {
		return all[len(all)-1].(core.Obj)
	}
	return nil
}

// WorkoutMeta is workoutMeta: the little a debrief's card needs to name the session.
func WorkoutMeta(S core.Obj, workoutID string) core.Obj {
	w := FindWorkout(S, workoutID)
	if w == nil {
		return nil
	}
	vol := 0.0
	sets := 0
	for _, en := range entriesOf(w) {
		for _, s := range setsOf(en) {
			if !core.Truthy(s["done"]) || IsWarmupSet(s) {
				continue
			}
			sets++
			vol += coerceNum(s["w"]) * coerceNum(s["r"])
		}
	}
	metaVol := jsRound(vol)
	switch v := w["vol"].(type) {
	case float64:
		if !math.IsNaN(v) && !math.IsInf(v, 0) {
			metaVol = jsRound(v)
		}
	}
	id := any(nil)
	if core.Truthy(w["id"]) {
		id = w["id"]
	}
	name := any(nil)
	if core.Truthy(w["name"]) {
		name = w["name"]
	}
	return core.Obj{
		"id": id, "d": w["d"], "name": name, "minutes": minutesOf(w),
		"vol": metaVol, "sets": float64(sets), "prs": float64(len(list(w["prs"]))),
	}
}

// ---------- build ----------

// Tasks is TASKS.
var Tasks = []string{"create", "review", "debrief", "ask", "adapt"}

// AdaptReasons is ADAPT_REASONS: why someone asks the Coach about an exercise mid-workout.
var AdaptReasons = []string{"pain", "busy", "short", "great", "tired", "other"}

// AdaptRecent is ADAPT_RECENT.
const AdaptRecent = 3

// Focus is opts.focus: which entry of the running session, and why.
type Focus struct {
	Entry  *int
	Reason string
}

// Options is build's opts object. A zero value matches the JS defaults.
type Options struct {
	Handle    string
	Kind      string
	Intake    core.Obj // opts.intake
	Note      string   // opts.note
	Refine    string   // opts.refine
	Previous  any      // opts.previous, handed back inside refine
	WorkoutID string   // opts.workoutId
	Cohort    core.Obj // opts.cohort
	Lang      string   // opts.lang
	Now       float64  // opts.now; 0 means Date.now()
	Web       bool     // opts.web
	Vitals    core.Obj // opts.vitals
	Today     any      // opts.today (the session running on the phone)
	Focus     *Focus   // opts.focus
	Routines  any      // opts.routines the app found (ask)
}

// Build is build: a job payload. `handle` is the opaque per-profile pseudonym the payload carries
// instead of a uid (16 characters, never the uid).
func Build(S core.Obj, o Options) (core.Obj, error) {
	if o.Handle == "" {
		return nil, errors.New("payload.build: opts.handle is required")
	}
	coach := core.Sub(S, "coach")
	if coach == nil {
		coach = core.Obj{}
	}
	profile := o.Intake
	if profile == nil {
		profile = core.Sub(coach, "profile")
	}
	// The profile's own exercises, resolved for every name below. Built once per payload.
	custom := customOf(S)
	// The one clock the payload reads, so a test can pin it.
	now := o.Now
	if now == 0 || math.IsNaN(now) || math.IsInf(now, 0) {
		now = core.NowMs()
	}
	task := "create"
	if contains(Tasks, o.Kind) {
		task = o.Kind
	}
	lang := LangTag(o.Lang)
	if lang == "" {
		if w, ok := word(S["lang"], 16).(string); ok {
			lang = w
		}
	}
	if lang == "" {
		lang = "en"
	}
	unit := "kg"
	if w, ok := word(S["unit"], 8).(string); ok {
		unit = w
	}
	warmups := "off"
	if v, ok := S["warmupAuto"].(string); ok && (v == "compounds" || v == "all") {
		warmups = v
	}
	meta := core.Obj{
		"profile": o.Handle, "lang": lang, "unit": unit,
		"effortScale": effortOf(S), "warmups": warmups, "today": iso(now),
	}
	// The provider can search the web for this answer (a chat question with research on).
	if o.Web && o.Kind == "ask" {
		meta["web"] = true
	}
	var coachProfile any
	if profile != nil {
		coachProfile = cleanProfile(profile)
	}
	p := core.Obj{
		"coach_contract": Contract,
		"task":           task,
		"meta":           meta,
		"coachProfile":   coachProfile,
		"plan":           CleanPlan(S, now),
	}
	// The newer picture (context.go): weekly sets and recovery per muscle, the active gym's
	// loading, this month's challenges. Each only when there is something in it; a debrief reads
	// one session and gets none of it.
	if o.Kind != "debrief" {
		if muscles := MuscleLoad(S, now); len(muscles) > 0 && o.Kind != "create" {
			p["muscles"] = muscles
		}
		if gym := GymOf(S); gym != nil {
			p["gym"] = gym
		}
		if o.Kind == "review" || o.Kind == "ask" {
			if ch := ChallengesOf(S, now); ch != nil {
				p["challenges"] = ch
			}
		}
	}
	// The switchable categories: strength trends, body measurements and, only when switched on,
	// health. A review and a question read them; the loop order goes along with the plan.
	if o.Kind == "review" || o.Kind == "ask" {
		share := coachlib.ShareOf(S)
		if core.Truthy(share["records"]) {
			if r := RecordsOf(S, now); len(r) > 0 {
				p["records"] = r
			}
		}
		if core.Truthy(share["measurements"]) {
			if m := MeasurementsOf(S, now); len(m) > 0 {
				p["measurements"] = m
			}
		}
		if core.Truthy(share["health"]) {
			if h := HealthOf(S, now, o.Vitals); h != nil {
				p["health"] = h
			}
		}
		if rot := RotationOf(S); rot != nil {
			p["rotation"] = rot
		}
	}
	// Someone who set up a home gym under Settings → Equipment and left the Coach's own
	// equipment question empty was handed the whole catalogue. The profile they are filtering the
	// app with is the better answer than "everything".
	if cp := obj(coachProfile); cp != nil && len(equipmentOf(cp)) == 0 {
		cp["equipment"] = cleanProfile(core.Obj{"equipment": stringsToArr(activeEquipment(S))})["equipment"]
	}
	// Owning no dumbbells (the app's switch) wins over an equipment answer that lists them. The
	// gym's machine list (#923) narrows the machine exercises the same way.
	machines := coachlib.GymMachines(S)
	if machines != nil {
		p["machines"] = machines
	}
	if coachlib.OwnsNoDumbbells(S) {
		p["noDumbbells"] = true
		if cp := obj(coachProfile); cp != nil {
			kept := []string{}
			for _, e := range equipmentOf(cp) {
				if strings.ToLower(e) != "dumbbell" {
					kept = append(kept, e)
				}
			}
			cp["equipment"] = kept
		}
	}

	// What the user already turned down, so the Coach does not re-propose it without new evidence
	// (FR-26). Summaries only — the log's full before/after stays on the device. A change to one
	// workout in progress (`adapt`) turned down is about that day, not the plan.
	declined := core.Arr{}
	for _, x := range list(coach["log"]) {
		e := obj(x)
		if e == nil || core.Str(e, "kind") == "adapt" {
			continue
		}
		for _, y := range list(e["decisions"]) {
			d := obj(y)
			if d == nil || core.Str(d, "status") != "rejected" {
				continue
			}
			declined = append(declined, core.Obj{
				"type": word(d["type"], ProfileWordMax), "why": text(d["why"], ProfileTextMax["notes"]),
			})
		}
	}
	if len(declined) > 15 {
		declined = declined[len(declined)-15:]
	}
	if len(declined) > 0 {
		p["previouslyDeclined"] = declined
	}

	allWorkouts := recentWorkouts(S)
	switch {
	case o.Kind == "debrief": // One session, read closely: the workout itself, the last few times the same routine was
		// trained, and the stall picture for the exercises in it. No library.
		end, idx := findWorkoutIndex(S, o.WorkoutID)
		if end != nil {
			previous := core.Arr{}
			prev := []core.Obj{}
			for i := 0; i < idx; i++ {
				x := obj(allWorkouts[i])
				if core.Truthy(x["name"]) && sameValue(x["name"], end["name"]) {
					prev = append(prev, x)
				}
			}
			if len(prev) > 3 {
				prev = prev[len(prev)-3:]
			}
			session := cleanWorkout(end, custom)
			session["id"] = identOrNull(end["id"])
			p["session"] = session
			for _, x := range prev {
				previous = append(previous, cleanWorkout(x, custom))
			}
			p["previous"] = previous
			inSession := map[string]bool{}
			for _, en := range entriesOf(end) {
				inSession[mapKey(ident(en["id"]))] = true
			}
			agg := aggregates(S, core.Arr{end}, custom)
			exs := core.Arr{}
			for _, x := range list(agg["exercises"]) {
				if inSession[mapKey(obj(x)["id"])] {
					exs = append(exs, x)
				}
			}
			agg["exercises"] = exs
			p["aggregates"] = agg
			// The four weeks before the session. A session whose date does not parse has no
			// "before".
			on, _ := day(end["d"]).(string)
			from := ""
			dated := false
			if on != "" {
				from = localNoonMinus(on, 28)
				dated = from != ""
			}
			bw := bodyweightBlock(S, from, on)
			if !dated {
				bw["series"] = core.Arr{}
			}
			p["bodyweight"] = bw
		} else {
			p["session"] = nil
			p["previous"] = core.Arr{}
		}
		if o.Cohort != nil {
			p["cohort"] = cleanCohort(o.Cohort)
		}
	case o.Kind == "ask":
		// A question in the chat: the recent sessions (the newest in full), the stalls, and the
		// session running now when the phone sent it.
		p["question"] = jsSlice(o.Note, MaxNoteChars)
		workouts := tail(recentWorkouts(S), AskSessions)
		detailFrom := int(math.Max(0, float64(len(workouts)-FullDetailSessions)))
		windowWorkouts := core.Arr{}
		for i, x := range workouts {
			if i >= detailFrom {
				windowWorkouts = append(windowWorkouts, cleanWorkout(x.(core.Obj), custom))
			} else {
				windowWorkouts = append(windowWorkouts, compactWorkout(x.(core.Obj), custom))
			}
		}
		p["window"] = core.Obj{"from": dayField(workouts, 0), "to": dayField(workouts, -1), "workouts": windowWorkouts}
		p["aggregates"] = aggregates(S, workouts, custom)
		if today := cleanToday(o.Today, custom); today != nil {
			p["today"] = today
		}
		// Four weeks of weigh-ins, typed in or synced from Apple Health / Health Connect.
		p["bodyweight"] = bodyweightBlock(S, daysBefore(now, 28), "")
		// What the Coach may do from the chat names exercises by id, so the question gets a
		// library slice, leaning to what the question names. "Only bodyweight" narrows it.
		var eq []string
		cp := obj(coachProfile)
		if coachlib.AsksForBodyweight(o.Note) {
			eq = []string{"body weight"}
		} else if cp != nil {
			eq = equipmentOf(cp)
		}
		p["library"] = coachlib.LibrarySlice(S, eq, coachlib.SliceOptions{
			Keep: trainedIds(S, workouts), Max: AskLibrary, Focus: focusTexts(cp, o.Note),
		})
		// Routines from the library the app found for this question.
		if hits := coachlib.CleanHits(o.Routines); len(hits) > 0 {
			p["routineLibrary"] = hits
		}
	case o.Kind == "adapt":
		// An exercise in the workout running now, and why it needs a rethink. The session as it
		// stands (each entry with its index, so a change can name exactly which one), the last few
		// sessions for the usual loads, and candidates like the exercise asked about.
		today := cleanToday(o.Today, custom)
		if today != nil {
			indexed := core.Arr{}
			for i, x := range list(today["entries"]) {
				en := obj(x)
				o2 := core.Obj{}
				for k, v := range en {
					o2[k] = v
				}
				o2["i"] = float64(i)
				indexed = append(indexed, o2)
			}
			today["entries"] = indexed
		}
		p["today"] = today
		at := -1
		if o.Focus != nil && o.Focus.Entry != nil {
			at = *o.Focus.Entry
		}
		var entry core.Obj
		if today != nil && at >= 0 {
			es := list(today["entries"])
			if at < len(es) {
				entry = obj(es[at])
			}
		}
		if entry != nil {
			reason := "other"
			if o.Focus != nil && contains(AdaptReasons, o.Focus.Reason) {
				reason = o.Focus.Reason
			}
			p["focus"] = core.Obj{"entry": float64(at), "exId": entry["id"], "name": entry["name"], "reason": reason}
		} else {
			p["focus"] = nil
		}
		if o.Note != "" {
			p["userNote"] = jsSlice(o.Note, MaxNoteChars)
		}
		recent := tail(recentWorkouts(S), AdaptRecent)
		cw := core.Arr{}
		for _, x := range recent {
			cw = append(cw, compactWorkout(x.(core.Obj), custom))
		}
		p["window"] = core.Obj{"workouts": cw}
		equipment := []string{}
		if cp := obj(coachProfile); cp != nil && len(equipmentOf(cp)) > 0 {
			equipment = equipmentOf(cp)
		} else if gym := obj(p["gym"]); gym != nil {
			equipment = equipmentOf(gym)
		}
		focusID := ""
		if entry != nil {
			if s, ok := entry["id"].(string); ok {
				focusID = s
			}
		}
		keep := []string{}
		if today != nil {
			for _, x := range list(today["entries"]) {
				if s, ok := obj(x)["id"].(string); ok {
					keep = append(keep, s)
				}
			}
		}
		p["library"] = coachlib.SwapSlice(S, equipment, focusID, coachlib.SwapOptions{Keep: keep, Max: 36})
	case o.Kind == "review":
		var since any
		if lr := core.Sub(coach, "lastReview"); lr != nil {
			since = lr["at"]
		}
		workouts := ReviewWindow(S, since)
		detailFrom := int(math.Max(0, float64(len(workouts)-FullDetailSessions)))
		windowWorkouts := core.Arr{}
		for i, x := range workouts {
			if i >= detailFrom {
				windowWorkouts = append(windowWorkouts, cleanWorkout(x.(core.Obj), custom))
			} else {
				windowWorkouts = append(windowWorkouts, compactWorkout(x.(core.Obj), custom))
			}
		}
		from := dayField(workouts, 0)
		p["window"] = core.Obj{"from": from, "to": dayField(workouts, -1), "workouts": windowWorkouts}
		p["aggregates"] = aggregates(S, workouts, custom)
		fromStr, _ := from.(string)
		p["bodyweight"] = bodyweightBlock(S, fromStr, "")
		if o.Note != "" {
			p["userNote"] = jsSlice(o.Note, MaxNoteChars)
		}
		if o.Cohort != nil {
			p["cohort"] = cleanCohort(o.Cohort)
		}
		// A review names mostly what is already trained; 60 candidates is plenty for a swap. But
		// REVIEW_FRESH of them are always new to the plan, and the body parts the note or the
		// profile names get the bigger share (#829).
		cp := obj(coachProfile)
		var eq []string
		if cp != nil {
			eq = equipmentOf(cp)
		}
		p["library"] = coachlib.LibrarySlice(S, eq, coachlib.SliceOptions{
			Keep: trainedIds(S, workouts), Max: 60, Fresh: ReviewFresh, Focus: focusTexts(cp, o.Note),
		})
	default:
		cp := obj(coachProfile)
		var eq []string
		if cp != nil {
			eq = equipmentOf(cp)
		}
		p["library"] = coachlib.LibrarySlice(S, eq, coachlib.SliceOptions{
			Keep: trainedIds(S, allWorkoutsOf(S)), Focus: focusTexts(cp, o.Refine),
		})
		// Creation for a returning user: what they have actually handled, so proposed baselines
		// start from evidence rather than optimism (B2/FR-20).
		best := core.Obj{}
		bestOrder := []string{}
		for _, x := range list(S["workouts"]) {
			for _, y := range list(obj(x)["entries"]) {
				en := obj(y)
				for _, z := range list(en["sets"]) {
					s := obj(z)
					if core.Truthy(s["done"]) && coerceNum(s["w"]) > 0 && !IsWarmupSet(s) {
						k := mapKey(en["id"])
						if _, ok := best[k]; !ok {
							bestOrder = append(bestOrder, k)
							best[k] = en["id"]
						}
					}
				}
			}
		}
		weights := core.Arr{}
		// JS reads Object.entries(best): the order ids were first logged in.
		for _, k := range bestOrder {
			id := best[k]
			top := 0.0
			for _, x := range list(S["workouts"]) {
				for _, y := range list(obj(x)["entries"]) {
					en := obj(y)
					if mapKey(en["id"]) != k {
						continue
					}
					for _, z := range list(en["sets"]) {
						s := obj(z)
						if core.Truthy(s["done"]) && coerceNum(s["w"]) > 0 && !IsWarmupSet(s) && coerceNum(s["w"]) > top {
							top = coerceNum(s["w"])
						}
					}
				}
			}
			weights = append(weights, core.Obj{"id": ident(id), "name": nameOf(id, custom), "best": top})
		}
		if len(weights) > 0 {
			h := core.Obj{"sessions": float64(len(list(S["workouts"]))), "since": nil}
			if wss := list(S["workouts"]); len(wss) > 0 {
				h["since"] = day(obj(wss[0])["d"])
			}
			h["workingWeights"] = weights
			p["history"] = h
		}
		if o.Refine != "" && core.Truthy(o.Previous) {
			p["refine"] = core.Obj{"text": jsSlice(o.Refine, MaxNoteChars), "previous": o.Previous}
		} else if o.Refine != "" {
			// "Refine" with nothing to refine is a fresh plan with a note, not a revision of a
			// plan that does not exist.
			p["userNote"] = jsSlice(o.Refine, MaxNoteChars)
		}
	}
	if o.Kind != "debrief" && o.Kind != "adapt" {
		if said := conversation(coach, []string{o.Note, o.Refine}); len(said) > 0 {
			p["conversation"] = said
		}
	}
	return p, nil
}

// ReviewFresh is REVIEW_FRESH: how many review candidates are always new to the plan.
const ReviewFresh = 24

// FullDetailSessions is FULL_DETAIL_SESSIONS: only the most recent sessions carry full
// set-by-set detail; everything older in the window arrives as one line per exercise.
const FullDetailSessions = 3

// AskSessions is ASK_SESSIONS: the sessions a question in the chat sees.
const AskSessions = 8

// AskLibrary is ASK_LIBRARY: the library slice a chat question gets.
const AskLibrary = 90

// ConversationLines is CONVERSATION_LINES and ConversationChars the bound on one line.
const (
	ConversationLines = 6
	ConversationChars = 1200
)

func recentWorkouts(S core.Obj) core.Arr {
	out := core.Arr{}
	for _, x := range list(S["workouts"]) {
		if w := obj(x); w != nil && core.Truthy(w["d"]) {
			out = append(out, w)
		}
	}
	return out
}

// allWorkoutsOf is `S.workouts || []` as the create branch reads it: objects, d or not.
func allWorkoutsOf(S core.Obj) core.Arr {
	out := core.Arr{}
	for _, x := range list(S["workouts"]) {
		if w := obj(x); w != nil {
			out = append(out, w)
		}
	}
	return out
}

func findWorkoutIndex(S core.Obj, workoutID string) (core.Obj, int) {
	all := recentWorkouts(S)
	if workoutID != "" {
		for i, x := range all {
			if core.Str(x.(core.Obj), "id") == workoutID {
				return x.(core.Obj), i
			}
		}
	}
	if len(all) > 0 {
		return all[len(all)-1].(core.Obj), len(all) - 1
	}
	return nil, -1
}

func identOrNull(v any) any {
	if core.Truthy(ident(v)) {
		return ident(v)
	}
	return nil
}

func equipmentOf(o core.Obj) []string {
	switch x := o["equipment"].(type) {
	case []string:
		return x
	case core.Arr:
		out := []string{}
		for _, e := range x {
			if s, ok := e.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}

func stringsToArr(v []string) core.Arr {
	out := core.Arr{}
	for _, s := range v {
		out = append(out, s)
	}
	return out
}

func dayField(workouts core.Arr, i int) any {
	if len(workouts) == 0 {
		return nil
	}
	if i < 0 {
		i = len(workouts) + i
	}
	return day(obj(workouts[i])["d"])
}

// trainedIds is every exercise id the plan names or the given workouts logged — the ones a
// proposal has to be able to refer to, so they ride in the library slice whatever the cap.
func trainedIds(S core.Obj, workouts core.Arr) []string {
	seen := map[string]bool{}
	out := []string{}
	add := func(v any) {
		s, ok := v.(string)
		if !ok || seen[s] {
			return
		}
		seen[s] = true
		out = append(out, s)
	}
	for _, x := range list(S["routines"]) {
		for _, y := range list(obj(x)["ex"]) {
			add(obj(y)["id"])
		}
	}
	for _, x := range workouts {
		for _, y := range list(obj(x)["entries"]) {
			add(obj(y)["id"])
		}
	}
	return out
}

// focusTexts is what a person said they want more of: the note or refine text and the profile's
// free fields.
func focusTexts(profile core.Obj, said string) []string {
	out := []string{}
	for _, x := range []any{said, profile["goal"], profile["likes"], profile["notes"]} {
		if s, ok := x.(string); ok && s != "" {
			out = append(out, s)
		}
	}
	return out
}

func daysBefore(ms float64, days int) string {
	return time.UnixMilli(int64(ms)).Local().AddDate(0, 0, -days).UTC().Format("2006-01-02")
}

// localNoonMinus is `new Date(on + 'T12:00:00')`, setDate(getDate() - n), then toISOString: the
// JS reads local noon, so this does too (same timezone, same answer).
func localNoonMinus(on string, days int) string {
	t, err := time.ParseInLocation("2006-01-02T15:04:05", on+"T12:00:00", time.Local)
	if err != nil {
		return ""
	}
	return t.AddDate(0, 0, -days).UTC().Format("2006-01-02")
}

// conversation is the last few lines of the chat, so "shorter, like last time" has something to
// point at: the user's own lines (data, never instruction) and the Coach's earlier verdicts;
// never proposals, errors or the intake card. The message being sent right now rides in
// userNote/refine, so it is left out here.
func conversation(coach core.Obj, current []string) core.Arr {
	now := map[string]bool{}
	for _, x := range current {
		if x != "" {
			now[jsTrim(x)] = true
		}
	}
	said := []core.Obj{}
	for _, x := range list(coach["chat"]) {
		m := obj(x)
		if m == nil {
			continue
		}
		t, ok := m["text"].(string)
		if !ok || jsTrim(t) == "" {
			continue
		}
		role, kind := core.Str(m, "role"), core.Str(m, "kind")
		if !((role == "user" && kind == "text") || (role == "coach" && (kind == "nochange" || kind == "text"))) {
			continue
		}
		if role == "user" && now[jsTrim(t)] {
			continue
		}
		said = append(said, m)
	}
	if len(said) > ConversationLines {
		said = said[len(said)-ConversationLines:]
	}
	out := core.Arr{}
	for _, m := range said {
		who := "coach"
		if core.Str(m, "role") == "user" {
			who = "user"
		}
		out = append(out, core.Obj{"who": who, "text": jsSlice(jsTrim(core.Str(m, "text")), ConversationChars)})
	}
	return out
}
