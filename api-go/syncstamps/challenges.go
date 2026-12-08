package syncstamps

import (
	"math"
	"regexp"
	"sort"

	"app/core"
)

// The monthly challenges (frontend/src/lib/challenges.js mergeChallenges, hand-copied): per month,
// the picks made first and every challenge either copy completed of them, the last 24 months,
// capped lists. A badge earned on one device is never lost to a push of a copy from before it,
// whoever writes (a reset aside, which starts the profile over).
var (
	chID    = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)
	chMonth = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)
)

// CHALLENGE_MONTHS is how many months of challenges are kept.
var CHALLENGE_MONTHS = 24

const challengePicks = 3

// finite is Number.isFinite.
func finite(f float64) bool { return !math.IsNaN(f) && !math.IsInf(f, 0) }

func cleanChallengePick(p any) core.Obj {
	m, ok := p.(core.Obj)
	if !ok {
		return nil
	}
	id, ok := m["id"].(string)
	if !ok || !chID.MatchString(id) {
		return nil
	}
	n := num(m["n"])
	if !finite(n) || n <= 0 || n > 1e7 {
		return nil
	}
	if u, ok := m["u"].(string); ok && (u == "kg" || u == "lb") {
		return core.Obj{"id": id, "n": n, "u": u}
	}
	return core.Obj{"id": id, "n": n}
}

func cleanChallengeMonth(v any) core.Obj {
	m, ok := v.(core.Obj)
	if !ok {
		return nil
	}
	picked := core.Arr{}
	for _, p := range list(m["picked"]) {
		c := cleanChallengePick(p)
		if c == nil {
			continue
		}
		dup := false
		for _, x := range picked {
			if strictEq(x.(core.Obj)["id"], c["id"]) {
				dup = true
				break
			}
		}
		if !dup {
			picked = append(picked, c)
		}
		if len(picked) >= challengePicks {
			break
		}
	}
	ids := map[string]bool{}
	for _, p := range picked {
		ids[p.(core.Obj)["id"].(string)] = true
	}
	done := core.Arr{}
	seen := map[string]bool{}
	for _, idv := range list(m["done"]) {
		id, ok := idv.(string)
		if !ok || !chID.MatchString(id) || seen[id] {
			continue
		}
		if len(ids) > 0 && !ids[id] {
			continue
		}
		seen[id] = true
		done = append(done, id)
	}
	if len(done) > challengePicks {
		done = done[:challengePicks]
	}
	sort.SliceStable(done, func(i, j int) bool { return done[i].(string) < done[j].(string) })
	at := num(m["at"])
	if len(picked) == 0 && len(done) == 0 {
		return nil
	}
	if !finite(at) || at <= 0 {
		at = 0
	}
	return core.Obj{"picked": picked, "done": done, "at": at}
}

// CleanChallenges is what a document's `challenges` keeps: the last 24 months, cleaned; null when
// nothing is left.
func CleanChallenges(v any) core.Obj {
	m, ok := v.(core.Obj)
	if !ok {
		return nil
	}
	ks := make([]string, 0, len(m))
	for k := range m {
		if chMonth.MatchString(k) {
			ks = append(ks, k)
		}
	}
	sort.Strings(ks)
	if len(ks) > CHALLENGE_MONTHS {
		ks = ks[len(ks)-CHALLENGE_MONTHS:]
	}
	out := core.Obj{}
	for _, k := range ks {
		if c := cleanChallengeMonth(m[k]); c != nil {
			out[k] = c
		}
	}
	if len(out) > 0 {
		return out
	}
	return nil
}

// MergeChallenges joins the picks made first and the union of the challenges done, per month.
func MergeChallenges(a, b any) any {
	x, y := CleanChallenges(a), CleanChallenges(b)
	if x == nil || y == nil {
		if x != nil {
			return x
		}
		if y != nil {
			return y
		}
		return nil
	}
	out := core.Obj{}
	seen := map[string]bool{}
	for _, k := range append(unionKeys(x), unionKeys(y)...) {
		if seen[k] {
			continue
		}
		seen[k] = true
		p, hasP := x[k]
		q, hasQ := y[k]
		if !hasP || !hasQ {
			if hasP {
				out[k] = p
			} else {
				out[k] = q
			}
			continue
		}
		pm, qm := p.(core.Obj), q.(core.Obj)
		first := pm
		switch {
		case len(list(qm["picked"])) == 0:
			first = pm
		case len(list(pm["picked"])) == 0:
			first = qm
		case atOrInf(pm) < atOrInf(qm):
			first = pm
		case atOrInf(qm) < atOrInf(pm):
			first = qm
		case jsJSON(pm["picked"]) <= jsJSON(qm["picked"]):
			first = pm
		default:
			first = qm
		}
		done := core.Arr{}
		done = append(done, list(pm["done"])...)
		done = append(done, list(qm["done"])...)
		out[k] = core.Obj{"picked": first["picked"], "done": done, "at": first["at"]}
	}
	if r := CleanChallenges(out); r != nil {
		return r
	}
	return nil
}

// atOrInf is `at || Infinity`: a month with no stamp of its own sorts last.
func atOrInf(m core.Obj) float64 {
	if at := numOr0(m["at"]); at != 0 {
		return at
	}
	return math.Inf(1)
}
