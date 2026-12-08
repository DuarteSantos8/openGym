// The two counters behind the sign-in throttle (#118), on a clock the test walks by hand.
// Ported from api/test/rate-limit.test.js.
package ratelimit

import (
	"strconv"
	"testing"
)

type clock struct{ t float64 }

func newClock() *clock              { return &clock{t: 1e12} }
func (c *clock) now() float64       { return c.t }
func (c *clock) advance(ms float64) { c.t += ms }

func eq(t *testing.T, got, want int, what string) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %d, want %d", what, got, want)
	}
}

func truth(t *testing.T, cond bool, what string) {
	t.Helper()
	if !cond {
		t.Fatalf("%s", what)
	}
}

func TestBackoffFreeFailuresThenEachOneDoublesUpToTheCap(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 3, BaseMs: 1000, MaxMs: 5000, ForgetMs: 60000, Now: c.now})
	eq(t, b.Fail("k"), 0, "first free")
	eq(t, b.Fail("k"), 0, "second free")
	eq(t, b.Fail("k"), 0, "third free")
	eq(t, b.RetryAfter("k"), 0, "nothing locked yet")
	eq(t, b.Fail("k"), 1, "one second")
	eq(t, b.RetryAfter("k"), 1, "still waiting")
	c.advance(1000)
	eq(t, b.RetryAfter("k"), 0, "pause over")
	eq(t, b.Fail("k"), 2, "doubled")
	c.advance(2000)
	eq(t, b.Fail("k"), 4, "doubled again")
	c.advance(4000)
	eq(t, b.Fail("k"), 5, "capped")
	eq(t, b.RetryAfter("other"), 0, "keys are independent")
}

func TestBackoffSuccessOrQuietSpellStartsTheCountOver(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 1, BaseMs: 1000, MaxMs: 60000, ForgetMs: 10000, Now: c.now})
	b.Fail("k")
	eq(t, b.Fail("k"), 1, "second failure pauses")
	b.Clear("k")
	eq(t, b.Fail("k"), 0, "cleared")
	eq(t, b.Fail("k"), 1, "counting again")
	c.advance(1000 + 10001) // the pause, then longer than forgetMs without a failure
	eq(t, b.Fail("k"), 0, "forgotten")
}

func TestBackoffMapStaysBoundedAndALockedKeyIsLastToGo(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 1, BaseMs: 60000, MaxMs: 60000, ForgetMs: 60000, MaxKeys: 3, Now: c.now})
	b.Fail("locked")
	b.Fail("locked")
	truth(t, b.RetryAfter("locked") > 0, "locked")
	for _, k := range []string{"a", "b", "c", "d"} {
		b.Fail(k) // a flood of fresh keys
	}
	eq(t, b.Size(), 3, "size")
	truth(t, b.RetryAfter("locked") > 0, "the lock survived the flood")
}

func TestBackoffSweepDropsKeysNeitherLockedNorRecent(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 5, ForgetMs: 1000, Now: c.now})
	b.Fail("old")
	c.advance(2000)
	b.Fail("new")
	b.Sweep()
	eq(t, b.Size(), 1, "size")
}

func TestWindowFixedBudgetPerKeyAndRefill(t *testing.T) {
	c := newClock()
	w := NewWindow(WindowOptions{Max: 2, WindowMs: 10000, Now: c.now})
	eq(t, w.Take("k"), 0, "first")
	eq(t, w.Take("k"), 0, "second")
	eq(t, w.Take("k"), 10, "over budget")
	c.advance(4000)
	eq(t, w.Take("k"), 6, "six seconds left")
	c.advance(6000)
	eq(t, w.Take("k"), 0, "window refilled")
	c.advance(10000)
	w.Sweep()
	eq(t, w.Size(), 0, "swept")
}

func TestBackoffAttemptsCountedBeforeTheirAnswer(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 5, BaseMs: 60000, MaxMs: 3600000, Now: c.now})
	// Twenty checks started side by side: ask RetryAfter() and, if free, start an attempt.
	var started []*Attempt
	refused := 0
	for i := 0; i < 20; i++ {
		if b.RetryAfter("ana") > 0 {
			refused++
			continue
		}
		started = append(started, b.Attempt("ana"))
	}
	eq(t, len(started), 6, "five free and the one that starts the pause")
	eq(t, refused, 14, "refused")
	eq(t, started[5].Lock, 60, "the sixth starts the pause")
	for i := 0; i < 5; i++ {
		eq(t, started[i].Lock, 0, "the free ones start none")
	}
}

func TestBackoffUndoTakesAnAttemptBackOnce(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 2, BaseMs: 60000, MaxMs: 3600000, Now: c.now})
	b.Fail("k")
	b.Fail("k")
	a := b.Attempt("k")
	eq(t, a.Lock, 60, "attempt lock")
	truth(t, b.RetryAfter("k") > 0, "counted while it runs")
	a.Undo()
	eq(t, b.RetryAfter("k"), 0, "the pause went with the attempt")
	a.Undo() // a second undo takes nothing more back
	eq(t, b.Fail("k"), 60, "still two failures on record: the next one pauses")

	// An attempt on a key that was cleared meanwhile has nothing left to take back.
	x := b.Attempt("x")
	b.Clear("x")
	b.Fail("x")
	x.Undo()
	eq(t, b.Fail("x"), 0, "second failure after the clear is free")
	eq(t, b.Fail("x"), 60, "the failures after the clear both still count")

	// An attempt that turned out right leaves no trace of itself.
	y := b.Attempt("y")
	y.Undo()
	eq(t, b.Size(), 2, "size")
}

func TestBackoffUndoNeverLiftsAPauseStillEarnedOrOneItDidNotStart(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 1, BaseMs: 60000, MaxMs: 3600000, Now: c.now})
	b.Fail("k")
	a := b.Attempt("k") // the second failure: pauses
	eq(t, a.Lock, 60, "attempt lock")
	eq(t, b.Fail("k"), 120, "a third, counted meanwhile")
	a.Undo() // two left: still more than the one free
	eq(t, b.RetryAfter("k"), 120, "pause stays")

	d := NewBackoff(BackoffOptions{Free: 1, BaseMs: 60000, MaxMs: 3600000, Now: c.now})
	first := d.Attempt("k") // free, started no pause
	eq(t, d.Fail("k"), 60, "second failure pauses")
	first.Undo()
	eq(t, d.RetryAfter("k"), 60, "only the attempt that started a pause takes it back")
}

func TestBackoffSideBySideAttemptsAllTakenBackLeaveNoPauseInAnyOrder(t *testing.T) {
	// Eight sign-ins at once whose password was replaced while they were checked: the name was
	// left paused for two minutes, an undo restoring the pause from before its own attempt, which
	// a later one had started. Seen as a flaky 429 in CI.
	orders := [][]int{
		{0, 1, 2, 3, 4, 5, 6, 7},
		{7, 6, 5, 4, 3, 2, 1, 0},
		{5, 0, 7, 1, 6, 2, 4, 3},
	}
	for _, order := range orders {
		c := newClock()
		b := NewBackoff(BackoffOptions{Free: 5, BaseMs: 60000, MaxMs: 3600000, Now: c.now})
		started := make([]*Attempt, 8)
		for i := range started {
			started[i] = b.Attempt("k")
		}
		truth(t, b.RetryAfter("k") > 0, "counted as failures while they run")
		for _, i := range order {
			started[i].Undo()
		}
		eq(t, b.RetryAfter("k"), 0, "no pause")
		eq(t, b.Size(), 0, "no entry")
	}
	// Some of them really wrong: the pause they earn stays.
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 2, BaseMs: 60000, MaxMs: 3600000, Now: c.now})
	started := make([]*Attempt, 5)
	for i := range started {
		started[i] = b.Attempt("k")
	}
	started[0].Undo()
	started[4].Undo() // three left: one over the two free
	truth(t, b.RetryAfter("k") > 0, "pause earned")
	started[1].Undo() // two left: free again
	eq(t, b.RetryAfter("k"), 0, "free again")
}

func TestBackoffFloodOfFreshKeysPushesOutItsOwnKind(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{Free: 5, BaseMs: 60000, MaxMs: 3600000, MaxKeys: 100, Now: c.now})
	for i := 0; i < 5; i++ {
		b.Fail("ana") // one short of the pause
	}
	for i := 0; i < 10000; i++ {
		b.Fail("junk" + strconv.Itoa(i)) // one failure each
	}
	eq(t, b.Size(), 100, "size")
	eq(t, b.Fail("ana"), 60, "the five earlier failures are still on record")
}

func TestBackoffKeepIsNeverEvicted(t *testing.T) {
	c := newClock()
	b := NewBackoff(BackoffOptions{
		Free: 5, MaxKeys: 3, Now: c.now,
		Keep: func(k string) bool { return k == "ana" },
	})
	b.Fail("ana")
	for i := 0; i < 50; i++ {
		b.Fail("junk" + strconv.Itoa(i))
		b.Fail("junk" + strconv.Itoa(i))
		b.Fail("junk" + strconv.Itoa(i))
	}
	eq(t, b.Size(), 3, "size")
	for i := 0; i < 4; i++ {
		eq(t, b.Fail("ana"), 0, "still free")
	}
	eq(t, b.Fail("ana"), 60, "the first failure was kept through the flood")
	// Only kept keys left: the map grows by those instead of dropping one.
	k := NewBackoff(BackoffOptions{MaxKeys: 2, Keep: func(string) bool { return true }, Now: c.now})
	for _, key := range []string{"a", "b", "c"} {
		k.Fail(key)
	}
	eq(t, k.Size(), 3, "grows past maxKeys by kept keys")
}

func TestBudgetsPerKeyPerNameAndTheConfiguredNumbers(t *testing.T) {
	c := newClock()
	b := NewBudgets(BudgetsOptions{
		Budgets: map[string]Budget{"x": {Max: 2, WindowMs: 1000}},
		Now:     c.now,
	})
	eq(t, b.Take("x", "a"), 0, "first")
	eq(t, b.Take("x", "a"), 0, "second")
	truth(t, b.Take("x", "a") > 0, "over budget")
	eq(t, b.Take("x", "b"), 0, "another account has its own")
	c.advance(1000)
	eq(t, b.Take("x", "a"), 0, "window refilled")
	func() {
		defer func() {
			if recover() == nil {
				t.Fatal("take of an unknown budget should panic")
			}
		}()
		b.Take("nope", "a")
	}()
	b.Stop()

	eq(t, BUDGETS["trainer.code"].Max, 20, "trainer.code max")
	for name, v := range BUDGETS {
		truth(t, v.Max > 0 && v.WindowMs >= 60000, name)
	}
}
