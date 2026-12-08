/*
	The JS tests' scaffolding (api/test/helpers.mjs), for this package's tests.

Every module reads DATA_DIR per call, so a test may set it — but the config store keeps a cache
and core.DataDir is where this package's own files live, so both are set together and the cache
forgotten.
*/
package coachjobs

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"app/coachconfig"
	"app/coachpayload"
	"app/coachrun"
	"app/core"
	"app/netguard"
)

// TestMain pins the privilege verdict the way jobs.test.js does: the drop fails closed on Linux
// unless the server is root and the image has a `coach` user, and that is not what these tests are
// about. The one test that cares pins the opposite verdict for its own duration.
func TestMain(m *testing.M) {
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	code := m.Run()
	coachrun.ForcePrivilegeVerdict(nil)
	os.Exit(code)
}

// withMu runs f holding core.Mu, as a route does.
func withMu(f func()) {
	core.Mu.Lock()
	defer core.Mu.Unlock()
	f()
}

// tempData is tempData(): a data directory holding the instance secret, and the Coach set to the
// fixture provider.
func tempData(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	old := core.DataDir
	core.DataDir = dir
	t.Setenv("DATA_DIR", dir)
	t.Setenv("FIXTURE_MODE", "")
	coachconfig.Reset()
	t.Cleanup(func() {
		// A job still in flight would otherwise write into whatever DATA_DIR the next test (or no
		// test at all) has, once this one restored it.
		waitIdle()
		core.DataDir = old
		coachconfig.Reset()
	})
	withMu(func() { coachconfig.Save(core.Obj{"enabled": true, "provider": "fixture"}) })
	return dir
}

// waitIdle blocks until no job is queued or running, so a test's data directory can be retired.
func waitIdle() {
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var busy bool
		withMu(func() { busy = running > 0 || len(queue) > 0 })
		if !busy {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func writeState(t *testing.T, dir, uid string, S core.Obj) {
	t.Helper()
	raw, err := core.Marshal(S)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "state-"+uid+".json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func daysAgo(n int) string {
	return time.Now().AddDate(0, 0, -n).UTC().Format("2006-01-02")
}

// sampleState is helpers.mjs's sampleState(): a profile that has consented and has some history.
// Its dates follow the calendar so the review window always contains them.
func sampleState(over ...core.Obj) core.Obj {
	S := core.Obj{
		"unit": "kg", "lang": "en", "effort": "rpe", "targetW": 80.0,
		"coach": core.Obj{
			"consent": core.Obj{"agreedAt": core.ISO(core.NowMs()), "version": 1.0},
			"profile": core.Obj{"goal": "muscle", "daysPerWeek": 3.0, "equipment": core.Arr{"dumbbell"}},
		},
		"routines": core.Arr{core.Obj{
			"id": "r1", "name": "Full body A", "emoji": "💪", "prog": "linear",
			"ex": core.Arr{
				core.Obj{"id": "0001", "sets": 3.0, "reps": 10.0, "mode": "reps", "weight": 20.0, "prog": "linear"},
				core.Obj{"id": "0007", "sets": 3.0, "sec": 45.0, "mode": "time"},
			},
		}},
		"week":      core.Obj{"1": "r1", "3": "r1", "5": "r1"},
		"dayPlan":   core.Obj{},
		"exWeights": core.Obj{"0001": core.Obj{"w": 20.0}},
		"bodyweight": core.Arr{
			core.Obj{"d": daysAgo(20), "w": 78.0},
			core.Obj{"d": daysAgo(2), "w": 78.5},
		},
		"customEx": core.Arr{},
		"workouts": core.Arr{core.Obj{
			"id": "w1", "d": daysAgo(2), "name": "Full body A", "start": 1000.0,
			"end": 1000.0 + 45*60000, "vol": 600.0, "prs": core.Arr{},
			"entries": core.Arr{core.Obj{
				"id": "0001", "target": core.Obj{"sets": 3.0, "reps": 10.0, "weight": 20.0},
				"sets": core.Arr{
					core.Obj{"w": 20.0, "r": 10.0, "done": true, "rpe": 9.5},
					core.Obj{"w": 20.0, "r": 9.0, "done": true, "rpe": 10.0},
					core.Obj{"w": 20.0, "r": 8.0, "done": true, "rpe": 10.0},
				},
			}},
		}},
	}
	for _, o := range over {
		for k, v := range o {
			S[k] = v
		}
	}
	return S
}

func enqueue(t *testing.T, uid string, opts Options) core.Obj {
	t.Helper()
	var out core.Obj
	var err error
	withMu(func() { out, err = Enqueue(uid, opts) })
	if err != nil {
		t.Fatalf("enqueue %s %s: %v", uid, opts.Kind, err)
	}
	return out
}

func enqueueErr(t *testing.T, uid string, opts Options) error {
	t.Helper()
	var err error
	withMu(func() { _, err = Enqueue(uid, opts) })
	return err
}

func codeOf(t *testing.T, err error) string {
	t.Helper()
	if err == nil {
		t.Fatal("no refusal")
	}
	ce, ok := err.(*CoachError)
	if !ok {
		t.Fatalf("refusal is %T (%v), want *CoachError", err, err)
	}
	return ce.Code
}

// settle waits the way the client does — by polling status — for the job to be gone. It also waits
// for the queue's own record to clear, which the poll cannot see: finish() clears `current` a
// moment before the slot frees, and a test that enqueues straight after must not race that.
func settle(t *testing.T, uid string) core.Obj {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var s core.Obj
		var busy bool
		withMu(func() {
			s = Status(uid)
			busy = inflight[uid]
		})
		if s["job"] == nil && !busy {
			return s
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("job for %s never finished", uid)
	return nil
}

func lastHistory(t *testing.T, uid string) core.Obj {
	t.Helper()
	var h core.Obj
	withMu(func() {
		history := core.List(ReadUser(uid), "history")
		if len(history) > 0 {
			h, _ = history[len(history)-1].(core.Obj)
		}
	})
	return h
}

func saveCfg(t *testing.T, patch core.Obj) {
	t.Helper()
	withMu(func() { coachconfig.Save(patch) })
}

func coachLog(t *testing.T) core.Arr {
	t.Helper()
	var log core.Arr
	withMu(func() { log = core.List(coachconfig.Load(), "log") })
	return log
}

// logged waits until the instance log has n lines, as the JS test's logged() does.
func logged(t *testing.T, n int) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		if len(coachLog(t)) >= n {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("the instance log never reached %d lines (has %d)", n, len(coachLog(t)))
}

/*
	A provider on localhost that parks every request until the test lets it answer, so a job can be

caught mid-call or still waiting for a slot.
*/
type holdingProvider struct {
	srv  *httptest.Server
	mu   sync.Mutex
	held []chan string
	seen []core.Obj
}

func newHolding(t *testing.T) *holdingProvider {
	t.Helper()
	h := &holdingProvider{}
	h.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var m core.Obj
		core.Unmarshal(body, &m)
		ch := make(chan string, 1)
		h.mu.Lock()
		h.held = append(h.held, ch)
		h.seen = append(h.seen, m)
		h.mu.Unlock()
		// A response that ends (answered, or the caller hung up) leaves the parked set.
		defer func() {
			h.mu.Lock()
			for i, c := range h.held {
				if c == ch {
					h.held = append(h.held[:i:i], h.held[i+1:]...)
					break
				}
			}
			h.mu.Unlock()
		}()
		select {
		case content := <-ch:
			out, _ := core.Marshal(core.Obj{"choices": core.Arr{core.Obj{
				"finish_reason": "stop", "message": core.Obj{"content": content},
			}}})
			w.Header().Set("content-type", "application/json")
			w.Write(out)
		case <-r.Context().Done():
			// A caller that hangs up mid-call takes its parked response with it.
		}
	}))
	t.Cleanup(func() {
		// A failing test must not leave a handler parked (httptest's Close waits for it).
		h.answer(noChange)
		h.srv.Close()
	})
	return h
}

// use points the Coach at this server: an HTTPS provider spawns nothing, so no privilege drop is
// involved. Loopback is refused unless the admin's allow-list names it, which is what a test is.
func (h *holdingProvider) use(t *testing.T) {
	t.Helper()
	t.Setenv("INTEGRATIONS_ALLOW_LAN", "1")
	netguard.SetAllowedPrivateIPs("127.0.0.1")
	t.Cleanup(func() { netguard.SetAllowedPrivateIPs("") })
	saveCfg(t, core.Obj{
		"enabled": true, "provider": "compatible",
		"providerOptions": core.Obj{"compatible": core.Obj{"baseUrl": h.srv.URL}},
		"models":          core.Obj{"compatible": "local-model"},
	})
}

// until waits for exactly n requests parked with the provider — 0 means every caller has gone.
func (h *holdingProvider) until(t *testing.T, n int) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		h.mu.Lock()
		got := len(h.held)
		h.mu.Unlock()
		if got == n {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	h.mu.Lock()
	got := len(h.held)
	h.mu.Unlock()
	t.Fatalf("%d request(s) with the provider, want %d", got, n)
}

func (h *holdingProvider) seenCount() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.seen)
}

// body is the i-th request the provider saw, copied under the lock.
func (h *holdingProvider) body(i int) core.Obj {
	h.mu.Lock()
	defer h.mu.Unlock()
	if i >= len(h.seen) {
		return nil
	}
	return core.Clone(h.seen[i])
}

// answer lets every parked request go with this content.
func (h *holdingProvider) answer(content string) {
	h.mu.Lock()
	held := h.held
	h.held = nil
	h.mu.Unlock()
	for _, ch := range held {
		select {
		case ch <- content:
		default:
		}
	}
}

const noChange = `{"coach_contract":1,"nochange":true,"reading":"Steady."}`

// buildPayload is the JS test's payload.build(S, {handle, kind}) for the size check.
func buildPayload(t *testing.T, S core.Obj, kind string) core.Obj {
	t.Helper()
	p, err := coachpayload.Build(S, coachpayload.Options{Handle: strings.Repeat("h", 16), Kind: kind})
	if err != nil {
		t.Fatal(err)
	}
	return p
}
