/*
	Running Coach jobs, and owning their results.

Why the server owns proposals instead of the synced state blob: a client PUTs its whole state and
the newest `_ts` wins. A scheduled review that wrote its proposal in there would be erased without
trace by the next device to sync an older copy. So the proposal lives here, in a file this server
alone writes, until the user decides what to do with it — at which point the *client* applies it to
the plan and the outcome joins the synced log, which is exactly where an audit trail belongs.

Everything here is deliberately in-process and file-backed. A single-core box running one
household's gym app does not need a job queue with a broker; it needs jobs that cannot pile up,
cannot run forever, and cannot lie about what happened when the container restarts.

Locking: everything here expects core.Mu held, as a route has it. The pipeline's provider call runs
inside core.Yield (the JS `await`), and the job goroutines take the lock with core.Locked around
every piece of shared state.

Ported from api/coach/jobs.js.
*/
package coachjobs

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"app/coachadapters"
	"app/coachconfig"
	"app/coachkit"
	"app/coachpayload"
	"app/coachpipeline"
	"app/coachrun"
	"app/core"
	"app/services"
)

// MAX_CONCURRENT: these are minutes-scale jobs on often-single-core boxes.
const (
	maxConcurrent = 2
	pendingDays   = 14 // FR-33
	historyMax    = 20
)

func coachDir() string { return core.Path("coach") }
func userFile(uid string) string {
	return filepath.Join(coachDir(), core.SafeID(uid)+".json")
}

// empty is the record every read starts from.
func empty() core.Obj {
	return core.Obj{"daily": nil, "current": nil, "pending": nil, "history": core.Arr{}}
}

// ReadUser is readUser: one profile's record, or the empty one.
func ReadUser(uid string) core.Obj {
	rec := empty()
	raw, err := os.ReadFile(userFile(uid))
	if err != nil {
		return rec
	}
	var v any
	if core.Unmarshal(raw, &v) != nil {
		return rec
	}
	if m, ok := v.(core.Obj); ok {
		for k, val := range m {
			rec[k] = val
		}
	}
	return rec
}

func writeUser(uid string, rec core.Obj) error {
	if err := os.MkdirAll(coachDir(), 0o700); err != nil {
		return err
	}
	text, err := core.Marshal(rec)
	if err != nil {
		return err
	}
	return core.AtomicWrite(userFile(uid), text, 0o600)
}

func patchUser(uid string, patch core.Obj) (core.Obj, error) {
	rec := ReadUser(uid)
	for k, v := range patch {
		rec[k] = v
	}
	return rec, writeUser(uid, rec)
}

/*
	Consent revoked, profile deleted, "reset everything" — no server-side residue (FR-51).

Today's job count is the one thing that stays: it is the spending record the daily cap reads, not
the profile's data, and forgetting must not hand out a fresh cap; the record outlives the day only
until the next job or forget touches it, and counts for nothing once the date has passed. A job
still waiting in the queue is dropped here; one already mid-call is cancelled where the adapter can
be (the HTTP ones — a spawned runtime runs to its end), and either way finishes without writing
anything back (see finish).
*/
func ClearUser(uid string) error {
	daily := core.Sub(ReadUser(uid), "daily")
	_ = os.Remove(userFile(uid))
	var err error
	if daily != nil && core.Str(daily, "date") == todayISO() {
		rec := empty()
		rec["daily"] = daily
		err = writeUser(uid, rec)
	}
	for i, j := range queue {
		if j.UID == uid {
			queue = append(queue[:i:i], queue[i+1:]...)
			delete(inflight, uid)
			break
		}
	}
	if cancel := aborts[uid]; cancel != nil {
		cancel()
	}
	forgetSeq[uid]++
	Invalidate()
	return err
}

// RemoveUser: the account is deleted — its Coach record (plans waiting for a yes, the history, the
// compare-with-others switch) goes with it, today's count too, and any job of its stops.
func RemoveUser(uid string) error {
	if err := ClearUser(uid); err != nil {
		return err
	}
	_ = os.Remove(userFile(uid))
	return nil
}

var stateName = regexp.MustCompile(`^state-[a-zA-Z0-9_-]+\.json$`)

// ListUserIds is every profile with a state file — the population a cohort is drawn from.
func ListUserIds() []string {
	entries, err := os.ReadDir(core.DataDir)
	if err != nil {
		return nil
	}
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		name := e.Name()
		if stateName.MatchString(name) {
			out = append(out, name[6:len(name)-5])
		}
	}
	return out
}

/* ---------- "compare with others" opt-in ----------
Held here, in the server's own per-profile record, rather than in the synced state: the flag
decides whether this person's numbers reach other people, and a stale device syncing an older copy
of S must not be able to flip it back on. */

// IsSharing is isSharing: this profile's own opt-in.
func IsSharing(uid string) bool { return core.Truthy(ReadUser(uid)["share"]) }

// SetShare is setShare. The cohort is invalidated so an opt-out takes effect at once.
func SetShare(uid string, share bool) bool {
	if _, err := patchUser(uid, core.Obj{"share": share}); err != nil {
		log.Printf("coach: could not keep the sharing switch of %s %v", uid, err)
	}
	Invalidate()
	return share
}

// ReadState is readState: one profile's document, or nil.
func ReadState(uid string) core.Obj { return core.ReadState(uid) }

/* ---------- caps ---------- */

func todayISO() string { return core.JSSlice(core.ISO(core.NowMs()), 10) }

func bumpDaily(uid string) {
	rec := ReadUser(uid)
	d := todayISO()
	daily := core.Sub(rec, "daily")
	count := 1.0
	if core.Str(daily, "date") == d {
		count = core.Num(daily, "count") + 1
	}
	if _, err := patchUser(uid, core.Obj{"daily": core.Obj{"date": d, "count": count}}); err != nil {
		log.Printf("coach: could not count the job of %s %v", uid, err)
	}
}

// CapState is capState: today's spend for one profile, and the admin's limit (0 = unlimited).
func CapState(uid string) core.Obj {
	caps := core.Sub(coachconfig.Load(), "caps")
	rec := ReadUser(uid)
	used := 0.0
	if daily := core.Sub(rec, "daily"); core.Str(daily, "date") == todayISO() {
		used = core.Num(daily, "count")
	}
	return core.Obj{"used": used, "limit": core.Num(caps, "perProfileDaily")}
}

// The instance-wide count is kept the same way in coach.json, not read off the job log: the log
// keeps its last hundred entries, and a count that stops at a hundred is not a cap.
func bumpInstanceDaily() {
	cur := core.Sub(coachconfig.Load(), "daily")
	d := todayISO()
	count := 1.0
	if core.Str(cur, "date") == d {
		count = core.Num(cur, "count") + 1
	}
	coachconfig.Save(core.Obj{"daily": core.Obj{"date": d, "count": count}})
}

func instanceUsedToday() float64 {
	daily := core.Sub(coachconfig.Load(), "daily")
	if core.Str(daily, "date") == todayISO() {
		return core.Num(daily, "count")
	}
	return 0
}

/* ---------- status ---------- */

// Status is what the client polls. Expiry is enforced lazily here rather than on a timer.
func Status(uid string) core.Obj {
	rec := ReadUser(uid)
	pending := core.Sub(rec, "pending")
	if pending != nil && core.Truthy(pending["expiresAt"]) && core.Num(pending, "expiresAt") < core.NowMs() {
		archive(uid, rec, "expired")
		// Same shape as every other answer: the poll that happens to be the one which expires a
		// proposal must not be the one where the client's cap readout goes undefined.
		return core.Obj{"job": nil, "pending": nil, "cap": CapState(uid)}
	}
	out := core.Obj{"job": nil, "pending": nil, "cap": CapState(uid), "last": lastOutcome(rec)}
	if cur := core.Sub(rec, "current"); cur != nil {
		out["job"] = core.Obj{"id": cur["id"], "kind": cur["kind"], "state": cur["state"], "startedAt": cur["startedAt"]}
	}
	if pending != nil {
		out["pending"] = pending
	}
	// How the most recent job ended, so the chat can say "nothing to change" or "that failed" in
	// the Coach's own bubble rather than leaving a job that silently stopped appearing.
	return out
}

// lastOutcome is the tail of the history as the poll reports it.
func lastOutcome(rec core.Obj) core.Obj {
	history := core.List(rec, "history")
	if len(history) == 0 {
		return nil
	}
	h, _ := history[len(history)-1].(core.Obj)
	if h == nil {
		return nil
	}
	out := core.Obj{"id": h["id"], "kind": h["kind"], "outcome": h["outcome"], "errorClass": nil, "at": h["at"]}
	if core.Truthy(h["errorClass"]) {
		out["errorClass"] = h["errorClass"]
	}
	if m := core.Str(h, "message"); m != "" {
		out["message"] = m
	}
	if core.Str(h, "trigger") == "scheduled" {
		out["trigger"] = "scheduled"
	}
	if r, ok := h["reading"]; ok && core.Truthy(r) {
		out["reading"] = r
	}
	return out
}

func archive(uid string, rec core.Obj, outcome string) {
	p := core.Sub(rec, "pending")
	history := core.List(rec, "history")
	history = append(history, core.Obj{"id": p["id"], "kind": p["kind"], "outcome": outcome, "at": core.NowMs()})
	patchUser(uid, core.Obj{"pending": nil, "history": tail(history, historyMax)})
}

func tail(a core.Arr, n int) core.Arr {
	if len(a) > n {
		return a[len(a)-n:]
	}
	return a
}

/* ---------- the queue ---------- */

var (
	queue     []*job
	running   int
	inflight  = map[string]bool{}   // uids with a job queued or running (FR-07 single-flight)
	forgetSeq = map[string]int{}    // uid → bumped by every ClearUser; a job carries what it saw
	aborts    = map[string]func(){} // uid → cancel of the provider call in flight, for ClearUser
)

// CoachError is a refusal the routes layer maps to an HTTP status: `off`, `busy`, `cap`, `consent`,
// `shared`, `unprivileged`.
type CoachError struct {
	Code    string
	Message string
	Status  int
}

func (e *CoachError) Error() string { return e.Message }

// httpFor is routes.js's HTTP_FOR; anything unlisted is a 400.
var httpFor = map[string]int{
	"off": 503, "busy": 409, "cap": 429, "consent": 403, "shared": 409, "unprivileged": 503,
}

func coachError(code, message string) *CoachError {
	status := httpFor[code]
	if status == 0 {
		status = 400
	}
	return &CoachError{Code: code, Message: message, Status: status}
}

// ClampMessage clamps a free-text note/refine message to the admin's configured `maxMessageLen`
// (issue #267). The one place this is enforced — routes.js only applies a generous sanity ceiling
// before a string reaches here, and payload.js's own bound exists purely so a caller that skips
// this module (the phone's in-process pipeline) still has a limit. "" is the JS null.
func ClampMessage(text string) string {
	if text == "" {
		return ""
	}
	max := 1000
	if v, ok := coachconfig.Load()["maxMessageLen"].(float64); ok && v != 0 {
		max = int(v)
	}
	return core.JSSlice(text, max)
}

// Options is enqueue's opts object. A zero value matches the JS undefined.
type Options struct {
	Kind      string // 'create' | 'review' | 'debrief' | 'ask' | 'adapt'
	Trigger   string // 'manual' | 'scheduled'; "" is 'manual'
	WorkoutID string
	Intake    any
	Note      string
	Refine    string
	Today     any
	Vitals    core.Obj
	Routines  any
	Focus     *coachpayload.Focus
	ActiveID  string
	Lang      string
}

// job is the in-memory job; `today`, `vitals`, `routines` and `focus` never reach the profile file.
type job struct {
	ID        string
	UID       string
	ForgetSeq int
	Kind      string
	Trigger   string
	WorkoutID string
	Intake    any
	Note      string
	Refine    string
	Today     any
	Vitals    core.Obj
	Routines  any
	Focus     *coachpayload.Focus
	ActiveID  string
	Lang      string
	StartedAt float64
}

// Enqueue is enqueue: throws a *CoachError with a code the routes layer maps to an HTTP status.
func Enqueue(uid string, opts Options) (core.Obj, error) {
	if !coachconfig.IsEnabled() || !coachconfig.IsConnected() {
		return nil, coachError("off", "the Coach is not set up on this instance")
	}
	if inflight[uid] {
		return nil, coachError("busy", "the Coach is already thinking about your training")
	}

	S := ReadState(uid)
	// Consent is enforced here, server-side, not by the screen that collects it: a UI-only gate is
	// not a gate (FR-08/13).
	if !core.Truthy(coachConsent(S)["agreedAt"]) {
		return nil, coachError("consent", "the Coach needs your go-ahead first")
	}

	// Whose account pays. In instance mode the credential binds to the first profile that spends
	// it and every other profile is refused outright — not warned. A warning would move the
	// decision onto whoever clicks past it, and the decision is about spending somebody else's
	// personal subscription.
	cred := coachconfig.CredentialFor(uid)
	if !cred.OK {
		if cred.Reason == "shared-account" {
			return nil, coachError("shared", cred.Message)
		}
		return nil, coachError("off", "this profile has no provider account connected")
	}
	// The privilege drop is what keeps a provider runtime out of ./data. If it cannot be
	// performed, there is no job — see coachrun.CanDropPrivileges for why this is not a warning
	// either. A provider that spawns nothing has no process to drop, and is not refused for it.
	// Asked before the bind below: a job refused here spends nothing, so it must not bind.
	cfg := coachconfig.Load()
	if refusal := coachrun.PrivilegeRefusal(coachadapters.AdapterFor(core.Str(cfg, "provider"))); refusal != "" {
		return nil, coachError("unprivileged", refusal)
	}

	// The caps, before the bind for the same reason: a job refused for the day spends nothing.
	caps := core.Sub(cfg, "caps")
	cap := CapState(uid)
	if limit := core.Num(cap, "limit"); limit > 0 && core.Num(cap, "used") >= limit {
		return nil, coachError("cap", "daily limit reached")
	}
	if instance := core.Num(caps, "instanceDaily"); instance > 0 && instanceUsedToday() >= instance {
		return nil, coachError("cap", "this instance has reached its daily limit")
	}

	// Spending is what binds: a personal credential (setup token, OAuth) belongs to the first
	// profile that runs a job on it from here on; an API key binds to nobody and is shared.
	coachconfig.BindInstanceCredential(uid)

	trigger := opts.Trigger
	if trigger == "" {
		trigger = "manual"
	}
	j := &job{
		ID:        newJobID(),
		UID:       uid,
		ForgetSeq: forgetSeq[uid],
		Kind:      opts.Kind,
		Trigger:   trigger,
		WorkoutID: core.JSSlice(opts.WorkoutID, 40),
		Intake:    opts.Intake,
		Note:      ClampMessage(opts.Note),
		Refine:    ClampMessage(opts.Refine),
		// A question's running session, sent by the phone (the server never holds `active`). Kept
		// on the in-memory job only, never in the user's file; the payload builder bounds it.
		Today: todayOf(opts.Kind, opts.Today),
		// The phone's health summary (sleep, heart rate, steps), only sent when the person shares
		// health with the Coach. In memory like `today`; the payload builder bounds it.
		Vitals: vitalsOf(opts.Kind, opts.Vitals),
		// Library routines the app found for a question (coachlib.CleanHits bounds them).
		Routines: routinesOf(opts.Kind, opts.Routines),
		// An adapt job's exercise and reason, and the session it belongs to (so the phone can tell
		// a proposal for this workout from one for a workout that has ended).
		Focus:     focusOf(opts.Kind, opts.Focus),
		ActiveID:  activeIDOf(opts.Kind, opts.ActiveID),
		Lang:      coachpayload.LangTag(opts.Lang),
		StartedAt: core.NowMs(),
	}
	// The write comes first: if it fails, nothing is left held for a job that was never queued.
	if _, err := patchUser(uid, core.Obj{"current": core.Obj{
		"id": j.ID, "kind": j.Kind, "state": "queued", "startedAt": j.StartedAt,
	}}); err != nil {
		return nil, err
	}
	inflight[uid] = true
	// Counted at enqueue, not at completion: the cap exists to bound what one profile can spend of
	// the owner's provider account, and queueing twenty jobs spends it whether or not the
	// twentieth ever finishes.
	bumpDaily(uid)
	bumpInstanceDaily()
	queue = append(queue, j)
	pump()
	return core.Obj{"id": j.ID}, nil
}

func newJobID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%016x", core.NowMs())
	}
	return hex.EncodeToString(b)
}

func objectOf(v any) any {
	switch v.(type) {
	case core.Obj, core.Arr:
		return v
	}
	return nil
}

func intakeOf(v any) core.Obj {
	if o, ok := v.(core.Obj); ok {
		return o
	}
	return nil
}

func todayOf(kind string, v any) any {
	if kind == "ask" || kind == "adapt" {
		return objectOf(v)
	}
	return nil
}

func vitalsOf(kind string, v core.Obj) core.Obj {
	if kind == "ask" || kind == "review" {
		return v
	}
	return nil
}

func routinesOf(kind string, v any) any {
	if kind != "ask" {
		return nil
	}
	switch a := v.(type) {
	case core.Arr:
		if len(a) > 8 {
			return a[:8]
		}
		return a
	case []core.Obj:
		if len(a) > 8 {
			return a[:8]
		}
		return a
	}
	return nil
}

func focusOf(kind string, v *coachpayload.Focus) *coachpayload.Focus {
	if kind == "adapt" {
		return v
	}
	return nil
}

func activeIDOf(kind, v string) string {
	if kind == "adapt" {
		return core.JSSlice(v, 64)
	}
	return ""
}

// pump starts queued jobs while there is room. core.Mu must be held.
//
// The `current: running` write happens here rather than in the job's goroutine because that is
// where the Node event loop puts it: execute() runs synchronously up to its first await, so by the
// time enqueue returns the profile's file already says running. Writing it later would let a
// forget fall between the two and leave a spinner behind.
func pump() {
	for running < maxConcurrent && len(queue) > 0 {
		j := queue[0]
		queue = queue[1:]
		running++
		if _, err := patchUser(j.UID, core.Obj{"current": core.Obj{
			"id": j.ID, "kind": j.Kind, "state": "running", "startedAt": j.StartedAt,
		}}); err != nil {
			log.Printf("coach job crashed %s %v", j.ID, err)
			finish(j, result{Outcome: "failed", ErrorClass: "internal"})
			running--
			delete(inflight, j.UID)
			continue
		}
		go runOne(j)
	}
}

// WhyUnusable is why an answer was rejected, for the admin card: "Couldn't use" with no reason
// left people guessing whether the model, the key or the app was at fault. The validator's own
// lines say which rule broke; quoted values are cut out, because they can carry a routine name or
// other words from the person's plan, and the instance log carries outcomes, not content
// (FR-12/42). "" is the JS null.
func WhyUnusable(errors []string) string {
	if len(errors) == 0 {
		return ""
	}
	if len(errors) > 3 {
		errors = errors[:3]
	}
	parts := make([]string, 0, len(errors))
	for _, e := range errors {
		parts = append(parts, quoted.ReplaceAllString(e, `"…"`))
	}
	return core.JSSlice(strings.Join(parts, "; "), 300)
}

var quoted = regexp.MustCompile(`"[^"]*"`)

// result is what finish records: the JS object with `pending` either absent (keep the one held) or
// present (null clears it).
type result struct {
	Outcome    string
	ErrorClass string
	Detail     string
	Reading    string
	Pending    core.Obj
	PendingSet bool
}

// notification is a ready proposal whose push must be sent outside core.Mu (SendPush takes it).
type notification struct {
	uid     string
	pending core.Obj
}

// finish records one job's end: one short line for the person, one detailed line for whoever runs
// the box. The class is what the app translates; `message` is the same thing in words, for a client
// that does not know the class yet and for the admin card. `detail` is the provider's own (redacted
// by the pipeline) account of what it refused, and it never leaves the server: it names models,
// plans and endpoints, which is the owner's business and not a lifter's.
func finish(j *job, r result) *notification {
	message := ""
	if r.Outcome == "failed" {
		message = coachkit.UserMessageFor(r.ErrorClass, r.Detail)
	}
	now := core.NowMs()
	if r.Outcome == "failed" && r.ErrorClass != "forgotten" {
		class := r.ErrorClass
		if class == "" {
			class = "internal"
		}
		line := fmt.Sprintf("coach job %s (%s) failed [%s]", j.ID, j.Kind, class)
		if r.Detail != "" {
			line += ": " + r.Detail
		}
		log.Print(line)
	}
	entry := core.Obj{
		"at": core.ISO(now), "uid": j.UID, "kind": j.Kind, "trigger": j.Trigger,
		"outcome": r.Outcome, "errorClass": nil, "ms": now - j.StartedAt, "detail": nil, "message": nil,
	}
	if r.ErrorClass != "" {
		entry["errorClass"] = r.ErrorClass
	}
	if r.Detail != "" {
		entry["detail"] = r.Detail
	}
	if message != "" {
		entry["message"] = message
	}
	coachconfig.LogJob(entry)
	// Forgotten while it ran: the record is gone and stays gone, and nobody is notified. The job
	// still ran and still spent, which is why the instance log above keeps its line.
	if forgetSeq[j.UID] != j.ForgetSeq {
		return nil
	}
	rec := ReadUser(j.UID)
	h := core.Obj{
		"id": j.ID, "kind": j.Kind, "trigger": j.Trigger, "outcome": r.Outcome,
		"errorClass": nil, "at": now,
	}
	if r.ErrorClass != "" {
		h["errorClass"] = r.ErrorClass
	}
	// The short line lives beside the class, so the chat can say something specific even when the
	// client has no translated line for a class it has not seen before.
	if message != "" {
		h["message"] = message
	}
	// "Nothing to change" is an answer with a reason attached, and throwing the reason away leaves
	// the user with a job that finished and nothing to show for it. It lives here, in the profile's
	// own file — deliberately not in `detail`, which goes to the instance log the admin card
	// renders, and which carries counts and outcomes only (FR-12/42).
	if r.Reading != "" {
		h["reading"] = core.JSSlice(r.Reading, 4000)
	}
	pending := rec["pending"]
	if r.PendingSet {
		pending = r.Pending
	}
	next := core.Obj{}
	for k, v := range rec {
		next[k] = v
	}
	next["current"] = nil
	next["pending"] = pending
	next["history"] = tail(append(core.List(rec, "history"), h), historyMax)
	if err := writeUser(j.UID, next); err != nil {
		// A failed bookkeeping write must not become a lost job: it is logged and the poll's
		// `current` stays as it was, exactly as the JS's second catch does.
		log.Printf("coach finish failed %s %v", j.ID, err)
		return nil
	}
	if r.Outcome == "ready" && onProposal != nil {
		return &notification{uid: j.UID, pending: r.Pending}
	}
	return nil
}

// onProposal is set by server.js's boot so a finished job can raise a push notification without
// this module importing the web-push plumbing (and dragging it into every test that touches the
// queue).
var onProposal func(uid string, pending core.Obj)

// SetProposalHook is setProposalHook. The hook runs without core.Mu held.
func SetProposalHook(fn func(uid string, pending core.Obj)) { onProposal = fn }

// runOne is one job's whole life on its own goroutine.
func runOne(j *job) {
	var n *notification
	core.Locked(func() {
		defer func() {
			if p := recover(); p != nil {
				log.Printf("coach job crashed %s %v", j.ID, p)
				n = finish(j, result{Outcome: "failed", ErrorClass: "internal"})
			}
		}()
		n = execute(j)
	})
	if n != nil {
		func() {
			defer func() {
				if p := recover(); p != nil {
					log.Printf("coach notify failed %v", p)
				}
			}()
			if onProposal != nil {
				onProposal(n.uid, n.pending)
			}
		}()
	}
	core.Locked(func() {
		running--
		delete(inflight, j.UID)
		pump()
	})
}

func coachConsent(S core.Obj) core.Obj {
	return core.Sub(core.Sub(S, "coach"), "consent")
}

func execute(j *job) *notification {
	// Forgotten or deleted before its turn came: no payload of theirs leaves, as a queued job the
	// JS dropped from its queue would never have run either.
	if forgetSeq[j.UID] != j.ForgetSeq {
		return finish(j, result{Outcome: "failed", ErrorClass: "forgotten"})
	}

	S := ReadState(j.UID)
	if S == nil {
		return finish(j, result{Outcome: "failed", ErrorClass: "nostate"})
	}
	// Checked again here, not only at enqueue: a job can wait behind two others, and consent
	// withdrawn or the Coach switched off in the meantime means no payload leaves for it.
	if !core.Truthy(coachConsent(S)["agreedAt"]) {
		return finish(j, result{Outcome: "failed", ErrorClass: "consent"})
	}
	if !coachconfig.IsEnabled() {
		return finish(j, result{Outcome: "failed", ErrorClass: "off"})
	}

	cfg := coachconfig.Load()
	provider := core.Str(cfg, "provider")
	adapter := coachadapters.AdapterFor(provider)
	if adapter == nil {
		return finish(j, result{Outcome: "failed", ErrorClass: "off"})
	}
	// The gate again, for the provider this job actually runs on: enqueue asked about the one
	// configured then, and a job that waited behind two others would otherwise spawn without the
	// drop if the admin had switched from an HTTPS provider to a runtime-backed one meanwhile.
	if refusal := coachrun.PrivilegeRefusal(adapter); refusal != "" {
		return finish(j, result{Outcome: "failed", ErrorClass: "unprivileged", Detail: refusal})
	}

	if j.Kind == "debrief" && coachpayload.FindWorkout(S, j.WorkoutID) == nil {
		return finish(j, result{Outcome: "failed", ErrorClass: "noworkout"})
	}

	var pendingCreate core.Obj
	if j.Refine != "" {
		pendingCreate = core.Sub(ReadUser(j.UID), "pending")
	}
	// Web research: a chat question, with the owner allowing it, a provider that has a search tool,
	// and the person having switched it on for themselves.
	useWeb := j.Kind == "ask" && core.Truthy(cfg["web"]) && coachconfig.ProviderMeta(cfg).Web &&
		core.Bool(core.Sub(S, "coach"), "web")
	handle, err := coachrun.HandleFor(j.UID)
	if err != nil {
		log.Printf("coach job crashed %s %v", j.ID, err)
		return finish(j, result{Outcome: "failed", ErrorClass: "internal"})
	}
	// The app says which language it is in. A scheduled review has no app behind it: a profile
	// that never picked a language then gets the instance's DEFAULT_LANG, like its screens do.
	lang := j.Lang
	if lang == "" && core.Bool(S, "langAuto") {
		lang = coachpayload.LangTag(core.Env("DEFAULT_LANG"))
	}
	o := coachpayload.Options{
		Handle: handle, Kind: j.Kind, Intake: intakeOf(j.Intake), Note: j.Note, Refine: j.Refine,
		Previous: pendingCreate["bundle"], WorkoutID: j.WorkoutID,
		Today: j.Today, Focus: j.Focus, Vitals: j.Vitals, Routines: j.Routines,
		Web: useWeb, Lang: lang,
	}
	// The room's medians ride along on a review or a debrief when the admin allows it and this
	// person opted in; nil otherwise, and the payload then carries no `cohort` at all.
	if j.Kind == "review" || j.Kind == "debrief" {
		o.Cohort = CohortForPayload(j.UID)
	}
	payload, err := coachpayload.Build(S, o)
	if err != nil {
		log.Printf("coach job crashed %s %v", j.ID, err)
		return finish(j, result{Outcome: "failed", ErrorClass: "internal"})
	}
	// The payload is paid for with the instance's key, and it is built from state the client
	// wrote. The builder bounds each field; a payload that is still bigger than any real training
	// history makes is refused here, before a provider is called, rather than sent and billed.
	if size := coachpayload.SizeChars(payload); size > coachpayload.MaxPayloadChars {
		return finish(j, result{Outcome: "failed", ErrorClass: "toolarge",
			Detail: fmt.Sprintf("payload of %dk characters", int(math.Round(float64(size)/1000)))})
	}

	// An HTTPS provider has no child process, so no directory for one to live in either.
	jobDir := ""
	if adapter.Spawns() {
		jobDir, err = os.MkdirTemp("", "coach-")
		if err != nil {
			log.Printf("coach job crashed %s %v", j.ID, err)
			return finish(j, result{Outcome: "failed", ErrorClass: "internal"})
		}
	}
	dir := jobDir
	if dir == "" {
		dir = os.TempDir()
	}
	cred := coachconfig.CredentialFor(j.UID)
	env := objEnv(coachconfig.JobEnv(dir, &cred))

	ctx, cancel := context.WithCancel(context.Background())
	aborts[j.UID] = cancel
	defer func() {
		delete(aborts, j.UID)
		cancel()
		if jobDir != "" {
			removeJobDir(jobDir, coachrun.UnprivilegedIDs())
		}
	}()
	if jobDir != "" {
		if ids := coachrun.UnprivilegedIDs(); ids != nil {
			shareJobDir(jobDir, ids)
		}
	}

	timeout := TimeoutMs()
	model := coachconfig.ModelFor(cfg, provider)
	maxTokens := int(core.Num(cfg, "maxOutputTokens"))
	invoke := func(req coachpipeline.Request) coachpipeline.Result {
		var out coachadapters.Result
		// The provider call is the `await` that releases the event loop in Node.
		core.Yield(func() {
			out = adapter.Invoke(coachadapters.InvokeOpts{
				Cfg: cfg, Prompt: req.Prompt, System: req.System, Schema: req.Schema,
				JobDir: jobDir, Env: env, Model: req.Model, TimeoutMs: req.TimeoutMs,
				// The HTTP adapters take the fetch and the cancellation they are given; the
				// runtime adapters ignore both.
				MaxTokens: maxTokens, Web: useWeb, Fetch: coachrun.FetchFor(req.TimeoutMs), Ctx: ctx,
			})
		})
		return coachpipeline.Result{
			Code: out.Code, Text: out.Text, Stderr: out.Stderr, TimedOut: out.TimedOut, SpawnError: out.SpawnError,
			Sources: out.Sources,
		}
	}
	attempt := coachpipeline.Run(coachpipeline.Options{
		Adapter: coachpipeline.Adapter{Spawns: adapter.Spawns(), Invoke: invoke},
		Cfg:     cfg, Kind: j.Kind, Payload: payload, Model: model, TimeoutMs: timeout,
	})
	if !attempt.OK {
		// Cancelled by a forget, not failed by the provider: the log must not blame the job budget.
		class := attempt.ErrorClass
		if ctx.Err() != nil {
			class = "forgotten"
		}
		detail := attempt.Detail
		if detail == "" {
			detail = WhyUnusable(attempt.Errors)
		}
		return finish(j, result{Outcome: "failed", ErrorClass: class, Detail: detail})
	}
	if attempt.NoChange {
		return finish(j, result{Outcome: "nochange", PendingSet: true, Reading: attempt.Reading})
	}
	// A question whose answer is a plan or a change-set waits as that kind.
	kind := attempt.Kind
	if kind == "" {
		kind = j.Kind
	}
	now := core.NowMs()
	iteration := 1.0
	if j.Refine != "" {
		iteration = core.Num(pendingCreate, "iteration")
		if iteration == 0 {
			iteration = 1
		}
		iteration++
	}
	pending := core.Obj{
		"id": j.ID, "kind": kind,
		"createdAt": now, "expiresAt": now + pendingDays*86400000.0,
		"planHash":  coachkit.HashPlan(coachpayload.CanonicalPlan(S)),
		"iteration": iteration,
	}
	// Nobody asked for a scheduled one, so nobody is watching for it: a phone app has no web push,
	// and says so itself when it next comes to the foreground.
	if j.Trigger == "scheduled" {
		pending["trigger"] = "scheduled"
	}
	// A debrief names the session it read, so the card can show it after the fact.
	if j.Kind == "debrief" {
		pending["workout"] = coachpayload.WorkoutMeta(S, j.WorkoutID)
	}
	// A read answer gives back the proposal it was asked beside.
	if kind == "ask" || kind == "adapt" {
		pending["prev"] = coachkit.WaitingProposal(core.Sub(ReadUser(j.UID), "pending"), now)
	}
	if kind != j.Kind {
		pending["from"] = j.Kind
	}
	if j.Kind == "adapt" {
		pending["activeId"] = j.ActiveID
		pending["focus"] = payload["focus"]
	}
	for k, v := range attempt.Result {
		pending[k] = v
	}
	return finish(j, result{Outcome: "ready", Pending: pending, PendingSet: true})
}

// objEnv is the job environment as the adapters read it (decoded JSON, as config.JobEnv's writer
// and the adapters' reader disagree only in Go's type).
func objEnv(env map[string]string) core.Obj {
	out := make(core.Obj, len(env))
	for k, v := range env {
		out[k] = v
	}
	return out
}

/*
	Give the unprivileged `coach` user its job directory without locking this process out of it.

The obvious move is chown(jobDir, coach) — and it breaks the spawn outright: libuv chdir()s into
cwd BEFORE it drops to the child's uid, so the parent still has to be able to enter the directory
it just gave away; mkdtemp creates 0700, and a container started with `drop: [ALL]` has no
CAP_DAC_OVERRIDE for root to ignore that with.

So the directory stays owned by this process and `coach` reaches it through the group: 0770 with
the coach gid. The child can write, the parent can still chdir and still clean up afterwards, and
nobody else on the container can read it. chmod before chown, while this process is still the
owner — CAP_FOWNER is not in the capability set either.
*/
func shareJobDir(jobDir string, ids *coachrun.IDs) {
	_ = os.Chmod(jobDir, 0o770)
	_ = os.Chown(jobDir, int(ids.UID), int(ids.GID))
}

/*
	Remove a job directory whose contents belong to somebody else.

The child writes as `coach` and its own directories come out 0700/0755 coach-owned — this process
cannot unlink inside them without CAP_DAC_OVERRIDE. So the child's user clears its own files
(coachrun.Run drops to that user, as the JS spawnSync did), and this process removes the directory
it still owns. Best effort throughout: a leaked temp directory is a worse outcome than a failed job
only in the sense that it is not one.
*/
func removeJobDir(jobDir string, ids *coachrun.IDs) {
	if ids != nil {
		if entries, err := os.ReadDir(jobDir); err == nil && len(entries) > 0 {
			argv := make([]string, 0, len(entries)+1)
			argv = append(argv, "-rf")
			for _, e := range entries {
				argv = append(argv, filepath.Join(jobDir, e.Name()))
			}
			coachrun.Run("/bin/rm", argv, coachrun.RunOptions{TimeoutMs: 30000})
		}
	}
	_ = os.RemoveAll(jobDir)
}

/* ---------- decisions ---------- */

// Resolve is resolvePending's decision object.
type Resolve struct {
	ID        string
	Accepted  core.Arr
	Rejected  core.Arr
	Dismissed bool
}

// ResolvePending: the client has applied (or discarded) the pending proposal. Record it and clear.
func ResolvePending(uid string, o Resolve) core.Obj {
	rec := ReadUser(uid)
	pending := core.Sub(rec, "pending")
	// A decision names the proposal it is about: a late or resent one must not settle the next.
	if pending == nil || (o.ID != "" && core.Str(pending, "id") != o.ID) {
		return core.Obj{"ok": true}
	}
	outcome := "applied"
	if o.Dismissed {
		outcome = "dismissed"
	}
	h := core.Obj{
		"id": pending["id"], "kind": pending["kind"], "outcome": outcome,
		"accepted": len(o.Accepted), "rejected": len(o.Rejected), "at": core.NowMs(),
	}
	history := tail(append(core.List(rec, "history"), h), historyMax)
	// A read answer gives back the proposal it was asked beside.
	var back core.Obj
	if kind := core.Str(pending, "kind"); kind == "ask" || kind == "adapt" {
		back = coachkit.WaitingProposal(core.Sub(pending, "prev"), core.NowMs())
	}
	next := core.Obj{}
	for k, v := range rec {
		next[k] = v
	}
	next["pending"] = back
	next["history"] = history
	if err := writeUser(uid, next); err != nil {
		log.Printf("coach: could not settle the proposal of %s %v", uid, err)
	}
	return core.Obj{"ok": true}
}

/* ---------- admin test + boot recovery ---------- */

// TestRun is A2's "Test the Coach": the real adapter, a trivial round-trip, no user data anywhere
// near it. Runs with core.Mu held: the calls inside yield.
func TestRun() core.Obj {
	cfg := coachconfig.Load()
	provider := core.Str(cfg, "provider")
	adapter := coachadapters.AdapterFor(provider)
	if adapter == nil {
		return core.Obj{"ok": false, "error": "no provider configured"}
	}
	// The same gate as enqueue: this spawns the runtime a job would, and without the drop the
	// child runs as this process and can read ./data.
	if refusal := coachrun.PrivilegeRefusal(adapter); refusal != "" {
		return core.Obj{"ok": false, "error": refusal}
	}
	jobDir := ""
	if adapter.Spawns() {
		var err error
		jobDir, err = os.MkdirTemp("", "coach-test-")
		if err != nil {
			return core.Obj{"ok": false, "error": err.Error()}
		}
	}
	defer func() {
		if jobDir != "" {
			removeJobDir(jobDir, coachrun.UnprivilegedIDs())
		}
	}()
	dir := jobDir
	if dir == "" {
		dir = os.TempDir()
	}
	// No user asked for this, so there is no profile whose account is being spent. In instance
	// mode that is the bound profile's credential — the one the round-trip is meant to prove — and
	// in per-profile mode it is nobody's, which is the honest answer: an admin cannot test a
	// credential that belongs to a profile.
	cred := coachconfig.CredentialFor(coachconfig.BoundUidFor(cfg, ""))
	env := objEnv(coachconfig.JobEnv(dir, &cred))
	if jobDir != "" {
		if ids := coachrun.UnprivilegedIDs(); ids != nil {
			shareJobDir(jobDir, ids)
		}
	}
	var check coachadapters.CheckResult
	core.Yield(func() { check = adapter.Check(cfg, env) })
	if !check.OK {
		error := check.Error
		if error == "" {
			error = "the provider runtime could not be run"
		}
		return core.Obj{"ok": false, "error": error}
	}
	var r coachadapters.Result
	core.Yield(func() {
		r = adapter.Invoke(coachadapters.InvokeOpts{
			Cfg: cfg, JobDir: jobDir, Env: env, Model: coachconfig.ModelFor(cfg, provider),
			TimeoutMs: 90000, Fetch: coachrun.FetchFor(90000),
			Prompt: `Reply with exactly this JSON object and nothing else: {"coach_contract":1,"ok":true}`,
		})
	})
	if r.TimedOut {
		return core.Obj{"ok": false, "version": check.Version, "error": "the provider did not answer in time"}
	}
	if r.Code != 0 {
		text := strings.TrimSpace(r.Stderr)
		if text == "" {
			text = strings.TrimSpace(r.Text)
		}
		error := core.JSSlice(text, 300)
		if error == "" {
			error = "the provider runtime exited with an error"
		}
		return core.Obj{"ok": false, "version": check.Version, "error": error}
	}
	parsed := coachpayload.ExtractJSON(r.Text)
	answer, _ := parsed.Value.(core.Obj)
	if parsed.Error != "" || !core.Truthy(answer["ok"]) {
		return core.Obj{"ok": false, "version": check.Version, "error": "the provider answered, but not in the expected shape"}
	}
	return core.Obj{"ok": true, "version": check.Version}
}

// RecoverOnBoot: a job that was running when the process died is not coming back. Say so plainly
// and let the user retry, rather than leaving a spinner that never resolves or silently re-running
// work that may already have cost them a provider call.
func RecoverOnBoot() int {
	n := 0
	entries, err := os.ReadDir(coachDir())
	if err == nil {
		for _, e := range entries {
			name := e.Name()
			if !strings.HasSuffix(name, ".json") {
				continue
			}
			uid := strings.TrimSuffix(name, ".json")
			rec := ReadUser(uid)
			current := core.Sub(rec, "current")
			if current == nil {
				continue
			}
			h := core.Obj{
				"id": current["id"], "kind": current["kind"], "outcome": "failed",
				"errorClass": "restart", "at": core.NowMs(),
			}
			next := core.Obj{}
			for k, v := range rec {
				next[k] = v
			}
			next["current"] = nil
			next["history"] = tail(append(core.List(rec, "history"), h), historyMax)
			_ = writeUser(uid, next)
			n++
		}
	}
	if n > 0 {
		log.Printf("coach: cleared %d job(s) interrupted by restart", n)
	}
	return n
}

// TimeoutMs is TIMEOUT_MS: ten minutes by default, because a thinking model can take several and
// the answer streams (#1035), so the wait is a live connection. A local model on a small CPU box
// can need more still. COACH_JOB_TIMEOUT_MS overrides, never below one minute. Read per call so a
// test's own environment is the one used.
func TimeoutMs() float64 {
	n := 0.0
	if v := strings.TrimSpace(core.Env("COACH_JOB_TIMEOUT_MS")); v != "" {
		if f, err := strconv.ParseFloat(v, 64); err == nil {
			n = f
		}
	}
	if n == 0 {
		n = 10 * 60000
	}
	return math.Max(60000, n)
}

// server.js's Coach boot: the account-removal part, then boot recovery, the proposal notification
// and the local-model warmup.
func init() {
	core.OnRemoveUser(func(uid string) {
		// The Coach's own record of them: plans waiting for a yes, the job history, the cohort
		// switch, and any job of theirs still in flight.
		if err := RemoveUser(uid); err != nil {
			log.Printf("coach: could not remove the record of %s %v", uid, err)
		}
	})
	core.OnStart(func() error {
		// A job that was running when the process died is not coming back; say so rather than
		// leaving a spinner that never resolves.
		RecoverOnBoot()
		// A ready proposal is the one Coach event worth a notification. Failures and "nothing to
		// change" stay silent on purpose (FR-38/E4).
		SetProposalHook(func(uid string, pending core.Obj) {
			n := listLen(core.List(pending, "changes"))
			if n == 0 {
				return
			}
			body := fmt.Sprintf("%d suggestions after this week", n)
			if n == 1 {
				body = "1 suggestion after this week"
			}
			if services.SendPush == nil {
				return
			}
			if err := services.SendPush(uid, core.Obj{
				"title": "Your Coach has been reading", "body": body,
				"tag": "coach-proposal", "url": "#/coach",
			}); err != nil {
				log.Printf("coach notify failed %v", err)
			}
		})
		StartWarmup(nil)
		return nil
	})
}

func listLen(v any) int {
	switch a := v.(type) {
	case core.Arr:
		return len(a)
	case []core.Obj:
		return len(a)
	}
	return 0
}
