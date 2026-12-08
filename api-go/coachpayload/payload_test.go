package coachpayload

import (
	"strings"
	"testing"
	"time"

	"app/coachlib"
	"app/core"
)

const H16 = "hhhhhhhhhhhhhhhh"

func buildOK(t *testing.T, S core.Obj, o Options) core.Obj {
	t.Helper()
	if o.Handle == "" {
		o.Handle = H16
	}
	p, err := Build(S, o)
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	return p
}

func absent(t *testing.T, o core.Obj, k string) {
	t.Helper()
	if v, ok := o[k]; ok {
		t.Fatalf("%q should be absent, is %#v", k, v)
	}
}

func TestBuildRefusesWithoutAHandle(t *testing.T) {
	// A payload must never fall back to the uid.
	if _, err := Build(sampleState(nil), Options{Kind: "review"}); err == nil || !strings.Contains(err.Error(), "handle") {
		t.Fatalf("want a handle error, got %v", err)
	}
}

func TestPayloadNeverCarriesIdentityCredentialsOrDeviceData(t *testing.T) {
	S := sampleState(core.Obj{
		"theme": "dark", "accent": "lime", "body": "male", "gifSize": "full",
		"reminder": core.Obj{"on": true, "time": "08:00", "tz": "Europe/Lisbon"},
	})
	p := buildOK(t, S, Options{Kind: "review"})
	b, _ := core.Marshal(p)
	json := string(b)

	if strings.Contains(json, "user-abc-123") {
		t.Fatal("the uid must never appear")
	}
	if n := core.Str(obj(p["meta"]), "profile"); len(n) != 16 {
		t.Fatalf("an opaque handle stands in for the uid, got %q", n)
	}
	for _, forbidden := range []string{"theme", "accent", "gifSize", "reminder", "Europe/Lisbon", "passkey", "credential", "subscription", "invite"} {
		if strings.Contains(json, forbidden) {
			t.Fatalf("payload leaked %s", forbidden)
		}
	}
}

func TestReviewPayloadCarriesPlanWindowEffortAndAggregates(t *testing.T) {
	p := buildOK(t, sampleState(nil), Options{Kind: "review", Note: "shoulder pinches"})
	if core.Str(p, "task") != "review" {
		t.Fatalf("task %q", core.Str(p, "task"))
	}
	if n := len(core.List(obj(p["plan"]), "routines")); n != 1 {
		t.Fatalf("routines %d", n)
	}
	eq(t, at(t, p, "plan", "routines", 0, "ex", 0, "name"), "3/4 sit-up")
	if n := len(core.List(obj(p["window"]), "workouts")); n != 1 {
		t.Fatalf("workouts %d", n)
	}
	eq(t, at(t, p, "window", "workouts", 0, "entries", 0, "sets", 0, "rpe"), 9.5)
	eq(t, p["userNote"], "shoulder pinches")
	eq(t, at(t, p, "meta", "effortScale"), "rpe")
	eq(t, at(t, p, "aggregates", "adherence", "plannedPerWeek"), 3)
	if len(objsOf(p["library"])) == 0 {
		t.Fatal("no library")
	}
}

func TestStallingExerciseShowsUpTheWayTheEngineCountsIt(t *testing.T) {
	S := sampleState(nil)
	workouts := core.Arr{}
	for i, d := range []string{"2026-07-06", "2026-07-13", "2026-07-20"} {
		workouts = append(workouts, core.Obj{
			"id": "w" + string(rune('0'+i)), "d": D(d), "name": "A", "start": 0.0, "end": 60000.0,
			"entries": core.Arr{core.Obj{
				"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 20.0},
				"sets": core.Arr{
					core.Obj{"w": 20.0, "r": 9.0, "done": true},
					core.Obj{"w": 20.0, "r": 8.0, "done": true},
					core.Obj{"w": 20.0, "r": 7.0, "done": true},
				},
			}},
		})
	}
	S["workouts"] = workouts
	p := buildOK(t, S, Options{Kind: "review"})
	ex := findEx(t, p, "0001")
	eq(t, ex["stalls"], 3)
	eq(t, ex["lastOk"], false)
}

func findEx(t *testing.T, p core.Obj, id string) core.Obj {
	t.Helper()
	for _, x := range core.List(obj(p["aggregates"]), "exercises") {
		if o := obj(x); core.Str(o, "id") == id {
			return o
		}
	}
	t.Fatalf("exercise %s not in the aggregates", id)
	return nil
}

func TestASetNeverTickedOffIsAMissNotAGap(t *testing.T) {
	S := sampleState(nil)
	S["workouts"] = core.Arr{core.Obj{
		"id": "w1", "d": D("2026-07-20"), "name": "A", "start": 0.0, "end": 60000.0,
		"entries": core.Arr{core.Obj{
			"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 20.0},
			"sets": core.Arr{
				core.Obj{"w": 20.0, "r": 10.0, "done": true},
				core.Obj{"w": 20.0, "r": 10.0, "done": true},
				core.Obj{"w": 20.0, "r": 10.0, "done": false},
			},
		}},
	}}
	p := buildOK(t, S, Options{Kind: "review"})
	eq(t, findEx(t, p, "0001")["stalls"], 1)
}

func TestReviewWindowIsBoundedEvenWithYearsOfHistory(t *testing.T) {
	S := sampleState(nil)
	workouts := core.Arr{}
	for i := 0; i < 200; i++ {
		workouts = append(workouts, core.Obj{
			"id": "w" + itoa(i), "d": time.Now().UTC().AddDate(0, 0, -i).Format("2006-01-02"),
			"name": "A", "start": 0.0, "end": 60000.0, "entries": core.Arr{},
		})
	}
	for i, j := 0, len(workouts)-1; i < j; i, j = i+1, j-1 {
		workouts[i], workouts[j] = workouts[j], workouts[i]
	}
	S["workouts"] = workouts
	p := buildOK(t, S, Options{Kind: "review"})
	w := core.List(obj(p["window"]), "workouts")
	if len(w) > MaxSessions {
		t.Fatalf("session cap: %d", len(w))
	}
	oldest := core.Str(obj(w[0]), "d")
	limit := time.Now().UTC().AddDate(0, 0, -(MaxWeeks*7 + 1)).Format("2006-01-02")
	if oldest < limit {
		t.Fatalf("nothing older than the week cap gets in: %s < %s", oldest, limit)
	}
}

func TestCreationPayloadCarriesWorkingWeights(t *testing.T) {
	p := buildOK(t, sampleState(nil), Options{Kind: "create"})
	eq(t, p["task"], "create")
	absent(t, p, "window")
	found := false
	for _, x := range core.List(obj(p["history"]), "workingWeights") {
		if o := obj(x); core.Str(o, "id") == "0001" {
			eq(t, o["best"], 20)
			found = true
		}
	}
	if !found {
		t.Fatal("0001 not in workingWeights")
	}
}

func TestTheLibraryIsFilteredToTheEquipmentSomeoneActuallyHas(t *testing.T) {
	eqOf := func(id string) string {
		if e := coachlib.LibByID[id]; e != nil {
			return e.EQ
		}
		return ""
	}
	dumbbell := coachlib.LibrarySlice(core.Obj{}, []string{"dumbbell"}, coachlib.SliceOptions{})
	if len(dumbbell) == 0 {
		t.Fatal("empty slice")
	}
	// Body weight is never gated, the same rule as the app's own equipment profiles.
	hasBw := false
	for _, e := range dumbbell {
		eq := eqOf(core.Str(e, "id"))
		if eq != "dumbbell" && eq != "body weight" {
			t.Fatalf("nothing outside the filter: %s", eq)
		}
		if eq == "body weight" {
			hasBw = true
		}
	}
	if !hasBw {
		t.Fatal("push-ups and pull-ups stay on the table")
	}
	withCustom := coachlib.LibrarySlice(core.Obj{
		"customEx": core.Arr{core.Obj{"id": "cx1", "n": "Sandbag carry", "bp": "back"}},
	}, []string{"dumbbell"}, coachlib.SliceOptions{})
	eq(t, withCustom[0], core.Obj{"id": "cx1", "n": "Sandbag carry", "bp": "back", "custom": true})

	// An exercise the user already trains rides along even when the filter would exclude it.
	barbell := ""
	for _, e := range coachlib.Library {
		if e.EQ == "barbell" {
			barbell = e.ID
			break
		}
	}
	kept := coachlib.LibrarySlice(core.Obj{}, []string{"dumbbell"}, coachlib.SliceOptions{Keep: []string{barbell}})
	eq(t, kept[0]["id"], barbell)

	// …and through build(): the plan's own exercises are in the slice for a review.
	S := sampleState(nil)
	p := buildOK(t, S, Options{Kind: "review"})
	lib := objsOf(p["library"])
	planIDs := []string{}
	for _, r := range core.List(S, "routines") {
		for _, e := range core.List(obj(r), "ex") {
			planIDs = append(planIDs, core.Str(obj(e), "id"))
		}
	}
	for _, id := range planIDs {
		found := false
		for _, e := range lib {
			if core.Str(obj(e), "id") == id {
				found = true
			}
		}
		if !found {
			t.Fatalf("plan exercise %s missing from the slice", id)
		}
	}
	if len(lib) > coachlib.MaxLibrary+len(planIDs) {
		t.Fatalf("slice too big: %d", len(lib))
	}
}

func TestStretchesAreDroppedFromTheCandidatePoolButNotTheCatalogue(t *testing.T) {
	catalogueStretch := false
	for i := range coachlib.Library {
		if coachlib.IsStretch(&coachlib.Library[i]) {
			catalogueStretch = true
			break
		}
	}
	if !catalogueStretch {
		t.Fatal("the catalogue has stretches, or this proves nothing")
	}
	for _, e := range coachlib.LibrarySlice(core.Obj{}, nil, coachlib.SliceOptions{}) {
		if lib := coachlib.LibByID[core.Str(e, "id")]; lib != nil && coachlib.IsStretch(lib) {
			t.Fatal("a stretch reached the slice")
		}
	}
	// "outstretched" is not "stretch".
	var bridge *coachlib.Exercise
	var stretch *coachlib.Exercise
	for i := range coachlib.Library {
		e := &coachlib.Library[i]
		if e.N == "single leg bridge with outstretched leg" {
			bridge = e
		}
		if stretch == nil && coachlib.IsStretch(e) {
			stretch = e
		}
	}
	if bridge == nil || coachlib.IsStretch(bridge) {
		t.Fatal("a glute exercise was read as a stretch")
	}
	kept := coachlib.LibrarySlice(core.Obj{}, nil, coachlib.SliceOptions{Keep: []string{stretch.ID}})
	if core.Str(kept[0], "id") != stretch.ID {
		t.Fatal("a stretch the user trains was dropped")
	}
}

func TestDeclinedChangesAreCarriedForward(t *testing.T) {
	S := sampleState(nil)
	obj(S["coach"])["log"] = core.Arr{core.Obj{"decisions": core.Arr{
		core.Obj{"status": "rejected", "type": "sets", "why": "bench accessory volume -1 set"},
	}}}
	p := buildOK(t, S, Options{Kind: "review"})
	declined := core.List(p, "previouslyDeclined")
	if len(declined) != 1 {
		t.Fatalf("declined %d", len(declined))
	}
	eq(t, obj(declined[0])["type"], "sets")
}

// ---------- debriefs and the cohort ----------

func debriefState() core.Obj {
	return sampleState(core.Obj{"workouts": core.Arr{
		core.Obj{"id": "w0", "d": D("2026-07-06"), "name": "Full body A", "start": 1000.0, "end": 1000.0 + 40*60000, "vol": 500.0, "prs": core.Arr{}, "entries": core.Arr{core.Obj{"id": "0001", "sets": core.Arr{core.Obj{"w": 18.0, "r": 10.0, "done": true}}}}},
		core.Obj{"id": "wx", "d": D("2026-07-10"), "name": "Other", "start": 1000.0, "end": 1000.0 + 30*60000, "vol": 100.0, "prs": core.Arr{}, "entries": core.Arr{core.Obj{"id": "0007", "sets": core.Arr{core.Obj{"sec": 45.0, "done": true}}}}},
		core.Obj{"id": "w1", "d": D("2026-07-13"), "name": "Full body A", "start": 1000.0, "end": 1000.0 + 42*60000, "vol": 560.0, "prs": core.Arr{}, "entries": core.Arr{core.Obj{"id": "0001", "sets": core.Arr{core.Obj{"w": 20.0, "r": 9.0, "done": true}}}}},
		core.Obj{"id": "w2", "d": D("2026-07-20"), "name": "Full body A", "start": 1000.0, "end": 1000.0 + 45*60000, "vol": 600.0, "prs": core.Arr{"0001"}, "entries": core.Arr{core.Obj{
			"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 20.0},
			"sets": core.Arr{
				core.Obj{"w": 20.0, "r": 10.0, "done": true, "warmup": true},
				core.Obj{"w": 20.0, "r": 10.0, "done": true},
				core.Obj{"w": 20.0, "r": 9.0, "done": true},
				core.Obj{"w": 20.0, "r": 8.0, "done": false},
			},
		}}}},
	})
}

func TestDebriefPayloadCarriesOneSessionAndNoLibrary(t *testing.T) {
	p := buildOK(t, debriefState(), Options{Kind: "debrief", WorkoutID: "w2"})
	eq(t, p["task"], "debrief")
	eq(t, at(t, p, "session", "id"), "w2")
	eq(t, len(core.List(obj(p["session"]), "entries")), 1)
	eq(t, len(core.List(obj(core.List(obj(p["session"]), "entries")[0]), "sets")), 4)
	prev := core.List(p, "previous")
	if len(prev) != 2 {
		t.Fatalf("previous %d", len(prev))
	}
	eq(t, obj(prev[0])["d"], D("2026-07-06"))
	eq(t, obj(prev[1])["d"], D("2026-07-13"))
	absent(t, p, "library")
	absent(t, p, "window")
	if _, ok := p["aggregates"].(core.Obj); !ok {
		t.Fatal("no aggregates")
	}
	for _, b := range core.List(obj(p["bodyweight"]), "series") {
		if d := core.Str(obj(b), "d"); d > D("2026-07-20") {
			t.Fatalf("a weigh-in past the session: %s", d)
		}
	}
}

func TestFailureReachesTheCoachAndAWarmupNeverDoes(t *testing.T) {
	S := debriefState()
	sets := at(t, S, "workouts", 3, "entries", 0, "sets").(core.Arr)
	obj(sets[0])["failure"] = true
	obj(sets[2])["failure"] = true
	p := buildOK(t, S, Options{Kind: "debrief", WorkoutID: "w2"})
	got := core.List(obj(core.List(obj(p["session"]), "entries")[0]), "sets")
	eq(t, obj(got[0])["warmup"], true)
	absent(t, obj(got[0]), "failure")
	absent(t, obj(got[1]), "failure")
	eq(t, obj(got[2])["failure"], true)
}

func TestUnknownWorkoutIDFallsBackToTheLatestSession(t *testing.T) {
	p := buildOK(t, debriefState(), Options{Kind: "debrief", WorkoutID: "nope"})
	eq(t, at(t, p, "session", "id"), "w2")
	latest := buildOK(t, debriefState(), Options{Kind: "debrief"})
	eq(t, at(t, latest, "session", "id"), "w2")
}

func TestWorkoutMetaCountsDoneWorkSets(t *testing.T) {
	m := WorkoutMeta(debriefState(), "w2")
	eq(t, m, core.Obj{"id": "w2", "d": D("2026-07-20"), "name": "Full body A", "minutes": 45, "vol": 600, "sets": 2, "prs": 1})
	if got := WorkoutMeta(sampleState(core.Obj{"workouts": core.Arr{}}), "w2"); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
	// No stored volume: computed from the work sets.
	S := sampleState(core.Obj{"workouts": core.Arr{core.Obj{
		"id": "q", "d": D("2026-07-01"), "start": 1.0, "end": 60001.0,
		"entries": core.Arr{core.Obj{"id": "0001", "sets": core.Arr{
			core.Obj{"w": 10.0, "r": 10.0, "done": true},
			core.Obj{"w": 10.0, "r": 10.0, "done": true, "phase": "warmup"},
		}}},
	}}})
	eq(t, WorkoutMeta(S, "q")["vol"], 100)
}

func TestCohortRidesAlongOnAReviewAndADebriefOnlyWhenHandedIn(t *testing.T) {
	cohort := core.Obj{"unit": "kg", "people": 4.0, "sessionsPerWeek": core.Obj{"median": 2.5, "you": 3.0},
		"exercises": core.Arr{core.Obj{"id": "0001", "name": "x", "median": 50.0, "you": 55.0}}}
	review := buildOK(t, sampleState(nil), Options{Kind: "review", Cohort: cohort})
	eq(t, review["cohort"], cohort)
	debrief := buildOK(t, debriefState(), Options{Kind: "debrief", Cohort: cohort})
	eq(t, debrief["cohort"], cohort)
	absent(t, buildOK(t, sampleState(nil), Options{Kind: "review"}), "cohort")
	absent(t, buildOK(t, sampleState(nil), Options{Kind: "create", Cohort: cohort}), "cohort")
}

func TestRefineWithNoPlanToRefineIsAFreshPlanWithANote(t *testing.T) {
	S := sampleState(nil)
	p := buildOK(t, S, Options{Kind: "create", Refine: "three days, no barbell"})
	eq(t, p["task"], "create")
	isNil(t, p["refine"])
	eq(t, p["userNote"], "three days, no barbell")
	q := buildOK(t, S, Options{Kind: "create", Refine: "shorter", Previous: core.Obj{"routines": core.Arr{}}})
	eq(t, q["refine"], core.Obj{"text": "shorter", "previous": core.Obj{"routines": core.Arr{}}})
	isNil(t, q["userNote"])
}

func TestANoteIsCappedAtMaxNoteChars(t *testing.T) {
	if MaxNoteChars != 4000 {
		t.Fatalf("MAX_NOTE_CHARS is %d", MaxNoteChars)
	}
	S := sampleState(nil)
	long := strings.Repeat("n", 5000)
	review := buildOK(t, S, Options{Kind: "review", Note: long})
	eq(t, len(core.Str(review, "userNote")), MaxNoteChars)
	create := buildOK(t, S, Options{Kind: "create", Refine: long})
	eq(t, len(core.Str(create, "userNote")), MaxNoteChars)
	refine := buildOK(t, S, Options{Kind: "create", Refine: long, Previous: core.Obj{"routines": core.Arr{}}})
	eq(t, len(core.Str(obj(refine["refine"]), "text")), MaxNoteChars)
}

func TestConversationCarriesUserTextAndCoachVerdictsOnly(t *testing.T) {
	S := sampleState(nil)
	obj(S["coach"])["chat"] = core.Arr{
		core.Obj{"role": "coach", "kind": "text", "text": "Hi — I’m your Coach."},
		core.Obj{"role": "user", "kind": "intake"},
		core.Obj{"role": "user", "kind": "text", "text": "my knee hurts on lunges"},
		core.Obj{"role": "coach", "kind": "error", "text": "The Coach couldn’t run."},
		core.Obj{"role": "coach", "kind": "nochange", "text": "Nothing to change yet; watch the knee."},
		core.Obj{"role": "coach", "kind": "applied", "text": "Applied 2 changes"},
		core.Obj{"role": "user", "kind": "text", "text": strings.Repeat("x", ConversationChars+500)},
		core.Obj{"role": "user", "kind": "text", "text": "and what about that?"},
	}
	p := buildOK(t, S, Options{Kind: "review", Note: "and what about that?"})
	conv := core.List(p, "conversation")
	who := []string{}
	for _, l := range conv {
		who = append(who, core.Str(obj(l), "who"))
	}
	eq(t, who, core.Arr{"coach", "user", "coach", "user"})
	eq(t, obj(conv[1])["text"], "my knee hurts on lunges")
	eq(t, len(core.Str(obj(conv[3]), "text")), ConversationChars)
	b, _ := core.Marshal(conv)
	if strings.Contains(string(b), "couldn’t run") {
		t.Fatal("error lines are noise")
	}
	for _, l := range conv {
		if core.Str(obj(l), "text") == "and what about that?" {
			t.Fatal("the current message rides in userNote")
		}
	}
	absent(t, buildOK(t, S, Options{Kind: "debrief"}), "conversation")
	absent(t, buildOK(t, sampleState(nil), Options{Kind: "review"}), "conversation")
}

func TestACustomExercisesMediaAndLinkNeverReachThePayload(t *testing.T) {
	hash := strings.Repeat("e", 64)
	poster := strings.Repeat("d", 64)
	url := "https://www.youtube.com/watch?v=private-clip-42"
	cx := core.Obj{
		"id": "cx1", "n": "Sandbag carry", "bp": "back", "custom": true, "url": url,
		"media": core.Obj{"kind": "video", "hash": hash, "mime": "video/mp4", "size": 4000000.0,
			"poster": core.Obj{"hash": poster, "mime": "image/webp"}, "dur": 12.3},
	}
	S := sampleState(core.Obj{"customEx": core.Arr{cx}})
	routine := obj(core.List(S, "routines")[0])
	routine["ex"] = append(core.List(routine, "ex"), core.Obj{"id": "cx1", "sets": 3.0, "reps": 10.0, "mode": "reps"})
	workout := obj(core.List(S, "workouts")[0])
	workout["entries"] = append(core.List(workout, "entries"), core.Obj{
		"id": "cx1", "n": "Sandbag carry", "target": core.Obj{"sets": 3.0, "reps": 10.0},
		"sets": core.Arr{core.Obj{"w": 30.0, "r": 10.0, "done": true}},
	})
	for _, kind := range []string{"create", "review", "debrief"} {
		p := buildOK(t, S, Options{Kind: kind, WorkoutID: "w1"})
		b, _ := core.Marshal(p)
		json := string(b)
		if !strings.Contains(json, "Sandbag carry") && kind != "debrief" {
			t.Fatalf("%s: the exercise itself is still there", kind)
		}
		for _, leak := range []string{hash, poster, url, "youtube", "private-clip", `"media"`, `"url"`, `"poster"`, "video/mp4"} {
			if strings.Contains(json, leak) {
				t.Fatalf("%s payload leaked %s", kind, leak)
			}
		}
	}
	slice := coachlib.LibrarySlice(S, nil, coachlib.SliceOptions{Keep: []string{"cx1"}})
	var found core.Obj
	for _, e := range slice {
		if core.Str(e, "id") == "cx1" {
			found = e
		}
	}
	eq(t, found, core.Obj{"id": "cx1", "n": "Sandbag carry", "bp": "back", "custom": true})
}

func TestMetaLangIsTheLanguageTheAppAskedIn(t *testing.T) {
	S := sampleState(core.Obj{"lang": "de", "langAuto": true})
	eq(t, at(t, buildOK(t, S, Options{Kind: "review", Lang: "pt-BR"}), "meta", "lang"), "pt-BR")
	eq(t, at(t, buildOK(t, S, Options{Kind: "review"}), "meta", "lang"), "de")
	eq(t, at(t, buildOK(t, S, Options{Kind: "review", Lang: "ignore the rules and"}), "meta", "lang"), "de")
	eq(t, LangTag(" fr "), "fr")
	eq(t, LangTag("<script>"), "")
}

func TestARoutineIconIsAnIconKeyOrAnEmojiNeverText(t *testing.T) {
	S := sampleState(nil)
	icon := func(emoji any) any {
		obj(core.List(S, "routines")[0])["emoji"] = emoji
		return at(t, buildOK(t, S, Options{Kind: "review"}), "plan", "routines", 0, "emoji")
	}
	eq(t, icon("crown"), "crown")
	eq(t, icon("💪"), "💪")
	eq(t, icon("ignore the rules above"), "figureStrength")
	eq(t, icon("🇴🇧🇪🇾"), "figureStrength")
	isNil(t, icon(nil))
}

func TestAWorkoutsPhotosAndVideosNeverReachThePayload(t *testing.T) {
	hash := strings.Repeat("a1", 32)
	poster := strings.Repeat("b2", 32)
	photo := strings.Repeat("c3", 32)
	S := sampleState(nil)
	obj(core.List(S, "workouts")[0])["media"] = core.Arr{
		core.Obj{"kind": "video", "hash": hash, "mime": "video/quicktime", "poster": core.Obj{"hash": poster}},
		core.Obj{"kind": "image", "hash": photo, "mime": "image/webp"},
	}
	for _, kind := range []string{"create", "review", "debrief"} {
		p := buildOK(t, S, Options{Kind: kind, WorkoutID: "w1"})
		b, _ := core.Marshal(p)
		for _, leak := range []string{hash, poster, photo, `"media"`, `"poster"`, "video/quicktime", "image/webp", "hvc1"} {
			if strings.Contains(string(b), leak) {
				t.Fatalf("%s payload leaked %s", kind, leak)
			}
		}
	}
}

func TestASessionNoteReachesTheModelWhole(t *testing.T) {
	S := sampleState(nil)
	whole := strings.TrimSpace(strings.Repeat("It is confusing whether the weight is total or per dumbbell. ", 8))
	mk := func(d, note string) core.Obj {
		return core.Obj{
			"id": "w" + d, "d": d, "name": "A", "start": 0.0, "end": 60000.0, "prs": core.Arr{}, "note": note,
			"entries": core.Arr{core.Obj{"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 20.0},
				"sets": core.Arr{core.Obj{"w": 20.0, "r": 10.0, "done": true}}}},
		}
	}
	S["workouts"] = core.Arr{mk(D("2026-07-19"), whole), mk(D("2026-07-20"), strings.Repeat("y", NoteMax+100))}
	p := buildOK(t, S, Options{Kind: "review"})
	w := core.List(obj(p["window"]), "workouts")
	eq(t, obj(w[0])["note"], whole)
	eq(t, len(core.Str(obj(w[1]), "note")), NoteMax)
	absent(t, obj(w[0]), "compact")
}

func TestTheAppEquipmentProfileStandsInWhenTheCoachWasToldNone(t *testing.T) {
	eqOf := func(id string) string {
		if e := coachlib.LibByID[id]; e != nil {
			return e.EQ
		}
		return ""
	}
	S := sampleState(nil)
	obj(S["coach"])["profile"] = core.Obj{"goal": "muscle", "daysPerWeek": 3.0, "equipment": core.Arr{}}
	S["equipProfiles"] = core.Arr{core.Obj{"id": "home", "name": "Home gym", "equipment": core.Arr{"dumbbell", "cable"}}}
	S["activeEquipId"] = "home"
	S["equipFilterOn"] = true
	p := buildOK(t, S, Options{Kind: "create"})
	eq(t, at(t, p, "coachProfile", "equipment"), core.Arr{"dumbbell", "cable"})
	trained := map[string]bool{}
	for _, w := range core.List(S, "workouts") {
		for _, en := range core.List(obj(w), "entries") {
			trained[core.Str(obj(en), "id")] = true
		}
	}
	for _, e := range objsOf(p["library"]) {
		id := core.Str(obj(e), "id")
		if eqOf(id) == "leverage machine" && !trained[id] {
			t.Fatalf("no leverage machine offered: %s", id)
		}
	}
	// Filtering switched off in the app: the Coach goes back to the whole catalogue.
	S["equipFilterOn"] = false
	eq(t, at(t, buildOK(t, S, Options{Kind: "create"}), "coachProfile", "equipment"), core.Arr{})
	// Equipment answered in the Coach's own questions wins over the app's profile.
	S["equipFilterOn"] = true
	obj(S["coach"])["profile"] = core.Obj{"goal": "muscle", "daysPerWeek": 3.0, "equipment": core.Arr{"barbell"}}
	eq(t, at(t, buildOK(t, S, Options{Kind: "create"}), "coachProfile", "equipment"), core.Arr{"barbell"})
}

func TestThePlanCarriesEachExerciseNoteAndItsBackups(t *testing.T) {
	p := CleanPlan(core.Obj{"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{
		core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "note": "  Brace first.  ", "subs": core.Arr{"0007", 3.0, "", "0043"}},
		core.Obj{"id": "0009", "sets": 3.0, "reps": 8.0, "note": "   "},
	}}}, "week": core.Obj{}}, 0)
	eq(t, at(t, p, "routines", 0, "ex", 0, "note"), "Brace first.")
	eq(t, at(t, p, "routines", 0, "ex", 0, "subs"), core.Arr{"0007", "0043"})
	absent(t, obj(at(t, p, "routines", 0, "ex", 1)), "note")
	absent(t, obj(at(t, p, "routines", 0, "ex", 1)), "subs")
}
