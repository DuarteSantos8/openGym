// Package coachlib is the Coach's shared library: the exercise catalogue it reasons over and the
// slice of it a model may choose from, the routines index it imports from, the starter plans, the
// routine icon rules and the consent categories (api/coach/core/). The same files are shared with
// the phone apps in JS, so this copy must answer identically.
package coachlib

//go:generate node gen.mjs

import (
	_ "embed"

	"app/core"
)

// Exercise is one catalogue row: the five fields the Coach needs, plus the machine kind (mk) when
// the row is a machine.
type Exercise struct {
	ID string `json:"id"`
	N  string `json:"n"`
	BP string `json:"bp"`
	TG string `json:"tg"`
	EQ string `json:"eq"`
	MK string `json:"mk,omitempty"`
	// Custom is set on a row built from the person's own exercises; it is never in the dataset.
	Custom bool `json:"-"`
}

//go:embed library-data.json
var dataJSON []byte

var (
	// Count is COUNT.
	Count int
	// GeneratedFrom is GENERATED_FROM.
	GeneratedFrom string
	// TierStarts is TIER_STARTS: where tiers 1 and 2 begin in catalogue order (classic lifts,
	// newer lifts, then stretches, mobility and the like).
	TierStarts []int
	// Library is LIBRARY: every catalogue exercise, in catalogue order.
	Library []Exercise
	// LibByID is LIB_BY_ID. A duplicate id keeps the last row, as the JS Map does.
	LibByID = map[string]*Exercise{}
	// tierOf is TIER_OF: 0 / 1 / 2 per id.
	tierOf = map[string]int{}
)

func init() {
	var d struct {
		Count         int        `json:"count"`
		GeneratedFrom string     `json:"generatedFrom"`
		TierStarts    []int      `json:"tierStarts"`
		Exercises     []Exercise `json:"exercises"`
	}
	if err := core.Unmarshal(dataJSON, &d); err != nil {
		panic(err)
	}
	Count, GeneratedFrom, TierStarts, Library = d.Count, d.GeneratedFrom, d.TierStarts, d.Exercises
	t0, t1 := len(Library), len(Library)
	if len(TierStarts) > 0 {
		t0 = TierStarts[0]
	}
	if len(TierStarts) > 1 {
		t1 = TierStarts[1]
	}
	for i := range Library {
		e := &Library[i]
		LibByID[e.ID] = e
		switch {
		case i < t0:
			tierOf[e.ID] = 0
		case i < t1:
			tierOf[e.ID] = 1
		default:
			tierOf[e.ID] = 2
		}
	}
}
