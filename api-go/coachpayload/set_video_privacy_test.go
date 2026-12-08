package coachpayload

import (
	"strings"
	"testing"

	"app/core"
)

// A set's own form video is the lifter's alone: nothing of it may reach the Coach. The payload
// reads named fields of each set, never the row as it stands.

const (
	videoHash   = "abababababababababababababababababababababababababababababababab"
	videoPoster = "cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"
)

func video(hash string, local bool) core.Obj {
	v := core.Obj{
		"kind": "video", "hash": hash, "mime": "video/mp4", "size": 4000000.0,
		"width": 720.0, "height": 1280.0, "dur": 9.5, "codec": "avc1", "at": 1.0,
		"poster": core.Obj{"hash": videoPoster, "mime": "image/webp", "size": 9000.0, "width": 270.0, "height": 480.0},
	}
	if local {
		v["local"] = true
	}
	return v
}

func filmed() core.Obj {
	S := sampleState(nil)
	sets := core.List(obj(core.List(obj(core.List(S, "workouts")[0]), "entries")[0]), "sets")
	obj(sets[0])["media"] = core.Arr{video(videoHash, false)}
	obj(sets[2])["media"] = core.Arr{video(strings.Repeat("ef", 32), true)}
	obj(core.List(S, "workouts")[0])["media"] = core.Arr{video(strings.Repeat("12", 32), false)}
	return S
}

func TestTheCoachPayloadCarriesNothingOfASetsFormVideo(t *testing.T) {
	leaks := []string{videoHash, videoPoster, strings.Repeat("ef", 32), strings.Repeat("12", 32), "video/mp4", "avc1", `"media"`, `"local"`}
	for _, kind := range []string{"create", "review", "ask", "debrief"} {
		p := buildOK(t, filmed(), Options{Kind: kind, Note: "How is my squat depth?", WorkoutID: "w1"})
		b, _ := core.Marshal(p)
		for _, leak := range leaks {
			if strings.Contains(string(b), leak) {
				t.Fatalf("%s payload leaks %s", kind, leak)
			}
		}
	}
}

func TestAFilmedSetReadsExactlyLikeTheSameSetUnfilmed(t *testing.T) {
	a, _ := core.Marshal(buildOK(t, filmed(), Options{Kind: "review"}))
	b, _ := core.Marshal(buildOK(t, sampleState(nil), Options{Kind: "review"}))
	if string(a) != string(b) {
		t.Fatal("a filmed set changed the payload")
	}
}
