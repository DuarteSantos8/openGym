package integrations

import (
	"path/filepath"
	"strings"
	"testing"

	"app/core"
)

type rig struct {
	ob      *Outbox
	file    string
	settled []core.Obj
	clock   float64
}

func newRig(t *testing.T, deliver func(core.Obj) (core.Obj, error), tweak func(*OutboxOptions)) *rig {
	t.Helper()
	r := &rig{file: filepath.Join(t.TempDir(), "outbox.json"), clock: 1_000_000}
	opt := OutboxOptions{
		File:    r.file,
		Deliver: deliver,
		Now:     func() float64 { return r.clock },
		Random:  func() float64 { return 0.5 },
		OnSettled: func(job, res core.Obj, final bool) {
			e := copyRecord(res)
			e["ev"] = job["ev"]
			e["final"] = final
			r.settled = append(r.settled, e)
		},
	}
	if tweak != nil {
		tweak(&opt)
	}
	r.ob = CreateOutbox(opt)
	return r
}

func (r *rig) tick(ms float64) { core.Locked(func() { r.clock += ms }) }
func (r *rig) run()            { core.Locked(r.ob.Run) }

func (r *rig) enqueue(t *testing.T, job core.Obj) string {
	t.Helper()
	var out string
	var err error
	core.Locked(func() { out, err = r.ob.Enqueue(job) })
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func testJob(key string, extra ...core.Obj) core.Obj {
	j := core.Obj{
		"id": "evt_" + key, "key": key, "uid": "u1", "conn": "c1",
		"provider": "webhook", "ev": "workout.finished", "payload": core.Obj{"k": key},
	}
	for _, e := range extra {
		for k, v := range e {
			j[k] = v
		}
	}
	return j
}

func okReq() core.Obj { return core.Obj{"ok": true} }

func snapJobs(s core.Obj) []core.Obj   { return core.Records(s["jobs"]) }
func snapFailed(s core.Obj) []core.Obj { return core.Records(s["failed"]) }

func TestBackoffDoublesFrom30sUpTo6h(t *testing.T) {
	mid := func() float64 { return 0.5 }
	lo := func() float64 { return 0 }
	hi := func() float64 { return 0.999999 }
	for _, c := range []struct {
		attempt int
		random  func() float64
		want    float64
	}{
		{1, mid, BASE_MS}, {2, mid, 2 * BASE_MS}, {3, mid, 4 * BASE_MS}, {20, mid, CAP_MS},
		{1, lo, 0.75 * BASE_MS},
	} {
		if got := BackoffDelay(c.attempt, c.random); got != c.want {
			t.Errorf("backoff(%d): %v, want %v", c.attempt, got, c.want)
		}
	}
	if got := BackoffDelay(1, hi); got > 1.25*BASE_MS || got <= 1.24*BASE_MS {
		t.Errorf("jitter: %v", got)
	}
}

func TestATokenBucketLetsABurstThrough(t *testing.T) {
	now := 0.0
	b := CreateBuckets(func() float64 { return now })
	take := func(key string, capacity, refillMs float64) float64 { return b.Take(key, capacity, refillMs) }
	for i := 0; i < 3; i++ {
		if got := take("k", 3, 1000); got != 0 {
			t.Errorf("burst %d: %v", i, got)
		}
	}
	if got := take("k", 3, 1000); got != 1000 {
		t.Errorf("the fourth waits: %v", got)
	}
	if got := take("other", 3, 1000); got != 0 {
		t.Errorf("per key: %v", got)
	}
	now += 1000
	if got := take("k", 3, 1000); got != 0 {
		t.Errorf("refilled: %v", got)
	}
}

func TestOneKeyIsDeliveredOnce(t *testing.T) {
	sent := []string{}
	r := newRig(t, func(j core.Obj) (core.Obj, error) {
		sent = append(sent, core.Str(j, "key"))
		return okReq(), nil
	}, nil)
	if got := r.enqueue(t, testJob("w1")); got != "queued" {
		t.Fatalf("enqueue: %q", got)
	}
	if got := r.enqueue(t, testJob("w1")); got != "duplicate" {
		t.Fatalf("still queued: %q", got)
	}
	r.run()
	if got := r.enqueue(t, testJob("w1")); got != "duplicate" {
		t.Fatalf("already delivered: %q", got)
	}
	// A restart reads the same file: still a duplicate.
	again := CreateOutbox(OutboxOptions{
		File: r.file, Deliver: func(core.Obj) (core.Obj, error) { return okReq(), nil },
		Now: func() float64 { return r.clock },
	})
	if got, _ := again.Enqueue(testJob("w1")); got != "duplicate" {
		t.Fatalf("after a restart: %q", got)
	}
	if len(sent) != 1 || sent[0] != "w1" {
		t.Errorf("sent: %v", sent)
	}
}

func TestAFailureIsRetriedOnTheBackoffScheduleAndGivesUpAfterTheLastAttempt(t *testing.T) {
	var answers []core.Obj
	r := newRig(t, func(j core.Obj) (core.Obj, error) {
		if len(answers) > 0 {
			a := answers[0]
			answers = answers[1:]
			return a, nil
		}
		return core.Obj{"ok": false, "retry": true, "msg": "down"}, nil
	}, nil)
	r.enqueue(t, testJob("w2"))
	answers = append(answers, core.Obj{"ok": false, "retry": true, "msg": "503"})
	r.run()
	j := snapJobs(r.ob.Snapshot())[0]
	if got := core.Num(j, "attempts"); got != 1 {
		t.Fatalf("attempts: %v", got)
	}
	if got := core.Num(j, "nextAt") - r.clock; got != BASE_MS {
		t.Fatalf("next in: %v", got)
	}
	r.run()
	if got := core.Num(snapJobs(r.ob.Snapshot())[0], "attempts"); got != 1 {
		t.Errorf("not due yet, not tried: %v", got)
	}
	r.tick(BASE_MS)
	answers = append(answers, core.Obj{"ok": false, "retry": true, "retryAfterMs": 10 * 60000.0})
	r.run()
	j = snapJobs(r.ob.Snapshot())[0]
	if got := core.Num(j, "nextAt") - r.clock; got != 10*60000 {
		t.Fatalf("the receiver asked for ten minutes: %v", got)
	}
	for i := 2; i < MAX_ATTEMPTS; i++ {
		r.tick(CAP_MS)
		r.run()
	}
	s := r.ob.Snapshot()
	if n := len(snapJobs(s)); n != 0 {
		t.Errorf("jobs: %d", n)
	}
	if n := len(snapFailed(s)); n != 1 {
		t.Fatalf("failed: %d", n)
	}
	if last := r.settled[len(r.settled)-1]; last["final"] != true {
		t.Errorf("the last settle is final: %v", last)
	}
	// The Retry button brings it back, from attempt 0, and this time it lands.
	answers = append(answers, okReq())
	if n := r.ob.Retry("u1", "c1"); n != 1 {
		t.Fatalf("retry: %d", n)
	}
	r.run()
	s = r.ob.Snapshot()
	if n := len(snapFailed(s)); n != 0 {
		t.Errorf("failed after retry: %d", n)
	}
	if !core.Truthy(core.Sub(s, "done")["w2"]) {
		t.Error("w2 must be done")
	}
}

func TestARefusalThatWillNotChangeIsNotRetriedAndADeferralSpendsNoAttempt(t *testing.T) {
	r := newRig(t, func(j core.Obj) (core.Obj, error) {
		if core.Str(j, "key") == "w3" {
			return core.Obj{"ok": false, "retry": false, "msg": "404"}, nil
		}
		return core.Obj{"defer": 60000.0}, nil
	}, nil)
	r.enqueue(t, testJob("w3"))
	r.enqueue(t, testJob("w4"))
	r.run()
	s := r.ob.Snapshot()
	failed := snapFailed(s)
	if len(failed) != 1 || core.Str(failed[0], "key") != "w3" {
		t.Fatalf("failed: %v", failed)
	}
	jobs := snapJobs(s)
	if len(jobs) != 1 || core.Num(jobs[0], "attempts") != 0 {
		t.Errorf("a deferral spends no attempt: %v", jobs)
	}
}

func TestTheOutboxRateLimitHoldsJobsBackWithoutCountingFailures(t *testing.T) {
	n := 0
	r := newRig(t, func(j core.Obj) (core.Obj, error) {
		n++
		return okReq(), nil
	}, func(o *OutboxOptions) {
		o.RateOf = func(core.Obj) []Rate { return []Rate{{Key: "p", Capacity: 2, RefillMs: 60000}} }
	})
	for _, k := range []string{"a", "b", "c", "d"} {
		r.enqueue(t, testJob(k))
	}
	r.run()
	if n != 2 {
		t.Fatalf("sent: %d", n)
	}
	for _, j := range snapJobs(r.ob.Snapshot()) {
		if core.Num(j, "attempts") != 0 {
			t.Errorf("a held job spends no attempt: %v", j)
		}
	}
	r.tick(120000)
	r.run()
	if n != 4 {
		t.Errorf("sent after a refill: %d", n)
	}
}

// drainHung releases a hung delivery each time one arrives, until the pass is over.
func drainHung(hung chan chan struct{}, done chan struct{}) {
	for {
		select {
		case release := <-hung:
			close(release)
		case <-done:
			return
		}
	}
}

func TestAHungReceiverDoesNotHoldUpAnotherProfilesDeliveries(t *testing.T) {
	hung := make(chan chan struct{}, 8)
	sent := make(chan string, 8)
	var live, peak int
	r := newRig(t, func(j core.Obj) (core.Obj, error) {
		if core.Str(j, "uid") != "u1" {
			sent <- core.Str(j, "key")
			return okReq(), nil
		}
		live++
		if live > peak {
			peak = live
		}
		release := make(chan struct{})
		hung <- release
		core.Yield(func() { <-release })
		live--
		return okReq(), nil
	}, nil)
	for _, k := range []string{"a1", "a2", "a3"} {
		r.enqueue(t, testJob(k))
	}
	r.enqueue(t, testJob("b1", core.Obj{"uid": "u2", "conn": "c2"}))
	done := make(chan struct{})
	go func() { core.Locked(r.ob.Run); close(done) }()

	release := <-hung // the first profile's receiver never answers
	if got := <-sent; got != "b1" {
		t.Fatalf("the other profile is served while the first still waits: %q", got)
	}
	// A job queued mid-pass by another profile does not wait for the pass to end.
	r.enqueue(t, testJob("c1", core.Obj{"uid": "u3", "conn": "c3"}))
	if got := <-sent; got != "c1" {
		t.Fatalf("sent while the first profile still waits: %q", got)
	}
	snapshotLen := 0
	core.Locked(func() { snapshotLen = len(hung) })
	if snapshotLen != 0 {
		t.Errorf("one slot at a time for a profile: %d hung", snapshotLen)
	}
	close(release)
	drainHung(hung, done)
	core.Locked(func() {
		if peak != 1 {
			t.Errorf("peak per profile: %d", peak)
		}
		if n := len(snapJobs(r.ob.Snapshot())); n != 0 {
			t.Errorf("jobs left: %d", n)
		}
	})
}

func TestAnotherProfilesRetryComesRoundInTheSamePass(t *testing.T) {
	hung := make(chan chan struct{}, 8)
	tried := make(chan string, 8)
	var keys []string
	r := newRig(t, func(j core.Obj) (core.Obj, error) {
		if core.Str(j, "uid") == "u1" {
			release := make(chan struct{})
			hung <- release
			core.Yield(func() { <-release })
			return okReq(), nil
		}
		keys = append(keys, core.Str(j, "key"))
		tried <- core.Str(j, "key")
		if len(keys) == 1 {
			return core.Obj{"ok": false, "retry": true, "msg": "503"}, nil
		}
		return okReq(), nil
	}, nil)
	r.enqueue(t, testJob("a1"))
	r.enqueue(t, testJob("a2"))
	r.enqueue(t, testJob("b1", core.Obj{"uid": "u2", "conn": "c2"}))
	done := make(chan struct{})
	go func() { core.Locked(r.ob.Run); close(done) }()

	release := <-hung
	if got := <-tried; got != "b1" {
		t.Fatalf("failed once: %q", got)
	}
	r.tick(BASE_MS) // b1's retry comes due while the pass still waits on a1
	close(release)
	if got := <-tried; got != "b1" {
		t.Fatalf("retried without waiting for the pass to end: %q", got)
	}
	drainHung(hung, done)
	core.Locked(func() {
		if !core.Truthy(core.Sub(r.ob.Snapshot(), "done")["b1"]) {
			t.Error("b1 must be done")
		}
	})
}

func TestTheOutboxIsBoundedPerProfileAndDropsWhatADisconnectLeavesBehind(t *testing.T) {
	r := newRig(t, func(j core.Obj) (core.Obj, error) { return okReq(), nil }, nil)
	for i := 0; i < 200; i++ {
		if got := r.enqueue(t, testJob("k"+core.JSNumber(float64(i)))); got != "queued" {
			t.Fatalf("job %d: %q", i, got)
		}
	}
	if got := r.enqueue(t, testJob("k200")); got != "full" {
		t.Errorf("the 201st: %q", got)
	}
	big := testJob("big", core.Obj{"uid": "u2", "payload": core.Obj{"x": strings.Repeat("x", 70000)}})
	if got := r.enqueue(t, big); got != "full" {
		t.Errorf("a payload past 64 KB: %q", got)
	}
	r.ob.DropConnection("u1", "c1")
	if n := len(snapJobs(r.ob.Snapshot())); n != 0 {
		t.Errorf("jobs after a disconnect: %d", n)
	}
}
