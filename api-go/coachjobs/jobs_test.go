/*
	End-to-end through the real queue and the fixture provider — the only fake is the provider

itself. Every outcome the user can be shown is reachable here without an AI account.

The cases that drive HTTP routes from api/coach/routes.js are tested at the jobs function
underneath them instead: routes.js is a later unit.
*/
package coachjobs

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"app/coachadapters"
	"app/coachconfig"
	"app/coachkit"
	"app/coachlib"
	"app/coachpayload"
	"app/coachrun"
	"app/coachvalidate"
	"app/core"
)

func TestNoConsentNoJob(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-noconsent", sampleState(core.Obj{"coach": core.Obj{}}))
	if got := codeOf(t, enqueueErr(t, "u-noconsent", Options{Kind: "review"})); got != "consent" {
		t.Fatalf("code = %q, want consent", got)
	}
}

func TestOneJobPerProfileAtATime(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-single", sampleState())
	// Both enqueues in one locked block, as the JS runs them in one turn of the event loop: the
	// job's goroutine cannot start before the second one is refused.
	var second error
	withMu(func() {
		if _, err := Enqueue("u-single", Options{Kind: "review"}); err != nil {
			t.Fatal(err)
		}
		_, second = Enqueue("u-single", Options{Kind: "review"})
	})
	if got := codeOf(t, second); got != "busy" {
		t.Fatalf("code = %q, want busy", got)
	}
	settle(t, "u-single")
}

func TestTheDailyCapIsEnforcedAndReportedAsItsOwnFailure(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-cap", sampleState())
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 1.0, "instanceDaily": 0.0}})
	enqueue(t, "u-cap", Options{Kind: "review"})
	settle(t, "u-cap")
	if got := codeOf(t, enqueueErr(t, "u-cap", Options{Kind: "review"})); got != "cap" {
		t.Fatalf("code = %q, want cap", got)
	}
	var used float64
	withMu(func() { used = core.Num(CapState("u-cap"), "used") })
	if used != 1 {
		t.Fatalf("capState.used = %v, want 1", used)
	}
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 0.0}})
}

func TestAnAnswerThatStaysUnusableFailsCleanly(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-unusable", sampleState())
	t.Setenv("FIXTURE_MODE", "invalid")
	enqueue(t, "u-unusable", Options{Kind: "review"})
	s := settle(t, "u-unusable")
	t.Setenv("FIXTURE_MODE", "")
	last := lastHistory(t, "u-unusable")
	if core.Str(last, "outcome") != "failed" || core.Str(last, "errorClass") != "unusable" {
		t.Fatalf("last = %v, want failed/unusable", last)
	}
	if s["pending"] != nil {
		t.Fatal("nothing partial is ever left behind")
	}
}

func TestAProviderThatCrashesIsReportedNotRetried(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-crash", sampleState())
	t.Setenv("FIXTURE_MODE", "crash")
	enqueue(t, "u-crash", Options{Kind: "review"})
	settle(t, "u-crash")
	t.Setenv("FIXTURE_MODE", "")
	last := lastHistory(t, "u-crash")
	if core.Str(last, "outcome") != "failed" || core.Str(last, "errorClass") != "provider" {
		t.Fatalf("last = %v, want failed/provider", last)
	}
	var failed int
	withMu(func() {
		for _, h := range core.Records(core.List(ReadUser("u-crash"), "history")) {
			if core.Str(h, "outcome") == "failed" {
				failed++
			}
		}
	})
	if failed != 1 {
		t.Fatalf("%d failures, want exactly one attempt", failed)
	}
}

func TestAnExpiredProposalDisappearsOnRead(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-expire", sampleState())
	enqueue(t, "u-expire", Options{Kind: "review"})
	settle(t, "u-expire")
	withMu(func() {
		rec := ReadUser("u-expire")
		core.Sub(rec, "pending")["expiresAt"] = core.NowMs() - 1
		if err := writeUser("u-expire", rec); err != nil {
			t.Fatal(err)
		}
	})
	var s core.Obj
	withMu(func() { s = Status("u-expire") })
	if s["pending"] != nil {
		t.Fatal("the expired proposal is still held")
	}
	if got := core.Str(lastHistory(t, "u-expire"), "outcome"); got != "expired" {
		t.Fatalf("outcome = %q, want expired", got)
	}
}

func TestForgettingAProfileLeavesNoServerSideResidue(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-forget", sampleState())
	enqueue(t, "u-forget", Options{Kind: "review"})
	settle(t, "u-forget")
	withMu(func() {
		if err := ClearUser("u-forget"); err != nil {
			t.Fatal(err)
		}
	})
	var s core.Obj
	withMu(func() { s = Status("u-forget") })
	if s["pending"] != nil {
		t.Fatal("a proposal survived a forget")
	}
	if h := lastHistory(t, "u-forget"); h != nil {
		t.Fatalf("history = %v, want empty", h)
	}
}

func TestForgettingAProfileMidJobCancelsTheCallAtOnce(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	notified := make(chan string, 4)
	SetProposalHook(func(uid string, pending core.Obj) { notified <- uid })
	defer SetProposalHook(nil)

	uid := "u-forget-live"
	writeState(t, dir, uid, sampleState())
	enqueue(t, uid, Options{Kind: "review"})
	p.until(t, 1)
	var state string
	withMu(func() { state = core.Str(core.Sub(Status(uid), "job"), "state") })
	if state != "running" {
		t.Fatalf("job state = %q, want running", state)
	}

	before := len(coachLog(t))
	t0 := time.Now()
	withMu(func() {
		if err := ClearUser(uid); err != nil {
			t.Fatal(err)
		}
	})
	var s core.Obj
	withMu(func() { s = Status(uid) })
	if s["job"] != nil {
		t.Fatal("the record still shows a job after the forget")
	}
	// The provider is never answered: the call goes with the record, so the job drains now rather
	// than when the provider gets round to it or the ten-minute timeout does.
	logged(t, before+1)
	if took := time.Since(t0); took > 5*time.Second {
		t.Fatalf("drained in %v", took)
	}
	p.until(t, 0)
	log := coachLog(t)
	line, _ := log[len(log)-1].(core.Obj)
	if core.Str(line, "outcome") != "failed" || core.Str(line, "errorClass") != "forgotten" {
		t.Fatalf("log line = %v, want failed/forgotten", line)
	}
	withMu(func() {
		if ReadUser(uid)["pending"] != nil {
			t.Fatal("nothing may be held for someone who asked to be forgotten")
		}
		if h := core.List(ReadUser(uid), "history"); len(h) != 0 {
			t.Fatalf("history = %v, the record must not be recreated", h)
		}
		if used := core.Num(CapState(uid), "used"); used != 1 {
			t.Fatalf("capState.used = %v, want 1", used)
		}
	})
	if len(notified) != 0 {
		t.Fatal("nobody is told about a forgotten job")
	}

	// Single-flight went with the job: the profile can ask again straight away.
	enqueue(t, uid, Options{Kind: "review"})
	p.until(t, 1)
	p.answer(noChange)
	settle(t, uid)
	if got := core.Str(lastHistory(t, uid), "outcome"); got != "nochange" {
		t.Fatalf("outcome = %q, want nochange", got)
	}
}

func TestALateAnswerAfterAForgetHasNobodyToBelongTo(t *testing.T) {
	// A spawned runtime cannot be cancelled (the abort means nothing to a child process): it runs
	// to its answer, which then has nobody to belong to. Answered after the forget, it is the same
	// seam.
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	notified := make(chan string, 4)
	SetProposalHook(func(uid string, pending core.Obj) { notified <- uid })
	defer SetProposalHook(nil)

	uid := "u-forget-spawned"
	writeState(t, dir, uid, sampleState())
	enqueue(t, uid, Options{Kind: "review"})
	p.until(t, 1)
	withMu(func() {
		if err := ClearUser(uid); err != nil {
			t.Fatal(err)
		}
	})
	p.answer(noChange)
	deadline := time.Now().Add(20 * time.Second)
	for {
		if line := logFor(t, uid); line != nil || time.Now().After(deadline) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	withMu(func() {
		if ReadUser(uid)["pending"] != nil {
			t.Fatal("the proposal is not held for someone who asked to be forgotten")
		}
		if h := core.List(ReadUser(uid), "history"); len(h) != 0 {
			t.Fatalf("history = %v, want empty", h)
		}
	})
	if len(notified) != 0 {
		t.Fatal("nobody is told about it")
	}
}

func logFor(t *testing.T, uid string) core.Obj {
	t.Helper()
	for _, e := range core.Records(coachLog(t)) {
		if core.Str(e, "uid") == uid {
			return e
		}
	}
	return nil
}

func TestForgettingAProfileWhoseJobIsStillQueuedDropsIt(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	// Two other profiles hold both execution slots, so the third waits.
	for _, u := range []string{"u-slot-1", "u-slot-2"} {
		writeState(t, dir, u, sampleState())
		enqueue(t, u, Options{Kind: "review"})
	}
	p.until(t, 2)
	uid := "u-forget-queued"
	writeState(t, dir, uid, sampleState())
	enqueue(t, uid, Options{Kind: "review"})
	var state string
	withMu(func() { state = core.Str(core.Sub(Status(uid), "job"), "state") })
	if state != "queued" {
		t.Fatalf("job state = %q, want queued", state)
	}
	withMu(func() {
		if err := ClearUser(uid); err != nil {
			t.Fatal(err)
		}
	})
	p.answer(noChange)
	settle(t, "u-slot-1")
	settle(t, "u-slot-2")
	time.Sleep(200 * time.Millisecond) // a job still queued would have started by now
	if got := p.seenCount(); got != 2 {
		t.Fatalf("%d payloads reached the provider, want 2: the forgotten one never left", got)
	}
	var s core.Obj
	withMu(func() { s = Status(uid) })
	if s["job"] != nil {
		t.Fatal("the forgotten profile still has a job")
	}
	if h := lastHistory(t, uid); h != nil {
		t.Fatalf("history = %v, want empty", h)
	}

	// Single-flight was released with the job, so the profile can ask again.
	enqueue(t, uid, Options{Kind: "review"})
	p.until(t, 1)
	p.answer(noChange)
	settle(t, uid)
	if got := core.Str(lastHistory(t, uid), "outcome"); got != "nochange" {
		t.Fatalf("outcome = %q, want nochange", got)
	}
}

func TestConsentWithdrawnOrTheCoachSwitchedOffWhileAJobWaits(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	for _, u := range []string{"u-slot-3", "u-slot-4"} {
		writeState(t, dir, u, sampleState())
		enqueue(t, u, Options{Kind: "review"})
	}
	p.until(t, 2)
	writeState(t, dir, "u-revoked", sampleState())
	writeState(t, dir, "u-switched-off", sampleState())
	enqueue(t, "u-revoked", Options{Kind: "review"})
	enqueue(t, "u-switched-off", Options{Kind: "review"})

	// Consent gone from the synced state — no forget call, so the record itself stays and says what
	// happened. Then the admin switches the Coach off before a slot frees.
	writeState(t, dir, "u-revoked", sampleState(core.Obj{"coach": core.Obj{}}))
	saveCfg(t, core.Obj{"enabled": false})
	p.answer(noChange)
	settle(t, "u-revoked")
	settle(t, "u-switched-off")
	if got := p.seenCount(); got != 2 {
		t.Fatalf("%d payloads reached the provider, want 2: neither queued job left", got)
	}
	revoked := lastHistory(t, "u-revoked")
	if core.Str(revoked, "outcome") != "failed" || core.Str(revoked, "errorClass") != "consent" {
		t.Fatalf("revoked = %v, want failed/consent", revoked)
	}
	off := lastHistory(t, "u-switched-off")
	if core.Str(off, "outcome") != "failed" || core.Str(off, "errorClass") != "off" {
		t.Fatalf("switched off = %v, want failed/off", off)
	}
	saveCfg(t, core.Obj{"enabled": true})
}

func TestAPayloadBiggerThanAnyRealHistoryIsRefusedBeforeTheProviderIsCalled(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	uid := "u-toolarge"
	S := sampleState()
	routines := make(core.Arr, 0, 4000)
	for i := 0; i < 4000; i++ {
		routines = append(routines, core.Obj{
			"id": "r" + core.JSNumber(float64(i)), "name": "Routine " + core.JSNumber(float64(i)),
			"emoji": "💪", "prog": "linear",
			"ex": core.Arr{
				core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "weight": 20.0},
				core.Obj{"id": "0007", "sets": 3.0, "sec": 45.0, "mode": "time"},
			},
		})
	}
	S["routines"] = routines
	if size := coachpayload.SizeChars(buildPayload(t, S, "review")); size <= coachpayload.MaxPayloadChars {
		t.Fatalf("payload of %d characters, want over %d", size, coachpayload.MaxPayloadChars)
	}
	writeState(t, dir, uid, S)
	before := len(coachLog(t))
	enqueue(t, uid, Options{Kind: "review"})
	settle(t, uid)
	if got := p.seenCount(); got != 0 {
		t.Fatalf("%d payloads reached the provider, want none", got)
	}
	last := lastHistory(t, uid)
	if core.Str(last, "outcome") != "failed" || core.Str(last, "errorClass") != "toolarge" {
		t.Fatalf("last = %v, want failed/toolarge", last)
	}
	// The admin's log says how big, and nothing of what was in it.
	log := coachLog(t)
	if len(log) <= before {
		t.Fatal("no log line")
	}
	line, _ := log[len(log)-1].(core.Obj)
	detail := core.Str(line, "detail")
	if !strings.HasPrefix(detail, "payload of ") || !strings.HasSuffix(detail, "k characters") {
		t.Fatalf("detail = %q", detail)
	}

	// The ordinary state next to it still goes out.
	writeState(t, dir, "u-toolarge-ok", sampleState())
	enqueue(t, "u-toolarge-ok", Options{Kind: "review"})
	p.until(t, 1)
	p.answer(noChange)
	settle(t, "u-toolarge-ok")
	if got := core.Str(lastHistory(t, "u-toolarge-ok"), "outcome"); got != "nochange" {
		t.Fatalf("outcome = %q, want nochange", got)
	}
}

func TestAJobInterruptedByARestartIsReportedAsFailed(t *testing.T) {
	tempData(t)
	uid := "u-restart"
	if err := os.MkdirAll(coachDir(), 0o700); err != nil {
		t.Fatal(err)
	}
	rec := core.Obj{"current": core.Obj{"id": "j1", "kind": "review", "state": "running", "startedAt": core.NowMs() - 60000}, "history": core.Arr{}}
	raw, _ := core.Marshal(rec)
	if err := os.WriteFile(filepath.Join(coachDir(), uid+".json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	withMu(func() { RecoverOnBoot() })
	var s core.Obj
	withMu(func() { s = Status(uid) })
	if s["job"] != nil {
		t.Fatal("an interrupted job is still shown as running")
	}
	if got := core.Str(lastHistory(t, uid), "errorClass"); got != "restart" {
		t.Fatalf("errorClass = %q, want restart", got)
	}
}

func TestThePlanFingerprintMovesWhenThePlanDoes(t *testing.T) {
	plan := coachpayload.CanonicalPlan(core.Obj{"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0}}}}, "week": core.Obj{"1": "r1"}})
	same := coachpayload.CanonicalPlan(core.Obj{"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "weight": 0.0}}}}, "week": core.Obj{"1": "r1"}})
	moved := coachpayload.CanonicalPlan(core.Obj{"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{core.Obj{"id": "0001", "sets": 4.0, "reps": 10.0}}}}, "week": core.Obj{"1": "r1"}})
	if coachkit.HashPlan(plan) != coachkit.HashPlan(same) {
		t.Fatal("the same plan hashed differently")
	}
	if coachkit.HashPlan(plan) == coachkit.HashPlan(moved) {
		t.Fatal("a moved plan hashed the same")
	}
}

func TestTheFingerprintCoversEveryFieldCanonicalPlanReports(t *testing.T) {
	// canonicalPlan learned repsMax, bodyweight and side when the payload did; hashPlan kept hashing
	// the pre-1.2.4 list and a rep ceiling raised by hand read as "plan untouched".
	of := func(ex core.Obj) core.Obj {
		return coachpayload.CanonicalPlan(core.Obj{
			"routines": core.Arr{core.Obj{"id": "r1", "name": "A", "ex": core.Arr{ex}}},
			"week":     core.Obj{"1": "r1"},
		})
	}
	base := core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "repsMin": 8.0, "repsMax": 20.0, "bodyweight": true}
	h := coachkit.HashPlan(of(base))
	if h != coachkit.HashPlan(of(core.Clone(base))) {
		t.Fatal("the same plan hashed differently")
	}
	for _, field := range []struct {
		key   string
		value any
	}{{"repsMax", 25.0}, {"bodyweight", false}, {"side", true}} {
		moved := core.Clone(base)
		moved[field.key] = field.value
		if h == coachkit.HashPlan(of(moved)) {
			t.Fatalf("%s must move the fingerprint", field.key)
		}
	}
}

func TestAReviewJobProducesACheckedChangeSet(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-review", sampleState())
	enqueue(t, "u-review", Options{Kind: "review"})
	s := settle(t, "u-review")

	if got := core.Str(lastHistory(t, "u-review"), "outcome"); got != "ready" {
		t.Fatalf("outcome = %q, want ready", got)
	}
	pending := core.Sub(s, "pending")
	if pending == nil {
		t.Fatal("no proposal is held for the user")
	}
	if _, ok := pending["unvalidated"]; ok {
		t.Fatal("the unvalidated seam is not closed")
	}
	changes := core.Records(core.List(pending, "changes"))
	if len(changes) == 0 {
		t.Fatal("no real changes")
	}
	types := map[string]bool{}
	for _, typ := range coachvalidate.ChangeTypes {
		types[typ] = true
	}
	for _, c := range changes {
		if !types[core.Str(c, "type")] {
			t.Fatalf("change type %q is not on the closed list", core.Str(c, "type"))
		}
		if core.Str(c, "why") == "" {
			t.Fatal("a change without its evidence")
		}
	}
	want := coachkit.HashPlan(coachpayload.CanonicalPlan(ReadState("u-review")))
	if got := core.Str(pending, "planHash"); got != want {
		t.Fatalf("planHash = %q, want %q", got, want)
	}
}

func TestACreateJobProducesABundleTheClientCanMerge(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-create", sampleState())
	enqueue(t, "u-create", Options{Kind: "create"})
	s := settle(t, "u-create")

	if got := core.Str(lastHistory(t, "u-create"), "outcome"); got != "ready" {
		t.Fatalf("outcome = %q, want ready", got)
	}
	pending := core.Sub(s, "pending")
	bundle := core.Sub(pending, "bundle")
	if core.Num(bundle, "opengym_plan") != 1 {
		t.Fatalf("bundle = %v", bundle)
	}
	routines := core.Records(core.List(bundle, "routines"))
	if len(routines) == 0 {
		t.Fatal("no routines")
	}
	ids := 0
	for _, r := range routines {
		for _, e := range core.Records(core.List(r, "ex")) {
			ids++
			if id := core.Str(e, "id"); !coachlib.LibraryHas(id) {
				t.Fatalf("invented exercise %q reached the plan", id)
			}
		}
	}
	if ids == 0 {
		t.Fatal("no exercises")
	}
	if got := core.Num(pending, "iteration"); got != 1 {
		t.Fatalf("iteration = %v, want 1", got)
	}
}

func TestAWellFormedAnswerNamingAnUnknownExerciseIsRefused(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-ghostex", sampleState())
	t.Setenv("FIXTURE_MODE", "unknown-exercise")
	enqueue(t, "u-ghostex", Options{Kind: "review"})
	s := settle(t, "u-ghostex")
	t.Setenv("FIXTURE_MODE", "")

	last := lastHistory(t, "u-ghostex")
	if core.Str(last, "outcome") != "failed" || core.Str(last, "errorClass") != "unusable" {
		t.Fatalf("last = %v, want failed/unusable", last)
	}
	if s["pending"] != nil {
		t.Fatal("nothing partial is ever left behind")
	}
}

func TestTheOneRepairRoundRescuesAnAnswerTheValidatorRejected(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-repair", sampleState())
	t.Setenv("FIXTURE_MODE", "invalid-then-valid")
	enqueue(t, "u-repair", Options{Kind: "review"})
	s := settle(t, "u-repair")
	t.Setenv("FIXTURE_MODE", "")

	if got := core.Str(lastHistory(t, "u-repair"), "outcome"); got != "ready" {
		t.Fatalf("outcome = %q, want ready: the second attempt is accepted", got)
	}
	if len(core.Records(core.List(core.Sub(s, "pending"), "changes"))) == 0 {
		t.Fatal("no changes in the rescued answer")
	}
	var failed int
	withMu(func() {
		for _, h := range core.Records(core.List(ReadUser("u-repair"), "history")) {
			if core.Str(h, "outcome") == "failed" {
				failed++
			}
		}
	})
	if failed != 0 {
		t.Fatal("the user never sees the first attempt")
	}
}

func TestNothingToChangeKeepsTheReasonItGave(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-nochange", sampleState())
	t.Setenv("FIXTURE_MODE", "nochange")
	enqueue(t, "u-nochange", Options{Kind: "review"})
	s := settle(t, "u-nochange")
	t.Setenv("FIXTURE_MODE", "")

	last := lastHistory(t, "u-nochange")
	if core.Str(last, "outcome") != "nochange" {
		t.Fatalf("outcome = %q, want nochange", core.Str(last, "outcome"))
	}
	if s["pending"] != nil {
		t.Fatal("an empty proposal screen is not an outcome")
	}
	if !strings.Contains(strings.ToLower(core.Str(last, "reading")), "keep logging") {
		t.Fatalf("reading = %q, the reason must survive the job", core.Str(last, "reading"))
	}
}

func TestARefineCarriesThePlanItIsRefiningAndCountsTheIteration(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-refine", sampleState())
	enqueue(t, "u-refine", Options{Kind: "create"})
	first := core.Sub(settle(t, "u-refine"), "pending")
	if got := core.Num(first, "iteration"); got != 1 {
		t.Fatalf("iteration = %v, want 1", got)
	}
	if core.Sub(first, "bundle") == nil {
		t.Fatal("the first job held no plan to refine")
	}

	enqueue(t, "u-refine", Options{Kind: "create", Refine: "More upper body, fewer days."})
	second := core.Sub(settle(t, "u-refine"), "pending")
	if core.Sub(second, "bundle") == nil {
		t.Fatal("the refine held no plan")
	}
	if got := core.Num(second, "iteration"); got != 2 {
		t.Fatalf("iteration = %v, want 2", got)
	}
}

func TestARefineShowsTheProviderThePlanItIsRefining(t *testing.T) {
	// jobs.test.js reads this off the fixture's "basedOn" line. The fixture in this port answers
	// that line for every create (see the report: core.Sub's nil object counts as truthy there), so
	// the seam is pinned where it is observable instead: the payload that reached the provider.
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	uid := "u-refine-payload"
	writeState(t, dir, uid, sampleState())
	withMu(func() {
		if _, err := patchUser(uid, core.Obj{"pending": core.Obj{
			"id": "j0", "kind": "create", "iteration": 1,
			"bundle": core.Obj{"opengym_plan": 1.0, "name": "Held plan"},
		}}); err != nil {
			t.Fatal(err)
		}
	})
	enqueue(t, uid, Options{Kind: "create", Refine: "More upper body."})
	p.until(t, 1)
	body := p.body(0)
	// Answer with the fixture's own plan for exactly this prompt: the point here is the request,
	// and a valid answer is what lets the job end.
	messages := core.Records(core.List(body, "messages"))
	answer := `{"coach_contract":1,"nochange":true}`
	if len(messages) > 1 {
		answer = coachadapters.Fixture{}.Invoke(coachadapters.InvokeOpts{Prompt: core.Str(messages[1], "content")}).Text
	}
	p.answer(answer)
	settle(t, uid)

	var sent string
	if len(messages) > 1 {
		sent = core.Str(messages[1], "content")
	}
	if !strings.Contains(sent, `"previous":{"name":"Held plan","opengym_plan":1}`) {
		t.Fatalf("the refine did not carry the plan it refines: %s", sent)
	}
	if !strings.Contains(sent, `"text":"More upper body."`) {
		t.Fatalf("the refine text did not ride along: %s", sent)
	}
}

func TestTheAdminTestRunCompletesARoundTripWithoutAUserToSpend(t *testing.T) {
	tempData(t)
	var r core.Obj
	withMu(func() { r = TestRun() })
	if !core.Truthy(r["ok"]) {
		t.Fatalf("testRun = %v", r)
	}
	if got := core.Str(r, "version"); got != "fixture" {
		t.Fatalf("version = %q, want fixture", got)
	}
}

func TestAJobIsRefusedWhenThePrivilegeDropCannotBePerformed(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-priv", sampleState())
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{Why: "no `coach` user exists in this image"})
	defer coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	if got := codeOf(t, enqueueErr(t, "u-priv", Options{Kind: "review"})); got != "unprivileged" {
		t.Fatalf("code = %q, want unprivileged", got)
	}
}

func TestTheAdminTestRunAnswersToTheSamePrivilegeGate(t *testing.T) {
	tempData(t)
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{Why: "no `coach` user exists in this image"})
	defer coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	var r core.Obj
	withMu(func() { r = TestRun() })
	if core.Truthy(r["ok"]) {
		t.Fatalf("testRun = %v, want a refusal", r)
	}
	want := "Coach jobs are disabled: no `coach` user exists in this image"
	if got := core.Str(r, "error"); got != want {
		t.Fatalf("error = %q, want %q", got, want)
	}
}

func TestAnHTTPSProviderIsNotRefusedForLackingAPrivilegeDrop(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{Why: "no `coach` user exists in this image"})
	defer coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})

	uid := "u-https"
	writeState(t, dir, uid, sampleState())
	enqueue(t, uid, Options{Kind: "review"})
	p.until(t, 1)
	p.answer(`{"coach_contract":1,"nochange":true,"reading":"Steady as she goes."}`)
	s := settle(t, uid)
	if s["job"] != nil {
		t.Fatal("job still running")
	}
	last := lastHistory(t, uid)
	if core.Str(last, "outcome") != "nochange" || core.Str(last, "reading") != "Steady as she goes." {
		t.Fatalf("last = %v", last)
	}
	line := logFor(t, uid)
	if core.Str(line, "outcome") != "nochange" {
		t.Fatalf("log line = %v", line)
	}

	// And the same host refuses a runtime-backed provider, so the gate itself is intact.
	saveCfg(t, core.Obj{"provider": "fixture"})
	writeState(t, dir, "u-https-2", sampleState())
	if got := codeOf(t, enqueueErr(t, "u-https-2", Options{Kind: "review"})); got != "unprivileged" {
		t.Fatalf("code = %q, want unprivileged", got)
	}
}

func TestANoteIsTruncatedToTheAdminsConfiguredMax(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	saveCfg(t, core.Obj{"maxMessageLen": 2500.0})
	uid := "u-note-len"
	writeState(t, dir, uid, sampleState())
	enqueue(t, uid, Options{Kind: "review", Note: strings.Repeat("x", 3000)})
	p.until(t, 1)
	p.answer(noChange)
	settle(t, uid)

	messages := core.Records(core.List(p.body(0), "messages"))
	if len(messages) < 2 {
		t.Fatalf("messages = %v", messages)
	}
	content := core.Str(messages[1], "content")
	at := strings.Index(content, `"userNote":"`)
	if at < 0 {
		t.Fatal("the note did not ride in the payload")
	}
	rest := content[at+len(`"userNote":"`):]
	end := strings.IndexByte(rest, '"')
	if end != 2500 {
		t.Fatalf("the note kept %d characters, want the admin's 2500", end)
	}
}

func TestAJobSendsTheAdminsConfiguredOutputCap(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	saveCfg(t, core.Obj{"maxOutputTokens": 48000.0})
	uid := "u-max-output"
	writeState(t, dir, uid, sampleState())
	enqueue(t, uid, Options{Kind: "review"})
	p.until(t, 1)
	p.answer(noChange)
	settle(t, uid)
	if got := core.Num(p.body(0), "max_tokens"); got != 48000 {
		t.Fatalf("max_tokens = %v, want the configured 48000", got)
	}
}

func TestAJobThatWaitedAnswersToTheGateForTheProviderItActuallyRunsOn(t *testing.T) {
	dir := tempData(t)
	p := newHolding(t)
	p.use(t)
	uids := []string{"u-late-1", "u-late-2", "u-late-3"}
	for _, uid := range uids {
		writeState(t, dir, uid, sampleState())
	}
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{Why: "no `coach` user exists in this image"})
	defer coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	for _, uid := range uids {
		enqueue(t, uid, Options{Kind: "review"})
	}
	// Both slots are on the provider (in Node, enqueue's jobs are already past their first await).
	p.until(t, 2)
	var state string
	withMu(func() { state = core.Str(core.Sub(Status("u-late-3"), "job"), "state") })
	if state != "queued" {
		t.Fatalf("the third job is %q, want queued behind the two running", state)
	}
	saveCfg(t, core.Obj{"provider": "fixture"})
	p.answer(noChange)
	for _, uid := range uids {
		settle(t, uid)
	}
	if got := core.Str(lastHistory(t, "u-late-1"), "outcome"); got != "nochange" {
		t.Fatalf("u-late-1 = %q; the job already running on the HTTPS provider must finish", got)
	}
	last := lastHistory(t, "u-late-3")
	if core.Str(last, "outcome") != "failed" || core.Str(last, "errorClass") != "unprivileged" {
		t.Fatalf("u-late-3 = %v, want failed/unprivileged", last)
	}
	line := logFor(t, "u-late-3")
	if got := core.Str(line, "detail"); got != "Coach jobs are disabled: no `coach` user exists in this image" {
		t.Fatalf("detail = %q", got)
	}
}

func TestAJobRefusedByThePrivilegeGateDoesNotBindTheInstanceCredential(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-priv-bind", sampleState())
	prev := core.Clone(coachconfig.Load())
	blob, err := coachconfig.Encrypt(core.Obj{"token": "tok-instance"})
	if err != nil {
		t.Fatal(err)
	}
	saveCfg(t, core.Obj{
		"provider": "claude", "authMode": "instance", "boundUid": core.Obj{},
		"auth": core.Obj{"claude": core.Obj{"type": "cli-token", "account": "owner@example.test", "data": blob}},
	})
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{Why: "no `coach` user exists in this image"})
	defer coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	if got := codeOf(t, enqueueErr(t, "u-priv-bind", Options{Kind: "review"})); got != "unprivileged" {
		t.Fatalf("code = %q, want unprivileged", got)
	}
	if bound := coachconfig.BoundUidFor(coachconfig.Load(), ""); bound != "" {
		t.Fatalf("boundUid = %q: the refused profile took the credential", bound)
	}
	// Not vacuous: this is a credential that binds on spend.
	withMu(func() { coachconfig.BindInstanceCredential("u-priv-bind") })
	if bound := coachconfig.BoundUidFor(coachconfig.Load(), ""); bound != "u-priv-bind" {
		t.Fatalf("boundUid = %q, want u-priv-bind", bound)
	}
	saveCfg(t, core.Obj{"provider": prev["provider"], "authMode": prev["authMode"],
		"boundUid": prev["boundUid"], "auth": prev["auth"]})
}

func TestAFailedProviderCallSaysWhatWentWrong(t *testing.T) {
	dir := tempData(t)
	writeState(t, dir, "u-failure-line", sampleState())
	t.Setenv("FIXTURE_MODE", "crash")
	enqueue(t, "u-failure-line", Options{Kind: "review"})
	s := settle(t, "u-failure-line")
	t.Setenv("FIXTURE_MODE", "")

	last := lastHistory(t, "u-failure-line")
	if core.Str(last, "outcome") != "failed" || core.Str(last, "errorClass") != "provider" {
		t.Fatalf("last = %v, want failed/provider", last)
	}
	want := coachkit.UserMessage["provider"]
	if got := core.Str(last, "message"); got != want {
		t.Fatalf("record message = %q, want %q", got, want)
	}
	polled := core.Sub(s, "last")
	if got := core.Str(polled, "message"); got != want {
		t.Fatalf("poll message = %q, want %q", got, want)
	}
	if _, ok := polled["detail"]; ok {
		t.Fatal("the provider detail never rides on the user poll")
	}
	line := coachLog(t)
	entry, _ := line[len(line)-1].(core.Obj)
	if got := core.Str(entry, "message"); got != want {
		t.Fatalf("log message = %q", got)
	}
	if detail := core.Str(entry, "detail"); !strings.Contains(detail, "fixture: simulated crash") {
		t.Fatalf("log detail = %q, the reason is not kept", detail)
	}
}

func TestWhyUnusableNamesTheBrokenRuleWithoutQuotingThePlan(t *testing.T) {
	if got := WhyUnusable(nil); got != "" {
		t.Fatalf("WhyUnusable(nil) = %q", got)
	}
	why := WhyUnusable([]string{
		`routines[0].ex[1].id "0009" needs equipment the user does not have`,
		"routines[1].name is required",
	})
	if !strings.Contains(why, "needs equipment") || !strings.Contains(why, "routines[1].name is required") {
		t.Fatalf("why = %q", why)
	}
	if strings.Contains(why, "0009") {
		t.Fatalf("why = %q: quoted values are cut out", why)
	}
}

func TestRemoveAccountTakesTheCoachRecordWithIt(t *testing.T) {
	dir := tempData(t)
	uid := "u-deleted"
	writeState(t, dir, uid, sampleState())
	saveCfg(t, core.Obj{"community": true})
	withMu(func() { SetShare(uid, true) })
	if _, err := os.Stat(userFile(uid)); err != nil {
		t.Fatal("the record was not written")
	}

	// A job already in flight (its `current` is on disk and its goroutine has the slot), so the
	// in-memory side is exercised too.
	notified := make(chan string, 4)
	SetProposalHook(func(u string, pending core.Obj) { notified <- u })
	defer SetProposalHook(nil)
	var before int
	core.DB = core.Obj{"users": core.Arr{core.Obj{"id": uid}}, "creds": core.Arr{}, "subs": core.Arr{}, "invites": core.Arr{}}
	withMu(func() {
		if _, err := Enqueue(uid, Options{Kind: "review"}); err != nil {
			t.Fatal(err)
		}
		before = forgetSeq[uid]
		if err := core.RemoveAccount(uid); err != nil {
			t.Fatal(err)
		}
	})
	if _, err := os.Stat(userFile(uid)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("their Coach record is gone")
	}
	withMu(func() {
		if IsSharing(uid) {
			t.Fatal("their compare-with-others switch survived")
		}
		if forgetSeq[uid] == before {
			t.Fatal("the in-memory record of the job was not dropped")
		}
	})
	settle(t, uid)
	if h := lastHistory(t, uid); h != nil {
		t.Fatalf("history = %v; the job wrote into a deleted profile", h)
	}
	if len(notified) != 0 {
		t.Fatal("nobody is notified about a deleted profile's job")
	}
}
