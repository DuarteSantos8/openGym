// Package ratelimit ports api/rate-limit.js and api/budgets.js: the in-memory counters behind
// the password sign-in throttle and the per-account route budgets.
//
// Two shapes, both small enough to read in one sitting:
//
//	backoff  counts failures per key (an address, an account name). The first free cost nothing;
//	         every one after that locks the key for baseMs, doubling each time up to maxMs. A key
//	         forgets after forgetMs without a failure, or when the caller reports a success.
//	window   counts every request per key in a fixed window: a plain budget, so one address cannot
//	         make the server run scrypt as fast as it can send.
//
// A failure can be counted before its answer is known (Attempt), and taken back once it turns out
// not to be one: a password check takes a tenth of a second, and counted only when it came back a
// burst sent all at once was checked in full before the first failure landed.
//
// Both live in a map that never grows past maxKeys: a key that is not locked and has gone quiet is
// swept every minute, and when the map is full the key with the least to lose makes room. Evicting
// a locked key, or one halfway to its lock, would hand an attacker a way to reset a count by
// flooding fresh keys that cost one failure each, so those go last, and a key the caller marks with
// Keep never goes at all. Everything is lost on a restart, which is the accepted cost of not
// having a store: a restart is loud, and the lockouts are minutes long.
//
// Callers run holding core.Mu (the event loop), so nothing here locks. now is injectable so tests
// can walk the clock instead of sleeping.
package ratelimit

import (
	"container/list"
	"math"
	"time"

	"app/core"
)

const (
	minuteMs = 60000.0
	hourMs   = 3600000.0
)

// boundedMap is rate-limit.js's boundedMap: a map that never grows past maxKeys, with least
// recently used iteration order (every set re-inserts the key at the end).
type boundedMap[E any] struct {
	maxKeys int
	rank    func(*E) float64
	keep    func(string) bool
	m       map[string]*list.Element
	order   *list.List
}

type bmEntry[E any] struct {
	key string
	val *E
}

// rank says what a key has to lose: the lowest is evicted first, the least recently used among
// equals. 0 is as low as it goes, so the scan stops at the first.
func newBoundedMap[E any](maxKeys int, rank func(*E) float64, keep func(string) bool) *boundedMap[E] {
	if keep == nil {
		keep = func(string) bool { return false }
	}
	return &boundedMap[E]{
		maxKeys: maxKeys, rank: rank, keep: keep,
		m: map[string]*list.Element{}, order: list.New(),
	}
}

func (b *boundedMap[E]) get(k string) *E {
	if el, ok := b.m[k]; ok {
		return el.Value.(*bmEntry[E]).val
	}
	return nil
}

func (b *boundedMap[E]) set(k string, v *E) {
	b.del(k)
	if len(b.m) >= b.maxKeys {
		var victim *list.Element
		best := math.Inf(1)
		for el := b.order.Front(); el != nil; el = el.Next() {
			e := el.Value.(*bmEntry[E])
			r := b.rank(e.val)
			if r < best && !b.keep(e.key) {
				best = r
				victim = el
				if r <= 0 {
					break
				}
			}
		}
		// Nothing but kept keys: the map grows past maxKeys by those, which the caller bounds.
		if victim != nil {
			b.order.Remove(victim)
			delete(b.m, victim.Value.(*bmEntry[E]).key)
		}
	}
	b.m[k] = b.order.PushBack(&bmEntry[E]{key: k, val: v})
}

func (b *boundedMap[E]) del(k string) {
	if el, ok := b.m[k]; ok {
		b.order.Remove(el)
		delete(b.m, k)
	}
}

// each visits the entries in order; fn may delete the entry it is given.
func (b *boundedMap[E]) each(fn func(k string, e *E)) {
	for el := b.order.Front(); el != nil; {
		next := el.Next()
		e := el.Value.(*bmEntry[E])
		fn(e.key, e.val)
		el = next
	}
}

func (b *boundedMap[E]) size() int { return len(b.m) }

type backoffEntry struct {
	n     int
	until float64
	last  float64
	// calm is the pause the key had before attempts still in flight pushed it over free: what it
	// goes back to once they are all taken back, whichever order they settle in.
	calm    float64
	hasCalm bool
}

// BackoffOptions mirrors createBackoff's options object. A zero field takes the JS default
// (free 5, baseMs 1 minute, maxMs 1 hour, forgetMs 24 hours, maxKeys 10000).
//
// shortcut: a literal free:0 is not expressible (0 means the default), no caller needs it; make
// Free a *int when one does.
type BackoffOptions struct {
	Free     int
	BaseMs   float64
	MaxMs    float64
	ForgetMs float64
	MaxKeys  int
	Keep     func(key string) bool
	Now      func() float64
}

// Backoff is createBackoff's counter: failures per key, with a doubling lockout.
type Backoff struct {
	free     int
	baseMs   float64
	maxMs    float64
	forgetMs float64
	now      func() float64
	m        *boundedMap[backoffEntry]
}

func NewBackoff(o BackoffOptions) *Backoff {
	b := &Backoff{
		free: o.Free, baseMs: o.BaseMs, maxMs: o.MaxMs, forgetMs: o.ForgetMs, now: o.Now,
	}
	if b.free == 0 {
		b.free = 5
	}
	if b.baseMs == 0 {
		b.baseMs = minuteMs
	}
	if b.maxMs == 0 {
		b.maxMs = 60 * minuteMs
	}
	if b.forgetMs == 0 {
		b.forgetMs = 24 * 60 * minuteMs
	}
	if b.now == nil {
		b.now = core.NowMs
	}
	if o.MaxKeys == 0 {
		o.MaxKeys = 10000
	}
	// Unlocked keys by their count, then locked ones: a flood of keys with one failure each only
	// ever pushes out its own kind.
	b.m = newBoundedMap(o.MaxKeys, func(e *backoffEntry) float64 {
		if b.locked(e) {
			return 1e9
		}
		return math.Max(0, float64(e.n-1))
	}, o.Keep)
	return b
}

func (b *Backoff) locked(e *backoffEntry) bool { return e.until > b.now() }

func (b *Backoff) fresh(e *backoffEntry) bool {
	return e != nil && b.now()-math.Max(e.last, e.until) <= b.forgetMs
}

func (b *Backoff) bump(key string, real bool) (*backoffEntry, int) {
	prev := b.m.get(key)
	e := prev
	if !b.fresh(prev) {
		e = &backoffEntry{}
	}
	wasUntil := e.until
	e.n++
	e.last = b.now()
	lock := 0.0
	if e.n > b.free {
		// A real failure over free earns its own pause, which no undo lifts (calm is dropped then).
		if real {
			e.hasCalm = false
		} else if e.n == b.free+1 {
			e.calm = wasUntil
			e.hasCalm = true
		}
		lock = math.Min(b.maxMs, b.baseMs*math.Pow(2, math.Min(30, float64(e.n-b.free-1))))
		e.until = e.last + lock
	}
	b.m.set(key, e)
	return e, int(math.Ceil(lock / 1000))
}

// RetryAfter is the seconds the key still has to wait, 0 when it may try.
func (b *Backoff) RetryAfter(key string) int {
	e := b.m.get(key)
	if e != nil && b.locked(e) {
		return int(math.Ceil((e.until - b.now()) / 1000))
	}
	return 0
}

// Fail is one more failure. Returns the lock in seconds this failure caused, 0 for none.
func (b *Backoff) Fail(key string) int {
	_, lock := b.bump(key, true)
	return lock
}

// Attempt counts an attempt whose answer is not known yet, as a failure from the moment it starts,
// so that attempts running side by side are all counted before any of them is answered.
func (b *Backoff) Attempt(key string) *Attempt {
	e, lock := b.bump(key, false)
	return &Attempt{Lock: lock, open: true, undo: func() { b.undo(key, e) }}
}

func (b *Backoff) undo(key string, e *backoffEntry) {
	// Cleared, forgotten or evicted since: nothing of this attempt is left to take back.
	if b.m.get(key) != e {
		return
	}
	e.n--
	// Back at or under free, the pause the attempts started goes with them, unless a real failure
	// earned one meanwhile. Restoring the pause from before *this* attempt went wrong when attempts
	// settled out of order: eight sign-ins side by side, all taken back, left the name paused for
	// two minutes without a single wrong password.
	if e.n <= b.free && e.hasCalm {
		e.until = e.calm
		e.hasCalm = false
	}
	if e.n <= 0 && !b.locked(e) {
		b.m.del(key)
	}
}

// Attempt is a failure counted before its answer is known. Undo takes it back once it turns out
// not to have been a failure after all, at most once.
type Attempt struct {
	Lock int
	open bool
	undo func()
}

func (a *Attempt) Undo() {
	if a.open {
		a.open = false
		a.undo()
	}
}

// Clear is a success: the key starts over.
func (b *Backoff) Clear(key string) { b.m.del(key) }

func (b *Backoff) Sweep() {
	b.m.each(func(k string, e *backoffEntry) {
		if !b.locked(e) && !b.fresh(e) {
			b.m.del(k)
		}
	})
}

func (b *Backoff) Size() int { return b.m.size() }

type windowEntry struct {
	start float64
	count int
}

// WindowOptions mirrors createWindow's options object. A zero field takes the JS default
// (max 60, windowMs 1 minute, maxKeys 10000). shortcut: max:0 means the default, as in Backoff.
type WindowOptions struct {
	Max      int
	WindowMs float64
	MaxKeys  int
	Now      func() float64
}

// Window is createWindow's counter: a fixed budget of requests per key.
type Window struct {
	max      int
	windowMs float64
	now      func() float64
	m        *boundedMap[windowEntry]
}

func NewWindow(o WindowOptions) *Window {
	w := &Window{max: o.Max, windowMs: o.WindowMs, now: o.Now}
	if w.max == 0 {
		w.max = 60
	}
	if w.windowMs == 0 {
		w.windowMs = minuteMs
	}
	if w.now == nil {
		w.now = core.NowMs
	}
	if o.MaxKeys == 0 {
		o.MaxKeys = 10000
	}
	w.m = newBoundedMap(o.MaxKeys, func(e *windowEntry) float64 {
		if e.count > w.max && w.now()-e.start < w.windowMs {
			return 1
		}
		return 0
	}, nil)
	return w
}

// Take counts this request. Returns 0 when it is within budget, else the seconds to wait.
func (w *Window) Take(key string) int {
	e := w.m.get(key)
	if e == nil || w.now()-e.start >= w.windowMs {
		e = &windowEntry{start: w.now()}
	}
	e.count++
	w.m.set(key, e)
	if e.count > w.max {
		return max(1, int(math.Ceil((e.start+w.windowMs-w.now())/1000)))
	}
	return 0
}

func (w *Window) Sweep() {
	w.m.each(func(k string, e *windowEntry) {
		if w.now()-e.start >= w.windowMs {
			w.m.del(k)
		}
	})
}

func (w *Window) Size() int { return w.m.size() }

// sweeper runs fn every minute off the request path, holding core.Mu like the Node interval did.
func sweeper(done chan struct{}, fn func()) {
	go func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-done:
				return
			case <-t.C:
				core.Locked(fn)
			}
		}
	}()
}
