package coachlib

import (
	"math"
	"regexp"
	"sort"
	"strings"

	"app/core"
)

// LibraryHas is libraryHas.
func LibraryHas(id string) bool { _, ok := LibByID[id]; return ok }

// LibraryName is libraryName: the catalogue name for an id, or "" where the JS answers null.
func LibraryName(id string) string {
	if e := LibByID[id]; e != nil {
		return e.N
	}
	return ""
}

// AlwaysAvailable is ALWAYS_AVAILABLE: body weight is never gated by the equipment list, the same
// rule the app's own equipment profiles follow. No equipment stated means the whole catalogue.
const AlwaysAvailable = "body weight"

// EquipmentAllows is equipmentAllows: whether the person's equipment covers a catalogue exercise.
// An id the catalogue does not hold (one of their own exercises) is theirs to judge, not ours.
func EquipmentAllows(equipment []string, id string) bool {
	if len(equipment) == 0 {
		return true
	}
	eq := ""
	if e := LibByID[id]; e != nil {
		eq = strings.ToLower(e.EQ)
	}
	return eq == "" || eq == AlwaysAvailable || containsStr(lowerAll(equipment), eq)
}

// GymMachines is gymMachines: the machine kinds the active gym has, when the app filters by them,
// else nil. No list (or no filter) means the equipment alone decides, as before.
func GymMachines(S core.Obj) []string {
	prof := activeProfile(S)
	if prof == nil {
		return nil
	}
	out := []string{}
	for _, k := range core.List(prof, "machines") {
		if s, ok := k.(string); ok && s != "" && len(s) <= 40 {
			out = append(out, s)
		}
	}
	if len(out) > 64 {
		out = out[:64]
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// MachineAllows is machineAllows: a row without a kind is not a machine, so it always passes.
func MachineAllows(machines []string, id string) bool {
	if len(machines) == 0 {
		return true
	}
	e := LibByID[id]
	return e == nil || e.MK == "" || containsStr(machines, e.MK)
}

// activeProfile is the equipment profile the app is filtering by, or nil.
func activeProfile(S core.Obj) core.Obj {
	if !core.Truthy(S["equipFilterOn"]) {
		return nil
	}
	profs, ok := S["equipProfiles"].(core.Arr)
	if !ok {
		return nil
	}
	active := core.Str(S, "activeEquipId")
	for _, p := range core.Records(profs) {
		if core.Str(p, "id") == active {
			return p
		}
	}
	return nil
}

// OwnsNoDumbbells is ownsNoDumbbells: the app's "I own no dumbbells" switch, kept in the synced
// dumbbell map under `none`.
func OwnsNoDumbbells(S core.Obj) bool {
	return core.Bool(core.Sub(core.Sub(S, "dumbbells"), "none"), "on")
}

// IsDumbbellLift is isDumbbellLift.
func IsDumbbellLift(id string) bool {
	e := LibByID[id]
	return e != nil && strings.ToLower(e.EQ) == "dumbbell"
}

var (
	noTiltBench = regexp.MustCompile(`push[- ]?ups?\b|pushups?\b|plank|pushdown|push press|jump|against (the |a )?wall|on (a )?box|chair|smith bar|suspender|stability ball|step[- ]?up|treadmill|walk|run\b|sprint|bike|cycl`)
	tiltBench   = regexp.MustCompile(`\bincline\b|\bdecline\b`)
	benchWord   = regexp.MustCompile(`\bbench\b`)
)

// selfContained is SELF_CONTAINED: rows that need no bench whatever their name says.
var selfContained = map[string]bool{"leverage machine": true, "sled machine": true, "assisted": true}

// BenchNeedOf is benchNeedOf: 'adjustable', 'flat' or "" for no bench work.
func BenchNeedOf(id string) string {
	e := LibByID[id]
	if e == nil || e.N == "" || selfContained[e.EQ] {
		return ""
	}
	n := strings.ToLower(e.N)
	if tiltBench.MatchString(n) && !noTiltBench.MatchString(n) {
		return "adjustable"
	}
	if benchWord.MatchString(n) {
		return "flat"
	}
	return ""
}

// BenchKind is benchKind: the bench the person has. The profile that filters says it with its
// ticks; without one, S.bench does.
func BenchKind(S core.Obj) string {
	if prof := activeProfile(S); prof != nil {
		have := core.List(prof, "equipment")
		accV := core.Num(prof, "accV")
		if accV < 1 {
			return "adjustable"
		}
		if !hasStr(have, "bench") {
			return "none"
		}
		if hasStr(have, "adjustable bench") || accV < 3 {
			return "adjustable"
		}
		return "flat"
	}
	if b := core.Str(S, "bench"); b == "flat" || b == "none" {
		return b
	}
	return "adjustable"
}

// BenchAllows is benchAllows: a flat bench gets no incline or decline work, no bench gets no bench
// work.
func BenchAllows(kind, id string) bool {
	if kind != "flat" && kind != "none" {
		return true
	}
	need := BenchNeedOf(id)
	return need == "" || (kind == "flat" && need == "flat")
}

// MaxLibrary is MAX_LIBRARY: the cap on the slice of the catalogue a model gets to choose from.
const MaxLibrary = 160

var stretchRe = regexp.MustCompile(`(?i)\bstretch(es|ing)?\b`)

// IsStretch is isStretch: mobility work is not what a plan is built from. The word boundary is
// what stops "single leg bridge with outstretched leg" reading as a stretch.
func IsStretch(e *Exercise) bool { return e != nil && stretchRe.MatchString(e.N) }

// FocusWeight is FOCUS_WEIGHT: what a body part or muscle the person named is worth in candidates.
const FocusWeight = 8

// focusWords is FOCUS_WORDS: body part, muscle ("" for none), and the words that name them in the
// languages the app speaks most.
var focusWords = []struct{ bp, tg, words string }{
	{"waist", "", "core abs abdominal abdominals abdomen sixpack midsection trunk plank planks bauch bauchmuskeln rumpf abdos abdominaux gainage abdominales abdominali addominali abdominais buik buikspieren brzuch"},
	{"waist", "obliques", "oblique obliques oblicuos obliqui obliquos"},
	{"back", "", "back rucken espalda schiena costas dorsais rug plecy"},
	{"back", "lats", "lat lats latissimus"},
	{"back", "traps", "trap traps trapezius trapez"},
	{"chest", "", "chest pec pecs pectoral pectorals brust brustmuskel pectoraux pecho pectorales petto pettorali peito peitoral borst klatka"},
	{"upper legs", "", "leg legs thigh thighs beine bein oberschenkel jambes cuisses piernas gambe pernas benen nogi"},
	{"upper legs", "quads", "quad quads quadriceps quadrizeps"},
	{"upper legs", "hamstrings", "hamstring hamstrings beinbeuger ischios isquiotibiales femorais"},
	{"upper legs", "glutes", "glute glutes butt booty gesass glutaeus fessiers gluteos glutei gluteo billen"},
	{"lower legs", "", "calf calves wade waden mollets gemelos polpacci panturrilha panturrilhas kuiten łydki"},
	{"upper arms", "", "arm arms arme bras brazos braccia bracos armen ramiona"},
	{"upper arms", "biceps", "bicep biceps bizeps"},
	{"upper arms", "triceps", "tricep triceps trizeps"},
	{"shoulders", "", "shoulder shoulders delt delts deltoid deltoids schulter schultern epaules hombros spalle ombros schouders barki"},
	{"lower arms", "forearms", "forearm forearms grip unterarm unterarme antebrazo antebrazos avambracci antebraco antebracos onderarm onderarmen przedramiona"},
	{"cardio", "", "cardio conditioning endurance ausdauer kondition resistencia"},
	{"neck", "", "neck nacken cuello collo pescoco nek szyja"},
}

type focusHit struct{ bp, tg string }

var sixPackRe = regexp.MustCompile(`six[\s-]pack`)

var focusByWord = func() map[string]focusHit {
	m := map[string]focusHit{}
	for _, row := range focusWords {
		for _, w := range strings.Split(row.words, " ") {
			m[w] = focusHit{row.bp, row.tg}
		}
	}
	return m
}()

// Focus is what a piece of text names: the body parts, and the muscles.
type Focus struct {
	Parts   map[string]bool
	Muscles map[string]bool
}

// FocusOf is focusOf: the body parts and muscles a piece of text names, whole words only, with
// accents dropped.
func FocusOf(texts ...string) Focus {
	f := Focus{Parts: map[string]bool{}, Muscles: map[string]bool{}}
	for _, t := range texts {
		if t == "" {
			continue
		}
		t = sixPackRe.ReplaceAllString(strings.ToLower(unaccented(jsSlice(t, 4000))), "sixpack")
		for _, w := range letterRe.FindAllString(t, -1) {
			hit, ok := focusByWord[w]
			if !ok {
				continue
			}
			f.Parts[hit.bp] = true
			if hit.tg != "" {
				f.Muscles[hit.tg] = true
			}
		}
	}
	return f
}

// strided is strided: one tier of a lane walked with a stride of about 0.618 of its length, so a
// short share spreads over the whole tier and is still the same order every time.
func strided(list []Exercise) []Exercise {
	L := len(list)
	if L < 3 {
		return list
	}
	gcd := func(a, b int) int {
		for b != 0 {
			a, b = b, a%b
		}
		return a
	}
	step := int(math.Round(float64(L) * 0.618))
	if step < 1 {
		step = 1
	}
	for gcd(step, L) != 1 {
		step++
	}
	out := make([]Exercise, L)
	for j := range out {
		out[j] = list[(j*step)%L]
	}
	return out
}

// laneOrder is laneOrder: a lane's entries by tier, the muscles the person named first.
func laneOrder(entries []Exercise, muscles map[string]bool) []Exercise {
	var tiers [3][]Exercise
	for _, e := range entries {
		t := tierOf[e.ID]
		tiers[t] = append(tiers[t], e)
	}
	out := []Exercise{}
	for _, tier := range tiers {
		if len(muscles) == 0 {
			out = append(out, strided(tier)...)
			continue
		}
		named, rest := []Exercise{}, []Exercise{}
		for _, e := range tier {
			if muscles[e.TG] {
				named = append(named, e)
			} else {
				rest = append(rest, e)
			}
		}
		out = append(out, strided(named)...)
		out = append(out, strided(rest)...)
	}
	return out
}

// laneWeight is laneWeight: a plan is not drawn from an even spread of the catalogue's taxonomy,
// so the lanes are weighted. Anything not listed gets 1.
func laneWeight(bp string) int {
	switch bp {
	case "back", "chest", "upper legs":
		return 4
	case "shoulders":
		return 3
	case "upper arms", "waist":
		return 2
	}
	return 1
}

// SliceOptions is librarySlice's options object. The zero value is the JS defaults: nothing
// pinned, MaxLibrary, no focus, no fresh slots.
type SliceOptions struct {
	// Keep is what the user's plan and history already hold, always included.
	Keep []string
	// Max is the cap; 0 means MaxLibrary.
	Max int
	// Focus is the free text the person gave (note, question, goal, likes).
	Focus []string
	// Fresh is how many slots stay for exercises outside Keep however much the plan pins.
	Fresh int
}

// slim is what one library entry tells the model: enough to pick it, nothing more. An empty name
// or body part is left out, as JSON drops an undefined one.
func slim(e *Exercise) core.Obj {
	o := core.Obj{"id": e.ID}
	if e.N != "" {
		o["n"] = e.N
	}
	if e.BP != "" {
		o["bp"] = e.BP
	}
	if e.Custom {
		o["custom"] = true
	}
	return o
}

// customRows is the person's own exercises, cut to the bounds payload.js gives every name (80) and
// id (64). A non-string reads as absent.
func customRows(S core.Obj, limit int) []Exercise {
	list := core.List(S, "customEx")
	if limit > 0 && len(list) > limit {
		list = list[:limit]
	}
	out := []Exercise{}
	for _, c := range core.Records(list) {
		id, ok := c["id"].(string)
		if !ok || id == "" {
			continue
		}
		e := Exercise{ID: jsSlice(id, 64), Custom: true, EQ: "custom"}
		if s, ok := c["n"].(string); ok {
			e.N = jsSlice(s, 80)
		}
		if s, ok := c["bp"].(string); ok {
			e.BP = jsSlice(s, 40)
		}
		out = append(out, e)
	}
	return out
}

// LibrarySlice is librarySlice: the bounded, balanced slice of the catalogue the model gets to
// choose from — a weighted share of every body part in catalogue order, with the exercises already
// in the plan or history always included.
func LibrarySlice(S core.Obj, equipment []string, o SliceOptions) []core.Obj {
	wanted := lowerAll(equipment)
	customs := customRows(S, 0)
	noDumbbells := OwnsNoDumbbells(S)
	machines := GymMachines(S)
	bench := BenchKind(S)
	filtered := Library
	if len(wanted) > 0 {
		filtered = nil
		for i := range Library {
			if EquipmentAllows(wanted, Library[i].ID) {
				filtered = append(filtered, Library[i])
			}
		}
	}
	equipped := make([]Exercise, 0, len(filtered))
	for i := range filtered {
		if e := &filtered[i]; (!noDumbbells || !IsDumbbellLift(e.ID)) && MachineAllows(machines, e.ID) && BenchAllows(bench, e.ID) {
			equipped = append(equipped, *e)
		}
	}
	// A filter that removed everything is not a filter worth honouring.
	if len(equipped) == 0 {
		equipped = Library
	}
	lifts := make([]Exercise, 0, len(equipped))
	for i := range equipped {
		if e := &equipped[i]; !IsStretch(e) {
			lifts = append(lifts, *e)
		}
	}
	base := equipped
	if len(lifts) > 0 {
		base = lifts
	}

	out := []*Exercise{}
	taken := map[string]bool{}
	add := func(e *Exercise) {
		if !taken[e.ID] {
			taken[e.ID] = true
			out = append(out, e)
		}
	}
	// What the user already trains comes first, filter or no filter.
	for _, id := range o.Keep {
		if e := LibByID[id]; e != nil {
			add(e)
		}
	}
	max := o.Max
	if max == 0 {
		max = MaxLibrary
	}
	fresh := o.Fresh
	if fresh < 0 {
		fresh = 0
	}
	pinned := len(out) + fresh
	if pinned > MaxLibrary {
		pinned = MaxLibrary
	}
	limit := maxInt(max, pinned)
	named := FocusOf(o.Focus...)
	if len(base)+len(out) <= limit {
		for i := range base {
			add(&base[i])
		}
	} else {
		// Weighted round-robin across body parts, so a 292-row "upper arms" cannot crowd out a
		// 37-row "lower arms", and a body part the person named weighs FocusWeight. Lanes are
		// visited in sorted key order (named ones first) and each takes its weight per pass, so
		// the slice stays deterministic.
		groups := map[string][]Exercise{}
		keys := []string{}
		for _, e := range base {
			if _, ok := groups[e.BP]; !ok {
				keys = append(keys, e.BP)
			}
			groups[e.BP] = append(groups[e.BP], e)
		}
		sort.SliceStable(keys, func(i, j int) bool {
			if named.Parts[keys[i]] != named.Parts[keys[j]] {
				return named.Parts[keys[i]]
			}
			return keys[i] < keys[j]
		})
		lanes := make([][]Exercise, len(keys))
		weights := make([]int, len(keys))
		cursor := make([]int, len(keys))
		for i, k := range keys {
			lanes[i] = laneOrder(groups[k], named.Muscles)
			weights[i] = laneWeight(k)
			if named.Parts[k] {
				weights[i] = maxInt(FocusWeight, laneWeight(k))
			}
		}
		progressed := true
		for len(out) < limit && progressed {
			progressed = false
			for i := 0; i < len(lanes) && len(out) < limit; i++ {
				for n := 0; n < weights[i] && len(out) < limit; n++ {
					for cursor[i] < len(lanes[i]) && taken[lanes[i][cursor[i]].ID] {
						cursor[i]++
					}
					if cursor[i] >= len(lanes[i]) {
						break // lane spent; its share flows to the rest
					}
					add(&lanes[i][cursor[i]])
					cursor[i]++
					progressed = true
				}
			}
		}
	}

	res := make([]core.Obj, 0, len(customs)+len(out))
	for i := range customs {
		res = append(res, slim(&customs[i]))
	}
	for _, e := range out {
		res = append(res, slim(e))
	}
	return res
}

// SwapOptions is swapSlice's options object.
type SwapOptions struct {
	Keep []string
	// Max is the cap; 0 means 36.
	Max int
}

// SwapSlice is swapSlice: candidates for a swap in the middle of a workout (the `adapt` job),
// built around the exercise asked about — the same target muscle first, then the same body part,
// across every kind of equipment the person has.
func SwapSlice(S core.Obj, equipment []string, exID string, o SwapOptions) []core.Obj {
	focus := LibByID[exID]
	wanted := lowerAll(equipment)
	noDumbbells := OwnsNoDumbbells(S)
	machines := GymMachines(S)
	bench := BenchKind(S)
	fits := func(e *Exercise) bool {
		return EquipmentAllows(wanted, e.ID) && !(noDumbbells && IsDumbbellLift(e.ID)) &&
			MachineAllows(machines, e.ID) && BenchAllows(bench, e.ID) && !IsStretch(e) && e.ID != exID
	}
	maxOut := o.Max
	if maxOut == 0 {
		maxOut = 36
	}
	out := []*Exercise{}
	taken := map[string]bool{}
	add := func(e *Exercise) {
		if e != nil && !taken[e.ID] && len(out) < maxOut {
			taken[e.ID] = true
			out = append(out, e)
		}
	}
	for _, id := range o.Keep {
		add(LibByID[id])
	}
	if focus != nil {
		same := []Exercise{}
		for i := range Library {
			if e := &Library[i]; e.TG == focus.TG && fits(e) {
				same = append(same, *e)
			}
		}
		// Spread over the kinds of equipment, so the slice is not twelve cable variations of one
		// press.
		byEq := map[string][]Exercise{}
		eqKeys := []string{}
		for _, e := range laneOrder(same, map[string]bool{}) {
			if _, ok := byEq[e.EQ]; !ok {
				eqKeys = append(eqKeys, e.EQ)
			}
			byEq[e.EQ] = append(byEq[e.EQ], e)
		}
		sort.Strings(eqKeys)
		lanes := make([][]Exercise, len(eqKeys))
		for i, k := range eqKeys {
			lanes[i] = byEq[k]
		}
		room := int(math.Floor(float64(maxOut)*0.7)) - len(out)
		if room < 0 {
			room = 0
		}
		for i, added := 0, 0; added < room && someLonger(lanes, i); i++ {
			for _, lane := range lanes {
				if i < len(lane) && added < room {
					before := len(out)
					add(&lane[i])
					added += len(out) - before
				}
			}
		}
		part := []Exercise{}
		for i := range Library {
			if e := &Library[i]; e.BP == focus.BP && e.TG != focus.TG && fits(e) {
				part = append(part, *e)
			}
		}
		for _, e := range laneOrder(part, map[string]bool{}) {
			add(&e)
		}
	}

	customs := customRows(S, 10)
	res := make([]core.Obj, 0, len(customs)+len(out))
	for i := range customs {
		res = append(res, slim(&customs[i]))
	}
	for _, e := range out {
		res = append(res, slim(e))
	}
	return res
}

// someLonger is `lanes.some(l => l.length > i)`.
func someLonger(lanes [][]Exercise, i int) bool {
	for _, l := range lanes {
		if len(l) > i {
			return true
		}
	}
	return false
}
