// The outbox: every delivery an integration owes (a webhook POST now, a Strava upload later) is a
// job here first, written to DATA_DIR/integrations/outbox.json before anything is sent, so a
// restart or a host reset in the middle neither loses it nor sends it twice.
//
//	idempotency  Each job has a key ("webhook:<connection>:workout.finished:<workout id>"). A key
//	             that is queued, or was delivered in the last DONE_KEEP_MS, is not queued again:
//	             the same workout pushed by two devices, a sync retried after a 409, a backup
//	             restored over the profile, all end in one delivery.
//	retries      A failure the far side may get over (a timeout, a 5xx, a 429) is tried again after
//	             backoffDelay(attempt): 30 s doubling to at most 6 h, give or take a quarter
//	             (jitter, so a receiver that was down is not hit by every job at the same second),
//	             eight tries over about an hour. A Retry-After the receiver sent wins when it is
//	             longer. After MAX_ATTEMPTS, or at once for a refusal that will never change (a
//	             4xx), the job moves to `failed`, where the app's Retry button can bring it back.
//	rate limit   Token buckets per provider and per connection (rateOf), so one profile's burst
//	             cannot hammer a receiver or use up a provider's quota for everyone. A job that
//	             finds no token waits for one without spending an attempt.
//
// Bounded: MAX_JOBS in all, MAX_PER_USER per profile, FAILED_MAX failures kept. now and random are
// injectable so the tests can walk the clock.
//
// Run and every method run holding core.Mu, like a route: Deliver is the awaited part of the Node
// pass, so it runs under Mu too and releases it around its network wait with core.Yield.

package integrations

import (
	"container/list"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"math/rand"
	"os"
	"sort"
	"strings"
	"time"

	"app/core"
)

const (
	MAX_ATTEMPTS       = 8
	DONE_MAX           = 20_000
	MAX_JOBS           = 5_000
	MAX_PER_USER       = 200
	FAILED_MAX         = 200
	PAYLOAD_MAX        = 64 * 1024
	BASE_MS            = 30_000.0
	CAP_MS             = 6 * 3600_000.0
	RETRY_AFTER_CAP_MS = 6 * 3600_000.0
	DONE_KEEP_MS       = 45 * 86400_000.0
)

// BackoffDelay is how long to wait before attempt `attempt + 1`, after `attempt` failures
// (1-based).
func BackoffDelay(attempt int, random func() float64) float64 {
	if random == nil {
		random = rand.Float64
	}
	raw := math.Min(CAP_MS, BASE_MS*math.Pow(2, math.Max(0, float64(attempt-1))))
	return math.Round(raw * (0.75 + 0.5*random()))
}

// maxBucketKeys is createBuckets' maxKeys default.
const maxBucketKeys = 5000

type bucket struct {
	tokens float64
	at     float64
	el     *list.Element
}

// Buckets is createBuckets(): Take answers 0 (go) or the ms until a token.
type Buckets struct {
	now   func() float64
	m     map[string]*bucket
	order *list.List // of keys; front is the least recently used
}

// CreateBuckets makes token buckets on a clock (now nil is core.NowMs).
func CreateBuckets(now func() float64) *Buckets {
	if now == nil {
		now = core.NowMs
	}
	return &Buckets{now: now, m: map[string]*bucket{}, order: list.New()}
}

// Take spends one token for key, or answers how long until one is back (refillMs is the time one
// token takes to come back).
func (b *Buckets) Take(key string, capacity, refillMs float64) float64 {
	t := b.now()
	x := b.m[key]
	if x == nil {
		if len(b.m) >= maxBucketKeys {
			if front := b.order.Front(); front != nil {
				delete(b.m, front.Value.(string))
				b.order.Remove(front)
			}
		}
		x = &bucket{tokens: capacity, at: t}
		x.el = b.order.PushBack(key)
		b.m[key] = x
	} else {
		b.order.MoveToBack(x.el)
	}
	x.tokens = math.Min(capacity, x.tokens+(t-x.at)/refillMs)
	x.at = t
	if x.tokens >= 1 {
		x.tokens -= 1
		return 0
	}
	return math.Ceil((1 - x.tokens) * refillMs)
}

// Reset empties every bucket.
func (b *Buckets) Reset() {
	b.m = map[string]*bucket{}
	b.order.Init()
}

// Rate is one token bucket a job must pass: { key, capacity, refillMs }.
type Rate struct {
	Key      string
	Capacity float64
	RefillMs float64
}

// OutboxOptions is createOutbox's object: only File and Deliver are required.
type OutboxOptions struct {
	File string
	// Deliver sends one job. It runs holding core.Mu; release it around the network wait with
	// core.Yield, the way the Node code awaits there. An error is a retryable failure.
	Deliver     func(job core.Obj) (core.Obj, error)
	RateOf      func(job core.Obj) []Rate
	OnSettled   func(job, res core.Obj, final bool)
	Now         func() float64
	Random      func() float64
	Concurrency int
}

// Outbox is createOutbox().
type Outbox struct {
	file        string
	deliver     func(core.Obj) (core.Obj, error)
	rateOf      func(core.Obj) []Rate
	onSettled   func(core.Obj, core.Obj, bool)
	now         func() float64
	random      func() float64
	concurrency int

	buckets *Buckets
	jobs    []core.Obj
	done    core.Obj
	failed  []core.Obj

	running bool
	flight  int
	tried   map[string]float64
	busy    map[string]bool
	wake    chan struct{}
	timer   *time.Ticker
	stopCh  chan struct{}
	kick    bool
}

// CreateOutbox opens the queue file (a missing one starts empty).
func CreateOutbox(opt OutboxOptions) *Outbox {
	o := &Outbox{
		file:        opt.File,
		deliver:     opt.Deliver,
		rateOf:      opt.RateOf,
		onSettled:   opt.OnSettled,
		now:         opt.Now,
		random:      opt.Random,
		concurrency: opt.Concurrency,
		jobs:        []core.Obj{},
		done:        core.Obj{},
		failed:      []core.Obj{},
		wake:        make(chan struct{}, 1),
	}
	if o.now == nil {
		o.now = core.NowMs
	}
	if o.random == nil {
		o.random = rand.Float64
	}
	if o.concurrency <= 0 {
		o.concurrency = 2
	}
	o.buckets = CreateBuckets(o.now)
	if raw, err := os.ReadFile(o.file); err == nil {
		var d any
		if core.Unmarshal(raw, &d) != nil {
			core.LogError("integrations: outbox unreadable, starting empty", "invalid json")
		} else if doc, ok := d.(core.Obj); ok {
			for _, j := range core.Records(doc["jobs"]) {
				if okJobKey(j) {
					o.jobs = append(o.jobs, j)
					if len(o.jobs) >= MAX_JOBS {
						break
					}
				}
			}
			if done, ok := doc["done"].(core.Obj); ok {
				o.done = done
			}
			for _, j := range core.Records(doc["failed"]) {
				if okJobKey(j) {
					o.failed = append(o.failed, j)
				}
			}
			if len(o.failed) > FAILED_MAX {
				o.failed = o.failed[len(o.failed)-FAILED_MAX:]
			}
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		core.LogError("integrations: outbox unreadable, starting empty", err)
	}
	// A job that was being sent when the process stopped is due again: at-least-once, and the
	// receiver gets the same delivery id to tell (docs/INTEGRATIONS.md).
	for _, j := range o.jobs {
		delete(j, "running")
	}
	return o
}

// Enqueue answers "queued", "duplicate" or "full"; a job without a key is an error.
func (o *Outbox) Enqueue(job core.Obj) (string, error) {
	if !okJobKey(job) {
		return "", errors.New("job key required")
	}
	key := core.Str(job, "key")
	if _, done := o.done[key]; done || hasKey(o.jobs, key) || hasKey(o.failed, key) {
		return "duplicate", nil
	}
	if len(o.jobs) >= MAX_JOBS {
		return "full", nil
	}
	uid := core.Str(job, "uid")
	mine := 0
	for _, j := range o.jobs {
		if core.Str(j, "uid") == uid {
			mine++
		}
	}
	if mine >= MAX_PER_USER {
		return "full", nil
	}
	payload := job["payload"]
	body, err := core.Marshal(payload) // JSON.stringify(payload ?? null)
	if err != nil || len(body) > PAYLOAD_MAX {
		return "full", nil
	}
	now := o.now()
	stored := core.Obj{
		"key": key, "uid": uid, "payload": payload,
		"attempts": 0.0, "createdAt": now, "nextAt": now,
	}
	// JSON.stringify drops an undefined field, and so does this.
	for _, k := range []string{"id", "conn", "provider", "ev"} {
		if v, ok := job[k]; ok && v != nil {
			stored[k] = v
		}
	}
	o.jobs = append(o.jobs, stored)
	o.persist()
	o.soon()
	o.signal()
	return "queued", nil
}

// Run sends what is due. One pass at a time; returns when the pass is over. A slot frees as soon
// as its job ends, and a profile holds one slot at a time: a receiver that never answers makes
// that profile wait on itself, not everyone else. Oldest due job first; a job comes round again in
// the same pass only once it was rescheduled and is due (a retry behind a long pass).
func (o *Outbox) Run() {
	if o.running {
		o.signal() // a pass waiting on a slow job looks again for what came due
		return
	}
	o.running = true
	defer func() { o.running = false }()
	o.tried = map[string]float64{}
	o.busy = map[string]bool{}
	for {
		for o.flight < o.concurrency {
			var job core.Obj
			for _, x := range o.jobs {
				if core.Truthy(x["running"]) || o.busy[core.Str(x, "uid")] {
					continue
				}
				at := core.Num(x, "nextAt")
				if at > o.now() {
					continue
				}
				if seen, ok := o.tried[core.Str(x, "key")]; ok && at <= seen {
					continue
				}
				if job == nil || at < core.Num(job, "nextAt") {
					job = x
				}
			}
			if job == nil {
				break
			}
			// Rate limits first: no token is a wait, not a failure.
			held := false
			if o.rateOf != nil {
				for _, r := range o.rateOf(job) {
					if wait := o.buckets.Take(r.Key, r.Capacity, r.RefillMs); wait > 0 {
						job["nextAt"] = o.now() + wait
						held = true
						break
					}
				}
			}
			if held {
				continue
			}
			o.tried[core.Str(job, "key")] = o.now()
			o.busy[core.Str(job, "uid")] = true
			o.flight++
			job["running"] = true
			go o.send(job)
		}
		if o.flight == 0 {
			break
		}
		// Woken by a delivery ending or by signal(); racing the pending deliveries again on every
		// wake stacked a reaction on each of them per timer tick while one hung.
		core.Yield(func() { <-o.wake })
	}
}

// send is runOne: the delivery, then its bookkeeping, both holding core.Mu.
func (o *Outbox) send(job core.Obj) {
	core.Locked(func() {
		res, err := o.call(job)
		if err != nil {
			msg := err.Error()
			if msg == "" {
				msg = "delivery failed"
			}
			res = core.Obj{"ok": false, "retry": true, "msg": msg}
		}
		o.delivered(job, res)
		o.persist() // a pass can last long: save as each delivery ends
		o.signal()
	})
}

func (o *Outbox) call(job core.Obj) (res core.Obj, err error) {
	defer func() {
		if p := recover(); p != nil {
			err = fmt.Errorf("%v", p)
		}
	}()
	return o.deliver(job)
}

func (o *Outbox) delivered(job core.Obj, res core.Obj) {
	delete(job, "running")
	o.flight--
	delete(o.busy, core.Str(job, "uid"))
	key := core.Str(job, "key")
	if !hasKey(o.jobs, key) {
		return // dropped meanwhile (disconnected)
	}
	// Not now, and not a failure either (a paused connection): later, without spending an attempt.
	if core.Truthy(res["defer"]) {
		job["nextAt"] = o.now() + core.Num(res, "defer")
		return
	}
	attempts := core.Num(job, "attempts") + 1
	job["attempts"] = attempts
	if core.Truthy(res["ok"]) {
		o.jobs = withoutKey(o.jobs, key)
		o.done[key] = o.now()
		o.settled(job, res, true)
		return
	}
	final := !core.Truthy(res["retry"]) || attempts >= MAX_ATTEMPTS
	if final {
		o.jobs = withoutKey(o.jobs, key)
		failed := copyRecord(job)
		failed["failedAt"] = o.now()
		failed["msg"] = cut(jsText(res["msg"]), MSG_MAX)
		o.failed = append(o.failed, failed)
		if len(o.failed) > FAILED_MAX {
			o.failed = o.failed[len(o.failed)-FAILED_MAX:]
		}
	} else {
		after := math.Min(RETRY_AFTER_CAP_MS, math.Max(0, core.Num(res, "retryAfterMs")))
		job["nextAt"] = o.now() + math.Max(BackoffDelay(int(attempts), o.random), after)
	}
	o.settled(job, res, final)
}

func (o *Outbox) settled(job, res core.Obj, final bool) {
	if o.onSettled != nil {
		o.onSettled(job, res, final)
	}
}

// Start runs a pass every everyMs (5000 by default) and Kicks one soon.
func (o *Outbox) Start(everyMs ...float64) {
	if o.timer == nil {
		ms := 5000.0
		if len(everyMs) > 0 {
			ms = everyMs[0]
		}
		tk := time.NewTicker(time.Duration(ms) * time.Millisecond)
		stop := make(chan struct{})
		o.timer = tk
		o.stopCh = stop
		go func() {
			for {
				select {
				case <-stop:
					return
				case <-tk.C:
					core.Locked(o.Run)
				}
			}
		}()
	}
	o.soon()
}

// Stop ends the timer and any pending kick.
func (o *Outbox) Stop() {
	if o.stopCh != nil {
		close(o.stopCh)
		o.stopCh = nil
	}
	if o.timer != nil {
		o.timer.Stop()
		o.timer = nil
	}
	o.kick = false
}

// soon is the 20 ms setTimeout that starts a pass after a change (only while Start's timer runs,
// as in the Node original).
func (o *Outbox) soon() {
	if o.kick || o.timer == nil {
		return
	}
	o.kick = true
	stop := o.stopCh
	go func() {
		select {
		case <-time.After(20 * time.Millisecond):
		case <-stop:
			return
		}
		core.Locked(func() {
			o.kick = false
			o.Run()
		})
	}()
}

func (o *Outbox) signal() {
	select {
	case o.wake <- struct{}{}:
	default:
	}
}

// Retry queues the connection's failed jobs again from attempt 0. It answers how many.
func (o *Outbox) Retry(uid, conn string) int {
	mine := func(j core.Obj) bool {
		return core.Str(j, "uid") == uid && core.Str(j, "conn") == conn
	}
	var back []core.Obj
	for _, j := range o.failed {
		if mine(j) {
			back = append(back, j)
		}
	}
	if len(back) == 0 {
		return 0
	}
	kept := make([]core.Obj, 0, len(o.failed)-len(back))
	for _, j := range o.failed {
		if !mine(j) {
			kept = append(kept, j)
		}
	}
	o.failed = kept
	for _, j := range back {
		delete(j, "failedAt")
		delete(j, "msg")
		next := copyRecord(j)
		next["attempts"] = 0.0
		next["nextAt"] = o.now()
		o.jobs = append(o.jobs, next)
	}
	o.persist()
	o.soon()
	o.signal()
	return len(back)
}

// DropConnection drops the connection's queued and failed jobs.
func (o *Outbox) DropConnection(uid, conn string) {
	n := len(o.jobs) + len(o.failed)
	mine := func(j core.Obj) bool {
		return !(core.Str(j, "uid") == uid && core.Str(j, "conn") == conn)
	}
	o.jobs = keep(o.jobs, mine)
	o.failed = keep(o.failed, mine)
	if len(o.jobs)+len(o.failed) != n {
		o.persist()
	}
}

// DropUser drops everything the profile has queued, failed or delivered.
func (o *Outbox) DropUser(uid string) {
	notMine := func(j core.Obj) bool { return core.Str(j, "uid") != uid }
	o.jobs = keep(o.jobs, notMine)
	o.failed = keep(o.failed, notMine)
	for k := range o.done {
		if contains(k, ":"+uid+":") {
			delete(o.done, k)
		}
	}
	o.persist()
}

// Counts is the connection's queued and failed jobs.
func (o *Outbox) Counts(uid, conn string) (queued, failed int) {
	for _, j := range o.jobs {
		if core.Str(j, "uid") == uid && core.Str(j, "conn") == conn {
			queued++
		}
	}
	for _, j := range o.failed {
		if core.Str(j, "uid") == uid && core.Str(j, "conn") == conn {
			failed++
		}
	}
	return
}

// Snapshot is a deep copy of the queue (for the tests and a diagnosis).
func (o *Outbox) Snapshot() core.Obj {
	return core.Clone(core.Obj{"jobs": objList(o.jobs), "done": o.done, "failed": objList(o.failed)})
}

func (o *Outbox) prune() {
	cut := o.now() - DONE_KEEP_MS
	keys := make([]string, 0, len(o.done))
	for k, v := range o.done {
		if n, ok := finiteNum(v); ok && n >= cut {
			keys = append(keys, k)
		}
	}
	if len(keys) > DONE_MAX {
		sort.Slice(keys, func(i, j int) bool { return core.Num(o.done, keys[i]) < core.Num(o.done, keys[j]) })
		keys = keys[len(keys)-DONE_MAX:]
	}
	if len(keys) != len(o.done) {
		next := make(core.Obj, len(keys))
		for _, k := range keys {
			next[k] = o.done[k]
		}
		o.done = next
	}
}

func (o *Outbox) persist() {
	o.prune()
	text, err := core.Marshal(core.Obj{"jobs": objList(o.jobs), "done": o.done, "failed": objList(o.failed)})
	if err == nil {
		err = core.AtomicWrite(o.file, text, 0o600)
	}
	if err != nil {
		core.LogError("integrations: could not save the outbox", err)
	}
}

func okJobKey(job core.Obj) bool {
	key, ok := job["key"].(string)
	return ok && len(key) > 0 && len(key) <= 200
}

func hasKey(list []core.Obj, key string) bool {
	for _, j := range list {
		if core.Str(j, "key") == key {
			return true
		}
	}
	return false
}

func withoutKey(list []core.Obj, key string) []core.Obj {
	return keep(list, func(j core.Obj) bool { return core.Str(j, "key") != key })
}

func keep(list []core.Obj, f func(core.Obj) bool) []core.Obj {
	out := make([]core.Obj, 0, len(list))
	for _, j := range list {
		if f(j) {
			out = append(out, j)
		}
	}
	return out
}

// contains is String.prototype.includes.
func contains(s, sub string) bool { return strings.Contains(s, sub) }
