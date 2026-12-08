package syncstamps

import (
	"math"
	"strings"

	"app/core"
)

// Options are stampPut's arguments: overRead is true when the writer sent the revision it read
// and it is the current one, stamped is true for a writer that stamps its own changes (the app),
// now is the server's clock (zero means core.NowMs), and Report, when set, receives whether the
// stored document differs from what a writer that does not stamp sent, beyond stamps.
type Options struct {
	OverRead bool
	Stamped  bool
	Now      float64
	Report   *Report
}

// Report is stampPut's `report`: Changed says a field the writer did not know or a newer value
// was put back, so server.js makes sure it reads the result.
type Report struct {
	Changed bool
}

// StampPut is PUT /api/data's stamping (see the package comment). cur is the stored document (or
// nil), next the one being written (mutated in place, and returned).
func StampPut(cur, next core.Obj, o Options) (core.Obj, error) {
	if next == nil {
		return next, nil
	}
	if TooDeep(cur) || TooDeep(next) {
		return next, ErrTooDeep
	}
	now := o.Now
	if now == 0 {
		now = core.NowMs()
	}
	t := math.Max(numOr0(now), math.Max(HighestStamp(cur)+1, HighestStamp(next)+1))
	reset := numOr0(next["resetAt"]) > numOr0(field(cur, "resetAt"))
	var sent any
	if ed, ok := next["edited"].(core.Obj); ok {
		cp := core.Obj{}
		for k, v := range ed {
			cp[k] = v
		}
		sent = cp
	}
	// The note of what the server stamped for an older app outlives the writes in between, for as
	// long as each stamp is still the stored one: the older app's merge after the 409 such a write
	// causes keeps its own record of edits, so its next push still matches the fingerprint.
	var prevOwn core.Obj
	if m, ok := cur["_unstamped"].(core.Obj); ok {
		prevOwn = m
	}
	delete(next, "_unstamped")
	delete(next, "_prior")
	if cur != nil && !reset {
		if d := MergeDeletions(cur["deleted"], next["deleted"]); d != nil {
			next["deleted"] = d
		} else {
			delete(next, "deleted")
		}
		e := MergeEdits(cur["edited"], next["edited"])
		// The write ids are the server's bookkeeping, never a setting.
		if e != nil {
			delete(e, "_wid")
			delete(e, "_wids")
		}
		if e != nil && len(e) > 0 {
			next["edited"] = e
		} else {
			delete(next, "edited")
		}
		haveBefore, before := false, ""
		if !o.Stamped && o.Report != nil {
			haveBefore, before = true, content(next)
		}
		if !o.Stamped {
			KeepUnknown(cur, next)
		}
		if !o.Stamped && o.OverRead {
			fp := fingerprint(sent)
			var own core.Obj
			if u, ok := cur["_unstamped"].(core.Obj); ok && strictEq(u["fp"], fp) {
				own = u
			}
			stampUnstamped(cur, next, sent, t, own)
			if rec := ownRecord(next, t, own, fp); rec != nil {
				next["_unstamped"] = rec
			}
		} else if prevOwn != nil && !reset {
			if rec := ownRecord(next, math.NaN(), prevOwn, field(prevOwn, "fp")); rec != nil {
				next["_unstamped"] = rec
			}
		}
		if !o.Stamped && isMap(next["coach"]) && isMap(cur["coach"]) {
			next["coach"] = MergeCoach(next["coach"], cur["coach"])
		}
		if isMap(next["challenges"]) && isMap(cur["challenges"]) {
			if r, ok := MergeChallenges(next["challenges"], cur["challenges"]).(core.Obj); ok {
				next["challenges"] = r
			} else {
				delete(next, "challenges")
			}
		}
		if haveBefore && content(next) != before {
			o.Report.Changed = true
		}
	}
	keepHeld(next, t)
	if cur != nil && !reset {
		notePrior(cur, next)
	}
	return next, nil
}

// keepHeld keeps an entry the document holds while a removal on record says it was deleted after
// its last edit, and marks it as added back.
func keepHeld(next core.Obj, now float64) {
	del, ok := next["deleted"].(core.Obj)
	if !ok {
		return
	}
	for f, key := range DEL_LISTS {
		m, ok := del[f].(core.Obj)
		if !ok {
			continue
		}
		time, timed := delTime[f]
		for _, x := range list(next[f]) {
			if x == nil || isUndef(x) {
				continue
			}
			k := jsStr(key(x))
			at := numOr0(m[k])
			if at > 0 {
				mt := 0.0
				if timed {
					mt = time(x)
				}
				if at >= mt {
					m[k] = -math.Max(now, at+1)
				}
			}
		}
	}
}

// PRIOR_KEEP is how many earlier values of a field notePrior remembers.
const PRIOR_KEEP = 6

// PRIOR_MAX bounds the whole `_prior` record.
const PRIOR_MAX = 5000

// notePrior writes `next._prior`: the stored one, with every field this write changes noted, for
// every writer. It is what lets stampUnstamped tell its own new choice from its old copy coming
// back; it is never sent to a client.
func notePrior(cur, next core.Obj) {
	var pr core.Obj
	if m, ok := cur["_prior"].(core.Obj); ok {
		pr = core.Clone(m)
	} else {
		pr = core.Obj{}
	}
	curPrior := asMap(cur["_prior"])
	note := func(key string, b, a any) {
		if sameJSON(b, a) {
			return
		}
		h := valueHash(b)
		delete(pr, key) // re-added last: the most recently changed go last
		hist := core.Arr{}
		for _, x := range list(curPrior[key]) {
			if s, ok := x.(string); ok && s == h {
				continue
			}
			hist = append(hist, x)
		}
		hist = append(hist, h)
		if len(hist) > PRIOR_KEEP {
			hist = hist[len(hist)-PRIOR_KEEP:]
		}
		pr[key] = hist
	}
	for _, k := range unionKeys(cur, next) {
		if ownMerge[k] {
			continue
		}
		if perKey[k] {
			pm, nm := asMap(cur[k]), asMap(next[k])
			for _, s := range unionKeys(pm, nm) {
				note(k+"."+s, field(pm, s), field(nm, s))
			}
		} else if _, inNext := next[k]; inNext {
			note(k, field(cur, k), next[k])
		}
	}
	live := map[string]bool{}
	for _, f := range entryLists {
		before := map[string]core.Obj{}
		for _, x := range list(cur[f]) {
			if m, ok := x.(core.Obj); ok {
				if id := m["id"]; id != nil {
					before[idKey(id)] = m
				}
			}
		}
		for _, xv := range list(next[f]) {
			x, ok := xv.(core.Obj)
			if !ok {
				continue
			}
			id, has := x["id"]
			if !has || id == nil {
				continue
			}
			live[f+"|"+jsStr(id)] = true
			o, ok := before[idKey(id)]
			if !ok || sameEntry(o, x) {
				continue
			}
			for _, k := range unionKeys(o, x) {
				if entryMeta[k] {
					continue
				}
				note(f+"|"+jsStr(id)+"|"+k, field(o, k), field(x, k))
			}
		}
	}
	// An entry that is gone takes its history with it; the oldest changed fields go past PRIOR_MAX.
	for key := range pr {
		isEntry := false
		for _, f := range entryLists {
			if strings.HasPrefix(key, f+"|") {
				isEntry = true
				break
			}
		}
		if !isEntry {
			continue
		}
		if !live[key[:strings.LastIndex(key, "|")]] {
			delete(pr, key)
		}
	}
	// shortcut: the JS keeps its keys in insertion order and drops the oldest changed fields; a Go
	// map has none, so past PRIOR_MAX the dropped ones are arbitrary, until _prior holds its keys
	// in a kept order.
	if over := len(pr) - PRIOR_MAX; over > 0 {
		for k := range pr {
			delete(pr, k)
			over--
			if over == 0 {
				break
			}
		}
	}
	if len(pr) > 0 {
		next["_prior"] = pr
	} else {
		delete(next, "_prior")
	}
}

// stampUnstamped is step 2: what a writer that does not stamp changed against the copy it read,
// stamped at now.
func stampUnstamped(cur, next core.Obj, sent any, now float64, own any) {
	pr := asMap(cur["_prior"])
	// Whether v is a value the field held before; a field with no history: yes.
	wasBefore := func(key string, v any) bool {
		arr, ok := pr[key].(core.Arr)
		if !ok {
			return true
		}
		h := valueHash(v)
		for _, x := range arr {
			if s, ok := x.(string); ok && s == h {
				return true
			}
		}
		return false
	}
	// Removals: every entry the stored copy had and this one lacks, unless already on record.
	del, ok := next["deleted"].(core.Obj)
	if !ok {
		del = core.Obj{}
	}
	for f, key := range DEL_LISTS {
		time, timed := delTime[f]
		have := map[string]bool{}
		for _, x := range list(next[f]) {
			if x == nil || isUndef(x) {
				continue
			}
			have[jsStr(key(x))] = true
		}
		for _, x := range list(cur[f]) {
			if x == nil || isUndef(x) {
				continue
			}
			k := jsStr(key(x))
			if have[k] {
				continue
			}
			m, ok := del[f].(core.Obj)
			if !ok {
				m = core.Obj{}
				del[f] = m
			}
			mt := 0.0
			if timed {
				mt = time(x)
			}
			if !(numOr0(m[k]) > 0 && numOr0(m[k]) >= mt) {
				m[k] = math.Max(now, mt+1)
			}
		}
		if m, ok := del[f].(core.Obj); ok {
			capStamps(m)
		}
	}
	if len(del) > 0 {
		next["deleted"] = del
	}
	// Settings and plan days changed, whose stamp the writer did not move past the stored one.
	// Unless the stored value was changed, by its own stamp, after the copy this writer worked on:
	// the stamps it sends back are the ones it last read, so a later stored stamp means it never
	// saw that change. Then what it sends is put back only if the field held that value before.
	ed, ok := next["edited"].(core.Obj)
	if !ok {
		ed = core.Obj{}
	}
	mine := asMap(sent)
	theirs := asMap(cur["edited"])
	moved := func(k string) bool { return numOr0(mine[k]) > numOr0(theirs[k]) }
	// A stamp the server gave this same writer's previous push is its own change, not one it missed.
	stale := func(k string) bool {
		return isMap(sent) && numOr0(theirs[k]) > numOr0(mine[k]) && !ownStamp(field(own, "ed"), k, theirs[k])
	}
	for _, k := range unionKeys(cur, next) {
		if ownMerge[k] {
			continue
		}
		p, n := field(cur, k), field(next, k)
		if perKey[k] {
			pm, nm := asMap(p), asMap(n)
			for _, s := range unionKeys(pm, nm) {
				sk := k + "." + s
				_, inPm := pm[s]
				_, inNm := nm[s]
				if inPm == inNm && sameJSON(field(pm, s), field(nm, s)) {
					continue
				}
				if stale(sk) && wasBefore(sk, field(nm, s)) {
					into, ok := next[k].(core.Obj)
					if !ok {
						into = core.Obj{}
						next[k] = into
					}
					if inPm {
						into[s] = cloneVal(pm[s])
					} else {
						delete(into, s)
					}
				} else if !moved(sk) {
					ed[sk] = now
				}
			}
		} else if !isUndef(n) && !sameJSON(p, n) { // absent: a field the writer does not know
			if stale(k) && wasBefore(k, n) {
				if _, inCur := cur[k]; inCur {
					next[k] = cloneVal(p)
				} else {
					delete(next, k)
				}
			} else if !moved(k) {
				ed[k] = now
			}
		}
	}
	// The order of the routines, the same way: a reorder is stamped, an older copy's order of
	// routines another device reordered since is put back as stored.
	if isArr(next["routines"]) && OrderMoved(cur["routines"], next["routines"]) {
		if stale(ORDER_KEY) {
			next["routines"] = inOrderOf(cur["routines"], next["routines"])
		} else if !moved(ORDER_KEY) {
			ed[ORDER_KEY] = now
		}
	}
	if len(ed) > 0 {
		next["edited"] = ed
	}
	// Entries edited without stamps of their own: the same rule per field. One the stored entry
	// changed (`_f`) after the version this writer worked on keeps the stored value.
	for _, f := range entryLists {
		before := map[string]core.Obj{}
		for _, x := range list(cur[f]) {
			if m, ok := x.(core.Obj); ok {
				if id := m["id"]; id != nil {
					before[idKey(id)] = m
				}
			}
		}
		for _, xv := range list(next[f]) {
			x, ok := xv.(core.Obj)
			if !ok {
				continue
			}
			id, has := x["id"]
			if !has || id == nil {
				continue
			}
			old, found := before[idKey(id)]
			if !found {
				if f != "workouts" {
					if v, ok := x["_ts"]; !ok || v == nil {
						x["_ts"] = now
					}
				}
				continue
			}
			if sameEntry(old, x) {
				continue
			}
			if isMap(sent) || isMap(x["_f"]) {
				base, of := asMap(x["_f"]), asMap(old["_f"])
				for _, k := range unionKeys(old, x) {
					if entryMeta[k] || !(numOr0(of[k]) > numOr0(base[k])) {
						continue
					}
					if ownStamp(field(field(own, "f"), f+"|"+jsStr(id)), k, of[k]) {
						continue
					}
					_, inOld := old[k]
					_, inX := x[k]
					if inOld == inX && sameJSON(old[k], x[k]) {
						continue
					}
					if !wasBefore(f+"|"+jsStr(id)+"|"+k, field(x, k)) {
						continue
					}
					if inOld {
						x[k] = cloneVal(old[k])
					} else {
						delete(x, k)
					}
				}
				fx := core.Obj{}
				for k, v := range base {
					fx[k] = v
				}
				for k, v := range of {
					if !(numOr0(fx[k]) >= numOr0(v)) {
						fx[k] = v
					}
				}
				if len(fx) > 0 {
					x["_f"] = fx
				} else {
					delete(x, "_f")
				}
				if sameEntry(old, x) {
					x["_ts"] = math.Max(numOr0(x["_ts"]), numOr0(old["_ts"]))
					continue
				}
			}
			StampEntry(old, x, now)
		}
	}
}

// content is what a document says, without its stamps and the server's bookkeeping.
var bookkeeping = map[string]bool{"_ts": true, "_f": true, "_u": true, "_rev": true, "_wid": true, "_wids": true, "_unstamped": true, "_prior": true, "edited": true, "deleted": true, "undone": true}

func content(S core.Obj) string {
	return jsJSON(withoutBookkeeping(S))
}

func withoutBookkeeping(v any) any {
	switch x := v.(type) {
	case core.Obj:
		out := core.Obj{}
		for k, e := range x {
			if bookkeeping[k] {
				continue
			}
			out[k] = withoutBookkeeping(e)
		}
		return out
	case core.Arr:
		out := make(core.Arr, len(x))
		for i, e := range x {
			out[i] = withoutBookkeeping(e)
		}
		return out
	}
	return v
}
