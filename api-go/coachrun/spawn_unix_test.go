//go:build unix

package coachrun

import (
	"os/exec"
	"strings"
	"testing"
	"time"
)

// A runtime that starts a child of its own and hangs: the timeout ends both, and Run returns.
func TestATimeoutEndsTheRuntimesOwnChildrenToo(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	start := time.Now()
	r := Run(sh, []string{"-c", "sleep 30 & echo $! ; wait"}, RunOptions{TimeoutMs: 300, KeepPrivileges: true})
	if !r.TimedOut || time.Since(start) > 5*time.Second {
		t.Fatalf("timedOut=%v after %v", r.TimedOut, time.Since(start))
	}
	pid := strings.TrimSpace(r.Stdout)
	if pid == "" {
		t.Fatal("no grandchild pid")
	}
	if exec.Command("kill", "-0", pid).Run() == nil {
		t.Fatalf("grandchild %s still running", pid)
	}
}
