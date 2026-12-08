// The privilege gate and the child-process runner. Ported from the spawn.js behaviour that
// api/test/jobs.test.js, coach-limits.test.js, cadence-tick.test.js and routes.test.js pin, in
// the cases that can be tested without the coach config, queue or adapters.
package coachrun

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// TestHelperRun is the child the Run tests start: this test binary again, in the mode named by
// COACHRUN_MODE.
func TestHelperRun(t *testing.T) {
	mode := os.Getenv("COACHRUN_MODE")
	switch mode {
	case "echo":
		in, _ := io.ReadAll(os.Stdin)
		os.Stdout.WriteString("out:" + string(in))
		os.Stderr.WriteString("err")
	case "env":
		os.Stdout.WriteString(os.Getenv("COACHRUN_PARENT_ONLY") + "|" + os.Getenv("ONLY_ME"))
	case "exit":
		os.Exit(7)
	case "sleep":
		time.Sleep(5 * time.Second)
	case "big":
		chunk := bytes.Repeat([]byte("x"), 65536)
		for i := 0; i < 80; i++ {
			os.Stdout.Write(chunk)
		}
	}
	// The testing framework's own "PASS" would land in the streams the parent asserts on.
	if mode != "" {
		os.Exit(0)
	}
}

// io.ReadAll, kept behind one name so the helper above reads at a glance.
func helperEnv(mode string) map[string]string {
	env := map[string]string{"COACHRUN_MODE": mode}
	if runtime.GOOS == "windows" {
		env["SystemRoot"] = os.Getenv("SystemRoot")
	}
	return env
}

func helper(t *testing.T, mode string, opts RunOptions) Result {
	t.Helper()
	opts.Env = helperEnv(mode)
	return Run(os.Args[0], []string{"-test.run=^TestHelperRun$"}, opts)
}

func TestRunFeedsStdinAndReturnsTheStreams(t *testing.T) {
	r := helper(t, "echo", RunOptions{Stdin: "hi"})
	if r.Code != 0 || r.Stdout != "out:hi" || r.Stderr != "err" || r.TimedOut || r.SpawnError {
		t.Fatalf("got %+v", r)
	}
}

func TestRunNeverRejectsANonZeroExit(t *testing.T) {
	// A CLI that prints a useful error and exits 1 is more informative than a throw.
	r := helper(t, "exit", RunOptions{})
	if r.Code != 7 || r.SpawnError || r.TimedOut {
		t.Fatalf("got %+v", r)
	}
}

func TestRunBuildsTheChildEnvironmentFromNothing(t *testing.T) {
	t.Setenv("COACHRUN_PARENT_ONLY", "leaked")
	env := helperEnv("env")
	env["ONLY_ME"] = "yes"
	r := Run(os.Args[0], []string{"-test.run=^TestHelperRun$"}, RunOptions{Env: env})
	if r.Code != 0 {
		t.Fatalf("got %+v", r)
	}
	if r.Stdout != "|yes" {
		t.Fatalf("the child inherited this process's environment: %q", r.Stdout)
	}
}

func TestRunBoundsOutput(t *testing.T) {
	r := helper(t, "big", RunOptions{})
	if len(r.Stdout) >= 5*1024*1024 {
		t.Fatalf("5 MB of output was kept: %d bytes", len(r.Stdout))
	}
	if len(r.Stdout) < outputCap {
		t.Fatalf("the cap cut output short: %d bytes", len(r.Stdout))
	}
}

func TestRunKillsAChildThatOverrunsItsTimeout(t *testing.T) {
	start := time.Now()
	r := helper(t, "sleep", RunOptions{TimeoutMs: 200})
	if !r.TimedOut || r.SpawnError {
		t.Fatalf("got %+v", r)
	}
	if time.Since(start) > 3*time.Second {
		t.Fatalf("the child was not killed: %v", time.Since(start))
	}
}

func TestRunReportsASpawnError(t *testing.T) {
	r := Run(filepath.Join(t.TempDir(), "no-such-coach-binary"), nil, RunOptions{})
	if !r.SpawnError || r.Code != -1 || r.Stderr == "" {
		t.Fatalf("got %+v", r)
	}
}

func TestForcedVerdictIsTheGate(t *testing.T) {
	ForcePrivilegeVerdict(&Verdict{OK: true, Why: "pinned by the test suite"})
	t.Cleanup(func() { ForcePrivilegeVerdict(nil) })
	if v := CanDropPrivileges(); !v.OK || v.Dropped {
		t.Fatalf("got %+v", v)
	}
	if refusal := PrivilegeRefusal(nil); refusal != "" {
		t.Fatalf("got %q", refusal)
	}
}

func TestAJobIsRefusedOutrightWhenTheDropCannotBePerformed(t *testing.T) {
	ForcePrivilegeVerdict(&Verdict{Why: "no `coach` user exists in this image"})
	t.Cleanup(func() { ForcePrivilegeVerdict(nil) })
	const want = "Coach jobs are disabled: no `coach` user exists in this image"
	if refusal := PrivilegeRefusal(nil); refusal != want {
		t.Fatalf("got %q, want %q", refusal, want)
	}
	if refusal := PrivilegeRefusal(runtimeAdapter{}); refusal != want {
		t.Fatalf("a runtime provider got %q", refusal)
	}
}

func TestAProviderThatSpawnsNothingIsNotRefused(t *testing.T) {
	// An HTTPS provider has no process to drop and is never refused for lacking the drop.
	ForcePrivilegeVerdict(&Verdict{Why: "no `coach` user exists in this image"})
	t.Cleanup(func() { ForcePrivilegeVerdict(nil) })
	if refusal := PrivilegeRefusal(httpsAdapter{}); refusal != "" {
		t.Fatalf("got %q", refusal)
	}
}

func TestTheVerdictFollowsTheHostWhenNothingIsPinned(t *testing.T) {
	ForcePrivilegeVerdict(nil)
	v := CanDropPrivileges()
	uid, haveUID := effectiveUID()
	switch {
	case !isLinux():
		if !v.OK || v.Dropped || v.Why != "not linux — development host" {
			t.Fatalf("got %+v", v)
		}
	case UnprivilegedIDs() != nil:
		if !v.OK || !v.Dropped || v.Why != "" {
			t.Fatalf("got %+v", v)
		}
	case haveUID && uid != 0:
		if v.OK || v.Why != "the server is not running as root, so Coach jobs cannot drop to the unprivileged user" {
			t.Fatalf("got %+v", v)
		}
	default:
		if v.OK || v.Why != "no `coach` user exists in this image" {
			t.Fatalf("got %+v", v)
		}
	}
	if obj := v.Obj(); obj["ok"] != v.OK || obj["dropped"] != v.Dropped {
		t.Fatalf("got %+v", obj)
	}
	if obj := (Verdict{OK: true, Dropped: true}).Obj(); obj["why"] != nil {
		t.Fatalf("why should be null when the drop works: %+v", obj)
	}
}

type httpsAdapter struct{}

func (httpsAdapter) Spawns() bool { return false }

type runtimeAdapter struct{}

func (runtimeAdapter) Spawns() bool { return true }
