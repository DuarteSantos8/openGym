// The Codex adapter: the argv every job runs with, and the outcomes check and invoke classify.
// Ported from the codex cases of api/test/adapters.test.js.
package coachadapters

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"app/coachrun"
	"app/core"
)

var _ Adapter = Codex{}

func TestTheCodexAdapterRunsWithTheThreeFlagsThatKeepHostStateOutOfAJob(t *testing.T) {
	// Same reasoning as the Claude lockdown: these are not stylistic. --ignore-user-config stops
	// $CODEX_HOME/config.toml being an admin-invisible input to every job, --ephemeral stops
	// session files being written, and --skip-git-repo-check is what lets the bare mkdtemp job dir
	// run at all. Dropping any of them was a green build before this test existed.
	want := []string{"exec", "-", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config"}
	if got := ArgvFor(""); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestTheArgvIsWhatCodexJSSays(t *testing.T) {
	models := []any{nil, "", "o4-mini", "gpt-5-codex"}
	raw, err := json.Marshal(models)
	if err != nil {
		t.Fatal(err)
	}
	out := nodeJSON(t, `
		const [mod, models] = process.argv.slice(1);
		const m = await import(mod);
		process.stdout.write(JSON.stringify(JSON.parse(models).map(x => m.argvFor(x))));
	`, jsURL(t, "../../api/coach/adapters/codex.js"), string(raw))

	var js [][]string
	if err := json.Unmarshal(out, &js); err != nil {
		t.Fatalf("%v in %s", err, out)
	}
	for i, model := range models {
		name, _ := model.(string)
		got := ArgvFor(name)
		if !reflect.DeepEqual(got, js[i]) {
			t.Fatalf("ArgvFor(%q):\n go %v\n js %v", name, got, js[i])
		}
	}

	// A configured model is appended, and nothing else is.
	plain := ArgvFor("")
	withModel := ArgvFor("o4-mini")
	if !reflect.DeepEqual(withModel[len(withModel)-2:], []string{"--model", "o4-mini"}) {
		t.Fatalf("got %v", withModel)
	}
	if len(withModel) != len(plain)+2 {
		t.Fatalf("got %v", withModel)
	}
}

func TestCheckNamesWhyTheRuntimeCannotAnswer(t *testing.T) {
	// One row per branch of codex.js's check: a missing binary, a hung one, one that exits non-zero
	// with and without something to say, and the version it prints when it works.
	cases := []struct {
		name string
		run  coachrun.Result
		want CheckResult
	}{
		{"no binary", coachrun.Result{Code: -1, SpawnError: true}, CheckResult{Error: "the codex CLI is not installed in this image"}},
		{"hung", coachrun.Result{TimedOut: true}, CheckResult{Error: "the codex CLI did not respond"}},
		{"nonzero and quiet", coachrun.Result{Code: 7}, CheckResult{Error: "codex --version exited 7"}},
		{"nonzero with a note", coachrun.Result{Code: 1, Stderr: "  boom\n"}, CheckResult{Error: "boom"}},
		{"works", coachrun.Result{Stdout: "codex-cli 0.160.0\n"}, CheckResult{OK: true, Version: "codex-cli 0.160.0"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			pinRun(t, func(string, []string, coachrun.RunOptions) coachrun.Result { return c.run })
			if got := (Codex{}).Check(nil, nil); !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %+v, want %+v", got, c.want)
			}
		})
	}
}

func TestCheckBoundsWhatTheRuntimeSays(t *testing.T) {
	// A CLI that prints a wall of text must not become a wall of text on the admin card.
	long := strings.Repeat("ä", 400)
	pinRun(t, func(string, []string, coachrun.RunOptions) coachrun.Result {
		return coachrun.Result{Code: 1, Stderr: long}
	})
	got := (Codex{}).Check(nil, nil)
	if len([]rune(got.Error)) != 300 || !strings.HasPrefix(got.Error, "ää") {
		t.Fatalf("got %d runes", len([]rune(got.Error)))
	}
}

func TestCheckAsksTheVersionUnderTheSanitisedEnvironment(t *testing.T) {
	var calls []struct {
		cmd  string
		argv []string
		opts coachrun.RunOptions
	}
	pinRun(t, func(cmd string, argv []string, opts coachrun.RunOptions) coachrun.Result {
		calls = append(calls, struct {
			cmd  string
			argv []string
			opts coachrun.RunOptions
		}{cmd, argv, opts})
		return coachrun.Result{Stdout: "1.0"}
	})
	env := core.Obj{"CODEX_HOME": "/coach-auth"}
	if r := (Codex{}).Check(nil, env); !r.OK {
		t.Fatalf("got %+v", r)
	}
	if len(calls) != 1 {
		t.Fatalf("got %d calls", len(calls))
	}
	c := calls[0]
	if c.cmd != CLI || !reflect.DeepEqual(c.argv, []string{"--version"}) || c.opts.TimeoutMs != 20000 {
		t.Fatalf("got %q %v %+v", c.cmd, c.argv, c.opts)
	}
	if !reflect.DeepEqual(c.opts.Env, map[string]string{"CODEX_HOME": "/coach-auth"}) {
		t.Fatalf("the job env must be the only environment: %v", c.opts.Env)
	}
}

func TestInvokeRunsTheLockedArgvWithThePromptOnStdin(t *testing.T) {
	var got struct {
		cmd  string
		argv []string
		opts coachrun.RunOptions
	}
	pinRun(t, func(cmd string, argv []string, opts coachrun.RunOptions) coachrun.Result {
		got.cmd, got.argv, got.opts = cmd, argv, opts
		return coachrun.Result{Stdout: " {ok:true} \n", Stderr: "warn", Code: 0}
	})
	r := Codex{}.Invoke(InvokeOpts{
		Prompt:    "the payload",
		JobDir:    "/tmp/coach-1",
		Env:       core.Obj{"CODEX_HOME": "/coach-auth"},
		Model:     "o4-mini",
		TimeoutMs: 45000,
	})

	if got.cmd != CLI || !reflect.DeepEqual(got.argv, ArgvFor("o4-mini")) {
		t.Fatalf("got %q %v", got.cmd, got.argv)
	}
	if got.opts.Stdin != "the payload" || got.opts.Cwd != "/tmp/coach-1" || got.opts.TimeoutMs != 45000 {
		t.Fatalf("got %+v", got.opts)
	}
	if !reflect.DeepEqual(got.opts.Env, map[string]string{"CODEX_HOME": "/coach-auth"}) {
		t.Fatalf("got %v", got.opts.Env)
	}
	if r.Code != 0 || r.Text != "{ok:true}" || r.Stderr != "warn" || r.TimedOut || r.SpawnError {
		t.Fatalf("got %+v", r)
	}
}

func TestInvokeCarriesAFailureThrough(t *testing.T) {
	pinRun(t, func(string, []string, coachrun.RunOptions) coachrun.Result {
		return coachrun.Result{Code: -1, Stderr: "killed", TimedOut: true, SpawnError: true}
	})
	r := Codex{}.Invoke(InvokeOpts{Prompt: "x"})
	if r.Code != -1 || r.Text != "" || r.Stderr != "killed" || !r.TimedOut || !r.SpawnError {
		t.Fatalf("got %+v", r)
	}
}

func TestTheCodexAdapterSpawnsAChildProcess(t *testing.T) {
	if !(Codex{}).Spawns() {
		t.Fatal("the privilege gate reads this, not an absence")
	}
}

// pinRun points the adapter's runner at a fake, so no test needs a real codex binary.
func pinRun(t *testing.T, fake func(cmd string, argv []string, opts coachrun.RunOptions) coachrun.Result) {
	t.Helper()
	was := run
	run = fake
	t.Cleanup(func() { run = was })
}
