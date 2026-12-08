package coachpayload

import (
	"strings"
	"testing"

	"app/core"
)

// A note on one set follows the rule a workout's own note follows: it rides along in the full
// workouts a review or a question reads, and nowhere else.

func TestASetNoteReachesTheCoachCutTo140Characters(t *testing.T) {
	S := sampleState(nil)
	sets := core.List(obj(core.List(obj(core.List(S, "workouts")[0]), "entries")[0]), "sets")
	obj(sets[1])["note"] = "  grip slipped " + strings.Repeat("x", 200)
	p := buildOK(t, S, Options{Kind: "review"})
	b, _ := core.Marshal(p)
	json := string(b)
	if !strings.Contains(json, `"note":"grip slipped `) {
		t.Fatal("the note is in the payload")
	}
	start := strings.Index(json, `"note":"grip slipped `)
	rest := json[start+len(`"note":"`):]
	end := strings.Index(rest, `"`)
	eq(t, len(rest[:end]), 140)
}

func TestASetWithoutANoteReadsExactlyAsBefore(t *testing.T) {
	a, _ := core.Marshal(buildOK(t, sampleState(nil), Options{Kind: "review"}))
	S := sampleState(nil)
	sets := core.List(obj(core.List(obj(core.List(S, "workouts")[0]), "entries")[0]), "sets")
	obj(sets[1])["note"] = "   "
	b, _ := core.Marshal(buildOK(t, S, Options{Kind: "review"}))
	if string(a) != string(b) {
		t.Fatal("a blank note changed the payload")
	}
}
