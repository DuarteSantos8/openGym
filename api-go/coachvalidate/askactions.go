package coachvalidate

// What the Coach may do from the chat (coach-146), ported from api/coach/core/ask-actions.js.
//
// An answer to a question may carry `actions`. None of them writes anything: each becomes a preview
// the person confirms in the app, and the plan-shaped ones go through the very validators a created
// plan or a review goes through, so the chat cannot reach further than those can.
//
//	routine   a new routine (name, items)                 ┐ together: a created plan (kind 'create'),
//	schedule  a weekday for a routine of this answer      ┘ the plan card, "add to my week" switch
//	swap      exercise exId in routine routineId → to     ┐ a review change-set (kind 'review'),
//	target    sets / reps / sec of exId in routineId      │ the review card, undo
//	schedule  a weekday for an existing routine (or rest) ┘
//	workout   a one-off session (name, items), started on a tap
//	start     start routine routineId now
//	note      remember a line in the Coach profile's notes
//	exercise  a custom exercise (name, bp, mode)
//	show      an exercise card from the catalogue (exId)
//	import    a routine from the library the payload listed (libraryId)
//
// One kind per answer: new routines win, then plan edits, then the rest, so the screen is always
// one coherent thing to say yes or no to.

import (
	"fmt"
	"strings"

	"app/coachlib"
	"app/core"
)

// ActionTypes is ACTION_TYPES.
var ActionTypes = []string{"routine", "schedule", "swap", "target", "workout", "start", "note", "exercise", "show", "import"}

// MaxActions is MAX_ACTIONS.
const MaxActions = 8

// MaxRoutineActions is MAX_ROUTINE_ACTIONS.
const MaxRoutineActions = 4

// MaxItems is MAX_ITEMS.
const MaxItems = 14

// NoteActionMax is NOTE_ACTION_MAX.
const NoteActionMax = 300

var actionTypeList = strings.Join(ActionTypes, ", ")

var bodyParts = []string{"waist", "back", "chest", "upper legs", "upper arms", "full body", "cardio", "shoulders", "lower arms", "lower legs", "neck"}

// libID is libId: "0024" sent back as 24 or "24", as the validate.js asLibraryId reads it.
func libID(v any) any {
	if isWholeNumber(v) && v.(float64) >= 0 {
		v = core.JSNumber(v.(float64))
	}
	if s, ok := v.(string); ok && numericID.MatchString(s) && !coachlib.LibraryHas(s) && len(s) < 4 {
		return strings.Repeat("0", 4-len(s)) + s
	}
	return v
}

// itemsOf is the items of a routine or a one-off workout, as a created plan's `ex`. Errors name the
// item. A nil result means an error was recorded.
func itemsOf(a core.Obj, where string, ctx *Ctx, errors *[]string) core.Arr {
	known := map[string]bool{}
	if ctx != nil {
		known = setOf(ctx.CustomIDs)
	}
	list := arrOf(a["items"])
	if len(list) > MaxItems {
		list = list[:MaxItems]
	}
	if len(list) == 0 {
		*errors = append(*errors, where+".items must list the exercises, each with an id from the library")
		return nil
	}
	out := core.Arr{}
	for i, raw := range list {
		it := objOf(raw)
		idv := get(it, "id")
		var id any
		if s, ok := idv.(string); ok && known[s] {
			id = s
		} else {
			id = libID(idv)
		}
		if !libHasAny(id) && !knownAny(id, func(s string) bool { return known[s] }) {
			*errors = append(*errors, fmt.Sprintf(`%s.items[%d].id %s is not in the exercise library — copy an id exactly as the library lists it`, where, i, jsJSON(idv)))
			return nil
		}
		if libHasAny(id) {
			s := id.(string)
			if !(ctx != nil && ctx.Offered != nil && ctx.Offered[s]) {
				equipBad := ctx != nil && len(ctx.Equipment) > 0 && !coachlib.EquipmentAllows(ctx.Equipment, s)
				dumbbellBad := ctx != nil && ctx.NoDumbbells && coachlib.IsDumbbellLift(s)
				machineBad := ctx != nil && !coachlib.MachineAllows(ctx.Machines, s)
				if equipBad || dumbbellBad || machineBad {
					*errors = append(*errors, fmt.Sprintf(`%s.items[%d].id "%s" needs equipment the user does not have — use an exercise from the library provided`, where, i, s))
					return nil
				}
			}
		}
		for _, pv := range out {
			prev := pv.(core.Obj)
			if eqVal(prev["id"], id) {
				*errors = append(*errors, fmt.Sprintf(`%s.items[%d].id "%s" is listed twice — list each exercise once`, where, i, jsText(id)))
				return nil
			}
		}
		item := core.Obj{"id": id, "sets": float64(3)}
		if isInt(get(it, "sets"), 1, 10) {
			item["sets"] = it["sets"]
		}
		if isInt(get(it, "sec"), 5, 3600) {
			item["mode"] = "time"
			item["sec"] = it["sec"]
		} else {
			item["mode"] = "reps"
			item["reps"] = float64(10)
			if isInt(get(it, "reps"), 1, 100) {
				item["reps"] = it["reps"]
			}
		}
		if w := weightOf(it["weight"]); w != nil {
			item["weight"] = w
		}
		out = append(out, item)
	}
	return out
}

// andType is `a && a.type`: what the action-type error message names.
func andType(v any) any {
	if !jsTruthy(v) {
		return v
	}
	if o, ok := v.(core.Obj); ok {
		return get(o, "type")
	}
	return undef
}

// SortActions sorts an answer's actions into one proposal. Returns
//
//	{ok:true, kind:'create', proposal:{bundle, summary}}
//	{ok:true, kind:'review', proposal:{summary, changes, …}}
//	{ok:true, kind:'ask', actions:[…]}                          (the card actions, maybe none)
//	{ok:false, errors}
//
// `payload` is the ask payload (its plan, library and routine library); `answer` the reply text.
func SortActions(data core.Obj, payload core.Obj, answer string, ctx *Ctx) core.Obj {
	raw := arrOf(data["actions"])
	if len(raw) == 0 {
		return core.Obj{"ok": true, "kind": "ask", "actions": core.Arr{}}
	}
	errors := []string{}
	type action struct {
		o core.Obj
		i int
	}
	acts := []action{}
	n := len(raw)
	if n > MaxActions {
		n = MaxActions
	}
	for i := 0; i < n; i++ {
		ao, ok := raw[i].(core.Obj)
		if !ok || !containsStr(ActionTypes, core.Str(ao, "type")) {
			errors = append(errors, fmt.Sprintf("actions[%d].type %s is not one of: %s", i, jsJSON(andType(raw[i])), actionTypeList))
			continue
		}
		acts = append(acts, action{ao, i})
	}
	if len(errors) > 0 {
		return fail(errors)
	}
	plan := objOf(payload["plan"])
	routineIDs := map[string]bool{}
	for _, r := range core.Records(core.List(plan, "routines")) {
		if id, ok := r["id"].(string); ok {
			routineIDs[id] = true
		}
	}

	/* ---- new routines: a created plan ---- */
	made := []action{}
	for _, a := range acts {
		if core.Str(a.o, "type") == "routine" {
			made = append(made, a)
		}
	}
	if len(made) > 0 {
		if len(made) > MaxRoutineActions {
			return fail([]string{fmt.Sprintf("at most %d routine actions in one answer", MaxRoutineActions)})
		}
		routines := core.Arr{}
		for k, a := range made {
			where := "actions[" + atoi(a.i) + "]"
			if !isStr(get(a.o, "name")) {
				errors = append(errors, where+".name is required for a routine")
				continue
			}
			ex := itemsOf(a.o, where, ctx, &errors)
			if ex != nil {
				r := core.Obj{"id": "r" + atoi(k), "name": cut(a.o["name"], 40), "emoji": "figureStrength"}
				if isStr(get(a.o, "why")) {
					r["why"] = cut(a.o["why"], 600)
				}
				r["ex"] = ex
				routines = append(routines, r)
			}
		}
		byName := map[string]string{}
		for _, rv := range routines {
			if r, ok := rv.(core.Obj); ok {
				byName[strings.ToLower(r["name"].(string))] = r["id"].(string)
			}
		}
		week := core.Obj{}
		for _, a := range acts {
			if core.Str(a.o, "type") != "schedule" {
				continue
			}
			where := "actions[" + atoi(a.i) + "]"
			rid := ""
			hasRid := false
			if isStr(get(a.o, "name")) {
				rid, hasRid = byName[strings.ToLower(cut(a.o["name"], 40))]
			}
			if !isInt(get(a.o, "day"), 0, 6) {
				errors = append(errors, where+".day must be a weekday number 0-6 (0 is Sunday)")
			} else if !hasRid {
				errors = append(errors, where+" schedules "+jsJSON(get(a.o, "name"))+", which is not the name of a routine action in this answer")
			} else {
				week[jsNumberKey(get(a.o, "day"))] = rid
			}
		}
		if len(errors) > 0 {
			return fail(errors)
		}
		var name any
		if len(routines) == 1 {
			name = routines[0].(core.Obj)["name"]
		} else {
			name = cut(firstTruthy(data["planName"], "Coach routines"), 40)
		}
		v := ValidatePlan(core.Obj{"name": name, "summary": answer, "week": week, "routines": routines}, ctx)
		if !jsTruthy(v["ok"]) {
			return v
		}
		bundle := core.Sub(v, "bundle")
		return core.Obj{"ok": true, "kind": "create", "proposal": core.Obj{"bundle": bundle, "summary": bundle["summary"]}}
	}

	/* ---- edits to routines they have: a review change-set ---- */
	edits := []action{}
	for _, a := range acts {
		t := core.Str(a.o, "type")
		if t == "swap" || t == "target" || t == "schedule" {
			edits = append(edits, a)
		}
	}
	if len(edits) > 0 {
		changes := core.Arr{}
		for _, a := range edits {
			why := any(answer)
			if isStr(get(a.o, "why")) {
				why = a.o["why"]
			}
			target := core.Obj{"routineId": get(a.o, "routineId"), "exId": libID(get(a.o, "exId"))}
			switch core.Str(a.o, "type") {
			case "swap":
				changes = append(changes, core.Obj{"id": "a" + atoi(a.i), "type": "swap-exercise", "target": target, "after": core.Obj{"id": libID(get(a.o, "to"))}, "why": why})
			case "target":
				any := false
				if isInt(get(a.o, "sets"), 1, 10) {
					changes = append(changes, core.Obj{"id": "a" + atoi(a.i) + "s", "type": "sets", "target": target, "after": a.o["sets"], "why": why})
					any = true
				}
				if isInt(get(a.o, "reps"), 1, 100) {
					changes = append(changes, core.Obj{"id": "a" + atoi(a.i) + "r", "type": "reps", "target": target, "after": a.o["reps"], "why": why})
					any = true
				}
				if isInt(get(a.o, "sec"), 5, 3600) {
					changes = append(changes, core.Obj{"id": "a" + atoi(a.i) + "t", "type": "sec", "target": target, "after": a.o["sec"], "why": why})
					any = true
				}
				if !any {
					errors = append(errors, fmt.Sprintf("actions[%d] (target) needs sets, reps or sec", a.i))
				}
			default: // schedule
				if !isInt(get(a.o, "day"), 0, 6) {
					errors = append(errors, fmt.Sprintf("actions[%d].day must be a weekday number 0-6 (0 is Sunday)", a.i))
					continue
				}
				ridV := get(a.o, "routineId")
				rest := eqVal(ridV, "rest") || isNil(ridV)
				if !rest {
					if s, ok := ridV.(string); !ok || !routineIDs[s] {
						errors = append(errors, fmt.Sprintf(`actions[%d].routineId "%s" is not one of their routines (or "rest")`, a.i, jsText(ridV)))
						continue
					}
				}
				var after any = "rest"
				if !rest {
					after = a.o["routineId"]
				}
				changes = append(changes, core.Obj{"id": "a" + atoi(a.i), "type": "week", "target": core.Obj{"weekday": a.o["day"]}, "after": after, "why": why})
			}
		}
		if len(errors) > 0 {
			return fail(errors)
		}
		v := ValidateReview(core.Obj{"summary": answer, "changes": changes}, plan, ctx)
		if !jsTruthy(v["ok"]) {
			return v
		}
		// Everything asked for is already so: the answer stands on its own.
		if jsTruthy(v["nochange"]) {
			return core.Obj{"ok": true, "kind": "ask", "actions": core.Arr{}}
		}
		return core.Obj{"ok": true, "kind": "review", "proposal": v["proposal"]}
	}

	/* ---- the cards ---- */
	libraryIDs := map[string]bool{}
	for _, e := range core.Records(core.List(payload, "routineLibrary")) {
		if id, ok := e["id"].(string); ok {
			libraryIDs[id] = true
		}
	}
	out := core.Arr{}
	for _, a := range acts {
		where := "actions[" + atoi(a.i) + "]"
		switch core.Str(a.o, "type") {
		case "workout":
			items := itemsOf(a.o, where, ctx, &errors)
			if items != nil {
				name := any("Coach session")
				if isStr(get(a.o, "name")) {
					name = cut(a.o["name"], 40)
				}
				out = append(out, core.Obj{"type": "workout", "name": name, "items": items})
			}
		case "start":
			rid := get(a.o, "routineId")
			if s, ok := rid.(string); !ok || !routineIDs[s] {
				errors = append(errors, fmt.Sprintf(`%s.routineId "%s" is not one of their routines`, where, jsText(rid)))
			} else {
				out = append(out, core.Obj{"type": "start", "routineId": rid})
			}
		case "note":
			if !isStr(get(a.o, "text")) {
				errors = append(errors, where+".text is required for a note")
			} else {
				out = append(out, core.Obj{"type": "note", "text": cut(a.o["text"], NoteActionMax)})
			}
		case "exercise":
			if !isStr(get(a.o, "name")) {
				errors = append(errors, where+".name is required for a custom exercise")
				break
			}
			bp := "full body"
			if s, ok := a.o["bp"].(string); ok && containsStr(bodyParts, s) {
				bp = s
			}
			mode := "reps"
			if core.Str(a.o, "mode") == "time" {
				mode = "time"
			}
			out = append(out, core.Obj{"type": "exercise", "name": cut(a.o["name"], 60), "bp": bp, "mode": mode})
		case "show":
			id := libID(get(a.o, "exId"))
			idStr, isString := id.(string)
			if !isString || !coachlib.LibraryHas(idStr) {
				errors = append(errors, fmt.Sprintf(`%s.exId %s is not in the exercise library`, where, jsJSON(get(a.o, "exId"))))
				continue
			}
			shown := false
			for _, x := range out {
				if xo, ok := x.(core.Obj); ok && core.Str(xo, "type") == "show" && core.Str(xo, "exId") == idStr {
					shown = true
					break
				}
			}
			if !shown {
				out = append(out, core.Obj{"type": "show", "exId": idStr, "name": coachlib.LibByID[idStr].N})
			}
		case "import":
			libIDv := get(a.o, "libraryId")
			if s, ok := libIDv.(string); !ok || !libraryIDs[s] {
				errors = append(errors, fmt.Sprintf(`%s.libraryId %s is not one of the routineLibrary entries in the payload`, where, jsJSON(libIDv)))
			} else {
				title := ""
				for _, e := range core.Records(core.List(payload, "routineLibrary")) {
					if core.Str(e, "id") == s {
						title = core.Str(e, "title")
						break
					}
				}
				out = append(out, core.Obj{"type": "import", "libraryId": s, "title": title})
			}
		}
	}
	if len(errors) > 0 {
		return fail(errors)
	}
	if len(out) > 6 {
		out = out[:6]
	}
	return core.Obj{"ok": true, "kind": "ask", "actions": out}
}
