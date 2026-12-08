// The fingerprint stored beside a proposal (FR-32): the client compares it, so the Go copy must
// hash exactly what api/coach/core/plan-hash.js hashes. The expected values were printed by node:
//
//	node --input-type=module -e "import {hashPlan} from './api/coach/core/plan-hash.js'; ..."
//
// over the same fixtures below, and are pinned here because a hash that drifts means every
// pending proposal becomes stale.
package coachkit

import (
	"testing"

	"app/core"
)

const planA = `{"routines":[{"id":"r1","name":"Upper","prog":"linear","ex":[
  {"id":"0025","mode":"reps","sets":4,"reps":6,"prog":"linear","inc":2.5},
  {"id":"0194","sets":3,"reps":12,"bodyweight":true,"side":true,"sg":"a","repsMax":15}
]}],"week":{"1":"r1","3":["r2","r3"]}}`

const planB = `{"routines":[{"id":"r1","name":"Pernas 🦵","prog":"double","ex":[
  {"id":"0043","sets":4,"reps":8,"weight":62.5,"repsMin":8,"repsMax":12,"speed":1.5,"min":30,"sec":45}
]}],"week":{}}`

func TestTheHashMatchesTheJavaScript(t *testing.T) {
	eq(t, HashPlan(obj(t, planA)), "c6bbe0414a958791", "a plan with a combined day and a bodyweight lift")
	eq(t, HashPlan(obj(t, planB)), "0f4c57df08258e36", "non-ASCII name, every field set")
	eq(t, HashPlan(obj(t, `{}`)), "76c7079ae0cff7e9", "an empty plan")
	eq(t, HashPlan(nil), "76c7079ae0cff7e9", "no plan at all hashes as the empty one")
}

func TestTheHashMovesWhenThePlanMoves(t *testing.T) {
	base := obj(t, planA)
	eq(t, HashPlan(base), HashPlan(obj(t, planA)), "the same plan, the same hash")
	for _, field := range []string{"repsMax", "bodyweight", "side"} {
		moved := obj(t, planA)
		ex := moved["routines"].(core.Arr)[0].(core.Obj)["ex"].(core.Arr)[1].(core.Obj)
		delete(ex, field)
		truth(t, HashPlan(moved) != HashPlan(base), "raising "+field+" must move the fingerprint")
	}
	week := obj(t, planA)
	week["week"].(core.Obj)["1"] = "r2"
	truth(t, HashPlan(week) != HashPlan(base), "a day that trains another routine")
}
