// Package coachrun is the part of the Coach that runs a provider CLI as a child process: the
// privilege drop, the scrubbed environment, the output caps and the timeout.
//
// Three things matter here and none of them are about convenience:
//   - no shell, ever: argv is a slice, and the user's free text never reaches it anyway
//     (it travels inside the payload file, as JSON data)
//   - the environment is built from nothing rather than inherited, so the child cannot read
//     RP_ID, ADMIN_UIDS, the VAPID keys or anything else this process holds
//   - the child runs as an unprivileged user (created in the Dockerfile) whose uid cannot read
//     ./data, so a CLI that decided to go looking finds nothing to find
//
// Ported from api/coach/adapters/spawn.js.
package coachrun

import (
	"bytes"
	"context"
	"os/exec"
	"strings"
	"sync"
	"time"

	"app/core"
)

// Output is bounded: a CLI stuck in a loop must not take the server's memory with it.
const outputCap = 4 * 1024 * 1024

// IDs are the uid/gid a coach child drops to.
type IDs struct {
	UID uint32
	GID uint32
}

// Verdict is canDropPrivileges(): whether a job may run at all, privilege-wise.
type Verdict struct {
	OK      bool
	Dropped bool
	Why     string // the JS's null when there is nothing to say
}

// Obj is the verdict as the admin card sends it: {ok, dropped, why}, why null when ok.
func (v Verdict) Obj() core.Obj {
	o := core.Obj{"ok": v.OK, "dropped": v.Dropped, "why": nil}
	if v.Why != "" {
		o["why"] = v.Why
	}
	return o
}

// The host's answer, resolved once: the container creates a `coach` user, but a bare
// `node server.js` on a developer's laptop has no such user and must still work.
var (
	privilegeMu sync.Mutex
	forced      *Verdict
	resolvedIDs bool
	coachIDs    *IDs
)

// UnprivilegedIDs is unprivilegedIds(): the coach user's ids, or nil when this host has none
// (not Linux, no passwd file, or the server is not root). Resolved once per process.
func UnprivilegedIDs() *IDs {
	privilegeMu.Lock()
	defer privilegeMu.Unlock()
	if resolvedIDs {
		return coachIDs
	}
	resolvedIDs = true
	coachIDs = hostIDs()
	return coachIDs
}

// ForcePrivilegeVerdict is test-only: pass a verdict to pin it, or nil to go back to asking the
// host. Every test that needs the code behind the drop sets the verdict it wants to test
// against, including the refusal itself.
func ForcePrivilegeVerdict(v *Verdict) {
	privilegeMu.Lock()
	defer privilegeMu.Unlock()
	forced = v
}

// CanDropPrivileges says whether a job may run at all, privilege-wise.
//
// The drop is the control that keeps a provider runtime out of ./data, and it used to switch
// itself off silently: UnprivilegedIDs only returns ids when the server is root, so adding an
// ordinary `USER node` line to the Dockerfile would have left the runtime inheriting the
// server's uid with nothing to say so. So on Linux it fails closed: no drop, no job. Elsewhere
// (a developer's macOS laptop, where there is no `coach` user and no container boundary either)
// it stays permissive, because the alternative is that the test suite and local development
// simply stop working.
func CanDropPrivileges() Verdict {
	privilegeMu.Lock()
	f := forced
	privilegeMu.Unlock()
	if f != nil {
		return *f
	}
	if !isLinux() {
		return Verdict{OK: true, Why: "not linux — development host"}
	}
	if UnprivilegedIDs() != nil {
		return Verdict{OK: true, Dropped: true}
	}
	if uid, ok := effectiveUID(); ok && uid != 0 {
		return Verdict{Why: "the server is not running as root, so Coach jobs cannot drop to the unprivileged user"}
	}
	return Verdict{Why: "no `coach` user exists in this image"}
}

// Spawner is the one field of an adapter the privilege gate reads: whether it starts a child
// process. A provider that spawns nothing has no process to drop and is never refused for
// lacking the drop.
type Spawner interface {
	Spawns() bool
}

// PrivilegeRefusal is the gate every path that may start a provider runtime goes through — a
// job, the admin's test run, and the admin card's version check — so the three cannot drift
// apart. Returns the refusal, worded the same everywhere, or "" when the adapter may run.
func PrivilegeRefusal(adapter Spawner) string {
	if adapter != nil && !adapter.Spawns() {
		return ""
	}
	if priv := CanDropPrivileges(); !priv.OK {
		return "Coach jobs are disabled: " + priv.Why
	}
	return ""
}

// RunOptions is run's third argument.
type RunOptions struct {
	Stdin string
	// Env is exactly what the child gets: a map built here is the child's whole environment, not
	// an addition to this process's.
	Env map[string]string
	Cwd string
	// TimeoutMs is 300000 when zero (the JS default); negative means no timeout.
	TimeoutMs float64
	// KeepPrivileges is the JS's asCoach:false — only the test fixture, whose job dir is a
	// root-owned temp dir. It defaults to dropping, so a caller cannot lose the drop by omission.
	KeepPrivileges bool
}

// Result is what run resolves: never rejects on a non-zero exit, because the caller classifies
// failures and a CLI that prints a useful error and exits 1 is more informative than a thrown
// Error with none of it. Code is -1 when the child never started or died on a signal.
type Result struct {
	Code       int
	Stdout     string
	Stderr     string
	TimedOut   bool
	SpawnError bool
}

// Run runs `cmd argv`, feeds Stdin, and waits for {code, stdout, stderr, timedOut}.
func Run(cmd string, argv []string, opts RunOptions) Result {
	var ids *IDs
	if !opts.KeepPrivileges {
		ids = UnprivilegedIDs()
	}
	timeoutMs := opts.TimeoutMs
	if timeoutMs == 0 {
		timeoutMs = 300000
	}
	ctx := context.Background()
	cancel := func() {}
	if timeoutMs > 0 {
		ctx, cancel = context.WithTimeout(ctx, time.Duration(timeoutMs)*time.Millisecond)
	}

	c := exec.CommandContext(ctx, cmd, argv...)
	c.Env = envList(opts.Env)
	c.Dir = opts.Cwd
	c.Stdin = strings.NewReader(opts.Stdin)
	var stdout, stderr cappedBuffer
	stdout.max, stderr.max = outputCap, outputCap
	c.Stdout, c.Stderr = &stdout, &stderr
	dropTo(c, ids)
	killGroup(c)
	c.WaitDelay = 2 * time.Second // a grandchild holding the output pipes must not keep Run from returning
	if err := c.Start(); err != nil {
		cancel()
		return Result{Code: -1, Stderr: err.Error(), SpawnError: true}
	}
	err := c.Wait()
	timedOut := ctx.Err() == context.DeadlineExceeded
	cancel()
	if c.ProcessState == nil {
		out := Result{Code: -1, Stdout: stdout.String(), Stderr: stderr.String(), TimedOut: timedOut, SpawnError: true}
		if out.Stderr == "" && err != nil {
			out.Stderr = err.Error()
		}
		return out
	}
	return Result{
		Code:     c.ProcessState.ExitCode(),
		Stdout:   stdout.String(),
		Stderr:   stderr.String(),
		TimedOut: timedOut,
	}
}

// envList is the child's whole environment: "K=V" for every entry of env, and nothing inherited.
func envList(env map[string]string) []string {
	list := make([]string, 0, len(env))
	for k, v := range env {
		list = append(list, k+"="+v)
	}
	return list
}

// cappedBuffer keeps the first max bytes written to it and cheerfully swallows the rest, the
// way the JS appends only while its string is under the cap.
type cappedBuffer struct {
	buf bytes.Buffer
	max int
}

func (w *cappedBuffer) Write(p []byte) (int, error) {
	if w.buf.Len() < w.max {
		w.buf.Write(p)
	}
	return len(p), nil
}

func (w *cappedBuffer) String() string { return w.buf.String() }
