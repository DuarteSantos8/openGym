package coachlib

// The routines library the Coach can search and import from (coach-146).
//
// Sources plug in as indexes of one small JSON format (docs/ROUTINES_LIBRARY.md): the built-in
// starter plans today, the opengym.ch community routines when that index exists (read from a
// configurable URL by the app, never by the server). Every entry is normalised here, field by
// field, and only catalogue exercise ids survive, so whatever an index says, an import is a plan
// the app can run. Searching is plain word matching: small, deterministic, the same on every
// runtime, and it only decides which few entries the model gets to see.

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"

	"app/core"
)

const (
	// Format is FORMAT.
	Format = "opengym-routines"
	// FormatVersion is FORMAT_VERSION.
	FormatVersion = 1
	// DefaultIndexURL is DEFAULT_INDEX_URL.
	DefaultIndexURL = "https://opengym.ch/routines/index.json"
	// MaxEntries is MAX_ENTRIES.
	MaxEntries = 500
	// MaxSessions is MAX_SESSIONS.
	MaxSessions = 7
	// MaxExercises is MAX_EXERCISES.
	MaxExercises = 20
)

// Goals is GOALS.
var Goals = []string{"strength", "muscle", "general", "fatloss", "endurance"}

// Levels is LEVELS.
var Levels = []string{"beginner", "intermediate", "advanced"}

var (
	entryID   = regexp.MustCompile(`^[a-z0-9][a-z0-9/_.-]{1,79}$`)
	entryURL  = regexp.MustCompile(`^https://\S{1,300}$`)
	entryLang = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z]{2,4})?$`)
)

// cleanStr is routine-library's str: a trimmed, capped string, or no value.
func cleanStr(v any, n int) (string, bool) {
	s, ok := v.(string)
	if !ok {
		return "", false
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return "", false
	}
	return jsSlice(s, n), true
}

// cleanInt is routine-library's int: a whole number in [lo, hi], or no value.
func cleanInt(v any, lo, hi int) (float64, bool) {
	n, ok := v.(float64)
	if !ok || n != math.Trunc(n) || n < float64(lo) || n > float64(hi) {
		return 0, false
	}
	return n, true
}

func cleanExercise(v any) (core.Obj, bool) {
	e, ok := v.(core.Obj)
	if !ok {
		return nil, false
	}
	id, ok := e["id"].(string)
	if !ok || !LibraryHas(id) {
		return nil, false
	}
	sets := 3.0
	if n, ok := cleanInt(e["sets"], 1, 10); ok {
		sets = n
	}
	out := core.Obj{"id": id, "sets": sets}
	if sec, ok := cleanInt(e["sec"], 5, 3600); ok {
		out["sec"] = sec
	} else {
		reps := 10.0
		if n, ok := cleanInt(e["reps"], 1, 100); ok {
			reps = n
		}
		out["reps"] = reps
	}
	if _, ok := cleanInt(e["rest"], 0, 600); ok {
		out["rest"] = e["rest"]
	}
	return out, true
}

// CleanEntry is cleanEntry: one index entry as the app will use it, or nil when it cannot be one
// (no title, no session with a catalogue exercise in it, an exercise the catalogue does not hold).
func CleanEntry(raw any) core.Obj {
	m, ok := raw.(core.Obj)
	if !ok {
		return nil
	}
	id := ""
	if s, ok := m["id"].(string); ok && entryID.MatchString(s) {
		id = s
	}
	title, hasTitle := cleanStr(m["title"], 80)
	if id == "" || !hasTitle {
		return nil
	}
	sessions := core.Arr{}
	list := core.List(m, "sessions")
	if len(list) > MaxSessions {
		list = list[:MaxSessions]
	}
	for _, sv := range list {
		s, ok := sv.(core.Obj)
		if !ok {
			return nil
		}
		exList := core.List(s, "exercises")
		if len(exList) > MaxExercises {
			exList = exList[:MaxExercises]
		}
		ex := core.Arr{}
		// An exercise the catalogue does not hold means the entry was written for another
		// catalogue: importing it short of that exercise would be a different routine than the one
		// described.
		for _, xv := range exList {
			x, ok := cleanExercise(xv)
			if !ok {
				ex = core.Arr{}
				break
			}
			ex = append(ex, x)
		}
		if len(ex) == 0 {
			return nil
		}
		name, okName := cleanStr(s["name"], 40)
		if !okName {
			name = "Day " + strconv.Itoa(len(sessions)+1)
		}
		sessions = append(sessions, core.Obj{"name": name, "exercises": ex})
	}
	if len(sessions) == 0 {
		return nil
	}
	schedule := core.Arr{}
	for _, pv := range core.List(m, "schedule") {
		p, ok := pv.(core.Arr)
		if !ok || len(p) < 2 {
			continue
		}
		if _, ok := cleanInt(p[0], 0, 6); !ok {
			continue
		}
		if _, ok := cleanInt(p[1], 0, len(sessions)-1); !ok {
			continue
		}
		schedule = append(schedule, core.Arr{p[0], p[1]})
	}
	if len(schedule) > 7 {
		schedule = schedule[:7]
	}
	equipment := core.Arr{}
	seenEq := map[string]bool{}
	for _, ev := range core.List(m, "equipment") {
		s, ok := cleanStr(ev, 30)
		if !ok {
			continue
		}
		s = strings.ToLower(s)
		if seenEq[s] {
			continue
		}
		seenEq[s] = true
		equipment = append(equipment, s)
	}
	if len(equipment) > 12 {
		equipment = equipment[:12]
	}
	if len(equipment) == 0 {
		equipment = core.Arr{}
		for _, eq := range equipmentOf(sessions) {
			equipment = append(equipment, eq)
		}
	}
	language := "en"
	if s, ok := m["language"].(string); ok && entryLang.MatchString(s) {
		language = s
	}
	out := core.Obj{
		"id": id, "title": title,
		"author":      nilStr(m["author"], 60),
		"goal":        nilPick(containsStr(Goals, core.Str(m, "goal")), core.Str(m, "goal")),
		"level":       nilPick(containsStr(Levels, core.Str(m, "level")), core.Str(m, "level")),
		"split":       nilStr(m["split"], 30),
		"duration":    nilInt(m["duration"], 5, 300),
		"equipment":   equipment,
		"language":    language,
		"description": nilStr(m["description"], 400),
	}
	days := len(schedule)
	if days == 0 {
		days = len(sessions)
	}
	if n, ok := cleanInt(m["days"], 1, 7); ok {
		days = int(n)
	}
	out["days"] = float64(days)
	if u, ok := m["url"].(string); ok && entryURL.MatchString(u) {
		out["url"] = u
	}
	out["sessions"] = sessions
	if len(schedule) > 0 {
		out["schedule"] = schedule
	}
	return out
}

// nilStr is str(v, n) or null.
func nilStr(v any, n int) any {
	if s, ok := cleanStr(v, n); ok {
		return s
	}
	return nil
}

// nilPick is `GOALS.includes(v) ? v : null` and its level twin.
func nilPick(ok bool, v string) any {
	if ok {
		return v
	}
	return nil
}

// nilInt is int(v, lo, hi), which is null when the number is not in range.
func nilInt(v any, lo, hi int) any {
	if n, ok := cleanInt(v, lo, hi); ok {
		return n
	}
	return nil
}

// equipmentOf is equipmentOf: what a set of sessions needs, minus body weight.
func equipmentOf(sessions core.Arr) []string {
	set := map[string]bool{}
	for _, sv := range sessions {
		s, _ := sv.(core.Obj)
		for _, xv := range core.List(s, "exercises") {
			x, _ := xv.(core.Obj)
			if e := LibByID[core.Str(x, "id")]; e != nil && e.EQ != "" && e.EQ != "body weight" {
				set[e.EQ] = true
			}
		}
	}
	out := make([]string, 0, len(set))
	for k := range set {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Index is what normalizeIndex answers: the entries, or why the index was refused.
type Index struct {
	Entries []core.Obj
	Error   string
}

// NormalizeIndex is normalizeIndex: a whole index, normalised, with the broken ones left out.
func NormalizeIndex(raw any) Index {
	m, ok := raw.(core.Obj)
	if !ok || core.Str(m, "format") != Format {
		return Index{Entries: []core.Obj{}, Error: "not an openGym routines index"}
	}
	version, present := m["version"]
	if n, ok := version.(float64); !ok || n != FormatVersion {
		shown := "undefined"
		if present {
			shown = jsText(version)
		}
		return Index{Entries: []core.Obj{}, Error: "index version " + shown + " is not " + strconv.Itoa(FormatVersion)}
	}
	seen := map[string]bool{}
	entries := []core.Obj{}
	list := core.List(m, "routines")
	if len(list) > MaxEntries {
		list = list[:MaxEntries]
	}
	for _, r := range list {
		e := CleanEntry(r)
		if e == nil {
			continue
		}
		id := core.Str(e, "id")
		if seen[id] {
			continue
		}
		seen[id] = true
		entries = append(entries, e)
	}
	return Index{Entries: entries}
}

// starterMeta is STARTER_META: the chooser's English names and the facts the model needs.
var starterMeta = map[string]struct{ title, goal, level, split string }{
	"ppl":         {"Push, pull, legs", "muscle", "intermediate", "ppl"},
	"upper-lower": {"Upper / lower", "muscle", "intermediate", "upper-lower"},
	"full-body":   {"Full body", "general", "beginner", "full-body"},
	"5x5":         {"5×5 strength", "strength", "beginner", "full-body"},
	"home-bw":     {"Bodyweight at home", "general", "beginner", "full-body"},
	"dumbbells":   {"Dumbbells only", "general", "beginner", "full-body"},
	"bands":       {"Resistance bands", "general", "beginner", "full-body"},
	"hotel":       {"Hotel room", "general", "beginner", "full-body"},
}

var (
	builtinOnce sync.Once
	builtinIdx  []core.Obj
)

// BuiltinIndex is builtinIndex: the built-in starter plans, in the index format.
func BuiltinIndex() []core.Obj {
	builtinOnce.Do(func() {
		out := []core.Obj{}
		for _, key := range StarterPlanKeys {
			plan := StarterPlans[key]
			meta := starterMeta[key]
			keys := make([]string, len(plan.Routines))
			for i, r := range plan.Routines {
				keys[i] = r.Key
			}
			sessions := core.Arr{}
			for _, r := range plan.Routines {
				ex := core.Arr{}
				for _, x := range r.Ex {
					o := core.Obj{"id": x.ID, "sets": x.Sets}
					if x.Mode == "time" {
						o["sec"] = x.Amount
					} else {
						o["reps"] = x.Amount
					}
					ex = append(ex, o)
				}
				sessions = append(sessions, core.Obj{"name": r.Name, "exercises": ex})
			}
			schedule := core.Arr{}
			for _, day := range plan.Schedule {
				i := -1
				for j, k := range keys {
					if k == day.Key {
						i = j
						break
					}
				}
				schedule = append(schedule, core.Arr{float64(day.Day), float64(i)})
			}
			e := CleanEntry(core.Obj{
				"id": "starter/" + key, "author": "openGym", "language": "en",
				"title": meta.title, "goal": meta.goal, "level": meta.level, "split": meta.split,
				"days": float64(len(plan.Schedule)), "duration": 45.0,
				"sessions": sessions, "schedule": schedule,
			})
			if e != nil {
				out = append(out, e)
			}
		}
		builtinIdx = out
	})
	return builtinIdx
}

// BODYWEIGHT is words that ask for a no-equipment plan, in the languages people asked in.
var bodyweightRe = regexp.MustCompile(`(?i)\b(body ?weight|calisthenics?|no equipment|without equipment|at home|home workout|eigengewicht|ohne gerate|sans materiel|poids du corps|peso corporal|peso corporeo|senza attrezzi|sin equipo|sem equipamento|pull[- ]?up bar|klimmzugstange)\b`)

// AsksForBodyweight is asksForBodyweight.
func AsksForBodyweight(text string) bool { return bodyweightRe.MatchString(unaccented(text)) }

// SearchOptions is searchRoutines' options object.
type SearchOptions struct {
	Text      string
	Equipment []string
	// Limit is how many entries to answer; 0 means 6.
	Limit int
}

// SearchRoutines is searchRoutines: the few entries worth showing the model for this question —
// word overlap with the title, split, goal and description, a plan that fits the person's
// equipment first. Empty Equipment means any; a question asking for bodyweight keeps to plans that
// need nothing.
func SearchRoutines(entries []core.Obj, o SearchOptions) []core.Obj {
	limit := o.Limit
	if limit == 0 {
		limit = 6
	}
	q := map[string]bool{}
	for _, w := range words(o.Text) {
		if jsLen(w) > 2 {
			q[w] = true
		}
	}
	bw := AsksForBodyweight(o.Text)
	have := map[string]bool{}
	for _, e := range o.Equipment {
		have[strings.ToLower(e)] = true
	}
	type scored struct {
		e     core.Obj
		score int
	}
	list := []scored{}
	for _, e := range entries {
		eq := core.List(e, "equipment")
		if bw && len(eq) > 0 {
			continue
		}
		fits := len(have) == 0
		if !fits {
			fits = true
			for _, x := range eq {
				if s, ok := x.(string); !ok || !have[s] {
					fits = false
					break
				}
			}
		}
		hay := map[string]bool{}
		for _, part := range []string{
			core.Str(e, "title"), core.Str(e, "split"), core.Str(e, "goal"),
			core.Str(e, "level"), core.Str(e, "description"),
		} {
			for _, w := range words(part) {
				hay[w] = true
			}
		}
		for _, x := range eq {
			for _, w := range words(jsText(x)) {
				hay[w] = true
			}
		}
		score := 0
		for w := range q {
			if hay[w] {
				score += 2
			}
		}
		if bw {
			score += 3
		}
		if fits {
			score++
		}
		if score > 0 {
			list = append(list, scored{e, score})
		}
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].score != list[j].score {
			return list[i].score > list[j].score
		}
		return core.Str(list[i].e, "id") < core.Str(list[j].e, "id")
	})
	if len(list) > limit {
		list = list[:limit]
	}
	out := make([]core.Obj, len(list))
	for i, x := range list {
		out[i] = x.e
	}
	return out
}

// CompactEntry is compactEntry: what the model reads of an entry — enough to describe it and name
// it back by id.
func CompactEntry(e core.Obj) core.Obj {
	out := core.Obj{"id": core.Str(e, "id"), "title": core.Str(e, "title")}
	if a := core.Str(e, "author"); a != "" {
		out["author"] = a
	}
	if g := core.Str(e, "goal"); g != "" {
		out["goal"] = g
	}
	if l := core.Str(e, "level"); l != "" {
		out["level"] = l
	}
	if s := core.Str(e, "split"); s != "" {
		out["split"] = s
	}
	out["days"] = core.Num(e, "days")
	if d := core.Num(e, "duration"); d != 0 {
		out["duration"] = d
	}
	if eq, ok := e["equipment"].(core.Arr); ok {
		out["equipment"] = eq
	} else {
		out["equipment"] = core.Arr{}
	}
	sessions := core.Arr{}
	for _, sv := range core.List(e, "sessions") {
		s, _ := sv.(core.Obj)
		ids := core.Arr{}
		for _, xv := range core.List(s, "exercises") {
			x, _ := xv.(core.Obj)
			ids = append(ids, core.Str(x, "id"))
		}
		sessions = append(sessions, core.Obj{"name": core.Str(s, "name"), "ex": ids})
	}
	out["sessions"] = sessions
	return out
}

// EntryToBundle is entryToBundle: the import as a Coach plan bundle (what validatePlan and
// applyCreatedPlan take).
func EntryToBundle(e core.Obj) core.Obj {
	routines := core.Arr{}
	for i, sv := range core.List(e, "sessions") {
		s, _ := sv.(core.Obj)
		ex := core.Arr{}
		for _, xv := range core.List(s, "exercises") {
			x, _ := xv.(core.Obj)
			o := core.Obj{"id": core.Str(x, "id"), "sets": core.Num(x, "sets")}
			if sec := core.Num(x, "sec"); sec != 0 {
				o["mode"] = "time"
				o["sec"] = sec
			} else {
				o["mode"] = "reps"
				o["reps"] = core.Num(x, "reps")
			}
			ex = append(ex, o)
		}
		routines = append(routines, core.Obj{
			"id": "r" + strconv.Itoa(i), "name": core.Str(s, "name"),
			"emoji": DefaultGlyph, "ex": ex,
		})
	}
	week := core.Obj{}
	for _, pv := range core.List(e, "schedule") {
		p, ok := pv.(core.Arr)
		if !ok || len(p) < 2 {
			continue
		}
		week[jsText(p[0])] = "r" + jsText(p[1])
	}
	return core.Obj{
		"name": jsSlice(core.Str(e, "title"), 40), "summary": core.Str(e, "description"),
		"week": week, "routines": routines,
	}
}

// CleanHits is cleanHits: entries the app sent along with a question (compactEntry shape),
// checked again because the request is the client's. At most 8, catalogue ids only.
func CleanHits(list any) []core.Obj {
	out := []core.Obj{}
	items, _ := list.(core.Arr)
	if len(items) > 8 {
		items = items[:8]
	}
	for _, hv := range items {
		h, ok := hv.(core.Obj)
		if !ok {
			continue
		}
		id, ok := h["id"].(string)
		if !ok || !entryID.MatchString(id) {
			continue
		}
		title, hasTitle := cleanStr(h["title"], 80)
		if !hasTitle {
			continue
		}
		sessions := core.Arr{}
		sessList := core.List(h, "sessions")
		if len(sessList) > MaxSessions {
			sessList = sessList[:MaxSessions]
		}
		for _, sv := range sessList {
			s, ok := sv.(core.Obj)
			if !ok {
				continue
			}
			name, okName := cleanStr(s["name"], 40)
			if !okName {
				name = "Day"
			}
			ex := core.Arr{}
			for _, xv := range core.List(s, "ex") {
				if xs, ok := xv.(string); ok && LibraryHas(xs) {
					ex = append(ex, xs)
				}
			}
			if len(ex) > MaxExercises {
				ex = ex[:MaxExercises]
			}
			if len(ex) == 0 {
				continue
			}
			sessions = append(sessions, core.Obj{"name": name, "ex": ex})
		}
		if len(sessions) == 0 {
			continue
		}
		entry := core.Obj{"id": id, "title": title}
		if a, ok := cleanStr(h["author"], 60); ok {
			entry["author"] = a
		}
		if containsStr(Goals, core.Str(h, "goal")) {
			entry["goal"] = core.Str(h, "goal")
		}
		if containsStr(Levels, core.Str(h, "level")) {
			entry["level"] = core.Str(h, "level")
		}
		if s, ok := cleanStr(h["split"], 30); ok {
			entry["split"] = s
		}
		days := float64(len(sessions))
		if n, ok := cleanInt(h["days"], 1, 7); ok {
			days = n
		}
		entry["days"] = days
		if n, ok := cleanInt(h["duration"], 5, 300); ok {
			entry["duration"] = n
		}
		equipment := core.Arr{}
		for _, ev := range core.List(h, "equipment") {
			if s, ok := cleanStr(ev, 30); ok {
				equipment = append(equipment, s)
			}
		}
		if len(equipment) > 12 {
			equipment = equipment[:12]
		}
		entry["equipment"] = equipment
		entry["sessions"] = sessions
		out = append(out, entry)
	}
	return out
}
