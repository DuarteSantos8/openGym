/* What a member can share with a trainer or a gym lead, and how far (docs/TRAINERS.md).
 * Pure data and helpers; frontend/src/lib/sharing-scopes.js keeps a hand copy and a parity test
 * compares the two. */
package scopes

import "app/core"

// Levels in order: each one includes the ones before it.
var Levels = []string{"off", "view", "suggest", "apply"}

// Rank is Math.max(0, LEVELS.indexOf(level)): an unknown level ranks as off.
func Rank(level string) int {
	for i, l := range Levels {
		if l == level {
			return i
		}
	}
	return 0
}

// Category: Max is the highest level a category can ever reach.
type Category struct {
	ID  string
	Max string
}

// Categories: photos, notes, metrics and nutrition are read only: a trainer never uploads a
// member's photos or writes their notes.
var Categories = []Category{
	{ID: "metrics", Max: "view"},
	{ID: "workouts", Max: "apply"},
	{ID: "plans", Max: "apply"},
	{ID: "bodyweight", Max: "apply"},
	{ID: "measurements", Max: "apply"},
	{ID: "photos", Max: "view"},
	{ID: "notes", Max: "view"},
	{ID: "nutrition", Max: "view"},
}

// CategoryIDs is CATEGORIES.map(c => c.id), in the same order.
var CategoryIDs = func() []string {
	out := make([]string, len(Categories))
	for i, c := range Categories {
		out[i] = c.ID
	}
	return out
}()

var maxLevel = func() map[string]string {
	m := make(map[string]string, len(Categories))
	for _, c := range Categories {
		m[c.ID] = c.Max
	}
	return m
}()

// TrainerDefaults is what the consent screen starts with (design 3.2). The member sees and can
// change all of it.
var TrainerDefaults = core.Obj{
	"metrics": "view", "workouts": "view", "plans": "suggest", "bodyweight": "view",
	"measurements": "off", "photos": "off", "notes": "off", "nutrition": "off",
}

// CleanScopes is a clean scope map: every category present, unknown keys dropped, each level
// capped at what the category allows and at cap (the lead row never goes past view). cap is the
// JS default 'apply' when left out.
func CleanScopes(input any, cap ...string) core.Obj {
	top := "apply"
	if len(cap) > 0 {
		top = cap[0]
	}
	in, _ := input.(core.Obj)
	out := core.Obj{}
	for _, id := range CategoryIDs {
		want := "off"
		if v, ok := in[id].(string); ok && inLevels(v) {
			want = v
		}
		out[id] = Levels[min(Rank(want), min(Rank(maxLevel[id]), Rank(top)))]
	}
	return out
}

func inLevels(v string) bool {
	for _, l := range Levels {
		if l == v {
			return true
		}
	}
	return false
}

/* How the gym lead gets to see a member (owner decision E3). One switch, three answers:
 *   row     its own consent row, pre-filled with the trainer's read levels, never more than
 *           view, and the member can untick any category (the design's recommendation)
 *   mirror  the lead always sees what the trainer sees, capped at view, no separate choice
 *   none    the lead sees names only, never content */
var LeadModes = []string{"row", "mirror", "none"}

// LeadModeOf is v when it is one of LeadModes, else 'row'.
func LeadModeOf(v string) string {
	for _, m := range LeadModes {
		if m == v {
			return v
		}
	}
	return "row"
}

// LeadScopes is the lead's scopes for a member, from the trainer scopes and what the member
// picked for the lead row.
func LeadScopes(mode string, trainerScopes, picked any) core.Obj {
	if mode == "none" {
		return CleanScopes(core.Obj{}, "view")
	}
	// Joined a gym without a trainer: there is nothing to pre-fill from but the member's own pick.
	if !core.Truthy(trainerScopes) {
		if picked == nil {
			picked = TrainerDefaults
		}
		return CleanScopes(picked, "view")
	}
	fromTrainer := CleanScopes(trainerScopes, "view")
	if mode == "mirror" {
		return fromTrainer
	}
	// row: the member may only take away from the pre-fill, never add beyond it.
	if !core.Truthy(picked) {
		return fromTrainer
	}
	mine := CleanScopes(picked, "view")
	out := core.Obj{}
	for _, id := range CategoryIDs {
		out[id] = Levels[min(Rank(core.Str(mine, id)), Rank(core.Str(fromTrainer, id)))]
	}
	return out
}

// SharesNothing is true when nothing at all is shared.
func SharesNothing(s core.Obj) bool {
	for _, id := range CategoryIDs {
		if Rank(core.Str(s, id)) != 0 {
			return false
		}
	}
	return true
}
