package coachvalidate

// The gate between a language model's output and someone's training plan, ported from
// api/coach/core/validate.js.
//
// Everything upstream of here is advisory: the prompt asks for a shape, the model usually obliges.
// This file is where "usually" stops mattering. Nothing reaches a user that has not resolved
// against the real exercise library, matched the closed list of change types, and stayed inside
// the two things the Coach is allowed to touch (routines and the week).
//
// That closed list is the actual security boundary of the feature. A hostile note in a user's free
// text can talk the model into saying anything at all; it cannot invent a change type, and a
// change type that does not exist here does nothing. Errors are collected rather than thrown one
// at a time, because they are fed back to the model verbatim for the one repair round (FR-48) —
// and they are byte-for-byte the JavaScript's, because a different wording changes what the model
// does next.

import (
	"fmt"
	"math"
	"strings"

	"app/coachlib"
	"app/core"
)

// ChangeTypes is CHANGE_TYPES: the closed list (FR-23 / C3). Adding a member here is a deliberate
// act with an apply implementation on the client to match; there is no default case anywhere.
var ChangeTypes = []string{
	"add-exercise", "remove-exercise", "swap-exercise",
	"sets", "reps", "repsMin", "repsMax", "sec", "cardio",
	"reorder", "superset",
	"routine-prog", "exercise-prog", "inc",
	"add-routine", "remove-routine", "rename-routine",
	"week",
	// v1.4.5: how an exercise warms up, and a multi-week programme (frontend lib/programmes.js).
	"warmup", "programme",
}

// WarmupModes is WARMUP_MODES.
var WarmupModes = []string{"auto", "own", "none"}

const maxProgrammeWeeks = 16
const maxWeekTargets = 24

var policies = []string{"off", "linear", "greyskull", "double", "steady", "triple", "undulating", "density", "ladder", "time"}
var modes = []string{"reps", "time", "cardio"}
var changeTypeList = strings.Join(ChangeTypes, ", ")
var policyList = strings.Join(policies, ", ")

const maxInc = 50

// A prescription, not a world record. Anything past this is a model slip or a hostile answer, and
// either way it reaches the plan, the progression engine and a printed line reading "∞ kg".
const maxWeight = 1000
const maxSpeed = 60

// Ids that are object keys downstream (exIdMap/ridMap in plan-share.js). Assigning to them is
// silently ignored and reading them back yields Object.prototype, which persists into state as {}
// — a scheduled day that is forever rest, or an exercise that is forever "Unknown".
var reservedIDs = []string{"__proto__", "constructor", "prototype"}

const maxChanges = 25
const maxRoutines = 7
const maxExPerRoutine = 20

// NoteTipMax is NOTE_TIP_MAX: the longest plan note the Coach may write on an exercise.
const NoteTipMax = 300

// MaxCoachBackups is MAX_COACH_BACKUPS.
const MaxCoachBackups = 3

// CustomMuscles is CUSTOM_MUSCLES: only the muscles the recovery map can draw.
var CustomMuscles = map[string]bool{
	"trapezius": true, "front-delts": true, "side-delts": true, "rear-delts": true, "chest": true,
	"lats": true, "upper-back": true, "serratus": true,
	"biceps": true, "triceps": true, "forearm": true,
	"abs": true, "obliques": true, "lower-back": true,
	"gluteal": true, "quadriceps": true, "hamstring": true, "adductors": true, "hip-flexors": true,
	"calves": true, "tibialis": true,
	"deltoids": true, "cardiovascular system": true,
}

// RoutineGlyphs is ROUTINE_GLYPHS, re-exported as validate.js does.
var RoutineGlyphs = coachlib.RoutineGlyphs

// Ctx is the context object the pipeline hands a validator: what the person owns, what the model
// was offered, their own exercises, and what they asked for. The zero value is the JS `{}`.
type Ctx struct {
	Equipment   []string
	Offered     map[string]bool
	NoDumbbells bool
	Machines    []string
	CustomIDs   []string
	CustomNames map[string]string
	// WorkingWeights is the payload's `[{id, best}]`: what this person has actually lifted.
	WorkingWeights []core.Obj
	// DaysPerWeek is the number of training days asked for; 0 means it was not asked.
	DaysPerWeek int
}

func fail(errors []string) core.Obj {
	list := core.Arr{}
	for _, e := range errors {
		list = append(list, e)
	}
	return core.Obj{"ok": false, "errors": list}
}

func halfStep(v float64) float64 { return math.Round(v*2) / 2 }

func safeID(v any) bool { return isStr(v) && !containsStr(reservedIDs, v.(string)) }

// offEquipment is offEquipment: a catalogue exercise the person's equipment does not reach, and
// that was not in the library slice they were offered (which already pins what they train).
func offEquipment(ctx *Ctx, id string) bool {
	if !coachlib.LibraryHas(id) || ctx == nil {
		return false
	}
	if ctx.Offered != nil && ctx.Offered[id] {
		return false
	}
	if len(ctx.Equipment) > 0 && !coachlib.EquipmentAllows(ctx.Equipment, id) {
		return true
	}
	if ctx.NoDumbbells && coachlib.IsDumbbellLift(id) {
		return true
	}
	return !coachlib.MachineAllows(ctx.Machines, id)
}

func offEquipmentMsg(where, id string) string {
	return where + ` "` + id + `" needs equipment the user does not have — use an exercise from the library provided in the payload`
}

func oddPerSide(where string) string {
	return where + " is a per-side exercise, so reps are the total across both sides and must be an even number"
}

func invertedRange(where string) string {
	return where + " sets a rep ceiling below its own floor — repsMax must be at least repsMin"
}

func badExID(where string, id any) string {
	shown := jsJSON(id)
	if shown == "undefined" {
		shown = "was missing"
	}
	return where + " " + shown + ` is not an exercise id from the library — copy an id exactly as it appears in the library array, leading zeros included ("0024", not 24)`
}

// exIDsOf is exIdsOf: the routine's own ids, quoted, so the model can avoid them.
func exIDsOf(routine core.Obj) string {
	parts := []string{}
	for _, e := range core.List(routine, "ex") {
		if eo, ok := e.(core.Obj); ok {
			parts = append(parts, `"`+jsText(eo["id"])+`"`)
		}
	}
	if len(parts) == 0 {
		return "(none)"
	}
	return strings.Join(parts, ", ")
}

// alreadyIn is ALREADY_IN (#313): it names the rule, the offending id and what to do instead, so a
// temperature-0 model has something to act on in its one repair round.
func alreadyIn(where, ctype string, aid any, routine core.Obj) string {
	return fmt.Sprintf(`%s (%s) brings in after.id "%s", which is already in routine "%s" (routineId "%s") — a swap-exercise or add-exercise must bring in an exercise that routine does not have yet. Its exercises now are: %s. Pick a different library id, or leave this change out`,
		where, ctype, jsText(aid), jsText(routine["name"]), jsText(routine["id"]), exIDsOf(routine))
}

// backupsOf keeps library exercises only (a routine's backups are the catalogue's), never the
// exercise itself, never off the gym's equipment. Optional extras, so one that does not resolve is
// left out rather than failing the plan.
func backupsOf(list core.Arr, selfID string, ctx *Ctx) []string {
	out := []string{}
	for _, raw := range list {
		if !isStr(raw) && !isWholeNumber(raw) {
			continue
		}
		id := jsStr(asLibraryID(raw))
		if libHasAny(raw) {
			id = raw.(string)
		}
		if !coachlib.LibraryHas(id) || id == selfID || containsStr(out, id) || offEquipment(ctx, id) {
			continue
		}
		out = append(out, id)
		if len(out) >= MaxCoachBackups {
			break
		}
	}
	return out
}

// cardioTarget is cardioTarget: the minutes and pace a cardio exercise a review adds, in the bounds
// the 'cardio' change holds them to. Without them the app fell back to 20 min at 8 km/h (#640).
func cardioTarget(dst core.Obj, e core.Obj) {
	mode, ok := e["mode"].(string)
	if !ok || mode != "cardio" {
		return
	}
	if isInt(get(e, "min"), 1, 180) {
		dst["min"] = e["min"]
	}
	if isNum(get(e, "speed")) {
		if sp := e["speed"].(float64); sp > 0 && sp <= maxSpeed {
			dst["speed"] = e["speed"]
		}
	}
}

// customMeta is customMeta (#1250): the equipment, muscles and aliases a custom exercise keeps,
// through the same gate a plan file's custom exercise goes through.
func customMeta(c core.Obj) core.Obj {
	o := core.Obj{}
	eq := ""
	if isStr(c["eq"]) {
		eq = strings.ToLower(trimJS(c["eq"].(string), false))
	}
	if CustomEquipment()[eq] {
		o["eq"] = eq
	}
	prim := muscles(c["primaries"])
	sec := []string{}
	for _, m := range muscles(c["secondaries"]) {
		if !containsStr(prim, m) {
			sec = append(sec, m)
		}
	}
	if len(prim) > 0 {
		o["primaries"] = prim
	}
	if len(sec) > 0 {
		o["secondaries"] = sec
	}
	// Named in the current muscle model, so the 1.4.5 split is not applied to it a second time.
	if len(prim) > 0 || len(sec) > 0 {
		o["mv"] = float64(2)
	}
	aliases := []string{}
	for _, a := range arrOf(c["aliases"]) {
		if isStr(a) {
			aliases = append(aliases, clampStr(trimJS(a.(string), false), 60))
		}
	}
	if len(aliases) > 5 {
		aliases = aliases[:5]
	}
	if len(aliases) > 0 {
		o["aliases"] = aliases
	}
	return o
}

func muscles(v any) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, raw := range arrOf(v) {
		m := strings.ToLower(trimJS(jsStr(raw), false))
		if !CustomMuscles[m] || seen[m] {
			continue
		}
		seen[m] = true
		out = append(out, m)
	}
	if len(out) > 6 {
		out = out[:6]
	}
	return out
}

// ValidatePlan validates a creation bundle into something mergePlan can consume unchanged.
// Returns {ok, bundle} or {ok:false, errors}.
func ValidatePlan(data any, ctx *Ctx) core.Obj {
	o, ok := asObject(data)
	if !ok {
		return fail([]string{"the answer was not an object"})
	}
	if jsTruthy(o["nochange"]) {
		return fail([]string{`a plan was requested but the answer said "no change"`})
	}
	errors := []string{}
	routinesIn, isRoutineList := o["routines"].(core.Arr)
	if !isRoutineList || len(routinesIn) == 0 {
		// A review-style change list where a plan was asked for (#471): say what the task wants,
		// so the repair round sends the plan rather than the same list again.
		if _, ok := o["changes"].(core.Arr); ok {
			errors = append(errors, "this task needs the complete plan (week and every routine with its ex), not a list of changes — start from refine.previous when revising, apply what was asked, and send the whole plan")
		} else {
			errors = append(errors, "routines must be a non-empty array")
		}
	}

	// A custom id that shadows a library id is the one case where the screen and the plan
	// disagree: the approval card resolves the id against the catalogue and shows that exercise,
	// while mergePlan remaps it to the model's invention. Whatever was approved is not applied.
	customIn := arrOf(o["customEx"])
	for i, c := range customIn {
		if co, ok := c.(core.Obj); ok && isStr(co["id"]) && libHasAny(co["id"]) {
			errors = append(errors, fmt.Sprintf(`customEx[%d].id "%s" is already a library exercise id — give your own exercises their own ids`, i, jsText(co["id"])))
		}
	}
	customEx := core.Arr{}
	for _, c := range customIn {
		co, ok := c.(core.Obj)
		if !ok || !safeID(co["id"]) || libHasAny(co["id"]) || !isStr(co["n"]) {
			continue
		}
		if len(customEx) >= 20 {
			break
		}
		bp := any("waist")
		if jsTruthy(get(co, "bp")) {
			bp = co["bp"]
		}
		m := core.Obj{"id": clampStr(co["id"], 40), "n": clampStr(co["n"], 60), "bp": clampStr(bp, 30)}
		if jsTruthy(get(co, "desc")) {
			m["desc"] = clampText(co["desc"], 1000)
		}
		for k, v := range customMeta(co) {
			m[k] = v
		}
		customEx = append(customEx, m)
	}
	// Ids the plan may name: invented in this same answer, or already the user's own.
	proposed := map[string]bool{}
	for _, cv := range customEx {
		if c, ok := cv.(core.Obj); ok {
			proposed[c["id"].(string)] = true
		}
	}
	if ctx != nil {
		for _, id := range ctx.CustomIDs {
			proposed[id] = true
		}
	}
	proposedHas := func(v any) bool {
		s, ok := v.(string)
		return ok && proposed[s]
	}

	routines := core.Arr{}
	if len(routinesIn) > maxRoutines {
		routinesIn = routinesIn[:maxRoutines]
	}
	for ri, raw := range routinesIn {
		r, isObj := raw.(core.Obj)
		if !isObj {
			if _, isArr := raw.(core.Arr); !isArr {
				errors = append(errors, fmt.Sprintf("routines[%d] is not an object", ri))
				continue
			}
			r = core.Obj{}
		}
		where := fmt.Sprintf("routines[%d]", ri)
		if !isStr(r["name"]) {
			errors = append(errors, where+".name is required")
		}
		if pv := get(r, "prog"); !isNil(pv) {
			if s, ok := pv.(string); !ok || !containsStr(policies, s) {
				errors = append(errors, fmt.Sprintf(`%s.prog "%s" is not one of %s`, where, jsText(pv), policyList))
			}
		}
		ex := core.Arr{}
		exIn := arrOf(r["ex"])
		if len(exIn) > maxExPerRoutine {
			exIn = exIn[:maxExPerRoutine]
		}
		for ei, eraw := range exIn {
			ewhere := fmt.Sprintf("%s.ex[%d]", where, ei)
			e, isObj := eraw.(core.Obj)
			if !isObj {
				if _, isArr := eraw.(core.Arr); !isArr {
					errors = append(errors, ewhere+".id is required")
					continue
				}
				e = core.Obj{}
			}
			idv := get(e, "id")
			if !isStr(idv) && !isWholeNumber(idv) {
				errors = append(errors, ewhere+".id is required")
				continue
			}
			// The padded reading (asLibraryID) is only the fallback: an id that resolves as sent —
			// a customEx entry defined in this same answer — keeps its identity.
			var eid any
			if libHasAny(idv) || proposedHas(idv) {
				eid = idv
			} else {
				eid = asLibraryID(idv)
			}
			// FR-16: an id that resolves to nothing invalidates the proposal rather than being
			// dropped into a plan that renders blank the first time it is trained.
			if !libHasAny(eid) && !proposedHas(eid) {
				errors = append(errors, fmt.Sprintf(`%s.id %s is not in the exercise library and is not one of your own customEx entries — use an id from the library provided in the payload`, ewhere, jsJSON(idv)))
				continue
			}
			eidStr := eid.(string)
			if offEquipment(ctx, eidStr) {
				errors = append(errors, offEquipmentMsg(ewhere+".id", eidStr))
				continue
			}
			sets := any(float64(3))
			if isInt(get(e, "sets"), 1, 10) {
				sets = e["sets"]
			}
			clean := core.Obj{"id": eidStr, "sets": sets}
			mode, modeOK := e["mode"].(string)
			if !modeOK || !containsStr(modes, mode) {
				mode = "reps"
			}
			perSide := jsTruthy(get(e, "side"))
			switch mode {
			case "cardio":
				// Written out like 'time' below: without it every reader falls back to the
				// catalogue, and a cardio finisher on a non-cardio exercise (kettlebell swings)
				// comes out as reps with no target at all (#640).
				clean["mode"] = "cardio"
				clean["min"] = float64(20)
				if isInt(get(e, "min"), 1, 180) {
					clean["min"] = e["min"]
				}
				clean["speed"] = float64(8)
				if isNum(get(e, "speed")) {
					if sp := e["speed"].(float64); sp > 0 && sp <= maxSpeed {
						clean["speed"] = e["speed"]
					}
				}
			case "time":
				clean["mode"] = "time"
				clean["sec"] = float64(45)
				if isInt(get(e, "sec"), 5, 3600) {
					clean["sec"] = e["sec"]
				}
				if w := weightOf(e["weight"]); w != nil {
					clean["weight"] = w
				}
			default:
				clean["mode"] = "reps"
				clean["reps"] = float64(10)
				if isInt(get(e, "reps"), 1, 100) {
					clean["reps"] = e["reps"]
				}
				if perSide && intOf(clean["reps"])%2 == 1 {
					errors = append(errors, oddPerSide(ewhere+".reps"))
					continue
				}
				if w := weightOf(e["weight"]); w != nil {
					clean["weight"] = w
				}
			}
			if pv := get(e, "prog"); !isNil(pv) {
				if s, ok := pv.(string); ok && containsStr(policies, s) {
					clean["prog"] = s
				} else {
					errors = append(errors, fmt.Sprintf(`%s.prog "%s" is not one of %s`, ewhere, jsText(pv), policyList))
				}
			}
			if n, ok := numOf(e["inc"]); ok && n > 0 && n <= maxInc {
				clean["inc"] = e["inc"]
			}
			if isInt(get(e, "repsMin"), 1, 100) {
				clean["repsMin"] = e["repsMin"]
			}
			// The ceiling that makes bodyweight progression terminate (upstream #33).
			if isInt(get(e, "repsMax"), 1, 100) {
				clean["repsMax"] = e["repsMax"]
			}
			// Triple progression's set ceiling (frontend/src/lib/progression.js tripleSetsOf).
			if isInt(get(e, "setsMax"), 1, 10) {
				clean["setsMax"] = e["setsMax"]
			}
			if clean["repsMax"] != nil && clean["repsMin"] != nil {
				if isNum(clean["repsMax"]) && isNum(clean["repsMin"]) && clean["repsMax"].(float64) < clean["repsMin"].(float64) {
					errors = append(errors, invertedRange(ewhere))
					continue
				}
			}
			// Written out only when the plan disagrees with the catalogue.
			if bw := get(e, "bodyweight"); !isNil(bw) {
				clean["bodyweight"] = jsTruthy(bw)
			}
			if perSide {
				clean["side"] = true
			}
			if isStr(get(e, "sg")) {
				clean["sg"] = clampStr(e["sg"], 20)
			}
			if isStr(get(e, "why")) {
				clean["why"] = clampText(e["why"], 1500)
			}
			if isStr(get(e, "note")) {
				clean["note"] = clampText(e["note"], NoteTipMax)
			}
			if subs := backupsOf(arrOf(e["subs"]), eidStr, ctx); len(subs) > 0 {
				clean["subs"] = subs
			}
			// The same exercise twice in one routine has no honest reading.
			if hasExID(ex, eidStr) {
				errors = append(errors, fmt.Sprintf(`%s.id "%s" appears twice in "%s" — list each exercise once`, ewhere, jsText(idv), jsText(firstTruthy(r["name"], float64(ri)))))
				continue
			}
			ex = append(ex, clean)
		}
		if len(ex) == 0 {
			errors = append(errors, fmt.Sprintf("routines[%d] has no valid exercises", ri))
		}
		// Two routines answering to one id make the week ambiguous.
		rid := "r" + atoi(ri)
		if safeID(r["id"]) {
			rid = clampStr(r["id"], 40)
		}
		if hasRoutineID(routines, rid) {
			errors = append(errors, fmt.Sprintf(`routines[%d].id "%s" is already used by another routine in this plan`, ri, rid))
			continue
		}
		out := core.Obj{"id": rid, "name": clampStr(firstTruthy(r["name"], "Routine"), 40), "emoji": coachlib.GlyphStr(r["emoji"])}
		if pv, ok := r["prog"].(string); ok && containsStr(policies, pv) {
			out["prog"] = pv
		}
		if isStr(get(r, "why")) {
			out["why"] = clampText(r["why"], 1500)
		}
		out["ex"] = ex
		routines = append(routines, out)
	}

	// The week may only point at routines this bundle actually defines.
	known := map[string]bool{}
	for _, rv := range routines {
		if r, ok := rv.(core.Obj); ok {
			known[r["id"].(string)] = true
		}
	}
	week := core.Obj{}
	dataWeek := objOf(o["week"])
	for _, d := range orderedKeys(dataWeek) {
		rid := dataWeek[d]
		day := jsNumber(d)
		if !isInt(day, 0, 6) {
			errors = append(errors, fmt.Sprintf(`week key "%s" is not a weekday number 0-6`, d))
			continue
		}
		// The create schema asks for all seven weekdays; "rest" (or an empty value) is not a
		// routine id and not a scheduled day.
		if s, ok := rid.(string); ok && (s == "rest" || s == "") {
			continue
		}
		s, isString := rid.(string)
		if !isString || !known[s] {
			errors = append(errors, fmt.Sprintf(`week[%s] points at "%s", which is not one of the routines in this plan`, d, jsText(rid)))
			continue
		}
		week[jsNumberKey(day)] = s
	}

	// FR-20: never start someone above what they have actually lifted.
	caps := core.Obj{}
	if ctx != nil {
		for _, w := range ctx.WorkingWeights {
			caps[core.Str(w, "id")] = w["best"]
		}
	}
	for _, rv := range routines {
		r, ok := rv.(core.Obj)
		if !ok {
			continue
		}
		for _, ev := range core.List(r, "ex") {
			e, ok := ev.(core.Obj)
			if !ok || e["weight"] == nil {
				continue
			}
			cap, has := caps[e["id"].(string)]
			// No cap for THIS exercise means they have never lifted it, whether or not they have
			// lifted anything else: the number is invented, so drop it.
			if !has || cap == nil {
				delete(e, "weight")
				continue
			}
			if isNum(cap) && isNum(e["weight"]) && e["weight"].(float64) > cap.(float64) {
				e["weight"] = cap
			}
		}
	}

	// FR-17: honour the number of training days the user asked for.
	if ctx != nil && ctx.DaysPerWeek >= 1 && ctx.DaysPerWeek <= 7 && len(week) != ctx.DaysPerWeek {
		errors = append(errors, fmt.Sprintf("the week schedules %d days but %d were asked for", len(week), ctx.DaysPerWeek))
	}

	if len(errors) > 0 {
		return fail(errors)
	}
	return core.Obj{"ok": true, "bundle": core.Obj{
		"opengym_plan": float64(1),
		"name":         clampStr(firstTruthy(o["name"], "Coach plan"), 40),
		"summary":      clampText(firstTruthy(o["summary"], ""), 4000),
		"basedOn":      clampText(firstTruthy(o["basedOn"], ""), 1500),
		"week":         week,
		"routines":     routines,
		"customEx":     customEx,
	}}
}

// weightOf is the `isNum(weight) && weight > 0 && weight <= MAX_WEIGHT` gate.
func weightOf(v any) any {
	if n, ok := numOf(v); ok && n > 0 && n <= maxWeight {
		return v
	}
	return nil
}

func numOf(v any) (float64, bool) {
	n, ok := v.(float64)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

func hasExID(ex core.Arr, id string) bool {
	for _, x := range ex {
		if e, ok := x.(core.Obj); ok {
			if s, ok := e["id"].(string); ok && s == id {
				return true
			}
		}
	}
	return false
}

func hasRoutineID(routines core.Arr, id string) bool {
	for _, x := range routines {
		r, ok := x.(core.Obj)
		if !ok {
			continue
		}
		if s, ok := r["id"].(string); ok && s == id {
			return true
		}
	}
	return false
}

// ValidateReview validates a review answer. Returns {ok, nochange} | {ok, proposal} |
// {ok:false, errors}. `plan` is the payload's cleaned plan — every target must resolve against
// it, so a change aimed at a routine that no longer exists never reaches the review screen.
func ValidateReview(data any, plan core.Obj, ctx *Ctx) core.Obj {
	o, ok := asObject(data)
	if !ok {
		return fail([]string{"the answer was not an object"})
	}
	if jsTruthy(o["nochange"]) {
		return core.Obj{"ok": true, "nochange": true, "reading": clampText(firstTruthy(o["reading"], firstTruthy(o["summary"], "")), 4000)}
	}
	errors := []string{}
	routines := map[string]core.Obj{}
	for _, r := range core.Records(core.List(plan, "routines")) {
		if id, ok := r["id"].(string); ok {
			routines[id] = r
		}
	}
	// payload.librarySlice offers the model the user's own exercises alongside the catalogue, so
	// rejecting them here made every proposal naming one fail — and burn the single repair round.
	known := map[string]bool{}
	if ctx != nil {
		known = setOf(ctx.CustomIDs)
	}
	knownEx := func(id string) bool { return coachlib.LibraryHas(id) || known[id] }
	changes := []core.Obj{}
	seenIDs := map[string]bool{}
	list, isList := o["changes"].(core.Arr)
	if !isList {
		return fail([]string{`changes must be an array (or set "nochange": true with a "reading")`})
	}

	// A swap-exercise or add-exercise that brings in an exercise the routine already has (#313) is
	// the one refusal that is dropped rather than fatal when the rest of the answer is sound.
	type droppedRef struct {
		where string
		rid   any
		ids   []string
	}
	dropped := []string{}
	droppedRefs := []droppedRef{}
	dropDuplicate := func(msg, where string, ch core.Obj) {
		errors = append(errors, msg)
		dropped = append(dropped, msg)
		t := objOf(ch["target"])
		ids := []string{}
		if isStr(get(t, "exId")) {
			ids = append(ids, t["exId"].(string))
		}
		if a := objOf(ch["after"]); isStr(get(a, "id")) {
			ids = append(ids, a["id"].(string))
		}
		droppedRefs = append(droppedRefs, droppedRef{where, get(t, "routineId"), ids})
	}

	n := len(list)
	if n > maxChanges {
		n = maxChanges
	}
	for i := 0; i < n; i++ {
		where := fmt.Sprintf("changes[%d]", i)
		ch, isObj := asObject(list[i])
		if !isObj {
			errors = append(errors, where+" is not an object")
			continue
		}
		ctype, typeOK := ch["type"].(string)
		if !typeOK || !containsStr(ChangeTypes, ctype) {
			errors = append(errors, fmt.Sprintf(`%s.type "%s" is not allowed — use one of: %s`, where, jsText(get(ch, "type")), changeTypeList))
			continue
		}
		if !isStr(get(ch, "why")) {
			errors = append(errors, where+".why is required — every change must cite the evidence behind it")
			continue
		}
		target := objOf(ch["target"])
		var routine core.Obj
		if s, ok := target["routineId"].(string); ok && jsTruthy(s) {
			routine = routines[s]
		}

		// Targets: everything but add-routine, week and programme must name a routine that exists;
		// anything touching an exercise must name one that is actually in it.
		if !containsStr([]string{"add-routine", "week", "programme"}, ctype) && routine == nil {
			errors = append(errors, fmt.Sprintf(`%s.target.routineId "%s" is not one of the routines in the plan`, where, jsText(get(target, "routineId"))))
			continue
		}
		needsEx := []string{"remove-exercise", "swap-exercise", "sets", "reps", "repsMin", "repsMax", "sec", "cardio", "exercise-prog", "inc", "superset", "warmup"}
		var planned core.Obj
		if containsStr(needsEx, ctype) {
			exID := get(target, "exId")
			if !jsTruthy(exID) {
				errors = append(errors, fmt.Sprintf(`%s.target.exId is required for type "%s"`, where, ctype))
				continue
			}
			// Exact match first, then the padded reading of the id the model sent.
			planned = findEx(core.List(routine, "ex"), exID)
			if planned == nil {
				planned = findEx(core.List(routine, "ex"), asLibraryID(exID))
			}
			if planned == nil {
				errors = append(errors, fmt.Sprintf(`%s.target.exId "%s" is not in routine "%s" (routineId "%s") — a change's target.exId must be one of that routine's own exercises: %s`,
					where, jsText(exID), jsText(routine["name"]), jsText(routine["id"]), exIDsOf(routine)))
				continue
			}
		}

		// Two changes under one id share a checkbox on the review screen: ticking one applies
		// both, and React renders the list on duplicate keys.
		cid := "c" + atoi(i)
		if isStr(get(ch, "id")) {
			cid = clampStr(ch["id"], 40)
		}
		if seenIDs[cid] {
			cid = cid + "-" + atoi(i)
		}
		seenIDs[cid] = true

		at := core.Obj{}
		// Same reason as `evidence` below: this is copied into the synced log.
		if isStr(get(target, "routineId")) {
			at["routineId"] = clampStr(target["routineId"], 40)
		}
		// The plan's own spelling of the id, so the client applies against the entry it has.
		if planned != nil {
			at["exId"] = planned["id"]
		} else if isStr(get(target, "exId")) {
			at["exId"] = clampStr(target["exId"], 40)
		}
		if isInt(get(target, "weekday"), 0, 6) {
			at["weekday"] = target["weekday"]
		}
		if ctype == "programme" && isStr(get(target, "programmeId")) {
			at["programmeId"] = clampStr(target["programmeId"], 64)
		}
		out := core.Obj{
			"id":     cid,
			"type":   ctype,
			"target": at,
			"why":    clampText(ch["why"], 1500),
			// The screen had no way to say WHICH routine: the name is right here; send it.
			"before": currentOf(ctype, routine, planned, plan, target),
			"after":  nil,
		}
		if routine != nil {
			out["routineName"] = clampStr(firstTruthy(routine["name"], ""), 40)
		}
		if v, ok := ch["after"]; ok && v != nil {
			if _, gone := v.(undefT); !gone {
				out["after"] = v
			}
		}

		// Per-type checks on `after`. `before` is not checked because it is not taken: it is read
		// off the plan above, which is the only copy either side should trust.
		switch ctype {
		case "add-exercise":
			{
				a := objOf(ch["after"])
				aid := resolveExID(get(a, "id"), knownEx)
				// A duplicate makes every later reorder unsatisfiable, makes each targeted change
				// resolve to whichever copy comes first, and makes one "drop it" delete both.
				if exHasID(core.List(routine, "ex"), aid, "") {
					dropDuplicate(alreadyIn(where, ctype, aid, routine), where, ch)
					continue
				}
				aidStr, isString := aid.(string)
				if !isString || !knownEx(aidStr) {
					errors = append(errors, badExID(where+".after.id", get(a, "id")))
					continue
				}
				if offEquipment(ctx, aidStr) {
					errors = append(errors, offEquipmentMsg(where+".after.id", aidStr))
					continue
				}
				perSide := jsTruthy(get(a, "side"))
				if perSide && isInt(get(a, "reps"), 1, 100) && intOf(a["reps"])%2 == 1 {
					errors = append(errors, oddPerSide(where+".after.reps"))
					continue
				}
				if isInt(get(a, "repsMax"), 1, 100) && isInt(get(a, "repsMin"), 1, 100) && a["repsMax"].(float64) < a["repsMin"].(float64) {
					errors = append(errors, invertedRange(where+".after"))
					continue
				}
				na := core.Obj{"id": aidStr, "name": libNameOf(aidStr, ctx)}
				na["sets"] = float64(3)
				if isInt(get(a, "sets"), 1, 10) {
					na["sets"] = a["sets"]
				}
				if m, ok := a["mode"].(string); ok && containsStr(modes, m) {
					na["mode"] = m
				} else {
					na["mode"] = "reps"
				}
				if isInt(get(a, "reps"), 1, 100) {
					na["reps"] = a["reps"]
				}
				if isInt(get(a, "sec"), 5, 3600) {
					na["sec"] = a["sec"]
				}
				cardioTarget(na, a)
				if w := weightOf(a["weight"]); w != nil {
					na["weight"] = w
				}
				if p, ok := a["prog"].(string); ok && containsStr(policies, p) {
					na["prog"] = p
				}
				if isInt(get(a, "repsMin"), 1, 100) {
					na["repsMin"] = a["repsMin"]
				}
				if isInt(get(a, "repsMax"), 1, 100) {
					na["repsMax"] = a["repsMax"]
				}
				if isInt(get(a, "setsMax"), 1, 10) {
					na["setsMax"] = a["setsMax"]
				}
				if bw := get(a, "bodyweight"); !isNil(bw) {
					na["bodyweight"] = jsTruthy(bw)
				}
				if perSide {
					na["side"] = true
				}
				if isInt(get(a, "position"), 0, maxExPerRoutine) {
					na["position"] = a["position"]
				}
				out["after"] = na
			}
		case "swap-exercise":
			{
				a := objOf(ch["after"])
				aid := resolveExID(get(a, "id"), knownEx)
				// Same rule, minus the exercise being swapped out — replacing A with B when B is
				// already there is a duplicate, not a swap.
				if exHasID(core.List(routine, "ex"), aid, core.Str(planned, "id")) {
					dropDuplicate(alreadyIn(where, ctype, aid, routine), where, ch)
					continue
				}
				aidStr, isString := aid.(string)
				if !isString || !knownEx(aidStr) {
					errors = append(errors, badExID(where+".after.id", get(a, "id")))
					continue
				}
				if offEquipment(ctx, aidStr) {
					errors = append(errors, offEquipmentMsg(where+".after.id", aidStr))
					continue
				}
				if aidStr == core.Str(planned, "id") {
					errors = append(errors, where+" swaps an exercise for itself")
					continue
				}
				na := core.Obj{"id": aidStr, "name": libNameOf(aidStr, ctx)}
				if isInt(get(a, "sets"), 1, 10) {
					na["sets"] = a["sets"]
				}
				if isInt(get(a, "reps"), 1, 100) {
					na["reps"] = a["reps"]
				}
				if w := weightOf(a["weight"]); w != nil {
					na["weight"] = w
				}
				out["after"] = na
			}
		case "remove-exercise", "remove-routine":
			out["after"] = nil
		case "sets":
			if !isInt(get(ch, "after"), 1, 10) {
				errors = append(errors, where+".after must be a whole number of sets (1-10)")
				continue
			}
		case "reps":
			if !isInt(get(ch, "after"), 1, 100) {
				errors = append(errors, where+".after must be a whole number of reps (1-100)")
				continue
			}
			// The plan is what says whether this exercise is unilateral.
			if jsTruthy(get(planned, "side")) && intOf(ch["after"])%2 == 1 {
				errors = append(errors, oddPerSide(where+".after"))
				continue
			}
		case "repsMin":
			if !isInt(get(ch, "after"), 1, 100) {
				errors = append(errors, where+".after must be a whole number (1-100)")
				continue
			}
			if isNum(get(planned, "repsMax")) && ch["after"].(float64) > planned["repsMax"].(float64) {
				errors = append(errors, invertedRange(where))
				continue
			}
		case "repsMax":
			if !isInt(get(ch, "after"), 1, 100) {
				errors = append(errors, where+".after must be a whole number (1-100)")
				continue
			}
			if isNum(get(planned, "repsMin")) && ch["after"].(float64) < planned["repsMin"].(float64) {
				errors = append(errors, invertedRange(where))
				continue
			}
		case "sec":
			if !isInt(get(ch, "after"), 5, 3600) {
				errors = append(errors, where+".after must be seconds (5-3600)")
				continue
			}
		case "cardio":
			{
				a := objOf(ch["after"])
				minOK := isInt(get(a, "min"), 1, 180)
				if !minOK && !isNum(get(a, "speed")) {
					errors = append(errors, where+".after must carry min and/or speed")
					continue
				}
				na := core.Obj{}
				if minOK {
					na["min"] = a["min"]
				}
				if isNum(get(a, "speed")) {
					if sp := a["speed"].(float64); sp > 0 && sp <= maxSpeed {
						na["speed"] = a["speed"]
					}
				}
				out["after"] = na
			}
		case "inc":
			n, ok := numOf(ch["after"])
			if !ok || n <= 0 || n > maxInc {
				errors = append(errors, fmt.Sprintf("%s.after must be a positive increment no larger than %d", where, maxInc))
				continue
			}
		case "routine-prog", "exercise-prog":
			if s, ok := ch["after"].(string); !ok || !containsStr(policies, s) {
				errors = append(errors, fmt.Sprintf("%s.after must be one of %s", where, policyList))
				continue
			}
		case "reorder":
			{
				after, isArr := ch["after"].(core.Arr)
				if !isArr {
					errors = append(errors, where+".after must be an array of exercise ids in the new order")
					continue
				}
				have := []any{}
				for _, e := range core.List(routine, "ex") {
					if eo, ok := e.(core.Obj); ok {
						have = append(have, eo["id"])
					}
				}
				// Same padded-id tolerance as everywhere else the model names an exercise back.
				order := make(core.Arr, 0, len(after))
				for _, id := range after {
					if anyEquals(have, id) {
						order = append(order, id)
					} else {
						order = append(order, asLibraryID(id))
					}
				}
				// Same ids, each exactly once: length plus membership is not enough.
				if len(order) != len(have) || !allUnique(order) || !allIn(have, order) {
					errors = append(errors, fmt.Sprintf(`%s.after must list exactly the %d exercise ids already in "%s", each once, reordered`, where, len(have), jsText(routine["name"])))
					continue
				}
				out["after"] = order
			}
		case "superset":
			{
				a := objOf(ch["after"])
				link := jsTruthy(get(a, "link"))
				if link && !isStr(get(a, "with")) && !isWholeNumber(get(a, "with")) {
					errors = append(errors, where+".after.with is required when linking a superset")
					continue
				}
				// The partner resolves against the routine's own entries, padded form tolerated.
				var withID any
				if link {
					for _, e := range core.List(routine, "ex") {
						eo, ok := e.(core.Obj)
						if !ok {
							continue
						}
						if eqVal(eo["id"], get(a, "with")) || eqVal(eo["id"], asLibraryID(get(a, "with"))) {
							withID = eo["id"]
							break
						}
					}
				}
				// Supersetting something with itself passes the membership check below; the apply path
				// then moves the anchor out from under itself.
				if link && withID != nil && eqVal(withID, planned["id"]) {
					errors = append(errors, where+" supersets an exercise with itself")
					continue
				}
				if link && withID == nil {
					errors = append(errors, fmt.Sprintf(`%s.after.with %s is not in routine "%s"`, where, jsJSON(get(a, "with")), jsText(routine["name"])))
					continue
				}
				na := core.Obj{"link": link}
				if link {
					na["with"] = withID
				}
				out["after"] = na
			}
		case "add-routine":
			{
				a := objOf(ch["after"])
				if !isStr(get(a, "name")) {
					errors = append(errors, where+".after.name is required")
					continue
				}
				// FR-16 again: an id that resolves to nothing invalidates the proposal rather than
				// building the routine the model asked for minus the exercises it could not have.
				listed := core.List(a, "ex")
				badAt := -1
				for j, e := range listed {
					eo, ok := e.(core.Obj)
					if !ok {
						if _, isArr := e.(core.Arr); !isArr {
							badAt = j
							break
						}
						eo = core.Obj{}
					}
					idv := get(eo, "id")
					if (!isStr(idv) && !isWholeNumber(idv)) || !knownAny(resolveExID(idv, knownEx), knownEx) {
						badAt = j
						break
					}
				}
				if badAt >= 0 {
					bad := listed[badAt]
					if bo, ok := bad.(core.Obj); ok && isStr(get(bo, "id")) {
						errors = append(errors, fmt.Sprintf(`%s.after.ex "%s" is not in the exercise library — use an id from the library provided in the payload`, where, jsText(bo["id"])))
					} else {
						errors = append(errors, fmt.Sprintf("%s.after.ex[%d] is not an exercise — each entry needs an id from the library provided in the payload", where, badAt))
					}
					continue
				}
				var offEqID string
				for _, e := range listed {
					if eo, ok := e.(core.Obj); ok {
						idv := resolveExID(get(eo, "id"), knownEx)
						if s, ok := idv.(string); ok && offEquipment(ctx, s) {
							offEqID = s
							break
						}
					}
				}
				if offEqID != "" {
					errors = append(errors, offEquipmentMsg(where+".after.ex", offEqID))
					continue
				}
				// The padded reading settled above travels: the applied routine must name the ids the
				// catalogue actually holds, not the quoting the model happened to send.
				if len(listed) > maxExPerRoutine {
					listed = listed[:maxExPerRoutine]
				}
				ex := []core.Obj{}
				for _, e := range listed {
					eo := e.(core.Obj)
					cp := core.Obj{}
					for k, v := range eo {
						cp[k] = v
					}
					cp["id"] = resolveExID(get(eo, "id"), knownEx)
					ex = append(ex, cp)
				}
				if len(ex) == 0 {
					errors = append(errors, where+".after.ex must list at least one exercise from the library")
					continue
				}
				odd := ""
				for _, e := range ex {
					if jsTruthy(get(e, "side")) && isInt(get(e, "reps"), 1, 100) && intOf(e["reps"])%2 == 1 {
						odd = jsText(e["id"])
						break
					}
				}
				if odd != "" {
					errors = append(errors, oddPerSide(fmt.Sprintf(`%s.after.ex "%s"`, where, odd)))
					continue
				}
				na := core.Obj{"name": clampStr(a["name"], 40), "emoji": coachlib.GlyphStr(a["emoji"])}
				if p, ok := a["prog"].(string); ok && containsStr(policies, p) {
					na["prog"] = p
				}
				exOut := core.Arr{}
				for _, e := range ex {
					id := jsStr(e["id"])
					ne := core.Obj{"id": id, "name": libNameOf(id, ctx), "sets": float64(3)}
					if isInt(get(e, "sets"), 1, 10) {
						ne["sets"] = e["sets"]
					}
					if m, ok := e["mode"].(string); ok && containsStr(modes, m) {
						ne["mode"] = m
					} else {
						ne["mode"] = "reps"
					}
					if isInt(get(e, "reps"), 1, 100) {
						ne["reps"] = e["reps"]
					}
					if isInt(get(e, "sec"), 5, 3600) {
						ne["sec"] = e["sec"]
					}
					cardioTarget(ne, e)
					if isInt(get(e, "repsMin"), 1, 100) {
						ne["repsMin"] = e["repsMin"]
					}
					if isInt(get(e, "repsMax"), 1, 100) {
						ne["repsMax"] = e["repsMax"]
					}
					if isInt(get(e, "setsMax"), 1, 10) {
						ne["setsMax"] = e["setsMax"]
					}
					if p, ok := e["prog"].(string); ok && containsStr(policies, p) {
						ne["prog"] = p
					}
					if n, ok := numOf(e["inc"]); ok && n > 0 && n <= maxInc {
						ne["inc"] = e["inc"]
					}
					if bw := get(e, "bodyweight"); !isNil(bw) {
						ne["bodyweight"] = jsTruthy(bw)
					}
					if jsTruthy(get(e, "side")) {
						ne["side"] = true
					}
					exOut = append(exOut, ne)
				}
				na["ex"] = exOut
				out["after"] = na
			}
		case "rename-routine":
			if !isStr(get(ch, "after")) {
				errors = append(errors, where+".after must be the new routine name")
				continue
			}
			out["after"] = clampStr(ch["after"], 40)
		case "warmup":
			{
				// How this exercise warms up: Auto (the app ramps by load), a block of its own, or none.
				a := objOf(ch["after"])
				mode, ok := a["mode"].(string)
				if !ok || !containsStr(WarmupModes, mode) {
					errors = append(errors, fmt.Sprintf("%s.after.mode must be one of %s", where, strings.Join(WarmupModes, ", ")))
					continue
				}
				pmode := core.Str(planned, "mode")
				if pmode == "" {
					pmode = "reps"
				}
				if pmode != "reps" {
					errors = append(errors, where+" sets warm-ups on an exercise that is not done in reps — only reps exercises warm up")
					continue
				}
				if mode != "own" {
					out["after"] = core.Obj{"mode": mode}
					break
				}
				rows, errMsg := warmupRows(where, core.List(a, "rows"))
				if errMsg != "" {
					errors = append(errors, errMsg)
					continue
				}
				out["after"] = core.Obj{"mode": "own", "rows": rows}
			}
		case "programme":
			{
				// A block of weeks over the plan's routines (frontend lib/programmes.js): a new one, or
				// a revision of one the payload lists. The targets name exercises of the plan.
				a := objOf(ch["after"])
				var existing core.Obj
				if isStr(get(target, "programmeId")) {
					want := target["programmeId"].(string)
					for _, p := range core.List(plan, "programmes") {
						if po, ok := p.(core.Obj); ok && core.Str(po, "id") == want {
							existing = po
							break
						}
					}
				}
				if isStr(get(target, "programmeId")) && existing == nil {
					errors = append(errors, fmt.Sprintf(`%s.target.programmeId "%s" is not one of plan.programmes — leave it out to write a new programme`, where, jsText(target["programmeId"])))
					continue
				}
				if existing == nil && !isStr(get(a, "name")) {
					errors = append(errors, where+".after.name is required for a new programme")
					continue
				}
				weeks, errMsg := programmeWeeks(where, a, plan)
				if errMsg != "" {
					errors = append(errors, errMsg)
					continue
				}
				na := core.Obj{"weeks": weeks}
				if isStr(get(a, "name")) {
					na["name"] = clampStr(a["name"], 60)
				} else if existing != nil {
					na["name"] = clampStr(firstTruthy(existing["name"], ""), 60)
				}
				out["after"] = na
				if existing != nil {
					out["before"] = core.Obj{"name": firstTruthy(existing["name"], ""), "weeks": float64(len(core.List(existing, "weeks")))}
				} else {
					out["before"] = nil
				}
			}
		case "week":
			if !isInt(get(target, "weekday"), 0, 6) {
				errors = append(errors, where+".target.weekday must be 0-6")
				continue
			}
			// null/'rest' clears the day; anything else has to be a routine that exists.
			if after := get(ch, "after"); !isNil(after) {
				if s, isString := after.(string); !isString || (s != "rest" && routines[s] == nil) {
					errors = append(errors, fmt.Sprintf(`%s.after must be a routine id from the plan, "rest", or null`, where))
					continue
				}
			}
			if v, ok := ch["after"]; ok && v != nil {
				out["after"] = v
			} else {
				out["after"] = nil
			}
		}
		changes = append(changes, out)
	}

	namesOf := func(ch core.Obj) []string {
		a := core.Obj{}
		if v, ok := ch["after"].(core.Obj); ok {
			a = v
		}
		t := objOf(ch["target"])
		out := []string{}
		for _, v := range []any{get(t, "exId"), get(a, "id"), get(a, "with")} {
			if isStr(v) {
				out = append(out, v.(string))
			}
		}
		return out
	}
	for _, d := range droppedRefs {
		var dep core.Obj
		for _, ch := range changes {
			if !eqVal(get(objOf(ch["target"]), "routineId"), d.rid) {
				continue
			}
			matched := false
			for _, id := range namesOf(ch) {
				if containsStr(d.ids, id) {
					matched = true
					break
				}
			}
			if matched {
				dep = ch
				break
			}
		}
		if dep != nil {
			id := ""
			for _, x := range namesOf(dep) {
				if containsStr(d.ids, x) {
					id = x
					break
				}
			}
			errors = append(errors, fmt.Sprintf(`%s cannot just be left out: change "%s" (%s) in the same routine also names exercise "%s", and without %s it would do something other than what was meant — propose these changes again as one set that holds together`,
				d.where, jsText(dep["id"]), jsText(dep["type"]), id, d.where))
		}
	}
	if len(errors) > len(dropped) {
		return fail(errors)
	}
	if len(dropped) > 0 && len(changes) == 0 {
		return fail(errors)
	}
	errors = nil
	// Everything above validates one change against the ORIGINAL plan. These are the things that
	// are only wrong in company — each one validates alone, and together they are incoherent or
	// destructive. The user approves a screen, not a change, so the screen has to be coherent.
	scalar := []string{"sets", "reps", "repsMin", "repsMax", "sec", "inc", "routine-prog", "exercise-prog", "rename-routine", "week"}

	// A change whose `after` already equals the plan is dropped rather than refused: one redundant
	// entry should not cost the whole review, and as padding around something destructive it is
	// exactly what should not reach the screen.
	kept := core.Arr{}
	for _, ch := range changes {
		typ := ch["type"].(string)
		if containsStr(scalar, typ) && sameJSON(ch["before"], ch["after"]) {
			continue
		}
		// Auto or none on a slot that already says so restates the plan the same way.
		if typ == "warmup" {
			if mode := core.Str(objOf(ch["after"]), "mode"); mode != "own" && eqVal(ch["before"], mode) {
				continue
			}
		}
		kept = append(kept, ch)
	}

	// Checked per change above against the plan as it stands; two changes that each bring the same
	// exercise into one routine pass that alone and duplicate it together.
	incoming := map[string]string{}
	byRoutine := map[string][]string{}
	routineOrder := []string{}
	removed := map[string]bool{}
	weekdays := map[float64]bool{}
	addsPer := map[string]int{}
	addsOrder := []string{}
	added := 0
	programmes := 0
	for _, chv := range kept {
		ch, ok := chv.(core.Obj)
		if !ok {
			continue
		}
		typ := ch["type"].(string)
		ridV := get(objOf(ch["target"]), "routineId")
		if ridV == undef {
			ridV = nil
		}
		if typ == "add-exercise" || typ == "swap-exercise" {
			key := jsText(ridV) + "\x00" + jsStr(objOf(ch["after"])["id"])
			if prev, ok := incoming[key]; ok {
				errors = append(errors, fmt.Sprintf(`changes "%s" and "%s" both bring exercise "%s" into routine "%s" — an exercise can appear in a routine only once, so keep one of them`,
					prev, jsText(ch["id"]), jsStr(objOf(ch["after"])["id"]), routineLabel(routines, ridV)))
			} else {
				incoming[key] = jsStr(ch["id"])
			}
		}
		if rid, ok := ridV.(string); ok && rid != "" {
			if _, seen := byRoutine[rid]; !seen {
				routineOrder = append(routineOrder, rid)
			}
			byRoutine[rid] = append(byRoutine[rid], typ)
		}
		if typ == "remove-routine" {
			if rid, ok := ridV.(string); ok {
				removed[rid] = true
			}
		}
		if typ == "add-routine" {
			added++
		}
		if typ == "programme" {
			programmes++
			if programmes == 2 {
				errors = append(errors, "only one programme change per review — write or revise one programme at a time")
			}
		}
		if typ == "add-exercise" {
			rid := jsText(ridV)
			if _, seen := addsPer[rid]; !seen {
				addsOrder = append(addsOrder, rid)
			}
			addsPer[rid]++
		}
		if typ == "week" {
			wd := get(objOf(ch["target"]), "weekday")
			d, _ := numOf(wd)
			if weekdays[d] {
				errors = append(errors, fmt.Sprintf("two changes both reschedule weekday %s — only one can win", jsText(wd)))
			}
			weekdays[d] = true
		}
	}

	for _, rid := range routineOrder {
		types := byRoutine[rid]
		// A reorder is a permutation of the list as it stands. Applied after something that added,
		// removed or replaced an exercise it no longer describes that list.
		if containsStr(types, "reorder") && (containsStr(types, "add-exercise") || containsStr(types, "remove-exercise") || containsStr(types, "swap-exercise")) {
			errors = append(errors, fmt.Sprintf(`routine "%s" is both reordered and restructured in one review — propose the reorder next time, against the list it will actually have`, routineLabel(routines, rid)))
		}
		other := false
		for _, t := range types {
			if t != "remove-routine" {
				other = true
				break
			}
		}
		if removed[rid] && other {
			errors = append(errors, fmt.Sprintf(`routine "%s" is removed and also changed in the same review`, routineLabel(routines, rid)))
		}
	}

	// The bundle path bounds these; the change path did not, so 25 changes could walk past both.
	for _, rid := range addsOrder {
		have := len(core.List(routines[rid], "ex"))
		if have+addsPer[rid] > maxExPerRoutine {
			errors = append(errors, fmt.Sprintf(`routine "%s" would end up with %d exercises, more than the %d allowed`, routineLabel(routines, rid), have+addsPer[rid], maxExPerRoutine))
		}
	}
	// The cap is on what a review may grow the plan to, not on the plan it was handed (#471).
	routinesAfter := len(routines) + added - len(removed)
	if routinesAfter > maxRoutines && routinesAfter > len(routines) {
		errors = append(errors, fmt.Sprintf("the plan would end up with more than the %d routines allowed", maxRoutines))
	}

	if len(errors) > 0 {
		return fail(append(errors, dropped...))
	}
	// Everything that was proposed turned out to duplicate an exercise or restate the plan. With a
	// duplicate among them this is not an honest "no change".
	if len(kept) == 0 {
		if len(dropped) > 0 {
			return fail(dropped)
		}
		// An empty change list and "no changes" are the same outcome (FR-25).
		return core.Obj{"ok": true, "nochange": true, "reading": clampText(firstTruthy(o["summary"], firstTruthy(o["reading"], "")), 4000)}
	}
	evidence := core.Obj{"from": nil, "to": nil, "sessions": nil}
	if ev := objOf(o["evidence"]); len(ev) > 0 {
		if isStr(get(ev, "from")) {
			evidence["from"] = clampStr(ev["from"], 40)
		}
		if isStr(get(ev, "to")) {
			evidence["to"] = clampStr(ev["to"], 40)
		}
		if isInt(get(ev, "sessions"), 0, 10000) {
			evidence["sessions"] = ev["sessions"]
		}
	}
	notes := core.Arr{}
	for _, nv := range arrOf(o["notes"]) {
		if isStr(nv) {
			notes = append(notes, clampText(nv, 1500))
			if len(notes) == 6 {
				break
			}
		}
	}
	return core.Obj{"ok": true, "proposal": core.Obj{
		"summary":  clampText(firstTruthy(o["summary"], ""), 4000),
		"evidence": evidence,
		"changes":  kept,
		"notes":    notes,
	}}
}

// warmupRows is the rows of an 'own' warm-up: 1-5 sets, each a rep count and a share of the work
// weight (or the bare bar), climbing.
func warmupRows(where string, rows core.Arr) (core.Arr, string) {
	if len(rows) == 0 || len(rows) > 5 {
		return nil, where + `.after.rows must list 1-5 warm-up sets when mode is "own"`
	}
	clean := core.Arr{}
	for k, raw := range rows {
		r := objOf(raw)
		if !isInt(get(r, "reps"), 1, 30) {
			return nil, fmt.Sprintf("%s.after.rows[%d].reps must be a whole number 1-30", where, k)
		}
		reps := r["reps"]
		if b, ok := r["bar"].(bool); ok && b {
			clean = append(clean, core.Obj{"wb": true, "r": reps})
			continue
		}
		if !isNum(get(r, "pct")) {
			return nil, fmt.Sprintf(`%s.after.rows[%d].pct must be 0-95 (a share of the work weight; 0 is the body alone) or set "bar": true`, where, k)
		}
		pct := r["pct"].(float64)
		if pct < 0 || pct > 95 {
			return nil, fmt.Sprintf(`%s.after.rows[%d].pct must be 0-95 (a share of the work weight; 0 is the body alone) or set "bar": true`, where, k)
		}
		if len(clean) > 0 {
			prev, _ := clean[len(clean)-1].(core.Obj)
			if !jsTruthy(prev["wb"]) && math.Round(pct) <= prev["wp"].(float64) {
				return nil, where + ".after.rows must climb: each warm-up heavier than the one before"
			}
		}
		clean = append(clean, core.Obj{"wp": math.Round(pct), "r": reps})
	}
	return clean, ""
}

// programmeWeeks is the weeks of a programme change: each a deload flag, an RPE, and targets that
// name exercises of the plan.
func programmeWeeks(where string, a core.Obj, plan core.Obj) (core.Arr, string) {
	weeksIn := arrOf(a["weeks"])
	if len(weeksIn) == 0 || len(weeksIn) > maxProgrammeWeeks {
		return nil, fmt.Sprintf("%s.after.weeks must list 1-%d weeks", where, maxProgrammeWeeks)
	}
	inPlan := map[string]map[string]bool{}
	anywhere := map[string]bool{}
	for _, r := range core.Records(core.List(plan, "routines")) {
		set := map[string]bool{}
		for _, e := range core.List(r, "ex") {
			if eo, ok := e.(core.Obj); ok {
				if s, ok := eo["id"].(string); ok {
					set[s] = true
					anywhere[s] = true
				}
			}
		}
		inPlan[core.Str(r, "id")] = set
	}
	out := core.Arr{}
	for k, wraw := range weeksIn {
		w := objOf(wraw)
		week := core.Obj{}
		if b, ok := w["deload"].(bool); ok && b {
			week["deload"] = true
		}
		if rpe := get(w, "rpe"); !isNil(rpe) {
			if !isNum(rpe) || rpe.(float64) < 6 || rpe.(float64) > 10 {
				return nil, fmt.Sprintf("%s.after.weeks[%d].rpe must be 6-10", where, k)
			}
			week["rpe"] = halfStep(rpe.(float64))
		}
		targets := arrOf(w["targets"])
		if len(targets) > maxWeekTargets {
			targets = targets[:maxWeekTargets]
		}
		t := core.Obj{}
		for j, xraw := range targets {
			x := objOf(xraw)
			at := fmt.Sprintf("%s.after.weeks[%d].targets[%d]", where, k, j)
			exID, _ := x["exId"].(string)
			if !isStr(get(x, "exId")) || !anywhere[exID] {
				return nil, at + ".exId must be an exercise of the plan"
			}
			rid, ridIsStr := x["routineId"].(string)
			ridIsStr = ridIsStr && isStr(get(x, "routineId"))
			if ridIsStr && !inPlan[rid][exID] {
				return nil, fmt.Sprintf(`%s.routineId must be a routine of the plan that has exercise "%s"`, at, exID)
			}
			var pctVal, rpeVal any
			if isNum(get(x, "pct")) {
				if p := x["pct"].(float64); p >= 30 && p <= 110 {
					pctVal = halfStep(p)
				}
			}
			if isNum(get(x, "rpe")) {
				if p := x["rpe"].(float64); p >= 6 && p <= 10 {
					rpeVal = halfStep(p)
				}
			}
			if pctVal == nil && rpeVal == nil {
				return nil, at + " needs pct (30-110, a share of the best estimated 1RM) or rpe (6-10)"
			}
			entry := core.Obj{}
			if pctVal != nil {
				entry["pct"] = pctVal
			}
			if rpeVal != nil {
				entry["rpe"] = rpeVal
			}
			key := exID
			if ridIsStr {
				key = rid + ":" + exID
			}
			t[key] = entry
		}
		if len(t) > 0 {
			week["t"] = t
		}
		out = append(out, week)
	}
	return out, ""
}

// routineLabel is `routines.get(rid)?.name || rid`.
func routineLabel(routines map[string]core.Obj, rid any) string {
	if s, ok := rid.(string); ok {
		if r := routines[s]; r != nil {
			if n := core.Str(r, "name"); n != "" {
				return n
			}
		}
	}
	return jsText(rid)
}

// findEx is `routine.ex.find(e => e.id === id)`.
func findEx(list core.Arr, id any) core.Obj {
	for _, e := range list {
		if eo, ok := e.(core.Obj); ok && eqVal(eo["id"], id) {
			return eo
		}
	}
	return nil
}

// exHasID is `ex.some(e => e.id === id && e.id !== except)`.
func exHasID(list core.Arr, id any, except string) bool {
	for _, e := range list {
		if eo, ok := e.(core.Obj); ok && eqVal(eo["id"], id) && eo["id"] != except {
			return true
		}
	}
	return false
}

func knownAny(id any, knownEx func(string) bool) bool {
	s, ok := id.(string)
	return ok && knownEx(s)
}

// sameJSON is sameValue: JSON.stringify(a ?? null) === JSON.stringify(b ?? null).
func sameJSON(a, b any) bool {
	return jsonOrNull(a) == jsonOrNull(b)
}

func jsonOrNull(v any) string {
	if v == nil {
		return "null"
	}
	if _, gone := v.(undefT); gone {
		return "null"
	}
	b, err := core.Marshal(v)
	if err != nil {
		return "null"
	}
	return string(b)
}

func anyEquals(list []any, v any) bool {
	for _, x := range list {
		if eqVal(x, v) {
			return true
		}
	}
	return false
}

func allUnique(list core.Arr) bool {
	seen := map[string]bool{}
	for _, v := range list {
		key := fmt.Sprintf("%T\x00%v", v, v)
		if seen[key] {
			return false
		}
		seen[key] = true
	}
	return true
}

func allIn(have []any, list core.Arr) bool {
	for _, v := range list {
		if !anyEquals(have, v) {
			return false
		}
	}
	return true
}

// currentOf is what the plan says right now for whatever a change is about — the `before` the
// client checks for staleness. Mirrors `currentValue` in frontend/src/lib/coach.js: structural
// changes have no single scalar to compare and get null.
func currentOf(ctype string, routine, planned core.Obj, plan core.Obj, target core.Obj) any {
	field := func(o core.Obj, k string) any {
		if o == nil {
			return nil
		}
		if v, ok := o[k]; ok && v != nil {
			return v
		}
		return nil
	}
	switch ctype {
	case "sets", "reps", "repsMin", "repsMax", "sec", "inc":
		return field(planned, ctype)
	case "exercise-prog":
		return field(planned, "prog")
	case "routine-prog":
		return field(routine, "prog")
	case "rename-routine":
		return field(routine, "name")
	case "week":
		w := objOf(plan["week"])
		if v, ok := w[jsNumberKey(get(target, "weekday"))]; ok && v != nil {
			return v
		}
		return nil
	case "warmup":
		return field(planned, "warmup")
	}
	return nil
}

// MaxAnswerChars is MAX_ANSWER_CHARS.
const MaxAnswerChars = 2000

// ValidateAsk validates an answer to a question in the chat: one non-empty string, and nothing to
// apply — an answer that tries to carry plan changes is refused, the way a debrief's is.
func ValidateAsk(data any, payload core.Obj, ctx *Ctx) core.Obj {
	o, ok := asObject(data)
	if !ok {
		return fail([]string{"the answer was not an object"})
	}
	errors := []string{}
	if changes, isArr := o["changes"].(core.Arr); isArr && len(changes) > 0 {
		errors = append(errors, `an answer carries no "changes" — put what you would do in "actions" (swap, target, schedule, routine) and say it in "answer"`)
	}
	if !isStr(get(o, "answer")) {
		errors = append(errors, "answer is required — reply to the question in plain text")
	}
	if len(errors) > 0 {
		return fail(errors)
	}
	answer := clampText(trimJS(o["answer"].(string), false), MaxAnswerChars)
	// coach-146: a plan-shaped action turns the answer into the proposal it is (a created plan or
	// a review), checked by those validators.
	sorted := core.Obj{"ok": true, "kind": "ask", "actions": core.Arr{}}
	if payload != nil {
		sorted = SortActions(o, payload, answer, ctx)
	}
	if !jsTruthy(sorted["ok"]) {
		return sorted
	}
	if kind := core.Str(sorted, "kind"); kind != "ask" {
		return core.Obj{"ok": true, "kind": kind, "proposal": sorted["proposal"]}
	}
	proposal := core.Obj{"answer": answer}
	if actions, ok := sorted["actions"].(core.Arr); ok && len(actions) > 0 {
		proposal["actions"] = actions
	}
	return core.Obj{"ok": true, "proposal": proposal}
}

var debriefLists = []string{"highlights", "watch", "nextTime"}

const maxDebriefItems = 5

// ValidateDebrief validates a debrief — a reading of one session with nothing to apply. Strings and
// short lists only: the closed list of change types does not apply because a debrief cannot carry a
// change at all, and one that tries is refused rather than trimmed.
func ValidateDebrief(data any) core.Obj {
	o, ok := asObject(data)
	if !ok {
		return fail([]string{"the answer was not an object"})
	}
	errors := []string{}
	if jsTruthy(o["nochange"]) {
		errors = append(errors, `a debrief was requested — "nochange" is not an answer here; read the session and say what you saw`)
	}
	if changes, isArr := o["changes"].(core.Arr); isArr && len(changes) > 0 {
		errors = append(errors, `a debrief carries no plan changes — drop "changes" and put advice into "nextTime"`)
	}
	if !isStr(get(o, "summary")) {
		errors = append(errors, "summary is required — two or three sentences on how the session went")
	}
	var score any
	if n, ok := numOf(get(o, "score")); ok {
		score = math.Max(1, math.Min(10, math.Round(n)))
	} else {
		errors = append(errors, "score must be a whole number from 1 to 10")
	}
	lists := core.Obj{}
	for _, k := range debriefLists {
		v := get(o, k)
		if v != undef && v != nil {
			if _, isArr := v.(core.Arr); !isArr {
				errors = append(errors, k+" must be an array of short strings")
				lists[k] = core.Arr{}
				continue
			}
		}
		items := core.Arr{}
		for _, x := range arrOf(v) {
			if isStr(x) {
				items = append(items, clampText(trimJS(x.(string), false), 1000))
				if len(items) == maxDebriefItems {
					break
				}
			}
		}
		lists[k] = items
	}
	anyItem := false
	for _, k := range debriefLists {
		if a, ok := lists[k].(core.Arr); ok && len(a) > 0 {
			anyItem = true
		}
	}
	if !anyItem {
		errors = append(errors, "at least one of highlights, watch or nextTime must have an item")
	}
	if len(errors) > 0 {
		return fail(errors)
	}
	proposal := core.Obj{"summary": clampText(trimJS(o["summary"].(string), false), 2000), "score": score}
	for _, k := range debriefLists {
		proposal[k] = lists[k]
	}
	return core.Obj{"ok": true, "proposal": proposal}
}

// AdaptTypes is ADAPT_TYPES: what the Coach may do to the unfinished part of today's session.
var AdaptTypes = []string{"swap", "sets", "reps", "weight", "add", "skip", "move", "rest"}

// MaxAdaptChanges is MAX_ADAPT_CHANGES.
const MaxAdaptChanges = 6

var adaptOnEntry = []string{"swap", "sets", "reps", "weight", "skip", "move", "rest"}
var adaptTypeList = strings.Join(AdaptTypes, ", ")

func isWarmRow(s any) bool {
	o, ok := s.(core.Obj)
	return ok && core.Bool(o, "warmup")
}

func openWork(en core.Obj) []core.Obj {
	out := []core.Obj{}
	for _, s := range core.List(en, "sets") {
		so, ok := s.(core.Obj)
		if !ok || isWarmRow(so) || jsTruthy(so["done"]) {
			continue
		}
		out = append(out, so)
	}
	return out
}

func doneWork(en core.Obj) []core.Obj {
	out := []core.Obj{}
	for _, s := range core.List(en, "sets") {
		so, ok := s.(core.Obj)
		if !ok || isWarmRow(so) || !jsTruthy(so["done"]) {
			continue
		}
		out = append(out, so)
	}
	return out
}

// ValidateAdapt validates the answer to "Ask the Coach" on an exercise mid-workout against the
// session it was asked about (`today`, the payload's own copy, each entry with its index `i`).
func ValidateAdapt(data any, today core.Obj, ctx *Ctx) core.Obj {
	o, ok := asObject(data)
	if !ok {
		return fail([]string{"the answer was not an object"})
	}
	if jsTruthy(o["nochange"]) {
		return core.Obj{"ok": true, "nochange": true, "reading": clampText(firstTruthy(o["reading"], firstTruthy(o["summary"], "")), 600)}
	}
	entries := core.List(today, "entries")
	if len(entries) == 0 {
		return fail([]string{"there is no workout running to change"})
	}
	list, isList := o["changes"].(core.Arr)
	if !isList {
		return fail([]string{`changes must be an array (or set "nochange": true with a "reading")`})
	}
	if !isStr(get(o, "summary")) {
		return fail([]string{"summary is required: one or two sentences on what you suggest and why"})
	}
	known := map[string]bool{}
	if ctx != nil {
		known = setOf(ctx.CustomIDs)
	}
	knownEx := func(id string) bool { return coachlib.LibraryHas(id) || known[id] }
	inSession := map[string]bool{}
	for _, en := range entries {
		if eo, ok := en.(core.Obj); ok {
			inSession[core.Str(eo, "id")] = true
		}
	}
	errors := []string{}
	changes := core.Arr{}
	touched := map[int]bool{}
	n := len(list)
	if n > MaxAdaptChanges {
		n = MaxAdaptChanges
	}
	for k := 0; k < n; k++ {
		where := fmt.Sprintf("changes[%d]", k)
		ch, isObj := asObject(list[k])
		if !isObj {
			errors = append(errors, where+" is not an object")
			continue
		}
		atype, typeOK := ch["type"].(string)
		if !typeOK || !containsStr(AdaptTypes, atype) {
			errors = append(errors, fmt.Sprintf(`%s.type "%s" is not allowed — use one of: %s`, where, jsText(get(ch, "type")), adaptTypeList))
			continue
		}
		if !isStr(get(ch, "why")) {
			errors = append(errors, where+".why is required — say in plain words why this helps today")
			continue
		}
		out := core.Obj{"id": "a" + atoi(k), "type": atype, "why": clampText(ch["why"], 400)}
		var en core.Obj
		if containsStr(adaptOnEntry, atype) {
			if !isInt(get(ch, "entry"), 0, float64(len(entries)-1)) {
				errors = append(errors, fmt.Sprintf(`%s.entry must be the index "i" of an exercise in today.entries`, where))
				continue
			}
			entryIdx := intOf(ch["entry"])
			en, _ = entries[entryIdx].(core.Obj)
			if en == nil {
				en = core.Obj{}
			}
			if isStr(get(ch, "exId")) && ch["exId"] != en["id"] {
				errors = append(errors, fmt.Sprintf(`%s.exId "%s" is not today.entries[%d] — that one is "%s"`, where, jsText(ch["exId"]), entryIdx, jsText(en["id"])))
				continue
			}
			if len(openWork(en)) == 0 {
				errors = append(errors, fmt.Sprintf(`%s changes today.entries[%d], whose sets are all logged — logged sets are never changed`, where, entryIdx))
				continue
			}
			if touched[entryIdx] {
				errors = append(errors, fmt.Sprintf(`%s is a second change to today.entries[%d] — one change per exercise`, where, entryIdx))
				continue
			}
			touched[entryIdx] = true
			out["entry"] = ch["entry"]
			out["exId"] = en["id"]
			// `swapSlice` carries at most ten custom exercises, so the entry's own name is the
			// same bounded value the person is looking at on the phone.
			if n := libNameOf(core.Str(en, "id"), ctx); n != nil {
				out["name"] = n
			} else if isStr(get(en, "name")) {
				out["name"] = en["name"]
			} else {
				out["name"] = nil
			}
		}
		// Flat fields rather than one `after` of many shapes: a provider that enforces a strict
		// schema (every object closed) can still write each of them (#804).
		repsMode := true
		if en != nil {
			repsMode = false
			for _, s := range core.List(en, "sets") {
				if so, ok := s.(core.Obj); ok && so["r"] != nil {
					repsMode = true
					break
				}
			}
		}
		switch atype {
		case "swap":
			{
				if !isStr(get(ch, "to")) || !knownEx(core.Str(ch, "to")) {
					errors = append(errors, where+".to must be an exercise id from the library provided in the payload")
					continue
				}
				to := ch["to"].(string)
				if to == core.Str(en, "id") {
					errors = append(errors, where+" swaps an exercise for itself")
					continue
				}
				if inSession[to] {
					errors = append(errors, fmt.Sprintf(`%s.to "%s" is already in today's session — pick another`, where, to))
					continue
				}
				if offEquipment(ctx, to) {
					errors = append(errors, offEquipmentMsg(where+".to", to))
					continue
				}
				out["to"] = to
				out["toName"] = libNameOf(to, ctx)
				if isInt(get(ch, "reps"), 1, 100) {
					out["reps"] = ch["reps"]
				}
				if isNum(get(ch, "weight")) {
					if w := ch["weight"].(float64); w >= 0 && w <= maxWeight {
						out["weight"] = ch["weight"]
					}
				}
				inSession[to] = true
			}
		case "sets":
			{
				left := len(openWork(en))
				if !isInt(get(ch, "sets"), 0, 10) {
					errors = append(errors, where+".sets must be how many sets are left to do, 0-10")
					continue
				}
				if intOf(ch["sets"]) == left {
					errors = append(errors, where+".sets is the number of sets already left — that is no change")
					continue
				}
				out["sets"] = ch["sets"]
				out["before"] = float64(left)
			}
		case "reps":
			if !repsMode {
				errors = append(errors, where+" sets reps on an exercise that is not done in reps")
				continue
			}
			if !isInt(get(ch, "reps"), 1, 100) {
				errors = append(errors, where+".reps must be a whole number of reps (1-100)")
				continue
			}
			out["reps"] = ch["reps"]
		case "weight":
			{
				pct := math.NaN()
				if isNum(get(ch, "pct")) {
					pct = math.Round(ch["pct"].(float64))
				}
				if !(pct >= -50 && pct <= 10) || pct == 0 {
					errors = append(errors, where+".pct must change the weight of the open sets by -50 to +10 percent")
					continue
				}
				carries := false
				for _, x := range openWork(en) {
					w, _ := numOf(x["w"])
					if w > 0 {
						carries = true
						break
					}
				}
				if !carries {
					errors = append(errors, where+" changes the weight of sets that carry none")
					continue
				}
				out["pct"] = pct
			}
		case "add":
			{
				if !isStr(get(ch, "to")) || !knownEx(core.Str(ch, "to")) {
					errors = append(errors, where+".to must be an exercise id from the library provided in the payload")
					continue
				}
				to := ch["to"].(string)
				if inSession[to] {
					errors = append(errors, fmt.Sprintf(`%s.to "%s" is already in today's session`, where, to))
					continue
				}
				if offEquipment(ctx, to) {
					errors = append(errors, offEquipmentMsg(where+".to", to))
					continue
				}
				if v := get(ch, "entry"); !isNil(v) && !isInt(v, 0, float64(len(entries)-1)) {
					errors = append(errors, where+".entry, when given, is the index of the exercise the new one follows")
					continue
				}
				out["to"] = to
				out["toName"] = libNameOf(to, ctx)
				out["sets"] = float64(3)
				if isInt(get(ch, "sets"), 1, 6) {
					out["sets"] = ch["sets"]
				}
				if isInt(get(ch, "sec"), 5, 600) {
					out["sec"] = ch["sec"]
				} else {
					out["reps"] = float64(10)
					if isInt(get(ch, "reps"), 1, 50) {
						out["reps"] = ch["reps"]
					}
				}
				if w := weightOf(ch["weight"]); w != nil {
					out["weight"] = w
				}
				// The anchor's id travels with its index, so the app can find it again if the session
				// changes.
				if isInt(get(ch, "entry"), 0, float64(len(entries)-1)) {
					idx := intOf(ch["entry"])
					out["entry"] = ch["entry"]
					if eo, ok := entries[idx].(core.Obj); ok {
						out["exId"] = eo["id"]
					}
				}
				inSession[to] = true
			}
		case "skip":
		case "move":
			place, _ := ch["place"].(string)
			if place != "next" && place != "last" {
				errors = append(errors, where+`.place must be "next" (do it now) or "last" (do it at the end)`)
				continue
			}
			if len(doneWork(en)) > 0 {
				errors = append(errors, where+" moves an exercise that is already under way — only one not started can move")
				continue
			}
			out["place"] = place
		case "rest":
			if !isInt(get(ch, "rest"), 0, 600) {
				errors = append(errors, where+".rest must be the rest in seconds, 0-600")
				continue
			}
			out["rest"] = ch["rest"]
		}
		changes = append(changes, out)
	}
	if len(errors) > 0 {
		return fail(errors)
	}
	if len(changes) == 0 {
		return core.Obj{"ok": true, "nochange": true, "reading": clampText(firstTruthy(o["summary"], firstTruthy(o["reading"], "")), 600)}
	}
	return core.Obj{"ok": true, "proposal": core.Obj{"summary": clampText(o["summary"], 600), "changes": changes}}
}
