// The loop: a canned answer into the validator, a failure into its class, and the one repair
// round. Ported from the pipeline cases of api/test/coach-failure.test.js, review-repair.test.js,
// refine-change-list.test.js and the pipeline parts of coach-adapt.test.js, coach-ask.test.js,
// coach-custom-names.test.js, review-routine-cap.test.js and ask-actions.test.js.
package coachpipeline

import (
	"io"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"

	"app/coachhttp"
	"app/coachkit"
	"app/coachpayload"
	"app/core"
)

const handle = "hhhhhhhhhhhhhhhh"

// stub is the JS test adapter: every call pushed, the nth answer returned.
func stub(answers ...string) (Adapter, *[]Request) {
	calls := &[]Request{}
	return Adapter{Spawns: false, Invoke: func(req Request) Result {
		*calls = append(*calls, req)
		return Result{Code: 0, Text: answers[min(len(*calls), len(answers))-1]}
	}}, calls
}

// ---------- the provider's failure, classified (coach-failure.test.js) ----------

type reply struct {
	status int
	body   string
	err    error
}

// scripted answers every request from a script, repeating the last answer the way the JS fakeFetch
// does, so an adapter's own retries and compatibility rungs see the same refusal again.
type scripted struct {
	mu      sync.Mutex
	replies []reply
	calls   int
}

func (s *scripted) RoundTrip(r *http.Request) (*http.Response, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.replies[min(s.calls, len(s.replies)-1)]
	s.calls++
	if a.err != nil {
		return nil, a.err
	}
	return &http.Response{
		StatusCode: a.status,
		Status:     http.StatusText(a.status),
		Header:     http.Header{},
		Body:       io.NopCloser(strings.NewReader(a.body)),
		Request:    r,
	}, nil
}

// openAI is the pipeline's view of the real HTTPS adapter, with a transport a test can script.
// This is the glue the job runner writes: the pipeline sets the request, the closure owns the
// transport and the job's env.
func openAI(s *scripted) Adapter {
	zero := 0
	client := &http.Client{Transport: s}
	env := core.Obj{"OPENAI_API_KEY": "sk-oa-1"}
	return Adapter{Invoke: func(req Request) Result {
		r := coachhttp.OpenAIAdapter.Invoke(coachhttp.InvokeOpts{
			Cfg: req.Cfg, Prompt: req.Prompt, System: req.System, Schema: req.Schema,
			Env: env, Model: req.Model, TimeoutMs: int(req.TimeoutMs),
			Client: client, RetryDelayMs: &zero,
		})
		out := Result{Code: r.Code, Text: r.Text, Stderr: r.Stderr, TimedOut: r.TimedOut, SpawnError: r.SpawnError}
		for _, src := range r.Sources {
			out.Sources = append(out.Sources, core.Obj{"url": src.URL, "title": src.Title})
		}
		return out
	}}
}

var reviewPayload = core.Obj{"coach_contract": float64(1), "plan": core.Obj{"routines": core.Arr{}, "week": core.Obj{}}}

func TestTheStatusDecidesTheClassThroughARealAdapter(t *testing.T) {
	cases := []struct {
		status int
		msg    string
		want   string
	}{
		{429, "Rate limit reached for gpt-4 in organization org-abc on requests per min.", "quota"},
		{401, "Incorrect API key provided: sk-proj-abcdefgh12345678.", "auth"},
		{400, "output_config.format.schema: 'additionalProperties' must be explicitly set to false", "schema"},
		{503, "The engine is currently overloaded, please try again later.", "outage"},
	}
	for _, c := range cases {
		s := &scripted{replies: []reply{{status: c.status, body: `{"error":{"message":"` + c.msg + `"}}`}}}
		r := AttemptOnce(Options{Adapter: openAI(s), Kind: "review", Payload: reviewPayload}, nil)
		if r.OK {
			t.Fatalf("%d: an error answer is not ok", c.status)
		}
		if r.ErrorClass != c.want {
			t.Fatalf("%d: class %q, want %q: %s", c.status, r.ErrorClass, c.want, r.Detail)
		}
		if !strings.HasPrefix(r.Detail, itoa(c.status)) {
			t.Fatalf("the detail keeps the status: %q", r.Detail)
		}
		// The line the person reads is the class's, not the provider's.
		line := coachkit.UserMessageFor(r.ErrorClass, r.Detail)
		if line == "" {
			t.Fatalf("%s has a line", c.want)
		}
		if strings.Contains(line, "additionalProperties") || strings.Contains(line, "sk-proj") {
			t.Fatalf("the detail stays out of the line: %q", line)
		}
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := ""
	for n > 0 {
		digits = string(rune('0'+n%10)) + digits
		n /= 10
	}
	return digits
}

func TestA429OutOfQuotaReadsDifferentlyFromGoingTooFast(t *testing.T) {
	exhausted := &scripted{replies: []reply{{status: 429, body: `{"error":{"message":"You exceeded your current quota, please check your plan and billing details."}}`}}}
	a := AttemptOnce(Options{Adapter: openAI(exhausted), Kind: "review", Payload: reviewPayload}, nil)
	if a.ErrorClass != "quota" {
		t.Fatalf("got %q", a.ErrorClass)
	}
	if got := coachkit.UserMessageFor(a.ErrorClass, a.Detail); got != coachkit.UserMessage["quota"] {
		t.Fatalf("got %q", got)
	}

	fast := &scripted{replies: []reply{{status: 429, body: `{"error":{"message":"Rate limit reached for gpt-4 on requests per min."}}`}}}
	b := AttemptOnce(Options{Adapter: openAI(fast), Kind: "review", Payload: reviewPayload}, nil)
	if b.ErrorClass != "quota" {
		t.Fatalf("got %q", b.ErrorClass)
	}
	line := coachkit.UserMessageFor(b.ErrorClass, b.Detail)
	if line == coachkit.UserMessage["quota"] {
		t.Fatal("a merely fast 429 must not read as a spent quota")
	}
	if !strings.Contains(strings.ToLower(line), "rate limited") {
		t.Fatalf("got %q", line)
	}
}

func TestAWorkingCallIsUntouched(t *testing.T) {
	s := &scripted{replies: []reply{{status: 200, body: `{"choices":[{"message":{"content":"{\"coach_contract\":1,\"nochange\":true,\"reading\":\"fine\"}"},"finish_reason":"stop"}]}`}}}
	r := AttemptOnce(Options{Adapter: openAI(s), Kind: "review", Payload: reviewPayload}, nil)
	if !r.OK || !r.NoChange || r.Reading != "fine" {
		t.Fatalf("got %+v", r)
	}
	if r.ErrorClass != "" {
		t.Fatalf("got %q", r.ErrorClass)
	}
}

func TestTheDetailNeverCarriesTheRefusedKey(t *testing.T) {
	key := "sk-proj-supersecret0123456789"
	s := &scripted{replies: []reply{{status: 401, body: `{"error":{"message":"Incorrect API key provided: ` + key + `. You can find your API key at ..."}}`}}}
	r := AttemptOnce(Options{Adapter: openAI(s), Kind: "review", Payload: reviewPayload}, nil)
	if r.ErrorClass != "auth" {
		t.Fatalf("got %q", r.ErrorClass)
	}
	if strings.Contains(r.Detail, key) {
		t.Fatal("the refused key is in the detail")
	}
	if !strings.Contains(r.Detail, "sk-…") {
		t.Fatalf("got %q", r.Detail)
	}
}

// ---------- the one repair round (review-repair.test.js) ----------

var pushPlan = core.Obj{
	"routines": core.Arr{core.Obj{"id": "push", "name": "Push Day", "ex": core.Arr{
		core.Obj{"id": "0001", "sets": float64(3), "reps": float64(8)},
		core.Obj{"id": "0007", "sets": float64(3), "reps": float64(10)},
	}}},
	"week": core.Obj{"1": "push"},
}

const dupSwap = `{"coach_contract":1,"summary":"s","changes":[{"id":"c1","type":"swap-exercise","target":{"routineId":"push","exId":"0001"},"after":{"id":"0007","sets":4,"reps":8},"why":"stalled four times"}]}`
const fixedSwap = `{"coach_contract":1,"summary":"s","changes":[{"id":"c1","type":"swap-exercise","target":{"routineId":"push","exId":"0001"},"after":{"id":"0009","sets":4,"reps":8},"why":"stalled four times"}]}`

var repairPayload = core.Obj{"coach_contract": float64(1), "plan": pushPlan, "library": core.Arr{}}

func TestTheRepairRoundNamesTheDuplicateAndACorrectedAnswerGoesThrough(t *testing.T) {
	a, calls := stub(dupSwap, fixedSwap)
	r := Run(Options{Adapter: a, Kind: "review", Payload: repairPayload})
	if !r.OK {
		t.Fatalf("%+v", r)
	}
	changes := core.List(r.Result, "changes")
	if len(changes) != 1 {
		t.Fatalf("got %v", r.Result)
	}
	if got := core.Str(core.Sub(core.Records(changes)[0], "after"), "id"); got != "0009" {
		t.Fatalf("got %q", got)
	}
	if len(*calls) != 2 {
		t.Fatalf("%d calls", len(*calls))
	}
	repair := (*calls)[1].Prompt
	for _, want := range []string{
		`brings in after.id "0007", which is already in routine "Push Day" (routineId "push")`,
		`Pick a different library id, or leave this change out`,
		"whose `after.id` is already in the target routine",
	} {
		if !strings.Contains(repair, want) {
			t.Fatalf("the repair round is missing %q", want)
		}
	}
}

func TestRepeatingTheDuplicateStillFailsAsUnusable(t *testing.T) {
	a, calls := stub(dupSwap, dupSwap)
	r := Run(Options{Adapter: a, Kind: "review", Payload: repairPayload})
	if r.OK || r.ErrorClass != "unusable" {
		t.Fatalf("got %+v", r)
	}
	if len(*calls) != 2 {
		t.Fatalf("%d calls", len(*calls))
	}
}

// ---------- a revision answered as a change list (refine-change-list.test.js) ----------

const issueAnswer = `{"coach_contract":1,"nochange":false,"summary":"Your note says you do not have a leverage machine, and the Monday routine in your weekly schedule includes a lever triceps dip, so I propose swapping it for a cable exercise you have available.","evidence":{"from":"2026-07-20","to":"2026-09-24","sessions":23},"changes":[{"id":"c1","type":"swap-exercise","target":{"routineId":"mumgkckgrla1g","exId":"0591"},"before":"0591","after":{"id":"0194"},"why":"You said you do not have a leverage machine, and the Monday routine assigned in your week includes a lever overhand triceps dip."}],"notes":[]}`

var refinePrevious = core.Obj{
	"opengym_plan": float64(1), "name": "Upper / lower", "summary": "Two days.", "basedOn": "your last 12 weeks",
	"week": core.Obj{"1": "r1", "4": "r2"},
	"routines": core.Arr{
		core.Obj{"id": "r1", "name": "Upper", "emoji": "arm", "ex": core.Arr{
			core.Obj{"id": "0025", "sets": float64(4), "mode": "reps", "reps": float64(6)},
			core.Obj{"id": "0591", "sets": float64(3), "mode": "reps", "reps": float64(12), "why": "triceps"},
		}},
		core.Obj{"id": "r2", "name": "Lower", "emoji": "legs", "ex": core.Arr{
			core.Obj{"id": "0043", "sets": float64(4), "mode": "reps", "reps": float64(8)},
		}},
	},
	"customEx": core.Arr{},
}

func refinePayload(t *testing.T, equipment []string) core.Obj {
	eq := core.Arr{}
	for _, e := range equipment {
		eq = append(eq, e)
	}
	S := core.Obj{
		"lang": "en", "unit": "kg",
		"routines": core.Arr{core.Obj{"id": "mumgkckgrla1g", "name": "Push", "ex": core.Arr{
			core.Obj{"id": "0025", "sets": float64(3), "reps": float64(8)},
			core.Obj{"id": "0591", "sets": float64(3), "reps": float64(10)},
		}}},
		"week":       core.Obj{"1": core.Arr{"mumgkckgrla1g"}},
		"workouts":   core.Arr{},
		"bodyweight": core.Arr{},
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": "x", "version": float64(1)},
			"profile": core.Obj{"goal": "muscle", "daysPerWeek": float64(2), "equipment": eq},
			"log":     core.Arr{},
		},
	}
	p, err := coachpayload.Build(S, coachpayload.Options{
		Handle: handle, Kind: "create", Refine: "I do not own a leverage machine, replace the dip",
		Previous: refinePrevious,
	})
	if err != nil {
		t.Fatalf("%v", err)
	}
	return p
}

func TestAChangeListRevisesThePendingPlanInsteadOfFailingTheJob(t *testing.T) {
	a, calls := stub(issueAnswer)
	r := Run(Options{Adapter: a, Kind: "create", Payload: refinePayload(t, []string{"cable", "barbell"})})
	if !r.OK {
		t.Fatalf("%v", r.Errors)
	}
	if len(*calls) != 1 {
		t.Fatalf("no repair round was needed, got %d calls", len(*calls))
	}
	bundle := core.Sub(r.Result, "bundle")
	var upper, lower core.Obj
	for _, x := range core.Records(bundle["routines"]) {
		switch core.Str(x, "id") {
		case "r1":
			upper = x
		case "r2":
			lower = x
		}
	}
	ids := core.Arr{}
	for _, e := range core.Records(upper["ex"]) {
		ids = append(ids, core.Str(e, "id"))
	}
	// Swapped in place, the old prescription kept, the model's reason on it.
	if !reflect.DeepEqual(ids, core.Arr{"0025", "0194"}) {
		t.Fatalf("got %v", ids)
	}
	e1 := core.Records(upper["ex"])[1]
	if core.Num(e1, "sets") != 3 || core.Num(e1, "reps") != 12 || !strings.Contains(core.Str(e1, "why"), "leverage machine") {
		t.Fatalf("got %v", e1)
	}
	if !reflect.DeepEqual(core.Sub(bundle, "week"), core.Obj{"1": "r1", "4": "r2"}) {
		t.Fatalf("everything they did not question stays: %v", bundle["week"])
	}
	lowerIDs := core.Arr{}
	for _, e := range core.Records(lower["ex"]) {
		lowerIDs = append(lowerIDs, core.Str(e, "id"))
	}
	if !reflect.DeepEqual(lowerIDs, core.Arr{"0043"}) {
		t.Fatalf("got %v", lowerIDs)
	}
	if !strings.Contains(core.Str(r.Result, "summary"), "leverage machine") {
		t.Fatalf("got %q", core.Str(r.Result, "summary"))
	}
}

func TestThePlanValidatorStillJudgesWhatComesOut(t *testing.T) {
	a, _ := stub(issueAnswer, issueAnswer)
	r := Run(Options{Adapter: a, Kind: "create", Payload: refinePayload(t, []string{"barbell"})})
	if r.OK || r.ErrorClass != "unusable" {
		t.Fatalf("got %+v", r)
	}
	found := false
	for _, e := range r.Errors {
		if strings.Contains(e, "needs equipment the user does not have") {
			found = true
		}
	}
	if !found {
		t.Fatalf("got %v", r.Errors)
	}
}

func TestAChangeListThatCannotBePlacedAsksForTheWholePlan(t *testing.T) {
	lost := strings.Replace(issueAnswer, `"target":{"routineId":"mumgkckgrla1g","exId":"0591"}`, `"target":{"routineId":"nope","exId":"9999"}`, 1)
	fixed := `{"coach_contract":1,"name":"Upper / lower","summary":"Swapped the lever dip for a cable extension.","week":{"1":"r1","4":"r2"},"routines":[{"id":"r1","name":"Upper","ex":[{"id":"0025","sets":4,"reps":6},{"id":"0194","sets":3,"reps":12}]},{"id":"r2","name":"Lower","ex":[{"id":"0043","sets":4,"reps":8}]}]}`
	a, calls := stub(lost, fixed)
	r := Run(Options{Adapter: a, Kind: "create", Payload: refinePayload(t, []string{"cable", "barbell"})})
	if !r.OK {
		t.Fatalf("%v", r.Errors)
	}
	if len(*calls) != 2 {
		t.Fatalf("%d calls", len(*calls))
	}
	for _, want := range []string{"not a list of changes", "A list of `changes` when the task asked for a plan"} {
		if !strings.Contains((*calls)[1].Prompt, want) {
			t.Fatalf("the repair round is missing %q", want)
		}
	}
}

// ---------- a question (coach-ask.test.js, ask-actions.test.js) ----------

var askState = core.Obj{
	"unit": "kg", "lang": "it",
	"routines": core.Arr{core.Obj{"id": "legs", "name": "Legs", "ex": core.Arr{core.Obj{"id": "0001", "sets": float64(3), "reps": float64(8)}}}},
	"week":     core.Obj{"2": core.Arr{"legs"}},
	"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-10-06", "name": "Legs", "start": float64(1), "end": float64(3600001), "routineIds": core.Arr{"legs"},
		"entries": core.Arr{
			core.Obj{"id": "0001", "rid": "legs", "sets": core.Arr{core.Obj{"w": float64(100), "r": float64(8), "done": true}, core.Obj{"w": float64(100), "r": float64(8), "done": true}, core.Obj{"w": float64(100), "r": float64(7), "done": true}}},
			core.Obj{"id": "0002", "rid": "legs", "sets": core.Arr{core.Obj{"w": float64(40), "r": float64(12), "done": true}, core.Obj{"w": float64(40), "r": float64(12), "done": true}}},
		}}},
	"bodyweight": core.Arr{core.Obj{"d": "2026-10-01", "w": float64(80), "t": float64(1)}},
	"coach": core.Obj{"consent": core.Obj{"agreedAt": float64(1)}, "chat": core.Arr{
		core.Obj{"role": "user", "kind": "text", "text": "ciao"},
		core.Obj{"role": "coach", "kind": "text", "text": "Ciao!"},
	}},
}

func TestTheAskRulesAndSchemaReachTheProviderAndAnAnswerComesBack(t *testing.T) {
	p, err := coachpayload.Build(askState, coachpayload.Options{Handle: handle, Kind: "ask", Note: "Quanto recupero?"})
	if err != nil {
		t.Fatalf("%v", err)
	}
	a, calls := stub(`{"coach_contract":1,"answer":"Due o tre minuti tra le serie pesanti."}`)
	r := Run(Options{Adapter: a, Kind: "ask", Payload: p})
	if !r.OK {
		t.Fatalf("%+v", r)
	}
	if got := core.Str(r.Result, "answer"); got != "Due o tre minuti tra le serie pesanti." {
		t.Fatalf("got %q", got)
	}
	if !strings.Contains((*calls)[0].System, "# Task: answer a question") {
		t.Fatal("the ask rules are the system half")
	}
	if !reflect.DeepEqual((*calls)[0].Schema, coachkit.Schemas()["ask"]) {
		t.Fatal("the ask schema reaches the provider")
	}
}

func TestAnAskActionBecomesAPlanOrAChangeSetAndSourcesRideAlong(t *testing.T) {
	S := core.Obj{"workouts": core.Arr{}, "routines": core.Arr{}, "coach": core.Obj{"profile": core.Obj{"goal": "general", "equipment": core.Arr{}}}}
	p, err := coachpayload.Build(S, coachpayload.Options{Handle: handle, Kind: "ask", Note: "one full body routine with bodyweight only", Now: 1794148800000})
	if err != nil {
		t.Fatalf("%v", err)
	}
	library := recordsOf(p["library"])
	body := core.Obj{
		"coach_contract": float64(1), "answer": "One routine.",
		"actions": core.Arr{core.Obj{"type": "routine", "name": "Anywhere", "items": core.Arr{core.Obj{"id": core.Str(library[len(library)-1], "id"), "sets": float64(3), "reps": float64(10)}}}},
	}
	text, _ := core.Marshal(body)
	a := Adapter{Invoke: func(Request) Result {
		return Result{Code: 0, Text: string(text), Sources: core.Arr{core.Obj{"url": "https://e.org", "title": "E"}}}
	}}
	r := AttemptOnce(Options{Adapter: a, Kind: "ask", Payload: p}, nil)
	if !r.OK {
		t.Fatalf("%v", r.Errors)
	}
	if r.Kind != "create" {
		t.Fatalf("got %q", r.Kind)
	}
	if got := core.Str(core.Records(core.Sub(r.Result, "bundle")["routines"])[0], "name"); got != "Anywhere" {
		t.Fatalf("got %q", got)
	}

	plain := Adapter{Invoke: func(Request) Result {
		return Result{Code: 0, Text: `{"coach_contract":1,"answer":"Rest 2 min."}`, Sources: core.Arr{core.Obj{"url": "https://e.org/s", "title": "S"}}}
	}}
	q := AttemptOnce(Options{Adapter: plain, Kind: "ask", Payload: p}, nil)
	if q.Kind != "" {
		t.Fatalf("got %q", q.Kind)
	}
	want := core.Obj{"answer": "Rest 2 min.", "sources": core.Arr{core.Obj{"url": "https://e.org/s", "title": "S"}}}
	if !reflect.DeepEqual(q.Result, want) {
		t.Fatalf("got %v", q.Result)
	}
}

func TestAQuestionAnsweredWithNothingToChangeIsRefused(t *testing.T) {
	// validate.js's ask has no nochange branch: a question is answered in words, so this is the
	// same refusal a model that skipped the answer gets, and it is repairable once.
	a, calls := stub(`{"coach_contract":1,"nochange":true,"reading":"Nothing to add."}`)
	r := Run(Options{Adapter: a, Kind: "ask", Payload: core.Obj{"coach_contract": float64(1)}})
	if r.OK || r.ErrorClass != "unusable" {
		t.Fatalf("got %+v", r)
	}
	if len(r.Errors) == 0 || !strings.Contains(r.Errors[0], "answer is required") {
		t.Fatalf("got %v", r.Errors)
	}
	if len(*calls) != 2 {
		t.Fatalf("the refusal is repairable, got %d calls", len(*calls))
	}
}

// ---------- the workout in progress (coach-adapt.test.js) ----------

var adaptToday = core.Obj{
	"name": "Push", "minutes": float64(15),
	"entries": core.Arr{
		core.Obj{"id": "0025", "target": core.Obj{"sets": float64(3), "reps": float64(5), "weight": float64(80)},
			"sets": core.Arr{
				core.Obj{"w": float64(20), "r": float64(10), "done": true, "warmup": true},
				core.Obj{"w": float64(80), "r": float64(5), "done": true},
				core.Obj{"w": float64(80), "r": float64(5), "done": false},
				core.Obj{"w": float64(80), "r": float64(5), "done": false},
			}},
		core.Obj{"id": "0294", "target": core.Obj{"sets": float64(3), "reps": float64(10), "weight": float64(14)},
			"sets": core.Arr{
				core.Obj{"w": float64(14), "r": float64(10), "done": false},
				core.Obj{"w": float64(14), "r": float64(10), "done": false},
				core.Obj{"w": float64(14), "r": float64(10), "done": false},
			}},
	},
}

func TestAdaptGetsItsOwnRulesAndSchemaAndABadAnswerGetsTheRepairRound(t *testing.T) {
	p, err := coachpayload.Build(core.Obj{}, coachpayload.Options{
		Handle: handle, Kind: "adapt", Now: 1793457600000, Today: adaptToday, Focus: &coachpayload.Focus{Reason: "busy"},
	})
	if err != nil {
		t.Fatalf("%v", err)
	}
	a, calls := stub(
		`{"coach_contract":1,"summary":"x","changes":[{"type":"skip","entry":2,"why":"done already"}]}`,
		`{"coach_contract":1,"summary":"Trim the curls.","changes":[{"type":"sets","entry":1,"sets":1,"why":"Short on time, one good set."}]}`,
	)
	r := Run(Options{Adapter: a, Kind: "adapt", Payload: p})
	if !r.OK {
		t.Fatalf("%v", r.Errors)
	}
	if got := core.Num(core.Records(r.Result["changes"])[0], "sets"); got != 1 {
		t.Fatalf("got %v", got)
	}
	if !strings.Contains((*calls)[0].System, "# Task: adapt the workout in progress") {
		t.Fatal("the adapt rules are the system half")
	}
	if !reflect.DeepEqual((*calls)[0].Schema, coachkit.Schemas()["adapt"]) {
		t.Fatal("the adapt schema reaches the provider")
	}
	if !strings.Contains((*calls)[1].Prompt, "REPAIR REQUEST") {
		t.Fatal("a bad answer gets the repair round")
	}
}

// ---------- what they have actually lifted (FR-20) ----------

func TestAProposedLoadIsCappedByWhatTheyHaveActuallyLifted(t *testing.T) {
	S := core.Obj{
		"routines": core.Arr{}, "week": core.Obj{}, "bodyweight": core.Arr{},
		"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-11-01", "name": "Push", "entries": core.Arr{
			core.Obj{"id": "0025", "sets": core.Arr{core.Obj{"w": float64(60), "r": float64(5), "done": true}}},
		}}},
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": "x", "version": float64(1)},
			"profile": core.Obj{"goal": "strength", "daysPerWeek": float64(3), "equipment": core.Arr{}},
		},
	}
	p, err := coachpayload.Build(S, coachpayload.Options{Handle: handle, Kind: "create"})
	if err != nil {
		t.Fatal(err)
	}
	if core.List(core.Sub(p, "history"), "workingWeights") == nil {
		t.Fatal("the payload carries no working weights; the cap below would prove nothing")
	}
	answer := `{"coach_contract":1,"name":"Push","summary":"s","week":{"1":"r1","3":"r1","5":"r1"},"routines":[{"id":"r1","name":"Push","ex":[{"id":"0025","sets":3,"reps":5,"weight":100}]}]}`
	a, _ := stub(answer)
	r := Run(Options{Adapter: a, Kind: "create", Payload: p})
	if !r.OK {
		t.Fatalf("%v", r.Errors)
	}
	bundle := core.Sub(r.Result, "bundle")
	ex := core.Records(core.List(core.Records(core.List(bundle, "routines"))[0], "ex"))
	if got := core.Num(ex[0], "weight"); got != 60 {
		t.Fatalf("weight %v, want the 60 they have actually lifted", got)
	}
}

// ---------- names the catalogue cannot give (coach-custom-names.test.js) ----------

func sampleState(over core.Obj) core.Obj {
	S := core.Obj{
		"unit": "kg", "lang": "en", "effort": "rpe", "targetW": float64(80),
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": "2026-08-01T00:00:00.000Z", "version": float64(1)},
			"profile": core.Obj{"goal": "muscle", "daysPerWeek": float64(3), "equipment": core.Arr{"dumbbell"}},
		},
		"routines": core.Arr{core.Obj{"id": "r1", "name": "Full body A", "emoji": "💪", "prog": "linear", "ex": core.Arr{
			core.Obj{"id": "0001", "sets": float64(3), "reps": float64(10), "mode": "reps", "weight": float64(20), "prog": "linear"},
			core.Obj{"id": "0007", "sets": float64(3), "sec": float64(45), "mode": "time"},
		}}},
		"week":      core.Obj{"1": "r1", "3": "r1", "5": "r1"},
		"dayPlan":   core.Obj{},
		"exWeights": core.Obj{"0001": core.Obj{"w": float64(20)}},
		"bodyweight": core.Arr{
			core.Obj{"d": "2026-07-01", "w": float64(78)},
			core.Obj{"d": "2026-07-20", "w": float64(78.5)},
		},
		"customEx": core.Arr{},
		"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-07-20", "name": "Full body A", "start": float64(1000), "end": float64(2701000), "vol": float64(600), "prs": core.Arr{},
			"entries": core.Arr{core.Obj{"id": "0001", "target": core.Obj{"sets": float64(3), "reps": float64(10), "weight": float64(20)},
				"sets": core.Arr{
					core.Obj{"w": float64(20), "r": float64(10), "done": true, "rpe": float64(9.5)},
					core.Obj{"w": float64(20), "r": float64(9), "done": true, "rpe": float64(10)},
					core.Obj{"w": float64(20), "r": float64(8), "done": true, "rpe": float64(10)},
				}}}},
		},
	}
	for k, v := range over {
		S[k] = v
	}
	return S
}

var customCarry = core.Obj{"id": "cx1", "n": "Sandbag carry", "bp": "back", "custom": true}

func TestThePipelineThreadsTheSlicesCustomNamesIntoValidation(t *testing.T) {
	p, err := coachpayload.Build(sampleState(core.Obj{"customEx": core.Arr{customCarry}}), coachpayload.Options{Handle: handle, Kind: "review"})
	if err != nil {
		t.Fatalf("%v", err)
	}
	answer := `{"coach_contract":1,"summary":"Sandbag work instead of the sit-up.","evidence":{"from":"2026-07-01","to":"2026-07-20","sessions":1},"changes":[{"id":"c1","type":"swap-exercise","target":{"routineId":"r1","exId":"0001"},"before":"0001","after":{"id":"cx1","sets":3,"reps":10},"why":"You asked for your own carry."}],"notes":[]}`
	a, _ := stub(answer)
	r := Run(Options{Adapter: a, Kind: "review", Payload: p})
	if !r.OK {
		t.Fatalf("%v", r)
	}
	if got := core.Str(core.Sub(core.Records(r.Result["changes"])[0], "after"), "name"); got != "Sandbag carry" {
		t.Fatalf("got %q", got)
	}
}

func TestAnAskActionThatSwapsInACustomExerciseIsNamed(t *testing.T) {
	p, err := coachpayload.Build(sampleState(core.Obj{"customEx": core.Arr{customCarry}}), coachpayload.Options{Handle: handle, Kind: "ask"})
	if err != nil {
		t.Fatalf("%v", err)
	}
	answer := `{"coach_contract":1,"answer":"Use your own carry instead of the sit-up.","actions":[{"type":"swap","routineId":"r1","exId":"0001","to":"cx1","why":"You asked for your own carry."}]}`
	a, _ := stub(answer)
	r := Run(Options{Adapter: a, Kind: "ask", Payload: p})
	if !r.OK {
		t.Fatalf("%v", r)
	}
	if r.Kind != "review" {
		t.Fatalf("got %q", r.Kind)
	}
	if got := core.Str(core.Sub(core.Records(r.Result["changes"])[0], "after"), "name"); got != "Sandbag carry" {
		t.Fatalf("got %q", got)
	}
}

// ---------- a plan that grew past the routine cap (review-routine-cap.test.js) ----------

func ex3(id string, sets, reps int) core.Obj {
	return core.Obj{"id": id, "sets": float64(sets), "reps": float64(reps)}
}

const capAnswer = `{"coach_contract":1,"nochange":false,"summary":"Your note says you do not have a leverage machine, and the Monday routine in your weekly schedule includes a lever triceps dip, so I propose swapping it for a cable exercise you have available.","evidence":{"from":"2026-07-20","to":"2026-09-24","sessions":23},"changes":[{"id":"c1","type":"swap-exercise","target":{"routineId":"mumgkckgrla1g","exId":"0591"},"before":"0591","after":{"id":"0194"},"why":"You said you do not have a leverage machine, and the Monday routine assigned in your week includes a lever overhand triceps dip. Cable overhead triceps extensions are in your available library and avoid the unavailable leverage machine."}],"notes":[]}`

func TestTheReportedSwapGoesThroughOnAPlanThatAlreadyHadRoutines(t *testing.T) {
	own := []core.Obj{
		{"id": "own-push", "name": "Push", "ex": core.Arr{ex3("0025", 3, 10), ex3("0047", 3, 10)}},
		{"id": "own-pull", "name": "Pull", "ex": core.Arr{ex3("0150", 3, 10), ex3("0160", 3, 10)}},
		{"id": "own-legs", "name": "Legs", "ex": core.Arr{ex3("0043", 3, 10), ex3("0085", 3, 10)}},
		{"id": "own-arms", "name": "Arms", "ex": core.Arr{ex3("0294", 3, 10), ex3("0334", 3, 10)}},
	}
	coach := []core.Obj{
		{"id": "mumgkckgrla1g", "name": "Upper A", "ex": core.Arr{ex3("0025", 3, 8), ex3("0591", 3, 10), ex3("0188", 3, 10)}},
		{"id": "mumgkckgrla2h", "name": "Lower A", "ex": core.Arr{ex3("0043", 3, 6), ex3("0085", 3, 10)}},
		{"id": "mumgkckgrla3i", "name": "Upper B", "ex": core.Arr{ex3("0047", 3, 10), ex3("0150", 3, 10), ex3("0285", 3, 10)}},
		{"id": "mumgkckgrla4j", "name": "Lower B", "ex": core.Arr{ex3("0032", 3, 5), ex3("0001", 3, 15)}},
	}
	routines := core.Arr{}
	for _, r := range append(append([]core.Obj{}, own...), coach...) {
		routines = append(routines, r)
	}
	S := core.Obj{
		"routines": routines,
		"week":     core.Obj{"1": core.Arr{"mumgkckgrla1g"}, "2": core.Arr{"mumgkckgrla2h"}, "4": core.Arr{"mumgkckgrla3i"}, "5": core.Arr{"mumgkckgrla4j"}},
		"workouts": core.Arr{
			core.Obj{"id": "w0", "d": "2026-11-17", "name": "Push", "entries": core.Arr{core.Obj{"id": "0025", "sets": core.Arr{core.Obj{"w": float64(60), "r": float64(8), "done": true}, core.Obj{"w": float64(60), "r": float64(8), "done": true}}}}},
			core.Obj{"id": "w1", "d": "2026-11-24", "name": "Push", "entries": core.Arr{core.Obj{"id": "0025", "sets": core.Arr{core.Obj{"w": float64(60), "r": float64(8), "done": true}, core.Obj{"w": float64(60), "r": float64(8), "done": true}}}}},
			core.Obj{"id": "w2", "d": "2026-12-01", "name": "Push", "entries": core.Arr{core.Obj{"id": "0025", "sets": core.Arr{core.Obj{"w": float64(60), "r": float64(8), "done": true}, core.Obj{"w": float64(60), "r": float64(8), "done": true}}}}},
		},
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": float64(1)},
			"profile": core.Obj{"goal": "strength", "daysPerWeek": float64(4), "equipment": core.Arr{"barbell", "dumbbell", "cable", "body weight"}},
		},
	}
	p, err := coachpayload.Build(S, coachpayload.Options{Handle: handle, Kind: "review", Note: "I do not have a leverage machine, what can replace it?"})
	if err != nil {
		t.Fatalf("%v", err)
	}
	if len(core.Records(core.Sub(p, "plan")["routines"])) != 8 {
		t.Fatalf("the lifter's four and the Coach's four, got %d", len(core.Records(core.Sub(p, "plan")["routines"])))
	}
	a, calls := stub(capAnswer)
	r := Run(Options{Adapter: a, Kind: "review", Payload: p})
	if !r.OK {
		t.Fatalf("%v", r.Errors)
	}
	if len(*calls) != 1 {
		t.Fatalf("a sound answer never needs the repair round, got %d", len(*calls))
	}
	changes := core.Records(r.Result["changes"])
	if len(changes) != 1 {
		t.Fatalf("got %v", changes)
	}
	c := changes[0]
	if core.Str(c, "type") != "swap-exercise" || core.Str(c, "routineName") != "Upper A" {
		t.Fatalf("got %v", c)
	}
	if core.Str(core.Sub(c, "after"), "id") != "0194" {
		t.Fatalf("got %v", c["after"])
	}
}
