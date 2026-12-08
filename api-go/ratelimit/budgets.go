// Per-account budgets for the trainer, gym and library routes, in one place (rate-limit.go does
// the counting). A budget is per profile id, so a whole gym behind one address never shares one.
// Over budget the route answers 429 with Retry-After and code 'rate-limited'.
package ratelimit

import "sync"

// Budget is one budget's numbers.
type Budget struct {
	Max      int
	WindowMs float64
}

// BUDGETS is budgets.js's table, by the name the routes take.
var BUDGETS = map[string]Budget{
	// Trainer side (design 8.3)
	"trainer.code":    {Max: 20, WindowMs: 24 * hourMs}, // new invite codes per trainer per day
	"trainer.list":    {Max: 120, WindowMs: hourMs},     // member list and requests
	"trainer.detail":  {Max: 600, WindowMs: hourMs},     // one member's projection (dashboard, later)
	"trainer.ops":     {Max: 300, WindowMs: hourMs},     // writes into members' plans (later)
	"trainer.comment": {Max: 100, WindowMs: hourMs},
	"trainer.photo":   {Max: 1200, WindowMs: hourMs}, // progress photos, one file per call
	"trainer.answer":  {Max: 300, WindowMs: hourMs},  // confirm, decline, disconnect
	// Member side
	"sharing.read":  {Max: 600, WindowMs: hourMs}, // the sharing page, the log, the export
	"sharing.write": {Max: 60, WindowMs: hourMs},  // connect, change, disconnect, leave
	// Admin
	"admin.gyms": {Max: 300, WindowMs: hourMs},
	"data.admin": {Max: 300, WindowMs: hourMs}, // ADMIN_DATA_VIEW reads
	// Shared library (docs/dev/SHARED-LIBRARY-API.md)
	"library.list":    {Max: 600, WindowMs: hourMs},
	"library.publish": {Max: 20, WindowMs: hourMs},
	"library.edit":    {Max: 60, WindowMs: hourMs},
	"library.report":  {Max: 10, WindowMs: hourMs},
	"library.import":  {Max: 120, WindowMs: hourMs},
}

// BudgetsOptions mirrors createBudgets({ budgets, now }); a nil Budgets takes BUDGETS, a nil Now
// takes core.NowMs.
type BudgetsOptions struct {
	Budgets map[string]Budget
	Now     func() float64
}

// Budgets is one window per budget, swept every minute.
type Budgets struct {
	wins map[string]*Window
	done chan struct{}
	once sync.Once
}

func NewBudgets(o BudgetsOptions) *Budgets {
	if o.Budgets == nil {
		o.Budgets = BUDGETS
	}
	b := &Budgets{wins: make(map[string]*Window, len(o.Budgets)), done: make(chan struct{})}
	for name, spec := range o.Budgets {
		b.wins[name] = NewWindow(WindowOptions{Max: spec.Max, WindowMs: spec.WindowMs, Now: o.Now})
	}
	sweeper(b.done, b.sweep)
	return b
}

// Take is 0 within budget, else the seconds to wait. An unknown name panics, as take() throws.
func (b *Budgets) Take(name, key string) int {
	w := b.wins[name]
	if w == nil {
		panic("unknown budget " + name)
	}
	return w.Take(key)
}

func (b *Budgets) sweep() {
	for _, w := range b.wins {
		w.Sweep()
	}
}

// Stop ends the sweep timer.
func (b *Budgets) Stop() { b.once.Do(func() { close(b.done) }) }

// CodeGuard is createCodeGuard's pair of counters: guessing codes, per address and per account,
// 10 wrong ones free, then a pause that doubles.
type CodeGuard struct {
	Addr *Backoff
	Acct *Backoff
}

// CodeGuardOptions mirrors createCodeGuard({ now }).
type CodeGuardOptions struct {
	Now func() float64
}

func NewCodeGuard(o CodeGuardOptions) CodeGuard {
	mk := func() *Backoff {
		return NewBackoff(BackoffOptions{
			Free: 10, BaseMs: minuteMs, MaxMs: hourMs, ForgetMs: 24 * hourMs, Now: o.Now,
		})
	}
	return CodeGuard{Addr: mk(), Acct: mk()}
}
