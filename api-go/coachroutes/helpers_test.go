/*
The JS tests' scaffolding for this package: a data directory with an admin profile, the fixture
provider, and a sample state (api/test/helpers.mjs).

Ported from api/test/helpers.mjs, for this package's tests.
*/
package coachroutes

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.laravel.com/laraveltest"

	"app/coachconfig"
	"app/coachjobs"
	"app/coachrun"
	"app/core"
	"app/tests"
)

// TestMain pins the privilege verdict the way the JS tests do: the drop fails closed on Linux unless
// the server is root and the image has a `coach` user, and that is not what these tests are about.
func TestMain(m *testing.M) {
	coachrun.ForcePrivilegeVerdict(&coachrun.Verdict{OK: true, Why: "pinned by the test suite"})
	code := m.Run()
	coachrun.ForcePrivilegeVerdict(nil)
	os.Exit(code)
}

// used collects every profile a test wrote a state for, so a cleanup can wait for its jobs.
var used []string

// app builds the Coach routes over a data directory holding an admin profile, so a real session
// cookie can be minted the way a device's would be.
func app(t *testing.T, env map[string]string) (*laraveltest.Client, string, string) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	db := `{"users":[
		{"id":"admin-1","name":"Admin","created":"2026-01-01T00:00:00.000Z","admin":true}],
		"creds":[],"subs":[],"invites":[]}`
	if err := os.WriteFile(filepath.Join(dir, "db.json"), []byte(db), 0o600); err != nil {
		t.Fatal(err)
	}
	full := map[string]string{"DATA_DIR": dir}
	for k, v := range env {
		full[k] = v
	}
	c := tests.NewWith(t, full, Routes)
	coachconfig.Reset()
	used = nil
	t.Cleanup(func() {
		waitIdle()
		coachconfig.Reset()
	})
	return c, core.MakeSession(core.UserByID("admin-1"), "c", 0), dir
}

func as(c *laraveltest.Client, token string) *laraveltest.Client {
	return c.WithHeader("Cookie", core.CookieName()+"="+token)
}

// fresh starts from an empty coach.json: reset only forgets the cache, and save merges over what is
// on disk, so a key filed by a previous test would otherwise still be there.
func fresh(t *testing.T, patch core.Obj) {
	t.Helper()
	coachconfig.Reset()
	cfg := core.Obj{
		"enabled": true, "provider": "fixture", "auth": core.Obj{}, "models": core.Obj{},
		"providerOptions": core.Obj{}, "boundUid": core.Obj{},
	}
	for k, v := range patch {
		cfg[k] = v
	}
	coachconfig.Save(cfg)
}

func writeState(t *testing.T, uid string, S core.Obj) {
	t.Helper()
	used = append(used, uid)
	core.Locked(func() {
		if err := core.WriteState(uid, S); err != nil {
			t.Fatal(err)
		}
	})
}

func daysAgo(n int) string {
	return time.Now().AddDate(0, 0, -n).UTC().Format("2006-01-02")
}

// sampleState is helpers.mjs's sampleState(): a profile that has consented and has some history.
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

// waitIdle blocks until no job of this test's profiles is queued or running.
func waitIdle() {
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		busy := false
		core.Locked(func() {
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

// settle waits the way the client does — by polling status — for the job to be gone.
func settle(t *testing.T, uid string) core.Obj {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var s core.Obj
		core.Locked(func() { s = coachjobs.Status(uid) })
		if s["job"] == nil {
			time.Sleep(20 * time.Millisecond)
			return s
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("job for %s never finished", uid)
	return nil
}

func statusOf(t *testing.T, uid string) core.Obj {
	t.Helper()
	var s core.Obj
	core.Locked(func() { s = coachjobs.Status(uid) })
	return s
}

func lastHistory(t *testing.T, uid string) core.Obj {
	t.Helper()
	var h core.Obj
	core.Locked(func() {
		history := core.List(coachjobs.ReadUser(uid), "history")
		if len(history) > 0 {
			h, _ = history[len(history)-1].(core.Obj)
		}
	})
	return h
}

func eq(t *testing.T, got, want any, what string) {
	t.Helper()
	if got != want {
		t.Fatalf("%s = %v, want %v", what, got, want)
	}
}
