/*
The scheduled-review cases of api/test/coach-limits.test.js: a review reads a batch of workouts
once, an answer the model was paid for counts as the review even when it was unusable, and a
proposal nobody answered is not replaced.

Ported from api/test/coach-limits.test.js.
*/
package coachcadence

import (
	"testing"

	"app/coachjobs"
	"app/core"
)

// newWorkout is the JS test's newWorkout: dated today, ending a second past now, so it is after any
// review that has just finished.
func newWorkout(id string) core.Obj {
	now := core.NowMs()
	first, _ := core.List(sampleState(), "workouts")[0].(core.Obj)
	w := core.Clone(first)
	w["id"] = id
	w["d"] = core.JSSlice(core.ISO(now), 10)
	w["start"] = now - 60000
	w["end"] = now + 1000
	return w
}

func pushWorkout(S core.Obj, id string) {
	S["workouts"] = append(core.List(S, "workouts"), newWorkout(id))
}

func scheduledState() core.Obj {
	S := sampleState()
	coachOf(S)["cadence"] = core.Obj{"everyWorkouts": 1.0}
	coachOf(S)["cadenceFor"] = "fixture|"
	return S
}

func jobNow(t *testing.T, uid string) any {
	t.Helper()
	var job any
	withMu(func() { job = coachjobs.Status(uid)["job"] })
	return job
}

func TestAScheduledReviewReadsABatchOfWorkoutsOnceNotOncePerTick(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	uid := "u-cadence"
	S := scheduledState()
	writeState(t, dir, uid, S)
	t.Setenv("FIXTURE_MODE", "nochange")

	tickNow(t, uid)
	if jobNow(t, uid) == nil {
		t.Fatal("the first tick queues a review")
	}
	tickNow(t, uid)
	settle(t, uid)
	last := lastHistory(t, uid)
	if core.Str(last, "outcome") != "nochange" || core.Str(last, "trigger") != "scheduled" {
		t.Fatalf("last = %v, want a scheduled nochange", last)
	}

	// The phone never opened, so lastReview in the synced state is still unset — and the same
	// workout must not be reviewed again on every tick until the daily cap is gone.
	tickNow(t, uid)
	tickNow(t, uid)
	tickNow(t, uid)
	if jobNow(t, uid) != nil {
		t.Fatal("the same workout was reviewed twice")
	}
	if n := historyLen(t, uid); n != 1 {
		t.Fatalf("history = %d lines, want 1", n)
	}
	if used := capUsed(t, uid); used != 1 {
		t.Fatalf("cap used = %v, want 1", used)
	}

	// A new workout is new news.
	pushWorkout(S, "w2")
	writeState(t, dir, uid, S)
	tickNow(t, uid)
	if jobNow(t, uid) == nil {
		t.Fatal("a fresh workout is due")
	}
	settle(t, uid)
	if n := historyLen(t, uid); n != 2 {
		t.Fatalf("history = %d lines, want 2", n)
	}
}

func TestAWorkoutThePhoneDatedTomorrowIsNotReReadOnceCovered(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	uid := "u-cadence-tz"
	// The phone stamps `d` in its own timezone: a morning session in Tokyo already carries
	// tomorrow's date by the server's UTC clock. Its `end` is on the clock the review is timed on.
	S := scheduledState()
	now := core.NowMs()
	ahead := newWorkout("w-ahead")
	ahead["d"] = core.JSSlice(core.ISO(now+86400000), 10)
	ahead["start"] = now - 45*60000
	ahead["end"] = now - 60000
	S["workouts"] = append(core.List(S, "workouts"), ahead)
	writeState(t, dir, uid, S)
	t.Setenv("FIXTURE_MODE", "nochange")

	tickNow(t, uid)
	settle(t, uid)
	if got := core.Str(lastHistory(t, uid), "outcome"); got != "nochange" {
		t.Fatalf("last outcome = %q, want nochange", got)
	}
	tickNow(t, uid)
	if jobNow(t, uid) != nil {
		t.Fatal("the review already read that workout, whatever date the phone gave it")
	}
	if n := historyLen(t, uid); n != 1 {
		t.Fatalf("history = %d lines, want 1", n)
	}
}

func TestAnAnswerTheModelWasPaidForCountsAsTheReviewEvenWhenUnusable(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	uid := "u-cadence-unusable"
	S := scheduledState()
	writeState(t, dir, uid, S)

	t.Setenv("FIXTURE_MODE", "invalid")
	tickNow(t, uid)
	settle(t, uid)
	last := lastHistory(t, uid)
	if core.Str(last, "outcome") != "failed" || core.Str(last, "errorClass") != "unusable" {
		t.Fatalf("last = %v, want a failed unusable", last)
	}
	tickNow(t, uid)
	if jobNow(t, uid) != nil {
		t.Fatal("the model read those workouts; sending them again pays twice")
	}
	if used := capUsed(t, uid); used != 1 {
		t.Fatalf("cap used = %v, want 1", used)
	}

	// A call that never reached the model read nothing, so the same workouts are asked about again.
	t.Setenv("FIXTURE_MODE", "crash")
	pushWorkout(S, "w2")
	writeState(t, dir, uid, S)
	tickNow(t, uid)
	settle(t, uid)
	if got := core.Str(lastHistory(t, uid), "errorClass"); got != "provider" {
		t.Fatalf("errorClass = %q, want provider", got)
	}
	tickNow(t, uid)
	if jobNow(t, uid) == nil {
		t.Fatal("a provider that fell over is retried on the next tick")
	}
	settle(t, uid)
}

func TestAProposalNobodyHasAnsweredIsNotReplacedByTheNextScheduledReview(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	uid := "u-cadence-pending"
	S := scheduledState()
	writeState(t, dir, uid, S)

	tickNow(t, uid)
	first := settle(t, uid)
	if got := core.Str(lastHistory(t, uid), "outcome"); got != "ready" {
		t.Fatalf("outcome = %q, want ready", got)
	}
	pending := core.Sub(first, "pending")
	if pending == nil {
		t.Fatal("a proposal is waiting")
	}
	// Nobody asked for it, so the phone app (no web push) is told by the status it reads.
	if core.Str(pending, "trigger") != "scheduled" || core.Str(core.Sub(first, "last"), "trigger") != "scheduled" {
		t.Fatalf("the proposal is not marked scheduled: %v", first)
	}

	pushWorkout(S, "w2")
	writeState(t, dir, uid, S)
	tickNow(t, uid)
	if jobNow(t, uid) != nil {
		t.Fatal("a review ran while the proposal is unread")
	}
	if got := core.Str(core.Sub(coachjobsStatus(t, uid), "pending"), "id"); got != core.Str(pending, "id") {
		t.Fatalf("the unread proposal changed: %q != %q", got, core.Str(pending, "id"))
	}

	// Once it is answered, the workout logged since is due.
	withMu(func() { coachjobs.ResolvePending(uid, coachjobs.Resolve{Dismissed: true}) })
	tickNow(t, uid)
	if jobNow(t, uid) == nil {
		t.Fatal("the workout since the last review is due")
	}
	settle(t, uid)
	ready := 0
	withMu(func() {
		for _, h := range core.List(coachjobs.ReadUser(uid), "history") {
			row, _ := h.(core.Obj)
			if core.Str(row, "outcome") == "ready" {
				ready++
			}
		}
	})
	if ready != 2 {
		t.Fatalf("ready reviews = %d, want 2", ready)
	}

	// One somebody asked for is not marked.
	withMu(func() { coachjobs.ResolvePending(uid, coachjobs.Resolve{Dismissed: true}) })
	var err error
	withMu(func() { _, err = coachjobs.Enqueue(uid, coachjobs.Options{Kind: "review"}) })
	if err != nil {
		t.Fatal(err)
	}
	asked := settle(t, uid)
	if core.Str(core.Sub(asked, "pending"), "trigger") != "" || core.Str(core.Sub(asked, "last"), "trigger") != "" {
		t.Fatalf("a review somebody asked for is marked scheduled: %v", asked)
	}
}

func coachjobsStatus(t *testing.T, uid string) core.Obj {
	t.Helper()
	var s core.Obj
	withMu(func() { s = coachjobs.Status(uid) })
	return s
}
