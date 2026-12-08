//go:build !unix

package coachrun

import "os/exec"

// Windows (and the other non-unix platforms Go runs on) has no uid to drop to and no /etc/passwd,
// so every answer here is "not linux" and CanDropPrivileges stays permissive, exactly as the JS
// does off Linux.

func hostIDs() *IDs { return nil }

func isLinux() bool { return false }

func effectiveUID() (uint32, bool) { return 0, false }

func dropTo(*exec.Cmd, *IDs) {}

// killGroup: no process groups here; exec's own kill of the child is what Windows gets.
func killGroup(*exec.Cmd) {}
