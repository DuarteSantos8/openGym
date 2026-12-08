package media

import "app/core"

// ReferencedHashes is every blob a state refers to: customEx[].media.hash and .poster.hash, and
// the same two of every entry of workouts[].media (the photos and videos of a logged workout) and
// of every set's own media list, workouts[].entries[].sets[].media (a form video filmed for that
// set), plus dayPhotos[].m, sounds[].m, exMedia[].m and avatar.m.
//
// Deliberately loose — each field counts on its own as long as it is a well-formed hash, even when
// the rest of the ref would not pass the client's normalizeMediaRef, and a workout's list counts
// past the client's cap of six. This set decides what is KEPT, so erring towards more is the safe
// direction. `active` is not walked: PUT /api/data drops it before the state is stored.
// frontend/src/lib/media-refs.js has to agree with it; api/test/fixtures/media-refs.json pins both
// to the same answers.
func ReferencedHashes(state core.Obj) map[string]bool {
	out := map[string]bool{}
	if state == nil {
		return out
	}
	add := func(r any) {
		o, ok := r.(core.Obj)
		if !ok || o == nil {
			return
		}
		if h, ok := o["hash"].(string); ok && HashRe.MatchString(h) {
			out[h] = true
		}
	}
	ref := func(m core.Obj) { add(m); add(m["poster"]) }

	for _, c := range core.Records(state["customEx"]) {
		if m := core.Sub(c, "media"); m != nil {
			ref(m)
		}
	}
	for _, w := range core.Records(state["workouts"]) {
		if ms := core.List(w, "media"); ms != nil {
			for _, m := range ms {
				if o, ok := m.(core.Obj); ok {
					ref(o)
				}
			}
		}
	}
	// A set's own form video (v1.4.4): every entry of every set's `media` list, by the same rule.
	for _, w := range core.Records(state["workouts"]) {
		for _, e := range core.Records(w["entries"]) {
			for _, st := range core.Records(e["sets"]) {
				for _, m := range core.List(st, "media") {
					if o, ok := m.(core.Obj); ok {
						ref(o)
					}
				}
			}
		}
	}
	// Progress photos filed under a day rather than a workout: dayPhotos[<hash>] = { d, m, _ts },
	// a cleared one only { _ts }.
	if dp := core.Sub(state, "dayPhotos"); dp != nil {
		for _, v := range dp {
			if e, ok := v.(core.Obj); ok {
				if m := core.Sub(e, "m"); m != nil {
					ref(m)
				}
			}
		}
	}
	// Sounds of one's own: sounds[] = { id, name, m, _ts }.
	for _, e := range core.Records(state["sounds"]) {
		if m := core.Sub(e, "m"); m != nil {
			ref(m)
		}
	}
	// Your own photo or video on a built-in exercise: exMedia[<exercise id>] = { m, show, _ts },
	// a removed one only { _ts }.
	if em := core.Sub(state, "exMedia"); em != nil {
		for _, v := range em {
			if e, ok := v.(core.Obj); ok {
				if m := core.Sub(e, "m"); m != nil {
					ref(m)
				}
			}
		}
	}
	// The profile picture: avatar = { m }, a 256 px square.
	if av := core.Sub(state, "avatar"); av != nil {
		if m := core.Sub(av, "m"); m != nil {
			ref(m)
		}
	}
	return out
}
