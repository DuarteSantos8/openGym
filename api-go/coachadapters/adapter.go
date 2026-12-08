// Package coachadapters holds the Coach's provider adapters and the registry that names them:
// the in-repo fixture, the Claude Agent SDK (claude.go plus the embedded claude-bridge.mjs), the
// Codex CLI (codex.go) and, behind COACH_CHATGPT_PLAN, the ChatGPT-plan fetch (chatgpt.go).
// index.go is api/coach/adapters/index.js: AdapterFor keys this package's interface by provider
// id, so no caller needs to know which family an adapter comes from.
package coachadapters

import (
	"context"

	"app/coachrun"
	"app/core"
)

/*
The contract every provider adapter shares, as index.js documents it:

	Check(cfg, env)                                   -> { ok, version?, error? }
	Invoke({ prompt, jobDir, env, model, timeoutMs }) -> { code, text, stderr, timedOut, spawnError }
	Spawns()                                           true when a job runs a child process

Spawns decides whether the privilege drop is required before a job may run. The runtime-backed
adapters say true; the HTTPS ones in coachhttp say false, because a fetch has no process to drop
privileges on and must not be refused for lacking one.
*/

// InvokeOpts is one question to Invoke: the argument object claude.js, codex.js and chatgpt.js
// all take. The two runtime-backed adapters read the first block; the HTTPS ones read the second
// (the rules and the task's schema, which a spawned CLI has no message roles to split over).
type InvokeOpts struct {
	Cfg    core.Obj // providerOptions live in here; HTTPS adapters read the base URL from it
	Prompt string
	System string // the rules half, for HTTPS adapters only
	Schema any    // the task's answer schema, for HTTPS adapters only
	JobDir string
	// Env is config.jobEnv(): the child's whole environment, built from nothing rather than
	// inherited, so RP_ID, ADMIN_UIDS and the VAPID keys cannot reach a model process.
	Env       core.Obj
	Model     string
	TimeoutMs float64 // 0 is the runner's 300000
	MaxTokens int     // HTTPS adapters only; 0 is their own default
	Web       bool    // HTTPS adapters only: the provider's own web research
	// Fetch is the outbound transport for the HTTPS adapters, so a test can script it. nil is
	// the server's netguard client.
	Fetch coachrun.Fetch
	// Ctx is the caller's cancellation (a forgotten job), the JS's `signal`. nil is none.
	Ctx context.Context
}

// Result is what Invoke answers: the object both adapters return, codex.js by spreading run()'s.
type Result struct {
	Code       int
	Text       string
	Stderr     string
	TimedOut   bool
	SpawnError bool
	Sources    core.Arr // the pages a web-researched answer cited, [{url, title}]; HTTPS only
}

// CheckResult is what Check answers: the admin card's { ok, version?, error?, models? }.
type CheckResult struct {
	OK      bool
	Version string
	Error   string
	// Models and NeedsKey are the HTTPS family's additions: the model list the card offers, and
	// whether the only thing missing from an otherwise ready provider is its key.
	Models   []string
	NeedsKey bool
}

// Adapter is the interface this package's providers share, so index.go can key them by id.
type Adapter interface {
	coachrun.Spawner
	Check(cfg core.Obj, env core.Obj) CheckResult
	Invoke(opts InvokeOpts) Result
}

// strEnv is a job environment as coachrun.Run takes it: the JS hands spawn() a plain object of
// strings, and core.Obj is where that object arrives here.
//
// A nil env becomes an empty environment rather than an inherited one. jobEnv always supplies
// one, and inheriting is the leak this layer exists to prevent, so erring that way is deliberate.
func strEnv(env core.Obj) map[string]string {
	out := make(map[string]string, len(env))
	for k := range env {
		out[k] = core.Str(env, k)
	}
	return out
}
