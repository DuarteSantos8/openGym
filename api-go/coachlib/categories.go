package coachlib

import "app/core"

// The data categories the consent screen names (FR-09/10).

// DataCategories is DATA_CATEGORIES: what would leave the device.
var DataCategories = []string{
	"plan",       // routines, exercises, sets/reps, schedule, progression settings
	"training",   // logged sets, targets, effort ratings, durations, PRs, session notes in the review window
	"bodyweight", // weigh-ins in the window and your goal weight
	"profile",    // the intake answers you gave the Coach, including any limitations
	"prefs",      // unit, language, effort scale
}

// OptionalCategory is one optional switch under "What the Coach sees" (stored in S.coach.share).
// On is the default for a profile that never touched the switch.
type OptionalCategory struct {
	ID string `json:"id"`
	On bool   `json:"on"`
}

// OptionalCategories is OPTIONAL_CATEGORIES. Health is off until asked for: sleep, heart rate and
// how you feel are more personal than a set of squats.
var OptionalCategories = []OptionalCategory{
	{ID: "records", On: true},      // estimated 1RMs and their 12-week trend
	{ID: "measurements", On: true}, // body measurements, latest and eight weeks before
	{ID: "health", On: false},      // daily check-ins, phone vitals, blood pressure
}

// ShareOf is shareOf: the switches as they stand for a profile: { records, measurements, health }.
func ShareOf(S core.Obj) core.Obj {
	set := core.Sub(core.Sub(S, "coach"), "share")
	out := core.Obj{}
	for _, c := range OptionalCategories {
		if b, ok := set[c.ID].(bool); ok {
			out[c.ID] = b
		} else {
			out[c.ID] = c.On
		}
	}
	return out
}
