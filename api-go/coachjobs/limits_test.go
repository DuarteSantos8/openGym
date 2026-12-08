/*
	What bounds the Coach's spend, pinned against the real queue and the fixture provider.

Ported from api/test/coach-limits.test.js, minus the cadence cases (cadence.js is a later unit).

Forget keeps today's per-profile count. The instance count is reserved at enqueue and is not read
off the capped job log.
*/
package coachjobs

import (
	"errors"
	"os"
	"strings"
	"testing"

	"app/coachconfig"
	"app/coachkit"
	"app/core"
)

func TestForgettingAProfileDoesNotHandItAFreshDailyCap(t *testing.T) {
	dir := tempData(t)
	uid := "u-forget-cap"
	writeState(t, dir, uid, sampleState())
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 1.0, "instanceDaily": 0.0}})
	enqueue(t, uid, Options{Kind: "review"})
	settle(t, uid)
	var used float64
	withMu(func() { used = core.Num(CapState(uid), "used") })
	if used != 1 {
		t.Fatalf("used = %v, want 1", used)
	}

	var s core.Obj
	withMu(func() {
		if err := ClearUser(uid); err != nil {
			t.Fatal(err)
		}
		s = Status(uid)
	})
	if s["pending"] != nil {
		t.Fatal("the proposal is gone")
	}
	if h := lastHistory(t, uid); h != nil {
		t.Fatalf("history = %v, want empty", h)
	}
	if got := core.Num(core.Sub(s, "cap"), "used"); got != 1 {
		t.Fatalf("the day's count is a spending record, not the profile's data: used = %v", got)
	}
	if got := codeOf(t, enqueueErr(t, uid, Options{Kind: "review"})); got != "cap" {
		t.Fatalf("code = %q, want cap", got)
	}
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 0.0}})
}

func TestWithNothingSpentTodayForgetLeavesNoFileAtAll(t *testing.T) {
	tempData(t)
	uid := "u-forget-empty"
	withMu(func() { SetShare(uid, true) })
	if _, err := os.Stat(userFile(uid)); err != nil {
		t.Fatal("the record was not written")
	}
	withMu(func() {
		if err := ClearUser(uid); err != nil {
			t.Fatal(err)
		}
	})
	if _, err := os.Stat(userFile(uid)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the record survived a forget")
	}

	// Yesterday's count is already worth nothing to the cap, so it does not keep the file either.
	withMu(func() {
		if err := writeUser(uid, core.Obj{
			"daily": core.Obj{"date": "2000-01-01", "count": 5.0}, "history": core.Arr{},
		}); err != nil {
			t.Fatal(err)
		}
		if err := ClearUser(uid); err != nil {
			t.Fatal(err)
		}
	})
	if _, err := os.Stat(userFile(uid)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("yesterday's count kept the file alive")
	}
}

func TestTheInstanceCapIsReservedAtEnqueue(t *testing.T) {
	dir := tempData(t)
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 1.0},
		"daily": nil, "log": core.Arr{}})
	writeState(t, dir, "u-inst-1", sampleState())
	writeState(t, dir, "u-inst-2", sampleState())
	enqueue(t, "u-inst-1", Options{Kind: "review"})
	var running bool
	withMu(func() { running = core.Sub(Status("u-inst-1"), "job") != nil })
	if !running {
		t.Fatal("the first job is not on its way")
	}
	if got := codeOf(t, enqueueErr(t, "u-inst-2", Options{Kind: "review"})); got != "cap" {
		t.Fatalf("code = %q, want cap before the first job has finished", got)
	}
	settle(t, "u-inst-1")
	if got := core.Str(lastHistory(t, "u-inst-1"), "outcome"); got != "ready" {
		t.Fatalf("outcome = %q, want ready", got)
	}
	withMu(func() {
		daily := core.Sub(coachconfig.Load(), "daily")
		if core.Str(daily, "date") != todayISO() || core.Num(daily, "count") != 1 {
			t.Fatalf("daily = %v, want today with one job", daily)
		}
	})
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 0.0}})
}

func TestTheInstanceCountIsNotBoundedByTheLengthOfTheJobLog(t *testing.T) {
	dir := tempData(t)
	uid := "u-inst-150"
	writeState(t, dir, uid, sampleState())
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 150.0},
		"daily": core.Obj{"date": todayISO(), "count": 150.0}, "log": core.Arr{}})
	if got := codeOf(t, enqueueErr(t, uid, Options{Kind: "review"})); got != "cap" {
		t.Fatalf("code = %q: a hundred and fifty jobs today trip a cap of a hundred and fifty, empty log or not", got)
	}
	// Yesterday's count is nobody's business today.
	saveCfg(t, core.Obj{"daily": core.Obj{"date": "2000-01-01", "count": 150.0}})
	enqueue(t, uid, Options{Kind: "review"})
	withMu(func() {
		daily := core.Sub(coachconfig.Load(), "daily")
		if core.Str(daily, "date") != todayISO() || core.Num(daily, "count") != 1 {
			t.Fatalf("daily = %v, want today with one job", daily)
		}
	})
	settle(t, uid)
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 0.0}})
}

func TestAJobTheDailyCapsRefuseDoesNotBindTheInstanceCredential(t *testing.T) {
	dir := tempData(t)
	prev := core.Clone(coachconfig.Load())
	blob, err := coachconfig.Encrypt(core.Obj{"token": "tok-instance"})
	if err != nil {
		t.Fatal(err)
	}
	saveCfg(t, core.Obj{
		"provider": "claude", "authMode": "instance", "boundUid": core.Obj{},
		"auth": core.Obj{"claude": core.Obj{"type": "cli-token", "account": "owner@example.test", "data": blob}},
	})
	own := "u-cap-bind-own"
	writeState(t, dir, own, sampleState())
	withMu(func() {
		if err := writeUser(own, core.Obj{
			"daily": core.Obj{"date": todayISO(), "count": 1.0}, "history": core.Arr{},
		}); err != nil {
			t.Fatal(err)
		}
	})
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 1.0, "instanceDaily": 0.0}})
	over := enqueueErr(t, own, Options{Kind: "review"})
	if ce, ok := over.(*CoachError); !ok || ce.Code != "cap" || ce.Message != "daily limit reached" {
		t.Fatalf("refusal = %v, want cap/daily limit reached", over)
	}
	if bound := coachconfig.BoundUidFor(coachconfig.Load(), ""); bound != "" {
		t.Fatalf("boundUid = %q: a profile over its own cap took the credential", bound)
	}

	inst := "u-cap-bind-inst"
	writeState(t, dir, inst, sampleState())
	saveCfg(t, core.Obj{"caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 1.0},
		"daily": core.Obj{"date": todayISO(), "count": 1.0}})
	instErr := enqueueErr(t, inst, Options{Kind: "review"})
	if ce, ok := instErr.(*CoachError); !ok || ce.Code != "cap" || !strings.Contains(ce.Message, "instance") {
		t.Fatalf("refusal = %v, want the instance cap", instErr)
	}
	if bound := coachconfig.BoundUidFor(coachconfig.Load(), ""); bound != "" {
		t.Fatalf("boundUid = %q: the instance cap's refusal took the credential", bound)
	}

	// Not vacuous: this is a credential that binds on spend.
	withMu(func() { coachconfig.BindInstanceCredential(own) })
	if bound := coachconfig.BoundUidFor(coachconfig.Load(), ""); bound != own {
		t.Fatalf("boundUid = %q, want %q", bound, own)
	}

	// The refusals ahead of the caps still come first, caps reached or not.
	if got := codeOf(t, enqueueErr(t, inst, Options{Kind: "review"})); got != "shared" {
		t.Fatalf("code = %q, want shared", got)
	}
	saveCfg(t, core.Obj{"authMode": "profile"})
	off := enqueueErr(t, inst, Options{Kind: "review"})
	if ce, ok := off.(*CoachError); !ok || ce.Code != "off" || ce.Message != "this profile has no provider account connected" {
		t.Fatalf("refusal = %v, want off with its own words", off)
	}
	saveCfg(t, core.Obj{"provider": prev["provider"], "authMode": prev["authMode"],
		"boundUid": prev["boundUid"], "auth": prev["auth"],
		"daily": prev["daily"], "caps": core.Obj{"perProfileDaily": 10.0, "instanceDaily": 0.0}})
}

/*
	api/test/coach-due-retry.test.js: the pure rule lives in coachkit (ported with its own tests

there); what this module owes it is a history whose fields it can read. A scheduled review that
failed for good settles the round; a passing one waits a quarter of an hour.
*/
func TestTheHistoryAJobWritesIsWhatTheReviewScheduleReads(t *testing.T) {
	dir := tempData(t)
	settled := "u-due-settled"
	writeState(t, dir, settled, sampleState())
	t.Setenv("FIXTURE_MODE", "crash") // a final failure: another try cannot fix it
	enqueue(t, settled, Options{Kind: "review", Trigger: "scheduled"})
	settle(t, settled)
	t.Setenv("FIXTURE_MODE", "")

	var history core.Arr
	withMu(func() { history = core.List(ReadUser(settled), "history") })
	at := core.Num(lastHistory(t, settled), "at")
	if at == 0 {
		t.Fatal("no history entry")
	}
	if got := coachkit.ReviewedAtOf(history); got != at {
		t.Fatalf("ReviewedAtOf = %v, want this run's %v: the failed review settles the round", got, at)
	}
	if coachkit.RetryWaiting(history, at+1000) {
		t.Fatal("a final failure must not be retried on the next tick")
	}

	passing := "u-due-passing"
	writeState(t, dir, passing, sampleState())
	t.Setenv("FIXTURE_MODE", "timeout") // a passing failure: the call never reached the model
	enqueue(t, passing, Options{Kind: "review", Trigger: "scheduled"})
	settle(t, passing)
	t.Setenv("FIXTURE_MODE", "")

	var passingHistory core.Arr
	withMu(func() { passingHistory = core.List(ReadUser(passing), "history") })
	if got := coachkit.ReviewedAtOf(passingHistory); got != 0 {
		t.Fatalf("ReviewedAtOf = %v, want 0: a timeout read nothing", got)
	}
	if !coachkit.RetryWaiting(passingHistory, core.NowMs()) {
		t.Fatal("a passing failure waits before it tries again")
	}
	if coachkit.RetryWaiting(passingHistory, core.NowMs()+coachkit.RetryAfterMS) {
		t.Fatal("a quarter of an hour later it is due again")
	}
	// A manual try is not the tick's.
	manual := "u-due-manual"
	writeState(t, dir, manual, sampleState())
	t.Setenv("FIXTURE_MODE", "timeout")
	enqueue(t, manual, Options{Kind: "review"})
	settle(t, manual)
	t.Setenv("FIXTURE_MODE", "")
	var manualHistory core.Arr
	withMu(func() { manualHistory = core.List(ReadUser(manual), "history") })
	if coachkit.RetryWaiting(manualHistory, core.NowMs()) {
		t.Fatal("a manual try is not the tick's")
	}
}
