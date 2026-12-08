/*
The Claude Agent SDK adapter.

Deliberately the SDK rather than a hand-rolled `claude --print`: it brings its own matching
runtime, takes the owner's credential only through the child environment, and exposes the
switches that keep the model in a text-in / JSON-out lane.

Four of those switches are why this adapter can be trusted next to somebody's ./data, and each is
a documented option rather than a hopeful one:

	tools: []          - "Disable all built-in tools" (SDK Options). No Read, no Bash, no Grep;
	                     the model has no filesystem tool at all, however it is prompted.
	settingSources: [] - no user/project/local settings file is loaded, so nothing on the host can
	                     widen the line above after the fact.
	skills: []         - same reasoning, for skills.
	strictMcpConfig    - no MCP server can arrive from ambient config.

They are exported as LOCKDOWN and asserted by value in the tests (and against this file's JS and
the bridge's own copy), so re-enabling one is a red build rather than a quiet capability grant.

The SDK is a Node library, and this server is a Go process. So the job runs claude-bridge.mjs —
embedded in the binary by go:embed and written to a private file at run time — with node, as the
same unprivileged coach user every other provider runtime gets. Embedding rather than shipping a
loose file beside the binary is what keeps the Go build a drop-in single artifact: a deployment
copies one executable, and the bridge it runs is exactly the one compiled into it, never a stale
copy. The file is 0600 and, where a coach user exists, chowned to it, because the child has to be
able to read it and nobody else does.

Ported from api/coach/adapters/claude.js.
*/
package coachadapters

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"app/coachkit"
	"app/coachrun"
	"app/core"
)

// SDK is the npm package the runtime lives in, and the name check() reports.
const SDK = "@anthropic-ai/claude-agent-sdk"

// LOCKDOWN are the options that make this adapter safe. Exported so a test can assert them by
// value: re-enabling one is a red build rather than a quiet capability grant.
var LOCKDOWN = core.Obj{
	"tools":           core.Arr{},
	"settingSources":  core.Arr{},
	"skills":          core.Arr{},
	"strictMcpConfig": true,
	"persistSession":  false,
	"permissionMode":  "dontAsk",
	"maxTurns":        float64(1), // one turn: a job is a question, not a conversation
}

// EFFORTS are the SDK's effort levels. Unset, or anything not one of these, sends nothing, so the
// model's own default applies exactly as before.
var EFFORTS = []string{"low", "medium", "high", "xhigh", "max"}

// EffortFrom is effortFrom(env): COACH_EFFORT when it names one of EFFORTS, else "" (the JS's
// undefined). It is read from the api's environment, never handed to the model process: the job
// environment is still built from nothing.
func EffortFrom(env map[string]string) string { return effort(env["COACH_EFFORT"]) }

// EffortFromEnv reads COACH_EFFORT from this process's environment, as the JS default does. An
// operator typing it by hand in .env gets case and stray spaces forgiven; a typo is not sent.
func EffortFromEnv() string { return effort(core.Env("COACH_EFFORT")) }

func effort(raw string) string {
	v := strings.ToLower(strings.TrimSpace(raw))
	for _, level := range EFFORTS {
		if level == v {
			return v
		}
	}
	return ""
}

// Claude is the adapter claude.js default-exports.
type Claude struct{}

// Spawns is true: a job on this provider runs a child process (node, and the SDK's runtime below
// it), so the privilege gate applies before one may run.
func (Claude) Spawns() bool { return true }

// Check answers the admin card. Importing the package is the check the JS does, and this build
// does it on the job's behalf: the package has to be where Node would resolve it, and node has to
// exist to load it. The credential is deliberately not probed either: that is the admin's test
// run, which does a real round trip rather than inspecting a token this module never reads.
func (Claude) Check(cfg, env core.Obj) CheckResult {
	dir, version := sdkPath()
	if dir == "" {
		return CheckResult{Error: "the Claude runtime is not installed in this image (" + SDK + ")"}
	}
	if _, err := lookNode(); err != nil {
		return CheckResult{Error: "the Claude runtime needs Node, which this image does not have (" + SDK + " is installed)"}
	}
	name := "Claude Agent SDK"
	if version != "" {
		name += " " + version
	}
	return CheckResult{OK: true, Version: name}
}

// Invoke runs one job: the bridge with the job's env, its dir, and one JSON question on stdin.
//
// Runs a child process: call it with core.Mu released (core.Yield).
func (Claude) Invoke(opts InvokeOpts) Result {
	dir, _ := sdkPath()
	if dir == "" {
		return Result{Code: -1, Stderr: SDK + " is not installed", SpawnError: true}
	}
	if _, err := lookNode(); err != nil {
		return Result{Code: -1, Stderr: "the Claude runtime needs Node, which this image does not have", SpawnError: true}
	}
	bridge, err := bridgePath()
	if err != nil {
		return Result{Code: -1, Stderr: "the Claude bridge could not be written: " + err.Error(), SpawnError: true}
	}
	job := core.Obj{
		"prompt":       opts.Prompt,
		"systemPrompt": coachkit.SystemPrompt,
		"sdkDir":       dir,
	}
	if opts.Model != "" {
		job["model"] = opts.Model
	}
	if e := EffortFromEnv(); e != "" {
		job["effort"] = e
	}
	stdin, err := core.Marshal(job)
	if err != nil {
		return Result{Code: -1, Stderr: err.Error(), SpawnError: true}
	}
	env := strEnv(opts.Env)
	env["CLAUDE_AGENT_SDK_CLIENT_APP"] = clientApp()

	r := run("node", []string{bridge}, coachrun.RunOptions{
		Stdin:     string(stdin),
		Cwd:       opts.JobDir,
		Env:       env,
		TimeoutMs: opts.TimeoutMs,
	})
	return bridgeResult(r)
}

/* ---------- the bridge ---------- */

//go:embed claude-bridge.mjs
var bridgeSource []byte

var (
	bridgeOnce sync.Once
	bridgeFile string
	bridgeErr  error
)

// bridgePath writes the embedded bridge once and answers where it is. A private temp directory,
// chowned to the coach user where there is one: the job runs as that user and has to read it.
func bridgePath() (string, error) {
	bridgeOnce.Do(func() {
		dir, err := os.MkdirTemp("", "opengym-claude-bridge-")
		if err != nil {
			bridgeErr = err
			return
		}
		file := filepath.Join(dir, "claude-bridge.mjs")
		if err := os.WriteFile(file, bridgeSource, 0o600); err != nil {
			bridgeErr = err
			return
		}
		if ids := coachrun.UnprivilegedIDs(); ids != nil {
			// Best effort: a chown failure leaves the job a readable error rather than a silent
			// one, and on a dev host (no coach user) there is nothing to hand over.
			_ = os.Chown(dir, int(ids.UID), int(ids.GID))
			_ = os.Chown(file, int(ids.UID), int(ids.GID))
		}
		bridgeFile = file
	})
	return bridgeFile, bridgeErr
}

// bridgeLine is the one JSON object the bridge prints. Which field is set is the answer's shape.
type bridgeLine struct {
	Text       *string `json:"text"`
	Failure    *string `json:"failure"`
	Error      *string `json:"error"`
	Missing    bool    `json:"missing"`
	SpawnError bool    `json:"spawnError"`
}

// bridgeResult maps the bridge's answer onto exactly the Result claude.js returns, so a caller
// cannot tell which side of the pipe the SDK ran on.
func bridgeResult(r coachrun.Result) Result {
	// The bridge is killed at the job's deadline: claude.js's own timer, moved to the process that
	// can actually stop it.
	if r.TimedOut {
		return Result{Code: -1, Stderr: "the Agent SDK timed out", TimedOut: true}
	}
	var out bridgeLine
	line := lastLine(r.Stdout)
	if line == "" || json.Unmarshal([]byte(line), &out) != nil {
		msg := strings.TrimSpace(r.Stderr)
		if msg == "" {
			msg = fmt.Sprintf("the Agent SDK bridge exited %d", r.Code)
		}
		return Result{Code: -1, Stderr: msg, SpawnError: true}
	}
	switch {
	case out.Missing:
		msg := SDK + " is not installed"
		if out.Error != nil && *out.Error != "" {
			msg = *out.Error
		}
		return Result{Code: -1, Stderr: msg, SpawnError: true}
	case out.SpawnError:
		msg := "the Agent SDK failed"
		if out.Error != nil && *out.Error != "" {
			msg = *out.Error
		}
		return Result{Code: -1, Stderr: msg, SpawnError: true}
	case out.Failure != nil:
		return Result{Code: 1, Stderr: *out.Failure}
	case out.Error != nil:
		return Result{Code: 1, Stderr: *out.Error}
	case out.Text != nil:
		return Result{Code: 0, Text: *out.Text}
	}
	return Result{Code: 1, Stderr: "the Agent SDK returned no result"}
}

// lastLine is the last non-empty line of stdout: the bridge prints one, and anything the SDK left
// there is not the answer.
func lastLine(s string) string {
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == '\n' {
			continue
		}
		end := i + 1
		start := strings.LastIndexByte(s[:end], '\n') + 1
		return strings.TrimSpace(s[start:end])
	}
	return ""
}

// clientApp is CLIENT_APP: the package version the SDK reports. The JS reads api/package.json;
// this build has no such file beside it, so read the one a deployment may put next to the binary
// and fall back to "0", which is what the JS's catch does.
func clientApp() string { return "opengym-coach/" + appVersion() }

func appVersion() string {
	for _, root := range sdkRoots() {
		b, err := os.ReadFile(filepath.Join(root, "package.json"))
		if err != nil {
			continue
		}
		var manifest struct {
			Version string `json:"version"`
		}
		if json.Unmarshal(b, &manifest) == nil && manifest.Version != "" {
			return manifest.Version
		}
	}
	return "0"
}

/* ---------- resolving the package ---------- */

// sdkPath is SDKPath; a test pins it to a fake tree.
var sdkPath = SDKPath

// lookNode is Node's presence on PATH; a test pins it to answer the absent case.
var lookNode = func() (string, error) { return exec.LookPath("node") }

// SDKPath is installedVersion() without the import: the npm package's directory and the version
// in the manifest beside its entry point, or "" for both when this image was built without the
// SDK. Best-effort by design and never throws, so the admin card can say which it is.
func SDKPath() (dir, version string) { return searchSDK(sdkRoots()) }

// sdkRoots are the places Node's resolution would have started from that this server has: its own
// directory (where a deployment can drop the binary next to node_modules) and the working
// directory (what `node server.js` resolved from in the api image). Each is walked upwards, which
// is the same ancestor walk node_modules lookup does.
func sdkRoots() []string {
	var roots []string
	if exe, err := os.Executable(); err == nil {
		roots = append(roots, filepath.Dir(exe))
	}
	if wd, err := os.Getwd(); err == nil {
		roots = append(roots, wd)
	}
	return roots
}

// searchSDK looks for <root>/node_modules/@anthropic-ai/claude-agent-sdk/package.json in every
// ancestor of every root, in order, as createRequire/import.meta.resolve does from the importing
// file. The manifest is the package root's own: the SDK keeps its version there.
func searchSDK(roots []string) (string, string) {
	for _, root := range roots {
		for dir := root; ; {
			pkg := filepath.Join(dir, "node_modules", "@anthropic-ai", "claude-agent-sdk")
			if b, err := os.ReadFile(filepath.Join(pkg, "package.json")); err == nil {
				var manifest struct {
					Version string `json:"version"`
				}
				if json.Unmarshal(b, &manifest) != nil {
					return pkg, "" // installed, version unknown: "installed" is a fine answer
				}
				return pkg, manifest.Version
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return "", ""
}
