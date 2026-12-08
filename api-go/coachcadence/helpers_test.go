/*
	The JS tests' scaffolding (api/test/helpers.mjs), for this package's tests.

Every module reads DATA_DIR per call, so a test may set it — but the config store keeps a cache and
core.DataDir is where this package's own files live, so both are set together and the cache
forgotten.
*/
package coachcadence

import (
	"bytes"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"app/coachconfig"
	"app/coachjobs"
	"app/coachkit"
	"app/coachrun"
	"app/core"
)

// TestMain pins the privilege verdict the way the JS tests do: the drop fails closed on Linux unless
// the server is root and the image has a `coach` user, and that is not what these tests are about.
func TestMain(m *testing.M) {
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	code := m.Run()
	coachrun.ForcePrivilegeVerdict(nil)
	os.Exit(code)
}

// withMu runs f holding core.Mu, as a route or the tick does.
func withMu(f func()) {
	core.Mu.Lock()
	defer core.Mu.Unlock()
	f()
}

// used collects every profile a test wrote a state for, so a cleanup can wait for its jobs.
var used []string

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
	used = nil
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

// waitIdle blocks until no job of this test's profiles is queued or running.
func waitIdle() {
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		busy := false
		withMu(func() {
			for _, uid := range used {
				if coachjobs.Status(uid)["job"] != nil {
					busy = true
					return
				}
			}
		})
		if !busy {
			time.Sleep(20 * time.Millisecond) // the slot frees a moment after `current` clears
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func writeState(t *testing.T, dir, uid string, S core.Obj) {
	t.Helper()
	used = append(used, uid)
	withMu(func() {
		if err := core.WriteState(uid, S); err != nil {
			t.Fatal(err)
		}
	})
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

// coachOf is S.coach, for the tests that configure the cadence on the sample profile.
func coachOf(S core.Obj) core.Obj { return S["coach"].(core.Obj) }

// settle waits the way the client does — by polling status — for the job to be gone. finish() clears
// `current` a moment before the slot frees, so a tick straight after must not race that.
func settle(t *testing.T, uid string) core.Obj {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var s core.Obj
		withMu(func() { s = coachjobs.Status(uid) })
		if s["job"] == nil {
			time.Sleep(20 * time.Millisecond)
			return s
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("job for %s never finished", uid)
	return nil
}

// lastHistory is the newest line of a profile's job history.
func lastHistory(t *testing.T, uid string) core.Obj {
	t.Helper()
	var h core.Obj
	withMu(func() {
		history := core.List(coachjobs.ReadUser(uid), "history")
		if len(history) > 0 {
			h, _ = history[len(history)-1].(core.Obj)
		}
	})
	return h
}

func capUsed(t *testing.T, uid string) float64 {
	t.Helper()
	var used float64
	withMu(func() { used = core.Num(coachjobs.CapState(uid), "used") })
	return used
}

func historyLen(t *testing.T, uid string) int {
	t.Helper()
	var n int
	withMu(func() { n = len(core.List(coachjobs.ReadUser(uid), "history")) })
	return n
}

// syncBuf is a log sink a job's goroutine may write to while the test reads it.
type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// tickOnce runs one tick over these profiles with the log captured, as the JS tests capture
// console.log around a fake timer.
func tickOnce(t *testing.T, uids ...string) string {
	t.Helper()
	var buf syncBuf
	old := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(old)
	withMu(func() {
		tick(Deps{
			Users:   func() []string { return uids },
			UserNow: func(tz string) *coachkit.WallClock { return evening },
		})
	})
	return buf.String()
}

// tickNow is one tick with no log capture, for the tests that then wait for the job.
func tickNow(t *testing.T, uids ...string) {
	t.Helper()
	withMu(func() {
		tick(Deps{
			Users:   func() []string { return uids },
			UserNow: func(tz string) *coachkit.WallClock { return evening },
		})
	})
}

var evening = &coachkit.WallClock{Date: "2026-11-25", Hhmm: "20:00", Weekday: 3}

func resetWhy() { lastWhy = map[string]string{} }
