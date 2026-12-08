package syncstamps

import (
	"sort"

	"app/core"
)

// The Coach's chat, log and Undo snapshots (sync-merge.js mergeCoach): joined with the stored ones
// rather than replaced, for a writer that does not stamp. It keeps `coach` as one value it read
// earlier, so its push dropped every line another device had added since (#779). An Undo's log
// entry names the snapshot it used, which then stays out.
var COACH_CAPS = map[string]int{"chat": 40, "log": 50, "snapshots": 3}

const coachNamespaceMax = 256 * 1024

// SnapshotKey names a Coach Undo snapshot: its id, or when it was taken and for which proposal.
// ok is false for JavaScript's null.
func SnapshotKey(x any) (key string, ok bool) {
	if !isMap(x) {
		return "", false
	}
	m := x.(core.Obj)
	if id, has := m["id"]; has && id != nil {
		return jsStr(id), true
	}
	proposal := ""
	if p := m["proposalId"]; p != nil && !isUndef(p) {
		proposal = jsStr(p)
	}
	return jsStr(numOr0(m["at"])) + "|" + proposal, true
}

func coachKey(f string) func(any) (string, bool) {
	if f == "snapshots" {
		return SnapshotKey
	}
	return func(x any) (string, bool) {
		if !isMap(x) {
			return "", false
		}
		m := x.(core.Obj)
		if id, has := m["id"]; has && id != nil {
			return jsStr(id), true
		}
		return "", false
	}
}

// unionInTime is xs then ys, each key once (first wins), in the order written: by `at`, and an
// entry without one where it stood after its predecessor. Keyless entries stay, from xs only.
func unionInTime(xs, ys any, key func(any) (string, bool)) core.Arr {
	seen := map[string]bool{}
	type entry struct {
		x    any
		at   float64
		from int
		i    int
	}
	out := []entry{}
	i := 0
	for from, l := range []core.Arr{list(xs), list(ys)} {
		at := 0.0
		for _, x := range l {
			if x == nil || isUndef(x) {
				continue
			}
			k, hasKey := key(x)
			if n := num(field(x, "at")); n > 0 {
				at = n
			}
			if !hasKey {
				if from == 0 {
					out = append(out, entry{x, at, from, i})
					i++
				}
				continue
			}
			if seen[k] {
				continue
			}
			seen[k] = true
			out = append(out, entry{x, at, from, i})
			i++
		}
	}
	sort.SliceStable(out, func(a, b int) bool {
		if out[a].at != out[b].at {
			return out[a].at < out[b].at
		}
		if out[a].from != out[b].from {
			return out[a].from < out[b].from
		}
		return out[a].i < out[b].i
	})
	res := make(core.Arr, len(out))
	for idx, e := range out {
		res[idx] = e.x
	}
	return res
}

// MergeCoach is win's Coach namespace with its chat, log and snapshots joined with other's.
func MergeCoach(win, other any) any {
	if !isMap(win) || !isMap(other) {
		return cloneVal(win)
	}
	out := cloneVal(win).(core.Obj)
	wm := win.(core.Obj)
	for _, f := range []string{"chat", "log", "snapshots"} {
		if !isArr(wm[f]) && !isArr(other.(core.Obj)[f]) {
			continue
		}
		out[f] = cloneVal(unionInTime(wm[f], other.(core.Obj)[f], coachKey(f)))
	}
	used := map[string]bool{}
	byProposal := core.Arr{}
	for _, ev := range list(out["log"]) {
		e, ok := ev.(core.Obj)
		if !ok || !strictEq(e["kind"], "revert") {
			continue
		}
		if snap := e["snap"]; snap != nil && !isUndef(snap) {
			used[jsStr(snap)] = true
		} else if p := e["proposalId"]; p != nil && !isUndef(p) {
			byProposal = append(byProposal, e)
		}
	}
	if snaps, ok := out["snapshots"].(core.Arr); ok {
		kept := core.Arr{}
		for _, xv := range snaps {
			if k, ok := SnapshotKey(xv); ok && used[k] {
				continue
			}
			drop := false
			for _, e := range byProposal {
				em := e.(core.Obj)
				if !strictEq(field(xv, "proposalId"), em["proposalId"]) {
					continue
				}
				if numOr0(field(xv, "at")) <= numOr0(em["at"]) {
					drop = true
					break
				}
			}
			if !drop {
				kept = append(kept, xv)
			}
		}
		out["snapshots"] = kept
	}
	for f, max := range COACH_CAPS {
		if arr, ok := out[f].(core.Arr); ok && len(arr) > max {
			out[f] = arr[len(arr)-max:]
		}
	}
	// The namespace's own size guard, the same oldest-first order.
	for guard := 0; guard < 60 && utf16Len(jsJSON(out)) > coachNamespaceMax; guard++ {
		if arr := list(out["chat"]); len(arr) > 8 {
			out["chat"] = arr[1:]
		} else if arr := list(out["snapshots"]); len(arr) > 1 {
			out["snapshots"] = arr[1:]
		} else if arr := list(out["log"]); len(arr) > 1 {
			out["log"] = arr[1:]
		} else {
			break
		}
	}
	return out
}
