// The Claude adapter: the lockdown, the effort switch, and the honest absence of a runtime this
// server cannot load. Ported from the claude cases of api/test/adapters.test.js, with the JS
// module itself asked for its values so the two cannot drift.
package coachadapters

import (
	"encoding/json"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"app/core"
)

// The adapter set index.go keys by, checked here so a signature change is a compile error.
var _ Adapter = Claude{}

func TestTheClaudeAdapterIsLockedOutOfEveryToolTheSDKGivesIt(t *testing.T) {
	// `tools: []` is the SDK's documented "disable all built-in tools" — no Read, no Bash, no
	// Grep — and the other three stop anything on the host widening that afterwards. If one of
	// these ever has to change, it should be a decision with a diff, not a default that drifted.
	if !reflect.DeepEqual(LOCKDOWN["tools"], core.Arr{}) {
		t.Fatalf("tools must disable every built-in tool: %#v", LOCKDOWN["tools"])
	}
	if !reflect.DeepEqual(LOCKDOWN["settingSources"], core.Arr{}) {
		t.Fatalf("no settings files may be loaded: %#v", LOCKDOWN["settingSources"])
	}
	if !reflect.DeepEqual(LOCKDOWN["skills"], core.Arr{}) {
		t.Fatalf("no skills may be loaded: %#v", LOCKDOWN["skills"])
	}
	if LOCKDOWN["strictMcpConfig"] != true {
		t.Fatalf("no MCP server may arrive from ambient config: %#v", LOCKDOWN["strictMcpConfig"])
	}
	if LOCKDOWN["persistSession"] != false {
		t.Fatalf("no session history is written anywhere: %#v", LOCKDOWN["persistSession"])
	}
	if LOCKDOWN["maxTurns"] != float64(1) {
		t.Fatalf("one turn: a job is a question, not a conversation: %#v", LOCKDOWN["maxTurns"])
	}
	if LOCKDOWN["permissionMode"] != "dontAsk" {
		t.Fatalf("got %#v", LOCKDOWN["permissionMode"])
	}
}

func TestTheLockdownAndTheEffortsAreWhatTheJSSays(t *testing.T) {
	inputs := []map[string]string{
		{},
		{"COACH_EFFORT": ""},
		{"COACH_EFFORT": "low"},
		{"COACH_EFFORT": "medium"},
		{"COACH_EFFORT": "high"},
		{"COACH_EFFORT": "xhigh"},
		{"COACH_EFFORT": "max"},
		// An operator typing it by hand in .env: case and stray spaces are forgiven, typos are not
		// sent.
		{"COACH_EFFORT": " High "},
		{"COACH_EFFORT": "hihg"},
		{"COACH_EFFORT": "3"},
	}
	raw, err := json.Marshal(inputs)
	if err != nil {
		t.Fatal(err)
	}
	out := nodeJSON(t, `
		const [mod, inputs] = process.argv.slice(1);
		const m = await import(mod);
		const envs = JSON.parse(inputs);
		process.stdout.write(JSON.stringify({
			lockdown: m.LOCKDOWN,
			efforts: m.EFFORTS,
			effort: envs.map(e => m.effortFrom(e) ?? null)
		}));
	`, jsURL(t, "../../api/coach/adapters/claude.js"), string(raw))

	var js struct {
		Lockdown map[string]any `json:"lockdown"`
		Efforts  []string       `json:"efforts"`
		Effort   []*string      `json:"effort"`
	}
	if err := json.Unmarshal(out, &js); err != nil {
		t.Fatalf("%v in %s", err, out)
	}

	if !reflect.DeepEqual(LOCKDOWN, js.Lockdown) {
		t.Fatalf("the lockdown differs from claude.js:\n go %#v\n js %#v", LOCKDOWN, js.Lockdown)
	}
	if !reflect.DeepEqual(EFFORTS, js.Efforts) {
		t.Fatalf("the effort levels differ from claude.js:\n go %#v\n js %#v", EFFORTS, js.Efforts)
	}
	if len(js.Effort) != len(inputs) {
		t.Fatalf("node answered %d efforts for %d inputs", len(js.Effort), len(inputs))
	}
	for i, env := range inputs {
		want := ""
		if js.Effort[i] != nil {
			want = *js.Effort[i]
		}
		if got := EffortFrom(env); got != want {
			t.Fatalf("EffortFrom(%v) = %q, claude.js says %q", env, got, want)
		}
	}

	// It is a model setting, not a capability: the lockdown stays exactly what it was.
	if _, ok := LOCKDOWN["effort"]; ok {
		t.Fatal("effort must not be part of the lockdown")
	}
}

func TestEffortFromEnvReadsTheServersOwnEnvironment(t *testing.T) {
	t.Setenv("COACH_EFFORT", " Medium ")
	if got := EffortFromEnv(); got != "medium" {
		t.Fatalf("got %q", got)
	}
	t.Setenv("COACH_EFFORT", "hihg")
	if got := EffortFromEnv(); got != "" {
		t.Fatalf("a typo must send nothing, got %q", got)
	}
}

func TestAnImageBuiltWithoutTheAIRuntimeReportsItRatherThanCrashing(t *testing.T) {
	// The default build target has no SDK. Check is what the admin card renders, and it has to
	// answer honestly on both targets instead of throwing for every instance that never asked for
	// the feature.
	pinSDK(t, "", "")
	r := Claude{}.Check(nil, nil)
	if r.OK {
		t.Fatalf("this server cannot load a Node SDK: %+v", r)
	}
	if !strings.Contains(r.Error, "not installed") || !strings.Contains(r.Error, SDK) {
		t.Fatalf("got %q, want the JS's absent-runtime sentence", r.Error)
	}
	if r.Version != "" {
		t.Fatalf("got %q", r.Version)
	}
}

func TestTheInstalledRuntimeIsNamedWhenThePackageIsThere(t *testing.T) {
	// The SDK is a Node library: found on disk and on PATH, the card names the version, because
	// importing it is exactly what the job's bridge will do.
	pinSDK(t, "/srv/app/node_modules/@anthropic-ai/claude-agent-sdk", "2.1.0")
	pinNode(t, true)
	r := Claude{}.Check(nil, nil)
	if !r.OK || r.Error != "" {
		t.Fatalf("got %+v", r)
	}
	if r.Version != "Claude Agent SDK 2.1.0" {
		t.Fatalf("got %q", r.Version)
	}

	// Installed but no Node to load it: a clear sentence rather than the not-installed one, which
	// would send the operator looking for a package that is already there.
	pinNode(t, false)
	r = Claude{}.Check(nil, nil)
	if r.OK {
		t.Fatalf("got %+v", r)
	}
	if !strings.Contains(r.Error, "needs Node") || !strings.Contains(r.Error, SDK) {
		t.Fatalf("got %q", r.Error)
	}
}

func TestTheClaudeAdapterSpawnsAndRunsTheBridge(t *testing.T) {
	if !(Claude{}).Spawns() {
		t.Fatal("a job on this provider runs a child process, so the privilege gate must apply")
	}
	// The answer claude.js gives on an image without the SDK: a spawn error, so callers classify
	// it as "missing" exactly as before.
	pinSDK(t, "", "")
	r := Claude{}.Invoke(InvokeOpts{Prompt: "hi", Model: "opus", TimeoutMs: 1000})
	if r.Code != -1 || r.Text != "" || !r.SpawnError || r.TimedOut {
		t.Fatalf("got %+v", r)
	}
	if r.Stderr != SDK+" is not installed" {
		t.Fatalf("got %q", r.Stderr)
	}
}

func TestInstalledVersionFollowsNodeModuleResolution(t *testing.T) {
	root := t.TempDir()
	if dir, version := searchSDK([]string{filepath.Join(root, "a", "b")}); dir != "" || version != "" {
		t.Fatalf("nothing is installed, got %q %q", dir, version)
	}

	pkg := filepath.Join(root, "node_modules", "@anthropic-ai", "claude-agent-sdk")
	if err := os.MkdirAll(pkg, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte(`{"version":"1.2.3"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	// A nested directory: the walk goes up to the ancestor that holds node_modules, as Node does.
	dir, version := searchSDK([]string{filepath.Join(root, "a", "b")})
	if dir != pkg || version != "1.2.3" {
		t.Fatalf("got %q %q", dir, version)
	}

	// "Installed" is a fine answer when the version cannot be had: the card shows it, and the
	// package being present is the fact that matters.
	if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte("not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if dir, version := searchSDK([]string{root}); dir != pkg || version != "" {
		t.Fatalf("got %q %q", dir, version)
	}
}

// pinSDK points the adapter's resolution at a fixed answer.
func pinSDK(t *testing.T, dir, version string) {
	t.Helper()
	was := sdkPath
	sdkPath = func() (string, string) { return dir, version }
	t.Cleanup(func() { sdkPath = was })
}

// pinNode answers whether this image has a Node host.
func pinNode(t *testing.T, present bool) {
	t.Helper()
	was := lookNode
	lookNode = func() (string, error) {
		if present {
			return "node", nil
		}
		return "", exec.ErrNotFound
	}
	t.Cleanup(func() { lookNode = was })
}

// nodeJSON runs a JS module-driving script and returns what it printed. It skips when the machine
// has no node: the parity checks are worth having where the JS lives, and never a reason for the
// Go suite to fail.
func nodeJSON(t *testing.T, script string, args ...string) []byte {
	t.Helper()
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is not installed")
	}
	argv := append([]string{"--input-type=module", "-e", script}, args...)
	out, err := exec.Command("node", argv...).CombinedOutput()
	if err != nil {
		t.Fatalf("node: %v: %s", err, out)
	}
	return out
}

// jsURL is the file URL of a JS module beside this package, which is how node imports one.
func jsURL(t *testing.T, rel string) string {
	t.Helper()
	abs, err := filepath.Abs(rel)
	if err != nil {
		t.Fatal(err)
	}
	return (&url.URL{Scheme: "file", Path: "/" + filepath.ToSlash(abs)}).String()
}
