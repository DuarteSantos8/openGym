// The Claude bridge: the lockdown the file itself states, and the whole pipe run end to end
// against a fake SDK package. Nothing here calls the real SDK or the network.
package coachadapters

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"app/coachkit"
	"app/coachrun"
	"app/core"
)

func TestTheBridgeIsLockedDownInItsOwnSource(t *testing.T) {
	// claude.js's LOCKDOWN is asserted in claude_test.go; this is the copy that actually runs,
	// on the other side of the pipe. Re-enabling a tool there is a red build.
	src := string(bridgeSource)
	for _, want := range []string{
		"tools: []",
		"settingSources: []",
		"skills: []",
		"strictMcpConfig: true",
		"persistSession: false",
		"permissionMode: 'dontAsk'",
		"maxTurns: 1",
	} {
		if !strings.Contains(src, want) {
			t.Fatalf("the bridge no longer states %q", want)
		}
	}
	// A spawn hook would be the second privilege drop nobody needs: the bridge already runs as
	// the coach user.
	if strings.Contains(src, "spawnClaudeCodeProcess:") {
		t.Fatal("the bridge must not re-drop privileges; it already runs as coach")
	}
}

func TestTheBridgeMapsEveryResultShapeTheJSWould(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is not installed")
	}
	dir := fakeSDK(t, `
export async function* query({ prompt, options }) {
  if (prompt === 'fail') {
    yield { type: 'result', subtype: 'error_max_turns', stop_reason: 'max_turns' };
    return;
  }
  if (prompt === 'empty') {
    yield { type: 'result', subtype: 'success', result: '' };
    return;
  }
  if (prompt === 'throw') {
    options.stderr('a warning from the runtime');
    throw new Error('the runtime went away');
  }
  yield { type: 'result', subtype: 'success', result: JSON.stringify({
    prompt,
    tools: options.tools, settingSources: options.settingSources, skills: options.skills,
    strictMcpConfig: options.strictMcpConfig, persistSession: options.persistSession,
    permissionMode: options.permissionMode, maxTurns: options.maxTurns,
    model: options.model ?? null, effort: options.effort ?? null,
    systemPrompt: options.systemPrompt, cwd: options.cwd, env: options.env
  }) };
}
`, "9.9.9")
	pinSDK(t, dir, "9.9.9")
	pinNode(t, true)
	t.Setenv("COACH_EFFORT", "high")

	jobDir := t.TempDir()
	opts := InvokeOpts{
		Prompt: "ask", JobDir: jobDir, Model: "opus",
		Env: core.Obj{"ANTHROPIC_API_KEY": "sk-ant-1"}, TimeoutMs: 60000,
	}

	// A working answer comes back as code 0, with the whole options object echoed so the test can
	// hold it to claude.js's own.
	ok := Claude{}.Invoke(opts)
	if ok.Code != 0 || ok.SpawnError || ok.TimedOut {
		t.Fatalf("got %+v", ok)
	}
	var echoed struct {
		Prompt         string            `json:"prompt"`
		Tools          []any             `json:"tools"`
		SettingSources []any             `json:"settingSources"`
		Skills         []any             `json:"skills"`
		Strict         bool              `json:"strictMcpConfig"`
		Persist        bool              `json:"persistSession"`
		Permission     string            `json:"permissionMode"`
		MaxTurns       float64           `json:"maxTurns"`
		Model          string            `json:"model"`
		Effort         string            `json:"effort"`
		SystemPrompt   string            `json:"systemPrompt"`
		Cwd            string            `json:"cwd"`
		Env            map[string]string `json:"env"`
	}
	if err := json.Unmarshal([]byte(ok.Text), &echoed); err != nil {
		t.Fatalf("%v in %s", err, ok.Text)
	}
	if len(echoed.Tools) != 0 || len(echoed.SettingSources) != 0 || len(echoed.Skills) != 0 {
		t.Fatalf("a lockdown option reached the SDK non-empty: %s", ok.Text)
	}
	if !echoed.Strict || echoed.Persist || echoed.Permission != "dontAsk" || echoed.MaxTurns != 1 {
		t.Fatalf("the lockdown did not reach the SDK: %s", ok.Text)
	}
	if echoed.Model != "opus" || echoed.Effort != "high" {
		t.Fatalf("model/effort did not pass through: %s", ok.Text)
	}
	if echoed.SystemPrompt != coachkit.SystemPrompt {
		t.Fatal("the system prompt is not coachkit's")
	}
	if !strings.EqualFold(filepath.Clean(echoed.Cwd), filepath.Clean(jobDir)) {
		t.Fatalf("cwd %q, want %q", echoed.Cwd, jobDir)
	}
	if echoed.Env["ANTHROPIC_API_KEY"] != "sk-ant-1" {
		t.Fatalf("the job credential did not pass through: %v", echoed.Env)
	}
	if !strings.HasPrefix(echoed.Env["CLAUDE_AGENT_SDK_CLIENT_APP"], "opengym-coach/") {
		t.Fatalf("the client app id is missing: %v", echoed.Env)
	}

	// A non-success subtype is code 1 with claude.js's sentence, stop_reason and all.
	opts.Prompt = "fail"
	fail := Claude{}.Invoke(opts)
	if fail.Code != 1 || fail.SpawnError || fail.Stderr != "the Agent SDK stopped: error_max_turns (max_turns)" {
		t.Fatalf("got %+v", fail)
	}

	// Success with no text is not an answer.
	opts.Prompt = "empty"
	empty := Claude{}.Invoke(opts)
	if empty.Code != 1 || empty.Stderr != "the Agent SDK returned no result" {
		t.Fatalf("got %+v", empty)
	}

	// A throw is a spawn error carrying the runtime's own stderr, exactly as claude.js catches it.
	opts.Prompt = "throw"
	thrown := Claude{}.Invoke(opts)
	if thrown.Code != -1 || !thrown.SpawnError || thrown.Stderr != "a warning from the runtime" {
		t.Fatalf("got %+v", thrown)
	}

	// The package listed by SDKPath but not importable: the "not installed" spawn error.
	pinSDK(t, t.TempDir(), "")
	missing := Claude{}.Invoke(opts)
	if missing.Code != -1 || !missing.SpawnError || missing.Stderr != SDK+" is not installed" {
		t.Fatalf("got %+v", missing)
	}
}

func TestTheBridgeMapsATimeoutAndACrash(t *testing.T) {
	// The timeout is the runner's: the bridge is killed, so the runner reports TimedOut.
	timed := bridgeResult(coachrun.Result{Code: -1, TimedOut: true})
	if !timed.TimedOut || timed.Stderr != "the Agent SDK timed out" || timed.Code != -1 {
		t.Fatalf("got %+v", timed)
	}
	// A bridge that died without printing anything is a spawn error with the child's stderr.
	crashed := bridgeResult(coachrun.Result{Code: 3, Stderr: "SyntaxError: boom\n"})
	if crashed.Code != -1 || !crashed.SpawnError || crashed.Stderr != "SyntaxError: boom" {
		t.Fatalf("got %+v", crashed)
	}
	// Any stdout noise before the one JSON line is not the answer.
	noisy := bridgeResult(coachrun.Result{Code: 0, Stdout: "debug chatter\n{\"text\":\"hi\"}\n"})
	if noisy.Code != 0 || noisy.Text != "hi" {
		t.Fatalf("got %+v", noisy)
	}
}

// fakeSDK writes a temp node_modules holding the real package name and a fake ESM entry, and
// returns the package directory. The bridge resolves its entry from package.json's exports, as
// it would with the real SDK.
func fakeSDK(t *testing.T, entry, version string) string {
	t.Helper()
	pkg := filepath.Join(t.TempDir(), "node_modules", "@anthropic-ai", "claude-agent-sdk")
	if err := os.MkdirAll(pkg, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `{"name":"@anthropic-ai/claude-agent-sdk","version":"` + version + `","type":"module","exports":{".":{"import":"./index.mjs"}}}`
	if err := os.WriteFile(filepath.Join(pkg, "package.json"), []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pkg, "index.mjs"), []byte(entry), 0o644); err != nil {
		t.Fatal(err)
	}
	return pkg
}
