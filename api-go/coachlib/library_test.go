package coachlib

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"testing"

	"app/core"
)

// Ports api/test/library-focus.test.js (the library.js parts), api/test/gym-machines.test.js (the
// library parts) and the catalogue's own shape.

func mustMarshal(t *testing.T, v any) string {
	t.Helper()
	b, err := core.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return string(b)
}

func waistObjs(lib []core.Obj) []core.Obj {
	out := []core.Obj{}
	for _, e := range lib {
		if core.Str(e, "bp") == "waist" {
			out = append(out, e)
		}
	}
	return out
}

func waistExercises(lib []Exercise) []Exercise {
	out := []Exercise{}
	for _, e := range lib {
		if e.BP == "waist" {
			out = append(out, e)
		}
	}
	return out
}

func idsOf(lib []core.Obj) []string {
	out := make([]string, len(lib))
	for i, e := range lib {
		out[i] = core.Str(e, "id")
	}
	return out
}

// The embedded catalogue must equal what api/coach/core/library-data.js exports (that file is
// generated from the frontend dataset by the api's own script).
func TestEmbeddedLibraryMatchesJS(t *testing.T) {
	if _, err := os.Stat(filepath.Join("..", "..", "api", "coach", "core", "library-data.js")); err != nil {
		t.Skip("no api/ next to api-go")
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node not installed")
	}
	out, err := exec.Command("node", "gen.mjs", "--check").CombinedOutput()
	if err != nil {
		t.Fatalf("library-data.json is out of date: %s (%v)", out, err)
	}
}

func TestLibraryData(t *testing.T) {
	if Count != len(Library) {
		t.Errorf("COUNT = %d but the catalogue holds %d rows", Count, len(Library))
	}
	if len(TierStarts) != 2 || TierStarts[0] <= 0 || TierStarts[0] >= TierStarts[1] || TierStarts[1] >= len(Library) {
		t.Errorf("TIER_STARTS = %v", TierStarts)
	}
	if len(LibByID) != len(Library) {
		t.Errorf("LIB_BY_ID holds %d ids for %d rows", len(LibByID), len(Library))
	}
	if got, want := LibraryName("0025"), "barbell bench press"; got != want {
		t.Errorf("libraryName(0025) = %q, want %q", got, want)
	}
	if !LibraryHas("0025") {
		t.Error("libraryHas said no to a catalogue id")
	}
	if LibraryHas("nope") || LibraryName("nope") != "" {
		t.Error("an id the catalogue does not hold answered yes")
	}
	if len(waistExercises(Library)) == 0 || len(Library) < 1000 {
		t.Error("the catalogue looks empty")
	}
}

// #829: the body parts and muscles a note names, in a few languages, whole words only.
func TestFocusOf(t *testing.T) {
	f := FocusOf("I want more core work and bigger biceps")
	if !f.Parts["waist"] || !f.Parts["upper arms"] || !f.Muscles["biceps"] {
		t.Errorf("focusOf = %v / %v", f.Parts, f.Muscles)
	}
	if !FocusOf("Mehr Bauch und Rücken bitte").Parts["back"] {
		t.Error("Bauch und Rücken did not name back and waist")
	}
	if !FocusOf("más abdominales").Parts["waist"] {
		t.Error("más abdominales did not name waist")
	}
	if f := FocusOf("ab Montag, abnormal, coreless"); len(f.Parts) != 0 {
		t.Errorf("whole words only: %v", f.Parts)
	}
	if f := FocusOf("", ""); len(f.Parts) != 0 || len(f.Muscles) != 0 {
		t.Error("no text named a body part")
	}
	if f := FocusOf("six pack work"); !f.Parts["waist"] {
		t.Error("six pack is a whole-word spelling of sixpack")
	}
}

// A lane is spread over its exercises, not its first few, and still from the well-known exercises
// first, not yoga or mobility.
func TestLaneIsSpread(t *testing.T) {
	ids := idsOf(waistObjs(LibrarySlice(core.Obj{}, nil, SliceOptions{Max: 60, Focus: []string{"core"}})))
	if len(ids) < 10 {
		t.Fatalf("only %d core exercises", len(ids))
	}
	prefix := []string{}
	for _, e := range waistExercises(Library)[:len(ids)] {
		prefix = append(prefix, e.ID)
	}
	if mustMarshal(t, ids) == mustMarshal(t, prefix) {
		t.Error("the lane is still its catalogue prefix")
	}
	wellKnown := regexp.MustCompile(`^\d{4}$`)
	for _, id := range ids {
		if !wellKnown.MatchString(id) {
			t.Errorf("%s is not a classic catalogue id", id)
		}
	}
}

// A plan that pins the whole budget still leaves room for alternatives: the limit counts the fresh
// slots (payload.js REVIEW_FRESH) past the pinned ones.
func TestPinnedBudgetLeavesFreshRoom(t *testing.T) {
	chest := []string{}
	for _, e := range Library {
		if e.BP == "chest" {
			chest = append(chest, e.ID)
		}
	}
	chest = chest[:70]
	lib := LibrarySlice(core.Obj{}, nil, SliceOptions{Keep: chest, Max: 60, Focus: []string{"more core"}, Fresh: 6})
	pinned := map[string]bool{}
	for _, id := range chest {
		pinned[id] = true
	}
	have := map[string]bool{}
	fresh := 0
	for _, e := range lib {
		have[core.Str(e, "id")] = true
		if !pinned[core.Str(e, "id")] {
			fresh++
		}
	}
	for _, id := range chest {
		if !have[id] {
			t.Fatalf("pinned %s is missing from the slice", id)
		}
	}
	if fresh < 6 {
		t.Errorf("%d alternatives, want at least 6", fresh)
	}
	core1 := 0
	for _, e := range waistObjs(lib) {
		if !pinned[core.Str(e, "id")] {
			core1++
		}
	}
	if core1 == 0 {
		t.Error("no core alternative made it in")
	}
}

// #923: the library index knows each machine exercise's kind, and only those.
func TestMachineKinds(t *testing.T) {
	le := findExercise(t, "lever leg extension")
	lp := findExercise(t, "sled 45° leg press")
	if le.MK != "leg-extension" || lp.MK != "leg-press" {
		t.Errorf("machine kinds: %q, %q", le.MK, lp.MK)
	}
	for _, e := range Library {
		if e.MK == "" {
			continue
		}
		switch e.EQ {
		case "leverage machine", "sled machine", "smith machine", "assisted":
		default:
			t.Errorf("%s (%s) carries machine kind %q", e.ID, e.EQ, e.MK)
		}
		if e.MK == "none" {
			t.Errorf("%s carries machine kind none", e.ID)
		}
	}
}

func findExercise(t *testing.T, name string) *Exercise {
	t.Helper()
	for i := range Library {
		if Library[i].N == name {
			return &Library[i]
		}
	}
	t.Fatalf("the catalogue holds no %q", name)
	return nil
}

func gymState(machines []string, on bool) core.Obj {
	prof := core.Obj{"id": "g", "name": "Gym", "equipment": core.Arr{"leverage machine", "sled machine", "dumbbell"}}
	if machines != nil {
		eq := core.Arr{}
		for _, m := range machines {
			eq = append(eq, m)
		}
		prof["machines"] = eq
	}
	return core.Obj{
		"equipFilterOn": on, "activeEquipId": "g",
		"equipProfiles": core.Arr{prof},
	}
}

// The active gym's list counts only while the app filters by it.
func TestGymMachines(t *testing.T) {
	le := findExercise(t, "lever leg extension").ID
	lp := findExercise(t, "sled 45° leg press").ID
	if got := mustMarshal(t, GymMachines(gymState([]string{"leg-press"}, true))); got != `["leg-press"]` {
		t.Errorf("gymMachines = %s", got)
	}
	if GymMachines(gymState([]string{"leg-press"}, false)) != nil {
		t.Error("a gym list counted with the filter off")
	}
	if GymMachines(gymState(nil, true)) != nil {
		t.Error("a gym without machines returned a list")
	}
	if GymMachines(gymState([]string{}, true)) != nil {
		t.Error("an empty machine list returned a list")
	}
	if GymMachines(core.Obj{}) != nil {
		t.Error("an empty state returned a list")
	}
	if !MachineAllows(nil, le) {
		t.Error("no list must allow every machine")
	}
	if MachineAllows([]string{"leg-press"}, le) {
		t.Error("a leg extension passed a gym with only a leg press")
	}
	if !MachineAllows([]string{"leg-press"}, lp) {
		t.Error("a leg press did not pass its own kind")
	}
	dumbbell := ""
	for _, e := range Library {
		if e.EQ == "dumbbell" {
			dumbbell = e.ID
			break
		}
	}
	if !MachineAllows([]string{"leg-press"}, dumbbell) {
		t.Error("a dumbbell lift was treated as a machine")
	}
}

// The library slice and the swap slice leave other machines out.
func TestMachinesNarrowBothSlices(t *testing.T) {
	kit := []string{"leverage machine", "sled machine", "dumbbell"}
	mkOf := func(id string) string {
		if e := LibByID[id]; e != nil {
			return e.MK
		}
		return ""
	}
	plain := LibrarySlice(gymState(nil, true), kit, SliceOptions{Max: 400})
	other := false
	for _, e := range plain {
		if mk := mkOf(core.Str(e, "id")); mk != "" && mk != "leg-press" {
			other = true
			break
		}
	}
	if !other {
		t.Error("the plain slice holds no other machine")
	}
	narrowed := LibrarySlice(gymState([]string{"leg-press"}, true), kit, SliceOptions{Max: 400})
	kept := false
	for _, e := range narrowed {
		mk := mkOf(core.Str(e, "id"))
		if mk != "" && mk != "leg-press" {
			t.Errorf("%s of kind %s survived the gym's list", core.Str(e, "id"), mk)
		}
		if mk == "leg-press" {
			kept = true
		}
	}
	if !kept {
		t.Error("no leg press survived its own gym")
	}
	lp := findExercise(t, "sled 45° leg press").ID
	for _, e := range SwapSlice(gymState([]string{"leg-press"}, true), kit, lp, SwapOptions{}) {
		if mk := mkOf(core.Str(e, "id")); mk != "" && mk != "leg-press" {
			t.Errorf("swap slice holds %s of kind %s", core.Str(e, "id"), mk)
		}
	}
}
