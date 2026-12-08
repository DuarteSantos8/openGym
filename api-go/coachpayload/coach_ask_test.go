package coachpayload

import (
	"strings"
	"testing"

	"app/core"
)

// A question in the Coach's chat (the `ask` job): answered in words, with the recent sessions, the
// session running on the phone and a library slice the answer may name exercises from. The
// pipeline, prompt and validator halves of the JS original live in their own packages.

func askState() core.Obj {
	set := func(w, r float64, done bool) core.Obj { return core.Obj{"w": w, "r": r, "done": done} }
	return core.Obj{
		"unit": "kg", "lang": "it",
		"routines": core.Arr{core.Obj{"id": "legs", "name": "Legs", "ex": core.Arr{core.Obj{"id": "0001", "sets": 3.0, "reps": 8.0}}}},
		"week":     core.Obj{"2": core.Arr{"legs"}},
		"workouts": core.Arr{core.Obj{
			"id": "w1", "d": "2026-10-06", "name": "Legs", "start": 1.0, "end": 3600001.0,
			"routineIds": core.Arr{"legs"},
			"entries": core.Arr{
				core.Obj{"id": "0001", "rid": "legs", "sets": core.Arr{set(100, 8, true), set(100, 8, true), set(100, 7, true)}},
				core.Obj{"id": "0002", "rid": "legs", "sets": core.Arr{set(40, 12, true), set(40, 12, true)}},
			},
		}},
		"bodyweight": core.Arr{core.Obj{"d": "2026-10-01", "w": 80.0, "t": 1.0}},
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": 1.0},
			"chat": core.Arr{
				core.Obj{"role": "user", "kind": "text", "text": "ciao"},
				core.Obj{"role": "coach", "kind": "text", "text": "Ciao!"},
			},
		},
	}
}

func TestAskPayloadTheQuestionTheRecentSessionsTheChatSoFar(t *testing.T) {
	p := buildOK(t, askState(), Options{Kind: "ask", Note: "Quanto recupero tra le serie?"})
	eq(t, p["task"], "ask")
	eq(t, p["question"], "Quanto recupero tra le serie?")
	ids := []string{}
	for _, e := range core.List(obj(core.List(obj(p["window"]), "workouts")[0]), "entries") {
		ids = append(ids, core.Str(obj(e), "id"))
	}
	eq(t, ids, []string{"0001", "0002"})
	who := []string{}
	for _, c := range core.List(p, "conversation") {
		who = append(who, core.Str(obj(c), "who"))
	}
	eq(t, who, []string{"user", "coach"})
	// An answer may carry actions that name exercises, so it gets a library slice, what they train
	// first.
	lib := objsOf(p["library"])
	if len(lib) < 2 {
		t.Fatalf("library %d", len(lib))
	}
	eq(t, []string{core.Str(lib[0], "id"), core.Str(lib[1], "id")}, []string{"0001", "0002"})
	if len(lib) > AskLibrary+2 {
		t.Fatalf("library %d", len(lib))
	}
}

func TestAskPayloadTheRunningSessionIsBoundedLikeALoggedOne(t *testing.T) {
	sets := core.Arr{}
	for i := 0; i < 80; i++ {
		sets = append(sets, core.Obj{"w": 100.0, "r": 5.0, "done": true})
	}
	today := core.Obj{
		"name": "Legs", "minutes": 40.0, "extraKey": "dropped",
		"entries": core.Arr{
			core.Obj{"id": "0001", "note": "private", "sets": sets},
			core.Obj{"id": "0002", "sets": core.Arr{core.Obj{"w": 30.0, "r": 10.0, "done": false}}},
		},
	}
	p := buildOK(t, askState(), Options{Kind: "ask", Note: "e adesso?", Today: today})
	eq(t, at(t, p, "today", "minutes"), 40)
	eq(t, len(core.List(obj(core.List(obj(p["today"]), "entries")[0]), "sets")), MaxSetsPerEntry)
	b, _ := core.Marshal(p["today"])
	json := string(b)
	if strings.Contains(json, "private") || strings.Contains(json, "dropped") {
		t.Fatal("a field the payload does not name rode along")
	}
	isNil(t, buildOK(t, askState(), Options{Kind: "ask", Note: "x", Today: "nope"})["today"])
}

func TestAskPayloadTheLastFourWeeksOfWeighIns(t *testing.T) {
	now := int64(diffNow)
	withHealth := askState()
	withHealth["targetW"] = 75.0
	withHealth["bodyweight"] = core.Arr{
		core.Obj{"d": "2026-09-01", "w": 84.0, "t": 1.0},
		core.Obj{"d": "2026-10-20", "w": 82.4, "t": 2.0, "ins": core.Arr{core.Obj{"id": "hk1", "at": "07:02", "w": 82.4, "src": "health", "sid": "HK-1"}}},
		core.Obj{"d": "2026-11-02", "w": 81.9, "t": 3.0, "ins": core.Arr{
			core.Obj{"id": "hk2", "at": "07:10", "w": 81.9, "src": "health", "sid": "HK-2"},
			core.Obj{"id": "hk3", "at": "20:00", "w": 82.6, "src": "health", "sid": "HK-3"},
		}},
	}
	p := buildOK(t, withHealth, Options{Kind: "ask", Note: "What do I weigh?", Now: float64(now)})
	eq(t, at(t, p, "bodyweight", "goal"), 75)
	eq(t, at(t, p, "bodyweight", "series"), core.Arr{
		core.Obj{"d": "2026-10-20", "w": 82.4},
		core.Obj{"d": "2026-11-02", "w": 81.9, "n": 2.0},
	})
}
