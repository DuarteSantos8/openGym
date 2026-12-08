// A revision that came back as a list of changes instead of a whole plan (#471).
//
// The refine task asks for the complete revised plan, and the prompt says so. A model that does
// not enforce the schema can still answer "swap the leverage machine" in the review format it
// knows best: one swap-exercise against the plan it was shown. Turning that into a failed job
// throws away an answer whose meaning is perfectly clear, so the exercise-level changes are laid
// onto refine.previous here and the result goes through validatePlan like any other plan.
// Nothing is trusted on the way: an id, a set count or a rep target that is wrong is still the
// validator's to refuse.
//
// Only changes that can be placed without guessing are taken. A change names a routine by the id
// it saw, and the model may have read that id off the plan the person trains today rather than
// the proposal it is revising; then the routine is the one proposed routine that holds the
// exercise being changed. Anything that cannot be placed exactly, or a change type that reaches
// past one exercise (a week move, a new routine), returns nil and the answer goes to the repair
// round as before.
package coachkit

import (
	"math"
	"strings"

	"app/core"
)

var placeable = map[string]bool{
	"swap-exercise": true, "remove-exercise": true, "add-exercise": true,
	"sets": true, "reps": true, "repsMin": true, "repsMax": true, "sec": true,
}

// IsChangeList reports whether an answer is a review-style change list rather than a plan.
func IsChangeList(data any) bool {
	o, ok := data.(core.Obj)
	if !ok || len(core.List(o, "changes")) == 0 {
		return false
	}
	routines, isList := o["routines"].(core.Arr)
	return !(isList && len(routines) > 0)
}

func routineFor(routines core.Arr, target core.Obj) core.Obj {
	for _, x := range routines {
		r, _ := x.(core.Obj)
		if r != nil && core.Str(r, "id") == core.Str(target, "routineId") {
			return r
		}
	}
	exID, isString := target["exId"].(string)
	if !isString {
		return nil
	}
	var holding []core.Obj
	for _, x := range routines {
		r, _ := x.(core.Obj)
		if r == nil {
			continue
		}
		for _, e := range core.List(r, "ex") {
			if ex, ok := e.(core.Obj); ok && core.Str(ex, "id") == exID {
				holding = append(holding, r)
				break
			}
		}
	}
	if len(holding) == 1 {
		return holding[0]
	}
	return nil
}

// ChangesOntoPlan applies a change list to the plan being revised. Returns a plan answer for
// validatePlan, or nil when any change cannot be placed exactly.
func ChangesOntoPlan(previous core.Obj, data any) core.Obj {
	if previous == nil || !isArray(previous["routines"]) || !IsChangeList(data) {
		return nil
	}
	list := data.(core.Obj)
	routines := core.Arr{}
	for _, x := range previous["routines"].(core.Arr) {
		// A copy per routine, its exercises copied one level deep: the plan being revised is
		// never edited. Spreading a non-object gives {}, so a junk entry stays placeable-nowhere.
		got := core.Clone[core.Obj](asObj(x))
		if got == nil {
			got = core.Obj{}
		}
		ex := core.Arr{}
		for _, e := range core.List(asObj(x), "ex") {
			ex = append(ex, core.Clone[core.Obj](asObj(e)))
		}
		got["ex"] = ex
		routines = append(routines, got)
	}
	for _, x := range list["changes"].(core.Arr) {
		c, ok := x.(core.Obj)
		if !ok || !placeable[core.Str(c, "type")] {
			return nil
		}
		target := core.Sub(c, "target")
		if target == nil {
			target = core.Obj{}
		}
		routine := routineFor(routines, target)
		if routine == nil {
			return nil
		}
		if core.Str(c, "type") == "add-exercise" {
			a := core.Sub(c, "after")
			if _, isString := a["id"].(string); a == nil || !isString {
				return nil
			}
			ex := core.Obj{"sets": float64(3)}
			for k, v := range a {
				if k != "position" {
					ex[k] = v
				}
			}
			if why, isString := c["why"].(string); isString {
				ex["why"] = why
			}
			exercises := core.List(routine, "ex")
			at := len(exercises)
			if pos, isInt := integerValue(a["position"]); isInt && pos >= 0 && pos <= len(exercises) {
				at = pos
			}
			routine["ex"] = spliceInsert(exercises, at, ex)
			continue
		}
		exercises := core.List(routine, "ex")
		i := -1
		for j, e := range exercises {
			if ex, ok := e.(core.Obj); ok && core.Str(ex, "id") == core.Str(target, "exId") {
				i = j
				break
			}
		}
		if i < 0 {
			return nil
		}
		switch core.Str(c, "type") {
		case "remove-exercise":
			routine["ex"] = spliceRemove(exercises, i)
		case "swap-exercise":
			a := core.Sub(c, "after")
			if _, isString := a["id"].(string); a == nil || !isString {
				return nil
			}
			// The new exercise takes the old one's slot and prescription, minus what only
			// described the old one; what the change states itself wins.
			kept := core.Obj{}
			for k, v := range exercises[i].(core.Obj) {
				switch k {
				case "id", "weight", "why", "bodyweight", "side":
				default:
					kept[k] = v
				}
			}
			kept["id"] = a["id"]
			for _, k := range []string{"sets", "reps", "weight"} {
				if v := a[k]; v != nil {
					kept[k] = v
				}
			}
			if why, isString := c["why"].(string); isString {
				kept["why"] = why
			}
			exercises[i] = kept
		default:
			// A value of the wrong kind would be quietly defaulted by the plan validator; refuse
			// it here.
			if _, isInt := integerValue(c["after"]); !isInt {
				return nil
			}
			exercises[i].(core.Obj)[core.Str(c, "type")] = c["after"]
		}
	}
	var summary any = previous["summary"]
	if s, isString := list["summary"].(string); isString && strings.TrimSpace(s) != "" {
		summary = s
	}
	customEx := previous["customEx"]
	if !core.Truthy(customEx) {
		customEx = core.Arr{}
	}
	return core.Obj{
		"coach_contract": list["coach_contract"],
		"name":           previous["name"],
		"summary":        summary,
		"basedOn":        previous["basedOn"],
		"week":           previous["week"],
		"routines":       routines,
		"customEx":       customEx,
	}
}

func asObj(v any) core.Obj {
	o, _ := v.(core.Obj)
	return o
}

func isArray(v any) bool { _, ok := v.(core.Arr); return ok }

// integerValue is Number.isInteger.
func integerValue(v any) (int, bool) {
	n, ok := v.(float64)
	if !ok || n != math.Trunc(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return int(n), true
}

func spliceInsert(a core.Arr, at int, ex core.Obj) core.Arr {
	out := make(core.Arr, 0, len(a)+1)
	out = append(out, a[:at]...)
	out = append(out, ex)
	return append(out, a[at:]...)
}

func spliceRemove(a core.Arr, at int) core.Arr {
	out := make(core.Arr, 0, len(a)-1)
	out = append(out, a[:at]...)
	return append(out, a[at+1:]...)
}
