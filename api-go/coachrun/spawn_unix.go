//go:build unix

package coachrun

import (
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"syscall"
)

// hostIDs is unprivilegedIds(): the coach user from /etc/passwd, and only when the server is
// root (a child cannot drop up to another uid).
func hostIDs() *IDs {
	if os.Getuid() != 0 {
		return nil
	}
	passwd, err := os.ReadFile("/etc/passwd")
	if err != nil {
		return nil
	}
	for _, line := range strings.Split(string(passwd), "\n") {
		if !strings.HasPrefix(line, "coach:") {
			continue
		}
		fields := strings.Split(line, ":")
		if len(fields) < 4 {
			return nil
		}
		uid, err := strconv.ParseUint(fields[2], 10, 32)
		if err != nil {
			return nil
		}
		gid, err := strconv.ParseUint(fields[3], 10, 32)
		if err != nil {
			return nil
		}
		return &IDs{UID: uint32(uid), GID: uint32(gid)}
	}
	return nil
}

func isLinux() bool { return runtime.GOOS == "linux" }

func effectiveUID() (uint32, bool) { return uint32(os.Getuid()), true }

// dropTo runs the child as the coach user, which is the control that keeps a provider runtime
// out of ./data.
func dropTo(c *exec.Cmd, ids *IDs) {
	if ids == nil {
		return
	}
	if c.SysProcAttr == nil {
		c.SysProcAttr = &syscall.SysProcAttr{}
	}
	c.SysProcAttr.Credential = &syscall.Credential{Uid: ids.UID, Gid: ids.GID}
}

// killGroup makes the child lead its own process group and kills the whole group on timeout, so
// what the runtime started itself (the Claude bridge's claude process) goes too: node's
// child.kill could leave it, because there the SDK ran in-process and aborted its own child.
func killGroup(c *exec.Cmd) {
	if c.SysProcAttr == nil {
		c.SysProcAttr = &syscall.SysProcAttr{}
	}
	c.SysProcAttr.Setpgid = true
	c.Cancel = func() error { return syscall.Kill(-c.Process.Pid, syscall.SIGKILL) }
}
