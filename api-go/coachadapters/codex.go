/*
OpenAI's Codex CLI as a Coach provider.

`codex exec` is the non-interactive mode; the bare `-` argument makes it read the prompt from
stdin, matching the adapter interface. Everything else here exists to stop the CLI reaching for
state a sandboxed job does not have.

Ported from api/coach/adapters/codex.js.
*/
package coachadapters

import (
	"fmt"
	"strings"

	"app/coachrun"
	"app/core"
)

// CLI is the binary every Codex job runs, found on PATH like the JS's spawn does.
const CLI = "codex"

// ArgvFor is argvFor(model): the exact argv every Codex job runs with.
//
// Exported so the three hardening flags are asserted by value rather than trusted: each one
// removes an input the job would otherwise inherit from the host, and dropping one would change
// what a job can see without changing anything a test looks at.
func ArgvFor(model string) []string {
	argv := []string{
		"exec", "-", // non-interactive; '-' reads the prompt from stdin
		"--skip-git-repo-check", // the job dir is a bare mkdtemp, not a repo -- without this it refuses to run
		"--ephemeral",           // do not write session files; the job dir dies with the job anyway
		"--ignore-user-config",  // $CODEX_HOME/config.toml would be an admin-invisible input to every job
	}
	if model != "" {
		argv = append(argv, "--model", model)
	}
	return argv
}

// run is coachrun.Run; a seam so a test can answer a job without a real codex binary.
var run = coachrun.Run

// Codex is the adapter codex.js default-exports.
type Codex struct{}

// Spawns is true: the CLI is a child process, so the privilege gate applies before a job may run.
func (Codex) Spawns() bool { return true }

// Check asks the CLI its version, which is also how an image without it is found.
func (Codex) Check(cfg, env core.Obj) CheckResult {
	r := run(CLI, []string{"--version"}, coachrun.RunOptions{Env: strEnv(env), TimeoutMs: 20000})
	switch {
	case r.SpawnError:
		return CheckResult{Error: "the " + CLI + " CLI is not installed in this image"}
	case r.TimedOut:
		return CheckResult{Error: "the " + CLI + " CLI did not respond"}
	case r.Code != 0:
		if msg := truncate(strings.TrimSpace(r.Stderr), 300); msg != "" {
			return CheckResult{Error: msg}
		}
		return CheckResult{Error: fmt.Sprintf("%s --version exited %d", CLI, r.Code)}
	}
	return CheckResult{OK: true, Version: strings.TrimSpace(r.Stdout)}
}

// Invoke runs one job.
//
// $CODEX_HOME itself is still set (config.jobEnv), because that is where the CLI keeps its
// refreshable login cache and a job whose HOME is a temp dir would otherwise find no login at
// all. --ignore-user-config narrows that to credentials only: the cache is read, the config file
// beside it is not, so an admin cannot be handed job behaviour they never saw. Sandbox mode is
// left at the CLI's default (read-only): the job only needs the model to write an answer to
// stdout, and this process is already an unprivileged user in a container.
//
// Runs a child process: call it with core.Mu released (core.Yield).
func (Codex) Invoke(opts InvokeOpts) Result {
	r := run(CLI, ArgvFor(opts.Model), coachrun.RunOptions{
		Stdin:     opts.Prompt,
		Cwd:       opts.JobDir,
		Env:       strEnv(opts.Env),
		TimeoutMs: opts.TimeoutMs,
	})
	return Result{
		Code:       r.Code,
		Text:       strings.TrimSpace(r.Stdout),
		Stderr:     r.Stderr,
		TimedOut:   r.TimedOut,
		SpawnError: r.SpawnError,
	}
}

// truncate is the JS's slice(0, n) over a string: n characters rather than bytes, so a warning in
// a language with accents is not cut in half.
func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
